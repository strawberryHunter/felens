import { describe, expect, it } from "vitest";
import { isOutOfMemory, reasonOf } from "./memory";

function failureOf(work: () => unknown): unknown {
  try {
    work();
  } catch (error) {
    return error;
  }
  throw new Error("It did not fail.");
}

describe("isOutOfMemory", () => {
  it("knows an array that is too large for the memory, in the words of every browser", () => {
    expect(isOutOfMemory(failureOf(() => new Float64Array(2 ** 50)))).toBe(true);
    for (const text of ["Array buffer allocation failed", "Invalid typed array length: 8589934592", "invalid array length", "Out of memory"]) expect(isOutOfMemory(new RangeError(text))).toBe(true);
    expect(isOutOfMemory("out of memory")).toBe(true);
  });
  it("does not take another failure for it", () => {
    expect(isOutOfMemory(failureOf(() => (1).toFixed(101)))).toBe(false);
    expect(isOutOfMemory(new Error("The file has no rows of numbers after its header."))).toBe(false);
  });
});

describe("reasonOf", () => {
  it("gives the message of a failure, and says what to do when the memory is full", () => {
    expect(reasonOf(new Error("No files were given."))).toBe("No files were given.");
    expect(reasonOf("stopped")).toBe("stopped");
    expect(reasonOf(new RangeError("Array buffer allocation failed"))).toBe("The browser ran out of memory (Array buffer allocation failed). Open fewer files at once, for example one leg at a time.");
  });
});
