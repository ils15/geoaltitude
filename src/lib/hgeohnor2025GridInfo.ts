/**
 * hgeoHNOR2025 — metadados da grade offline HG25 (gerado, não editar à mão).
 *
 * Produzido por `scripts/build-hgeohnor2025-grid.mjs --build` a partir dos
 * ASCII oficiais do IBGE e da máscara sondada. `url` é relativo à base do app
 * (mesma convenção de `geoid/egm2008-10.bin`), para funcionar na raiz e em
 * subcaminho de GitHub Pages.
 */
export const HGEOHNOR2025_GRID_INFO = {
  gradeVersao: '2025-v1',
  url: 'geoid/hgeohnor2025-v1.bin',
  bytes: 1349568,
  sha256: '30890a6c2a527cf53dadf8e7b93fc1edba517e39e4437c34c39ada374abe73de',
  modeloData: '2026-11-30',
  sondagemEm: '2026-12-03T12:02:40.123Z',
  reqmCm: 5.58,
  estacoes: 1262,
  grids: [
    { id: 'IMBI', modelo: 'hgeoHNOR2025_IMBITUBA', width: 516, height: 492, nosValidos: 101760 },
    { id: 'SANT', modelo: 'hgeoHNOR2025_SANTANA', width: 96, height: 96, nosValidos: 3130 },
  ],
} as const;

export type HgeoHnor2025GridInfo = typeof HGEOHNOR2025_GRID_INFO;
