import { AmberReader } from "./amber";
import { barEstimate } from "./bar";
import { forwardBackward, type ConvergencePoint, type EstimatorName } from "./convergence";
import { toReducedPotentials, toTiGroups } from "./dataset";
import { formatDuration } from "./format";
import { GmxDhdlReader } from "./gmxDhdl";
import { NoFreeEnergyData, parseGmxEdr } from "./gmxEdr";
import { mbarEstimate } from "./mbar";
import { isOutOfMemory, reasonOf } from "./memory";
import { decorrelate } from "./preprocess";
import { engineOfName, isEdrName, type Engine } from "./readInput";
import { tiEstimate } from "./ti";
import { compareLambda, sameLambda, type AlchemData } from "./types";

/** A file whose content is in memory. */
export interface SourceFile {
  name: string;
  /** Path inside the dropped folder, with "/" (just the name for a single file). */
  path: string;
  /** Text of the file; empty for a binary file. */
  text: string;
  /** Bytes of a binary file (GROMACS .edr). */
  bytes?: Uint8Array;
}

export interface ParsedFile {
  name: string;
  path: string;
  /** The program that wrote the file. */
  engine: Engine;
  /** The table of the file. When the file has two tables with rows of their own (AMBER), the dH/dλ one. */
  data: AlchemData;
  /** The energies at the other states, when they have rows of their own: AMBER writes them at another interval than dV/dλ. */
  potentials?: AlchemData;
}

/** The table of a file that holds its energies at the other states; for most files its only table. */
export function potentialsOf(file: ParsedFile): AlchemData {
  return file.potentials ?? file.data;
}

/** Takes the bytes of one file, part by part, and gives its tables at the end. Either step fails with the reason when the file cannot be used. */
export interface TableReader {
  push(bytes: Uint8Array): void;
  finish(): Pick<ParsedFile, "engine" | "data" | "potentials">;
}

/** The reader for a file, by its name: GROMACS dhdl.xvg and .edr, AMBER output. */
export function readerOf(name: string): TableReader {
  const reader = formatReaderOf(name);
  let empty = true;
  return {
    push: (bytes) => {
      if (bytes.length > 0) empty = false;
      reader.push(bytes);
    },
    finish: () => {
      // Said here for every format: a reader would only name the first thing it misses.
      if (empty) throw new Error("The file is empty.");
      return reader.finish();
    },
  };
}

function formatReaderOf(name: string): TableReader {
  if (isEdrName(name)) {
    const parts: Uint8Array[] = [];
    return {
      push: (bytes) => void parts.push(bytes),
      finish: () => ({ engine: "gromacs", data: parseGmxEdr(joined(parts)) }),
    };
  }
  if (engineOfName(name) !== "amber") {
    const reader = new GmxDhdlReader();
    return { push: (bytes) => reader.push(bytes), finish: () => ({ engine: "gromacs", data: reader.finish() }) };
  }
  const reader = new AmberReader();
  return {
    push: (bytes) => reader.push(bytes),
    finish: () => {
      const { gradients, potentials } = reader.finish();
      if (gradients) return potentials ? { engine: "amber", data: gradients, potentials } : { engine: "amber", data: gradients };
      if (!potentials) throw new Error("The file holds no dV/dλ values and no MBAR energies.");
      return { engine: "amber", data: potentials };
    },
  };
}

function joined(parts: Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0];
  const all = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}

export interface RejectedFile {
  name: string;
  path: string;
  reason: string;
  /** True for a file that is fine but holds nothing for this analysis (an energy file without free-energy data): counted, not listed. */
  quiet?: boolean;
}

/**
 * Energy files whose window is also there as a dhdl.xvg in the same folder: the table
 * `gmx energy -odh` writes from the .edr. Using both would count every sample twice, so the
 * .edr is to be left out. Two files are taken for the same window when they sit in one folder,
 * have the same λ components, temperature and states (to the four decimals of dhdl.xvg) and
 * their times overlap. Returns each such .edr with the .xvg that stands for it.
 */
export function repeatedInXvg(files: ParsedFile[]): { file: ParsedFile; twin: ParsedFile }[] {
  const folderOf = (f: ParsedFile) => folders(f.path).join("/");
  const close = (a: number[][], b: number[][]) => a.length === b.length && a.every((state, i) => state.length === b[i].length && state.every((x, c) => Math.abs(x - b[i][c]) < 5.0001e-5));
  const tables = files.filter((f) => f.engine === "gromacs" && !isEdrName(f.name));
  const out: { file: ParsedFile; twin: ParsedFile }[] = [];
  for (const file of files) {
    if (!isEdrName(file.name)) continue;
    const a = file.data;
    const twin = tables.find((other) => {
      const b = other.data;
      return (
        folderOf(other) === folderOf(file) &&
        a.lambdaNames.join() === b.lambdaNames.join() &&
        a.temperature === b.temperature &&
        close(a.sampledStates, b.sampledStates) &&
        a.time[0] <= b.time[b.time.length - 1] &&
        b.time[0] <= a.time[a.time.length - 1]
      );
    });
    if (twin) out.push({ file, twin });
  }
  return out;
}

/** The entry for a file that cannot be used. A full memory is no matter of one file: that failure goes on. */
export function rejection({ name, path }: { name: string; path: string }, error: unknown): RejectedFile {
  if (isOutOfMemory(error)) throw error;
  const reason = reasonOf(error);
  return error instanceof NoFreeEnergyData ? { name, path, reason, quiet: true } : { name, path, reason };
}

/** Reads every file (GROMACS dhdl.xvg and .edr, AMBER output by its name); a file that is not of a free-energy run is listed with the reason. The page reads its files with `openFiles`. */
export function parseFiles(sources: SourceFile[]): { parsed: ParsedFile[]; rejected: RejectedFile[] } {
  const parsed: ParsedFile[] = [];
  const rejected: RejectedFile[] = [];
  for (const source of sources) {
    const { name, path, text, bytes } = source;
    try {
      const reader = readerOf(name);
      reader.push(bytes ?? new TextEncoder().encode(text));
      parsed.push({ name, path, ...reader.finish() });
    } catch (error) {
      rejected.push(rejection(source, error));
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
 * components, the same temperature, the same list of states their energies are given at, and
 * the same leg folder: the nearest folder above a file that holds more than one state. So the
 * folder of a window (also with its restarts) is passed over, and two runs with the same list
 * of states (complex and solvent, two repeats) stay apart. Files without energies at other
 * states (dH/dλ only) join the one leg of their folder that has them.
 */
export function groupLegs(files: ParsedFile[]): Leg[] {
  const run = files.map((f) => `${f.data.lambdaNames.join(",")}|${f.data.temperature}`);
  // The states found in and below every folder, per kind of run.
  const below = new Map<string, Set<string>>();
  for (const [i, file] of files.entries()) {
    const parts = folders(file.path);
    const states = file.data.sampledStates.map((s) => JSON.stringify(s));
    for (let depth = parts.length; depth >= 0; depth--) {
      const key = `${run[i]}|${parts.slice(0, depth).join("/")}`;
      let found = below.get(key);
      if (!found) below.set(key, (found = new Set()));
      for (const s of states) found.add(s);
    }
  }
  const legFolder = (i: number): string[] => {
    const parts = folders(files[i].path);
    for (let depth = parts.length; depth > 0; depth--) if (below.get(`${run[i]}|${parts.slice(0, depth).join("/")}`)!.size > 1) return parts.slice(0, depth);
    return [];
  };
  interface Group {
    run: string;
    states: string;
    folder: string[];
    files: ParsedFile[];
  }
  const groups = new Map<string, Group>();
  for (const [i, file] of files.entries()) {
    const evalStates = potentialsOf(file).evalStates;
    const states = evalStates.length > 0 ? JSON.stringify(evalStates) : "";
    const folder = legFolder(i);
    const key = `${run[i]}|${states}|${folder.join("/")}`;
    const group = groups.get(key);
    if (group) group.files.push(file);
    else groups.set(key, { run: run[i], states, folder, files: [file] });
  }
  // A file without energies at other states belongs to the leg of its folder, when there is one such leg.
  for (const [key, group] of [...groups]) {
    if (group.states !== "") continue;
    const withStates = [...groups.values()].filter((g) => g.states !== "" && g.run === group.run && g.folder.join("/") === group.folder.join("/"));
    if (withStates.length !== 1) continue;
    withStates[0].files.push(...group.files);
    groups.delete(key);
  }
  // Folders shared by all files say nothing about the leg; the folders below them do.
  const all = files.map((f) => folders(f.path));
  let shared = 0;
  while (all.length > 0 && all.every((p) => p.length > shared && p[shared] === all[0][shared])) shared++;
  const legs: Leg[] = [];
  const places: string[][] = [];
  const listedStates = (members: ParsedFile[]): number[][] => members.map(potentialsOf).find((d) => d.evalStates.length > 0)?.evalStates ?? [];
  const statesOfLeg = (leg: Leg): number[][] => listedStates(leg.files);
  for (const group of groups.values()) {
    const first = group.files[0].data;
    const listed = listedStates(group.files);
    const position = (f: ParsedFile): number => {
      const own = f.data.sampledStates[f.data.stateIndex[0]];
      return listed.findIndex((s) => sameLambda(s, own));
    };
    group.files.sort((a, b) => {
      const pa = position(a);
      const pb = position(b);
      if (pa !== pb && pa >= 0 && pb >= 0) return pa - pb;
      const byLambda = compareLambda(a.data.sampledStates[a.data.stateIndex[0]], b.data.sampledStates[b.data.stateIndex[0]]);
      return byLambda !== 0 ? byLambda : a.path.localeCompare(b.path);
    });
    legs.push({ id: `leg${legs.length + 1}`, label: "", files: group.files, lambdaNames: first.lambdaNames, temperature: first.temperature });
    places.push(group.folder.slice(shared));
  }
  // Name of a leg: its own folder; for a single leg the folder all files share; else the λ
  // components that change along it. Legs that would share a name also get their state count.
  const stateCount = (leg: Leg): number => (statesOfLeg(leg).length > 0 ? statesOfLeg(leg).length : leg.files.length);
  const byLambda = (leg: Leg): string => {
    const listed = statesOfLeg(leg);
    const states = listed.length > 0 ? listed : leg.files.map((f) => f.data.sampledStates[0]);
    const changing = leg.lambdaNames.filter((_, c) => states.some((state) => state[c] !== states[0][c]));
    return (changing.length > 0 ? changing : leg.lambdaNames).join(" + ");
  };
  for (const [i, leg] of legs.entries()) {
    if (legs.length > 1 && places[i].length > 0) leg.label = places[i].join("/");
    else if (legs.length === 1 && shared > 0) leg.label = all[0][shared - 1];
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
  /** Rows of the energies at the other states, when they are written at another interval than dH/dλ (AMBER). */
  potentialRows?: number;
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

/** What the two kinds of data are called in the files of each program. */
const WORDS: Record<Engine, { gradients: string; energies: string; energiesAre: string }> = {
  gromacs: { gradients: "dH/dλ columns", energies: "ΔH columns", energiesAre: "energies at the other states" },
  amber: { gradients: "dV/dλ values", energies: "MBAR energies", energiesAre: "energies at the other λ values, written with ifmbar = 1" },
};

/** Overlap between neighbouring states below this is poor (Klimovich, Shirts and Mobley 2015). */
export const POOR_OVERLAP = 0.03;

export function formatLambda(v: number[]): string {
  return v.length === 1 ? String(v[0]) : `(${v.join(", ")})`;
}

/** A window that covers less than this share of the median time is short. */
const SHORT_WINDOW = 0.5;

/** Names the windows that cover much less time than the others, or null. The files of one state count together. */
export function shortWindows(files: FileSummary[]): string | null {
  const covered = new Map<string, number>(); // ps, by state
  for (const { lambda, sampledStates, timeRange } of files) {
    if (sampledStates > 1) continue; // an expanded ensemble visits the states in one run
    const state = formatLambda(lambda);
    covered.set(state, (covered.get(state) ?? 0) + timeRange[1] - timeRange[0]);
  }
  const times = [...covered.values()].sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  const short = [...covered].filter(([, time]) => time < SHORT_WINDOW * median);
  if (short.length === 0) return null;
  const list = short.map(([state, time]) => `${formatDuration(time)} at λ = ${state}`).join(", ");
  return `Short window${short.length === 1 ? "" : "s"}: ${list}, while half of the windows cover ${formatDuration(median)} or more. A run may have stopped early, or a part of it is missing.`;
}

/** Two totals disagree when they are further apart than this many times their combined error, and than this many kT. */
const DISAGREE_ERRORS = 3;
const DISAGREE_KT = 0.1;

/**
 * Says which estimators have totals further apart than their errors allow, or null. The combined
 * error is that of two independent results; the estimators share their samples, so noise alone
 * leaves them closer than that. Totals between other end states are not compared.
 */
export function disagreement(results: Partial<Record<EstimatorName, EstimatorSummary>>): string | null {
  const far: { a: EstimatorName; b: EstimatorName; x: EstimatorSummary; y: EstimatorSummary; times: number }[] = [];
  for (const [a, b] of [["TI", "MBAR"], ["TI", "BAR"], ["BAR", "MBAR"]] as const) {
    const x = results[a];
    const y = results[b];
    if (!x || !y || !sameLambda(x.states[0], y.states[0]) || !sameLambda(x.states[x.states.length - 1], y.states[y.states.length - 1])) continue;
    const apart = Math.abs(x.total.deltaF - y.total.deltaF);
    const times = apart / Math.hypot(x.total.dDeltaF, y.total.dDeltaF);
    if (times > DISAGREE_ERRORS && apart > DISAGREE_KT) far.push({ a, b, x, y, times });
  }
  if (far.length === 0) return null;
  const pairs = far.map(({ a, b, times }, i) => `${a} and ${b} ${i === 0 ? "differ by" : "by"} ${times > 100 ? "more than 100" : times.toFixed(1)} times`).join(", ");
  // The step to look at first: where the two that are furthest apart differ most.
  const { x, y } = far.reduce((worst, pair) => (pair.times > worst.times ? pair : worst));
  let where = "";
  if (x.states.length === y.states.length && x.states.every((state, i) => sameLambda(state, y.states[i]))) {
    const gaps = x.steps.map((step, i) => Math.abs(step.deltaF - y.steps[i].deltaF));
    const at = gaps.reduce((largest, gap, i) => (gap > gaps[largest] ? i : largest), 0);
    where = `, most of all between λ = ${formatLambda(x.states[at])} and ${formatLambda(x.states[at + 1])}`;
  }
  const alsoTi = far.some(({ a }) => a === "TI") ? ", and for TI also when ⟨dH/dλ⟩ bends between two states" : "";
  return `${pairs} their combined error${where}. This happens when a window is not in equilibrium${alsoTi}.`;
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
    const energies = potentialsOf(file);
    const summary: FileSummary = {
      name: file.name,
      path: file.path,
      lambda: d.sampledStates[d.stateIndex[0]],
      sampledStates: d.sampledStates.length,
      rows: d.time.length,
      timeRange: [d.time[0], d.time[d.time.length - 1]],
      notes: [...d.notes],
    };
    if (energies !== d) {
      summary.potentialRows = energies.time.length;
      for (const note of energies.notes) if (!summary.notes.includes(note)) summary.notes.push(note);
    }
    for (const kind of ["dhdl", "uNk"] as const) {
      const rows = kind === "uNk" ? energies : d;
      if (rows[kind].length === 0) continue;
      if (!options.thin) {
        out[kind].push(rows);
        continue;
      }
      // Only the columns the estimators of this kind read; the others would be copied for nothing.
      const columns: AlchemData = kind === "dhdl" ? { ...rows, evalStates: [], uNk: [] } : { ...rows, dhdl: [] };
      const result = decorrelate(columns, kind, { removeBurnin: options.removeBurnin });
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
  const short = shortWindows(prepared.files);
  if (short) analysis.warnings.push(short);

  const words = WORDS[leg.files[0].engine];
  if (prepared.dhdl.length !== nFiles) {
    analysis.unavailable.TI = prepared.dhdl.length === 0 ? `The files have no ${words.gradients}.` : `${nFiles - prepared.dhdl.length} of ${nFiles} files have no ${words.gradients}.`;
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
      analysis.unavailable.TI = reasonOf(error);
    }
  }

  if (prepared.uNk.length === 0) {
    const why = `The files have no ${words.energies} (${words.energiesAre}).`;
    analysis.unavailable.BAR = why;
    analysis.unavailable.MBAR = why;
    return analysis;
  }
  if (prepared.uNk.length !== nFiles) {
    // As a file that is missing: MBAR goes across its state, BAR cannot.
    const without = leg.files.filter((f) => potentialsOf(f).uNk.length === 0).map((f) => formatLambda(f.data.sampledStates[f.data.stateIndex[0]]));
    analysis.warnings.push(`${without.length} of ${nFiles} files ${without.length === 1 ? "has" : "have"} no ${words.energies} and ${without.length === 1 ? "is" : "are"} left out of BAR and MBAR: λ = ${without.join(", ")}.`);
  }
  let data: ReturnType<typeof toReducedPotentials>;
  try {
    data = toReducedPotentials(prepared.uNk);
  } catch (error) {
    analysis.unavailable.BAR = reasonOf(error);
    analysis.unavailable.MBAR = reasonOf(error);
    return analysis;
  }
  const sampled = data.nK.map((n, k) => (n > 0 ? k : -1)).filter((k) => k >= 0);
  const missing = data.states.length - sampled.length;
  if (missing > 0) {
    const inside = data.nK.filter((n, k) => n === 0 && k > sampled[0] && k < sampled[sampled.length - 1]).length;
    analysis.warnings.push(
      `${missing} of the ${data.states.length} states listed in the files ${missing === 1 ? "has" : "have"} no samples${inside > 0 ? `, ${inside} of them between sampled states` : " (before or after the sampled ones)"}. Results are given between the first and the last sampled state.`,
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
    analysis.unavailable.BAR = reasonOf(error);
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
    analysis.unavailable.MBAR = reasonOf(error);
  }
  // First in the list: it is about the results themselves, and the others may tell why.
  const apart = disagreement({ TI: analysis.ti, BAR: analysis.bar, MBAR: analysis.mbar });
  if (apart) analysis.warnings.unshift(apart);
  return analysis;
}

/** Forward and backward convergence of one leg, on the same rows the estimators use. */
export function convergenceOfLeg(leg: Leg, estimator: EstimatorName, options: AnalysisOptions, num = 10): ConvergencePoint[] {
  return convergenceOfPrepared(leg, prepareLeg(leg, options), estimator, num);
}

/** `convergenceOfLeg` on rows that were prepared before. */
export function convergenceOfPrepared(leg: Leg, prepared: Prepared, estimator: EstimatorName, num = 10): ConvergencePoint[] {
  const words = WORDS[leg.files[0].engine];
  if (estimator === "TI") {
    if (prepared.dhdl.length !== leg.files.length) throw new Error(`Not every file has ${words.gradients}.`);
    return forwardBackward(prepared.dhdl, estimator, num);
  }
  // Files without energies at the other states are left out, as in the estimate itself.
  if (prepared.uNk.length === 0) throw new Error(`The files have no ${words.energies}.`);
  return forwardBackward(prepared.uNk, estimator, num);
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
