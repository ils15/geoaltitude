/**
 * Contrato do modelo geoidal oficial do IBGE (hgeoHNOR).
 *
 * A API devolve, por ponto, o campo `modelo` (ex.: `hgeoHNOR2025_SANTANA`).
 * Desse campo derivam a versão do modelo, a realização (Imbituba/Santana) e o
 * datum vertical (DVB-I/DVB-S) — sem inferir nada por UF, bbox ou latitude
 * (Belém prova: é IMBITUBA mesmo estando no Norte).
 *
 * Versão atual nesta release: **hgeoHNOR2025** (divulgada em 30/11/2026,
 * quase-geoide SAM_QGEOID2023, altitude normal REALT-2018).
 *
 * Este módulo é puro (sem I/O) e não depende de UI.
 */

/** Datum Vertical de Referência (REALT-2018): I = Imbituba, S = Santana. */
export type VerticalDatum = 'DVB-I' | 'DVB-S';

/** Realização do hgeoHNOR à qual o ponto pertence. */
export type HgeoRealizacao = 'IMBITUBA' | 'SANTANA';

/** Versão do modelo considerada "atual" nesta release. */
export const HGEO_CURRENT_VERSION = '2025';

/** Sentinela de cobertura: resposta válida, não erro de rede. */
const FORA_GRID = 'fora_grid';

/** Grade extra legada do oeste do AC/AM, removida no hgeoHNOR2025. */
const MAPGEO2015_OESTE = 'MAPGEO2015_OESTE';

/** `hgeoHNOR` + ano opcional + realização. O ano é opcional para modelos legados (2020 e anteriores). */
const HGEO_MODELO_REGEX = /^hgeoHNOR(\d{4})?_(IMBITUBA|SANTANA)$/i;

const DATUM_POR_REALIZACAO: Record<HgeoRealizacao, VerticalDatum> = {
  IMBITUBA: 'DVB-I',
  SANTANA: 'DVB-S',
};

export interface HgeoModelMeta {
  /** Valor recebido, sem espaços nas bordas ('' quando nulo/indefinido). */
  raw: string;
  /** Ano do modelo ('2025', '2027') ou null para legado/fora de grade. */
  versao: string | null;
  realizacao: HgeoRealizacao | null;
  datumVertical: VerticalDatum | null;
  /** true quando o ponto está fora da cobertura do modelo (`fora_grid`). */
  foraDaGrade: boolean;
  /** Modelo sem ano (`hgeoHNOR_IMBITUBA`), `MAPGEO2015_OESTE`, vazio ou desconhecido. */
  legado: boolean;
}

/**
 * Interpreta o campo `modelo` da API hgeoHNOR.
 *
 * - `fora_grid` (case-insensitive) → `foraDaGrade: true`, demais campos nulos.
 * - `hgeoHNOR[AAAA]_IMBITUBA|SANTANA` → versão/realização/DVB; sem ano → `legado`.
 * - `MAPGEO2015_OESTE` → `legado: true` e `DVB-I` (presunção documentada).
 * - vazio/desconhecido → `legado: true`, sem DVB.
 */
export function parseHgeoModel(modelo: string | null | undefined): HgeoModelMeta {
  const raw = typeof modelo === 'string' ? modelo.trim() : '';

  if (raw.toLowerCase() === FORA_GRID) {
    return {
      raw,
      versao: null,
      realizacao: null,
      datumVertical: null,
      foraDaGrade: true,
      legado: false,
    };
  }

  const match = HGEO_MODELO_REGEX.exec(raw);
  if (match) {
    const realizacao = match[2].toUpperCase() as HgeoRealizacao;
    const versao = match[1] ?? null;
    return {
      raw,
      versao,
      realizacao,
      datumVertical: DATUM_POR_REALIZACAO[realizacao],
      foraDaGrade: false,
      legado: versao === null,
    };
  }

  if (raw.toUpperCase() === MAPGEO2015_OESTE) {
    return {
      raw,
      versao: null,
      realizacao: null,
      datumVertical: 'DVB-I',
      foraDaGrade: false,
      legado: true,
    };
  }

  return {
    raw,
    versao: null,
    realizacao: null,
    datumVertical: null,
    foraDaGrade: false,
    legado: true,
  };
}

/**
 * true somente para o modelo atual desta release (hgeoHNOR 2025). Versões
 * futuras (2027+) retornam false até esta constante ser promovida.
 */
export function isModeloAtual(modelo: string | null | undefined): boolean {
  const meta = parseHgeoModel(modelo);
  return !meta.foraDaGrade && meta.versao === HGEO_CURRENT_VERSION;
}

/**
 * true para resultados que o reprocessamento deve reconsultar: nem já estão no
 * modelo atual desta release, nem são cobertura (`fora_grid`).
 *
 * `fora_grid` é **não-legado reprocessável**: o ponto está no bbox do modelo e
 * apenas não tem cobertura, então reconsultá-lo devolveria o mesmo `fora_grid`
 * para sempre. Por isso não entra no banner de "modelo anterior" nem no lote.
 * Resultados importados/históricos sem versão (ou de outra versão) contam como
 * legado.
 */
export function isLegacyReprocessable(modelo: string | null | undefined): boolean {
  const meta = parseHgeoModel(modelo);
  return !meta.foraDaGrade && meta.versao !== HGEO_CURRENT_VERSION;
}
