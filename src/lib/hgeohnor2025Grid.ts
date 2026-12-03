/**
 * hgeoHNOR2025 — leitor da grade offline HG25 (realizações IMBI5 e SANT2).
 *
 * O binário HG25 guarda duas grades oficiais do IBGE em little-endian:
 *
 *   - IMBI5 (5′): ζ Float32 em metros + σ Uint8 em centímetros + bitmap de
 *     validade, realização **Imbituba** (DVB-I);
 *   - SANT2 (5′): mesma estrutura, realização **Santana** (DVB-S).
 *
 * A grade é uma malha regular com `row 0 = lat0` (sul), `col 0 = lon0` (oeste)
 * e índice `row * width + col`. A longitude é negativa a oeste — **não** há
 * normalização `% 360` aqui.
 *
 * `sample()` devolve ζ e σ interpolados; `coverage()` decide a realização
 * (SANTANA tem precedência dentro do polígono Santana; senão IMBI5). Fora da
 * máscara de validade ou do retângulo da grade, `sample()` devolve `null`:
 * ausência de cobertura nunca vira valor inventado. `H = h − ζ` é altitude
 * **normal**, compatível com REALT-2018, não ortométrica.
 *
 * A interpolação de ζ é uma spline bicúbica **global** (tensor product de
 * splines cúbicas 1D, condição not-a-knot) sobre todos os nós da grade. Os
 * coeficientes — segundas derivadas em longitude, em latitude e o termo
 * cruzado — são derivados no primeiro uso de cada grade. A máscara de validade
 * decide **cobertura**, não interpolação: pontos cobertos usam o estêncil
 * completo, como a API, mesmo quando nós vizinhos estão fora da máscara.
 * Índices fora da malha são replicados nas bordas (clamp).
 * σ é conservador: o máximo entre os quatro nós da célula.
 *
 * Este módulo é puro (sem I/O), exceto pelo carregador `loadHgeohnorGrid`.
 */
import { HGEOHNOR2025_GRID_INFO } from './hgeohnor2025GridInfo';
import { pointInRing, type HgeohnorPoint, type HgeohnorRing } from './hgeohnorPolygon';

/** Realização do hgeoHNOR à qual o ponto pertence, ou ausência de cobertura. */
export type HgeohnorCoverage = 'IMBITUBA' | 'SANTANA' | 'fora';

/** Motivo tipado de falha ao ler o binário HG25. */
export type GeoidGridErrorReason =
  'truncated' | 'magic' | 'version' | 'header' | 'descriptor' | 'layer' | 'polygon' | 'metadata' | 'fetch';

/** Erro de contrato do binário HG25; `reason` identifica a validação que falhou. */
export class GeoidGridError extends Error {
  readonly reason: GeoidGridErrorReason;

  constructor(reason: GeoidGridErrorReason, message: string) {
    super(message);
    this.name = 'GeoidGridError';
    this.reason = reason;
  }
}

/** Descritor imutável de uma grade do binário (campos já validados). */
export interface HgeohnorGridDescriptor {
  readonly id: string;
  readonly modelo: string;
  readonly width: number;
  readonly height: number;
  /** Latitude do nó (0, 0); é o mínimo da grade (sul). */
  readonly lat0: number;
  /** Longitude do nó (0, 0); é o mínimo da grade (oeste). */
  readonly lon0: number;
  /** Passo de latitude em graus, positivo (a linha cresce para o norte). */
  readonly latStep: number;
  /** Passo de longitude em graus, positivo (a coluna cresce para o leste). */
  readonly lonStep: number;
  readonly zetaOffset: number;
  readonly sigmaOffset: number;
  readonly maskOffset: number;
  /** Número de nós da grade (`width * height`). */
  readonly nodes: number;
}

/** Amostra interpolada de ζ (m) e σ (cm) em um ponto coberto. */
export interface HgeohnorGridSample {
  readonly zeta: number;
  readonly sigma: number;
  /** Campo `modelo` equivalente ao da API do IBGE. */
  readonly modelo: string;
}

/** Grade HG25 pronta para consulta. */
export interface HgeohnorGridModel {
  readonly gridCount: number;
  readonly grids: readonly HgeohnorGridDescriptor[];
  /** Vértices do polígono Santana (lon, lat), na ordem do binário. */
  readonly polygon: HgeohnorRing;
  /** ζ/σ no ponto, ou `null` quando o ponto não tem cobertura. */
  sample(lat: number, lon: number): HgeohnorGridSample | null;
  /** Realização que cobre o ponto; `'fora'` quando não há cobertura. */
  coverage(lat: number, lon: number): HgeohnorCoverage;
}

const MAGIC = 'HG25';
const FORMAT_VERSION = 1;
const HEADER_BYTES = 32;
const GRID_DESC_BYTES = 60;
const MAX_GRID_COUNT = 64;
/** Margem (em índices de malha) para aceitar ruído de ponto flutuante na borda. */
const INDEX_EPSILON = 1e-9;

const MODELO_BY_GRID_ID: Readonly<Record<string, string>> = {
  IMBI: 'hgeoHNOR2025_IMBITUBA',
  SANT: 'hgeoHNOR2025_SANTANA',
};

interface FractionalPosition {
  /** Índice contínuo de coluna, já preso ao retângulo da grade. */
  readonly fx: number;
  /** Índice contínuo de linha, já preso ao retângulo da grade. */
  readonly fy: number;
}

interface GridTarget {
  readonly coverage: Exclude<HgeohnorCoverage, 'fora'>;
  readonly grid: HgeohnorGridDescriptor;
  readonly position: FractionalPosition;
}

interface Cell {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly wx0: number;
  readonly wx1: number;
  readonly wy0: number;
  readonly wy1: number;
}

function fail(reason: GeoidGridErrorReason, message: string): never {
  throw new GeoidGridError(reason, message);
}

function assertRange(
  offset: number,
  length: number,
  what: string,
  reason: GeoidGridErrorReason,
  byteLength: number
): void {
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length < 0 ||
    offset > byteLength ||
    length > byteLength - offset
  ) {
    fail(reason, `${what}: faixa inválida (offset=${offset}, bytes=${length}, arquivo=${byteLength}).`);
  }
}

function modelNameForId(id: string): string {
  return MODELO_BY_GRID_ID[id] ?? `hgeoHNOR2025_${id}`;
}

function clampIndex(value: number, max: number): number {
  return Math.min(Math.max(value, 0), max);
}

/** Trata um índice "quase inteiro" como inteiro, para não trocar de célula por 1e-13. */
function snapIndex(value: number): number {
  const rounded = Math.round(value);
  return Math.abs(value - rounded) <= INDEX_EPSILON ? rounded : value;
}

/** Índice contínuo do ponto dentro da grade; `null` fora do retângulo de nós. */
function fractionalPosition(grid: HgeohnorGridDescriptor, lat: number, lon: number): FractionalPosition | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const rawFx = (lon - grid.lon0) / grid.lonStep;
  const rawFy = (lat - grid.lat0) / grid.latStep;
  if (!Number.isFinite(rawFx) || !Number.isFinite(rawFy)) return null;
  if (rawFx < -INDEX_EPSILON || rawFx > grid.width - 1 + INDEX_EPSILON) return null;
  if (rawFy < -INDEX_EPSILON || rawFy > grid.height - 1 + INDEX_EPSILON) return null;

  return {
    fx: snapIndex(clampIndex(rawFx, grid.width - 1)),
    fy: snapIndex(clampIndex(rawFy, grid.height - 1)),
  };
}

function isNodeValid(grid: HgeohnorGridDescriptor, view: DataView, index: number): boolean {
  const byte = view.getUint8(grid.maskOffset + (index >> 3));
  return (byte & (1 << (index & 7))) !== 0;
}

function nearestNodeIndex(grid: HgeohnorGridDescriptor, position: FractionalPosition): number {
  const col = Math.round(position.fx);
  const row = Math.round(position.fy);
  if (col < 0 || col >= grid.width || row < 0 || row >= grid.height) return -1;
  return row * grid.width + col;
}

/** Célula bilinear (floor/ceil) com pesos; em um nó exato os quatro cantos colapsam. */
function cellFor(grid: HgeohnorGridDescriptor, position: FractionalPosition): Cell {
  const ix = Math.floor(position.fx);
  const iy = Math.floor(position.fy);
  const tx = position.fx - ix;
  const ty = position.fy - iy;

  const x0 = clampIndex(ix, grid.width - 1);
  const y0 = clampIndex(iy, grid.height - 1);
  const x1 = clampIndex(Math.ceil(position.fx), grid.width - 1);
  const y1 = clampIndex(Math.ceil(position.fy), grid.height - 1);

  return {
    x0,
    x1,
    y0,
    y1,
    wx0: x0 === x1 ? 1 : 1 - tx,
    wx1: x0 === x1 ? 0 : tx,
    wy0: y0 === y1 ? 1 : 1 - ty,
    wy1: y0 === y1 ? 0 : ty,
  };
}

/** Coeficientes da spline bicúbica global de uma grade. */
interface GridSpline {
  /** Segunda derivada em longitude, por nó (`row * width + col`). */
  readonly mlon: Float32Array;
  /** Segunda derivada em latitude, por nó. */
  readonly mlat: Float32Array;
  /** Derivada cruzada (lon², lat²), por nó. */
  readonly mlatlon: Float32Array;
}

/**
 * Segundas derivadas de uma spline cúbica interpolante em malha uniforme,
 * com condição not-a-knot (a mesma de `RectBivariateSpline`/NR para
 * interpolação). `values` tem `count` amostras; o retorno tem o mesmo
 * comprimento, na mesma unidade de `values` por índice².
 */
function solveSecondDerivatives(values: Float64Array, count: number): Float64Array {
  const second = new Float64Array(count);
  if (count < 3) return second;
  const rhs = (index: number) => 6 * (values[index - 1] - 2 * values[index] + values[index + 1]);

  // not-a-knot: as terceiras derivadas são contínuas em x1 e x_{n-2}, o que
  // elimina as segundas derivadas das duas extremidades do sistema.
  second[1] = values[0] - 2 * values[1] + values[2];
  second[count - 2] = values[count - 3] - 2 * values[count - 2] + values[count - 1];

  const size = count - 4;
  if (size > 0) {
    const upper = new Float64Array(size);
    const transformed = new Float64Array(size);
    for (let k = 0; k < size; k += 1) {
      const index = k + 2;
      const denominator = k === 0 ? 4 : 4 - upper[k - 1];
      upper[k] = 1 / denominator;
      const previous = k === 0 ? second[1] : transformed[k - 1];
      const boundary = k === size - 1 ? second[count - 2] : 0;
      transformed[k] = (rhs(index) - previous - boundary) / denominator;
    }
    for (let k = size - 1; k >= 0; k -= 1) {
      const index = k + 2;
      second[index] = transformed[k] - (k === size - 1 ? 0 : upper[k] * second[index + 1]);
    }
  }

  // Recupera as extremidades a partir da própria condição not-a-knot.
  if (count >= 4) {
    second[0] = 2 * second[1] - second[2];
    second[count - 1] = 2 * second[count - 2] - second[count - 3];
  }
  return second;
}

/**
 * Deriva os coeficientes da spline global de uma grade.
 *
 * Ordem: ζ em Float32 → segundas derivadas em longitude (por linha) → em
 * latitude (por coluna) → derivada cruzada (segunda derivada em longitude das
 * linhas de `mlat`). A malha é regular, então o sistema é tridiagonal e o custo
 * é O(nós).
 */
function computeSpline(grid: HgeohnorGridDescriptor, view: DataView): GridSpline {
  const { width, height, nodes, zetaOffset } = grid;
  const mlon = new Float32Array(nodes);
  const mlat = new Float32Array(nodes);
  const mlatlon = new Float32Array(nodes);
  const column = new Float64Array(Math.max(width, height));

  if (width < 3 || height < 3) {
    // Malha degenerada (não ocorre nas grades oficiais): ζ constante.
    return { mlon, mlat, mlatlon };
  }

  for (let row = 0; row < height; row += 1) {
    const base = row * width;
    for (let col = 0; col < width; col += 1) {
      column[col] = view.getFloat32(zetaOffset + (base + col) * 4, true);
    }
    const second = solveSecondDerivatives(column, width);
    for (let col = 0; col < width; col += 1) mlon[base + col] = second[col];
  }

  for (let col = 0; col < width; col += 1) {
    for (let row = 0; row < height; row += 1) {
      column[row] = view.getFloat32(zetaOffset + (row * width + col) * 4, true);
    }
    const second = solveSecondDerivatives(column, height);
    for (let row = 0; row < height; row += 1) mlat[row * width + col] = second[row];
  }

  for (let row = 0; row < height; row += 1) {
    const base = row * width;
    for (let col = 0; col < width; col += 1) column[col] = mlat[base + col];
    const second = solveSecondDerivatives(column, width);
    for (let col = 0; col < width; col += 1) mlatlon[base + col] = second[col];
  }

  return { mlon, mlat, mlatlon };
}

/**
 * ζ no ponto pela spline bicúbica global. A posição já vem presa ao retângulo
 * da grade; o estêncil é sempre o completo (a máscara não participa daqui).
 */
function zetaAt(
  grid: HgeohnorGridDescriptor,
  spline: GridSpline,
  view: DataView,
  position: FractionalPosition
): number {
  const { width, height } = grid;
  const col = Math.min(Math.floor(position.fx), width - 2);
  const row = Math.min(Math.floor(position.fy), height - 2);
  const tx = position.fx - col;
  const ty = position.fy - row;

  if (col < 0 || row < 0) {
    // grades com menos de 2 nós no eixo: usa o único nó existente
    const index = clampIndex(row, height - 1) * width + clampIndex(col, width - 1);
    return view.getFloat32(grid.zetaOffset + index * 4, true);
  }

  const lx0 = 1 - tx;
  const qx0 = (lx0 * lx0 * lx0 - lx0) / 6;
  const qx1 = (tx * tx * tx - tx) / 6;
  const ly0 = 1 - ty;
  const qy0 = (ly0 * ly0 * ly0 - ly0) / 6;
  const qy1 = (ty * ty * ty - ty) / 6;

  const index00 = row * width + col;
  const index01 = index00 + 1;
  const index10 = index00 + width;
  const index11 = index10 + 1;

  const zetaOffset = grid.zetaOffset;
  const v00 = view.getFloat32(zetaOffset + index00 * 4, true);
  const v01 = view.getFloat32(zetaOffset + index01 * 4, true);
  const v10 = view.getFloat32(zetaOffset + index10 * 4, true);
  const v11 = view.getFloat32(zetaOffset + index11 * 4, true);

  const m00 = spline.mlon[index00];
  const m01 = spline.mlon[index01];
  const m10 = spline.mlon[index10];
  const m11 = spline.mlon[index11];

  const n00 = spline.mlat[index00];
  const n01 = spline.mlat[index01];
  const n10 = spline.mlat[index10];
  const n11 = spline.mlat[index11];

  const c00 = spline.mlatlon[index00];
  const c01 = spline.mlatlon[index01];
  const c10 = spline.mlatlon[index10];
  const c11 = spline.mlatlon[index11];

  return (
    v00 * lx0 * ly0 +
    v01 * tx * ly0 +
    v10 * lx0 * ty +
    v11 * tx * ty +
    m00 * qx0 * ly0 +
    m01 * qx1 * ly0 +
    m10 * qx0 * ty +
    m11 * qx1 * ty +
    n00 * lx0 * qy0 +
    n01 * tx * qy0 +
    n10 * lx0 * qy1 +
    n11 * tx * qy1 +
    c00 * qx0 * qy0 +
    c01 * qx1 * qy0 +
    c10 * qx0 * qy1 +
    c11 * qx1 * qy1
  );
}

/** σ conservador: máximo dos quatro nós da célula (ou dos nós válidos do estêncil). */
function sigmaAt(grid: HgeohnorGridDescriptor, view: DataView, position: FractionalPosition): number | null {
  const cell = cellFor(grid, position);
  const corners: ReadonlyArray<readonly [number, number]> = [
    [cell.x0, cell.y0],
    [cell.x1, cell.y0],
    [cell.x0, cell.y1],
    [cell.x1, cell.y1],
  ];

  let maximum = -1;
  for (const [col, row] of corners) {
    const index = row * grid.width + col;
    if (!isNodeValid(grid, view, index)) continue;
    const sigma = view.getUint8(grid.sigmaOffset + index);
    if (sigma > maximum) maximum = sigma;
  }
  if (maximum >= 0) return maximum;

  // Fallback: nenhum canto válido (não ocorre quando há cobertura, pois o nó
  // mais próximo é sempre um dos cantos); considera o estêncil inteiro.
  const ix = Math.floor(position.fx);
  const iy = Math.floor(position.fy);
  for (let row = -1; row <= 2; row += 1) {
    for (let col = -1; col <= 2; col += 1) {
      const x = clampIndex(ix + col, grid.width - 1);
      const y = clampIndex(iy + row, grid.height - 1);
      const index = y * grid.width + x;
      if (!isNodeValid(grid, view, index)) continue;
      const sigma = view.getUint8(grid.sigmaOffset + index);
      if (sigma > maximum) maximum = sigma;
    }
  }
  return maximum >= 0 ? maximum : null;
}

/**
 * Lê e valida o binário HG25.
 *
 * Rejeita magic/versão errados, deslocamentos fora do arquivo, descritores
 * inconsistentes, camadas que não cabem no buffer e polígono truncado. O
 * parser não "conserta" um binário fora do contrato: lança `GeoidGridError`
 * com o motivo.
 */
export function parseHgeohnorGrid(buffer: ArrayBuffer): HgeohnorGridModel {
  if (buffer.byteLength < HEADER_BYTES) {
    fail('truncated', `Binário HG25 truncado: ${buffer.byteLength} B, mínimo de ${HEADER_BYTES} B no cabeçalho.`);
  }

  const view = new DataView(buffer);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== MAGIC) fail('magic', `Magic HG25 inválido: "${magic}".`);

  const formatVersion = view.getUint16(4, true);
  if (formatVersion !== FORMAT_VERSION) {
    fail('version', `Versão de formato HG25 não suportada: ${formatVersion} (esperada ${FORMAT_VERSION}).`);
  }

  const gridCount = view.getUint16(6, true);
  if (gridCount < 1 || gridCount > MAX_GRID_COUNT) {
    fail('header', `gridCount inválido: ${gridCount} (esperado entre 1 e ${MAX_GRID_COUNT}).`);
  }

  const descOffset = view.getUint32(8, true);
  if (descOffset !== HEADER_BYTES) {
    fail('header', `descOffset inesperado: ${descOffset} (esperado ${HEADER_BYTES}).`);
  }

  const polygonOffset = view.getUint32(12, true);
  const polygonBytes = view.getUint32(16, true);
  const metaOffset = view.getUint32(20, true);
  const metaBytes = view.getUint32(24, true);
  const descEnd = HEADER_BYTES + gridCount * GRID_DESC_BYTES;

  if (descEnd > buffer.byteLength) {
    fail('descriptor', `Tabela de descritores (${gridCount} × ${GRID_DESC_BYTES} B) não cabe no arquivo.`);
  }
  if (polygonOffset < descEnd) {
    fail('polygon', `polygonOffset=${polygonOffset} aponta para dentro do cabeçalho/descritores.`);
  }
  if (polygonBytes < 4) {
    fail('polygon', `polygonBytes=${polygonBytes} é menor que o mínimo de 4 B (contagem de vértices).`);
  }
  assertRange(polygonOffset, polygonBytes, 'Polígono', 'polygon', buffer.byteLength);
  if (metaOffset < descEnd) {
    fail('metadata', `metaOffset=${metaOffset} aponta para dentro do cabeçalho/descritores.`);
  }
  assertRange(metaOffset, metaBytes, 'Metadados', 'metadata', buffer.byteLength);

  const grids: HgeohnorGridDescriptor[] = [];
  for (let index = 0; index < gridCount; index += 1) {
    const base = descOffset + index * GRID_DESC_BYTES;
    const id = String.fromCharCode(
      view.getUint8(base),
      view.getUint8(base + 1),
      view.getUint8(base + 2),
      view.getUint8(base + 3)
    );
    if (id.includes('\0') || id.trim().length !== 4) {
      fail('descriptor', `Grade ${index}: id inválido "${id}".`);
    }

    const width = view.getUint32(base + 4, true);
    const height = view.getUint32(base + 8, true);
    const lat0 = view.getFloat64(base + 12, true);
    const lon0 = view.getFloat64(base + 20, true);
    const latStep = view.getFloat64(base + 28, true);
    const lonStep = view.getFloat64(base + 36, true);
    const zetaOffset = view.getUint32(base + 44, true);
    const sigmaOffset = view.getUint32(base + 48, true);
    const maskOffset = view.getUint32(base + 52, true);

    if (width === 0 || height === 0) {
      fail('descriptor', `Grade ${id}: dimensões inválidas ${width} × ${height}.`);
    }
    const nodes = width * height;
    if (!Number.isSafeInteger(nodes) || nodes > Math.floor(buffer.byteLength / 4)) {
      fail('descriptor', `Grade ${id}: ${width} × ${height} não cabe em ${buffer.byteLength} B.`);
    }
    if (!Number.isFinite(lat0) || !Number.isFinite(lon0) || !Number.isFinite(latStep) || !Number.isFinite(lonStep)) {
      fail('descriptor', `Grade ${id}: geometria não finita (lat0=${lat0}, lon0=${lon0}).`);
    }
    if (!(latStep > 0) || !(lonStep > 0)) {
      fail('descriptor', `Grade ${id}: passos devem ser positivos (latStep=${latStep}, lonStep=${lonStep}).`);
    }
    if (zetaOffset < descEnd || sigmaOffset < descEnd || maskOffset < descEnd) {
      fail('layer', `Grade ${id}: camada começa dentro do cabeçalho/descritores.`);
    }

    assertRange(zetaOffset, nodes * 4, `Grade ${id} ζ`, 'layer', buffer.byteLength);
    assertRange(sigmaOffset, nodes, `Grade ${id} σ`, 'layer', buffer.byteLength);
    assertRange(maskOffset, Math.ceil(nodes / 8), `Grade ${id} máscara`, 'layer', buffer.byteLength);

    grids.push({
      id,
      modelo: modelNameForId(id),
      width,
      height,
      lat0,
      lon0,
      latStep,
      lonStep,
      zetaOffset,
      sigmaOffset,
      maskOffset,
      nodes,
    });
  }

  const polygonCount = view.getUint32(polygonOffset, true);
  const expectedPolygonBytes = 4 + polygonCount * 16;
  if (!Number.isSafeInteger(expectedPolygonBytes) || expectedPolygonBytes !== polygonBytes) {
    fail(
      'polygon',
      `Polígono inconsistente: ${polygonCount} vértices exigem ${expectedPolygonBytes} B, campo diz ${polygonBytes} B.`
    );
  }

  const polygon: HgeohnorPoint[] = [];
  for (let index = 0; index < polygonCount; index += 1) {
    const vertexOffset = polygonOffset + 4 + index * 16;
    const lon = view.getFloat64(vertexOffset, true);
    const lat = view.getFloat64(vertexOffset + 8, true);
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      fail('polygon', `Polígono: vértice ${index} não finito (lon=${lon}, lat=${lat}).`);
    }
    polygon.push({ lon, lat });
  }

  const imbiGrid = grids.find((grid) => grid.id === 'IMBI') ?? null;
  const santGrid = grids.find((grid) => grid.id === 'SANT') ?? null;

  // Coeficientes da spline são caros de montar (O(nós)) e não mudam: calcula
  // no primeiro `sample()` de cada grade e reaproveita.
  const splineCache = new Map<string, GridSpline>();
  function splineFor(grid: HgeohnorGridDescriptor): GridSpline {
    let spline = splineCache.get(grid.id);
    if (!spline) {
      spline = computeSpline(grid, view);
      splineCache.set(grid.id, spline);
    }
    return spline;
  }

  function targetAt(lat: number, lon: number): GridTarget | null {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

    // SANT2 tem precedência dentro do polígono Santana e com o nó mais
    // próximo válido. Sem os dois, a consulta cai para a IMBI5 (como a API).
    if (santGrid && polygon.length >= 3) {
      const position = fractionalPosition(santGrid, lat, lon);
      if (position && pointInRing(lon, lat, polygon)) {
        const nearest = nearestNodeIndex(santGrid, position);
        if (nearest >= 0 && isNodeValid(santGrid, view, nearest)) {
          return { coverage: 'SANTANA', grid: santGrid, position };
        }
      }
    }

    if (imbiGrid) {
      const position = fractionalPosition(imbiGrid, lat, lon);
      if (position) {
        const nearest = nearestNodeIndex(imbiGrid, position);
        if (nearest >= 0 && isNodeValid(imbiGrid, view, nearest)) {
          return { coverage: 'IMBITUBA', grid: imbiGrid, position };
        }
      }
    }

    return null;
  }

  return {
    gridCount,
    grids,
    polygon,
    coverage(lat: number, lon: number): HgeohnorCoverage {
      return targetAt(lat, lon)?.coverage ?? 'fora';
    },
    sample(lat: number, lon: number): HgeohnorGridSample | null {
      const target = targetAt(lat, lon);
      if (!target) return null;

      const zeta = zetaAt(target.grid, splineFor(target.grid), view, target.position);
      const sigma = sigmaAt(target.grid, view, target.position);
      if (sigma === null) return null;

      return { zeta, sigma, modelo: target.grid.modelo };
    },
  };
}

/** Assinatura mínima de `fetch` aceita pelo carregador (facilita teste/inyeção). */
export type HgeohnorFetch = (input: RequestInfo | URL) => Promise<Response>;

let gridPromise: Promise<HgeohnorGridModel> | null = null;

function gridUrl(): string {
  const base = import.meta.env.BASE_URL || '/';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}${HGEOHNOR2025_GRID_INFO.url}`;
}

/**
 * Baixa (uma única vez por módulo) e parseia a grade HG25 oficial.
 *
 * A URL é relativa à base do app (`import.meta.env.BASE_URL`), então funciona
 * tanto na raiz quanto em subcaminho de GitHub Pages. Falhas de rede/HTTP não
 * ficam em cache: a próxima chamada tenta de novo.
 */
export function loadHgeohnorGrid(fetchImpl: HgeohnorFetch = fetch): Promise<HgeohnorGridModel> {
  if (!gridPromise) {
    gridPromise = (async () => {
      const response = await fetchImpl(gridUrl());
      if (!response.ok) {
        throw new GeoidGridError('fetch', `Falha ao baixar a grade HG25: HTTP ${response.status}.`);
      }
      return parseHgeohnorGrid(await response.arrayBuffer());
    })().catch((error: unknown) => {
      gridPromise = null;
      throw error;
    });
  }
  return gridPromise;
}
