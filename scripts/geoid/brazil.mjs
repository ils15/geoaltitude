#!/usr/bin/env node
/* global URL -- adaptador BR roda no Node, nunca no bundle de browser */
/**
 * Adapter BR do deepwork `geoides-abertos-multimodelo` (S4).
 *
 * Converte o binário **publicado** `public/geoid/hgeohnor2025-v1.bin` (HG25)
 * para GEO1 **em memória**, sem escrever em `public/`. O alvo da comparação é
 * o binário publicado, nunca uma reconstrução do ASCII: é ele que o app já
 * consome.
 *
 * Decisões de identificação:
 *   - `id` curto `hgeohnor2025` (12 bytes) porque `ibge-hgeohnor2025` tem 17 e
 *     não cabe em `char[16]` (≤15 ASCII + NUL);
 *   - o nome completo vai para a string table (`modelo-id=ibge-hgeohnor2025`) e
 *     para o manifesto;
 *   - a ordem das grades é **SANT, IMBI**: o leitor GEO1 escolhe a primeira
 *     grade do arquivo cujo retângulo cobre o ponto, então a realização mais
 *     específica (Santana) precisa vir antes da mais ampla (Imbituba).
 *
 * O módulo é Node puro (ESM) e exporta o build e os comparadores para o teste
 * `geo1BrazilEquivalence.test.ts`. Nada aqui é importado pelo bundle.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGeo1, readGeo1, sha256Hex } from './format.mjs';

/**
 * A leitura do ASCII oficial (registro de 36 B, lon 0..360, lat decrescente)
 * vive no adapter `ibge-asc`; reexportada aqui para que consumidores históricos
 * do módulo BR usem a mesma implementação, sem duplicar offsets.
 */
export { IBGE_RECORD_BYTES, readIbgeAsciiRecord } from './adapters/ibge-asc.mjs';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const BR_SOURCE_BIN = join(ROOT, 'public/geoid/hgeohnor2025-v1.bin');
export const BR_SOURCE_MANIFEST = join(ROOT, 'public/geoid/hgeohnor2025-v1.json');

/** `id` curto que cabe em `char[16]`. */
export const BR_MODEL_ID = 'hgeohnor2025';
/** Nome completo (17 bytes), preservado em string table/manifesto. */
export const BR_MODEL_FULL_ID = 'ibge-hgeohnor2025';
/** Ordem exigida pelo leitor: realização específica primeiro. */
export const BR_GRID_ORDER = Object.freeze(['SANT', 'IMBI']);

const HG25_HEADER_BYTES = 32;
const HG25_GRID_DESC_BYTES = 60;
const HG25_MAX_GRID_COUNT = 64;
const HG25_MAGIC = 'HG25';
const HG25_FORMAT_VERSION = 1;

const GRID_MODEL_NAME = Object.freeze({
  IMBI: 'hgeoHNOR2025_IMBITUBA',
  SANT: 'hgeoHNOR2025_SANTANA',
});

const IBGE_PROVIDER = 'IBGE — Instituto Brasileiro de Geografia e Estatística';
const IBGE_LICENSE_TEXT = 'Todos os arquivos aqui disponíveis são públicos';

function fail(message) {
  throw new Error(message);
}

function assertRange(offset, bytes, what, byteLength) {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(bytes) ||
    offset < 0 ||
    bytes < 0 ||
    offset > byteLength ||
    bytes > byteLength - offset
  ) {
    fail(`${what}: faixa inválida (offset=${offset}, bytes=${bytes}, arquivo=${byteLength}).`);
  }
}

/** `YYYY-MM-DD…` → `YYYYMMDD` (inteiro, contrato do descritor GEO1). */
function compactDate(value, what) {
  if (typeof value !== 'string') fail(`${what}: data ISO esperada (recebido ${String(value)}).`);
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) fail(`${what}: "${value}" não está em YYYY-MM-DD.`);
  return Number(`${match[1]}${match[2]}${match[3]}`);
}

function toArrayBuffer(input, what) {
  if (input instanceof ArrayBuffer) return input;
  if (ArrayBuffer.isView(input)) {
    return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
  }
  fail(`${what}: ArrayBuffer/Buffer/Uint8Array esperado.`);
}

/**
 * Lê o HG25 publicado e devolve descritores + camadas cruas, validando o
 * contrato mínimo (magic, versão, offsets e dimensões) antes de qualquer
 * comparação. Espelha `parseHgeohnorGrid` só na estrutura: a amostragem é
 * sempre delegada ao leitor do app.
 */
export function parseHg25Source(input) {
  const buffer = toArrayBuffer(input, 'parseHg25Source');
  if (buffer.byteLength < HG25_HEADER_BYTES) {
    fail(`HG25 truncado: ${buffer.byteLength} B (mínimo ${HG25_HEADER_BYTES} B).`);
  }
  const view = new DataView(buffer);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== HG25_MAGIC) fail(`magic HG25 inválido: "${magic}".`);

  const formatVersion = view.getUint16(4, true);
  if (formatVersion !== HG25_FORMAT_VERSION) {
    fail(`formatVersion=${formatVersion} (esperado ${HG25_FORMAT_VERSION}).`);
  }
  const gridCount = view.getUint16(6, true);
  if (gridCount < 1 || gridCount > HG25_MAX_GRID_COUNT) {
    fail(`gridCount=${gridCount} fora de [1, ${HG25_MAX_GRID_COUNT}].`);
  }
  const descOffset = view.getUint32(8, true);
  if (descOffset !== HG25_HEADER_BYTES) fail(`descOffset=${descOffset} (esperado ${HG25_HEADER_BYTES}).`);

  const polygonOffset = view.getUint32(12, true);
  const polygonBytes = view.getUint32(16, true);
  const metaOffset = view.getUint32(20, true);
  const metaBytes = view.getUint32(24, true);
  const descEnd = HG25_HEADER_BYTES + gridCount * HG25_GRID_DESC_BYTES;
  if (descEnd > buffer.byteLength) fail(`tabela de descritores não cabe em ${buffer.byteLength} B.`);
  if (polygonOffset < descEnd) fail(`polygonOffset=${polygonOffset} dentro do cabeçalho/descritores.`);
  assertRange(polygonOffset, polygonBytes, 'Polígono', buffer.byteLength);
  if (metaOffset < descEnd) fail(`metaOffset=${metaOffset} dentro do cabeçalho/descritores.`);
  assertRange(metaOffset, metaBytes, 'Metadados', buffer.byteLength);

  const grids = [];
  for (let index = 0; index < gridCount; index += 1) {
    const base = descOffset + index * HG25_GRID_DESC_BYTES;
    const id = String.fromCharCode(
      view.getUint8(base),
      view.getUint8(base + 1),
      view.getUint8(base + 2),
      view.getUint8(base + 3)
    );
    if (!GRID_MODEL_NAME[id]) fail(`Grade ${index}: id "${id}" sem modelo conhecido.`);

    const width = view.getUint32(base + 4, true);
    const height = view.getUint32(base + 8, true);
    const lat0 = view.getFloat64(base + 12, true);
    const lon0 = view.getFloat64(base + 20, true);
    const latStep = view.getFloat64(base + 28, true);
    const lonStep = view.getFloat64(base + 36, true);
    const zetaOffset = view.getUint32(base + 44, true);
    const sigmaOffset = view.getUint32(base + 48, true);
    const maskOffset = view.getUint32(base + 52, true);
    if (width === 0 || height === 0) fail(`Grade ${id}: dimensões ${width} × ${height}.`);
    const nodes = width * height;
    if (!Number.isSafeInteger(nodes)) fail(`Grade ${id}: ${width} × ${height} transborda.`);
    if (![lat0, lon0, latStep, lonStep].every(Number.isFinite)) fail(`Grade ${id}: geometria não finita.`);
    if (!(latStep > 0) || !(lonStep > 0)) fail(`Grade ${id}: passos não positivos.`);
    if (zetaOffset < descEnd || sigmaOffset < descEnd || maskOffset < descEnd) {
      fail(`Grade ${id}: camada começa dentro do cabeçalho/descritores.`);
    }
    assertRange(zetaOffset, nodes * 4, `Grade ${id} ζ`, buffer.byteLength);
    assertRange(sigmaOffset, nodes, `Grade ${id} σ`, buffer.byteLength);
    assertRange(maskOffset, Math.ceil(nodes / 8), `Grade ${id} máscara`, buffer.byteLength);

    grids.push({
      id,
      modelo: GRID_MODEL_NAME[id],
      width,
      height,
      nodes,
      lat0,
      lon0,
      latStep,
      lonStep,
      zetaOffset,
      sigmaOffset,
      maskOffset,
    });
  }

  const polygonCount = view.getUint32(polygonOffset, true);
  const expectedPolygonBytes = 4 + polygonCount * 16;
  if (expectedPolygonBytes !== polygonBytes) {
    fail(`Polígono: ${polygonCount} vértices exigem ${expectedPolygonBytes} B, campo diz ${polygonBytes} B.`);
  }
  const polygon = [];
  for (let index = 0; index < polygonCount; index += 1) {
    const vertexOffset = polygonOffset + 4 + index * 16;
    const lon = view.getFloat64(vertexOffset, true);
    const lat = view.getFloat64(vertexOffset + 8, true);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) fail(`Polígono: vértice ${index} não finito.`);
    polygon.push({ lon, lat });
  }

  return { buffer, byteLength: buffer.byteLength, grids, polygon };
}

/** Texto estável do polígono Santana para string table/manifesto. */
export function polygonString(polygon) {
  return `poligono-santana=${polygon.map((vertex) => `${vertex.lon},${vertex.lat}`).join(';')}`;
}

/** Metadados esperados do modelo BR, derivados do manifesto publicado. */
export function expectedBrazilMetadata(source, manifest) {
  if (manifest?.arquivo && manifest.arquivo !== 'hgeohnor2025-v1.bin') {
    fail(`Manifesto aponta para "${manifest.arquivo}", esperado hgeohnor2025-v1.bin.`);
  }
  const grids = BR_GRID_ORDER.map((id) => {
    const grid = source.grids.find((candidate) => candidate.id === id);
    if (!grid) fail(`HG25 sem grade ${id}.`);
    return grid;
  });

  return {
    id: BR_MODEL_ID,
    fullId: BR_MODEL_FULL_ID,
    title: 'hgeoHNOR2025',
    provider: IBGE_PROVIDER,
    licenseId: 'CUSTOM',
    licenseText: IBGE_LICENSE_TEXT,
    version: manifest.gradeVersao ?? null,
    datum: 'REALT-2018',
    region: 'Brasil',
    heightType: 'NORMAL',
    quantity: 'ZETA',
    kernel: 'SPLINE_GLOBAL',
    modelDate: compactDate(manifest.modeloData, 'manifesto.modeloData'),
    retrievedAt: compactDate(manifest.sondagemEm ?? manifest.geradoEm, 'manifesto.sondagemEm/geradoEm'),
    grids,
    strings: [
      `modelo-id=${BR_MODEL_FULL_ID}`,
      ...grids.map((grid) => `modelo=${grid.modelo}`),
      `grade-versao=${manifest.gradeVersao ?? 'desconhecida'}`,
      `fonte=${manifest.arquivo ?? 'hgeohnor2025-v1.bin'}`,
      `fonte-sha256=${manifest.sha256 ?? 'desconhecido'}`,
      polygonString(source.polygon),
    ],
  };
}

/**
 * Constrói o GEO1 do Brasil em memória a partir do HG25 publicado.
 *
 * Não escreve em disco. `values`/`mask`/`sigma` são copiados do binário de
 * origem; o writer reescreve cada nó com `Math.fround`, que para valores já
 * `float32` preserva o bit pattern.
 */
export function buildBrazilGeo1(options = {}) {
  const sourceBuffer =
    options.sourceBuffer !== undefined ? options.sourceBuffer : readFileSync(options.sourcePath ?? BR_SOURCE_BIN);
  const manifest =
    options.manifest !== undefined
      ? options.manifest
      : JSON.parse(readFileSync(options.manifestPath ?? BR_SOURCE_MANIFEST, 'utf8'));

  const source = parseHg25Source(sourceBuffer);
  const expected = expectedBrazilMetadata(source, manifest);
  const sourceArrayBuffer = toArrayBuffer(sourceBuffer, 'buildBrazilGeo1');

  const grids = expected.grids.map((grid) => ({
    id: grid.id,
    model: expected.id,
    quantity: expected.quantity,
    dtype: 'FLOAT32',
    orientation: 'ROW0_SOUTH',
    width: grid.width,
    height: grid.height,
    lat0: grid.lat0,
    lon0: grid.lon0,
    latStep: grid.latStep,
    lonStep: grid.lonStep,
    values: new Float32Array(sourceArrayBuffer.slice(grid.zetaOffset, grid.zetaOffset + grid.nodes * 4)),
    mask: new Uint8Array(sourceArrayBuffer.slice(grid.maskOffset, grid.maskOffset + Math.ceil(grid.nodes / 8))),
    sigma: new Uint8Array(sourceArrayBuffer.slice(grid.sigmaOffset, grid.sigmaOffset + grid.nodes)),
  }));

  const buffer = buildGeo1({
    models: [
      {
        id: expected.id,
        title: expected.title,
        provider: expected.provider,
        licenseId: expected.licenseId,
        licenseText: expected.licenseText,
        licenseUrl: null,
        version: expected.version,
        datum: expected.datum,
        region: expected.region,
        heightType: expected.heightType,
        quantity: expected.quantity,
        kernel: expected.kernel,
        modelDate: expected.modelDate,
        retrievedAt: expected.retrievedAt,
        grids: expected.grids.map((grid) => grid.id),
      },
    ],
    grids,
    strings: expected.strings,
  });

  // Valida o artefato com o leitor estrutural do próprio writer.
  const parsed = readGeo1(buffer);

  return {
    buffer,
    parsed,
    sha256: sha256Hex(buffer),
    bytes: buffer.byteLength,
    source: {
      buffer: sourceArrayBuffer,
      bytes: source.byteLength,
      sha256: sha256Hex(sourceArrayBuffer),
      grids: source.grids,
      polygon: source.polygon,
    },
    expected,
    totalNodes: source.grids.reduce((sum, grid) => sum + grid.nodes, 0),
  };
}

function latLonFor(grid, node) {
  const row = Math.floor(node / grid.width);
  const col = node % grid.width;
  return { lat: grid.lat0 + row * grid.latStep, lon: grid.lon0 + col * grid.lonStep };
}

function pushDiff(list, diff) {
  if (list.length < 5) list.push(diff);
}

/** Compara ζ (Object.is), σ e máscara de **todos** os nós de grade. */
export function compareNodes(source, parsed) {
  const view = new DataView(source.buffer);
  const perGrid = [];
  const firstDiffs = [];
  let checked = 0;
  let zetaDiffs = 0;
  let sigmaDiffs = 0;
  let maskDiffs = 0;

  for (const grid of source.grids) {
    const target = parsed.grids.find((candidate) => candidate.id === grid.id);
    if (!target) fail(`GEO1 gerado não contém a grade ${grid.id}.`);
    const zeta = target.rawValues();
    const sigma = target.sigmaBytes();
    const mask = target.maskBytes();
    const sourceSigma = new Uint8Array(source.buffer, grid.sigmaOffset, grid.nodes);
    const sourceMask = new Uint8Array(source.buffer, grid.maskOffset, Math.ceil(grid.nodes / 8));

    const gridCounts = { grid: grid.id, nodes: grid.nodes, zeta: 0, sigma: 0, mask: 0 };
    for (let node = 0; node < grid.nodes; node += 1) {
      checked += 1;
      const expectedZeta = view.getFloat32(grid.zetaOffset + node * 4, true);
      if (!Object.is(expectedZeta, zeta[node])) {
        zetaDiffs += 1;
        gridCounts.zeta += 1;
        pushDiff(firstDiffs, {
          category: 'zeta',
          grid: grid.id,
          node,
          ...latLonFor(grid, node),
          expected: expectedZeta,
          actual: zeta[node],
        });
      }
      if (sourceSigma[node] !== sigma[node]) {
        sigmaDiffs += 1;
        gridCounts.sigma += 1;
        pushDiff(firstDiffs, {
          category: 'sigma',
          grid: grid.id,
          node,
          ...latLonFor(grid, node),
          expected: sourceSigma[node],
          actual: sigma[node],
        });
      }
    }
    for (let index = 0; index < sourceMask.length; index += 1) {
      if (sourceMask[index] !== mask[index]) {
        maskDiffs += 1;
        gridCounts.mask += 1;
        pushDiff(firstDiffs, {
          category: 'mask',
          grid: grid.id,
          byte: index,
          expected: sourceMask[index],
          actual: mask[index],
        });
      }
    }
    perGrid.push(gridCounts);
  }

  return { checked, zetaDiffs, sigmaDiffs, maskDiffs, perGrid, firstDiffs };
}

/** Compara os metadados do GEO1 gerado com o HG25/manifesto de origem. */
export function compareMetadata(source, parsed, expected) {
  const diffs = [];
  let checked = 0;
  const check = (condition, message) => {
    checked += 1;
    if (!condition) diffs.push(message);
  };

  check(parsed.modelCount === 1, `modelCount=${parsed.modelCount} (esperado 1)`);
  check(
    parsed.gridCount === expected.grids.length,
    `gridCount=${parsed.gridCount} (esperado ${expected.grids.length})`
  );
  check((parsed.flags & 0x2) !== 0, `flags=${parsed.flags} sem bit 1 (σ presente)`);

  const model = parsed.models[0];
  check(Boolean(model), 'tabela de modelos vazia');
  if (model) {
    check(model.id === expected.id, `modelo id=${model.id} (esperado ${expected.id})`);
    check(model.title === expected.title, `title=${model.title}`);
    check(model.provider === expected.provider, `provider=${model.provider}`);
    check(model.licenseId === expected.licenseId, `licenseId=${model.licenseId}`);
    check(model.licenseText === expected.licenseText, `licenseText=${model.licenseText}`);
    check(model.version === expected.version, `version=${model.version} (esperado ${expected.version})`);
    check(model.datum === expected.datum, `datum=${model.datum}`);
    check(model.region === expected.region, `region=${model.region}`);
    check(model.heightType === expected.heightType, `heightType=${model.heightType}`);
    check(model.quantity === expected.quantity, `quantity=${model.quantity}`);
    check(model.kernel === expected.kernel, `kernel=${model.kernel}`);
    check(model.modelDate === expected.modelDate, `modelDate=${model.modelDate} (esperado ${expected.modelDate})`);
    check(
      model.retrievedAt === expected.retrievedAt,
      `retrievedAt=${model.retrievedAt} (esperado ${expected.retrievedAt})`
    );
    check(
      model.grids.map((grid) => grid.id).join(',') === expected.grids.map((grid) => grid.id).join(','),
      `ordem das grades=${model.grids.map((grid) => grid.id).join(',')} (esperado ${BR_GRID_ORDER.join(',')})`
    );
  }

  for (const text of expected.strings) {
    check(parsed.strings.includes(text), `string ausente: ${text}`);
  }
  check(parsed.strings.includes(`modelo-id=${expected.fullId}`), `string modelo-id=${expected.fullId} ausente`);

  for (const grid of expected.grids) {
    const target = parsed.grids.find((candidate) => candidate.id === grid.id);
    if (!target) {
      checked += 1;
      diffs.push(`grade ${grid.id} ausente`);
      continue;
    }
    check(target.modelId === expected.id, `grade ${grid.id} modelId=${target.modelId}`);
    check(target.quantity === expected.quantity, `grade ${grid.id} quantity=${target.quantity}`);
    check(target.dtype === 'FLOAT32', `grade ${grid.id} dtype=${target.dtype}`);
    check(target.orientation === 'ROW0_SOUTH', `grade ${grid.id} orientation=${target.orientation}`);
    check(target.maskKind === 'BITMAP', `grade ${grid.id} maskKind=${target.maskKind}`);
    check(target.width === grid.width, `grade ${grid.id} width=${target.width} (esperado ${grid.width})`);
    check(target.height === grid.height, `grade ${grid.id} height=${target.height} (esperado ${grid.height})`);
    check(target.nodes === grid.nodes, `grade ${grid.id} nodes=${target.nodes} (esperado ${grid.nodes})`);
    check(Object.is(target.lat0, grid.lat0), `grade ${grid.id} lat0=${target.lat0} (esperado ${grid.lat0})`);
    check(Object.is(target.lon0, grid.lon0), `grade ${grid.id} lon0=${target.lon0} (esperado ${grid.lon0})`);
    check(
      Object.is(target.latStep, grid.latStep),
      `grade ${grid.id} latStep=${target.latStep} (esperado ${grid.latStep})`
    );
    check(
      Object.is(target.lonStep, grid.lonStep),
      `grade ${grid.id} lonStep=${target.lonStep} (esperado ${grid.lonStep})`
    );
    check(target.scale === 1, `grade ${grid.id} scale=${target.scale} (esperado 1)`);
    check(target.offset === 0, `grade ${grid.id} offset=${target.offset} (esperado 0)`);
    check(target.sigmaOffset !== 0, `grade ${grid.id} sem σ`);
  }

  return { checked, diffs };
}

function legacyGridId(modelName) {
  return modelName.endsWith('_SANTANA') ? 'SANT' : 'IMBI';
}

/**
 * Compara HG25 × GEO1 nos fixtures de paridade via `sample()`.
 *
 * `legacy` é `parseHgeohnorGrid` e `geo1` é `parseGeo1Grid` (os leitores do
 * app). O fixture só é usado para o padrão de cobertura (`fora_grid`) e para o
 * modelo esperado; ζ/σ comparados são os dos dois binários, bit a bit.
 */
export function compareFixtures(samples, legacy, geo1) {
  const diffs = [];
  const counts = {
    checked: 0,
    fora: 0,
    valueDiffs: 0,
    sigmaDiffs: 0,
    gridDiffs: 0,
    coverageDiffs: 0,
    float32Equal: 0,
    maxValueDelta: 0,
  };

  for (const sample of samples) {
    counts.checked += 1;
    const label = `lat=${sample.lat} lon=${sample.lon} [${sample.ponto ?? sample.estrato}]`;
    const legacySample = legacy.sample(sample.lat, sample.lon);
    const geo1Sample = geo1.sample(BR_MODEL_ID, sample.lat, sample.lon);

    if (sample.modelo === 'fora_grid') {
      counts.fora += 1;
      if (legacySample !== null) {
        counts.coverageDiffs += 1;
        diffs.push(`${label}: fixture fora_grid, HG25 devolveu ζ=${legacySample.zeta}`);
      }
      if (geo1Sample !== null) {
        counts.coverageDiffs += 1;
        diffs.push(`${label}: fixture fora_grid, GEO1 devolveu value=${geo1Sample.value}`);
      }
      continue;
    }

    const expectedGrid = legacyGridId(sample.modelo);
    if (legacySample === null) {
      counts.coverageDiffs += 1;
      diffs.push(`${label}: fixture ${sample.modelo}, HG25 sem amostra`);
    }
    if (geo1Sample === null) {
      counts.coverageDiffs += 1;
      diffs.push(`${label}: fixture ${sample.modelo}, GEO1 sem amostra`);
    }
    if (!legacySample || !geo1Sample) continue;

    if (legacySample.modelo !== sample.modelo) {
      counts.coverageDiffs += 1;
      diffs.push(`${label}: fixture=${sample.modelo}, HG25=${legacySample.modelo}`);
    }
    if (geo1Sample.gridId !== expectedGrid) {
      counts.gridDiffs += 1;
      diffs.push(`${label}: grade GEO1=${geo1Sample.gridId} (esperado ${expectedGrid})`);
    }
    const delta = Math.abs(geo1Sample.value - legacySample.zeta);
    if (delta > counts.maxValueDelta) counts.maxValueDelta = delta;
    if (Object.is(Math.fround(geo1Sample.value), Math.fround(legacySample.zeta))) counts.float32Equal += 1;
    if (!Object.is(geo1Sample.value, legacySample.zeta)) {
      counts.valueDiffs += 1;
      diffs.push(`${label}: ζ GEO1=${geo1Sample.value} HG25=${legacySample.zeta} Δ=${delta.toExponential(3)}`);
    }
    if (geo1Sample.sigma !== legacySample.sigma) {
      counts.sigmaDiffs += 1;
      diffs.push(`${label}: σ GEO1=${geo1Sample.sigma} HG25=${legacySample.sigma}`);
    }
  }

  return { ...counts, diffs };
}

/** `true` quando todos os contadores de diferença são zero. */
export function hasDifferences(report) {
  return (
    report.nodes.zetaDiffs !== 0 ||
    report.nodes.sigmaDiffs !== 0 ||
    report.nodes.maskDiffs !== 0 ||
    report.metadata.diffs.length !== 0 ||
    report.fixtures.valueDiffs !== 0 ||
    report.fixtures.sigmaDiffs !== 0 ||
    report.fixtures.gridDiffs !== 0 ||
    report.fixtures.coverageDiffs !== 0
  );
}
