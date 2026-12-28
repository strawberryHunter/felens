Reference: alchemlyb 2.5.0, pymbar 4.0.3, alchemtest 1.0.0. FELens ran under Node.js v22.24.0; the last digits of the differences depend on its version. Differences of ΔF and of its error are absolute, in kT.

Reading and the estimators on all rows. The estimator cells give the largest difference of ΔF / of its error (/ of the MBAR overlap matrix) over all pairs of states.

| data set / leg | files | values read | not identical | TI | BAR | MBAR |
|---|---|---|---|---|---|---|
| amber_bace / complex-decharge | 5 | 25000 | 0 | 1.8e-15 / 6.9e-18 | 3.6e-15 / 2.3e-16 | 7.1e-15 / 6.6e-17 / 1.1e-15 |
| amber_bace / complex-recharge | 5 | 25000 | 0 | 2.2e-15 / 1.0e-17 | 3.1e-15 / 2.5e-16 | 5.3e-15 / 2.0e-16 / 1.7e-15 |
| amber_bace / complex-vdw | 12 | 102000 | 0 | 1.3e-15 / 2.8e-17 | 6.2e-15 / 5.6e-16 | 5.1e-15 / 3.3e-16 / 1.4e-15 |
| amber_bace / solvated-decharge | 5 | 25000 | 0 | 1.8e-15 / 1.4e-17 | 2.2e-15 / 2.4e-16 | 3.6e-15 / 9.0e-17 / 1.1e-15 |
| amber_bace / solvated-recharge | 5 | 25000 | 0 | 1.3e-15 / 1.2e-17 | 4.4e-16 / 7.4e-16 | 2.2e-15 / 9.1e-17 / 7.2e-16 |
| amber_bace / solvated-vdw | 12 | 102000 | 0 | 1.3e-15 / 2.8e-17 | 7.1e-15 / 4.9e-16 | 9.3e-15 / 5.6e-16 / 3.1e-15 |
| amber_bace_improper / vdw | 12 | 95000 | 0 | 3.6e-15 / 4.2e-17 | both refuse | 2.1e-14 / 1.1e-15 / 3.6e-15 |
| amber_simplesolvated / charge | 5 | 7500 | 0 | 2.8e-14 / 4.2e-17 | no reference | no reference |
| amber_simplesolvated / vdw | 12 | 18000 | 0 | 7.1e-15 / 5.6e-17 | no reference | no reference |
| amber_testfiles / high_and_wrong_number_of_mbar_windows | 1 | 0 | 0 | no reference | no reference | no reference |
| amber_testfiles / no_atomic_section | 1 | 0 | 0 | no reference | no reference | no reference |
| amber_testfiles / no_control_data | 1 | 0 | 0 | no reference | no reference | no reference |
| amber_testfiles / no_dHdl_data_points | 1 | 21 | 0 | no reference | no reference | no reference |
| amber_testfiles / no_free_energy_info | 1 | 0 | 0 | no reference | no reference | no reference |
| amber_testfiles / no_results_section | 1 | 0 | 0 | no reference | no reference | no reference |
| amber_testfiles / no_spaces_around_equal | 1 | 3 | 0 | no reference | no reference | no reference |
| amber_testfiles / no_starting_simulation_time | 1 | 0 | 0 | no reference | no reference | no reference |
| amber_testfiles / no_temp0_set | 1 | 0 | 0 | no reference | no reference | no reference |
| amber_testfiles / no_useful_data | 1 | 0 | 0 | no reference | no reference | no reference |
| amber_testfiles / none_in_mbar | 1 | 0 | 0 | no reference | no reference | no reference |
| amber_testfiles / not_finished_run | 1 | 47 | 0 | no reference | no reference | no reference |
| amber_tyk2 / complex | 12 | 510036 | 0 | 6.4e-14 / 2.8e-17 | 1.4e-14 / 3.3e-15 | 2.1e-14 / 6.1e-15 / 1.5e-14 |
| amber_tyk2 / solvated | 12 | 510036 | 0 | 5.0e-14 / 8.3e-17 | 7.1e-15 / 2.5e-15 | 2.8e-14 / 1.2e-14 / 5.4e-15 |

Total: 109 files, 1444643 values read and compared, 0 not bit-identical, largest relative difference 0.

Files that alchemlyb refuses and FELens refuses too (9), with the reason each gives:

| data set / leg | file | alchemlyb | FELens |
|---|---|---|---|
| amber_testfiles / high_and_wrong_number_of_mbar_windows | high_and_wrong_number_of_mbar_windows.out.bz2 | ValueError: the number of lambda windows read (22) is different from what expected (21) | The file lists 22 λ values for the MBAR energies but states mbar_states = 21. |
| amber_testfiles / no_atomic_section | no_atomic_section.out.bz2 | ValueError: no "ATOMIC" section found in file no_atomic_section.out.bz2 | No "ATOMIC COORDINATES" section: the file ends before the run started. |
| amber_testfiles / no_control_data | no_control_data.out.bz2 | ValueError: no "CONTROL DATA" section found in file no_control_data.out.bz2 | No "CONTROL DATA" section: this is not the output file (mdout) of an AMBER run. |
| amber_testfiles / no_free_energy_info | no_free_energy_info.out.bz2 | ValueError: no free energy section found in file no_free_energy_info.out.bz2 | No free-energy section with "clambda": the run was not a free-energy run (icfe = 1). |
| amber_testfiles / no_results_section | no_results_section.out.bz2 | ValueError: no "RESULTS" section found in file no_results_section.out.bz2 | No "RESULTS" section: the file ends before the first step was written. |
| amber_testfiles / no_starting_simulation_time | no_starting_simulation_time.out.bz2 | ValueError: No starting simulation time in file no_starting_simulation_time.out.bz2 | The file does not state the time the run started at (begin time read from input coords). |
| amber_testfiles / no_temp0_set | no_temp0_set.out.bz2 | ValueError: no valid "temp0" record found in file no_temp0_set.out.bz2 | No "temp0" record: the file does not state the temperature of the run. Runs without temperature control are not read. |
| amber_testfiles / no_useful_data | no_useful_data.out.bz2 | ValueError: file no_useful_data.out.bz2 does not contain any data. | The file holds no data. |
| amber_testfiles / none_in_mbar | none_in_mbar.out.bz2 | ValueError: Something strange parsing the following MBAR section.
Maybe the mbar_lambda values are incorrect? | MBAR block 3 has no energy at λ = 0.2500, which the header of the file lists. |

Decorrelation and convergence. "Rows kept" counts the files whose kept rows are the same rows as in alchemlyb. Convergence gives the largest difference over the 10 forward and 10 backward values and their errors, for TI / BAR / MBAR.

| data set / leg | rows kept, dH/dλ | rows kept, u_nk | rows kept with burn-in removal | TI on kept rows | BAR on kept rows | MBAR on kept rows | convergence |
|---|---|---|---|---|---|---|---|
| amber_bace / complex-decharge | 5 of 5 | 5 of 5 | 10 of 10 | 8.9e-16 / 1.4e-17 | 2.7e-15 / 3.2e-16 | 1.8e-15 / 6.2e-17 / 6.1e-16 | 3.6e-15 / 5.3e-15 / 8.9e-15 |
| amber_bace / complex-recharge | 5 of 5 | 5 of 5 | 10 of 10 | 8.9e-16 / 3.5e-18 | 2.7e-15 / 1.4e-15 | 3.6e-15 / 1.0e-16 / 7.2e-16 | 2.2e-15 / 3.1e-15 / 7.1e-15 |
| amber_bace / complex-vdw | 12 of 12 | 12 of 12 | 24 of 24 | 4.4e-16 / 2.8e-17 | 6.2e-15 / 6.9e-16 | 8.9e-15 / 6.4e-16 / 1.4e-15 | 1.3e-15 / 4.9e-15 / 7.1e-15 |
| amber_bace / solvated-decharge | 5 of 5 | 5 of 5 | 10 of 10 | 1.8e-15 / 6.9e-18 | 1.8e-15 / 2.0e-16 | 8.9e-16 / 1.1e-16 / 5.0e-16 | 3.6e-15 / 3.6e-15 / 5.3e-15 |
| amber_bace / solvated-recharge | 5 of 5 | 5 of 5 | 10 of 10 | 8.9e-16 / 6.9e-18 | 2.7e-15 / 1.1e-15 | 4.0e-15 / 1.2e-16 / 1.1e-15 | 1.8e-15 / 4.0e-15 / 4.4e-15 |
| amber_bace / solvated-vdw | 12 of 12 | 12 of 12 | 24 of 24 | 8.9e-16 / 2.1e-17 | 6.2e-15 / 4.6e-16 | 9.3e-15 / 4.5e-16 / 1.7e-15 | 2.2e-15 / 7.1e-15 / 9.8e-15 |
| amber_bace_improper / vdw | 12 of 12 | 11 of 11 | 23 of 23 | 3.6e-15 / 2.8e-17 | both refuse | 8.0e-15 / 1.5e-15 / 2.5e-15 | 5.3e-15 / both refuse / alchemlyb failed |
| amber_simplesolvated / charge | 5 of 5 | 0 of 0 | 5 of 5 | 2.8e-14 / 5.6e-17 | no reference | no reference | 4.3e-14 / no reference / no reference |
| amber_simplesolvated / vdw | 12 of 12 | 0 of 0 | 12 of 12 | 8.0e-15 / 8.3e-17 | no reference | no reference | 2.0e-14 / no reference / no reference |
| amber_testfiles / high_and_wrong_number_of_mbar_windows | 0 of 0 | 0 of 0 | 0 of 0 | no reference | no reference | no reference | no reference / no reference / no reference |
| amber_testfiles / no_atomic_section | 0 of 0 | 0 of 0 | 0 of 0 | no reference | no reference | no reference | no reference / no reference / no reference |
| amber_testfiles / no_control_data | 0 of 0 | 0 of 0 | 0 of 0 | no reference | no reference | no reference | no reference / no reference / no reference |
| amber_testfiles / no_dHdl_data_points | 0 of 0 | 1 of 1 | 1 of 1 | no reference | no reference | no reference | no reference / no reference / no reference |
| amber_testfiles / no_free_energy_info | 0 of 0 | 0 of 0 | 0 of 0 | no reference | no reference | no reference | no reference / no reference / no reference |
| amber_testfiles / no_results_section | 0 of 0 | 0 of 0 | 0 of 0 | no reference | no reference | no reference | no reference / no reference / no reference |
| amber_testfiles / no_spaces_around_equal | 0 of 0 | 0 of 0 | 1 of 1 | no reference | no reference | no reference | no reference / no reference / no reference |
| amber_testfiles / no_starting_simulation_time | 0 of 0 | 0 of 0 | 0 of 0 | no reference | no reference | no reference | no reference / no reference / no reference |
| amber_testfiles / no_temp0_set | 0 of 0 | 0 of 0 | 0 of 0 | no reference | no reference | no reference | no reference / no reference / no reference |
| amber_testfiles / no_useful_data | 0 of 0 | 0 of 0 | 0 of 0 | no reference | no reference | no reference | no reference / no reference / no reference |
| amber_testfiles / none_in_mbar | 0 of 0 | 0 of 0 | 0 of 0 | no reference | no reference | no reference | no reference / no reference / no reference |
| amber_testfiles / not_finished_run | 1 of 1 | 1 of 1 | 2 of 2 | no reference | no reference | no reference | no reference / no reference / no reference |
| amber_tyk2 / complex | 12 of 12 | 12 of 12 | 24 of 24 | 5.7e-14 / 6.9e-17 | 1.4e-14 / 5.6e-15 | 1.1e-13 / 5.8e-15 / 3.8e-15 | 5.0e-14 / 2.1e-14 / 1.1e-13 |
| amber_tyk2 / solvated | 12 of 12 | 12 of 12 | 24 of 24 | 3.6e-14 / 8.3e-17 | 2.1e-14 / 1.1e-14 | 6.4e-14 / 4.7e-15 / 5.4e-15 | 5.0e-14 / 2.1e-14 / 1.4e-13 |

Total: the kept rows are the same in 359 of 359 decorrelations.

Complex minus solvent, worked out as on the page: the files sorted into legs, the legs paired by the names of their folders, every leg taken from its first to its last sampled state. In kcal/mol; in brackets the differences of the value / of its error from the same sums over the legs of alchemlyb, in kT.

| data set | legs | rows | TI | BAR | MBAR |
|---|---|---|---|---|---|
| amber_bace | complex (decharge + recharge + vdw) − solvated (decharge + recharge + vdw) | all | -0.55 ± 0.07 (3.1e-15 / 0) | -0.56 ± 0.05 (3.6e-15 / 3.5e-16) | -0.58 ± 0.07 (8.0e-15 / 2.8e-17) |
| amber_bace | complex (decharge + recharge + vdw) − solvated (decharge + recharge + vdw) | kept | -0.51 ± 0.10 (1.8e-15 / 0) | -0.52 ± 0.07 (9.8e-15 / 1.5e-16) | -0.55 ± 0.09 (6.2e-15 / 2.8e-16) |
| amber_tyk2 | complex − solvated | all | 0.29 ± 0.08 (9.2e-14 / 5.6e-17) | 0.27 ± 0.06 (1.4e-14 / 2.8e-17) | 0.29 ± 0.07 (2.1e-14 / 5.8e-15) |
| amber_tyk2 | complex − solvated | kept | 0.35 ± 0.11 (5.7e-14 / 5.6e-17) | 0.20 ± 0.09 (0 / 5.6e-17) | 0.22 ± 0.11 (5.0e-14 / 8.9e-16) |

Limits: values read 1e-12 (relative); ΔF and errors TI 1e-10, BAR 1e-8, MBAR 1e-8 kT; 0.000001 relative to max(1, |value|) where the reference error is above 10 kT.

Notes on the reference:
- amber_bace_improper / vdw MBAR: alchemlyb MBAR() with its default start from BAR raised ValueError: Shape of passed values is (10, 10), indices imply (11, 11); the reference is MBAR(initial_f_k=None)
- amber_bace_improper / vdw MBAR on kept rows: alchemlyb MBAR() with its default start from BAR raised ValueError: Shape of passed values is (10, 10), indices imply (11, 11); the reference is MBAR(initial_f_k=None)
- amber_bace_improper / vdw convergence MBAR: alchemlyb raised ValueError: Shape of passed values is (10, 10), indices imply (11, 11); FELens gave a result that could not be compared
- amber_testfiles / no_spaces_around_equal file 0 dhdl: alchemlyb raised ParameterError: Sample covariance sigma_AB^2 = 0 -- cannot compute statistical inefficiency; FELens kept 1 rows

No difference above the limits.
