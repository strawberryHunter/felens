import { KJ_TO_KCAL, R_KJ_PER_MOL_K } from "./constants";
import type { AlchemData } from "./types";

/**
 * What one AMBER output file (the mdout of a free-energy run) holds. The two tables have rows
 * of their own: dV/dλ is printed every `ntpr` steps, the MBAR energies every `bar_intervall`
 * steps. AMBER writes kcal/mol; the tables are reduced (kT at the `temp0` of the file). Times
 * are in ps.
 */
export interface AmberOut {
  /** dV/dλ of every printed step; null when the file has none. */
  gradients: AlchemData | null;
  /** Energy of every MBAR block at every MBAR λ, relative to the λ of the run; null when the file has none. */
  potentials: AlchemData | null;
}

/** Name of the one λ component of an AMBER run, after its input keyword. */
export const AMBER_LAMBDA = "clambda";

/** A decimal number as AMBER prints it (alchemlyb `_FP_RE`). */
const NUMBER = "[+-]?(\\d+(\\.\\d*)?|\\.\\d+)([eE][+-]?\\d+)?";

/** Boltzmann constant in kcal/(mol K), computed as alchemlyb does for AMBER. */
const K_B = R_KJ_PER_MOL_K * KJ_TO_KCAL;

/**
 * A number with four decimals as Python's "%6.4f" writes it. Python rounds an exact tie to the
 * even digit, `toFixed` rounds it up: 0.03125 is "0.0312" in Python.
 */
export function fixed4(x: number): string {
  if (!Number.isFinite(x)) return String(x);
  const magnitude = Math.abs(x);
  let digits = magnitude.toFixed(4);
  // toFixed(100) gives the digits of the stored number itself; a tie is a 5 followed by zeros.
  const exact = magnitude.toFixed(100);
  const cut = exact.indexOf(".") + 5;
  if (/^50*$/.test(exact.slice(cut))) {
    const down = exact.slice(0, cut);
    if (Number(down[down.length - 1]) % 2 === 0) digits = down;
  }
  return ((x < 0 || Object.is(x, -0) ? "-" : "") + digits).padStart(6, " ");
}

/** Longest line that is kept whole, in characters. Of a longer one (a crash of a disk can leave a stretch of zeros) the start is kept. */
const MAX_LINE = 1 << 20;
/** Lines the settings of a run can take, far more than AMBER prints before its first step. */
const MAX_HEADER = 500_000;

/** A step of the reading that asks for the next lines of the file with `yield`, and gets undefined at its end. */
type Reading<T> = Generator<undefined, T, string[] | undefined>;

/** The lines of a file, read forward (alchemlyb `SectionParser`). */
class Lines {
  private part: string[] = [];
  private at = 0;
  private ended = false;
  /** The lines read so far, until `rewind`. */
  private passed: string[] | null = [];
  private readonly patterns = new Map<string, RegExp>();

  *next(): Reading<string | undefined> {
    // A file that goes on like this without its first step is no output file of AMBER: for the header it is over.
    if (this.passed && this.passed.length >= MAX_HEADER) return undefined;
    while (this.at >= this.part.length) {
      if (this.ended) return undefined;
      const part = yield;
      if (part === undefined) this.ended = true;
      this.part = part ?? [];
      this.at = 0;
    }
    const line = this.part[this.at++];
    this.passed?.push(line);
    return line;
  }

  /** Goes back to the first line of the file, once. */
  rewind(): void {
    this.part = [...(this.passed ?? []), ...this.part.slice(this.at)];
    this.at = 0;
    this.passed = null;
  }

  /** Passes `count` lines and returns the one after them, when there is one. */
  *skipLines(count: number): Reading<string | undefined> {
    for (let i = 0; i < count; i++) yield* this.next();
    return yield* this.next();
  }

  /** Moves past the first line that matches; false when no line does. */
  *skipAfter(pattern: RegExp): Reading<boolean> {
    for (let line = yield* this.next(); line !== undefined; line = yield* this.next()) if (pattern.test(line)) return true;
    return false;
  }

  /**
   * The values of `fields` (written "name = value") in the lines from the one matching `start`
   * up to the one matching `end`; null for a field that is not there, Infinity for a value
   * AMBER printed as stars. Reading stops at a line matching `limit`. `first` is a line that
   * was read already and belongs to the section.
   */
  *extractSection(start: RegExp, end: RegExp, fields: readonly string[], limit?: RegExp, first?: string): Reading<(number | null)[]> {
    let inside = false;
    const parts: string[] = [];
    for (let line = first ?? (yield* this.next()); line !== undefined; line = yield* this.next()) {
      if (limit?.test(line)) break;
      if (start.test(line)) inside = true;
      if (inside) {
        if (end.test(line)) break;
        parts.push(line);
      }
    }
    const text = parts.join("");
    return fields.map((field) => {
      let pattern = this.patterns.get(field);
      // The field goes into the pattern as it is, as in alchemlyb: the dot of "0.2500" matches any character.
      if (!pattern) this.patterns.set(field, (pattern = new RegExp(` ${field}\\s*=\\s*(\\*+|${NUMBER}|\\d+)`)));
      const match = pattern.exec(text);
      if (!match) return null;
      return match[1].includes("*") ? Infinity : Number(match[1]);
    });
  }
}

/** The λ values the MBAR energies are written at, as the strings of the file (alchemlyb `_process_mbar_lambdas`). */
function* mbarLambdaNames(lines: Lines): Reading<string[]> {
  const names: string[] = [];
  let inside = false;
  for (let line = yield* lines.next(); line !== undefined; line = yield* lines.next()) {
    if (line.startsWith("    MBAR - lambda values considered:")) {
      inside = true;
      continue;
    }
    if (!inside) continue;
    if (line.startsWith("    Extra")) break;
    const words = line.split(/\s+/).filter((word) => word !== "");
    // "  12 total:  0.0000 0.0479 ..."; AMBER continues a long list on further lines.
    names.push(...(line.includes("total") ? words.slice(2) : words));
  }
  return names;
}

function table(temperature: number, clambda: number, time: Float64Array, notes: string[]): AlchemData {
  return {
    temperature,
    temperatureSource: "file",
    lambdaNames: [AMBER_LAMBDA],
    time,
    sampledStates: [[clambda]],
    stateIndex: new Int32Array(time.length),
    dhdl: [],
    evalStates: [],
    uNk: [],
    notes: [...notes],
  };
}

/**
 * Reads an AMBER output file of a free-energy run (pmemd or sander, `icfe = 1`), as
 * `alchemlyb.parsing.amber.extract` does: dV/dλ of every printed step and, with `ifmbar = 1`,
 * the energies at the MBAR λ values. The temperature is the `temp0` of the file, in K.
 */
export function parseAmberOut(text: string): AmberOut {
  const reader = new AmberReader();
  reader.push(new TextEncoder().encode(text));
  return reader.finish();
}

/**
 * Reads an AMBER output file from its bytes, part by part, with the rules of `parseAmberOut`: a
 * file of any size needs only the memory of its values. `push` takes the parts in their order, cut
 * anywhere, and fails as soon as the file cannot be used; `finish` gives the tables.
 */
export class AmberReader {
  private readonly decoder = new TextDecoder();
  private readonly reading = readAmberOut();
  /** Start of a line whose end has not come yet. */
  private open = "";

  constructor() {
    this.reading.next(); // up to the point where it asks for the first lines
  }

  push(bytes: Uint8Array): void {
    const text = this.open + this.decoder.decode(bytes, { stream: true });
    // A carriage return at the very end may be the first half of a line end.
    const half = text.endsWith("\r") ? 1 : 0;
    const lines = text.slice(0, text.length - half).split(/\r\n|\n|\r/);
    this.open = lines.pop()!.slice(0, MAX_LINE) + (half ? "\r" : "");
    if (lines.length > 0) this.reading.next(lines);
  }

  finish(): AmberOut {
    const lines = (this.open + this.decoder.decode()).split("\r");
    if (lines[lines.length - 1] === "") lines.pop();
    if (lines.length > 0) this.reading.next(lines);
    const last = this.reading.next(undefined);
    if (!last.done) throw new Error("The reading of an AMBER output file went on after its last line.");
    return last.value;
  }
}

function* readAmberOut(): Reading<AmberOut> {
  const notes: string[] = [];

  // The settings of the run (alchemlyb `file_validation`).
  const lines = new Lines();
  if ((yield* lines.skipLines(5)) === undefined) throw new Error("The file holds no data.");
  if (!(yield* lines.skipAfter(/^   2.  CONTROL  DATA  FOR  THE  RUN/))) throw new Error('No "CONTROL DATA" section: this is not the output file (mdout) of an AMBER run.');
  const [ntpr] = yield* lines.extractSection(/^Nature and format of output:/, /^$/, ["ntpr"]);
  const [dt] = yield* lines.extractSection(/Molecular dynamics:/, /^$/, ["dt"]);
  const [temperature] = yield* lines.extractSection(/temperature regulation:/, /^$/, ["temp0"]);
  if (temperature === null || temperature === 0) throw new Error('No "temp0" record: the file does not state the temperature of the run. Runs without temperature control are not read.');
  if (!(temperature > 0) || !Number.isFinite(temperature)) throw new Error(`The temperature of the run (temp0) reads ${temperature} K, which cannot be used.`);
  const [clambda] = yield* lines.extractSection(/^Free energy options:/, /^$/, ["clambda"], /^---/);
  if (clambda === null) throw new Error('No free-energy section with "clambda": the run was not a free-energy run (icfe = 1).');
  const [ifmbar, barInterval, mbarStates] = yield* lines.extractSection(/^FEP MBAR options:/, /^$/, ["ifmbar", "bar_intervall", "mbar_states"], /^---/);
  let haveMbar = ifmbar !== null && ifmbar !== 0;
  let mbarLambdas: string[] = [];
  let mbarIndex = -1;
  if (haveMbar) {
    mbarLambdas = yield* mbarLambdaNames(lines);
    const own = fixed4(clambda);
    mbarIndex = mbarLambdas.indexOf(own);
    if (mbarIndex < 0) {
      haveMbar = false;
      notes.push(`The λ of the run (${own.trim()}) is not among the λ values of its MBAR energies (${mbarLambdas.join(", ")}), so the MBAR energies were left out.`);
    } else if (mbarLambdas.length !== mbarStates) {
      throw new Error(`The file lists ${mbarLambdas.length} λ values for the MBAR energies but states mbar_states = ${mbarStates ?? "nothing"}.`);
    }
  }
  if (!(yield* lines.skipAfter(/^   3.  ATOMIC /))) throw new Error('No "ATOMIC COORDINATES" section: the file ends before the run started.');
  const [t0] = yield* lines.extractSection(/^ begin time/, /^$/, ["coords"]);
  if (t0 === null) throw new Error("The file does not state the time the run started at (begin time read from input coords).");
  if (!(yield* lines.skipAfter(/^   4.  RESULTS/))) throw new Error('No "RESULTS" section: the file ends before the first step was written.');

  // The values (alchemlyb `extract`). AMBER energies are in kcal/mol.
  const beta = 1 / (K_B * temperature);
  const dvdl: number[] = [];
  const energies: number[][] = mbarLambdas.map(() => []);
  let finished = false;
  let positive = 0;
  let lastStep: number | null = -1;
  lines.rewind();
  yield* lines.skipLines(5);
  for (let line = yield* lines.next(); line !== undefined; line = yield* lines.next()) {
    if (line.includes("      A V E R A G E S   O V E R")) {
      // alchemlyb skips "after a line matching ^|=====", a pattern every line matches: one line is passed.
      yield* lines.next();
    } else if (line.startsWith(" NSTEP")) {
      // Both TI regions print the step; the repeat, and the averages of the same step, are passed over.
      const [step, value] = yield* lines.extractSection(/^ NSTEP/, /^ ---/, ["NSTEP", "DV/DL"], undefined, line);
      if (step !== lastStep && value !== null && step !== null) {
        if (finished) throw new Error("dV/dλ values follow the TIMINGS section: the file looks like several output files joined into one. Give the files one by one.");
        dvdl.push(value);
        lastStep = step;
      }
    } else if (line.startsWith("MBAR Energy analysis") && haveMbar) {
      if (finished) throw new Error("MBAR energies follow the TIMINGS section: the file looks like several output files joined into one. Give the files one by one.");
      const block = yield* lines.extractSection(/^MBAR/, /^ ---/, mbarLambdas, undefined, line);
      const missing = block.findIndex((energy) => energy === null);
      if (missing >= 0) throw new Error(`MBAR block ${energies[0].length + 1} has no energy at λ = ${mbarLambdas[missing]}, which the header of the file lists.`);
      const reference = block[mbarIndex] as number;
      for (const [k, energy] of (block as number[]).entries()) {
        if (energy > 0) positive++;
        energies[k].push(beta * (energy - reference));
      }
    } else if (line === "   5.  TIMINGS") {
      finished = true;
    }
  }

  if (!finished) notes.push("The run did not reach its end (no TIMINGS section): the file holds what was written until it stopped.");
  // AMBER prints stars for a number that does not fit its field; alchemlyb reads them as +∞.
  const starEnergies = energies.reduce((n, column) => n + column.filter((x) => !Number.isFinite(x)).length, 0);
  if (positive > 0) {
    const stars = starEnergies > 0 ? `; ${starEnergies} of them did not fit the field AMBER prints them in (stars) and count as +∞` : "";
    notes.push(`${positive} MBAR ${positive === 1 ? "energy is" : "energies are"} above 0 kcal/mol${stars}.`);
  }
  const starGradients = dvdl.filter((x) => x === Infinity).length;
  if (starGradients > 0) notes.push(`${starGradients} dV/dλ ${starGradients === 1 ? "value" : "values"} did not fit the field AMBER prints them in (stars) and ${starGradients === 1 ? "is" : "are"} not finite.`);
  const mbarRows = haveMbar ? energies[0].length : 0;
  if (haveMbar && mbarRows === 0) notes.push("MBAR is switched on (ifmbar = 1) but the file holds no MBAR energies.");
  if (dvdl.length === 0 && mbarRows === 0) throw new Error("The file holds no dV/dλ values and no MBAR energies.");
  if (dt === null) throw new Error('The file does not state the time step ("dt").');

  let gradients: AlchemData | null = null;
  if (dvdl.length > 0) {
    if (ntpr === null) throw new Error('The file does not state how often energies are printed ("ntpr").');
    const time = Float64Array.from(dvdl, (_, i) => t0 + (i + 1) * dt * ntpr);
    gradients = table(temperature, clambda, time, notes);
    gradients.dhdl = [Float64Array.from(dvdl, (value) => value * beta)];
  }
  let potentials: AlchemData | null = null;
  if (mbarRows > 0) {
    if (barInterval === null) throw new Error('The file does not state how often MBAR energies are written ("bar_intervall").');
    const time = Float64Array.from(energies[0], (_, i) => t0 + (i + 1) * dt * barInterval);
    potentials = table(temperature, clambda, time, notes);
    potentials.evalStates = mbarLambdas.map((name) => [Number(name)]);
    potentials.uNk = energies.map((column) => Float64Array.from(column));
  }
  return { gradients, potentials };
}
