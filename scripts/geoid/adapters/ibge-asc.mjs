#!/usr/bin/env node
/* -- adapter roda no Node, nunca no bundle de browser */
/**
 * `ibge-asc` — ASCII de grade do IBGE (hgeoHNOR2025).
 *
 * Layout real, verificado em `scripts/build-hgeohnor2025-grid.mjs` (`--inspect`)
 * e nos arquivos oficiais IMBI5/SANT2:
 *
 *   - registro de 36 B de largura fixa: 34 caracteres + CRLF;
 *   - coluna 1 (chars 0..11): longitude em 0..360 (lon + 360 para oeste);
 *   - coluna 2 (chars 12..23): latitude em graus, decrescente (norte → sul);
 *   - coluna 3 (chars 24..33): valor em metros (ζ ou σ), largura 10;
 *   - sem cabeçalho e sem máscara de cobertura.
 *
 * O parser normaliza para `ROW0_SOUTH` e longitude em [-180, 180), igual ao
 * leitor GEO1. σ opcional vem de um segundo ASCII com a mesma geometria
 * (`meta.sigma`), convertido para `Uint8Array` em centímetros (contrato GEO1).
 *
 * A leitura de um registro é exportada (`readIbgeAsciiRecord`) e reusada por
 * `scripts/build-hgeohnor2025-grid.mjs` — a mesma implementação, sem cópia.
 *
 * Canários: nós reais de São Paulo e Macapá (SANT2) e ponto fora da cobertura
 * (Fernando de Noronha). Os fixtures são sintéticos, mas mantêm as coordenadas
 * e os valores reais nesses nós para que uma mudança de layout os quebre.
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

export const IBGE_RECORD_BYTES = 36;
export const IBGE_VALUE_OFFSET = 24;
export const IBGE_VALUE_WIDTH = 10;

const LON_WIDTH = 12;
const LAT_WIDTH = 12;
const STEP_TOL = 1e-6;

const FALLBACK_MODEL = Object.freeze({
  id: 'fixture-ibge',
  title: 'IBGE ASCII fixture',
  provider: 'IBGE — Instituto Brasileiro de Geografia e Estatística',
  licenseId: 'CUSTOM',
  licenseText: 'Todos os arquivos aqui disponíveis são públicos',
  licenseUrl: null,
  version: 'fixture',
  datum: 'REALT-2018',
  region: 'Brasil',
  heightType: 'NORMAL',
  quantity: 'ZETA',
  kernel: 'SPLINE_GLOBAL',
  modelDate: 20261130,
  retrievedAt: 20261203,
});

/**
 * Lê um registro fixo do ASCII do IBGE.
 *
 * @param {string} text texto latin-1 completo do arquivo
 * @param {number} index índice do nó (row-major, ordem do arquivo)
 */
export function readIbgeAsciiRecord(text, index) {
  const offset = index * IBGE_RECORD_BYTES;
  if (offset < 0 || offset + IBGE_RECORD_BYTES > text.length) {
    adapterFail(ADAPTER_REASONS.TRUNCATED, `IBGE ASCII: registro ${index} além do fim do arquivo.`);
  }
  const lonText = text.slice(offset, offset + LON_WIDTH);
  const latText = text.slice(offset + LON_WIDTH, offset + LON_WIDTH + LAT_WIDTH);
  const valueText = text.slice(offset + IBGE_VALUE_OFFSET, offset + IBGE_VALUE_OFFSET + IBGE_VALUE_WIDTH);
  if (!isDecimalText(lonText) || !isDecimalText(latText) || !isDecimalText(valueText)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `IBGE ASCII: registro ${index} não tem 3 colunas numéricas.`);
  }
  const end = text.slice(offset + 34, offset + 36);
  if (end !== '\r\n') {
    adapterFail(ADAPTER_REASONS.LAYOUT, `IBGE ASCII: registro ${index} sem CRLF no offset ${offset + 34}.`);
  }
  return {
    lon: Number(lonText),
    lat: Number(latText),
    value: Number(valueText),
    raw: text.slice(offset, offset + IBGE_RECORD_BYTES),
  };
}

function parseGeometry(buffer, what) {
  if (buffer.length === 0) adapterFail(ADAPTER_REASONS.TRUNCATED, `${what}: arquivo vazio.`);
  if (buffer.length % IBGE_RECORD_BYTES !== 0) {
    adapterFail(
      ADAPTER_REASONS.TRUNCATED,
      `${what}: ${buffer.length} B não é múltiplo do registro de ${IBGE_RECORD_BYTES} B.`
    );
  }
  const text = latin1(buffer);
  const count = buffer.length / IBGE_RECORD_BYTES;
  const records = new Array(count);
  for (let index = 0; index < count; index += 1) records[index] = readIbgeAsciiRecord(text, index);

  const first = records[0];
  if (!(first.lon >= 0 && first.lon <= 360)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: longitude inicial ${first.lon} fora de [0, 360].`);
  }
  if (!(first.lat >= -90 && first.lat <= 90)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: latitude inicial ${first.lat} fora de [-90, 90].`);
  }

  // Agrupa linhas: latitude constante dentro da linha, decrescente entre linhas.
  const rows = [];
  let current = null;
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!isFiniteNumber(record.lon) || !isFiniteNumber(record.lat) || !isFiniteNumber(record.value)) {
      adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: registro ${index} não finito.`);
    }
    if (current === null || record.lat !== current.lat) {
      current = { lat: record.lat, records: [] };
      rows.push(current);
    }
    current.records.push(record);
  }

  const width = rows[0].records.length;
  if (width < 2) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: ${width} coluna(s); mínimo 2.`);
  for (let row = 0; row < rows.length; row += 1) {
    const line = rows[row];
    if (line.records.length !== width) {
      adapterFail(
        ADAPTER_REASONS.LAYOUT,
        `${what}: linha ${row} tem ${line.records.length} colunas; esperado ${width}.`
      );
    }
    for (let col = 1; col < width; col += 1) {
      if (!(line.records[col].lon > line.records[col - 1].lon)) {
        adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: longitude não cresce na linha ${row}, coluna ${col}.`);
      }
    }
    if (row > 0 && !(line.lat < rows[row - 1].lat)) {
      adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: latitude não decresce entre as linhas ${row - 1} e ${row}.`);
    }
  }

  const height = rows.length;
  const southRow = rows[height - 1];
  const northRow = rows[0];
  const lat0 = southRow.lat;
  const lon0Raw = northRow.records[0].lon;
  const latStep = (northRow.lat - southRow.lat) / (height - 1);
  const lonStep = (northRow.records[width - 1].lon - lon0Raw) / (width - 1);
  if (!(latStep > 0) || !(lonStep > 0)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: passos não positivos (lat=${latStep}, lon=${lonStep}).`);
  }
  for (let row = 1; row < height; row += 1) {
    const delta = rows[row - 1].lat - rows[row].lat;
    if (Math.abs(delta - latStep) > STEP_TOL) {
      adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: passo de latitude irregular na linha ${row}.`);
    }
  }
  for (let row = 0; row < height; row += 1) {
    for (let col = 1; col < width; col += 1) {
      const delta = rows[row].records[col].lon - rows[row].records[col - 1].lon;
      if (Math.abs(delta - lonStep) > STEP_TOL) {
        adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: passo de longitude irregular na linha ${row}.`);
      }
    }
  }

  const values = new Float32Array(width * height);
  for (let outRow = 0; outRow < height; outRow += 1) {
    const sourceRow = rows[height - 1 - outRow];
    for (let col = 0; col < width; col += 1) {
      values[outRow * width + col] = sourceRow.records[col].value;
    }
  }

  return {
    width,
    height,
    lat0,
    lon0: normalizeLon(lon0Raw > 180 ? lon0Raw - 360 : lon0Raw),
    latStep,
    lonStep,
    values,
  };
}

function sigmaFromBuffer(buffer, geometry, what) {
  const sigmaGeometry = parseGeometry(buffer, what);
  if (
    sigmaGeometry.width !== geometry.width ||
    sigmaGeometry.height !== geometry.height ||
    Math.abs(sigmaGeometry.lat0 - geometry.lat0) > STEP_TOL ||
    Math.abs(sigmaGeometry.lon0 - geometry.lon0) > STEP_TOL ||
    Math.abs(sigmaGeometry.latStep - geometry.latStep) > STEP_TOL ||
    Math.abs(sigmaGeometry.lonStep - geometry.lonStep) > STEP_TOL
  ) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: geometria difere do arquivo de ζ.`);
  }
  const sigma = new Uint8Array(sigmaGeometry.values.length);
  for (let node = 0; node < sigma.length; node += 1) {
    const metres = sigmaGeometry.values[node];
    const cm = Math.round(metres * 100);
    if (!(cm >= 0 && cm <= 255)) {
      adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: σ=${metres} m não cabe em uint8 cm (nó ${node}).`);
    }
    sigma[node] = cm;
  }
  return sigma;
}

function sniff(input) {
  try {
    const buffer = asBuffer(input, 'ibge-asc');
    if (buffer.length < IBGE_RECORD_BYTES * 2) {
      return { match: false, evidence: `${buffer.length} B: menor que 2 registros de 36 B` };
    }
    if (buffer.length % IBGE_RECORD_BYTES !== 0) {
      return { match: false, evidence: `${buffer.length} B: não é múltiplo de 36` };
    }
    const text = latin1(buffer);
    const count = buffer.length / IBGE_RECORD_BYTES;
    let rows = 0;
    let previousLat = Infinity;
    let previousLon = -Infinity;
    for (let index = 0; index < count; index += 1) {
      const record = readIbgeAsciiRecord(text, index);
      if (!(record.lon >= 0 && record.lon <= 360) || !(record.lat >= -90 && record.lat <= 90)) {
        return { match: false, evidence: `registro ${index}: coord fora de faixa` };
      }
      if (record.lat === previousLat) {
        if (!(record.lon > previousLon)) return { match: false, evidence: `registro ${index}: lon não cresce` };
      } else {
        if (index > 0 && !(record.lat < previousLat)) {
          return { match: false, evidence: `registro ${index}: lat não decresce` };
        }
        rows += 1;
        previousLon = -Infinity;
      }
      previousLat = record.lat;
      previousLon = record.lon;
    }
    const width = rows === 0 ? 0 : (count / rows) | 0;
    if (rows < 1 || width < 2 || rows * width !== count) {
      return { match: false, evidence: `${count} registros: grade ${rows}×${width} inconsistente` };
    }
    return {
      match: true,
      evidence: `ASCII fixo 36 B, grade ${rows}×${width}, lon 0..360, lat decrescente`,
    };
  } catch (error) {
    return { match: false, evidence: error instanceof Error ? error.message : String(error) };
  }
}

const adapter = {
  id: 'ibge-asc',
  detect(input) {
    return sniff(input).match;
  },
  sniff,
  parse({ buffer, path, meta } = {}) {
    const source = resolveInput({ buffer, path }, 'ibge-asc.parse');
    const geometry = parseGeometry(source, 'ibge-asc.parse');
    const model = makeModel(meta, FALLBACK_MODEL);
    const grid = {
      gridId: meta?.gridId ?? 'IBGE',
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
    if (meta?.sigma !== undefined && meta?.sigma !== null) {
      const sigmaBuffer = typeof meta.sigma === 'string' ? asBuffer(meta.sigma, 'ibge-asc σ') : asBuffer(meta.sigma);
      grid.sigma = sigmaFromBuffer(sigmaBuffer, geometry, 'ibge-asc σ');
    }
    return { models: [{ ...model, grids: [grid.gridId] }], grids: [grid] };
  },
  meta: {
    model: FALLBACK_MODEL,
    quantity: 'ZETA',
  },
  fixtures: [
    {
      file: 'ibge-sp-tiny.txt',
      sigmaFile: 'ibge-sp-tiny-sigma.txt',
      assertions: [
        {
          label: 'SP nó exato ζ',
          lat: -23.541667,
          lon: -46.625,
          expected: -3.069,
          tol: 0.0005,
          quantity: 'ZETA',
        },
        {
          // σ é uint8 em centímetros no contrato GEO1: 0,064 m → 6 cm.
          // A tolerância de 5 mm é exatamente o erro de quantização (meio cm).
          label: 'SP nó exato σ',
          lat: -23.541667,
          lon: -46.625,
          expected: 0.064,
          tol: 0.005,
          quantity: 'SIGMA',
        },
        {
          label: 'Fernando de Noronha fora',
          lat: -3.8576,
          lon: -32.4297,
          expected: null,
          tol: 0,
          quantity: 'ZETA',
        },
      ],
    },
    {
      file: 'ibge-macapa-tiny.txt',
      assertions: [
        {
          label: 'Macapá nó exato SANT2',
          lat: 0.041667,
          lon: -51.041667,
          expected: -22.963,
          tol: 0.0005,
          quantity: 'ZETA',
        },
      ],
    },
  ],
  assertions: [],
};

adapter.assertions = adapter.fixtures.flatMap((fixture) => fixture.assertions);

export { adapter };
export default adapter;
