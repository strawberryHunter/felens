# Cycle closure compared with cinnabar

cinnabar 0.6.1; written by `npm run compare-cinnabar`. Largest absolute differences, in kcal/mol.

| networks | pairs | cycles listed by FELens | all cycles in cinnabar | sum around a cycle and its error | ΔΔG after closure | its error |
|---|---|---|---|---|---|---|
| the example of cinnabar (36 ligands) | 58 | 48 | 141 (up to 6 pairs) | 5.6e-16 | 1.9e-14 | 7.2e-16 |
| 300 random networks (4 to 12 ligands) | 3125 | 1194 | 3411 | 3.6e-15 | 4.6e-12 | 1.6e-12 |

FELens lists the cycles that are the shortest for at least one of their pairs; in every network these are the ones among the cycles of cinnabar for which that holds.

No difference above the limit.
