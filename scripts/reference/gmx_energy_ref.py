"""Writes what alchemlyb gives for the dhdl.xvg tables that `gmx energy -odh` wrote from .edr files.

    python scripts/reference/gmx_energy_ref.py RUNS_DIR OUT.json

RUNS_DIR is a folder made by make_edr_runs.py: RUNS_DIR/<set>/<window>/dhdl*.xvg. Every set is
one leg. alchemlyb cannot read an .edr; it reads the table GROMACS extracts from it, and
scripts/compare-gmx-energy.ts compares that with what FELens reads from the .edr itself.

Energies are reduced (units of kT at the temperature of the files, in K); times are in ps.
Needs alchemlyb (pip install alchemlyb).
"""

import json
import math
import pathlib
import re
import sys

import alchemlyb
import pandas as pd
import pymbar
from alchemlyb.estimators import BAR, MBAR, TI
from alchemlyb.parsing import gmx
from alchemlyb.preprocessing import decorrelate_dhdl, decorrelate_u_nk


def temperature_of(path):
    """Temperature in K from '@ subtitle "T = 300 (K) ..."'."""
    for line in path.read_text().splitlines():
        if line.startswith("@") and "subtitle" in line:
            m = re.search(r"T\s*=\s*([0-9.eE+-]+)\s*\(K\)", line)
            if m:
                return float(m.group(1))
    raise SystemExit(f"{path.name}: no temperature in the subtitle")


def attempt(name, run):
    """A result, or the error alchemlyb raised (recorded: the comparison reports it)."""
    try:
        return run()
    except Exception as error:
        print(f"      {name}: alchemlyb raised {type(error).__name__}: {error}", flush=True)
        return {"error": f"{type(error).__name__}: {error}"}


def number(x):
    """A float, or None for a value that is not a number (JSON has no NaN)."""
    x = float(x)
    return x if math.isfinite(x) else None


def total(estimator, neighbours=False):
    """ΔG from the first to the last state and its standard error, in kT.

    BAR gives an error between neighbouring states only; with `neighbours` the error of the
    whole path is those errors added in quadrature, which is what FELens reports for BAR.
    """
    if neighbours:
        steps = [float(estimator.d_delta_f_.iloc[i, i + 1]) for i in range(len(estimator.d_delta_f_) - 1)]
        error = math.sqrt(sum(step * step for step in steps))
    else:
        error = estimator.d_delta_f_.iloc[0, -1]
    return {"delta_f": number(estimator.delta_f_.iloc[0, -1]), "d_delta_f": number(error)}


def leg_result(paths):
    temperature = temperature_of(paths[0])
    out = {"files": [p.parent.name + "/" + p.name for p in paths], "temperature": temperature}
    dhdl = [attempt("dH/dl", lambda p=p: gmx.extract_dHdl(str(p), T=temperature)) for p in paths]
    unk = [attempt("u_nk", lambda p=p: gmx.extract_u_nk(str(p), T=temperature)) for p in paths]
    has_dhdl = all(isinstance(d, pd.DataFrame) and d.shape[1] > 0 for d in dhdl)
    has_unk = all(isinstance(u, pd.DataFrame) and u.shape[1] > 0 for u in unk)
    out["rows"] = [int(len(u)) if isinstance(u, pd.DataFrame) else None for u in unk]
    for label, thin in (("all", False), ("thinned", True)):
        part = {}
        if has_dhdl:
            tables = [decorrelate_dhdl(d, remove_burnin=False) for d in dhdl] if thin else dhdl
            part["kept_dhdl"] = [int(len(t)) for t in tables]
            part["TI"] = attempt(f"TI {label}", lambda: total(TI().fit(pd.concat(tables))))
        if has_unk:
            tables = attempt(f"thinning {label}", lambda: [decorrelate_u_nk(u, method="dE", remove_burnin=False) for u in unk]) if thin else unk
            if isinstance(tables, dict):
                part["BAR"] = part["MBAR"] = tables
            else:
                part["kept_unk"] = [int(len(t)) for t in tables]
                part["BAR"] = attempt(f"BAR {label}", lambda: total(BAR().fit(pd.concat(tables)), neighbours=True))
                part["MBAR"] = attempt(f"MBAR {label}", lambda: total(MBAR().fit(pd.concat(tables))))
        out[label] = part
    return out


def main():
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    runs = pathlib.Path(sys.argv[1])
    legs = {}
    for folder in sorted(p for p in runs.iterdir() if p.is_dir() and not p.name.startswith("_")):
        paths = sorted(folder.glob("*/dhdl*.xvg"))
        # A table of histograms holds bins, not samples: alchemlyb has nothing to read there.
        paths = [p for p in paths if "N(" not in p.read_text()[:4000]]
        if not paths:
            continue
        print(f"{folder.name}: {len(paths)} files", flush=True)
        legs[folder.name] = leg_result(paths)
    version_file = runs / "gromacs-version.txt"
    result = {
        "gromacs": version_file.read_text().strip() if version_file.exists() else "unknown",
        "alchemlyb": alchemlyb.__version__,
        "pymbar": pymbar.__version__,
        "legs": legs,
    }
    pathlib.Path(sys.argv[2]).write_text(json.dumps(result, indent=1, allow_nan=False))
    print(f"wrote {sys.argv[2]}")


if __name__ == "__main__":
    main()
