#!/usr/bin/env node
/* -- adapter roda no Node, nunca no bundle de browser */
/**
 * `gtx` — NOAA/NGS VDatum GTX (grid shift vertical).
 *
 * Layout confirmado em 2026-12-03 em duas fontes independentes:
 *   - GDAL `frmts/raw/gtxdataset.cpp` (comentário do driver e leitura do
 *     cabeçalho);
 *   - NOAA VDatum "Interpolation and Transformation Grid Format" (gtx_info).
 *
 * Todos os campos são **big-endian**, independentemente da máquina:
 *
 *   offset  bytes  campo
 *   0       8      latitude do canto SW   f64  (graus)
 *   8       8      longitude do canto SW  f64  (graus; 0..360 ou -180..180)
 *   16      8      passo de latitude      f64  (graus, > 0)
 *   24      8      passo de longitude     f64  (graus, > 0)
 *   32      4      nrows                  i32
 *   36      4      ncols                  i32
 *   40      4·N    valores                f32  (metros)
 *
 * Os valores são row-major, linha 0 = sul, coluna 0 = oeste. O comentário do
 * driver GDAL é explícito: "float64 latitude_of_origin; float64
 * longitude_of_origin (0-360); float64 cell size; float64 cell size; int32
 * length in pixels; int32 width in pixels" — não são inteiros escalados.
 * A variante antiga com `float64` no payload (antes de 2009) não é aceita:
 * o adapter exige `40 + N·4` bytes, como os arquivos atuais.
 *
 * Canários usam `__fixtures__/gtx-tiny.gtx` (3×3), construído a partir deste
 * layout; nenhum download acontece nesta fatia.
 */

import {
  ADAPTER_REASONS,
  adapterFail,
  asBuffer,
  isFiniteNumber,
  makeModel,
  normalizeLon,
  resolveInput,
} from './common.mjs';

const HEADER_BYTES = 40;
const MAX_DIMENSION = 1_000_000;

const FALLBACK_MODEL = Object.freeze({
  id: 'fixture-gtx',
  title: 'GTX fixture',
  provider: 'NOAA / National Geodetic Survey',
  licenseId: 'PUBLIC_DOMAIN',
  licenseText: null,
  licenseUrl: null,
  version: 'fixture',
  datum: 'NAD83',
  region: 'Estados Unidos',
  heightType: 'ORTHO',
  quantity: 'N',
  kernel: 'BILINEAR',
  modelDate: 20261203,
  retrievedAt: 20261203,
});

function parseHeader(buffer, what) {
  if (buffer.length < HEADER_BYTES) {
    adapterFail(ADAPTER_REASONS.TRUNCATED, `${what}: ${buffer.length} B (cabeçalho GTX exige ${HEADER_BYTES} B).`);
  }
  const lat0 = buffer.readDoubleBE(0);
  const lon0 = buffer.readDoubleBE(8);
  const latStep = buffer.readDoubleBE(16);
  const lonStep = buffer.readDoubleBE(24);
  const nrows = buffer.readInt32BE(32);
  const ncols = buffer.readInt32BE(36);
  if (![lat0, lon0, latStep, lonStep].every(isFiniteNumber)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: cabeçalho com número não finito.`);
  }
  if (!(lat0 >= -90 && lat0 <= 90)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: lat0=${lat0} fora de [-90, 90].`);
  if (!(lon0 >= -360 && lon0 <= 360)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: lon0=${lon0} fora de [-360, 360].`);
  if (!(latStep > 0) || !(lonStep > 0)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: passos ${latStep}, ${lonStep}; ambos devem ser > 0.`);
  }
  if (!(nrows >= 1 && nrows <= MAX_DIMENSION) || !(ncols >= 1 && ncols <= MAX_DIMENSION)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: dimensões ${nrows}×${ncols} inválidas.`);
  }
  const nodes = nrows * ncols;
  const expected = HEADER_BYTES + nodes * 4;
  if (buffer.length < expected) {
    adapterFail(ADAPTER_REASONS.TRUNCATED, `${what}: ${buffer.length} B; ${nrows}×${ncols} exige ${expected} B.`);
  }
  if (buffer.length > expected) {
    adapterFail(
      ADAPTER_REASONS.LAYOUT,
      `${what}: ${buffer.length} B; ${nrows}×${ncols} exige exatamente ${expected} B.`
    );
  }
  return { lat0, lon0, latStep, lonStep, nrows, ncols, nodes };
}

function sniff(input) {
  try {
    const buffer = asBuffer(input, 'gtx');
    if (buffer.length < HEADER_BYTES) return { match: false, evidence: `${buffer.length} B < 40 B` };
    const header = parseHeader(buffer, 'gtx');
    return {
      match: true,
      evidence:
        `header 40 B BE: 4×f64 + 2×i32, ${header.nrows}×${header.ncols} (${header.nodes} nós), ` +
        `origem ${header.lat0},${header.lon0}, passo ${header.latStep},${header.lonStep}`,
    };
  } catch (error) {
    return { match: false, evidence: error instanceof Error ? error.message : String(error) };
  }
}

const adapter = {
  id: 'gtx',
  detect(input) {
    return sniff(input).match;
  },
  sniff,
  parse({ buffer, path, meta } = {}) {
    const source = resolveInput({ buffer, path }, 'gtx.parse');
    const header = parseHeader(source, 'gtx.parse');
    const model = makeModel(meta, FALLBACK_MODEL);
    const values = new Float32Array(header.nodes);
    for (let node = 0; node < header.nodes; node += 1) {
      values[node] = source.readFloatBE(HEADER_BYTES + node * 4);
    }
    const grid = {
      gridId: meta?.gridId ?? 'GTX',
      quantity: meta?.quantity ?? model.quantity,
      dtype: 'FLOAT32',
      orientation: 'ROW0_SOUTH',
      width: header.ncols,
      height: header.nrows,
      lat0: header.lat0,
      lon0: normalizeLon(header.lon0 > 180 ? header.lon0 - 360 : header.lon0),
      latStep: header.latStep,
      lonStep: header.lonStep,
      values,
      mask: null,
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
      file: 'gtx-tiny.gtx',
      assertions: [
        { label: 'nó SW (1 m)', lat: -1, lon: 0, expected: 1, tol: 1e-6, quantity: 'N' },
        { label: 'nó NE (9 m)', lat: 1, lon: 2, expected: 9, tol: 1e-6, quantity: 'N' },
        { label: 'fora da grade', lat: 5, lon: 0, expected: null, tol: 0, quantity: 'N' },
      ],
    },
  ],
  assertions: [],
};

adapter.assertions = adapter.fixtures.flatMap((fixture) => fixture.assertions);

export { adapter };
export default adapter;
