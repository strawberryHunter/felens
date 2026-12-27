import { barEstimate } from "./bar";
import { matMul, pinvSymmetric, solveLinear, symmetricEigen, transpose, zeros } from "./numeric";
import type { FreeEnergyMatrix, ReducedPotentials } from "./types";
import { Weights } from "./weights";

/**
 * Multistate Bennett acceptance ratio (Shirts and Chodera 2008). The solver and the error
 * estimate follow pymbar 4.0.3 (MIT) as alchemlyb 2.5.0 calls it: start from BAR between
 * neighbours, the "adaptive" scheme (each step takes the better of a self-consistent step and a
 * Newton-Raphson step) to a relative tolerance of 1e-12, one self-consistent step over all
 * states, and the asymptotic covariance by the eigen-decomposition of WᵀW. All energies in kT.
 * The sums over the samples are taken from `Weights`, which computes the exponentials once.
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

interface AdaptiveResult {
  f: number[];
  converged: boolean;
  iterations: number;
  newtonSteps: number;
  selfConsistentSteps: number;
}

/** pymbar `adaptive`: every state of the problem must have samples. f[0] stays 0. */
function adaptive(weights: Weights, nK: number[], start: number[], tol: number, maxIter: number): AdaptiveResult {
  const K = nK.length;
  const gamma = 1;
  const minScIter = 2;
  /** Free energies, those one self-consistent step further, and the gradient at f, N_k (Σ_n W_nk - 1). */
  interface Point {
    f: number[];
    update: number[];
    g: number[];
  }
  const at = (f: number[]): Point => {
    const { columnSums, update } = weights.evaluate(f);
    return { f, update, g: columnSums.map((s, k) => -1 * nK[k] * (1 - s)) };
  };
  const norm = (p: Point): number => p.g.reduce((s, x) => s + x * x, 0);
  /**
   * Newton-Raphson step. The Hessian has the null vector (1, ..., 1); with f[0] kept at 0 the
   * remaining block is regular, which gives the same step as pymbar's least-squares solve.
   */
  const newton = ({ f, g }: Point): number[] | null => {
    const { wtw, columnSums } = weights.gram(f);
    const hessian = wtw.map((row, k) => row.map((x, l) => -1 * (x * nK[k] * nK[l] - (k === l ? columnSums[k] * nK[k] : 0))));
    try {
      const step = solveLinear(hessian.slice(1).map((row) => row.slice(1)), g.slice(1));
      const candidate = [f[0], ...step.map((s, i) => f[i + 1] - gamma * s)];
      return candidate.every(Number.isFinite) ? candidate : null;
    } catch (error) {
      // A singular Hessian (states without overlap) leaves only the self-consistent step.
      if (!(error instanceof Error) || !error.message.startsWith("solveLinear")) throw error;
      return null;
    }
  };

  let point = at(start.slice());
  let newtonSteps = 0;
  let selfConsistentSteps = 0;
  for (let iteration = 0; iteration < maxIter; iteration++) {
    const old = point;
    const sci = at(old.update.map((x) => x - old.update[0]));
    // The first steps are self-consistent whatever a Newton-Raphson step would give.
    const forced = selfConsistentSteps < minScIter;
    let fNr = forced ? null : newton(old);
    point = sci;
    if (fNr) {
      const nr = at(fNr);
      const normNr = norm(nr);
      if (!(norm(sci) < (Number.isNaN(normNr) ? Infinity : normNr))) point = nr;
    }
    if (point === sci) selfConsistentSteps++;
    else newtonSteps++;
    const change = (a: number[], b: number[]): number => {
      let largest = 0;
      for (let k = 1; k < K; k++) {
        const div = Math.abs(point.f[k]) < Math.min(1e-8, tol) ? 1 : Math.abs(point.f[k]);
        const x = Math.abs(a[k] - b[k]) / div;
        if (!(x <= largest)) largest = x;
      }
      return largest;
    };
    const maxDelta = change(point.f, old.f);
    if (Number.isNaN(maxDelta)) return { f: point.f, converged: false, iterations: iteration + 1, newtonSteps, selfConsistentSteps };
    if (maxDelta < tol) {
      if (forced) fNr = newton(old);
      // Without a Newton-Raphson step there is nothing to compare the self-consistent step with.
      if (!fNr || change(sci.f, fNr) < Math.sqrt(tol)) return { f: point.f, converged: true, iterations: iteration + 1, newtonSteps, selfConsistentSteps };
    }
  }
  return { f: point.f, converged: false, iterations: maxIter, newtonSteps, selfConsistentSteps };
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
  let weights: Weights | null = null;
  if (sampled.length === 1) {
    f[sampled[0]] = 0;
  } else {
    const start = sampled.map((k) => f[k] - f[sampled[0]]);
    weights = new Weights(data.u, data.nK, sampled, start);
    const solved = adaptive(weights, sampled.map((k) => data.nK[k]), start, tol, maxIter);
    for (const [i, k] of sampled.entries()) f[k] = solved.f[i];
    ({ converged, iterations, newtonSteps, selfConsistentSteps } = solved);
    if (!converged) warnings.push(`MBAR did not converge to a relative change of ${tol} in ${iterations} steps; the free energies may be off.`);
  }

  // One self-consistent step over all states, as pymbar takes it. It also gives the free energies of the states without samples.
  if (!weights || sampled.length < K) weights = new Weights(data.u, data.nK, data.states.map((_, k) => k), f);
  const { update } = weights.evaluate(f);
  for (let k = 0; k < K; k++) f[k] = update[k] - update[0];

  // The weights of a sample add up to 1 over the samples of all states by construction; those of
  // a state add up to 1 at the solution (pymbar `check_w_normalized`, tolerance 1e-4).
  const { wtw, columnSums } = weights.gram(f);
  const badColumn = columnSums.findIndex((s) => !(Math.abs(s - 1) <= 1e-4));
  if (badColumn >= 0) throw new Error(`MBAR: the weights of state ${badColumn + 1} add up to ${columnSums[badColumn]} instead of 1. This usually means the free energies are not converged.`);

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
