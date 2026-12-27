import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { exactHarmonicDeltaF, harmonicOscillators, seededNormal, seededRandom } from "./__fixtures__/harmonic";
import { bar, barEstimate, barZero, expDeltaF } from "./bar";
import { toReducedPotentials, toTiGroups } from "./dataset";
import { parseGmxDhdl } from "./gmxDhdl";
import { mbarEstimate } from "./mbar";
import { tiEstimate } from "./ti";
import { compareLambda, sameLambda, type AlchemData, type TiGroup } from "./types";

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/benzene-coulomb/${name}`, import.meta.url), "utf8");
const windows = () => [0, 1, 2, 3, 4].map((i) => parseGmxDhdl(fixture(`${i}.xvg`)));

interface Expected {
  TI: { delta_f: number[][]; d_delta_f: number[][] };
  BAR: { delta_f: number[][]; d_delta_f: (number | null)[][] };
  MBAR: { delta_f: number[][]; d_delta_f: number[][]; overlap: number[][] };
}
const expected = JSON.parse(fixture("expected.json")) as Expected;

/** Every entry within `tolerance` (kT) of the alchemlyb value; null in the reference means NaN. */
function expectMatrix(ours: number[][], ref: (number | null)[][], tolerance: number): void {
  expect(ours.length).toBe(ref.length);
  for (let i = 0; i < ref.length; i++) {
    expect(ours[i].length).toBe(ref[i].length);
    for (let j = 0; j < ref[i].length; j++) {
      const r = ref[i][j];
      if (r === null) expect(ours[i][j]).toBeNaN();
      else expect(Math.abs(ours[i][j] - r)).toBeLessThan(tolerance);
    }
  }
}

/** A window made by hand: one λ component, dH/dλ values in kT, two states for the potentials. */
function handWindow(lambda: number, dhdl: number[], u: number[][] = [], evalStates: number[][] = []): AlchemData {
  return {
    temperature: 300,
    temperatureSource: "given",
    lambdaNames: ["fep"],
    time: Float64Array.from(dhdl.map((_, i) => i)),
    sampledStates: [[lambda]],
    stateIndex: new Int32Array(dhdl.length),
    dhdl: [Float64Array.from(dhdl)],
    evalStates,
    uNk: u.map((col) => Float64Array.from(col)),
    notes: [],
  };
}

describe("λ vectors", () => {
  it("compares and orders them as tuples", () => {
    expect(sameLambda([0.5, 0], [0.5, 0])).toBe(true);
    expect(sameLambda([0.5, 0], [0.5])).toBe(false);
    expect([[1, 0], [0, 1], [0, 0]].sort(compareLambda)).toEqual([[0, 0], [0, 1], [1, 0]]);
  });
});

describe("seeded generators of the tests", () => {
  it("repeat the same numbers and look standard normal", () => {
    expect(seededRandom(7)()).toBe(seededRandom(7)());
    const normal = seededNormal(11);
    const xs = Array.from({ length: 20000 }, () => normal());
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
    const variance = xs.reduce((a, b) => a + (b - mean) * (b - mean), 0) / xs.length;
    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(Math.abs(variance - 1)).toBeLessThan(0.05);
  });
});

/**
 * A file of an expanded ensemble: the state changes from row to row. The states are sampled in
 * another order than they are listed, and every number says where it comes from: file, row, state.
 */
function mixedFile(file: number, stateIndex: number[]): AlchemData {
  return {
    ...handWindow(0, stateIndex.map((_, row) => 100 * file + row), [0, 1, 2].map((k) => stateIndex.map((_, row) => 100 * file + row + k / 10)), [[0], [0.5], [1]]),
    sampledStates: [[1], [0], [0.5]],
    stateIndex: Int32Array.from(stateIndex),
  };
}

describe("toTiGroups", () => {
  it("orders the states by λ and joins files of the same state", () => {
    const groups = toTiGroups([handWindow(1, [5, 6]), handWindow(0, [1, 2]), handWindow(1, [7])]);
    expect(groups.map((g) => g.lambda)).toEqual([[0], [1]]);
    expect(Array.from(groups[0].dhdl[0])).toEqual([1, 2]);
    expect(Array.from(groups[1].dhdl[0])).toEqual([5, 6, 7]);
  });
  it("keeps the order of the files and of their rows where the state changes within a file", () => {
    const groups = toTiGroups([mixedFile(1, [0, 1, 1, 0]), mixedFile(2, [1, 0, 1])]);
    expect(groups.map((g) => [g.lambda, Array.from(g.dhdl[0])])).toEqual([
      [[0], [101, 102, 200, 202]],
      [[1], [100, 103, 201]],
    ]);
  });
  it("hands on the column of a state that fills one file, without a copy", () => {
    const file = handWindow(1, [5, 6]);
    expect(toTiGroups([handWindow(0, [1, 2]), file])[1].dhdl[0]).toBe(file.dhdl[0]);
  });
  it("refuses files that do not belong together", () => {
    const other = { ...handWindow(1, [1]), temperature: 310 };
    expect(() => toTiGroups([handWindow(0, [1]), other])).toThrow(/310 K/);
    expect(() => toTiGroups([handWindow(0, [1]), { ...handWindow(1, [1]), lambdaNames: ["coul"] }])).toThrow(/λ components/);
    expect(() => toTiGroups([])).toThrow(/No files/);
  });
});

describe("toReducedPotentials", () => {
  const states = [[0], [1]];
  it("orders the samples by the state they were drawn from", () => {
    const data = toReducedPotentials([handWindow(1, [0, 0], [[10, 20], [11, 21]], states), handWindow(0, [0], [[30], [31]], states)]);
    expect(data.nK).toEqual([1, 2]);
    expect(Array.from(data.u[0])).toEqual([30, 10, 20]);
    expect(Array.from(data.u[1])).toEqual([31, 11, 21]);
  });
  it("keeps the order of the files and of their rows where the state changes within a file", () => {
    const data = toReducedPotentials([mixedFile(1, [0, 1, 1, 0]), mixedFile(2, [1, 0, 1])]);
    expect(data.nK).toEqual([4, 0, 3]);
    expect(data.u.map((column) => Array.from(column))).toEqual([0, 0.1, 0.2].map((k) => [101, 102, 200, 202, 100, 103, 201].map((x) => x + k)));
  });
  it("names what is wrong with the files", () => {
    expect(() => toReducedPotentials([handWindow(0, [1])])).toThrow(/no ΔH columns/);
    expect(() => toReducedPotentials([handWindow(0, [1], [[1], [2]], states), handWindow(1, [1], [[1], [2]], [[0], [0.5]])])).toThrow(/differ from the 2 states/);
    expect(() => toReducedPotentials([handWindow(0.3, [1], [[1], [2]], states)])).toThrow(/not one of the states/);
  });
});

describe("tiEstimate", () => {
  it("integrates a straight line exactly and carries the errors of the means", () => {
    // dH/dλ = 2, 4, 6 kT at λ = 0, 0.5, 1 (each mean from two values ± 1): the integral is 4 kT.
    const groups: TiGroup[] = [0, 0.5, 1].map((lambda, i) => ({ lambda: [lambda], dhdl: [Float64Array.from([2 * i + 1, 2 * i + 3])] }));
    const ti = tiEstimate(groups);
    expect(ti.means.map((m) => m[0])).toEqual([2, 4, 6]);
    expect(ti.deltaF[0][2]).toBeCloseTo(4, 14);
    expect(ti.deltaF[2][0]).toBeCloseTo(-4, 14);
    expect(ti.deltaF[0][1]).toBeCloseTo(1.5, 14);
    // Each mean has the squared standard error 1 (values ± 1, n = 2). The weights of the three
    // means are 0.25, 0.5, 0.25, so the variance is 0.0625 + 0.25 + 0.0625.
    expect(ti.sem2.map((s) => s[0])).toEqual([1, 1, 1]);
    expect(ti.dDeltaF[0][2]).toBeCloseTo(Math.sqrt(0.375), 14);
    expect(ti.dDeltaF[0][1]).toBeCloseTo(Math.sqrt(0.125), 14);
    expect(ti.dDeltaF[1][1]).toBe(0);
  });
  it("adds the components of a path with several λ", () => {
    // First coul 0 → 1 with dH/dλ = 3, then vdw 0 → 1 with dH/dλ = -1: 3 - 1 = 2 kT.
    const groups: TiGroup[] = [
      { lambda: [0, 0], dhdl: [Float64Array.from([3, 3]), Float64Array.from([50, 50])] },
      { lambda: [1, 0], dhdl: [Float64Array.from([3, 3]), Float64Array.from([-1, -1])] },
      { lambda: [1, 1], dhdl: [Float64Array.from([70, 70]), Float64Array.from([-1, -1])] },
    ];
    const ti = tiEstimate(groups);
    expect(ti.deltaF[0][1]).toBeCloseTo(3, 14);
    expect(ti.deltaF[1][2]).toBeCloseTo(-1, 14);
    expect(ti.deltaF[0][2]).toBeCloseTo(2, 14);
  });
  it("matches alchemlyb on the benzene windows", () => {
    const ti = tiEstimate(toTiGroups(windows()));
    expectMatrix(ti.deltaF, expected.TI.delta_f, 1e-12);
    expectMatrix(ti.dDeltaF, expected.TI.d_delta_f, 1e-12);
  });
  it("refuses states of different shapes", () => {
    expect(() => tiEstimate([])).toThrow(/at least one state/);
    expect(() => tiEstimate([{ lambda: [0], dhdl: [Float64Array.from([1])] }, { lambda: [1, 0], dhdl: [Float64Array.from([1])] }])).toThrow(/λ values/);
  });
});

describe("BAR", () => {
  const states = [
    { k: 1, x0: 0 },
    { k: 4, x0: 0.5 },
  ];
  it("exponential averaging of a constant work is that work", () => {
    expect(expDeltaF([2, 2, 2])).toBeCloseTo(2, 14);
  });
  it("has its zero at the free energy difference when the work is constant", () => {
    // Forward work 1.5 and reverse work -1.5 for every sample: ΔF = 1.5 exactly, and the
    // function is then (trial value - 1.5), since ln((1 + e^x) / (1 + e^-x)) = x.
    expect(barZero([1.5, 1.5], [-1.5, -1.5], 1.5)).toBeCloseTo(0, 14);
    expect(barZero([1.5, 1.5], [-1.5, -1.5], 1.0)).toBeCloseTo(-0.5, 14);
    expect(barZero([1.5, 1.5], [-1.5, -1.5], 2.0)).toBeCloseTo(0.5, 14);
  });
  it("recovers the exact difference of two harmonic oscillators within its error", () => {
    const data = harmonicOscillators(states, [4000, 4000], 3);
    const exact = exactHarmonicDeltaF(states, 0, 1); // ln(4) / 2 = 0.693 kT
    const wF = Float64Array.from({ length: 4000 }, (_, n) => data.u[1][n] - data.u[0][n]);
    const wR = Float64Array.from({ length: 4000 }, (_, n) => data.u[0][4000 + n] - data.u[1][4000 + n]);
    const pair = bar(wF, wR);
    expect(pair.dDeltaF).toBeGreaterThan(0.005);
    expect(pair.dDeltaF).toBeLessThan(0.05);
    expect(Math.abs(pair.deltaF - exact)).toBeLessThan(3 * pair.dDeltaF);
    expect(() => bar([], [1])).toThrow(/samples from both states/);
  });
  it("matches alchemlyb on the benzene windows", () => {
    const result = barEstimate(toReducedPotentials(windows()));
    expectMatrix(result.deltaF, expected.BAR.delta_f, 1e-10);
    expectMatrix(result.dDeltaF, expected.BAR.d_delta_f, 1e-10);
    expect(result.pairs.length).toBe(4);
  });
  it("refuses a gap between the states that have samples", () => {
    const data = harmonicOscillators([...states, { k: 9, x0: 1 }], [100, 0, 100], 5);
    expect(() => barEstimate(data)).toThrow(/state 2 of 3 has no samples/);
  });
});

describe("mbarEstimate", () => {
  const states = [
    { k: 1, x0: 0 },
    { k: 2, x0: 0.4 },
    { k: 4, x0: 0.8 },
    { k: 9, x0: 1.0 },
  ];
  it("recovers the exact differences of harmonic oscillators within its errors", () => {
    const result = mbarEstimate(harmonicOscillators(states, [3000, 3000, 3000, 3000], 17));
    expect(result.converged).toBe(true);
    expect(result.warnings).toEqual([]);
    for (let j = 1; j < 4; j++) {
      const exact = exactHarmonicDeltaF(states, 0, j);
      expect(result.dDeltaF[0][j]).toBeGreaterThan(0.005);
      expect(result.dDeltaF[0][j]).toBeLessThan(0.06);
      expect(Math.abs(result.deltaF[0][j] - exact)).toBeLessThan(3 * result.dDeltaF[0][j]);
    }
    expect(result.f[0]).toBe(0);
    expect(result.dDeltaF[2][2]).toBe(0);
  });
  it("gives the free energy of a state without samples", () => {
    const result = mbarEstimate(harmonicOscillators(states, [4000, 0, 4000, 4000], 23));
    const exact = exactHarmonicDeltaF(states, 0, 1); // ln(2) / 2 = 0.347 kT
    expect(Math.abs(result.deltaF[0][1] - exact)).toBeLessThan(3 * result.dDeltaF[0][1]);
    expect(result.nK).toEqual([4000, 0, 4000, 4000]);
  });
  it("gives the same answer from another starting point", () => {
    const data = harmonicOscillators(states, [500, 500, 500, 500], 29);
    const a = mbarEstimate(data);
    const b = mbarEstimate(data, { initialF: [0, 5, -5, 3] });
    for (let k = 0; k < 4; k++) expect(Math.abs(a.f[k] - b.f[k])).toBeLessThan(1e-9);
  });
  it("follows free energies that lie hundreds of kT apart, also that of a state without samples", () => {
    // A constant added to the energies of a state is added to its free energy and changes nothing else.
    const offsets = [0, 500, -300, 250];
    for (const samples of [[400, 0, 400, 400], [400, 400, 400, 400]]) {
      const data = harmonicOscillators(states, samples, 43);
      const plain = mbarEstimate(data);
      const moved = mbarEstimate({ ...data, u: data.u.map((column, k) => column.map((x) => x + offsets[k])) }, { initialF: [0, 0, 0, 0] });
      expect(moved.converged).toBe(true);
      for (let k = 0; k < 4; k++) {
        expect(Math.abs(moved.f[k] - plain.f[k] - offsets[k])).toBeLessThan(1e-9);
        expect(Math.abs(moved.dDeltaF[0][k] - plain.dDeltaF[0][k])).toBeLessThan(1e-9);
      }
    }
  });
  it("has an overlap matrix whose rows sum to 1 and whose largest eigenvalue is 1", () => {
    const result = mbarEstimate(harmonicOscillators(states, [500, 500, 500, 500], 31));
    for (const row of result.overlap) expect(row.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    expect(result.overlapEigenvalues[0]).toBeCloseTo(1, 10);
    expect(result.overlapScalar).toBeGreaterThan(0);
    expect(result.overlapScalar).toBeLessThan(1);
  });
  it("matches alchemlyb on the benzene windows", () => {
    const result = mbarEstimate(toReducedPotentials(windows()));
    expectMatrix(result.deltaF, expected.MBAR.delta_f, 1e-10);
    expectMatrix(result.dDeltaF, expected.MBAR.d_delta_f, 1e-10);
    expectMatrix(result.overlap, expected.MBAR.overlap, 1e-10);
  });
  it("is right where the states hardly overlap and the errors are hundreds of kT", () => {
    // 38 rows over 16 of 28 states; the answer was worked out to 50 digits, see the README of the fixtures.
    const { n_k, u, from_first_state: exact } = JSON.parse(readFileSync(new URL("./__fixtures__/mbar-no-overlap.json", import.meta.url), "utf8")) as { n_k: number[]; u: number[][]; from_first_state: { delta_f: number[]; d_delta_f: number[] } };
    const result = mbarEstimate({ lambdaNames: ["state"], states: n_k.map((_, k) => [k]), nK: n_k, u: u.map((row) => Float64Array.from(row)) });
    expect(result.converged).toBe(true);
    expect(Math.max(...exact.d_delta_f)).toBeGreaterThan(348);
    for (let k = 0; k < n_k.length; k++) {
      expect(Math.abs(result.deltaF[0][k] - exact.delta_f[k])).toBeLessThan(1e-8);
      // Rounding of the free energies in the tenth digit moves an error of this size in the sixth.
      expect(Math.abs(result.dDeltaF[0][k] - exact.d_delta_f[k])).toBeLessThan(5e-6 * Math.max(1, exact.d_delta_f[k]));
    }
  });
  it("refuses input that cannot be used", () => {
    const data = harmonicOscillators(states, [10, 10, 10, 10], 37);
    expect(() => mbarEstimate({ ...data, nK: [10, 10, 10, 5] })).toThrow(/add up/);
    expect(() => mbarEstimate(data, { initialF: [0, 1] })).toThrow(/starting free energies/);
    const broken = { ...data, u: data.u.map((col, k) => (k === 1 ? Float64Array.from(col, (x, n) => (n === 3 ? Number.NaN : x)) : col)) };
    expect(() => mbarEstimate(broken)).toThrow(/sample 4 at state 2/);
    const below = { ...data, u: data.u.map((col, k) => (k === 1 ? Float64Array.from(col, (x, n) => (n === 3 ? -Infinity : x)) : col)) };
    expect(() => mbarEstimate(below)).toThrow(/sample 4 at state 2 is -Infinity/);
  });
  it("gives a sample with an energy of +∞ no weight in that state, as pymbar does", () => {
    // The first 20 samples of state 0 cannot occur in state 3: +∞ there, or an energy so large that exp(-u) is 0.
    const data = harmonicOscillators(states, [500, 500, 500, 500], 41);
    const withEnergy = (value: number) => ({ ...data, u: data.u.map((col, k) => (k === 3 ? Float64Array.from(col, (x, n) => (n < 20 ? value : x)) : col)) });
    const infinite = mbarEstimate(withEnergy(Infinity));
    const huge = mbarEstimate(withEnergy(1e6));
    expect(infinite.converged).toBe(true);
    expect(infinite.f.every(Number.isFinite)).toBe(true);
    expect(infinite.dDeltaF.flat().every(Number.isFinite)).toBe(true);
    for (let k = 0; k < 4; k++) expect(Math.abs(infinite.f[k] - huge.f[k])).toBeLessThan(1e-12);
    expect(Math.abs(infinite.dDeltaF[0][3] - huge.dDeltaF[0][3])).toBeLessThan(1e-12);
    // It is another answer than with the energies as they were.
    expect(Math.abs(infinite.f[3] - mbarEstimate(data).f[3])).toBeGreaterThan(1e-6);
  });
});
