Reference: alchemlyb 2.5.0, pymbar 4.0.3, alchemtest 1.0.0. All differences are in kT.

| data set / leg | files | values read | not identical | largest rel. diff. read | TI ΔF / error | BAR ΔF / error | MBAR ΔF / error | MBAR overlap |
|---|---|---|---|---|---|---|---|---|
| ABFE / complex | 30 | 1231230 | 0 | 0 | 2.4e-15 / 8.3e-17 | 6.5e-15 / 7.8e-16 | 3.0e-14 / 3.0e-15 | 7.8e-15 |
| ABFE / ligand | 20 | 560560 | 0 | 0 | 5.0e-15 / 9.7e-17 | 7.9e-15 / 4.3e-16 | 1.1e-13 / 1.4e-14 | 2.6e-14 |
| benzene / Coulomb | 5 | 200050 | 0 | 0 | 1.1e-15 / 2.8e-17 | 4.5e-15 / 1.5e-16 | 8.9e-15 / 1.5e-16 | 3.4e-15 |
| benzene / VDW | 16 | 1344336 | 0 | 0 | 1.6e-15 / 2.8e-17 | 5.7e-15 / 4.6e-16 | 1.5e-13 / 4.9e-15 | 2.0e-14 |
| ethanol / Coulomb | 14 | 1470490 | 0 | 0 | 2.3e-15 / 1.4e-17 | 3.5e-15 / 7.7e-16 | 1.4e-14 / 1.3e-12 | 7.4e-15 |
| ethanol / VDW | 13 | 1365455 | 0 | 0 | 4.2e-15 / 6.2e-17 | 6.2e-15 / 1.0e-15 | 3.9e-13 / 1.3e-13 | 1.5e-14 |
| expanded_ensemble_case_1 / AllStates | 1 | 1746570 | 0 | 0 | 6.1e-15 / 5.6e-17 | 5.2e-15 / 2.3e-16 | 3.7e-12 / 2.6e-13 | 1.9e-12 |
| expanded_ensemble_case_2 / AllStates | 2 | 1744596 | 0 | 0 | 7.5e-15 / 5.6e-17 | 4.9e-15 / 2.2e-16 | 2.4e-12 / 5.1e-13 | 3.0e-12 |
| expanded_ensemble_case_3 / AllStates | 32 | 2826390 | 0 | 0 | 4.7e-15 / 4.2e-17 | 4.0e-15 / 2.2e-16 | 3.0e-12 / 4.7e-13 | 3.1e-12 |
| water_particle_with_potential_energy / AllStates | 38 | 940424 | 0 | 0 | 2.1e-15 / 2.1e-17 | 1.5e-14 / 9.2e-16 | 1.6e-14 / 3.3e-16 | 9.7e-17 |
| water_particle_with_total_energy / AllStates | 38 | 940424 | 0 | 0 | 2.2e-15 / 2.8e-17 | 9.9e-15 / 1.3e-15 | 1.7e-14 / 6.4e-15 | 7.0e-14 |
| water_particle_without_energy / AllStates | 38 | 940424 | 0 | 0 | 1.7e-15 / 2.8e-17 | 3.3e-15 / 3.7e-15 | 6.6e-14 / 9.4e-16 | 1.9e-15 |

Total: 247 files, 15310949 values read and compared, 0 not bit-identical, largest relative difference 0.
Limits: values read 1e-12 (relative); ΔF and errors TI 1e-10, BAR 1e-8, MBAR 1e-8 kT relative to max(1, |value|).

Notes on the reference:
- ethanol / Coulomb MBAR: alchemlyb MBAR() with its default start from BAR raised IndexingError: Too many indexers; the reference is MBAR(initial_f_k=None)
- ethanol / VDW MBAR: alchemlyb MBAR() with its default start from BAR raised IndexingError: Too many indexers; the reference is MBAR(initial_f_k=None)
No difference above the limits.
