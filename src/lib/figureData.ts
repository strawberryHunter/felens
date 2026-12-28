import { formatLambda, type EstimatorSummary, type LegAnalysis } from "./analysis";
import { compareLambda, sameLambda } from "./types";
import { kTTo, type EnergyUnit } from "./constants";
import type { ConvergencePoint, EstimatorName } from "./convergence";

export const ESTIMATORS: EstimatorName[] = ["TI", "BAR", "MBAR"];

/** The table twin of a figure: the same numbers, for reading and for the CSV download. */
export interface FigureTable {
  columns: string[];
  rows: (string | number)[][];
}

/** The result of one estimator for a leg. */
export function summary(a: LegAnalysis, name: EstimatorName): EstimatorSummary | undefined {
  return name === "TI" ? a.ti : name === "BAR" ? a.bar : a.mbar;
}

export interface StepPoint {
  estimator: EstimatorName;
  /**
   * Position of the two states the step connects, among all states of the leg in the order of
   * λ. Estimators can have different states (MBAR passes over a state without samples), so a
   * step is placed by its own two states.
   */
  from: number;
  to: number;
  fromLambda: string;
  toLambda: string;
  /** ΔG of the step and its standard error, in the unit asked for (error NaN when there is none). */
  deltaG: number;
  error: number;
}

/** ΔG between neighbouring states for every estimator that has a result. */
export function stepPoints(a: LegAnalysis, unit: EnergyUnit): StepPoint[] {
  const factor = kTTo(unit, a.temperature);
  const all: number[][] = [];
  for (const estimator of ESTIMATORS) for (const state of summary(a, estimator)?.states ?? []) if (!all.some((s) => sameLambda(s, state))) all.push(state);
  all.sort(compareLambda);
  const position = (state: number[]): number => all.findIndex((s) => sameLambda(s, state));
  const out: StepPoint[] = [];
  for (const estimator of ESTIMATORS) {
    const r = summary(a, estimator);
    if (!r) continue;
    for (const [i, step] of r.steps.entries()) {
      out.push({
        estimator,
        from: position(r.states[i]),
        to: position(r.states[i + 1]),
        fromLambda: formatLambda(r.states[i]),
        toLambda: formatLambda(r.states[i + 1]),
        deltaG: step.deltaF * factor,
        error: step.dDeltaF * factor,
      });
    }
  }
  return out;
}

export function stepTable(points: StepPoint[], unit: EnergyUnit): FigureTable {
  return {
    columns: ["estimator", "from λ", "to λ", `ΔG (${unit})`, `error (${unit})`],
    rows: points.map((p) => [p.estimator, p.fromLambda, p.toLambda, p.deltaG, p.error]),
  };
}

export interface OverlapCell {
  row: number;
  column: number;
  value: number;
}

/** The MBAR overlap matrix as cells; empty without an MBAR result. */
export function overlapCells(a: LegAnalysis): OverlapCell[] {
  if (!a.mbar) return [];
  return a.mbar.overlap.flatMap((values, row) => values.map((value, column) => ({ row, column, value })));
}

export function overlapTable(a: LegAnalysis): FigureTable {
  if (!a.mbar) return { columns: [], rows: [] };
  const names = a.mbar.states.map(formatLambda);
  return { columns: ["λ", ...names], rows: a.mbar.overlap.map((values, i) => [names[i], ...values]) };
}

export interface DhdlPoint {
  component: string;
  /** Value of the component at the state. */
  lambda: number;
  /** Index of the state among the states of the TI result. */
  state: number;
  /** Mean dH/dλ and its standard error, in the unit asked for per unit λ. */
  mean: number;
  sem: number;
}

/**
 * ⟨dH/dλ⟩ of every λ component along the states where that component changes (the state
 * before, the states during and the state after the change): the curves TI integrates.
 */
export function dhdlPoints(a: LegAnalysis, unit: EnergyUnit): DhdlPoint[] {
  if (!a.ti) return [];
  const factor = kTTo(unit, a.temperature);
  const { states, means, sems } = a.ti;
  const out: DhdlPoint[] = [];
  for (const [c, component] of a.lambdaNames.entries()) {
    for (const [k, state] of states.entries()) {
      const changes = (k > 0 && states[k - 1][c] !== state[c]) || (k + 1 < states.length && states[k + 1][c] !== state[c]);
      if (changes) out.push({ component, lambda: state[c], state: k, mean: means[k][c] * factor, sem: sems[k][c] * factor });
    }
  }
  return out;
}

export function dhdlTable(points: DhdlPoint[], unit: EnergyUnit): FigureTable {
  return {
    columns: ["component", "λ", `⟨dH/dλ⟩ (${unit})`, `error (${unit})`],
    rows: points.map((p) => [p.component, p.lambda, p.mean, p.sem]),
  };
}

export interface ConvergenceRow {
  /** Part of every window that was used, in percent. */
  percent: number;
  /** ΔG and standard error from the first and from the last part, in the unit asked for. */
  forward: number;
  forwardError: number;
  backward: number;
  backwardError: number;
}

export function convergenceRows(points: ConvergencePoint[], unit: EnergyUnit, temperatureK: number): ConvergenceRow[] {
  const factor = kTTo(unit, temperatureK);
  return points.map((p) => ({
    percent: Math.round(p.fraction * 1000) / 10,
    forward: p.forward * factor,
    forwardError: p.forwardError * factor,
    backward: p.backward * factor,
    backwardError: p.backwardError * factor,
  }));
}

export function convergenceTable(rows: ConvergenceRow[], unit: EnergyUnit): FigureTable {
  return {
    columns: ["% of each window", `forward (${unit})`, "error", `backward (${unit})`, "error"],
    rows: rows.map((r) => [r.percent, r.forward, r.forwardError, r.backward, r.backwardError]),
  };
}

/** Low and high end of the values with their error bars, for an axis that must show them all. */
export function extentWithErrors(values: { value: number; error: number }[]): [number, number] {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const { value, error } of values) {
    if (!Number.isFinite(value)) continue;
    const e = Number.isFinite(error) ? error : 0;
    low = Math.min(low, value - e);
    high = Math.max(high, value + e);
  }
  if (low > high) throw new Error("No finite value to draw.");
  return [low, high];
}
