import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseHgeohnorGrid } from '../hgeohnor2025Grid';
import { getUndulationsLocal } from '../localBatch';
import { applyBatchResponse } from '../batchResults';

const BIN_PATH = 'public/geoid/hgeohnor2025-v1.bin';
const grid = parseHgeohnorGrid(readFileSync(BIN_PATH).buffer);

const MACAPA = { lat: 0.0349, lon: -51.0694 };
const SAO_PAULO = { lat: -23.5505, lon: -46.6333 };
const NORONHA = { lat: -3.8576, lon: -32.4297 };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('getUndulationsLocal — lote no formato da API', () => {
  it('2 pontos cobertos + 1 fora: ordem, ζ/σ, proveniência e sentinela fora_grid', async () => {
    const fetchMock = vi.fn(() => Promise.reject(new Error('fetch não deveria ser chamado')));
    vi.stubGlobal('fetch', fetchMock);

    const batch = await getUndulationsLocal([MACAPA, SAO_PAULO, NORONHA], { grid });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(batch).toHaveLength(3);

    expect(batch[0]).toMatchObject({
      lat: '0.0349',
      long: '-51.0694',
      modelo: 'hgeoHNOR2025_SANTANA',
      geoid_fonte: 'grade-local',
      grade_versao: '2025-v1',
    });
    expect(Number(batch[0].fator_conversao)).toBeCloseTo(-23.021, 2);
    expect(Number(batch[0].incerteza)).toBeCloseTo(0.035, 2);

    expect(batch[1]).toMatchObject({
      lat: '-23.5505',
      long: '-46.6333',
      modelo: 'hgeoHNOR2025_IMBITUBA',
      geoid_fonte: 'grade-local',
      grade_versao: '2025-v1',
    });
    expect(Number(batch[1].fator_conversao)).toBeCloseTo(-3.079, 2);

    expect(batch[2]).toEqual({
      lat: '-3.8576',
      long: '-32.4297',
      fator_conversao: 'fora_grid',
      incerteza: 'fora_grid',
      modelo: 'fora_grid',
    });
  });

  it('applyBatchResponse contabiliza 1 fora da grade e 0 falhas de rede', async () => {
    const pontos = [MACAPA, SAO_PAULO, NORONHA];
    const batch = await getUndulationsLocal(pontos, { grid });
    const outcome = applyBatchResponse(
      pontos.map((p) => ({ ...p, h: 100 })),
      batch,
      '2026-12-03T12:00:00.000Z'
    );

    expect(outcome.results).toHaveLength(2);
    expect(outcome.foraDaGrade).toBe(1);
    // `failures` aqui é a lista de pontos não processados; o único item é
    // cobertura (nunca uma "falha" de rede).
    expect(outcome.failures).toHaveLength(1);
    expect(outcome.failures[0].motivo).toMatch(/fora da grade do modelo/i);
    expect(outcome.failures[0].motivo).not.toMatch(/rede\/HTTP/i);

    expect(outcome.results[0].geoid_fonte).toBe('grade-local');
    expect(outcome.results[0].grade_versao).toBe('2025-v1');
    expect(outcome.results[0].H).toBeCloseTo(123.021, 2);
    expect(outcome.results[1].geoid_fonte).toBe('grade-local');
  });

  it('lista vazia não carrega grade nem inventa item', async () => {
    const fetchMock = vi.fn(() => Promise.reject(new Error('fetch não deveria ser chamado')));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getUndulationsLocal([], { grid })).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fallback: true marca os pontos cobertos e não os fora da grade', async () => {
    const batch = await getUndulationsLocal([MACAPA, NORONHA], { grid, fallback: true });

    expect(batch[0].geoid_fallback).toBe(true);
    expect(batch[0].geoid_fonte).toBe('grade-local');
    // Cobertura ausente não é fallback: o ponto não tem ζ para marcar.
    expect(batch[1].geoid_fallback).toBeUndefined();
  });

  it('sem fallback (escolha explícita da grade) não marca geoid_fallback', async () => {
    const batch = await getUndulationsLocal([MACAPA], { grid });

    expect(batch[0].geoid_fallback).toBeUndefined();
  });
});
