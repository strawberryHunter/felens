import { describe, expect, it } from "vitest";
import { chartTheme, isDark, savedTheme } from "./theme";

describe("savedTheme", () => {
  it("reads the saved choice and falls back to the system", () => {
    expect(savedTheme({ getItem: () => "dark" })).toBe("dark");
    expect(savedTheme({ getItem: () => "blue" })).toBe("system");
    expect(savedTheme(undefined)).toBe("system");
    expect(
      savedTheme({
        getItem: () => {
          throw new Error("blocked");
        },
      }),
    ).toBe("system");
  });
});

describe("isDark", () => {
  it("follows the system only when asked to", () => {
    expect(isDark("system", true)).toBe(true);
    expect(isDark("system", false)).toBe(false);
    expect(isDark("light", true)).toBe(false);
    expect(isDark("dark", false)).toBe(true);
  });
});

describe("chartTheme", () => {
  it("keeps eight series colours in both looks", () => {
    expect(chartTheme(false).series).toHaveLength(8);
    expect(chartTheme(true).series).toHaveLength(8);
    expect(chartTheme(true).surface).not.toBe(chartTheme(false).surface);
  });
});
