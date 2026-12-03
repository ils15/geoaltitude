/**
 * Modelos geoidais suportados na consulta de ondulação (N).
 *
 *  - HGEOHNOR: quase-geoide oficial do IBGE (base SAM_QGEOID2023, altitude
 *    normal REALT-2018), consultado pela API pública. Retorna modelo/incerteza
 *    do ponto, incluindo a realização (DVB-I/DVB-S).
 *  - EGM96: modelo global aberto da NGA (grade 15′, WW15MGH.DAC) avaliado
 *    localmente no navegador via egm96-universal (dados embutidos, sem rede).
 */
import { ForaDaGradeError, IbgeHttpError, getPontoDec, summarizeHgeoResult } from './api';
import { createEgm2008Model } from './egm2008';
import { GeoidGridError, type HgeohnorCoverage } from './hgeohnor2025Grid';
import { loadHgeohnorGrid } from './hgeohnor2025Loader';

export type GeoidModelId = 'HGEOHNOR' | 'EGM96' | 'EGM2008';

/** Política de fonte da ondulação para o modelo oficial do IBGE. */
export type GeoidSource = 'auto' | 'api' | 'local';

/** Política padrão: API primeiro, grade local apenas em falha de transporte. */
export const DEFAULT_GEOID_SOURCE: GeoidSource = 'auto';

export interface UndulationOptions {
  /** `auto` (padrão), `api` (nunca local) ou `local` (nunca API). */
  source?: GeoidSource;
  /**
   * Cancelamento externo (ex.: botão "Cancelar"). Em `auto`, um abort do
   * usuário **sempre propaga** e nunca vira fallback para a grade local.
   */
  signal?: AbortSignal;
}

export interface GeoidModelInfo {
  id: GeoidModelId;
  label: string;
  description: string;
  requiresInternet: boolean;
}

export const GEOID_MODELS: GeoidModelInfo[] = [
  {
    id: 'HGEOHNOR',
    label: 'hgeoHNOR — IBGE (oficial BR)',
    description:
      'Quase-geoide oficial do IBGE (base SAM_QGEOID2023). Altitude normal REALT-2018 (DVB-I/DVB-S). Consulta a API do IBGE.',
    requiresInternet: true,
  },
  {
    id: 'EGM96',
    label: 'EGM96 — NGA (global, aberto)',
    description: 'Modelo global aberto (grade 15′ da NGA) avaliado no navegador, sem internet. Compatível com KML.',
    requiresInternet: false,
  },
  {
    id: 'EGM2008',
    label: 'EGM2008 — NGA (global, mais recente)',
    description:
      'Grade 10′ reamostrada da oficial 5′ do NGA, avaliada no navegador. Baixada sob demanda (~4,7 MB) e cacheada.',
    requiresInternet: false,
  },
];

export interface UndulationResult {
  /** Anomalia de altura ζ (m) — mesma grandeza do `N` histórico. */
  zeta: number;
  /** Incerteza do modelo no ponto (m). */
  sigma: number | null;
  modelo: string;
  /** `api` quando veio do IBGE; `grade-local` para HG25/EGM. */
  origem: 'api' | 'grade-local';
  /**
   * `true` **somente** quando `source: 'auto'`, a API falhou por transporte,
   * timeout ou 429/5xx e a grade local respondeu no lugar dela. Em `local`
   * escolhido explicitamente e em `api` é sempre `false`: o número tem a mesma
   * precisão, mas a procedência muda e a UI precisa avisar o usuário.
   *
   * Enumerável: é persistido em `HgeoResult.geoid_fallback` e em
   * `Object.keys`/`JSON.stringify`.
   */
  fallback: boolean;
}

/**
 * Monta o contrato público (`zeta/sigma/modelo/origem/fallback`). Os aliases
 * históricos `N/incerteza/fonte` foram removidos; a UI lê `zeta/sigma/origem`.
 */
function buildUndulationResult(
  zeta: number,
  sigma: number | null,
  modelo: string,
  origem: 'api' | 'grade-local',
  fallback = false
): UndulationResult {
  return { zeta, sigma, modelo, origem, fallback };
}

type Egm96Module = typeof import('egm96-universal');
let egm96ModulePromise: Promise<Egm96Module> | null = null;

function loadEgm96(): Promise<Egm96Module> {
  if (!egm96ModulePromise) {
    // chunk pesado (grade NGA embutida) — carregado só quando o usuário escolhe EGM96
    egm96ModulePromise = import('egm96-universal');
  }
  return egm96ModulePromise;
}

interface Egm2008Model {
  undulation(lat: number, lon: number): number;
}
let egm2008Promise: Promise<Egm2008Model> | null = null;

function loadEgm2008(): Promise<Egm2008Model> {
  if (!egm2008Promise) {
    // bin próprio (~4,7 MB) — baixado sob demanda e cacheado pelo service worker
    egm2008Promise = (async () => {
      const response = await fetch('geoid/egm2008-10.bin');
      if (!response.ok) throw new Error('Falha ao baixar a grade EGM2008.');
      const buffer = await response.arrayBuffer();
      return createEgm2008Model(buffer);
    })();
  }
  return egm2008Promise;
}

const MODELO_LOCAL_POR_COBERTURA: Readonly<Record<Exclude<HgeohnorCoverage, 'fora'>, string>> = {
  IMBITUBA: 'hgeoHNOR2025_IMBITUBA',
  SANTANA: 'hgeoHNOR2025_SANTANA',
};

/**
 * Falha de transporte/indisponibilidade transitória que justifica usar a grade
 * local no modo `auto`. Erros de negócio (400/404, `fora_grid`) **não** entram:
 * a cobertura é resposta, não falha de rede.
 */
export function isGeoidTransportFailure(error: unknown): boolean {
  if (error instanceof IbgeHttpError) return error.status === 429 || error.status >= 500;
  if (error instanceof TypeError) return true;
  if (error instanceof DOMException) return error.name === 'AbortError' || error.name === 'TimeoutError';
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
}

async function fetchUndulationApi(lat: number, lon: number, signal?: AbortSignal): Promise<UndulationResult> {
  const res = await getPontoDec(lat, lon, { signal });
  const s = summarizeHgeoResult(res);
  if (s.N === null) throw new ForaDaGradeError(lat, lon);
  return buildUndulationResult(s.N, s.incerteza, s.modelo, 'api');
}

async function fetchUndulationLocal(lat: number, lon: number, fallback = false): Promise<UndulationResult> {
  let grid;
  try {
    grid = await loadHgeohnorGrid();
  } catch (error) {
    // A grade já é tipada; erro de rede/parse inesperado vira contrato claro.
    if (error instanceof GeoidGridError) throw error;
    const detail = error instanceof Error && error.message ? error.message : String(error);
    throw new GeoidGridError('fetch', `Grade offline hgeoHNOR2025 indisponível: ${detail}`);
  }

  const sample = grid.sample(lat, lon);
  if (!sample) throw new ForaDaGradeError(lat, lon);

  const cobertura = grid.coverage(lat, lon);
  const modelo = cobertura === 'fora' ? sample.modelo : (MODELO_LOCAL_POR_COBERTURA[cobertura] ?? sample.modelo);
  // `sample.sigma` está em centímetros; o contrato público de incerteza é metro.
  const sigma = sample.sigma / 100;
  return buildUndulationResult(sample.zeta, sigma, modelo, 'grade-local', fallback);
}

/**
 * Ondulação geoidal N (m) no modelo escolhido. Lança erro se o ponto estiver fora da grade.
 *
 * No hgeoHNOR, `source` decide a política:
 * - `api`: sempre API; erro propaga;
 * - `local`: sempre grade HG25; fora da máscara → `ForaDaGradeError`;
 * - `auto` (padrão): API primeiro, grade local **só** em falha de transporte,
 *   timeout ou HTTP 429/5xx. `fora_grid`, 400 e 404 propagam.
 *
 * EGM96/EGM2008 ignoram `source` (são dados locais embutidos/baixados).
 *
 * `opts.signal` cancela a consulta externa: em `auto`, um abort do usuário
 * propaga e **nunca** cai para a grade local (timeout interno continua sendo
 * falha de transporte e pode fazer fallback).
 */
export async function fetchUndulation(
  model: GeoidModelId,
  lat: number,
  lon: number,
  opts: UndulationOptions = {}
): Promise<UndulationResult> {
  if (model === 'EGM96') {
    const egm96 = await loadEgm96();
    const zeta = egm96.meanSeaLevel(lat, lon);
    return buildUndulationResult(zeta, null, 'EGM96 (NGA 15′)', 'grade-local');
  }
  if (model === 'EGM2008') {
    const egm2008 = await loadEgm2008();
    const zeta = egm2008.undulation(lat, lon);
    return buildUndulationResult(zeta, null, 'EGM2008 (NGA 10′)', 'grade-local');
  }

  const source = opts.source ?? DEFAULT_GEOID_SOURCE;
  if (source === 'api') return fetchUndulationApi(lat, lon, opts.signal);
  if (source === 'local') return fetchUndulationLocal(lat, lon);

  try {
    return await fetchUndulationApi(lat, lon, opts.signal);
  } catch (error) {
    // Cancelamento do usuário sempre propaga: nunca vira grade local.
    if (opts.signal?.aborted) throw error;
    if (!isGeoidTransportFailure(error)) throw error;
    // A grade respondeu no lugar da API: o resultado é válido, mas a
    // procedência mudou. Marcar `fallback` permite à UI avisar em vez de
    // exibir o mesmo chip "Grade local" de quem escolheu a grade a dedo.
    return fetchUndulationLocal(lat, lon, true);
  }
}
