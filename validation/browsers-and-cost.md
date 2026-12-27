# Browsers and cost

What `scripts/browser/check-browsers.cjs` and `scripts/browser/cost.cjs` printed on 2026-12-27
for FELens 0.4.0, built with `npm run build` and served by `npx vite preview`. Both scripts
drive headless browsers with Playwright; the numbers below are copied from their output.

## The same inputs in three browsers

Chrome 159.0.8154.113, Firefox 159.0 and WebKit 27.2 (the engine of Safari), on macOS 26.6;
Firefox and WebKit as built by Playwright 1.65.0. In each browser the page opened its benzene
sample and took six folders. The table of results was downloaded as CSV in kT, and every ΔG and
every error in it (totals and steps of TI, BAR and MBAR) was compared with the number from
Chrome.

| input | numbers compared | Firefox, largest difference (kT) | WebKit, largest difference (kT) |
|---|---|---|---|
| sample of the page (benzene, gzipped, 21 windows of 1,001 rows) | 126 | 1.3e-14 | 0 |
| GROMACS `dhdl.xvg` (fixture `benzene-coulomb`, 5 windows) | 30 | 5.7e-16 | 0 |
| GROMACS `.edr` (fixture `gmx-edr/npt`, 6 windows) | 36 | 3.6e-15 | 0 |
| AMBER output (fixture `amber-bace-decharge`, 5 windows) | 30 | 1.8e-15 | 1.5e-16 |
| benzene set of alchemtest, complete (21 windows of 4,001 rows) | 126 | 3.1e-14 | 1.3e-15 |
| copy of it with 100,025 rows per window, 382 MB (see below) | 126 | 4.0e-15 | 1.7e-18 |
| copy of it with 400,100 rows per window, 1,533 MB | 126 | 6.2e-13 | 1.4e-17 |

In each browser a figure was exported as SVG and as PNG. No browser printed an error or a
warning.

Not tried: Safari itself and the release build of Firefox (their engines were run as Playwright
builds them), Windows 10 and 11 (GitHub runs Windows Server 2025), phones, older versions of the
browsers, and dropping a folder in Firefox and WebKit (Playwright cannot do that).

To repeat, with Chrome installed (`npm install --no-save playwright-core`, then
`npx playwright install firefox webkit`):

```
node scripts/browser/check-browsers.cjs https://strawberryhunter.github.io/felens/ [FOLDER ...]
```

## The same inputs on Windows, Linux and macOS

The page of 0.4.0 again, in four browsers on each of three systems. The machines are those of GitHub
Actions, where the workflow [systems.yml](../.github/workflows/systems.yml) ran on 2026-12-27 (UTC,
[log](https://github.com/strawberryHunter/felens/actions/runs/52132511038)). Chrome and Edge are
the installed ones, Firefox and WebKit the builds of Playwright 1.65.0. Each browser took the first
six inputs of the table above and two more sets of alchemtest, ABFE (GROMACS, 50 windows) and TYK2
(AMBER, 24 windows). Every one of the 918 numbers was compared with that of Chrome on macOS.

| system | browser | largest difference (kT) |
|---|---|---|
| Windows Server 2025 Datacenter (x64) | Chrome 159.0.8154.59 | 0 |
| Windows Server 2025 Datacenter (x64) | Edge 159.0.4402.55 | 0 |
| Windows Server 2025 Datacenter (x64) | Firefox 159.0 | 1.7e-13 |
| Windows Server 2025 Datacenter (x64) | WebKit 27.2 | 7.8e-14 |
| Ubuntu 26.04.1 LTS (x64) | Chrome 159.0.8154.58 | 0 |
| Ubuntu 26.04.1 LTS (x64) | Edge 159.0.4402.55 | 0 |
| Ubuntu 26.04.1 LTS (x64) | Firefox 159.0 | 1.7e-13 |
| Ubuntu 26.04.1 LTS (x64) | WebKit 27.2 | 1.1e-15 |
| macOS 26.7.3 (arm64) | Chrome 159.0.8154.59 | reference |
| macOS 26.7.3 (arm64) | Edge 159.0.4402.55 | 0 |
| macOS 26.7.3 (arm64) | Firefox 159.0 | 1.7e-13 |
| macOS 26.7.3 (arm64) | WebKit 27.2 | 2.9e-15 |

Chrome, Edge and Firefox saved the same files on the three systems, byte for byte; the numbers of
WebKit differ in the last digits. No browser printed an error or a warning, and the unit tests
passed on all three systems. The page of 0.4.2 gave the same files, and in the pictures that the
workflow keeps it looks the same everywhere.

In Chrome and Edge the folders of the three fixtures were also dropped on the page. 17 of the 18
drops gave the same table as the button "Open folder". One, in Edge on macOS, was lost, and the run
is marked as failed for it. The page up to 0.4.2 lost a drop when the files were released just as
they had come over another element of the page. 0.4.3 takes such drops, and the script now releases
every folder that way.

The workflow runs for every version tag. To repeat it, start it by hand in a fork (Actions,
"Windows, Linux and macOS"; it takes the version to check). On one's own machines, with the page
served as above:

```
python scripts/browser/unpack_alchemtest.py data
node scripts/browser/check-browsers.cjs ADDRESS data/benzene data/ABFE data/tyk2 --out results/NAME
node scripts/browser/compare-systems.cjs results NAME/Chrome
```

## What long runs cost

Chrome 159.0.8154.113, headless, on a MacBook Pro with an Apple M4 Max and 36 GB of memory.
The benzene set of alchemtest (5 Coulomb and 16 van der Waals windows) was opened as a folder
with the default settings (correlated samples thinned): as it is, and as copies in which the
rows of every window are written 10 to 400 times one after the other with the time running on
(`scripts/make-long-runs.ts`). The samples of the copies repeat, so only their cost is of
interest.

- Time: from opening the folder until the table and all four figures of both legs are on the page,
  the convergence included.
- Memory: the largest resident memory of the process of the tab, read four times a second. It
  is about 140 MB before that.

| rows per window | rows in all | size of the files | 0.4.0: time | 0.4.0: memory, at most | 0.3.0: time | 0.3.0: memory, at most |
|---|---|---|---|---|---|---|
| 4,001 (the data set) | 84,021 | 15 MB | 0.8 s | 0.3 GB | 3.3 s | 0.5 GB |
| 40,010 | 840,210 | 152 MB | 5.1 s | 0.8 GB | 30 s | 1.8 GB |
| 100,025 | 2,100,525 | 382 MB | 12 s | 1.2 GB | 76 s | 3.6 GB |
| 200,050 | 4,201,050 | 765 MB | 24 s | 2.1 GB | 3.9 min | 4.7 GB |
| 300,075 | 6,301,575 | 1,149 MB | 38 s | 3.0 GB | 8.5 min | 7.0 GB |
| 400,100 | 8,402,100 | 1,533 MB | 38 to 85 s | 3.9 GB | stopped at once | |
| 800,200 | 16,804,200 | 3,068 MB | 67 s | 7.4 GB | not tried | |
| 1,600,400 | 33,608,400 | 6,151 MB | 2.9 min | 10.8 GB | not tried | |

Every size was run once with 0.4.0, but the first three times (0.8 s each) and that of 1,533 MB
four times, twice of them on the public page: 38, 50, 54 and 85 s. Other calculations ran on the
machine meanwhile (load average 8 to 14 on 14 cores), and the times of all rows depend on them as
much. When 0.3.0 was measured, on 2026-12-26 on its public page, the load average was 2.5 to 4.
For scale: a window of 10 ns that writes its free-energy data every 0.1 ps has 100,000 rows.

With "Drop the start before equilibration" ticked afterwards, the new results were on the page
after 0.2 s for the data set itself, 3.6 s for the copy of 382 MB and 25 s for that of 1,533 MB.

What sets the limit: 0.3.0 read every file as text on the page and handed all of them to the
worker in one message, which Chrome refused between 1.1 and 1.5 GB. 0.4.0 hands over the files
themselves; the worker reads one after the other in parts of 8 MB and keeps the numbers only. The
memory of the tab is the limit now. Files of more than 6.2 GB at once were not tried, and a
machine with less memory will reach its limit earlier. The page then says that the browser ran
out of memory and suggests to open fewer files at once (seen by making an allocation fail; none of
the runs above got there).

To repeat:

```
npx vite-node scripts/make-long-runs.ts -- FOLDER OUT 25
node scripts/browser/cost.cjs https://strawberryhunter.github.io/felens/ OUT
```
