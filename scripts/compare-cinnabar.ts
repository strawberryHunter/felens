/**
 * Compares cycle closure in FELens with cinnabar.
 *
 *   1. python scripts/reference/cinnabar_ref.py example.csv networks.json    (needs cinnabar)
 *   2. npm run compare-cinnabar -- networks.json [--write validation/cinnabar.md]
 *
 * The pairs go in as names ("A~B") with a value and an error in kcal/mol, as they come out of the
 * table of the page. Checked are the sum around every cycle, that no shortest cycle through a pair
 * is missing, and value and error of every pair after closure against the maximum likelihood
 * estimate. It exits with code 1 when a cycle differs or a number is further off than the limit.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { closeNetwork, findNetworks } from "../src/lib/cycles";

/** Largest difference allowed, in kcal/mol. Measured: see validation/cinnabar.md. */
const LIMIT = 1e-9;

interface Reference {
  cinnabar: string;
  networks: {
    name: string;
    /** cinnabar was asked for cycles of up to this many pairs. */
    longest: number;
    pairs: [string, string, number, number][];
    adjusted: [number, number][];
    /** The ligands in order, |sum| in kcal/mol and |sum| / error. */
    cycles: [string[], number, number][];
  }[];
}

const args = process.argv.slice(2);
const at = args.indexOf("--write");
const report = at >= 0 ? args.splice(at, 2)[1] : undefined;
if (args.length !== 1 || (at >= 0 && !report)) throw new Error("Usage: npm run compare-cinnabar -- networks.json [--write report.md]");
const reference = JSON.parse(readFileSync(args[0], "utf8")) as Reference;

const problems: string[] = [];
const rows = reference.networks.map(({ name, longest, pairs, adjusted, cycles }) => {
  const worst = { sum: 0, value: 0, error: 0 };
  const found = findNetworks(pairs.map(([a, b]) => `${a}~${b}`));
  if (found.length !== 1 || found[0].edges.length !== pairs.length) throw new Error(`${name}: expected one network of ${pairs.length} pairs, got ${found.length}.`);
  const [network] = found;
  const changes = pairs.map(([a, b, deltaF, dDeltaF]) => ({ name: `${a}~${b}`, legs: [], result: { deltaF, dDeltaF } }));
  const closed = closeNetwork(network, changes, new Map(), "MBAR");

  const pairOf = new Map(pairs.flatMap(([a, b], i) => [[`${a} ${b}`, i], [`${b} ${a}`, i]] as [string, number][]));
  const keyOf = (items: number[]) => items.sort((a, b) => a - b).join();
  const theirs = new Map(cycles.map(([ligands, sum, z]) => [keyOf(ligands.map((ligand, i) => pairOf.get(`${ligand} ${ligands[(i + 1) % ligands.length]}`)!)), { sum, z }]));
  const ours = new Set<string>();
  for (const [i, cycle] of network.cycles.entries()) {
    const key = keyOf(cycle.steps.map((step) => network.edges[step.edge].item));
    ours.add(key);
    const sum = closed.cycles[i];
    const theirSum = theirs.get(key);
    if ("reason" in sum) problems.push(`${name}: ${sum.reason}`);
    else if (theirSum) worst.sum = Math.max(worst.sum, Math.abs(Math.abs(sum.deltaF) - theirSum.sum), Math.abs(sum.dDeltaF - theirSum.sum / theirSum.z));
    else problems.push(`${name}: cinnabar has no cycle of the pairs ${key}${cycle.steps.length > longest ? " (longer than asked for)" : ""}`);
  }
  // Of the cycles of cinnabar, those that are the shortest for one of their pairs have to be here, and no others.
  const shortest = pairs.map((_, i) => Math.min(...[...theirs.keys()].map((key) => key.split(",")).filter((key) => key.includes(String(i))).map((key) => key.length)));
  const expected = [...theirs.keys()].filter((key) => key.split(",").some((i) => shortest[Number(i)] === key.split(",").length));
  if (expected.length !== ours.size || expected.some((key) => !ours.has(key))) problems.push(`${name}: ${ours.size} cycles, ${expected.length} expected`);

  for (const [i, { item }] of network.edges.entries()) {
    const mine = closed.adjusted[i];
    if ("reason" in mine) {
      problems.push(`${name}: ${mine.reason}`);
      continue;
    }
    worst.value = Math.max(worst.value, Math.abs(mine.deltaF - adjusted[item][0]));
    worst.error = Math.max(worst.error, Math.abs(mine.dDeltaF - adjusted[item][1]));
  }
  if (!(Math.max(worst.sum, worst.value, worst.error) < LIMIT)) problems.push(`${name}: off by ${JSON.stringify(worst)}`);
  return { name, ligands: network.ligands.length, pairs: pairs.length, cycles: ours.size, all: theirs.size, longest, ...worst };
});

const random = rows.slice(1);
const sum = (key: "pairs" | "cycles" | "all") => random.reduce((total, row) => total + row[key], 0);
const most = (key: "sum" | "value" | "error") => Math.max(...random.map((row) => row[key]));
const line = (cells: (string | number)[]) => `| ${cells.join(" | ")} |`;
const text = [
  "# Cycle closure compared with cinnabar",
  "",
  `cinnabar ${reference.cinnabar}; written by \`npm run compare-cinnabar\`. Largest absolute differences, in kcal/mol.`,
  "",
  line(["networks", "pairs", "cycles listed by FELens", "all cycles in cinnabar", "sum around a cycle and its error", "ΔΔG after closure", "its error"]),
  "|---|---|---|---|---|---|---|",
  line([`the example of cinnabar (${rows[0].ligands} ligands)`, rows[0].pairs, rows[0].cycles, `${rows[0].all} (up to ${rows[0].longest} pairs)`, rows[0].sum.toExponential(1), rows[0].value.toExponential(1), rows[0].error.toExponential(1)]),
  line([`${random.length} random networks (4 to 12 ligands)`, sum("pairs"), sum("cycles"), sum("all"), most("sum").toExponential(1), most("value").toExponential(1), most("error").toExponential(1)]),
  "",
  "FELens lists the cycles that are the shortest for at least one of their pairs; in every network these are the ones among the cycles of cinnabar for which that holds.",
  "",
  problems.length === 0 ? "No difference above the limit." : `${problems.length} problems:\n\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
  "",
].join("\n");
console.log(text);
if (report) writeFileSync(report, text);
if (problems.length > 0) process.exitCode = 1;
