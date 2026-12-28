import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EstimatorSummary, LegAnalysis } from "../lib/analysis";
import { Summary, type Entry, type SumView } from "./Summary";

const token = {};
const computed = (label: string, warnings: string[], deltaF = 2, last = 1): Entry<LegAnalysis> => {
  const total = { deltaF, dDeltaF: 0.1 };
  const bar: EstimatorSummary = { states: [[0], [last]], total, steps: [total] };
  return { token, value: { id: label, label, temperature: 300, lambdaNames: ["fep"], files: [], bar, unavailable: { TI: "no dH/dλ", MBAR: "no ΔH" }, warnings } };
};

/** The card for these legs as markup. */
function cardOf(results: Record<string, Entry<LegAnalysis>>, labels: string[], view: SumView, selected = labels[0]): string {
  const legs = labels.map((label) => ({ id: label, label, lambdaNames: ["fep"], temperature: 300, files: 2, rows: 100 }));
  const nothing = () => undefined;
  return renderToStaticMarkup(<Summary legs={legs} results={results} token={token} unit="kT" onUnit={nothing} view={view} onView={nothing} signs={{}} onSign={nothing} selected={selected} onSelect={nothing} />);
}

/** The rows of its table below the first line, each as its markup and its text. */
function rowsOf(results: Record<string, Entry<LegAnalysis>>, labels = Object.keys(results), view: SumView = "all", selected = labels[0]): { markup: string; text: string }[] {
  return cardOf(results, labels, view, selected)
    .split("</table>")[0]
    .split("<tr")
    .slice(2)
    .map((markup) => ({ markup, text: `<${markup}`.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() }));
}

describe("Summary", () => {
  it("marks the legs that have warnings, with their number and their texts", () => {
    const [complex, solvent, vacuum] = rowsOf({ complex: computed("complex", ["Short window: 1 ps", "Poor overlap: 0.01"]), solvent: computed("solvent", []), vacuum: computed("vacuum", ["Poor overlap: 0.02"]) });
    expect(complex.text).toMatch(/^\+ complex 2 warnings 2 /);
    expect(complex.markup).toContain('title="Short window: 1 ps\nPoor overlap: 0.01"');
    expect(solvent.text).toMatch(/^− solvent 2 /);
    expect(vacuum.text).toMatch(/^\+ vacuum 1 warning 2 /);
  });

  it("has no mark for a leg that is still computed or failed", () => {
    const [waiting, failed] = rowsOf({ failed: { token, value: { error: "out of memory" } } }, ["waiting", "failed"]);
    expect([waiting.text, failed.text]).toEqual(["+ waiting", "+ failed out of memory"]);
  });
});

describe("Summary of a binding calculation", () => {
  const texts = (...args: Parameters<typeof rowsOf>) => rowsOf(...args).map((row) => row.text);
  const edge = { "A~B/complex": computed("A~B/complex", [], 5), "A~B/solvent": computed("A~B/solvent", [], 3), "A~C/complex": computed("A~C/complex", [], 4), "A~C/solvent": computed("A~C/solvent", [], 7) };

  it("gives complex minus solvent for every pair, and below them the legs of the selected one", () => {
    const pairs = ["A~B complex − solvent – 2.00 ± 0.14 –", "A~C complex − solvent – −3.00 ± 0.14 –"];
    expect(texts(edge, undefined, "pairs")).toEqual([...pairs, expect.stringMatching(/^Legs of A~B States TI /), "A~B/complex 2 – 5.00 ± 0.10 –", "A~B/solvent 2 – 3.00 ± 0.10 –"]);
    const rows = rowsOf(edge, undefined, "pairs", "A~C/solvent");
    expect(rows.map((row) => row.text)).toEqual([...pairs, expect.stringMatching(/^Legs of A~C States TI /), "A~C/complex 2 – 4.00 ± 0.10 –", "A~C/solvent 2 – 7.00 ± 0.10 –"]);
    expect(rows.map((row) => row.markup.includes('aria-selected="true"'))).toEqual([false, true, false, false, true]);
    // The pairs have no states to show, so their heading takes this column too.
    const [head] = cardOf(edge, Object.keys(edge), "pairs").split("<tr").slice(1);
    expect(head).toMatch(/^[^>]*><th colSpan="2"[^>]*>Complex − solvent<\/th><th[^>]*>TI /);
  });

  it("lists every leg below a single pair, and those that belong to none on their own", () => {
    const [only, ...below] = rowsOf({ complex: computed("complex", [], 5), solvated: computed("solvated", [], 3), vacuum: computed("vacuum", [], 1) }, undefined, "pairs");
    // A single pair has no name of its own; why an estimator has no result is in the tooltip.
    expect(only.text).toBe("complex − solvated – 2.00 ± 0.14 –");
    expect(only.markup).toContain('title="No MBAR result for complex. no ΔH"');
    expect(below.map((row) => row.text)).toEqual([expect.stringMatching(/^Leg States TI /), "complex 2 – 5.00 ± 0.10 –", "solvated 2 – 3.00 ± 0.10 –", "vacuum 2 – 1.00 ± 0.10 –"]);
    const three = { ...edge, "A~B/vacuum": computed("A~B/vacuum", [], 1), "A~C/vacuum": computed("A~C/vacuum", [], 1) };
    expect(texts(three, undefined, "pairs", "A~C/vacuum").slice(2)).toEqual([expect.stringMatching(/^Legs without a pair States TI /), "A~B/vacuum 2 – 1.00 ± 0.10 –", "A~C/vacuum 2 – 1.00 ± 0.10 –"]);
  });

  it("says in the row why there is no number", () => {
    const { "A~C/solvent": _, ...without } = edge;
    expect(texts(without, undefined, "pairs")[1]).toBe("A~C complex − solvent No solvent leg was found for A~C/complex.");
    const short = { complex: computed("complex", [], 5), solvent: computed("solvent", [], 3, 0.9) };
    // Of the estimators that have a result only one is left here, so its reason is the one to show.
    expect(texts(short, undefined, "pairs")[0]).toBe("complex − solvent complex runs from λ = 0 to 1 and solvent from λ = 0 to 0.9: the two cannot be subtracted.");
  });

  it("waits for both legs, and marks the warnings of both", () => {
    const complex = computed("complex", ["Short window: 1 ps"], 5);
    const [waiting] = rowsOf({ complex: computed("complex", [], 5) }, ["complex", "solvent"], "pairs");
    expect(waiting.text).toBe("complex − solvent");
    expect(waiting.markup).toContain("animate-pulse");
    const [marked] = rowsOf({ complex, solvent: computed("solvent", ["Poor overlap: 0.01"], 3) }, undefined, "pairs");
    expect(marked.text).toBe("complex − solvent 2 warnings – 2.00 ± 0.14 –");
    expect(marked.markup).toContain('title="complex: Short window: 1 ps\nsolvent: Poor overlap: 0.01"');
    const [failed] = rowsOf({ complex, solvent: { token, value: { error: "out of memory" } } }, undefined, "pairs");
    expect(failed.text).toBe("complex − solvent 1 warning A leg has no result.");
  });

  it("adds all legs with signs of their own when that is chosen, solvent subtracted at first", () => {
    const rows = texts(edge, undefined, "all");
    expect(rows.slice(0, 2)).toEqual(["+ A~B/complex 2 – 5.00 ± 0.10 –", "− A~B/solvent 2 – 3.00 ± 0.10 –"]);
    expect(rows[4]).toBe("Sum A~B/complex − A~B/solvent + A~C/complex − A~C/solvent – −1.00 ± 0.20 –");
  });

  it("offers the choice only where there are pairs", () => {
    const labels = (page: string) => [...page.matchAll(/role="radio"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(labels(cardOf(edge, Object.keys(edge), "pairs")).slice(0, 2)).toEqual(["Complex − solvent", "All legs"]);
    const benzene = { Coulomb: computed("Coulomb", []), VDW: computed("VDW", []) };
    expect(labels(cardOf(benzene, Object.keys(benzene), "pairs"))).toEqual(["kcal/mol", "kJ/mol", "kT"]);
    expect(texts(benzene, undefined, "pairs")).toEqual(texts(benzene, undefined, "all"));
    expect(texts(benzene, undefined, "pairs")[2]).toBe("Sum Coulomb + VDW – 4.00 ± 0.14 –");
  });
});

describe("Summary of repeats", () => {
  const texts = (...args: Parameters<typeof rowsOf>) => rowsOf(...args).map((row) => row.text);
  const legsWith = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).map(([label, deltaF]) => [label, computed(label, [], deltaF)]));
  const transfer = legsWith({ "water/rep1": 1, "water/rep2": 3, "octanol/rep1": 5, "octanol/rep2": 5 });

  it("gives the mean above the repeats, and adds the means", () => {
    expect(texts(transfer)).toEqual([
      "+ water mean of 2 repeats 1 warning – 2.00 ± 1.00 –",
      "water/rep1 2 – 1.00 ± 0.10 –",
      "water/rep2 2 – 3.00 ± 0.10 –",
      "+ octanol mean of 2 repeats – 5.00 ± 0.00 –",
      "octanol/rep1 2 – 5.00 ± 0.10 –",
      "octanol/rep2 2 – 5.00 ± 0.10 –",
      "Sum water + octanol – 7.00 ± 1.00 –",
    ]);
  });

  it("needs no sum for the repeats of one leg", () => {
    expect(texts(legsWith({ rep1: 1, rep2: 3, rep3: 2 }))).toEqual(["All repeats mean of 3 repeats 1 warning – 2.00 ± 0.58 –", "rep1 2 – 1.00 ± 0.10 –", "rep2 2 – 3.00 ± 0.10 –", "rep3 2 – 2.00 ± 0.10 –"]);
  });

  it("gives one mean per pair of ligands, and below it the repeats and legs of the selected one", () => {
    const edges = legsWith({ "A/complex/rep1": 5, "A/solvent/rep1": 4, "A/complex/rep2": 6, "A/solvent/rep2": 3, "B/complex/rep1": 1, "B/solvent/rep1": 1, "B/complex/rep2": 1 });
    const missing = "No mean, because B/rep2 has no result. No solvent leg was found for B/complex/rep2.";
    expect(texts(edges, undefined, "pairs", "A/solvent/rep2")).toEqual([
      "A complex − solvent · mean of 2 repeats 1 warning – 2.00 ± 1.00 –",
      `B complex − solvent · mean of 2 repeats ${missing}`,
      expect.stringMatching(/^Repeats of A TI /),
      "A/rep1 complex − solvent – 1.00 ± 0.14 –",
      "A/rep2 complex − solvent – 3.00 ± 0.14 –",
      expect.stringMatching(/^Legs of A\/rep2 States TI /),
      "A/complex/rep2 2 – 6.00 ± 0.10 –",
      "A/solvent/rep2 2 – 3.00 ± 0.10 –",
    ]);
    const marked = rowsOf(edges, undefined, "pairs", "A/solvent/rep2").map((row) => row.markup.includes('aria-selected="true"'));
    expect(marked).toEqual([true, false, false, false, true, false, false, true]);
  });

  it("waits for every repeat", () => {
    const { "water/rep2": _, ...some } = transfer;
    const [mean] = rowsOf(some, Object.keys(transfer));
    expect(mean.markup).toContain("animate-pulse");
    expect(mean.text).toBe("+ water mean of 2 repeats");
  });

  it("explains the error of a mean only where there is one", () => {
    expect(cardOf(transfer, Object.keys(transfer), "all")).toContain("SD/√n");
    const benzene = legsWith({ Coulomb: 1, VDW: 2 });
    expect(cardOf(benzene, Object.keys(benzene), "all")).not.toContain("SD/√n");
  });
});

describe("Summary of cycles", () => {
  const texts = (...args: Parameters<typeof rowsOf>) => rowsOf(...args).map((row) => row.text);
  const pairsWith = (values: Record<string, number>) => Object.fromEntries(Object.entries(values).flatMap(([pair, deltaF]) => [[`${pair}/complex`, computed(`${pair}/complex`, [], deltaF)], [`${pair}/solvent`, computed(`${pair}/solvent`, [], 0)]]));
  // 1 + 2 - 2.4 = 0.6, with 0.14 for every pair
  const triangle = pairsWith({ "A~B": 1, "B~C": 2, "A~C": 2.4 });

  it("gives the sum around every cycle, and the pairs after closure with what they were", () => {
    expect(texts(triangle, undefined, "cycles", "B~C/solvent")).toEqual([
      "A → B → C → A – 0.60 ± 0.24 –",
      expect.stringMatching(/^After closure TI /),
      "A~B – 0.80 ± 0.12 was 1.00 ± 0.14 –",
      "B~C – 1.80 ± 0.12 was 2.00 ± 0.14 –",
      "A~C – 2.60 ± 0.12 was 2.40 ± 0.14 –",
    ]);
    expect(rowsOf(triangle, undefined, "cycles", "B~C/solvent").map((row) => row.markup.includes('aria-selected="true"'))).toEqual([false, false, false, true, false]);
  });

  it("offers the view only where there is a cycle", () => {
    const labels = (page: string) => [...page.matchAll(/role="radio"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(labels(cardOf(triangle, Object.keys(triangle), "pairs")).slice(0, 3)).toEqual(["Complex − solvent", "Cycles", "All legs"]);
    const star = pairsWith({ "A~B": 1, "A~C": 2 });
    expect(labels(cardOf(star, Object.keys(star), "cycles")).slice(0, 2)).toEqual(["Complex − solvent", "All legs"]);
    expect(texts(star, undefined, "cycles")).toEqual(texts(star, undefined, "pairs"));
  });

  it("puts the cycle that is furthest off first, with a warning, once all legs are in", () => {
    const two = pairsWith({ "A~B": 1, "B~C": 1, "A~C": 2, "C~D": 1, "A~D": 6 });
    expect(texts(two, undefined, "cycles").slice(0, 2)).toEqual(["A → C → D → A 1 warning – −3.00 ± 0.24 –", "A → B → C → A – 0.00 ± 0.24 –"]);
    const { "A~D/solvent": _, ...some } = two;
    const [first, second] = rowsOf(some, Object.keys(two), "cycles");
    expect([first.text, second.text]).toEqual(["A → B → C → A – 0.00 ± 0.24 –", "A → C → D → A"]);
    expect(second.markup).toContain("animate-pulse");
  });

  it("lists eight cycles at first and says how many there are", () => {
    const names = ["A", "B", "C", "D", "E"];
    const all = pairsWith(Object.fromEntries(names.flatMap((a, i) => names.slice(i + 1).map((b) => [`${a}~${b}`, 1]))));
    const rows = texts(all, undefined, "cycles");
    expect(rows.slice(8, 10)).toEqual(["Show all 10 cycles", expect.stringMatching(/^After closure TI /)]);
    expect(rows).toHaveLength(20);
  });

  it("closes over the means where there are repeats", () => {
    const repeated = { ...pairsWith({ "A~B/rep1": 1, "A~B/rep2": 2, "B~C": 2, "A~C": 2.5 }) };
    const rows = texts(repeated, undefined, "cycles");
    expect(rows[0]).toBe("A → B → C → A – 1.00 ± 0.54 –");
    expect(rows[2]).toMatch(/^A~B mean of 2 repeats – .* was 1\.50 ± 0\.50 –$/);
  });
});
