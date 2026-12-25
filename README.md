# FELens

Free energies from alchemical simulations, in the browser. Drop the `dhdl.xvg` files of a
GROMACS free-energy run, or the output files of an AMBER one, and get ΔG by TI, BAR and MBAR,
with the overlap between states and the convergence next to the numbers. The files are read
and the estimators run in the browser tab; nothing is uploaded and nothing has to be installed.

Status: early (0.2). GROMACS `dhdl.xvg` and AMBER output files. See
[What is missing](#what-is-missing).

## What it does

- Reads GROMACS `dhdl.xvg` (one file per λ window or expanded ensemble) and AMBER output
  files of free-energy runs (`.out`, `.mdout`; pmemd or sander with `icfe = 1`: dV/dλ, and
  the MBAR energies when `ifmbar = 1`), also gzipped, dropped as files or as a whole run
  folder. Other files in the folder are left unopened. Energies are kJ/mol in GROMACS files
  and kcal/mol in AMBER files; the temperature is read from the file.
- Sorts the files into legs by their λ components, temperature, list of states and folder,
  so that two runs with the same list of states (complex and solvent) stay apart, and names
  each leg after its folder.
- Thins correlated samples before the estimators, optionally after dropping the part before
  equilibration. Every row can be used instead.
- Gives ΔG per leg by thermodynamic integration (trapezoid rule), BAR and MBAR with standard
  errors, in kcal/mol, kJ/mol or kT, and a signed sum over legs.
- Shows, per leg: ΔG between neighbouring states for the three estimators, the MBAR overlap
  matrix, ⟨dH/dλ⟩ along λ, and the forward and backward convergence. Every figure has its
  numbers as a table and downloads as SVG, PNG or CSV.
- Names what is wrong with a run instead of hiding it behind the total: neighbours with an
  overlap below 0.03, states that are listed in the files but were never simulated, an
  estimator that cannot run and why.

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
| TI: ΔG and its error, every pair of states | within 7.5e-15 kT |
| BAR | within 1.5e-14 kT |
| MBAR: ΔG, its error, overlap matrix | within 3.7e-12 kT |
| rows kept by thinning, with and without burn-in removal | the same rows in 982 of 982 cases |
| estimators on the thinned rows | within 3.7e-12 kT; one ill-conditioned fit (two rows per state) at 2.5e-10 kT |
| forward and backward convergence | within 1.8e-12 kT |

And on the AMBER data sets of alchemtest (BACE, TYK2, a solvated molecule with dV/dλ only,
and its files that are broken on purpose; 109 files):

| | result |
|---|---|
| values read from the files | 1,444,643 compared, all bit-identical |
| TI | within 5.3e-15 kT |
| BAR | within 5.9e-15 kT |
| MBAR: ΔG, its error, overlap matrix | within 8.0e-15 kT |
| rows kept by thinning, with and without burn-in removal | the same rows in 359 of 359 cases |
| estimators on the thinned rows, convergence | within 1.1e-14 kT |
| files alchemlyb refuses | all 9 refused, with the reason |

The full tables are in [validation/alchemlyb-gromacs.md](validation/alchemlyb-gromacs.md) and
[validation/alchemlyb-amber.md](validation/alchemlyb-amber.md). To repeat them, write the
reference tables with alchemlyb first (about 300 MB each, not in the repository):

```
python scripts/reference/alchemlyb_ref.py validation/reference
npm run compare-alchemlyb -- validation/reference --write validation/alchemlyb-gromacs.md
python scripts/reference/alchemlyb_ref.py validation/reference-amber amber
npm run compare-alchemlyb -- validation/reference-amber --write validation/alchemlyb-amber.md
```

Where FELens differs from alchemlyb on purpose:

- The temperature is read from the file; alchemlyb asks for it.
- States that are listed in the files but have no samples do not stop MBAR. Results are given
  between the first and the last sampled state, and the page says so. (alchemlyb 2.5.0 raises
  an error for such input with its default settings.)
- A window whose series is constant keeps all its rows, with a note. alchemlyb raises an error.
- An AMBER file whose own λ is not among the λ values of its MBAR energies has no usable
  MBAR energies (as in alchemlyb). FELens uses it for TI and leaves it out of BAR and MBAR,
  with a warning, instead of stopping.
- An AMBER file with neither dV/dλ values nor MBAR energies is refused; alchemlyb returns
  two empty tables.
- Not ported: pymbar's L-BFGS-B fallback when the adaptive solver does not converge (FELens
  reports that it did not converge), and alchemlyb's bootstrap error for MBAR errors above 3 kT
  in the convergence analysis (the analytical error is given).

## What is missing

- NAMD and other engines; GROMACS `.edr` files; the energy files (`.en`) of AMBER.
- bzip2 files (unpack them first) and files that need a temperature given by hand.
- For AMBER, the times of the rows are computed from the intervals in the header of the
  file, as alchemlyb does, not read from the TIME(PS) column. The results do not depend on
  them.
- Block averages, bootstrap errors, λ-schedule suggestions.
- The cost on very long runs has not been measured.

## Work of others

FELens re-implements calculations of [pymbar](https://github.com/choderalab/pymbar) (MIT) and
[alchemlyb](https://github.com/alchemistry/alchemlyb) (BSD-3-Clause); the sample and the test
fixtures are cut from the benzene, BACE and TYK2 data sets of
[alchemtest](https://github.com/alchemistry/alchemtest) (data sets: CC0). Details and licence
texts: [THIRD_PARTY.md](THIRD_PARTY.md), [licenses/](licenses/).

If you use the estimators, cite the methods: Shirts and Chodera, J. Chem. Phys. 129, 124105
(2008) for MBAR; Bennett, J. Comput. Phys. 22, 245 (1976) for BAR; Klimovich, Shirts and Mobley,
J. Comput. Aided Mol. Des. 29, 397 (2015) for the overlap and convergence checks; and alchemlyb
(Wu et al., J. Open Source Softw. 9, 6934 (2024)), whose results FELens reproduces.

## Licence

No licence has been chosen yet. Until one is added, the code is not licensed for reuse.
