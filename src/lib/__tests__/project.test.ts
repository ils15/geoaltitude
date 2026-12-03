import { describe, it, expect } from 'vitest';
import { buildProject, buildShareHash, parseProjectDocument, parseProjectFile, readShareHash } from '../project';
import type { HgeoResult } from '../api';

const legacy2020: HgeoResult = {
  lat: '-23.5505',
  long: '-46.6333',
  fator_conversao: '-3.16',
  incerteza: '0.1',
  modelo: 'hgeoHNOR2020_IMBITUBA',
};

const current2025: HgeoResult = {
  lat: '0.0349',
  long: '-51.0694',
  fator_conversao: '-3.078',
  incerteza: '0.05',
  modelo: 'hgeoHNOR2025_SANTANA',
};

const local2025: HgeoResult = {
  ...current2025,
  geoid_fonte: 'grade-local',
  grade_versao: '2025-v1',
};

/** Fixture inline de projeto salvo antes da migração (v1, sem `geoid`). */
const V1_PROJECT = JSON.stringify({
  app: 'geoalt',
  version: 1,
  savedAt: '2026-10-01T12:00:00.000Z',
  results: [legacy2020],
});

describe('projeto .geoalt.json — v2 com leitor v1', () => {
  it('buildProject emite v2 com geoid derivado do primeiro resultado com modelo', () => {
    const project = buildProject([current2025, legacy2020]);

    expect(project.app).toBe('geoalt');
    expect(project.version).toBe(2);
    expect(project.geoid).toEqual({ modelo: 'hgeoHNOR2025_SANTANA', versao: '2025' });
    expect(project.results).toEqual([current2025, legacy2020]);
    expect(Number.isNaN(Date.parse(project.savedAt))).toBe(false);
  });

  it('buildProject ignora resultados sem modelo ao derivar o geoid', () => {
    const withoutModel: HgeoResult = { ...current2025, modelo: '' };
    const project = buildProject([withoutModel, legacy2020]);

    expect(project.geoid).toEqual({ modelo: 'hgeoHNOR2020_IMBITUBA', versao: '2020' });
  });

  it('buildProject sem nenhum modelo gera geoid vazio', () => {
    const project = buildProject([{ ...current2025, modelo: '' }]);
    expect(project.geoid).toEqual({ modelo: '', versao: null });
  });

  it('buildProject registra fonte/gradeVersao quando o resultado as traz', () => {
    const project = buildProject([local2025, legacy2020]);

    expect(project.geoid).toEqual({
      modelo: 'hgeoHNOR2025_SANTANA',
      versao: '2025',
      fonte: 'grade-local',
      gradeVersao: '2025-v1',
    });
  });

  it('projeto homogêneo grava fonte/gradeVersao e não marca fallback', () => {
    const outroLocal: HgeoResult = { ...local2025, lat: '-23.5505', long: '-46.6333' };

    const project = buildProject([local2025, outroLocal]);

    expect(project.geoid).toEqual({
      modelo: 'hgeoHNOR2025_SANTANA',
      versao: '2025',
      fonte: 'grade-local',
      gradeVersao: '2025-v1',
    });
    expect(project.geoid.fallback).toBeUndefined();
  });

  it('projeto misto grava fonte mixed, omite gradeVersao divergente e marca fallback', () => {
    const api2025: HgeoResult = { ...current2025, geoid_fonte: 'api', grade_versao: '2025' };
    const fallbackLocal: HgeoResult = { ...local2025, geoid_fallback: true };

    const project = buildProject([api2025, fallbackLocal]);

    expect(project.geoid.modelo).toBe('hgeoHNOR2025_SANTANA');
    expect(project.geoid.fonte).toBe('mixed');
    expect(project.geoid.gradeVersao).toBeUndefined();
    expect(project.geoid.fallback).toBe(true);
  });

  it('projeto v2 misto faz round-trip preservando fonte mixed e fallback', () => {
    const api2025: HgeoResult = { ...current2025, geoid_fonte: 'api', grade_versao: '2025' };
    const fallbackLocal: HgeoResult = { ...local2025, geoid_fallback: true };

    const parsed = parseProjectDocument(JSON.stringify(buildProject([api2025, fallbackLocal])));

    expect(parsed.geoid.fonte).toBe('mixed');
    expect(parsed.geoid.gradeVersao).toBeUndefined();
    expect(parsed.geoid.fallback).toBe(true);
  });

  it('projeto v1 antigo abre sem erro e mantém os resultados', () => {
    const results = parseProjectFile(V1_PROJECT);

    expect(results).toHaveLength(1);
    expect(results[0].modelo).toBe('hgeoHNOR2020_IMBITUBA');
    expect(results[0].lat).toBe('-23.5505');
    expect(results[0].geoid_fonte).toBeUndefined();
    expect(results[0].grade_versao).toBeUndefined();

    const document = parseProjectDocument(V1_PROJECT);
    expect(document.version).toBe(2);
    expect(document.geoid).toEqual({ modelo: 'hgeoHNOR2020_IMBITUBA', versao: '2020' });
    expect(document.savedAt).toBe('2026-10-01T12:00:00.000Z');
  });

  it('projeto v2 faz round-trip export → parse preservando geoid e modelo', () => {
    const exported = JSON.stringify(buildProject([current2025, legacy2020]));
    const parsed = parseProjectDocument(exported);

    expect(parsed.version).toBe(2);
    expect(parsed.geoid).toEqual({ modelo: 'hgeoHNOR2025_SANTANA', versao: '2025' });
    expect(parsed.results.map((r) => r.modelo)).toEqual(['hgeoHNOR2025_SANTANA', 'hgeoHNOR2020_IMBITUBA']);
  });

  it('projeto v2 preserva fonte/gradeVersao da grade local no round-trip', () => {
    const parsed = parseProjectDocument(JSON.stringify(buildProject([local2025])));

    expect(parsed.geoid).toEqual({
      modelo: 'hgeoHNOR2025_SANTANA',
      versao: '2025',
      fonte: 'grade-local',
      gradeVersao: '2025-v1',
    });
    expect(parsed.results[0].geoid_fonte).toBe('grade-local');
    expect(parsed.results[0].grade_versao).toBe('2025-v1');
  });

  it('rejeita arquivo que não é projeto e versão desconhecida', () => {
    expect(() => parseProjectFile(JSON.stringify({ app: 'outro', results: [] }))).toThrow();
    expect(() => parseProjectFile(JSON.stringify({ app: 'geoalt', version: 3, results: [] }))).toThrow();
    expect(() => parseProjectFile(JSON.stringify({ app: 'geoalt', version: 2, results: 'x' }))).toThrow();
  });

  it('resultados fora do contrato mínimo não derrubam a leitura do projeto', () => {
    // Arquivo adulterado: `[1]` quebraria a UI antes da guarda.
    expect(() => parseProjectFile(JSON.stringify({ app: 'geoalt', version: 2, results: [1] }))).toThrow(
      /resultados válidos/
    );

    // Misturado: itens válidos sobrevivem, inválidos são descartados.
    const mixed = JSON.stringify({ app: 'geoalt', version: 2, results: [1, current2025, { lat: 'x' }] });
    const results = parseProjectFile(mixed);
    expect(results).toHaveLength(1);
    expect(results[0].modelo).toBe('hgeoHNOR2025_SANTANA');
  });

  it('projeto legitimamente vazio continua abrindo', () => {
    expect(parseProjectFile(JSON.stringify({ app: 'geoalt', version: 2, results: [] }))).toEqual([]);
  });
});

describe('hash de compartilhamento — v2 com leitura v1', () => {
  it('hash v1 continua legível', async () => {
    const hash = `#p=${encodeURIComponent(JSON.stringify({ app: 'geoalt', v: 1, results: [legacy2020] }))}`;

    await expect(readShareHash(hash)).resolves.toEqual([legacy2020]);
  });

  it('buildShareHash v2 faz round-trip (com ou sem compressão)', async () => {
    const hash = await buildShareHash([current2025]);

    expect(hash.startsWith('#p')).toBe(true);
    await expect(readShareHash(hash)).resolves.toEqual([current2025]);
  });

  it('v2 sem compressão carrega o geoid junto dos resultados', async () => {
    const results = [current2025];
    const hash = await buildShareHash(results);
    const raw: unknown = JSON.parse(decodeURIComponent(hash.replace(/^#p[gl]?=/, '')));
    const json = raw as {
      app: string;
      v: number;
      geoid: { modelo: string; versao: string | null };
      results: HgeoResult[];
    };

    expect(json).toMatchObject({ app: 'geoalt', v: 2, geoid: { modelo: 'hgeoHNOR2025_SANTANA' } });
    expect(json.results).toEqual(results);
  });

  it('payload grande sobrevive ao round-trip (comprimido ou não)', async () => {
    const many: HgeoResult[] = Array.from({ length: 20 }, (_, i) => ({
      ...current2025,
      lat: `-23.${5000 + i}`,
      h: 700 + i,
      H: 703 + i,
    }));

    const hash = await buildShareHash(many);
    const restored = await readShareHash(hash);

    expect(restored).toEqual(many);
  });

  it('rejeita hash de versão desconhecida e hash inválido', async () => {
    const badVersion = `#p=${encodeURIComponent(JSON.stringify({ app: 'geoalt', v: 3, results: [legacy2020] }))}`;

    await expect(readShareHash(badVersion)).resolves.toBeNull();
    await expect(readShareHash('#p=%%%')).resolves.toBeNull();
    await expect(readShareHash('#nada')).resolves.toBeNull();
  });

  it('itens inválidos no hash são descartados na leitura', async () => {
    const hash = `#p=${encodeURIComponent(JSON.stringify({ app: 'geoalt', v: 2, results: [1, current2025] }))}`;

    await expect(readShareHash(hash)).resolves.toEqual([current2025]);
  });
});
