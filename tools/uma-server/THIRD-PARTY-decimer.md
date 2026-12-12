# DECIMER

The online-model server (`server.py`, `decimer_worker.py`, `decimer_backend.py`) and the Literature Extractor
(`public/extract/`, model `decimer`, jobs `ocsr` and `docseg`) use DECIMER, the optical chemical structure recognition
tools of Kohulan Rajan, Henning Otto Brinkhaus, M. Isabel Agea, Achim Zielesny and Christoph Steinbeck (Steinbeck lab,
Friedrich Schiller University Jena):

- Rajan et al., "DECIMER.ai: an open platform for automated optical chemical structure identification, segmentation
  and recognition in scientific publications", *Nat. Commun.* 14, 5045 (2023), doi:10.1038/s41467-023-40782-0.
- DECIMER Image Transformer, github.com/Kohulan/DECIMER-Image_Transformer (`pip install decimer`), MIT;
  hand-drawn model: Rajan et al., *J. Cheminform.* 16, 78 (2024), doi:10.1186/s13321-024-00872-7.
- DECIMER Segmentation, github.com/Kohulan/DECIMER-Image-Segmentation (`pip install decimer-segmentation`), MIT;
  Rajan et al., *J. Cheminform.* 13, 20 (2021), doi:10.1186/s13321-021-00496-1.
- The web application DECIMER.ai (github.com/Steinbeck-Lab/DECIMER.ai, MIT, decimer.ai) is linked from the page; none
  of its code (FastAPI job API, React app, Ketcher editor) is used.

How it is used:

- MolAstria does **not** copy, vendor or modify DECIMER's source. The owner's computer installs the two packages from
  PyPI at fixed versions in their own environment (`decimer-env`, TensorFlow), and `decimer_worker.py` imports them as
  libraries: `pip install decimer==2.8.1 decimer-segmentation==1.7.1` (checked 2026-12-12: both MIT on PyPI and in
  their repositories). The optional PyMuPDF extra of decimer-segmentation (AGPL-3.0) is **not** installed: pages
  arrive as images that the visitor's browser rendered.
- The models are the authors' releases on Zenodo, all under **Creative Commons Attribution 4.0 International**
  (checked 2026-12-12): "DECIMER V2 Models" (record 8300489), the hand-drawn model (doi:10.5281/zenodo.10781330) and
  "DECIMER-Segmentation model" v1.2.0 (record 10663579, `mask_rcnn_molecule.h5`). The packages fetch them into their
  pystow folder when `decimer_selftest.py --download` runs once; they are not in this repository and the service never
  downloads anything itself. Visitors receive predictions (SMILES, boxes, scores, an RDKit molfile), never the models.
  Attribution for CC BY 4.0: the page and the API documentation name DECIMER, its authors and the papers above.
- Using DECIMER implies no endorsement of MolAstria by its authors.

Both repositories carry the same MIT licence text, with different copyright lines
(DECIMER Image Transformer: "Copyright (c) 2021 Kohulan Rajan"; DECIMER Segmentation: "Copyright (c) 2020 Kohulan Rajan"):

---

MIT License

Copyright (c) 2021 Kohulan Rajan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
