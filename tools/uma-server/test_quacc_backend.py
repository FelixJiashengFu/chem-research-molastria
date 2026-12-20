"""quacc_backend.py: the helpers with numpy only (surface energy, Miller families, schema trimming, batch cost, the
quiet stdout), and, when quacc is installed, its real EMT recipes on copper and the GFN2 recipes on water (tblite, or
the xtb program when tblite is missing and xtb is on PATH); quacc-psi4 through psi4_worker.py with a stub worker,
and for real when MOLASTRIA_PSI4_PYTHON names a conda environment with psi4 and quacc.

    python -X utf8 -m unittest tools/uma-server/test_quacc_backend.py -v
"""
import io
import os
import sys
import threading
import unittest

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import quacc_backend as qb  # noqa: E402

QUACC = bool(qb.quacc_version())


class Helpers(unittest.TestCase):
    def test_surface_energy(self):
        # a 2 x 3 Angstrom surface cell, slab 1 eV above four bulk atoms: (1 eV) / (2 * 6 A^2) = 1/12 eV/A^2
        gamma, area = qb.surface_energy(-3.0, 4, -1.0, [[2, 0, 0], [0, 3, 0], [0, 0, 20]])
        self.assertAlmostEqual(area, 6.0)
        self.assertAlmostEqual(gamma, qb.EV_A2_TO_J_M2 / 12)
        self.assertAlmostEqual(qb.EV_A2_TO_J_M2, 1.602176634e-19 / 1e-20, places=5)  # eV/A^2 -> J/m^2

    def test_miller(self):
        self.assertEqual(qb.canonical_miller((1, 0, -1)), [1, 1, 0])
        self.assertEqual(qb.canonical_miller((0, 0, 1)), [1, 0, 0])
        self.assertEqual(qb.miller_of({"slab_stats": {"miller_index": (1, 1, 1)}}), [1, 1, 1])
        self.assertIsNone(qb.miller_of({}))

    def test_cost(self):
        self.assertEqual(qb.flow_cost("quacc-gfn2", "relax_freq", 8), 24)
        self.assertEqual(qb.flow_cost("quacc-gfn2", "static", 3), 3)
        self.assertEqual(qb.flow_cost("quacc-psi4", "static", 4), 8)

    def test_trim(self):
        opt = {"results": {"energy": -1.5, "forces": [[0, 0, 0.03], [0.04, 0, 0]]}, "converged": True,
               "trajectory": [0, 1, 2, 3]}
        self.assertEqual(qb.trim_opt(opt), {"energy_ev": -1.5, "converged": True, "steps": 3, "fmax_ev_a": 0.04})
        freq = {"results": {"imag_vib_freqs": [-120.0], "vib_freqs": [1600.0, 3700.0], "n_imag": 1, "zpe": 0.33,
                            "enthalpy": -1.0, "entropy": 0.002, "gibbs_energy": -1.6},
                "parameters_thermo": {"temperature": 298.15, "sigma": 2, "spin_multiplicity": 1},
                "molecule_metadata": {"symmetry": {"point_group": "C2v"}}}
        t = qb.trim_freq(freq)
        self.assertEqual(t["frequencies_cm1"], [-120.0, 1600.0, 3700.0])  # imaginary ones negative, first
        self.assertEqual((t["n_imag"], t["symmetry_number"], t["point_group"], t["thermo_spin"]), (1, 2, "C2v", 1))
        self.assertEqual((t["h_ev"], t["s_ev_k"], t["g_ev"]), (-1.0, 0.002, -1.6))

    def test_quiet_threads(self):
        real = io.StringIO()
        q = qb._QuietThreads(real)
        q.write("seen\n")
        q.quiet.add(threading.get_ident())
        q.write("dropped\n")
        t = threading.Thread(target=lambda: q.write("other thread\n"))
        t.start()
        t.join()
        q.quiet.discard(threading.get_ident())
        self.assertEqual(real.getvalue(), "seen\nother thread\n")


class Budget:
    def check(self):
        pass

    def progress(self, *a):
        pass


@unittest.skipUnless(QUACC, "quacc is not installed (pip install quacc)")
class RealRecipes(unittest.TestCase):
    def test_emt_copper_slabs(self):
        r = qb.QuaccBackend().slabs("Cu", 1, Budget())
        self.assertAlmostEqual(r["a_angstrom"], 3.5895, places=3)  # ASE EMT copper, cell relaxed
        fam = {tuple(s["family"]): s["gamma_j_m2"] for s in r["slabs"]}
        self.assertEqual(set(fam), {(1, 1, 1), (1, 0, 0), (1, 1, 0)})
        self.assertLess(fam[(1, 1, 1)], fam[(1, 0, 0)])  # fcc: close-packed lowest, then (100), (110)
        self.assertLess(fam[(1, 0, 0)], fam[(1, 1, 0)])
        for s in r["slabs"]:
            self.assertTrue(0.5 < s["gamma_j_m2"] < 2.0, s)

    def test_gfn2_water(self):
        import xtb_backend as xb

        exe = xb.find_xtb()
        b = qb.QuaccBackend(xtb=xb.XtbBackend(exe) if exe else None)
        if not b.ready("quacc-gfn2"):
            self.skipTest("neither tblite nor the xtb program is installed")
        from ase.build import molecule

        w = molecule("H2O")
        r = b.flow("quacc-gfn2", [{"smiles": "O", "symbols": w.get_chemical_symbols(), "positions": w.get_positions(),
                                   "charge": 0, "spin": 1, "formula": "H2O"}], "relax_freq", {"fmax": 0.01}, Budget())
        row = r["items"][0]
        self.assertTrue(row["ok"], row)
        self.assertEqual(row["n_imag"], 0)
        self.assertEqual(len(row["frequencies_cm1"]), 3)
        # GFN2-xTB water: bend about 1540, stretches about 3640 / 3650 cm^-1 (tblite 0.5, xtb 6.7 agree within a few)
        self.assertAlmostEqual(row["frequencies_cm1"][0], 1539, delta=15)
        self.assertAlmostEqual(row["frequencies_cm1"][2], 3651, delta=25)
        self.assertEqual((row["point_group"], row["symmetry_number"]), ("C2v", 2))


STUB = """
import json, os, sys, time

pid_log = os.environ.get("MOLASTRIA_TEST_PID_LOG")
for raw in sys.stdin:
    line = raw.lstrip("\\ufeff").strip()
    if not line:
        continue
    req = json.loads(line)
    if pid_log:
        with open(pid_log, "a", encoding="utf-8") as lf:
            lf.write(f"{req.get('op')}:{os.getpid()}\\n")
    print("psi4 chatter that must not break the protocol", flush=True)
    if req["op"] == "version":
        print(json.dumps({"ok": True, "psi4": "1.11-stub", "quacc": "1.10.0"}), flush=True)
    elif req.get("method") == "slow":
        time.sleep(30)
    elif req.get("method") == "crash" or req.get("charge") == 77:
        os._exit(1)
    elif req.get("method") == "bad" or req.get("charge") == 99:
        print(json.dumps({"ok": False, "error": "PsiException: SCF did not converge"}), flush=True)
    else:
        n = len(req["symbols"])
        print(json.dumps({"ok": True, "energy_ev": -2000.0 - n + req["charge"], "symbols": req["symbols"],
                          "positions": req["positions"]}), flush=True)
"""


@unittest.skipUnless(QUACC, "quacc is not installed (pip install quacc)")
class Psi4Worker(unittest.TestCase):
    """quacc-psi4 through psi4_worker.py in another environment (a stub worker run by this Python)."""

    def setUp(self):
        import tempfile

        self.dir = tempfile.TemporaryDirectory()
        self.stub = os.path.join(self.dir.name, "stub_worker.py")
        self.pid_log = os.path.join(self.dir.name, "pids.log")
        with open(self.stub, "w", encoding="utf-8") as f:
            f.write(STUB)
        self.old, qb.QuaccBackend.WORKER = qb.QuaccBackend.WORKER, self.stub
        self._old_pid_env = os.environ.get("MOLASTRIA_TEST_PID_LOG")
        os.environ["MOLASTRIA_TEST_PID_LOG"] = self.pid_log
        self._backends = []

    def tearDown(self):
        for b in self._backends:
            b.close()
        qb.QuaccBackend.WORKER = self.old
        if self._old_pid_env is None:
            os.environ.pop("MOLASTRIA_TEST_PID_LOG", None)
        else:
            os.environ["MOLASTRIA_TEST_PID_LOG"] = self._old_pid_env
        self.dir.cleanup()

    def backend(self, python=None):
        b = qb.QuaccBackend(psi4_python=python if python is not None else sys.executable)
        self._backends.append(b)
        if b.psi4:
            self.skipTest("psi4 imports in this environment, so the worker road is not taken")
        return b

    def read_pid_log(self):
        if not os.path.exists(self.pid_log):
            return []
        with open(self.pid_log, encoding="utf-8") as f:
            return [tuple(line.strip().split(":", 1)) for line in f if line.strip()]

    def item(self, charge=0, spin=1):
        return {"smiles": "O", "symbols": ["O", "H", "H"], "positions": [[0, 0, 0], [0, 0, 0.96], [0.93, 0, -0.24]],
                "charge": charge, "spin": spin, "formula": "H2O"}

    def test_ready_and_batch(self):
        b = self.backend()
        self.assertTrue(b.ready("quacc-psi4"))
        r = b.flow("quacc-psi4", [self.item()], "static", {"method": "hf", "basis": "sto-3g"}, Budget())
        self.assertEqual(r["engine"], "Psi4 1.11-stub hf/sto-3g (quacc.recipes.psi4)")
        row = r["items"][0]
        self.assertTrue(row["ok"], row)
        self.assertEqual(row["energy_ev"], -2003.0)
        self.assertTrue(row["xyz"].startswith("3\n"))

    def test_persistent_eight_molecule_batch(self):
        b = self.backend()
        startup_pid = str(b._psi4_proc.pid)
        progress = []

        class TrackBudget(Budget):
            def progress(self, *a):
                progress.append(a)

        items = [self.item(charge=i % 2) for i in range(qb.MAX_ITEMS)]
        r1 = b.flow("quacc-psi4", items, "static", {"method": "hf", "basis": "sto-3g"}, TrackBudget())
        self.assertEqual(r1["n_ok"], qb.MAX_ITEMS)
        self.assertEqual(len(progress), qb.MAX_ITEMS + 1)

        r2 = b.flow("quacc-psi4", items[:2], "static", {"method": "pbe0", "basis": "def2-svp"}, Budget())
        self.assertEqual(r2["n_ok"], 2)

        events = self.read_pid_log()
        self.assertEqual(len(events), 1 + qb.MAX_ITEMS + 2)
        self.assertEqual(events[0], ("version", startup_pid))
        self.assertEqual({pid for _op, pid in events}, {startup_pid})
        self.assertEqual(str(b._psi4_proc.pid), startup_pid)

    def test_failure_is_one_row(self):
        r = self.backend().flow("quacc-psi4", [self.item(), self.item()], "static", {"method": "bad", "basis": "sto-3g"},
                                Budget())
        self.assertEqual(r["n_ok"], 0)
        self.assertIn("SCF did not converge", r["items"][0]["error"])

    def test_error_row_keeps_worker_alive(self):
        b = self.backend()
        pid0 = str(b._psi4_proc.pid)
        items = [self.item(charge=0), self.item(charge=99), self.item(charge=1)]
        r = b.flow("quacc-psi4", items, "static", {"method": "hf", "basis": "sto-3g"}, Budget())
        self.assertEqual(r["n_ok"], 2)
        self.assertTrue(r["items"][0]["ok"])
        self.assertFalse(r["items"][1]["ok"])
        self.assertIn("SCF did not converge", r["items"][1]["error"])
        self.assertTrue(r["items"][2]["ok"])
        self.assertEqual(r["items"][2]["energy_ev"], -2002.0)
        events = self.read_pid_log()
        self.assertEqual({pid for _op, pid in events}, {pid0})

    def test_time_limit(self):
        import chemjobs as cj

        b = self.backend()
        pid1 = b._psi4_proc.pid
        with self.assertRaises(cj.JobTimeout):
            b.flow("quacc-psi4", [self.item()], "static", {"method": "slow", "basis": "sto-3g"}, cj.Budget(limit=2))
        self.assertIsNone(b._psi4_proc)
        # Next job spawns a fresh worker and succeeds
        r = b.flow("quacc-psi4", [self.item()], "static", {"method": "hf", "basis": "sto-3g"}, Budget())
        self.assertEqual(r["n_ok"], 1)
        self.assertIsNotNone(b._psi4_proc)
        self.assertNotEqual(b._psi4_proc.pid, pid1)

    def test_crash_mid_batch_marks_row_and_respawns(self):
        b = self.backend()
        pid1 = str(b._psi4_proc.pid)
        items = [self.item(charge=0), self.item(charge=77), self.item(charge=1)]
        r = b.flow("quacc-psi4", items, "static", {"method": "hf", "basis": "sto-3g"}, Budget())
        self.assertEqual(r["n_ok"], 2)
        self.assertTrue(r["items"][0]["ok"])
        self.assertFalse(r["items"][1]["ok"])
        self.assertIn("exited unexpectedly", r["items"][1]["error"])
        self.assertTrue(r["items"][2]["ok"])
        self.assertEqual(r["items"][2]["energy_ev"], -2002.0)
        pid2 = str(b._psi4_proc.pid)
        self.assertNotEqual(pid2, pid1)
        events = self.read_pid_log()
        self.assertEqual(events[-1], ("static", pid2))

    def test_broken_pipe_respawns_on_next_request(self):
        b = self.backend()
        pid1 = b._psi4_proc.pid
        # Close stdin to simulate a broken pipe on the next write
        b._psi4_proc.stdin.close()
        r = b.flow("quacc-psi4", [self.item(), self.item()], "static", {"method": "hf", "basis": "sto-3g"}, Budget())
        self.assertFalse(r["items"][0]["ok"])
        self.assertTrue(r["items"][1]["ok"])
        self.assertIsNotNone(b._psi4_proc)
        self.assertNotEqual(b._psi4_proc.pid, pid1)

    def test_worker_recycle_after_max_runs(self):
        b = self.backend()
        b.WORKER_MAX_RUNS = 2
        pid1 = str(b._psi4_proc.pid)
        r = b.flow("quacc-psi4", [self.item(), self.item(), self.item()], "static",
                   {"method": "hf", "basis": "sto-3g"}, Budget())
        self.assertEqual(r["n_ok"], 3)
        static_pids = [pid for op, pid in self.read_pid_log() if op == "static"]
        self.assertEqual(static_pids[:2], [pid1, pid1])
        self.assertNotEqual(static_pids[2], pid1)

    def test_missing_environment_stays_off(self):
        b = self.backend(os.path.join(self.dir.name, "no-such-python.exe"))
        self.assertFalse(b.ready("quacc-psi4"))
        self.assertTrue(b.psi4_error)

    def test_real_psi4_worker_protocol_and_state_reset(self):
        """Run the real psi4_worker.py with fake psi4/quacc modules to verify single import, stdout redirection,
        per-molecule state reset, scratch updates, cwd restoration, and temp dir cleanup."""
        import json
        import subprocess

        fake_pkg = os.path.join(self.dir.name, "fake_site")
        os.makedirs(os.path.join(fake_pkg, "quacc", "recipes", "psi4"), exist_ok=True)
        os.makedirs(os.path.join(fake_pkg, "ase", "calculators"), exist_ok=True)
        trace_file = os.path.join(self.dir.name, "trace.jsonl")

        with open(os.path.join(fake_pkg, "psi4.py"), "w", encoding="utf-8") as f:
            f.write(f"""
import json, os

__version__ = "1.9-fake"
TRACE = {trace_file!r}

def _log(event, **kw):
    with open(TRACE, "a", encoding="utf-8") as fh:
        fh.write(json.dumps({{"event": event, "pid": os.getpid(), **kw}}) + "\\n")

_log("import_psi4")
print("noisy psi4 import banner on stdout")

class _IOManager:
    def set_default_path(self, path):
        _log("set_default_path", path=path, env_scratch=os.environ.get("PSI_SCRATCH"))

class _Core:
    class IOManager:
        _inst = _IOManager()
        @classmethod
        def shared_object(cls):
            return cls._inst
    def clean(self):
        _log("clean", cwd=os.getcwd())
    def clean_options(self):
        _log("clean_options")
    def clean_variables(self):
        _log("clean_variables")
    def close_outfile(self):
        _log("close_outfile")

core = _Core()

def set_num_threads(n):
    _log("set_num_threads", n=n)
""")
        with open(os.path.join(fake_pkg, "ase", "__init__.py"), "w", encoding="utf-8") as f:
            f.write("""
class Atoms:
    def __init__(self, symbols, positions):
        self._symbols = list(symbols)
        self._positions = [list(p) for p in positions]
    def get_chemical_symbols(self):
        return list(self._symbols)
    def get_positions(self):
        class _Arr:
            def __init__(self, data):
                self._data = data
            def tolist(self):
                return self._data
        return _Arr(self._positions)
""")
        with open(os.path.join(fake_pkg, "ase", "calculators", "__init__.py"), "w", encoding="utf-8") as f:
            f.write("")
        with open(os.path.join(fake_pkg, "ase", "calculators", "psi4.py"), "w", encoding="utf-8") as f:
            f.write("""
class Psi4:
    def calculate(self, *args, **kwargs):
        return None
""")
        with open(os.path.join(fake_pkg, "quacc", "__init__.py"), "w", encoding="utf-8") as f:
            f.write("""
from contextlib import contextmanager
__version__ = "1.10.0-fake"

@contextmanager
def change_settings(_cfg):
    yield
""")
        with open(os.path.join(fake_pkg, "quacc", "recipes", "__init__.py"), "w", encoding="utf-8") as f:
            f.write("")
        with open(os.path.join(fake_pkg, "quacc", "recipes", "psi4", "__init__.py"), "w", encoding="utf-8") as f:
            f.write("")
        with open(os.path.join(fake_pkg, "quacc", "recipes", "psi4", "core.py"), "w", encoding="utf-8") as f:
            f.write("""
import os, psi4
from ase.calculators.psi4 import Psi4

def static_job(atoms, charge=0, spin_multiplicity=1, method="hf", basis="sto-3g", mem="4GB", num_threads=4):
    print("noisy quacc stdout that must go to stderr")
    with open("timer.dat", "w", encoding="utf-8") as tf:
        tf.write("timer\\n")
    Psi4().calculate()
    psi4._log("static_job", cwd=os.getcwd(), charge=charge, spin=spin_multiplicity, method=method, basis=basis)
    if method == "fail":
        raise RuntimeError("SCF did not converge")
    return {"atoms": atoms, "results": {"energy": -100.0 - charge - 0.1 * spin_multiplicity}}
""")

        worker_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "psi4_worker.py")
        work_cwd = os.path.join(self.dir.name, "worker_cwd")
        os.makedirs(work_cwd, exist_ok=True)
        env = dict(os.environ, PYTHONPATH=fake_pkg, PYTHONUTF8="1")
        proc = subprocess.Popen([sys.executable, "-X", "utf8", "-u", worker_path], stdin=subprocess.PIPE,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=work_cwd, env=env,
                                text=True, encoding="utf-8", bufsize=1)
        try:
            reqs = [
                {"op": "version"},
                {"op": "static", "symbols": ["O", "H", "H"], "positions": [[0, 0, 0], [0, 0, 1], [1, 0, 0]],
                 "charge": 0, "spin": 1, "method": "hf", "basis": "sto-3g", "threads": 2},
                {"op": "static", "symbols": ["O", "H", "H"], "positions": [[0, 0, 0], [0, 0, 1], [1, 0, 0]],
                 "charge": 1, "spin": 2, "method": "fail", "basis": "def2-svp", "threads": 2},
                {"op": "static", "symbols": ["O", "H", "H"], "positions": [[0, 0, 0], [0, 0, 1], [1, 0, 0]],
                 "charge": -1, "spin": 2, "method": "pbe0", "basis": "6-31g*", "threads": 2},
            ]
            replies = []
            for req in reqs:
                proc.stdin.write(json.dumps(req) + "\n")
                proc.stdin.flush()
                replies.append(json.loads(proc.stdout.readline()))
            proc.stdin.close()
            proc.wait(timeout=5)
            stderr_text = proc.stderr.read()
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait(timeout=5)
            proc.stdout.close()
            proc.stderr.close()

        self.assertEqual(proc.returncode, 0)
        self.assertEqual(replies[0], {"ok": True, "psi4": "1.9-fake", "quacc": "1.10.0-fake"})
        self.assertTrue(replies[1]["ok"])
        self.assertAlmostEqual(replies[1]["energy_ev"], -100.1)
        self.assertFalse(replies[2]["ok"])
        self.assertIn("SCF did not converge", replies[2]["error"])
        self.assertTrue(replies[3]["ok"])
        self.assertAlmostEqual(replies[3]["energy_ev"], -99.2)
        self.assertIn("noisy psi4 import banner on stdout", stderr_text)
        self.assertIn("noisy quacc stdout that must go to stderr", stderr_text)
        self.assertFalse(os.path.exists(os.path.join(work_cwd, "timer.dat")))

        with open(trace_file, encoding="utf-8") as fh:
            events = [json.loads(line) for line in fh if line.strip()]
        self.assertEqual(sum(1 for e in events if e["event"] == "import_psi4"), 1)
        self.assertEqual(len({e["pid"] for e in events}), 1)
        scratch_paths = [e["path"] for e in events if e["event"] == "set_default_path"]
        self.assertEqual(len(scratch_paths), 3)
        self.assertEqual(len(set(scratch_paths)), 3)  # unique scratch dir per molecule
        for e in events:
            if e["event"] == "set_default_path":
                self.assertEqual(e["env_scratch"], e["path"])
        for p in scratch_paths:
            self.assertFalse(os.path.exists(p), f"temp dir {p} was not cleaned up")
        self.assertEqual(sum(1 for e in events if e["event"] == "clean"), 3)
        self.assertEqual(sum(1 for e in events if e["event"] == "clean_options"), 3)
        self.assertEqual(sum(1 for e in events if e["event"] == "clean_variables"), 3)
        # close_outfile called both after Psi4.calculate() and in _reset_psi4_state()
        self.assertGreaterEqual(sum(1 for e in events if e["event"] == "close_outfile"), 6)


@unittest.skipUnless(QUACC and os.environ.get("MOLASTRIA_PSI4_PYTHON"), "set MOLASTRIA_PSI4_PYTHON to a conda env with psi4 + quacc")
class RealPsi4Worker(unittest.TestCase):
    def test_water_hf_sto3g(self):
        b = qb.QuaccBackend(psi4_python=os.environ["MOLASTRIA_PSI4_PYTHON"])
        try:
            self.assertTrue(b.ready("quacc-psi4"), b.psi4_error)
            pid0 = b._psi4_proc.pid
            it = {"smiles": "O", "symbols": ["O", "H", "H"],
                  "positions": [[0, 0, 0.1173], [0, 0.7572, -0.4692], [0, -0.7572, -0.4692]], "charge": 0, "spin": 1}
            it_cat = {"smiles": "[OH2+]", "symbols": ["O", "H", "H"],
                      "positions": [[0, 0, 0.1173], [0, 0.7572, -0.4692], [0, -0.7572, -0.4692]], "charge": 1, "spin": 2}
            r = b.flow("quacc-psi4", [it, it_cat], "static", {"method": "hf", "basis": "sto-3g"}, Budget())
            self.assertEqual(r["n_ok"], 2, r)
            row = r["items"][0]
            self.assertTrue(row["ok"], row)
            self.assertAlmostEqual(row["energy_ev"] / 27.211386, -74.96, delta=0.02)  # RHF/STO-3G water, about -74.96 Eh
            self.assertGreater(r["items"][1]["energy_ev"], row["energy_ev"])  # cation is higher in energy than neutral
            self.assertEqual(b._psi4_proc.pid, pid0)
            self.assertFalse(os.path.exists("timer.dat"))
        finally:
            b.close()


if __name__ == "__main__":
    unittest.main()
