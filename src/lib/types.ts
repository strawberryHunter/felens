/**
 * Data of one alchemical output file. All energies are reduced: divided by kT at `temperature`,
 * so dH/dλ is in kT per unit λ and the potentials are in kT.
 */
export interface AlchemData {
  /** Temperature in K that was used to reduce the energies. */
  temperature: number;
  /** Where the temperature came from: read in the file, or given by the caller. */
  temperatureSource: "file" | "given";
  /** Names of the λ components, e.g. ["coul", "vdw"]; "fep" when the run has a single one. */
  lambdaNames: string[];
  /** Time of every sample, in ps. */
  time: Float64Array;
  /** λ vectors of the states the samples were drawn from (one for a plain window, several for expanded ensemble). */
  sampledStates: number[][];
  /** For every sample, the index into `sampledStates` of the state it was drawn from. */
  stateIndex: Int32Array;
  /** dH/dλ per λ component: dhdl[component][sample], in kT per unit λ. Empty when the file has none. */
  dhdl: Float64Array[];
  /** λ vectors of the states at which the energy of every sample was evaluated (the ΔH columns). */
  evalStates: number[][];
  /** Reduced potential of every sample at every evaluated state: uNk[state][sample], in kT. Empty when the file has no ΔH columns. */
  uNk: Float64Array[];
  /** What was skipped or assumed while reading. */
  notes: string[];
}

/** Samples of one state for thermodynamic integration. */
export interface TiGroup {
  /** λ vector of the state. */
  lambda: number[];
  /** dhdl[component][sample], in kT per unit λ. */
  dhdl: Float64Array[];
}

/** Reduced potentials of all samples of one transformation at all its states, for BAR and MBAR. */
export interface ReducedPotentials {
  /** Names of the λ components. */
  lambdaNames: string[];
  /** λ vector of every state, in the order of the ΔH columns. */
  states: number[][];
  /** u[state][sample] in kT. Samples are ordered by the state they were drawn from. */
  u: Float64Array[];
  /** Number of samples drawn from every state; samples of state 0 come first, then state 1, ... */
  nK: number[];
}

/** Free energy differences between all pairs of states, in kT. */
export interface FreeEnergyMatrix {
  /** λ vector of every state, in the order of the rows and columns. */
  states: number[][];
  /** deltaF[i][j] = f_j - f_i, in kT. */
  deltaF: number[][];
  /** Standard error of deltaF[i][j], in kT. NaN where the estimator gives none. */
  dDeltaF: number[][];
}

/** True when two λ vectors hold the same numbers. */
export function sameLambda(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Orders λ vectors as tuples: by the first component, then the second, ... */
export function compareLambda(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}
