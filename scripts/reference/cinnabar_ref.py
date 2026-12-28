"""Writes what cinnabar gives for networks of ligand pairs, for scripts/compare-cinnabar.ts.

    python scripts/reference/cinnabar_ref.py example.csv networks.json

example.csv is the example of cinnabar itself (cinnabar/data/example.csv in its repository): 36
ligands with calculated and measured values. Only the calculated ones are used. 300 random networks
are added, with errors between 0.01 and 1 kcal/mol. Energies are in kcal/mol.
"""
import json
import random
import sys
from importlib.metadata import version

from cinnabar import FEMap
from cinnabar.estimators import MLEEstimator
from openff.units import unit

KCAL = unit.kilocalorie_per_mole


def example(path):
    """The calculated pairs of the file: two ligands, value, two errors that are added in quadrature."""
    pairs, calculated = [], False
    with open(path) as lines:
        for line in lines:
            if line.startswith("#"):
                calculated = calculated or "Calculated" in line
                continue
            if calculated and line.strip():
                a, b, value, error, more = (cell.strip() for cell in line.split(","))
                pairs.append((a, b, float(value), (float(error) ** 2 + float(more) ** 2) ** 0.5))
    if not pairs:
        raise SystemExit(f"{path} holds no calculated pairs")
    return pairs


def drawn(rng):
    """A random connected network: a tree and one to six pairs more, each run in a random direction."""
    count = rng.randint(4, 12)
    edges = {(rng.randrange(i), i) for i in range(1, count)}
    others = [(i, j) for i in range(count) for j in range(i + 1, count) if (i, j) not in edges]
    edges |= set(rng.sample(others, min(len(others), rng.randint(1, 6))))
    pairs = []
    for a, b in sorted(edges, key=lambda _: rng.random()):
        if rng.random() < 0.5:
            a, b = b, a
        pairs.append((f"L{a}", f"L{b}", rng.gauss(0, 2), 10 ** rng.uniform(-2, 0)))
    return pairs


def reference(name, pairs, longest):
    femap = FEMap()
    for a, b, value, error in pairs:
        femap.add_relative_calculation(labelA=a, labelB=b, value=value * KCAL, uncertainty=error * KCAL)
    [(measurements, result)] = MLEEstimator().estimate(femap).values()
    values = {m.labelB: m.DG.to(KCAL).magnitude for m in measurements}
    row = {ligand: i for i, ligand in enumerate(result.ligand_order)}
    c = result.covariance_matrix
    adjusted = [[values[b] - values[a], float((c[row[a], row[a]] + c[row[b], row[b]] - 2 * c[row[a], row[b]]) ** 0.5)] for a, b, _, _ in pairs]
    table = femap.get_cycle_closure_dataframe(max_cycle_length=longest)
    cycles = [[list(cycle), float(cc), float(z)] for cycle, cc, z in zip(table["cycle"], table["cc (kcal/mol)"], table["cc_unc_normalized"])]
    return {"name": name, "longest": longest, "pairs": pairs, "adjusted": adjusted, "cycles": cycles}


def main():
    source, out = sys.argv[1:]
    rng = random.Random(7)
    networks = [reference("cinnabar example", example(source), 6)]
    for i in range(300):
        pairs = drawn(rng)
        networks.append(reference(f"random {i + 1}", pairs, 12))
    with open(out, "w") as file:
        json.dump({"cinnabar": version("cinnabar"), "networks": networks}, file)
    print(f"{len(networks)} networks, {sum(len(n['pairs']) for n in networks)} pairs, {sum(len(n['cycles']) for n in networks)} cycles")


if __name__ == "__main__":
    main()
