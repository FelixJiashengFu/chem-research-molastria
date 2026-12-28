// Lifecycle, visibility/offscreen pause, cleanup, and single-flight commit regression tests for:
// - public/macro/macro.js
// - public/qchem/play-wave2d.js
// - public/quantum/physics/qp.js
// - public/viewer/molstar.js
// node --test tools/sim-lifecycle-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const MACRO_SRC = readFileSync(new URL('../public/macro/macro.js', import.meta.url), 'utf8');
const WAVE2D_MODELS_SRC = readFileSync(new URL('../public/qchem/play-wave2d-models.js', import.meta.url), 'utf8');
const WAVE2D_SRC = readFileSync(new URL('../public/qchem/play-wave2d.js', import.meta.url), 'utf8');
const QP_MODELS_SRC = readFileSync(new URL('../public/quantum/physics/qp-models.js', import.meta.url), 'utf8');
const QP_SRC = readFileSync(new URL('../public/quantum/physics/qp.js', import.meta.url), 'utf8');
const MOLSTAR_CORE_SRC = readFileSync(new URL('../public/viewer/molstar-core.js', import.meta.url), 'utf8');
const MOLSTAR_SRC = readFileSync(new URL('../public/viewer/molstar.js', import.meta.url), 'utf8');

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add(...cls) { for (const c of cls) set.add(c); },
    remove(...cls) { for (const c of cls) set.delete(c); },
    toggle(c, force) {
      if (force === undefined) {
        if (set.has(c)) { set.delete(c); return false; }
        set.add(c); return true;
      }
      if (force) set.add(c); else set.delete(c);
      return !!force;
    },
    contains(c) { return set.has(c); },
  };
}

function make2DCtx() {
  return {
    setTransform() {},
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    rect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    stroke() {},
    fill() {},
    save() {},
    restore() {},
    clip() {},
    translate() {},
    rotate() {},
    setLineDash() {},
    fillText() {},
    strokeText() {},
    measureText: (s) => ({ width: String(s).length * 7 }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData() {},
    drawImage() {},
  };
}

function makeEl(tag = 'div', opts = {}) {
  const listeners = new Map();
  const attrs = new Map(Object.entries(opts.attrs || {}));
  const el = {
    tagName: tag.toUpperCase(),
    type: opts.type || '',
    id: opts.id || '',
    className: opts.className || '',
    dataset: { ...(opts.dataset || {}) },
    style: { setProperty() {} },
    hidden: !!opts.hidden,
    disabled: false,
    textContent: opts.textContent || '',
    innerHTML: opts.innerHTML || '',
    value: opts.value ?? '',
    checked: !!opts.checked,
    width: opts.width ?? 720,
    height: opts.height ?? 420,
    clientWidth: opts.clientWidth ?? 720,
    clientHeight: opts.clientHeight ?? 420,
    isConnected: opts.isConnected ?? true,
    children: [],
    classList: makeClassList(opts.classes || []),
    parentElement: { clientWidth: 720, clientHeight: 420 },
    nextElementSibling: { textContent: '' },
    getContext: () => make2DCtx(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 720, height: 420 }),
    scrollIntoView() {},
    remove() { el.isConnected = false; },
    append(...kids) { el.children.push(...kids); },
    replaceChildren(...kids) { el.children = [...kids]; },
    setPointerCapture() {},
    setAttribute(name, val) { attrs.set(String(name), String(val)); },
    getAttribute(name) { return attrs.has(String(name)) ? attrs.get(String(name)) : null; },
    hasAttribute(name) { return attrs.has(String(name)); },
    removeAttribute(name) { attrs.delete(String(name)); },
    toggleAttribute(name, force) {
      if (force) attrs.set(String(name), '');
      else attrs.delete(String(name));
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(type, ev = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn({ target: el, preventDefault() {}, ...ev });
    },
    closest() { return null; },
    contains(other) { return other === el || el.children.includes(other); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  return el;
}

// ── 1. public/macro/macro.js ────────────────────────────────────────────────

function bootMacro(opts = {}) {
  let nowMs = 0;
  let nextIntervalId = 1;
  let nextRafId = 1;
  const intervals = new Map();
  const rafs = new Map();
  const docListeners = new Map();
  const ioInstances = [];
  let docHidden = !!opts.hidden;
  let tickCount = 0;

  const chmPanel = makeEl('div', { id: 'chm-panel' });
  const chmSelect = makeEl('select', { id: 'chm-select' });
  const root = makeEl('div', { id: 'macro' });

  let mountedDemoEl = null;
  let mountedPlayBtn = null;

  function makeDemoDom(id) {
    const playBtn = makeEl('button', { attrs: { 'data-play': '', 'aria-pressed': 'false' }, textContent: 'Play' });
    const readout = makeEl('dl', { className: 'fs-readout' });
    const fig = makeEl('canvas', { dataset: { fig: '0', ratio: '0.5' } });
    const demoEl = makeEl('article', { className: 'fs-demo chm-demo', dataset: { demo: id }, id: `demo-${id}` });
    demoEl.children.push(playBtn, readout, fig);
    demoEl.querySelector = (sel) => {
      if (sel === '[data-play]') return playBtn;
      if (sel === '.fs-readout') return readout;
      return null;
    };
    demoEl.querySelectorAll = (sel) => (sel === '[data-fig]' ? [fig] : []);
    playBtn.closest = (sel) => (sel === 'button' ? playBtn : null);
    mountedDemoEl = demoEl;
    mountedPlayBtn = playBtn;
    return demoEl;
  }

  // Whenever pane.innerHTML is assigned, parse out data-demo ids to create stub demo elements.
  let paneDemos = [];
  let paneHtml = '';
  Object.defineProperty(chmPanel, 'innerHTML', {
    get() { return paneHtml; },
    set(v) {
      for (const d of paneDemos) d.isConnected = false;
      paneHtml = String(v);
      paneDemos = [];
      for (const m of paneHtml.matchAll(/data-demo="([\w-]+)"/g)) {
        paneDemos.push(makeDemoDom(m[1]));
      }
    },
  });
  chmPanel.querySelectorAll = (sel) => (sel === '.chm-demo' ? paneDemos : []);
  chmPanel.querySelector = () => null;

  const byId = {
    '#macro': root,
    '#chm-panel': chmPanel,
    '#chm-select': chmSelect,
    '#chm-progress': makeEl('p', { id: 'chm-progress' }),
    '#chm-chapters': makeEl('div', { id: 'chm-chapters' }),
    '#chm-reader': makeEl('section', { id: 'chm-reader' }),
    '#chm-prev': makeEl('button', { id: 'chm-prev' }),
    '#chm-next': makeEl('button', { id: 'chm-next' }),
    '#chm-demo-list': makeEl('ul', { id: 'chm-demo-list' }),
    '#chm-timeline': makeEl('ol', { id: 'chm-timeline' }),
    '#chm-score': makeEl('p', { id: 'chm-score' }),
    '#chm-quiz-list': makeEl('div', { id: 'chm-quiz-list' }),
    '#chm-books': makeEl('ul', { id: 'chm-books' }),
    '#chm-ref-filter': makeEl('div', { id: 'chm-ref-filter' }),
    '#chm-refs': makeEl('ol', { id: 'chm-refs' }),
    '#chm-ref-count': makeEl('p', { id: 'chm-ref-count' }),
  };

  const document = {
    documentElement: { lang: 'en', dataset: {} },
    body: makeEl('body'),
    title: '',
    get hidden() { return docHidden; },
    querySelector: (sel) => byId[sel] || null,
    querySelectorAll: () => [],
    getElementById: (id) => byId[`#${id}`] || null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  class IntersectionObserver {
    constructor(cb, options) {
      this.cb = cb;
      this.options = options;
      this.targets = [];
      this.disconnected = false;
      ioInstances.push(this);
    }
    observe(target) { this.targets.push(target); }
    disconnect() { this.disconnected = true; }
  }

  class MutationObserver {
    observe() {}
    disconnect() {}
  }

  const sandbox = {
    Math, Array, Object, Number, String, Boolean, Set, Map, Error, Date, JSON, console,
    document,
    location: { hash: '' },
    history: { pushState() {}, replaceState() {} },
    localStorage: { getItem: () => null, setItem() {} },
    devicePixelRatio: 1,
    getComputedStyle: () => ({ getPropertyValue: () => '#333', fontFamily: 'sans-serif' }),
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout() {},
    setInterval(fn, ms) {
      const id = nextIntervalId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) { intervals.delete(id); },
    requestAnimationFrame(fn) {
      const id = nextRafId++;
      rafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) { rafs.delete(id); },
    MutationObserver,
    MOLASTRIA_MACRO: {
      index: {
        title: 'Macro',
        chapters: [
          { id: 'c1', n: '01', title: 'Ch 1', demos: ['lb'] },
          { id: 'c2', n: '02', title: 'Ch 2', demos: [] },
        ],
      },
      refs: [],
      chapters: {
        c1: { body: [{ demo: 'lb' }] },
        c2: { body: [{ p: 'Chapter 2' }] },
      },
    },
    MOLASTRIA_MACRO_DEMOS(_K, DEMOS) {
      DEMOS.lb = {
        title: ['LB', 'LB'],
        fps: 15,
        state: () => ({ steps: 0 }),
        tick(s) { s.steps++; tickCount++; return true; },
        draw(s) { return [['Steps', String(s.steps)]]; },
        figs: [[0.5, ['cap', 'cap']]],
      };
    },
  };
  if (opts.withIntersectionObserver !== false) {
    sandbox.IntersectionObserver = IntersectionObserver;
  }
  sandbox.window = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(MACRO_SRC, ctx);

  return {
    intervals,
    ioInstances,
    docListeners,
    getDemoEl: () => mountedDemoEl,
    getPlayBtn: () => mountedPlayBtn,
    getTickCount: () => tickCount,
    clickPlay() { mountedDemoEl.dispatch('click', { target: mountedPlayBtn }); },
    fireIntervals() {
      const list = [...intervals.values()];
      for (const item of list) item.fn();
      return list.length;
    },
    setIntersecting(isIntersecting) {
      assert.ok(ioInstances.length > 0, 'expected IntersectionObserver to be created');
      ioInstances[0].cb([{ target: mountedDemoEl, isIntersecting }]);
    },
    setHidden(v) {
      docHidden = !!v;
      for (const fn of [...(docListeners.get('visibilitychange') || [])]) fn();
    },
    switchToChapter2() {
      byId['#chm-next'].dispatch('click');
    },
  };
}

test('macro.js: pauses offscreen/hidden, resumes preserving state, respects manual Pause, and cleans up on chapter switch', () => {
  const env = bootMacro();
  assert.equal(env.ioInstances.length, 1, 'one IntersectionObserver registered for ticking demo');
  assert.equal(env.ioInstances[0].options?.threshold, 0.15, 'threshold matches 0.15');
  assert.equal((env.docListeners.get('visibilitychange') || []).length, 1);
  assert.equal(env.intervals.size, 0, 'no interval before Play');

  // Start playback
  env.clickPlay();
  assert.equal(env.getPlayBtn().getAttribute('aria-pressed'), 'true');
  assert.equal(env.intervals.size, 1);
  env.fireIntervals();
  assert.equal(env.getTickCount(), 1);

  // Scroll offscreen -> interval cleared, zero ticks
  env.setIntersecting(false);
  assert.equal(env.intervals.size, 0, 'interval cleared when offscreen');
  assert.equal(env.fireIntervals(), 0);
  assert.equal(env.getTickCount(), 1);

  // Scroll back into view -> resumes from same state
  env.setIntersecting(true);
  assert.equal(env.intervals.size, 1, 'interval resumed when back in view');
  env.fireIntervals();
  assert.equal(env.getTickCount(), 2);

  // Hide tab -> interval cleared, zero ticks
  env.setHidden(true);
  assert.equal(env.intervals.size, 0, 'interval cleared when tab hidden');
  assert.equal(env.fireIntervals(), 0);
  assert.equal(env.getTickCount(), 2);

  // Return to tab -> resumes
  env.setHidden(false);
  assert.equal(env.intervals.size, 1);
  env.fireIntervals();
  assert.equal(env.getTickCount(), 3);

  // Manual Pause -> stays paused across scroll and visibility toggles
  env.clickPlay();
  assert.equal(env.getPlayBtn().getAttribute('aria-pressed'), 'false');
  assert.equal(env.intervals.size, 0);
  env.setIntersecting(false);
  env.setIntersecting(true);
  env.setHidden(true);
  env.setHidden(false);
  assert.equal(env.intervals.size, 0, 'manual pause is never overridden by visibility');

  // Switch chapter -> observer disconnects and visibilitychange listener detaches
  env.switchToChapter2();
  assert.equal(env.ioInstances[0].disconnected, true, 'IntersectionObserver disconnected on chapter switch');
  assert.equal((env.docListeners.get('visibilitychange') || []).length, 0, 'visibilitychange listener removed on chapter switch');
});

test('macro.js: works without IntersectionObserver', () => {
  const env = bootMacro({ withIntersectionObserver: false });
  assert.equal(env.ioInstances.length, 0);
  env.clickPlay();
  assert.equal(env.intervals.size, 1);
  env.setHidden(true);
  assert.equal(env.intervals.size, 0);
  env.setHidden(false);
  assert.equal(env.intervals.size, 1);
});

// ── 2. public/qchem/play-wave2d.js ──────────────────────────────────────────

function bootWave2d(opts = {}) {
  let nowMs = 1000;
  let nextRafId = 1;
  const pendingRafs = new Map();
  const docListeners = new Map();
  const ioInstances = [];
  let docHidden = !!opts.hidden;

  const cv = makeEl('canvas', { id: 'wv-cv', width: 720, height: 490 });
  const msg = makeEl('p', { id: 'wv-msg' });
  const read = makeEl('dl', { id: 'wv-read' });
  const goBtn = makeEl('button', { id: 'wv-go', textContent: '运行' });
  const demoBtn = makeEl('button', { id: 'wv-demo' });
  const phaseBtn = makeEl('button', { id: 'wv-phase' });
  const levelsBox = makeEl('div', { id: 'wv-levels' });
  const taskEl = makeEl('p', { id: 'wv-task' });
  const scoreEl = makeEl('span', { attrs: { 'data-score': 'wave' } });
  const resetBtn = makeEl('button', { id: 'wv-reset' });
  const clearBtn = makeEl('button', { id: 'wv-clear' });

  const bySel = {
    '#wv-cv': cv,
    '#wv-msg': msg,
    '#wv-read': read,
    '#wv-go': goBtn,
    '#wv-demo': demoBtn,
    '#wv-phase': phaseBtn,
    '#wv-levels': levelsBox,
    '#wv-task': taskEl,
    '[data-score="wave"]': scoreEl,
    '#wv-reset': resetBtn,
    '#wv-clear': clearBtn,
  };

  const document = {
    get hidden() { return docHidden; },
    createElement: (tag) => makeEl(tag),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  class IntersectionObserver {
    constructor(cb, options) {
      this.cb = cb;
      this.options = options;
      this.targets = [];
      ioInstances.push(this);
    }
    observe(target) { this.targets.push(target); }
    disconnect() {}
  }

  const sandbox = {
    Math, Array, Object, Number, String, Boolean, Float64Array, Uint8Array, Uint8ClampedArray, Error, console,
    document,
    performance: { now: () => nowMs },
    matchMedia: (q) => ({ matches: q.includes('prefers-reduced-motion') ? !!opts.reducedMotion : false }),
    requestAnimationFrame(fn) {
      const id = nextRafId++;
      pendingRafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) { pendingRafs.delete(id); },
  };
  if (opts.withIntersectionObserver !== false) {
    sandbox.IntersectionObserver = IntersectionObserver;
  }
  sandbox.window = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(WAVE2D_MODELS_SRC, ctx);
  vm.runInContext(WAVE2D_SRC, ctx);

  // Track runner advance calls to verify no delta spike and preserved run/hist
  let advanceCalls = 0;
  let lastRunner = null;
  const origRunner = sandbox.MOLASTRIA_WAVE2D.runner;
  sandbox.MOLASTRIA_WAVE2D.runner = (...args) => {
    const r = origRunner(...args);
    lastRunner = r;
    const origAdv = r.advance;
    r.advance = (n) => { advanceCalls += n; return origAdv(n); };
    return r;
  };

  const kit = {
    $: (s) => bySel[s] || null,
    $$: (s, rootEl) => (s === 'button' && rootEl ? rootEl.children : []),
    t: (s) => s,
    say: (el, txt) => { if (el) el.textContent = txt; },
    fit: () => ({ ctx: make2DCtx(), w: 720, h: 490 }),
    colors: () => ({ paper: '#fff', info: '#06f', gold: '#fa0', ok: '#0a0', violet: '#90f', danger: '#f00', ink: '#111', ink2: '#333', strong: '#000', muted: '#666', line: '#ddd' }),
    font: () => '12px sans-serif',
    pct: (v) => `${(v * 100).toFixed(1)}%`,
    best: { wave: {} },
    save() {},
    renderBest() {},
    toRGB: () => [128, 128, 128],
  };

  const game = sandbox.MOLASTRIA_PLAY_WAVE(kit).wave;
  game.init();

  return {
    game,
    cv,
    goBtn,
    pendingRafs,
    ioInstances,
    docListeners,
    getAdvanceCalls: () => advanceCalls,
    getRunner: () => lastRunner,
    clickGo() { goBtn.dispatch('click'); },
    advanceClock(ms) { nowMs += ms; },
    stepRaf(deltaMs = 16) {
      nowMs += deltaMs;
      const entries = [...pendingRafs.entries()];
      pendingRafs.clear();
      for (const [, cb] of entries) cb(nowMs);
      return entries.length;
    },
    setIntersecting(isIntersecting) {
      assert.ok(ioInstances.length > 0, 'expected IntersectionObserver on #wv-cv');
      ioInstances[0].cb([{ target: cv, isIntersecting }]);
    },
    setHidden(v) {
      docHidden = !!v;
      for (const fn of [...(docListeners.get('visibilitychange') || [])]) fn();
    },
  };
}

test('play-wave2d.js: pauses offscreen/hidden without resetting run, resets lastT on resume, preserves manual Pause & hide()', () => {
  const env = bootWave2d();
  assert.equal(env.ioInstances.length, 1);
  assert.equal(env.ioInstances[0].targets[0], env.cv);
  assert.equal(env.pendingRafs.size, 0);

  // Start run
  env.clickGo();
  assert.equal(env.goBtn.textContent, '暂停');
  assert.equal(env.pendingRafs.size, 1);
  env.stepRaf(16);
  const runnerBefore = env.getRunner();
  const stepsBeforePause = env.getAdvanceCalls();
  assert.ok(stepsBeforePause > 0, 'steps advanced while visible');

  // Scroll offscreen -> rAF cancelled, zero steps while offscreen
  env.setIntersecting(false);
  assert.equal(env.pendingRafs.size, 0, 'rAF cancelled when offscreen');
  assert.equal(env.stepRaf(16), 0);
  assert.equal(env.getAdvanceCalls(), stepsBeforePause);

  // Advance clock by 60 seconds while offscreen, then return to view -> lastT reset avoids delta spike
  env.advanceClock(60_000);
  env.setIntersecting(true);
  assert.equal(env.pendingRafs.size, 1, 'rAF resumed when back in view');
  assert.equal(env.getRunner(), runnerBefore, 'run instance preserved across offscreen pause');
  const beforeResumeSteps = env.getAdvanceCalls();
  env.stepRaf(16);
  const deltaSteps = env.getAdvanceCalls() - beforeResumeSteps;
  assert.ok(deltaSteps >= 1 && deltaSteps <= 2, `expected 1-2 steps after resume with reset lastT, got ${deltaSteps}`);

  // Hide tab -> rAF cancelled; show tab -> resumes
  env.setHidden(true);
  assert.equal(env.pendingRafs.size, 0);
  env.setHidden(false);
  assert.equal(env.pendingRafs.size, 1);

  // Manual Pause -> stays paused across visibility changes
  env.clickGo();
  assert.equal(env.goBtn.textContent, '继续');
  assert.equal(env.pendingRafs.size, 0);
  env.setIntersecting(false);
  env.setIntersecting(true);
  env.setHidden(true);
  env.setHidden(false);
  assert.equal(env.pendingRafs.size, 0, 'manual pause stays paused');

  // Resume, then game-switch hide() -> stays paused across visibility changes
  env.clickGo();
  assert.equal(env.pendingRafs.size, 1);
  env.game.hide();
  assert.equal(env.pendingRafs.size, 0);
  assert.equal(env.goBtn.textContent, '继续');
  env.setIntersecting(false);
  env.setIntersecting(true);
  env.setHidden(true);
  env.setHidden(false);
  assert.equal(env.pendingRafs.size, 0, 'hide() stays paused');
});

// ── 3. public/quantum/physics/qp.js ─────────────────────────────────────────

function bootQp(opts = {}) {
  let nextRafId = 1;
  const pendingRafs = new Map();
  const docListeners = new Map();
  const ioInstances = [];
  let docHidden = !!opts.hidden;

  const ids = [
    'qp-crumbs', 'qp-quote', 'qp-lead', 'qp-honest', 'qp-stats', 'qp-jump',
    'qp-acts-h', 'qp-acts-note', 'qp-act-grid', 'qp-timeline-h', 'qp-timeline-note', 'qp-time-list',
    'qp-lab-h', 'qp-lab-note', 'qp-demos', 'qp-chapters', 'qp-chapters-h', 'qp-side', 'qp-panels',
    'qp-start-h', 'qp-start-note', 'qp-start-box', 'qp-library-h', 'qp-lib-note',
    'qp-lib-filters', 'qp-f-ch', 'qp-f-type', 'qp-f-free', 'qp-lib-count', 'qp-lib', 'qp-foot',
    'd1-kind', 'd1-p', 'd1-p-v', 'd1-canvas', 'd1-read', 'd1-cap',
    'd2-m', 'd2-v', 'd2-v-v', 'd2-a', 'd2-a-v', 'd2-e', 'd2-e-v',
    'd2-go', 'd2-stop', 'd2-canvas', 'd2-packet', 'd2-read', 'd2-cap', 'd2-pcap',
    'd3-b', 'd3-b-v', 'd3-c', 'd3-c-v', 'd3-go', 'd3-x', 'd3-chain', 'd3-read', 'd3-cap',
    'd4-a', 'd4-a-v', 'd4-a2', 'd4-a2-v', 'd4-b', 'd4-b-v', 'd4-b2', 'd4-b2-v',
    'd4-go', 'd4-best', 'd4-canvas', 'd4-read', 'd4-cap',
  ];
  const byId = Object.fromEntries(ids.map((id) => {
    const tag = id.includes('canvas') || id === 'd2-packet' ? 'canvas' : id.endsWith('-go') || id.endsWith('-stop') || id.endsWith('-x') || id.endsWith('-best') ? 'button' : 'div';
    return [`#${id}`, makeEl(tag, { id })];
  }));
  byId['#d1-kind'].value = 'harmonic';
  byId['#d1-p'].value = '50';
  byId['#d2-m'].value = 'e';
  byId['#d2-v'].value = '1';
  byId['#d2-a'].value = '3';
  byId['#d2-e'].value = '0.5';
  byId['#d3-b'].value = '90';
  byId['#d3-c'].value = '0';
  byId['#d4-a'].value = '0';
  byId['#d4-a2'].value = '90';
  byId['#d4-b'].value = '45';
  byId['#d4-b2'].value = '135';

  const document = {
    documentElement: { lang: 'en', dataset: {} },
    body: makeEl('body'),
    title: '',
    get hidden() { return docHidden; },
    querySelector: (sel) => byId[sel] || null,
    querySelectorAll: () => [],
    getElementById: (id) => byId[`#${id}`] || null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  class IntersectionObserver {
    constructor(cb, options) {
      this.cb = cb;
      this.options = options;
      this.targets = [];
      ioInstances.push(this);
    }
    observe(target) { this.targets.push(target); }
    disconnect() {}
  }

  class MutationObserver {
    observe() {}
    disconnect() {}
  }

  const sandbox = {
    Math, Array, Object, Number, String, Boolean, Float64Array, Set, Map, Error, JSON, console,
    document,
    location: { hash: '' },
    history: { pushState() {}, replaceState() {} },
    localStorage: { getItem: () => null, setItem() {} },
    devicePixelRatio: 1,
    getComputedStyle: () => ({ getPropertyValue: () => '#333', fontFamily: 'sans-serif' }),
    matchMedia: (q) => ({ matches: q.includes('prefers-reduced-motion') ? !!opts.reducedMotion : false, addEventListener() {} }),
    addEventListener() {},
    requestAnimationFrame(fn) {
      const id = nextRafId++;
      pendingRafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) { pendingRafs.delete(id); },
    MutationObserver,
    MOLASTRIA_QP: {
      hero: { quote: { zh: 'q', en: 'q' }, quoteBy: 'A', lead: { zh: 'l', en: 'l' }, honesty: { zh: 'h', en: 'h' } },
      stages: [{ id: 's1', name: { zh: '一', en: 'I' }, tag: { zh: 't', en: 't' }, desc: { zh: 'd', en: 'd' } }],
      chapters: [{
        id: 'birth', stage: 's1', glyph: 'h', name: { zh: '诞生', en: 'Birth' }, tagline: { zh: 't', en: 't' }, weeks: 1,
        explain: [{ zh: 'e', en: 'e' }], formulas: [], inChem: [],
        practice: { title: { zh: 'p', en: 'p' }, body: { zh: 'b', en: 'b' }, code: 'x=1' },
        pitfalls: [], outline: [], checks: [], books: [], papers: [], videos: [],
      }],
      timeline: [],
      books: [],
      papers: [],
      videos: [],
      roles: {},
      levels: {},
      math: {},
      start: [],
    },
  };
  if (opts.withIntersectionObserver !== false) {
    sandbox.IntersectionObserver = IntersectionObserver;
  }
  sandbox.window = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(QP_MODELS_SRC, ctx);

  let stepCalls = 0;
  let totalCnSteps = 0;
  const origStepper = sandbox.MOLASTRIA_QP_MODELS.cnStepper;
  sandbox.MOLASTRIA_QP_MODELS.cnStepper = (...args) => {
    const fn = origStepper(...args);
    return (psi, n) => { stepCalls++; totalCnSteps += n; return fn(psi, n); };
  };

  vm.runInContext(QP_SRC, ctx);

  return {
    byId,
    pendingRafs,
    ioInstances,
    docListeners,
    getStepCalls: () => stepCalls,
    getTotalCnSteps: () => totalCnSteps,
    firePacket() { byId['#d2-go'].dispatch('click'); },
    stopPacket() { byId['#d2-stop'].dispatch('click'); },
    moveSlider() { byId['#d2-v'].dispatch('input'); },
    stepRaf() {
      const entries = [...pendingRafs.entries()];
      pendingRafs.clear();
      for (const [, cb] of entries) cb();
      return entries.length;
    },
    setIntersecting(isIntersecting) {
      assert.ok(ioInstances.length > 0, 'expected IntersectionObserver on #d2-packet');
      ioInstances[0].cb([{ target: byId['#d2-packet'], isIntersecting }]);
    },
    setHidden(v) {
      docHidden = !!v;
      for (const fn of [...(docListeners.get('visibilitychange') || [])]) fn();
    },
  };
}

test('qp.js: pauses wavepacket rAF offscreen/hidden, resumes cleanly, and #d2-stop + slider clear anim permanently', () => {
  const env = bootQp();
  assert.equal(env.ioInstances.length, 1);
  assert.equal(env.ioInstances[0].targets[0], env.byId['#d2-packet']);
  assert.equal(env.pendingRafs.size, 0);

  // Fire wave packet
  env.firePacket();
  assert.equal(env.pendingRafs.size, 1);
  assert.equal(env.getStepCalls(), 1);
  assert.equal(env.getTotalCnSteps(), 12);

  // Scroll offscreen -> cancels rAF
  env.setIntersecting(false);
  assert.equal(env.pendingRafs.size, 0);
  assert.equal(env.stepRaf(), 0);
  assert.equal(env.getStepCalls(), 1);

  // Scroll back -> resumes tick
  env.setIntersecting(true);
  assert.equal(env.pendingRafs.size, 1);
  env.stepRaf();
  assert.equal(env.getStepCalls(), 2);
  assert.equal(env.getTotalCnSteps(), 24);

  // Hide tab -> cancels rAF; show tab -> resumes
  env.setHidden(true);
  assert.equal(env.pendingRafs.size, 0);
  env.setHidden(false);
  assert.equal(env.pendingRafs.size, 1);

  // #d2-stop clears anim permanently
  env.stopPacket();
  assert.equal(env.pendingRafs.size, 0);
  env.setIntersecting(false);
  env.setIntersecting(true);
  env.setHidden(true);
  env.setHidden(false);
  assert.equal(env.pendingRafs.size, 0, '#d2-stop clears anim permanently');

  // Slider input also clears anim permanently
  env.firePacket();
  assert.equal(env.pendingRafs.size, 1);
  env.moveSlider();
  assert.equal(env.pendingRafs.size, 0);
  env.setIntersecting(false);
  env.setIntersecting(true);
  assert.equal(env.pendingRafs.size, 0, 'slider input clears anim permanently');
});

test('qp.js: prefers-reduced-motion runs single 400-step render with zero rAFs', () => {
  const env = bootQp({ reducedMotion: true });
  env.firePacket();
  assert.equal(env.pendingRafs.size, 0);
  assert.equal(env.getTotalCnSteps(), 400);
});

// ── 4. public/viewer/molstar.js ─────────────────────────────────────────────

async function bootMolstar(opts = {}) {
  let nowMs = 0;
  let nextTimerId = 1;
  const timers = new Map(); // id -> { fn, at, ms }
  const docListeners = new Map();
  const ioInstances = [];
  let docHidden = !!opts.hidden;

  const commitLatencyMs = opts.commitLatencyMs ?? 10;
  let inFlightCommits = 0;
  let maxConcurrentCommits = 0;
  let totalCommits = 0;
  let maxPendingTimersDuringCommit = 0;
  let currentModelIndex = -1;

  const frameCount = opts.frames ?? 6;

  // Minimal DOM tree for Mol* container
  const stageBox = makeEl('div', { className: 'ms-stage' });
  const stage = makeEl('div', { className: 'ms-canvas' });
  const stateEl = makeEl('p', { className: 'ms-state' });
  const infoEl = makeEl('p', { className: 'ms-info' });
  const legendEl = makeEl('p', { className: 'ms-legend', hidden: true });
  const barEl = makeEl('div', { className: 'ms-bar' });
  const csel = makeEl('select');
  const rsel = makeEl('select');
  const fbox = makeEl('span', { className: 'ms-frames', hidden: true });
  const range = makeEl('input', { type: 'range', value: '1' });
  const fnum = makeEl('span', { className: 'ms-fnum' });
  const playBtn = makeEl('button', { className: 'ms-play', attrs: { 'aria-pressed': 'false' }, textContent: 'Play' });
  const spinBtn = makeEl('button', { className: 'ms-spin', attrs: { 'aria-pressed': 'false' } });
  const resetBtn = makeEl('button', { className: 'ms-reset' });
  const pngBtn = makeEl('button', { className: 'ms-png' });
  fbox.querySelector = (sel) => (sel === 'input' ? range : sel === '.ms-fnum' ? fnum : sel === '.ms-play' ? playBtn : null);

  const box = makeEl('div');
  box.contains = (node) => node === stage && stage.isConnected;
  box.querySelector = (sel) => ({
    '.ms-stage': stageBox,
    '.ms-canvas': stage,
    '.ms-state': stateEl,
    '.ms-info': infoEl,
    '.ms-legend': legendEl,
    '.ms-bar': barEl,
    '.ms-color select': csel,
    '.ms-rep select': rsel,
    '.ms-frames': fbox,
    '.ms-spin': spinBtn,
    '.ms-reset': resetBtn,
    '.ms-png': pngBtn,
  }[sel] || null);

  const head = makeEl('head');
  const document = {
    documentElement: { lang: 'en', dataset: { theme: 'light' } },
    head,
    body: makeEl('body'),
    get hidden() { return docHidden; },
    getElementById: () => null,
    createElement: (tag) => {
      const e = makeEl(tag);
      if (tag === 'canvas') e.getContext = (kind) => (kind === 'webgl2' ? {} : null);
      return e;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  class IntersectionObserver {
    constructor(cb, options) {
      this.cb = cb;
      this.options = options;
      this.targets = [];
      this.disconnected = false;
      ioInstances.push(this);
    }
    observe(target) { this.targets.push(target); }
    disconnect() { this.disconnected = true; }
  }

  class ResizeObserver {
    observe() {}
    disconnect() {}
  }

  class MutationObserver {
    observe() {}
    disconnect() {}
  }

  const trajCell = { transform: { ref: 'traj', transformer: { id: 'ms-plugin.trajectory-from-pdb' }, params: {} }, obj: { data: { frameCount } } };
  const modelCell = { transform: { ref: 'model', transformer: { id: 'ms-plugin.model-from-trajectory' }, params: { modelIndex: -1 } } };

  function scheduleTimer(fn, ms) {
    const id = nextTimerId++;
    timers.set(id, { fn, at: nowMs + ms, ms });
    if (inFlightCommits > 0 && timers.size > maxPendingTimersDuringCommit) {
      maxPendingTimersDuringCommit = timers.size;
    }
    return id;
  }

  const plugin = {
    canvas3d: { setProps() {}, requestDraw() {} },
    managers: { structure: { hierarchy: { current: { structures: [] } }, component: { clear: async () => {} } }, camera: { reset() {} } },
    builders: { structure: { tryCreateComponentStatic: async () => null, representation: { addRepresentation: async () => {} } } },
    state: {
      data: {
        cells: new Map([['traj', trajCell], ['model', modelCell]]),
        build() {
          return {
            to() {
              return {
                update(fn) {
                  const nextParams = fn(modelCell.transform.params);
                  return {
                    commit() {
                      totalCommits++;
                      inFlightCommits++;
                      if (inFlightCommits > maxConcurrentCommits) maxConcurrentCommits = inFlightCommits;
                      return new Promise((resolve) => {
                        const finishCommit = () => {
                          modelCell.transform.params = nextParams;
                          currentModelIndex = nextParams.modelIndex;
                          inFlightCommits--;
                          resolve();
                        };
                        // Commit completion timer (tracked separately from playback timers)
                        commitQueue.push({ at: nowMs + commitLatencyMs, fn: finishCommit });
                      });
                    },
                  };
                },
              };
            },
          };
        },
      },
    },
  };
  const commitQueue = [];

  const sandbox = {
    Math, Array, Object, Number, String, Boolean, Set, Map, Error, Promise, console,
    document,
    navigator: { onLine: true },
    matchMedia: (q) => ({ matches: q.includes('prefers-reduced-motion') ? !!opts.reducedMotion : false, addEventListener() {}, removeEventListener() {} }),
    setTimeout: scheduleTimer,
    clearTimeout(id) { timers.delete(id); },
    setInterval() { throw new Error('setInterval should not be used for Mol* trajectory playback'); },
    clearInterval() {},
    ResizeObserver,
    MutationObserver,
    MolAstriaCDN: { sri: () => '' },
    molstar: {
      Viewer: {
        async create() {
          return {
            plugin,
            async loadStructureFromData() {},
            handleResize() {},
            dispose() {},
          };
        },
      },
    },
  };
  if (opts.withIntersectionObserver !== false) {
    sandbox.IntersectionObserver = IntersectionObserver;
  }
  sandbox.window = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(MOLSTAR_CORE_SRC, ctx);
  vm.runInContext(MOLSTAR_SRC, ctx);

  const pdb = [
    'MODEL        1',
    'ATOM      1  CA  ALA A   1       0.000   0.000   0.000  1.00  0.00           C',
    'ENDMDL',
    'MODEL        2',
    'ATOM      1  CA  ALA A   1       1.000   0.000   0.000  1.00  0.00           C',
    'ENDMDL',
  ].join('\n');

  const handle = await sandbox.MolAstriaMolstar.open(box, { pdbText: pdb });

  async function flushMicrotasks() {
    for (let i = 0; i < 6; i++) await Promise.resolve();
  }

  // Advance simulated clock by deltaMs, firing playback timers and commit completions in chronological order.
  async function advanceTime(deltaMs) {
    const target = nowMs + deltaMs;
    while (true) {
      await flushMicrotasks();
      let nextAt = Infinity;
      let kind = null;
      let nextTimerIdToRun = null;
      let nextCommitIdx = -1;

      for (const [id, t] of timers.entries()) {
        if (t.at <= target && t.at < nextAt) {
          nextAt = t.at;
          kind = 'timer';
          nextTimerIdToRun = id;
        }
      }
      for (let i = 0; i < commitQueue.length; i++) {
        if (commitQueue[i].at <= target && commitQueue[i].at < nextAt) {
          nextAt = commitQueue[i].at;
          kind = 'commit';
          nextCommitIdx = i;
        }
      }
      if (!kind) break;
      nowMs = nextAt;
      if (kind === 'timer') {
        const entry = timers.get(nextTimerIdToRun);
        timers.delete(nextTimerIdToRun);
        entry.fn();
      } else {
        const [c] = commitQueue.splice(nextCommitIdx, 1);
        c.fn();
      }
      await flushMicrotasks();
    }
    nowMs = target;
    await flushMicrotasks();
  }

  // Finish initial setFrame(0) commit
  await advanceTime(commitLatencyMs);

  return {
    handle,
    box,
    stage,
    playBtn,
    range,
    timers,
    commitQueue,
    ioInstances,
    docListeners,
    advanceTime,
    flushMicrotasks,
    getStats: () => ({
      inFlightCommits,
      maxConcurrentCommits,
      totalCommits,
      maxPendingTimersDuringCommit,
      currentModelIndex,
    }),
    clickPlay() { playBtn.dispatch('click'); },
    setIntersecting(isIntersecting) {
      assert.ok(ioInstances.length > 0, 'expected IntersectionObserver on stage');
      ioInstances[0].cb([{ target: stage, isIntersecting }]);
    },
    setHidden(v) {
      docHidden = !!v;
      for (const fn of [...(docListeners.get('visibilitychange') || [])]) fn();
    },
  };
}

test('molstar.js: single-flight commits under 350 ms latency over 2000 ms, immediate stop, and no stall on quick pause/play', async () => {
  const env = await bootMolstar({ commitLatencyMs: 350, frames: 6 });
  assert.equal(env.getStats().totalCommits, 1, 'initial setFrame(0) committed');

  // Start playback
  env.clickPlay();
  assert.equal(env.playBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(env.timers.size, 1, 'exactly one playback timeout scheduled');

  // Run 2000 ms with 350 ms commit latency (160 ms delay + 350 ms commit = 510 ms/frame -> ~3-4 commits)
  await env.advanceTime(2000);
  const s = env.getStats();
  assert.equal(s.maxConcurrentCommits, 1, 'at most 1 commit runs at a time');
  assert.equal(s.maxPendingTimersDuringCommit, 0, '0 queued playback timers while commit is in flight');
  assert.ok(s.totalCommits >= 4 && s.totalCommits <= 5, `expected bounded commits (4-5 including frame 0), got ${s.totalCommits}`);

  // Pause while a commit is in flight -> stops immediately after current commit settles
  await env.advanceTime(200); // ensure a commit is in flight or just started
  env.clickPlay();
  assert.equal(env.playBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(env.timers.size, 0);
  const commitsAtStop = env.getStats().totalCommits;
  await env.advanceTime(1000);
  assert.equal(env.getStats().totalCommits, commitsAtStop, 'no further commits after stop()');
  assert.equal(env.timers.size, 0);

  // Quick Pause -> Play while commit is in flight does not stall playback
  env.clickPlay(); // Play
  await env.advanceTime(200); // commit in flight (160ms delay elapsed, 40ms into 350ms commit)
  assert.equal(env.getStats().inFlightCommits, 1);
  env.clickPlay(); // Pause
  env.clickPlay(); // Play again while commit still in flight
  const commitsBeforeResume = env.getStats().totalCommits;
  await env.advanceTime(1000);
  assert.ok(env.getStats().totalCommits > commitsBeforeResume, 'playback continues without stalling after quick pause/play');

  env.handle.destroy();
});

test('molstar.js: pauses offscreen/hidden, respects manual pause, and cleans up IO + visibilitychange on destroy()', async () => {
  const env = await bootMolstar({ commitLatencyMs: 20, frames: 6 });
  assert.equal(env.ioInstances.length, 1);
  assert.equal(env.ioInstances[0].targets[0], env.stage);
  assert.equal(env.ioInstances[0].options?.threshold, 0.15);
  assert.equal((env.docListeners.get('visibilitychange') || []).length, 1);

  // Play, advance 1 frame
  env.clickPlay();
  await env.advanceTime(200);
  const commitsAfterPlay = env.getStats().totalCommits;
  assert.ok(commitsAfterPlay >= 2);

  // Scroll offscreen -> pauses
  env.setIntersecting(false);
  assert.equal(env.timers.size, 0);
  await env.advanceTime(1000);
  assert.equal(env.getStats().totalCommits, commitsAfterPlay, 'zero commits while offscreen');

  // Scroll back -> resumes
  env.setIntersecting(true);
  assert.equal(env.timers.size, 1);
  await env.advanceTime(200);
  const commitsAfterReturn = env.getStats().totalCommits;
  assert.ok(commitsAfterReturn > commitsAfterPlay, 'commits resume when back in view');

  // Hide tab -> pauses; show tab -> resumes
  env.setHidden(true);
  assert.equal(env.timers.size, 0);
  await env.advanceTime(1000);
  assert.equal(env.getStats().totalCommits, commitsAfterReturn, 'zero commits while tab hidden');
  env.setHidden(false);
  assert.equal(env.timers.size, 1);

  // Manual Pause -> stays paused across visibility toggles
  env.clickPlay();
  assert.equal(env.timers.size, 0);
  env.setIntersecting(false);
  env.setIntersecting(true);
  env.setHidden(true);
  env.setHidden(false);
  assert.equal(env.timers.size, 0, 'manual pause stays paused');

  // destroy() disconnects IO and removes visibilitychange listener
  env.handle.destroy();
  assert.equal(env.ioInstances[0].disconnected, true, 'IntersectionObserver disconnected on destroy()');
  assert.equal((env.docListeners.get('visibilitychange') || []).length, 0, 'visibilitychange listener removed on destroy()');
});

test('molstar.js: prefers-reduced-motion uses 600 ms frame delay', async () => {
  const env = await bootMolstar({ commitLatencyMs: 10, frames: 6, reducedMotion: true });
  env.clickPlay();
  assert.equal(env.timers.size, 1);
  const [firstTimer] = [...env.timers.values()];
  assert.equal(firstTimer.ms, 600, 'reduced-motion playback uses 600 ms interval');
  env.handle.destroy();
});
