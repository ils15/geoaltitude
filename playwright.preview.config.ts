import { defineConfig } from '@playwright/test';

/**
 * E2E contra o BUILD (não contra `npm run dev`).
 *
 * Em `vite dev` o service worker não é registrado, então o bug do
 * `navigateFallback` — navegação para `/novidades.html` devolvendo a casca do SPA —
 * é invisível. Este config builda com o `base` do GitHub Pages, sobe o `preview`
 * e só então roda o spec.
 *
 * `reuseExistingServer: false` + `--strictPort`: reusar um preview já no ar pularia
 * o `npm run build` e testaria um `dist/` velho (exatamente o falso verde que
 * deixou o bug passar). Se a porta estiver ocupada, o teste falha em vez de mentir.
 */
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/novidades.spec.ts',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  retries: 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173/geoaltitude/',
    locale: 'pt-BR',
  },
  webServer: {
    command: 'npm run build -- --base=/geoaltitude/ && npx vite preview --base=/geoaltitude/ --port 4173 --strictPort',
    url: 'http://localhost:4173/geoaltitude/',
    reuseExistingServer: false,
    timeout: 180_000,
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
