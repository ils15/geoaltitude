/**
 * Opções e cobertura dos modelos geoidais para a UI multi-modelo (S10).
 *
 * Este módulo é puro: deriva identidade/estágio/licença de `geoidCatalog.ts`
 * (via `geoidRegistry.ts`), traduz cobertura em `in | out | unknown` e delega
 * a decisão para `resolveGeoidModel`. A UI não escolhe modelo por conta própria:
 * ela apresenta o desfecho, as alternativas e a ação explícita.
 *
 * A cobertura regional aqui é uma **máscara de apresentação** (bbox de
 * sanidade do app para o Brasil e retângulos oficiais para EUA/NZ), não a
 * máscara binária oficial. Quem calcula ζ continua sendo a API do IBGE/grade
 * GEO1 ou o artefato local; fora da máscara oficial o resultado é `fora_grid`,
 * nunca um número estimado.
 */
import { GEOID_CATALOG, type GeoidCatalogEntry } from './geoidCatalog';
import { listAvailable, modelMeta } from './geoidRegistry';
import { resolveGeoidModel, type Coverage, type ModelAvailability, type Selection } from './geoidSelection';
import type { GeoidModelId } from './geoidModels';
import { isValidCoordinate } from './validation';

export type GeoidModelGroup = 'official' | 'experimental' | 'global' | 'unavailable';

/** Estado de produto do modelo. "Oficial" é reservado ao IBGE. */
export type GeoidModelState = 'official' | 'experimental' | 'unavailable';

export interface GeoidModelOption {
  id: string;
  group: GeoidModelGroup;
  name: string;
  provider: string;
  /** Altura resultante, com o datum quando ele é conhecido. */
  heightLabel: string;
  resolution: string;
  datum: string;
  sizeLabel: string;
  license: { id: string; url: string; attribution?: string };
  /** Ausente nos globais: "oficial" não se aplica a EGM96/EGM2008. */
  state?: GeoidModelState;
  downloaded: boolean;
  unavailableReason?: string;
  note?: string;
}

const CATALOG = GEOID_CATALOG as readonly GeoidCatalogEntry[];

const OFFICIAL_IDS = new Set(['ibge-hgeohnor2025']);
const EXPERIMENTAL_IDS = new Set(['ngs-geoid18', 'linz-nzgeoid2016']);
const GLOBAL_CATALOG_IDS = new Set(['egm2008']);
/** Modelos com artefato/avaliação local implementada nesta release. */
const IMPLEMENTED_IDS = new Set([...OFFICIAL_IDS, ...EXPERIMENTAL_IDS, ...GLOBAL_CATALOG_IDS]);

const HEIGHT_LABEL: Readonly<Record<string, string>> = {
  'ibge-hgeohnor2025': 'altitude normal REALT-2018',
  'ngs-geoid18': 'ortométrica NAVD88',
  'linz-nzgeoid2016': 'normal NZVD2016',
  'au-ausgeoid2020': 'altitude AHD (datum local)',
  egm2008: 'ortométrica MSL global',
  egm96: 'ortométrica MSL global',
};

/**
 * Rótulo de produto para o tamanho exibido na ação de download. O GEOID18 tem
 * 4.559.253 B; em MiB o valor é 4,35 e o rótulo público do S10 fixa "4,4 MB".
 * O card não inventa um tamanho diferente do artefato: é o mesmo valor,
 * arredondado para cima no rótulo de download.
 */
const SIZE_LABEL_OVERRIDE: Readonly<Record<string, string>> = {
  'ngs-geoid18': '4,4 MB',
};

const UNAVAILABLE_REASON: Readonly<Record<string, string>> = {
  'au-ausgeoid2020':
    'Candidato australiano não embarcado: o artefato GEO1 4′ passou no G1 e tem máscara onshore/offshore conferida, mas a separação para o AHD ainda não está exposta na UI. Não há download pela UI.',
  'nrcan-cgg2013a':
    'Candidato canadense não embarcado: a cláusula de licença e o layout da grade ainda não foram verificados. Não há artefato para baixar.',
  'ngs-napgd2022':
    'Substituto do NAVD 88 em beta até 2027 — em observação, sem artefato publicado. Não entra em produção.',
};

export const BATCH_REASON = 'Disponível apenas na consulta pontual; o processamento em lote usa o hgeoHNOR (IBGE).';

/** EGM96 continua disponível como legado (mesma referência dos KML), fora do catálogo. */
const EGM96_OPTION: GeoidModelOption = {
  id: 'egm96',
  group: 'global',
  name: 'EGM96',
  provider: 'NGA — National Geospatial-Intelligence Agency (EUA)',
  heightLabel: 'ortométrica MSL global',
  resolution: '15′ (grade embutida)',
  datum: 'WGS 84 (global)',
  sizeLabel: 'embutida',
  license: { id: 'NGA-EGM96', url: 'https://earth-info.nga.mil/' },
  downloaded: true,
  note: 'Legado mantido para compatibilidade com arquivos KML; prefira EGM2008 quando precisar de mais detalhe.',
};

const EGM96_AVAILABILITY: ModelAvailability = {
  id: 'egm96',
  binaryId: 'egm96',
  downloaded: true,
  status: 'shipped',
  licenseId: 'NGA-EGM96',
};

function formatBytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

function heightLabelFor(entry: GeoidCatalogEntry): string {
  const known = HEIGHT_LABEL[entry.id];
  if (known) return known;
  const height =
    entry.heightType === 'normal'
      ? 'altitude normal'
      : entry.heightType === 'local-datum'
        ? 'altitude de datum local'
        : 'altitude ortométrica';
  return `${height} (${entry.datum})`;
}

function stateFor(entry: GeoidCatalogEntry): GeoidModelState | undefined {
  if (OFFICIAL_IDS.has(entry.id)) return 'official';
  if (EXPERIMENTAL_IDS.has(entry.id)) return 'experimental';
  if (!IMPLEMENTED_IDS.has(entry.id)) return 'unavailable';
  return undefined;
}

function groupFor(entry: GeoidCatalogEntry): GeoidModelGroup {
  if (OFFICIAL_IDS.has(entry.id)) return 'official';
  if (EXPERIMENTAL_IDS.has(entry.id)) return 'experimental';
  if (GLOBAL_CATALOG_IDS.has(entry.id)) return 'global';
  return 'unavailable';
}

function optionFromEntry(entry: GeoidCatalogEntry): GeoidModelOption {
  const meta = modelMeta(entry.id);
  const bytes = meta?.bytes ?? entry.bytes;
  const option: GeoidModelOption = {
    id: entry.id,
    group: groupFor(entry),
    name: entry.name,
    provider: entry.provider,
    heightLabel: heightLabelFor(entry),
    resolution: entry.resolutionShipped ?? entry.resolutionNative,
    datum: entry.datum,
    sizeLabel: SIZE_LABEL_OVERRIDE[entry.id] ?? (typeof bytes === 'number' ? formatBytes(bytes) : entry.estimatedSize),
    license: {
      id: meta?.licenseId ?? entry.license.id,
      url: entry.license.url,
    },
    downloaded: meta?.downloaded ?? false,
  };

  const state = stateFor(entry);
  if (state) option.state = state;
  if (entry.license.attribution) option.license.attribution = entry.license.attribution;
  if (entry.note) option.note = entry.note;
  if (state === 'unavailable') option.unavailableReason = UNAVAILABLE_REASON[entry.id] ?? entry.note;
  return option;
}

function optionOrThrow(id: string): GeoidModelOption {
  const entry = CATALOG.find((candidate) => candidate.id === id);
  if (!entry) throw new Error(`Modelo geoidal ausente do catálogo: ${id}`);
  return optionFromEntry(entry);
}

/**
 * Lista canônica da UI. A ordem é a de leitura do produto: oficial local,
 * experimentais, globais e indisponíveis.
 */
export const GEOID_MODEL_OPTIONS: readonly GeoidModelOption[] = [
  optionOrThrow('ibge-hgeohnor2025'),
  optionOrThrow('ngs-geoid18'),
  optionOrThrow('linz-nzgeoid2016'),
  optionOrThrow('egm2008'),
  EGM96_OPTION,
  optionOrThrow('au-ausgeoid2020'),
  optionOrThrow('nrcan-cgg2013a'),
  optionOrThrow('ngs-napgd2022'),
];

export const GEOID_MODEL_GROUPS: readonly { id: GeoidModelGroup; label: string }[] = [
  { id: 'official', label: 'Oficial do seu local (IBGE)' },
  { id: 'experimental', label: 'Experimentais' },
  { id: 'global', label: 'Globais' },
  { id: 'unavailable', label: 'Indisponíveis' },
];

export const DEFAULT_GEOID_MODEL_ID = 'ibge-hgeohnor2025';

const OPTION_BY_ID = new Map(GEOID_MODEL_OPTIONS.map((option) => [option.id, option]));

export function geoidModelOption(id: string | undefined): GeoidModelOption | undefined {
  return id ? OPTION_BY_ID.get(id) : undefined;
}

/** Disponibilidade que o resolvedor pode considerar: só modelos implementados. */
export function geoidModelAvailability(): ModelAvailability[] {
  return [...listAvailable().filter((model) => IMPLEMENTED_IDS.has(model.id)), EGM96_AVAILABILITY];
}

const CONUS = { minLat: 24, maxLat: 50, minLon: -125, maxLon: -66 } as const;
const NZ = { minLat: -60, maxLat: -25, minLon: 160, maxLon: 190 } as const;

function inBox(lat: number, lon: number, box: { minLat: number; maxLat: number; minLon: number; maxLon: number }) {
  return lat >= box.minLat && lat <= box.maxLat && lon >= box.minLon && lon <= box.maxLon;
}

/**
 * Cobertura de apresentação por modelo. `unknown` é resposta legítima e nunca
 * vira `in` por conveniência.
 */
export function geoidModelCoverage(modelId: string, lat: number, lon: number): Coverage {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return 'unknown';
  switch (modelId) {
    case 'egm2008':
    case 'egm96':
      return 'in';
    case 'ibge-hgeohnor2025':
      // bbox do app; a máscara oficial (polígono/grade) decide no cálculo.
      return isValidCoordinate(lat, lon) ? 'in' : 'out';
    case 'ngs-geoid18':
      return inBox(lat, lon, CONUS) ? 'in' : 'out';
    case 'linz-nzgeoid2016': {
      const normalizedLon = lon < 0 ? lon + 360 : lon;
      return inBox(lat, normalizedLon, NZ) ? 'in' : 'out';
    }
    default:
      return 'unknown';
  }
}

/** Dica de bbox — só orienta a mensagem, nunca troca o modelo escolhido. */
export function geoidBBoxHint(lat: number, lon: number): string | undefined {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
  const normalizedLon = lon < 0 ? lon + 360 : lon;
  if (inBox(lat, normalizedLon, NZ)) return 'linz-nzgeoid2016';
  if (inBox(lat, lon, CONUS)) return 'ngs-geoid18';
  if (isValidCoordinate(lat, lon)) return 'ibge-hgeohnor2025';
  return undefined;
}

/** Resolve o desfecho para a coordenada e a preferência explícita do usuário. */
export function resolveGeoidSelection(
  lat: number | undefined,
  lon: number | undefined,
  preferredId: string
): Selection | null {
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const bboxHint = geoidBBoxHint(lat, lon);
  const input = {
    lat,
    lon,
    availability: geoidModelAvailability(),
    coverage: geoidModelCoverage,
    preferredId,
  };
  return resolveGeoidModel(bboxHint ? { ...input, bboxHint } : input);
}

/** Selo de produto repetido no card e no desfecho; candidato nunca vira "oficial". */
export const GEOID_EXPERIMENTAL_LABEL = 'Experimental — fidelidade medida, sem verificação independente';

/** `true` quando o desfecho permite mostrar um número (modelo baixado e no ponto). */
export function isGeoidSelectionUsable(selection: Selection | null): boolean {
  return selection?.reason === 'in-coverage' || selection?.reason === 'global-fallback';
}

/**
 * `true` só quando o modelo do desfecho é o modelo escolhido **e** existe
 * caminho de cálculo real (`fetchModelForGeoidOption`). Um `global-fallback`
 * de outro modelo (ex.: EGM2008 quando o usuário escolheu o hgeoHNOR fora do
 * Brasil) é ação explícita na UI, nunca um clique que consulta o modelo errado.
 */
export function canLookupGeoidSelection(selection: Selection | null, preferredId: string): boolean {
  if (selection === null) return false;
  if (selection.reason !== 'in-coverage' && selection.reason !== 'global-fallback') return false;
  if (selection.modelId !== preferredId) return false;
  return fetchModelForGeoidOption(selection.modelId) !== null;
}

/** Rótulo da grandeza do resultado; só o EGM96 fala em MSL. */
export function geoidHeightNote(modelId: string): string {
  if (modelId === 'egm96') return 'MSL do EGM96 (mesma referência de arquivos KML).';
  if (modelId === 'egm2008') return 'ortométrica global (EGM2008).';
  const option = geoidModelOption(modelId);
  return option ? `${option.heightLabel}.` : 'altura do modelo.';
}

/** Modelo de consulta aceito por `fetchUndulation`, ou `null` para candidato. */
export function fetchModelForGeoidOption(modelId: string): GeoidModelId | null {
  switch (modelId) {
    case 'ibge-hgeohnor2025':
      return 'HGEOHNOR';
    case 'egm2008':
      return 'EGM2008';
    case 'egm96':
      return 'EGM96';
    default:
      return null;
  }
}

/** Rótulo da ação de download (sem iniciar download). */
export function geoidDownloadActionLabel(option: GeoidModelOption): string {
  if (option.id === 'ngs-geoid18') return `Baixar modelo dos EUA (${option.sizeLabel})`;
  if (option.id === 'linz-nzgeoid2016') return `Baixar modelo da Nova Zelândia (${option.sizeLabel})`;
  return `Baixar modelo ${option.name} (${option.sizeLabel})`;
}

/** Rótulo para uma opção que já está baixada e cobre o ponto. */
export function geoidUseActionLabel(option: GeoidModelOption): string {
  return option.group === 'global' ? `Usar ${option.name} (global)` : `Usar ${option.name}`;
}
