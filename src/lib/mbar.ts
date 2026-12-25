import { barEstimate } from "./bar";
import { matMul, pinvSymmetric, solveLinear, symmetricEigen, transpose, zeros } from "./numeric";
import type { FreeEnergyMatrix, ReducedPotentials } from "./types";

/**
 * Multistate Bennett acceptance ratio (Shirts and Chodera 2008). The solver and the error
 * estimate follow pymbar 4.0.3 (MIT) as alchemlyb 2.5.0 calls it: start from BAR between
 * neighbours, the "adaptive" scheme (each step takes the better of a self-consistent step and a
 * Newton-Raphson step) to a relative tolerance of 1e-12, one self-consistent step over all
 * states, and the asymptotic covariance by the eigen-decomposition of WᵀW. All energies in kT.
 *
 * Not ported: pymbar falls back to L-BFGS-B when the adaptive scheme does not converge. Here the
 * result is then returned with `converged: false` and a warning.
 */

export interface MbarOptions {
  /** Largest relative change of f between two steps at convergence. pymbar uses 1e-12. */
  tolerance?: number;
  /** Largest number of steps. alchemlyb uses 10000. */
  maximumIterations?: number;
  /** Starting free energies of all states in kT. Default: BAR between neighbours, as alchemlyb. */
  initialF?: number[];
}

export interface MbarResult extends FreeEnergyMatrix {
  /** Reduced free energy of every state relative to the first one, in kT. */
  f: number[];
  /** Number of samples drawn from every state. */
  nK: number[];
  /** Asymptotic covariance matrix of f (Θ of Shirts and Chodera). */
  theta: number[][];
  /** overlap[i][j]: probability that a sample of state i is observed in state j. Rows sum to 1. */
  overlap: number[][];
  /** Eigenvalues of the overlap matrix, largest first. */
  overlapEigenvalues: number[];
  /** 1 minus the second largest eigenvalue: 0 when the states fall apart into separate groups. */
  overlapScalar: number;
  converged: boolean;
  iterations: number;
  newtonSteps: number;
  selfConsistentSteps: number;
  warnings: string[];
}

/** Samples in rows: u[n * K + k] is the reduced potential of sample n at state k. */
interface Problem {
  K: number;
  N: number;
  u: Float64Array;
  nK: number[];
}

/** log of the mixture denominator of every sample: log sum_k N_k exp(f_k - u_kn). */
function logDenominators(p: Problem, f: number[]): Float64Array {
  const { K, N, u, nK } = p;
  const out = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const base = n * K;
    let max = -Infinity;
    for (let k = 0; k < K; k++) {
      if (nK[k] === 0) continue;
      const a = f[k] - u[base + k];
      if (a > max) max = a;
    }
    let sum = 0;
    for (let k = 0; k < K; k++) {
      if (nK[k] === 0) continue;
      sum += nK[k] * Math.exp(f[k] - u[base + k] - max);
    }
    out[n] = Math.log(sum) + max;
  }
  return out;
}

/** log sum_n exp(-logDenominator_n - u_kn) for every state: minus the self-consistent update of f. */
function logNumerators(p: Problem, f: number[]): number[] {
  const { K, N, u } = p;
  const logDen = logDenominators(p, f);
  const max = new Array<number>(K).fill(-Infinity);
  for (let n = 0; n < N; n++) {
    const base = n * K;
    for (let k = 0; k < K; k++) {
      const a = -logDen[n] - u[base + k];
      if (a > max[k]) max[k] = a;
    }
  }
  const sum = new Array<number>(K).fill(0);
  for (let n = 0; n < N; n++) {
    const base = n * K;
    for (let k = 0; k < K; k++) sum[k] += Math.exp(-logDen[n] - u[base + k] - max[k]);
  }
  return sum.map((s, k) => Math.log(s) + max[k]);
}

function gradientFromLogNumerators(p: Problem, f: number[], logNum: number[]): number[] {
  return f.map((fk, k) => -1 * p.nK[k] * (1 - Math.exp(fk + logNum[k])));
}

/** The weights W[n * K + k] = exp(f_k - u_kn - logDenominator_n). */
function weights(p: Problem, f: number[]): Float64Array {
  const { K, N, u } = p;
  const logDen = logDenominators(p, f);
  const w = new Float64Array(N * K);
  for (let n = 0; n < N; n++) {
    const base = n * K;
    for (let k = 0; k < K; k++) w[base + k] = Math.exp(f[k] - u[base + k] - logDen[n]);
  }
  return w;
}

/** WᵀW as a K x K matrix, and the column sums of W. */
function gram(w: Float64Array, K: number, N: number): { wtw: number[][]; columnSums: number[] } {
  const acc = new Float64Array(K * K);
  const sums = new Float64Array(K);
  for (let n = 0; n < N; n++) {
    const base = n * K;
    for (let k = 0; k < K; k++) {
      const wk = w[base + k];
      sums[k] += wk;
      const row = k * K;
      for (let l = k; l < K; l++) acc[row + l] += wk * w[base + l];
    }
  }
  const wtw = zeros(K, K);
  for (let k = 0; k < K; k++) for (let l = k; l < K; l++) wtw[k][l] = wtw[l][k] = acc[k * K + l];
  return { wtw, columnSums: Array.from(sums) };
}

function hessian(p: Problem, f: number[]): number[][] {
  const { K, N, nK } = p;
  const { wtw, columnSums } = gram(weights(p, f), K, N);
  const h = zeros(K, K);
  for (let k = 0; k < K; k++) {
    for (let l = 0; l < K; l++) {
      let value = wtw[k][l] * nK[k] * nK[l];
      if (k === l) value -= columnSums[k] * nK[k];
      h[k][l] = -1 * value;
    }
  }
  return h;
}

/** pymbar `precondition_u_kn`: the same shift for all states of a sample, which leaves the solution unchanged. */
function precondition(p: Problem, f: number[]): Problem {
  const { K, N, nK } = p;
  const u = Float64Array.from(p.u);
  for (let n = 0; n < N; n++) {
    const base = n * K;
    let min = Infinity;
    for (let k = 0; k < K; k++) if (u[base + k] < min) min = u[base + k];
    for (let k = 0; k < K; k++) u[base + k] -= min;
  }
  const shifted: Problem = { K, N, u, nK };
  const logDen = logDenominators(shifted, f);
  const total = nK.reduce((a, b) => a + b, 0);
  let dot = 0;
  for (let k = 0; k < K; k++) dot += nK[k] * f[k];
  const offset = dot / total;
  for (let n = 0; n < N; n++) {
    const base = n * K;
    const shift = logDen[n] - offset;
    for (let k = 0; k < K; k++) u[base + k] += shift;
  }
  return shifted;
}

interface AdaptiveResult {
  f: number[];
  converged: boolean;
  iterations: number;
  newtonSteps: number;
  selfConsistentSteps: number;
}

/** pymbar `adaptive`: every state of the problem must have samples. f[0] stays 0. */
function adaptive(p: Problem, start: number[], tol: number, maxIter: number): AdaptiveResult {
  const K = p.K;
  const gamma = 1;
  const minScIter = 2;
  let f = start.slice();
  let logNum = logNumerators(p, f);
  let g = gradientFromLogNumerators(p, f, logNum);
  let newtonSteps = 0;
  let selfConsistentSteps = 0;
  for (let iteration = 0; iteration < maxIter; iteration++) {
    // Newton-Raphson step. The Hessian has the null vector (1, ..., 1); with f[0] kept at 0 the
    // remaining block is regular, which gives the same step as pymbar's least-squares solve.
    let fNr: number[] | null = null;
    try {
      const h = hessian(p, f);
      const reduced = h.slice(1).map((row) => row.slice(1));
      const step = solveLinear(reduced, g.slice(1));
      const candidate = [f[0], ...step.map((s, i) => f[i + 1] - gamma * s)];
      if (candidate.every(Number.isFinite)) fNr = candidate;
    } catch (error) {
      // A singular Hessian (states without overlap) leaves only the self-consistent step.
      if (!(error instanceof Error) || !error.message.startsWith("solveLinear")) throw error;
    }
    // Self-consistent step.
    const fSciRaw = logNum.map((x) => -x);
    const fSci = fSciRaw.map((x) => x - fSciRaw[0]);
    const logNumSci = logNumerators(p, fSci);
    const gSci = gradientFromLogNumerators(p, fSci, logNumSci);
    const normSci = gSci.reduce((s, x) => s + x * x, 0);
    let logNumNr: number[] | null = null;
    let gNr: number[] | null = null;
    let normNr = Infinity;
    if (fNr) {
      logNumNr = logNumerators(p, fNr);
      gNr = gradientFromLogNumerators(p, fNr, logNumNr);
      normNr = gNr.reduce((s, x) => s + x * x, 0);
      if (Number.isNaN(normNr)) normNr = Infinity;
    }
    const old = f;
    if (normSci < normNr || selfConsistentSteps < minScIter || !fNr || !gNr || !logNumNr) {
      f = fSci;
      g = gSci;
      logNum = logNumSci;
      selfConsistentSteps++;
    } else {
      f = fNr;
      g = gNr;
      logNum = logNumNr;
      newtonSteps++;
    }
    let maxDelta = 0;
    let maxDiff = 0;
    for (let k = 1; k < K; k++) {
      const div = Math.abs(f[k]) < Math.min(1e-8, tol) ? 1 : Math.abs(f[k]);
      const delta = Math.abs(f[k] - old[k]) / div;
      if (!(delta <= maxDelta)) maxDelta = delta;
      // Without a Newton-Raphson step there is nothing to compare the self-consistent step with.
      const diff = fNr ? Math.abs(fSci[k] - fNr[k]) / div : 0;
      if (!(diff <= maxDiff)) maxDiff = diff;
    }
    if (Number.isNaN(maxDelta) || (maxDelta < tol && maxDiff < Math.sqrt(tol))) {
      return { f, converged: !Number.isNaN(maxDelta), iterations: iteration + 1, newtonSteps, selfConsistentSteps };
    }
  }
  return { f, converged: false, iterations: maxIter, newtonSteps, selfConsistentSteps };
}

function toProblem(u: Float64Array[], nK: number[], states: number[]): Problem {
  const K = states.length;
  const N = u[0]?.length ?? 0;
  const flat = new Float64Array(N * K);
  for (let k = 0; k < K; k++) {
    const src = u[states[k]];
    for (let n = 0; n < N; n++) flat[n * K + k] = src[n];
  }
  return { K, N, u: flat, nK: states.map((s) => nK[s]) };
}

/** MBAR over all states of one transformation. Returns free energies and errors in kT. */
export function mbarEstimate(data: ReducedPotentials, options: MbarOptions = {}): MbarResult {
  const tol = options.tolerance ?? 1e-12;
  const maxIter = options.maximumIterations ?? 10000;
  const K = data.states.length;
  const N = data.u[0]?.length ?? 0;
  const warnings: string[] = [];
  if (K === 0 || N === 0) throw new Error(`MBAR needs states and samples, got ${K} states and ${N} samples.`);
  if (data.u.some((row) => row.length !== N)) throw new Error("MBAR: every state must have a potential for every sample.");
  if (data.nK.length !== K || data.nK.reduce((a, b) => a + b, 0) !== N) throw new Error(`MBAR: the samples per state (${data.nK.join(", ")}) must add up to the number of samples (${N}).`);
  // An energy of +∞ is allowed, as in pymbar: the sample cannot occur in that state and gets no weight there.
  // (AMBER prints stars for an energy too large for its field, which is read as +∞.)
  for (let k = 0; k < K; k++) for (let n = 0; n < N; n++) if (Number.isNaN(data.u[k][n]) || data.u[k][n] === -Infinity) throw new Error(`MBAR: the reduced potential of sample ${n + 1} at state ${k + 1} is ${data.u[k][n]}.`);
  const sampled = data.nK.map((n, k) => (n > 0 ? k : -1)).filter((k) => k >= 0);

  // Starting point: BAR between neighbours (as alchemlyb), zeros when BAR cannot be used.
  let initial = options.initialF?.slice();
  if (initial && initial.length !== K) throw new Error(`MBAR: ${initial.length} starting free energies were given for ${K} states.`);
  if (!initial) {
    initial = new Array<number>(K).fill(0);
    if (sampled.length === K && K > 1) {
      try {
        const fromBar = barEstimate(data);
        initial = fromBar.deltaF[0].slice();
      } catch (error) {
        warnings.push(`BAR could not give a starting point (${error instanceof Error ? error.message : String(error)}); MBAR started from zero.`);
      }
    }
  }
  if (!initial.every(Number.isFinite)) {
    warnings.push("The starting free energies were not finite numbers; MBAR started from zero.");
    initial = new Array<number>(K).fill(0);
  }

  // Solve for the states that have samples.
  const f = initial.map((x) => x - (initial as number[])[0]);
  let converged = true;
  let iterations = 0;
  let newtonSteps = 0;
  let selfConsistentSteps = 0;
  if (sampled.length === 1) {
    f[sampled[0]] = 0;
  } else {
    const sub = toProblem(data.u, data.nK, sampled);
    const start = sampled.map((k) => f[k] - f[sampled[0]]);
    const solved = adaptive(precondition(sub, start), start, tol, maxIter);
    for (const [i, k] of sampled.entries()) f[k] = solved.f[i];
    ({ converged, iterations, newtonSteps, selfConsistentSteps } = solved);
    if (!converged) warnings.push(`MBAR did not converge to a relative change of ${tol} in ${iterations} steps; the free energies may be off.`);
  }

  // One self-consistent step over all states gives f for states without samples too.
  const all = toProblem(
    data.u,
    data.nK,
    data.states.map((_, k) => k),
  );
  const updated = logNumerators(all, f).map((x) => -x);
  for (let k = 0; k < K; k++) f[k] = updated[k] - updated[0];

  // Weights and their normalisation (pymbar `check_w_normalized`, tolerance 1e-4).
  const w = weights(all, f);
  const { wtw, columnSums } = gram(w, K, N);
  const badColumn = columnSums.findIndex((s) => !(Math.abs(s - 1) <= 1e-4));
  if (badColumn >= 0) throw new Error(`MBAR: the weights of state ${badColumn + 1} add up to ${columnSums[badColumn]} instead of 1. This usually means the free energies are not converged.`);
  for (let n = 0; n < N; n++) {
    let rowSum = 0;
    for (let k = 0; k < K; k++) rowSum += w[n * K + k] * data.nK[k];
    if (!(Math.abs(rowSum - 1) <= 1e-4)) throw new Error(`MBAR: the weights of sample ${n + 1} add up to ${rowSum} instead of 1. This usually means the free energies are not converged.`);
  }

  // Covariance Θ = V Σ (I - Σ Vᵀ N V Σ)⁺ Σ Vᵀ with WᵀW = V Σ² Vᵀ (pymbar "svd-ew").
  const eig = symmetricEigen(wtw);
  const sigma = eig.values.map((x) => Math.sqrt(x < 0 ? 0 : x));
  const V = eig.vectors;
  const vSigma = V.map((row) => row.map((x, j) => x * sigma[j]));
  const nVSigma = vSigma.map((row, i) => row.map((x) => x * data.nK[i]));
  const inner = matMul(transpose(vSigma), nVSigma);
  const middle = zeros(K, K);
  for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) middle[i][j] = (i === j ? 1 : 0) - (inner[i][j] + inner[j][i]) / 2;
  const theta = matMul(matMul(vSigma, pinvSymmetric(middle, 1e-10)), transpose(vSigma));

  // Differences and their errors (pymbar `_ErrorOfDifferences`).
  const deltaF = zeros(K, K);
  const d2 = zeros(K, K);
  let anyNegative = false;
  let belowCutoff = false;
  for (let i = 0; i < K; i++) {
    for (let j = 0; j < K; j++) {
      deltaF[i][j] = f[j] - f[i];
      d2[i][j] = theta[i][i] + theta[j][j] - 2 * theta[i][j];
      if (d2[i][j] < 0) anyNegative = true;
      if (d2[i][j] < -1e-10) belowCutoff = true;
    }
  }
  if (belowCutoff) warnings.push("A squared uncertainty came out negative; the errors of those pairs are not numbers.");
  const dDeltaF = d2.map((row) => row.map((x) => (anyNegative && !belowCutoff && x < 0 ? 0 : Math.sqrt(x))));

  // Overlap matrix O = WᵀW N and its eigenvalues (those of the symmetric √N WᵀW √N).
  const overlap = wtw.map((row) => row.map((x, j) => x * data.nK[j]));
  const rootN = data.nK.map(Math.sqrt);
  const symmetric = wtw.map((row, i) => row.map((x, j) => rootN[i] * x * rootN[j]));
  const overlapEigenvalues = symmetricEigen(symmetric).values.reverse();
  const overlapScalar = K > 1 ? 1 - overlapEigenvalues[1] : 1;

  return { states: data.states, deltaF, dDeltaF, f, nK: data.nK.slice(), theta, overlap, overlapEigenvalues, overlapScalar, converged, iterations, newtonSteps, selfConsistentSteps, warnings };
}
