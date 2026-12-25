# Browsers and cost

What `scripts/browser/check-browsers.cjs` and `scripts/browser/cost.cjs` printed on 2026-12-26
for FELens 0.3.0 on its public page (https://strawberryhunter.github.io/felens/). Both scripts
drive headless browsers with Playwright; the numbers below are copied from their output.

## The same inputs in three browsers

Chrome 159.0.8154.113, Firefox 159.0 and WebKit 27.2 (the engine of Safari), on macOS 26.6;
Firefox and WebKit as built by Playwright 1.65.0. In each browser the page opened its benzene
sample and took four folders. The table of results was downloaded as CSV in kT, and every ΔG and
every error in it (totals and steps of TI, BAR and MBAR) was compared with the number from
Chrome.

| input | numbers compared | Firefox, largest difference (kT) | WebKit, largest difference (kT) |
|---|---|---|---|
| sample of the page (benzene, gzipped, 21 windows of 1,001 rows) | 126 | 1.8e-15 | 7.1e-15 |
| GROMACS `dhdl.xvg` (fixture `benzene-coulomb`, 5 windows) | 30 | 2.7e-15 | 8.9e-16 |
| GROMACS `.edr` (fixture `gmx-edr/npt`, 6 windows) | 36 | 1.1e-15 | 0 |
| AMBER output (fixture `amber-bace-decharge`, 5 windows) | 30 | 1.8e-15 | 1.5e-16 |
| benzene set of alchemtest, complete (21 windows of 4,001 rows) | 126 | 5.3e-15 | 3.4e-14 |

In each browser a figure was exported as SVG and as PNG. No browser printed an error or a
warning, apart from one notice of Firefox while the gzipped sample is unpacked ("The execution
of microtasks on this page was reordered to avoid unsafe execution"). Firefox prints it whenever
a gzip file goes through `DecompressionStream`, also on an empty page that does nothing else;
the results are not affected.

Not tried: Safari itself and the release build of Firefox (their engines were run as Playwright
builds them), phones, and older versions of the browsers.

To repeat, with Chrome installed (`npm install --no-save playwright-core`, then
`npx playwright install firefox webkit`):

```
node scripts/browser/check-browsers.cjs https://strawberryhunter.github.io/felens/ [FOLDER ...]
```

## What long runs cost

Chrome 159.0.8154.113, headless, on a MacBook Pro with an Apple M4 Max and 36 GB of memory.
The benzene set of alchemtest (5 Coulomb and 16 van der Waals windows) was dropped as a folder
with the default settings (correlated samples thinned): as it is, and as copies in which the
rows of every window are written 10 to 100 times one after the other with the time running on
(`scripts/make-long-runs.ts`). The samples of the copies repeat, so only their cost is of
interest.

- Time: from the drop until the table and all four figures of both legs are on the page, the
  convergence included.
- Memory: the largest resident memory of the process of the tab, read four times a second. It
  is about 140 MB before the drop.

| rows per window | rows in all | size of the files | time | memory of the tab, at most |
|---|---|---|---|---|
| 4,001 (the data set) | 84,021 | 15 MB | 3.3 s | 0.5 GB |
| 40,010 | 840,210 | 152 MB | 30 s | 1.8 GB |
| 100,025 | 2,100,525 | 382 MB | 76 s | 3.6 GB |
| 200,050 | 4,201,050 | 765 MB | 3.9 min | 4.7 GB |
| 300,075 | 6,301,575 | 1,149 MB | 8.5 min | 7.0 GB |
| 400,100 | 8,402,100 | 1,533 MB | stops at once | |

The first row was run three times (3.3 to 3.6 s), the second, the third and the fifth twice
(29 to 30 s, 76 to 78 s, 505 and 510 s), the fourth once. Other programs ran on the machine
meanwhile (load average 2.5 to 4 on 14 cores). For scale: a window of 10 ns that writes its
free-energy data every 0.1 ps has 100,000 rows.

With 400,100 rows per window the page stops when it hands the files to the worker and shows the
message of the browser: "Failed to execute 'postMessage' on 'Worker': Data cannot be cloned, out
of memory." The tab does not crash, and the data set itself opens afterwards as before. In Chrome the limit is
therefore between 1.1 and 1.5 GB of text in one drop. It comes from the way 0.3.0 reads: every
file is read as text on the page, and all files of a drop go to the worker in one message.

To repeat:

```
npx vite-node scripts/make-long-runs.ts -- FOLDER OUT 25
node scripts/browser/cost.cjs https://strawberryhunter.github.io/felens/ OUT
```
