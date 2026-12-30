// Tests for the page curl of the book of figures on the home page (public/home-curl-models.js): the paper does not
// stretch, the pulled point lands under the finger, the leaf stays bound at the spine, and a finished turn is out of sight.
//   node --test tools/home-curl-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const box = { window: {} };
vm.runInNewContext(readFileSync(new URL('../public/home-curl-models.js', import.meta.url), 'utf8'), box);
const C = box.window.MOLASTRIA_CURL;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b}`);
const W = 600, H = 720;
const PULLS = [[[W, 600], [420, 560]], [[W, 600], [100, 520]], [[W, 300], [-200, 300]], [[W, 700], [250, 380]], [[W, 80], [300, 260]], [[W, 650], [580, 640]]];

test('the pulled point lands where it is pulled to (once the paper has gone over the roll)', () => {
  for (const [G, F] of PULLS) {
    const f = C.fold(G, F, W), dist = Math.hypot(G[0] - F[0], G[1] - F[1]);
    const n = [G[0] - F[0], G[1] - F[1]].map((v) => v / dist);
    if (Math.abs(n[1]) > 0.5 + 1e-12 || dist <= Math.PI * f.R) continue; // a steep pull is straightened; see below
    const p = C.map(f, ...G);
    near(p[0], F[0], 1e-9, 'x'); near(p[1], F[1], 1e-9, 'y'); near(p[2], 2 * f.R, 1e-12, 'face down on top');
    assert.equal(p[3], -1);
  }
});

test('the fold never slants more than 30° from the spine', () => {
  for (const [G, F] of PULLS) { const f = C.fold(G, F, W); near(Math.hypot(f.nx, f.ny), 1, 1e-12); assert.ok(Math.abs(f.ny) <= 0.5 + 1e-12 && f.nx > 0); }
});

test('paper does not stretch: lengths across the fold are kept, lengths along it too', () => {
  for (const [G, F] of PULLS) {
    const f = C.fold(G, F, W);
    // A path straight across the fold (along n), from well before it to well beyond the roll.
    const s0 = -50, s1 = Math.PI * f.R + 120, steps = 4000;
    let len = 0, prev = null;
    for (let k = 0; k <= steps; k++) {
      const s = s0 + (s1 - s0) * k / steps, q = C.map(f, f.lx + f.nx * s, f.ly + f.ny * s);
      if (prev) len += Math.hypot(q[0] - prev[0], q[1] - prev[1], q[2] - prev[2]);
      prev = q;
    }
    near(len, s1 - s0, 1e-3 * (s1 - s0), 'across');
    // Along the fold line (any offset): every point moves by the same vector, so distances stay.
    for (const s of [0.3 * f.R, 2 * f.R, Math.PI * f.R + 40]) {
      const a = C.map(f, f.lx + f.nx * s, f.ly + f.ny * s), b = C.map(f, f.lx + f.nx * s - f.ny * 90, f.ly + f.ny * s + f.nx * 90);
      near(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]), 90, 1e-9, 'along');
    }
  }
});

test('before the fold the page lies flat and untouched; on the roll it rises to 2R and turns over', () => {
  const f = C.fold([W, 600], [300, 600], W);
  for (const [x, y] of [[0, 0], [10, 700], [f.lx - 1, 300]]) assert.deepEqual([...C.map(f, x, y)], [x, y, 0, 1]);
  const top = C.map(f, f.lx + Math.PI * f.R / 2, 300); near(top[2], f.R, 1e-9); near(top[3], 0, 1e-12, 'edge-on at the top of the roll');
  near(top[0], f.lx + f.R, 1e-9, 'the roll reaches out by R');
  assert.equal(C.fold([W, 600], [W, 600], W), null, 'nothing pulled, nothing curls');
});

test('a finished turn leaves nothing on the page; a pull from the start leaves the page as it was', () => {
  const { G } = C.path(0, W, H), f = C.fold(G, C.gone(G), W);
  for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) assert.ok(C.map(f, i / 40 * W, j / 40 * H)[0] < 0, 'out of sight past the spine');
  const p0 = C.path(0, W, H), p1 = C.path(1, W, H);
  assert.deepEqual([...p0.F], [...p0.G]); near(p1.F[0], -W, 1e-9); near(p1.F[1], p1.G[1], 1e-9);
  // Along the way the roll moves steadily across: progress grows with u.
  let last = -1; for (let u = 0; u <= 1.0001; u += 0.05) { const p = C.path(u, W, H), pr = C.progress(p.G, p.F, W); assert.ok(pr >= last); last = pr; }
});

test('a finger: the free edge follows it, stays bound at the spine, and the release finishes or falls back', () => {
  // Pulling left from near the right edge.
  let p = C.pull(1, W, H, 560, 500, 560, 500); near(p.F[0], W, 0.5, 'at the edge'); near(p.F[1], 500, 0); assert.deepEqual([...p.G], [W, 500]);
  p = C.pull(1, W, H, 560, 500, 360, 470); near(p.F[0], W - 300, 1e-9); near(p.F[1], 500 - 30 * 0.85, 1e-9);
  // However far the hand goes, the pulled point stays within W of the spine point at its height.
  for (const [x, y] of [[-900, 500], [-300, -800], [100, 2000], [-50, 1200]]) {
    for (const dir of [1, -1]) { const q = C.pull(dir, W, H, 300, 500, x, y); assert.ok(Math.hypot(q.F[0], q.F[1] - q.G[1]) <= W + 1e-9); assert.ok(q.F[0] < W); }
  }
  // Back: the previous page starts beyond the spine and comes over as the hand moves right.
  p = C.pull(-1, W, H, 40, 300, 40, 300); near(p.F[0], -W, 1e-9);
  p = C.pull(-1, W, H, 40, 300, 440, 300); near(p.F[0], 0, 1e-9);
  // Release: far enough or a flick finishes; a little way, or a flick back, falls back.
  assert.equal(C.settle(0.5, 0), true); assert.equal(C.settle(0.1, 0), false); assert.equal(C.settle(0.1, 0.6), true);
  assert.equal(C.settle(0.5, -0.5), false);
});

test('the mesh: a grid of the whole page, flat when nothing is pulled', () => {
  const g = C.grid(4, 3); assert.equal(g.uv.length, 5 * 4 * 2); assert.equal(g.idx.length, 4 * 3 * 6); assert.ok(Math.max(...g.idx) === 19);
  const out = C.mesh(null, g.uv, W, H, new Float32Array(80));
  assert.deepEqual([...out.slice(-4)], [W, H, 0, 1]);
});

function createCurlHarness() {
  const NF = { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
  const stats = { gcs: 0, sizerGcs: 0, rangeRects: 0, figRects: 0, fillTexts: [], drawImages: [] };
  const rafQueue = new Map();
  let rafId = 0;
  let nowMs = 1000;
  const resizeCbs = [];
  const mutationCbs = [];

  class FakeClassList {
    constructor(names = []) { this.set = new Set(names); }
    add(c) { this.set.add(c); }
    remove(c) { this.set.delete(c); }
    contains(c) { return this.set.has(c); }
  }

  class FakeNode {
    constructor(nodeType, tagName = '') {
      this.nodeType = nodeType;
      this.tagName = tagName;
      this.parentElement = null;
      this.childNodes = [];
      this.attrs = new Map();
      this.classList = new FakeClassList();
      this.listeners = new Map();
      this.hidden = false;
      this.width = 0;
      this.height = 0;
      this.offsetWidth = 600;
      this.offsetHeight = 640;
      this.rect = { left: 0, top: 0, width: 600, height: 640, right: 600, bottom: 640 };
      this.styleObj = {
        backgroundColor: 'rgb(251, 250, 244)',
        visibility: 'visible',
        display: 'block',
        borderTopWidth: '0px', borderTopStyle: 'none', borderTopColor: 'rgb(0,0,0)',
        borderBottomWidth: '0px', borderBottomStyle: 'none', borderBottomColor: 'rgb(0,0,0)',
        borderLeftWidth: '0px', borderLeftStyle: 'none', borderLeftColor: 'rgb(0,0,0)',
        borderRightWidth: '0px', borderRightStyle: 'none', borderRightColor: 'rgb(0,0,0)',
        fontStyle: 'normal', fontWeight: '500', fontSize: '14px', fontFamily: 'sans-serif',
        color: 'rgb(20, 37, 29)', letterSpacing: 'normal',
        getPropertyValue: () => '',
      };
    }
    get firstElementChild() { return this.childNodes.find((c) => c.nodeType === 1) || null; }
    get nextElementSibling() {
      if (!this.parentElement) return null;
      const sibs = this.parentElement.childNodes;
      for (let i = sibs.indexOf(this) + 1; i < sibs.length; i++) if (sibs[i].nodeType === 1) return sibs[i];
      return null;
    }
    set className(v) { this.classList = new FakeClassList(String(v).split(/\s+/).filter(Boolean)); }
    get className() { return [...this.classList.set].join(' '); }
    set id(v) { this.attrs.set('id', v); }
    get id() { return this.attrs.get('id') || ''; }
    append(...nodes) { for (const n of nodes) { n.parentElement = this; this.childNodes.push(n); } }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(fn); }
    dispatch(type, ev = {}) { for (const fn of this.listeners.get(type) || []) fn(ev); }
    getBoundingClientRect() {
      if (this.tagName === 'CANVAS' && this.id === 'st-fig') stats.figRects++;
      return this.rect;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (sel.startsWith('.') && cur.classList.contains(sel.slice(1))) return cur;
        if (sel === 'button' && cur.tagName === 'BUTTON') return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    matches(sel) {
      for (const part of sel.split(',').map((s) => s.trim())) {
        if (part === 'rect' && this.tagName === 'rect') return true;
        if (part === 'path' && this.tagName === 'path') return true;
        if (part === '.st-page' && this.classList.contains('st-page')) return true;
        if (part === '.st-nav' && this.classList.contains('st-nav')) return true;
        if (part === '#st-no' && this.id === 'st-no') return true;
        if (part === '#st-pause' && this.id === 'st-pause') return true;
        if (part === '.st-page canvas' && this.tagName === 'CANVAS' && this.closest('.st-page')) return true;
        if (part === '.st-nav button' && this.tagName === 'BUTTON' && this.closest('.st-nav')) return true;
        if (part === '.st-nav svg' && this.tagName === 'svg' && this.closest('.st-nav')) return true;
        if (part === '.st-page .ico-ext' && this.classList.contains('ico-ext') && this.closest('.st-page')) return true;
        if (part === '.st-nav .ico-ext' && this.classList.contains('ico-ext') && this.closest('.st-nav')) return true;
      }
      return false;
    }
    querySelectorAll(sel) {
      const out = [];
      const visit = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType !== 1) continue;
          if (c.matches(sel)) out.push(c);
          visit(c);
        }
      };
      visit(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  function makeText(data, lineBreaks = null, lineTop0 = 460, lineH = 20, left0 = 20) {
    const t = new FakeNode(3);
    t.data = data;
    t._lineBreaks = lineBreaks; // array of end offsets per visual line, e.g. [24, 50, 72]
    t._lineTop0 = lineTop0;
    t._lineH = lineH;
    t._left0 = left0;
    return t;
  }

  function make2DContext() {
    return {
      font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
      textBaseline: 'alphabetic', letterSpacing: '0px',
      scale() {}, setTransform() {}, clearRect() {}, beginPath() {}, roundRect() {}, rect() {},
      clip() {}, fillRect() {}, arc() {}, fill() {}, stroke() {}, save() {}, restore() {}, translate() {},
      measureText(s) { return { width: s.length * 8, fontBoundingBoxAscent: 12 }; },
      fillText(str, x, y) { stats.fillTexts.push({ str, x, y, font: this.font, letterSpacing: this.letterSpacing }); },
      drawImage(img, ...args) { stats.drawImages.push({ img, args }); },
    };
  }

  function makeWebGL() {
    return {
      VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
      ARRAY_BUFFER: 5, ELEMENT_ARRAY_BUFFER: 6, STATIC_DRAW: 7, DYNAMIC_DRAW: 8,
      TEXTURE_2D: 9, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 10, RGBA: 11, UNSIGNED_BYTE: 12,
      TEXTURE_MIN_FILTER: 13, TEXTURE_MAG_FILTER: 14, LINEAR: 15,
      TEXTURE_WRAP_S: 16, TEXTURE_WRAP_T: 17, CLAMP_TO_EDGE: 18,
      COLOR_BUFFER_BIT: 19, DEPTH_BUFFER_BIT: 20, BLEND: 21, ONE: 22, ONE_MINUS_SRC_ALPHA: 23,
      CULL_FACE: 24, CW: 25, DEPTH_TEST: 26, LEQUAL: 27, TEXTURE0: 28,
      FLOAT: 29, TRIANGLES: 30, UNSIGNED_SHORT: 31,
      createProgram: () => ({}), createShader: () => ({}), shaderSource() {}, compileShader() {},
      getShaderParameter: () => true, attachShader() {}, linkProgram() {}, getProgramParameter: () => true,
      createBuffer: () => ({}), bindBuffer() {}, bufferData() {}, createTexture: () => ({}),
      getAttribLocation: () => 0, getUniformLocation: () => ({}),
      bindTexture() {}, pixelStorei() {}, texImage2D() {}, texParameteri() {},
      viewport() {}, clearColor() {}, clearDepth() {}, clear() {}, enable() {}, blendFunc() {},
      disable() {}, frontFace() {}, useProgram() {}, uniform2f() {}, uniform1f() {}, uniform3f() {},
      uniform4f() {}, activeTexture() {}, uniform1i() {}, enableVertexAttribArray() {},
      vertexAttribPointer() {}, depthFunc() {}, drawElements() {},
    };
  }

  // Build plate DOM matching public/index.html + 12 hidden .st-foot-sizer subtrees
  const plate = new FakeNode(1, 'DIV'); plate.id = 'st-plate'; plate.className = 'st-plate';
  const page = new FakeNode(1, 'DIV'); page.id = 'st-page'; page.className = 'st-page';
  const head = new FakeNode(1, 'DIV'); head.className = 'st-head'; head.rect = { left: 0, top: 0, width: 600, height: 40, right: 600, bottom: 40 };
  head.styleObj.borderBottomWidth = '1px'; head.styleObj.borderBottomStyle = 'solid';
  const noWrap = new FakeNode(1, 'SPAN'); noWrap.className = 'st-no';
  const $no = new FakeNode(1, 'B'); $no.id = 'st-no'; $no.styleObj.letterSpacing = '1.54px';
  const noText = makeText('FIG. 01', null, 12, 14, 20); $no.append(noText);
  const $of = new FakeNode(1, 'SPAN'); $of.id = 'st-of'; $of.styleObj.letterSpacing = '1.54px';
  $of.append(makeText(' / 12', null, 12, 14, 80));
  noWrap.append($no, $of);
  const $sec = new FakeNode(1, 'SPAN'); $sec.id = 'st-sec'; $sec.styleObj.letterSpacing = '0.88px';
  const secText = makeText('Spectra Hall', null, 12, 14, 460); $sec.append(secText);
  head.append(noWrap, makeText('   \n  '), $sec);

  const fig = new FakeNode(1, 'CANVAS'); fig.id = 'st-fig'; fig.width = 1200; fig.height = 768;
  fig.rect = { left: 0, top: 40, width: 600, height: 384, right: 600, bottom: 424 };

  const foot = new FakeNode(1, 'DIV'); foot.className = 'st-foot'; foot.rect = { left: 0, top: 424, width: 600, height: 216, right: 600, bottom: 640 };
  const live = new FakeNode(1, 'DIV'); live.className = 'st-foot-live';
  const $q = new FakeNode(1, 'H2'); $q.id = 'st-q'; $q.styleObj.fontSize = '22px'; $q.styleObj.letterSpacing = '0.22px';
  const qText = makeText('How does one spectrum give a molecule away?', [22, 43], 440, 28, 20);
  $q.append(qText);
  const $cap = new FakeNode(1, 'P'); $cap.id = 'st-cap'; $cap.styleObj.fontSize = '12.5px';
  const capStr = 'Infrared spectra of ethanol, acetone and acetic acid: B3LYP/def2-SVPD harmonic frequencies (unscaled), computed with PySCF. Each band is one kind of bond vibrating.';
  const capText = makeText(capStr, [54, 112, capStr.length], 502, 20, 20);
  $cap.append(capText);
  const $go = new FakeNode(1, 'A'); $go.className = 'st-go';
  const goSpan = new FakeNode(1, 'SPAN');
  const goText = makeText('Open Spectra Hall', null, 590, 18, 20); goSpan.append(goText);
  const goIco = new FakeNode(1, 'I'); goIco.className = 'ico-ext'; goIco.rect = { left: 150, top: 590, width: 12, height: 12, right: 162, bottom: 602 };
  $go.append(goSpan, makeText(' '), goIco);
  live.append($q, makeText('\n  '), $cap, $go);
  foot.append(live);

  // Add 12 hidden .st-foot-sizer subtrees (60 elements, 36 text nodes)
  for (let i = 0; i < 12; i++) {
    const sizer = new FakeNode(1, 'DIV'); sizer.className = 'st-foot-sizer'; sizer.styleObj.visibility = 'hidden';
    const sq = new FakeNode(1, 'DIV'); sq.className = 'st-sizer-q'; sq.styleObj.visibility = 'hidden'; sq.append(makeText(`Hidden Q ${i}`));
    const sp = new FakeNode(1, 'P'); sp.styleObj.visibility = 'hidden'; sp.append(makeText(`Hidden caption ${i}`));
    const sgo = new FakeNode(1, 'SPAN'); sgo.className = 'st-go'; sgo.styleObj.visibility = 'hidden';
    const sl = new FakeNode(1, 'SPAN'); sl.styleObj.visibility = 'hidden'; sl.append(makeText(`Hidden go ${i}`));
    sgo.append(sl); sizer.append(sq, sp, sgo); foot.append(sizer);
  }
  page.append(head, fig, foot);

  const nav = new FakeNode(1, 'DIV'); nav.className = 'st-nav';
  const bPause = new FakeNode(1, 'BUTTON'); bPause.id = 'st-pause'; bPause.setAttribute('aria-pressed', 'false');
  bPause.rect = { left: 450, top: 580, width: 38, height: 38, right: 488, bottom: 618 };
  const bPrev = new FakeNode(1, 'BUTTON'); bPrev.rect = { left: 496, top: 580, width: 38, height: 38, right: 534, bottom: 618 };
  const bNext = new FakeNode(1, 'BUTTON'); bNext.rect = { left: 542, top: 580, width: 38, height: 38, right: 580, bottom: 618 };
  nav.append(bPause, bPrev, bNext);
  plate.append(page, nav);

  const documentElement = { lang: 'en', dataset: { theme: 'light' } };
  const document = {
    documentElement,
    createElement(tag) {
      const el = new FakeNode(1, tag.toUpperCase());
      if (el.tagName === 'CANVAS') {
        el.getContext = (kind) => (kind === 'webgl' ? makeWebGL() : make2DContext());
      }
      return el;
    },
    createRange() {
      let node = null, s0 = 0, s1 = 0;
      return {
        selectNodeContents(n) { node = n; s0 = 0; s1 = n.data.length; },
        setStart(n, i) { node = n; s0 = i; },
        setEnd(n, i) { node = n; s1 = i; },
        getClientRects() {
          stats.rangeRects++;
          if (!node || s1 <= s0) return [];
          const breaks = node._lineBreaks;
          if (!breaks) {
            return [{ left: node._left0 + s0 * 7, top: node._lineTop0, width: (s1 - s0) * 7, height: node._lineH, right: node._left0 + s1 * 7 }];
          }
          const out = [];
          let lineStart = 0;
          for (let li = 0; li < breaks.length; li++) {
            const lineEnd = breaks[li];
            const a = Math.max(s0, lineStart), b = Math.min(s1, lineEnd);
            if (b > a) {
              const seg = node.data.slice(a, b).trimEnd();
              const w = seg.length * 7;
              if (w > 0) out.push({ left: node._left0 + (a - lineStart) * 7, top: node._lineTop0 + li * node._lineH, width: w, height: node._lineH, right: node._left0 + (a - lineStart) * 7 + w });
            }
            lineStart = lineEnd;
          }
          return out;
        },
      };
    },
    createTreeWalker(root, whatToShow, filter) {
      const list = [];
      const accept = typeof filter === 'function' ? filter : filter?.acceptNode?.bind(filter);
      const visit = (n) => {
        for (const c of n.childNodes) {
          const isEl = c.nodeType === 1, isTx = c.nodeType === 3;
          const shown = (isEl && (whatToShow & NF.SHOW_ELEMENT)) || (isTx && (whatToShow & NF.SHOW_TEXT));
          if (shown) {
            const res = accept ? accept(c) : NF.FILTER_ACCEPT;
            if (res === NF.FILTER_REJECT) continue;
            if (res === NF.FILTER_ACCEPT) list.push(c);
          }
          if (isEl) visit(c);
        }
      };
      visit(root);
      let idx = -1;
      return { nextNode() { idx++; return idx < list.length ? list[idx] : null; } };
    },
  };

  const sandbox = {
    window: { MOLASTRIA_CURL: C, NodeFilter: NF, devicePixelRatio: 2 },
    document,
    NodeFilter: NF,
    navigator: { webdriver: true },
    devicePixelRatio: 2,
    Path2D: class Path2D { constructor(d) { this.d = d; } },
    performance: { now: () => nowMs },
    console,
    setTimeout,
    clearTimeout,
    requestAnimationFrame(fn) { const id = ++rafId; rafQueue.set(id, fn); return id; },
    cancelAnimationFrame(id) { rafQueue.delete(id); },
    getComputedStyle(el) {
      stats.gcs++;
      if (el.closest?.('.st-foot-sizer')) stats.sizerGcs++;
      return el.styleObj;
    },
    ResizeObserver: class ResizeObserver { constructor(cb) { resizeCbs.push(cb); } observe() {} },
    MutationObserver: class MutationObserver { constructor(cb) { mutationCbs.push(cb); } observe() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
  };
  vm.runInNewContext(readFileSync(new URL('../public/home-curl.js', import.meta.url), 'utf8'), sandbox);

  let curPlate = 0;
  const plates = [
    { id: 'ir', no: 'FIG. 01', sec: 'Spectra Hall', q: 'How does one spectrum give a molecule away?', qBreaks: [22, 43], cap: capStr, capBreaks: [54, 110, capStr.length] },
    { id: 'benzene', no: 'FIG. 02', sec: 'Organic', q: 'Which carbon owns benzene’s six π electrons?', qBreaks: [24, 44], cap: 'Benzene’s three occupied π orbitals and the density they add up to.', capBreaks: [36, 67] },
    { id: 'chlorine', no: 'FIG. 12', sec: 'Mass Spectrometry', q: 'How does a cluster of peaks count the chlorines?', qBreaks: [26, 48], cap: 'Chlorine has two stable isotopes. With n chlorines the cluster follows the binomial distribution.', capBreaks: [49, 97] },
  ];
  const applyPlate = (i) => {
    curPlate = ((i % plates.length) + plates.length) % plates.length;
    const p = plates[curPlate];
    noText.data = p.no; secText.data = p.sec;
    qText.data = p.q; qText._lineBreaks = p.qBreaks;
    capText.data = p.cap; capText._lineBreaks = p.capBreaks;
  };
  const host = {
    turn(dir, to = curPlate + dir) {
      const prev = curPlate;
      applyPlate(to);
      return () => applyPlate(prev);
    },
    allowed: () => true,
    reduce: () => false,
    hold() {},
    plateKey: () => plates[curPlate].id,
  };
  const api = sandbox.window.MolAstriaCurl(plate, host);
  const curlCv = plate.childNodes.find((c) => c.classList.contains('st-curl'));
  const resetStats = () => { stats.gcs = 0; stats.sizerGcs = 0; stats.rangeRects = 0; stats.figRects = 0; stats.fillTexts.length = 0; stats.drawImages.length = 0; };
  const flushOneRaf = () => {
    nowMs += 16;
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, fn] of entries) fn(nowMs);
  };
  return { api, plate, curlCv, stats, resetStats, flushOneRaf, resizeCbs, mutationCbs, documentElement, plates };
}

test('snap() skips .st-foot-sizer subtrees, reuses canvas rect, and extracts multi-line text accurately', () => {
  const h = createCurlHarness();
  h.api.play(1);
  assert.equal(h.stats.sizerGcs, 0, 'never queries getComputedStyle on .st-foot-sizer nodes');
  assert.ok(h.stats.gcs <= 35, `expected <= 35 getComputedStyle calls, got ${h.stats.gcs}`);
  assert.ok(h.stats.rangeRects <= 25, `expected <= 25 Range.getClientRects calls, got ${h.stats.rangeRects}`);
  assert.equal(h.stats.figRects, 1, 'measures #st-fig bounding rect once per capture');

  // Verify line-level text slicing matches exact multi-line breaks and preserves letter-spacing
  const qLines = h.stats.fillTexts.filter((t) => t.font.includes('22px'));
  assert.deepEqual(qLines.map((t) => t.str), ['How does one spectrum', 'give a molecule away?']);
  assert.equal(qLines[0].letterSpacing, '0.22px');

  const capLines = h.stats.fillTexts.filter((t) => t.font.includes('12.5px'));
  assert.deepEqual(capLines.map((t) => t.str), [
    'Infrared spectra of ethanol, acetone and acetic acid:',
    'B3LYP/def2-SVPD harmonic frequencies (unscaled), computed',
    'with PySCF. Each band is one kind of bond vibrating.',
  ]);
  const noLine = h.stats.fillTexts.find((t) => t.str === 'FIG. 01');
  assert.ok(noLine && noLine.letterSpacing === '1.54px', 'preserves .st-head letter-spacing');
});

test('backward turns defer uncached second capture to next rAF and avoid post-mutation capture when cached', () => {
  const h = createCurlHarness();
  // Uncached backward turn from plate 0 -> plate 2
  h.api.play(-1);
  assert.equal(h.curlCv.hidden, true, 'curl canvas stays hidden until deferred capture runs on next rAF');
  assert.ok(h.stats.gcs <= 35, `uncached backward turn runs only 1 capture synchronously (got ${h.stats.gcs} gcs)`);
  const syncGcs = h.stats.gcs;

  // Next animation frame runs the deferred capture and unhides the curl canvas
  h.flushOneRaf();
  assert.equal(h.curlCv.hidden, false, 'curl canvas unhides after deferred capture');
  assert.equal(h.stats.gcs, syncGcs * 2, 'second capture runs on the next animation frame');
  h.api.finish();

  // Now both plate 0 and plate 2 are cached; turning forward to plate 0 then backward to plate 2 hits cache
  h.api.play(1);
  h.api.finish();
  h.resetStats();
  h.api.play(-1);
  assert.equal(h.curlCv.hidden, false, 'cached backward turn unhides immediately');
  assert.equal(h.stats.gcs, 0, 'cached backward turn executes zero getComputedStyle calls');
  assert.equal(h.stats.rangeRects, 0, 'cached backward turn executes zero Range.getClientRects calls');
  assert.ok(h.stats.drawImages.length >= 4, 'composites cached chrome and live #st-fig canvas');
});

test('chrome cache invalidates on resize, theme change, and webglcontextlost', () => {
  const h = createCurlHarness();
  h.api.play(1); h.api.finish(); // caches plate 0
  h.api.play(-1); h.flushOneRaf(); h.api.finish(); // caches plate 1 -> back to plate 0

  // Trigger theme change via MutationObserver
  h.documentElement.dataset.theme = 'dark';
  for (const cb of h.mutationCbs) cb();
  h.resetStats();
  h.api.play(1);
  assert.ok(h.stats.gcs > 0, 'theme change invalidates cached chrome');
  h.api.finish();

  // Trigger resize via ResizeObserver
  for (const cb of h.resizeCbs) cb();
  h.resetStats();
  h.api.play(1);
  assert.ok(h.stats.gcs > 0, 'resize invalidates cached chrome');
  h.api.finish();

  // Trigger webglcontextlost
  h.curlCv.dispatch('webglcontextlost', { preventDefault() {} });
  assert.equal(h.curlCv.hidden, true);
});
