"""Self-test for DECIMER before the "decimer" lane is offered online (docs/RUNBOOK.md, "DECIMER 结构识别").

Runs with the DECIMER environment's own Python (it has TensorFlow, decimer, decimer-segmentation, RDKit and Pillow)
and talks to decimer_worker.py over stdin/stdout exactly as server.py does:

    D:\\ChemDraw\\decimer-env\\Scripts\\python.exe -X utf8 tools/uma-server/decimer_selftest.py --download
    D:\\ChemDraw\\decimer-env\\Scripts\\python.exe -X utf8 tools/uma-server/decimer_selftest.py

--download lets the two packages fetch their own models once (DECIMER V2 printed and hand-drawn, about 0.6 GB, and the
DECIMER Segmentation Mask R-CNN, about 0.27 GB, from Zenodo, CC BY 4.0) into their pystow folder ($PYSTOW_HOME or
~/.data); the worker never downloads anything and refuses to start without them.

Two tests, the same molecules as molnextr_selftest.py so the two engines can be compared:
  1. RDKit draws eight molecules; each is sent as a crop and DECIMER's SMILES is compared with the original by RDKit
     canonical SMILES (stereo counted only where the drawing has a wedge). At least 7 of 8 must be exact.
  2. Three of them are drawn on one white "page" (two on a row, one below, with a caption line between) and sent as a
     docseg job: DECIMER Segmentation must find all three, in reading order, and at least two must be read exactly.
Exit code 0 when both pass.
"""
import argparse
import base64
import io
import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
MOLECULES = [  # (name, SMILES): the list of molnextr_selftest.py
    ("benzene", "c1ccccc1"),
    ("4-bromoacetophenone", "CC(=O)c1ccc(Br)cc1"),
    ("aspirin", "CC(=O)Oc1ccccc1C(=O)O"),
    ("caffeine", "Cn1cnc2c1c(=O)n(C)c(=O)n2C"),
    ("ibuprofen", "CC(C)Cc1ccc(cc1)C(C)C(=O)O"),
    ("4-methoxybiphenyl", "COc1ccc(-c2ccccc2)cc1"),
    ("N-methylpyridinium", "C[n+]1ccccc1"),
    ("(S)-alanine", "C[C@H](N)C(=O)O"),
]
PAGE = [1, 2, 3]  # 4-bromoacetophenone, aspirin, caffeine
NEED, NEED_PAGE = 7, 2


def drawing(smiles, size=(420, 300)):
    from rdkit import Chem
    from rdkit.Chem import Draw

    return Draw.MolToImage(Chem.MolFromSmiles(smiles), size=size)


def png_b64(img):
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return base64.b64encode(buf.getvalue()).decode()


def page_b64():
    """A 1240 x 1100 white page: two structures on the first row, a line of text, one structure below."""
    from PIL import Image, ImageDraw

    page = Image.new("RGB", (1240, 1100), "white")
    page.paste(drawing(MOLECULES[PAGE[0]][1], (480, 340)), (60, 80))
    page.paste(drawing(MOLECULES[PAGE[1]][1], (480, 340)), (700, 70))
    ImageDraw.Draw(page).text((60, 520), "Scheme 1. Three structures for the DECIMER self-test (MolAstria).", fill="black")
    page.paste(drawing(MOLECULES[PAGE[2]][1], (480, 340)), (380, 640))
    return png_b64(page)


def canon(smiles, stereo=True):
    from rdkit import Chem

    mol = Chem.MolFromSmiles(smiles or "")
    return Chem.MolToSmiles(mol, isomericSmiles=stereo) if mol else None


def hit(item, smiles):
    stereo = "@" in smiles
    return bool(item.get("ok")) and canon(item.get("smiles"), stereo) == canon(smiles, stereo)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--download", action="store_true", help="let decimer and decimer-segmentation fetch their models first")
    args = ap.parse_args()
    try:
        from importlib.metadata import version

        print(f"decimer {version('decimer')}, decimer-segmentation {version('decimer-segmentation')}, "
              f"tensorflow {version('tensorflow')}")
    except Exception as e:  # noqa: BLE001
        raise SystemExit(f"decimer / decimer-segmentation are not installed in this Python ({sys.executable}): {e}")

    sys.path.insert(0, HERE)
    import decimer_backend as db

    if args.download:
        t = time.time()
        import DECIMER
        import decimer_segmentation

        DECIMER.load_models(hand_drawn=True)  # downloads the missing models into the pystow folder, then loads them
        decimer_segmentation.get_model()
        print(f"models ready in {db.model_home()} ({time.time() - t:.0f} s)")
    missing = db.missing_models()
    if missing:
        raise SystemExit(f"models missing in {db.model_home()}: {', '.join(missing)}; run with --download")

    env = dict(os.environ, PYTHONUTF8="1")
    proc = subprocess.Popen([sys.executable, "-X", "utf8", os.path.join(HERE, "decimer_worker.py")], env=env,
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8")

    def ask(req):
        proc.stdin.write(json.dumps(req) + "\n")
        proc.stdin.flush()
        line = proc.stdout.readline()
        if not line:
            raise SystemExit("the worker stopped (see the messages above)")
        reply = json.loads(line)
        if not reply.get("ok"):
            raise SystemExit(f"worker error: {reply.get('error')}")
        return reply

    try:
        t = time.time()
        ping = ask({"op": "ping"})
        print(f"device {ping['device']}{' (' + ping['gpu'] + ')' if ping.get('gpu') else ''}, TensorFlow {ping.get('tensorflow')}, "
              f"loaded in {time.time() - t:.1f} s")
        t = time.time()
        items = ask({"op": "ocsr", "images": [png_b64(drawing(s)) for _, s in MOLECULES]})["items"]
        crop_s = time.time() - t
        t = time.time()
        seg = ask({"op": "docseg", "page": page_b64()})
        page_s = time.time() - t
    finally:
        proc.stdin.close()
        proc.wait(60)

    good = 0
    print(f"\n{'molecule':22} {'ok':3} {'conf':>5} {'min':>5}  read as")
    for (name, smi), it in zip(MOLECULES, items):
        ok = hit(it, smi)
        good += ok
        conf = f"{it['confidence']:.2f}" if it.get("confidence") is not None else "  -"
        low = f"{it['min_confidence']:.2f}" if it.get("min_confidence") is not None else "  -"
        print(f"{name:22} {'yes' if ok else 'NO':3} {conf:>5} {low:>5}  {it.get('smiles') or it.get('error', '')}")
    print(f"\n{good} / {len(MOLECULES)} crops read exactly, {crop_s:.1f} s ({crop_s / len(MOLECULES):.2f} s each)")

    found = seg["items"]
    page_good = sum(hit(it, MOLECULES[i][1]) for it, i in zip(found, PAGE))
    print(f"\npage: {seg['found']} structures found, {len(found)} read, {page_s:.1f} s")
    for it in found:
        b = it["box"]
        print(f"  box x {b['x']:.2f} y {b['y']:.2f} w {b['w']:.2f} h {b['h']:.2f}  {it.get('smiles') or it.get('error', '')}")
    page_ok = len(found) == len(PAGE) and page_good >= NEED_PAGE
    print(f"{page_good} / {len(PAGE)} read exactly in reading order")

    ok = good >= NEED and page_ok
    print("\nPASS: the decimer lane can be offered" if ok else
          f"\nFAIL: crops need {NEED} of {len(MOLECULES)}, the page all {len(PAGE)} found and {NEED_PAGE} exact; "
          "do not start the service with --decimer-python yet")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
