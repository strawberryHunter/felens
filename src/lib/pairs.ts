import { formatLambda, sumLegs, type Estimate, type EstimatorSummary, type LegAnalysis } from "./analysis";
import type { EnergyUnit } from "./constants";
import type { EstimatorName } from "./convergence";
import { ESTIMATORS, summary } from "./figureData";
import { inUnit, type PairRow } from "./format";

/**
 * Complex minus solvent. The legs of a binding calculation are told apart by their folders, so the
 * two that belong together have the same name but for one word: "A~B/complex" and "A~B/solvent".
 */

/** Folders with the ligand at its binding site, and folders with the ligand in solvent. */
const BOUND = new Set(["complex", "cplx", "com", "bound", "protein", "prot"]);
const SOLVENT = new Set(["solvent", "solvated", "solv", "solution", "water", "wat", "aqueous", "aq", "ligand", "ligands", "lig", "unbound", "free"]);
/** Restraints can be a leg of the complex alone: in solvent their free energy is worked out without a run. */
const RESTRAINTS = new Set(["restraint", "restraints", "restr", "boresch"]);
/** One part of the path between the end states, run as a leg of its own. Such legs are added. */
const PARTS = new Set([...RESTRAINTS, "charge", "charging", "decharge", "discharge", "uncharge", "recharge", "coul", "coulomb", "elec", "electrostatics", "vdw", "lj", "bonded", "decouple", "decoupling"]);

/** Stands where a word was taken out of a name. No folder name can hold it. */
export const GAP = "\0";
/** A number that only gives folders an order: "1.", "02_", "step3-". */
const ORDER = /^(?:step|stage)?[ ._-]?\d+[ ._)-]*(?=[\p{L}\0])/iu;
/** The same after the word for complex or solvent: "complex_1_coul". */
const ORDER_AFTER = /\0[ ._-]*(?:step|stage)?[ ._-]?\d+/iu;

interface Named {
  id: string;
  label: string;
}

/** Complex minus solvent for one change: ligand A into B, or one ligand that is decoupled. */
export interface Pair {
  /** What tells this pair from the others, in the names of the folders. Empty when nothing is left of them. */
  name: string;
  /** What is subtracted from what: "complex − solvent". */
  formula: string;
  /** Ids of the legs, those that are subtracted from each other side by side. */
  parts: { bound?: string; solvent?: string }[];
  /** Why there is no result, when a leg is missing or one too many. */
  problem?: string;
}

type Side = "bound" | "solvent";

/** One way to understand a name: this word says complex (or solvent), and the rest tells the leg from others. */
interface Reading {
  leg: Named;
  side: Side;
  word: string;
  rest: string;
  /** Where the word stands: its folder and the number of words in front of it there, and the same with the words after it. */
  places: string[];
}

function readingsOf(leg: Named, numbered: boolean): Reading[] {
  const folders = leg.label.split("/");
  const words = folders.flatMap((name, folder) =>
    [...name.matchAll(/\p{L}+/gu)].map(({ 0: word, index }, i, all) => ({ word, key: word.toLowerCase(), folder, index, places: [`${folder}<${i}`, `${folder}>${all.length - 1 - i}`] })),
  );
  return words.flatMap((one) => {
    const side = BOUND.has(one.key) ? "bound" : SOLVENT.has(one.key) ? "solvent" : null;
    if (!side) return [];
    // A word that comes more than once ("complex/complex_vdw") is taken out at each place, and once at all of them.
    const same = words.filter((other) => other.key === one.key);
    const ways = same.length > 1 && one === same[0] ? [[one], same] : [[one]];
    return ways.map((taken) => {
      const rest = folders.map((name, folder) => {
        const at = taken.filter((t) => t.folder === folder).map((t) => t.index);
        const left = name.replace(/\p{L}+/gu, (word, index: number) => (at.includes(index) ? GAP : word));
        return numbered || at.length === 0 ? left : left.replace(ORDER, "");
      });
      return { leg, side, word: one.word, rest: rest.join("/"), places: [0, 1].map((end) => taken.map((t) => t.places[end]).join()) };
    });
  });
}

/** A folder name without some of its words, and without what joined them to the others. */
function without(folder: string, gone: (word: string) => boolean): string {
  const left = folder.replace(/\p{L}+|\0/gu, (word) => (gone(word) ? "/" : word));
  if (left === folder) return folder;
  const ends = /^[^\p{L}\p{N}\0]+|[^\p{L}\p{N}\0]+$/gu;
  return left
    .split("/")
    .map((piece) => piece.replace(ends, ""))
    .filter((piece) => piece !== "")
    .join("_");
}

const wordsOf = (name: string): string[] => name.match(/\p{L}+/gu) ?? [];
const isPart = (word: string) => PARTS.has(word.toLowerCase());
const eachFolder = (name: string, change: (folder: string) => string): string => name.split("/").map(change).filter((folder) => folder !== "").join("/");
export const nameOf = (rest: string): string => eachFolder(rest, (folder) => without(folder, (word) => word === GAP));

/** The legs on the two sides that stand for the same thing; one of them may be missing. */
interface Member {
  bound?: Reading;
  solvent?: Reading;
  rest: string;
  /** The rest without the words for a part of the path, and these words. */
  change: string;
  part: string[];
}

function memberOf(sides: { bound?: Reading; solvent?: Reading }): Member {
  const { rest } = (sides.bound ?? sides.solvent)!;
  const part: string[] = [];
  const change = eachFolder(rest, (folder) => {
    const words = wordsOf(folder).filter(isPart);
    part.push(...words);
    return words.length > 0 ? without(folder.replace(ORDER, ""), isPart) : folder;
  });
  return { ...sides, rest, change, part };
}

/** True when every leg says which part of the path it holds, and no part comes twice. Repeats are never added. */
function addable(group: Member[]): boolean {
  const parts = group.flatMap((m) => m.part.map((word) => word.toLowerCase()));
  return group.every((m) => m.part.length > 0) && new Set(parts).size === parts.length;
}

function grouped<T>(items: T[], keyOf: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item).toLowerCase();
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()];
}

/**
 * Finds the legs to subtract from each other by their names. Legs that hold one part of the path
 * each (charges, van der Waals, restraints) are added; legs that differ in any other word or
 * number (another ligand, a repeat) are pairs of their own. Where a leg has no partner the pair
 * says so. Gives nothing when no two legs fit: the names do not tell then.
 */
export function pairLegs(legs: readonly Named[]): Pair[] {
  const pairs = pairsBy(legs, true);
  // "1.complex" and "2.solvent" fit once the numbers in front of these two words are passed over.
  return pairs.length > 0 ? pairs : pairsBy(legs, false);
}

function pairsBy(legs: readonly Named[], numbered: boolean): Pair[] {
  const readings = legs.flatMap((leg) => readingsOf(leg, numbered));
  const members: Member[] = [];
  const unclear: Reading[][] = [];
  for (const group of grouped(readings, (r) => r.rest)) {
    const bound = group.filter((r) => r.side === "bound");
    const solvent = group.filter((r) => r.side === "solvent");
    if (bound.length === 1 && solvent.length === 1) members.push(memberOf({ bound: bound[0], solvent: solvent[0] }));
    else if (bound.length > 0 && solvent.length > 0) unclear.push(group);
  }
  const placed = [...members.flatMap((m) => [m.bound!, m.solvent!]), ...unclear.flat()].map((r) => r.leg);
  // A leg that would stand in two places: the names do not tell.
  if (members.length === 0 || new Set(placed).size < placed.length) return [];

  // Legs without a partner, by the words the pairs use. Where a name holds several of these, the place that most pairs use counts.
  const words = { bound: members[0].bound!.word, solvent: members[0].solvent!.word };
  const matched = members.flatMap((m) => [m.bound!, m.solvent!]);
  const used = new Set(matched.map((r) => `${r.side} ${r.word.toLowerCase()}`));
  const fits = (r: Reading) => matched.filter((m) => m.places.some((place, end) => place === r.places[end])).length;
  const rows: { at: number; pair: Pair }[] = [];
  for (const leg of legs) {
    if (placed.includes(leg)) continue;
    const named = readings.filter((r) => r.leg === leg && used.has(`${r.side} ${r.word.toLowerCase()}`));
    const most = Math.max(...named.map(fits));
    const own = named.filter((r) => fits(r) === most);
    if (own.length === 1) members.push(memberOf({ [own[0].side]: own[0] }));
    else if (named.length > 0) rows.push({ at: legs.indexOf(leg), pair: { name: leg.label, formula: `${words.bound} − ${words.solvent}`, parts: [{ bound: leg.id }], problem: `No partner was found for ${leg.label}.` } });
  }

  const position = (of: (Reading | undefined)[]) => Math.min(...of.map((r) => (r ? legs.indexOf(r.leg) : legs.length)));
  members.sort((a, b) => position([a.bound, a.solvent]) - position([b.bound, b.solvent]));
  let groups = grouped(members, (m) => m.change);
  if (groups.length === members.length) {
    // "complex_1_coul" and "complex_2_vdw": the numbers only give the parts an order.
    const parts = grouped(members.map((m) => ({ ...m, change: m.change.replace(ORDER_AFTER, GAP) })), (m) => m.change);
    if (parts.every(addable)) groups = parts;
  }
  const add = (group: Member[]) => rows.push({ at: position([group[0].bound, group[0].solvent]), pair: pairOf(group, words) });
  for (const group of groups) {
    if (addable(group)) add(group);
    else for (const member of group) add([member]);
  }
  for (const group of unclear) rows.push({ at: position(group), pair: unclearPair(group) });
  rows.sort((a, b) => a.at - b.at);
  const names = distinct(rows.map((row) => row.pair.name));
  return rows.map(({ pair }, i) => ({ ...pair, name: names[i] }));
}

/** The pair of legs that hold the parts of one path. `words` name a side that has no leg at all. */
function pairOf(group: Member[], words: Record<Side, string>): Pair {
  const whole = group.some((m) => m.bound && m.solvent);
  const restraint = (m: Member) => m.part.length > 0 && m.part.every((word) => RESTRAINTS.has(word.toLowerCase()));
  const labels = (alone: Member[]) => alone.map((m) => (m.bound ?? m.solvent)!.leg.label).join(" and ");
  const noSolvent = group.filter((m) => !m.solvent && !(whole && restraint(m)));
  const noComplex = group.filter((m) => !m.bound);
  const problems = [noSolvent.length > 0 && `No solvent leg was found for ${labels(noSolvent)}.`, noComplex.length > 0 && `No complex leg was found for ${labels(noComplex)}.`].filter(Boolean);
  const side = (name: Side): string => {
    const there = group.filter((m) => m[name]);
    const word = there[0]?.[name]?.word ?? words[name];
    return group.length > 1 && there.length > 0 ? `${word} (${there.map((m) => m.part.join("_")).join(" + ")})` : word;
  };
  return {
    name: nameOf(group.length > 1 ? group[0].change : group[0].rest),
    formula: `${side("bound")} − ${side("solvent")}`,
    parts: group.map(({ bound, solvent }) => ({ ...(bound && { bound: bound.leg.id }), ...(solvent && { solvent: solvent.leg.id }) })),
    ...(problems.length > 0 && { problem: problems.join(" ") }),
  };
}

/** Several legs that could stand for the same side: none is chosen. */
function unclearPair(group: Reading[]): Pair {
  const of = (side: Side) => group.filter((r) => r.side === side);
  return {
    name: nameOf(group[0].rest),
    formula: `${of("bound")[0].word} − ${of("solvent")[0].word}`,
    parts: group.map((r) => ({ [r.side]: r.leg.id })),
    problem: `More than one leg fits: ${group.map((r) => r.leg.label).join(", ")}.`,
  };
}

/** Names without the folders that all of them share in front or at the end, unless these say which part of the path it is. */
function distinct(names: string[]): string[] {
  const folders = names.map((name) => name.split("/"));
  const shared = (at: (of: string[]) => string | undefined): boolean => {
    const one = at(folders[0]);
    return one !== undefined && !wordsOf(one).some(isPart) && folders.every((of) => at(of) === one);
  };
  while (shared((of) => of[of.length - 1])) for (const of of folders) of.pop();
  while (shared((of) => of[0])) for (const of of folders) of.shift();
  return folders.map((of) => of.join("/"));
}

interface Result {
  leg: LegAnalysis;
  result: EstimatorSummary;
}

/** λ values closer than this are the same: a dhdl.xvg rounds them to four decimals, an .edr does not. */
const LAMBDA_ROUNDING = 5.0001e-5;

/** True when two legs begin and end at the same λ. A component that only one of them has (a restraint in the complex) is not compared. */
export function sameEnds(a: Result, b: Result): boolean {
  return a.leg.lambdaNames.every((name, i) => {
    const j = b.leg.lambdaNames.indexOf(name);
    if (j < 0) return true;
    const [x, y] = [a.result.states, b.result.states];
    return Math.abs(x[0][i] - y[0][j]) < LAMBDA_ROUNDING && Math.abs(x[x.length - 1][i] - y[y.length - 1][j]) < LAMBDA_ROUNDING;
  });
}

export const rangeOf = ({ states }: EstimatorSummary): string => `from λ = ${formatLambda(states[0])} to ${formatLambda(states[states.length - 1])}`;

/** Why there is no number. `absent`: a leg has no result of this estimator; another one may have. */
export interface NoResult {
  reason: string;
  absent?: boolean;
}

/** Complex minus solvent by one estimator, in the unit asked for, or why there is none. The errors of the legs are added in quadrature. */
export function pairResult(pair: Pair, analyses: ReadonlyMap<string, LegAnalysis>, name: EstimatorName, unit: EnergyUnit): Estimate | NoResult {
  if (pair.problem) return { reason: pair.problem };
  const terms: { estimate: Estimate; sign: 1 | -1 }[] = [];
  const temperatures = new Set<number>();
  for (const { bound, solvent } of pair.parts) {
    const found: Result[] = [];
    for (const [id, sign] of [[bound, 1], [solvent, -1]] as const) {
      if (id === undefined) continue;
      const leg = analyses.get(id);
      if (!leg) return { reason: "A leg has no result." };
      const result = summary(leg, name);
      if (!result) return { reason: `No ${name} result for ${leg.label}. ${leg.unavailable[name] ?? ""}`.trim(), absent: true };
      found.push({ leg, result });
      temperatures.add(leg.temperature);
      terms.push({ estimate: inUnit(result.total, unit, leg.temperature), sign });
    }
    if (found.length < 2) continue; // a restraint that only the complex has
    const [a, b] = found;
    if (!sameEnds(a, b)) return { reason: `${a.leg.label} runs ${rangeOf(a.result)} and ${b.leg.label} ${rangeOf(b.result)}: the two cannot be subtracted.` };
  }
  // kT is a different amount of energy at every temperature.
  if (unit === "kT" && temperatures.size > 1) return { reason: "The legs are at different temperatures: choose kJ/mol or kcal/mol to subtract them." };
  return sumLegs(terms);
}

/** Ids of the legs of a pair, those of the complex first. */
export function legsOf(pair: Pair): string[] {
  return [...pair.parts.map((part) => part.bound), ...pair.parts.map((part) => part.solvent)].filter((id) => id !== undefined);
}

/** What the legs of a pair warn about, each with the name of its leg, and temperatures that differ. */
export function pairWarnings(pair: Pair, analyses: ReadonlyMap<string, LegAnalysis>): string[] {
  const legs = legsOf(pair).flatMap((id) => analyses.get(id) ?? []);
  const temperatures = [...new Set(legs.map((leg) => leg.temperature))];
  return [
    ...(temperatures.length > 1 ? [`The legs ran at different temperatures: ${temperatures.join(" and ")} K.`] : []),
    ...legs.flatMap((leg) => leg.warnings.map((warning) => `${leg.label}: ${warning}`)),
  ];
}

/** A pair as its lines in the CSV, with a plain "-" for programs that do not know the minus sign. */
export function pairRow(pair: Pair, analyses: ReadonlyMap<string, LegAnalysis>, unit: EnergyUnit): PairRow {
  const temperatures = new Set(legsOf(pair).flatMap((id) => analyses.get(id)?.temperature ?? []));
  const estimates: PairRow["estimates"] = {};
  for (const name of ESTIMATORS) {
    const result = pairResult(pair, analyses, name, unit);
    if (!("reason" in result)) estimates[name] = result;
  }
  return { name: pair.name || pair.formula.replace("−", "-"), temperature: temperatures.size === 1 ? [...temperatures][0] : Number.NaN, estimates };
}
