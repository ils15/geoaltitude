import { describe, it, expect } from 'vitest';
import { coverageHint, gmsToDec, isValidCoordinate } from '../validation';
import { HGEO2025_FERNANDO_NORONHA, HGEO2025_SAO_PAULO } from './fixtures/hgeo2025';

describe('isValidCoordinate — bbox apenas (não é cobertura do modelo)', () => {
  it('aceita pontos no bbox, incluindo ilhas oceânicas', () => {
    expect(isValidCoordinate(HGEO2025_SAO_PAULO.lat, HGEO2025_SAO_PAULO.lon)).toBe(true);
    expect(isValidCoordinate(HGEO2025_FERNANDO_NORONHA.lat, HGEO2025_FERNANDO_NORONHA.lon)).toBe(true);
  });

  it('rejeita coordenadas fora do bbox', () => {
    expect(isValidCoordinate(51.5, -0.12)).toBe(false); // Londres
    expect(isValidCoordinate(-34.1, -46.6)).toBe(false); // abaixo do limite sul
  });
});

describe('coverageHint — justifica sem prometer cobertura', () => {
  it('coordenada no bbox mas fora da grade (Noronha)', () => {
    const hint = coverageHint(HGEO2025_FERNANDO_NORONHA.lat, HGEO2025_FERNANDO_NORONHA.lon);
    expect(hint).toContain('fora da grade do modelo hgeoHNOR');
    expect(hint).toContain('bbox');
    expect(hint).toContain('não garante cobertura');
  });

  it('coordenada fora do bbox é distinguida da falta de cobertura', () => {
    const hint = coverageHint(51.5, -0.12);
    expect(hint).toContain('fora do bbox do Brasil');
    expect(hint).not.toContain('fora da grade do modelo');
  });

  it('nunca afirma "coberto pelo Brasil"', () => {
    for (const [lat, lon] of [
      [HGEO2025_SAO_PAULO.lat, HGEO2025_SAO_PAULO.lon],
      [HGEO2025_FERNANDO_NORONHA.lat, HGEO2025_FERNANDO_NORONHA.lon],
      [51.5, -0.12],
    ] as const) {
      expect(coverageHint(lat, lon)).not.toMatch(/coberto pelo Brasil|cobertura do Brasil/i);
    }
  });
});

describe('gmsToDec — regressão', () => {
  it('converte graus/minutos/segundos com sinal', () => {
    expect(gmsToDec(-23, 33, 1.8)).toBeCloseTo(-23.5505, 3);
    expect(gmsToDec(-46, 38, 0)).toBeCloseTo(-46.6333, 3);
  });
});
