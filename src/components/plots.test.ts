import { describe, expect, it } from "vitest";
import { figureSize, labelWidth, overlapCeiling } from "./plots";

describe("figureSize", () => {
  it("follows the space it is given, within limits", () => {
    expect(figureSize(520)).toEqual({ width: 520, height: 354 });
    expect(figureSize(330)).toEqual({ width: 330, height: 270 });
    expect(figureSize(200).width).toBe(300);
    expect(figureSize(1200)).toEqual({ width: 640, height: 380 });
  });
});

describe("labelWidth", () => {
  it("gives wide letters and digits more room than narrow ones", () => {
    expect(labelWidth("MBAR")).toBeCloseTo(4 * 8.2, 10);
    expect(labelWidth("ill")).toBeLessThan(labelWidth("mmm"));
    expect(labelWidth("all rows −1.746")).toBeGreaterThan(80);
  });
});

describe("overlapCeiling", () => {
  it("rounds the largest overlap up to 0.25, 0.5 or 1", () => {
    expect(overlapCeiling([0.1, 0.2])).toBe(0.25);
    expect(overlapCeiling([0.1, 0.49])).toBe(0.5);
    expect(overlapCeiling([0.62])).toBe(1);
    expect(overlapCeiling([])).toBe(0.25);
  });
});
