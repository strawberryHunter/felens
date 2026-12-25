import { meanAndSem2, zeros } from "./numeric";
import type { FreeEnergyMatrix, TiGroup } from "./types";

export interface TiResult extends FreeEnergyMatrix {
  /** Mean dH/dλ of every state and λ component: means[state][component], in kT per unit λ. */
  means: number[][];
  /** Squared standard error of those means (samples taken as independent). */
  sem2: number[][];
}

/**
 * Thermodynamic integration with the trapezoid rule, as `alchemlyb.estimators.TI`
 * (alchemlyb 2.5.0, BSD-3-Clause). `groups` holds the dH/dλ samples (kT per unit λ) of every
 * state, ordered along the path. Between neighbours i and i+1 the free energy difference is
 * sum over components of Δλ (mean_i + mean_i+1) / 2; the error treats the means as independent,
 * each with its standard error (so correlated samples must be thinned before).
 */
export function tiEstimate(groups: TiGroup[]): TiResult {
  const K = groups.length;
  if (K === 0) throw new Error("Thermodynamic integration needs at least one state.");
  const L = groups[0].lambda.length;
  const means = zeros(K, L);
  const sem2 = zeros(K, L);
  for (const [i, g] of groups.entries()) {
    if (g.lambda.length !== L || g.dhdl.length !== L) throw new Error(`State ${i + 1} has ${g.lambda.length} λ values and ${g.dhdl.length} dH/dλ columns; ${L} of each were expected.`);
    for (let c = 0; c < L; c++) {
      const stats = meanAndSem2(g.dhdl[c]);
      means[i][c] = stats.mean;
      sem2[i][c] = stats.sem2;
    }
  }

  // Δλ between neighbours and the trapezoid for each step.
  const dl: number[][] = [];
  const deltas: number[] = [];
  for (let i = 0; i < K - 1; i++) {
    const step = groups[i + 1].lambda.map((x, c) => x - groups[i].lambda[c]);
    dl.push(step);
    let sum = 0;
    for (let c = 0; c < L; c++) sum += (step[c] * (means[i][c] + means[i + 1][c])) / 2;
    deltas.push(sum);
  }

  const delta = zeros(K, K);
  const variance = zeros(K, K);
  for (let j = 0; j < K - 1; j++) {
    for (let i = 0; i < K - 1 - j; i++) {
      // From state i to state i + j + 1.
      let total = deltas[i];
      for (let s = i + 1; s < i + j + 1; s++) total += deltas[s];
      // Every mean on the way has the weight (Δλ before it + Δλ after it) / 2.
      let v = 0;
      for (let r = 0; r <= j + 1; r++) {
        for (let c = 0; c < L; c++) {
          const before = r === 0 ? 0 : dl[i + r - 1][c];
          const after = r === j + 1 ? 0 : dl[i + r][c];
          const w = before + after;
          v += (w * w * sem2[i + r][c]) / 4;
        }
      }
      delta[i][i + j + 1] = total;
      variance[i][i + j + 1] = v;
    }
  }
  const deltaF = zeros(K, K);
  const dDeltaF = zeros(K, K);
  for (let i = 0; i < K; i++) {
    for (let j = 0; j < K; j++) {
      deltaF[i][j] = delta[i][j] - delta[j][i];
      dDeltaF[i][j] = Math.sqrt(variance[i][j] + variance[j][i]);
    }
  }
  return { states: groups.map((g) => g.lambda), deltaF, dDeltaF, means, sem2 };
}
