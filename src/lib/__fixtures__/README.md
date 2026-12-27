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

`gmx-edr/`: GROMACS energy files (`.edr`) that hold free-energy data, from small runs made for
this project with GROMACS 2025.4 (`scripts/reference/make_edr_runs.py --steps 300 --fixture`):
one SPC water molecule decoupled in 347 SPC waters at 300 K, energies in kJ/mol, time in ps, a
sample every 0.02 ps. `npt/lambda_0` to `lambda_5` are the six windows of one leg (charges, then
Lennard-Jones; with dH/dλ, the total energy and pV), `expanded/run` moves between the six states,
`histogram/lambda_1` stores histograms instead of values, and `separate/lambda_1` is a run with
the default separate `dhdl.xvg`, whose `.edr` holds no free-energy data. Next to each `.edr` is
the `dhdl.xvg` that `gmx energy -odh` wrote from it (for `separate`, the one mdrun wrote),
without the `#` comment lines, which name the machine. They are 0.6 ps long: test files for the
reader, not free energies.

`mbar-no-overlap.json`: the reduced potentials (kT) of the 38 rows that alchemlyb keeps when it
thins the data set `expanded_ensemble_case_2` of alchemtest 1.0.0 (GROMACS, 300 K; CC0), as
`u[state][row]`, the number of rows drawn from each of the 28 states, and the MBAR free energies
and errors from the first state (kT), worked out to 50 digits. Most of those states hardly overlap.
Written by `scripts/reference/mbar_exact.py`.

`harmonic.ts`: seeded samples of harmonic oscillators, whose free energy differences are known
exactly.
