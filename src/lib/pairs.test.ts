import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyzeLeg, groupLegs, parseFiles, type LegAnalysis } from "./analysis";
import { pairLegs, pairResult, pairRow, pairWarnings } from "./pairs";

/** The pairs among legs of these names; the name of a leg is also its id. */
const pairsOf = (...labels: string[]) => pairLegs(labels.map((label) => ({ id: label, label })));
/** Name and formula of every pair. */
const rows = (...labels: string[]) => pairsOf(...labels).map((p) => [p.name, p.formula]);

describe("pairLegs", () => {
  it("pairs two legs whose names differ in the word for complex and solvent only", () => {
    expect(pairsOf("complex", "solvated")).toEqual([{ name: "", formula: "complex − solvated", parts: [{ bound: "complex", solvent: "solvated" }] }]);
    // The order of the legs does not matter, nor how the words are written.
    expect(pairsOf("WATER", "Protein")).toEqual([{ name: "", formula: "Protein − WATER", parts: [{ bound: "Protein", solvent: "WATER" }] }]);
    expect(rows("bound", "free")).toEqual([["", "bound − free"]]);
    expect(rows("com", "aq")).toEqual([["", "com − aq"]]);
  });

  it("gives every pair of ligands a result of its own, wherever the word stands", () => {
    const both = [["A~B", "complex − solvent"], ["A~C", "complex − solvent"]];
    expect(rows("A~B/complex", "A~B/solvent", "A~C/complex", "A~C/solvent")).toEqual(both);
    expect(rows("complex/A~B", "complex/A~C", "solvent/A~B", "solvent/A~C")).toEqual(both);
    expect(rows("A~B_complex", "A~B_solvent", "complex-A~C", "solvent-A~C")).toEqual(both);
  });

  it("is not misled by the same words in the name of a ligand", () => {
    expect(rows("lig_1~lig_2/complex", "lig_1~lig_2/ligand", "lig_1~lig_3/complex", "lig_1~lig_3/ligand")).toEqual([["lig_1~lig_2", "complex − ligand"], ["lig_1~lig_3", "complex − ligand"]]);
    expect(rows("free_energy_bound", "free_energy_unbound")).toEqual([["", "bound − unbound"]]);
  });

  it("names a pair by what tells it from the others only", () => {
    expect(rows("complex/TI", "ligand/TI")).toEqual([["", "complex − ligand"]]);
    expect(rows("run/A~B/complex/TI", "run/A~B/ligand/TI", "run/A~C/complex/TI", "run/A~C/ligand/TI", "other")).toEqual([["A~B", "complex − ligand"], ["A~C", "complex − ligand"]]);
    // That the legs hold one part of the path only is worth telling.
    expect(rows("complex/vdw", "solvent/vdw")).toEqual([["vdw", "complex − solvent"]]);
    expect(rows("A~B/complex/vdw", "A~B/solvent/vdw", "A~C/complex/vdw", "A~C/solvent/vdw").map(([name]) => name)).toEqual(["A~B/vdw", "A~C/vdw"]);
  });

  it("adds the legs that are parts of one path", () => {
    const [pair, ...others] = pairsOf("complex/decharge", "complex/recharge", "complex/vdw", "solvated/decharge", "solvated/recharge", "solvated/vdw");
    expect(others).toEqual([]);
    expect([pair.name, pair.formula, pair.problem]).toEqual(["", "complex (decharge + recharge + vdw) − solvated (decharge + recharge + vdw)", undefined]);
    expect(pair.parts).toEqual(["decharge", "recharge", "vdw"].map((part) => ({ bound: `complex/${part}`, solvent: `solvated/${part}` })));
    // Numbers that give the folders an order are no part of the names.
    expect(rows("complex/1.decharge", "complex/2.vdw_bonded", "solvent/1.decharge", "solvent/2.vdw_bonded")).toEqual([["", "complex (decharge + vdw_bonded) − solvent (decharge + vdw_bonded)"]]);
    expect(rows("complex_coul", "complex_vdw", "ligand_coul", "ligand_vdw")).toEqual([["", "complex (coul + vdw) − ligand (coul + vdw)"]]);
    expect(rows("A/complex_1_coul", "A/complex_2_vdw", "A/ligand_1_coul", "A/ligand_2_vdw", "B/complex_1_coul", "B/complex_2_vdw", "B/ligand_1_coul", "B/ligand_2_vdw")).toEqual(["A", "B"].map((name) => [name, "complex (coul + vdw) − ligand (coul + vdw)"]));
  });

  it("never adds repeats of a run", () => {
    expect(rows("complex/rep1", "complex/rep2", "solvent/rep1", "solvent/rep2")).toEqual([["rep1", "complex − solvent"], ["rep2", "complex − solvent"]]);
    expect(rows("complex1", "complex2", "solvent1", "solvent2").map(([name]) => name)).toEqual(["1", "2"]);
    expect(rows("1_complex", "1_solvent", "2_complex", "2_solvent").map(([name]) => name)).toEqual(["1", "2"]);
    expect(rows("complex/vdw1", "complex/vdw2", "solvent/vdw1", "solvent/vdw2").map(([name]) => name)).toEqual(["vdw1", "vdw2"]);
    expect(rows("complex/1.vdw", "complex/2.vdw", "solvent/1.vdw", "solvent/2.vdw").map(([name]) => name)).toEqual(["1.vdw", "2.vdw"]);
    expect(rows("complex_1_vdw", "complex_2_vdw", "solvent_1_vdw", "solvent_2_vdw").map(([name]) => name)).toEqual(["1_vdw", "2_vdw"]);
    expect(rows("complex_1_coul", "complex_1_vdw", "complex_2_coul", "complex_2_vdw", "solvent_1_coul", "solvent_1_vdw", "solvent_2_coul", "solvent_2_vdw").map(([name]) => name)).toEqual(["1", "2"]);
    const parts = ["complex/coul", "complex/vdw", "solvent/coul", "solvent/vdw"];
    expect(rows(...parts.map((leg) => `rep1/${leg}`), ...parts.map((leg) => `rep2/${leg}`))).toEqual(["rep1", "rep2"].map((name) => [name, "complex (coul + vdw) − solvent (coul + vdw)"]));
  });

  it("does not add legs that may hold one part twice, or the whole path", () => {
    expect(rows("complex/coul", "complex/vdw", "complex/coul_vdw", "solvent/coul", "solvent/vdw", "solvent/coul_vdw").map(([name]) => name)).toEqual(["coul", "vdw", "coul_vdw"]);
    expect(rows("complex", "complex/vdw", "solvent", "solvent/vdw")).toEqual([["", "complex − solvent"], ["vdw", "complex − solvent"]]);
  });

  it("takes along a restraint that only the complex has", () => {
    const [pair] = pairsOf("complex/restraints", "complex/coul", "complex/vdw", "ligand/coul", "ligand/vdw");
    expect([pair.formula, pair.problem]).toEqual(["complex (restraints + coul + vdw) − ligand (coul + vdw)", undefined]);
    expect(pair.parts[0]).toEqual({ bound: "complex/restraints" });
  });

  it("names the leg that has no partner", () => {
    const [, second] = pairsOf("A~B/complex", "A~B/solvent", "A~C/complex");
    expect([second.name, second.problem]).toEqual(["A~C", "No solvent leg was found for A~C/complex."]);
    expect(pairsOf("A~B/complex", "A~B/solvent", "A~C/solvent")[1].problem).toBe("No complex leg was found for A~C/solvent.");
    // One part that is missing on one side: the others alone would give a wrong total.
    const [bace] = pairsOf("complex/decharge", "complex/recharge", "complex/vdw", "solvated/decharge", "solvated/vdw");
    expect([bace.formula, bace.problem]).toEqual(["complex (decharge + recharge + vdw) − solvated (decharge + vdw)", "No solvent leg was found for complex/recharge."]);
    expect(pairsOf("A/complex", "A/solvent", "B/complex/coul", "B/complex/vdw")[1].problem).toBe("No solvent leg was found for B/complex/coul and B/complex/vdw.");
    // A restraint in solvent alone is no usual path.
    expect(pairsOf("complex/coul", "complex/vdw", "ligand/coul", "ligand/vdw", "ligand/restraints")[0].problem).toBe("No complex leg was found for ligand/restraints.");
  });

  it("understands names that hold the word more than once", () => {
    const legs = ["complex/complex_coul", "complex/complex_vdw", "solvent/solvent_coul", "solvent/solvent_vdw"];
    expect(rows(...legs)).toEqual([["", "complex (coul + vdw) − solvent (coul + vdw)"]]);
    expect(pairsOf(...legs.slice(0, 3))[0].problem).toBe("No solvent leg was found for complex/complex_vdw.");
    // Here "lig" is the leg in solvent, and the names of the ligands begin with it.
    const [first, second] = pairsOf("lig_1~lig_2/com", "lig_1~lig_2/lig", "lig_1~lig_3/lig");
    expect([first.name, first.formula, first.problem]).toEqual(["lig_1~lig_2", "com − lig", undefined]);
    expect([second.name, second.problem]).toEqual(["lig_1~lig_3", "No complex leg was found for lig_1~lig_3/lig."]);
  });

  it("never passes over a leg without a partner in silence", () => {
    // "free" is the leg in solvent and also the beginning of every name.
    const [, second] = pairsOf("free_energy_A_bound", "free_energy_A_free", "free_energy_B_bound");
    expect([second.name, second.problem]).toEqual(["free_energy_B", "No solvent leg was found for free_energy_B_bound."]);
    // The place that most of the pairs use counts: here the end of the name.
    expect(pairsOf("A_bound", "A_free", "7_bound", "7_free", "free_energy_B_bound")[2].problem).toBe("No solvent leg was found for free_energy_B_bound.");
    // A part of the path that has no partner stops the sum of its pair, whatever the ligands are called.
    const parts = ["ligand_4_com/coul", "ligand_4_com/vdw", "ligand_4_lig/coul", "ligand_4_lig/vdw", "lig_1~lig_2_com/coul", "lig_1~lig_2_com/vdw", "lig_1~lig_2_lig/coul"];
    expect(pairsOf(...parts).map((p) => p.problem)).toEqual([undefined, "No solvent leg was found for lig_1~lig_2_com/vdw."]);
    // Where the places tell nothing either, the leg is named all the same.
    expect(pairsOf("7_bound", "7_free", "free_energy_B_bound")[1]).toEqual({ name: "free_energy_B_bound", formula: "bound − free", parts: [{ bound: "free_energy_B_bound" }], problem: "No partner was found for free_energy_B_bound." });
  });

  it("gives a number only for the whole of one change, whatever the folders are called", () => {
    const layouts = [
      (change: string, side: string, part: string) => `${change}/${side}/${part}`,
      (change: string, side: string, part: string) => `${side}/${change}/${part}`,
      (change: string, side: string, part: string) => `${change}_${side}/${part}`,
      (change: string, side: string, part: string) => `${change}/${side}_${part}`,
    ];
    const changes = ["A~B", "A~C", "lig_1~lig_2", "7"];
    for (const [bound, solvent] of [["complex", "solvent"], ["com", "lig"], ["protein", "ligand"], ["bound", "free"]]) {
      for (const parts of [["1.coul", "2.vdw"], ["decharge", "vdw_bonded", "recharge"]]) {
        for (const layout of layouts) {
          const whole = changes.map((change) => parts.map((part) => ({ bound: layout(change, bound, part), solvent: layout(change, solvent, part) })));
          const all = whole.flat().flatMap((part) => [part.bound, part.solvent]);
          expect(pairsOf(...all).map((p) => p.parts), all.join(", ")).toEqual(whole);
          // Without any one of the legs, its change has no number and the others are as before.
          for (const gone of all) {
            const left = pairsOf(...all.filter((leg) => leg !== gone));
            expect(left, `${all.join(", ")} without ${gone}`).toHaveLength(changes.length);
            expect(left.filter((p) => !p.problem).map((p) => p.parts), `${all.join(", ")} without ${gone}`).toEqual(whole.filter((of) => !of.some((part) => part.bound === gone || part.solvent === gone)));
          }
        }
      }
    }
  });

  it("says when more than one leg fits", () => {
    const [first, second] = pairsOf("A/complex", "A/solvent", "A/water", "B/complex", "B/solvent");
    expect([first.name, first.problem]).toEqual(["A", "More than one leg fits: A/complex, A/solvent, A/water."]);
    expect(second.problem).toBeUndefined();
  });

  it("passes over numbers in front of the two folders when the names do not fit otherwise", () => {
    expect(pairsOf("1.complex", "2.ligand")).toEqual([{ name: "", formula: "complex − ligand", parts: [{ bound: "1.complex", solvent: "2.ligand" }] }]);
    expect(rows("A~B/01_complex", "A~B/02_solvent", "A~C/01_complex", "A~C/02_solvent").map(([name]) => name)).toEqual(["A~B", "A~C"]);
  });

  it("leaves legs of another kind alone", () => {
    expect(pairsOf("complex", "solvent", "vacuum")).toEqual([{ name: "", formula: "complex − solvent", parts: [{ bound: "complex", solvent: "solvent" }] }]);
  });

  it("finds nothing where the names do not tell", () => {
    for (const labels of [["Coulomb", "VDW"], ["water/TI", "octanol/TI"], ["complex"], ["complex", "vacuum"], ["complex/A", "solvent/B"], ["complex", "solvent", "water"], ["bound/ligand", "free/ligand", "bound/complex"], ["lig/complex", "lig/solvent", "com/complex", "bound/complex"], ["complex/complex", "complex/solvent", "solvent/solvent"], []]) {
      expect(pairsOf(...labels), labels.join(", ")).toEqual([]);
    }
  });
});

/** What was worked out for one leg: MBAR from the first to the last of its states, in kT at 300 K. */
function leg(label: string, deltaF: number, dDeltaF: number, more: Partial<LegAnalysis> = {}, states = [[0], [1]]): LegAnalysis {
  return { id: label, label, temperature: 300, lambdaNames: ["fep"], files: [], mbar: { states, total: { deltaF, dDeltaF }, steps: [], nK: [], overlap: [], overlapScalar: 1, converged: true }, unavailable: {}, warnings: [], ...more };
}
const byId = (...legs: LegAnalysis[]) => new Map(legs.map((a) => [a.id, a]));
/** The first pair among these legs by MBAR. */
function mbarOf(unit: "kT" | "kcal/mol", ...legs: LegAnalysis[]) {
  return pairResult(pairLegs(legs)[0], byId(...legs), "MBAR", unit);
}

describe("pairResult", () => {
  it("subtracts the solvent leg and adds the errors in quadrature", () => {
    expect(mbarOf("kT", leg("complex", 3, 0.3), leg("solvent", 5, 0.4))).toEqual({ deltaF: -2, dDeltaF: 0.5 });
    // The order of the legs changes nothing.
    expect(mbarOf("kT", leg("solvent", 5, 0.4), leg("complex", 3, 0.3))).toEqual({ deltaF: -2, dDeltaF: 0.5 });
  });

  it("adds the parts of each side, also a restraint of the complex alone", () => {
    const legs = [leg("complex/restraints", 1, 0.1), leg("complex/coul", 10, 0.1), leg("complex/vdw", 20, 0.1), leg("ligand/coul", 8, 0.1)];
    const sum = mbarOf("kT", ...legs, leg("ligand/vdw", 16, 0));
    expect(sum).toEqual({ deltaF: 7, dDeltaF: expect.closeTo(0.2, 12) });
    // Without one of the parts there is no number.
    expect(mbarOf("kT", ...legs)).toEqual({ reason: "No solvent leg was found for complex/vdw." });
  });

  it("takes every leg at its own temperature, and gives no kT when these differ", () => {
    const legs = [leg("complex", 10, 0), leg("solvent", 10, 0, { temperature: 310 })];
    const kcal = 0.00831446261815324 / 4.184; // kcal/(mol K)
    expect(mbarOf("kcal/mol", ...legs)).toEqual({ deltaF: expect.closeTo(10 * kcal * (300 - 310), 12), dDeltaF: 0 });
    expect(mbarOf("kT", ...legs)).toEqual({ reason: "The legs are at different temperatures: choose kJ/mol or kcal/mol to subtract them." });
  });

  it("says which leg has no result, and why", () => {
    const off = leg("solvent", 0, 0, { mbar: undefined, unavailable: { MBAR: "The files have no MBAR energies." } });
    expect(mbarOf("kT", leg("complex", 3, 0.3), off)).toEqual({ reason: "No MBAR result for solvent. The files have no MBAR energies.", absent: true });
    const [pair] = pairLegs([leg("complex", 3, 0.3), off]);
    expect(pairResult(pair, byId(off), "MBAR", "kT")).toEqual({ reason: "A leg has no result." });
  });

  it("gives no number when the two legs do not run between the same states", () => {
    const short = leg("solvent", 5, 0.4, {}, [[0], [0.5], [0.9]]);
    expect(mbarOf("kT", leg("complex", 3, 0.3), short)).toEqual({ reason: "complex runs from λ = 0 to 1 and solvent from λ = 0 to 0.9: the two cannot be subtracted." });
    // The states in between may differ, and an .edr has more digits of λ than a dhdl.xvg.
    expect(mbarOf("kT", leg("complex", 3, 0.3, {}, [[0.0092], [0.9908]]), leg("solvent", 5, 0.4, {}, [[0.00922], [0.5], [0.99078]]))).toEqual({ deltaF: -2, dDeltaF: 0.5 });
  });

  it("compares the λ components that both legs have", () => {
    const complex = leg("complex", 30, 0, { lambdaNames: ["coul", "vdw", "bonded"] }, [[0, 0, 0], [0, 0, 1], [1, 1, 1]]);
    expect(mbarOf("kT", complex, leg("ligand", 13, 0, { lambdaNames: ["coul", "vdw"] }, [[0, 0], [1, 1]]))).toEqual({ deltaF: 17, dDeltaF: 0 });
    expect(mbarOf("kT", complex, leg("ligand", 13, 0, { lambdaNames: ["coul", "vdw"] }, [[0, 0], [1, 0.8]]))).toEqual({ reason: "complex runs from λ = (0, 0, 0) to (1, 1, 1) and ligand from λ = (0, 0) to (1, 0.8): the two cannot be subtracted." });
  });

  it("is zero for two copies of one leg, by every estimator", () => {
    const windows = (side: string) =>
      [0, 1, 2, 3, 4].map((i) => ({ name: `ti-${i}.out`, path: `bace/${side}/decharge/ti-${i}.out`, text: readFileSync(new URL(`./__fixtures__/amber-bace-decharge/${i}.out`, import.meta.url), "utf8") }));
    const analyses = groupLegs(parseFiles([...windows("complex"), ...windows("solvated")]).parsed).map((l) => analyzeLeg(l, { thin: true, removeBurnin: false }));
    const [pair] = pairLegs(analyses);
    expect(pair.formula).toBe("complex − solvated");
    for (const [name, one] of [["TI", analyses[0].ti], ["BAR", analyses[0].bar], ["MBAR", analyses[0].mbar]] as const) {
      expect(one!.total.dDeltaF).toBeGreaterThan(0);
      expect(pairResult(pair, byId(...analyses), name, "kT")).toEqual({ deltaF: 0, dDeltaF: expect.closeTo(Math.SQRT2 * one!.total.dDeltaF, 12) });
    }
  });
});

describe("pairWarnings", () => {
  it("lists what is wrong with either leg, and temperatures that differ", () => {
    const legs = [leg("complex", 3, 0.3, { warnings: ["Short window: 1 ps", "Poor overlap: 0.01"] }), leg("solvent", 5, 0.4, { temperature: 298, warnings: ["Poor overlap: 0.02"] })];
    expect(pairWarnings(pairLegs(legs)[0], byId(...legs))).toEqual(["The legs ran at different temperatures: 300 and 298 K.", "complex: Short window: 1 ps", "complex: Poor overlap: 0.01", "solvent: Poor overlap: 0.02"]);
    expect(pairWarnings(pairLegs([leg("complex", 0, 0), leg("solvent", 0, 0)])[0], byId(leg("complex", 0, 0), leg("solvent", 0, 0)))).toEqual([]);
  });
});

describe("pairRow", () => {
  it("holds the estimates there are, under a name in plain letters", () => {
    const legs = [leg("A/complex", 3, 0.3), leg("A/solvent", 5, 0.4), leg("B/complex", 1, 0), leg("B/solvent", 1, 0, { temperature: 310 }), leg("C/complex", 1, 0)];
    const [a, b, c] = pairLegs(legs).map((pair) => pairRow(pair, byId(...legs), "kT"));
    expect(a).toEqual({ name: "A", temperature: 300, estimates: { MBAR: { deltaF: -2, dDeltaF: 0.5 } } });
    expect(b).toEqual({ name: "B", temperature: Number.NaN, estimates: {} });
    expect(c).toEqual({ name: "C", temperature: 300, estimates: {} });
    const two = legs.slice(0, 2);
    expect(pairRow({ ...pairLegs(two)[0], name: "" }, byId(...two), "kT").name).toBe("complex - solvent");
  });
});
