"""DECIMER for the MolAstria online service, in its own environment: structure images and whole pages -> SMILES.

DECIMER (Kohulan Rajan, Steinbeck lab, Friedrich Schiller University Jena; MIT) runs on TensorFlow, which cannot share
an environment with fairchem, so it gets its own (decimer-env), like MACE, AIMNet2 and MolNexTR. server.py starts this
script with that environment's Python (--decimer-python) and talks to it over stdin/stdout, one JSON object per line;
nothing else reaches it. Two packages from PyPI are imported as libraries, at fixed versions (THIRD-PARTY-decimer.md):

    decimer==2.8.1                   predict_SMILES: one image -> SMILES (+ a score per token)
    decimer-segmentation==1.7.1      segment_chemical_structures: one page -> every structure on it

The models (DECIMER V2, the hand-drawn model and the Mask R-CNN of DECIMER Segmentation; Zenodo, CC BY 4.0) live in the
packages' own pystow folder ($PYSTOW_HOME, ~/.data by default). This script never downloads anything:
decimer_selftest.py --download fetches them once, by hand, and the worker refuses to start without them.

    {"op": "ping"}                                     -> {"ok": true, "version", "segmentation", "device", "gpu", ...}
    {"op": "ocsr", "images": [b64], "hand_drawn": b}   -> {"ok": true, "items": [decimer_backend.summarize() items]}
    {"op": "docseg", "page": b64}                      -> {"ok": true, "found": n, "dropped": n, "items": [item + box]}

Images are checked again here (ocsr_backend.decode / decimer_backend.check_page: PNG or JPEG by magic bytes, size
limits) before OpenCV reads them.
"""
import json
import os
import sys
import time
import warnings

PROTOCOL = sys.stdout
sys.stdout = sys.stderr  # TensorFlow and the packages print a lot; none of it may reach the protocol
os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
warnings.filterwarnings("ignore")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import decimer_backend as db  # noqa: E402
import ocsr_backend as ob  # noqa: E402


def version(name):
    try:
        from importlib.metadata import version as v

        return v(name)
    except Exception:  # noqa: BLE001
        return ""


def to_bgr(data):
    """PNG / JPEG bytes -> a BGR array, as DECIMER Segmentation takes it (cv2.imread order)."""
    import cv2
    import numpy as np

    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ob.OcsrError("OpenCV cannot read this image")
    return img


def main():
    missing = db.missing_models()
    if missing:
        raise SystemExit(f"DECIMER models not found in {db.model_home()}: {', '.join(missing)}. Run decimer_selftest.py --download once.")
    import tensorflow as tf
    import cv2
    import DECIMER
    from decimer_segmentation import segment_chemical_structures

    gpus = tf.config.list_physical_devices("GPU")
    for g in gpus:  # share the card with the torch workers: take memory as needed, not all of it at once
        try:
            tf.config.experimental.set_memory_growth(g, True)
        except Exception:  # noqa: BLE001
            pass
    t = time.time()
    DECIMER.load_models(hand_drawn=True)
    import decimer_segmentation

    decimer_segmentation.get_model()
    print(f"DECIMER worker: models loaded in {time.time() - t:.1f} s ({'GPU' if gpus else 'CPU'})", flush=True)
    info = {"version": version("decimer"), "segmentation": version("decimer-segmentation"),
            "device": "cuda" if gpus else "cpu", "gpu": gpus[0].name if gpus else "", "tensorflow": tf.__version__}

    def read(array, hand_drawn=False):
        smiles, tokens = DECIMER.predict_SMILES(array, confidence=True, hand_drawn=hand_drawn)
        return db.summarize(smiles, [(str(tok), float(conf)) for tok, conf in tokens])

    def handle(req):
        op = req.get("op")
        if op == "ping":
            return {"ok": True, **info}
        if op == "ocsr":
            images, hand = req.get("images"), bool(req.get("hand_drawn"))
            if not (isinstance(images, list) and 1 <= len(images) <= ob.MAX_IMAGES):
                raise ValueError(f"images must be a list of 1 to {ob.MAX_IMAGES} base64 images")
            items = []
            for b64 in images:
                try:
                    data, *_ = ob.decode(b64)
                    rgb = cv2.cvtColor(to_bgr(data), cv2.COLOR_BGR2RGB)
                    items.append(read(rgb, hand))
                except ob.OcsrError as e:
                    items.append({"ok": False, "error": str(e)})
            return {"ok": True, "items": items}
        if op == "docseg":
            data, _, w, h = db.check_page(req.get("page"))
            page = to_bgr(data)
            segments, boxes = segment_chemical_structures(page, expand=True, return_bboxes=True)
            kept, dropped = db.page_items(boxes, w, h)
            items = []
            for i, box in kept:
                seg = segments[i]
                if seg.ndim == 3 and seg.shape[2] == 4:  # the cut-outs come with an alpha channel: flatten onto white
                    alpha = seg[:, :, 3:4].astype("float32") / 255.0
                    seg = (seg[:, :, :3] * alpha + 255 * (1 - alpha)).astype("uint8")
                rgb = cv2.cvtColor(seg, cv2.COLOR_BGR2RGB)
                try:
                    items.append({**read(rgb), "box": box})
                except Exception as e:  # noqa: BLE001 - one unreadable cut-out does not lose the page
                    items.append({"ok": False, "error": f"{type(e).__name__}: {e}"[:200], "box": box})
            return {"ok": True, "found": len(boxes), "dropped": dropped, "items": items}
        raise ValueError(f"unknown op {op}")

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            reply = handle(json.loads(line))
        except Exception as e:  # noqa: BLE001 - reported to the service, which reports it to the visitor
            reply = {"ok": False, "error": f"{type(e).__name__}: {e}"[:300]}
        PROTOCOL.write(json.dumps(reply) + "\n")
        PROTOCOL.flush()


if __name__ == "__main__":
    main()
