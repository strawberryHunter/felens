import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseGmxDhdl } from "../../src/lib/gmxDhdl";
import { repeatRows } from "./longRun";

const SMALL = ["# made by a test", '@ s0 legend "dH/dl"', "0.0000  1.5 2.5", "10.0000  1.6 2.6", "20.0000  1.7 2.7", ""].join("\n");

const joined = (text: string, times: number) => [...repeatRows(text, times)].join("");

describe("repeatRows", () => {
  it("writes the header once and the rows `times` times, with the time (ps) running on in the same step", () => {
    const lines = joined(SMALL, 3).trimEnd().split("\n");
    expect(lines.slice(0, 2)).toEqual(["# made by a test", '@ s0 legend "dH/dl"']);
    const rows = lines.slice(2);
    expect(rows).toHaveLength(9);
    expect(rows.map((row) => row.split(/\s+/)[0])).toEqual(["0.0000", "10.0000", "20.0000", "30.0000", "40.0000", "50.0000", "60.0000", "70.0000", "80.0000"]);
    // The values of a row are those of the row it copies.
    expect(rows.map((row) => row.slice(row.indexOf(" ")))).toEqual([0, 1, 2, 0, 1, 2, 0, 1, 2].map((i) => ["  1.5 2.5", "  1.6 2.6", "  1.7 2.7"][i]));
  });

  it("gives the file back for times = 1", () => {
    expect(joined(SMALL, 1)).toBe(SMALL);
  });

  it("keeps leading blanks and the decimals of the time column", () => {
    const text = "    0.50 7\n    1.00 8\n";
    expect(joined(text, 2)).toBe("    0.50 7\n    1.00 8\n    1.50 7\n    2.00 8\n");
  });

  it("refuses what it cannot repeat, with the reason", () => {
    expect(() => joined(SMALL, 0)).toThrow(/whole number of at least 1/);
    expect(() => joined(SMALL, 1.5)).toThrow(/whole number of at least 1/);
    expect(() => joined("# only a header\n0.0 1\n", 2)).toThrow(/1 data row/);
    expect(() => joined("0.0 1\n# late\n10.0 2\n", 2)).toThrow(/header line follows/);
    expect(() => joined("1e1 1\n2e1 2\n", 2)).toThrow(/plain decimals/);
    expect(() => joined("10.0 1\n10.0 2\n", 2)).toThrow(/does not increase/);
  });

  it("gives a file the dhdl.xvg reader takes: the same state and columns, `times` times the rows", () => {
    const text = readFileSync(new URL("../../src/lib/__fixtures__/benzene-coulomb/2.xvg", import.meta.url), "utf8");
    const once = parseGmxDhdl(text);
    const fourTimes = parseGmxDhdl(joined(text, 4));
    expect(once.time.length).toBe(251);
    expect(fourTimes.time.length).toBe(4 * 251);
    expect(fourTimes.sampledStates).toEqual(once.sampledStates);
    expect(fourTimes.evalStates).toEqual(once.evalStates);
    expect(fourTimes.uNk.length).toBe(once.uNk.length);
    expect(fourTimes.temperature).toBe(once.temperature);
    // The energies (kT) of a copied row are those of the row it copies.
    expect(Array.from(fourTimes.uNk[0].subarray(251, 502))).toEqual(Array.from(once.uNk[0]));
    // Time in ps: the copies follow each other without a gap.
    const step = once.time[1] - once.time[0];
    for (let i = 1; i < fourTimes.time.length; i++) expect(fourTimes.time[i] - fourTimes.time[i - 1]).toBeCloseTo(step, 9);
  });
});
