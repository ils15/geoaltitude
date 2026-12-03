import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  // `novidades.spec.ts` roda contra o BUILD (`playwright.preview.config.ts`):
  // em `vite dev` não há service worker, então aqui ele daria falso verde.
  // `offline-geoid.spec.ts` idem (`playwright.offline.config.ts`) — sem SW,
  // `setOffline(true)` testaria a rede e não o precache.
  testIgnore: ['**/novidades.spec.ts', '**/offline-geoid.spec.ts'],
  timeout: 60_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: 'http://localhost:3000',
    locale: 'pt-BR',
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3000',
    reuseExistingServer: true,
    timeout: 30_000,
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
