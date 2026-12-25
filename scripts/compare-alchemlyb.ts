/**
 * Compares FELens with alchemlyb, value by value, on the GROMACS data sets of alchemtest.
 *
 *   1. python scripts/reference/alchemlyb_ref.py validation/reference     (needs alchemlyb, alchemtest)
 *   2. npm run compare-alchemlyb -- validation/reference [--write validation/alchemlyb-gromacs.md]
 *
 * Step 1 writes the input files and what alchemlyb reads and computes from them. This script
 * reads the same input files with the FELens reader, compares every number of the dH/dλ and
 * u_nk tables (kT), and then compares the free energy matrices of TI, BAR and MBAR, their
 * errors and the MBAR overlap matrix (kT). It exits with code 1 when a difference is above the
 * limits below.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { barEstimate } from "../src/lib/bar";
import { toReducedPotentials, toTiGroups } from "../src/lib/dataset";
import { parseGmxDhdl } from "../src/lib/gmxDhdl";
import { mbarEstimate } from "../src/lib/mbar";
import { tiEstimate } from "../src/lib/ti";
import type { AlchemData } from "../src/lib/types";

/** Largest relative difference allowed for a value read from a file (kT). */
const READ_LIMIT = 1e-12;
/** Largest difference allowed for a free energy difference or its error, in kT, relative to max(1, |value|). */
const ESTIMATE_LIMIT: Record<string, number> = { TI: 1e-10, BAR: 1e-8, MBAR: 1e-8 };

interface TableRef {
  shape: [number, number];
  columns: (string | number[])[];
  index_names: string[];
  values: string;
  index: string;
  error?: string;
}
interface FileRef {
  input: string;
  source: string;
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
  theta?: (number | null)[][];
  means?: (number | null)[][];
  seconds: number;
  /** Set when the reference was not computed with the default settings of alchemlyb. */
  note?: string;
}
interface LegRef {
  set: string;
  leg: string;
  files: FileRef[];
  estimators: Record<string, EstimatorRef>;
}

function readF64(path: string): Float64Array {
  const buf = readFileSync(path);
  return new Float64Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

class Tally {
  count = 0;
  identical = 0;
  maxAbs = 0;
  maxRel = 0;
  mismatched = 0;
  add(ours: number, ref: number): void {
    this.count++;
    if (Object.is(ours, ref) || ours === ref || (Number.isNaN(ours) && Number.isNaN(ref))) {
      this.identical++;
      return;
    }
    if (Number.isNaN(ours) !== Number.isNaN(ref)) {
      this.mismatched++;
      this.maxAbs = Infinity;
      this.maxRel = Infinity;
      return;
    }
    const abs = Math.abs(ours - ref);
    const rel = abs / Math.max(Math.abs(ref), Number.MIN_VALUE);
    if (abs > this.maxAbs) this.maxAbs = abs;
    if (rel > this.maxRel) this.maxRel = rel;
  }
  merge(other: Tally): void {
    this.count += other.count;
    this.identical += other.identical;
    this.mismatched += other.mismatched;
    this.maxAbs = Math.max(this.maxAbs, other.maxAbs);
    this.maxRel = Math.max(this.maxRel, other.maxRel);
  }
}

/** Largest difference of two matrices relative to max(1, |reference|); NaN must match NaN. */
function matrixDifference(ours: number[][], ref: (number | null)[][]): { max: number; shape: boolean } {
  if (ours.length !== ref.length || ours.some((row, i) => row.length !== ref[i].length)) return { max: Infinity, shape: false };
  let max = 0;
  for (let i = 0; i < ours.length; i++) {
    for (let j = 0; j < ours[i].length; j++) {
      const r = ref[i][j];
      const o = ours[i][j];
      if (r === null) {
        if (Number.isFinite(o)) max = Infinity;
        continue;
      }
      if (!Number.isFinite(o)) {
        max = Infinity;
        continue;
      }
      const d = Math.abs(o - r) / Math.max(1, Math.abs(r));
      if (d > max) max = d;
    }
  }
  return { max, shape: true };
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

const lines: string[] = [];
const failures: string[] = [];
const notes: string[] = [];
const readTotal = new Tally();
let filesTotal = 0;
const out = (line: string) => {
  lines.push(line);
  console.log(line);
};

out(`Reference: alchemlyb ${versions.alchemlyb}, pymbar ${versions.pymbar}, alchemtest ${versions.alchemtest}. All differences are in kT.`);
out("");
out("| data set / leg | files | values read | not identical | largest rel. diff. read | TI ΔF / error | BAR ΔF / error | MBAR ΔF / error | MBAR overlap |");
out("|---|---|---|---|---|---|---|---|---|");

for (const legFile of legFiles) {
  const leg = JSON.parse(readFileSync(join(refDir, legFile), "utf8")) as LegRef;
  const label = `${leg.set} / ${leg.leg}`;
  const tally = new Tally();
  const windows: AlchemData[] = [];
  let readProblem = false;
  for (const [i, file] of leg.files.entries()) {
    const text = readFileSync(join(refDir, file.input), "utf8");
    let w: AlchemData;
    try {
      w = parseGmxDhdl(text, file.temperature_given ? { temperature: file.temperature } : {});
    } catch (error) {
      failures.push(`${label} file ${i}: FELens could not read it: ${error instanceof Error ? error.message : String(error)}`);
      readProblem = true;
      continue;
    }
    windows.push(w);
    if (w.temperature !== file.temperature) failures.push(`${label} file ${i}: temperature ${w.temperature} K, reference ${file.temperature} K`);
    for (const kind of ["dhdl", "unk"] as const) {
      const ref = file[kind];
      const ours = kind === "dhdl" ? w.dhdl : w.uNk;
      if (ref.error) {
        failures.push(`${label} file ${i} ${kind}: alchemlyb raised ${ref.error}`);
        readProblem = true;
        continue;
      }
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
      // The states of the u_nk columns.
      if (kind === "unk") {
        const refStates = ref.columns as number[][];
        if (refStates.length !== w.evalStates.length || refStates.some((s, k) => s.length !== w.evalStates[k].length || s.some((x, j) => x !== w.evalStates[k][j]))) {
          failures.push(`${label} file ${i}: the states of the u_nk columns differ from the reference`);
          readProblem = true;
        }
      }
    }
  }
  filesTotal += leg.files.length;
  readTotal.merge(tally);
  if (tally.maxRel > READ_LIMIT) failures.push(`${label}: a value read differs by ${fmt(tally.maxRel)} (relative), limit ${READ_LIMIT}`);

  const cells: Record<string, string> = { TI: "not run", BAR: "not run", MBAR: "not run", overlap: "not run" };
  if (!readProblem) {
    const run = <T extends { deltaF: number[][]; dDeltaF: number[][]; states: number[][] }>(name: string, compute: () => T): T | null => {
      const ref = leg.estimators[name];
      if (!ref) {
        cells[name] = "no reference";
        return null;
      }
      let ours: T;
      try {
        ours = compute();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (ref.error) {
          cells[name] = "both refuse";
          return null;
        }
        cells[name] = "FELENS FAILED";
        failures.push(`${label} ${name}: FELens raised: ${message}`);
        return null;
      }
      if (ref.error) {
        cells[name] = "alchemlyb failed";
        failures.push(`${label} ${name}: alchemlyb raised ${ref.error}, FELens gave ΔF = ${ours.deltaF[0][ours.deltaF.length - 1]} kT`);
        return ours;
      }
      if (ref.note) notes.push(`${label} ${name}: ${ref.note}`);
      const statesMatch = ours.states.length === ref.states.length && ours.states.every((s, k) => s.length === ref.states[k].length && s.every((x, j) => x === ref.states[k][j]));
      const dF = matrixDifference(ours.deltaF, ref.delta_f);
      const ddF = matrixDifference(ours.dDeltaF, ref.d_delta_f);
      cells[name] = `${fmt(dF.max)} / ${fmt(ddF.max)}`;
      if (!statesMatch) failures.push(`${label} ${name}: the states differ from the reference`);
      if (!(dF.max <= ESTIMATE_LIMIT[name]) || !(ddF.max <= ESTIMATE_LIMIT[name])) failures.push(`${label} ${name}: ΔF differs by ${fmt(dF.max)}, its error by ${fmt(ddF.max)} kT (limit ${ESTIMATE_LIMIT[name]})`);
      return ours;
    };
    run("TI", () => tiEstimate(toTiGroups(windows)));
    run("BAR", () => barEstimate(toReducedPotentials(windows)));
    const mbar = run("MBAR", () => mbarEstimate(toReducedPotentials(windows)));
    const refMbar = leg.estimators.MBAR;
    if (mbar && refMbar && !refMbar.error && refMbar.overlap) {
      const overlap = matrixDifference(mbar.overlap, refMbar.overlap);
      cells.overlap = fmt(overlap.max);
      if (!(overlap.max <= ESTIMATE_LIMIT.MBAR)) failures.push(`${label} MBAR: the overlap matrix differs by ${fmt(overlap.max)} (limit ${ESTIMATE_LIMIT.MBAR})`);
      if (!mbar.converged) failures.push(`${label} MBAR: FELens did not converge`);
    }
  }
  out(`| ${label} | ${leg.files.length} | ${tally.count} | ${tally.count - tally.identical} | ${fmt(tally.maxRel)} | ${cells.TI} | ${cells.BAR} | ${cells.MBAR} | ${cells.overlap} |`);
}

out("");
out(`Total: ${filesTotal} files, ${readTotal.count} values read and compared, ${readTotal.count - readTotal.identical} not bit-identical, largest relative difference ${fmt(readTotal.maxRel)}.`);
out(`Limits: values read ${READ_LIMIT} (relative); ΔF and errors TI ${ESTIMATE_LIMIT.TI}, BAR ${ESTIMATE_LIMIT.BAR}, MBAR ${ESTIMATE_LIMIT.MBAR} kT relative to max(1, |value|).`);
if (notes.length > 0) {
  out("");
  out("Notes on the reference:");
  for (const n of notes) out(`- ${n}`);
}
if (failures.length > 0) {
  out("");
  out(`${failures.length} ${failures.length === 1 ? "difference" : "differences"} above the limits or other problems:`);
  for (const f of failures) out(`- ${f}`);
} else {
  out("No difference above the limits.");
}
if (writePath) writeFileSync(writePath, lines.join("\n") + "\n");
process.exit(failures.length > 0 ? 1 : 0);
