/**
 * The tables of results that the page saves as CSV, for comparing browsers (check-browsers.cjs)
 * and operating systems (compare-systems.cjs). All energies are in kT.
 */

/** Two browsers agree when no number differs by more than this, in kT. */
const LIMIT = 1e-9;

/** The numbers of a results CSV by row: "leg,estimator,kind,from,to" -> [delta_g, error]. */
function numbersOf(csv) {
  const lines = csv.trim().split("\n");
  const header = lines[0].split(",");
  const at = (column) => {
    const i = header.indexOf(column);
    if (i === -1) throw new Error(`the CSV has no column ${column}: ${lines[0]}`);
    return i;
  };
  const [g, e] = [at("delta_g"), at("error")];
  const rows = new Map();
  for (const line of lines.slice(1)) {
    const cells = line.split(",");
    rows.set(cells.slice(0, at("from_lambda")).join(","), [Number(cells[g]), Number(cells[e])]);
  }
  return rows;
}

/** Largest difference between the numbers of two CSV files, and how many numbers were compared. */
function difference(reference, other) {
  if (reference.size !== other.size) throw new Error(`${reference.size} rows against ${other.size}`);
  let largest = 0;
  let count = 0;
  for (const [key, values] of reference) {
    const theirs = other.get(key);
    if (!theirs) throw new Error(`row ${key} is missing`);
    for (const i of [0, 1]) {
      if (Number.isNaN(values[i]) && Number.isNaN(theirs[i])) continue;
      const d = Math.abs(values[i] - theirs[i]);
      count++;
      // A number on one side and none on the other is a difference without a size.
      if (Number.isNaN(d)) return { largest: Infinity, count };
      if (d > largest) largest = d;
    }
  }
  return { largest, count };
}

/**
 * Sets the results of every browser on every system against those of one of them. `systems` holds
 * for each system { name, report, csv }: the report.json and the CSV files that check-browsers.cjs
 * wrote there, the files by their name without ".csv" ("chrome-sample"). Gives per browser the
 * largest difference of every input (null = no result), and what is off as text.
 */
function compareSystems(systems, reference) {
  const fileOf = (browser, input) => `${browser.toLowerCase()}-${input}`;
  const home = systems.find((s) => s.name === reference.system);
  if (!home || !home.report.browsers.some((b) => b.name === reference.browser)) throw new Error(`There are no results of ${reference.browser} on ${reference.system} to compare with.`);
  const { inputs } = home.report;
  const expected = inputs.map((input) => {
    const csv = home.csv[fileOf(reference.browser, input)];
    if (!csv) throw new Error(`There is no result of ${reference.browser} on ${reference.system} for ${input}.`);
    return numbersOf(csv);
  });
  const rows = [];
  const failures = [];
  for (const { name, report, csv } of systems) {
    for (const browser of report.browsers) {
      const who = `${name}, ${browser.name}`;
      const largest = inputs.map((input, i) => {
        const own = csv[fileOf(browser.name, input)];
        if (!own) {
          failures.push(`${who}: no result for ${input}`);
          return null;
        }
        return difference(expected[i], numbersOf(own)).largest;
      });
      for (const problem of browser.problems) failures.push(`${who}: ${problem}`);
      largest.forEach((d, i) => {
        if (d !== null && !(d <= LIMIT)) failures.push(`${who}: ${inputs[i]} differs by ${d.toExponential(1)} kT`);
      });
      rows.push({ system: report.system, browser: browser.name, version: browser.version, largest, isReference: name === reference.system && browser.name === reference.browser });
    }
  }
  return { inputs: inputs.map((name, i) => ({ name, count: 2 * expected[i].size })), rows, failures };
}

/** The comparison as a Markdown table: one line per browser, one column per input with the count of its numbers. */
function tableOf({ inputs, rows }) {
  const cell = (d, isReference) => (isReference ? "reference" : d === null ? "no result" : d === 0 ? "0" : d.toExponential(1));
  return [
    `| system | browser | ${inputs.map(({ name, count }) => `${name} (${count})`).join(" | ")} |`,
    `|${"---|".repeat(2 + inputs.length)}`,
    ...rows.map((row) => `| ${row.system} | ${row.browser} ${row.version ?? "(not started)"} | ${row.largest.map((d) => cell(d, row.isReference)).join(" | ")} |`),
  ].join("\n");
}

module.exports = { LIMIT, numbersOf, difference, compareSystems, tableOf };
