import { describe, it, expect } from 'vitest';
import { parseHgeoModel, isModeloAtual, isLegacyReprocessable, HGEO_CURRENT_VERSION } from '../hgeoModel';
import { HGEO2025_FIXTURES, HGEO2025_FORA_GRID_FIXTURES, HGEO2025_NA_GRADE_FIXTURES } from './fixtures/hgeo2025';

describe('parseHgeoModel — contrato do modelo hgeoHNOR (IBGE)', () => {
  it('modelo 2025 com realização Santana → versão, realização e DVB-S', () => {
    const meta = parseHgeoModel('hgeoHNOR2025_SANTANA');
    expect(meta.raw).toBe('hgeoHNOR2025_SANTANA');
    expect(meta.versao).toBe('2025');
    expect(meta.realizacao).toBe('SANTANA');
    expect(meta.datumVertical).toBe('DVB-S');
    expect(meta.foraDaGrade).toBe(false);
    expect(meta.legado).toBe(false);
    expect(isModeloAtual('hgeoHNOR2025_SANTANA')).toBe(true);
  });

  it('modelo 2025 com realização Imbituba → DVB-I', () => {
    const meta = parseHgeoModel('hgeoHNOR2025_IMBITUBA');
    expect(meta.versao).toBe('2025');
    expect(meta.realizacao).toBe('IMBITUBA');
    expect(meta.datumVertical).toBe('DVB-I');
    expect(meta.legado).toBe(false);
    expect(isModeloAtual('hgeoHNOR2025_IMBITUBA')).toBe(true);
  });

  it('é case-insensitive e ignora espaços nas bordas', () => {
    const meta = parseHgeoModel('  hgeohnor2025_santana  ');
    expect(meta.raw).toBe('hgeohnor2025_santana');
    expect(meta.versao).toBe('2025');
    expect(meta.realizacao).toBe('SANTANA');
    expect(meta.datumVertical).toBe('DVB-S');
    expect(meta.foraDaGrade).toBe(false);
  });

  it('fora_grid → foraDaGrade, sem versão/realização/DVB', () => {
    for (const raw of ['fora_grid', 'FORA_GRID', ' Fora_Grid ']) {
      const meta = parseHgeoModel(raw);
      expect(meta.foraDaGrade).toBe(true);
      expect(meta.versao).toBeNull();
      expect(meta.realizacao).toBeNull();
      expect(meta.datumVertical).toBeNull();
      expect(meta.legado).toBe(false);
      expect(isModeloAtual(raw)).toBe(false);
    }
  });

  it('modelo sem ano (hgeoHNOR_IMBITUBA) → legado com versão nula e DVB-I', () => {
    const meta = parseHgeoModel('hgeoHNOR_IMBITUBA');
    expect(meta.versao).toBeNull();
    expect(meta.realizacao).toBe('IMBITUBA');
    expect(meta.datumVertical).toBe('DVB-I');
    expect(meta.legado).toBe(true);
    expect(meta.foraDaGrade).toBe(false);
    expect(isModeloAtual('hgeoHNOR_IMBITUBA')).toBe(false);
  });

  it('MAPGEO2015_OESTE → legado com DVB-I presumido', () => {
    const meta = parseHgeoModel('MAPGEO2015_OESTE');
    expect(meta.versao).toBeNull();
    expect(meta.realizacao).toBeNull();
    expect(meta.datumVertical).toBe('DVB-I');
    expect(meta.legado).toBe(true);
    expect(isModeloAtual('MAPGEO2015_OESTE')).toBe(false);
  });

  it('versão futura (2027) é reconhecida como modelo, mas não como atual', () => {
    const meta = parseHgeoModel('hgeoHNOR2027_IMBITUBA');
    expect(meta.versao).toBe('2027');
    expect(meta.realizacao).toBe('IMBITUBA');
    expect(meta.datumVertical).toBe('DVB-I');
    expect(meta.legado).toBe(false);
    expect(isModeloAtual('hgeoHNOR2027_IMBITUBA')).toBe(false);
  });

  it('nulo/vazio/desconhecido → legado, sem DVB e sem versão', () => {
    for (const raw of [null, undefined, '', '   ', 'egm2008', 'hgeoHNOR2025', 'hgeoHNOR2025_OUTRA']) {
      const meta = parseHgeoModel(raw);
      expect(meta.versao).toBeNull();
      expect(meta.realizacao).toBeNull();
      expect(meta.datumVertical).toBeNull();
      expect(meta.foraDaGrade).toBe(false);
      expect(meta.legado).toBe(true);
      expect(isModeloAtual(raw)).toBe(false);
    }
    expect(parseHgeoModel(null).raw).toBe('');
  });

  it('versão atual da release é 2025', () => {
    expect(HGEO_CURRENT_VERSION).toBe('2025');
  });
});

describe('isLegacyReprocessable — o que o reprocessamento deve reconsultar', () => {
  it('2025 atual não é reconsultado', () => {
    expect(isLegacyReprocessable('hgeoHNOR2025_IMBITUBA')).toBe(false);
    expect(isLegacyReprocessable('hgeoHNOR2025_SANTANA')).toBe(false);
  });

  it('fora_grid é não-legado reprocessável: nem banner, nem reconsulta', () => {
    for (const raw of ['fora_grid', 'FORA_GRID', ' Fora_Grid ']) {
      expect(isLegacyReprocessable(raw)).toBe(false);
    }
  });

  it('importado/histórico sem versão, versão anterior ou futura conta como legado', () => {
    for (const raw of [
      null,
      undefined,
      '',
      'hgeoHNOR_IMBITUBA',
      'hgeoHNOR2020_IMBITUBA',
      'MAPGEO2015_OESTE',
      'hgeoHNOR2027_IMBITUBA',
    ]) {
      expect(isLegacyReprocessable(raw), String(raw)).toBe(true);
    }
  });
});

describe('fixtures hgeo2025 — consistência com o contrato', () => {
  it('contém as 12 capturas de 2026-12-02', () => {
    expect(HGEO2025_FIXTURES).toHaveLength(12);
    expect(HGEO2025_NA_GRADE_FIXTURES).toHaveLength(10);
    expect(HGEO2025_FORA_GRID_FIXTURES).toHaveLength(2);
    for (const fixture of HGEO2025_FIXTURES) {
      expect(fixture.capturedAt).toBe('2026-12-02');
    }
  });

  it('cada captura numérica resolve para hgeoHNOR2025 no DVB coerente com a realização', () => {
    for (const { ponto, response } of HGEO2025_NA_GRADE_FIXTURES) {
      const meta = parseHgeoModel(response.modelo);
      expect(meta.foraDaGrade, ponto).toBe(false);
      expect(meta.versao, ponto).toBe('2025');
      expect(meta.legado, ponto).toBe(false);
      expect(meta.datumVertical, ponto).toBe(meta.realizacao === 'SANTANA' ? 'DVB-S' : 'DVB-I');
      expect(isModeloAtual(response.modelo), ponto).toBe(true);
    }
  });

  it('somente Macapá está em Santana/DVB-S na amostra', () => {
    const santana = HGEO2025_NA_GRADE_FIXTURES.filter(
      (f) => parseHgeoModel(f.response.modelo).realizacao === 'SANTANA'
    );
    expect(santana).toHaveLength(1);
    expect(santana[0].ponto).toContain('Macapá');
    expect(santana[0].response.modelo).toBe('hgeoHNOR2025_SANTANA');
  });

  it('capturas fora da grade apontam para a sentinela fora_grid', () => {
    for (const { ponto, response } of HGEO2025_FORA_GRID_FIXTURES) {
      expect(response.modelo, ponto).toBe('fora_grid');
      expect(parseHgeoModel(response.modelo).foraDaGrade, ponto).toBe(true);
    }
  });
});
