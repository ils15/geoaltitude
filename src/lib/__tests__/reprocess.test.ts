import { describe, it, expect, vi, afterEach } from 'vitest';
import { reprocessResults } from '../reprocess';
import type { HgeoResult } from '../api';
import { isModeloAtual } from '../hgeoModel';

const legado2020: HgeoResult = {
  lat: '0.0349',
  long: '-51.0694',
  fator_conversao: -3.16,
  incerteza: 0.1,
  modelo: 'hgeoHNOR2020_IMBITUBA',
  h: 100,
  h_estimada: 'DEM',
  address: 'Macapá, AP, Brasil',
  H: 103.16,
  N_egm96: -5.5,
  H_egm96: 105.5,
};

function stubFetch(payload: unknown) {
  const fetchMock = vi.fn((_input: string) => Promise.resolve({ ok: true, json: () => Promise.resolve(payload) }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Pausa entre blocos e backoff de retry sem espera real nos testes. */
const noSleep = async () => {};

describe('reprocessResults — reconsulta preservando dados locais', () => {
  it('troca -3.16/2020 por -3.078/2025, preserva h e recalcula H = h − ζ', async () => {
    const segundo: HgeoResult = {
      lat: '-23.5505',
      long: '-46.6333',
      fator_conversao: -3.16,
      incerteza: 0.1,
      modelo: 'hgeoHNOR2020_IMBITUBA',
      h: 760,
      H: 763.16,
    };
    const fetchMock = stubFetch([
      {
        lat: '0.0349',
        long: '-51.0694',
        fator_conversao: '-3.078',
        incerteza: '0.05',
        modelo: 'hgeoHNOR2025_SANTANA',
      },
      {
        lat: '-23.5505',
        long: '-46.6333',
        fator_conversao: '-3.094',
        incerteza: '0.03',
        modelo: 'hgeoHNOR2025_IMBITUBA',
      },
    ]);

    const outcome = await reprocessResults([legado2020, segundo]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('/hgeohnor/pontos?');

    expect(outcome.atualizados).toBe(2);
    expect(outcome.foraDaGrade).toBe(0);
    expect(outcome.results).toHaveLength(2);

    const updated = outcome.results[0];
    expect(updated.fator_conversao).toBe('-3.078');
    expect(updated.modelo).toBe('hgeoHNOR2025_SANTANA');
    expect(updated.modelo_versao).toBe('2025');
    expect(updated.datum_vertical).toBe('DVB-S');
    expect(updated.H).toBeCloseTo(103.078, 6);

    // Dados locais preservados
    expect(updated.h).toBe(100);
    expect(updated.h_estimada).toBe('DEM');
    expect(updated.address).toBe('Macapá, AP, Brasil');
    expect(updated.N_egm96).toBe(-5.5);
    expect(updated.H_egm96).toBe(105.5);
    expect(updated.lat).toBe('0.0349');
    expect(updated.long).toBe('-51.0694');

    // Segundo ponto também atualizado, com seu próprio DVB
    expect(outcome.results[1].modelo_versao).toBe('2025');
    expect(outcome.results[1].datum_vertical).toBe('DVB-I');
    expect(outcome.results[1].h).toBe(760);
    expect(outcome.results[1].H).toBeCloseTo(763.094, 6);

    // Carimbo de consulta
    expect(typeof updated.consultado_em).toBe('string');
    expect(Number.isNaN(Date.parse(updated.consultado_em as string))).toBe(false);

    // O resultado original não é mutado
    expect(legado2020.H).toBe(103.16);
    expect(legado2020.fator_conversao).toBe(-3.16);
    expect(segundo.H).toBe(763.16);
  });

  it('ponto único usa getPontoDec', async () => {
    const fetchMock = stubFetch({
      lat: '0.0349',
      long: '-51.0694',
      fator_conversao: '-3.078',
      incerteza: '0.05',
      modelo: 'hgeoHNOR2025_SANTANA',
    });

    const outcome = await reprocessResults([legado2020]);

    expect(String(fetchMock.mock.calls[0][0])).toContain('/hgeohnor/ponto_dec?');
    expect(outcome.atualizados).toBe(1);
    expect(outcome.results[0].datum_vertical).toBe('DVB-S');
  });

  it('resultado local 2025 não é legado e não é reconsultado', async () => {
    const fetchMock = stubFetch({});
    const local: HgeoResult = {
      ...legado2020,
      modelo: 'hgeoHNOR2025_SANTANA',
      geoid_fonte: 'grade-local',
      grade_versao: '2025-v1',
    };

    const outcome = await reprocessResults([local]);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(outcome.atualizados).toBe(0);
    expect(outcome.results[0]).toBe(local);
    expect(outcome.results[0].geoid_fonte).toBe('grade-local');
    expect(outcome.results[0].grade_versao).toBe('2025-v1');
  });

  it('reprocessar pela API troca a proveniência local pela versão vigente', async () => {
    stubFetch({
      lat: '0.0349',
      long: '-51.0694',
      fator_conversao: '-3.078',
      incerteza: '0.05',
      modelo: 'hgeoHNOR2025_SANTANA',
    });
    const antigo: HgeoResult = { ...legado2020, geoid_fonte: 'grade-local', grade_versao: '2025-v1' };

    const outcome = await reprocessResults([antigo]);

    expect(outcome.atualizados).toBe(1);
    expect(outcome.results[0].geoid_fonte).toBe('api');
    expect(outcome.results[0].grade_versao).toBe('2025');
  });

  it('fora_grid mantém o resultado anterior intacto e conta a cobertura', async () => {
    stubFetch({
      lat: '0.0349',
      long: '-51.0694',
      fator_conversao: 'fora_grid',
      incerteza: 'fora_grid',
      modelo: 'fora_grid',
    });

    const outcome = await reprocessResults([legado2020]);

    expect(outcome.atualizados).toBe(0);
    expect(outcome.foraDaGrade).toBe(1);
    expect(outcome.results[0]).toEqual(legado2020);
  });

  it('sem h não recalcula H (mantém o valor anterior)', async () => {
    stubFetch({
      lat: '0.0349',
      long: '-51.0694',
      fator_conversao: '-3.078',
      incerteza: '0.05',
      modelo: 'hgeoHNOR2025_SANTANA',
    });

    const semH: HgeoResult = { ...legado2020, h: undefined, h_estimada: undefined, H: undefined };
    const outcome = await reprocessResults([semH]);

    expect(outcome.results[0].h).toBeUndefined();
    expect(outcome.results[0].H).toBeUndefined();
    expect(outcome.results[0].modelo_versao).toBe('2025');
  });

  it('lista vazia não faz requisição', async () => {
    const fetchMock = stubFetch([]);
    const outcome = await reprocessResults([]);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(outcome).toEqual({ results: [], atualizados: 0, foraDaGrade: 0, falhas: 0 });
  });

  it('pontos já no modelo atual não são reconsultados nem trocam de identidade', async () => {
    const fetchMock = stubFetch([]);
    const atual: HgeoResult = { ...legado2020, modelo: 'hgeoHNOR2025_IMBITUBA', fator_conversao: '-3.078' };

    const outcome = await reprocessResults([atual]);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(outcome).toEqual({ results: [atual], atualizados: 0, foraDaGrade: 0, falhas: 0 });
    expect(outcome.results[0]).toBe(atual);
  });

  it('250 legados viram múltiplos blocos, mantêm a ordem e não reconsultam pontos de 2025', async () => {
    const f = (x: number) => Number(x.toFixed(6));
    const legacy = (i: number): HgeoResult => ({
      lat: String(f(-23.550512 - i * 0.000123)),
      long: String(f(-46.633328 - i * 0.000131)),
      fator_conversao: -3.16,
      incerteza: 0.1,
      modelo: 'hgeoHNOR2020_IMBITUBA',
      h: 100 + i,
      H: 100 + i + 3.16,
    });
    const current: HgeoResult = {
      lat: '0.0349',
      long: '-51.0694',
      fator_conversao: '-3.078',
      incerteza: '0.05',
      modelo: 'hgeoHNOR2025_SANTANA',
      h: 500,
      H: 503.078,
      consultado_em: '2026-12-01T10:00:00.000Z',
    };

    // 250 legados + 3 pontos já no modelo atual (inclusive no começo e no fim).
    const legacyPoints = Array.from({ length: 250 }, (_, i) => legacy(i));
    const results: HgeoResult[] = [];
    const legacyIndexes: number[] = [];
    for (let i = 0; i < 250; i++) {
      if (i === 0 || i === 120 || i === 249) results.push({ ...current });
      legacyIndexes.push(results.length);
      results.push(legacyPoints[i]);
    }
    const currentIndexes = results
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => isModeloAtual(r.modelo))
      .map(({ i }) => i);
    expect(currentIndexes).toHaveLength(3);

    const requested: Array<{ lat: number; lon: number }[]> = [];
    const fetchMock = vi.fn((input: string) => {
      const url = new URL(String(input));
      expect(url.pathname.endsWith('/pontos')).toBe(true);
      const sent = JSON.parse(url.searchParams.get('pontos') ?? '[]') as Array<{ lat: number; lon: number }>;
      requested.push(sent);
      const body = sent.map((p) => ({
        lat: String(p.lat),
        long: String(p.lon),
        fator_conversao: '-3.078',
        incerteza: '0.05',
        modelo: 'hgeoHNOR2025_IMBITUBA',
      }));
      return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
    });
    vi.stubGlobal('fetch', fetchMock);

    const outcome = await reprocessResults(results, { sleep: noSleep });

    // 250 legados → blocos de 100/100/50, nunca uma URL única.
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(requested.map((c) => c.length)).toEqual([100, 100, 50]);
    // Nenhum ponto de 2025 foi enviado à API.
    const sentLat = requested.flat().map((p) => p.lat);
    expect(sentLat).not.toContain(0.0349);
    expect(sentLat).toHaveLength(250);

    expect(outcome.atualizados).toBe(250);
    expect(outcome.foraDaGrade).toBe(0);
    expect(outcome.results).toHaveLength(253);

    // Ordem e identidade preservadas; ζ/H recalculados ponto a ponto.
    for (let i = 0; i < 250; i++) {
      const result = outcome.results[legacyIndexes[i]];
      expect(result.modelo).toBe('hgeoHNOR2025_IMBITUBA');
      expect(result.modelo_versao).toBe('2025');
      expect(result.h).toBe(100 + i);
      expect(result.H).toBeCloseTo(100 + i + 3.078, 6);
      expect(result.lat).toBe(legacyPoints[i].lat);
    }

    // Pontos já em 2025 continuam sendo os MESMOS objetos, com carimbo antigo.
    currentIndexes.forEach((index) => {
      expect(outcome.results[index]).toBe(results[index]);
      expect(outcome.results[index].consultado_em).toBe('2026-12-01T10:00:00.000Z');
    });
  });

  it('resultado importado com fora_grid não é reconsultado nem entra no lote', async () => {
    const importado: HgeoResult = {
      lat: '-3.8547',
      long: '-32.4233',
      fator_conversao: 'fora_grid',
      incerteza: 'fora_grid',
      modelo: 'fora_grid',
    };
    const fetchMock = stubFetch([]);

    const outcome = await reprocessResults([importado], { sleep: noSleep });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(outcome).toEqual({ results: [importado], atualizados: 0, foraDaGrade: 0, falhas: 0 });
    expect(outcome.results[0]).toBe(importado);
  });

  it('falha em bloco posterior preserva as atualizações anteriores e reporta as falhas', async () => {
    const pontos = Array.from({ length: 150 }, (_, i): HgeoResult => ({
      lat: String(-23.5 - i * 0.001),
      long: String(-46.6 - i * 0.001),
      fator_conversao: -3.16,
      incerteza: 0.1,
      modelo: 'hgeoHNOR2020_IMBITUBA',
      h: 100 + i,
      H: 103.16 + i,
    }));

    let calls = 0;
    const fetchMock = vi.fn((input: string) => {
      calls += 1;
      if (calls > 1) return Promise.reject(new Error('rede indisponível'));
      const url = new URL(String(input));
      const sent = JSON.parse(url.searchParams.get('pontos') ?? '[]') as Array<{ lat: number; lon: number }>;
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve(
            sent.map((p) => ({
              lat: String(p.lat),
              long: String(p.lon),
              fator_conversao: '-3.078',
              incerteza: '0.05',
              modelo: 'hgeoHNOR2025_IMBITUBA',
            }))
          ),
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const outcome = await reprocessResults(pontos, { sleep: noSleep });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(outcome.atualizados).toBe(100);
    expect(outcome.foraDaGrade).toBe(0);
    expect(outcome.falhas).toBe(50);
    // O bloco 1 consolidou; o bloco 2 manteve os objetos originais.
    expect(outcome.results[99].modelo).toBe('hgeoHNOR2025_IMBITUBA');
    expect(outcome.results[100]).toBe(pontos[100]);
  });

  it('pausa entre blocos é abortável e preserva o bloco já consolidado', async () => {
    const pontos = Array.from({ length: 150 }, (_, i): HgeoResult => ({
      lat: String(-22.5 - i * 0.001),
      long: String(-45.6 - i * 0.001),
      fator_conversao: -3.16,
      incerteza: 0.1,
      modelo: 'hgeoHNOR2020_IMBITUBA',
      h: 50 + i,
      H: 53.16 + i,
    }));

    const fetchMock = vi.fn((input: string) => {
      const url = new URL(String(input));
      const sent = JSON.parse(url.searchParams.get('pontos') ?? '[]') as Array<{ lat: number; lon: number }>;
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve(
            sent.map((p) => ({
              lat: String(p.lat),
              long: String(p.lon),
              fator_conversao: '-3.078',
              incerteza: '0.05',
              modelo: 'hgeoHNOR2025_IMBITUBA',
            }))
          ),
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const abortingSleep = vi.fn(() => {
      const err = new Error('cancelado');
      err.name = 'AbortError';
      return Promise.reject(err);
    });
    const outcome = await reprocessResults(pontos, { sleep: abortingSleep });

    expect(abortingSleep).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(outcome.atualizados).toBe(100);
    expect(outcome.falhas).toBe(0);
    expect(outcome.results[100]).toBe(pontos[100]);
  });

  it('resposta deslocada não atribui ζ ao ponto seguinte e conta falha', async () => {
    const a: HgeoResult = {
      lat: '1.5',
      long: '2.5',
      fator_conversao: -3.16,
      incerteza: 0.1,
      modelo: 'hgeoHNOR2020_IMBITUBA',
      h: 10,
      H: 13.16,
    };
    const b: HgeoResult = {
      lat: '3.5',
      long: '4.5',
      fator_conversao: -3.16,
      incerteza: 0.1,
      modelo: 'hgeoHNOR2020_IMBITUBA',
      h: 20,
      H: 23.16,
    };
    // Ambas as respostas vêm na coordenada do segundo ponto (deslocamento).
    stubFetch([
      { lat: '3.5', long: '4.5', fator_conversao: '-3.078', incerteza: '0.05', modelo: 'hgeoHNOR2025_IMBITUBA' },
      { lat: '3.5', long: '4.5', fator_conversao: '-3.078', incerteza: '0.05', modelo: 'hgeoHNOR2025_IMBITUBA' },
    ]);

    const outcome = await reprocessResults([a, b], { sleep: noSleep });

    expect(outcome.atualizados).toBe(1);
    expect(outcome.foraDaGrade).toBe(0);
    expect(outcome.falhas).toBe(1);
    expect(outcome.results[0]).toBe(a);
    expect(outcome.results[1].modelo).toBe('hgeoHNOR2025_IMBITUBA');
  });

  it('resposta curta não inventa ζ para o ponto restante', async () => {
    const a: HgeoResult = {
      lat: '1.5',
      long: '2.5',
      fator_conversao: -3.16,
      incerteza: 0.1,
      modelo: 'hgeoHNOR2020_IMBITUBA',
      h: 10,
      H: 13.16,
    };
    const b: HgeoResult = { ...a, lat: '3.5', long: '4.5', h: 20, H: 23.16 };
    stubFetch([
      { lat: '1.5', long: '2.5', fator_conversao: '-3.078', incerteza: '0.05', modelo: 'hgeoHNOR2025_IMBITUBA' },
    ]);

    const outcome = await reprocessResults([a, b], { sleep: noSleep });

    expect(outcome.atualizados).toBe(1);
    expect(outcome.falhas).toBe(1);
    expect(outcome.results[0].modelo).toBe('hgeoHNOR2025_IMBITUBA');
    expect(outcome.results[1]).toBe(b);
  });

  it('erro de rede em ponto único vira falha reportada, sem descartar o resultado', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('rede indisponível')))
    );

    const outcome = await reprocessResults([legado2020], { sleep: noSleep });

    expect(outcome.atualizados).toBe(0);
    expect(outcome.foraDaGrade).toBe(0);
    expect(outcome.falhas).toBe(1);
    expect(outcome.results[0]).toBe(legado2020);
  });
});
