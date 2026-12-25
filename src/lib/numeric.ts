/** Small dense numerics for the estimators. Matrices are arrays of rows. */

/**
 * log(sum_i exp(a_i)) without overflow. With weights: log(sum_i b_i exp(a_i)); entries whose
 * weight is 0 are left out, so a state without samples does not contribute.
 */
export function logSumExp(a: ArrayLike<number>, b?: ArrayLike<number>): number {
  let max = -Infinity;
  for (let i = 0; i < a.length; i++) if ((!b || b[i] !== 0) && a[i] > max) max = a[i];
  if (max === -Infinity) {
    for (let i = 0; i < a.length; i++) if ((!b || b[i] !== 0) && Number.isNaN(a[i])) return NaN;
    return -Infinity;
  }
  if (max === Infinity) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const w = b ? b[i] : 1;
    if (w !== 0) sum += w * Math.exp(a[i] - max);
  }
  return Math.log(sum) + max;
}

export function zeros(rows: number, cols: number): number[][] {
  return Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
}

export function matMul(a: number[][], b: number[][]): number[][] {
  const n = a.length;
  const m = b[0]?.length ?? 0;
  const inner = b.length;
  if (n > 0 && a[0].length !== inner) throw new Error(`Cannot multiply a ${n}x${a[0].length} matrix by a ${inner}x${m} matrix.`);
  const out = zeros(n, m);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < inner; k++) {
      const aik = a[i][k];
      if (aik === 0) continue;
      for (let j = 0; j < m; j++) out[i][j] += aik * b[k][j];
    }
  }
  return out;
}

export function transpose(a: number[][]): number[][] {
  const n = a.length;
  const m = a[0]?.length ?? 0;
  const out = zeros(m, n);
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) out[j][i] = a[i][j];
  return out;
}

/** Solves A x = b by Gaussian elimination with partial pivoting. Throws when A is singular. */
export function solveLinear(a: number[][], b: number[]): number[] {
  const n = a.length;
  if (b.length !== n || a.some((row) => row.length !== n)) throw new Error(`solveLinear needs a square matrix and a vector of the same size, got ${n}x${a[0]?.length} and ${b.length}.`);
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    if (m[pivot][col] === 0 || !Number.isFinite(m[pivot][col])) throw new Error(`solveLinear: the matrix is singular (no pivot in column ${col}).`);
    if (pivot !== col) [m[pivot], m[col]] = [m[col], m[pivot]];
    for (let r = col + 1; r < n; r++) {
      const factor = m[r][col] / m[col][col];
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) m[r][c] -= factor * m[col][c];
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = m[r][n];
    for (let c = r + 1; c < n; c++) s -= m[r][c] * x[c];
    x[r] = s / m[r][r];
  }
  return x;
}

export interface Eigen {
  /** Eigenvalues in ascending order. */
  values: number[];
  /** vectors[i][j]: component i of the eigenvector of values[j] (eigenvectors are the columns). */
  vectors: number[][];
}

/**
 * Eigenvalues and eigenvectors of a real symmetric matrix by cyclic Jacobi rotations
 * (the scheme of Rutishauser, as in Numerical Recipes `jacobi`). Only the upper triangle is read.
 */
export function symmetricEigen(input: number[][]): Eigen {
  const n = input.length;
  if (input.some((row) => row.length !== n)) throw new Error("symmetricEigen needs a square matrix.");
  const a = input.map((row) => row.slice());
  const v = zeros(n, n);
  for (let i = 0; i < n; i++) v[i][i] = 1;
  const d = a.map((row, i) => row[i]);
  const bb = d.slice();
  const z = new Array<number>(n).fill(0);
  const maxSweeps = 100;
  let converged = n < 2;
  for (let sweep = 1; sweep <= maxSweeps && !converged; sweep++) {
    let sm = 0;
    for (let p = 0; p < n - 1; p++) for (let q = p + 1; q < n; q++) sm += Math.abs(a[p][q]);
    if (sm === 0) {
      converged = true;
      break;
    }
    if (!Number.isFinite(sm)) throw new Error("symmetricEigen: the matrix has entries that are not finite.");
    const tresh = sweep < 4 ? (0.2 * sm) / (n * n) : 0;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const g = 100 * Math.abs(a[p][q]);
        if (sweep > 4 && Math.abs(d[p]) + g === Math.abs(d[p]) && Math.abs(d[q]) + g === Math.abs(d[q])) {
          a[p][q] = 0;
        } else if (Math.abs(a[p][q]) > tresh) {
          let h = d[q] - d[p];
          let t: number;
          if (Math.abs(h) + g === Math.abs(h)) {
            t = a[p][q] / h;
          } else {
            const theta = (0.5 * h) / a[p][q];
            t = 1 / (Math.abs(theta) + Math.sqrt(1 + theta * theta));
            if (theta < 0) t = -t;
          }
          const c = 1 / Math.sqrt(1 + t * t);
          const s = t * c;
          const tau = s / (1 + c);
          h = t * a[p][q];
          z[p] -= h;
          z[q] += h;
          d[p] -= h;
          d[q] += h;
          a[p][q] = 0;
          const rotate = (m: number[][], i: number, j: number, k: number, l: number) => {
            const gg = m[i][j];
            const hh = m[k][l];
            m[i][j] = gg - s * (hh + gg * tau);
            m[k][l] = hh + s * (gg - hh * tau);
          };
          for (let j = 0; j < p; j++) rotate(a, j, p, j, q);
          for (let j = p + 1; j < q; j++) rotate(a, p, j, j, q);
          for (let j = q + 1; j < n; j++) rotate(a, p, j, q, j);
          for (let j = 0; j < n; j++) rotate(v, j, p, j, q);
        }
      }
    }
    for (let i = 0; i < n; i++) {
      bb[i] += z[i];
      d[i] = bb[i];
      z[i] = 0;
    }
  }
  if (!converged) throw new Error(`symmetricEigen: no convergence in ${maxSweeps} sweeps.`);
  const order = d.map((_, i) => i).sort((i, j) => d[i] - d[j]);
  return { values: order.map((i) => d[i]), vectors: v.map((row) => order.map((i) => row[i])) };
}

/**
 * Pseudo-inverse of a real symmetric matrix. Eigenvalues whose magnitude is at most
 * `rcond` times the largest magnitude are treated as zero, as `numpy.linalg.pinv(A, rcond)`
 * does with the singular values.
 */
export function pinvSymmetric(a: number[][], rcond: number): number[][] {
  const n = a.length;
  const { values, vectors } = symmetricEigen(a);
  const largest = values.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  const cutoff = rcond * largest;
  const inv = values.map((x) => (Math.abs(x) > cutoff ? 1 / x : 0));
  const out = zeros(n, n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let s = 0;
      for (let k = 0; k < n; k++) s += vectors[i][k] * inv[k] * vectors[j][k];
      out[i][j] = s;
    }
  }
  return out;
}

/** Mean and the squared standard error of the mean (variance with n - 1, divided by n). */
export function meanAndSem2(x: ArrayLike<number>): { mean: number; sem2: number } {
  const n = x.length;
  if (n === 0) return { mean: NaN, sem2: NaN };
  let sum = 0;
  for (let i = 0; i < n; i++) sum += x[i];
  const mean = sum / n;
  if (n === 1) return { mean, sem2: NaN };
  let ss = 0;
  for (let i = 0; i < n; i++) ss += (x[i] - mean) * (x[i] - mean);
  const sem = Math.sqrt(ss / (n - 1)) / Math.sqrt(n);
  return { mean, sem2: sem * sem };
}
