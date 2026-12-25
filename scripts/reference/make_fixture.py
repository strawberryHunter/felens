"""Writes the small test fixture src/lib/__fixtures__/benzene-coulomb.

The five windows of the Coulomb leg of the benzene data set of alchemtest (BSD-3-Clause),
cut to their first ROWS rows, and what alchemlyb computes from the cut files (kT).

    python scripts/reference/make_fixture.py
"""

import bz2
import json
import pathlib
import tempfile

import alchemlyb
import pymbar
import alchemtest
from alchemlyb.estimators import BAR, MBAR, TI
from alchemlyb.parsing import gmx
from alchemtest.gmx import load_benzene

ROWS = 251
T = 300.0  # K, as the subtitle of the files states

out = pathlib.Path(__file__).resolve().parents[2] / "src" / "lib" / "__fixtures__" / "benzene-coulomb"
out.mkdir(parents=True, exist_ok=True)

dhdls = []
unks = []
with tempfile.TemporaryDirectory() as tmp:
    for i, path in enumerate(load_benzene()["data"]["Coulomb"]):
        kept = []
        rows = 0
        for line in bz2.open(path, "rt"):
            # The comment lines hold the paths of the machine the data came from: left out.
            if line.startswith("#"):
                continue
            if not line.startswith("@"):
                rows += 1
                if rows > ROWS:
                    break
            kept.append(line)
        text = "".join(kept)
        (out / f"{i}.xvg").write_text(text)
        cut = pathlib.Path(tmp) / f"{i}.xvg"
        cut.write_text(text)
        dhdls.append(gmx.extract_dHdl(str(cut), T=T))
        unks.append(gmx.extract_u_nk(str(cut), T=T))

dhdl = alchemlyb.concat(dhdls)
unk = alchemlyb.concat(unks)
ti = TI().fit(dhdl)
bar = BAR().fit(unk)
mbar = MBAR().fit(unk)


def nan_to_none(matrix):
    return [[None if x != x else float(x) for x in row] for row in matrix]


expected = {
    "source": "alchemtest %s, gmx benzene Coulomb, first %d rows of every window" % (alchemtest.__version__, ROWS),
    "versions": {"alchemlyb": alchemlyb.__version__, "pymbar": pymbar.__version__},
    "temperature_K": T,
    "unit": "kT",
    "rows": ROWS,
    "first_row": {"dhdl": float(dhdls[0].values[0, 0]), "unk": [float(x) for x in unks[0].values[0]]},
    "TI": {"delta_f": nan_to_none(ti.delta_f_.values), "d_delta_f": nan_to_none(ti.d_delta_f_.values)},
    "BAR": {"delta_f": nan_to_none(bar.delta_f_.values), "d_delta_f": nan_to_none(bar.d_delta_f_.values)},
    "MBAR": {
        "delta_f": nan_to_none(mbar.delta_f_.values),
        "d_delta_f": nan_to_none(mbar.d_delta_f_.values),
        "overlap": nan_to_none(mbar.overlap_matrix),
    },
}
(out / "expected.json").write_text(json.dumps(expected, indent=1) + "\n")
print("wrote", out, "TI/BAR/MBAR dF(0,1) =", ti.delta_f_.values[0, -1], bar.delta_f_.values[0, -1], mbar.delta_f_.values[0, -1], "kT")
