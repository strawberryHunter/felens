import { sumLegs, type Estimate, type LegAnalysis } from "./analysis";
import type { EstimatorName } from "./convergence";
import { ESTIMATORS, summary } from "./figureData";
import type { PairRow } from "./format";
import { solveLinear, zeros } from "./numeric";
import { GAP, nameOf, rangeOf, sameEnds, type NoResult } from "./pairs";

/**
 * Cycle closure. ΔΔG is a difference between two ligands, so going round a cycle of pairs
 * (A to B, B to C, C to A) has to end at zero. What is left shows by how much the pairs are off.
 * Weighted least squares spreads it over them, as the maximum likelihood estimate of cinnabar
 * does (Xu, J. Chem. Inf. Model. 59, 4720 (2019)).
 */

/** The two ligands of a pair, the one at λ = 0 first. */
export interface Ends {
  /** The other folders of the name. Only pairs with the same ones belong together. */
  place: string;
  from: string;
  to: string;
}

/** What stands between two ligands and nowhere else in a name. */
const JOINT = /\s*(?:~+|[-=]*>+|→|\.{2,}|-{2,}|_{2,})\s*|[ ._-]+(?:to|vs)[ ._-]+/iu;
/** What says that a pair follows: "edge_A_B". */
const LEAD = /^(?:edge|pair|pert|perturbation|rbfe)[ ._-]+/iu;

/** The two halves of a folder name, by a joint that no ligand holds. */
function byJoint(folder: string): string[] {
  return folder.split(JOINT);
}

/** The two halves of a folder name at the middle one of the characters given: "lig_1_lig_2". */
function byMiddle(folder: string, character: string): string[] {
  const pieces = folder.split(character);
  const half = pieces.length / 2;
  return Number.isInteger(half) ? [pieces.slice(0, half).join(character), pieces.slice(half).join(character)] : [folder];
}

function endsBy(name: string, split: (folder: string) => string[]): Ends | null {
  const folders = name.split("/");
  const halves = folders.map((folder) => split(folder.replace(LEAD, "")));
  const at = halves.findIndex((half) => half.length > 1);
  if (at < 0 || halves.some((half, i) => half.length > 1 && i !== at) || halves[at].length !== 2) return null;
  const [from, to] = halves[at].map((ligand) => ligand.trim());
  if (from === "" || to === "" || from.toLowerCase() === to.toLowerCase()) return null;
  return { place: folders.length === 1 ? "" : folders.map((folder, i) => (i === at ? GAP : folder)).join("/"), from, to };
}

/**
 * The ligands in the names of pairs; null where a name does not hold two. Underscores and hyphens
 * may as well be part of a ligand's name, so they count only when the pairs then form a cycle.
 */
export function ligandsOf(names: readonly string[]): (Ends | null)[] {
  const clear = names.map((name) => endsBy(name, byJoint));
  if (clear.some((ends) => ends !== null)) return clear;
  for (const character of ["_", "-"]) {
    const ends = names.map((name) => endsBy(name, (folder) => byMiddle(folder, character)));
    if (networksOf(ends).length > 0) return ends;
  }
  return clear;
}

/** Pairs of ligands that hang together, at least some of them in a cycle. */
export interface Network {
  /** The folders these pairs share, where there are other networks beside it. */
  place: string;
  ligands: string[];
  /** `item` is the place of the pair in the list of names; `from` and `to` are places in `ligands`. */
  edges: { item: number; from: number; to: number }[];
  cycles: Cycle[];
}

export interface Cycle {
  /** The pairs in order, each with the sign that belongs to the direction it is passed in. */
  steps: { edge: number; sign: 1 | -1 }[];
}

/** Finds the networks of pairs that hold at least one cycle, by the names of the pairs. */
export function findNetworks(names: readonly string[]): Network[] {
  return networksOf(ligandsOf(names));
}

function networksOf(ends: (Ends | null)[]): Network[] {
  const networks: Network[] = [];
  const seen = new Map<string, { network: Network; at: number }>();
  const add = (network: Network, key: string, ligand: string) => {
    seen.set(key, { network, at: network.ligands.length });
    network.ligands.push(ligand);
  };
  // Pairs are taken up as soon as they touch a network, so that each network grows as a whole.
  const open = ends.flatMap((one, item) => (one ? [{ item, one, keys: [one.from, one.to].map((ligand) => `${one.place}\n${ligand}`.toLowerCase()) }] : []));
  while (open.length > 0) {
    const touching = networks.length > 0 ? open.findIndex(({ keys }) => keys.some((key) => seen.has(key))) : -1;
    const [{ item, one, keys }] = open.splice(Math.max(touching, 0), 1);
    let network = keys.map((key) => seen.get(key)?.network).find((known) => known !== undefined);
    if (!network) networks.push((network = { place: nameOf(one.place), ligands: [], edges: [], cycles: [] }));
    for (const [i, key] of keys.entries()) if (!seen.has(key)) add(network, key, i === 0 ? one.from : one.to);
    network.edges.push({ item, from: seen.get(keys[0])!.at, to: seen.get(keys[1])!.at });
  }
  for (const network of networks) {
    network.edges.sort((a, b) => a.item - b.item);
    network.cycles = shortestCycles(network);
  }
  return networks.filter((network) => network.cycles.length > 0);
}

type Step = Cycle["steps"][number];

/** For every pair the shortest cycles it is in, each cycle once. */
function shortestCycles({ ligands, edges }: Network): Cycle[] {
  const around: { step: Step; to: number }[][] = ligands.map(() => []);
  for (const [edge, { from, to }] of edges.entries()) {
    around[from].push({ step: { edge, sign: 1 }, to });
    around[to].push({ step: { edge, sign: -1 }, to: from });
  }
  const found = new Map<string, Cycle>();
  for (const [edge, { from, to }] of edges.entries()) {
    // Steps from every ligand to `from` without this pair, breadth first.
    const far = new Map([[from, 0]]);
    for (const queue = [from]; queue.length > 0; ) {
      const here = queue.shift()!;
      for (const next of around[here]) {
        if (next.step.edge === edge || far.has(next.to)) continue;
        far.set(next.to, far.get(here)! + 1);
        queue.push(next.to);
      }
    }
    const walk = (here: number, steps: Step[]): void => {
      if (here === from) {
        const key = steps.map((step) => step.edge).sort((a, b) => a - b).join();
        if (!found.has(key)) found.set(key, { steps });
        return;
      }
      for (const next of around[here]) if (next.step.edge !== edge && far.get(next.to) === far.get(here)! - 1) walk(next.to, [...steps, next.step]);
    };
    if (far.has(to)) walk(to, [{ edge, sign: 1 }]);
  }
  return [...found.values()];
}

/** "A → B → C → A" */
export function cycleName({ ligands, edges }: Network, { steps }: Cycle): string {
  const passed = steps.map(({ edge, sign }) => ligands[sign === 1 ? edges[edge].from : edges[edge].to]);
  return [...passed, passed[0]].join(" → ");
}

/** A pair of ligands, or the mean over its repeats, with what one estimator gives for it. */
export interface Change {
  name: string;
  /** Ids of its legs. */
  legs: string[];
  result: Estimate | NoResult;
}

/** Why these pairs are not changes between the same states: another temperature, or legs that stop at another λ. */
function mismatch(changes: Change[], analyses: ReadonlyMap<string, LegAnalysis>, estimator: EstimatorName): string | null {
  const alike = new Map<string, { name: string; leg: LegAnalysis }>();
  let first: { name: string; leg: LegAnalysis } | undefined;
  for (const { name, legs } of changes) {
    for (const leg of legs.flatMap((id) => analyses.get(id) ?? [])) {
      first ??= { name, leg };
      if (leg.temperature !== first.leg.temperature) return `${first.name} ran at ${first.leg.temperature} K and ${name} at ${leg.temperature} K.`;
      const result = summary(leg, estimator);
      if (!result) continue;
      const key = leg.lambdaNames.join();
      const other = alike.get(key);
      if (!other) alike.set(key, { name, leg });
      else if (other.name !== name) {
        const known = summary(other.leg, estimator)!;
        if (!sameEnds({ leg: other.leg, result: known }, { leg, result })) return `${other.name} runs ${rangeOf(known)} and ${name} ${rangeOf(result)}.`;
      }
    }
  }
  return null;
}

/**
 * The sum around every cycle of a network, and the value of every pair after closure, by one
 * estimator. `changes` holds the pairs in the order of the names the network was found in. The
 * errors of the pairs are taken as independent; a pair without a result is left out.
 */
export function closeNetwork(network: Network, changes: readonly Change[], analyses: ReadonlyMap<string, LegAnalysis>, estimator: EstimatorName): { cycles: (Estimate | NoResult)[]; adjusted: (Estimate | NoResult)[] } {
  const { edges, cycles } = network;
  const own = edges.map((edge) => changes[edge.item]);
  const problem = mismatch(own, analyses, estimator);
  if (problem) {
    const none = { reason: `The pairs cannot be added: ${problem}` };
    return { cycles: cycles.map(() => none), adjusted: edges.map(() => none) };
  }
  return {
    cycles: cycles.map(({ steps }) => {
      const terms: { estimate: Estimate; sign: 1 | -1 }[] = [];
      for (const { edge, sign } of steps) {
        const { name, result } = own[edge];
        if ("reason" in result) return { ...result, reason: `${name} has no result. ${result.reason}` };
        terms.push({ estimate: result, sign });
      }
      return sumLegs(terms);
    }),
    adjusted: leastSquares(network, own),
  };
}

/** Free energies of the ligands that fit all pairs best, each pair weighted by 1 / error², and their differences for every pair. */
function leastSquares({ ligands, edges }: Network, own: Change[]): (Estimate | NoResult)[] {
  const used = edges.flatMap(({ from, to }, i) => {
    const { name, result } = own[i];
    return "reason" in result ? [] : [{ from, to, name, ...result }];
  });
  const loose = used.find(({ dDeltaF }) => !(dDeltaF > 0 && Number.isFinite(dDeltaF)));
  if (loose) return own.map(({ result }) => ("reason" in result ? result : { reason: `Not adjusted: ${loose.name} has no error to weight it by.` }));

  // Only differences count, so one ligand of every connected piece is held at zero.
  const piece = ligands.map((_, i) => i);
  for (const { from, to } of used) {
    const [a, b] = [piece[from], piece[to]];
    for (const [i, one] of piece.entries()) if (one === b) piece[i] = a;
  }
  const free = ligands.map((_, i) => i).filter((i) => piece.indexOf(piece[i]) !== i);
  const row = ligands.map((_, i) => free.indexOf(i));
  const matrix = zeros(free.length, free.length);
  const right = free.map(() => 0);
  for (const { from, to, deltaF, dDeltaF } of used) {
    const weight = 1 / dDeltaF ** 2;
    const [a, b] = [row[from], row[to]];
    for (const [i, j, sign] of [[a, a, 1], [b, b, 1], [a, b, -1], [b, a, -1]]) if (i >= 0 && j >= 0) matrix[i][j] += sign * weight;
    if (a >= 0) right[a] -= weight * deltaF;
    if (b >= 0) right[b] += weight * deltaF;
  }
  const values = solveLinear(matrix, right);
  const difference = (of: number[], { from, to }: { from: number; to: number }) => (row[to] >= 0 ? of[row[to]] : 0) - (row[from] >= 0 ? of[row[from]] : 0);
  return edges.map((edge, i) => {
    const { result } = own[i];
    if ("reason" in result) return result;
    // The variance of a difference d is dᵀ M⁻¹ d.
    const d = free.map((ligand) => (ligand === edge.to ? 1 : ligand === edge.from ? -1 : 0));
    return { deltaF: difference(values, edge), dDeltaF: Math.sqrt(difference(solveLinear(matrix, d), edge)) };
  });
}

/** A cycle is said not to close when its sum is more than this many times its error. */
const OPEN = 3;

/** How far a sum is from zero, in errors; 0 when there is no error to tell. */
export const offBy = (sum: Estimate | NoResult): number => ("reason" in sum || !(sum.dDeltaF > 0) ? 0 : Math.abs(sum.deltaF) / sum.dDeltaF);

/** Says when a cycle does not close within its error. */
export function openCycles(sums: Partial<Record<EstimatorName, Estimate | NoResult>>): string[] {
  const open = ESTIMATORS.flatMap((name) => {
    const sum = sums[name];
    return sum && offBy(sum) > OPEN ? [`${name}: ${offBy(sum).toFixed(1)} times the error`] : [];
  });
  return open.length > 0 ? [`The cycle does not close within its error (${open.join("; ")}). At least one of its pairs is off by more than its error tells.`] : [];
}

/** A cycle or an adjusted pair as its lines in the CSV, with plain arrows. */
export function cycleRow(name: string, kind: string, temperature: number, results: Partial<Record<EstimatorName, Estimate | NoResult>>): PairRow {
  const estimates: PairRow["estimates"] = {};
  for (const estimator of ESTIMATORS) {
    const result = results[estimator];
    if (result && !("reason" in result)) estimates[estimator] = result;
  }
  return { name: name.replace(/→/g, "->"), kind, temperature, estimates };
}
