# Test fixtures

`benzene-coulomb/`: the five windows of the Coulomb leg of the benzene-in-water data set of
alchemtest 1.0.0 (GROMACS, 300 K, energies in kJ/mol, time in ps; data set dedicated to the
public domain, CC0), cut to the first 251 rows of each window, without the `#` comment lines.
`expected.json` holds what alchemlyb 2.5.0 with pymbar 4.0.3 computes from the cut files, in kT.
Both are written by `scripts/reference/make_fixture.py`.

`amber-bace-decharge/`: the five windows of the complex / decharge leg of the BACE data set of
alchemtest 1.0.0 (AMBER pmemd, 298 K as the files state, energies in kcal/mol, time in ps;
CC0), cut to the first 50 printed steps of window 0, which then holds a block of averages, and
30 of the others. `amber-tyk2/`: one window of the complex leg of the TYK2 data set (300 K,
CC0), cut to 3 printed steps; it has a record at step 0, so dV/dλ has one row more than the
MBAR energies. The lines that name the machine the data came from are emptied. Each
`expected.json` holds what alchemlyb 2.5.0 with pymbar 4.0.3 computes from the cut files, in kT.
All are written by `scripts/reference/make_amber_fixture.py`.

`harmonic.ts`: seeded samples of harmonic oscillators, whose free energy differences are known
exactly.
