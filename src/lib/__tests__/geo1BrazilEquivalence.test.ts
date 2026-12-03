/**
 * S4 — equivalência bit a bit GEO1 × HG25 para o Brasil.
 *
 * O pipeline roda em memória (import direto de `scripts/geoid/brazil.mjs`):
 * lê `public/geoid/hgeohnor2025-v1.bin`, converte para GEO1 e compara com o
 * leitor do app. Nenhum arquivo é escrito, nem em `public/` nem em tmp.
 *
 * Cobertura mínima exigida pela fatia:
 *   - 263.088 nós (253.872 IMBI + 9.216 SANT): ζ `Object.is`, σ e máscara byte a byte;
 *   - metadados do modelo/grade;
 *   - amostra determinística de 200 nós (metade de cada grade);
 *   - 20 interpolações;
 *   - os 127 fixtures de paridade, incluindo os 31 `fora_grid` → `null`.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseGeo1Grid, type Geo1GridModel } from '../geo1Grid';
import { parseHgeohnorGrid, type HgeohnorGridModel } from '../hgeohnor2025Grid';
import { createHgeohnorGridFromGeo1 } from '../hgeohnor2025Loader';

const FIXTURE_PATH = 'src/lib/__tests__/fixtures/hgeohnor2025-parity.json';
const PUBLISHED_PATH = 'public/geoid/br-hgeohnor2025-v1.geo1';
const PUBLISHED_MANIFEST_PATH = 'public/geoid/br-hgeohnor2025-v1.json';
const BR_MODEL_ID = 'hgeohnor2025';

interface SourceGrid {
  readonly id: string;
  readonly nodes: number;
  readonly width: number;
  readonly height: number;
  readonly lat0: number;
  readonly lon0: number;
  readonly latStep: number;
  readonly lonStep: number;
  readonly zetaOffset: number;
  readonly sigmaOffset: number;
  readonly maskOffset: number;
}

interface ParsedGrid {
  readonly id: string;
  readonly nodes: number;
  rawValue(node: number): number;
  maskBytes(): Uint8Array;
  sigmaBytes(): Uint8Array;
}

interface BrazilResult {
  readonly buffer: Buffer;
  readonly sha256: string;
  readonly bytes: number;
  readonly totalNodes: number;
  readonly source: {
    readonly buffer: ArrayBuffer;
    readonly bytes: number;
    readonly sha256: string;
    readonly grids: readonly SourceGrid[];
    readonly polygon: readonly { lon: number; lat: number }[];
  };
  readonly parsed: {
    readonly strings: readonly string[];
    readonly grids: readonly ParsedGrid[];
  };
  readonly expected: {
    readonly modelDate: number;
    readonly retrievedAt: number;
    readonly grids: readonly SourceGrid[];
  };
}

interface WriterInput {
  readonly models: ReadonlyArray<Record<string, unknown>>;
  readonly grids: ReadonlyArray<Record<string, unknown>>;
  readonly strings?: readonly string[];
}

interface FormatModule {
  buildGeo1(input: WriterInput): Buffer;
  readGeo1(input: ArrayBuffer | Uint8Array): BrazilResult['parsed'];
  sha256Hex(input: ArrayBuffer | Uint8Array): string;
}

interface BrazilModule {
  buildBrazilGeo1(options?: { sourceBuffer?: ArrayBuffer | Uint8Array; manifest?: unknown }): BrazilResult;
  compareMetadata(
    source: BrazilResult['source'],
    parsed: BrazilResult['parsed'],
    expected: BrazilResult['expected']
  ): { checked: number; diffs: string[] };
}

interface ParitySample {
  readonly lat: number;
  readonly lon: number;
  readonly zeta: number | null;
  readonly incerteza: number | null;
  readonly modelo: string;
  readonly estrato: string;
  readonly ponto?: string;
}

const format = (await import('../../../scripts/geoid/format.mjs')) as unknown as FormatModule;
const brazil = (await import('../../../scripts/geoid/brazil.mjs')) as unknown as BrazilModule;

const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as { amostras: readonly ParitySample[] };

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

function gridById<T extends { readonly id: string }>(grids: readonly T[], id: string, what: string): T {
  const grid = grids.find((candidate) => candidate.id === id);
  if (!grid) throw new Error(`${what}: grade ${id} ausente`);
  return grid;
}

function label(sample: ParitySample): string {
  return `lat=${sample.lat} lon=${sample.lon} [${sample.ponto ?? sample.estrato}]`;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const built = brazil.buildBrazilGeo1();
const sourceView = new DataView(built.source.buffer);
const hg25: HgeohnorGridModel = parseHgeohnorGrid(built.source.buffer);
const geo1: Geo1GridModel = parseGeo1Grid(toArrayBuffer(built.buffer));

describe('GEO1 × HG25 — Brasil (S4/S5)', () => {
  it('artefato publicado é byte a byte o build S4 e o manifesto confere', () => {
    const published = readFileSync(PUBLISHED_PATH);
    const manifest = JSON.parse(readFileSync(PUBLISHED_MANIFEST_PATH, 'utf8')) as {
      format: string;
      arquivo: string;
      bytes: number;
      sha256: string;
      binaryId: string;
      modelo: { id: string; idCompleto: string };
      dims: { nodes: number; grids: Array<{ id: string; nodes: number }> };
      fontes: { origem: { arquivo: string; sha256: string } };
    };

    expect(Buffer.compare(published, built.buffer)).toBe(0);
    expect(format.sha256Hex(published)).toBe(built.sha256);
    expect(published.byteLength).toBe(1349240);
    expect(format.sha256Hex(published)).toBe('762fa057b7dfa884268141da97cde9218a832cb3fa1bdbb775f359a7f1274be4');

    expect(manifest.format).toBe('GEO1');
    expect(manifest.arquivo).toBe('br-hgeohnor2025-v1.geo1');
    expect(manifest.bytes).toBe(published.byteLength);
    expect(manifest.sha256).toBe(format.sha256Hex(published));
    expect(manifest.binaryId).toBe('hgeohnor2025');
    expect(manifest.modelo.id).toBe('hgeohnor2025');
    expect(manifest.modelo.idCompleto).toBe('ibge-hgeohnor2025');
    expect(manifest.dims.nodes).toBe(263088);
    expect(manifest.dims.grids.map((grid) => grid.id)).toEqual(['SANT', 'IMBI']);
    expect(manifest.fontes.origem.arquivo).toBe('hgeohnor2025-v1.bin');
    expect(manifest.fontes.origem.sha256).toBe(built.source.sha256);

    // O carregador do app (adaptador GEO1 → API HG25) devolve os mesmos f32.
    const adapted = createHgeohnorGridFromGeo1(toArrayBuffer(published));
    const diffs: string[] = [];
    for (const sample of fixture.amostras.slice(0, 20)) {
      const legacySample = hg25.sample(sample.lat, sample.lon);
      const loadedSample = adapted.sample(sample.lat, sample.lon);
      if (!legacySample || !loadedSample) {
        diffs.push(`${label(sample)}: cobertura (HG25=${Boolean(legacySample)}, loader=${Boolean(loadedSample)})`);
        continue;
      }
      if (!Object.is(Math.fround(loadedSample.zeta), Math.fround(legacySample.zeta))) {
        diffs.push(`${label(sample)}: ζ loader=${loadedSample.zeta} HG25=${legacySample.zeta}`);
      }
      if (loadedSample.sigma !== legacySample.sigma) diffs.push(`${label(sample)}: σ`);
      if (loadedSample.modelo !== legacySample.modelo) diffs.push(`${label(sample)}: modelo`);
    }
    expect(failureMessage(diffs), 'loader divergente do HG25').toBe('');
  });

  it('gera o artefato em memória com as duas grades e sha256 estável', () => {
    expect(built.bytes).toBe(built.buffer.byteLength);
    expect(built.sha256).toBe(format.sha256Hex(built.buffer));
    expect(built.totalNodes).toBe(253872 + 9216);

    const imbi = gridById(built.source.grids, 'IMBI', 'HG25');
    const sant = gridById(built.source.grids, 'SANT', 'HG25');
    expect([imbi.width, imbi.height, imbi.nodes]).toEqual([516, 492, 253872]);
    expect([sant.width, sant.height, sant.nodes]).toEqual([96, 96, 9216]);

    expect(built.parsed.strings).toContain('modelo-id=ibge-hgeohnor2025');
    expect(built.parsed.strings).toContain('modelo=hgeoHNOR2025_IMBITUBA');
    expect(built.parsed.strings).toContain('modelo=hgeoHNOR2025_SANTANA');
    expect(built.parsed.strings.some((text) => text.startsWith('poligono-santana='))).toBe(true);
  });

  it('preserva ζ (Object.is), σ e máscara em todos os 263.088 nós', () => {
    const diffs: string[] = [];
    let checked = 0;

    for (const grid of built.source.grids) {
      const target = gridById(built.parsed.grids, grid.id, 'GEO1');
      const sigma = target.sigmaBytes();
      const mask = target.maskBytes();
      const sourceSigma = new Uint8Array(built.source.buffer, grid.sigmaOffset, grid.nodes);
      const sourceMask = new Uint8Array(built.source.buffer, grid.maskOffset, Math.ceil(grid.nodes / 8));

      for (let node = 0; node < grid.nodes; node += 1) {
        checked += 1;
        const expected = sourceView.getFloat32(grid.zetaOffset + node * 4, true);
        const actual = target.rawValue(node);
        if (!Object.is(expected, actual)) {
          diffs.push(`${grid.id} nó ${node}: ζ ${actual} (esperado ${expected})`);
        }
        if (sourceSigma[node] !== sigma[node]) {
          diffs.push(`${grid.id} nó ${node}: σ ${sigma[node]} (esperado ${sourceSigma[node]})`);
        }
      }

      for (let index = 0; index < sourceMask.length; index += 1) {
        if (sourceMask[index] !== mask[index]) {
          diffs.push(`${grid.id} máscara byte ${index}: ${mask[index]} (esperado ${sourceMask[index]})`);
        }
      }
    }

    expect(failureMessage(diffs), 'nós divergentes').toBe('');
    expect(checked).toBe(263088);
  });

  it('metadados do modelo e das grades batem com o HG25/manifesto', () => {
    const report = brazil.compareMetadata(built.source, built.parsed, built.expected);
    // Pinar o número impede que uma comparação seja removida sem o teste notar.
    expect(report.checked).toBe(56);
    expect(report.diffs).toEqual([]);
    expect(built.expected.modelDate).toBe(20261130);
  });

  it('amostra determinística de 200 nós aleatórios (100 por grade)', () => {
    const random = seededRandom(0x5eed_1234);
    const samples: Array<{ grid: SourceGrid; node: number }> = [];

    for (const id of ['IMBI', 'SANT'] as const) {
      const grid = gridById(built.source.grids, id, 'HG25');
      for (let index = 0; index < 100; index += 1) {
        samples.push({ grid, node: Math.floor(random() * grid.nodes) });
      }
    }

    const diffs: string[] = [];
    for (const { grid, node } of samples) {
      const target = gridById(built.parsed.grids, grid.id, 'GEO1');
      const expected = sourceView.getFloat32(grid.zetaOffset + node * 4, true);
      const actual = target.rawValue(node);
      if (!Object.is(expected, actual)) diffs.push(`${grid.id} nó ${node}: ζ ${actual} (esperado ${expected})`);

      const row = Math.floor(node / grid.width);
      const col = node % grid.width;
      const sourceSigma = new Uint8Array(built.source.buffer, grid.sigmaOffset, grid.nodes)[node];
      if (sourceSigma !== target.sigmaBytes()[node]) diffs.push(`${grid.id} nó ${row},${col}: σ`);

      const maskBit = (index: number) =>
        (new Uint8Array(built.source.buffer, grid.maskOffset, Math.ceil(grid.nodes / 8))[index >> 3] >> (index & 7)) &
        1;
      const actualMaskBit = (target.maskBytes()[node >> 3] >> (node & 7)) & 1;
      if (maskBit(node) !== actualMaskBit) diffs.push(`${grid.id} nó ${row},${col}: máscara`);
    }

    expect(failureMessage(diffs), 'amostra de 200 nós divergente').toBe('');
    expect(samples).toHaveLength(200);
  });

  it('20 interpolações batem bit a bit com o leitor HG25', () => {
    const points = fixture.amostras.filter((sample) => sample.modelo !== 'fora_grid').slice(0, 20);
    expect(points).toHaveLength(20);

    const diffs: string[] = [];
    for (const sample of points) {
      const expected = hg25.sample(sample.lat, sample.lon);
      const actual = geo1.sample(BR_MODEL_ID, sample.lat, sample.lon);
      if (!expected || !actual) {
        diffs.push(`${label(sample)}: cobertura (HG25=${Boolean(expected)}, GEO1=${Boolean(actual)})`);
        continue;
      }
      if (!Object.is(actual.value, expected.zeta)) {
        diffs.push(`${label(sample)}: ζ GEO1=${actual.value} HG25=${expected.zeta}`);
      }
      if (actual.sigma !== expected.sigma) diffs.push(`${label(sample)}: σ`);
    }

    expect(failureMessage(diffs), 'interpolações divergentes').toBe('');
  });

  it('os 127 fixtures de paridade: 31 fora_grid → null e ζ/σ/grade idênticos', () => {
    const diffs: string[] = [];
    let fora = 0;
    let covered = 0;
    let strict = 0;
    let float32Equal = 0;
    let maxDrift = 0;

    for (const sample of fixture.amostras) {
      const legacySample = hg25.sample(sample.lat, sample.lon);
      const geo1Sample = geo1.sample(BR_MODEL_ID, sample.lat, sample.lon);

      if (sample.modelo === 'fora_grid') {
        fora += 1;
        if (legacySample !== null) diffs.push(`${label(sample)}: HG25 devolveu valor para fora_grid`);
        if (geo1Sample !== null) diffs.push(`${label(sample)}: GEO1 devolveu valor para fora_grid`);
        continue;
      }

      covered += 1;
      if (!legacySample || !geo1Sample) {
        diffs.push(`${label(sample)}: cobertura divergente`);
        continue;
      }

      const expectedGrid = sample.modelo.endsWith('_SANTANA') ? 'SANT' : 'IMBI';
      if (geo1Sample.gridId !== expectedGrid) {
        diffs.push(`${label(sample)}: grade ${geo1Sample.gridId} (esperado ${expectedGrid})`);
      }
      if (Math.abs(geo1Sample.value - legacySample.zeta) > maxDrift) {
        maxDrift = Math.abs(geo1Sample.value - legacySample.zeta);
      }
      if (Object.is(geo1Sample.value, legacySample.zeta)) strict += 1;
      if (Object.is(Math.fround(geo1Sample.value), Math.fround(legacySample.zeta))) float32Equal += 1;
      if (!Object.is(geo1Sample.value, legacySample.zeta)) {
        diffs.push(
          `${label(sample)}: ζ GEO1=${geo1Sample.value} HG25=${legacySample.zeta} ` +
            `Δ=${Math.abs(geo1Sample.value - legacySample.zeta).toExponential(3)}`
        );
      }
      if (geo1Sample.sigma !== legacySample.sigma) diffs.push(`${label(sample)}: σ`);
    }

    expect(fora).toBe(31);
    expect(covered).toBe(96);

    // Igualdade estrita: a orientation 0 preserva `lon0` cru, então o ζ f64 do
    // GEO1 é bit a bit igual ao HG25. `maxDrift` continua medido só para falhar
    // de forma legível se algum dia voltar a haver deriva de interpolação.
    expect(float32Equal).toBe(covered);
    expect(maxDrift).toBe(0);

    expect(
      failureMessage(diffs) +
        (strict === covered
          ? ''
          : `\n(nós exatos; interpolação f32 idêntica em ${float32Equal}/${covered}; ` +
            `máx Δ f64=${maxDrift.toExponential(3)} m — normalização de lon0 no leitor)`),
      'fixtures divergentes'
    ).toBe('');
  });

  it('rejeita id de modelo com 16 bytes e id de grade com 8 bytes', () => {
    const baseModel = {
      id: 'x'.repeat(16),
      title: 't',
      provider: 'p',
      licenseId: 'PUBLIC_DOMAIN',
      heightType: 'NORMAL',
      quantity: 'ZETA',
      kernel: 'BILINEAR',
      modelDate: 20260101,
      retrievedAt: 20260102,
    };
    const baseGrid = {
      id: 'G',
      model: 'ok',
      dtype: 'FLOAT32',
      width: 1,
      height: 1,
      lat0: 0,
      lon0: 0,
      latStep: 1,
      lonStep: 1,
      values: [1],
    };
    const validModel = { ...baseModel, id: 'a'.repeat(15) };

    expect(() => format.buildGeo1({ models: [baseModel], grids: [baseGrid] })).toThrow(/char\[16\].*15 bytes ASCII/);
    expect(() =>
      format.buildGeo1({ models: [validModel], grids: [{ ...baseGrid, model: validModel.id }] })
    ).not.toThrow();
    expect(() =>
      format.buildGeo1({ models: [validModel], grids: [{ ...baseGrid, id: 'g'.repeat(8), model: validModel.id }] })
    ).toThrow(/char\[8\].*7 bytes ASCII/);
  });
});

function failureMessage(diffs: readonly string[]): string {
  return diffs.length === 0 ? '' : `${diffs.length} diferença(s):\n${diffs.slice(0, 5).join('\n')}`;
}
