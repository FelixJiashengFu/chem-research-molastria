// node --test tools/raf-coalescing-test.mjs
// Regression tests for per-module rAF coalescing and camera redraw decoupling across:
//   - public/md/md-deepmd.js
//   - public/qchem/app/index.html (#mol3d, #modeCv, #siCv) + tools/vendor-qchem.ts
//   - public/qchem/play-3d.js (stage3d rotation & VSEPR handle drag)
//   - public/qchem/play-wave2d.js (wall stroke coalescing & gap-free line painting)
//   - public/optics/optics.js + public/optics/optics-demos.js (dirty-flag later() scheduler)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));
const pub = new URL('../public/', import.meta.url);
const readPub = (p) => fs.readFileSync(new URL(p, pub), 'utf8');

function createRafHarness() {
  let nextId = 1;
  const queue = new Map();
  let rafCalls = 0;
  let cancelCalls = 0;
  return {
    requestAnimationFrame(fn) {
      rafCalls++;
      const id = nextId++;
      queue.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      cancelCalls++;
      queue.delete(id);
    },
    flush(ts = 16) {
      const entries = [...queue.entries()];
      queue.clear();
      for (const [, fn] of entries) fn(ts);
      return entries.length;
    },
    pending() {
      return queue.size;
    },
    stats() {
      return { rafCalls, cancelCalls };
    },
    resetStats() {
      rafCalls = 0;
      cancelCalls = 0;
    },
  };
}

function createFakeCtx(onDraw) {
  const grad = { addColorStop() {} };
  return {
    setTransform() {},
    clearRect() { onDraw?.('clearRect'); },
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    fill() {},
    stroke() {},
    fillRect() {},
    strokeRect() {},
    fillText() {},
    strokeText() {},
    setLineDash() {},
    drawImage() {},
    createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
    putImageData() {},
    createLinearGradient() { return grad; },
    createRadialGradient() { return grad; },
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    imageSmoothingEnabled: true,
  };
}

function createEmitter(extra = {}) {
  const listeners = new Map();
  return {
    dataset: {},
    style: {},
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      contains(c) { return this._set.has(c); },
      toggle(c, on) { if (on) this._set.add(c); else this._set.delete(c); },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, ev = {}) {
      const e = { type, preventDefault() {}, ...ev };
      const prop = this['on' + type];
      if (typeof prop === 'function') prop(e);
      for (const fn of listeners.get(type) || []) fn(e);
    },
    setAttribute() {},
    toggleAttribute() {},
    setPointerCapture() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 400, height: 400 }; },
    ...extra,
  };
}

// ── 1. public/md/md-deepmd.js ────────────────────────────────────────────────
test('md-deepmd.js: coalesces pointermove/wheel to 1 view draw per frame and skips chart/DOM updates', async () => {
  const raf = createRafHarness();
  let viewDraws = 0;
  let chartDraws = 0;
  let statWrites = 0;

  const makeStatNode = () => {
    let val = '—';
    return {
      get textContent() { return val; },
      set textContent(v) { statWrites++; val = String(v); },
    };
  };

  const viewCanvas = createEmitter({
    clientWidth: 420,
    clientHeight: 360,
    width: 0,
    height: 0,
    getContext: () => createFakeCtx((op) => { if (op === 'clearRect') viewDraws++; }),
  });
  const traceCanvas = createEmitter({
    clientWidth: 420,
    clientHeight: 160,
    width: 0,
    height: 0,
    getContext: () => createFakeCtx((op) => { if (op === 'clearRect') chartDraws++; }),
  });

  const nodes = {
    view: viewCanvas,
    trace: traceCanvas,
    time: makeStatNode(),
    cc: makeStatNode(),
    tk: makeStatNode(),
    de: makeStatNode(),
    q3: makeStatNode(),
    status: { textContent: '' },
    hash: { textContent: '' },
    'temp-label': { textContent: '300 K' },
    temp: { value: '300', disabled: false },
    seek: { max: 0, value: 0, disabled: false },
    go: { textContent: 'Run', disabled: false },
    step: { disabled: false },
    reset: { disabled: false },
    hydrogen: { checked: true, disabled: false },
    forces: { checked: false, disabled: false },
    viewbar: {},
    side: { disabled: false },
    csv: { disabled: false },
    xyz: { disabled: false },
  };

  const root = {
    innerHTML: '',
    dataset: {},
    querySelector(sel) {
      const m = /\[data-dp="([^"]+)"\]/.exec(sel);
      return m ? nodes[m[1]] : null;
    },
    querySelectorAll() {
      return Object.values(nodes).filter((n) => 'disabled' in n);
    },
  };

  // Synthetic cyclohexane frame values (115 float64s)
  const frameVals = new Float64Array(115);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    frameVals[i * 3] = 1.4 * Math.cos(a);
    frameVals[i * 3 + 1] = 1.4 * Math.sin(a);
    frameVals[i * 3 + 2] = (i % 2 ? 0.25 : -0.25);
  }
  for (let i = 6; i < 18; i++) {
    const c = Math.floor((i - 6) / 2);
    frameVals[i * 3] = frameVals[c * 3] * 1.4;
    frameVals[i * 3 + 1] = frameVals[c * 3 + 1] * 1.4;
    frameVals[i * 3 + 2] = frameVals[c * 3 + 2] + (i % 2 ? 0.8 : -0.8);
  }
  frameVals[108] = 0.0;
  frameVals[109] = -10.0;
  frameVals[110] = 0.5;
  frameVals[111] = -9.5;
  frameVals[112] = 300.0;
  frameVals[113] = 1.53;
  frameVals[114] = 0.24;

  const mockExports = {
    reset() { frameVals[108] = 0; return 1; },
    advance() { frameVals[108] += 0.5; return 1; },
    read_value(i) { return frameVals[i]; },
  };

  const sandbox = {
    window: {
      MD_CHAIR_MODEL: { wasm: Buffer.from([0]).toString('base64'), sha: 'abc123' },
    },
    document: {
      currentScript: null,
      hidden: false,
      addEventListener() {},
      createElement: () => ({}),
      head: { append() {} },
    },
    devicePixelRatio: 1,
    URL,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    Uint8Array,
    Float64Array,
    Math,
    Number,
    Object,
    Array,
    Error,
    ResizeObserver: class { observe() {} },
    WebAssembly: { instantiate: async () => ({ instance: { exports: mockExports } }) },
    requestAnimationFrame: raf.requestAnimationFrame,
    cancelAnimationFrame: raf.cancelAnimationFrame,
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(readPub('md/md-deepmd.js'), sandbox, { filename: 'public/md/md-deepmd.js' });
  sandbox.window.MolAstriaDP(root, (_zh, en) => en);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(root.dataset.ready, 'true');
  assert.equal(viewDraws, 1);
  assert.equal(chartDraws, 1);

  // Reset counters after initial paint
  viewDraws = 0;
  chartDraws = 0;
  statWrites = 0;
  raf.resetStats();

  // 20 synthetic pointermove events in one animation frame
  viewCanvas.dispatch('pointerdown', { pointerId: 1, clientX: 100, clientY: 100 });
  for (let i = 1; i <= 20; i++) {
    viewCanvas.dispatch('pointermove', { pointerId: 1, clientX: 100 + i * 3, clientY: 100 + i * 2 });
  }
  assert.equal(viewDraws, 0, 'pointermove must not draw synchronously when rAF is available');
  assert.equal(raf.stats().rafCalls, 1, '20 pointermove events must schedule only 1 rAF');
  assert.equal(raf.stats().cancelCalls, 0, 'must not cancel/requeue on pointermove');

  raf.flush();
  assert.equal(viewDraws, 1, 'flushing rAF draws 3D molecule exactly once');
  assert.equal(chartDraws, 0, 'pointermove must not repaint trajectory chart');
  assert.equal(statWrites, 0, 'pointermove must not mutate stat DOM nodes');

  // 20 synthetic wheel events in one animation frame
  viewDraws = 0;
  raf.resetStats();
  for (let i = 0; i < 20; i++) {
    viewCanvas.dispatch('wheel', { deltaY: -10 });
  }
  assert.equal(viewDraws, 0, 'wheel must not draw synchronously when rAF is available');
  assert.equal(raf.stats().rafCalls, 1, '20 wheel events must schedule only 1 rAF');
  raf.flush();
  assert.equal(viewDraws, 1, 'flushing rAF after wheel draws 3D molecule once');
  assert.equal(chartDraws, 0, 'wheel must not repaint trajectory chart');
  assert.equal(statWrites, 0, 'wheel must not mutate stat DOM nodes');

  // View-only controls (hydrogen, forces, side, keydown incl. Home) use paintView()
  viewDraws = 0;
  nodes.hydrogen.onchange({ target: { checked: false } });
  nodes.forces.onchange({ target: { checked: true } });
  nodes.side.onclick();
  viewCanvas.dispatch('keydown', { key: 'ArrowRight' });
  viewCanvas.dispatch('keydown', { key: 'Home' });
  assert.equal(viewDraws, 5, 'view-only controls redraw 3D view');
  assert.equal(chartDraws, 0, 'view-only controls must not repaint chart');
  assert.equal(statWrites, 0, 'view-only controls must not mutate stat DOM nodes');

  // Pending view rAF is cancelled by paint() (e.g. step)
  viewDraws = 0;
  chartDraws = 0;
  viewCanvas.dispatch('pointermove', { pointerId: 1, clientX: 200, clientY: 150 });
  assert.equal(raf.pending(), 1);
  nodes.step.onclick();
  assert.equal(raf.pending(), 0, 'paint() must cancel pending view rAF');
  assert.equal(viewDraws, 1);
  assert.equal(chartDraws, 1);
  raf.flush();
  assert.equal(viewDraws, 1, 'flushing after cancellation must not double-draw');
});

// ── 2. public/qchem/app/index.html (#mol3d, #modeCv, #siCv) ──────────────────
function extractBlock(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, `missing block start: ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end >= 0, `missing block end: ${endMarker}`);
  return source.slice(start, end + endMarker.length);
}

test('qchem/app/index.html: #mol3d, #modeCv, and #siCv coalesce 20 pointermoves to 1 rAF and cancel on keydown', () => {
  const html = readPub('qchem/app/index.html');

  // #mol3d
  {
    const code = extractBlock(
      html,
      "(function () {\n  const cv = $('mol3d');",
      "    else if (d === 'reset') step(0, 0, true);\n  });\n})();",
    );
    const raf = createRafHarness();
    const cv = createEmitter();
    let draws = 0;
    const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const sandbox = {
      $: (id) => (id === 'mol3d' ? cv : null),
      document: { querySelector: () => null },
      S: { R3: I3.slice() },
      g3: {},
      rotX: () => I3,
      rotY: () => I3,
      matMul3: (a, b) => b,
      draw3D: () => { draws++; },
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
    };
    vm.runInNewContext(code, sandbox);
    cv.dispatch('pointerdown', { pointerId: 1, clientX: 10, clientY: 10 });
    for (let i = 1; i <= 20; i++) cv.dispatch('pointermove', { pointerId: 1, clientX: 10 + i * 2, clientY: 10 + i });
    assert.equal(draws, 0);
    assert.equal(raf.stats().rafCalls, 1);
    raf.flush();
    assert.equal(draws, 1);
    // Immediate keydown cancels pending rAF
    cv.dispatch('pointermove', { pointerId: 1, clientX: 80, clientY: 40 });
    assert.equal(raf.pending(), 1);
    cv.dispatch('keydown', { key: 'ArrowRight' });
    assert.equal(raf.pending(), 0);
    assert.equal(draws, 2);
    raf.flush();
    assert.equal(draws, 2);
  }

  // #modeCv
  {
    const code = extractBlock(
      html,
      "(function () {\n  const cv = $('modeCv');",
      "  $('modeArrows').addEventListener('change', () => { cancelDraw(); if (modeMotion.isPaused()) redrawModeStatic(); });\n})();",
    );
    const raf = createRafHarness();
    const cv = createEmitter();
    const amp = createEmitter();
    const arrows = createEmitter();
    let draws = 0;
    const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const sandbox = {
      $: (id) => ({ modeCv: cv, modeAmp: amp, modeArrows: arrows }[id] || null),
      document: { querySelector: () => null },
      modeR: I3.slice(),
      modeMotion: { isPaused: () => true },
      rotX: () => I3,
      rotY: () => I3,
      matMul3: (a, b) => b,
      redrawModeStatic: () => { draws++; },
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
    };
    vm.runInNewContext(code, sandbox);
    cv.dispatch('pointerdown', { pointerId: 1, clientX: 10, clientY: 10 });
    for (let i = 1; i <= 20; i++) cv.dispatch('pointermove', { pointerId: 1, clientX: 10 + i * 2, clientY: 10 + i });
    assert.equal(draws, 0);
    assert.equal(raf.stats().rafCalls, 1);
    raf.flush();
    assert.equal(draws, 1);
    cv.dispatch('pointermove', { pointerId: 1, clientX: 80, clientY: 40 });
    assert.equal(raf.pending(), 1);
    cv.dispatch('keydown', { key: 'ArrowLeft' });
    assert.equal(raf.pending(), 0);
    assert.equal(draws, 2);
    raf.flush();
    assert.equal(draws, 2);
  }

  // #siCv
  {
    const code = extractBlock(
      html,
      "{ // 拖动旋转\n  const cv = $('siCv');",
      "    else if (d === 'reset') step(0, 0, true);\n  });\n}",
    );
    const raf = createRafHarness();
    const cv = createEmitter();
    let draws = 0;
    const sandbox = {
      $: (id) => (id === 'siCv' ? cv : null),
      document: { querySelector: () => null },
      QDS: { rot: [0.4, 0.35] },
      siDraw: () => { draws++; },
      requestAnimationFrame: raf.requestAnimationFrame,
      cancelAnimationFrame: raf.cancelAnimationFrame,
    };
    vm.runInNewContext(code, sandbox);
    cv.dispatch('pointerdown', { pointerId: 1, clientX: 10, clientY: 10 });
    for (let i = 1; i <= 20; i++) cv.dispatch('pointermove', { pointerId: 1, clientX: 10 + i * 2, clientY: 10 + i });
    assert.equal(draws, 0);
    assert.equal(raf.stats().rafCalls, 1);
    raf.flush();
    assert.equal(draws, 1);
    cv.dispatch('pointermove', { pointerId: 1, clientX: 80, clientY: 40 });
    assert.equal(raf.pending(), 1);
    cv.dispatch('keydown', { key: 'ArrowUp' });
    assert.equal(raf.pending(), 0);
    assert.equal(draws, 2);
    raf.flush();
    assert.equal(draws, 2);
  }
});

test('vendor-qchem.ts restores module semantics and is idempotent without editing the source tree', (t) => {
  const before = readPub('qchem/app/index.html');
  assert.match(before, /aria-label="计算模块"/);
  assert.match(before, /"计算模块": "Calculation modules"/);
  const temp = fs.mkdtempSync(join(tmpdir(), 'molastria-qchem-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const dest = join(temp, 'public/qchem/app');
  fs.mkdirSync(dest, { recursive: true });
  fs.mkdirSync(join(temp, 'tools'));
  fs.copyFileSync(join(repoRoot, 'tools/vendor-qchem.ts'), join(temp, 'tools/vendor-qchem.ts'));
  const htmlFile = join(dest, 'index.html');
  fs.writeFileSync(htmlFile, before.replace(' aria-label="计算模块"', '').replace('"计算模块": "Calculation modules", ', ''));
  for (let i = 0; i < 2; i++) {
    execFileSync(process.execPath, ['tools/vendor-qchem.ts', '--in-place'], { cwd: temp, stdio: 'pipe' });
    assert.equal(fs.readFileSync(htmlFile, 'utf8'), before);
  }
});

test('qchem/app/index.html: fitCanvas guards dimension/style writes, handles DPR changes, and caches parent width via ResizeObserver', () => {
  const html = readPub('qchem/app/index.html');
  const code = extractBlock(
    html,
    'let _parentWidthCache = new WeakMap();',
    '  if (typeof ctx.setLineDash === \'function\') ctx.setLineDash([]);\n  return ctx;\n}',
  );

  // Part A: With ResizeObserver present
  {
    let roCallback = null;
    const observed = [];
    let clientWidthReads = 0;
    let curParentW = 480;
    const parent = {
      get clientWidth() { clientWidthReads++; return curParentW; },
    };
    const writes = { width: 0, height: 0, styleWidth: 0, styleMaxWidth: 0, styleHeight: 0 };
    let _w = 0, _h = 0, _sw = '', _smw = '', _sh = '';
    const transformCalls = [];
    const lineDashCalls = [];
    const ctx = {
      globalAlpha: 0.3,
      setTransform(...a) { transformCalls.push(a); },
      setLineDash(d) { lineDashCalls.push(d); },
    };
    const cv = {
      parentElement: parent,
      style: {
        get width() { return _sw; },
        set width(v) { writes.styleWidth++; _sw = v; },
        get maxWidth() { return _smw; },
        set maxWidth(v) { writes.styleMaxWidth++; _smw = v; },
        get height() { return _sh; },
        set height(v) { writes.styleHeight++; _sh = v; },
      },
      get width() { return _w; },
      set width(v) { writes.width++; _w = v; },
      get height() { return _h; },
      set height(v) { writes.height++; _h = v; },
      getContext: () => ctx,
    };

    const sandbox = {
      window: { devicePixelRatio: 1 },
      ResizeObserver: class {
        constructor(cb) { roCallback = cb; }
        observe(el) { observed.push(el); }
      },
      WeakMap,
      WeakSet,
      Math,
    };
    vm.runInNewContext(code + '\nthis._fitCanvas = fitCanvas; this._canvasParentWidth = canvasParentWidth; this._clearParentWidthCache = clearParentWidthCache;', sandbox);

    // First call: populates cache, observes parent, writes styles & dimensions once
    const w1 = sandbox._canvasParentWidth(cv);
    assert.equal(w1, 480);
    assert.equal(clientWidthReads, 1);
    assert.deepEqual(observed, [parent]);
    sandbox._fitCanvas(cv, w1, 300);
    assert.equal(clientWidthReads, 1, 'fitCanvas reuses cached parent width');
    assert.deepEqual(writes, { width: 1, height: 1, styleWidth: 1, styleMaxWidth: 1, styleHeight: 1 });
    assert.equal(_w, 480);
    assert.equal(_h, 300);
    assert.equal(ctx.globalAlpha, 1);
    assert.deepEqual(Array.from(lineDashCalls.at(-1)), []);

    // Steady-state calls: 0 writes, 0 clientWidth reads, still resets transform/globalAlpha/lineDash
    ctx.globalAlpha = 0.5;
    for (let i = 0; i < 10; i++) {
      const w = sandbox._canvasParentWidth(cv);
      sandbox._fitCanvas(cv, w, 300);
    }
    assert.equal(clientWidthReads, 1, 'steady-state calls perform 0 clientWidth reads');
    assert.deepEqual(writes, { width: 1, height: 1, styleWidth: 1, styleMaxWidth: 1, styleHeight: 1 }, 'steady-state calls perform 0 dimension/style writes');
    assert.equal(transformCalls.length, 11);
    assert.equal(ctx.globalAlpha, 1);

    // DPR change (1x -> 2x): resizes backing store cleanly without rewriting styles
    sandbox.window.devicePixelRatio = 2;
    sandbox._fitCanvas(cv, 480, 300);
    assert.equal(_w, 960);
    assert.equal(_h, 600);
    assert.equal(writes.width, 2);
    assert.equal(writes.height, 2);
    assert.equal(writes.styleMaxWidth, 1);
    assert.deepEqual(transformCalls.at(-1), [2, 0, 0, 2, 0, 0]);

    // ResizeObserver updates cached width
    curParentW = 360;
    roCallback([{ target: parent }]);
    assert.equal(sandbox._canvasParentWidth(cv), 360);
    sandbox._fitCanvas(cv, 360, 300);
    assert.equal(_w, 720);
    assert.equal(_smw, '360px');

    // clearParentWidthCache() forces lazy re-read
    const readsBeforeClear = clientWidthReads;
    curParentW = 420;
    sandbox._clearParentWidthCache();
    assert.equal(sandbox._canvasParentWidth(cv), 420);
    assert.equal(clientWidthReads, readsBeforeClear + 1);
    assert.equal(observed.length, 1, 'parent is not double-observed after cache clear');

    // Hidden tab (clientWidth === 0) clamps to 60 and does not cache 0
    curParentW = 0;
    sandbox._clearParentWidthCache();
    assert.equal(sandbox._canvasParentWidth(cv), 0);
    sandbox._fitCanvas(cv, 0, 0);
    assert.equal(_smw, '60px');
    assert.equal(_w, 120);
  }

  // Part B: Fallback without ResizeObserver reads clientWidth directly
  {
    let reads = 0;
    const cv = { parentElement: { get clientWidth() { reads++; return 320; } } };
    const sandbox = { window: { devicePixelRatio: 1 }, WeakMap, WeakSet, Math };
    vm.runInNewContext(code + '\nthis._canvasParentWidth = canvasParentWidth;', sandbox);
    assert.equal(sandbox._canvasParentWidth(cv), 320);
    assert.equal(sandbox._canvasParentWidth(cv), 320);
    assert.equal(reads, 2, 'without ResizeObserver, falls back to direct clientWidth reads');
  }
});

test('qchem/app/index.html: modeFrame pauses when document.hidden or offscreen and resumes smoothly without jumping phase', () => {
  const html = readPub('qchem/app/index.html');
  const code = extractBlock(
    html,
    'let modeRAF = null, modeR = null, modePhase = 0, modeLastT = null, modeInView = true;',
    '  drawMode(Math.sin(modePhase));\n  modeRAF = requestAnimationFrame(modeFrame);\n}',
  );

  const raf = createRafHarness();
  const docListeners = new Map();
  let ioCallback = null;
  const drawn = [];
  let userPaused = false;
  const viewEs = createEmitter();
  viewEs.classList.add('on');
  const modeCv = createEmitter();

  const doc = {
    hidden: false,
    documentElement: { lang: 'en', dataset: {} },
    querySelector: () => null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatch(type) {
      for (const fn of docListeners.get(type) || []) fn({});
    },
  };

  const sandbox = {
    window: {
      MolAstriaWidgets: {
        motionControl: () => ({ isPaused: () => userPaused }),
      },
      addEventListener() {},
    },
    document: doc,
    IntersectionObserver: class {
      constructor(cb) { ioCallback = cb; }
      observe() {}
    },
    $: (id) => ({ 'view-es': viewEs, modeCv }[id] || null),
    S: { res: { freq: { modes: [{}] } } },
    drawMode: (s) => drawn.push(s),
    requestAnimationFrame: raf.requestAnimationFrame,
    cancelAnimationFrame: raf.cancelAnimationFrame,
    Math,
  };
  vm.runInNewContext(code + '\nthis._start = startModeAnim; this._stop = stopModeAnim; this._phase = () => modePhase;', sandbox);

  // Start and run two frames at t=1000 and t=1050
  sandbox._start();
  assert.equal(raf.pending(), 1);
  raf.flush(1000);
  raf.flush(1050);
  const phaseBeforeHide = sandbox._phase();
  assert.ok(phaseBeforeHide > 0);
  assert.equal(drawn.length, 2);

  // Hide document -> pauses and cancels pending rAF
  doc.hidden = true;
  doc.dispatch('visibilitychange');
  assert.equal(raf.pending(), 0, 'visibilitychange hidden cancels modeRAF');

  // Resume 10 seconds later -> modeLastT was reset so phase does NOT jump on first resumed frame
  doc.hidden = false;
  doc.dispatch('visibilitychange');
  assert.equal(raf.pending(), 1, 'visibilitychange visible resumes modeRAF');
  raf.flush(11050);
  assert.equal(sandbox._phase(), phaseBeforeHide, 'phase must not jump across hidden interval');

  // Leave viewport via IntersectionObserver -> pauses
  ioCallback([{ isIntersecting: false, intersectionRatio: 0 }]);
  assert.equal(raf.pending(), 0, 'leaving viewport cancels modeRAF');

  // Re-enter viewport while user paused -> modeMotion.isPaused() stays authoritative
  userPaused = true;
  ioCallback([{ isIntersecting: true, intersectionRatio: 1 }]);
  assert.equal(raf.pending(), 0, 're-entering viewport while user-paused must not start modeRAF');

  // Unpause user and re-enter -> resumes
  userPaused = false;
  ioCallback([{ isIntersecting: true, intersectionRatio: 1 }]);
  assert.equal(raf.pending(), 1, 're-entering viewport when not paused resumes modeRAF');
});

test('qchem/app/index.html: cached getMolGeom, getModeDmax, getSiBonds match uncached values and redrawPlane reuses offscreen buffers', () => {
  const html = readPub('qchem/app/index.html');

  // 1. getMolGeom & getModeDmax parity
  const geomCode = extractBlock(html, 'const _molGeomCache = new WeakMap();', '  _molGeomCache.set(atoms, g);\n  return g;\n}');
  const dmaxCode = extractBlock(html, 'const _modeDmaxCache = new WeakMap();', '  _modeDmaxCache.set(md, dmax);\n  return dmax;\n}');
  const siCode = extractBlock(html, 'const _siBondCache = new WeakMap();', '  _siBondCache.set(atoms, bonds);\n  return bonds;\n}');

  const sandbox = {
    WeakMap,
    Math,
    ELEM: { O: ['#f00', 0.66], H: ['#fff', 0.31], C: ['#888', 0.76] },
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    centroid: (P) => { const c = [0, 0, 0]; for (const p of P) for (let d = 0; d < 3; d++) c[d] += p[d] / P.length; return c; },
  };
  vm.runInNewContext(geomCode + '\n' + dmaxCode + '\n' + siCode + '\nthis._getMolGeom = getMolGeom; this._getModeDmax = getModeDmax; this._getSiBonds = getSiBonds;', sandbox);

  const h2o = [
    { sym: 'O', r: [0, 0, 0] },
    { sym: 'H', r: [0.757, 0.586, 0] },
    { sym: 'H', r: [-0.757, 0.586, 0] },
  ];
  const g1 = sandbox._getMolGeom(h2o);
  const g2 = sandbox._getMolGeom(h2o);
  assert.strictEqual(g1, g2, 'getMolGeom returns cached object for same atoms array');
  assert.deepEqual(Array.from(g1.bonds, b => Array.from(b)), [[1, 0], [2, 0]]);
  assert.ok(Math.abs(g1.center[0]) < 1e-12);
  assert.ok(Math.abs(g1.center[1] - (0.586 * 2) / 3) < 1e-12);

  const md = { disp: [0, 0.1, 0, 0.3, 0.4, 0, -0.3, 0.4, 0] };
  assert.ok(Math.abs(sandbox._getModeDmax(md, 3) - 0.5) < 1e-12);
  assert.ok(Math.abs(sandbox._getModeDmax(md, 3) - 0.5) < 1e-12);

  const siCluster = [
    { sym: 'Si', r: [0, 0, 0] },
    { sym: 'Si', r: [2.35, 0, 0] },
    { sym: 'H', r: [-1.48, 0, 0] },
    { sym: 'H', r: [-1.48, 0.8, 0] }, // H-H pair must be skipped
  ];
  const sb1 = sandbox._getSiBonds(siCluster);
  const sb2 = sandbox._getSiBonds(siCluster);
  assert.strictEqual(sb1, sb2, 'getSiBonds returns cached array for same cluster');
  assert.deepEqual(Array.from(sb1, b => Array.from(b)), [[0, 1], [0, 2], [0, 3]]);

  // 2. redrawPlane reuses offscreen canvas & ImageData (only resizes on N change) and reuses 300x10 colorbar ImageData
  const planeCode = extractBlock(
    html,
    'let _planeOff = null, _planeOctx = null, _planeImg = null, _planeImgN = 0, _cbarImg = null;',
    '  const ci = _cbarImg;',
  );
  let offCanvasCreates = 0;
  let planeImgCreates = 0;
  let cbarImgCreates = 0;
  const mainCtx = createFakeCtx();
  const cbarCtx = createFakeCtx();
  cbarCtx.createImageData = (w, h) => { cbarImgCreates++; return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; };
  const plotCv = { parentElement: { clientWidth: 400 } };
  const cbarCv = { getContext: () => cbarCtx };
  const makePl = (N) => ({
    data: new Float64Array(N * N),
    req: { nx: N, ny: N, kind: 'mo' },
    g: { origin: [0, 0, 0], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1], halfW: 3, halfH: 3 },
  });
  const planeSandbox = {
    S: { res: { atoms: h2o, restricted: true, spins: [{ eps: [0], occ: [2], comp: [[]] }] }, sel: { spin: 0, index: 0 }, pl: makePl(16) },
    $: (id) => ({ plot: plotCv, cbar: cbarCv, contours: { checked: false }, cbMin: {}, cbMax: {}, plotTitle: {} }[id] || {}),
    canvasParentWidth: () => 400,
    fitCanvas: () => mainCtx,
    scaleFor: () => ({ lut: new Uint8ClampedArray(256 * 3), map: () => 0.5, min: '0', max: '1', unit: '', levels: [] }),
    contourPath() {},
    sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
    dot3: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
    ELEM: { O: ['#f00', 0.66], H: ['#fff', 0.31] },
    document: {
      createElement(tag) {
        if (tag === 'canvas') {
          offCanvasCreates++;
          const octx = createFakeCtx();
          octx.createImageData = (w, h) => { planeImgCreates++; return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; };
          return { width: 0, height: 0, getContext: () => octx };
        }
        return {};
      },
    },
    Math,
  };
  vm.runInNewContext(planeCode + '\n  cctx.putImageData(ci, 0, 0);\n}\nthis._redrawPlane = redrawPlane;', planeSandbox);

  planeSandbox._redrawPlane();
  planeSandbox._redrawPlane();
  planeSandbox._redrawPlane();
  assert.equal(offCanvasCreates, 1, 'redrawPlane allocates offscreen canvas once');
  assert.equal(planeImgCreates, 1, 'redrawPlane reuses offscreen ImageData for same N');
  assert.equal(cbarImgCreates, 1, 'redrawPlane reuses 300x10 colorbar ImageData');

  // Changing N reallocates only the plane ImageData, not the offscreen canvas or colorbar
  planeSandbox.S.pl = makePl(32);
  planeSandbox._redrawPlane();
  assert.equal(offCanvasCreates, 1, 'changing N reuses existing offscreen canvas');
  assert.equal(planeImgCreates, 2, 'changing N reallocates plane ImageData');
  assert.equal(cbarImgCreates, 1, 'changing N keeps existing colorbar ImageData');
});

// ── 3. public/qchem/play-3d.js ───────────────────────────────────────────────
test('play-3d.js: stage3d coalesces rotation & handle drags and commits final handle coordinates on pointerup', () => {
  const raf = createRafHarness();
  let drawCount = 0;
  const cv = createEmitter({
    clientWidth: 600,
    clientHeight: 432,
    width: 600,
    height: 432,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 432 }),
  });
  const fakeCtx = createFakeCtx();
  const makeEl = (tag = 'div') => ({
    tagName: tag.toUpperCase(),
    dataset: {},
    style: {},
    hidden: false,
    textContent: '',
    children: [],
    append(...kids) { this.children.push(...kids); },
    replaceChildren(...kids) { this.children = [...kids]; },
    addEventListener() {},
    setAttribute() {},
    toggleAttribute() {},
  });
  const byId = {
    '#vs-cv': cv,
    '#vs-msg': makeEl('p'),
    '#vs-read': makeEl('dl'),
    '#vs-ask': makeEl('div'),
    '#vs-choices': makeEl('div'),
    '#vs-task': makeEl('p'),
    '#vs-levels': makeEl('div'),
    '#vs-new': makeEl('button'),
    '#vs-auto': makeEl('button'),
    '#vs-view': makeEl('button'),
  };

  const sandbox = {
    window: {},
    document: { createElement: (tag) => makeEl(tag), documentElement: { dataset: {} } },
    location: { origin: 'http://localhost' },
    matchMedia: () => ({ matches: true }),
    performance: { now: () => 0 },
    requestAnimationFrame: raf.requestAnimationFrame,
    cancelAnimationFrame: raf.cancelAnimationFrame,
    Math,
    JSON,
    Map,
    Array,
    Object,
    Number,
    String,
    Boolean,
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(readPub('qchem/play-3d-models.js'), sandbox, { filename: 'public/qchem/play-3d-models.js' });
  vm.runInNewContext(readPub('qchem/play-3d.js'), sandbox, { filename: 'public/qchem/play-3d.js' });

  const kit = {
    $: (sel) => byId[sel] || makeEl(),
    $$: () => [],
    t: (s) => s,
    en: false,
    pick: (arr) => arr[0],
    say() {},
    noTr: (_tag, txt) => makeEl('span'),
    fit: () => { drawCount++; return { ctx: fakeCtx, w: 600, h: 432 }; },
    colors: () => ({ strong: '#fff', muted: '#999', gold: '#fc0', violet: '#86d', paper: '#111', ink: '#fff', ink2: '#ccc', accent: '#09f', info: '#09f' }),
    font: () => '12px sans-serif',
    toRGB: () => [128, 128, 200],
    board: () => ({ hit() {}, miss() {} }),
    best: {},
    save() {},
    renderBest() {},
  };

  const games = sandbox.window.MOLASTRIA_PLAY_3D(kit);
  games.vsepr.init();
  assert.ok(drawCount >= 1);

  // Part A: Rotation drag on blank canvas area (far corner)
  drawCount = 0;
  raf.resetStats();
  cv.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 10, clientY: 10 });
  assert.equal(cv.dataset.dragging, 'turn');
  for (let i = 1; i <= 20; i++) {
    cv.dispatch('pointermove', { pointerId: 1, clientX: 10 + i * 4, clientY: 10 + i * 2 });
  }
  assert.equal(drawCount, 0, '20 rotation pointermoves must not draw synchronously');
  assert.equal(raf.stats().rafCalls, 1, '20 rotation pointermoves must schedule 1 rAF');
  raf.flush();
  assert.equal(drawCount, 1, 'flushing rAF draws once');
  cv.dispatch('pointerup', { pointerId: 1, clientX: 90, clientY: 50 });

  // Part B: Handle drag on a VSEPR electron pair + pointerup before next rAF
  const pts = JSON.parse(cv.dataset.points);
  assert.ok(pts.length >= 2);
  const [hx, hy] = pts[0];
  drawCount = 0;
  raf.resetStats();

  cv.dispatch('pointerdown', { button: 0, pointerId: 2, clientX: hx, clientY: hy });
  assert.equal(cv.dataset.dragging, 'handle');
  // grab() draws once synchronously and cancels any prior settle anim
  assert.equal(drawCount, 1);
  drawCount = 0;
  raf.resetStats();

  // Move handle 20 times in one frame, ending at a distinct final coordinate
  const finalX = Math.min(540, Math.max(60, hx + 80));
  const finalY = Math.min(380, Math.max(60, hy + 40));
  for (let i = 1; i <= 20; i++) {
    const x = hx + ((finalX - hx) * i) / 20;
    const y = hy + ((finalY - hy) * i) / 20;
    cv.dispatch('pointermove', { pointerId: 2, clientX: x, clientY: y });
  }
  assert.equal(drawCount, 0, '20 handle pointermoves must not call move()/draw() synchronously');
  assert.equal(raf.stats().rafCalls, 1, '20 handle pointermoves must schedule 1 rAF');
  cv.dispatch('pointerdown', { button: 0, pointerId: 3, clientX: 3, clientY: 4 });
  cv.dispatch('pointerup', { pointerId: 3, clientX: 3, clientY: 4 });
  assert.equal(cv.dataset.dragging, 'handle', 'a second pointer cannot steal or end the first drag');

  // Release BEFORE the next animation frame: must synchronously flush final pointer coords before release()
  const beforePoints = cv.dataset.points;
  cv.dispatch('pointerup', { pointerId: 2, clientX: finalX, clientY: finalY });
  assert.equal(drawCount, 1, 'pointerup must flush final pending move synchronously');
  assert.notEqual(cv.dataset.points, beforePoints, 'final handle coordinates must be committed on pointerup');
  // Note: release() schedules settle(i) animation via rAF; the move rAF itself was cancelled.
  assert.equal(raf.stats().cancelCalls, 1, 'pending move rAF must be cancelled before release()');
});

// ── 4. public/qchem/play-wave2d.js ───────────────────────────────────────────
test('play-wave2d.js: coalesces pointermove draw() to 1 rAF while painting every intermediate cell with no gaps', () => {
  const raf = createRafHarness();
  let drawCount = 0;
  let lastWallImageData = null;

  const cv = createEmitter({
    clientWidth: 600,
    clientHeight: 408,
    width: 600,
    height: 408,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 408 }),
  });

  const makeEl = (tag = 'div') => ({
    tagName: tag.toUpperCase(),
    dataset: {},
    style: {},
    disabled: false,
    textContent: '',
    children: [],
    append(...kids) { this.children.push(...kids); },
    replaceChildren(...kids) { this.children = [...kids]; },
    addEventListener() {},
    setAttribute() {},
    toggleAttribute() {},
  });

  let canvasCreateCount = 0;
  const fakeMainCtx = createFakeCtx();
  const byId = {
    '#wv-cv': cv,
    '#wv-msg': makeEl('p'),
    '#wv-read': makeEl('dl'),
    '#wv-go': makeEl('button'),
    '#wv-demo': makeEl('button'),
    '#wv-phase': makeEl('button'),
    '#wv-task': makeEl('p'),
    '#wv-levels': makeEl('div'),
    '#wv-reset': makeEl('button'),
    '#wv-clear': makeEl('button'),
    '[data-score="wave"]': makeEl('span'),
  };

  const sandbox = {
    window: {},
    document: {
      createElement: (tag) => {
        if (tag === 'canvas') {
          const idx = canvasCreateCount++;
          const ctx = createFakeCtx();
          ctx.putImageData = (img) => { if (idx === 1) lastWallImageData = img; };
          return { width: 0, height: 0, append() {}, getContext: () => ctx };
        }
        return makeEl(tag);
      },
    },
    matchMedia: () => ({ matches: false }),
    performance: { now: () => 0 },
    requestAnimationFrame: raf.requestAnimationFrame,
    cancelAnimationFrame: raf.cancelAnimationFrame,
    Uint8ClampedArray,
    Float64Array,
    Uint8Array,
    Math,
    Array,
    Object,
    Number,
    String,
  };
  sandbox.globalThis = sandbox;

  vm.runInNewContext(readPub('qchem/play-wave2d-models.js'), sandbox, { filename: 'public/qchem/play-wave2d-models.js' });
  vm.runInNewContext(readPub('qchem/play-wave2d.js'), sandbox, { filename: 'public/qchem/play-wave2d.js' });

  const W = sandbox.window.MOLASTRIA_WAVE2D;
  const kit = {
    $: (sel) => byId[sel] || makeEl(),
    $$: () => [],
    t: (s) => s,
    say() {},
    fit: () => { drawCount++; return { ctx: fakeMainCtx, w: 600, h: 408 }; },
    colors: () => ({ paper: '#111', info: '#09f', gold: '#fc0', ok: '#0c6', violet: '#86d', danger: '#e44', strong: '#fff', muted: '#999', ink: '#fff', ink2: '#ccc', line: '#444' }),
    font: () => '12px sans-serif',
    pct: (v) => `${Math.round(v * 100)}%`,
    best: {},
    save() {},
    renderBest() {},
    toRGB: () => [120, 90, 210],
  };

  const games = sandbox.window.MOLASTRIA_PLAY_WAVE(kit);
  games.wave.init();
  // Switch to free-play level (index 3) so budget is unlimited and grid is open
  byId['#wv-levels'].children[3].onclick();
  assert.ok(drawCount >= 1);

  // geo: G = Math.min(408, 600 * 0.68) = 408, cs = 408 / 128 = 3.1875
  const cs = 408 / W.N;
  drawCount = 0;
  raf.resetStats();

  // Draw a fast horizontal stroke from grid x = 20 to x = 80 at y = 64 in 20 pointermove steps
  cv.dispatch('pointerdown', { pointerId: 1, clientX: 20 * cs, clientY: 64 * cs });
  assert.equal(drawCount, 1, 'pointerdown draws initial brush immediately');
  drawCount = 0;

  for (let i = 1; i <= 20; i++) {
    const gx = 20 + i * 3; // jumps 3 cells per event -> line() must interpolate every intermediate cell
    cv.dispatch('pointermove', { pointerId: 1, clientX: gx * cs, clientY: 64 * cs });
  }
  assert.equal(drawCount, 0, '20 pointermoves must not call draw() synchronously');
  assert.equal(raf.stats().rafCalls, 1, '20 pointermoves must schedule only 1 rAF');

  raf.flush();
  assert.equal(drawCount, 1, 'flushing rAF calls draw() once');
  assert.ok(lastWallImageData, 'wall image must be updated');

  // Verify every single intermediate grid cell from x=20..79 at y=63 (2x2 brush around y=64 covers y=63,64) is painted (alpha === 255)
  for (let x = 20; x <= 79; x++) {
    const alpha = lastWallImageData.data[(63 * W.N + x) * 4 + 3];
    assert.equal(alpha, 255, `cell (${x}, 63) must be painted with no gap`);
  }

  // Pending rAF on pointermove is cancelled by pointerup before edited() runs
  drawCount = 0;
  cv.dispatch('pointermove', { pointerId: 1, clientX: 84 * cs, clientY: 64 * cs });
  assert.equal(raf.pending(), 1);
  cv.dispatch('pointermove', { pointerId: 2, clientX: 99 * cs, clientY: 75 * cs });
  cv.dispatch('pointerup', { pointerId: 2, clientX: 99 * cs, clientY: 75 * cs });
  assert.equal(drawCount, 0, 'another pointer does not finish the stroke');
  cv.dispatch('pointerup', { pointerId: 1, clientX: 91 * cs, clientY: 64 * cs });
  assert.equal(lastWallImageData.data[(63 * W.N + 90) * 4 + 3], 255, 'paint through the release coordinate');
  assert.equal(raf.pending(), 0, 'pointerup must cancel pending draw rAF');
  assert.equal(drawCount, 1, 'edited() draws once on pointerup');
  raf.flush();
  assert.equal(drawCount, 1, 'flushing after pointerup must not double-draw');
});

// ── 5. public/optics/optics.js + public/optics/optics-demos.js ───────────────
test('optics.js: dirty-flag later() coalesces 20 pointermoves to 1 rAF with 0 cancelAnimationFrame churn', () => {
  const opticsSrc = readPub('optics/optics.js');
  // Verify the old cancel-and-requeue pattern is gone and dirty-flag scheduler is present
  assert.ok(!opticsSrc.includes('cancelAnimationFrame(q); q = requestAnimationFrame(draw)'), 'old cancel-and-requeue later() must be replaced');

  // Extract mountDemo's scheduler + verify behavior with optics-demos.js pointermove pattern
  const start = opticsSrc.indexOf('let pendingRaf = null, rafToken = 0, timer = 0;');
  assert.ok(start >= 0, 'expected dirty-flag scheduler in optics.js');
  const end = opticsSrc.indexOf('const play = () =>', start);
  assert.ok(end > start);
  const schedulerCode = opticsSrc.slice(start, end);

  const raf = createRafHarness();
  let drawCount = 0;
  const s = { lens: true, probe: 0 };
  const pv = createEmitter();
  const sandbox = {
    el: { querySelector: () => null },
    d: { ctl: [], sel: [], chk: [], draw: () => { drawCount++; return []; } },
    s,
    figs: [pv],
    read: null,
    playBtn: null,
    id: 'tank',
    css: () => ({}),
    fmt: String,
    esc: String,
    tx: String,
    L: (_zh, en) => en,
    clearInterval() {},
    requestAnimationFrame: raf.requestAnimationFrame,
    cancelAnimationFrame: raf.cancelAnimationFrame,
    console,
  };
  vm.runInNewContext(schedulerCode + '\nthis._later = later; this._stop = stop;', sandbox);

  // Wire the same pointermove -> s.redraw() pattern used in optics-demos.js:L110
  s.redraw = sandbox._later;
  pv.onpointerdown = pv.onpointermove = (e) => {
    if (e.type === 'pointermove' && !e.buttons) return;
    s.probe = Math.max(-1, Math.min(1, (e.clientX / 400) * 2 - 1));
    s.redraw?.();
  };

  for (let i = 1; i <= 20; i++) {
    pv.dispatch('pointermove', { buttons: 1, clientX: i * 15 });
  }
  assert.equal(drawCount, 0, 'pointermove must not draw synchronously');
  assert.equal(raf.stats().rafCalls, 1, '20 pointermoves must schedule exactly 1 rAF');
  assert.equal(raf.stats().cancelCalls, 0, 'dirty-flag later() must not cancel/requeue on rapid pointermove');

  raf.flush();
  assert.equal(drawCount, 1, 'flushing rAF draws once');
  assert.equal(s.probe, (300 / 400) * 2 - 1, 'final probe position is preserved');

  // Calling stop() cancels any pending rAF
  pv.dispatch('pointermove', { buttons: 1, clientX: 200 });
  assert.equal(raf.pending(), 1);
  sandbox._stop();
  assert.equal(raf.pending(), 0);
  raf.flush();
  assert.equal(drawCount, 1, 'flushing after stop() must not draw');
});

// ── 6. public/spectra/sp-plot.js (mount range slider rAF coalescing) ─────────
test('sp-plot.js: mount coalesces range input redraws to 1 rAF, updates output immediately, and cancels on sync actions', () => {
  const spSrc = readPub('spectra/sp-plot.js');

  function createSpHost(withRaf = true) {
    const raf = createRafHarness();
    const rangeOut = { textContent: '' };
    const rangeEl = { dataset: { k: 'n' }, value: '8', nextElementSibling: rangeOut, closest: () => ({ hidden: false }) };
    const checkEl = { dataset: { k: 'o' }, checked: true, closest: () => ({ hidden: false }) };
    const textEl = { dataset: { k: 'q' }, value: 'hi', closest: () => ({ hidden: false }) };
    const segBtnA = { dataset: { k: 'pre', v: '1.4' }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, closest(sel) { return sel === 'button[data-k]' ? this : { hidden: false }; } };
    const segBtnB = { dataset: { k: 'pre', v: '8' }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, closest(sel) { return sel === 'button[data-k]' ? this : { hidden: false }; } };
    const plotsEl = { children: [], append(c) { this.children.push(c); }, get lastElementChild() { return { remove: () => this.children.pop() }; } };
    const outEl = { innerHTML: '', hidden: false };
    const extraEl = { innerHTML: '' };

    const host = createEmitter({
      innerHTML: '',
      contains: () => true,
      querySelector(sel) {
        if (sel === '.sp-plots') return plotsEl;
        if (sel === '.sp-out') return outEl;
        if (sel === '.sp-extra') return extraEl;
        if (sel === 'input[data-k="n"]' || sel === '[data-k="n"]') return rangeEl;
        if (sel === 'input[data-k="o"]' || sel === '[data-k="o"]') return checkEl;
        if (sel === 'input[data-k="q"]' || sel === '[data-k="q"]') return textEl;
        if (sel === '[data-k="pre"]') return segBtnA;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === 'button[data-k="pre"]') return [segBtnA, segBtnB];
        return [];
      },
    });

    const doc = {
      documentElement: { lang: 'en' },
      activeElement: null,
      addEventListener() {},
      createElement() { return { className: '', innerHTML: '', querySelector: () => null, contains: () => false }; },
    };
    const sandbox = {
      window: {},
      document: doc,
      console,
      ...(withRaf ? { requestAnimationFrame: raf.requestAnimationFrame, cancelAnimationFrame: raf.cancelAnimationFrame } : {}),
    };
    sandbox.window = sandbox;
    vm.runInNewContext(spSrc, sandbox);
    return { kit: sandbox.MOLASTRIA_SPECTRA_KIT, host, raf, rangeEl, rangeOut, checkEl, textEl, segBtnA };
  }

  // With rAF available
  {
    const { kit, host, raf, rangeEl, rangeOut, checkEl, textEl, segBtnA } = createSpHost(true);
    let drawCount = 0;
    let lastState = null;
    const api = kit.mount(host, {
      ctl: [
        kit.ctl.seg('pre', 'Preset', [[1.4, '1.4'], [8, '8']], 8),
        kit.ctl.range('n', 'Density', 0, 15, 0.1, 8, (v) => v.toFixed(1)),
        kit.ctl.check('o', 'Outer', true),
        { type: 'text', k: 'q', lbl: 'Text', v: 'hi' },
      ],
      draw(s) {
        drawCount++;
        lastState = { ...s };
        return { plots: [], out: [] };
      },
    });

    assert.equal(drawCount, 1, 'initial mount draws synchronously once');
    drawCount = 0;

    // 15 rapid range input events coalesce to 1 rAF while updating output immediately
    for (let i = 1; i <= 15; i++) {
      rangeEl.value = String((i * 0.5).toFixed(1));
      host.dispatch('input', { target: rangeEl });
      assert.equal(rangeOut.textContent, (i * 0.5).toFixed(1), 'slider output updates immediately');
    }
    assert.equal(drawCount, 0, 'range input must not redraw synchronously');
    assert.equal(raf.stats().rafCalls, 1, '15 range inputs must schedule exactly 1 rAF');
    assert.equal(raf.stats().cancelCalls, 0, 'range coalescing must not cancel/requeue');

    raf.flush();
    assert.equal(drawCount, 1, 'flushing rAF draws once');
    assert.equal(lastState.n, 7.5, 'final slider value is rendered');

    // Click cancels pending range rAF and draws synchronously
    rangeEl.value = '10.0';
    host.dispatch('input', { target: rangeEl });
    assert.equal(raf.pending(), 1);
    host.dispatch('click', { target: segBtnA });
    assert.equal(raf.pending(), 0, 'click must cancel pending rAF');
    assert.equal(drawCount, 2, 'click draws synchronously');
    assert.equal(lastState.pre, 1.4);
    raf.flush();
    assert.equal(drawCount, 2, 'flushing after click must not double-draw');

    // api.set cancels pending range rAF and draws synchronously
    rangeEl.value = '11.0';
    host.dispatch('input', { target: rangeEl });
    assert.equal(raf.pending(), 1);
    api.set({ n: 4.2 });
    assert.equal(raf.pending(), 0, 'api.set must cancel pending rAF');
    assert.equal(drawCount, 3, 'api.set draws synchronously');
    assert.equal(lastState.n, 4.2);

    // Non-range input (check) and text change cancel pending range rAF and draw synchronously
    rangeEl.value = '12.0';
    host.dispatch('input', { target: rangeEl });
    assert.equal(raf.pending(), 1);
    checkEl.checked = false;
    host.dispatch('input', { target: checkEl });
    assert.equal(raf.pending(), 0, 'checkbox input must cancel pending rAF');
    assert.equal(drawCount, 4);
    assert.equal(lastState.o, false);

    rangeEl.value = '13.0';
    host.dispatch('input', { target: rangeEl });
    assert.equal(raf.pending(), 1);
    textEl.value = '  CH4  ';
    host.dispatch('change', { target: textEl });
    assert.equal(raf.pending(), 0, 'text change must cancel pending rAF');
    assert.equal(drawCount, 5);
    assert.equal(lastState.q, 'CH4');
  }

  // Fallback when requestAnimationFrame is unavailable
  {
    const { kit, host, rangeEl } = createSpHost(false);
    let drawCount = 0;
    kit.mount(host, {
      ctl: [kit.ctl.range('n', 'Density', 0, 15, 0.1, 8, (v) => v.toFixed(1))],
      draw() { drawCount++; return { plots: [], out: [] }; },
    });
    assert.equal(drawCount, 1);
    rangeEl.value = '6.5';
    host.dispatch('input', { target: rangeEl });
    assert.equal(drawCount, 2, 'falls back to synchronous redraw when requestAnimationFrame is unavailable');
  }
});
