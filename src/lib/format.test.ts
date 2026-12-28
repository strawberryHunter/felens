import { describe, expect, it } from "vitest";
import type { LegAnalysis } from "./analysis";
import { decimalsFor, formatDuration, formatEstimate, formatNumber, inUnit, resultsCsv, toCsv } from "./format";

describe("decimalsFor", () => {
  it("shows the smallest error with one digit, between 2 and 4 decimals", () => {
    expect(decimalsFor([0.04, 0.3])).toBe(2);
    expect(decimalsFor([0.004, 0.3])).toBe(3);
    expect(decimalsFor([0.5])).toBe(2);
    expect(decimalsFor([0.0000012])).toBe(4);
    expect(decimalsFor([Number.NaN, 0])).toBe(2);
  });
});

describe("formatDuration", () => {
  it("writes ps, and ns from 1000 ps on", () => {
    expect([330.8, 5000.2 - 4700, 0.02, 0].map(formatDuration)).toEqual(["330.8 ps", "300.2 ps", "0.02 ps", "0 ps"]);
    expect([1000, 40000].map(formatDuration)).toEqual(["1.00 ns", "40.00 ns"]);
  });
});

describe("formatNumber", () => {
  it("uses a real minus sign and no minus for a rounded zero", () => {
    expect(formatNumber(-3.0412, 2)).toBe("−3.04");
    expect(formatNumber(3.0412, 3)).toBe("3.041");
    expect(formatNumber(-0.001, 2)).toBe("0.00");
    expect(formatNumber(Number.NaN, 2)).toBe("–");
  });
});

describe("formatEstimate", () => {
  it("writes value ± error and leaves a missing error out", () => {
    expect(formatEstimate({ deltaF: 3.0412, dDeltaF: 0.0431 }, 2)).toBe("3.04 ± 0.04");
    expect(formatEstimate({ deltaF: -1.5, dDeltaF: Number.NaN }, 2)).toBe("−1.50");
    expect(formatEstimate(undefined, 2)).toBe("–");
  });
});

describe("inUnit", () => {
  it("converts kT at the temperature of the run", () => {
    const e = { deltaF: 2, dDeltaF: 0.5 };
    expect(inUnit(e, "kT", 300)).toEqual(e);
    expect(inUnit(e, "kJ/mol", 300).deltaF).toBeCloseTo(2 * 0.00831446261815324 * 300, 14); // 4.98868 kJ/mol
    expect(inUnit(e, "kcal/mol", 300).dDeltaF).toBeCloseTo((0.5 * 0.00831446261815324 * 300) / 4.184, 14);
  });
});

describe("toCsv", () => {
  it("quotes cells with commas or quotes and leaves a missing number empty", () => {
    expect(toCsv(["a", "b"], [["x,y", 1.5], ['say "hi"', Number.NaN]])).toBe('a,b\n"x,y",1.5\n"say ""hi""",\n');
  });
});

describe("resultsCsv", () => {
  it("lists the total and every step of every estimator that has a result", () => {
    const analysis: LegAnalysis = {
      id: "leg1",
      label: "Coulomb",
      temperature: 300,
      lambdaNames: ["coul", "vdw"],
      files: [],
      unavailable: { BAR: "no ΔH columns" },
      warnings: [],
      ti: { states: [[0, 0], [1, 0]], total: { deltaF: 2, dDeltaF: 0.1 }, steps: [{ deltaF: 2, dDeltaF: 0.1 }], means: [], sems: [] },
    };
    expect(resultsCsv([analysis], "kT")).toBe(
      "leg,estimator,kind,from_state,to_state,from_lambda,to_lambda,delta_g,error,unit,temperature_K\n" + "Coulomb,TI,total,0,1,0 0,1 0,2,0.1,kT,300\n" + "Coulomb,TI,step,0,1,0 0,1 0,2,0.1,kT,300\n",
    );
  });

  it("begins with complex minus solvent where there are pairs", () => {
    const pairs = [
      { name: "A~B", temperature: 300, estimates: { TI: { deltaF: -0.5, dDeltaF: 0.2 }, MBAR: { deltaF: -0.25, dDeltaF: 0.125 } } },
      { name: "A~C", temperature: Number.NaN, estimates: {} },
    ];
    expect(resultsCsv([], "kcal/mol", pairs)).toBe(
      "leg,estimator,kind,from_state,to_state,from_lambda,to_lambda,delta_g,error,unit,temperature_K\n" + "A~B,TI,complex - solvent,,,,,-0.5,0.2,kcal/mol,300\n" + "A~B,MBAR,complex - solvent,,,,,-0.25,0.125,kcal/mol,300\n",
    );
  });
});
