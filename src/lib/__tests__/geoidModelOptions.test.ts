import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GEOID_MODEL_ID,
  GEOID_MODEL_OPTIONS,
  canLookupGeoidSelection,
  fetchModelForGeoidOption,
  geoidBBoxHint,
  geoidModelCoverage,
  geoidModelOption,
  isGeoidSelectionUsable,
  resolveGeoidSelection,
} from '../geoidModelOptions';

/**
 * S10 — contrato de apresentação: o catálogo vira opções agrupadas sem
 * promover candidato a oficial e sem transformar ausência de artefato em
 * cobertura.
 */
describe('geoidModelOptions', () => {
  it('agrupa oficial, experimentais, globais e indisponíveis sem duplicar ids', () => {
    const ids = GEOID_MODEL_OPTIONS.map((option) => option.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(GEOID_MODEL_OPTIONS.filter((option) => option.group === 'official').map((option) => option.id)).toEqual([
      'ibge-hgeohnor2025',
    ]);
    expect(GEOID_MODEL_OPTIONS.filter((option) => option.group === 'experimental').map((option) => option.id)).toEqual([
      'ngs-geoid18',
      'linz-nzgeoid2016',
    ]);
    expect(GEOID_MODEL_OPTIONS.filter((option) => option.group === 'unavailable').map((option) => option.id)).toEqual([
      'au-ausgeoid2020',
      'nrcan-cgg2013a',
      'ngs-napgd2022',
    ]);
  });

  it('reserva "oficial" ao IBGE e marca candidato como experimental', () => {
    expect(geoidModelOption(DEFAULT_GEOID_MODEL_ID)?.state).toBe('official');
    expect(geoidModelOption('ngs-geoid18')?.state).toBe('experimental');
    expect(geoidModelOption('linz-nzgeoid2016')?.state).toBe('experimental');
    expect(geoidModelOption('egm2008')?.state).toBeUndefined();
    expect(geoidModelOption('au-ausgeoid2020')?.state).toBe('unavailable');
    expect(geoidModelOption('au-ausgeoid2020')?.heightLabel).toBe('altitude AHD (datum local)');
  });

  it('mostra altura resultante, resolução, tamanho e licença do candidato dos EUA', () => {
    const geoid18 = geoidModelOption('ngs-geoid18');
    expect(geoid18?.heightLabel).toBe('ortométrica NAVD88');
    expect(geoid18?.resolution).toContain('2′');
    expect(geoid18?.sizeLabel).toBe('4,4 MB');
    expect(geoid18?.license.id).toBe('US-GOV-PUBLIC');
    expect(geoid18?.downloaded).toBe(false);
  });

  it('São Paulo é cobertura IBGE; Nova York não é', () => {
    expect(geoidModelCoverage('ibge-hgeohnor2025', -23.5505, -46.6333)).toBe('in');
    expect(geoidModelCoverage('ibge-hgeohnor2025', 40.7128, -74.006)).toBe('out');
    expect(geoidModelCoverage('egm2008', 40.7128, -74.006)).toBe('in');
    expect(geoidBBoxHint(40.7128, -74.006)).toBe('ngs-geoid18');
    expect(geoidBBoxHint(-23.5505, -46.6333)).toBe('ibge-hgeohnor2025');
  });

  it('SP usa o IBGE baixado; NY com IBGE preferido pede outro modelo', () => {
    const sp = resolveGeoidSelection(-23.5505, -46.6333, DEFAULT_GEOID_MODEL_ID);
    expect(sp?.reason).toBe('in-coverage');
    expect(sp?.modelId).toBe(DEFAULT_GEOID_MODEL_ID);
    expect(isGeoidSelectionUsable(sp)).toBe(true);

    const ny = resolveGeoidSelection(40.7128, -74.006, DEFAULT_GEOID_MODEL_ID);
    expect(ny?.reason).toBe('suggest-other-model');
    expect(ny?.modelId).toBeUndefined();
    expect(isGeoidSelectionUsable(ny)).toBe(false);
  });

  it('candidato dos EUA explícito em NY vira suggest-download, nunca número', () => {
    const selection = resolveGeoidSelection(40.7128, -74.006, 'ngs-geoid18');
    expect(selection?.reason).toBe('suggest-download');
    expect(selection?.modelId).toBe('ngs-geoid18');
    expect(selection?.alternatives?.some((alternative) => alternative.modelId === 'ngs-geoid18')).toBe(true);
    expect(isGeoidSelectionUsable(selection)).toBe(false);
  });

  it('mapeia opções para o modelo de consulta suportado', () => {
    expect(fetchModelForGeoidOption('ibge-hgeohnor2025')).toBe('HGEOHNOR');
    expect(fetchModelForGeoidOption('egm2008')).toBe('EGM2008');
    expect(fetchModelForGeoidOption('egm96')).toBe('EGM96');
    expect(fetchModelForGeoidOption('ngs-geoid18')).toBeNull();
    expect(fetchModelForGeoidOption('au-ausgeoid2020')).toBeNull();
  });

  it('só libera a consulta quando o modelo do desfecho é o modelo escolhido', () => {
    const sp = resolveGeoidSelection(-23.5505, -46.6333, DEFAULT_GEOID_MODEL_ID);
    expect(sp?.reason).toBe('in-coverage');
    expect(canLookupGeoidSelection(sp, DEFAULT_GEOID_MODEL_ID)).toBe(true);

    // Europa: o IBGE escolhido não cobre; o desfecho é o EGM2008. Clicar
    // "Buscar N" consultaria o HGEOHNOR e falharia — então o botão fica
    // desabilitado até a troca explícita para o EGM2008.
    const europaComIbge = resolveGeoidSelection(48.8566, 2.3522, DEFAULT_GEOID_MODEL_ID);
    expect(europaComIbge?.reason).toBe('global-fallback');
    expect(europaComIbge?.modelId).toBe('egm2008');
    expect(isGeoidSelectionUsable(europaComIbge)).toBe(true);
    expect(canLookupGeoidSelection(europaComIbge, DEFAULT_GEOID_MODEL_ID)).toBe(false);

    const europaComEgm2008 = resolveGeoidSelection(48.8566, 2.3522, 'egm2008');
    expect(europaComEgm2008?.reason).toBe('global-fallback');
    expect(europaComEgm2008?.modelId).toBe('egm2008');
    expect(canLookupGeoidSelection(europaComEgm2008, 'egm2008')).toBe(true);

    // Candidato/indisponível não tem caminho de cálculo.
    const candidato = resolveGeoidSelection(-23.5505, -46.6333, 'ngs-geoid18');
    expect(canLookupGeoidSelection(candidato, 'ngs-geoid18')).toBe(false);
    expect(canLookupGeoidSelection(null, DEFAULT_GEOID_MODEL_ID)).toBe(false);
  });
});
