"""xTB (grimme-lab/xtb, LGPL-3.0) as one more MolAstria online model: runs through a persistent libxtb JSON-lines
worker (xtb_worker.py) when libxtb is available, or falls back to the standalone xtb CLI program, so every job in
chemjobs.py (optimisation, frequencies, conformers, scans, MD, reactions, IP/EA ...) works with GFN2-xTB, GFN1-xTB and
GFN-FF exactly as with the machine-learned models.

server.py finds the executable (--xtb, MOLASTRIA_XTB, the Python environment, PATH) and optional isolated Python
environment (--xtb-python, MOLASTRIA_XTB_PYTHON) and hands them to XtbBackend. test_xtb_backend.py checks the parsers
on saved output, worker lifecycle/recovery, and, when xtb/libxtb is available, numerical parity and real runs.

Units: xtb works in Hartree and bohr; ef() returns eV and eV/Angstrom like every other backend.
"""
import ctypes.util
import json
import os
import queue as queue_mod
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import uuid

import numpy as np

HARTREE_EV = 27.211386245988
BOHR_A = 0.529177210903
# model id -> the xtb command-line flags of that method (and implicit solvent)
METHODS = {
    "gfn2-xtb": ["--gfn", "2"],
    "gfn2-xtb-alpb-water": ["--gfn", "2", "--alpb", "water"],
    "gfn1-xtb": ["--gfn", "1"],
    "gfn-ff": ["--gfnff"],
}
TIMEOUT = 300  # seconds one xtb call may take
THREADS = "4"  # xtb runs on the CPU next to the GPU models; leave the rest of the cores to them


def _python_env_dirs(python_exe):
    """Candidate executable/library folders inside a Python environment given its python executable path."""
    if not python_exe:
        return []
    py_dir = os.path.dirname(os.path.abspath(python_exe))
    root = os.path.dirname(py_dir) if os.path.basename(py_dir).lower() in ("bin", "scripts") else py_dir
    return [
        py_dir,
        os.path.join(root, "Library", "bin"),
        os.path.join(root, "bin"),
        os.path.join(root, "Scripts"),
    ]


def find_xtb(given="", xtb_python=""):
    """The xtb executable: the --xtb argument, MOLASTRIA_XTB, the --xtb-python environment, the running Python's
    environment (conda installs xtb into Library/bin on Windows and bin elsewhere), then PATH. "" when there is none."""
    names = ("xtb.exe", "xtb") if os.name == "nt" else ("xtb",)
    for path in (given, os.environ.get("MOLASTRIA_XTB", "")):
        if path and os.path.isfile(path):
            return path
    folders = list(_python_env_dirs(xtb_python)) + [
        os.path.join(sys.prefix, "Library", "bin"),
        os.path.join(sys.prefix, "bin"),
        os.path.join(sys.prefix, "Scripts"),
    ]
    for folder in folders:
        for n in names:
            p = os.path.join(folder, n)
            if os.path.isfile(p):
                return p
    return shutil.which("xtb") or ""


def _libxtb_names():
    if os.name == "nt":
        return ("xtb.dll", "libxtb.dll")
    if sys.platform == "darwin":
        return ("libxtb.dylib", "libxtb.6.dylib")
    return ("libxtb.so.6", "libxtb.so")


def find_libxtb(exe="", xtb_python=""):
    """Locate the libxtb shared library next to xtb_python, exe, sys.prefix, or system library paths. "" when absent."""
    env_path = os.environ.get("MOLASTRIA_LIBXTB", "").strip()
    if env_path and os.path.isfile(env_path):
        return env_path

    dirs = []
    if xtb_python:
        py_dir = os.path.dirname(os.path.abspath(xtb_python))
        root = os.path.dirname(py_dir) if os.path.basename(py_dir).lower() in ("bin", "scripts") else py_dir
        dirs.extend([
            os.path.join(root, "lib"),
            os.path.join(root, "Library", "bin"),
            os.path.join(root, "Library", "lib"),
            py_dir,
        ])
    if exe:
        exe_dir = os.path.dirname(os.path.abspath(exe))
        dirs.extend([
            exe_dir,
            os.path.normpath(os.path.join(exe_dir, "..", "lib")),
            os.path.normpath(os.path.join(exe_dir, "..", "Library", "bin")),
        ])
    dirs.extend([
        os.path.join(sys.prefix, "lib"),
        os.path.join(sys.prefix, "Library", "bin"),
        os.path.join(sys.prefix, "Library", "lib"),
        os.path.join(sys.prefix, "bin"),
    ])

    names = _libxtb_names()
    for folder in dirs:
        for name in names:
            p = os.path.join(folder, name)
            if os.path.isfile(p):
                return p

    return ctypes.util.find_library("xtb") or ""


def xyz_block(symbols, positions):
    rows = "".join(f"{s} {x:.10f} {y:.10f} {z:.10f}\n" for s, (x, y, z) in zip(symbols, np.asarray(positions, float)))
    return f"{len(symbols)}\nMolAstria\n{rows}"


def parse_gradient(text, n):
    """Energy (Hartree) and gradient (Hartree/bohr, n x 3) from xtb's Turbomole-style "gradient" file: the last
    cycle's energy line, then n coordinate lines and n gradient lines (Fortran D exponents allowed)."""
    lines = [ln for ln in text.replace("\r", "").split("\n") if ln.strip()]
    cycles = [i for i, ln in enumerate(lines) if "cycle" in ln and "energy" in ln.lower()]
    if not cycles:
        raise ValueError("xtb wrote no energy to its gradient file")
    i = cycles[-1]
    m = re.search(r"energy\s*=\s*(-?[\d.]+(?:[EeDd][-+]?\d+)?)", lines[i], re.I)
    if not m:
        raise ValueError("cannot read the energy in the gradient file")
    energy = float(m.group(1).replace("D", "E").replace("d", "e"))
    grad_lines = lines[i + 1 + n:i + 1 + 2 * n]
    if len(grad_lines) != n:
        raise ValueError("the gradient file has fewer lines than atoms")
    grad = np.array([[float(x.replace("D", "E").replace("d", "e")) for x in ln.split()[:3]] for ln in grad_lines])
    return energy, grad


def parse_properties(out):
    """What a single point prints besides the energy: HOMO-LUMO gap (eV), dipole (debye), Mulliken / CM5 charges are
    in the "charges" file instead. Missing items are left out (GFN-FF has no orbitals)."""
    props = {}
    m = re.findall(r"HOMO-LUMO GAP\s+(-?[\d.]+)\s*eV", out)
    if m:
        props["gap_ev"] = float(m[-1])
    # "molecular dipole:" block, the "full:" line: x y z |mu| in debye
    m = re.search(r"molecular dipole:.*?full:\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)", out, re.S)
    if m:
        props["dipole_debye"] = float(m.group(4))
    orb = re.findall(r"^\s*\d+\s+[\d.]+\s+(-?[\d.]+)\s+(-?[\d.]+)\s+\(HOMO\)\s*$", out, re.M)
    if orb:
        props["homo_ev"] = float(orb[-1][1])
    orb = re.findall(r"^\s*\d+\s+(?:[\d.]+\s+)?(-?[\d.]+)\s+(-?[\d.]+)\s+\(LUMO\)\s*$", out, re.M)
    if orb:
        props["lumo_ev"] = float(orb[-1][1])
    return props


def parse_charges(text, n):
    vals = [float(x) for x in text.split()[:n]]
    return vals if len(vals) == n else None


class XtbBackend:
    """Runs xTB through a persistent libxtb JSON-lines worker (xtb_worker.py) when libxtb is available,
    falling back automatically to the standalone xtb CLI program (one fresh temporary folder per call)."""

    WORKER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "xtb_worker.py")
    WORKER_MAX_RUNS = 10000  # recycle cleanly after N evaluations to keep long-lived server RAM bounded

    def __init__(self, exe="", xtb_python=""):
        self.exe = exe or ""
        self.xtb_python = xtb_python or ""
        self.version = "unknown"
        self.worker_error = ""
        self._worker_lock = threading.Lock()
        self._worker_proc = None
        self._worker_lines = None
        self._worker_runs = 0
        self._worker_python = ""
        self._libxtb_path = ""
        self._worker_alpb_exact = False
        self._probe_python = ""

        if self.exe:
            r = subprocess.run([self.exe, "--version"], capture_output=True, text=True, timeout=60, env=self.env())
            m = re.search(r"version\s+(\d+\.\d+\.\d+)", r.stdout + r.stderr)
            self.version = m.group(1) if m else "unknown"

        lib_path = find_libxtb(exe=self.exe, xtb_python=self.xtb_python)
        probe_python = self.xtb_python or (sys.executable if lib_path else "")
        if probe_python:
            self._probe_python = probe_python
            self._libxtb_path = lib_path
            try:
                v = self._worker_call({"op": "version"}, timeout=60)
                self._worker_python = probe_python
                self._libxtb_path = v.get("libxtb") or lib_path
                self._worker_alpb_exact = bool(v.get("alpb_exact", False))
                if not self.exe:
                    self.version = f"libxtb {v.get('api_version', 'unknown')}"
            except Exception as e:  # noqa: BLE001 - fall back to CLI when libxtb is unavailable
                self._kill_worker()
                self.worker_error = f"{type(e).__name__}: {e}"[:400]
                if not self.exe:
                    raise RuntimeError(f"libxtb worker unavailable and no xtb executable provided: {self.worker_error}") from None
        elif not self.exe:
            raise RuntimeError("no xtb executable or libxtb library available")

    @staticmethod
    def env():
        return dict(os.environ, OMP_NUM_THREADS=THREADS, MKL_NUM_THREADS=THREADS, OMP_STACKSIZE="1G")

    def _worker_env(self):
        env = self.env()
        env["PYTHONUTF8"] = "1"
        if self._libxtb_path:
            env["MOLASTRIA_LIBXTB"] = self._libxtb_path
        if self.exe:
            env["MOLASTRIA_XTB"] = self.exe
        return env

    @property
    def has_worker(self):
        return bool(self._worker_python)

    def use_worker(self, model):
        """True when this model should execute in the persistent libxtb worker.

        libxtb C API v1.0.0 xtb_setSolvent hardcodes GBSA rather than ALPB (~0.13 eV difference on water),
        so gfn2-xtb-alpb-water requires the CLI unless the worker explicitly supports exact ALPB.
        """
        if not self._worker_python:
            return False
        if model == "gfn2-xtb-alpb-water" and not self._worker_alpb_exact:
            return False
        return True

    def _start_worker(self):
        python = self._worker_python or self._probe_python
        proc = subprocess.Popen(
            [python, "-X", "utf8", "-u", self.WORKER],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=self._worker_env(),
            text=True,
            encoding="utf-8",
            bufsize=1,
        )
        lines = queue_mod.Queue()

        def read():
            try:
                for line in proc.stdout:
                    lines.put(line)
            except (OSError, ValueError):
                pass
            finally:
                try:
                    proc.stdout.close()
                except OSError:
                    pass
                lines.put(None)  # the process ended

        threading.Thread(target=read, daemon=True).start()
        self._worker_proc, self._worker_lines, self._worker_runs = proc, lines, 0

    def _kill_worker(self):
        proc, self._worker_proc, self._worker_lines, self._worker_runs = self._worker_proc, None, None, 0
        if proc is not None:
            try:
                if proc.poll() is None:
                    proc.kill()
                proc.wait(timeout=5)
            except (OSError, subprocess.TimeoutExpired):
                pass
            try:
                if proc.stdin is not None:
                    proc.stdin.close()
            except OSError:
                pass

    def _close_worker(self):
        proc, self._worker_proc, self._worker_lines, self._worker_runs = self._worker_proc, None, None, 0
        if proc is not None:
            try:
                if proc.stdin is not None:
                    proc.stdin.close()
            except OSError:
                pass
            try:
                proc.wait(timeout=2)
            except (OSError, subprocess.TimeoutExpired):
                try:
                    proc.kill()
                    proc.wait(timeout=5)
                except (OSError, subprocess.TimeoutExpired):
                    pass

    def close(self):
        """Shut down the persistent xtb worker if one is running."""
        lock = getattr(self, "_worker_lock", None)
        if lock is not None:
            with lock:
                self._close_worker()
        elif getattr(self, "_worker_proc", None) is not None:
            self._close_worker()

    def __del__(self):
        try:
            if getattr(self, "_worker_proc", None) is not None:
                self._close_worker()
        except Exception:  # noqa: BLE001 - interpreter teardown
            pass

    def _worker_call(self, req, timeout=None):
        """One JSON-lines request to the persistent xtb_worker.py subprocess; kills on timeout and respawns on exit."""
        limit = TIMEOUT if timeout is None else timeout
        with self._worker_lock:
            if self._worker_proc is None or self._worker_proc.poll() is not None:
                self._kill_worker()
                self._start_worker()
            proc, lines = self._worker_proc, self._worker_lines
            try:
                proc.stdin.write(json.dumps(req, allow_nan=False) + "\n")
                proc.stdin.flush()
            except (BrokenPipeError, OSError, ValueError):
                self._kill_worker()
                raise RuntimeError("xtb worker pipe closed unexpectedly; it will restart on the next request") from None

            deadline = (time.monotonic() + limit) if limit is not None else None
            while True:
                try:
                    if deadline is not None:
                        remaining = deadline - time.monotonic()
                        if remaining <= 0:
                            raise queue_mod.Empty
                        line = lines.get(timeout=remaining)
                    else:
                        line = lines.get()
                except queue_mod.Empty:
                    self._kill_worker()
                    raise RuntimeError(
                        f"xtb worker timed out after {limit:.0f} s; it will restart on the next request"
                    ) from None

                if line is None:
                    rc = proc.poll()
                    self._kill_worker()
                    raise RuntimeError(
                        f"xtb worker exited unexpectedly (exit {rc}); it will restart on the next request"
                    )

                text = line.lstrip("\ufeff").strip()
                if not text:
                    continue
                try:
                    out = json.loads(text)
                except ValueError:
                    continue  # non-protocol chatter line
                if not isinstance(out, dict):
                    continue

                if req.get("op") == "eval":
                    self._worker_runs += 1
                    if self.WORKER_MAX_RUNS and self._worker_runs >= self.WORKER_MAX_RUNS:
                        self._close_worker()

                if not out.get("ok"):
                    raise RuntimeError(f"xtb failed: {out.get('error', 'unknown error')}")
                return out

    def run(self, model, symbols, positions, q, s, extra=(), read_charges=True):
        if not self.exe:
            raise RuntimeError("xtb CLI executable is not available")
        n = len(symbols)
        with tempfile.TemporaryDirectory(prefix="molastria-xtb-") as d:
            with open(os.path.join(d, "in.xyz"), "w", encoding="ascii") as f:
                f.write(xyz_block(symbols, positions))
            cmd = [self.exe, "in.xyz", *METHODS[model], "--chrg", str(int(q)), "--uhf", str(int(s) - 1), *extra]
            r = subprocess.run(cmd, cwd=d, capture_output=True, text=True, timeout=TIMEOUT, env=self.env(),
                               encoding="utf-8", errors="replace")
            out = r.stdout + r.stderr
            if r.returncode != 0 or "normal termination" not in out:
                tail = " ".join(ln.strip() for ln in out.strip().splitlines()[-4:])
                raise RuntimeError(f"xtb failed: {tail[-240:]}")
            files = {}
            for name in (("gradient", "charges") if read_charges else ("gradient",)):
                p = os.path.join(d, name)
                if os.path.exists(p):
                    with open(p, encoding="utf-8", errors="replace") as f:
                        files[name] = f.read()
            return out, files, n

    def _build_properties(self, out, files, n):
        props = parse_properties(out)
        if "charges" in files:
            ch = parse_charges(files["charges"], n)
            if ch:
                props["charges"] = [round(c, 4) for c in ch]
        props["xtb_version"] = self.version
        return props

    def _worker_eval(self, model, symbols, positions, q, s, need_properties=False, calculator_id=None):
        return self._worker_call({
            "op": "eval",
            "calculator_id": calculator_id,
            "model": model,
            "symbols": list(symbols),
            "positions": np.asarray(positions, float).tolist(),
            "charge": int(q),
            "spin": int(s),
            "need_properties": bool(need_properties),
        })

    def ef(self, model, capture_properties=False):
        last = None
        # A service request gets a fresh calculator. Reuse density only within that calculator.
        calculator_id = uuid.uuid4().hex

        def ef(symbols, positions, q, s):
            nonlocal last
            if self.use_worker(model):
                res = self._worker_eval(model, symbols, positions, q, s, need_properties=capture_properties,
                                        calculator_id=calculator_id)
                if capture_properties:
                    props = dict(res.get("properties") or {})
                    props["xtb_version"] = self.version
                    last = (model, tuple(symbols), np.array(positions, float), int(q), int(s), props)
                return float(res["energy_ev"]), np.asarray(res["forces_ev_a"], dtype=float)

            out, files, n = self.run(model, symbols, positions, q, s, ("--grad",), read_charges=capture_properties)
            if "gradient" not in files:
                raise RuntimeError("xtb wrote no gradient file")
            e, g = parse_gradient(files["gradient"], n)
            if capture_properties:
                last = (model, tuple(symbols), np.array(positions, float), int(q), int(s),
                        self._build_properties(out, files, n))
            return e * HARTREE_EV, -g * HARTREE_EV / BOHR_A

        def properties_for(symbols, positions, q, s):
            if not capture_properties or last is None:
                return None
            last_model, last_symbols, last_positions, last_q, last_s, props = last
            pos = np.asarray(positions, float)
            if (last_model != model or last_symbols != tuple(symbols) or last_q != int(q) or last_s != int(s)
                    or pos.shape != last_positions.shape or not np.allclose(pos, last_positions, atol=1e-6, rtol=0)):
                return None
            return dict(props)

        ef.properties_for = properties_for
        return ef

    def properties(self, model, symbols, positions, q, s):
        """Single-point extras for the result: gap, frontier orbitals, dipole, atomic charges."""
        if self.use_worker(model):
            res = self._worker_eval(model, symbols, positions, q, s, need_properties=True)
            props = dict(res.get("properties") or {})
            props["xtb_version"] = self.version
            return props
        out, files, n = self.run(model, symbols, positions, q, s)
        return self._build_properties(out, files, n)
