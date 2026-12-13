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


if __name__ == "__main__":
    unittest.main()
