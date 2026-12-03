import { describe, it, expect } from 'vitest';
import { buildCsv } from '../export';
import type { HgeoResult } from '../api';

function result(overrides: Partial<HgeoResult> = {}): HgeoResult {
  return {
    lat: '-23.5505',
    long: '-46.6333',
    fator_conversao: -3.16,
    incerteza: 0.1,
    modelo: 'hgeoHNOR2025_IMBITUBA',
    ...overrides,
  };
}

describe('buildCsv — colunas append-only de proveniência', () => {
  it('com h: header exato e as 5 colunas históricas como prefixo', () => {
    const csv = buildCsv([
      result({ h: 760, H: 763.16 }),
      result({
        lat: '0.0349',
        long: '-51.0694',
        fator_conversao: -3.078,
        h: 100,
        H: 103.078,
        modelo: 'hgeoHNOR2025_SANTANA',
      }),
    ]);
    const lines = csv.split('\n');

    expect(lines[0]).toBe('lat,lon,h,N,H,modelo,datum_vertical,geoid_fonte,grade_versao,geoid_fallback');
    expect(lines[0].startsWith('lat,lon,h,N,H')).toBe(true);
    expect(lines[1]).toBe('-23.5505,-46.6333,760,-3.16,763.16,hgeoHNOR2025_IMBITUBA,DVB-I,,,');
    expect(lines[2]).toBe('0.0349,-51.0694,100,-3.078,103.078,hgeoHNOR2025_SANTANA,DVB-S,,,');
  });

  it('com h parcial: ponto sem h mantém célula vazia sem mudar a ordem', () => {
    const csv = buildCsv([result({ h: 760, H: 763.16 }), result({ lat: '0.0349', long: '-51.0694' })]);
    const lines = csv.split('\n');

    expect(lines[0]).toBe('lat,lon,h,N,H,modelo,datum_vertical,geoid_fonte,grade_versao,geoid_fallback');
    expect(lines[2]).toBe('0.0349,-51.0694,,-3.16,,hgeoHNOR2025_IMBITUBA,DVB-I,,,');
  });

  it('sem h: header exato com modelo e datum_vertical no fim', () => {
    const csv = buildCsv([result()]);
    const lines = csv.split('\n');

    expect(lines[0]).toBe('lat,lon,fator_conversao,modelo,datum_vertical,geoid_fonte,grade_versao,geoid_fallback');
    expect(lines[0].startsWith('lat,lon,fator_conversao')).toBe(true);
    expect(lines[1]).toBe('-23.5505,-46.6333,-3.16,hgeoHNOR2025_IMBITUBA,DVB-I,,,');
  });

  it('datum_vertical vazio quando o modelo não define (desconhecido / fora_grid)', () => {
    const csv = buildCsv([
      result({ modelo: 'modelo_desconhecido' }),
      result({ lat: '0.0349', long: '-51.0694', fator_conversao: 'fora_grid', modelo: 'fora_grid' }),
    ]);
    const lines = csv.split('\n');

    expect(lines[1]).toBe('-23.5505,-46.6333,-3.16,modelo_desconhecido,,,,');
    expect(lines[2]).toBe('0.0349,-51.0694,fora_grid,fora_grid,,,,');
  });

  it('legado hgeoHNOR_IMBITUBA mantém o DVB-I derivado do próprio modelo', () => {
    const csv = buildCsv([result({ modelo: 'hgeoHNOR_IMBITUBA' })]);
    const lines = csv.split('\n');

    expect(lines[1]).toBe('-23.5505,-46.6333,-3.16,hgeoHNOR_IMBITUBA,DVB-I,,,');
  });

  it('grava geoid_fonte e grade_versao nas colunas novas do fim', () => {
    const csv = buildCsv([
      result({ geoid_fonte: 'grade-local', grade_versao: '2025-v1' }),
      result({ lat: '0.0349', long: '-51.0694', geoid_fonte: 'api', grade_versao: '2025' }),
    ]);
    const lines = csv.split('\n');

    expect(lines[1]).toBe('-23.5505,-46.6333,-3.16,hgeoHNOR2025_IMBITUBA,DVB-I,grade-local,2025-v1,');
    expect(lines[2]).toBe('0.0349,-51.0694,-3.16,hgeoHNOR2025_IMBITUBA,DVB-I,api,2025,');
  });

  it('grava geoid_fallback=true somente no ponto que caiu para a grade local', () => {
    const csv = buildCsv([
      result({ geoid_fonte: 'grade-local', grade_versao: '2025-v1', geoid_fallback: true }),
      result({ lat: '0.0349', long: '-51.0694', geoid_fonte: 'api', grade_versao: '2025' }),
    ]);
    const lines = csv.split('\n');

    expect(lines[1]).toBe('-23.5505,-46.6333,-3.16,hgeoHNOR2025_IMBITUBA,DVB-I,grade-local,2025-v1,true');
    expect(lines[2]).toBe('0.0349,-51.0694,-3.16,hgeoHNOR2025_IMBITUBA,DVB-I,api,2025,');
  });

  it('é puro: não altera os resultados recebidos', () => {
    const points = [result({ h: 760, H: 763.16 })];
    const snapshot: unknown = JSON.parse(JSON.stringify(points));
    buildCsv(points);
    expect(points).toEqual(snapshot);
  });
});
