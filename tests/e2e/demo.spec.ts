import { test, expect, Page } from '@playwright/test';

/**
 * Mock da API do IBGE (hgeohnor): devolve N plausíveis para qualquer
 * consulta, preservando a ordem — E2E determinístico, sem rede externa.
 *
 * A realização NÃO segue a latitude (mesma coisa na API real): Boa Vista, em
 * +2.8235, é IMBITUBA (DVB-I) e Belém, em −1.4558, também; Santana/AP aparece
 * em coordenadas específicas do Amapá. Por isso o mapa é explícito por
 * coordenada — se o app inferisse DVB pela latitude, os testes de Boa Vista
 * e São Paulo falhariam.
 * Tiles de mapa são abortados para acelerar.
 */
const MODELO_POR_COORDENADA: Record<string, string> = {
  '0.0349,-51.0694': 'hgeoHNOR2025_SANTANA', // Macapá/AP — DVB-S (Santana)
  '-23.5505,-46.6333': 'hgeoHNOR2025_IMBITUBA', // São Paulo — DVB-I
  '2.8235,-60.6758': 'hgeoHNOR2025_IMBITUBA', // Boa Vista/RR: latitude positiva, ainda DVB-I
};

/** Modelo para coordenadas fora do mapa explícito (dados de exemplo do lote). */
const MODELO_PADRAO = 'hgeoHNOR2025_IMBITUBA';

function modeloDoPonto(lat: number, lon: number): string {
  return MODELO_POR_COORDENADA[`${lat.toFixed(4)},${lon.toFixed(4)}`] ?? MODELO_PADRAO;
}

interface HgeoMockPoint {
  fator_conversao: number;
  incerteza: number;
  modelo: string;
}

/** Resposta mockada por consulta; `index` é a ordem da chamada no teste. */
type HgeoMock = (context: { kind: 'single' | 'batch'; lat: number; lon: number; index: number }) => HgeoMockPoint;

const defaultHgeoMock: HgeoMock = ({ kind, lat, lon }) => ({
  fator_conversao: -3.16,
  incerteza: kind === 'single' ? 0.064 : 0.07,
  modelo: modeloDoPonto(lat, lon),
});

async function mockServices(page: Page, hgeo: HgeoMock = defaultHgeoMock) {
  let consultas = 0;
  await page.route('**/api/v1/hgeohnor/**', (route) => {
    const url = new URL(route.request().url());
    const pontosParam = url.searchParams.get('pontos');
    if (!pontosParam) {
      const latParam = url.searchParams.get('lat');
      if (latParam === null) return route.fulfill({ status: 200, body: '[]' });
      const lat = Number(latParam);
      const lon = Number(url.searchParams.get('lon'));
      const index = consultas++;
      const body = JSON.stringify({
        ...hgeo({ kind: 'single', lat, lon, index }),
        lat: String(lat),
        long: String(lon),
      });
      return route.fulfill({ status: 200, contentType: 'application/json', body });
    }
    try {
      const pontos = JSON.parse(decodeURIComponent(pontosParam)) as Array<{ lat: number; lon: number }>;
      const body = JSON.stringify(
        pontos.map((p) => ({
          ...hgeo({ kind: 'batch', lat: p.lat, lon: p.lon, index: consultas++ }),
          lat: String(p.lat),
          long: String(p.lon),
        }))
      );
      return route.fulfill({ status: 200, contentType: 'application/json', body });
    } catch {
      return route.fulfill({ status: 200, body: '[]' });
    }
  });
  await page.route('**/nominatim.openstreetmap.org/**', (route) => route.fulfill({ status: 200, body: '[]' }));
  await page.route('**/tile.openstreetmap.org/**', (route) => route.abort());
  await page.route('**/server.arcgisonline.com/**', (route) => route.abort());
  await page.route('**/tile.opentopomap.org/**', (route) => route.abort());
  await page.route('**/geoservicos.ibge.gov.br/**', (route) => route.abort());
  await page.route('**/servicodados.ibge.gov.br/api/v1/malhas/**', (route) => route.abort());
}

test('fluxo demo: exemplo → processar → resultados → mapa', async ({ page }) => {
  await mockServices(page);
  await page.goto('/');

  // Aba Lote (CSV) é a inicial: carregar o exemplo
  await page.getByRole('button', { name: 'Usar dados de exemplo' }).click();
  await expect(page.getByText('Prévia dos dados (13 linhas)')).toBeVisible();

  // Processar contra o mock do IBGE
  await page.getByRole('button', { name: 'Processar Agora' }).click();
  await expect(page.getByText('Resultados (13)')).toBeVisible({ timeout: 20_000 });

  // Mapa com os pontos encaixados
  await page.getByRole('button', { name: 'Mapa', exact: true }).click();
  await expect(page.getByText('Preview dos Pontos (13)')).toBeVisible();
  await expect(page.getByLabel('Ajustar zoom para os pontos')).toBeAttached();
});

test('conversões: coordenadas padrão (SP) resultam em UTM 23S 333287.915', async ({ page }) => {
  await mockServices(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ponto Único & Conversões' }).click();

  // Sub-aba Coordenadas é a inicial; entrada padrão é Praça da Sé (SP)
  await expect(page.getByText('23S E 333287.915 N 7394588.319')).toBeVisible();

  // Altimetria: h=144 e N=-10 → H = 154
  await page.getByRole('tab', { name: 'Altimetria' }).click();
  await page.getByLabel('Altitude elipsoidal (h)').fill('144');
  await page.getByLabel('Ondulação (N)').fill('-10');
  await expect(page.getByText('H = h − N = 144.000 − (-10.000) = 154.000 m')).toBeVisible();
});

test('São Paulo: modelo Imbituba exibe DVB-I (Imbituba)', async ({ page }) => {
  await mockServices(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ponto Único & Conversões' }).click();

  await page.getByLabel('Latitude (decimal)').fill('-23.5505');
  await page.getByLabel('Longitude (decimal)').fill('-46.6333');
  await page.getByPlaceholder('Ex: 850.5').fill('760');
  await page.getByRole('button', { name: 'Calcular Altitude' }).click();

  await expect(page.getByText('REALT-2018 · DVB-I (Imbituba)')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('provenance')).toContainText('Modelo: hgeoHNOR 2025 · DVB-I');

  // Histórico preservado com badge derivado do modelo (nunca apagado)
  await page.getByRole('button', { name: 'Lote (CSV)' }).click();
  await expect(page.getByLabel('Modelo hgeoHNOR 2025')).toBeVisible();
});

test('Amapá: ponto ao norte do equador exibe DVB-S (Santana/AP)', async ({ page }) => {
  await mockServices(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ponto Único & Conversões' }).click();

  await page.getByLabel('Latitude (decimal)').fill('0.0349');
  await page.getByLabel('Longitude (decimal)').fill('-51.0694');
  await page.getByPlaceholder('Ex: 850.5').fill('100');
  await page.getByRole('button', { name: 'Calcular Altitude' }).click();

  // A realização vem do campo `modelo` da API — não da UF/latitude no app
  await expect(page.getByText('DVB-S (Santana/AP)')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('provenance')).toContainText('Modelo: hgeoHNOR 2025 · DVB-S');
});

test('Boa Vista: latitude positiva e ainda assim DVB-I (não há regra de latitude)', async ({ page }) => {
  await mockServices(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ponto Único & Conversões' }).click();

  // +2.8235 está no hemisfério Norte, mas o modelo devolvido é IMBITUBA.
  await page.getByLabel('Latitude (decimal)').fill('2.8235');
  await page.getByLabel('Longitude (decimal)').fill('-60.6758');
  await page.getByPlaceholder('Ex: 850.5').fill('90');
  await page.getByRole('button', { name: 'Calcular Altitude' }).click();

  await expect(page.getByText('REALT-2018 · DVB-I (Imbituba)')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('provenance')).toContainText('Modelo: hgeoHNOR 2025 · DVB-I');
});

test('modelo anterior: faixa de reprocessar aparece e some após reprocessar', async ({ page }) => {
  // 1ª consulta devolve o modelo legado (2020, sem ano no nome); as seguintes,
  // o hgeoHNOR2025_IMBITUBA — exatamente o que o reprocessamento reconsulta.
  await mockServices(page, ({ index }) =>
    index === 0
      ? { fator_conversao: -3.16, incerteza: 0.064, modelo: 'hgeoHNOR_IMBITUBA' }
      : { fator_conversao: -3.078, incerteza: 0.064, modelo: 'hgeoHNOR2025_IMBITUBA' }
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Ponto Único & Conversões' }).click();

  await page.getByLabel('Latitude (decimal)').fill('-23.5505');
  await page.getByLabel('Longitude (decimal)').fill('-46.6333');
  await page.getByPlaceholder('Ex: 850.5').fill('760');
  await page.getByRole('button', { name: 'Calcular Altitude' }).click();

  const banner = page.getByTestId('legacy-banner');
  await expect(banner).toBeVisible({ timeout: 20_000 });
  await expect(banner).toContainText('Resultados de modelo anterior');
  await expect(page.getByTestId('provenance')).toContainText('hgeoHNOR_IMBITUBA');

  await page.getByRole('button', { name: /Reprocessar 1 resultado\(s\) com o modelo atual hgeoHNOR 2025/ }).click();

  await expect(banner).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByTestId('provenance')).toContainText('Modelo: hgeoHNOR 2025 · DVB-I');
  // h preservado (760 m) e H recalculado com o ζ novo: 760 − (−3.078) = 763.078
  await expect(page.getByRole('cell', { name: '763.078m' })).toBeVisible();

  // Histórico não é apagado nem promovido silenciosamente: segue com badge '?'
  await page.getByRole('button', { name: 'Lote (CSV)' }).click();
  await expect(page.getByLabel('Modelo não identificado')).toBeVisible();
  await expect(page.getByTestId('legacy-banner')).toHaveCount(0);
});

test('ponto único via busca de endereço preenche GMS e limpa erros', async ({ page }) => {
  await mockServices(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ponto Único & Conversões' }).click();

  // Busca mockada: um único resultado (Praça da Sé)
  await page.route('**/nominatim.openstreetmap.org/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { display_name: 'Praça da Sé, Sé, São Paulo, SP, Brasil', lat: '-23.5505', lon: '-46.6333' },
      ]),
    })
  );

  // Modo GMS antes da busca: o resultado preenche graus/min/seg diretamente
  await page.getByRole('button', { name: 'Graus Sexagesimais' }).click();
  await page.getByLabel('Buscar endereço ou lugar').fill('Praca da Se');
  await page.getByRole('button', { name: 'Buscar', exact: true }).first().click();
  await page
    .getByRole('button', { name: /Praça da Sé, Sé, São Paulo/ })
    .first()
    .click();

  await expect(page.getByLabel('Latitude: graus')).toHaveValue('-23');
  await expect(page.getByLabel('Latitude: minutos')).toHaveValue('33');
  await expect(page.getByLabel('Latitude: segundos')).toHaveValue('1.80');
  await expect(page.getByLabel('Longitude: graus')).toHaveValue('-46');
  await expect(page.getByLabel('Longitude: minutos')).toHaveValue('37');
  await expect(page.getByRole('button', { name: 'Calcular Altitude' })).toBeEnabled();
});
