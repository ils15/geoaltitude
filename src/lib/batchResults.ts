/**
 * Classificação de um bloco de respostas do `/pontos` no processamento em lote.
 *
 * Módulo puro (sem React) para que o balanço de contadores — `foraDaGrade`
 * (cobertura) nunca somado a `failed` (rede/HTTP) — seja testável sem montar
 * a UI. A ordem dos resultados segue a ordem do bloco consultado.
 */
import { isForaGrid, type HgeoResult } from './api';
import { orthometricHeight, parseFatorConversao } from './geodesy';
import { parseHgeoModel } from './hgeoModel';
import { coverageHint } from './validation';

export interface BatchPoint {
  lat: number;
  lon: number;
  h?: number;
  hEstimada?: boolean;
}

export interface BatchFailure {
  lat: string;
  lon: string;
  motivo: string;
}

export interface BatchChunkOutcome {
  /** Resultados enriquecidos (h/H/proveniência) e prontos para a UI. */
  results: HgeoResult[];
  /** Pontos dentro do bbox, mas sem cobertura no modelo. */
  foraDaGrade: number;
  /** Pontos do bloco que não geraram resultado (cobertura ou item inválido). */
  failures: BatchFailure[];
}

/**
 * Aplica `h` do CSV/DEM, recalcula `H = h − ζ` e deriva a proveniência do
 * campo `modelo`, sem sobrescrever meta já presente (importados/reprocessados).
 * `fora_grid` é cobertura, não falha de rede.
 */
export function applyBatchResponse(
  chunk: readonly BatchPoint[],
  batch: readonly HgeoResult[],
  consultadoEm: string
): BatchChunkOutcome {
  const results: HgeoResult[] = [];
  const failures: BatchFailure[] = [];
  let foraDaGrade = 0;

  const count = Math.min(batch.length, chunk.length);
  for (let j = 0; j < count; j++) {
    const res = batch[j];
    const point = chunk[j];

    if (isForaGrid(res)) {
      foraDaGrade += 1;
      // Item normalizado em PONTO_INVALIDO vem sem coordenada (`''`): o CSV de
      // falhas usa a coordenada do ponto de origem, como já faz a dica abaixo.
      const latNum = parseFloat(res.lat);
      const lonNum = parseFloat(res.long);
      const hasLat = Number.isFinite(latNum);
      const hasLon = Number.isFinite(lonNum);
      failures.push({
        lat: hasLat ? res.lat : String(point.lat),
        lon: hasLon ? res.long : String(point.lon),
        motivo: coverageHint(hasLat ? latNum : point.lat, hasLon ? lonNum : point.lon),
      });
      continue;
    }

    if (point.h !== undefined) {
      res.h = point.h;
      res.h_estimada = point.hEstimada === true ? 'DEM' : undefined;
      const N = parseFatorConversao(res.fator_conversao);
      if (N !== null) res.H = orthometricHeight(point.h, N);
    }

    const meta = parseHgeoModel(res.modelo);
    res.modelo_versao = res.modelo_versao ?? meta.versao ?? undefined;
    res.datum_vertical = res.datum_vertical ?? meta.datumVertical ?? undefined;
    res.consultado_em = res.consultado_em ?? consultadoEm;
    // Proveniência do lote: local (grade HG25) já chega marcada e é preservada;
    // qualquer item sem marca neste ponto veio do caminho da API.
    res.geoid_fonte = res.geoid_fonte ?? 'api';
    res.grade_versao = res.grade_versao ?? meta.versao ?? undefined;
    results.push(res);
  }

  return { results, foraDaGrade, failures };
}
