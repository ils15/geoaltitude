/**
 * S6 — adapters genéricos de fonte do deepwork `geoides-abertos-multimodelo`.
 *
 * Cada adapter é importado dinamicamente de `scripts/geoid/adapters/*.mjs`.
 * O teste cobre:
 *   - contrato: `detect`, `parse`, `assertions` e fixtures;
 *   - dims/origem/passos e valores conhecidos de cada fixture;
 *   - todos os canários (inclusive `fora da grade` → `null`);
 *   - arquivo truncado × corrompido com `reason` distinto;
 *   - `detect` não confunde formatos (matriz sem falso positivo);
 *   - a grade parseada alimenta o writer GEO1 sem conversão manual.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface AdapterAssertion {
  readonly label: string;
  readonly lat: number;
  readonly lon: number;
  readonly expected: number | null;
  readonly tol: number;
  readonly quantity: 'ZETA' | 'N' | 'SEP' | 'SIGMA';
  readonly gridId?: string;
}

interface AdapterGrid {
  readonly gridId: string;
  readonly quantity: string;
  readonly dtype: string;
  readonly orientation: string;
  readonly width: number;
  readonly height: number;
  readonly lat0: number;
  readonly lon0: number;
  readonly latStep: number;
  readonly lonStep: number;
  readonly values: Float32Array;
  readonly mask: Uint8Array | null;
  readonly sigma: Uint8Array | null;
}

interface AdapterModel {
  readonly id: string;
  readonly grids: readonly string[];
  readonly [key: string]: unknown;
}

interface ParsedSource {
  readonly models: readonly AdapterModel[];
  readonly grids: readonly AdapterGrid[];
}

interface AdapterFixture {
  readonly file: string;
  readonly sigmaFile?: string;
  readonly assertions: readonly AdapterAssertion[];
}

interface Adapter {
  readonly id: string;
  detect(input: Buffer | string): boolean;
  sniff(input: Buffer | string): { match: boolean; evidence: string };
  parse(options: { buffer?: Buffer | ArrayBuffer; path?: string; meta?: Record<string, unknown> }): ParsedSource;
  readonly meta: { readonly model: Record<string, unknown>; readonly quantity: string };
  readonly fixtures: readonly AdapterFixture[];
  readonly assertions: readonly AdapterAssertion[];
}

interface SelfTestRow {
  readonly adapter: string;
  readonly fixture: string;
  readonly label: string;
  readonly expected: number | null;
  readonly obtained: number | null;
  readonly ok: boolean;
  readonly error?: string;
}

interface AdaptersModule {
  readonly ADAPTERS: readonly Adapter[];
  readonly ADAPTER_IDS: readonly string[];
  detectAll(input: Buffer | string): Array<{ id: string; match: boolean; evidence: string }>;
  selfTest(options?: { only?: string | null }): {
    readonly rows: readonly SelfTestRow[];
    readonly passed: number;
    readonly total: number;
    readonly adapters: readonly string[];
    readonly unknown?: string;
  };
  sampleGrid(grid: AdapterGrid, lat: number, lon: number, quantity?: string): number | null;
  formatNumber(value: number | null): string;
}

interface CommonModule {
  GeoidAdapterError: new (...args: never[]) => Error & { reason: string };
}

interface FormatModule {
  buildGeo1(input: Record<string, unknown>): Buffer;
  readGeo1(input: Buffer | ArrayBuffer): { grids: readonly { id: string; width: number; height: number }[] };
}

const FIXTURES = 'scripts/geoid/__fixtures__';

const adapters = (await import('../../../scripts/geoid/adapters/index.mjs')) as unknown as AdaptersModule;
const common = (await import('../../../scripts/geoid/adapters/common.mjs')) as unknown as CommonModule;
const format = (await import('../../../scripts/geoid/format.mjs')) as unknown as FormatModule;

interface FixtureCase {
  readonly adapter: string;
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly lat0: number;
  readonly lon0: number;
  readonly latStep: number;
  readonly lonStep: number;
  readonly firstValue: number;
  readonly lastValue: number;
  readonly orientation: 'ROW0_SOUTH' | 'ROW0_NORTH';
}

const FIXTURE_CASES: readonly FixtureCase[] = [
  {
    adapter: 'ibge-asc',
    file: 'ibge-sp-tiny.txt',
    width: 4,
    height: 4,
    lat0: -23.708333,
    lon0: -46.708333,
    latStep: 5 / 60,
    lonStep: 5 / 60,
    firstValue: -3,
    lastValue: -3,
    orientation: 'ROW0_SOUTH',
  },
  {
    adapter: 'ngs-bin',
    file: 'ngs-tiny.bin',
    width: 3,
    height: 4,
    lat0: -10,
    lon0: -60,
    latStep: 0.5,
    lonStep: 0.25,
    firstValue: -1,
    lastValue: 0.1,
    orientation: 'ROW0_SOUTH',
  },
  {
    adapter: 'ntv2',
    file: 'ntv2-tiny.gsb',
    width: 3,
    height: 3,
    lat0: -2,
    lon0: 0,
    latStep: 1,
    lonStep: 1,
    firstValue: 30.87,
    lastValue: 277.83,
    orientation: 'ROW0_SOUTH',
  },
  {
    adapter: 'byn',
    file: 'byn-tiny.byn',
    width: 3,
    height: 3,
    lat0: -1,
    lon0: 0,
    latStep: 1,
    lonStep: 1,
    firstValue: 16,
    lastValue: 12,
    orientation: 'ROW0_SOUTH',
  },
  {
    adapter: 'gtx',
    file: 'gtx-tiny.gtx',
    width: 3,
    height: 3,
    lat0: -1,
    lon0: 0,
    latStep: 1,
    lonStep: 1,
    firstValue: 1,
    lastValue: 9,
    orientation: 'ROW0_SOUTH',
  },
  {
    adapter: 'isg-asc',
    file: 'isg-tiny.txt',
    width: 3,
    height: 3,
    lat0: -1,
    lon0: 0,
    latStep: 1,
    lonStep: 1,
    firstValue: 1,
    lastValue: 9,
    orientation: 'ROW0_SOUTH',
  },
  {
    // Exceção deliberada: o SID da LINZ é norte→sul e o build inverte as linhas.
    adapter: 'linz-sid',
    file: 'linz-tiny.sid',
    width: 5,
    height: 3,
    lat0: -10,
    lon0: 179,
    latStep: 0.5,
    lonStep: 0.5,
    firstValue: 1,
    lastValue: 15,
    orientation: 'ROW0_NORTH',
  },
];

function adapterById(id: string): Adapter {
  const adapter = adapters.ADAPTERS.find((candidate) => candidate.id === id);
  if (!adapter) throw new Error(`adapter ${id} ausente`);
  return adapter;
}

function readFixture(file: string): Buffer {
  return readFileSync(join(FIXTURES, file));
}

function parseFixture(adapter: Adapter, fixture: AdapterFixture): ParsedSource {
  const meta: Record<string, unknown> = { ...adapter.meta };
  if (fixture.sigmaFile) meta.sigma = join(FIXTURES, fixture.sigmaFile);
  return adapter.parse({ path: join(FIXTURES, fixture.file), meta });
}

function expectAdapterError(run: () => unknown, reason: string): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(common.GeoidAdapterError);
    expect((error as Error & { reason: string }).reason).toBe(reason);
    return;
  }
  throw new Error(`esperava GeoidAdapterError(${reason}), mas nada foi lançado`);
}

function cloneBuffer(buffer: Buffer): Buffer {
  return Buffer.from(buffer);
}

describe('contrato dos adapters', () => {
  it('registra os sete adapters da fatia, sem duplicata', () => {
    expect([...adapters.ADAPTER_IDS].sort()).toEqual([
      'byn',
      'gtx',
      'ibge-asc',
      'isg-asc',
      'linz-sid',
      'ngs-bin',
      'ntv2',
    ]);
    expect(new Set(adapters.ADAPTER_IDS).size).toBe(adapters.ADAPTER_IDS.length);
  });

  it.each(FIXTURE_CASES)('$adapter detecta e parseia $file com geometria normalizada', (testCase) => {
    const adapter = adapterById(testCase.adapter);
    const buffer = readFixture(testCase.file);

    expect(adapter.detect(buffer)).toBe(true);
    expect(adapter.sniff(buffer).evidence.length).toBeGreaterThan(0);

    const parsed = parseFixture(adapter, adapter.fixtures[0]);
    expect(parsed.models).toHaveLength(1);
    expect(parsed.grids).toHaveLength(1);

    const grid = parsed.grids[0];
    expect(grid.orientation).toBe(testCase.orientation);
    expect(grid.dtype).toBe('FLOAT32');
    expect(grid.width).toBe(testCase.width);
    expect(grid.height).toBe(testCase.height);
    expect(grid.lat0).toBeCloseTo(testCase.lat0, 5);
    expect(grid.lon0).toBeCloseTo(testCase.lon0, 5);
    expect(grid.latStep).toBeCloseTo(testCase.latStep, 5);
    expect(grid.lonStep).toBeCloseTo(testCase.lonStep, 5);
    expect(grid.values).toHaveLength(testCase.width * testCase.height);
    expect(grid.values[0]).toBeCloseTo(testCase.firstValue, 4);
    expect(grid.values[grid.values.length - 1]).toBeCloseTo(testCase.lastValue, 4);
  });

  it('BYN binário oficial (80 B + int32 norte→sul) é lido e reconhecido só por byn', () => {
    const adapter = adapterById('byn');
    const buffer = readFixture('byn-tiny.bin');
    expect(adapter.detect(buffer)).toBe(true);
    expect(
      adapters
        .detectAll(buffer)
        .filter((result) => result.match)
        .map((result) => result.id)
    ).toEqual(['byn']);

    const parsed = adapter.parse({ buffer, meta: adapter.meta });
    const grid = parsed.grids[0];
    expect(grid.width).toBe(3);
    expect(grid.height).toBe(3);
    expect(grid.lat0).toBe(0);
    expect(grid.lon0).toBe(0);
    expect(adapters.sampleGrid(grid, 0, 0, 'N')).toBe(1);
    expect(adapters.sampleGrid(grid, 2, 2, 'N')).toBe(9);
    expect(adapters.sampleGrid(grid, 9, 9, 'N')).toBeNull();
  });

  it('IBGE usa o ASCII de ζ e o segundo ASCII de σ com a mesma geometria', () => {
    const parsed = parseFixture(adapterById('ibge-asc'), adapterById('ibge-asc').fixtures[0]);
    const grid = parsed.grids[0];
    expect(grid.sigma).not.toBeNull();
    expect(grid.sigma).toHaveLength(grid.values.length);
    // O nó de SP está em (sul→norte) linha 2, coluna 1.
    const node = 2 * grid.width + 1;
    expect(adapters.sampleGrid(grid, -23.541667, -46.625, 'ZETA')).toBeCloseTo(-3.069, 5);
    expect(adapters.sampleGrid(grid, -23.541667, -46.625, 'SIGMA')).toBeCloseTo(0.064, 2);
    expect(grid.sigma?.[node]).toBe(6);
  });
});

describe('canários', () => {
  it('todos os canários de todos os fixtures passam', () => {
    const report = adapters.selfTest();
    expect(report.rows.filter((row) => !row.ok)).toEqual([]);
    expect(report.total).toBe(33);
    expect(report.passed).toBe(report.total);
  });

  it.each(FIXTURE_CASES)('$adapter avalia assertions no fixture e devolve null fora da grade', (testCase) => {
    const adapter = adapterById(testCase.adapter);
    const fixture = adapter.fixtures[0];
    const parsed = parseFixture(adapter, fixture);
    for (const assertion of fixture.assertions) {
      const grid = assertion.gridId
        ? parsed.grids.find((candidate) => candidate.gridId === assertion.gridId)
        : parsed.grids[0];
      expect(grid).toBeDefined();
      if (!grid) continue;
      const obtained = adapters.sampleGrid(grid, assertion.lat, assertion.lon, assertion.quantity);
      if (assertion.expected === null) {
        expect(obtained).toBeNull();
      } else {
        expect(obtained).not.toBeNull();
        expect(Math.abs((obtained ?? Number.NaN) - assertion.expected)).toBeLessThanOrEqual(assertion.tol);
      }
    }
  });

  it('--self-test de um único adapter devolve só as linhas dele', () => {
    const report = adapters.selfTest({ only: 'gtx' });
    expect(report.adapters).toEqual(['gtx']);
    expect(report.rows.length).toBe(3);
    expect(report.rows.every((row) => row.adapter === 'gtx' && row.ok)).toBe(true);
  });
});

describe('detect não confunde formatos', () => {
  it.each(FIXTURE_CASES)('$file é reconhecido apenas por $adapter', (testCase) => {
    const buffer = readFixture(testCase.file);
    const matches = adapters
      .detectAll(buffer)
      .filter((result) => result.match)
      .map((result) => result.id);
    expect(matches).toEqual([testCase.adapter]);
  });

  it('não reconhece lixo aleatório', () => {
    const junk = Buffer.from('GEOID?,geoide,not a grid at all\n'.repeat(3), 'latin1');
    expect(adapters.detectAll(junk).filter((result) => result.match)).toEqual([]);
  });
});

describe('NTv2 — convenção de longitude e unidade', () => {
  it('aceita oeste positivo (GA) e normaliza para a mesma grade do leste positivo', () => {
    const adapter = adapterById('ntv2');
    const east = adapter.parse({ buffer: readFixture('ntv2-tiny.gsb'), meta: adapter.meta });
    const west = adapter.parse({ buffer: readFixture('ntv2-west-tiny.gsb'), meta: adapter.meta });
    const expected = east.grids[0];
    const obtained = west.grids[0];
    expect(obtained.lon0).toBeCloseTo(expected.lon0, 10);
    expect(obtained.width).toBe(expected.width);
    expect(obtained.height).toBe(expected.height);
    expect(obtained.lat0).toBeCloseTo(expected.lat0, 10);
    expect(obtained.lonStep).toBeCloseTo(expected.lonStep, 10);
    expect(Array.from(obtained.values)).toEqual(Array.from(expected.values));
  });

  it('GS_TYPE=SECONDS com unit=metre não aplica a conversão de segundos', () => {
    const adapter = adapterById('ntv2');
    const parsed = adapter.parse({
      buffer: readFixture('ntv2-metre-tiny.gsb'),
      meta: { ...adapter.meta, ntv2: { unit: 'metre' } },
    });
    const grid = parsed.grids[0];
    expect(grid.values[0]).toBe(1);
    expect(grid.values[grid.values.length - 1]).toBeCloseTo(9, 5);
    // Sem band de erro, σ não é fabricado.
    expect(grid.sigma).toBeNull();
  });

  it('aceita o registro END de 16 B e rejeita 16 B de lixo', () => {
    const adapter = adapterById('ntv2');
    const base = readFixture('ntv2-tiny.gsb');
    const end = Buffer.alloc(16);
    end.write('END'.padEnd(8, ' '), 0, 8, 'latin1');
    const withEnd = Buffer.concat([base, end]);
    expect(adapter.detect(withEnd)).toBe(true);
    expect(adapter.parse({ buffer: withEnd, meta: adapter.meta }).grids[0].width).toBe(3);

    const junk = Buffer.alloc(16, 0x41);
    expectAdapterError(() => adapter.parse({ buffer: Buffer.concat([base, junk]) }), 'layout');
    expectAdapterError(() => adapter.parse({ buffer: Buffer.concat([base, end, end]) }), 'layout');
  });

  it('o default arcsecond continua convertendo 1″ → 30,87 m', () => {
    const adapter = adapterById('ntv2');
    const parsed = adapter.parse({ buffer: readFixture('ntv2-tiny.gsb'), meta: adapter.meta });
    expect(parsed.grids[0].values[0]).toBeCloseTo(30.87, 4);
  });
});

describe('arquivo truncado × corrompido', () => {
  it('IBGE distingue registro incompleto de CRLF ausente', () => {
    const adapter = adapterById('ibge-asc');
    const buffer = readFixture('ibge-sp-tiny.txt');
    expectAdapterError(() => adapter.parse({ buffer: buffer.subarray(0, buffer.length - 5) }), 'truncated');

    const corrupt = cloneBuffer(buffer);
    corrupt[34] = 0x20; // primeiro registro perde o CR
    expectAdapterError(() => adapter.parse({ buffer: corrupt }), 'layout');
  });

  it('NGS distingue truncamento de IKIND/geometria inválida', () => {
    const adapter = adapterById('ngs-bin');
    const buffer = readFixture('ngs-tiny.bin');
    expectAdapterError(() => adapter.parse({ buffer: buffer.subarray(0, 20) }), 'truncated');

    const corrupt = cloneBuffer(buffer);
    corrupt.writeDoubleLE(0, 16); // DLAT = 0
    expectAdapterError(() => adapter.parse({ buffer: corrupt }), 'layout');

    const unsupported = cloneBuffer(buffer);
    unsupported.writeInt32LE(2, 40); // IKIND desconhecido
    expectAdapterError(() => adapter.parse({ buffer: unsupported }), 'unsupported');
  });

  it('NTv2 distingue truncamento de NUM_OREC inválido', () => {
    const adapter = adapterById('ntv2');
    const buffer = readFixture('ntv2-tiny.gsb');
    expectAdapterError(() => adapter.parse({ buffer: buffer.subarray(0, 100) }), 'truncated');

    const corrupt = cloneBuffer(buffer);
    corrupt.writeInt32LE(12, 8);
    expectAdapterError(() => adapter.parse({ buffer: corrupt }), 'layout');
  });

  it('NTv2 rejeita limites de longitude ambíguos (E = W)', () => {
    const adapter = adapterById('ntv2');
    const buffer = cloneBuffer(readFixture('ntv2-west-tiny.gsb'));
    buffer.writeDoubleLE(0, 176 + 6 * 16 + 8); // E_LONG = W_LONG = 0
    expectAdapterError(() => adapter.parse({ buffer }), 'layout');
  });

  it('BYN distingue linhas faltando de cabeçalho inválido', () => {
    const adapter = adapterById('byn');
    expectAdapterError(() => adapter.parse({ buffer: Buffer.from('3 3\n-1 0 16\n', 'latin1') }), 'truncated');
    expectAdapterError(() => adapter.parse({ buffer: Buffer.from('3 x\n-1 0 16\n', 'latin1') }), 'layout');
  });

  it('GTX distingue truncamento de passo zero', () => {
    const adapter = adapterById('gtx');
    const buffer = readFixture('gtx-tiny.gtx');
    expectAdapterError(() => adapter.parse({ buffer: buffer.subarray(0, 20) }), 'truncated');

    const corrupt = cloneBuffer(buffer);
    corrupt.writeDoubleBE(0, 16); // DLAT = 0
    expectAdapterError(() => adapter.parse({ buffer: corrupt }), 'layout');
  });

  it('ISG distingue nós faltando de linha fora do layout', () => {
    const adapter = adapterById('isg-asc');
    expectAdapterError(() => adapter.parse({ buffer: Buffer.from('-1 0 1 1 3 3\n-1 0 1\n', 'latin1') }), 'truncated');
    expectAdapterError(
      () =>
        adapter.parse({
          buffer: Buffer.from(
            '-1 0 1 1 3 3\n-1 0 1\n-1 1 2\n-1 2 3\n0 0 4\n0 1 5\n0 2 6\n1 0 7\n1 1 8\n1 2\n',
            'latin1'
          ),
        }),
      'layout'
    );
    expectAdapterError(
      () => adapter.parse({ buffer: Buffer.from('begin_of_head =====\nend_of_head =====\n', 'latin1') }),
      'unsupported'
    );
  });
});

describe('contrato com o writer GEO1', () => {
  it.each(FIXTURE_CASES)('$adapter entrega grade consumível por buildGeo1', (testCase) => {
    const adapter = adapterById(testCase.adapter);
    const parsed = parseFixture(adapter, adapter.fixtures[0]);
    const model = parsed.models[0];
    const grid = parsed.grids[0];

    const buffer = format.buildGeo1({
      models: [{ ...model, grids: [grid.gridId] }],
      grids: [
        {
          id: grid.gridId,
          model: model.id,
          quantity: grid.quantity,
          dtype: grid.dtype,
          orientation: grid.orientation,
          width: grid.width,
          height: grid.height,
          lat0: grid.lat0,
          lon0: grid.lon0,
          latStep: grid.latStep,
          lonStep: grid.lonStep,
          values: grid.values,
          mask: grid.mask,
          sigma: grid.sigma,
        },
      ],
      strings: ['fonte=fixture-s6'],
    });

    const roundTrip = format.readGeo1(buffer);
    expect(roundTrip.grids).toHaveLength(1);
    expect(roundTrip.grids[0]?.id).toBe(grid.gridId);
    expect(roundTrip.grids[0]?.width).toBe(grid.width);
    expect(roundTrip.grids[0]?.height).toBe(grid.height);
  });
});
