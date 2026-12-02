import { describe, it, expect } from 'vitest';
import { buildPontosUrl, chunkPoints, isForaGrid, summarizeHgeoResult } from '../api';
import type { LatLonInput } from '../api';
import { coverageHint, isValidCoordinate } from '../validation';
import { HGEO2025_FERNANDO_NORONHA, HGEO2025_SAO_PAULO } from './fixtures/hgeo2025';

/** 250 coordenadas realistas (6 casas decimais), como num CSV de campo. */
const points250: LatLonInput[] = Array.from({ length: 250 }, (_, i) => ({
  lat: Number((-33.7 + (i % 40) * 0.01).toFixed(6)),
  lon: Number((-73.9 + (i % 40) * 0.01).toFixed(6)),
}));

describe('lote /pontos: chunks de 100 e limite de URL', () => {
  it('250 pontos são divididos em 100/100/50 preservando a ordem', () => {
    const chunks = chunkPoints(points250, 100);
    expect(chunks.map((c) => c.length)).toEqual([100, 100, 50]);
    expect(chunks.flat()).toEqual(points250);
  });

  it('a URL de cada chunk fica abaixo de 6000 caracteres', () => {
    for (const chunk of chunkPoints(points250, 100)) {
      expect(buildPontosUrl(chunk).length).toBeLessThan(6000);
    }
  });

  it('o lote de 200 pontos antigo estouraria o limite (justifica 100)', () => {
    // Documenta por que BATCH_SIZE caiu de 200 para 100.
    expect(buildPontosUrl(points250.slice(0, 200)).length).toBeGreaterThan(6000);
  });

  it('chunkPoints rejeita tamanho inválido', () => {
    expect(() => chunkPoints(points250, 0)).toThrow(/size/);
  });
});

describe('fora_grid é cobertura, não erro de rede', () => {
  it('Fernando de Noronha está no bbox do app e mesmo assim é fora_grid', () => {
    const { lat, lon, response } = HGEO2025_FERNANDO_NORONHA;

    expect(isValidCoordinate(lat, lon)).toBe(true); // passaria na validação de bbox
    expect(isForaGrid(response)).toBe(true); // mas não tem cobertura no modelo
    expect(summarizeHgeoResult(response).N).toBeNull();
  });

  it('ponto na grade não é classificado como fora da grade', () => {
    expect(isForaGrid(HGEO2025_SAO_PAULO.response)).toBe(false);
  });

  it('a mensagem de cobertura não promete cobertura do Brasil', () => {
    const { lat, lon } = HGEO2025_FERNANDO_NORONHA;
    const hint = coverageHint(lat, lon);

    expect(hint).toMatch(/fora da grade do modelo/i);
    expect(hint).toMatch(/bbox/i);
    expect(hint).toMatch(/não garante cobertura/i);
    expect(hint).not.toMatch(/coberto pelo Brasil|cobertura do Brasil/i);
  });
});
