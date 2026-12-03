import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseGeo1Grid,
  type Geo1Dtype,
  type Geo1GridModel,
  type Geo1HeightType,
  type Geo1Kernel,
  type Geo1LicenseId,
  type Geo1Orientation,
  type Geo1Quantity,
  type Geo1Sample,
} from '../geo1Grid';
import { parseHgeohnorGrid, type HgeohnorGridDescriptor } from '../hgeohnor2025Grid';
import type { HgeohnorRingPoint } from '../hgeohnorPolygon';

/**
 * Round-trip do writer GEO1 (`scripts/geoid/format.mjs`) contra o leitor do
 * app. O writer é ESM puro e roda no Node sem transpilação; o import dinâmico
 * mantém o teste alinhado ao artefato que os scripts de build usam.
 */
const format = (await import('../../../scripts/geoid/format.mjs')) as unknown as Geo1FormatModule;

const HG25_BIN_PATH = 'public/geoid/hgeohnor2025-v1.bin';
const BR_MODEL_ID = 'hgeohnor2025';

interface WriterGridInput {
  readonly id: string;
  readonly model: string;
  readonly quantity?: Geo1Quantity;
  readonly dtype: Geo1Dtype;
  readonly orientation?: Geo1Orientation;
  readonly width: number;
  readonly height: number;
  readonly lat0: number;
  readonly lon0: number;
  readonly latStep: number;
  readonly lonStep: number;
  readonly values: ArrayLike<number>;
  readonly mask?: Uint8Array | null;
  readonly sigma?: Uint8Array | null;
  readonly scale?: number;
  readonly offset?: number;
  readonly dataBytes?: number;
}

interface WriterModelInput {
  readonly id: string;
  readonly title: string;
  readonly provider: string;
  readonly licenseId: Geo1LicenseId;
  readonly licenseText?: string | null;
  readonly licenseUrl?: string | null;
  readonly version?: string | null;
  readonly datum?: string | null;
  readonly region?: string | null;
  readonly heightType: Geo1HeightType;
  readonly quantity: Geo1Quantity;
  readonly kernel: Geo1Kernel;
  readonly modelDate: number;
  readonly retrievedAt: number;
  readonly grids: readonly string[];
}

interface WriterInput {
  readonly models: readonly WriterModelInput[];
  readonly grids: readonly WriterGridInput[];
  readonly strings?: readonly string[];
  readonly flags?: number;
  readonly modelCount?: number;
  readonly gridCount?: number;
}

interface ReadGeo1Result {
  readonly strings: readonly string[];
  readonly models: ReadonlyArray<{
    readonly id: string;
    readonly grids: ReadonlyArray<{ readonly id: string }>;
  }>;
}

interface ManifestResult {
  readonly bytes: number;
  readonly sha256: string;
  readonly models: ReadonlyArray<{ readonly id: string; readonly grids: readonly string[] }>;
  readonly grids: ReadonlyArray<{ readonly id: string; readonly modelId: string }>;
  readonly sourceSha256: string | null;
  readonly retrievedAt: unknown;
  readonly buildParams: unknown;
}

interface Geo1FormatModule {
  buildGeo1(input: WriterInput): Buffer;
  readGeo1(input: ArrayBuffer | Uint8Array): ReadGeo1Result;
  sha256Hex(input: ArrayBuffer | Uint8Array): string;
  writeManifest(input: {
    path: string;
    buffer: Buffer;
    meta?: { sourceSha256?: string | null; retrievedAt?: unknown; buildParams?: unknown };
  }): ManifestResult;
  encodeInt16Cm(values: ArrayLike<number>, options?: { scale?: number; offset?: number }): Int16Array;
  packMaskBits(bits: ArrayLike<boolean | number>): Uint8Array;
}

interface Fixture {
  readonly input: WriterInput;
  readonly expected: {
    readonly alphaValues: readonly number[];
    readonly alphaMask: Uint8Array;
    readonly alphaMaskBits: readonly boolean[];
    readonly alphaSigma: Uint8Array;
    readonly betaRaw: Int16Array;
    readonly betaPhysical: readonly number[];
  };
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

function must<T>(value: T | undefined, message: string): T {
  if (value === undefined) throw new Error(message);
  return value;
}

function makeFixture(): Fixture {
  const alphaValues = Array.from({ length: 20 }, (_, index) => Math.fround(-2.5 + index * 0.125));
  const alphaMaskBits = Array.from({ length: 20 }, (_, index) => index % 5 !== 3);
  const alphaMask = format.packMaskBits(alphaMaskBits);
  const alphaSigma = Uint8Array.from({ length: 20 }, (_, index) => (index * 7) % 41);
  const betaPhysical = Array.from({ length: 12 }, (_, index) => (index - 4) * 1.37 + 0.11);
  const betaRaw = format.encodeInt16Cm(betaPhysical, { scale: 0.01 });

  const input: WriterInput = {
    models: [
      {
        id: 'alpha',
        title: 'Modelo Alpha',
        provider: 'Provedor Alpha',
        licenseId: 'CC_BY_4_0',
        licenseText: 'CC BY 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
        version: 'v1',
        datum: 'WGS84',
        region: 'Região de Teste ✓',
        heightType: 'NORMAL',
        quantity: 'ZETA',
        kernel: 'BILINEAR',
        modelDate: 20260101,
        retrievedAt: 20260102,
        grids: ['ALPHA'],
      },
      {
        id: 'beta',
        title: 'Modelo Beta',
        provider: 'Provedor Beta',
        licenseId: 'PUBLIC_DOMAIN',
        licenseText: null,
        licenseUrl: null,
        version: null,
        datum: null,
        region: null,
        heightType: 'ORTHO',
        quantity: 'N',
        kernel: 'BILINEAR',
        modelDate: 20260202,
        retrievedAt: 20260203,
        grids: ['BETA'],
      },
    ],
    grids: [
      {
        id: 'ALPHA',
        model: 'alpha',
        quantity: 'ZETA',
        dtype: 'FLOAT32',
        orientation: 'ROW0_SOUTH',
        width: 5,
        height: 4,
        lat0: -10,
        lon0: -50,
        latStep: 0.5,
        lonStep: 0.5,
        values: alphaValues,
        mask: alphaMask,
        sigma: alphaSigma,
      },
      {
        id: 'BETA',
        model: 'beta',
        quantity: 'N',
        dtype: 'INT16',
        orientation: 'ROW0_NORTH',
        width: 4,
        height: 3,
        lat0: 5.25,
        lon0: 300,
        latStep: 0.25,
        lonStep: 0.25,
        values: betaRaw,
        scale: 0.01,
      },
    ],
    strings: ['fonte=fixture-roundtrip'],
  };

  return { input, expected: { alphaValues, alphaMask, alphaMaskBits, alphaSigma, betaRaw, betaPhysical } };
}

function sampleAt(model: Geo1GridModel, modelId: string, lat: number, lon: number): Geo1Sample {
  const sample = model.sample(modelId, lat, lon);
  if (!sample) throw new Error(`sem amostra para ${modelId} em lat=${lat} lon=${lon}`);
  return sample;
}

function modelById(model: Geo1GridModel, id: string) {
  return must(
    model.models.find((candidate) => candidate.id === id),
    `modelo ${id} ausente`
  );
}

describe('GEO1 writer round-trip', () => {
  it('preserva valores f32 (σ/máscara) e int16 cm (orientation 1) bit a bit', () => {
    const { input, expected } = makeFixture();
    const arrayBuffer = toArrayBuffer(format.buildGeo1(input));
    const model = parseGeo1Grid(arrayBuffer);

    expect(model.modelCount).toBe(2);
    expect(model.gridCount).toBe(2);

    const alphaModel = modelById(model, 'alpha');
    expect(alphaModel.title).toBe('Modelo Alpha');
    expect(alphaModel.provider).toBe('Provedor Alpha');
    expect(alphaModel.licenseId).toBe('CC_BY_4_0');
    expect(alphaModel.licenseText).toBe('CC BY 4.0');
    expect(alphaModel.licenseUrl).toBe('https://creativecommons.org/licenses/by/4.0/');
    expect(alphaModel.version).toBe('v1');
    expect(alphaModel.datum).toBe('WGS84');
    expect(alphaModel.region).toBe('Região de Teste ✓');
    expect(alphaModel.heightType).toBe('NORMAL');
    expect(alphaModel.quantity).toBe('ZETA');
    expect(alphaModel.kernel).toBe('BILINEAR');
    expect(alphaModel.modelDate).toBe(20260101);
    expect(alphaModel.retrievedAt).toBe(20260102);

    const alphaGrid = must(alphaModel.grids[0], 'grade ALPHA ausente');
    expect(alphaGrid.id).toBe('ALPHA');
    expect(alphaGrid.dtype).toBe('FLOAT32');
    expect(alphaGrid.orientation).toBe('ROW0_SOUTH');
    expect(alphaGrid.maskKind).toBe('BITMAP');
    expect(alphaGrid.width).toBe(5);
    expect(alphaGrid.height).toBe(4);
    expect(alphaGrid.scale).toBe(1);
    expect(alphaGrid.offset).toBe(0);
    expect(alphaGrid.sigmaOffset).not.toBe(0);

    const view = new DataView(arrayBuffer);
    for (let index = 0; index < expected.alphaValues.length; index += 1) {
      expect(view.getFloat32(alphaGrid.dataOffset + index * 4, true)).toBe(expected.alphaValues[index]);
      expect(view.getUint8(alphaGrid.maskOffset + (index >> 3)) & (1 << (index & 7))).toBe(
        expected.alphaMaskBits[index] ? 1 << (index & 7) : 0
      );
      expect(view.getUint8(alphaGrid.sigmaOffset + index)).toBe(expected.alphaSigma[index]);
    }

    for (let index = 0; index < expected.alphaValues.length; index += 1) {
      const row = Math.floor(index / 5);
      const col = index % 5;
      const lat = -10 + row * 0.5;
      const lon = -50 + col * 0.5;
      if (expected.alphaMaskBits[index]) {
        const sample = sampleAt(model, 'alpha', lat, lon);
        expect(sample.value).toBe(expected.alphaValues[index]);
        expect(sample.sigma).toBe(expected.alphaSigma[index]);
        expect(sample.quantity).toBe('ZETA');
        expect(sample.heightType).toBe('NORMAL');
        expect(sample.modelId).toBe('alpha');
        expect(sample.gridId).toBe('ALPHA');
        expect(sample.modelo).toBe('alpha');
      } else {
        expect(model.sample('alpha', lat, lon)).toBeNull();
      }
    }

    const betaModel = modelById(model, 'beta');
    expect(betaModel.heightType).toBe('ORTHO');
    expect(betaModel.quantity).toBe('N');
    expect(betaModel.licenseText).toBeNull();
    expect(betaModel.version).toBeNull();

    const betaGrid = must(betaModel.grids[0], 'grade BETA ausente');
    expect(betaGrid.id).toBe('BETA');
    expect(betaGrid.dtype).toBe('INT16');
    expect(betaGrid.orientation).toBe('ROW0_NORTH');
    expect(betaGrid.maskKind).toBe('NONE');
    expect(betaGrid.sigmaOffset).toBe(0);
    expect(betaGrid.lat0).toBe(4.75);
    expect(betaGrid.lon0).toBe(-60);
    expect(betaGrid.scale).toBe(Math.fround(0.01));
    expect(betaGrid.offset).toBe(0);

    for (let index = 0; index < expected.betaRaw.length; index += 1) {
      expect(view.getInt16(betaGrid.dataOffset + index * 2, true)).toBe(expected.betaRaw[index]);
    }

    for (let index = 0; index < expected.betaRaw.length; index += 1) {
      const row = Math.floor(index / 4);
      const col = index % 4;
      const lat = 5.25 - row * 0.25;
      const lon = 300 + col * 0.25;
      const sample = sampleAt(model, 'beta', lat, lon);
      // O leitor aplica `raw · scale`, com `scale` armazenado em float32.
      // O raw int16 (cm) é preservado exatamente; a conversão para metros
      // carrega só o ruído documentado de float32 (~3e-7 m).
      expect(sample.value).toBe(expected.betaRaw[index] * Math.fround(0.01));
      expect(Math.round(sample.value * 100)).toBe(expected.betaRaw[index]);
      expect(Math.abs(sample.value - expected.betaPhysical[index])).toBeLessThanOrEqual(0.0050000001);
      expect(sample.sigma).toBeUndefined();
      expect(sample.gridId).toBe('BETA');
    }

    const attribution = model.attribution('alpha');
    expect(attribution).not.toBeNull();
    expect(attribution?.provider).toBe('Provedor Alpha');
    expect(attribution?.licenseId).toBe('CC_BY_4_0');
    expect(attribution?.modelDate).toBe(20260101);

    expect(model.attribution('ausente')).toBeNull();
    expect(model.sample('ausente', 0, 0)).toBeNull();
    expect(model.coverage('alpha', -90, 0)).toBe(false);
  });

  it('é reprodutível byte a byte (sha256 idêntico)', () => {
    const { input } = makeFixture();
    const first = format.buildGeo1(input);
    const second = format.buildGeo1(input);

    expect(Buffer.compare(first, second)).toBe(0);
    expect(format.sha256Hex(first)).toBe(format.sha256Hex(second));
  });

  it('faz round-trip da grade real do Brasil (hgeoHNOR2025) em 50 pontos', () => {
    const hg25Raw = readFileSync(HG25_BIN_PATH);
    const hg25Buffer = toArrayBuffer(hg25Raw);
    const legacy = parseHgeohnorGrid(hg25Buffer);
    const sant = must(
      legacy.grids.find((grid) => grid.id === 'SANT'),
      'grade SANT ausente no HG25'
    );
    const imbi = must(
      legacy.grids.find((grid) => grid.id === 'IMBI'),
      'grade IMBI ausente no HG25'
    );

    const writerGrid = (grid: HgeohnorGridDescriptor): WriterGridInput => ({
      id: grid.id,
      model: BR_MODEL_ID,
      dtype: 'FLOAT32',
      orientation: 'ROW0_SOUTH',
      quantity: 'ZETA',
      width: grid.width,
      height: grid.height,
      lat0: grid.lat0,
      lon0: grid.lon0,
      latStep: grid.latStep,
      lonStep: grid.lonStep,
      values: new Float32Array(hg25Buffer.slice(grid.zetaOffset, grid.zetaOffset + grid.nodes * 4)),
      mask: new Uint8Array(hg25Buffer.slice(grid.maskOffset, grid.maskOffset + Math.ceil(grid.nodes / 8))),
      sigma: new Uint8Array(hg25Buffer.slice(grid.sigmaOffset, grid.sigmaOffset + grid.nodes)),
    });

    const isTuple = (point: HgeohnorRingPoint): point is readonly [number, number] => Array.isArray(point);
    const formatVertex = (point: HgeohnorRingPoint): string =>
      isTuple(point) ? `${point[0]},${point[1]}` : `${point.lon},${point.lat}`;
    const polygonText = `poligono-santana=${legacy.polygon.map(formatVertex).join(';')}`;
    // `ibge-hgeohnor2025` tem 17 bytes e não cabe em `id char[16]` (15 ASCII +
    // NUL). O identificador curto cabe no descritor; o nome completo fica em
    // title/strings e no manifesto, sem violar o contrato.
    const input: WriterInput = {
      models: [
        {
          id: BR_MODEL_ID,
          title: 'hgeoHNOR2025 (IBGE)',
          provider: 'IBGE — Instituto Brasileiro de Geografia e Estatística',
          licenseId: 'CUSTOM',
          licenseText: 'Todos os arquivos aqui disponíveis são públicos',
          licenseUrl: null,
          version: '2025-v1',
          datum: 'REALT-2018',
          region: 'Brasil',
          heightType: 'NORMAL',
          quantity: 'ZETA',
          kernel: 'SPLINE_GLOBAL',
          modelDate: 20261130,
          retrievedAt: 20261203,
          grids: ['SANT', 'IMBI'],
        },
      ],
      grids: [writerGrid(sant), writerGrid(imbi)],
      strings: [`modelo-id=ibge-hgeohnor2025`, `modelo=${sant.modelo}`, `modelo=${imbi.modelo}`, polygonText],
    };

    const buffer = format.buildGeo1(input);
    const summary = format.readGeo1(buffer);
    expect(summary.strings).toContain(polygonText);
    expect(summary.models[0]?.grids.map((grid) => grid.id)).toEqual(['SANT', 'IMBI']);

    const geo1 = parseGeo1Grid(toArrayBuffer(buffer));
    expect(geo1.modelCount).toBe(1);
    expect(geo1.gridCount).toBe(2);

    const hg25View = new DataView(hg25Buffer);

    const isValid = (grid: HgeohnorGridDescriptor, index: number): boolean => {
      const byte = hg25View.getUint8(grid.maskOffset + (index >> 3));
      return (byte & (1 << (index & 7))) !== 0;
    };
    const latLon = (grid: HgeohnorGridDescriptor, index: number): Point => {
      const row = Math.floor(index / grid.width);
      const col = index % grid.width;
      return { lat: grid.lat0 + row * grid.latStep, lon: grid.lon0 + col * grid.lonStep };
    };

    const santLatMax = sant.lat0 + (sant.height - 1) * sant.latStep;
    const santLonMax = sant.lon0 + (sant.width - 1) * sant.lonStep;
    const outsideSant = (point: Point): boolean =>
      point.lat < sant.lat0 - 0.25 ||
      point.lat > santLatMax + 0.25 ||
      point.lon < sant.lon0 - 0.25 ||
      point.lon > santLonMax + 0.25;

    const collectNodes = (
      grid: HgeohnorGridDescriptor,
      predicate: (point: Point) => boolean,
      limit: number
    ): Point[] => {
      const points: Point[] = [];
      const stride = Math.max(1, Math.floor(grid.nodes / (limit * 50)));
      for (let index = 0; index < grid.nodes && points.length < limit; index += stride) {
        if (!isValid(grid, index)) continue;
        const point = latLon(grid, index);
        if (predicate(point)) points.push(point);
      }
      return points;
    };

    // Interpolação em latitude na coluna exata de um nó: a longitude do nó é
    // preservada, então `fx` cai em inteiro (e o snap do leitor elimina o
    // ruído de normalização de lon0), enquanto `fy` interpola de verdade.
    const collectMidLatitudes = (
      grid: HgeohnorGridDescriptor,
      predicate: (point: Point) => boolean,
      limit: number
    ): Point[] => {
      const points: Point[] = [];
      const stride = Math.max(1, Math.floor(grid.nodes / (limit * 50)));
      for (let index = 0; index + grid.width < grid.nodes && points.length < limit; index += stride) {
        if (!isValid(grid, index) || !isValid(grid, index + grid.width)) continue;
        const south = latLon(grid, index);
        const north = latLon(grid, index + grid.width);
        const point = { lat: (south.lat + north.lat) / 2, lon: south.lon };
        if (predicate(point)) points.push(point);
      }
      return points;
    };

    const santNodes = collectNodes(sant, (point) => legacy.coverage(point.lat, point.lon) === 'SANTANA', 13);
    const santMids = collectMidLatitudes(sant, (point) => legacy.coverage(point.lat, point.lon) === 'SANTANA', 12);
    const imbiPredicate = (point: Point): boolean =>
      outsideSant(point) && legacy.coverage(point.lat, point.lon) === 'IMBITUBA';
    const imbiNodes = collectNodes(imbi, imbiPredicate, 13);
    const imbiMids = collectMidLatitudes(imbi, imbiPredicate, 12);

    expect(santNodes).toHaveLength(13);
    expect(santMids).toHaveLength(12);
    expect(imbiNodes).toHaveLength(13);
    expect(imbiMids).toHaveLength(12);

    const groups: ReadonlyArray<{ readonly gridId: string; readonly points: readonly Point[] }> = [
      { gridId: 'SANT', points: santNodes },
      { gridId: 'SANT', points: santMids },
      { gridId: 'IMBI', points: imbiNodes },
      { gridId: 'IMBI', points: imbiMids },
    ];

    let compared = 0;
    for (const { gridId, points } of groups) {
      for (const point of points) {
        const legacySample = legacy.sample(point.lat, point.lon);
        const geo1Sample = geo1.sample(BR_MODEL_ID, point.lat, point.lon);
        const label = `lat=${point.lat} lon=${point.lon}`;
        if (!legacySample) throw new Error(`HG25 sem amostra em ${label}`);
        if (!geo1Sample) throw new Error(`GEO1 sem amostra em ${label}`);

        expect(geo1Sample.gridId).toBe(gridId);
        expect(
          Object.is(geo1Sample.value, legacySample.zeta),
          `ζ diverge em ${label}: GEO1=${geo1Sample.value} HG25=${legacySample.zeta}`
        ).toBe(true);
        expect(geo1Sample.sigma, `σ diverge em ${label}`).toBe(legacySample.sigma);
        compared += 1;
      }
    }
    expect(compared).toBe(50);
    if (process.env.GEO1_REPORT === '1') {
      for (const { gridId, points } of groups) {
        for (const point of points) {
          console.info(`[geo1] ${gridId} lat=${point.lat.toFixed(6)} lon=${point.lon.toFixed(6)}`);
        }
      }
      console.info(`[geo1] BR ${buffer.byteLength} B sha256=${format.sha256Hex(buffer)} (${compared} pontos)`);
    }
  });

  it('rejeita dataBytes errado, width=0 e σ declarado sem σ', () => {
    const { input } = makeFixture();

    const wrongDataBytes = structuredClone(input);
    const wrongDataBytesGrid = must(wrongDataBytes.grids[0], 'grade 0 ausente');
    expect(() =>
      format.buildGeo1({
        ...wrongDataBytes,
        grids: [
          {
            ...wrongDataBytesGrid,
            dataBytes: wrongDataBytesGrid.width * wrongDataBytesGrid.height * 3,
          },
          ...wrongDataBytes.grids.slice(1),
        ],
      })
    ).toThrow(/dataBytes/);

    const zeroWidth = structuredClone(input);
    const zeroWidthGrid = must(zeroWidth.grids[0], 'grade 0 ausente');
    expect(() =>
      format.buildGeo1({
        ...zeroWidth,
        grids: [{ ...zeroWidthGrid, width: 0 }, ...zeroWidth.grids.slice(1)],
      })
    ).toThrow(/width=0/);

    const withoutSigma = input.grids.map((grid) => ({ ...grid, sigma: null }));
    expect(() => format.buildGeo1({ ...input, grids: withoutSigma, flags: 0x2 })).toThrow(/flags=2.*σ/);
  });

  it('grava manifesto com bytes, sha256 e resumo dos descritores', () => {
    const { input } = makeFixture();
    const buffer = format.buildGeo1(input);
    const directory = mkdtempSync(join(tmpdir(), 'geo1-manifest-'));

    try {
      const manifestPath = join(directory, 'fixture.geo1.json');
      const manifest = format.writeManifest({
        path: manifestPath,
        buffer,
        meta: {
          sourceSha256: 'a'.repeat(64),
          retrievedAt: '2026-12-03T00:00:00Z',
          buildParams: { tool: 'geo1RoundTrip.test', points: 50 },
        },
      });
      const onDisk = JSON.parse(readFileSync(manifestPath, 'utf8')) as ManifestResult;

      expect(onDisk.bytes).toBe(buffer.byteLength);
      expect(onDisk.sha256).toBe(format.sha256Hex(buffer));
      expect(onDisk.models.map((model) => model.id)).toEqual(['alpha', 'beta']);
      expect(onDisk.models[0]?.grids).toEqual(['ALPHA']);
      expect(onDisk.grids.map((grid) => `${grid.modelId}:${grid.id}`)).toEqual(['alpha:ALPHA', 'beta:BETA']);
      expect(onDisk.sourceSha256).toBe('a'.repeat(64));
      expect(onDisk.retrievedAt).toBe('2026-12-03T00:00:00Z');
      expect(manifest.sha256).toBe(onDisk.sha256);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

interface Point {
  readonly lat: number;
  readonly lon: number;
}
