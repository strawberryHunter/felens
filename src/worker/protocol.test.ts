import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { LegAnalysis } from "../lib/analysis";
import type { ConvergencePoint } from "../lib/convergence";
import { Session, type Loaded } from "../lib/session";
import { answer } from "./protocol";

const fixture = (i: number) => readFileSync(new URL(`../lib/__fixtures__/benzene-coulomb/${i}.xvg`, import.meta.url), "utf8");
const files = [0, 1, 2, 3, 4].map((i) => ({ name: "dhdl.xvg", path: `Coulomb/000${i}/dhdl.xvg`, text: fixture(i) }));
const options = { thin: false, removeBurnin: false };

describe("answer", () => {
  it("loads, analyses and follows the convergence, each under the id of its request", () => {
    const session = new Session();
    const loaded = answer(session, { id: 1, request: { kind: "load", files, append: false } });
    expect(loaded.ok && (loaded.result as Loaded).legs.map((l) => l.label)).toEqual(["Coulomb"]);
    const analysed = answer(session, { id: 2, request: { kind: "analyze", legId: "leg1", options } });
    expect(analysed.id).toBe(2);
    expect(analysed.ok && (analysed.result as LegAnalysis).mbar!.steps).toHaveLength(4);
    const followed = answer(session, { id: 3, request: { kind: "convergence", legId: "leg1", estimator: "BAR", options } });
    expect(followed.ok && (followed.result as ConvergencePoint[])).toHaveLength(10);
  });

  it("answers a failed request with the message", () => {
    const reply = answer(new Session(), { id: 9, request: { kind: "analyze", legId: "leg1", options } });
    expect(reply).toEqual({ id: 9, ok: false, error: 'No leg "leg1" is open (open: none).' });
  });
});
