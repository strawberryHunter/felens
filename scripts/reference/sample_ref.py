"""What alchemlyb computes from the sample of the page (public/samples/benzene).

Writes src/lib/__fixtures__/sample-benzene.json: per leg, for all rows, for thinned rows
(alchemlyb's decorrelate functions, default settings) and for thinned rows after dropping the
part before equilibration, the steps between neighbouring states and the total, in kT.

    python scripts/reference/sample_ref.py
"""

import gzip
import json
import pathlib
import tempfile

import alchemlyb
import pandas as pd
import pymbar
from alchemlyb.estimators import BAR, MBAR, TI
from alchemlyb.parsing import gmx
from alchemlyb.preprocessing import decorrelate_dhdl, decorrelate_u_nk

T = 300.0  # K, as the subtitle of the files states

root = pathlib.Path(__file__).resolve().parents[2]
sample = root / "public" / "samples" / "benzene"
manifest = json.loads((sample / "manifest.json").read_text())


def path_of(estimator, error):
    """Steps between neighbouring states and the total from the first to the last state, kT."""
    delta = estimator.delta_f_.to_numpy()
    d_delta = estimator.d_delta_f_.to_numpy()
    last = len(delta) - 1
    out = {
        "steps": [float(delta[i, i + 1]) for i in range(last)],
        "step_errors": [float(d_delta[i, i + 1]) for i in range(last)],
        "total": float(delta[0, last]),
    }
    if error:
        out["total_error"] = float(d_delta[0, last])
    return out


result = {"source": manifest["source"], "versions": {"alchemlyb": alchemlyb.__version__, "pymbar": pymbar.__version__}, "temperature_K": T, "unit": "kT", "legs": {}}
with tempfile.TemporaryDirectory() as tmp:
    legs = {}
    for name in manifest["files"]:
        leg = name.split("/")[0]
        plain = pathlib.Path(tmp) / name.replace("/", "_").removesuffix(".gz")
        plain.write_bytes(gzip.decompress((sample / name).read_bytes()))
        legs.setdefault(leg, []).append((gmx.extract_dHdl(str(plain), T), gmx.extract_u_nk(str(plain), T)))
    for leg, windows in legs.items():
        modes = {}
        for mode, prepare in {
            "all": (lambda d: d, lambda u: u),
            "thin": (lambda d: decorrelate_dhdl(d), lambda u: decorrelate_u_nk(u)),
            "thin_burnin": (lambda d: decorrelate_dhdl(d, remove_burnin=True), lambda u: decorrelate_u_nk(u, remove_burnin=True)),
        }.items():
            dhdl = [prepare[0](d) for d, _ in windows]
            u_nk = [prepare[1](u) for _, u in windows]
            modes[mode] = {
                "rows_dhdl": [len(d) for d in dhdl],
                "rows_u_nk": [len(u) for u in u_nk],
                "TI": path_of(TI().fit(pd.concat(dhdl)), True),
                "BAR": path_of(BAR().fit(pd.concat(u_nk)), False),
                "MBAR": path_of(MBAR().fit(pd.concat(u_nk)), True),
            }
        result["legs"][leg] = modes

out = root / "src" / "lib" / "__fixtures__" / "sample-benzene.json"
out.write_text(json.dumps(result, indent=1) + "\n")
for leg, modes in result["legs"].items():
    for mode, values in modes.items():
        print(leg, mode, *(f"{name} {values[name]['total']:.6f}" for name in ("TI", "BAR", "MBAR")))
