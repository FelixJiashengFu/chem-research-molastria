"""decimer_backend.py (the pure part of the DECIMER lane) and decimer_worker.py's protocol, without TensorFlow.

    python -X utf8 -m unittest tools/uma-server/test_decimer_backend.py -v

The worker test puts stand-ins for tensorflow, DECIMER and decimer_segmentation on the path (they answer with fixed
SMILES, scores and boxes) and runs the real decimer_worker.py through server.DecimerBackend's JSON lines, so it checks
the protocol, the model-folder guard, the alpha flattening and the reading order, not the recognition: the real models
are checked on the owner's computer with decimer_selftest.py. It needs OpenCV and NumPy (skipped without them).
"""
import base64
import os
import struct
import subprocess
import sys
import tempfile
import textwrap
import unittest
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import decimer_backend as db  # noqa: E402
import ocsr_backend as ob  # noqa: E402

try:
    from rdkit import Chem
except ImportError:
    Chem = None
try:
    import cv2  # noqa: F401
    import numpy  # noqa: F401
    HAVE_CV = True
except ImportError:
    HAVE_CV = False


def png(w, h):
    raw = b"".join(b"\x00" + b"\xff" * (3 * w) for _ in range(h))
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)  # noqa: E731
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


b64 = lambda data: base64.b64encode(data).decode()  # noqa: E731


class Pure(unittest.TestCase):
    def test_limits_match_crops(self):
        self.assertEqual(db.PAGE_MAX_BYTES, ob.MAX_TOTAL)  # one page is as large as one job of crops
        self.assertEqual((db.PAGE_MAX_SIDE, db.PAGE_MIN_SIDE, db.MAX_SEGMENTS, db.DOCSEG_COST), (4000, 64, 24, 4))

    def test_check_page(self):
        data, fmt, w, h = db.check_page(b64(png(800, 1100)))
        self.assertEqual((fmt, w, h), ("png", 800, 1100))
        for bad, text in ((b64(png(40, 40)), "64 to 4000"), (b64(png(4001, 70)), "64 to 4000"), ("", "params.page"),
                          ("data:image/png;base64,AAAA", "params.page"), (b64(b"GIF89a" + b"\0" * 40), "PNG and JPEG"),
                          ("A" * ((db.PAGE_MAX_BYTES + 2) // 3 * 4 + 4), "params.page")):
            with self.assertRaises(ob.OcsrError) as e:
                db.check_page(bad)
            self.assertIn(text, str(e.exception))

    def test_summarize(self):
        it = db.summarize("CCO", [("C", 0.9), ("C", 0.8), ("O", 1.0)])
        self.assertTrue(it["ok"])
        self.assertAlmostEqual(it["confidence"], (0.9 * 0.8 * 1.0) ** (1 / 3), places=4)  # geometric mean
        self.assertEqual((it["min_confidence"], it["n_tokens"]), (0.8, 3))
        self.assertEqual(db.summarize("CCO", [])["confidence"], None)
        self.assertFalse(db.summarize("", [])["ok"])
        self.assertIn("too long", db.summarize("C" * (ob.MAX_SMILES + 1))["error"])
        self.assertEqual(db.summarize("C", [("C", float("nan")), ("C", 2.0), ("x", "bad")])["min_confidence"], 1.0)  # clamped, junk ignored

    @unittest.skipUnless(Chem, "RDKit is not installed")
    def test_finish_writes_molfile(self):
        it = db.finish(db.summarize("c1ccccc1O", [("c", 0.99)]), Chem)
        self.assertEqual((it["valid"], it["canonical"], it["formula"]), (True, "Oc1ccccc1", "C6H6O"))
        self.assertIn("M  END", it["molfile"])
        bad = db.finish(db.summarize("C1CC", [("C", 0.5)]), Chem)
        self.assertEqual((bad["valid"], bad["molfile"]), (False, ""))
        r_group = db.finish(db.summarize("*c1ccccc1", [("c", 0.9)]), Chem)
        self.assertEqual(r_group["r_groups"], 1)

    def test_boxes(self):
        self.assertEqual(db.box_fraction((100, 50, 300, 250), 500, 1000), {"x": 0.1, "y": 0.1, "w": 0.4, "h": 0.2})
        self.assertEqual(db.box_fraction((300, 250, 100, 50), 500, 1000), {"x": 0.1, "y": 0.1, "w": 0.4, "h": 0.2})  # any corner order
        self.assertEqual(db.box_fraction((-20, -20, 200, 900), 500, 1000), {"x": 0.0, "y": 0.0, "w": 1.0, "h": 0.2})  # clipped
        self.assertIsNone(db.box_fraction((0, 0, 5, 300), 500, 1000))  # a stray line
        self.assertIsNone(db.box_fraction(("a", 0, 1, 1), 500, 1000))

    def test_reading_order_and_limit(self):
        # two rows: the right structure of the top row is a little higher, it still reads after the left one
        raw = [(600, 50, 800, 250), (100, 300, 300, 480), (120, 40, 320, 240), (620, 320, 790, 470)]
        kept, dropped = db.page_items(raw, 500, 1000)
        self.assertEqual([i for i, _ in kept], [2, 1, 0, 3])
        self.assertEqual(dropped, 0)
        many = [(10 + 30 * k, 10, 30 + 30 * k, 40) for k in range(30)] + [(0, 0, 2, 2)]
        kept, dropped = db.page_items(many, 100, 1000)
        self.assertEqual((len(kept), dropped), (db.MAX_SEGMENTS, 30 - db.MAX_SEGMENTS + 1))

    def test_pseudo_atoms(self):
        # what DECIMER 2.8.1 wrote for 4-acetylphenyl-<label>, drawn by RDKit with each label
        cases = {"CC(=O)C1=CC=C(C=C1)[At]": ("CC(=O)C1=CC=C(C=C1)*", ["Ar"]),
                 "CC(=O)C1=CC=C(C=C1)[R19a]": ("CC(=O)C1=CC=C(C=C1)*", ["R"]),
                 "CC(=O)C1=CC=C(C=C1)[R1]": ("CC(=O)C1=CC=C(C=C1)[1*]", ["R1"]),
                 "CC(=O)C1=CC=C(C=C1)[X]": ("CC(=O)C1=CC=C(C=C1)*", ["X"]),
                 "[R2]C1=CC=CC=C1[Ar]": ("[2*]C1=CC=CC=C1*", ["R2", "Ar"]),
                 "CC(=O)C1=CC=C(C=C1)Br": ("CC(=O)C1=CC=C(C=C1)Br", [])}
        for raw, want in cases.items():
            self.assertEqual(db.pseudo_atoms(raw), want, raw)

    @unittest.skipUnless(Chem, "RDKit is not installed")
    def test_finish_reads_r_groups(self):
        it = db.finish(db.summarize("CC(=O)C1=CC=C(C=C1)[R1]", [("C", 0.9)]), Chem)
        self.assertEqual((it["valid"], it["r_groups"], it["r_labels"], it["decimer_smiles"]), (True, 1, ["R1"], "CC(=O)C1=CC=C(C=C1)[R1]"))
        self.assertIn("*", it["canonical"])
        ar = db.finish(db.summarize("CC(=O)C1=CC=C(C=C1)[At]", [("C", 0.9)]), Chem)
        self.assertEqual((ar["valid"], ar["r_groups"], ar["r_labels"]), (True, 1, ["Ar"]))
        self.assertNotIn("At", ar["formula"])
        plain = db.finish(db.summarize("CCO", [("C", 0.9)]), Chem)
        self.assertNotIn("r_labels", plain)

    @unittest.skipUnless(Chem, "RDKit is not installed")
    def test_results(self):
        decoded = ob.check_images([b64(png(200, 100))])
        r = db.result([db.finish(it, Chem) for it in db.toy_ocsr(decoded)], decoded, {"version": "2.8.1"}, hand_drawn=True)
        self.assertEqual((r["engine"], r["reader"], r["n_ok"], r["items"][0]["width"]), ("DECIMER", "hand-drawn", 1, 200))
        read = [db.finish({k: v for k, v in it.items() if k != "box"}, Chem) | {"box": it["box"]} for it in db.toy_page()]
        p = db.page_result(3, read, ("png", 900, 1200), {"version": "2.8.1", "segmentation": "1.7.1"}, dropped=1)
        self.assertEqual((p["n_found"], p["n_read"], p["n_dropped"], p["n_ok"], p["page"]["width"]), (3, 2, 1, 2, 900))
        self.assertEqual([x["index"] for x in p["items"]], [0, 1])


STUBS = {
    "tensorflow/__init__.py": """
        __version__ = "stub"
        class _Exp:
            @staticmethod
            def set_memory_growth(g, v): pass
        class config:
            experimental = _Exp()
            @staticmethod
            def list_physical_devices(kind): return []
    """,
    "DECIMER/__init__.py": """
        calls = []
        def load_models(printed=True, hand_drawn=False): calls.append(("load", hand_drawn))
        def predict_SMILES(image, confidence=False, hand_drawn=False):
            import sys
            assert image.ndim == 3 and image.shape[2] == 3, image.shape
            assert image.min() >= 0
            smiles = "c1ccccc1" if hand_drawn else ("CCO" if image.shape[1] > image.shape[0] else "CCN")
            print("DECIMER stub says hello", file=sys.stdout)  # must not reach the protocol
            return (smiles, [(c, 0.9) for c in smiles]) if confidence else smiles
    """,
    "decimer_segmentation/__init__.py": """
        import numpy as np
        def get_model(): return object()
        def segment_chemical_structures(image, expand=True, visualization=False, return_bboxes=False):
            h, w = image.shape[:2]
            boxes = [(int(h * 0.5), int(w * 0.1), int(h * 0.7), int(w * 0.6)),  # lower: read second
                     (int(h * 0.1), int(w * 0.2), int(h * 0.3), int(w * 0.5)),  # upper
                     (0, 0, 3, 3)]                                               # a speck: dropped
            segs = []
            for y0, x0, y1, x1 in boxes:
                seg = np.zeros((max(1, y1 - y0), max(1, x1 - x0), 4), np.uint8)  # transparent: becomes white
                segs.append(seg)
            return (segs, boxes) if return_bboxes else segs
    """,
}


@unittest.skipUnless(HAVE_CV, "OpenCV and NumPy are needed for the worker test")
class Worker(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        stubs = os.path.join(cls.tmp.name, "stubs")
        for rel, code in STUBS.items():
            os.makedirs(os.path.join(stubs, os.path.dirname(rel)), exist_ok=True)
            with open(os.path.join(stubs, rel), "w", encoding="utf-8") as f:
                f.write(textwrap.dedent(code))
        cls.home = os.path.join(cls.tmp.name, "pystow")
        cls.env = dict(os.environ, PYTHONPATH=stubs + os.pathsep + os.environ.get("PYTHONPATH", ""), PYSTOW_HOME=cls.home)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_refuses_without_models(self):
        empty = dict(self.env, PYSTOW_HOME=os.path.join(self.tmp.name, "empty"))
        p = subprocess.run([sys.executable, os.path.join(HERE, "decimer_worker.py")], input="", capture_output=True,
                           text=True, env=empty, timeout=60)
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("decimer_selftest.py --download", p.stderr)

    def test_protocol(self):
        for rel in ("DECIMER-V2/DECIMER_model", "DECIMER-V2/DECIMER_HandDrawn_model", "DECIMER-Segmentation_model"):
            os.makedirs(os.path.join(self.home, rel), exist_ok=True)
        open(os.path.join(self.home, "DECIMER-Segmentation_model", "mask_rcnn_molecule.h5"), "wb").close()
        import json
        p = subprocess.Popen([sys.executable, "-u", os.path.join(HERE, "decimer_worker.py")], stdin=subprocess.PIPE,
                             stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, env=self.env)

        def ask(req):
            p.stdin.write(json.dumps(req) + "\n")
            p.stdin.flush()
            return json.loads(p.stdout.readline())

        try:
            ping = ask({"op": "ping"})
            self.assertEqual((ping["ok"], ping["device"], ping["tensorflow"]), (True, "cpu", "stub"))
            wide, tall = b64(png(200, 100)), b64(png(100, 200))
            r = ask({"op": "ocsr", "images": [wide, tall, "R0lGODlh"]})
            self.assertEqual([x.get("smiles") for x in r["items"]], ["CCO", "CCN", None])
            self.assertAlmostEqual(r["items"][0]["confidence"], 0.9)
            self.assertIn("PNG and JPEG", r["items"][2]["error"])
            r = ask({"op": "ocsr", "images": [wide], "hand_drawn": True})
            self.assertEqual(r["items"][0]["smiles"], "c1ccccc1")
            r = ask({"op": "docseg", "page": b64(png(500, 1000))})
            self.assertEqual((r["found"], r["dropped"], len(r["items"])), (3, 1, 2))
            self.assertEqual([x["box"]["y"] for x in r["items"]], [0.1, 0.5])  # reading order
            self.assertEqual(ask({"op": "docseg", "page": b64(png(30, 30))})["ok"], False)
            self.assertIn("unknown op", ask({"op": "nope"})["error"])
        finally:
            p.stdin.close()
            p.wait(timeout=30)
            p.stdout.close()


if __name__ == "__main__":
    unittest.main()
