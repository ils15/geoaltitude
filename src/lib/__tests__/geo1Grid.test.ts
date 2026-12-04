import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  Geo1Error,
  parseGeo1Grid,
  type Geo1Dtype,
  type Geo1ErrorReason,
  type Geo1GridModel,
  type Geo1HeightType,
  type Geo1Kernel,
  type Geo1LicenseId,
  type Geo1Orientation,
  type Geo1Quantity,
  type Geo1Sample,
} from '../geo1Grid';
import { parseHgeohnorGrid, type HgeohnorGridDescriptor, type HgeohnorGridModel } from '../hgeohnor2025Grid';

const HG25_BIN_PATH = 'public/geoid/hgeohnor2025-v1.bin';

const HEADER_BYTES = 48;
const MODEL_DESC_BYTES = 128;
const GRID_DESC_BYTES = 96;
const MODELS_OFFSET = HEADER_BYTES;
const GRIDS_OFFSET = MODELS_OFFSET + MODEL_DESC_BYTES;
const STRINGS_OFFSET = GRIDS_OFFSET + GRID_DESC_BYTES;
const MODEL_ID = 'modelo-teste';

const LICENSE_CODE: Readonly<Record<Geo1LicenseId, number>> = {
  PUBLIC_DOMAIN: 0,
  CC0: 1,
  CC_BY_4_0: 2,
  OGL_CANADA: 3,
  LICENCE_OUVERTE: 4,
  CUSTOM: 5,
};
const HEIGHT_CODE: Readonly<Record<Geo1HeightType, number>> = { NORMAL: 0, ORTHO: 1, LOCAL_DATUM: 2 };
const QUANTITY_CODE: Readonly<Record<Geo1Quantity, number>> = { ZETA: 0, N: 1, SEP: 2 };
const KERNEL_CODE: Readonly<Record<Geo1Kernel, number>> = { SPLINE_GLOBAL: 0, BICUBIC_LOCAL: 1, BILINEAR: 2 };
const DTYPE_CODE: Readonly<Record<Geo1Dtype, number>> = { FLOAT32: 0, INT16: 1 };
const ORIENTATION_CODE: Readonly<Record<Geo1Orientation, number>> = { ROW0_SOUTH: 0, ROW0_NORTH: 1 };

interface ModelOptions {
  readonly id?: string;
  readonly title?: string;
  readonly provider?: string;
  readonly licenseText?: string;
  readonly licenseUrl?: string;
  readonly version?: string;
  readonly datum?: string;
  readonly region?: string;
  readonly licenseId?: Geo1LicenseId;
  readonly heightType?: Geo1HeightType;
  readonly quantity?: Geo1Quantity;
  readonly kernel?: Geo1Kernel;
  readonly modelDate?: number;
  readonly retrievedAt?: number;
}

interface BuildOptions extends ModelOptions {
  readonly width: number;
  readonly height: number;
  /** Latitude do nó (0,0) no sistema do arquivo (norte quando orientation 1). */
  readonly lat0: number;
  /** Longitude do nó (0,0) no sistema do arquivo (0..360 quando orientation 1). */
  readonly lon0: number;
  readonly latStep: number;
  readonly lonStep: number;
  readonly dtype?: Geo1Dtype;
  readonly orientation?: Geo1Orientation;
  readonly scale?: number;
  readonly offset?: number;
  /** Valor no sistema de índices do armazenamento (row 0 = primeira linha do arquivo). */
  readonly value: (col: number, row: number) => number;
  readonly mask?: (col: number, row: number) => boolean;
  readonly sigma?: (col: number, row: number) => number;
}

function writeAscii(buffer: ArrayBuffer, offset: number, text: string, length: number): void {
  const bytes = new Uint8Array(buffer, offset, length);
  for (let index = 0; index < length; index += 1) {
    bytes[index] = index < text.length ? text.charCodeAt(index) : 0;
  }
}

function align4(value: number): number {
  return Math.ceil(value / 4) * 4;
}

/** Gera um GEO1 mínimo com um modelo e uma grade. */
function buildGeo1(options: BuildOptions): ArrayBuffer {
  const model = {
    id: options.id ?? MODEL_ID,
    title: options.title ?? 'Modelo de Teste',
    provider: options.provider ?? 'Provedor de Teste',
    licenseText: options.licenseText ?? 'Licença de Teste',
    licenseUrl: options.licenseUrl ?? 'https://example.org/licenca',
    version: options.version ?? 'v1',
    datum: options.datum ?? 'Datum de Teste',
    region: options.region ?? 'Região de Teste',
    licenseId: options.licenseId ?? 'CC_BY_4_0',
    heightType: options.heightType ?? 'NORMAL',
    quantity: options.quantity ?? 'ZETA',
    kernel: options.kernel ?? 'SPLINE_GLOBAL',
    modelDate: options.modelDate ?? 20240102,
    retrievedAt: options.retrievedAt ?? 20240103,
  };
  const dtype = options.dtype ?? 'FLOAT32';
  const orientation = options.orientation ?? 'ROW0_SOUTH';
  const scale = options.scale ?? 1;
  const offset = options.offset ?? 0;
  const { width, height, latStep, lonStep, value, mask, sigma } = options;
  const nodes = width * height;
  const dtypeBytes = dtype === 'FLOAT32' ? 4 : 2;

  const strings = [
    model.title,
    model.provider,
    model.licenseText,
    model.licenseUrl,
    model.version,
    model.datum,
    model.region,
  ];
  const encoder = new TextEncoder();
  const encoded = strings.map((text) => encoder.encode(text));
  let stringCursor = 4 + encoded.length * 8;
  const stringEntries = encoded.map((bytes) => {
    const entry = { offset: stringCursor, length: bytes.length };
    stringCursor += bytes.length;
    return entry;
  });
  const stringsBytes = stringCursor;

  const dataOffset = align4(STRINGS_OFFSET + stringsBytes);
  const dataBytes = nodes * dtypeBytes;
  let cursor = dataOffset + dataBytes;
  let maskOffset = 0;
  if (mask) {
    maskOffset = cursor;
    cursor += Math.ceil(nodes / 8);
  }
  let sigmaOffset = 0;
  if (sigma) {
    sigmaOffset = cursor;
    cursor += nodes;
  }
  const total = cursor;

  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  writeAscii(buffer, 0, 'GEO1', 4);
  view.setUint16(4, 1, true);
  view.setUint16(6, HEADER_BYTES, true);
  view.setUint16(8, 1, true);
  view.setUint16(10, 1, true);
  view.setUint16(12, (mask ? 0x1 : 0) | (sigma ? 0x2 : 0), true);
  view.setUint16(14, 0, true);
  view.setUint32(16, STRINGS_OFFSET, true);
  view.setUint32(20, stringsBytes, true);
  view.setUint32(24, MODELS_OFFSET, true);
  view.setUint32(28, MODEL_DESC_BYTES, true);
  view.setUint32(32, GRIDS_OFFSET, true);
  view.setUint32(36, GRID_DESC_BYTES, true);
  view.setUint32(40, dataOffset, true);
  view.setUint32(44, 0, true);

  // String table
  view.setUint32(STRINGS_OFFSET, encoded.length, true);
  stringEntries.forEach((entry, index) => {
    view.setUint32(STRINGS_OFFSET + 4 + index * 8, entry.offset, true);
    view.setUint32(STRINGS_OFFSET + 4 + index * 8 + 4, entry.length, true);
    bytes.set(encoded[index], STRINGS_OFFSET + entry.offset);
  });

  // Model descriptor
  writeAscii(buffer, MODELS_OFFSET, model.id, 16);
  for (let index = 0; index < strings.length; index += 1) {
    view.setUint16(MODELS_OFFSET + 16 + index * 2, index, true);
  }
  view.setUint8(MODELS_OFFSET + 30, LICENSE_CODE[model.licenseId]);
  view.setUint8(MODELS_OFFSET + 31, HEIGHT_CODE[model.heightType]);
  view.setUint8(MODELS_OFFSET + 32, QUANTITY_CODE[model.quantity]);
  view.setUint8(MODELS_OFFSET + 33, KERNEL_CODE[model.kernel]);
  view.setUint16(MODELS_OFFSET + 34, 0, true);
  view.setUint16(MODELS_OFFSET + 36, 1, true);
  view.setUint32(MODELS_OFFSET + 38, model.modelDate, true);
  view.setUint32(MODELS_OFFSET + 42, model.retrievedAt, true);
  view.setUint32(MODELS_OFFSET + 46, total, true);

  // Grid descriptor
  writeAscii(buffer, GRIDS_OFFSET, 'GRID1', 8);
  view.setUint16(GRIDS_OFFSET + 8, 0, true);
  view.setUint8(GRIDS_OFFSET + 10, QUANTITY_CODE[model.quantity]);
  view.setUint8(GRIDS_OFFSET + 11, DTYPE_CODE[dtype]);
  view.setUint8(GRIDS_OFFSET + 12, ORIENTATION_CODE[orientation]);
  view.setUint8(GRIDS_OFFSET + 13, mask ? 1 : 0);
  view.setUint32(GRIDS_OFFSET + 14, width, true);
  view.setUint32(GRIDS_OFFSET + 18, height, true);
  view.setFloat64(GRIDS_OFFSET + 22, options.lat0, true);
  view.setFloat64(GRIDS_OFFSET + 30, options.lon0, true);
  view.setFloat64(GRIDS_OFFSET + 38, latStep, true);
  view.setFloat64(GRIDS_OFFSET + 46, lonStep, true);
  view.setUint32(GRIDS_OFFSET + 54, dataOffset, true);
  view.setUint32(GRIDS_OFFSET + 58, dataBytes, true);
  view.setUint32(GRIDS_OFFSET + 62, maskOffset, true);
  view.setUint32(GRIDS_OFFSET + 66, sigmaOffset, true);
  view.setFloat32(GRIDS_OFFSET + 70, scale, true);
  view.setFloat32(GRIDS_OFFSET + 74, offset, true);

  // Payload
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const index = row * width + col;
      const raw = value(col, row);
      if (dtype === 'FLOAT32') {
        view.setFloat32(dataOffset + index * 4, raw, true);
      } else {
        view.setInt16(dataOffset + index * 2, Math.round(raw), true);
      }
      if (mask && mask(col, row)) {
        bytes[maskOffset + (index >> 3)] |= 1 << (index & 7);
      }
      if (sigma) view.setUint8(sigmaOffset + index, sigma(col, row));
    }
  }

  return buffer;
}

function expectGeo1Error(action: () => unknown, reason: Geo1ErrorReason): void {
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(Geo1Error);
  if (caught instanceof Geo1Error) expect(caught.reason).toBe(reason);
}

function sampleOrFail(instance: Geo1GridModel, modelId: string, lat: number, lon: number): Geo1Sample {
  const sample = instance.sample(modelId, lat, lon);
  if (!sample) throw new Error(`Sem cobertura para (${lat}, ${lon}) no modelo ${modelId}.`);
  return sample;
}

function gridOrFail(instance: HgeohnorGridModel, id: string): HgeohnorGridDescriptor {
  const grid = instance.grids.find((candidate) => candidate.id === id);
  if (!grid) throw new Error(`Grade ${id} ausente no binário HG25.`);
  return grid;
}

const VALID = buildGeo1({
  width: 3,
  height: 3,
  lat0: -10,
  lon0: -50,
  latStep: 1,
  lonStep: 1,
  value: (col, row) => 100 + col * 10 + row,
});

describe('GEO1 — leitura e amostragem', () => {
  it('lê 1 modelo e 1 grade 3×3 float32; nó do meio exato e fora do retângulo null', () => {
    const instance = parseGeo1Grid(VALID);

    expect(instance.modelCount).toBe(1);
    expect(instance.gridCount).toBe(1);
    expect(instance.models).toHaveLength(1);
    expect(instance.grids).toHaveLength(1);
    expect(instance.models[0].id).toBe(MODEL_ID);
    expect(instance.grids[0].width).toBe(3);
    expect(instance.grids[0].nodes).toBe(9);

    const center = sampleOrFail(instance, MODEL_ID, -9, -49);
    expect(center.value).toBe(111);
    expect(center.quantity).toBe('ZETA');
    expect(center.heightType).toBe('NORMAL');
    expect(center.gridId).toBe('GRID1');
    expect(instance.coverage(MODEL_ID, -9, -49)).toBe(true);

    expect(instance.sample(MODEL_ID, -5, -49)).toBeNull();
    expect(instance.coverage(MODEL_ID, -5, -49)).toBe(false);
    expect(instance.sample(MODEL_ID, -9, -40)).toBeNull();
    expect(instance.sample('modelo-inexistente', -9, -49)).toBeNull();
  });

  it('int16 em centímetros com scale/offset converte para metros', () => {
    const instance = parseGeo1Grid(
      buildGeo1({
        width: 3,
        height: 3,
        lat0: 0,
        lon0: 0,
        latStep: 0.5,
        lonStep: 0.5,
        dtype: 'INT16',
        kernel: 'BILINEAR',
        scale: 0.01,
        offset: 0,
        value: () => 1234,
      })
    );

    const sample = sampleOrFail(instance, MODEL_ID, 0.5, 0.5);
    // `scale` é float32 no arquivo: 0,01 não é exato em binário, então a
    // conversão de 1234 cm tem ruído de ~3e-7 m (muito abaixo do milímetro).
    expect(sample.value).toBeCloseTo(12.34, 4);
    expect(instance.grids[0].dtype).toBe('INT16');
  });

  it('máscara: nó com bit 0 devolve null e coverage é coerente', () => {
    const instance = parseGeo1Grid(
      buildGeo1({
        width: 3,
        height: 3,
        lat0: -10,
        lon0: -50,
        latStep: 1,
        lonStep: 1,
        value: (col, row) => 100 + col * 10 + row,
        mask: (col, row) => !(col === 1 && row === 1),
      })
    );

    expect(instance.sample(MODEL_ID, -9, -49)).toBeNull();
    expect(instance.coverage(MODEL_ID, -9, -49)).toBe(false);

    const valid = sampleOrFail(instance, MODEL_ID, -10, -50);
    expect(valid.value).toBe(100);
    expect(instance.coverage(MODEL_ID, -10, -50)).toBe(true);
  });
});

describe('GEO1 — normalização de orientação', () => {
  const width = 5;
  const height = 4;
  const latStep = 0.5;
  const lonStep = 0.5;
  const physical = (col: number, canonicalRow: number) =>
    10 + 0.3 * col - 0.2 * canonicalRow + 0.05 * col * canonicalRow;

  const south = parseGeo1Grid(
    buildGeo1({
      width,
      height,
      lat0: 0,
      lon0: -10,
      latStep,
      lonStep,
      value: physical,
    })
  );

  const north = parseGeo1Grid(
    buildGeo1({
      width,
      height,
      lat0: 0 + (height - 1) * latStep,
      lon0: 350,
      latStep,
      lonStep,
      orientation: 'ROW0_NORTH',
      value: (col, sourceRow) => physical(col, height - 1 - sourceRow),
    })
  );

  it('orientation 1 (lon 0..360, row0 norte) reproduz orientation 0', () => {
    const points = [
      { lat: 0, lon: -10 },
      { lat: 0.75, lon: -9 },
      { lat: 1.25, lon: -8.25 },
      { lat: 1.5, lon: -8 },
    ];

    for (const point of points) {
      const a = sampleOrFail(south, MODEL_ID, point.lat, point.lon);
      const b = sampleOrFail(north, MODEL_ID, point.lat, point.lon);
      expect(b.value).toBe(a.value);
    }

    // A mesma longitude física expressa em 0..360 também precisa casar.
    const wrapped = sampleOrFail(north, MODEL_ID, 0.75, 351);
    const canonical = sampleOrFail(south, MODEL_ID, 0.75, -9);
    expect(wrapped.value).toBe(canonical.value);
  });

  it('orientation 0 que cruza o antimeridiano enrola a longitude sem espelhar', () => {
    // Grade 179°E → 182°E (= 178°W) com valor crescente por coluna.
    // Sem o enrolamento, 179,9°W ficaria fora do retângulo ou no lado errado.
    const model = parseGeo1Grid(
      buildGeo1({
        width: 4,
        height: 2,
        lat0: 0,
        lon0: 179,
        latStep: 1,
        lonStep: 1,
        value: (col) => 10 + col,
      })
    );

    expect(sampleOrFail(model, MODEL_ID, 0.5, 180.5).value).toBeCloseTo(11.5, 12);
    // 180,5°E e 179,5°W são a mesma longitude física: mesmo valor.
    expect(sampleOrFail(model, MODEL_ID, 0.5, -179.5).value).toBeCloseTo(11.5, 12);
    // O espelho (179,5°E) tem outro valor; se -179,5 devolvesse 10,5 haveria espelhamento.
    expect(sampleOrFail(model, MODEL_ID, 0.5, 179.5).value).toBeCloseTo(10.5, 12);
    // 180° e -180° são a mesma coluna, não duas colunas duplicadas.
    expect(sampleOrFail(model, MODEL_ID, 0.5, 180).value).toBeCloseTo(11, 12);
    expect(sampleOrFail(model, MODEL_ID, 0.5, -180).value).toBeCloseTo(11, 12);
    expect(model.coverage(MODEL_ID, 0.5, -179.5)).toBe(true);
    expect(model.coverage(MODEL_ID, 0.5, -177.5)).toBe(false);
  });

  it('orientation 0 preserva lon0 cru (Object.is), sem normalizar o último bit', () => {
    // -74.958333 não é múltiplo de 2⁻⁴³: `normalizeLongitude` o deslocaria para
    // -74.95833299999998 e mudaria o último bit da spline.
    const lon0 = -74.958333;
    const model = parseGeo1Grid(
      buildGeo1({ width: 2, height: 2, lat0: -10, lon0, latStep: 0.5, lonStep: 0.5, value: () => 0 })
    );

    expect(Object.is(model.grids[0].lon0, lon0), `lon0=${model.grids[0].lon0}`).toBe(true);
    expect(Object.is(model.grids[0].lon0, -74.95833299999998)).toBe(false);
  });

  it('orientation 1 normaliza lon0 (0..360) para [-180, 180)', () => {
    const lon0Raw = 285.041667;
    const expected = (((lon0Raw % 360) + 540) % 360) - 180;
    const model = parseGeo1Grid(
      buildGeo1({
        width: 2,
        height: 2,
        lat0: 2,
        lon0: lon0Raw,
        latStep: 0.5,
        lonStep: 0.5,
        orientation: 'ROW0_NORTH',
        value: () => 0,
      })
    );

    expect(model.grids[0].lon0).toBe(expected);
    expect(model.grids[0].lon0).toBeGreaterThanOrEqual(-180);
    expect(model.grids[0].lon0).toBeLessThan(180);
    expect(Object.is(model.grids[0].lon0, lon0Raw)).toBe(false);
  });
});

describe('GEO1 — validação estrita', () => {
  it('cabeçalho truncado', () => {
    expectGeo1Error(() => parseGeo1Grid(VALID.slice(0, 20)), 'truncated');
    expectGeo1Error(() => parseGeo1Grid(new ArrayBuffer(2)), 'truncated');
  });

  it('magic e versão', () => {
    const badMagic = VALID.slice(0);
    new Uint8Array(badMagic)[0] = 0x58; // 'X'
    expectGeo1Error(() => parseGeo1Grid(badMagic), 'magic');

    const badVersion = VALID.slice(0);
    new DataView(badVersion).setUint16(4, 2, true);
    expectGeo1Error(() => parseGeo1Grid(badVersion), 'version');
  });

  it('offset de tabela fora do buffer', () => {
    const corrupted = VALID.slice(0);
    new DataView(corrupted).setUint32(24, 0xfffffff0, true);
    expectGeo1Error(() => parseGeo1Grid(corrupted), 'offset');
  });

  it('dtype desconhecido', () => {
    const corrupted = VALID.slice(0);
    new DataView(corrupted).setUint8(GRIDS_OFFSET + 11, 7);
    expectGeo1Error(() => parseGeo1Grid(corrupted), 'dtype');
  });

  it('w*h incompatível com dataBytes', () => {
    const corrupted = VALID.slice(0);
    new DataView(corrupted).setUint32(GRIDS_OFFSET + 14, 4, true);
    expectGeo1Error(() => parseGeo1Grid(corrupted), 'payload');
  });

  it('lon0 fora do domínio da orientação', () => {
    for (const lon0 of [180, -181, 360]) {
      const corrupted = VALID.slice(0);
      new DataView(corrupted).setFloat64(GRIDS_OFFSET + 30, lon0, true);
      expectGeo1Error(() => parseGeo1Grid(corrupted), 'grid');
    }

    for (const lon0 of [-1, 360, 400]) {
      const corrupted = VALID.slice(0);
      new DataView(corrupted).setUint8(GRIDS_OFFSET + 12, 1); // ROW0_NORTH
      new DataView(corrupted).setFloat64(GRIDS_OFFSET + 30, lon0, true);
      expectGeo1Error(() => parseGeo1Grid(corrupted), 'grid');
    }
  });

  it('orientation desconhecida e string table com índice inválido', () => {
    const badOrientation = VALID.slice(0);
    new DataView(badOrientation).setUint8(GRIDS_OFFSET + 12, 9);
    expectGeo1Error(() => parseGeo1Grid(badOrientation), 'orientation');

    const badString = VALID.slice(0);
    new DataView(badString).setUint16(MODELS_OFFSET + 18, 99, true);
    expectGeo1Error(() => parseGeo1Grid(badString), 'string');
  });
});

describe('GEO1 — string table e atribuição', () => {
  it('attribution devolve provider/licença/versão/data exatos', () => {
    const instance = parseGeo1Grid(
      buildGeo1({
        width: 3,
        height: 3,
        lat0: 0,
        lon0: 0,
        latStep: 1,
        lonStep: 1,
        value: () => 1,
        provider: 'Instituto de Teste',
        licenseId: 'CC_BY_4_0',
        licenseText: 'Creative Commons Attribution 4.0',
        licenseUrl: 'https://example.org/cc-by-4.0',
        version: 'v9',
        modelDate: 20240102,
      })
    );

    expect(instance.attribution(MODEL_ID)).toEqual({
      modelId: MODEL_ID,
      provider: 'Instituto de Teste',
      licenseId: 'CC_BY_4_0',
      licenseText: 'Creative Commons Attribution 4.0',
      licenseUrl: 'https://example.org/cc-by-4.0',
      version: 'v9',
      modelDate: 20240102,
    });
    expect(instance.attribution('nao-existe')).toBeNull();
  });
});

describe('GEO1 — compatibilidade HG25', () => {
  const diskBuffer = readFileSync(HG25_BIN_PATH);
  const binBuffer = diskBuffer.buffer.slice(diskBuffer.byteOffset, diskBuffer.byteOffset + diskBuffer.byteLength);
  const legacy = parseHgeohnorGrid(binBuffer);
  const converted = parseGeo1Grid(binBuffer);

  function atNode(grid: HgeohnorGridDescriptor, row: number, col: number) {
    return { lat: grid.lat0 + row * grid.latStep, lon: grid.lon0 + col * grid.lonStep };
  }

  it('converte para ibge-hgeohnor2025 com as duas grades', () => {
    expect(converted.modelCount).toBe(1);
    expect(converted.gridCount).toBe(2);
    expect(converted.models[0].id).toBe('ibge-hgeohnor2025');
    expect(converted.models[0].heightType).toBe('NORMAL');
    expect(converted.models[0].quantity).toBe('ZETA');
    expect(converted.models[0].kernel).toBe('SPLINE_GLOBAL');
    expect(converted.attribution('ibge-hgeohnor2025')?.version).toBe('2025-v1');
    expect(converted.attribution('ibge-hgeohnor2025')?.modelDate).toBe(20261130);
  });

  it('sample bate bit a bit com parseHgeohnorGrid em 20 pontos (nós e interpolação)', () => {
    const imbi = gridOrFail(legacy, 'IMBI');
    const sant = gridOrFail(legacy, 'SANT');
    const points = [
      atNode(imbi, 100, 200),
      atNode(imbi, 100.5, 200.5),
      atNode(imbi, 80, 150),
      atNode(imbi, 80.25, 150.75),
      atNode(imbi, 300, 300),
      atNode(imbi, 300.5, 300.5),
      atNode(imbi, 450, 480),
      atNode(imbi, 10, 10),
      atNode(sant, 40, 40),
      atNode(sant, 40.5, 40.5),
      atNode(sant, 10, 80),
      atNode(sant, 80.25, 10.5),
      { lat: -23.5505, lon: -46.6333 },
      { lat: 0.0349, lon: -51.0694 },
      { lat: -1.4558, lon: -48.4902 },
      { lat: -3.8576, lon: -32.4297 },
      { lat: -45, lon: -50 },
      { lat: 5, lon: -60 },
      { lat: -10, lon: -40 },
      { lat: -20, lon: -45 },
    ];

    expect(points).toHaveLength(20);
    let covered = 0;

    for (const point of points) {
      const expected = legacy.sample(point.lat, point.lon);
      const actual = converted.sample('ibge-hgeohnor2025', point.lat, point.lon);

      if (!expected) {
        expect(actual, `esperado null em (${point.lat}, ${point.lon})`).toBeNull();
        continue;
      }

      covered += 1;
      expect(actual).not.toBeNull();
      if (!actual) continue;
      expect(actual.value).toBe(expected.zeta);
      expect(actual.sigma).toBe(expected.sigma);
      expect(actual.modelo).toBe(expected.modelo);
    }

    expect(covered).toBeGreaterThan(10);
  });
});

describe('GEO1 — kernels', () => {
  const plane = (col: number, row: number) => 2 + 0.5 * col - 0.25 * row;

  it('BILINEAR reproduz um plano inclinado exatamente', () => {
    const instance = parseGeo1Grid(
      buildGeo1({
        width: 4,
        height: 4,
        lat0: 0,
        lon0: 0,
        latStep: 1,
        lonStep: 1,
        kernel: 'BILINEAR',
        value: plane,
      })
    );

    const sample = sampleOrFail(instance, MODEL_ID, 1.25, 2.5);
    expect(sample.value).toBeCloseTo(2 + 0.5 * 2.5 - 0.25 * 1.25, 12);
  });

  it('BICUBIC_LOCAL e SPLINE_GLOBAL são contínuos em 1e-4° (interior, < 1 mm)', () => {
    const curved = (col: number, row: number) => 2 + 0.5 * col - 0.25 * row + 0.1 * Math.sin(col) * Math.cos(row);

    for (const kernel of ['BICUBIC_LOCAL', 'SPLINE_GLOBAL'] as const) {
      const instance = parseGeo1Grid(
        buildGeo1({
          width: 8,
          height: 8,
          lat0: -20,
          lon0: -50,
          latStep: 1,
          lonStep: 1,
          kernel,
          value: curved,
        })
      );

      const a = sampleOrFail(instance, MODEL_ID, -17.3, -47.2);
      const b = sampleOrFail(instance, MODEL_ID, -17.3 + 1e-4, -47.2 + 1e-4);
      expect(Math.abs(a.value - b.value), `descontinuidade no kernel ${kernel}`).toBeLessThan(1e-3);
    }
  });
});
