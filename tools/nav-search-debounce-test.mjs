// Global nav search debounce, Pass 1 scan reuse, single S.suggest() on zero hits,
// timer cancellation on clear/paste/close/group-click, and offline structure fallback.
//   node --test tools/nav-search-debounce-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const NAV_PANELS_SRC = fs.readFileSync(path.join(ROOT, 'public/nav/nav-panels.js'), 'utf8');

function createClassList() {
  const set = new Set();
  return {
    add: (...cs) => cs.forEach((c) => set.add(c)),
    remove: (...cs) => cs.forEach((c) => set.delete(c)),
    contains: (c) => set.has(c),
    toggle: (c, force) => {
      const next = force === undefined ? !set.has(c) : !!force;
      if (next) set.add(c); else set.delete(c);
      return next;
    },
  };
}

function createFakeEl(tag = 'div') {
  const listeners = new Map();
  const attrs = new Map();
  let html = '';
  const el = {
    tagName: tag.toUpperCase(),
    classList: createClassList(),
    dataset: {},
    style: {},
    hidden: false,
    value: '',
    textContent: '',
    children: [],
    parentElement: null,
    get innerHTML() { return html; },
    set innerHTML(v) { html = String(v); },
    insertAdjacentHTML(pos, str) {
      html = pos === 'afterbegin' ? String(str) + html : html + String(str);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(evt) {
      for (const fn of listeners.get(evt.type) || []) fn(evt);
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    removeAttribute(k) { attrs.delete(k); },
    hasAttribute(k) { return attrs.has(k); },
    focus() {},
    closest() { return null; },
    contains() { return false; },
    matches() { return false; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40 }),
    remove() {},
    append() {},
    prepend() {},
    toggleAttribute() {},
    scrollIntoView() {},
  };
  return el;
}

function createHarness({
  searchImpl,
  suggestImpl,
  webStub,
  failLoadDeep = false,
} = {}) {
  // Controllable fake timers
  let nextTimerId = 1;
  const timers = new Map();
  const fakeSetTimeout = (fn, ms = 0) => {
    const id = nextTimerId++;
    timers.set(id, { fn, ms });
    return id;
  };
  const fakeClearTimeout = (id) => { timers.delete(id); };
  const flushTimers = (minMs = 0) => {
    const due = [...timers.entries()].filter(([, t]) => t.ms >= minMs);
    for (const [id, t] of due) {
      if (!timers.has(id)) continue;
      timers.delete(id);
      t.fn();
    }
  };
  const flushMicrotasks = () => new Promise((resolve) => setImmediate(resolve));

  const searchCalls = [];
  const suggestCalls = [];
  const moleculeCalls = [];

  const S = {
    KIND: { section: ['栏目', 'Section', 12], chapter: ['章节', 'Chapter', 8], tool: ['工具', 'Tool', 9], table: ['速查表', 'Table', 7] },
    prepare: (data) => data,
    search(index, query, opts) {
      searchCalls.push({ query, opts: { ...opts }, isPages: index !== fakeIndex });
      if (searchImpl) return searchImpl(index, query, opts);
      return Object.assign([], { total: 0, query, top: null });
    },
    suggest(index, query, opts) {
      suggestCalls.push({ query, opts: { ...opts } });
      if (suggestImpl) return suggestImpl(index, query, opts);
      return '';
    },
  };

  const fakeIndex = {
    items: [
      { kind: 'section', zh: '密度泛函理论', en: 'DFT' },
      { kind: 'chapter', zh: '隧穿', en: 'Tunnelling' },
    ],
  };

  const defaultWeb = {
    structure: () => null,
    lookup: async () => null,
    molecule: (q, opts) => {
      moleculeCalls.push({ q, opts });
      return null;
    },
    here: (q) => `molecule/index.html?q=${encodeURIComponent(q)}`,
  };
  const W = { ...defaultWeb, ...(webStub || {}) };
  if (webStub?.molecule) {
    const orig = webStub.molecule;
    W.molecule = (q, opts) => {
      moleculeCalls.push({ q, opts });
      return orig(q, opts);
    };
  }

  const findIn = createFakeEl('input');
  const deepSlot = createFakeEl('div');
  deepSlot.hidden = true;
  const rankedBox = createFakeEl('div');
  rankedBox.hidden = true;
  rankedBox.querySelector = (sel) => {
    if (sel === '.cr-deep') return deepSlot;
    if (sel === '.cr-deep .cr-item') return deepSlot.innerHTML.includes('cr-item') ? createFakeEl('a') : null;
    if (sel === '.cr-mol .cr-item') return rankedBox.innerHTML.includes('cr-mol') ? createFakeEl('a') : null;
    if (sel === '.cr-guess') return deepSlot.innerHTML.includes('cr-guess') ? { parentElement: deepSlot } : null;
    if (sel === 'a') return createFakeEl('a');
    return null;
  };
  const origRankedSet = Object.getOwnPropertyDescriptor(rankedBox, 'innerHTML').set;
  Object.defineProperty(rankedBox, 'innerHTML', {
    get: () => Object.getOwnPropertyDescriptor(createFakeEl('div'), 'innerHTML').get,
    set(v) {
      origRankedSet.call(this, v);
      // Reset deepSlot whenever filter() replaces rankedBox.innerHTML with a fresh <div class="cr-deep" hidden>
      if (String(v).includes('class="cr-deep"')) {
        deepSlot.innerHTML = '';
        deepSlot.hidden = true;
      }
    },
  });
  // Keep readable innerHTML for rankedBox
  let rankedHtml = '';
  Object.defineProperty(rankedBox, 'innerHTML', {
    get: () => rankedHtml,
    set(v) {
      rankedHtml = String(v);
      if (rankedHtml.includes('class="cr-deep"')) {
        deepSlot.innerHTML = '';
        deepSlot.hidden = true;
      }
    },
  });
  rankedBox.insertAdjacentHTML = (pos, str) => {
    rankedHtml = pos === 'afterbegin' ? String(str) + rankedHtml : rankedHtml + String(str);
  };

  const noneEl = createFakeEl('p');
  noneEl.textContent = 'No matching sections found';
  const statusEl = createFakeEl('p');
  const closeBtn = createFakeEl('button');
  const railWrap = createFakeEl('div');
  const megaPins = createFakeEl('div');
  const megaPinsSpan = createFakeEl('span');
  megaPins.querySelector = () => megaPinsSpan;
  const mega = createFakeEl('div');
  mega.hidden = false;
  mega.querySelector = (sel) => {
    if (sel === '.cr-find input') return findIn;
    if (sel === '.cr-ranked') return rankedBox;
    if (sel === '.cr-mega-status') return statusEl;
    if (sel === '.cr-none') return noneEl;
    if (sel === '.cr-mega-x') return closeBtn;
    if (sel === '.cr-rail-wrap') return railWrap;
    if (sel === '.cr-mega-pins') return megaPins;
    if (sel === '.cr-mega-pins span') return megaPinsSpan;
    return null;
  };
  mega.querySelectorAll = () => [];

  const win = {
    MOLASTRIA_SITE_SEARCH: failLoadDeep ? undefined : S,
    MOLASTRIA_SITE_INDEX: failLoadDeep ? undefined : fakeIndex,
    MolAstriaTerms: { groups: [] },
    MOLASTRIA_PEAKS: {},
    MolAstriaWeb: W,
    MolAstriaExtract: {},
    MolAstriaCommonNames: {},
    MolAstriaMolecule: {},
    addEventListener() {},
    removeEventListener() {},
    innerWidth: 1280,
    innerHeight: 800,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (fn) => fn(),
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
  };
  const doc = {
    documentElement: createFakeEl('html'),
    body: createFakeEl('body'),
    activeElement: null,
    createElement: (tag) => createFakeEl(tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  };

  const sandbox = {
    window: win,
    document: doc,
    navigator: { platform: 'Linux' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener() {},
    removeEventListener() {},
    innerWidth: 1280,
    innerHeight: 800,
    matchMedia: win.matchMedia,
    requestAnimationFrame: win.requestAnimationFrame,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    console,
    Promise,
    Map,
    Set,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Math,
    Date,
    JSON,
    encodeURIComponent,
  };
  vm.runInNewContext(NAV_PANELS_SRC, sandbox, { filename: 'public/nav/nav-panels.js' });

  const GROUPS = [
    { id: 'explore', zh: '探索', en: 'Explore', hint: ['探索', 'Explore'] },
  ];
  const ITEMS = [
    { id: 'dft', group: 'explore', path: 'dft/index.html', zh: '密度泛函理论', en: 'DFT', dz: 'DFT 教程', de: 'DFT tutorial', subs: [] },
    { id: 'md', group: 'explore', path: 'md/index.html', zh: '分子动力学', en: 'Molecular Dynamics', dz: 'MD 教程', de: 'MD tutorial', subs: [] },
  ];
  const nav = createFakeEl('nav');
  const pinBox = createFakeEl('div');
  const menuBtn = createFakeEl('button');
  const grpBox = createFakeEl('div');
  const toolBox = createFakeEl('div');
  const jumpBtn = createFakeEl('button');
  const acctBtn = createFakeEl('button');
  const acctPop = createFakeEl('div');
  const dispBtn = createFakeEl('button');

  const api = win.__MOLASTRIA_NAV_PANELS_INIT__({
    en: true,
    L: (_zh, e) => e,
    esc: (s) => String(s),
    link: (p) => p,
    GROUPS,
    GROUP_IDS: GROUPS.map((g) => g.id),
    ITEMS,
    byId: new Map(ITEMS.map((x) => [x.id, x])),
    name: (x) => x.en,
    TOOL_IDS: [],
    GORDER: ['explore'],
    TORDER: [],
    getPins: () => [],
    getCompact: () => false,
    setNavDragging() {},
    ordered: (x) => x,
    writeOrder() {},
    saveOrder() {},
    fit() {},
    currentId: () => '',
    isCurrentSub: () => false,
    readAccount: () => null,
    planOf: () => 'free',
    upUnseen: () => false,
    syncOn: () => false,
    addScript: () => (failLoadDeep ? Promise.reject(new Error('offline')) : Promise.resolve()),
    pinA: () => '',
    lens: '',
    grid4: '',
    person: '',
    root: doc.documentElement,
    nav,
    pinBox,
    menuBtn,
    grpBox,
    toolBox,
    grpBtns: [],
    mega,
    jumpBtn,
    acctBtn,
    acctPop,
    dispBtn,
    phone: { matches: false },
    DISPLAY: {},
    desktopApp: false,
    homeScreenApp: false,
    store: { get: () => null, set() {} },
    display: {},
    effective: {},
    applyDisplay() {},
    setDisplay() {},
    step() {},
    DialogController: {
      create: () => ({ open() {}, close() {}, setOpener() {} }),
      hasActiveModal: () => false,
    },
  });

  return {
    api,
    findIn,
    rankedBox,
    deepSlot,
    mega,
    closeBtn,
    searchCalls,
    suggestCalls,
    moleculeCalls,
    timers,
    flushTimers,
    flushMicrotasks,
    type(val) {
      findIn.value = val;
      findIn.dispatchEvent({ type: 'input' });
    },
  };
}

test('rapid input events coalesce into one debounced S.search() and reuse list.top in askMolecule()', async () => {
  const h = createHarness({
    searchImpl(_index, query) {
      return Object.assign(
        [{ kind: 'chapter', kindName: 'Chapter', section: 'dft', sectionName: 'DFT', href: 'dft/index.html#c-ladder', title: 'Jacob Ladder', sum: '', why: '', hit: 'title', score: 92 }],
        { total: 1, query, top: { hit: 'title', score: 120 } },
      );
    },
    webStub: {
      lookup: async () => ({ source: 'list', name: 'hydrogen fluoride', formula: 'HF' }),
      molecule: (q, opts) => ({ q, name: 'hydrogen fluoride', formula: 'HF', first: opts.top < 74 }),
    },
  });

  // Type "D", "DF", "DFT" rapidly without letting 150 ms elapse
  h.type('D');
  h.type('DF');
  h.type('DFT');

  // Section matching ran immediately, but deep S.search() has not run yet
  assert.equal(h.rankedBox.hidden, false);
  assert.match(h.rankedBox.innerHTML, /DFT/);
  assert.equal(h.searchCalls.length, 0, 'S.search() must not run before the 150 ms debounce expires');

  // Flush the 150 ms debounce timer
  h.flushTimers(150);
  await h.flushMicrotasks();

  assert.equal(h.searchCalls.length, 1, 'rapid keystrokes should trigger exactly one S.search()');
  assert.equal(h.searchCalls[0].query, 'DFT');
  assert.equal(h.suggestCalls.length, 0, 'S.suggest() should not run when hits exist');
  assert.equal(h.moleculeCalls.length, 1);
  assert.equal(h.moleculeCalls[0].opts.top, 120, 'askMolecule() must reuse pass1.top without a second S.search()');
  assert.doesNotMatch(h.rankedBox.innerHTML, /cr-mol/, 'molecule row must not override high-scoring site title');
});

test('zero-hit debounced query runs at most one S.suggest(), and clicking [data-guess] runs immediately', async () => {
  const h = createHarness({
    searchImpl(_index, query, opts) {
      if (query === 'jablonski') {
        return Object.assign(
          [{ kind: 'chapter', kindName: 'Chapter', section: 'photochem', sectionName: 'Photochem', href: 'photochem/index.html#c-jablonski', title: 'Jablonski', sum: '', why: '', hit: 'title', score: 100 }],
          { total: 1, query, top: { hit: 'title', score: 100 } },
        );
      }
      return Object.assign([], { total: 0, query, top: null });
    },
    suggestImpl(_index, query) {
      return query === 'Jablonsky' ? 'jablonski' : '';
    },
  });

  h.type('Jablonsk');
  h.type('Jablonsky');
  assert.equal(h.searchCalls.length, 0);

  h.flushTimers(150);
  await h.flushMicrotasks();

  // Pass 1 (loose: false) + Pass 2 (loose: true) = 2 searches, and S.suggest() called exactly once
  assert.equal(h.searchCalls.length, 2);
  assert.equal(h.searchCalls[0].opts.loose, false);
  assert.equal(h.searchCalls[1].opts.loose, true);
  assert.equal(h.suggestCalls.length, 1, 'S.suggest() must be called at most once on zero hits');
  assert.match(h.deepSlot.innerHTML, /data-guess="jablonski"/);

  // Clicking [data-guess] runs deep search immediately without waiting for debounce timer
  h.rankedBox.dispatchEvent({
    type: 'click',
    target: { closest: (sel) => (sel === '[data-guess]' ? { dataset: { guess: 'jablonski' } } : null) },
  });
  await h.flushMicrotasks();

  assert.equal(h.findIn.value, 'jablonski');
  assert.equal(h.searchCalls.length, 3, 'clicking [data-guess] should search immediately');
  assert.equal(h.searchCalls[2].query, 'jablonski');
  assert.match(h.deepSlot.innerHTML, /Jablonski/);
});

test('question query that hits on loose: true skips S.suggest() completely', async () => {
  const h = createHarness({
    searchImpl(_index, query, opts) {
      if (opts.loose) {
        return Object.assign(
          [{ kind: 'chapter', kindName: 'Chapter', section: 'quasi', sectionName: 'Quasiparticles', href: 'quasiparticles/index.html#c-excitons', title: 'Excitons', sum: '', why: '', hit: 'title', score: 70 }],
          { total: 1, query, top: { hit: 'title', score: 70 } },
        );
      }
      return Object.assign([], { total: 0, query, top: null });
    },
    suggestImpl: () => 'should-not-run',
  });

  h.type('excitons vs polarons');
  h.flushTimers(150);
  await h.flushMicrotasks();

  assert.equal(h.searchCalls.length, 2);
  assert.equal(h.suggestCalls.length, 0, 'S.suggest() must not run when loose question search finds hits');
  assert.match(h.deepSlot.innerHTML, /Excitons/);
});

test('clearing findIn via paste, menu close, or group click cancels pending debounce timer', async () => {
  // 1. Multi-line paste clear
  {
    const h = createHarness();
    h.type('phonons');
    assert.equal(h.searchCalls.length, 0);
    h.findIn.dispatchEvent({
      type: 'paste',
      clipboardData: { getData: () => 'line1\nline2\nline3\nline4\n' + 'x'.repeat(200) },
      preventDefault() {},
    });
    h.flushTimers(150);
    await h.flushMicrotasks();
    assert.equal(h.searchCalls.length, 0, 'paste clear must cancel pending debounce timer');
  }

  // 2. Menu close reset
  {
    const h = createHarness();
    h.type('phonons');
    h.closeBtn.dispatchEvent({ type: 'click' });
    h.flushTimers(150);
    await h.flushMicrotasks();
    assert.equal(h.searchCalls.length, 0, 'menu close must cancel pending debounce timer');
  }

  // 3. Group click reset
  {
    const h = createHarness();
    h.type('phonons');
    h.api.onGroupClick({ dataset: { group: 'explore' } });
    h.flushTimers(150);
    await h.flushMicrotasks();
    assert.equal(h.searchCalls.length, 0, 'group click must cancel pending debounce timer');
  }
});

test('chemical structure query (shape truthy) still resolves when loadDeep() fails offline', async () => {
  const h = createHarness({
    failLoadDeep: true,
    webStub: {
      structure: (q) => (q === 'CC(=O)O' ? { kind: 'smiles', value: q, formula: 'C2H4O2' } : null),
      molecule: (q, { shape }) => (shape ? { q, name: 'acetic acid', formula: 'C2H4O2', first: true } : null),
    },
  });

  h.type('CC(=O)O');
  h.flushTimers(150);
  await h.flushMicrotasks();

  assert.equal(h.moleculeCalls.length, 1);
  assert.match(h.rankedBox.innerHTML, /cr-mol/, 'molecule row should render even when loadDeep() fails offline');
  assert.match(h.rankedBox.innerHTML, /Acetic acid/);
});
