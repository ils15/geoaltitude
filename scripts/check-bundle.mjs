#!/usr/bin/env node
/* global process, console -- script de build roda no Node, não no bundle de browser */
/**
 * Orçamento de bundle pós-build + invariantes de carregamento offline (sem
 * dependências externas).
 *
 * Roda sobre o `dist/` já gerado por `npm run build` e falha (exit 1) se:
 *
 *   Tamanho
 *   a) o chunk de entrada `index-<hash>.js` passar de 2,5 MB;
 *   b) o chunk do EGM96 `egm96-universal.esm-<hash>.js` passar de 3,2 MB;
 *   c) o total de JS em `dist/assets` passar de 7,5 MB;
 *   d) faltar algum chunk esperado (egm96, xlsx, jspdf, report, preload-helper)
 *      — os nomes precisam casar inteiros, não só prefixo;
 *
 *   Offline / PWA (regressões que quebram o app aberto sem rede)
 *   e) `dist/index.html` tiver `modulepreload` de jspdf/xlsx/report (chunks que
 *      ficam fora do precache — ver `globIgnores` no vite.config.ts);
 *   f) o entry importar estaticamente `./jspdf-…`, `./xlsx-…` ou `./report-…`;
 *   g) algum import estático do entry não estiver no precache de `dist/sw.js`;
 *   h) `dist/sw.js` não precachear o EGM96/entry/preload-helper/report, ou precachear
 *      jspdf/xlsx (efeito colateral de mexer no `globIgnores`);
 *   i) `dist/novidades.html` não existir, não citar a versão do package.json,
 *      contiver `[Unreleased]` ou `<script>` inline (precache não é exigido);
 *   j) `dist/sw.js` deixar o `NavigationRoute` capturar `novidades.html` (falta a
 *      denylist) ou não registrar a rota `novidades-page` — nesse caso clicar em
 *      "Novidades" fora do precache devolve a casca do SPA e o app reabre;
 *   k) `dist/sw.js` precachear `novidades.html` (é gerada depois do manifest do
 *      Workbox; precacheá-la custaria o install para todos e revisão instável).
 *
 *   Grade GEO1 offline
 *   l) `dist/geoid/br-hgeohnor2025-v1.geo1` faltar, divergir de `bytes`/`sha256`
 *      do manifesto `geoid/br-hgeohnor2025-v1.json`, ou passar de 2 MiB;
 *   m) o `.geo1` não estiver no precache de `dist/sw.js` (o app não abre offline
 *      com `fetch('geoid/br-hgeohnor2025-v1.geo1')`) ou faltar a rota de
 *      segurança `hgeohnor2025-grid`;
 *   n) qualquer `.bin` HG25 (`hgeohnor2025-v<N>.bin`, não só v1) entrar no
 *      precache — ele é só uma ponte de uma release e não pode onerar o install;
 *      o guard do `.geo1` também recusa versão diferente da publicada;
 *   o) `egm2008-10.bin` (4,7 MB) entrar no precache — o teto de 4 MiB esconderia
 *      a regressão até o próximo visitante pagar o download;
 *   p) o precache total (somatório dos arquivos referenciados por `dist/sw.js`
 *      em disco) passar de 7 MiB — instalação offline cresce sem limite;
 *   q) um `.geo1` de **candidato** em `dist/geoid/candidates/` (ex.:
 *      `us-geoid18-2019.geo1`) entrar no precache — candidato não entra no
 *      precache nem em `includeAssets`; a UI o lista (Experimental/Indisponível)
 *      sem download automático, então o install não pode pagar o download.
 *
 * Uso: node scripts/check-bundle.mjs [--dir=dist]
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const MB = 1024 * 1024;

const LIMITS = {
  entry: 2.5 * MB,
  egm96: 3.2 * MB,
  total: 7.5 * MB,
  /** Teto do precache total instalado pelo service worker. */
  precacheTotal: 7 * MB,
};

/** Grade GEO1 publicada: binário, manifesto e teto de 2 MiB por arquivo precacheado. */
const GEO1 = {
  bin: 'geoid/br-hgeohnor2025-v1.geo1',
  manifest: 'geoid/br-hgeohnor2025-v1.json',
  binaryId: 'hgeohnor2025',
  cacheName: 'hgeohnor2025-grid',
  maxBytes: 2 * MB,
};

/** HG25 antigo: ponte de uma release, nunca precacheado (qualquer versão). */
const LEGACY_HG25_BIN_RE = /^hgeohnor2025-v\d+\.bin$/;

/** GEO1 publicado: o instalado é v1, mas o guard reconhece qualquer versão. */
const GEO1_BIN_RE = /^br-hgeohnor2025-v\d+\.geo1$/;

/** Grade global pesada que deve ficar FORA do precache (rota `egm2008-grid`). */
const EGM2008_BIN = 'egm2008-10.bin';

/**
 * Candidatos GEO1 (`public/geoid/candidates/`): fora do precache. A UI lista
 * US/NZ como Experimentais (com atribuição) e AU como Indisponível (sem
 * download), mas nunca por precache automático. A lista de nomes sai do
 * `dist/`, então qualquer candidato novo entra no guard sem editar o script.
 */
const CANDIDATE_GEO1_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*\.geo1$/;

/** Hash emitido pelo bundler: 8 caracteres base64-url. */
const H = '[A-Za-z0-9_-]{8}';

/** Nomes estritos dos chunks que o build precisa emitir (sem prefixo solto). */
const CHUNKS = {
  entry: new RegExp(`^index-${H}\\.js$`),
  egm96: new RegExp(`^egm96-universal\\.esm-${H}\\.js$`),
  xlsx: new RegExp(`^xlsx-${H}\\.js$`),
  jspdf: new RegExp(`^jspdf-${H}\\.js$`),
  report: new RegExp(`^report-${H}\\.js$`),
  preloadHelper: new RegExp(`^preload-helper-${H}\\.js$`),
};

/** Chunks carregados sob demanda: precisam existir separados do entry. */
const REQUIRED_CHUNKS = ['egm96', 'xlsx', 'jspdf', 'report', 'preloadHelper'];

/**
 * Chunks que NÃO podem ser pré-carregados pelo entry nem importados estaticamente:
 * são pesados e carregados só sob demanda (`import()`).
 */
const DEFERRED_CHUNKS = ['jspdf', 'xlsx', 'report'];

/**
 * Chunks que NÃO podem estar no precache (`globIgnores` no vite.config.ts): o install
 * do service worker economiza ~1,24 MB e eles entram em `export-chunks` no 1º uso.
 */
const UNPRECACHED_CHUNKS = ['jspdf', 'xlsx'];

/** Chunks cujo precache é obrigatório para o app abrir offline. */
const PRECACHED_CHUNKS = ['entry', 'egm96', 'preloadHelper', 'report'];

const dirArg = process.argv.find((a) => a.startsWith('--dir='));
const distDir = join(ROOT, dirArg ? dirArg.slice('--dir='.length) : 'dist');
const assetsDir = join(distDir, 'assets');
const candidateDir = join(distDir, 'geoid/candidates');
/** Candidatos copiados para o build (`public/geoid/candidates/`). */
const candidateFiles = existsSync(candidateDir)
  ? readdirSync(candidateDir)
      .filter((file) => CANDIDATE_GEO1_RE.test(file))
      .sort()
  : [];

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} kB`;
const mb = (bytes) => `${(bytes / MB).toFixed(2)} MB`;
const list = (items) => items.map((i) => `\`${i}\``).join(', ');

let files;
try {
  files = readdirSync(assetsDir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => ({ name: f, size: statSync(join(assetsDir, f)).size }))
    .sort((a, b) => a.name.localeCompare(b.name));
} catch {
  console.error(`check-bundle: nenhum bundle em ${assetsDir}. Rode "npm run build" antes.`);
  process.exit(1);
}

if (files.length === 0) {
  console.error(`check-bundle: ${assetsDir} não tem arquivos .js. Rode "npm run build" antes.`);
  process.exit(1);
}

const failures = [];
const names = files.map((f) => f.name);
const total = files.reduce((sum, f) => sum + f.size, 0);
const byName = (pattern) => files.filter((f) => pattern.test(f.name)).sort((a, b) => b.size - a.size)[0];

// ---------------------------------------------------------------- tamanhos

const entry = byName(CHUNKS.entry);
if (!entry) failures.push(`chunk de entrada ${CHUNKS.entry} não encontrado em dist/assets`);
else if (entry.size > LIMITS.entry) failures.push(`${entry.name} tem ${mb(entry.size)} (limite ${mb(LIMITS.entry)})`);

const egm96 = byName(CHUNKS.egm96);
if (egm96 && egm96.size > LIMITS.egm96)
  failures.push(`${egm96.name} tem ${mb(egm96.size)} (limite ${mb(LIMITS.egm96)})`);

if (total > LIMITS.total) failures.push(`total de JS ${mb(total)} (limite ${mb(LIMITS.total)})`);

// ------------------------------------------------- nomes estritos dos chunks

for (const label of REQUIRED_CHUNKS) {
  if (!names.some((n) => CHUNKS[label].test(n)))
    failures.push(`chunk ${label} ausente em dist/assets (esperado casar ${CHUNKS[label]})`);
}

// ------------------------------------- invariantes de carregamento (offline)

const htmlPath = join(distDir, 'index.html');
if (!existsSync(htmlPath)) {
  failures.push('dist/index.html ausente — o build não gerou a página de entrada');
} else {
  const html = readFileSync(htmlPath, 'utf8');
  const preloadHrefs = [...html.matchAll(/<link\b[^>]*>/g)]
    .filter((m) => /\brel=["']modulepreload["']/.test(m[0]))
    .map((m) => (m[0].match(/\bhref=["']([^"']+)["']/) ?? [])[1])
    .filter(Boolean);

  for (const label of DEFERRED_CHUNKS) {
    if (preloadHrefs.some((href) => CHUNKS[label].test(basename(href))))
      failures.push(
        `dist/index.html faz modulepreload do chunk \`${label}\` (chunk fora do precache: app não abre offline)`
      );
  }
}

// ------------------------------------------- página pública de novidades

const novidadesPath = join(distDir, 'novidades.html');
if (!existsSync(novidadesPath)) {
  failures.push('dist/novidades.html ausente — o build não gerou a página de novidades');
} else {
  const novidades = readFileSync(novidadesPath, 'utf8');
  let pkgVersion;
  try {
    pkgVersion = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
  } catch {
    failures.push('package.json inválido — não foi possível conferir a versão da página de novidades');
  }

  if (pkgVersion && !novidades.includes(pkgVersion))
    failures.push(`dist/novidades.html não contém a versão atual (${pkgVersion})`);
  if (novidades.includes('[Unreleased]'))
    failures.push('dist/novidades.html contém o placeholder [Unreleased] (o CHANGELOG ainda não foi fechado)');
  if (/<script\b/i.test(novidades))
    failures.push('dist/novidades.html contém <script> inline (a página gerada deve ser 100% estática)');
}

/**
 * Imports estáticos do entry no bundle já minificado: `from"./x.js"` (named/default)
 * e `import"./x.js"` (efeito colateral, sem `from`). O `import` precisa vir colado a
 * uma aspa relativa — `import(` (dinâmico), `import.meta` e os literais de
 * `__vite__mapDeps` (`"assets/…"`, sem `./`) não casam, então não há falso positivo
 * em build saudável.
 */
const STATIC_RELATIVE_IMPORT = /(?:from\s*|import\s*)["']\.\/([^"']+)["']/g;
const entryImports = [];
if (entry) {
  const source = readFileSync(join(assetsDir, entry.name), 'utf8');
  for (const m of source.matchAll(STATIC_RELATIVE_IMPORT)) entryImports.push(m[1]);

  for (const label of DEFERRED_CHUNKS) {
    const re = new RegExp(`(?:from\\s*|import\\s*)["']\\./${label}-`);
    if (re.test(source))
      failures.push(`${entry.name} importa o chunk \`${label}\` estaticamente (deve ser import() dinâmico)`);
  }
}

// ------------------------------------------------------ precache do service worker

const swPath = join(distDir, 'sw.js');
/** URLs no precache do Workbox (`precacheAndRoute([{url:"...",revision:...}, …])`). */
let precacheUrls = [];
let precache = [];
let swSource = '';
if (!existsSync(swPath)) {
  failures.push('dist/sw.js ausente — PWA/service worker não foi gerado');
} else {
  const sw = (swSource = readFileSync(swPath, 'utf8'));
  const start = sw.indexOf('precacheAndRoute([');
  const end = start === -1 ? -1 : sw.indexOf('],', start);
  const precacheSection = start === -1 ? '' : sw.slice(start, end === -1 ? undefined : end);
  precacheUrls = [...precacheSection.matchAll(/\{url:"([^"]+)"/g)].map((m) => m[1]);
  precache = precacheUrls.map((u) => basename(u));

  for (const label of PRECACHED_CHUNKS) {
    if (!precache.some((n) => CHUNKS[label].test(n)))
      failures.push(`dist/sw.js não precacheia o chunk \`${label}\` (o app depende dele sem rede)`);
  }
  for (const label of UNPRECACHED_CHUNKS) {
    if (precache.some((n) => CHUNKS[label].test(n)))
      failures.push(`dist/sw.js precacheia o chunk \`${label}\` (deveria ficar fora do install, ver globIgnores)`);
  }
  if (!precache.includes('index.html'))
    failures.push('dist/sw.js não precacheia index.html (abertura offline quebrada)');

  /**
   * O fallback de navegação do SPA só pode valer para rotas que ELE deve servir.
   * O trecho inspecionado vai do `NavigationRoute(` até o `]})` que fecha as opções
   * (`{denylist:[…]}`) — curto o bastante para não herdar o texto da rota
   * `novidades-page` logo depois, que mascararia a denylist ausente.
   */
  const navHandler = /createHandlerBoundToURL\(\s*["'][^"']*index\.html["']\s*\)/.exec(sw);
  if (!navHandler) {
    failures.push('dist/sw.js sem NavigationRoute para index.html (fallback de navegação ausente)');
  } else {
    const navStart = sw.lastIndexOf('NavigationRoute(', navHandler.index);
    const navEnd = sw.indexOf(']})', navHandler.index);
    const navRoute = navStart === -1 ? '' : sw.slice(navStart, navEnd === -1 ? navHandler.index + 200 : navEnd + 3);

    if (!/denylist:\[/.test(navRoute) || !/novidades/.test(navRoute))
      failures.push(
        'dist/sw.js: NavigationRoute de index.html sem denylist para novidades.html — clicar em "Novidades" devolveria a casca do SPA (o app reabre)'
      );
  }

  if (!sw.includes('novidades-page'))
    failures.push('dist/sw.js não registra a rota `novidades-page` (a página de novidades ficaria sem cache/offline)');

  if (precache.includes('novidades.html'))
    failures.push('dist/sw.js precacheia novidades.html (deve ficar fora do install — ver globIgnores)');

  for (const imported of entryImports) {
    if (!precache.includes(imported))
      failures.push(`import estático do entry \`${imported}\` não está no precache de dist/sw.js`);
  }

  // ------------------------------------------------ grade GEO1 (offline)
  const relUrl = (u) => u.replace(/^\//, '').split('?')[0];
  if (!precacheUrls.some((u) => relUrl(u) === GEO1.bin))
    failures.push(`dist/sw.js não precacheia \`${GEO1.bin}\` (o app não abre offline com a grade GEO1)`);

  const otherGeo1 = precache.filter((n) => GEO1_BIN_RE.test(n) && n !== basename(GEO1.bin));
  if (otherGeo1.length > 0)
    failures.push(
      `dist/sw.js precacheia versão(ões) GEO1 não publicada(s): ${list(otherGeo1)} ` +
        `(o arquivo da release é \`${basename(GEO1.bin)}\`)`
    );

  if (!sw.includes(GEO1.cacheName))
    failures.push(
      `dist/sw.js não registra a rota \`${GEO1.cacheName}\` (a grade GEO1 ficaria sem fallback CacheFirst fora do precache)`
    );

  // A ponte HG25 não pode voltar ao install em NENHUMA versão: um `.bin` v2
  // esquecido no precache teria passado pelo basename exato de v1.
  const legacyPrecached = precache.filter((n) => LEGACY_HG25_BIN_RE.test(n));
  if (legacyPrecached.length > 0)
    failures.push(
      `dist/sw.js precacheia HG25 antigo (${list(legacyPrecached)}); ` + `só o .geo1 publicado deve entrar no install`
    );

  // O EGM2008 (4,7 MB) tem rota própria; entrar no precache onera o install e o
  // teto de 4 MiB mascararia a regressão até o próximo visitante pagar a conta.
  if (precache.some((n) => n === EGM2008_BIN))
    failures.push(`dist/sw.js precacheia \`${EGM2008_BIN}\` (4,7 MB; deve ficar sob demanda na rota egm2008-grid)`);

  // Candidato não tem download automático: a UI lista o modelo (Experimental ou
  // Indisponível), mas nenhum `.geo1` de candidato pode entrar no install — o
  // precache só oneraria o visitante sem o app buscá-lo por conta própria.
  const candidatePrecached = precache.filter((name) => candidateFiles.includes(name));
  if (candidatePrecached.length > 0)
    failures.push(
      `dist/sw.js precacheia candidato(s) GEO1 (${list(candidatePrecached)}); ` +
        'candidato fica em public/geoid/candidates/ e não entra no precache; a UI o lista sem download automático'
    );
}

// ------------------------------------------ integridade da grade GEO1 em dist

const geo1BinPath = join(distDir, GEO1.bin);
const geo1ManifestPath = join(distDir, GEO1.manifest);
let geo1Bytes = 0;
if (!existsSync(geo1BinPath)) {
  failures.push(`${GEO1.bin} ausente em dist — a grade offline não foi copiada para o build`);
} else {
  geo1Bytes = statSync(geo1BinPath).size;
  if (geo1Bytes > GEO1.maxBytes)
    failures.push(`${GEO1.bin} tem ${mb(geo1Bytes)} (limite por arquivo ${mb(GEO1.maxBytes)})`);

  if (!existsSync(geo1ManifestPath)) {
    failures.push(`${GEO1.manifest} ausente em dist — não é possível conferir bytes/sha256 da grade`);
  } else {
    let manifest;
    try {
      manifest = JSON.parse(readFileSync(geo1ManifestPath, 'utf8'));
    } catch {
      failures.push(`${GEO1.manifest} inválido (não é JSON)`);
    }
    if (manifest) {
      if (manifest.bytes !== geo1Bytes)
        failures.push(`${GEO1.bin}: ${geo1Bytes} B no dist ≠ ${manifest.bytes} B do manifesto`);
      const sha256 = createHash('sha256').update(readFileSync(geo1BinPath)).digest('hex');
      if (manifest.sha256 !== sha256) failures.push(`${GEO1.bin}: sha256 ${sha256} ≠ ${manifest.sha256} do manifesto`);
      if (manifest.binaryId !== GEO1.binaryId)
        failures.push(`${GEO1.manifest}: binaryId ${manifest.binaryId} ≠ ${GEO1.binaryId}`);
    }
  }
}

// ------------------------------------------------------------------- relatório

const pad = (s, n) => String(s).padEnd(n);
console.log(`\nBundle em ${assetsDir}\n`);
console.log(`${pad('chunk', 40)}${pad('tamanho', 12)}limite`);
console.log('-'.repeat(64));
for (const f of files) {
  let limit = '';
  if (entry && f.name === entry.name) limit = `<= ${mb(LIMITS.entry)}`;
  if (egm96 && f.name === egm96.name) limit = `<= ${mb(LIMITS.egm96)}`;
  console.log(`${pad(f.name, 40)}${pad(kb(f.size), 12)}${limit}`);
}
console.log('-'.repeat(64));
console.log(`${pad(`TOTAL JS (${files.length} chunks)`, 40)}${pad(kb(total), 12)}<= ${mb(LIMITS.total)}`);
console.log(
  `\nChunks sob demanda: ${REQUIRED_CHUNKS.map((label) => {
    const hit = files.find((f) => CHUNKS[label].test(f.name));
    return `${label}=${hit ? kb(hit.size) : 'AUSENTE'}`;
  }).join('  ')}\n`
);
// ---------------------------------------------- relatório do precache / HG25

let precacheBytes = 0;
const precacheMissing = [];
const uniquePrecacheUrls = [...new Set(precacheUrls)];
for (const u of uniquePrecacheUrls) {
  const p = join(distDir, u.replace(/^\//, '').split('?')[0]);
  if (existsSync(p)) precacheBytes += statSync(p).size;
  else precacheMissing.push(u);
}
if (precacheMissing.length > 0)
  failures.push(`precache referencia arquivo(s) ausente(s) em dist: ${list(precacheMissing)}`);

// O precache é o custo de instalação de todo visitante: sem teto, uma grade
// nova entra no SW e ninguém percebe até o download crescer.
if (precacheBytes > LIMITS.precacheTotal)
  failures.push(`precache total ${mb(precacheBytes)} (limite ${mb(LIMITS.precacheTotal)})`);

if (precache.length > 0)
  console.log(
    `Precache (${precache.length} entradas, ${uniquePrecacheUrls.length} URLs únicas, ${mb(precacheBytes)} em disco, limite ${mb(LIMITS.precacheTotal)}): ${list(precache)}\n`
  );

if (geo1Bytes > 0) {
  const geo1Precached = precache.some((n) => GEO1_BIN_RE.test(n));
  const legacyPrecached = precache.filter((n) => LEGACY_HG25_BIN_RE.test(n));
  console.log(
    `Grade GEO1: \`${GEO1.bin}\` ${mb(geo1Bytes)} (teto ${mb(GEO1.maxBytes)}), ` +
      `precache=${geo1Precached ? 'sim' : 'NÃO'}, ` +
      `rota=${swSource.includes(GEO1.cacheName) ? 'sim' : 'NÃO'}, ` +
      `HG25 antigo no precache=${legacyPrecached.length > 0 ? list(legacyPrecached) : 'não'}, ` +
      `\`${EGM2008_BIN}\` no precache=${precache.includes(EGM2008_BIN) ? 'SIM' : 'não'}\n`
  );
}

if (failures.length > 0) {
  console.error('check-bundle: orçamento/invariantes quebrados');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log('check-bundle: OK — limites e invariantes offline respeitados.');
