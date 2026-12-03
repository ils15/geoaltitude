#!/usr/bin/env node
/* -- adapter roda no Node, nunca no bundle de browser */
/**
 * `ngs-bin` — binário de grade geoidal do NGS/NOAA (GEOID18 e antecessores).
 *
 * Layout (little-endian), conforme o formato distribuído pelo NGS e o leitor
 * usado pelo PROJ para `*.bin`:
 *
 *   offset  bytes  campo
 *   0       8      SLAT  f64  latitude do nó (0,0), sul
 *   8       8      SLON  f64  longitude do nó (0,0), oeste
 *   16      8      DLAT  f64  passo de latitude (> 0, norte)
 *   24      8      DLON  f64  passo de longitude (> 0, leste)
 *   32      4      NROWS i32  número de linhas
 *   36      4      NCOLS i32  número de colunas
 *   40      4      IKIND i32  1 = float32; outro valor não é suportado
 *   44      4·N    dados f32  row-major, linha 0 = sul, coluna 0 = oeste
 *
 * O parser **valida** `IKIND = 1` e exige que o tamanho do arquivo seja
 * exatamente `44 + NROWS·NCOLS·4`. Um arquivo truncado ou com contagem
 * divergente falha; nada é inferido ou preenchido.
 *
 * Canários usam `__fixtures__/ngs-tiny.bin`, uma grade sintética 4×3 com
 * valores conhecidos (não há download nesta fatia).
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

const HEADER_BYTES = 44;
const IKIND_FLOAT32 = 1;
const MAX_DIMENSION = 1_000_000;

const FALLBACK_MODEL = Object.freeze({
  id: 'fixture-ngs',
  title: 'NGS binary fixture',
  provider: 'National Geodetic Survey (NGS/NOAA)',
  licenseId: 'PUBLIC_DOMAIN',
  licenseText: null,
  licenseUrl: null,
  version: 'fixture',
  datum: 'NAD83(2011)',
  region: 'Estados Unidos',
  heightType: 'ORTHO',
  quantity: 'N',
  kernel: 'BICUBIC_LOCAL',
  modelDate: 20261203,
  retrievedAt: 20261203,
});

function parseHeader(buffer, what) {
  if (buffer.length < HEADER_BYTES) {
    adapterFail(ADAPTER_REASONS.TRUNCATED, `${what}: ${buffer.length} B (cabeçalho NGS exige ${HEADER_BYTES} B).`);
  }
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const slat = view.getFloat64(0, true);
  const slon = view.getFloat64(8, true);
  const dlat = view.getFloat64(16, true);
  const dlon = view.getFloat64(24, true);
  const nrows = view.getInt32(32, true);
  const ncols = view.getInt32(36, true);
  const ikind = view.getInt32(40, true);

  if (![slat, slon, dlat, dlon].every(isFiniteNumber)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: cabeçalho com número não finito.`);
  }
  if (!(slat >= -90 && slat <= 90)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: SLAT=${slat} fora de [-90, 90].`);
  if (!(slon >= -360 && slon <= 360)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: SLON=${slon} fora de [-360, 360].`);
  if (!(dlat > 0) || !(dlon > 0)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: DLAT=${dlat}, DLON=${dlon}; ambos devem ser > 0.`);
  }
  if (!(nrows >= 1 && nrows <= MAX_DIMENSION) || !(ncols >= 1 && ncols <= MAX_DIMENSION)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: dimensões ${nrows}×${ncols} inválidas.`);
  }
  if (ikind !== IKIND_FLOAT32) {
    adapterFail(ADAPTER_REASONS.UNSUPPORTED, `${what}: IKIND=${ikind}; só float32 (IKIND=1) é suportado.`);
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

  return { slat, slon, dlat, dlon, nrows, ncols, nodes };
}

function sniff(input) {
  try {
    const buffer = asBuffer(input, 'ngs-bin');
    if (buffer.length < HEADER_BYTES) return { match: false, evidence: `${buffer.length} B < 44 B` };
    const header = parseHeader(buffer, 'ngs-bin');
    return {
      match: true,
      evidence:
        `header 44 B LE, ${header.nrows}×${header.ncols} (${header.nodes} nós), ` +
        `origem ${header.slat},${header.slon}, passo ${header.dlat},${header.dlon}, IKIND=1`,
    };
  } catch (error) {
    return { match: false, evidence: error instanceof Error ? error.message : String(error) };
  }
}

const adapter = {
  id: 'ngs-bin',
  detect(input) {
    return sniff(input).match;
  },
  sniff,
  parse({ buffer, path, meta } = {}) {
    const source = resolveInput({ buffer, path }, 'ngs-bin.parse');
    const header = parseHeader(source, 'ngs-bin.parse');
    const model = makeModel(meta, FALLBACK_MODEL);
    const values = new Float32Array(header.nodes);
    const view = new DataView(source.buffer, source.byteOffset, source.byteLength);
    for (let node = 0; node < header.nodes; node += 1) {
      values[node] = view.getFloat32(HEADER_BYTES + node * 4, true);
    }
    const grid = {
      gridId: meta?.gridId ?? 'NGS',
      quantity: meta?.quantity ?? model.quantity,
      dtype: 'FLOAT32',
      orientation: 'ROW0_SOUTH',
      width: header.ncols,
      height: header.nrows,
      lat0: header.slat,
      lon0: normalizeLon(header.slon > 180 ? header.slon - 360 : header.slon),
      latStep: header.dlat,
      lonStep: header.dlon,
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
      file: 'ngs-tiny.bin',
      assertions: [
        { label: 'nó SW ζ', lat: -10, lon: -60, expected: -1, tol: 1e-6, quantity: 'N' },
        { label: 'nó NE ζ', lat: -8.5, lon: -59.5, expected: 0.1, tol: 1e-6, quantity: 'N' },
        { label: 'fora da grade', lat: -5, lon: -60, expected: null, tol: 0, quantity: 'N' },
      ],
    },
  ],
  assertions: [],
};

adapter.assertions = adapter.fixtures.flatMap((fixture) => fixture.assertions);

export { adapter };
export default adapter;
