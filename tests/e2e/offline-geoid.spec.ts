import { readFileSync } from 'node:fs';
import { test, expect, type Page, type Request, type Response } from '@playwright/test';

/**
 * E2E **offline real** da grade geoidal (GEO1) — roda contra build + preview
 * (`playwright.offline.config.ts`), nunca contra `vite dev`.
 *
 * O roteiro é o do T5.2: o service worker precisa estar no controle **antes**
 * de `context.setOffline(true)`; só então a consulta de N pode provar que a
 * grade veio do precache, e não da rede.
 *
 * Coordenadas e valores de referência (paridade medida ≤ 2 cm, aqui ~0,5 mm):
 *  - São Paulo  (-23.5505, -46.6333): ζ ≈ −3,079 m, IMBI5 (DVB-I);
 *  - Macapá     (  0.0349, -51.0694): ζ ≈ −23,021 m, SANT2 (DVB-S) — o datum
 *    vem do `modelo` sintetizado pela cobertura da grade, não da latitude;
 *  - Noronha    ( -3.8576, -32.4297): fora da máscara → aviso de cobertura,
 *    nunca um H inventado nem erro de rede.
 */

interface GridManifest {
  bytes: number;
  sha256: string;
  gradeVersao: string;
}

const manifest = JSON.parse(
  readFileSync(new URL('../../public/geoid/br-hgeohnor2025-v1.json', import.meta.url), 'utf8')
) as GridManifest;

const GRID_PATH = 'geoid/br-hgeohnor2025-v1.geo1';
const TOLERANCIA_M = 0.01;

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

async function abrirAltimetria(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Ponto Único & Conversões' }).click();
  await page.getByRole('tab', { name: 'Altimetria' }).click();
}

async function selecionarGradeLocal(page: Page): Promise<void> {
  await page.getByRole('radio', { name: /Grade local/ }).check();
  await expect(page.getByTestId('geoid-grid-status')).toContainText('disponível', { timeout: 30_000 });
}

async function buscarN(page: Page, lat: string, lon: string): Promise<void> {
  await page.getByLabel('Latitude', { exact: true }).fill(lat);
  await page.getByLabel('Longitude', { exact: true }).fill(lon);
  await page.getByRole('button', { name: 'Buscar N' }).click();
}

async function lerNumeroDoCampo(page: Page, label: string): Promise<number> {
  const campo = page.getByLabel(label);
  await expect(campo).not.toHaveValue('', { timeout: 30_000 });
  const valor = Number(await campo.inputValue());
  expect(Number.isFinite(valor), `${label} deveria ser numérico (recebido "${await campo.inputValue()}")`).toBe(true);
  return valor;
}

/** Card do H (normal) — o cabeçalho e o valor ficam no mesmo cartão. */
function cartaoH(page: Page) {
  return page
    .getByText('H (normal)', { exact: false })
    .first()
    .locator('xpath=ancestor::div[contains(@class,"rounded-xl")][1]');
}

async function lerHDoCartao(page: Page): Promise<number> {
  const cartao = cartaoH(page);
  await expect(cartao).not.toContainText('—');
  const texto = await cartao.innerText();
  const match = texto.match(/(-?\d+\.\d{3}) m/);
  expect(match, `H deveria ser exibido em metros no cartão: "${texto}"`).not.toBeNull();
  return Number(match![1]);
}

/** Resposta da grade no Cache Storage: tamanho, content-length e sha256. */
async function lerGradeDoCache(page: Page) {
  return page.evaluate(async (path) => {
    const target = new URL(path, document.baseURI);
    for (const cacheName of await caches.keys()) {
      const cache = await caches.open(cacheName);
      // O precache do Workbox versiona a entrada com `?__WB_REVISION__=…`;
      // casar por pathname evita depender do nome do query.
      for (const request of await cache.keys()) {
        const url = new URL(request.url);
        if (url.origin !== target.origin || url.pathname !== target.pathname) continue;
        const response = await cache.match(request);
        if (!response) continue;
        const buffer = await response.arrayBuffer();
        const digest = await crypto.subtle.digest('SHA-256', buffer);
        const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
        return {
          url: request.url,
          cacheName,
          bytes: buffer.byteLength,
          contentLength: response.headers.get('content-length'),
          sha256,
        };
      }
    }
    return null;
  }, GRID_PATH);
}

test.describe('grade geoidal offline (GEO1) — build + service worker', () => {
  test('São Paulo: H = 103,078 pela grade local, sem rede', async ({ page, context }) => {
    await assumirControleDoServiceWorker(page);
    await context.setOffline(true);
    await abrirAltimetria(page);
    await selecionarGradeLocal(page);
    await buscarN(page, '-23.5505', '-46.6333');

    const zeta = await lerNumeroDoCampo(page, 'Ondulação (N)');
    expect(Math.abs(zeta - -3.078)).toBeLessThanOrEqual(TOLERANCIA_M);
    await expect(page.getByTestId('geoid-origin-badge').first()).toContainText('Grade local');
    await expect(page.getByText(/fonte: grade local \(hgeoHNOR2025 · GEO1\)/)).toBeVisible();

    await page.getByLabel('Altitude elipsoidal (h)').fill('100');
    const h = await lerHDoCartao(page);
    expect(Math.abs(h - 103.078)).toBeLessThanOrEqual(TOLERANCIA_M);
    // A fórmula visível usa o N arredondado a 3 casas: 100,000 − (−3,079) = 103,079.
    await expect(page.getByText(/H = h − N = 100\.000 − \(-3\.0\d{2}\) = 103\.0\d{2} m/)).toBeVisible();
    await expect(page.getByTestId('geoid-origin-badge')).toHaveCount(2);
    // Escolha explícita da grade local não é fallback: nenhum aviso de indisponibilidade.
    await expect(page.getByTestId('geoid-fallback-notice')).toHaveCount(0);
  });

  test('Macapá: ζ ≈ −23,021, DVB-S/Santana e H ≈ 33,021, sem rede', async ({ page, context }) => {
    await assumirControleDoServiceWorker(page);
    await context.setOffline(true);
    await abrirAltimetria(page);
    await selecionarGradeLocal(page);
    await buscarN(page, '0.0349', '-51.0694');

    const zeta = await lerNumeroDoCampo(page, 'Ondulação (N)');
    expect(Math.abs(zeta - -23.021)).toBeLessThanOrEqual(TOLERANCIA_M);

    // DVB-S vem do `modelo` sintetizado pela cobertura, não da latitude.
    await expect(page.getByText('hgeoHNOR2025_SANTANA').first()).toBeVisible();
    await expect(page.getByText('DVB-S (Santana/AP)').first()).toBeVisible();
    await expect(page.getByTestId('geoid-origin-badge').first()).toContainText('Grade local');

    await page.getByLabel('Altitude elipsoidal (h)').fill('10');
    const h = await lerHDoCartao(page);
    expect(Math.abs(h - 33.021)).toBeLessThanOrEqual(TOLERANCIA_M);
    await expect(page.getByText(/H = h − N = 10\.000 − \(-23\.0\d{2}\) = 33\.0\d{2} m/)).toBeVisible();
  });

  test('Fernando de Noronha: aviso de cobertura, sem H inventado e sem erro de rede', async ({ page, context }) => {
    await assumirControleDoServiceWorker(page);
    await context.setOffline(true);
    await abrirAltimetria(page);
    await selecionarGradeLocal(page);
    await buscarN(page, '-3.8576', '-32.4297');

    const alerta = page.getByRole('alert');
    await expect(alerta).toBeVisible({ timeout: 30_000 });
    await expect(alerta).toContainText('fora da grade do modelo hgeoHNOR');
    await expect(alerta).not.toContainText(/failed to fetch|network|fetch/i);
    await expect(alerta).not.toContainText(/grade local indisponível/i);

    // Cobertura é resposta: nenhum H é inventado e nenhum chip de origem aparece.
    await expect(page.getByLabel('Ondulação (N)')).toHaveValue('');
    await expect(await cartaoH(page).innerText()).toContain('—');
    await expect(await cartaoH(page).innerText()).not.toMatch(/\d+\.\d{3} m/);
    await expect(page.getByTestId('geoid-origin-badge')).toHaveCount(0);
    await expect(page.getByText(/H = h − N =/)).toHaveCount(0);
  });

  test('prova de cache: a grade é servida pelo service worker e bate com o manifesto', async ({ page, context }) => {
    const requisicoesDaGrade: Request[] = [];
    const respostasDaGrade: Response[] = [];
    page.on('request', (request) => {
      if (request.url().includes(GRID_PATH)) requisicoesDaGrade.push(request);
    });
    page.on('response', (response) => {
      if (response.url().includes(GRID_PATH)) respostasDaGrade.push(response);
    });

    await assumirControleDoServiceWorker(page);
    await context.setOffline(true);
    await abrirAltimetria(page);
    await selecionarGradeLocal(page);

    expect(requisicoesDaGrade.length, 'nenhuma request para a grade geoidal (GEO1) foi observada').toBeGreaterThan(0);
    expect(respostasDaGrade.length, 'nenhuma resposta para a grade geoidal (GEO1) foi observada').toBeGreaterThan(0);
    for (const response of respostasDaGrade) {
      // Playwright 1.65 expõe `fromServiceWorker()` no Response (o Request tem
      // `serviceWorker()`, que só marca requests originadas *no* SW).
      expect(response.fromServiceWorker(), `a resposta ${response.url()} não veio do service worker`).toBe(true);
    }

    const cache = await lerGradeDoCache(page);
    expect(cache, `a grade ${GRID_PATH} não está no Cache Storage`).not.toBeNull();
    expect(cache!.url).toContain(GRID_PATH);
    expect(cache!.cacheName).toContain('workbox-precache');
    expect(cache!.bytes).toBe(manifest.bytes);
    // O `.geo1` não tem MIME registrado no preview e pode vir sem content-length;
    // quando presente, precisa concordar com o manifesto.
    if (cache!.contentLength !== null) expect(cache!.contentLength).toBe(String(manifest.bytes));
    expect(cache!.sha256).toBe(manifest.sha256);

    console.log(
      `[offline-geoid] grade via SW: ${respostasDaGrade.length} resposta(s) ` +
        `fromServiceWorker=true · cache=${cache!.cacheName} · url=${cache!.url} · ` +
        `bytes=${cache!.bytes} · content-length=${cache!.contentLength} · sha256=${cache!.sha256}`
    );
  });

  test('falha de rede: Automático cai para a grade local; API vira erro visível', async ({ page, context }) => {
    const abortsDaApi: string[] = [];
    const requisicoesDaGrade: Request[] = [];
    await context.route('**/servicodados.ibge.gov.br/api/v1/hgeohnor/**', (route) => {
      abortsDaApi.push(route.request().url());
      return route.abort('internetdisconnected');
    });
    page.on('request', (request) => {
      if (request.url().includes(GRID_PATH)) requisicoesDaGrade.push(request);
    });

    await assumirControleDoServiceWorker(page);
    await abrirAltimetria(page);

    // Automático (padrão): a API falha no transporte e o resultado sai da grade.
    // O chip "Grade local" continua, mas agora vem acompanhado do aviso textual
    // persistente (`role=status`) que distingue fallback de escolha deliberada.
    await expect(page.getByRole('radio', { name: /Automático/ })).toBeChecked();
    await buscarN(page, '-23.5505', '-46.6333');
    const zeta = await lerNumeroDoCampo(page, 'Ondulação (N)');
    expect(Math.abs(zeta - -3.078)).toBeLessThanOrEqual(TOLERANCIA_M);
    await expect(page.getByTestId('geoid-origin-badge').first()).toContainText('Grade local');
    await expect(page.getByText(/fonte: grade local \(hgeoHNOR2025 · GEO1\)/)).toBeVisible();
    // Aviso de fallback: visível, textual (não só cor) e persistente junto do resultado.
    const avisoFallback = page.getByTestId('geoid-fallback-notice');
    await expect(avisoFallback).toBeVisible({ timeout: 30_000 });
    await expect(avisoFallback).toHaveAttribute('role', 'status');
    await expect(avisoFallback).toContainText('A API do IBGE não respondeu');
    await expect(avisoFallback).toContainText('grade local');
    await expect(avisoFallback).toContainText('paridade ≤ 2 cm');
    expect(abortsDaApi.length, 'a consulta à API do IBGE não foi abortada').toBeGreaterThan(0);
    const linhaDeOrigem = (await page.getByText(/N preenchido na calculadora/).innerText()).replace(/\s+/g, ' ');
    console.log(
      `[offline-geoid] fallback Automático → "${linhaDeOrigem}" · ` +
        `API abortada ${abortsDaApi.length}x (${[...new Set(abortsDaApi)].join(', ')}) · ` +
        `requests da grade geoidal (GEO1)=${requisicoesDaGrade.length}`
    );

    // Modo API: a mesma falha precisa virar erro visível, nunca fallback silencioso.
    await page.getByRole('radio', { name: /^API\b/ }).check();
    await page.reload();
    await abrirAltimetria(page);
    await expect(page.getByRole('radio', { name: /^API\b/ })).toBeChecked();
    const gradeAntesDoModoApi = requisicoesDaGrade.length;
    await buscarN(page, '-23.5505', '-46.6333');

    await expect(page.getByRole('alert')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('alert')).toContainText(/failed to fetch|network|fetch/i);
    await expect(page.getByRole('alert')).not.toContainText(/grade local/i);
    await expect(page.getByTestId('geoid-origin-badge')).toHaveCount(0);
    await expect(page.getByTestId('geoid-fallback-notice')).toHaveCount(0);
    await expect(page.getByLabel('Ondulação (N)')).toHaveValue('');
    // Nenhum acesso novo à grade: o modo API não faz fallback.
    expect(requisicoesDaGrade.length).toBe(gradeAntesDoModoApi);
    console.log(`[offline-geoid] modo API → erro visível: "${await page.getByRole('alert').innerText()}"`);
  });
});
