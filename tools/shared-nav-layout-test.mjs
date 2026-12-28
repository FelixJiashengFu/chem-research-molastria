// node --test tools/shared-nav-layout-test.mjs
// Regression tests verifying:
//   1. fit() batches geometry reads in <= 2 forced layouts instead of O(K) per-item reads
//   2. ResizeObserver, chemhub:i18n, and document.fonts.ready coalesce fit() via rAF
//   3. focusin strictly separates reads from writes (0 reads after scrollTop/scrollBy)
//      and skips document.elementsFromPoint for unobstructed mid-page targets.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const NAV_SRC = fs.readFileSync(path.join(ROOT, 'public/shared-nav.js'), 'utf8');

function createHarness({
  pins = ['search', 'atlas', 'openchemindex', 'network', 'research', 'toronto', 'radar', 'digest', 'news', 'hub', 'chat', 'start'],
  phoneMatches = false,
  taglineVisible = true,
  rowWidth = 600,
  rowWidthNoTagline = 700,
  grpWidth = 300,
  pinWidths = [],
  pinChrome = 15, // margin-left:6 + border-left:1 + padding-left:8
  rowGap = 2,
  pinGap = 2,
} = {}) {
  let layoutDirty = true;
  let forcedLayouts = 0;
  let rafNext = 1;
  const rafQueue = new Map();
  let rafCalls = 0;
  let rafCancels = 0;
  const resizeCallbacks = [];
  let resolveFonts;
  const fontsReady = new Promise((r) => { resolveFonts = r; });

  const markDirty = () => { layoutDirty = true; };
  const flushLayout = () => {
    if (layoutDirty) {
      forcedLayouts++;
      layoutDirty = false;
    }
  };

  const docListeners = new Map();
  const winListeners = new Map();
  const addListener = (map, type, fn) => {
    if (!map.has(type)) map.set(type, []);
    map.get(type).push(fn);
  };
  const dispatch = (map, type, ev = {}) => {
    const e = { type, preventDefault() {}, stopPropagation() {}, ...ev };
    for (const fn of map.get(type) || []) fn(e);
  };

  const state = {
    phoneMatches,
    taglineVisible,
    rowWidth,
    rowWidthNoTagline,
    grpWidth,
    pinChrome,
    rowGap,
    pinGap,
    scrollY: 0,
    docScrollHeight: 2400,
    innerWidth: 1280,
    innerHeight: 800,
  };

  class FakeHTMLElement {
    constructor(tag = 'div', cls = '') {
      this.tagName = tag.toUpperCase();
      this.className = cls;
      this.id = '';
      this.dataset = {};
      this.style = {
        setProperty() {},
        getPropertyValue() { return ''; },
        removeProperty() {},
        zoom: '',
      };
      this.attributes = new Map();
      this.children = [];
      this.parentNode = null;
      this.parentElement = null;
      this.textContent = '';
      this._hidden = false;
      this._rect = { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
      this._scrollTop = 0;
      this._scrollHeight = 0;
      this._clientHeight = 0;
      this._listeners = new Map();
      this._classes = new Set(cls ? cls.split(/\s+/).filter(Boolean) : []);
      const self = this;
      this.classList = {
        add(...cs) {
          let changed = false;
          for (const c of cs) if (!self._classes.has(c)) { self._classes.add(c); changed = true; }
          if (changed) markDirty();
        },
        remove(...cs) {
          let changed = false;
          for (const c of cs) if (self._classes.has(c)) { self._classes.delete(c); changed = true; }
          if (changed) markDirty();
        },
        contains(c) { return self._classes.has(c); },
        toggle(c, force) {
          const on = force === undefined ? !self._classes.has(c) : !!force;
          if (on) this.add(c); else this.remove(c);
          return on;
        },
      };
    }
    get hidden() { return this._hidden; }
    set hidden(v) {
      const next = !!v;
      if (this._hidden !== next) {
        this._hidden = next;
        markDirty();
      }
    }
    get scrollTop() { return this._scrollTop; }
    set scrollTop(v) {
      this._scrollTop = v;
      onWrite?.('scrollTop');
    }
    get scrollHeight() { onRead?.('scrollHeight'); return this._scrollHeight; }
    get clientHeight() { onRead?.('clientHeight'); return this._clientHeight; }
    get offsetHeight() { return 64; }
    get offsetWidth() { return 100; }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    hasAttribute(k) { return this.attributes.has(k); }
    removeAttribute(k) { this.attributes.delete(k); }
    toggleAttribute(k, force) {
      const on = force === undefined ? !this.attributes.has(k) : !!force;
      if (on) this.attributes.set(k, ''); else this.attributes.delete(k);
      return on;
    }
    append(...nodes) {
      for (const n of nodes) {
        if (n instanceof FakeHTMLElement) { n.parentNode = this; n.parentElement = this; this.children.push(n); }
      }
    }
    prepend(...nodes) {
      for (const n of nodes.reverse()) {
        if (n instanceof FakeHTMLElement) { n.parentNode = this; n.parentElement = this; this.children.unshift(n); }
      }
    }
    insertBefore(node, ref) {
      if (node instanceof FakeHTMLElement) {
        node.remove();
        node.parentNode = this;
        node.parentElement = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) this.children.splice(idx, 0, node);
        else this.children.push(node);
      }
      return node;
    }
    remove() {
      if (this.parentNode) {
        const i = this.parentNode.children.indexOf(this);
        if (i >= 0) this.parentNode.children.splice(i, 1);
        this.parentNode = this.parentElement = null;
      }
    }
    contains(other) {
      for (let p = other; p; p = p.parentElement) if (p === this) return true;
      return false;
    }
    matches(sel) {
      return sel.split(',').some((s) => {
        s = s.trim();
        if (s.startsWith('.')) return this._classes.has(s.slice(1));
        if (s.startsWith('#')) return this.id === s.slice(1);
        if (s.startsWith('[role="dialog"]')) return this.getAttribute('role') === 'dialog';
        return this.tagName === s.toUpperCase();
      });
    }
    closest(sel) {
      for (let p = this; p; p = p.parentElement) if (p.matches?.(sel)) return p;
      return null;
    }
    addEventListener(type, fn) { addListener(this._listeners, type, fn); }
    removeEventListener() {}
    querySelector() { return null; }
    querySelectorAll() { return []; }
    getBoundingClientRect() {
      flushLayout();
      onRead?.('getBoundingClientRect');
      return { ...this._rect };
    }
  }

  let onRead = null;
  let onWrite = null;

  const nav = new FakeHTMLElement('header', 'cr-header');
  nav._rect = { left: 0, right: 1280, top: 0, bottom: 64, width: 1280, height: 64 };
  const tagEl = new FakeHTMLElement('small');
  tagEl.getBoundingClientRect = () => {
    flushLayout();
    const visible = state.taglineVisible && !nav.classList.contains('cr-hide-tagline');
    return { left: 0, right: visible ? 180 : 0, top: 0, bottom: visible ? 12 : 0, width: visible ? 180 : 0, height: visible ? 12 : 0 };
  };
  const whereEl = new FakeHTMLElement('b', 'cr-where');
  const menuBtn = new FakeHTMLElement('button', 'cr-menu-btn');
  menuBtn._hidden = true;
  menuBtn.querySelector = (s) => (s === '.cr-where' ? whereEl : null);
  const grpBtns = ['find', 'learn', 'explore', 'ai', 'tools'].map((g) => {
    const b = new FakeHTMLElement('button', 'cr-grp-btn');
    b.dataset.group = g;
    return b;
  });
  const grpBox = new FakeHTMLElement('span', 'cr-grps');
  grpBox.append(...grpBtns);
  grpBox.getBoundingClientRect = () => {
    flushLayout();
    const w = grpBtns.some((b) => !b.hidden) ? state.grpWidth : 0;
    return { left: 0, right: w, top: 0, bottom: 36, width: w, height: 36 };
  };

  const makePinEl = (id, idx) => {
    const a = new FakeHTMLElement('a', 'cr-pin');
    a.dataset.id = id;
    const w = pinWidths[idx] ?? 75;
    a.getBoundingClientRect = () => {
      flushLayout();
      return a.hidden
        ? { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }
        : { left: 0, right: w, top: 0, bottom: 36, width: w, height: 36 };
    };
    return a;
  };
  const pinBox = new FakeHTMLElement('span', 'cr-pins');
  pinBox.append(...pins.map((id, i) => makePinEl(id, i)));
  pinBox.querySelectorAll = (s) => (s === 'a[data-id]' ? pinBox.children : []);
  pinBox.querySelector = () => null;
  Object.defineProperty(pinBox, 'innerHTML', {
    set(html) {
      pinBox.children = [];
      const re = /data-id="([^"]+)"/g;
      let m, idx = 0;
      while ((m = re.exec(html))) pinBox.append(makePinEl(m[1], idx++));
      markDirty();
    },
    get() { return ''; },
  });

  const row = new FakeHTMLElement('nav', 'cr-links');
  row.append(menuBtn, grpBox, pinBox);
  const currentRowWidth = () => {
    const tagHidden = !state.taglineVisible || nav.classList.contains('cr-hide-tagline');
    return tagHidden ? state.rowWidthNoTagline : state.rowWidth;
  };
  const computeRowScrollWidth = () => {
    let w = grpBtns.some((b) => !b.hidden) ? state.grpWidth : 0;
    if (pinBox.children.length > 0) {
      const vis = pinBox.children.filter((a) => !a.hidden);
      w += state.rowGap + state.pinChrome;
      for (let i = 0; i < vis.length; i++) {
        w += vis[i].getBoundingClientRect().width + (i ? state.pinGap : 0);
      }
    }
    return Math.round(w);
  };
  Object.defineProperty(row, 'clientWidth', {
    get() { flushLayout(); return currentRowWidth(); },
  });
  Object.defineProperty(row, 'scrollWidth', {
    get() { flushLayout(); return computeRowScrollWidth(); },
  });
  row.getBoundingClientRect = () => {
    flushLayout();
    const w = currentRowWidth();
    return { left: 0, right: w, top: 0, bottom: 36, width: w, height: 36 };
  };
  row.querySelector = (s) => ({ '.cr-pins': pinBox, '.cr-menu-btn': menuBtn, '.cr-grps': grpBox }[s] || null);
  row.querySelectorAll = (s) => (s === '.cr-grp-btn' ? grpBtns : []);

  const toolBox = new FakeHTMLElement('div', 'cr-tools');
  const mega = new FakeHTMLElement('div', 'cr-mega');
  mega._hidden = true;
  const acctPop = new FakeHTMLElement('div', 'cr-acct-pop');
  acctPop._hidden = true;
  const jumpBtn = new FakeHTMLElement('button', 'cr-jump');
  const acctBtn = new FakeHTMLElement('button', 'cr-acct');
  const upDot = new FakeHTMLElement('span', 'cr-up-dot');
  acctBtn.querySelector = (s) => (s === '.cr-up-dot' ? upDot : null);
  const langBtn = new FakeHTMLElement('button', 'cr-lang');
  const dispBtn = new FakeHTMLElement('button');
  const bgBtn = new FakeHTMLElement('button');
  const themeBtn = new FakeHTMLElement('button');
  const aiBtn = new FakeHTMLElement('button');
  const navQueryMap = {
    '.cr-links': row,
    '.cr-tools': toolBox,
    '.cr-mega': mega,
    '.cr-acct-pop': acctPop,
    '#cr-acct-pop': acctPop,
    '.cr-brand small': tagEl,
    '#cr-jump': jumpBtn,
    '#cr-acct': acctBtn,
    '#cr-lang': langBtn,
    '#cr-disp': dispBtn,
    '#cr-bg': bgBtn,
    '#cr-theme': themeBtn,
    '#cr-ai': aiBtn,
  };
  nav.querySelector = (s) => navQueryMap[s] || null;
  nav.querySelectorAll = () => [];

  const root = new FakeHTMLElement('html');
  root.lang = 'en';
  Object.defineProperty(root, 'scrollHeight', { get() { onRead?.('scrollHeight'); return state.docScrollHeight; } });
  const body = new FakeHTMLElement('body');
  body.dataset.section = 'search';
  const head = new FakeHTMLElement('head');

  const dlEl = new FakeHTMLElement('aside', 'cr-dl');
  dlEl._rect = { left: 18, right: 240, top: 720, bottom: 782, width: 222, height: 62 };

  const storage = new Map([['molastria-nav-pins', JSON.stringify(pins)]]);
  const makeStorage = (m) => ({
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  });

  const scrollByCalls = [];
  let efpCalls = 0;

  const sandbox = {
    HTMLElement: FakeHTMLElement,
    CustomEvent: class { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
    Event: class { constructor(t) { this.type = t; } },
    URL,
    URLSearchParams,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    WeakMap,
    Promise,
    JSON,
    RegExp,
    Error,
    parseFloat,
    parseInt,
    isNaN,
    setTimeout,
    clearTimeout,
    queueMicrotask,
    console,
    navigator: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', languages: ['en-US'], webdriver: true, maxTouchPoints: 0 },
    location: { href: 'http://127.0.0.1/index.html', pathname: '/index.html', search: '', hash: '', protocol: 'http:', hostname: '127.0.0.1', origin: 'http://127.0.0.1' },
    history: { state: null, replaceState() {} },
    screen: { width: 1440, height: 900 },
    performance: { now: () => 0, getEntriesByType: () => [] },
    localStorage: makeStorage(storage),
    sessionStorage: makeStorage(new Map()),
    matchMedia: (q) => ({
      get matches() { return q.includes('760px') ? state.phoneMatches : false; },
      addEventListener() {},
    }),
    ResizeObserver: class {
      constructor(cb) { this._cb = cb; }
      observe(target) { if (target === row) resizeCallbacks.push(this._cb); }
    },
    requestAnimationFrame(fn) {
      rafCalls++;
      const id = rafNext++;
      rafQueue.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      rafCancels++;
      rafQueue.delete(id);
    },
    getComputedStyle(el) {
      onRead?.('getComputedStyle');
      if (el === row) return { columnGap: `${state.rowGap}px`, display: 'flex', visibility: 'visible', opacity: '1', overflowY: 'visible', position: 'static' };
      if (el === pinBox) return { columnGap: `${state.pinGap}px`, marginLeft: '6px', marginRight: '0px', borderLeftWidth: '1px', borderRightWidth: '0px', paddingLeft: '8px', paddingRight: '0px', display: 'flex', visibility: 'visible', opacity: '1', overflowY: 'visible', position: 'static' };
      return el._computedStyle || { display: 'block', visibility: 'visible', opacity: '1', overflowY: 'visible', position: 'static', transform: 'none' };
    },
    scrollTo() {},
    scrollBy(opts) {
      onWrite?.('scrollBy');
      scrollByCalls.push(opts);
      const dy = typeof opts === 'object' ? (opts.top || 0) : 0;
      state.scrollY = Math.max(0, Math.min(state.docScrollHeight - state.innerHeight, state.scrollY + dy));
    },
    addEventListener(t, fn) { addListener(winListeners, t, fn); },
    removeEventListener() {},
    dispatchEvent() {},
    document: {
      currentScript: { src: 'http://127.0.0.1/shared-nav.js' },
      readyState: 'complete',
      documentElement: root,
      body,
      head,
      scrollingElement: root,
      hidden: false,
      activeElement: null,
      fonts: { ready: fontsReady },
      createElement(tag) {
        if (tag === 'header') return nav;
        return new FakeHTMLElement(tag);
      },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      getElementById() { return null; },
      contains: () => true,
      elementsFromPoint() {
        efpCalls++;
        onRead?.('elementsFromPoint');
        return [];
      },
      addEventListener(t, fn) { addListener(docListeners, t, fn); },
      removeEventListener() {},
    },
  };

  Object.defineProperties(sandbox, {
    scrollY: { get() { return state.scrollY; }, enumerable: true },
    innerWidth: { get() { return state.innerWidth; }, enumerable: true },
    innerHeight: { get() { return state.innerHeight; }, enumerable: true },
  });
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  // Expose navCtx via nav-panels init hook and mount download card synchronously
  let capturedNavCtx = null;
  sandbox.__CHEM_LINK__ = (p) => `http://127.0.0.1/${p}`;
  sandbox.__MOLASTRIA_NAV_PANELS_INIT__ = (ctx) => { capturedNavCtx = ctx; return { onJumpClick() {} }; };
  sandbox.__MOLASTRIA_DOWNLOAD_CARD__ = () => dlEl;

  vm.runInNewContext(NAV_SRC, sandbox, { filename: 'public/shared-nav.js' });
  // Trigger jumpBtn click so loadNavPanels captures navCtx synchronously
  for (const fn of jumpBtn._listeners.get('click') || []) fn({ preventDefault() {} });

  return {
    FakeHTMLElement,
    state,
    nav,
    row,
    pinBox,
    grpBtns,
    menuBtn,
    dlEl,
    body,
    root,
    navCtx: capturedNavCtx,
    getForcedLayouts: () => forcedLayouts,
    resetForcedLayouts: () => { forcedLayouts = 0; layoutDirty = false; },
    triggerResize: () => resizeCallbacks.forEach((cb) => cb()),
    triggerI18n: () => dispatch(docListeners, 'chemhub:i18n'),
    resolveFonts: async () => { resolveFonts(); await Promise.resolve(); await Promise.resolve(); },
    dispatchFocusIn: (target) => dispatch(docListeners, 'focusin', { target }),
    flushRaf: () => {
      const fns = [...rafQueue.values()];
      rafQueue.clear();
      for (const fn of fns) fn(16);
      return fns.length;
    },
    rafStats: () => ({ rafCalls, rafCancels, pending: rafQueue.size }),
    resetRafStats: () => { rafCalls = 0; rafCancels = 0; },
    getEfpCalls: () => efpCalls,
    resetEfpCalls: () => { efpCalls = 0; },
    scrollByCalls,
    setHooks: (r, w) => { onRead = r; onWrite = w; },
  };
}

test('fit() computes overflowing pinned links in at most 2 forced layouts (not O(K))', () => {
  // 12 pins @ 75px each -> 12*75 + 11*2 = 922px + 300 (grps) + 2 + 15 = 1239px.
  // Available width 520px (with tagline) -> 620px (without tagline).
  // Available for pins after grp(300) + gap(2) + chrome(15) = 303px -> 3 pins (75+2+75+2+75 = 229 <= 303; 4 pins = 306 > 303.5).
  const h = createHarness({
    rowWidth: 520,
    rowWidthNoTagline: 620,
    taglineVisible: true,
    grpWidth: 300,
    pinWidths: Array(12).fill(75),
  });

  // Verify initial boot result
  assert.equal(h.nav.classList.contains('cr-hide-tagline'), true, 'tagline hidden when pins overflow');
  assert.equal(h.nav.classList.contains('cr-compact'), false, 'groups still fit so not compact');
  assert.equal(h.pinBox.children.filter((a) => !a.hidden).length, 3, 'exactly 3 of 12 pins visible');

  // Re-run fit() when tagline IS visible at >1300px: must do at most 2 forced layouts
  h.resetForcedLayouts();
  h.navCtx.fit();
  assert.ok(
    h.getForcedLayouts() <= 2,
    `fit() with 9 overflowing pins must force <= 2 layouts, got ${h.getForcedLayouts()}`
  );
  assert.equal(h.pinBox.children.filter((a) => !a.hidden).length, 3);

  // When tagline is already hidden by CSS (<=1300px), fit() must do at most 1 forced layout
  h.state.taglineVisible = false;
  h.resetForcedLayouts();
  h.navCtx.fit();
  assert.ok(
    h.getForcedLayouts() <= 1,
    `fit() when tagline is CSS-hidden must force <= 1 layout, got ${h.getForcedLayouts()}`
  );

  // Narrow viewport where groups do not fit -> compact mode, all pins hidden on desktop
  h.state.rowWidth = 250;
  h.state.rowWidthNoTagline = 250;
  h.resetForcedLayouts();
  h.navCtx.fit();
  assert.equal(h.nav.classList.contains('cr-compact'), true);
  assert.equal(h.menuBtn.hidden, false);
  assert.equal(h.pinBox.children.filter((a) => !a.hidden).length, 0);
  assert.ok(h.getForcedLayouts() <= 1);

  // Phone breakpoint (<=760px) -> 0 forced layouts, compact true, all pins visible for horizontal scroll
  h.state.phoneMatches = true;
  h.resetForcedLayouts();
  h.navCtx.fit();
  assert.equal(h.getForcedLayouts(), 0, 'phone fit() should require 0 forced layouts');
  assert.equal(h.nav.classList.contains('cr-compact'), true);
  assert.equal(h.pinBox.children.filter((a) => !a.hidden).length, 12);

  // navDragging protection: fit() is a complete no-op while dragging
  h.state.phoneMatches = false;
  h.navCtx.setNavDragging(true);
  h.resetForcedLayouts();
  h.navCtx.fit();
  assert.equal(h.getForcedLayouts(), 0, 'fit() must do nothing while navDragging is true');
  assert.equal(h.pinBox.children.filter((a) => !a.hidden).length, 12);
  h.navCtx.setNavDragging(false);
});

test('async fit() triggers coalesce via rAF and synchronous fit() cancels pending rAF', async () => {
  const h = createHarness({
    rowWidth: 520,
    rowWidthNoTagline: 620,
    taglineVisible: false,
    grpWidth: 300,
    pinWidths: Array(12).fill(75),
  });
  h.resetForcedLayouts();
  h.resetRafStats();

  // Fire ResizeObserver, chemhub:i18n, and document.fonts.ready within one frame
  h.triggerResize();
  h.triggerResize();
  h.triggerI18n();
  await h.resolveFonts();

  assert.equal(h.getForcedLayouts(), 0, 'async triggers must not run fit() synchronously');
  assert.equal(h.rafStats().rafCalls, 1, 'multiple async triggers in one frame must schedule only 1 rAF');
  assert.equal(h.rafStats().pending, 1);

  h.flushRaf();
  assert.ok(h.getForcedLayouts() >= 1 && h.getForcedLayouts() <= 2, 'flushing rAF runs fit() once');

  // Synchronous fit() cancels any pending rAF so flushing does not double-run
  h.resetForcedLayouts();
  h.resetRafStats();
  h.triggerResize();
  assert.equal(h.rafStats().pending, 1);
  h.navCtx.fit();
  assert.equal(h.rafStats().rafCancels, 1, 'synchronous fit() must cancel pending rAF');
  assert.equal(h.rafStats().pending, 0);
  const afterSync = h.getForcedLayouts();
  h.flushRaf();
  assert.equal(h.getForcedLayouts(), afterSync, 'flushing after sync fit() must not re-run');
});

test('focusin performs zero reads after scroll writes and skips elementsFromPoint on unobstructed mid-page targets', () => {
  const h = createHarness();

  // 1. Unobstructed mid-page element (top=400, bottom=430) -> 0 elementsFromPoint, 0 scrollBy
  const midEl = new h.FakeHTMLElement('a');
  midEl.parentElement = h.body;
  midEl._rect = { left: 100, right: 300, top: 400, bottom: 430, width: 200, height: 30 };

  let wrote = false;
  let readsAfterWrite = 0;
  h.setHooks(
    () => { if (wrote) readsAfterWrite++; },
    () => { wrote = true; },
  );
  h.resetEfpCalls();
  h.dispatchFocusIn(midEl);
  assert.equal(h.getEfpCalls(), 0, 'unobstructed mid-page target must skip document.elementsFromPoint');
  assert.equal(h.scrollByCalls.length, 0);
  assert.equal(readsAfterWrite, 0);

  // 2. Top-obscured target behind .cr-header (top=30, bottom=60; header bottom=64) -> upward scrollBy, 0 reads after write
  const topEl = new h.FakeHTMLElement('button');
  topEl.parentElement = h.body;
  topEl._rect = { left: 100, right: 240, top: 30, bottom: 60, width: 140, height: 30 };
  h.state.scrollY = 400;
  wrote = false;
  readsAfterWrite = 0;
  h.scrollByCalls.length = 0;
  h.dispatchFocusIn(topEl);
  assert.equal(h.scrollByCalls.length, 1, 'top-obscured target must scroll up in one scrollBy call');
  assert.equal(h.scrollByCalls[0].behavior, 'instant');
  assert.equal(h.scrollByCalls[0].top, 30 - (64 + 10));
  assert.equal(readsAfterWrite, 0, 'focusin must not re-read layout after window.scrollBy');

  // 3. Target inside scrollable ancestor AND overlapping .cr-dl near bottom of page -> scrollTop + scrollBy/yield, 0 reads after write
  const scroller = new h.FakeHTMLElement('div');
  scroller.parentElement = h.body;
  scroller._computedStyle = { display: 'block', visibility: 'visible', opacity: '1', overflowY: 'auto', position: 'static' };
  scroller._rect = { left: 0, right: 400, top: 200, bottom: 780, width: 400, height: 580 };
  scroller._scrollTop = 100;
  scroller._scrollHeight = 1200;
  scroller._clientHeight = 580;

  const nestedEl = new h.FakeHTMLElement('a');
  nestedEl.parentElement = scroller;
  // Slightly below scroller bottom (790 > 780) -> scroller scrolls down by 18px, placing nestedEl at bottom=772, top=742, which overlaps .cr-dl (top=720..782)
  nestedEl._rect = { left: 40, right: 200, top: 760, bottom: 790, width: 160, height: 30 };
  // Near document bottom so window cannot scroll down enough -> .cr-dl must yield
  h.state.scrollY = h.state.docScrollHeight - h.state.innerHeight;
  wrote = false;
  readsAfterWrite = 0;
  h.scrollByCalls.length = 0;
  h.dispatchFocusIn(nestedEl);
  assert.equal(scroller.scrollTop, 118, 'scrollable ancestor scrollTop must advance to reveal nested target');
  assert.equal(h.dlEl.getAttribute('data-focus-yield'), 'true', '.cr-dl must yield when clamped at document bottom');
  assert.equal(readsAfterWrite, 0, 'focusin must not re-read layout after scrollTop or data-focus-yield writes');
});
