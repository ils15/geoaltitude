#!/usr/bin/env node
/* global AbortSignal, console, fetch, process, setTimeout -- script Node, fora do bundle de browser */
/**
 * fetch-hgeohnor2025-parity-fixtures.mjs — fixture do GATE de paridade offline.
 *
 * Consulta a API oficial do IBGE (GET /api/v1/hgeohnor/pontos) para uma amostra
 * estratificada de pontos e grava `src/lib/__tests__/fixtures/hgeohnor2025-parity.json`.
 * A fixture é a **verdade externa** contra a qual `hgeohnor2025Parity.test.ts`
 * mede a grade local: se a API não responder, o script falha e NÃO grava nada.
 *
 * Estratos (todos obrigatórios; a contagem vai para o relatório):
 *   - amazonia ............ Manaus, Acre oeste, Pico da Neblina, rio Negro, ...
 *   - litoral ............. Santos, Recife, Salvador, Belém, Fortaleza, ...
 *   - sul ................. RS, SC, PR
 *   - centro_oeste ........ MT, MS, GO, DF
 *   - interior ............ capitais e cidades do interior (N, NE, SE, S)
 *   - santana_dentro ...... Macapá (inclusive nó exato) e Oiapoque
 *   - santana_fora ........ Belém (fora do polígono Santana) e Salinópolis
 *   - borda_cobertura ..... Noronha, ilhas oceânicas e limites do retângulo IMBI5
 *   - borda_celula ........ nó exato, nó ±1e-6°, meio de célula e célula vizinha
 *   - aleatorio ........... 24 pontos reprodutíveis (seed fixa) no retângulo IMBI5
 *
 * Contrato de resposta: a API devolve `fator_conversao` (ζ, m), `incerteza` (m),
 * `modelo` e ecoa `lat`/`long` como strings. Para `fora_grid` não há valor:
 * ζ e incerteza ficam `null` na fixture (ausência, não zero inventado).
 *
 * Uso: node scripts/fetch-hgeohnor2025-parity-fixtures.mjs
 *
 * Requisitos: Node >= 22 (fetch global). Nenhuma dependência do app é importada.
 */

import fs from 'node:fs';
import path from 'node:path';

/* ------------------------------------------------------------------ */
/* Configuração (mesma política de lote/retry do app)                  */
/* ------------------------------------------------------------------ */

const API_URL = 'https://servicodados.ibge.gov.br/api/v1/hgeohnor/pontos';
const REPO_ROOT = path.join(import.meta.dirname, '..');
const MANIFEST_PATH = path.join(REPO_ROOT, 'public', 'geoid', 'hgeohnor2025-v1.json');
const OUTPUT_PATH = path.join(REPO_ROOT, 'src', 'lib', '__tests__', 'fixtures', 'hgeohnor2025-parity.json');

const BATCH_SIZE = 100;
const PAUSE_MS = 750;
const ATTEMPT_TIMEOUT_MS = 15_000;
const MAX_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = [1_000, 3_000];
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const URL_MAX = 6_000;
const RETRY_AFTER_MAX_MS = 30_000;

/** Piso do gate: o plano exige 100+; geramos 128 para cobrir todos os estratos. */
const MIN_SAMPLES = 120;

const MODELOS = new Set(['hgeoHNOR2025_IMBITUBA', 'hgeoHNOR2025_SANTANA', 'fora_grid']);

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round7 = (value) => Number(value.toFixed(7));
const round6 = (value) => Number(value.toFixed(6));
const round3 = (value) => Number(value.toFixed(3));

function normalizeLongitude(lon) {
  let value = lon;
  while (value > 180) value -= 360;
  while (value <= -180) value += 360;
  return value;
}

function retryDelayMs(attempt, retryAfterMs = null) {
  if (retryAfterMs !== null) return Math.min(retryAfterMs, RETRY_AFTER_MAX_MS);
  const base = RETRY_BACKOFF_MS[Math.min(attempt - 1, RETRY_BACKOFF_MS.length - 1)];
  return base + Math.round(base * 0.2 * Math.random());
}

function parseRetryAfter(value, now = Date.now()) {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

/** PRNG determinístico (mulberry32), para os pontos aleatórios reprodutíveis. */
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------------ */
/* Amostra estratificada                                               */
/* ------------------------------------------------------------------ */

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const imbi5 = manifest.grids.find((grid) => grid.chave === 'IMBI5');
const sant2 = manifest.grids.find((grid) => grid.chave === 'SANT2');
if (!imbi5 || !sant2) throw new Error('Manifesto HG25 sem as grades IMBI5/SANT2.');

/** Nó (row, col) mais próximo, com a geometria exata do binário. */
function nearestNode(grid, lat, lon) {
  const row = Math.round((lat - grid.lat0) / grid.latStep);
  const col = Math.round((lon - grid.lon0) / grid.lonStep);
  return { lat: grid.lat0 + row * grid.latStep, lon: grid.lon0 + col * grid.lonStep };
}

const points = [];
const seen = new Map();

function add(estrato, ponto, lat, lon) {
  const sample = { estrato, ponto, lat: round7(lat), lon: round7(lon) };
  const key = `${sample.lat},${sample.lon}`;
  const collision = seen.get(key);
  if (collision) {
    throw new Error(`Coordenada duplicada (${key}): "${ponto}" colide com "${collision}".`);
  }
  seen.set(key, ponto);
  points.push(sample);
}

/* --- Amazônia ----------------------------------------------------- */
add('amazonia', 'Manaus', -3.119, -60.0217);
add('amazonia', 'Acre oeste (Cruzeiro do Sul)', -7.6, -73.7);
add('amazonia', 'Pico da Neblina', 0.8, -66.0);
add('amazonia', 'Rio Negro (Barcelos)', -0.97, -62.93);
add('amazonia', 'Tefé', -3.35, -64.71);
add('amazonia', 'Tabatinga', -4.25, -69.94);
add('amazonia', 'Rio Branco', -9.97, -67.81);
add('amazonia', 'Porto Velho', -8.76, -63.9);
add('amazonia', 'Óbidos', -1.9, -55.52);
add('amazonia', 'Santarém', -2.44, -54.7);

/* --- Litoral ------------------------------------------------------- */
add('litoral', 'Santos', -23.96, -46.33);
add('litoral', 'Recife', -8.05, -34.88);
add('litoral', 'Salvador', -12.97, -38.5);
add('litoral', 'Belém (Mosqueiro)', -1.25, -48.42);
add('litoral', 'Fortaleza', -3.73, -38.52);
add('litoral', 'Rio de Janeiro', -22.91, -43.17);
add('litoral', 'Vitória', -20.32, -40.34);
add('litoral', 'Maceió', -9.67, -35.74);
add('litoral', 'Ilhéus', -14.79, -39.05);
add('litoral', 'São Luís', -2.53, -44.3);

/* --- Sul ----------------------------------------------------------- */
add('sul', 'Porto Alegre', -30.03, -51.23);
add('sul', 'Pelotas', -31.77, -52.34);
add('sul', 'Florianópolis', -27.6, -48.55);
add('sul', 'Curitiba', -25.43, -49.27);
add('sul', 'Chuí (extremo sul)', -33.69, -53.46);
add('sul', 'Foz do Iguaçu', -25.55, -54.58);
add('sul', 'Caxias do Sul', -29.17, -51.18);
add('sul', 'Lages', -27.82, -50.33);

/* --- Centro-Oeste -------------------------------------------------- */
add('centro_oeste', 'Cuiabá', -15.6, -56.1);
add('centro_oeste', 'Brasília', -15.79, -47.88);
add('centro_oeste', 'Campo Grande', -20.44, -54.65);
add('centro_oeste', 'Goiânia', -16.68, -49.25);
add('centro_oeste', 'Barra do Garças', -15.89, -52.26);
add('centro_oeste', 'Corumbá', -19.01, -57.65);
add('centro_oeste', 'Sinop', -11.86, -55.5);
add('centro_oeste', 'Rondonópolis', -16.47, -54.64);

/* --- Interior (N, NE, SE, S) --------------------------------------- */
add('interior', 'Palmas', -10.18, -48.33);
add('interior', 'Belo Horizonte', -19.92, -43.94);
add('interior', 'São Paulo', -23.55, -46.63);
add('interior', 'Campinas', -22.9, -47.06);
add('interior', 'Ribeirão Preto', -21.18, -47.81);
add('interior', 'Uberlândia', -18.92, -48.28);
add('interior', 'Montes Claros', -16.73, -43.86);
add('interior', 'Petrolina', -9.39, -40.5);
add('interior', 'Juazeiro do Norte', -7.21, -39.31);
add('interior', 'Teresina', -5.09, -42.8);
add('interior', 'Imperatriz', -5.53, -47.49);
add('interior', 'Marabá', -5.37, -49.12);
add('interior', 'Altamira', -3.2, -52.21);
add('interior', 'Boa Vista', 2.82, -60.67);
add('interior', 'Dourados', -22.22, -54.81);
add('interior', 'Londrina', -23.31, -51.16);
add('interior', 'Maringá', -23.42, -51.94);
add('interior', 'Chapecó', -27.1, -52.62);
add('interior', 'Passo Fundo', -28.26, -52.41);
add('interior', 'Santa Maria', -29.68, -53.8);
add('interior', 'Uruguaiana', -29.75, -57.09);
add('interior', 'Bagé', -31.33, -54.1);
add('interior', 'Rio Grande', -32.03, -52.1);
add('interior', 'Joinville', -26.3, -48.85);
add('interior', 'Vitória da Conquista', -14.85, -40.84);
add('interior', 'Feira de Santana', -12.27, -38.97);
add('interior', 'Natal', -5.79, -35.21);
add('interior', 'João Pessoa', -7.12, -34.86);
add('interior', 'Aracaju', -10.91, -37.07);

/* --- Santana dentro (polígono do Amapá) ---------------------------- */
const macapaNode = nearestNode(sant2, 0.0349, -51.0694);
add('santana_dentro', 'Macapá (centro)', 0.0349, -51.0694);
add('santana_dentro', 'Macapá (nó exato SANT2)', macapaNode.lat, macapaNode.lon);
add('santana_dentro', 'Oiapoque', 3.84, -51.83);
add('santana_dentro', 'Calçoene', 2.5, -51.0);

/* --- Santana fora (mas perto) -------------------------------------- */
add('santana_fora', 'Belém (centro, fora do polígono)', -1.4558, -48.4902);
add('santana_fora', 'Salinópolis (fora do polígono)', -0.62, -47.35);

/* --- Bordas de cobertura ------------------------------------------- */
add('borda_cobertura', 'Fernando de Noronha', -3.8576, -32.4297);
add('borda_cobertura', 'Atol das Rocas', -3.8653, -33.8092);
add('borda_cobertura', 'Trindade', -20.5059, -29.3208);
add('borda_cobertura', 'São Pedro e São Paulo', 0.9167, -29.35);
add('borda_cobertura', 'Oceano a leste de Vitória', -20.0, -36.0);
add('borda_cobertura', 'Oceano ao sul de Rio Grande', -33.0, -52.0);
add('borda_cobertura', 'Canto NW da IMBI5', imbi5.lat1, imbi5.lon0);
add('borda_cobertura', 'Canto NE da IMBI5', imbi5.lat1, imbi5.lon1);
add('borda_cobertura', 'Canto SW da IMBI5', imbi5.lat0, imbi5.lon0);
add('borda_cobertura', 'Canto SE da IMBI5', imbi5.lat0, imbi5.lon1);
add('borda_cobertura', '1e-4° a leste do limite', -20.0, imbi5.lon1 + 1e-4);
add('borda_cobertura', '1e-4° ao sul do limite', imbi5.lat0 - 1e-4, -46.0);
add('borda_cobertura', '1e-4° a oeste do limite', -20.0, imbi5.lon0 - 1e-4);
add('borda_cobertura', '1e-4° ao norte do limite', imbi5.lat1 + 1e-4, -60.0);

/* --- Bordas de célula (nó, nó ±1e-6°, meio e célula vizinha) -------- */
const spNode = nearestNode(imbi5, -23.5505, -46.6333);
const bsbNode = nearestNode(imbi5, -15.79, -47.88);
const manausNode = nearestNode(imbi5, -3.119, -60.0217);
const serraNode = nearestNode(imbi5, -22.95, -43.28);

add('borda_celula', 'SP nó exato', spNode.lat, spNode.lon);
add('borda_celula', 'SP nó +1e-6°', spNode.lat + 1e-6, spNode.lon + 1e-6);
add('borda_celula', 'SP nó -1e-6°', spNode.lat - 1e-6, spNode.lon - 1e-6);
add('borda_celula', 'SP meio de célula NE', spNode.lat + imbi5.latStep / 2, spNode.lon + imbi5.lonStep / 2);
add('borda_celula', 'SP meio de célula NW', spNode.lat + imbi5.latStep / 2, spNode.lon - imbi5.lonStep / 2);
add('borda_celula', 'SP centro da célula a leste', spNode.lat + imbi5.latStep / 2, spNode.lon + 1.5 * imbi5.lonStep);
add('borda_celula', 'SP nó vizinho a leste', spNode.lat, spNode.lon + imbi5.lonStep);
add('borda_celula', 'SP nó vizinho ao norte', spNode.lat + imbi5.latStep, spNode.lon);

add('borda_celula', 'BSB nó exato', bsbNode.lat, bsbNode.lon);
add('borda_celula', 'BSB nó +1e-6°', bsbNode.lat + 1e-6, bsbNode.lon + 1e-6);
add('borda_celula', 'BSB meio de célula NE', bsbNode.lat + imbi5.latStep / 2, bsbNode.lon + imbi5.lonStep / 2);
add(
  'borda_celula',
  'BSB centro da célula ao norte',
  bsbNode.lat + 1.5 * imbi5.latStep,
  bsbNode.lon + imbi5.lonStep / 2
);
add('borda_celula', 'BSB nó vizinho a leste', bsbNode.lat, bsbNode.lon + imbi5.lonStep);

add('borda_celula', 'Manaus nó exato', manausNode.lat, manausNode.lon);
add('borda_celula', 'Manaus nó +1e-6°', manausNode.lat + 1e-6, manausNode.lon + 1e-6);
add('borda_celula', 'Manaus meio de célula NE', manausNode.lat + imbi5.latStep / 2, manausNode.lon + imbi5.lonStep / 2);

add('borda_celula', 'Serra do Mar nó exato', serraNode.lat, serraNode.lon);
add(
  'borda_celula',
  'Serra do Mar meio de célula NE',
  serraNode.lat + imbi5.latStep / 2,
  serraNode.lon + imbi5.lonStep / 2
);

/* --- 24 pontos aleatórios reprodutíveis no retângulo IMBI5 ---------- */
const random = mulberry32(0x5eed2025);
for (let index = 0; index < 24; index += 1) {
  const lat = round6(-33.5 + random() * 39.0);
  const lon = round6(-72.0 + random() * 38.0);
  add('aleatorio', `aleatório #${index + 1}`, lat, lon);
}

if (points.length < MIN_SAMPLES) {
  throw new Error(`Amostra com ${points.length} pontos; o gate exige pelo menos ${MIN_SAMPLES}.`);
}

/* ------------------------------------------------------------------ */
/* Consulta à API                                                      */
/* ------------------------------------------------------------------ */

function buildUrl(batch) {
  const params = encodeURIComponent(JSON.stringify(batch.map((point) => ({ lat: point.lat, lon: point.lon }))));
  return `${API_URL}?pontos=${params}`;
}

async function fetchBatch(url, stats) {
  for (let attempt = 1; ; attempt += 1) {
    let response;
    try {
      response = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
      });
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'Timeout';
      if (!timedOut || attempt >= MAX_ATTEMPTS) {
        throw new Error(`Falha de rede na consulta (tentativa ${attempt}/${MAX_ATTEMPTS}): ${error.message}`, {
          cause: error,
        });
      }
      stats.retries += 1;
      await sleepMs(retryDelayMs(attempt));
      continue;
    }

    if (response.ok) {
      stats.requests += 1;
      return response.json();
    }

    if (!RETRYABLE_STATUS.has(response.status) || attempt >= MAX_ATTEMPTS) {
      const body = await response.text().catch(() => '');
      throw new Error(
        `A API hgeoHNOR respondeu HTTP ${response.status} após ${attempt} tentativa(s)` +
          `${body ? `: ${body.slice(0, 200)}` : ''}.`
      );
    }

    const retryAfter = parseRetryAfter(response.headers.get('Retry-After'));
    stats.retries += 1;
    await sleepMs(retryDelayMs(attempt, retryAfter));
  }
}

/** GET com subdivisão recursiva quando a URL passa de {@link URL_MAX}. */
async function fetchPoints(batch, stats) {
  const url = buildUrl(batch);
  if (url.length >= URL_MAX) {
    if (batch.length === 1) {
      throw new Error(`Ponto com URL longa demais (${url.length} >= ${URL_MAX}).`);
    }
    const mid = Math.ceil(batch.length / 2);
    const first = await fetchPoints(batch.slice(0, mid), stats);
    const second = await fetchPoints(batch.slice(mid), stats);
    return [...first, ...second];
  }
  const data = await fetchBatch(url, stats);
  if (!Array.isArray(data)) {
    throw new Error(`A API hgeoHNOR não devolveu uma lista (${typeof data}).`);
  }
  return data;
}

function parseItem(item, expected, context) {
  if (!item || typeof item !== 'object') {
    throw new Error(`${context}: item de resposta não é um objeto.`);
  }

  const lat = Number(item.lat);
  const lon = normalizeLongitude(Number(item.long));
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat - expected.lat) > 5e-6 ||
    Math.abs(lon - expected.lon) > 5e-6
  ) {
    throw new Error(
      `${context}: API devolveu (${item.lat}, ${item.long}) para ` +
        `(${expected.lat}, ${expected.lon}); resposta fora de ordem.`
    );
  }

  const modelo = typeof item.modelo === 'string' ? item.modelo.trim() : '';
  if (!MODELOS.has(modelo)) {
    throw new Error(
      `${context}: modelo desconhecido "${modelo}" (fator_conversao=${JSON.stringify(item.fator_conversao)}).`
    );
  }

  if (modelo === 'fora_grid') {
    if (item.fator_conversao !== 'fora_grid') {
      throw new Error(`${context}: modelo fora_grid com fator_conversao=${JSON.stringify(item.fator_conversao)}.`);
    }
    return {
      lat: round6(lat),
      lon: round6(lon),
      zeta: null,
      incerteza: null,
      modelo,
      estrato: expected.estrato,
      ponto: expected.ponto,
    };
  }

  const zeta = Number(item.fator_conversao);
  const incerteza = Number(item.incerteza);
  if (!Number.isFinite(zeta) || !Number.isFinite(incerteza)) {
    throw new Error(`${context}: ζ/incerteza não numéricos (${item.fator_conversao}, ${item.incerteza}).`);
  }

  return {
    lat: round6(lat),
    lon: round6(lon),
    zeta: round3(zeta),
    incerteza: round3(incerteza),
    modelo,
    estrato: expected.estrato,
    ponto: expected.ponto,
  };
}

async function collectSamples() {
  const stats = { requests: 0, retries: 0, batches: 0 };
  const amostras = [];

  for (let start = 0; start < points.length; start += BATCH_SIZE) {
    const batch = points.slice(start, start + BATCH_SIZE);
    stats.batches += 1;
    const data = await fetchPoints(batch, stats);
    if (data.length !== batch.length) {
      throw new Error(
        `Lote ${stats.batches}: API devolveu ${data.length} itens para ${batch.length} pontos; ` +
          'o contrato de ordem não pode ser verificado.'
      );
    }
    data.forEach((item, index) => {
      amostras.push(parseItem(item, batch[index], `lote ${stats.batches} item ${index} "${batch[index].ponto}"`));
    });
    if (start + BATCH_SIZE < points.length) await sleepMs(PAUSE_MS);
  }

  return { amostras, stats };
}

/* ------------------------------------------------------------------ */
/* Relatório                                                           */
/* ------------------------------------------------------------------ */

function report(amostras, stats) {
  const order = [];
  const byStratum = new Map();
  for (const sample of amostras) {
    if (!byStratum.has(sample.estrato)) {
      byStratum.set(sample.estrato, { total: 0, fora: 0, modelos: new Set() });
      order.push(sample.estrato);
    }
    const entry = byStratum.get(sample.estrato);
    entry.total += 1;
    entry.modelos.add(sample.modelo);
    if (sample.modelo === 'fora_grid') entry.fora += 1;
  }

  const modeloCounts = { IMBITUBA: 0, SANTANA: 0, fora_grid: 0 };
  for (const sample of amostras) {
    if (sample.modelo === 'hgeoHNOR2025_IMBITUBA') modeloCounts.IMBITUBA += 1;
    else if (sample.modelo === 'hgeoHNOR2025_SANTANA') modeloCounts.SANTANA += 1;
    else modeloCounts.fora_grid += 1;
  }

  console.log('\nParidade hgeoHNOR2025 — amostra consultada na API oficial');
  console.log(`capturedAt: ${new Date().toISOString()} | lotes: ${stats.batches} | requests: ${stats.requests}`);
  console.log(`retries: ${stats.retries} | pontos: ${amostras.length}`);
  console.log('\nestrato            n   fora_grid  modelos');
  for (const estrato of order) {
    const entry = byStratum.get(estrato);
    console.log(
      `${estrato.padEnd(18)} ${String(entry.total).padStart(3)} ${String(entry.fora).padStart(9)}   ` +
        [...entry.modelos].sort().join(', ')
    );
  }
  console.log(
    `\ntotal: ${amostras.length} | IMBITUBA ${modeloCounts.IMBITUBA} | SANTANA ${modeloCounts.SANTANA} | ` +
      `fora_grid ${modeloCounts.fora_grid}`
  );
}

/* ------------------------------------------------------------------ */
/* Main                                                                */
/* ------------------------------------------------------------------ */

async function main() {
  console.log(`Consultando ${points.length} pontos em ${API_URL} (lotes de ${BATCH_SIZE}, pausa ${PAUSE_MS} ms)...`);
  const { amostras, stats } = await collectSamples();
  report(amostras, stats);

  const fixture = {
    capturedAt: new Date().toISOString(),
    api: API_URL,
    amostras,
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  const temporaryPath = `${OUTPUT_PATH}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(fixture, null, 2)}\n`);
  fs.renameSync(temporaryPath, OUTPUT_PATH);
  console.log(`\nFixture gravada em ${path.relative(REPO_ROOT, OUTPUT_PATH)}.`);
}

try {
  await main();
} catch (error) {
  console.error(`\nFALHA: ${error.message}`);
  console.error('A fixture NÃO foi gravada: nenhum valor foi inventado para cobrir a falha da API.');
  process.exit(1);
}
