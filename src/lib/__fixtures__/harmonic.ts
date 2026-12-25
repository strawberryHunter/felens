import type { ReducedPotentials } from "../types";

/** Small seeded generator (mulberry32) so that the tests draw the same numbers every run. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal numbers by Box-Muller. */
export function seededNormal(seed: number): () => number {
  const uniform = seededRandom(seed);
  return () => {
    const u1 = Math.max(uniform(), 1e-300);
    const u2 = uniform();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
}

export interface HarmonicState {
  /** Spring constant in kT per unit length squared. */
  k: number;
  /** Position of the minimum. */
  x0: number;
}

/**
 * Samples of one-dimensional harmonic oscillators u_k(x) = k (x - x0)^2 / 2 (in kT), the test
 * system of pymbar. The exact reduced free energy is f_k = -ln sqrt(2 pi / k), so the exact
 * difference between two states is ln(k_j / k_i) / 2 whatever the minima are.
 */
export function harmonicOscillators(states: HarmonicState[], samplesPerState: number[], seed: number): ReducedPotentials {
  const normal = seededNormal(seed);
  const xs: number[] = [];
  for (const [i, s] of states.entries()) for (let n = 0; n < samplesPerState[i]; n++) xs.push(s.x0 + normal() / Math.sqrt(s.k));
  return {
    lambdaNames: ["state"],
    states: states.map((_, i) => [i]),
    u: states.map((s) => Float64Array.from(xs, (x) => (s.k * (x - s.x0) * (x - s.x0)) / 2)),
    nK: samplesPerState.slice(),
  };
}

export function exactHarmonicDeltaF(states: HarmonicState[], i: number, j: number): number {
  return Math.log(states[j].k / states[i].k) / 2;
}
