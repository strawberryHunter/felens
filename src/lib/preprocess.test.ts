import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { seededNormal } from "./__fixtures__/harmonic";
import { endToEnd, forwardBackward } from "./convergence";
import { parseGmxDhdl } from "./gmxDhdl";
import { ConstantSeriesError, decorrelate, detectEquilibration, dhdlSeries, rowRange, statisticalInefficiency, subsampleIndices, takeRows, timeOrder, uNkSeries } from "./preprocess";
import type { AlchemData } from "./types";

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/benzene-coulomb/${name}`, import.meta.url), "utf8");
const windows = () => [0, 1, 2, 3, 4].map((i) => parseGmxDhdl(fixture(`${i}.xvg`)));

interface Expected {
  TI: { delta_f: number[][]; d_delta_f: number[][] };
  MBAR: { delta_f: number[][]; d_delta_f: number[][] };
  decorrelated: Record<"dhdl" | "dhdl_burnin" | "unk" | "unk_burnin", number[][]>;
  convergence_fifths: Record<"TI" | "BAR" | "MBAR", Record<"Forward" | "Forward_Error" | "Backward" | "Backward_Error", (number | null)[]>>;
}
const expected = JSON.parse(fixture("expected.json")) as Expected;

/** AR(1) noise x_t = φ x_(t-1) + ε_t, whose statistical inefficiency is (1 + φ) / (1 - φ). */
function ar1(phi: number, n: number, seed: number): Float64Array {
  const normal = seededNormal(seed);
  const out = new Float64Array(n);
  let x = 0;
  for (let i = -200; i < n; i++) {
    x = phi * x + normal();
    if (i >= 0) out[i] = x;
  }
  return out;
}

/** pymbar's `detect_equilibration` as it is written there: the whole calculation again for every start. */
function startByStart(a: Float64Array) {
  const T = a.length;
  let best = { start: 0, g: 1, nEff: -Infinity };
  for (let t = 0; t < T - 1; t++) {
    let g: number;
    try {
      g = Math.fround(statisticalInefficiency(a, true, t, T));
    } catch (error) {
      if (!(error instanceof ConstantSeriesError)) throw error;
      g = Math.fround(T - t + 1);
    }
    const nEff = Math.fround((T - t + 1) / g);
    if (nEff > best.nEff) best = { start: t, g, nEff };
  }
  return best;
}

/** A window made by hand with two states; times in ps, energies in kT. */
function handWindow(time: number[], dhdl: number[][], uNk: number[][], own = 0): AlchemData {
  const states = [[0], [1]];
  return {
    temperature: 300,
    temperatureSource: "given",
    lambdaNames: dhdl.map((_, i) => `l${i}`),
    time: Float64Array.from(time),
    sampledStates: [states[own]],
    stateIndex: new Int32Array(time.length),
    dhdl: dhdl.map((c) => Float64Array.from(c)),
    evalStates: uNk.length > 0 ? states.slice(0, uNk.length) : [],
    uNk: uNk.map((c) => Float64Array.from(c)),
    notes: [],
  };
}

describe("statisticalInefficiency", () => {
  it("is about 1 for independent samples", () => {
    const g = statisticalInefficiency(ar1(0, 20000, 1));
    expect(g).toBeGreaterThanOrEqual(1);
    expect(g).toBeLessThan(1.1);
  });
  it("is (1 + φ) / (1 - φ) for AR(1) noise", () => {
    expect(statisticalInefficiency(ar1(0.5, 50000, 2))).toBeGreaterThan(3 * 0.9);
    expect(statisticalInefficiency(ar1(0.5, 50000, 2))).toBeLessThan(3 * 1.1);
    expect(statisticalInefficiency(ar1(0.8, 50000, 3), true)).toBeGreaterThan(9 * 0.85);
    expect(statisticalInefficiency(ar1(0.8, 50000, 3), true)).toBeLessThan(9 * 1.15);
  });
  it("works on a part of the series and refuses a constant one", () => {
    const x = ar1(0.5, 2000, 4);
    expect(statisticalInefficiency(x, false, 500, 2000)).toBe(statisticalInefficiency(x.slice(500)));
    expect(() => statisticalInefficiency([2, 2, 2, 2])).toThrow(ConstantSeriesError);
    expect(() => statisticalInefficiency([])).toThrow(/at least one sample/);
  });
});

describe("detectEquilibration", () => {
  it("finds the end of a transient at the start", () => {
    // 150 samples that relax from 12 to 0, then 850 stationary samples of unit variance.
    const normal = seededNormal(5);
    const x = Float64Array.from({ length: 1000 }, (_, i) => (i < 150 ? 12 * (1 - i / 150) : 0) + normal());
    const eq = detectEquilibration(x);
    expect(eq.start).toBeGreaterThan(100);
    expect(eq.start).toBeLessThan(220);
    expect(eq.g).toBeLessThan(1.5);
  });
  it("returns the start that leaves the most independent samples", () => {
    const x = ar1(0.3, 500, 6);
    const eq = detectEquilibration(x);
    for (const t of [0, 1, 10, 100, 400]) {
      const g = Math.fround(statisticalInefficiency(x, true, t, 500));
      expect(eq.nEff).toBeGreaterThanOrEqual(Math.fround((500 - t + 1) / g));
    }
    expect(eq.nEff).toBe(Math.fround((500 - eq.start + 1) / eq.g));
  });
  it("gives exactly what the calculation start by start gives", () => {
    const n = 600;
    const noise = (phi: number, seed: number) => ar1(phi, n, seed);
    const changed = (a: Float64Array, change: (x: number, i: number) => number) => a.map(change);
    const cases: Record<string, Float64Array> = {
      "independent samples": noise(0, 21),
      "correlated samples": noise(0.9, 22),
      "strongly correlated samples": noise(0.995, 23),
      "a relaxation at the start": changed(noise(0.7, 24), (x, i) => x + 8 * Math.exp(-i / 40)),
      "a first value far off": changed(noise(0.7, 25), (x, i) => (i === 0 ? 1e9 : x)),
      "a jump in the middle": changed(noise(0.5, 26), (x, i) => (i < 290 ? x + 1e6 : x)),
      "one value far off in the middle": changed(noise(0.5, 27), (x, i) => (i === 333 ? 1e7 : x)),
      "a drift": changed(noise(0.5, 28), (x, i) => x + i / 20),
      "a drift without noise": Float64Array.from({ length: n }, (_, i) => i / 7),
      "values far from zero": changed(noise(0.8, 29), (x) => x + 1e8),
      "values too far from zero for their digits": changed(noise(0.8, 30), (x) => x + 1e15),
      "whole numbers": changed(noise(0.5, 31), (x) => Math.round(x)),
      "two values in turn": Float64Array.from({ length: n }, (_, i) => i % 2),
      "a constant end": changed(noise(0.5, 32), (x, i) => (i < 350 ? x : 0.1)),
      "a constant end but for the last value": changed(noise(0.5, 33), (x, i) => (i < 350 || i === n - 1 ? x : 0.1)),
      "a constant start": changed(noise(0.5, 34), (x, i) => (i < 350 ? 0.1 : x)),
    };
    for (let length = 2; length <= 12; length++) cases[`${length} samples`] = noise(0.5, 40 + length).slice(0, length);
    for (const [name, a] of Object.entries(cases)) expect({ name, ...detectEquilibration(a) }).toEqual({ name, ...startByStart(a) });
  });
  it("refuses values that are not finite numbers", () => {
    expect(() => detectEquilibration([1, 2, 1, Infinity, 2, 1])).toThrow(/not finite numbers/);
    expect(() => detectEquilibration([1, 2, NaN, 1, 2, 1])).toThrow(/not finite numbers/);
  });
  it("takes a run of 100 000 rows in its stride", () => {
    // AR(1) noise with g = 19 behind a relaxation of 10 000 rows. Start by start this takes minutes.
    const x = ar1(0.9, 100000, 35).map((value, i) => value + 40 * Math.max(0, 1 - i / 10000));
    const eq = detectEquilibration(x);
    expect(eq.start).toBeGreaterThan(8000);
    expect(eq.start).toBeLessThan(12000);
    expect(eq.g).toBeGreaterThan(19 * 0.8);
    expect(eq.g).toBeLessThan(19 * 1.2);
  });
  it("keeps everything of a constant series", () => {
    expect(detectEquilibration([3, 3, 3, 3])).toEqual({ start: 0, g: 1, nEff: 1 });
  });
});

describe("subsampleIndices", () => {
  it("takes every ceil(g)-th sample when conservative", () => {
    expect(subsampleIndices(10, 2.3, true)).toEqual([0, 3, 6, 9]);
    expect(subsampleIndices(4, 1, true)).toEqual([0, 1, 2, 3]);
  });
  it("takes the samples nearest to multiples of g otherwise, halves to the even number", () => {
    // 0, 2.5, 5, 7.5, 10: 2.5 rounds to 2 and 7.5 to 8, as Python's round.
    expect(subsampleIndices(10, 2.5, false)).toEqual([0, 2, 5, 8]);
    expect(() => subsampleIndices(10, 0.5, true)).toThrow(/at least 1/);
  });
});

describe("series, rows and time order", () => {
  const w = handWindow([0, 1, 2], [[1, 2, 3], [10, 20, 30]], [[5, 6, 7], [8, 6, 4]]);
  it("sums dH/dλ over the components", () => {
    expect(Array.from(dhdlSeries(w))).toEqual([11, 22, 33]);
    expect(() => dhdlSeries(handWindow([0], [], [[1], [2]]))).toThrow(/no dH\/dλ/);
  });
  it("takes the energy at the neighbouring state minus that at the own state", () => {
    expect(Array.from(uNkSeries(w))).toEqual([3, 0, -3]); // state 1 - state 0
    const last = handWindow([0, 1, 2], [[1, 2, 3]], [[5, 6, 7], [8, 6, 4]], 1);
    expect(Array.from(uNkSeries(last))).toEqual([-3, 0, 3]); // the last window looks back
    expect(Array.from(uNkSeries(w, "all"))).toEqual([13, 12, 11]);
    expect(() => uNkSeries(handWindow([0], [[1]], []))).toThrow(/no ΔH columns/);
  });
  it("takes rows of every column", () => {
    const part = takeRows(w, [2, 0]);
    expect(Array.from(part.time)).toEqual([2, 0]);
    expect(Array.from(part.dhdl[1])).toEqual([30, 10]);
    expect(Array.from(part.uNk[0])).toEqual([7, 5]);
    expect(part.stateIndex.length).toBe(2);
  });
  it("gives neighbouring rows as a view on the columns", () => {
    const part = rowRange(w, 1, 3);
    expect(part).toEqual(takeRows(w, [1, 2]));
    for (const [column, whole] of [[part.time, w.time], [part.stateIndex, w.stateIndex], [part.dhdl[1], w.dhdl[1]], [part.uNk[0], w.uNk[0]]]) expect(column.buffer).toBe(whole.buffer);
  });
  it("keeps the first row of a repeated time and sorts by time", () => {
    expect(timeOrder([0, 1, 2])).toEqual({ rows: [0, 1, 2], duplicates: 0, sorted: false });
    expect(timeOrder([0, 1, 1, 2])).toEqual({ rows: [0, 1, 3], duplicates: 1, sorted: false });
    expect(timeOrder([2, 0, 1])).toEqual({ rows: [1, 2, 0], duplicates: 0, sorted: true });
  });
});

describe("decorrelate", () => {
  it("keeps the same rows as alchemlyb, without and with burn-in removal", () => {
    for (const [i, w] of windows().entries()) {
      expect(Array.from(decorrelate(w, "dhdl").data.time)).toEqual(expected.decorrelated.dhdl[i]);
      expect(Array.from(decorrelate(w, "uNk").data.time)).toEqual(expected.decorrelated.unk[i]);
      expect(Array.from(decorrelate(w, "dhdl", { removeBurnin: true }).data.time)).toEqual(expected.decorrelated.dhdl_burnin[i]);
      expect(Array.from(decorrelate(w, "uNk", { removeBurnin: true }).data.time)).toEqual(expected.decorrelated.unk_burnin[i]);
    }
  });
  it("reports g, the burn-in and the counts", () => {
    const result = decorrelate(windows()[0], "dhdl", { removeBurnin: true });
    expect(result.total).toBe(251);
    expect(result.burnin).toBe(16); // rows, 160 ps
    expect(result.g).toBeCloseTo(1.08, 2);
    expect(result.kept).toBe(218);
  });
  it("drops repeated times, sorts, and says so", () => {
    const w = handWindow([3, 0, 1, 1, 2], [[4, 1, 2, 9, 3]], []);
    const result = decorrelate(w, "dhdl");
    expect(result.total).toBe(4);
    expect(result.data.notes.join(" ")).toMatch(/1 row repeats.*sorted/);
    expect(Array.from(result.data.time)[0]).toBe(0);
  });
  it("hands on the columns without a copy when it keeps every row", () => {
    const w = handWindow([0, 1, 2, 3], [[1, -1, 1, -1]], []);
    const result = decorrelate(w, "dhdl");
    expect(result.kept).toBe(4);
    expect(result.data.dhdl[0].buffer).toBe(w.dhdl[0].buffer);
    expect(result.data.notes).not.toBe(w.notes);
  });
  it("keeps all rows of a constant series and says so", () => {
    const result = decorrelate(handWindow([0, 1, 2], [[5, 5, 5]], []), "dhdl");
    expect(result.kept).toBe(3);
    expect(result.g).toBe(1);
    expect(result.data.notes.join(" ")).toMatch(/constant/);
  });
});

describe("convergence", () => {
  const near = (ours: number, ref: number | null, tolerance: number) => {
    if (ref === null) expect(ours).toBeNaN();
    else expect(Math.abs(ours - ref)).toBeLessThan(tolerance);
  };
  it("gives the end-to-end difference of the estimators", () => {
    const ti = endToEnd(windows(), "TI");
    near(ti.deltaF, expected.TI.delta_f[0][4], 1e-12);
    near(ti.dDeltaF, expected.TI.d_delta_f[0][4], 1e-12);
    const mbar = endToEnd(windows(), "MBAR");
    near(mbar.deltaF, expected.MBAR.delta_f[0][4], 1e-10);
    expect(mbar.f?.length).toBe(5);
    expect(endToEnd(windows(), "BAR").dDeltaF).toBeNaN(); // four steps: the error is not known
  });
  it("matches alchemlyb forward and backward, in fifths", () => {
    for (const name of ["TI", "BAR", "MBAR"] as const) {
      const ref = expected.convergence_fifths[name];
      const ours = forwardBackward(windows(), name, 5);
      expect(ours.map((p) => p.fraction)).toEqual([0.2, 0.4, 0.6, 0.8, 1]);
      for (const [k, point] of ours.entries()) {
        near(point.forward, ref.Forward[k], 1e-9);
        near(point.backward, ref.Backward[k], 1e-9);
        near(point.forwardError, ref.Forward_Error[k], 1e-9);
        near(point.backwardError, ref.Backward_Error[k], 1e-9);
      }
    }
  });
  it("refuses fractions it cannot make", () => {
    expect(() => forwardBackward(windows(), "TI", 0)).toThrow(/positive whole number/);
    expect(() => forwardBackward(windows(), "TI", 500)).toThrow(/fewer than the 500 fractions/);
  });
});
