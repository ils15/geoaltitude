/**
 * GATE de paridade — grade local HG25 contra a API oficial do IBGE.
 *
 * A fixture `fixtures/hgeohnor2025-parity.json` é gerada por
 * `scripts/fetch-hgeohnor2025-parity-fixtures.mjs` e contém ζ/σ **da API**
 * (3 decimais, como ela devolve) para uma amostra estratificada (≥ 120 pontos).
 *
 * Critérios bloqueantes (se qualquer um falhar, a feature NÃO é publicada):
 *   - cobertura correta em 100% das amostras (inclusive `fora_grid`);
 *   - max |Δζ| ≤ 2 cm e P95 |Δζ| ≤ 1 cm contra a API;
 *   - σ local dentro de ±5 cm do `incerteza` da API.
 *
 * A tolerância não é relaxada e nenhuma amostra é removida para "ficar verde".
 * Em falha, a mensagem lista os 5 piores pontos (lat, lon, ζ API, ζ local, Δ, modelo).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseHgeohnorGrid, type HgeohnorGridModel } from '../hgeohnor2025Grid';

const BIN_PATH = 'public/geoid/hgeohnor2025-v1.bin';
const FIXTURE_PATH = 'src/lib/__tests__/fixtures/hgeohnor2025-parity.json';

const MAX_DELTA_M = 0.02;
const P95_DELTA_M = 0.01;
const MAX_SIGMA_DELTA_CM = 5;
const MIN_SAMPLES = 120;

interface ParitySample {
  readonly lat: number;
  readonly lon: number;
  readonly zeta: number | null;
  readonly incerteza: number | null;
  readonly modelo: string;
  readonly estrato: string;
  readonly ponto?: string;
}

interface ParityFixture {
  readonly capturedAt: string;
  readonly api: string;
  readonly amostras: readonly ParitySample[];
}

interface ParityRow {
  readonly sample: ParitySample;
  readonly zetaApi: number;
  readonly zetaLocal: number;
  readonly delta: number;
  readonly sigmaLocal: number;
  readonly sigmaApiCm: number;
  readonly sigmaDeltaCm: number;
}

const fixture = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as ParityFixture;
const model: HgeohnorGridModel = parseHgeohnorGrid(readFileSync(BIN_PATH).buffer);

function percentile95(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length, Math.max(1, Math.ceil(sorted.length * 0.95)));
  return sorted[rank - 1] ?? 0;
}

function signed(value: number, digits: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(digits)}`;
}

function formatWorst(rows: readonly ParityRow[], count = 5): string {
  return [...rows]
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, count)
    .map(
      (row) =>
        `  ${row.sample.estrato.padEnd(16)} lat=${row.sample.lat.toFixed(6)} lon=${row.sample.lon.toFixed(6)} ` +
        `ζ API=${row.zetaApi.toFixed(3)} ζ local=${row.zetaLocal.toFixed(6)} Δ=${signed(row.delta, 4)} m ` +
        `modelo=${row.sample.modelo}${row.sample.ponto ? ` [${row.sample.ponto}]` : ''}`
    )
    .join('\n');
}

function formatStratumTable(): string {
  const strata = new Map<string, { n: number; values: number; deltas: number[]; fora: number }>();
  for (const sample of fixture.amostras) {
    const entry = strata.get(sample.estrato) ?? { n: 0, values: 0, deltas: [], fora: 0 };
    entry.n += 1;
    if (sample.modelo === 'fora_grid') {
      entry.fora += 1;
    } else {
      const local = model.sample(sample.lat, sample.lon);
      if (local && sample.zeta !== null) {
        entry.values += 1;
        entry.deltas.push(Math.abs(local.zeta - sample.zeta));
      }
    }
    strata.set(sample.estrato, entry);
  }

  const lines = ['', 'Paridade hgeoHNOR2025 — fixture vs grade local (ζ em metros)', ''];
  lines.push('estrato              n  com valor    max Δ      P95 Δ');
  for (const [estrato, entry] of strata) {
    const max = entry.deltas.length > 0 ? Math.max(...entry.deltas) : null;
    const p95 = entry.deltas.length > 0 ? percentile95(entry.deltas) : null;
    lines.push(
      `${estrato.padEnd(18)} ${String(entry.n).padStart(3)} ${String(entry.values).padStart(9)}   ` +
        `${max === null ? '—' : max.toFixed(4).padStart(8)}   ${p95 === null ? '—' : p95.toFixed(4).padStart(8)}`
    );
  }
  return lines.join('\n');
}

function buildRows(): ParityRow[] {
  const rows: ParityRow[] = [];
  for (const sample of fixture.amostras) {
    if (sample.modelo === 'fora_grid') continue;
    if (sample.zeta === null || sample.incerteza === null) {
      throw new Error(
        `Fixture inconsistente: amostra "${sample.ponto ?? ''}" (${sample.lat}, ${sample.lon}) tem ` +
          `modelo ${sample.modelo} mas ζ/incerteza nulos.`
      );
    }
    const local = model.sample(sample.lat, sample.lon);
    if (!local) {
      throw new Error(
        `Cobertura divergente: a API devolveu ${sample.modelo} para ` +
          `(${sample.lat}, ${sample.lon}), mas a grade local não tem valor. A amostra não pode ser ignorada.`
      );
    }
    const sigmaApiCm = sample.incerteza * 100;
    rows.push({
      sample,
      zetaApi: sample.zeta,
      zetaLocal: local.zeta,
      delta: local.zeta - sample.zeta,
      sigmaLocal: local.sigma,
      sigmaApiCm,
      sigmaDeltaCm: local.sigma - sigmaApiCm,
    });
  }
  return rows;
}

describe('gate de paridade hgeoHNOR2025 (fixture oficial vs grade offline)', () => {
  it('a fixture cobre o mínimo exigido (≥ 120 amostras) e é datada', () => {
    expect(fixture.api).toBe('https://servicodados.ibge.gov.br/api/v1/hgeohnor/pontos');
    expect(fixture.amostras.length).toBeGreaterThanOrEqual(MIN_SAMPLES);
    expect(Number.isNaN(Date.parse(fixture.capturedAt))).toBe(false);
  });

  it('cobertura: 100% das amostras reproduzem `modelo`/`fora_grid` da API', () => {
    const failures: string[] = [];

    for (const sample of fixture.amostras) {
      const coverage = model.coverage(sample.lat, sample.lon);
      const local = model.sample(sample.lat, sample.lon);
      const label = `lat=${sample.lat.toFixed(6)} lon=${sample.lon.toFixed(6)} [${sample.ponto ?? sample.estrato}]`;

      if (sample.modelo === 'fora_grid') {
        // Cobertura é asserção de ausência: sample null E coverage 'fora'.
        if (coverage !== 'fora') failures.push(`${label}: API=fora_grid, grade local=${coverage}`);
        if (local !== null) failures.push(`${label}: API=fora_grid, grade local devolveu ζ=${local.zeta}`);
        continue;
      }

      const expectedCoverage = sample.modelo.endsWith('_SANTANA') ? 'SANTANA' : 'IMBITUBA';
      if (coverage !== expectedCoverage) {
        failures.push(`${label}: API=${sample.modelo} (${expectedCoverage}), grade local=${coverage}`);
      }
      if (local === null) {
        failures.push(`${label}: API=${sample.modelo}, grade local sem valor`);
      } else if (local.modelo !== sample.modelo) {
        failures.push(`${label}: API=${sample.modelo}, grade local=${local.modelo}`);
      }
    }

    expect(
      failures.slice(0, 5),
      `Cobertura divergente em ${failures.length}/${fixture.amostras.length} amostras (mostrando até 5):\n` +
        failures.slice(0, 5).join('\n')
    ).toEqual([]);
    expect(failures, 'Cobertura deve bater em 100% das amostras.').toHaveLength(0);
  });

  it('valores: max |Δ| ≤ 2 cm, P95 |Δ| ≤ 1 cm e σ dentro de ±5 cm da API', () => {
    const rows = buildRows();
    const deltas = rows.map((row) => Math.abs(row.delta));
    const max = deltas.length > 0 ? Math.max(...deltas) : 0;
    const p95 = percentile95(deltas);
    const sigmaFailures = rows.filter((row) => Math.abs(row.sigmaDeltaCm) > MAX_SIGMA_DELTA_CM);

    // Todo diagnóstico vai para o log do teste (não substitui as asserções).
    console.log(formatStratumTable());
    console.log(
      `\nGlobal: n=${rows.length} | max |Δ|=${max.toFixed(4)} m | P95 |Δ|=${p95.toFixed(4)} m | ` +
        `pior σ: ${Math.max(...rows.map((row) => Math.abs(row.sigmaDeltaCm))).toFixed(2)} cm`
    );
    console.log(`\n5 piores pontos:\n${formatWorst(rows)}`);

    expect(
      max,
      `max |Δζ| excedeu ${MAX_DELTA_M} m (${max.toFixed(4)} m). 5 piores:\n${formatWorst(rows)}`
    ).toBeLessThanOrEqual(MAX_DELTA_M);
    expect(
      p95,
      `P95 |Δζ| excedeu ${P95_DELTA_M} m (${p95.toFixed(4)} m). 5 piores:\n${formatWorst(rows)}`
    ).toBeLessThanOrEqual(P95_DELTA_M);

    const sigmaReport = sigmaFailures
      .sort((a, b) => Math.abs(b.sigmaDeltaCm) - Math.abs(a.sigmaDeltaCm))
      .slice(0, 5)
      .map(
        (row) =>
          `  lat=${row.sample.lat.toFixed(6)} lon=${row.sample.lon.toFixed(6)} ` +
          `σ local=${row.sigmaLocal} cm σ API=${row.sigmaApiCm.toFixed(2)} cm ` +
          `Δσ=${signed(row.sigmaDeltaCm, 2)} cm [${row.sample.ponto ?? row.sample.estrato}]`
      )
      .join('\n');
    expect(
      sigmaFailures.length,
      `σ fora de ±${MAX_SIGMA_DELTA_CM} cm em ${sigmaFailures.length}/${rows.length} amostras (mostrando até 5):\n${sigmaReport}`
    ).toBe(0);
  });
});
