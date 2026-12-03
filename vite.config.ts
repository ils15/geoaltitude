import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Versão do app (fonte única: package.json). Lida por `readFileSync` + `URL`
 * relativo a este arquivo — não por `import … with { type: 'json' }`, que ainda
 * é sintaxe experimental/atrelada ao formato do bundler no config ESM do Vite.
 */
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * Emite `dist/version.json` (`{ version, commit?, builtAt }`) no fim do build.
 *
 * O `version` sai do package.json; `commit` só existe quando o build roda no
 * GitHub Actions (`GITHUB_SHA`) — localmente o campo é omitido em vez de virar
 * `undefined`/`"unknown"`. Não é asset do bundle, então não entra no precache do
 * service worker nem no orçamento do check-bundle.
 */
function versionManifest(): Plugin {
  let outDir = path.resolve(import.meta.dirname, 'dist');
  return {
    name: 'emit-version-json',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const manifest: { version: string; commit?: string; builtAt: string } = {
        version: pkg.version,
        builtAt: new Date().toISOString(),
      };
      if (process.env.GITHUB_SHA) manifest.commit = process.env.GITHUB_SHA;
      writeFileSync(path.join(outDir, 'version.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    },
  };
}

/**
 * Emite `dist/novidades.html` a partir do `CHANGELOG.md` no fim do build.
 *
 * O gerador roda como processo Node (`scripts/build-changelog-page.mjs`) para
 * manter o config do Vite sem importar um `.mjs` sem tipos. O `globIgnores` do
 * Workbox mantém a página fora do precache; ela continua servida estaticamente
 * pelo `vite preview`/GitHub Pages. O `base` resolvido alimenta o link "voltar"
 * (`/geoaltitude/` no Pages).
 */
function changelogPage(): Plugin {
  let outDir = path.resolve(import.meta.dirname, 'dist');
  let base = './';
  return {
    name: 'emit-changelog-page',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      base = config.base;
    },
    closeBundle() {
      execFileSync(
        process.execPath,
        [
          path.resolve(import.meta.dirname, 'scripts/build-changelog-page.mjs'),
          `--out=${path.join(outDir, 'novidades.html')}`,
          `--base=${base}`,
        ],
        { stdio: 'inherit' }
      );
    },
  };
}

export default defineConfig(() => {
  return {
    // Versão do build disponível em runtime (`__APP_VERSION__` no rodapé).
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
    },
    build: {
      rolldownOptions: {
        output: {
          // O egm96 e o xlsx já viram chunks próprios por causa dos `import()` dinâmicos
          // (nome derivado do módulo). O jsPDF não: ele é estático em report.ts e, sem
          // grupo nomeado, suas dependências opcionais (canvg, html2canvas, dompurify)
          // saem como `index.es-*`/`purify.es-*`, sem nome estável para o precache/PWA
          // nem para o orçamento de bundle. O grupo abaixo mantém toda a exportação de
          // PDF num único chunk carregado sob demanda (ReportButton usa `import()`).
          codeSplitting: {
            groups: [
              {
                // O helper de preload do Vite é dependência do caminho de carregamento
                // dinâmico que o export de PDF usa. Como o grupo `jspdf` tem
                // `includeDependenciesRecursively` ligado por padrão, sem um grupo
                // anterior o helper era arrastado para dentro de `jspdf-*.js`; o entry
                // passava a importá-lo estaticamente, `index.html` ganhava
                // `modulepreload` do jspdf e — com o jspdf em `globIgnores` — o app não
                // abria offline. Este grupo (declarado ANTES) mantém o helper num chunk
                // pequeno e precacheado, fora do chunk de export.
                name: 'preload-helper',
                test: /preload-helper/,
              },
              {
                name: 'jspdf',
                test: /[\\/]node_modules[\\/](jspdf|canvg|html2canvas|dompurify)[\\/]/,
              },
            ],
          },
        },
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        // `includeAssets` resolve a partir de `public/` e entra no precache com
        // `revision` calculada pelo hash do conteúdo. É por aqui que a grade GEO1
        // (~1,29 MiB) entra no install: sem rede, o
        // `fetch('geoid/br-hgeohnor2025-v1.geo1')` do modo offline precisa
        // resolver do cache. O `.bin` HG25 antigo NÃO é precacheado nesta release
        // (só a rota CacheFirst o alcança, como ponte). NÃO incluímos `.bin` no
        // `globPatterns` genérico de propósito: isso arrastaria `egm2008-10.bin`
        // (4,7 MB), que passaria do teto de 4 MiB e oneraria todo install sem ser
        // necessário na abertura — o EGM2008 continua sob demanda pela rota
        // `egm2008-grid` (CacheFirst). Ver `scripts/check-bundle.mjs` para o guard.
        includeAssets: [
          'favicon.svg',
          'icon-192.png',
          'icon-512.png',
          'maskable-512.png',
          'privacidade.html',
          'exemplos/geoalt_demo.csv',
          'geoid/br-hgeohnor2025-v1.geo1',
        ],
        manifest: {
          name: 'OpenGeoaltitude',
          short_name: 'OpenGeoaltitude',
          description:
            'Conversão de altitudes geométricas (h) em altitudes normais (H), compatíveis com a REALT-2018, com o quase-geoide oficial do IBGE e modelos globais abertos. UTM, datums, ITRF, DEM e serviços abertos — offline.',
          start_url: './',
          scope: './',
          display: 'standalone',
          background_color: '#f8fafc',
          theme_color: '#004a8e',
          lang: 'pt-BR',
          icons: [{ src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
        },
        workbox: {
          navigateFallback: 'index.html',
          // A denylist é o que impede `novidades.html` de cair no fallback do SPA.
          // Sem ela o `NavigationRoute` casa QUALQUER navegação same-origin e devolve
          // `index.html`: o usuário clica em "Novidades" e o app reabre por cima da
          // URL correta (bug real em produção, invisível no `curl` e no `npm run dev`,
          // onde não há service worker no controle). O `(?:[?#]|$)` cobre
          // `novidades.html?utm=…`, que também é navegação e não pode virar casca do SPA.
          navigateFallbackDenylist: [/\/novidades\.html(?:[?#]|$)/],
          globPatterns: ['**/*.{js,css,html,svg,woff2}'],
          // Exportações sob demanda (Excel/PDF) ficam FORA do precache: juntos os dois
          // chunks somam ~1,24 MB e não fazem parte do uso central (conversão + mapa
          // offline). Tirá-los do install economiza esse download para todo visitante.
          // Até o primeiro uso, exportar offline falha; depois disso os chunks entram em
          // `export-chunks` (CacheFirst, ver `runtimeCaching`) e passam a funcionar.
          //
          // `novidades.html`: fica fora do precache **e** fora do navigateFallback, com
          // rota própria. Ela é gerada no `closeBundle`, depois do manifest do Workbox —
          // precacheá-la exigiria reordenar os plugins (e revisão estável) por ~12 KB no
          // install de todo visitante. Em vez disso, a rota `novidades-page` abaixo a
          // cacheia na primeira visita real e a serve offline depois.
          globIgnores: ['**/xlsx-*.js', '**/jspdf-*.js', '**/novidades.html'],
          cleanupOutdatedCaches: true,
          // Só o chunk do EGM96 (grade global NGA, ~2,7 MB) precisa passar do limite
          // padrão de 2 MiB do Workbox. 4 MiB mantém folga sem esconder um chunk
          // inesperadamente grande.
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          runtimeCaching: [
            {
              // Página de novidades: NÃO está no precache (ver `globIgnores`) e NÃO pode
              // cair no `navigateFallback` (ver `navigateFallbackDenylist`). Esta rota é
              // o único caminho pelo qual ela é cacheada — na 1ª visita real, que também
              // é a única forma de abri-la offline depois. NetworkFirst porque o arquivo
              // não tem hash no nome: um visitante recorrente precisa ver as notas do
              // release atual, não as do deploy anterior; offline cai no cache.
              urlPattern: /\/novidades\.html(?:[?#]|$)/,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'novidades-page',
                networkTimeoutSeconds: 3,
                expiration: { maxEntries: 2, maxAgeSeconds: 60 * 60 * 24 * 365 },
              },
            },
            {
              // Chunks de export (Excel/PDF). `xlsx`/`jspdf` ficam fora do precache
              // (`globIgnores`) e esta rota os guarda por 1 ano a partir do 1º uso.
              // `report` hoje entra no precache, mas esta rota é a rede de segurança:
              // se ele for movido para `globIgnores`, o export pós-1º-uso continua
              // offline em vez de quebrar em silêncio. CacheFirst evita refetch a cada
              // exportação; o hash no nome do arquivo já versiona o cache.
              urlPattern: /(?:xlsx|jspdf|report)-.*\.js$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'export-chunks',
                expiration: { maxEntries: 8, maxAgeSeconds: 60 * 60 * 24 * 365 },
              },
            },
            {
              // O chunk do EGM96 JÁ entra no precache no install (está dentro de
              // `maximumFileSizeToCacheInBytes`), então esta rota é apenas fallback:
              // se ele algum dia passar do limite do precache, ainda é cacheado no 1º uso.
              // O nome emitido é `egm96-universal.esm-<hash>.js`.
              urlPattern: /egm96-universal.*\.js$/,
              handler: 'CacheFirst',
              options: { cacheName: 'egm96-grid', expiration: { maxEntries: 4, maxAgeSeconds: 60 * 60 * 24 * 365 } },
            },
            {
              // grade EGM2008: baixada sob demanda e mantida em cache por 1 ano (renovada a cada uso)
              urlPattern: /geoid\/egm2008-10\.bin$/,
              handler: 'CacheFirst',
              options: { cacheName: 'egm2008-grid', expiration: { maxEntries: 2, maxAgeSeconds: 60 * 60 * 24 * 365 } },
            },
            {
              // Grade hgeoHNOR2025: o `.geo1` JÁ entra no precache no install (ver
              // `includeAssets`); esta rota é a rede de segurança se o precache
              // falhar/expirar ou se surgir uma versão nova (`v2`) ainda não
              // instalada. O `.bin` HG25 continua aceito por uma release como
              // ponte para cache antigo do usuário. O nome é versionado, então o
              // cache não mistura versões nem formatos.
              urlPattern: /geoid\/(?:br-hgeohnor2025-v\d+|hgeohnor2025-v\d+)\.(?:geo1|bin)$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'hgeohnor2025-grid',
                expiration: { maxEntries: 2, maxAgeSeconds: 60 * 60 * 24 * 365 },
              },
            },
            {
              urlPattern: /^https:\/\/api\.open-meteo\.com\/v1\/elevation.*/,
              handler: 'CacheFirst',
              options: { cacheName: 'dem-cache', expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 30 } },
            },
          ],
        },
      }),
      // Por último: o `closeBundle` roda depois do build/PWA e o `dist/` já existe.
      versionManifest(),
      changelogPage(),
    ],
    resolve: {
      alias: [
        { find: '@', replacement: path.resolve(import.meta.dirname, '.') },
        // `leaflet-draw` é um IIFE de efeito colateral (registra L.Draw/L.Draw.Event no
        // global `L`) sem export ESM algum, e `react-leaflet-draw` faz
        // `import Draw from 'leaflet-draw'`. Em vez de ligar `shimMissingExports` global
        // (que sintetiza export ausente em QUALQUER módulo), só este specifier aponta
        // para um shim que reexporta `L.Draw` explicitamente. `^...$` garante que o
        // subpath `leaflet-draw/dist/leaflet.draw.css` continue resolvendo no pacote.
        { find: /^leaflet-draw$/, replacement: path.resolve(import.meta.dirname, 'src/shims/leaflet-draw.ts') },
      ],
    },
    server: {
      // HMR pode ser desligado definindo DISABLE_HMR=true (útil em ambientes de agente,
      // onde o reload automático causa flicker durante as edições).
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
