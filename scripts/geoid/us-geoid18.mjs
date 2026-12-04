#!/usr/bin/env node
/* global URL -- build do GEOID18 roda no Node, nunca no bundle de browser */
/**
 * Adapter US do deepwork `geoides-abertos-multimodelo` (S7) — GEOID18 (CONUS).
 *
 * Lê o binário oficial do NGS (`g2018u0.bin`, 2041×4201 a 1′, IKIND=1) com o
 * adapter `ngs-bin` já publicado em S6, **decima 1′ → 2′** e quantiza em
 * `int16` centímetros para o GEO1. O artefato é um **candidato**: não entra em
 * `includeAssets`, não é precacheado e não é referenciado pela UI.
 *
 * Regra de decimação (`mean-4-clamped`)
 * -------------------------------------
 * O nó `(i, j)` da grade 2′ é a média dos quatro nós 1′ da célula ancorada nele:
 *
 *     (2i, 2j) (2i+1, 2j)
 *     (2i, 2j+1) (2i+1, 2j+1)
 *
 * com `min(2i+1, altura-1)` e `min(2j+1, largura-1)` na borda norte/leste: ali a
 * célula degenera em média de dois nós e o canto NE no próprio nó. A origem e o
 * passo são declarados como `lat0/lon0` da fonte e `2′`, então o retângulo da
 * grade 2′ coincide com o da fonte (2041 e 4201 são ímpares — a decimação não
 * perde linha nem coluna; dimensões pares são recusadas em vez de truncar).
 *
 * **Erro esperado.** A média 2×2 é um filtro de meia célula: o valor do nó
 * representa o centro da célula a NE (+30″ em latitude e longitude), não o nó
 * nominal. O viés máximo é medido no build (`smoothing` no relatório) e é
 * registrado no manifesto; ele **não** é diluído no gate G1, que compara o
 * `.geo1` com a mesma grade 2′ decimada (só quantização entra na conta).
 * Quantização: `round(N / 0,01 m)` → erro uniforme em ±0,5 cm.
 *
 * Licença: NOAA/NOS declara a informação pública como redistribuível; a frase
 * literal e a URL ficam em `US_LICENSE` e no manifesto. Como não há oráculo
 * independente confirmado (a API do NGS não foi validada nesta sessão), o
 * candidato carrega `verification: 'fidelity-only'` e **não** ganha selo
 * "oficial": o gate G2 (paridade) não foi executado.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGeo1, encodeInt16Cm, packMaskBits, readGeo1, sha256Hex } from './format.mjs';
import ngsBinAdapter from './adapters/ngs-bin.mjs';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));

/** Fonte oficial em cache (gitignored) — nunca é commitada. */
export const US_SOURCE_BIN = join(ROOT, 'scripts/.cache/geoid/g2018u0.bin');
/** Diretório do candidato: fora do precache; a UI o lista como Experimental, sem download automático. */
export const US_CANDIDATE_DIR = join(ROOT, 'public/geoid/candidates');
export const US_GEO1_FILE = join(US_CANDIDATE_DIR, 'us-geoid18-2019.geo1');
export const US_GEO1_MANIFEST = join(US_CANDIDATE_DIR, 'us-geoid18-2019.json');
/** Amostra de fidelidade derivada da fonte, para o G1 rodar sem o binário de 34 MB. */
export const US_SAMPLE_FIXTURE = join(ROOT, 'src/lib/__tests__/fixtures/geoid18-decimated-samples.json');

/** `id` curto do descritor GEO1 (`char[16]`, ≤15 bytes) — igual ao `binaryId` do catálogo. */
export const US_MODEL_ID = 'geoid18';
/** Identificador do catálogo/ficha. */
export const US_ARCHIVE_ID = 'us-geoid18';
export const US_GRID_ID = 'CONUS';
export const US_GRADE_VERSAO = '2019';

export const US_SOURCE_URL = 'https://www.ngs.noaa.gov/PC_PROD/GEOID18/Format_pc/g2018u0.bin';
export const US_SOURCE_BYTES = 34_297_008;
export const US_SOURCE_SHA256 = '66cf840fc1e7b01e8231f3588cab499d0ae72756fa0668db38caad9a3014dc91';

/** GEOID18 foi publicado em 2019; `last-modified` da fonte é 2019-11-25. */
export const US_MODEL_DATE = 20191125;
export const US_MODEL_DATE_ISO = '2019-11-25';
export const US_RETRIEVED_AT = 20261203;

/** Licença lida na fonte oficial (NOAA/NOS — órgão pai do NGS). */
export const US_LICENSE = Object.freeze({
  id: 'US-GOV-PUBLIC',
  url: 'https://oceanservice.noaa.gov/disclaimer.html',
  text:
    'Information presented on this website is considered public information and may be distributed or copied, ' +
    'unless specifically noted otherwise.',
  redistribution: 'verified',
  attribution: 'NOAA / National Geodetic Survey (NGS)',
});

/**
 * Metadados do modelo no descritor GEO1. `licenseId` usa o enum do formato
 * (`CUSTOM`): `US-GOV-PUBLIC` é o id do catálogo, não um código GEO1.
 */
export const US_MODEL = Object.freeze({
  id: US_MODEL_ID,
  title: 'GEOID18 (CONUS)',
  provider: 'NOAA / National Geodetic Survey (NGS)',
  licenseId: 'CUSTOM',
  licenseText: US_LICENSE.text,
  licenseUrl: US_LICENSE.url,
  version: US_GRADE_VERSAO,
  datum: 'NAD83(2011)/NAVD88',
  region: 'Estados Unidos — CONUS',
  heightType: 'ORTHO',
  quantity: 'N',
  kernel: 'BICUBIC_LOCAL',
  modelDate: US_MODEL_DATE,
  retrievedAt: US_RETRIEVED_AT,
});

/** Passo de 2′ do candidato, em graus (o cabeçalho NGS grava 1′ como 1/60 exato). */
export const TARGET_STEP_DEG = 1 / 30;

/** Semente fixa da amostra do G1 (data do modelo, sem aleatoriedade em CI). */
export const SAMPLE_SEED = US_MODEL_DATE;
export const RANDOM_SAMPLE_COUNT = 520;
export const NODE_SAMPLE_COUNT = 20;
export const G1_MAX_CM = 1.0;
export const G1_P95_CM = 0.6;

/** Descreve a decimação para o manifesto e a ficha. */
export const DECIMATION = Object.freeze({
  factor: 2,
  sourceStepArcmin: 1,
  targetStepArcmin: 2,
  rule: 'mean-4-clamped',
  description:
    'nó 2′ (i,j) = média dos nós 1′ (2i,2j), (2i+1,2j), (2i,2j+1), (2i+1,2j+1); ' +
    'na borda norte/leste o índice +1 é limitado ao último nó (média de 2, e o canto NE é o próprio nó)',
  bias:
    'média 2×2 desloca o valor para o centro da célula a NE (+30″ lat/lon); ' +
    'o viés é medido no build e registrado no manifesto, não entra no G1',
  expectedError: 'quantização int16 cm: |Δ| ≤ 0,5 cm (uniforme) frente à grade 2′ decimada',
});

/** Erro com contexto do build US (mensagem sempre nomeia a etapa). */
export class UsGeoid18Error extends Error {
  constructor(message) {
    super(`us-geoid18: ${message}`);
    this.name = 'UsGeoid18Error';
  }
}

function fail(message) {
  throw new UsGeoid18Error(message);
}

/** Lê o `g2018u0.bin` do cache e confere bytes/sha256 da fonte sondada. */
export function readSource() {
  if (!existsSync(US_SOURCE_BIN)) {
    fail(
      `fonte ausente em ${US_SOURCE_BIN.replace(ROOT, '')}. ` +
        `Baixe ${US_SOURCE_URL} (${US_SOURCE_BYTES} B) para scripts/.cache/geoid/g2018u0.bin.`
    );
  }
  return readFileSync(US_SOURCE_BIN);
}

/** Confere tamanho e sha256 da fonte (bytes errados nunca viram artefato). */
export function assertSourceProvenance(buffer) {
  if (buffer.byteLength !== US_SOURCE_BYTES) {
    fail(`fonte com ${buffer.byteLength} B; esperado ${US_SOURCE_BYTES} B (${US_SOURCE_URL}).`);
  }
  const digest = sha256Hex(buffer);
  if (digest !== US_SOURCE_SHA256) {
    fail(`fonte com sha256 ${digest}; esperado ${US_SOURCE_SHA256} (${US_SOURCE_URL}).`);
  }
  return digest;
}

/**
 * Parseia a fonte NGS pelo adapter `ngs-bin` (mesma detecção de S6).
 * Devolve a grade 1′ canônica (`ROW0_SOUTH`, longitude em [-180, 180)).
 */
export function parseNgsSource(buffer) {
  assertSourceProvenance(buffer);
  const parsed = ngsBinAdapter.parse({
    buffer,
    meta: { model: US_MODEL, gridId: US_GRID_ID, quantity: 'N' },
  });
  const grid = parsed.grids[0];
  if (!grid) fail('adapter ngs-bin devolveu zero grades.');
  if (grid.orientation !== 'ROW0_SOUTH') fail(`orientação inesperada: ${grid.orientation}.`);
  return grid;
}

/**
 * Decima 1′ → 2′ pela média 2×2 ancorada no nó (ver regra no topo do módulo).
 *
 * Devolve `values` em **metros (f64)**, o bitmap de validade por nó e o viés
 * medido contra o nó central (`|média − nó (2i,2j)|`, em cm).
 */
export function decimateGrid(source) {
  const { width, height, values } = source;
  if ((width - 1) % 2 !== 0 || (height - 1) % 2 !== 0) {
    fail(`grade ${width}×${height} não decima em 2′ sem perder linha/coluna (dimensões devem ser ímpares).`);
  }
  const outWidth = (width - 1) / 2 + 1;
  const outHeight = (height - 1) / 2 + 1;
  const nodes = outWidth * outHeight;
  const decimated = new Float64Array(nodes);
  const maskBits = new Uint8Array(nodes);
  const smoothingCm = new Float64Array(nodes);

  let validNodes = 0;
  for (let i = 0; i < outHeight; i += 1) {
    const row0 = 2 * i;
    const row1 = Math.min(row0 + 1, height - 1);
    for (let j = 0; j < outWidth; j += 1) {
      const col0 = 2 * j;
      const col1 = Math.min(col0 + 1, width - 1);
      const a = values[row0 * width + col0];
      const b = values[row0 * width + col1];
      const c = values[row1 * width + col0];
      const d = values[row1 * width + col1];
      const out = i * outWidth + j;
      if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(d)) {
        decimated[out] = 0;
        maskBits[out] = 0;
        continue;
      }
      const mean = (a + b + c + d) / 4;
      decimated[out] = mean;
      maskBits[out] = 1;
      validNodes += 1;
      smoothingCm[out] = Math.abs(mean - a) * 100;
    }
  }

  if (validNodes === 0) fail('decimação sem nenhum nó válido.');
  return {
    width: outWidth,
    height: outHeight,
    nodes,
    lat0: source.lat0,
    lon0: source.lon0,
    latStep: TARGET_STEP_DEG,
    lonStep: TARGET_STEP_DEG,
    values: decimated,
    maskBits,
    validNodes,
    smoothingCm,
  };
}

/** Estatística max/P95 de um `Float64Array` de erros não negativos, em cm. */
export function errorStats(errors) {
  let max = 0;
  const histogram = new Uint32Array(1201); // 0..1,2 cm em passos de 0,001 cm
  let count = 0;
  for (let index = 0; index < errors.length; index += 1) {
    const value = errors[index];
    if (!Number.isFinite(value)) continue;
    count += 1;
    if (value > max) max = value;
    const bin = Math.min(histogram.length - 1, Math.round(value * 1000));
    histogram[bin] += 1;
  }
  if (count === 0) return { count: 0, maxCm: 0, p95Cm: 0 };
  const target = Math.ceil(count * 0.95);
  let cumulative = 0;
  let p95Bins = histogram.length - 1;
  for (let bin = 0; bin < histogram.length; bin += 1) {
    cumulative += histogram[bin];
    if (cumulative >= target) {
      p95Bins = bin;
      break;
    }
  }
  return { count, maxCm: max, p95Cm: p95Bins / 1000 };
}

/** LCG determinístico (mesmo gerador dos testes de paridade do BR). */
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * Pontos do G1: 20 nós exatos (cantos, meios de aresta, centro e diagonais) e
 * 520 nós pseudoaleatórios com semente fixa, sempre distintos.
 */
export function samplePoints(width, height) {
  const lastRow = height - 1;
  const lastCol = width - 1;
  const midRow = Math.floor(height / 2);
  const midCol = Math.floor(width / 2);
  const quarterRow = Math.floor(height / 4);
  const quarterCol = Math.floor(width / 4);
  const exact = [
    [0, 0],
    [0, lastCol],
    [lastRow, 0],
    [lastRow, lastCol],
    [0, midCol],
    [lastRow, midCol],
    [midRow, 0],
    [midRow, lastCol],
    [midRow, midCol],
    [quarterRow, quarterCol],
    [3 * quarterRow, 3 * quarterCol],
    [quarterRow, 3 * quarterCol],
    [3 * quarterRow, quarterCol],
    [1, 1],
    [1, lastCol - 1],
    [lastRow - 1, 1],
    [lastRow - 1, lastCol - 1],
    [7, 11],
    [lastRow - 7, lastCol - 11],
    [Math.floor(height / 3), Math.floor((2 * width) / 3)],
  ];
  const points = exact.map(([i, j]) => ({ kind: 'node', i, j }));
  const seen = new Set(points.map((point) => `${point.i}:${point.j}`));
  const random = seededRandom(SAMPLE_SEED);
  while (points.length < NODE_SAMPLE_COUNT + RANDOM_SAMPLE_COUNT) {
    const i = Math.min(lastRow, Math.floor(random() * height));
    const j = Math.min(lastCol, Math.floor(random() * width));
    const key = `${i}:${j}`;
    if (seen.has(key)) continue;
    seen.add(key);
    points.push({ kind: 'random', i, j });
  }
  return points;
}

/** Constrói o GEO1 e as estatísticas do G1, em memória (sem escrever). */
export function buildUsGeoid18({ sourceBuffer } = {}) {
  const buffer = sourceBuffer ?? readSource();
  const sourceGrid = parseNgsSource(buffer);
  const decimated = decimateGrid(sourceGrid);

  const valueCm = new Float64Array(decimated.nodes);
  for (let node = 0; node < decimated.nodes; node += 1) {
    valueCm[node] = decimated.maskBits[node] === 1 ? decimated.values[node] : 0;
  }
  const rawValues = encodeInt16Cm(valueCm, { scale: 0.01 });

  const geo1 = buildGeo1({
    models: [{ ...US_MODEL, grids: [US_GRID_ID] }],
    grids: [
      {
        id: US_GRID_ID,
        model: US_MODEL_ID,
        quantity: 'N',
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
        mask: packMaskBits(decimated.maskBits),
      },
    ],
    strings: [
      `fonte=${US_SOURCE_URL}`,
      `fonte-sha256=${US_SOURCE_SHA256}`,
      'decimacao=1arcmin->2arcmin mean-4-clamped',
      'verificacao=fidelity-only',
    ],
  });

  const parsed = readGeo1(geo1);
  const scale = Math.fround(0.01);
  const quantizationCm = new Float64Array(decimated.nodes);
  for (let node = 0; node < decimated.nodes; node += 1) {
    quantizationCm[node] =
      decimated.maskBits[node] === 1 ? Math.abs(rawValues[node] * scale - decimated.values[node]) * 100 : Number.NaN;
  }

  const quantization = errorStats(quantizationCm);
  const smoothing = errorStats(decimated.smoothingCm);

  return {
    buffer: geo1,
    bytes: geo1.byteLength,
    sha256: sha256Hex(geo1),
    parsed,
    source: {
      arquivo: 'g2018u0.bin',
      url: US_SOURCE_URL,
      bytes: buffer.byteLength,
      sha256: US_SOURCE_SHA256,
      header: {
        lat0: sourceGrid.lat0,
        lon0: sourceGrid.lon0,
        latStep: sourceGrid.latStep,
        lonStep: sourceGrid.lonStep,
        width: sourceGrid.width,
        height: sourceGrid.height,
        stepArcmin: Number((sourceGrid.latStep * 60).toFixed(9)), // 1′
      },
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
      values: decimated.values,
    },
    stats: { quantization, smoothing },
  };
}

/** Manifesto do candidato: bytes/sha, fonte, licença, modelo e parâmetros do build. */
export function buildUsManifest(result) {
  return {
    format: 'GEO1',
    formatVersion: result.parsed.formatVersion,
    arquivo: 'us-geoid18-2019.geo1',
    bytes: result.bytes,
    sha256: result.sha256,
    binaryId: US_MODEL_ID,
    gradeVersao: US_GRADE_VERSAO,
    verification: 'fidelity-only',
    modelDate: US_MODEL_DATE_ISO,
    sourceSha256: result.source.sha256,
    sourceBytes: result.source.bytes,
    license: {
      id: US_LICENSE.id,
      url: US_LICENSE.url,
      text: US_LICENSE.text,
      redistribution: US_LICENSE.redistribution,
      attribution: US_LICENSE.attribution,
    },
    modelo: {
      id: US_MODEL_ID,
      idCompleto: US_ARCHIVE_ID,
      title: US_MODEL.title,
      provider: US_MODEL.provider,
      licenseId: US_MODEL.licenseId,
      licenseText: US_MODEL.licenseText,
      datum: US_MODEL.datum,
      region: US_MODEL.region,
      heightType: US_MODEL.heightType,
      quantity: US_MODEL.quantity,
      kernel: US_MODEL.kernel,
      modelDate: US_MODEL.modelDate,
      retrievedAt: US_MODEL.retrievedAt,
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
        factor: DECIMATION.factor,
        sourceStepArcmin: DECIMATION.sourceStepArcmin,
        targetStepArcmin: DECIMATION.targetStepArcmin,
        rule: DECIMATION.rule,
        bias: DECIMATION.bias,
      },
      quantization: { dtype: 'INT16', dtypeCode: 1, scale: 0.01, unit: 'm', note: 'arredonda para centímetro' },
      orientation: 0,
      mask: 'BITMAP — válido onde os 4 nós de origem existem (100% válido nesta fonte)',
      seed: SAMPLE_SEED,
      samples: NODE_SAMPLE_COUNT + RANDOM_SAMPLE_COUNT,
    },
    gate: {
      id: 'G1',
      kind: 'fidelity',
      maxCm: Number(result.stats.quantization.maxCm.toFixed(4)),
      p95Cm: Number(result.stats.quantization.p95Cm.toFixed(4)),
      maxToleranceCm: G1_MAX_CM,
      p95ToleranceCm: G1_P95_CM,
      nodes: result.stats.quantization.count,
      status:
        result.stats.quantization.maxCm <= G1_MAX_CM && result.stats.quantization.p95Cm <= G1_P95_CM ? 'pass' : 'fail',
      smoothingMaxCm: Number(result.stats.smoothing.maxCm.toFixed(4)),
      smoothingP95Cm: Number(result.stats.smoothing.p95Cm.toFixed(4)),
    },
    gateG2: {
      kind: 'parity',
      status: 'not-run',
      reason: 'sem oráculo independente confirmado (API do NGS não validada em 2026-12-03)',
    },
    source: {
      arquivo: result.source.arquivo,
      url: result.source.url,
      bytes: result.source.bytes,
      sha256: result.source.sha256,
      header: result.source.header,
    },
  };
}

/** Amostra de fidelidade (G1) derivada da grade 2′ decimada. */
export function buildSampleFixture(result) {
  const points = samplePoints(result.decimated.width, result.decimated.height);
  const samples = points
    .map((point) => ({
      kind: point.kind,
      i: point.i,
      j: point.j,
      n: result.decimated.values[point.i * result.decimated.width + point.j],
    }))
    .sort((left, right) => (left.i === right.i ? left.j - right.j : left.i - right.i));

  return {
    capturedAt: new Date().toISOString(),
    model: US_MODEL_ID,
    source: {
      arquivo: result.source.arquivo,
      url: result.source.url,
      bytes: result.source.bytes,
      sha256: result.source.sha256,
    },
    decimation: { factor: DECIMATION.factor, rule: DECIMATION.rule },
    gate: { maxCm: G1_MAX_CM, p95Cm: G1_P95_CM },
    grid: {
      width: result.decimated.width,
      height: result.decimated.height,
      lat0: result.decimated.lat0,
      lon0: result.decimated.lon0,
      latStep: result.decimated.latStep,
      lonStep: result.decimated.lonStep,
    },
    samples,
  };
}

/** O gate exige ≥ 500 pontos aleatórios; a fixture commitada traz 520. */
const MIN_FIDELITY_RANDOM = 500;

/** Referência a partir do binário oficial em cache: decimação recalculada do zero. */
function loadSourceReference(sourcePath) {
  const sourceBuffer = readFileSync(sourcePath);
  const sourceGrid = parseNgsSource(sourceBuffer);
  const decimated = decimateGrid(sourceGrid);
  const samples = samplePoints(decimated.width, decimated.height).map((point) => ({
    kind: point.kind,
    i: point.i,
    j: point.j,
    n: decimated.values[point.i * decimated.width + point.j],
  }));
  return {
    kind: 'source',
    path: sourcePath,
    bytes: sourceBuffer.byteLength,
    sha256: sha256Hex(sourceBuffer),
    width: decimated.width,
    height: decimated.height,
    samples,
    decimated,
  };
}

/** Referência portátil (sem o binário de 34 MB): a amostra commitada da grade 2′. */
function loadFixtureReference() {
  let fixtureBytes;
  try {
    fixtureBytes = readFileSync(US_SAMPLE_FIXTURE);
  } catch (error) {
    fail(
      `fixture ausente em "${US_SAMPLE_FIXTURE}" (${error instanceof Error ? error.message : String(error)}). ` +
        `Baixe ${US_SOURCE_URL} ou restaure a fixture para rodar o G1.`
    );
  }
  let fixture;
  try {
    fixture = JSON.parse(fixtureBytes.toString('utf8'));
  } catch (error) {
    fail(`fixture inválida em "${US_SAMPLE_FIXTURE}": ${error instanceof Error ? error.message : String(error)}.`);
  }
  const grid = fixture?.grid;
  if (!grid || !Number.isInteger(grid.width) || !Number.isInteger(grid.height) || grid.width < 2 || grid.height < 2) {
    fail(`fixture inválida em "${US_SAMPLE_FIXTURE}": grid.width/height ausentes ou inválidos.`);
  }
  if (!Array.isArray(fixture.samples)) {
    fail(`fixture inválida em "${US_SAMPLE_FIXTURE}": samples ausente.`);
  }
  const samples = fixture.samples.map((sample, index) => {
    if (
      !sample ||
      (sample.kind !== 'node' && sample.kind !== 'random') ||
      !Number.isInteger(sample.i) ||
      !Number.isInteger(sample.j) ||
      !Number.isFinite(sample.n)
    ) {
      fail(`fixture inválida em "${US_SAMPLE_FIXTURE}": amostra ${index} malformada.`);
    }
    return { kind: sample.kind, i: sample.i, j: sample.j, n: sample.n };
  });
  return {
    kind: 'fixture',
    path: US_SAMPLE_FIXTURE,
    bytes: fixtureBytes.byteLength,
    sha256: sha256Hex(fixtureBytes),
    width: grid.width,
    height: grid.height,
    samples,
    fixture,
  };
}

/**
 * Reexecuta o G1 do candidato US contra a grade 2′ decimada.
 *
 * Prefere a fonte oficial em cache (decimação recalculada); se ela não existir,
 * cai para a fixture portátil. Com `portable: true` a fixture é forçada mesmo
 * com a fonte presente (é o modo do CI). Fonte e fixture ausentes é erro — o
 * gate nunca passa em silêncio por falta de referência.
 */
export function checkFidelity({ sourcePath = US_SOURCE_BIN, artifactPath = US_GEO1_FILE, portable = false } = {}) {
  if (!existsSync(artifactPath)) fail(`artefato ausente em "${artifactPath}" (rode --build us-geoid18 --write).`);
  const buffer = readFileSync(artifactPath);
  const parsed = readGeo1(buffer);
  const grid = parsed.grids.find((entry) => entry.id === US_GRID_ID) ?? parsed.grids[0];
  if (!grid) fail('artefato sem grades.');

  let reference;
  if (!portable && existsSync(sourcePath)) {
    reference = loadSourceReference(sourcePath);
  } else if (existsSync(US_SAMPLE_FIXTURE)) {
    reference = loadFixtureReference();
  } else {
    fail(
      `nem fonte em "${sourcePath}" nem fixture em "${US_SAMPLE_FIXTURE}" estão disponíveis. ` +
        `Baixe ${US_SOURCE_URL} (${US_SOURCE_BYTES} B) para scripts/.cache/geoid/g2018u0.bin ` +
        'ou restaure a fixture para rodar o G1.'
    );
  }

  if (grid.width !== reference.width || grid.height !== reference.height) {
    fail(
      `artefato ${grid.width}×${grid.height} ≠ referência ${reference.width}×${reference.height} ` +
        `(${reference.kind === 'source' ? 'fonte decimada' : 'fixture'}).`
    );
  }

  const allErrors = [];
  const randomErrors = [];
  const exactErrors = [];
  let maskDiffs = 0;
  for (const sample of reference.samples) {
    const node = sample.i * grid.width + sample.j;
    if (!grid.isValid(node)) {
      maskDiffs += 1;
      continue;
    }
    const actual = grid.rawValue(node) * grid.scale + grid.offset;
    // `sample.n` é o valor da grade 2′ decimada (metros); o erro é medido em cm.
    const errorCm = Math.abs(actual - sample.n) * 100;
    allErrors.push(errorCm);
    if (sample.kind === 'node') exactErrors.push(errorCm);
    else randomErrors.push(errorCm);
  }

  if (randomErrors.length < MIN_FIDELITY_RANDOM) {
    fail(
      `referência com ${randomErrors.length} pontos aleatórios; o G1 exige ≥ ${MIN_FIDELITY_RANDOM} ` +
        `(${reference.kind === 'source' ? 'fonte decimada' : 'fixture'}).`
    );
  }
  if (exactErrors.length < NODE_SAMPLE_COUNT) {
    fail(`referência com ${exactErrors.length} nós exatos; o G1 exige ≥ ${NODE_SAMPLE_COUNT}.`);
  }

  const stats = errorStats(allErrors);
  const randomStats = errorStats(randomErrors);
  const exactStats = errorStats(exactErrors);

  // Com a fonte em cache, o gate mede também a grade inteira (2.145.121 nós);
  // a amostra de 540 continua sendo a prova mínima e é reportada à parte.
  let gridStats = null;
  let maskDiffsTotal = maskDiffs;
  if (reference.kind === 'source') {
    const decimated = reference.decimated;
    const gridErrors = new Float64Array(grid.nodes);
    let missing = 0;
    for (let node = 0; node < grid.nodes; node += 1) {
      if (!grid.isValid(node)) {
        missing += 1;
        gridErrors[node] = Number.NaN;
        continue;
      }
      if (decimated.maskBits[node] !== 1) {
        gridErrors[node] = Number.NaN;
        continue;
      }
      const actual = grid.rawValue(node) * grid.scale + grid.offset;
      gridErrors[node] = Math.abs(actual - decimated.values[node]) * 100;
    }
    gridStats = errorStats(gridErrors);
    maskDiffsTotal = missing;
  }

  const maxDeltaCm = gridStats ? gridStats.maxCm : stats.maxCm;
  const p95DeltaCm = gridStats ? gridStats.p95Cm : stats.p95Cm;
  const fidelity = {
    sourceKind: reference.kind,
    randomPoints: randomErrors.length,
    exactNodes: exactErrors.length,
    nodesCompared: gridStats ? gridStats.count : stats.count,
    maskDiffs: maskDiffsTotal,
    maxDeltaCm,
    p95DeltaCm,
    sampleMaxDeltaCm: stats.maxCm,
    sampleP95DeltaCm: stats.p95Cm,
    randomMaxDeltaCm: randomStats.maxCm,
    randomP95DeltaCm: randomStats.p95Cm,
    exactMaxDeltaCm: exactStats.maxCm,
    exactP95DeltaCm: exactStats.p95Cm,
    maxToleranceCm: G1_MAX_CM,
    p95ToleranceCm: G1_P95_CM,
    passed:
      maskDiffsTotal === 0 &&
      stats.maxCm <= G1_MAX_CM &&
      stats.p95Cm <= G1_P95_CM &&
      maxDeltaCm <= G1_MAX_CM &&
      p95DeltaCm <= G1_P95_CM,
  };

  return {
    bytes: buffer.byteLength,
    sha256: sha256Hex(buffer),
    parsed,
    grid,
    reference,
    fidelity,
  };
}

/** Escreve `.geo1`, manifesto e a amostra do G1 (cria `public/geoid/candidates/`). */
export function writeUsArtifacts(result) {
  const manifest = buildUsManifest(result);
  const fixture = buildSampleFixture(result);
  mkdirSync(US_CANDIDATE_DIR, { recursive: true });
  writeFileSync(US_GEO1_FILE, result.buffer);
  writeFileSync(US_GEO1_MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(US_SAMPLE_FIXTURE, `${JSON.stringify(fixture, null, 2)}\n`);
  return { manifest, fixture };
}

export default {
  buildUsGeoid18,
  buildUsManifest,
  buildSampleFixture,
  checkFidelity,
  writeUsArtifacts,
};
