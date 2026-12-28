/**
 * Compares FELens with alchemlyb, value by value, on the GROMACS and AMBER data sets of alchemtest.
 *
 *   1. python scripts/reference/alchemlyb_ref.py validation/reference     (needs alchemlyb, alchemtest)
 *      python scripts/reference/mbar_exact.py validation/reference LEG       (needs mpmath; see below)
 *   2. npm run compare-alchemlyb -- validation/reference [--write validation/alchemlyb-gromacs.md]
 * and for AMBER
 *   1. python scripts/reference/alchemlyb_ref.py validation/reference-amber amber
 *   2. npm run compare-alchemlyb -- validation/reference-amber [--write validation/alchemlyb-amber.md]
 *
 * Step 1 writes the input files and what alchemlyb reads and computes from them. This script
 * reads the same input files with the FELens readers and compares, all in kT:
 *   - every number of the dH/dλ and u_nk tables, the times (ps) and the λ values of the rows;
 *   - the free energy matrices of TI, BAR and MBAR, their errors and the MBAR overlap matrix;
 *   - the rows kept by the decorrelation, without and with removal of the burn-in;
 *   - the estimators on the kept rows;
 *   - the forward and backward convergence in tenths;
 *   - complex minus solvent where the names of the legs in a set tell it, worked out by the
 *     functions the page calls, against the same sums over the legs of alchemlyb;
 *   - that a file alchemlyb refuses is refused by FELens too.
 * It exits with code 1 when a difference is above the limits below.
 * mbar_exact.py adds the MBAR answer to 50 digits to the reference of a leg with few rows. It was
 * run for expanded_ensemble_case_1.AllStates and expanded_ensemble_case_2.AllStates.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseAmberOut } from "../src/lib/amber";
import { analyzeLeg, groupLegs, parseFiles } from "../src/lib/analysis";
import { barEstimate } from "../src/lib/bar";
import { forwardBackward, type EstimatorName } from "../src/lib/convergence";
import { toReducedPotentials, toTiGroups } from "../src/lib/dataset";
import { parseGmxDhdl } from "../src/lib/gmxDhdl";
import { mbarEstimate } from "../src/lib/mbar";
import { pairLegs, pairResult } from "../src/lib/pairs";
import { decorrelate } from "../src/lib/preprocess";
import { tiEstimate } from "../src/lib/ti";
import type { AlchemData, FreeEnergyMatrix } from "../src/lib/types";

/** Largest relative difference allowed for a value read from a file (kT). */
const READ_LIMIT = 1e-12;
/** Largest difference allowed for a free energy difference or its error, in kT. */
const ESTIMATE_LIMIT: Record<EstimatorName, number> = { TI: 1e-10, BAR: 1e-8, MBAR: 1e-8 };
/**
 * When the reference itself gives an error above 10 kT the states do not overlap and the MBAR
 * equations are ill-conditioned: two converged solvers then agree less closely. The limit is then
 * relative to max(1, |value|), because the errors are hundreds of kT, and the reference is the
 * answer worked out to 50 digits where scripts/reference/mbar_exact.py has added it. For
 * expanded_ensemble_case_2 after decorrelation (38 rows over 16 states, errors up to 349 kT) the
 * errors of pymbar are 4.4e-4 kT from that answer, more than this limit allows.
 */
const ILL_CONDITIONED_ERROR = 10;
const ILL_CONDITIONED_LIMIT = 1e-6;
/** alchemlyb replaces an MBAR error above this (kT) by a bootstrap error, which has no fixed value. */
const BOOTSTRAP_ABOVE = 3;
const ESTIMATORS: EstimatorName[] = ["TI", "BAR", "MBAR"];

interface KeptRef {
  times?: number[];
  error?: string;
}
interface TableRef {
  /** Set when alchemlyb finds no such table in the file (AMBER: no dV/dλ values, or no MBAR energies). */
  absent?: boolean;
  shape: [number, number];
  columns: (string | number[])[];
  index_names: string[];
  values: string;
  index: string;
  error?: string;
  decorrelated?: KeptRef;
  decorrelated_burnin?: KeptRef;
}
interface FileRef {
  input: string;
  source: string;
  /** Set when alchemlyb refuses the whole file. */
  error?: string;
  temperature: number;
  temperature_given: boolean;
  dhdl: TableRef;
  unk: TableRef;
}
interface EstimatorRef {
  error?: string;
  states: number[][];
  delta_f: (number | null)[][];
  d_delta_f: (number | null)[][];
  overlap?: (number | null)[][];
  /** The answer to 50 digits, where mbar_exact.py has worked it out. */
  exact?: { delta_f: number[][]; d_delta_f: number[][] };
  seconds: number;
  /** Set when the reference was not computed with the default settings of alchemlyb. */
  note?: string;
}
interface ConvergenceRef {
  error?: string;
  Forward: (number | null)[];
  Forward_Error: (number | null)[];
  Backward: (number | null)[];
  Backward_Error: (number | null)[];
}
interface LegRef {
  set: string;
  leg: string;
  engine?: "gromacs" | "amber";
  files: FileRef[];
  estimators: Partial<Record<EstimatorName, EstimatorRef>>;
  estimators_decorrelated?: Partial<Record<EstimatorName, EstimatorRef>>;
  convergence?: Partial<Record<EstimatorName, ConvergenceRef>>;
}

function readF64(path: string): Float64Array {
  const buf = readFileSync(path);
  return new Float64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

class Tally {
  count = 0;
  identical = 0;
  maxRel = 0;
  add(ours: number, ref: number): void {
    this.count++;
    if (ours === ref || (Number.isNaN(ours) && Number.isNaN(ref))) {
      this.identical++;
      return;
    }
    const rel = Number.isNaN(ours) || Number.isNaN(ref) ? Infinity : Math.abs(ours - ref) / Math.max(Math.abs(ref), Number.MIN_VALUE);
    if (rel > this.maxRel) this.maxRel = rel;
  }
  merge(other: Tally): void {
    this.count += other.count;
    this.identical += other.identical;
    this.maxRel = Math.max(this.maxRel, other.maxRel);
  }
}

/** Difference of two numbers, or with `relative` that difference over max(1, |reference|); null in the reference stands for NaN. */
function difference(ours: number, ref: number | null, relative = false): number {
  if (ref === null) return Number.isFinite(ours) ? Infinity : 0;
  if (!Number.isFinite(ours)) return Infinity;
  return Math.abs(ours - ref) / (relative ? Math.max(1, Math.abs(ref)) : 1);
}

function matrixDifference(ours: number[][], ref: (number | null)[][], relative = false): number {
  if (ours.length !== ref.length || ours.some((row, i) => row.length !== ref[i].length)) return Infinity;
  let max = 0;
  for (let i = 0; i < ours.length; i++) for (let j = 0; j < ours[i].length; j++) max = Math.max(max, difference(ours[i][j], ref[i][j], relative));
  return max;
}

function fmt(x: number): string {
  if (x === 0) return "0";
  if (!Number.isFinite(x)) return String(x);
  return x.toExponential(1);
}

const args = process.argv.slice(2);
const writeAt = args.indexOf("--write");
const writePath = writeAt >= 0 ? args[writeAt + 1] : null;
const refDir = args.find((a, i) => !a.startsWith("--") && (writeAt < 0 || i !== writeAt + 1));
if (!refDir || !existsSync(join(refDir, "versions.json"))) {
  console.error("Usage: npm run compare-alchemlyb -- REFERENCE_DIR [--write REPORT.md]\nREFERENCE_DIR is written by scripts/reference/alchemlyb_ref.py.");
  process.exit(2);
}
const versions = JSON.parse(readFileSync(join(refDir, "versions.json"), "utf8")) as Record<string, string>;
const legFiles = readdirSync(refDir)
  .filter((name) => name.endsWith(".json") && name !== "versions.json")
  .sort();

const failures: string[] = [];
const notes: string[] = [];
const readRows: string[] = [];
const thinRows: string[] = [];
const refusedRows: string[] = [];
const pairRows: string[] = [];
const sets = new Map<string, LegRef[]>();
const readTotal = new Tally();
let filesTotal = 0;
let keptCompared = 0;
let keptEqual = 0;

for (const legFile of legFiles) {
  const leg = JSON.parse(readFileSync(join(refDir, legFile), "utf8")) as LegRef;
  const label = `${leg.set} / ${leg.leg}`;
  sets.set(leg.set, [...(sets.get(leg.set) ?? []), leg]);
  console.error(`comparing ${label} ...`);
  const tally = new Tally();
  // The table of every file per kind; AMBER files hold dV/dλ and the MBAR energies in tables of their own.
  const tables: Record<"dhdl" | "unk", AlchemData | null>[] = [];
  let readProblem = false;
  for (const [i, file] of leg.files.entries()) {
    const text = readFileSync(join(refDir, file.input), "utf8");
    let found: Record<"dhdl" | "unk", AlchemData | null>;
    try {
      if (leg.engine === "amber") {
        const out = parseAmberOut(text);
        found = { dhdl: out.gradients, unk: out.potentials };
      } else {
        const w = parseGmxDhdl(text, file.temperature_given ? { temperature: file.temperature } : {});
        found = { dhdl: w, unk: w };
      }
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      tables.push({ dhdl: null, unk: null });
      if (file.error) refusedRows.push(`| ${label} | ${file.source} | ${file.error} | ${why} |`);
      else {
        failures.push(`${label} file ${i}: FELens could not read it: ${why}`);
        readProblem = true;
      }
      continue;
    }
    tables.push(found);
    if (file.error) {
      failures.push(`${label} file ${i}: alchemlyb refuses it (${file.error}) but FELens read it`);
      readProblem = true;
      continue;
    }
    const first = found.dhdl ?? found.unk;
    if (first && first.temperature !== file.temperature) failures.push(`${label} file ${i}: temperature ${first.temperature} K, reference ${file.temperature} K`);
    for (const kind of ["dhdl", "unk"] as const) {
      const ref = file[kind];
      const w = found[kind];
      if (ref.absent) {
        if (w !== null) {
          failures.push(`${label} file ${i} ${kind}: FELens found ${w.time.length} rows where alchemlyb finds none`);
          readProblem = true;
        }
        continue;
      }
      if (ref.error) {
        failures.push(`${label} file ${i} ${kind}: alchemlyb raised ${ref.error}`);
        readProblem = true;
        continue;
      }
      if (w === null) {
        failures.push(`${label} file ${i} ${kind}: FELens found no rows, reference ${ref.shape.join(" x ")}`);
        readProblem = true;
        continue;
      }
      const ours = kind === "dhdl" ? w.dhdl : w.uNk;
      const [rows, cols] = ref.shape;
      if (ours.length !== cols || w.time.length !== rows) {
        failures.push(`${label} file ${i} ${kind}: shape ${w.time.length} x ${ours.length}, reference ${rows} x ${cols}`);
        readProblem = true;
        continue;
      }
      const values = readF64(join(refDir, ref.values));
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) tally.add(ours[c][r], values[r * cols + c]);
      // The index: time (ps) and the λ values of the state every row was drawn from.
      const nIndex = ref.index_names.length;
      const index = readF64(join(refDir, ref.index));
      for (let r = 0; r < rows; r++) {
        tally.add(w.time[r], index[r * nIndex]);
        const state = w.sampledStates[w.stateIndex[r]];
        if (state.length !== nIndex - 1) {
          failures.push(`${label} file ${i} ${kind}: ${state.length} λ components, reference ${nIndex - 1}`);
          readProblem = true;
          break;
        }
        for (let c = 1; c < nIndex; c++) tally.add(state[c - 1], index[r * nIndex + c]);
      }
      if (kind === "unk") {
        const refStates = ref.columns as number[][];
        if (refStates.length !== w.evalStates.length || refStates.some((s, k) => s.length !== w.evalStates[k].length || s.some((x, j) => x !== w.evalStates[k][j]))) {
          failures.push(`${label} file ${i}: the states of the u_nk columns differ from the reference`);
          readProblem = true;
        }
      }
    }
  }
  // The files every estimator uses. GROMACS: all files. AMBER: all files for TI, and for BAR
  // and MBAR the files that have MBAR energies, as in the reference.
  const present = (kind: "dhdl" | "unk"): AlchemData[] => tables.map((t) => t[kind]).filter((w): w is AlchemData => w !== null);
  const windows: Record<"dhdl" | "unk", AlchemData[]> = { dhdl: present("dhdl"), unk: present("unk") };
  filesTotal += leg.files.length;
  readTotal.merge(tally);
  if (tally.maxRel > READ_LIMIT) failures.push(`${label}: a value read differs by ${fmt(tally.maxRel)} (relative), limit ${READ_LIMIT}`);

  /** Runs one estimator and compares its matrices with the reference; returns the table cell. */
  const compareEstimator = (name: EstimatorName, what: string, ref: EstimatorRef | undefined, compute: () => FreeEnergyMatrix & { overlap?: number[][]; converged?: boolean }): string => {
    if (!ref) return "no reference";
    let ours: ReturnType<typeof compute>;
    try {
      ours = compute();
    } catch (error) {
      if (ref.error) return "both refuse";
      failures.push(`${label} ${name}${what}: FELens raised: ${error instanceof Error ? error.message : String(error)}`);
      return "FELENS FAILED";
    }
    if (ref.error) {
      notes.push(`${label} ${name}${what}: alchemlyb raised ${ref.error}; FELens gave a result that could not be compared`);
      return "alchemlyb failed";
    }
    if (ref.note) notes.push(`${label} ${name}${what}: ${ref.note}`);
    const statesMatch = ours.states.length === ref.states.length && ours.states.every((s, k) => s.length === ref.states[k].length && s.every((x, j) => x === ref.states[k][j]));
    if (!statesMatch) failures.push(`${label} ${name}${what}: the states differ from the reference`);
    const dF = matrixDifference(ours.deltaF, ref.delta_f);
    const ddF = matrixDifference(ours.dDeltaF, ref.d_delta_f);
    let worst = Math.max(dF, ddF);
    let cell = `${fmt(dF)} / ${fmt(ddF)}`;
    if (ref.overlap && ours.overlap) {
      const overlap = matrixDifference(ours.overlap, ref.overlap);
      worst = Math.max(worst, overlap);
      cell += ` / ${fmt(overlap)}`;
    }
    if (ours.converged === false) failures.push(`${label} ${name}${what}: FELens did not converge`);
    let limit = ESTIMATE_LIMIT[name];
    const largestRefError = Math.max(0, ...ref.d_delta_f.flat().filter((x): x is number => x !== null));
    if (largestRefError > ILL_CONDITIONED_ERROR) {
      limit = ILL_CONDITIONED_LIMIT;
      const { delta_f, d_delta_f } = ref.exact ?? ref;
      worst = Math.max(matrixDifference(ours.deltaF, delta_f, true), matrixDifference(ours.dDeltaF, d_delta_f, true));
      if (ref.overlap && ours.overlap) worst = Math.max(worst, matrixDifference(ours.overlap, ref.overlap, true));
      notes.push(`${label} ${name}${what}: the reference has errors up to ${largestRefError.toFixed(0)} kT (states without overlap), so the limit ${ILL_CONDITIONED_LIMIT} relative to max(1, |value|) was used${ref.exact ? " against the answer worked out to 50 digits" : ""}; the largest relative difference is ${fmt(worst)}`);
    }
    if (ref.exact) {
      const { delta_f, d_delta_f } = ref.exact;
      const theirs = `${fmt(matrixDifference(ref.delta_f as number[][], delta_f))} / ${fmt(matrixDifference(ref.d_delta_f as number[][], d_delta_f))}`;
      notes.push(`${label} ${name}${what}: from the answer worked out to 50 digits FELens is ${fmt(matrixDifference(ours.deltaF, delta_f))} / ${fmt(matrixDifference(ours.dDeltaF, d_delta_f))} kT away, alchemlyb ${theirs} kT`);
    }
    if (!(worst <= limit)) failures.push(`${label} ${name}${what}: differs by ${cell} kT (limit ${limit})`);
    return cell;
  };

  const cells: Record<string, string> = {};
  if (readProblem) {
    for (const name of ESTIMATORS) cells[name] = "not run";
  } else {
    cells.TI = compareEstimator("TI", "", leg.estimators.TI, () => tiEstimate(toTiGroups(windows.dhdl)));
    cells.BAR = compareEstimator("BAR", "", leg.estimators.BAR, () => barEstimate(toReducedPotentials(windows.unk)));
    cells.MBAR = compareEstimator("MBAR", "", leg.estimators.MBAR, () => mbarEstimate(toReducedPotentials(windows.unk)));
  }
  readRows.push(`| ${label} | ${leg.files.length} | ${tally.count} | ${tally.count - tally.identical} | ${cells.TI} | ${cells.BAR} | ${cells.MBAR} |`);
  if (readProblem) continue;

  // Decorrelation: the rows kept, as times in ps.
  const kept = { dhdl: [0, 0], unk: [0, 0], burnin: [0, 0] };
  const thinned: Record<"dhdl" | "unk", AlchemData[]> = { dhdl: [], unk: [] };
  let thinProblem = false;
  for (const [i, file] of leg.files.entries()) {
    for (const kind of ["dhdl", "unk"] as const) {
      const lib = kind === "dhdl" ? "dhdl" : "uNk";
      const table = tables[i][kind];
      for (const removeBurnin of [false, true]) {
        const ref = file.error || !table ? undefined : removeBurnin ? file[kind].decorrelated_burnin : file[kind].decorrelated;
        if (!ref) continue;
        const counter = removeBurnin ? kept.burnin : kept[kind];
        let oursTimes: number[] | null = null;
        let oursError = "";
        try {
          const result = decorrelate(table!, lib, { removeBurnin });
          oursTimes = Array.from(result.data.time);
          if (!removeBurnin) thinned[kind].push(result.data);
        } catch (error) {
          oursError = error instanceof Error ? error.message : String(error);
        }
        if (ref.error || !ref.times) {
          if (oursTimes) notes.push(`${label} file ${i} ${kind}${removeBurnin ? " with burn-in removal" : ""}: alchemlyb raised ${ref.error}; FELens kept ${oursTimes.length} rows`);
          continue;
        }
        counter[1]++;
        keptCompared++;
        if (!oursTimes) {
          failures.push(`${label} file ${i} ${kind}: FELens could not decorrelate: ${oursError}`);
          thinProblem = true;
          continue;
        }
        const equal = oursTimes.length === ref.times.length && oursTimes.every((t, k) => t === ref.times![k]);
        if (equal) {
          counter[0]++;
          keptEqual++;
        } else {
          failures.push(`${label} file ${i} ${kind}${removeBurnin ? " with burn-in removal" : ""}: FELens keeps ${oursTimes.length} rows, alchemlyb ${ref.times.length}${oursTimes.length === ref.times.length ? " (other rows)" : ""}`);
        }
      }
    }
  }
  const thinCells: Record<string, string> = {};
  const refThin = leg.estimators_decorrelated ?? {};
  if (thinProblem || thinned.dhdl.length !== windows.dhdl.length || thinned.unk.length !== windows.unk.length) {
    for (const name of ESTIMATORS) thinCells[name] = "not run";
  } else {
    thinCells.TI = compareEstimator("TI", " on kept rows", refThin.TI, () => tiEstimate(toTiGroups(thinned.dhdl)));
    thinCells.BAR = compareEstimator("BAR", " on kept rows", refThin.BAR, () => barEstimate(toReducedPotentials(thinned.unk)));
    thinCells.MBAR = compareEstimator("MBAR", " on kept rows", refThin.MBAR, () => mbarEstimate(toReducedPotentials(thinned.unk)));
  }

  // Forward and backward convergence in tenths of every window.
  const convCells: string[] = [];
  for (const name of ESTIMATORS) {
    const ref = leg.convergence?.[name];
    if (!ref) {
      convCells.push("no reference");
      continue;
    }
    let ours: ReturnType<typeof forwardBackward>;
    try {
      ours = forwardBackward(name === "TI" ? windows.dhdl : windows.unk, name);
    } catch (error) {
      if (ref.error) convCells.push("both refuse");
      else {
        convCells.push("FELENS FAILED");
        failures.push(`${label} convergence ${name}: FELens raised: ${error instanceof Error ? error.message : String(error)}`);
      }
      continue;
    }
    if (ref.error) {
      convCells.push("alchemlyb failed");
      notes.push(`${label} convergence ${name}: alchemlyb raised ${ref.error}; FELens gave a result that could not be compared`);
      continue;
    }
    let worst = 0;
    let bootstrapped = 0;
    for (const [k, point] of ours.entries()) {
      worst = Math.max(worst, difference(point.forward, ref.Forward[k]), difference(point.backward, ref.Backward[k]));
      for (const [mine, theirs] of [[point.forwardError, ref.Forward_Error[k]], [point.backwardError, ref.Backward_Error[k]]] as [number, number | null][]) {
        if (name === "MBAR" && mine > BOOTSTRAP_ABOVE) bootstrapped++;
        else worst = Math.max(worst, difference(mine, theirs));
      }
    }
    if (bootstrapped > 0) notes.push(`${label} convergence MBAR: ${bootstrapped} errors are above ${BOOTSTRAP_ABOVE} kT, where alchemlyb gives a bootstrap error instead; these errors were not compared`);
    convCells.push(fmt(worst));
    if (!(worst <= ESTIMATE_LIMIT[name])) failures.push(`${label} convergence ${name}: differs by ${fmt(worst)} kT (limit ${ESTIMATE_LIMIT[name]})`);
  }
  thinRows.push(`| ${label} | ${kept.dhdl[0]} of ${kept.dhdl[1]} | ${kept.unk[0]} of ${kept.unk[1]} | ${kept.burnin[0]} of ${kept.burnin[1]} | ${thinCells.TI} | ${thinCells.BAR} | ${thinCells.MBAR} | ${convCells.join(" / ")} |`);
}

/** A leg of the reference from its first to its last state, in kT. BAR has errors between neighbours only: these are added in quadrature. */
function totalOf(ref: EstimatorRef | undefined, name: EstimatorName, what: string): { deltaF: number; variance: number } {
  if (!ref || ref.error) throw new Error(`No ${name} reference for ${what}.`);
  const last = ref.states.length - 1;
  const deltaF = ref.delta_f[0][last];
  const errors = name === "BAR" ? ref.states.slice(1).map((_, i) => ref.d_delta_f[i][i + 1]) : [ref.d_delta_f[0][last]];
  if (deltaF === null || errors.includes(null)) throw new Error(`The ${name} reference for ${what} has no total.`);
  return { deltaF, variance: (errors as number[]).reduce((sum, e) => sum + e * e, 0) };
}

// Complex minus solvent the way the page works it out: files into legs by their folders, legs into pairs by their names.
for (const [set, refs] of sets) {
  if (pairLegs(refs.map(({ leg }) => ({ id: leg, label: leg }))).length === 0) continue;
  console.error(`comparing complex minus solvent of ${set} ...`);
  const { parsed, rejected } = parseFiles(
    refs.flatMap(({ leg, engine, files }) =>
      files.map(({ input }, i) => {
        const name = `${i}.${engine === "amber" ? "out" : "xvg"}`;
        return { name, path: `${set}/${leg}/${name}`, text: readFileSync(join(refDir, input), "utf8") };
      }),
    ),
  );
  for (const { path, reason } of rejected) failures.push(`${path}: ${reason}`);
  const legs = groupLegs(parsed);
  const refOf = new Map(refs.map((ref) => [ref.leg, ref]));
  for (const thin of [false, true]) {
    const analyses = new Map(legs.map((leg) => [leg.id, analyzeLeg(leg, { thin, removeBurnin: false })]));
    for (const pair of pairLegs(legs)) {
      const cells = ESTIMATORS.map((name) => {
        const what = `${set} / ${pair.formula} ${name}${thin ? " on kept rows" : ""}`;
        const ours = pairResult(pair, analyses, name, "kT");
        const shown = pairResult(pair, analyses, name, "kcal/mol");
        if ("reason" in ours || "reason" in shown) {
          failures.push(`${what}: FELens gave no number: ${"reason" in ours ? ours.reason : ""}`);
          return "FELENS FAILED";
        }
        let deltaF = 0;
        let variance = 0;
        for (const part of pair.parts) {
          for (const [id, sign] of [[part.bound, 1], [part.solvent, -1]] as const) {
            if (id === undefined) continue;
            const { label } = analyses.get(id)!;
            const ref = refOf.get(label);
            const total = totalOf((thin ? ref?.estimators_decorrelated : ref?.estimators)?.[name], name, `${set} / ${label}`);
            deltaF += sign * total.deltaF;
            variance += total.variance;
          }
        }
        const dF = difference(ours.deltaF, deltaF);
        const ddF = difference(ours.dDeltaF, Math.sqrt(variance));
        if (!(Math.max(dF, ddF) <= ESTIMATE_LIMIT[name])) failures.push(`${what}: differs by ${fmt(dF)} / ${fmt(ddF)} kT (limit ${ESTIMATE_LIMIT[name]})`);
        return `${shown.deltaF.toFixed(2)} ± ${shown.dDeltaF.toFixed(2)} (${fmt(dF)} / ${fmt(ddF)})`;
      });
      pairRows.push(`| ${set} | ${pair.formula} | ${thin ? "kept" : "all"} | ${cells.join(" | ")} |`);
    }
  }
}

const lines: string[] = [];
lines.push(`Reference: alchemlyb ${versions.alchemlyb}, pymbar ${versions.pymbar}, alchemtest ${versions.alchemtest}. FELens ran under Node.js ${process.version}; the last digits of the differences depend on its version. Differences of ΔF and of its error are absolute, in kT.`);
lines.push("");
lines.push("Reading and the estimators on all rows. The estimator cells give the largest difference of ΔF / of its error (/ of the MBAR overlap matrix) over all pairs of states.");
lines.push("");
lines.push("| data set / leg | files | values read | not identical | TI | BAR | MBAR |");
lines.push("|---|---|---|---|---|---|---|");
lines.push(...readRows);
lines.push("");
lines.push(`Total: ${filesTotal} files, ${readTotal.count} values read and compared, ${readTotal.count - readTotal.identical} not bit-identical, largest relative difference ${fmt(readTotal.maxRel)}.`);
if (refusedRows.length > 0) {
  lines.push("");
  lines.push(`Files that alchemlyb refuses and FELens refuses too (${refusedRows.length}), with the reason each gives:`);
  lines.push("");
  lines.push("| data set / leg | file | alchemlyb | FELens |");
  lines.push("|---|---|---|---|");
  lines.push(...refusedRows);
}
lines.push("");
lines.push("Decorrelation and convergence. \"Rows kept\" counts the files whose kept rows are the same rows as in alchemlyb. Convergence gives the largest difference over the 10 forward and 10 backward values and their errors, for TI / BAR / MBAR.");
lines.push("");
lines.push("| data set / leg | rows kept, dH/dλ | rows kept, u_nk | rows kept with burn-in removal | TI on kept rows | BAR on kept rows | MBAR on kept rows | convergence |");
lines.push("|---|---|---|---|---|---|---|---|");
lines.push(...thinRows);
lines.push("");
lines.push(`Total: the kept rows are the same in ${keptEqual} of ${keptCompared} decorrelations.`);
if (pairRows.length > 0) {
  lines.push("");
  lines.push("Complex minus solvent, worked out as on the page: the files sorted into legs, the legs paired by the names of their folders, every leg taken from its first to its last sampled state. In kcal/mol; in brackets the differences of the value / of its error from the same sums over the legs of alchemlyb, in kT.");
  lines.push("");
  lines.push("| data set | legs | rows | TI | BAR | MBAR |");
  lines.push("|---|---|---|---|---|---|");
  lines.push(...pairRows);
  lines.push("");
}
lines.push(`Limits: values read ${READ_LIMIT} (relative); ΔF and errors TI ${ESTIMATE_LIMIT.TI}, BAR ${ESTIMATE_LIMIT.BAR}, MBAR ${ESTIMATE_LIMIT.MBAR} kT; ${ILL_CONDITIONED_LIMIT} relative to max(1, |value|) where the reference error is above ${ILL_CONDITIONED_ERROR} kT.`);
if (notes.length > 0) {
  lines.push("");
  lines.push("Notes on the reference:");
  for (const n of notes) lines.push(`- ${n}`);
}
lines.push("");
if (failures.length > 0) {
  lines.push(`${failures.length} ${failures.length === 1 ? "difference" : "differences"} above the limits or other problems:`);
  for (const f of failures) lines.push(`- ${f}`);
} else {
  lines.push("No difference above the limits.");
}
console.log(lines.join("\n"));
if (writePath) writeFileSync(writePath, lines.join("\n") + "\n");
process.exit(failures.length > 0 ? 1 : 0);
