import { beta } from "./constants";
import { sameLambda, type AlchemData } from "./types";

/**
 * Reader for the free-energy data inside a GROMACS energy file (.edr).
 *
 * mdrun keeps the data there when the run sets `separate-dhdl-file = no`; by default they go to
 * dhdl.xvg and the .edr holds none. The file is XDR (big-endian): a list of energy terms, then
 * one frame per `nstenergy` steps. A frame of a free-energy run carries blocks after its energy
 * terms: one that describes the data (temperature in K, time of the first sample and time between
 * samples in ps, the λ state of the run) and one per column, with the samples collected since the
 * previous frame (`nstenergy / nstdhdl` of them). The columns are those of dhdl.xvg, in the same
 * order: the state index (expanded ensemble), the energy, dH/dλ per λ component, ΔH to every
 * state, pV. All energies are kJ/mol and are stored as 4-byte floats.
 *
 * The result is the table `gmx energy -odh` writes from the same file, read the way
 * `parseGmxDhdl` reads that table (u = β (ΔH + pV + U)), with two differences: the values are
 * the stored floats, not their eight printed digits, and the λ values are the stored ones, not
 * their four printed decimals.
 *
 * The layout of the file follows GROMACS (src/gromacs/fileio/enxio.cpp, mdlib/mdebin_bar.cpp,
 * gmxana/gmx_energy.cpp; LGPL-2.1): no code was copied. The frame reader is adapted from the
 * energy-file reader of MDLens (same author).
 */

/** First int of the file: it marks the list of term names. */
const NAMES_MAGIC = -55555;
/** Second field of every frame. */
const FRAME_MAGIC = -7777777;
/** Energy-file versions this reader knows: 2 to 4 are GROMACS 4.0, 5 is GROMACS 4.5 to 2025. */
const OLDEST = 2;
const NEWEST = 5;
const MAX_TEXT = 4096;

/** Block ids of the free-energy data (enxDHCOLL, enxDHHIST, enxDH in GROMACS). */
const BLOCK_DESCRIPTION = 4;
const BLOCK_HISTOGRAM = 5;
const BLOCK_VALUES = 6;

/** Data types of a block part: Int, Float, Double, Int64, Char (stored as an int), String. */
const TYPE_INT = 0;
const TYPE_FLOAT = 1;
const TYPE_DOUBLE = 2;
const TYPE_STRING = 5;
const ITEM_BYTES = [4, 4, 8, 8, 4];

/** What a block of values holds, by the number GROMACS stores (dhbtDH, dhbtDHDL, dhbtEN, dhbtPV, dhbtEXPANDED). */
const KINDS = ["deltaH", "dhdl", "energy", "pV", "state"] as const;
export type EdrColumnKind = (typeof KINDS)[number];

/** λ components in the order GROMACS numbers them (fep-lambda, mass-lambda, ...). */
const COMPONENTS = ["fep", "mass", "coul", "vdw", "bonded", "restraint", "temperature"];

/** Said of an energy file that is fine but holds no free-energy data: the usual ener.edr next to a dhdl.xvg. */
export const NO_FREE_ENERGY_DATA = "The energy file holds no free-energy data. GROMACS keeps them there only when the run sets separate-dhdl-file = no; by default they are in dhdl.xvg.";

/** Raised for an energy file that is fine but holds no free-energy data. */
export class NoFreeEnergyData extends Error {
  constructor() {
    super(NO_FREE_ENERGY_DATA);
  }
}

class EndOfFile extends Error {}
class BadFrame extends Error {}

/** Big-endian (XDR) reader. Reading past the end throws EndOfFile. */
class Cursor {
  readonly view: DataView;
  pos = 0;

  constructor(bytes: ArrayBuffer | Uint8Array) {
    this.view = bytes instanceof Uint8Array ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new DataView(bytes);
  }

  get left(): number {
    return this.view.byteLength - this.pos;
  }

  /** Moves past `n` bytes and returns where they start. */
  skip(n: number): number {
    if (n < 0 || n > this.left) throw new EndOfFile();
    const at = this.pos;
    this.pos += n;
    return at;
  }

  int(): number {
    return this.view.getInt32(this.skip(4));
  }

  /** XDR string: its length, then the bytes padded to a multiple of four. */
  text(): string {
    const n = this.int();
    if (n < 0 || n > MAX_TEXT) throw new BadFrame(`a text of ${n} bytes`);
    const at = this.skip(n + ((4 - (n % 4)) % 4));
    return new TextDecoder().decode(new Uint8Array(this.view.buffer, this.view.byteOffset + at, n));
  }
}

/** True when a file starts like a GROMACS energy file (.edr) of GROMACS 4.0 or later. */
export function isGmxEdr(head: Uint8Array): boolean {
  return head.length >= 4 && new DataView(head.buffer, head.byteOffset, 4).getInt32(0) === NAMES_MAGIC;
}

/** True when a frame starts at `at`: a real of `real` bytes below -1e10, then the frame magic. */
function frameAt(view: DataView, at: number, real: number): boolean {
  return at + real + 4 <= view.byteLength && view.getInt32(at + real) === FRAME_MAGIC && (real === 8 ? view.getFloat64(at) : view.getFloat32(at)) < -1e10;
}

/** Where the next frame starts at or after `from`, or -1. */
function nextFrame(view: DataView, from: number, real: number): number {
  for (let at = from; at + real + 4 <= view.byteLength; at++) if (frameAt(view, at, real)) return at;
  return -1;
}

interface Part {
  type: number;
  n: number;
  /** Where the items start in the file. */
  at: number;
}

interface Block {
  id: number;
  parts: Part[];
}

/** One column of the free-energy data, as stored. */
export interface EdrColumn {
  kind: EdrColumnKind;
  /** For dH/dλ: which λ component (index into `lambdaNames`). */
  component: number;
  /** For ΔH: the λ vector of the state the energy difference goes to. */
  lambda: number[];
  /** One value per sample: kJ/mol (dH/dλ: kJ/mol per unit λ); for the state column its index. */
  values: number[];
}

/** The free-energy data of an energy file, as written: no energy converted. */
export interface EdrFreeEnergy {
  /** Temperature in K stated with the data (the reference temperature of the first coupling group). */
  temperature: number;
  /** Names of the λ components, e.g. ["coul", "vdw"]. */
  lambdaNames: string[];
  /** λ vector of the state the run was started in. */
  lambda: number[];
  /** Time of every sample, in ps. */
  time: number[];
  /** The columns, in the order of the file (which is the order of dhdl.xvg). */
  columns: EdrColumn[];
  /** What was left out while reading. */
  notes: string[];
}

function numbers(view: DataView, part: Part, what: string): number[] {
  const out = new Array<number>(part.n);
  if (part.type === TYPE_DOUBLE) for (let i = 0; i < part.n; i++) out[i] = view.getFloat64(part.at + 8 * i);
  else if (part.type === TYPE_FLOAT) for (let i = 0; i < part.n; i++) out[i] = view.getFloat32(part.at + 4 * i);
  else if (part.type === TYPE_INT) for (let i = 0; i < part.n; i++) out[i] = view.getInt32(part.at + 4 * i);
  else throw new Error(`The ${what} of the free-energy data are stored as type ${part.type}, which is not a number type this reader knows.`);
  return out;
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/**
 * A λ value as the run input gave it. A mixed-precision GROMACS keeps λ as a 4-byte float and
 * stores it widened to a double: 0.35 is in the file as 0.3499999940395355. Such a value is
 * given as the shortest decimal that names the same float (0.35). A value that is not a float
 * (written by a double-precision GROMACS) is left as it is.
 */
export function lambdaAsGiven(stored: number): number {
  if (!Number.isFinite(stored) || Math.fround(stored) !== stored) return stored;
  for (let digits = 1; digits < 9; digits++) {
    const short = Number(stored.toPrecision(digits));
    if (Math.fround(short) === stored) return short;
  }
  return stored;
}

/**
 * Reads the free-energy blocks of a GROMACS energy file (.edr of GROMACS 4.5 or later).
 * Throws `NoFreeEnergyData` when the file is an energy file without such blocks.
 */
export function readEdrFreeEnergy(bytes: ArrayBuffer | Uint8Array): EdrFreeEnergy {
  const cur = new Cursor(bytes);
  if (!cur.left) throw new Error("The file holds no data.");
  let terms = 0;
  try {
    if (cur.int() !== NAMES_MAGIC) throw new Error("No GROMACS energy-file header: this is not an .edr file of GROMACS 4.0 or later.");
    const version = cur.int();
    if (version > NEWEST) throw new Error(`Energy file version ${version} is newer than the version ${NEWEST} this reader knows.`);
    if (version < OLDEST) throw new Error(`Energy file version ${version} is not supported (GROMACS 4.0 and later write ${OLDEST} to ${NEWEST}).`);
    terms = cur.int();
    if (terms < 0) throw new Error(`The energy file states a negative number of energy terms (${terms}).`);
    for (let i = 0; i < terms; i++) {
      cur.text();
      cur.text();
    }
  } catch (err) {
    if (err instanceof EndOfFile) throw new Error("The energy file ends inside its list of energy terms.");
    if (err instanceof BadFrame) throw new Error(`The list of energy terms of the energy file is damaged (${err.message}).`);
    throw err;
  }

  const { view } = cur;
  // Every frame starts with a real below -1e10, then the frame magic: that tells the precision.
  const double = frameAt(view, cur.pos, 8) || (!frameAt(view, cur.pos, 4) && nextFrame(view, cur.pos, 4) < 0 && nextFrame(view, cur.pos, 8) >= 0);
  const real = double ? 8 : 4;

  let frames = 0;
  let framesWithValues = 0;
  let histograms = 0;
  let cutOff = false;
  let skippedBytes = 0;
  let replaced = 0;
  let temperature = NaN;
  let lambdaNames: string[] = [];
  let lambda: number[] = [];
  const time: number[] = [];
  const columns: EdrColumn[] = [];

  while (cur.left > 0) {
    const start = cur.pos;
    let blocks: Block[];
    try {
      if (!frameAt(view, start, real)) throw cur.left < real + 4 ? new EndOfFile() : new BadFrame("no frame marker where a frame should start");
      cur.skip(real + 4);
      const version = cur.int();
      if (version < OLDEST || version > NEWEST) throw new BadFrame(`a frame of version ${version}`);
      cur.skip(8 + 8); // time and step of the frame
      const nsum = cur.int();
      if (version >= 3) cur.skip(8); // steps between frames
      if (version >= 5) cur.skip(8); // time between frames
      const nre = cur.int();
      // Before version 4 this int counts distance restraints, stored as one more block of reals.
      const ndisre = version < 4 ? cur.int() : (cur.skip(4), 0);
      const nblock = cur.int();
      if ((nre !== 0 && nre !== terms) || nblock < 0 || ndisre < 0) throw new BadFrame(`a frame with ${nre} terms and ${nblock} blocks in a file of ${terms} terms`);
      blocks = [];
      const realType = double ? TYPE_DOUBLE : TYPE_FLOAT;
      if (ndisre) blocks.push({ id: -1, parts: [{ type: realType, n: 2 * ndisre, at: 0 }] });
      for (let b = 0; b < nblock; b++) {
        if (version < 4) {
          // One part of reals; only its length is stored. These old blocks are not free-energy data.
          const n = cur.int();
          if (n < 0) throw new BadFrame(`a block of ${n} items`);
          blocks.push({ id: -1, parts: [{ type: realType, n, at: 0 }] });
          continue;
        }
        const id = cur.int();
        const nparts = cur.int();
        if (nparts < 0) throw new BadFrame(`a block with ${nparts} parts`);
        const parts: Part[] = [];
        for (let i = 0; i < nparts; i++) {
          const type = cur.int();
          const n = cur.int();
          if (type < 0 || type > TYPE_STRING || n < 0) throw new BadFrame(`a block part of type ${type} with ${n} items`);
          parts.push({ type, n, at: 0 });
        }
        blocks.push({ id, parts });
      }
      cur.skip(12); // size of the energies and two reserved ints
      // Each term: its value and, when sums were kept, its average and its sum.
      cur.skip(nre * (nsum > 0 ? 3 : 1) * real);
      for (const block of blocks) {
        for (const part of block.parts) {
          part.at = cur.pos;
          if (part.type !== TYPE_STRING) cur.skip(part.n * ITEM_BYTES[part.type]);
          else
            for (let i = 0; i < part.n; i++) {
              cur.skip(4); // the length once more
              cur.text();
            }
        }
      }
    } catch (err) {
      if (!(err instanceof EndOfFile) && !(err instanceof BadFrame)) throw err;
      const next = nextFrame(view, start + 1, real);
      if (next < 0 && err instanceof EndOfFile) {
        // Nothing but the start of one frame is left: the file ends inside it.
        cutOff = true;
        break;
      }
      // Not a frame: go on at the next frame start.
      const end = next < 0 ? view.byteLength : next;
      skippedBytes += end - start;
      cur.pos = end;
      continue;
    }
    frames++;

    histograms += blocks.filter((b) => b.id === BLOCK_HISTOGRAM).length;
    const valueBlocks = blocks.filter((b) => b.id === BLOCK_VALUES);
    if (valueBlocks.length === 0) continue;
    const where = `frame ${frames} of the energy file`;
    const descriptions = blocks.filter((b) => b.id === BLOCK_DESCRIPTION);
    if (descriptions.length !== 1) throw new Error(`In ${where} the free-energy data come with ${descriptions.length} descriptions instead of one.`);
    const description = descriptions[0];
    if (description.parts.length < 1 || description.parts[0].type !== TYPE_DOUBLE || description.parts[0].n < 5) throw new Error(`In ${where} the description of the free-energy data is not in the form GROMACS writes.`);
    const [frameTemperature, startTime, deltaTime, startLambda, deltaLambda, ...native] = numbers(view, description.parts[0], "description");
    if (description.parts.length < 2) {
      // No list of λ components: the run set λ by `init-lambda`, the form from before GROMACS 4.6.
      if (deltaLambda !== 0) throw new Error("λ changes during the run (slow growth: delta-lambda is not 0). Such a run has no states to compare and is not read.");
      throw new Error(`The run sets λ by init-lambda (${startLambda}) and not by a list of states (init-lambda-state); its free-energy data are not read.`);
    }
    const ids = numbers(view, description.parts[1], "λ components");
    const nComponents = ids[1];
    if (description.parts[1].type !== TYPE_INT || ids.length < 2 || nComponents < 1 || ids.length < 2 + nComponents || native.length < nComponents) {
      throw new Error(`In ${where} the description of the free-energy data lists its λ components in a form GROMACS does not write.`);
    }
    if (deltaLambda !== 0) throw new Error("λ changes during the run (slow growth: delta-lambda is not 0). Such a run has no states to compare and is not read.");
    const frameNames = ids.slice(2, 2 + nComponents).map((id) => COMPONENTS[id] ?? `component${id}`);
    const frameLambda = native.slice(0, nComponents).map(lambdaAsGiven);

    // The columns of this frame.
    const frameColumns = valueBlocks.map((block, c) => {
      const [meta, target, data] = block.parts;
      if (block.parts.length !== 3 || meta.type !== TYPE_INT || meta.n < 2 || target.type !== TYPE_DOUBLE || (data.type !== TYPE_FLOAT && data.type !== TYPE_DOUBLE)) {
        throw new Error(`In ${where} column ${c + 1} of the free-energy data is not in the form GROMACS writes.`);
      }
      const [kindNumber, derivative] = numbers(view, meta, "column description");
      const kind = KINDS[kindNumber];
      if (kind === undefined) throw new Error(`In ${where} column ${c + 1} of the free-energy data is of kind ${kindNumber}, which this reader does not know.`);
      return { kind, component: kind === "dhdl" ? derivative : -1, lambda: kind === "deltaH" ? numbers(view, target, "target state").map(lambdaAsGiven) : [], data };
    });
    const length = frameColumns[0].data.n;
    const other = frameColumns.find((col) => col.data.n !== length);
    if (other) throw new Error(`In ${where} the columns of the free-energy data have different lengths (${length} and ${other.data.n} samples).`);

    if (framesWithValues === 0) {
      temperature = frameTemperature;
      lambdaNames = frameNames;
      lambda = frameLambda;
      for (const col of frameColumns) columns.push({ kind: col.kind, component: col.component, lambda: col.lambda, values: [] });
    } else {
      if (frameTemperature !== temperature) throw new Error(`The temperature of the free-energy data changes in ${where} (${temperature} K, then ${frameTemperature} K).`);
      if (frameNames.join() !== lambdaNames.join() || !sameLambda(frameLambda, lambda)) throw new Error(`The λ state of the run changes in ${where}.`);
      const same = frameColumns.length === columns.length && frameColumns.every((col, c) => col.kind === columns[c].kind && col.component === columns[c].component && sameLambda(col.lambda, columns[c].lambda));
      if (!same) throw new Error(`The columns of the free-energy data change in ${where}.`);
    }
    framesWithValues++;

    // A run continued from a checkpoint can repeat a stretch of time: the later copy is kept.
    if (length > 0 && time.length > 0 && startTime <= time[time.length - 1]) {
      let keep = time.length;
      while (keep > 0 && time[keep - 1] >= startTime) keep--;
      replaced += time.length - keep;
      time.length = keep;
      for (const col of columns) col.values.length = keep;
    }
    // Twelve digits: the sum carries rounding noise (0.02 × 255 gives 5.1000000000000005) that no time of a run has.
    for (let i = 0; i < length; i++) time.push(Number((startTime + deltaTime * i).toPrecision(12)));
    for (const [c, col] of frameColumns.entries()) {
      const values = columns[c].values;
      const { at, type } = col.data;
      if (type === TYPE_DOUBLE) for (let i = 0; i < length; i++) values.push(view.getFloat64(at + 8 * i));
      else for (let i = 0; i < length; i++) values.push(view.getFloat32(at + 4 * i));
    }
  }

  if (framesWithValues === 0) {
    if (histograms > 0) {
      throw new Error("The run stored its ΔH values as histograms (dh-hist-size is not 0). The values themselves are not in the file, so TI, BAR and MBAR cannot use it.");
    }
    if (frames === 0 && skippedBytes > 0) throw new Error(`The energy file has no readable frame in the ${skippedBytes.toLocaleString("en-US")} bytes after its list of terms.`);
    if (frames === 0) throw new Error(cutOff ? "The energy file ends inside its first frame." : "The energy file lists its energy terms but holds no frame yet.");
    throw new NoFreeEnergyData();
  }
  if (time.length === 0) throw new Error("The energy file describes free-energy data but holds no sample of them yet.");

  const notes: string[] = [];
  if (cutOff) notes.push("The file ends inside a frame (the run stopped while writing it, or still runs); that frame was left out.");
  if (skippedBytes > 0) notes.push(`${count(skippedBytes, "byte is", "bytes are")} not part of a readable frame (damage, such as the hole a crash leaves) and were skipped.`);
  if (replaced > 0) notes.push(`${count(replaced, "sample", "samples")} written before a restart ${replaced === 1 ? "was" : "were"} replaced by the continued run.`);
  if (histograms > 0) notes.push("The file also holds histograms of ΔH; they are not used.");
  return { temperature, lambdaNames, lambda, time, columns, notes };
}

/**
 * Reads the free-energy data of a GROMACS energy file (.edr). Energies come out in kT at the
 * temperature the file states (K), the time in ps. Throws `NoFreeEnergyData` for an energy file
 * without such data.
 */
export function parseGmxEdr(bytes: ArrayBuffer | Uint8Array): AlchemData {
  return alchemFromEdr(readEdrFreeEnergy(bytes));
}

/**
 * Tells from the start of an energy file whether it holds free-energy data: true or false by
 * the blocks of its first frame (a free-energy run describes its data in every frame), null
 * when the bytes given do not reach the end of that frame's list of blocks or are no energy
 * file. Lets the page pass over the many energy files of a run folder without reading them whole.
 */
export function edrStartsWithFreeEnergy(head: Uint8Array): boolean | null {
  const cur = new Cursor(head);
  try {
    if (cur.int() !== NAMES_MAGIC) return null;
    const fileVersion = cur.int();
    if (fileVersion < OLDEST || fileVersion > NEWEST) return null;
    const terms = cur.int();
    if (terms < 0) return null;
    for (let i = 0; i < terms; i++) {
      cur.text();
      cur.text();
    }
    const real = frameAt(cur.view, cur.pos, 8) ? 8 : frameAt(cur.view, cur.pos, 4) ? 4 : 0;
    if (real === 0) return null;
    cur.skip(real + 4);
    const version = cur.int();
    if (version < OLDEST || version > NEWEST) return null;
    // Before version 4 (GROMACS 4.0) the blocks carry no ids and none of them is free-energy data.
    if (version < 4) return false;
    cur.skip(8 + 8 + 4 + 8); // time, step, number of sums, steps between frames
    if (version >= 5) cur.skip(8); // time between frames
    cur.skip(8); // number of terms and a reserved int
    const nblock = cur.int();
    if (nblock < 0) return null;
    for (let b = 0; b < nblock; b++) {
      const id = cur.int();
      if (id === BLOCK_DESCRIPTION || id === BLOCK_HISTOGRAM || id === BLOCK_VALUES) return true;
      const nparts = cur.int();
      if (nparts < 0) return null;
      cur.skip(8 * nparts); // type and length of every part
    }
    return false;
  } catch (err) {
    if (err instanceof EndOfFile || err instanceof BadFrame) return null;
    throw err;
  }
}

/** The table of the free-energy data as the estimators take it: energies in kT at the stated temperature (K), the time in ps. */
export function alchemFromEdr(edr: EdrFreeEnergy): AlchemData {
  const notes = [...edr.notes];
  if (!(edr.temperature > 0) || !Number.isFinite(edr.temperature)) throw new Error(`The energy file states a temperature of ${edr.temperature} K for its free-energy data, which cannot be used.`);
  const b = beta(edr.temperature);

  // A sample with a value that is not a number is left out, as a line with "inf" of dhdl.xvg is.
  const all = edr.time.length;
  const usable: number[] = [];
  for (let i = 0; i < all; i++) if (edr.columns.every((col) => Number.isFinite(col.values[i]))) usable.push(i);
  if (usable.length === 0) throw new Error("Every sample of the free-energy data holds a value that is not a number.");
  if (usable.length < all) notes.push(`${count(all - usable.length, "sample holds", "samples hold")} a value that is not a number (inf or nan) and ${all - usable.length === 1 ? "was" : "were"} left out.`);
  const nRows = usable.length;
  const pick = (values: number[], factor: number): Float64Array => {
    const out = new Float64Array(nRows);
    for (let i = 0; i < nRows; i++) out[i] = factor * values[usable[i]];
    return out;
  };

  const nComponents = edr.lambdaNames.length;
  const gradients = edr.columns.filter((col) => col.kind === "dhdl");
  if (gradients.length !== 0 && (gradients.length !== nComponents || gradients.some((col, c) => col.component !== c))) {
    throw new Error(`The energy file has ${gradients.length} dH/dλ columns for ${nComponents} λ components (${edr.lambdaNames.join(", ")}).`);
  }
  const dhdl = gradients.map((col) => pick(col.values, b));

  const deltaH = edr.columns.filter((col) => col.kind === "deltaH");
  const wrong = deltaH.find((col) => col.lambda.length !== nComponents);
  if (wrong) throw new Error(`A ΔH column of the energy file goes to a state with ${wrong.lambda.length} λ values, but the run has ${nComponents} λ components.`);
  const pv = edr.columns.find((col) => col.kind === "pV");
  const energy = edr.columns.find((col) => col.kind === "energy");
  const evalStates = deltaH.map((col) => col.lambda);
  const uNk = deltaH.map((col) => {
    const out = new Float64Array(nRows);
    for (let i = 0; i < nRows; i++) {
      const row = usable[i];
      let u = b * col.values[row];
      if (pv) u += b * pv.values[row];
      if (energy) u += b * energy.values[row];
      out[i] = u;
    }
    return out;
  });
  if (dhdl.length === 0 && uNk.length === 0) throw new Error("The free-energy data of the energy file hold neither dH/dλ nor ΔH columns.");

  // The state every sample was drawn from: the state of the run, or the one the state column names.
  const stateIndex = new Int32Array(nRows);
  let sampledStates: number[][];
  const state = edr.columns.find((col) => col.kind === "state");
  if (!state) sampledStates = [edr.lambda];
  else {
    const indexOfState = new Map<number, number>();
    sampledStates = [];
    for (let i = 0; i < nRows; i++) {
      const t = Math.trunc(state.values[usable[i]]);
      let at = indexOfState.get(t);
      if (at === undefined) {
        const vector = evalStates[t];
        if (!vector) throw new Error(`Sample ${usable[i] + 1} is in thermodynamic state ${t}, but the energy file gives ΔH to ${evalStates.length} states only.`);
        at = sampledStates.findIndex((s) => sameLambda(s, vector));
        if (at < 0) at = sampledStates.push(vector) - 1;
        indexOfState.set(t, at);
      }
      stateIndex[i] = at;
    }
  }

  return {
    temperature: edr.temperature,
    temperatureSource: "file",
    lambdaNames: edr.lambdaNames,
    time: pick(edr.time, 1),
    sampledStates,
    stateIndex,
    dhdl,
    evalStates,
    uNk,
    notes,
  };
}
