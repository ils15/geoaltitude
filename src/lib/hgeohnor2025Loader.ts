/**
 * hgeoHNOR2025 — carregador da grade offline publicada em GEO1.
 *
 * A S5 publica o Brasil como `geoid/br-hgeohnor2025-v1.geo1` (formato GEO1) e
 * mantém o HG25 `geoid/hgeohnor2025-v1.bin` por **uma release** como ponte:
 *
 *   1. tenta o `.geo1` pelo `parseGeo1Grid`;
 *   2. se o fetch/parse falhar, tenta o `.bin` legado, também pelo
 *      `parseGeo1Grid` (o sniff aceita magic `HG25` e converte para GEO1);
 *   3. o fallback só deixa um aviso no console — a UI continua sem saber qual
 *      arquivo veio da rede.
 *
 * O modelo devolvido expõe a mesma API histórica (`sample`, `coverage`,
 * `modelo` em metros/centímetros e realizações IMBI/SANT) para que nenhum
 * número que o usuário vê mude na migração.
 *
 * Este módulo faz I/O apenas dentro de `loadHgeohnorGrid`; o adaptador é puro.
 */
import {
  GeoidGridError,
  type HgeohnorCoverage,
  type HgeohnorGridDescriptor,
  type HgeohnorGridModel,
  type HgeohnorGridSample,
} from './hgeohnor2025Grid';
import { HGEOHNOR2025_GRID_INFO } from './hgeohnor2025GridInfo';
import { parseGeo1Grid, type Geo1GridModel } from './geo1Grid';

/** Assinatura mínima de `fetch` aceita pelo carregador (facilita teste/inyeção). */
export type HgeohnorFetch = (input: RequestInfo | URL) => Promise<Response>;

/** Rótulo `modelo` histórico por id de grade (o byte GEO1 guarda só `SANT`/`IMBI`). */
const MODELO_BY_GRID_ID: Readonly<Record<string, string>> = {
  IMBI: 'hgeoHNOR2025_IMBITUBA',
  SANT: 'hgeoHNOR2025_SANTANA',
};

function modeloFor(gridId: string, fallback: string): string {
  return MODELO_BY_GRID_ID[gridId] ?? fallback;
}

function coverageFor(gridId: string, modelo: string): HgeohnorCoverage {
  if (gridId === 'SANT' || modelo.endsWith('_SANTANA')) return 'SANTANA';
  if (gridId === 'IMBI' || modelo.endsWith('_IMBITUBA')) return 'IMBITUBA';
  return 'fora';
}

/**
 * Adapta um modelo GEO1 já parseado à API histórica do HG25.
 *
 * O GEO1 expõe `sample(modelId, lat, lon)`; aqui fixamos o primeiro modelo do
 * arquivo (o Brasil tem um só) e traduzimos `value` → `zeta`, `sigma` já em
 * centímetros e o `gridId` (`SANT`/`IMBI`) para o campo `modelo` do IBGE.
 */
export function adaptGeo1Grid(model: Geo1GridModel): HgeohnorGridModel {
  const descriptor = model.models[0];
  if (!descriptor) throw new GeoidGridError('header', 'GEO1 sem modelo: a grade offline está vazia.');

  const modelGrids = model.grids.filter((grid) => grid.modelId === descriptor.id);
  if (modelGrids.length === 0) {
    throw new GeoidGridError('descriptor', `GEO1 ${descriptor.id}: nenhuma grade vinculada ao modelo.`);
  }

  const grids: HgeohnorGridDescriptor[] = modelGrids.map((grid) => ({
    id: grid.id,
    modelo: modeloFor(grid.id, descriptor.id),
    width: grid.width,
    height: grid.height,
    lat0: grid.lat0,
    lon0: grid.lon0,
    latStep: grid.latStep,
    lonStep: grid.lonStep,
    zetaOffset: grid.dataOffset,
    sigmaOffset: grid.sigmaOffset,
    maskOffset: grid.maskOffset,
    nodes: grid.nodes,
  }));

  function sampleAt(lat: number, lon: number): HgeohnorGridSample | null {
    const sample = model.sample(descriptor.id, lat, lon);
    if (!sample) return null;
    return {
      zeta: sample.value,
      sigma: sample.sigma ?? 0,
      modelo: modeloFor(sample.gridId, sample.modelo),
    };
  }

  return {
    gridCount: grids.length,
    grids,
    // O polígono Santana vem da string table do GEO1 (via `Geo1GridModel`) e
    // permanece exposto na API histórica; `sample`/`coverage` já o aplicam
    // dentro de `targetFor`, porque o leitor compartilhado é um só.
    polygon: modelGrids.find((grid) => grid.polygon !== null)?.polygon ?? [],
    coverage(lat: number, lon: number): HgeohnorCoverage {
      const sample = model.sample(descriptor.id, lat, lon);
      return sample ? coverageFor(sample.gridId, sample.modelo) : 'fora';
    },
    sample: sampleAt,
  };
}

/** Parseia um buffer GEO1 (ou HG25, pelo sniff) e devolve a API histórica. */
export function createHgeohnorGridFromGeo1(buffer: ArrayBuffer): HgeohnorGridModel {
  return adaptGeo1Grid(parseGeo1Grid(buffer));
}

let gridPromise: Promise<HgeohnorGridModel> | null = null;

function gridUrl(path: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}${path}`;
}

async function fetchGrid(fetchImpl: HgeohnorFetch, path: string, label: string): Promise<ArrayBuffer> {
  const response = await fetchImpl(gridUrl(path));
  if (!response.ok) {
    throw new GeoidGridError('fetch', `Falha ao baixar a grade ${label}: HTTP ${response.status}.`);
  }
  return response.arrayBuffer();
}

async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Confere o `.geo1` contra o manifesto gerado. Corrupção é erro próprio
 * (`integrity`), nunca um fallback silencioso para o HG25.
 */
async function verifyGeo1Integrity(buffer: ArrayBuffer): Promise<void> {
  const expectedBytes = HGEOHNOR2025_GRID_INFO.bytes;
  if (buffer.byteLength !== expectedBytes) {
    throw new GeoidGridError(
      'integrity',
      `GEO1 ${HGEOHNOR2025_GRID_INFO.url}: ${buffer.byteLength} B ≠ ${expectedBytes} B do manifesto.`
    );
  }
  const expectedSha = HGEOHNOR2025_GRID_INFO.sha256;
  const actualSha = await sha256Hex(buffer);
  if (actualSha !== expectedSha) {
    throw new GeoidGridError(
      'integrity',
      `GEO1 ${HGEOHNOR2025_GRID_INFO.url}: sha256 ${actualSha} ≠ ${expectedSha} do manifesto.`
    );
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}

/**
 * Baixa a grade publicada uma única vez por módulo e a devolve na API HG25.
 *
 * O `.geo1` é o caminho normal. Se ele falhar (rede ou contrato), o `.bin`
 * legado é tentado e o `parseGeo1Grid` o aceita pelo magic `HG25`; o aviso vai
 * só para o console. Falhas dos dois caminhos não ficam em cache: a próxima
 * chamada tenta de novo.
 */
export function loadHgeohnorGrid(fetchImpl: HgeohnorFetch = fetch): Promise<HgeohnorGridModel> {
  if (!gridPromise) {
    gridPromise = (async () => {
      async function loadLegacy(primaryError: unknown): Promise<HgeohnorGridModel> {
        console.warn(
          `[hgeohnor2025] ${HGEOHNOR2025_GRID_INFO.url} indisponível; usando o HG25 legado ` +
            `${HGEOHNOR2025_GRID_INFO.legacy.url} por uma release.`,
          primaryError
        );
        try {
          return createHgeohnorGridFromGeo1(
            await fetchGrid(fetchImpl, HGEOHNOR2025_GRID_INFO.legacy.url, `HG25 (${HGEOHNOR2025_GRID_INFO.legacy.url})`)
          );
        } catch (fallbackError) {
          throw new GeoidGridError(
            'fetch',
            `Grade offline hgeoHNOR2025 indisponível — GEO1: ${errorMessage(primaryError)}; ` +
              `fallback HG25: ${errorMessage(fallbackError)}.`
          );
        }
      }

      let buffer: ArrayBuffer;
      try {
        buffer = await fetchGrid(fetchImpl, HGEOHNOR2025_GRID_INFO.url, `GEO1 (${HGEOHNOR2025_GRID_INFO.url})`);
        await verifyGeo1Integrity(buffer);
      } catch (primaryError) {
        // Corrupção do `.geo1` não é motivo para cair no `.bin`: o problema é
        // de integridade e precisa aparecer com diagnóstico próprio.
        if (primaryError instanceof GeoidGridError && primaryError.reason === 'integrity') throw primaryError;
        return loadLegacy(primaryError);
      }

      try {
        return createHgeohnorGridFromGeo1(buffer);
      } catch (primaryError) {
        return loadLegacy(primaryError);
      }
    })().catch((error: unknown) => {
      gridPromise = null;
      throw error;
    });
  }
  return gridPromise;
}
