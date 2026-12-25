import { barEstimate } from "./bar";
import { toReducedPotentials, toTiGroups } from "./dataset";
import { mbarEstimate } from "./mbar";
import { takeRows } from "./preprocess";
import { tiEstimate } from "./ti";
import type { AlchemData } from "./types";

export type EstimatorName = "TI" | "BAR" | "MBAR";

export interface EndToEnd {
  /** Free energy difference between the first and the last state that have samples, in kT. */
  deltaF: number;
  /** Its standard error in kT. NaN for BAR over more than one step (the errors of the steps are correlated). */
  dDeltaF: number;
  /** MBAR only: the free energies of all states (kT), a good starting point for a related fit. */
  f?: number[];
}

/**
 * The free energy difference over the whole path of one transformation by one estimator.
 * For TI and BAR this is from the first to the last state of the result; for MBAR from the first
 * to the last state that has samples (states without samples are extrapolations).
 */
export function endToEnd(windows: AlchemData[], estimator: EstimatorName, initialF?: number[]): EndToEnd {
  if (estimator === "TI") {
    const ti = tiEstimate(toTiGroups(windows));
    const last = ti.states.length - 1;
    return { deltaF: ti.deltaF[0][last], dDeltaF: ti.dDeltaF[0][last] };
  }
  const data = toReducedPotentials(windows);
  if (estimator === "BAR") {
    const result = barEstimate(data);
    const last = result.states.length - 1;
    return { deltaF: result.deltaF[0][last], dDeltaF: result.dDeltaF[0][last] };
  }
  const result = mbarEstimate(data, initialF ? { initialF } : {});
  const sampled = data.nK.map((n, k) => (n > 0 ? k : -1)).filter((k) => k >= 0);
  const first = sampled[0];
  const last = sampled[sampled.length - 1];
  return { deltaF: result.deltaF[first][last], dDeltaF: result.dDeltaF[first][last], f: result.f };
}

export interface ConvergencePoint {
  /** Fraction of every window that was used: 0.1, 0.2, ..., 1. */
  fraction: number;
  /** ΔF from the first part of every window, in kT, and its standard error. */
  forward: number;
  forwardError: number;
  /** ΔF from the last part of every window, in kT, and its standard error. */
  backward: number;
  backwardError: number;
}

/**
 * Forward and backward convergence (Klimovich, Shirts and Mobley 2015), as
 * `alchemlyb.convergence.forward_backward_convergence`: the free energy difference from the
 * first 10 %, 20 %, ... of every window and from the last 10 %, 20 %, ... A converged run gives
 * forward and backward values that agree within their errors well before 100 %.
 *
 * As in alchemlyb the forward part of a window of n rows has floor(n / num) * i rows and the
 * backward part ceil(n / num) * i rows. Not ported: alchemlyb replaces an MBAR error above 3 kT
 * by a bootstrap error; here the analytical error is always given.
 */
export function forwardBackward(windows: AlchemData[], estimator: EstimatorName, num = 10): ConvergencePoint[] {
  if (!Number.isInteger(num) || num < 1) throw new Error(`The number of fractions must be a positive whole number, got ${num}.`);
  for (const [i, w] of windows.entries()) {
    const states = new Set(w.stateIndex);
    if (states.size > 1) throw new Error(`File ${i + 1} holds samples of ${states.size} states (expanded ensemble); the convergence analysis needs one state per file.`);
    if (w.time.length < num) throw new Error(`File ${i + 1} has ${w.time.length} rows, fewer than the ${num} fractions asked for.`);
  }
  const range = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => from + k);
  let initialF: number[] | undefined;
  const estimate = (parts: AlchemData[]): EndToEnd => {
    const result = endToEnd(parts, estimator, initialF);
    if (result.f) initialF = result.f;
    return result;
  };
  const forward: EndToEnd[] = [];
  for (let i = 1; i <= num; i++) {
    forward.push(estimate(windows.map((w) => takeRows(w, range(0, Math.floor(w.time.length / num) * i)))));
  }
  const backward: EndToEnd[] = [];
  for (let i = 1; i <= num; i++) {
    backward.push(
      estimate(
        windows.map((w) => {
          const n = w.time.length;
          return takeRows(w, range(Math.max(0, n - Math.ceil(n / num) * i), n));
        }),
      ),
    );
  }
  return forward.map((f, k) => ({
    fraction: (k + 1) / num,
    forward: f.deltaF,
    forwardError: estimator === "BAR" ? Number.NaN : f.dDeltaF,
    backward: backward[k].deltaF,
    backwardError: estimator === "BAR" ? Number.NaN : backward[k].dDeltaF,
  }));
}
