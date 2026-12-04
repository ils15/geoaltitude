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

  it('AUSGeoid2020, GEOID18 e NZGeoid2016 são os candidatos com redistribuição verificada', () => {
    const verified = CANDIDATES.filter((entry) => entry.license.redistribution === 'verified');
    expect(verified.map((entry) => entry.id)).toEqual(['au-ausgeoid2020', 'ngs-geoid18', 'linz-nzgeoid2016']);
    const au = viablesById('au-ausgeoid2020');
    expect(au.license.id).toBe('CC-BY-4.0');
    expect(au.license.url).toBe('https://www.ga.gov.au/copyright');
    expect(au.license.text).toBe(
      'All material on this website is licensed under the Creative Commons Attribution 4.0 International Licence'
    );
    expect(au.license.attribution).toBe('© Commonwealth of Australia (Geoscience Australia) 2026');
    expect(au.bytes).toBe(2053413);
    expect(au.modelDate).toBe('2018-02-01');
    expect(au.resolutionNative).toBe('1′ (3180×4860)');
    expect(au.resolutionShipped).toBe('4′ (1215×795, média 4×4)');
    expect(au.verification).toBe('fidelity-only');
    expect(au.parityOracle).toContain('G2 não executado');

    const us = viablesById('ngs-geoid18');
    expect(us.license.id).toBe('US-GOV-PUBLIC');
    expect(us.license.url).toBe('https://oceanservice.noaa.gov/disclaimer.html');
    expect(us.license.text).toContain('considered public information and may be distributed or copied');
    expect(us.status).toBe('candidate');
    expect(us.quantity).toBe('N');
    expect(us.heightType).toBe('orthometric');
    expect(us.bytes).toBe(4559253);
    expect(us.resolutionNative).toBe('1′ (g2018u0.bin, 2041×4201, IKIND=1)');
    expect(us.resolutionShipped).toContain('2′');
    expect(us.datum).toBe('NAD83(2011)/NAVD88');
    // Sem oráculo independente o candidato não pode alegar paridade.
    expect(us.parityOracle).toContain('G2 não executado');

    const nz = viablesById('linz-nzgeoid2016');
    expect(nz.license.id).toBe('CC-BY-4.0');
    expect(nz.license.attribution).toContain('Toitū Te Whenua');
    expect(nz.license.text).toContain('even commercially');
    expect(nz.bytes).toBe(1894598);
    expect(nz.resolutionNative).toContain('1′');
    expect(nz.resolutionShipped).toContain('2′');
    expect(nz.datum).toBe('NZVD2016');
    expect(nz.verification).toBe('fidelity-only');
    expect(nz.parityOracle).toContain('G2 não executado');
    // O candidato NZ é embarcado como ζ (altura normal), não ortométrica.
    expect(nz.quantity).toBe('ζ');
    expect(nz.heightType).toBe('normal');
  });
});

describe('catálogo de geoides — grandeza e altura', () => {
  it('todo modelo viável declara quantity e heightType', () => {
    for (const entry of viableEntries) {
      expect(entry.quantity, `${entry.id} sem quantity`).toBeTruthy();
      expect(entry.heightType, `${entry.id} sem heightType`).toBeTruthy();
      expect(['ζ', 'N', 'S']).toContain(entry.quantity);
      expect(['normal', 'orthometric', 'local-datum']).toContain(entry.heightType);
    }
  });

  it('hgeoHNOR2025 e NZGeoid2016 entregam altura normal (ζ); AUSGeoid2020 separa para datum local', () => {
    const ibge = viablesById('ibge-hgeohnor2025');
    expect(ibge.quantity).toBe('ζ');
    expect(ibge.heightType).toBe('normal');

    const nz = viablesById('linz-nzgeoid2016');
    expect(nz.quantity).toBe('ζ');
    expect(nz.heightType).toBe('normal');

    const au = viablesById('au-ausgeoid2020');
    expect(au.quantity).toBe('S');
    expect(au.heightType).toBe('local-datum');
    expect(au.datum).toContain('AHD');

    for (const entry of viableEntries.filter(
      (candidate) =>
        candidate.id !== 'ibge-hgeohnor2025' &&
        candidate.id !== 'linz-nzgeoid2016' &&
        candidate.id !== 'au-ausgeoid2020'
    )) {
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
    const au = viablesById('au-ausgeoid2020');
    const insecure: GeoidCatalogEntry = { ...au, license: { ...au.license, url: 'http://www.ga.gov.au/copyright' } };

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

  it('detecta `bytes` declarado inválido', () => {
    const us = viablesById('ngs-geoid18');
    const zero: GeoidCatalogEntry = { ...us, bytes: 0 };
    const fractional: GeoidCatalogEntry = { ...us, bytes: 4559253.5 };

    expect(codesFor([zero])).toContain('bytes-invalid');
    expect(codesFor([fractional])).toContain('bytes-invalid');
    expect(codesFor([us])).toEqual([]);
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
    expect(viablesById('au-ausgeoid2020').binaryId).toBe('ausgeoid2020');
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
