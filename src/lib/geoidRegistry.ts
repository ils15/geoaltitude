/**
 * Registry de modelos geoidais para a seleção multi-modelo (S9).
 *
 * A identidade, o estágio e a licença vêm de `geoidCatalog.ts`; este módulo
 * acrescenta apenas a camada de **manifesto** (bytes do artefato efetivamente
 * publicado e o `license.id` gravado nele). Modelo sem manifesto é tolerado:
 * aparece com `downloaded: false`, nunca como cobertura inventada.
 */
import { GEOID_CATALOG, REJECTED_GEOIDS, type GeoidStatus } from './geoidCatalog';
import type { ModelAvailability } from './geoidSelection';

/** Manifesto mínimo de um modelo já publicado. */
export interface GeoidManifestInfo {
  /** Bytes do artefato publicado (GEO1 ou .bin). */
  bytes: number;
  /** `license.id` efetivamente gravado no manifesto. */
  licenseId: string;
  /** Versão da grade/manifesto. */
  version: string;
}

/**
 * Manifestos conhecidos nesta release. Um modelo ausente daqui não está
 * baixado e não pode ser aplicado; não há tamanho presumido.
 */
export const GEOID_MANIFESTS: Readonly<Record<string, GeoidManifestInfo>> = {
  'ibge-hgeohnor2025': {
    bytes: 1_349_240,
    licenseId: 'CUSTOM',
    version: '2025-v1',
  },
  egm2008: {
    bytes: 4_672_096,
    licenseId: 'NGA-EGM2008',
    version: 'egm2008-10',
  },
};

/** Metadados de um modelo, viável ou rejeitado. */
export interface GeoidModelMeta {
  id: string;
  name: string;
  provider: string;
  status: GeoidStatus;
  binaryId?: string;
  coverage?: string;
  licenseId?: string;
  bytes?: number;
  version?: string;
  downloaded: boolean;
}

/** Modelos viáveis (shipped/candidate/watchlist) no estado atual dos manifestos. */
export function listAvailable(): ModelAvailability[] {
  return GEOID_CATALOG.map((entry) => {
    const manifest = GEOID_MANIFESTS[entry.id];
    const availability: ModelAvailability = {
      id: entry.id,
      binaryId: entry.binaryId,
      downloaded: manifest !== undefined,
      status: entry.status,
      licenseId: manifest?.licenseId ?? entry.license.id,
    };
    if (manifest) availability.bytes = manifest.bytes;
    return availability;
  });
}

/** Metadados de um modelo por id; `undefined` para id desconhecido. */
export function modelMeta(id: string): GeoidModelMeta | undefined {
  const entry = GEOID_CATALOG.find((candidate) => candidate.id === id);
  if (entry) {
    const manifest = GEOID_MANIFESTS[entry.id];
    const meta: GeoidModelMeta = {
      id: entry.id,
      name: entry.name,
      provider: entry.provider,
      status: entry.status,
      binaryId: entry.binaryId,
      coverage: entry.coverage,
      licenseId: manifest?.licenseId ?? entry.license.id,
      downloaded: manifest !== undefined,
    };
    if (manifest) {
      meta.bytes = manifest.bytes;
      meta.version = manifest.version;
    }
    return meta;
  }

  const rejected = REJECTED_GEOIDS.find((candidate) => candidate.id === id);
  if (rejected) {
    return {
      id: rejected.id,
      name: rejected.name,
      provider: rejected.provider,
      status: 'rejected',
      downloaded: false,
    };
  }

  return undefined;
}
