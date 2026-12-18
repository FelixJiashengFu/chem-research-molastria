"""Tests and benchmark for bounded parallel lane startup with immediate worker activation."""
import json
import os
import secrets
import shutil
import socket
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import chemjobs as cj  # noqa: E402
import server  # noqa: E402


def _free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class _ToyFairBackend:
    def __init__(self, device="cpu"):
        self.device = device
        self.KEEP = 2

    def ef(self, model):
        return cj.toy_ef

    def periodic(self, model):
        return server.pb.toy_calculator(["Cu"])


class _ToyXtbBackend:
    version = "6.7.1-mock"

    def __init__(self, exe):
        self.exe = exe

    def ef(self, model, capture_properties=False):
        return cj.toy_ef

    def properties(self, model, symbols, positions, q, s):
        return {"homo_lumo_gap_ev": 5.0}


class _ToyOpenMMBackend:
    version = "8.1-mock"
    platform = "CPU"

    def __init__(self, platform=""):
        self.requested_platform = platform


class _ToyQuaccBackend:
    version = "0.10-mock"
    psi4_error = ""

    def __init__(self, xtb=None, psi4_python=""):
        self.xtb = xtb
        self.psi4_python = psi4_python

    def ready(self, model):
        return model in ("quacc-emt", "quacc-gfn2")


class _ToySubprocBackend:
    def __init__(self, python, info=None):
        self.python = python
        self.proc = None
        self.lines = None
        self.info = info or {"version": "mock", "device": "cpu"}


class ParallelStartupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="molastria-parallel-startup-")
        self.services = []

    def tearDown(self):
        for svc in self.services:
            svc.close()
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _track(self, svc):
        self.services.append(svc)
        return svc

    @staticmethod
    def _wait_until(pred, timeout=5.0, interval=0.02):
        deadline = time.perf_counter() + timeout
        while time.perf_counter() < deadline:
            if pred():
                return True
            time.sleep(interval)
        return pred()

    def test_fast_lane_executes_under_1s_while_slow_decimer_loads(self):
        """A 5-second delay in DecimerBackend must not stall jobs submitted to fast lanes (fair, xtb),
        and visitors rejected on the loading lane must not be locked out by the one-job-per-visitor limit."""
        decimer_started = threading.Event()
        decimer_release = threading.Event()

        def slow_decimer(python):
            decimer_started.set()
            decimer_release.wait(timeout=5.0)
            return _ToySubprocBackend(python)

        def fail_ani(_device):
            raise RuntimeError("torchani not installed")

        def fail_openmm(_platform):
            raise RuntimeError("openmm not installed")

        def fail_quacc(**_kw):
            raise RuntimeError("quacc not installed")

        cache_path = os.path.join(self.tmp, "fast-lane.json")
        key = secrets.token_hex(32)
        port = _free_port()

        with patch.object(server, "FairchemBackend", side_effect=lambda dev: _ToyFairBackend(dev)), \
             patch.object(server, "AniBackend", side_effect=fail_ani), \
             patch.object(server.ob, "OpenMMBackend", side_effect=fail_openmm), \
             patch.object(server.xb, "find_xtb", return_value="/usr/bin/xtb"), \
             patch.object(server.xb, "XtbBackend", side_effect=lambda exe: _ToyXtbBackend(exe)), \
             patch.object(server.qb, "QuaccBackend", side_effect=fail_quacc), \
             patch.object(server, "DecimerBackend", side_effect=slow_decimer), \
             patch.object(server.tj, "sella_version", return_value="2.3.0"), \
             patch.object(server.pb, "versions", return_value={}):
            svc = self._track(server.Service(
                "cpu", cache_path, fake=False,
                decimer_python="/fake/decimer-python",
                xtb="/usr/bin/xtb",
            ))
            httpd = server.ThreadingHTTPServer(("127.0.0.1", port), server.make_handler(svc, key))
            t_http = threading.Thread(target=httpd.serve_forever, daemon=True)
            t_http.start()

            def call(method, path, body=None):
                data = json.dumps(body).encode() if body is not None else None
                req = urllib.request.Request(
                    f"http://127.0.0.1:{port}{path}", data=data, method=method,
                    headers={"X-MolAstria-Key": key, "Content-Type": "application/json"},
                )
                try:
                    with urllib.request.urlopen(req, timeout=5) as r:
                        return r.status, json.loads(r.read())
                except urllib.error.HTTPError as e:
                    return e.code, json.loads(e.read())

            try:
                self.assertTrue(decimer_started.wait(timeout=3.0), "DecimerBackend did not start loading")
                self.assertTrue(
                    self._wait_until(lambda: svc.ready(server.UMA) and svc.ready("gfn2-xtb"), timeout=3.0),
                    "fast lanes fair and xtb did not become ready while decimer was loading",
                )

                # Check /health during partial startup: ready=True, loading=True, ok=False
                status, h = call("GET", "/health")
                self.assertEqual(status, 200)
                self.assertTrue(h["ready"])
                self.assertTrue(h["loading"])
                self.assertFalse(h["ok"])
                self.assertTrue(h["models"][server.UMA]["ready"])
                self.assertTrue(h["models"]["gfn2-xtb"]["ready"])
                self.assertFalse(h["models"]["decimer"]["ready"])
                self.assertFalse(h["models"]["mace-off23-small"]["ready"])

                # Every ready lane MUST already have a live worker thread consuming self.queues[lane]
                with svc.lock:
                    for lane in list(svc.backends):
                        self.assertIn(lane, svc.workers)
                        self.assertTrue(svc.workers[lane].is_alive(), f"worker for ready lane {lane} is not alive")

                visitor = "0123456789abcdef"

                # Submitting to the still-loading lane returns 503 "the model is still loading"
                st_dec, d_dec = call("POST", "/jobs", {"model": "decimer", "job": "ocsr", "who": visitor, "params": {"images": []}})
                self.assertEqual(st_dec, 503)
                self.assertEqual(d_dec["error"], "the model is still loading")

                # Submitting to an unconfigured lane while loading=True returns "<name> is not available on this computer"
                st_mace, d_mace = call("POST", "/jobs", {"model": "mace-off23-small", "job": "sp", "smiles": "C"})
                self.assertEqual(st_mace, 503)
                self.assertEqual(d_mace["error"], "MACE-OFF23 small is not available on this computer")

                # Submitting to a failed lane (ani-2x) while loading=True also returns "not available"
                self.assertTrue(self._wait_until(lambda: "ani" not in svc.loading_lanes, timeout=2.0))
                st_ani, d_ani = call("POST", "/jobs", {"model": "ani-2x", "job": "sp", "smiles": "C"})
                self.assertEqual(st_ani, 503)
                self.assertEqual(d_ani["error"], "ANI-2x is not available on this computer")

                # Visitor rejected on decimer is NOT locked out and completes a fast-lane job in < 1 second
                t0 = time.perf_counter()
                st_job, job = call("POST", "/jobs", {"model": server.UMA, "job": "sp", "smiles": "C", "who": visitor})
                self.assertEqual(st_job, 202, job)
                while job["status"] in ("queued", "running"):
                    self.assertLess(time.perf_counter() - t0, 1.0, "fast lane job stalled behind slow decimer lane")
                    time.sleep(0.01)
                    st_poll, job = call("GET", f"/jobs/{job['id']}")
                    self.assertEqual(st_poll, 200)
                elapsed = time.perf_counter() - t0
                self.assertEqual(job["status"], "done", job)
                self.assertLess(elapsed, 1.0, f"fast lane job took {elapsed:.3f}s")

                # Same check on xtb lane while decimer is still blocked
                t1 = time.perf_counter()
                st_xtb, xjob = call("POST", "/jobs", {"model": "gfn2-xtb", "job": "sp", "smiles": "O", "who": visitor})
                self.assertEqual(st_xtb, 202, xjob)
                while xjob["status"] in ("queued", "running"):
                    self.assertLess(time.perf_counter() - t1, 1.0, "xtb lane job stalled behind slow decimer lane")
                    time.sleep(0.01)
                    _, xjob = call("GET", f"/jobs/{xjob['id']}")
                self.assertEqual(xjob["status"], "done", xjob)
                self.assertLess(time.perf_counter() - t1, 1.0)

                # Release decimer -> full startup finishes, loading becomes False, ok becomes True
                decimer_release.set()
                self.assertTrue(self._wait_until(lambda: not svc.loading, timeout=3.0))
                st_h2, h2 = call("GET", "/health")
                self.assertEqual(st_h2, 200)
                self.assertFalse(h2["loading"])
                self.assertTrue(h2["ok"])
                self.assertTrue(h2["models"]["decimer"]["ready"])
                with svc.lock:
                    self.assertTrue(svc.workers["decimer"].is_alive())
            finally:
                decimer_release.set()
                httpd.shutdown()
                httpd.server_close()

    def test_metadata_probed_before_loaders_and_quacc_receives_xtb(self):
        """sella and phonopy flags must be populated before any lane loader runs or accepts jobs,
        and quacc must receive the loaded xtb backend instance after xtb activates."""
        events = []
        quacc_saw_xtb = {}
        quacc_release = threading.Event()
        quacc_started = threading.Event()

        def probe_sella():
            events.append("sella")
            return ""

        def probe_phonopy():
            events.append("phonopy")
            return {}

        def make_fair(dev):
            events.append("fair")
            return _ToyFairBackend(dev)

        def make_xtb(exe):
            events.append("xtb")
            return _ToyXtbBackend(exe)

        def make_quacc(xtb=None, psi4_python=""):
            quacc_saw_xtb["xtb"] = xtb
            quacc_saw_xtb["xtb_ready_before_quacc"] = svc.ready("gfn2-xtb")
            events.append("quacc")
            quacc_started.set()
            quacc_release.wait(timeout=3.0)
            return _ToyQuaccBackend(xtb=xtb, psi4_python=psi4_python)

        cache_path = os.path.join(self.tmp, "meta.json")
        with patch.object(server.tj, "sella_version", side_effect=probe_sella), \
             patch.object(server.pb, "versions", side_effect=probe_phonopy), \
             patch.object(server, "FairchemBackend", side_effect=make_fair), \
             patch.object(server, "AniBackend", side_effect=RuntimeError("no ani")), \
             patch.object(server.ob, "OpenMMBackend", side_effect=RuntimeError("no openmm")), \
             patch.object(server.xb, "find_xtb", return_value="/usr/bin/xtb"), \
             patch.object(server.xb, "XtbBackend", side_effect=make_xtb), \
             patch.object(server.qb, "QuaccBackend", side_effect=make_quacc):
            svc = self._track(server.Service("cpu", cache_path, fake=False, xtb="/usr/bin/xtb"))
            try:
                self.assertTrue(quacc_started.wait(timeout=3.0))
                self.assertTrue(self._wait_until(lambda: svc.ready(server.UMA), timeout=3.0))

                # Metadata probes ran before any lane loader
                self.assertEqual(events[:2], ["sella", "phonopy"])
                # xtb was already activated before quacc started, and quacc received the xtb instance
                self.assertIsInstance(quacc_saw_xtb["xtb"], _ToyXtbBackend)
                self.assertTrue(quacc_saw_xtb["xtb_ready_before_quacc"])

                # While quacc is still loading (self.loading == True), jobs_of() and submit()
                # already know sella and phonopy are missing
                self.assertTrue(svc.loading)
                self.assertNotIn("ts", svc.jobs_of(server.UMA))
                self.assertNotIn("phon", svc.jobs_of(server.UMA))
                st_ts, d_ts = svc.submit({"model": server.UMA, "job": "ts", "xyz": "2\n\nH 0 0 0\nH 0 0 0.74\n"})
                self.assertEqual(st_ts, 503)
                self.assertIn("sella", d_ts["error"])
                st_ph, d_ph = svc.submit({"model": server.UMA, "job": "phon", "params": {"preset": "Cu"}})
                self.assertEqual(st_ph, 503)
                self.assertIn("phonopy", d_ph["error"])
            finally:
                quacc_release.set()
                self._wait_until(lambda: not svc.loading, timeout=3.0)

    def test_resource_aware_grouping_and_bounded_subprocess_concurrency(self):
        """GPU group (fair, ani, openmm) must stay strictly sequential (max 1);
        subprocess group (mace, aimnet, molnextr, decimer) must overlap up to SUBPROCESS_WORKERS (2);
        deferred dbcata must load after self.loading=False and activate its worker."""
        mu = threading.Lock()
        gpu_active = [0]
        gpu_max = [0]
        sub_active = [0]
        sub_max = [0]
        dbcata_started = threading.Event()
        dbcata_release = threading.Event()

        def track_gpu(factory):
            def _make(*args, **kwargs):
                with mu:
                    gpu_active[0] += 1
                    gpu_max[0] = max(gpu_max[0], gpu_active[0])
                try:
                    time.sleep(0.08)
                    return factory(*args, **kwargs)
                finally:
                    with mu:
                        gpu_active[0] -= 1
            return _make

        def track_sub(name):
            def _make(python):
                with mu:
                    sub_active[0] += 1
                    sub_max[0] = max(sub_max[0], sub_active[0])
                try:
                    time.sleep(0.12)
                    return _ToySubprocBackend(python, info={"version": name})
                finally:
                    with mu:
                        sub_active[0] -= 1
            return _make

        def slow_dbcata(python, directory=""):
            dbcata_started.set()
            dbcata_release.wait(timeout=3.0)
            return _ToySubprocBackend(python, info={"dbcata": "mock", "checkpoint": "cp", "uma": "uma", "device": "cpu"})

        cache_path = os.path.join(self.tmp, "groups.json")
        with patch.object(server, "FairchemBackend", side_effect=track_gpu(lambda dev: _ToyFairBackend(dev))), \
             patch.object(server, "AniBackend", side_effect=track_gpu(lambda dev: _ToyFairBackend(dev))), \
             patch.object(server.ob, "OpenMMBackend", side_effect=track_gpu(lambda plat: _ToyOpenMMBackend(plat))), \
             patch.object(server.xb, "find_xtb", return_value=""), \
             patch.object(server.qb, "QuaccBackend", side_effect=RuntimeError("no quacc")), \
             patch.object(server, "MaceBackend", side_effect=track_sub("mace")), \
             patch.object(server, "AimnetBackend", side_effect=track_sub("aimnet")), \
             patch.object(server, "MolnextrBackend", side_effect=track_sub("molnextr")), \
             patch.object(server, "DecimerBackend", side_effect=track_sub("decimer")), \
             patch.object(server, "DbcataBackend", side_effect=slow_dbcata), \
             patch.object(server.tj, "sella_version", return_value=""), \
             patch.object(server.pb, "versions", return_value={}):
            svc = self._track(server.Service(
                "cpu", cache_path, fake=False,
                mace_python="/p/mace", aimnet_python="/p/aimnet",
                molnextr_python="/p/molnextr", decimer_python="/p/decimer",
                dbcata_python="/p/dbcata", dbcata_dir="/d/dbcata",
            ))
            try:
                self.assertTrue(self._wait_until(lambda: not svc.loading, timeout=5.0))
                self.assertEqual(gpu_max[0], 1, f"GPU group ran concurrently: max={gpu_max[0]}")
                self.assertEqual(sub_max[0], server.Service.SUBPROCESS_WORKERS,
                                 f"expected bounded subprocess concurrency {server.Service.SUBPROCESS_WORKERS}, got {sub_max[0]}")

                # Deferred dbcata starts after self.loading becomes False
                self.assertTrue(dbcata_started.wait(timeout=3.0))
                h = svc.health()
                self.assertTrue(h["ok"])
                self.assertFalse(h["loading"])
                self.assertFalse(h["models"]["dbcata"]["ready"])

                # Requesting dbcata while deferred load is in flight returns 503 "the model is still loading"
                st_db, d_db = svc.submit({"model": "dbcata", "job": "adsgen", "params": {}})
                self.assertEqual(st_db, 503)
                self.assertEqual(d_db["error"], "the model is still loading")

                # Once dbcata finishes, its worker activates and /health reports it ready
                dbcata_release.set()
                self.assertTrue(self._wait_until(lambda: svc.ready("dbcata"), timeout=3.0))
                with svc.lock:
                    self.assertTrue(svc.workers["dbcata"].is_alive())
                    self.assertNotIn("dbcata", svc.errors)
            finally:
                dbcata_release.set()

    def test_benchmark_serial_vs_bounded_parallel_startup(self):
        """Compare simulated serial startup against bounded parallel startup on mocked lane delays,
        confirming parallel speedup and near-zero fast-lane queue stall."""
        delays = {
            "fair": 0.10,
            "ani": 0.10,
            "openmm": 0.10,
            "xtb": 0.05,
            "quacc": 0.35,
            "mace": 0.15,
            "aimnet": 0.15,
            "molnextr": 0.15,
            "decimer": 0.40,
        }
        serial_expected = sum(delays.values())  # 1.55 s total if run serially

        def delayed(key, factory):
            def _make(*args, **kwargs):
                time.sleep(delays[key])
                return factory(*args, **kwargs)
            return _make

        cache_path = os.path.join(self.tmp, "bench.json")
        t_start = time.perf_counter()
        with patch.object(server, "FairchemBackend", side_effect=delayed("fair", lambda dev: _ToyFairBackend(dev))), \
             patch.object(server, "AniBackend", side_effect=delayed("ani", lambda dev: _ToyFairBackend(dev))), \
             patch.object(server.ob, "OpenMMBackend", side_effect=delayed("openmm", lambda plat: _ToyOpenMMBackend(plat))), \
             patch.object(server.xb, "find_xtb", return_value="/usr/bin/xtb"), \
             patch.object(server.xb, "XtbBackend", side_effect=delayed("xtb", lambda exe: _ToyXtbBackend(exe))), \
             patch.object(server.qb, "QuaccBackend", side_effect=delayed("quacc", lambda xtb=None, psi4_python="": _ToyQuaccBackend(xtb, psi4_python))), \
             patch.object(server, "MaceBackend", side_effect=delayed("mace", lambda p: _ToySubprocBackend(p))), \
             patch.object(server, "AimnetBackend", side_effect=delayed("aimnet", lambda p: _ToySubprocBackend(p))), \
             patch.object(server, "MolnextrBackend", side_effect=delayed("molnextr", lambda p: _ToySubprocBackend(p))), \
             patch.object(server, "DecimerBackend", side_effect=delayed("decimer", lambda p: _ToySubprocBackend(p))), \
             patch.object(server.tj, "sella_version", return_value=""), \
             patch.object(server.pb, "versions", return_value={}):
            svc = self._track(server.Service(
                "cpu", cache_path, fake=False,
                xtb="/usr/bin/xtb",
                mace_python="/p/mace", aimnet_python="/p/aimnet",
                molnextr_python="/p/molnextr", decimer_python="/p/decimer",
            ))

            # Wait for fast lane (xtb) to become ready while slow lanes are still loading
            self.assertTrue(self._wait_until(lambda: svc.ready("gfn2-xtb"), timeout=2.0, interval=0.005))
            submit_t = time.perf_counter()
            st, job = svc.submit({"model": "gfn2-xtb", "job": "sp", "smiles": "C"})
            self.assertEqual(st, 202, job)
            jid = job["id"]
            self.assertTrue(
                self._wait_until(lambda: svc.jobs[jid]["status"] == "done", timeout=2.0, interval=0.005),
                "fast lane job did not finish while slow lanes were loading",
            )
            with svc.lock:
                queue_wait = svc.jobs[jid]["started"] - svc.jobs[jid]["created"]
            still_loading_at_done = svc.loading

            # Wait for full startup to complete
            self.assertTrue(self._wait_until(lambda: not svc.loading, timeout=5.0, interval=0.01))
            parallel_total = time.perf_counter() - t_start

        # Serial startup would take sum(delays) = 1.55s and stall fast-lane queue for ~1.50s.
        # Bounded parallel startup overlaps GPU (0.30s), CPU (0.40s), and 2-worker subproc (~0.55s).
        self.assertTrue(still_loading_at_done, "fast lane should finish before slow lanes finish loading")
        self.assertLess(queue_wait, 0.25, f"unexpected queue wait on ready lane: {queue_wait:.3f}s")
        self.assertLess(parallel_total, serial_expected * 0.65,
                        f"parallel startup ({parallel_total:.3f}s) did not significantly beat serial ({serial_expected:.3f}s)")
        print(
            f"\n[benchmark] serial_sum={serial_expected:.3f}s  parallel_wall={parallel_total:.3f}s  "
            f"speedup={serial_expected / parallel_total:.2f}x  fast_lane_queue_wait={queue_wait * 1000:.1f}ms",
            flush=True,
        )

    def test_low_memory_serializes_subprocesses_and_sets_fair_keep(self):
        """In --low-memory mode, subprocess probes run with concurrency 1, fair.KEEP is set to 1,
        and materials activates with its own worker thread."""
        mu = threading.Lock()
        sub_active = [0]
        sub_max = [0]

        def track_sub(name):
            def _make(python):
                with mu:
                    sub_active[0] += 1
                    sub_max[0] = max(sub_max[0], sub_active[0])
                try:
                    time.sleep(0.05)
                    return _ToySubprocBackend(python, info={"version": name})
                finally:
                    with mu:
                        sub_active[0] -= 1
            return _make

        class _ToyMaterialsBackend:
            def __init__(self, python, mace_mp_model=""):
                self.python = python
                self.mace_mp_model = mace_mp_model
                self.fingerprints = {}
                self.proc = None

            def probe(self):
                self.fingerprints = {"crystal-emt": "f" * 64}
                return self.fingerprints

            def ready(self, model):
                return model in self.fingerprints

            def release(self):
                pass

            def close(self):
                pass

        cache_path = os.path.join(self.tmp, "lowmem.json")
        with patch.object(server, "FairchemBackend", side_effect=lambda dev: _ToyFairBackend(dev)), \
             patch.object(server, "AniBackend", side_effect=RuntimeError("no ani")), \
             patch.object(server.ob, "OpenMMBackend", side_effect=RuntimeError("no openmm")), \
             patch.object(server.xb, "find_xtb", return_value=""), \
             patch.object(server.qb, "QuaccBackend", side_effect=RuntimeError("no quacc")), \
             patch.object(server, "MaceBackend", side_effect=track_sub("mace")), \
             patch.object(server, "AimnetBackend", side_effect=track_sub("aimnet")), \
             patch.object(server.mb, "MaterialsBackend", _ToyMaterialsBackend), \
             patch.object(server.tj, "sella_version", return_value=""), \
             patch.object(server.pb, "versions", return_value={}):
            svc = self._track(server.Service(
                "cpu", cache_path, fake=False, low_memory=True,
                mace_python="/p/mace", aimnet_python="/p/aimnet",
                materials_python="/p/materials",
            ))
            self.assertTrue(self._wait_until(lambda: not svc.loading, timeout=5.0))
            self.assertEqual(sub_max[0], 1, f"low_memory mode ran subprocess probes concurrently: max={sub_max[0]}")
            with svc.lock:
                self.assertEqual(svc.backends["fair"].KEEP, 1)
                self.assertTrue(svc.workers["materials"].is_alive())
                self.assertTrue(svc.workers["fair"].is_alive())
                self.assertTrue(svc.workers["mace"].is_alive())
                self.assertTrue(svc.workers["aimnet"].is_alive())


if __name__ == "__main__":
    unittest.main()
