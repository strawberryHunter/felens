import type { Estimate, LegAnalysis } from "./analysis";
import type { EstimatorName } from "./convergence";
import { ESTIMATORS, summary } from "./figureData";
import type { PairRow } from "./format";
import { GAP, nameOf, rangeOf, sameEnds, type NoResult } from "./pairs";

/**
 * Repeats of one calculation: names that are equal but for the number after one of these words.
 * A bare number does not count, it may as well be the number of a ligand.
 */
const MARK = /(?<![\p{L}\p{N}])(rep|repeat|replica|replicate|run|trial|seed)([ ._-]?)(\d+)(?![\p{L}\p{N}])/giu;

const marksOf = (name: string): string[] => [...name.matchAll(MARK)].map((match) => match[3]);
/** A name with every number of a repeat left open: the same for all repeats of one thing. */
const openOf = (name: string): string => name.replace(MARK, `$1${GAP}`).toLowerCase();

export interface RepeatSet<T> {
  /** The name without the word and number of the repeat. Empty when nothing else is in it. */
  name: string;
  items: T[];
}

/** Finds what was run more than once, by names. Where two numbers change between the names, they do not tell. */
export function repeatSets<T extends { name: string }>(items: readonly T[]): RepeatSet<T>[] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    if (marksOf(item.name).length === 0) continue;
    const key = openOf(item.name);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return [...groups.values()].flatMap((group) => {
    const marks = group.map((item) => marksOf(item.name));
    const changing = marks[0].map((_, i) => i).filter((i) => marks.some((own) => own[i] !== marks[0][i]));
    if (group.length < 2 || changing.length !== 1) return [];
    let at = 0;
    return [{ name: nameOf(group[0].name.replace(MARK, (mark) => (at++ === changing[0] ? GAP : mark))), items: group }];
  });
}

/** One repeat: its legs and what one estimator gives for it. */
export interface Repeat {
  name: string;
  /** Ids of its legs. */
  legs: string[];
  result: Estimate | NoResult;
}

/** Sample standard deviation. */
function deviation(values: number[]): number {
  const mean = values.reduce((sum, x) => sum + x, 0) / values.length;
  return Math.sqrt(values.reduce((sum, x) => sum + (x - mean) ** 2, 0) / (values.length - 1));
}

/** Why these are not repeats of one calculation: a leg that not all of them have, another temperature, other end states. */
function mismatch(repeats: Repeat[], analyses: ReadonlyMap<string, LegAnalysis>, estimator: EstimatorName): string | null {
  const alike = new Map<string, LegAnalysis[]>();
  for (const { legs } of repeats) {
    for (const leg of legs.flatMap((id) => analyses.get(id) ?? [])) alike.set(openOf(leg.label), [...(alike.get(openOf(leg.label)) ?? []), leg]);
  }
  for (const [first, ...others] of alike.values()) {
    if (others.length !== repeats.length - 1) return `not every repeat has a leg like ${first.label}.`;
    for (const other of others) {
      if (other.temperature !== first.temperature) return `${first.label} ran at ${first.temperature} K and ${other.label} at ${other.temperature} K.`;
      const [a, b] = [summary(first, estimator), summary(other, estimator)];
      if (a && b && !sameEnds({ leg: first, result: a }, { leg: other, result: b })) return `${first.label} runs ${rangeOf(a)} and ${other.label} ${rangeOf(b)}.`;
    }
  }
  return null;
}

/** Mean of the repeats and its standard error, SD / √n, from how far they lie apart; or why there is none. */
export function repeatResult(repeats: Repeat[], analyses: ReadonlyMap<string, LegAnalysis>, estimator: EstimatorName): Estimate | NoResult {
  const values: number[] = [];
  for (const { name, result } of repeats) {
    if ("reason" in result) return { reason: `No mean, because ${name} has no result. ${result.reason}`, ...(result.absent && { absent: true }) };
    values.push(result.deltaF);
  }
  const problem = mismatch(repeats, analyses, estimator);
  if (problem) return { reason: `No mean: ${problem}` };
  return { deltaF: values.reduce((sum, x) => sum + x, 0) / values.length, dDeltaF: deviation(values) / Math.sqrt(values.length) };
}

/** The repeats are said to disagree when their standard deviation is more than this many times the error of one. */
const WIDE = 2;

/** Says when the repeats lie further apart than the errors within each of them allow. */
export function spreadWarnings(repeats: Partial<Record<EstimatorName, Repeat[]>>): string[] {
  const wide = ESTIMATORS.flatMap((name) => {
    const results = (repeats[name] ?? []).map((repeat) => repeat.result).filter((result): result is Estimate => !("reason" in result));
    if (results.length < 2 || results.length < repeats[name]!.length) return [];
    const own = Math.sqrt(results.reduce((sum, r) => sum + r.dDeltaF ** 2, 0) / results.length);
    const spread = deviation(results.map((r) => r.deltaF));
    return spread > WIDE * own && own > 0 ? [`${name}: standard deviation ${(spread / own).toFixed(1)} times the error of one repeat`] : [];
  });
  return wide.length > 0 ? [`The repeats spread more than their own errors tell (${wide.join("; ")}). The runs may be too short to visit the same conformations.`] : [];
}

/** A mean as its lines in the CSV. `kind` says what was averaged. */
export function meanRow(name: string, kind: string, count: number, temperature: number, results: Partial<Record<EstimatorName, Estimate | NoResult>>): PairRow {
  const estimates: PairRow["estimates"] = {};
  for (const estimator of ESTIMATORS) {
    const result = results[estimator];
    if (result && !("reason" in result)) estimates[estimator] = result;
  }
  return { name: name || "all repeats", kind: `${kind} mean over ${count} repeats`, temperature, estimates };
}
