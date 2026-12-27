import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { seededRandom } from "./__fixtures__/harmonic";
import { R_KJ_PER_MOL_K } from "./constants";
import { GmxDhdlReader, parseGmxDhdl } from "./gmxDhdl";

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

/** The table of a file that is handed over in pieces of `size` bytes. */
function inPieces(text: string, size: number) {
  const bytes = new TextEncoder().encode(text);
  const reader = new GmxDhdlReader();
  for (let at = 0; at < bytes.length; at += size) reader.push(bytes.subarray(at, at + size));
  return reader.finish();
}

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

  it("reads every number to the last bit, however it is written", () => {
    const random = seededRandom(3);
    const written = ["0", "-0.0000", "5.", ".5", "+7", "1e22", "1E-22", "1e23", "123456789012345", "1234567890123456789", "0.000000000000000000000012345", "9007199254740993", "4.35", "-1.7976931348623157e308", "2.2250738585072014e-308", "5e-324", "00012.50"];
    for (let i = 0; i < 6000; i++) {
      const x = (random() - 0.5) * 10 ** Math.floor(random() * 40 - 20);
      written.push([x.toPrecision(8), x.toFixed(4), x.toExponential(12), String(x), x.toPrecision(15)][i % 5]);
    }
    // The first column, the time, is taken as it stands in the file; the others are divided by kT.
    const w = parseGmxDhdl(TWO_LAMBDAS + written.map((text) => `${text} 0 0 0 0 0 0 0\n`).join(""));
    expect(w.time.length).toBe(written.length + 2);
    const wrong = written.filter((text, i) => !Object.is(w.time[i + 2], Number(text)));
    expect(wrong).toEqual([]);
  });

  it("takes tabs, Windows line ends and any other blanks between the numbers", () => {
    const w = parseGmxDhdl(TWO_LAMBDAS);
    expect(parseGmxDhdl(TWO_LAMBDAS.replace(/\n/g, "\r\n"))).toEqual(w);
    const rows = (text: string, blank: string) => text.replace(/^[0-9].*$/gm, (row) => ` ${row.replace(/ /g, blank)}${blank}`);
    for (const blank of ["\t", "   ", "\f", "\u00a0", "\u2003 "]) expect(parseGmxDhdl(rows(TWO_LAMBDAS, blank))).toEqual(w);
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

describe("GmxDhdlReader", () => {
  const odd = TWO_LAMBDAS + "\n4.0 -1002.0 11.0\n6.0 -1003.0 nan -6.0 6.0 0.0 -6.0 2.5\n&\n8.0 -1002.0 11.0 -5.0 5.5 0.0 -5.5 2.2";

  it("gives the same table wherever the file is cut into pieces", () => {
    for (const text of [odd, odd.replace(/\n/g, "\r\n"), EXPANDED, fixture("0.xvg").slice(0, 6000)]) {
      const whole = parseGmxDhdl(text);
      for (const size of [1, 2, 3, 7, 64, 1000]) expect(inPieces(text, size)).toEqual(whole);
    }
    expect(Array.from(parseGmxDhdl(odd).time)).toEqual([0, 2, 8]);
  });

  it("keeps the rows of a long file in order", () => {
    const rows = Array.from({ length: 50000 }, (_, i) => `${i} -1000.0 ${i}.5 -4.0 5.0 0.0 -5.0 2.0\n`);
    const w = inPieces(TWO_LAMBDAS.split("\n").slice(0, 13).join("\n") + "\n" + rows.join(""), 65536);
    const b = 1 / (R_KJ_PER_MOL_K * 310);
    expect(w.time.length).toBe(rows.length);
    expect(w.time.every((t, i) => t === i)).toBe(true);
    expect(w.dhdl[0].every((x, i) => x === b * (i + 0.5))).toBe(true);
  });

  it("refuses a table of another kind before it has read its rows", () => {
    const reader = new GmxDhdlReader();
    expect(() => reader.push(new TextEncoder().encode('@    title "RMSD"\n@ s0 legend "Backbone"\n0.0 0.0005\n'))).toThrow(/does not state its temperature/);
  });

  it("skips a line that never ends, as a crash of the disk leaves it", () => {
    const text = `${TWO_LAMBDAS}${"\0".repeat(3 << 20)}\n4.0 -1002.0 11.0 -5.0 5.5 0.0 -5.5 2.2\n`;
    for (const size of [1 << 16, 1 << 20, text.length]) {
      const w = inPieces(text, size);
      expect(Array.from(w.time)).toEqual([0, 2, 4]);
      expect(w.notes.join(" ")).toMatch(/1 line was skipped/);
    }
    // In place of the first row it leaves nothing to tell the columns by.
    expect(() => inPieces(text.replace(/^[0-9].*\n/gm, "") + "6.0 -1002.0 11.0 -5.0 5.5 0.0 -5.5 2.2\n", 1 << 16)).toThrow(/no rows of numbers/);
  });
});
