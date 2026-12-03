import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForaDaGradeError, IbgeHttpError, getPontoDec, type HgeoResult } from '../api';
import { fetchUndulation, isGeoidTransportFailure } from '../geoidModels';

const gridState = vi.hoisted(() => ({ fail: false, loads: 0 }));

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return { ...actual, getPontoDec: vi.fn() };
});

vi.mock('../hgeohnor2025Loader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../hgeohnor2025Loader')>();
  const { readFileSync } = await import('node:fs');
  const { GeoidGridError } = await import('../hgeohnor2025Grid');
  const disk = readFileSync('public/geoid/br-hgeohnor2025-v1.geo1');
  const buffer = disk.buffer.slice(disk.byteOffset, disk.byteOffset + disk.byteLength);
  const model = actual.createHgeohnorGridFromGeo1(buffer);
  return {
    ...actual,
    loadHgeohnorGrid: () => {
      gridState.loads += 1;
      if (gridState.fail) return Promise.reject(new GeoidGridError('fetch', 'grade offline simulada'));
      return Promise.resolve(model);
    },
  };
});

const getPontoDecMock = vi.mocked(getPontoDec);

const MACAPA = { lat: 0.0349, lon: -51.0694, modelo: 'hgeoHNOR2025_SANTANA' };
const SAO_PAULO = { lat: -23.5505, lon: -46.6333, modelo: 'hgeoHNOR2025_IMBITUBA' };
const NORONHA = { lat: -3.8576, lon: -32.4297 };

function respostaApi(lat: number, lon: number, over: Partial<HgeoResult> = {}): HgeoResult {
  return {
    lat: String(lat),
    long: String(lon),
    fator_conversao: '-3.078',
    incerteza: '0.05',
    modelo: 'hgeoHNOR2025_IMBITUBA',
    ...over,
  };
}

beforeEach(() => {
  gridState.fail = false;
  gridState.loads = 0;
  getPontoDecMock.mockReset();
});

describe('política de fonte — auto', () => {
  it.each([
    ['TypeError de fetch', new TypeError('Failed to fetch')],
    ['timeout', new DOMException('tempo esgotado', 'TimeoutError')],
    ['AbortError interno (sem abort externo)', new DOMException('cancelado', 'AbortError')],
    ['HTTP 429', new IbgeHttpError(429)],
    ['HTTP 500', new IbgeHttpError(500)],
    ['HTTP 503', new IbgeHttpError(503)],
  ])('cai para a grade local em %s', async (_caso, error) => {
    getPontoDecMock.mockRejectedValue(error);

    const result = await fetchUndulation('HGEOHNOR', MACAPA.lat, MACAPA.lon);

    expect(result.origem).toBe('grade-local');
    expect(result.fallback).toBe(true);
    expect(result.modelo).toBe(MACAPA.modelo);
    expect(result.zeta).toBeCloseTo(-23.021, 2);
    expect(result.sigma).toBeCloseTo(0.035, 2);
    expect(gridState.loads).toBe(1);
  });

  it('abort externo propaga para o chamador e nunca cai para a grade local', async () => {
    const controller = new AbortController();
    controller.abort();
    getPontoDecMock.mockRejectedValue(new DOMException('cancelado pelo usuário', 'AbortError'));

    await expect(
      fetchUndulation('HGEOHNOR', SAO_PAULO.lat, SAO_PAULO.lon, { signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' });

    expect(getPontoDecMock).toHaveBeenCalledWith(SAO_PAULO.lat, SAO_PAULO.lon, { signal: controller.signal });
    expect(gridState.loads).toBe(0);
  });

  it('timeout interno (sem abort externo) continua sendo transporte e cai para local', async () => {
    getPontoDecMock.mockRejectedValue(new DOMException('tempo esgotado', 'TimeoutError'));

    const result = await fetchUndulation('HGEOHNOR', MACAPA.lat, MACAPA.lon);

    expect(result.origem).toBe('grade-local');
    expect(result.fallback).toBe(true);
    expect(result.modelo).toBe(MACAPA.modelo);
    expect(gridState.loads).toBe(1);
  });

  it('não cai para local em HTTP 400 (erro de contrato)', async () => {
    getPontoDecMock.mockRejectedValue(new IbgeHttpError(400));

    await expect(fetchUndulation('HGEOHNOR', SAO_PAULO.lat, SAO_PAULO.lon)).rejects.toBeInstanceOf(IbgeHttpError);
    expect(gridState.loads).toBe(0);
  });

  it('não cai para local quando a API responde fora_grid (cobertura é resposta)', async () => {
    getPontoDecMock.mockResolvedValue(
      respostaApi(NORONHA.lat, NORONHA.lon, {
        fator_conversao: 'fora_grid',
        incerteza: 'fora_grid',
        modelo: 'fora_grid',
      })
    );

    await expect(fetchUndulation('HGEOHNOR', NORONHA.lat, NORONHA.lon)).rejects.toBeInstanceOf(ForaDaGradeError);
    expect(gridState.loads).toBe(0);
  });

  it('usa a API quando ela responde e não toca na grade local', async () => {
    getPontoDecMock.mockResolvedValue(respostaApi(SAO_PAULO.lat, SAO_PAULO.lon));

    const result = await fetchUndulation('HGEOHNOR', SAO_PAULO.lat, SAO_PAULO.lon);

    expect(result.origem).toBe('api');
    expect(result.modelo).toBe(SAO_PAULO.modelo);
    expect(result.zeta).toBeCloseTo(-3.078, 6);
    expect(result.sigma).toBeCloseTo(0.05, 6);
    expect(gridState.loads).toBe(0);
  });
});

describe('política de fonte — local puro', () => {
  it('sintetiza SANTANA em Macapá sem consultar a API', async () => {
    const result = await fetchUndulation('HGEOHNOR', MACAPA.lat, MACAPA.lon, { source: 'local' });

    expect(getPontoDecMock).not.toHaveBeenCalled();
    expect(result.origem).toBe('grade-local');
    // Escolha explícita da grade local não é fallback: o chip sozinho basta.
    expect(result.fallback).toBe(false);
    expect(result.modelo).toBe('hgeoHNOR2025_SANTANA');
    expect(result.zeta).toBeCloseTo(-23.021, 2);
    expect(result.sigma).toBeCloseTo(0.035, 2);
  });

  it('sintetiza IMBITUBA em São Paulo sem consultar a API', async () => {
    const result = await fetchUndulation('HGEOHNOR', SAO_PAULO.lat, SAO_PAULO.lon, { source: 'local' });

    expect(getPontoDecMock).not.toHaveBeenCalled();
    expect(result.origem).toBe('grade-local');
    expect(result.modelo).toBe('hgeoHNOR2025_IMBITUBA');
    expect(result.zeta).toBeCloseTo(-3.079, 2);
  });

  it('Fernando de Noronha fora da máscara vira ForaDaGradeError', async () => {
    await expect(fetchUndulation('HGEOHNOR', NORONHA.lat, NORONHA.lon, { source: 'local' })).rejects.toBeInstanceOf(
      ForaDaGradeError
    );
    expect(getPontoDecMock).not.toHaveBeenCalled();
  });

  it('grade indisponível vira GeoidGridError tipado', async () => {
    gridState.fail = true;

    await expect(fetchUndulation('HGEOHNOR', SAO_PAULO.lat, SAO_PAULO.lon, { source: 'local' })).rejects.toMatchObject({
      name: 'GeoidGridError',
      reason: 'fetch',
    });
  });

  it('contrato público enumerável inclui fallback; aliases legados não existem', async () => {
    const result = await fetchUndulation('HGEOHNOR', SAO_PAULO.lat, SAO_PAULO.lon, { source: 'local' });

    expect(Object.keys(result).sort()).toEqual(['fallback', 'modelo', 'origem', 'sigma', 'zeta']);
    expect(result).toEqual({
      zeta: result.zeta,
      sigma: result.sigma,
      modelo: result.modelo,
      origem: result.origem,
      fallback: false,
    });
    expect(result).not.toHaveProperty('N');
    expect(result).not.toHaveProperty('incerteza');
    expect(result).not.toHaveProperty('fonte');
  });
});

describe('política de fonte — API pura', () => {
  it('nunca usa a grade local, nem em falha de transporte', async () => {
    getPontoDecMock.mockRejectedValue(new IbgeHttpError(503));

    await expect(fetchUndulation('HGEOHNOR', SAO_PAULO.lat, SAO_PAULO.lon, { source: 'api' })).rejects.toBeInstanceOf(
      IbgeHttpError
    );
    expect(gridState.loads).toBe(0);
  });

  it('devolve origem api no caminho feliz, sem fallback', async () => {
    getPontoDecMock.mockResolvedValue(respostaApi(SAO_PAULO.lat, SAO_PAULO.lon));

    const result = await fetchUndulation('HGEOHNOR', SAO_PAULO.lat, SAO_PAULO.lon, { source: 'api' });

    expect(result.origem).toBe('api');
    expect(result.fallback).toBe(false);
    expect(getPontoDecMock).toHaveBeenCalledTimes(1);
  });
});

describe('EGM ignora a política de fonte', () => {
  it('EGM96 com source local continua origem grade-local', async () => {
    const result = await fetchUndulation('EGM96', 0, 0, { source: 'local' });

    expect(result.origem).toBe('grade-local');
    expect(result.modelo).toContain('EGM96');
    expect(result.sigma).toBeNull();
  });
});

describe('classificação de falha de transporte', () => {
  it('só aceita TypeError, timeout/abort e 429/5xx', () => {
    expect(isGeoidTransportFailure(new TypeError('x'))).toBe(true);
    expect(isGeoidTransportFailure(new DOMException('x', 'TimeoutError'))).toBe(true);
    expect(isGeoidTransportFailure(new DOMException('x', 'AbortError'))).toBe(true);
    expect(isGeoidTransportFailure(new IbgeHttpError(429))).toBe(true);
    expect(isGeoidTransportFailure(new IbgeHttpError(500))).toBe(true);
    expect(isGeoidTransportFailure(new IbgeHttpError(400))).toBe(false);
    expect(isGeoidTransportFailure(new IbgeHttpError(404))).toBe(false);
    expect(isGeoidTransportFailure(new ForaDaGradeError(0, 0))).toBe(false);
  });
});
