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
