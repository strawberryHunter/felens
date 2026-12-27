import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { seededNormal } from "./__fixtures__/harmonic";
import { analyzeLeg, convergenceOfLeg, disagreement, formatLambda, groupLegs, parseFiles, POOR_OVERLAP, prepareLeg, repeatedInXvg, shortWindows, sumLegs, type EstimatorSummary, type FileSummary, type SourceFile } from "./analysis";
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

  it("says of an empty file that it is empty, whatever its kind", () => {
    const empty = ["dhdl.xvg", "ti.out", "ener.edr"].map((name): SourceFile => ({ name, path: `w0/${name}`, text: "" }));
    expect(parseFiles(empty).rejected.map((r) => [r.name, r.reason, r.quiet])).toEqual(empty.map(({ name }) => [name, "The file is empty.", undefined]));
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

  it("keeps of the thinned rows only the columns their estimators read", () => {
    const { dhdl, uNk } = prepareLeg(leg(), { thin: true, removeBurnin: false });
    expect(dhdl.map((w) => [w.dhdl.length, w.uNk.length])).toEqual(Array(5).fill([1, 0]));
    expect(uNk.map((w) => [w.dhdl.length, w.uNk.length])).toEqual(Array(5).fill([0, 5]));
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
    expect(a.warnings[0]).toMatch(/^1 of the 5 states listed in the files has no samples, 1 of them between sampled states/);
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

  /** The benzene leg with only the rows `from` to `to` (one every 10 ps) of its window at λ = 0.5. */
  const cut = (...parts: [number, number][]): SourceFile[] => {
    const lines = fixture("2.xvg").trimEnd().split("\n");
    const header = lines.filter((line) => /^[@#]/.test(line));
    const rows = lines.filter((line) => !/^[@#]/.test(line));
    const windows = coulomb().filter((_, i) => i !== 2);
    return [...windows, ...parts.map(([from, to], i) => ({ name: "dhdl.xvg", path: `Coulomb/0002/part${i}/dhdl.xvg`, text: [...header, ...rows.slice(from, to)].join("\n") + "\n" }))];
  };
  const warningsOf = (sources: SourceFile[]) => analyzeLeg(groupLegs(parseFiles(sources).parsed)[0], ALL).warnings;

  it("names a window that stopped early", () => {
    expect(warningsOf(cut([0, 100]))).toEqual(["Short window: 990 ps at λ = 0.5, while half of the windows cover 2.50 ns or more. A run may have stopped early, or a part of it is missing."]);
    // Half of the time is not named, and the parts of a window count together.
    expect(warningsOf(cut([0, 126]))).toEqual([]);
    expect(warningsOf(cut([0, 80], [80, 160], [160, 251]))).toEqual(["3 files hold the state λ = 0.5; their samples are used together."]);
  });

  it("says when the estimators do not agree within their errors", () => {
    // The dH/dλ column of this made-up leg is not the slope of its energies: TI gives 1 kT, BAR and MBAR give 0.
    const again: SourceFile = { name: "dhdl.xvg", path: "made-up/again/dhdl.xvg", text: harmonicXvg([0, 1, 2], 0, 200, 20) };
    const a = analyzeLeg(groupLegs(parseFiles([...harmonicLeg([0, 1, 2], "made-up"), again]).parsed)[0], ALL);
    near(a.ti!.total.deltaF, 1, 0.3);
    near(a.mbar!.total.deltaF, 0, 0.3);
    expect(a.warnings[0]).toMatch(/^TI and MBAR differ by \d+\.\d times, TI and BAR by \d+\.\d times their combined error, most of all between λ = (0 and 0\.5|0\.5 and 1)\. This happens when a window is not in equilibrium, and for TI also when ⟨dH\/dλ⟩ bends between two states\.$/);
    // It stands before the warnings about the files.
    expect(a.warnings.slice(1)).toEqual(["2 files hold the state λ = 0; their samples are used together."]);
  });
});

describe("shortWindows", () => {
  const file = (lambda: number[], timeRange: [number, number], sampledStates = 1): FileSummary => ({ name: "dhdl.xvg", path: "dhdl.xvg", lambda, sampledStates, rows: 10, timeRange, notes: [] });

  it("lists every window below half of the median time, from its own start", () => {
    const files = [file([0, 0], [500, 5500]), file([0.5, 0], [500, 1700]), file([1, 0], [0, 5000]), file([1, 0.5], [0, 8.6]), file([1, 1], [0, 20000])];
    expect(shortWindows(files)).toBe("Short windows: 1.20 ns at λ = (0.5, 0), 8.6 ps at λ = (1, 0.5), while half of the windows cover 5.00 ns or more. A run may have stopped early, or a part of it is missing.");
  });

  it("has nothing to say of windows of one length, of a single one and of expanded ensembles", () => {
    expect(shortWindows([file([0], [0, 100]), file([1], [0, 100])])).toBeNull();
    expect(shortWindows([file([0], [0, 100])])).toBeNull();
    expect(shortWindows([file([0], [0, 1]), file([0.5], [0, 1000], 8), file([1], [0, 1000], 8)])).toBeNull();
    expect(shortWindows([])).toBeNull();
  });
});

describe("disagreement", () => {
  /** An estimator along λ = 0, 0.5, 1 with these steps (kT); its total has the error `error`. */
  const along = (steps: number[], error: number, states = [[0], [0.5], [1]]): EstimatorSummary => ({
    states,
    total: { deltaF: steps.reduce((sum, x) => sum + x, 0), dDeltaF: error },
    steps: steps.map((deltaF) => ({ deltaF, dDeltaF: error })),
  });
  const reasons = "This happens when a window is not in equilibrium, and for TI also when ⟨dH/dλ⟩ bends between two states.";

  it("is told from three combined errors on, with the step where it is largest", () => {
    // The errors 0.03 and 0.04 combine to 0.05 kT.
    expect(disagreement({ TI: along([1, 1], 0.03), MBAR: along([1, 1.14], 0.04) })).toBeNull();
    expect(disagreement({ TI: along([1, 1], 0.03), MBAR: along([0.99, 1.22], 0.04) })).toBe(`TI and MBAR differ by 4.2 times their combined error, most of all between λ = 0.5 and 1. ${reasons}`);
    expect(disagreement({ TI: along([1, 1], 0.03), MBAR: along([0.8, 1], 0.04) })).toBe(`TI and MBAR differ by 4.0 times their combined error, most of all between λ = 0 and 0.5. ${reasons}`);
  });

  it("names every pair that disagrees, and the step of the worst", () => {
    // TI and MBAR differ most in the first step; BAR and MBAR, which are further apart for their errors, in the second.
    const all = disagreement({ TI: along([1, 1], 0.05), BAR: along([1, 0.7], 0.01), MBAR: along([1.2, 1], 0.01) });
    expect(all).toBe(`TI and MBAR differ by 3.9 times, TI and BAR by 5.9 times, BAR and MBAR by 35.4 times their combined error, most of all between λ = 0.5 and 1. ${reasons}`);
    expect(disagreement({ BAR: along([1, 1], 0.03), MBAR: along([1, 1.25], 0.04) })).toBe("BAR and MBAR differ by 5.0 times their combined error, most of all between λ = 0.5 and 1. This happens when a window is not in equilibrium.");
  });

  it("leaves out differences that do not matter, and errors that are no numbers", () => {
    expect(disagreement({ TI: along([1, 1], 0.001), MBAR: along([1, 1.09], 0.001) })).toBeNull();
    expect(disagreement({ TI: along([1, 1], 0.001), MBAR: along([1, 2], Number.NaN) })).toBeNull();
    expect(disagreement({ TI: along([1, 1], 0), MBAR: along([1, 2], 0) })).toMatch(/^TI and MBAR differ by more than 100 times their combined error/);
    expect(disagreement({ TI: along([1, 1], 0.03) })).toBeNull();
  });

  it("compares only totals between the same two states", () => {
    const ti = along([1, 1], 0.03);
    expect(disagreement({ TI: ti, MBAR: along([3], 0.04, [[0.5], [1]]) })).toBeNull();
    expect(disagreement({ TI: ti, MBAR: along([3], 0.04, [[0], [0.5]]) })).toBeNull();
    expect(disagreement({ TI: ti, MBAR: along([3], 0.04, [[0], [1]]) })).toBe(`TI and MBAR differ by 20.0 times their combined error. ${reasons}`);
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

describe("AMBER output files", () => {
  const amber = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8");
  const amberExpected = JSON.parse(amber("amber-bace-decharge/expected.json")) as Expected & { lambdas: number[]; rows: { dhdl: number[]; unk: number[] } };
  /** The five windows of the BACE complex / decharge leg (298 K), all in one folder. */
  const decharge = (root = "complex/decharge"): SourceFile[] => [0, 1, 2, 3, 4].map((i) => ({ name: `ti-${i}.out`, path: `${root}/ti-${i}.out`, text: amber(`amber-bace-decharge/${i}.out`) }));
  const leg = () => groupLegs(parseFiles(decharge()).parsed)[0];

  it("are read by their name, and a file of another kind is left out with the reason", () => {
    const { parsed, rejected } = parseFiles([...decharge(), { name: "slurm-1.out", path: "complex/decharge/slurm-1.out", text: "job started\n".repeat(20) }]);
    expect(parsed.map((f) => [f.engine, f.data.time.length, f.potentials?.time.length])).toEqual(amberExpected.rows.dhdl.map((n, i) => ["amber", n, amberExpected.rows.unk[i]]));
    expect(rejected.map((r) => [r.path, r.reason])).toEqual([["complex/decharge/slurm-1.out", expect.stringContaining('No "CONTROL DATA" section')]]);
  });

  it("give the totals of alchemlyb on all rows, the rows it keeps and its convergence", () => {
    const a = analyzeLeg(leg(), ALL);
    expect(a.unavailable).toEqual({});
    expect(a.temperature).toBe(298);
    expect(a.files.map((f) => f.lambda[0])).toEqual(amberExpected.lambdas.slice().sort((x, y) => x - y));
    near(a.ti!.total.deltaF, amberExpected.TI.delta_f[0][4], 1e-12);
    near(a.ti!.total.dDeltaF, amberExpected.TI.d_delta_f[0][4], 1e-12);
    near(a.bar!.total.deltaF, amberExpected.BAR.delta_f[0][4], 1e-10);
    near(a.mbar!.total.deltaF, amberExpected.MBAR.delta_f[0][4], 1e-10);
    near(a.mbar!.total.dDeltaF, amberExpected.MBAR.d_delta_f[0][4], 1e-10);
    for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) near(a.mbar!.overlap[i][j], amberExpected.MBAR.overlap[i][j], 1e-10);
    const thinned = prepareLeg(leg(), { thin: true, removeBurnin: false });
    expect(thinned.dhdl.map((w) => Array.from(w.time))).toEqual(amberExpected.decorrelated.dhdl);
    expect(thinned.uNk.map((w) => Array.from(w.time))).toEqual(amberExpected.decorrelated.unk);
    const burnin = prepareLeg(leg(), { thin: true, removeBurnin: true });
    expect(burnin.dhdl.map((w) => Array.from(w.time))).toEqual(amberExpected.decorrelated.dhdl_burnin);
    expect(burnin.uNk.map((w) => Array.from(w.time))).toEqual(amberExpected.decorrelated.unk_burnin);
    for (const name of ["TI", "BAR", "MBAR"] as const) {
      const points = convergenceOfLeg(leg(), name, ALL, 5);
      const ref = amberExpected.convergence_fifths[name];
      for (const [k, point] of points.entries()) {
        near(point.forward, ref.Forward[k]!, 1e-9);
        near(point.backward, ref.Backward[k]!, 1e-9);
      }
    }
  });

  it("keep two runs with the same list of states apart by their folders", () => {
    const legs = groupLegs(parseFiles([...decharge("bace/complex/decharge"), ...decharge("bace/solvated/decharge")]).parsed);
    expect(legs.map((l) => [l.label, l.files.length])).toEqual([
      ["complex/decharge", 5],
      ["solvated/decharge", 5],
    ]);
    // The same for GROMACS windows in folders of their own, and restarts stay with their window.
    const gromacs = groupLegs(parseFiles([...coulomb("fe/complex"), ...coulomb("fe/solvent"), { name: "dhdl.xvg", path: "fe/solvent/0000/part2/dhdl.xvg", text: fixture("0.xvg") }]).parsed);
    expect(gromacs.map((l) => [l.label, l.files.length])).toEqual([
      ["complex", 5],
      ["solvent", 6],
    ]);
  });

  it("use a file without MBAR energies for TI, and leave it out of BAR and MBAR with a warning", () => {
    const sources = decharge();
    // Window 2 run at λ = 0.3, which is not one of the MBAR λ values: its MBAR energies cannot be used.
    sources[2] = { ...sources[2], text: sources[2].text.replace("clambda =  0.5000", "clambda =  0.3000") };
    const legs = groupLegs(parseFiles(sources).parsed);
    expect(legs.map((l) => l.files.length)).toEqual([5]);
    const a = analyzeLeg(legs[0], ALL);
    expect(a.ti!.states).toEqual([[0], [0.25], [0.3], [0.75], [1]]);
    expect(a.warnings).toContain("1 of 5 files has no MBAR energies and is left out of BAR and MBAR: λ = 0.3.");
    expect(a.mbar!.states).toEqual([[0], [0.25], [0.75], [1]]);
    expect(a.bar).toBeUndefined();
    expect(convergenceOfLeg(legs[0], "MBAR", ALL, 5)).toHaveLength(5);
  });

  it("say why BAR and MBAR have no result when MBAR was off", () => {
    const off = decharge().map((f) => ({ ...f, text: f.text.replace("ifmbar  =       1", "ifmbar  =       0") }));
    const a = analyzeLeg(groupLegs(parseFiles(off).parsed)[0], ALL);
    expect(a.ti!.steps).toHaveLength(4);
    expect(a.unavailable.MBAR).toBe("The files have no MBAR energies (energies at the other λ values, written with ifmbar = 1).");
    expect(() => convergenceOfLeg(groupLegs(parseFiles(off).parsed)[0], "BAR", ALL, 5)).toThrow(/no MBAR energies/);
  });

  it("count the rows of dV/dλ and of the MBAR energies apart when they differ", () => {
    const one = groupLegs(parseFiles([{ name: "ti.out", path: "ti.out", text: amber("amber-tyk2/0.out") }]).parsed)[0];
    const files = prepareLeg(one, ALL).files;
    expect(files.map((f) => [f.rows, f.potentialRows])).toEqual([[3, 2]]);
    expect(prepareLeg(leg(), ALL).files[0].potentialRows).toBe(50);
  });
});

describe("GROMACS energy files (.edr)", () => {
  // Runs of scripts/reference/make_edr_runs.py: six windows that keep their dH/dλ data in the .edr,
  // and next to each the dhdl.xvg that gmx energy -odh wrote from it.
  const edrBytes = (path: string) => new Uint8Array(readFileSync(new URL(`./__fixtures__/gmx-edr/${path}`, import.meta.url)));
  const xvgText = (path: string) => readFileSync(new URL(`./__fixtures__/gmx-edr/${path}`, import.meta.url), "utf8");
  const edrOf = (i: number, root = "npt"): SourceFile => ({ name: "ener.edr", path: `${root}/lambda_${i}/ener.edr`, text: "", bytes: edrBytes(`npt/lambda_${i}/ener.edr`) });
  const xvgOf = (i: number, root = "npt"): SourceFile => ({ name: "dhdl.xvg", path: `${root}/lambda_${i}/dhdl.xvg`, text: xvgText(`npt/lambda_${i}/dhdl.xvg`) });
  const windows = [0, 1, 2, 3, 4, 5];

  it("are read from their bytes; one without free-energy data is passed over quietly", () => {
    const { parsed, rejected } = parseFiles([
      ...windows.map((i) => edrOf(i)),
      { name: "ener.edr", path: "plain/ener.edr", text: "", bytes: edrBytes("separate/lambda_1/ener.edr") },
      { name: "ener.edr", path: "hist/ener.edr", text: "", bytes: edrBytes("histogram/lambda_1/ener.edr") },
      { name: "ener.edr", path: "empty/ener.edr", text: "" },
    ]);
    expect(parsed.map((f) => [f.engine, f.data.time.length, f.data.temperature])).toEqual(windows.map(() => ["gromacs", 31, 300]));
    expect(rejected.map((r) => [r.path, r.quiet === true, r.reason.slice(0, 44)])).toEqual([
      ["plain/ener.edr", true, "The energy file holds no free-energy data. G"],
      ["hist/ener.edr", false, "The run stored its ΔH values as histograms ("],
      ["empty/ener.edr", false, "The file is empty."],
    ]);
  });

  it("give the leg and the ΔG that the tables written by gmx energy give, within their eight digits", () => {
    const fromEdr = groupLegs(parseFiles(windows.map((i) => edrOf(i))).parsed);
    const fromXvg = groupLegs(parseFiles(windows.map((i) => xvgOf(i))).parsed);
    expect(fromEdr.map((l) => [l.label, l.files.length, l.lambdaNames, l.temperature])).toEqual([["npt", 6, ["coul", "vdw"], 300]]);
    const a = analyzeLeg(fromEdr[0], ALL);
    const b = analyzeLeg(fromXvg[0], ALL);
    expect(a.unavailable).toEqual({});
    expect(a.files.map((f) => f.lambda)).toEqual([[0, 0], [0.5, 0], [1, 0], [1, 0.35], [1, 0.7], [1, 1]]);
    expect(a.files.map((f) => f.lambda)).toEqual(b.files.map((f) => f.lambda));
    near(a.ti!.total.deltaF, b.ti!.total.deltaF, 1e-6);
    near(a.ti!.total.dDeltaF, b.ti!.total.dDeltaF, 1e-6);
    near(a.bar!.total.deltaF, b.bar!.total.deltaF, 1e-6);
    near(a.mbar!.total.deltaF, b.mbar!.total.deltaF, 1e-6);
    near(a.mbar!.total.dDeltaF, b.mbar!.total.dDeltaF, 1e-6);
    expect(a.mbar!.nK).toEqual([31, 31, 31, 31, 31, 31]);
  });

  it("are told when the same window is also there as the dhdl.xvg written from them", () => {
    const { parsed } = parseFiles([edrOf(2), xvgOf(2), edrOf(3), xvgOf(4), edrOf(5, "other"), xvgOf(5)]);
    // Window 2 is there twice; window 3 only as .edr; window 5 as .edr in another folder than its table.
    expect(repeatedInXvg(parsed).map(({ file, twin }) => [file.path, twin.path])).toEqual([["npt/lambda_2/ener.edr", "npt/lambda_2/dhdl.xvg"]]);
  });

  it("are not taken for a repeat of a table that covers another stretch of time", () => {
    const { parsed } = parseFiles([edrOf(2), xvgOf(2)]);
    const later = parsed.find((f) => f.name === "dhdl.xvg")!;
    later.data = { ...later.data, time: later.data.time.map((t) => t + 10) };
    expect(repeatedInXvg(parsed)).toEqual([]);
  });
});
