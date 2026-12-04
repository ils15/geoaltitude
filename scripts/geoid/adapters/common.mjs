#!/usr/bin/env node
/* global Buffer -- adapters rodam no Node, nunca no bundle de browser */
/**
 * Contrato compartilhado dos adapters de fonte do deepwork
 * `geoides-abertos-multimodelo` (fatia S6).
 *
 * Um adapter converte um arquivo de fonte heterogêneo (ASCII fixo do IBGE,
 * binário NGS, NTv2/GSB, BYN, GTX, ISG) para a mesma forma intermediária que o
 * pipeline GEO1 consome:
 *
 *   {
 *     id,
 *     detect(buffer|path): boolean,
 *     parse({ buffer, path, meta }): { models, grids },
 *     assertions: [{ label, lat, lon, expected, tol, quantity }],
 *   }
 *
 * Regras do contrato:
 *   - nenhuma dependência nova;
 *   - erro sempre tipado (`GeoidAdapterError` com `reason` estável);
 *   - o parser nunca "conserta" o arquivo: se o layout não casar, falha;
 *   - grades são normalizadas para `ROW0_SOUTH` e longitude em [-180, 180),
 *     que é o referencial canônico do leitor GEO1. Exceção documentada:
 *     `linz-sid` preserva `ROW0_NORTH` (arquivo oficial norte→sul) e o build
 *     inverte as linhas; `sampleGrid` respeita `orientation` em ambos os casos.
 *
 * `reason` é um dos valores abaixo. Testes usam essa string, não a mensagem.
 */

import { readFileSync } from 'node:fs';

export const ADAPTER_REASONS = Object.freeze({
  SIGNATURE: 'signature',
  TRUNCATED: 'truncated',
  LAYOUT: 'layout',
  UNSUPPORTED: 'unsupported',
  IO: 'io',
});

/** Erro de adapter com `reason` estável e detalhes opcionais. */
export class GeoidAdapterError extends Error {
  /**
   * @param {string} reason
   * @param {string} message
   * @param {Record<string, unknown>} [details]
   */
  constructor(reason, message, details = undefined) {
    super(message);
    this.name = 'GeoidAdapterError';
    this.reason = reason;
    if (details !== undefined) this.details = details;
  }
}

export function adapterFail(reason, message, details = undefined) {
  throw new GeoidAdapterError(reason, message, details);
}

/** Normaliza Buffer/Uint8Array/ArrayBuffer/path para Buffer. */
export function asBuffer(input, what = 'entrada') {
  if (typeof input === 'string') {
    try {
      return readFileSync(input);
    } catch (error) {
      adapterFail(ADAPTER_REASONS.IO, `${what}: não foi possível ler "${input}".`, {
        cause: error instanceof Error ? error.message : String(error),
      });
    }
  }
  if (Buffer.isBuffer(input)) return input;
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  if (ArrayBuffer.isView(input)) {
    return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  }
  adapterFail(ADAPTER_REASONS.IO, `${what}: Buffer, Uint8Array, ArrayBuffer ou caminho esperado.`);
}

/** Lê a entrada de `parse`, que aceita buffer explícito ou `path`. */
export function resolveInput({ buffer, path }, what = 'parse') {
  if (buffer !== undefined && buffer !== null) return asBuffer(buffer, what);
  if (typeof path === 'string' && path.length > 0) return asBuffer(path, what);
  adapterFail(ADAPTER_REASONS.IO, `${what}: informe \`buffer\` ou \`path\`.`);
}

/** Texto latino-1: 1 byte por caractere, preserva offsets do ASCII oficial. */
export function latin1(buffer) {
  return buffer.toString('latin1');
}

/** Longitude normalizada para [-180, 180). */
export function normalizeLon(lon) {
  let value = lon;
  while (value >= 180) value -= 360;
  while (value < -180) value += 360;
  return value;
}

/** `true` se `value` é um número finito. */
export function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Verifica se uma string (trim) é um decimal aceitável em ASCII de grade. */
export function isDecimalText(text) {
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(text.trim());
}

/**
 * Avalia uma grade no ponto (`lat`, `lon`) por interpolação bilinear.
 *
 * Retorna `null` quando o ponto cai fora do retângulo da grade ou quando a
 * quantidade pedida não existe (ex.: `SIGMA` em grade sem σ). Para `SIGMA`,
 * `grid.sigma` é `Uint8Array` em centímetros (contrato GEO1) e o resultado
 * sai em metros, unidade das assertions.
 *
 * `grid.orientation` pode ser `ROW0_NORTH` (linha 0 = latitude máxima) — o
 * `linz-sid` preserva a orientação do arquivo e o build inverte. A longitude
 * é enrolada para [-180, 180) antes de virar coluna, então grades que cruzam
 * o antimeridiano (160°E→190°E) aceitam 179,9°E e 179,9°W sem espelhar.
 *
 * @param {object} grid
 * @param {number} lat
 * @param {number} lon
 * @param {'ZETA'|'N'|'SEP'|'SIGMA'} [quantity]
 * @returns {number|null}
 */
export function sampleGrid(grid, lat, lon, quantity = grid.quantity ?? 'ZETA') {
  if (!grid || !isFiniteNumber(lat) || !isFiniteNumber(lon)) return null;
  const { lat0, lon0, latStep, lonStep, width, height } = grid;
  if (![lat0, lon0, latStep, lonStep].every(isFiniteNumber) || !(latStep > 0) || !(lonStep > 0)) {
    return null;
  }

  const row = grid.orientation === 'ROW0_NORTH' ? (lat0 - lat) / latStep : (lat - lat0) / latStep;
  // Aceita a mesma longitude em 0..360 sem exigir que o chamador normalize.
  let deltaLon = lon - lon0;
  while (deltaLon < -180) deltaLon += 360;
  while (deltaLon >= 180) deltaLon -= 360;
  const col = deltaLon / lonStep;

  if (!Number.isFinite(row) || !Number.isFinite(col)) return null;
  if (row < 0 || row > height - 1 || col < 0 || col > width - 1) return null;

  const row0 = Math.min(Math.floor(row), height - 1);
  const col0 = Math.min(Math.floor(col), width - 1);
  const row1 = Math.min(row0 + 1, height - 1);
  const col1 = Math.min(col0 + 1, width - 1);
  const fy = row - row0;
  const fx = col - col0;

  const read = (r, c) => {
    const node = r * width + c;
    if (quantity === 'SIGMA') {
      if (!grid.sigma || grid.sigma.length === 0) return null;
      // σ é uint8 em centímetros no contrato GEO1; assertion em metros.
      return grid.sigma[node] / 100;
    }
    if (!grid.values || node >= grid.values.length) return null;
    return grid.values[node];
  };

  const v00 = read(row0, col0);
  const v01 = read(row0, col1);
  const v10 = read(row1, col0);
  const v11 = read(row1, col1);
  if ([v00, v01, v10, v11].some((value) => value === null)) return null;

  const top = v00 + (v01 - v00) * fx;
  const bottom = v10 + (v11 - v10) * fx;
  return top + (bottom - top) * fy;
}

/** Constrói o modelo default quando o adapter não tem metadados de fonte. */
export function makeModel(meta, fallback) {
  const model = { ...fallback, ...(meta?.model ?? {}) };
  if (typeof model.id !== 'string' || model.id.length === 0) {
    adapterFail(ADAPTER_REASONS.LAYOUT, 'modelo: `id` obrigatório no meta ou no fallback do adapter.');
  }
  return model;
}
