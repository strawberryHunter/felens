import type { Estimate, LegAnalysis } from "./analysis";
import { kTTo, type EnergyUnit } from "./constants";
import type { EstimatorName } from "./convergence";

/** Decimals that show the smallest error with one significant digit: at least 2, at most 4. */
export function decimalsFor(errors: number[]): number {
  let smallest = Number.POSITIVE_INFINITY;
  for (const e of errors) if (Number.isFinite(e) && e > 0 && e < smallest) smallest = e;
  if (!Number.isFinite(smallest)) return 2;
  return Math.min(4, Math.max(2, Math.ceil(-Math.log10(smallest))));
}

/** A number with fixed decimals and a real minus sign; "–" when there is no value. */
export function formatNumber(value: number, decimals: number): string {
  if (!Number.isFinite(value)) return "–";
  const text = Math.abs(value).toFixed(decimals);
  return value < 0 && Number(text) !== 0 ? `−${text}` : text;
}

/** A length of time given in ps: "331 ps", and in ns from 1000 ps on. */
export function formatDuration(ps: number): string {
  return ps >= 1000 ? `${formatNumber(ps / 1000, 2)} ns` : `${Number(ps.toPrecision(4))} ps`;
}

/** "3.04 ± 0.04"; the error is left out when there is none (BAR between distant states). */
export function formatEstimate(e: Estimate | undefined, decimals: number): string {
  if (!e || !Number.isFinite(e.deltaF)) return "–";
  return Number.isFinite(e.dDeltaF) ? `${formatNumber(e.deltaF, decimals)} ± ${formatNumber(e.dDeltaF, decimals)}` : formatNumber(e.deltaF, decimals);
}

/** An estimate in kT at the temperature (K), in the unit asked for. */
export function inUnit(e: Estimate, unit: EnergyUnit, temperatureK: number): Estimate {
  const factor = kTTo(unit, temperatureK);
  return { deltaF: e.deltaF * factor, dDeltaF: e.dDeltaF * factor };
}

function csvCell(value: string | number): string {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Rows of text and numbers as CSV (RFC 4180 quoting; numbers in full precision, no value = empty). */
export function toCsv(header: string[], rows: (string | number)[][]): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}

/** Complex minus solvent for one pair of legs, or a mean over repeats, in the unit of the table. */
export interface PairRow {
  name: string;
  /** What the line holds; "complex - solvent" when not given. */
  kind?: string;
  /** In K; NaN when the legs ran at different temperatures. */
  temperature: number;
  estimates: Partial<Record<EstimatorName, Estimate>>;
}

/**
 * Every result of the legs as one tidy table: per leg and estimator the total between the first
 * and last sampled state, then every step between neighbouring states. Complex minus solvent
 * and means over repeats come first where there are any.
 */
export function resultsCsv(analyses: LegAnalysis[], unit: EnergyUnit, pairs: PairRow[] = []): string {
  const rows: (string | number)[][] = [];
  for (const { name, kind, temperature, estimates } of pairs) {
    for (const [estimator, e] of Object.entries(estimates)) rows.push([name, estimator, kind ?? "complex - solvent", "", "", "", "", e.deltaF, e.dDeltaF, unit, temperature]);
  }
  for (const a of analyses) {
    for (const name of ["TI", "BAR", "MBAR"] as const) {
      const r = name === "TI" ? a.ti : name === "BAR" ? a.bar : a.mbar;
      if (!r) continue;
      const lambda = (k: number) => r.states[k].join(" ");
      const last = r.states.length - 1;
      const total = inUnit(r.total, unit, a.temperature);
      rows.push([a.label, name, "total", 0, last, lambda(0), lambda(last), total.deltaF, total.dDeltaF, unit, a.temperature]);
      for (const [i, step] of r.steps.entries()) {
        const s = inUnit(step, unit, a.temperature);
        rows.push([a.label, name, "step", i, i + 1, lambda(i), lambda(i + 1), s.deltaF, s.dDeltaF, unit, a.temperature]);
      }
    }
  }
  return toCsv(["leg", "estimator", "kind", "from_state", "to_state", "from_lambda", "to_lambda", "delta_g", "error", "unit", "temperature_K"], rows);
}
