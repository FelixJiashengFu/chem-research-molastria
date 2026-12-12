"""DECIMER for the MolAstria online service (model "decimer"): the pure part.

DECIMER (Deep lEarning for Chemical IMagE Recognition; Rajan, Brinkhaus, Agea, Zielesny and Steinbeck, Nat. Commun.
14, 5045 (2023); github.com/Kohulan/DECIMER-Image_Transformer and github.com/Kohulan/DECIMER-Image-Segmentation, both
MIT; the models on Zenodo under CC BY 4.0) does two things the service offers:

  ocsr    the same job as MolNexTR's: up to 8 crops of drawn structures -> SMILES, with a score per token. With
          params.hand_drawn the hand-drawn model reads them instead (J. Cheminform. 16, 78 (2024)).
  docseg  one whole page (a PDF page the visitor's browser rendered, a screenshot, a photo of a slide) -> DECIMER
          Segmentation (a Mask R-CNN) finds every structure on it, then each one is read. Nothing else on the
          site finds structures on a page without a vision-language model.

DECIMER runs on TensorFlow 2.12-2.20, which does not install next to fairchem's torch stack, so it gets its own
environment (decimer-env) and decimer_worker.py, like MACE, AIMNet2 and MolNexTR. This module holds what both sides
need and what can be tested without TensorFlow: the limits, the page check, the summary of one prediction, boxes in
fractions of the page, the toy answers of server.py --fake and the shape of a result. It imports neither package and
copies none of their code.

Crops use ocsr_backend's limits (the job is the same one). The page limits are the same numbers in
deploy/account-worker.js (DOCSEG) and public/extract/ocsr-core.js (PAGE); tools/ocsr-test.mjs compares the three.
"""
import math
import os
import re

import ocsr_backend as ob

MODEL = "decimer"
ENGINE = "DECIMER"
PAGE_MAX_BYTES = ob.MAX_TOTAL  # one page, decoded: the same request size as eight crops
PAGE_MAX_SIDE = 4000  # pixels; DECIMER Segmentation works on the page as it is
PAGE_MIN_SIDE = 64
MAX_SEGMENTS = 24  # structures read on one page; the rest are reported as found but not read
DOCSEG_COST = 4  # uses of the day for one page (deploy/account-worker.js UMA_COST.docseg)
MIN_SEGMENT = 12  # pixels; a box thinner than this is a stray line, not a structure


# The models the worker needs, in the packages' own pystow folder (decimer: DECIMER-V2/, decimer-segmentation: its
# Mask R-CNN weights). The worker never downloads them; decimer_selftest.py --download lets the packages do it once.
MODEL_DIRS = (os.path.join("DECIMER-V2", "DECIMER_model"), os.path.join("DECIMER-V2", "DECIMER_HandDrawn_model"),
              os.path.join("DECIMER-Segmentation_model", "mask_rcnn_molecule.h5"))


def model_home():
    """Where pystow keeps the packages' models: $PYSTOW_HOME, else ~/.data (the packages' own default)."""
    return os.environ.get("PYSTOW_HOME", "").strip() or os.path.join(os.path.expanduser("~"), ".data")


def missing_models(home=None):
    """The model folders and files the worker needs that are not there yet."""
    home = home or model_home()
    return [p for p in MODEL_DIRS if not os.path.exists(os.path.join(home, p))]


def check_page(b64):
    """params.page (base64, no data: prefix) -> (bytes, format, width, height). OcsrError for anything off-limits."""
    if not isinstance(b64, str) or not b64 or len(b64) > (PAGE_MAX_BYTES + 2) // 3 * 4 or not ob.B64.match(b64):
        raise ob.OcsrError(f"params.page must be base64 text of at most {PAGE_MAX_BYTES} bytes once decoded")
    import base64
    import binascii

    try:
        data = base64.b64decode(b64, validate=True)
    except (binascii.Error, ValueError):
        raise ob.OcsrError("the page is not valid base64") from None
    if len(data) > PAGE_MAX_BYTES:
        raise ob.OcsrError(f"the page may have at most {PAGE_MAX_BYTES} bytes")
    fmt, w, h = ob.image_size(data)
    if not (PAGE_MIN_SIDE <= w <= PAGE_MAX_SIDE and PAGE_MIN_SIDE <= h <= PAGE_MAX_SIDE):
        raise ob.OcsrError(f"the page must be {PAGE_MIN_SIDE} to {PAGE_MAX_SIDE} pixels on each side (this one is {w} x {h})")
    return data, fmt, w, h


def _score(v):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return min(1.0, max(0.0, x)) if math.isfinite(x) else None


def summarize(smiles, tokens=None):
    """One DECIMER prediction -> the item the service returns, in the shape of ocsr_backend.summarize's items.

    smiles is what predict_SMILES returned; tokens the list of (token, confidence) of predict_SMILES(...,
    confidence=True). confidence is the geometric mean of the token scores (independent of the SMILES' length),
    min_confidence the weakest token. Neither is calibrated as a probability of being right."""
    smiles = str(smiles or "").strip()
    if len(smiles) > ob.MAX_SMILES:
        return {"ok": False, "error": f"DECIMER predicted {len(smiles)} SMILES characters: too long for one drawn molecule"}
    scores = []
    for t in tokens or []:
        s = _score(t[1] if isinstance(t, (list, tuple)) and len(t) > 1 else None)
        if s is not None:
            scores.append(s)
    conf = math.exp(sum(math.log(max(s, 1e-6)) for s in scores) / len(scores)) if scores else None
    item = {"ok": bool(smiles), "smiles": smiles, "molfile": "",
            "confidence": round(conf, 4) if conf is not None else None,
            "min_confidence": round(min(scores), 4) if scores else None,
            "n_tokens": len(scores)}
    if not smiles:
        item["error"] = "DECIMER gave no SMILES for this image"
    return item


# DECIMER writes a drawn variable group as a bracket atom RDKit cannot read ([R], [R1], [R19a], [X], [Y], [Z]: the
# tokens of its vocabulary), and a drawn "Ar" as astatine ([At]; [Ar] is in the vocabulary too). Checked on this
# DECIMER 2.8.1: "R" and "R'" both come out as [R19a], "R1" as [R1], "X" as [X], "Ar" as [At]. Left alone, every
# structure with an R group failed RDKit and was dropped, and every aryl placeholder became a real astatine compound.
# They become RDKit's dummy atom (*, or [n*] when the label had a number), which the page already treats as an R group;
# the labels as drawn are kept in r_labels and DECIMER's own SMILES in decimer_smiles. Astatine and argon do not occur
# in drawn organic structures, so reading [At] and [Ar] as "Ar" loses nothing real (docs/DECISIONS.md 2026-12-12).
PSEUDO = re.compile(r"\[(R(\d*)[a-z]?'*|([XYZ])(\d*)|At|Ar)\]")


def pseudo_atoms(smiles):
    """DECIMER's SMILES -> (SMILES with RDKit dummy atoms, the labels as drawn in order). Unchanged without any."""
    labels = []

    def swap(m):
        whole, r_num, xyz, xyz_num = m.group(1), m.group(2), m.group(3), m.group(4)
        if whole in ("At", "Ar"):
            labels.append("Ar")
            return "*"
        num = r_num if xyz is None else xyz_num
        if xyz is None and m.group(0) == "[R19a]":
            labels.append("R")  # what this DECIMER writes for a plain R (and R')
            return "*"
        labels.append(("R" if xyz is None else xyz) + (num or ""))
        return f"[{int(num)}*]" if num and 0 < int(num) < 1000 else "*"

    out = PSEUDO.sub(swap, str(smiles or ""))
    return out, labels


def finish(item, Chem):
    """RDKit on the service side (canonical form, formula, R groups), then a molfile from RDKit's own 2D layout: DECIMER
    predicts a SMILES only, and the page and the API promise a molfile with every recognised structure. DECIMER's
    pseudo-atoms become R groups first (pseudo_atoms)."""
    if item.get("ok"):
        fixed, labels = pseudo_atoms(item.get("smiles"))
        if labels:
            item.update(decimer_smiles=item["smiles"], smiles=fixed, r_labels=labels)
    item = ob.finish(item, Chem)
    if item.get("valid") and not item.get("molfile"):
        try:
            from rdkit.Chem import AllChem

            mol = Chem.MolFromSmiles(item["smiles"])
            AllChem.Compute2DCoords(mol)
            block = Chem.MolToMolBlock(mol)
            item["molfile"] = block if len(block) <= ob.MAX_MOLFILE else ""
        except Exception:  # noqa: BLE001 - the SMILES is the answer; the molfile is a convenience
            item["molfile"] = ""
    return item


def box_fraction(box, width, height):
    """DECIMER Segmentation's box (y0, x0, y1, x1) in pixels -> {x, y, w, h} as fractions of the page, or None when it
    is empty, outside the page or thinner than MIN_SEGMENT."""
    try:
        y0, x0, y1, x1 = (int(round(float(v))) for v in box)
    except (TypeError, ValueError):
        return None
    x0, x1 = sorted((max(0, min(width, x0)), max(0, min(width, x1))))
    y0, y1 = sorted((max(0, min(height, y0)), max(0, min(height, y1))))
    if x1 - x0 < MIN_SEGMENT or y1 - y0 < MIN_SEGMENT:
        return None
    r = lambda t: round(t, 5)  # noqa: E731
    return {"x": r(x0 / width), "y": r(y0 / height), "w": r((x1 - x0) / width), "h": r((y1 - y0) / height)}


def reading_order(boxes):
    """Indices of {x, y, w, h} boxes top to bottom, left to right within a band (rows whose centres differ by less than
    half the smaller height count as one row): how a person reads a scheme."""
    idx = list(range(len(boxes)))
    idx.sort(key=lambda i: (boxes[i]["y"] + boxes[i]["h"] / 2, boxes[i]["x"]))
    rows, out = [], []
    for i in idx:
        b = boxes[i]
        cy = b["y"] + b["h"] / 2
        if rows and abs(cy - rows[-1]["cy"]) < 0.5 * min(b["h"], rows[-1]["h"]):
            rows[-1]["items"].append(i)
        else:
            rows.append({"cy": cy, "h": b["h"], "items": [i]})
    for row in rows:
        out.extend(sorted(row["items"], key=lambda i: boxes[i]["x"]))
    return out


def page_items(boxes, width, height):
    """Raw segmentation boxes -> (kept, dropped): kept is [(segment index, {x, y, w, h})] in reading order, at most
    MAX_SEGMENTS; dropped counts the boxes that were empty or over the limit."""
    good = [(i, b) for i, b in ((i, box_fraction(raw, width, height)) for i, raw in enumerate(boxes)) if b]
    order = reading_order([b for _, b in good])
    kept = [good[j] for j in order]
    over = max(0, len(kept) - MAX_SEGMENTS)
    return kept[:MAX_SEGMENTS], (len(boxes) - len(good)) + over


def result(items, decoded, info, hand_drawn=False):
    """The ocsr job's result: one item per crop, in the order sent (as ocsr_backend.result, with DECIMER's name)."""
    r = ob.result(items, decoded, info)
    r.update(engine=ENGINE, reader="hand-drawn" if hand_drawn else "printed")
    return r


def page_result(found, read, page, info, dropped=0):
    """The docseg job's result. found is the number of structures DECIMER Segmentation saw; read the items, each with
    its box on the page; page the (format, width, height) of the page."""
    fmt, w, h = page
    items = [{"index": i, **it} for i, it in enumerate(read)]
    return {"engine": ENGINE, "version": info.get("version", ""), "segmentation": info.get("segmentation", ""),
            "device": info.get("device", ""), "page": {"format": fmt, "width": w, "height": h},
            "n_found": found, "n_read": len(items), "n_dropped": dropped,
            "n_ok": sum(1 for x in items if x.get("ok") and x.get("valid", True)), "items": items}


# server.py --fake: no TensorFlow. Every crop reads as 4-bromoacetophenone (as the MolNexTR toy does); a page holds
# two structures, 4-bromoacetophenone and aspirin, at fixed places, so the page and the tests can follow the path.
TOY_TOKENS = 0.95
TOY_PAGE = (({"x": 0.08, "y": 0.12, "w": 0.34, "h": 0.3}, ob.TOY_SMILES),
            ({"x": 0.55, "y": 0.14, "w": 0.36, "h": 0.32}, "CC(=O)Oc1ccccc1C(=O)O"))


def toy_tokens(smiles, conf=TOY_TOKENS):
    return [(c, conf) for c in smiles]


def toy_ocsr(decoded):
    return [summarize(ob.TOY_SMILES, toy_tokens(ob.TOY_SMILES)) for _ in decoded]


def toy_page():
    return [{**summarize(smi, toy_tokens(smi)), "box": dict(box)} for box, smi in TOY_PAGE]
