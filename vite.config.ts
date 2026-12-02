import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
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
        includeAssets: [
          'favicon.svg',
          'icon-192.png',
          'icon-512.png',
          'maskable-512.png',
          'privacidade.html',
          'exemplos/geoalt_demo.csv',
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
          globPatterns: ['**/*.{js,css,html,svg,woff2}'],
          // Exportações sob demanda (Excel/PDF) ficam FORA do precache: juntos os dois
          // chunks somam ~1,24 MB e não fazem parte do uso central (conversão + mapa
          // offline). Tirá-los do install economiza esse download para todo visitante.
          // Até o primeiro uso, exportar offline falha; depois disso os chunks entram em
          // `export-chunks` (CacheFirst, ver `runtimeCaching`) e passam a funcionar.
          globIgnores: ['**/xlsx-*.js', '**/jspdf-*.js'],
          cleanupOutdatedCaches: true,
          // Só o chunk do EGM96 (grade global NGA, ~2,7 MB) precisa passar do limite
          // padrão de 2 MiB do Workbox. 4 MiB mantém folga sem esconder um chunk
          // inesperadamente grande.
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          runtimeCaching: [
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
              urlPattern: /^https:\/\/api\.open-meteo\.com\/v1\/elevation.*/,
              handler: 'CacheFirst',
              options: { cacheName: 'dem-cache', expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 30 } },
            },
          ],
        },
      }),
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
