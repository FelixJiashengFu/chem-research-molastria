"""xtb_backend.py: the parsers on xtb's own output (saved from xtb 6.7.1, GFN2-xTB, water), and, when an xtb executable
is found (PATH, MOLASTRIA_XTB or this Python environment), real runs through chemjobs: water's energy, an
optimisation and the force check against finite differences.

    python -X utf8 -m unittest tools/uma-server/test_xtb_backend.py -v
"""
import builtins
import os
import subprocess
import sys
import unittest
from unittest.mock import patch

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import xtb_backend as xb  # noqa: E402

GRADIENT = """$grad
  cycle =      1    SCF energy =    -5.07037589727   |dE/dxyz| =  0.007795
    0.00000000000000      0.00000000000000      0.22109795658059      O
    0.00000000000000      1.43052267633767     -0.88250210019775      H
    0.00000000000000     -1.43052267633767     -0.88250210019775      H
   6.9537069531119E-18   3.0173302666004E-16   8.1366557984418E-04
  -1.3520935915472D-17  -5.4664373992516E-03  -4.0683278992196E-04
   6.5672289623606E-18   5.4664373992513E-03  -4.0683278992221E-04
$end
"""
OUTPUT = """
         3        2.0000           -0.5139957             -13.9865
         4        2.0000           -0.4475014             -12.1771 (HOMO)
         5                          0.0924565               2.5159 (LUMO)
         6                          0.2920349               7.9467
         :: HOMO-LUMO gap             14.693003302697 eV    ::
molecular dipole:
                 x           y           z       tot (Debye)
 q only:        0.000       0.000      -0.622
   full:       -0.000       0.000      -0.891       2.266
molecular quadrupole (traceless):
                xx          xy          yy          xz          yz          zz
   full:       -1.247      -0.000       1.421       0.000      -0.000      -0.173
          | HOMO-LUMO GAP              14.693003302697 eV   |
"""
WATER = (["O", "H", "H"], [[0, 0, 0.117], [0, 0.757, -0.467], [0, -0.757, -0.467]])


class Parsers(unittest.TestCase):
    def test_gradient(self):
        e, g = xb.parse_gradient(GRADIENT, 3)
        self.assertAlmostEqual(e, -5.07037589727)
        self.assertEqual(g.shape, (3, 3))
        self.assertAlmostEqual(g[1, 1], -5.4664373992516e-3)
        self.assertAlmostEqual(g[1, 0], -1.3520935915472e-17)  # Fortran D exponent

    def test_last_cycle_wins(self):
        two = GRADIENT.replace("$end\n", "") + GRADIENT.replace("$grad\n", "").replace("-5.07037589727", "-5.1")
        self.assertAlmostEqual(xb.parse_gradient(two, 3)[0], -5.1)

    def test_bad_gradient(self):
        with self.assertRaises(ValueError):
            xb.parse_gradient("$grad\n$end\n", 3)
        with self.assertRaises(ValueError):
            xb.parse_gradient(GRADIENT, 4)

    def test_properties(self):
        p = xb.parse_properties(OUTPUT)
        self.assertEqual(p, {"gap_ev": 14.693003302697, "dipole_debye": 2.266, "homo_ev": -12.1771, "lumo_ev": 2.5159})
        self.assertEqual(xb.parse_properties("GFN-FF has no orbitals"), {})

    def test_charges_and_xyz(self):
        self.assertEqual(xb.parse_charges("  -0.56\n 0.28\n 0.28\n", 3), [-0.56, 0.28, 0.28])
        self.assertIsNone(xb.parse_charges("-0.56\n", 3))
        self.assertTrue(xb.xyz_block(*WATER).startswith("3\nMolAstria\nO 0.0000000000"))

    def test_methods(self):
        self.assertEqual(set(xb.METHODS), {"gfn2-xtb", "gfn2-xtb-alpb-water", "gfn1-xtb", "gfn-ff"})


class PropertyReuse(unittest.TestCase):
    TARGET = np.array([[0.0, 0.0, 0.15], [0.0, 0.80, -0.50], [0.0, -0.80, -0.50]])

    def _fake_subprocess_run(self, calls):
        def fake_run(cmd, cwd=None, **kwargs):
            if "--version" in cmd:
                return subprocess.CompletedProcess(cmd, 0, "xtb version 6.7.1\n", "")
            calls.append(list(cmd))
            import chemjobs as cj

            with open(os.path.join(cwd, "in.xyz"), encoding="ascii") as f:
                syms, pos = cj.parse_xyz(f.read())
            diff = pos - self.TARGET
            e_ev = 0.5 * 5.0 * float(np.sum(diff ** 2))
            f_ev_a = -5.0 * diff
            e_h = e_ev / xb.HARTREE_EV
            g_hb = -f_ev_a * xb.BOHR_A / xb.HARTREE_EV
            if "--grad" in cmd:
                lines = ["$grad", f"  cycle = 1  SCF energy = {e_h:.12f}  |dE/dxyz| = 0.001"]
                for s, p in zip(syms, pos / xb.BOHR_A):
                    lines.append(f"  {p[0]:.10f}  {p[1]:.10f}  {p[2]:.10f}  {s}")
                for g in g_hb:
                    lines.append(f"  {g[0]:.12E}  {g[1]:.12E}  {g[2]:.12E}")
                lines.append("$end\n")
                with open(os.path.join(cwd, "gradient"), "w", encoding="utf-8") as f:
                    f.write("\n".join(lines))
            # Write coordinates-dependent charges with >4 decimals to verify 4-decimal rounding & geometry parity
            q0 = -0.56126 + 0.01 * float(pos[0, 2])
            q1 = -0.5 * q0
            with open(os.path.join(cwd, "charges"), "w", encoding="utf-8") as f:
                f.write(f"{q0:.7f}\n{q1:.7f}\n{q1:.7f}\n")
            if "--gfnff" in cmd:
                out = "GFN-FF has no orbitals\nnormal termination of xtb\n"
            else:
                out = OUTPUT + "\nnormal termination of xtb\n"
            return subprocess.CompletedProcess(cmd, 0, out, "")

        return fake_run

    def _service_with_backend(self, backend):
        import server

        svc = object.__new__(server.Service)
        svc.fake = False
        svc.backends = {"xtb": backend}
        return svc

    def test_service_compute_sp_and_opt_reuse_properties_and_counts(self):
        import chemjobs as cj

        water_xyz = cj.xyz_text(*WATER)
        for model in ("gfn2-xtb", "gfn-ff"):
            with self.subTest(model=model):
                calls = []
                with patch("xtb_backend.subprocess.run", side_effect=self._fake_subprocess_run(calls)):
                    backend = xb.XtbBackend("/fake/xtb")
                    svc = self._service_with_backend(backend)

                    # sp: 1 subprocess instead of 2
                    calls.clear()
                    sp_spec = {"model": model, "job": "sp", "smiles": "", "source": "", "xyz": water_xyz,
                               "charge": 0, "spin": 1, "params": {}}
                    r_sp = svc.compute(sp_spec, cj.Budget(60))
                    self.assertEqual(len(calls), 1)
                    self.assertIn("--grad", calls[0])
                    sp_syms, sp_pos = cj.parse_xyz(r_sp["xyz"])
                    expected_sp = backend.properties(model, sp_syms, sp_pos, 0, 1)
                    self.assertEqual(r_sp["xtb"], expected_sp)
                    if model == "gfn2-xtb":
                        self.assertIn("gap_ev", r_sp["xtb"])
                        self.assertIn("dipole_debye", r_sp["xtb"])
                        self.assertIn("homo_ev", r_sp["xtb"])
                        self.assertIn("lumo_ev", r_sp["xtb"])
                    else:
                        self.assertNotIn("gap_ev", r_sp["xtb"])
                    self.assertEqual(r_sp["xtb"]["xtb_version"], "6.7.1")
                    self.assertEqual(len(r_sp["xtb"]["charges"]), 3)

                    # multi-step opt: N subprocesses instead of N + 1 (all --grad, zero extra properties call)
                    calls.clear()
                    opt_spec = {"model": model, "job": "opt", "smiles": "", "source": "", "xyz": water_xyz,
                                "charge": 0, "spin": 1, "params": {"fmax": 0.02}}
                    r_opt = svc.compute(opt_spec, cj.Budget(60))
                    self.assertTrue(r_opt["converged"])
                    self.assertGreater(r_opt["steps"], 0)
                    self.assertEqual(len(calls), r_opt["steps"] + 1)
                    self.assertTrue(all("--grad" in cmd for cmd in calls))
                    opt_syms, opt_pos = cj.parse_xyz(r_opt["xyz"])
                    expected_opt = backend.properties(model, opt_syms, opt_pos, 0, 1)
                    self.assertEqual(r_opt["xtb"], expected_opt)

    def test_properties_for_mismatches_and_service_fallback(self):
        import chemjobs as cj

        calls = []
        with patch("xtb_backend.subprocess.run", side_effect=self._fake_subprocess_run(calls)):
            backend = xb.XtbBackend("/fake/xtb")
            ef_plain = backend.ef("gfn2-xtb")
            ef_plain(*WATER, 0, 1)
            self.assertIsNone(ef_plain.properties_for(*WATER, 0, 1))

            ef_cap = backend.ef("gfn2-xtb", capture_properties=True)
            self.assertIsNone(ef_cap.properties_for(*WATER, 0, 1))  # before any ef call
            ef_cap(*WATER, 0, 1)

            # Within tolerance (1e-6) matches; outside tolerance or mismatched species returns None
            syms, pos = WATER[0], np.array(WATER[1], float)
            self.assertIsNotNone(ef_cap.properties_for(syms, pos + 1e-7, 0, 1))
            self.assertIsNone(ef_cap.properties_for(syms, pos + 1e-5, 0, 1))
            self.assertIsNone(ef_cap.properties_for(["O", "H", "F"], pos, 0, 1))
            self.assertIsNone(ef_cap.properties_for(syms, pos, 1, 1))
            self.assertIsNone(ef_cap.properties_for(syms, pos, 0, 3))
            self.assertIsNone(ef_cap.properties_for(syms, pos[:2], 0, 1))

            # Service.compute falls back to XtbBackend.properties if properties_for returns None
            svc = self._service_with_backend(backend)
            water_xyz = cj.xyz_text(*WATER)
            sp_spec = {"model": "gfn2-xtb", "job": "sp", "smiles": "", "source": "", "xyz": water_xyz,
                       "charge": 0, "spin": 1, "params": {}}
            orig_calc = svc.calculator

            def calc_without_hit(model, capture_properties=False):
                c = orig_calc(model, capture_properties=capture_properties)
                c.ef.properties_for = lambda *a: None
                return c

            calls.clear()
            with patch.object(svc, "calculator", side_effect=calc_without_hit):
                r_sp = svc.compute(sp_spec, cj.Budget(60))
            self.assertEqual(len(calls), 2)
            self.assertIn("--grad", calls[0])
            self.assertNotIn("--grad", calls[1])
            self.assertEqual(r_sp["xtb"]["xtb_version"], "6.7.1")

    def test_per_closure_isolation_on_shared_backend(self):
        calls = []
        with patch("xtb_backend.subprocess.run", side_effect=self._fake_subprocess_run(calls)):
            backend = xb.XtbBackend("/fake/xtb")
            ef1 = backend.ef("gfn2-xtb", capture_properties=True)
            ef2 = backend.ef("gfn-ff", capture_properties=True)
            pos1 = np.array(WATER[1], float)
            pos2 = pos1 + np.array([[0.0, 0.0, 0.2], [0.0, 0.0, 0.0], [0.0, 0.0, 0.0]])
            ef1(WATER[0], pos1, 0, 1)
            ef2(WATER[0], pos2, 0, 1)
            p1 = ef1.properties_for(WATER[0], pos1, 0, 1)
            p2 = ef2.properties_for(WATER[0], pos2, 0, 1)
            self.assertIn("gap_ev", p1)
            self.assertNotIn("gap_ev", p2)
            self.assertNotEqual(p1["charges"], p2["charges"])

    def test_quacc_calc_skips_reading_charges(self):
        import quacc_backend as qb

        calls = []
        charges_reads = []
        real_open = builtins.open

        def tracking_open(file, mode="r", *args, **kwargs):
            if "r" in mode and os.path.basename(str(file)) == "charges":
                charges_reads.append(str(file))
            return real_open(file, mode, *args, **kwargs)

        with patch("xtb_backend.subprocess.run", side_effect=self._fake_subprocess_run(calls)):
            backend = xb.XtbBackend("/fake/xtb")
            quacc = object.__new__(qb.QuaccBackend)
            quacc.toy_ef = None
            quacc.xtb = backend
            calc = quacc._calc(0, 1)
            with patch("builtins.open", side_effect=tracking_open):
                calc.ef(*WATER, 0, 1)
            self.assertEqual(charges_reads, [])
            self.assertIsNone(calc.ef.properties_for(*WATER, 0, 1))


EXE = xb.find_xtb()


@unittest.skipUnless(EXE, "no xtb executable")
class RealXtb(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.b = xb.XtbBackend(EXE)

    def test_water_energy(self):
        e, f = self.b.ef("gfn2-xtb")(*WATER, 0, 1)
        self.assertAlmostEqual(e / xb.HARTREE_EV, -5.0704, places=3)  # GFN2-xTB water near this geometry
        self.assertEqual(np.asarray(f).shape, (3, 3))
        self.assertLess(abs(np.asarray(f).sum(axis=0)).max(), 1e-6)  # no net force

    def test_forces_are_minus_gradient(self):
        ef = self.b.ef("gfn2-xtb")
        sym, pos = WATER[0], np.array(WATER[1], float)
        _, f = ef(sym, pos, 0, 1)
        h = 1e-3
        for i, k in ((1, 1), (0, 2)):
            p, m = pos.copy(), pos.copy()
            p[i, k] += h
            m[i, k] -= h
            num = -(ef(sym, p, 0, 1)[0] - ef(sym, m, 0, 1)[0]) / (2 * h)
            self.assertAlmostEqual(f[i][k], num, delta=2e-3)

    def test_methods_and_charges(self):
        energies = {m: self.b.ef(m)(*WATER, 0, 1)[0] for m in xb.METHODS}
        self.assertEqual(len({round(e, 3) for e in energies.values()}), 4)  # four different methods
        self.assertLess(energies["gfn2-xtb-alpb-water"], energies["gfn2-xtb"])  # solvation lowers the energy
        e_cation, _ = self.b.ef("gfn2-xtb")(*WATER, 1, 2)
        self.assertGreater(e_cation, energies["gfn2-xtb"])

    def test_optimisation_and_properties(self):
        import chemjobs as cj

        st = cj.Structure(*WATER, 0, 1, "water")
        r = cj.run_opt(st, cj.EFCalculator(self.b.ef("gfn2-xtb")), cj.Budget(120), "water GFN2-xTB")
        self.assertTrue(r["converged"])
        sym, pos = cj.parse_xyz(r["xyz"])
        oh = np.linalg.norm(pos[1] - pos[0])
        self.assertAlmostEqual(oh, 0.959, delta=0.01)  # GFN2-xTB O-H about 0.96 A
        p = self.b.properties("gfn2-xtb", sym, pos, 0, 1)
        self.assertGreater(p["gap_ev"], 10)
        self.assertAlmostEqual(sum(p["charges"]), 0, places=2)
        self.assertGreater(p["dipole_debye"], 1.5)
        self.assertNotIn("gap_ev", self.b.properties("gfn-ff", sym, pos, 0, 1))

    @classmethod
    def tearDownClass(cls):
        cls.b.close()


FAKE_WORKER_SCRIPT = r"""
import json, os, sys, time
import numpy as np

PROTO = sys.stdout
sys.stdout = sys.stderr
TARGET = np.array([[0.0, 0.0, 0.15], [0.0, 0.80, -0.50], [0.0, -0.80, -0.50]])

for line in sys.stdin:
    text = line.lstrip("\ufeff").strip()
    if not text:
        continue
    req = json.loads(text)
    op = req.get("op")
    if op == "version":
        PROTO.write(json.dumps({
            "ok": True,
            "api_version": "1.0.0",
            "libxtb": "/fake/libxtb.so",
            "models": ["gfn2-xtb", "gfn2-xtb-alpb-water", "gfn1-xtb", "gfn-ff"],
            "alpb_exact": True,
            "pid": os.getpid(),
        }) + "\n")
        PROTO.flush()
        continue
    if op == "eval":
        pos = np.asarray(req["positions"], float)
        if pos[0, 0] > 500:
            os._exit(2)  # simulate native segfault / abrupt crash
        if pos[0, 0] < -500:
            time.sleep(5.0)  # simulate hung SCF
        diff = pos - TARGET
        e_ev = 0.5 * 5.0 * float(np.sum(diff ** 2))
        f_ev_a = -5.0 * diff
        out = {"ok": True, "energy_ev": e_ev, "forces_ev_a": f_ev_a.tolist(), "pid": os.getpid()}
        if req.get("need_properties"):
            if req["model"] == "gfn-ff":
                out["properties"] = {}
            else:
                q0 = -0.56126 + 0.01 * float(pos[0, 2])
                q1 = -0.5 * q0
                out["properties"] = {
                    "charges": [round(q0, 4), round(q1, 4), round(q1, 4)],
                    "dipole_debye": 2.266,
                    "homo_ev": -12.1771,
                    "lumo_ev": 2.5159,
                    "gap_ev": 14.693003302697,
                }
        PROTO.write(json.dumps(out) + "\n")
        PROTO.flush()
        continue
    PROTO.write(json.dumps({"ok": False, "error": f"unknown op {op!r}"}) + "\n")
    PROTO.flush()
"""


class PersistentWorkerLifecycle(unittest.TestCase):
    def setUp(self):
        import tempfile

        self.tmp = tempfile.TemporaryDirectory(prefix="molastria-xtb-test-")
        self.worker_path = os.path.join(self.tmp.name, "fake_xtb_worker.py")
        with open(self.worker_path, "w", encoding="utf-8") as f:
            f.write(FAKE_WORKER_SCRIPT)
        self.backends = []

    def tearDown(self):
        for b in self.backends:
            b.close()
        self.tmp.cleanup()

    def _make_worker_backend(self, max_runs=10000):
        def fake_version(cmd, **kwargs):
            if "--version" in cmd:
                return subprocess.CompletedProcess(cmd, 0, "xtb version 6.7.1\n", "")
            raise AssertionError(f"unexpected CLI subprocess.run call: {cmd}")

        with patch.object(xb.XtbBackend, "WORKER", self.worker_path), \
             patch.object(xb.XtbBackend, "WORKER_MAX_RUNS", max_runs), \
             patch("xtb_backend.subprocess.run", side_effect=fake_version):
            b = xb.XtbBackend("/fake/xtb", xtb_python=sys.executable)
        b.WORKER = self.worker_path
        b.WORKER_MAX_RUNS = max_runs
        self.backends.append(b)
        return b

    def test_consecutive_ef_calls_reuse_worker_without_spawning(self):
        import chemjobs as cj

        b = self._make_worker_backend()
        self.assertTrue(b.has_worker)
        initial_pid = b._worker_proc.pid

        popen_calls = []
        real_popen = subprocess.Popen

        def spy_popen(*args, **kwargs):
            popen_calls.append(args)
            return real_popen(*args, **kwargs)

        with patch("xtb_backend.subprocess.Popen", side_effect=spy_popen), \
             patch("xtb_backend.subprocess.run", side_effect=AssertionError("CLI subprocess.run must not be called")):
            ef = b.ef("gfn2-xtb")
            for k in range(10):
                pos = np.array(WATER[1], float) + np.array([[0, 0, 0.005 * k], [0, 0, 0], [0, 0, 0]])
                e, f = ef(WATER[0], pos, 0, 1)
                self.assertTrue(np.isfinite(e))
                self.assertEqual(f.shape, (3, 3))
            # Multi-step optimization via chemjobs must also spawn zero subprocesses
            st = cj.Structure(*WATER, 0, 1, "water")
            r = cj.run_opt(st, cj.EFCalculator(b.ef("gfn2-xtb")), cj.Budget(60), "water")
            self.assertTrue(r["converged"])
            self.assertGreater(r["steps"], 0)

        self.assertEqual(popen_calls, [], "consecutive ef calls must reuse the existing worker without spawning")
        self.assertEqual(b._worker_proc.pid, initial_pid)

    def test_worker_properties_for_reuses_single_eval(self):
        import chemjobs as cj
        import server

        b = self._make_worker_backend()
        svc = object.__new__(server.Service)
        svc.fake = False
        svc.backends = {"xtb": b}
        water_xyz = cj.xyz_text(*WATER)

        with patch("xtb_backend.subprocess.run", side_effect=AssertionError("CLI subprocess.run must not be called")):
            sp_spec = {"model": "gfn2-xtb", "job": "sp", "smiles": "", "source": "", "xyz": water_xyz,
                       "charge": 0, "spin": 1, "params": {}}
            runs_before = b._worker_runs
            r_sp = svc.compute(sp_spec, cj.Budget(60))
            self.assertEqual(b._worker_runs - runs_before, 1)
            self.assertEqual(r_sp["xtb"]["xtb_version"], "6.7.1")
            self.assertIn("gap_ev", r_sp["xtb"])
            self.assertEqual(len(r_sp["xtb"]["charges"]), 3)

            opt_spec = {"model": "gfn2-xtb", "job": "opt", "smiles": "", "source": "", "xyz": water_xyz,
                        "charge": 0, "spin": 1, "params": {"fmax": 0.02}}
            runs_before = b._worker_runs
            r_opt = svc.compute(opt_spec, cj.Budget(60))
            self.assertTrue(r_opt["converged"])
            self.assertEqual(b._worker_runs - runs_before, r_opt["steps"] + 1)
            opt_syms, opt_pos = cj.parse_xyz(r_opt["xyz"])
            self.assertEqual(r_opt["xtb"], b.properties("gfn2-xtb", opt_syms, opt_pos, 0, 1))

    def test_worker_crash_returns_clean_error_and_restarts(self):
        b = self._make_worker_backend()
        pid_before = b._worker_proc.pid
        ef = b.ef("gfn2-xtb")
        crash_pos = np.array([[999.0, 0.0, 0.0], [0.0, 0.757, -0.467], [0.0, -0.757, -0.467]])
        with self.assertRaises(RuntimeError) as ctx:
            ef(WATER[0], crash_pos, 0, 1)
        self.assertIn("exited unexpectedly", str(ctx.exception))
        # Next valid call must automatically restart a clean worker and succeed
        e, f = ef(*WATER, 0, 1)
        self.assertTrue(np.isfinite(e))
        self.assertEqual(f.shape, (3, 3))
        self.assertNotEqual(b._worker_proc.pid, pid_before)

    def test_worker_timeout_kills_and_restarts(self):
        b = self._make_worker_backend()
        pid_before = b._worker_proc.pid
        ef = b.ef("gfn2-xtb")
        hang_pos = np.array([[-999.0, 0.0, 0.0], [0.0, 0.757, -0.467], [0.0, -0.757, -0.467]])
        with patch.object(xb, "TIMEOUT", 0.3):
            with self.assertRaises(RuntimeError) as ctx:
                ef(WATER[0], hang_pos, 0, 1)
        self.assertIn("timed out", str(ctx.exception))
        # Next valid call must automatically restart a clean worker and succeed
        e, _ = ef(*WATER, 0, 1)
        self.assertTrue(np.isfinite(e))
        self.assertNotEqual(b._worker_proc.pid, pid_before)

    def test_worker_recycles_after_max_runs(self):
        b = self._make_worker_backend(max_runs=3)
        pid_initial = b._worker_proc.pid
        ef = b.ef("gfn2-xtb")
        ef(*WATER, 0, 1)
        ef(*WATER, 0, 1)
        self.assertEqual(b._worker_proc.pid, pid_initial)
        ef(*WATER, 0, 1)  # 3rd eval triggers recycle
        self.assertIsNone(b._worker_proc)
        ef(*WATER, 0, 1)  # 4th eval spawns fresh worker
        self.assertIsNotNone(b._worker_proc)
        self.assertNotEqual(b._worker_proc.pid, pid_initial)

    def test_service_close_terminates_worker(self):
        import server

        b = self._make_worker_backend()
        proc = b._worker_proc
        self.assertIsNone(proc.poll())
        svc = object.__new__(server.Service)
        svc.backends = {"xtb": b}
        svc.save_lock = xb.threading.Lock()
        svc.cache_store = type("DummyStore", (), {"close": lambda self: None})()
        svc.close()
        self.assertIsNone(b._worker_proc)
        self.assertIsNotNone(proc.poll())

    def test_fallback_to_cli_when_libxtb_absent(self):
        def fake_version(cmd, **kwargs):
            return subprocess.CompletedProcess(cmd, 0, "xtb version 6.7.1\n", "")

        with patch("xtb_backend.find_libxtb", return_value=""), \
             patch("xtb_backend.subprocess.run", side_effect=fake_version):
            b = xb.XtbBackend("/fake/xtb")
        self.assertFalse(b.has_worker)
        self.assertFalse(b.use_worker("gfn2-xtb"))
        self.assertEqual(b.version, "6.7.1")

    def test_library_only_does_not_substitute_gbsa_for_alpb(self):
        import server

        backend = self._make_worker_backend()
        backend.exe = ""
        backend._worker_alpb_exact = False
        svc = object.__new__(server.Service)
        svc.fake = False
        svc.backends = {"xtb": backend}
        self.assertTrue(svc._ready_unlocked("gfn2-xtb"))
        self.assertFalse(svc._ready_unlocked("gfn2-xtb-alpb-water"))
        with self.assertRaisesRegex(RuntimeError, "CLI"):
            backend.ef("gfn2-xtb-alpb-water")(*WATER, 0, 1)
        self.assertEqual(backend._worker_runs, 0)
        backend.exe = "/fake/xtb"
        self.assertTrue(svc._ready_unlocked("gfn2-xtb-alpb-water"))
        self.assertFalse(backend.use_worker("gfn2-xtb-alpb-water"))

    def test_separate_calculators_do_not_share_scf_state(self):
        backend = self._make_worker_backend()
        a, b = backend.ef("gfn2-xtb"), backend.ef("gfn2-xtb")
        with patch.object(backend, "_worker_call", wraps=backend._worker_call) as call:
            for evaluate in (a, a, b):
                evaluate(*WATER, 0, 1)
        keys = [c.args[0]["calculator_id"] for c in call.call_args_list]
        self.assertEqual(keys[0], keys[1])
        self.assertNotEqual(keys[1], keys[2])

    def test_thread_safety_concurrent_ef_calls(self):
        import concurrent.futures

        b = self._make_worker_backend()
        ef = b.ef("gfn2-xtb")

        def eval_shifted(k):
            pos = np.array(WATER[1], float) + np.array([[0.0, 0.0, 0.01 * k], [0.0, 0.0, 0.0], [0.0, 0.0, 0.0]])
            e, f = ef(WATER[0], pos, 0, 1)
            return k, e, f

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(eval_shifted, range(16)))
        self.assertEqual(len(results), 16)
        for k, e, f in results:
            pos = np.array(WATER[1], float) + np.array([[0.0, 0.0, 0.01 * k], [0.0, 0.0, 0.0], [0.0, 0.0, 0.0]])
            expected_e = 0.5 * 5.0 * float(np.sum((pos - PropertyReuse.TARGET) ** 2))
            self.assertAlmostEqual(e, expected_e, places=8)
            self.assertEqual(f.shape, (3, 3))


LIBXTB = xb.find_libxtb(exe=EXE, xtb_python=os.environ.get("MOLASTRIA_XTB_PYTHON", ""))


@unittest.skipUnless(EXE and LIBXTB, "requires both xtb executable and libxtb library")
class RealXtbWorkerParity(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        xtb_py = os.environ.get("MOLASTRIA_XTB_PYTHON", "")
        cls.worker_backend = xb.XtbBackend(EXE, xtb_python=xtb_py)
        with patch("xtb_backend.find_libxtb", return_value=""):
            cls.cli_backend = xb.XtbBackend(EXE)

    @classmethod
    def tearDownClass(cls):
        cls.worker_backend.close()
        cls.cli_backend.close()

    def test_numerical_parity_all_four_models(self):
        self.assertTrue(self.worker_backend.has_worker)
        self.assertFalse(self.cli_backend.has_worker)
        for model in ("gfn2-xtb", "gfn2-xtb-alpb-water", "gfn1-xtb", "gfn-ff"):
            with self.subTest(model=model):
                ef_w = self.worker_backend.ef(model, capture_properties=True)
                ef_c = self.cli_backend.ef(model, capture_properties=True)
                e_w, f_w = ef_w(*WATER, 0, 1)
                e_c, f_c = ef_c(*WATER, 0, 1)
                self.assertAlmostEqual(e_w, e_c, delta=1e-5)
                self.assertTrue(np.allclose(f_w, f_c, atol=1e-5, rtol=0), f"force mismatch for {model}")

                p_w = ef_w.properties_for(*WATER, 0, 1)
                p_c = ef_c.properties_for(*WATER, 0, 1)
                self.assertEqual(set(p_w.keys()), set(p_c.keys()))
                self.assertEqual(p_w["xtb_version"], p_c["xtb_version"])
                if "charges" in p_c:
                    self.assertTrue(np.allclose(p_w["charges"], p_c["charges"], atol=1e-4))
                if "dipole_debye" in p_c:
                    self.assertAlmostEqual(p_w["dipole_debye"], p_c["dipole_debye"], delta=2e-3)
                for key in ("homo_ev", "lumo_ev", "gap_ev"):
                    if key in p_c:
                        self.assertAlmostEqual(p_w[key], p_c[key], delta=1e-3)

    def test_gfnff_rebuilds_topology_for_changed_connectivity(self):
        # Same atom list, different bonding. Both a scan and a new request must agree with a fresh CLI.
        ef = self.worker_backend.ef("gfn-ff")
        reference = self.cli_backend.ef("gfn-ff")
        for distance in (0.75, 3.5, 0.75):
            geometry = (["O", "O", "H", "H"], [[0, 0, 0], [1.48, 0, 0], [-0.3, distance, 0], [1.78, 0, distance]])
            expected_e, expected_f = reference(*geometry, 0, 1)
            e, f = ef(*geometry, 0, 1)
            self.assertAlmostEqual(e, expected_e, delta=1e-5)
            np.testing.assert_allclose(f, expected_f, atol=1e-5, rtol=0)
        self.assertTrue(self.worker_backend.has_worker)

    def test_open_shell_radical_parity(self):
        ef_w = self.worker_backend.ef("gfn2-xtb", capture_properties=True)
        ef_c = self.cli_backend.ef("gfn2-xtb", capture_properties=True)
        e_w, f_w = ef_w(*WATER, 1, 2)
        e_c, f_c = ef_c(*WATER, 1, 2)
        self.assertAlmostEqual(e_w, e_c, delta=1e-5)
        self.assertTrue(np.allclose(f_w, f_c, atol=1e-5, rtol=0))
        p_w = ef_w.properties_for(*WATER, 1, 2)
        p_c = ef_c.properties_for(*WATER, 1, 2)
        self.assertEqual(set(p_w.keys()), set(p_c.keys()))
        for key in ("homo_ev", "lumo_ev", "gap_ev"):
            self.assertAlmostEqual(p_w[key], p_c[key], delta=1e-3)

    def test_multistep_opt_zero_cli_spawns(self):
        import chemjobs as cj

        st = cj.Structure(*WATER, 0, 1, "water")
        with patch("xtb_backend.subprocess.run", side_effect=AssertionError("CLI subprocess.run must not be called")):
            r = cj.run_opt(st, cj.EFCalculator(self.worker_backend.ef("gfn2-xtb")), cj.Budget(120), "water GFN2-xTB")
        self.assertTrue(r["converged"])
        self.assertGreater(r["steps"], 0)


if __name__ == "__main__":
    unittest.main()
