# Work of others in FELens

FELens re-implements, in TypeScript, calculations of two Python packages so that the same
input gives the same numbers. No code of these packages is shipped; the order of the
calculations was followed from their source.

| What | From | Licence | Where in FELens |
|---|---|---|---|
| BAR (`bar`, `bar_zero`, `exp`), MBAR solver ("adaptive"), asymptotic covariance, overlap matrix | pymbar 4.0.3, Copyright 2017 Michael R. Shirts, John D. Chodera, Shirts Lab, Chodera Lab | MIT, `licenses/pymbar-LICENSE.txt` | `src/lib/bar.ts`, `src/lib/mbar.ts` |
| Rules of the GROMACS dhdl.xvg reader, TI with the trapezoid rule, BAR and MBAR along a path of states | alchemlyb 2.5.0, Copyright (c) 2016, alchemlyb developers | BSD-3-Clause, `licenses/alchemlyb-LICENSE.txt` | `src/lib/gmxDhdl.ts`, `src/lib/ti.ts`, `src/lib/bar.ts`, `src/lib/mbar.ts` |
| Rules of the AMBER output reader (sections, repeated steps, MBAR energies relative to the λ of the run) | alchemlyb 2.5.0 (`parsing/amber.py`, parts of which alchemlyb adapted from alchemical-analysis of the Mobley Lab, MIT), as above | BSD-3-Clause, `licenses/alchemlyb-LICENSE.txt` | `src/lib/amber.ts` |
| Layout of the GROMACS energy file and of its free-energy blocks: which block holds what, in which order and type | GROMACS 2025 source (`fileio/enxio.cpp`, `mdlib/mdebin_bar.cpp`, `gmxana/gmx_energy.cpp`), read to learn the file format; no code copied. The frame reader is adapted from the energy-file reader of MDLens (same author) | GROMACS: LGPL-2.1 (format only) | `src/lib/gmxEdr.ts` |
| Statistical inefficiency, detection of the equilibrated part, thinning to independent samples | pymbar 4.0.3 (`timeseries`), as above | MIT, `licenses/pymbar-LICENSE.txt` | `src/lib/preprocess.ts` |
| Which series is thinned and how (`decorrelate_dhdl`, `decorrelate_u_nk`), forward and backward convergence | alchemlyb 2.5.0, as above | BSD-3-Clause, `licenses/alchemlyb-LICENSE.txt` | `src/lib/preprocess.ts`, `src/lib/convergence.ts` |
| Weighted least squares over a network of pairs, compared with cinnabar | method of H. Xu, J. Chem. Inf. Model. 59, 4720 (2019), as in cinnabar 0.6.1 (MIT, Copyright (c) 2020 Hannah Bruce Macdonald); no code copied | method only | `src/lib/cycles.ts` |

Test data:

| What | From | Licence | Where in FELens |
|---|---|---|---|
| Benzene in water, Coulomb leg, first 251 rows of each of the 5 windows (GROMACS) | alchemtest 1.0.0, Copyright (c) 2017, alchemtest developers; data set by Ian Kenney, March 2017, dedicated to the public domain (CC0) | package BSD-3-Clause, `licenses/alchemtest-LICENSE.txt`; data set CC0 | `src/lib/__fixtures__/benzene-coulomb/` |
| Benzene in water, both legs (5 Coulomb and 16 van der Waals windows), first 1001 rows of each window, gzipped: the sample the page can open | the same data set (CC0) | data set CC0 | `public/samples/benzene/`, written by `scripts/reference/make_sample.py` |
| BACE ligand pair, complex / decharge leg, first 50 printed steps of one window and 30 of the other four (AMBER) | alchemtest 1.0.0, as above; data set donated by Silicon Therapeutics, January 2018, dedicated to the public domain (CC0) | data set CC0 | `src/lib/__fixtures__/amber-bace-decharge/`, written by `scripts/reference/make_amber_fixture.py` |
| TYK2 ligand pair, complex leg, first 3 printed steps of one window (AMBER) | alchemtest 1.0.0, as above; data set of March 2023, dedicated to the public domain (CC0) | data set CC0 | `src/lib/__fixtures__/amber-tyk2/`, written by the same script |
| Host and guest in water, expanded ensemble (`expanded_ensemble_case_2`, GROMACS): the reduced potentials of the 38 rows that alchemlyb keeps when it thins the set | alchemtest 1.0.0, as above; data set by Travis Jensen, November 2017, dedicated to the public domain (CC0) | data set CC0 | `src/lib/__fixtures__/mbar-no-overlap.json`, written by `scripts/reference/mbar_exact.py` |
| One SPC water molecule decoupled in SPC water (GROMACS `.edr` with free-energy data): 6 windows, an expanded-ensemble run, a run with histograms and a run with a separate dhdl.xvg, 300 steps each, with the tables `gmx energy -odh` wrote from them | made for this project with GROMACS 2025.4 by `scripts/reference/make_edr_runs.py`; SPC water (Berendsen et al., 1981), starting box cut from the `spc216.gro` that ships with GROMACS | own runs | `src/lib/__fixtures__/gmx-edr/` |

Packages in the built page (bundled by Vite, versions as in `package-lock.json`):

| What | Copyright | Licence |
|---|---|---|
| React and React DOM 18.3.1 | Copyright (c) Facebook, Inc. and its affiliates | MIT |
| Observable Plot 0.6.16, which draws the figures | Copyright 2020-2023 Observable, Inc. | ISC |
| D3 7.9.0 | Copyright 2010-2023 Mike Bostock | ISC |
| Lucide 0.460.0, the icons | Lucide Contributors 2022; portions Cole Bemis 2013-2022 as part of Feather (MIT) | ISC |
| Inter 5.1.0 as packaged by Fontsource, the typeface | Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter) | SIL Open Font License 1.1 |

With the packages these depend on, the page is built from 49 packages: 35 under ISC, 10 under
MIT, 2 under BSD-3-Clause, the typeface under OFL-1.1 and `robust-predicates` under the
Unlicense. The licence text of each is in its folder under `node_modules` after `npm install`.

The symmetric eigenvalue routine in `src/lib/numeric.ts` is the cyclic Jacobi scheme of
Rutishauser (Numer. Math. 9, 1 (1966)), written anew.

The colours of the figures are the default palette of the chart guidance this project was
built with; the three series colours were checked for colour-blind separation on both the
light and the dark surface.
