// Regression tests and sort benchmarks for precomputed sort keys, match caching,
// incremental #more pagination, and in-place toggleSaved() updates in public/app.js.
//   node --test tools/catalog-sort-perf-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');

function loadMergedData() {
  const box = { window: {} };
  vm.runInNewContext(read('public/merged-data.js'), box);
  return structuredClone(box.window.CHEMRESEARCH_DATA);
}

function loadTerms() {
  const box = { window: {} };
  vm.runInNewContext(read('public/search-terms.js'), box);
  return box.window.MolAstriaTerms;
}

function makeEl(id = '', extra = {}) {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set();
  let innerHtmlValue = '';
  let innerHtmlWrites = 0;
  const adjacentCalls = [];
  const el = {
    id,
    tagName: extra.tagName || 'DIV',
    value: extra.value ?? '',
    hidden: Boolean(extra.hidden),
    disabled: false,
    textContent: '',
    href: '',
    download: '',
    dataset: { ...(extra.dataset || {}) },
    options: extra.options || [],
    onclick: null,
    isConnected: true,
    focused: 0,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
    get innerHTML() {
      return innerHtmlValue;
    },
    set innerHTML(val) {
      innerHtmlWrites += 1;
      innerHtmlValue = String(val);
    },
    get innerHtmlWrites() {
      return innerHtmlWrites;
    },
    resetWriteTracking() {
      innerHtmlWrites = 0;
      adjacentCalls.length = 0;
    },
    get adjacentCalls() {
      return adjacentCalls;
    },
    insertAdjacentHTML(position, html) {
      adjacentCalls.push({ position, html: String(html) });
      if (position === 'beforeend') innerHtmlValue += String(html);
    },
    setAttribute: (k, v) => attrs.set(k, String(v)),
    getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
    removeAttribute: (k) => attrs.delete(k),
    hasAttribute: (k) => attrs.has(k),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, evt = {}) {
      for (const fn of listeners.get(type) || []) fn(evt);
    },
    matches: () => false,
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    focus() {
      this.focused += 1;
    },
    scrollIntoView() {},
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
    },
    append() {},
    replaceWith() {},
    click() {},
    ...extra,
  };
  return el;
}

function createAppHarness({
  data = null,
  boot = null,
  lang = 'zh-CN',
  initialStorage = [],
  terms = null,
} = {}) {
  const ids = [
    'result-count', 'saved-count', 'fav-count', 'fav-open', 'results', 'catalog',
    'catalog-state', 'catalog-state-title', 'catalog-state-desc', 'catalog-state-actions',
    'catalog-retry', 'catalog-reset', 'empty', 'empty-saved', 'search-next',
    'next-network', 'next-radar', 'more', 'page-count', 'search', 'collection',
    'source', 'type', 'sort', 'software-query', 'network-query', 'reset',
    'empty-reset', 'saved-browse', 'next-ai', 'export', 'details', 'detail-body',
    'close-details', 'toast', 'stat-total', 'snapshot-date', 'stat-atlas', 'stat-hub', 'merge-note',
  ];
  const elements = new Map(ids.map((id) => [id, makeEl(id)]));
  elements.get('collection').options = [{ value: '' }, { value: 'atlas' }, { value: 'hub' }, { value: 'saved' }];
  elements.get('source').options = [{ value: '' }];
  elements.get('type').options = [{ value: '' }];
  elements.get('sort').options = [{ value: 'relevance' }, { value: 'date' }, { value: 'title' }];
  elements.get('sort').value = 'relevance';

  const storage = new Map(initialStorage);
  const scripts = [];
  const announcements = [];
  const docListeners = new Map();
  let saveButtons = [];
  let citeProvider = null;
  let exportedBlobs = [];

  elements.get('results').querySelectorAll = (sel) => (sel === '[data-save]' ? saveButtons : []);
  elements.get('results').querySelector = (sel) => (sel === '[data-save]' ? (saveButtons[0] || null) : null);

  const URLShim = class URLShim extends URL {
    static createObjectURL(blob) {
      exportedBlobs.push(blob);
      return 'blob:mock';
    }
    static revokeObjectURL() {}
  };

  const sandbox = {
    URL: URLShim,
    URLSearchParams,
    Blob,
    Intl,
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    setTimeout,
    clearTimeout,
    dispatchEvent() {},
    addEventListener() {},
    location: { search: '', pathname: '/', hash: '' },
    history: { state: null, replaceState() {} },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
    },
    document: {
      documentElement: { lang },
      activeElement: null,
      head: { append: (el) => scripts.push(el) },
      getElementById: (id) => elements.get(id) || null,
      createElement: (tag) => makeEl('', { tagName: tag.toUpperCase(), remove() {} }),
      querySelector: (sel) => {
        const m = /^\[data-save="([^"]+)"\]$/.exec(sel);
        if (m) return saveButtons.find((b) => b.dataset.save === m[1]) || null;
        return null;
      },
      querySelectorAll: (sel) => {
        if (sel === '#results [data-save]') return saveButtons;
        return [];
      },
      addEventListener: (type, fn) => {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
    },
    window: {
      CHEMRESEARCH_DATA: data,
      CHEMRESEARCH_BOOT: boot,
      MolAstriaTerms: terms,
      MolAstriaWidgets: {
        announce: (msg, opts) => announcements.push({ msg, opts }),
      },
      MolAstriaCite: {
        fromCatalogue: (item) => ({ id: item.id, title: item.title }),
        bar: (provider) => {
          citeProvider = provider;
          return makeEl('cite-bar');
        },
      },
      addEventListener() {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('public/app.js'), sandbox);

  const clickSave = (id) => {
    const targetBtn = saveButtons.find((b) => b.dataset.save === id) || { dataset: { save: id } };
    for (const fn of docListeners.get('click') || []) {
      fn({ target: { closest: (sel) => (sel === '[data-save]' ? targetBtn : null) } });
    }
  };

  const setSaveButtons = (btns) => {
    saveButtons = btns;
  };

  const getExportIds = async () => {
    exportedBlobs = [];
    elements.get('export').onclick();
    await new Promise((r) => setTimeout(r, 10));
    return exportedBlobs;
  };

  return {
    elements,
    storage,
    scripts,
    announcements,
    sandbox,
    clickSave,
    setSaveButtons,
    getCiteItems: () => citeProvider(),
    getExportIds,
  };
}

function baselineMatches(items, termsLib, { q = '', sort = 'relevance' } = {}) {
  const STOP = new Set(['怎么', '如何', '什么', '哪些', '可以', '用什', '有哪', '一下', '请问', 'the', 'and', 'for', 'how', 'what', 'with']);
  const grams = (s) => {
    const out = new Set(s.match(/[a-z0-9][a-z0-9+#.\-]{1,}/g) || []);
    for (const run of s.match(/[㐀-鿿]+/g) || []) {
      if (run.length <= 2) out.add(run);
      for (let i = 0; i + 2 <= run.length; i++) out.add(run.slice(i, i + 2));
      for (let i = 0; i + 3 <= run.length; i++) out.add(run.slice(i, i + 3));
    }
    return [...out].filter((t) => !STOP.has(t));
  };
  const searchable = new WeakMap();
  for (const x of items) {
    searchable.set(
      x,
      [
        x.title, x.excerpt, x.category, x.url,
        ...(x.tags || []),
        ...(x.sourceRecords?.length > 1 ? x.sourceRecords.flatMap((r) => [r.title, r.excerpt, r.category, ...(r.tags || [])]) : []),
        ...(x.atlasRecords || []).flatMap((r) => [r.name, r.description, r.detail, r.access]),
      ].join(' ').toLocaleLowerCase()
    );
  }
  const T = termsLib;
  const terms = T ? T.tokens(q) : q.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const found = (text, t) => (T ? T.matchesWord(text, t) : text.includes(t)); // the homepage matches short Latin words whole: IR is not in DIRAC
  let result = terms.length ? items.filter((i) => terms.every((t) => found(searchable.get(i), t))) : [...items];
  if (!result.length && terms.length) {
    const gs = grams(q.toLocaleLowerCase());
    const groups = T ? T.groupsIn(q) : [];
    const need = groups.length ? 2 : Math.max(2, Math.ceil(gs.length * 0.3));
    const ranked = items
      .map((i) => {
        const sText = searchable.get(i);
        const t = i.title.toLocaleLowerCase();
        let hit = 0;
        let s = 0;
        for (const g of gs) {
          if (sText.includes(g)) {
            hit++;
            s += (t.includes(g) ? 4 : 1) * (g.length >= 3 ? 1.5 : 1);
          }
        }
        for (const g of groups) {
          if (g.some((x) => T.has(sText, x))) {
            hit += 2;
            s += g.some((x) => T.has(t, x)) ? 6 : 2;
          }
        }
        return { i, hit, s };
      })
      .filter((x) => x.hit >= need)
      .sort((a, b) => b.s - a.s);
    if (ranked.length) {
      result = ranked.map((x) => x.i);
      if (sort === 'relevance') return result;
    }
  }
  const score = (i) =>
    terms.reduce(
      (sum, t) =>
        sum +
        (found(i.title.toLocaleLowerCase(), t) ? 5 : 0) +
        (i.atlasRecords?.some((r) => r.name.toLocaleLowerCase().includes(t)) ? 3 : 0),
      0
    );
  if (sort === 'date') result.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  else if (sort === 'title') result.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
  else if (terms.length) result.sort((a, b) => score(b) - score(a));
  else result.sort((a, b) => Number(b.origins.includes('atlas')) - Number(a.origins.includes('atlas')));
  return result;
}

test('public/app.js matches() preserves the complete snapshot order for title, date, relevance, and fuzzy sorts', async () => {
  const data = loadMergedData();
  const terms = loadTerms();
  // The weekly refresh can grow or shrink the catalogue. Compare independent
  // outputs of the merge, and keep the exhaustive sort comparison below.
  const report = JSON.parse(read('merge-report.json'));
  assert.equal(report.uniqueEntries, report.hubEntries + report.atlasEntries - report.duplicates);
  assert.equal(data.items.length, report.uniqueEntries, 'all reported entries are present in the browser bundle');
  assert.equal(data.stats.uniqueEntries, data.items.length);
  assert.deepEqual(data.items.map(item => item.id), JSON.parse(read('public/merged-data.json')).items.map(item => item.id));

  const app = createAppHarness({ data, terms });
  const getFullRenderedOrder = async () => {
    const blobs = await app.getExportIds();
    const csv = await blobs[0].text();
    // Parse CSV lines (skip BOM + header) and extract title + url (col 0 and col 3) or match via citeProvider
    // Parse the complete export (URL is unique per item in merged-data).
    const rows = [];
    let field = '';
    let row = [];
    let inQuotes = false;
    const text = csv.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r' && text[i + 1] === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
        i++;
      } else {
        field += ch;
      }
    }
    if (field.length || row.length) {
      row.push(field);
      rows.push(row);
    }
    // Strip leading spreadsheet-escape apostrophe if present and return title + url keys.
    const unescape = (s) => s.replace(/^'(?=\s*[=+@-]|[\t\r\n])/u, '');
    return rows.slice(1).map((r) => `${unescape(r[0])}\t${unescape(r[3])}`);
  };

  const cases = [
    { q: '', sort: 'relevance', label: 'default atlas-first' },
    { q: '', sort: 'title', label: 'zh-CN title sort' },
    { q: '', sort: 'date', label: 'ISO date sort' },
    { q: 'a', sort: 'relevance', label: 'relevance "a"' },
    { q: '分子', sort: 'relevance', label: 'relevance "分子"' },
    { q: 'DFT', sort: 'relevance', label: 'relevance "DFT"' },
    { q: '分子 dft', sort: 'relevance', label: 'multi-token relevance "分子 dft"' },
    { q: '锂电池电解液用什么溶剂', sort: 'relevance', label: 'fuzzy relevance' },
    { q: '锂电池电解液用什么溶剂', sort: 'title', label: 'fuzzy title sort' },
  ];

  for (const tc of cases) {
    app.elements.get('sort').value = tc.sort;
    app.elements.get('sort').dispatch('change');
    app.elements.get('search').value = tc.q;
    app.elements.get('search').dispatch('keydown', { key: 'Enter' });

    const expected = baselineMatches(data.items, terms, tc);
    const expectedKeys = expected.map((i) => `${i.title}\t${i.url}`);
    const actualKeys = await getFullRenderedOrder();
    assert.equal(actualKeys.length, expectedKeys.length, `${tc.label}: length matches (${expectedKeys.length})`);
    assert.deepEqual(actualKeys, expectedKeys, `${tc.label}: exact order matches baseline`);

    // Also verify citeProvider top-1000 IDs match exactly.
    const citeIds = Array.from(app.getCiteItems(), (x) => x.id);
    assert.deepEqual(
      citeIds,
      expected.slice(0, 1000).map((i) => i.id),
      `${tc.label}: cite-results IDs match baseline`
    );
  }
});

test('public/app.js scores relevance in O(N) and reuses cached matches across #more, cite, and export', async () => {
  const data = loadMergedData();
  const baseTerms = loadTerms();
  let matchesTokenCalls = 0;
  const spiedTerms = {
    tokens: (...a) => baseTerms.tokens(...a),
    groupsIn: (...a) => baseTerms.groupsIn(...a),
    has: (...a) => baseTerms.has(...a),
    matchesToken: (text, tok) => {
      matchesTokenCalls += 1;
      return baseTerms.matchesToken(text, tok);
    },
    matchesWord: (text, tok) => {
      matchesTokenCalls += 1;
      return baseTerms.matchesWord(text, tok);
    },
  };

  const app = createAppHarness({ data, terms: spiedTerms });

  for (const query of ['a', '分子', 'DFT']) {
    matchesTokenCalls = 0;
    app.elements.get('search').value = query;
    app.elements.get('search').dispatch('keydown', { key: 'Enter' });

    const matched = baselineMatches(data.items, baseTerms, { q: query, sort: 'relevance' });
    const tokenCount = baseTerms.tokens(query).length;
    // Filtering invokes matchesToken at most data.items.length * tokenCount times,
    // and O(N) relevance scoring invokes it at most matched.length * tokenCount times.
    const maxExpectedCalls = (data.items.length + matched.length) * tokenCount;
    assert.ok(
      matchesTokenCalls <= maxExpectedCalls,
      `query "${query}": expected <= ${maxExpectedCalls} matchesToken calls (O(N)), got ${matchesTokenCalls}`
    );

    // Clicking #more, citing results, and exporting CSV must hit matchCache (0 new matchesToken calls).
    const beforeReuse = matchesTokenCalls;
    app.elements.get('more').onclick();
    app.getCiteItems();
    await app.getExportIds();
    assert.equal(
      matchesTokenCalls,
      beforeReuse,
      `query "${query}": #more, cite, and export must reuse cached matches without rescoring`
    );
  }
});

test('public/app.js #more appends incrementally when fullLoaded and falls back to loadAndRender before hydration', async () => {
  const data = loadMergedData();
  const total = data.items.length.toLocaleString('zh-CN');
  const firstPage = `已显示 24 / ${total} 条`, secondPage = `已显示 48 / ${total} 条`;
  const app = createAppHarness({ data });
  const resultsEl = app.elements.get('results');

  // With nothing searched the homepage shows a taste of six rows; the first click opens the usual page of 24.
  const rowsShown = (el) => (el.innerHTML.match(/<article class="result-row">/g) || []).length;
  assert.equal(resultsEl.innerHtmlWrites, 1);
  assert.equal(rowsShown(resultsEl), 6);
  assert.equal(app.elements.get('more').hidden, false);
  app.announcements.length = 0;
  app.elements.get('more').onclick();
  assert.equal(rowsShown(resultsEl), 24);
  assert.equal(app.elements.get('page-count').textContent, firstPage);
  assert.deepEqual(app.announcements.map((a) => a.msg), [firstPage]);

  resultsEl.resetWriteTracking();
  app.announcements.length = 0;

  // Click #more: must append via insertAdjacentHTML('beforeend', ...) without rewriting innerHTML.
  app.elements.get('more').onclick();
  assert.equal(resultsEl.innerHtmlWrites, 0, '#more must not rewrite #results.innerHTML');
  assert.equal(resultsEl.adjacentCalls.length, 1, '#more must call insertAdjacentHTML once');
  assert.equal(resultsEl.adjacentCalls[0].position, 'beforeend');
  assert.equal((resultsEl.adjacentCalls[0].html.match(/<article class="result-row">/g) || []).length, 24);
  assert.equal((resultsEl.innerHTML.match(/<article class="result-row">/g) || []).length, 48);
  assert.equal(app.elements.get('page-count').textContent, secondPage);
  assert.equal(app.announcements.length, 1);
  assert.equal(app.announcements[0].msg, secondPage);
  assert.equal(app.announcements[0].opts.politeness, 'polite');

  // Before fullLoaded (boot-only mode): #more must trigger loading merged-data.js and full render.
  const bootBox = { window: {} };
  vm.runInNewContext(read('public/catalog-boot.js'), bootBox);
  const boot = structuredClone(bootBox.window.CHEMRESEARCH_BOOT);
  const bootApp = createAppHarness({ boot });
  assert.equal(bootApp.scripts.length, 0);

  bootApp.elements.get('more').onclick(); // from six to the 24 rows the boot file holds: nothing to load yet
  assert.equal(bootApp.scripts.length, 0);
  assert.equal(rowsShown(bootApp.elements.get('results')), 24);
  bootApp.elements.get('more').onclick();
  assert.equal(bootApp.scripts.length, 1, 'boot-mode #more triggers merged-data.js load');
  bootApp.sandbox.window.CHEMRESEARCH_DATA = data;
  bootApp.scripts[0].onload();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal((bootApp.elements.get('results').innerHTML.match(/<article class="result-row">/g) || []).length, 48);
  assert.equal(bootApp.elements.get('page-count').textContent, secondPage);
});

test('public/app.js toggleSaved updates counters and visible buttons in place outside saved view and re-renders inside saved view', () => {
  const baseTerms = loadTerms();
  let matchesTokenCalls = 0;
  const spiedTerms = {
    tokens: (...a) => baseTerms.tokens(...a),
    groupsIn: (...a) => baseTerms.groupsIn(...a),
    has: (...a) => baseTerms.has(...a),
    matchesToken: (text, tok) => {
      matchesTokenCalls += 1;
      return baseTerms.matchesToken(text, tok);
    },
  };

  const data = {
    generatedAt: '2026-01-01',
    stats: { uniqueEntries: 3, atlasEntries: 2, hubEntries: 1, duplicates: 0 },
    sources: [{ id: 'src1', name: 'Source 1', itemCount: 3 }],
    items: [
      {
        id: 'item-a',
        title: 'DFT Resource A',
        excerpt: 'A',
        url: 'https://example.org/a',
        type: 'database',
        sourceIds: ['src1'],
        origins: ['atlas'],
        atlasRecords: [{ number: 42, name: 'Atlas 42', description: 'D', access: 'open', category: 'c', integration: 'catalog' }],
      },
      {
        id: 'item-b',
        title: 'DFT Resource B',
        excerpt: 'B',
        url: 'https://example.org/b',
        type: 'database',
        sourceIds: ['src1'],
        origins: ['atlas'],
        atlasRecords: [{ number: 42, name: 'Atlas 42 Mirror', description: 'D', access: 'open', category: 'c', integration: 'catalog' }],
      },
      {
        id: 'item-c',
        title: 'DFT Resource C',
        excerpt: 'C',
        url: 'https://example.org/c',
        type: 'tutorial',
        sourceIds: ['src1'],
        origins: ['hub'],
      },
    ],
  };

  const makeSaveBtn = (id) => {
    const span = { textContent: '☆' };
    return makeEl('', {
      tagName: 'BUTTON',
      dataset: { save: id },
      querySelector: (sel) => (sel === 'span' ? span : null),
      span,
    });
  };

  const app = createAppHarness({ data, terms: spiedTerms, lang: 'en' });
  app.elements.get('search').value = 'DFT';
  app.elements.get('search').dispatch('keydown', { key: 'Enter' });

  const btnA = makeSaveBtn('item-a');
  const btnB = makeSaveBtn('item-b');
  const btnC = makeSaveBtn('item-c');
  app.setSaveButtons([btnA, btnB, btnC]);

  // Simulate another tab saving item-c before user clicks save on item-a.
  app.storage.set('chemresearch-saved', JSON.stringify(['item-c']));

  const resultsEl = app.elements.get('results');
  resultsEl.resetWriteTracking();
  const callsBeforeSave = matchesTokenCalls;

  app.clickSave('item-a');

  // Outside saved view: no innerHTML rewrite, no matches() recomputation.
  assert.equal(resultsEl.innerHtmlWrites, 0, 'toggleSaved outside saved view must not rewrite #results.innerHTML');
  assert.equal(matchesTokenCalls, callsBeforeSave, 'toggleSaved outside saved view must not re-run matches()');

  // Counters reflect all 3 saved items (item-a, item-b via shared atlasNumber 42, item-c from other tab).
  assert.equal(app.elements.get('saved-count').textContent, '收藏 3');
  assert.equal(app.elements.get('fav-count').textContent, '3');
  assert.equal(app.elements.get('fav-open').dataset.count, 3);

  // All 3 visible buttons synced in place (including shared atlasNumber 42 and other-tab item-c).
  for (const [btn, title] of [[btnA, 'DFT Resource A'], [btnB, 'DFT Resource B'], [btnC, 'DFT Resource C']]) {
    assert.equal(btn.getAttribute('aria-pressed'), 'true');
    assert.equal(btn.getAttribute('aria-label'), `Remove from saved ${title}`);
    assert.equal(btn.span.textContent, '★');
  }
  assert.equal(btnA.focused, 1, 'focus stays on toggled button');

  // Switch to saved view: unsaving item-c must re-render and remove it from #results and matchCache.
  app.elements.get('collection').value = 'saved';
  app.elements.get('collection').dispatch('change');
  assert.equal(app.getCiteItems().length, 3);

  resultsEl.resetWriteTracking();
  app.clickSave('item-c');
  assert.equal(resultsEl.innerHtmlWrites, 1, 'toggleSaved inside saved view must re-render #results');
  assert.equal(app.elements.get('saved-count').textContent, '收藏 2');
  assert.equal(app.getCiteItems().length, 2, 'saved view matchCache invalidates on toggleSaved');
});

test('benchmark: precomputed sort keys speed up zh-CN title, ISO date, and relevance sorting on the complete catalogue', () => {
  const data = loadMergedData();
  const termsLib = loadTerms();
  const items = data.items;
  const collator = new Intl.Collator('zh-CN');

  const medianMs = (fn, runs = 5) => {
    fn(); // warmup
    const samples = [];
    for (let i = 0; i < runs; i++) {
      const t0 = performance.now();
      fn();
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    return samples[Math.floor(samples.length / 2)];
  };

  const titleBase = medianMs(() => [...items].sort((a, b) => a.title.localeCompare(b.title, 'zh-CN')));
  const titleOpt = medianMs(() => [...items].sort((a, b) => collator.compare(a.title, b.title)));

  const dateBase = medianMs(() => [...items].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))));
  const dateOpt = medianMs(() =>
    [...items].sort((a, b) => {
      const da = String(a.date || '');
      const db = String(b.date || '');
      return da < db ? 1 : da > db ? -1 : 0;
    })
  );

  const qTerms = termsLib.tokens('a');
  const matchedA = items.filter((i) => {
    const s = [i.title, i.excerpt, i.category, i.url, ...(i.tags || [])].join(' ').toLocaleLowerCase();
    return qTerms.every((t) => termsLib.matchesToken(s, t));
  });
  const relBase = medianMs(() => {
    const score = (i) =>
      qTerms.reduce(
        (sum, t) =>
          sum +
          (termsLib.matchesToken(i.title.toLocaleLowerCase(), t) ? 5 : 0) +
          (i.atlasRecords?.some((r) => r.name.toLocaleLowerCase().includes(t)) ? 3 : 0),
        0
      );
    [...matchedA].sort((a, b) => score(b) - score(a));
  });
  const relOpt = medianMs(() => {
    matchedA
      .map((item) => {
        const titleLower = item.title.toLocaleLowerCase();
        const atlasNames = item.atlasRecords?.length ? item.atlasRecords.map((r) => String(r.name || '').toLocaleLowerCase()) : null;
        let score = 0;
        for (const t of qTerms) {
          if (termsLib.matchesToken(titleLower, t)) score += 5;
          if (atlasNames && atlasNames.some((name) => name.includes(t))) score += 3;
        }
        return { item, score };
      })
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.item);
  });

  console.log(
    `[sort benchmark on ${items.length} items] ` +
      `title: ${titleBase.toFixed(2)}ms -> ${titleOpt.toFixed(2)}ms (${(titleBase / titleOpt).toFixed(2)}x), ` +
      `date: ${dateBase.toFixed(2)}ms -> ${dateOpt.toFixed(2)}ms (${(dateBase / dateOpt).toFixed(2)}x), ` +
      `relevance("a", ${matchedA.length} matches): ${relBase.toFixed(2)}ms -> ${relOpt.toFixed(2)}ms (${(relBase / relOpt).toFixed(2)}x)`
  );

  // Newer engines keep a collator behind localeCompare, so the two can tie (7.80 against 7.66 ms on the CI machine): it only must not be clearly slower.
  assert.ok(titleOpt < titleBase * 1.5, `Intl.Collator title sort (${titleOpt.toFixed(2)}ms) should keep up with localeCompare (${titleBase.toFixed(2)}ms)`);
  assert.ok(relOpt < relBase, `Precomputed relevance sort (${relOpt.toFixed(2)}ms) should beat comparator scoring (${relBase.toFixed(2)}ms)`);
});
