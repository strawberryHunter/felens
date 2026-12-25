// What a calculation costs in the browser: time until everything is on the page, and the largest
// memory of the tab while it gets there. Chrome only (the memory is read from its process list).
//
//   node scripts/browser/cost.cjs ADDRESS FOLDER [FOLDER ...] [--repeat N] [--timeout MINUTES] [--json OUT.json]
//
// ADDRESS is the page (https://strawberryhunter.github.io/felens/ or a local `npx vite preview`),
// each FOLDER is dropped as one run folder into a fresh, headless Chrome. Long folders are written
// by scripts/make-long-runs.ts. Needs playwright-core (npm install --no-save playwright-core) and
// an installed Chrome. No window is opened and the pointer is not used.
// PLAYWRIGHT_CORE=/path/to/playwright-core picks one installation where several are in reach.
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

let chromium;
try {
  ({ chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core"));
} catch (error) {
  console.error(`playwright-core cannot be loaded (${error.code || error.message}). Install it with: npm install --no-save playwright-core`);
  process.exit(2);
}

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(name);
  if (at === -1) return fallback;
  const value = args[at + 1];
  if (value === undefined) throw new Error(`${name} needs a value`);
  args.splice(at, 2);
  return value;
};
const repeat = Number(option("--repeat", "1"));
const timeoutMinutes = Number(option("--timeout", "30"));
const jsonOut = option("--json", null);
const [address, ...folders] = args;
if (!address || folders.length === 0 || !Number.isInteger(repeat) || repeat < 1 || !(timeoutMinutes > 0)) {
  console.error("usage: node scripts/browser/cost.cjs ADDRESS FOLDER [FOLDER ...] [--repeat N] [--timeout MINUTES] [--json OUT.json]");
  process.exit(2);
}

/** Files under a folder and their size in bytes. */
function sizeOf(folder) {
  let files = 0;
  let bytes = 0;
  for (const name of fs.readdirSync(folder)) {
    const full = path.join(folder, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      const below = sizeOf(full);
      files += below.files;
      bytes += below.bytes;
    } else {
      files += 1;
      bytes += stat.size;
    }
  }
  return { files, bytes };
}

/** Resident memory (kB) of the given processes, by process id. A process that has ended is left out. */
function residentKb(pids) {
  return new Promise((resolve) => {
    if (pids.length === 0) return resolve(new Map());
    execFile("ps", ["-o", "pid=,rss=", "-p", pids.join(",")], (error, stdout) => {
      // ps exits with 1 when one of the processes is gone; what it printed still holds the others.
      const found = new Map();
      for (const line of String(stdout).split("\n")) {
        const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(line);
        if (m) found.set(Number(m[1]), Number(m[2]));
      }
      resolve(found);
    });
  });
}

/** What the page shows right now: still working, done, or an error message. */
const lookAtPage = () => ({
  // A placeholder that pulses, a figure of the settings before, or a figure that is still computed.
  working: document.querySelector(".animate-pulse") !== null || document.querySelector(".opacity-50") !== null || document.body.innerText.includes("Computing…"),
  results: document.querySelector("table") !== null,
  alerts: Array.from(document.querySelectorAll('[role="alert"]'), (e) => e.textContent.trim()).filter(Boolean),
  legs: Array.from(document.querySelectorAll("aside button[aria-current]"), (e) => e.textContent.replace(/\s+/g, " ").trim()),
});

async function measure(folder) {
  const { files, bytes } = sizeOf(folder);
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const result = { folder: path.basename(path.dirname(folder)) + "/" + path.basename(folder), files, megabytes: bytes / 1e6, chrome: browser.version() };
  const problems = [];
  let crashed = false;
  let sampling = true;
  const peak = new Map();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("crash", () => (crashed = true));
    page.on("pageerror", (e) => problems.push("pageerror " + String(e).slice(0, 200)));
    page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && problems.push(`console ${m.type()} ${m.text().slice(0, 200)}`));
    await page.goto(address);
    await page.waitForSelector("h1");

    // The tab is the renderer process; its memory is sampled four times a second until the run is over.
    const cdp = await browser.newBrowserCDPSession();
    const renderers = async () => (await cdp.send("SystemInfo.getProcessInfo")).processInfo.filter((p) => p.type === "renderer").map((p) => p.id);
    let pids = await renderers();
    const before = Math.max(0, ...(await residentKb(pids)).values());
    const sampler = (async () => {
      let tick = 0;
      while (sampling) {
        if (tick++ % 8 === 0) pids = await renderers().catch(() => pids);
        for (const [pid, kb] of await residentKb(pids)) peak.set(pid, Math.max(peak.get(pid) ?? 0, kb));
        await new Promise((r) => setTimeout(r, 250));
      }
    })();

    const deadline = Date.now() + timeoutMinutes * 60000;
    /** Waits until the page has everything of the selected leg, or says why it has not. */
    const settle = async () => {
      let quietAlerts = 0;
      for (;;) {
        if (crashed) return "the tab crashed";
        if (Date.now() > deadline) return `not finished after ${timeoutMinutes} min`;
        const seen = await Promise.race([page.evaluate(lookAtPage), new Promise((r) => setTimeout(() => r(null), 15000))]).catch((error) => ({ failed: String(error).slice(0, 160) }));
        if (seen && seen.failed) return crashed ? "the tab crashed" : seen.failed;
        if (seen) {
          result.legs = seen.legs.length ? seen.legs : result.legs;
          if (!seen.working && seen.results && seen.alerts.length === 0) return null;
          // An error message with nothing left running, seen twice: the page has given up.
          if (seen.alerts.length > 0 && !seen.working && ++quietAlerts >= 2) return seen.alerts.join(" | ").slice(0, 300);
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    };

    const start = Date.now();
    await page.locator("input[webkitdirectory]").setInputFiles(folder);
    result.failure = await settle();
    result.secondsFirstLeg = (Date.now() - start) / 1000;
    if (!result.failure) {
      result.table = (await page.locator("table").first().innerText()).replace(/\t/g, " | ").replace(/\n+/g, " / ");
      // Every other leg is opened once, so that its convergence is computed too.
      const others = await page.locator('aside button[aria-current="false"]').count();
      for (let i = 0; i < others && !result.failure; i++) {
        await page.locator('aside button[aria-current="false"]').first().click();
        result.failure = await settle();
      }
      result.secondsAll = (Date.now() - start) / 1000;
    }
    sampling = false;
    await sampler;
    result.peakMegabytes = Math.max(0, ...peak.values()) / 1024;
    result.startMegabytes = before / 1024;
  } finally {
    sampling = false;
    result.problems = problems;
    await browser.close().catch(() => {});
  }
  return result;
}

(async () => {
  const all = [];
  for (const folder of folders) {
    for (let run = 1; run <= repeat; run++) {
      const r = await measure(path.resolve(folder));
      all.push(r);
      const time = r.secondsAll !== undefined ? `${r.secondsAll.toFixed(1)} s for all legs (${r.secondsFirstLeg.toFixed(1)} s to the first)` : `stopped after ${r.secondsFirstLeg.toFixed(1)} s`;
      console.log(`${r.folder} run ${run}: ${r.files} files, ${r.megabytes.toFixed(0)} MB | ${time} | tab memory at most ${(r.peakMegabytes ?? 0).toFixed(0)} MB (${(r.startMegabytes ?? 0).toFixed(0)} MB before)${r.failure ? ` | FAILED: ${r.failure}` : ""}`);
      if (r.legs) console.log(`   legs: ${r.legs.join("; ")}`);
      if (r.table) console.log(`   ${r.table}`);
      if (r.problems.length) console.log(`   console: ${r.problems.slice(0, 4).join(" || ")}`);
    }
  }
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(all, null, 1));
})().catch((error) => {
  console.error("FAILED", error);
  process.exit(1);
});
