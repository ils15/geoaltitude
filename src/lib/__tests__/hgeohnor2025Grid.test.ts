import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  GeoidGridError,
  loadHgeohnorGrid,
  parseHgeohnorGrid,
  type GeoidGridErrorReason,
  type HgeohnorCoverage,
  type HgeohnorFetch,
  type HgeohnorGridDescriptor,
  type HgeohnorGridModel,
  type HgeohnorGridSample,
} from '../hgeohnor2025Grid';
import { HGEOHNOR2025_GRID_INFO } from '../hgeohnor2025GridInfo';

const BIN_PATH = 'public/geoid/hgeohnor2025-v1.bin';
const MANIFEST_PATH = 'public/geoid/hgeohnor2025-v1.json';
const COVERAGE_FIXTURE_PATH = 'src/lib/__tests__/fixtures/hgeohnor2025-coverage.json';

const HEADER_BYTES = 32;
const GRID_DESC_BYTES = 60;

interface ManifestGrid {
  id: string;
  width: number;
  height: number;
  lat0: number;
  lon0: number;
  latStep: number;
  lonStep: number;
  nosValidos: number;
}

interface Manifest {
  formato: { gridDescBytes: number };
  grids: ManifestGrid[];
}

interface CoverageFixturePoint {
  lat: number;
  lon: number;
  coverage: HgeohnorCoverage;
  modelo: string;
}

const diskBuffer = readFileSync(BIN_PATH);
const binBuffer = diskBuffer.buffer;
const model = parseHgeohnorGrid(binBuffer);
const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as Manifest;
const coverageFixture = JSON.parse(readFileSync(COVERAGE_FIXTURE_PATH, 'utf8')) as CoverageFixturePoint[];

function expectGridError(action: () => unknown, reason: GeoidGridErrorReason): void {
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(GeoidGridError);
  if (caught instanceof GeoidGridError) expect(caught.reason).toBe(reason);
}

function gridById(instance: HgeohnorGridModel, id: string): HgeohnorGridDescriptor {
  const grid = instance.grids.find((candidate) => candidate.id === id);
  if (!grid) throw new Error(`Grade ${id} ausente no binário HG25.`);
  return grid;
}

function sampleOrFail(instance: HgeohnorGridModel, lat: number, lon: number): HgeohnorGridSample {
  const sample = instance.sample(lat, lon);
  if (!sample) throw new Error(`Sem cobertura para (${lat}, ${lon}).`);
  return sample;
}

function nodeNear(grid: HgeohnorGridDescriptor, lat: number, lon: number) {
  const row = Math.round((lat - grid.lat0) / grid.latStep);
  const col = Math.round((lon - grid.lon0) / grid.lonStep);
  return {
    row,
    col,
    lat: grid.lat0 + row * grid.latStep,
    lon: grid.lon0 + col * grid.lonStep,
  };
}

interface SyntheticGridOptions {
  width: number;
  height: number;
  lat0: number;
  lon0: number;
  latStep: number;
  lonStep: number;
  zeta: (col: number, row: number) => number;
  sigma?: (col: number, row: number) => number;
  valid?: (col: number, row: number) => boolean;
}

function writeId(buffer: ArrayBuffer, offset: number, id: string): void {
  const bytes = new Uint8Array(buffer, offset, 4);
  for (let index = 0; index < 4; index += 1) bytes[index] = id.charCodeAt(index);
}

/** Gera um HG25 mínimo (uma grade IMBI, sem polígono e sem metadados). */
function buildSyntheticGrid(options: SyntheticGridOptions): ArrayBuffer {
  const { width, height, lat0, lon0, latStep, lonStep, zeta, sigma, valid } = options;
  const nodes = width * height;
  const zetaOffset = HEADER_BYTES + GRID_DESC_BYTES;
  const sigmaOffset = zetaOffset + nodes * 4;
  const maskOffset = sigmaOffset + nodes;
  const maskBytes = Math.ceil(nodes / 8);
  const polygonOffset = Math.ceil((maskOffset + maskBytes) / 4) * 4;
  const polygonBytes = 4;
  const metaOffset = polygonOffset + polygonBytes;
  const total = metaOffset;

  const buffer = new ArrayBuffer(total);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  writeId(buffer, 0, 'HG25');
  view.setUint16(4, 1, true);
  view.setUint16(6, 1, true);
  view.setUint32(8, HEADER_BYTES, true);
  view.setUint32(12, polygonOffset, true);
  view.setUint32(16, polygonBytes, true);
  view.setUint32(20, metaOffset, true);
  view.setUint32(24, 0, true);
  view.setUint32(28, 0, true);

  const base = HEADER_BYTES;
  writeId(buffer, base, 'IMBI');
  view.setUint32(base + 4, width, true);
  view.setUint32(base + 8, height, true);
  view.setFloat64(base + 12, lat0, true);
  view.setFloat64(base + 20, lon0, true);
  view.setFloat64(base + 28, latStep, true);
  view.setFloat64(base + 36, lonStep, true);
  view.setUint32(base + 44, zetaOffset, true);
  view.setUint32(base + 48, sigmaOffset, true);
  view.setUint32(base + 52, maskOffset, true);
  view.setUint32(base + 56, 0, true);

  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      const index = row * width + col;
      view.setFloat32(zetaOffset + index * 4, zeta(col, row), true);
      view.setUint8(sigmaOffset + index, sigma ? sigma(col, row) : 5);
      if (!valid || valid(col, row)) {
        bytes[maskOffset + (index >> 3)] |= 1 << (index & 7);
      }
    }
  }

  // Contagem de vértices do polígono = 0; os 4 B já estão zerados.
  return buffer;
}

describe('HG25 — validação do cabeçalho', () => {
  it('rejeita cabeçalho truncado', () => {
    expectGridError(() => parseHgeohnorGrid(new ArrayBuffer(16)), 'truncated');
  });

  it('rejeita magic diferente de HG25', () => {
    const corrupted = binBuffer.slice(0);
    new Uint8Array(corrupted)[0] = 0x58; // 'X'
    expectGridError(() => parseHgeohnorGrid(corrupted), 'magic');
  });

  it('rejeita versão de formato desconhecida', () => {
    const corrupted = binBuffer.slice(0);
    new DataView(corrupted).setUint16(4, 2, true);
    expectGridError(() => parseHgeohnorGrid(corrupted), 'version');
  });

  it('rejeita arquivo curto demais para a tabela de descritores', () => {
    expectGridError(() => parseHgeohnorGrid(binBuffer.slice(0, 100)), 'descriptor');
  });

  it('rejeita deslocamento de descritores fora do contrato', () => {
    const corrupted = binBuffer.slice(0);
    new DataView(corrupted).setUint32(8, 31, true);
    expectGridError(() => parseHgeohnorGrid(corrupted), 'header');
  });
});

describe('HG25 — geometria e manifesto', () => {
  it('usa descritores de 60 B e lê as duas grades do manifesto', () => {
    expect(manifest.formato.gridDescBytes).toBe(GRID_DESC_BYTES);
    expect(model.gridCount).toBe(2);
    expect(model.grids).toHaveLength(manifest.grids.length);

    for (const grid of model.grids) {
      const expected = manifest.grids.find((candidate) => candidate.id === grid.id);
      if (!expected) throw new Error(`Grade ${grid.id} ausente no manifesto.`);
      expect(grid.width).toBe(expected.width);
      expect(grid.height).toBe(expected.height);
      expect(grid.nodes).toBe(expected.width * expected.height);
      expect(grid.lat0).toBeCloseTo(expected.lat0, 9);
      expect(grid.lon0).toBeCloseTo(expected.lon0, 9);
      expect(grid.latStep).toBeCloseTo(expected.latStep, 9);
      expect(grid.lonStep).toBeCloseTo(expected.lonStep, 9);
    }
  });

  it('não usa longitude módulo 360 nem troca sul/oeste', () => {
    const imbi = gridById(model, 'IMBI');
    expect(imbi.lat0).toBeLessThan(-34);
    expect(imbi.lon0).toBeLessThan(-74);
    expect(imbi.latStep).toBeGreaterThan(0);
    expect(imbi.lonStep).toBeGreaterThan(0);
  });
});

describe('HG25 — amostras reais', () => {
  it('nó exato de São Paulo: ζ ≈ −3,069 m e σ = 6 cm (IMBITUBA)', () => {
    const imbi = gridById(model, 'IMBI');
    const node = nodeNear(imbi, -23.5505, -46.6333);
    const sample = sampleOrFail(model, node.lat, node.lon);

    expect(Math.abs(sample.zeta - -3.069)).toBeLessThan(1e-3);
    expect(sample.sigma).toBe(6);
    expect(sample.modelo).toBe('hgeoHNOR2025_IMBITUBA');
    expect(model.coverage(node.lat, node.lon)).toBe('IMBITUBA');
  });

  it('nó exato de Macapá: ζ ≈ −22,963 m e σ = 4 cm (SANTANA)', () => {
    const sant = gridById(model, 'SANT');
    const node = nodeNear(sant, 0.0349, -51.0694);
    const sample = sampleOrFail(model, node.lat, node.lon);

    expect(Math.abs(sample.zeta - -22.963)).toBeLessThan(1e-3);
    expect(sample.sigma).toBe(4);
    expect(sample.modelo).toBe('hgeoHNOR2025_SANTANA');
    expect(model.coverage(node.lat, node.lon)).toBe('SANTANA');
  });

  it('cobertura: Macapá=SANTANA, Belém/Boa Vista=IMBITUBA, Noronha=fora', () => {
    expect(model.coverage(0.0349, -51.0694)).toBe('SANTANA');
    expect(model.coverage(-1.4558, -48.4902)).toBe('IMBITUBA');
    expect(model.coverage(2.8235, -60.6758)).toBe('IMBITUBA');
    expect(model.coverage(-3.8576, -32.4297)).toBe('fora');
    expect(model.sample(-3.8576, -32.4297)).toBeNull();
  });

  it('longitude 313° (fora, não normalizada para −47°) devolve null', () => {
    expect(model.coverage(-23.55, 313)).toBe('fora');
    expect(model.sample(-23.55, 313)).toBeNull();
  });

  it('é contínua em passos de 0,001° (20 amostras, diferença < 5 mm)', () => {
    const lat0 = -23.6;
    const lon0 = -46.7;
    for (let index = 0; index < 20; index += 1) {
      const a = sampleOrFail(model, lat0 + index * 0.001, lon0 + index * 0.001);
      const b = sampleOrFail(model, lat0 + (index + 1) * 0.001, lon0 + (index + 1) * 0.001);
      expect(Math.abs(a.zeta - b.zeta)).toBeLessThan(0.005);
    }
  });
});

describe('HG25 — cobertura oficial (fixture de 306 pontos)', () => {
  it('reproduz 100% da fixture sondada contra a API', () => {
    expect(coverageFixture).toHaveLength(306);

    const mismatches = coverageFixture
      .filter((point) => model.coverage(point.lat, point.lon) !== point.coverage)
      .map((point) => ({
        lat: point.lat,
        lon: point.lon,
        expected: point.coverage,
        actual: model.coverage(point.lat, point.lon),
      }));

    expect(mismatches).toEqual([]);
  });

  it('nunca inventa ζ/σ em ponto marcado como fora', () => {
    const invented = coverageFixture.filter(
      (point) => point.coverage === 'fora' && model.sample(point.lat, point.lon) !== null
    );
    expect(invented).toEqual([]);
  });
});

describe('HG25 — plano sintético', () => {
  const plane = (col: number, row: number) => 1.5 + 0.25 * col - 0.4 * row;

  it('reproduz exatamente um plano inclinado (spline bicúbica global)', () => {
    const synthetic = parseHgeohnorGrid(
      buildSyntheticGrid({
        width: 6,
        height: 5,
        lat0: -10,
        lon0: -50,
        latStep: 1,
        lonStep: 1,
        zeta: plane,
        sigma: () => 5,
      })
    );

    const sample = sampleOrFail(synthetic, -8.3, -47.35);
    expect(sample.zeta).toBeCloseTo(1.4825, 5);
    expect(sample.sigma).toBe(5);
    expect(sample.modelo).toBe('hgeoHNOR2025_IMBITUBA');
    expect(synthetic.coverage(-8.3, -47.35)).toBe('IMBITUBA');
  });

  it('não deixa a máscara alterar ζ: nó vizinho fora não muda o plano', () => {
    const synthetic = parseHgeohnorGrid(
      buildSyntheticGrid({
        width: 6,
        height: 5,
        lat0: -10,
        lon0: -50,
        latStep: 1,
        lonStep: 1,
        zeta: plane,
        sigma: () => 5,
        valid: (col, row) => !(col === 3 && row === 2),
      })
    );

    // O nó mais próximo é válido, então o ponto é coberto. A máscara decide
    // cobertura, não interpolação: a spline global usa todos os nós e
    // reproduz o plano exatamente, como a API faz em células de borda.
    const sample = sampleOrFail(synthetic, -8.6, -47.6);
    expect(sample.zeta).toBeCloseTo(1.54, 6);
    expect(sample.sigma).toBe(5);
  });

  it('ponto coberto interpola mesmo com quase todo o estêncil fora da máscara', () => {
    const synthetic = parseHgeohnorGrid(
      buildSyntheticGrid({
        width: 6,
        height: 5,
        lat0: -10,
        lon0: -50,
        latStep: 1,
        lonStep: 1,
        zeta: plane,
        sigma: () => 5,
        valid: (col, row) => (col === 2 && row === 2) || (col === 2 && row === 3) || (col === 3 && row === 2),
      })
    );

    // O nó mais próximo (2,2) é válido: a API devolve valor e a grade local
    // também. A interpolação usa os 16 nós, independentemente da máscara.
    expect(synthetic.coverage(-7.6, -47.6)).toBe('IMBITUBA');
    expect(sampleOrFail(synthetic, -7.6, -47.6).zeta).toBeCloseTo(1.14, 6);
  });

  it('ponto sem cobertura (nó mais próximo fora) continua null', () => {
    const synthetic = parseHgeohnorGrid(
      buildSyntheticGrid({
        width: 6,
        height: 5,
        lat0: -10,
        lon0: -50,
        latStep: 1,
        lonStep: 1,
        zeta: plane,
        sigma: () => 5,
        valid: (col, row) => (col === 2 && row === 2) || (col === 2 && row === 3) || (col === 3 && row === 2),
      })
    );

    // (-6, -46) tem nó mais próximo (4,4), marcado fora da máscara.
    expect(synthetic.coverage(-6, -46)).toBe('fora');
    expect(synthetic.sample(-6, -46)).toBeNull();
  });
});

describe('loadHgeohnorGrid', () => {
  it('baixa uma única vez, respeita a base e cacheia a promise', async () => {
    const synthetic = buildSyntheticGrid({
      width: 6,
      height: 5,
      lat0: -10,
      lon0: -50,
      latStep: 1,
      lonStep: 1,
      zeta: (col, row) => 1.5 + 0.25 * col - 0.4 * row,
      sigma: () => 5,
    });

    let calls = 0;
    const requested: string[] = [];
    const fakeFetch: HgeohnorFetch = (input) => {
      calls += 1;
      requested.push(input instanceof URL ? input.href : typeof input === 'string' ? input : input.url);
      return Promise.resolve(new Response(synthetic, { status: 200 }));
    };

    const first = await loadHgeohnorGrid(fakeFetch);
    const second = await loadHgeohnorGrid(fakeFetch);

    expect(second).toBe(first);
    expect(calls).toBe(1);
    expect(requested).toHaveLength(1);
    expect(requested[0].endsWith(`/${HGEOHNOR2025_GRID_INFO.url}`)).toBe(true);
    expect(sampleOrFail(first, -8.3, -47.35).sigma).toBe(5);
  });
});
