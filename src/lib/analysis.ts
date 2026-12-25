import { barEstimate } from "./bar";
import { forwardBackward, type ConvergencePoint, type EstimatorName } from "./convergence";
import { toReducedPotentials, toTiGroups } from "./dataset";
import { parseGmxDhdl } from "./gmxDhdl";
import { mbarEstimate } from "./mbar";
import { decorrelate } from "./preprocess";
import { tiEstimate } from "./ti";
import { compareLambda, sameLambda, type AlchemData } from "./types";

/** What the page hands over for one dropped file. */
export interface SourceFile {
  name: string;
  /** Path inside the dropped folder, with "/" (just the name for a single file). */
  path: string;
  text: string;
}

export interface ParsedFile {
  name: string;
  path: string;
  data: AlchemData;
}

export interface RejectedFile {
  name: string;
  path: string;
  reason: string;
}

/** Reads every file; a file that is not a dhdl.xvg of a free-energy run is listed with the reason. */
export function parseFiles(sources: SourceFile[]): { parsed: ParsedFile[]; rejected: RejectedFile[] } {
  const parsed: ParsedFile[] = [];
  const rejected: RejectedFile[] = [];
  for (const source of sources) {
    try {
      parsed.push({ name: source.name, path: source.path, data: parseGmxDhdl(source.text) });
    } catch (error) {
      rejected.push({ name: source.name, path: source.path, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { parsed, rejected };
}

/** The files of one transformation: one path of states at one temperature. */
export interface Leg {
  id: string;
  label: string;
  files: ParsedFile[];
  lambdaNames: string[];
  /** Temperature in K. */
  temperature: number;
}

function folders(path: string): string[] {
  return path.split("/").slice(0, -1);
}

/**
 * Sorts files into transformations ("legs"). Files belong together when they have the same λ
 * components, the same temperature and the same list of states in their ΔH columns. Files
 * without ΔH columns (dH/dλ only) are told apart by their folder instead: the parent folder, or
 * the folder above when every file sits in a folder of its own.
 */
export function groupLegs(files: ParsedFile[]): Leg[] {
  const parents = files.map((f) => folders(f.path).join("/"));
  const ownFolder = files.length > 1 && new Set(parents).size === files.length;
  const groups = new Map<string, ParsedFile[]>();
  for (const [i, file] of files.entries()) {
    const d = file.data;
    const place = ownFolder ? folders(file.path).slice(0, -1).join("/") : parents[i];
    const states = d.evalStates.length > 0 ? JSON.stringify(d.evalStates) : `folder:${place}`;
    const key = `${d.lambdaNames.join(",")}|${d.temperature}|${states}`;
    const group = groups.get(key);
    if (group) group.push(file);
    else groups.set(key, [file]);
  }
  // Folders shared by all files say nothing about the leg; the first folder below them does.
  const all = files.map((f) => folders(f.path));
  let shared = 0;
  while (all.length > 0 && all.every((p) => p.length > shared && p[shared] === all[0][shared])) shared++;
  const legs: Leg[] = [];
  for (const group of groups.values()) {
    const first = group[0].data;
    const position = (f: ParsedFile): number => {
      const own = f.data.sampledStates[f.data.stateIndex[0]];
      return first.evalStates.findIndex((s) => sameLambda(s, own));
    };
    group.sort((a, b) => {
      const pa = position(a);
      const pb = position(b);
      if (pa !== pb && pa >= 0 && pb >= 0) return pa - pb;
      const byLambda = compareLambda(a.data.sampledStates[a.data.stateIndex[0]], b.data.sampledStates[b.data.stateIndex[0]]);
      return byLambda !== 0 ? byLambda : a.path.localeCompare(b.path);
    });
    legs.push({ id: `leg${legs.length + 1}`, label: "", files: group, lambdaNames: first.lambdaNames, temperature: first.temperature });
  }
  // Name of a leg: its own folder; for a single leg the folder all files share; else the λ
  // components that change along it. Legs that would share a name also get their state count.
  const stateCount = (leg: Leg): number => (leg.files[0].data.evalStates.length > 0 ? leg.files[0].data.evalStates.length : leg.files.length);
  const byLambda = (leg: Leg): string => {
    const d = leg.files[0].data;
    const states = d.evalStates.length > 0 ? d.evalStates : leg.files.map((f) => f.data.sampledStates[0]);
    const changing = d.lambdaNames.filter((_, c) => states.some((state) => state[c] !== states[0][c]));
    return (changing.length > 0 ? changing : d.lambdaNames).join(" + ");
  };
  for (const leg of legs) {
    const paths = leg.files.map((f) => folders(f.path));
    const own = paths[0][shared];
    if (legs.length > 1 && own !== undefined && paths.every((p) => p[shared] === own)) leg.label = own;
    else if (legs.length === 1 && shared > 0) leg.label = paths[0][shared - 1];
    else leg.label = byLambda(leg);
  }
  const count = (label: string): number => legs.filter((l) => l.label === label).length;
  const repeated = new Set(legs.map((l) => l.label).filter((label) => count(label) > 1));
  for (const leg of legs) if (repeated.has(leg.label)) leg.label = `${leg.label} · ${stateCount(leg)} states`;
  const seen = new Map<string, number>();
  for (const leg of legs) {
    const n = (seen.get(leg.label) ?? 0) + 1;
    seen.set(leg.label, n);
    if (count(leg.label) > 1) leg.label = `${leg.label} (${n})`;
  }
  return legs;
}

export interface AnalysisOptions {
  /** Keep only independent samples before the estimators (alchemlyb `decorrelate_*`). */
  thin: boolean;
  /** Also find and drop the part before equilibration. Only used with `thin`. */
  removeBurnin: boolean;
}

/** A free energy difference and its standard error, in kT. */
export interface Estimate {
  deltaF: number;
  dDeltaF: number;
}

export interface FileSummary {
  name: string;
  path: string;
  /** λ vector of the state of the file (of its first row for expanded ensemble). */
  lambda: number[];
  /** Number of states sampled in the file (1 for a plain window). */
  sampledStates: number;
  rows: number;
  /** Time of the first and the last row, in ps. */
  timeRange: [number, number];
  /** Rows used for TI and their statistical inefficiency, when the samples were thinned. */
  dhdl?: { kept: number; g: number; burnin: number };
  /** Rows used for BAR and MBAR and their statistical inefficiency, when the samples were thinned. */
  uNk?: { kept: number; g: number; burnin: number };
  notes: string[];
}

export interface EstimatorSummary {
  /** λ vectors of the states along the path. */
  states: number[][];
  /** From the first to the last state that has samples, in kT. */
  total: Estimate;
  /** Between neighbouring states that have samples, in kT. */
  steps: Estimate[];
}

export interface TiSummary extends EstimatorSummary {
  /** Mean dH/dλ per state and component (kT per unit λ) and its standard error. */
  means: number[][];
  sems: number[][];
}

export interface MbarSummary extends EstimatorSummary {
  /** Samples per state; states without samples are listed in the files but were not simulated. */
  nK: number[];
  /** Overlap matrix between the states that have samples. */
  overlap: number[][];
  overlapScalar: number;
  converged: boolean;
}

export interface LegAnalysis {
  id: string;
  label: string;
  /** Temperature in K. */
  temperature: number;
  lambdaNames: string[];
  files: FileSummary[];
  ti?: TiSummary;
  bar?: EstimatorSummary;
  mbar?: MbarSummary;
  /** Why an estimator has no result, by its name. */
  unavailable: Partial<Record<EstimatorName, string>>;
  warnings: string[];
}

/** Overlap between neighbouring states below this is poor (Klimovich, Shirts and Mobley 2015). */
export const POOR_OVERLAP = 0.03;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function formatLambda(v: number[]): string {
  return v.length === 1 ? String(v[0]) : `(${v.join(", ")})`;
}

/** The rows of one leg that the estimators use: all of them, or the thinned ones. */
export interface Prepared {
  dhdl: AlchemData[];
  uNk: AlchemData[];
  files: FileSummary[];
}

/** The rows every estimator will use, thinned per file when asked for. */
export function prepareLeg(leg: Leg, options: AnalysisOptions): Prepared {
  const out: Prepared = { dhdl: [], uNk: [], files: [] };
  for (const file of leg.files) {
    const d = file.data;
    const summary: FileSummary = {
      name: file.name,
      path: file.path,
      lambda: d.sampledStates[d.stateIndex[0]],
      sampledStates: d.sampledStates.length,
      rows: d.time.length,
      timeRange: [d.time[0], d.time[d.time.length - 1]],
      notes: [...d.notes],
    };
    for (const kind of ["dhdl", "uNk"] as const) {
      if (d[kind].length === 0) continue;
      if (!options.thin) {
        out[kind].push(d);
        continue;
      }
      const result = decorrelate(d, kind, { removeBurnin: options.removeBurnin });
      out[kind].push(result.data);
      summary[kind] = { kept: result.kept, g: result.g, burnin: result.burnin };
      for (const note of result.data.notes) if (!summary.notes.includes(note)) summary.notes.push(note);
    }
    out.files.push(summary);
  }
  return out;
}

/** TI, BAR and MBAR for one leg. An estimator that cannot run is listed with its reason. */
export function analyzeLeg(leg: Leg, options: AnalysisOptions): LegAnalysis {
  return analyzePrepared(leg, prepareLeg(leg, options));
}

/** `analyzeLeg` on rows that were prepared before (the page keeps them between requests). */
export function analyzePrepared(leg: Leg, prepared: Prepared): LegAnalysis {
  const analysis: LegAnalysis = { id: leg.id, label: leg.label, temperature: leg.temperature, lambdaNames: leg.lambdaNames, files: prepared.files, unavailable: {}, warnings: [] };
  const nFiles = leg.files.length;
  const perState = new Map<string, number>();
  for (const f of prepared.files) if (f.sampledStates === 1) perState.set(formatLambda(f.lambda), (perState.get(formatLambda(f.lambda)) ?? 0) + 1);
  for (const [lambda, count] of perState) if (count > 1) analysis.warnings.push(`${count} files hold the state λ = ${lambda}; their samples are used together.`);

  if (prepared.dhdl.length !== nFiles) {
    analysis.unavailable.TI = prepared.dhdl.length === 0 ? "The files have no dH/dλ columns." : `${nFiles - prepared.dhdl.length} of ${nFiles} files have no dH/dλ columns.`;
  } else {
    try {
      const ti = tiEstimate(toTiGroups(prepared.dhdl));
      const last = ti.states.length - 1;
      if (last < 1) throw new Error("Thermodynamic integration needs at least two states; the files hold one.");
      analysis.ti = {
        states: ti.states,
        total: { deltaF: ti.deltaF[0][last], dDeltaF: ti.dDeltaF[0][last] },
        steps: ti.states.slice(1).map((_, i) => ({ deltaF: ti.deltaF[i][i + 1], dDeltaF: ti.dDeltaF[i][i + 1] })),
        means: ti.means,
        sems: ti.sem2.map((row) => row.map(Math.sqrt)),
      };
    } catch (error) {
      analysis.unavailable.TI = message(error);
    }
  }

  if (prepared.uNk.length !== nFiles) {
    const why = prepared.uNk.length === 0 ? "The files have no ΔH columns (energies at the other states)." : `${nFiles - prepared.uNk.length} of ${nFiles} files have no ΔH columns.`;
    analysis.unavailable.BAR = why;
    analysis.unavailable.MBAR = why;
    return analysis;
  }
  let data: ReturnType<typeof toReducedPotentials>;
  try {
    data = toReducedPotentials(prepared.uNk);
  } catch (error) {
    analysis.unavailable.BAR = message(error);
    analysis.unavailable.MBAR = message(error);
    return analysis;
  }
  const sampled = data.nK.map((n, k) => (n > 0 ? k : -1)).filter((k) => k >= 0);
  const missing = data.states.length - sampled.length;
  if (missing > 0) {
    const inside = data.nK.filter((n, k) => n === 0 && k > sampled[0] && k < sampled[sampled.length - 1]).length;
    analysis.warnings.push(
      `${missing} of the ${data.states.length} states listed in the files have no samples${inside > 0 ? `, ${inside} of them between sampled states` : " (before or after the sampled ones)"}. Results are given between the first and the last sampled state.`,
    );
  }
  if (sampled.length < 2) {
    const why = "At least two states with samples are needed; the files hold one.";
    analysis.unavailable.BAR = why;
    analysis.unavailable.MBAR = why;
    return analysis;
  }

  try {
    const bar = barEstimate(data);
    const last = bar.states.length - 1;
    const steps = bar.pairs.map((p) => ({ deltaF: p.deltaF, dDeltaF: p.dDeltaF }));
    // The errors of the steps are correlated; adding them in quadrature is the usual estimate.
    analysis.bar = { states: bar.states, total: { deltaF: bar.deltaF[0][last], dDeltaF: Math.sqrt(steps.reduce((s, p) => s + p.dDeltaF * p.dDeltaF, 0)) }, steps };
    for (const [i, p] of bar.pairs.entries()) if (p.warning) analysis.warnings.push(`BAR between ${formatLambda(bar.states[i])} and ${formatLambda(bar.states[i + 1])}: ${p.warning}`);
  } catch (error) {
    analysis.unavailable.BAR = message(error);
  }

  try {
    const mbar = mbarEstimate(data);
    const first = sampled[0];
    const last = sampled[sampled.length - 1];
    const overlap = sampled.map((i) => sampled.map((j) => mbar.overlap[i][j]));
    analysis.mbar = {
      states: sampled.map((k) => data.states[k]),
      total: { deltaF: mbar.deltaF[first][last], dDeltaF: mbar.dDeltaF[first][last] },
      steps: sampled.slice(1).map((k, i) => ({ deltaF: mbar.deltaF[sampled[i]][k], dDeltaF: mbar.dDeltaF[sampled[i]][k] })),
      nK: sampled.map((k) => data.nK[k]),
      overlap,
      overlapScalar: mbar.overlapScalar,
      converged: mbar.converged,
    };
    analysis.warnings.push(...mbar.warnings);
    for (let i = 0; i + 1 < sampled.length; i++) {
      const o = Math.min(overlap[i][i + 1], overlap[i + 1][i]);
      if (o < POOR_OVERLAP) analysis.warnings.push(`Poor overlap between λ = ${formatLambda(data.states[sampled[i]])} and ${formatLambda(data.states[sampled[i + 1]])}: ${o.toFixed(3)}, below ${POOR_OVERLAP}. More states between them, or longer runs, are needed.`);
    }
  } catch (error) {
    analysis.unavailable.MBAR = message(error);
  }
  return analysis;
}

/** Forward and backward convergence of one leg, on the same rows the estimators use. */
export function convergenceOfLeg(leg: Leg, estimator: EstimatorName, options: AnalysisOptions, num = 10): ConvergencePoint[] {
  return convergenceOfPrepared(leg, prepareLeg(leg, options), estimator, num);
}

/** `convergenceOfLeg` on rows that were prepared before. */
export function convergenceOfPrepared(leg: Leg, prepared: Prepared, estimator: EstimatorName, num = 10): ConvergencePoint[] {
  const windows = estimator === "TI" ? prepared.dhdl : prepared.uNk;
  if (windows.length !== leg.files.length) throw new Error(estimator === "TI" ? "Not every file has dH/dλ columns." : "Not every file has ΔH columns.");
  return forwardBackward(windows, estimator, num);
}

/** Signed sum over legs, in the unit of the parts; the errors add in quadrature. NaN when a leg has no value. */
export function sumLegs(parts: { estimate: Estimate | undefined; sign: 1 | -1 }[]): Estimate {
  let deltaF = 0;
  let variance = 0;
  for (const { estimate, sign } of parts) {
    if (!estimate) return { deltaF: Number.NaN, dDeltaF: Number.NaN };
    deltaF += sign * estimate.deltaF;
    variance += estimate.dDeltaF * estimate.dDeltaF;
  }
  return { deltaF, dDeltaF: Math.sqrt(variance) };
}
