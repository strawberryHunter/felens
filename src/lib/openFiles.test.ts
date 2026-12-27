import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { parseFiles, type SourceFile } from "./analysis";
import { NO_FREE_ENERGY_DATA } from "./gmxEdr";
import { openFiles } from "./openFiles";
import type { PickedFile } from "./readInput";

const at = (path: string) => new URL(`./__fixtures__/${path}`, import.meta.url);
const text = (path: string) => readFileSync(at(path), "utf8");
const edr = (path: string) => new Uint8Array(readFileSync(at(`gmx-edr/${path}/ener.edr`)));
const nameOf = (path: string) => path.split("/").pop()!;
const picked = (path: string, content: BlobPart): PickedFile => ({ name: nameOf(path), path, blob: new Blob([content]) });

const window0 = text("benzene-coulomb/0.xvg");
const window1 = text("benzene-coulomb/1.xvg");

describe("openFiles", () => {
  it("reads every kind of file, packed or not, in the order of the paths", async () => {
    const data = edr("npt/lambda_3");
    const amber = text("amber-tyk2/0.out");
    const opened = await openFiles([
      picked("w10/dhdl.xvg", window0),
      picked("w2/dhdl.xvg.gz", gzipSync(window1)),
      picked("w3/ener.edr", data),
      picked("w4/ener.edr.gz", gzipSync(data)),
      picked("a/0.out", amber),
      picked("a/0.out.gz", gzipSync(amber)),
    ]);
    const source = (path: string, content: string | Uint8Array): SourceFile => ({ name: nameOf(path), path, ...(typeof content === "string" ? { text: content } : { text: "", bytes: content }) });
    const expected = parseFiles([source("a/0.out", amber), source("a/0.out.gz", amber), source("w2/dhdl.xvg.gz", window1), source("w3/ener.edr", data), source("w4/ener.edr.gz", data), source("w10/dhdl.xvg", window0)]);
    expect(expected.parsed).toHaveLength(6);
    expect(opened).toEqual({ parsed: expected.parsed, rejected: [], ignored: 0, read: 6 });
  });

  it("reads a file that is larger than the parts it is taken in", async () => {
    const lines = window0.trimEnd().split("\n");
    const header = lines.filter((line) => /^[@#]/.test(line)).join("\n");
    const rows = lines.filter((line) => !/^[@#]/.test(line)).join("\n");
    const long = `${header}\n${`${rows}\n`.repeat(450)}`;
    expect(long.length).toBeGreaterThan(9e6);
    const seen: [number, number][] = [];
    const opened = await openFiles([picked("w0/dhdl.xvg", long), picked("w1/dhdl.xvg", window1)], (done, total) => seen.push([done, total]));
    // Every column is that of the short file, 450 times.
    const [ours, one] = [opened.parsed[0].data, parseFiles([{ name: "dhdl.xvg", path: "", text: window0 }]).parsed[0].data];
    const n = one.time.length;
    expect([ours.time.length, ours.uNk.length, ours.notes]).toEqual([450 * n, one.uNk.length, []]);
    for (const [column, short] of [[ours.time, one.time], [ours.dhdl[0], one.dhdl[0]], ...ours.uNk.map((c, k) => [c, one.uNk[k]])]) expect(column.every((x, i) => x === short[i % n])).toBe(true);
    // The progress goes from nothing to everything, with steps inside the long file.
    const total = long.length + window1.length;
    expect(seen[0]).toEqual([0, total]);
    expect(seen[seen.length - 1]).toEqual([total, total]);
    expect(seen.map(([done]) => done)).toEqual(seen.map(([done]) => done).sort((a, b) => a - b));
    expect(seen.some(([done]) => done > 0 && done < long.length)).toBe(true);
  });

  it("counts files of other kinds and names what it cannot use", async () => {
    const opened = await openFiles([
      picked("w0/dhdl.xvg", window0),
      picked("w0/md.log", "text"),
      picked("w0/rmsd.xvg", "0 1\n"),
      picked("w2/dhdl.xvg.bz2", "BZh"),
      picked("w3/bad.xvg.gz", new Uint8Array([0x1f, 0x8b, 1, 2, 3])),
    ]);
    expect(opened.parsed.map((file) => file.path)).toEqual(["w0/dhdl.xvg"]);
    expect(opened.ignored).toBe(1);
    expect(opened.read).toBe(2);
    expect(opened.rejected.map((r) => [r.path, r.reason.slice(0, 27)])).toEqual([
      ["w0/rmsd.xvg", "The file does not state its"],
      ["w2/dhdl.xvg.bz2", "bzip2 files cannot be unpac"],
      ["w3/bad.xvg.gz", "The file could not be read:"],
    ]);
  });

  it("says of an empty file that it is empty, also when it is packed", async () => {
    const opened = await openFiles([picked("w0/dhdl.xvg", ""), picked("w1/dhdl.xvg.gz", gzipSync("")), picked("w2/ener.edr", ""), picked("w3/dhdl.xvg", window0)]);
    expect(opened.parsed.map((file) => file.path)).toEqual(["w3/dhdl.xvg"]);
    expect(opened.rejected.map((r) => [r.path, r.reason, r.quiet])).toEqual(["w0/dhdl.xvg", "w1/dhdl.xvg.gz", "w2/ener.edr"].map((path) => [path, "The file is empty.", undefined]));
    expect(opened.read).toBe(4);
  });

  it("passes over an energy file without free-energy data after a look at its start", async () => {
    const file = picked("w1/ener.edr", edr("separate/lambda_1"));
    file.blob.arrayBuffer = () => Promise.reject(new Error("the whole file was asked for"));
    expect(await openFiles([file])).toEqual({ parsed: [], rejected: [{ name: "ener.edr", path: "w1/ener.edr", reason: NO_FREE_ENERGY_DATA, quiet: true }], ignored: 0, read: 0 });
  });

  it("goes on after a file that cannot be read, and stops when the memory is full", async () => {
    const broken = (message: string): PickedFile => {
      const file = picked("w0/dhdl.xvg", window0);
      file.blob.slice = () => ({ arrayBuffer: () => Promise.reject(new RangeError(message)) }) as unknown as Blob;
      return file;
    };
    const opened = await openFiles([broken("the disk is gone"), picked("w1/dhdl.xvg", window1)]);
    expect(opened.parsed.map((file) => file.path)).toEqual(["w1/dhdl.xvg"]);
    expect(opened.rejected.map((r) => r.reason)).toEqual(["The file could not be read: the disk is gone"]);
    await expect(openFiles([broken("Array buffer allocation failed"), picked("w1/dhdl.xvg", window1)])).rejects.toThrow("Array buffer allocation failed");
  });
});
