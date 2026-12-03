#!/usr/bin/env node
/* global process, console -- script de catálogo roda no Node, não no bundle de browser */
/**
 * Gate do catálogo de geoides (S1).
 *
 * Imprime a tabela status × licença de `src/lib/geoidCatalog.ts` e falha
 * (exit 1) quando alguma invariante é violada — em especial um modelo
 * `shipped` com `license.redistribution` diferente de `verified` e sem
 * `actionRequired` declarado.
 *
 * O catálogo é TypeScript; este script depende do type stripping nativo do
 * Node (>= 22.18, ou `--experimental-strip-types` em 22.12–22.17). O script
 * `npm run check:geoid` já passa a flag, o que funciona nas duas faixas.
 *
 * Uso: node scripts/geoid/check-catalog.mjs
 */

const CATALOG_MODULE = '../../src/lib/geoidCatalog.ts';

let catalog;
try {
  catalog = await import(CATALOG_MODULE);
} catch (error) {
  console.error('check-geoid: não foi possível carregar src/lib/geoidCatalog.ts');
  console.error('  requer Node >= 22.18 (type stripping nativo) ou --experimental-strip-types');
  console.error(`  ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

const { ALL_GEOID_ENTRIES, CANDIDATES, REJECTED, SHIPPED_MODELS, WATCHLIST, findCatalogViolations } = catalog;

const rows = ALL_GEOID_ENTRIES.map((entry) => {
  const rejected = entry.status === 'rejected';
  return {
    id: entry.id,
    status: entry.status,
    license: rejected ? '—' : entry.license.id,
    redistribution: rejected ? '—' : entry.license.redistribution,
    action: rejected ? '—' : entry.actionRequired ? 'sim' : '—',
  };
});

const columns = ['id', 'status', 'licença', 'redistribution', 'actionRequired'];
const widths = {
  id: Math.max(columns[0].length, ...rows.map((row) => row.id.length)),
  status: Math.max(columns[1].length, ...rows.map((row) => row.status.length)),
  license: Math.max(columns[2].length, ...rows.map((row) => row.license.length)),
  redistribution: Math.max(columns[3].length, ...rows.map((row) => row.redistribution.length)),
};

const pad = (value, width) => value.padEnd(width);

function printRow({ id, status, license, redistribution, action }) {
  console.log(
    `  ${pad(id, widths.id)}  ${pad(status, widths.status)}  ${pad(license, widths.license)}  ${pad(
      redistribution,
      widths.redistribution
    )}  ${action}`
  );
}

console.log('check-geoid: catálogo de modelos geoidais\n');
console.log(
  `  ${pad(columns[0], widths.id)}  ${pad(columns[1], widths.status)}  ${pad(columns[2], widths.license)}  ${pad(
    columns[3],
    widths.redistribution
  )}  ${columns[4]}`
);
console.log(
  `  ${'-'.repeat(widths.id)}  ${'-'.repeat(widths.status)}  ${'-'.repeat(widths.license)}  ${'-'.repeat(
    widths.redistribution
  )}  ${'-'.repeat(columns[4].length)}`
);
rows.forEach(printRow);

console.log('');
console.log(
  `Resumo: shipped ${SHIPPED_MODELS.length} · candidate ${CANDIDATES.length} · watchlist ${WATCHLIST.length} · rejected ${REJECTED.length}`
);

const violations = findCatalogViolations(ALL_GEOID_ENTRIES);
if (violations.length > 0) {
  console.error(`\ncheck-geoid: ${violations.length} violação(ões) no catálogo`);
  for (const violation of violations) console.error(`  - ${violation.id} [${violation.code}] ${violation.message}`);
  process.exit(1);
}

console.log(
  '\ncheck-geoid: OK — nenhum shipped sem redistribuição verificada (ou actionRequired declarado); URLs https; rejeitados com motivo e fonte.'
);
