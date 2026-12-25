# Work of others in FELens

FELens re-implements, in TypeScript, calculations of two Python packages so that the same
input gives the same numbers. No code of these packages is shipped; the order of the
calculations was followed from their source.

| What | From | Licence | Where in FELens |
|---|---|---|---|
| BAR (`bar`, `bar_zero`, `exp`), MBAR solver ("adaptive"), asymptotic covariance, overlap matrix | pymbar 4.0.3, Copyright 2017 Michael R. Shirts, John D. Chodera, Shirts Lab, Chodera Lab | MIT, `licenses/pymbar-LICENSE.txt` | `src/lib/bar.ts`, `src/lib/mbar.ts` |
| Rules of the GROMACS dhdl.xvg reader, TI with the trapezoid rule, BAR and MBAR along a path of states | alchemlyb 2.5.0, Copyright (c) 2016, alchemlyb developers | BSD-3-Clause, `licenses/alchemlyb-LICENSE.txt` | `src/lib/gmxDhdl.ts`, `src/lib/ti.ts`, `src/lib/bar.ts`, `src/lib/mbar.ts` |

Test data:

| What | From | Licence | Where in FELens |
|---|---|---|---|
| Benzene in water, Coulomb leg, first 251 rows of each of the 5 windows (GROMACS) | alchemtest 1.0.0, Copyright (c) 2017, alchemtest developers; data set by Ian Kenney, March 2017, dedicated to the public domain (CC0) | package BSD-3-Clause, `licenses/alchemtest-LICENSE.txt`; data set CC0 | `src/lib/__fixtures__/benzene-coulomb/` |

The symmetric eigenvalue routine in `src/lib/numeric.ts` is the cyclic Jacobi scheme of
Rutishauser (Numer. Math. 9, 1 (1966)), written anew.
