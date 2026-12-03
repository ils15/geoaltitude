/**
 * Resolvedor puro de modelo geoidal (S9 do deepwork
 * `geoides-abertos-multimodelo`).
 *
 * A responsabilidade deste módulo é decidir **qual** modelo pode produzir um
 * número para a coordenada — nunca calcular ζ e nunca fazer I/O. A cobertura
 * é injetada como callback: só ela decide. `bboxHint` é uma dica opcional,
 * devolvida em `hint`, e não altera `modelId`.
 *
 * Invariantes:
 * - `preferredId` só vale com `coverage === 'in'` e o modelo baixado;
 * - `rejected` e `watchlist` nunca são escolhidos;
 * - `coverage === 'unknown'` nunca vira `in-coverage`;
 * - modelo de outro país não é aplicado sem estar baixado **e** cobrir o ponto;
 * - `global-fallback` exige o global baixado: um global que cobre mas não está
 *   baixado vira `suggest-download`, simétrico ao modelo regional.
 */
import type { GeoidStatus } from './geoidCatalog';

/** Modelo que o chamador pode usar, com o estado do manifesto/binário. */
export interface ModelAvailability {
  id: string;
  binaryId: string;
  downloaded: boolean;
  status: GeoidStatus;
  /**
   * Tamanho do artefato publicado, quando o manifesto do modelo existe.
   * A ausência é tolerada: significa manifesto não lido, não tamanho zero.
   */
  bytes?: number;
  /** `license.id` do manifesto ou do catálogo, quando declarado. */
  licenseId?: string;
}

/** Por que o resolvedor escolheu (ou recusou) um modelo. */
export type SelectionReason =
  'in-coverage' | 'out-of-coverage' | 'suggest-download' | 'suggest-other-model' | 'global-fallback' | 'no-model';

/** Modelo alternativo que cobre o ponto. Metadados só existem se o manifesto existir. */
export interface SelectionAlternative {
  modelId: string;
  bytes?: number;
  licenseId?: string;
}

export interface Selection {
  reason: SelectionReason;
  /** Só existe quando o modelo escolhido pode ser aplicado (ou baixado). */
  modelId?: string;
  alternatives?: SelectionAlternative[];
  /** Eco da dica de bbox; nunca participa da decisão. */
  hint?: { modelId: string; source: 'bbox' };
}

/** Resultado da consulta de cobertura injetada pelo chamador. */
export type Coverage = 'in' | 'out' | 'unknown';

export interface ResolveGeoidModelInput {
  lat: number;
  lon: number;
  availability: readonly ModelAvailability[];
  /** Única fonte de decisão de cobertura. */
  coverage: (modelId: string, lat: number, lon: number) => Coverage;
  /** Preferência do usuário; só é honrada se a cobertura confirmar `in`. */
  preferredId?: string;
  /** Dica grosseira de bbox. Ecoada em `hint`, jamais aplicada. */
  bboxHint?: string;
}

/** Modelos globais que servem de fallback, nunca de substituto regional silencioso. */
const GLOBAL_MODEL_IDS: ReadonlySet<string> = new Set(['egm2008', 'egm96']);

interface EvaluatedModel {
  model: ModelAvailability;
  coverage: Coverage;
}

function isGlobal(model: ModelAvailability): boolean {
  return GLOBAL_MODEL_IDS.has(model.id);
}

function isEligible(model: ModelAvailability): boolean {
  return model.status !== 'rejected' && model.status !== 'watchlist';
}

function toAlternative(model: ModelAvailability): SelectionAlternative {
  const alternative: SelectionAlternative = { modelId: model.id };
  if (typeof model.bytes === 'number' && Number.isFinite(model.bytes)) alternative.bytes = model.bytes;
  if (model.licenseId) alternative.licenseId = model.licenseId;
  return alternative;
}

/**
 * Ordem determinística: preferência explícita, depois `shipped`, depois a
 * ordem recebida. A preferência não aprova cobertura — quem chama esta função
 * já filtrou os modelos que cobrem o ponto.
 */
function pickModel(models: readonly ModelAvailability[], preferredId?: string): ModelAvailability | undefined {
  if (preferredId) {
    const preferred = models.find((model) => model.id === preferredId);
    if (preferred) return preferred;
  }
  return models.find((model) => model.status === 'shipped') ?? models[0];
}

function alternativesFor(evaluated: readonly EvaluatedModel[], selectedId: string): SelectionAlternative[] | undefined {
  const others = evaluated
    .filter((entry) => entry.coverage === 'in' && entry.model.downloaded && entry.model.id !== selectedId)
    .map((entry) => toAlternative(entry.model));
  return others.length > 0 ? others : undefined;
}

/** Alternativas de download: o escolhido primeiro, para carregar bytes/licença. */
function downloadAlternatives(
  candidates: readonly EvaluatedModel[],
  selected: ModelAvailability
): SelectionAlternative[] {
  const ordered = [selected, ...candidates.map((entry) => entry.model).filter((model) => model.id !== selected.id)];
  return ordered.map(toAlternative);
}

function finish(selection: Selection, hint: Selection['hint']): Selection {
  return hint ? { ...selection, hint } : selection;
}

/**
 * Regra (S9): `global-fallback` só devolve `modelId` quando o global está
 * baixado — o mesmo critério já aplicado ao modelo regional. Um global que
 * cobre o ponto mas ainda não foi baixado não pode ser aplicado, então a
 * resposta é `suggest-download` (nunca fallback silencioso sem o binário).
 */
function globalFallbackOrDownload(entry: EvaluatedModel, hint: Selection['hint']): Selection {
  if (entry.model.downloaded) {
    return finish({ reason: 'global-fallback', modelId: entry.model.id }, hint);
  }
  return finish(
    {
      reason: 'suggest-download',
      modelId: entry.model.id,
      alternatives: downloadAlternatives([entry], entry.model),
    },
    hint
  );
}

/**
 * Decide o modelo para a coordenada. Não lança por ausência de cobertura:
 * ausência é resposta (`out-of-coverage`), não erro de rede.
 */
export function resolveGeoidModel(input: ResolveGeoidModelInput): Selection {
  const hint =
    input.bboxHint && input.availability.some((model) => model.id === input.bboxHint)
      ? { modelId: input.bboxHint, source: 'bbox' as const }
      : undefined;

  if (!Number.isFinite(input.lat) || !Number.isFinite(input.lon)) {
    return finish({ reason: 'no-model' }, hint);
  }

  const evaluated: EvaluatedModel[] = input.availability
    .filter(isEligible)
    .map((model) => ({ model, coverage: input.coverage(model.id, input.lat, input.lon) }));

  const preferred = evaluated.find((entry) => entry.model.id === input.preferredId);

  if (preferred) {
    if (preferred.coverage === 'in') {
      if (!preferred.model.downloaded) {
        if (isGlobal(preferred.model)) {
          return globalFallbackOrDownload(preferred, hint);
        }
        return finish(
          {
            reason: 'suggest-download',
            modelId: preferred.model.id,
            alternatives: downloadAlternatives([preferred], preferred.model),
          },
          hint
        );
      }

      const onlyGlobal =
        isGlobal(preferred.model) && !evaluated.some((entry) => entry.coverage === 'in' && !isGlobal(entry.model));
      return finish(
        {
          reason: onlyGlobal ? 'global-fallback' : 'in-coverage',
          modelId: preferred.model.id,
          alternatives: alternativesFor(evaluated, preferred.model.id),
        },
        hint
      );
    }

    if (preferred.coverage === 'out') {
      const regional = evaluated.filter((entry) => entry.coverage === 'in' && !isGlobal(entry.model));
      if (regional.length > 0) {
        return finish(
          {
            reason: 'suggest-other-model',
            alternatives: regional.map((entry) => toAlternative(entry.model)),
          },
          hint
        );
      }

      const global = evaluated.find((entry) => entry.coverage === 'in' && isGlobal(entry.model));
      if (global) {
        return globalFallbackOrDownload(global, hint);
      }

      const unknown = evaluated.filter((entry) => entry.coverage === 'unknown');
      const unknownPick = pickModel(
        unknown.map((entry) => entry.model),
        input.preferredId
      );
      if (unknownPick) {
        return finish(
          {
            reason: 'suggest-download',
            modelId: unknownPick.id,
            alternatives: downloadAlternatives(unknown, unknownPick),
          },
          hint
        );
      }

      return finish({ reason: 'out-of-coverage' }, hint);
    }

    // Preferência sem cobertura confirmada: nunca vira `in-coverage` por bbox.
    return finish(
      {
        reason: 'suggest-download',
        modelId: preferred.model.id,
        alternatives: downloadAlternatives([preferred], preferred.model),
      },
      hint
    );
  }

  const covering = evaluated.filter((entry) => entry.coverage === 'in');
  const downloadedRegional = covering.filter((entry) => entry.model.downloaded && !isGlobal(entry.model));
  const downloadedRegionalPick = pickModel(
    downloadedRegional.map((entry) => entry.model),
    input.preferredId
  );
  if (downloadedRegionalPick) {
    return finish(
      {
        reason: 'in-coverage',
        modelId: downloadedRegionalPick.id,
        alternatives: alternativesFor(evaluated, downloadedRegionalPick.id),
      },
      hint
    );
  }

  const coveringRegional = covering.filter((entry) => !isGlobal(entry.model));
  const regionalPick = pickModel(
    coveringRegional.map((entry) => entry.model),
    input.preferredId
  );
  if (regionalPick) {
    return finish(
      {
        reason: 'suggest-download',
        modelId: regionalPick.id,
        alternatives: downloadAlternatives(coveringRegional, regionalPick),
      },
      hint
    );
  }

  const global = covering.find((entry) => isGlobal(entry.model));
  if (global) {
    return globalFallbackOrDownload(global, hint);
  }

  const unknown = evaluated.filter((entry) => entry.coverage === 'unknown');
  const unknownPick = pickModel(
    unknown.map((entry) => entry.model),
    input.preferredId
  );
  if (unknownPick) {
    return finish(
      {
        reason: 'suggest-download',
        modelId: unknownPick.id,
        alternatives: downloadAlternatives(unknown, unknownPick),
      },
      hint
    );
  }

  return finish({ reason: evaluated.length === 0 ? 'no-model' : 'out-of-coverage' }, hint);
}
