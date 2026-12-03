/**
 * Reprocessamento de resultados antigos contra o modelo hgeoHNOR atual.
 *
 * Reconsulta **somente** os pontos legados reconsultáveis (`isLegacyReprocessable`:
 * fora do modelo atual e não `fora_grid`), em lotes de {@link REPROCESS_CHUNK_SIZE}
 * quando há mais de um, com pausa abortável de {@link REPROCESS_PAUSE_MS} entre
 * blocos (mesmo ritmo do upload em lote). Substitui apenas a proveniência e o
 * fator de conversão (ζ): `h`, `h_estimada`, `address` e o restante do
 * enriquecimento local são preservados, e `H = h − ζ` é recalculado com o novo
 * ζ. Pontos sem cobertura no modelo atual (`fora_grid`) e pontos que já estão em
 * 2025 mantêm o resultado anterior intacto — inclusive a identidade do objeto.
 *
 * O processamento é **parcial por bloco**: uma falha de rede/HTTP no bloco N
 * não descarta as atualizações dos blocos 1..N-1; o resultado final reporta
 * `{ atualizados, foraDaGrade, falhas }` do que efetivamente aconteceu. Antes de
 * consolidar, a coordenada devolvida é conferida contra a enviada
 * ({@link COORD_TOLERANCE}): resposta curta/deslocada nunca atribui ζ ao ponto
 * seguinte em silêncio — vira falha.
 */
import { abortableSleep, chunkPoints, getPontoDec, getPontosBatch, isForaGrid, type HgeoResult } from './api';
import { orthometricHeight, parseFatorConversao } from './geodesy';
import { isLegacyReprocessable, parseHgeoModel } from './hgeoModel';

/**
 * Pontos legados reconsultados por bloco. O tamanho não garante sozinho a URL
 * sob `BATCH_URL_MAX` (100 pontos com 8 decimais passam disso); quem garante o
 * limite é a subdivisão recursiva de `getPontosBatch`, que parte o lote em
 * metades quando necessário.
 */
export const REPROCESS_CHUNK_SIZE = 100;

/** Pausa entre blocos, igual à do upload em lote (respeita o rate limit). */
export const REPROCESS_PAUSE_MS = 750;

/** Tolerância posicional (°) ao casar resposta e ponto enviado (~1 m). */
export const COORD_TOLERANCE = 1e-5;

export interface ReprocessOutcome {
  results: HgeoResult[];
  /** Pontos reconsultados com sucesso e dentro da grade do modelo. */
  atualizados: number;
  /** Pontos que voltaram `fora_grid` e mantiveram o resultado anterior. */
  foraDaGrade: number;
  /** Pontos que não puderam ser consolidados (rede/HTTP, resposta curta ou deslocada). */
  falhas: number;
}

export interface ReprocessOptions {
  signal?: AbortSignal;
  /** Injeção para testes (padrão: `abortableSleep`). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/**
 * Confere se a resposta pertence ao ponto enviado. `fora_grid` pode vir sem
 * coordenada (aí não há posição para comparar e o caso já é tratado como
 * cobertura); qualquer outra resposta precisa casar dentro de
 * {@link COORD_TOLERANCE}.
 */
function matchesSentPoint(fresh: HgeoResult, lat: number, lon: number): boolean {
  const resLat = parseFloat(fresh.lat);
  const resLon = parseFloat(fresh.long);
  if (!Number.isFinite(resLat) || !Number.isFinite(resLon)) return isForaGrid(fresh);
  return Math.abs(resLat - lat) <= COORD_TOLERANCE && Math.abs(resLon - lon) <= COORD_TOLERANCE;
}

/**
 * Mescla ζ/proveniência do modelo atual no resultado anterior.
 * Devolve `null` quando o ponto está fora da grade (nada a substituir).
 */
function mergeFresh(previous: HgeoResult, fresh: HgeoResult, consultadoEm: string): HgeoResult | null {
  const N = parseFatorConversao(fresh.fator_conversao);
  if (N === null) return null;

  const meta = parseHgeoModel(fresh.modelo);
  const next: HgeoResult = {
    ...previous,
    fator_conversao: fresh.fator_conversao,
    incerteza: fresh.incerteza,
    modelo: fresh.modelo,
    modelo_versao: meta.versao ?? undefined,
    datum_vertical: meta.datumVertical ?? undefined,
    consultado_em: consultadoEm,
    // Reconsulta sempre pela API: a proveniência anterior (inclusive grade
    // local/fallback) é substituída pela versão vigente do modelo oficial.
    geoid_fonte: 'api',
    grade_versao: fresh.grade_versao ?? meta.versao ?? undefined,
    geoid_fallback: undefined,
  };
  if (previous.h !== undefined) next.H = orthometricHeight(previous.h, N);
  return next;
}

export async function reprocessResults(
  results: HgeoResult[],
  options: ReprocessOptions = {}
): Promise<ReprocessOutcome> {
  if (results.length === 0) return { results: [], atualizados: 0, foraDaGrade: 0, falhas: 0 };

  // Só os legados reconsultáveis vão à API: pontos em 2025 já estão atuais e
  // `fora_grid` (inclusive importado/histórico) nunca resolveria.
  const legacyIndexes: number[] = [];
  results.forEach((result, index) => {
    if (isLegacyReprocessable(result.modelo)) legacyIndexes.push(index);
  });
  if (legacyIndexes.length === 0) return { results, atualizados: 0, foraDaGrade: 0, falhas: 0 };

  const consultadoEm = new Date().toISOString();
  // Cópia rasa: quem não é reconsultado continua sendo o MESMO objeto.
  const merged = [...results];
  const sleep = options.sleep ?? abortableSleep;
  let atualizados = 0;
  let foraDaGrade = 0;
  let falhas = 0;

  if (legacyIndexes.length === 1) {
    const index = legacyIndexes[0];
    const previous = results[index];
    const lat = parseFloat(previous.lat);
    const lon = parseFloat(previous.long);
    try {
      const fresh = await getPontoDec(lat, lon, { signal: options.signal, sleep });
      if (isForaGrid(fresh)) {
        foraDaGrade += 1;
      } else if (!matchesSentPoint(fresh, lat, lon)) {
        falhas += 1;
      } else {
        const next = mergeFresh(previous, fresh, consultadoEm);
        if (next) {
          merged[index] = next;
          atualizados += 1;
        } else {
          foraDaGrade += 1;
        }
      }
    } catch (error) {
      // Cancelado pelo usuário não é falha: devolve o que já foi consolidado.
      if (!isAbortError(error)) falhas += 1;
    }
  } else {
    const groups = chunkPoints(legacyIndexes, REPROCESS_CHUNK_SIZE);

    for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
      if (groupIndex > 0) {
        try {
          // Abortável: o cancelamento interrompe também a pausa entre blocos.
          await sleep(REPROCESS_PAUSE_MS, options.signal);
        } catch {
          break;
        }
      }

      const indexes = groups[groupIndex];
      const coords = indexes.map((index) => ({
        lat: parseFloat(results[index].lat),
        lon: parseFloat(results[index].long),
      }));

      let batch: HgeoResult[];
      try {
        batch = await getPontosBatch(coords, { signal: options.signal, sleep });
      } catch (error) {
        if (isAbortError(error)) break;
        // Bloco N falhou: os blocos 1..N-1 já consolidados são preservados.
        falhas += indexes.length;
        continue;
      }

      indexes.forEach((index, position) => {
        const fresh = batch[position];
        if (!fresh) {
          falhas += 1; // resposta curta: não inventa ζ para o ponto
          return;
        }
        if (isForaGrid(fresh)) {
          foraDaGrade += 1;
          return;
        }
        const sent = coords[position];
        if (!matchesSentPoint(fresh, sent.lat, sent.lon)) {
          falhas += 1; // resposta deslocada: não consolida no ponto errado
          return;
        }
        const next = mergeFresh(results[index], fresh, consultadoEm);
        if (next) {
          merged[index] = next;
          atualizados += 1;
        } else {
          foraDaGrade += 1;
        }
      });
    }
  }

  return { results: merged, atualizados, foraDaGrade, falhas };
}
