/**
 * Shim estreito para `leaflet-draw`.
 *
 * `leaflet-draw` é um IIFE de efeito colateral: ao executar, registra
 * `L.Draw`/`L.Draw.Event` no Leaflet (ele lê o global `window.L`, que o próprio
 * build CJS do Leaflet define ao carregar) — mas não exporta nada em ESM.
 * `react-leaflet-draw` faz `import Draw from 'leaflet-draw'` só para garantir esse
 * carregamento e depois usa `leaflet.Draw.Event`.
 *
 * O alias em `vite.config.ts` aponta apenas o specifier `leaflet-draw` para cá, em vez
 * de ligar `shimMissingExports` no bundler inteiro (que sintetizaria exports ausentes
 * em qualquer módulo, escondendo erros reais). O import abaixo usa o subpath real do
 * pacote de propósito: o alias `^leaflet-draw$` também vale dentro deste arquivo, então
 * `import 'leaflet-draw'` voltaria para cá em vez de carregar o plugin.
 *
 * A ordem dos imports importa: `leaflet` precisa ser avaliado antes do plugin, que
 * espera `window.L` já definido.
 */
import L from 'leaflet';
import 'leaflet-draw/dist/leaflet.draw.js';

export default (L as unknown as { Draw: unknown }).Draw;
