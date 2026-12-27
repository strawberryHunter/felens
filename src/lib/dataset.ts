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
  const parts: { lambda: number[]; chunks: { file: AlchemData; state: number; rows: number }[] }[] = [];
  for (const [fileIndex, w] of windows.entries()) {
    if (w.dhdl.length !== nComponents) throw new Error(`File ${fileIndex + 1} has ${w.dhdl.length} dH/dλ columns for ${nComponents} λ components; thermodynamic integration needs one per component.`);
    const rows = new Array<number>(w.sampledStates.length).fill(0);
    for (let i = 0; i < w.time.length; i++) rows[w.stateIndex[i]]++;
    for (const [state, lambda] of w.sampledStates.entries()) {
      if (rows[state] === 0) continue;
      let part = parts.find((p) => sameLambda(p.lambda, lambda));
      if (!part) parts.push((part = { lambda, chunks: [] }));
      part.chunks.push({ file: w, state, rows: rows[state] });
    }
  }
  parts.sort((a, b) => compareLambda(a.lambda, b.lambda));
  return parts.map(({ lambda, chunks }) => {
    // The usual case, one file per state, needs no copy.
    if (chunks.length === 1 && chunks[0].rows === chunks[0].file.time.length) return { lambda, dhdl: chunks[0].file.dhdl };
    const total = chunks.reduce((n, chunk) => n + chunk.rows, 0);
    const dhdl = Array.from({ length: nComponents }, () => new Float64Array(total));
    let n = 0;
    for (const { file, state } of chunks) {
      for (let i = 0; i < file.time.length; i++) {
        if (file.stateIndex[i] !== state) continue;
        for (let c = 0; c < nComponents; c++) dhdl[c][n] = file.dhdl[c][i];
        n++;
      }
    }
    return { lambda, dhdl };
  });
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
  // Which of the states every sample was drawn from; it must be one of them.
  const columnOfState = windows.map((w) => w.sampledStates.map((s) => states.findIndex((t) => sameLambda(s, t))));
  const nK = new Array<number>(K).fill(0);
  for (const [f, w] of windows.entries()) {
    for (let i = 0; i < w.time.length; i++) {
      const k = columnOfState[f][w.stateIndex[i]];
      if (k < 0) throw new Error(`File ${f + 1} was sampled at λ = ${formatLambda(w.sampledStates[w.stateIndex[i]])}, which is not one of the states the energies were evaluated at.`);
      nK[k]++;
    }
  }
  const N = nK.reduce((a, b) => a + b, 0);
  const u = Array.from({ length: K }, () => new Float64Array(N));
  // Where the next sample of every state goes.
  const next = nK.map((_, k) => nK.slice(0, k).reduce((a, b) => a + b, 0));
  for (const [f, w] of windows.entries()) {
    const place = new Uint32Array(w.time.length);
    for (let i = 0; i < place.length; i++) place[i] = next[columnOfState[f][w.stateIndex[i]]]++;
    for (let k = 0; k < K; k++) {
      const from = w.uNk[k];
      const to = u[k];
      for (let i = 0; i < place.length; i++) to[place[i]] = from[i];
    }
  }
  return { lambdaNames: windows[0].lambdaNames, states, u, nK };
}
