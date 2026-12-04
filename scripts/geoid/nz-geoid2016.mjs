#!/usr/bin/env node
/* global URL -- build NZ roda no Node, nunca no bundle de browser */
/**
 * NZGeoid2016 (LINZ) → GEO1 — fatia S8a do deepwork `geoides-abertos-multimodelo`.
 *
 * Entrada: `New_Zealand_Quasigeoid_2016.sid`, o ASCII oficial da LINZ (apesar
 * da extensão), lido pelo adapter `linz-sid`:
 *
 *   nrows ncols lat0 lon0 dlat dlon  =  2101 1801 -25 160 1 1  (passos em arcmin)
 *
 * A grade cobre 25°S–60°S e **160°E–190°E**: cruza o antimeridiano. O adapter
 * preserva `row0 = norte`; este módulo:
 *
 *   1. decima 1′ → 2′ pela média do bloco 2×2 ancorado no nó par (a última
 *      linha/coluna ímpar não existe, então a borda usa média de 2 ou 1 nó);
 *   2. inverte as linhas para `ROW0_SOUTH` (orientation 0 do GEO1), com
 *      `lat0 = -60`; a longitude continua **leste contínua** 160 → 190, sem
 *      duplicar a coluna de 180 nem espelhar o lado oeste. O leitor enrola a
 *      consulta, então 179,9°E e 179,9°W caem em colunas distintas;
 *   3. quantiza em `int16` centímetros (`scale = 0,01`), o que limita o erro
 *      de quantização a 0,5 cm.
 *
 * Gate G1 (`verifyFidelity`): compara o `.geo1` lido de volta (`readGeo1`)
 * com a **fonte decimada** em 600 pontos aleatórios (seed fixa), 30 nós
 * exatos e 10 latitudes × 2 lados do antimeridiano. Exige `max |Δ| ≤ 1,0 cm`
 * e `P95 ≤ 0,6 cm`; os pontos do antimeridiano provam que o valor em 179,9°W
 * não é o espelho de 179,9°E.
 *
 * Não há oráculo independente confirmado (LINZ coordinate converter não foi
 * exercitado): a verificação é `fidelity-only`, não paridade.
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import linzSid from './adapters/linz-sid.mjs';
import { buildGeo1, encodeInt16Cm, readGeo1, sha256Hex } from './format.mjs';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));

export const NZ_MODEL_ID = 'nzgeoid2016';
export const NZ_GRID_ID = 'NZ';
export const NZ_SOURCE_SID = join(
  ROOT,
  'scripts/.cache/geoid/nz_extract/NZGeoid2016 sid/New_Zealand_Quasigeoid_2016.sid'
);
export const NZ_SOURCE_ZIP = join(ROOT, 'scripts/.cache/geoid/nzgeoid2016.zip');
export const NZ_GEO1_FILE = join(ROOT, 'public/geoid/candidates/nz-nzgeoid2016.geo1');
export const NZ_GEO1_MANIFEST = join(ROOT, 'public/geoid/candidates/nz-nzgeoid2016.json');
/** Amostra portátil do G1 (sem depender do SID de 38 MB no CI). */
export const NZ_SAMPLE_FIXTURE = join(ROOT, 'src/lib/__tests__/fixtures/nzgeoid2016-decimated-samples.json');

/** Fator de decimação 1′ → 2′. */
export const NZ_DECIMATION_FACTOR = 2;
/** Resolução nativa e embarcada, em graus. */
export const NZ_LAT_STEP_NATIVE = 1 / 60;
export const NZ_LON_STEP_NATIVE = 1 / 60;

/** Limites do gate G1. */
export const NZ_FIDELITY_LIMITS = Object.freeze({
  maxDeltaCm: 1.0,
  p95DeltaCm: 0.6,
  /** O gate exige ≥ 500; 600 dá folga e cobre as duas metades do domínio. */
  randomPoints: 600,
  exactNodes: 30,
  seamLatitudes: 10,
});

export const NZ_LICENSE = Object.freeze({
  id: 'CC-BY-4.0',
  url: 'https://www.linz.govt.nz/products-services/data/licensing-and-using-data',
  text: 'You can use, remix, distribute, and build on Toitū Te Whenua data, even commercially, as much as you like via our open Creative Commons license – as long as you credit us as the original source.',
  attribution: '© Toitū Te Whenua Land Information New Zealand (LINZ)',
});

const SOURCE_LAYOUT = 'LINZ ASCII: nrows ncols lat0 lon0 dlat dlon (lat/lon em graus, passos em arcmin)';
const SOURCE_ZIP_SHA256 = '236215ada6bcbeee422ce51bd83544bc414bcc922f76c125178fc29828d6e007';
const SOURCE_SID_SHA256 = 'c642bfd1b9f1bfaa417840ae28a9c6a4ae057033bc54469c89bd81c820a8499d';

function fail(message) {
  throw new Error(message);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

function round(value, digits = 3) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

/** Hash de um arquivo sem carregar duas cópias grandes em memória. */

/**
 * Lê o SID oficial e valida a geometria que o resto do pipeline assume.
 * `sourcePath` permite testar com o fixture, mas o caminho default é o cache.
 */
export function loadNzSource({ sourcePath = NZ_SOURCE_SID } = {}) {
  if (!existsSync(sourcePath)) {
    fail(
      `NZGeoid2016: fonte ausente em "${sourcePath}". ` +
        'Baixe nzgeoid2016_sid_0.zip e extraia o .sid no cache (ver scripts/.cache/geoid/REPORT.md).'
    );
  }
  const bytes = readFileSync(sourcePath);
  const sha256 = sha256Hex(bytes);
  assert(
    sha256 === SOURCE_SID_SHA256,
    `NZGeoid2016: sha256 da fonte ${sha256} ≠ ${SOURCE_SID_SHA256} (arquivo trocado/corrompido).`
  );
  const parsed = linzSid.parse({
    buffer: bytes,
    meta: { gridId: NZ_GRID_ID, quantity: 'ZETA' },
  });
  const grid = parsed.grids[0];
  assert(parsed.grids.length === 1, `linz-sid devolveu ${parsed.grids.length} grades; esperado 1.`);
  assert(grid.orientation === 'ROW0_NORTH', `orientação da fonte ${grid.orientation}; esperado ROW0_NORTH.`);
  assert(grid.width === 1801 && grid.height === 2101, `dimensões ${grid.width}×${grid.height}; esperado 1801×2101.`);
  assert(
    Math.abs(grid.latStep - NZ_LAT_STEP_NATIVE) < 1e-12 && Math.abs(grid.lonStep - NZ_LON_STEP_NATIVE) < 1e-12,
    `passos ${grid.latStep}×${grid.lonStep}; esperado 1′×1′.`
  );
  assert(grid.lat0 === -25, `lat0=${grid.lat0}; esperado -25 (row 0 norte).`);
  assert(grid.lon0 === 160, `lon0=${grid.lon0}; esperado 160.`);
  const lonEast = grid.lon0 + (grid.width - 1) * grid.lonStep;
  assert(Math.abs(lonEast - 190) < 1e-12, `borda leste ${lonEast}; esperado 190.`);

  return {
    path: sourcePath,
    bytes: bytes.byteLength,
    sha256,
    grid,
    lonEast,
    crossesAntimeridian: lonEast > 180,
  };
}

/**
 * Decima a grade por `factor` em latitude e longitude.
 *
 * Cada nó alvo `(r, c)` é a média dos nós de origem `(2r+dy, 2c+dx)`,
 * `dy, dx ∈ {0,1}`, recortada nas bordas (a última linha/coluna pode ter
 * 2 ou 1 nó). Âncora no nó par preserva os cantos exatos -25/-60 e 160/190.
 *
 * @returns {{width:number,height:number,lat0:number,lon0:number,latStep:number,lonStep:number,
 *   orientation:'ROW0_NORTH',values:Float64Array,nodes:number,factor:number}}
 */
export function decimateGrid(grid, factor = NZ_DECIMATION_FACTOR) {
  assert(grid.orientation === 'ROW0_NORTH', `decimateGrid: orientação ${grid.orientation} (esperado ROW0_NORTH).`);
  assert(Number.isInteger(factor) && factor >= 1, `decimateGrid: fator ${factor} inválido.`);
  assert(grid.width > 1 && grid.height > 1, 'decimateGrid: grade degenerada.');
  const width = Math.floor((grid.width - 1) / factor) + 1;
  const height = Math.floor((grid.height - 1) / factor) + 1;
  const nodes = width * height;
  const values = new Float64Array(nodes);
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
          sum += grid.values[sourceRow * grid.width + sourceCol];
          count += 1;
        }
      }
      values[row * width + col] = sum / count;
    }
  }
  return {
    width,
    height,
    nodes,
    lat0: grid.lat0,
    lon0: grid.lon0,
    latStep: grid.latStep * factor,
    lonStep: grid.lonStep * factor,
    orientation: 'ROW0_NORTH',
    factor,
    values,
  };
}

/**
 * Converte a grade decimada (row0 norte) para o armazenamento GEO1
 * `orientation: 0` (row0 sul), invertendo a ordem das linhas.
 */
export function toGeo1Grid(decimated) {
  assert(decimated.orientation === 'ROW0_NORTH', 'toGeo1Grid: esperava grade row0 norte.');
  const { width, height } = decimated;
  const values = new Float64Array(decimated.nodes);
  for (let row = 0; row < height; row += 1) {
    const sourceRow = height - 1 - row;
    for (let col = 0; col < width; col += 1) {
      values[row * width + col] = decimated.values[sourceRow * width + col];
    }
  }
  return {
    id: NZ_GRID_ID,
    quantity: 'ZETA',
    dtype: 'INT16',
    orientation: 'ROW0_SOUTH',
    width,
    height,
    lat0: decimated.lat0 - (height - 1) * decimated.latStep,
    lon0: decimated.lon0,
    latStep: decimated.latStep,
    lonStep: decimated.lonStep,
    values,
  };
}

/** Semente fixa do G1: "NZ2016" em hex. */
export const NZ_FIDELITY_SEED = 0x4e5a32303136;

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
 * Amostragem bilinear no referencial do grid (respeita `orientation` e enrola
 * a longitude). Espelha a semântica do leitor GEO1; usada nos dois lados do
 * gate, então o erro medido é só o da decimação/quantização.
 */
export function sampleBilinear(grid, lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const { width, height, lat0, lon0, latStep, lonStep, values } = grid;
  const row = grid.orientation === 'ROW0_NORTH' ? (lat0 - lat) / latStep : (lat - lat0) / latStep;
  const col = wrapDeltaLon(lon - lon0) / lonStep;
  if (!Number.isFinite(row) || !Number.isFinite(col)) return null;
  if (row < 0 || row > height - 1 || col < 0 || col > width - 1) return null;
  const row0 = Math.min(Math.floor(row), height - 1);
  const col0 = Math.min(Math.floor(col), width - 1);
  const row1 = Math.min(row0 + 1, height - 1);
  const col1 = Math.min(col0 + 1, width - 1);
  const fy = row - row0;
  const fx = col - col0;
  const v00 = values[row0 * width + col0];
  const v01 = values[row0 * width + col1];
  const v10 = values[row1 * width + col0];
  const v11 = values[row1 * width + col1];
  const top = v00 + (v01 - v00) * fx;
  const bottom = v10 + (v11 - v10) * fx;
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
  const grid = parsed.grids.find((candidate) => candidate.id === NZ_GRID_ID);
  assert(grid, `GEO1 sem a grade ${NZ_GRID_ID}.`);
  const raw = grid.rawValues();
  const values = new Float64Array(raw.length);
  for (let node = 0; node < raw.length; node += 1) values[node] = raw[node] * grid.scale + grid.offset;
  return {
    width: grid.width,
    height: grid.height,
    lat0: grid.lat0,
    lon0: grid.lon0,
    latStep: grid.latStep,
    lonStep: grid.lonStep,
    orientation: grid.orientation,
    values,
  };
}

/** 30 nós determinísticos, com prioridade para cantos e bordas do antimeridiano. */
export function exactNodeSelection(width, height) {
  const selected = [];
  const seen = new Set();
  const push = (row, col) => {
    if (selected.length >= NZ_FIDELITY_LIMITS.exactNodes) return;
    if (row < 0 || row >= height || col < 0 || col >= width) return;
    const key = `${row}:${col}`;
    if (seen.has(key)) return;
    seen.add(key);
    selected.push({ row, col });
  };
  for (const [row, col] of [
    [0, 0],
    [0, width - 1],
    [height - 1, 0],
    [height - 1, width - 1],
  ]) {
    push(row, col);
  }
  // Colunas 600/601 = 180° e 179,966°W (a costura), em várias latitudes.
  for (const row of [0, 175, 350, 525, 700, 875, height - 1]) {
    push(row, 600);
    push(row, 601);
  }
  for (let index = 0; selected.length < NZ_FIDELITY_LIMITS.exactNodes && index < 200; index += 1) {
    push((index * 97) % height, (index * 131) % width);
  }
  return selected;
}

/**
 * Latitudes onde os dois lados de 179,9° diferem ≥ 10 cm — sinal inequívoco
 * para o teste de espelhamento. Se houver menos que o mínimo, o gate falha.
 */
export function selectSeamLatitudes(decimated, count = NZ_FIDELITY_LIMITS.seamLatitudes) {
  const candidates = [];
  for (let lat = -59; lat <= -26; lat += 0.1) {
    const eastValue = sampleBilinear(decimated, lat, 179.9);
    const westValue = sampleBilinear(decimated, lat, -179.9);
    if (eastValue === null || westValue === null) continue;
    const separationCm = Math.abs(eastValue - westValue) * 100;
    if (separationCm >= 10) candidates.push({ lat, separationCm });
  }
  assert(candidates.length >= count, `só ${candidates.length} latitude(s) com separação ≥ 10 cm no antimeridiano.`);
  const chosen = [];
  for (let index = 0; index < count; index += 1) {
    const position = Math.round((index * (candidates.length - 1)) / (count - 1));
    chosen.push(candidates[position]);
  }
  return chosen;
}

/**
 * Gate G1: `.geo1` × fonte decimada.
 *
 * - `exact`: 30 nós do arquivo; a coordenada sai do descritor e a referência
 *   decimada é amostrada nela (prova o mapeamento lat/lon, o flip de linhas e
 *   a costura);
 * - `random`: 600 pontos (seed fixa), metade em 160–180°E e metade em
 *   180–170°W;
 * - `seam`: 10 latitudes × os dois lados (179,9°E e 179,9°W); além do Δ contra
 *   o lado correto, mede a distância ao valor do lado espelhado para provar
 *   que não há espelhamento, e confere que 180° e -180° devolvem o mesmo nó.
 */
export function verifyFidelity({ decimated, parsed, sourceGrid = null }) {
  const artifact = artifactGrid(parsed);
  assert(artifact.orientation === 'ROW0_SOUTH', `artefato orientation=${artifact.orientation}.`);
  assert(artifact.width === decimated.width && artifact.height === decimated.height, 'dimensões do artefato ≠ fonte.');
  assert(artifact.lat0 === decimated.lat0 - (decimated.height - 1) * decimated.latStep, 'lat0 do artefato ≠ flip.');

  const exact = [];
  let exactMax = 0;
  for (const { row, col } of exactNodeSelection(decimated.width, decimated.height)) {
    const lat = artifact.lat0 + row * artifact.latStep;
    const lon = artifact.lon0 + col * artifact.lonStep;
    const reference = sampleBilinear(decimated, lat, lon);
    const actual = artifact.values[row * artifact.width + col];
    assert(reference !== null && Number.isFinite(actual), `nó exato ${row},${col} sem valor.`);
    const deltaCm = Math.abs(actual - reference) * 100;
    exactMax = Math.max(exactMax, deltaCm);
    exact.push({ row, col, lat, lon, reference, actual, deltaCm });
  }

  const rng = mulberry32(NZ_FIDELITY_SEED);
  const random = [];
  const randomDeltas = [];
  const decimationDeltas = [];
  for (let index = 0; index < NZ_FIDELITY_LIMITS.randomPoints; index += 1) {
    const lat = -59.999 + rng() * (60 - 25 - 0.002);
    const east = rng() < 0.5;
    const lon = east ? 160.001 + rng() * (180 - 160 - 0.002) : -180 + 0.001 + rng() * (180 - 170 - 0.002);
    const reference = sampleBilinear(decimated, lat, lon);
    const actual = sampleBilinear(artifact, lat, lon);
    assert(reference !== null && actual !== null, `ponto aleatório ${lat},${lon} fora da grade.`);
    const deltaCm = Math.abs(actual - reference) * 100;
    randomDeltas.push(deltaCm);
    random.push({ lat, lon, reference, actual, deltaCm });
    if (sourceGrid) {
      const original = sampleBilinear(sourceGrid, lat, lon);
      if (original !== null) decimationDeltas.push(Math.abs(actual - original) * 100);
    }
  }

  const chosen = selectSeamLatitudes(decimated);

  const seam = [];
  let seamMax = 0;
  let seamMinMirror = Infinity;
  let equivalentAt180 = 0;
  for (const { lat } of chosen) {
    const eastValue = sampleBilinear(decimated, lat, 179.9);
    const westValue = sampleBilinear(decimated, lat, -179.9);
    for (const [lon, mirrorLon, reference] of [
      [179.9, -179.9, eastValue],
      [-179.9, 179.9, westValue],
    ]) {
      const actual = sampleBilinear(artifact, lat, lon);
      assert(actual !== null, `antimeridiano ${lat},${lon} fora da grade.`);
      const deltaCm = Math.abs(actual - reference) * 100;
      seamMax = Math.max(seamMax, deltaCm);
      // Se houvesse espelhamento, `actual` seria o valor do outro lado.
      const mirrorActual = sampleBilinear(artifact, lat, mirrorLon);
      assert(mirrorActual !== null, `antimeridiano espelhado ${lat},${mirrorLon} fora da grade.`);
      const mirrorDistanceCm = Math.abs(actual - mirrorActual) * 100;
      seamMinMirror = Math.min(seamMinMirror, mirrorDistanceCm);
      seam.push({ lat, lon, mirrorLon, reference, actual, deltaCm, mirrorDistanceCm });
    }
    // 180° e -180° são a mesma coluna: o delta tem de ser exatamente 0.
    const plus180 = sampleBilinear(artifact, lat, 180);
    const minus180 = sampleBilinear(artifact, lat, -180);
    equivalentAt180 = Math.max(equivalentAt180, Math.abs(plus180 - minus180) * 100);
  }

  const deltas = randomDeltas;
  const report = {
    points: exact.length + random.length + seam.length,
    randomPoints: random.length,
    exactNodes: exact.length,
    seamPoints: seam.length,
    maxDeltaCm: Math.max(exactMax, seamMax, ...deltas),
    p95DeltaCm: percentile(deltas, 0.95),
    exactMaxDeltaCm: exactMax,
    seamMaxDeltaCm: seamMax,
    seamMinMirrorDeltaCm: seamMinMirror,
    equivalentAt180Cm: equivalentAt180,
    decimationMaxCm: decimationDeltas.length > 0 ? Math.max(...decimationDeltas) : null,
    decimationP95Cm: decimationDeltas.length > 0 ? percentile(decimationDeltas, 0.95) : null,
    random,
    exact,
    seam,
  };

  const failures = [];
  if (report.maxDeltaCm > NZ_FIDELITY_LIMITS.maxDeltaCm) {
    failures.push(`max |Δ| ${round(report.maxDeltaCm)} cm > ${NZ_FIDELITY_LIMITS.maxDeltaCm} cm`);
  }
  if (report.p95DeltaCm > NZ_FIDELITY_LIMITS.p95DeltaCm) {
    failures.push(`P95 ${round(report.p95DeltaCm)} cm > ${NZ_FIDELITY_LIMITS.p95DeltaCm} cm`);
  }
  if (report.seamMaxDeltaCm > NZ_FIDELITY_LIMITS.maxDeltaCm) {
    failures.push(`antimeridiano max |Δ| ${round(report.seamMaxDeltaCm)} cm`);
  }
  if (!(report.seamMinMirrorDeltaCm > NZ_FIDELITY_LIMITS.maxDeltaCm)) {
    failures.push(
      `separação mínima entre lados no antimeridiano ${round(report.seamMinMirrorDeltaCm)} cm ` +
        `≤ ${NZ_FIDELITY_LIMITS.maxDeltaCm} cm (espelhamento não descartado)`
    );
  }
  if (!(report.equivalentAt180Cm === 0)) {
    failures.push(`180°/-180° diferem em ${round(report.equivalentAt180Cm)} cm (coluna duplicada?)`);
  }
  if (failures.length > 0) fail(`G1 NZGeoid2016: ${failures.join('; ')}.`);
  return report;
}

const MODEL_TEMPLATE = Object.freeze({
  id: NZ_MODEL_ID,
  title: 'NZGeoid2016',
  provider: 'Toitū Te Whenua — Land Information New Zealand (LINZ)',
  licenseId: 'CC_BY_4_0',
  licenseText: `CC BY 4.0 — ${NZ_LICENSE.attribution}`,
  licenseUrl: NZ_LICENSE.url,
  version: '2016',
  datum: 'NZVD2016',
  region: 'Nova Zelândia',
  heightType: 'NORMAL',
  quantity: 'ZETA',
  kernel: 'BILINEAR',
  // O dia/mês da publicação não foi confirmado; 0 = desconhecido no descritor.
  modelDate: 0,
  retrievedAt: 20261203,
});

/**
 * Constrói o GEO1 em memória e roda o G1 contra a fonte decimada.
 * Não escreve nada; `writeNzArtifacts` publica em `public/geoid/candidates/`.
 */
export function buildNzGeo1({ sourcePath = NZ_SOURCE_SID } = {}) {
  const source = loadNzSource({ sourcePath });
  const decimated = decimateGrid(source.grid);
  const storage = toGeo1Grid(decimated);
  const raw = encodeInt16Cm(storage.values, { scale: 0.01 });
  const grid = {
    id: storage.id,
    model: MODEL_TEMPLATE.id,
    quantity: storage.quantity,
    dtype: storage.dtype,
    orientation: storage.orientation,
    width: storage.width,
    height: storage.height,
    lat0: storage.lat0,
    lon0: storage.lon0,
    latStep: storage.latStep,
    lonStep: storage.lonStep,
    values: raw,
    scale: 0.01,
  };
  const buffer = buildGeo1({
    models: [{ ...MODEL_TEMPLATE, grids: [NZ_GRID_ID] }],
    grids: [grid],
    strings: [
      `modelo-id=${NZ_MODEL_ID}`,
      'fonte=Toitū Te Whenua LINZ / NZGeoid2016',
      'gate=G1 fidelity-only (fonte decimada)',
    ],
  });
  const parsed = readGeo1(buffer);
  const fidelity = verifyFidelity({ decimated, parsed, sourceGrid: source.grid });

  return {
    buffer,
    parsed,
    sha256: sha256Hex(buffer),
    bytes: buffer.byteLength,
    model: MODEL_TEMPLATE,
    grid,
    decimated,
    fidelity,
    source: {
      path: source.path,
      bytes: source.bytes,
      sha256: source.sha256,
      lat0: source.grid.lat0,
      lon0: source.grid.lon0,
      lonEast: source.lonEast,
      crossesAntimeridian: source.crossesAntimeridian,
      width: source.grid.width,
      height: source.grid.height,
    },
  };
}

/** Manifesto JSON do candidato (bytes/sha256, licença, geometria e gate G1). */
export function buildNzManifest(result, { sourceZipBytes = null } = {}) {
  const grid = result.parsed.grids.find((candidate) => candidate.id === NZ_GRID_ID);
  assert(grid, `manifesto: grade ${NZ_GRID_ID} ausente.`);
  const fidelity = result.fidelity;
  return {
    format: 'GEO1',
    formatVersion: result.parsed.formatVersion,
    arquivo: 'nz-nzgeoid2016.geo1',
    bytes: result.bytes,
    sha256: result.sha256,
    binaryId: NZ_MODEL_ID,
    status: 'candidate',
    verification: 'fidelity-only',
    modelo: {
      id: result.model.id,
      idCompleto: 'nzgeoid2016',
      title: result.model.title,
      provider: result.model.provider,
      licenseId: NZ_LICENSE.id,
      licenseText: result.model.licenseText,
      licenseUrl: result.model.licenseUrl,
      attribution: NZ_LICENSE.attribution,
      datum: result.model.datum,
      region: result.model.region,
      heightType: result.model.heightType,
      quantity: result.model.quantity,
      kernel: result.model.kernel,
      version: result.model.version,
      modelDate: result.model.modelDate,
      retrievedAt: result.model.retrievedAt,
    },
    dims: {
      models: 1,
      gridCount: 1,
      nodes: grid.nodes,
      grids: [{ id: grid.id, width: grid.width, height: grid.height, nodes: grid.nodes }],
    },
    datas: {
      modeloData: '2016',
      sondagemEm: '2026-12-03',
      geradoEm: null,
    },
    decimacao: {
      de: '1′',
      para: '2′',
      fator: result.decimated.factor,
      metodo: 'média do bloco 2×2 ancorado no nó par, recortada na última linha/coluna',
      quantizacao: 'int16 cm (scale 0.01)',
    },
    antimeridiano: {
      cruza: true,
      lon0: result.source.lon0,
      lonLeste: result.source.lonEast,
      nota:
        'armazenamento leste contínuo 160→190; longitude enrolada na consulta; ' +
        '180° e -180° são a mesma coluna (sem duplicação nem espelhamento)',
    },
    gate: {
      kind: 'fidelity',
      oracle: null,
      reference: 'fonte LINZ decimada 2′ (não o arquivo 1′ original)',
      seed: `0x${NZ_FIDELITY_SEED.toString(16)}`,
      randomPoints: fidelity.randomPoints,
      exactNodes: fidelity.exactNodes,
      seamPoints: fidelity.seamPoints,
      maxDeltaCm: round(fidelity.maxDeltaCm),
      p95DeltaCm: round(fidelity.p95DeltaCm),
      exactMaxDeltaCm: round(fidelity.exactMaxDeltaCm),
      seamMaxDeltaCm: round(fidelity.seamMaxDeltaCm),
      seamMinMirrorDeltaCm: round(fidelity.seamMinMirrorDeltaCm),
      equivalentAt180Cm: round(fidelity.equivalentAt180Cm),
      decimationMaxCm: fidelity.decimationMaxCm === null ? null : round(fidelity.decimationMaxCm),
      decimationP95Cm: fidelity.decimationP95Cm === null ? null : round(fidelity.decimationP95Cm),
    },
    fontes: {
      origem: {
        arquivo: 'New_Zealand_Quasigeoid_2016.sid',
        bytes: result.source.bytes,
        sha256: result.source.sha256,
        layout: SOURCE_LAYOUT,
        header: '2101 1801 -25.0000 160.0000 1.00 1.00',
      },
      arquivo: {
        nome: 'nzgeoid2016_sid_0.zip',
        bytes: sourceZipBytes,
        sha256: SOURCE_ZIP_SHA256,
        url: 'https://www.linz.govt.nz/sites/default/files/nzgeoid2016_sid_0.zip',
      },
      license: {
        id: NZ_LICENSE.id,
        text: NZ_LICENSE.text,
        url: NZ_LICENSE.url,
        attribution: NZ_LICENSE.attribution,
      },
    },
  };
}

/** Carrega a fixture portátil (sem o SID de 38 MB) e valida a forma mínima. */
function loadNzFixture({ fixturePath = NZ_SAMPLE_FIXTURE } = {}) {
  if (!existsSync(fixturePath)) {
    fail(
      `fixture portátil ausente em "${fixturePath}". ` +
        'Baixe nzgeoid2016_sid_0.zip para o cache ou restaure a fixture para rodar o G1.'
    );
  }
  const bytes = readFileSync(fixturePath);
  let fixture;
  try {
    fixture = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    fail(`fixture portátil inválida em "${fixturePath}": ${error instanceof Error ? error.message : String(error)}.`);
  }
  assert(fixture?.modelId === NZ_MODEL_ID, `fixture com modelId "${fixture?.modelId}"; esperado ${NZ_MODEL_ID}.`);
  const grid = fixture.grid;
  assert(
    grid && Number.isInteger(grid.width) && Number.isInteger(grid.height) && grid.width > 1 && grid.height > 1,
    `fixture portátil com grid inválido em "${fixturePath}".`
  );
  for (const key of ['points', 'nodes', 'seam']) {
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

/** G1 portátil: compara o artefato com os pontos congelados da fixture. */
function verifyFidelityPortable({ artifact, reference }) {
  const { fixture } = reference;
  assert(
    artifact.width === reference.width && artifact.height === reference.height,
    `artefato ${artifact.width}×${artifact.height} ≠ fixture ${reference.width}×${reference.height}.`
  );

  const maxToleranceCm = fixture.limits?.maxDeltaCm ?? NZ_FIDELITY_LIMITS.maxDeltaCm;
  const p95ToleranceCm = fixture.limits?.p95DeltaCm ?? NZ_FIDELITY_LIMITS.p95DeltaCm;

  const sample = (lat, lon, label) => {
    const value = sampleBilinear(artifact, lat, lon);
    assert(value !== null, `${label} ${lat},${lon} fora da grade do artefato.`);
    return value;
  };

  const exact = fixture.nodes.map((node) => {
    const actual = sample(node.lat, node.lon, `nó ${node.row},${node.col}`);
    return { row: node.row, col: node.col, deltaCm: Math.abs(actual - node.expected) * 100 };
  });

  const random = fixture.points.map((point) => {
    const actual = sample(point.lat, point.lon, 'ponto');
    return { lat: point.lat, lon: point.lon, deltaCm: Math.abs(actual - point.expected) * 100 };
  });

  const seam = [];
  let seamMinMirror = Infinity;
  for (const point of fixture.seam) {
    const actual = sample(point.lat, point.lon, 'antimeridiano');
    const mirror = sample(point.lat, point.mirrorLon, 'antimeridiano espelhado');
    seamMinMirror = Math.min(seamMinMirror, Math.abs(actual - mirror) * 100);
    seam.push({ lat: point.lat, lon: point.lon, deltaCm: Math.abs(actual - point.expected) * 100 });
  }

  let equivalentAt180 = 0;
  for (const lat of [-25, -35, -45, -55, -60]) {
    const plus180 = sample(lat, 180, '180°');
    const minus180 = sample(lat, -180, '-180°');
    equivalentAt180 = Math.max(equivalentAt180, Math.abs(plus180 - minus180) * 100);
  }

  const exactDeltas = exact.map((entry) => entry.deltaCm);
  const randomDeltas = random.map((entry) => entry.deltaCm);
  const seamDeltas = seam.map((entry) => entry.deltaCm);
  const all = [...exactDeltas, ...randomDeltas, ...seamDeltas];

  const report = {
    points: all.length,
    randomPoints: random.length,
    exactNodes: exact.length,
    seamPoints: seam.length,
    maxDeltaCm: all.length > 0 ? Math.max(...all) : 0,
    p95DeltaCm: percentile(randomDeltas, 0.95),
    exactMaxDeltaCm: exactDeltas.length > 0 ? Math.max(...exactDeltas) : 0,
    seamMaxDeltaCm: seamDeltas.length > 0 ? Math.max(...seamDeltas) : 0,
    seamMinMirrorDeltaCm: seamMinMirror,
    equivalentAt180Cm: equivalentAt180,
    decimationMaxCm: null,
    decimationP95Cm: null,
    random,
    exact,
    seam,
  };

  const failures = [];
  if (report.maxDeltaCm > maxToleranceCm) {
    failures.push(`max |Δ| ${round(report.maxDeltaCm)} cm > ${maxToleranceCm} cm`);
  }
  if (report.p95DeltaCm > p95ToleranceCm) {
    failures.push(`P95 ${round(report.p95DeltaCm)} cm > ${p95ToleranceCm} cm`);
  }
  if (!(report.seamMinMirrorDeltaCm > maxToleranceCm)) {
    failures.push(
      `separação mínima entre lados no antimeridiano ${round(report.seamMinMirrorDeltaCm)} cm ` +
        `≤ ${maxToleranceCm} cm (espelhamento não descartado)`
    );
  }
  if (report.equivalentAt180Cm !== 0) {
    failures.push(`180°/-180° diferem em ${round(report.equivalentAt180Cm)} cm (coluna duplicada?)`);
  }
  if (failures.length > 0) fail(`G1 NZGeoid2016 (fixture): ${failures.join('; ')}.`);
  return report;
}

/** Lê o `.geo1` publicado e reexecuta o G1 contra a fixture portátil. */
export function checkNzArtifactPortable({ artifactPath = NZ_GEO1_FILE, fixturePath = NZ_SAMPLE_FIXTURE } = {}) {
  if (!existsSync(artifactPath)) fail(`artefato ausente em "${artifactPath}" (rode --build nz-nzgeoid2016 --write).`);
  const buffer = readFileSync(artifactPath);
  const parsed = readGeo1(buffer);
  const artifact = artifactGrid(parsed);
  const reference = loadNzFixture({ fixturePath });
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
export function checkNzArtifact({ sourcePath = NZ_SOURCE_SID, artifactPath = NZ_GEO1_FILE, portable = false } = {}) {
  if (portable) return checkNzArtifactPortable({ artifactPath });
  if (!existsSync(sourcePath) && existsSync(NZ_SAMPLE_FIXTURE)) {
    return checkNzArtifactPortable({ artifactPath });
  }
  if (!existsSync(sourcePath) && !existsSync(NZ_SAMPLE_FIXTURE)) {
    fail(
      `nem fonte em "${sourcePath}" nem fixture em "${NZ_SAMPLE_FIXTURE}" estão disponíveis. ` +
        'Baixe nzgeoid2016_sid_0.zip para o cache ou restaure a fixture para rodar o G1.'
    );
  }
  if (!existsSync(artifactPath)) fail(`artefato ausente em "${artifactPath}" (rode --build nz-nzgeoid2016 --write).`);
  const buffer = readFileSync(artifactPath);
  const parsed = readGeo1(buffer);
  const source = loadNzSource({ sourcePath });
  const decimated = decimateGrid(source.grid);
  const fidelity = verifyFidelity({ decimated, parsed, sourceGrid: source.grid });
  return {
    bytes: buffer.byteLength,
    sha256: sha256Hex(buffer),
    parsed,
    decimated,
    fidelity,
    source,
    reference: { kind: 'source', path: sourcePath, bytes: source.bytes, sha256: source.sha256 },
  };
}

/**
 * Amostra portátil do G1: coordenadas + valor da **fonte decimada** em 6
 * casas (µm), para o teste `nzgeoid2016Fidelity.test.ts` rodar sem o SID.
 * O teste lê o `.geo1` e compara com esta referência, não com o artefato.
 */
export function buildNzSampleFixture(result) {
  const decimated = result.decimated;
  const rng = mulberry32(NZ_FIDELITY_SEED);
  const roundCoord = (value) => Number(value.toFixed(7));
  const roundMeters = (value) => Number(value.toFixed(6));

  const points = [];
  for (let index = 0; index < 520; index += 1) {
    const lat = roundCoord(-59.999 + rng() * (60 - 25 - 0.002));
    const east = rng() < 0.5;
    const lon = roundCoord(east ? 160.001 + rng() * (180 - 160 - 0.002) : -180 + 0.001 + rng() * (180 - 170 - 0.002));
    const expected = sampleBilinear(decimated, lat, lon);
    assert(expected !== null, `fixture: ponto ${lat},${lon} fora da grade.`);
    points.push({ lat, lon, expected: roundMeters(expected) });
  }

  const nodes = exactNodeSelection(decimated.width, decimated.height).map(({ row, col }) => {
    const lat = roundCoord(decimated.lat0 - row * decimated.latStep);
    const lon = roundCoord(decimated.lon0 + col * decimated.lonStep);
    return {
      row,
      col,
      lat,
      lon,
      expected: roundMeters(decimated.values[row * decimated.width + col]),
    };
  });

  const seam = [];
  for (const { lat: rawLat } of selectSeamLatitudes(decimated)) {
    const lat = roundCoord(rawLat);
    for (const [lon, mirrorLon] of [
      [179.9, -179.9],
      [-179.9, 179.9],
    ]) {
      const expected = sampleBilinear(decimated, lat, lon);
      assert(expected !== null, `fixture: antimeridiano ${lat},${lon} fora da grade.`);
      seam.push({ lat, lon, mirrorLon, expected: roundMeters(expected) });
    }
  }

  return {
    version: 1,
    modelId: NZ_MODEL_ID,
    gridId: NZ_GRID_ID,
    reference: 'fonte LINZ decimada 2′ (row0 norte)',
    seed: `0x${NZ_FIDELITY_SEED.toString(16)}`,
    limits: { maxDeltaCm: NZ_FIDELITY_LIMITS.maxDeltaCm, p95DeltaCm: NZ_FIDELITY_LIMITS.p95DeltaCm },
    grid: {
      width: decimated.width,
      height: decimated.height,
      lat0: decimated.lat0,
      lon0: decimated.lon0,
      latStep: decimated.latStep,
      lonStep: decimated.lonStep,
    },
    points,
    nodes,
    seam,
  };
}

/** Publica `public/geoid/candidates/nz-nzgeoid2016.{geo1,json}` (sem tocar no app). */
export function writeNzArtifacts(result) {
  mkdirSync(dirname(NZ_GEO1_FILE), { recursive: true });
  const sourceZipBytes = existsSync(NZ_SOURCE_ZIP) ? statSync(NZ_SOURCE_ZIP).size : null;
  const manifest = buildNzManifest(result, { sourceZipBytes });
  writeFileSync(NZ_GEO1_FILE, result.buffer);
  writeFileSync(NZ_GEO1_MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  mkdirSync(dirname(NZ_SAMPLE_FIXTURE), { recursive: true });
  writeFileSync(NZ_SAMPLE_FIXTURE, `${JSON.stringify(buildNzSampleFixture(result), null, 2)}\n`);
  return { manifest };
}
