import { describe, expect, it } from 'vitest';
import { GEOID_CATALOG } from '../geoidCatalog';
import { listAvailable, modelMeta } from '../geoidRegistry';
import { resolveGeoidModel, type Coverage, type ModelAvailability } from '../geoidSelection';

/**
 * S9 — o resolvedor precisa funcionar como se BR, US, AU, CA, NZ e o global
 * estivessem disponíveis, mesmo que nesta release só o Brasil seja `shipped`.
 * A cobertura é sempre injetada: nenhum teste depende de bbox para decidir.
 */

const BR: ModelAvailability = {
  id: 'ibge-hgeohnor2025',
  binaryId: 'hgeohnor2025',
  downloaded: true,
  status: 'shipped',
  bytes: 1_349_240,
  licenseId: 'CUSTOM',
};

const BR_NOT_DOWNLOADED: ModelAvailability = { ...BR, downloaded: false };

const EGM2008: ModelAvailability = {
  id: 'egm2008',
  binaryId: 'egm2008',
  downloaded: true,
  status: 'shipped',
  bytes: 4_672_096,
  licenseId: 'NGA-EGM2008',
};

const EGM2008_NOT_DOWNLOADED: ModelAvailability = { ...EGM2008, downloaded: false };

/**
 * `bytes` é valor de fixture: o candidato GEOID18 tem artefato em
 * `public/geoid/candidates/` (S7), mas fica fora de `GEOID_MANIFESTS` — candidato
 * não é aplicado como cobertura.
 */
const GEOID18: ModelAvailability = {
  id: 'ngs-geoid18',
  binaryId: 'geoid18',
  downloaded: false,
  status: 'candidate',
  bytes: 1_234_567,
  licenseId: 'US-GOV-PUBLIC',
};

const GEOID18_DOWNLOADED: ModelAvailability = { ...GEOID18, downloaded: true };
const GEOID18_WITHOUT_MANIFEST: ModelAvailability = {
  id: 'ngs-geoid18',
  binaryId: 'geoid18',
  downloaded: false,
  status: 'candidate',
};

const NAPGD2022: ModelAvailability = {
  id: 'ngs-napgd2022',
  binaryId: 'napgd2022',
  downloaded: true,
  status: 'watchlist',
  licenseId: 'NGS-NAPGD2022-TERMS',
};

const JAPAN_REJECTED: ModelAvailability = {
  id: 'gsi-japan-geoid',
  binaryId: 'gsi',
  downloaded: true,
  status: 'rejected',
};

type Region = (lat: number, lon: number) => boolean;

const inBrazil: Region = (lat, lon) => lat >= -34 && lat <= 6 && lon >= -74 && lon <= -32;
const inUsa: Region = (lat, lon) => lat >= 24 && lat <= 50 && lon > -125 && lon < -66;

function coverageFrom(
  regions: Partial<Record<string, Region>>,
  unknownIds: readonly string[] = []
): (modelId: string, lat: number, lon: number) => Coverage {
  const unknown = new Set(unknownIds);
  return (modelId, lat, lon) => {
    if (unknown.has(modelId)) return 'unknown';
    const region = regions[modelId];
    return region && region(lat, lon) ? 'in' : 'out';
  };
}

const SAO_PAULO = { lat: -23.55, lon: -46.63 };
const NEW_YORK = { lat: 40.71, lon: -74.0 };
const SOUTH_ATLANTIC = { lat: 0, lon: -20 };

const brazilOnly = coverageFrom({ 'ibge-hgeohnor2025': inBrazil });
const brazilAndUsa = coverageFrom({ 'ibge-hgeohnor2025': inBrazil, 'ngs-geoid18': inUsa });
const ocean = coverageFrom({});

describe('geoidSelection — Brasil shipped', () => {
  it('São Paulo com BR shipped e baixado → in-coverage/hgeoHNOR2025', () => {
    const selection = resolveGeoidModel({ ...SAO_PAULO, availability: [BR], coverage: brazilOnly });
    expect(selection.reason).toBe('in-coverage');
    expect(selection.modelId).toBe('ibge-hgeohnor2025');
  });

  it('registry entrega o BR como baixado e o resolvedor o escolhe', () => {
    const availability = listAvailable();
    const selection = resolveGeoidModel({ ...SAO_PAULO, availability, coverage: brazilOnly });
    expect(availability.find((model) => model.id === 'ibge-hgeohnor2025')?.downloaded).toBe(true);
    expect(selection.reason).toBe('in-coverage');
    expect(selection.modelId).toBe('ibge-hgeohnor2025');
  });

  it('BR coberto mas não baixado → suggest-download, nunca in-coverage', () => {
    const selection = resolveGeoidModel({
      ...SAO_PAULO,
      availability: [BR_NOT_DOWNLOADED],
      coverage: brazilOnly,
    });
    expect(selection.reason).toBe('suggest-download');
    expect(selection.modelId).toBe('ibge-hgeohnor2025');
    expect(selection.alternatives?.[0]).toMatchObject({
      modelId: 'ibge-hgeohnor2025',
      bytes: 1_349_240,
      licenseId: 'CUSTOM',
    });
  });
});

describe('geoidSelection — outro país sem aplicar silenciosamente', () => {
  it('EUA sem GEOID18 baixado → suggest-download com bytes e licença', () => {
    const selection = resolveGeoidModel({
      ...NEW_YORK,
      availability: [BR, GEOID18],
      coverage: brazilAndUsa,
    });
    expect(selection.reason).toBe('suggest-download');
    expect(selection.modelId).toBe('ngs-geoid18');
    expect(selection.alternatives?.[0]).toMatchObject({
      modelId: 'ngs-geoid18',
      bytes: 1_234_567,
      licenseId: 'US-GOV-PUBLIC',
    });
  });

  it('EUA com GEOID18 baixado → in-coverage/geoid18', () => {
    const selection = resolveGeoidModel({
      ...NEW_YORK,
      availability: [BR, GEOID18_DOWNLOADED],
      coverage: brazilAndUsa,
    });
    expect(selection.reason).toBe('in-coverage');
    expect(selection.modelId).toBe('ngs-geoid18');
  });

  it('EUA com GEOID18 candidato e sem BR → suggest-download', () => {
    const selection = resolveGeoidModel({
      ...NEW_YORK,
      availability: [GEOID18],
      coverage: brazilAndUsa,
    });
    expect(selection.reason).toBe('suggest-download');
    expect(selection.modelId).toBe('ngs-geoid18');
  });

  it('manifesto ausente é tolerado: suggest-download sem bytes', () => {
    const selection = resolveGeoidModel({
      ...NEW_YORK,
      availability: [GEOID18_WITHOUT_MANIFEST],
      coverage: brazilAndUsa,
    });
    expect(selection.reason).toBe('suggest-download');
    expect(selection.alternatives?.[0]).toEqual({ modelId: 'ngs-geoid18' });
    expect(selection.alternatives?.[0]).not.toHaveProperty('bytes');
  });

  it('regional cobre e global também: regional vence o global', () => {
    const selection = resolveGeoidModel({
      ...NEW_YORK,
      availability: [EGM2008, GEOID18_DOWNLOADED],
      coverage: coverageFrom({ egm2008: () => true, 'ngs-geoid18': inUsa }),
    });
    expect(selection.reason).toBe('in-coverage');
    expect(selection.modelId).toBe('ngs-geoid18');
  });

  it('regional sem download e global baixado: sugere o regional, não aplica o global', () => {
    const selection = resolveGeoidModel({
      ...NEW_YORK,
      availability: [EGM2008, GEOID18],
      coverage: coverageFrom({ egm2008: () => true, 'ngs-geoid18': inUsa }),
    });
    expect(selection.reason).toBe('suggest-download');
    expect(selection.modelId).toBe('ngs-geoid18');
  });
});

describe('geoidSelection — cobertura fora do modelo e global', () => {
  it('oceano sem modelo global → out-of-coverage', () => {
    const selection = resolveGeoidModel({ ...SOUTH_ATLANTIC, availability: [BR], coverage: ocean });
    expect(selection.reason).toBe('out-of-coverage');
    expect(selection.modelId).toBeUndefined();
  });

  it('oceano coberto só pelo EGM2008 → global-fallback', () => {
    const selection = resolveGeoidModel({
      ...SOUTH_ATLANTIC,
      availability: [BR, EGM2008],
      coverage: coverageFrom({ egm2008: () => true }),
    });
    expect(selection.reason).toBe('global-fallback');
    expect(selection.modelId).toBe('egm2008');
  });

  it('preferência explícita pelo EGM2008 no oceano → global-fallback', () => {
    const selection = resolveGeoidModel({
      ...SOUTH_ATLANTIC,
      availability: [BR, EGM2008],
      coverage: coverageFrom({ egm2008: () => true }),
      preferredId: 'egm2008',
    });
    expect(selection.reason).toBe('global-fallback');
    expect(selection.modelId).toBe('egm2008');
  });

  it('global com cobertura unknown → suggest-download, nunca global-fallback por bbox', () => {
    const selection = resolveGeoidModel({
      ...SOUTH_ATLANTIC,
      availability: [EGM2008_NOT_DOWNLOADED],
      coverage: coverageFrom({}, ['egm2008']),
    });
    expect(selection.reason).toBe('suggest-download');
    expect(selection.modelId).toBe('egm2008');
  });
});

/**
 * Simetria S9: o `modelId` só existe quando o modelo pode ser aplicado. Um
 * global que cobre mas não foi baixado não é `global-fallback`, é
 * `suggest-download` — o mesmo tratamento já dado ao regional.
 */
describe('geoidSelection — global só vira fallback quando baixado', () => {
  it('oceano coberto pelo EGM2008 sem download → suggest-download, não global-fallback', () => {
    const selection = resolveGeoidModel({
      ...SOUTH_ATLANTIC,
      availability: [BR, EGM2008_NOT_DOWNLOADED],
      coverage: coverageFrom({ egm2008: () => true }),
    });
    expect(selection.reason).toBe('suggest-download');
    expect(selection.modelId).toBe('egm2008');
    expect(selection.alternatives?.[0]).toMatchObject({
      modelId: 'egm2008',
      bytes: 4_672_096,
      licenseId: 'NGA-EGM2008',
    });
  });

  it('oceano coberto pelo EGM2008 baixado → global-fallback com modelId', () => {
    const selection = resolveGeoidModel({
      ...SOUTH_ATLANTIC,
      availability: [BR, EGM2008],
      coverage: coverageFrom({ egm2008: () => true }),
    });
    expect(selection.reason).toBe('global-fallback');
    expect(selection.modelId).toBe('egm2008');
  });

  it('preferido global sem download → suggest-download, nunca global-fallback', () => {
    const selection = resolveGeoidModel({
      ...SOUTH_ATLANTIC,
      availability: [BR, EGM2008_NOT_DOWNLOADED],
      coverage: coverageFrom({ egm2008: () => true }),
      preferredId: 'egm2008',
    });
    expect(selection.reason).toBe('suggest-download');
    expect(selection.modelId).toBe('egm2008');
  });
});

describe('geoidSelection — preferredId só vale com coverage in', () => {
  it('preferido fora da cobertura com outro regional cobrindo → suggest-other-model, sem modelId', () => {
    const selection = resolveGeoidModel({
      ...NEW_YORK,
      availability: [BR, GEOID18],
      coverage: brazilAndUsa,
      preferredId: 'ibge-hgeohnor2025',
    });
    expect(selection.reason).toBe('suggest-other-model');
    expect(selection.modelId).toBeUndefined();
    expect(selection.alternatives?.map((alternative) => alternative.modelId)).toContain('ngs-geoid18');
  });

  it('mesmo com o alternativo baixado, preferido fora não é trocado silenciosamente', () => {
    const selection = resolveGeoidModel({
      ...NEW_YORK,
      availability: [BR, GEOID18_DOWNLOADED],
      coverage: brazilAndUsa,
      preferredId: 'ibge-hgeohnor2025',
    });
    expect(selection.reason).toBe('suggest-other-model');
    expect(selection.modelId).toBeUndefined();
  });

  it('preferido fora e nenhum outro cobrindo → out-of-coverage', () => {
    const selection = resolveGeoidModel({
      ...NEW_YORK,
      availability: [BR],
      coverage: brazilOnly,
      preferredId: 'ibge-hgeohnor2025',
    });
    expect(selection.reason).toBe('out-of-coverage');
    expect(selection.modelId).toBeUndefined();
  });

  it('preferido com cobertura unknown → suggest-download, nunca in-coverage', () => {
    const selection = resolveGeoidModel({
      ...SAO_PAULO,
      availability: [BR],
      coverage: coverageFrom({}, ['ibge-hgeohnor2025']),
      preferredId: 'ibge-hgeohnor2025',
    });
    expect(selection.reason).toBe('suggest-download');
    expect(selection.modelId).toBe('ibge-hgeohnor2025');
  });

  it('preferido unknown não troca para outro modelo baixado que cobre o ponto', () => {
    const selection = resolveGeoidModel({
      ...SAO_PAULO,
      availability: [BR, GEOID18_WITHOUT_MANIFEST],
      coverage: coverageFrom({ 'ibge-hgeohnor2025': inBrazil }, ['ngs-geoid18']),
      preferredId: 'ngs-geoid18',
    });
    expect(selection.reason).toBe('suggest-download');
    expect(selection.modelId).toBe('ngs-geoid18');
  });

  it('preferido rejected é ignorado; o modelo baixado que cobre vence', () => {
    const selection = resolveGeoidModel({
      ...SAO_PAULO,
      availability: [JAPAN_REJECTED, BR],
      coverage: coverageFrom({ 'gsi-japan-geoid': () => true, 'ibge-hgeohnor2025': inBrazil }),
      preferredId: 'gsi-japan-geoid',
    });
    expect(selection.reason).toBe('in-coverage');
    expect(selection.modelId).toBe('ibge-hgeohnor2025');
  });
});

describe('geoidSelection — cobertura unknown nunca vira bbox', () => {
  it('grade não carregada → suggest-download', () => {
    const selection = resolveGeoidModel({
      ...SAO_PAULO,
      availability: [BR],
      coverage: coverageFrom({}, ['ibge-hgeohnor2025']),
    });
    expect(selection.reason).toBe('suggest-download');
    expect(selection.modelId).toBe('ibge-hgeohnor2025');
  });

  it('unknown com bytes de manifesto continua suggest-download', () => {
    const selection = resolveGeoidModel({
      ...SAO_PAULO,
      availability: [BR],
      coverage: coverageFrom({}, ['ibge-hgeohnor2025']),
    });
    expect(selection.alternatives?.[0]).toMatchObject({
      modelId: 'ibge-hgeohnor2025',
      bytes: 1_349_240,
      licenseId: 'CUSTOM',
    });
  });
});

describe('geoidSelection — rejected e watchlist nunca são escolhidos', () => {
  it('modelo rejected não produz número nem quando "cobre"', () => {
    const selection = resolveGeoidModel({
      ...SOUTH_ATLANTIC,
      availability: [JAPAN_REJECTED, BR],
      coverage: coverageFrom({ 'gsi-japan-geoid': () => true }),
    });
    expect(selection.reason).toBe('out-of-coverage');
    expect(selection.modelId).toBeUndefined();
  });

  it('watchlist baixado não é escolhido; o candidato que cobre é sugerido', () => {
    const selection = resolveGeoidModel({
      ...NEW_YORK,
      availability: [NAPGD2022, GEOID18],
      coverage: coverageFrom({ 'ngs-napgd2022': inUsa, 'ngs-geoid18': inUsa }),
    });
    expect(selection.reason).toBe('suggest-download');
    expect(selection.modelId).toBe('ngs-geoid18');
  });

  it('só watchlist cobre → no-model, sem número', () => {
    const selection = resolveGeoidModel({
      ...NEW_YORK,
      availability: [NAPGD2022],
      coverage: coverageFrom({ 'ngs-napgd2022': inUsa }),
    });
    expect(selection.reason).toBe('no-model');
    expect(selection.modelId).toBeUndefined();
  });

  it('lista vazia → no-model', () => {
    const selection = resolveGeoidModel({ ...SAO_PAULO, availability: [], coverage: ocean });
    expect(selection.reason).toBe('no-model');
  });

  it('só modelos rejeitados → no-model', () => {
    const selection = resolveGeoidModel({
      ...SAO_PAULO,
      availability: [JAPAN_REJECTED],
      coverage: coverageFrom({ 'gsi-japan-geoid': inBrazil }),
    });
    expect(selection.reason).toBe('no-model');
  });

  it('coordenada não finita → no-model', () => {
    const selection = resolveGeoidModel({
      lat: Number.NaN,
      lon: 0,
      availability: [BR],
      coverage: brazilOnly,
    });
    expect(selection.reason).toBe('no-model');
  });
});

describe('geoidSelection — bbox só sugere, nunca decide', () => {
  it('hint de bbox em ponto sem cobertura não cria modelId', () => {
    const selection = resolveGeoidModel({
      ...SOUTH_ATLANTIC,
      availability: [BR, GEOID18],
      coverage: ocean,
      bboxHint: 'ngs-geoid18',
    });
    expect(selection.reason).toBe('out-of-coverage');
    expect(selection.modelId).toBeUndefined();
    expect(selection.hint).toEqual({ modelId: 'ngs-geoid18', source: 'bbox' });
  });

  it('hint de bbox não troca o modelo que a cobertura escolheu', () => {
    const selection = resolveGeoidModel({
      ...SAO_PAULO,
      availability: [BR, GEOID18],
      coverage: brazilAndUsa,
      bboxHint: 'ngs-geoid18',
    });
    expect(selection.reason).toBe('in-coverage');
    expect(selection.modelId).toBe('ibge-hgeohnor2025');
    expect(selection.hint).toEqual({ modelId: 'ngs-geoid18', source: 'bbox' });
  });
});

describe('geoidRegistry — derivado do catálogo, manifesto opcional', () => {
  it('listAvailable espelha os ids viáveis do catálogo, sem duplicar dados', () => {
    expect(listAvailable().map((model) => model.id)).toEqual(GEOID_CATALOG.map((entry) => entry.id));
  });

  it('listAvailable marca downloaded só para modelos com manifesto', () => {
    const availability = listAvailable();
    const downloaded = availability.filter((model) => model.downloaded).map((model) => model.id);
    expect(downloaded).toEqual(['ibge-hgeohnor2025', 'egm2008']);
    expect(availability.find((model) => model.id === 'ngs-geoid18')?.downloaded).toBe(false);
    expect(availability.find((model) => model.id === 'ngs-napgd2022')?.downloaded).toBe(false);
  });

  it('modelMeta lê bytes/licença do manifesto quando existe', () => {
    expect(modelMeta('ibge-hgeohnor2025')).toMatchObject({
      status: 'shipped',
      downloaded: true,
      bytes: 1_349_240,
      licenseId: 'CUSTOM',
      version: '2025-v1',
    });
    expect(modelMeta('egm2008')).toMatchObject({
      status: 'shipped',
      downloaded: true,
      bytes: 4_672_096,
      licenseId: 'NGA-EGM2008',
    });
  });

  it('modelMeta usa licença do catálogo quando não há manifesto', () => {
    expect(modelMeta('ngs-geoid18')).toMatchObject({
      status: 'candidate',
      downloaded: false,
      licenseId: 'US-GOV-PUBLIC',
    });
    expect(modelMeta('ngs-geoid18')).not.toHaveProperty('bytes');
  });

  it('modelMeta cobre rejeitados e devolve undefined para id desconhecido', () => {
    expect(modelMeta('gsi-japan-geoid')).toMatchObject({ status: 'rejected', downloaded: false });
    expect(modelMeta('modelo-inexistente')).toBeUndefined();
  });
});
