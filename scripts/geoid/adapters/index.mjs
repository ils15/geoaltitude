#!/usr/bin/env node
/* global URL -- registry roda no Node, nunca no bundle de browser */
/**
 * Registro dos adapters de fonte da fatia S6.
 *
 * `detectAll` responde "quem reconhece este arquivo e com que evidência" e
 * `selfTest` parseia cada fixture, avalia as assertions de canário e devolve
 * linhas prontas para a tabela do CLI. Nenhum modelo é embarcado aqui.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sampleGrid } from './common.mjs';
import ibgeAsc from './ibge-asc.mjs';
import ngsBin from './ngs-bin.mjs';
import ntv2 from './ntv2.mjs';
import byn from './byn.mjs';
import gtx from './gtx.mjs';
import isgAsc from './isg-asc.mjs';
import linzSid from './linz-sid.mjs';

export const FIXTURES_DIR = fileURLToPath(new URL('../__fixtures__/', import.meta.url));

export const ADAPTERS = Object.freeze([ibgeAsc, ngsBin, ntv2, byn, gtx, isgAsc, linzSid]);

export const ADAPTER_IDS = Object.freeze(ADAPTERS.map((adapter) => adapter.id));

export function adapterById(id) {
  return ADAPTERS.find((adapter) => adapter.id === id) ?? null;
}

/** Roda todos os `sniff` e devolve a evidência de cada adapter. */
export function detectAll(input) {
  return ADAPTERS.map((adapter) => {
    try {
      const result = adapter.sniff ? adapter.sniff(input) : { match: adapter.detect(input), evidence: '' };
      return { id: adapter.id, match: Boolean(result.match), evidence: result.evidence ?? '' };
    } catch (error) {
      return {
        id: adapter.id,
        match: false,
        evidence: error instanceof Error ? error.message : String(error),
      };
    }
  });
}

function evaluate(obtained, assertion) {
  if (assertion.expected === null) return obtained === null;
  if (obtained === null) return false;
  const tolerance = typeof assertion.tol === 'number' ? assertion.tol : 0;
  return Math.abs(obtained - assertion.expected) <= tolerance;
}

function formatNumber(value) {
  if (value === null || value === undefined) return 'null';
  if (Number.isInteger(value)) return String(value);
  return Number(value).toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * Executa o self-test dos adapters.
 *
 * @param {{ only?: string|null }} [options]
 * @returns {{
 *   rows: Array<{ adapter: string, fixture: string, label: string, expected: number|null,
 *                 obtained: number|null, ok: boolean, error?: string }>,
 *   passed: number, total: number, adapters: string[]
 * }}
 */
export function selfTest({ only = null } = {}) {
  const selected = only ? ADAPTERS.filter((adapter) => adapter.id === only) : ADAPTERS;
  if (only && selected.length === 0) {
    return { rows: [], passed: 0, total: 0, adapters: [], unknown: only };
  }

  const rows = [];
  for (const adapter of selected) {
    const fixtures = adapter.fixtures ?? [{ file: adapter.file, assertions: adapter.assertions ?? [] }];
    for (const fixture of fixtures) {
      const fixturePath = join(FIXTURES_DIR, fixture.file);
      if (!existsSync(fixturePath)) {
        rows.push({
          adapter: adapter.id,
          fixture: fixture.file,
          label: '(fixture)',
          expected: null,
          obtained: null,
          ok: false,
          error: `fixture ausente: ${fixturePath}`,
        });
        continue;
      }
      let parsed;
      try {
        const meta = { ...(adapter.meta ?? {}), ...(fixture.meta ?? {}) };
        if (fixture.sigmaFile) meta.sigma = join(FIXTURES_DIR, fixture.sigmaFile);
        parsed = adapter.parse({ path: fixturePath, meta });
      } catch (error) {
        rows.push({
          adapter: adapter.id,
          fixture: fixture.file,
          label: '(parse)',
          expected: null,
          obtained: null,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }

      for (const assertion of fixture.assertions ?? []) {
        const grid = assertion.gridId
          ? parsed.grids.find((candidate) => candidate.gridId === assertion.gridId)
          : parsed.grids[0];
        if (!grid) {
          rows.push({
            adapter: adapter.id,
            fixture: fixture.file,
            label: assertion.label,
            expected: assertion.expected,
            obtained: null,
            ok: false,
            error: `grade "${assertion.gridId ?? '(primeira)'}" ausente`,
          });
          continue;
        }
        const obtained = sampleGrid(grid, assertion.lat, assertion.lon, assertion.quantity);
        rows.push({
          adapter: adapter.id,
          fixture: fixture.file,
          label: assertion.label,
          expected: assertion.expected,
          obtained,
          ok: evaluate(obtained, assertion),
        });
      }
    }
  }

  return {
    rows,
    passed: rows.filter((row) => row.ok).length,
    total: rows.length,
    adapters: selected.map((adapter) => adapter.id),
  };
}

export { sampleGrid, formatNumber };
