#!/usr/bin/env node
/* global URL -- build da Austrália roda no Node, nunca no bundle de browser */
/**
 * AUSGeoid2020 (Geoscience Australia) → GEO1 — fatia S8b do deepwork
 * `geoides-abertos-multimodelo`.
 *
 * Entrada: `AUSGeoid2020_20180201.gsb`, o NTv2/GSB oficial da GA (247.277.168 B,
 * 1 subgrade `AUSGEOID`, 3180×4860 a 1′, GS_COUNT=15.454.800). O arquivo usa a
 * **convenção oeste-positiva** (`E_LONG=-626340`/`W_LONG=-334800`, ou seja
 * 174°E/93°E) e um registro `END` de 16 B após os nós; o adapter `ntv2` já
 * aceita as duas convenções e o `END` (ver `docs/geoides/ADAPTERS.md`).
 *
 * Por que um leitor dedicado em vez de `ntv2.parse`?
 * ------------------------------------------------
 * O primeiro band do AUSGeoid2020 é a **separação em metros** e usa `-999` como
 * sentinela de mar aberto (81,5% dos nós). O adapter genérico entrega f32 sem
 * máscara e trata o terceiro band como σ; aqui a máscara é informação de
 * produto (recorte onshore/offshore) e o band 0 é lido cru. O cabeçalho é
 * reaproveitado de `ntv2.parseAll`, então a normalização de longitude vive num
 * único lugar.
 *
 * Decimação 1′ → 4′ (`mean-valid-4-clamped`)
 * ------------------------------------------
 * O nó 4′ `(i, j)` é a média dos nós 1′ da célula 4×4 ancorada nele, ignorando
 * sentinelas; a célula é recortada nas bordas norte/leste (aqui 4860 e 3180 são
 * múltiplos de 4, então não há recorte). A célula só é válida se ao menos um nó
 * 1′ for válido. Isso preserva o recorte onshore/offshore sem misturar `-999`
 * no valor.
 *
 * Gate G1: o `.geo1` lido de volta (`readGeo1`) é comparado com a fonte 4′
 * decimada em 600 pontos aleatórios (seed fixa), 30 nós e 20 pontos de costa;
 * exige `max |Δ| ≤ 1,5 cm`, `P95 ≤ 0,8 cm` e máscara idêntica nó a nó. O viés da
 * média 4×4 frente ao 1′ original é medido e reportado, mas **não** entra no
 * gate (o G1 mede quantização int16 cm, limitada a 0,5 cm).
 *
 * Licença: CC BY 4.0, atribuição "© Commonwealth of Australia (Geoscience
 * Australia) 2026". Sem oráculo independente exercitado: `fidelity-only`.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeLon } from './adapters/common.mjs';
import { parseAll } from './adapters/ntv2.mjs';
import { buildGeo1, encodeInt16Cm, packMaskBits, readGeo1, sha256Hex } from './format.mjs';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Fonte oficial em cache (gitignored) — nunca é commitada. */
export const AU_SOURCE_GSB = join(ROOT, 'scripts/.cache/geoid/AUSGeoid2020_20180201.gsb');
export const AU_SOURCE_URL = 'https://s3-ap-southeast-2.amazonaws.com/geoid/AUSGeoid/AUSGeoid2020_20180201.gsb';
export const AU_SOURCE_BYTES = 247_277_168;
export const AU_SOURCE_SHA256 = 'aa40b8953d7ed00410f586d94ea00b8e466a1f37c328b60399074a744ca14bdb';

/** Diretório do candidato: fora do precache; a UI o lista como Indisponível (download de candidato não implementado). */
export const AU_CANDIDATE_DIR = join(ROOT, 'public/geoid/candidates');
export const AU_GEO1_FILE = join(AU_CANDIDATE_DIR, 'au-ausgeoid2020.geo1');
export const AU_GEO1_MANIFEST = join(AU_CANDIDATE_DIR, 'au-ausgeoid2020.json');
/** Amostra portátil do G1 (sem depender do GSB de 247 MB no CI). */
export const AU_SAMPLE_FIXTURE = join(ROOT, 'src/lib/__tests__/fixtures/au-ausgeoid2020-decimated-samples.json');

/** `id` curto do descritor GEO1 (`char[16]`, ≤15 bytes) — igual ao `binaryId` do catálogo. */
export const AU_MODEL_ID = 'ausgeoid2020';
/** Identificador do catálogo/ficha. */
export const AU_ARCHIVE_ID = 'au-ausgeoid2020';
export const AU_GRID_ID = 'AUS';
export const AU_GRADE_VERSAO = '20180201';

/** `CREATED=01022018` no cabeçalho → modelo de 2018-02-01. */
export const AU_MODEL_DATE = 20180201;
export const AU_MODEL_DATE_ISO = '2018-02-01';
export const AU_RETRIEVED_AT = 20261203;

/** Licença lida na página de copyright da GA. */
export const AU_LICENSE = Object.freeze({
  id: 'CC-BY-4.0',
  url: 'https://www.ga.gov.au/copyright',
  text: 'All material on this website is licensed under the Creative Commons Attribution 4.0 International Licence',
  redistribution: 'verified',
  attribution: '© Commonwealth of Australia (Geoscience Australia) 2026',
});

/**
 * Metadados do modelo no descritor GEO1. `quantity: 'SEP'` porque o band 0 é a
 * separação AHD − elipsoide, e `heightType: 'LOCAL_DATUM'` porque a referência
 * vertical é o AHD, não um geoide global.
 */
export const AU_MODEL = Object.freeze({
  id: AU_MODEL_ID,
  title: 'AUSGeoid2020',
  provider: 'Geoscience Australia',
  licenseId: 'CC_BY_4_0',
  licenseText: `CC BY 4.0 — ${AU_LICENSE.attribution}`,
  licenseUrl: AU_LICENSE.url,
  version: AU_GRADE_VERSAO,
  datum: 'AHD',
  region: 'Austrália',
  heightType: 'LOCAL_DATUM',
  quantity: 'SEP',
  kernel: 'BILINEAR',
  modelDate: AU_MODEL_DATE,
  retrievedAt: AU_RETRIEVED_AT,
});

/** Passo nativo em graus (60″ = 1′). */
export const AU_SOURCE_STEP_DEG = 1 / 60;
/** Passo embarcado em graus (240″ = 4′). */
export const AU_TARGET_STEP_DEG = 4 / 60;
/** Fator de decimação 1′ → 4′. */
export const AU_DECIMATION_FACTOR = 4;
/** Sentinela de mar aberto no band 0 do GSB. */
export const AU_SEP_SENTINEL = -999;

/** Semente fixa do G1: "AU2020" em hex, sem aleatoriedade em CI. */
export const AU_FIDELITY_SEED = 0x415532303230;
export const AU_FIDELITY_LIMITS = Object.freeze({
  maxDeltaCm: 1.5,
  p95DeltaCm: 0.8,
  randomPoints: 600,
  exactNodes: 30,
  coastPoints: 20,
});

export const AU_DECIMATION = Object.freeze({
  factor: AU_DECIMATION_FACTOR,
  sourceStepArcmin: 1,
  targetStepArcmin: 4,
  rule: 'mean-valid-4-clamped',
  description:
    'nó 4′ (i,j) = média dos nós 1′ (4i+dy, 4j+dx), dy,dx ∈ {0..3}, ignorando o sentinela -999; ' +
    'célula sem nenhum nó válido vira nó mascarado; borda norte/leste recortada',
  bias:
    'média 4×4 desloca o valor para o centro da célula a nordeste (+1,5′ lat/lon) e suaviza o ' +
    'recorte; o viés é medido contra o 1′ original e registrado no manifesto, fora do G1',
  expectedError: 'quantização int16 cm: |Δ| ≤ 0,5 cm (uniforme) frente à grade 4′ decimada',
});

function fail(message) {
  throw new Error(`au-ausgeoid2020: ${message}`);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

function round(value, digits = 3) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

/** Lê o GSB do cache, confere bytes/sha256 e devolve cabeçalho validado. */
export function loadAuSource({ sourcePath = AU_SOURCE_GSB } = {}) {
  if (!existsSync(sourcePath)) {
    fail(
      `fonte ausente em "${sourcePath}". ` +
        `Baixe ${AU_SOURCE_URL} (${AU_SOURCE_BYTES} B) para scripts/.cache/geoid/AUSGeoid2020_20180201.gsb.`
    );
  }
  const buffer = readFileSync(sourcePath);
  if (buffer.byteLength !== AU_SOURCE_BYTES) {
    fail(`fonte com ${buffer.byteLength} B; esperado ${AU_SOURCE_BYTES} B (${AU_SOURCE_URL}).`);
  }
  const sha256 = sha256Hex(buffer);
  if (sha256 !== AU_SOURCE_SHA256) {
    fail(`fonte com sha256 ${sha256}; esperado ${AU_SOURCE_SHA256} (${AU_SOURCE_URL}).`);
  }

  const { header, subgrids } = parseAll(buffer, 'au-ausgeoid2020');
  assert(subgrids.length === 1, `GSB com ${subgrids.length} subgrades; esperado 1.`);
  const subgrid = subgrids[0];
  assert(subgrid.subName === 'AUSGEOID', `SUB_NAME="${subgrid.subName}"; esperado AUSGEOID.`);
  assert(subgrid.rows === 3180 && subgrid.cols === 4860, `grade ${subgrid.rows}×${subgrid.cols}; esperado 3180×4860.`);
  assert(subgrid.count === 15_454_800, `GS_COUNT=${subgrid.count}; esperado 15454800.`);
  assert(
    Math.abs(subgrid.latInc - 60) < 1e-6 && Math.abs(subgrid.longInc - 60) < 1e-6,
    `passos ${subgrid.latInc}×${subgrid.longInc}; esperado 60″×60″.`
  );
  assert(
    subgrid.lonConvention === 'positive-west',
    `convenção de longitude ${subgrid.lonConvention}; esperado positive-west (GA).`
  );
  assert(
    Math.abs(subgrid.sLat - -219_540) < 1e-6 && Math.abs(subgrid.nLat - -28_800) < 1e-6,
    `limites de latitude ${subgrid.sLat}/${subgrid.nLat}; esperado -219540/-28800.`
  );
  assert(
    Math.abs(subgrid.lonWest - 334_800) < 1e-6 && Math.abs(subgrid.lonEast - 626_340) < 1e-6,
    `limites de longitude normalizados ${subgrid.lonWest}/${subgrid.lonEast}; esperado 334800/626340.`
  );
  const extraBytes = buffer.byteLength - subgrid.nextOffset;
  assert(extraBytes === 16, `${extraBytes} B após a subgrade; esperado o registro END de 16 B.`);

  return {
    path: sourcePath,
    bytes: buffer.byteLength,
    sha256,
    buffer,
    header,
    subgrid,
    extraBytes,
    endRecord: buffer
      .toString('latin1', subgrid.nextOffset, subgrid.nextOffset + 8)
      .replace(/\0/g, '')
      .trim(),
  };
}

/**
 * Materializa a grade 1′ canônica (`ROW0_SOUTH`, oeste→leste, longitude em
 * [-180, 180)) a partir dos nós do GSB, separando valor e máscara.
 */
export function readSourceGrid(source) {
  const { buffer, subgrid } = source;
  const { rows, cols, count, dataOffset } = subgrid;
  const values = new Float64Array(count);
  const valid = new Uint8Array(count);
  let validNodes = 0;
  let sentinelNodes = 0;
  for (let fileRow = 0; fileRow < rows; fileRow += 1) {
    for (let fileCol = 0; fileCol < cols; fileCol += 1) {
      const fileNode = fileRow * cols + fileCol;
      const raw = buffer.readFloatLE(dataOffset + fileNode * 16);
      // Primeiro pixel = sudeste; colunas do arquivo vão de leste para oeste.
      const col = cols - 1 - fileCol;
      const node = fileRow * cols + col;
      if (Number.isFinite(raw) && raw !== AU_SEP_SENTINEL) {
        values[node] = raw;
        valid[node] = 1;
        validNodes += 1;
      } else {
        values[node] = 0;
        valid[node] = 0;
        sentinelNodes += 1;
      }
    }
  }
  assert(validNodes > 0, 'fonte sem nenhum nó válido.');
  return {
    width: cols,
    height: rows,
    nodes: count,
    lat0: subgrid.sLat / 3600,
    lon0: normalizeLon(subgrid.lonWest / 3600),
    latStep: subgrid.latInc / 3600,
    lonStep: subgrid.longInc / 3600,
    orientation: 'ROW0_SOUTH',
    factor: 1,
    values,
    valid,
    validNodes,
    sentinelNodes,
  };
}

/**
 * Decima por `factor` em latitude e longitude, com média dos nós válidos do
 * bloco (sentinela ignorado) e recorte nas bordas.
 */
export function decimateGrid(grid, factor = AU_DECIMATION_FACTOR) {
  assert(grid.orientation === 'ROW0_SOUTH', `decimateGrid: orientação ${grid.orientation}.`);
  assert(Number.isInteger(factor) && factor >= 1, `decimateGrid: fator ${factor} inválido.`);
  assert(grid.width > 1 && grid.height > 1, 'decimateGrid: grade degenerada.');
  const width = Math.floor((grid.width - 1) / factor) + 1;
  const height = Math.floor((grid.height - 1) / factor) + 1;
  const nodes = width * height;
  const values = new Float64Array(nodes);
  const valid = new Uint8Array(nodes);
  let validNodes = 0;
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      let sum = 0;
      let count = 0;
      for (let dy = 0; dy < factor; dy += 1) {
        const sourceRow = row * factor + dy;
        if (sourceRow >= grid.height) continue;
        for (let dx = 0; dx < factor; dx += 1) {
          const sourceCol = col * factor + dx;
          if (sourceCol >= grid.width) continue;
          const sourceNode = sourceRow * grid.width + sourceCol;
          if (grid.valid[sourceNode] !== 1) continue;
          sum += grid.values[sourceNode];
          count += 1;
        }
      }
      const node = row * width + col;
      if (count === 0) {
        values[node] = 0;
        valid[node] = 0;
      } else {
        values[node] = sum / count;
        valid[node] = 1;
        validNodes += 1;
      }
    }
  }
  assert(validNodes > 0, 'decimação sem nenhum nó válido.');
  return {
    width,
    height,
    nodes,
    lat0: grid.lat0,
    lon0: grid.lon0,
    latStep: grid.latStep * factor,
    lonStep: grid.lonStep * factor,
    orientation: 'ROW0_SOUTH',
    factor,
    values,
    valid,
    validNodes,
  };
}

/** PRNG determinístico (mulberry32) — nenhuma dependência. */
export function mulberry32(seed) {
  let state = seed | 0;
  return function next() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function wrapDeltaLon(delta) {
  let value = delta;
  while (value < -180) value += 360;
  while (value >= 180) value -= 360;
  return value;
}

/**
 * Interpolação bilinear ciente da máscara: devolve `null` se qualquer um dos
 * quatro cantos for inválido. Usada nos dois lados do gate, então o erro medido
 * é só o da decimação/quantização, nunca o de interpolar `-999`.
 */
export function sampleMasked(grid, lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const { width, height, lat0, lon0, latStep, lonStep, values, valid } = grid;
  const row = grid.orientation === 'ROW0_NORTH' ? (lat0 - lat) / latStep : (lat - lat0) / latStep;
  const col = wrapDeltaLon(lon - lon0) / lonStep;
  if (!Number.isFinite(row) || !Number.isFinite(col)) return null;
  if (row < 0 || row > height - 1 || col < 0 || col > width - 1) return null;
  const row0 = Math.min(Math.floor(row), height - 1);
  const col0 = Math.min(Math.floor(col), width - 1);
  const row1 = Math.min(row0 + 1, height - 1);
  const col1 = Math.min(col0 + 1, width - 1);
  const n00 = row0 * width + col0;
  const n01 = row0 * width + col1;
  const n10 = row1 * width + col0;
  const n11 = row1 * width + col1;
  if (valid[n00] !== 1 || valid[n01] !== 1 || valid[n10] !== 1 || valid[n11] !== 1) return null;
  const fy = row - row0;
  const fx = col - col0;
  const top = values[n00] + (values[n01] - values[n00]) * fx;
  const bottom = values[n10] + (values[n11] - values[n10]) * fx;
  return top + (bottom - top) * fy;
}

function percentile(values, fraction) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
  return sorted[index];
}

/** Grade física do artefato lido de volta (`readGeo1`). */
function artifactGrid(parsed) {
  const grid = parsed.grids.find((candidate) => candidate.id === AU_GRID_ID);
  assert(grid, `GEO1 sem a grade ${AU_GRID_ID}.`);
  const raw = grid.rawValues();
  const values = new Float64Array(raw.length);
  const valid = new Uint8Array(raw.length);
  for (let node = 0; node < raw.length; node += 1) {
    valid[node] = grid.isValid(node) ? 1 : 0;
    values[node] = raw[node] * grid.scale + grid.offset;
  }
  return {
    width: grid.width,
    height: grid.height,
    lat0: grid.lat0,
    lon0: grid.lon0,
    latStep: grid.latStep,
    lonStep: grid.lonStep,
    orientation: grid.orientation,
    values,
    valid,
  };
}

/** 30 nós válidos, determinísticos e espalhados pelo retângulo. */
export function exactNodeSelection(decimated, count = AU_FIDELITY_LIMITS.exactNodes) {
  const { width, height, valid } = decimated;
  const selected = [];
  const seen = new Set();
  const push = (row, col) => {
    if (selected.length >= count) return;
    if (row < 0 || row >= height || col < 0 || col >= width) return;
    const node = row * width + col;
    if (valid[node] !== 1) return;
    const key = `${row}:${col}`;
    if (seen.has(key)) return;
    seen.add(key);
    selected.push({ row, col, node });
  };
  for (let index = 0; selected.length < count && index < count * 64; index += 1) {
    push((index * 97) % height, (index * 131) % width);
  }
  for (let row = 0; selected.length < count && row < height; row += 1) {
    for (let col = 0; selected.length < count && col < width; col += 3) push(row, col);
  }
  assert(selected.length === count, `só ${selected.length} nós válidos para os ${count} exigidos.`);
  return selected;
}

/**
 * 20 nós de costa: válidos com ao menos um vizinho de grade inválido. Tomados
 * em passos iguais ao longo de todos os candidatos para cobrir a costa inteira.
 */
export function coastNodeSelection(decimated, count = AU_FIDELITY_LIMITS.coastPoints) {
  const { width, height, valid } = decimated;
  const candidates = [];
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const node = row * width + col;
      if (valid[node] !== 1) continue;
      const isCoast =
        (row > 0 && valid[node - width] !== 1) ||
        (row < height - 1 && valid[node + width] !== 1) ||
        (col > 0 && valid[node - 1] !== 1) ||
        (col < width - 1 && valid[node + 1] !== 1);
      if (isCoast) candidates.push({ row, col, node });
    }
  }
  assert(candidates.length >= count, `só ${candidates.length} nó(s) de costa; o G1 exige ${count}.`);
  const chosen = [];
  for (let index = 0; index < count; index += 1) {
    const position = Math.round((index * (candidates.length - 1)) / (count - 1));
    chosen.push(candidates[position]);
  }
  return chosen;
}

/** Âncoras (i,j) com os quatro cantos válidos para interpolação bilinear. */
function validAnchors(decimated) {
  const { width, height, valid } = decimated;
  const anchors = [];
  for (let row = 0; row < height - 1; row += 1) {
    for (let col = 0; col < width - 1; col += 1) {
      const node = row * width + col;
      if (valid[node] === 1 && valid[node + 1] === 1 && valid[node + width] === 1 && valid[node + width + 1] === 1) {
        anchors.push(node);
      }
    }
  }
  assert(anchors.length > 0, 'nenhuma âncora bilinear válida.');
  return anchors;
}

/**
 * Gate G1: `.geo1` × fonte 4′ decimada.
 *
 * - `exact`: 30 nós válidos (leitura direta do nó, sem interpolar a máscara);
 * - `random`: 600 pontos bilineares (seed fixa) ancorados em células cujos
 *   quatro cantos são válidos;
 * - `coast`: 20 nós de costa; além do Δ, prova que o vizinho inválido é
 *   mascarado nos dois lados (recorte onshore/offshore preservado);
 * - máscara: comparação nó a nó na grade inteira (deve ser idêntica).
 */
export function verifyFidelity({ decimated, parsed, sourceGrid = null }) {
  const artifact = artifactGrid(parsed);
  assert(artifact.orientation === 'ROW0_SOUTH', `artefato orientation=${artifact.orientation}.`);
  assert(
    artifact.width === decimated.width && artifact.height === decimated.height,
    `artefato ${artifact.width}×${artifact.height} ≠ fonte ${decimated.width}×${decimated.height}.`
  );
  assert(artifact.lat0 === decimated.lat0 && artifact.lon0 === decimated.lon0, 'origem do artefato ≠ fonte decimada.');
  assert(
    artifact.latStep === decimated.latStep && artifact.lonStep === decimated.lonStep,
    'passo do artefato ≠ fonte.'
  );

  let maskDiffs = 0;
  for (let node = 0; node < decimated.nodes; node += 1) {
    if (artifact.valid[node] !== decimated.valid[node]) maskDiffs += 1;
  }

  const exact = [];
  let exactMax = 0;
  for (const { row, col, node } of exactNodeSelection(decimated)) {
    const deltaCm = Math.abs(artifact.values[node] - decimated.values[node]) * 100;
    exactMax = Math.max(exactMax, deltaCm);
    exact.push({ row, col, deltaCm });
  }

  const rng = mulberry32(AU_FIDELITY_SEED);
  const anchors = validAnchors(decimated);
  const random = [];
  const randomDeltas = [];
  const decimationDeltas = [];
  for (let index = 0; index < AU_FIDELITY_LIMITS.randomPoints; index += 1) {
    const anchor = anchors[Math.floor(rng() * anchors.length)];
    const anchorRow = Math.floor(anchor / decimated.width);
    const anchorCol = anchor % decimated.width;
    const lat = decimated.lat0 + (anchorRow + rng()) * decimated.latStep;
    const lon = decimated.lon0 + (anchorCol + rng()) * decimated.lonStep;
    const reference = sampleMasked(decimated, lat, lon);
    const actual = sampleMasked(artifact, lat, lon);
    assert(reference !== null && actual !== null, `ponto aleatório ${lat},${lon} caiu em máscara inválida.`);
    const deltaCm = Math.abs(actual - reference) * 100;
    randomDeltas.push(deltaCm);
    random.push({ lat, lon, deltaCm });
    if (sourceGrid) {
      const original = sampleMasked(sourceGrid, lat, lon);
      if (original !== null) decimationDeltas.push(Math.abs(actual - original) * 100);
    }
  }

  const coast = [];
  let coastMax = 0;
  let coastMaskDiffs = 0;
  for (const { row, col, node } of coastNodeSelection(decimated)) {
    const deltaCm = Math.abs(artifact.values[node] - decimated.values[node]) * 100;
    coastMax = Math.max(coastMax, deltaCm);
    // O recorte só é fiel se os dois lados concordarem no vizinho inválido.
    const neighbors = [
      [row - 1, col],
      [row + 1, col],
      [row, col - 1],
      [row, col + 1],
    ];
    let checkedInvalid = 0;
    for (const [r, c] of neighbors) {
      if (r < 0 || r >= decimated.height || c < 0 || c >= decimated.width) continue;
      const neighbor = r * decimated.width + c;
      if (decimated.valid[neighbor] === 1) continue;
      checkedInvalid += 1;
      if (artifact.valid[neighbor] !== 0) coastMaskDiffs += 1;
    }
    assert(checkedInvalid > 0, `nó de costa ${row},${col} sem vizinho inválido.`);
    coast.push({ row, col, deltaCm, checkedInvalid });
  }

  const deltas = [...exact.map((point) => point.deltaCm), ...randomDeltas, ...coast.map((point) => point.deltaCm)];
  const report = {
    points: deltas.length,
    randomPoints: random.length,
    exactNodes: exact.length,
    coastPoints: coast.length,
    maskDiffs,
    coastMaskDiffs,
    maxDeltaCm: deltas.length > 0 ? Math.max(...deltas) : 0,
    p95DeltaCm: percentile(deltas, 0.95),
    exactMaxDeltaCm: exactMax,
    randomMaxDeltaCm: randomDeltas.length > 0 ? Math.max(...randomDeltas) : 0,
    randomP95DeltaCm: percentile(randomDeltas, 0.95),
    coastMaxDeltaCm: coastMax,
    decimationMaxCm: decimationDeltas.length > 0 ? Math.max(...decimationDeltas) : null,
    decimationP95Cm: decimationDeltas.length > 0 ? percentile(decimationDeltas, 0.95) : null,
    random,
    exact,
    coast,
  };

  const failures = [];
  if (report.maskDiffs !== 0) failures.push(`máscara com ${report.maskDiffs} nó(s) divergente(s)`);
  if (report.coastMaskDiffs !== 0)
    failures.push(`costa com ${report.coastMaskDiffs} vizinho(s) mascarado(s) divergente(s)`);
  if (report.maxDeltaCm > AU_FIDELITY_LIMITS.maxDeltaCm) {
    failures.push(`max |Δ| ${round(report.maxDeltaCm)} cm > ${AU_FIDELITY_LIMITS.maxDeltaCm} cm`);
  }
  if (report.p95DeltaCm > AU_FIDELITY_LIMITS.p95DeltaCm) {
    failures.push(`P95 ${round(report.p95DeltaCm)} cm > ${AU_FIDELITY_LIMITS.p95DeltaCm} cm`);
  }
  if (report.randomPoints < AU_FIDELITY_LIMITS.randomPoints) {
    failures.push(`${report.randomPoints} pontos aleatórios < ${AU_FIDELITY_LIMITS.randomPoints}`);
  }
  if (report.exactNodes < AU_FIDELITY_LIMITS.exactNodes) {
    failures.push(`${report.exactNodes} nós exatos < ${AU_FIDELITY_LIMITS.exactNodes}`);
  }
  if (report.coastPoints < AU_FIDELITY_LIMITS.coastPoints) {
    failures.push(`${report.coastPoints} pontos de costa < ${AU_FIDELITY_LIMITS.coastPoints}`);
  }
  if (failures.length > 0) fail(`G1 AUSGeoid2020: ${failures.join('; ')}.`);
  return report;
}

/**
 * Amostra portátil do G1: coordenadas + valor da **fonte decimada** em 6
 * casas (µm) e os vizinhos inválidos dos nós de costa. O teste
 * `auAusgeoid2020Fidelity.test.ts` roda sem o GSB de 247 MB.
 */
export function buildAuSampleFixture({ decimated }) {
  const { width } = decimated;
  const rng = mulberry32(AU_FIDELITY_SEED);
  const roundCoord = (value) => Number(value.toFixed(7));
  const roundMeters = (value) => Number(value.toFixed(6));
  const latAt = (row) => roundCoord(decimated.lat0 + row * decimated.latStep);
  const lonAt = (col) => roundCoord(decimated.lon0 + col * decimated.lonStep);

  const anchors = validAnchors(decimated);
  const points = [];
  for (let index = 0; index < AU_FIDELITY_LIMITS.randomPoints; index += 1) {
    const anchor = anchors[Math.floor(rng() * anchors.length)];
    const anchorRow = Math.floor(anchor / width);
    const anchorCol = anchor % width;
    const lat = roundCoord(decimated.lat0 + (anchorRow + 0.001 + rng() * 0.998) * decimated.latStep);
    const lon = roundCoord(decimated.lon0 + (anchorCol + 0.001 + rng() * 0.998) * decimated.lonStep);
    const expected = sampleMasked(decimated, lat, lon);
    assert(expected !== null, `fixture: ponto ${lat},${lon} caiu em máscara inválida.`);
    points.push({ lat, lon, expected: roundMeters(expected) });
  }

  const nodes = exactNodeSelection(decimated).map(({ row, col, node }) => ({
    row,
    col,
    lat: latAt(row),
    lon: lonAt(col),
    expected: roundMeters(decimated.values[node]),
  }));

  const coast = coastNodeSelection(decimated).map(({ row, col, node }) => {
    const invalidNeighbors = [];
    for (const [r, c] of [
      [row - 1, col],
      [row + 1, col],
      [row, col - 1],
      [row, col + 1],
    ]) {
      if (r < 0 || r >= decimated.height || c < 0 || c >= width) continue;
      if (decimated.valid[r * width + c] === 1) continue;
      invalidNeighbors.push({ lat: latAt(r), lon: lonAt(c) });
    }
    assert(invalidNeighbors.length > 0, `fixture: nó de costa ${row},${col} sem vizinho inválido.`);
    return {
      row,
      col,
      lat: latAt(row),
      lon: lonAt(col),
      expected: roundMeters(decimated.values[node]),
      invalidNeighbors,
    };
  });

  return {
    version: 1,
    modelId: AU_MODEL_ID,
    gridId: AU_GRID_ID,
    reference: 'fonte AUSGeoid2020 decimada 4′ (mean-valid-4-clamped, sentinela -999 preservado na máscara)',
    seed: `0x${AU_FIDELITY_SEED.toString(16)}`,
    limits: { maxDeltaCm: AU_FIDELITY_LIMITS.maxDeltaCm, p95DeltaCm: AU_FIDELITY_LIMITS.p95DeltaCm },
    grid: {
      width: decimated.width,
      height: decimated.height,
      nodes: decimated.nodes,
      validNodes: decimated.validNodes,
      lat0: decimated.lat0,
      lon0: decimated.lon0,
      latStep: decimated.latStep,
      lonStep: decimated.lonStep,
    },
    points,
    nodes,
    coast,
  };
}

/** Constrói o GEO1 em memória e roda o G1 contra a fonte decimada. */
export function buildAuGeo1({ sourcePath = AU_SOURCE_GSB } = {}) {
  const source = loadAuSource({ sourcePath });
  const sourceGrid = readSourceGrid(source);
  const decimated = decimateGrid(sourceGrid);

  const valueCm = new Float64Array(decimated.nodes);
  for (let node = 0; node < decimated.nodes; node += 1) {
    valueCm[node] = decimated.valid[node] === 1 ? decimated.values[node] : 0;
  }
  const rawValues = encodeInt16Cm(valueCm, { scale: 0.01 });

  const buffer = buildGeo1({
    models: [{ ...AU_MODEL, grids: [AU_GRID_ID] }],
    grids: [
      {
        id: AU_GRID_ID,
        model: AU_MODEL_ID,
        quantity: 'SEP',
        dtype: 'INT16',
        orientation: 'ROW0_SOUTH',
        width: decimated.width,
        height: decimated.height,
        lat0: decimated.lat0,
        lon0: decimated.lon0,
        latStep: decimated.latStep,
        lonStep: decimated.lonStep,
        values: rawValues,
        scale: 0.01,
        mask: packMaskBits(decimated.valid),
      },
    ],
    strings: [
      `fonte=${AU_SOURCE_URL}`,
      `fonte-sha256=${AU_SOURCE_SHA256}`,
      'decimacao=1arcmin->4arcmin mean-valid-4-clamped',
      'mascara=-999 mar aberto preservado como nó invalido',
      'verificacao=fidelity-only',
    ],
  });
  const parsed = readGeo1(buffer);
  const fidelity = verifyFidelity({ decimated, parsed, sourceGrid });
  const sampleFixture = buildAuSampleFixture({ decimated });

  return {
    buffer,
    parsed,
    sha256: sha256Hex(buffer),
    bytes: buffer.byteLength,
    model: AU_MODEL,
    source: {
      arquivo: 'AUSGeoid2020_20180201.gsb',
      url: AU_SOURCE_URL,
      path: source.path,
      bytes: source.bytes,
      sha256: source.sha256,
      extraBytes: source.extraBytes,
      endRecord: source.endRecord,
      width: sourceGrid.width,
      height: sourceGrid.height,
      lat0: sourceGrid.lat0,
      latNorth: sourceGrid.lat0 + (sourceGrid.height - 1) * sourceGrid.latStep,
      lon0: sourceGrid.lon0,
      lonEast: sourceGrid.lon0 + (sourceGrid.width - 1) * sourceGrid.lonStep,
      latStep: sourceGrid.latStep,
      lonStep: sourceGrid.lonStep,
      convention: source.subgrid.lonConvention,
      validNodes: sourceGrid.validNodes,
      sentinelNodes: sourceGrid.sentinelNodes,
    },
    decimated: {
      width: decimated.width,
      height: decimated.height,
      nodes: decimated.nodes,
      lat0: decimated.lat0,
      lon0: decimated.lon0,
      latStep: decimated.latStep,
      lonStep: decimated.lonStep,
      validNodes: decimated.validNodes,
      factor: decimated.factor,
    },
    fidelity,
    sampleFixture,
  };
}

/** Manifesto JSON do candidato (bytes/sha256, licença, geometria e gate G1). */
export function buildAuManifest(result) {
  const gate = result.fidelity;
  return {
    format: 'GEO1',
    formatVersion: result.parsed.formatVersion,
    arquivo: 'au-ausgeoid2020.geo1',
    bytes: result.bytes,
    sha256: result.sha256,
    binaryId: AU_MODEL_ID,
    gradeVersao: AU_GRADE_VERSAO,
    status: 'candidate',
    verification: 'fidelity-only',
    modelDate: AU_MODEL_DATE_ISO,
    sourceSha256: result.source.sha256,
    sourceBytes: result.source.bytes,
    license: {
      id: AU_LICENSE.id,
      url: AU_LICENSE.url,
      text: AU_LICENSE.text,
      redistribution: AU_LICENSE.redistribution,
      attribution: AU_LICENSE.attribution,
    },
    modelo: {
      id: AU_MODEL_ID,
      idCompleto: AU_ARCHIVE_ID,
      title: AU_MODEL.title,
      provider: AU_MODEL.provider,
      licenseId: AU_LICENSE.id,
      licenseText: AU_MODEL.licenseText,
      licenseUrl: AU_MODEL.licenseUrl,
      attribution: AU_LICENSE.attribution,
      datum: AU_MODEL.datum,
      region: AU_MODEL.region,
      heightType: AU_MODEL.heightType,
      quantity: AU_MODEL.quantity,
      kernel: AU_MODEL.kernel,
      version: AU_MODEL.version,
      modelDate: AU_MODEL.modelDate,
      retrievedAt: AU_MODEL.retrievedAt,
    },
    dims: {
      models: result.parsed.modelCount,
      gridCount: result.parsed.gridCount,
      nodes: result.decimated.nodes,
      width: result.decimated.width,
      height: result.decimated.height,
      nosValidos: result.decimated.validNodes,
    },
    buildParams: {
      decimation: {
        factor: AU_DECIMATION.factor,
        sourceStepArcmin: AU_DECIMATION.sourceStepArcmin,
        targetStepArcmin: AU_DECIMATION.targetStepArcmin,
        rule: AU_DECIMATION.rule,
        bias: AU_DECIMATION.bias,
      },
      quantization: { dtype: 'INT16', dtypeCode: 1, scale: 0.01, unit: 'm', note: 'arredonda para centímetro' },
      orientation: 0,
      mask: `BITMAP — válido onde a célula 4×4 tem ao menos um nó ≠ ${AU_SEP_SENTINEL} (mar aberto mascarado)`,
      seed: `0x${AU_FIDELITY_SEED.toString(16)}`,
      samples: AU_FIDELITY_LIMITS.randomPoints + AU_FIDELITY_LIMITS.exactNodes + AU_FIDELITY_LIMITS.coastPoints,
    },
    gate: {
      id: 'G1',
      kind: 'fidelity',
      reference: 'fonte AUSGeoid2020 decimada 4′ (não o arquivo 1′ original)',
      maxCm: round(gate.maxDeltaCm, 4),
      p95Cm: round(gate.p95DeltaCm, 4),
      maxToleranceCm: AU_FIDELITY_LIMITS.maxDeltaCm,
      p95ToleranceCm: AU_FIDELITY_LIMITS.p95DeltaCm,
      randomPoints: gate.randomPoints,
      exactNodes: gate.exactNodes,
      coastPoints: gate.coastPoints,
      maskDiffs: gate.maskDiffs,
      coastMaskDiffs: gate.coastMaskDiffs,
      exactMaxCm: round(gate.exactMaxDeltaCm),
      randomMaxCm: round(gate.randomMaxDeltaCm),
      coastMaxCm: round(gate.coastMaxDeltaCm),
      decimationMaxCm: gate.decimationMaxCm === null ? null : round(gate.decimationMaxCm),
      decimationP95Cm: gate.decimationP95Cm === null ? null : round(gate.decimationP95Cm),
      status: 'pass',
    },
    gateG2: {
      kind: 'parity',
      status: 'not-run',
      reason: 'sem oráculo independente confirmado (o serviço AUSGeoid da GA não foi exercitado em 2026-12-03)',
    },
    source: {
      arquivo: result.source.arquivo,
      url: result.source.url,
      bytes: result.source.bytes,
      sha256: result.source.sha256,
      convention: result.source.convention,
      layout:
        'NTv2/GSB: header 11×16 B, 1 subgrade AUSGEOID 3180×4860 a 60″, band 0 = separação (m), -999 = mar aberto',
      header: {
        rows: result.source.height,
        cols: result.source.width,
        lat0: round(result.source.lat0, 6),
        latNorth: round(result.source.latNorth, 6),
        lon0: round(result.source.lon0, 6),
        lonEast: round(result.source.lonEast, 6),
        latStepArcsec: 60,
        lonStepArcsec: 60,
        extraBytes: result.source.extraBytes,
        endRecord: result.source.endRecord,
      },
      nosValidos: result.source.validNodes,
      nosSentinel: result.source.sentinelNodes,
    },
  };
}

/** Carrega a fixture portátil (sem o GSB de 247 MB) e valida a forma mínima. */
function loadAuFixture({ fixturePath = AU_SAMPLE_FIXTURE } = {}) {
  if (!existsSync(fixturePath)) {
    fail(
      `fixture portátil ausente em "${fixturePath}". ` +
        'Baixe AUSGeoid2020_20180201.gsb para o cache ou restaure a fixture para rodar o G1.'
    );
  }
  const bytes = readFileSync(fixturePath);
  let fixture;
  try {
    fixture = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    fail(`fixture portátil inválida em "${fixturePath}": ${error instanceof Error ? error.message : String(error)}.`);
  }
  assert(fixture?.modelId === AU_MODEL_ID, `fixture com modelId "${fixture?.modelId}"; esperado ${AU_MODEL_ID}.`);
  const grid = fixture.grid;
  assert(
    grid && Number.isInteger(grid.width) && Number.isInteger(grid.height) && grid.width > 1 && grid.height > 1,
    `fixture portátil com grid inválido em "${fixturePath}".`
  );
  for (const key of ['points', 'nodes', 'coast']) {
    assert(Array.isArray(fixture[key]), `fixture portátil sem "${key}" em "${fixturePath}".`);
  }
  return {
    kind: 'fixture',
    path: fixturePath,
    bytes: bytes.byteLength,
    sha256: sha256Hex(bytes),
    width: grid.width,
    height: grid.height,
    fixture,
  };
}

/** Índice do nó mais próximo de (lat, lon) no referencial do artefato. */
function nodeIndexAt(artifact, lat, lon) {
  const row = Math.round((lat - artifact.lat0) / artifact.latStep);
  const col = Math.round(wrapDeltaLon(lon - artifact.lon0) / artifact.lonStep);
  if (row < 0 || row >= artifact.height || col < 0 || col >= artifact.width) return -1;
  return row * artifact.width + col;
}

/** G1 portátil: compara o artefato com os pontos congelados da fixture. */
function verifyFidelityPortable({ artifact, reference }) {
  const { fixture } = reference;
  assert(
    artifact.width === reference.width && artifact.height === reference.height,
    `artefato ${artifact.width}×${artifact.height} ≠ fixture ${reference.width}×${reference.height}.`
  );

  let validNodes = 0;
  for (let node = 0; node < artifact.valid.length; node += 1) {
    if (artifact.valid[node] === 1) validNodes += 1;
  }
  const maskDiffs = fixture.grid.validNodes === validNodes ? 0 : Math.abs(fixture.grid.validNodes - validNodes);

  const maxToleranceCm = fixture.limits?.maxDeltaCm ?? AU_FIDELITY_LIMITS.maxDeltaCm;
  const p95ToleranceCm = fixture.limits?.p95DeltaCm ?? AU_FIDELITY_LIMITS.p95DeltaCm;

  const exact = fixture.nodes.map((node) => {
    const index = node.row * artifact.width + node.col;
    assert(artifact.valid[index] === 1, `nó ${node.row},${node.col} mascarado no artefato.`);
    const actual = artifact.values[index];
    return { row: node.row, col: node.col, deltaCm: Math.abs(actual - node.expected) * 100 };
  });

  const random = fixture.points.map((point) => {
    const actual = sampleMasked(artifact, point.lat, point.lon);
    assert(actual !== null, `ponto ${point.lat},${point.lon} caiu em máscara inválida.`);
    return { lat: point.lat, lon: point.lon, deltaCm: Math.abs(actual - point.expected) * 100 };
  });

  let coastMaskDiffs = 0;
  const coast = fixture.coast.map((node) => {
    const index = node.row * artifact.width + node.col;
    const deltaCm = Math.abs(artifact.values[index] - node.expected) * 100;
    for (const neighbor of node.invalidNeighbors) {
      const neighborIndex = nodeIndexAt(artifact, neighbor.lat, neighbor.lon);
      if (neighborIndex >= 0 && artifact.valid[neighborIndex] !== 0) coastMaskDiffs += 1;
    }
    return { row: node.row, col: node.col, deltaCm, checkedInvalid: node.invalidNeighbors.length };
  });

  const exactDeltas = exact.map((entry) => entry.deltaCm);
  const randomDeltas = random.map((entry) => entry.deltaCm);
  const coastDeltas = coast.map((entry) => entry.deltaCm);
  const all = [...exactDeltas, ...randomDeltas, ...coastDeltas];

  const report = {
    points: all.length,
    randomPoints: random.length,
    exactNodes: exact.length,
    coastPoints: coast.length,
    maskDiffs,
    coastMaskDiffs,
    maxDeltaCm: all.length > 0 ? Math.max(...all) : 0,
    p95DeltaCm: percentile(all, 0.95),
    exactMaxDeltaCm: exactDeltas.length > 0 ? Math.max(...exactDeltas) : 0,
    randomMaxDeltaCm: randomDeltas.length > 0 ? Math.max(...randomDeltas) : 0,
    randomP95DeltaCm: percentile(randomDeltas, 0.95),
    coastMaxDeltaCm: coastDeltas.length > 0 ? Math.max(...coastDeltas) : 0,
    decimationMaxCm: null,
    decimationP95Cm: null,
    random,
    exact,
    coast,
  };

  const failures = [];
  if (report.maskDiffs !== 0) failures.push(`máscara com ${report.maskDiffs} nó(s) divergente(s)`);
  if (report.coastMaskDiffs !== 0)
    failures.push(`costa com ${report.coastMaskDiffs} vizinho(s) mascarado(s) divergente(s)`);
  if (report.maxDeltaCm > maxToleranceCm) {
    failures.push(`max |Δ| ${round(report.maxDeltaCm)} cm > ${maxToleranceCm} cm`);
  }
  if (report.p95DeltaCm > p95ToleranceCm) {
    failures.push(`P95 ${round(report.p95DeltaCm)} cm > ${p95ToleranceCm} cm`);
  }
  if (failures.length > 0) fail(`G1 AUSGeoid2020 (fixture): ${failures.join('; ')}.`);
  return report;
}

/** Lê o `.geo1` publicado e reexecuta o G1 contra a fixture portátil. */
export function checkAuArtifactPortable({ artifactPath = AU_GEO1_FILE, fixturePath = AU_SAMPLE_FIXTURE } = {}) {
  if (!existsSync(artifactPath)) fail(`artefato ausente em "${artifactPath}" (rode --build au-ausgeoid2020 --write).`);
  const buffer = readFileSync(artifactPath);
  const parsed = readGeo1(buffer);
  const artifact = artifactGrid(parsed);
  const reference = loadAuFixture({ fixturePath });
  const fidelity = verifyFidelityPortable({ artifact, reference });
  return {
    bytes: buffer.byteLength,
    sha256: sha256Hex(buffer),
    parsed,
    reference,
    fidelity,
  };
}

/**
 * Lê o `.geo1` publicado e reexecuta o G1.
 *
 * Prefere a fonte oficial em cache; sem ela, cai para a fixture portátil.
 * Com `portable: true` a fixture é forçada mesmo com a fonte presente.
 */
export function checkAuArtifact({ sourcePath = AU_SOURCE_GSB, artifactPath = AU_GEO1_FILE, portable = false } = {}) {
  if (portable) return checkAuArtifactPortable({ artifactPath });
  if (!existsSync(sourcePath) && existsSync(AU_SAMPLE_FIXTURE)) {
    return checkAuArtifactPortable({ artifactPath });
  }
  if (!existsSync(sourcePath) && !existsSync(AU_SAMPLE_FIXTURE)) {
    fail(
      `nem fonte em "${sourcePath}" nem fixture em "${AU_SAMPLE_FIXTURE}" estão disponíveis. ` +
        'Baixe AUSGeoid2020_20180201.gsb para o cache ou restaure a fixture para rodar o G1.'
    );
  }
  if (!existsSync(artifactPath)) fail(`artefato ausente em "${artifactPath}" (rode --build au-ausgeoid2020 --write).`);
  const buffer = readFileSync(artifactPath);
  const parsed = readGeo1(buffer);
  const source = loadAuSource({ sourcePath });
  const sourceGrid = readSourceGrid(source);
  const decimated = decimateGrid(sourceGrid);
  const fidelity = verifyFidelity({ decimated, parsed, sourceGrid });
  return {
    bytes: buffer.byteLength,
    sha256: sha256Hex(buffer),
    parsed,
    source,
    sourceGrid,
    decimated,
    fidelity,
    reference: { kind: 'source', path: sourcePath, bytes: source.bytes, sha256: source.sha256 },
  };
}

/** Publica `public/geoid/candidates/au-ausgeoid2020.{geo1,json}` (sem tocar no app). */
export function writeAuArtifacts(result) {
  mkdirSync(dirname(AU_GEO1_FILE), { recursive: true });
  const manifest = buildAuManifest(result);
  writeFileSync(AU_GEO1_FILE, result.buffer);
  writeFileSync(AU_GEO1_MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  mkdirSync(dirname(AU_SAMPLE_FIXTURE), { recursive: true });
  writeFileSync(AU_SAMPLE_FIXTURE, `${JSON.stringify(result.sampleFixture, null, 2)}\n`);
  return { manifest };
}

export default {
  buildAuGeo1,
  buildAuManifest,
  buildAuSampleFixture,
  checkAuArtifact,
  checkAuArtifactPortable,
  writeAuArtifacts,
};
