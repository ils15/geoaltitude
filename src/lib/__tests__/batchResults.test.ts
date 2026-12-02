import { describe, it, expect } from 'vitest';
import { applyBatchResponse } from '../batchResults';
import type { HgeoResult } from '../api';

const STAMP = '2026-12-02T12:00:00.000Z';

const inGrid = (lat: number, lon: number, over: Partial<HgeoResult> = {}): HgeoResult => ({
  lat: String(lat),
  long: String(lon),
  fator_conversao: '-3.078',
  incerteza: '0.064',
  modelo: 'hgeoHNOR2025_SANTANA',
  ...over,
});

const foraGrid = (lat: string, lon: string): HgeoResult => ({
  lat,
  long: lon,
  fator_conversao: 'fora_grid',
  incerteza: 'fora_grid',
  modelo: 'fora_grid',
});

describe('applyBatchResponse — contadores do lote', () => {
  it('fora da grade conta como cobertura, nunca como falha de rede', () => {
    const chunk = [
      { lat: 0.0349, lon: -51.0694, h: 100 },
      { lat: -23.5505, lon: -46.6333, h: 760 },
      { lat: -3.8547, lon: -32.4233, h: 20 },
    ];
    const outcome = applyBatchResponse(
      chunk,
      [foraGrid('0.0349', '-51.0694'), inGrid(-23.5505, -46.6333), foraGrid('-3.8547', '-32.4233')],
      STAMP
    );

    expect(outcome.foraDaGrade).toBe(2);
    expect(outcome.results).toHaveLength(1);
    expect(outcome.failures).toHaveLength(2);
    // O motivo é cobertura do modelo, não "erro de rede/HTTP".
    expect(outcome.failures.every((f) => /fora da grade do modelo/i.test(f.motivo))).toBe(true);
    expect(outcome.failures.some((f) => /rede\/HTTP/.test(f.motivo))).toBe(false);
  });

  it('h do CSV vira h/H; h estimada do DEM é marcada', () => {
    const chunk = [
      { lat: -23.5505, lon: -46.6333, h: 100 },
      { lat: -22.9068, lon: -43.1729, h: 200, hEstimada: true },
    ];
    const outcome = applyBatchResponse(
      chunk,
      [inGrid(-23.5505, -46.6333), inGrid(-22.9068, -43.1729)],
      STAMP
    );

    expect(outcome.results[0].h).toBe(100);
    expect(outcome.results[0].h_estimada).toBeUndefined();
    expect(outcome.results[0].H).toBeCloseTo(103.078, 6);

    expect(outcome.results[1].h).toBe(200);
    expect(outcome.results[1].h_estimada).toBe('DEM');
    expect(outcome.results[1].H).toBeCloseTo(203.078, 6);
  });

  it('não sobrescreve proveniência nem carimbo já presentes', () => {
    const stamped = inGrid(-23.5505, -46.6333, {
      modelo_versao: '2025',
      datum_vertical: 'DVB-I',
      consultado_em: '2026-01-01T00:00:00.000Z',
    });

    const outcome = applyBatchResponse([{ lat: -23.5505, lon: -46.6333 }], [stamped], STAMP);

    expect(outcome.results[0].datum_vertical).toBe('DVB-I');
    expect(outcome.results[0].consultado_em).toBe('2026-01-01T00:00:00.000Z');
  });

  it('carimba consultado_em quando a resposta não traz', () => {
    const outcome = applyBatchResponse([{ lat: -23.5505, lon: -46.6333 }], [inGrid(-23.5505, -46.6333)], STAMP);
    expect(outcome.results[0].consultado_em).toBe(STAMP);
  });

  it('resposta mais curta que o bloco não inventa resultados nem falhas', () => {
    const chunk = [
      { lat: 1, lon: 2 },
      { lat: 3, lon: 4 },
      { lat: 5, lon: 6 },
    ];
    const outcome = applyBatchResponse(chunk, [inGrid(1, 2)], STAMP);

    expect(outcome.results).toHaveLength(1);
    expect(outcome.foraDaGrade).toBe(0);
    expect(outcome.failures).toHaveLength(0);
  });

  it('fora_grid sem coordenada na resposta usa a coordenada do bloco no CSV e na dica', () => {
    const outcome = applyBatchResponse([{ lat: -3.8547, lon: -32.4233 }], [foraGrid('', '')], STAMP);

    expect(outcome.failures).toHaveLength(1);
    expect(outcome.failures[0].lat).toBe('-3.8547');
    expect(outcome.failures[0].lon).toBe('-32.4233');
    expect(outcome.failures[0].motivo).toMatch(/fora da grade do modelo/i);
  });
});
