/**
 * Gate G1 do candidato AUSGeoid2020 (Geoscience Australia) sem depender do GSB
 * de 247 MB.
 *
 * A referência é a **fonte decimada 4′** (`mean-valid-4-clamped`, sentinela
 * −999 de mar aberto preservado na máscara), congelada em
 * `fixtures/au-ausgeoid2020-decimated-samples.json` por
 * `node scripts/build-geoid-grid.mjs --build au-ausgeoid2020 --write`:
 *
 *   - 600 pontos aleatórios (seed fixa) ancorados em células com os quatro
 *     cantos válidos, comparados pelo **leitor do app** (`parseGeo1Grid`);
 *   - 30 nós exatos (leitura direta, sem interpolar a máscara);
 *   - 20 nós de costa, com o valor do nó e o vizinho inválido conferido nos
 *     dois lados (recorte onshore/offshore);
 *   - máscara: contagem de nós válidos igual à fonte decimada.
 *
 * Teto do gate: `max |Δ| ≤ 1,5 cm` e `P95 ≤ 0,8 cm` (quantização int16 cm +
 * média 4×4), sem oráculo independente — `verification: 'fidelity-only'`.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseGeo1Grid } from '../geo1Grid';

const MODEL_ID = 'ausgeoid2020';
const GRID_ID = 'AUS';
const ARTIFACT_PATH = 'public/geoid/candidates/au-ausgeoid2020.geo1';
const MANIFEST_PATH = 'public/geoid/candidates/au-ausgeoid2020.json';
const FIXTURE_PATH = 'src/lib/__tests__/fixtures/au-ausgeoid2020-decimated-samples.json';

const MAX_DELTA_CM = 1.5;
const P95_DELTA_CM = 0.8;

interface FormatGrid {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly dtype: string;
  readonly orientation: string;
  readonly scale: number;
  readonly offset: number;
  readonly nodes: number;
  rawValues(): Int16Array;
  isValid(node: number): boolean;
}

interface FormatModule {
  readGeo1(input: ArrayBuffer | Uint8Array): { readonly grids: readonly FormatGrid[] };
  sha256Hex(input: ArrayBuffer | Uint8Array): string;
}

interface SamplePoint {
  readonly lat: number;
  readonly lon: number;
  readonly expected: number;
}

interface ExactNode extends SamplePoint {
  readonly row: number;
  readonly col: number;
}

interface CoastNode extends ExactNode {
  readonly invalidNeighbors: readonly { readonly lat: number; readonly lon: number }[];
}

interface FidelityFixture {
  readonly version: number;
  readonly modelId: string;
  readonly gridId: string;
  readonly reference: string;
  readonly seed: string;
  readonly limits: { readonly maxDeltaCm: number; readonly p95DeltaCm: number };
  readonly grid: {
    readonly width: number;
    readonly height: number;
    readonly nodes: number;
    readonly validNodes: number;
    readonly lat0: number;
    readonly lon0: number;
    readonly latStep: number;
    readonly lonStep: number;
  };
  readonly points: readonly SamplePoint[];
  readonly nodes: readonly ExactNode[];
  readonly coast: readonly CoastNode[];
}

const format = (await import('../../../scripts/geoid/format.mjs')) as unknown as FormatModule;

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as {
  readonly bytes: number;
  readonly sha256: string;
  readonly binaryId: string;
  readonly verification: string;
  readonly modelDate: string;
  readonly license: { readonly id: string; readonly url: string; readonly attribution: string };
  readonly dims: {
    readonly nodes: number;
    readonly nosValidos: number;
    readonly width: number;
    readonly height: number;
  };
  readonly gate: { readonly status: string; readonly maxToleranceCm: number; readonly p95ToleranceCm: number };
};
const buffer = readFileSync(ARTIFACT_PATH);
const model = parseGeo1Grid(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as FidelityFixture;
const parsed = format.readGeo1(buffer);
const raw = parsed.grids[0];

function nodeValue(row: number, col: number): number {
  return raw.rawValues()[row * raw.width + col] * raw.scale + raw.offset;
}

function sampleValue(lat: number, lon: number): number {
  const sample = model.sample(MODEL_ID, lat, lon);
  expect(sample, `sem amostra em ${lat},${lon}`).not.toBeNull();
  return sample?.value ?? Number.NaN;
}

function percentile(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
}

describe('AUSGeoid2020 — candidato GEO1', () => {
  it('bytes e sha256 batem com o manifesto', () => {
    expect(buffer.byteLength).toBe(manifest.bytes);
    expect(format.sha256Hex(buffer)).toBe(manifest.sha256);
    expect(manifest.binaryId).toBe(MODEL_ID);
    expect(manifest.verification).toBe('fidelity-only');
    expect(manifest.modelDate).toBe('2018-02-01');
  });

  it('declara a atribuição CC BY 4.0 exigida pela licença', () => {
    expect(manifest.license.id).toBe('CC-BY-4.0');
    expect(manifest.license.url).toBe('https://www.ga.gov.au/copyright');
    expect(manifest.license.attribution).toContain('Commonwealth of Australia');
    expect(manifest.gate.status).toBe('pass');
    expect(manifest.gate.maxToleranceCm).toBe(MAX_DELTA_CM);
    expect(manifest.gate.p95ToleranceCm).toBe(P95_DELTA_CM);
  });

  it('descritor: grade AUS 4′, int16 cm, row0 sul, SEP/AHD e máscara', () => {
    expect(model.models).toHaveLength(1);
    expect(model.grids).toHaveLength(1);

    const grid = model.grids[0];
    expect(grid.id).toBe(GRID_ID);
    expect(grid.orientation).toBe('ROW0_SOUTH');
    expect(grid.dtype).toBe('INT16');
    expect(grid.quantity).toBe('SEP');
    expect(grid.width).toBe(1215);
    expect(grid.height).toBe(795);
    expect(grid.lat0).toBeCloseTo(-60.983333, 6);
    expect(grid.lon0).toBe(93);
    expect(grid.latStep).toBeCloseTo(4 / 60, 10);
    expect(grid.lonStep).toBeCloseTo(4 / 60, 10);
    expect(grid.scale).toBeCloseTo(0.01, 8);

    expect(model.models[0].heightType).toBe('LOCAL_DATUM');
    expect(model.models[0].datum).toBe('AHD');
    expect(model.attribution(MODEL_ID)?.licenseId).toBe('CC_BY_4_0');
    expect(model.attribution(MODEL_ID)?.provider).toContain('Geoscience Australia');
  });

  it('G1: 600 pontos aleatórios contra a fonte decimada (max 1,5 cm / P95 0,8 cm)', () => {
    expect(fixture.modelId).toBe(MODEL_ID);
    expect(fixture.gridId).toBe(GRID_ID);
    expect(fixture.points).toHaveLength(600);
    expect(fixture.limits).toEqual({ maxDeltaCm: MAX_DELTA_CM, p95DeltaCm: P95_DELTA_CM });

    const deltas = fixture.points.map((point) => Math.abs(sampleValue(point.lat, point.lon) - point.expected) * 100);
    const report = `max=${Math.max(...deltas).toFixed(4)} cm, P95=${percentile(deltas, 0.95).toFixed(4)} cm`;
    expect(Math.max(...deltas), report).toBeLessThanOrEqual(MAX_DELTA_CM);
    expect(percentile(deltas, 0.95), report).toBeLessThanOrEqual(P95_DELTA_CM);
  });

  it('G1: 30 nós exatos contra a fonte decimada', () => {
    expect(fixture.nodes).toHaveLength(30);
    for (const node of fixture.nodes) {
      const nodeIndex = node.row * raw.width + node.col;
      expect(raw.isValid(nodeIndex), `nó ${node.row},${node.col} mascarado`).toBe(true);
      const deltaCm = Math.abs(nodeValue(node.row, node.col) - node.expected) * 100;
      expect(deltaCm, `nó ${node.row},${node.col}`).toBeLessThanOrEqual(MAX_DELTA_CM);
    }
  });

  it('costa: 20 nós e o vizinho inválido continua mascarado no artefato', () => {
    expect(fixture.coast).toHaveLength(20);
    for (const node of fixture.coast) {
      const value = Math.abs(nodeValue(node.row, node.col) - node.expected) * 100;
      expect(value, `nó de costa ${node.row},${node.col}`).toBeLessThanOrEqual(MAX_DELTA_CM);
      expect(node.invalidNeighbors.length).toBeGreaterThan(0);
      for (const neighbor of node.invalidNeighbors) {
        // O leitor do app recusa o ponto cujo nó mais próximo está mascarado.
        expect(
          model.coverage(MODEL_ID, neighbor.lat, neighbor.lon),
          `vizinho ${neighbor.lat},${neighbor.lon} não deveria ter cobertura`
        ).toBe(false);
      }
    }
  });

  it('a máscara cobre o mesmo número de nós que a fonte decimada', () => {
    expect(fixture.grid.width).toBe(raw.width);
    expect(fixture.grid.height).toBe(raw.height);
    expect(fixture.grid.nodes).toBe(raw.nodes);
    expect(fixture.grid.validNodes).toBe(manifest.dims.nosValidos);

    let validNodes = 0;
    for (let node = 0; node < raw.nodes; node += 1) {
      if (raw.isValid(node)) validNodes += 1;
    }
    expect(validNodes).toBe(fixture.grid.validNodes);
  });
});
