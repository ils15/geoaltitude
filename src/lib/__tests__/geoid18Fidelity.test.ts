/**
 * S7 — gate G1 (fidelidade) do candidato GEOID18 (CONUS).
 *
 * O candidato `public/geoid/candidates/us-geoid18-2019.geo1` é gerado por
 * `node scripts/build-geoid-grid.mjs --build us-geoid18 --write` a partir do
 * `g2018u0.bin` oficial do NGS (1′), decimado a 2′ por média de 4 vizinhos e
 * quantizado em int16 cm. Este teste compara o artefato com a **grade-fonte
 * 2′ decimada**:
 *
 *   - 520 nós pseudoaleatórios com semente fixa + 20 nós exatos (540 no total),
 *     comparados com a amostra derivada da fonte em
 *     `fixtures/geoid18-decimated-samples.json` (committed: o binário de 34 MB
 *     vive em `scripts/.cache/` e não entra no repositório nem no CI);
 *   - quando a fonte está em cache, a decimação é recalculada do zero e os
 *     2.145.121 nós são conferidos um a um (prova de que a amostra não apodreceu).
 *
 * Teto do gate: `max |Δ| ≤ 1,0 cm` e `P95 ≤ 0,6 cm`. O erro observado é só o da
 * quantização int16 (≤ 0,5 cm); o viés da média 2×2 é registrado no manifesto
 * (`gate.smoothingMaxCm`) e não entra neste gate.
 *
 * G2 (paridade) não existe: não há oráculo independente confirmado, então o
 * manifesto declara `verification: 'fidelity-only'` e o modelo não ganha selo
 * "oficial".
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseGeo1Grid } from '../geo1Grid';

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
  maskBytes(): Uint8Array;
}

interface FormatParsed {
  readonly models: ReadonlyArray<{ readonly id: string; readonly quantity: string; readonly heightType: string }>;
  readonly grids: readonly FormatGrid[];
  readonly strings: readonly string[];
}

interface FormatModule {
  readGeo1(input: ArrayBuffer | Uint8Array): FormatParsed;
  sha256Hex(input: ArrayBuffer | Uint8Array): string;
}

interface SourceGrid {
  readonly width: number;
  readonly height: number;
  readonly lat0: number;
  readonly lon0: number;
  readonly latStep: number;
  readonly lonStep: number;
  readonly values: Float32Array;
}

interface DecimatedGrid {
  readonly width: number;
  readonly height: number;
  readonly nodes: number;
  readonly validNodes: number;
  readonly values: Float64Array;
  readonly maskBits: Uint8Array;
}

interface UsModule {
  readonly US_SOURCE_BIN: string;
  readonly US_SOURCE_SHA256: string;
  readonly US_GEO1_FILE: string;
  parseNgsSource(buffer: Buffer): SourceGrid;
  decimateGrid(source: SourceGrid): DecimatedGrid;
  readSource(): Buffer;
}

interface FixtureSample {
  readonly kind: 'node' | 'random';
  readonly i: number;
  readonly j: number;
  readonly n: number;
}

interface Fixture {
  readonly model: string;
  readonly source: { readonly arquivo: string; readonly url: string; readonly bytes: number; readonly sha256: string };
  readonly decimation: { readonly factor: number; readonly rule: string };
  readonly gate: { readonly maxCm: number; readonly p95Cm: number };
  readonly grid: {
    readonly width: number;
    readonly height: number;
    readonly lat0: number;
    readonly lon0: number;
    readonly latStep: number;
    readonly lonStep: number;
  };
  readonly samples: readonly FixtureSample[];
}

interface Manifest {
  readonly format: string;
  readonly formatVersion: number;
  readonly arquivo: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly binaryId: string;
  readonly verification: string;
  readonly modelDate: string;
  readonly sourceSha256: string;
  readonly sourceBytes: number;
  readonly license: {
    readonly id: string;
    readonly url: string;
    readonly text: string;
    readonly redistribution: string;
  };
  readonly modelo: {
    readonly id: string;
    readonly quantity: string;
    readonly heightType: string;
    readonly datum: string;
    readonly kernel: string;
  };
  readonly dims: {
    readonly nodes: number;
    readonly width: number;
    readonly height: number;
    readonly nosValidos: number;
  };
  readonly buildParams: { readonly orientation: number; readonly decimation: { readonly rule: string } };
  readonly gate: {
    readonly id: string;
    readonly maxCm: number;
    readonly p95Cm: number;
    readonly maxToleranceCm: number;
    readonly p95ToleranceCm: number;
    readonly status: string;
  };
  readonly gateG2: { readonly status: string };
}

const CANDIDATE_PATH = 'public/geoid/candidates/us-geoid18-2019.geo1';
const MANIFEST_PATH = 'public/geoid/candidates/us-geoid18-2019.json';
const FIXTURE_PATH = 'src/lib/__tests__/fixtures/geoid18-decimated-samples.json';
const LICENSE_TEXT =
  'Information presented on this website is considered public information and may be distributed or copied, ' +
  'unless specifically noted otherwise.';

const format = (await import('../../../scripts/geoid/format.mjs')) as unknown as FormatModule;
const us = (await import('../../../scripts/geoid/us-geoid18.mjs')) as unknown as UsModule;

const candidate = readFileSync(CANDIDATE_PATH);
const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as Manifest;
const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as Fixture;

const parsed = format.readGeo1(candidate);
const grid = parsed.grids[0];
const appModel = parseGeo1Grid(
  candidate.buffer.slice(candidate.byteOffset, candidate.byteOffset + candidate.byteLength)
);

/** Mesma escala que o leitor lê do descritor (`scale` é f32 no arquivo). */
const scale = Math.fround(0.01);

function nodeValue(raw: Int16Array, width: number, i: number, j: number): number {
  return raw[i * width + j] * scale;
}

function percentile(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}

/** max/P95 de um `Float64Array` grande sem espalhar 2 milhões de argumentos. */
function largeStats(values: Float64Array): { max: number; p95: number } {
  const sorted = values.slice().sort();
  let max = 0;
  for (let index = 0; index < values.length; index += 1) {
    if (values[index] > max) max = values[index];
  }
  return { max, p95: sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] };
}

function diffsCm(samples: readonly FixtureSample[], raw: Int16Array, width: number): number[] {
  return samples.map((sample) => Math.abs(nodeValue(raw, width, sample.i, sample.j) - sample.n) * 100);
}

function describeDiffs(label: string, diffs: readonly number[]): string {
  const worst = [...diffs].sort((left, right) => right - left).slice(0, 5);
  return `${label}: n=${diffs.length}, max=${Math.max(...diffs).toFixed(4)} cm, P95=${percentile(diffs, 0.95).toFixed(4)} cm, piores=${worst.join(', ')}`;
}

describe('GEOID18 CONUS — candidato GEO1 (S7)', () => {
  it('o artefato publicado é o build do manifesto e carrega a proveniência da fonte', () => {
    expect(candidate.byteLength).toBe(manifest.bytes);
    expect(format.sha256Hex(candidate)).toBe(manifest.sha256);
    expect(manifest.format).toBe('GEO1');
    expect(manifest.formatVersion).toBe(1);
    expect(manifest.arquivo).toBe('us-geoid18-2019.geo1');
    expect(manifest.binaryId).toBe('geoid18');
    expect(manifest.modelo.id).toBe('geoid18');
    expect(manifest.modelo.quantity).toBe('N');
    expect(manifest.modelo.heightType).toBe('ORTHO');
    expect(manifest.modelo.datum).toBe('NAD83(2011)/NAVD88');
    expect(manifest.modelo.kernel).toBe('BICUBIC_LOCAL');
    expect(manifest.modelDate).toBe('2019-11-25');
    expect(manifest.sourceSha256).toBe('66cf840fc1e7b01e8231f3588cab499d0ae72756fa0668db38caad9a3014dc91');
    expect(manifest.sourceBytes).toBe(34297008);
    expect(manifest.sourceSha256).toBe(fixture.source.sha256);
  });

  it('declara licença NOAA/NOS verificada, mas nenhum selo de paridade (G2 não executado)', () => {
    expect(manifest.license.id).toBe('US-GOV-PUBLIC');
    expect(manifest.license.url).toBe('https://oceanservice.noaa.gov/disclaimer.html');
    expect(manifest.license.text).toBe(LICENSE_TEXT);
    expect(manifest.license.redistribution).toBe('verified');
    expect(manifest.verification).toBe('fidelity-only');
    expect(manifest.gateG2.status).toBe('not-run');
    expect(parsed.strings).toContain('verificacao=fidelity-only');
  });

  it('é uma grade 2′ CONUS int16 cm, row0-sul, com máscara e eixo alinhado à fonte', () => {
    expect(parsed.grids).toHaveLength(1);
    expect(grid.id).toBe('CONUS');
    expect(grid.dtype).toBe('INT16');
    expect(grid.orientation).toBe('ROW0_SOUTH');
    expect(grid.width).toBe(2101);
    expect(grid.height).toBe(1021);
    expect(grid.nodes).toBe(2145121);
    expect(manifest.dims.nodes).toBe(grid.nodes);
    expect(manifest.dims.nosValidos).toBe(2145121);
    expect(manifest.buildParams.orientation).toBe(0);
    expect(grid.scale).toBe(Math.fround(0.01));
    expect(grid.offset).toBe(0);
    expect(grid.maskBytes().byteLength).toBe(Math.ceil(grid.nodes / 8));
    // 2′ exato e origem 24 N / 130 W (fonte: 24 N / 230 E normalizado).
    expect(manifest.buildParams.decimation.rule).toBe('mean-4-clamped');
    expect(fixture.grid.lat0).toBe(24);
    expect(fixture.grid.lon0).toBe(-130);
    expect(fixture.grid.latStep).toBeCloseTo(1 / 30, 15);
    expect(fixture.grid.lonStep).toBeCloseTo(1 / 30, 15);
    expect(24 + (grid.height - 1) * fixture.grid.latStep).toBeCloseTo(58, 9);
    expect(-130 + (grid.width - 1) * fixture.grid.lonStep).toBeCloseTo(-60, 9);
  });

  it('G1: 520 aleatórios + 20 nós exatos dentro de max ≤ 1,0 cm e P95 ≤ 0,6 cm', () => {
    expect(fixture.samples).toHaveLength(540);
    expect(fixture.samples.filter((sample) => sample.kind === 'node')).toHaveLength(20);
    expect(fixture.samples.filter((sample) => sample.kind === 'random')).toHaveLength(520);
    expect(fixture.gate).toEqual({ maxCm: 1, p95Cm: 0.6 });

    const raw = grid.rawValues();
    const diffs = diffsCm(fixture.samples, raw, grid.width);
    const worst = Math.max(...diffs);
    const p95 = percentile(diffs, 0.95);

    expect(worst, describeDiffs('G1', diffs)).toBeLessThanOrEqual(1.0);
    expect(p95, describeDiffs('G1', diffs)).toBeLessThanOrEqual(0.6);
    // A quantização int16 cm não consegue passar de ~0,5 cm + borda f32 da escala.
    expect(worst).toBeLessThanOrEqual(0.51);
    // O manifesto registra o mesmo gate medido sobre os 2.145.121 nós.
    expect(manifest.gate.id).toBe('G1');
    expect(manifest.gate.status).toBe('pass');
    expect(manifest.gate.maxCm).toBeCloseTo(0.5001, 4);
    expect(manifest.gate.p95Cm).toBeCloseTo(0.475, 3);
  });

  it('os 20 nós exatos devolvem o mesmo valor pelo leitor que o app usa', () => {
    const raw = grid.rawValues();
    const diffs: string[] = [];
    for (const sample of fixture.samples.filter((entry) => entry.kind === 'node')) {
      const lat = fixture.grid.lat0 + sample.i * fixture.grid.latStep;
      const lon = fixture.grid.lon0 + sample.j * fixture.grid.lonStep;
      const value = appModel.sample('geoid18', lat, lon);
      const expected = nodeValue(raw, grid.width, sample.i, sample.j);
      if (!value) {
        diffs.push(`(${sample.i}, ${sample.j}) sem cobertura`);
        continue;
      }
      if (Math.abs(value.value - expected) > 1e-9) {
        diffs.push(`(${sample.i}, ${sample.j}) app=${value.value} geo1=${expected}`);
      }
      if (value.quantity !== 'N' || value.heightType !== 'ORTHO' || value.gridId !== 'CONUS') {
        diffs.push(`(${sample.i}, ${sample.j}) metadados ${value.quantity}/${value.heightType}/${value.gridId}`);
      }
    }
    expect(diffs).toEqual([]);
  });

  it('é candidato: `candidates/` não está no includeAssets nem é referenciado pelo app', () => {
    const viteConfig = readFileSync('vite.config.ts', 'utf8');
    expect(viteConfig).not.toMatch(/geoid\/candidates\//);
    expect(viteConfig).not.toContain('us-geoid18');

    const offenders: string[] = [];
    for (const entry of readdirSync('src', { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
      const path = join(entry.parentPath ?? 'src', entry.name);
      if (path.includes('__tests__')) continue;
      const source = readFileSync(path, 'utf8');
      if (source.includes('us-geoid18-2019') || source.includes('geoid/candidates/')) offenders.push(path);
    }
    expect(offenders).toEqual([]);
  });
});

const hasSource = existsSync(us.US_SOURCE_BIN);

describe.skipIf(!hasSource)('GEOID18 CONUS — decimação conferida contra a fonte 1′ (local)', () => {
  it('recalcula a grade 2′ do binário NGS e confere os 2.145.121 nós contra o .geo1', () => {
    const source = us.parseNgsSource(readFileSync(us.US_SOURCE_BIN));
    const decimated = us.decimateGrid(source);
    const raw = grid.rawValues();

    expect(decimated.width).toBe(grid.width);
    expect(decimated.height).toBe(grid.height);
    expect(decimated.validNodes).toBe(2145121);

    const errors = new Float64Array(decimated.nodes);
    const nodes: string[] = [];
    for (let i = 0; i < decimated.height; i += 1) {
      const row0 = 2 * i;
      const row1 = Math.min(row0 + 1, source.height - 1);
      for (let j = 0; j < decimated.width; j += 1) {
        const col0 = 2 * j;
        const col1 = Math.min(col0 + 1, source.width - 1);
        const mean =
          (source.values[row0 * source.width + col0] +
            source.values[row0 * source.width + col1] +
            source.values[row1 * source.width + col0] +
            source.values[row1 * source.width + col1]) /
          4;
        const node = i * decimated.width + j;
        if (Math.abs(mean - decimated.values[node]) > 0) {
          nodes.push(`${i},${j}`);
        }
        errors[node] = Math.abs(nodeValue(raw, grid.width, i, j) - mean) * 100;
      }
    }

    // A decimação do módulo e a recomputação independente batem nó a nó.
    expect(nodes).toEqual([]);
    // A amostra commitada reflete a fonte (nenhum valor editado à mão).
    const fixtureDiffs = fixture.samples.filter(
      (sample) => Math.abs(decimated.values[sample.i * decimated.width + sample.j] - sample.n) > 1e-12
    );
    expect(fixtureDiffs).toEqual([]);

    const stats = largeStats(errors);
    const report = `fonte: max=${stats.max.toFixed(4)} cm, P95=${stats.p95.toFixed(4)} cm`;
    expect(stats.max, report).toBeLessThanOrEqual(1.0);
    expect(stats.p95, report).toBeLessThanOrEqual(0.6);
  });
});
