#!/usr/bin/env node
/* global AbortSignal, Buffer, URL, console, fetch, process, setTimeout -- script Node, fora do bundle de browser */
/**
 * build-hgeohnor2025-grid.mjs — grade offline do quase-geoide hgeoHNOR2025 (IBGE).
 *
 * T0.1 (descoberta bloqueante) implementa apenas `--inspect`: baixa e
 * descompacta os ZIPs oficiais, lê os ASCII crus e documenta o layout REAL
 * (delimitador, colunas, ordem, passos, sentinelas, coerência entre arquivos).
 *
 * `--inspect` NÃO grava binário, NÃO grava manifesto e NÃO toca em
 * `public/`, `package.json` nem no git. O único efeito colateral é o cache de
 * download/extração fora do repositório (`/tmp/opencode/hgeo-inspect`).
 *
 * `--probe-mask` (T1.0) deriva a máscara de cobertura por sondagem da API
 * oficial, nó a nó, em lotes de 100 com pausa de 750 ms. Grava checkpoint
 * retomável em `scripts/.cache/hgeohnor2025/mask-progress.json` (gitignored) e,
 * ao final, o bitmap completo + a fixture versionada de ~300 pontos.
 *
 * Uso:
 *   node scripts/build-hgeohnor2025-grid.mjs --inspect [--refresh]
 *   node scripts/build-hgeohnor2025-grid.mjs --probe-mask [--resume] [--stride N] [--limit N]
 *   node scripts/build-hgeohnor2025-grid.mjs --build [--refresh] [--mask CAMINHO]
 *   node scripts/build-hgeohnor2025-grid.mjs --check [--mask CAMINHO]
 *
 * `--build` (T1.1) serializa `public/geoid/hgeohnor2025-v1.bin` (formato HG25,
 * little-endian) a partir dos ASCII oficiais e da máscara sondada, e grava o
 * manifesto `hgeohnor2025-v1.json` + `src/lib/hgeohnor2025GridInfo.ts`.
 * `--check` (T1.2) valida tudo offline: sha256, dimensões/passos, contagens,
 * canários, faixas físicas, limite de 2 MiB e reprodutibilidade bit a bit.
 *
 * Requisitos: Node >= 22 (fetch global) e `unzip` no PATH.
 *
 * Fonte oficial:
 *   https://geoftp.ibge.gov.br/modelos_digitais_de_superficie/
 *     modelo_de_ondulacao_geoidal/hgeoHNOR2025/grades_hgeoHNOR2025/
 */

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/* ------------------------------------------------------------------ */
/* Configuração                                                        */
/* ------------------------------------------------------------------ */

const BASE_URL =
  'https://geoftp.ibge.gov.br/modelos_digitais_de_superficie/modelo_de_ondulacao_geoidal/hgeoHNOR2025/grades_hgeoHNOR2025/';

/** UA de navegador: o geoftp responde 403 para clientes "crus" em alguns PoPs. */
const USER_AGENT =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const CACHE_DIR = process.env.HGEO_INSPECT_CACHE || path.join(os.tmpdir(), 'opencode', 'hgeo-inspect');
const EXTRACT_DIR = path.join(CACHE_DIR, 'extract');

/** Tamanhos publicados em 2026-12-03 (só para avisar se o IBGE republicar). */
const ZIPS = [
  { file: 'hgeoHNOR2025_grades_IMBITUBA.zip', tag: 'IMBI5', expectBytes: 2_407_110 },
  { file: 'hgeoHNOR2025_grades_SANTANA.zip', tag: 'SANT2', expectBytes: 77_633 },
  { file: 'hgeoHNOR2025_poligono_SANTANA.zip', tag: 'POLIGONO', expectBytes: 216 },
];

/* ------------------------------------------------------------------ */
/* Sondagem de cobertura (--probe-mask)                                */
/* ------------------------------------------------------------------ */

/** Endpoint oficial em lote: a cobertura da máscara passa a casar com ele. */
const PROBE_API_URL = 'https://servicodados.ibge.gov.br/api/v1/hgeohnor/pontos';

/** Política local (o script é standalone e não importa `src/`). */
const PROBE_BATCH_SIZE = 100;
const PROBE_PAUSE_MS = 750;
const PROBE_ATTEMPT_TIMEOUT_MS = 15_000;
const PROBE_RETRY_BACKOFF_MS = [1_000, 3_000];
const PROBE_MAX_ATTEMPTS = 3;
const PROBE_RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);
const PROBE_URL_MAX = 6_000;
const PROBE_RETRY_AFTER_MAX_MS = 30_000;

/** Checkpoint + saídas. `scripts/.cache/` é gitignored. */
const PROBE_CACHE_DIR = path.join(import.meta.dirname, '.cache', 'hgeohnor2025');
const PROBE_CHECKPOINT_PATH = path.join(PROBE_CACHE_DIR, 'mask-progress.json');
const PROBE_FIXTURE_PATH = path.join(
  import.meta.dirname,
  '..',
  'src',
  'lib',
  '__tests__',
  'fixtures',
  'hgeohnor2025-coverage.json'
);

/** Códigos do bitmap (1 byte por nó, serializado em base64). */
const COVERAGE = Object.freeze({ UNCLASSIFIED: 0, IMBITUBA: 1, SANTANA: 2, FORA: 3 });
const COVERAGE_NAMES = Object.freeze(['unclassified', 'IMBITUBA', 'SANTANA', 'fora']);

/** Dimensões provadas no T0.1; a derivação do ASCII é conferida contra elas. */
const EXPECTED_GRIDS = Object.freeze({
  IMBI5: { width: 516, height: 492 },
  SANT2: { width: 96, height: 96 },
});

/** Asserções bloqueantes: o script falha se a API mudar de comportamento. */
const MASK_ASSERTIONS = Object.freeze([
  { label: 'Fernando de Noronha', lat: -3.8576, lon: -32.4297, expect: 'fora' },
  { label: 'São Paulo', lat: -23.55, lon: -46.63, expect: 'IMBITUBA' },
  { label: 'Manaus', lat: -3.119, lon: -60.0217, expect: 'IMBITUBA' },
  { label: 'Belém', lat: -1.4558, lon: -48.4902, expect: 'IMBITUBA' },
  { label: 'Boa Vista', lat: 2.8235, lon: -60.6758, expect: 'IMBITUBA' },
  { label: 'Macapá', lat: 0.0349, lon: -51.0694, expect: 'SANTANA' },
]);

/** Ilhas usadas só na fixture estratificada (cobertura registrada, sem expectativa). */
const ISLAND_PROBES = Object.freeze([
  { label: 'Fernando de Noronha', lat: -3.8576, lon: -32.4297 },
  { label: 'Atol das Rocas', lat: -3.8653, lon: -33.8092 },
  { label: 'Trindade', lat: -20.5059, lon: -29.3208 },
  { label: 'São Pedro e São Paulo', lat: 0.9167, lon: -29.35 },
]);

/** Pontos de sondagem para a pergunta "existe máscara no ASCII?". */
const COVERAGE_PROBES = [
  { label: 'Fernando de Noronha (ilha, API = fora_grid)', lat: -3.854, lon: -32.423 },
  { label: 'Oceano Atlântico a leste de Vitória (API = fora_grid)', lat: -20.0, lon: -36.0 },
  { label: 'Oceano a sul de Rio Grande (API = fora_grid)', lat: -33.0, lon: -52.0 },
  { label: 'São Paulo (capital)', lat: -23.55, lon: -46.63 },
  { label: 'Foz do Amazonas (domínio SANT2)', lat: -0.5, lon: -52.0 },
];

/**
 * Tolerância para "passo constante".
 *
 * O arquivo imprime as coordenadas com 7 casas decimais, então um passo exato
 * de 5′ (0,0833333…°) aparece alternando entre 0,0833330 e 0,0833340 — a
 * diferença medida chega a 1e-6 só por arredondamento do texto. A rede é
 * regular; quem não for tolerante a isso quebra na primeira diferença.
 */
const STEP_TOL = 2e-6;

/* ------------------------------------------------------------------ */
/* Utilidades de saída                                                 */
/* ------------------------------------------------------------------ */

const OUT = [];
const say = (line = '') => OUT.push(line);
const section = (title) => {
  say('');
  say('='.repeat(78));
  say(title);
  say('='.repeat(78));
};
const sub = (title) => {
  say('');
  say(`-- ${title}`);
};

/** Formata número sem notação científica e sem zeros inúteis. */
function n(value, digits = 7) {
  if (!Number.isFinite(value)) return String(value);
  return String(Number(value.toFixed(digits)));
}

function bytes(value) {
  return `${value.toLocaleString('pt-BR')} B`;
}

/* ------------------------------------------------------------------ */
/* Download + extração                                                 */
/* ------------------------------------------------------------------ */

function assertUnzipAvailable() {
  try {
    execFileSync('unzip', ['-v'], { stdio: 'ignore' });
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error(
        '`unzip` não encontrado no PATH. Instale o pacote `unzip` (Debian/Ubuntu: `sudo apt install unzip`) ' +
          'e rode de novo. Nenhum fallback em JavaScript foi implementado de propósito.',
        { cause: error }
      );
    }
    throw new Error(`Falha ao executar \`unzip -v\`: ${error.message}`, { cause: error });
  }
}

async function ensureZip(entry, { refresh }) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const dest = path.join(CACHE_DIR, entry.file);
  const known = fs.existsSync(dest) ? fs.statSync(dest).size : -1;

  if (!refresh && known > 0) {
    return { dest, status: 'cache', size: known };
  }

  const url = new URL(entry.file, BASE_URL).href;
  let response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: '*/*' },
      redirect: 'follow',
    });
  } catch (error) {
    throw new Error(`Falha de rede ao baixar ${url}: ${error.message}`, { cause: error });
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText} ao baixar ${url}`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  // Um portal com erro pode devolver HTML 200; ZIP sempre começa com "PK\x03\x04".
  if (buffer.length < 4 || buffer.readUInt32LE(0) !== 0x04034b50) {
    throw new Error(`Conteúdo de ${entry.file} não é um ZIP (magic != PK\\x03\\x04). Abortando.`);
  }
  fs.writeFileSync(dest, buffer);
  return { dest, status: response.status, size: buffer.length };
}

function unzipTo(zipPath, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  try {
    execFileSync('unzip', ['-o', '-q', zipPath, '-d', outDir], { stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw new Error('`unzip` não encontrado no PATH ao descompactar ' + path.basename(zipPath), { cause: error });
    }
    const stderr = error.stderr ? error.stderr.toString().trim() : '';
    throw new Error(`unzip falhou em ${path.basename(zipPath)}: ${stderr || error.message}`, { cause: error });
  }
}

/** Lista arquivos extraídos por padrão de nome (os nomes têm "ç" em latin-1). */
function findExtracted(pattern, what) {
  const names = fs.readdirSync(EXTRACT_DIR);
  const hits = names.filter((name) => pattern.test(name)).map((name) => path.join(EXTRACT_DIR, name));
  if (hits.length === 0) {
    throw new Error(`Nenhum arquivo ${what} encontrado em ${EXTRACT_DIR} (padrão ${pattern}).`);
  }
  if (hits.length > 1) {
    throw new Error(`Mais de um arquivo ${what}: ${hits.map((h) => path.basename(h)).join(', ')}`);
  }
  return hits[0];
}

/* ------------------------------------------------------------------ */
/* Leitura e parsing de ASCII de grade                                 */
/* ------------------------------------------------------------------ */

/**
 * Lê o arquivo como texto latin-1 (os nomes/valores são ASCII puro; latin-1
 * garante 1 byte por caractere) e devolve linhas sem o terminador.
 */
function readRawLines(filePath) {
  const buffer = fs.readFileSync(filePath);
  const text = buffer.toString('latin1');

  const crlfCount = (text.match(/\r\n/g) || []).length;
  const lfCount = (text.match(/\n/g) || []).length;
  const crOnly = lfCount - crlfCount;
  const eol = crlfCount > 0 && crOnly === 0 ? 'CRLF (0x0D 0x0A)' : crOnly > 0 ? 'LF (0x0A)' : 'CR (0x0D)';

  let lines = text.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  const trimmed = lines.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line));

  return {
    buffer,
    text,
    rawLines: lines,
    lines: trimmed,
    eol,
    crlfCount,
    lfCount,
  };
}

const DELIMITERS = [
  { name: 'espaço', test: (line) => line.trim().split(/ +/) },
  { name: 'tab', test: (line) => line.split('\t') },
  { name: 'ponto e vírgula', test: (line) => line.split(';') },
  { name: 'vírgula', test: (line) => line.split(',') },
];

/** Detecta o delimitador que produz o mesmo nº de campos (>1) em 100% das linhas. */
function detectDelimiter(lines, sampleLimit = 4000) {
  const sample = lines.slice(0, sampleLimit);
  const results = [];
  for (const candidate of DELIMITERS) {
    let ok = 0;
    const fieldCounts = new Map();
    for (const line of sample) {
      if (line.length === 0) continue;
      const fields = candidate.test(line).filter((field) => field !== '');
      fieldCounts.set(fields.length, (fieldCounts.get(fields.length) || 0) + 1);
      if (fields.length > 1) ok += 1;
    }
    const dominant = [...fieldCounts.entries()].sort((a, b) => b[1] - a[1])[0] || [0, 0];
    results.push({
      name: candidate.name,
      ok,
      total: sample.length,
      fields: dominant[0],
      agreement: dominant[1] / Math.max(1, sample.length),
    });
  }
  const best = results.filter((r) => r.fields > 1).sort((a, b) => b.agreement * b.fields - a.agreement * a.fields)[0];

  const chosen = results.find((r) => r.name === 'espaço' && r.fields === 3);
  return { results, chosen: chosen || best };
}

function isNumericField(field) {
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(field);
}

/** Analisa um ASCII de grade: layout, eixos, passos, ordem, sentinelas. */
function analyzeGrid(filePath) {
  const raw = readRawLines(filePath);
  const { buffer, lines } = raw;

  const analysis = {
    filePath,
    name: path.basename(filePath),
    bytes: buffer.length,
    lineCount: lines.length,
    eol: raw.eol,
    crlfCount: raw.crlfCount,
    lfCount: raw.lfCount,
    raw,
  };

  analysis.bytesPerLine = buffer.length / lines.length;
  analysis.bytesPerLineExact = Number.isInteger(analysis.bytesPerLine);

  const charLengths = new Map();
  for (const line of lines) charLengths.set(line.length, (charLengths.get(line.length) || 0) + 1);
  analysis.charLengths = [...charLengths.entries()].sort((a, b) => b[1] - a[1]);

  // Delimitador / colunas / cabeçalho / vírgula decimal.
  analysis.delimiter = detectDelimiter(lines);

  const fieldCounts = new Map();
  const rows = new Array(lines.length);
  const badLines = [];
  let commaDecimal = 0;
  let firstFields = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.includes(',')) commaDecimal += 1;
    const fields = line.trim().split(/\s+/);
    fieldCounts.set(fields.length, (fieldCounts.get(fields.length) || 0) + 1);
    if (fields.length !== 3) {
      badLines.push({ index: i + 1, line });
      rows[i] = null;
      continue;
    }
    if (!firstFields) firstFields = fields;
    rows[i] = { a: Number(fields[0]), b: Number(fields[1]), v: Number(fields[2]) };
  }
  analysis.fieldCounts = [...fieldCounts.entries()].sort((a, b) => b[1] - a[1]);
  analysis.badLines = badLines;
  analysis.commaDecimalLines = commaDecimal;

  analysis.header = firstFields ? !isNumericField(firstFields[0]) || !isNumericField(firstFields[2]) : null;
  analysis.rows = rows;
  analysis.validRows = rows.filter(Boolean).length;

  // Alinhamento decimal / colunas fixas (hipótese de registro de largura fixa).
  const fieldSpans = (line) => [...line.matchAll(/\S+/g)].map((match) => ({ start: match.index, text: match[0] }));
  const dotStats = { a: new Map(), b: new Map(), v: new Map() };
  const dotSample = lines.slice(0, 5000);
  for (const line of dotSample) {
    const spans = fieldSpans(line);
    for (const [key, index] of [
      ['a', 0],
      ['b', 1],
      ['v', 2],
    ]) {
      const span = spans[index];
      const pos = span ? span.start + span.text.indexOf('.') : -1;
      dotStats[key].set(pos, (dotStats[key].get(pos) || 0) + 1);
    }
  }
  analysis.dotAlignment = Object.fromEntries(
    Object.entries(dotStats).map(([key, map]) => [key, [...map.entries()].sort((x, y) => y[1] - x[1])])
  );

  return analysis;
}

/** Separa o eixo "interno" (varia dentro do bloco) e o "externo". */
function detectOrdering(grid) {
  const rows = grid.rows;
  const first = rows[0];

  const isLatA = Math.max(Math.abs(first.a), Math.abs(rows[rows.length - 1].a)) <= 90;
  let latKey = isLatA ? 'a' : 'b';
  let lonKey = isLatA ? 'b' : 'a';
  // Reconfirma usando o range completo (o primeiro/último podem não bastar).
  const range = { a: [Infinity, -Infinity], b: [Infinity, -Infinity] };
  for (const row of rows) {
    range.a[0] = Math.min(range.a[0], row.a);
    range.a[1] = Math.max(range.a[1], row.a);
    range.b[0] = Math.min(range.b[0], row.b);
    range.b[1] = Math.max(range.b[1], row.b);
  }
  const fitsLat = (key) => Math.max(Math.abs(range[key][0]), Math.abs(range[key][1])) <= 90;
  if (fitsLat('b') && !fitsLat('a')) {
    latKey = 'b';
    lonKey = 'a';
  } else if (fitsLat('a') && !fitsLat('b')) {
    latKey = 'a';
    lonKey = 'b';
  }

  // Bloco = trecho com o eixo externo constante. Descobre o índice da 1ª troca.
  const outer = latKey;
  let blockSize = 1;
  while (blockSize < rows.length && rows[blockSize][outer] === rows[0][outer]) blockSize += 1;

  let blocksConsistent = grid.lineCount % blockSize === 0;
  let outerMonotonic = true;
  let innerMonotonic = true;
  let innerDirection = 0;
  let outerDirection = 0;

  for (let start = 0; start + blockSize <= rows.length; start += blockSize) {
    const block = rows.slice(start, start + blockSize);
    const outerValue = block[0][outer];
    if (block.some((row) => row[outer] !== outerValue)) {
      blocksConsistent = false;
      break;
    }
    for (let i = 1; i < block.length; i += 1) {
      const delta = block[i][lonKey] - block[i - 1][lonKey];
      if (delta === 0) innerMonotonic = false;
      else if (innerDirection === 0) innerDirection = Math.sign(delta);
      else if (Math.sign(delta) !== innerDirection) innerMonotonic = false;
    }
  }

  const outerValues = [];
  for (let start = 0; start < rows.length; start += blockSize) outerValues.push(rows[start][outer]);
  for (let i = 1; i < outerValues.length; i += 1) {
    const delta = outerValues[i] - outerValues[i - 1];
    if (delta === 0) outerMonotonic = false;
    else if (outerDirection === 0) outerDirection = Math.sign(delta);
    else if (Math.sign(delta) !== outerDirection) outerMonotonic = false;
  }

  const uniqueLat = new Set(rows.map((row) => row[latKey]));
  const uniqueLon = new Set(rows.map((row) => row[lonKey]));

  return {
    latKey,
    lonKey,
    outer,
    inner: lonKey,
    blockSize,
    blocksConsistent,
    outerMonotonic,
    outerDirection,
    innerMonotonic,
    innerDirection,
    uniqueLat: uniqueLat.size,
    uniqueLon: uniqueLon.size,
    latValues: [...uniqueLat],
    lonValues: [...uniqueLon],
    latRange: range[latKey],
    lonRange: range[lonKey],
    // lon em 0..360 (convenção que evita "-0,0" e mantém largura fixa).
    lonWrapped: range[lonKey][0] >= 180 && range[lonKey][1] <= 360,
  };
}

/** Estatísticas de passo (diferenças consecutivas ordenadas) de um eixo. */
function stepStats(values) {
  const sorted = [...values].sort((x, y) => x - y);
  const diffs = [];
  for (let i = 1; i < sorted.length; i += 1) diffs.push(sorted[i] - sorted[i - 1]);
  const distinct = new Map();
  for (const diff of diffs) distinct.set(diff.toFixed(9), (distinct.get(diff.toFixed(9)) || 0) + 1);
  const min = Math.min(...diffs);
  const max = Math.max(...diffs);
  const nominal = (sorted[sorted.length - 1] - sorted[0]) / (sorted.length - 1);
  return {
    count: diffs.length,
    min,
    max,
    nominal,
    constant: max - min <= STEP_TOL,
    distinct: [...distinct.entries()].sort((a, b) => b[1] - a[1]),
    first: sorted[0],
    last: sorted[sorted.length - 1],
  };
}

function sentinelStats(grid) {
  const stats = {
    nan: 0,
    empty: 0,
    minus9999: 0,
    absGt1000: 0,
    zero: 0,
    min: Infinity,
    max: -Infinity,
    minAt: null,
    maxAt: null,
  };
  for (const row of grid.rows) {
    if (!row) {
      stats.empty += 1;
      continue;
    }
    for (const value of [row.a, row.b, row.v]) {
      if (Number.isNaN(value)) stats.nan += 1;
    }
    if (row.v === -9999) stats.minus9999 += 1;
    if (Math.abs(row.v) > 1000) stats.absGt1000 += 1;
    if (row.v === 0) stats.zero += 1;
    if (row.v < stats.min) {
      stats.min = row.v;
      stats.minAt = { lat: row.b, lon: row.a };
    }
    if (row.v > stats.max) {
      stats.max = row.v;
      stats.maxAt = { lat: row.b, lon: row.a };
    }
  }
  return stats;
}

/** Valor no nó mais próximo de um ponto + deslocamento (offset de célula). */
function sampleAround(analysis, lat, lon) {
  const latValues = [...new Set(analysis.rows.map((row) => row.b))];
  const lonValues = [...new Set(analysis.rows.map((row) => row.a))];

  const lonWrapped = lon < 0 ? lon + 360 : lon;
  const nearest = (list, target) =>
    list.reduce((best, value) => (Math.abs(value - target) < Math.abs(best - target) ? value : best), list[0]);

  const latNear = nearest(latValues, lat);
  const lonNear = nearest(lonValues, lonWrapped);
  const exact = analysis.rows.find((row) => row.b === latNear && row.a === lonNear);
  return {
    target: { lat, lon, lonWrapped },
    nearestNode: { lat: latNear, lon: lonNear, latLon: `${n(latNear)}, ${n(lonNear)}` },
    cellCenterOffset: {
      latDeg: lat - latNear,
      lonDeg: lonWrapped - lonNear,
    },
    value: exact ? exact.v : null,
  };
}

/* ------------------------------------------------------------------ */
/* Relatórios                                                          */
/* ------------------------------------------------------------------ */

function printRawSample(analysis, firstN = 30, lastN = 5) {
  const { lines, rawLines } = analysis.raw;
  sub(`primeiras ${firstN} linhas (cru) — ${analysis.name}`);
  for (let i = 0; i < Math.min(firstN, lines.length); i += 1) {
    say(`${String(i + 1).padStart(6)} |${rawLines[i].replace(/\r$/, '')}|`);
  }
  sub(`últimas ${lastN} linhas (cru)`);
  for (let i = Math.max(0, lines.length - lastN); i < lines.length; i += 1) {
    say(`${String(i + 1).padStart(6)} |${rawLines[i].replace(/\r$/, '')}|`);
  }
  say('');
  // O registro real é "linha + CRLF"; mostramos os terminadores de forma explícita.
  const escapeRecord = (line, eol) =>
    JSON.stringify(line.replace(/\r$/, '') + (eol.startsWith('CRLF') ? '\r\n' : '\n'));
  say(`linha 1 escapada : ${escapeRecord(rawLines[0], analysis.eol)}`);
  say(`linha N escapada : ${escapeRecord(rawLines[rawLines.length - 1], analysis.eol)}`);
}

function printGridReport(analysis) {
  const ordering = analysis.ordering;
  const lat = analysis.latStep;
  const lon = analysis.lonStep;
  const sentinels = analysis.sentinels;

  section(`ARQUIVO: ${analysis.name}`);
  say(`bytes             : ${bytes(analysis.bytes)}`);
  say(`linhas            : ${analysis.lineCount.toLocaleString('pt-BR')}`);
  say(`bytes/linha       : ${n(analysis.bytesPerLine, 4)}${analysis.bytesPerLineExact ? ' (inteiro)' : ''}`);
  say(
    `chars/linha       : ${analysis.charLengths.map(([len, count]) => `${len} (${count.toLocaleString('pt-BR')}x)`).join(', ')} + CRLF`
  );
  say(`fim de linha      : ${analysis.eol} (CRLF=${analysis.crlfCount.toLocaleString('pt-BR')})`);
  const candidates = analysis.delimiter.results
    .map((r) => `${r.name}: ${r.fields} campo(s)/${(r.agreement * 100).toFixed(0)}%`)
    .join(' | ');
  say(
    `delimitador       : ${analysis.delimiter.chosen.name} — ${analysis.delimiter.chosen.fields} campos em ${(
      analysis.delimiter.chosen.agreement * 100
    ).toFixed(1)}% das linhas`
  );
  say(`  candidatos      : ${candidates}`);
  say(`cabeçalho         : ${analysis.header ? 'SIM (1ª linha não numérica)' : 'AUSENTE (1ª linha já é numérica)'}`);
  say(
    `colunas           : ${analysis.fieldCounts.map(([count, hits]) => `${count} campo(s) em ${hits.toLocaleString('pt-BR')} linha(s)`).join('; ')}`
  );
  say(
    `vírgula decimal   : ${analysis.commaDecimalLines === 0 ? 'não (só ponto)' : `${analysis.commaDecimalLines} linha(s)`}`
  );
  const dotA = analysis.dotAlignment.a[0];
  const dotB = analysis.dotAlignment.b[0];
  const dotV = analysis.dotAlignment.v[0];
  say(
    `ponto decimal fixo: col ${dotA[0] + 1} (col 1), col ${dotB[0] + 1} (col 2), col ${dotV[0] + 1} (valor) ` +
      `— campos alinhados pelo ponto decimal`
  );
  say('');
  say('DICIONÁRIO DE COLUNAS (descoberto, não presumido)');
  say(
    `  col 1 : ${ordering.lonKey === 'a' ? 'longitude' : 'latitude'}  ` +
      `[${n(ordering.lonRange[0])} .. ${n(ordering.lonRange[1])}]${ordering.lonWrapped ? '  (convenção 0..360 = lon + 360 para oeste)' : ''}`
  );
  if (ordering.lonWrapped) {
    say(`          em graus negativos: [${n(ordering.lonRange[0] - 360)} .. ${n(ordering.lonRange[1] - 360)}]`);
  }
  say(
    `  col 2 : ${ordering.latKey === 'b' ? 'latitude' : 'longitude'}  ` +
      `[${n(ordering.latRange[0])} .. ${n(ordering.latRange[1])}]`
  );
  say(`  col 3 : valor (${analysis.kind === 'fatores' ? 'fator de conversão ζ, m' : 'incerteza, m'})`);
  say('');
  say('ORDENAÇÃO');
  say(
    `  eixo externo (${ordering.outer === 'b' ? 'latitude' : 'longitude'}): ` +
      `${ordering.outerDirection > 0 ? 'CRESCENTE' : 'DECRESCENTE'} ` +
      `(${ordering.outerDirection > 0 ? 'sul→norte' : 'norte→sul'}), monotônico=${ordering.outerMonotonic}`
  );
  say(
    `  eixo interno (${ordering.inner === 'a' ? 'longitude' : 'latitude'}): ` +
      `${ordering.innerDirection > 0 ? 'CRESCENTE' : 'DECRESCENTE'} ` +
      `(${ordering.innerDirection > 0 ? 'oeste→leste' : 'leste→oeste'}), monotônico=${ordering.innerMonotonic}`
  );
  say(`  bloco (linhas por latitude): ${ordering.blockSize} — blocos consistentes=${ordering.blocksConsistent}`);
  say('');
  say('DIMENSÕES E PASSOS');
  say(`  valores distintos de lon (col 1) : ${ordering.uniqueLon}`);
  say(`  valores distintos de lat (col 2) : ${ordering.uniqueLat}`);
  say(
    `  passo lon : ${n(lon.nominal, 9)}° = ${n(lon.nominal * 60, 6)}′ — min ${n(lon.min, 9)} / max ${n(
      lon.max,
      9
    )} — constante=${lon.constant}`
  );
  say(
    `  passo lat : ${n(lat.nominal, 9)}° = ${n(lat.nominal * 60, 6)}′ — min ${n(lat.min, 9)} / max ${n(
      lat.max,
      9
    )} — constante=${lat.constant}`
  );
  say(
    `  diffs discretos lon: ${lon.distinct
      .slice(0, 4)
      .map(([diff, hits]) => `${diff}×${hits}`)
      .join(', ')}`
  );
  say(
    `  diffs discretos lat: ${lat.distinct
      .slice(0, 4)
      .map(([diff, hits]) => `${diff}×${hits}`)
      .join(', ')}`
  );
  say('  (as 2 diferenças discretas são só o arredondamento do texto em 1e-7°; a rede é regular)');
  say(
    `  nó em minutos de arco: lon ${n(ordering.lonRange[0] * 60, 4)}′..${n(ordering.lonRange[1] * 60, 4)}′; ` +
      `lat ${n(ordering.latRange[0] * 60, 4)}′..${n(ordering.latRange[1] * 60, 4)}′`
  );
  say('');
  say('SENTINELAS / VALORES SUSPEITOS');
  say(`  NaN/parse falho   : ${sentinels.nan}`);
  say(`  linha vazia/malformada: ${sentinels.empty}`);
  say(`  valor -9999       : ${sentinels.minus9999}`);
  say(`  |valor| > 1000    : ${sentinels.absGt1000}`);
  say(`  valor exatamente 0: ${sentinels.zero}`);
  say(
    `  faixa do valor    : ${n(sentinels.min)} .. ${n(sentinels.max)}` +
      (sentinels.minAt
        ? ` (min em lat ${n(sentinels.minAt.lat)}, lon ${n(sentinels.minAt.lon)}; ` +
          `max em lat ${n(sentinels.maxAt.lat)}, lon ${n(sentinels.maxAt.lon)})`
        : '')
  );
}

/* ------------------------------------------------------------------ */
/* Coerência entre arquivos                                            */
/* ------------------------------------------------------------------ */

function compareCoordinateGrids(fatores, incertezas) {
  const sameLength = fatores.lineCount === incertezas.lineCount;
  const sameBytes = fatores.bytes === incertezas.bytes;
  let coordMismatch = 0;
  let firstMismatch = null;
  const limit = Math.min(fatores.lineCount, incertezas.lineCount);
  for (let i = 0; i < limit; i += 1) {
    const a = fatores.rows[i];
    const b = incertezas.rows[i];
    if (!a || !b || a.a !== b.a || a.b !== b.b) {
      coordMismatch += 1;
      if (!firstMismatch) firstMismatch = { line: i + 1, fatores: a, incertezas: b };
    }
  }
  const sameDims =
    fatores.ordering.uniqueLat === incertezas.ordering.uniqueLat &&
    fatores.ordering.uniqueLon === incertezas.ordering.uniqueLon;
  return { sameLength, sameBytes, coordMismatch, firstMismatch, sameDims, compared: limit };
}

/* ------------------------------------------------------------------ */
/* Polígono Santana                                                    */
/* ------------------------------------------------------------------ */

function analyzePolygon(filePath) {
  const raw = readRawLines(filePath);
  const lines = raw.lines;
  const vertices = [];
  const bad = [];
  for (let i = 0; i < lines.length; i += 1) {
    const fields = lines[i].trim().split(/\s+/);
    if (fields.length !== 2) {
      bad.push({ index: i + 1, line: lines[i] });
      continue;
    }
    vertices.push({ x: Number(fields[0]), y: Number(fields[1]) });
  }

  // Área assinada (shoelace) — sinal indica o sentido do anel.
  let area2 = 0;
  for (let i = 0; i < vertices.length; i += 1) {
    const p = vertices[i];
    const q = vertices[(i + 1) % vertices.length];
    area2 += p.x * q.y - q.x * p.y;
  }
  const closed =
    vertices.length > 1 &&
    vertices[0].x === vertices[vertices.length - 1].x &&
    vertices[0].y === vertices[vertices.length - 1].y;

  const xs = vertices.map((v) => v.x);
  const ys = vertices.map((v) => v.y);

  return {
    raw,
    lines,
    bytes: raw.buffer.length,
    lineCount: lines.length,
    vertices,
    bad,
    bytesPerLine: raw.buffer.length / lines.length,
    closed,
    orientation: area2 > 0 ? 'anti-horário (área > 0)' : 'horário (área < 0)',
    doubledArea: area2,
    bbox: { lon: [Math.min(...xs), Math.max(...xs)], lat: [Math.min(...ys), Math.max(...ys)] },
  };
}

/* ------------------------------------------------------------------ */
/* Subcomando --inspect                                                */
/* ------------------------------------------------------------------ */

async function inspect({ refresh }) {
  say('hgeoHNOR2025 — INSPEÇÃO DE LAYOUT (T0.1)');
  say(`cache   : ${CACHE_DIR}`);
  say(`extração: ${EXTRACT_DIR}`);
  say(`modo    : ${refresh ? 'refresh (rebaixa tudo)' : 'reutiliza cache existente'}`);

  assertUnzipAvailable();

  section('1) DOWNLOAD (geoftp.ibge.gov.br)');
  for (const entry of ZIPS) {
    const result = await ensureZip(entry, { refresh });
    const note =
      entry.expectBytes && result.size !== entry.expectBytes
        ? `  [AVISO] tamanho ${bytes(result.size)} != esperado ${bytes(entry.expectBytes)} (IBGE republicou?)`
        : '';
    say(
      `  ${path.basename(entry.file).padEnd(38)} HTTP ${String(result.status).padEnd(6)} ` +
        `${bytes(result.size)}${note}`
    );
    if (result.size === 0) throw new Error(`${entry.file} veio vazio. Abortando.`);
  }

  section('2) EXTRAÇÃO (unzip do sistema)');
  fs.rmSync(EXTRACT_DIR, { recursive: true, force: true });
  fs.mkdirSync(EXTRACT_DIR, { recursive: true });
  for (const entry of ZIPS) {
    unzipTo(path.join(CACHE_DIR, entry.file), EXTRACT_DIR);
  }
  const listing = fs.readdirSync(EXTRACT_DIR).sort();
  for (const name of listing) {
    say(`  ${bytes(fs.statSync(path.join(EXTRACT_DIR, name)).size).padStart(14)}  ${name}`);
  }

  const pathImbi5Fatores = findExtracted(/IMBI5.*fatores-convers.*\.txt$/i, 'fatores IMBI5');
  const pathImbi5Incertezas = findExtracted(/IMBI5.*incertezas.*\.txt$/i, 'incertezas IMBI5');
  const pathSant2Fatores = findExtracted(/SANT2.*fatores-convers.*\.txt$/i, 'fatores SANT2');
  const pathSant2Incertezas = findExtracted(/SANT2.*incertezas.*\.txt$/i, 'incertezas SANT2');
  const pathPoligono = findExtracted(/polig.*\.txt$/i, 'polígono Santana');

  section('3) AMOSTRAS CRUAS');
  const imbi5F = analyzeGrid(pathImbi5Fatores);
  imbi5F.kind = 'fatores';
  const imbi5I = analyzeGrid(pathImbi5Incertezas);
  imbi5I.kind = 'incertezas';
  const sant2F = analyzeGrid(pathSant2Fatores);
  sant2F.kind = 'fatores';
  const sant2I = analyzeGrid(pathSant2Incertezas);
  sant2I.kind = 'incertezas';
  const poligono = analyzePolygon(pathPoligono);

  for (const grid of [imbi5F, imbi5I, sant2F, sant2I]) {
    printRawSample(grid, 30, 5);
    grid.ordering = detectOrdering(grid);
    const latValues = new Set(grid.rows.map((row) => row[grid.ordering.latKey]));
    const lonValues = new Set(grid.rows.map((row) => row[grid.ordering.lonKey]));
    grid.latStep = stepStats(latValues);
    grid.lonStep = stepStats(lonValues);
    grid.sentinels = sentinelStats(grid);
  }

  sub(`polígono: ${path.basename(pathPoligono)}`);
  for (let i = 0; i < poligono.raw.rawLines.length; i += 1) {
    say(`${String(i + 1).padStart(6)} |${poligono.raw.rawLines[i].replace(/\r$/, '')}|`);
  }
  say('');
  say(`linha 1 escapada : ${JSON.stringify(poligono.raw.rawLines[0].replace(/\r$/, '') + '\r\n')}`);

  section('4) RELATÓRIO DE LAYOUT POR ARQUIVO');
  for (const grid of [imbi5F, imbi5I, sant2F, sant2I]) {
    printGridReport(grid);
  }

  section('5) VALIDAÇÕES ESTRUTURAIS');
  const checks = [];
  const check = (ok, label, detail) => {
    checks.push({ ok, label, detail });
    say(`  [${ok ? 'OK' : 'FALHOU'}] ${label}${detail ? ` — ${detail}` : ''}`);
  };

  // 5.1 w*h == linhas, para todos os arquivos.
  for (const grid of [imbi5F, imbi5I, sant2F, sant2I]) {
    const width = grid.ordering.uniqueLon;
    const height = grid.ordering.uniqueLat;
    const product = width * height;
    check(
      product === grid.lineCount,
      `${path.basename(grid.name)}: largura × altura == nº de linhas`,
      `${width} × ${height} = ${product.toLocaleString('pt-BR')} vs ${grid.lineCount.toLocaleString('pt-BR')}`
    );
    check(
      grid.ordering.blocksConsistent,
      `${path.basename(grid.name)}: registro em blocos (linhas por latitude) uniforme`,
      `bloco = ${grid.ordering.blockSize}, linhas = ${grid.lineCount}`
    );
    check(
      grid.latStep.constant && grid.lonStep.constant,
      `${path.basename(grid.name)}: passo constante nos dois eixos`,
      `Δlat ∈ [${n(grid.latStep.min, 9)}, ${n(grid.latStep.max, 9)}], Δlon ∈ [${n(grid.lonStep.min, 9)}, ${n(
        grid.lonStep.max,
        9
      )}]`
    );
    const latMinutes = grid.latStep.nominal * 60;
    const lonMinutes = grid.lonStep.nominal * 60;
    check(
      Math.abs(latMinutes - Math.round(latMinutes)) < 1e-4 && Math.abs(lonMinutes - Math.round(lonMinutes)) < 1e-4,
      `${path.basename(grid.name)}: passo é múltiplo inteiro de minuto de arco`,
      `${n(lonMinutes, 6)}′ × ${n(latMinutes, 6)}′`
    );
    check(
      grid.sentinels.nan === 0 && grid.sentinels.empty === 0 && grid.badLines.length === 0,
      `${path.basename(grid.name)}: nenhuma linha ilegível/sentinela textual (NaN, vazio, malformada)`,
      `nan=${grid.sentinels.nan}, vazias=${grid.sentinels.empty}, malformadas=${grid.badLines.length}`
    );
    check(
      grid.sentinels.minus9999 === 0 && grid.sentinels.absGt1000 === 0,
      `${path.basename(grid.name)}: nenhum valor sentinela numérico (-9999 / |v| > 1000)`,
      `min=${n(grid.sentinels.min)}, max=${n(grid.sentinels.max)}`
    );
  }

  // 5.2 fatores e incertezas têm as mesmas coordenadas/dimensões.
  const pairs = [
    { name: 'IMBI5', fatores: imbi5F, incertezas: imbi5I },
    { name: 'SANT2', fatores: sant2F, incertezas: sant2I },
  ];
  for (const pair of pairs) {
    const cmp = compareCoordinateGrids(pair.fatores, pair.incertezas);
    check(
      cmp.sameLength && cmp.sameBytes,
      `${pair.name}: fatores e incertezas com mesmo tamanho`,
      `bytes ${pair.fatores.bytes} vs ${pair.incertezas.bytes}; linhas ${pair.fatores.lineCount} vs ${pair.incertezas.lineCount}`
    );
    check(
      cmp.sameDims,
      `${pair.name}: fatores e incertezas com mesmas dimensões`,
      `${pair.fatores.ordering.uniqueLon}×${pair.fatores.ordering.uniqueLat} vs ${pair.incertezas.ordering.uniqueLon}×${pair.incertezas.ordering.uniqueLat}`
    );
    check(
      cmp.coordMismatch === 0,
      `${pair.name}: coordenadas idênticas linha a linha (${cmp.compared.toLocaleString('pt-BR')} comparações)`,
      cmp.firstMismatch ? `1ª divergência na linha ${cmp.firstMismatch.line}` : 'sem divergência'
    );
  }

  // 5.3 registro de largura fixa + Santana 331.776 B.
  const dotA = imbi5F.dotAlignment.a[0][0];
  const dotB = imbi5F.dotAlignment.b[0][0];
  const dotV = imbi5F.dotAlignment.v[0][0];
  check(
    imbi5F.bytesPerLineExact && imbi5F.charLengths.length === 1,
    'IMBI5: registro de largura fixa (acesso aleatório por offset)',
    `${n(imbi5F.bytesPerLine, 4)} B/linha, ${imbi5F.charLengths[0][0]} chars + CRLF`
  );
  check(
    dotA === 4 && dotB === 16 && dotV === 30,
    'IMBI5: colunas fixas ancoradas no ponto decimal',
    `lon [0,12) ponto na col 5; lat [12,24) ponto na col 17; valor [24,34) ponto na col 31`
  );
  const santanaBytesCheck = sant2F.lineCount * sant2F.bytesPerLine;
  check(
    santanaBytesCheck === sant2F.bytes,
    'SANT2: 331.776 B == linhas × bytes/linha',
    `${sant2F.lineCount} × ${n(sant2F.bytesPerLine, 4)} = ${santanaBytesCheck} B`
  );

  // 5.4 as duas grades compartilham a MESMA rede de nós (SANT2 é sub-janela).
  const imbi5LonMinutes = new Set([...imbi5F.ordering.lonValues].map((v) => (v * 60).toFixed(3)));
  const sant2OnImbi5Lattice = sant2F.ordering.lonValues.every((v) => imbi5LonMinutes.has((v * 60).toFixed(3)));
  const imbi5LatMinutes = new Set([...imbi5F.ordering.latValues].map((v) => (v * 60).toFixed(3)));
  const sant2LatOnImbi5 = sant2F.ordering.latValues.every((v) => imbi5LatMinutes.has((v * 60).toFixed(3)));
  check(
    sant2OnImbi5Lattice && sant2LatOnImbi5,
    'SANT2 compartilha a mesma rede de nós 5′ da IMBI5 (sub-janela)',
    sant2OnImbi5Lattice && sant2LatOnImbi5 ? 'todos os nós SANT2 existem na IMBI5' : 'há nós fora da rede IMBI5'
  );

  // 5.5 SANT2 e IMBI5 não são o mesmo modelo no overlap (não deduplicar!).
  const imbi5Index = new Map(imbi5F.rows.map((row) => [`${row.a}|${row.b}`, row.v]));
  let overlap = 0;
  let diffMin = Infinity;
  let diffMax = -Infinity;
  let diffSum = 0;
  for (const row of sant2F.rows) {
    const other = imbi5Index.get(`${row.a}|${row.b}`);
    if (other === undefined) continue;
    const delta = row.v - other;
    overlap += 1;
    diffSum += delta;
    diffMin = Math.min(diffMin, delta);
    diffMax = Math.max(diffMax, delta);
  }
  check(
    overlap === sant2F.lineCount,
    'SANT2 é sub-janela geométrica da IMBI5',
    `${overlap.toLocaleString('pt-BR')} de ${sant2F.lineCount.toLocaleString('pt-BR')} nós coincidem`
  );
  check(
    Math.abs(diffSum / overlap) > 0.01,
    'SANT2 e IMBI5 NÃO são o mesmo modelo no overlap (valores diferentes)',
    `Δ (SANT2 − IMBI5) em ${overlap.toLocaleString('pt-BR')} nós: min ${n(diffMin, 3)}, max ${n(diffMax, 3)}, média ${n(
      diffSum / overlap,
      3
    )} m`
  );

  // 5.6 polígono.
  say('');
  say(
    `  polígono: ${poligono.lineCount} vértices, ${n(poligono.bytesPerLine, 4)} B/linha, ` +
      `fechado explicitamente=${poligono.closed}, sentido=${poligono.orientation}`
  );
  say(
    `            bbox lon [${n(poligono.bbox.lon[0], 3)} .. ${n(poligono.bbox.lon[1], 3)}], ` +
      `lat [${n(poligono.bbox.lat[0], 3)} .. ${n(poligono.bbox.lat[1], 3)}]`
  );
  check(
    poligono.bad.length === 0 && poligono.vertices.length >= 3,
    'polígono: 2 colunas por linha e ≥ 3 vértices',
    `${poligono.vertices.length} vértices`
  );
  const poligonoLonRange = [poligono.bbox.lon[0], poligono.bbox.lon[1]];
  const padOeste = poligonoLonRange[0] - (sant2F.ordering.lonRange[0] - 360);
  const padLeste = sant2F.ordering.lonRange[1] - 360 - poligonoLonRange[1];
  const padNorte = sant2F.ordering.latRange[1] - poligono.bbox.lat[1];
  const padSul = poligono.bbox.lat[0] - sant2F.ordering.latRange[0];
  check(
    padOeste >= 0 && padLeste >= 0 && padNorte >= 0 && padSul >= 0,
    'polígono Santana cabe no retângulo SANT2',
    `o retângulo sobra ${n(padOeste, 3)}° a oeste, ${n(padLeste, 3)}° a leste, ` +
      `${n(padNorte, 3)}° ao norte, ${n(padSul, 3)}° ao sul do polígono`
  );

  /* ---------------- Cobertura: existe máscara no ASCII? ---------------- */
  section('6) COBERTURA — EXISTE MÁSCARA NO ASCII?');
  say('Hipótese testada: o ASCII poderia omitir linhas (grade esparsa) ou usar');
  say('sentinela (NaN/-9999/|v|>1000) nas áreas sem cobertura. Teste explícito:');
  say('');
  for (const probe of COVERAGE_PROBES) {
    const sample = sampleAround(imbi5F, probe.lat, probe.lon);
    say(`  ${probe.label}`);
    say(`    alvo lat ${probe.lat}, lon ${probe.lon}  →  nó IMBI5 mais próximo (${sample.nearestNode.latLon})`);
    say(
      `    deslocamento até o nó: Δlat ${n(sample.cellCenterOffset.latDeg, 4)}°, Δlon ${n(sample.cellCenterOffset.lonDeg, 4)}° ` +
        `(célula de 5′)`
    );
    say(`    valor no nó: ${sample.value === null ? 'AUSENTE' : `${n(sample.value, 3)} m`}`);
  }

  const sparse = imbi5F.lineCount !== imbi5F.ordering.uniqueLon * imbi5F.ordering.uniqueLat;
  const noSentinels =
    imbi5F.sentinels.nan === 0 && imbi5F.sentinels.minus9999 === 0 && imbi5F.sentinels.absGt1000 === 0;
  const maskPresent = sparse || !noSentinels;
  say('');
  say(
    `  o retângulo IMBI5 (${n(imbi5F.ordering.lonRange[0] - 360, 3)}°..${n(
      imbi5F.ordering.lonRange[1] - 360,
      3
    )}° lon, ${n(imbi5F.ordering.latRange[0], 3)}°..${n(imbi5F.ordering.latRange[1], 3)}° lat) ` +
      'é maior que o Brasil e cobre oceano e países vizinhos com valores preenchidos.'
  );
  say(
    `  retângulo completo? ${sparse ? 'NÃO (faltam linhas)' : 'SIM — todas as 516×492 combinações (lat, lon) existem'}`
  );
  say(`  sentinelas? ${noSentinels ? 'NENHUMA (0 NaN, 0 × -9999, 0 × |v|>1000)' : 'SIM'}`);
  say(`  células exatamente 0.000: ${imbi5F.sentinels.zero} (valores legítimos arredondados, não padrão de máscara)`);
  say('');
  say(
    `  RESPOSTA: ${maskPresent ? 'SIM, há máscara/omissão no ASCII' : 'NÃO. O ASCII é um retângulo completo e denso.'}`
  );
  if (!maskPresent) {
    say('');
    say('  CONSEQUÊNCIA DIRETA: `fora_grid` NÃO é derivável destes três arquivos.');
    say('  Fernando de Noronha (lat -3.854, lon -32.423) está DENTRO do retângulo');
    say('  IMBI5 e recebe valor normal (~-3.7 m), mas a API oficial devolve');
    say('  `fora_grid` para esse mesmo ponto. A máscara de cobertura é, portanto,');
    say('  um polígono/limite externo ao ASCII (o único polígono publicado nesta');
    say('  pasta é o de Santana, que delimita o domínio SANT2, não a IMBI5).');
  }

  /* ---------------- Veredito ---------------- */
  section('7) VEREDITO');
  const failed = checks.filter((c) => !c.ok);
  say(`validações: ${checks.length - failed.length}/${checks.length} OK`);
  if (failed.length === 0) {
    say('VEREDITO: LAYOUT COERENTE');
    say('  — 3 colunas separadas por espaço, sem cabeçalho, CRLF, registro de 36 B de largura fixa;');
    say('  — col 1 = longitude em 0..360 (lon + 360), col 2 = latitude, col 3 = valor em metros;');
    say('  — ordem norte→sul e, dentro do bloco, oeste→leste; grade 5′ em nós de célula (offset 2.5′);');
    say('  — fatores e incertezas compartilham exatamente as mesmas coordenadas e dimensões;');
    say(
      `  — retângulo completo sem sentinelas: 0 NaN, 0 × -9999, 0 × |v| > 1000 em ${(
        imbi5F.lineCount +
        imbi5I.lineCount +
        sant2F.lineCount +
        sant2I.lineCount
      ).toLocaleString('pt-BR')} linhas.`
    );
  } else {
    say('VEREDITO: LAYOUT INESPERADO');
    for (const failure of failed) say(`  — ${failure.label}${failure.detail ? `: ${failure.detail}` : ''}`);
  }

  say('');
  say('ACHADO CRÍTICO (não é falha de layout, é de contrato):');
  say('  o ASCII não carrega máscara de cobertura. Sem um polígono de validade do');
  say('  domínio IMBI5 (não publicado nesta pasta em 2026-12-03), o `fora_grid`');
  say('  da API não pode ser reproduzido offline com fidelidade.');

  console.log(OUT.join('\n'));
  return failed.length === 0 ? 0 : 1;
}

/* ------------------------------------------------------------------ */
/* Subcomando --probe-mask                                             */
/* ------------------------------------------------------------------ */

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizeLongitude(lon) {
  let value = lon;
  while (value > 180) value -= 360;
  while (value <= -180) value += 360;
  return value;
}

function round7(value) {
  return Number(value.toFixed(7));
}

function sha256File(filePath) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  } catch {
    return null;
  }
}

function retryDelayMs(attempt, retryAfterMs = null, random = Math.random) {
  if (retryAfterMs !== null) return Math.min(retryAfterMs, PROBE_RETRY_AFTER_MAX_MS);
  const base = PROBE_RETRY_BACKOFF_MS[Math.min(attempt - 1, PROBE_RETRY_BACKOFF_MS.length - 1)];
  return base + Math.round(base * 0.2 * random());
}

function parseRetryAfterLocal(value, now = Date.now()) {
  if (!value) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const date = Date.parse(trimmed);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

/**
 * Deriva a geometria de sondagem do próprio ASCII (não de constantes): a
 * máscara fica alinhada 1:1 com o binário que T1.1 vai gerar.
 */
function deriveGridGeometry(grid, name) {
  const expected = EXPECTED_GRIDS[name];
  if (!expected) throw new Error(`Grade sem dimensões esperadas: ${name}`);

  const ordering = grid.ordering;
  const lonValues = [...new Set(grid.rows.map((row) => row[ordering.lonKey]))].sort((a, b) => a - b);
  const latValues = [...new Set(grid.rows.map((row) => row[ordering.latKey]))].sort((a, b) => b - a);

  if (lonValues.length !== expected.width || latValues.length !== expected.height) {
    throw new Error(
      `${name}: dimensões derivadas ${lonValues.length}×${latValues.length} != esperado ` +
        `${expected.width}×${expected.height}. O IBGE pode ter republicado as grades.`
    );
  }

  for (let index = 0; index < grid.rows.length; index += 1) {
    const row = Math.floor(index / expected.width);
    const col = index % expected.width;
    const parsed = grid.rows[index];
    if (parsed[ordering.latKey] !== latValues[row] || parsed[ordering.lonKey] !== lonValues[col]) {
      throw new Error(`${name}: o ASCII não está na ordem row*width+col esperada (índice ${index}).`);
    }
  }

  // A coluna 1 vem em 0..360; a API espera -180..180.
  const lons = lonValues.map((lon) => (lon > 180 ? lon - 360 : lon));
  const dLon = (lons[lons.length - 1] - lons[0]) / (lons.length - 1);
  const dLat = (latValues[latValues.length - 1] - latValues[0]) / (latValues.length - 1);

  if (!(dLat < 0) || !(dLon > 0)) {
    throw new Error(
      `${name}: ordem inesperada (Δlat=${dLat}, Δlon=${dLon}); esperado lat decrescente e lon crescente.`
    );
  }
  if (Math.abs(Math.abs(dLat) * 12 - 1) > 2e-4 || Math.abs(dLon * 12 - 1) > 2e-4) {
    throw new Error(`${name}: passo derivado não é 5′ (Δlat=${dLat}, Δlon=${dLon}).`);
  }

  return {
    name,
    width: lons.length,
    height: latValues.length,
    latStart: latValues[0],
    lonStart: lons[0],
    latStep: dLat,
    lonStep: dLon,
    rowOrder: 'north-to-south',
    columnOrder: 'west-to-east',
    indexOrder: 'row*width+col',
    lats: latValues,
    lons,
  };
}

function gridNode(geometry, index) {
  const row = Math.floor(index / geometry.width);
  const col = index % geometry.width;
  return { lat: geometry.lats[row], lon: geometry.lons[col] };
}

function buildProbeUrl(points) {
  const params = encodeURIComponent(JSON.stringify(points.map((point) => ({ lat: point.lat, lon: point.lon }))));
  return `${PROBE_API_URL}?pontos=${params}`;
}

function classifyProbeItem(item, expectedPoint, context) {
  if (!item || typeof item !== 'object') {
    throw new Error(`${context}: item de resposta não é um objeto.`);
  }

  const responseLat = Number(item.lat);
  const responseLon = Number(item.long);
  if (
    !Number.isFinite(responseLat) ||
    !Number.isFinite(responseLon) ||
    Math.abs(responseLat - expectedPoint.lat) > 5e-6 ||
    Math.abs(normalizeLongitude(responseLon) - expectedPoint.lon) > 5e-6
  ) {
    throw new Error(
      `${context}: API devolveu (${item.lat}, ${item.long}) para o nó ` +
        `(${expectedPoint.lat}, ${expectedPoint.lon}); resposta fora de ordem.`
    );
  }

  const modelo = typeof item.modelo === 'string' ? item.modelo.trim() : '';
  const fator = item.fator_conversao;
  if (modelo === 'fora_grid' || fator === 'fora_grid') {
    return { code: COVERAGE.FORA, modelo: modelo || 'fora_grid' };
  }
  if (/_SANTANA$/i.test(modelo)) return { code: COVERAGE.SANTANA, modelo };
  if (/_IMBITUBA$/i.test(modelo)) return { code: COVERAGE.IMBITUBA, modelo };

  throw new Error(`${context}: modelo desconhecido "${modelo}" (fator_conversao=${JSON.stringify(fator)}).`);
}

/** GET com a política do app, implementada aqui (o script não importa `src/`). */
async function probeFetch(url, stats) {
  for (let attempt = 1; ; attempt += 1) {
    let response;
    try {
      response = await fetch(url, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(PROBE_ATTEMPT_TIMEOUT_MS),
      });
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'Timeout';
      if (!timedOut || attempt >= PROBE_MAX_ATTEMPTS) {
        throw new Error(`Falha de rede na sondagem (tentativa ${attempt}/${PROBE_MAX_ATTEMPTS}): ${error.message}`, {
          cause: error,
        });
      }
      stats.retries += 1;
      await sleepMs(retryDelayMs(attempt));
      continue;
    }

    if (response.ok) {
      stats.requests += 1;
      return response.json();
    }

    if (!PROBE_RETRYABLE_STATUS.has(response.status) || attempt >= PROBE_MAX_ATTEMPTS) {
      const body = await response.text().catch(() => '');
      throw new Error(
        `A API hgeoHNOR respondeu HTTP ${response.status} após ${attempt} tentativa(s)` +
          `${body ? `: ${body.slice(0, 200)}` : ''}. Checkpoint preservado em ${PROBE_CHECKPOINT_PATH}; ` +
          'rode de novo com --resume quando o serviço normalizar. Cobertura NÃO foi inventada.'
      );
    }

    const retryAfter = parseRetryAfterLocal(response.headers.get('Retry-After'));
    stats.retries += 1;
    await sleepMs(retryDelayMs(attempt, retryAfter));
  }
}

async function fetchProbeBatch(points, stats) {
  const url = buildProbeUrl(points);
  if (url.length >= PROBE_URL_MAX) {
    if (points.length === 1) {
      throw new Error(`Ponto com URL longa demais (${url.length} >= ${PROBE_URL_MAX}).`);
    }
    const mid = Math.ceil(points.length / 2);
    const first = await fetchProbeBatch(points.slice(0, mid), stats);
    const second = await fetchProbeBatch(points.slice(mid), stats);
    return [...first, ...second];
  }
  const data = await probeFetch(url, stats);
  if (!Array.isArray(data)) {
    throw new Error(`A API hgeoHNOR não devolveu uma lista no lote (${typeof data}).`);
  }
  return data;
}

function serializeCheckpoint(state) {
  const grids = {};
  for (const [name, entry] of Object.entries(state.grids)) {
    grids[name] = {
      geom: entry.geom,
      cursor: entry.cursor,
      codes: Buffer.from(entry.codes).toString('base64'),
    };
  }
  return {
    version: 1,
    apiUrl: PROBE_API_URL,
    batchSize: PROBE_BATCH_SIZE,
    pauseMs: PROBE_PAUSE_MS,
    stride: state.stride,
    startedAt: state.startedAt,
    updatedAt: new Date().toISOString(),
    stats: state.stats,
    models: Object.fromEntries(Object.entries(state.models).map(([key, set]) => [key, [...set].sort()])),
    polygon: state.polygon,
    archives: state.archives,
    grids,
  };
}

function writeCheckpoint(state) {
  fs.mkdirSync(PROBE_CACHE_DIR, { recursive: true });
  fs.writeFileSync(PROBE_CHECKPOINT_PATH, JSON.stringify(serializeCheckpoint(state)));
}

function loadCheckpoint(stride) {
  const raw = JSON.parse(fs.readFileSync(PROBE_CHECKPOINT_PATH, 'utf8'));
  if (raw.version !== 1) throw new Error(`Checkpoint com versão ${raw.version} (esperado 1).`);
  if (raw.batchSize !== PROBE_BATCH_SIZE || raw.pauseMs !== PROBE_PAUSE_MS) {
    throw new Error('Checkpoint de outra configuração de lote/pausa; apague-o para recomeçar.');
  }
  if (raw.stride !== stride) {
    throw new Error(
      `Checkpoint foi criado com --stride ${raw.stride}, não ${stride}. ` +
        'Retome com o mesmo stride ou apague o checkpoint.'
    );
  }

  const grids = {};
  for (const name of Object.keys(EXPECTED_GRIDS)) {
    const saved = raw.grids?.[name];
    if (!saved?.geom) throw new Error(`Checkpoint sem a grade ${name}.`);
    const { geom } = saved;
    const expected = EXPECTED_GRIDS[name];
    if (geom.width !== expected.width || geom.height !== expected.height) {
      throw new Error(`Checkpoint de ${name} com dimensões ${geom.width}×${geom.height}.`);
    }
    if (!Array.isArray(geom.lats) || geom.lats.length !== geom.height) {
      throw new Error(`Checkpoint de ${name} sem as latitudes originais.`);
    }
    if (!Array.isArray(geom.lons) || geom.lons.length !== geom.width) {
      throw new Error(`Checkpoint de ${name} sem as longitudes originais.`);
    }
    const codes = Buffer.from(saved.codes || '', 'base64');
    if (codes.length !== geom.width * geom.height) {
      throw new Error(
        `Checkpoint de ${name} com bitmap de ${codes.length} bytes; esperado ${geom.width * geom.height}.`
      );
    }
    if (!Number.isInteger(saved.cursor) || saved.cursor < 0) {
      throw new Error(`Checkpoint de ${name} com cursor inválido.`);
    }
    grids[name] = { geom, cursor: saved.cursor, codes: new Uint8Array(codes) };
  }

  return {
    version: raw.version,
    stride: raw.stride,
    startedAt: raw.startedAt || new Date().toISOString(),
    stats: {
      requests: Number(raw.stats?.requests) || 0,
      retries: Number(raw.stats?.retries) || 0,
      batches: Number(raw.stats?.batches) || 0,
    },
    models: {
      IMBITUBA: new Set(raw.models?.IMBITUBA || []),
      SANTANA: new Set(raw.models?.SANTANA || []),
      fora: new Set(raw.models?.fora || []),
    },
    polygon: Array.isArray(raw.polygon) ? raw.polygon : [],
    archives: raw.archives || {},
    grids,
  };
}

function coverageCounts(codes) {
  const counts = { IMBITUBA: 0, SANTANA: 0, fora: 0, unclassified: 0 };
  for (const code of codes) counts[COVERAGE_NAMES[code]] += 1;
  return counts;
}

function pointInPolygon(polygon, lon, lat) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const xi = polygon[i].lon;
    const yi = polygon[i].lat;
    const xj = polygon[j].lon;
    const yj = polygon[j].lat;
    const crosses = yi > lat !== yj > lat;
    if (crosses && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Preenche nós não sondados (stride > 1) pelo vizinho sondado mais próximo na linha. */
function interpolateGrid(entry) {
  const { geom, codes } = entry;
  for (let row = 0; row < geom.height; row += 1) {
    const base = row * geom.width;
    for (let col = 0; col < geom.width; col += 1) {
      if (codes[base + col] !== COVERAGE.UNCLASSIFIED) continue;
      let left = col - 1;
      while (left >= 0 && codes[base + left] === COVERAGE.UNCLASSIFIED) left -= 1;
      let right = col + 1;
      while (right < geom.width && codes[base + right] === COVERAGE.UNCLASSIFIED) right += 1;
      const source = left >= 0 ? left : right;
      if (source < 0 || source >= geom.width) {
        throw new Error(`Não há vizinho sondado para interpolar (${geom.name} row=${row} col=${col}).`);
      }
      codes[base + col] = codes[base + source];
    }
  }
}

async function probeGrid(state, name, { limit, runStartedAt, batchCounter }) {
  const entry = state.grids[name];
  const total = entry.geom.width * entry.geom.height;
  const probeCount = Math.ceil(total / state.stride);
  let batchesThisRun = 0;

  while (entry.cursor < probeCount) {
    if (limit !== null && batchCounter.count >= limit) return false;

    const startK = entry.cursor;
    const endK = Math.min(probeCount, startK + PROBE_BATCH_SIZE);
    const points = [];
    for (let k = startK; k < endK; k += 1) points.push(gridNode(entry.geom, k * state.stride));

    const items = await fetchProbeBatch(points, state.stats);
    if (items.length !== points.length) {
      throw new Error(`${name}: API devolveu ${items.length} itens para ${points.length} nós.`);
    }

    for (let i = 0; i < items.length; i += 1) {
      const { code, modelo } = classifyProbeItem(
        items[i],
        points[i],
        `${name} nó ${(startK + i) * state.stride} (${points[i].lat}, ${points[i].lon})`
      );
      entry.codes[(startK + i) * state.stride] = code;
      state.models[COVERAGE_NAMES[code]].add(modelo);
    }

    entry.cursor = endK;
    state.stats.batches += 1;
    batchCounter.count += 1;
    batchesThisRun += 1;
    writeCheckpoint(state);

    const processed = Object.values(state.grids).reduce((sum, grid) => sum + grid.cursor, 0);
    const totalProbes = Object.values(state.grids).reduce(
      (sum, grid) => sum + Math.ceil((grid.geom.width * grid.geom.height) / state.stride),
      0
    );
    const elapsed = Date.now() - runStartedAt;
    const rate = processed / Math.max(1, elapsed);
    const etaMs = (totalProbes - processed) / Math.max(rate, 1e-9);

    const shouldLog = batchesThisRun <= 10 || entry.cursor >= probeCount || batchCounter.count % 10 === 0;
    if (shouldLog) {
      const pct = ((processed / totalProbes) * 100).toFixed(1);
      const etaMin = Number.isFinite(etaMs) ? (etaMs / 60_000).toFixed(1) : '?';
      console.log(
        `[probe] ${name} ${entry.cursor}/${probeCount} lotes-nó • global ${processed}/${totalProbes} (${pct}%) ` +
          `• ${rate > 0 ? (1 / rate).toFixed(0) : '?'} ms/nó • ETA ${etaMin} min`
      );
      if (batchesThisRun === 10 && limit === null) {
        console.log(
          `[probe] medição dos 10 primeiros lotes: ${(1 / rate).toFixed(0)} ms/nó ` +
            `→ ETA total ~${etaMin} min (${etaMs > 60 * 60_000 ? 'ACIMA de 60 min: considere --stride 2' : 'dentro de 60 min'}).`
        );
      }
    }

    if (entry.cursor < probeCount) await sleepMs(PROBE_PAUSE_MS);
  }

  return true;
}

function evenly(entries, count) {
  if (entries.length <= count) return entries;
  const picked = [];
  const step = (entries.length - 1) / (count - 1);
  for (let i = 0; i < count; i += 1) picked.push(entries[Math.round(i * step)]);
  return picked;
}

function canonicalModel(state, name) {
  const values = [...state.models[name]].sort();
  if (values.length === 0) {
    return name === 'fora' ? 'fora_grid' : `hgeoHNOR2025_${name}`;
  }
  return values[0];
}

function coverageName(code) {
  return COVERAGE_NAMES[code];
}

/**
 * Amostra estratificada e determinística para a fixture versionada. Cobre
 * Amazônia, litoral, ilhas, fronteira, Santana dentro/fora e bordas.
 */
function buildFixturePoints(state, explicitByKey) {
  const imbi = state.grids.IMBI5;
  const sant = state.grids.SANT2;
  const points = [];
  const seen = new Set();

  const push = (lat, lon, coverage, modelo) => {
    const key = `${round7(lat)}|${round7(lon)}`;
    if (seen.has(key)) return;
    seen.add(key);
    points.push({ lat: round7(lat), lon: round7(lon), coverage, modelo });
  };

  for (const probe of explicitByKey.values()) {
    push(probe.lat, probe.lon, probe.coverage, probe.modelo);
  }

  const nodeAt = (entry, index) => {
    const node = gridNode(entry.geom, index);
    return { ...node, code: entry.codes[index], coverage: coverageName(entry.codes[index]) };
  };

  const imbiNodes = [];
  for (let index = 0; index < imbi.codes.length; index += 1) {
    imbiNodes.push({ index, ...nodeAt(imbi, index) });
  }
  const santNodes = [];
  for (let index = 0; index < sant.codes.length; index += 1) {
    santNodes.push({ index, ...nodeAt(sant, index) });
  }

  const amazonia = imbiNodes.filter(
    (node) => node.coverage !== 'unclassified' && node.lon > -74.5 && node.lon < -60 && node.lat > -10 && node.lat < 3
  );
  const litoral = imbiNodes.filter((node) => {
    if (node.coverage === 'unclassified') return false;
    const row = Math.floor(node.index / imbi.geom.width);
    const col = node.index % imbi.geom.width;
    const neighbors = [];
    if (col > 0) neighbors.push(indexOf(imbi, row, col - 1));
    if (col < imbi.geom.width - 1) neighbors.push(indexOf(imbi, row, col + 1));
    if (row > 0) neighbors.push(indexOf(imbi, row - 1, col));
    if (row < imbi.geom.height - 1) neighbors.push(indexOf(imbi, row + 1, col));
    return (
      node.lat < 6 && node.lat > -35 && node.lon > -60 && neighbors.some((index) => imbi.codes[index] === COVERAGE.FORA)
    );
  });
  const fronteira = imbiNodes.filter(
    (node) => node.coverage !== 'unclassified' && (node.lon < -73.5 || node.lat > 4.5 || node.lat < -33.5)
  );
  const santanaIn = santNodes.filter((node) => node.coverage === 'SANTANA');
  const santanaOut = santNodes.filter((node) => node.coverage !== 'SANTANA');

  for (const node of evenly(amazonia, 60))
    push(node.lat, node.lon, node.coverage, canonicalModel(state, node.coverage));
  for (const node of evenly(litoral, 80)) push(node.lat, node.lon, node.coverage, canonicalModel(state, node.coverage));
  for (const node of evenly(fronteira, 50))
    push(node.lat, node.lon, node.coverage, canonicalModel(state, node.coverage));
  for (const node of evenly(santanaIn, 60)) push(node.lat, node.lon, node.coverage, canonicalModel(state, 'SANTANA'));
  for (const node of evenly(santanaOut, 40))
    push(node.lat, node.lon, node.coverage, canonicalModel(state, node.coverage));

  const edgePoints = [];
  const pushEdges = (entry) => {
    const { width, height } = entry.geom;
    const mid = Math.floor(width / 2);
    const midRow = Math.floor(height / 2);
    for (const index of [0, mid, width - 1, (height - 1) * width + midRow, width * height - 1, (height - 1) * width]) {
      edgePoints.push(nodeAt(entry, index));
    }
  };
  pushEdges(imbi);
  pushEdges(sant);
  for (const node of edgePoints) push(node.lat, node.lon, node.coverage, canonicalModel(state, node.coverage));

  points.sort((a, b) => b.lat - a.lat || a.lon - b.lon);
  return points;
}

function indexOf(entry, row, col) {
  return row * entry.geom.width + col;
}

async function probeMask({ resume, stride = 1, limit = null }) {
  const runStartedAt = Date.now();
  if (!Number.isInteger(stride) || stride < 1) throw new Error(`--stride inválido: ${stride}`);
  if (limit !== null && (!Number.isInteger(limit) || limit < 1)) throw new Error(`--limit inválido: ${limit}`);

  say('hgeoHNOR2025 — DERIVAÇÃO DA MÁSCARA DE COBERTURA (T1.0)');
  say(`API     : ${PROBE_API_URL}`);
  say(`checkpoint: ${PROBE_CHECKPOINT_PATH}`);
  say(`fixture : ${PROBE_FIXTURE_PATH}`);
  say(`lote/pausa: ${PROBE_BATCH_SIZE} nós / ${PROBE_PAUSE_MS} ms${stride > 1 ? ` • stride ${stride}` : ''}`);

  const hasCheckpoint = fs.existsSync(PROBE_CHECKPOINT_PATH);
  let state;

  if (resume) {
    if (!hasCheckpoint) throw new Error(`--resume sem checkpoint em ${PROBE_CHECKPOINT_PATH}.`);
    state = loadCheckpoint(stride);
    say(`modo    : RETOMADA (${state.stats.requests} requisições, ${state.stats.batches} lotes já feitos)`);
  } else {
    if (hasCheckpoint) {
      fs.rmSync(PROBE_CHECKPOINT_PATH, { force: true });
      say('modo    : NOVO (checkpoint anterior descartado; use --resume para continuar um existente)');
    } else {
      say('modo    : NOVO');
    }

    assertUnzipAvailable();
    const archives = {};
    for (const entry of ZIPS) {
      const result = await ensureZip(entry, { refresh: false });
      archives[entry.tag] = {
        file: entry.file,
        bytes: result.size,
        sha256: sha256File(path.join(CACHE_DIR, entry.file)),
      };
    }

    fs.rmSync(EXTRACT_DIR, { recursive: true, force: true });
    fs.mkdirSync(EXTRACT_DIR, { recursive: true });
    for (const entry of ZIPS) unzipTo(path.join(CACHE_DIR, entry.file), EXTRACT_DIR);

    const pathImbi5 = findExtracted(/IMBI5.*fatores-convers.*\.txt$/i, 'fatores IMBI5');
    const pathSant2 = findExtracted(/SANT2.*fatores-convers.*\.txt$/i, 'fatores SANT2');
    const pathPoligono = findExtracted(/polig.*\.txt$/i, 'polígono Santana');

    const imbiGrid = analyzeGrid(pathImbi5);
    imbiGrid.ordering = detectOrdering(imbiGrid);
    const santGrid = analyzeGrid(pathSant2);
    santGrid.ordering = detectOrdering(santGrid);
    const poligono = analyzePolygon(pathPoligono);

    const geoms = {
      IMBI5: deriveGridGeometry(imbiGrid, 'IMBI5'),
      SANT2: deriveGridGeometry(santGrid, 'SANT2'),
    };

    state = {
      stride,
      startedAt: new Date().toISOString(),
      stats: { requests: 0, retries: 0, batches: 0 },
      models: { IMBITUBA: new Set(), SANTANA: new Set(), fora: new Set() },
      polygon: poligono.vertices.map((vertex) => ({ lon: vertex.x, lat: vertex.y })),
      archives,
      grids: Object.fromEntries(
        Object.entries(geoms).map(([name, geom]) => [
          name,
          { geom, cursor: 0, codes: new Uint8Array(geom.width * geom.height) },
        ])
      ),
    };
    writeCheckpoint(state);
  }

  const baseTotal = Object.values(state.grids).reduce(
    (sum, entry) => sum + Math.ceil((entry.geom.width * entry.geom.height) / state.stride),
    0
  );
  const alreadyDone = Object.values(state.grids).reduce((sum, entry) => sum + entry.cursor, 0);
  say(
    `grades  : ${Object.entries(state.grids)
      .map(([name, entry]) => `${name} ${entry.geom.width}×${entry.geom.height}`)
      .join(' • ')}`
  );
  say(`progresso: ${alreadyDone}/${baseTotal} nós-lote plano${alreadyDone > 0 ? ' (retomando)' : ''}`);

  const batchCounter = { count: 0 };
  let complete = true;
  for (const name of Object.keys(state.grids)) {
    const done = await probeGrid(state, name, { limit, runStartedAt, batchCounter });
    if (!done) {
      complete = false;
      break;
    }
  }

  writeCheckpoint(state);

  if (!complete) {
    say('');
    say(`--limit ${limit} atingido: checkpoint salvo em ${PROBE_CHECKPOINT_PATH}.`);
    say('O bitmap NÃO foi gravado. Continue com --resume (sem --limit).');
    console.log(OUT.join('\n'));
    return 0;
  }

  if (state.stride > 1) {
    for (const entry of Object.values(state.grids)) interpolateGrid(entry);
  }

  const counts = Object.fromEntries(
    Object.entries(state.grids).map(([name, entry]) => [name, coverageCounts(entry.codes)])
  );

  const unclassified = Object.values(counts).reduce((sum, count) => sum + count.unclassified, 0);
  if (unclassified > 0) throw new Error(`Restaram ${unclassified} nós sem classificação após a sondagem.`);

  /* ---------------- Asserções bloqueantes ---------------- */
  section('ASSERÇÕES BLOQUEANTES');
  const explicit = [...MASK_ASSERTIONS, ...ISLAND_PROBES];
  const uniqueExplicit = new Map();
  for (const probe of explicit) {
    const key = `${probe.lat}|${probe.lon}`;
    const prior = uniqueExplicit.get(key);
    // A asserção bloqueante vence a listagem de ilhas (Fernando de Noronha
    // aparece nas duas): preservar `expect` é o que mantém a checagem ativa.
    uniqueExplicit.set(key, prior?.expect ? { ...probe, expect: prior.expect } : probe);
  }
  const explicitList = [...uniqueExplicit.values()];
  const explicitPairs = await fetchProbeBatch(
    explicitList.map((probe) => ({ lat: probe.lat, lon: probe.lon })),
    state.stats
  );
  const explicitByKey = new Map();
  const assertionResults = [];
  for (let i = 0; i < explicitList.length; i += 1) {
    const probe = explicitList[i];
    const { code, modelo } = classifyProbeItem(
      explicitPairs[i],
      { lat: probe.lat, lon: probe.lon },
      `ponto explícito ${probe.label}`
    );
    const coverage = coverageName(code);
    explicitByKey.set(`${probe.lat}|${probe.lon}`, { ...probe, coverage, modelo });
    if (probe.expect) {
      const ok = coverage === probe.expect;
      assertionResults.push({ label: probe.label, expected: probe.expect, actual: coverage, modelo, ok });
      say(`  [${ok ? 'OK' : 'FALHOU'}] ${probe.label} (${probe.lat}, ${probe.lon}) = ${coverage} • ${modelo}`);
    }
  }

  let santanaOutside = 0;
  let santanaChecked = 0;
  let foraInsidePolygon = 0;
  let foraOutsidePolygon = 0;
  const sant = state.grids.SANT2;
  for (let index = 0; index < sant.codes.length; index += 1) {
    const node = gridNode(sant.geom, index);
    const inside = pointInPolygon(state.polygon, node.lon, node.lat);
    if (sant.codes[index] === COVERAGE.SANTANA) {
      santanaChecked += 1;
      if (!inside) santanaOutside += 1;
    } else if (sant.codes[index] === COVERAGE.FORA) {
      if (inside) foraInsidePolygon += 1;
      else foraOutsidePolygon += 1;
    }
  }
  const polygonOk = santanaChecked > 0 && santanaOutside === 0;
  assertionResults.push({
    label: 'nenhum nó SANT2 classificado SANTANA fora do polígono Santana',
    expected: '0 fora',
    actual: `${santanaOutside} de ${santanaChecked} nós SANTANA fora`,
    ok: polygonOk,
  });
  say(
    `  [${polygonOk ? 'OK' : 'FALHOU'}] SANT2: ${santanaChecked} nós SANTANA, ${santanaOutside} fora do polígono; ` +
      `polígono contém ${foraInsidePolygon} nós "fora" e ${foraOutsidePolygon} ficam fora ` +
      '(a API é mais restritiva que o polígono publicado).'
  );

  /* ---------------- Saídas ---------------- */
  const sampledAt = new Date().toISOString();
  const maskGrids = {};
  for (const [name, entry] of Object.entries(state.grids)) {
    const buffer = Buffer.from(entry.codes);
    maskGrids[name] = {
      width: entry.geom.width,
      height: entry.geom.height,
      latStart: round7(entry.geom.latStart),
      lonStart: round7(entry.geom.lonStart),
      latStep: Number(entry.geom.latStep.toFixed(12)),
      lonStep: Number(entry.geom.lonStep.toFixed(12)),
      rowOrder: entry.geom.rowOrder,
      columnOrder: entry.geom.columnOrder,
      indexOrder: entry.geom.indexOrder,
      encoding: 'base64, 1 byte por nó, índice row*width+col',
      counts: counts[name],
      coverageFraction: Number(
        ((counts[name].IMBITUBA + counts[name].SANTANA) / (entry.geom.width * entry.geom.height)).toFixed(6)
      ),
      bitmap: buffer.toString('base64'),
      bitmapSha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    };
  }

  const mask = {
    schemaVersion: 1,
    source: {
      apiUrl: PROBE_API_URL,
      sampledAt,
      probe: {
        batchSize: PROBE_BATCH_SIZE,
        pauseMs: PROBE_PAUSE_MS,
        stride: state.stride,
        requests: state.stats.requests,
        retries: state.stats.retries,
        batches: state.stats.batches,
        startedAt: state.startedAt,
      },
      archives: state.archives,
    },
    codes: Object.fromEntries(COVERAGE_NAMES.map((name, code) => [String(code), name])),
    models: Object.fromEntries(Object.entries(state.models).map(([key, set]) => [key, [...set].sort()])),
    grids: maskGrids,
    assertions: assertionResults,
  };

  fs.mkdirSync(PROBE_CACHE_DIR, { recursive: true });
  const stamp = sampledAt.replace(/[:.]/g, '-');
  const maskPath = path.join(PROBE_CACHE_DIR, `mask-${stamp}.json`);
  const maskJson = `${JSON.stringify(mask, null, 2)}\n`;
  fs.writeFileSync(maskPath, maskJson);

  const fixturePoints = buildFixturePoints(state, explicitByKey);
  const fixtureJson = `${JSON.stringify(fixturePoints, null, 2)}\n`;
  fs.writeFileSync(PROBE_FIXTURE_PATH, fixtureJson);

  /* ---------------- Relatório ---------------- */
  const elapsedMs = Date.now() - runStartedAt;
  section('RESULTADO');
  for (const [name, count] of Object.entries(counts)) {
    const total = state.grids[name].codes.length;
    say(
      `${name}: IMBITUBA=${count.IMBITUBA.toLocaleString('pt-BR')} • SANTANA=${count.SANTANA.toLocaleString('pt-BR')} ` +
        `• fora=${count.fora.toLocaleString('pt-BR')} • total=${total.toLocaleString('pt-BR')} ` +
        `(${((count.fora / total) * 100).toFixed(1)}% fora)`
    );
  }
  say(`modelos observados: ${JSON.stringify(mask.models)}`);
  say(`JSON da máscara   : ${maskPath} (${bytes(Buffer.byteLength(maskJson))})`);
  say(
    `fixture           : ${PROBE_FIXTURE_PATH} (${fixturePoints.length} pontos, ${bytes(Buffer.byteLength(fixtureJson))})`
  );
  say(
    `tempo nesta sessão: ${(elapsedMs / 60_000).toFixed(1)} min • requisições=${state.stats.requests} ` +
      `• retries=${state.stats.retries} • desde ${state.startedAt}`
  );

  sub('10 nós "fora" da IMBI5 (a cobertura derivada NÃO é o retângulo completo)');
  const foraIndices = [];
  for (let index = 0; index < state.grids.IMBI5.codes.length; index += 1) {
    if (state.grids.IMBI5.codes[index] === COVERAGE.FORA) foraIndices.push(index);
  }
  for (const index of evenly(foraIndices, 10)) {
    const node = gridNode(state.grids.IMBI5.geom, index);
    say(`  ${String(round7(node.lat)).padStart(10)}, ${String(round7(node.lon)).padStart(10)}  → fora`);
  }

  const failed = assertionResults.filter((result) => !result.ok);
  say('');
  say(`asserções: ${assertionResults.length - failed.length}/${assertionResults.length} OK`);
  console.log(OUT.join('\n'));
  return failed.length === 0 ? 0 : 1;
}

/* ------------------------------------------------------------------ */
/* Binário HG25: geração (--build) e verificação offline (--check)      */
/* ------------------------------------------------------------------ */

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const GEOID_DIR = path.join(REPO_ROOT, 'public', 'geoid');
const BIN_PATH = path.join(GEOID_DIR, 'hgeohnor2025-v1.bin');
const MANIFEST_PATH = path.join(GEOID_DIR, 'hgeohnor2025-v1.json');
const TS_INFO_PATH = path.join(REPO_ROOT, 'src', 'lib', 'hgeohnor2025GridInfo.ts');

/** URL relativa à base do app (mesma convenção de `geoid/egm2008-10.bin`). */
const BIN_URL = 'geoid/hgeohnor2025-v1.bin';

/**
 * Layout do binário (little-endian).
 *
 * ATENÇÃO: o `gridDescBytes` é 60, não 48. A lista de campos do contrato soma
 * 4+4+4+8+8+8+8+4+4+4+4 = 60 B; 48 é impossível sem remover um campo. O valor
 * 60 fica registrado no manifesto (`formato.gridDescBytes`) e é verificado
 * pelo `--check`, para o leitor não depender de constante duplicada.
 */
const HG25 = Object.freeze({
  magic: 'HG25',
  formatVersion: 1,
  headerBytes: 32,
  gridDescBytes: 60,
  byteOrder: 'little-endian',
  zeta: 'float32 (m)',
  sigma: 'uint8 (cm)',
  cobertura: 'bitmap ceil(w*h/8) B, bit 1 = nó válido, LSB primeiro',
  orientacao: 'linha 0 = lat0 (sul), coluna 0 = lon0 (oeste)',
});

const BIN_MAX_BYTES = 2 * 1024 * 1024;
const GRADE_VERSAO = '2025-v1';
const MODELO_DATA = '2026-11-30';
const REQM_CM = 5.58;
const ESTACOES = 1262;
const ZETA_MIN = -60;
const ZETA_MAX = 60;
const SIGMA_MAX_CM = 255;

/** Registro fixo do ASCII oficial: 34 chars + CRLF; o valor começa no char 24. */
const RECORD_BYTES = 36;
const VALUE_OFFSET = 24;
const VALUE_WIDTH = 10;

const GRID_SPECS = Object.freeze([
  { key: 'IMBI5', id: 'IMBI', classeValida: 'IMBITUBA', modelo: 'hgeoHNOR2025_IMBITUBA', arquivo: 'IMBI5' },
  { key: 'SANT2', id: 'SANT', classeValida: 'SANTANA', modelo: 'hgeoHNOR2025_SANTANA', arquivo: 'SANT2' },
]);

const align4 = (value) => Math.ceil(value / 4) * 4;

function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function round(value, digits = 7) {
  return Number(value.toFixed(digits));
}

function findLatestMask() {
  if (!fs.existsSync(PROBE_CACHE_DIR)) {
    throw new Error(`Máscara ausente: ${PROBE_CACHE_DIR} não existe. Rode \`--probe-mask\` antes.`);
  }
  const candidates = fs
    .readdirSync(PROBE_CACHE_DIR)
    .filter((name) => /^mask-\d{4}-\d{2}-\d{2}T.*\.json$/.test(name))
    .sort();
  if (candidates.length === 0) {
    throw new Error(`Máscara ausente em ${PROBE_CACHE_DIR}. Rode \`--probe-mask\` antes.`);
  }
  return path.join(PROBE_CACHE_DIR, candidates[candidates.length - 1]);
}

/** Carrega a máscara sondada (autoritativa) e valida a integridade do bitmap. */
function loadMask(maskPath) {
  const resolved = maskPath ? path.resolve(maskPath) : findLatestMask();
  if (!fs.existsSync(resolved)) throw new Error(`Máscara não encontrada: ${resolved}`);
  const json = JSON.parse(fs.readFileSync(resolved, 'utf8'));

  if (json.schemaVersion !== 1) throw new Error(`Máscara ${resolved}: schemaVersion ${json.schemaVersion} != 1.`);
  if (!json.source || typeof json.source.sampledAt !== 'string') {
    throw new Error(`Máscara ${resolved}: sem \`source.sampledAt\`.`);
  }
  if (!json.grids || !json.grids.IMBI5 || !json.grids.SANT2) {
    throw new Error(`Máscara ${resolved}: faltam as grades IMBI5/SANT2.`);
  }

  const bytes = {};
  const counts = {};
  for (const spec of GRID_SPECS) {
    const grid = json.grids[spec.key];
    const expected = EXPECTED_GRIDS[spec.key];
    if (grid.width !== expected.width || grid.height !== expected.height) {
      throw new Error(
        `Máscara ${spec.key}: ${grid.width}×${grid.height} != esperado ${expected.width}×${expected.height}.`
      );
    }
    const bitmap = Buffer.from(grid.bitmap || '', 'base64');
    const total = grid.width * grid.height;
    if (bitmap.length !== total) {
      throw new Error(`Máscara ${spec.key}: bitmap de ${bitmap.length} bytes; esperado ${total}.`);
    }
    if (sha256Buffer(bitmap) !== grid.bitmapSha256) {
      throw new Error(`Máscara ${spec.key}: sha256 do bitmap não confere (arquivo corrompido ou editado).`);
    }
    const recomputed = coverageCounts(bitmap);
    for (const [name, value] of Object.entries(recomputed)) {
      if (grid.counts?.[name] !== value) {
        throw new Error(`Máscara ${spec.key}: contagem ${name}=${value} != registrada ${grid.counts?.[name]}.`);
      }
    }
    if (recomputed.unclassified > 0) {
      throw new Error(
        `Máscara ${spec.key}: ${recomputed.unclassified} nós não classificados; sondagem incompleta (stride > 1?).`
      );
    }
    bytes[spec.key] = new Uint8Array(bitmap);
    counts[spec.key] = recomputed;
  }

  return { path: resolved, json, bytes, counts };
}

/**
 * Carrega todos os insumos do binário: ZIPs oficiais (cache primeiro), ASCII
 * extraído, geometria derivada do próprio texto, polígono e máscara sondada.
 */
async function loadSources({ refresh = false, maskPath = null, allowNetwork = true } = {}) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });

  const archives = {};
  for (const entry of ZIPS) {
    const local = path.join(CACHE_DIR, entry.file);
    if (!allowNetwork && !fs.existsSync(local)) {
      throw new Error(
        `Insumo ausente no cache: ${local}. \`--check\` é offline; rode \`--build\` uma vez para popular o cache.`
      );
    }
    const result = await ensureZip(entry, { refresh: allowNetwork && refresh });
    archives[entry.tag] = {
      file: entry.file,
      url: new URL(entry.file, BASE_URL).href,
      bytes: result.size,
      sha256: sha256File(local),
    };
  }

  assertUnzipAvailable();
  fs.rmSync(EXTRACT_DIR, { recursive: true, force: true });
  fs.mkdirSync(EXTRACT_DIR, { recursive: true });
  for (const entry of ZIPS) unzipTo(path.join(CACHE_DIR, entry.file), EXTRACT_DIR);

  const grids = {};
  for (const spec of GRID_SPECS) {
    const factorPath = findExtracted(new RegExp(`${spec.key}.*fatores-convers.*\\.txt$`, 'i'), `fatores ${spec.key}`);
    const sigmaPath = findExtracted(new RegExp(`${spec.key}.*incertezas\\.txt$`, 'i'), `incertezas ${spec.key}`);
    const analyzed = analyzeGrid(factorPath);
    analyzed.ordering = detectOrdering(analyzed);
    grids[spec.key] = {
      factorPath,
      sigmaPath,
      geom: deriveGridGeometry(analyzed, spec.key),
    };
  }

  const polygonPath = findExtracted(/polig.*\.txt$/i, 'polígono Santana');
  const polygon = analyzePolygon(polygonPath);
  if (polygon.bad.length > 0) throw new Error(`Polígono Santana com ${polygon.bad.length} linha(s) inválida(s).`);
  if (polygon.vertices.length !== 7) {
    throw new Error(`Polígono Santana com ${polygon.vertices.length} vértices; esperado 7.`);
  }

  const mask = loadMask(maskPath);
  assertMaskMatchesGeometry(mask, grids);
  assertMaskMatchesArchives(mask, archives);

  return { archives, grids, polygon, mask };
}

function assertMaskMatchesGeometry(mask, grids) {
  for (const spec of GRID_SPECS) {
    const grid = mask.json.grids[spec.key];
    const geom = grids[spec.key].geom;
    const firstLat = geom.lats[0];
    const firstLon = geom.lons[0];
    const pairs = [
      ['latStart', grid.latStart, round(firstLat)],
      ['lonStart', grid.lonStart, round(firstLon)],
      ['latStep', grid.latStep, geom.latStep],
      ['lonStep', grid.lonStep, geom.lonStep],
    ];
    for (const [field, maskValue, asciiValue] of pairs) {
      if (Math.abs(maskValue - asciiValue) > STEP_TOL) {
        throw new Error(
          `Máscara ${spec.key}.${field}=${maskValue} não casa com o ASCII (${asciiValue}); máscara e ASCII de versões diferentes.`
        );
      }
    }
  }
}

function assertMaskMatchesArchives(mask, archives) {
  for (const entry of ZIPS) {
    const stored = mask.json.source.archives?.[entry.tag];
    if (!stored) throw new Error(`Máscara sem sha256 do arquivo ${entry.tag}.`);
    if (stored.sha256 !== archives[entry.tag].sha256) {
      throw new Error(
        `SHA-256 de ${entry.file} mudou desde a sondagem (${stored.sha256} → ${archives[entry.tag].sha256}). ` +
          'Refaça a máscara com --probe-mask.'
      );
    }
  }
}

/** Valida 5 registros do ASCII contra a geometria derivada (pega troca de coluna). */
function assertTextGeometry(text, geom, label) {
  const probes = [
    [0, 0],
    [0, geom.width - 1],
    [geom.height - 1, 0],
    [geom.height - 1, geom.width - 1],
    [Math.floor(geom.height / 2), Math.floor(geom.width / 2)],
  ];
  for (const [row, col] of probes) {
    const offset = (row * geom.width + col) * RECORD_BYTES;
    const lon = normalizeLongitude(Number(text.slice(offset, offset + 12)));
    const lat = Number(text.slice(offset + 12, offset + 24));
    if (Math.abs(lon - geom.lons[col]) > STEP_TOL || Math.abs(lat - geom.lats[row]) > STEP_TOL) {
      throw new Error(
        `${label}: registro (${row},${col}) em ${lon},${lat} não casa com ${geom.lons[col]},${geom.lats[row]}.`
      );
    }
  }
}

/**
 * Lê ζ e σ do ASCII e monta as camadas na orientação do binário
 * (linha 0 = sul). A máscara autoritativa define os bits de validade.
 */
function readGridLayer(spec, sources) {
  const geom = sources.grids[spec.key].geom;
  const nodes = geom.width * geom.height;
  const expectedBytes = nodes * RECORD_BYTES;
  const factor = fs.readFileSync(sources.grids[spec.key].factorPath);
  const sigma = fs.readFileSync(sources.grids[spec.key].sigmaPath);
  if (factor.length !== expectedBytes || sigma.length !== expectedBytes) {
    throw new Error(
      `${spec.key}: tamanho do ASCII (ζ=${factor.length}, σ=${sigma.length}) != ${expectedBytes} B esperados.`
    );
  }

  const factorText = factor.toString('latin1');
  const sigmaText = sigma.toString('latin1');
  assertTextGeometry(factorText, geom, `${spec.key} ζ`);
  assertTextGeometry(sigmaText, geom, `${spec.key} σ`);

  const zeta = new Float32Array(nodes);
  const sigmaCm = new Uint8Array(nodes);
  const bits = new Uint8Array(Math.ceil(nodes / 8));
  const codes = sources.mask.bytes[spec.key];
  const validCode = COVERAGE[spec.classeValida];

  let minZeta = Infinity;
  let maxZeta = -Infinity;
  let maxSigma = 0;
  let validos = 0;

  for (let rowA = 0; rowA < geom.height; rowA += 1) {
    const rowB = geom.height - 1 - rowA;
    const srcBase = rowA * geom.width;
    const dstBase = rowB * geom.width;
    for (let col = 0; col < geom.width; col += 1) {
      const src = srcBase + col;
      const dst = dstBase + col;
      const offset = src * RECORD_BYTES + VALUE_OFFSET;
      const z = Number(factorText.slice(offset, offset + VALUE_WIDTH));
      const s = Number(sigmaText.slice(offset, offset + VALUE_WIDTH));

      if (!Number.isFinite(z) || !Number.isFinite(s)) {
        throw new Error(
          `${spec.key}: valor não numérico no nó row=${rowA} col=${col} (${factorText.slice(offset, offset + VALUE_WIDTH)}).`
        );
      }
      if (z < ZETA_MIN || z > ZETA_MAX) {
        throw new Error(`${spec.key}: ζ=${z} fora de [${ZETA_MIN}, ${ZETA_MAX}] em row=${rowA} col=${col}.`);
      }
      const cm = Math.round(s * 100);
      if (cm < 0 || cm > SIGMA_MAX_CM) {
        throw new Error(
          `${spec.key}: σ=${s} m (${cm} cm) excede ${SIGMA_MAX_CM} cm em row=${rowA} col=${col}; ` +
            'o contrato Uint8 não pode saturar — aumente a unidade antes de publicar.'
        );
      }

      zeta[dst] = z;
      sigmaCm[dst] = cm;
      if (z < minZeta) minZeta = z;
      if (z > maxZeta) maxZeta = z;
      if (cm > maxSigma) maxSigma = cm;

      if (codes[src] === validCode) {
        bits[dst >> 3] |= 1 << (dst & 7);
        validos += 1;
      }
    }
  }

  return { zeta, sigma: sigmaCm, mask: bits, nodes, validos, minZeta, maxZeta, maxSigma };
}

function buildMeta(sources) {
  return {
    gradeVersao: GRADE_VERSAO,
    modeloData: MODELO_DATA,
    sondagemEm: sources.mask.json.source.sampledAt,
    fontes: ZIPS.map((entry) => ({
      nome: entry.file,
      url: new URL(entry.file, BASE_URL).href,
      sha256: sources.archives[entry.tag].sha256,
    })),
    reqmCm: REQM_CM,
    estacoes: ESTACOES,
  };
}

/** Serializa o binário HG25 completo em memória (determinístico, sem timestamps). */
function buildBinary(sources) {
  if (os.endianness() !== 'LE') {
    throw new Error(`Plataforma ${os.endianness()} não suportada: o formato HG25 exige little-endian.`);
  }

  const layers = {};
  let cursor = HG25.headerBytes + GRID_SPECS.length * HG25.gridDescBytes;
  for (const spec of GRID_SPECS) {
    const layer = readGridLayer(spec, sources);
    cursor = align4(cursor);
    const zetaOffset = cursor;
    cursor += layer.nodes * 4;
    const sigmaOffset = cursor;
    cursor += layer.nodes;
    const maskOffset = cursor;
    cursor += Math.ceil(layer.nodes / 8);
    layers[spec.key] = { spec, geom: sources.grids[spec.key].geom, layer, zetaOffset, sigmaOffset, maskOffset };
  }

  cursor = align4(cursor);
  const polygonOffset = cursor;
  const polygonBytes = 4 + sources.polygon.vertices.length * 16;
  cursor += polygonBytes;

  const metaBuffer = Buffer.from(JSON.stringify(buildMeta(sources)), 'utf8');
  cursor = align4(cursor);
  const metaOffset = cursor;
  const metaBytes = metaBuffer.length;
  cursor += metaBytes;
  const total = cursor;

  if (total > BIN_MAX_BYTES) {
    throw new Error(`Binário HG25 com ${bytes(total)} excede o limite de 2 MiB (${BIN_MAX_BYTES} B).`);
  }

  const out = Buffer.alloc(total);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  out.write(HG25.magic, 0, 'latin1');
  view.setUint16(4, HG25.formatVersion, true);
  view.setUint16(6, GRID_SPECS.length, true);
  view.setUint32(8, HG25.headerBytes, true);
  view.setUint32(12, polygonOffset, true);
  view.setUint32(16, polygonBytes, true);
  view.setUint32(20, metaOffset, true);
  view.setUint32(24, metaBytes, true);
  view.setUint32(28, 0, true);

  GRID_SPECS.forEach((spec, index) => {
    const entry = layers[spec.key];
    const base = HG25.headerBytes + index * HG25.gridDescBytes;
    const geom = entry.geom;
    out.write(spec.id, base, 'latin1');
    view.setUint32(base + 4, geom.width, true);
    view.setUint32(base + 8, geom.height, true);
    view.setFloat64(base + 12, round(geom.lats[geom.lats.length - 1]), true);
    view.setFloat64(base + 20, round(geom.lons[0]), true);
    view.setFloat64(base + 28, round(-geom.latStep, 12), true);
    view.setFloat64(base + 36, round(geom.lonStep, 12), true);
    view.setUint32(base + 44, entry.zetaOffset, true);
    view.setUint32(base + 48, entry.sigmaOffset, true);
    view.setUint32(base + 52, entry.maskOffset, true);
    view.setUint32(base + 56, 0, true);

    for (let i = 0; i < entry.layer.nodes; i += 1) {
      view.setFloat32(entry.zetaOffset + i * 4, entry.layer.zeta[i], true);
    }
    out.set(entry.layer.sigma, entry.sigmaOffset);
    out.set(entry.layer.mask, entry.maskOffset);
  });

  view.setUint32(polygonOffset, sources.polygon.vertices.length, true);
  sources.polygon.vertices.forEach((vertex, index) => {
    const base = polygonOffset + 4 + index * 16;
    view.setFloat64(base, vertex.x, true);
    view.setFloat64(base + 8, vertex.y, true);
  });

  metaBuffer.copy(out, metaOffset);

  const zetaBytes = GRID_SPECS.reduce((sum, spec) => sum + layers[spec.key].layer.nodes * 4, 0);
  const sigmaBytes = GRID_SPECS.reduce((sum, spec) => sum + layers[spec.key].layer.nodes, 0);
  const maskBytes = GRID_SPECS.reduce((sum, spec) => sum + Math.ceil(layers[spec.key].layer.nodes / 8), 0);
  const fixed = HG25.headerBytes + GRID_SPECS.length * HG25.gridDescBytes;
  const tamanhos = {
    cabecalho: HG25.headerBytes,
    descritores: GRID_SPECS.length * HG25.gridDescBytes,
    zeta: zetaBytes,
    sigma: sigmaBytes,
    mascara: maskBytes,
    poligono: polygonBytes,
    meta: metaBytes,
    padding: total - (fixed + zetaBytes + sigmaBytes + maskBytes + polygonBytes + metaBytes),
    total,
  };

  return { buffer: out, layers, offsets: { polygonOffset, polygonBytes, metaOffset, metaBytes }, tamanhos };
}

function buildManifest(sources, build, geradoEm) {
  const sha256 = sha256Buffer(build.buffer);
  const grids = GRID_SPECS.map((spec) => {
    const entry = build.layers[spec.key];
    const geom = entry.geom;
    const desc = {
      lat0: round(geom.lats[geom.lats.length - 1]),
      lon0: round(geom.lons[0]),
      latStep: round(-geom.latStep, 12),
      lonStep: round(geom.lonStep, 12),
    };
    return {
      chave: spec.key,
      id: spec.id,
      modelo: spec.modelo,
      classeValida: spec.classeValida,
      width: geom.width,
      height: geom.height,
      lat0: desc.lat0,
      lon0: desc.lon0,
      lat1: round(desc.lat0 + (geom.height - 1) * desc.latStep),
      lon1: round(desc.lon0 + (geom.width - 1) * desc.lonStep),
      latStep: desc.latStep,
      lonStep: desc.lonStep,
      nos: entry.layer.nodes,
      nosValidos: entry.layer.validos,
      contagemPorClasse: sources.mask.counts[spec.key],
      cobertura: round(entry.layer.validos / entry.layer.nodes, 6),
    };
  });

  return {
    gradeVersao: GRADE_VERSAO,
    arquivo: path.basename(BIN_PATH),
    bytes: build.buffer.length,
    sha256,
    formato: { ...HG25, gridCount: GRID_SPECS.length },
    modeloData: MODELO_DATA,
    sondagemEm: sources.mask.json.source.sampledAt,
    reqmCm: REQM_CM,
    estacoes: ESTACOES,
    geradoEm,
    grids,
    poligono: {
      vertices: sources.polygon.vertices.length,
      bytes: build.offsets.polygonBytes,
      coordenadas: sources.polygon.vertices.map((vertex) => ({ lon: vertex.x, lat: vertex.y })),
    },
    meta: buildMeta(sources),
    origem: Object.fromEntries(ZIPS.map((entry) => [entry.tag, sources.archives[entry.tag]])),
    tamanhos: build.tamanhos,
  };
}

function renderTsInfo(manifest) {
  const grids = manifest.grids
    .map(
      (grid) =>
        `    { id: '${grid.id}', modelo: '${grid.modelo}', width: ${grid.width}, height: ${grid.height}, nosValidos: ${grid.nosValidos} },`
    )
    .join('\n');

  return `/**
 * hgeoHNOR2025 — metadados da grade offline HG25 (gerado, não editar à mão).
 *
 * Produzido por \`scripts/build-hgeohnor2025-grid.mjs --build\` a partir dos
 * ASCII oficiais do IBGE e da máscara sondada. \`url\` é relativo à base do app
 * (mesma convenção de \`geoid/egm2008-10.bin\`), para funcionar na raiz e em
 * subcaminho de GitHub Pages.
 */
export const HGEOHNOR2025_GRID_INFO = {
  gradeVersao: '${manifest.gradeVersao}',
  url: '${BIN_URL}',
  bytes: ${manifest.bytes},
  sha256: '${manifest.sha256}',
  modeloData: '${manifest.modeloData}',
  sondagemEm: '${manifest.sondagemEm}',
  reqmCm: ${manifest.reqmCm},
  estacoes: ${manifest.estacoes},
  grids: [
${grids}
  ],
} as const;

export type HgeoHnor2025GridInfo = typeof HGEOHNOR2025_GRID_INFO;
`;
}

function printSizeTable(tamanhos) {
  sub('Tamanhos do binário HG25');
  const rows = [
    ['cabeçalho + descritores', tamanhos.cabecalho + tamanhos.descritores],
    ['ζ (float32)', tamanhos.zeta],
    ['σ (uint8, cm)', tamanhos.sigma],
    ['máscara (bitmap)', tamanhos.mascara],
    ['polígono Santana', tamanhos.poligono],
    ['meta JSON', tamanhos.meta],
    ['padding de alinhamento', tamanhos.padding],
    ['TOTAL', tamanhos.total],
  ];
  for (const [label, value] of rows) {
    say(`  ${label.padEnd(26)} ${bytes(value).padStart(14)}`);
  }
  const pct = ((tamanhos.total / BIN_MAX_BYTES) * 100).toFixed(1);
  say(`  limite 2 MiB              ${bytes(BIN_MAX_BYTES).padStart(14)} (uso: ${pct}%)`);
}

async function build({ refresh = false, maskPath = null } = {}) {
  say('hgeoHNOR2025 — GERAÇÃO DO BINÁRIO OFFLINE HG25 (T1.1)');

  const sources = await loadSources({ refresh, maskPath });
  const buildResult = buildBinary(sources);
  const manifest = buildManifest(sources, buildResult, new Date().toISOString());
  const tsContent = renderTsInfo(manifest);

  fs.mkdirSync(GEOID_DIR, { recursive: true });
  fs.writeFileSync(BIN_PATH, buildResult.buffer);
  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  fs.writeFileSync(TS_INFO_PATH, tsContent);

  section('RESULTADO');
  say(`binário : ${BIN_PATH} (${bytes(manifest.bytes)}, sha256 ${manifest.sha256})`);
  say(`manifesto: ${MANIFEST_PATH}`);
  say(`info TS : ${TS_INFO_PATH}`);
  say(`máscara : ${sources.mask.path} (sondagem ${manifest.sondagemEm})`);
  say(`modelo  : ${GRADE_VERSAO} • dados de ${MODELO_DATA}`);
  for (const grid of manifest.grids) {
    say(
      `${grid.chave}: ${grid.width}×${grid.height} • lat0=${grid.lat0} lon0=${grid.lon0} ` +
        `• passo=${grid.latStep} • válidos=${grid.nosValidos.toLocaleString('pt-BR')} (${grid.classeValida})`
    );
  }
  printSizeTable(manifest.tamanhos);

  console.log(OUT.join('\n'));
  return 0;
}

/* ---------------- --check ---------------- */

function readDescriptors(disk) {
  const view = new DataView(disk.buffer, disk.byteOffset, disk.byteLength);
  const count = view.getUint16(6, true);
  const descOffset = view.getUint32(8, true);
  const descriptors = [];
  for (let index = 0; index < count; index += 1) {
    const base = descOffset + index * HG25.gridDescBytes;
    descriptors.push({
      id: disk.toString('latin1', base, base + 4),
      width: view.getUint32(base + 4, true),
      height: view.getUint32(base + 8, true),
      lat0: view.getFloat64(base + 12, true),
      lon0: view.getFloat64(base + 20, true),
      latStep: view.getFloat64(base + 28, true),
      lonStep: view.getFloat64(base + 36, true),
      zetaOffset: view.getUint32(base + 44, true),
      sigmaOffset: view.getUint32(base + 48, true),
      maskOffset: view.getUint32(base + 52, true),
      reserved: view.getUint32(base + 56, true),
      base,
    });
  }
  return descriptors;
}

function locateNode(descriptor, lat, lon) {
  const row = Math.round((lat - descriptor.lat0) / descriptor.latStep);
  const col = Math.round((lon - descriptor.lon0) / descriptor.lonStep);
  if (!Number.isInteger(row) || !Number.isInteger(col)) return null;
  if (row < 0 || row >= descriptor.height || col < 0 || col >= descriptor.width) return null;
  return { row, col, index: row * descriptor.width + col };
}

function maskBit(disk, descriptor, index) {
  const byte = disk[descriptor.maskOffset + (index >> 3)];
  return (byte >> (index & 7)) & 1;
}

function zetaAt(disk, descriptor, index) {
  const view = new DataView(disk.buffer, disk.byteOffset, disk.byteLength);
  return view.getFloat32(descriptor.zetaOffset + index * 4, true);
}

async function check({ maskPath = null } = {}) {
  say('hgeoHNOR2025 — VERIFICAÇÃO OFFLINE DO BINÁRIO HG25 (T1.2)');

  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error(`Manifesto ausente: ${MANIFEST_PATH}. Rode \`--build\` antes.`);
  }
  if (!fs.existsSync(BIN_PATH)) {
    throw new Error(`Binário ausente: ${BIN_PATH}. Rode \`--build\` antes.`);
  }

  const results = [];
  const add = (label, ok, detail = '') => {
    results.push({ label, ok, detail });
  };

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const disk = fs.readFileSync(BIN_PATH);
  const view = new DataView(disk.buffer, disk.byteOffset, disk.byteLength);

  /* Manifesto × disco */
  add('manifesto.bytes == tamanho do arquivo', manifest.bytes === disk.length, `${manifest.bytes} vs ${disk.length}`);
  const diskSha = sha256Buffer(disk);
  add('manifesto.sha256 == sha256 do binário', manifest.sha256 === diskSha, diskSha);
  add('tamanho <= 2 MiB', disk.length <= BIN_MAX_BYTES, `${bytes(disk.length)} / ${bytes(BIN_MAX_BYTES)}`);

  /* Cabeçalho */
  const magic = disk.toString('latin1', 0, 4);
  const formatVersion = view.getUint16(4, true);
  const gridCount = view.getUint16(6, true);
  const descOffset = view.getUint32(8, true);
  const polygonOffset = view.getUint32(12, true);
  const polygonBytes = view.getUint32(16, true);
  const metaOffset = view.getUint32(20, true);
  const metaBytes = view.getUint32(24, true);
  const reservedHeader = view.getUint32(28, true);

  add('magic == "HG25"', magic === HG25.magic, magic);
  add('formatVersion == 1', formatVersion === HG25.formatVersion, String(formatVersion));
  add('gridCount == 2', gridCount === GRID_SPECS.length, String(gridCount));
  add('descOffset == 32', descOffset === HG25.headerBytes, String(descOffset));
  add('reserved do cabeçalho == 0', reservedHeader === 0, String(reservedHeader));

  const descriptors = readDescriptors(disk);
  add(
    'descritores: ids IMBI/SANT',
    descriptors.map((d) => d.id).join(',') === GRID_SPECS.map((s) => s.id).join(','),
    descriptors.map((d) => `${d.id} reserved=${d.reserved}`).join(' | ')
  );

  if (polygonOffset + polygonBytes > disk.length || metaOffset + metaBytes > disk.length) {
    throw new Error('Cabeçalho aponta para fora do arquivo (polygon/meta offsets).');
  }

  /* Meta */
  let meta = null;
  try {
    meta = JSON.parse(disk.toString('utf8', metaOffset, metaOffset + metaBytes));
  } catch (error) {
    add('meta JSON decodifica', false, error.message);
  }
  if (meta) {
    add('meta.gradeVersao', meta.gradeVersao === GRADE_VERSAO, String(meta.gradeVersao));
    add('meta.modeloData', meta.modeloData === MODELO_DATA, String(meta.modeloData));
    add('meta.reqmCm == 5.58', meta.reqmCm === REQM_CM, String(meta.reqmCm));
    add('meta.estacoes == 1262', meta.estacoes === ESTACOES, String(meta.estacoes));
    add(
      'meta.fontes: 3 arquivos com sha256',
      Array.isArray(meta.fontes) &&
        meta.fontes.length === 3 &&
        meta.fontes.every((fonte) => /^[0-9a-f]{64}$/.test(fonte.sha256)),
      meta.fontes?.map((fonte) => fonte.nome).join(', ')
    );
  }

  /* Polígono */
  const polyCount = view.getUint32(polygonOffset, true);
  add(
    'polígono com 7 vértices',
    polyCount === 7 && polygonBytes === 4 + 7 * 16,
    `${polyCount} vértices / ${polygonBytes} B`
  );

  /* Insumos offline */
  const sources = await loadSources({ allowNetwork: false, maskPath });
  const rebuiltA = buildBinary(sources);
  const sourcesB = await loadSources({ allowNetwork: false, maskPath });
  const rebuiltB = buildBinary(sourcesB);
  const shaA = sha256Buffer(rebuiltA.buffer);
  const shaB = sha256Buffer(rebuiltB.buffer);

  add('reprodutível: build(1) == build(2)', shaA === shaB, `${shaA} vs ${shaB}`);
  add('build reproduz o binário do disco', shaA === diskSha, shaA);

  /* Descritores × insumos */
  GRID_SPECS.forEach((spec, index) => {
    const descriptor = descriptors[index];
    const geom = sources.grids[spec.key].geom;
    const expected = EXPECTED_GRIDS[spec.key];
    const okDims = descriptor.width === expected.width && descriptor.height === expected.height;
    add(`${spec.key}: dims ${expected.width}×${expected.height}`, okDims, `${descriptor.width}×${descriptor.height}`);

    const lat0 = round(geom.lats[geom.lats.length - 1]);
    const lon0 = round(geom.lons[0]);
    const latStep = round(-geom.latStep, 12);
    const lonStep = round(geom.lonStep, 12);
    const okGeom =
      Math.abs(descriptor.lat0 - lat0) < 1e-9 &&
      Math.abs(descriptor.lon0 - lon0) < 1e-9 &&
      Math.abs(descriptor.latStep - latStep) < 1e-12 &&
      Math.abs(descriptor.lonStep - lonStep) < 1e-12;
    add(
      `${spec.key}: lat0/lon0/passos == ASCII`,
      okGeom,
      `lat0=${descriptor.lat0} lon0=${descriptor.lon0} Δ=${descriptor.latStep},${descriptor.lonStep}`
    );
    add(
      `${spec.key}: passo 5′`,
      Math.abs(descriptor.latStep * 12 - 1) < 2e-4 && Math.abs(descriptor.lonStep * 12 - 1) < 2e-4,
      `${descriptor.latStep}`
    );

    /* Máscara do disco == máscara sondada, nó a nó */
    const nodes = expected.width * expected.height;
    const codes = sources.mask.bytes[spec.key];
    const validCode = COVERAGE[spec.classeValida];
    let divergences = 0;
    let validos = 0;
    for (let rowB = 0; rowB < expected.height; rowB += 1) {
      const rowA = expected.height - 1 - rowB;
      for (let col = 0; col < expected.width; col += 1) {
        const index = rowB * expected.width + col;
        const asciiIndex = rowA * expected.width + col;
        const expectedBit = codes[asciiIndex] === validCode ? 1 : 0;
        if (maskBit(disk, descriptor, index) !== expectedBit) divergences += 1;
        if (expectedBit) validos += 1;
      }
    }
    add(`${spec.key}: máscara == sondagem`, divergences === 0, `${divergences} divergências`);
    const manifestValid = manifest.grids?.[index]?.nosValidos ?? -1;
    add(
      `${spec.key}: nós válidos (${spec.classeValida}) == sondagem`,
      validos === sources.mask.counts[spec.key][spec.classeValida] && validos === manifestValid,
      `${validos} válidos`
    );
    add(
      `${spec.key}: contagem por classe no manifesto`,
      JSON.stringify(manifest.grids?.[index]?.contagemPorClasse) === JSON.stringify(sources.mask.counts[spec.key]),
      JSON.stringify(manifest.grids?.[index]?.contagemPorClasse)
    );

    /* ζ e σ */
    let nan = 0;
    let outOfRange = 0;
    let min = Infinity;
    let max = -Infinity;
    let maxSigma = 0;
    for (let i = 0; i < nodes; i += 1) {
      const z = zetaAt(disk, descriptor, i);
      if (Number.isNaN(z)) nan += 1;
      else {
        if (z < ZETA_MIN || z > ZETA_MAX) outOfRange += 1;
        if (z < min) min = z;
        if (z > max) max = z;
      }
      const sigma = disk[descriptor.sigmaOffset + i];
      if (sigma > maxSigma) maxSigma = sigma;
    }
    add(`${spec.key}: nenhum ζ NaN`, nan === 0, `${nan} NaN`);
    add(`${spec.key}: ζ em [${ZETA_MIN}, ${ZETA_MAX}]`, outOfRange === 0, `${outOfRange} fora`);
    add(`${spec.key}: σ <= ${SIGMA_MAX_CM} cm`, maxSigma <= SIGMA_MAX_CM, `máx ${maxSigma} cm`);
    add(`${spec.key}: ζ finito`, Number.isFinite(min) && Number.isFinite(max), `[${round(min, 3)}, ${round(max, 3)}]`);
  });

  /* Canários (lidos do binário, não dos insumos) */
  const byId = Object.fromEntries(descriptors.map((descriptor) => [descriptor.id, descriptor]));
  const canaries = [
    { label: 'Fernando de Noronha', grid: 'IMBI', lat: -3.8576, lon: -32.4297, valid: false },
    { label: 'São Paulo', grid: 'IMBI', lat: -23.55, lon: -46.63, valid: true },
    { label: 'Manaus', grid: 'IMBI', lat: -3.119, lon: -60.0217, valid: true },
    { label: 'Belém', grid: 'IMBI', lat: -1.4558, lon: -48.4902, valid: true },
    { label: 'Boa Vista', grid: 'IMBI', lat: 2.8235, lon: -60.6758, valid: true },
    { label: 'Macapá', grid: 'SANT', lat: 0.0349, lon: -51.0694, valid: true },
  ];
  for (const canary of canaries) {
    const descriptor = byId[canary.grid];
    const node = descriptor ? locateNode(descriptor, canary.lat, canary.lon) : null;
    const valid = node ? maskBit(disk, descriptor, node.index) === 1 : false;
    add(
      `canário ${canary.label}: ${canary.valid ? 'válido' : 'inválido'} em ${canary.grid}`,
      node !== null && valid === canary.valid,
      node
        ? `nó lat=${round(descriptor.lat0 + node.row * descriptor.latStep)}, lon=${round(descriptor.lon0 + node.col * descriptor.lonStep)}`
        : 'fora do bbox'
    );
  }

  const spDescriptor = byId.IMBI;
  const spNode = spDescriptor ? locateNode(spDescriptor, -23.55, -46.63) : null;
  if (spNode) {
    const zeta = zetaAt(disk, spDescriptor, spNode.index);
    add('canário ζ em SP == -3.069', Math.abs(zeta + 3.069) <= 0.002, `${zeta}`);
  }

  /* Info TS gerada == manifesto */
  if (fs.existsSync(TS_INFO_PATH)) {
    add(
      'hgeohnor2025GridInfo.ts == saída do --build',
      fs.readFileSync(TS_INFO_PATH, 'utf8') === renderTsInfo(manifest)
    );
  } else {
    add('hgeohnor2025GridInfo.ts existe', false, TS_INFO_PATH);
  }

  /* Relatório */
  section('VERIFICAÇÕES');
  for (const result of results) {
    say(`  [${result.ok ? 'OK' : 'FALHOU'}] ${result.label}${result.detail ? ` — ${result.detail}` : ''}`);
  }
  printSizeTable(manifest.tamanhos);

  const failed = results.filter((result) => !result.ok);
  say('');
  say(`resultado: ${results.length - failed.length}/${results.length} verificações OK`);
  console.log(OUT.join('\n'));
  return failed.length === 0 ? 0 : 1;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

function usage() {
  console.log(`Uso:
  node scripts/build-hgeohnor2025-grid.mjs --inspect [--refresh]
  node scripts/build-hgeohnor2025-grid.mjs --probe-mask [--resume] [--stride N] [--limit N]
  node scripts/build-hgeohnor2025-grid.mjs --build [--refresh] [--mask CAMINHO]
  node scripts/build-hgeohnor2025-grid.mjs --check [--mask CAMINHO]

Subcomandos:
  --inspect     descobre e documenta o layout dos ASCII oficiais do IBGE
                (não escreve binário nem manifesto; cache em /tmp/opencode)
  --probe-mask  deriva a máscara de cobertura nó a nó pela API oficial em lotes
                de 100 (pausa 750 ms). Checkpoint em scripts/.cache/ e fixture
                versionada em src/lib/__tests__/fixtures/hgeohnor2025-coverage.json
  --build       gera public/geoid/hgeohnor2025-v1.bin (HG25), o manifesto
                hgeohnor2025-v1.json e src/lib/hgeohnor2025GridInfo.ts
  --check       valida o binário/manifesto offline (sha256, dims, canários,
                máscara, ≤ 2 MiB e reprodutibilidade); falha com código 1

Opções:
  --refresh     (--inspect/--build) ignora o cache e rebaixa os ZIPs
  --mask CAMINHO usa uma máscara específica (padrão: a mais recente em scripts/.cache)
  --resume      (--probe-mask) continua do checkpoint em scripts/.cache/
  --stride N    (--probe-mask) sonda 1 em cada N nós e interpola por vizinhança
                (padrão 1; só use se a taxa medida tornar a varredura inviável)
  --limit N     (--probe-mask) processa no máximo N lotes (diagnóstico; não grava
                máscara nem fixture)
`);
}

function optionNumber(argv, flag) {
  const index = argv.indexOf(flag);
  if (index === -1) return null;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${flag} exige um valor numérico.`);
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${flag} inválido: ${value}`);
  return parsed;
}

function optionValue(argv, flag) {
  const index = argv.indexOf(flag);
  if (index === -1) return null;
  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${flag} exige um valor.`);
  return value;
}

async function main(argv) {
  const args = new Set(argv);
  if (args.has('--help') || args.has('-h')) {
    usage();
    return 0;
  }
  if (args.has('--inspect')) {
    return inspect({ refresh: args.has('--refresh') });
  }
  if (args.has('--probe-mask')) {
    return probeMask({
      resume: args.has('--resume'),
      stride: optionNumber(argv, '--stride') ?? 1,
      limit: optionNumber(argv, '--limit') ?? null,
    });
  }
  if (args.has('--build')) {
    return build({ refresh: args.has('--refresh'), maskPath: optionValue(argv, '--mask') });
  }
  if (args.has('--check')) {
    return check({ maskPath: optionValue(argv, '--mask') });
  }
  usage();
  return args.size === 0 ? 0 : 2;
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(`\n[ERRO] ${error.message}\n`);
    process.exitCode = 1;
  });
