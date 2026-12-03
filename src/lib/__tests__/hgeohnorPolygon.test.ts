import { describe, it, expect } from 'vitest';
import { pointInRing } from '../hgeohnorPolygon';

const SQUARE = [
  { lon: 0, lat: 0 },
  { lon: 10, lat: 0 },
  { lon: 10, lat: 10 },
  { lon: 0, lat: 10 },
];

describe('pointInRing — polígono Santana (borda inclusiva)', () => {
  it('aceita pontos no interior', () => {
    expect(pointInRing(5, 5, SQUARE)).toBe(true);
    expect(pointInRing(0.1, 9.9, SQUARE)).toBe(true);
  });

  it('rejeita pontos fora, inclusive além de cada lado', () => {
    expect(pointInRing(15, 5, SQUARE)).toBe(false);
    expect(pointInRing(-1, 5, SQUARE)).toBe(false);
    expect(pointInRing(5, 15, SQUARE)).toBe(false);
    expect(pointInRing(5, -1, SQUARE)).toBe(false);
  });

  it('trata a borda e os vértices como dentro', () => {
    expect(pointInRing(5, 0, SQUARE)).toBe(true);
    expect(pointInRing(5, 10, SQUARE)).toBe(true);
    expect(pointInRing(0, 5, SQUARE)).toBe(true);
    expect(pointInRing(10, 5, SQUARE)).toBe(true);
    expect(pointInRing(0, 0, SQUARE)).toBe(true);
    expect(pointInRing(10, 10, SQUARE)).toBe(true);
  });

  it('aceita a tolerância de 1e-9 na borda', () => {
    expect(pointInRing(5, 0 + 1e-10, SQUARE)).toBe(true);
    expect(pointInRing(5, 0 - 1e-10, SQUARE)).toBe(true);
    expect(pointInRing(5, 10 - 1e-10, SQUARE)).toBe(true);
    expect(pointInRing(5, 0 - 1e-8, SQUARE)).toBe(false);
  });

  it('aceita anel em tuplas [lon, lat]', () => {
    const tupleRing: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    expect(pointInRing(5, 5, tupleRing)).toBe(true);
    expect(pointInRing(5, 10, tupleRing)).toBe(true);
    expect(pointInRing(15, 5, tupleRing)).toBe(false);
  });

  it('funciona com anel não explicitamente fechado', () => {
    // SQUARE não repete o primeiro vértice; o fechamento é implícito.
    expect(pointInRing(5, 5, SQUARE)).toBe(true);
    expect(pointInRing(5, 5, [...SQUARE, SQUARE[0]])).toBe(true);
  });

  it('anel degenerado (2 pontos) nunca contém ponto', () => {
    const segment = [
      { lon: 0, lat: 0 },
      { lon: 10, lat: 10 },
    ];
    expect(pointInRing(5, 5, segment)).toBe(false);
    expect(pointInRing(0, 0, segment)).toBe(false);
    expect(pointInRing(0, 0, [])).toBe(false);
    expect(pointInRing(0, 0, [{ lon: 0, lat: 0 }])).toBe(false);
  });

  it('rejeita coordenadas não finitas', () => {
    expect(pointInRing(Number.NaN, 5, SQUARE)).toBe(false);
    expect(pointInRing(5, Number.POSITIVE_INFINITY, SQUARE)).toBe(false);
  });
});
