import { describe, expect, it } from "vitest";
import type { LegAnalysis } from "./analysis";
import { pairLegs } from "./pairs";
import { meanRow, repeatSets, repeatResult, spreadWarnings, type Repeat } from "./repeats";

const setsOf = (...names: string[]) => repeatSets(names.map((name) => ({ name }))).map((set) => [set.name, set.items.map((item) => item.name)]);

describe("repeatSets", () => {
  it("puts names together that differ in the number of the repeat only", () => {
    expect(setsOf("A~B/rep1", "A~B/rep2", "A~C/rep1", "A~C/rep2", "A~D")).toEqual([["A~B", ["A~B/rep1", "A~B/rep2"]], ["A~C", ["A~C/rep1", "A~C/rep2"]]]);
    expect(setsOf("Rep_1/water", "rep_2/water", "rep_3/water")).toEqual([["water", ["Rep_1/water", "rep_2/water", "rep_3/water"]]]);
    expect(setsOf("water_run1_vdw", "water_run2_vdw")).toEqual([["water_vdw", ["water_run1_vdw", "water_run2_vdw"]]]);
    expect(setsOf("replica 1", "replica 2")).toEqual([["", ["replica 1", "replica 2"]]]);
    // A number that all of them share is part of the name.
    expect(setsOf("run2/A/seed1", "run2/A/seed2")).toEqual([["run2/A", ["run2/A/seed1", "run2/A/seed2"]]]);
  });

  it("finds none where the names do not tell", () => {
    // Bare numbers may be ligands; one repeat has no mean; two numbers that both change are no plain repeats.
    for (const names of [["1", "2"], ["complex_1", "complex_2"], ["vdw1", "vdw2"], ["A/rep1", "B/rep2"], ["A/rep1"], ["rep1", "run2"], ["prep1", "prep2"], ["rep1a", "rep2a"], ["run1/rep1", "run1/rep2", "run2/rep1", "run2/rep2"], []]) {
      expect(setsOf(...names), names.join(", ")).toEqual([]);
    }
  });
});

const leg = (label: string, more: Partial<LegAnalysis> = {}, last = 1): LegAnalysis => ({
  id: label, label, temperature: 300, lambdaNames: ["fep"], files: [], unavailable: {}, warnings: [],
  mbar: { states: [[0], [last]], total: { deltaF: 0, dDeltaF: 0 }, steps: [], nK: [], overlap: [], overlapScalar: 1, converged: true }, ...more,
});
/** One leg per repeat, with these values. */
const repeats = (...values: number[]): Repeat[] => values.map((deltaF, i) => ({ name: `rep${i + 1}`, legs: [`rep${i + 1}`], result: { deltaF, dDeltaF: 0.5 } }));
const byId = (...legs: LegAnalysis[]) => new Map(legs.map((a) => [a.id, a]));
const three = byId(leg("rep1"), leg("rep2"), leg("rep3"));

describe("repeatResult", () => {
  it("gives the mean and the standard error between the repeats", () => {
    // 2, 4, 9: mean 5, sum of squares 26, SD = sqrt(26 / 2), SD / sqrt(3)
    expect(repeatResult(repeats(2, 4, 9), three, "MBAR")).toEqual({ deltaF: 5, dDeltaF: expect.closeTo(Math.sqrt(13 / 3), 12) });
    expect(repeatResult(repeats(-1, -1), three, "MBAR")).toEqual({ deltaF: -1, dDeltaF: 0 });
  });

  it("gives no mean when a repeat has no number", () => {
    const [a, b] = repeats(1, 2);
    expect(repeatResult([a, { ...b, result: { reason: "No solvent leg was found for x." } }], three, "MBAR")).toEqual({ reason: "No mean, because rep2 has no result. No solvent leg was found for x." });
    expect(repeatResult([a, { ...b, result: { reason: "No TI.", absent: true } }], three, "TI")).toEqual({ reason: "No mean, because rep2 has no result. No TI.", absent: true });
  });

  it("gives no mean over runs that are not the same calculation", () => {
    expect(repeatResult(repeats(1, 2), byId(leg("rep1"), leg("rep2", { temperature: 310 })), "MBAR")).toEqual({ reason: "No mean: rep1 ran at 300 K and rep2 at 310 K." });
    expect(repeatResult(repeats(1, 2), byId(leg("rep1"), leg("rep2", {}, 0.9)), "MBAR")).toEqual({ reason: "No mean: rep1 runs from λ = 0 to 1 and rep2 from λ = 0 to 0.9." });
    // One repeat holds a leg that the other lacks.
    const uneven: Repeat[] = [{ name: "rep1", legs: ["rep1/vdw", "rep1/restraints"], result: { deltaF: 1, dDeltaF: 0 } }, { name: "rep2", legs: ["rep2/vdw"], result: { deltaF: 1, dDeltaF: 0 } }];
    expect(repeatResult(uneven, byId(leg("rep1/vdw"), leg("rep1/restraints"), leg("rep2/vdw")), "MBAR")).toEqual({ reason: "No mean: not every repeat has a leg like rep1/restraints." });
  });

  it("works on the pairs of a binding calculation", () => {
    const labels = ["complex/rep1", "complex/rep2", "solvent/rep1", "solvent/rep2"];
    const [set, ...others] = repeatSets(pairLegs(labels.map((label) => ({ id: label, label }))));
    expect(others).toEqual([]);
    const items = set.items.map((pair, i) => ({ name: pair.name, legs: [pair.parts[0].bound!, pair.parts[0].solvent!], result: { deltaF: i, dDeltaF: 0 } }));
    expect(repeatResult(items, byId(...labels.map((label) => leg(label))), "MBAR")).toEqual({ deltaF: 0.5, dDeltaF: expect.closeTo(0.5, 12) });
  });
});

describe("spreadWarnings", () => {
  it("speaks up when the repeats lie further apart than their own errors allow", () => {
    expect(spreadWarnings({ MBAR: repeats(1, 1.5, 2) })).toEqual([]); // SD 0.5, errors 0.5
    expect(spreadWarnings({ TI: repeats(1, 1.5, 2), MBAR: repeats(0, 2, 4) })).toEqual(["The repeats spread more than their own errors tell (MBAR: standard deviation 4.0 times the error of one repeat). The runs may be too short to visit the same conformations."]);
    expect(spreadWarnings({ MBAR: [{ name: "rep1", legs: [], result: { reason: "none" } }] })).toEqual([]);
  });
});

describe("meanRow", () => {
  it("is a line of the CSV that says how many repeats it holds", () => {
    const row = meanRow("", "complex - solvent", 3, 300, { TI: { reason: "none" }, MBAR: { deltaF: 1, dDeltaF: 0.1 } });
    expect(row).toEqual({ name: "all repeats", kind: "complex - solvent mean over 3 repeats", temperature: 300, estimates: { MBAR: { deltaF: 1, dDeltaF: 0.1 } } });
  });
});
