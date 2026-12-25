import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { bytesToText, inputKind, readPicked } from "./readInput";

describe("inputKind", () => {
  it("knows .xvg files, packed or not", () => {
    expect(inputKind("dhdl.xvg")).toBe("xvg");
    expect(inputKind("DHDL.XVG.GZ")).toBe("gzip");
    expect(inputKind("dhdl.xvg.bz2")).toBe("bzip2");
    expect(inputKind("topol.tpr")).toBe("other");
  });
});

describe("bytesToText", () => {
  it("returns plain text as it is and unpacks gzip data", async () => {
    const text = "@ s0 legend \"x\"\n0 1\n";
    expect(await bytesToText(new Blob([text]))).toBe(text);
    expect(await bytesToText(new Blob([gzipSync(text)]))).toBe(text);
  });
});

describe("readPicked", () => {
  it("reads .xvg files, counts other files and names what it cannot unpack", async () => {
    const blob = new Blob(["0 1\n"]);
    const result = await readPicked([
      { name: "dhdl.xvg", path: "w0/dhdl.xvg", blob },
      { name: "dhdl.xvg.gz", path: "w1/dhdl.xvg.gz", blob: new Blob([gzipSync("0 2\n")]) },
      { name: "dhdl.xvg.bz2", path: "w2/dhdl.xvg.bz2", blob },
      { name: "md.log", path: "w0/md.log", blob },
      { name: "bad.xvg.gz", path: "w3/bad.xvg.gz", blob: new Blob([new Uint8Array([0x1f, 0x8b, 1, 2, 3])]) },
    ]);
    expect(result.sources).toEqual([
      { name: "dhdl.xvg", path: "w0/dhdl.xvg", text: "0 1\n" },
      { name: "dhdl.xvg.gz", path: "w1/dhdl.xvg.gz", text: "0 2\n" },
    ]);
    expect(result.ignored).toBe(1);
    expect(result.rejected.map((r) => [r.path, r.reason.slice(0, 5)])).toEqual([
      ["w2/dhdl.xvg.bz2", "bzip2"],
      ["w3/bad.xvg.gz", "The f"],
    ]);
  });
});
