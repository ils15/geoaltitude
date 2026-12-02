/**
 * Rótulos de altimetria normal (hgeoHNOR / REALT-2018).
 *
 * O hgeoHNOR é um **quase-geoide**: N é a anomalia de altura ζ e H é altitude
 * **normal**, não ortométrica. A realização (DVB-I/DVB-S) é derivada
 * exclusivamente do campo `modelo` do ponto — nunca inferida por UF/latitude.
 *
 * Módulo puro (sem I/O, sem React), reutilizado por UI, relatório e exportações.
 */
import { parseFatorConversao } from './geodesy';
import { parseHgeoModel, type VerticalDatum } from './hgeoModel';

/** Título canônico do card de altitude normal. */
export const ALTITUDE_NORMAL_LABEL = 'Altitude Normal (H)';

/** Título canônico do card de ondulação. */
export const ONDULACAO_LABEL = 'Ondulação (N)';

/** Subtítulo canônico do card de ondulação. */
export const ONDULACAO_SUBTITLE = 'quase-geoide · ζ';

const DVB_SUBTITLE: Record<VerticalDatum, string> = {
  'DVB-I': 'REALT-2018 · DVB-I (Imbituba)',
  'DVB-S': 'DVB-S (Santana/AP)',
};

/** Subtítulo neutro quando o modelo não informa o datum vertical. */
const DVB_SUBTITLE_NEUTRAL = 'REALT-2018 · datum vertical não informado';

/** Datum vertical (DVB-I/DVB-S) do ponto, ou null quando o modelo não o informa. */
export function datumVerticalOf(modelo: string | null | undefined): VerticalDatum | null {
  return parseHgeoModel(modelo).datumVertical;
}

/** Subtítulo do card de H: realização/DVB conforme o modelo do ponto. */
export function altitudeNormalSubtitle(modelo: string | null | undefined): string {
  const datum = datumVerticalOf(modelo);
  return datum ? DVB_SUBTITLE[datum] : DVB_SUBTITLE_NEUTRAL;
}

/**
 * Incerteza do modelo com 3 decimais (`±0.064 m`).
 * Retorna null quando não há valor numérico (ex.: `fora_grid`).
 */
export function formatUncertainty(value: number | string | null | undefined): string | null {
  const parsed = parseFatorConversao(value);
  return parsed === null ? null : `±${parsed.toFixed(3)} m`;
}

/** Texto usado quando o resultado não traz um carimbo de consulta válido. */
export const CONSULTED_AT_UNKNOWN = 'data de consulta não registrada';

/**
 * Data de consulta em dd/mm/aaaa. Sem carimbo válido, devolve
 * {@link CONSULTED_AT_UNKNOWN} em vez de inventar a data de hoje: a
 * proveniência não deve parecer mais recente do que é.
 */
export function formatConsultedAt(iso: string | null | undefined): string {
  const stamped = typeof iso === 'string' ? new Date(iso) : null;
  if (!stamped || !Number.isFinite(stamped.getTime())) return CONSULTED_AT_UNKNOWN;
  const day = String(stamped.getDate()).padStart(2, '0');
  const month = String(stamped.getMonth() + 1).padStart(2, '0');
  return `${day}/${month}/${stamped.getFullYear()}`;
}

export interface ProvenanceInput {
  /** Campo `modelo` da API (ex.: `hgeoHNOR2025_SANTANA`). */
  modelo?: string | null;
  /** ISO 8601 do momento da consulta (opcional até o Slice 3). */
  consultado_em?: string | null;
}

/**
 * Linha de proveniência do resultado individual:
 * `Modelo: hgeoHNOR 2025 · DVB-I · consultado em 02/12/2026`.
 * O ano vem do campo `modelo`; sem versão, mostra o nome neutro do modelo.
 * Sem carimbo de consulta, avisa que a data não foi registrada.
 */
export function provenanceLine({ modelo, consultado_em }: ProvenanceInput): string {
  const meta = parseHgeoModel(modelo);
  const parts = [`Modelo: ${meta.versao ? `hgeoHNOR ${meta.versao}` : meta.raw || 'hgeoHNOR'}`];
  if (meta.datumVertical) parts.push(meta.datumVertical);
  const consulted = formatConsultedAt(consultado_em);
  parts.push(consulted === CONSULTED_AT_UNKNOWN ? consulted : `consultado em ${consulted}`);
  return parts.join(' · ');
}
