#!/usr/bin/env node
/* global Buffer, TextDecoder -- writer/reader GEO1 roda no Node, nunca no bundle de browser */
/**
 * GEO1 — implementação de referência do **writer** (e um leitor estrutural
 * mínimo para os gates dos scripts).
 *
 * O contrato de bytes está em `docs/GEO1.md`. Este módulo é Node puro (ESM,
 * sem dependência do app e sem transpilação) de propósito: os scripts de
 * build/precache rodam com `node scripts/…` e não podem importar TypeScript.
 *
 * Layout produzido (todos os inteiros e floats little-endian):
 *
 *   0                    48 B   cabeçalho
 *   48        + 128·M            tabela de modelos
 *   …         +  96·G            tabela de grades
 *   …         + stringsBytes     string table UTF-8
 *   align8(…)                    payload: valores, máscara e σ por grade
 *
 * `payloadOffset` é sempre múltiplo de 8. Cada bloco do payload também começa
 * em múltiplo de 8 — alinhamento extra determinístico, sem afetar o contrato.
 *
 * Strings são internadas na **primeira aparição** (textos dos modelos na ordem
 * da tabela e, depois, `strings` extras na ordem recebida), com deduplicação.
 * Isso torna dois builds da mesma entrada byte a byte idênticos.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const GEO1_FORMAT_VERSION = 1;
export const GEO1_HEADER_BYTES = 48;
export const GEO1_MODEL_DESC_BYTES = 128;
export const GEO1_GRID_DESC_BYTES = 96;
export const GEO1_MAX_DESCRIPTORS = 4096;
export const GEO1_STRING_ABSENT = 0xffff;

/** Códigos de `licenseId` (docs/GEO1.md §5). */
export const LICENSE_CODES = Object.freeze({
  PUBLIC_DOMAIN: 0,
  CC0: 1,
  CC_BY_4_0: 2,
  OGL_CANADA: 3,
  LICENCE_OUVERTE: 4,
  CUSTOM: 5,
});

/** Códigos de `heightType` (docs/GEO1.md §5). */
export const HEIGHT_TYPE_CODES = Object.freeze({ NORMAL: 0, ORTHO: 1, LOCAL_DATUM: 2 });

/** Códigos de `quantity` (docs/GEO1.md §5). */
export const QUANTITY_CODES = Object.freeze({ ZETA: 0, N: 1, SEP: 2 });

/** Códigos de `kernel` (docs/GEO1.md §5). */
export const KERNEL_CODES = Object.freeze({ SPLINE_GLOBAL: 0, BICUBIC_LOCAL: 1, BILINEAR: 2 });

/** Códigos de `dtype` (docs/GEO1.md §4/§5). */
export const DTYPE_CODES = Object.freeze({ FLOAT32: 0, INT16: 1 });

/** Códigos de `orientation` (docs/GEO1.md §4). */
export const ORIENTATION_CODES = Object.freeze({ ROW0_SOUTH: 0, ROW0_NORTH: 1 });

/** Códigos de `maskKind` (docs/GEO1.md §4). */
export const MASK_KIND_CODES = Object.freeze({ NONE: 0, BITMAP: 1 });

const DTYPE_BYTES = Object.freeze({ FLOAT32: 4, INT16: 2 });
const LICENSE_NAMES = Object.freeze(Object.keys(LICENSE_CODES));
const HEIGHT_TYPE_NAMES = Object.freeze(Object.keys(HEIGHT_TYPE_CODES));
const QUANTITY_NAMES = Object.freeze(Object.keys(QUANTITY_CODES));
const KERNEL_NAMES = Object.freeze(Object.keys(KERNEL_CODES));
const DTYPE_NAMES = Object.freeze(Object.keys(DTYPE_CODES));
const ORIENTATION_NAMES = Object.freeze(Object.keys(ORIENTATION_CODES));
const MASK_KIND_NAMES = Object.freeze(Object.keys(MASK_KIND_CODES));

/** Erro de validação do writer GEO1 (mensagem sempre identifica o campo). */
export class Geo1FormatError extends Error {
  constructor(message) {
    super(`GEO1 writer: ${message}`);
    this.name = 'Geo1FormatError';
  }
}

function fail(message) {
  throw new Geo1FormatError(message);
}

function assertObject(value, what) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail(`${what}: objeto esperado.`);
  }
}

function assertInteger(value, min, max, what) {
  if (!Number.isInteger(value) || value < min || value > max) {
    fail(`${what}: inteiro entre ${min} e ${max} esperado (recebido ${String(value)}).`);
  }
  return value;
}

function assertFinite(value, what) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(`${what}: número finito esperado (recebido ${String(value)}).`);
  }
  return value;
}

function enumCode(table, value, what) {
  if (typeof value !== 'string' || !Object.hasOwn(table, value)) {
    fail(`${what}: "${String(value)}" não é um código conhecido (${Object.keys(table).join(', ')}).`);
  }
  return table[value];
}

function assertAsciiId(value, maxBytes, what) {
  if (typeof value !== 'string' || value.length === 0) {
    fail(`${what}: identificador vazio.`);
  }
  const bytes = Buffer.byteLength(value, 'utf8');
  if (bytes > maxBytes) {
    fail(
      `${what}: "${value}" tem ${bytes} bytes; o campo é char[${maxBytes + 1}] e admite no máximo ` +
        `${maxBytes} bytes ASCII + NUL.`
    );
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code > 0x7e) {
      fail(`${what}: "${value}" contém byte não imprimível (0x${code.toString(16)}).`);
    }
  }
  return value;
}

function requiredText(value, what) {
  if (typeof value !== 'string' || value.length === 0) {
    fail(`${what}: texto obrigatório ausente.`);
  }
  return value;
}

function optionalText(value, what) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') fail(`${what}: texto ou null esperado.`);
  return value;
}

function align8(value) {
  return Math.ceil(value / 8) * 8;
}

function writeAscii(buffer, offset, text, length) {
  for (let index = 0; index < length; index += 1) {
    buffer[offset + index] = index < text.length ? text.charCodeAt(index) : 0;
  }
}

/** Converte `ArrayBuffer`/views/Buffer em um `Buffer` sem copiar quando possível. */
function toBuffer(input, what) {
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  if (ArrayBuffer.isView(input)) return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  fail(`${what}: ArrayBuffer, Buffer ou Uint8Array esperado.`);
}

/** Converte uma sequência de bytes (view, Buffer ou array comum) em `Buffer`. */
function toByteBuffer(input, what) {
  if (Array.isArray(input)) {
    const buffer = Buffer.alloc(input.length);
    for (let index = 0; index < input.length; index += 1) {
      const value = input[index];
      if (!Number.isInteger(value) || value < 0 || value > 255) {
        fail(`${what}[${index}]: byte entre 0 e 255 esperado (recebido ${String(value)}).`);
      }
      buffer[index] = value;
    }
    return buffer;
  }
  return Buffer.from(toBuffer(input, what));
}

/** Converte `ArrayBuffer`/views/Buffer em um `ArrayBuffer` exato (sem bytes vizinhos). */
function toArrayBuffer(input, what) {
  if (input instanceof ArrayBuffer) return input;
  if (ArrayBuffer.isView(input)) {
    return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
  }
  fail(`${what}: ArrayBuffer, Buffer ou Uint8Array esperado.`);
}

/**
 * Empacota bits de validade em bitmap LSB-first (`ceil(nodes / 8)` bytes).
 * Aceita booleanos, 0/1 ou qualquer valor truthy.
 */
export function packMaskBits(bits) {
  if (!bits || typeof bits.length !== 'number') fail('packMaskBits: array de bits esperado.');
  const packed = Buffer.alloc(Math.ceil(bits.length / 8));
  for (let index = 0; index < bits.length; index += 1) {
    if (bits[index]) packed[index >> 3] |= 1 << (index & 7);
  }
  return new Uint8Array(packed.buffer, packed.byteOffset, packed.byteLength);
}

/** Desempacota um bitmap LSB-first em um `Uint8Array` de 0/1 por nó. */
export function unpackMaskBits(mask, nodes) {
  assertInteger(nodes, 0, 0xffffffff, 'unpackMaskBits nodes');
  const packed = toBuffer(mask, 'unpackMaskBits mask');
  const expected = Math.ceil(nodes / 8);
  if (packed.byteLength !== expected) {
    fail(`unpackMaskBits: máscara tem ${packed.byteLength} B, esperado ceil(${nodes}/8)=${expected} B.`);
  }
  const bits = new Uint8Array(nodes);
  for (let index = 0; index < nodes; index += 1) {
    bits[index] = (packed[index >> 3] & (1 << (index & 7))) !== 0 ? 1 : 0;
  }
  return bits;
}

/** Valores físicos → `float32` cru (a própria conversão da malha). */
export function encodeFloat32(values) {
  if (!values || typeof values.length !== 'number') fail('encodeFloat32: array de valores esperado.');
  const out = new Float32Array(values.length);
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    assertFinite(value, `encodeFloat32[${index}]`);
    const rounded = Math.fround(value);
    if (!Number.isFinite(rounded)) fail(`encodeFloat32[${index}]: ${value} não cabe em float32.`);
    out[index] = rounded;
  }
  return out;
}

/**
 * Valores físicos em metros → `int16` cru em centímetros.
 * `raw = round((value − offset) / scale)`, com `scale` padrão `0.01` (cm → m).
 */
export function encodeInt16Cm(values, options = {}) {
  if (!values || typeof values.length !== 'number') fail('encodeInt16Cm: array de valores esperado.');
  const scale = options.scale ?? 0.01;
  const offset = options.offset ?? 0;
  assertFinite(scale, 'encodeInt16Cm scale');
  assertFinite(offset, 'encodeInt16Cm offset');
  if (scale === 0) fail('encodeInt16Cm: scale não pode ser zero.');

  const out = new Int16Array(values.length);
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    assertFinite(value, `encodeInt16Cm[${index}]`);
    const raw = Math.round((value - offset) / scale);
    if (raw < -32768 || raw > 32767) {
      fail(`encodeInt16Cm[${index}]: ${value} m → raw ${raw} fora do intervalo int16.`);
    }
    out[index] = raw;
  }
  return out;
}

/** `raw int16` cru em cm → valor físico em metros (`raw · scale + offset`). */
export function decodeInt16Cm(raw, options = {}) {
  const scale = options.scale ?? 0.01;
  const offset = options.offset ?? 0;
  return raw * scale + offset;
}

/** SHA-256 hexadecimal de um buffer. */
export function sha256Hex(input) {
  return createHash('sha256').update(toBuffer(input, 'sha256Hex')).digest('hex');
}

function buildStringTable(values) {
  if (values.length > GEO1_STRING_ABSENT) {
    fail(`String table: ${values.length} entradas excedem o limite de ${GEO1_STRING_ABSENT}.`);
  }

  const chunks = values.map((value) => Buffer.from(value, 'utf8'));
  const dataStart = 4 + values.length * 8;
  let total = dataStart;
  for (const chunk of chunks) total += chunk.byteLength;
  if (total > 0xffffffff) fail(`String table: ${total} B excedem o máximo u32.`);

  const table = Buffer.alloc(total);
  table.writeUInt32LE(values.length, 0);

  let cursor = dataStart;
  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    table.writeUInt32LE(cursor, 4 + index * 8);
    table.writeUInt32LE(chunk.byteLength, 8 + index * 8);
    chunk.copy(table, cursor);
    cursor += chunk.byteLength;
  }
  return table;
}

function collectStrings(models, extra) {
  const values = [];
  const indexByValue = new Map();

  function intern(value) {
    let index = indexByValue.get(value);
    if (index === undefined) {
      index = values.length;
      values.push(value);
      indexByValue.set(value, index);
    }
    return index;
  }

  const indices = models.map((model) => {
    const optional = (value) => (value === null ? null : intern(value));
    return {
      title: intern(model.title),
      provider: intern(model.provider),
      licenseText: optional(model.licenseText),
      licenseUrl: optional(model.licenseUrl),
      version: optional(model.version),
      datum: optional(model.datum),
      region: optional(model.region),
    };
  });

  for (const value of extra) {
    if (typeof value !== 'string' || value.length === 0) {
      fail('strings: cada entrada extra deve ser texto não vazio.');
    }
    intern(value);
  }

  return { values, indices };
}

function assertNoOverlap(regions, totalBytes) {
  const sorted = [...regions].sort((a, b) => a.offset - b.offset);
  let end = 0;
  for (const region of sorted) {
    assertInteger(region.offset, 0, 0xffffffff, `Layout ${region.what} offset`);
    assertInteger(region.bytes, 0, 0xffffffff, `Layout ${region.what} bytes`);
    if (region.offset < end) {
      fail(`Layout GEO1: "${region.what}" começa em ${region.offset} e sobrepõe o bloco anterior (fim ${end}).`);
    }
    end = region.offset + region.bytes;
    if (end > totalBytes) {
      fail(`Layout GEO1: "${region.what}" termina em ${end}, além do arquivo (${totalBytes} B).`);
    }
  }
}

/**
 * Monta um binário GEO1 completo.
 *
 * @param {object} input
 * @param {Array<object>} input.models Descritores de modelo (id, textos, enums, datas).
 * @param {Array<object>} input.grids Descritores de grade + `values` **crus**
 *   (f32 direto ou int16 em cm; use `encodeInt16Cm` para converter metros).
 * @param {string[]} [input.strings] Strings extras (metadados/polígonos), após as dos modelos.
 * @param {number} [input.flags] Flags explícitas (bit 1 precisa casar com a presença de σ).
 * @param {number} [input.modelCount] Override usado para validar a contagem derivada.
 * @param {number} [input.gridCount] Override usado para validar a contagem derivada.
 * @returns {Buffer}
 */
export function buildGeo1(input) {
  assertObject(input, 'buildGeo1');
  const { models, grids, strings = [], flags: flagsOverride, modelCount: modelCountOverride } = input;
  const gridCountOverride = input.gridCount;

  if (!Array.isArray(models) || models.length === 0) fail('models: lista não vazia esperada.');
  if (!Array.isArray(grids) || grids.length === 0) fail('grids: lista não vazia esperada.');
  if (models.length > GEO1_MAX_DESCRIPTORS) fail(`models: ${models.length} excede o limite ${GEO1_MAX_DESCRIPTORS}.`);
  if (grids.length > GEO1_MAX_DESCRIPTORS) fail(`grids: ${grids.length} excede o limite ${GEO1_MAX_DESCRIPTORS}.`);
  if (!Array.isArray(strings)) fail('strings: lista de textos esperada.');

  if (modelCountOverride !== undefined && modelCountOverride !== models.length) {
    fail(`modelCount=${String(modelCountOverride)} incoerente com ${models.length} modelos.`);
  }
  if (gridCountOverride !== undefined && gridCountOverride !== grids.length) {
    fail(`gridCount=${String(gridCountOverride)} incoerente com ${grids.length} grades.`);
  }

  // --- modelos -------------------------------------------------------------
  const modelIds = new Set();
  const modelMeta = models.map((model, index) => {
    assertObject(model, `models[${index}]`);
    assertAsciiId(model.id, 15, `Modelo ${index} id`);
    if (modelIds.has(model.id)) fail(`Modelo duplicado: "${model.id}".`);
    modelIds.add(model.id);

    const title = requiredText(model.title, `Modelo ${model.id} title`);
    const provider = requiredText(model.provider, `Modelo ${model.id} provider`);
    const licenseText = optionalText(model.licenseText, `Modelo ${model.id} licenseText`);
    const licenseUrl = optionalText(model.licenseUrl, `Modelo ${model.id} licenseUrl`);
    const version = optionalText(model.version, `Modelo ${model.id} version`);
    const datum = optionalText(model.datum, `Modelo ${model.id} datum`);
    const region = optionalText(model.region, `Modelo ${model.id} region`);

    const licenseId = model.licenseId;
    enumCode(LICENSE_CODES, licenseId, `Modelo ${model.id} licenseId`);
    const heightType = model.heightType;
    enumCode(HEIGHT_TYPE_CODES, heightType, `Modelo ${model.id} heightType`);
    const quantity = model.quantity;
    enumCode(QUANTITY_CODES, quantity, `Modelo ${model.id} quantity`);
    const kernel = model.kernel;
    enumCode(KERNEL_CODES, kernel, `Modelo ${model.id} kernel`);

    const modelDate = assertInteger(model.modelDate, 0, 0xffffffff, `Modelo ${model.id} modelDate`);
    const retrievedAt = assertInteger(model.retrievedAt, 0, 0xffffffff, `Modelo ${model.id} retrievedAt`);

    return {
      id: model.id,
      title,
      provider,
      licenseId,
      licenseText,
      licenseUrl,
      version,
      datum,
      region,
      heightType,
      quantity,
      kernel,
      modelDate,
      retrievedAt,
      index,
      gridFirst: 0,
      gridCount: 0,
      stringIdx: null,
    };
  });

  const modelIndexById = new Map(modelMeta.map((model, index) => [model.id, index]));
  const { values: stringValues, indices: stringIndices } = collectStrings(modelMeta, strings);
  modelMeta.forEach((model, index) => {
    model.stringIdx = stringIndices[index];
  });

  // --- grades --------------------------------------------------------------
  const gridIds = new Set();
  const gridMeta = grids.map((grid, index) => {
    assertObject(grid, `grids[${index}]`);
    assertAsciiId(grid.id, 7, `Grade ${index} id`);
    if (gridIds.has(grid.id)) fail(`Grade duplicada: "${grid.id}".`);
    gridIds.add(grid.id);

    let modelId = grid.model ?? grid.modelId;
    if (modelId === undefined) {
      // Conveniência: o vínculo também pode estar em `model.grids`.
      const owner = models.find((candidate) => Array.isArray(candidate.grids) && candidate.grids.includes(grid.id));
      modelId = owner?.id;
    }
    if (typeof modelId !== 'string' || !modelIndexById.has(modelId)) {
      fail(`Grade ${grid.id}: model "${String(modelId)}" não existe na tabela de modelos.`);
    }
    const modelIndex = modelIndexById.get(modelId);
    const model = modelMeta[modelIndex];

    const dtype = grid.dtype;
    enumCode(DTYPE_CODES, dtype, `Grade ${grid.id} dtype`);
    const orientation = grid.orientation ?? 'ROW0_SOUTH';
    enumCode(ORIENTATION_CODES, orientation, `Grade ${grid.id} orientation`);
    const quantity = grid.quantity ?? model.quantity;
    enumCode(QUANTITY_CODES, quantity, `Grade ${grid.id} quantity`);

    const width = grid.width;
    const height = grid.height;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      fail(`Grade ${grid.id}: dimensões inválidas (width=${String(width)}, height=${String(height)}).`);
    }
    if (width > 0xffffffff || height > 0xffffffff) {
      fail(`Grade ${grid.id}: dimensões ${width} × ${height} excedem o máximo u32.`);
    }
    const nodes = width * height;
    if (!Number.isSafeInteger(nodes) || nodes > 0xffffffff) {
      fail(`Grade ${grid.id}: ${width} × ${height} transborda o limite de nós.`);
    }

    const lat0 = assertFinite(grid.lat0, `Grade ${grid.id} lat0`);
    const lon0 = assertFinite(grid.lon0, `Grade ${grid.id} lon0`);
    const latStep = assertFinite(grid.latStep, `Grade ${grid.id} latStep`);
    const lonStep = assertFinite(grid.lonStep, `Grade ${grid.id} lonStep`);
    if (!(latStep > 0)) fail(`Grade ${grid.id}: latStep deve ser positivo (recebido ${latStep}).`);
    if (!(lonStep > 0)) fail(`Grade ${grid.id}: lonStep deve ser positivo (recebido ${lonStep}).`);

    const lastLat = orientation === 'ROW0_NORTH' ? lat0 - (height - 1) * latStep : lat0 + (height - 1) * latStep;
    const lastLon = lon0 + (width - 1) * lonStep;
    if (!Number.isFinite(lastLat) || !Number.isFinite(lastLon)) {
      fail(`Grade ${grid.id}: geometria final não finita.`);
    }
    if (orientation === 'ROW0_SOUTH') {
      if (lon0 < -180 || lon0 >= 180) {
        fail(`Grade ${grid.id}: lon0=${lon0} fora de [-180, 180) para orientation 0.`);
      }
    } else if (lon0 < 0 || lon0 >= 360) {
      fail(`Grade ${grid.id}: lon0=${lon0} fora de [0, 360) para orientation 1.`);
    }

    const dtypeBytes = DTYPE_BYTES[dtype];
    const expectedDataBytes = nodes * dtypeBytes;
    if (expectedDataBytes > 0xffffffff) {
      fail(`Grade ${grid.id}: dataBytes=${expectedDataBytes} excede o máximo u32.`);
    }
    if (grid.dataBytes !== undefined && grid.dataBytes !== expectedDataBytes) {
      fail(
        `Grade ${grid.id}: dataBytes=${String(grid.dataBytes)} incompatível com ${width}×${height} ${dtype} ` +
          `(${expectedDataBytes} B).`
      );
    }

    const values = grid.values;
    if (!values || typeof values.length !== 'number') {
      fail(`Grade ${grid.id}: values (array/typed array) obrigatório.`);
    }
    if (values.length !== nodes) {
      fail(`Grade ${grid.id}: values tem ${values.length} amostras, esperado width×height=${nodes}.`);
    }

    const dataBuffer = Buffer.alloc(expectedDataBytes);
    for (let node = 0; node < nodes; node += 1) {
      const value = values[node];
      assertFinite(value, `Grade ${grid.id} values[${node}]`);
      if (dtype === 'FLOAT32') {
        const rounded = Math.fround(value);
        if (!Number.isFinite(rounded)) fail(`Grade ${grid.id} values[${node}]: ${value} não cabe em float32.`);
        dataBuffer.writeFloatLE(rounded, node * 4);
      } else {
        if (!Number.isInteger(value) || value < -32768 || value > 32767) {
          fail(`Grade ${grid.id} values[${node}]: int16 cru esperado, recebido ${value}.`);
        }
        dataBuffer.writeInt16LE(value, node * 2);
      }
    }

    let maskBuffer = null;
    if (grid.mask !== undefined && grid.mask !== null) {
      const maskBytes = Math.ceil(nodes / 8);
      if (!grid.mask || typeof grid.mask.length !== 'number' || grid.mask.length !== maskBytes) {
        fail(`Grade ${grid.id}: máscara deve ter ceil(${nodes}/8)=${maskBytes} bytes (LSB-first).`);
      }
      maskBuffer = toByteBuffer(grid.mask, `Grade ${grid.id} mask`);
      for (let index = 0; index < maskBuffer.length; index += 1) {
        assertInteger(maskBuffer[index], 0, 255, `Grade ${grid.id} mask[${index}]`);
      }
    }
    if (grid.maskKind !== undefined) {
      enumCode(MASK_KIND_CODES, grid.maskKind, `Grade ${grid.id} maskKind`);
      if (grid.maskKind === 'BITMAP' && !maskBuffer) fail(`Grade ${grid.id}: maskKind BITMAP sem máscara.`);
      if (grid.maskKind === 'NONE' && maskBuffer) fail(`Grade ${grid.id}: maskKind NONE com máscara presente.`);
    }

    let sigmaBuffer = null;
    if (grid.sigma !== undefined && grid.sigma !== null) {
      if (!grid.sigma || typeof grid.sigma.length !== 'number' || grid.sigma.length !== nodes) {
        fail(`Grade ${grid.id}: σ deve ter ${nodes} amostras uint8 (uma por nó).`);
      }
      sigmaBuffer = toByteBuffer(grid.sigma, `Grade ${grid.id} sigma`);
      for (let index = 0; index < sigmaBuffer.length; index += 1) {
        assertInteger(sigmaBuffer[index], 0, 255, `Grade ${grid.id} sigma[${index}]`);
      }
    }

    const defaultScale = dtype === 'INT16' ? 0.01 : 1;
    const scale = grid.scale ?? defaultScale;
    const offset = grid.offset ?? 0;
    const scaleF32 = Math.fround(assertFinite(scale, `Grade ${grid.id} scale`));
    const offsetF32 = Math.fround(assertFinite(offset, `Grade ${grid.id} offset`));
    if (!Number.isFinite(scaleF32) || !Number.isFinite(offsetF32)) {
      fail(`Grade ${grid.id}: scale/offset não cabem em float32.`);
    }

    return {
      id: grid.id,
      modelIndex,
      modelId,
      quantity,
      dtype,
      orientation,
      maskKind: maskBuffer ? 'BITMAP' : 'NONE',
      width,
      height,
      nodes,
      lat0,
      lon0,
      latStep,
      lonStep,
      scaleF32,
      offsetF32,
      dataBuffer,
      dataBytes: expectedDataBytes,
      maskBuffer,
      sigmaBuffer,
      index,
    };
  });

  // Faixas contíguas e disjuntas por modelo, cobrindo todas as grades.
  const ranges = new Map();
  for (const grid of gridMeta) {
    const list = ranges.get(grid.modelIndex) ?? [];
    list.push(grid.index);
    ranges.set(grid.modelIndex, list);
  }
  for (const model of modelMeta) {
    const list = ranges.get(model.index) ?? [];
    if (list.length === 0) fail(`Modelo ${model.id}: nenhuma grade associada.`);
    for (let index = 1; index < list.length; index += 1) {
      if (list[index] !== list[index - 1] + 1) {
        fail(
          `Modelo ${model.id}: grades precisam ser contíguas na ordem do arquivo ` + `(índices ${list.join(', ')}).`
        );
      }
    }
    model.gridFirst = list[0];
    model.gridCount = list.length;
  }

  // --- flags ---------------------------------------------------------------
  const hasMask = gridMeta.some((grid) => grid.maskBuffer !== null);
  const hasSigma = gridMeta.some((grid) => grid.sigmaBuffer !== null);
  let flags = (hasMask ? 0x1 : 0) | (hasSigma ? 0x2 : 0);
  if (flagsOverride !== undefined) {
    assertInteger(flagsOverride, 0, 0xffff, 'flags');
    if (((flagsOverride & 0x2) !== 0) !== hasSigma) {
      fail(
        hasSigma
          ? `flags=${flagsOverride} desliga o bit 1, mas há grade com σ.`
          : `flags=${flagsOverride} liga o bit 1 (σ presente), mas nenhuma grade traz σ.`
      );
    }
    flags = flagsOverride;
  }

  // --- layout --------------------------------------------------------------
  const stringTable = buildStringTable(stringValues);
  const modelsBytes = modelMeta.length * GEO1_MODEL_DESC_BYTES;
  const gridsBytes = gridMeta.length * GEO1_GRID_DESC_BYTES;
  const stringsOffset = GEO1_HEADER_BYTES + modelsBytes + gridsBytes;
  const stringsBytes = stringTable.byteLength;
  const payloadOffset = align8(stringsOffset + stringsBytes);

  const regions = [
    { what: 'cabeçalho', offset: 0, bytes: GEO1_HEADER_BYTES },
    { what: 'tabela de modelos', offset: GEO1_HEADER_BYTES, bytes: modelsBytes },
    { what: 'tabela de grades', offset: GEO1_HEADER_BYTES + modelsBytes, bytes: gridsBytes },
    { what: 'string table', offset: stringsOffset, bytes: stringsBytes },
  ];

  let cursor = payloadOffset;
  for (const grid of gridMeta) {
    grid.dataOffset = cursor;
    regions.push({ what: `dados ${grid.id}`, offset: cursor, bytes: grid.dataBytes });
    cursor += grid.dataBytes;

    grid.maskOffset = 0;
    if (grid.maskBuffer) {
      cursor = align8(cursor);
      grid.maskOffset = cursor;
      regions.push({ what: `máscara ${grid.id}`, offset: cursor, bytes: grid.maskBuffer.byteLength });
      cursor += grid.maskBuffer.byteLength;
    }

    grid.sigmaOffset = 0;
    if (grid.sigmaBuffer) {
      cursor = align8(cursor);
      grid.sigmaOffset = cursor;
      regions.push({ what: `σ ${grid.id}`, offset: cursor, bytes: grid.sigmaBuffer.byteLength });
      cursor += grid.sigmaBuffer.byteLength;
    }
  }

  const totalBytes = cursor;
  if (totalBytes > 0xffffffff) fail(`Arquivo GEO1: ${totalBytes} B excedem o máximo u32.`);
  assertNoOverlap(regions, totalBytes);
  if (payloadOffset % 8 !== 0) fail(`payloadOffset=${payloadOffset} não é múltiplo de 8.`);

  const buffer = Buffer.alloc(totalBytes);

  // Cabeçalho.
  writeAscii(buffer, 0, 'GEO1', 4);
  buffer.writeUInt16LE(GEO1_FORMAT_VERSION, 4);
  buffer.writeUInt16LE(GEO1_HEADER_BYTES, 6);
  buffer.writeUInt16LE(modelMeta.length, 8);
  buffer.writeUInt16LE(gridMeta.length, 10);
  buffer.writeUInt16LE(flags, 12);
  buffer.writeUInt16LE(0, 14);
  buffer.writeUInt32LE(stringsOffset, 16);
  buffer.writeUInt32LE(stringsBytes, 20);
  buffer.writeUInt32LE(GEO1_HEADER_BYTES, 24);
  buffer.writeUInt32LE(modelsBytes, 28);
  buffer.writeUInt32LE(GEO1_HEADER_BYTES + modelsBytes, 32);
  buffer.writeUInt32LE(gridsBytes, 36);
  buffer.writeUInt32LE(payloadOffset, 40);
  buffer.writeUInt32LE(0, 44);

  // Tabela de modelos.
  for (const model of modelMeta) {
    const base = GEO1_HEADER_BYTES + model.index * GEO1_MODEL_DESC_BYTES;
    writeAscii(buffer, base, model.id, 16);
    const stringIdx = model.stringIdx;
    const optionalIdx = (value) => (value === null ? GEO1_STRING_ABSENT : value);
    buffer.writeUInt16LE(stringIdx.title, base + 16);
    buffer.writeUInt16LE(stringIdx.provider, base + 18);
    buffer.writeUInt16LE(optionalIdx(stringIdx.licenseText), base + 20);
    buffer.writeUInt16LE(optionalIdx(stringIdx.licenseUrl), base + 22);
    buffer.writeUInt16LE(optionalIdx(stringIdx.version), base + 24);
    buffer.writeUInt16LE(optionalIdx(stringIdx.datum), base + 26);
    buffer.writeUInt16LE(optionalIdx(stringIdx.region), base + 28);
    buffer.writeUInt8(LICENSE_CODES[model.licenseId], base + 30);
    buffer.writeUInt8(HEIGHT_TYPE_CODES[model.heightType], base + 31);
    buffer.writeUInt8(QUANTITY_CODES[model.quantity], base + 32);
    buffer.writeUInt8(KERNEL_CODES[model.kernel], base + 33);
    buffer.writeUInt16LE(model.gridFirst, base + 34);
    buffer.writeUInt16LE(model.gridCount, base + 36);
    buffer.writeUInt32LE(model.modelDate, base + 38);
    buffer.writeUInt32LE(model.retrievedAt, base + 42);
    buffer.writeUInt32LE(totalBytes, base + 46);
    buffer.writeUInt32LE(0, base + 50);
  }

  // Tabela de grades.
  const gridsBase = GEO1_HEADER_BYTES + modelsBytes;
  for (const grid of gridMeta) {
    const base = gridsBase + grid.index * GEO1_GRID_DESC_BYTES;
    writeAscii(buffer, base, grid.id, 8);
    buffer.writeUInt16LE(grid.modelIndex, base + 8);
    buffer.writeUInt8(QUANTITY_CODES[grid.quantity], base + 10);
    buffer.writeUInt8(DTYPE_CODES[grid.dtype], base + 11);
    buffer.writeUInt8(ORIENTATION_CODES[grid.orientation], base + 12);
    buffer.writeUInt8(MASK_KIND_CODES[grid.maskKind], base + 13);
    buffer.writeUInt32LE(grid.width, base + 14);
    buffer.writeUInt32LE(grid.height, base + 18);
    buffer.writeDoubleLE(grid.lat0, base + 22);
    buffer.writeDoubleLE(grid.lon0, base + 30);
    buffer.writeDoubleLE(grid.latStep, base + 38);
    buffer.writeDoubleLE(grid.lonStep, base + 46);
    buffer.writeUInt32LE(grid.dataOffset, base + 54);
    buffer.writeUInt32LE(grid.dataBytes, base + 58);
    buffer.writeUInt32LE(grid.maskOffset, base + 62);
    buffer.writeUInt32LE(grid.sigmaOffset, base + 66);
    buffer.writeFloatLE(grid.scaleF32, base + 70);
    buffer.writeFloatLE(grid.offsetF32, base + 74);
  }

  stringTable.copy(buffer, stringsOffset);
  for (const grid of gridMeta) {
    grid.dataBuffer.copy(buffer, grid.dataOffset);
    if (grid.maskBuffer) grid.maskBuffer.copy(buffer, grid.maskOffset);
    if (grid.sigmaBuffer) grid.sigmaBuffer.copy(buffer, grid.sigmaOffset);
  }

  return buffer;
}

// ---------------------------------------------------------------------------
// Leitor estrutural mínimo (usado pelos gates dos scripts, não é a API do app)
// ---------------------------------------------------------------------------

function readFail(message) {
  throw new Error(`GEO1 reader: ${message}`);
}

function readAssertRange(offset, bytes, what, byteLength) {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(bytes) ||
    offset < 0 ||
    bytes < 0 ||
    offset > byteLength ||
    bytes > byteLength - offset
  ) {
    readFail(`${what}: faixa inválida (offset=${offset}, bytes=${bytes}, arquivo=${byteLength}).`);
  }
}

function readFixedAscii(view, offset, length) {
  let text = '';
  for (let index = 0; index < length; index += 1) {
    const byte = view.getUint8(offset + index);
    if (byte === 0) break;
    text += String.fromCharCode(byte);
  }
  return text;
}

function readStringTable(view, stringsOffset, stringsBytes, byteLength) {
  readAssertRange(stringsOffset, stringsBytes, 'String table', byteLength);
  if (stringsBytes < 4) readFail(`String table com ${stringsBytes} B (mínimo 4).`);
  const count = view.getUint32(stringsOffset, true);
  const dataStart = 4 + count * 8;
  if (dataStart > stringsBytes) readFail(`${count} strings não cabem em ${stringsBytes} B.`);

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const strings = [];
  for (let index = 0; index < count; index += 1) {
    const entry = stringsOffset + 4 + index * 8;
    const offset = view.getUint32(entry, true);
    const length = view.getUint32(entry + 4, true);
    if (offset < dataStart || offset > stringsBytes || length > stringsBytes - offset) {
      readFail(`String ${index}: offset/len inválidos (offset=${offset}, bytes=${length}).`);
    }
    strings.push(decoder.decode(new Uint8Array(view.buffer, view.byteOffset + stringsOffset + offset, length)));
  }
  return strings;
}

/**
 * Lê um GEO1 e devolve descritores + acessores crus. Não normaliza orientação:
 * os valores são expostos na ordem de armazenamento (ordem do payload), que é
 * o que os gates de build comparam.
 */
export function readGeo1(input) {
  const arrayBuffer = toArrayBuffer(input, 'readGeo1');
  const view = new DataView(arrayBuffer);
  const byteLength = arrayBuffer.byteLength;
  if (byteLength < GEO1_HEADER_BYTES) readFail(`buffer truncado: ${byteLength} B.`);

  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== 'GEO1') readFail(`magic "${magic}" (esperado GEO1).`);
  const formatVersion = view.getUint16(4, true);
  if (formatVersion !== GEO1_FORMAT_VERSION) readFail(`formatVersion=${formatVersion}.`);
  const headerBytes = view.getUint16(6, true);
  if (headerBytes !== GEO1_HEADER_BYTES) readFail(`headerBytes=${headerBytes}.`);

  const modelCount = view.getUint16(8, true);
  const gridCount = view.getUint16(10, true);
  if (modelCount === 0) readFail('modelCount=0.');
  if (gridCount === 0) readFail('gridCount=0.');
  if (modelCount > GEO1_MAX_DESCRIPTORS || gridCount > GEO1_MAX_DESCRIPTORS) {
    readFail(`contagens fora do limite (${modelCount} modelos, ${gridCount} grades).`);
  }

  const flags = view.getUint16(12, true);
  const stringsOffset = view.getUint32(16, true);
  const stringsBytes = view.getUint32(20, true);
  const modelsOffset = view.getUint32(24, true);
  const modelsBytes = view.getUint32(28, true);
  const gridsOffset = view.getUint32(32, true);
  const gridsBytes = view.getUint32(36, true);
  const payloadOffset = view.getUint32(40, true);

  if (modelsBytes !== modelCount * GEO1_MODEL_DESC_BYTES) {
    readFail(`modelsBytes=${modelsBytes} (esperado ${modelCount * GEO1_MODEL_DESC_BYTES}).`);
  }
  if (gridsBytes !== gridCount * GEO1_GRID_DESC_BYTES) {
    readFail(`gridsBytes=${gridsBytes} (esperado ${gridCount * GEO1_GRID_DESC_BYTES}).`);
  }
  if (modelsOffset < GEO1_HEADER_BYTES || gridsOffset < GEO1_HEADER_BYTES || stringsOffset < GEO1_HEADER_BYTES) {
    readFail('uma das tabelas começa dentro do cabeçalho.');
  }
  if (payloadOffset % 8 !== 0) readFail(`payloadOffset=${payloadOffset} não é múltiplo de 8.`);
  readAssertRange(modelsOffset, modelsBytes, 'Tabela de modelos', byteLength);
  readAssertRange(gridsOffset, gridsBytes, 'Tabela de grades', byteLength);
  if (payloadOffset > byteLength) readFail(`payloadOffset=${payloadOffset} além do arquivo.`);

  const strings = readStringTable(view, stringsOffset, stringsBytes, byteLength);

  const readString = (index, field, optional) => {
    if (index === GEO1_STRING_ABSENT) {
      if (optional) return null;
      readFail(`${field}: índice sentinela em campo obrigatório.`);
    }
    if (index >= strings.length) readFail(`${field}: índice ${index} fora da tabela (${strings.length}).`);
    return strings[index];
  };

  const models = [];
  for (let index = 0; index < modelCount; index += 1) {
    const base = modelsOffset + index * GEO1_MODEL_DESC_BYTES;
    const id = readFixedAscii(view, base, 16);
    if (!id) readFail(`Modelo ${index}: id vazio.`);
    const licenseCode = view.getUint8(base + 30);
    const heightCode = view.getUint8(base + 31);
    const quantityCode = view.getUint8(base + 32);
    const kernelCode = view.getUint8(base + 33);
    models.push({
      id,
      title: readString(view.getUint16(base + 16, true), `Modelo ${id} title`, false),
      provider: readString(view.getUint16(base + 18, true), `Modelo ${id} provider`, false),
      licenseText: readString(view.getUint16(base + 20, true), `Modelo ${id} licenseText`, true),
      licenseUrl: readString(view.getUint16(base + 22, true), `Modelo ${id} licenseUrl`, true),
      version: readString(view.getUint16(base + 24, true), `Modelo ${id} version`, true),
      datum: readString(view.getUint16(base + 26, true), `Modelo ${id} datum`, true),
      region: readString(view.getUint16(base + 28, true), `Modelo ${id} region`, true),
      licenseId: LICENSE_NAMES[licenseCode] ?? `#${licenseCode}`,
      heightType: HEIGHT_TYPE_NAMES[heightCode] ?? `#${heightCode}`,
      quantity: QUANTITY_NAMES[quantityCode] ?? `#${quantityCode}`,
      kernel: KERNEL_NAMES[kernelCode] ?? `#${kernelCode}`,
      gridFirst: view.getUint16(base + 34, true),
      gridCount: view.getUint16(base + 36, true),
      modelDate: view.getUint32(base + 38, true),
      retrievedAt: view.getUint32(base + 42, true),
      bytes: view.getUint32(base + 46, true),
      grids: [],
    });
  }

  const grids = [];
  for (let index = 0; index < gridCount; index += 1) {
    const base = gridsOffset + index * GEO1_GRID_DESC_BYTES;
    const id = readFixedAscii(view, base, 8);
    if (!id) readFail(`Grade ${index}: id vazio.`);
    const modelIndex = view.getUint16(base + 8, true);
    const model = models[modelIndex];
    if (!model) readFail(`Grade ${id}: modelIndex ${modelIndex} fora da tabela.`);

    const quantityCode = view.getUint8(base + 10);
    const dtypeCode = view.getUint8(base + 11);
    const orientationCode = view.getUint8(base + 12);
    const maskKindCode = view.getUint8(base + 13);
    const dtype = DTYPE_NAMES[dtypeCode];
    if (!dtype) readFail(`Grade ${id}: dtype ${dtypeCode} desconhecido.`);
    const orientation = ORIENTATION_NAMES[orientationCode];
    if (!orientation) readFail(`Grade ${id}: orientation ${orientationCode} desconhecida.`);
    const maskKind = MASK_KIND_NAMES[maskKindCode];
    if (!maskKind) readFail(`Grade ${id}: maskKind ${maskKindCode} desconhecido.`);

    const width = view.getUint32(base + 14, true);
    const height = view.getUint32(base + 18, true);
    if (width === 0 || height === 0) readFail(`Grade ${id}: dimensões ${width} × ${height}.`);
    const nodes = width * height;
    const dtypeBytes = DTYPE_BYTES[dtype];
    const dataOffset = view.getUint32(base + 54, true);
    const dataBytes = view.getUint32(base + 58, true);
    if (dataBytes !== nodes * dtypeBytes) {
      readFail(`Grade ${id}: dataBytes=${dataBytes}, esperado ${nodes * dtypeBytes}.`);
    }
    if (dataOffset < GEO1_HEADER_BYTES) readFail(`Grade ${id}: dataOffset dentro do cabeçalho.`);
    readAssertRange(dataOffset, dataBytes, `Grade ${id} dados`, byteLength);

    const maskOffset = view.getUint32(base + 62, true);
    const maskBytes = Math.ceil(nodes / 8);
    if (maskKind === 'BITMAP') {
      if (maskOffset < GEO1_HEADER_BYTES) readFail(`Grade ${id}: maskOffset dentro do cabeçalho.`);
      readAssertRange(maskOffset, maskBytes, `Grade ${id} máscara`, byteLength);
    }
    const sigmaOffset = view.getUint32(base + 66, true);
    if (sigmaOffset !== 0) {
      if (sigmaOffset < GEO1_HEADER_BYTES) readFail(`Grade ${id}: sigmaOffset dentro do cabeçalho.`);
      readAssertRange(sigmaOffset, nodes, `Grade ${id} σ`, byteLength);
    }

    const grid = {
      id,
      modelId: model.id,
      modelIndex,
      quantity: QUANTITY_NAMES[quantityCode] ?? `#${quantityCode}`,
      dtype,
      orientation,
      maskKind,
      width,
      height,
      nodes,
      lat0: view.getFloat64(base + 22, true),
      lon0: view.getFloat64(base + 30, true),
      latStep: view.getFloat64(base + 38, true),
      lonStep: view.getFloat64(base + 46, true),
      dataOffset,
      dataBytes,
      maskOffset,
      sigmaOffset,
      scale: view.getFloat32(base + 70, true),
      offset: view.getFloat32(base + 74, true),
      rawValue(node) {
        if (!Number.isInteger(node) || node < 0 || node >= nodes) {
          readFail(`Grade ${id}: nó ${node} fora de [0, ${nodes}).`);
        }
        const offset = dataOffset + node * dtypeBytes;
        return dtype === 'FLOAT32' ? view.getFloat32(offset, true) : view.getInt16(offset, true);
      },
      rawValues() {
        if (dtype === 'FLOAT32') {
          const out = new Float32Array(nodes);
          for (let node = 0; node < nodes; node += 1) out[node] = view.getFloat32(dataOffset + node * 4, true);
          return out;
        }
        const out = new Int16Array(nodes);
        for (let node = 0; node < nodes; node += 1) out[node] = view.getInt16(dataOffset + node * 2, true);
        return out;
      },
      maskBytes() {
        if (maskKind === 'NONE') return new Uint8Array(0);
        return new Uint8Array(arrayBuffer.slice(maskOffset, maskOffset + maskBytes));
      },
      sigmaBytes() {
        if (sigmaOffset === 0) return new Uint8Array(0);
        return new Uint8Array(arrayBuffer.slice(sigmaOffset, sigmaOffset + nodes));
      },
      isValid(node) {
        if (maskKind === 'NONE') return true;
        const byte = view.getUint8(maskOffset + (node >> 3));
        return (byte & (1 << (node & 7))) !== 0;
      },
    };
    grids.push(grid);
    model.grids.push(grid);
  }

  let claimed = 0;
  for (let modelIndex = 0; modelIndex < models.length; modelIndex += 1) {
    const model = models[modelIndex];
    if (model.gridCount === 0) readFail(`Modelo ${model.id}: gridCount zero.`);
    if (model.gridFirst + model.gridCount > grids.length) {
      readFail(`Modelo ${model.id}: faixa de grades excede a tabela.`);
    }
    for (let index = model.gridFirst; index < model.gridFirst + model.gridCount; index += 1) {
      if (grids[index].modelIndex !== modelIndex) {
        readFail(`Grade ${grids[index].id}: modelIndex não casa com a faixa do modelo ${model.id}.`);
      }
      claimed += 1;
    }
  }
  if (claimed !== grids.length) readFail(`${grids.length - claimed} grade(s) órfã(s).`);

  const hasSigma = grids.some((grid) => grid.sigmaOffset !== 0);
  if (((flags & 0x2) !== 0) !== hasSigma) {
    readFail(`flags=${flags} incoerente com a presença de σ (${hasSigma}).`);
  }

  return {
    formatVersion,
    flags,
    modelCount,
    gridCount,
    strings,
    models,
    grids,
    payloadOffset,
    byteLength,
    header: {
      formatVersion,
      headerBytes,
      modelCount,
      gridCount,
      flags,
      stringsOffset,
      stringsBytes,
      modelsOffset,
      modelsBytes,
      gridsOffset,
      gridsBytes,
      payloadOffset,
    },
  };
}

/**
 * Escreve o manifesto JSON ao lado do `.bin` (o hash não mora no cabeçalho).
 *
 * @param {object} input
 * @param {string} input.path Caminho do JSON de manifesto.
 * @param {Buffer|ArrayBuffer|Uint8Array} input.buffer Binário GEO1.
 * @param {object} [input.meta] `sourceSha256`, `retrievedAt`, `buildParams`.
 * @returns {object} Manifesto gravado.
 */
export function writeManifest(input) {
  assertObject(input, 'writeManifest');
  const { path, buffer, meta = {} } = input;
  if (typeof path !== 'string' || path.length === 0) fail('writeManifest: path do manifesto obrigatório.');
  assertObject(meta, 'writeManifest meta');
  if (meta.sourceSha256 !== undefined && meta.sourceSha256 !== null && typeof meta.sourceSha256 !== 'string') {
    fail('writeManifest meta.sourceSha256: texto ou null esperado.');
  }

  const parsed = readGeo1(buffer);
  const bytes = toBuffer(buffer, 'writeManifest buffer');
  const manifest = {
    format: 'GEO1',
    formatVersion: parsed.formatVersion,
    bytes: bytes.byteLength,
    sha256: sha256Hex(bytes),
    models: parsed.models.map((model) => ({
      id: model.id,
      title: model.title,
      provider: model.provider,
      licenseId: model.licenseId,
      heightType: model.heightType,
      quantity: model.quantity,
      kernel: model.kernel,
      modelDate: model.modelDate,
      retrievedAt: model.retrievedAt,
      grids: model.grids.map((grid) => grid.id),
    })),
    grids: parsed.grids.map((grid) => ({
      id: grid.id,
      modelId: grid.modelId,
      width: grid.width,
      height: grid.height,
      dtype: grid.dtype,
      quantity: grid.quantity,
      maskKind: grid.maskKind,
      sigma: grid.sigmaOffset !== 0,
    })),
    sourceSha256: meta.sourceSha256 ?? null,
    retrievedAt: meta.retrievedAt ?? parsed.models[0]?.retrievedAt ?? null,
    buildParams: meta.buildParams ?? null,
  };

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
