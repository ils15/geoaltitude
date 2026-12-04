#!/usr/bin/env node
/* global process, console -- script de release roda no Node, não no bundle de browser */
/**
 * Gate agregado de release (`npm run release:check`), Node puro, sem dependências.
 *
 * A ordem é intencional e cara de inverter:
 *
 *   1. `npm run check:version` — consistência package.json/lock/CHANGELOG/tag:
 *                                fail-fast mais barato (3 leituras de arquivo, sem
 *                                build e sem rede) aborta antes de tudo que é caro;
 *   2. `npm run verify`        — typecheck + lint + format + testes unitários:
 *                                falha determinística antes de qualquer build;
 *   3. `npm run e2e`           — fluxo real no navegador (Playwright/dev server);
 *   4. `npm run test:e2e:offline` — o recurso principal da 1.3.0: build + preview
 *                                e service worker, provando a grade HG25 sem rede;
 *   5. `npm run check:fidelity` — gate G1 dos três candidatos (US/NZ/AU) contra a
 *                                referência decimada/fixture, antes de qualquer build;
 *   6. `npm run build`         — gera o `dist/` que o check:bundle e a release usam;
 *   7. `npm run check:bundle`  — orçamento e invariantes offline sobre o `dist/` fresco.
 *
 * Cada etapa herda o stdio para o log completo; a primeira falha aborta o gate.
 * O build roda sem `--base` de propósito (build default `./`); o CI de Pages usa
 * `--base=/geoaltitude/` no próprio job e o release usa o mesmo comando lá. O
 * passo offline já builda com `--base=/geoaltitude/` no próprio config do Playwright.
 */
import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const STEPS = [
  ['check:version', 'versão consistente (pkg/lock/CHANGELOG/tag)'],
  ['verify', 'typecheck + lint + format + testes unitários'],
  ['e2e', 'fluxo real no navegador (Playwright)'],
  ['test:e2e:offline', 'grade HG25 offline real (build + preview + service worker)'],
  ['check:fidelity', 'gate G1 dos candidatos US/NZ/AU (artefato × referência decimada)'],
  ['build', 'gera dist/ para o orçamento e o empacotamento'],
  ['check:bundle', 'orçamento de bundle + invariantes offline'],
];

for (const [index, [script, reason]] of STEPS.entries()) {
  console.log(`\n[release:check] ${index + 1}/${STEPS.length} — npm run ${script} (${reason})`);
  const { status, error } = spawnSync('npm', ['run', script], { cwd: ROOT, stdio: 'inherit' });
  if (error) {
    console.error(`[release:check] não foi possível executar npm run ${script}: ${error.message}`);
    process.exit(1);
  }
  if (status !== 0) {
    console.error(`[release:check] falhou no passo ${index + 1}/${STEPS.length} (npm run ${script}), exit ${status}`);
    process.exit(status ?? 1);
  }
}

console.log(`\n[release:check] OK — ${STEPS.length} etapas concluídas na ordem documentada.`);
