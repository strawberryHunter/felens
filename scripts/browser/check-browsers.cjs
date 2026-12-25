// The same inputs in Chrome, Firefox and WebKit (the engine of Safari): does the page work in each,
// and does it give the same numbers?
//
//   node scripts/browser/check-browsers.cjs ADDRESS [EXTRA_FOLDER ...] [--out DIR]
//
// ADDRESS is the page (https://strawberryhunter.github.io/felens/ or a local `npx vite preview`).
// In every browser it opens the benzene sample of the page and drops three folders of the test
// fixtures (GROMACS dhdl.xvg, GROMACS .edr, AMBER output) and every EXTRA_FOLDER, downloads the
// table of results as CSV in kT and compares the numbers with those of Chrome. For the sample it
// also exports a figure as SVG and as PNG. With --out the CSV files are kept.
// Needs playwright-core (npm install --no-save playwright-core), an installed Chrome, and the
// Firefox and WebKit builds of Playwright (npx playwright install firefox webkit).
// No window is opened and the pointer is not used.
// PLAYWRIGHT_CORE=/path/to/playwright-core picks one installation where several are in reach.
const fs = require("node:fs");
const path = require("node:path");

let playwright;
try {
  playwright = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
} catch (error) {
  console.error(`playwright-core cannot be loaded (${error.code || error.message}). Install it with: npm install --no-save playwright-core`);
  process.exit(2);
}

const args = process.argv.slice(2);
let outDir = null;
const outAt = args.indexOf("--out");
if (outAt !== -1) {
  outDir = args[outAt + 1];
  if (!outDir) throw new Error("--out needs a folder");
  args.splice(outAt, 2);
  fs.mkdirSync(outDir, { recursive: true });
}
const [address, ...extra] = args;
if (!address) {
  console.error("usage: node scripts/browser/check-browsers.cjs ADDRESS [EXTRA_FOLDER ...] [--out DIR]");
  process.exit(2);
}

const fixtures = path.resolve(__dirname, "../../src/lib/__fixtures__");
/** What is opened in every browser: the sample of the page (folder null) or a folder that is dropped. */
const inputs = [
  { name: "sample", folder: null },
  { name: "gromacs-xvg", folder: path.join(fixtures, "benzene-coulomb") },
  { name: "gromacs-edr", folder: path.join(fixtures, "gmx-edr", "npt") },
  { name: "amber", folder: path.join(fixtures, "amber-bace-decharge") },
  ...extra.map((folder) => ({ name: path.basename(path.resolve(folder)), folder: path.resolve(folder) })),
];

const browsers = [
  { name: "Chrome", start: () => playwright.chromium.launch({ channel: "chrome", headless: true }) },
  { name: "Firefox", start: () => playwright.firefox.launch({ headless: true }) },
  { name: "WebKit", start: () => playwright.webkit.launch({ headless: true }) },
];

function filesBelow(folder) {
  const found = [];
  for (const name of fs.readdirSync(folder).sort()) {
    const full = path.join(folder, name);
    if (fs.statSync(full).isDirectory()) found.push(...filesBelow(full));
    else found.push(full);
  }
  return found;
}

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

const settled = (page) =>
  page.waitForFunction(
    // Results are there, and nothing pulses, shows the settings before or is still computed.
    () => document.querySelector("table") !== null && !document.querySelector(".animate-pulse") && !document.querySelector(".opacity-50") && !document.body.innerText.includes("Computing…"),
    null,
    { timeout: 300000 },
  );

async function saved(page, click) {
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), click()]);
  const file = await download.path();
  return { name: download.suggestedFilename(), bytes: fs.readFileSync(file) };
}

async function runIn(browserSpec) {
  const report = { browser: browserSpec.name, version: null, csv: {}, notes: [], problems: [] };
  let browser;
  try {
    browser = await browserSpec.start();
  } catch (error) {
    report.problems.push(`could not start: ${String(error.message || error).split("\n")[0]}`);
    return report;
  }
  report.version = browser.version();
  try {
    for (const input of inputs) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
      const page = await context.newPage();
      page.on("pageerror", (e) => report.problems.push(`${input.name}: pageerror ${String(e).slice(0, 200)}`));
      page.on("console", (m) => {
        if (m.type() !== "error" && m.type() !== "warning") return;
        // Firefox prints this notice whenever a gzip file goes through DecompressionStream, also on an
        // empty page that does nothing else. It is shown as a note; every other warning is a problem.
        if (browserSpec.name === "Firefox" && m.text().includes("The execution of microtasks on this page was reordered")) {
          report.notes.push(`${input.name}: Firefox notice while unpacking gzip ("microtasks ... reordered"), not an error of the page`);
        } else {
          report.problems.push(`${input.name}: console ${m.type()} ${m.text().slice(0, 200)}`);
        }
      });
      try {
        await page.goto(address);
        await page.waitForSelector("h1");
        if (input.folder === null) {
          await page.getByRole("button", { name: "Open the benzene sample" }).click();
        } else {
          try {
            await page.locator("input[webkitdirectory]").setInputFiles(input.folder);
          } catch (error) {
            // A browser that takes no folder here gets the files one by one.
            report.notes.push(`${input.name}: folder not taken (${String(error.message || error).split("\n")[0].slice(0, 80)}), files given one by one`);
            await page.locator('input[type="file"][multiple]').setInputFiles(filesBelow(input.folder));
          }
        }
        await settled(page);
        await page.getByRole("radio", { name: "kT", exact: true }).click();
        await settled(page);
        const csv = await saved(page, () => page.getByRole("button", { name: "CSV", exact: true }).first().click());
        report.csv[input.name] = csv.bytes.toString("utf8");
        if (outDir) fs.writeFileSync(path.join(outDir, `${browserSpec.name.toLowerCase()}-${input.name}.csv`), csv.bytes);
        if (input.folder === null) {
          const card = page.locator("div.rounded-2xl", { has: page.locator('svg[aria-label="Overlap between states"]') }).last();
          const svg = await saved(page, () => card.getByRole("button", { name: "SVG" }).click());
          const png = await saved(page, () => card.getByRole("button", { name: "PNG" }).click());
          if (!svg.bytes.toString("utf8").includes("<svg")) report.problems.push(`${input.name}: the exported SVG holds no <svg`);
          if (!(png.bytes[0] === 0x89 && png.bytes.toString("latin1", 1, 4) === "PNG")) report.problems.push(`${input.name}: the exported PNG is not a PNG`);
          report.notes.push(`figure export: ${svg.name} ${svg.bytes.length} bytes, ${png.name} ${png.bytes.length} bytes`);
        }
      } catch (error) {
        report.problems.push(`${input.name}: ${String(error.message || error).split("\n")[0].slice(0, 200)}`);
      }
      await context.close();
    }
  } finally {
    await browser.close().catch(() => {});
  }
  return report;
}

(async () => {
  const reports = [];
  for (const spec of browsers) reports.push(await runIn(spec));
  const reference = reports[0];
  let failed = false;
  for (const r of reports) {
    console.log(`${r.browser} ${r.version ?? "(not started)"}`);
    for (const note of r.notes) console.log(`   ${note}`);
    for (const input of inputs) {
      const csv = r.csv[input.name];
      if (!csv) {
        console.log(`   ${input.name}: NO RESULT`);
        failed = true;
        continue;
      }
      const rows = numbersOf(csv);
      if (r === reference || !reference.csv[input.name]) {
        console.log(`   ${input.name}: ${rows.size} rows of results`);
      } else {
        const d = difference(numbersOf(reference.csv[input.name]), rows);
        console.log(`   ${input.name}: ${rows.size} rows, ${d.count} numbers against ${reference.browser}, largest difference ${d.largest.toExponential(1)} kT`);
        if (!(d.largest <= 1e-9)) failed = true;
      }
    }
    if (r.problems.length) {
      failed = true;
      for (const p of r.problems) console.log(`   PROBLEM ${p}`);
    } else {
      console.log("   no errors or warnings in the console");
    }
  }
  if (failed) {
    console.log("FAILED: see above");
    process.exit(1);
  }
  console.log("All three browsers give the results, within 1e-9 kT of Chrome.");
})().catch((error) => {
  console.error("FAILED", error);
  process.exit(1);
});
