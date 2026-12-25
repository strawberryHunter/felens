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

export interface GmxDhdlOptions {
  /** Temperature in K. When left out it is read from the subtitle of the file. */
  temperature?: number;
}

interface Header {
  /** The `@` and `#` lines at the top, trimmed. */
  raw: string[];
  subtitle: string | null;
  xaxis: string | null;
  /** Legend text of set N (`@ sN legend "..."`). */
  legends: Map<number, string>;
  /** Index of the first line after the header. */
  end: number;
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

function readHeader(lines: string[]): Header {
  const header: Header = { raw: [], subtitle: null, xaxis: null, legends: new Map(), end: lines.length };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.length === 0) continue;
    if (line.startsWith("#")) {
      header.raw.push(line);
      continue;
    }
    if (!line.startsWith("@")) {
      header.end = i;
      break;
    }
    header.raw.push(line);
    // "@ key [subkey] value": the value is the rest of the line without the quotes around it.
    let parts = splitFirst(line.slice(1));
    if (parts.length === 0) continue;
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
  return header;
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
  const lines = text.split(/\r?\n/);
  const header = readHeader(lines);
  const notes: string[] = [];

  // Temperature (K): given by the caller, else "T = 300 (K)" in the subtitle.
  let temperature = options.temperature;
  let temperatureSource: AlchemData["temperatureSource"] = "given";
  if (temperature === undefined) {
    const m = header.subtitle?.match(/T\s*=\s*([0-9.eE+-]+)\s*\(K\)/);
    if (!m || !Number.isFinite(Number(m[1]))) throw new Error('The file does not state its temperature (no "T = ... (K)" in the subtitle). Give the temperature in K.');
    temperature = Number(m[1]);
    temperatureSource = "file";
  }
  const b = beta(temperature);

  // Column names: the x axis label, then the legends s0, s1, ... A repeated name is dropped later.
  const setNumbers = [...header.legends.keys()].sort((x, y) => x - y);
  const names = [header.xaxis ?? "", ...setNumbers.map((n) => header.legends.get(n) as string)];
  const duplicated = names.map((name, i) => names.indexOf(name) < i);

  // The table. The first data line sets the number of columns.
  let width = -1;
  let columns: number[][] = [];
  let skipped = 0;
  const row: number[] = [];
  for (let i = header.end; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.length === 0) continue;
    const fields = line.split(/\s+/);
    if (width < 0) {
      width = fields.length;
      columns = Array.from({ length: width }, () => []);
    }
    if (fields.length !== width) {
      skipped++;
      continue;
    }
    let ok = true;
    for (let c = 0; c < width; c++) {
      if (!NUMBER.test(fields[c])) {
        ok = false;
        break;
      }
      row[c] = Number(fields[c]);
      if (!Number.isFinite(row[c])) {
        ok = false;
        break;
      }
    }
    if (!ok) {
      skipped++;
      continue;
    }
    for (let c = 0; c < width; c++) columns[c].push(row[c]);
  }
  const nRows = width > 0 ? columns[0].length : 0;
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
  const dhdl = dhdlColumns.map((c) => {
    const out = new Float64Array(nRows);
    const src = columns[c];
    for (let i = 0; i < nRows; i++) out[i] = b * src[i];
    return out;
  });

  // ΔH to every state, plus pV and the energy when the file has them.
  const deltaHColumns = named.filter((col) => col.name.includes(DELTA_H_MARK));
  const pv = named.find((col) => col.name.includes("pV"));
  const energy = named.find((col) => col.name.includes("Total Energy") || col.name.includes("Potential Energy"));
  const evalStates = deltaHColumns.map((col) => {
    const target = col.name.split("to")[1];
    if (target === undefined) throw new Error(`Cannot read the target state of the column "${col.name}".`);
    return parseLambdaVector(target, `the legend "${col.name}"`);
  });
  const uNk = deltaHColumns.map((col) => {
    const out = new Float64Array(nRows);
    const dH = columns[col.index];
    const pvValues = pv ? columns[pv.index] : null;
    const energyValues = energy ? columns[energy.index] : null;
    for (let i = 0; i < nRows; i++) {
      let u = b * dH[i];
      if (pvValues) u += b * pvValues[i];
      if (energyValues) u += b * energyValues[i];
      out[i] = u;
    }
    return out;
  });
  if (dhdl.length === 0 && uNk.length === 0) throw new Error("The file has neither dH/dλ columns nor ΔH columns. Is this the dhdl.xvg of a free-energy run?");

  // The state every sample was drawn from.
  let sampledStates: number[][];
  const stateIndex = new Int32Array(nRows);
  if (fixedState) {
    if (fixedState.length !== lambdaNames.length) throw new Error(`The subtitle names ${lambdaNames.length} λ components but gives ${fixedState.length} values.`);
    sampledStates = [fixedState];
  } else {
    const thermo = named.find((col) => col.name === THERMODYNAMIC_STATE);
    if (thermo) {
      // The column holds the index of the state; its λ values are those of the ΔH legend of that index.
      const indexOfLegendState = new Map<number, number>();
      sampledStates = [];
      const src = columns[thermo.index];
      for (let i = 0; i < nRows; i++) {
        const t = Math.trunc(src[i]);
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
    time: Float64Array.from(columns[0]),
    sampledStates,
    stateIndex,
    dhdl,
    evalStates,
    uNk,
    notes,
  };
}
