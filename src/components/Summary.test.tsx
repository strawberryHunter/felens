import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EstimatorSummary, LegAnalysis } from "../lib/analysis";
import { Summary, type Entry } from "./Summary";

const token = {};
const result: EstimatorSummary = { states: [[0], [1]], total: { deltaF: 2, dDeltaF: 0.1 }, steps: [{ deltaF: 2, dDeltaF: 0.1 }] };
const computed = (label: string, warnings: string[]): Entry<LegAnalysis> => ({
  token,
  value: { id: label, label, temperature: 300, lambdaNames: ["fep"], files: [], bar: result, unavailable: {}, warnings },
});

/** The rows of the table for these legs, each as its markup and its text. */
function rowsOf(results: Record<string, Entry<LegAnalysis>>, labels = Object.keys(results)): { markup: string; text: string }[] {
  const legs = labels.map((label) => ({ id: label, label, lambdaNames: ["fep"], temperature: 300, files: 2, rows: 100 }));
  const nothing = () => undefined;
  const page = renderToStaticMarkup(<Summary legs={legs} results={results} token={token} unit="kT" onUnit={nothing} signs={{}} onSign={nothing} selected={labels[0]} onSelect={nothing} />);
  return page
    .split("<tr")
    .slice(2)
    .map((markup) => ({ markup, text: `<${markup}`.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() }));
}

describe("Summary", () => {
  it("marks the legs that have warnings, with their number and their texts", () => {
    const [complex, solvent, vacuum] = rowsOf({ complex: computed("complex", ["Short window: 1 ps", "Poor overlap: 0.01"]), solvent: computed("solvent", []), vacuum: computed("vacuum", ["Poor overlap: 0.02"]) });
    expect(complex.text).toMatch(/^\+ complex 2 warnings 2 /);
    expect(complex.markup).toContain('title="Short window: 1 ps\nPoor overlap: 0.01"');
    expect(solvent.text).toMatch(/^\+ solvent 2 /);
    expect(vacuum.text).toMatch(/^\+ vacuum 1 warning 2 /);
  });

  it("has no mark for a leg that is still computed or failed", () => {
    const [waiting, failed] = rowsOf({ failed: { token, value: { error: "out of memory" } } }, ["waiting", "failed"]);
    expect([waiting.text, failed.text]).toEqual(["+ waiting", "+ failed out of memory"]);
  });
});
