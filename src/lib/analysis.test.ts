import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { seededNormal } from "./__fixtures__/harmonic";
import { analyzeLeg, convergenceOfLeg, formatLambda, groupLegs, parseFiles, POOR_OVERLAP, prepareLeg, sumLegs, type SourceFile } from "./analysis";
import { R_KJ_PER_MOL_K } from "./constants";

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/benzene-coulomb/${name}`, import.meta.url), "utf8");

interface Expected {
  TI: { delta_f: number[][]; d_delta_f: number[][] };
  BAR: { delta_f: number[][]; d_delta_f: (number | null)[][] };
  MBAR: { delta_f: number[][]; d_delta_f: number[][]; overlap: number[][] };
  decorrelated: Record<"dhdl" | "dhdl_burnin" | "unk" | "unk_burnin", number[][]>;
  convergence_fifths: Record<"TI" | "BAR" | "MBAR", Record<"Forward" | "Forward_Error" | "Backward" | "Backward_Error", (number | null)[]>>;
}
const expected = JSON.parse(fixture("expected.json")) as Expected;

/** The five windows of the benzene Coulomb leg, each in a folder of its own. */
const coulomb = (root = "Coulomb"): SourceFile[] => [0, 1, 2, 3, 4].map((i) => ({ name: "dhdl.xvg", path: `${root}/000${i}/dhdl.xvg`, text: fixture(`${i}.xvg`) }));

/**
 * A dhdl.xvg written by hand: harmonic wells of unit width at the centres `mu` (one per state),
 * sampled at state `own`; 300 K, energies in kJ/mol, time in ps.
 */
function harmonicXvg(mu: number[], own: number, rows: number, seed: number, deltaH = true): string {
  const kT = R_KJ_PER_MOL_K * 300; // kJ/mol
  const lambda = (k: number) => (mu.length === 1 ? 0 : k / (mu.length - 1)).toFixed(4);
  const lines = [String.raw`@ subtitle "T = 300 (K) \xl\f{} state ${own}: fep-lambda = ${lambda(own)}"`, String.raw`@ s0 legend "dH/d\xl\f{} fep-lambda = ${lambda(own)}"`];
  if (deltaH) for (const k of mu.keys()) lines.push(String.raw`@ s${k + 1} legend "\xD\f{}H \xl\f{} to ${lambda(k)}"`);
  const normal = seededNormal(seed);
  for (let t = 0; t < rows; t++) {
    const x = mu[own] + normal();
    const row = [t.toFixed(1), (x * kT).toFixed(6)];
    if (deltaH) for (const m of mu) row.push(((((x - m) ** 2 - (x - mu[own]) ** 2) / 2) * kT).toFixed(6));
    lines.push(row.join(" "));
  }
  return lines.join("\n") + "\n";
}

const harmonicLeg = (mu: number[], root: string, rows = 200, deltaH = true): SourceFile[] =>
  mu.map((_, k) => ({ name: "dhdl.xvg", path: `${root}/w${k}/dhdl.xvg`, text: harmonicXvg(mu, k, rows, 10 + k, deltaH) }));

const near = (a: number, b: number, tolerance: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tolerance);
const ALL = { thin: false, removeBurnin: false };

describe("parseFiles", () => {
  it("reads what it can and says why a file was left out", () => {
    const { parsed, rejected } = parseFiles([...coulomb(), { name: "rmsd.xvg", path: "Coulomb/rmsd.xvg", text: '@ s0 legend "RMSD"\n0 0.1\n1 0.2\n' }]);
    expect(parsed.map((f) => f.path)).toEqual(coulomb().map((f) => f.path));
    expect(parsed[0].data.time.length).toBe(251);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].path).toBe("Coulomb/rmsd.xvg");
    expect(rejected[0].reason.length).toBeGreaterThan(10);
  });
});

describe("groupLegs", () => {
  it("puts the windows of one path together, in the order of the states", () => {
    const shuffled = [3, 0, 4, 1, 2].map((i) => coulomb()[i]);
    const legs = groupLegs(parseFiles(shuffled).parsed);
    expect(legs).toHaveLength(1);
    expect(legs[0].label).toBe("Coulomb");
    expect(legs[0].temperature).toBe(300);
    expect(legs[0].files.map((f) => f.path)).toEqual(coulomb().map((f) => f.path));
  });

  it("tells legs apart by their states and names them after their folders", () => {
    const sources = [...coulomb("run/Coulomb"), ...harmonicLeg([0, 1, 2], "run/VDW")];
    const legs = groupLegs(parseFiles(sources).parsed);
    expect(legs.map((l) => [l.label, l.files.length])).toEqual([
      ["Coulomb", 5],
      ["VDW", 3],
    ]);
    expect(legs.map((l) => l.id)).toEqual(["leg1", "leg2"]);
  });

  it("names legs without folders of their own by λ component and state count", () => {
    const flat = (files: SourceFile[], tag: string) => files.map((f, i) => ({ ...f, name: `${tag}${i}.xvg`, path: `${tag}${i}.xvg` }));
    const legs = groupLegs(parseFiles([...flat(coulomb(), "a"), ...flat(harmonicLeg([0, 1, 2], "x"), "b")]).parsed);
    expect(legs.map((l) => l.label)).toEqual(["fep · 5 states", "fep · 3 states"]);
    expect(groupLegs(parseFiles(flat(coulomb(), "a")).parsed)[0].label).toBe("fep");
  });

  it("splits files without ΔH columns by folder", () => {
    const sources = [...harmonicLeg([0, 1], "decouple/water", 50, false), ...harmonicLeg([0, 1, 2], "decouple/vacuum", 50, false)];
    const legs = groupLegs(parseFiles(sources).parsed);
    expect(legs.map((l) => [l.label, l.files.length])).toEqual([
      ["water", 2],
      ["vacuum", 3],
    ]);
  });
});

describe("analyzeLeg", () => {
  const leg = () => groupLegs(parseFiles(coulomb()).parsed)[0];

  it("gives the totals, steps and overlap of alchemlyb on all rows", () => {
    const a = analyzeLeg(leg(), ALL);
    expect(a.unavailable).toEqual({});
    expect(a.warnings).toEqual([]);
    near(a.ti!.total.deltaF, expected.TI.delta_f[0][4], 1e-12);
    near(a.ti!.total.dDeltaF, expected.TI.d_delta_f[0][4], 1e-12);
    near(a.bar!.total.deltaF, expected.BAR.delta_f[0][4], 1e-10);
    near(a.mbar!.total.deltaF, expected.MBAR.delta_f[0][4], 1e-10);
    near(a.mbar!.total.dDeltaF, expected.MBAR.d_delta_f[0][4], 1e-10);
    for (let i = 0; i < 4; i++) {
      near(a.ti!.steps[i].deltaF, expected.TI.delta_f[i][i + 1], 1e-12);
      near(a.bar!.steps[i].deltaF, expected.BAR.delta_f[i][i + 1], 1e-10);
      near(a.bar!.steps[i].dDeltaF, expected.BAR.d_delta_f[i][i + 1]!, 1e-10);
      near(a.mbar!.steps[i].deltaF, expected.MBAR.delta_f[i][i + 1], 1e-10);
      for (let j = 0; j < 5; j++) near(a.mbar!.overlap[i][j], expected.MBAR.overlap[i][j], 1e-10);
    }
    // The BAR error of the whole path is the errors of its steps in quadrature.
    near(a.bar!.total.dDeltaF, Math.hypot(...a.bar!.steps.map((s) => s.dDeltaF)), 1e-15);
    expect(a.mbar!.nK).toEqual([251, 251, 251, 251, 251]);
    expect(a.mbar!.converged).toBe(true);
    expect(a.ti!.means.map((m) => m.length)).toEqual([1, 1, 1, 1, 1]);
    expect(a.files.map((f) => [f.lambda, f.rows, f.timeRange, f.dhdl])).toEqual([0, 0.25, 0.5, 0.75, 1].map((l) => [[l], 251, [0, 2500], undefined]));
  });

  it("thins every file to the rows alchemlyb keeps", () => {
    const thinned = analyzeLeg(leg(), { thin: true, removeBurnin: false });
    expect(thinned.files.map((f) => f.dhdl!.kept)).toEqual(expected.decorrelated.dhdl.map((t) => t.length));
    expect(thinned.files.map((f) => f.uNk!.kept)).toEqual(expected.decorrelated.unk.map((t) => t.length));
    for (const f of thinned.files) expect(f.dhdl!.g).toBeGreaterThanOrEqual(1);
    const burnin = prepareLeg(leg(), { thin: true, removeBurnin: true });
    expect(burnin.dhdl.map((w) => Array.from(w.time))).toEqual(expected.decorrelated.dhdl_burnin);
    expect(burnin.uNk.map((w) => Array.from(w.time))).toEqual(expected.decorrelated.unk_burnin);
    expect(thinned.mbar!.nK).toEqual(expected.decorrelated.unk.map((t) => t.length));
  });

  it("says why BAR and MBAR have no result for files with dH/dλ only", () => {
    const a = analyzeLeg(groupLegs(parseFiles(harmonicLeg([0, 1, 2], "ti", 100, false)).parsed)[0], ALL);
    expect(a.ti!.steps).toHaveLength(2);
    expect(a.bar).toBeUndefined();
    expect(a.mbar).toBeUndefined();
    expect(a.unavailable.BAR).toMatch(/no ΔH columns/);
    expect(a.unavailable.MBAR).toMatch(/no ΔH columns/);
  });

  it("warns about neighbours that barely overlap", () => {
    const a = analyzeLeg(groupLegs(parseFiles(harmonicLeg([0, 1, 9], "far")).parsed)[0], ALL);
    expect(Math.min(a.mbar!.overlap[1][2], a.mbar!.overlap[2][1])).toBeLessThan(POOR_OVERLAP);
    expect(a.mbar!.overlap[0][1]).toBeGreaterThan(POOR_OVERLAP);
    expect(a.warnings.filter((w) => w.startsWith("Poor overlap"))).toEqual([expect.stringContaining("λ = 0.5 and 1")]);
  });

  it("uses MBAR across a state without samples, and says that BAR cannot", () => {
    const a = analyzeLeg(groupLegs(parseFiles(coulomb().filter((_, i) => i !== 2)).parsed)[0], ALL);
    expect(a.warnings[0]).toMatch(/^1 of the 5 states listed in the files have no samples, 1 of them between sampled states/);
    expect(a.mbar!.states).toEqual([[0], [0.25], [0.75], [1]]);
    expect(a.mbar!.steps).toHaveLength(3);
    near(a.mbar!.total.deltaF, a.mbar!.steps.reduce((s, p) => s + p.deltaF, 0), 1e-12);
    expect(a.bar).toBeUndefined();
    expect(a.unavailable.BAR).toMatch(/no samples/);
  });

  it("says when two files hold the same state", () => {
    const twice = [...coulomb(), { name: "dhdl.xvg", path: "Coulomb/0000-part2/dhdl.xvg", text: fixture("0.xvg") }];
    const a = analyzeLeg(groupLegs(parseFiles(twice).parsed)[0], ALL);
    expect(a.warnings).toContain("2 files hold the state λ = 0; their samples are used together.");
    expect(a.mbar!.nK[0]).toBe(502);
  });
});

describe("convergenceOfLeg", () => {
  it("follows alchemlyb in fifths", () => {
    const leg = groupLegs(parseFiles(coulomb()).parsed)[0];
    for (const name of ["TI", "MBAR"] as const) {
      const points = convergenceOfLeg(leg, name, ALL, 5);
      const ref = expected.convergence_fifths[name];
      expect(points.map((p) => p.fraction)).toEqual([0.2, 0.4, 0.6, 0.8, 1]);
      for (const [i, p] of points.entries()) {
        near(p.forward, ref.Forward[i]!, 1e-10);
        near(p.backward, ref.Backward[i]!, 1e-10);
        near(p.forwardError, ref.Forward_Error[i]!, 1e-10);
      }
    }
  });

  it("refuses with the reason when the columns are missing", () => {
    const leg = groupLegs(parseFiles(harmonicLeg([0, 1], "ti", 50, false)).parsed)[0];
    expect(() => convergenceOfLeg(leg, "MBAR", ALL)).toThrow(/ΔH columns/);
  });
});

describe("sumLegs", () => {
  it("adds with signs and combines the errors in quadrature", () => {
    const sum = sumLegs([
      { estimate: { deltaF: 3, dDeltaF: 0.3 }, sign: 1 },
      { estimate: { deltaF: 5, dDeltaF: 0.4 }, sign: -1 },
    ]);
    expect(sum.deltaF).toBe(-2);
    expect(sum.dDeltaF).toBeCloseTo(0.5, 14);
  });

  it("has no value when a leg has none", () => {
    expect(sumLegs([{ estimate: undefined, sign: 1 }]).deltaF).toBeNaN();
  });
});

describe("formatLambda", () => {
  it("writes one component bare and several as a vector", () => {
    expect(formatLambda([0.25])).toBe("0.25");
    expect(formatLambda([1, 0.5])).toBe("(1, 0.5)");
  });
});
