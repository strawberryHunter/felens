import { sameLambda, type AlchemData } from "./types";

/**
 * Thinning of correlated samples before the estimators, which all take their samples as
 * independent. The steps follow `alchemlyb.preprocessing` (alchemlyb 2.5.0, BSD-3-Clause) and the
 * time-series functions of pymbar 4.0.3 (MIT) that it calls: `decorrelate` here is
 * `decorrelate_dhdl` / `decorrelate_u_nk` there.
 */

/** Raised when a series is constant, so that its correlation time is not defined. */
export class ConstantSeriesError extends Error {
  constructor() {
    super("The series is constant, so its statistical inefficiency is not defined.");
    this.name = "ConstantSeriesError";
  }
}

/**
 * Statistical inefficiency g = 1 + 2 Σ (1 - t/N) C(t) of the samples a[start..end): the number
 * of correlated samples that are worth one independent sample (pymbar `statistical_inefficiency`).
 * The sum stops at the first lag above 3 where the autocorrelation C(t) is not positive. With
 * `fast` the lag grows in increasing steps, which is quicker and slightly less exact.
 */
export function statisticalInefficiency(a: ArrayLike<number>, fast = false, start = 0, end = a.length): number {
  const N = end - start;
  if (N < 1) throw new Error("statisticalInefficiency needs at least one sample.");
  let mean = 0;
  for (let i = start; i < end; i++) mean += a[i];
  mean /= N;
  const d = new Float64Array(N);
  let sigma2 = 0;
  for (let i = 0; i < N; i++) {
    d[i] = a[start + i] - mean;
    sigma2 += d[i] * d[i];
  }
  sigma2 /= N;
  if (sigma2 === 0) throw new ConstantSeriesError();
  if (!Number.isFinite(sigma2)) throw new Error("statisticalInefficiency: the series has values that are not finite numbers.");
  let g = 1;
  let t = 1;
  let increment = 1;
  while (t < N - 1) {
    let sum = 0;
    for (let i = 0; i < N - t; i++) sum += 2 * d[i] * d[i + t];
    const C = sum / (2 * (N - t) * sigma2);
    if (C <= 0 && t > 3) break;
    g += 2 * C * (1 - t / N) * increment;
    t += increment;
    if (fast) increment += 1;
  }
  return g < 1 ? 1 : g;
}

export interface Equilibration {
  /** Index of the first sample of the production part. */
  start: number;
  /** Statistical inefficiency of the production part (stored in single precision, as pymbar does). */
  g: number;
  /** Number of independent samples in the production part. */
  nEff: number;
}

/**
 * Automated equilibration detection (Chodera 2016), pymbar `detect_equilibration` with its
 * defaults: every sample is tried as the start of production, and the start that leaves the
 * most independent samples wins.
 */
export function detectEquilibration(a: ArrayLike<number>): Equilibration {
  const T = a.length;
  if (T < 2) return { start: 0, g: 1, nEff: 1 };
  let constant = true;
  for (let i = 1; i < T; i++) {
    if (a[i] !== a[0]) {
      constant = false;
      break;
    }
  }
  if (constant) return { start: 0, g: 1, nEff: 1 };
  let best = -Infinity;
  let bestT = 0;
  let bestG = 1;
  for (let t = 0; t < T - 1; t++) {
    let g: number;
    try {
      g = Math.fround(statisticalInefficiency(a, true, t, T));
    } catch (error) {
      if (!(error instanceof ConstantSeriesError)) throw error;
      g = Math.fround(T - t + 1); // pymbar: a constant tail counts as a single sample
    }
    const nEff = Math.fround((T - t + 1) / g);
    if (nEff > best) {
      best = nEff;
      bestT = t;
      bestG = g;
    }
  }
  return { start: bestT, g: bestG, nEff: best };
}

/** Rounds half to even, as Python's `round`. */
function roundHalfEven(x: number): number {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff < 0.5) return floor;
  if (diff > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

/**
 * Indices of samples that are about g apart (pymbar `subsample_correlated_data`). Conservative:
 * every ceil(g)-th sample. Otherwise the samples nearest to 0, g, 2g, ...; g is then taken in
 * single precision, as it arrives from pymbar's equilibration detection.
 */
export function subsampleIndices(length: number, g: number, conservative: boolean): number[] {
  if (!(g >= 1)) throw new Error(`The statistical inefficiency must be at least 1, got ${g}.`);
  const indices: number[] = [];
  if (conservative) {
    const stride = Math.ceil(g);
    for (let i = 0; i < length; i += stride) indices.push(i);
    return indices;
  }
  for (let n = 0; ; n++) {
    const t = roundHalfEven(Math.fround(n * g));
    if (!(t < length)) break;
    if (n === 0 || t !== indices[indices.length - 1]) indices.push(t);
  }
  return indices;
}

/** The series alchemlyb uses for dH/dλ: the sum over the λ components, in kT per unit λ. */
export function dhdlSeries(w: AlchemData): Float64Array {
  if (w.dhdl.length === 0) throw new Error("The file has no dH/dλ columns.");
  const out = new Float64Array(w.time.length);
  for (const column of w.dhdl) for (let i = 0; i < out.length; i++) out[i] += column[i];
  return out;
}

/**
 * The series alchemlyb uses for the potentials (kT). "dE": the energy at the next state minus
 * the energy at the state of the window (the previous state for the last window). "all": the sum
 * over all states. The state of the window is that of its first row.
 */
export function uNkSeries(w: AlchemData, method: "dE" | "all" = "dE"): Float64Array {
  if (w.uNk.length === 0) throw new Error("The file has no ΔH columns (energies at the other states).");
  const n = w.time.length;
  const out = new Float64Array(n);
  if (method === "all") {
    for (const column of w.uNk) for (let i = 0; i < n; i++) out[i] += column[i];
    return out;
  }
  const own = w.sampledStates[w.stateIndex[0]];
  const index = w.evalStates.findIndex((s) => sameLambda(s, own));
  if (index < 0) throw new Error(`The file was sampled at λ = (${own.join(", ")}), which is not one of the states its energies were evaluated at.`);
  const other = index + 1 < w.uNk.length ? index + 1 : index - 1;
  if (other < 0) throw new Error("The file has energies at a single state; the energy difference to a neighbour needs two.");
  for (let i = 0; i < n; i++) out[i] = w.uNk[other][i] - w.uNk[index][i];
  return out;
}

/** A copy of the window with only the given rows, in the given order. */
export function takeRows(w: AlchemData, rows: ArrayLike<number>): AlchemData {
  const pick = (source: Float64Array) => {
    const out = new Float64Array(rows.length);
    for (let i = 0; i < rows.length; i++) out[i] = source[rows[i]];
    return out;
  };
  const stateIndex = new Int32Array(rows.length);
  for (let i = 0; i < rows.length; i++) stateIndex[i] = w.stateIndex[rows[i]];
  return { ...w, time: pick(w.time), stateIndex, dhdl: w.dhdl.map(pick), uNk: w.uNk.map(pick), notes: [...w.notes] };
}

/**
 * Rows in the order alchemlyb prepares them: of rows with the same time only the first is kept,
 * and the rows are sorted by time when they are not already.
 */
export function timeOrder(time: ArrayLike<number>): { rows: number[]; duplicates: number; sorted: boolean } {
  let rows: number[] = Array.from({ length: time.length }, (_, i) => i);
  const seen = new Set<number>();
  const unique = rows.filter((i) => (seen.has(time[i]) ? false : (seen.add(time[i]), true)));
  const duplicates = rows.length - unique.length;
  rows = unique;
  let sorted = false;
  for (let i = 1; i < rows.length; i++) {
    if (time[rows[i]] < time[rows[i - 1]]) {
      sorted = true;
      break;
    }
  }
  if (sorted) rows = rows.slice().sort((a, b) => time[a] - time[b]);
  return { rows, duplicates, sorted };
}

export interface DecorrelateOptions {
  /** Find the start of the equilibrated part first and drop what is before it (off in alchemlyb's default). */
  removeBurnin?: boolean;
  /** Series for the potentials: "dE" (default) or "all". Not used for dH/dλ. */
  method?: "dE" | "all";
}

export interface Decorrelated {
  /** The window with the rows that were kept. */
  data: AlchemData;
  /** Statistical inefficiency of the series: correlated samples per independent sample. */
  g: number;
  /** Rows dropped at the start as not equilibrated (0 without `removeBurnin`). */
  burnin: number;
  /** Rows before thinning (after repeated times were dropped). */
  total: number;
  /** Rows kept. */
  kept: number;
}

/**
 * Thins one window to independent samples. `kind` chooses the series the correlation is measured
 * on: "dhdl" for thermodynamic integration, "uNk" for BAR and MBAR. Without `removeBurnin` every
 * ceil(g)-th row is kept; with it, the rows from the detected start that are about g apart.
 */
export function decorrelate(w: AlchemData, kind: "dhdl" | "uNk", options: DecorrelateOptions = {}): Decorrelated {
  const order = timeOrder(w.time);
  const ordered = order.duplicates > 0 || order.sorted ? takeRows(w, order.rows) : w;
  const notes: string[] = [];
  if (order.duplicates > 0) notes.push(`${order.duplicates} ${order.duplicates === 1 ? "row repeats" : "rows repeat"} an earlier time and ${order.duplicates === 1 ? "was" : "were"} dropped.`);
  if (order.sorted) notes.push("The rows were not in order of time and were sorted.");
  const series = kind === "dhdl" ? dhdlSeries(ordered) : uNkSeries(ordered, options.method ?? "dE");
  const total = series.length;
  let rows: number[];
  let g: number;
  let burnin = 0;
  try {
    if (options.removeBurnin) {
      const eq = detectEquilibration(series);
      g = eq.g;
      burnin = eq.start;
      rows = subsampleIndices(total - burnin, g, false).map((i) => i + burnin);
    } else {
      g = statisticalInefficiency(series);
      rows = subsampleIndices(total, g, true);
    }
  } catch (error) {
    if (!(error instanceof ConstantSeriesError)) throw error;
    // alchemlyb stops here; a constant series carries no correlation to measure, so all rows stay.
    g = 1;
    rows = Array.from({ length: total }, (_, i) => i);
    notes.push("The series used to measure the correlation is constant; all rows were kept.");
  }
  const data = takeRows(ordered, rows);
  data.notes.push(...notes);
  return { data, g, burnin, total, kept: rows.length };
}
