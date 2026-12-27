// The same inputs in Chrome, Firefox and WebKit (the engine of Safari): does the page work in each,
// and does it give the same numbers?
//
//   node scripts/browser/check-browsers.cjs ADDRESS [EXTRA_FOLDER ...] [--out DIR] [--browsers LIST]
//
// ADDRESS is the page (https://strawberryhunter.github.io/felens/ or a local `npx vite preview`).
// In every browser it opens the benzene sample of the page and, with the button "Open folder", three
// folders of the test fixtures (GROMACS dhdl.xvg, GROMACS .edr, AMBER output) and every EXTRA_FOLDER,
// downloads the table of results as CSV in kT and compares the numbers with those of Chrome. For the
// sample it also exports a figure as SVG and as PNG. In Chrome and Edge the three folders are also
// dropped on the page, which has to give the same table (the other two cannot be told to do that).
// With --out the CSV files are kept, with a picture of the page per browser (fonts differ between
// systems) and a report.json that names the system and the browsers; compare-systems.cjs compares
// such folders. --browsers takes names out of Chrome, Edge, Firefox and WebKit ("Chrome,Edge");
// without it Edge is left out.
// Needs playwright-core (npm install --no-save playwright-core), an installed Chrome, and the
// Firefox and WebKit builds of Playwright (npx playwright install firefox webkit).
// No window is opened and the pointer is not used.
// PLAYWRIGHT_CORE=/path/to/playwright-core picks one installation where several are in reach.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { LIMIT, numbersOf, difference } = require("../lib/browserResults.cjs");

let playwright;
try {
  playwright = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
} catch (error) {
  console.error(`playwright-core cannot be loaded (${error.code || error.message}). Install it with: npm install --no-save playwright-core`);
  process.exit(2);
}

const args = process.argv.slice(2);
/** Takes "--name value" out of the arguments; null when it is not there. */
function option(name) {
  const at = args.indexOf(name);
  if (at === -1) return null;
  const [, value] = args.splice(at, 2);
  if (!value) throw new Error(`${name} needs a value`);
  return value;
}
const outDir = option("--out");
const wanted = (option("--browsers") ?? "Chrome,Firefox,WebKit").split(",");
if (outDir) fs.mkdirSync(outDir, { recursive: true });
const [address, ...extra] = args;
if (!address) {
  console.error("usage: node scripts/browser/check-browsers.cjs ADDRESS [EXTRA_FOLDER ...] [--out DIR] [--browsers LIST]");
  process.exit(2);
}

const fixtures = path.resolve(__dirname, "../../src/lib/__fixtures__");
/** What is opened in every browser: the sample of the page (folder null) or a folder that is dropped. */
const inputs = [
  { name: "sample", folder: null },
  { name: "gromacs-xvg", folder: path.join(fixtures, "benzene-coulomb"), drop: true },
  { name: "gromacs-edr", folder: path.join(fixtures, "gmx-edr", "npt"), drop: true },
  { name: "amber", folder: path.join(fixtures, "amber-bace-decharge"), drop: true },
  ...extra.map((folder) => ({ name: path.basename(path.resolve(folder)), folder: path.resolve(folder) })),
];

const known = [
  { name: "Chrome", start: () => playwright.chromium.launch({ channel: "chrome", headless: true }), canDrop: true },
  { name: "Edge", start: () => playwright.chromium.launch({ channel: "msedge", headless: true }), canDrop: true },
  { name: "Firefox", start: () => playwright.firefox.launch({ headless: true }) },
  { name: "WebKit", start: () => playwright.webkit.launch({ headless: true }) },
];
const browsers = wanted.map((name) => {
  const browser = known.find((b) => b.name === name);
  if (!browser) throw new Error(`--browsers: "${name}" is none of ${known.map((b) => b.name).join(", ")}`);
  return browser;
});

/** The operating system by the name its users know, and the kind of processor. */
function systemName() {
  if (process.platform === "darwin") return `macOS ${execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).trim()} (${os.arch()})`;
  if (process.platform === "linux") return `${/^PRETTY_NAME="?([^"\n]+)/m.exec(fs.readFileSync("/etc/os-release", "utf8"))?.[1] ?? "Linux"} (${os.arch()})`;
  return `${os.version()} (${os.arch()})`;
}

function filesBelow(folder) {
  const found = [];
  for (const name of fs.readdirSync(folder).sort()) {
    const full = path.join(folder, name);
    if (fs.statSync(full).isDirectory()) found.push(...filesBelow(full));
    else found.push(full);
  }
  return found;
}

const settled = (page, timeout) =>
  page.waitForFunction(
    // Results are there, and nothing pulses, shows the settings before or is still computed.
    () => document.querySelector("table") !== null && !document.querySelector(".animate-pulse") && !document.querySelector(".opacity-50") && !document.body.innerText.includes("Computing…"),
    null,
    { timeout },
  );

async function saved(page, click) {
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 60000 }), click()]);
  const file = await download.path();
  return { name: download.suggestedFilename(), bytes: fs.readFileSync(file) };
}

/** The table of results of the open page as CSV, in kT. `timeout` in ms. */
async function resultsOf(page, timeout) {
  await settled(page, timeout);
  await page.getByRole("radio", { name: "kT", exact: true }).click();
  await settled(page, timeout);
  return (await saved(page, () => page.getByRole("button", { name: "CSV", exact: true }).first().click())).bytes;
}

/**
 * Drops a folder on the page as the file manager does, without the pointer. It is a quick drop: the
 * page sees the folder come in at the edge, and the next thing is the release in the middle.
 */
async function dropFolder(page, folder) {
  const session = await page.context().newCDPSession(page);
  const data = { items: [], files: [folder], dragOperationsMask: 1 }; // 1 = copy
  const send = (type, x, y) => session.send("Input.dispatchDragEvent", { type, x, y, data });
  await send("dragEnter", 40, 300);
  await send("dragOver", 40, 300);
  await send("drop", 720, 450);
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
        const csv = await resultsOf(page, 300000);
        report.csv[input.name] = csv.toString("utf8");
        if (outDir) fs.writeFileSync(path.join(outDir, `${browserSpec.name.toLowerCase()}-${input.name}.csv`), csv);
        if (input.drop && browserSpec.canDrop) {
          await page.goto(address);
          await page.waitForSelector("h1");
          await dropFolder(page, input.folder);
          if ((await resultsOf(page, 30000)).equals(csv)) report.notes.push(`${input.name}: dropped on the page, the folder gives the same table`);
          else report.problems.push(`${input.name}: dropped on the page, the folder gives another table than by the button`);
        }
        if (input.folder === null) {
          const card = page.locator("div.rounded-2xl", { has: page.locator('svg[aria-label="Overlap between states"]') }).last();
          const svg = await saved(page, () => card.getByRole("button", { name: "SVG" }).click());
          const png = await saved(page, () => card.getByRole("button", { name: "PNG" }).click());
          if (!svg.bytes.toString("utf8").includes("<svg")) report.problems.push(`${input.name}: the exported SVG holds no <svg`);
          if (!(png.bytes[0] === 0x89 && png.bytes.toString("latin1", 1, 4) === "PNG")) report.problems.push(`${input.name}: the exported PNG is not a PNG`);
          report.notes.push(`figure export: ${svg.name} ${svg.bytes.length} bytes, ${png.name} ${png.bytes.length} bytes`);
          if (outDir) await page.screenshot({ path: path.join(outDir, `${browserSpec.name.toLowerCase()}-page.png`), fullPage: true });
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
        if (!(d.largest <= LIMIT)) failed = true;
      }
    }
    if (r.problems.length) {
      failed = true;
      for (const p of r.problems) console.log(`   PROBLEM ${p}`);
    } else {
      console.log("   no errors or warnings in the console");
    }
  }
  if (outDir) {
    const report = { system: systemName(), inputs: inputs.map((input) => input.name), browsers: reports.map(({ browser, version, problems }) => ({ name: browser, version, problems })) };
    fs.writeFileSync(path.join(outDir, "report.json"), `${JSON.stringify(report, null, 1)}\n`);
  }
  if (failed) {
    console.log("FAILED: see above");
    process.exit(1);
  }
  console.log(`All ${reports.length} browsers give the results, within ${LIMIT} kT of ${reference.browser}.`);
})().catch((error) => {
  console.error("FAILED", error);
  process.exit(1);
});
