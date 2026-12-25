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

  it("reads a window once when it is there as an .edr and as the dhdl.xvg written from it", () => {
    const at = (path: string) => new URL(`./__fixtures__/gmx-edr/npt/${path}`, import.meta.url);
    const edr = (i: number) => ({ name: "ener.edr", path: `npt/lambda_${i}/ener.edr`, text: "", bytes: new Uint8Array(readFileSync(at(`lambda_${i}/ener.edr`))) });
    const xvg = (i: number) => ({ name: "dhdl.xvg", path: `npt/lambda_${i}/dhdl.xvg`, text: readFileSync(at(`lambda_${i}/dhdl.xvg`), "utf8") });
    const session = new Session();
    const loaded = session.load([edr(0), xvg(0), edr(1), edr(2)], false);
    expect(loaded.legs.map((leg) => [leg.files, leg.rows])).toEqual([[3, 93]]);
    expect(loaded.rejected).toEqual([
      {
        name: "ener.edr",
        path: "npt/lambda_0/ener.edr",
        reason: "Left out: the same window is read from dhdl.xvg in this folder, so that no sample counts twice.",
      },
    ]);
    // The table of window 1 comes later: its energy file, already open, steps back.
    const more = session.load([xvg(1)], true);
    expect(more.legs.map((leg) => [leg.files, leg.rows])).toEqual([[3, 93]]);
    expect(more.rejected.map((r) => r.path)).toEqual(["npt/lambda_0/ener.edr", "npt/lambda_1/ener.edr"]);
  });

  it("fails loudly for a leg that is not open", () => {
    const session = new Session();
    session.load([source(0)], false);
    expect(() => session.analyze("leg7", { thin: false, removeBurnin: false })).toThrow('No leg "leg7" is open (open: leg1).');
  });
});
