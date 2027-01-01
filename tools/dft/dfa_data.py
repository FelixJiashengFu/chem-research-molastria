"""Rebuild the teaching data, without executing upstream code or loading model weights.

Python 3.10+ (standard library). From the repo root:
    python3 tools/dft/dfa_data.py /path/to/dfa_recommender
    python3 tools/dft/dfa_data.py --check
The optional path is a checkout of hjkgrp/dfa_recommender at REV. With no checkout
the six SHA-256-pinned files are fetched from GitHub. No network calls on the page.
"""
import argparse
import csv
import hashlib
import json
import math
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

REV = "e76c9b3ac3ee3a97fd339fdd9728fcf3aaa35e77"
ROOT = "https://raw.githubusercontent.com/hjkgrp/dfa_recommender/" + REV + "/"
DEST = Path(__file__).resolve().parents[2] / "public/dft/dfa-data.js"
GEOM = "dfa_recommender/data/optgeos/VSS-452/fe_2_" + "cs-C-0-0_" * 6 + "5.xyz"
FILES = {
    "dfa_recommender/data/VSS-452.csv": "221555cdb615e297e74183c26ba1942131ccb38ad23184f365e26d08531f8b5e",
    "dfa_recommender/data/CSD-76.csv": "327732b5536a0faf9ee962b5d0c7ec4dafc28eeceb17548507785cab43c1453f",
    "dfa_recommender/tutorials-submitted/predict_small452_set.ipynb": "5b01f5f5e16d6f86bb9779c760171381a11be20282fd0b9d5574b2f4c99c8c70",
    "dfa_recommender/tutorials-submitted/generalize_CSD78_set.ipynb": "d7756a2749e7271991af4651c39a84ed07bb7b2e0c1ca6969f2e24d3909d2554",
    GEOM: "ccdcf95e47544094474aeee51bed16370c417060b7f3c96a3866a3f42d4499b1",
    "LICENSE": "ca14d141afcc0538a240b94b0560701b0ff81abcec3ad48767953e1ab63801b9",
}
# Frozen before evaluation. Zero-based VSS rows, numpy 2.3.5:
# default_rng(452).permutation(flatnonzero(train == 1))[:60]
VALID = {59, 22, 332, 245, 350, 141, 431, 152, 19, 418, 44, 415, 256, 77, 305,
         416, 200, 155, 116, 162, 299, 413, 430, 359, 446, 187, 336, 370, 315, 71,
         178, 166, 105, 95, 63, 435, 75, 184, 351, 107, 201, 153, 115, 272, 177,
         212, 92, 100, 25, 42, 406, 432, 450, 198, 323, 106, 380, 101, 53, 36}
BASE = ["bp86", "blyp", "pbe", "tpss", "scan", "m06-l", "mn15-l", "b3p86",
        "b3pw91", "pbe0", "b3lyp", "tpssh", "scan0", "m06", "m06-2x", "mn15",
        "wb97x", "LRC-wPBEh", "b2gpplyp", "pbe0-dh", "dsd-blyp-d3bj",
        "dsd-pbeb95-d3bj", "dsd-pbep86-d3bj"]
DFAS = BASE + [f"{f}_hfx_{p}" for f in ("blyp", "pbe", "scan", "m06-l", "mn15-l")
               for p in (10, 20, 30, 40, 50)]


def fetch(folder, file):
    if folder:
        p = folder / file
        raw = (p if p.is_file() else folder / Path(file).name).read_bytes()
    else:
        with urllib.request.urlopen(ROOT + file, timeout=60) as response:
            raw = response.read()
    if hashlib.sha256(raw).hexdigest() != FILES[file]:
        raise ValueError("Source checksum changed: " + file)
    return raw.decode("utf-8")


def observation(i, row, csd=False):
    ref = float(row["dlpno-CCSD_T.vertsse"])
    gaps = []
    for f in DFAS:
        raw = row[f + ".vertsse"]
        delta = row["delta." + f + ".vertsse"]
        x = float(raw) if raw else None
        if x is None:
            assert not delta
        else:
            assert abs(x - ref - float(delta)) < 1e-6
        gaps.append(x)
    assert gaps[10] is not None
    name = row["name"]
    if csd:
        # No CSD coordinates, reconstructed structures or inferred oxidation states.
        tag = name.split("_")[1]
    else:
        ligands = Counter(x.split("-")[0] for x in name.split("_")[2:-1])
        assert sum(ligands.values()) == 6
        tag = " · ".join(f"{n}× {k}" for k, n in ligands.items())
    return dict(id=i, m=row["metal"].capitalize(), ox=None if csd else int(row["ox"]),
                tag=tag, ref=ref, gaps=gaps)


def key(row, kind):
    if kind == "fixed":
        return "all"
    if kind == "metal":
        return row["m"]
    element, width = kind.split("_")
    return (row["m"] if element == "metal" else "") + "/" + str(math.floor(row["gaps"][10] / int(width)))


def fit(train, kind, k):
    # Each functional has its OWN support. There is no missing-value imputation.
    def col(group, j):
        return [abs(r["gaps"][j] - r["ref"]) for r in group if r["gaps"][j] is not None]
    global_means = [math.fsum(y) / len(y) for j in range(len(DFAS)) if (y := col(train, j))]
    assert len(global_means) == len(DFAS)
    groups = defaultdict(list)
    for r in train:
        groups[key(r, kind)].append(r)
    ranks = {}
    for t, group in groups.items():
        scores, support = [], []
        for j, mu in enumerate(global_means):
            y = col(group, j)
            support.append(len(y))
            scores.append((math.fsum(y) + k * mu) / (len(y) + k))
        # Stable sort BEFORE rounding. Filtering this order by DFA gives the
        # exact refit for a smaller pool because each score is column-local.
        ranks[t] = dict(n=len(group), order=sorted(range(len(DFAS)), key=scores.__getitem__),
                        score=[round(x, 5) for x in scores], support=support)
    return ranks


def validate(train):
    fit_rows = [r for r in train if r["id"] not in VALID]
    val = [r for r in train if r["id"] in VALID]
    assert (len(fit_rows), len(val)) == (240, 60)
    global_rank = fit(fit_rows, "fixed", 0)["all"]
    for kinds, expected in [(["metal"], "metal"), (["gap_10", "gap_20", "metal_10", "metal_20"], "metal_10")]:
        trials = []
        for kind in kinds:
            for k in (1, 5, 20):
                ranks = fit(fit_rows, kind, k)
                errors = []
                for r in val:
                    order = ranks.get(key(r, kind), global_rank)["order"]
                    x = next(r["gaps"][j] for j in order if r["gaps"][j] is not None)
                    errors.append(abs(x - r["ref"]))
                trials.append((math.fsum(errors) / len(val), kind, k))
        loss, kind, k = min(trials)
        print(f"Validation MAE {loss:.5f}, {kind}, k={k}")
        assert (kind, k) == (expected, 5)


def build(folder):
    vss, csd, id_book, ood_book, geom, license_text = (fetch(folder, name) for name in FILES)
    vss = list(csv.DictReader(vss.splitlines()))
    train = [observation(i, r) for i, r in enumerate(vss) if r["train"] == "1"]
    validate(train)
    ranks = {**fit(train, "fixed", 0), **fit(train, "metal", 5), **fit(train, "metal_10", 5)}
    tests = [[observation(i, r) for i, r in enumerate(vss) if r["train"] == "0"],
             [observation(i, r, True) for i, r in enumerate(csv.DictReader(csd.splitlines()))]]
    assert [len(a) for a in tests] == [152, 76]
    assert [sum(r["gaps"].count(None) for r in a) for a in tests] == [98, 9]
    assert GEOM.endswith("/" + vss[227]["name"] + ".xyz")
    xyz = [line.split() for line in geom.splitlines()[2:]]
    assert [a[0] for a in xyz] == ["Fe"] + ["C", "S"] * 6
    # Histograms are sorted, so they cannot be joined to row IDs.
    nn = []
    for book, cell, n in [(id_book, 27, 152), (ood_book, 22, 76)]:
        saved = json.loads(book)["cells"][cell]["outputs"][0]["data"]
        values = saved["application/vnd.plotly.v1+json"]["data"][0]["x"]
        assert len(values) == n and min(values) >= 0
        nn.append(values)
    data = dict(rev=REV, dfas=DFAS, tests=tests, ranks=ranks, nn=nn,
                xyz=[[float(c) for c in a[1:]] for a in xyz])
    return ("/* Generated by tools/dft/dfa_data.py. Test gaps and saved NN error distributions,\n"
            "   plus independent teaching rankings and VSS-452 geometry #227.\n"
            "   Duan, Nandy, Meyer, Arunachalam & Kulik, doi:10.1038/s43588-022-00384-0.\n"
            "   https://doi.org/10.5281/zenodo.7350957 · https://creativecommons.org/licenses/by/4.0/\n"
            + license_text.strip() + "\n*/\nwindow.MOLASTRIA_DFA_DATA = "
            + json.dumps(data, allow_nan=False, separators=(",", ":")) + ";\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, nargs="?")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    text = build(args.folder)
    if args.check:
        if DEST.read_text(encoding="utf-8") != text:
            raise SystemExit("dfa-data.js is stale")
    else:
        DEST.write_bytes(text.encode("utf-8"))
    print(DEST.name, len(text), "characters")
