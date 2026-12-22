// Parity, debounce cancellation, O(N) indexing, pagination, and benchmark tests for public/hub/app.js.
//   node --test tools/hub-filter-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');

const appSource = read('public/hub/app.js');
const rawHubData = JSON.parse(read('public/hub/data.json'));

function cloneHubData() {
  return structuredClone(rawHubData);
}

function createFakeTimers() {
  let now = 0;
  let nextId = 1;
  const tasks = new Map();
  return {
    get now() { return now; },
    get pendingCount() { return tasks.size; },
    setTimeout(fn, ms = 0) {
      const id = nextId++;
      tasks.set(id, { fn, runAt: now + Math.max(0, Number(ms) || 0) });
      return id;
    },
    clearTimeout(id) {
      tasks.delete(id);
    },
    advance(ms) {
      const target = now + ms;
      while (true) {
        let next = null;
        for (const [id, task] of tasks.entries()) {
          if (task.runAt <= target && (!next || task.runAt < next.task.runAt || (task.runAt === next.task.runAt && id < next.id))) {
            next = { id, task };
          }
        }
        if (!next) break;
        tasks.delete(next.id);
        now = next.task.runAt;
        next.task.fn();
      }
      now = target;
    },
  };
}

const HTML_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
};

function makeElement(id) {
  const listeners = new Map();
  let html = '';
  let chips = [];
  const el = {
    id,
    value: '',
    textContent: '',
    style: { display: '' },
    attrs: new Map(),
    scrollIntoViewCalls: 0,
    get innerHTML() { return html; },
    set innerHTML(v) {
      html = String(v);
      chips = [];
      // Parse rendered data-tag buttons without regex HTML tag stripping.
      const marker = 'data-tag="';
      let pos = 0;
      while ((pos = html.indexOf(marker, pos)) !== -1) {
        const start = pos + marker.length;
        const end = html.indexOf('"', start);
        if (end === -1) break;
        const tag = html
          .slice(start, end)
          .replace(/&(amp|lt|gt|quot|#39);/g, (_, entity) => HTML_ENTITIES[entity]);
        const chipListeners = new Map();
        chips.push({
          dataset: { tag },
          addEventListener(type, fn) {
            if (!chipListeners.has(type)) chipListeners.set(type, []);
            chipListeners.get(type).push(fn);
          },
          dispatch(type, evt = {}) {
            for (const fn of (chipListeners.get(type) || [])) fn(evt);
          },
        });
        pos = end + 1;
      }
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, evt = {}) {
      const eventObj = { target: el, ...evt };
      for (const fn of (listeners.get(type) || [])) fn(eventObj);
    },
    setAttribute(k, v) { el.attrs.set(k, String(v)); },
    scrollIntoView() { el.scrollIntoViewCalls++; },
    querySelectorAll(sel) {
      return sel === '[data-tag]' ? chips : [];
    },
  };
  return el;
}

function loadHubApp(data = cloneHubData(), { timers = createFakeTimers() } = {}) {
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  const sandbox = {
    window: { CHEMVIS_DATA: data },
    document: { getElementById: getEl },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    fetch: () => Promise.reject(new Error('unexpected fetch')),
    console,
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(
    appSource + '\n;globalThis.__test = { state, sourceMeta };',
    ctx
  );
  return { sandbox, state: sandbox.__test.state, sourceMeta: sandbox.__test.sourceMeta, elements, getEl, timers };
}

function baselineFilterAndSort(items, { q = '', source = '', type = '', tag = '', sort = 'recent' } = {}) {
  const qNorm = q.trim().toLowerCase();
  const terms = qNorm.split(/\s+/).filter(Boolean);
  const list = items.filter((it) => {
    if (source && it.source !== source) return false;
    if (type && it.type !== type) return false;
    if (tag && !(it.tags || []).includes(tag)) return false;
    if (!terms.every((term) => ((it.title || '') + ' ' + (it.excerpt || '') + ' ' + (it.tags || []).join(' ') + ' ' + (it.category || '')).toLowerCase().includes(term))) return false;
    return true;
  });
  if (sort === 'recent') list.sort((a, b) => (b.sob_id || 0) - (a.sob_id || 0) || (a.title || '').localeCompare(b.title || '', 'zh'));
  if (sort === 'date') list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  if (sort === 'title') list.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'zh'));
  if (sort === 'source') list.sort((a, b) => (a.source || '').localeCompare(b.source || '') || (b.sob_id || 0) - (a.sob_id || 0));
  return list;
}

test('search filtering matches baseline parity across queries, facets, and missing fields', () => {
  const { sandbox, state } = loadHubApp();
  const cases = [
    { q: '' },
    { q: '   ' },
    { q: 'dft orca basis' },
    { q: 'DFT   ORCA   BASIS' },
    { q: 'Multiwfn 报错' },
    { q: '静电势' },
    { q: 'GROMACS' },
    { q: 'nonexistent-xyz-term-99999' },
    { q: 'dft', source: 'sobereva' },
    { q: 'molecular', type: 'paper' },
    { q: '', tag: '分子动力学' },
    { q: 'orca', tag: 'DFT' },
  ];

  for (const c of cases) {
    state.q = c.q || '';
    state.source = c.source || '';
    state.type = c.type || '';
    state.tag = c.tag || '';
    state.sort = c.sort || 'recent';
    state.shown = 24;
    sandbox.applyFilters();

    const actualIds = Array.from(state.filtered, (it) => it.id);
    const expectedIds = baselineFilterAndSort(rawHubData.items, c).map((it) => it.id);
    assert.deepEqual(actualIds, expectedIds, `mismatch for filter case ${JSON.stringify(c)}`);
  }

  // Edge case: items with missing optional fields default to "" / 0 without throwing.
  const sparseData = {
    generatedAt: '2026-01-01T00:00:00Z',
    sources: [{ id: 's1', name: 'Source 1', role: '', status: 'ok', statusLabel: 'OK', color: '#000', lang: 'en', fetchedAt: '2026-01-01T00:00:00Z' }],
    items: [
      { id: 'a', source: 's1', type: 'paper', title: 'Alpha DFT' },
      { id: 'b', source: 's1', type: 'paper' },
      { id: 'c', source: 's1', type: 'paper', title: 'Beta', excerpt: null, tags: undefined, category: null, date: null, sob_id: undefined },
    ],
  };
  const sparse = loadHubApp(sparseData);
  sparse.state.q = 'alpha';
  sparse.sandbox.applyFilters();
  assert.deepEqual(Array.from(sparse.state.filtered, (it) => it.id), ['a']);

  sparse.state.q = '';
  for (const mode of ['recent', 'date', 'title', 'source']) {
    sparse.state.sort = mode;
    sparse.sandbox.applyFilters();
    const got = Array.from(sparse.state.filtered, (it) => it.id);
    const exp = baselineFilterAndSort(sparseData.items, { sort: mode }).map((it) => it.id);
    assert.deepEqual(got, exp, `sparse sort parity failed for ${mode}`);
  }
});

test('all four sort modes match baseline localeCompare order on public/hub/data.json', () => {
  const { sandbox, state } = loadHubApp();
  for (const sortMode of ['recent', 'date', 'title', 'source']) {
    state.q = '';
    state.source = '';
    state.type = '';
    state.tag = '';
    state.sort = sortMode;
    sandbox.applyFilters();

    const actualIds = Array.from(state.filtered, (it) => it.id);
    const expectedIds = baselineFilterAndSort(rawHubData.items, { sort: sortMode }).map((it) => it.id);
    assert.deepEqual(actualIds, expectedIds, `sort mode "${sortMode}" diverged from baseline`);
  }
});

test('search input debounces by 140 ms, flushes on Enter, and cancels pending timers on other filter controls', () => {
  const { sandbox, state, getEl, timers } = loadHubApp();
  let filterRuns = 0;
  const origApply = sandbox.applyFilters;
  sandbox.applyFilters = function wrappedApplyFilters() {
    filterRuns++;
    return origApply.call(this);
  };

  const qEl = getEl('q');
  // 1. Rapid keystrokes coalesce into a single applyFilters() after 140 ms.
  for (const text of ['d', 'df', 'dft', 'dft orca']) {
    qEl.value = text;
    qEl.dispatch('input');
    timers.advance(50);
  }
  assert.equal(filterRuns, 0, 'rapid typing must not invoke applyFilters before 140 ms idle');
  timers.advance(89);
  assert.equal(filterRuns, 0, 'must not fire at 139 ms after last keystroke');
  timers.advance(1);
  assert.equal(filterRuns, 1, 'must fire once at 140 ms after last keystroke');
  assert.equal(state.q, 'dft orca');

  // 2. Enter flushes immediately and cancels any pending timer.
  filterRuns = 0;
  qEl.value = 'multiwfn';
  qEl.dispatch('input');
  assert.equal(filterRuns, 0);
  assert.equal(timers.pendingCount, 1);
  qEl.dispatch('keydown', { key: 'Enter' });
  assert.equal(filterRuns, 1, 'Enter flushes search immediately');
  assert.equal(state.q, 'multiwfn');
  assert.equal(timers.pendingCount, 0, 'Enter cancels pending debounce timer');
  timers.advance(200);
  assert.equal(filterRuns, 1, 'cancelled timer must not fire later');

  // 3. Clicking #clearFilters cancels pending timer so stale query never overwrites.
  filterRuns = 0;
  qEl.value = 'stale-query';
  qEl.dispatch('input');
  assert.equal(timers.pendingCount, 1);
  getEl('clearFilters').dispatch('click');
  assert.equal(filterRuns, 1);
  assert.equal(state.q, '');
  assert.equal(qEl.value, '');
  assert.equal(timers.pendingCount, 0);
  timers.advance(250);
  assert.equal(filterRuns, 1, 'stale search timer must not overwrite cleared state');
  assert.equal(state.q, '');

  // 4. Changing #fSource, #fType, #fTag, #fSort cancels pending timer.
  const controls = [
    ['fSource', 'sobereva'],
    ['fType', 'tutorial'],
    ['fTag', 'DFT'],
    ['fSort', 'title'],
  ];
  for (const [id, val] of controls) {
    filterRuns = 0;
    qEl.value = 'orca';
    qEl.dispatch('input');
    assert.equal(timers.pendingCount, 1);
    const ctrl = getEl(id);
    ctrl.value = val;
    ctrl.dispatch('change');
    assert.equal(filterRuns, 1, `${id} change triggers immediate applyFilters`);
    assert.equal(timers.pendingCount, 0, `${id} change cancels pending timer`);
    assert.equal(state.q, 'orca', `${id} change syncs pending query`);
    timers.advance(200);
    assert.equal(filterRuns, 1, `${id} change leaves no stale timer`);
  }

  // 5. Clicking a tag chip inside rendered cards cancels pending timer.
  getEl('clearFilters').dispatch('click');
  const chips = getEl('cards').querySelectorAll('[data-tag]');
  assert.ok(chips.length > 0, 'rendered cards should contain tag chips');
  filterRuns = 0;
  qEl.value = 'basis';
  qEl.dispatch('input');
  assert.equal(timers.pendingCount, 1);
  chips[0].dispatch('click');
  assert.equal(filterRuns, 1, 'tag chip click runs applyFilters once');
  assert.equal(timers.pendingCount, 0, 'tag chip click cancels pending search timer');
  assert.equal(state.tag, chips[0].dataset.tag);
  timers.advance(200);
  assert.equal(filterRuns, 1, 'tag chip click leaves no stale timer');
});

test('#loadMore slices state.filtered directly without re-running applyFilters or re-sorting', () => {
  const { sandbox, state, getEl } = loadHubApp();
  let filterRuns = 0;
  const origApply = sandbox.applyFilters;
  sandbox.applyFilters = function wrappedApplyFilters() {
    filterRuns++;
    return origApply.call(this);
  };

  assert.equal(state.shown, 24);
  assert.ok(state.filtered.length > 48);
  const initialOrder = Array.from(state.filtered.slice(0, 48), (it) => it.id);

  getEl('loadMore').dispatch('click');
  assert.equal(filterRuns, 0, '#loadMore must not re-run applyFilters');
  assert.equal(state.shown, 48);
  assert.ok(getEl('resultInfo').textContent.includes('已显示 48 条'), 'resultInfo reflects updated shown count');
  assert.deepEqual(Array.from(state.filtered.slice(0, 48), (it) => it.id), initialOrder);
});

test('loadData and renderAll count sources in O(N) and sourceMeta uses O(1) map lookup', () => {
  const data = cloneHubData();
  let sourceFilterCalls = 0;
  const origFilter = Array.prototype.filter;
  let sourcePropReads = 0;
  const instrumentedItems = data.items.map((it) => {
    const srcVal = it.source;
    const copy = { ...it };
    Object.defineProperty(copy, 'source', {
      enumerable: true,
      get() {
        sourcePropReads++;
        return srcVal;
      },
    });
    return copy;
  });
  data.items = instrumentedItems;

  let sourcesFindCalls = 0;
  data.sources.find = function wrappedFind(...args) {
    sourcesFindCalls++;
    return Array.prototype.find.apply(this, args);
  };
  data.items.filter = function wrappedFilter(fn, thisArg) {
    sourceFilterCalls++;
    return origFilter.call(this, fn, thisArg);
  };

  const { sourceMeta } = loadHubApp(data);

  // Exact itemCount parity for every source.
  const expectedCounts = new Map();
  for (const it of rawHubData.items) {
    expectedCounts.set(it.source, (expectedCounts.get(it.source) || 0) + 1);
  }
  for (const s of data.sources) {
    assert.equal(s.itemCount, expectedCounts.get(s.id) || 0, `itemCount mismatch for source ${s.id}`);
  }

  // Baseline performed 3 * S * N = 3 * 23 * 2,488 = 171,672 source checks during load.
  // Optimized O(N) indexing + renderAll section slices stays far below S * N (57,224).
  const sTimesN = rawHubData.sources.length * rawHubData.items.length;
  assert.ok(sourcePropReads < sTimesN / 2, `expected O(N) source reads, got ${sourcePropReads} (S*N=${sTimesN})`);
  assert.ok(sourceFilterCalls <= 10, `expected <= 10 items.filter calls during load, got ${sourceFilterCalls}`);

  // sourceMeta must use sourceById Map instead of linear Array.prototype.find.
  sourcesFindCalls = 0;
  for (const s of rawHubData.sources) {
    const meta = sourceMeta(s.id);
    assert.equal(meta.id, s.id);
    assert.equal(meta.name, s.name);
  }
  const missing = sourceMeta('nonexistent-source');
  assert.equal(missing.name, 'nonexistent-source');
  assert.equal(missing.url, '#');
  assert.equal(sourcesFindCalls, 0, 'sourceMeta must not call sources.find()');
});

test('benchmark regression: zero haystack rebuilds during search and faster filter/sort on public/hub/data.json', () => {
  const data = cloneHubData();
  const { sandbox, state } = loadHubApp(data);

  // Verify zero haystack rebuilds inside applyFilters() for multi-term search.
  let rebuilds = 0;
  const origBuild = sandbox.buildSearchText;
  sandbox.buildSearchText = function wrappedBuild(it) {
    rebuilds++;
    return origBuild.call(this, it);
  };
  state.q = 'dft orca basis';
  state.source = '';
  state.type = '';
  state.tag = '';
  state.sort = 'recent';
  sandbox.applyFilters();
  assert.equal(rebuilds, 0, 'applyFilters must reuse precomputed searchTextByItem with 0 rebuilds');

  // Measure before-and-after latency on public/hub/data.json.
  const items = rawHubData.items;
  const terms = ['dft', 'orca', 'basis'];
  const medianMs = (fn, runs = 15) => {
    fn(); // warm
    const samples = [];
    for (let i = 0; i < runs; i++) {
      const t0 = performance.now();
      fn();
      samples.push(performance.now() - t0);
    }
    samples.sort((a, b) => a - b);
    return samples[Math.floor(samples.length / 2)];
  };

  let baselineRebuilds = 0;
  const baselineFilterMs = medianMs(() => items.filter((it) =>
    terms.every((term) => {
      baselineRebuilds++;
      return ((it.title || '') + ' ' + (it.excerpt || '') + ' ' + (it.tags || []).join(' ') + ' ' + (it.category || '')).toLowerCase().includes(term);
    })
  ));

  const optimizedFilterMs = medianMs(() => {
    state.q = 'dft orca basis';
    state.sort = 'recent';
    sandbox.applyFilters();
  });

  assert.ok(baselineRebuilds > items.length, 'baseline rebuilds haystack per item/term');
  assert.ok(
    optimizedFilterMs < baselineFilterMs,
    `expected optimized filter (${optimizedFilterMs.toFixed(2)} ms) to beat baseline (${baselineFilterMs.toFixed(2)} ms)`
  );

  // Measure before-and-after title sort (uncached localeCompare("zh") vs cached Intl.Collator).
  const baselineTitleSortMs = medianMs(() =>
    items.slice().sort((a, b) => a.title.localeCompare(b.title, 'zh'))
  );
  const optimizedTitleSortMs = medianMs(() => {
    state.q = '';
    state.sort = 'title';
    sandbox.applyFilters();
  });
  assert.ok(
    optimizedTitleSortMs < baselineTitleSortMs,
    `expected optimized title sort (${optimizedTitleSortMs.toFixed(2)} ms) to beat baseline (${baselineTitleSortMs.toFixed(2)} ms)`
  );
});

function loadHubAppAsync({
  protocol = 'https:',
  chemvisData = undefined,
  fetchImpl = () => Promise.reject(new Error('unexpected fetch')),
  timers = createFakeTimers(),
  initialQ = '',
  initialSort = '',
} = {}) {
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeElement(id));
    return elements.get(id);
  };
  if (initialQ) getEl('q').value = initialQ;
  if (initialSort) getEl('fSort').value = initialSort;
  getEl('resultInfo').textContent = '加载中…';

  const appendedScripts = [];
  const win = {};
  if (chemvisData !== undefined) win.CHEMVIS_DATA = chemvisData;

  const sandbox = {
    window: win,
    location: { protocol },
    document: {
      getElementById: getEl,
      createElement(tag) {
        return {
          tagName: String(tag).toUpperCase(),
          src: '',
          removed: false,
          remove() { this.removed = true; },
        };
      },
      head: {
        append(el) { appendedScripts.push(el); },
        appendChild(el) { appendedScripts.push(el); },
      },
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    fetch: fetchImpl,
    console,
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(
    appSource + '\n;globalThis.__test = { state, sourceMeta };',
    ctx
  );
  return { sandbox, state: sandbox.__test.state, elements, getEl, timers, appendedScripts, win };
}

test('public/hub/index.html preloads data.json, defers app.js, and removes synchronous data.js; bundle-single strips preload', () => {
  const html = read('public/hub/index.html');
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc=["']data\.js["']/i, 'hub/index.html must not load data.js synchronously');
  assert.match(html, /<script\s+src="app\.js"\s+defer><\/script>/, 'hub/index.html must load app.js with defer');
  assert.match(html, /<link\s+rel="preload"\s+href="data\.json"\s+as="fetch"\s+crossorigin>/, 'hub/index.html must preload data.json as fetch with crossorigin');

  const bundlerSrc = read('tools/bundle-single.ts');
  assert.match(bundlerSrc, /rel="preload"/, 'tools/bundle-single.ts must strip rel="preload" links for srcdoc bundles');
});

test('loadData uses fetch("data.json") on HTTP, dynamic data.js on file:, and falls back to data.js on fetch error', async () => {
  const sampleData = {
    generatedAt: '2026-01-01T00:00:00Z',
    sources: [{ id: 'sobereva', name: 'Sobereva', role: 'blog', status: 'ok', statusLabel: 'OK', color: '#2b7', lang: 'zh', fetchedAt: '2026-01-01T00:00:00Z' }],
    items: [
      { id: 'i1', source: 'sobereva', type: 'tutorial', title: 'ORCA DFT Guide', excerpt: 'basis sets', tags: ['DFT'], date: '2026-01-01', sob_id: 10 },
      { id: 'i2', source: 'sobereva', type: 'tutorial', title: 'Multiwfn ESP', excerpt: 'electrostatic potential', tags: ['Multiwfn'], date: '2026-01-02', sob_id: 20 },
    ],
  };

  // 1. HTTP(S) fetches data.json once without injecting data.js.
  const fetchedUrls = [];
  const httpRun = loadHubAppAsync({
    protocol: 'https:',
    fetchImpl: async (url) => {
      fetchedUrls.push(url);
      return { ok: true, status: 200, json: async () => structuredClone(sampleData) };
    },
  });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(fetchedUrls, ['data.json']);
  assert.equal(httpRun.appendedScripts.length, 0);
  assert.equal(httpRun.state.data.items.length, 2);
  assert.match(httpRun.getEl('resultInfo').textContent, /共 2 条真实条目/);

  // 2. file: protocol skips fetch and dynamically injects data.js.
  let fileFetchCalls = 0;
  const fileRun = loadHubAppAsync({
    protocol: 'file:',
    fetchImpl: async () => {
      fileFetchCalls++;
      throw new Error('fetch should not be called on file:');
    },
  });
  assert.equal(fileFetchCalls, 0);
  assert.equal(fileRun.appendedScripts.length, 1);
  assert.equal(fileRun.appendedScripts[0].src, 'data.js');
  fileRun.win.CHEMVIS_DATA = structuredClone(sampleData);
  fileRun.appendedScripts[0].onload();
  await new Promise((r) => setImmediate(r));
  assert.equal(fileRun.state.data.items.length, 2);
  assert.match(fileRun.getEl('resultInfo').textContent, /共 2 条真实条目/);

  // 3. HTTP fetch network/CORS failure falls back to dynamic data.js.
  const fallbackRun = loadHubAppAsync({
    protocol: 'http:',
    fetchImpl: async () => { throw new TypeError('Failed to fetch'); },
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(fallbackRun.appendedScripts.length, 1);
  assert.equal(fallbackRun.appendedScripts[0].src, 'data.js');
  fallbackRun.win.CHEMVIS_DATA = structuredClone(sampleData);
  fallbackRun.appendedScripts[0].onload();
  await new Promise((r) => setImmediate(r));
  assert.equal(fallbackRun.state.data.items.length, 2);
  assert.match(fallbackRun.getEl('resultInfo').textContent, /共 2 条真实条目/);

  // 4. Both fetch and fallback script failure preserve original error message.
  const errRun = loadHubAppAsync({
    protocol: 'http:',
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
  await new Promise((r) => setImmediate(r));
  assert.equal(errRun.appendedScripts.length, 1);
  errRun.appendedScripts[0].onerror();
  await new Promise((r) => setImmediate(r));
  assert.equal(errRun.appendedScripts[0].removed, true);
  assert.match(errRun.getEl('resultInfo').textContent, /数据加载失败：data\.json 加载失败 HTTP 503/);
});

test('pre-load filter, sort, clear, and loadMore interactions do not throw and apply once loadData resolves', async () => {
  let resolveFetch;
  const fetchPromise = new Promise((resolve) => { resolveFetch = resolve; });
  const run = loadHubAppAsync({
    protocol: 'https:',
    fetchImpl: () => fetchPromise,
  });

  assert.equal(run.state.data, null);

  // Typing + debounce firing before data arrives must not throw or clobber loading text.
  const qEl = run.getEl('q');
  qEl.value = 'orca';
  qEl.dispatch('input');
  run.timers.advance(200);
  assert.equal(run.state.q, 'orca');
  assert.equal(run.getEl('resultInfo').textContent, '加载中…');

  // Changing sort, clicking loadMore, and clicking clearFilters while state.data is null must not throw.
  const sortEl = run.getEl('fSort');
  sortEl.value = 'title';
  sortEl.dispatch('change');
  assert.equal(run.state.sort, 'title');

  run.getEl('loadMore').dispatch('click');
  assert.equal(run.getEl('resultInfo').textContent, '加载中…');

  run.getEl('clearFilters').dispatch('click');
  assert.equal(run.state.q, '');
  assert.equal(run.getEl('resultInfo').textContent, '加载中…');

  // Type a new query whose debounce timer is still pending when data.json resolves.
  qEl.value = 'multiwfn';
  qEl.dispatch('input');
  assert.equal(run.timers.pendingCount, 1);

  resolveFetch({
    ok: true,
    status: 200,
    json: async () => cloneHubData(),
  });
  await new Promise((r) => setImmediate(r));

  assert.equal(run.timers.pendingCount, 0, 'renderAll syncs and cancels pending search timer');
  assert.equal(run.state.q, 'multiwfn');
  assert.equal(run.state.sort, 'title');
  assert.ok(run.state.filtered.length > 0, 'pending query matches real hub items');
  assert.ok(run.state.filtered.length < rawHubData.items.length, 'pending query filtered the full dataset');
  assert.match(run.getEl('resultInfo').textContent, /搜索：multiwfn/);
});
