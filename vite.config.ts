import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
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
          // Chunks pesados carregados sob demanda (egm96 ~2,8 MB; xlsx ~0,5 MB; jspdf + html2canvas ~0,4 MB)
          // passam do limite padrão de 2 MiB do Workbox.
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          runtimeCaching: [
            {
              // chunk do EGM96 (grade NGA): cacheado após o 1º uso — modelo global offline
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
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR pode ser desligado definindo DISABLE_HMR=true (útil em ambientes de agente,
      // onde o reload automático causa flicker durante as edições).
      hmr: process.env.DISABLE_HMR !== 'true',
    },
  };
});
