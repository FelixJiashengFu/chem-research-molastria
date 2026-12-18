"""Bounded periodic jobs. Keep torch and ASE out of the long-lived API process."""
import json
import math
import os
from pathlib import Path
import queue
import re
import subprocess
import tempfile
import threading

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


def _worker_env():
    # Only the host sets paths. Keep credentials, CUDA, and user Python packages out of this child.
    env = {k: os.environ[k] for k in ("PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "HOME",
                                     "USERPROFILE", "APPDATA", "LOCALAPPDATA") if k in os.environ}
    env.update(CUDA_VISIBLE_DEVICES="", HF_HUB_OFFLINE="1", OMP_NUM_THREADS="2",
               OPENBLAS_NUM_THREADS="2", MKL_NUM_THREADS="2", NUMEXPR_NUM_THREADS="2")
    return env


def _worker_cmd(python):
    return [str(Path(python).absolute()), "-I", "-X", "utf8", str(WORKER)]


def _parse_reply(reply):
    if "input_error" in reply:
        raise ValueError(reply["input_error"])
    if "result" not in reply:
        raise RuntimeError("Materials calculation failed. Check the engine setup and structure.")
    return reply["result"]


class MaterialsBackend:
    """Persistent isolated JSON-lines worker for periodic crystal jobs; restarted if it dies or hangs."""

    def __init__(self, python, model_path="", idle_timeout=None):
        self.python = python
        self.model_path = str(Path(model_path).resolve()) if model_path else None
        self.idle_timeout = float(idle_timeout) if idle_timeout is not None and math.isfinite(idle_timeout) and idle_timeout > 0 else None
        self.proc = None
        self.lines = None
        self._workdir = None
        self._timer = None
        self._gen = 0
        self._lock = threading.Lock()
        self.fingerprints = {}

    def _cancel_timer_locked(self):
        timer, self._timer = self._timer, None
        if timer is not None:
            timer.cancel()

    def _arm_timer_locked(self):
        self._cancel_timer_locked()
        if self.idle_timeout is None or self.proc is None:
            return
        gen = self._gen
        timer = threading.Timer(self.idle_timeout, self._release_if_idle, args=(gen,))
        timer.daemon = True
        self._timer = timer
        timer.start()

    def _release_if_idle(self, gen):
        with self._lock:
            if self._gen != gen:
                return
            self._release_locked()

    def _start_locked(self):
        workdir = tempfile.TemporaryDirectory(prefix="molastria-crystal-")
        try:
            proc = subprocess.Popen(
                _worker_cmd(self.python),
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                env=_worker_env(), cwd=workdir.name, text=True, encoding="utf-8", bufsize=1,
            )
        except OSError:
            workdir.cleanup()
            raise RuntimeError("Materials worker did not return a result.") from None
        lines = queue.Queue()

        def read():
            try:
                for line in proc.stdout:
                    lines.put(line)
            except (OSError, ValueError):
                pass
            finally:
                lines.put(None)

        threading.Thread(target=read, daemon=True).start()
        self._workdir = workdir
        self.proc = proc
        self.lines = lines

    def _kill_locked(self):
        self._cancel_timer_locked()
        proc, self.proc, self.lines = self.proc, None, None
        workdir, self._workdir = self._workdir, None
        if proc is not None:
            try:
                proc.kill()
            except OSError:
                pass
            try:
                proc.wait(timeout=10)
            except (OSError, subprocess.TimeoutExpired):
                pass
            for stream in (proc.stdin, proc.stdout):
                if stream is not None:
                    try:
                        stream.close()
                    except OSError:
                        pass
        if workdir is not None:
            try:
                workdir.cleanup()
            except OSError:
                pass

    def _release_locked(self):
        self._cancel_timer_locked()
        proc, self.proc, self.lines = self.proc, None, None
        workdir, self._workdir = self._workdir, None
        if proc is not None:
            if proc.stdin is not None:
                try:
                    proc.stdin.close()
                except OSError:
                    pass
            try:
                proc.wait(timeout=12)
            except subprocess.TimeoutExpired:
                try:
                    proc.kill()
                except OSError:
                    pass
                try:
                    proc.wait(timeout=10)
                except (OSError, subprocess.TimeoutExpired):
                    pass
            if proc.stdout is not None:
                try:
                    proc.stdout.close()
                except OSError:
                    pass
        if workdir is not None:
            try:
                workdir.cleanup()
            except OSError:
                pass

    def release(self):
        """Close stdin for a clean worker exit, falling back to kill, and remove its temp directory."""
        with self._lock:
            self._gen += 1
            self._release_locked()

    close = release

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    def _call(self, payload, timeout):
        if not self.python or not math.isfinite(timeout) or timeout <= 0:
            raise RuntimeError("Materials worker is unavailable or out of time.")
        with self._lock:
            self._gen += 1
            self._cancel_timer_locked()
            if self.proc is None or self.proc.poll() is not None:
                if self.proc is not None or self._workdir is not None:
                    self._kill_locked()
                self._start_locked()
            try:
                self.proc.stdin.write(json.dumps({**payload, "checkpoint": self.model_path}) + "\n")
                self.proc.stdin.flush()
            except (OSError, ValueError):
                self._kill_locked()
                raise RuntimeError("Materials worker did not return a result.") from None
            try:
                line = self.lines.get(timeout=timeout)
            except queue.Empty:
                self._kill_locked()
                raise RuntimeError("Crystal calculation exceeded its time limit. Try a smaller cell or fewer steps.") from None
            if line is None:
                self._kill_locked()
                raise RuntimeError("Materials worker did not return a result.")
            try:
                reply = json.loads(line)
            except ValueError:
                self._kill_locked()
                raise RuntimeError("Materials worker did not return a result.") from None
            self._arm_timer_locked()
        return _parse_reply(reply)

    def probe(self, timeout=15):
        """Map installed models to content hashes without loading a network."""
        try:
            self.fingerprints = self._call({"op": "probe"}, timeout)
        except RuntimeError:
            self.fingerprints = {}
        return dict(self.fingerprints)

    def ready(self, model):
        return model in self.fingerprints

    def run(self, model, params, timeout):
        if model not in MODELS:
            raise ValueError("Unknown crystal model.")
        return self._call({"op": "run", "model": model, "params": validate_params(params)}, timeout)


def _request(python, model_path, payload, timeout):
    if not python or not math.isfinite(timeout) or timeout <= 0:
        raise RuntimeError("Materials worker is unavailable or out of time.")
    path = str(Path(model_path).resolve()) if model_path else None
    try:
        with tempfile.TemporaryDirectory(prefix="molastria-crystal-") as work:
            result = subprocess.run(
                _worker_cmd(python),
                input=json.dumps({**payload, "checkpoint": path}), env=_worker_env(), cwd=work,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout,
                encoding="utf-8", check=True,
            )
        reply = json.loads(result.stdout)
    except subprocess.TimeoutExpired:
        raise RuntimeError("Crystal calculation exceeded its time limit. Try a smaller cell or fewer steps.") from None
    except (OSError, subprocess.SubprocessError, ValueError):
        raise RuntimeError("Materials worker did not return a result.") from None
    return _parse_reply(reply)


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
