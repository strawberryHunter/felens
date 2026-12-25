#!/usr/bin/env python3
"""Runs small GROMACS free-energy simulations that keep their dH/dλ data in the energy file.

No public data set holds such .edr files (alchemtest has dhdl.xvg only), so the reference runs
are made here: one SPC water molecule decoupled in a box of SPC water, a few picoseconds per
window. They are test data for the reader, not converged free energies.

For every run `gmx energy -odh` then writes the dhdl.xvg that GROMACS itself extracts from the
.edr; that file is the reference the FELens reader is compared with.

Usage:
    python3 make_edr_runs.py --gmx /path/to/gmx --out DIR [--sets npt nvt ...] [--steps N] [--fixture DIR2]

Layout written: DIR/<set>/<window>/{ener.edr, dhdl.xvg, topol.tpr, md.log}

With --fixture the .edr files and the tables written from them are also copied to DIR2 as test
files: the comment lines of the tables, which name the machine and its folders, are left out.

Units: lengths nm, time ps, temperature K, pressure bar, energies kJ/mol.
"""

import argparse
import pathlib
import shutil
import subprocess
import sys

# SPC water. C6 in kJ mol^-1 nm^6, C12 in kJ mol^-1 nm^12, charges in e, masses in u, lengths in nm.
TOPOLOGY = """\
[ defaults ]
; nbfunc comb-rule gen-pairs fudgeLJ fudgeQQ
1 1 no 1.0 1.0

[ atomtypes ]
; name at.num mass charge ptype c6 c12
OW 8 15.9994 0.0 A 0.0026171 2.6331e-06
HW 1 1.008 0.0 A 0.0 0.0

; The one water molecule that is decoupled. GROMACS allows SETTLE for one kind of molecule
; only, so this one is kept rigid by three constraints.
[ moleculetype ]
SOLX 2
[ atoms ]
1 OW 1 SOLX OW 1 -0.82 15.9994
2 HW 1 SOLX HW1 1 0.41 1.008
3 HW 1 SOLX HW2 1 0.41 1.008
[ constraints ]
1 2 1 0.1
1 3 1 0.1
2 3 1 0.16330
[ exclusions ]
1 2 3
2 1 3
3 1 2

[ moleculetype ]
SOL 2
[ atoms ]
1 OW 1 SOL OW 1 -0.82 15.9994
2 HW 1 SOL HW1 1 0.41 1.008
3 HW 1 SOL HW2 1 0.41 1.008
[ settles ]
1 1 0.1 0.16330
[ exclusions ]
1 2 3
2 1 3
3 1 2

[ system ]
One SPC water decoupled in SPC water
[ molecules ]
SOLX 1
SOL {n_solvent}
"""

COMMON = """\
cutoff-scheme = Verlet
coulombtype = PME
rcoulomb = 0.9
rvdw = 0.9
DispCorr = EnerPres
nstlog = 1000
nstxout-compressed = 0
"""

EM = COMMON + """\
integrator = steep
nsteps = 300
emtol = 500
"""

EQUIL = COMMON + """\
integrator = sd
dt = 0.002
nsteps = 2500
tc-grps = System
tau-t = 1.0
ref-t = 300
pcoupl = C-rescale
tau-p = 2.0
ref-p = 1.0
compressibility = 4.5e-5
gen-vel = yes
gen-temp = 300
gen-seed = 20261225
ld-seed = 20261225
nstenergy = 500
"""

# Six states: the charges go first, then the Lennard-Jones interactions.
COUL = "0.0 0.5 1.0 1.0 1.0 1.0"
VDW = "0.0 0.0 0.0 0.35 0.7 1.0"

FREE_ENERGY = """\
free-energy = {free_energy}
init-lambda-state = {state}
coul-lambdas = {coul}
vdw-lambdas = {vdw}
couple-moltype = SOLX
couple-lambda0 = vdw-q
couple-lambda1 = none
couple-intramol = no
sc-alpha = 0.5
sc-power = 1
sc-sigma = 0.3
nstdhdl = 10
calc-lambda-neighbors = -1
dhdl-print-energy = {print_energy}
dhdl-derivatives = {derivatives}
separate-dhdl-file = {separate}
"""

DYNAMICS = COMMON + """\
integrator = {integrator}
dt = 0.002
nsteps = {steps}
nstcalcenergy = 10
nstenergy = 100
tc-grps = System
tcoupl = {tcoupl}
tau-t = 1.0
ref-t = 300
pcoupl = {pcoupl}
tau-p = 2.0
ref-p = 1.0
compressibility = 4.5e-5
gen-vel = yes
gen-temp = 300
gen-seed = {seed}
ld-seed = {seed}
"""


def run(command, cwd, stdin=None):
    """Runs a GROMACS command; on failure the command and its last output are shown."""
    done = subprocess.run([str(c) for c in command], cwd=cwd, input=stdin, capture_output=True, text=True)
    if done.returncode != 0:
        tail = "\n".join((done.stdout + done.stderr).splitlines()[-40:])
        raise SystemExit(f"FAILED in {cwd.name}: {' '.join(str(c) for c in command)}\n{tail}")
    return done


class Maker:
    def __init__(self, gmx, out, steps, threads):
        self.gmx = gmx
        self.out = out
        self.steps = steps
        self.threads = threads
        self.start = None
        self.top = None

    def mdrun(self, cwd, *more):
        run([self.gmx, "mdrun", "-ntmpi", 1, "-ntomp", self.threads, "-pin", "off", *more], cwd)

    def prepare(self):
        """A box of SPC water (2.2 nm), relaxed and equilibrated for 5 ps at 300 K and 1 bar."""
        work = self.out / "_start"
        if (work / "equil.gro").exists():
            self.start, self.top = work / "equil.gro", work / "topol.top"
            return
        work.mkdir(parents=True, exist_ok=True)
        run([self.gmx, "solvate", "-cs", "spc216.gro", "-box", 2.2, 2.2, 2.2, "-o", "box.gro"], work)
        lines = (work / "box.gro").read_text().splitlines()
        atoms = int(lines[1])
        if atoms % 3 != 0:
            raise SystemExit(f"box.gro holds {atoms} atoms, which is not a whole number of waters")
        waters = atoms // 3
        print(f"box: {waters} waters, {atoms} atoms")
        (work / "topol.top").write_text(TOPOLOGY.format(n_solvent=waters - 1))
        (work / "em.mdp").write_text(EM)
        run([self.gmx, "grompp", "-f", "em.mdp", "-c", "box.gro", "-p", "topol.top", "-o", "em.tpr"], work)
        self.mdrun(work, "-deffnm", "em")
        (work / "equil.mdp").write_text(EQUIL)
        run([self.gmx, "grompp", "-f", "equil.mdp", "-c", "em.gro", "-p", "topol.top", "-o", "equil.tpr"], work)
        self.mdrun(work, "-deffnm", "equil")
        self.start, self.top = work / "equil.gro", work / "topol.top"

    def window(self, set_name, name, state, *, steps=None, integrator="sd", tcoupl="no", pcoupl="C-rescale", free_energy="yes", print_energy="total",
               derivatives="yes", separate="no", coul=COUL, vdw=VDW, extra="", maxwarn=0, odh=True, stop_at=None, append=None):
        cwd = self.out / set_name / name
        if cwd.exists():
            shutil.rmtree(cwd)
        cwd.mkdir(parents=True)
        steps = self.steps if steps is None else steps
        mdp = DYNAMICS.format(integrator=integrator, steps=steps, tcoupl=tcoupl, pcoupl=pcoupl, seed=20261225 + state)
        mdp += FREE_ENERGY.format(free_energy=free_energy, state=state, coul=coul, vdw=vdw, print_energy=print_energy, derivatives=derivatives, separate=separate)
        (cwd / "grompp.mdp").write_text(mdp + extra)
        run([self.gmx, "grompp", "-f", "grompp.mdp", "-c", self.start, "-p", self.top, "-o", "topol.tpr", "-maxwarn", maxwarn], cwd)
        if stop_at is None:
            self.mdrun(cwd)
        else:
            # The run stops early and is continued from its checkpoint: into the same files, or into new ones.
            self.mdrun(cwd, "-nsteps", stop_at)
            self.mdrun(cwd, "-cpi", "state.cpt", *([] if append else ["-noappend"]))
        made = []
        for edr in sorted(cwd.glob("ener*.edr")):
            xvg = edr.with_name(edr.name.replace("ener", "dhdl").replace(".edr", ".xvg"))
            if odh:
                run([self.gmx, "energy", "-f", edr.name, "-s", "topol.tpr", "-odh", xvg.name], cwd, stdin="0\n")
            made.append(f"{edr.name} {edr.stat().st_size} B" + (f" -> {xvg.name} {xvg.stat().st_size} B" if odh and xvg.exists() else ""))
        for junk in list(cwd.glob("#*")) + list(cwd.glob("*.cpt")) + list(cwd.glob("confout*.gro")) + list(cwd.glob("mdout.mdp")) + list(cwd.glob("traj*")) + list(cwd.glob("energy.xvg")):
            junk.unlink()
        print(f"{set_name}/{name}: {'; '.join(made)}")


SETS = {}


def data_set(function):
    SETS[function.__name__] = function
    return function


@data_set
def npt(m):
    """Six windows at constant pressure: dH/dλ, ΔH to all states, the total energy and pV."""
    for state in range(6):
        m.window("npt", f"lambda_{state}", state)


@data_set
def nvt(m):
    """Six windows at constant volume without dH/dλ and without the energy: ΔH only."""
    for state in range(6):
        m.window("nvt", f"lambda_{state}", state, pcoupl="no", print_energy="no", derivatives="no")


@data_set
def potential(m):
    """One window that prints the potential energy instead of the total energy."""
    m.window("potential", "lambda_1", 1, print_energy="potential")


@data_set
def expanded(m):
    """One expanded-ensemble run that moves between the six states."""
    extra = "nstexpanded = 20\nlmc-stats = wang-landau\nlmc-move = metropolized-gibbs\ninit-wl-delta = 1.0\nwl-scale = 0.8\nwl-ratio = 0.8\nlmc-seed = 20261225\n"
    m.window("expanded", "run", 0, integrator="md-vv", tcoupl="v-rescale", pcoupl="no", free_energy="expanded", extra=extra, steps=m.steps * 2)


@data_set
def histogram(m):
    """One window whose ΔH values are stored as histograms: there are no values to read."""
    m.window("histogram", "lambda_1", 1, extra="dh-hist-size = 60\ndh-hist-spacing = 0.2\n", odh=True)


@data_set
def separate(m):
    """One window with the default separate dhdl.xvg: its .edr holds no free-energy data."""
    m.window("separate", "lambda_1", 1, separate="yes", odh=False)


@data_set
def restart(m):
    """A window stopped at a step between two energy frames and continued: into the same file, and into a second file."""
    m.window("restart", "appended", 2, stop_at=m.steps // 2 + 50, append=True)
    m.window("restart", "parts", 2, stop_at=m.steps // 2 + 50, append=False)


@data_set
def decimals(m):
    """One window whose λ has more decimals than the four that dhdl.xvg prints."""
    m.window("decimals", "lambda_3", 3, vdw="0.0 0.0 0.0 0.33333 0.66667 1.0")


def copy_fixture(out, fixture, version):
    """Copies the .edr files and the tables written from them, without the lines that name the machine."""
    for edr in sorted(out.glob("*/*/ener*.edr")):
        set_name, window = edr.parts[-3], edr.parts[-2]
        if set_name.startswith("_"):
            continue
        target = fixture / set_name / window
        target.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(edr, target / edr.name)
        xvg = edr.with_name(edr.name.replace("ener", "dhdl").replace(".edr", ".xvg"))
        # The table of a histogram run is a long list of bins that no test reads.
        if not xvg.exists() or set_name == "histogram":
            continue
        text = xvg.read_text()
        lines = [line for line in text.splitlines() if not line.startswith("#")]
        if any("/" in line and not line.startswith("@") for line in lines):
            raise SystemExit(f"{xvg}: a data line holds a path")
        # With separate-dhdl-file = yes the table is mdrun's own dhdl.xvg, not one extracted from the .edr.
        writer = f"gmx energy -odh (GROMACS {version}) from {edr.name}" if "gmx energy" in text[:2000] else f"gmx mdrun (GROMACS {version})"
        head = f"# Written by {writer}; the comment lines that name the machine were left out."
        (target / xvg.name).write_text("\n".join([head, *lines]) + "\n")
        print(f"fixture {set_name}/{window}: {edr.name} {edr.stat().st_size} B, {xvg.name} {(target / xvg.name).stat().st_size} B")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--gmx", required=True, help="the gmx program to run")
    parser.add_argument("--out", required=True, type=pathlib.Path, help="folder for the runs")
    parser.add_argument("--sets", nargs="*", default=list(SETS), help=f"which sets to make (default: all of {', '.join(SETS)})")
    parser.add_argument("--steps", type=int, default=5000, help="steps of 2 fs per window (default 5000 = 10 ps)")
    parser.add_argument("--threads", type=int, default=2, help="OpenMP threads per run")
    parser.add_argument("--fixture", type=pathlib.Path, help="also copy the .edr files and their tables here, as test files")
    args = parser.parse_args()
    unknown = [name for name in args.sets if name not in SETS]
    if unknown:
        raise SystemExit(f"unknown sets: {', '.join(unknown)} (known: {', '.join(SETS)})")
    version = run([args.gmx, "--version"], pathlib.Path.cwd()).stdout
    line = next((l for l in version.splitlines() if l.startswith("GROMACS version")), "GROMACS version: unknown")
    print(line)
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "gromacs-version.txt").write_text(line.split(":", 1)[1].strip() + "\n")
    maker = Maker(args.gmx, args.out.resolve(), args.steps, args.threads)
    maker.prepare()
    for name in args.sets:
        SETS[name](maker)
    if args.fixture:
        copy_fixture(args.out.resolve(), args.fixture, line.split(":", 1)[1].strip())


if __name__ == "__main__":
    sys.exit(main())
