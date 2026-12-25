import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { printed4f, printed8 } from "../../scripts/lib/printed";
import { parseGmxDhdl } from "./gmxDhdl";
import { alchemFromEdr, edrStartsWithFreeEnergy, isGmxEdr, lambdaAsGiven, NO_FREE_ENERGY_DATA, NoFreeEnergyData, parseGmxEdr, readEdrFreeEnergy, type EdrFreeEnergy } from "./gmxEdr";

// Runs of scripts/reference/make_edr_runs.py (300 steps): the .edr of a window and, next to it,
// the dhdl.xvg that `gmx energy -odh` of the same GROMACS wrote from it.
const bytes = (path: string) => new Uint8Array(readFileSync(new URL(`./__fixtures__/gmx-edr/${path}`, import.meta.url)));
const text = (path: string) => readFileSync(new URL(`./__fixtures__/gmx-edr/${path}`, import.meta.url), "utf8");
/** The numbers of the table GROMACS wrote: one array per row, the time first. */
const tableOf = (xvg: string) =>
  xvg
    .split("\n")
    .filter((line) => line.trim() !== "" && !line.startsWith("#") && !line.startsWith("@"))
    .map((line) => line.trim().split(/\s+/).map(Number));

/** The data of an .edr with every number rounded as gmx energy prints it (%.8g, time and λ %.4f). */
function asPrinted(edr: EdrFreeEnergy): EdrFreeEnergy {
  return {
    ...edr,
    lambda: edr.lambda.map(printed4f),
    time: edr.time.map(printed4f),
    columns: edr.columns.map((col) => ({ ...col, lambda: col.lambda.map(printed4f), values: col.values.map((v) => (col.kind === "state" ? Math.trunc(v) : printed8(v))) })),
  };
}

/** Where the frames of an energy file start: a float below -1e10, then the frame mark. */
function frameStarts(file: Uint8Array): number[] {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const starts: number[] = [];
  for (let at = 0; at + 8 <= file.length; at++) if (view.getInt32(at + 4) === -7777777 && view.getFloat32(at) < -1e10) starts.push(at);
  return starts;
}

const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

describe("readEdrFreeEnergy", () => {
  it("reads the state of the run, the columns and the samples of a window", () => {
    const edr = readEdrFreeEnergy(bytes("npt/lambda_3/ener.edr"));
    expect(edr.temperature).toBe(300);
    expect(edr.lambdaNames).toEqual(["coul", "vdw"]);
    expect(edr.lambda).toEqual([1, 0.35]);
    expect(edr.columns.map((col) => col.kind)).toEqual(["energy", "dhdl", "dhdl", "deltaH", "deltaH", "deltaH", "deltaH", "deltaH", "deltaH", "pV"]);
    expect(edr.columns.filter((col) => col.kind === "dhdl").map((col) => col.component)).toEqual([0, 1]);
    expect(edr.columns.filter((col) => col.kind === "deltaH").map((col) => col.lambda)).toEqual([[0, 0], [0.5, 0], [1, 0], [1, 0.35], [1, 0.7], [1, 1]]);
    // 300 steps of 2 fs, a sample every 10 steps: 31 samples, 0.02 ps apart, in frames of 1, 10, 10 and 10.
    expect(edr.time.length).toBe(31);
    expect(edr.time[0]).toBe(0);
    // Without the rounding noise of the sum: 0.02 × 30 is 0.6000000000000001 in doubles.
    expect(edr.time[30]).toBe(0.6);
    expect(edr.time[3]).toBe(0.06);
    expect(edr.notes).toEqual([]);
  });

  it("holds the values gmx energy prints from the same file", () => {
    for (const window of ["npt/lambda_0", "npt/lambda_3", "npt/lambda_5", "expanded/run"]) {
      const printed = asPrinted(readEdrFreeEnergy(bytes(`${window}/ener.edr`)));
      const table = tableOf(text(`${window}/dhdl.xvg`));
      expect(table.length, window).toBe(printed.time.length);
      expect(table[0].length, window).toBe(printed.columns.length + 1);
      let different = 0;
      for (const [i, row] of table.entries()) {
        if (printed.time[i] !== row[0]) different++;
        for (const [c, col] of printed.columns.entries()) if (col.values[i] !== row[c + 1]) different++;
      }
      expect(different, window).toBe(0);
    }
  });

  it("reads the state column of an expanded-ensemble run", () => {
    const edr = readEdrFreeEnergy(bytes("expanded/run/ener.edr"));
    expect(edr.columns[0].kind).toBe("state");
    expect(edr.time.length).toBe(61);
    expect(new Set(edr.columns[0].values).size).toBeGreaterThan(1);
  });

  it("leaves out a frame the file ends in, and says so", () => {
    const file = bytes("npt/lambda_3/ener.edr");
    const edr = readEdrFreeEnergy(file.slice(0, file.length - 100));
    expect(edr.time.length).toBe(21);
    expect(edr.notes).toEqual(["The file ends inside a frame (the run stopped while writing it, or still runs); that frame was left out."]);
  });

  it("keeps the later copy of a stretch of time that a continued run wrote again", () => {
    const file = bytes("npt/lambda_3/ener.edr");
    const [f0, f1, f2, f3] = frameStarts(file);
    const whole = readEdrFreeEnergy(file);
    // Frames 2 and 3 once more after frame 3, as after a restart from a checkpoint behind frame 1.
    const again = readEdrFreeEnergy(join(file.slice(0, f3), file.slice(f1, f3), file.slice(f3)));
    expect(f0).toBeGreaterThan(0);
    expect(f2).toBeGreaterThan(f1);
    expect(again.time).toEqual(whole.time);
    expect(again.columns).toEqual(whole.columns);
    expect(again.notes).toEqual(["20 samples written before a restart were replaced by the continued run."]);
  });

  it("steps over bytes that are not a frame, and counts them", () => {
    const file = bytes("npt/lambda_3/ener.edr");
    const [, , f2] = frameStarts(file);
    const holed = readEdrFreeEnergy(join(file.slice(0, f2), new Uint8Array(37), file.slice(f2)));
    expect(holed.time).toEqual(readEdrFreeEnergy(file).time);
    expect(holed.notes).toEqual(["37 bytes are not part of a readable frame (damage, such as the hole a crash leaves) and were skipped."]);
  });

  it("refuses files without values, each with its reason", () => {
    expect(() => readEdrFreeEnergy(bytes("histogram/lambda_1/ener.edr"))).toThrow(/stored its ΔH values as histograms \(dh-hist-size is not 0\)/);
    expect(() => readEdrFreeEnergy(bytes("separate/lambda_1/ener.edr"))).toThrow(NoFreeEnergyData);
    expect(() => readEdrFreeEnergy(bytes("separate/lambda_1/ener.edr"))).toThrow(NO_FREE_ENERGY_DATA);
    expect(() => readEdrFreeEnergy(new Uint8Array(0))).toThrow("The file holds no data.");
    expect(() => readEdrFreeEnergy(new TextEncoder().encode("@ title not an energy file\n"))).toThrow(/No GROMACS energy-file header/);
    expect(() => readEdrFreeEnergy(bytes("npt/lambda_3/ener.edr").slice(0, 40))).toThrow("The energy file ends inside its list of energy terms.");
    const file = bytes("npt/lambda_3/ener.edr");
    expect(() => readEdrFreeEnergy(file.slice(0, frameStarts(file)[0]))).toThrow("The energy file lists its energy terms but holds no frame yet.");
  });
});

describe("alchemFromEdr and parseGmxEdr", () => {
  it("build from the printed values the very table the dhdl.xvg reader gives", () => {
    for (const window of ["npt/lambda_0", "npt/lambda_3", "npt/lambda_5", "expanded/run"]) {
      const mine = alchemFromEdr(asPrinted(readEdrFreeEnergy(bytes(`${window}/ener.edr`))));
      const theirs = parseGmxDhdl(text(`${window}/dhdl.xvg`));
      expect(mine.temperature, window).toBe(theirs.temperature);
      expect(mine.lambdaNames, window).toEqual(theirs.lambdaNames);
      expect(mine.sampledStates, window).toEqual(theirs.sampledStates);
      expect(mine.evalStates, window).toEqual(theirs.evalStates);
      expect(mine.stateIndex, window).toEqual(theirs.stateIndex);
      expect(mine.time, window).toEqual(theirs.time);
      expect(mine.dhdl, window).toEqual(theirs.dhdl);
      expect(mine.uNk, window).toEqual(theirs.uNk);
    }
  });

  it("give reduced energies (kT at 300 K) from the stored floats, within the eight printed digits of the table", () => {
    const mine = parseGmxEdr(bytes("npt/lambda_3/ener.edr"));
    const theirs = parseGmxDhdl(text("npt/lambda_3/dhdl.xvg"));
    expect(mine.temperatureSource).toBe("file");
    expect(mine.sampledStates).toEqual([[1, 0.35]]);
    expect(mine.dhdl.length).toBe(2);
    expect(mine.uNk.length).toBe(6);
    for (const [c, column] of mine.dhdl.entries()) for (const [i, v] of column.entries()) expect(Math.abs(v - theirs.dhdl[c][i])).toBeLessThanOrEqual(1e-7 * Math.max(1, Math.abs(v)));
    for (const [c, column] of mine.uNk.entries()) for (const [i, v] of column.entries()) expect(Math.abs(v - theirs.uNk[c][i])).toBeLessThanOrEqual(1e-7 * Math.max(1, Math.abs(v)));
  });

  it("name the state of every sample of an expanded-ensemble run", () => {
    const mine = parseGmxEdr(bytes("expanded/run/ener.edr"));
    const theirs = parseGmxDhdl(text("expanded/run/dhdl.xvg"));
    expect(mine.sampledStates).toEqual(theirs.sampledStates);
    expect(mine.stateIndex).toEqual(theirs.stateIndex);
    expect(mine.sampledStates.length).toBeGreaterThan(1);
  });

  it("leave out a sample with a value that is not a number, as a line with inf of dhdl.xvg is", () => {
    const edr = readEdrFreeEnergy(bytes("npt/lambda_3/ener.edr"));
    edr.columns[5].values[7] = Infinity;
    const data = alchemFromEdr(edr);
    expect(data.time.length).toBe(30);
    expect(data.notes).toEqual(["1 sample holds a value that is not a number (inf or nan) and was left out."]);
  });
});

describe("lambdaAsGiven", () => {
  it("gives a λ stored as a widened float back as the input wrote it", () => {
    expect(lambdaAsGiven(0.3499999940395355)).toBe(0.35);
    expect(lambdaAsGiven(0.699999988079071)).toBe(0.7);
    expect(lambdaAsGiven(0.3333300054073334)).toBe(0.33333);
    expect(lambdaAsGiven(Math.fround(0.05))).toBe(0.05);
    expect(lambdaAsGiven(0.5)).toBe(0.5);
    expect(lambdaAsGiven(1)).toBe(1);
    expect(lambdaAsGiven(0)).toBe(0);
  });

  it("leaves a value alone that is not a float: a double-precision GROMACS stores the double", () => {
    expect(lambdaAsGiven(0.35)).toBe(0.35);
    expect(lambdaAsGiven(1 / 3)).toBe(1 / 3);
    expect(Number.isNaN(lambdaAsGiven(NaN))).toBe(true);
  });
});

describe("isGmxEdr and edrStartsWithFreeEnergy", () => {
  it("know an energy file by its first bytes", () => {
    expect(isGmxEdr(bytes("npt/lambda_3/ener.edr").slice(0, 16))).toBe(true);
    expect(isGmxEdr(new TextEncoder().encode("@ title"))).toBe(false);
    expect(isGmxEdr(new Uint8Array(2))).toBe(false);
  });

  it("tell from the first frame whether a file holds free-energy data", () => {
    expect(edrStartsWithFreeEnergy(bytes("npt/lambda_3/ener.edr"))).toBe(true);
    expect(edrStartsWithFreeEnergy(bytes("expanded/run/ener.edr"))).toBe(true);
    expect(edrStartsWithFreeEnergy(bytes("histogram/lambda_1/ener.edr"))).toBe(true);
    expect(edrStartsWithFreeEnergy(bytes("separate/lambda_1/ener.edr"))).toBe(false);
  });

  it("cannot tell when the bytes stop before the blocks of the first frame, or are no energy file", () => {
    const file = bytes("separate/lambda_1/ener.edr");
    expect(edrStartsWithFreeEnergy(file.slice(0, 100))).toBeNull();
    expect(edrStartsWithFreeEnergy(file.slice(0, frameStarts(file)[0] + 20))).toBeNull();
    expect(edrStartsWithFreeEnergy(new TextEncoder().encode("@ title not an energy file\n"))).toBeNull();
  });
});
