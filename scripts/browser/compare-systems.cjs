// The results of the page on several operating systems: are the numbers the same?
//
//   node scripts/browser/compare-systems.cjs DIR [REFERENCE]
//
// DIR holds one folder per system, each written there by check-browsers.cjs --out. Every free
// energy and every error is compared with that of REFERENCE, a system and a browser (as
// "macos/Chrome", which is also the default). Prints a Markdown table with the largest difference
// in kT per browser and input, and ends with code 1 when one is above 1e-9 kT, a result is
// missing or a browser printed an error.
const fs = require("node:fs");
const path = require("node:path");
const { LIMIT, compareSystems, tableOf } = require("../lib/browserResults.cjs");

const [dir, reference = "macos/Chrome"] = process.argv.slice(2);
if (!dir) {
  console.error("usage: node scripts/browser/compare-systems.cjs DIR [REFERENCE]");
  process.exit(2);
}
const systems = fs
  .readdirSync(dir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map(({ name }) => {
    const folder = path.join(dir, name);
    const csv = {};
    for (const file of fs.readdirSync(folder)) if (file.endsWith(".csv")) csv[file.slice(0, -4)] = fs.readFileSync(path.join(folder, file), "utf8");
    return { name, report: JSON.parse(fs.readFileSync(path.join(folder, "report.json"), "utf8")), csv };
  });
const [system, browser] = reference.split("/");
const comparison = compareSystems(systems, { system, browser });
console.log(`Largest difference in kT from ${browser} on ${system}, by input (with the count of its numbers).\n`);
console.log(tableOf(comparison));
if (comparison.failures.length > 0) {
  console.log(`\n${comparison.failures.map((failure) => `- ${failure}`).join("\n")}\n\nFAILED: see the list`);
  process.exit(1);
}
console.log(`\nAll ${comparison.rows.length} browsers on ${systems.length} systems give the results, within ${LIMIT} kT.`);
