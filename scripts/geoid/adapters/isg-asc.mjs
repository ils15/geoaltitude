#!/usr/bin/env node
/* -- adapter roda no Node, nunca no bundle de browser */
/**
 * `isg-asc` — ASCII simples do International Service for the Geoid.
 *
 * Contrato desta fatia (S6):
 *
 *     lat0 lon0 dlat dlon nrows ncols
 *     lat lon valor
 *     ...
 *
 * A primeira linha traz o canto sudoeste e os passos em graus; seguem
 * `nrows × ncols` linhas de nó com latitude, longitude e ondulação em metros.
 *
 * Observação de fonte (consultada em 2026-12-03): o formato ISG **oficial**
 * (`ISG-format v1.0/v2.0`, isgeoid.polimi.it) usa `begin_of_head`/`end_of_head`,
 * chaves como `lat min`, `delta lat`, `nrows`, e a seção de dados só com os
 * valores, linha a linha. Este adapter implementa a variante compacta exigida
 * pelo deepwork; um arquivo oficial `.isg` é rejeitado com `reason:
 * unsupported` em vez de ser interpretado errado. A extensão para o ISG
 * oficial não pertence a esta fatia.
 *
 * O parser normaliza para `ROW0_SOUTH` e longitude em [-180, 180).
 * Canários usam `__fixtures__/isg-tiny.txt` (3×3).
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

const STEP_TOL = 1e-6;

const FALLBACK_MODEL = Object.freeze({
  id: 'fixture-isg',
  title: 'ISG ASCII fixture',
  provider: 'International Service for the Geoid (ISG)',
  licenseId: 'CUSTOM',
  licenseText: 'Modelo regional distribuído pelo ISG',
  licenseUrl: null,
  version: 'fixture',
  datum: null,
  region: 'Global',
  heightType: 'NORMAL',
  quantity: 'N',
  kernel: 'BILINEAR',
  modelDate: 20261203,
  retrievedAt: 20261203,
});

function readLines(buffer) {
  return latin1(buffer)
    .split('\n')
    .map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
    .filter((line) => line.trim().length > 0);
}

function parseHeader(line, what) {
  const tokens = line.trim().split(/\s+/);
  if (tokens.length !== 6) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: cabeçalho com ${tokens.length} campos; esperado 6.`);
  }
  if (!tokens.every(isDecimalText)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: cabeçalho não numérico.`);
  }
  const [lat0, lon0, latStep, lonStep] = tokens.slice(0, 4).map(Number);
  if (![lat0, lon0, latStep, lonStep].every(isFiniteNumber)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: cabeçalho não finito.`);
  }
  if (!/^\d+$/.test(tokens[4]) || !/^\d+$/.test(tokens[5])) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: nrows/ncols não inteiros.`);
  }
  const nrows = Number(tokens[4]);
  const ncols = Number(tokens[5]);
  if (!(nrows >= 1 && ncols >= 1)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: dimensões ${nrows}×${ncols}.`);
  if (!(latStep > 0) || !(lonStep > 0)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: passos ${latStep}, ${lonStep}; ambos devem ser > 0.`);
  }
  if (!(lat0 >= -90 && lat0 <= 90)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: lat0=${lat0} fora de [-90, 90].`);
  return { lat0, lon0, latStep, lonStep, nrows, ncols };
}

function parseAll(buffer, what) {
  const lines = readLines(buffer);
  if (lines.length < 2) adapterFail(ADAPTER_REASONS.TRUNCATED, `${what}: cabeçalho + dados ausentes.`);
  if (lines[0].startsWith('begin_of_head')) {
    adapterFail(
      ADAPTER_REASONS.UNSUPPORTED,
      `${what}: ISG oficial v1/v2 (begin_of_head/end_of_head) não pertence a esta fatia; ` +
        'use a variante compacta "lat0 lon0 dlat dlon nrows ncols".'
    );
  }
  const header = parseHeader(lines[0], what);
  const expected = header.nrows * header.ncols;
  const body = lines.slice(1);
  if (body.length < expected) {
    adapterFail(
      ADAPTER_REASONS.TRUNCATED,
      `${what}: ${body.length} nó(s); ${header.nrows}×${header.ncols} exige ${expected}.`
    );
  }
  if (body.length > expected) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: ${body.length} nó(s); esperado exatamente ${expected}.`);
  }

  const nodes = new Map();
  const lats = [];
  const lons = [];
  for (let index = 0; index < body.length; index += 1) {
    const fields = body[index].trim().split(/\s+/);
    if (fields.length !== 3 || !fields.every(isDecimalText)) {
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

  const uniqueLats = [...new Set(lats)].sort((a, b) => a - b);
  const uniqueLons = [...new Set(lons)].sort((a, b) => a - b);
  if (uniqueLats.length !== header.nrows || uniqueLons.length !== header.ncols) {
    adapterFail(
      ADAPTER_REASONS.LAYOUT,
      `${what}: grade implica ${uniqueLats.length}×${uniqueLons.length}; cabeçalho diz ${header.nrows}×${header.ncols}.`
    );
  }
  const latStep = uniqueLats.length > 1 ? uniqueLats[1] - uniqueLats[0] : header.latStep;
  const lonStep = uniqueLons.length > 1 ? uniqueLons[1] - uniqueLons[0] : header.lonStep;
  if (Math.abs(latStep - header.latStep) > STEP_TOL || Math.abs(lonStep - header.lonStep) > STEP_TOL) {
    adapterFail(
      ADAPTER_REASONS.LAYOUT,
      `${what}: passos dos dados (${latStep}, ${lonStep}) não casam com o cabeçalho ` +
        `(${header.latStep}, ${header.lonStep}).`
    );
  }
  if (Math.abs(uniqueLats[0] - header.lat0) > STEP_TOL) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: lat0=${uniqueLats[0]} não casa com o cabeçalho ${header.lat0}.`);
  }
  const lon0 = normalizeLon(header.lon0 > 180 ? header.lon0 - 360 : header.lon0);
  if (Math.abs(normalizeLon(uniqueLons[0]) - lon0) > STEP_TOL) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: lon0=${uniqueLons[0]} não casa com o cabeçalho ${header.lon0}.`);
  }

  const values = new Float32Array(expected);
  for (let row = 0; row < header.nrows; row += 1) {
    for (let col = 0; col < header.ncols; col += 1) {
      const key = `${uniqueLats[row]}:${uniqueLons[col]}`;
      if (!nodes.has(key)) {
        adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: nó ausente ${uniqueLats[row]},${uniqueLons[col]}.`);
      }
      values[row * header.ncols + col] = nodes.get(key);
    }
  }

  return {
    width: header.ncols,
    height: header.nrows,
    lat0: uniqueLats[0],
    lon0,
    latStep,
    lonStep,
    values,
  };
}

function sniff(input) {
  try {
    const buffer = asBuffer(input, 'isg-asc');
    const lines = readLines(buffer);
    if (lines.length < 2) return { match: false, evidence: `${buffer.length} B: poucas linhas` };
    const header = parseHeader(lines[0], 'isg-asc');
    const expected = header.nrows * header.ncols;
    const body = lines.slice(1);
    if (body.length !== expected) {
      return { match: false, evidence: `${body.length} nó(s) para ${header.nrows}×${header.ncols}` };
    }
    for (let index = 0; index < body.length; index += 1) {
      const fields = body[index].trim().split(/\s+/);
      if (fields.length !== 3 || !fields.every(isDecimalText)) {
        return { match: false, evidence: `nó ${index} fora do layout "lat lon valor"` };
      }
    }
    return {
      match: true,
      evidence: `ISG ASCII ${header.nrows}×${header.ncols}, SW ${header.lat0},${header.lon0}, passo ${header.latStep},${header.lonStep}`,
    };
  } catch (error) {
    return { match: false, evidence: error instanceof Error ? error.message : String(error) };
  }
}

const adapter = {
  id: 'isg-asc',
  detect(input) {
    return sniff(input).match;
  },
  sniff,
  parse({ buffer, path, meta } = {}) {
    const source = resolveInput({ buffer, path }, 'isg-asc.parse');
    const geometry = parseAll(source, 'isg-asc.parse');
    const model = makeModel(meta, FALLBACK_MODEL);
    const grid = {
      gridId: meta?.gridId ?? 'ISG',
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
      file: 'isg-tiny.txt',
      assertions: [
        { label: 'nó SW', lat: -1, lon: 0, expected: 1, tol: 1e-6, quantity: 'N' },
        { label: 'nó NE', lat: 1, lon: 2, expected: 9, tol: 1e-6, quantity: 'N' },
        { label: 'fora da grade', lat: 5, lon: 0, expected: null, tol: 0, quantity: 'N' },
      ],
    },
  ],
  assertions: [],
};

adapter.assertions = adapter.fixtures.flatMap((fixture) => fixture.assertions);

export { adapter };
export default adapter;
