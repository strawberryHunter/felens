# FELens .edr reader against gmx energy

Reference: `gmx energy -odh` of the GROMACS version that made each run. Energies in the files are kJ/mol; the estimator differences are in kT at 300 K, relative to max(1, |value|).

- GROMACS 2025.4-conda_forge (tables read by alchemlyb 2.5.0, pymbar 4.0.3)
- GROMACS 2024.5-conda_forge (tables read by alchemlyb 2.5.0, pymbar 4.0.3)

Reading. "As printed" compares every stored value of the .edr, rounded to the digits gmx energy prints (%.8g, the time %.4f), with the number in the table GROMACS wrote. "Table" compares what FELens builds from those rounded values (times in ps, state of every sample, dH/dλ and reduced potentials in kT) with what its dhdl.xvg reader gives for the GROMACS table, bit for bit.

| GROMACS · file | samples | columns | values as printed | differ | table numbers | differ |
|---|---|---|---|---|---|---|
| 2025.4-conda_forge · decimals/lambda_3/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2025.4-conda_forge · expanded/run/ener.edr | 1001 | state, energy, 2 dH/dλ, 6 ΔH | 11011 | 0 | 10010 | 0 |
| 2025.4-conda_forge · npt/lambda_0/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2025.4-conda_forge · npt/lambda_1/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2025.4-conda_forge · npt/lambda_2/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2025.4-conda_forge · npt/lambda_3/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2025.4-conda_forge · npt/lambda_4/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2025.4-conda_forge · npt/lambda_5/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2025.4-conda_forge · nvt/lambda_0/ener.edr | 501 | 6 ΔH | 3507 | 0 | 4008 | 0 |
| 2025.4-conda_forge · nvt/lambda_1/ener.edr | 501 | 6 ΔH | 3507 | 0 | 4008 | 0 |
| 2025.4-conda_forge · nvt/lambda_2/ener.edr | 501 | 6 ΔH | 3507 | 0 | 4008 | 0 |
| 2025.4-conda_forge · nvt/lambda_3/ener.edr | 501 | 6 ΔH | 3507 | 0 | 4008 | 0 |
| 2025.4-conda_forge · nvt/lambda_4/ener.edr | 501 | 6 ΔH | 3507 | 0 | 4008 | 0 |
| 2025.4-conda_forge · nvt/lambda_5/ener.edr | 501 | 6 ΔH | 3507 | 0 | 4008 | 0 |
| 2025.4-conda_forge · potential/lambda_1/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2025.4-conda_forge · restart/appended/ener.edr | 497 | energy, 2 dH/dλ, 6 ΔH, pV | 5467 | 0 | 4970 | 0 |
| 2025.4-conda_forge · restart/parts/ener.edr | 256 | energy, 2 dH/dλ, 6 ΔH, pV | 2816 | 0 | 2560 | 0 |
| 2025.4-conda_forge · restart/parts/ener.part0002.edr | 246 | energy, 2 dH/dλ, 6 ΔH, pV | 2706 | 0 | 2460 | 0 |
| 2024.5-conda_forge · decimals/lambda_3/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2024.5-conda_forge · expanded/run/ener.edr | 1001 | state, energy, 2 dH/dλ, 6 ΔH | 11011 | 0 | 10010 | 0 |
| 2024.5-conda_forge · npt/lambda_0/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2024.5-conda_forge · npt/lambda_1/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2024.5-conda_forge · npt/lambda_2/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2024.5-conda_forge · npt/lambda_3/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2024.5-conda_forge · npt/lambda_4/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2024.5-conda_forge · npt/lambda_5/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2024.5-conda_forge · nvt/lambda_0/ener.edr | 501 | 6 ΔH | 3507 | 0 | 4008 | 0 |
| 2024.5-conda_forge · nvt/lambda_1/ener.edr | 501 | 6 ΔH | 3507 | 0 | 4008 | 0 |
| 2024.5-conda_forge · nvt/lambda_2/ener.edr | 501 | 6 ΔH | 3507 | 0 | 4008 | 0 |
| 2024.5-conda_forge · nvt/lambda_3/ener.edr | 501 | 6 ΔH | 3507 | 0 | 4008 | 0 |
| 2024.5-conda_forge · nvt/lambda_4/ener.edr | 501 | 6 ΔH | 3507 | 0 | 4008 | 0 |
| 2024.5-conda_forge · nvt/lambda_5/ener.edr | 501 | 6 ΔH | 3507 | 0 | 4008 | 0 |
| 2024.5-conda_forge · potential/lambda_1/ener.edr | 501 | energy, 2 dH/dλ, 6 ΔH, pV | 5511 | 0 | 5010 | 0 |
| 2024.5-conda_forge · restart/appended/ener.edr | 497 | energy, 2 dH/dλ, 6 ΔH, pV | 5467 | 0 | 4970 | 0 |
| 2024.5-conda_forge · restart/parts/ener.edr | 256 | energy, 2 dH/dλ, 6 ΔH, pV | 2816 | 0 | 2560 | 0 |
| 2024.5-conda_forge · restart/parts/ener.part0002.edr | 246 | energy, 2 dH/dλ, 6 ΔH, pV | 2706 | 0 | 2460 | 0 |

Total: 36 files, 174260 values compared with the printed numbers, 0 differ; 168256 numbers of the tables compared, 0 not bit-identical.

Energy files without values to read (4), with what FELens says:

| GROMACS · file | FELens |
|---|---|
| 2025.4-conda_forge · histogram/lambda_1/ener.edr | The run stored its ΔH values as histograms (dh-hist-size is not 0). The values themselves are not in the file, so TI, BAR and MBAR cannot use it. |
| 2025.4-conda_forge · separate/lambda_1/ener.edr | The energy file holds no free-energy data. GROMACS keeps them there only when the run sets separate-dhdl-file = no; by default they are in dhdl.xvg. |
| 2024.5-conda_forge · histogram/lambda_1/ener.edr | The run stored its ΔH values as histograms (dh-hist-size is not 0). The values themselves are not in the file, so TI, BAR and MBAR cannot use it. |
| 2024.5-conda_forge · separate/lambda_1/ener.edr | The energy file holds no free-energy data. GROMACS keeps them there only when the run sets separate-dhdl-file = no; by default they are in dhdl.xvg. |

ΔG from the first to the last state: FELens on the .edr files against alchemlyb on the tables GROMACS wrote from them. The cells give the difference of ΔG / of its error (for BAR the errors of the steps added in quadrature). The .edr holds 4-byte floats and the table their eight digits, so the two inputs differ in the eighth digit; the limit is 1.0e-6.

| GROMACS · leg | files | rows | TI, all rows | BAR, all rows | MBAR, all rows | TI, thinned | BAR, thinned | MBAR, thinned |
|---|---|---|---|---|---|---|---|---|
| 2025.4-conda_forge · expanded | 1 | 1001 | 8.2e-9 / 7.6e-11 | 1.2e-9 / both not a number | 3.7e-9 / 6.4e-10 | 8.8e-9 / 5.3e-9 | 4.7e-8 / both not a number | 1.8e-10 / 1.6e-9 |
| 2025.4-conda_forge · npt | 6 | 3006 | 1.2e-9 / 3.8e-11 | 2.2e-10 / 4.3e-10 | 5.1e-10 / 4.6e-10 | 1.5e-9 / 9.8e-10 | 6.6e-9 / 8.1e-9 | 1.9e-9 / 3.3e-9 |
| 2025.4-conda_forge · nvt | 6 | 3006 | no data | 7.4e-10 / 2.6e-10 | 5.9e-10 / 7.9e-11 | no data | 9.1e-10 / 6.1e-10 | 4.6e-10 / 3.2e-9 |
| 2024.5-conda_forge · expanded | 1 | 1001 | 2.3e-9 / 1.6e-9 | 8.6e-10 / 1.8e-10 | 9.4e-10 / 3.6e-10 | 1.4e-11 / 1.7e-10 | 1.1e-9 / 2.6e-10 | 1.2e-9 / 4.8e-10 |
| 2024.5-conda_forge · npt | 6 | 3006 | 1.3e-9 / 7.1e-11 | 1.5e-10 / 8.9e-10 | 4.0e-10 / 9.1e-10 | 1.1e-9 / 7.2e-10 | 1.3e-10 / 1.6e-9 | 1.2e-9 / 4.2e-9 |
| 2024.5-conda_forge · nvt | 6 | 3006 | no data | 8.7e-10 / 1.7e-11 | 2.7e-10 / 4.2e-11 | no data | 6.7e-9 / 5.6e-9 | 3.2e-9 / 1.7e-8 |

Thinning keeps the same number of rows as alchemlyb in 40 of 40 tables. Largest ΔG difference: 4.7e-8 kT.

No difference above the limits.
