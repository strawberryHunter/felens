import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { EstimatorSummary } from "./analysis";
import { Session } from "./session";

// The sample the page opens, and what alchemlyb computes from the same files
// (scripts/reference/sample_ref.py). All values in kT.
const sample = new URL("../../public/samples/benzene/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", sample), "utf8")) as { root: string; files: string[] };

interface Path {
  steps: number[];
  step_errors: number[];
  total: number;
  total_error?: number;
}
interface Mode {
  rows_dhdl: number[];
  rows_u_nk: number[];
  TI: Path;
  BAR: Path;
  MBAR: Path;
}
const reference = JSON.parse(readFileSync(new URL("./__fixtures__/sample-benzene.json", import.meta.url), "utf8")) as { legs: Record<string, Record<"all" | "thin" | "thin_burnin", Mode>> };

const MODES = {
  all: { thin: false, removeBurnin: false },
  thin: { thin: true, removeBurnin: false },
  thin_burnin: { thin: true, removeBurnin: true },
} as const;

function expectPath(ours: EstimatorSummary, theirs: Path, tolerance: number): void {
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tolerance);
  expect(ours.steps).toHaveLength(theirs.steps.length);
  for (const [i, step] of ours.steps.entries()) {
    near(step.deltaF, theirs.steps[i]);
    near(step.dDeltaF, theirs.step_errors[i]);
  }
  near(ours.total.deltaF, theirs.total);
  if (theirs.total_error !== undefined) near(ours.total.dDeltaF, theirs.total_error);
}

describe("the benzene sample", () => {
  const session = new Session();
  const sources = manifest.files.map((file) => ({ name: "dhdl.xvg.gz", path: `${manifest.root}/${file}`, text: gunzipSync(readFileSync(new URL(file, sample))).toString("utf8") }));
  const loaded = session.load(sources, false);

  it("opens as the two legs of its folders", () => {
    expect(loaded.rejected).toEqual([]);
    expect(loaded.legs.map((leg) => [leg.label, leg.files, leg.rows, leg.temperature])).toEqual([
      ["Coulomb", 5, 5005, 300],
      ["VDW", 16, 16016, 300],
    ]);
  });

  for (const [mode, options] of Object.entries(MODES) as [keyof typeof MODES, (typeof MODES)[keyof typeof MODES]][]) {
    it(`gives what alchemlyb gives: ${mode}`, () => {
      for (const leg of loaded.legs) {
        const theirs = reference.legs[leg.label][mode];
        const ours = session.analyze(leg.id, options);
        expect(ours.files.map((f) => f.dhdl?.kept ?? f.rows)).toEqual(theirs.rows_dhdl);
        expect(ours.files.map((f) => f.uNk?.kept ?? f.rows)).toEqual(theirs.rows_u_nk);
        expectPath(ours.ti!, theirs.TI, 1e-10);
        expectPath(ours.bar!, { ...theirs.BAR, total_error: undefined }, 1e-8);
        expectPath(ours.mbar!, theirs.MBAR, 1e-8);
        expect(ours.warnings).toEqual([]);
      }
    });
  }
});
