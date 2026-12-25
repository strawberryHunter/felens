import { describe, expect, it } from "vitest";
import { KJ_TO_KCAL, R_KJ_PER_MOL_K, beta, kTTo } from "./constants";
import { logSumExp, matMul, meanAndSem2, pinvSymmetric, solveLinear, symmetricEigen, transpose, zeros } from "./numeric";

describe("constants", () => {
  it("uses the gas constant of scipy and the thermochemical calorie", () => {
    expect(R_KJ_PER_MOL_K).toBe(8.31446261815324 / 1000);
    expect(KJ_TO_KCAL).toBe(0.2390057361376673);
  });
  it("gives 1/kT in mol/kJ and converts kT to the other units", () => {
    expect(beta(300)).toBeCloseTo(0.40090, 4); // 1 / (0.0083145 * 300)
    expect(kTTo("kT", 300)).toBe(1);
    expect(kTTo("kJ/mol", 300)).toBeCloseTo(2.494339, 6);
    expect(kTTo("kcal/mol", 298.15)).toBeCloseTo(0.592485, 6);
  });
  it("refuses a temperature that is not a positive number", () => {
    expect(() => beta(0)).toThrow(/Temperature/);
    expect(() => kTTo("kJ/mol", Number.NaN)).toThrow(/Temperature/);
  });
});

describe("logSumExp", () => {
  it("is the log of the sum of exponentials", () => {
    expect(logSumExp([0, 0])).toBeCloseTo(Math.log(2), 15);
    expect(logSumExp([Math.log(1), Math.log(2), Math.log(3)])).toBeCloseTo(Math.log(6), 14);
  });
  it("does not overflow or underflow", () => {
    expect(logSumExp([1000, 1000])).toBeCloseTo(1000 + Math.log(2), 12);
    expect(logSumExp([-1000, -1000])).toBeCloseTo(-1000 + Math.log(2), 12);
  });
  it("takes weights and leaves out entries of weight 0", () => {
    expect(logSumExp([0, 0], [1, 3])).toBeCloseTo(Math.log(4), 15);
    expect(logSumExp([0, Number.NaN], [2, 0])).toBeCloseTo(Math.log(2), 15);
    expect(logSumExp([], [])).toBe(-Infinity);
  });
});

describe("matrices", () => {
  it("multiplies and transposes", () => {
    expect(matMul([[1, 2], [3, 4]], [[0, 1], [1, 0]])).toEqual([[2, 1], [4, 3]]);
    expect(transpose([[1, 2, 3], [4, 5, 6]])).toEqual([[1, 4], [2, 5], [3, 6]]);
    expect(zeros(2, 3)).toEqual([[0, 0, 0], [0, 0, 0]]);
    expect(() => matMul([[1, 2]], [[1, 2]])).toThrow(/Cannot multiply/);
  });
  it("solves a linear system and names a singular one", () => {
    const x = solveLinear([[2, 1, 0], [1, 3, 1], [0, 1, 4]], [3, 5, 5]);
    expect(x[0]).toBeCloseTo(1, 14);
    expect(x[1]).toBeCloseTo(1, 14);
    expect(x[2]).toBeCloseTo(1, 14);
    expect(solveLinear([[0, 1], [1, 0]], [2, 3])).toEqual([3, 2]); // needs the pivot
    expect(() => solveLinear([[1, 2], [2, 4]], [1, 2])).toThrow(/singular/);
  });
});

describe("symmetricEigen", () => {
  it("finds known eigenvalues in ascending order", () => {
    const { values } = symmetricEigen([[2, 1], [1, 2]]);
    expect(values[0]).toBeCloseTo(1, 14);
    expect(values[1]).toBeCloseTo(3, 14);
  });
  it("rebuilds the matrix from orthonormal eigenvectors", () => {
    const a = [
      [4, 1, -2, 0.5],
      [1, 3, 0.25, -1],
      [-2, 0.25, 5, 2],
      [0.5, -1, 2, 1],
    ];
    const { values, vectors } = symmetricEigen(a);
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        let rebuilt = 0;
        let dot = 0;
        for (let k = 0; k < 4; k++) {
          rebuilt += vectors[i][k] * values[k] * vectors[j][k];
          dot += vectors[k][i] * vectors[k][j];
        }
        expect(rebuilt).toBeCloseTo(a[i][j], 12);
        expect(dot).toBeCloseTo(i === j ? 1 : 0, 12);
      }
    }
    expect([...values].sort((x, y) => x - y)).toEqual(values);
  });
  it("handles a diagonal matrix and one of size 1", () => {
    expect(symmetricEigen([[3, 0], [0, -1]]).values).toEqual([-1, 3]);
    expect(symmetricEigen([[7]])).toEqual({ values: [7], vectors: [[1]] });
  });
});

describe("pinvSymmetric", () => {
  it("is the inverse of a regular matrix", () => {
    const inv = pinvSymmetric([[2, 0], [0, 4]], 1e-10);
    expect(inv[0][0]).toBeCloseTo(0.5, 14);
    expect(inv[1][1]).toBeCloseTo(0.25, 14);
    expect(inv[0][1]).toBeCloseTo(0, 14);
  });
  it("leaves out the null direction of a singular matrix", () => {
    // [[1, -1], [-1, 1]] has the eigenvalues 0 and 2; its pseudo-inverse is itself / 4.
    const inv = pinvSymmetric([[1, -1], [-1, 1]], 1e-10);
    expect(inv[0][0]).toBeCloseTo(0.25, 14);
    expect(inv[0][1]).toBeCloseTo(-0.25, 14);
    expect(inv[1][1]).toBeCloseTo(0.25, 14);
  });
});

describe("meanAndSem2", () => {
  it("gives the mean and the squared standard error", () => {
    // 1, 2, 3, 4: mean 2.5, variance (n - 1) 5/3, squared standard error 5/12.
    const { mean, sem2 } = meanAndSem2([1, 2, 3, 4]);
    expect(mean).toBe(2.5);
    expect(sem2).toBeCloseTo(5 / 12, 15);
  });
  it("has no error for a single value and nothing for none", () => {
    expect(meanAndSem2([3])).toEqual({ mean: 3, sem2: Number.NaN });
    expect(meanAndSem2([]).mean).toBeNaN();
  });
});
