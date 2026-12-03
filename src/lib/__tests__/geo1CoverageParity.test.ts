/**
 * Gate raster S4/S5 — cobertura GEO1 × HG25 no retângulo SANT.
 *
 * O defeito medido antes da correção: `targetFor` aceitava o retângulo SANT sem
 * consultar o polígono Santana, devolvendo ζ de SANT em 833/627.264 pontos do
 * halo (até ~0,057° do polígono), onde o HG25 devolve `null`.
 *
 * O teste varre lat/lon em passo 0,01° e exige **0 divergências** de
 * `null`-ness. O polígono deve vir da string table do `.geo1`; sem ele, a
 * varredura falha com o primeiro ponto do halo.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseHgeohnorGrid } from '../hgeohnor2025Grid';
import { parseGeo1Grid } from '../geo1Grid';

const LEGACY_PATH = 'public/geoid/hgeohnor2025-v1.bin';
const GEO1_PATH = 'public/geoid/br-hgeohnor2025-v1.geo1';
const MODEL_ID = 'hgeohnor2025';
const STEP_DEG = 0.01;
const EXPECTED_POINTS = 627264;

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

const legacy = parseHgeohnorGrid(toArrayBuffer(readFileSync(LEGACY_PATH)));
const geo1 = parseGeo1Grid(toArrayBuffer(readFileSync(GEO1_PATH)));
const sant = geo1.grids.find((grid) => grid.id === 'SANT');
if (!sant) throw new Error('GEO1 sem a grade SANT.');

describe('GEO1 — cobertura do polígono Santana (gate raster 0,01°)', () => {
  it('expõe o polígono da string table na grade e no modelo', () => {
    expect(geo1.strings.some((text) => text.startsWith('poligono-santana='))).toBe(true);
    expect(sant.polygon).not.toBeNull();
    expect(geo1.polygon(MODEL_ID)).not.toBeNull();
    expect(geo1.polygon(MODEL_ID)?.ring.length).toBe(legacy.polygon.length);
  });

  it(`varre ${EXPECTED_POINTS} pontos sem divergência de cobertura`, () => {
    const lat0 = sant.lat0;
    const lon0 = sant.lon0;
    const maxLat = lat0 + (sant.height - 1) * sant.latStep;
    const maxLon = lon0 + (sant.width - 1) * sant.lonStep;
    const latCount = Math.floor((maxLat - lat0) / STEP_DEG + 1e-9) + 1;
    const lonCount = Math.floor((maxLon - lon0) / STEP_DEG + 1e-9) + 1;

    let total = 0;
    const diffs: Array<{ lat: number; lon: number; hg25: boolean; geo1: boolean }> = [];

    for (let row = 0; row < latCount; row += 1) {
      const lat = lat0 + row * STEP_DEG;
      for (let col = 0; col < lonCount; col += 1) {
        const lon = lon0 + col * STEP_DEG;
        total += 1;
        const legacyCovered = legacy.sample(lat, lon) !== null;
        const geo1Covered = geo1.sample(MODEL_ID, lat, lon) !== null;
        if (legacyCovered !== geo1Covered && diffs.length < 10) {
          diffs.push({
            lat: Number(lat.toFixed(6)),
            lon: Number(lon.toFixed(6)),
            hg25: legacyCovered,
            geo1: geo1Covered,
          });
        }
      }
    }

    expect(total).toBe(EXPECTED_POINTS);
    expect(diffs, `divergências de cobertura: ${JSON.stringify(diffs)}`).toEqual([]);
  });

  it('halo conhecido (-1,658 / -53,078) não inventa ζ SANT', () => {
    expect(legacy.sample(-1.658, -53.078)).toBeNull();
    expect(geo1.sample(MODEL_ID, -1.658, -53.078)).toBeNull();
    expect(geo1.coverage(MODEL_ID, -1.658, -53.078)).toBe(false);
  });
});
