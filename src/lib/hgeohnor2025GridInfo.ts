/**
 * hgeoHNOR2025 — metadados da grade offline GEO1 (gerado, não editar à mão).
 *
 * Produzido por `node scripts/build-geoid-grid.mjs --build br --write` a partir
 * do HG25 publicado (`public/geoid/hgeohnor2025-v1.bin`) e do manifesto sondado.
 * `url` é relativo à base do app (mesma convenção de `geoid/egm2008-10.bin`),
 * para funcionar na raiz e em subcaminho de GitHub Pages.
 *
 * `legacy` mantém o HG25 legível por uma release: se o `.geo1` falhar, o
 * carregador tenta o `.bin` e o lê pelo sniff do `parseGeo1Grid`.
 */
export const HGEOHNOR2025_GRID_INFO = {
  gradeVersao: '2025-v1',
  url: 'geoid/br-hgeohnor2025-v1.geo1',
  bytes: 1349240,
  sha256: '762fa057b7dfa884268141da97cde9218a832cb3fa1bdbb775f359a7f1274be4',
  binaryId: 'hgeohnor2025',
  modeloData: '2026-11-30',
  sondagemEm: '2026-12-03T12:02:40.123Z',
  reqmCm: 5.58,
  estacoes: 1262,
  legacy: {
    url: 'geoid/hgeohnor2025-v1.bin',
    bytes: 1349568,
    sha256: '30890a6c2a527cf53dadf8e7b93fc1edba517e39e4437c34c39ada374abe73de',
    gradeVersao: '2025-v1',
  },
  grids: [
    { id: 'SANT', modelo: 'hgeoHNOR2025_SANTANA', width: 96, height: 96, nosValidos: 3130 },
    { id: 'IMBI', modelo: 'hgeoHNOR2025_IMBITUBA', width: 516, height: 492, nosValidos: 101760 },
  ],
} as const;

export type HgeoHnor2025GridInfo = typeof HGEOHNOR2025_GRID_INFO;
