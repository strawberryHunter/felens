import { beta } from "./constants";
import { sameLambda, type AlchemData } from "./types";

/**
 * Reader for the GROMACS free-energy output `dhdl.xvg` (written by `mdrun -dhdl` or
 * `gmx energy -odh`). It follows the rules of `alchemlyb.parsing.gmx` (alchemlyb 2.5.0,
 * BSD-3-Clause) so that both give the same numbers:
 *
 * - columns are named by the `@ sN legend` lines, the first column is the time (ps);
 * - a column whose legend repeats an earlier one is dropped;
 * - the number of fields of the first data line is the width of the table; a line with another
 *   number of fields, or with a field that is not a number, is skipped;
 * - dH/dλ columns are those whose legend holds a λ name of the header ("coul-lambda", ...);
 * - ΔH columns are those whose legend holds `\xD\f{}H \xl\f{}`; the reduced potential is
 *   u = β (ΔH + pV + U) with the "pV" and "Total Energy" / "Potential Energy" columns when present;
 * - energies in the file are kJ/mol; they are divided by kT with R = 8.31446261815324e-3 kJ/(mol K).
 *
 * Differences from alchemlyb: the temperature is read from the subtitle ("T = 300 (K)") when it is
 * not given; a line with `inf` is skipped (alchemlyb keeps it); blank lines inside the header are
 * allowed.
 */

const DELTA_H_MARK = "\\xD\\f{}H \\xl\\f{}";
const THERMODYNAMIC_STATE = "Thermodynamic state";
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** Longest line that is read, in bytes. A longer one (a crash of a disk can leave a stretch of zeros) is no row of numbers. */
const MAX_LINE = 1 << 20;
/** Numbers per block of the table. */
const BLOCK = 1 << 17;
/** The powers of ten that a double holds exactly. */
const TEN = Array.from({ length: 23 }, (_, i) => Number(`1e${i}`));
const NOTHING = new Uint8Array(0);

export interface GmxDhdlOptions {
  /** Temperature in K. When left out it is read from the subtitle of the file. */
  temperature?: number;
}

/** The numbers of a file: `rows` rows of `width` numbers, one row after the other, in blocks of whole rows. */
interface Table {
  blocks: Float64Array[];
  /** Fields of the first data line; -1 before it. */
  width: number;
  rows: number;
  /** Lines that are no rows of the table. */
  skipped: number;
}

interface Header {
  /** The `@` and `#` lines at the top, trimmed. */
  raw: string[];
  subtitle: string | null;
  xaxis: string | null;
  /** Legend text of set N (`@ sN legend "..."`). */
  legends: Map<number, string>;
}

function stripChars(text: string, chars: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && chars.includes(text[start])) start++;
  while (end > start && chars.includes(text[end - 1])) end--;
  return text.slice(start, end);
}

/** Splits off the first whitespace-separated word: "a  b c" gives ["a", "b c"]. */
function splitFirst(text: string): string[] {
  const m = text.match(/^\s*(\S+)(?:\s+([\s\S]*))?$/);
  if (!m) return [];
  return m[2] === undefined || m[2] === "" ? [m[1]] : [m[1], m[2]];
}

/** Takes in one line of the header, trimmed: `# comment` or `@ key [subkey] value`. */
function readHeaderLine(header: Header, line: string): void {
  header.raw.push(line);
  if (line.startsWith("#")) return;
  // The value is the rest of the line without the quotes around it.
  let parts = splitFirst(line.slice(1));
  if (parts.length === 0) return;
  const key = parts[0];
  let subkey: string | null = null;
  if (parts.length > 1 && parts[1][0] !== '"') {
    parts = splitFirst(parts[1]);
    subkey = parts[0];
  }
  const value = stripChars((parts[1] ?? "").trimEnd(), '"');
  const set = key.match(/^s(\d+)$/);
  if (set && subkey === "legend") header.legends.set(Number(set[1]), value);
  else if (key === "subtitle" && subkey === null) header.subtitle = value;
  else if (key === "xaxis" && subkey === "label") header.xaxis = value;
}

/** Reads "0.2500" or "(0.9500, 0.0000)" as a λ vector. */
function parseLambdaVector(text: string, where: string): number[] {
  const inner = stripChars(text.trim(), '"()');
  const values = inner.split(",").map((part) => Number(part.trim()));
  if (inner.trim() === "" || values.some((v) => !Number.isFinite(v))) throw new Error(`Cannot read the λ values in ${where}: "${text.trim()}".`);
  return values;
}

function wordsWithLambda(text: string): string[] {
  return text
    .split(/\s+/)
    .filter((word) => word.includes("lambda"))
    .map((word) => stripChars(word, ")(,"));
}

/** Reads the text of a GROMACS dhdl.xvg file. Energies come out in kT, the time in ps. */
export function parseGmxDhdl(text: string, options: GmxDhdlOptions = {}): AlchemData {
  const reader = new GmxDhdlReader(options);
  reader.push(new TextEncoder().encode(text));
  return reader.finish();
}

/**
 * Reads a dhdl.xvg file from its bytes, part by part: a file of any size needs only the memory of
 * its numbers. `push` takes the parts in their order, cut anywhere, and fails as soon as the
 * header shows that the file cannot be used; `finish` gives the table.
 */
export class GmxDhdlReader {
  private readonly table: Table = { blocks: [], width: -1, rows: 0, skipped: 0 };
  /** The last block of the table, and how many of its numbers are filled. */
  private block = new Float64Array(0);
  private used = 0;
  private readonly decoder = new TextDecoder();
  private readonly header: Header = { raw: [], subtitle: null, xaxis: null, legends: new Map() };
  private inHeader = true;
  /** Temperature in K, known once the header is read. */
  private temperature = 0;
  /** Start of a line whose end has not come yet; `endless` when it is longer than a line can be, and dropped. */
  private open = NOTHING;
  private endless = false;

  constructor(private readonly options: GmxDhdlOptions = {}) {}

  push(bytes: Uint8Array): void {
    let start = 0;
    if (this.open.length > 0 || this.endless) {
      const end = bytes.indexOf(10);
      this.keep(end < 0 ? bytes : bytes.subarray(0, end));
      if (end < 0) return;
      this.endOpenLine();
      start = end + 1;
    }
    for (let end = bytes.indexOf(10, start); end >= 0; end = bytes.indexOf(10, start)) {
      this.readLine(bytes, start, end, end - start > MAX_LINE);
      start = end + 1;
    }
    this.keep(bytes.subarray(start));
  }

  private keep(part: Uint8Array): void {
    if (this.endless || this.open.length + part.length > MAX_LINE) {
      this.open = NOTHING;
      this.endless = true;
      return;
    }
    const joined = new Uint8Array(this.open.length + part.length);
    joined.set(this.open);
    joined.set(part, this.open.length);
    this.open = joined;
  }

  private endOpenLine(): void {
    const { open, endless } = this;
    this.open = NOTHING;
    this.endless = false;
    this.readLine(open, 0, open.length, endless);
  }

  /** The header is over: the temperature (K), given by the caller or else "T = 300 (K)" in the subtitle. */
  private endHeader(): void {
    this.inHeader = false;
    if (this.options.temperature === undefined) {
      const m = this.header.subtitle?.match(/T\s*=\s*([0-9.eE+-]+)\s*\(K\)/);
      if (!m || !Number.isFinite(Number(m[1]))) throw new Error('The file does not state its temperature (no "T = ... (K)" in the subtitle). Give the temperature in K.');
      this.temperature = Number(m[1]);
    } else {
      this.temperature = this.options.temperature;
    }
    beta(this.temperature); // refuses a temperature that is none
  }

  /** One line without its end: bytes[start..end). */
  private readLine(bytes: Uint8Array, start: number, end: number, endless: boolean): void {
    const { table } = this;
    if (table.width < 0) {
      const line = endless ? "" : this.decoder.decode(bytes.subarray(start, end)).trim();
      if (line.length === 0 && !endless) return;
      if (this.inHeader && (line.startsWith("#") || line.startsWith("@"))) {
        readHeaderLine(this.header, line);
        return;
      }
      this.endHeader();
      // The first data line sets the number of columns; no row fits an endless one.
      table.width = endless ? 0 : line.split(/\s+/).length;
    }
    if (endless) {
      table.skipped++;
      return;
    }
    if (this.used + table.width > this.block.length) {
      this.block = new Float64Array(Math.max(1, Math.floor(BLOCK / table.width)) * table.width);
      table.blocks.push(this.block);
      this.used = 0;
    }
    let fields = this.readNumbers(bytes, start, end);
    if (fields < 0) fields = this.readUnusual(this.decoder.decode(bytes.subarray(start, end)).trim());
    if (fields === 0) return;
    if (fields !== table.width) {
      table.skipped++;
      return;
    }
    this.used += table.width;
    table.rows++;
  }

  /**
   * Puts the numbers of a line into the next row of the table and returns how many there are; -1 when
   * the line holds something else than plain decimal numbers with spaces or tabs between them. A number
   * of up to 15 digits is a whole number and a power of ten, both exact in a double, and one division or
   * multiplication of the two rounds to the same double as `Number` does.
   */
  private readNumbers(bytes: Uint8Array, start: number, end: number): number {
    const { block, used } = this;
    const { width } = this.table;
    let fields = 0;
    let at = start;
    for (;;) {
      while (at < end && (bytes[at] === 32 || bytes[at] === 9 || bytes[at] === 13)) at++;
      if (at >= end) return fields;
      const negative = bytes[at] === 45; // "-"
      if (negative || bytes[at] === 43) at++;
      let whole = 0;
      let digits = 0; // without leading zeros
      let power = 0;
      const first = at;
      let d = 0;
      while (at < end && (d = bytes[at] - 48) >= 0 && d <= 9) {
        whole = whole * 10 + d;
        if (whole > 0) digits++;
        at++;
      }
      let read = at - first;
      if (at < end && bytes[at] === 46) {
        const point = ++at;
        while (at < end && (d = bytes[at] - 48) >= 0 && d <= 9) {
          whole = whole * 10 + d;
          if (whole > 0) digits++;
          at++;
        }
        power = point - at;
        read += at - point;
      }
      if (read === 0) return -1;
      if (at < end && (bytes[at] === 101 || bytes[at] === 69)) {
        at++;
        const minus = at < end && bytes[at] === 45;
        if (minus || (at < end && bytes[at] === 43)) at++;
        const from = at;
        let exponent = 0;
        while (at < end && (d = bytes[at] - 48) >= 0 && d <= 9) {
          exponent = exponent * 10 + d;
          at++;
        }
        if (at === from) return -1;
        power += minus ? -exponent : exponent;
      }
      if (at < end && bytes[at] !== 32 && bytes[at] !== 9 && bytes[at] !== 13) return -1;
      if (digits > 15 || power < -22 || power > 22) return -1;
      const value = power < 0 ? whole / TEN[-power] : whole * TEN[power];
      if (fields < width) block[used + fields] = negative ? -value : value;
      fields++;
    }
  }

  /** `readNumbers` for a line, trimmed, with other blanks, numbers of many digits, or fields that are no numbers (then -1). */
  private readUnusual(line: string): number {
    if (line.length === 0) return 0;
    const fields = line.split(/\s+/);
    if (fields.length !== this.table.width) return -1;
    for (const [c, field] of fields.entries()) {
      const value = NUMBER.test(field) ? Number(field) : NaN;
      if (!Number.isFinite(value)) return -1;
      this.block[this.used + c] = value;
    }
    return fields.length;
  }

  finish(): AlchemData {
    if (this.open.length > 0 || this.endless) this.endOpenLine();
    if (this.inHeader) this.endHeader();
    const temperatureSource = this.options.temperature === undefined ? "file" : "given";
    return toAlchemData(this.header, this.temperature, temperatureSource, this.table);
  }
}

/** Names the columns of a table by its header and reduces the energies. The blocks of the table are used up. */
function toAlchemData(header: Header, temperature: number, temperatureSource: AlchemData["temperatureSource"], table: Table): AlchemData {
  const { width, rows: nRows, skipped } = table;
  const b = beta(temperature);
  const notes: string[] = [];

  // Column names: the x axis label, then the legends s0, s1, ... A repeated name is dropped later.
  const setNumbers = [...header.legends.keys()].sort((x, y) => x - y);
  const names = [header.xaxis ?? "", ...setNumbers.map((n) => header.legends.get(n) as string)];
  const duplicated = names.map((name, i) => names.indexOf(name) < i);

  if (nRows === 0) throw new Error("The file has no rows of numbers after its header.");
  if (skipped > 0) notes.push(`${skipped} ${skipped === 1 ? "line was" : "lines were"} skipped: another number of columns than the first data line (${width}), or a field that is not a number.`);

  // Columns that have a name and are not a repeat of an earlier name.
  const named: { name: string; index: number }[] = [];
  for (let c = 0; c < Math.min(width, names.length); c++) if (!duplicated[c]) named.push({ name: names[c], index: c });
  if (names.length > width) notes.push(`The header names ${names.length} columns but the rows have ${width}.`);
  const nDuplicated = duplicated.slice(0, width).filter(Boolean).length;
  if (nDuplicated > 0) notes.push(`${nDuplicated} ${nDuplicated === 1 ? "column repeats" : "columns repeat"} the legend of an earlier column and ${nDuplicated === 1 ? "was" : "were"} dropped.`);

  // The state of the window: "... state 3: (coul-lambda, vdw-lambda) = (0.5000, 0.0000)".
  const subtitle = header.subtitle;
  let fixedState: number[] | null = null;
  let lambdaLegendNames: string[];
  let legendStates: number[][] = [];
  if (subtitle && subtitle.includes("state")) {
    lambdaLegendNames = wordsWithLambda(subtitle);
    const pieces = subtitle.trim().split(" = ");
    fixedState = parseLambdaVector(pieces[pieces.length - 1], "the subtitle");
  } else {
    // Expanded ensemble or replica exchange: the λ names and the states come from the legends.
    lambdaLegendNames = [];
    for (const line of header.raw) {
      if (line.includes("legend") && line.includes("lambda")) {
        const words = wordsWithLambda(line);
        if (words.length > 0) lambdaLegendNames.push(words[0]);
      }
      if (line.includes("legend") && line.includes(" to ")) {
        const pieces = line.trim().split(" to ");
        legendStates.push(parseLambdaVector(pieces[pieces.length - 1], `the legend "${line}"`));
      }
    }
  }
  if (lambdaLegendNames.length === 0) throw new Error("The header names no λ component (no legend or subtitle with a word like coul-lambda). Is this the dhdl.xvg of a free-energy run?");
  const lambdaNames = lambdaLegendNames.map((name) => name.split("-")[0]);

  // dH/dλ: for every λ name, the columns whose legend holds it.
  const dhdlColumns: number[] = [];
  for (const lambdaName of lambdaLegendNames) for (const col of named) if (col.name.includes(lambdaName)) dhdlColumns.push(col.index);
  if (dhdlColumns.length !== 0 && dhdlColumns.length !== lambdaLegendNames.length) {
    throw new Error(`The file has ${dhdlColumns.length} dH/dλ columns for ${lambdaLegendNames.length} λ components (${lambdaLegendNames.join(", ")}).`);
  }

  // ΔH to every state, plus pV and the energy when the file has them.
  const deltaHColumns = named.filter((col) => col.name.includes(DELTA_H_MARK));
  const pv = named.find((col) => col.name.includes("pV"));
  const energy = named.find((col) => col.name.includes("Total Energy") || col.name.includes("Potential Energy"));
  const evalStates = deltaHColumns.map((col) => {
    const target = col.name.split("to")[1];
    if (target === undefined) throw new Error(`Cannot read the target state of the column "${col.name}".`);
    return parseLambdaVector(target, `the legend "${col.name}"`);
  });
  if (dhdlColumns.length === 0 && deltaHColumns.length === 0) throw new Error("The file has neither dH/dλ columns nor ΔH columns. Is this the dhdl.xvg of a free-energy run?");

  // The numbers, block by block: a block is let go as soon as its rows are taken over.
  const thermo = fixedState ? undefined : named.find((col) => col.name === THERMODYNAMIC_STATE);
  const time = new Float64Array(nRows);
  const dhdl = dhdlColumns.map(() => new Float64Array(nRows));
  const uNk = deltaHColumns.map(() => new Float64Array(nRows));
  const states = new Float64Array(thermo ? nRows : 0);
  for (let i = 0; i < nRows; ) {
    const block = table.blocks.shift()!;
    for (let at = 0; at < block.length && i < nRows; at += width, i++) {
      time[i] = block[at];
      for (let c = 0; c < dhdl.length; c++) dhdl[c][i] = b * block[at + dhdlColumns[c]];
      for (let k = 0; k < uNk.length; k++) {
        let u = b * block[at + deltaHColumns[k].index];
        if (pv) u += b * block[at + pv.index];
        if (energy) u += b * block[at + energy.index];
        uNk[k][i] = u;
      }
      if (thermo) states[i] = block[at + thermo.index];
    }
  }

  // The state every sample was drawn from.
  let sampledStates: number[][];
  const stateIndex = new Int32Array(nRows);
  if (fixedState) {
    if (fixedState.length !== lambdaNames.length) throw new Error(`The subtitle names ${lambdaNames.length} λ components but gives ${fixedState.length} values.`);
    sampledStates = [fixedState];
  } else {
    if (thermo) {
      // The column holds the index of the state; its λ values are those of the ΔH legend of that index.
      const indexOfLegendState = new Map<number, number>();
      sampledStates = [];
      for (let i = 0; i < nRows; i++) {
        const t = Math.trunc(states[i]);
        let at = indexOfLegendState.get(t);
        if (at === undefined) {
          if (!legendStates[t]) throw new Error(`Row ${i + 1} is in thermodynamic state ${t}, but the header describes only ${legendStates.length} states.`);
          const vector = legendStates[t].slice(0, lambdaNames.length);
          at = sampledStates.findIndex((s) => sameLambda(s, vector));
          if (at < 0) at = sampledStates.push(vector) - 1;
          indexOfLegendState.set(t, at);
        }
        stateIndex[i] = at;
      }
    } else {
      // Replica exchange without a state column: the λ values printed in the dH/dλ legends.
      const vector: number[] = [];
      for (const line of header.raw) {
        if (line.includes("legend") && line.includes("lambda")) {
          const words = line.split(/\s+/);
          const value = Number(stripChars(words[6] ?? "", '"'));
          if (!Number.isFinite(value)) throw new Error(`Cannot read the λ value in the legend "${line}".`);
          vector.push(value);
        }
      }
      sampledStates = [vector];
    }
  }

  return {
    temperature,
    temperatureSource,
    lambdaNames,
    time,
    sampledStates,
    stateIndex,
    dhdl,
    evalStates,
    uNk,
    notes,
  };
}
