import { describe, expect, it } from 'vitest';
import {
  ALL_GEOID_ENTRIES,
  CANDIDATES,
  REJECTED,
  SHIPPED_MODELS,
  WATCHLIST,
  findCatalogViolations,
  type AnyGeoidEntry,
  type GeoidCatalogEntry,
  type LicenseState,
} from '../geoidCatalog';

/**
 * Invariantes do catálogo de geoides (S1). O teste roda também como gate:
 * `findCatalogViolations` é a mesma função usada por `check:geoid`, então um
 * catálogo quebrado falha nos dois caminhos.
 */

function entryById(id: string): AnyGeoidEntry {
  const entry = ALL_GEOID_ENTRIES.find((candidate) => candidate.id === id);
  if (!entry) throw new Error(`entrada ausente no catálogo: ${id}`);
  return entry;
}

function asViable(entry: AnyGeoidEntry): GeoidCatalogEntry {
  if (entry.status === 'rejected') throw new Error(`${entry.id} é rejected, sem campos de modelo viável`);
  return entry;
}

function codesFor(entries: readonly AnyGeoidEntry[]): string[] {
  return findCatalogViolations(entries).map((violation) => violation.code);
}

function viablesById(id: string): GeoidCatalogEntry {
  return asViable(entryById(id));
}

function isVerifiedLicense(state: LicenseState): boolean {
  return state === 'verified';
}

const viableEntries = ALL_GEOID_ENTRIES.filter((entry) => entry.status !== 'rejected');

describe('catálogo de geoides — integridade geral', () => {
  it('não tem nenhuma violação de invariante', () => {
    expect(findCatalogViolations(ALL_GEOID_ENTRIES)).toEqual([]);
  });

  it('separa os estágios esperados', () => {
    expect(SHIPPED_MODELS.map((entry) => entry.id)).toEqual(['ibge-hgeohnor2025', 'egm2008']);
    expect(CANDIDATES).toHaveLength(4);
    expect(WATCHLIST.map((entry) => entry.id)).toEqual(['ngs-napgd2022']);
    expect(REJECTED).toHaveLength(7);
  });

  it('não repete id', () => {
    const ids = ALL_GEOID_ENTRIES.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('catálogo de geoides — licença', () => {
  it('toda license.url usa https://', () => {
    for (const entry of viableEntries) {
      expect(entry.license.url.startsWith('https://'), `${entry.id}: ${entry.license.url}`).toBe(true);
    }
  });

  it('rejeitados citam motivo e fonte https://', () => {
    for (const entry of REJECTED) {
      expect(entry.rejectedReason.trim(), `${entry.id} sem motivo`).not.toBe('');
      expect(entry.rejectedSourceUrl.startsWith('https://'), `${entry.id}: ${entry.rejectedSourceUrl}`).toBe(true);
    }
  });

  it('AUSGeoid2020 é o único candidato com redistribuição verificada', () => {
    const verified = CANDIDATES.filter((entry) => entry.license.redistribution === 'verified');
    expect(verified.map((entry) => entry.id)).toEqual(['ga-ausgeoid2020']);
    const ga = viablesById('ga-ausgeoid2020');
    expect(ga.license.id).toBe('CC-BY-4.0');
    expect(ga.license.text).toContain('Creative Commons Attribution 4.0 International Licence');
    expect(ga.license.attribution).toContain('Geoscience Australia');
  });
});

describe('catálogo de geoides — grandeza e altura', () => {
  it('todo modelo viável declara quantity e heightType', () => {
    for (const entry of viableEntries) {
      expect(entry.quantity, `${entry.id} sem quantity`).toBeTruthy();
      expect(entry.heightType, `${entry.id} sem heightType`).toBeTruthy();
      expect(['ζ', 'N', 'S']).toContain(entry.quantity);
      expect(['normal', 'orthometric']).toContain(entry.heightType);
    }
  });

  it('hgeoHNOR2025 entrega altura normal (ζ); os geoides estrangeiros, ortométrica (N ou ζ)', () => {
    const ibge = viablesById('ibge-hgeohnor2025');
    expect(ibge.quantity).toBe('ζ');
    expect(ibge.heightType).toBe('normal');

    for (const entry of viableEntries.filter((candidate) => candidate.id !== 'ibge-hgeohnor2025')) {
      expect(entry.heightType).toBe('orthometric');
    }
  });
});

describe('catálogo de geoides — regra shipped ⇒ licença verificada', () => {
  it('aceita shipped + unverified somente com actionRequired (exceção IBGE)', () => {
    const ibge = viablesById('ibge-hgeohnor2025');

    expect(ibge.status).toBe('shipped');
    expect(ibge.license.redistribution).toBe('unverified');
    expect(ibge.actionRequired).toMatch(/IBGE/);
    expect(ibge.license.note).toMatch(/não equivale a licença de redistribuição de obra derivada/);

    // A exceção é aceita porque a pendência está declarada.
    expect(findCatalogViolations([ibge])).toEqual([]);
  });

  it('falha se actionRequired for removido da exceção IBGE', () => {
    const ibge = viablesById('ibge-hgeohnor2025');
    const withoutAction: GeoidCatalogEntry = { ...ibge, actionRequired: undefined };

    expect(codesFor([withoutAction])).toContain('shipped-unverified-without-action');
  });

  it('não aceita shipped + unverified sem actionRequired em nenhum modelo', () => {
    for (const entry of SHIPPED_MODELS) {
      if (isVerifiedLicense(entry.license.redistribution)) continue;
      expect(entry.actionRequired?.trim(), `${entry.id} shipped sem ação declarada`).toBeTruthy();
    }
  });
});

describe('catálogo de geoides — mutações detectadas', () => {
  it('detecta license.url sem https://', () => {
    const ga = viablesById('ga-ausgeoid2020');
    const insecure: GeoidCatalogEntry = { ...ga, license: { ...ga.license, url: 'http://www.ga.gov.au/copyright' } };

    expect(codesFor([insecure])).toContain('license-url-not-https');
  });

  it('detecta id duplicado', () => {
    const ibge = viablesById('ibge-hgeohnor2025');
    expect(codesFor([ibge, ibge])).toContain('duplicate-id');
  });

  it('detecta rejeitado sem motivo', () => {
    const rejected = REJECTED.find((entry) => entry.id === 'egm2020');
    if (!rejected) throw new Error('egm2020 ausente');

    expect(codesFor([{ ...rejected, rejectedReason: '' }])).toContain('rejected-missing-reason');
  });

  it('detecta quantity e heightType ausentes', () => {
    const ibge = viablesById('ibge-hgeohnor2025');
    const broken = { ...ibge, quantity: undefined, heightType: undefined } as unknown as GeoidCatalogEntry;

    expect(codesFor([broken])).toEqual(expect.arrayContaining(['missing-quantity', 'missing-height-type']));
  });
});

describe('catálogo de geoides — ids curtos do GEO1', () => {
  it('todo modelo viável declara binaryId único, ASCII e ≤ 15 bytes', () => {
    const ids = viableEntries.map((entry) => entry.binaryId);
    expect(new Set(ids).size).toBe(ids.length);

    for (const entry of viableEntries) {
      expect(entry.binaryId, `${entry.id} sem binaryId`).toMatch(/^[\x20-\x7e]{1,15}$/);
      expect(Buffer.byteLength(entry.binaryId, 'utf8'), `${entry.id}: ${entry.binaryId}`).toBeLessThanOrEqual(15);
    }
  });

  it('segue a convenção de ids documentada em docs/GEO1.md', () => {
    expect(viablesById('ibge-hgeohnor2025').binaryId).toBe('hgeohnor2025');
    expect(viablesById('ngs-geoid18').binaryId).toBe('geoid18');
    expect(viablesById('ga-ausgeoid2020').binaryId).toBe('ausgeoid2020');
    expect(viablesById('nrcan-cgg2013a').binaryId).toBe('cgg2013a');
    expect(viablesById('linz-nzgeoid2016').binaryId).toBe('nzgeoid2016');
  });

  it('detecta binaryId com mais de 15 bytes e binaryId duplicado', () => {
    const ibge = viablesById('ibge-hgeohnor2025');
    const tooLong: GeoidCatalogEntry = { ...ibge, binaryId: 'x'.repeat(16) };
    expect(codesFor([tooLong])).toContain('binary-id-invalid');

    const other: GeoidCatalogEntry = {
      ...viablesById('egm2008'),
      id: 'egm2008-alias',
      binaryId: ibge.binaryId,
    };
    expect(codesFor([ibge, other])).toContain('duplicate-binary-id');
  });
});
