import { describe, expect, it } from "vitest";
import type { LegAnalysis } from "./analysis";
import { closeNetwork, cycleName, cycleRow, findNetworks, ligandsOf, openCycles, type Change } from "./cycles";

describe("ligandsOf", () => {
  it("takes the two ligands out of the name of a pair", () => {
    for (const name of ["A~B", "A->B", "A → B", "A..B", "A_to_B", "A vs B", "A--B"]) expect(ligandsOf([name]), name).toEqual([{ place: "", from: "A", to: "B" }]);
    expect(ligandsOf(["lig-1~lig-2", "TYK2/ejm_31~ejm_42/x"])).toEqual([{ place: "", from: "lig-1", to: "lig-2" }, { place: "TYK2/\0/x", from: "ejm_31", to: "ejm_42" }]);
  });

  it("splits at the middle one of plain joints, and only when a cycle comes out of it", () => {
    expect(ligandsOf(["lig_1_lig_2", "lig_2_lig_3", "edge_lig_1_lig_3"])).toEqual([{ place: "", from: "lig_1", to: "lig_2" }, { place: "", from: "lig_2", to: "lig_3" }, { place: "", from: "lig_1", to: "lig_3" }]);
    expect(ligandsOf(["1-2", "2-3", "1-3"]).map((one) => one && [one.from, one.to])).toEqual([["1", "2"], ["2", "3"], ["1", "3"]]);
    expect(ligandsOf(["lig_1", "lig_2", "lig_3"])).toEqual([null, null, null]);
  });

  it("gives nothing for names that do not hold two different ligands", () => {
    expect(ligandsOf(["A~B", "A", "A~B~C", "A~A", "~B", "A~B/C~D", ""])).toEqual([{ place: "", from: "A", to: "B" }, null, null, null, null, null, null]);
  });
});

/** The cycles in the names, each as its text. */
const cyclesOf = (...names: string[]) => findNetworks(names).map((network) => network.cycles.map((cycle) => cycleName(network, cycle)));

describe("findNetworks", () => {
  it("finds the cycles and leaves out what is in none", () => {
    expect(cyclesOf("A~B", "B~C", "A~C", "C~D", "X~Y")).toEqual([["A → B → C → A"]]);
    const [network] = findNetworks(["A~B", "B~C", "x", "a~c", "C~D", "X~Y"]);
    expect(network.edges.map((edge) => edge.item)).toEqual([0, 1, 3, 4]); // C~D hangs on the cycle, X~Y does not
    expect(network.cycles[0].steps).toEqual([{ edge: 0, sign: 1 }, { edge: 1, sign: 1 }, { edge: 2, sign: -1 }]);
    expect(cyclesOf("A~B", "A~C", "A~D")).toEqual([]);
    expect(cyclesOf()).toEqual([]);
  });

  it("takes a change that was run both ways, or twice, as a cycle of two", () => {
    expect(cyclesOf("A~B", "B~A")).toEqual([["A → B → A"]]);
    expect(findNetworks(["A~B", "a~b"])[0].cycles[0].steps).toEqual([{ edge: 0, sign: 1 }, { edge: 1, sign: -1 }]);
  });

  it("lists the shortest cycles through each pair, once each", () => {
    // A square with one diagonal: the two triangles, not the square around them.
    expect(cyclesOf("A~B", "B~C", "C~D", "D~A", "A~C")).toEqual([["A → B → C → A", "C → D → A → C"]]);
    // All six pairs of four ligands: four triangles.
    expect(cyclesOf("A~B", "A~C", "A~D", "B~C", "B~D", "C~D")[0]).toHaveLength(4);
    expect(cyclesOf("A~B", "B~C", "C~D", "D~E", "E~F", "F~A")).toEqual([["A → B → C → D → E → F → A"]]);
  });

  it("keeps two targets with the same ligands apart", () => {
    expect(cyclesOf("T1/A~B", "T1/B~C", "T2/A~C")).toEqual([]);
    expect(findNetworks(["T1/A~B", "T1/B~C", "T1/A~C", "T2/A~B", "T2/B~C", "T2/A~C"]).map((network) => network.place)).toEqual(["T1", "T2"]);
  });
});

const leg = (id: string, more: Partial<LegAnalysis> = {}, last = 1): LegAnalysis => ({
  id, label: id, temperature: 300, lambdaNames: ["fep"], files: [], unavailable: {}, warnings: [],
  bar: { states: [[0], [last]], total: { deltaF: 0, dDeltaF: 0 }, steps: [] }, ...more,
});
const names = ["A~B", "B~C", "A~C"];
const [triangle] = findNetworks(names);
const changes = (values: [number, number][]): Change[] => values.map(([deltaF, dDeltaF], i) => ({ name: names[i], legs: [names[i]], result: { deltaF, dDeltaF } }));
const legs = (...list: LegAnalysis[]) => new Map([...names.map((name) => leg(name)), ...list].map((a) => [a.id, a]));

describe("closeNetwork", () => {
  it("sums around the cycle and spreads what is left by the variances", () => {
    // 1 + 2 - 2.4 = 0.6; variances 1 : 1 : 4, so the pairs take 0.1, 0.1 and 0.4 of it.
    const { cycles, adjusted } = closeNetwork(triangle, changes([[1, 0.1], [2, 0.1], [2.4, 0.2]]), legs(), "BAR");
    const near = (x: number) => expect.closeTo(x, 12);
    expect(cycles).toEqual([{ deltaF: near(0.6), dDeltaF: near(Math.sqrt(0.06)) }]);
    // Two ways from A to B: 0.01 directly and 0.05 around, so 1 / (1 / 0.01 + 1 / 0.05).
    expect(adjusted).toEqual([
      { deltaF: near(0.9), dDeltaF: near(Math.sqrt(0.05 / 6)) },
      { deltaF: near(1.9), dDeltaF: near(Math.sqrt(0.05 / 6)) },
      { deltaF: near(2.8), dDeltaF: near(Math.sqrt(0.08 / 6)) },
    ]);
  });

  it("leaves the value of a pair that is in no cycle", () => {
    const [network] = findNetworks([...names, "C~D"]);
    const { adjusted } = closeNetwork(network, [...changes([[1, 0.1], [2, 0.1], [2.4, 0.2]]), { name: "C~D", legs: [], result: { deltaF: -5, dDeltaF: 0.3 } }], legs(), "BAR");
    expect(adjusted[3]).toEqual({ deltaF: expect.closeTo(-5, 12), dDeltaF: expect.closeTo(0.3, 12) });
  });

  it("says why there is no number", () => {
    const some = changes([[1, 0.1], [2, 0.1], [2.4, 0.2]]);
    const lacking = [some[0], some[1], { ...some[2], result: { reason: "No TI.", absent: true } }];
    const open = closeNetwork(triangle, lacking, legs(), "TI");
    expect(open.cycles).toEqual([{ reason: "A~C has no result. No TI.", absent: true }]);
    // The others are no longer in a cycle and keep their values.
    expect(open.adjusted).toEqual([{ deltaF: expect.closeTo(1, 12), dDeltaF: expect.closeTo(0.1, 12) }, { deltaF: expect.closeTo(2, 12), dDeltaF: expect.closeTo(0.1, 12) }, { reason: "No TI.", absent: true }]);
    for (const error of [0, Number.NaN]) {
      const reason = { reason: "Not adjusted: B~C has no error to weight it by." };
      expect(closeNetwork(triangle, changes([[1, 0.1], [2, error], [2.4, 0.2]]), legs(), "BAR").adjusted).toEqual([reason, reason, reason]);
    }
  });

  it("does not add pairs that ran under different conditions", () => {
    const some = changes([[1, 0.1], [2, 0.1], [2.4, 0.2]]);
    const warm = { reason: "The pairs cannot be added: A~B ran at 300 K and B~C at 310 K." };
    expect(closeNetwork(triangle, some, legs(leg("B~C", { temperature: 310 })), "BAR")).toEqual({ cycles: [warm], adjusted: [warm, warm, warm] });
    const short = { reason: "The pairs cannot be added: A~B runs from λ = 0 to 1 and A~C from λ = 0 to 0.9." };
    expect(closeNetwork(triangle, some, legs(leg("A~C", {}, 0.9)), "BAR").cycles).toEqual([short]);
    // Legs with other λ components are other parts of a path, and are not compared.
    expect(closeNetwork(triangle, some, legs(leg("A~C", { lambdaNames: ["vdw"] }, 0.9)), "BAR").cycles[0]).toHaveProperty("deltaF");
  });
});

describe("openCycles", () => {
  it("warns about a sum that is more than three times its error", () => {
    expect(openCycles({ TI: { deltaF: 0.3, dDeltaF: 0.1 }, BAR: { reason: "none" } })).toEqual([]);
    expect(openCycles({ TI: { deltaF: 1, dDeltaF: 0 }, BAR: { deltaF: 1, dDeltaF: Number.NaN } })).toEqual([]);
    expect(openCycles({ TI: { deltaF: 0.3, dDeltaF: 0.1 }, MBAR: { deltaF: -0.5, dDeltaF: 0.1 } })).toEqual(["The cycle does not close within its error (MBAR: 5.0 times the error). At least one of its pairs is off by more than its error tells."]);
  });
});

describe("cycleRow", () => {
  it("is a line of the CSV with plain arrows", () => {
    expect(cycleRow("A → B → A", "cycle sum", 300, { TI: { reason: "none" }, MBAR: { deltaF: 1, dDeltaF: 0.1 } })).toEqual({ name: "A -> B -> A", kind: "cycle sum", temperature: 300, estimates: { MBAR: { deltaF: 1, dDeltaF: 0.1 } } });
  });
});
