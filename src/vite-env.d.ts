/// <reference types="vite/client" />

/**
 * Versão do app injetada no build pelo `define` do vite.config.ts
 * (`JSON.stringify(pkg.version)`). Em dev também vem do mesmo define.
 */
declare const __APP_VERSION__: string;
