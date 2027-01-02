# FELens

Free energies from alchemical simulations, in the browser. Drop the `dhdl.xvg` or `.edr` files
of a GROMACS free-energy run, or the output files of an AMBER one, and get ΔG by TI, BAR and MBAR,
with the overlap between states and the convergence next to the numbers. The files are read
and the estimators run in the browser tab; nothing is uploaded and nothing has to be installed.

**Live app:** https://strawberryhunter.github.io/felens/

Status: early (0.7). GROMACS `dhdl.xvg` and `.edr`, AMBER output files. See
[What is missing](#what-is-missing).

## What it does

- Reads GROMACS `dhdl.xvg` (one file per λ window or expanded ensemble) and AMBER output
  files of free-energy runs (`.out`, `.mdout`; pmemd or sander with `icfe = 1`: dV/dλ, and
  the MBAR energies when `ifmbar = 1`), also gzipped, dropped as files or as a whole run
  folder. Other files in the folder are left unopened. Energies are kJ/mol in GROMACS files
  and kcal/mol in AMBER files; the temperature is read from the file.
- Reads GROMACS energy files (`.edr`) of runs that keep their free-energy data there
  (`separate-dhdl-file = no`), without `gmx energy -odh` in between. The usual `ener.edr`
  next to a `dhdl.xvg` holds no such data and is passed over after a look at its start. A
  window that is there both as `.edr` and as the `dhdl.xvg` written from it is read once.
- Sorts the files into legs by their λ components, temperature, list of states and folder,
  so that two runs with the same list of states (complex and solvent) stay apart, and names
  each leg after its folder.
- Thins correlated samples before the estimators, optionally after dropping the part before
  equilibration. Every row can be used instead.
- Gives ΔG per leg by thermodynamic integration (trapezoid rule), BAR and MBAR with standard
  errors, in kcal/mol, kJ/mol or kT.
- Subtracts the solvent leg from the complex leg of a binding calculation and adds the errors in
  quadrature, one line for every pair of ligands that is open; see
  [Complex minus solvent](#complex-minus-solvent). A sum over all legs, each with the sign you
  choose, is there too.
- Gives the mean of repeated runs with the standard error between them; see [Repeats](#repeats).
- Sums the pairs around every cycle of ligands and gives the pairs after closure; see
  [Cycles](#cycles).
- Shows, per leg: ΔG between neighbouring states for the three estimators, the MBAR overlap
  matrix, ⟨dH/dλ⟩ along λ, and the forward and backward convergence. Every figure has its
  numbers as a table and downloads as SVG, PNG or CSV.
- Names what is wrong with a run instead of hiding it behind the total: TI, BAR and MBAR
  totals that are further apart than three times their combined error (and than 0.1 kT),
  windows that cover less than half of the median time, neighbours with an overlap below
  0.03, states that are listed in the files but were never simulated, an estimator that
  cannot run and why. The table of results marks the legs that have warnings.

## Complex minus solvent

Two legs are a pair when their folder names differ in one word only, upper or lower case:

- on one side `complex`, `cplx`, `com`, `bound`, `protein` or `prot`;
- on the other `solvent`, `solvated`, `solv`, `solution`, `water`, `wat`, `aqueous`, `aq`,
  `ligand`, `ligands`, `lig`, `unbound` or `free`.

So `A~B/complex` and `A~B/solvent` give one line, `A~C/complex` and `A~C/solvent` the next. Legs
that hold one part of the path each are added first, when their folders say so (`decharge`, `vdw`,
`recharge`, `coul`, `restraints` and the like). Repeats (`rep1`, `rep2`) are never added: the line
gives their mean.

The line gives a reason in place of a number when a leg or a part has no partner, when more than
one leg fits, or when the two legs do not begin and end at the same λ. A restraint that only the
complex has is added to it.

If λ turns ligand A into ligand B, the value is ΔΔG of binding, and negative means that B binds more
strongly. If λ decouples the ligand, it is minus the binding free energy, before the standard-state
correction for restraints, which FELens does not work out.

Where the names do not tell, or with `All legs`, every leg has a sign to choose and the table ends
with their sum. The CSV holds the lines as `complex - solvent`, before the legs.

## Repeats

Runs are repeats when their folder names differ only in the number after `rep`, `repeat`, `replica`,
`replicate`, `run`, `trial` or `seed`: `water/rep1`, `water/rep2`. Bare numbers (`1`, `2`) do not
count, because they may stand for ligands. The files of one repeat have to share a folder: with a
folder per window and the repeats inside it (`lambda0/rep1`), the samples of all repeats are used
together as one leg.

The table gives the mean and SD/√n, the standard error from how far the n repeats lie apart, and
every repeat below it. With two or three repeats this error is itself uncertain. There is a reason
in place of a mean when a repeat has no result, lacks a leg, or ran at another temperature or
between other end states. A warning appears when the standard deviation is more than twice the
error of a single repeat.

For complex minus solvent, the difference is taken within each repeat number first and then
averaged. With `All legs`, and where no complex is found, each leg is averaged first and the sum
runs over the means, with their errors in quadrature. Both ways give the same value; the errors
differ a little.

## Cycles

When the pairs form a cycle (`A~B`, `B~C`, `A~C`), the page has a view `Cycles`. ΔΔG around a cycle
has to add up to zero, so what is left shows how far the pairs are off. The view gives this sum and
its error for the shortest cycles through every pair, and marks a sum of more than three times its
error. Pairs that were repeated go in with their mean.

Below are the pairs after closure: the values that fit all pairs best by least squares, each pair
weighted by 1/error² (the maximum likelihood estimate of Xu, J. Chem. Inf. Model. 59, 4720 (2019),
as in cinnabar). Their errors hold only where the cycles close within theirs; where one does not,
look for the pair that is wrong first. An error that all pairs share does not show in a cycle. With
two or three repeats the errors, and with them the weights, are uncertain.

The two ligands are read from the name of the pair, the one at λ = 0 first. Between them stands
`~`, `->`, `→`, `..`, `--`, `__`, `_to_` or `_vs_`. A single `_` or `-` counts too (`lig_1_lig_2` is split in
the middle) when the pairs then form a cycle. There is a reason in place of a number when a pair has
no result, or when pairs ran at different temperatures or between different end states. The CSV
holds the lines as `complex - solvent after cycle closure` and `sum around a cycle`.

## Run it

```
npm install
npm run dev        # the page, at the address Vite prints
npm test           # unit tests
npm run build      # static page in dist/
```

The start page opens a sample without any files of your own: benzene in water, 5 Coulomb and
16 van der Waals windows (public data, see below).

## How the numbers are checked

The estimators follow the order of the calculations in alchemlyb 2.5.0 and pymbar 4.0.3, so the
same input gives the same numbers. `npm run compare-alchemlyb` compares FELens with alchemlyb on
all nine GROMACS data sets of alchemtest 1.0.0 (247 files):

| | result |
|---|---|
| values read from the files | 15,310,949 compared, all bit-identical |
| TI: ΔG and its error, every pair of states | within 4.3e-14 kT |
| BAR | within 2.1e-14 kT |
| MBAR: ΔG, its error, overlap matrix | within 4.0e-12 kT |
| rows kept by thinning, with and without burn-in removal | the same rows in 982 of 982 cases |
| estimators on the thinned rows | within 4.5e-12 kT; in two MBAR fits with two or three rows per state (72 and 38 rows, errors up to 5.7 and 349 kT) the errors differ by 1.0e-9 and 4.4e-4 kT |
| forward and backward convergence | within 2.9e-12 kT |

Those two fits were also worked out to 50 digits (`scripts/reference/mbar_exact.py`): the errors
from FELens are within 8.6e-14 and 7.8e-8 kT of that answer, those from alchemlyb within 1.0e-9 and
4.4e-4 kT.

And on the AMBER data sets of alchemtest (BACE, TYK2, a solvated molecule with dV/dλ only,
and its files that are broken on purpose; 109 files):

| | result |
|---|---|
| values read from the files | 1,444,643 compared, all bit-identical |
| TI | within 6.4e-14 kT |
| BAR | within 1.4e-14 kT |
| MBAR: ΔG, its error, overlap matrix | within 2.8e-14 kT |
| rows kept by thinning, with and without burn-in removal | the same rows in 359 of 359 cases |
| estimators on the thinned rows, convergence | within 1.4e-13 kT |
| files alchemlyb refuses | all 9 refused, with the reason |

Complex minus solvent was checked on the three sets that have both legs (ABFE, BACE and TYK2),
from the files to the line on the page: within 1.4e-13 kT of the same sums over the legs of
alchemlyb, on all rows and on the thinned ones.

Means over repeats were checked on the ABFE and benzene sets with every window cut into three parts
of equal length that stood for three repeats: the nine means and standard errors on the page are
within 5e-13 kcal/mol of those worked out in Python from the legs of alchemlyb.

Cycle closure was compared with cinnabar 0.6.1 on the 58 pairs of its own example and on 300 random
networks: the sums around the cycles are within 4e-15 kcal/mol, and the pairs after closure with
their errors within 5e-12 kcal/mol ([validation/cinnabar.md](validation/cinnabar.md)). To repeat it,
with `example.csv` from the repository of cinnabar:

```
python scripts/reference/cinnabar_ref.py example.csv networks.json
npm run compare-cinnabar -- networks.json --write validation/cinnabar.md
```

The differences from alchemlyb are absolute, for free energies of up to 102 kT. They come from rounding and from
the tolerance of the solvers, and their last digits change with the version of Node.js (these are
from 22.24).

Of the 21 legs with TI and MBAR results in these sets, only the two of TYK2 get the warning that
their totals are too far apart, with thinning or without. Their 12 λ values are the points of a
Gauss-Legendre quadrature, and between them the trapezoid rule of TI is off: on all rows it gives
-50.002 and -50.484 kT, the same means joined by a cubic spline (SciPy) -50.571 and -51.055 kT,
and MBAR -50.558 and -51.039 kT.

The full tables are in [validation/alchemlyb-gromacs.md](validation/alchemlyb-gromacs.md) and
[validation/alchemlyb-amber.md](validation/alchemlyb-amber.md). To repeat them, write the
reference tables with alchemlyb first (about 300 MB each, not in the repository):

```
python scripts/reference/alchemlyb_ref.py validation/reference
python scripts/reference/mbar_exact.py validation/reference expanded_ensemble_case_1.AllStates
python scripts/reference/mbar_exact.py validation/reference expanded_ensemble_case_2.AllStates
npm run compare-alchemlyb -- validation/reference --write validation/alchemlyb-gromacs.md
python scripts/reference/alchemlyb_ref.py validation/reference-amber amber
npm run compare-alchemlyb -- validation/reference-amber --write validation/alchemlyb-amber.md
```

The `.edr` reader is checked against GROMACS itself. alchemlyb cannot read an `.edr` and
alchemtest holds none, so `scripts/reference/make_edr_runs.py` runs small simulations that keep their data in the `.edr` (one SPC water molecule decoupled in SPC
water, 10 ps per window, at constant pressure and at constant volume, an expanded-ensemble run,
a restarted run: test data for the reader, not converged free energies) and lets
`gmx energy -odh` write the `dhdl.xvg` that GROMACS extracts from each. Done with GROMACS
2024.5 and 2025.4 (36 files):

| | result |
|---|---|
| stored values, rounded to the digits `gmx energy` prints | 174,260 compared, all are the printed numbers |
| table built from those values against the `dhdl.xvg` reader on the GROMACS table | 168,256 numbers, all bit-identical |
| ΔG by TI, BAR and MBAR from the `.edr` against alchemlyb on the GROMACS tables, all rows and thinned | within 9.0e-8 kT |
| rows kept by thinning | the same number in 40 of 40 tables |
| `.edr` with histograms instead of values, or without free-energy data | refused with the reason (4 files) |

The `.edr` holds every value as a 4-byte float and the table prints eight digits of it, so
the two inputs differ in the eighth digit; that is the 9.0e-8 kT. The full table is in
[validation/gmx-energy-edr.md](validation/gmx-energy-edr.md). To repeat it (needs GROMACS):

```
python3 scripts/reference/make_edr_runs.py --gmx /path/to/gmx --out runs
python scripts/reference/gmx_energy_ref.py runs runs/alchemlyb.json
npm run compare-gmx-energy -- runs --write validation/gmx-energy-edr.md
```

The page gives the same numbers in Chrome, Edge, Firefox and WebKit (the engine of Safari) on
Windows, Linux and macOS: the results differ by at most 6.2e-13 kT. In Chrome on a laptop the
benzene set (21 windows, 84,021 rows) takes 0.8 s, a copy of it with 100,000 rows per window
(382 MB of files) 12 s and 1.2 GB of memory, and one with 1.6 million rows per window (6.2 GB of
files) about 3 min and 10.8 GB. The versions, the table and the commands are in
[validation/browsers-and-cost.md](validation/browsers-and-cost.md).

Where FELens differs from alchemlyb on purpose:

- The temperature is read from the file; alchemlyb asks for it.
- MBAR takes the steps of pymbar with the same equations, but computes the exponentials of the
  reduced potentials once and follows the weights from step to step by multiplications. This
  changes the last digits only, and long runs take a fraction of the time.
- States that are listed in the files but have no samples do not stop MBAR. Results are given
  between the first and the last sampled state, and the page says so. (alchemlyb 2.5.0 raises
  an error for such input with its default settings.)
- A window whose series is constant keeps all its rows, with a note. alchemlyb raises an error.
- An AMBER file whose own λ is not among the λ values of its MBAR energies has no usable
  MBAR energies (as in alchemlyb). FELens uses it for TI and leaves it out of BAR and MBAR,
  with a warning, instead of stopping.
- An AMBER file with neither dV/dλ values nor MBAR energies is refused; alchemlyb returns
  two empty tables.
- From an `.edr` the values are the stored floats, not the eight digits of them that
  `gmx energy -odh` prints, and the λ values are the stored ones, not the four decimals of
  `dhdl.xvg`. A mixed-precision GROMACS stores λ as a float (0.35 is in the file as
  0.3499999940395355); FELens gives the shortest decimal that names the same float (0.35).
- Not ported: pymbar's L-BFGS-B fallback when the adaptive solver does not converge (FELens
  reports that it did not converge), and alchemlyb's bootstrap error for MBAR errors above 3 kT
  in the convergence analysis (the analytical error is given).

## What is missing

- NAMD and other engines; the energy files (`.en`) of AMBER.
- For `.edr` files: ΔH stored as histograms (`dh-hist-size`), runs that set λ by `init-lambda`
  and slow-growth runs are refused with the reason; the last two refusals and energy files of
  a double-precision GROMACS have not been tried on real files.
- bzip2 files (unpack them first) and files that need a temperature given by hand.
- For AMBER, the times of the rows are computed from the intervals in the header of the
  file, as alchemlyb does, not read from the TIME(PS) column. The results do not depend on
  them.
- Block averages, bootstrap errors, λ-schedule suggestions.
- Networks of ligand pairs: ΔG of each ligand, and comparison with measured values.
- Very long runs: the numbers of all open files stay in memory. 6.2 GB of files at once were
  read in Chrome on a laptop with 36 GB of memory, and more was not tried; where the memory does
  not suffice the page says so (see
  [validation/browsers-and-cost.md](validation/browsers-and-cost.md)).
- Safari itself, phones and older browsers have not been tried.

## Work of others

FELens re-implements calculations of [pymbar](https://github.com/choderalab/pymbar) (MIT) and
[alchemlyb](https://github.com/alchemistry/alchemlyb) (BSD-3-Clause); the sample and the test
fixtures are cut from the benzene, BACE, TYK2 and expanded-ensemble data sets of
[alchemtest](https://github.com/alchemistry/alchemtest) (data sets: CC0). The layout of the
`.edr` file was learned from the [GROMACS](https://www.gromacs.org) source (LGPL-2.1; no code
copied), and the `.edr` test files are small runs made for this project. Details and licence
texts: [THIRD_PARTY.md](THIRD_PARTY.md), [licenses/](licenses/).

## How to cite

If FELens gave a number or a figure in your work, please cite it; GitHub's "Cite this
repository" button reads [CITATION.cff](CITATION.cff). Cite the methods too: Shirts and
Chodera, J. Chem. Phys. 129, 124105 (2008) for MBAR; Bennett, J. Comput. Phys. 22, 245 (1976)
for BAR; Klimovich, Shirts and Mobley, J. Comput. Aided Mol. Des. 29, 397 (2015) for the
overlap and convergence checks; and alchemlyb (Wu et al., J. Open Source Softw. 9, 6934
(2024)), whose results FELens reproduces.

## Contact

Need this for larger projects or in a company setting? [Open an issue](https://github.com/strawberryHunter/felens/issues) to get in touch.

## Licence

[MIT](LICENSE). The licences of the work FELens builds on are in
[THIRD_PARTY.md](THIRD_PARTY.md).
