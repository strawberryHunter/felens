import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { bytesToText, engineOfName, inputKind, readPicked } from "./readInput";

describe("inputKind", () => {
  it("knows .xvg files, packed or not", () => {
    expect(inputKind("dhdl.xvg")).toBe("xvg");
    expect(inputKind("DHDL.XVG.GZ")).toBe("gzip");
    expect(inputKind("dhdl.xvg.bz2")).toBe("bzip2");
    expect(inputKind("topol.tpr")).toBe("other");
  });

  it("knows AMBER output files, packed or not", () => {
    expect(inputKind("ti-0.25.out")).toBe("amber");
    expect(inputKind("prod.MDOUT")).toBe("amber");
    expect(inputKind("ti-0.25.out.gz")).toBe("gzip");
    expect(inputKind("ti-0.25.out.bz2")).toBe("bzip2");
    expect(inputKind("ti.rst7")).toBe("other");
  });
});

describe("engineOfName", () => {
  it("names the program a file name stands for", () => {
    expect(engineOfName("dhdl.xvg.gz")).toBe("gromacs");
    expect(engineOfName("ti-0.25.out")).toBe("amber");
    expect(engineOfName("ti.mdout.gz")).toBe("amber");
    expect(engineOfName("md.log")).toBeNull();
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
    const shuffled = await readPicked(["w10/a.xvg", "w2/a.xvg", "complex/a.xvg", "w1/a.xvg"].map((path) => ({ name: "a.xvg", path, blob })));
    expect(shuffled.sources.map((s) => s.path)).toEqual(["complex/a.xvg", "w1/a.xvg", "w2/a.xvg", "w10/a.xvg"]);
    expect(result.rejected.map((r) => [r.path, r.reason.slice(0, 5)])).toEqual([
      ["w2/dhdl.xvg.bz2", "bzip2"],
      ["w3/bad.xvg.gz", "The f"],
    ]);
  });
});
