/**
 * Núcleo numérico compartilhado por grades geoidais regulares.
 *
 * Aqui vive a spline cúbica interpolante (condição **not-a-knot**), a mesma
 * usada pela grade HG25 e pelo kernel `SPLINE_GLOBAL` do formato GEO1. O código
 * foi extraído de `hgeohnor2025Grid.ts` — e não reescrito — de propósito: a
 * compatibilidade HG25↔GEO1 exige que os dois leitores produzam exatamente os
 * mesmos bits, o que só é garantido se a aritmética for literalmente a mesma.
 *
 * A malha é regular: `width × height`, índice `row * width + col`. A orientação
 * (sul/norte, leste/oeste) é responsabilidade do chamador; este módulo trabalha
 * com índices contínuos `fx` (coluna) e `fy` (linha), já presos ao retângulo.
 */

/** Coeficientes da spline bicúbica global de uma grade. */
export interface UniformGridSpline {
  /** Segunda derivada em coluna, por nó (`row * width + col`). */
  readonly mlon: Float32Array;
  /** Segunda derivada em linha, por nó. */
  readonly mlat: Float32Array;
  /** Derivada cruzada (coluna², linha²), por nó. */
  readonly mlatlon: Float32Array;
}

/**
 * Segundas derivadas de uma spline cúbica interpolante em malha uniforme,
 * com condição not-a-knot (a mesma de `RectBivariateSpline`/NR para
 * interpolação). `values` tem `count` amostras; o retorno tem o mesmo
 * comprimento, na mesma unidade de `values` por índice².
 */
export function solveSecondDerivatives(values: Float64Array, count: number): Float64Array {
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
 * Ordem: valores → segundas derivadas em coluna (por linha) → em linha (por
 * coluna) → derivada cruzada (segunda derivada em coluna das linhas de `mlat`).
 * A malha é regular, então o sistema é tridiagonal e o custo é O(nós).
 */
export function computeUniformGridSpline(
  width: number,
  height: number,
  valueAt: (index: number) => number
): UniformGridSpline {
  const nodes = width * height;
  const mlon = new Float32Array(nodes);
  const mlat = new Float32Array(nodes);
  const mlatlon = new Float32Array(nodes);

  if (width < 3 || height < 3) {
    // Malha degenerada: a interpolação precisa de um estêncil completo.
    return { mlon, mlat, mlatlon };
  }

  const column = new Float64Array(Math.max(width, height));

  for (let row = 0; row < height; row += 1) {
    const base = row * width;
    for (let col = 0; col < width; col += 1) column[col] = valueAt(base + col);
    const second = solveSecondDerivatives(column, width);
    for (let col = 0; col < width; col += 1) mlon[base + col] = second[col];
  }

  for (let col = 0; col < width; col += 1) {
    for (let row = 0; row < height; row += 1) column[row] = valueAt(row * width + col);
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
 * Valor no ponto pela spline bicúbica global. A posição (`fx`, `fy`) já deve
 * vir presa ao retângulo de nós da grade; a máscara de cobertura não participa.
 */
export function evaluateUniformGridSpline(
  spline: UniformGridSpline,
  width: number,
  height: number,
  valueAt: (index: number) => number,
  fx: number,
  fy: number
): number {
  const col = Math.min(Math.floor(fx), width - 2);
  const row = Math.min(Math.floor(fy), height - 2);
  const tx = fx - col;
  const ty = fy - row;

  if (col < 0 || row < 0) {
    // grades com menos de 2 nós no eixo: usa o único nó existente
    const clampedCol = Math.min(Math.max(col, 0), width - 1);
    const clampedRow = Math.min(Math.max(row, 0), height - 1);
    return valueAt(clampedRow * width + clampedCol);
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

  const v00 = valueAt(index00);
  const v01 = valueAt(index01);
  const v10 = valueAt(index10);
  const v11 = valueAt(index11);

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
