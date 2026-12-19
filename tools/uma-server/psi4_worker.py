"""Psi4 single points for the MolAstria online service, in their own environment.

Psi4 is only distributed through conda, and the online service's environment (uma-env) is a plain venv, so Psi4 lives
in a conda environment of its own (with quacc installed there too). quacc_backend.py keeps this script running as a
persistent worker with that environment's Python, writing one JSON object per line to stdin and reading one JSON object
per line from stdout until EOF. It runs exactly the recipe the in-process road runs: quacc.recipes.psi4.core.static_job.

    {"op": "version"}                                                            -> {"ok": true, "psi4", "quacc"}
    {"op": "static", "symbols", "positions", "charge", "spin", "method", "basis",
     "mem": "4GB", "threads": 4}                                                 -> {"ok": true, "energy_ev", "symbols", "positions"}

Positions are in Angstrom, energies in eV. Any failure comes back as {"ok": false, "error": "..."}.
"""
import json
import os
import sys
import tempfile
import warnings

PROTOCOL = sys.stdout
sys.stdout = sys.stderr  # Psi4 and quacc print; only the one reply line goes to the protocol
warnings.filterwarnings("ignore")

_RUNTIME = None


def reply(obj):
    PROTOCOL.write(json.dumps(obj) + "\n")
    PROTOCOL.flush()


def close_output_after_each_run():
    """On Windows, Psi4 keeps <label>.dat open after a run and quacc's Runner then can't delete its tmp-quacc-*
    directory (WinError 32). Close Psi4's output file after every ASE calculate()."""
    import psi4
    from ase.calculators.psi4 import Psi4

    if getattr(Psi4.calculate, "_molastria", False):
        return
    original = Psi4.calculate

    def calculate(self, *args, **kwargs):
        try:
            return original(self, *args, **kwargs)
        finally:
            try:
                psi4.core.close_outfile()
            except Exception:  # noqa: BLE001 - nothing open is fine
                pass

    calculate._molastria = True
    Psi4.calculate = calculate


def _load():
    """Import Psi4, ASE, and quacc once per worker process lifetime."""
    global _RUNTIME
    if _RUNTIME is None:
        import psi4
        import quacc
        from ase import Atoms
        from quacc import change_settings
        from quacc.recipes.psi4.core import static_job

        close_output_after_each_run()
        _RUNTIME = (psi4, quacc, Atoms, change_settings, static_job)
    return _RUNTIME


def _set_psi4_scratch(psi4, scratch_dir):
    os.environ["PSI_SCRATCH"] = scratch_dir
    core = getattr(psi4, "core", None)
    io_mgr = getattr(core, "IOManager", None)
    if io_mgr is not None:
        shared = getattr(io_mgr, "shared_object", None)
        if callable(shared):
            shared().set_default_path(scratch_dir)


def _reset_psi4_state(psi4):
    """Clear Psi4 global scratch, options, QC variables, and output file handles between molecules."""
    core = getattr(psi4, "core", None)
    if core is None:
        return
    for fn_name in ("clean", "clean_options", "clean_variables", "close_outfile"):
        fn = getattr(core, fn_name, None)
        if callable(fn):
            try:
                fn()
            except Exception:  # noqa: BLE001 - best-effort cleanup before temp dir removal
                pass


def versions():
    psi4, quacc, *_ = _load()
    return {"psi4": psi4.__version__, "quacc": quacc.__version__}


def static(req):
    psi4, _quacc, Atoms, change_settings, static_job = _load()
    threads = int(req.get("threads", 4))
    psi4.set_num_threads(threads)  # otherwise Psi4 takes every core on the PC
    atoms = Atoms(req["symbols"], positions=req["positions"])
    orig_cwd = os.getcwd()
    with tempfile.TemporaryDirectory(prefix="molastria-psi4-") as d:
        try:
            _set_psi4_scratch(psi4, d)
            os.chdir(d)  # Psi4 writes timer.dat into the working directory, which is the (public) repo otherwise
            with change_settings({"RESULTS_DIR": d, "GZIP_FILES": False, "CREATE_UNIQUE_DIR": True}):
                doc = static_job(atoms, charge=int(req["charge"]), spin_multiplicity=int(req["spin"]),
                                 method=req["method"], basis=req["basis"], mem=req.get("mem", "4GB"),
                                 num_threads=threads)
        finally:
            _reset_psi4_state(psi4)
            os.chdir(orig_cwd)
    final = doc["atoms"]
    return {"energy_ev": float(doc["results"]["energy"]), "symbols": final.get_chemical_symbols(),
            "positions": final.get_positions().tolist()}


def main():
    for line in sys.stdin:
        text = line.lstrip("\ufeff").strip()  # PowerShell 5.1 pipes add a BOM
        if not text:
            continue
        try:
            req = json.loads(text)
            if not isinstance(req, dict):
                raise ValueError("request must be a JSON object")
            op = req.get("op")
            if op == "version":
                reply({"ok": True, **versions()})
            elif op == "static":
                reply({"ok": True, **static(req)})
            else:
                reply({"ok": False, "error": f"unknown op {op!r}"})
        except Exception as e:  # noqa: BLE001 - every failure goes back to the service as text
            reply({"ok": False, "error": f"{type(e).__name__}: {e}"[:400]})


if __name__ == "__main__":
    main()
