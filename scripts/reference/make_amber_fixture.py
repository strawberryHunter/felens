"""Writes the small AMBER test fixtures under src/lib/__fixtures__.

amber-bace-decharge/  the five windows of the complex/decharge leg of the BACE data set of
                      alchemtest (AMBER pmemd, 298 K, MBAR energies at every printed step), cut
                      to their first printed steps: 50 for the first window, which then holds a
                      block of averages, 30 for the others.
amber-tyk2/           one window of the complex leg of the TYK2 data set (300 K), where the MBAR
                      energies are written 20 times as often as dV/dl, cut to 3 printed steps.

Both data sets are dedicated to the public domain (CC0). AMBER writes kcal/mol and ps; what
alchemlyb computes from the cut files is stored in kT. The lines that name the machine the
data came from are emptied.

    python scripts/reference/make_amber_fixture.py
"""

import bz2
import json
import pathlib
import random
import re
import tempfile

import alchemlyb
import alchemtest
import pymbar
from alchemlyb.convergence import forward_backward_convergence
from alchemlyb.estimators import BAR, MBAR, TI
from alchemlyb.parsing import amber
from alchemlyb.preprocessing import decorrelate_dhdl, decorrelate_u_nk
from alchemtest.amber import load_bace_example, load_tyk2_example

FIXTURES = pathlib.Path(__file__).resolve().parents[2] / "src" / "lib" / "__fixtures__"
MACHINE = re.compile(r"^(\|\s+Executable path:|\| Working directory:|\|\s+Hostname:)")


def cut(text, steps):
    """The file up to the end of its `steps`-th printed step, then the start of the TIMINGS section."""
    lines = text.split("\n")
    results = next(i for i, line in enumerate(lines) if line.startswith("   4.  RESULTS"))
    timings = lines.index("   5.  TIMINGS")
    seen = []
    last_record = None
    for i in range(results, timings):
        if lines[i].startswith(" NSTEP"):
            step = int(re.search(r"NSTEP\s*=\s*(\d+)", lines[i]).group(1))
            if step not in seen:
                if len(seen) == steps:
                    break
                seen.append(step)
            last_record = i
    end = next(i for i in range(last_record, timings) if lines[i].startswith(" ---")) + 1
    kept = lines[:end] + [""] + lines[timings - 1 : timings + 2]
    kept = [MACHINE.match(line).group(1) if MACHINE.match(line) else line for line in kept]
    out = "\n".join(kept) + "\n"
    assert "/home/" not in out, "a path of the machine is left in the cut file"
    return out


def nan_to_none(matrix):
    return [[None if x != x else float(x) for x in row] for row in matrix]


def times(df):
    return [float(t) for t in df.index.get_level_values("time")]


def convergence(frames, estimator):
    df = forward_backward_convergence(frames, estimator, num=5)
    return {key: [None if x != x else float(x) for x in df[key].values] for key in ("Forward", "Forward_Error", "Backward", "Backward_Error")}


def tables(text, T, tmp, name):
    path = pathlib.Path(tmp) / name
    path.write_text(text)
    return amber.extract(str(path), T=T)


versions = {"alchemlyb": alchemlyb.__version__, "pymbar": pymbar.__version__, "alchemtest": alchemtest.__version__}

with tempfile.TemporaryDirectory() as tmp:
    # BACE, complex / decharge: five windows at 298 K.
    out = FIXTURES / "amber-bace-decharge"
    out.mkdir(parents=True, exist_ok=True)
    T = 298.0  # K, the temp0 of the files
    paths = sorted(load_bace_example()["data"]["complex"]["decharge"])
    dhdls = []
    unks = []
    for i, path in enumerate(paths):
        text = cut(bz2.open(path, "rt").read(), 50 if i == 0 else 30)
        (out / f"{i}.out").write_text(text)
        found = tables(text, T, tmp, f"bace{i}.out")
        dhdls.append(found["dHdl"])
        unks.append(found["u_nk"])
    dhdl = alchemlyb.concat(dhdls)
    unk = alchemlyb.concat(unks)
    ti = TI().fit(dhdl)
    bar = BAR().fit(unk)
    mbar = MBAR().fit(unk)
    # How Python writes numbers with "%6.4f": random ones, and exact ties between two 4-digit numbers.
    rng = random.Random(7)
    numbers = [rng.random() for _ in range(150)] + [k / 32 for k in range(33)] + [k / 16 + 1 / 32 for k in range(16)] + [0.04794, 0.5, 1.0, 0.0, -0.0, -0.00001, 2.5e-5, 7.5e-5]
    expected = {
        "source": "alchemtest %s, amber bace_CAT-13d~CAT-17a complex/decharge, first 50 printed steps of window 0 and 30 of the others" % alchemtest.__version__,
        "versions": versions,
        "temperature_K": T,
        "unit": "kT",
        "lambdas": [float(df.index.get_level_values("lambdas")[0]) for df in dhdls],
        "rows": {"dhdl": [len(df) for df in dhdls], "unk": [len(df) for df in unks]},
        "window0": {
            "dhdl": [float(x) for x in dhdls[0]["dHdl"].values],
            "dhdl_time_ps": times(dhdls[0]),
            "unk": [[float(x) for x in row] for row in unks[0].values],
            "unk_time_ps": times(unks[0]),
            "unk_columns": [float(c) for c in unks[0].columns],
        },
        "TI": {"delta_f": nan_to_none(ti.delta_f_.values), "d_delta_f": nan_to_none(ti.d_delta_f_.values)},
        "BAR": {"delta_f": nan_to_none(bar.delta_f_.values), "d_delta_f": nan_to_none(bar.d_delta_f_.values)},
        "MBAR": {"delta_f": nan_to_none(mbar.delta_f_.values), "d_delta_f": nan_to_none(mbar.d_delta_f_.values), "overlap": nan_to_none(mbar.overlap_matrix)},
        "decorrelated": {
            "dhdl": [times(decorrelate_dhdl(df)) for df in dhdls],
            "dhdl_burnin": [times(decorrelate_dhdl(df, remove_burnin=True)) for df in dhdls],
            "unk": [times(decorrelate_u_nk(df)) for df in unks],
            "unk_burnin": [times(decorrelate_u_nk(df, remove_burnin=True)) for df in unks],
        },
        "convergence_fifths": {"TI": convergence(dhdls, "TI"), "BAR": convergence(unks, "BAR"), "MBAR": convergence(unks, "MBAR")},
        "python_6_4f": [[x, "%6.4f" % x] for x in numbers],
    }
    (out / "expected.json").write_text(json.dumps(expected, indent=1) + "\n")
    print("wrote", out, "TI/BAR/MBAR dF(first,last) =", ti.delta_f_.values[0, -1], bar.delta_f_.values[0, -1], mbar.delta_f_.values[0, -1], "kT")

    # TYK2, complex: one window at 300 K, MBAR energies every 100 steps, dV/dl every 2000.
    out = FIXTURES / "amber-tyk2"
    out.mkdir(parents=True, exist_ok=True)
    T = 300.0  # K, the temp0 of the file
    path = sorted(load_tyk2_example()["data"]["complex"])[0]
    text = cut(bz2.open(path, "rt").read(), 3)
    (out / "0.out").write_text(text)
    found = tables(text, T, tmp, "tyk2.out")
    expected = {
        "source": "alchemtest %s, amber tyk2_ejm_47~ejm_31 complex, %s, first 3 printed steps" % (alchemtest.__version__, pathlib.Path(path).name.replace(".bz2", "")),
        "versions": versions,
        "temperature_K": T,
        "unit": "kT",
        "lambda": float(found["dHdl"].index.get_level_values("lambdas")[0]),
        "dhdl": [float(x) for x in found["dHdl"]["dHdl"].values],
        "dhdl_time_ps": times(found["dHdl"]),
        "unk_shape": list(found["u_nk"].shape),
        "unk_columns": [float(c) for c in found["u_nk"].columns],
        "unk_time_ps": times(found["u_nk"]),
        "unk_first_row": [float(x) for x in found["u_nk"].values[0]],
        "unk_last_row": [float(x) for x in found["u_nk"].values[-1]],
    }
    (out / "expected.json").write_text(json.dumps(expected, indent=1) + "\n")
    print("wrote", out, "dHdl rows", len(found["dHdl"]), "u_nk shape", found["u_nk"].shape)
