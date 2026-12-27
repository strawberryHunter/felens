"""MBAR of a small case worked out to 50 digits: a reference without rounding errors.

Where the states of a calculation hardly overlap, the errors of MBAR are hundreds of kT and hang on
the last digits of the free energies, so two converged programs do not agree in them. This script
takes the rows of one leg that alchemlyb keeps when it thins them, solves the MBAR equations
(Shirts and Chodera 2008) with Newton steps in 50-digit arithmetic, takes the error estimate of
pymbar ("svd-ew") from that solution and prints how far the numbers of alchemlyb are from it.
The answer is added to the reference file of the leg, where compare-alchemlyb.ts looks for it.

    python scripts/reference/alchemlyb_ref.py validation/reference
    python scripts/reference/mbar_exact.py validation/reference expanded_ensemble_case_2.AllStates \
        [--fixture src/lib/__fixtures__/mbar-no-overlap.json]

--fixture also writes the reduced potentials and the answer for the unit tests. All in kT.
Needs mpmath. The time grows with samples x states^2: it is meant for tens of samples.
"""

import argparse
import array
import json
import pathlib
import sys

import mpmath as mp

mp.mp.dps = 50


def read_f64(path):
    """The numbers of a table written by alchemlyb_ref.py (float64, little-endian)."""
    numbers = array.array("d")
    numbers.frombytes(path.read_bytes())
    if sys.byteorder == "big":
        numbers.byteswap()
    return numbers


def kept_rows(folder, leg, states):
    """Reduced potentials of the kept rows as u[state][row], and the number of rows drawn from every state."""
    u = [[] for _ in states]
    n_k = [0] * len(states)
    for file in leg["files"]:
        table = file["unk"]
        values = read_f64(folder / table["values"])
        index = read_f64(folder / table["index"])
        columns = [table["columns"].index(state) for state in states]
        width = len(table["columns"])
        index_width = len(table["index_names"])
        kept = set(table["decorrelated"]["times"])
        for row in range(table["shape"][0]):
            time, *state = index[row * index_width : (row + 1) * index_width]
            if time in kept:
                n_k[states.index(state)] += 1
                for k, column in enumerate(columns):
                    u[k].append(mp.mpf(values[row * width + column]))
    return u, n_k


def weights(u, n_k, f):
    """W[n][k] = exp(f_k - u_kn) / sum_l N_l exp(f_l - u_ln)."""
    rows = []
    for n in range(len(u[0])):
        terms = [mp.exp(f_k - u_k[n]) for f_k, u_k in zip(f, u)]
        total = mp.fsum(count * term for count, term in zip(n_k, terms))
        rows.append([term / total for term in terms])
    return rows


def solve(u, n_k, start):
    """Free energies relative to the first state: Newton steps for the states with samples, then all states."""
    states = range(len(u))
    free = [k for k in states if n_k[k] > 0][1:]  # the first state with samples keeps its value
    f = [mp.mpf(x) for x in start]
    for _ in range(100):
        w = weights(u, n_k, f)
        gradient = [n_k[k] * (1 - mp.fsum(row[k] for row in w)) for k in free]
        if max(abs(g) for g in gradient) < mp.mpf(10) ** (10 - mp.mp.dps):
            break
        hessian = mp.matrix(len(free), len(free))
        for a, i in enumerate(free):
            for b, j in enumerate(free):
                hessian[a, b] = -n_k[i] * n_k[j] * mp.fsum(row[i] * row[j] for row in w)
            hessian[a, a] += n_k[i] * mp.fsum(row[i] for row in w)
        step = mp.lu_solve(hessian, mp.matrix(gradient))
        for a, i in enumerate(free):
            f[i] += step[a]
    else:
        sys.exit("The Newton steps did not converge.")
    # f_k = -ln sum_n exp(-u_kn) / sum_l N_l exp(f_l - u_ln), which also holds for a state without samples
    f = [f[k] - mp.log(mp.fsum(row[k] for row in w)) for k in states]
    return [x - f[0] for x in f]


def errors(u, n_k, f):
    """Errors of all differences: Theta = V S (1 - S V^T N V S)^+ S V^T with W^T W = V S^2 V^T."""
    size = len(u)
    w = weights(u, n_k, f)
    values, vectors = mp.eigsy(mp.matrix([[mp.fsum(row[i] * row[j] for row in w) for j in range(size)] for i in range(size)]))
    vs = vectors * mp.diag([mp.sqrt(max(x, 0)) for x in values])
    values, vectors = mp.eigsy(mp.eye(size) - vs.T * mp.diag(n_k) * vs)
    # One eigenvalue is zero: a constant added to all free energies changes nothing.
    inverse = mp.diag([1 / x if x > mp.mpf(10) ** -20 else mp.mpf(0) for x in values])
    theta = vs * vectors * inverse * vectors.T * vs.T
    return [[mp.sqrt(abs(theta[i, i] + theta[j, j] - 2 * theta[i, j])) for j in range(size)] for i in range(size)]


def largest_difference(ours, theirs):
    return max(abs(mp.mpf(a) - b) for row, other in zip(ours, theirs) for a, b in zip(row, other))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("reference", type=pathlib.Path)
    parser.add_argument("leg")
    parser.add_argument("--fixture", type=pathlib.Path)
    args = parser.parse_args()

    path = args.reference / f"{args.leg}.json"
    leg = json.loads(path.read_text())
    mbar = leg["estimators_decorrelated"]["MBAR"]
    u, n_k = kept_rows(args.reference, leg, mbar["states"])
    print(f"{args.leg}: {len(u[0])} rows, {len(u)} states, {sum(n > 0 for n in n_k)} of them with samples")

    f = solve(u, n_k, mbar["delta_f"][0])
    delta_f = [[b - a for b in f] for a in f]
    d_delta_f = errors(u, n_k, f)
    print(f"largest error {mp.nstr(max(max(row) for row in d_delta_f), 12)} kT")
    print(f"alchemlyb is within {mp.nstr(largest_difference(mbar['delta_f'], delta_f), 2)} kT of the free energies and {mp.nstr(largest_difference(mbar['d_delta_f'], d_delta_f), 2)} kT of their errors")

    exact = {"delta_f": [[float(x) for x in row] for row in delta_f], "d_delta_f": [[float(x) for x in row] for row in d_delta_f]}
    mbar["exact"] = exact
    path.write_text(json.dumps(leg))
    if args.fixture:
        first = {name: matrix[0] for name, matrix in exact.items()}
        args.fixture.write_text(json.dumps({"n_k": n_k, "u": [[float(x) for x in row] for row in u], "from_first_state": first}) + "\n")


if __name__ == "__main__":
    main()
