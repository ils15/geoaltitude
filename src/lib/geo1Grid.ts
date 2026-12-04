/**
 * GEO1 — leitor do formato geoidal multimodelo (sucessor do HG25).
 *
 * O HG25 guarda as duas grades oficiais do IBGE (IMBI/SANT) com um único
 * layout fixo e sem metadados de modelo. O GEO1 generaliza a ideia para vários
 * modelos e países no **mesmo arquivo**: um cabeçalho de 48 B, uma tabela de
 * modelos (128 B cada), uma tabela de grades (96 B cada), uma string table
 * UTF-8 e um payload com os valores, a máscara e σ opcional.
 *
 * Regras que este leitor faz valer (nunca "conserta" um binário fora do
 * contrato, sempre lança `Geo1Error` com `reason`):
 *
 *   - magic `GEO1`, `formatVersion` 1, `headerBytes` 48;
 *   - `modelCount > 0`, `gridCount > 0` e cada tabela dentro do buffer;
 *   - string table legível (UTF-8 estrito) e índices válidos;
 *   - `dtype` (0=float32, 1=int16 cm), `orientation` (0/1) e `quantity`
 *     (0=ZETA, 1=N, 2=SEP) conhecidos;
 *   - `dataBytes` exatamente `w*h*4` (float32) ou `w*h*2` (int16 cm);
 *   - máscara `ceil(w*h/8)` bytes quando presente.
 *
 * Orientação: o leitor normaliza tudo para o referencial canônico do HG25 —
 * `row 0 = sul` e longitude em `[-180, 180)`. `orientation 1` (`row0 norte`,
 * lon 0..360 — o caso do `GE1A` do EGM2008) tem as linhas invertidas no acesso
 * e a longitude da consulta enrolada para o intervalo da grade.
 *
 * Compatibilidade: um buffer `HG25` é aceito por `parseGeo1Grid` e convertido
 * para o modelo `ibge-hgeohnor2025`. A amostragem dele é **delegada** ao leitor
 * HG25 já validado, o que garante igualdade bit a bit (a rede de segurança da
 * migração BR → GEO1).
 *
 * Este módulo é puro: não faz I/O e não fala com a rede.
 */
import { parseHgeohnorGrid } from './hgeohnor2025Grid';
import { HGEOHNOR2025_GRID_INFO } from './hgeohnor2025GridInfo';
import { pointInRing } from './hgeohnorPolygon';
import { computeUniformGridSpline, evaluateUniformGridSpline, type UniformGridSpline } from './geoidSpline';

/** Grandeza entregue pela grade (campo `quantity`). */
export type Geo1Quantity = 'ZETA' | 'N' | 'SEP';

/** Altura resultante de `H = h − grandeza` (campo `heightType`). */
export type Geo1HeightType = 'NORMAL' | 'ORTHO' | 'LOCAL_DATUM';

/** Kernel de interpolação (campo `kernel`). */
export type Geo1Kernel = 'SPLINE_GLOBAL' | 'BICUBIC_LOCAL' | 'BILINEAR';

/** Tipo de armazenamento do payload (campo `dtype`). */
export type Geo1Dtype = 'FLOAT32' | 'INT16';

/** Orientação da malha (campo `orientation`). */
export type Geo1Orientation = 'ROW0_SOUTH' | 'ROW0_NORTH';

/** Tipo de máscara de cobertura (campo `maskKind`). */
export type Geo1MaskKind = 'NONE' | 'BITMAP';

/** Licença declarada pelo modelo (campo `licenseId`). */
export type Geo1LicenseId = 'PUBLIC_DOMAIN' | 'CC0' | 'CC_BY_4_0' | 'OGL_CANADA' | 'LICENCE_OUVERTE' | 'CUSTOM';

/** Motivo tipado de falha ao ler um binário GEO1. */
export type Geo1ErrorReason =
  | 'truncated'
  | 'magic'
  | 'version'
  | 'header'
  | 'offset'
  | 'descriptor'
  | 'string'
  | 'model'
  | 'grid'
  | 'quantity'
  | 'dtype'
  | 'orientation'
  | 'mask'
  | 'sigma'
  | 'payload';

/** Erro de contrato do binário GEO1; `reason` identifica a validação que falhou. */
export class Geo1Error extends Error {
  readonly reason: Geo1ErrorReason;

  constructor(reason: Geo1ErrorReason, message: string) {
    super(message);
    this.name = 'Geo1Error';
    this.reason = reason;
  }
}

/** Vértice geográfico do polígono de cobertura (lon negativo a oeste). */
export interface Geo1Point {
  readonly lon: number;
  readonly lat: number;
}

/** Polígono de cobertura declarado na string table (`poligono-<nome>=…`). */
export interface Geo1Polygon {
  /** Nome em minúsculas; associa-se à grade cujo `id` é prefixo do nome. */
  readonly name: string;
  readonly ring: readonly Geo1Point[];
}

/** Descritor imutável de uma grade GEO1 (geometria já normalizada). */
export interface Geo1GridDescriptor {
  readonly id: string;
  readonly modelId: string;
  readonly modelIndex: number;
  readonly quantity: Geo1Quantity;
  readonly dtype: Geo1Dtype;
  /** Orientação original no arquivo; a geometria exposta é sempre `ROW0_SOUTH`. */
  readonly orientation: Geo1Orientation;
  readonly maskKind: Geo1MaskKind;
  readonly width: number;
  readonly height: number;
  /** Latitude do nó (0,0) **canônico** — é o mínimo da grade (sul). */
  readonly lat0: number;
  /** Longitude do nó (0,0) **canônico**, em `[-180, 180)`. */
  readonly lon0: number;
  /** Passo de latitude em graus, positivo (a linha cresce para o norte). */
  readonly latStep: number;
  /** Passo de longitude em graus, positivo (a coluna cresce para o leste). */
  readonly lonStep: number;
  readonly dataOffset: number;
  readonly dataBytes: number;
  readonly maskOffset: number;
  readonly sigmaOffset: number;
  readonly scale: number;
  readonly offset: number;
  /** Número de nós (`width * height`). */
  readonly nodes: number;
  /**
   * Polígono de cobertura da grade, ou `null` quando a string table não
   * declara `poligono-<nome>` para ela. Quando presente, a cobertura exige
   * `pointInRing` além do retângulo e da máscara.
   */
  readonly polygon: readonly Geo1Point[] | null;
}

/** Modelo geoidal completo, com a atribuição já resolvida da string table. */
export interface Geo1ModelDescriptor {
  readonly id: string;
  readonly title: string;
  readonly provider: string;
  readonly licenseId: Geo1LicenseId;
  readonly licenseText: string | null;
  readonly licenseUrl: string | null;
  readonly version: string | null;
  readonly datum: string | null;
  readonly region: string | null;
  readonly heightType: Geo1HeightType;
  readonly quantity: Geo1Quantity;
  readonly kernel: Geo1Kernel;
  readonly grids: readonly Geo1GridDescriptor[];
  /** Data do modelo no formato YYYYMMDD. */
  readonly modelDate: number;
  /** Data de obtenção no formato YYYYMMDD. */
  readonly retrievedAt: number;
  readonly bytes: number;
}

/** Amostra interpolada em um ponto coberto. */
export interface Geo1Sample {
  /** Valor na unidade da grandeza (m para ζ/N/SEP; já com `scale`/`offset`). */
  readonly value: number;
  /** σ em centímetros, quando a grade o traz. */
  readonly sigma?: number;
  readonly quantity: Geo1Quantity;
  readonly heightType: Geo1HeightType;
  readonly modelId: string;
  readonly gridId: string;
  /**
   * Rótulo do modelo/realização. Para grades GEO1 genéricas é o `id` do
   * modelo; na conversão HG25 é o campo `modelo` do IBGE.
   */
  readonly modelo: string;
}

/** Atribuição exigida pela licença do modelo. */
export interface Geo1Attribution {
  readonly modelId: string;
  readonly provider: string;
  readonly licenseId: Geo1LicenseId;
  readonly licenseText: string | null;
  readonly licenseUrl: string | null;
  readonly version: string | null;
  /** Data do modelo no formato YYYYMMDD. */
  readonly modelDate: number;
}

/** Arquivo GEO1 pronto para consulta. */
export interface Geo1GridModel {
  readonly formatVersion: number;
  readonly flags: number;
  readonly modelCount: number;
  readonly gridCount: number;
  readonly models: readonly Geo1ModelDescriptor[];
  readonly grids: readonly Geo1GridDescriptor[];
  /** String table UTF-8 na ordem do arquivo. */
  readonly strings: readonly string[];
  /** Polígonos de cobertura declarados na string table. */
  readonly polygons: readonly Geo1Polygon[];
  /** Primeiro polígono associado ao modelo, ou `null`. */
  polygon(modelId: string): Geo1Polygon | null;
  /** Valor no ponto, ou `null` quando o ponto não tem cobertura. */
  sample(modelId: string, lat: number, lon: number): Geo1Sample | null;
  /** `true` se `sample` devolveria valor para o modelo/ponto. */
  coverage(modelId: string, lat: number, lon: number): boolean;
  /** Atribuição do modelo, ou `null` se o `modelId` não existir. */
  attribution(modelId: string): Geo1Attribution | null;
}

const HEADER_BYTES = 48;
const MODEL_DESC_BYTES = 128;
const GRID_DESC_BYTES = 96;
const FORMAT_VERSION = 1;
const MAGIC = 'GEO1';
const HG25_MAGIC = 'HG25';
const HG25_MODEL_ID = 'ibge-hgeohnor2025';
const MAX_DESCRIPTOR_COUNT = 4096;
/** Sentinel de índice na string table para campo opcional ausente. */
const STRING_ABSENT = 0xffff;
/** Margem (em índices de malha) para aceitar ruído de ponto flutuante na borda. */
const INDEX_EPSILON = 1e-9;

const LICENSE_IDS: readonly Geo1LicenseId[] = [
  'PUBLIC_DOMAIN',
  'CC0',
  'CC_BY_4_0',
  'OGL_CANADA',
  'LICENCE_OUVERTE',
  'CUSTOM',
];
const HEIGHT_TYPES: readonly Geo1HeightType[] = ['NORMAL', 'ORTHO', 'LOCAL_DATUM'];
const QUANTITIES: readonly Geo1Quantity[] = ['ZETA', 'N', 'SEP'];
const KERNELS: readonly Geo1Kernel[] = ['SPLINE_GLOBAL', 'BICUBIC_LOCAL', 'BILINEAR'];
const DTYPES: readonly Geo1Dtype[] = ['FLOAT32', 'INT16'];
const ORIENTATIONS: readonly Geo1Orientation[] = ['ROW0_SOUTH', 'ROW0_NORTH'];
const MASK_KINDS: readonly Geo1MaskKind[] = ['NONE', 'BITMAP'];
const DTYPE_BYTES: Readonly<Record<Geo1Dtype, number>> = { FLOAT32: 4, INT16: 2 };

/** Interpreta um código de enum ou falha com o motivo indicado. */
function enumAt<T extends string>(table: readonly T[], code: number, reason: Geo1ErrorReason, what: string): T {
  const value = table[code];
  if (value === undefined) fail(reason, `${what}: código ${code} desconhecido.`);
  return value;
}

function fail(reason: Geo1ErrorReason, message: string): never {
  throw new Geo1Error(reason, message);
}

function assertRange(offset: number, length: number, what: string, reason: Geo1ErrorReason, byteLength: number): void {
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

function ascii(view: DataView, offset: number, length: number): string {
  let text = '';
  for (let index = 0; index < length; index += 1) {
    const byte = view.getUint8(offset + index);
    if (byte === 0) break;
    text += String.fromCharCode(byte);
  }
  return text;
}

/** Lê um `char[n]` como string, recusando bytes de controle ou não imprimíveis. */
function readFixedString(
  view: DataView,
  offset: number,
  length: number,
  what: string,
  reason: Geo1ErrorReason
): string {
  const text = ascii(view, offset, length);
  if (text.length === 0) fail(reason, `${what}: identificador vazio.`);
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || code > 0x7e) fail(reason, `${what}: byte não imprimível em "${text}".`);
  }
  return text;
}

function clampIndex(value: number, max: number): number {
  return Math.min(Math.max(value, 0), max);
}

function snapIndex(value: number): number {
  const rounded = Math.round(value);
  return Math.abs(value - rounded) <= INDEX_EPSILON ? rounded : value;
}

/** Enrola `lon` para o intervalo `[base, base + 360)`. */
function wrapLongitude(lon: number, base: number): number {
  const wrapped = base + ((((lon - base) % 360) + 360) % 360);
  return wrapped === base + 360 ? base : wrapped;
}

/** Normaliza uma longitude para `[-180, 180)`. */
function normalizeLongitude(lon: number): number {
  return (((lon % 360) + 540) % 360) - 180;
}

interface FractionalPosition {
  /** Índice contínuo de coluna, já preso ao retângulo da grade. */
  readonly fx: number;
  /** Índice contínuo de linha canônico (row 0 = sul), já preso. */
  readonly fy: number;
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

interface GridRuntime {
  readonly descriptor: Geo1GridDescriptor;
  /** Índice de linha no armazenamento original para uma linha canônica. */
  readonly sourceRow: (canonicalRow: number) => number;
  /** Valor bruto (unidade de armazenamento) em (coluna, linha canônica). */
  readonly rawAt: (col: number, canonicalRow: number) => number;
  /** σ bruto (cm) em (coluna, linha canônica). */
  readonly sigmaAt: (col: number, canonicalRow: number) => number;
  /** Validade do nó pela máscara. */
  readonly isValid: (col: number, canonicalRow: number) => boolean;
  /** Valor bruto por índice linear canônico (`row * width + col`). */
  readonly rawByFlatIndex: (flatIndex: number) => number;
  /** Coeficientes da spline global, calculados uma única vez. */
  spline(): UniformGridSpline;
}

interface ModelRuntime {
  readonly descriptor: Geo1ModelDescriptor;
  readonly grids: readonly GridRuntime[];
}

/** Cria os acessores de uma grade normalizando a orientação para row0-sul. */
function createGridRuntime(descriptor: Geo1GridDescriptor, view: DataView): GridRuntime {
  const { width, height, dtype, maskKind, orientation } = descriptor;
  const northUp = orientation === 'ROW0_NORTH';
  const dtypeBytes = DTYPE_BYTES[dtype];

  function sourceRow(canonicalRow: number): number {
    return northUp ? height - 1 - canonicalRow : canonicalRow;
  }

  function nodeIndex(col: number, canonicalRow: number): number {
    return sourceRow(canonicalRow) * width + col;
  }

  function rawAt(col: number, canonicalRow: number): number {
    const offset = descriptor.dataOffset + nodeIndex(col, canonicalRow) * dtypeBytes;
    return dtype === 'FLOAT32' ? view.getFloat32(offset, true) : view.getInt16(offset, true);
  }

  function rawByFlatIndex(flatIndex: number): number {
    const canonicalRow = Math.floor(flatIndex / width);
    const col = flatIndex - canonicalRow * width;
    return rawAt(col, canonicalRow);
  }

  function sigmaAt(col: number, canonicalRow: number): number {
    return view.getUint8(descriptor.sigmaOffset + nodeIndex(col, canonicalRow));
  }

  let splineCache: UniformGridSpline | null = null;
  return {
    descriptor,
    sourceRow,
    rawAt,
    sigmaAt,
    rawByFlatIndex,
    isValid(col: number, canonicalRow: number): boolean {
      if (maskKind === 'NONE') return true;
      const index = nodeIndex(col, canonicalRow);
      const byte = view.getUint8(descriptor.maskOffset + (index >> 3));
      return (byte & (1 << (index & 7))) !== 0;
    },
    spline(): UniformGridSpline {
      if (!splineCache) {
        splineCache = computeUniformGridSpline(width, height, rawByFlatIndex);
      }
      return splineCache;
    },
  };
}

/** Índice contínuo do ponto no referencial canônico; `null` fora do retângulo. */
function fractionalPosition(grid: Geo1GridDescriptor, lat: number, lon: number): FractionalPosition | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const maxLat = grid.lat0 + (grid.height - 1) * grid.latStep;
  if (lat < grid.lat0 - INDEX_EPSILON || lat > maxLat + INDEX_EPSILON) return null;

  // Orientation 1 guarda lon em 0..360; enrole a consulta para [lon0, lon0+360).
  // Uma grade orientation 0 que cruza o antimeridiano (borda leste > 180, caso
  // do NZGeoid2016 em 160..190) também precisa do mesmo enrolamento: sem ele,
  // 179,9°W cairia fora do retângulo. Para grades que não cruzam (Brasil), o
  // caminho continua exatamente o antigo e preserva o último bit da spline.
  const crossesAntimeridian = grid.lon0 + (grid.width - 1) * grid.lonStep > 180;
  const lonValue = grid.orientation === 'ROW0_NORTH' || crossesAntimeridian ? wrapLongitude(lon, grid.lon0) : lon;
  const rawFx = (lonValue - grid.lon0) / grid.lonStep;
  const rawFy = (lat - grid.lat0) / grid.latStep;
  if (!Number.isFinite(rawFx) || !Number.isFinite(rawFy)) return null;
  if (rawFx < -INDEX_EPSILON || rawFx > grid.width - 1 + INDEX_EPSILON) return null;

  return {
    fx: snapIndex(clampIndex(rawFx, grid.width - 1)),
    fy: snapIndex(clampIndex(rawFy, grid.height - 1)),
  };
}

/** Célula bilinear (floor/ceil) com pesos; em um nó exato os quatro cantos colapsam. */
function cellFor(grid: Geo1GridDescriptor, position: FractionalPosition): Cell {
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

function bilinear(runtime: GridRuntime, position: FractionalPosition): number {
  const cell = cellFor(runtime.descriptor, position);
  return (
    runtime.rawAt(cell.x0, cell.y0) * cell.wx0 * cell.wy0 +
    runtime.rawAt(cell.x1, cell.y0) * cell.wx1 * cell.wy0 +
    runtime.rawAt(cell.x0, cell.y1) * cell.wx0 * cell.wy1 +
    runtime.rawAt(cell.x1, cell.y1) * cell.wx1 * cell.wy1
  );
}

/** Catmull-Rom em uma dimensão (t ∈ [0, 1]). */
function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/** Bicúbica local Catmull-Rom 4×4 com índices clampados nas bordas. */
function bicubicLocal(runtime: GridRuntime, position: FractionalPosition): number {
  const { width, height } = runtime.descriptor;
  const ix = Math.floor(position.fx);
  const iy = Math.floor(position.fy);
  const tx = position.fx - ix;
  const ty = position.fy - iy;

  const xs = [-1, 0, 1, 2].map((delta) => clampIndex(ix + delta, width - 1));
  const ys = [-1, 0, 1, 2].map((delta) => clampIndex(iy + delta, height - 1));

  const rows = ys.map((row) =>
    catmullRom(
      runtime.rawAt(xs[0], row),
      runtime.rawAt(xs[1], row),
      runtime.rawAt(xs[2], row),
      runtime.rawAt(xs[3], row),
      tx
    )
  );
  return catmullRom(rows[0], rows[1], rows[2], rows[3], ty);
}

function interpolateRaw(runtime: GridRuntime, kernel: Geo1Kernel, position: FractionalPosition): number {
  if (kernel === 'BILINEAR') return bilinear(runtime, position);
  if (kernel === 'BICUBIC_LOCAL') return bicubicLocal(runtime, position);
  return evaluateUniformGridSpline(
    runtime.spline(),
    runtime.descriptor.width,
    runtime.descriptor.height,
    runtime.rawByFlatIndex,
    position.fx,
    position.fy
  );
}

/** σ conservador: máximo dos quatro nós da célula que estão válidos. */
function sigmaFor(runtime: GridRuntime, position: FractionalPosition): number | undefined {
  const grid = runtime.descriptor;
  if (grid.sigmaOffset === 0) return undefined;

  const cell = cellFor(grid, position);
  const corners: ReadonlyArray<readonly [number, number]> = [
    [cell.x0, cell.y0],
    [cell.x1, cell.y0],
    [cell.x0, cell.y1],
    [cell.x1, cell.y1],
  ];

  let maximum = -1;
  for (const [col, row] of corners) {
    if (!runtime.isValid(col, row)) continue;
    const sigma = runtime.sigmaAt(col, row);
    if (sigma > maximum) maximum = sigma;
  }
  return maximum >= 0 ? maximum : undefined;
}

/** Nó válido mais próximo (a máscara decide cobertura, não interpolação). */
function nearestNodeValid(runtime: GridRuntime, position: FractionalPosition): boolean {
  const col = Math.round(position.fx);
  const row = Math.round(position.fy);
  const { width, height } = runtime.descriptor;
  if (col < 0 || col >= width || row < 0 || row >= height) return false;
  return runtime.isValid(col, row);
}

interface Target {
  readonly runtime: GridRuntime;
  readonly position: FractionalPosition;
}

interface RawModel {
  readonly id: string;
  readonly title: string;
  readonly provider: string;
  readonly licenseId: Geo1LicenseId;
  readonly licenseText: string | null;
  readonly licenseUrl: string | null;
  readonly version: string | null;
  readonly datum: string | null;
  readonly region: string | null;
  readonly heightType: Geo1HeightType;
  readonly quantity: Geo1Quantity;
  readonly kernel: Geo1Kernel;
  readonly gridFirst: number;
  readonly gridCount: number;
  readonly modelDate: number;
  readonly retrievedAt: number;
  readonly bytes: number;
}

/** Lê a string table UTF-8 e devolve os textos indexáveis. */
function parseStringTable(
  view: DataView,
  stringsOffset: number,
  stringsBytes: number,
  byteLength: number
): readonly string[] {
  assertRange(stringsOffset, stringsBytes, 'String table', 'offset', byteLength);
  if (stringsBytes < 4) fail('string', `String table tem apenas ${stringsBytes} B (mínimo 4 B).`);

  const count = view.getUint32(stringsOffset, true);
  const headerBytes = 4 + count * 8;
  if (!Number.isSafeInteger(headerBytes) || headerBytes > stringsBytes) {
    fail('string', `String table: ${count} entradas não cabem em ${stringsBytes} B.`);
  }

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const strings: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const entryBase = stringsOffset + 4 + index * 8;
    const offset = view.getUint32(entryBase, true);
    const length = view.getUint32(entryBase + 4, true);
    if (offset < headerBytes || offset > stringsBytes || length > stringsBytes - offset) {
      fail('string', `String ${index}: offset/len inválidos (offset=${offset}, bytes=${length}).`);
    }
    try {
      strings.push(decoder.decode(new Uint8Array(view.buffer, view.byteOffset + stringsOffset + offset, length)));
    } catch {
      fail('string', `String ${index}: UTF-8 inválido.`);
    }
  }
  return strings;
}

const POLYGON_PREFIX = 'poligono-';

/**
 * Lê os polígonos declarados como `poligono-<nome>=lon,lat;lon,lat;…`.
 *
 * O anel é aberto (não repete o primeiro vértice) e a borda é inclusiva, como
 * no `HG25`. O nome é normalizado para minúsculas e associa-se à grade cujo
 * `id` é prefixo dele (`SANT` → `poligono-santana`).
 */
function parsePolygons(strings: readonly string[]): Geo1Polygon[] {
  const polygons: Geo1Polygon[] = [];
  const seen = new Set<string>();

  for (const text of strings) {
    if (!text.startsWith(POLYGON_PREFIX)) continue;
    const separator = text.indexOf('=');
    if (separator === -1) fail('string', `Polígono inválido (sem "="): "${text}".`);
    const name = text.slice(POLYGON_PREFIX.length, separator).trim().toLowerCase();
    if (name.length === 0) fail('string', 'Polígono sem nome depois de "poligono-".');
    if (seen.has(name)) fail('string', `Polígono duplicado: "${name}".`);
    seen.add(name);

    const body = text.slice(separator + 1).trim();
    if (body.length === 0) fail('string', `Polígono ${name}: lista de vértices vazia.`);

    const ring: Geo1Point[] = [];
    for (const [index, pair] of body.split(';').entries()) {
      const parts = pair.split(',');
      if (parts.length !== 2) fail('string', `Polígono ${name}: vértice ${index} inválido ("${pair}").`);
      const lon = Number(parts[0]);
      const lat = Number(parts[1]);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
        fail('string', `Polígono ${name}: vértice ${index} não finito ("${pair}").`);
      }
      ring.push({ lon, lat });
    }
    if (ring.length < 3) fail('string', `Polígono ${name}: ${ring.length} vértices (mínimo 3).`);
    polygons.push({ name, ring });
  }

  return polygons;
}

/** Associa um polígono à grade pelo prefixo do nome (`santana` → `SANT`). */
function polygonForGrid(gridId: string, polygons: readonly Geo1Polygon[]): readonly Geo1Point[] | null {
  const key = gridId.toLowerCase();
  const match = polygons.find((polygon) => polygon.name === key || polygon.name.startsWith(key));
  return match?.ring ?? null;
}

function readString(strings: readonly string[], index: number, field: string, optional: boolean): string | null {
  if (index === STRING_ABSENT) {
    if (optional) return null;
    fail('string', `${field}: índice sentinela em campo obrigatório.`);
  }
  const value = strings[index];
  if (value === undefined) {
    fail('string', `${field}: índice ${index} fora da string table (${strings.length} entradas).`);
  }
  return value;
}

function parseModels(view: DataView, modelsOffset: number, modelCount: number, strings: readonly string[]): RawModel[] {
  const models: RawModel[] = [];
  const seen = new Set<string>();

  for (let index = 0; index < modelCount; index += 1) {
    const base = modelsOffset + index * MODEL_DESC_BYTES;
    const id = readFixedString(view, base, 16, `Modelo ${index} id`, 'model');
    if (seen.has(id)) fail('model', `Modelo duplicado: "${id}".`);
    seen.add(id);

    const title = readString(strings, view.getUint16(base + 16, true), `Modelo ${id} titleIdx`, false);
    const provider = readString(strings, view.getUint16(base + 18, true), `Modelo ${id} providerIdx`, false);
    const licenseText = readString(strings, view.getUint16(base + 20, true), `Modelo ${id} licenseTextIdx`, true);
    const licenseUrl = readString(strings, view.getUint16(base + 22, true), `Modelo ${id} licenseUrlIdx`, true);
    const version = readString(strings, view.getUint16(base + 24, true), `Modelo ${id} versionIdx`, true);
    const datum = readString(strings, view.getUint16(base + 26, true), `Modelo ${id} datumIdx`, true);
    const region = readString(strings, view.getUint16(base + 28, true), `Modelo ${id} regionIdx`, true);

    const licenseId = enumAt(LICENSE_IDS, view.getUint8(base + 30), 'model', `Modelo ${id} licenseId`);
    const heightType = enumAt(HEIGHT_TYPES, view.getUint8(base + 31), 'model', `Modelo ${id} heightType`);
    const quantity = enumAt(QUANTITIES, view.getUint8(base + 32), 'model', `Modelo ${id} quantity`);
    const kernel = enumAt(KERNELS, view.getUint8(base + 33), 'model', `Modelo ${id} kernel`);

    const gridFirst = view.getUint16(base + 34, true);
    const gridCount = view.getUint16(base + 36, true);
    if (gridCount === 0) fail('model', `Modelo ${id}: gridCount zero.`);
    if (gridFirst + gridCount > MAX_DESCRIPTOR_COUNT) {
      fail('model', `Modelo ${id}: faixa de grades ${gridFirst}+${gridCount} excede o limite.`);
    }

    models.push({
      id,
      title: title as string,
      provider: provider as string,
      licenseId,
      licenseText,
      licenseUrl,
      version,
      datum,
      region,
      heightType,
      quantity,
      kernel,
      gridFirst,
      gridCount,
      modelDate: view.getUint32(base + 38, true),
      retrievedAt: view.getUint32(base + 42, true),
      bytes: view.getUint32(base + 46, true),
    });
  }

  return models;
}

function parseGrids(
  view: DataView,
  gridsOffset: number,
  gridCount: number,
  models: readonly RawModel[],
  polygons: readonly Geo1Polygon[],
  byteLength: number,
  headerBytes: number
): Geo1GridDescriptor[] {
  const grids: Geo1GridDescriptor[] = [];
  const seen = new Set<string>();

  for (let index = 0; index < gridCount; index += 1) {
    const base = gridsOffset + index * GRID_DESC_BYTES;
    const id = readFixedString(view, base, 8, `Grade ${index} id`, 'grid');
    if (seen.has(id)) fail('grid', `Grade duplicada: "${id}".`);
    seen.add(id);

    const modelIndex = view.getUint16(base + 8, true);
    const model = models[modelIndex];
    if (!model) fail('grid', `Grade ${id}: modelIndex ${modelIndex} fora da tabela de modelos.`);

    const quantity = enumAt(QUANTITIES, view.getUint8(base + 10), 'quantity', `Grade ${id} quantity`);
    const dtype = enumAt(DTYPES, view.getUint8(base + 11), 'dtype', `Grade ${id} dtype`);
    const orientation = enumAt(ORIENTATIONS, view.getUint8(base + 12), 'orientation', `Grade ${id} orientation`);
    const maskKind = enumAt(MASK_KINDS, view.getUint8(base + 13), 'mask', `Grade ${id} maskKind`);

    const width = view.getUint32(base + 14, true);
    const height = view.getUint32(base + 18, true);
    if (width === 0 || height === 0) fail('grid', `Grade ${id}: dimensões inválidas ${width} × ${height}.`);
    const nodes = width * height;
    if (!Number.isSafeInteger(nodes)) fail('grid', `Grade ${id}: ${width} × ${height} transborda.`);

    const lat0Raw = view.getFloat64(base + 22, true);
    const lon0Raw = view.getFloat64(base + 30, true);
    const latStep = view.getFloat64(base + 38, true);
    const lonStep = view.getFloat64(base + 46, true);
    if (
      !Number.isFinite(lat0Raw) ||
      !Number.isFinite(lon0Raw) ||
      !Number.isFinite(latStep) ||
      !Number.isFinite(lonStep)
    ) {
      fail('grid', `Grade ${id}: geometria não finita.`);
    }
    if (!(latStep > 0) || !(lonStep > 0)) {
      fail('grid', `Grade ${id}: passos devem ser positivos (latStep=${latStep}, lonStep=${lonStep}).`);
    }
    // `lon0` é declarado no sistema do arquivo: [-180,180) na orientation 0
    // (row0 sul) e [0,360) na orientation 1 (row0 norte). O writer já rejeita
    // fora disso; o leitor também não deve aceitar um binário malformado.
    const lon0Valid = orientation === 'ROW0_NORTH' ? lon0Raw >= 0 && lon0Raw < 360 : lon0Raw >= -180 && lon0Raw < 180;
    if (!lon0Valid) {
      fail(
        'grid',
        `Grade ${id}: lon0=${lon0Raw} fora de ${orientation === 'ROW0_NORTH' ? '[0, 360)' : '[-180, 180)'}.`
      );
    }

    const dataOffset = view.getUint32(base + 54, true);
    const dataBytes = view.getUint32(base + 58, true);
    const maskOffset = view.getUint32(base + 62, true);
    const sigmaOffset = view.getUint32(base + 66, true);
    const scale = view.getFloat32(base + 70, true);
    const offset = view.getFloat32(base + 74, true);
    if (!Number.isFinite(scale) || !Number.isFinite(offset)) {
      fail('grid', `Grade ${id}: scale/offset não finitos.`);
    }

    const expectedBytes = nodes * DTYPE_BYTES[dtype];
    if (dataBytes !== expectedBytes) {
      fail(
        'payload',
        `Grade ${id}: dataBytes=${dataBytes} incompatível com ${width}×${height} ${dtype} (${expectedBytes} B).`
      );
    }
    if (dataOffset < headerBytes) fail('offset', `Grade ${id}: dataOffset=${dataOffset} aponta para o cabeçalho.`);
    assertRange(dataOffset, dataBytes, `Grade ${id} dados`, 'offset', byteLength);

    if (maskKind === 'BITMAP') {
      const maskBytes = Math.ceil(nodes / 8);
      if (maskOffset < headerBytes) fail('offset', `Grade ${id}: maskOffset=${maskOffset} aponta para o cabeçalho.`);
      assertRange(maskOffset, maskBytes, `Grade ${id} máscara`, 'mask', byteLength);
    }

    if (sigmaOffset !== 0) {
      if (sigmaOffset < headerBytes) fail('offset', `Grade ${id}: sigmaOffset=${sigmaOffset} aponta para o cabeçalho.`);
      assertRange(sigmaOffset, nodes, `Grade ${id} σ`, 'sigma', byteLength);
    }

    // Normaliza a orientação para row0-sul; a longitude só é reexpressa em
    // [-180, 180) na orientation 1.
    const canonicalLat0 = orientation === 'ROW0_NORTH' ? lat0Raw - (height - 1) * latStep : lat0Raw;
    // orientation 0 preserva `lon0` cru (contrato §8): normalizar desloca o
    // valor em ~1e-14° e altera o último bit da spline. Só orientation 1
    // precisa ser reexpressa em [-180, 180).
    const canonicalLon0 = orientation === 'ROW0_NORTH' ? normalizeLongitude(lon0Raw) : lon0Raw;
    if (!Number.isFinite(canonicalLat0) || !Number.isFinite(canonicalLon0)) {
      fail('grid', `Grade ${id}: geometria canônica não finita.`);
    }

    grids.push({
      id,
      modelId: model.id,
      modelIndex,
      quantity,
      dtype,
      orientation,
      maskKind,
      width,
      height,
      lat0: canonicalLat0,
      lon0: canonicalLon0,
      latStep,
      lonStep,
      dataOffset,
      dataBytes,
      maskOffset,
      sigmaOffset,
      scale,
      offset,
      nodes,
      polygon: polygonForGrid(id, polygons),
    });
  }

  return grids;
}

/** Confere que as faixas `gridFirst/gridCount` de cada modelo cobrem as grades. */
function validateGridLinkage(models: readonly RawModel[], grids: readonly Geo1GridDescriptor[]): void {
  const claimed = new Array<boolean>(grids.length).fill(false);

  models.forEach((model, modelIndex) => {
    const end = model.gridFirst + model.gridCount;
    if (end > grids.length) {
      fail(
        'model',
        `Modelo ${model.id}: gridFirst=${model.gridFirst}+${model.gridCount} excede ${grids.length} grades.`
      );
    }
    for (let index = model.gridFirst; index < end; index += 1) {
      if (claimed[index]) fail('model', `Grade ${grids[index].id} aparece em mais de um modelo.`);
      claimed[index] = true;
      if (grids[index].modelIndex !== modelIndex) {
        fail(
          'grid',
          `Grade ${grids[index].id}: modelIndex=${grids[index].modelIndex}, mas está na faixa do modelo ${modelIndex}.`
        );
      }
    }
  });

  const orphan = claimed.indexOf(false);
  if (orphan !== -1) fail('grid', `Grade ${grids[orphan].id} não pertence a nenhum modelo.`);
}

/**
 * Lê e valida o binário GEO1.
 *
 * Aceita também `HG25` (magic nos 4 primeiros bytes, `formatVersion` 1) e
 * devolve o modelo `ibge-hgeohnor2025` convertido, com amostragem delegada ao
 * leitor HG25. Qualquer desvio do contrato lança `Geo1Error`.
 */
export function parseGeo1Grid(buffer: ArrayBuffer): Geo1GridModel {
  if (buffer.byteLength < 4) {
    fail('truncated', `Binário truncado: ${buffer.byteLength} B, mínimo de 4 B para o magic.`);
  }

  const view = new DataView(buffer);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));

  if (magic === HG25_MAGIC) return convertHg25(buffer);
  if (magic !== MAGIC) fail('magic', `Magic inválido: "${magic}" (esperado "${MAGIC}" ou "${HG25_MAGIC}").`);

  if (buffer.byteLength < HEADER_BYTES) {
    fail('truncated', `Binário GEO1 truncado: ${buffer.byteLength} B, mínimo de ${HEADER_BYTES} B.`);
  }

  const formatVersion = view.getUint16(4, true);
  if (formatVersion !== FORMAT_VERSION) {
    fail('version', `Versão GEO1 não suportada: ${formatVersion} (esperada ${FORMAT_VERSION}).`);
  }

  const headerBytes = view.getUint16(6, true);
  if (headerBytes !== HEADER_BYTES) {
    fail('header', `headerBytes=${headerBytes} (esperado ${HEADER_BYTES}).`);
  }

  const modelCount = view.getUint16(8, true);
  const gridCount = view.getUint16(10, true);
  if (modelCount === 0) fail('header', 'modelCount=0: arquivo sem modelo.');
  if (gridCount === 0) fail('header', 'gridCount=0: arquivo sem grade.');
  if (modelCount > MAX_DESCRIPTOR_COUNT || gridCount > MAX_DESCRIPTOR_COUNT) {
    fail('header', `Contagem de descritores fora do limite (${modelCount} modelos, ${gridCount} grades).`);
  }

  const flags = view.getUint16(12, true);
  const stringsOffset = view.getUint32(16, true);
  const stringsBytes = view.getUint32(20, true);
  const modelsOffset = view.getUint32(24, true);
  const modelsBytes = view.getUint32(28, true);
  const gridsOffset = view.getUint32(32, true);
  const gridsBytes = view.getUint32(36, true);
  const payloadOffset = view.getUint32(40, true);

  if (modelsOffset < HEADER_BYTES || gridsOffset < HEADER_BYTES || stringsOffset < HEADER_BYTES) {
    fail('offset', 'Uma das tabelas começa dentro do cabeçalho.');
  }
  assertRange(modelsOffset, modelsBytes, 'Tabela de modelos', 'offset', buffer.byteLength);
  assertRange(gridsOffset, gridsBytes, 'Tabela de grades', 'offset', buffer.byteLength);
  if (modelsBytes !== modelCount * MODEL_DESC_BYTES) {
    fail('descriptor', `modelsBytes=${modelsBytes} (esperado ${modelCount * MODEL_DESC_BYTES}).`);
  }
  if (gridsBytes !== gridCount * GRID_DESC_BYTES) {
    fail('descriptor', `gridsBytes=${gridsBytes} (esperado ${gridCount * GRID_DESC_BYTES}).`);
  }
  if (payloadOffset > buffer.byteLength) {
    fail('offset', `payloadOffset=${payloadOffset} além do fim do arquivo (${buffer.byteLength} B).`);
  }

  const strings = parseStringTable(view, stringsOffset, stringsBytes, buffer.byteLength);
  const polygons = parsePolygons(strings);
  const rawModels = parseModels(view, modelsOffset, modelCount, strings);
  const grids = parseGrids(view, gridsOffset, gridCount, rawModels, polygons, buffer.byteLength, headerBytes);
  validateGridLinkage(rawModels, grids);

  const hasSigma = grids.some((grid) => grid.sigmaOffset !== 0);
  if ((flags & 0x2) !== 0 && !hasSigma) {
    fail('sigma', 'flags bit1 liga σ, mas nenhuma grade tem sigmaOffset.');
  }
  if ((flags & 0x2) === 0 && hasSigma) {
    fail('sigma', 'Grade tem sigmaOffset, mas flags bit1 (σ presente) está desligado.');
  }

  const runtimes = new Map<string, GridRuntime>();
  for (const grid of grids) runtimes.set(grid.id, createGridRuntime(grid, view));

  const models: Geo1ModelDescriptor[] = rawModels.map((model) => {
    const modelGrids = grids.slice(model.gridFirst, model.gridFirst + model.gridCount);
    return {
      id: model.id,
      title: model.title,
      provider: model.provider,
      licenseId: model.licenseId,
      licenseText: model.licenseText,
      licenseUrl: model.licenseUrl,
      version: model.version,
      datum: model.datum,
      region: model.region,
      heightType: model.heightType,
      quantity: model.quantity,
      kernel: model.kernel,
      grids: modelGrids,
      modelDate: model.modelDate,
      retrievedAt: model.retrievedAt,
      bytes: model.bytes,
    };
  });

  const modelRuntimes = new Map<string, ModelRuntime>();
  for (const model of models) {
    modelRuntimes.set(model.id, {
      descriptor: model,
      grids: model.grids.map((grid) => runtimes.get(grid.id) as GridRuntime),
    });
  }

  function targetFor(modelId: string, lat: number, lon: number): Target | null {
    const model = modelRuntimes.get(modelId);
    if (!model) return null;

    // Primeira grade, na ordem do arquivo, cujo retângulo cobre o ponto, cujo
    // polígono (quando declarado) contém o ponto e cujo nó mais próximo é
    // válido. Modelos com múltiplas grades devem ordená-las da realização mais
    // específica para a mais ampla. O polígono decide cobertura, nunca
    // interpolação: fora dele a grade não é aceita nem com nós válidos.
    for (const runtime of model.grids) {
      const position = fractionalPosition(runtime.descriptor, lat, lon);
      if (!position) continue;
      const polygon = runtime.descriptor.polygon;
      if (polygon && !pointInRing(lon, lat, polygon)) continue;
      if (!nearestNodeValid(runtime, position)) continue;
      return { runtime, position };
    }
    return null;
  }

  function polygonFor(modelId: string): Geo1Polygon | null {
    const model = modelRuntimes.get(modelId);
    if (!model) return null;
    const grid = model.grids.find((runtime) => runtime.descriptor.polygon !== null);
    if (!grid?.descriptor.polygon) return null;
    const match = polygons.find((polygon) => polygon.ring === grid.descriptor.polygon);
    return match ?? { name: grid.descriptor.id.toLowerCase(), ring: grid.descriptor.polygon };
  }

  function sampleAt(modelId: string, lat: number, lon: number): Geo1Sample | null {
    const target = targetFor(modelId, lat, lon);
    if (!target) return null;
    const { runtime, position } = target;
    const model = modelRuntimes.get(modelId);
    if (!model) return null;

    const raw = interpolateRaw(runtime, model.descriptor.kernel, position);
    const value = raw * runtime.descriptor.scale + runtime.descriptor.offset;
    const sigma = sigmaFor(runtime, position);

    return {
      value,
      ...(sigma === undefined ? {} : { sigma }),
      quantity: model.descriptor.quantity,
      heightType: model.descriptor.heightType,
      modelId: model.descriptor.id,
      gridId: runtime.descriptor.id,
      modelo: model.descriptor.id,
    };
  }

  function attributionFor(modelId: string): Geo1Attribution | null {
    const model = models.find((candidate) => candidate.id === modelId);
    if (!model) return null;
    return {
      modelId: model.id,
      provider: model.provider,
      licenseId: model.licenseId,
      licenseText: model.licenseText,
      licenseUrl: model.licenseUrl,
      version: model.version,
      modelDate: model.modelDate,
    };
  }

  return {
    formatVersion,
    flags,
    modelCount,
    gridCount,
    models,
    grids,
    strings,
    polygons,
    polygon: polygonFor,
    sample: sampleAt,
    coverage: (modelId, lat, lon) => targetFor(modelId, lat, lon) !== null,
    attribution: attributionFor,
  };
}

/** Converte um binário HG25 no modelo GEO1 `ibge-hgeohnor2025`. */
function convertHg25(buffer: ArrayBuffer): Geo1GridModel {
  const legacy = parseHgeohnorGrid(buffer);
  const modelDate = Number(HGEOHNOR2025_GRID_INFO.modeloData.replaceAll('-', ''));
  const legacyPolygon: Geo1Point[] = legacy.polygon.map((point) =>
    'lon' in point ? { lon: point.lon, lat: point.lat } : { lon: point[0], lat: point[1] }
  );
  const polygons: Geo1Polygon[] = legacyPolygon.length >= 3 ? [{ name: 'santana', ring: legacyPolygon }] : [];

  const grids: Geo1GridDescriptor[] = legacy.grids.map((grid) => ({
    id: grid.id,
    modelId: HG25_MODEL_ID,
    modelIndex: 0,
    quantity: 'ZETA',
    dtype: 'FLOAT32',
    orientation: 'ROW0_SOUTH',
    maskKind: 'BITMAP',
    width: grid.width,
    height: grid.height,
    lat0: grid.lat0,
    lon0: grid.lon0,
    latStep: grid.latStep,
    lonStep: grid.lonStep,
    dataOffset: grid.zetaOffset,
    dataBytes: grid.nodes * 4,
    maskOffset: grid.maskOffset,
    sigmaOffset: grid.sigmaOffset,
    scale: 1,
    offset: 0,
    nodes: grid.nodes,
    polygon: grid.id === 'SANT' ? legacyPolygon : null,
  }));

  const model: Geo1ModelDescriptor = {
    id: HG25_MODEL_ID,
    title: 'hgeoHNOR2025',
    provider: 'IBGE — Instituto Brasileiro de Geografia e Estatística',
    licenseId: 'CUSTOM',
    licenseText: 'Todos os arquivos aqui disponíveis são públicos',
    licenseUrl: null,
    version: HGEOHNOR2025_GRID_INFO.gradeVersao,
    datum: 'REALT-2018',
    region: 'Brasil',
    heightType: 'NORMAL',
    quantity: 'ZETA',
    kernel: 'SPLINE_GLOBAL',
    grids,
    modelDate,
    retrievedAt: 0,
    bytes: buffer.byteLength,
  };

  function legacyGridId(modelo: string): string {
    return modelo.endsWith('_SANTANA') ? 'SANT' : 'IMBI';
  }

  return {
    formatVersion: FORMAT_VERSION,
    flags: 0,
    modelCount: 1,
    gridCount: grids.length,
    models: [model],
    grids,
    strings: [],
    polygons,
    polygon: (modelId) => (modelId === HG25_MODEL_ID ? (polygons[0] ?? null) : null),
    sample(modelId, lat, lon): Geo1Sample | null {
      if (modelId !== HG25_MODEL_ID) return null;
      const sample = legacy.sample(lat, lon);
      if (!sample) return null;
      return {
        value: sample.zeta,
        sigma: sample.sigma,
        quantity: 'ZETA',
        heightType: 'NORMAL',
        modelId: HG25_MODEL_ID,
        gridId: legacyGridId(sample.modelo),
        modelo: sample.modelo,
      };
    },
    coverage: (modelId, lat, lon) => modelId === HG25_MODEL_ID && legacy.coverage(lat, lon) !== 'fora',
    attribution: (modelId) =>
      modelId === HG25_MODEL_ID
        ? {
            modelId: HG25_MODEL_ID,
            provider: model.provider,
            licenseId: model.licenseId,
            licenseText: model.licenseText,
            licenseUrl: model.licenseUrl,
            version: model.version,
            modelDate: model.modelDate,
          }
        : null,
  };
}

/** Reexporta o helper de spline usado pelos kernels, para consumidores do S3. */
export { computeUniformGridSpline, evaluateUniformGridSpline };
