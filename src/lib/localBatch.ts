/**
 * Lote offline do hgeoHNOR2025 usando a grade HG25 já validada.
 *
 * O retorno imita o contrato de `GET /hgeohnor/pontos` — inclusive o item
 * sentinela `fora_grid` — para entrar em {@link applyBatchResponse} sem
 * duplicar a lógica de contadores (`foraDaGrade` ≠ falha de rede). Não há
 * requisição à API nem montagem de URL; os pontos são avaliados em memória.
 *
 * A grade é carregada uma única vez por `loadHgeohnorGrid` (asset estático,
 * cacheado pelo service worker). Em testes/chamadores que já têm o modelo em
 * memória, `options.grid` evita qualquer I/O.
 */
import type { HgeoResult, LatLonInput } from './api';
import type { HgeohnorGridModel } from './hgeohnor2025Grid';
import { loadHgeohnorGrid } from './hgeohnor2025Loader';
import { HGEOHNOR2025_GRID_INFO } from './hgeohnor2025GridInfo';

const FORA_GRID = 'fora_grid';

export interface LocalBatchOptions {
  /** Grade já parseada; quando ausente, usa o carregador oficial (sem API). */
  grid?: HgeohnorGridModel;
  /**
   * Marca os resultados cobertos como `geoid_fallback: true`. Usado quando a
   * grade substitui a API no modo Automático (procedência a preservar no CSV e
   * no projeto), nunca na escolha explícita de `local`.
   */
  fallback?: boolean;
}

function pontoForaGrid(point: LatLonInput): HgeoResult {
  return {
    lat: String(point.lat),
    long: String(point.lon),
    fator_conversao: FORA_GRID,
    incerteza: FORA_GRID,
    modelo: FORA_GRID,
  };
}

function pontoComCobertura(
  point: LatLonInput,
  zeta: number,
  sigmaCm: number,
  modelo: string,
  fallback: boolean
): HgeoResult {
  return {
    lat: String(point.lat),
    long: String(point.lon),
    // ζ em metros, como a API; σ local é Uint8 em centímetros.
    fator_conversao: zeta,
    incerteza: sigmaCm / 100,
    modelo,
    geoid_fonte: 'grade-local',
    grade_versao: HGEOHNOR2025_GRID_INFO.gradeVersao,
    ...(fallback ? { geoid_fallback: true } : {}),
  };
}

/**
 * Ondulações de uma lista de pontos no formato da API, na mesma ordem da
 * entrada. `sample()` nulo vira `fora_grid` (cobertura ausente, não erro).
 */
export async function getUndulationsLocal(
  pontos: readonly LatLonInput[],
  options: LocalBatchOptions = {}
): Promise<HgeoResult[]> {
  if (pontos.length === 0) return [];
  const grid = options.grid ?? (await loadHgeohnorGrid());
  const fallback = options.fallback === true;

  return pontos.map((point) => {
    const sample = grid.sample(point.lat, point.lon);
    if (!sample) return pontoForaGrid(point);
    return pontoComCobertura(point, sample.zeta, sample.sigma, sample.modelo, fallback);
  });
}
