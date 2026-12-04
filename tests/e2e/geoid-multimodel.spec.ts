import { test, expect, type Page } from '@playwright/test';

/**
 * S10 — UI multi-modelo. O picker só apresenta o desfecho de
 * `resolveGeoidModel`: não troca modelo sozinho e não mostra número quando o
 * modelo escolhido não cobre o ponto ou não está baixado.
 */
async function mockIbgeApi(page: Page) {
  await page.route('**/api/v1/hgeohnor/**', (route) => {
    const url = new URL(route.request().url());
    const lat = Number(url.searchParams.get('lat') ?? -23.5505);
    const lon = Number(url.searchParams.get('lon') ?? -46.6333);
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        fator_conversao: -3.16,
        incerteza: 0.064,
        modelo: 'hgeoHNOR2025_IMBITUBA',
        lat: String(lat),
        long: String(lon),
      }),
    });
  });
}

async function abrirAltimetria(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Ponto Único & Conversões' }).click();
  await page.getByRole('tab', { name: 'Altimetria' }).click();
}

async function preencherCoordenada(page: Page, lat: string, lon: string) {
  await page.getByLabel('Latitude', { exact: true }).fill(lat);
  await page.getByLabel('Longitude', { exact: true }).fill(lon);
}

function parseRgb(value: string): [number, number, number] {
  const match = value.match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/);
  if (!match) throw new Error(`Cor não parseável: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const channel = (value: number) => {
    const srgb = value / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(parseRgb(foreground));
  const b = relativeLuminance(parseRgb(background));
  const [light, dark] = a >= b ? [a, b] : [b, a];
  return (light + 0.05) / (dark + 0.05);
}

async function badgeContrast(page: Page, selector: string): Promise<number> {
  const colors = await page.locator(selector).evaluate((element) => {
    const style = getComputedStyle(element);
    return { color: style.color, background: style.backgroundColor };
  });
  return contrastRatio(colors.color, colors.background);
}

test('SP: IBGE aparece como oficial e a consulta mantém o chip de origem', async ({ page }) => {
  await mockIbgeApi(page);
  await abrirAltimetria(page);

  const picker = page.getByTestId('geoid-model-picker');
  await expect(picker).toBeVisible();
  await expect(picker.getByRole('radio', { name: /hgeoHNOR2025/ })).toBeChecked();

  const ibge = picker.locator('[data-model-id="ibge-hgeohnor2025"]');
  await expect(ibge).toHaveAttribute('data-state', 'official');
  await expect(ibge).toHaveAttribute('data-group', 'official');
  await expect(ibge).toContainText('Oficial (IBGE)');
  await expect(ibge).toContainText('altitude normal REALT-2018');

  const status = page.getByTestId('geoid-selection-status');
  await expect(status).toHaveAttribute('data-reason', 'in-coverage');
  await expect(page.getByRole('button', { name: 'Buscar N' })).toBeEnabled();

  // Chip/badge existentes continuam donos da origem API × grade local.
  await page.getByRole('radio', { name: /^API\b/ }).check();
  await page.getByRole('button', { name: 'Buscar N' }).click();
  await expect(page.getByLabel('Ondulação (N)')).toHaveValue('-3.16', { timeout: 30_000 });
  await expect(page.getByTestId('geoid-origin-badge').first()).toContainText('API');
  await expect(page.getByTestId('geoid-origin-badge').first()).toHaveAttribute('data-fonte', 'api');
});

test('Nova York: IBGE fora, GEOID18 pede download e nenhum H é exibido', async ({ page }) => {
  await abrirAltimetria(page);
  await preencherCoordenada(page, '40.7128', '-74.006');

  const status = page.getByTestId('geoid-selection-status');
  await expect(status).toHaveAttribute('data-reason', 'suggest-other-model');
  await expect(status).toContainText('Nenhum número é exibido');
  await expect(status).toContainText('Baixar modelo dos EUA (4,4 MB)');
  await expect(page.getByTestId('geoid-bbox-hint')).toContainText('GEOID18');
  await expect(page.getByRole('button', { name: 'Buscar N' })).toBeDisabled();

  // Escolha explícita do candidato: agora o desfecho é suggest-download.
  await page.getByRole('radio', { name: /GEOID18/ }).check();
  await expect(status).toHaveAttribute('data-reason', 'suggest-download');
  await expect(status).toContainText('4,4 MB');
  await expect(status).toContainText('não começa sozinho');
  await expect(page.getByTestId('geoid-download-action')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Buscar N' })).toBeDisabled();

  // Sem número: campos de entrada permanecem vazios (nada foi calculado).
  await expect(page.getByLabel('Altitude Normal (H)')).toHaveValue('');
  await expect(page.getByLabel('Ondulação (N)')).toHaveValue('');

  // A alternativa global é uma ação explícita, nunca troca automática.
  await page.getByTestId('geoid-global-action').click();
  await expect(status).toHaveAttribute('data-reason', 'in-coverage');
  await expect(status).toContainText('EGM2008');
  await expect(status).toContainText('indica cobertura');
  await expect(page.getByRole('button', { name: 'Buscar N' })).toBeEnabled();
});

test('Europa: IBGE fora, "Buscar N" desabilitado e EGM2008 exige troca explícita', async ({ page }) => {
  await abrirAltimetria(page);
  await preencherCoordenada(page, '48.8566', '2.3522');

  const status = page.getByTestId('geoid-selection-status');
  await expect(status).toHaveAttribute('data-reason', 'global-fallback');
  await expect(status).toContainText('O modelo escolhido não cobre este ponto');
  await expect(status).toContainText('Nenhum número é exibido sem a troca explícita');
  // O clique consultaria o HGEOHNOR e falharia: o botão fica desabilitado.
  await expect(page.getByRole('button', { name: 'Buscar N' })).toBeDisabled();

  await page.getByTestId('geoid-global-action').click();
  await expect(page.getByRole('radio', { name: /^EGM2008 / })).toBeChecked();
  await expect(status).toHaveAttribute('data-reason', 'global-fallback');
  await expect(status).toContainText('Só o modelo global cobre a coordenada');
  await expect(page.getByRole('button', { name: 'Buscar N' })).toBeEnabled();
});

test('candidato exibe rótulo experimental com contraste AA em claro e escuro', async ({ page }) => {
  await abrirAltimetria(page);

  const picker = page.getByTestId('geoid-model-picker');
  const eu = picker.locator('[data-model-id="ngs-geoid18"]');
  await expect(eu).toHaveAttribute('data-state', 'experimental');
  await expect(eu).toContainText('Experimental — fidelidade medida, sem verificação independente');
  await expect(eu).toContainText('ortométrica NAVD88');
  await expect(eu).toContainText('4,4 MB');
  await expect(eu.getByRole('link', { name: /Licença US-GOV-PUBLIC/ })).toHaveAttribute('href', /noaa/);

  const nz = picker.locator('[data-model-id="linz-nzgeoid2016"]');
  await expect(nz).toHaveAttribute('data-state', 'experimental');
  await expect(nz).toContainText('normal NZVD2016');
  await expect(nz.getByRole('link', { name: /Licença CC-BY-4.0/ })).toHaveAttribute('href', /linz/);
  await expect(nz.getByTestId('geoid-license-attribution')).toContainText('Toitū Te Whenua');

  const badge = '[data-model-id="ngs-geoid18"] [data-testid="geoid-state-badge"]';
  const light = await badgeContrast(page, badge);
  expect(light).toBeGreaterThanOrEqual(4.5);

  await page.getByRole('button', { name: 'Tema escuro' }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  const dark = await badgeContrast(page, badge);
  expect(dark).toBeGreaterThanOrEqual(4.5);
});

test('Austrália e Canadá aparecem como indisponíveis com motivo, sem botão que falha', async ({ page }) => {
  await abrirAltimetria(page);
  const picker = page.getByTestId('geoid-model-picker');

  const australia = picker.locator('[data-model-id="au-ausgeoid2020"]');
  await expect(australia).toHaveAttribute('data-state', 'unavailable');
  await expect(australia).toContainText('Indisponível');
  await expect(australia).toContainText('não embarcado');
  await expect(australia.getByTestId('geoid-license-attribution')).toContainText('Commonwealth of Australia');
  await expect(australia.getByRole('radio')).toBeDisabled();

  const canada = picker.locator('[data-model-id="nrcan-cgg2013a"]');
  await expect(canada).toHaveAttribute('data-state', 'unavailable');
  await expect(canada).toContainText('não foram verificados');
  await expect(canada.getByRole('radio')).toBeDisabled();

  // Sem ação de download para indisponível.
  await expect(australia.getByRole('button')).toHaveCount(0);
  await expect(canada.getByRole('button')).toHaveCount(0);
});

test('lote: picker no topo, IBGE oficial e modelos de consulta pontual desabilitados', async ({ page }) => {
  await page.goto('/');

  const picker = page.getByTestId('geoid-model-picker');
  await expect(picker).toBeVisible();
  await expect(picker).toHaveAttribute('data-context', 'batch');
  await expect(picker.getByRole('radio', { name: /hgeoHNOR2025/ })).toBeChecked();
  await expect(picker.locator('[data-model-id="ibge-hgeohnor2025"]')).toHaveAttribute('data-state', 'official');

  const status = page.getByTestId('geoid-selection-status');
  await expect(status).toHaveAttribute('data-reason', 'batch');
  await expect(status).toContainText('ponto a ponto');
  await expect(status).toContainText('não número');

  await expect(picker.getByRole('radio', { name: /GEOID18/ })).toBeDisabled();
  await expect(picker.locator('[data-model-id="au-ausgeoid2020"]').getByRole('radio')).toBeDisabled();

  // O seletor de fonte continua presente e independente do picker de modelo.
  await expect(page.getByRole('group', { name: 'Fonte da ondulação (hgeoHNOR)' })).toBeVisible();
});
