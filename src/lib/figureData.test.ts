import { describe, expect, it } from "vitest";
import type { LegAnalysis } from "./analysis";
import { convergenceRows, convergenceTable, dhdlPoints, dhdlTable, extentWithErrors, overlapCells, overlapTable, stepPoints, stepTable } from "./figureData";

const KT = 0.00831446261815324 * 300; // kJ/mol at 300 K

/** Two components: coul goes 0 → 1 over the first three states, then vdw 0 → 1 over the last three. */
const analysis: LegAnalysis = {
  id: "leg1",
  label: "decouple",
  temperature: 300,
  lambdaNames: ["coul", "vdw"],
  files: [],
  unavailable: { BAR: "no samples" },
  warnings: [],
  ti: {
    states: [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1]],
    total: { deltaF: 5, dDeltaF: 0.2 },
    steps: [1, 2, 1, 1].map((deltaF) => ({ deltaF, dDeltaF: 0.1 })),
    means: [[1, 9], [2, 9], [3, 4], [9, 5], [9, 6]],
    sems: [[0.1, 0], [0.2, 0], [0.3, 0.4], [0, 0.5], [0, 0.6]],
  },
  mbar: {
    states: [[0, 0], [1, 1]],
    total: { deltaF: 5.5, dDeltaF: 0.3 },
    steps: [{ deltaF: 5.5, dDeltaF: 0.3 }],
    nK: [10, 10],
    overlap: [[0.9, 0.1], [0.1, 0.9]],
    overlapScalar: 0.2,
    converged: true,
  },
};

describe("stepPoints", () => {
  it("lists the steps of every estimator that has a result, in the unit asked for", () => {
    const points = stepPoints(analysis, "kJ/mol");
    expect(points.map((p) => p.estimator)).toEqual(["TI", "TI", "TI", "TI", "MBAR"]);
    expect(points[1]).toEqual({ estimator: "TI", from: 1, to: 2, fromLambda: "(0.5, 0)", toLambda: "(1, 0)", deltaG: 2 * KT, error: 0.1 * KT });
    // MBAR has the two end states only: its one step spans all states of the leg.
    expect([points[4].from, points[4].to]).toEqual([0, 4]);
    expect(stepTable(points, "kJ/mol").rows[4]).toEqual(["MBAR", "(0, 0)", "(1, 1)", 5.5 * KT, 0.3 * KT]);
  });
});

describe("overlapCells", () => {
  it("gives one cell per pair of states, and none without MBAR", () => {
    expect(overlapCells(analysis)).toEqual([
      { row: 0, column: 0, value: 0.9 },
      { row: 0, column: 1, value: 0.1 },
      { row: 1, column: 0, value: 0.1 },
      { row: 1, column: 1, value: 0.9 },
    ]);
    expect(overlapCells({ ...analysis, mbar: undefined })).toEqual([]);
    expect(overlapTable(analysis)).toEqual({ columns: ["λ", "(0, 0)", "(1, 1)"], rows: [["(0, 0)", 0.9, 0.1], ["(1, 1)", 0.1, 0.9]] });
  });
});

describe("dhdlPoints", () => {
  it("follows every component over the states where it changes", () => {
    const points = dhdlPoints(analysis, "kT");
    expect(points.filter((p) => p.component === "coul").map((p) => [p.lambda, p.mean, p.sem])).toEqual([
      [0, 1, 0.1],
      [0.5, 2, 0.2],
      [1, 3, 0.3],
    ]);
    expect(points.filter((p) => p.component === "vdw").map((p) => [p.state, p.lambda, p.mean])).toEqual([
      [2, 0, 4],
      [3, 0.5, 5],
      [4, 1, 6],
    ]);
    expect(dhdlTable(points, "kT").rows[0]).toEqual(["coul", 0, 1, 0.1]);
    expect(dhdlPoints({ ...analysis, ti: undefined }, "kT")).toEqual([]);
  });
});

describe("convergenceRows", () => {
  it("gives percent and the values in the unit asked for", () => {
    const rows = convergenceRows([{ fraction: 0.3, forward: 1, forwardError: 0.1, backward: 2, backwardError: Number.NaN }], "kJ/mol", 300);
    expect(rows[0].percent).toBe(30);
    expect(rows[0].forward).toBeCloseTo(KT, 14);
    expect(rows[0].backward).toBeCloseTo(2 * KT, 14);
    expect(rows[0].backwardError).toBeNaN();
    expect(convergenceTable(rows, "kJ/mol").columns[1]).toBe("forward (kJ/mol)");
  });
});

describe("extentWithErrors", () => {
  it("covers the error bars, takes a missing error as none and refuses an empty set", () => {
    expect(extentWithErrors([{ value: 1, error: 0.5 }, { value: -2, error: Number.NaN }, { value: Number.NaN, error: 1 }])).toEqual([-2, 1.5]);
    expect(() => extentWithErrors([])).toThrow("No finite value to draw.");
  });
});
