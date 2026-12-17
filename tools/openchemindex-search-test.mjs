// Equivalence, debounce behavior, and benchmark tests for OpenChemIndex search optimizations.
//   node --test tools/openchemindex-search-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');

function loadTerms() {
  const box = { window: {} };
  vm.runInNewContext(read('public/search-terms.js'), box);
  return box.window.MolAstriaTerms;
}

const terms = loadTerms();
const meta = JSON.parse(read('public/open-chem-index/catalog-meta.json'));
const facetsData = JSON.parse(read('public/open-chem-index/catalog-facets.json'));
const knownViewData = JSON.parse(read('public/open-chem-index/views/known.json'));
const newViewData = JSON.parse(read('public/open-chem-index/views/new.json'));
const searchChunks = Array.from({ length: meta.searchChunkCount }, (_, i) =>
  JSON.parse(read(`public/open-chem-index/search/c-${String(i).padStart(2, '0')}.json`))
);

const shardCount = Math.ceil(meta.totalRows / meta.shardSize);
const shards = Array.from({ length: shardCount }, (_, i) =>
  JSON.parse(read(`public/open-chem-index/shards/p-${String(i).padStart(3, '0')}.json`))
);
const allCanonicalRows = shards.flat();
assert.equal(allCanonicalRows.length, meta.totalRows);

const col = Object.fromEntries(meta.columns.map((key, i) => [key, i]));
const I_NAME = col.name, I_URL = col.url, I_DESC = col.desc, I_ZH = col.zh,
  I_PLATFORMS = col.platforms, I_DOMAINS = col.domains, I_TOPICS = col.topics,
  I_ALIASES = col.aliases, I_LANGUAGE = col.language, I_LICENSE = col.license,
  I_FLAGS = col.flags, I_CATALOGUE = col.catalogue;

const domainText = meta.domains.map((item) => item.join(' ').toLowerCase());
const platformText = meta.platforms.map((item) => item.join(' ').toLowerCase());

const langOf = (row) => row[I_LANGUAGE] || '';
const licOf = (row) => row[I_LICENSE] || '';

// Baseline (pre-optimization) scan + sort engine across all 33,918 canonical rows
function makeBaselineEngine() {
  const searchText = new Array(allCanonicalRows.length);
  const rowSearch = (idx, row) => {
    let s = searchText[idx];
    if (s === undefined) {
      s = [row[I_NAME], ...row[I_ALIASES], row[I_DESC], row[I_ZH], langOf(row), licOf(row), ...row[I_TOPICS]].join(' ').toLowerCase();
      searchText[idx] = s;
    }
    return s;
  };
  return function run(rawQuery, { domain = '', platform = '', mode = 'all' } = {}) {
    const query = rawQuery.trim().toLowerCase();
    const domainIdx = meta.domains.findIndex((item) => item[0] === domain);
    const platformIdx = meta.platforms.findIndex((item) => item[0] === platform);
    const domainBit = domainIdx < 0 ? 0 : (1 << domainIdx);
    const tokens = terms.tokens(query).map((token) => ({
      token,
      domains: domainText.reduce((mask, s, i) => (terms.matchesToken(s, token) ? mask | (1 << i) : mask), 0),
      platforms: platformText.map((s) => terms.matchesToken(s, token)),
    }));
    const matched = [];
    for (let i = 0; i < allCanonicalRows.length; i++) {
      const r = allCanonicalRows[i];
      if (mode === 'known' && !r[I_CATALOGUE]) continue;
      if (mode === 'new' && !(r[I_FLAGS] & 2)) continue;
      if (domainBit && !(r[I_DOMAINS] & domainBit)) continue;
      if (platformIdx >= 0 && !r[I_PLATFORMS].includes(platformIdx)) continue;
      if (tokens.length) {
        const text = rowSearch(i, r);
        if (!tokens.every((f) => terms.matchesToken(text, f.token) || (r[I_DOMAINS] & f.domains) || r[I_PLATFORMS].some((p) => f.platforms[p]))) continue;
      }
      matched.push(r);
    }
    if (query) {
      const ranked = matched.map((r) => {
        const nameLower = r[I_NAME].toLowerCase();
        const shortName = nameLower.split(/[:/]/).pop();
        const score = shortName === query || nameLower === query ? 0 : nameLower.includes(query) ? 1 : 2;
        return [score, r];
      });
      ranked.sort((a, b) => a[0] - b[0]);
      return ranked.map((item) => item[1]);
    }
    return matched;
  };
}

// Partitioned chunk + view + facet engine (mirrors public/open-chem-index/index.js & search-worker.js)
function makeOptimizedEngine() {
  const chunkSize = meta.searchChunkSize;
  const knownFlagBit = meta.knownFlagBit;
  return function run(rawQuery, { domain = '', platform = '', mode = 'all' } = {}) {
    const query = rawQuery.trim().toLowerCase();
    const domainIdx = meta.domains.findIndex((item) => item[0] === domain);
    const platformIdx = meta.platforms.findIndex((item) => item[0] === platform);
    const domainBit = domainIdx < 0 ? 0 : (1 << domainIdx);
    const platformBit = platformIdx < 0 ? 0 : (1 << platformIdx);

    if (mode === 'known' || mode === 'new') {
      const subset = mode === 'known' ? knownViewData : newViewData;
      const tokens = query ? terms.tokens(query).map((token) => {
        const match = terms.compileToken(token);
        return {
          match,
          domains: domainText.reduce((mask, s, i) => (match(s) ? mask | (1 << i) : mask), 0),
          platforms: platformText.reduce((mask, s, i) => (match(s) ? mask | (1 << i) : mask), 0),
        };
      }) : [];
      const exact = [], nameHit = [], other = [];
      for (let i = 0; i < subset.length; i++) {
        const r = subset[i];
        if (domainBit && !(r[I_DOMAINS] & domainBit)) continue;
        let pMask = 0;
        for (let j = 0; j < r[I_PLATFORMS].length; j++) pMask |= 1 << r[I_PLATFORMS][j];
        if (platformBit && !(pMask & platformBit)) continue;
        if (tokens.length) {
          let text = null;
          let ok = true;
          for (let j = 0; j < tokens.length; j++) {
            const f = tokens[j];
            if ((r[I_DOMAINS] & f.domains) || (pMask & f.platforms)) continue;
            if (text === null) {
              text = [r[I_NAME], ...r[I_ALIASES], r[I_DESC], r[I_ZH], langOf(r), licOf(r), ...r[I_TOPICS]].join(' ').toLowerCase();
            }
            if (!f.match(text)) { ok = false; break; }
          }
          if (!ok) continue;
        }
        if (query) {
          const nl = r[I_NAME].toLowerCase();
          const sep = Math.max(nl.lastIndexOf(':'), nl.lastIndexOf('/'));
          const sn = sep < 0 ? nl : nl.slice(sep + 1);
          if (sn === query || nl === query) exact.push(r);
          else if (nl.includes(query)) nameHit.push(r);
          else other.push(r);
        } else {
          other.push(r);
        }
      }
      return query && (exact.length || nameHit.length) ? exact.concat(nameHit, other) : other;
    }

    if (!query) {
      const matched = [];
      for (let i = 0; i < facetsData.length; i++) {
        const f = facetsData[i];
        if (domainBit && !(f[0] & domainBit)) continue;
        if (platformBit && !(f[1] & platformBit)) continue;
        matched.push(allCanonicalRows[i]);
      }
      return matched;
    }

    const tokens = terms.tokens(query).map((token) => {
      const match = terms.compileToken(token);
      return {
        match,
        domains: domainText.reduce((mask, s, i) => (match(s) ? mask | (1 << i) : mask), 0),
        platforms: platformText.reduce((mask, s, i) => (match(s) ? mask | (1 << i) : mask), 0),
      };
    });
    const tokenCount = tokens.length;
    const exact = [], nameHit = [], other = [];
    for (let c = 0; c < searchChunks.length; c++) {
      const chunk = searchChunks[c];
      const base = c * chunkSize;
      for (let i = 0; i < chunk.length; i++) {
        const r = chunk[i];
        const dMask = r[0], pMask = r[1], flags = r[2];
        if (mode === 'known' && !(flags & knownFlagBit)) continue;
        if (mode === 'new' && !(flags & 2)) continue;
        if (domainBit && !(dMask & domainBit)) continue;
        if (platformBit && !(pMask & platformBit)) continue;
        if (tokenCount) {
          const text = r[4];
          let ok = true;
          for (let j = 0; j < tokenCount; j++) {
            const f = tokens[j];
            if ((dMask & f.domains) || (pMask & f.platforms)) continue;
            if (!f.match(text)) { ok = false; break; }
          }
          if (!ok) continue;
        }
        const row = allCanonicalRows[base + i];
        const nl = r[3];
        const sep = Math.max(nl.lastIndexOf(':'), nl.lastIndexOf('/'));
        const sn = sep < 0 ? nl : nl.slice(sep + 1);
        if (sn === query || nl === query) exact.push(row);
        else if (nl.includes(query)) nameHit.push(row);
        else other.push(row);
      }
    }
    return exact.length || nameHit.length ? exact.concat(nameHit, other) : other;
  };
}

// Lightweight DOM + timer harness to exercise public/open-chem-index/index.js directly
async function mountIndexJs(initialUrl = 'https://molastria.com/open-chem-index/index.html', searchReady) {
  const makeEl = (tag = 'div', id = '') => {
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      id,
      className: '',
      textContent: '',
      value: '',
      href: '',
      target: '',
      rel: '',
      type: '',
      placeholder: '',
      hidden: false,
      disabled: false,
      selectedIndex: 0,
      dataset: {},
      children: [],
      options: [],
      add(opt) { this.options.push(opt); },
      append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = [...nodes]; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      focus() {},
      scrollIntoView() {},
      onclick: null,
      oninput: null,
      onchange: null,
      onsubmit: null,
    };
    return el;
  };

  const ids = [
    'upstream', 'weekly', 'loading', 'subtitle', 'snapshot', 'query-label', 'query',
    'domain-label', 'domain', 'platform-label', 'platform', 'reset', 'empty',
    'previous', 'next', 'pages', 'page', 'views', 'entries', 'count', 'browser', 'filters',
  ];
  const byId = new Map(ids.map((id) => [id, makeEl('div', id)]));
  byId.get('snapshot').href = 'https://github.com/FelixJiashengFu/open-chem-index';

  let now = 0;
  let nextTimerId = 1;
  const timers = new Map();
  const fetchedPaths = [];
  let renderCount = 0;
  const entriesEl = byId.get('entries');
  const origReplace = entriesEl.replaceChildren.bind(entriesEl);
  entriesEl.replaceChildren = (...nodes) => {
    renderCount += 1;
    return origReplace(...nodes);
  };

  const sandbox = {
    window: { MolAstriaTerms: terms },
    document: {
      documentElement: { lang: 'zh-CN' },
      title: '',
      getElementById: (id) => byId.get(id),
      createElement: (tag) => makeEl(tag),
    },
    Option: function Option(text, value) { return { text, value }; },
    location: { href: initialUrl },
    history: { state: null, replaceState(_s, _t, u) { sandbox.location.href = String(u); } },
    URL,
    Int32Array,
    Map,
    Set,
    Object,
    Array,
    Math,
    Number,
    String,
    Promise,
    Error,
    setTimeout(fn, ms = 0) {
      const id = nextTimerId++;
      timers.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    async fetch(path) {
      fetchedPaths.push(path);
      if (path === 'catalog-meta.json') return { ok: true, status: 200, json: async () => meta };
      if (path === 'catalog-facets.json') return { ok: true, status: 200, json: async () => facetsData };
      if (path === 'views/known.json') return { ok: true, status: 200, json: async () => knownViewData };
      if (path === 'views/new.json') return { ok: true, status: 200, json: async () => newViewData };
      const chunkMatch = /^search\/c-(\d+)\.json$/.exec(path);
      if (chunkMatch) {
        await searchReady;
        const idx = Number(chunkMatch[1]);
        return { ok: true, status: 200, json: async () => searchChunks[idx] };
      }
      const shardMatch = /^shards\/p-(\d+)\.json$/.exec(path);
      if (shardMatch) {
        const idx = Number(shardMatch[1]);
        return { ok: true, status: 200, json: async () => shards[idx] };
      }
      throw new Error(`Unexpected fetch: ${path}`);
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('public/open-chem-index/index.js'), sandbox);
  await new Promise((r) => setImmediate(r));

  async function advance(ms) {
    now += ms;
    const due = [...timers.entries()].filter(([, t]) => t.at <= now).sort((a, b) => a[1].at - b[1].at);
    for (const [id, t] of due) {
      timers.delete(id);
      t.fn();
    }
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
  }

  function renderedNames() {
    return entriesEl.children.map((li) => li.children[0].children[0].children[0].textContent);
  }

  return {
    byId,
    advance,
    renderedNames,
    pendingTimers: () => timers.size,
    getFetchedPaths: () => [...fetchedPaths],
    getFetchSearchCount: () => fetchedPaths.filter((p) => p.startsWith('search/c-')).length,
    getRenderCount: () => renderCount,
    resetRenderCount: () => { renderCount = 0; },
  };
}

test('MolAstriaTerms.compileToken matches matchesToken identically across all synonym groups and edge cases', () => {
  assert.equal(typeof terms.tokens, 'function');
  assert.equal(typeof terms.matchesToken, 'function');
  assert.equal(typeof terms.compileToken, 'function');
  assert.equal(typeof terms.groupsIn, 'function');
  assert.equal(typeof terms.has, 'function');
  assert.ok(Array.isArray(terms.groups));

  const samples = [
    '',
    'pyscf quantum chemistry python',
    'density functional theory package',
    'cmd tool especially for cursor handling',
    'aimd trajectory analysis',
    'md simulation with force field',
    'chemical shift nmr spectroscopy',
    '核磁共振谱图分析',
    'esp electrostatic map',
    'd3 dispersion correction',
    'dft-d4 calculations',
    'non-covalent interaction nci plot',
    'cu metal catalyst',
    'copper surface adsorption',
  ];

  const allTokens = new Set(['d', 'df', 'dft', 'pyscf', 'multiwfn', '核磁', 'molecular dynamics', 'md', 'esp', 'cu', 'nonexistent']);
  for (const g of terms.groups) for (const t of g) allTokens.add(t);

  for (const token of allTokens) {
    const compiled = terms.compileToken(token);
    for (const text of samples) {
      assert.equal(
        compiled(text),
        terms.matchesToken(text, token),
        `mismatch for token=${JSON.stringify(token)} on text=${JSON.stringify(text)}`
      );
    }
  }
});

test('OpenChemIndex optimized search produces identical match sets and ordering across all 33,918 rows', () => {
  const baseline = makeBaselineEngine();
  const optimized = makeOptimizedEngine();

  const queries = [
    ['d', {}],
    ['df', {}],
    ['dft', {}],
    ['dft molecular dynamics', {}],
    ['pyscf', {}],
    ['Multiwfn', {}],
    ['核磁', {}],
    ['psi4', { domain: 'quantum-chemistry', platform: 'github', mode: 'known' }],
    ['', { mode: 'new' }],
    ['', { domain: 'spectroscopy-analytical', platform: 'academic-web' }],
  ];

  for (const [q, opts] of queries) {
    const expected = baseline(q, opts);
    const actual = optimized(q, opts);
    assert.equal(actual.length, expected.length, `count mismatch for query=${JSON.stringify(q)}`);
    for (let i = 0; i < expected.length; i++) {
      assert.deepEqual(actual[i], expected[i], `row ${i} mismatch for query=${JSON.stringify(q)}`);
    }
  }
});

test('known/new views and non-text facet filters never fetch search/c-*.json chunks', async () => {
  const baseline = makeBaselineEngine();
  const app = await mountIndexJs();
  assert.equal(app.getFetchSearchCount(), 0);

  const knownBtn = app.byId.get('views').children.find((b) => b.dataset.view === 'known');
  knownBtn.onclick();
  await app.advance(0);
  assert.equal(app.getFetchSearchCount(), 0);
  assert.equal(app.getFetchedPaths().includes('views/known.json'), true);
  assert.deepEqual(app.renderedNames(), baseline('', { mode: 'known' }).slice(0, 30).map((r) => r[I_NAME]));

  app.byId.get('query').value = 'psi4';
  app.byId.get('domain').value = 'quantum-chemistry';
  app.byId.get('platform').value = 'github';
  app.byId.get('filters').onsubmit({ preventDefault() {} });
  await app.advance(0);
  assert.equal(app.getFetchSearchCount(), 0, 'text search within known view must not fetch full-catalog chunks');
  assert.deepEqual(
    app.renderedNames(),
    baseline('psi4', { domain: 'quantum-chemistry', platform: 'github', mode: 'known' }).slice(0, 30).map((r) => r[I_NAME])
  );

  const newBtn = app.byId.get('views').children.find((b) => b.dataset.view === 'new');
  app.byId.get('query').value = '';
  app.byId.get('domain').value = '';
  app.byId.get('platform').value = '';
  newBtn.onclick();
  await app.advance(0);
  assert.equal(app.getFetchSearchCount(), 0);
  assert.equal(app.getFetchedPaths().includes('views/new.json'), true);
  assert.deepEqual(app.renderedNames(), baseline('', { mode: 'new' }).slice(0, 30).map((r) => r[I_NAME]));

  app.byId.get('reset').onclick();
  await app.advance(0);
  app.byId.get('domain').value = 'spectroscopy-analytical';
  app.byId.get('platform').value = 'academic-web';
  app.byId.get('domain').onchange();
  await app.advance(0);
  assert.equal(app.getFetchSearchCount(), 0, 'facet-only filter must not fetch search chunks');
  assert.equal(app.getFetchedPaths().includes('catalog-facets.json'), true);
  assert.deepEqual(
    app.renderedNames(),
    baseline('', { domain: 'spectroscopy-analytical', platform: 'academic-web' }).slice(0, 30).map((r) => r[I_NAME])
  );
});

test('public/open-chem-index/search-worker.js returns exact baseline rankings and supports paging', async () => {
  const baseline = makeBaselineEngine();
  const responses = [];
  const workerSelf = {
    importScripts(rel) {
      assert.equal(rel, '../search-terms.js');
      vm.runInContext(read('public/search-terms.js'), workerCtx);
    },
    async fetch(path) {
      const m = /^search\/c-(\d+)\.json$/.exec(path);
      assert.ok(m, `Unexpected worker fetch: ${path}`);
      return { ok: true, status: 200, json: async () => searchChunks[Number(m[1])] };
    },
    postMessage(msg) {
      responses.push(msg);
    },
    onmessage: null,
  };
  workerSelf.self = workerSelf;
  const workerCtx = vm.createContext(workerSelf);
  vm.runInContext(read('public/open-chem-index/search-worker.js'), workerCtx);

  await workerSelf.onmessage({
    data: {
      type: 'init',
      domains: meta.domains,
      platforms: meta.platforms,
      chunkCount: meta.searchChunkCount,
      chunkSize: meta.searchChunkSize,
      knownFlagBit: meta.knownFlagBit,
    },
  });

  await workerSelf.onmessage({
    data: { type: 'search', id: 1, query: 'dft', domainBit: 0, platformBit: 0, mode: 'all', page: 1, size: 30 },
  });
  const res1 = responses.pop();
  const expectedDft = baseline('dft');
  assert.equal(res1.total, expectedDft.length);
  assert.deepEqual(
    Array.from(res1.indices, (idx) => allCanonicalRows[idx][I_NAME]),
    expectedDft.slice(0, 30).map((r) => r[I_NAME])
  );

  await workerSelf.onmessage({ data: { type: 'page', id: 2, page: 2, size: 30 } });
  const res2 = responses.pop();
  assert.equal(res2.page, 2);
  assert.deepEqual(
    Array.from(res2.indices, (idx) => allCanonicalRows[idx][I_NAME]),
    expectedDft.slice(30, 60).map((r) => r[I_NAME])
  );
});

test('public/open-chem-index/index.js debounces input, cancels stale timers, skips duplicate queries, and matches baseline page 1', async () => {
  const baseline = makeBaselineEngine();
  const app = await mountIndexJs();

  // Lazy load: default view must not fetch search chunks
  assert.equal(app.getFetchSearchCount(), 0);
  assert.equal(app.byId.get('entries').children.length, 30);

  // 22-keystroke typing of "dft molecular dynamics" at 30ms intervals -> only 1 debounced scan
  const phrase = 'dft molecular dynamics';
  assert.equal(phrase.length, 22);
  app.resetRenderCount();
  for (let i = 1; i <= phrase.length; i++) {
    app.byId.get('query').value = phrase.slice(0, i);
    app.byId.get('query').oninput();
    if (i < phrase.length) await app.advance(30);
  }
  assert.equal(app.getRenderCount(), 0, 'no scan should run before the 150ms debounce window elapses');
  assert.equal(app.pendingTimers(), 1);
  await app.advance(150);
  assert.equal(app.getFetchSearchCount(), meta.searchChunkCount);
  assert.equal(app.getRenderCount(), 1, '22 keystrokes should coalesce into a single render');
  const expectedPhrase = baseline(phrase);
  assert.deepEqual(app.renderedNames(), expectedPhrase.slice(0, 30).map((r) => r[I_NAME]));

  // Trailing spaces / no-op edits skip redundant scans
  app.resetRenderCount();
  app.byId.get('query').value = '  dft molecular dynamics   ';
  app.byId.get('query').oninput();
  await app.advance(150);
  assert.equal(app.getRenderCount(), 0, 'trailing/leading spaces should skip redundant scan');

  // Form submit cancels pending debounce timer immediately
  app.resetRenderCount();
  app.byId.get('query').value = 'pyscf';
  app.byId.get('query').oninput();
  assert.equal(app.pendingTimers(), 1);
  app.byId.get('filters').onsubmit({ preventDefault() {} });
  await app.advance(0);
  assert.equal(app.pendingTimers(), 0, 'submit must cancel pending debounce timer');
  assert.equal(app.getRenderCount(), 1);
  assert.deepEqual(app.renderedNames(), baseline('pyscf').slice(0, 30).map((r) => r[I_NAME]));

  // Advancing past 150ms must not trigger a second render
  await app.advance(200);
  assert.equal(app.getRenderCount(), 1);

  // Select change, view toggle, and reset each cancel pending debounce timers
  app.byId.get('query').value = 'Multiwfn';
  app.byId.get('query').oninput();
  assert.equal(app.pendingTimers(), 1);
  app.byId.get('platform').value = 'academic-web';
  app.byId.get('platform').onchange();
  await app.advance(0);
  assert.equal(app.pendingTimers(), 0, 'platform change must cancel debounce');
  assert.equal(app.renderedNames()[0], 'academic:Multiwfn');

  app.byId.get('query').value = '核磁';
  app.byId.get('query').oninput();
  assert.equal(app.pendingTimers(), 1);
  const knownBtn = app.byId.get('views').children.find((b) => b.dataset.view === 'known');
  knownBtn.onclick();
  await app.advance(0);
  assert.equal(app.pendingTimers(), 0, 'view toggle must cancel debounce');

  app.byId.get('query').value = 'zzzz-no-such-project';
  app.byId.get('query').oninput();
  assert.equal(app.pendingTimers(), 1);
  app.byId.get('reset').onclick();
  await app.advance(0);
  assert.equal(app.pendingTimers(), 0, 'reset must cancel debounce');
  assert.equal(app.byId.get('query').value, '');
  assert.equal(app.byId.get('entries').children.length, 30);

  // Verify page 1 equivalence for remaining benchmark queries via debounced input
  for (const q of ['d', 'df', 'dft', '核磁']) {
    app.byId.get('query').value = q;
    app.byId.get('query').oninput();
    await app.advance(150);
    assert.deepEqual(
      app.renderedNames(),
      baseline(q).slice(0, 30).map((r) => r[I_NAME]),
      `page 1 mismatch for ${JSON.stringify(q)}`
    );
  }
});

test('reset during the first search keeps the unfiltered catalogue after the index arrives', async () => {
  let release;
  const searchReady = new Promise(resolve => { release = resolve; });
  const app = await mountIndexJs(undefined, searchReady);
  const firstPage = app.renderedNames();
  const query = app.byId.get('query');
  query.value = 'pyscf';
  query.oninput();
  await app.advance(150);
  assert.equal(app.getFetchSearchCount(), meta.searchChunkCount);
  assert.equal(app.byId.get('loading').hidden, false);

  app.byId.get('reset').onclick();
  release();
  await app.advance(0);
  assert.equal(query.value, '');
  assert.equal(app.byId.get('loading').hidden, true);
  assert.deepEqual(app.renderedNames(), firstPage);
});

test('Benchmark: before-and-after cold, warm, and 22-keystroke timings', () => {
  const coldBase = makeBaselineEngine();
  const t0 = performance.now();
  const baseColdCount = coldBase('d').length;
  const baseColdMs = performance.now() - t0;

  const coldOpt = makeOptimizedEngine();
  const t1 = performance.now();
  const optColdCount = coldOpt('d').length;
  const optColdMs = performance.now() - t1;
  assert.equal(optColdCount, baseColdCount);

  // Ensure searchText is fully populated in both engines before warm measurements
  // (optimized engine skips rowSearch when a token like "d" matches via domain/platform bitmasks).
  coldBase('zzzz-warmup');
  coldOpt('zzzz-warmup');

  const warmQueries = ['d', 'df', 'dft', 'dft molecular dynamics', 'pyscf', 'Multiwfn', '核磁'];
  const warmRows = [];
  const RUNS = 3;
  for (const q of warmQueries) {
    let rb;
    const sb = performance.now();
    for (let k = 0; k < RUNS; k++) rb = coldBase(q);
    const tb = (performance.now() - sb) / RUNS;

    let ro;
    const so = performance.now();
    for (let k = 0; k < RUNS; k++) ro = coldOpt(q);
    const to = (performance.now() - so) / RUNS;

    assert.equal(ro.length, rb.length);
    warmRows.push({ q, matches: ro.length, beforeMs: tb, afterMs: to });
  }

  // 22-keystroke sequence: typing "dft molecular dynamics"
  const phrase = 'dft molecular dynamics';
  const s22b = performance.now();
  for (let i = 1; i <= phrase.length; i++) coldBase(phrase.slice(0, i));
  const base22Ms = performance.now() - s22b;

  // With 150ms debounce, only the final query runs
  const s22oDebounced = performance.now();
  coldOpt(phrase);
  const opt22DebouncedMs = performance.now() - s22oDebounced;

  // Also measure 22 warm optimized scans without debounce
  const s22oAll = performance.now();
  for (let i = 1; i <= phrase.length; i++) coldOpt(phrase.slice(0, i));
  const opt22AllMs = performance.now() - s22oAll;

  console.log('\nOpenChemIndex Search Benchmark (33,918 rows):');
  console.log(`  Cold apply("d"): before=${baseColdMs.toFixed(2)} ms, after=${optColdMs.toFixed(2)} ms (${(baseColdMs / optColdMs).toFixed(2)}x)`);
  for (const row of warmRows) {
    console.log(`  Warm apply(${JSON.stringify(row.q)}) [${row.matches}]: before=${row.beforeMs.toFixed(2)} ms, after=${row.afterMs.toFixed(2)} ms (${(row.beforeMs / Math.max(row.afterMs, 0.01)).toFixed(2)}x)`);
  }
  console.log(`  22-keystroke "dft molecular dynamics": before(22 scans)=${base22Ms.toFixed(2)} ms, after(debounced 1 scan)=${opt22DebouncedMs.toFixed(2)} ms (${(base22Ms / Math.max(opt22DebouncedMs, 0.01)).toFixed(1)}x), after(22 warm scans)=${opt22AllMs.toFixed(2)} ms (${(base22Ms / Math.max(opt22AllMs, 0.01)).toFixed(2)}x)`);
});
