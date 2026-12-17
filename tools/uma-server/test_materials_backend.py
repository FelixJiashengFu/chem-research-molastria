"""python -X utf8 -m unittest tools/uma-server/test_materials_backend.py -v

The numerical tests need ASE, NumPy and SciPy. To exercise both real neural networks, also set
MOLASTRIA_MATERIALS_PYTHON and MOLASTRIA_MACE_MP_MODEL to the worker Python and the official local checkpoint.
"""
import hashlib
import importlib.util
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import materials_backend as mb  # noqa: E402
import materials_worker as worker  # noqa: E402

CU = """Copper, intentionally strained and displaced
1.0
3.70 0 0
0 3.70 0
0 0 3.70
Cu
4
Direct
0.01 0.01 0.01
0.5 0.5 0
0.5 0 0.5
0 0.5 0.5
"""
CIF = """data_copper
_cell_length_a 3.61
_cell_length_b 3.61
_cell_length_c 3.61
_cell_angle_alpha 90
_cell_angle_beta 90
_cell_angle_gamma 90
_symmetry_Int_Tables_number 225
loop_
_atom_site_type_symbol
_atom_site_fract_x
_atom_site_fract_y
_atom_site_fract_z
_atom_site_occupancy
Cu 0 0 0 1.0
"""
INPUT = {"format": "poscar", "structure": CU}


class Schema(unittest.TestCase):
    def test_limits(self):
        self.assertEqual(mb.validate_params(INPUT), dict(INPUT, relax="none", steps=40, fmax=0.05))
        for key, values in {
            "structure": (None, [], " \t", "x" * 32769, "\x00", "銅", "\x7f"),
            "format": ("xyz", "vasp", "CIF", None), "relax": ("CELL", True, "stress"),
            "steps": (True, "1", 1.1, 0, 101), "fmax": (False, float("nan"), float("inf"), 0.001, 1),
            "checkpoint": ("unexpected",),
        }.items():
            for v in values:
                with self.subTest(key=key, value=str(v)[:20]), self.assertRaises(ValueError):
                    mb.validate_params({**INPUT, key: v})
        with self.assertRaises(ValueError):
            mb.validate_params({"structure": CU})
        with self.assertRaises(ValueError):
            mb.run("other", INPUT, sys.executable, None, 10)
        self.assertEqual(mb.available("", ""), dict.fromkeys(mb.MODELS, False))

    def test_worker_time_and_errors(self):
        with patch.object(subprocess, "run", side_effect=subprocess.TimeoutExpired("private-path", 1)):
            with self.assertRaisesRegex(RuntimeError, "time limit"):
                mb.run("chgnet", INPUT, sys.executable, None, 1)
        with patch.object(subprocess, "run", side_effect=OSError("private-path")):
            self.assertEqual(mb.fingerprints(sys.executable, None), {})
            with self.assertRaises(RuntimeError) as failure:
                mb.run("crystal-emt", INPUT, sys.executable, None, 1)
            self.assertNotIn("private-path", str(failure.exception))

    def test_untrusted_weight_never_loaded(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "wrong.model"
            path.write_bytes(b"unrecognized")
            self.assertNotIn("mace-mp-small", worker.probe(path))
            with self.assertRaisesRegex(worker.CrystalError, "official"):
                worker.identity("mace-mp-small", path)


@unittest.skipUnless(importlib.util.find_spec("ase"), "requires ASE")
class Geometry(unittest.TestCase):
    def test_reject_unsafe_or_ambiguous_poscar(self):
        for variant in (CU.replace("\n4\n", "\n400000000\n"), CU.replace("\n4\n", "\n129\n"),
                        CU.replace("\nCu\n", "\nCu1000000000\n"), CU.replace("Direct", "Selective dynamics\nDirect"),
                        CU.replace("3.70 0 0", "0.1 0 0"), CU.replace("3.70 0 0", "NaN 0 0"),
                        CU.replace("3.70 0 0", "151 0 0"), CU.replace("0.01 0.01 0.01", "1.5 0.5 0"),
                        CU.replace("0.5 0 0.5", "0.1 0.1 0.1 F T T"), CU.replace("3.70 0 0", "0 3.70 0")):
            with self.subTest(structure=variant), self.assertRaises(worker.CrystalError):
                worker.parse_structure(dict(INPUT, structure=variant))

    def test_cif_symmetry_round_trip(self):
        result = worker.calculate("crystal-emt", dict(format="cif", structure=CIF), None)
        self.assertEqual(result["n_atoms"], 4)  # One site expanded by Fm-3m
        self.assertAlmostEqual(result["volume_a3"], 3.61 ** 3)
        self.assertLess(result["max_force_ev_a"], 1e-8)
        self.assertIsNone(result["converged"])
        self.assertEqual(result["initial_poscar"], result["final_poscar"])
        copy = worker.calculate("crystal-emt", dict(INPUT, structure=result["final_poscar"]), None)
        self.assertAlmostEqual(copy["energy_ev"], result["energy_ev"], places=10)

    def test_optional_pymatgen_labels(self):
        lines = CU.splitlines()
        labelled = "\n".join(lines[:8] + [line + " Cu" for line in lines[8:]])
        self.assertEqual(worker.parse_structure(dict(INPUT, structure=labelled)).get_chemical_symbols(), ["Cu"] * 4)
        with self.assertRaises(worker.CrystalError):
            worker.parse_structure(dict(INPUT, structure=labelled.replace(" Cu", " Au")))

    def test_reject_disorder_and_malformed_cif(self):
        for variant in (CIF.replace("0 1.0", "0 0.9"), CIF.replace("0 1.0", "0 ?"),
                        CIF + "Ni 0 0 0 1.0\n", CIF + CIF, CIF.replace("Cu", "C12345"),
                        CIF.replace("loop_", "_atom_site_occupancy 0.5\nloop_"), CIF.replace("3.61", "-3.61"),
                        CIF.replace("Cu 0 0 0", "Cu .123 .217 .313"),  # expands to 192 sites
                        CIF.replace("Cu 0 0 0", "Cu 0 0 0 0")):
            with self.subTest(structure=variant), self.assertRaises(worker.CrystalError):
                worker.parse_structure(dict(format="cif", structure=variant))

    def test_periodic_force_and_stress_by_finite_differences(self):
        from ase import units

        def energy(text):
            return worker.calculate("crystal-emt", dict(INPUT, structure=text), None)["energy_ev"]

        r = worker.calculate("crystal-emt", INPUT, None)
        # Perturb one Cartesian coordinate, then stretch the x lattice vector at fixed fractional sites.
        h = 1e-5
        displaced = [CU.replace("0.01 0.01 0.01", f"{0.01 + d / 3.70} 0.01 0.01") for d in (-h, h)]
        strained = [CU.replace("3.70 0 0", f"{3.70 * (1 + d)} 0 0") for d in (-h, h)]
        self.assertAlmostEqual(r["forces_ev_a"][0][0], (energy(displaced[0]) - energy(displaced[1])) / (2 * h), places=6)
        ds = (energy(strained[1]) - energy(strained[0])) / (2 * h * r["volume_a3"] * units.GPa)
        self.assertAlmostEqual(r["stress_gpa"][0][0], ds, places=5)
        self.assertAlmostEqual(r["pressure_gpa"], -sum(r["stress_gpa"][i][i] for i in range(3)) / 3)

    def test_relaxation_modes(self):
        for mode in ("positions", "cell"):
            r = worker.calculate("crystal-emt", dict(INPUT, relax=mode, steps=80, fmax=0.015), None)
            self.assertTrue(r["converged"])
            self.assertLessEqual(r["max_force_ev_a"], 0.015)
            self.assertLess(r["energy_ev"], r["history"][0]["energy_ev"])
            self.assertEqual(r["steps"] + 1, len(r["history"]))
            if mode == "positions":
                self.assertAlmostEqual(r["volume_a3"], 3.70 ** 3)
            else:
                self.assertLess(r["volume_a3"], 3.70 ** 3)
        clipped = worker.calculate("crystal-emt", dict(INPUT, relax="cell", steps=1), None)
        self.assertFalse(clipped["converged"])
        self.assertEqual(clipped["steps"], 1)

    def test_subprocess_provenance(self):
        model = "crystal-emt"
        result = mb.run(model, INPUT, sys.executable, None, 60)
        provenance = result["provenance"]
        self.assertEqual(provenance["fingerprint"], mb.fingerprints(sys.executable, None)[model])
        self.assertEqual(provenance["input_sha256"], hashlib.sha256(CU.encode()).hexdigest())
        self.assertEqual(provenance["params"], mb.validate_params(INPUT))
        self.assertIsNone(provenance["model_sha256"])
        self.assertIn("ase", provenance["versions"])
        self.assertEqual(result["steps"], 0)
        self.assertAlmostEqual(result["energy_ev"], 4 * result["energy_per_atom_ev"])
        self.assertNotIn(str(Path.home()), json.dumps(result, allow_nan=False))
        with self.assertRaisesRegex(ValueError, "EMT is limited"):
            mb.run(model, dict(INPUT, structure=CU.replace("\nCu\n", "\nSi\n")), sys.executable, None, 60)

    def test_persistent_worker_reuse_and_equivalence(self):
        oneshot_sp = mb.run("crystal-emt", INPUT, sys.executable, None, 60)
        oneshot_rel = mb.run("crystal-emt", dict(INPUT, relax="cell", steps=20, fmax=0.05), sys.executable, None, 60)
        with mb.MaterialsBackend(sys.executable) as backend:
            ids = backend.probe()
            self.assertIn("crystal-emt", ids)
            self.assertTrue(backend.ready("crystal-emt"))
            self.assertFalse(backend.ready("chgnet"))
            pid1 = backend.proc.pid
            workdir = backend._workdir.name
            self.assertTrue(os.path.isdir(workdir))

            sp1 = backend.run("crystal-emt", INPUT, 60)
            self.assertEqual(backend.proc.pid, pid1)
            rel1 = backend.run("crystal-emt", dict(INPUT, relax="cell", steps=20, fmax=0.05), 60)
            self.assertEqual(backend.proc.pid, pid1)
            sp2 = backend.run("crystal-emt", INPUT, 60)
            self.assertEqual(backend.proc.pid, pid1)

            # Exact numerical and provenance equivalence against the one-shot path.
            self.assertEqual(abs(sp1["energy_ev"] - oneshot_sp["energy_ev"]), 0.0)
            self.assertEqual(abs(sp2["energy_ev"] - oneshot_sp["energy_ev"]), 0.0)
            self.assertEqual(abs(rel1["energy_ev"] - oneshot_rel["energy_ev"]), 0.0)
            self.assertEqual(sp1["provenance"]["fingerprint"], ids["crystal-emt"])
            self.assertEqual(sp1["final_poscar"], oneshot_sp["final_poscar"])
            self.assertEqual(rel1["final_poscar"], oneshot_rel["final_poscar"])

            # Input validation error does not kill the persistent worker.
            with self.assertRaisesRegex(ValueError, "EMT is limited"):
                backend.run("crystal-emt", dict(INPUT, structure=CU.replace("\nCu\n", "\nSi\n")), 60)
            self.assertEqual(backend.proc.pid, pid1)
            sp3 = backend.run("crystal-emt", INPUT, 60)
            self.assertEqual(backend.proc.pid, pid1)
            self.assertEqual(abs(sp3["energy_ev"] - oneshot_sp["energy_ev"]), 0.0)

        self.assertIsNone(backend.proc)
        self.assertFalse(os.path.exists(workdir))

    def test_persistent_worker_timeout_crash_and_idle_release(self):
        import queue
        import time

        with mb.MaterialsBackend(sys.executable) as backend:
            ids = backend.probe()
            self.assertIn("crystal-emt", ids)
            proc1 = backend.proc
            workdir1 = backend._workdir.name

            # Simulate a job timeout: worker must be killed, temp dir removed, sanitized error raised.
            with patch.object(backend.lines, "get", side_effect=queue.Empty):
                with self.assertRaisesRegex(RuntimeError, "time limit") as cm:
                    backend.run("crystal-emt", INPUT, 1)
                self.assertNotIn(workdir1, str(cm.exception))
            self.assertIsNone(backend.proc)
            self.assertIsNotNone(proc1.poll())
            self.assertFalse(os.path.exists(workdir1))

            # Next job spawns a fresh worker automatically and succeeds.
            r = backend.run("crystal-emt", INPUT, 60)
            self.assertEqual(r["n_atoms"], 4)
            proc2 = backend.proc
            workdir2 = backend._workdir.name
            self.assertNotEqual(proc2.pid, proc1.pid)

            # Simulate a worker crash during a request (EOF on stdout).
            proc2.kill()
            proc2.wait(timeout=10)
            with patch.object(proc2, "poll", return_value=None):
                with self.assertRaisesRegex(RuntimeError, "did not return a result") as cm:
                    backend.run("crystal-emt", INPUT, 60)
                self.assertNotIn(workdir2, str(cm.exception))
            self.assertIsNone(backend.proc)
            self.assertFalse(os.path.exists(workdir2))

            # Next job recovers on a fresh worker.
            r2 = backend.run("crystal-emt", INPUT, 60)
            self.assertEqual(r2["energy_ev"], r["energy_ev"])
            self.assertNotEqual(backend.proc.pid, proc2.pid)

        # Idle timer automatically releases the worker and removes its temp directory.
        idle_backend = mb.MaterialsBackend(sys.executable, idle_timeout=0.15)
        try:
            self.assertIn("crystal-emt", idle_backend.probe())
            idle_proc = idle_backend.proc
            idle_workdir = idle_backend._workdir.name
            deadline = time.monotonic() + 5.0
            while (idle_backend.proc is not None or idle_proc.poll() is None or os.path.exists(idle_workdir)) and time.monotonic() < deadline:
                time.sleep(0.05)
            self.assertIsNone(idle_backend.proc)
            self.assertIsNotNone(idle_proc.poll())
            self.assertFalse(os.path.exists(idle_workdir))
        finally:
            idle_backend.close()

    def test_worker_identity_and_calculator_caching(self):
        from ase.build import bulk

        worker._IDENTITY_CACHE.clear()
        worker._NEURAL_CACHE.clear()
        worker._EMT_CALC = None

        # Verified identity is cached and returned as an isolated copy.
        with patch.object(worker, "_sha", wraps=worker._sha) as sha_spy:
            id1 = worker.identity("crystal-emt", None)
            id1["params"] = {"mutated": True}
            id2 = worker.identity("crystal-emt", None)
            self.assertEqual(sha_spy.call_count, 1)
            self.assertNotIn("params", id2)
            self.assertEqual(id1["fingerprint"], id2["fingerprint"])

        # EMT calculator is reused and reset between runs without polluting neural LRU cache.
        cu = bulk("Cu", "fcc", a=3.61, cubic=True)
        c1 = worker.calculator("crystal-emt", None, cu)
        c1.results = {"stale": 1.0}
        c2 = worker.calculator("crystal-emt", None, cu)
        self.assertIs(c1, c2)
        self.assertEqual(c2.results, {})
        self.assertEqual(len(worker._NEURAL_CACHE), 0)

        # Neural LRU cache evicts oldest beyond KEEP_NEURAL and resets results on hit.
        class DummyCalc:
            def __init__(self, tag):
                self.tag = tag
                self.results = {"stale": tag}
                self.atoms = "old"
                self.z_table = type("Z", (), {"zs": [29]})()

            def reset(self):
                self.results = {}
                self.atoms = None

        c_a, c_b, c_c = DummyCalc("a"), DummyCalc("b"), DummyCalc("c")
        worker._NEURAL_CACHE[("chgnet", None)] = c_a
        worker._NEURAL_CACHE[("mace-mp-small", "ckpt1")] = c_b
        got = worker.calculator("chgnet", None, cu)
        self.assertIs(got, c_a)
        self.assertEqual(got.results, {})
        self.assertIsNone(got.atoms)
        self.assertEqual(list(worker._NEURAL_CACHE.keys()), [("mace-mp-small", "ckpt1"), ("chgnet", None)])
        worker._NEURAL_CACHE.clear()


@unittest.skipUnless(os.environ.get("MOLASTRIA_MATERIALS_PYTHON") and os.environ.get("MOLASTRIA_MACE_MP_MODEL"),
                     "Set worker and checkpoint paths to test real ML potentials.")
class RealNetworks(unittest.TestCase):
    def test_both_networks(self):
        python, path = os.environ["MOLASTRIA_MATERIALS_PYTHON"], os.environ["MOLASTRIA_MACE_MP_MODEL"]
        ids = mb.fingerprints(python, path)
        for key, sha in [("chgnet", worker.CHGNET_SHA256), ("mace-mp-small", worker.MACE_SHA256)]:
            with self.subTest(model=key):
                r = mb.run(key, dict(INPUT, relax="cell", steps=2), python, path, 180)
                self.assertEqual(r["provenance"]["fingerprint"], ids[key])
                self.assertEqual(r["provenance"]["model_sha256"], sha)
                self.assertEqual(len(r["forces_ev_a"]), 4)
                self.assertEqual([len(row) for row in r["stress_gpa"]], [3, 3, 3])
                self.assertLess(r["energy_ev"], r["history"][0]["energy_ev"])
                self.assertTrue(math.isfinite(r["pressure_gpa"]))
                self.assertLess(r["pressure_gpa"], 0)


if __name__ == "__main__":
    unittest.main()
