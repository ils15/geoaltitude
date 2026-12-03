import { describe, it, expect, vi } from 'vitest';
import {
  IbgeHttpError,
  abortableSleep,
  buildPontosUrl,
  fetchComRetry,
  getPontoDec,
  getPontosBatch,
  isHgeoResultItem,
  parseRetryAfter,
  summarizeHgeoResult,
} from '../api';
import type { HgeoResult, LatLonInput } from '../api';
import {
  HGEO2025_FIXTURES,
  HGEO2025_FORA_GRID_FIXTURES,
  HGEO2025_MACAPA,
  HGEO2025_NA_GRADE_FIXTURES,
  HGEO2025_SAO_PAULO,
} from './fixtures/hgeo2025';

/**
 * Fixtures copiadas de respostas reais da API hgeoHNOR do IBGE
 * (GET /v1/hgeohnor/pontos, capturadas em 2026-12-02 — modelo hgeoHNOR2025).
 */
describe('summarizeHgeoResult — contrato real da API hgeoHNOR (IBGE)', () => {
  it('ponto na grade: N, incerteza e modelo vêm da resposta 2025', () => {
    const s = summarizeHgeoResult(HGEO2025_SAO_PAULO.response);
    expect(s.N).toBeCloseTo(-3.078, 3);
    expect(s.incerteza).toBeCloseTo(0.064, 3);
    expect(s.modelo).toBe('hgeoHNOR2025_IMBITUBA');
    expect(s.foraDaGrade).toBe(false);
  });

  it('ponto em Santana (Amapá) mantém o modelo DVB-S como veio da API', () => {
    const s = summarizeHgeoResult(HGEO2025_MACAPA.response);
    expect(s.N).toBeCloseTo(-23.021, 3);
    expect(s.incerteza).toBeCloseTo(0.035, 3);
    expect(s.modelo).toBe('hgeoHNOR2025_SANTANA');
    expect(s.foraDaGrade).toBe(false);
  });

  it('as 10 capturas numéricas reproduzem ζ e incerteza da tabela do plano', () => {
    // Ordem de HGEO2025_FIXTURES sem os dois pontos fora da grade.
    const zeta = [-3.078, -23.021, 11.863, 22.125, -12.527, -12.548, 5.076, -25.733, -15.962, 3.81];
    const incerteza = [0.064, 0.035, 0.078, 0.101, 0.074, 0.074, 0.087, 0.083, 0.076, 0.101];

    expect(HGEO2025_NA_GRADE_FIXTURES).toHaveLength(zeta.length);
    HGEO2025_NA_GRADE_FIXTURES.forEach((fixture, i) => {
      const s = summarizeHgeoResult(fixture.response);
      expect(s.N, fixture.ponto).toBeCloseTo(zeta[i], 3);
      expect(s.incerteza, fixture.ponto).toBeCloseTo(incerteza[i], 3);
      expect(s.foraDaGrade, fixture.ponto).toBe(false);
      expect(s.modelo, fixture.ponto).toMatch(/^hgeoHNOR2025_(IMBITUBA|SANTANA)$/);
    });
  });

  it('fixtures carregam a coordenada da captura para consultas futuras', () => {
    for (const { ponto, lat, lon, response } of HGEO2025_FIXTURES) {
      expect(Number(response.lat), ponto).toBeCloseTo(lat, 4);
      expect(Number(response.long), ponto).toBeCloseTo(lon, 4);
    }
  });

  it('ponto fora da grade: fator_conversao/incerteza/modelo = "fora_grid"', () => {
    for (const { ponto, response } of HGEO2025_FORA_GRID_FIXTURES) {
      const s = summarizeHgeoResult(response);
      expect(s.N, ponto).toBeNull();
      expect(s.incerteza, ponto).toBeNull();
      expect(s.modelo, ponto).toBe('fora_grid');
      expect(s.foraDaGrade, ponto).toBe(true);
    }
  });

  it('valores numéricos como string (com vírgula decimal)', () => {
    const res = {
      fator_conversao: '-23,021',
      incerteza: '0,035',
      lat: '0.0349',
      long: '-51.0694',
      modelo: 'hgeoHNOR2025_SANTANA',
    } as unknown as HgeoResult;
    const s = summarizeHgeoResult(res);
    expect(s.N).toBeCloseTo(-23.021, 9);
    expect(s.incerteza).toBeCloseTo(0.035, 9);
    expect(s.foraDaGrade).toBe(false);
  });

  it('campos ausentes não quebram', () => {
    const s = summarizeHgeoResult({} as unknown as HgeoResult);
    expect(s.N).toBeNull();
    expect(s.modelo).toBe('');
    expect(s.foraDaGrade).toBe(true);
  });

  it('não injeta metadados: o summary continua com os 4 campos originais', () => {
    const res: HgeoResult = {
      ...HGEO2025_SAO_PAULO.response,
      H: 757.4,
      modelo_versao: '2025',
      datum_vertical: 'DVB-I',
      consultado_em: '2026-12-02T12:00:00.000Z',
    };
    const s = summarizeHgeoResult(res);
    expect(Object.keys(s).sort()).toEqual(['N', 'foraDaGrade', 'incerteza', 'modelo']);
    expect(s.N).toBeCloseTo(-3.078, 3);
  });
});

const httpResponse = (status: number, headers: Record<string, string> = {}, body = '') =>
  new Response(body, { status, headers });

/** URL da requisição, aceitando string, URL ou Request (o que o fetch recebe). */
const urlOf = (input: Parameters<typeof fetch>[0]): string => {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
};

describe('fetchComRetry — retry limitado e abortável', () => {
  it('429 seguido de 200 faz exatamente 2 tentativas e devolve o valor', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(httpResponse(429, { 'Retry-After': '0' }))
      .mockResolvedValueOnce(httpResponse(200, {}, '{"ok":true}'));
    const sleep = vi.fn((_ms: number, _signal?: AbortSignal) => Promise.resolve());

    const response = await fetchComRetry('https://example.test/pontos', {
      maxAttempts: 2,
      fetchImpl,
      sleep,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep.mock.calls[0][0]).toBe(0); // Retry-After: 0 tem precedência
    expect(response.ok).toBe(true);
    expect(await response.json()).toEqual({ ok: true });
  });

  it('400 não faz retry e expõe o status em erro tipado', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(httpResponse(400));
    const sleep = vi.fn((_ms: number, _signal?: AbortSignal) => Promise.resolve());

    await expect(
      fetchComRetry('https://example.test/pontos', { maxAttempts: 2, fetchImpl, sleep })
    ).rejects.toBeInstanceOf(IbgeHttpError);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('erro tipado carrega o status HTTP', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(httpResponse(404));
    const error = await fetchComRetry('https://example.test/ponto_dec', { fetchImpl }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IbgeHttpError);
    expect((error as IbgeHttpError).status).toBe(404);
  });

  it('500 esgota as 2 tentativas e lança o status transitório', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(httpResponse(500));
    const sleep = vi.fn((_ms: number, _signal?: AbortSignal) => Promise.resolve());

    const error = await fetchComRetry('https://example.test/pontos', {
      maxAttempts: 2,
      fetchImpl,
      sleep,
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(IbgeHttpError);
    expect((error as IbgeHttpError).status).toBe(500);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('abortar durante o backoff encerra sem chamada extra', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(httpResponse(503));
    const sleep = vi.fn((_ms: number, _signal?: AbortSignal) => {
      controller.abort();
      return Promise.resolve();
    });

    const error = await fetchComRetry('https://example.test/pontos', {
      maxAttempts: 2,
      signal: controller.signal,
      fetchImpl,
      sleep,
    }).catch((e: unknown) => e);

    expect(error).toMatchObject({ name: 'AbortError' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('signal já abortado não dispara nenhuma chamada', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn<typeof fetch>();

    await expect(
      fetchComRetry('https://example.test/pontos', { signal: controller.signal, fetchImpl })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('Retry-After aceita segundos e data HTTP', () => {
    expect(parseRetryAfter('7')).toBe(7000);
    const now = Date.UTC(2026, 11, 2, 12, 0, 0);
    expect(parseRetryAfter(new Date(now + 5000).toUTCString(), now)).toBe(5000);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter('não é data')).toBeNull();
  });

  it('Retry-After absurdo é limitado a 30 s', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(httpResponse(429, { 'Retry-After': '3600' }));
    const sleep = vi.fn((_ms: number, _signal?: AbortSignal) => Promise.resolve());

    const error = await fetchComRetry('https://example.test/pontos', {
      maxAttempts: 2,
      fetchImpl,
      sleep,
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(IbgeHttpError);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep.mock.calls[0][0]).toBe(30_000);
  });

  it('timeout da tentativa é transitório: retenta e devolve o TimeoutError ao esgotar', async () => {
    // fetch que nunca responde: rejeita quando o signal da tentativa é abortado.
    const fetchImpl = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
        })
    );
    const sleep = vi.fn((_ms: number, _signal?: AbortSignal) => Promise.resolve());

    const error = await fetchComRetry('https://example.test/pontos', {
      maxAttempts: 2,
      attemptTimeoutMs: 5,
      fetchImpl,
      sleep,
    }).catch((e: unknown) => e);

    expect(error).toMatchObject({ name: 'TimeoutError' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('abort externo durante a tentativa tem precedência sobre o timeout interno', async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
        })
    );
    const sleep = vi.fn((_ms: number, _signal?: AbortSignal) => Promise.resolve());

    const pending = fetchComRetry('https://example.test/pontos', {
      signal: controller.signal,
      attemptTimeoutMs: 60_000,
      fetchImpl,
      sleep,
    }).catch((e: unknown) => e);
    controller.abort();

    const error = await pending;
    expect(error).toMatchObject({ name: 'AbortError' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe('abortableSleep — espera real e abortável', () => {
  it('resolve somente depois do tempo pedido', async () => {
    vi.useFakeTimers();
    try {
      const done = vi.fn();
      const promise = abortableSleep(1000).then(done);

      await vi.advanceTimersByTimeAsync(999);
      expect(done).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      await expect(promise).resolves.toBeUndefined();
      expect(done).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejeita com AbortError quando o signal dispara durante a espera', async () => {
    const controller = new AbortController();
    const promise = abortableSleep(10_000, controller.signal);
    const assertion = expect(promise).rejects.toMatchObject({ name: 'AbortError' });

    controller.abort();
    await assertion;
  });

  it('signal já abortado rejeita sem esperar', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(abortableSleep(10_000, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('isHgeoResultItem — guarda estrutural mínima', () => {
  it('aceita item da API e item fora da grade', () => {
    expect(isHgeoResultItem(HGEO2025_SAO_PAULO.response)).toBe(true);
    expect(isHgeoResultItem(HGEO2025_FORA_GRID_FIXTURES[0].response)).toBe(true);
  });

  it('rejeita escalares e itens sem lat/long/fator_conversao', () => {
    expect(isHgeoResultItem(1)).toBe(false);
    expect(isHgeoResultItem(null)).toBe(false);
    expect(isHgeoResultItem([])).toBe(false);
    expect(isHgeoResultItem({ modelo: 'hgeoHNOR2025_IMBITUBA' })).toBe(false);
    expect(isHgeoResultItem({ lat: '0.0349', long: '-51.0694' })).toBe(false);
    expect(isHgeoResultItem({ lat: 'x', long: '-51.0694', fator_conversao: 1 })).toBe(false);
  });
});

describe('getPontosBatch — URL limitada, subdivisão e contrato', () => {
  it('respeita o retry em 429 e devolve o lote', async () => {
    const payload = [HGEO2025_SAO_PAULO.response];
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(httpResponse(429, { 'Retry-After': '0' }))
      .mockResolvedValueOnce(httpResponse(200, { 'Content-Type': 'application/json' }, JSON.stringify(payload)));
    const sleep = vi.fn((_ms: number, _signal?: AbortSignal) => Promise.resolve());

    const batch = await getPontosBatch([{ lat: -23.5505, lon: -46.6333 }], { fetchImpl, sleep });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(batch).toHaveLength(1);
    expect(batch[0].modelo).toBe('hgeoHNOR2025_IMBITUBA');
    expect(batch[0].geoid_fonte).toBe('api');
    expect(batch[0].grade_versao).toBe('2025');
  });

  it('lote acima de 6000 caracteres é subdividido e volta na ordem da entrada', async () => {
    // 200 pontos: 1 requisição estouraria BATCH_URL_MAX (ver batch.test.ts).
    const points: LatLonInput[] = Array.from({ length: 200 }, (_, i) => ({
      lat: -23.550512345 + i / 10_000,
      lon: -46.633312345 - i / 10_000,
    }));
    expect(buildPontosUrl(points).length).toBeGreaterThanOrEqual(6000);

    const fetchImpl = vi.fn<typeof fetch>((input) => {
      const url = new URL(urlOf(input));
      expect(url.pathname.endsWith('/pontos')).toBe(true);
      const sent = JSON.parse(url.searchParams.get('pontos') ?? '[]') as LatLonInput[];
      const body = sent.map((p) => ({
        ...HGEO2025_SAO_PAULO.response,
        lat: String(p.lat),
        long: String(p.lon),
      }));
      return Promise.resolve(httpResponse(200, { 'Content-Type': 'application/json' }, JSON.stringify(body)));
    });

    const batch = await getPontosBatch(points, { fetchImpl });

    expect(fetchImpl.mock.calls.length).toBeGreaterThan(1);
    expect(batch.map((r) => Number(r.lat))).toEqual(points.map((p) => p.lat));
    expect(batch.map((r) => Number(r.long))).toEqual(points.map((p) => p.lon));
  });

  it('o bloco de 100 pontos com 8 decimais também se subdivide (nunca vira erro de rede)', async () => {
    const f = (x: number) => Number(x.toFixed(8));
    const points: LatLonInput[] = Array.from({ length: 100 }, (_, i) => ({
      lat: f(-23.55051234 - i * 0.00000123),
      lon: f(-46.63332876 - i * 0.00000131),
    }));
    expect(buildPontosUrl(points).length).toBeGreaterThanOrEqual(6000);

    const fetchImpl = vi.fn<typeof fetch>((input) => {
      const url = new URL(urlOf(input));
      const sent = JSON.parse(url.searchParams.get('pontos') ?? '[]') as LatLonInput[];
      return Promise.resolve(
        httpResponse(
          200,
          { 'Content-Type': 'application/json' },
          JSON.stringify(sent.map((p) => ({ ...HGEO2025_SAO_PAULO.response, lat: String(p.lat), long: String(p.lon) })))
        )
      );
    });

    const batch = await getPontosBatch(points, { fetchImpl });

    expect(fetchImpl.mock.calls.length).toBeGreaterThan(1);
    expect(batch).toHaveLength(100);
    expect(batch.map((r) => Number(r.lat))).toEqual(points.map((p) => p.lat));
  });

  it('item fora do contrato não derruba o lote: vira "sem cobertura" na mesma posição', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        httpResponse(
          200,
          { 'Content-Type': 'application/json' },
          JSON.stringify([1, HGEO2025_SAO_PAULO.response, { lat: 'a', long: 'b', fator_conversao: 'x' }])
        )
      );

    const batch = await getPontosBatch(
      [
        { lat: -23.5505, lon: -46.6333 },
        { lat: -23.5506, lon: -46.6334 },
        { lat: -23.5507, lon: -46.6335 },
      ],
      { fetchImpl }
    );

    expect(batch).toHaveLength(3);
    expect(batch[0].modelo).toBe('fora_grid');
    expect(batch[1].modelo).toBe('hgeoHNOR2025_IMBITUBA');
    expect(batch[2].modelo).toBe('fora_grid');
  });

  it('resposta que não é lista é erro explícito', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(httpResponse(200, {}, '{"erro":true}'));

    await expect(getPontosBatch([{ lat: -23.5505, lon: -46.6333 }], { fetchImpl })).rejects.toThrow(
      /Resposta inesperada/
    );
  });
});

describe('getPontoDec — guarda de contrato', () => {
  it('resposta de ponto inválida vira erro claro em vez de objeto sem forma', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(httpResponse(200, {}, '{"foo":1}'));

    await expect(getPontoDec(-23.5505, -46.6333, { fetchImpl })).rejects.toThrow(/Resposta inesperada/);
  });

  it('resposta válida passa pelo guard', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(httpResponse(200, {}, JSON.stringify(HGEO2025_SAO_PAULO.response)));

    const result = await getPontoDec(-23.5505, -46.6333, { fetchImpl });
    expect(result.modelo).toBe('hgeoHNOR2025_IMBITUBA');
    expect(result.geoid_fonte).toBe('api');
    expect(result.grade_versao).toBe('2025');
  });
});
