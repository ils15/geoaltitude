#!/usr/bin/env node
/* -- adapter roda no Node, nunca no bundle de browser */
/**
 * `byn` — grades do Canadian Geodetic Survey (NRCan), formato BYN.
 *
 * Duas variantes são aceitas:
 *
 * 1. **Texto** (exportação ASCII do GPS-H), que é o contrato desta fatia:
 *
 *        nrows ncols
 *        lat lon valor
 *        ...
 *
 *    com exatamente `nrows × ncols` linhas de nó (`lat lon valor`) **ou**
 *    `nrows` linhas de `lat lon v1 v2 … vncols` (nesse caso `meta.lonStep` é
 *    obrigatório, porque o cabeçalho de texto não carrega o passo).
 *
 * 2. **Binário** (`.byn` oficial do NRCan; fonte: NRCan "BYN Grid Format
 *    Description" 2023 e GDAL `frmts/raw/byndataset.cpp`):
 *
 *        offset  bytes  campo
 *        0       4      South  i32  (arcsec)
 *        4       4      North  i32  (arcsec)
 *        8       4      West   i32  (arcsec)
 *        12      4      East   i32  (arcsec)
 *        16      2      DLat   i16  (arcsec)
 *        18      2      DLon   i16  (arcsec)
 *        20      2      Global i16
 *        22      2      Type   i16
 *        24      8      Factor f64  (real = inteiro × Factor)
 *        32      2      SizeOf i16  (2 = short, 4 = int32)
 *        34      2      VDatum i16
 *        36      6      spares
 *        40      2      Data   i16
 *        42      2      SubType i16
 *        44      2      Datum  i16
 *        46      2      Ellipsoid i16
 *        48      2      ByteOrder i16 (0 = big, 1 = little)
 *        50      2      Scale  i16 (1 = limites × 1000)
 *        52      8      Wo     f64
 *        60      8      GM     f64
 *        ...            metadados restantes (não usados aqui)
 *
 *    Os dados vêm por linhas de norte para sul, cada linha de oeste para
 *    leste. Inteiros 4 B iguais a `9999 × Factor` (ou 32767 em 2 B) são
 *    indefinidos e entram na máscara, não no valor.
 *
 * O parser normaliza para `ROW0_SOUTH` e longitude em [-180, 180).
 * Canários usam `__fixtures__/byn-tiny.byn` (texto, 3×3).
 */

import {
  ADAPTER_REASONS,
  adapterFail,
  asBuffer,
  isDecimalText,
  isFiniteNumber,
  latin1,
  makeModel,
  normalizeLon,
  resolveInput,
} from './common.mjs';

const BINARY_HEADER_BYTES = 80;
const NODATA_SHORT = 32767;
const NODATA_LONG = 9999;
const BYN_SCALE = 0.001;

const FALLBACK_MODEL = Object.freeze({
  id: 'fixture-byn',
  title: 'NRCan BYN fixture',
  provider: 'Natural Resources Canada — Canadian Geodetic Survey',
  licenseId: 'OGL_CANADA',
  licenseText: 'Open Government Licence – Canada',
  licenseUrl: 'https://open.canada.ca/en/open-government-licence-canada',
  version: 'fixture',
  datum: 'NAD83(CSRS)',
  region: 'Canadá',
  heightType: 'ORTHO',
  quantity: 'N',
  kernel: 'BICUBIC_LOCAL',
  modelDate: 20261203,
  retrievedAt: 20261203,
});

function packMask(valid) {
  const mask = new Uint8Array(Math.ceil(valid.length / 8));
  for (let node = 0; node < valid.length; node += 1) {
    if (valid[node]) mask[node >> 3] |= 1 << (node & 7);
  }
  return mask;
}

function parseText(buffer, meta, what) {
  const text = latin1(buffer);
  const lines = text
    .split('\n')
    .map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
    .filter((line) => line.trim().length > 0);
  if (lines.length < 2) adapterFail(ADAPTER_REASONS.TRUNCATED, `${what}: cabeçalho + dados ausentes.`);

  const header = lines[0].trim().split(/\s+/);
  if (header.length !== 2 || !header.every((token) => /^\d+$/.test(token))) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: cabeçalho "${lines[0].trim()}" não é "nrows ncols".`);
  }
  const nrows = Number(header[0]);
  const ncols = Number(header[1]);
  if (!(nrows >= 1 && ncols >= 1)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: dimensões ${nrows}×${ncols}.`);

  const body = lines.slice(1);
  const pointMode = body.length === nrows * ncols;
  const rowMode = body.length === nrows;
  if (!pointMode && !rowMode) {
    adapterFail(
      ADAPTER_REASONS.TRUNCATED,
      `${what}: ${body.length} linha(s) de dados; esperado ${nrows * ncols} (nó) ou ${nrows} (linha).`
    );
  }

  const nodes = new Map();
  const lats = [];
  const lons = [];
  if (pointMode) {
    for (let index = 0; index < body.length; index += 1) {
      const fields = body[index].trim().split(/\s+/);
      if (fields.length < 3 || !fields.slice(0, 3).every(isDecimalText)) {
        adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: nó ${index} não é "lat lon valor".`);
      }
      const lat = Number(fields[0]);
      const lon = Number(fields[1]);
      const value = Number(fields[2]);
      if (![lat, lon, value].every(isFiniteNumber)) {
        adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: nó ${index} não finito.`);
      }
      const key = `${lat}:${lon}`;
      if (nodes.has(key)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: nó duplicado ${lat},${lon}.`);
      nodes.set(key, value);
      lats.push(lat);
      lons.push(lon);
    }
  } else {
    const step = meta?.lonStep;
    if (!isFiniteNumber(step) || !(step > 0)) {
      adapterFail(
        ADAPTER_REASONS.UNSUPPORTED,
        `${what}: BYN de texto em linhas exige meta.lonStep (o cabeçalho não traz o passo).`
      );
    }
    for (let row = 0; row < nrows; row += 1) {
      const fields = body[row].trim().split(/\s+/);
      if (fields.length !== 2 + ncols) {
        adapterFail(
          ADAPTER_REASONS.LAYOUT,
          `${what}: linha ${row} com ${fields.length} campos; esperado ${2 + ncols}.`
        );
      }
      const lat = Number(fields[0]);
      const west = Number(fields[1]);
      if (![lat, west].every(isFiniteNumber)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: linha ${row} não finita.`);
      for (let col = 0; col < ncols; col += 1) {
        const value = Number(fields[2 + col]);
        if (!isFiniteNumber(value)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: valor inválido em ${row},${col}.`);
        nodes.set(`${lat}:${west + col * step}`, value);
        lats.push(lat);
        lons.push(west + col * step);
      }
    }
  }

  const uniqueLats = [...new Set(lats)].sort((a, b) => a - b);
  const uniqueLons = [...new Set(lons)].sort((a, b) => a - b);
  if (uniqueLats.length !== nrows || uniqueLons.length !== ncols) {
    adapterFail(
      ADAPTER_REASONS.LAYOUT,
      `${what}: grade implica ${uniqueLats.length}×${uniqueLons.length}; cabeçalho diz ${nrows}×${ncols}.`
    );
  }
  const latStep = uniqueLats.length > 1 ? uniqueLats[1] - uniqueLats[0] : 1;
  const lonStep = uniqueLons.length > 1 ? uniqueLons[1] - uniqueLons[0] : 1;
  if (!(latStep > 0) || !(lonStep > 0)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: passos não positivos.`);

  const values = new Float32Array(nrows * ncols);
  const valid = new Uint8Array(nrows * ncols);
  for (let row = 0; row < nrows; row += 1) {
    for (let col = 0; col < ncols; col += 1) {
      const key = `${uniqueLats[row]}:${uniqueLons[col]}`;
      if (!nodes.has(key))
        adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: nó ausente ${uniqueLats[row]},${uniqueLons[col]}.`);
      values[row * ncols + col] = nodes.get(key);
      valid[row * ncols + col] = 1;
    }
  }

  return {
    width: ncols,
    height: nrows,
    lat0: uniqueLats[0],
    lon0: normalizeLon(uniqueLons[0]),
    latStep,
    lonStep,
    values,
    mask: valid.some((bit) => !bit) ? packMask(valid) : null,
    sigma: null,
  };
}

function isBinaryByn(buffer) {
  if (buffer.length < BINARY_HEADER_BYTES) return false;
  const sizeOf = buffer.readInt16LE(32);
  const byteOrder = buffer.readInt16LE(48);
  const dlat = buffer.readInt16LE(16);
  const dlon = buffer.readInt16LE(18);
  if (!(sizeOf === 2 || sizeOf === 4) || !(byteOrder === 0 || byteOrder === 1) || !(dlat > 0) || !(dlon > 0)) {
    return false;
  }
  const scale = buffer.readInt16LE(50) === 1 ? BYN_SCALE : 1;
  const south = buffer.readInt32LE(0) * scale;
  const north = buffer.readInt32LE(4) * scale;
  const west = buffer.readInt32LE(8) * scale;
  const east = buffer.readInt32LE(12) * scale;
  return (
    north > south &&
    east > west &&
    Math.abs(south) <= 90 * 3600 &&
    Math.abs(north) <= 90 * 3600 &&
    Math.abs(west) <= 360 * 3600 &&
    Math.abs(east) <= 360 * 3600
  );
}

function parseBinary(buffer, what) {
  if (buffer.length < BINARY_HEADER_BYTES) {
    adapterFail(ADAPTER_REASONS.TRUNCATED, `${what}: ${buffer.length} B (cabeçalho BYN exige 80 B).`);
  }
  const south = buffer.readInt32LE(0);
  const north = buffer.readInt32LE(4);
  const west = buffer.readInt32LE(8);
  const east = buffer.readInt32LE(12);
  const dlat = buffer.readInt16LE(16);
  const dlon = buffer.readInt16LE(18);
  const factor = buffer.readDoubleLE(24);
  const sizeOf = buffer.readInt16LE(32);
  const byteOrder = buffer.readInt16LE(48);
  const scale = buffer.readInt16LE(50);
  if (!(byteOrder === 0 || byteOrder === 1)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: ByteOrder=${byteOrder} (esperado 0|1).`);
  }
  if (!(sizeOf === 2 || sizeOf === 4)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: SizeOf=${sizeOf} (esperado 2|4).`);
  }
  if (!(factor > 0) || !isFiniteNumber(factor)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: Factor=${factor}.`);
  }
  if (!(dlat > 0) || !(dlon > 0)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: DLat=${dlat}, DLon=${dlon}; ambos devem ser > 0.`);
  }
  const multiplier = scale === 1 ? BYN_SCALE : 1;
  const southArc = south * multiplier;
  const northArc = north * multiplier;
  const westArc = west * multiplier;
  const eastArc = east * multiplier;
  const dlatArc = dlat * multiplier;
  const dlonArc = dlon * multiplier;
  const rows = Math.round((northArc - southArc) / dlatArc) + 1;
  const cols = Math.round((eastArc - westArc) / dlonArc) + 1;
  if (!(rows >= 1 && cols >= 1)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: limites implicam ${rows}×${cols}.`);
  }
  const nodes = rows * cols;
  const expected = BINARY_HEADER_BYTES + nodes * sizeOf;
  if (buffer.length < expected) {
    adapterFail(
      ADAPTER_REASONS.TRUNCATED,
      `${what}: ${buffer.length} B; ${rows}×${cols}×${sizeOf} exige ${expected} B.`
    );
  }
  if (buffer.length > expected) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: ${buffer.length} B; esperado exatamente ${expected} B.`);
  }

  const values = new Float32Array(nodes);
  const valid = new Uint8Array(nodes);
  const little = byteOrder === 1;
  for (let fileRow = 0; fileRow < rows; fileRow += 1) {
    for (let col = 0; col < cols; col += 1) {
      const fileNode = fileRow * cols + col;
      const offset = BINARY_HEADER_BYTES + fileNode * sizeOf;
      const raw =
        sizeOf === 2
          ? little
            ? buffer.readInt16LE(offset)
            : buffer.readInt16BE(offset)
          : little
            ? buffer.readInt32LE(offset)
            : buffer.readInt32BE(offset);
      const outRow = rows - 1 - fileRow;
      const node = outRow * cols + col;
      // O inteiro sentinela é 32767 (2 B) ou 9999 (4 B); o valor físico é
      // 9999 × Factor. GDAL (`GetNoDataValue`) documenta a mesma convenção.
      const isNodata = sizeOf === 2 ? raw === NODATA_SHORT : raw === NODATA_LONG;
      values[node] = isNodata ? 0 : raw * factor;
      valid[node] = isNodata ? 0 : 1;
    }
  }

  return {
    width: cols,
    height: rows,
    lat0: southArc / 3600,
    lon0: normalizeLon(westArc / 3600),
    latStep: dlatArc / 3600,
    lonStep: dlonArc / 3600,
    values,
    mask: valid.some((bit) => !bit) ? packMask(valid) : null,
    sigma: null,
  };
}

function sniff(input) {
  try {
    const buffer = asBuffer(input, 'byn');
    if (isBinaryByn(buffer)) {
      const sizeOf = buffer.readInt16LE(32);
      return {
        match: true,
        evidence:
          `BYN binário ${sizeOf} B/nó, limites ${buffer.readInt32LE(0)}..${buffer.readInt32LE(4)} × ` +
          `${buffer.readInt32LE(8)}..${buffer.readInt32LE(12)}″`,
      };
    }
    const lines = latin1(buffer)
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length < 2) return { match: false, evidence: `${buffer.length} B: poucas linhas` };
    const header = lines[0].split(/\s+/);
    if (header.length !== 2 || !header.every((token) => /^\d+$/.test(token))) {
      return { match: false, evidence: `primeira linha "${lines[0].slice(0, 24)}" não é "nrows ncols"` };
    }
    const nrows = Number(header[0]);
    const ncols = Number(header[1]);
    const body = lines.slice(1);
    const pointMode = body.length === nrows * ncols;
    const rowMode = body.length === nrows;
    if (!pointMode && !rowMode) {
      return { match: false, evidence: `${body.length} linhas para ${nrows}×${ncols}` };
    }
    const expectedFields = pointMode ? 3 : 2 + ncols;
    for (const line of body) {
      const fields = line.split(/\s+/);
      if (fields.length < expectedFields || !fields.slice(0, expectedFields).every(isDecimalText)) {
        return { match: false, evidence: `linha "${line.slice(0, 24)}" fora do layout` };
      }
    }
    return {
      match: true,
      evidence: `BYN texto ${nrows}×${ncols}, ${pointMode ? 'nós lat/lon/valor' : 'linhas lat/lon+valores'}`,
    };
  } catch (error) {
    return { match: false, evidence: error instanceof Error ? error.message : String(error) };
  }
}

const adapter = {
  id: 'byn',
  detect(input) {
    return sniff(input).match;
  },
  sniff,
  parse({ buffer, path, meta } = {}) {
    const source = resolveInput({ buffer, path }, 'byn.parse');
    const model = makeModel(meta, FALLBACK_MODEL);
    const geometry = isBinaryByn(source) ? parseBinary(source, 'byn.parse') : parseText(source, meta, 'byn.parse');
    const grid = {
      gridId: meta?.gridId ?? 'BYN',
      quantity: meta?.quantity ?? model.quantity,
      dtype: 'FLOAT32',
      orientation: 'ROW0_SOUTH',
      width: geometry.width,
      height: geometry.height,
      lat0: geometry.lat0,
      lon0: geometry.lon0,
      latStep: geometry.latStep,
      lonStep: geometry.lonStep,
      values: geometry.values,
      mask: geometry.mask,
      sigma: null,
    };
    return { models: [{ ...model, grids: [grid.gridId] }], grids: [grid] };
  },
  meta: {
    model: FALLBACK_MODEL,
    quantity: 'N',
  },
  fixtures: [
    {
      file: 'byn-tiny.byn',
      assertions: [
        { label: 'nó NW', lat: 1, lon: 0, expected: 10, tol: 1e-6, quantity: 'N' },
        { label: 'nó central', lat: 0, lon: 1, expected: 14, tol: 1e-6, quantity: 'N' },
        { label: 'nó SE', lat: -1, lon: 2, expected: 18, tol: 1e-6, quantity: 'N' },
        { label: 'fora da grade', lat: -5, lon: 0, expected: null, tol: 0, quantity: 'N' },
      ],
    },
    {
      file: 'byn-tiny.bin',
      assertions: [
        { label: 'binário nó SW', lat: 0, lon: 0, expected: 1, tol: 1e-6, quantity: 'N' },
        { label: 'binário nó NE', lat: 2, lon: 2, expected: 9, tol: 1e-6, quantity: 'N' },
        { label: 'binário fora', lat: 9, lon: 9, expected: null, tol: 0, quantity: 'N' },
      ],
    },
  ],
  assertions: [],
};

adapter.assertions = adapter.fixtures.flatMap((fixture) => fixture.assertions);

export { adapter };
export default adapter;
