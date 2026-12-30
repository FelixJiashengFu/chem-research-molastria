// Lifecycle and layout-observation regression tests for public/qchem/world/world.js.
// node --test tools/qchem-world-lifecycle-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const WORLD_MODELS_SRC = readFileSync(new URL('../public/qchem/world/world-models.js', import.meta.url), 'utf8');
const WORLD_SRC = readFileSync(new URL('../public/qchem/world/world.js', import.meta.url), 'utf8');
const WORLD_HTML = readFileSync(new URL('../public/qchem/world/index.html', import.meta.url), 'utf8');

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

function makeEl(tag = 'div', opts = {}) {
  const children = [];
  const listeners = new Map();
  const attrs = new Map(Object.entries(opts.attrs || {}));
  const el = {
    tagName: tag.toUpperCase(),
    id: opts.id || '',
    className: opts.className || '',
    dataset: { ...(opts.dataset || {}) },
    style: { setProperty() {} },
    hidden: !!opts.hidden,
    textContent: opts.textContent || '',
    innerHTML: opts.innerHTML || '',
    value: opts.value ?? '',
    checked: !!opts.checked,
    scrollTop: 0,
    tabIndex: 0,
    classList: makeClassList(opts.classes || []),
    children,
    onclick: null,
    onchange: null,
    oninput: null,
    appendChild(child) { children.push(child); return child; },
    setAttribute(name, val) { attrs.set(String(name), String(val)); },
    getAttribute(name) { return attrs.has(String(name)) ? attrs.get(String(name)) : null; },
    removeAttribute(name) { attrs.delete(String(name)); },
    focus() {},
    setPointerCapture() {},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, ev = {}) {
      for (const fn of listeners.get(type) || []) fn(ev);
    },
    querySelectorAll(sel) {
      if (sel === 'button') return children.filter((c) => c.tagName === 'BUTTON');
      return [];
    },
  };
  return el;
}

function makeWebGL2Stub(stats) {
  const gl = {
    VERTEX_SHADER: 0x8B31,
    FRAGMENT_SHADER: 0x8B30,
    COMPILE_STATUS: 0x8B81,
    LINK_STATUS: 0x8B82,
    ALIASED_POINT_SIZE_RANGE: 0x846E,
    POINTS: 0,
    LINES: 1,
    LINE_STRIP: 3,
    TRIANGLES: 4,
    ARRAY_BUFFER: 0x8892,
    DYNAMIC_DRAW: 0x88E8,
    STATIC_DRAW: 0x88E4,
    FLOAT: 0x1406,
    TEXTURE_2D: 0x0DE1,
    RGBA16F: 0x881A,
    RGBA8: 0x8058,
    RGBA: 0x1908,
    HALF_FLOAT: 0x140B,
    UNSIGNED_BYTE: 0x1401,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812F,
    FRAMEBUFFER: 0x8D40,
    COLOR_ATTACHMENT0: 0x8CE0,
    FRAMEBUFFER_COMPLETE: 0x8CD5,
    COLOR_BUFFER_BIT: 0x4000,
    BLEND: 0x0BE2,
    ONE: 1,
    TEXTURE0: 0x84C0,
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    createProgram: () => ({}),
    attachShader() {},
    linkProgram() {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    getUniformLocation: (_p, n) => ({ n }),
    getParameter: (p) => (p === 0x846E ? [1, 64] : 0),
    createVertexArray: () => ({}),
    bindVertexArray() {},
    createBuffer: () => ({}),
    bindBuffer() {},
    bufferData() {},
    bufferSubData() {},
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    getExtension: () => ({}),
    createTexture: () => ({ id: ++stats.texturesCreated }),
    bindTexture() {},
    texImage2D() { stats.texImage2DCalls++; },
    texParameteri() {},
    deleteTexture() {},
    createFramebuffer: () => ({}),
    bindFramebuffer() {},
    framebufferTexture2D() {},
    checkFramebufferStatus: () => 0x8CD5,
    deleteFramebuffer() {},
    viewport() {},
    clearColor() {},
    clear() { stats.renderClears++; },
    enable() {},
    disable() {},
    blendFunc() {},
    useProgram() {},
    activeTexture() {},
    uniform1i() {},
    uniform1f() {},
    uniform2f() {},
    uniformMatrix4fv() {},
    drawArrays() { stats.drawCalls++; },
  };
  return gl;
}

function make2DContextStub() {
  return {
    clearRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    fillText() {},
    setLineDash() {},
    arc() {},
    fill() {},
  };
}

function bootWorld(opts = {}) {
  let nowMs = opts.startNow ?? 1000;
  let nextRafId = 1;
  const pendingRafs = new Map();
  const winListeners = new Map();
  const docListeners = new Map();
  const ioInstances = [];
  const roInstances = [];
  const stats = {
    rafCalls: 0,
    cafCalls: 0,
    clientWidthReads: 0,
    clientHeightReads: 0,
    panelRectReads: 0,
    renderClears: 0,
    drawCalls: 0,
    texturesCreated: 0,
    texImage2DCalls: 0,
    maxConcurrentRafs: 0,
  };

  let canvasClientW = opts.canvasWidth ?? 1200;
  let canvasClientH = opts.canvasHeight ?? 800;
  let panelRect = { width: 320, height: 600 };

  const gl = makeWebGL2Stub(stats);
  const canvas = makeEl('canvas', { id: 'gl' });
  canvas.width = 0;
  canvas.height = 0;
  Object.defineProperty(canvas, 'clientWidth', {
    get() { stats.clientWidthReads++; return canvasClientW; },
  });
  Object.defineProperty(canvas, 'clientHeight', {
    get() { stats.clientHeightReads++; return canvasClientH; },
  });
  canvas.getContext = (kind) => (kind === 'webgl2' ? gl : null);

  const panel = makeEl('aside', { id: 'panel' });
  panel.getBoundingClientRect = () => {
    stats.panelRectReads++;
    return { ...panelRect };
  };

  const bChart = makeEl('canvas', { id: 'bChart' });
  bChart.width = 600;
  bChart.height = 300;
  bChart.getContext = () => make2DContextStub();

  const sRate = makeEl('div', { id: 'sRate' });
  for (const v of ['0', '1', '2']) sRate.appendChild(makeEl('button', { dataset: { v }, classes: v === '1' ? ['on'] : [] }));
  const bMode = makeEl('div', { id: 'bMode' });
  for (const v of ['chsh', 'free']) bMode.appendChild(makeEl('button', { dataset: { v }, classes: v === 'chsh' ? ['on'] : [] }));
  const bSpeed = makeEl('div', { id: 'bSpeed' });
  for (const v of ['0', '1', '2']) bSpeed.appendChild(makeEl('button', { dataset: { v }, classes: v === '1' ? ['on'] : [] }));

  const nav = makeEl('nav', { id: 'nav' });
  const navButtons = ['overview', 'atom', 'slit', 'tun', 'bell'].map((k) => {
    const b = makeEl('button', { dataset: { k }, classes: k === 'overview' ? ['on'] : [] });
    nav.appendChild(b);
    return b;
  });
  const panelSections = ['overview', 'atom', 'slit', 'tun', 'bell'].map((k) => makeEl('section', { dataset: { k } }));

  const byId = {
    '#gl': canvas,
    '#panel': panel,
    '#nav': nav,
    '#hint': makeEl('div', { id: 'hint' }),
    '#nogl': makeEl('div', { id: 'nogl', hidden: true }),
    '#labels': makeEl('div', { id: 'labels' }),
    '#orbs': makeEl('div', { id: 'orbs' }),
    '#aRead': makeEl('div', { id: 'aRead' }),
    '#aMeasure': makeEl('button', { id: 'aMeasure' }),
    '#aAuto': makeEl('button', { id: 'aAuto' }),
    '#sDetTxt': makeEl('b', { id: 'sDetTxt' }),
    '#sDetect': makeEl('input', { id: 'sDetect' }),
    '#sRate': sRate,
    '#sRead': makeEl('div', { id: 'sRead' }),
    '#sClear': makeEl('button', { id: 'sClear' }),
    '#tV0': makeEl('input', { id: 'tV0', value: '1.4' }),
    '#tW': makeEl('input', { id: 'tW', value: '1' }),
    '#tV0o': makeEl('output', { id: 'tV0o' }),
    '#tWo': makeEl('output', { id: 'tWo' }),
    '#tRead': makeEl('div', { id: 'tRead' }),
    '#tReset': makeEl('button', { id: 'tReset' }),
    '#bChart': bChart,
    '#bMode': bMode,
    '#bThetaRow': makeEl('label', { id: 'bThetaRow', hidden: true }),
    '#bBar': makeEl('div', { id: 'bBar' }),
    '#bSpeed': bSpeed,
    '#bTh': makeEl('input', { id: 'bTh', value: '60' }),
    '#bThO': makeEl('output', { id: 'bThO' }),
    '#bRead': makeEl('div', { id: 'bRead' }),
    '#bFill': makeEl('i', { id: 'bFill' }),
    '#bReset': makeEl('button', { id: 'bReset' }),
    '#fold': makeEl('button', { id: 'fold' }),
  };

  let docHidden = !!opts.hidden;
  let modalOpen = !!opts.modalOpen;
  const docEl = { lang: opts.lang ?? 'en', dataset: opts.embed ? { embed: '1' } : {}, style: { setProperty() {} } };
  const document = {
    documentElement: docEl,
    body: makeEl('body'),
    title: '',
    activeElement: null,
    get hidden() { return docHidden; },
    createElement: (tag) => makeEl(tag),
    querySelector: (sel) => {
      if (modalOpen && /dialog\[open\]|aria-modal/.test(sel)) return {};
      return byId[sel] || null;
    },
    querySelectorAll: (sel) => {
      if (sel === '#orbs .b') return byId['#orbs'].children;
      if (sel === '#nav button') return navButtons;
      if (sel === '#panel section') return panelSections;
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
  };

  let motionOnChange = null;
  let motionState = {
    paused: !!opts.reducedMotion,
    userOverride: opts.userPaused ? true : null,
  };

  class HTMLInputElement {}

  const addEventListener = (type, fn) => {
    if (!winListeners.has(type)) winListeners.set(type, []);
    winListeners.get(type).push(fn);
  };
  const dispatchWindow = (type, ev = {}) => {
    for (const fn of winListeners.get(type) || []) fn(ev);
  };
  const dispatchDocument = (type, ev = {}) => {
    for (const fn of docListeners.get(type) || []) fn(ev);
  };

  const requestAnimationFrame = (cb) => {
    stats.rafCalls++;
    const id = nextRafId++;
    pendingRafs.set(id, cb);
    if (pendingRafs.size > stats.maxConcurrentRafs) stats.maxConcurrentRafs = pendingRafs.size;
    return id;
  };
  const cancelAnimationFrame = (id) => {
    stats.cafCalls++;
    pendingRafs.delete(id);
  };

  class IntersectionObserver {
    constructor(cb) {
      this.cb = cb;
      this.targets = [];
      ioInstances.push(this);
    }
    observe(target) { this.targets.push(target); }
  }

  class ResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.targets = [];
      roInstances.push(this);
    }
    observe(target) { this.targets.push(target); }
  }

  const sandbox = {
    Math,
    Float32Array,
    Float64Array,
    Uint8Array,
    Map,
    Set,
    Array,
    Object,
    Error,
    Number,
    String,
    Boolean,
    console,
    HTMLInputElement,
    document,
    location: { origin: 'https://molastria.test' },
    innerWidth: opts.innerWidth ?? 1200,
    innerHeight: opts.innerHeight ?? 800,
    devicePixelRatio: opts.dpr ?? 2,
    performance: { now: () => nowMs },
    getComputedStyle: () => ({ getPropertyValue: () => '#888' }),
    matchMedia: (q) => ({
      matches: q.includes('prefers-reduced-motion') ? !!opts.reducedMotion : false,
      addEventListener() {},
    }),
    addEventListener,
    requestAnimationFrame,
    cancelAnimationFrame,
    IntersectionObserver,
    MolAstriaWidgets: {
      canvasControls(_cv, cfg) {
        motionOnChange = cfg.motion.onChange;
        if (opts.preBootMessage) {
          dispatchWindow('message', {
            origin: 'https://molastria.test',
            data: { molastriaWorld: opts.preBootMessage },
          });
        }
        return {
          motion: {
            getState: () => ({ ...motionState }),
            isReduced: () => !!motionState.paused && motionState.userOverride === null,
          },
        };
      },
    },
  };
  if (opts.withResizeObserver !== false) {
    sandbox.ResizeObserver = ResizeObserver;
  }
  if (opts.molAstriaShortcut) {
    sandbox.MolAstriaShortcut = opts.molAstriaShortcut;
  }
  sandbox.window = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(WORLD_MODELS_SRC, ctx);
  vm.runInContext(WORLD_SRC, ctx);

  function stepRaf(deltaMs = 16.67) {
    nowMs += deltaMs;
    const entries = [...pendingRafs.entries()];
    pendingRafs.clear();
    for (const [, cb] of entries) cb(nowMs);
    return entries.length;
  }

  return {
    sandbox,
    stats,
    byId,
    canvas,
    panel,
    nav,
    navButtons,
    panelSections,
    pendingRafs,
    ioInstances,
    roInstances,
    getNow: () => nowMs,
    advanceClock(deltaMs) { nowMs += deltaMs; },
    stepRaf,
    setCanvasSize(w, h) { canvasClientW = w; canvasClientH = h; },
    setPanelRect(w, h) { panelRect = { width: w, height: h }; },
    setModalOpen(open) { modalOpen = !!open; },
    dispatchWindow,
    HTMLInputElement,
    postHost(msg) {
      dispatchWindow('message', { origin: 'https://molastria.test', data: { molastriaWorld: msg } });
    },
    setHidden(v) {
      docHidden = !!v;
      dispatchDocument('visibilitychange');
    },
    setIntersecting(isIntersecting) {
      assert.ok(ioInstances.length > 0, 'expected IntersectionObserver to be registered');
      ioInstances[0].cb([{ target: canvas, isIntersecting }]);
    },
    setMotion(next) {
      motionState = { ...motionState, ...next };
      assert.ok(motionOnChange, 'expected motion onChange callback');
      motionOnChange({ ...motionState });
    },
    triggerResizeObserver(targets) {
      assert.ok(roInstances.length > 0, 'expected ResizeObserver to be registered');
      roInstances[0].cb(targets.map((target) => ({ target })));
    },
    triggerWindowResize() {
      dispatchWindow('resize');
    },
  };
}

test('all five pause guards cancel rAF with zero wakeups while paused and resume cleanly', () => {
  const env = bootWorld();
  assert.equal(env.sandbox.__quantum.running, true);
  assert.equal(env.pendingRafs.size, 1, 'exactly one rAF scheduled on active boot');
  assert.equal(env.stepRaf(16), 1);
  assert.equal(env.pendingRafs.size, 1);

  const guards = [
    ['host', () => env.postHost('pause'), () => env.postHost('resume')],
    ['offscreen', () => env.setIntersecting(false), () => env.setIntersecting(true)],
    ['hidden', () => env.setHidden(true), () => env.setHidden(false)],
    ['user', () => env.setMotion({ paused: true, userOverride: true }), () => env.setMotion({ paused: false, userOverride: false })],
    ['reduced', () => env.setMotion({ paused: true, userOverride: null }), () => env.setMotion({ paused: false, userOverride: false })],
  ];

  for (const [name, pause, resume] of guards) {
    const cafBefore = env.stats.cafCalls;
    const rafBefore = env.stats.rafCalls;
    pause();
    assert.equal(env.sandbox.__quantum.running, false, `${name}: should report not running`);
    assert.equal(env.stats.cafCalls, cafBefore + 1, `${name}: should cancel active rAF`);
    assert.equal(env.pendingRafs.size, 0, `${name}: zero pending rAFs while paused`);
    assert.equal(env.stepRaf(16), 0, `${name}: zero rAF callbacks while paused`);
    assert.equal(env.stats.rafCalls, rafBefore, `${name}: no new rAF queued while paused`);

    resume();
    assert.equal(env.sandbox.__quantum.running, true, `${name}: should report running after resume`);
    assert.equal(env.pendingRafs.size, 1, `${name}: single rAF queued after resume`);
    assert.equal(env.stepRaf(16), 1, `${name}: frame runs cleanly after resume`);
  }

  // Overlapping guards stay paused until the last guard clears
  env.postHost('pause');
  env.setHidden(true);
  assert.equal(env.pendingRafs.size, 0);
  env.postHost('resume');
  assert.equal(env.sandbox.__quantum.running, false, 'still paused while hidden');
  assert.equal(env.pendingRafs.size, 0);
  env.setHidden(false);
  assert.equal(env.sandbox.__quantum.running, true);
  assert.equal(env.pendingRafs.size, 1);

  // Rapid pause/resume never schedules duplicate rAF handles
  for (let i = 0; i < 10; i++) {
    env.postHost('pause');
    env.postHost('resume');
    env.postHost('resume');
  }
  assert.equal(env.pendingRafs.size, 1);
  assert.equal(env.stats.maxConcurrentRafs, 1, 'never more than one concurrent rAF');
});

test('booting paused (hidden, reduced motion, or pre-boot host pause) schedules zero rAFs and pre-boot resume does not run early', () => {
  const hiddenEnv = bootWorld({ hidden: true });
  assert.equal(hiddenEnv.sandbox.__quantum.running, false);
  assert.equal(hiddenEnv.stats.rafCalls, 0, 'hidden tab schedules zero rAFs at boot');
  assert.equal(hiddenEnv.pendingRafs.size, 0);
  assert.ok(hiddenEnv.stats.renderClears >= 1, 'renders initial static frame');
  hiddenEnv.setHidden(false);
  assert.equal(hiddenEnv.pendingRafs.size, 1, 'starts loop when tab becomes visible');

  const reducedEnv = bootWorld({ reducedMotion: true });
  assert.equal(reducedEnv.sandbox.__quantum.running, false);
  assert.equal(reducedEnv.stats.rafCalls, 0, 'reduced-motion boot schedules zero rAFs');
  assert.equal(reducedEnv.pendingRafs.size, 0);

  const prePauseEnv = bootWorld({ preBootMessage: 'pause' });
  assert.equal(prePauseEnv.sandbox.__quantum.running, false);
  assert.equal(prePauseEnv.stats.rafCalls, 0, 'pre-boot host pause schedules zero rAFs');
  assert.equal(prePauseEnv.pendingRafs.size, 0);

  const preResumeEnv = bootWorld({ preBootMessage: 'resume' });
  assert.equal(preResumeEnv.sandbox.__quantum.running, true);
  assert.equal(preResumeEnv.stats.rafCalls, 1, 'pre-boot host resume does not schedule before boot completes');
  assert.equal(preResumeEnv.pendingRafs.size, 1);
});

test('resuming after a long pause resets last timestamp and avoids degrade()', () => {
  const env = bootWorld({ dpr: 2 });
  env.stepRaf(16);
  const initialTexCalls = env.stats.texImage2DCalls;
  env.postHost('pause');
  env.advanceClock(60_000);
  env.postHost('resume');
  const tBefore = env.sandbox.__quantum.time;
  env.stepRaf(16);
  const dt = env.sandbox.__quantum.time - tBefore;
  assert.ok(dt > 0.01 && dt < 0.03, `expected ~16ms step after long pause, got ${dt}`);
  assert.equal(env.stats.texImage2DCalls, initialTexCalls, 'no target reallocation / degrade triggered');
});

test('paused interactive updates render a single frame without scheduling rAF', () => {
  const env = bootWorld({ reducedMotion: true });
  assert.equal(env.stats.rafCalls, 0);
  const clearsBefore = env.stats.renderClears;

  // Click an orbital preset button while paused
  const orbBtn = env.byId['#orbs'].children[0];
  assert.ok(orbBtn, 'expected orbital buttons to be created');
  orbBtn.onclick();
  assert.equal(env.stats.renderClears, clearsBefore + 1, 'orbital change triggers single static redraw');
  assert.equal(env.stats.rafCalls, 0, 'redrawIfPaused does not schedule rAF');

  // Toggle panel fold while paused
  const rectBefore = env.stats.panelRectReads;
  env.byId['#fold'].onclick({ currentTarget: env.byId['#fold'] });
  assert.equal(env.stats.renderClears, clearsBefore + 2);
  assert.equal(env.stats.panelRectReads, rectBefore + 1, 'fold marks layout dirty and re-reads panel rect');
  assert.equal(env.stats.rafCalls, 0);
});

test('steady-state active frames avoid DOM geometry reads until ResizeObserver or degrade() fires', () => {
  const env = bootWorld({ dpr: 2 });
  // First frame performs initial resize() and syncLayout()
  env.stepRaf(16);
  assert.equal(env.stats.clientWidthReads, 1);
  assert.equal(env.stats.clientHeightReads, 1);
  assert.equal(env.stats.panelRectReads, 1);

  // Run 40 steady-state frames (crossing multiple 16-frame tick boundaries)
  for (let i = 0; i < 40; i++) env.stepRaf(16);
  assert.equal(env.stats.clientWidthReads, 1, 'no clientWidth reads in steady state');
  assert.equal(env.stats.clientHeightReads, 1, 'no clientHeight reads in steady state');
  assert.equal(env.stats.panelRectReads, 1, 'no getBoundingClientRect reads in steady state');

  // ResizeObserver on canvas marks canvasDirty
  env.setCanvasSize(1000, 700);
  env.triggerResizeObserver([env.canvas]);
  env.stepRaf(16);
  assert.equal(env.stats.clientWidthReads, 2);
  assert.equal(env.stats.clientHeightReads, 2);
  assert.equal(env.stats.panelRectReads, 1, 'canvas resize does not re-read panel rect');
  env.stepRaf(16);
  assert.equal(env.stats.clientWidthReads, 2, 'subsequent frame does not re-read clientWidth');

  // ResizeObserver on panel marks layoutDirty
  env.setPanelRect(280, 600);
  env.triggerResizeObserver([env.panel]);
  env.stepRaf(16);
  assert.equal(env.stats.panelRectReads, 2);
  assert.equal(env.stats.clientWidthReads, 2, 'panel resize does not re-read canvas dimensions');
  env.stepRaf(16);
  assert.equal(env.stats.panelRectReads, 2);

  // Trigger degrade() via sustained slow frames (frameAvg > 26, time > 4, slow > 90)
  const texBeforeDegrade = env.stats.texImage2DCalls;
  const cwBeforeDegrade = env.stats.clientWidthReads;
  for (let i = 0; i < 200; i++) env.stepRaf(45);
  assert.ok(env.stats.clientWidthReads > cwBeforeDegrade, 'degrade() marks canvasDirty and triggers resize()');
  assert.ok(env.stats.texImage2DCalls > texBeforeDegrade, 'degrade() reallocates WebGL targets at lower DPR');
});

test('fallback without ResizeObserver updates on window resize, #fold, and goTo, and __quantum.advance works', () => {
  const env = bootWorld({ withResizeObserver: false });
  assert.equal(env.roInstances.length, 0);
  env.stepRaf(16);
  assert.equal(env.stats.clientWidthReads, 1);
  assert.equal(env.stats.panelRectReads, 1);

  for (let i = 0; i < 20; i++) env.stepRaf(16);
  assert.equal(env.stats.clientWidthReads, 1);
  assert.equal(env.stats.panelRectReads, 1);

  env.triggerWindowResize();
  env.stepRaf(16);
  assert.equal(env.stats.clientWidthReads, 2);
  assert.equal(env.stats.panelRectReads, 2);

  env.sandbox.__quantum.goTo('atom');
  env.stepRaf(16);
  assert.equal(env.stats.panelRectReads, 3, 'goTo marks layoutDirty');

  const t0 = env.sandbox.__quantum.time;
  env.sandbox.__quantum.advance(0.5);
  assert.ok(Math.abs((env.sandbox.__quantum.time - t0) - 0.5) < 1e-6, '__quantum.advance advances time deterministically');
});

test('digit shortcuts 1-5 are scoped to #nav without modifiers while ArrowLeft/ArrowRight remain on window', () => {
  const env = bootWorld({ reducedMotion: true });
  const activeKey = () => env.navButtons.find((b) => b.classList.contains('on'))?.dataset.k;
  const keyEv = (overrides = {}) => {
    let prevented = false;
    return {
      key: '1',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      isComposing: false,
      keyCode: 49,
      defaultPrevented: false,
      preventDefault() { prevented = true; this.defaultPrevented = true; },
      get prevented() { return prevented; },
      ...overrides,
    };
  };

  assert.equal(activeKey(), 'overview');
  assert.equal(env.navButtons[0].getAttribute('aria-current'), 'page');
  for (const b of env.navButtons.slice(1)) {
    assert.equal(b.getAttribute('aria-current'), null);
  }

  // #nav buttons expose aria-keyshortcuts="1" through "5" in index.html
  for (const [k, n] of [['overview', '1'], ['atom', '2'], ['slit', '3'], ['tun', '4'], ['bell', '5']]) {
    assert.match(WORLD_HTML, new RegExp(`data-k="${k}"[^>]*aria-keyshortcuts="${n}"`), `#nav button ${k} exposes aria-keyshortcuts="${n}"`);
  }

  // Bare digit keys on window must NOT switch scenes (WCAG 2.2 SC 2.1.4)
  for (const key of ['2', '3', '4', '5']) {
    env.dispatchWindow('keydown', keyEv({ key, target: env.canvas }));
  }
  assert.equal(activeKey(), 'overview', 'window keydown digits do not switch scenes');

  // Modifier + digit (including Shift) on #nav must NOT switch scenes or preventDefault
  for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true }]) {
    const ev = keyEv({ key: '2', ...mod });
    env.nav.dispatch('keydown', ev);
    assert.equal(ev.prevented, false, 'ignored modified digit does not call preventDefault');
  }
  assert.equal(activeKey(), 'overview', 'modified digit keys on #nav do not switch scenes');

  // IME composition (isComposing and keyCode 229) and defaultPrevented must NOT switch scenes
  for (const guard of [{ isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }]) {
    const ev = keyEv({ key: '3', ...guard });
    env.nav.dispatch('keydown', ev);
    assert.equal(ev.prevented, false, 'IME/defaultPrevented digit does not call preventDefault');
  }
  assert.equal(activeKey(), 'overview', 'IME or already-prevented digits on #nav do not switch scenes');

  // Active modal blocks #nav digit shortcuts in standalone DOM fallback mode
  env.setModalOpen(true);
  const modalEv = keyEv({ key: '3' });
  env.nav.dispatch('keydown', modalEv);
  assert.equal(activeKey(), 'overview', 'open modal blocks #nav digit shortcuts');
  assert.equal(modalEv.prevented, false, 'modal-blocked digit does not call preventDefault');
  env.setModalOpen(false);

  // When window.MolAstriaShortcut is present, #nav delegates blocking to MolAstriaShortcut.isBlocked(e)
  let blockedCalls = 0;
  const scEnv = bootWorld({
    reducedMotion: true,
    molAstriaShortcut: {
      isBlocked: () => { blockedCalls++; return true; },
    },
  });
  const scEv = keyEv({ key: '4' });
  scEnv.nav.dispatch('keydown', scEv);
  assert.equal(blockedCalls, 1, 'delegates to window.MolAstriaShortcut.isBlocked when available');
  assert.equal(scEnv.navButtons.find((b) => b.classList.contains('on'))?.dataset.k, 'overview');
  assert.equal(scEv.prevented, false);

  // Bare digit keys on #nav switch scenes, call preventDefault(), and sync aria-current
  const ev4 = keyEv({ key: '4' });
  env.nav.dispatch('keydown', ev4);
  assert.equal(ev4.prevented, true, 'handled digit calls preventDefault()');
  assert.equal(activeKey(), 'tun');
  assert.equal(env.navButtons[3].getAttribute('aria-current'), 'page');
  assert.equal(env.navButtons[0].getAttribute('aria-current'), null);

  const ev2 = keyEv({ key: '2' });
  env.nav.dispatch('keydown', ev2);
  assert.equal(ev2.prevented, true, 'handled digit calls preventDefault()');
  assert.equal(activeKey(), 'atom');
  assert.equal(env.navButtons[1].getAttribute('aria-current'), 'page');
  assert.equal(env.navButtons[3].getAttribute('aria-current'), null);

  // ArrowRight / ArrowLeft on window still switch scenes outside inputs
  env.dispatchWindow('keydown', { key: 'ArrowRight', target: env.panel });
  assert.equal(activeKey(), 'slit');
  assert.equal(env.navButtons[2].getAttribute('aria-current'), 'page');

  env.dispatchWindow('keydown', { key: 'ArrowLeft', target: env.panel });
  assert.equal(activeKey(), 'atom');

  // Arrow keys inside an HTMLInputElement are ignored
  env.dispatchWindow('keydown', { key: 'ArrowRight', target: new env.HTMLInputElement() });
  assert.equal(activeKey(), 'atom');

  // Bilingual hint copy mentions nav focus requirement
  assert.match(env.byId['#hint'].textContent, /focus nav.*1–5/i);
  const zhEnv = bootWorld({ reducedMotion: true, lang: 'zh-CN', embed: true });
  assert.match(zhEnv.byId['#hint'].textContent, /聚焦导航栏.*1–5/);
});

test('ARIA toggle states stay synchronized for #fold, #orbs, #aAuto, and segmented controls', () => {
  const env = bootWorld({ reducedMotion: true });

  // #fold starts expanded on desktop
  const foldBtn = env.byId['#fold'];
  assert.equal(env.panel.classList.contains('folded'), false);
  assert.equal(foldBtn.getAttribute('aria-expanded'), 'true');
  assert.equal(foldBtn.textContent, 'Fold');

  foldBtn.onclick({ currentTarget: foldBtn });
  assert.equal(env.panel.classList.contains('folded'), true);
  assert.equal(foldBtn.getAttribute('aria-expanded'), 'false');
  assert.equal(foldBtn.textContent, 'Unfold');

  foldBtn.onclick({ currentTarget: foldBtn });
  assert.equal(env.panel.classList.contains('folded'), false);
  assert.equal(foldBtn.getAttribute('aria-expanded'), 'true');
  assert.equal(foldBtn.textContent, 'Fold');

  // Compact embedded viewport auto-folds with aria-expanded="false"
  const compactEnv = bootWorld({ reducedMotion: true, embed: true, innerWidth: 400, innerHeight: 700 });
  assert.equal(compactEnv.panel.classList.contains('folded'), true);
  assert.equal(compactEnv.byId['#fold'].getAttribute('aria-expanded'), 'false');
  assert.equal(compactEnv.byId['#fold'].textContent, 'Unfold');

  // #orbs buttons sync aria-pressed on init (default 3dz) and click
  const orbBtns = env.byId['#orbs'].children;
  assert.ok(orbBtns.length > 1);
  for (const b of orbBtns) {
    assert.equal(b.getAttribute('aria-pressed'), String(b.dataset.id === '3dz'));
  }
  orbBtns[0].onclick();
  for (const b of orbBtns) {
    assert.equal(b.getAttribute('aria-pressed'), String(b === orbBtns[0]));
    assert.equal(b.classList.contains('on'), b === orbBtns[0]);
  }

  // #aAuto toggles aria-pressed with .on
  const autoBtn = env.byId['#aAuto'];
  assert.equal(autoBtn.getAttribute('aria-pressed'), 'false');
  autoBtn.onclick({ currentTarget: autoBtn });
  assert.equal(autoBtn.classList.contains('on'), true);
  assert.equal(autoBtn.getAttribute('aria-pressed'), 'true');
  autoBtn.onclick({ currentTarget: autoBtn });
  assert.equal(autoBtn.classList.contains('on'), false);
  assert.equal(autoBtn.getAttribute('aria-pressed'), 'false');

  // Segmented controls (#sRate, #bMode, #bSpeed) initialize and update aria-pressed
  for (const [sel, initialVal, nextIdx] of [
    ['#sRate', '1', 2],
    ['#bMode', 'chsh', 1],
    ['#bSpeed', '1', 0],
  ]) {
    const btns = env.byId[sel].children;
    for (const b of btns) {
      assert.equal(b.getAttribute('aria-pressed'), String(b.dataset.v === initialVal), `${sel} initial aria-pressed`);
    }
    btns[nextIdx].onclick();
    for (const b of btns) {
      assert.equal(b.getAttribute('aria-pressed'), String(b === btns[nextIdx]), `${sel} updated aria-pressed`);
      assert.equal(b.classList.contains('on'), b === btns[nextIdx], `${sel} updated .on`);
    }
  }
});
