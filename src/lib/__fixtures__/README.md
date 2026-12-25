# Test fixtures

`benzene-coulomb/`: the five windows of the Coulomb leg of the benzene-in-water data set of
alchemtest 1.0.0 (GROMACS, 300 K, energies in kJ/mol, time in ps; data set dedicated to the
public domain, CC0), cut to the first 251 rows of each window, without the `#` comment lines.
`expected.json` holds what alchemlyb 2.5.0 with pymbar 4.0.3 computes from the cut files, in kT.
Both are written by `scripts/reference/make_fixture.py`.

`harmonic.ts`: seeded samples of harmonic oscillators, whose free energy differences are known
exactly.
