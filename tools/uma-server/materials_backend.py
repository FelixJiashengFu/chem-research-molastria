"""Bounded periodic jobs. Keep torch and ASE out of the long-lived API process."""
import json
import math
import os
from pathlib import Path
import re
import subprocess
import tempfile

MAX_TEXT = 32768
MAX_ATOMS = 128
MODELS = ("chgnet", "mace-mp-small", "crystal-emt")
WORKER = Path(__file__).resolve().with_name("materials_worker.py")


def validate_params(params):
    """Validate the wire schema. Parse the actual crystal only inside the timed worker."""
    if not isinstance(params, dict) or set(params) - {"format", "structure", "relax", "steps", "fmax"}:
        raise ValueError("Expected only format, structure, relax, steps and fmax.")
    fmt, text = params.get("format"), params.get("structure")
    if fmt not in ("poscar", "cif"):
        raise ValueError("Choose poscar or cif.")
    if (not isinstance(text, str) or not text.strip() or len(text) > MAX_TEXT
            or re.search(r"[^\t\n\r -~]", text)):
        raise ValueError(f"Supply 1 to {MAX_TEXT} printable ASCII characters of crystal text.")
    relax, steps, fmax = params.get("relax", "none"), params.get("steps", 40), params.get("fmax", 0.05)
    if relax not in ("none", "positions", "cell"):
        raise ValueError("Choose none, positions or cell for relaxation.")
    if type(steps) is not int or not 1 <= steps <= 100:
        raise ValueError("Use 1 to 100 optimization steps.")
    if type(fmax) not in (int, float) or not 0.005 <= fmax <= 0.5:
        raise ValueError("fmax must be between 0.005 and 0.5 eV/A.")
    return dict(format=fmt, structure=text, relax=relax, steps=steps, fmax=float(fmax))


def _request(python, model_path, payload, timeout):
    if not python or not math.isfinite(timeout) or timeout <= 0:
        raise RuntimeError("Materials worker is unavailable or out of time.")
    # Only the host sets paths. Keep credentials, CUDA, and user Python packages out of this child.
    env = {k: os.environ[k] for k in ("PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "HOME",
                                     "USERPROFILE", "APPDATA", "LOCALAPPDATA") if k in os.environ}
    env.update(CUDA_VISIBLE_DEVICES="", HF_HUB_OFFLINE="1", OMP_NUM_THREADS="2",
               OPENBLAS_NUM_THREADS="2", MKL_NUM_THREADS="2", NUMEXPR_NUM_THREADS="2")
    path = str(Path(model_path).resolve()) if model_path else None
    try:
        with tempfile.TemporaryDirectory(prefix="molastria-crystal-") as work:
            result = subprocess.run(
                [str(Path(python).absolute()), "-I", "-X", "utf8", str(WORKER)],
                input=json.dumps({**payload, "checkpoint": path}), env=env, cwd=work,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout,
                encoding="utf-8", check=True,
            )
        reply = json.loads(result.stdout)
    except subprocess.TimeoutExpired:
        raise RuntimeError("Crystal calculation exceeded its time limit. Try a smaller cell or fewer steps.") from None
    except (OSError, subprocess.SubprocessError, ValueError):
        raise RuntimeError("Materials worker did not return a result.") from None
    if "input_error" in reply:
        raise ValueError(reply["input_error"])
    if "result" not in reply:
        raise RuntimeError("Materials calculation failed. Check the engine setup and structure.")
    return reply["result"]


def fingerprints(python, model_path):
    """Map installed models to content hashes for service cache keys, without loading a network."""
    try:
        return _request(python, model_path, {"op": "probe"}, 15)
    except RuntimeError:
        return {}


def available(python, model_path):
    keys = fingerprints(python, model_path)
    return {model: model in keys for model in MODELS}


def run(model, params, python, model_path, timeout):
    if model not in MODELS:
        raise ValueError("Unknown crystal model.")
    return _request(python, model_path, {"op": "run", "model": model, "params": validate_params(params)}, timeout)
