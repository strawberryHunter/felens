import { describe, expect, it } from "vitest";
import { harmonicOscillators } from "./__fixtures__/harmonic";
import { logSumExp } from "./numeric";
import { Weights } from "./weights";

const STATES = [
  { k: 1, x0: 0 },
  { k: 2, x0: 0.4 },
  { k: 4, x0: 0.8 },
  { k: 9, x0: 1.0 },
];
const ALL = [0, 1, 2, 3];

/**
 * What `Weights` gives, written out from the definition W_nk = exp(f_k - u_kn) / Σ_l N_l exp(f_l - u_ln),
 * in logarithms and one sample after the other.
 */
function byDefinition(u: Float64Array[], nK: number[], f: number[]) {
  const logW = Array.from(u[0], (_, n) => {
    const a = f.map((fk, k) => fk - u[k][n]);
    const denominator = logSumExp(a, nK);
    return a.map((x) => x - denominator);
  });
  const w = logW.map((row) => row.map(Math.exp));
  return {
    columnSums: f.map((_, k) => w.reduce((s, row) => s + row[k], 0)),
    update: f.map((fk, k) => fk - logSumExp(logW.map((row) => row[k]))),
    wtw: f.map((_, k) => f.map((__, l) => w.reduce((s, row) => s + row[k] * row[l], 0))),
  };
}
/** Agreement to 13 digits (absolute for numbers around 1 and below 1e-300): far above the rounding of a sum over a few hundred samples. */
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-13 * Math.max(Math.abs(b), 1e-300));

function expectAt(weights: Weights, f: number[], expected: ReturnType<typeof byDefinition>): void {
  const point = weights.evaluate(f);
  const gram = weights.gram(f);
  for (const k of f.keys()) {
    close(point.columnSums[k], expected.columnSums[k]);
    expect(Math.abs(point.update[k] - expected.update[k])).toBeLessThan(1e-12 * Math.max(1, Math.abs(expected.update[k])));
    close(gram.columnSums[k], expected.columnSums[k]);
    for (const l of f.keys()) close(gram.wtw[k][l], expected.wtw[k][l]);
  }
}

describe("Weights", () => {
  const data = harmonicOscillators(STATES, [120, 80, 0, 101], 7);

  it("gives the sums of the definition, at the reference and away from it", () => {
    const weights = new Weights(data.u, data.nK, ALL, [0, 0.3, 0.7, 1.1]);
    // The last two lie more than 100 kT from the reference before them, the one before just below that.
    for (const f of [[0, 0.3, 0.7, 1.1], [0, 0.5, 0.2, 0.9], [0, 95, 0.7, -95], [0, -150, 0.7, 1.1], [0, 0.3, 0.7, 200]]) expectAt(weights, f, byDefinition(data.u, data.nK, f));
  });

  it("gives the next free energies also of a state whose weights are too small or too large for a double", () => {
    const update = (f: number[]) => new Weights(data.u, data.nK, ALL, f).evaluate(f).update;
    // State 1 has samples and lies 900 kT below its free energy, state 2 has none and lies far off either way.
    for (const f of [[0, -900, 0.7, 1.1], [0, 0.3, 900, 1.1], [0, 0.3, -900, 1.1], [0, -900, 900, 1.1]]) {
      const expected = byDefinition(data.u, data.nK, f).update;
      for (const [k, x] of update(f).entries()) expect(Math.abs(x - expected[k])).toBeLessThan(1e-12);
    }
  });

  it("works on some of the states", () => {
    const some = [0, 1, 3];
    const f = [0, 0.2, 0.8];
    expectAt(new Weights(data.u, data.nK, some, [0, 0, 0]), f, byDefinition(some.map((k) => data.u[k]), some.map((k) => data.nK[k]), f));
  });

  it("gives a sample with an energy of +∞ no weight in that state", () => {
    const u = data.u.map((column, k) => (k === 3 ? Float64Array.from(column, (x, n) => (n < 5 ? Infinity : x)) : column));
    const f = [0, 0.3, 0.7, 1.1];
    expectAt(new Weights(u, data.nK, ALL, f), f, byDefinition(u, data.nK, f));
  });

  it("is the same over the edge of a block of samples", () => {
    const large = harmonicOscillators(STATES, [3000, 3000, 3000, 1001], 11);
    const f = [0, 0.3, 0.7, 1.1];
    const expected = byDefinition(large.u, large.nK, f);
    const gram = new Weights(large.u, large.nK, ALL, [0, 0, 0, 0]).gram(f);
    for (const k of ALL) {
      // Ten thousand samples: the order of the additions shows in the last digits.
      expect(Math.abs(gram.columnSums[k] - expected.columnSums[k])).toBeLessThan(1e-12);
      for (const l of ALL) expect(Math.abs(gram.wtw[k][l] - expected.wtw[k][l])).toBeLessThan(1e-12);
    }
  });
});
