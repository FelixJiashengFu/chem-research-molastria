// Tests and 100-frame benchmark for public/shared-canvas-theme.js and the 28 Canvas2D science modules.
//   node --test tools/canvas-theme-cache-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUB = path.join(ROOT, 'public');
const readPub = (rel) => fs.readFileSync(path.join(PUB, rel), 'utf8');

const LIGHT_VARS = {
  '--ink': '#16201c',
  '--ink-2': '#384640',
  '--muted': '#5b6a63',
  '--faint': '#8b9992',
  '--line': '#d7ded9',
  '--line-strong': '#9db0a7',
  '--accent-text': '#204f3d',
  '--accent': '#2f6b4f',
  '--gold': '#b58420',
  '--info': '#24669c',
  '--warn': '#b86a1f',
  '--ok': '#26734d',
  '--danger': '#b83b3b',
  '--paper': '#f6f5ee',
  '--surface': '#ffffff',
  '--violet': '#7c52c9',
};

const DARK_VARS = {
  '--ink': '#edf3ef',
  '--ink-2': '#c4d2ca',
  '--muted': '#90a399',
  '--faint': '#60736a',
  '--line': '#2a3832',
  '--line-strong': '#4a6056',
  '--accent-text': '#9fd0aa',
  '--accent': '#5ca67c',
  '--gold': '#e5b857',
  '--info': '#6ab0e8',
  '--warn': '#e59a54',
  '--ok': '#66c293',
  '--danger': '#e57373',
  '--paper': '#101613',
  '--surface': '#18221e',
  '--violet': '#b392f0',
};

function createThemeSandbox() {
  const attrs = new Map();
  const docListeners = new Map();
  const mqListeners = [];
  const observers = [];
  let schemeDark = false;
  let styleCalls = 0;
  let rootStyleCalls = 0;
  let bodyStyleCalls = 0;

  const notifyObservers = (attrName) => {
    for (const obs of observers) {
      if (!obs.filter || obs.filter.includes(attrName)) {
        obs.cb([{ type: 'attributes', attributeName: attrName }]);
      }
    }
  };

  const root = {
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null; },
    setAttribute(name, val, silent = false) {
      attrs.set(name, String(val));
      if (!silent) notifyObservers(name);
    },
    removeAttribute(name, silent = false) {
      attrs.delete(name);
      if (!silent) notifyObservers(name);
    },
  };

  const body = { tagName: 'BODY' };

  const document = {
    documentElement: root,
    body,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      for (const fn of docListeners.get(ev.type) || []) fn(ev);
    },
  };

  function currentVars() {
    const theme = attrs.get('data-theme');
    const dark = theme ? theme === 'dark' : schemeDark;
    const base = { ...(dark ? DARK_VARS : LIGHT_VARS) };
    const st = attrs.get('style') || '';
    const m = st.match(/--ink:\s*([^;]+)/);
    if (m) base['--ink'] = m[1].trim();
    return base;
  }

  function currentFont() {
    const f = attrs.get('data-font') || '';
    if (f === 'serif') return '"Songti SC", Georgia, serif';
    if (f === 'kai') return '"Kaiti SC", serif';
    return 'Inter, "PingFang SC", sans-serif';
  }

  function getComputedStyle(el) {
    styleCalls++;
    if (el === root) {
      rootStyleCalls++;
      const vars = currentVars();
      return { getPropertyValue: (n) => vars[n] || '' };
    }
    if (el === body) {
      bodyStyleCalls++;
      return { fontFamily: currentFont() };
    }
    return { getPropertyValue: () => '', fontFamily: currentFont() };
  }

  class MutationObserver {
    constructor(cb) { this.cb = cb; this.filter = null; }
    observe(_target, opts = {}) {
      this.filter = opts.attributeFilter || null;
      observers.push(this);
    }
    disconnect() {}
  }

  const window = {
    document,
    getComputedStyle,
    MutationObserver,
    matchMedia(q) {
      return {
        media: q,
        get matches() { return q.includes('dark') ? schemeDark : false; },
        addEventListener(type, fn) { if (type === 'change') mqListeners.push(fn); },
      };
    },
  };

  const sandbox = {
    window,
    document,
    getComputedStyle,
    MutationObserver,
    matchMedia: window.matchMedia,
  };
  vm.runInNewContext(readPub('shared-canvas-theme.js'), sandbox, { filename: 'public/shared-canvas-theme.js' });

  return {
    sandbox,
    theme: window.MolAstriaCanvasTheme,
    root,
    document,
    get counts() { return { total: styleCalls, root: rootStyleCalls, body: bodyStyleCalls }; },
    resetCounts() { styleCalls = 0; rootStyleCalls = 0; bodyStyleCalls = 0; },
    setSchemeDark(v) {
      schemeDark = v;
      for (const fn of mqListeners) fn({ matches: v });
    },
  };
}

test('shared-canvas-theme.js caches 16 tokens and fontFamily lazily and invalidates on all theme triggers', () => {
  const env = createThemeSandbox();
  const T = env.theme;
  assert.ok(T, 'window.MolAstriaCanvasTheme must be exposed');

  // Lazy: zero getComputedStyle calls on script load
  assert.equal(env.counts.total, 0, 'loading shared-canvas-theme.js must not call getComputedStyle');
  const v0 = T.version();

  // First colors() call reads root once and populates all 16 tokens
  const c1 = T.colors();
  assert.equal(env.counts.root, 1);
  assert.equal(env.counts.body, 0);
  const expectedKeys = [
    'ink', 'ink2', 'muted', 'faint', 'line', 'strong', 'accent', 'accentFill',
    'gold', 'info', 'warn', 'ok', 'danger', 'paper', 'surface', 'violet',
  ];
  for (const k of expectedKeys) assert.ok(c1[k], `missing token ${k}`);
  assert.equal(c1.ink, LIGHT_VARS['--ink']);
  assert.equal(c1.violet, LIGHT_VARS['--violet']);
  assert.equal(c1.danger, LIGHT_VARS['--danger']);

  // Repeated colors() calls make zero additional getComputedStyle calls
  for (let i = 0; i < 50; i++) assert.strictEqual(T.colors(), c1);
  assert.equal(env.counts.root, 1);

  // First font() call reads body once; repeated calls reuse cached fontFamily
  const f1 = T.font(12, 600);
  assert.equal(f1, '600 12px Inter, "PingFang SC", sans-serif');
  assert.equal(env.counts.body, 1);
  for (let i = 0; i < 50; i++) assert.equal(T.font(11 + (i % 4), 500), `500 ${11 + (i % 4)}px Inter, "PingFang SC", sans-serif`);
  assert.equal(env.counts.body, 1);

  // 1. data-theme mutation invalidates cache and increments version
  env.root.setAttribute('data-theme', 'dark');
  assert.ok(T.version() > v0, 'version increments on data-theme change');
  const v1 = T.version();
  const cDark = T.colors();
  assert.equal(cDark.ink, DARK_VARS['--ink']);
  assert.equal(cDark.violet, DARK_VARS['--violet']);
  assert.equal(env.counts.root, 2);

  // 2. data-font mutation (including synchronous read before MutationObserver)
  env.root.setAttribute('data-font', 'serif', true); // silent: simulates sync read before observer microtask
  assert.ok(T.version() > v1, 'sync drift check bumps version on data-font change');
  const fSerif = T.font(13, 700);
  assert.equal(fSerif, '700 13px "Songti SC", Georgia, serif');
  assert.equal(env.counts.body, 2);

  // 3. style attribute mutation invalidates cache
  const v2 = T.version();
  env.root.setAttribute('style', '--ink: #123456;');
  assert.ok(T.version() > v2, 'version increments on style change');
  assert.equal(T.colors().ink, '#123456');
  assert.equal(env.counts.root, 3);

  // 4. prefers-color-scheme change invalidates cache
  env.root.removeAttribute('data-theme');
  env.root.removeAttribute('style');
  assert.equal(T.colors().ink, LIGHT_VARS['--ink']);
  const v3 = T.version();
  env.setSchemeDark(true);
  assert.ok(T.version() > v3, 'version increments on prefers-color-scheme change');
  assert.equal(T.colors().ink, DARK_VARS['--ink']);

  // 5. chemhub:theme event invalidates cache
  const v4 = T.version();
  env.document.dispatchEvent({ type: 'chemhub:theme', detail: { dark: false } });
  assert.ok(T.version() > v4, 'version increments on chemhub:theme event');
  env.resetCounts();
  T.colors();
  T.font(12);
  assert.equal(env.counts.root, 1);
  assert.equal(env.counts.body, 1);
});

test('play-wave2d.js 100-frame benchmark: 0 getComputedStyle after frame 1, 0 redundant ratio writes, <=1 clientWidth read/frame', () => {
  function runWave2dFrames({ useSharedCache, frames = 100 }) {
    const env = createThemeSandbox();
    let clientWidthReads = 0;
    let ratioWrites = 0;
    let ratioVal = '';
    let mockClientWidth = 640;

    const noop = () => {};
    const makeCtx = () => ({
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: noop,
      setTransform: noop,
      clearRect: noop,
      drawImage: noop,
      strokeRect: noop,
      setLineDash: noop,
      beginPath: noop,
      moveTo: noop,
      lineTo: noop,
      stroke: noop,
      fillText: noop,
      strokeText: noop,
      arc: noop,
      fill: noop,
      imageSmoothingEnabled: true,
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 1,
      globalAlpha: 1,
      font: '',
      textAlign: 'left',
    });

    const makeEl = (tag) => ({
      tagName: tag.toUpperCase(),
      width: 600,
      height: 408,
      dataset: {},
      textContent: '',
      disabled: false,
      style: {},
      append: noop,
      replaceChildren: noop,
      addEventListener: noop,
      setAttribute: noop,
      toggleAttribute: noop,
      getContext: () => makeCtx(),
    });

    const cv = makeEl('canvas');
    Object.defineProperty(cv, 'clientWidth', {
      get() { clientWidthReads++; return mockClientWidth; },
    });
    const datasetObj = {};
    Object.defineProperty(datasetObj, 'ratio', {
      get() { return ratioVal; },
      set(v) { ratioWrites++; ratioVal = String(v); },
      enumerable: true,
    });
    cv.dataset = datasetObj;

    const elements = new Map([
      ['#wv-cv', cv],
      ['#wv-msg', makeEl('p')],
      ['#wv-read', makeEl('dl')],
      ['#wv-go', makeEl('button')],
      ['#wv-demo', makeEl('button')],
      ['#wv-phase', makeEl('button')],
      ['#wv-task', makeEl('p')],
      ['#wv-levels', makeEl('div')],
      ['#wv-reset', makeEl('button')],
      ['#wv-clear', makeEl('button')],
      ['[data-score="wave"]', makeEl('span')],
    ]);

    const sandbox = env.sandbox;
    sandbox.window.devicePixelRatio = 1;
    sandbox.document.createElement = (tag) => makeEl(tag);
    sandbox.performance = { now: () => 0 };
    sandbox.requestAnimationFrame = () => 1;
    sandbox.cancelAnimationFrame = noop;
    if (!useSharedCache) delete sandbox.window.MolAstriaCanvasTheme;

    vm.runInNewContext(readPub('qchem/play-wave2d-models.js'), sandbox, { filename: 'public/qchem/play-wave2d-models.js' });
    vm.runInNewContext(readPub('qchem/play-wave2d.js'), sandbox, { filename: 'public/qchem/play-wave2d.js' });

    const fit = (c, width) => {
      if (!c.dataset.ratio) c.dataset.ratio = String(c.height / c.width);
      const w = Math.max(220, (width ?? c.clientWidth) || 600);
      const h = Math.round(w * Number(c.dataset.ratio));
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      return { ctx: c.getContext('2d'), w, h };
    };

    const colors = () => (
      sandbox.window.MolAstriaCanvasTheme
        ? sandbox.window.MolAstriaCanvasTheme.colors()
        : (() => {
            const s = sandbox.getComputedStyle(sandbox.document.documentElement);
            const g = (n) => s.getPropertyValue(n).trim();
            return {
              ink: g('--ink'), ink2: g('--ink-2'), muted: g('--muted'), line: g('--line'),
              strong: g('--line-strong'), paper: g('--paper'), surface: g('--surface'),
              accent: g('--accent-text'), gold: g('--gold'), info: g('--info'),
              warn: g('--warn'), ok: g('--ok'), violet: g('--violet'), danger: g('--danger'),
            };
          })()
    );
    const font = (px, w = 500) => (
      sandbox.window.MolAstriaCanvasTheme
        ? sandbox.window.MolAstriaCanvasTheme.font(px, w)
        : `${w} ${px}px ${sandbox.getComputedStyle(sandbox.document.body).fontFamily}`
    );

    const kit = {
      $: (s) => elements.get(s) || makeEl('div'),
      $$: () => [],
      t: (s) => s,
      say: noop,
      fit,
      colors,
      font,
      pct: (v) => `${(v * 100).toFixed(1)}%`,
      best: {},
      save: noop,
      renderBest: noop,
      toRGB: () => [120, 140, 160],
    };

    const { wave } = sandbox.window.MOLASTRIA_PLAY_WAVE(kit);
    // Initial frame (choose(0) calls draw() once during init)
    wave.init();
    const initStyleCalls = env.counts.total;
    const initRatioWrites = ratioWrites;

    // Reset counters for 100 steady-state frames at fixed viewport width
    env.resetCounts();
    clientWidthReads = 0;
    ratioWrites = 0;

    for (let i = 0; i < frames; i++) {
      wave.draw();
    }

    const steadyStyleCalls = env.counts.total;
    const steadyRatioWrites = ratioWrites;
    const steadyClientWidthReads = clientWidthReads;

    // Verify narrow viewport switch writes ratio once and then stops
    mockClientWidth = 400;
    wave.draw();
    wave.draw();
    const afterResizeRatioWrites = ratioWrites;
    const finalRatio = ratioVal;

    // Verify theme toggle invalidates cache and refreshes once
    env.resetCounts();
    env.root.setAttribute('data-theme', 'dark');
    wave.draw();
    const callsOnThemeToggle = env.counts.total;
    env.resetCounts();
    wave.draw();
    const callsAfterThemeToggle = env.counts.total;

    return {
      initStyleCalls,
      initRatioWrites,
      steadyStyleCalls,
      steadyRatioWrites,
      steadyClientWidthReads,
      afterResizeRatioWrites,
      finalRatio,
      callsOnThemeToggle,
      callsAfterThemeToggle,
    };
  }

  const baseline = runWave2dFrames({ useSharedCache: false, frames: 100 });
  const postFix = runWave2dFrames({ useSharedCache: true, frames: 100 });

  // Baseline (uncached) runs hundreds of getComputedStyle calls over 100 frames
  assert.ok(
    baseline.steadyStyleCalls >= 500,
    `expected uncached baseline to run >=500 getComputedStyle calls over 100 frames, got ${baseline.steadyStyleCalls}`
  );

  // Post-fix acceptance criteria
  assert.equal(postFix.initStyleCalls, 2, 'initial frame reads root + body computed styles once each');
  assert.equal(postFix.initRatioWrites, 1, 'initial frame sets cv.dataset.ratio once');
  assert.equal(postFix.steadyStyleCalls, 0, '100 steady-state frames must invoke getComputedStyle 0 times');
  assert.equal(postFix.steadyRatioWrites, 0, '100 steady-state frames at fixed width must write cv.dataset.ratio 0 times');
  assert.equal(postFix.steadyClientWidthReads, 100, '100 steady-state frames must read cv.clientWidth at most once per frame');
  assert.equal(postFix.afterResizeRatioWrites, 1, 'crossing 520px writes cv.dataset.ratio exactly once');
  assert.equal(postFix.finalRatio, '1.4', 'narrow viewport sets ratio to 1.4');
  assert.equal(postFix.callsOnThemeToggle, 2, 'theme toggle re-reads root + body once each');
  assert.equal(postFix.callsAfterThemeToggle, 0, 'subsequent frame after theme toggle invokes getComputedStyle 0 times');
});

test('all 28 Canvas2D science modules use MolAstriaCanvasTheme with safe fallback and all 41 HTML pages load it with defer', () => {
  const modules = [
    'ai-math/aim.js',
    'catalysts/cat.js',
    'chem-ml/cml.js',
    'chemistry/chem.js',
    'dft/dft.js',
    'em/em.js',
    'fundamental-science/fundamental.js',
    'fundamental-science/math/fm.js',
    'group-theory/gt.js',
    'macro/macro.js',
    'md/md.js',
    'nequip/nequip.js',
    'nmr/nmr.js',
    'optics/optics.js',
    'photochem/pc.js',
    'physics-realms/pr.js',
    'protein-design/pd.js',
    'qchem/play.js',
    'quantum/algorithms/qa.js',
    'quantum/biology/qb.js',
    'quantum/computing/qc.js',
    'quantum/physics/qp.js',
    'quasiparticles/phonons/phonon.js',
    'quasiparticles/quasi.js',
    'reaction/rx.js',
    'tensor/tn.js',
    'vault/vault.js',
    'world-models/wm.js',
  ];

  assert.equal(modules.length, 28);

  for (const rel of modules) {
    const src = readPub(rel);
    assert.ok(src.includes('window.MolAstriaCanvasTheme.colors()'), `${rel} must delegate colors to MolAstriaCanvasTheme`);
    assert.ok(src.includes('window.MolAstriaCanvasTheme.font(px, w)'), `${rel} must delegate font to MolAstriaCanvasTheme`);
    assert.ok(src.includes('getComputedStyle('), `${rel} must preserve fallback when MolAstriaCanvasTheme is absent`);
  }

  // play-wave2d.js and play-3d.js should no longer call getComputedStyle directly
  assert.ok(!readPub('qchem/play-wave2d.js').includes('getComputedStyle'), 'play-wave2d.js must not call getComputedStyle directly');
  assert.ok(!readPub('qchem/play-3d.js').includes('getComputedStyle'), 'play-3d.js must not call getComputedStyle directly');

  // Every HTML page loading any of the 28 modules must load shared-canvas-theme.js with defer before the module
  const modSet = new Set(modules.map((m) => path.resolve(PUB, m)));
  const htmlFiles = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'vendor' || e.name === 'node_modules' || e.name === 'nmrium') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.html')) htmlFiles.push(p);
    }
  };
  walk(PUB);

  let checkedPages = 0;
  for (const h of htmlFiles) {
    const html = fs.readFileSync(h, 'utf8');
    const dir = path.dirname(h);
    const scripts = [];
    for (const m of html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)) {
      const src = m[1].split(/[?#]/)[0];
      if (/^(https?:|data:)/.test(src)) continue;
      scripts.push({
        tag: m[0],
        resolved: path.resolve(dir, src),
        index: m.index,
      });
    }
    const matchedMods = scripts.filter((s) => modSet.has(s.resolved));
    if (!matchedMods.length) continue;
    checkedPages++;
    const themeTag = scripts.find((s) => s.resolved === path.resolve(PUB, 'shared-canvas-theme.js'));
    assert.ok(themeTag, `${path.relative(ROOT, h)} must load shared-canvas-theme.js`);
    assert.ok(/\bdefer\b/.test(themeTag.tag), `${path.relative(ROOT, h)} must load shared-canvas-theme.js with defer`);
    assert.ok(
      themeTag.index < matchedMods[0].index,
      `${path.relative(ROOT, h)} must load shared-canvas-theme.js before ${path.relative(PUB, matchedMods[0].resolved)}`
    );
  }
  assert.equal(checkedPages, 41, 'expected 41 HTML pages loading the 28 Canvas2D science modules');

  // Non-canvas budget-guarded pages must NOT load shared-canvas-theme.js
  assert.ok(!readPub('index.html').includes('shared-canvas-theme.js'), 'public/index.html must not load shared-canvas-theme.js');
  assert.ok(!readPub('open-chem-index/index.html').includes('shared-canvas-theme.js'), 'public/open-chem-index/index.html must not load shared-canvas-theme.js');

  // Offline SW cache list in shared-nav.js includes shared-canvas-theme.js
  assert.ok(
    readPub('shared-nav.js').includes("link('shared-canvas-theme.js')"),
    'public/shared-nav.js SW cache list must include shared-canvas-theme.js'
  );
});

test('Particle/Dance loads shared-canvas-theme.js with defer before plot.js and updates colors on all theme triggers', () => {
  const html = readPub('dance/index.html');
  const plotSrc = readPub('dance/plot.js');
  const themeIdx = html.indexOf('<script src="../shared-canvas-theme.js" defer></script>');
  const plotIdx = html.indexOf('<script src="plot.js" defer></script>');
  assert.ok(themeIdx !== -1, 'public/dance/index.html must load ../shared-canvas-theme.js with defer');
  assert.ok(plotIdx !== -1 && themeIdx < plotIdx, 'shared-canvas-theme.js must be loaded before plot.js');
  assert.ok(plotSrc.includes('window.MolAstriaCanvasTheme.colors()'), 'plot.js must delegate colors to MolAstriaCanvasTheme');
  assert.ok(plotSrc.includes('getComputedStyle('), 'plot.js must preserve getComputedStyle fallback');

  const env = createThemeSandbox();
  const sandbox = env.sandbox;
  sandbox.devicePixelRatio = 1;
  sandbox.ResizeObserver = class {
    constructor() {}
    observe() {}
  };
  vm.runInNewContext(plotSrc, sandbox, { filename: 'public/dance/plot.js' });

  let lastStroke = '';
  let lastFill = '';
  const recorded = [];
  const g = {
    setTransform() {},
    clearRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    fill() { recorded.push({ op: 'fill', fillStyle: lastFill }); },
    stroke() { recorded.push({ op: 'stroke', strokeStyle: lastStroke }); },
    fillText() { recorded.push({ op: 'fillText', fillStyle: lastFill }); },
    get fillStyle() { return lastFill; },
    set fillStyle(v) { lastFill = v; },
    get strokeStyle() { return lastStroke; },
    set strokeStyle(v) { lastStroke = v; },
    lineWidth: 1,
    font: '',
    textAlign: 'left',
  };

  let cwReads = 0;
  let chReads = 0;
  const canvas = {
    get clientWidth() { cwReads++; return 400; },
    get clientHeight() { chReads++; return 150; },
    width: 0,
    height: 0,
    getContext: () => g,
    setAttribute() {},
  };

  const series = [
    [0, 1],
    [1, 2],
    [2, 3],
  ];

  // Initial draw populates theme and size caches
  sandbox.window.DancePlot.plot(canvas, series, 'Time t', 'Temperature');
  assert.equal(env.counts.total, 1, 'initial draw reads root computed style once');
  assert.equal(cwReads, 1);
  assert.equal(chReads, 1);
  assert.equal(recorded.filter((o) => o.op === 'stroke').at(-1).strokeStyle, LIGHT_VARS['--accent-text']);

  // 100 steady-state frames: 0 getComputedStyle, 0 clientWidth/clientHeight
  env.resetCounts();
  cwReads = 0;
  chReads = 0;
  for (let i = 0; i < 100; i++) {
    sandbox.window.DancePlot.plot(canvas, series, 'Time t', 'Temperature');
  }
  assert.equal(env.counts.total, 0, 'steady-state DancePlot.plot must invoke getComputedStyle 0 times');
  assert.equal(cwReads, 0, 'steady-state DancePlot.plot must read clientWidth 0 times');
  assert.equal(chReads, 0, 'steady-state DancePlot.plot must read clientHeight 0 times');

  // 1. data-theme change updates chart colors on next draw
  recorded.length = 0;
  env.root.setAttribute('data-theme', 'dark');
  sandbox.window.DancePlot.plot(canvas, series, 'Time t', 'Temperature');
  assert.equal(recorded.filter((o) => o.op === 'stroke').at(-1).strokeStyle, DARK_VARS['--accent-text']);
  assert.equal(recorded.filter((o) => o.op === 'stroke')[0].strokeStyle, DARK_VARS['--line']);
  assert.equal(recorded.find((o) => o.op === 'fillText').fillStyle, DARK_VARS['--muted']);

  // 2. style attribute change invalidates cache and refreshes on next draw
  env.resetCounts();
  env.root.setAttribute('style', '--ink: #112233;');
  sandbox.window.DancePlot.plot(canvas, series, 'Time t', 'Temperature');
  assert.equal(env.counts.root, 1);

  // 3. prefers-color-scheme change updates chart colors on next draw
  env.root.removeAttribute('data-theme');
  env.root.removeAttribute('style');
  sandbox.window.DancePlot.plot(canvas, series, 'Time t', 'Temperature');
  recorded.length = 0;
  env.setSchemeDark(true);
  sandbox.window.DancePlot.plot(canvas, series, 'Time t', 'Temperature');
  assert.equal(recorded.filter((o) => o.op === 'stroke').at(-1).strokeStyle, DARK_VARS['--accent-text']);

  // 4. chemhub:theme event invalidates cache and refreshes on next draw
  env.resetCounts();
  env.document.dispatchEvent({ type: 'chemhub:theme', detail: { dark: false } });
  sandbox.window.DancePlot.plot(canvas, series, 'Time t', 'Temperature');
  assert.equal(env.counts.root, 1);
});
