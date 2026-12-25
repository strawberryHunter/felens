import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Session } from "./session";

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/benzene-coulomb/${name}`, import.meta.url), "utf8");
const source = (i: number) => ({ name: "dhdl.xvg", path: `Coulomb/000${i}/dhdl.xvg`, text: fixture(`${i}.xvg`) });
const junk = { name: "energy.xvg", path: "Coulomb/energy.xvg", text: "0 1\n1 2\n" };

describe("Session", () => {
  it("lists the legs and the files it could not use", () => {
    const loaded = new Session().load([source(0), source(1), source(2), junk], false);
    expect(loaded.legs).toEqual([{ id: "leg1", label: "Coulomb", lambdaNames: ["fep"], temperature: 300, files: 3, rows: 753 }]);
    expect(loaded.rejected.map((r) => r.path)).toEqual(["Coulomb/energy.xvg"]);
  });

  it("adds files to the ones already open and replaces a path it has seen", () => {
    const session = new Session();
    session.load([source(0), source(1)], false);
    const more = session.load([source(1), source(2)], true);
    expect(more.legs[0].files).toBe(3);
    expect(session.load([source(4)], false).legs[0].files).toBe(1);
  });

  it("gives the same result as a fresh analysis when rows are reused", () => {
    const session = new Session();
    session.load([0, 1, 2, 3, 4].map(source), false);
    const options = { thin: true, removeBurnin: false };
    const first = session.analyze("leg1", options);
    const again = session.analyze("leg1", options);
    expect(again).toEqual(first);
    const points = session.convergence("leg1", "TI", options, 5);
    expect(points).toHaveLength(5);
    // As in alchemlyb the last backward point uses every row; the last forward point drops n mod 5 rows per file.
    expect(points[4].backward).toBeCloseTo(first.ti!.total.deltaF, 12);
    expect(session.analyze("leg1", { thin: false, removeBurnin: false }).mbar!.nK).toEqual([251, 251, 251, 251, 251]);
  });

  it("fails loudly for a leg that is not open", () => {
    const session = new Session();
    session.load([source(0)], false);
    expect(() => session.analyze("leg7", { thin: false, removeBurnin: false })).toThrow('No leg "leg7" is open (open: leg1).');
  });
});
