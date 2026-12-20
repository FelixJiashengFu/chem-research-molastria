// Equivalence, debounce behavior, and benchmark tests for OpenChemIndex search optimizations.
//   node --test tools/openchemindex-search-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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

function loadSearchEngineApi() {
  const box = { window: {} };
  vm.runInNewContext(read('public/open-chem-index/search-engine.js'), box);
  return box.window.OpenChemSearchEngine;
}

const terms = loadTerms();
const searchEngineApi = loadSearchEngineApi();
const meta = JSON.parse(read('public/open-chem-index/catalog-meta.json'));
const facetsData = JSON.parse(read('public/open-chem-index/catalog-facets.json'));
const knownViewData = JSON.parse(read('public/open-chem-index/views/known.json'));
const newViewData = JSON.parse(read('public/open-chem-index/views/new.json'));
const searchNamesData = JSON.parse(read(`public/open-chem-index/${meta.searchIndex.namesPath}`));
const searchChunks = Array.from({ length: meta.searchChunkCount }, (_, i) =>
  JSON.parse(read(`public/open-chem-index/search/c-${String(i).padStart(2, '0')}.json`))
);
const indexBucketCache = new Map();
function readIndexBucket(idx) {
  let data = indexBucketCache.get(idx);
  if (!data) {
    const pad = meta.searchIndex.bucketPad || 3;
    const prefix = meta.searchIndex.bucketPrefix || 'search/i-';
    data = JSON.parse(read(`public/open-chem-index/${prefix}${String(idx).padStart(pad, '0')}.json`));
    indexBucketCache.set(idx, data);
  }
  return data;
}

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

// Sharded inverted index + view + facet engine (mirrors public/open-chem-index/index.js & search-worker.js)
function makeOptimizedEngine() {
  const fetched = [];
  const engine = searchEngineApi.createSearchEngine({
    terms,
    domains: meta.domains,
    platforms: meta.platforms,
    chunkCount: meta.searchChunkCount,
    chunkSize: meta.searchChunkSize,
    knownFlagBit: meta.knownFlagBit,
    searchIndex: meta.searchIndex,
    async fetchJson(path) {
      fetched.push(path);
      if (path === 'catalog-facets.json') return facetsData;
      if (path === meta.searchIndex.namesPath) return searchNamesData;
      const bucketMatch = /^search\/i-(\d+)\.json$/.exec(path);
      if (bucketMatch) return readIndexBucket(Number(bucketMatch[1]));
      const chunkMatch = /^search\/c-(\d+)\.json$/.exec(path);
      if (chunkMatch) return searchChunks[Number(chunkMatch[1])];
      throw new Error(`Unexpected fetchJson: ${path}`);
    },
  });

  async function run(rawQuery, { domain = '', platform = '', mode = 'all' } = {}) {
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

    const indices = await engine.search({ query, domainBit, platformBit, mode });
    return Array.from(indices, (idx) => allCanonicalRows[idx]);
  }
  run.getFetched = () => [...fetched];
  return run;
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
      remove() {},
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
  const loadedScripts = [];
  let renderCount = 0;
  const entriesEl = byId.get('entries');
  const origReplace = entriesEl.replaceChildren.bind(entriesEl);
  entriesEl.replaceChildren = (...nodes) => {
    renderCount += 1;
    return origReplace(...nodes);
  };

  const headEl = makeEl('head');
  let ctx = null;
  headEl.append = (...nodes) => {
    for (const node of nodes) {
      headEl.children.push(node);
      if (node.tagName === 'SCRIPT' && node.src === 'search-engine.js') {
        loadedScripts.push(node.src);
        queueMicrotask(() => {
          vm.runInContext(read('public/open-chem-index/search-engine.js'), ctx);
          node.onload?.();
        });
      }
    }
  };

  const sandbox = {
    window: { MolAstriaTerms: terms },
    document: {
      documentElement: { lang: 'zh-CN' },
      head: headEl,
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
      if (path === meta.searchIndex.namesPath) {
        await searchReady;
        return { ok: true, status: 200, json: async () => searchNamesData };
      }
      const bucketMatch = /^search\/i-(\d+)\.json$/.exec(path);
      if (bucketMatch) {
        await searchReady;
        const idx = Number(bucketMatch[1]);
        return { ok: true, status: 200, json: async () => readIndexBucket(idx) };
      }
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
  ctx = vm.createContext(sandbox);
  vm.runInContext(read('public/open-chem-index/index.js'), ctx);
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
    getLoadedScripts: () => [...loadedScripts],
    getFetchSearchCount: () => fetchedPaths.filter((p) => p.startsWith('search/c-')).length,
    getFetchIndexBucketCount: () => fetchedPaths.filter((p) => p.startsWith('search/i-')).length,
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

test('catalog-meta.json searchIndex.termsHash matches public/search-terms.js GROUPS', () => {
  assert.ok(meta.searchIndex, 'catalog-meta.json must include searchIndex manifest');
  assert.equal(meta.searchIndex.version, 1);
  assert.equal(meta.searchIndex.encoding, 'delta');
  assert.equal(meta.searchIndex.hash, 'fnv1a-32');
  const expectedHash = createHash('sha256')
    .update(JSON.stringify(terms.groups), 'utf8')
    .digest('hex')
    .slice(0, 16);
  assert.equal(meta.searchIndex.termsHash, expectedHash);
});

test('OpenChemIndex sharded inverted index search produces identical match sets and ordering across all rows', async () => {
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
    ['nmr', {}],
    ['molecular dynamics', {}],
    ['核磁共振', {}],
    ['yscf', {}],
    ['psi4', { domain: 'quantum-chemistry', platform: 'github', mode: 'known' }],
    ['dft', { domain: 'quantum-chemistry', platform: 'github', mode: 'all' }],
    ['', { mode: 'new' }],
    ['', { domain: 'spectroscopy-analytical', platform: 'academic-web' }],
  ];

  for (const [q, opts] of queries) {
    const expected = baseline(q, opts);
    const actual = await optimized(q, opts);
    assert.equal(actual.length, expected.length, `count mismatch for query=${JSON.stringify(q)}`);
    for (let i = 0; i < expected.length; i++) {
      assert.deepEqual(actual[i], expected[i], `row ${i} mismatch for query=${JSON.stringify(q)}`);
    }
  }
});

test('known/new views and non-text facet filters never fetch search index or search/c-*.json chunks', async () => {
  const baseline = makeBaselineEngine();
  const app = await mountIndexJs();
  assert.equal(app.getFetchSearchCount(), 0);
  assert.equal(app.getFetchIndexBucketCount(), 0);
  assert.equal(app.getFetchedPaths().includes(meta.searchIndex.namesPath), false);
  assert.deepEqual(app.getLoadedScripts(), []);

  const knownBtn = app.byId.get('views').children.find((b) => b.dataset.view === 'known');
  knownBtn.onclick();
  await app.advance(0);
  assert.equal(app.getFetchSearchCount(), 0);
  assert.equal(app.getFetchIndexBucketCount(), 0);
  assert.equal(app.getFetchedPaths().includes('views/known.json'), true);
  assert.deepEqual(app.renderedNames(), baseline('', { mode: 'known' }).slice(0, 30).map((r) => r[I_NAME]));

  app.byId.get('query').value = 'psi4';
  app.byId.get('domain').value = 'quantum-chemistry';
  app.byId.get('platform').value = 'github';
  app.byId.get('filters').onsubmit({ preventDefault() {} });
  await app.advance(0);
  assert.equal(app.getFetchSearchCount(), 0, 'text search within known view must not fetch full-catalog chunks');
  assert.equal(app.getFetchIndexBucketCount(), 0, 'text search within known view must not fetch search index buckets');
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
  assert.equal(app.getFetchIndexBucketCount(), 0);
  assert.equal(app.getFetchedPaths().includes('views/new.json'), true);
  assert.deepEqual(app.renderedNames(), baseline('', { mode: 'new' }).slice(0, 30).map((r) => r[I_NAME]));

  app.byId.get('reset').onclick();
  await app.advance(0);
  app.byId.get('domain').value = 'spectroscopy-analytical';
  app.byId.get('platform').value = 'academic-web';
  app.byId.get('domain').onchange();
  await app.advance(0);
  assert.equal(app.getFetchSearchCount(), 0, 'facet-only filter must not fetch search chunks');
  assert.equal(app.getFetchIndexBucketCount(), 0, 'facet-only filter must not fetch search index buckets');
  assert.deepEqual(app.getLoadedScripts(), [], 'non-fallback flows must not load search-engine.js');
  assert.equal(app.getFetchedPaths().includes('catalog-facets.json'), true);
  assert.deepEqual(
    app.renderedNames(),
    baseline('', { domain: 'spectroscopy-analytical', platform: 'academic-web' }).slice(0, 30).map((r) => r[I_NAME])
  );
});

test('public/open-chem-index/search-worker.js uses sharded index without downloading search/c-*.json for pyscf and dft', async () => {
  const baseline = makeBaselineEngine();
  const responses = [];
  const workerFetched = [];
  const workerSelf = {
    importScripts(...rels) {
      for (const rel of rels) {
        if (rel === '../search-terms.js') vm.runInContext(read('public/search-terms.js'), workerCtx);
        else if (rel === 'search-engine.js') vm.runInContext(read('public/open-chem-index/search-engine.js'), workerCtx);
        else throw new Error(`Unexpected importScripts: ${rel}`);
      }
    },
    async fetch(path) {
      workerFetched.push(path);
      if (path === 'catalog-facets.json') return { ok: true, status: 200, json: async () => facetsData };
      if (path === meta.searchIndex.namesPath) return { ok: true, status: 200, json: async () => searchNamesData };
      const bm = /^search\/i-(\d+)\.json$/.exec(path);
      if (bm) return { ok: true, status: 200, json: async () => readIndexBucket(Number(bm[1])) };
      const cm = /^search\/c-(\d+)\.json$/.exec(path);
      if (cm) return { ok: true, status: 200, json: async () => searchChunks[Number(cm[1])] };
      throw new Error(`Unexpected worker fetch: ${path}`);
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
      searchIndex: meta.searchIndex,
    },
  });

  await workerSelf.onmessage({
    data: { type: 'search', id: 1, query: 'pyscf', domainBit: 0, platformBit: 0, mode: 'all', page: 1, size: 30 },
  });
  const resPyscf = responses.pop();
  const expectedPyscf = baseline('pyscf');
  assert.equal(resPyscf.total, expectedPyscf.length);
  assert.deepEqual(
    Array.from(resPyscf.indices, (idx) => allCanonicalRows[idx][I_NAME]),
    expectedPyscf.slice(0, 30).map((r) => r[I_NAME])
  );
  assert.equal(workerFetched.filter((p) => p.startsWith('search/c-')).length, 0, 'pyscf must never fetch search/c-*.json');
  assert.equal(workerFetched.filter((p) => p.startsWith('search/i-')).length, 1, 'pyscf must fetch exactly 1 index bucket');

  await workerSelf.onmessage({
    data: { type: 'search', id: 2, query: 'dft', domainBit: 0, platformBit: 0, mode: 'all', page: 1, size: 30 },
  });
  const res1 = responses.pop();
  const expectedDft = baseline('dft');
  assert.equal(res1.total, expectedDft.length);
  assert.deepEqual(
    Array.from(res1.indices, (idx) => allCanonicalRows[idx][I_NAME]),
    expectedDft.slice(0, 30).map((r) => r[I_NAME])
  );
  assert.equal(workerFetched.filter((p) => p.startsWith('search/c-')).length, 0, 'dft must never fetch search/c-*.json');
  assert.ok(workerFetched.filter((p) => p.startsWith('search/i-')).length <= 2);

  await workerSelf.onmessage({ data: { type: 'page', id: 3, page: 2, size: 30 } });
  const res2 = responses.pop();
  assert.equal(res2.page, 2);
  assert.deepEqual(
    Array.from(res2.indices, (idx) => allCanonicalRows[idx][I_NAME]),
    expectedDft.slice(30, 60).map((r) => r[I_NAME])
  );
});

test('public/open-chem-index/index.js debounces input, cancels stale timers, uses sharded index on main thread, and matches baseline page 1', async () => {
  const baseline = makeBaselineEngine();
  const app = await mountIndexJs();

  // Lazy load: default view must not fetch search chunks, index buckets, or search-engine.js
  assert.equal(app.getFetchSearchCount(), 0);
  assert.equal(app.getFetchIndexBucketCount(), 0);
  assert.deepEqual(app.getLoadedScripts(), []);
  assert.equal(app.byId.get('entries').children.length, 30);

  // 22-keystroke typing of "dft molecular dynamics" at 30ms intervals -> only 1 debounced indexed search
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
  assert.deepEqual(app.getLoadedScripts(), ['search-engine.js'], 'main-thread fallback should lazy-load search-engine.js once');
  assert.equal(app.getFetchSearchCount(), 0, 'indexed query must not download search/c-*.json chunks');
  assert.ok(app.getFetchIndexBucketCount() >= 1 && app.getFetchIndexBucketCount() <= 2);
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
  assert.equal(app.getFetchSearchCount(), 0, 'pyscf must never fetch search/c-*.json chunks');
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
  assert.equal(app.getFetchSearchCount(), 0, 'Multiwfn must never fetch search/c-*.json chunks');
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
  for (const q of ['dft', '核磁', 'd', 'df']) {
    app.byId.get('query').value = q;
    app.byId.get('query').oninput();
    await app.advance(150);
    assert.deepEqual(
      app.renderedNames(),
      baseline(q).slice(0, 30).map((r) => r[I_NAME]),
      `page 1 mismatch for ${JSON.stringify(q)}`
    );
  }
  assert.deepEqual(app.getLoadedScripts(), ['search-engine.js']);
});

test('reset or new query while index buckets are in flight discards stale responses and keeps UI consistent', async () => {
  const baseline = makeBaselineEngine();
  let release;
  const searchReady = new Promise((resolve) => { release = resolve; });
  const app = await mountIndexJs(undefined, searchReady);
  const firstPage = app.renderedNames();
  const query = app.byId.get('query');

  query.value = 'pyscf';
  query.oninput();
  await app.advance(150);
  assert.equal(app.getFetchSearchCount(), 0, 'pyscf must not fetch search/c-*.json chunks');
  assert.equal(app.getFetchIndexBucketCount(), 1, 'pyscf must request 1 index bucket');
  assert.equal(app.byId.get('loading').hidden, false);

  app.byId.get('reset').onclick();
  release();
  await app.advance(0);
  assert.equal(query.value, '');
  assert.equal(app.byId.get('loading').hidden, true);
  assert.deepEqual(app.renderedNames(), firstPage);

  // Now test typing a new query while buckets for the previous query are still in flight
  let release2;
  const searchReady2 = new Promise((resolve) => { release2 = resolve; });
  const app2 = await mountIndexJs(undefined, searchReady2);
  app2.byId.get('query').value = 'pyscf';
  app2.byId.get('query').oninput();
  await app2.advance(150);
  assert.equal(app2.byId.get('loading').hidden, false);

  app2.byId.get('query').value = 'dft';
  app2.byId.get('filters').onsubmit({ preventDefault() {} });
  release2();
  await app2.advance(0);
  assert.equal(app2.byId.get('loading').hidden, true);
  assert.deepEqual(app2.renderedNames(), baseline('dft').slice(0, 30).map((r) => r[I_NAME]));
});

test('Benchmark: before-and-after transfer bytes, JSON.parse time, and warm query runtime', async () => {
  // 1. Transfer bytes & initial JSON.parse comparison for first query ("pyscf")
  const chunkRaws = Array.from({ length: meta.searchChunkCount }, (_, i) =>
    read(`public/open-chem-index/search/c-${String(i).padStart(2, '0')}.json`)
  );
  const baselineTransferBytes = chunkRaws.reduce((sum, s) => sum + Buffer.byteLength(s, 'utf8'), 0);
  const tParseBase0 = performance.now();
  for (const raw of chunkRaws) JSON.parse(raw);
  const baselineParseMs = performance.now() - tParseBase0;

  const pyscfBucket = searchEngineApi.hashBucket('w:pyscf', meta.searchIndex.bucketCount);
  const pad = meta.searchIndex.bucketPad || 3;
  const pyscfFiles = [
    read('public/open-chem-index/catalog-facets.json'),
    read(`public/open-chem-index/${meta.searchIndex.namesPath}`),
    read(`public/open-chem-index/${meta.searchIndex.bucketPrefix}${String(pyscfBucket).padStart(pad, '0')}.json`),
  ];
  const indexedTransferBytes = pyscfFiles.reduce((sum, s) => sum + Buffer.byteLength(s, 'utf8'), 0);
  const tParseIdx0 = performance.now();
  for (const raw of pyscfFiles) JSON.parse(raw);
  const indexedParseMs = performance.now() - tParseIdx0;

  assert.ok(indexedTransferBytes < baselineTransferBytes * 0.25,
    `expected indexed transfer (${indexedTransferBytes}) < 25% of baseline (${baselineTransferBytes})`);

  // 2. Warm query runtime comparison
  const coldBase = makeBaselineEngine();
  const coldOpt = makeOptimizedEngine();

  // Warm both engines
  coldBase('zzzz-warmup');
  for (const q of ['pyscf', 'dft', 'nmr', 'molecular dynamics', 'dft molecular dynamics', 'Multiwfn', '核磁', 'd', 'df']) {
    await coldOpt(q);
  }

  const warmQueries = ['pyscf', 'dft', 'nmr', 'molecular dynamics', 'dft molecular dynamics', 'Multiwfn', '核磁', 'd', 'df'];
  const warmRows = [];
  const RUNS = 5;
  for (const q of warmQueries) {
    let rb;
    const sb = performance.now();
    for (let k = 0; k < RUNS; k++) rb = coldBase(q);
    const tb = (performance.now() - sb) / RUNS;

    let ro;
    const so = performance.now();
    for (let k = 0; k < RUNS; k++) ro = await coldOpt(q);
    const to = (performance.now() - so) / RUNS;

    assert.equal(ro.length, rb.length);
    warmRows.push({ q, matches: ro.length, beforeMs: tb, afterMs: to });
  }

  console.log(`\nOpenChemIndex Sharded Index Benchmark (${meta.totalRows.toLocaleString()} rows):`);
  console.log(`  First query ("pyscf") transfer: before=${(baselineTransferBytes / 1e6).toFixed(2)} MB, after=${(indexedTransferBytes / 1e6).toFixed(2)} MB (${((1 - indexedTransferBytes / baselineTransferBytes) * 100).toFixed(1)}% reduction)`);
  console.log(`  First query ("pyscf") JSON.parse: before=${baselineParseMs.toFixed(2)} ms, after=${indexedParseMs.toFixed(2)} ms (${(baselineParseMs / Math.max(indexedParseMs, 0.01)).toFixed(1)}x)`);
  for (const row of warmRows) {
    console.log(`  Warm apply(${JSON.stringify(row.q)}) [${row.matches}]: before=${row.beforeMs.toFixed(2)} ms, after=${row.afterMs.toFixed(2)} ms (${(row.beforeMs / Math.max(row.afterMs, 0.01)).toFixed(1)}x)`);
  }
});
