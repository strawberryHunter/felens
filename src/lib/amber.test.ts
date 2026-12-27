import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { AMBER_LAMBDA, AmberReader, fixed4, parseAmberOut } from "./amber";

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8");

/** Window 0 (λ = 0) of the BACE complex / decharge leg: 298 K, kcal/mol in the file, 50 printed steps. */
const bace = fixture("amber-bace-decharge/0.out");
const baceExpected = JSON.parse(fixture("amber-bace-decharge/expected.json")) as {
  window0: { dhdl: number[]; dhdl_time_ps: number[]; unk: number[][]; unk_time_ps: number[]; unk_columns: number[] };
  python_6_4f: [number, string][];
};

/** One window of the TYK2 complex leg: 300 K, a record at step 0, 3 printed steps. */
const tyk2 = fixture("amber-tyk2/0.out");
const tyk2Expected = JSON.parse(fixture("amber-tyk2/expected.json")) as {
  lambda: number;
  dhdl: number[];
  dhdl_time_ps: number[];
  unk_shape: [number, number];
  unk_columns: number[];
  unk_time_ps: number[];
  unk_first_row: number[];
  unk_last_row: number[];
};

/** The text with one piece replaced; fails when the piece is not there once. */
function edit(text: string, piece: string, replacement: string): string {
  const parts = text.split(piece);
  if (parts.length < 2) throw new Error(`The fixture has no "${piece}".`);
  return parts[0] + replacement + parts.slice(1).join(piece);
}

describe("parseAmberOut", () => {
  it("reads a window of the BACE data set as alchemlyb does, to the last bit", () => {
    const { gradients, potentials } = parseAmberOut(bace);
    const w = baceExpected.window0;
    expect(gradients!.temperature).toBe(298);
    expect(gradients!.temperatureSource).toBe("file");
    expect(gradients!.lambdaNames).toEqual([AMBER_LAMBDA]);
    expect(gradients!.sampledStates).toEqual([[0]]);
    expect(Array.from(gradients!.dhdl[0])).toEqual(w.dhdl);
    expect(Array.from(gradients!.time)).toEqual(w.dhdl_time_ps);
    expect(gradients!.uNk).toEqual([]);
    expect(potentials!.evalStates).toEqual(w.unk_columns.map((c) => [c]));
    expect(Array.from(potentials!.time)).toEqual(w.unk_time_ps);
    expect(potentials!.dhdl).toEqual([]);
    for (const [k, column] of potentials!.uNk.entries()) expect(Array.from(column)).toEqual(w.unk.map((row) => row[k]));
    // The energy at the λ of the run is the reference: zero in every row.
    expect(Array.from(potentials!.uNk[0]).every((u) => u === 0)).toBe(true);
    expect(gradients!.notes).toEqual([]);
  });

  it("counts a printed step once, although both TI regions and the averages repeat it", () => {
    expect(bace.split("\n").filter((line) => line.startsWith(" NSTEP")).length).toBeGreaterThan(100);
    expect(bace).toContain("A V E R A G E S   O V E R");
    const { gradients, potentials } = parseAmberOut(bace);
    expect(gradients!.time.length).toBe(50);
    expect(potentials!.time.length).toBe(50);
  });

  it("gives dV/dλ and the MBAR energies rows of their own", () => {
    const { gradients, potentials } = parseAmberOut(tyk2);
    expect(gradients!.temperature).toBe(300);
    expect(gradients!.sampledStates).toEqual([[tyk2Expected.lambda]]);
    expect(Array.from(gradients!.dhdl[0])).toEqual(tyk2Expected.dhdl);
    expect(Array.from(gradients!.time)).toEqual(tyk2Expected.dhdl_time_ps);
    expect([potentials!.time.length, potentials!.uNk.length]).toEqual(tyk2Expected.unk_shape);
    expect(gradients!.time.length).not.toBe(potentials!.time.length);
    expect(Array.from(potentials!.time)).toEqual(tyk2Expected.unk_time_ps);
    expect(potentials!.evalStates).toEqual(tyk2Expected.unk_columns.map((c) => [c]));
    expect(potentials!.uNk.map((column) => column[0])).toEqual(tyk2Expected.unk_first_row);
    expect(potentials!.uNk.map((column) => column[column.length - 1])).toEqual(tyk2Expected.unk_last_row);
  });

  it("leaves the MBAR energies out when MBAR is off or the λ of the run is not among their λ values", () => {
    const off = parseAmberOut(edit(bace, "ifmbar  =       1", "ifmbar  =       0"));
    expect(off.potentials).toBeNull();
    expect(off.gradients!.time.length).toBe(50);
    const other = parseAmberOut(edit(bace, "clambda =  0.0000", "clambda =  0.3000"));
    expect(other.potentials).toBeNull();
    expect(other.gradients!.sampledStates).toEqual([[0.3]]);
    expect(other.gradients!.notes[0]).toMatch(/^The λ of the run \(0\.3000\) is not among the λ values of its MBAR energies \(0\.0000, 0\.2500, 0\.5000, 0\.7500, 1\.0000\)/);
  });

  it("says when the run stopped before its end, and when a value did not fit its field", () => {
    const stopped = parseAmberOut(edit(bace, "   5.  TIMINGS\n", ""));
    expect(stopped.gradients!.notes).toEqual([expect.stringContaining("did not reach its end")]);
    expect(stopped.gradients!.time.length).toBe(50);
    const stars = parseAmberOut(edit(bace, " DV/DL  =        -3.1522", " DV/DL  =  *************"));
    expect(stars.gradients!.dhdl[0][0]).toBe(Infinity);
    expect(stars.gradients!.notes).toEqual(["1 dV/dλ value did not fit the field AMBER prints them in (stars) and is not finite."]);
    const energy = parseAmberOut(edit(bace, "Energy at 1.0000 = -143956.9568", "Energy at 1.0000 = ************"));
    expect(energy.potentials!.uNk[4][0]).toBe(Infinity);
    expect(energy.potentials!.notes).toEqual(["1 MBAR energy is above 0 kcal/mol; 1 of them did not fit the field AMBER prints them in (stars) and count as +∞."]);
  });

  it("fails with the reason when the file cannot be used", () => {
    expect(() => parseAmberOut("a\nb\nc\n")).toThrow(/holds no data/);
    expect(() => parseAmberOut("1\n2\n3\n4\n5\n6\n7\n8\n")).toThrow(/No "CONTROL DATA" section/);
    expect(() => parseAmberOut(edit(bace, "temp0   = 298.00000", "tempX   = 298.00000"))).toThrow(/No "temp0" record/);
    expect(() => parseAmberOut(edit(bace, "Free energy options:", "Free energy off:"))).toThrow(/No free-energy section/);
    expect(() => parseAmberOut(edit(bace, "mbar_states =       5", "mbar_states =       4"))).toThrow(/lists 5 λ values for the MBAR energies but states mbar_states = 4/);
    expect(() => parseAmberOut(edit(bace, "Energy at 0.5000 = -143955.3806\n", ""))).toThrow(/MBAR block 1 has no energy at λ = 0\.5000/);
    expect(() => parseAmberOut(edit(bace, "   3.  ATOMIC COORDINATES AND VELOCITIES", "   3.  nothing"))).toThrow(/No "ATOMIC COORDINATES" section/);
    expect(() => parseAmberOut(edit(bace, "   4.  RESULTS", "   4.  nothing"))).toThrow(/No "RESULTS" section/);
    expect(() => parseAmberOut(bace + bace)).toThrow(/several output files joined into one/);
    // No dV/dλ and no MBAR energies: nothing to use.
    const empty = edit(bace, "ifmbar  =       1", "ifmbar  =       0").split(" DV/DL  =").join(" DVDL   =");
    expect(() => parseAmberOut(empty)).toThrow(/no dV\/dλ values and no MBAR energies/);
  });
});

describe("AmberReader", () => {
  const inPieces = (text: string, size: number) => {
    const bytes = new TextEncoder().encode(text);
    const reader = new AmberReader();
    for (let at = 0; at < bytes.length; at += size) reader.push(bytes.subarray(at, at + size));
    return reader.finish();
  };

  it("gives the same tables wherever the file is cut into pieces, with any kind of line end", () => {
    const whole = parseAmberOut(tyk2);
    for (const text of [tyk2, tyk2.replace(/\n/g, "\r\n"), tyk2.replace(/\n/g, "\r")]) for (const size of [1, 7, 1000]) expect(inPieces(text, size)).toEqual(whole);
    expect(inPieces(bace, 4096)).toEqual(parseAmberOut(bace));
    expect(inPieces(bace.trimEnd(), 4096)).toEqual(parseAmberOut(bace));
  });

  it("refuses an output file of another program without reading it to its end", () => {
    const reader = new AmberReader();
    const part = new TextEncoder().encode("one more line of a log\n".repeat(100000));
    expect(() => {
      for (let i = 0; i < 50; i++) reader.push(part);
    }).toThrow(/No "CONTROL DATA" section: this is not the output file \(mdout\) of an AMBER run/);
  });

  it("passes over a line that never ends, as a crash of the disk leaves it", () => {
    const [before, ...after] = bace.split("MBAR Energy analysis");
    const text = `${before}${"\0".repeat(3 << 20)}\nMBAR Energy analysis${after.join("MBAR Energy analysis")}`;
    expect(inPieces(text, 1 << 16)).toEqual(parseAmberOut(bace));
  });
});

describe("fixed4", () => {
  it("writes numbers as Python's %6.4f does, ties to the even digit", () => {
    expect(baceExpected.python_6_4f.length).toBeGreaterThan(200);
    for (const [x, written] of baceExpected.python_6_4f) expect(fixed4(x)).toBe(written);
    expect(fixed4(0.03125)).toBe("0.0312");
    expect(fixed4(0.09375)).toBe("0.0938");
  });
});
