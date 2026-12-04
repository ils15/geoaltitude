#!/usr/bin/env node
/* -- adapter roda no Node, nunca no bundle de browser */
/**
 * `linz-sid` — grade ASCII do NZGeoid2016 (Toitū Te Whenua / LINZ).
 *
 * Apesar da extensão `.sid` (MrSID), o arquivo distribuído pela LINZ
 * (`nzgeoid2016_sid_0.zip` → `New_Zealand_Quasigeoid_2016.sid`) é **texto
 * ASCII puro**. O layout observado no arquivo oficial em 2026-12-03 é:
 *
 *   linha 1:   nrows ncols lat0 lon0 dlat dlon
 *   linhas 2+: nrows × ncols valores em metros, separados por espaço
 *
 * O cabeçalho real é `2101 1801 -25.0000 160.0000 1.00 1.00`:
 *
 *   - `dlat`/`dlon` estão em **arcmin** (`1.00` = 1′), convertidos para graus
 *     aqui (÷ 60). Não são graus, como no `isg-asc` — por isso `isg-asc`
 *     rejeita este arquivo: a ordem dos campos é diferente;
 *   - `lat0 = -25` é o nó **norte** e as linhas crescem para o sul, então
 *     `row0 = norte` (exceção deliberada ao default `ROW0_SOUTH` do contrato
 *     `common.mjs`; o build `nz-geoid2016.mjs` inverte as linhas ao gravar o
 *     GEO1). Confirmado no arquivo: a linha 0 é a latitude -25 e a última
 *     linha, -60;
 *   - `lon0 = 160` com 1801 colunas de 1′ chega a 190°E: a grade **cruza o
 *     antimeridiano**. O armazenamento mantém a sequência leste contínua
 *     (160 → 190) com `lon0` normalizado em [-180, 180); a consulta enrola o
 *     delta de longitude (`sampleGrid`), então 179,9°E e 179,9°W caem em
 *     colunas distintas — não há coluna duplicada em 180 nem espelhamento.
 *
 * Fonte do layout: cabeçalho do próprio arquivo oficial da LINZ (produto
 * NZGeoid2016), registrado em `scripts/.cache/geoid/REPORT.md` §NZ. Não há
 * máscara nem σ no arquivo: todos os nós do retângulo têm valor.
 *
 * Canários usam `__fixtures__/linz-tiny.sid` (3×5, começando em 179°E para
 * exercitar a travessia do antimeridiano), construído a partir deste layout.
 */

import {
  ADAPTER_REASONS,
  adapterFail,
  asBuffer,
  isDecimalText,
  isFiniteNumber,
  latin1,
  makeModel,
  normalizeLon,
  resolveInput,
} from './common.mjs';

const MAX_DIMENSION = 1_000_000;
const MAX_NODES = 40_000_000;
/** Passo máximo aceito em arcmin (1°) — mantém o sniff longe de matrizes genéricas. */
const MAX_STEP_ARCMIN = 60;
/** Geoides regionais ficam muito abaixo deste teto; usado só na detecção. */
const MAX_ABS_VALUE = 1000;
const MIN_FIELD = 2;

const FALLBACK_MODEL = Object.freeze({
  id: 'nzgeoid2016',
  title: 'NZGeoid2016',
  provider: 'Toitū Te Whenua — Land Information New Zealand (LINZ)',
  licenseId: 'CC_BY_4_0',
  licenseText: 'CC BY 4.0 — © Toitū Te Whenua Land Information New Zealand (LINZ)',
  licenseUrl: 'https://www.linz.govt.nz/products-services/data/licensing-and-using-data',
  version: '2016',
  datum: 'NZVD2016',
  region: 'Nova Zelândia',
  heightType: 'NORMAL',
  quantity: 'ZETA',
  kernel: 'BILINEAR',
  modelDate: 0,
  retrievedAt: 20261203,
});

function isSpaceCode(code) {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

/** Linha 1 (sem o terminador) e o offset do primeiro valor. */
function splitHeader(text, what) {
  const end = text.indexOf('\n');
  if (end === -1) adapterFail(ADAPTER_REASONS.TRUNCATED, `${what}: arquivo sem linha de dados.`);
  const firstLine = text.slice(0, end).replace(/\r$/, '');
  return { firstLine, bodyOffset: end + 1 };
}

function parseHeader(line, what) {
  const tokens = line.trim().split(/\s+/);
  if (tokens.length !== 6) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: cabeçalho com ${tokens.length} campos; esperado 6 (LINZ).`);
  }
  if (!/^\d+$/.test(tokens[0]) || !/^\d+$/.test(tokens[1])) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: nrows/ncols não inteiros.`);
  }
  if (!tokens.slice(2).every(isDecimalText)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: lat0/lon0/dlat/dlon não numéricos.`);
  }

  const nrows = Number(tokens[0]);
  const ncols = Number(tokens[1]);
  const lat0 = Number(tokens[2]);
  const lon0 = Number(tokens[3]);
  const latStepArcmin = Number(tokens[4]);
  const lonStepArcmin = Number(tokens[5]);

  if (!(nrows >= MIN_FIELD && nrows <= MAX_DIMENSION) || !(ncols >= MIN_FIELD && ncols <= MAX_DIMENSION)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: dimensões ${nrows}×${ncols} inválidas.`);
  }
  const nodes = nrows * ncols;
  if (!Number.isSafeInteger(nodes) || nodes > MAX_NODES) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: ${nrows}×${ncols} excede o limite de nós.`);
  }
  if (![lat0, lon0, latStepArcmin, lonStepArcmin].every(isFiniteNumber)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: cabeçalho com número não finito.`);
  }
  if (!(lat0 >= -90 && lat0 <= 90)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: lat0=${lat0} fora de [-90, 90].`);
  if (!(lon0 >= -180 && lon0 < 360)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: lon0=${lon0} fora de [-180, 360).`);
  if (!(latStepArcmin > 0) || !(lonStepArcmin > 0)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: passos ${latStepArcmin}, ${lonStepArcmin}; ambos devem ser > 0.`);
  }
  if (latStepArcmin > MAX_STEP_ARCMIN || lonStepArcmin > MAX_STEP_ARCMIN) {
    adapterFail(
      ADAPTER_REASONS.LAYOUT,
      `${what}: passos ${latStepArcmin}′/${lonStepArcmin}′ acima de ${MAX_STEP_ARCMIN}′ (arcmin esperado).`
    );
  }

  const latStep = latStepArcmin / 60;
  const lonStep = lonStepArcmin / 60;
  // Row 0 é o nó norte: a última linha precisa continuar dentro da Terra.
  const lastLat = lat0 - (nrows - 1) * latStep;
  if (!(lastLat >= -90 && lastLat <= 90)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: última latitude ${lastLat} fora de [-90, 90].`);
  }
  const lonSpan = (ncols - 1) * lonStep;
  if (lonSpan > 360) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: vão de longitude ${lonSpan}° > 360°.`);
  if (lon0 + lonSpan > 540) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: longitude final acima de 540°.`);

  return { nrows, ncols, nodes, lat0, lon0, latStep, lonStep };
}

/**
 * Lê exatamente `nodes` decimais do corpo, aceitando qualquer espaço/quebra
 * de linha (o arquivo real quebra 10 por linha). Token extra ou caractere
 * inesperado é `layout`; token faltando é `truncated`.
 */
function parseValues(text, from, nodes, what) {
  const values = new Float32Array(nodes);
  let index = 0;
  let cursor = from;
  const length = text.length;
  while (cursor < length) {
    const code = text.charCodeAt(cursor);
    if (isSpaceCode(code)) {
      cursor += 1;
      continue;
    }
    const start = cursor;
    if (text[cursor] === '+' || text[cursor] === '-') cursor += 1;
    let digits = 0;
    while (cursor < length) {
      const digit = text.charCodeAt(cursor);
      if (digit < 48 || digit > 57) break;
      cursor += 1;
      digits += 1;
    }
    if (text[cursor] === '.') {
      cursor += 1;
      while (cursor < length) {
        const digit = text.charCodeAt(cursor);
        if (digit < 48 || digit > 57) break;
        cursor += 1;
        digits += 1;
      }
    }
    if (digits === 0) {
      adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: valor ${index} não decimal ("${text.slice(start, start + 12)}…").`);
    }
    if (cursor < length && !isSpaceCode(text.charCodeAt(cursor))) {
      adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: valor ${index} com caractere inesperado após o decimal.`);
    }
    if (index >= nodes) {
      adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: mais de ${nodes} valores (cabeçalho declara ${nodes}).`);
    }
    const value = Number(text.slice(start, cursor));
    if (!Number.isFinite(value)) {
      adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: valor ${index} não finito.`);
    }
    values[index] = value;
    index += 1;
  }
  if (index !== nodes) {
    adapterFail(ADAPTER_REASONS.TRUNCATED, `${what}: ${index} valor(es); o cabeçalho exige ${nodes}.`);
  }
  return values;
}

function parseSource(buffer, what) {
  const text = latin1(buffer);
  const { firstLine, bodyOffset } = splitHeader(text, what);
  const header = parseHeader(firstLine, what);
  const values = parseValues(text, bodyOffset, header.nodes, what);
  return { header, values };
}

function sniff(input) {
  try {
    const buffer = asBuffer(input, 'linz-sid');
    if (buffer.length < 64) return { match: false, evidence: `${buffer.length} B: curto demais` };
    // Texto puro: NUL/bytes de controle no começo descartam binários (GTX/NGS/NTv2).
    for (const byte of buffer.subarray(0, 512)) {
      if (byte === 0 || (byte < 9 && byte !== 0)) return { match: false, evidence: 'conteúdo binário' };
    }
    const { header, values } = parseSource(buffer, 'linz-sid.sniff');
    for (let index = 0; index < values.length; index += 1) {
      if (!Number.isFinite(values[index]) || Math.abs(values[index]) > MAX_ABS_VALUE) {
        return { match: false, evidence: `valor ${index}=${values[index]} fora de ±${MAX_ABS_VALUE} m` };
      }
    }
    const lon0 = normalizeLon(header.lon0);
    const lonEnd = lon0 + (header.ncols - 1) * header.lonStep;
    const crosses = lonEnd > 180;
    return {
      match: true,
      evidence:
        `LINZ ASCII ${header.nrows}×${header.ncols} (${header.nodes} valores), row0 norte ` +
        `${header.lat0},${lon0}, passo ${header.latStep * 60}′×${header.lonStep * 60}′ ` +
        `(lon ${lon0}→${lonEnd} = ${normalizeLon(lonEnd)}${crosses ? ', cruza antimeridiano' : ''})`,
    };
  } catch (error) {
    return { match: false, evidence: error instanceof Error ? error.message : String(error) };
  }
}

const adapter = {
  id: 'linz-sid',
  detect(input) {
    return sniff(input).match;
  },
  sniff,
  parse({ buffer, path, meta } = {}) {
    const source = resolveInput({ buffer, path }, 'linz-sid.parse');
    const { header, values } = parseSource(source, 'linz-sid.parse');
    const model = makeModel(meta, FALLBACK_MODEL);
    const lon0 = normalizeLon(header.lon0);
    const lonEnd = lon0 + (header.ncols - 1) * header.lonStep;
    const grid = {
      gridId: meta?.gridId ?? 'NZ',
      quantity: meta?.quantity ?? model.quantity,
      dtype: 'FLOAT32',
      // Exceção documentada: o arquivo é norte→sul e o build inverte as linhas.
      orientation: 'ROW0_NORTH',
      width: header.ncols,
      height: header.nrows,
      lat0: header.lat0,
      lon0,
      latStep: header.latStep,
      lonStep: header.lonStep,
      values,
      mask: null,
      sigma: null,
      // Metadados de leitura (ignorados pelo writer; usados pelo build/gate).
      crossesAntimeridian: lonEnd > 180,
      lonEastEdge: lonEnd,
      // Borda leste no referencial canônico [-180,180) (190°E ≡ -170°).
      lonEastNormalized: normalizeLon(lonEnd),
    };
    return { models: [{ ...model, grids: [grid.gridId] }], grids: [grid] };
  },
  meta: {
    model: FALLBACK_MODEL,
    quantity: 'ZETA',
  },
  fixtures: [
    {
      file: 'linz-tiny.sid',
      assertions: [
        { label: 'nó NW row0 (179°E)', lat: -10, lon: 179, expected: 1, tol: 1e-6, quantity: 'ZETA' },
        { label: 'nó 180° = -180° (sem duplicar)', lat: -10.5, lon: 180, expected: 8, tol: 1e-6, quantity: 'ZETA' },
        { label: 'nó SE (-179,5°W)', lat: -11, lon: -179.5, expected: 14, tol: 1e-6, quantity: 'ZETA' },
        { label: 'fora da grade', lat: -9, lon: 179, expected: null, tol: 0, quantity: 'ZETA' },
      ],
    },
  ],
  assertions: [],
};

adapter.assertions = adapter.fixtures.flatMap((fixture) => fixture.assertions);

export { adapter, parseHeader, parseSource };
export default adapter;
