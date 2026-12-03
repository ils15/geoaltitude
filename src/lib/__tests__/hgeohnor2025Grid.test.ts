import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  GeoidGridError,
  parseHgeohnorGrid,
  type GeoidGridErrorReason,
  type HgeohnorCoverage,
  type HgeohnorGridDescriptor,
  type HgeohnorGridModel,
  type HgeohnorGridSample,
} from '../hgeohnor2025Grid';
import { createHgeohnorGridFromGeo1, type HgeohnorFetch } from '../hgeohnor2025Loader';
import { HGEOHNOR2025_GRID_INFO } from '../hgeohnor2025GridInfo';

const BIN_PATH = 'public/geoid/hgeohnor2025-v1.bin';
const MANIFEST_PATH = 'public/geoid/hgeohnor2025-v1.json';
const GEO1_PATH = 'public/geoid/br-hgeohnor2025-v1.geo1';
const GEO1_MANIFEST_PATH = 'public/geoid/br-hgeohnor2025-v1.json';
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

interface Geo1ManifestGrid {
  id: string;
  modelo: string;
  width: number;
  height: number;
  nodes: number;
  nosValidos: number | null;
}

interface Geo1Manifest {
  format: string;
  arquivo: string;
  bytes: number;
  sha256: string;
  binaryId: string;
  gradeVersao: string;
  modelo: { id: string; idCompleto: string; modelDate: number; retrievedAt: number };
  dims: { grids: Geo1ManifestGrid[]; nodes: number };
  datas: { modeloData: string; sondagemEm: string };
  fontes: { origem: { arquivo: string; bytes: number; sha256: string } };
}

const diskBuffer = readFileSync(BIN_PATH);
const binBuffer = diskBuffer.buffer;
const model = parseHgeohnorGrid(binBuffer);
const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as Manifest;
const coverageFixture = JSON.parse(readFileSync(COVERAGE_FIXTURE_PATH, 'utf8')) as CoverageFixturePoint[];

const geo1Disk = readFileSync(GEO1_PATH);
const geo1Buffer = geo1Disk.buffer.slice(geo1Disk.byteOffset, geo1Disk.byteOffset + geo1Disk.byteLength);
const geo1Model = createHgeohnorGridFromGeo1(geo1Buffer);
const geo1Manifest = JSON.parse(readFileSync(GEO1_MANIFEST_PATH, 'utf8')) as Geo1Manifest;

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

describe('GEO1 — grade publicada (S5)', () => {
  it('o artefato bate bytes/sha256/binaryId com o manifesto', async () => {
    const { createHash } = await import('node:crypto');
    const sha256 = createHash('sha256').update(geo1Disk).digest('hex');

    expect(geo1Manifest.format).toBe('GEO1');
    expect(geo1Manifest.arquivo).toBe('br-hgeohnor2025-v1.geo1');
    expect(geo1Manifest.bytes).toBe(geo1Disk.byteLength);
    expect(geo1Manifest.sha256).toBe(sha256);
    expect(geo1Manifest.sha256).toBe(HGEOHNOR2025_GRID_INFO.sha256);
    expect(geo1Manifest.binaryId).toBe('hgeohnor2025');
    expect(geo1Manifest.dims.nodes).toBe(263088);
    expect(geo1Manifest.modelo.id).toBe('hgeohnor2025');
    expect(geo1Manifest.modelo.idCompleto).toBe('ibge-hgeohnor2025');
    expect(geo1Manifest.fontes.origem.arquivo).toBe('hgeohnor2025-v1.bin');
  });

  it('expõe a mesma API e as mesmas dimensões do HG25', () => {
    expect(geo1Model.gridCount).toBe(2);
    expect(geo1Model.grids.map((grid) => grid.id).sort()).toEqual(['IMBI', 'SANT']);
    expect(geo1Model.grids.find((grid) => grid.id === 'IMBI')?.nodes).toBe(253872);
    expect(geo1Model.grids.find((grid) => grid.id === 'SANT')?.nodes).toBe(9216);

    const imbi = gridById(geo1Model, 'IMBI');
    expect(imbi.lat0).toBeLessThan(-34);
    expect(imbi.lon0).toBeLessThan(-74);
  });

  it('São Paulo e Macapá mantêm ζ/σ/modelo do HG25', () => {
    const imbi = gridById(geo1Model, 'IMBI');
    const sp = nodeNear(imbi, -23.5505, -46.6333);
    const spSample = sampleOrFail(geo1Model, sp.lat, sp.lon);
    expect(Math.abs(spSample.zeta - -3.069)).toBeLessThan(1e-3);
    expect(spSample.sigma).toBe(6);
    expect(spSample.modelo).toBe('hgeoHNOR2025_IMBITUBA');
    expect(geo1Model.coverage(sp.lat, sp.lon)).toBe('IMBITUBA');

    const sant = gridById(geo1Model, 'SANT');
    const macapa = nodeNear(sant, 0.0349, -51.0694);
    const macapaSample = sampleOrFail(geo1Model, macapa.lat, macapa.lon);
    expect(Math.abs(macapaSample.zeta - -22.963)).toBeLessThan(1e-3);
    expect(macapaSample.sigma).toBe(4);
    expect(macapaSample.modelo).toBe('hgeoHNOR2025_SANTANA');
    expect(geo1Model.coverage(macapa.lat, macapa.lon)).toBe('SANTANA');
  });

  it('paridade com o leitor HG25 nos 127 fixtures (f32 idêntico, Δ f64 < 1e-12)', () => {
    const fixtures = JSON.parse(readFileSync('src/lib/__tests__/fixtures/hgeohnor2025-parity.json', 'utf8')) as {
      amostras: Array<{ lat: number; lon: number; modelo: string }>;
    };
    const diffs: string[] = [];

    for (const point of fixtures.amostras) {
      const legacySample = model.sample(point.lat, point.lon);
      const geo1Sample = geo1Model.sample(point.lat, point.lon);
      if (point.modelo === 'fora_grid') {
        if (legacySample !== null) diffs.push(`fora_grid HG25 devolveu valor (${point.lat},${point.lon})`);
        if (geo1Sample !== null) diffs.push(`fora_grid GEO1 devolveu valor (${point.lat},${point.lon})`);
        continue;
      }
      if (!legacySample || !geo1Sample) {
        diffs.push(`cobertura divergente (${point.lat},${point.lon})`);
        continue;
      }
      if (!Object.is(Math.fround(geo1Sample.zeta), Math.fround(legacySample.zeta))) {
        diffs.push(`ζ f32 GEO1=${geo1Sample.zeta} HG25=${legacySample.zeta}`);
      }
      if (Math.abs(geo1Sample.zeta - legacySample.zeta) > 1e-12) {
        diffs.push(`ζ f64 Δ=${Math.abs(geo1Sample.zeta - legacySample.zeta).toExponential(3)}`);
      }
      if (geo1Sample.sigma !== legacySample.sigma) diffs.push(`σ GEO1=${geo1Sample.sigma} HG25=${legacySample.sigma}`);
      if (geo1Sample.modelo !== legacySample.modelo) diffs.push(`modelo GEO1=${geo1Sample.modelo}`);
    }

    expect(diffs).toEqual([]);
    expect(fixtures.amostras).toHaveLength(127);
  });

  it('reproduz 100% da fixture de cobertura sondada', () => {
    const mismatches = coverageFixture
      .filter((point) => geo1Model.coverage(point.lat, point.lon) !== point.coverage)
      .map((point) => ({
        lat: point.lat,
        lon: point.lon,
        expected: point.coverage,
        atual: geo1Model.coverage(point.lat, point.lon),
      }));
    expect(mismatches).toEqual([]);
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

function requestUrl(input: RequestInfo | URL): string {
  return input instanceof URL ? input.href : typeof input === 'string' ? input : input.url;
}

describe('loadHgeohnorGrid — .geo1 com ponte .bin', () => {
  it('carrega o .geo1 uma única vez, respeita a base e cacheia a promise', async () => {
    vi.resetModules();
    const { loadHgeohnorGrid: load } = await import('../hgeohnor2025Loader');

    let calls = 0;
    const requested: string[] = [];
    const fakeFetch: HgeohnorFetch = (input) => {
      calls += 1;
      requested.push(requestUrl(input));
      return Promise.resolve(new Response(geo1Buffer, { status: 200 }));
    };

    const first = await load(fakeFetch);
    const second = await load(fakeFetch);

    expect(second).toBe(first);
    expect(calls).toBe(1);
    expect(requested).toHaveLength(1);
    expect(requested[0].endsWith(`/${HGEOHNOR2025_GRID_INFO.url}`)).toBe(true);
    expect(requested[0]).toContain('br-hgeohnor2025-v1.geo1');
    expect(sampleOrFail(first, -23.55, -46.63).sigma).toBe(6);
  });

  it('cai para o .bin antigo quando o .geo1 falha e avisa só no console', async () => {
    vi.resetModules();
    const { loadHgeohnorGrid: load } = await import('../hgeohnor2025Loader');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const requested: string[] = [];
    const binArrayBuffer = diskBuffer.buffer.slice(
      diskBuffer.byteOffset,
      diskBuffer.byteOffset + diskBuffer.byteLength
    );

    const fakeFetch: HgeohnorFetch = (input) => {
      const url = requestUrl(input);
      requested.push(url);
      if (url.endsWith(`/${HGEOHNOR2025_GRID_INFO.url}`)) {
        return Promise.resolve(new Response('indisponível', { status: 404 }));
      }
      if (url.endsWith(`/${HGEOHNOR2025_GRID_INFO.legacy.url}`)) {
        return Promise.resolve(new Response(binArrayBuffer, { status: 200 }));
      }
      return Promise.resolve(new Response('not found', { status: 404 }));
    };

    const grid = await load(fakeFetch);

    expect(requested).toHaveLength(2);
    expect(requested[0]).toContain('br-hgeohnor2025-v1.geo1');
    expect(requested[1]).toContain('hgeohnor2025-v1.bin');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('br-hgeohnor2025-v1.geo1');
    expect(String(warn.mock.calls[0][0])).toContain('hgeohnor2025-v1.bin');

    // O HG25 é lido pelo sniff do parseGeo1Grid e exposto na API histórica.
    const sp = grid.sample(-23.5505, -46.6333);
    const legacySp = model.sample(-23.5505, -46.6333);
    expect(sp).not.toBeNull();
    expect(legacySp).not.toBeNull();
    expect(Object.is(Math.fround(sp!.zeta), Math.fround(legacySp!.zeta))).toBe(true);
    expect(sp!.sigma).toBe(legacySp!.sigma);
    expect(sp!.modelo).toBe('hgeoHNOR2025_IMBITUBA');
    // Halo do polígono Santana: o HG25 devolve null e o GEO1 também.
    expect(grid.sample(-1.658, -53.078)).toBeNull();

    warn.mockRestore();
  });

  it('corrupção do .geo1 vira erro de integridade, sem fallback silencioso', async () => {
    vi.resetModules();
    const { loadHgeohnorGrid: load } = await import('../hgeohnor2025Loader');
    const corrupted = geo1Buffer.slice(0);
    new Uint8Array(corrupted)[corrupted.byteLength - 1] ^= 0xff;
    const requested: string[] = [];

    const fakeFetch: HgeohnorFetch = (input) => {
      requested.push(requestUrl(input));
      return Promise.resolve(new Response(corrupted, { status: 200 }));
    };

    await expect(load(fakeFetch)).rejects.toMatchObject({
      name: 'GeoidGridError',
      reason: 'integrity',
    });
    await expect(load(fakeFetch)).rejects.toThrow(/sha256 .* ≠ .* do manifesto/);
    // Nenhum pedido ao `.bin`: corrupção não é indisponibilidade de rede.
    expect(requested.every((url) => url.includes('br-hgeohnor2025-v1.geo1'))).toBe(true);
  });

  it('os dois caminhos falhando compõem GEO1 + fallback HG25 no erro final', async () => {
    vi.resetModules();
    const { loadHgeohnorGrid: load } = await import('../hgeohnor2025Loader');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const fakeFetch: HgeohnorFetch = (input) => {
      const url = requestUrl(input);
      if (url.endsWith(`/${HGEOHNOR2025_GRID_INFO.url}`)) {
        return Promise.resolve(new Response('geo1 fora', { status: 500 }));
      }
      return Promise.resolve(new Response('hg25 fora', { status: 503 }));
    };

    const failure = load(fakeFetch);
    await expect(failure).rejects.toMatchObject({ name: 'GeoidGridError', reason: 'fetch' });
    await expect(failure).rejects.toThrow(/GEO1: .*HTTP 500/);
    await expect(failure).rejects.toThrow(/fallback HG25: .*HTTP 503/);

    warn.mockRestore();
  });
});
