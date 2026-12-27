import { describe, expect, it } from "vitest";
import { engineOfName, inputKind, isEdrName } from "./readInput";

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

  it("knows GROMACS energy files, packed or not", () => {
    expect(inputKind("ener.edr")).toBe("edr");
    expect(inputKind("ENER.part0002.EDR")).toBe("edr");
    expect(inputKind("ener.edr.gz")).toBe("gzip");
    expect(inputKind("ener.edr.bz2")).toBe("bzip2");
    expect(isEdrName("ener.edr")).toBe(true);
    expect(isEdrName("ener.EDR.gz")).toBe(true);
    expect(isEdrName("dhdl.xvg")).toBe(false);
    expect(isEdrName("ener.edr.bz2")).toBe(false);
  });
});

describe("engineOfName", () => {
  it("names the program a file name stands for", () => {
    expect(engineOfName("dhdl.xvg.gz")).toBe("gromacs");
    expect(engineOfName("ener.edr")).toBe("gromacs");
    expect(engineOfName("ti-0.25.out")).toBe("amber");
    expect(engineOfName("ti.mdout.gz")).toBe("amber");
    expect(engineOfName("md.log")).toBeNull();
  });
});
