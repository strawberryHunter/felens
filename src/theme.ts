import { useCallback, useEffect, useState } from "react";

export type ThemeMode = "system" | "light" | "dark";

const KEY = "felens:theme";

/** The saved choice; "system" when there is none or the storage cannot be read (private windows). */
export function savedTheme(storage: Pick<Storage, "getItem"> | undefined): ThemeMode {
  let value: string | null = null;
  try {
    value = storage?.getItem(KEY) ?? null;
  } catch {
    // Storage is blocked: the page works without a saved choice.
    return "system";
  }
  return value === "light" || value === "dark" ? value : "system";
}

/** Whether a choice means the dark look, given what the system prefers. */
export function isDark(mode: ThemeMode, systemDark: boolean): boolean {
  return mode === "dark" || (mode === "system" && systemDark);
}

/** The colours the figures are drawn with; they follow the page's light and dark look. */
export interface ChartTheme {
  dark: boolean;
  surface: string;
  ink: string;
  muted: string;
  grid: string;
  axis: string;
  line: string;
  /** Categorical colours in fixed order; the first three are TI, BAR and MBAR everywhere. */
  series: string[];
  /** Ends of the one-hue ramp for magnitudes: next to the surface, and the strongest step. */
  rampLow: string;
  rampHigh: string;
}

const LIGHT: ChartTheme = {
  dark: false,
  surface: "#ffffff",
  ink: "#11141c",
  muted: "#646c7c",
  grid: "#e7e9ee",
  axis: "#c2c6cf",
  line: "#e1e4eb",
  series: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  rampLow: "#ffffff",
  rampHigh: "#0f4a96",
};

const DARK: ChartTheme = {
  dark: true,
  surface: "#12141a",
  ink: "#eceef3",
  muted: "#8e95a4",
  grid: "#272b36",
  axis: "#434856",
  line: "#3a3f4d",
  series: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
  rampLow: "#12141a",
  rampHigh: "#84b9f3",
};

export function chartTheme(dark: boolean): ChartTheme {
  return dark ? DARK : LIGHT;
}

export function useTheme(): { mode: ThemeMode; setMode: (mode: ThemeMode) => void; dark: boolean } {
  const [mode, setModeState] = useState<ThemeMode>(() => savedTheme(window.localStorage));
  const [systemDark, setSystemDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setSystemDark(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  const dark = isDark(mode, systemDark);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(KEY, next);
    } catch (error) {
      console.warn("The theme choice could not be saved:", error);
    }
  }, []);
  return { mode, setMode, dark };
}
