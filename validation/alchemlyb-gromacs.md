Reference: alchemlyb 2.5.0, pymbar 4.0.3, alchemtest 1.0.0. FELens ran under Node.js v22.24.0; the last digits of the differences depend on its version. Differences of ΔF and of its error are absolute, in kT.

Reading and the estimators on all rows. The estimator cells give the largest difference of ΔF / of its error (/ of the MBAR overlap matrix) over all pairs of states.

| data set / leg | files | values read | not identical | TI | BAR | MBAR |
|---|---|---|---|---|---|---|
| ABFE / complex | 30 | 1231230 | 0 | 2.1e-14 / 8.3e-17 | 1.2e-14 / 7.8e-16 | 1.8e-14 / 1.6e-15 / 2.1e-15 |
| ABFE / ligand | 20 | 560560 | 0 | 7.1e-15 / 9.7e-17 | 1.1e-14 / 4.3e-16 | 3.0e-14 / 1.5e-15 / 3.1e-15 |
| benzene / Coulomb | 5 | 200050 | 0 | 2.7e-15 / 2.8e-17 | 6.7e-15 / 1.5e-16 | 6.7e-15 / 5.5e-17 / 2.2e-15 |
| benzene / VDW | 16 | 1344336 | 0 | 1.8e-15 / 2.8e-17 | 8.4e-15 / 4.6e-16 | 3.7e-14 / 4.6e-16 / 2.5e-15 |
| ethanol / Coulomb | 14 | 1470490 | 0 | 1.1e-14 / 1.4e-17 | 1.1e-14 / 7.7e-16 | 8.5e-13 / 1.8e-12 / 3.5e-13 |
| ethanol / VDW | 13 | 1365455 | 0 | 7.5e-15 / 6.2e-17 | 6.2e-15 / 1.0e-15 | 3.7e-13 / 5.8e-13 / 3.2e-13 |
| expanded_ensemble_case_1 / AllStates | 1 | 1746570 | 0 | 2.8e-14 / 5.6e-17 | 2.1e-14 / 2.3e-16 | 3.9e-12 / 5.1e-13 / 2.0e-12 |
| expanded_ensemble_case_2 / AllStates | 2 | 1744596 | 0 | 2.8e-14 / 5.6e-17 | 1.4e-14 / 2.2e-16 | 4.0e-12 / 9.4e-13 / 1.5e-12 |
| expanded_ensemble_case_3 / AllStates | 32 | 2826390 | 0 | 4.3e-14 / 4.2e-17 | 1.4e-14 / 2.1e-16 | 4.0e-12 / 5.4e-13 / 1.7e-12 |
| water_particle_with_potential_energy / AllStates | 38 | 940424 | 0 | 8.9e-15 / 2.1e-17 | 1.7e-14 / 9.2e-16 | 2.9e-13 / 5.7e-14 / 2.1e-13 |
| water_particle_with_total_energy / AllStates | 38 | 940424 | 0 | 7.1e-15 / 2.8e-17 | 1.1e-14 / 1.3e-15 | 1.3e-13 / 3.1e-14 / 1.8e-13 |
| water_particle_without_energy / AllStates | 38 | 940424 | 0 | 3.6e-15 / 2.8e-17 | 4.4e-15 / 3.7e-15 | 1.4e-14 / 2.2e-15 / 2.9e-15 |

Total: 247 files, 15310949 values read and compared, 0 not bit-identical, largest relative difference 0.

Decorrelation and convergence. "Rows kept" counts the files whose kept rows are the same rows as in alchemlyb. Convergence gives the largest difference over the 10 forward and 10 backward values and their errors, for TI / BAR / MBAR.

| data set / leg | rows kept, dH/dλ | rows kept, u_nk | rows kept with burn-in removal | TI on kept rows | BAR on kept rows | MBAR on kept rows | convergence |
|---|---|---|---|---|---|---|---|
| ABFE / complex | 30 of 30 | 30 of 30 | 60 of 60 | 2.1e-14 / 5.6e-17 | 1.4e-14 / 6.2e-16 | 6.8e-14 / 3.4e-15 / 1.7e-15 | 2.1e-14 / 2.1e-14 / 9.9e-14 |
| ABFE / ligand | 20 of 20 | 20 of 20 | 40 of 40 | 7.1e-15 / 6.9e-17 | 8.9e-15 / 4.9e-16 | 9.6e-14 / 9.2e-15 / 5.8e-15 | 1.1e-14 / 1.4e-14 / 8.7e-14 |
| benzene / Coulomb | 5 of 5 | 5 of 5 | 10 of 10 | 4.9e-15 / 2.8e-17 | 7.1e-15 / 2.5e-16 | 3.6e-15 / 3.6e-17 / 1.1e-15 | 3.1e-15 / 9.8e-15 / 7.1e-15 |
| benzene / VDW | 16 of 16 | 16 of 16 | 32 of 32 | 1.8e-15 / 2.8e-17 | 1.6e-14 / 4.6e-16 | 5.2e-14 / 7.1e-16 / 4.2e-15 | 4.9e-15 / 1.9e-14 / 1.1e-13 |
| ethanol / Coulomb | 14 of 14 | 14 of 14 | 28 of 28 | 3.6e-15 / 1.7e-17 | 1.6e-14 / 3.5e-15 | 6.2e-13 / 9.7e-13 / 3.3e-13 | 8.9e-15 / 1.1e-14 / alchemlyb failed |
| ethanol / VDW | 13 of 13 | 13 of 13 | 26 of 26 | 2.7e-15 / 4.2e-17 | 9.1e-15 / 6.2e-15 | 5.1e-13 / 3.1e-13 / 4.3e-13 | 8.0e-15 / 1.8e-14 / alchemlyb failed |
| expanded_ensemble_case_1 / AllStates | 1 of 1 | 1 of 1 | 0 of 0 | 1.4e-14 / 4.4e-16 | both refuse | 4.5e-12 / 1.0e-9 / 2.2e-12 | both refuse / both refuse / both refuse |
| expanded_ensemble_case_2 / AllStates | 2 of 2 | 2 of 2 | 0 of 0 | 2.8e-14 / 4.4e-16 | both refuse | 2.3e-10 / 4.4e-4 / 4.2e-11 | both refuse / both refuse / both refuse |
| expanded_ensemble_case_3 / AllStates | 32 of 32 | 32 of 32 | 64 of 64 | 3.6e-14 / 6.9e-17 | 1.4e-14 / 4.1e-16 | 3.5e-12 / 2.0e-12 / 1.6e-12 | 5.7e-14 / 2.8e-14 / 2.9e-12 |
| water_particle_with_potential_energy / AllStates | 38 of 38 | 38 of 38 | 76 of 76 | 1.1e-14 / 2.8e-17 | 6.7e-15 / 7.7e-16 | 1.7e-13 / 8.0e-14 / 3.0e-13 | 5.3e-15 / 1.6e-14 / 7.4e-13 |
| water_particle_with_total_energy / AllStates | 38 of 38 | 38 of 38 | 76 of 76 | 3.6e-15 / 2.8e-17 | 1.1e-14 / 1.1e-15 | 1.8e-13 / 3.4e-14 / 1.3e-13 | 5.3e-15 / 7.1e-15 / 2.9e-13 |
| water_particle_without_energy / AllStates | 38 of 38 | 38 of 38 | 76 of 76 | 7.1e-15 / 2.8e-17 | 7.1e-15 / 1.8e-15 | 1.5e-14 / 1.9e-15 / 2.4e-15 | 3.6e-15 / 5.3e-15 / 3.7e-14 |

Total: the kept rows are the same in 982 of 982 decorrelations.

Complex minus solvent, worked out as on the page: the files sorted into legs, the legs paired by the names of their folders, every leg taken from its first to its last sampled state. In kcal/mol; in brackets the differences of the value / of its error from the same sums over the legs of alchemlyb, in kT.

| data set | legs | rows | TI | BAR | MBAR |
|---|---|---|---|---|---|
| ABFE | complex − ligand | all | 13.74 ± 0.11 (3.6e-15 / 8.3e-17) | 13.82 ± 0.08 (7.1e-15 / 2.8e-17) | 14.00 ± 0.10 (1.8e-14 / 2.5e-16) |
| ABFE | complex − ligand | kept | 13.79 ± 0.15 (7.1e-15 / 0) | 13.97 ± 0.11 (7.1e-15 / 1.7e-16) | 14.19 ± 0.13 (1.4e-13 / 4.2e-15) |

Limits: values read 1e-12 (relative); ΔF and errors TI 1e-10, BAR 1e-8, MBAR 1e-8 kT; 0.000001 relative to max(1, |value|) where the reference error is above 10 kT.

Notes on the reference:
- ethanol / Coulomb MBAR: alchemlyb MBAR() with its default start from BAR raised IndexingError: Too many indexers; the reference is MBAR(initial_f_k=None)
- ethanol / Coulomb MBAR on kept rows: alchemlyb MBAR() with its default start from BAR raised IndexingError: Too many indexers; the reference is MBAR(initial_f_k=None)
- ethanol / Coulomb convergence MBAR: alchemlyb raised IndexingError: Too many indexers; FELens gave a result that could not be compared
- ethanol / VDW MBAR: alchemlyb MBAR() with its default start from BAR raised IndexingError: Too many indexers; the reference is MBAR(initial_f_k=None)
- ethanol / VDW MBAR on kept rows: alchemlyb MBAR() with its default start from BAR raised IndexingError: Too many indexers; the reference is MBAR(initial_f_k=None)
- ethanol / VDW convergence MBAR: alchemlyb raised IndexingError: Too many indexers; FELens gave a result that could not be compared
- expanded_ensemble_case_1 / AllStates MBAR on kept rows: alchemlyb MBAR() with its default start from BAR raised ValueError: Shape of passed values is (20, 20), indices imply (24, 24); the reference is MBAR(initial_f_k=None)
- expanded_ensemble_case_1 / AllStates MBAR on kept rows: from the answer worked out to 50 digits FELens is 5.7e-14 / 8.6e-14 kT away, alchemlyb 4.5e-12 / 1.0e-9 kT
- expanded_ensemble_case_2 / AllStates MBAR on kept rows: alchemlyb MBAR() with its default start from BAR raised ValueError: Shape of passed values is (10, 10), indices imply (16, 16); the reference is MBAR(initial_f_k=None)
- expanded_ensemble_case_2 / AllStates MBAR on kept rows: the reference has errors up to 349 kT (states without overlap), so the limit 0.000001 relative to max(1, |value|) was used against the answer worked out to 50 digits; the largest relative difference is 2.3e-10
- expanded_ensemble_case_2 / AllStates MBAR on kept rows: from the answer worked out to 50 digits FELens is 7.8e-12 / 7.8e-8 kT away, alchemlyb 2.2e-10 / 4.4e-4 kT

No difference above the limits.
