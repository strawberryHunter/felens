"""Writes the sample the page can open: public/samples/benzene.

The 5 Coulomb and 16 van der Waals windows of the benzene-in-water data set of alchemtest
(GROMACS; the data set itself is CC0), cut to their first ROWS rows (10 ns of 40 ns, one row
every 10 ps) and gzipped. The comment lines hold paths of the machine the data came from and
are left out.

    python scripts/reference/make_sample.py
"""

import bz2
import gzip
import json
import pathlib

from alchemtest.gmx import load_benzene

ROWS = 1001

out = pathlib.Path(__file__).resolve().parents[2] / "public" / "samples" / "benzene"
files = []
total = 0
for leg, paths in load_benzene()["data"].items():
    for i, path in enumerate(paths):
        kept = []
        rows = 0
        for line in bz2.open(path, "rt"):
            if line.startswith("#"):
                continue
            if not line.startswith("@"):
                rows += 1
                if rows > ROWS:
                    break
            kept.append(line)
        name = f"{leg}/{i:04d}/dhdl.xvg.gz"
        target = out / name
        target.parent.mkdir(parents=True, exist_ok=True)
        # mtime 0 and no file name in the gzip header: the same bytes on every run.
        with open(target, "wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as packed:
            packed.write("".join(kept).encode())
        files.append(name)
        total += target.stat().st_size
        print(f"{name}: {rows - 1 if rows > ROWS else rows} rows, {target.stat().st_size} bytes")

manifest = {
    "name": "Benzene in water",
    "description": "GROMACS, 5 Coulomb and 16 van der Waals windows, first 10 ns of each",
    "source": "alchemtest 1.0.0, alchemtest.gmx.load_benzene (data set licence: CC0)",
    "root": "benzene",
    "files": files,
}
(out / "manifest.json").write_text(json.dumps(manifest, indent=1) + "\n")
print(f"{len(files)} files, {total} bytes")
