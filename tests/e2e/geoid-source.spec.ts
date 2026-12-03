import { test, expect, type Page } from '@playwright/test';

/**
 * Fonte da ondulação (API x grade GEO1) — E2E contra `vite dev`.
 *
 * A grade real (`public/geoid/br-hgeohnor2025-v1.geo1`, 1,3 MB) é servida pelo
 * próprio dev server; só a API do IBGE é mockada, para o caso `API`.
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

test('fonte Grade local: SP e Macapá na grade publicada, chip e H coerente', async ({ page }) => {
  await abrirAltimetria(page);

  // Grupo acessível: fieldset/legend + rádios nativos.
  const grupo = page.getByRole('group', { name: 'Fonte da ondulação (hgeoHNOR)' });
  await expect(grupo).toBeVisible();
  await page.getByRole('radio', { name: /Grade local/ }).check();

  // Estado da grade: metadados do manifesto + disponibilidade após o parse.
  const gridStatus = page.getByTestId('geoid-grid-status');
  await expect(gridStatus).toContainText('disponível', { timeout: 30_000 });
  await expect(gridStatus).toContainText('2025-v1');
  await expect(gridStatus).toContainText('1,3 MB');
  await expect(gridStatus).toContainText('sondagem 2026-12-03');

  // São Paulo (coordenada padrão): ζ ≈ −3,078 m (nó −3,069 m; paridade ≤ 2 cm).
  await page.getByRole('button', { name: 'Buscar N' }).click();
  await expect(page.getByLabel('Ondulação (N)')).toHaveValue(/^-3\.07\d+/, { timeout: 30_000 });
  await expect(page.getByTestId('geoid-origin-badge').first()).toContainText('Grade local');
  await page.getByLabel('Altitude elipsoidal (h)').fill('100');
  await expect(page.getByText('H = h − N = 100.000 − (-3.078) = 103.078 m')).toBeVisible();
  // Um chip na linha do resultado e outro no card de H (h calculado a partir do N local).
  await expect(page.getByTestId('geoid-origin-badge')).toHaveCount(2);

  // Macapá: realização Santana (DVB-S) vem da cobertura da grade, não da latitude.
  await page.getByLabel('Latitude', { exact: true }).fill('0.0349');
  await page.getByLabel('Longitude', { exact: true }).fill('-51.0694');
  await page.getByRole('button', { name: 'Buscar N' }).click();
  await expect(page.getByLabel('Ondulação (N)')).toHaveValue(/^-23\.02\d+/, { timeout: 30_000 });
  await expect(page.getByText('hgeoHNOR2025_SANTANA').first()).toBeVisible();
  await expect(page.getByText('DVB-S (Santana/AP)').first()).toBeVisible();
  await expect(page.getByTestId('geoid-origin-badge').first()).toContainText('Grade local');
  await page.getByLabel('Altitude elipsoidal (h)').fill('10');
  await expect(page.getByText('H = h − N = 10.000 − (-23.021) = 33.021 m')).toBeVisible();
});

test('fonte API: consulta ao IBGE e chip API', async ({ page }) => {
  await mockIbgeApi(page);
  await abrirAltimetria(page);

  await page.getByRole('radio', { name: /^API\b/ }).check();
  await page.getByRole('button', { name: 'Buscar N' }).click();

  await expect(page.getByLabel('Ondulação (N)')).toHaveValue('-3.16', { timeout: 30_000 });
  await expect(page.getByTestId('geoid-origin-badge').first()).toContainText('API');
  await expect(page.getByText(/fonte: API IBGE/)).toBeVisible();
  await expect(page.getByTestId('geoid-origin-badge').first()).toHaveAttribute('data-fonte', 'api');
});

test('grade local indisponível: mensagem e retry visíveis', async ({ page }) => {
  // Sem `.geo1` e sem a ponte HG25, não há de onde carregar a grade.
  await page.route('**/geoid/br-hgeohnor2025-v1.geo1', (route) => route.abort());
  await page.route('**/geoid/hgeohnor2025-v1.bin', (route) => route.abort());
  await abrirAltimetria(page);

  await page.getByRole('radio', { name: /Grade local/ }).check();
  const gridStatus = page.getByTestId('geoid-grid-status');
  await expect(gridStatus).toContainText('grade local indisponível', { timeout: 30_000 });
  await expect(gridStatus).toContainText('reconecte para baixar');
  await expect(page.getByRole('button', { name: 'tentar novamente' })).toBeVisible();
});

test('lote com Grade local: resumo com contagem e chip na tabela', async ({ page }) => {
  await page.goto('/');

  await page.getByRole('radio', { name: /Grade local/ }).check();
  await expect(page.getByTestId('geoid-grid-status')).toContainText('disponível', { timeout: 30_000 });

  await page.getByRole('button', { name: 'Usar dados de exemplo' }).click();
  await expect(page.getByText('Prévia dos dados (13 linhas)')).toBeVisible();
  await page.getByRole('button', { name: 'Processar Agora' }).click();

  await expect(page.getByText('Resultados (13)')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('batch-source-summary')).toContainText('13 pontos na grade local');
  await expect(page.getByRole('columnheader', { name: 'Fonte' })).toBeVisible();
  await expect(page.getByTestId('geoid-origin-badge').first()).toContainText('Grade local');
});

test('lote Automático: API indisponível cai para a grade local por bloco', async ({ page }) => {
  // Nenhuma request ao IBGE chega à rede: toda resposta é abortada no transporte.
  await page.route('**/servicodados.ibge.gov.br/api/v1/hgeohnor/**', (route) => route.abort());
  await page.goto('/');
  await expect(page.getByRole('radio', { name: /Automático/ })).toBeChecked();

  await page.getByRole('button', { name: 'Usar dados de exemplo' }).click();
  await expect(page.getByText('Prévia dos dados (13 linhas)')).toBeVisible();
  await page.getByRole('button', { name: 'Processar Agora' }).click();

  await expect(page.getByText('Resultados (13)')).toBeVisible({ timeout: 30_000 });

  // Resumo textual (`role=status`) distingue fallback de escolha deliberada.
  const resumo = page.getByTestId('batch-source-summary');
  await expect(resumo).toContainText('13 pontos na grade local');
  await expect(resumo.getByRole('status')).toContainText('por indisponibilidade da API');

  // Chip "Grade local" em cada uma das 13 linhas da tabela.
  await expect(page.getByRole('columnheader', { name: 'Fonte' })).toBeVisible();
  const badges = page.getByTestId('geoid-origin-badge');
  await expect(badges).toHaveCount(13);
  for (const badge of await badges.all()) {
    await expect(badge).toContainText('Grade local');
  }
});

test('lote Automático: cancelar no meio não vira fallback nem trava', async ({ page }) => {
  const rows = Array.from(
    { length: 250 },
    (_, i) => `${(-23.5 + i * 0.001).toFixed(6)},${(-46.6 + i * 0.001).toFixed(6)}`
  );
  const csv = ['latitude,longitude', ...rows].join('\n');

  // Bloco 1 responde de verdade; o bloco 2 fica em voo até o usuário cancelar.
  let calls = 0;
  let sinalizarSegundoBloco: () => void = () => {};
  const segundoBlocoIniciado = new Promise<void>((resolve) => {
    sinalizarSegundoBloco = resolve;
  });

  await page.route('**/servicodados.ibge.gov.br/api/v1/hgeohnor/**', async (route) => {
    calls += 1;
    if (calls === 1) {
      const sent = JSON.parse(new URL(route.request().url()).searchParams.get('pontos') ?? '[]') as Array<{
        lat: number;
        lon: number;
      }>;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          sent.map((p) => ({
            lat: String(p.lat),
            long: String(p.lon),
            fator_conversao: '-3.078',
            incerteza: '0.05',
            modelo: 'hgeoHNOR2025_IMBITUBA',
          }))
        ),
      });
      return;
    }
    sinalizarSegundoBloco();
    await new Promise((resolve) => setTimeout(resolve, 15_000));
    try {
      await route.abort();
    } catch {
      // A request já foi cancelada pelo AbortController do cliente.
    }
  });

  await page.goto('/');
  await expect(page.getByRole('radio', { name: /Automático/ })).toBeChecked();
  await page.locator('input[type=file][accept*=".csv"]').setInputFiles({
    name: 'lote-250.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  });
  await page.getByRole('button', { name: 'Ler Arquivo' }).click();
  await page.getByRole('button', { name: 'Processar Agora' }).click();

  // Cancela enquanto o segundo bloco está em voo.
  await segundoBlocoIniciado;
  await page.getByRole('button', { name: 'Cancelar processamento' }).click();

  // O bloco 1 (100) já consolidado aparece: a UI não trava...
  await expect(page.getByText('Resultados (100)')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('batch-source-summary')).toContainText('100 pontos processados');

  // ...e o cancelamento não vira fallback (sem aviso de indisponibilidade).
  await expect(page.getByText(/por indisponibilidade da API/)).toHaveCount(0);
  await expect(page.getByTestId('geoid-origin-badge').first()).toContainText('API');
});
