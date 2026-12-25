import { logSumExp, zeros } from "./numeric";
import type { FreeEnergyMatrix, ReducedPotentials } from "./types";

/**
 * Bennett acceptance ratio. The functions here follow `pymbar.other_estimators` (pymbar 4.0.3,
 * MIT) step by step, and `barEstimate` follows `alchemlyb.estimators.BAR` (alchemlyb 2.5.0,
 * BSD-3-Clause), so that the same input gives the same numbers. All energies are in kT.
 */

export interface BarOptions {
  /** Largest number of false-position steps. alchemlyb uses 10000. */
  maximumIterations?: number;
  /** The iteration stops when the relative change of ΔF is below this. alchemlyb uses 1e-7. */
  relativeTolerance?: number;
}

export interface BarPair {
  /** Free energy difference, in kT. */
  deltaF: number;
  /** Its standard error (Bennett's asymptotic variance), in kT. */
  dDeltaF: number;
  /** False-position steps that were taken. */
  iterations: number;
  /** Set when the result should not be trusted. */
  warning?: string;
}

/** Free energy difference by exponential averaging of the forward work (Zwanzig), in kT. */
export function expDeltaF(w: ArrayLike<number>): number {
  const neg = new Float64Array(w.length);
  for (let i = 0; i < w.length; i++) neg[i] = -w[i];
  return -(logSumExp(neg) - Math.log(w.length));
}

/**
 * The function whose zero is the BAR free energy difference: log of the ratio of the two sums
 * of Fermi functions at the trial value `deltaF` (pymbar `bar_zero`).
 */
export function barZero(wF: ArrayLike<number>, wR: ArrayLike<number>, deltaF: number): number {
  const M = Math.log(wF.length / wR.length);
  const logF = new Float64Array(wF.length);
  for (let i = 0; i < wF.length; i++) {
    const arg = M + wF[i] - deltaF;
    const max = arg > 0 ? arg : 0;
    logF[i] = -max - Math.log(Math.exp(-max) + Math.exp(arg - max));
  }
  const logR = new Float64Array(wR.length);
  for (let i = 0; i < wR.length; i++) {
    const arg = -(M - wR[i] - deltaF);
    const max = arg > 0 ? arg : 0;
    logR[i] = -max - Math.log(Math.exp(-max) + Math.exp(arg - max));
  }
  return logSumExp(logF) - logSumExp(logR);
}

/**
 * BAR between two states (pymbar `bar` with method "false-position" and the "BAR" uncertainty).
 * `wF` is the forward work of the samples of the first state (u_second - u_first), `wR` the
 * reverse work of the samples of the second state (u_first - u_second), both in kT.
 */
export function bar(wF: ArrayLike<number>, wR: ArrayLike<number>, options: BarOptions = {}): BarPair {
  const maximumIterations = options.maximumIterations ?? 10000;
  const relativeTolerance = options.relativeTolerance ?? 1e-7;
  if (wF.length === 0 || wR.length === 0) throw new Error(`BAR needs samples from both states, got ${wF.length} and ${wR.length}.`);

  // Bracket the zero with the two exponential-averaging estimates.
  let upper = expDeltaF(wF);
  let lower = -expDeltaF(wR);
  let fUpper = barZero(wF, wR, upper);
  let fLower = barZero(wF, wR, lower);
  if (Number.isNaN(fUpper) || Number.isNaN(fLower)) {
    return { deltaF: 0, dDeltaF: 0, iterations: 0, warning: "BAR could not be evaluated for this pair of states (poor overlap or values that are not numbers); the difference was set to 0, as pymbar does." };
  }
  while (fUpper * fLower > 0) {
    const mid = (upper + lower) / 2;
    upper = upper - Math.max(Math.abs(upper - mid), 0.1);
    lower = lower + Math.max(Math.abs(lower - mid), 0.1);
    fUpper = barZero(wF, wR, upper);
    fLower = barZero(wF, wR, lower);
    if (Number.isNaN(fUpper) || Number.isNaN(fLower)) throw new Error("BAR: the bracket of the free energy difference could not be widened (the function is not a number).");
  }

  let deltaF = 0;
  let iteration = 0;
  let converged = false;
  for (; iteration <= maximumIterations; iteration++) {
    const old = deltaF;
    let fNew: number;
    if (lower === 0 && upper === 0) {
      deltaF = 0;
      fNew = 0;
    } else {
      deltaF = upper - (fUpper * (upper - lower)) / (fUpper - fLower);
      fNew = barZero(wF, wR, deltaF);
    }
    if (fNew === 0) {
      converged = true;
      break;
    }
    if (deltaF === 0) {
      converged = true;
      break;
    }
    const relativeChange = Math.abs((deltaF - old) / deltaF);
    if (iteration > 0 && relativeChange < relativeTolerance) {
      converged = true;
      break;
    }
    if (fUpper * fNew < 0) {
      lower = deltaF;
      fLower = fNew;
    } else if (fLower * fNew <= 0) {
      upper = deltaF;
      fUpper = fNew;
    } else {
      throw new Error("BAR: cannot determine a bound on the free energy difference.");
    }
  }
  if (!converged) throw new Error(`BAR did not converge to a relative change of ${relativeTolerance} in ${maximumIterations} iterations.`);

  // Bennett's asymptotic variance (eq. 10a of Bennett 1976, in the corrected form pymbar uses).
  const nF = wF.length;
  const nR = wR.length;
  const C = Math.log(nF / nR) - deltaF;
  const moments = (w: ArrayLike<number>, shift: number): { first: number; second: number } => {
    let max = -Infinity;
    for (let i = 0; i < w.length; i++) if (w[i] + shift > max) max = w[i] + shift;
    const logFermi = new Float64Array(w.length);
    const twice = new Float64Array(w.length);
    for (let i = 0; i < w.length; i++) {
      logFermi[i] = -Math.log(Math.exp(-max) + Math.exp(w[i] + shift - max));
      twice[i] = 2 * logFermi[i];
    }
    return {
      first: Math.exp(logSumExp(logFermi) - max) / w.length,
      second: Math.exp(logSumExp(twice) - 2 * max) / w.length,
    };
  };
  const f = moments(wF, C);
  const r = moments(wR, -C);
  const nrat = (nF + nR) / (nF * nR);
  const variance = f.second / (f.first * f.first) / nF + r.second / (r.first * r.first) / nR - nrat;
  return { deltaF, dDeltaF: Math.sqrt(variance), iterations: iteration };
}

export interface BarResult extends FreeEnergyMatrix {
  /** One entry per neighbouring pair of states. */
  pairs: BarPair[];
}

/**
 * BAR along the path of states (alchemlyb `BAR`): neighbours k and k+1 are compared with the
 * samples drawn from each of them. Differences between states further apart are sums of the
 * steps; their errors are not known (the errors of the steps are correlated) and are NaN.
 */
export function barEstimate(data: ReducedPotentials, options: BarOptions = {}): BarResult {
  const K = data.states.length;
  const offsets: number[] = [0];
  for (let k = 0; k < K; k++) offsets.push(offsets[k] + data.nK[k]);
  // States with samples must be neighbours in the list of states.
  const sampled = data.nK.map((n, k) => (n > 0 ? k : -1)).filter((k) => k >= 0);
  if (sampled.length === 0) throw new Error("BAR needs samples; none of the states has any.");
  for (let i = 1; i < sampled.length; i++) {
    if (sampled[i] !== sampled[i - 1] + 1) throw new Error(`BAR compares neighbouring states, but state ${sampled[i - 1] + 2} of ${K} has no samples while states ${sampled[i - 1] + 1} and ${sampled[i] + 1} have. Add the missing files or use MBAR.`);
  }
  const pairs: BarPair[] = [];
  for (let i = 0; i < sampled.length - 1; i++) {
    const k = sampled[i];
    const l = k + 1;
    const wF = new Float64Array(data.nK[k]);
    for (let n = 0; n < wF.length; n++) wF[n] = data.u[l][offsets[k] + n] - data.u[k][offsets[k] + n];
    const wR = new Float64Array(data.nK[l]);
    for (let n = 0; n < wR.length; n++) wR[n] = data.u[k][offsets[l] + n] - data.u[l][offsets[l] + n];
    pairs.push(bar(wF, wR, options));
  }
  const S = sampled.length;
  const delta = zeros(S, S);
  const variance = zeros(S, S);
  for (let j = 0; j < S - 1; j++) {
    for (let i = 0; i < S - 1 - j; i++) {
      let total = 0;
      for (let s = i; s <= i + j; s++) total += pairs[s].deltaF;
      delta[i][i + j + 1] = total;
      variance[i][i + j + 1] = j === 0 ? pairs[i].dDeltaF * pairs[i].dDeltaF : NaN;
    }
  }
  const deltaF = zeros(S, S);
  const dDeltaF = zeros(S, S);
  for (let i = 0; i < S; i++) {
    for (let j = 0; j < S; j++) {
      deltaF[i][j] = delta[i][j] - delta[j][i];
      dDeltaF[i][j] = Math.sqrt(variance[i][j] + variance[j][i]);
    }
  }
  return { states: sampled.map((k) => data.states[k]), deltaF, dDeltaF, pairs };
}
