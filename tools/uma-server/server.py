"""MolAstria online models: the site owner's GPU, open to visitors through the account service.

Runs on the owner's computer in the UMA environment. Cloudflare Tunnel connects it to the account Worker
(deploy/account-worker.js, routes /uma/* and /v1/*), which checks the calling site or API key, enforces model licence
terms and quotas, and adds the shared secret. This service requires that secret and listens on 127.0.0.1 only.

    python -X utf8 tools/uma-server/server.py [--port 8765] [--device auto|cuda|cpu] [--mace-python PATH]
        [--aimnet-python PATH] [--molnextr-python PATH] [--decimer-python PATH] [--xtb PATH] [--xtb-python PATH] [--dbcata-python PATH --dbcata-dir PATH]
        [--materials-python PATH] [--mace-mp-model PATH]

Models: the fairchem checkpoints (UMA-S 1.2.1, 1.2, 1.2.1 D4rev, 1.1; eSEN and AllScAIP trained on OMol25) and
ANI-2x (TorchANI) run in this process; MACE-OFF23 small / medium / large,
MACE-OMOL-0 and MACE-MDP run in mace_worker.py under the MACE environment's Python (--mace-python), because
mace-torch and fairchem need different e3nn versions. AIMNet2 (isayevlab/aimnetcentral, MIT) runs in aimnet_worker.py
under its own environment's Python (--aimnet-python), because it needs a newer torch than fairchem; it takes neutral
and charged closed-shell molecules. GFN2-xTB, GFN1-xTB and GFN-FF use a persistent
libxtb worker (--xtb-python) or the xtb program (grimme-lab/xtb, LGPL-3.0) on the CPU. ALPB water requires
the executable (--xtb or found in the environment or on PATH) with libxtb API 1.0. Protein MD runs OpenMM (Amber ff14SB + GBSA-OBC2 implicit water) on a PDB
entry downloaded from RCSB by its ID (openmm_backend.py; needs openmm and pdbfixer in this environment, uses CUDA,
then OpenCL, then the CPU). quacc (Quantum-Accelerators/quacc, BSD 3-Clause, pip install quacc) runs small batches
through its recipes (quacc_backend.py): GFN2-xTB with tblite or the xtb program, Psi4 single points, and EMT bulk-to-
slab surface energies. MolNexTR (CYF2000127/MolNexTR, Apache-2.0) reads drawn structures from images (job ocsr,
model molnextr) in molnextr_worker.py under its own environment's Python (--molnextr-python); ocsr_backend.py holds its
limits and checks. DECIMER (Kohulan/DECIMER-Image_Transformer and DECIMER-Image-Segmentation, MIT; TensorFlow) reads
structures the same way (job ocsr, model decimer, with a hand-drawn model too) and finds every structure on a whole page
(job docseg) in decimer_worker.py under its own environment's Python (--decimer-python); decimer_backend.py holds its
page limits and checks. DBCata (Huo & Cao, Nat Commun 2026, GPL-3.0) generates adsorbate-on-alloy-surface structures
in its own environment (--dbcata-python, --dbcata-dir): dbcata_worker.py, the only GPL-3.0 file here, runs as a
separate process and talks JSON lines with this MIT service, which never imports DBCata (THIRD-PARTY-DBCata.md);
the structures, sites, heuristics and energies are dbcata_core.py. Periodic CHGNet, MACE-MP small and EMT run in an
isolated CPU process for each crystal, using only local weights. A model whose package or environment is missing is
simply reported as not ready. Every model is one ASE calculator (charge and spin multiplicity in atoms.info), and every
calculation is written once against that calculator in chemjobs.py.

Queues: models in a lane share one queue, with one job running at a time per lane. Twelve lanes run side by side:
the fairchem models (they take turns on one GPU worker; UMA-S 1.2.1 stays loaded, two
others are kept), ANI-2x, the MACE models (one GPU process, taking turns), AIMNet2 (its own GPU process), MolNexTR
(its own GPU process), DECIMER (its own TensorFlow process), xTB (the CPU), OpenMM (protein MD), quacc (its recipes, on the CPU), phonopy-EMT phonons (the
CPU), materials (periodic single points and relaxations) and DBCata (one GPU process with DBCata and UMA-S 1.1). A visitor has at
most one job waiting or running at a time (the account service passes a hashed visitor id, never the IP).
Finished results are cached in memory and SQLite by model, job, input, charge, spin and params.

The secret is read from tools/uma-server/secret.local (written by new-secret.mjs, kept out of git) or from the
environment variable MOLASTRIA_UMA_SECRET (with --fake the environment variable comes first, for tests).

API v3 (JSON; every request carries the header X-MolAstria-Key):
    GET  /health      {ok, api: 3, ready, model, device, gpu, queue, running, done, cached, models: {id: {ready, jobs, queue, running}}}
    POST /jobs        {model, job, smiles? | xyz?, charge?, spin?, params?, who?}  ->  {id, status, position} or a cached result
                      job: sp opt freq conf scan md rxn ts neb ipea spin bde pa polar ir pmd qflow qslab phon crystal ocsr docseg adsgen. pmd (model
                      openmm-amber14) takes no structure: params {pdb_id, chains?, ps?, temperature?}. qflow (quacc-gfn2,
                      quacc-psi4) takes a batch in params {items: [SMILES, up to 8], recipe: static | relax | relax_freq,
                      fmax?, temperature?, method?, basis?}; qslab (quacc-emt) params {element, max_index?}. ts and neb
                      (every model with forces; XYZ only, at most 50 atoms; Sella): ts takes the TS guess as xyz, params
                      {fmax?, irc?, irc_steps?}; neb takes the reactant as xyz and params {product_xyz, images?, fmax?,
                      irc?, irc_steps?}. phon (phonopy-emt, and the UMA checkpoints with the inorganic-materials task
                      omat; phonon_backend.py) takes a crystal in params {preset | structure + format (poscar | cif),
                      supercell?, displacement?, relax?, mesh?, t_max?}, not smiles or xyz. crystal (chgnet, mace-mp-small,
                      crystal-emt) takes params {structure, format: poscar | cif, relax?: none | positions | cell,
                      steps?, fmax?}. ocsr (molnextr) takes
                      params {images: [base64 PNG or JPEG, 1 to 8]} and returns one SMILES + molfile + confidence
                      per image; the result's params say only how many images there were. ocsr (decimer) takes the same,
                      plus params.hand_drawn (bool) for DECIMER's hand-drawn model. docseg (decimer) takes one page in
                      params {page: base64 PNG or JPEG} and returns every structure DECIMER Segmentation finds on it, each
                      with its box (fractions of the page) and SMILES; at most decimer_backend.MAX_SEGMENTS are read. adsgen (dbcata) takes no structure either:
                      params {metal_a, metal_b, ratio, facet, adsorbate, polish?, steps?, lattice?}, only inside
                      DBCata's training domain (dbcata_core.check). The old form {smiles, model?, job:
                      ipea | opt | polar, charge?, spin?} (the desktop app's Meta page) works as before.
    GET  /jobs/<id>   {id, status: queued | running | done | error, position, progress?: {done, total, note}, result?, error?}

Same definitions as the desktop runner and the Meta page scripts: RDKit ETKDG (seed 42) + MMFF, then the model,
LBFGS to fmax 0.02 eV/A; adiabatic IP = E(+1) - E(0) and EA = E(0) - E(-1) in eV, each charge state relaxed.
"polar" (MACE-MDP) relaxes with MACE-OFF23 medium and predicts the dipole and polarizability on that geometry.
"""
import argparse
import collections
import concurrent.futures
from contextlib import contextmanager
import hashlib
import hmac
import json
import math
import os
import queue as queue_mod
import re
import secrets
import sqlite3
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np

import chemjobs as cj
import ocsr_backend as ocb
import decimer_backend as decb
import dbcata_core as dc
import materials_backend as mb
import openmm_backend as ob
import phonon_backend as pb
import quacc_backend as qb
import tsjobs as tj
import xtb_backend as xb

HERE = os.path.dirname(os.path.abspath(__file__))
UMA = "uma-s-1p2p1"
OFF_ELEMENTS = ("H", "C", "N", "O", "F", "P", "S", "Cl", "Br", "I")
OMOL_ELEMENTS = tuple(cj.chemical_symbols[1:84])  # H to Bi, the elements of OMol25
AIMNET_ELEMENTS = ("H", "B", "C", "N", "O", "F", "Si", "P", "S", "Cl", "As", "Se", "Br", "I")  # aimnet_worker.ELEMENTS
# Jobs by kind of model: A takes charges and spin states, B and C neutral closed-shell molecules only, D is MACE-MDP.
A_JOBS = ("sp", "opt", "freq", "conf", "scan", "md", "rxn", "ts", "neb", "ipea", "spin", "bde", "pa")
B_JOBS = ("sp", "opt", "freq", "conf", "scan", "md", "rxn", "ts", "neb")
D_JOBS = ("polar", "ir")
# Closed-shell models that take ions (AIMNet2): moving a proton keeps every species closed-shell, so pa works; IP / EA,
# spin gaps and bond dissociation need radicals and are left out.
I_JOBS = B_JOBS + ("pa",)
# xTB takes charges and spin states, but its IP / EA are far off (measured 2026-11-11 with xtb 6.7.1, adiabatic, at
# the ETKDG start: GFN2 benzene / ethanol / water 14.2 / 14.4 / 18.1 eV, GFN1 15.0 / 15.9 / 20.5 eV; experiment about
# 9.2 / 10.5 / 12.6 eV; the methods were never fitted to vertical charge changes), so no ipea. GFN-FF has no spin.
X_JOBS = tuple(j for j in A_JOBS if j != "ipea")
P_JOBS = ("pmd",)  # protein MD from a PDB ID (OpenMM)
Q_JOBS = ("qflow", "qslab")  # quacc: a batch of molecules through one recipe; EMT bulk -> slabs
PH_JOBS = ("phon",)  # phonons of a crystal (phonopy + spglib + seekpath; phonon_backend.py): UMA's omat task, or EMT
CRYSTAL_JOBS = ("crystal",)  # energy, forces, stress and optional geometry / cell relaxation
O_JOBS = ("ocsr",)  # structure images -> SMILES (MolNexTR; ocsr_backend.py, molnextr_worker.py)
DEC_JOBS = ("ocsr", "docseg")  # DECIMER: crops -> SMILES, and a whole page -> every structure on it (decimer_backend.py)
IMAGE_JOBS = ("ocsr", "docseg")
G_JOBS = ("adsgen",)  # DBCata: an adsorbate on a binary-alloy surface, every site, then UMA-OC20 energies
JOBS = A_JOBS + D_JOBS + P_JOBS + Q_JOBS + PH_JOBS + CRYSTAL_JOBS + DEC_JOBS + G_JOBS
NO_STRUCTURE_JOBS = ("rxn", "pmd", "qflow", "qslab", "phon", "crystal", "ocsr", "docseg", "adsgen")  # input in params
SMILES_JOBS = ("conf", "rxn", "bde", "pa")  # and polar with params.average
TS_JOBS = ("ts", "neb")  # transition states with Sella (tsjobs.py); XYZ input only, at most tj.MAX_ATOMS atoms
INDEX_JOBS = ("scan", "bde", "pa")  # params name atoms by index
TIME_LIMITS = {"sp": 120, "opt": 120, "pmd": 900, "qflow": 900, "qslab": 300, "ts": 900, "neb": 1200, "phon": 900, "ocsr": 120,
               "docseg": 300, "adsgen": 900, "crystal": 900}  # seconds; every other job 600
DEFAULT_LIMIT = 600


# id -> name, lane (which worker computes it), jobs, whether charged / open-shell input is allowed, elements, direct.
# Which models offer IP / EA was decided by vertical IPs at the ETKDG geometry, measured on 2026-11-05 (benzene /
# ethanol / water; experiment about 9.2 / 10.5 / 12.6 eV). Models whose charge-state energies came out unreliable
# take neutral closed-shell molecules only, so a "cation" never silently returns a neutral answer:
#   UMA-S 1.2 9.27 / 10.57 / 12.61, AllScAIP-md conserving 9.28 / 10.57 / 12.53, direct 9.38 / 10.55 / 12.65;
#   UMA-S 1.2.1 9.28 / 10.56 / 6.41 and its D4rev fine-tune 9.38 / 10.66 / 6.11 (water too low; offered, with a note);
#   UMA-S 1.1 9.26 / 5.11 / 5.89, eSEN-sm conserving 9.21 / 4.84 / 0.03, eSEN direct models about 0, MACE-OMOL-0
#   9.11 / 5.02 / 0.04: neutral only. UMA-M 1.1 (an 11 GB checkpoint) does not fit this computer (15 GB RAM, 8 GB GPU).
# "direct" models predict forces directly instead of as the energy gradient; their results say so.
# omat: the UMA checkpoints that also carry the inorganic-materials task (OMat24; fairchem's pretrained_models.json lists
# form_elem_refs for them), so they compute periodic crystals: phonons. The D4rev fine-tune and the OMol25-only
# eSEN / AllScAIP models do not.
def _fair(name, charged, direct=False, omat=False):
    return {"name": name, "lane": "fair", "jobs": (A_JOBS if charged else B_JOBS) + (PH_JOBS if omat else ()), "charged": charged,
            "elements": OMOL_ELEMENTS, "direct": direct}


def _mace(name, jobs, elements):
    return {"name": name, "lane": "mace", "jobs": jobs, "charged": False, "elements": elements, "direct": False}


MODELS = {
    UMA: _fair("UMA-S 1.2.1", True, omat=True),
    "uma-s-1p2": _fair("UMA-S 1.2", True, omat=True),
    "uma-s-1p2p1-ft-d4rev": _fair("UMA-S 1.2.1 D4rev", True),
    "uma-s-1p1": _fair("UMA-S 1.1", False, omat=True),
    "allscaip-md-conserving-all-omol": _fair("AllScAIP-md conserving (OMol25)", True),
    "allscaip-md-direct-all-omol": _fair("AllScAIP-md direct (OMol25)", True, direct=True),
    "esen-sm-conserving-all-omol": _fair("eSEN-sm conserving (OMol25)", False),
    "esen-sm-direct-all-omol": _fair("eSEN-sm direct (OMol25)", False, direct=True),
    "esen-md-direct-all-omol": _fair("eSEN-md direct (OMol25)", False, direct=True),
    "ani-2x": {"name": "ANI-2x", "lane": "ani", "jobs": B_JOBS, "charged": False,
               "elements": ("H", "C", "N", "O", "F", "S", "Cl"), "direct": False},
    "mace-off23-small": _mace("MACE-OFF23 small", B_JOBS, OFF_ELEMENTS),
    "mace-off23-medium": _mace("MACE-OFF23 medium", B_JOBS, OFF_ELEMENTS),
    "mace-off23-large": _mace("MACE-OFF23 large", B_JOBS, OFF_ELEMENTS),
    "mace-omol-0": _mace("MACE-OMOL-0", B_JOBS, OMOL_ELEMENTS),  # 83 elements, H to Bi
    "mace-mdp": _mace("MACE-MDP", D_JOBS, OFF_ELEMENTS),
    # AIMNet2 (isayevlab, MIT; aimnet_worker.py in aimnet-env): wB97M-D3 quality for neutral and charged closed-shell
    # molecules of 14 elements. It reads the charge but not the multiplicity, so radicals are refused ("closed").
    # Its charge-state energies were checked with aimnet_selftest.py before it was offered (docs/RUNBOOK.md).
    "aimnet2": {"name": "AIMNet2 (wB97M-D3)", "lane": "aimnet", "jobs": I_JOBS, "charged": True, "closed": True,
                "elements": AIMNET_ELEMENTS, "direct": False},
    # GFN2 / GFN1 parametrise H to Rn (Z 1-86); GFN-FF too. Elements past Bi rarely matter and keep the list as OMol25.
    "gfn2-xtb": {"name": "GFN2-xTB", "lane": "xtb", "jobs": X_JOBS, "charged": True, "elements": OMOL_ELEMENTS, "direct": False},
    "gfn2-xtb-alpb-water": {"name": "GFN2-xTB (ALPB water)", "lane": "xtb", "jobs": X_JOBS, "charged": True,
                            "elements": OMOL_ELEMENTS, "direct": False},
    "gfn1-xtb": {"name": "GFN1-xTB", "lane": "xtb", "jobs": X_JOBS, "charged": True, "elements": OMOL_ELEMENTS, "direct": False},
    "gfn-ff": {"name": "GFN-FF", "lane": "xtb", "jobs": B_JOBS, "charged": False, "elements": OMOL_ELEMENTS, "direct": False},
    # proteins only: the structure comes from the PDB by its ID, not from SMILES or XYZ
    "openmm-amber14": {"name": "OpenMM Amber ff14SB + OBC2", "lane": "openmm", "jobs": P_JOBS, "charged": False,
                       "elements": (), "direct": False},
    # quacc recipes (quacc_backend.py); the molecules come in params.items, the metal in params.element
    "quacc-gfn2": {"name": "quacc · GFN2-xTB", "lane": "quacc", "jobs": ("qflow",), "charged": True,
                   "elements": OMOL_ELEMENTS, "direct": False},
    "quacc-psi4": {"name": "quacc · Psi4", "lane": "quacc", "jobs": ("qflow",), "charged": True,
                   "elements": tuple(cj.chemical_symbols[1:37]), "direct": False},  # H to Kr: the small bases stop there
    "quacc-emt": {"name": "quacc · EMT", "lane": "quacc", "jobs": ("qslab",), "charged": False,
                  "elements": qb.EMT_METALS, "direct": False},
    # phonons of crystals on the CPU with ASE's EMT (its seven fcc metals): the fully local path, no model weights
    "phonopy-emt": {"name": "phonopy · EMT", "lane": "phonon", "jobs": PH_JOBS, "charged": False,
                    "elements": pb.EMT_METALS, "direct": False},
    # The materials worker checks the elements against the selected periodic potential after parsing the cell.
    "chgnet": {"name": "CHGNet", "lane": "materials", "jobs": CRYSTAL_JOBS, "charged": False,
               "elements": (), "direct": False},
    "mace-mp-small": {"name": "MACE-MP small", "lane": "materials", "jobs": CRYSTAL_JOBS, "charged": False,
                      "elements": (), "direct": False},
    "crystal-emt": {"name": "ASE · EMT", "lane": "materials", "jobs": CRYSTAL_JOBS, "charged": False,
                    "elements": pb.EMT_METALS, "direct": False},
    # structure images -> SMILES + molfile (MolNexTR, Apache-2.0; molnextr_worker.py in molnextr-env): no molecule in
    # the request, the pictures come in params.images
    "molnextr": {"name": "MolNexTR", "lane": "molnextr", "jobs": O_JOBS, "charged": False, "elements": (), "direct": False},
    # DECIMER (MIT; TensorFlow in decimer-env, decimer_worker.py): the same crops, a hand-drawn model, and whole pages
    "decimer": {"name": "DECIMER", "lane": "decimer", "jobs": DEC_JOBS, "charged": False, "elements": (), "direct": False},
    # DBCata (dbcata_worker.py, its own environment); the alloy and the adsorbate come in params, from fixed lists
    "dbcata": {"name": "DBCata + UMA-OC20", "lane": "dbcata", "jobs": G_JOBS, "charged": False,
               "elements": dc.METALS, "direct": False},
}
SMILES_OK = re.compile(r"^[A-Za-z0-9@+\-\[\]()=#$%/\\.:~*]{1,200}$")
WHO_OK = re.compile(r"^[0-9a-f]{16}$")
MAX_HEAVY, MAX_ATOMS, MAX_QUEUE = 30, 120, 25
MAX_CACHE_ENTRIES = 500
MAX_BODY = 32768  # bytes; an XYZ of 120 atoms fits easily
CRYSTAL_BODY = 2 * mb.MAX_TEXT + 8192  # JSON escaping of ASCII quotes, tabs and newlines plus request metadata
OCSR_BODY = (ocb.MAX_TOTAL + 2) // 3 * 4 + 8192  # an ocsr job's images (or a docseg page) in base64, and room for the rest
MACE_TIMEOUT = 900  # seconds one MACE call may take before its process is restarted
DBCATA_LOAD = 600  # seconds DBCata, its classifier and UMA may take to load


class BadRequest(ValueError):
    pass


def reject_json_constant(value):
    raise ValueError(f"{value} is not valid JSON")


def uma_settings():
    """The fairchem preset to load UMA with. The default one may compile the model with torch.compile, which needs
    Triton; Windows has none, so there UMA runs the full-precision path without compilation, slower but exact. The
    names depend on the release: "batch" from 2.22 on, "single_point" from 2.27 on, which has no default any more."""
    names = ()
    for module in ("fairchem.core.units.mlip_unit.api.inference", "fairchem.core.units.mlip_unit.inference"):
        try:
            names = tuple(__import__(module, fromlist=["NAME_TO_INFERENCE_SETTING"]).NAME_TO_INFERENCE_SETTING)
            break
        except (ImportError, AttributeError):
            continue
    try:
        import triton  # noqa: F401
        if not names or "default" in names:
            return "default"
    except ImportError:
        pass
    return next((name for name in ("single_point", "batch", "default") if name in names), "batch")


def read_secret(prefer_env=False):
    env = os.environ.get("MOLASTRIA_UMA_SECRET", "").strip()
    if prefer_env and env:
        return env
    path = os.path.join(HERE, "secret.local")
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            value = f.read().strip()
        if value:
            return value
    return env


# ---- params --------------------------------------------------------------------------------------------------------
def _number(p, key, lo, hi, default, integer=False):
    v = p.get(key, default)
    ok = isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and lo <= v <= hi
    if not ok or (integer and v != int(v)):
        raise BadRequest(f"params.{key} must be {'an integer' if integer else 'a number'} from {lo:g} to {hi:g}")
    return int(v) if integer else float(v)


def _flag(p, key, default=False):
    v = p.get(key, default)
    if not isinstance(v, bool):
        raise BadRequest(f"params.{key} must be true or false")
    return v


def _choice(p, key, options, default):
    v = p.get(key, default)
    if v not in options:
        raise BadRequest(f"params.{key} must be one of: {', '.join(options)}")
    return v


def _indices(p, key, length):
    v = p.get(key)
    if not (isinstance(v, list) and len(v) == length and
            all(isinstance(x, int) and not isinstance(x, bool) and x >= 0 for x in v) and len(set(v)) == length):
        raise BadRequest(f"params.{key} must be {length} different non-negative integers")
    return [int(x) for x in v]


def job_params(job, raw):
    """The request's params for one job, checked against the allowed ranges, with defaults filled in. Unknown keys
    are ignored. Checks that need the molecule (atom indices, spin parity) come later."""
    if not isinstance(raw, dict):
        raise BadRequest("params must be an object")
    temperature = lambda: _number(raw, "temperature", 10, 2000, 298.15)  # noqa: E731
    if job == "opt":
        return {"fmax": _number(raw, "fmax", 0.001, 0.1, 0.02)}
    if job == "freq":
        return {"temperature": temperature(), "symmetry": _number(raw, "symmetry", 1, 24, 1, True)}
    if job == "conf":
        return {"n": _number(raw, "n", 2, 30, 10, True), "temperature": temperature(),
                "window_kcal": _number(raw, "window_kcal", 1, 30, 10)}
    if job == "scan":
        out = {"atoms": _indices(raw, "atoms", 4), "start": _number(raw, "start", -360, 360, -180),
               "end": _number(raw, "end", -360, 360, 180), "points": _number(raw, "points", 3, 24, 13, True)}
        if out["end"] <= out["start"]:
            raise BadRequest("params.end must be greater than params.start")
        return out
    if job == "md":
        return {"temperature": _number(raw, "temperature", 10, 1500, 300), "timestep_fs": _number(raw, "timestep_fs", 0.1, 2.0, 0.5),
                "steps": _number(raw, "steps", 100, 2000, 1000, True), "friction": _number(raw, "friction", 0.001, 0.1, 0.01)}
    if job == "rxn":
        reaction = raw.get("reaction")
        if not isinstance(reaction, str) or not reaction.strip() or len(reaction) > 400:
            raise BadRequest("params.reaction must be a reaction SMILES (A.B>>C.D) of at most 400 characters")
        return {"reaction": reaction.strip(), "thermo": _flag(raw, "thermo"), "temperature": temperature()}
    if job == "ipea":
        return {"mode": _choice(raw, "mode", ("vertical", "adiabatic", "both"), "adiabatic")}
    if job == "spin":
        if "spins" not in raw:
            return {"spins": None}  # the two lowest multiplicities that fit the electron count, filled in later
        v = raw["spins"]
        if not (isinstance(v, list) and len(v) == 2 and all(isinstance(x, int) and not isinstance(x, bool) and 1 <= x <= 4 for x in v)
                and v[0] != v[1]):
            raise BadRequest("params.spins must be two different multiplicities from 1 to 4")
        return {"spins": [int(x) for x in v]}
    if job == "bde":
        return {"bond": _indices(raw, "bond", 2), "thermo": _flag(raw, "thermo"), "temperature": temperature()}
    if job == "pa":
        site = raw.get("site")
        if not (isinstance(site, int) and not isinstance(site, bool) and site >= 0):
            raise BadRequest("params.site must be a non-negative integer (a heavy-atom index)")
        return {"site": site, "mode": _choice(raw, "mode", ("protonate", "deprotonate"), "protonate"),
                "thermo": _flag(raw, "thermo"), "temperature": temperature()}
    if job == "polar":
        return {"average": _flag(raw, "average"), "n": _number(raw, "n", 2, 20, 8, True)}
    if job == "pmd":
        pdb_id, chains = raw.get("pdb_id"), raw.get("chains", "")
        if not isinstance(pdb_id, str) or not ob.PDB_ID.match(pdb_id):
            raise BadRequest("params.pdb_id must be a four-character PDB ID such as 1L2Y")
        if not isinstance(chains, str) or (chains and not ob.CHAINS.match(chains)):
            raise BadRequest("params.chains must be chain letters such as A or AB (empty for every protein chain)")
        return {"pdb_id": pdb_id.upper(), "chains": "".join(dict.fromkeys(chains)),
                "ps": _number(raw, "ps", 1, ob.PS_MAX, ob.PS_DEFAULT, True),
                "temperature": _number(raw, "temperature", 250, 400, 300)}
    if job == "qflow":
        items = raw.get("items")
        if not (isinstance(items, list) and 1 <= len(items) <= qb.MAX_ITEMS and all(isinstance(x, str) for x in items)):
            raise BadRequest(f"params.items must be a list of 1 to {qb.MAX_ITEMS} SMILES")
        out = {"items": [x.strip() for x in items], "recipe": _choice(raw, "recipe", qb.RECIPES, "relax"),
               "fmax": _number(raw, "fmax", 0.001, 0.1, qb.OPT_FMAX), "temperature": temperature()}
        if "method" in raw or "basis" in raw:  # Psi4 only; checked against the model in parse()
            out["method"] = _choice(raw, "method", qb.PSI4_METHODS, "b3lyp-d3bj")
            out["basis"] = _choice(raw, "basis", qb.PSI4_BASES, "def2-svp")
        return out
    if job == "qslab":
        return {"element": _choice(raw, "element", qb.EMT_METALS, "Cu"), "max_index": _number(raw, "max_index", 1, 2, 1, True)}
    if job in TS_JOBS:
        out = {"fmax": _number(raw, "fmax", 0.001, 0.05, tj.TS_FMAX), "irc": _flag(raw, "irc", True),
               "irc_steps": _number(raw, "irc_steps", 10, tj.IRC_STEPS_MAX, tj.IRC_STEPS, True)}
        if job == "neb":
            product = raw.get("product_xyz")
            if not isinstance(product, str) or not product.strip():
                raise BadRequest("params.product_xyz must be the product's XYZ (the same atoms in the same order)")
            out.update(product_xyz=product, images=_number(raw, "images", tj.NEB_IMAGES_MIN, tj.NEB_IMAGES_MAX, tj.NEB_IMAGES, True))
        return out
    if job == "ocsr":
        images = raw.get("images")
        if not (isinstance(images, list) and 1 <= len(images) <= ocb.MAX_IMAGES and all(isinstance(x, str) for x in images)):
            raise BadRequest(f"params.images must be a list of 1 to {ocb.MAX_IMAGES} base64 PNG or JPEG images")
        out = {"images": list(images)}
        if _flag(raw, "hand_drawn", False):
            out["hand_drawn"] = True
        return out
    if job == "docseg":
        page = raw.get("page")
        if not isinstance(page, str) or not page:
            raise BadRequest("params.page must be one base64 PNG or JPEG image of the page")
        return {"page": page}
    if job == "phon":
        preset, structure = raw.get("preset"), raw.get("structure")
        if (preset in (None, "")) == (structure in (None, "")):
            raise BadRequest("give exactly one of params.preset and params.structure")
        sc = raw.get("supercell", [2, 2, 2])
        if not (isinstance(sc, list) and len(sc) == 3 and all(isinstance(x, int) and not isinstance(x, bool)
                                                              and 1 <= x <= pb.SUPERCELL_MAX for x in sc)):
            raise BadRequest(f"params.supercell must be three integers from 1 to {pb.SUPERCELL_MAX}")
        out = {"supercell": [int(x) for x in sc],
               "displacement": _number(raw, "displacement", pb.DISP[0], pb.DISP[1], pb.DISP[2]),
               "relax": _flag(raw, "relax", True), "mesh": _number(raw, "mesh", pb.MESH[0], pb.MESH[1], pb.MESH[2], True),
               "t_max": _number(raw, "t_max", pb.TMAX[0], pb.TMAX[1], pb.TMAX[2], True)}
        if preset not in (None, ""):
            out["preset"] = _choice(raw, "preset", tuple(pb.PRESETS), "Cu")
        else:
            if not isinstance(structure, str) or len(structure) > pb.MAX_TEXT:
                raise BadRequest(f"params.structure must be POSCAR or CIF text of at most {pb.MAX_TEXT} characters")
            out.update(structure=structure.replace("\r", ""), format=_choice(raw, "format", pb.FORMATS, "poscar"))
        return out
    if job == "crystal":
        try:
            return mb.validate_params(raw)
        except ValueError as e:
            raise BadRequest(str(e)) from None
    if job == "adsgen":
        try:  # the whole domain check is in dbcata_core, shared with the worker and its tests
            return dc.check(raw)
        except dc.DomainError as e:
            raise BadRequest(str(e)) from None
    return {}  # sp, ir


# ---- the backends: each turns a model into ef(symbols, positions, charge, spin) -> (energy, forces) -----------------
class FairchemBackend:
    """The fairchem checkpoints (UMA, eSEN, AllScAIP). UMA-S 1.2.1 stays loaded; the others are loaded when asked
    for and the least recently used one is dropped, so at most KEEP of them share the 8 GB GPU with it."""

    KEEP = 2

    def __init__(self, device):
        self.device, self.units = device, collections.OrderedDict()
        self.unit(UMA)

    def unit(self, model):
        if model in self.units:
            self.units.move_to_end(model)
            return self.units[model]
        import torch
        from fairchem.core import pretrained_mlip

        while sum(1 for m in self.units if m != UMA) >= self.KEEP:
            drop = next(m for m in self.units if m != UMA)
            del self.units[drop]
            if self.device == "cuda":
                torch.cuda.empty_cache()
        t = time.time()
        self.units[model] = pretrained_mlip.get_predict_unit(model, device=self.device, inference_settings=uma_settings())
        print(f"  loaded {model} in {time.time() - t:.1f} s", flush=True)
        return self.units[model]

    def periodic(self, model):
        """The checkpoint's inorganic-materials task as an ASE calculator, for crystals (cell and pbc set)."""
        from fairchem.core import FAIRChemCalculator

        return FAIRChemCalculator(self.unit(model), task_name="omat")

    def ef(self, model):
        from ase import Atoms
        from ase.calculators.calculator import all_changes
        from fairchem.core import FAIRChemCalculator

        calc = FAIRChemCalculator(self.unit(model), task_name="omol")

        def ef(symbols, positions, q, s):
            atoms = Atoms(symbols, positions=positions)
            atoms.info.update({"charge": q, "spin": s})
            calc.calculate(atoms, ["energy", "forces"], all_changes)
            return calc.results["energy"], calc.results["forces"]

        return ef


class AniBackend:
    def __init__(self, device):
        import torchani

        self.model = torchani.models.ANI2x(periodic_table_index=True).to(device)

    def ef(self, model):
        from ase import Atoms
        from ase.calculators.calculator import all_changes

        calc = self.model.ase()

        def ef(symbols, positions, q, s):  # neutral closed-shell only, checked on submission
            atoms = Atoms(symbols, positions=positions)
            calc.calculate(atoms, ["energy", "forces"], all_changes)
            return calc.results["energy"], calc.results["forces"]

        return ef


class MaceBackend:
    """mace_worker.py in the MACE environment, one JSON line per request; restarted if it dies or hangs."""

    SCRIPT, NAME = "mace_worker.py", "MACE"

    def __init__(self, python):
        self.python, self.proc, self.lines = python, None, None
        self.info = self.call({"op": "ping"}, timeout=180)

    def start(self):
        env = dict(os.environ, PYTHONUTF8="1")
        self.proc = subprocess.Popen([self.python, "-X", "utf8", "-u", os.path.join(HERE, self.SCRIPT)],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=None, env=env,
                                     text=True, encoding="utf-8", bufsize=1)
        self.lines = queue_mod.Queue()
        proc, lines = self.proc, self.lines

        def read():
            for line in proc.stdout:
                lines.put(line)
            lines.put(None)  # the process ended

        threading.Thread(target=read, daemon=True).start()

    def call(self, req, timeout=MACE_TIMEOUT):
        if self.proc is None or self.proc.poll() is not None:
            self.start()
        self.proc.stdin.write(json.dumps(req) + "\n")
        self.proc.stdin.flush()
        try:
            line = self.lines.get(timeout=timeout)
        except queue_mod.Empty:
            self.proc.kill()
            self.proc = None
            raise RuntimeError(f"the {self.NAME} process took longer than {timeout} s and was restarted")
        if line is None:
            self.proc = None
            raise RuntimeError(f"the {self.NAME} process stopped; it starts again with the next job")
        reply = json.loads(line)
        if not reply.get("ok"):
            raise RuntimeError(reply.get("error") or f"{self.NAME} failed")
        return reply

    def ef(self, model):
        def ef(symbols, positions, q, s):
            r = self.call({"op": "calc", "model": model, "symbols": list(symbols),
                           "positions": [[float(x) for x in row] for row in positions], "charge": q, "spin": s})
            return float(r["energy_ev"]), r["forces"]

        return ef

    def dp(self, symbols, positions):
        """MACE-MDP dipole in e*A and polarizability converted from e*A^2/V to a volume in A^3."""
        r = self.call({"op": "polar", "model": "mace-mdp", "symbols": list(symbols),
                       "positions": [[float(x) for x in row] for row in positions]})
        return np.array(r["dipole"], float), np.array(r["polarizability"], float) * cj.POL_TO_A3


class AimnetBackend(MaceBackend):
    """aimnet_worker.py in aimnet-env (AIMNet2 needs torch 2.10 or later, fairchem an older one): the same JSON
    lines as the MACE worker, energies and forces only."""

    SCRIPT, NAME = "aimnet_worker.py", "AIMNet2"

    def dp(self, symbols, positions):
        raise RuntimeError("AIMNet2 does not predict polarizabilities")


class MolnextrBackend(MaceBackend):
    """molnextr_worker.py in molnextr-env: the same JSON lines as the MACE worker; images in, one item per image out."""

    SCRIPT, NAME = "molnextr_worker.py", "MolNexTR"

    def recognise(self, images, timeout=ocb.MAX_IMAGES * 30):
        return self.call({"op": "ocsr", "images": images}, timeout=timeout)["items"]

    def ef(self, model):
        raise RuntimeError("MolNexTR reads images; it has no energies")

    def dp(self, symbols, positions):
        raise RuntimeError("MolNexTR reads images; it has no polarizabilities")


class DecimerBackend(MaceBackend):
    """decimer_worker.py in decimer-env (TensorFlow): the same JSON lines; crops in, one item per crop out, or one page
    in, every structure on it out."""

    SCRIPT, NAME = "decimer_worker.py", "DECIMER"

    def __init__(self, python):
        self.python, self.proc, self.lines = python, None, None
        self.info = self.call({"op": "ping"}, timeout=600)  # TensorFlow and three models take a while to load

    def recognise(self, images, hand_drawn=False, timeout=ocb.MAX_IMAGES * 30):
        return self.call({"op": "ocsr", "images": images, "hand_drawn": bool(hand_drawn)}, timeout=timeout)["items"]

    def segment(self, page, timeout=TIME_LIMITS["docseg"]):
        return self.call({"op": "docseg", "page": page}, timeout=timeout)

    def ef(self, model):
        raise RuntimeError("DECIMER reads images; it has no energies")

    def dp(self, symbols, positions):
        raise RuntimeError("DECIMER reads images; it has no polarizabilities")


class DbcataBackend:
    """dbcata_worker.py in DBCata's own environment (GPL-3.0, a separate process; this file only exchanges JSON lines
    with it). The worker loads DBCata, its classifier and UMA once; a job streams progress lines and then its result.
    A job that fails to answer, hangs or runs out of time kills the process; the next job starts it again."""

    def __init__(self, python, directory="", toy=False):
        self.python, self.directory, self.toy = python, directory, toy
        self.proc, self.lines, self.lock = None, None, threading.Lock()
        try:
            self.info = self.call({"op": "ping"}, timeout=DBCATA_LOAD)["engine"]
        except BaseException:
            self.kill()  # a half-loaded worker must not keep holding GPU memory
            raise

    def start(self):
        env = dict(os.environ, PYTHONUTF8="1")
        if self.directory:
            env["MOLASTRIA_DBCATA_DIR"] = self.directory
        if self.toy:
            env["MOLASTRIA_DBCATA_TOY"] = "1"
        self.proc = subprocess.Popen([self.python, "-X", "utf8", "-u", os.path.join(HERE, "dbcata_worker.py")],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=None, env=env,
                                     text=True, encoding="utf-8", bufsize=1, cwd=self.directory or HERE)
        self.lines = queue_mod.Queue()
        proc, lines = self.proc, self.lines

        def read():
            for line in proc.stdout:
                lines.put(line)
            lines.put(None)  # the process ended

        threading.Thread(target=read, daemon=True).start()

    def kill(self):
        proc, self.proc = self.proc, None
        if proc is not None:
            proc.kill()
            try:
                proc.wait(10)
                proc.stdin.close()
            except (OSError, subprocess.TimeoutExpired):
                pass

    def call(self, req, timeout, progress=None):
        """One request; progress lines go to progress(p) (which may raise JobTimeout), the last line is the reply.
        After a restart the worker first loads its models with a ping bounded by DBCATA_LOAD, so the load is not
        charged to the job's own time limit (req may be a function of nothing that builds the request afterwards)."""
        with self.lock:
            if self.proc is None or self.proc.poll() is not None:
                self.start()
                if not (isinstance(req, dict) and req.get("op") == "ping"):
                    self._exchange({"op": "ping"}, DBCATA_LOAD, None)
            if callable(req):
                req, timeout = req()
            return self._exchange(req, timeout, progress)

    def _exchange(self, req, timeout, progress):
        self.proc.stdin.write(json.dumps(req) + "\n")
        self.proc.stdin.flush()
        end = time.time() + timeout
        while True:
            try:
                line = self.lines.get(timeout=max(1.0, end - time.time()))
            except queue_mod.Empty:
                self.kill()
                raise cj.JobTimeout(f"DBCata took longer than {timeout:g} s; its process was restarted") from None
            if line is None:
                self.proc = None
                raise RuntimeError("the DBCata process stopped; it starts again with the next job")
            try:
                reply = json.loads(line)
            except ValueError:
                continue  # not a protocol line
            if "progress" in reply:
                if progress:
                    try:
                        progress(reply["progress"])
                    except Exception:
                        self.kill()  # out of time: stop the GPU work now, not after the worker's next step
                        raise
                continue
            if not reply.get("ok"):
                raise RuntimeError(reply.get("error") or "DBCata failed")
            return reply

    def run(self, params, budget):
        def build():  # the time left is measured after a possible restart and model load
            left = (budget.limit - (time.time() - budget.start)) if budget.limit else DEFAULT_LIMIT
            return {"op": "run", "params": params, "limit": max(1.0, left - 5)}, left + 30

        reply = self.call(build, timeout=None,
                          progress=lambda p: budget.progress(p.get("done", 0), p.get("total", 0), p.get("note", "")))
        return reply["result"]


class CacheStore:
    """SQLite WAL-backed per-entry cache store with one-time legacy JSON migration."""

    SQLITE_MAGIC = b"SQLite format 3\x00"

    def __init__(self, cache_path, max_entries=MAX_CACHE_ENTRIES):
        self.cache_path = cache_path
        self.db_path = cache_path[:-5] + ".sqlite" if cache_path.endswith(".json") else cache_path
        self.max_entries = max(1, int(max_entries))
        self.conn = None

        legacy_path = None
        legacy_data = None
        if self.db_path != self.cache_path and os.path.exists(self.cache_path):
            legacy_path = self.cache_path
            legacy_data = self._read_legacy_json(legacy_path)
        elif self.db_path == self.cache_path and os.path.exists(self.cache_path) and not self._is_sqlite(self.cache_path):
            legacy_path = self.cache_path
            legacy_data = self._read_legacy_json(legacy_path)
            if legacy_data is not None:
                try:
                    os.replace(legacy_path, legacy_path + ".migrated.bak")
                    legacy_path = None  # already moved before opening SQLite at the same path
                except OSError as e:
                    print(f"Warning: could not archive legacy cache {legacy_path}: {e}", file=sys.stderr, flush=True)
                    return
            else:
                return  # corrupt non-SQLite file at db_path: fall back to empty in-memory cache without crashing

        try:
            parent = os.path.dirname(os.path.abspath(self.db_path))
            if parent:
                os.makedirs(parent, exist_ok=True)
            conn = sqlite3.connect(self.db_path, check_same_thread=False, timeout=30.0)
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA synchronous=NORMAL")
            conn.execute(
                "CREATE TABLE IF NOT EXISTS cache ("
                "  key TEXT PRIMARY KEY,"
                "  payload TEXT NOT NULL,"
                "  accessed_at REAL NOT NULL"
                ")"
            )
            conn.execute("CREATE INDEX IF NOT EXISTS idx_cache_accessed_at ON cache(accessed_at)")
            conn.commit()
            self.conn = conn
        except (OSError, sqlite3.Error) as e:
            print(f"Warning: failed to open SQLite cache {self.db_path}: {e}", file=sys.stderr, flush=True)
            self.conn = None
            return

        if legacy_data is not None:
            self._import_legacy(legacy_data, legacy_path)

    @classmethod
    def _is_sqlite(cls, path):
        try:
            with open(path, "rb") as f:
                return f.read(len(cls.SQLITE_MAGIC)) == cls.SQLITE_MAGIC
        except OSError:
            return False

    @staticmethod
    def _read_legacy_json(path):
        try:
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict):
                raise ValueError("legacy cache root is not a JSON object")
            return data
        except (OSError, ValueError) as e:
            print(f"Warning: ignoring unreadable legacy cache {path}: {e}", file=sys.stderr, flush=True)
            return None

    def _import_legacy(self, data, legacy_path):
        if self.conn is None:
            return
        items = list(data.items())
        if len(items) > self.max_entries:
            items = items[-self.max_entries:]
        base_ts = time.time() - len(items) * 1e-3
        rows = []
        for idx, (k, v) in enumerate(items):
            if not isinstance(k, str):
                continue
            try:
                rows.append((k, json.dumps(v, allow_nan=False), base_ts + idx * 1e-3))
            except (TypeError, ValueError):
                continue
        try:
            with self.conn:
                self.conn.executemany(
                    "INSERT OR IGNORE INTO cache (key, payload, accessed_at) VALUES (?, ?, ?)",
                    rows,
                )
        except sqlite3.Error as e:
            print(f"Warning: failed to import legacy cache into {self.db_path}: {e}", file=sys.stderr, flush=True)
            return
        if legacy_path and os.path.exists(legacy_path):
            try:
                os.replace(legacy_path, legacy_path + ".migrated.bak")
            except OSError as e:
                print(f"Warning: could not archive legacy cache {legacy_path}: {e}", file=sys.stderr, flush=True)

    def load(self):
        """Load up to max_entries most recently accessed entries ordered oldest -> newest."""
        cache = collections.OrderedDict()
        if self.conn is None:
            return cache
        try:
            rows = self.conn.execute(
                "SELECT key, payload FROM cache ORDER BY accessed_at DESC, rowid DESC LIMIT ?",
                (self.max_entries,),
            ).fetchall()
        except sqlite3.Error as e:
            print(f"Warning: failed to load cache from {self.db_path}: {e}", file=sys.stderr, flush=True)
            return cache
        for key, payload in reversed(rows):
            try:
                result = json.loads(payload, parse_constant=reject_json_constant)
                if isinstance(result, dict):
                    cache[key] = result
            except ValueError:
                continue
        try:
            with self.conn:
                self.conn.execute(
                    "DELETE FROM cache WHERE key NOT IN ("
                    "  SELECT key FROM cache ORDER BY accessed_at DESC, rowid DESC LIMIT ?"
                    ")",
                    (self.max_entries,),
                )
        except sqlite3.Error:
            pass
        return cache

    def put(self, key, payload_json, evicted_keys=(), accessed_at=None):
        """Write one serialized entry and delete any evicted keys in a single SQLite transaction."""
        if self.conn is None:
            return
        ts = time.time() if accessed_at is None else accessed_at
        with self.conn:
            self.conn.execute(
                "INSERT INTO cache (key, payload, accessed_at) VALUES (?, ?, ?) "
                "ON CONFLICT(key) DO UPDATE SET payload=excluded.payload, accessed_at=excluded.accessed_at",
                (key, payload_json, ts),
            )
            if evicted_keys:
                self.conn.executemany("DELETE FROM cache WHERE key = ?", [(k,) for k in evicted_keys])

    def close(self):
        if self.conn is None:
            return
        try:
            self.conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        except sqlite3.Error:
            pass
        try:
            self.conn.close()
        except sqlite3.Error:
            pass
        self.conn = None


AUX_LANES = frozenset({"mace", "aimnet", "molnextr", "decimer", "dbcata"})


def release_aux(backend):
    if isinstance(backend, mb.MaterialsBackend):
        backend.release()
        return
    # Only the child we launched. Each JSON-lines worker exits on EOF.
    proc, backend.proc = backend.proc, None
    if proc is None:
        return
    try:
        proc.stdin.close()
    except OSError:
        pass
    try:
        proc.wait(timeout=12)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=10)
    proc.stdout.close()
    backend.lines = None


class Service:
    SUBPROCESS_WORKERS = 2

    def __init__(self, device, cache_path, fake=False, mace_python="", xtb="", openmm_platform="", psi4_python="",
                 aimnet_python="", molnextr_python="", decimer_python="", dbcata_python="", dbcata_dir="",
                 cache_max=MAX_CACHE_ENTRIES, materials_python="", mace_mp_model="", low_memory=False, xtb_python=""):
        self.low_memory = bool(low_memory and not fake)
        self.aux_slot = threading.Lock()
        self.device_wanted, self.cache_path, self.fake, self.mace_python = device, cache_path, fake, mace_python
        self.aimnet_python, self.molnextr_python, self.decimer_python = aimnet_python, molnextr_python, decimer_python
        self.xtb, self.xtb_python, self.openmm_platform, self.psi4_python = xtb, xtb_python, openmm_platform, psi4_python
        self.dbcata_python, self.dbcata_dir = dbcata_python, dbcata_dir
        self.materials_python = sys.executable if fake else materials_python
        self.mace_mp_model = "" if fake else mace_mp_model
        self.device, self.gpu = "", ""
        self.backends, self.errors = {}, {}
        self.sella = ""
        self.phonopy = {}
        self.phonon_prep = None
        self.metadata_ready = False
        self.loading = True
        self.lock = threading.Lock()
        self.save_lock = threading.Lock()
        self.queues = {m["lane"]: collections.deque() for m in MODELS.values()}
        self.wakes = {lane: threading.Event() for lane in self.queues}
        self.running = {lane: None for lane in self.queues}
        self.loading_lanes = set(self.queues)
        self.workers = {}
        self._closed = threading.Event()
        self.jobs = {}
        self.done = 0
        self.cache_max = max(1, int(cache_max))
        self.cache_store = CacheStore(cache_path, max_entries=self.cache_max)
        self.cache = self.cache_store.load()
        threading.Thread(target=self.load, daemon=True).start()

    def close(self):
        closed = getattr(self, "_closed", None)
        if closed is not None:
            closed.set()
            for wake in getattr(self, "wakes", {}).values():
                wake.set()
        lock = getattr(self, "lock", None)
        if lock is not None:
            with lock:
                closables = [self.backends.get(name) for name in ("materials", "xtb", "quacc")]
                phonon_prep = getattr(self, "phonon_prep", None)
                self.phonon_prep = None
        else:
            closables = [self.backends.get(name) for name in ("materials", "xtb", "quacc")]
            phonon_prep = getattr(self, "phonon_prep", None)
            self.phonon_prep = None
        for backend in closables:
            if backend is not None and hasattr(backend, "close"):
                backend.close()
        if phonon_prep is not None and hasattr(phonon_prep, "close"):
            phonon_prep.close()
        with self.save_lock:
            self.cache_store.close()

    def _phonon_prep_worker(self):
        lock = getattr(self, "lock", None)
        if lock is not None:
            with lock:
                worker = getattr(self, "phonon_prep", None)
                if worker is None:
                    worker = pb.PhononPrepareWorker()
                    self.phonon_prep = worker
                return worker
        worker = getattr(self, "phonon_prep", None)
        if worker is None:
            worker = pb.PhononPrepareWorker()
            self.phonon_prep = worker
        return worker

    def _get_backend(self, lane):
        lock = getattr(self, "lock", None)
        if lock is None:
            return self.backends[lane]
        with lock:
            return self.backends[lane]

    def _activate_lane(self, lane, backend):
        """Register a loaded lane backend and immediately start its worker thread under self.lock."""
        with self.lock:
            self.backends[lane] = backend
            self.errors.pop(lane, None)
            if hasattr(self, "loading_lanes"):
                self.loading_lanes.discard(lane)
            workers = getattr(self, "workers", None)
            if workers is None:
                workers = self.workers = {}
            t = workers.get(lane)
            if t is None or not t.is_alive():
                t = threading.Thread(target=self.work, args=(lane,), daemon=True, name=f"worker-{lane}")
                workers[lane] = t
                t.start()

    def _fail_lane(self, lane, error):
        """Record a lane startup error and mark the lane as no longer loading under self.lock."""
        with self.lock:
            self.errors[lane] = error
            if hasattr(self, "loading_lanes"):
                self.loading_lanes.discard(lane)

    def probe_backend(self, lane, make):
        if not getattr(self, "low_memory", False) or (lane not in AUX_LANES and lane != "materials"):
            return make()
        # Test the real checkpoint before advertising readiness, but keep only the adapter when idle.
        with self.aux_slot:
            backend = make()
            release_aux(backend)
            return backend

    @contextmanager
    def task_slot(self, lane):
        if not getattr(self, "low_memory", False) or (lane not in AUX_LANES and lane != "materials"):
            yield
            return
        # This lock never protects queue state. Polling and unrelated lanes stay responsive.
        with self.aux_slot:
            if lane == "materials":
                lock = getattr(self, "lock", None)
                if lock is not None:
                    with lock:
                        backend = self.backends.get("materials")
                else:
                    backend = self.backends.get("materials")
                try:
                    yield
                finally:
                    if backend is not None:
                        release_aux(backend)
                return
            backend = self._get_backend(lane)
            try:
                timeout = DBCATA_LOAD if lane == "dbcata" else 600 if lane == "decimer" else 180
                ping = backend.call({"op": "ping"}, timeout=timeout)
                backend.info = ping["engine"] if lane == "dbcata" else ping
                yield
            finally:
                release_aux(backend)

    # ---- loading --------------------------------------------------------------------------------------------
    def _probe_metadata(self):
        """Probe fast local environment metadata before launching lane loaders."""
        if self.fake:
            device, gpu = "fake", ""
        else:
            device, gpu = "cpu", ""
            try:
                import torch

                if self.device_wanted in ("auto", "cuda") and torch.cuda.is_available():
                    gpu = torch.cuda.get_device_name(0)
                    device = "cuda"
            except Exception as e:  # torch/CUDA is optional for separate worker processes and CPU tools
                print(f"Warning: could not initialize PyTorch device: {e}", file=sys.stderr, flush=True)
        sella = tj.sella_version()  # transition states (ts, neb) need Sella; without it those two jobs are off
        phonopy = pb.versions()  # phonons need phonopy, spglib and seekpath; EMT itself is part of ASE
        with self.lock:
            self.device, self.gpu = device, gpu
            self.sella = sella
            if not sella:
                self.errors["sella"] = "no sella package (pip install sella): no transition-state jobs"
            self.phonopy = phonopy
            if not phonopy:
                self.backends.pop("phonon", None)
                if hasattr(self, "loading_lanes"):
                    self.loading_lanes.discard("phonon")
                self.errors["phonopy"] = "no phonopy / spglib / seekpath (pip install phonopy spglib seekpath): no phonon jobs"
            self.metadata_ready = True
        if phonopy:
            self._activate_lane("phonon", None)
            print("phonopy " + ", ".join(f"{k} {v}" for k, v in phonopy.items()), flush=True)

    def _load_gpu_group(self):
        """In-process GPU/CUDA lanes run sequentially in one thread to avoid 8 GB GPU context contention."""
        for lane, make in (("fair", lambda: FairchemBackend(self.device)), ("ani", lambda: AniBackend(self.device))):
            print(f"Loading the {lane} models on {self.device} {self.gpu}".rstrip(), flush=True)
            try:
                backend = self.probe_backend(lane, make)
                if self.low_memory and lane == "fair":
                    backend.KEEP = 1
                self._activate_lane(lane, backend)
            except Exception as e:  # noqa: BLE001 - that lane is reported as not ready, the others still work
                err = f"{type(e).__name__}: {e}"[:400]
                self._fail_lane(lane, err)
                print(f"  not available: {err}", flush=True)
        try:
            backend = ob.OpenMMBackend(self.openmm_platform)
            print(f"OpenMM {backend.version} on {backend.platform}", flush=True)
            self._activate_lane("openmm", backend)
        except Exception as e:  # noqa: BLE001 - no openmm / pdbfixer in this environment: protein MD is off
            self._fail_lane("openmm", f"{type(e).__name__}: {e}"[:400])

    def _load_cpu_group(self):
        """CPU tools: initialize and activate xTB first, then initialize quacc with the loaded xTB backend."""
        xtb_backend = None
        xtb_python = getattr(self, "xtb_python", "")
        exe = xb.find_xtb(self.xtb, xtb_python) if xtb_python else xb.find_xtb(self.xtb)
        if not exe and not xtb_python:
            self._fail_lane("xtb", "no xtb program (install xtb, or start with --xtb PATH or --xtb-python PATH)")
        else:
            try:
                xtb_backend = xb.XtbBackend(exe, xtb_python=xtb_python) if xtb_python else xb.XtbBackend(exe)
                mode = "libxtb worker" if getattr(xtb_backend, "has_worker", False) else (exe or "CLI")
                print(f"xTB {xtb_backend.version}: {mode}", flush=True)
                self._activate_lane("xtb", xtb_backend)
            except Exception as e:  # noqa: BLE001
                self._fail_lane("xtb", f"{type(e).__name__}: {e}"[:400])
        try:
            q = qb.QuaccBackend(xtb=xtb_backend, psi4_python=self.psi4_python)
            print(f"quacc {q.version}: " + ", ".join(m for m in ("quacc-gfn2", "quacc-psi4", "quacc-emt") if q.ready(m)), flush=True)
            if q.psi4_error:
                with self.lock:
                    self.errors["psi4"] = q.psi4_error
            self._activate_lane("quacc", q)
        except Exception as e:  # noqa: BLE001 - no quacc in this environment: its recipes are off
            self._fail_lane("quacc", f"{type(e).__name__}: {e}"[:400])

    def _load_subprocess_lane(self, lane, make):
        print(f"Loading the {lane} models on {self.device} {self.gpu}".rstrip(), flush=True)
        try:
            backend = self.probe_backend(lane, make)
            self._activate_lane(lane, backend)
        except Exception as e:  # noqa: BLE001 - that lane is reported as not ready, the others still work
            err = f"{type(e).__name__}: {e}"[:400]
            self._fail_lane(lane, err)
            print(f"  not available: {err}", flush=True)

    def _load_subprocess_group(self, configured):
        if not configured:
            return
        max_workers = 1 if self.low_memory else max(1, int(self.SUBPROCESS_WORKERS))
        with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers, thread_name_prefix="load-subproc") as pool:
            futures = [pool.submit(self._load_subprocess_lane, lane, make) for lane, make in configured]
            for fut in concurrent.futures.as_completed(futures):
                fut.result()

    def load(self):
        dbcata_later = False
        try:
            self._probe_metadata()
            if self.fake:  # for tests: no models; a toy calculator, numbers marked as made up
                for lane in self.queues:
                    if lane not in ("quacc", "dbcata", "materials", "phonon"):
                        self._activate_lane(lane, None)
                try:  # quacc's own Runner and schemas around the toy calculator; EMT is real (it is part of ASE)
                    self._activate_lane("quacc", qb.QuaccBackend(toy_ef=cj.toy_ef))
                except Exception as e:  # noqa: BLE001 - quacc not installed here: that lane is not ready
                    self._fail_lane("quacc", f"{type(e).__name__}: {e}"[:400])
                try:  # the real worker process and protocol, with dbcata_core's toy engine instead of DBCata and UMA
                    self._activate_lane("dbcata", DbcataBackend(sys.executable, toy=True))
                except Exception as e:  # noqa: BLE001
                    self._fail_lane("dbcata", f"{type(e).__name__}: {e}"[:400])
                self.load_materials(activate=True)
            else:
                subproc_specs = (
                    ("mace", self.mace_python, "no MACE environment (start with --mace-python)",
                     lambda: MaceBackend(self.mace_python)),
                    ("aimnet", self.aimnet_python, "no AIMNet2 environment (start with --aimnet-python)",
                     lambda: AimnetBackend(self.aimnet_python)),
                    ("molnextr", self.molnextr_python, "no MolNexTR environment (start with --molnextr-python)",
                     lambda: MolnextrBackend(self.molnextr_python)),
                    ("decimer", self.decimer_python, "no DECIMER environment (start with --decimer-python)",
                     lambda: DecimerBackend(self.decimer_python)),
                )
                configured_subprocs = []
                for lane, python_path, missing_msg, make in subproc_specs:
                    if not python_path:
                        self._fail_lane(lane, missing_msg)
                    else:
                        configured_subprocs.append((lane, make))
                if not (self.dbcata_python and self.dbcata_dir):
                    self._fail_lane("dbcata", "DBCata is not set up (start with --dbcata-python and --dbcata-dir)")
                else:
                    with self.lock:
                        self.errors["dbcata"] = "DBCata is still loading"
                    dbcata_later = True
                groups = [
                    threading.Thread(target=self._load_gpu_group, daemon=True, name="load-gpu"),
                    threading.Thread(target=self._load_cpu_group, daemon=True, name="load-cpu"),
                    threading.Thread(target=self.load_materials, kwargs={"activate": True}, daemon=True, name="load-materials"),
                ]
                if configured_subprocs:
                    groups.append(threading.Thread(target=self._load_subprocess_group, args=(configured_subprocs,),
                                                   daemon=True, name="load-subproc-group"))
                for t in groups:
                    t.start()
                for t in groups:
                    t.join()
        finally:
            with self.lock:
                self.loading = False
                if hasattr(self, "loading_lanes"):
                    if dbcata_later:
                        self.loading_lanes.intersection_update({"dbcata"})
                    else:
                        self.loading_lanes.clear()
        if not self.fake and dbcata_later:
            # DBCata, its classifier and a second UMA take a while (up to DBCATA_LOAD): load them in the background so
            # the other lanes are served meanwhile; "dbcata" is not ready until it is in self.backends
            threading.Thread(target=self.load_dbcata, daemon=True, name="load-dbcata").start()
        print("Ready: " + ", ".join(m for m in MODELS if self.ready(m)), flush=True)

    def jobs_of(self, model):
        """The model's jobs this computer can run now: without Sella, no ts and neb; without phonopy, no phon."""
        return [j for j in MODELS[model]["jobs"] if (j not in TS_JOBS or self.sella) and (j not in PH_JOBS or self.phonopy)]

    def load_materials(self, activate=False):
        # No imports from the materials environment here. Each fingerprint covers package versions and local
        # weights. Restart after replacing them so the cache and all subsequent runs use the new identity.
        if not self.materials_python:
            self._fail_lane("materials", "no materials environment (start with --materials-python)")
            return
        with self.lock:
            old = self.backends.get("materials")
        try:
            def make():
                backend = mb.MaterialsBackend(self.materials_python, self.mace_mp_model)
                ids = backend.probe()
                if self.fake:  # exercise ASE in its own subprocess, never pretend EMT came from a learned potential
                    ids = {k: v for k, v in ids.items() if k == "crystal-emt"}
                    backend.fingerprints = ids
                return backend

            backend = self.probe_backend("materials", make)
            ids = backend.fingerprints
            if ids:
                if activate:
                    self._activate_lane("materials", backend)
                else:
                    with self.lock:
                        self.backends["materials"] = backend
                        self.errors.pop("materials", None)
                        if hasattr(self, "loading_lanes"):
                            self.loading_lanes.discard("materials")
                if old is not None and old is not backend and hasattr(old, "close"):
                    old.close()
            else:
                backend.close()
                with self.lock:
                    if hasattr(self, "loading_lanes"):
                        self.loading_lanes.discard("materials")
            missing = {mid: f"{m['name']} is missing its dependencies or local checkpoint"
                       for mid, m in MODELS.items() if m["lane"] == "materials" and mid not in ids}
            if missing:
                with self.lock:
                    self.errors.update(missing)
        except Exception as e:  # noqa: BLE001 - a broken optional environment must leave other lanes available
            self._fail_lane("materials", f"{type(e).__name__}: {e}"[:400])

    def load_dbcata(self):
        print("Loading DBCata and UMA-S 1.1 (oc20) in DBCata's environment", flush=True)
        try:
            b = self.probe_backend("dbcata", lambda: DbcataBackend(self.dbcata_python, self.dbcata_dir))
            info = b.info
            print(f"DBCata {info.get('dbcata')}: {info.get('checkpoint')}, classifier {info.get('classifier') or 'none'}, "
                  f"{info.get('uma')} on {info.get('device')}", flush=True)
            self._activate_lane("dbcata", b)
        except Exception as e:  # noqa: BLE001 - DBCata missing or broken: only that model is off
            err = f"{type(e).__name__}: {e}"[:400]
            self._fail_lane("dbcata", err)
            print(f"  DBCata not available: {err}", flush=True)

    def _ready_unlocked(self, model):
        lane = MODELS[model]["lane"]
        if model == "gfn2-xtb-alpb-water" and not self.fake:
            backend = self.backends.get(lane)
            return bool(backend and (backend.exe or backend.use_worker(model)))
        if lane == "quacc":  # one lane, three engines: Psi4 or GFN2 may be missing while EMT works
            return lane in self.backends and self.backends[lane].ready(model)
        if lane == "materials":
            backend = self.backends.get(lane)
            return backend is not None and backend.ready(model)
        return lane in self.backends

    def ready(self, model):
        with self.lock:
            return self._ready_unlocked(model)

    def calculator(self, model, capture_properties=False):
        """The model as one ASE calculator."""
        if self.fake:
            return cj.EFCalculator(cj.toy_ef)
        lane = MODELS[model]["lane"]
        backend = self._get_backend(lane)
        if lane == "xtb":
            return cj.EFCalculator(backend.ef(model, capture_properties=capture_properties))
        return cj.EFCalculator(backend.ef(model))

    def periodic_calculator(self, model):
        """For phon: symbols -> an ASE calculator for a periodic cell."""
        if self.fake:
            return pb.toy_calculator
        if model == "phonopy-emt":
            from ase.calculators.emt import EMT

            return lambda symbols: EMT()
        return lambda symbols: self._get_backend("fair").periodic(model)

    def dp(self):
        return cj.toy_dp if self.fake else self._get_backend("mace").dp

    # ---- the workers, one per lane ----------------------------------------------------------------------------
    def work(self, lane):
        closed = getattr(self, "_closed", None)
        while not (closed and closed.is_set()):
            self.wakes[lane].wait(5)
            self.wakes[lane].clear()
            if closed and closed.is_set():
                break
            while True:
                with self.lock:
                    q = self.queues[lane]
                    if not q:
                        break
                    jid = q.popleft()
                    job = self.jobs.get(jid)
                    if not job:
                        continue
                    job["status"], job["started"] = "running", time.time()
                    self.running[lane] = jid
                spec = job["spec"]

                def report(progress, job=job):
                    with self.lock:
                        job["progress"] = progress

                try:
                    with self.task_slot(lane):
                        result = self.compute(spec, cj.Budget(TIME_LIMITS.get(spec["job"], DEFAULT_LIMIT), report))
                    self.save_cache(job["key"], result)
                    with self.lock:
                        job.update(status="done", result=result)
                        self.done += 1
                except Exception as e:  # noqa: BLE001 - one bad molecule must not stop the service
                    with self.lock:
                        job.update(status="error", error=f"{type(e).__name__}: {e}"[:300])
                finally:
                    with self.lock:
                        self.running[lane] = None
                        job["finished"] = time.time()
                print(f"{job['status']}: {spec['model']} {spec['job']} {spec['smiles'] or ('xyz' if spec['xyz'] else '')} "
                      f"({job['finished'] - job['started']:.1f} s)", flush=True)
            self.prune()

    def compute(self, spec, budget):
        model, job, q, s, prm = spec["model"], spec["job"], spec["charge"], spec["spin"], spec["params"]
        if job not in ("crystal", "phon"):
            Chem = cj._rdkit()
        t = time.time()
        out = {"model": model, "job": job, "smiles": spec["smiles"], "charge": q, "spin": s, "params": prm}
        st = None
        if spec["xyz"]:
            symbols, positions = cj.parse_xyz(spec["xyz"])
            st = cj.Structure(symbols, positions, q, s, "XYZ input")
        elif spec["source"]:
            mol_h = Chem.AddHs(Chem.MolFromSmiles(spec["source"]))
            symbols, positions = cj.embed(Chem.Mol(mol_h))
            st = cj.Structure(symbols, positions, q, s, spec["smiles"], mol_h)
        label = f"{st.title} {MODELS[model]['name']}" if st else ""
        calc = None
        if job == "pmd":
            run = (lambda *a: ob.toy_run(*a)) if self.fake else self._get_backend("openmm").run
            r = run(prm["pdb_id"], prm["chains"], prm["ps"], prm["temperature"], budget)
        elif job == "qflow":
            items = []
            for smi in prm["items"]:  # each molecule built the same way as every other SMILES input
                mol_h = Chem.AddHs(Chem.MolFromSmiles(smi))
                symbols, positions = cj.embed(mol_h)
                q_i, s_i = cj.species_of(mol_h)
                items.append({"smiles": smi, "symbols": symbols, "positions": positions, "charge": q_i, "spin": s_i,
                              "formula": cj.Atoms(symbols).get_chemical_formula("hill")})
            r = self._get_backend("quacc").flow(model, items, prm["recipe"], prm, budget)
        elif job == "qslab":
            r = self._get_backend("quacc").slabs(prm["element"], prm["max_index"], budget)
        elif job == "ocsr" and model == "decimer":
            decoded = ocb.check_images(spec["images"])
            hand = bool(prm.get("hand_drawn"))
            if self.fake:
                items, info = decb.toy_ocsr(decoded), {"version": "fake", "device": "fake"}
            else:
                backend = self._get_backend("decimer")
                items, info = backend.recognise(spec["images"], hand), backend.info
            r = decb.result([decb.finish(it, Chem) for it in items], decoded, info, hand)
        elif job == "ocsr":
            decoded = ocb.check_images(spec["images"])
            if self.fake:
                items, info = ocb.toy_predict(decoded, Chem), {"version": "fake", "weights": "", "device": "fake"}
            else:
                backend = self._get_backend("molnextr")
                items, info = backend.recognise(spec["images"]), backend.info
            r = ocb.result([ocb.finish(it, Chem) for it in items], decoded, info)
        elif job == "docseg":
            _, fmt, w, h = decb.check_page(spec["page"])
            if self.fake:
                seg, info = {"found": len(decb.TOY_PAGE), "dropped": 0, "items": decb.toy_page()}, {"version": "fake", "segmentation": "fake", "device": "fake"}
            else:
                backend = self._get_backend("decimer")
                seg, info = backend.segment(spec["page"]), backend.info
            read = [{**decb.finish({k: v for k, v in it.items() if k != "box"}, Chem), "box": it.get("box")} for it in seg["items"]]
            r = decb.page_result(int(seg.get("found", len(read))), read, (fmt, w, h), info, int(seg.get("dropped", 0)))
        elif job == "phon":
            r = pb.run_phonon(prm, self.periodic_calculator(model), budget, MODELS[model]["name"],
                              MODELS[model]["elements"], prep=spec.get("prep"))
        elif job == "crystal":
            budget.progress(0, 1, MODELS[model]["name"])
            backend = self._get_backend("materials")
            r = backend.run(model, prm, budget.limit)
            if r["model"] != model or r["provenance"]["fingerprint"] != backend.fingerprints[model]:
                raise RuntimeError("materials model changed, restart the service before running again")
            budget.progress(1, 1, MODELS[model]["name"])
        elif job == "adsgen":
            r = self._get_backend("dbcata").run(prm, budget)
        elif job in D_JOBS:
            geo = self.calculator("mace-off23-medium")
            if job == "polar":
                r = cj.run_polar(st, geo, self.dp(), budget, prm["average"], prm["n"])
            else:
                r = cj.run_ir(st, geo, self.dp(), budget)
        else:
            calc = self.calculator(model, capture_properties=(MODELS[model]["lane"] == "xtb" and job in ("sp", "opt")))
            if job == "sp":
                r = cj.run_sp(st, calc, budget, label)
            elif job == "opt":
                r = cj.run_opt(st, calc, budget, label, prm["fmax"])
            elif job == "freq":
                r = cj.run_freq(st, calc, budget, label, prm["temperature"], prm["symmetry"])
            elif job == "conf":
                r = cj.run_conf(st, calc, budget, label, prm["n"], prm["temperature"], prm["window_kcal"])
            elif job == "scan":
                r = cj.run_scan(st, calc, budget, label, prm["atoms"], prm["start"], prm["end"], prm["points"])
            elif job == "md":
                r = cj.run_md(st, calc, budget, label, prm["temperature"], prm["timestep_fs"], prm["steps"], prm["friction"])
            elif job == "ts":
                r = tj.run_ts(st, calc, budget, label, prm["fmax"], prm["irc"], prm["irc_steps"])
            elif job == "neb":
                _, product = cj.parse_xyz(prm["product_xyz"])
                r = tj.run_neb(st, product, lambda: self.calculator(model), budget, label, prm["images"], prm["fmax"],
                               prm["irc"], prm["irc_steps"])
            elif job == "rxn":
                species, _ = cj.parse_reaction(prm["reaction"])
                r = cj.run_rxn(species, calc, budget, prm["thermo"], prm["temperature"])
                r["reaction"] = prm["reaction"]
            elif job == "ipea":
                r = cj.run_ipea(st, calc, budget, label, prm["mode"])
            elif job == "spin":
                r = cj.run_spin(st, calc, budget, label, prm["spins"])
            elif job == "bde":
                frags = cj.bde_fragments(st.mol, *prm["bond"])
                r = cj.run_bde(st, frags, calc, budget, label, prm["bond"], prm["thermo"], prm["temperature"])
            elif job == "pa":
                partner = cj.pa_partner(st.mol, prm["site"], prm["mode"])
                r = cj.run_pa(st, partner, calc, budget, label, prm["site"], prm["mode"], prm["thermo"], prm["temperature"])
            else:
                raise ValueError(f"unknown job {job}")
        out.update(r)
        if MODELS[model]["lane"] == "xtb" and job in ("sp", "opt") and not self.fake:
            # what the xtb run prints besides the energy, on the final structure: gap, frontier orbitals, dipole, charges
            symbols, positions = cj.parse_xyz(out["xyz"])
            props_for = getattr(getattr(calc, "ef", None), "properties_for", None)
            props = props_for(symbols, positions, q, s) if props_for else None
            out["xtb"] = props if props is not None else self._get_backend("xtb").properties(model, symbols, positions, q, s)
        if job == "ipea" and model == UMA and "ip_ev" in out:  # the AI Lab's column names
            out.update(ip_uma_s=out["ip_ev"], ea_uma_s=out["ea_ev"])
        if MODELS[model]["direct"]:
            out["direct_forces"] = True
        if self.fake:
            out["fake"] = True
        out["seconds"] = round(time.time() - t, 1)
        return out

    def save_cache(self, key, result):
        # Validate before publishing a result. JSON clients cannot consume NaN or Infinity.
        payload = json.dumps(result, allow_nan=False)
        with self.save_lock:
            # Keep disk writes in the same order as in-memory evictions across lanes.
            # Reads can continue while SQLite writes the single new result.
            evicted = []
            with self.lock:
                self.cache[key] = result
                self.cache.move_to_end(key)
                while len(self.cache) > self.cache_max:
                    evicted_key, _ = self.cache.popitem(last=False)
                    evicted.append(evicted_key)
            try:
                self.cache_store.put(key, payload, evicted)
            except (OSError, sqlite3.Error) as e:
                print(f"Warning: failed to write cache entry {key}: {e}", file=sys.stderr, flush=True)

    def prune(self):
        cutoff = time.time() - 3600
        with self.lock:
            for jid in [j for j, v in self.jobs.items() if v.get("finished", time.time()) < cutoff]:
                del self.jobs[jid]

    # ---- requests -------------------------------------------------------------------------------------------
    def parse(self, body):
        """A request -> the job's spec {model, job, smiles, xyz, charge, spin, params, input}. Raises BadRequest."""
        model, job = str(body.get("model") or UMA), str(body.get("job", "ipea"))
        if job not in ("crystal", "phon"):
            from rdkit.Chem import Descriptors

            Chem = cj._rdkit()  # visitors send broken SMILES; the reply says so, the console stays readable
        m = MODELS[model]
        smiles, xyz = body.get("smiles"), body.get("xyz")
        has_smiles, has_xyz = smiles not in (None, ""), xyz not in (None, "")
        params = job_params(job, body.get("params") if body.get("params") is not None else {})
        if job in NO_STRUCTURE_JOBS:
            if has_smiles or has_xyz:
                raise BadRequest({"ocsr": "ocsr takes its images in params.images, not smiles or xyz",
                                  "docseg": "docseg takes the page in params.page, not smiles or xyz",
                                  "phon": "phon takes the crystal in params.preset or params.structure, not smiles or xyz",
                                  "crystal": "crystal takes the cell in params.structure, not smiles or xyz",
                                  "rxn": "rxn takes the reaction in params.reaction, not smiles or xyz",
                                  "pmd": "pmd takes the PDB ID in params, not smiles or xyz",
                                  "qflow": "qflow takes its molecules in params.items, not smiles or xyz",
                                  "qslab": "qslab takes the metal in params.element, not smiles or xyz",
                                  "adsgen": "adsgen builds the surface itself from params (metal_a, metal_b, ratio, "
                                            "facet, adsorbate); it takes no smiles or xyz"}[job])
        elif has_smiles == has_xyz:
            raise BadRequest("give exactly one of smiles and xyz")
        if has_smiles and job in TS_JOBS:
            raise BadRequest(f"{job} needs coordinates (xyz): a structure built from SMILES is a minimum, not a transition state")
        if has_xyz and (job in SMILES_JOBS or (job == "polar" and params["average"])):
            raise BadRequest(f"{job}{' with average' if job == 'polar' else ''} needs a SMILES, not xyz")

        def charge_spin(default_charge, default_spin):
            try:
                raw_charge = body.get("charge", default_charge)
                charge = int(raw_charge)
                raw_spin = body.get("spin", default_spin(charge))
                spin = int(raw_spin)
                for raw, number in ((raw_charge, charge), (raw_spin, spin)):
                    if isinstance(raw, bool) or (isinstance(raw, float) and raw != number):
                        raise ValueError
            except (OverflowError, TypeError, ValueError):
                raise BadRequest("charge and spin must be integers") from None
            if not (-2 <= charge <= 2 and 1 <= spin <= 4):
                raise BadRequest("charge must be -2..2 and spin multiplicity 1..4")
            return charge, spin

        def check_elements(found):
            outside = sorted(set(found) - set(m["elements"]))
            if outside:
                raise BadRequest(f"{m['name']} does not know {', '.join(outside)}")

        spec = {"model": model, "job": job, "smiles": None, "source": None, "xyz": None}
        mol_h, symbols = None, None
        if job == "pmd":
            spec.update(charge=0, spin=None, input="pdb:" + params["pdb_id"])
        elif job == "ocsr":
            if body.get("charge") not in (None, "", 0) or body.get("spin") not in (None, "", 1):
                raise BadRequest("ocsr reads pictures: no charge or spin")
            images = params.pop("images")
            try:
                decoded = ocb.check_images(images)
            except ocb.OcsrError as e:
                raise BadRequest(str(e)) from None
            if params.get("hand_drawn") and model != "decimer":
                raise BadRequest("params.hand_drawn is for DECIMER only")
            params["n_images"] = len(images)  # the result says how many; the pictures themselves stay out of it
            spec.update(charge=0, spin=None, images=images, input="img:" + ocb.digest(decoded))
        elif job == "docseg":
            if body.get("charge") not in (None, "", 0) or body.get("spin") not in (None, "", 1):
                raise BadRequest("docseg reads a page: no charge or spin")
            page = params.pop("page")
            try:
                decoded = decb.check_page(page)
            except ocb.OcsrError as e:
                raise BadRequest(str(e)) from None
            params["page"] = {"format": decoded[1], "width": decoded[2], "height": decoded[3]}  # not the picture itself
            spec.update(charge=0, spin=None, page=page, input="page:" + ocb.digest([decoded]))
        elif job == "qslab":
            spec.update(charge=0, spin=None, input="slab:" + params["element"])
        elif job == "phon":
            if body.get("charge") not in (None, "", 0) or body.get("spin") not in (None, "", 1):
                raise BadRequest("phon takes a neutral crystal: no charge or spin")
            crystal = params.get("preset") or hashlib.sha256((params["format"] + "\n" + params["structure"]).encode()).hexdigest()
            spec.update(charge=0, spin=None, input=f"crystal:{crystal}")
        elif job == "adsgen":
            spec.update(charge=0, spin=None, input=dc.key(params))
        elif job == "crystal":
            if charge_spin(0, lambda q: 1) != (0, 1):
                raise BadRequest("crystal takes neutral structures only (charge 0, spin 1)")
            spec.update(charge=0, spin=1, input=self._get_backend("materials").fingerprints[model])
        elif job == "qflow":
            psi4 = model == "quacc-psi4"
            if psi4:
                params["recipe"] = "static"  # Psi4 through quacc: single points only
                params.setdefault("method", "b3lyp-d3bj")
                params.setdefault("basis", "def2-svp")
            else:
                params.pop("method", None)
                params.pop("basis", None)
            limit = qb.PSI4_MAX_HEAVY if psi4 else MAX_HEAVY
            canon = []
            for smi in params["items"]:
                if not SMILES_OK.match(smi):
                    raise BadRequest(f"SMILES has unsupported characters or is too long: {smi[:40]}")
                mol = Chem.MolFromSmiles(smi)
                if mol is None:
                    raise BadRequest(f"RDKit cannot parse this SMILES: {smi[:40]}")
                if mol.GetNumHeavyAtoms() > limit or Chem.AddHs(mol).GetNumAtoms() > MAX_ATOMS:
                    raise BadRequest(f"each molecule may have at most {limit} heavy atoms and {MAX_ATOMS} atoms in all ({smi[:40]})")
                check_elements(a.GetSymbol() for a in mol.GetAtoms())
                q_i, s_i = cj.species_of(Chem.AddHs(mol))
                if not (-2 <= q_i <= 2 and 1 <= s_i <= 4):
                    raise BadRequest(f"each molecule needs charge -2..2 and spin multiplicity 1..4 ({smi[:40]})")
                canon.append(Chem.MolToSmiles(mol))
            params["items"] = canon
            spec.update(charge=0, spin=None, input="batch:" + "|".join(canon))
        elif job == "rxn":
            species, canonical = self.reaction(params["reaction"], m)
            params["reaction"] = canonical
            charge = sum(sp["charge"] * sp["count"] for sp in species if sp["side"] == "reactant")
            spec.update(charge=charge, spin=None, input="rxn")
        elif has_smiles:
            smiles = str(smiles).strip()
            if not SMILES_OK.match(smiles):
                raise BadRequest("SMILES has unsupported characters or is too long")
            mol = Chem.MolFromSmiles(smiles)
            if mol is None:
                raise BadRequest("RDKit cannot parse this SMILES")
            mol_h = Chem.AddHs(mol)
            if mol.GetNumHeavyAtoms() > MAX_HEAVY or mol_h.GetNumAtoms() > MAX_ATOMS:
                raise BadRequest(f"at most {MAX_HEAVY} heavy atoms and {MAX_ATOMS} atoms in all")
            check_elements(a.GetSymbol() for a in mol.GetAtoms())
            radicals = Descriptors.NumRadicalElectrons(mol)
            symbols = [a.GetSymbol() for a in mol_h.GetAtoms()]
            formal_charge = Chem.GetFormalCharge(mol)
            charge, spin = charge_spin(
                formal_charge, lambda q: radicals + 1 if q == formal_charge else 1 + cj.electrons(symbols, q) % 2,
            )
            if not m["charged"] and (charge != 0 or spin != 1 or radicals):
                raise BadRequest(f"{m['name']} handles neutral closed-shell molecules only")
            if m.get("closed") and (spin != 1 or radicals):
                raise BadRequest(f"{m['name']} handles closed-shell molecules only (ions are fine, radicals are not)")
            if not cj.spin_fits(symbols, charge, spin):
                raise BadRequest("this charge and spin multiplicity do not fit the number of electrons")
            canonical = Chem.MolToSmiles(mol)
            # Atom indices in params follow the SMILES as sent, so those jobs build the molecule from it (and cache
            # by it); the others from the canonical SMILES, as before.
            source = smiles if job in INDEX_JOBS else canonical
            spec.update(smiles=canonical, source=source, charge=charge, spin=spin,
                        input=canonical if source == canonical else f"{canonical}@{source}")
        else:
            try:
                symbols, positions = cj.parse_xyz(xyz)
            except ValueError as e:
                raise BadRequest(str(e)) from None
            check_elements(symbols)
            charge, spin = charge_spin(0, lambda q: 1 if cj.electrons(symbols, q) % 2 == 0 else 2)
            if not cj.spin_fits(symbols, charge, spin):
                raise BadRequest("this charge and spin multiplicity do not fit the number of electrons")
            if not m["charged"] and (charge != 0 or spin != 1):
                raise BadRequest(f"{m['name']} handles neutral closed-shell molecules only")
            if m.get("closed") and spin != 1:
                raise BadRequest(f"{m['name']} handles closed-shell molecules only (ions are fine, radicals are not)")
            text = "".join(f"{s} {x:.8f} {y:.8f} {z:.8f}\n" for s, (x, y, z) in zip(symbols, positions))
            spec.update(xyz=f"{len(symbols)}\n\n{text}", charge=charge, spin=spin,
                        input="xyz:" + hashlib.sha256(text.encode()).hexdigest())
        n_atoms = len(symbols) if symbols else 0
        if job in TS_JOBS:
            if n_atoms > tj.MAX_ATOMS:
                raise BadRequest(f"{job} takes at most {tj.MAX_ATOMS} atoms")
            if n_atoms < 2:
                raise BadRequest(f"{job} needs at least 2 atoms")
        if job == "neb":
            try:
                p_symbols, p_positions = cj.parse_xyz(params["product_xyz"])
            except ValueError as e:
                raise BadRequest(f"product_xyz: {e}") from None
            if not tj.same_atoms(symbols, p_symbols):
                raise BadRequest("the product must have the same atoms as the reactant, in the same order")
            params["product_xyz"] = f"{len(p_symbols)}\n\n" + "".join(
                f"{s} {x:.8f} {y:.8f} {z:.8f}\n" for s, (x, y, z) in zip(p_symbols, p_positions))
        if job == "scan" and max(params["atoms"]) >= n_atoms:
            raise BadRequest(f"params.atoms must be atom indices below {n_atoms}")
        if job == "spin":
            if params["spins"] is None:
                params["spins"] = [1, 3] if cj.electrons(symbols, spec["charge"]) % 2 == 0 else [2, 4]
            if not all(cj.spin_fits(symbols, spec["charge"], x) for x in params["spins"]):
                raise BadRequest("params.spins must fit the number of electrons (odd multiplicities for an even count)")
        if job == "bde":
            if (spec["charge"], spec["spin"]) != cj.species_of(mol_h):
                raise BadRequest("bde takes the charge and spin the SMILES implies")
            try:
                cj.bde_fragments(mol_h, *params["bond"])
            except ValueError as e:
                raise BadRequest(str(e)) from None
        if job == "pa":
            try:
                partner = cj.pa_partner(mol_h, params["site"], params["mode"])
            except ValueError as e:
                raise BadRequest(str(e)) from None
            if not -2 <= spec["charge"] + partner["delta"] <= 2:
                raise BadRequest("the charge after the proton moves must stay within -2..2")
        spec["params"] = params
        return spec

    def reaction(self, text, m):
        Chem = cj._rdkit()
        try:
            species, canonical = cj.parse_reaction(text, lambda s: bool(SMILES_OK.match(s)))
        except ValueError as e:
            raise BadRequest(str(e)) from None
        for sp in species:
            mol = Chem.MolFromSmiles(sp["smiles"])
            if mol.GetNumHeavyAtoms() > MAX_HEAVY or Chem.AddHs(mol).GetNumAtoms() > MAX_ATOMS:
                raise BadRequest(f"each species may have at most {MAX_HEAVY} heavy atoms and {MAX_ATOMS} atoms in all")
            outside = sorted({a.GetSymbol() for a in mol.GetAtoms()} - set(m["elements"]))
            if outside:
                raise BadRequest(f"{m['name']} does not know {', '.join(outside)}")
            if not m["charged"] and (sp["charge"] != 0 or sp["spin"] != 1):
                raise BadRequest(f"{m['name']} handles neutral closed-shell species only ({sp['smiles']})")
            if m.get("closed") and sp["spin"] != 1:
                raise BadRequest(f"{m['name']} handles closed-shell species only ({sp['smiles']})")
            if not (-2 <= sp["charge"] <= 2 and 1 <= sp["spin"] <= 4):
                raise BadRequest(f"each species needs charge -2..2 and spin multiplicity 1..4 ({sp['smiles']})")
        return species, canonical

    def submit(self, body):
        model, job = str(body.get("model") or UMA), str(body.get("job", "ipea"))
        who = str(body.get("who") or "")
        if model not in MODELS:
            return 400, {"error": "unknown model"}
        m = MODELS[model]
        if job not in m["jobs"]:
            return 400, {"error": f"{m['name']} supports only: {', '.join(m['jobs'])}"}
        lane = m["lane"]
        with self.lock:
            metadata_ready = getattr(self, "metadata_ready", not self.loading)
            if job in TS_JOBS and metadata_ready and not self.sella:
                return 503, {"error": "transition-state jobs need the sella package, which is not installed on this computer"}
            if job in PH_JOBS and metadata_ready and not self.phonopy:
                return 503, {"error": "phonon jobs need phonopy, spglib and seekpath, which are not installed on this computer"}
            if not self._ready_unlocked(model):
                still_loading = (lane in self.loading_lanes) if hasattr(self, "loading_lanes") else self.loading
                return 503, {"error": "the model is still loading" if still_loading else f"{m['name']} is not available on this computer"}
        if who and not WHO_OK.match(who):
            return 400, {"error": "bad visitor id"}
        try:
            spec = self.parse(body)
        except BadRequest as e:
            return 400, {"error": str(e)}
        # v3: input, charge, spin and params all decide the answer; results cached before v3 lack the new fields.
        # v4: adsgen landing/same_as/distinct and the scan-specific LBFGS step size.
        key = "|".join(["v4" if job in ("adsgen", "scan") else "v3", model, job, spec.pop("input"), str(spec["charge"]), str(spec["spin"]),
                        json.dumps(spec["params"], sort_keys=True)])
        if job == "crystal":  # avoid storing large structure strings again in the SQLite index
            key = "crystal:v1:" + hashlib.sha256(key.encode()).hexdigest()
        lane = m["lane"]
        if job == "phon":
            with self.lock:
                cached = self.cache.get(key)
                if cached is not None and self.fake == (cached.get("fake") is True):
                    self.cache.move_to_end(key)
                    return 200, {"status": "done", "cached": True, "result": cached}
                for jid, v in self.jobs.items():  # the same job already waiting or running
                    if v["key"] == key and v["status"] in ("queued", "running"):
                        return 202, self.view(jid)
            try:
                spec["prep"] = self._phonon_prep_worker().prepare(spec["params"], m["elements"])
            except pb.PhononError as e:
                return 400, {"error": str(e)}
        with self.lock:
            cached = self.cache.get(key)
            if cached is not None and self.fake == (cached.get("fake") is True):
                self.cache.move_to_end(key)
                return 200, {"status": "done", "cached": True, "result": cached}
            for jid, v in self.jobs.items():  # the same job already waiting or running
                if v["key"] == key and v["status"] in ("queued", "running"):
                    return 202, self.view(jid)
            if who and any(v.get("who") == who and v["status"] in ("queued", "running") for v in self.jobs.values()):
                return 429, {"error": "one job at a time: wait for your current job to finish"}
            if len(self.queues[lane]) >= MAX_QUEUE:
                return 503, {"error": "the queue is full, try again in a few minutes"}
            jid = secrets.token_hex(8)
            self.jobs[jid] = {"key": key, "who": who, "status": "queued", "created": time.time(), "lane": lane, "spec": spec}
            self.queues[lane].append(jid)
            view = self.view(jid)
        self.wakes[lane].set()
        return 202, view

    def view(self, jid):
        v = self.jobs.get(jid)
        if not v:
            return None
        out = {"id": jid, "status": v["status"], "model": v["spec"]["model"], "job": v["spec"]["job"],
               "smiles": v["spec"]["smiles"]}
        if v["status"] == "queued":
            q = self.queues[v["lane"]]
            # jobs ahead in this model's lane, plus the one it is computing now
            out["position"] = (list(q).index(jid) + 1 if jid in q else 0) + (1 if self.running[v["lane"]] else 0)
        if v["status"] == "running" and v.get("progress"):
            out["progress"] = v["progress"]
        if v["status"] == "done":
            out["result"] = v["result"]
        if v["status"] == "error":
            out["error"] = v["error"]
        return out

    def health(self):
        with self.lock:
            models = {}
            for mid, m in MODELS.items():
                lane = m["lane"]
                waiting = sum(1 for j in self.queues[lane] if self.jobs.get(j, {}).get("spec", {}).get("model") == mid)
                run = self.running[lane]
                models[mid] = {"ready": self._ready_unlocked(mid), "jobs": self.jobs_of(mid), "queue": waiting,
                               "running": bool(run and self.jobs.get(run, {}).get("spec", {}).get("model") == mid)}
            return {"ok": not self.loading and bool(self.backends), "api": 3, "ready": bool(self.backends),
                    "loading": self.loading, "errors": dict(self.errors), "model": UMA, "device": self.device, "gpu": self.gpu,
                    "queue": sum(len(q) for q in self.queues.values()), "running": any(self.running.values()),
                    "done": self.done, "cached": len(self.cache), "models": models}


def make_handler(service, secret):
    class Handler(BaseHTTPRequestHandler):
        server_version = "MolAstriaModels/3"
        timeout = 15  # seconds a connection may stay idle; a stalled client cannot hold a thread

        def log_message(self, fmt, *args):  # quiet; the workers print one line per job
            pass

        def reply(self, status, data):
            raw = json.dumps(data, allow_nan=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)

        def allowed(self):
            given = self.headers.get("X-MolAstria-Key", "")
            if secret and hmac.compare_digest(given.encode(), secret.encode()):
                return True
            self.reply(401, {"error": "unauthorized"})
            return False

        def do_GET(self):
            if not self.allowed():
                return
            if self.path == "/health":
                return self.reply(200, service.health())
            m = re.fullmatch(r"/jobs/([0-9a-f]{16})", self.path)
            if m:
                with service.lock:
                    v = service.view(m.group(1))
                return self.reply(200, v) if v else self.reply(404, {"error": "no such job (finished jobs are kept for an hour)"})
            self.reply(404, {"error": "not found"})

        def do_POST(self):
            if not self.allowed():
                return
            if self.path != "/jobs":
                return self.reply(404, {"error": "not found"})
            try:
                n = int(self.headers.get("Content-Length") or 0)
                if n < 0:
                    raise ValueError
            except ValueError:
                return self.reply(400, {"error": "invalid Content-Length"})
            if n > OCSR_BODY:
                return self.reply(413, {"error": "request too large"})
            try:
                body = json.loads(self.rfile.read(n) or b"{}", parse_constant=reject_json_constant)
            except ValueError:
                return self.reply(400, {"error": "not JSON"})
            if not isinstance(body, dict):
                return self.reply(400, {"error": "request must be a JSON object"})
            limit = CRYSTAL_BODY if body.get("job") == "crystal" else MAX_BODY
            if n > limit and body.get("job") not in IMAGE_JOBS:
                return self.reply(413, {"error": "request too large"})
            status, data = service.submit(body)
            self.reply(status, data)

    return Handler


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"])
    ap.add_argument("--mace-python", default=os.environ.get("MOLASTRIA_MACE_PYTHON", ""),
                    help="python.exe of the environment with mace-torch (the MACE models are off without it)")
    ap.add_argument("--low-memory", action="store_true",
                    help="probe auxiliary models sequentially, release them after use and share a slot with crystal jobs")
    ap.add_argument("--materials-python", default=os.environ.get("MOLASTRIA_MATERIALS_PYTHON", ""),
                    help="isolated Python environment for periodic CHGNet, MACE-MP small and EMT")
    ap.add_argument("--mace-mp-model", default=os.environ.get("MOLASTRIA_MACE_MP_MODEL", ""),
                    help="trusted local MACE-MP small checkpoint for the materials environment")
    ap.add_argument("--aimnet-python", default=os.environ.get("MOLASTRIA_AIMNET_PYTHON", ""),
                    help="python.exe of the environment with aimnet (AIMNet2 is off without it)")
    ap.add_argument("--molnextr-python", default=os.environ.get("MOLASTRIA_MOLNEXTR_PYTHON", ""),
                    help="python.exe of the environment with MolNexTR (structure images -> SMILES are off without it)")
    ap.add_argument("--decimer-python", default=os.environ.get("MOLASTRIA_DECIMER_PYTHON", ""),
                    help="python.exe of the environment with decimer and decimer-segmentation (TensorFlow); DECIMER is off without it")
    ap.add_argument("--xtb", default="", help="the xtb executable (default: MOLASTRIA_XTB, this Python environment, PATH)")
    ap.add_argument("--xtb-python", default=os.environ.get("MOLASTRIA_XTB_PYTHON", ""),
                    help="python.exe of a conda environment bundling libxtb for the persistent xTB worker")
    ap.add_argument("--psi4-python", default=os.environ.get("MOLASTRIA_PSI4_PYTHON", ""),
                    help="python.exe of a conda environment with psi4 and quacc (quacc-psi4 is off without it, unless this environment imports psi4)")
    ap.add_argument("--dbcata-python", default=os.environ.get("MOLASTRIA_DBCATA_PYTHON", ""),
                    help="python.exe of DBCata's own environment (torch, torch_geometric, lightning, fairchem); DBCata is off without it")
    ap.add_argument("--dbcata-dir", default=os.environ.get("MOLASTRIA_DBCATA_DIR", ""),
                    help="the DBCata checkout (github.com/Songze1019/DBCata) with its checkpoints/ folder")
    ap.add_argument("--openmm-platform", default="", choices=["", "CUDA", "OpenCL", "CPU"],
                    help="OpenMM platform for protein MD (default: the fastest there is)")
    ap.add_argument("--cache", default="", help="result cache (default cache.local.json; cache.fake.local.json with --fake)")
    ap.add_argument("--cache-max", type=int, default=MAX_CACHE_ENTRIES,
                    help=f"maximum cached results kept in memory and SQLite (default {MAX_CACHE_ENTRIES})")
    ap.add_argument("--fake", action="store_true", help="tests only: no models, a toy calculator, made-up numbers")
    args = ap.parse_args()
    if args.cache_max < 1:
        ap.error("--cache-max must be at least 1")
    if os.name == "nt" and not sys.flags.utf8_mode:
        sys.exit("Start Python in UTF-8 mode (python -X utf8 ...), as start.ps1 does: otherwise fairchem reads its data files with the local code page and fails.")
    secret = read_secret(prefer_env=args.fake)
    if len(secret) < 32:
        sys.exit("No secret: run  node tools/uma-server/new-secret.mjs  first (it also gives the account service the same value).")
    cache = args.cache or os.path.join(HERE, "cache.fake.local.json" if args.fake else "cache.local.json")
    service = Service(args.device, cache, fake=args.fake, mace_python=args.mace_python, xtb=args.xtb,
                      xtb_python=args.xtb_python,
                      materials_python=args.materials_python, mace_mp_model=args.mace_mp_model, low_memory=args.low_memory,
                      openmm_platform=args.openmm_platform, psi4_python=args.psi4_python,
                      aimnet_python=args.aimnet_python, molnextr_python=args.molnextr_python, decimer_python=args.decimer_python,
                      dbcata_python=args.dbcata_python, dbcata_dir=args.dbcata_dir, cache_max=args.cache_max)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), make_handler(service, secret))
    if args.fake and args.port == 0 and os.environ.get("MOLASTRIA_E2E") == "1":
        print(f"MOLASTRIA_E2E_PORT {server.server_port}", flush=True)

        def stop_when_parent_exits():
            try:
                os.read(sys.stdin.fileno(), 1)
            finally:
                server.shutdown()

        threading.Thread(target=stop_when_parent_exits, daemon=True).start()
    print(f"MolAstria online models on http://127.0.0.1:{server.server_port} (only reachable through the tunnel and the account service)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        service.close()


if __name__ == "__main__":
    main()
