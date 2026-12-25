import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { R_KJ_PER_MOL_K } from "./constants";
import { parseGmxDhdl } from "./gmxDhdl";

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/benzene-coulomb/${name}`, import.meta.url), "utf8");

/** A window with two λ components, the energy and pV, at 310 K. Energies in kJ/mol. */
const TWO_LAMBDAS = String.raw`# comment
@    title "dH/d\xl\f{} and \xD\f{}H"
@    xaxis  label "Time (ps)"
@    yaxis  label "dH/d\xl\f{} and \xD\f{}H (kJ/mol [\xl\f{}]\S-1\N)"
@TYPE xy
@ subtitle "T = 310 (K) \xl\f{} state 1: (coul-lambda, vdw-lambda) = (0.5000, 0.0000)"
@ s0 legend "Potential Energy (kJ/mol)"
@ s1 legend "dH/d\xl\f{} coul-lambda = 0.5000"
@ s2 legend "dH/d\xl\f{} vdw-lambda = 0.0000"
@ s3 legend "\xD\f{}H \xl\f{} to (0.0000, 0.0000)"
@ s4 legend "\xD\f{}H \xl\f{} to (0.5000, 0.0000)"
@ s5 legend "\xD\f{}H \xl\f{} to (1.0000, 0.0000)"
@ s6 legend "pV (kJ/mol)"
0.0 -1000.0 10.0 -4.0 5.0 0.0 -5.0 2.0
2.0 -1001.0 12.0 -6.0 6.0 0.0 -6.0 2.5
`;

/** Expanded ensemble: no state in the subtitle, the state of every row is a column. */
const EXPANDED = String.raw`@    xaxis  label "Time (ps)"
@ subtitle "T = 300 (K) "
@ s0 legend "Thermodynamic state"
@ s1 legend "Total Energy (kJ/mol)"
@ s2 legend "dH/d\xl\f{} coul-lambda = 0.0000"
@ s3 legend "dH/d\xl\f{} vdw-lambda = 0.0000"
@ s4 legend "\xD\f{}H \xl\f{} to (0.0000, 0.0000)"
@ s5 legend "\xD\f{}H \xl\f{} to (1.0000, 0.0000)"
@ s6 legend "\xD\f{}H \xl\f{} to (1.0000, 1.0000)"
0.0 0 -50.0 1.0 2.0 0.0 3.0 9.0
1.0 2 -51.0 1.5 2.5 -9.0 -3.0 0.0
2.0 0 -52.0 2.0 3.0 0.0 4.0 8.0
3.0 1 -53.0 2.5 3.5 -4.0 0.0 5.0
`;

describe("parseGmxDhdl", () => {
  it("reads a window of the benzene data set as alchemlyb does", () => {
    const expected = JSON.parse(fixture("expected.json")) as { rows: number; first_row: { dhdl: number; unk: number[] } };
    const w = parseGmxDhdl(fixture("0.xvg"));
    expect(w.temperature).toBe(300);
    expect(w.temperatureSource).toBe("file");
    expect(w.lambdaNames).toEqual(["fep"]);
    expect(w.sampledStates).toEqual([[0]]);
    expect(w.evalStates).toEqual([[0], [0.25], [0.5], [0.75], [1]]);
    expect(w.time.length).toBe(expected.rows);
    expect(w.time[1]).toBe(10); // ps
    expect(w.dhdl.length).toBe(1);
    expect(w.dhdl[0][0]).toBe(expected.first_row.dhdl);
    expect(w.uNk.map((col) => col[0])).toEqual(expected.first_row.unk);
    expect(w.notes).toEqual([]);
  });

  it("divides by kT and adds pV and the energy to the potentials", () => {
    const w = parseGmxDhdl(TWO_LAMBDAS);
    const b = 1 / (R_KJ_PER_MOL_K * 310);
    expect(w.temperature).toBe(310);
    expect(w.lambdaNames).toEqual(["coul", "vdw"]);
    expect(w.sampledStates).toEqual([[0.5, 0]]);
    expect(Array.from(w.stateIndex)).toEqual([0, 0]);
    expect(w.evalStates).toEqual([[0, 0], [0.5, 0], [1, 0]]);
    expect(w.dhdl[0][0]).toBe(b * 10);
    expect(w.dhdl[1][1]).toBe(b * -6);
    // u = β (ΔH + pV + U): first row at state (0, 0) is 5 + 2 - 1000 kJ/mol.
    expect(w.uNk[0][0]).toBeCloseTo(b * (5 + 2 - 1000), 10);
    expect(w.uNk[2][1]).toBeCloseTo(b * (-6 + 2.5 - 1001), 10);
  });

  it("takes a given temperature over the one in the file", () => {
    const w = parseGmxDhdl(TWO_LAMBDAS, { temperature: 300 });
    expect(w.temperature).toBe(300);
    expect(w.temperatureSource).toBe("given");
    expect(w.dhdl[0][0]).toBe((1 / (R_KJ_PER_MOL_K * 300)) * 10);
  });

  it("reads the state of every row of an expanded ensemble run", () => {
    const w = parseGmxDhdl(EXPANDED);
    expect(w.lambdaNames).toEqual(["coul", "vdw"]);
    expect(w.sampledStates).toEqual([[0, 0], [1, 1], [1, 0]]);
    expect(Array.from(w.stateIndex)).toEqual([0, 1, 0, 2]);
    expect(w.evalStates).toEqual([[0, 0], [1, 0], [1, 1]]);
    expect(w.dhdl.length).toBe(2);
  });

  it("skips lines that are not full rows of numbers and says so", () => {
    const text = TWO_LAMBDAS + "4.0 -1002.0 11.0\n6.0 -1003.0 nan -6.0 6.0 0.0 -6.0 2.5\n8.0 -1002.0 11.0 -5.0 5.5 0.0 -5.5 2.2 99\n10.0 -1002.0 11.0 -5.0 5.5 0.0 -5.5 2.2\n";
    const w = parseGmxDhdl(text);
    expect(Array.from(w.time)).toEqual([0, 2, 10]);
    expect(w.notes.join(" ")).toMatch(/3 lines were skipped/);
  });

  it("drops a column that repeats the legend of an earlier column", () => {
    const text = TWO_LAMBDAS.replace('@ s5 legend "\\xD\\f{}H \\xl\\f{} to (1.0000, 0.0000)"', '@ s5 legend "\\xD\\f{}H \\xl\\f{} to (0.5000, 0.0000)"');
    const w = parseGmxDhdl(text);
    expect(w.evalStates).toEqual([[0, 0], [0.5, 0]]);
    expect(w.notes.join(" ")).toMatch(/1 column repeats/);
  });

  it("fails with the reason when the file cannot be used", () => {
    expect(() => parseGmxDhdl(TWO_LAMBDAS.replace("T = 310 (K) ", ""))).toThrow(/temperature/);
    expect(() => parseGmxDhdl('@ s0 legend "Potential"\n0 1\n1 2\n', { temperature: 300 })).toThrow(/names no λ component/);
    expect(() => parseGmxDhdl(TWO_LAMBDAS.split("\n").slice(0, 13).join("\n"))).toThrow(/no rows of numbers/);
    expect(() => parseGmxDhdl(TWO_LAMBDAS, { temperature: -5 })).toThrow(/Temperature/);
  });
});
