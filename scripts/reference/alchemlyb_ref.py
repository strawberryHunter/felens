"""Writes what alchemlyb gives for the GROMACS and AMBER data sets of alchemtest.

The output directory is read by scripts/compare-alchemlyb.ts, which reads the same input
files with FELens and compares every number.

    python scripts/reference/alchemlyb_ref.py OUT_DIR [data set ... | gromacs | amber]

Without a data set, the GROMACS sets are written; "amber" stands for all AMBER sets. Needs
alchemlyb and alchemtest (pip install alchemlyb alchemtest). Energies are reduced (units of
kT; GROMACS files hold kJ/mol, AMBER files kcal/mol); temperatures are in K; times in ps.

Per data set and leg (a leg is one list of files of alchemtest, e.g. benzene/Coulomb):
    inputs/<set>/<leg>/<i>.xvg      the input file, uncompressed (<i>.out for AMBER)
    values/<set>/<leg>/<i>.dhdl.f64 dH/dl table of the file (float64, rows x columns)
    values/<set>/<leg>/<i>.unk.f64  u_nk table of the file (float64, rows x columns)
    values/<set>/<leg>/<i>.index.f64  time and lambda values of every row
    <set>.<leg>.json                shapes, column names, temperature and the estimator results
"""

import bz2
import gzip
import json
import math
import pathlib
import re
import sys
import time

import numpy as np

import alchemlyb
import alchemtest
import pymbar
from alchemlyb.convergence import forward_backward_convergence
from alchemlyb.estimators import BAR, MBAR, TI
from alchemlyb.parsing import amber, gmx
from alchemlyb.preprocessing import decorrelate_dhdl, decorrelate_u_nk
from alchemtest import amber as amber_data
from alchemtest import gmx as data

DATA_SETS = {
    "benzene": data.load_benzene,
    "ethanol": data.load_ethanol,
    "ABFE": data.load_ABFE,
    "expanded_ensemble_case_1": data.load_expanded_ensemble_case_1,
    "expanded_ensemble_case_2": data.load_expanded_ensemble_case_2,
    "expanded_ensemble_case_3": data.load_expanded_ensemble_case_3,
    "water_particle_without_energy": data.load_water_particle_without_energy,
    "water_particle_with_potential_energy": data.load_water_particle_with_potential_energy,
    "water_particle_with_total_energy": data.load_water_particle_with_total_energy,
}

AMBER_SETS = {
    "amber_bace": amber_data.load_bace_example,
    "amber_bace_improper": amber_data.load_bace_improper,
    "amber_simplesolvated": amber_data.load_simplesolvated,
    "amber_tyk2": amber_data.load_tyk2_example,
    # Single files, most of them broken on purpose: only reading is compared.
    "amber_testfiles": amber_data.load_testfiles,
}

# Temperature in K for files whose subtitle does not state it.
FALLBACK_TEMPERATURE = 300.0


# Equilibration detection tries every row as a start, which takes very long on long files.
BURNIN_ROW_LIMIT = 6000


def kept_times(name, thin):
    """Times (ps) of the rows a decorrelation keeps, or the error it raised."""
    try:
        df = thin()
    except Exception as error:  # recorded: the comparison reports it
        print(f"      {name}: alchemlyb raised {type(error).__name__}: {error}", flush=True)
        return None, {"error": f"{type(error).__name__}: {error}"}
    return df, {"times": [float(t) for t in df.index.get_level_values("time")]}


def convergence_result(name, run):
    try:
        df = run()
    except Exception as error:  # recorded: the comparison reports it
        print(f"      convergence {name}: alchemlyb raised {type(error).__name__}: {error}", flush=True)
        return {"error": f"{type(error).__name__}: {error}"}
    return {key: as_lists(df[key].values) for key in ("Forward", "Forward_Error", "Backward", "Backward_Error", "data_fraction")}


def legs_of(node, prefix=()):
    """(name, paths) of every list of files in the nested dicts of an alchemtest data set."""
    if isinstance(node, dict):
        for key, value in node.items():
            yield from legs_of(value, prefix + (str(key),))
    else:
        yield "-".join(prefix), [str(path) for path in node]


def read_text(path):
    if path.endswith(".bz2"):
        return bz2.open(path, "rt").read()
    if path.endswith(".gz"):
        return gzip.open(path, "rt").read()
    return open(path, "rt").read()


def temperature_of(text):
    """Temperature in K from '@ subtitle "T = 300 (K) ..."', or None."""
    for line in text.splitlines():
        if line.startswith("@") and "subtitle" in line:
            m = re.search(r"T\s*=\s*([0-9.eE+-]+)\s*\(K\)", line)
            return float(m.group(1)) if m else None
        if line and line[0] not in "@#":
            break
    return None


def as_lists(a):
    """A float array as nested lists with None for values that are not numbers."""
    a = np.asarray(a, dtype=float)
    if a.ndim == 1:
        return [None if not math.isfinite(x) else float(x) for x in a]
    return [as_lists(row) for row in a]


def as_states(values):
    return [list(map(float, v)) if isinstance(v, tuple) else [float(v)] for v in values]


def estimator_result(name, fit):
    started = time.time()
    try:
        est = fit()
    except Exception as error:  # the error is part of the reference: FELens is not compared here
        print(f"      {name}: alchemlyb raised {type(error).__name__}: {error}", flush=True)
        return {"error": f"{type(error).__name__}: {error}"}
    out = {
        "states": as_states(est.delta_f_.index.tolist()),
        "delta_f": as_lists(est.delta_f_.values),
        "d_delta_f": as_lists(est.d_delta_f_.values),
        "seconds": round(time.time() - started, 3),
    }
    if name == "MBAR":
        out["overlap"] = as_lists(est.overlap_matrix)
        out["theta"] = as_lists(est.theta_.values)
    if name == "TI":
        out["means"] = as_lists(est.dhdl.values)
    return out


def mbar_result(unk):
    """MBAR with the defaults of alchemlyb; when its start from BAR fails, MBAR started from zero."""
    first = estimator_result("MBAR", lambda: MBAR().fit(unk))
    if "error" not in first:
        return first
    # The start from BAR fails when some states of the files have no samples.
    retry = estimator_result("MBAR", lambda: MBAR(initial_f_k=None).fit(unk))
    if "error" in retry:
        return first
    retry["note"] = f"alchemlyb MBAR() with its default start from BAR raised {first['error']}; the reference is MBAR(initial_f_k=None)"
    return retry


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    out_dir = pathlib.Path(sys.argv[1])
    wanted = []
    for name in sys.argv[2:] or ["gromacs"]:
        wanted += list(DATA_SETS) if name == "gromacs" else list(AMBER_SETS) if name == "amber" else [name]
    out_dir.mkdir(parents=True, exist_ok=True)
    versions = {"alchemlyb": alchemlyb.__version__, "pymbar": pymbar.__version__, "alchemtest": alchemtest.__version__, "numpy": np.__version__}
    (out_dir / "versions.json").write_text(json.dumps(versions, indent=1))
    print(versions, flush=True)

    for set_name in wanted:
        engine = "amber" if set_name in AMBER_SETS else "gromacs"
        suffix = "out" if engine == "amber" else "xvg"
        for leg, paths in legs_of((AMBER_SETS if engine == "amber" else DATA_SETS)[set_name]()["data"]):
            print(f"{set_name} / {leg}: {len(paths)} files", flush=True)
            in_dir = out_dir / "inputs" / set_name / leg
            val_dir = out_dir / "values" / set_name / leg
            in_dir.mkdir(parents=True, exist_ok=True)
            val_dir.mkdir(parents=True, exist_ok=True)
            files = []
            dhdls = []
            unks = []
            thin_dhdls = []
            thin_unks = []
            for i, path in enumerate(paths):
                text = read_text(path)
                (in_dir / f"{i}.{suffix}").write_text(text)
                entry = {"input": f"inputs/{set_name}/{leg}/{i}.{suffix}", "source": pathlib.Path(path).name}
                frames = {}
                if engine == "amber":
                    # AMBER files state their temperature (temp0); alchemlyb wants it given as well.
                    try:
                        T = float(amber.file_validation(path).T)
                        found = amber.extract(path, T=T)
                    except Exception as error:  # recorded: the comparison expects FELens to refuse the file too
                        why = f"{type(error).__name__}: {error}".replace(path, entry["source"])
                        print(f"   file {i}: alchemlyb raised {why}", flush=True)
                        entry["error"] = why
                        files.append(entry)
                        continue
                    entry.update({"temperature": T, "temperature_given": False})
                    frames = {"dhdl": found["dHdl"], "unk": found["u_nk"]}
                else:
                    T = temperature_of(text)
                    given = T is None
                    if given:
                        T = FALLBACK_TEMPERATURE
                    entry.update({"temperature": T, "temperature_given": given})
                for kind, extract in (("dhdl", gmx.extract_dHdl), ("unk", gmx.extract_u_nk)):
                    if engine == "amber":
                        df = frames[kind]
                        if df is None or len(df) == 0:
                            entry[kind] = {"absent": True}
                            continue
                    else:
                        try:
                            df = extract(path, T=T)
                        except Exception as error:  # recorded: the comparison reports it
                            print(f"   file {i} {kind}: alchemlyb raised {type(error).__name__}: {error}", flush=True)
                            entry[kind] = {"error": f"{type(error).__name__}: {error}"}
                            continue
                    values = np.ascontiguousarray(df.values, dtype="<f8")
                    values.tofile(val_dir / f"{i}.{kind}.f64")
                    index = np.ascontiguousarray(df.index.to_frame(index=False).values, dtype="<f8")
                    index.tofile(val_dir / f"{i}.{kind}.index.f64")
                    entry[kind] = {
                        "shape": list(values.shape),
                        "columns": as_states(df.columns.tolist()) if kind == "unk" else [str(c) for c in df.columns],
                        "index_names": [str(n) for n in df.index.names],
                        "values": f"values/{set_name}/{leg}/{i}.{kind}.f64",
                        "index": f"values/{set_name}/{leg}/{i}.{kind}.index.f64",
                    }
                    (dhdls if kind == "dhdl" else unks).append(df)
                    # Rows kept by the decorrelation, without and with removal of the burn-in.
                    thin = decorrelate_dhdl if kind == "dhdl" else decorrelate_u_nk
                    thinned, entry[kind]["decorrelated"] = kept_times(f"file {i} {kind}", lambda: thin(df, remove_burnin=False))
                    if thinned is not None:
                        (thin_dhdls if kind == "dhdl" else thin_unks).append(thinned)
                    if len(df) <= BURNIN_ROW_LIMIT:
                        _, entry[kind]["decorrelated_burnin"] = kept_times(f"file {i} {kind} burn-in", lambda: thin(df, remove_burnin=True))
                files.append(entry)

            result = {"set": set_name, "leg": leg, "engine": engine, "files": files, "estimators": {}}
            # TI needs every file. For AMBER, BAR and MBAR use the files that have MBAR energies
            # (a file whose own lambda is not among them has none); for GROMACS, every file.
            if engine == "amber":
                with_ti = len(paths) > 1 and len(dhdls) == len(paths)
                with_unk = len(unks) > 1
            else:
                with_ti = len(dhdls) == len(paths)
                with_unk = len(unks) == len(paths)
            if with_ti:
                dhdl_all = alchemlyb.concat(dhdls)
                result["estimators"]["TI"] = estimator_result("TI", lambda: TI().fit(dhdl_all))
            if with_unk:
                unk_all = alchemlyb.concat(unks)
                result["estimators"]["BAR"] = estimator_result("BAR", lambda: BAR().fit(unk_all))
                result["estimators"]["MBAR"] = mbar_result(unk_all)
            # The same estimators on the decorrelated rows (alchemlyb defaults, no burn-in removal).
            result["estimators_decorrelated"] = {}
            if with_ti and len(thin_dhdls) == len(dhdls):
                thin_dhdl_all = alchemlyb.concat(thin_dhdls)
                result["estimators_decorrelated"]["TI"] = estimator_result("TI", lambda: TI().fit(thin_dhdl_all))
            if with_unk and len(thin_unks) == len(unks):
                thin_unk_all = alchemlyb.concat(thin_unks)
                result["estimators_decorrelated"]["BAR"] = estimator_result("BAR", lambda: BAR().fit(thin_unk_all))
                result["estimators_decorrelated"]["MBAR"] = mbar_result(thin_unk_all)
            # Forward and backward convergence on all rows, in tenths.
            result["convergence"] = {}
            if with_ti:
                result["convergence"]["TI"] = convergence_result("TI", lambda: forward_backward_convergence(dhdls, "TI"))
            if with_unk:
                result["convergence"]["BAR"] = convergence_result("BAR", lambda: forward_backward_convergence(unks, "BAR"))
                result["convergence"]["MBAR"] = convergence_result("MBAR", lambda: forward_backward_convergence(unks, "MBAR"))
            for name, est in result["estimators"].items():
                if "error" not in est:
                    print(f"      {name}: dF(first,last) = {est['delta_f'][0][-1]} kT, {est['seconds']} s", flush=True)
            (out_dir / f"{set_name}.{leg}.json").write_text(json.dumps(result))


if __name__ == "__main__":
    main()
