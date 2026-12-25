import { compareLambda, sameLambda, type AlchemData, type ReducedPotentials, type TiGroup } from "./types";

function formatLambda(v: readonly number[]): string {
  return `(${v.join(", ")})`;
}

function checkSameRun(windows: AlchemData[]): void {
  if (windows.length === 0) throw new Error("No files were given.");
  const first = windows[0];
  for (const [i, w] of windows.entries()) {
    if (w.lambdaNames.length !== first.lambdaNames.length || w.lambdaNames.some((name, k) => name !== first.lambdaNames[k])) {
      throw new Error(`File ${i + 1} has the λ components (${w.lambdaNames.join(", ")}) but file 1 has (${first.lambdaNames.join(", ")}). Files of one transformation must share them.`);
    }
    if (w.temperature !== first.temperature) {
      throw new Error(`File ${i + 1} is at ${w.temperature} K but file 1 is at ${first.temperature} K. Files of one transformation must share the temperature.`);
    }
  }
}

/**
 * Gathers the dH/dλ samples of the files of one transformation by state, for thermodynamic
 * integration. States are ordered as tuples of λ (by the first component, then the second, ...),
 * as a pandas group-by orders them in alchemlyb.
 */
export function toTiGroups(windows: AlchemData[]): TiGroup[] {
  checkSameRun(windows);
  const nComponents = windows[0].lambdaNames.length;
  const parts: { lambda: number[]; chunks: number[][][] }[] = [];
  for (const [fileIndex, w] of windows.entries()) {
    if (w.dhdl.length !== nComponents) throw new Error(`File ${fileIndex + 1} has ${w.dhdl.length} dH/dλ columns for ${nComponents} λ components; thermodynamic integration needs one per component.`);
    const perState: number[][][] = w.sampledStates.map(() => Array.from({ length: nComponents }, () => [] as number[]));
    for (let i = 0; i < w.time.length; i++) {
      const target = perState[w.stateIndex[i]];
      for (let c = 0; c < nComponents; c++) target[c].push(w.dhdl[c][i]);
    }
    for (const [s, lambda] of w.sampledStates.entries()) {
      if (perState[s][0].length === 0) continue;
      let part = parts.find((p) => sameLambda(p.lambda, lambda));
      if (!part) parts.push((part = { lambda, chunks: [] }));
      part.chunks.push(perState[s]);
    }
  }
  parts.sort((a, b) => compareLambda(a.lambda, b.lambda));
  return parts.map((p) => ({
    lambda: p.lambda,
    dhdl: Array.from({ length: nComponents }, (_, c) => Float64Array.from(p.chunks.flatMap((chunk) => chunk[c]))),
  }));
}

/**
 * Gathers the reduced potentials of the files of one transformation for BAR and MBAR. The states
 * are the ΔH columns, which must be the same in every file; samples are ordered by the state they
 * were drawn from, and every sample must come from one of those states.
 */
export function toReducedPotentials(windows: AlchemData[]): ReducedPotentials {
  checkSameRun(windows);
  const states = windows[0].evalStates;
  if (states.length === 0) throw new Error("File 1 has no ΔH columns (energies at the other states); BAR and MBAR need them. In GROMACS they are written when calc-lambda-neighbors is set.");
  for (const [i, w] of windows.entries()) {
    if (w.evalStates.length !== states.length || w.evalStates.some((s, k) => !sameLambda(s, states[k]))) {
      throw new Error(`File ${i + 1} has energies at ${w.evalStates.length} states that differ from the ${states.length} states of file 1. Files of one transformation must list the same states.`);
    }
  }
  const K = states.length;
  // Which column every sample belongs to; -1 is not allowed.
  const picks: { file: number; row: number }[][] = Array.from({ length: K }, () => []);
  for (const [f, w] of windows.entries()) {
    const columnOfState = w.sampledStates.map((s) => states.findIndex((t) => sameLambda(s, t)));
    for (let i = 0; i < w.time.length; i++) {
      const k = columnOfState[w.stateIndex[i]];
      if (k < 0) throw new Error(`File ${f + 1} was sampled at λ = ${formatLambda(w.sampledStates[w.stateIndex[i]])}, which is not one of the states the energies were evaluated at.`);
      picks[k].push({ file: f, row: i });
    }
  }
  const nK = picks.map((p) => p.length);
  const N = nK.reduce((a, b) => a + b, 0);
  const u = Array.from({ length: K }, () => new Float64Array(N));
  let n = 0;
  for (const list of picks) {
    for (const { file, row } of list) {
      const w = windows[file];
      for (let k = 0; k < K; k++) u[k][n] = w.uNk[k][row];
      n++;
    }
  }
  return { lambdaNames: windows[0].lambdaNames, states, u, nK };
}
