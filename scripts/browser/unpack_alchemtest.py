"""Unpacks three public data sets of alchemtest as run folders for check-browsers.cjs.

    python scripts/browser/unpack_alchemtest.py OUT

Writes OUT/benzene and OUT/ABFE (GROMACS dhdl.xvg files) and OUT/tyk2 (AMBER output files), with
the legs and windows in the folders they have in the package. Needs alchemtest (pip install
alchemtest).
"""

import bz2
import os
import pathlib
import sys

from alchemtest.amber import load_tyk2_example
from alchemtest.gmx import load_ABFE, load_benzene

if len(sys.argv) != 2:
    sys.exit(__doc__)
out = pathlib.Path(sys.argv[1])
for name, load, expected in (("benzene", load_benzene, 21), ("ABFE", load_ABFE, 50), ("tyk2", load_tyk2_example, 24)):
    files = 0
    size = 0
    for leg, paths in load()["data"].items():
        for path in map(str, paths):
            content = pathlib.Path(path).read_bytes()
            if path.endswith(".bz2"):
                content = bz2.decompress(content)
                path = path[: -len(".bz2")]
            # What follows the folder of the leg: 0000/dhdl.xvg
            target = out / name / leg / path.rsplit(f"{os.sep}{leg}{os.sep}", 1)[1]
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
            files += 1
            size += len(content)
    if files != expected:
        sys.exit(f"{name}: {files} files, not the {expected} of alchemtest 1.0.0")
    print(f"{name}: {files} files, {size / 1e6:.1f} MB")
