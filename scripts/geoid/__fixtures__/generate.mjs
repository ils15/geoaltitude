#!/usr/bin/env node
/* global Buffer, URL, console -- gerador de fixtures roda no Node, nunca no bundle */
/**
 * Gera os fixtures sintéticos dos adapters S6.
 *
 * Cada fixture é construído a partir do layout documentado no adapter
 * correspondente. Rodar de novo produz bytes idênticos (sem relógio nem
 * aleatoriedade), o que mantém o fixture auditável:
 *
 *   node scripts/geoid/__fixtures__/generate.mjs
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('./', import.meta.url));

/* ------------------------------------------------------------------ */
/* IBGE ASCII — registro fixo de 36 B                                  */
/* ------------------------------------------------------------------ */

function ibgeRecord(lon, lat, value) {
  const lonField = lon.toFixed(6).padStart(12);
  const latField = lat.toFixed(6).padStart(12);
  const valueField = value.toFixed(4).padStart(10);
  return `${lonField}${latField}${valueField}\r\n`;
}

function ibgeGrid({ latsNorthToSouth, lonsWestToEast, valueAt, sigmaAt }) {
  let factor = '';
  let sigma = '';
  for (const lat of latsNorthToSouth) {
    for (const lon of lonsWestToEast) {
      factor += ibgeRecord(lon, lat, valueAt(lat, lon));
      if (sigmaAt) sigma += ibgeRecord(lon, lat, sigmaAt(lat, lon));
    }
  }
  return { factor, sigma };
}

function writeIbgeFixtures() {
  const spLats = [-23.458333, -23.541667, -23.625, -23.708333];
  const spLons = [313.291667, 313.375, 313.458333, 313.541667];
  const sp = ibgeGrid({
    latsNorthToSouth: spLats,
    lonsWestToEast: spLons,
    valueAt: (lat, lon) => (lat === -23.541667 && lon === 313.375 ? -3.069 : -3),
    sigmaAt: (lat, lon) => (lat === -23.541667 && lon === 313.375 ? 0.064 : 0.06),
  });
  writeFileSync(join(DIR, 'ibge-sp-tiny.txt'), sp.factor, 'latin1');
  writeFileSync(join(DIR, 'ibge-sp-tiny-sigma.txt'), sp.sigma, 'latin1');

  const macapaLats = [0.125, 0.041667, -0.041667];
  const macapaLons = [308.875, 308.958333, 309.041667];
  const macapa = ibgeGrid({
    latsNorthToSouth: macapaLats,
    lonsWestToEast: macapaLons,
    valueAt: (lat, lon) => (lat === 0.041667 && lon === 308.958333 ? -22.963 : -22.9),
  });
  writeFileSync(join(DIR, 'ibge-macapa-tiny.txt'), macapa.factor, 'latin1');
}

/* ------------------------------------------------------------------ */
/* NGS binário — 44 B de cabeçalho + f32 LE                            */
/* ------------------------------------------------------------------ */

function writeNgsFixture() {
  const nrows = 4;
  const ncols = 3;
  const nodes = nrows * ncols;
  const buffer = Buffer.alloc(44 + nodes * 4);
  buffer.writeDoubleLE(-10, 0); // SLAT
  buffer.writeDoubleLE(-60, 8); // SLON
  buffer.writeDoubleLE(0.5, 16); // DLAT
  buffer.writeDoubleLE(0.25, 24); // DLON
  buffer.writeInt32LE(nrows, 32);
  buffer.writeInt32LE(ncols, 36);
  buffer.writeInt32LE(1, 40); // IKIND = float32
  for (let node = 0; node < nodes; node += 1) {
    buffer.writeFloatLE(Math.fround(-1 + node * 0.1), 44 + node * 4);
  }
  writeFileSync(join(DIR, 'ngs-tiny.bin'), buffer);
}

/* ------------------------------------------------------------------ */
/* NTv2/GSB — 11 registros de 16 B por cabeçalho                       */
/* ------------------------------------------------------------------ */

function recordInt(label, value) {
  const buffer = Buffer.alloc(16);
  buffer.write(label.padEnd(8, ' '), 0, 8, 'latin1');
  buffer.writeInt32LE(value, 8);
  return buffer;
}

function recordDouble(label, value) {
  const buffer = Buffer.alloc(16);
  buffer.write(label.padEnd(8, ' '), 0, 8, 'latin1');
  buffer.writeDoubleLE(value, 8);
  return buffer;
}

function recordText(label, text) {
  const buffer = Buffer.alloc(16);
  buffer.write(label.padEnd(8, ' '), 0, 8, 'latin1');
  buffer.write(String(text).padEnd(8, ' '), 8, 8, 'latin1');
  return buffer;
}

function ntv2Records({ rows, cols, eLong, wLong, error }) {
  const header = [
    recordInt('NUM_OREC', 11),
    recordInt('NUM_SREC', 11),
    recordInt('NUM_FILE', 1),
    recordText('GS_TYPE', 'SECONDS'),
    recordText('VERSION', '1.0'),
    recordText('SYSTEM_F', 'TEST'),
    recordText('SYSTEM_T', 'TEST'),
    recordDouble('MAJOR_F', 6378137),
    recordDouble('MINOR_F', 6356752.314),
    recordDouble('MAJOR_T', 6378137),
    recordDouble('MINOR_T', 6356752.314),
  ];
  const subgrid = [
    recordText('SUB_NAME', 'TEST'),
    recordText('PARENT', 'NONE'),
    recordText('CREATED', '01012026'),
    recordText('UPDATED', '01012026'),
    recordDouble('S_LAT', -7200), // -2°
    recordDouble('N_LAT', 0), // 0°
    recordDouble('E_LONG', eLong), // leste positivo: 2°; oeste positivo: -2°
    recordDouble('W_LONG', wLong),
    recordDouble('LAT_INC', 3600), // 1°
    recordDouble('LONG_INC', 3600), // 1°
    recordInt('GS_COUNT', rows * cols),
  ];
  const data = [];
  for (let fileRow = 0; fileRow < rows; fileRow += 1) {
    for (let fileCol = 0; fileCol < cols; fileCol += 1) {
      // Arquivo: linha 0 = sul, coluna 0 = leste; nosso grid é oeste→leste.
      const col = cols - 1 - fileCol;
      const latShift = 1 + fileRow * cols + col;
      const node = Buffer.alloc(16);
      node.writeFloatLE(latShift, 0);
      node.writeFloatLE(0, 4);
      node.writeFloatLE(error, 8);
      node.writeFloatLE(0, 12);
      data.push(node);
    }
  }
  return Buffer.concat([...header, ...subgrid, ...data]);
}

function writeNtv2Fixture() {
  const rows = 3;
  const cols = 3;
  // Fixture canônico: leste positivo (E_LONG=2°, W_LONG=0°), band em segundos.
  writeFileSync(join(DIR, 'ntv2-tiny.gsb'), ntv2Records({ rows, cols, eLong: 7200, wLong: 0, error: 0.01 }));
  // Mesma grade física 0°..2°E escrita em oeste positivo (E_LONG=-2°, W_LONG=0°).
  writeFileSync(join(DIR, 'ntv2-west-tiny.gsb'), ntv2Records({ rows, cols, eLong: -7200, wLong: 0, error: 0.01 }));
  // Mesma grade com o band já em metros (`meta.ntv2.unit='metre'`), sem σ.
  writeFileSync(join(DIR, 'ntv2-metre-tiny.gsb'), ntv2Records({ rows, cols, eLong: 7200, wLong: 0, error: 0 }));
}

/* ------------------------------------------------------------------ */
/* BYN texto — 3×3 em modo nó (lat lon valor)                          */
/* ------------------------------------------------------------------ */

function writeBynFixture() {
  const lines = ['3 3', '-1 0 16', '-1 1 17', '-1 2 18', '0 0 13', '0 1 14', '0 2 15', '1 0 10', '1 1 11', '1 2 12'];
  writeFileSync(join(DIR, 'byn-tiny.byn'), `${lines.join('\n')}\n`, 'latin1');

  // Variante binária oficial: 80 B de cabeçalho + 3×3 int32, norte→sul.
  const nrows = 3;
  const ncols = 3;
  const buffer = Buffer.alloc(80 + nrows * ncols * 4);
  buffer.writeInt32LE(0, 0); // South (arcsec)
  buffer.writeInt32LE(7200, 4); // North (2°)
  buffer.writeInt32LE(0, 8); // West
  buffer.writeInt32LE(7200, 12); // East (2°)
  buffer.writeInt16LE(3600, 16); // DLat (1°)
  buffer.writeInt16LE(3600, 18); // DLon (1°)
  buffer.writeInt16LE(0, 20); // Global
  buffer.writeInt16LE(1, 22); // Type = ellipsoid-potential separation
  buffer.writeDoubleLE(1, 24); // Factor
  buffer.writeInt16LE(4, 32); // SizeOf = int32
  buffer.writeInt16LE(2, 34); // VDatum
  buffer.writeInt16LE(0, 40); // Data
  buffer.writeInt16LE(0, 42); // SubType
  buffer.writeInt16LE(1, 44); // Datum
  buffer.writeInt16LE(0, 46); // Ellipsoid
  buffer.writeInt16LE(1, 48); // ByteOrder = little
  buffer.writeInt16LE(0, 50); // Scale
  for (let fileRow = 0; fileRow < nrows; fileRow += 1) {
    for (let col = 0; col < ncols; col += 1) {
      // Norte→sul: linha 0 do arquivo = norte, valores 7..9.
      const value = (nrows - 1 - fileRow) * ncols + col + 1;
      buffer.writeInt32LE(value, 80 + (fileRow * ncols + col) * 4);
    }
  }
  writeFileSync(join(DIR, 'byn-tiny.bin'), buffer);
}

/* ------------------------------------------------------------------ */
/* GTX — 40 B big-endian + f32 BE                                      */
/* ------------------------------------------------------------------ */

function writeGtxFixture() {
  const nrows = 3;
  const ncols = 3;
  const buffer = Buffer.alloc(40 + nrows * ncols * 4);
  buffer.writeDoubleBE(-1, 0); // lat0
  buffer.writeDoubleBE(0, 8); // lon0
  buffer.writeDoubleBE(1, 16); // dlat
  buffer.writeDoubleBE(1, 24); // dlon
  buffer.writeInt32BE(nrows, 32);
  buffer.writeInt32BE(ncols, 36);
  for (let node = 0; node < nrows * ncols; node += 1) {
    buffer.writeFloatBE(node + 1, 40 + node * 4);
  }
  writeFileSync(join(DIR, 'gtx-tiny.gtx'), buffer);
}

/* ------------------------------------------------------------------ */
/* ISG ASCII simples — cabeçalho de 6 campos + lat lon valor           */
/* ------------------------------------------------------------------ */

function writeIsgFixture() {
  const lines = ['-1 0 1 1 3 3'];
  for (let lat = -1; lat <= 1; lat += 1) {
    for (let lon = 0; lon <= 2; lon += 1) {
      lines.push(`${lat} ${lon} ${(lat + 1) * 3 + lon + 1}`);
    }
  }
  writeFileSync(join(DIR, 'isg-tiny.txt'), `${lines.join('\n')}\n`, 'latin1');
}

/* ------------------------------------------------------------------ */
/* LINZ `.sid` ASCII — nrows ncols lat0 lon0 dlat dlon (passos em arcmin) */
/* ------------------------------------------------------------------ */

function writeLinzFixture() {
  // 3 linhas (norte→sul) × 5 colunas de 30′: 179°E, 179,5°E, 180°E, 179,5°W,
  // 179°W. A coluna 2 é a mesma longitude física que -180: uma única coluna.
  const values = Array.from({ length: 3 * 5 }, (_, index) => index + 1);
  const lines = [' 3 5 -10.0000 179.0000 30.00 30.00'];
  // 10 por linha, como o arquivo oficial; a quebra não tem significado.
  for (let index = 0; index < values.length; index += 10) {
    lines.push(`  ${values.slice(index, index + 10).join(' ')}`);
  }
  writeFileSync(join(DIR, 'linz-tiny.sid'), `${lines.join('\n')}\n`, 'latin1');
}

writeIbgeFixtures();
writeNgsFixture();
writeNtv2Fixture();
writeBynFixture();
writeGtxFixture();
writeIsgFixture();
writeLinzFixture();

console.log(`fixtures gerados em ${DIR}`);
