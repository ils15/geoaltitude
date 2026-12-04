#!/usr/bin/env node
/* -- adapter roda no Node, nunca no bundle de browser */
/**
 * `ntv2` — grade NTv2/GSB (Canadian Spatial Reference System / Geoscience
 * Australia), usada para modelos horizontais e para geoides verticais
 * (AUSGeoid09/AUSGeoid2020).
 *
 * Fonte do layout consultada em 2026-12-03:
 *   - GDAL `frmts/raw/ntv2dataset.cpp` (release 3.13), que documenta o arquivo;
 *   - especificação NTv2 original (Natural Resources Canada / MGS Ontario);
 *   - dump real do AUSGeoid2020 (`ntv2_file`) reproduzido no fórum PROJ/GDAL.
 *
 * Estrutura:
 *   - cabeçalho: 11 registros de 16 B = 8 B de rótulo ASCII + 8 B de valor;
 *   - NUM_OREC/NUM_SREC/NUM_FILE/GS_COUNT são `int32` little-endian;
 *   - MAJOR_F/MINOR_F/MAJOR_T/MINOR_T e S_LAT/N_LAT/E_LONG/W_LONG/LAT_INC/
 *     LONG_INC são `f64` little-endian;
 *   - os demais (GS_TYPE, VERSION, SYSTEM_F/T, SUB_NAME, PARENT, CREATED,
 *     UPDATED) são texto ASCII de 8 B.
 *
 * Cada subgrade repete 11 registros de 16 B e é seguida por `GS_COUNT`
 * registros de 16 B com 4 `float32`: deslocamento em latitude, deslocamento em
 * longitude, erro em latitude e erro em longitude. Os deslocamentos estão em
 * **segundos de arco** quando `GS_TYPE = SECONDS`.
 *
 * Ordem dos nós (documentada pelo GDAL): o primeiro pixel é o canto sudeste,
 * as linhas varrem de leste para oeste e as linhas vão de sul para norte. O
 * adapter reverte as colunas e entrega `ROW0_SOUTH`/oeste→leste.
 *
 * Convenção de longitude
 * ----------------------
 * O NTv2 padrão grava `E_LONG > W_LONG` (leste positivo). A Geoscience
 * Australia grava o AUSGeoid2020 em **positive west**: `E_LONG=-626340` e
 * `W_LONG=-334800`, que são 174°E e 93°E. O parser aceita as duas convenções
 * lendo a ordem numérica — `E > W` é leste positivo, `W > E` é oeste positivo,
 * que é negado para voltar a leste positivo. `lonWest`/`lonEast` saem sempre em
 * **segundos de arco, leste positivo**, e `lonConvention` documenta o que foi
 * lido. Igual é rejeitado (`layout`), nunca adivinhado.
 *
 * Conversão para metros: `1″ ≈ 30,87 m` (arco meridiano médio). Modelos como
 * AUSGeoid2020 gravam a separação já em metros no primeiro band; nesse caso o
 * chamador passa `meta.ntv2.unit = 'metre'`. O default é `'arcsecond'`
 * (aceita o alias legado `'arcsec'`), para que uma grade horizontal não seja
 * aplicada como vertical por engano. O fator é configurável em
 * `meta.ntv2.arcsecToMetres`.
 *
 * Canários usam `__fixtures__/ntv2-tiny.gsb` (leste positivo, segundos),
 * `ntv2-west-tiny.gsb` (oeste positivo, mesmos nós) e `ntv2-metre-tiny.gsb`
 * (band em metros, `unit: 'metre'`).
 */

import {
  ADAPTER_REASONS,
  adapterFail,
  asBuffer,
  isFiniteNumber,
  makeModel,
  normalizeLon,
  resolveInput,
} from './common.mjs';

const RECORD_BYTES = 16;
const HEADER_RECORDS = 11;
const HEADER_BYTES = RECORD_BYTES * HEADER_RECORDS;
const ARCSEC_TO_METRES = 30.87;

const INT_RECORDS = new Set(['NUM_OREC', 'NUM_SREC', 'NUM_FILE', 'GS_COUNT']);
const DOUBLE_RECORDS = new Set([
  'MAJOR_F',
  'MINOR_F',
  'MAJOR_T',
  'MINOR_T',
  'S_LAT',
  'N_LAT',
  'E_LONG',
  'W_LONG',
  'LAT_INC',
  'LONG_INC',
]);
const TEXT_RECORDS = new Set([
  'GS_TYPE',
  'VERSION',
  'SYSTEM_F',
  'SYSTEM_T',
  'SUB_NAME',
  'PARENT',
  'CREATED',
  'UPDATED',
]);

const FALLBACK_MODEL = Object.freeze({
  id: 'fixture-ntv2',
  title: 'NTv2 fixture',
  provider: 'Geoscience Australia / NRCan',
  licenseId: 'CC_BY_4_0',
  licenseText: 'Creative Commons Attribution 4.0',
  licenseUrl: 'https://creativecommons.org/licenses/by/4.0/',
  version: 'fixture',
  datum: 'GDA2020',
  region: 'Austrália',
  heightType: 'ORTHO',
  quantity: 'N',
  kernel: 'BICUBIC_LOCAL',
  modelDate: 20261203,
  retrievedAt: 20261203,
});

function readRecord(buffer, offset, what) {
  if (offset < 0 || offset + RECORD_BYTES > buffer.length) {
    adapterFail(ADAPTER_REASONS.TRUNCATED, `${what}: registro em ${offset} além do fim do arquivo.`);
  }
  const label = buffer
    .toString('latin1', offset, offset + 8)
    .replace(/\0/g, '')
    .trim();
  const valueRaw = buffer.subarray(offset + 8, offset + 16);
  const valueText = valueRaw.toString('latin1').replace(/\0/g, '').trim();
  let value;
  if (INT_RECORDS.has(label)) {
    value = valueRaw.readInt32LE(0);
  } else if (DOUBLE_RECORDS.has(label)) {
    value = valueRaw.readDoubleLE(0);
    if (!isFiniteNumber(value)) {
      adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: ${label} não finito em ${offset}.`);
    }
  } else if (TEXT_RECORDS.has(label)) {
    value = valueText;
  } else {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: rótulo NTv2 desconhecido "${label}" em ${offset}.`);
  }
  return { label, value, valueText, offset };
}

function readHeader(buffer, what) {
  const records = new Map();
  for (let index = 0; index < HEADER_RECORDS; index += 1) {
    const record = readRecord(buffer, index * RECORD_BYTES, what);
    if (records.has(record.label)) {
      adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: registro NTv2 duplicado "${record.label}".`);
    }
    records.set(record.label, record.value);
  }
  const numOrec = records.get('NUM_OREC');
  const numSrec = records.get('NUM_SREC');
  const numFile = records.get('NUM_FILE');
  if (numOrec !== HEADER_RECORDS) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: NUM_OREC=${numOrec} (esperado ${HEADER_RECORDS}).`);
  }
  if (numSrec !== HEADER_RECORDS) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: NUM_SREC=${numSrec} (esperado ${HEADER_RECORDS}).`);
  }
  if (!(numFile >= 1)) adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: NUM_FILE=${numFile}.`);
  if (records.get('GS_TYPE') !== 'SECONDS') {
    adapterFail(ADAPTER_REASONS.UNSUPPORTED, `${what}: GS_TYPE="${records.get('GS_TYPE')}"; só SECONDS é suportado.`);
  }
  return records;
}

function parseSubgrid(buffer, offset, what) {
  if (offset + HEADER_BYTES > buffer.length) {
    adapterFail(ADAPTER_REASONS.TRUNCATED, `${what}: cabeçalho de subgrade em ${offset} excede o arquivo.`);
  }
  const records = new Map();
  for (let index = 0; index < HEADER_RECORDS; index += 1) {
    const record = readRecord(buffer, offset + index * RECORD_BYTES, what);
    records.set(record.label, record.value);
  }

  const subName = records.get('SUB_NAME');
  const sLat = records.get('S_LAT');
  const nLat = records.get('N_LAT');
  const eLong = records.get('E_LONG');
  const wLong = records.get('W_LONG');
  const latInc = records.get('LAT_INC');
  const longInc = records.get('LONG_INC');
  const count = records.get('GS_COUNT');
  if (typeof subName !== 'string' || subName.length === 0) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: SUB_NAME vazio.`);
  }
  if (![sLat, nLat, eLong, wLong, latInc, longInc].every(isFiniteNumber)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: limites/passos não finitos.`);
  }
  if (!(nLat > sLat)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: limites de latitude inválidos (S=${sLat} N=${nLat}).`);
  }
  // Convenção de longitude: leste positivo escreve E_LONG > W_LONG; oeste
  // positivo (AUSGeoid2020 da GA) escreve o limite leste numericamente menor.
  // Normalizamos para leste positivo em segundos de arco, sem adivinhar empate.
  let lonWest;
  let lonEast;
  let lonConvention;
  if (eLong > wLong) {
    lonConvention = 'positive-east';
    lonWest = wLong;
    lonEast = eLong;
  } else if (wLong > eLong) {
    lonConvention = 'positive-west';
    lonWest = -wLong;
    lonEast = -eLong;
  } else {
    adapterFail(
      ADAPTER_REASONS.LAYOUT,
      `${what}: limites de longitude ambíguos (E=${eLong} W=${wLong}); não é possível detectar a convenção.`
    );
  }
  if (!(lonEast > lonWest)) {
    adapterFail(
      ADAPTER_REASONS.LAYOUT,
      `${what}: limites de longitude inválidos após normalizar (W=${lonWest} E=${lonEast}, ${lonConvention}).`
    );
  }
  if (!(latInc > 0) || !(longInc > 0)) {
    adapterFail(ADAPTER_REASONS.LAYOUT, `${what}: incrementos inválidos (${latInc}, ${longInc}).`);
  }
  const rows = Math.round((nLat - sLat) / latInc) + 1;
  const cols = Math.round((lonEast - lonWest) / longInc) + 1;
  if (!(rows >= 1 && cols >= 1) || rows * cols !== count) {
    adapterFail(
      ADAPTER_REASONS.LAYOUT,
      `${what}: GS_COUNT=${count}; limites/passos implicam ${rows}×${cols}=${rows * cols}.`
    );
  }

  const dataOffset = offset + HEADER_BYTES;
  const dataBytes = count * RECORD_BYTES;
  if (dataOffset + dataBytes > buffer.length) {
    adapterFail(
      ADAPTER_REASONS.TRUNCATED,
      `${what}: ${count} nós exigem ${dataBytes} B após ${dataOffset}, arquivo tem ${buffer.length} B.`
    );
  }

  return {
    subName,
    sLat,
    nLat,
    eLong,
    wLong,
    lonWest,
    lonEast,
    lonConvention,
    latInc,
    longInc,
    rows,
    cols,
    count,
    dataOffset,
    nextOffset: dataOffset + dataBytes,
  };
}

function parseAll(buffer, what) {
  if (buffer.length < HEADER_BYTES) {
    adapterFail(ADAPTER_REASONS.TRUNCATED, `${what}: ${buffer.length} B (cabeçalho NTv2 exige ${HEADER_BYTES} B).`);
  }
  const header = readHeader(buffer, what);
  const subgrids = [];
  let offset = HEADER_BYTES;
  for (let index = 0; index < header.get('NUM_FILE'); index += 1) {
    const subgrid = parseSubgrid(buffer, offset, `${what} subgrade ${index}`);
    subgrids.push(subgrid);
    offset = subgrid.nextOffset;
  }
  if (offset < buffer.length) {
    // O NTv2 canônico encerra com um registro `END` de 16 B depois da última
    // subgrade (o AUSGeoid2020 usa: 352 + GS_COUNT·16 + 16). Aceitamos esse
    // único registro e continuamos recusando truncamento e lixo de outro tipo.
    const trailing = buffer.length - offset;
    const trailingLabel =
      trailing === RECORD_BYTES
        ? buffer
            .toString('latin1', offset, offset + 8)
            .replace(/\0/g, '')
            .trim()
        : null;
    if (trailingLabel !== 'END') {
      adapterFail(
        ADAPTER_REASONS.LAYOUT,
        `${what}: ${trailing} B extras após a última subgrade` +
          `${trailingLabel === null ? '' : ` (rótulo "${trailingLabel}", esperado "END")`}.`
      );
    }
  }
  return { header, subgrids };
}

function sniff(input) {
  try {
    const buffer = asBuffer(input, 'ntv2');
    const { header, subgrids } = parseAll(buffer, 'ntv2');
    return {
      match: true,
      evidence:
        `NTv2 ${header.get('NUM_FILE')} subgrade(s), GS_TYPE=${header.get('GS_TYPE')}, ` +
        `subgrades ${subgrids
          .map(
            (subgrid) =>
              `${subgrid.subName} ${subgrid.rows}×${subgrid.cols} ` +
              `${subgrid.lonConvention === 'positive-west' ? 'oeste+ ' : ''}lon ` +
              `${subgrid.lonWest / 3600}..${subgrid.lonEast / 3600}`
          )
          .join(', ')}`,
    };
  } catch (error) {
    return { match: false, evidence: error instanceof Error ? error.message : String(error) };
  }
}

const adapter = {
  id: 'ntv2',
  detect(input) {
    return sniff(input).match;
  },
  sniff,
  parse({ buffer, path, meta } = {}) {
    const source = resolveInput({ buffer, path }, 'ntv2.parse');
    const { subgrids } = parseAll(source, 'ntv2.parse');
    const model = makeModel(meta, FALLBACK_MODEL);
    const band = meta?.ntv2?.band ?? 0;
    if (!(band >= 0 && band <= 3)) adapterFail(ADAPTER_REASONS.LAYOUT, `ntv2.parse: band=${band} fora de [0, 3].`);
    const unit = meta?.ntv2?.unit ?? 'arcsecond';
    // `arcsec` é alias legado do default `arcsecond`; `metre` desliga a
    // conversão de segundos (AUSGeoid2020 grava a separação em metros).
    if (unit !== 'arcsecond' && unit !== 'arcsec' && unit !== 'metre') {
      adapterFail(ADAPTER_REASONS.LAYOUT, `ntv2.parse: unit="${unit}" (use arcsecond|arcsec|metre).`);
    }
    const factor = unit === 'metre' ? 1 : (meta?.ntv2?.arcsecToMetres ?? ARCSEC_TO_METRES);
    if (!(factor > 0)) adapterFail(ADAPTER_REASONS.LAYOUT, `ntv2.parse: fator de conversão inválido (${factor}).`);

    const grids = subgrids.map((subgrid, subgridIndex) => {
      const nodes = subgrid.count;
      const values = new Float32Array(nodes);
      const sigma = new Uint8Array(nodes);
      let hasSigma = false;
      for (let fileRow = 0; fileRow < subgrid.rows; fileRow += 1) {
        for (let fileCol = 0; fileCol < subgrid.cols; fileCol += 1) {
          const fileNode = fileRow * subgrid.cols + fileCol;
          const offset = subgrid.dataOffset + fileNode * RECORD_BYTES;
          const latShift = source.readFloatLE(offset);
          const latError = source.readFloatLE(offset + 8);
          // Primeiro pixel = sudeste; colunas do arquivo vão de leste para oeste.
          const col = subgrid.cols - 1 - fileCol;
          const node = fileRow * subgrid.cols + col;
          values[node] = latShift * factor;
          if (latError > 0) {
            const cm = Math.round(latError * factor * 100);
            if (cm > 255) {
              adapterFail(
                ADAPTER_REASONS.LAYOUT,
                `ntv2.parse: erro ${latError}″ → ${cm} cm não cabe em uint8 (subgrade ${subgridIndex}, nó ${node}).`
              );
            }
            sigma[node] = cm;
            hasSigma = true;
          }
        }
      }
      return {
        // Não trunca: nomes >7 bytes são rejeitados pelo writer GEO1, que é
        // onde o limite char[8] pertence. O chamador pode mapear em meta.gridId.
        gridId: meta?.gridId ?? subgrid.subName,
        quantity: meta?.quantity ?? model.quantity,
        dtype: 'FLOAT32',
        orientation: 'ROW0_SOUTH',
        width: subgrid.cols,
        height: subgrid.rows,
        lat0: subgrid.sLat / 3600,
        lon0: normalizeLon(subgrid.lonWest / 3600),
        latStep: subgrid.latInc / 3600,
        lonStep: subgrid.longInc / 3600,
        values,
        mask: null,
        sigma: hasSigma ? sigma : null,
      };
    });

    return {
      models: [{ ...model, grids: grids.map((grid) => grid.gridId) }],
      grids,
    };
  },
  meta: {
    model: FALLBACK_MODEL,
    quantity: 'N',
  },
  fixtures: [
    {
      file: 'ntv2-tiny.gsb',
      assertions: [
        { label: 'nó SW (1″→m)', lat: -2, lon: 0, expected: 30.87, tol: 0.01, quantity: 'N' },
        { label: 'nó NE (9″→m)', lat: 0, lon: 2, expected: 277.83, tol: 0.01, quantity: 'N' },
        { label: 'σ nó SW', lat: -2, lon: 0, expected: 0.31, tol: 0.01, quantity: 'SIGMA' },
        { label: 'fora da subgrade', lat: -5, lon: 0, expected: null, tol: 0, quantity: 'N' },
      ],
    },
    {
      // Mesmos nós de `ntv2-tiny.gsb`, mas o cabeçalho usa oeste positivo
      // (E_LONG=-7200, W_LONG=0): a grade física continua 0°..2°E.
      file: 'ntv2-west-tiny.gsb',
      assertions: [
        { label: 'oeste+ nó SW (1″→m)', lat: -2, lon: 0, expected: 30.87, tol: 0.01, quantity: 'N' },
        { label: 'oeste+ nó NE (9″→m)', lat: 0, lon: 2, expected: 277.83, tol: 0.01, quantity: 'N' },
        { label: 'oeste+ fora da subgrade', lat: 2, lon: 0, expected: null, tol: 0, quantity: 'N' },
      ],
    },
    {
      // GS_TYPE continua SECONDS, mas o band já está em metros: sem conversão.
      file: 'ntv2-metre-tiny.gsb',
      meta: { ntv2: { unit: 'metre' } },
      assertions: [
        { label: 'metre nó SW (1 m)', lat: -2, lon: 0, expected: 1, tol: 1e-6, quantity: 'N' },
        { label: 'metre nó NE (9 m)', lat: 0, lon: 2, expected: 9, tol: 1e-6, quantity: 'N' },
      ],
    },
  ],
  assertions: [],
};

adapter.assertions = adapter.fixtures.flatMap((fixture) => fixture.assertions);

export { adapter, parseAll };
export default adapter;
