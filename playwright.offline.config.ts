import { defineConfig } from '@playwright/test';

/**
 * E2E **offline real** da grade geoidal GEO1 (hgeoHNOR2025) — build + preview.
 *
 * Em `vite dev` o service worker não é registrado, então `context.setOffline(true)`
 * testaria a rede, não o precache: o teste passaria (ou falharia) pelo motivo
 * errado. Este config builda com o `base` do GitHub Pages, sobe `vite preview`
 * e só então roda `offline-geoid.spec.ts`, que exige o SW controlando a página
 * antes de desligar a rede.
 *
 * Porta 4175 (não 4173): o preview de `novidades.spec.ts` pode estar no ar em
 * outra sessão. `reuseExistingServer: false` + `--strictPort` fazem o teste
 * falhar se a porta estiver ocupada em vez de testar um `dist/` alheio.
 */
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/offline-geoid.spec.ts',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  retries: 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4175/geoaltitude/',
    locale: 'pt-BR',
  },
  webServer: {
    command: 'npm run build -- --base=/geoaltitude/ && npx vite preview --base=/geoaltitude/ --port 4175 --strictPort',
    url: 'http://localhost:4175/geoaltitude/',
    reuseExistingServer: false,
    timeout: 180_000,
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
