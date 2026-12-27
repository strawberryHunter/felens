import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PickedFile } from "./readInput";
import { Session } from "./session";

const at = (path: string) => new URL(`./__fixtures__/${path}`, import.meta.url);
const picked = (path: string, content: BlobPart): PickedFile => ({ name: path.split("/").pop()!, path, blob: new Blob([content]) });
const source = (i: number) => picked(`Coulomb/000${i}/dhdl.xvg`, readFileSync(at(`benzene-coulomb/${i}.xvg`), "utf8"));
const junk = picked("Coulomb/energy.xvg", "0 1\n1 2\n");
const log = picked("Coulomb/md.log", "text");
const ALL = { thin: false, removeBurnin: false };

describe("Session", () => {
  it("lists the legs and the files it could not use", async () => {
    const loaded = await new Session().open([source(0), source(1), source(2), junk], false);
    expect(loaded.legs).toEqual([{ id: "leg1", label: "Coulomb", lambdaNames: ["fep"], temperature: 300, files: 3, rows: 753 }]);
    expect(loaded.rejected.map((r) => r.path)).toEqual(["Coulomb/energy.xvg"]);
  });

  it("adds files to the ones already open and replaces a path it has seen", async () => {
    const session = new Session();
    await session.open([source(0), source(1), log], false);
    const more = await session.open([source(1), source(2), log, junk], true);
    expect(more.legs[0].files).toBe(3);
    expect(more.ignored).toBe(2);
    expect(more.rejected.map((r) => r.path)).toEqual(["Coulomb/energy.xvg"]);
    const fresh = await session.open([source(4)], false);
    expect(fresh.legs[0].files).toBe(1);
    expect([fresh.ignored, fresh.rejected]).toEqual([0, []]);
  });

  it("says why nothing could be opened, and leaves what is open as it was", async () => {
    const session = new Session();
    await session.open([source(0), source(1)], false);
    await expect(session.open([log], true)).rejects.toThrow(/^The file could not be used\. GROMACS dhdl\.xvg and \.edr files and AMBER \.out \/ \.mdout files are read, also gzipped\.$/);
    await expect(session.open([log, picked("dhdl.xvg.bz2", "BZh")], true)).rejects.toThrow(/^None of the 2 files could be used\. bzip2 files cannot be unpacked/);
    expect(session.analyze("leg1", ALL).files).toHaveLength(2);
    await expect(new Session().open([junk], false)).rejects.toThrow(/^The file is not the output of a free-energy run \(GROMACS dhdl\.xvg or \.edr, AMBER output\)\. energy\.xvg: The file does not state its temperature/);
    await expect(new Session().open([junk, log, picked("rmsd.xvg", "0 1\n")], false)).rejects.toThrow(/^None of the 2 files is the output of a free-energy run/);
  });

  it("lets go of the files when they are closed", async () => {
    const session = new Session();
    await session.open([source(0), source(1), log, junk], false);
    session.close();
    expect(() => session.analyze("leg1", ALL)).toThrow('No leg "leg1" is open (open: none).');
    const loaded = await session.open([source(2)], true);
    expect([loaded.legs[0].files, loaded.ignored, loaded.rejected]).toEqual([1, 0, []]);
  });

  it("gives the same result as a fresh analysis when rows are reused", async () => {
    const session = new Session();
    await session.open([0, 1, 2, 3, 4].map(source), false);
    const options = { thin: true, removeBurnin: false };
    const first = session.analyze("leg1", options);
    const again = session.analyze("leg1", options);
    expect(again).toEqual(first);
    const points = session.convergence("leg1", "TI", options, 5);
    expect(points).toHaveLength(5);
    // As in alchemlyb the last backward point uses every row; the last forward point drops n mod 5 rows per file.
    expect(points[4].backward).toBeCloseTo(first.ti!.total.deltaF, 12);
    expect(session.analyze("leg1", ALL).mbar!.nK).toEqual([251, 251, 251, 251, 251]);
    expect(session.analyze("leg1", options)).toEqual(first);
  });

  it("reads a window once when it is there as an .edr and as the dhdl.xvg written from it", async () => {
    const edr = (i: number) => picked(`npt/lambda_${i}/ener.edr`, readFileSync(at(`gmx-edr/npt/lambda_${i}/ener.edr`)));
    const xvg = (i: number) => picked(`npt/lambda_${i}/dhdl.xvg`, readFileSync(at(`gmx-edr/npt/lambda_${i}/dhdl.xvg`)));
    const session = new Session();
    const loaded = await session.open([edr(0), xvg(0), edr(1), edr(2)], false);
    expect(loaded.legs.map((leg) => [leg.files, leg.rows])).toEqual([[3, 93]]);
    expect(loaded.rejected).toEqual([
      {
        name: "ener.edr",
        path: "npt/lambda_0/ener.edr",
        reason: "Left out: the same window is read from dhdl.xvg in this folder, so that no sample counts twice.",
      },
    ]);
    // The table of window 1 comes later: its energy file, already open, steps back.
    const more = await session.open([xvg(1)], true);
    expect(more.legs.map((leg) => [leg.files, leg.rows])).toEqual([[3, 93]]);
    expect(more.rejected.map((r) => r.path)).toEqual(["npt/lambda_0/ener.edr", "npt/lambda_1/ener.edr"]);
  });

  it("fails loudly for a leg that is not open", async () => {
    const session = new Session();
    await session.open([source(0)], false);
    expect(() => session.analyze("leg7", ALL)).toThrow('No leg "leg7" is open (open: leg1).');
  });
});
