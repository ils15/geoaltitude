/**
 * S8a — gate G1 do candidato NZGeoid2016 (LINZ) sem depender do SID de 38 MB.
 *
 * A referência é a **fonte decimada 2′** (row0 norte), congelada em
 * `fixtures/nzgeoid2016-decimated-samples.json` por
 * `node scripts/build-geoid-grid.mjs --build nz-nzgeoid2016 --write`:
 *
 *   - 520 pontos aleatórios (seed fixa) em 160–180°E e 180–170°W;
 *   - 30 nós exatos (cantos, costura e diagonais);
 *   - 20 pontos no antimeridiano (10 latitudes × 179,9°E/179,9°W).
 *
 * O teste lê o `.geo1` publicado e amostra pelo **leitor do app**
 * (`parseGeo1Grid`), então cobre também o enrolamento de longitude de uma
 * grade orientation 0 que cruza o antimeridiano. O gate exige
 * `max |Δ| ≤ 1,0 cm` e `P95 ≤ 0,6 cm`; a separação entre lados prova que não
 * há espelhamento e 180°/-180° precisam cair no mesmo nó.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseGeo1Grid } from '../geo1Grid';

const MODEL_ID = 'nzgeoid2016';
const GRID_ID = 'NZ';
const ARTIFACT_PATH = 'public/geoid/candidates/nz-nzgeoid2016.geo1';
const MANIFEST_PATH = 'public/geoid/candidates/nz-nzgeoid2016.json';
const FIXTURE_PATH = 'src/lib/__tests__/fixtures/nzgeoid2016-decimated-samples.json';

const MAX_DELTA_M = 0.01;
const P95_DELTA_M = 0.006;

interface SamplePoint {
  readonly lat: number;
  readonly lon: number;
  readonly expected: number;
}

interface ExactNode extends SamplePoint {
  readonly row: number;
  readonly col: number;
}

interface SeamPoint extends SamplePoint {
  readonly mirrorLon: number;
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
    readonly lat0: number;
    readonly lon0: number;
    readonly latStep: number;
    readonly lonStep: number;
  };
  readonly points: readonly SamplePoint[];
  readonly nodes: readonly ExactNode[];
  readonly seam: readonly SeamPoint[];
}

const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as {
  readonly bytes: number;
  readonly sha256: string;
  readonly binaryId: string;
  readonly verification: string;
};
const buffer = readFileSync(ARTIFACT_PATH);
const model = parseGeo1Grid(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as FidelityFixture;

function valueAt(lat: number, lon: number): number {
  const sample = model.sample(MODEL_ID, lat, lon);
  expect(sample, `sem amostra em ${lat},${lon}`).not.toBeNull();
  return sample?.value ?? Number.NaN;
}

function deltaCm(point: SamplePoint): number {
  return Math.abs(valueAt(point.lat, point.lon) - point.expected) * 100;
}

function percentile(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
}

describe('NZGeoid2016 — candidato GEO1', () => {
  it('bytes e sha256 batem com o manifesto', () => {
    expect(buffer.byteLength).toBe(manifest.bytes);
    expect(createHash('sha256').update(buffer).digest('hex')).toBe(manifest.sha256);
    expect(manifest.binaryId).toBe(MODEL_ID);
    expect(manifest.verification).toBe('fidelity-only');
  });

  it('descritor: grade NZ, 2′, int16 cm, orientation 0 e row0 sul', () => {
    expect(model.models).toHaveLength(1);
    expect(model.grids).toHaveLength(1);

    const grid = model.grids[0];
    expect(grid.id).toBe(GRID_ID);
    expect(grid.orientation).toBe('ROW0_SOUTH');
    expect(grid.dtype).toBe('INT16');
    expect(grid.quantity).toBe('ZETA');
    expect(grid.width).toBe(901);
    expect(grid.height).toBe(1051);
    expect(grid.lat0).toBeCloseTo(-60, 12);
    expect(grid.lon0).toBe(160);
    expect(grid.latStep).toBeCloseTo(2 / 60, 12);
    expect(grid.lonStep).toBeCloseTo(2 / 60, 12);
    expect(grid.scale).toBeCloseTo(0.01, 8);

    const attribution = model.attribution(MODEL_ID);
    expect(attribution?.provider).toContain('Toitū Te Whenua');
    expect(attribution?.licenseId).toBe('CC_BY_4_0');
    expect(model.models[0].datum).toBe('NZVD2016');
    expect(model.models[0].heightType).toBe('NORMAL');
    expect(model.models[0].quantity).toBe('ZETA');
  });

  it('G1: 520 pontos aleatórios contra a fonte decimada (max 1,0 cm / P95 0,6 cm)', () => {
    expect(fixture.modelId).toBe(MODEL_ID);
    expect(fixture.points).toHaveLength(520);
    expect(fixture.limits.maxDeltaCm).toBe(1);
    expect(fixture.limits.p95DeltaCm).toBe(0.6);

    const deltas = fixture.points.map(deltaCm);
    expect(Math.max(...deltas)).toBeLessThanOrEqual(MAX_DELTA_M * 100);
    expect(percentile(deltas, 0.95)).toBeLessThanOrEqual(P95_DELTA_M * 100);
  });

  it('G1: 30 nós exatos (cantos e costura) contra a fonte decimada', () => {
    expect(fixture.nodes).toHaveLength(30);
    for (const node of fixture.nodes) {
      expect(deltaCm(node), `nó ${node.row},${node.col}`).toBeLessThanOrEqual(MAX_DELTA_M * 100);
    }
  });

  it('antimeridiano: 20 pontos, 180° == -180° e sem espelhamento', () => {
    expect(fixture.seam).toHaveLength(20);

    for (const point of fixture.seam) {
      expect(deltaCm(point), `lado correto ${point.lat},${point.lon}`).toBeLessThanOrEqual(MAX_DELTA_M * 100);
      // Se houvesse espelhamento, o valor em `lon` seria o do lado oposto.
      const mirrorDistance = Math.abs(valueAt(point.lat, point.lon) - valueAt(point.lat, point.mirrorLon));
      expect(mirrorDistance, `espelho ${point.lat},${point.mirrorLon}`).toBeGreaterThan(MAX_DELTA_M);
    }

    for (const lat of [-25, -35, -45, -55, -60]) {
      expect(valueAt(lat, 180)).toBe(valueAt(lat, -180));
    }
  });
});
