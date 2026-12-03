import { parseHgeoModel, type VerticalDatum } from './hgeoModel';
import { parseFatorConversao } from './geodesy';

/** Base da API pública do modelo geoidal oficial do IBGE. */
const IBGE_BASE = 'https://servicodados.ibge.gov.br/api/v1/hgeohnor';

/** Status HTTP transitórios que justificam nova tentativa. */
const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

/** Backoff base (ms) da 1ª e da 2ª nova tentativa, com jitter aplicado por cima. */
const RETRY_BACKOFF_MS = [1000, 3000] as const;

/** Limite conservador de comprimento de URL para o GET /pontos. */
export const BATCH_URL_MAX = 6000;

/** Teto do `Retry-After`: um valor absurdo devolvido pela API não congela a UI. */
const RETRY_AFTER_MAX_MS = 30_000;

/** Timeout de cada tentativa HTTP; estourou, a tentativa seguinte assume. */
const ATTEMPT_TIMEOUT_MS = 15_000;

/** Origem da ondulação: API oficial do IBGE ou grade HG25 local. */
export type GeoidFonte = 'api' | 'grade-local';

/**
 * Resposta da API hgeoHNOR do IBGE por ponto.
 *
 * `fator_conversao` (ζ) e `modelo` vêm sempre da API; os demais campos são
 * enriquecidos pelo app. O hgeoHNOR é um **quase-geoide**: `H` é altitude
 * **normal** referida à REALT-2018 (`H = h − ζ`), não altitude ortométrica.
 */
export interface HgeoResult {
  fator_conversao: number | string;
  incerteza: number | string;
  lat: string;
  long: string;
  modelo: string;
  h?: number; // Altitude geométrica
  H?: number; // Altitude normal (H = h − ζ), referida à REALT-2018 (quase-geoide hgeoHNOR)
  address?: string; // Endereço aproximado
  N_egm96?: number; // Ondulação do modelo global EGM96 (comparação offline)
  H_egm96?: number; // Altitude ortométrica segundo o EGM96
  /** 'DEM' quando h veio do Copernicus GLO-90 (estimada, não medida) */
  h_estimada?: string;
  /** Versão do modelo extraída do campo `modelo` (ex.: '2025'); null quando legado. */
  modelo_versao?: string;
  /** Datum vertical do ponto, derivado exclusivamente de `modelo`. */
  datum_vertical?: VerticalDatum;
  /** ISO 8601 do momento da consulta à API. */
  consultado_em?: string;
  /** Fonte da ondulação (API IBGE ou grade HG25 local). */
  geoid_fonte?: GeoidFonte;
  /** Versão da grade/modelo usada para a ondulação. */
  grade_versao?: string;
  /**
   * `true` quando o resultado veio da grade local como fallback do modo
   * Automático (API indisponível). Ausente/false em escolha explícita da grade
   * ou em consulta à API.
   */
  geoid_fallback?: boolean;
}

export interface LatLonInput {
  lat: number;
  lon: number;
}

export interface HgeoSummary {
  /** Anomalia de altura ζ (m) do quase-geoide, exibida como N. null para fora da grade. */
  N: number | null;
  /** Incerteza do modelo no ponto (m). */
  incerteza: number | null;
  modelo: string;
  foraDaGrade: boolean;
}

/** Erro HTTP da API hgeoHNOR, com o status preservado para o chamador. */
export class IbgeHttpError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`A API hgeoHNOR respondeu HTTP ${status}.`);
    this.name = 'IbgeHttpError';
    this.status = status;
  }
}

/**
 * Ponto válido no bbox do app, porém sem cobertura na grade do modelo
 * (ex.: ilhas oceânicas como Fernando de Noronha). Não é erro de rede.
 */
export class ForaDaGradeError extends Error {
  readonly lat: number;
  readonly lon: number;

  constructor(lat: number, lon: number, message = 'Ponto fora da grade do modelo hgeoHNOR.') {
    super(message);
    this.name = 'ForaDaGradeError';
    this.lat = lat;
    this.lon = lon;
  }
}

/**
 * `true` quando a resposta significa "fora da grade" (cobertura), e não uma
 * falha de rede/HTTP. A API devolve `fora_grid` em todos os campos.
 */
export function isForaGrid(res: HgeoResult): boolean {
  return res.modelo === 'fora_grid' || parseFatorConversao(res.fator_conversao) === null;
}

/**
 * Guarda estrutural mínima de um resultado: `lat`/`long` numéricos e
 * `fator_conversao` presente. Não valida semântica (cobertura, datum) nem
 * campos enriquecidos pelo app — só evita que um item inválido vindo da API
 * ou de um arquivo `.geoalt.json` chegue à UI e a quebre.
 */
export function isHgeoResultItem(value: unknown): value is HgeoResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  const coordinate = (raw: unknown): number => {
    if (typeof raw === 'number') return raw;
    if (typeof raw === 'string') return parseFloat(raw.trim().replace(',', '.'));
    return NaN;
  };
  const fator = item.fator_conversao;
  const hasFator =
    (typeof fator === 'number' && Number.isFinite(fator)) || (typeof fator === 'string' && fator.trim() !== '');
  return Number.isFinite(coordinate(item.lat)) && Number.isFinite(coordinate(item.long)) && hasFator;
}

/**
 * Item de lote que não respeita o contrato vira "sem cobertura" no lugar de
 * quebrar a UI. A posição é preservada para o chamador casar resposta e entrada.
 */
const PONTO_INVALIDO: HgeoResult = Object.freeze({
  lat: '',
  long: '',
  fator_conversao: 'fora_grid',
  incerteza: 'fora_grid',
  modelo: 'fora_grid',
});

/** Carimba a proveniência da API sem apagar meta já presente no item. */
function withApiProvenance(res: HgeoResult): HgeoResult {
  const versao = parseHgeoModel(res.modelo).versao ?? undefined;
  const next: HgeoResult = { ...res, geoid_fonte: res.geoid_fonte ?? 'api' };
  if (next.grade_versao === undefined && versao !== undefined) next.grade_versao = versao;
  return next;
}

/** Valida o JSON de /ponto_dec ou /ponto_gms (um ponto por resposta). */
function parsePontoResponse(data: unknown): HgeoResult {
  if (!isHgeoResultItem(data)) {
    throw new Error('Resposta inesperada da API hgeoHNOR: ponto sem lat/long/fator_conversao.');
  }
  return withApiProvenance(data);
}

/** Valida o JSON de /pontos, preservando a posição de cada item. */
export function parsePontosResponse(data: unknown): HgeoResult[] {
  if (!Array.isArray(data)) {
    throw new Error('Resposta inesperada da API hgeoHNOR: o lote não é uma lista.');
  }
  return data.map((item) => (isHgeoResultItem(item) ? withApiProvenance(item) : { ...PONTO_INVALIDO }));
}

/**
 * Interpreta o header `Retry-After` em milissegundos: segundos (delta) ou uma
 * data HTTP. Retorna null quando ausente ou inválido.
 */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

function abortError(): DOMException {
  return new DOMException('A consulta à API foi cancelada.', 'AbortError');
}

/** `setTimeout` que rejeita assim que o `AbortSignal` é acionado. */
export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface FetchComRetryOptions {
  signal?: AbortSignal;
  /** Total de tentativas (1 = sem retry). Padrão: 2. */
  maxAttempts?: number;
  /** Backoff base por tentativa; padrão 1 s e 3 s. */
  backoffMs?: readonly number[];
  /** Timeout de cada tentativa em ms (0 desliga). Padrão: 15 s. */
  attemptTimeoutMs?: number;
  /** Opções extras repassadas ao fetch (ex.: headers adicionais). */
  init?: RequestInit;
  /** Injeção para testes (padrão: fetch global). */
  fetchImpl?: typeof fetch;
  /** Injeção para testes (padrão: `abortableSleep`). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Injeção para testes (padrão: Math.random). */
  random?: () => number;
}

/** Espera antes da próxima tentativa: `Retry-After` (limitado) ou backoff com jitter. */
function retryDelay(
  attempt: number,
  retryAfterMs: number | null,
  backoff: readonly number[],
  random: () => number
): number {
  if (retryAfterMs !== null) return Math.min(retryAfterMs, RETRY_AFTER_MAX_MS);
  const base = backoff[Math.min(attempt - 1, backoff.length - 1)] ?? 0;
  return base + Math.round(base * 0.2 * random());
}

/**
 * GET com retry limitado.
 *
 * - Retry **apenas** em 429, 500, 502, 503, 504; 400/404 e demais erros
 *   definitivos falham na primeira tentativa.
 * - `Retry-After` (segundos ou data) tem precedência sobre o backoff, com teto
 *   de 30 s para não travar a UI.
 * - Backoff de 1 s e 3 s com jitter de até 20%.
 * - Cada tentativa tem timeout próprio (15 s); estourar o tempo conta como
 *   falha transitória e é retentado.
 * - Abortável em qualquer fase (inclusive durante o backoff), e o abort do
 *   chamador sempre tem precedência sobre o timeout interno.
 */
export async function fetchComRetry(url: string, options: FetchComRetryOptions = {}): Promise<Response> {
  const { signal, maxAttempts = 2, init, fetchImpl = fetch, sleep = abortableSleep, random = Math.random } = options;
  const backoff = options.backoffMs ?? RETRY_BACKOFF_MS;
  const attempts = Math.max(1, maxAttempts);
  const attemptTimeoutMs = options.attemptTimeoutMs ?? ATTEMPT_TIMEOUT_MS;

  for (let attempt = 1; ; attempt++) {
    if (signal?.aborted) throw abortError();

    const timeoutSignal = attemptTimeoutMs > 0 ? AbortSignal.timeout(attemptTimeoutMs) : null;
    const attemptSignal =
      signal && timeoutSignal ? AbortSignal.any([signal, timeoutSignal]) : (signal ?? timeoutSignal ?? undefined);

    let response: Response;
    try {
      response = await fetchImpl(url, { ...init, signal: attemptSignal });
    } catch (err) {
      // Abort externo nunca é retentado. Erros de transporte também não, mas
      // estourar o timeout da tentativa é transitório e segue o retry.
      if (signal?.aborted) throw abortError();
      const timedOut = timeoutSignal?.aborted === true;
      if (!timedOut || attempt >= attempts) throw err;
      await sleep(retryDelay(attempt, null, backoff, random), signal);
      continue;
    }

    if (response.ok) return response;
    if (!RETRYABLE_STATUS.has(response.status) || attempt >= attempts) {
      throw new IbgeHttpError(response.status);
    }

    const retryAfter = parseRetryAfter(response.headers.get('Retry-After'));
    await sleep(retryDelay(attempt, retryAfter, backoff, random), signal);
  }
}

/** Opções de uma consulta pontual (ponto_dec / ponto_gms). */
export interface PontoRequestOptions {
  signal?: AbortSignal;
  /** Injeção para testes (padrão: fetch global). */
  fetchImpl?: typeof fetch;
  /** Injeção para testes (padrão: `abortableSleep`). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export async function getPontoDec(lat: number, lon: number, options: PontoRequestOptions = {}): Promise<HgeoResult> {
  const response = await fetchComRetry(`${IBGE_BASE}/ponto_dec?lat=${lat}&lon=${lon}`, {
    maxAttempts: 2,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    sleep: options.sleep,
  });
  return parsePontoResponse(await response.json());
}

export async function getPontoGms(
  glat: number,
  mlat: number,
  slat: number,
  glon: number,
  mlon: number,
  slon: number,
  options: PontoRequestOptions = {}
): Promise<HgeoResult> {
  const response = await fetchComRetry(
    `${IBGE_BASE}/ponto_gms?glat=${glat}&mlat=${mlat}&slat=${slat}&glon=${glon}&mlon=${mlon}&slon=${slon}`,
    { maxAttempts: 2, signal: options.signal, fetchImpl: options.fetchImpl, sleep: options.sleep }
  );
  return parsePontoResponse(await response.json());
}

/** URL do GET /pontos para uma lista de coordenadas. */
export function buildPontosUrl(points: LatLonInput[]): string {
  const params = encodeURIComponent(JSON.stringify(points.map((p) => ({ lat: p.lat, lon: p.lon }))));
  return `${IBGE_BASE}/pontos?pontos=${params}`;
}

/** Divide uma lista em blocos de `size` (último bloco pode ser menor). */
export function chunkPoints<T>(items: readonly T[], size: number): T[][] {
  if (!Number.isInteger(size) || size <= 0) throw new Error('chunkPoints: size deve ser um inteiro > 0.');
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  return chunks;
}

export interface BatchRequestOptions {
  signal?: AbortSignal;
  /** Injeção para testes (padrão: fetch global). */
  fetchImpl?: typeof fetch;
  /** Injeção para testes (padrão: `abortableSleep`). */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * Consulta em lote ao modelo geoidal (GET /hgeohnor/pontos). A ordem do
 * resultado é a mesma da entrada. Pontos fora da grade do modelo voltam com
 * fator_conversao/incerteza/modelo = "fora_grid" (N nulo em summarizeHgeoResult).
 *
 * A URL do GET é limitada a {@link BATCH_URL_MAX} caracteres. Quando o lote não
 * cabe numa URL, a função **se subdivide recursivamente** (metade a metade) e
 * concatena na ordem original: excesso de tamanho nunca vira "falha de rede".
 * Só um ponto isolado cuja URL passe do limite (coordenada absurda) é erro.
 */
export async function getPontosBatch(points: LatLonInput[], options: BatchRequestOptions = {}): Promise<HgeoResult[]> {
  if (points.length === 0) return [];

  const url = buildPontosUrl(points);
  if (url.length >= BATCH_URL_MAX) {
    if (points.length === 1) {
      throw new Error(
        `Ponto com URL longa demais: o GET /pontos tem ${url.length} caracteres (limite ${BATCH_URL_MAX}).`
      );
    }
    const mid = Math.ceil(points.length / 2);
    const firstHalf = await getPontosBatch(points.slice(0, mid), options);
    const secondHalf = await getPontosBatch(points.slice(mid), options);
    return [...firstHalf, ...secondHalf];
  }

  const response = await fetchComRetry(url, {
    signal: options.signal,
    maxAttempts: 2,
    fetchImpl: options.fetchImpl,
    sleep: options.sleep,
  });
  return parsePontosResponse(await response.json());
}

/**
 * Normaliza o resultado da API hgeoHNOR: extrai ζ (campo `fator_conversao`) e
 * incerteza como números, identifica pontos fora da grade ("fora_grid") e expõe
 * o nome do modelo como veio da API (ex.: "hgeoHNOR2025_IMBITUBA").
 *
 * Versão, realização e datum vertical não são injetados aqui: use
 * `parseHgeoModel(res.modelo)` (src/lib/hgeoModel.ts) quando precisar da meta.
 */
export function summarizeHgeoResult(res: HgeoResult): HgeoSummary {
  const N = parseFatorConversao(res.fator_conversao);
  return {
    N,
    incerteza: parseFatorConversao(res.incerteza),
    modelo: res.modelo ?? '',
    foraDaGrade: N === null,
  };
}
