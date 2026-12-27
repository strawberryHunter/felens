import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import type { LegAnalysis } from "../../src/lib/analysis";
import { resultsCsv } from "../../src/lib/format";

interface SystemResults {
  name: string;
  report: { system: string; inputs: string[]; browsers: { name: string; version: string | null; problems: string[] }[] };
  csv: Record<string, string>;
}
interface Comparison {
  inputs: { name: string; count: number }[];
  rows: { system: string; browser: string; version: string | null; largest: (number | null)[] }[];
  failures: string[];
}
const { numbersOf, difference, compareSystems, tableOf } = createRequire(import.meta.url)("./browserResults.cjs") as {
  numbersOf: (csv: string) => Map<string, [number, number]>;
  difference: (a: Map<string, [number, number]>, b: Map<string, [number, number]>) => { largest: number; count: number };
  compareSystems: (systems: SystemResults[], reference: { system: string; browser: string }) => Comparison;
  tableOf: (comparison: Comparison) => string;
};

/** The table the page writes for one leg with a TI result of `deltaF` ± `error` kT. */
const page = (deltaF: number, error = 0.1): string => {
  const step = { deltaF, dDeltaF: error };
  const leg: LegAnalysis = { id: "leg1", label: "VDW", temperature: 300, lambdaNames: ["fep"], files: [], ti: { states: [[0], [1]], total: step, steps: [step], means: [], sems: [] }, unavailable: {}, warnings: [] };
  return resultsCsv([leg], "kT");
};

describe("numbersOf", () => {
  it("reads every free energy and its error from the table the page writes", () => {
    expect([...numbersOf(page(-3.0625, 0.125))]).toEqual([
      ["VDW,TI,total,0,1", [-3.0625, 0.125]],
      ["VDW,TI,step,0,1", [-3.0625, 0.125]],
    ]);
  });

  it("refuses a table without the columns it needs", () => {
    expect(() => numbersOf("leg,error\nVDW,1\n")).toThrow("no column delta_g");
  });
});

describe("difference", () => {
  const of = (rows: Record<string, [number, number]>) => new Map(Object.entries(rows));

  it("gives the largest difference and the count of the numbers", () => {
    expect(difference(of({ a: [1, 0.5], b: [2, 0.5] }), of({ a: [1, 0.25], b: [2.125, 0.5] }))).toEqual({ largest: 0.25, count: 4 });
    // No number on both sides is no difference; on one side it is one without a size.
    expect(difference(of({ a: [1, Number.NaN] }), of({ a: [1, Number.NaN] }))).toEqual({ largest: 0, count: 1 });
    expect(difference(of({ a: [1, 1] }), of({ a: [1, Number.NaN] })).largest).toBe(Number.POSITIVE_INFINITY);
  });

  it("refuses tables with other rows", () => {
    expect(() => difference(of({ a: [1, 1] }), of({}))).toThrow("1 rows against 0");
    expect(() => difference(of({ a: [1, 1] }), of({ b: [1, 1] }))).toThrow("row a is missing");
  });
});

describe("compareSystems", () => {
  const system = (name: string, chrome: number, firefox: number): SystemResults => ({
    name,
    report: { system: `${name} 1`, inputs: ["sample"], browsers: [{ name: "Chrome", version: "159.0", problems: [] }, { name: "Firefox", version: "159.0", problems: [] }] },
    csv: { "chrome-sample": page(chrome), "firefox-sample": page(firefox) },
  });
  const reference = { system: "macos", browser: "Chrome" };

  it("sets every browser of every system against the reference", () => {
    const result = compareSystems([system("windows", 2, 2 + 2 ** -40), system("macos", 2, 2)], reference);
    expect(result.failures).toEqual([]);
    expect(result.inputs).toEqual([{ name: "sample", count: 4 }]);
    expect(result.rows.map((row) => [row.system, row.browser, row.version, row.largest])).toEqual([
      ["windows 1", "Chrome", "159.0", [0]],
      ["windows 1", "Firefox", "159.0", [2 ** -40]],
      ["macos 1", "Chrome", "159.0", [0]],
      ["macos 1", "Firefox", "159.0", [0]],
    ]);
    expect(tableOf(result)).toBe(
      ["| system | browser | sample (4) |", "|---|---|---|", "| windows 1 | Chrome 159.0 | 0 |", "| windows 1 | Firefox 159.0 | 9.1e-13 |", "| macos 1 | Chrome 159.0 | reference |", "| macos 1 | Firefox 159.0 | 0 |"].join("\n"),
    );
  });

  it("names what is off: a number, a missing result, a message in the console", () => {
    const windows = system("windows", 2, 2 + 2e-9);
    delete windows.csv["chrome-sample"];
    windows.report.browsers[1].problems.push("sample: console error");
    const result = compareSystems([windows, system("macos", 2, 2)], reference);
    expect(result.rows[0].largest).toEqual([null]);
    expect(result.failures).toEqual(["windows, Chrome: no result for sample", "windows, Firefox: sample: console error", "windows, Firefox: sample differs by 2.0e-9 kT"]);
    expect(tableOf(result)).toContain("| windows 1 | Chrome 159.0 | no result |");
  });

  it("refuses to compare without the reference", () => {
    expect(() => compareSystems([system("windows", 2, 2)], reference)).toThrow("no results of Chrome on macos");
  });
});
