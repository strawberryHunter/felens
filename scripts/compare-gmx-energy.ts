/**
 * Compares the FELens reader for GROMACS energy files (.edr) with GROMACS itself.
 *
 *   1. python3 scripts/reference/make_edr_runs.py --gmx /path/to/gmx --out RUNS      (runs GROMACS)
 *   2. python scripts/reference/gmx_energy_ref.py RUNS RUNS/alchemlyb.json           (needs alchemlyb)
 *   3. npm run compare-gmx-energy -- RUNS [RUNS2 ...] [--write validation/gmx-energy-edr.md]
 *
 * No public data set holds .edr files with free-energy data, and alchemlyb cannot read an .edr.
 * Step 1 therefore runs small free-energy simulations that keep their dH/dλ data in the .edr,
 * and lets `gmx energy -odh` write the dhdl.xvg that GROMACS extracts from each. Step 2 lets
 * alchemlyb work on those tables. This script reads the .edr files with FELens and checks:
 *   - the samples and columns are those of the table, and every stored value, rounded to the
 *     digits `gmx energy` prints (%.8g, the time %.4f), is the printed number;
 *   - the table FELens builds from those rounded values (temperature in K, λ names, states,
 *     energies in kT) is bit for bit what its dhdl.xvg reader gives for the GROMACS table;
 *   - ΔG by TI, BAR and MBAR from the .edr agrees with alchemlyb on the GROMACS tables, on all
 *     rows and on thinned rows (the .edr holds 4-byte floats, the table their eight digits, so
 *     the two are not expected to be identical);
 *   - an .edr without values (histograms, or no free-energy data) is refused with a reason.
 * It exits with code 1 when a value differs or a ΔG is further off than the limit below.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AnalysisOptions, LegAnalysis, SourceFile } from "../src/lib/analysis";
import type { EstimatorName } from "../src/lib/convergence";
import { parseGmxDhdl } from "../src/lib/gmxDhdl";
import { alchemFromEdr, readEdrFreeEnergy, type EdrFreeEnergy } from "../src/lib/gmxEdr";
import { Session } from "../src/lib/session";
import type { AlchemData } from "../src/lib/types";
import { printed4f, printed8 } from "./lib/printed";

/**
 * Largest difference allowed between ΔG (or its error) from the .edr and from alchemlyb on the
 * GROMACS table, in kT, relative to max(1, |value|). The table holds eight digits of every
 * value, the .edr the 4-byte float itself, so the inputs differ by up to 5e-8 of a value.
 * Measured on the runs of make_edr_runs.py: 5e-8 kT at most.
 */
const ESTIMATE_LIMIT = 1e-6;
const ESTIMATORS: EstimatorName[] = ["TI", "BAR", "MBAR"];

interface Reference {
  gromacs: string;
  alchemlyb: string;
  pymbar: string;
  legs: Record<string, ReferenceLeg>;
}
/** ΔG and its error in kT; null where alchemlyb gives no number. */
type Total = { delta_f: number | null; d_delta_f: number | null } | { error: string };
interface ReferencePart {
  kept_dhdl?: number[];
  kept_unk?: number[];
  TI?: Total;
  BAR?: Total;
  MBAR?: Total;
}
interface ReferenceLeg {
  files: string[];
  temperature: number;
  all: ReferencePart;
  thinned: ReferencePart;
}

const args = process.argv.slice(2);
const writeAt = args.indexOf("--write");
const reportPath = writeAt >= 0 ? args[writeAt + 1] : null;
const roots = args.filter((arg, i) => arg !== "--write" && (writeAt < 0 || i !== writeAt + 1));
if (roots.length === 0) {
  console.error("usage: npm run compare-gmx-energy -- RUNS [RUNS2 ...] [--write REPORT.md]");
  process.exit(2);
}

const sci = (x: number) => (x === 0 ? "0" : x.toExponential(1));
const dirs = (path: string) => readdirSync(path).sort().filter((name) => !name.startsWith("_") && statSync(join(path, name)).isDirectory());

/** The data of an .edr with every number rounded as `gmx energy -odh` prints it. */
function asPrinted(edr: EdrFreeEnergy): EdrFreeEnergy {
  return {
    ...edr,
    lambda: edr.lambda.map(printed4f),
    time: edr.time.map(printed4f),
    columns: edr.columns.map((col) => ({ ...col, lambda: col.lambda.map(printed4f), values: col.values.map((v) => (col.kind === "state" ? Math.trunc(v) : printed8(v))) })),
  };
}

/** How many numbers of two tables were compared and how many are not the same bits. */
function tableDifference(a: AlchemData, b: AlchemData): { compared: number; different: number; shape: string | null } {
  const shape =
    a.temperature !== b.temperature
      ? `temperature ${a.temperature} K and ${b.temperature} K`
      : a.lambdaNames.join() !== b.lambdaNames.join()
        ? `λ names ${a.lambdaNames.join()} and ${b.lambdaNames.join()}`
        : JSON.stringify(a.sampledStates) !== JSON.stringify(b.sampledStates)
          ? `states ${JSON.stringify(a.sampledStates)} and ${JSON.stringify(b.sampledStates)}`
          : JSON.stringify(a.evalStates) !== JSON.stringify(b.evalStates)
            ? "the states of the ΔH columns"
            : a.time.length !== b.time.length || a.dhdl.length !== b.dhdl.length || a.uNk.length !== b.uNk.length
              ? `${a.time.length} rows, ${a.dhdl.length} dH/dλ and ${a.uNk.length} ΔH columns against ${b.time.length}, ${b.dhdl.length} and ${b.uNk.length}`
              : null;
  if (shape) return { compared: 0, different: 0, shape };
  let compared = 0;
  let different = 0;
  const pair = (x: ArrayLike<number>, y: ArrayLike<number>) => {
    for (let i = 0; i < x.length; i++) {
      compared++;
      if (!Object.is(x[i], y[i])) different++;
    }
  };
  pair(a.time, b.time);
  pair(a.stateIndex, b.stateIndex);
  a.dhdl.forEach((column, c) => pair(column, b.dhdl[c]));
  a.uNk.forEach((column, c) => pair(column, b.uNk[c]));
  return { compared, different, shape: null };
}

const lines: string[] = [];
const say = (line = "") => {
  lines.push(line);
  console.log(line);
};
let failures = 0;
const fail = (what: string) => {
  failures++;
  console.error(`FAIL ${what}`);
};

interface FileRow {
  where: string;
  samples: number;
  columns: string;
  values: number;
  notPrinted: number;
  tableNumbers: number;
  tableDifferent: number;
}
interface RefusedRow {
  where: string;
  reason: string;
}
interface LegRow {
  where: string;
  windows: number;
  rows: number;
  cells: Record<string, string>;
}
const fileRows: FileRow[] = [];
const refusedRows: RefusedRow[] = [];
const legRows: LegRow[] = [];
const versions: string[] = [];
let worstEstimate = 0;
let keptSame = 0;
let keptCompared = 0;

for (const root of roots) {
  const versionFile = join(root, "gromacs-version.txt");
  const gromacs = existsSync(versionFile) ? readFileSync(versionFile, "utf8").trim() : "unknown";
  const referencePath = join(root, "alchemlyb.json");
  const reference: Reference | null = existsSync(referencePath) ? (JSON.parse(readFileSync(referencePath, "utf8")) as Reference) : null;
  versions.push(`GROMACS ${gromacs}${reference ? ` (tables read by alchemlyb ${reference.alchemlyb}, pymbar ${reference.pymbar})` : " (no alchemlyb reference)"}`);

  for (const set of dirs(root)) {
    const edrSources: SourceFile[] = [];
    for (const window of dirs(join(root, set))) {
      const folder = join(root, set, window);
      for (const name of readdirSync(folder).sort()) {
        if (!name.endsWith(".edr")) continue;
        const where = `${gromacs} · ${set}/${window}/${name}`;
        const bytes = new Uint8Array(readFileSync(join(folder, name)));
        let edr: EdrFreeEnergy;
        try {
          edr = readEdrFreeEnergy(bytes);
        } catch (error) {
          refusedRows.push({ where, reason: error instanceof Error ? error.message : String(error) });
          continue;
        }
        edrSources.push({ name, path: `${set}/${window}/${name}`, text: "", bytes });
        const tablePath = join(folder, name.replace(/^ener/, "dhdl").replace(/\.edr$/, ".xvg"));
        if (!existsSync(tablePath)) {
          fail(`${where}: no table written by gmx energy -odh next to it`);
          continue;
        }
        const text = readFileSync(tablePath, "utf8");
        const table = text
          .split("\n")
          .filter((line) => line.trim() !== "" && !line.startsWith("#") && !line.startsWith("@"))
          .map((line) => line.trim().split(/\s+/).map(Number));
        const row: FileRow = { where, samples: edr.time.length, columns: summary(edr), values: 0, notPrinted: 0, tableNumbers: 0, tableDifferent: 0 };
        if (table.length !== edr.time.length || table[0].length !== edr.columns.length + 1) {
          fail(`${where}: ${edr.time.length} samples of ${edr.columns.length + 1} columns in the .edr, ${table.length} rows of ${table[0].length} columns in the table`);
        } else {
          const printed = asPrinted(edr);
          for (let i = 0; i < table.length; i++) {
            row.values++;
            if (printed.time[i] !== table[i][0]) row.notPrinted++;
            for (const [c, col] of printed.columns.entries()) {
              row.values++;
              if (col.values[i] !== table[i][c + 1]) row.notPrinted++;
            }
          }
          if (row.notPrinted > 0) fail(`${where}: ${row.notPrinted} of ${row.values} values are not the numbers gmx energy printed`);
          const difference = tableDifference(alchemFromEdr(printed), parseGmxDhdl(text));
          if (difference.shape) fail(`${where}: the table built from the .edr differs from the one read from the GROMACS table: ${difference.shape}`);
          row.tableNumbers = difference.compared;
          row.tableDifferent = difference.different;
          if (difference.different > 0) fail(`${where}: ${difference.different} of ${difference.compared} numbers of the table differ`);
        }
        fileRows.push(row);
      }
    }

    // ΔG of the leg: FELens on the .edr files against alchemlyb on the GROMACS tables.
    const referenceLeg = reference?.legs[set];
    if (edrSources.length === 0 || !referenceLeg) continue;
    const session = new Session();
    const loaded = session.load(edrSources, false);
    if (loaded.legs.length !== 1) continue;
    const cells: Record<string, string> = {};
    let rows = 0;
    let compared = false;
    for (const [label, options] of [
      ["all", { thin: false, removeBurnin: false }],
      ["thinned", { thin: true, removeBurnin: false }],
    ] as [("all" | "thinned"), AnalysisOptions][]) {
      const analysis: LegAnalysis = session.analyze(loaded.legs[0].id, options);
      rows = analysis.files.reduce((n, f) => n + f.rows, 0);
      // A single window has no ΔG; alchemlyb then reports the first and last listed state, FELens the sampled ones.
      const states = new Set(analysis.files.map((f) => JSON.stringify(f.lambda)));
      if (states.size < 2 && analysis.files.every((f) => f.sampledStates < 2)) break;
      compared = true;
      const part = referenceLeg[label];
      if (label === "thinned") {
        for (const [kind, kept] of [["dhdl", part.kept_dhdl], ["uNk", part.kept_unk]] as ["dhdl" | "uNk", number[] | undefined][]) {
          if (!kept) continue;
          for (const file of analysis.files) {
            const at = referenceLeg.files.indexOf(file.path.split("/").slice(1).join("/").replace(/ener([^/]*)\.edr$/, "dhdl$1.xvg"));
            const mine = file[kind]?.kept;
            if (at < 0 || mine === undefined) continue;
            keptCompared++;
            if (mine === kept[at]) keptSame++;
          }
        }
      }
      for (const name of ESTIMATORS) {
        const theirs = part[name];
        const mine = name === "TI" ? analysis.ti : name === "BAR" ? analysis.bar : analysis.mbar;
        const key = `${name} ${label}`;
        if (!theirs && !mine) cells[key] = "no data";
        else if (!theirs || "error" in theirs) cells[key] = mine ? "alchemlyb failed" : "both refuse";
        else if (theirs.delta_f === null) cells[key] = "alchemlyb gives no number";
        else if (!mine) {
          cells[key] = `FELens: ${analysis.unavailable[name] ?? "no result"}`;
          fail(`${gromacs} · ${set}: ${name} (${label}) has a reference but no FELens result`);
        } else {
          const dF = Math.abs(mine.total.deltaF - theirs.delta_f) / Math.max(1, Math.abs(theirs.delta_f));
          // An error that is not a number on both sides (BAR between states without overlap) counts as the same.
          const dE = theirs.d_delta_f === null ? (Number.isFinite(mine.total.dDeltaF) ? Infinity : 0) : Math.abs(mine.total.dDeltaF - theirs.d_delta_f) / Math.max(1, Math.abs(theirs.d_delta_f));
          cells[key] = `${sci(dF)} / ${theirs.d_delta_f === null && dE === 0 ? "both not a number" : sci(dE)}`;
          // The thinned rows can differ where the eight digits move a statistical inefficiency across a whole number.
          const sameRows = label === "all" || keptCompared === keptSame;
          if (sameRows) worstEstimate = Math.max(worstEstimate, dF, dE);
          if (sameRows && (dF > ESTIMATE_LIMIT || dE > ESTIMATE_LIMIT)) fail(`${gromacs} · ${set}: ${name} (${label}) differs by ${sci(dF)} / ${sci(dE)} kT`);
        }
      }
    }
    if (compared) legRows.push({ where: `${gromacs} · ${set}`, windows: edrSources.length, rows, cells });
  }
}

function summary(edr: EdrFreeEnergy): string {
  const n = (kind: string) => edr.columns.filter((col) => col.kind === kind).length;
  const parts: string[] = [];
  if (n("state")) parts.push("state");
  if (n("energy")) parts.push("energy");
  if (n("dhdl")) parts.push(`${n("dhdl")} dH/dλ`);
  if (n("deltaH")) parts.push(`${n("deltaH")} ΔH`);
  if (n("pV")) parts.push("pV");
  return parts.join(", ");
}

say("Reference: `gmx energy -odh` of the GROMACS version that made each run. Energies in the files are kJ/mol; the estimator differences are in kT at 300 K, relative to max(1, |value|).");
say();
for (const version of versions) say(`- ${version}`);
say();
say('Reading. "As printed" compares every stored value of the .edr, rounded to the digits gmx energy prints (%.8g, the time %.4f), with the number in the table GROMACS wrote. "Table" compares what FELens builds from those rounded values (times in ps, state of every sample, dH/dλ and reduced potentials in kT) with what its dhdl.xvg reader gives for the GROMACS table, bit for bit.');
say();
say("| GROMACS · file | samples | columns | values as printed | differ | table numbers | differ |");
say("|---|---|---|---|---|---|---|");
for (const row of fileRows) say(`| ${row.where} | ${row.samples} | ${row.columns} | ${row.values} | ${row.notPrinted} | ${row.tableNumbers} | ${row.tableDifferent} |`);
say();
const values = fileRows.reduce((n, row) => n + row.values, 0);
const notPrinted = fileRows.reduce((n, row) => n + row.notPrinted, 0);
const tableNumbers = fileRows.reduce((n, row) => n + row.tableNumbers, 0);
const tableDifferent = fileRows.reduce((n, row) => n + row.tableDifferent, 0);
say(`Total: ${fileRows.length} files, ${values} values compared with the printed numbers, ${notPrinted} differ; ${tableNumbers} numbers of the tables compared, ${tableDifferent} not bit-identical.`);
say();
say(`Energy files without values to read (${refusedRows.length}), with what FELens says:`);
say();
say("| GROMACS · file | FELens |");
say("|---|---|");
for (const row of refusedRows) say(`| ${row.where} | ${row.reason} |`);
say();
say(`ΔG from the first to the last state: FELens on the .edr files against alchemlyb on the tables GROMACS wrote from them. The cells give the difference of ΔG / of its error (for BAR the errors of the steps added in quadrature). The .edr holds 4-byte floats and the table their eight digits, so the two inputs differ in the eighth digit; the limit is ${sci(ESTIMATE_LIMIT)}.`);
say();
say(`| GROMACS · leg | files | rows | ${ESTIMATORS.map((name) => `${name}, all rows`).join(" | ")} | ${ESTIMATORS.map((name) => `${name}, thinned`).join(" | ")} |`);
say(`|---|---|---|${"---|".repeat(2 * ESTIMATORS.length)}`);
for (const row of legRows) {
  say(`| ${row.where} | ${row.windows} | ${row.rows} | ${ESTIMATORS.map((name) => row.cells[`${name} all`] ?? "").join(" | ")} | ${ESTIMATORS.map((name) => row.cells[`${name} thinned`] ?? "").join(" | ")} |`);
}
say();
say(`Thinning keeps the same number of rows as alchemlyb in ${keptSame} of ${keptCompared} tables. Largest ΔG difference: ${sci(worstEstimate)} kT.`);
say();
say(failures === 0 ? "No difference above the limits." : `${failures} ${failures === 1 ? "difference" : "differences"} above the limits.`);

if (reportPath) {
  writeFileSync(reportPath, `# FELens .edr reader against gmx energy\n\n${lines.join("\n")}\n`);
  console.log(`\nwrote ${reportPath}`);
}
process.exit(failures === 0 ? 0 : 1);
