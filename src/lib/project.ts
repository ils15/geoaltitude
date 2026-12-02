/**
 * Projeto OpenGeoaltitude salvável (.geoalt.json) e compartilhável (hash da URL).
 *
 * v2 acrescenta `geoid` (modelo + versão) para a proveniência do arquivo, mas
 * continua lendo projetos v1 (nada é descartado). O hash de compartilhamento
 * também é v2 e aceita v1 na leitura.
 */
import { isHgeoResultItem, type HgeoResult } from './api';
import { downloadText } from './export';
import { parseHgeoModel } from './hgeoModel';

export interface GeoAltProject {
  app: 'geoalt';
  version: 1;
  savedAt: string;
  results: HgeoResult[];
}

export interface GeoAltGeoid {
  modelo: string;
  versao: string | null;
}

export interface GeoAltProjectV2 {
  app: 'geoalt';
  version: 2;
  savedAt: string;
  geoid: GeoAltGeoid;
  results: HgeoResult[];
}

/** Deriva a proveniência do projeto do primeiro resultado que traz `modelo`. */
function deriveGeoid(results: HgeoResult[]): GeoAltGeoid {
  const withModel = results.find((r) => typeof r.modelo === 'string' && r.modelo.trim() !== '');
  const modelo = withModel?.modelo ?? '';
  return { modelo, versao: parseHgeoModel(modelo).versao };
}

export function buildProject(results: HgeoResult[]): GeoAltProjectV2 {
  return {
    app: 'geoalt',
    version: 2,
    savedAt: new Date().toISOString(),
    geoid: deriveGeoid(results),
    results,
  };
}

export function exportProjectFile(results: HgeoResult[]) {
  downloadText(
    JSON.stringify(buildProject(results), null, 2),
    `projeto_geoalt_${Date.now()}.geoalt.json`,
    'application/json'
  );
}

function isGeoid(value: unknown): value is GeoAltGeoid {
  if (typeof value !== 'object' || value === null) return false;
  const g = value as { modelo?: unknown; versao?: unknown };
  return typeof g.modelo === 'string' && (g.versao === null || typeof g.versao === 'string');
}

/**
 * Lê e normaliza um projeto (.geoalt.json) v1 ou v2.
 *
 * - v1 (ou sem `version`, tolerância a arquivos antigos) é promovido a v2 com
 *   `geoid` derivado dos resultados.
 * - v2 mantém o `geoid` gravado; se ausente/inválido, também é derivado.
 * - Itens de `results` que não têm lat/long/fator_conversao são descartados
 *   (arquivo adulterado não derruba a UI); se nada válido sobrar, é erro.
 */
export function parseProjectDocument(text: string): GeoAltProjectV2 {
  const data: unknown = JSON.parse(text);
  if (typeof data !== 'object' || data === null || (data as { app?: unknown }).app !== 'geoalt') {
    throw new Error('Arquivo não é um projeto OpenGeoaltitude (.geoalt.json).');
  }
  const project = data as {
    version?: unknown;
    savedAt?: unknown;
    geoid?: unknown;
    results?: unknown;
  };
  const version = project.version;
  if (version !== undefined && version !== 1 && version !== 2) {
    throw new Error('Versão de projeto OpenGeoaltitude não suportada.');
  }
  if (!Array.isArray(project.results)) throw new Error('Projeto sem resultados.');

  const results = project.results.filter(isHgeoResultItem);
  if (project.results.length > 0 && results.length === 0) {
    throw new Error('Projeto sem resultados válidos (lat/long/fator_conversao ausentes).');
  }
  return {
    app: 'geoalt',
    version: 2,
    savedAt: typeof project.savedAt === 'string' ? project.savedAt : new Date().toISOString(),
    geoid: version === 2 && isGeoid(project.geoid) ? project.geoid : deriveGeoid(results),
    results,
  };
}

export function parseProjectFile(text: string): HgeoResult[] {
  return parseProjectDocument(text).results;
}

/** Serializa resultados no hash da URL (#p=...) com compressão quando disponível. */
export async function buildShareHash(results: HgeoResult[]): Promise<string> {
  const json = JSON.stringify({ app: 'geoalt', v: 2, geoid: deriveGeoid(results), results });
  if (typeof CompressionStream === 'undefined' || json.length < 400) {
    return `#p=${encodeURIComponent(json)}`;
  }
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
  const buf = await new Response(stream).arrayBuffer();
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `#pg=${btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

/** Extrai os resultados de um hash v1 ou v2 (v1 continua legível). */
function extractShareResults(parsed: unknown): HgeoResult[] | null {
  if (typeof parsed !== 'object' || parsed === null) return null;
  const share = parsed as { app?: unknown; v?: unknown; results?: unknown };
  if (share.app !== 'geoalt') return null;
  if (share.v !== undefined && share.v !== 1 && share.v !== 2) return null;
  return Array.isArray(share.results) ? share.results.filter(isHgeoResultItem) : null;
}

export async function readShareHash(hash: string): Promise<HgeoResult[] | null> {
  // Aceita `#p=` (sem compressão), `#pg=` (gzip) e o legado `#pl=`.
  const m = hash.match(/^#p[gl]?=(.+)$/);
  if (!m) return null;
  try {
    if (hash.startsWith('#pg=')) {
      if (typeof DecompressionStream === 'undefined') return null;
      const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
      const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      const json = await new Response(stream).text();
      return extractShareResults(JSON.parse(json) as unknown);
    }
    return extractShareResults(JSON.parse(decodeURIComponent(m[1])) as unknown);
  } catch {
    return null;
  }
}
