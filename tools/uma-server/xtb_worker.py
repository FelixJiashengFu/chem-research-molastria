"""Persistent libxtb worker for the MolAstria online service.

Keeps libxtb loaded in memory and caches the active calculator state keyed by
(model, symbols, charge, spin) so consecutive geometry steps update coordinates
in memory and reuse SCF density or GFN-FF topology state without per-step
process startup or disk churn.

Protocol (one JSON object per line on stdin -> one JSON object per line on stdout):
    {"op": "version"}
        -> {"ok": true, "api_version": "1.0.0", "libxtb": "...", "models": [...], "alpb_exact": false}
    {"op": "eval", "model": "gfn2-xtb", "symbols": [...], "positions": [[x, y, z], ...],
     "charge": 0, "spin": 1, "need_properties": false}
        -> {"ok": true, "energy_ev": ..., "forces_ev_a": [[...], ...], "properties": {...}}

Positions are in Angstrom, energies in eV, forces in eV/Angstrom.
Any failure comes back as {"ok": false, "error": "..."}.
"""
import ctypes
import ctypes.util
import json
import math
import os
import sys
import tempfile
import warnings

# Duplicate fd 1 for the JSON-lines protocol and redirect C/Fortran stdout (fd 1)
# to stderr (fd 2) so libxtb's Fortran write(*,*) calls (e.g. GFN-FF init) never
# corrupt the protocol stream.
_PROTO_FD = os.dup(1)
os.dup2(2, 1)
PROTOCOL = os.fdopen(_PROTO_FD, "w", encoding="utf-8", buffering=1)
sys.stdout = sys.stderr
if hasattr(sys.stdin, "reconfigure"):
    try:
        sys.stdin.reconfigure(encoding="utf-8", errors="replace")
    except Exception:  # noqa: BLE001 - non-reconfigurable stdin stream
        pass
warnings.filterwarnings("ignore")

import numpy as np  # noqa: E402

HARTREE_EV = 27.211386245988
BOHR_A = 0.529177210903
DEBYE_PER_EBOHR = 2.541746473
VERBOSITY_MUTED = 0

SUPPORTED_MODELS = ("gfn2-xtb", "gfn2-xtb-alpb-water", "gfn1-xtb", "gfn-ff")

# Atomic numbers for symbols Z=1..118 (self-contained so the worker needs only numpy + stdlib).
_ELEMENTS = (
    "", "H", "He", "Li", "Be", "B", "C", "N", "O", "F", "Ne",
    "Na", "Mg", "Al", "Si", "P", "S", "Cl", "Ar", "K", "Ca",
    "Sc", "Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu", "Zn",
    "Ga", "Ge", "As", "Se", "Br", "Kr", "Rb", "Sr", "Y", "Zr",
    "Nb", "Mo", "Tc", "Ru", "Rh", "Pd", "Ag", "Cd", "In", "Sn",
    "Sb", "Te", "I", "Xe", "Cs", "Ba", "La", "Ce", "Pr", "Nd",
    "Pm", "Sm", "Eu", "Gd", "Tb", "Dy", "Ho", "Er", "Tm", "Yb",
    "Lu", "Hf", "Ta", "W", "Re", "Os", "Ir", "Pt", "Au", "Hg",
    "Tl", "Pb", "Bi", "Po", "At", "Rn", "Fr", "Ra", "Ac", "Th",
    "Pa", "U", "Np", "Pu", "Am", "Cm", "Bk", "Cf", "Es", "Fm",
    "Md", "No", "Lr", "Rf", "Db", "Sg", "Bh", "Hs", "Mt", "Ds",
    "Rg", "Cn", "Nh", "Fl", "Mc", "Lv", "Ts", "Og",
)
ATOMIC_NUMBERS = {sym: z for z, sym in enumerate(_ELEMENTS) if sym}


def reply(obj):
    PROTOCOL.write(json.dumps(obj, allow_nan=False) + "\n")
    PROTOCOL.flush()


def _libxtb_names():
    if os.name == "nt":
        return ("xtb.dll", "libxtb.dll")
    if sys.platform == "darwin":
        return ("libxtb.dylib", "libxtb.6.dylib")
    return ("libxtb.so.6", "libxtb.so")


def _candidate_libxtb_paths():
    seen = set()
    candidates = []

    def add(path):
        if path and path not in seen:
            seen.add(path)
            candidates.append(path)

    env_path = os.environ.get("MOLASTRIA_LIBXTB", "").strip()
    if env_path:
        add(env_path)

    # Check folders relative to this Python environment and MOLASTRIA_XTB executable
    dirs = [
        os.path.join(sys.prefix, "lib"),
        os.path.join(sys.prefix, "Library", "bin"),
        os.path.join(sys.prefix, "Library", "lib"),
        os.path.join(sys.prefix, "bin"),
    ]
    xtb_exe = os.environ.get("MOLASTRIA_XTB", "").strip()
    if xtb_exe:
        exe_dir = os.path.dirname(os.path.abspath(xtb_exe))
        dirs.extend([
            exe_dir,
            os.path.normpath(os.path.join(exe_dir, "..", "lib")),
            os.path.normpath(os.path.join(exe_dir, "..", "Library", "bin")),
        ])

    names = _libxtb_names()
    for folder in dirs:
        for name in names:
            p = os.path.join(folder, name)
            if os.path.isfile(p):
                add(p)

    # If xtb-python is installed, inspect its package directory for bundled libxtb
    try:
        from importlib.util import find_spec

        spec = find_spec("xtb")
        if spec and spec.submodule_search_locations:
            for loc in spec.submodule_search_locations:
                for name in names:
                    p = os.path.join(loc, name)
                    if os.path.isfile(p):
                        add(p)
    except Exception:  # noqa: BLE001
        pass

    found = ctypes.util.find_library("xtb")
    if found:
        add(found)
    for name in names:
        add(name)
    return candidates


class _LibXtb:
    """Thin ctypes wrapper around the libxtb C API (xtb.h v1.0.0)."""

    def __init__(self):
        self._dll_dir_handles = []
        self.lib, self.path = self._load_library()
        self._bind()
        raw_ver = int(self.lib.xtb_getAPIVersion())
        self.api_version = f"{raw_ver // 10000}.{(raw_ver % 10000) // 100}.{raw_ver % 100}"
        self._cache_key = None
        self._state = None  # (env, mol, calc, res, n_atoms)

    def _load_library(self):
        errors = []
        for candidate in _candidate_libxtb_paths():
            try:
                if os.name == "nt" and os.path.isabs(candidate) and hasattr(os, "add_dll_directory"):
                    folder = os.path.dirname(candidate)
                    if os.path.isdir(folder):
                        self._dll_dir_handles.append(os.add_dll_directory(folder))
                lib = ctypes.CDLL(candidate)
                if not hasattr(lib, "xtb_getAPIVersion"):
                    continue
                return lib, candidate
            except OSError as e:
                errors.append(f"{candidate}: {e}")
        detail = errors[0] if errors else "no libxtb candidates found"
        raise RuntimeError(f"could not load libxtb ({detail})")

    def _bind(self):
        lib = self.lib
        c_void_p = ctypes.c_void_p
        c_int = ctypes.c_int
        c_double = ctypes.c_double
        c_char_p = ctypes.c_char_p
        c_int_p = ctypes.POINTER(c_int)
        c_double_p = ctypes.POINTER(c_double)
        c_void_p_p = ctypes.POINTER(c_void_p)

        lib.xtb_getAPIVersion.argtypes = []
        lib.xtb_getAPIVersion.restype = c_int

        lib.xtb_newEnvironment.argtypes = []
        lib.xtb_newEnvironment.restype = c_void_p
        lib.xtb_delEnvironment.argtypes = [c_void_p_p]
        lib.xtb_delEnvironment.restype = None
        lib.xtb_checkEnvironment.argtypes = [c_void_p]
        lib.xtb_checkEnvironment.restype = c_int
        lib.xtb_getError.argtypes = [c_void_p, c_char_p, c_int_p]
        lib.xtb_getError.restype = None
        lib.xtb_setVerbosity.argtypes = [c_void_p, c_int]
        lib.xtb_setVerbosity.restype = None

        lib.xtb_newMolecule.argtypes = [c_void_p, c_int_p, c_int_p, c_double_p, c_double_p, c_int_p, c_double_p, c_void_p]
        lib.xtb_newMolecule.restype = c_void_p
        lib.xtb_updateMolecule.argtypes = [c_void_p, c_void_p, c_double_p, c_double_p]
        lib.xtb_updateMolecule.restype = None
        lib.xtb_delMolecule.argtypes = [c_void_p_p]
        lib.xtb_delMolecule.restype = None

        lib.xtb_newCalculator.argtypes = []
        lib.xtb_newCalculator.restype = c_void_p
        lib.xtb_delCalculator.argtypes = [c_void_p_p]
        lib.xtb_delCalculator.restype = None

        for name in ("xtb_loadGFN1xTB", "xtb_loadGFN2xTB", "xtb_loadGFNFF"):
            fn = getattr(lib, name)
            fn.argtypes = [c_void_p, c_void_p, c_void_p, c_char_p]
            fn.restype = None

        lib.xtb_setSolvent.argtypes = [c_void_p, c_void_p, c_char_p, c_int_p, c_double_p, c_int_p]
        lib.xtb_setSolvent.restype = None

        lib.xtb_newResults.argtypes = []
        lib.xtb_newResults.restype = c_void_p
        lib.xtb_delResults.argtypes = [c_void_p_p]
        lib.xtb_delResults.restype = None

        lib.xtb_singlepoint.argtypes = [c_void_p, c_void_p, c_void_p, c_void_p]
        lib.xtb_singlepoint.restype = None

        lib.xtb_getEnergy.argtypes = [c_void_p, c_void_p, c_double_p]
        lib.xtb_getEnergy.restype = None
        lib.xtb_getGradient.argtypes = [c_void_p, c_void_p, c_double_p]
        lib.xtb_getGradient.restype = None
        lib.xtb_getDipole.argtypes = [c_void_p, c_void_p, c_double_p]
        lib.xtb_getDipole.restype = None
        lib.xtb_getCharges.argtypes = [c_void_p, c_void_p, c_double_p]
        lib.xtb_getCharges.restype = None
        lib.xtb_getNao.argtypes = [c_void_p, c_void_p, c_int_p]
        lib.xtb_getNao.restype = None
        lib.xtb_getOrbitalEigenvalues.argtypes = [c_void_p, c_void_p, c_double_p]
        lib.xtb_getOrbitalEigenvalues.restype = None
        lib.xtb_getOrbitalOccupations.argtypes = [c_void_p, c_void_p, c_double_p]
        lib.xtb_getOrbitalOccupations.restype = None

    def _error_text(self, env):
        size = ctypes.c_int(2048)
        buf = ctypes.create_string_buffer(size.value)
        self.lib.xtb_getError(env, buf, ctypes.byref(size))
        msg = buf.value.decode("utf-8", errors="replace").strip()
        return msg or "libxtb calculation failed"

    def _check(self, env, context):
        if self.lib.xtb_checkEnvironment(env) != 0:
            raise RuntimeError(f"{context}: {self._error_text(env)}")

    def clear_cache(self):
        state, self._state, self._cache_key = self._state, None, None
        if state is None:
            return
        env, mol, calc, res, _n = state
        for handle, deleter in (
            (res, self.lib.xtb_delResults),
            (calc, self.lib.xtb_delCalculator),
            (mol, self.lib.xtb_delMolecule),
            (env, self.lib.xtb_delEnvironment),
        ):
            if handle and handle.value:
                try:
                    deleter(ctypes.byref(handle))
                except Exception:  # noqa: BLE001 - best-effort cleanup
                    pass

    def _create_state(self, model, numbers, pos_bohr, charge, uhf):
        env = ctypes.c_void_p(self.lib.xtb_newEnvironment())
        mol = ctypes.c_void_p(0)
        calc = ctypes.c_void_p(0)
        res = ctypes.c_void_p(0)
        try:
            self.lib.xtb_setVerbosity(env, VERBOSITY_MUTED)
            n_atoms = len(numbers)
            n_c = ctypes.c_int(n_atoms)
            q_c = ctypes.c_double(float(charge))
            uhf_c = ctypes.c_int(int(uhf))
            mol = ctypes.c_void_p(self.lib.xtb_newMolecule(
                env,
                ctypes.byref(n_c),
                numbers.ctypes.data_as(ctypes.POINTER(ctypes.c_int)),
                pos_bohr.ctypes.data_as(ctypes.POINTER(ctypes.c_double)),
                ctypes.byref(q_c),
                ctypes.byref(uhf_c),
                None,
                None,
            ))
            self._check(env, "xtb_newMolecule")

            calc = ctypes.c_void_p(self.lib.xtb_newCalculator())
            if model in ("gfn2-xtb", "gfn2-xtb-alpb-water"):
                self.lib.xtb_loadGFN2xTB(env, mol, calc, None)
            elif model == "gfn1-xtb":
                self.lib.xtb_loadGFN1xTB(env, mol, calc, None)
            elif model == "gfn-ff":
                self.lib.xtb_loadGFNFF(env, mol, calc, None)
            else:
                raise ValueError(f"unsupported xTB model {model!r}")
            self._check(env, f"load {model}")

            if model == "gfn2-xtb-alpb-water":
                self.lib.xtb_setSolvent(env, calc, b"water", None, None, None)
                self._check(env, "xtb_setSolvent")

            res = ctypes.c_void_p(self.lib.xtb_newResults())
            return env, mol, calc, res, n_atoms
        except Exception:
            for handle, deleter in (
                (res, self.lib.xtb_delResults),
                (calc, self.lib.xtb_delCalculator),
                (mol, self.lib.xtb_delMolecule),
                (env, self.lib.xtb_delEnvironment),
            ):
                if handle and handle.value:
                    try:
                        deleter(ctypes.byref(handle))
                    except Exception:  # noqa: BLE001
                        pass
            raise

    def _extract_properties(self, env, res, model, n_atoms, uhf):
        # GFN-FF has no orbitals, Mulliken charges file, or dipole table in CLI xtb output.
        if model == "gfn-ff":
            return {}
        props = {}
        c_double_p = ctypes.POINTER(ctypes.c_double)

        charges = np.zeros(n_atoms, dtype=np.float64)
        self.lib.xtb_getCharges(env, res, charges.ctypes.data_as(c_double_p))
        if self.lib.xtb_checkEnvironment(env) == 0:
            if np.all(np.isfinite(charges)):
                props["charges"] = [round(float(c), 4) for c in charges]
        else:
            self._error_text(env)

        if model in ("gfn2-xtb", "gfn2-xtb-alpb-water"):
            dipole = np.zeros(3, dtype=np.float64)
            self.lib.xtb_getDipole(env, res, dipole.ctypes.data_as(c_double_p))
            if self.lib.xtb_checkEnvironment(env) == 0:
                mag = float(np.linalg.norm(dipole)) * DEBYE_PER_EBOHR
                if math.isfinite(mag):
                    props["dipole_debye"] = round(mag, 3)
            else:
                self._error_text(env)

        nao_c = ctypes.c_int(0)
        self.lib.xtb_getNao(env, res, ctypes.byref(nao_c))
        if self.lib.xtb_checkEnvironment(env) != 0:
            self._error_text(env)
            return props
        nao = int(nao_c.value)
        if nao > 0:
            evals = np.zeros(nao, dtype=np.float64)
            occs = np.zeros(nao, dtype=np.float64)
            self.lib.xtb_getOrbitalEigenvalues(env, res, evals.ctypes.data_as(c_double_p))
            self.lib.xtb_getOrbitalOccupations(env, res, occs.ctypes.data_as(c_double_p))
            if self.lib.xtb_checkEnvironment(env) == 0 and np.all(np.isfinite(evals)):
                nel = int(round(float(np.sum(occs))))
                nocc = (nel + int(uhf)) // 2
                ihomo = nocc - 1
                ilumo = nocc
                if 0 <= ihomo < nao:
                    props["homo_ev"] = round(float(evals[ihomo]) * HARTREE_EV, 4)
                if 0 <= ilumo < nao:
                    props["lumo_ev"] = round(float(evals[ilumo]) * HARTREE_EV, 4)
                if 0 <= ihomo < nao and 0 <= ilumo < nao:
                    props["gap_ev"] = round(float(evals[ilumo] - evals[ihomo]) * HARTREE_EV, 12)
            else:
                self._error_text(env)
        return props

    def evaluate(self, req):
        model = str(req["model"])
        if model not in SUPPORTED_MODELS:
            raise ValueError(f"unsupported xTB model {model!r}")
        symbols = tuple(str(s) for s in req["symbols"])
        if not symbols:
            raise ValueError("empty atom list")
        try:
            numbers = np.array([ATOMIC_NUMBERS[s] for s in symbols], dtype=np.int32)
        except KeyError as e:
            raise ValueError(f"unknown element symbol {e.args[0]!r}") from None

        pos_a = np.asarray(req["positions"], dtype=np.float64)
        if pos_a.shape != (len(symbols), 3) or not np.all(np.isfinite(pos_a)):
            raise ValueError("positions must be a finite (N, 3) array")
        pos_bohr = np.ascontiguousarray(pos_a / BOHR_A, dtype=np.float64)

        charge = int(req["charge"])
        spin = int(req["spin"])
        if spin < 1:
            raise ValueError(f"spin multiplicity must be >= 1, got {spin}")
        uhf = spin - 1
        need_props = bool(req.get("need_properties", False))

        key = (model, symbols, charge, spin)
        if self._cache_key == key and self._state is not None:
            env, mol, calc, res, n_atoms = self._state
            self.lib.xtb_updateMolecule(env, mol, pos_bohr.ctypes.data_as(ctypes.POINTER(ctypes.c_double)), None)
            if self.lib.xtb_checkEnvironment(env) != 0:
                msg = self._error_text(env)
                self.clear_cache()
                raise RuntimeError(f"xtb_updateMolecule: {msg}")
        else:
            self.clear_cache()
            self._state = self._create_state(model, numbers, pos_bohr, charge, uhf)
            self._cache_key = key
            env, mol, calc, res, n_atoms = self._state

        self.lib.xtb_singlepoint(env, mol, calc, res)
        if self.lib.xtb_checkEnvironment(env) != 0:
            msg = self._error_text(env)
            self.clear_cache()
            raise RuntimeError(f"xtb failed: {msg}")

        energy_h = ctypes.c_double(0.0)
        grad_hb = np.zeros((n_atoms, 3), dtype=np.float64)
        self.lib.xtb_getEnergy(env, res, ctypes.byref(energy_h))
        self.lib.xtb_getGradient(env, res, grad_hb.ctypes.data_as(ctypes.POINTER(ctypes.c_double)))
        if self.lib.xtb_checkEnvironment(env) != 0:
            msg = self._error_text(env)
            self.clear_cache()
            raise RuntimeError(f"xtb result error: {msg}")

        energy_ev = float(energy_h.value) * HARTREE_EV
        forces_ev_a = -grad_hb * (HARTREE_EV / BOHR_A)
        if not math.isfinite(energy_ev) or not np.all(np.isfinite(forces_ev_a)):
            self.clear_cache()
            raise RuntimeError("xtb returned non-finite energy or forces")

        out = {
            "energy_ev": energy_ev,
            "forces_ev_a": forces_ev_a.tolist(),
        }
        if need_props:
            out["properties"] = self._extract_properties(env, res, model, n_atoms, uhf)
        return out


_RUNTIME = None


def _load():
    global _RUNTIME
    if _RUNTIME is None:
        _RUNTIME = _LibXtb()
    return _RUNTIME


def main():
    orig_cwd = os.getcwd()
    with tempfile.TemporaryDirectory(prefix="molastria-xtb-worker-") as scratch_dir:
        os.chdir(scratch_dir)
        try:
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
                        rt = _load()
                        reply({
                            "ok": True,
                            "api_version": rt.api_version,
                            "libxtb": rt.path,
                            "models": list(SUPPORTED_MODELS),
                            # libxtb C API v1.0.0 xtb_setSolvent uses GBSA rather than ALPB
                            "alpb_exact": False,
                        })
                    elif op == "eval":
                        rt = _load()
                        reply({"ok": True, **rt.evaluate(req)})
                    else:
                        reply({"ok": False, "error": f"unknown op {op!r}"})
                except Exception as e:  # noqa: BLE001 - every failure goes back to the service as text
                    reply({"ok": False, "error": f"{type(e).__name__}: {e}"[:400]})
        finally:
            if _RUNTIME is not None:
                _RUNTIME.clear_cache()
            os.chdir(orig_cwd)


if __name__ == "__main__":
    main()
