import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

/**
 * Regressão do link "Novidades" no rodapé, contra o BUILD servido por
 * `vite preview` — ver `playwright.preview.config.ts`.
 *
 * O bug de produção: `novidades.html` está fora do precache (`globIgnores`) e o
 * `NavigationRoute` do Workbox devolve `index.html` para qualquer navegação
 * same-origin. Resultado: a URL muda para `/novidades.html`, mas o que renderiza é
 * o app. `curl` direto dá 200 e `vite dev` não registra service worker, então só um
 * e2e contra o build com SW no controle pega isso. Este arquivo deve FALHAR se a
 * `navigateFallbackDenylist` for removida.
 */

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

/** Espera o SW registrar, recarrega e exige que ele esteja controlando a página. */
async function assumirControleDoServiceWorker(page: Page): Promise<void> {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();

  await expect
    .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), {
      message: 'o service worker não assumiu o controle da página após o reload',
      timeout: 20_000,
    })
    .toBe(true);
}

const linkNovidades = (page: Page) => page.getByRole('link', { name: 'Novidades — histórico de versões' });

test.describe('Página de novidades (build + service worker)', () => {
  test('é servida estaticamente quando aberta direto', async ({ page }) => {
    const response = await page.goto('novidades.html');

    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(/Novidades/);
    await expect(page.getByRole('heading', { level: 1, name: 'Novidades' })).toBeVisible();
    await expect(page.getByText(`v${pkg.version}`, { exact: false }).first()).toBeVisible();

    // Página estática gerada no build: nada do app React é montado aqui.
    await expect(page.locator('#root')).toHaveCount(0);
    await expect(page.locator('script')).toHaveCount(0);
  });

  test('o link do rodapé navega para novidades.html com o service worker ativo', async ({ page }, testInfo) => {
    await assumirControleDoServiceWorker(page);

    const link = linkNovidades(page);
    await expect(link).toHaveAttribute('href', /\/novidades\.html$/);
    await expect(link).not.toHaveAttribute('target'); // mesma aba, não é pop-up
    await expect(link).toBeVisible();

    await link.scrollIntoViewIfNeeded();
    await link.click();
    await page.waitForURL(/\/novidades\.html$/, { timeout: 20_000 });

    // (b) o que o usuário vê precisa ser a página, não a casca do SPA.
    expect(new URL(page.url()).pathname.endsWith('/novidades.html')).toBe(true);
    await expect(page).toHaveTitle(/Novidades/);
    await expect(page.getByRole('heading', { level: 1, name: 'Novidades' })).toBeVisible();

    // (c) o app não é o que renderiza: sem `#root`, sem ancoragem no index.
    await expect(page.locator('#root')).toHaveCount(0);

    // Evidência visual nas duas preferências de cor do sistema.
    await page.emulateMedia({ colorScheme: 'light' });
    await page.screenshot({ path: testInfo.outputPath('novidades-light.png') });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.screenshot({ path: testInfo.outputPath('novidades-dark.png') });
  });

  test('continua abrindo offline depois da primeira visita real', async ({ page, context }) => {
    await assumirControleDoServiceWorker(page);

    // Primeira visita real: é a denylist + rota `novidades-page` que cacheiam aqui.
    await linkNovidades(page).click();
    await page.waitForURL(/\/novidades\.html$/);
    await expect(page).toHaveTitle(/Novidades/);

    await context.setOffline(true);
    await page.reload();

    await expect(page).toHaveTitle(/Novidades/);
    await expect(page.getByRole('heading', { level: 1, name: 'Novidades' })).toBeVisible();
  });
});
