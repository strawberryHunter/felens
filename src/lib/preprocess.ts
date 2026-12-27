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

/** Rounding error of one operation in double precision, relative. */
const ROUNDING = 2 ** -53;
/** More than the relative rounding error of the two steps that `detectEquilibration` takes in single precision. */
const SINGLE = 2 ** -22;

/**
 * Limits for the number of independent samples (T - t + 1) / g that every start t leaves, so that
 * only the starts that can win have to be worked out one by one. The time this takes grows with the
 * number of samples, that of one start after the other with its square.
 *
 * The steps are those of `statisticalInefficiency` in its fast form. For a given lag its sums run
 * from the start to the end of the series, so those of a start follow from those of the next one.
 * The limits allow for the rounding errors of both ways. Where these leave open whether an
 * autocorrelation is positive, which decides about the lags after it, the limits say nothing: 0, and
 * T - t + 1 as g is at least 1.
 */
function independentSampleLimits(a: ArrayLike<number>): { low: Float64Array; high: Float64Array } {
  const T = a.length;
  const low = new Float64Array(T - 1);
  const high = Float64Array.from({ length: T - 1 }, (_, t) => (T - t + 1) * (1 + SINGLE));
  // The starts are taken in groups whose samples are more than half the same. Measured from the mean of
  // those common samples, the squares of the values add up to less than twice the squares of the deviations
  // from the mean of any one start: no digits are lost in the differences below.
  for (let longest = T; longest >= 2; longest = Math.floor(longest / 2)) {
    const common = Math.floor(longest / 2) + 1;
    const starts = longest - common + 1;
    const first = T - longest;
    let centre = 0;
    for (let i = longest - common; i < longest; i++) centre += a[first + i];
    centre /= common;
    const b = new Float64Array(longest);
    const sum = new Float64Array(longest + 1); // of b, from every sample to the end
    const mean = new Float64Array(starts);
    const spread = new Float64Array(starts); // sum of the squared deviations from the mean
    const shift = new Float64Array(starts); // largest error of the mean of a, in standard deviations
    const active = new Int32Array(starts); // the starts whose sum over the lags goes on, the last start first
    let count = 0;
    let squares = 0;
    let largest = 0;
    for (let i = longest - 1; i >= 0; i--) {
      b[i] = a[first + i] - centre;
      sum[i] = sum[i + 1] + b[i];
      squares += b[i] * b[i];
      largest = Math.max(largest, Math.abs(a[first + i]));
      if (i >= starts) continue;
      const N = longest - i;
      mean[i] = sum[i] / N;
      spread[i] = squares - sum[i] * mean[i];
      shift[i] = ((N + 1) * ROUNDING * largest) / Math.sqrt(spread[i] / N);
      if (shift[i] < 1e-3) active[count++] = i; // not for samples that are (almost) constant
    }
    const g = new Float64Array(starts).fill(1);
    const error = new Float64Array(starts);
    const finish = (s: number) => {
      const N = longest - s;
      low[first + s] = ((N + 1) / Math.max(1, g[s] + error[s])) * (1 - SINGLE);
      high[first + s] = ((N + 1) / Math.max(1, g[s] - error[s])) * (1 + SINGLE);
    };
    for (let lag = 1, step = 1; count > 0; lag += step, step++) {
      let going = 0;
      let products = 0; // of b[i] b[i + lag], from i to the end
      let i = longest - lag - 1;
      for (let j = 0; j < count; j++) {
        const s = active[j];
        const N = longest - s;
        if (lag >= N - 1) {
          finish(s);
          continue;
        }
        for (; i >= s; i--) products += b[i] * b[i + lag];
        const pairs = N - lag;
        const deviations = products - mean[s] * (sum[s] - sum[longest - lag] + sum[s + lag]) + pairs * mean[s] * mean[s];
        const C = (deviations / pairs) * (N / spread[s]);
        const off = ((1e-9 + 16 * ROUNDING * N) * N + 2 * shift[s] * Math.sqrt(lag * N)) / pairs + shift[s] * shift[s];
        if (lag > 3) {
          if (!(Math.abs(C) > off)) continue; // positive or not: open
          if (C < 0) {
            finish(s);
            continue;
          }
        }
        g[s] += 2 * C * (1 - lag / N) * step;
        error[s] += 2 * off * (1 - lag / N) * step;
        active[going++] = s;
      }
      count = going;
    }
  }
  return { low, high };
}

/**
 * Automated equilibration detection (Chodera 2016), pymbar `detect_equilibration` with its
 * defaults: every sample is tried as the start of production, and the start that leaves the
 * most independent samples wins. Starts that cannot win are passed over.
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
  const { low, high } = independentSampleLimits(a);
  const least = low.reduce((x, y) => Math.max(x, y), 0);
  for (let t = 0; t < T - 1; t++) {
    if (high[t] < least) continue;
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

/** The rows from `from` up to `to`, `to` not included, as a view: the columns are shared with the window. */
export function rowRange(w: AlchemData, from: number, to: number): AlchemData {
  const part = (source: Float64Array) => source.subarray(from, to);
  return { ...w, time: part(w.time), stateIndex: w.stateIndex.subarray(from, to), dhdl: w.dhdl.map(part), uNk: w.uNk.map(part), notes: [...w.notes] };
}

/**
 * Rows in the order alchemlyb prepares them: of rows with the same time only the first is kept,
 * and the rows are sorted by time when they are not already.
 */
export function timeOrder(time: ArrayLike<number>): { rows: number[]; duplicates: number; sorted: boolean } {
  let rows: number[] = Array.from({ length: time.length }, (_, i) => i);
  // As a run writes them, every time later than the one before: nothing to drop and nothing to sort.
  if (rows.every((i) => i === 0 || time[i] > time[i - 1])) return { rows, duplicates: 0, sorted: false };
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
  const data = rows.length === total ? rowRange(ordered, 0, total) : takeRows(ordered, rows);
  data.notes.push(...notes);
  return { data, g, burnin, total, kept: rows.length };
}
