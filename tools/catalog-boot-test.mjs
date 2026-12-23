// Regression tests for the homepage catalog bootstrap split and lazy web-search indexing.
//   node --test tools/catalog-boot-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');

test('public/index.html loads catalog-boot.js after navigation and does not eagerly load merged-data.js', () => {
  const html = read('public/index.html');
  assert.doesNotMatch(html, /<script[^>]+src="merged-data\.js"/i, 'index.html must not eagerly load merged-data.js');
  const navIdx = html.indexOf('<script src="shared-nav.js" defer></script>');
  const contentsIdx = html.indexOf('<script src="home-contents.js" defer></script>');
  const bootIdx = html.indexOf('<script src="catalog-boot.js" defer></script>');
  assert.ok(navIdx > 0, 'shared-nav.js script tag present');
  assert.ok(contentsIdx > navIdx, 'home-contents.js follows shared-nav.js');
  assert.ok(bootIdx > contentsIdx, 'catalog-boot.js follows shared-nav.js and home-contents.js');
});

test('public/catalog-boot.js stays under 30 KB and matches the first 24 default-sorted rows of merged-data.json', () => {
  const bootPath = new URL('public/catalog-boot.js', root);
  const size = statSync(bootPath).size;
  assert.ok(size > 0 && size <= 30_000, `catalog-boot.js size ${size} bytes must be <= 30,000 bytes`);

  const box = { window: {} };
  vm.runInNewContext(read('public/catalog-boot.js'), box);
  assert.ok(box.window.CHEMRESEARCH_BOOT && typeof box.window.CHEMRESEARCH_BOOT === 'object', 'window.CHEMRESEARCH_BOOT defined');
  const boot = structuredClone(box.window.CHEMRESEARCH_BOOT);

  const merged = JSON.parse(read('public/merged-data.json'));
  assert.equal(boot.generatedAt, merged.generatedAt);
  assert.deepEqual(boot.stats, merged.stats);
  assert.deepEqual(
    boot.sources,
    merged.sources.map((s) => ({ id: s.id, name: s.name, itemCount: s.itemCount }))
  );

  const expectedTypes = [];
  const expectedTypeCounts = {};
  for (const item of merged.items) {
    if (!(item.type in expectedTypeCounts)) {
      expectedTypes.push(item.type);
      expectedTypeCounts[item.type] = 0;
    }
    expectedTypeCounts[item.type] += 1;
  }
  assert.deepEqual(boot.types, expectedTypes);
  assert.deepEqual(boot.typeCounts, expectedTypeCounts);

  const defaultSorted = [...merged.items].sort(
    (a, b) => Number((b.origins || []).includes('atlas')) - Number((a.origins || []).includes('atlas'))
  );
  const expectedInitial = defaultSorted.slice(0, 24).map((item) => {
    const atlasRecords = item.atlasRecords || [];
    const row = {
      id: item.id,
      title: item.title,
      excerpt: item.excerpt || atlasRecords[0]?.description || '',
      url: item.url,
      type: item.type,
      sourceIds: item.sourceIds || [],
      origins: item.origins || [],
    };
    if (item.mirror) row.mirror = true;
    if (item.date) row.date = item.date;
    if (item.category) row.category = item.category;
    const atlasNumbers = atlasRecords.map((r) => r.number).filter((n) => n !== undefined);
    if (atlasNumbers.length) row.atlasNumbers = atlasNumbers;
    return row;
  });

  assert.equal(boot.initialItems.length, 24);
  assert.deepEqual(boot.initialItems, expectedInitial);
});

test('MolAstriaWebSearch.mount() defers catalogIndex() until the first web search runs', async () => {
  let indexCalls = 0;
  let lastIndexed = null;
  let catalogList = [{ id: 'a1', url: 'https://github.com/pyscf/pyscf' }];

  const makeEl = () => ({
    innerHTML: '',
    textContent: '',
    hidden: false,
    checked: true,
    dataset: {},
    setAttribute() {},
    addEventListener() {},
  });
  const nodes = {
    '.wr-toggle input': makeEl(),
    '.wr-pro': makeEl(),
    '.wr-list': makeEl(),
    '.wr-status': makeEl(),
    '.wr-more': makeEl(),
    '.wr-links': makeEl(),
  };
  const box = {
    innerHTML: '',
    hidden: true,
    setAttribute() {},
    addEventListener() {},
    querySelector: (sel) => nodes[sel] || makeEl(),
  };

  const sandbox = {
    window: {
      MolAstriaWeb: {
        SOURCES: {
          openalex: { name: 'OpenAlex', home: () => 'https://openalex.org' },
          wikipedia: { name: 'Wikipedia', home: () => 'https://en.wikipedia.org' },
          pubchem: { name: 'PubChem', home: () => 'https://pubchem.ncbi.nlm.nih.gov' },
          github: { name: 'GitHub', home: () => 'https://github.com' },
        },
        catalogIndex(items) {
          indexCalls += 1;
          lastIndexed = items;
          return new Map((items || []).map((i) => [i.url, i]));
        },
        plan: (raw) => ({ raw, english: raw, zh: '', tokens: [raw.toLowerCase()], compound: '' }),
        urls: () => [['github', 'https://api.github.com/search/repositories?q=pyscf']],
        parse: () => [{ source: 'github', kind: '开源仓库', title: 'pyscf/pyscf', url: 'https://github.com/pyscf/pyscf', signal: 2, pos: 0 }],
        rank: (results, _plan, { index }) => results.map((r) => ({ ...r, catalog: index.get(r.url) || null })),
        bridge: () => '',
        withEnglish: (p) => p,
      },
    },
    document: { addEventListener() {} },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    fetch: async () => ({ ok: true, status: 200, text: async () => '{}' }),
    AbortController,
    URL,
    setTimeout,
    clearTimeout,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('public/websearch/web.js'), sandbox);

  const mounted = sandbox.window.MolAstriaWebSearch.mount(box, { catalog: () => catalogList });
  assert.equal(indexCalls, 0, 'catalogIndex must not run during mount()');

  mounted.update('', 2660);
  assert.equal(indexCalls, 0, 'catalogIndex must not run on empty query');

  mounted.update('pyscf', 5, { now: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(indexCalls, 1, 'catalogIndex runs on first real web search');
  assert.equal(lastIndexed, catalogList);

  // Re-running with the same catalog reference reuses the index.
  mounted.update('orca', 5, { now: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(indexCalls, 1, 'catalogIndex is cached while catalog reference is unchanged');

  // Updating the catalog reference rebuilds the index on the next search.
  catalogList = [...catalogList, { id: 'a2', url: 'https://github.com/orca/orca' }];
  mounted.update('xtb', 5, { now: true });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(indexCalls, 2, 'catalogIndex rebuilds when catalog provider returns a new list');
  assert.equal(lastIndexed, catalogList);
});

test('tools/bundle-single.ts strips catalog-boot.js alongside merged-data.js', () => {
  const src = read('tools/bundle-single.ts');
  assert.match(src, /DATA_FILES\s*=\s*new Set\(\[[^\]]*"catalog-boot\.js"/);
  assert.match(src, /DATA_FILES\s*=\s*new Set\(\[[^\]]*"merged-data\.js"/);
});

test('public/index.html defines #catalog-state with retry and reset controls', () => {
  const html = read('public/index.html');
  assert.match(html, /id="catalog-state"[^>]*class="[^"]*catalog-state[^"]*"/);
  assert.match(html, /id="catalog-retry"/);
  assert.match(html, /id="catalog-reset"/);
});

test('i18n/en.json and public/i18n/en.js include English translations for all catalog bootstrap states', () => {
  const enJson = JSON.parse(read('i18n/en.json'));
  const box = { window: {} };
  vm.runInNewContext(read('public/i18n/en.js'), box);
  const enDict = box.window.CHEMHUB_I18N_EN;
  const requiredKeys = [
    '收藏夹里有 0 条资源',
    '正在载入完整目录…',
    '正在载入完整目录，稍候片刻即可显示筛选结果。',
    '未能载入完整目录。',
    '未能载入完整目录',
    '请检查网络连接或本地文件后重试。',
    '未能载入完整目录，请重试',
    '重新载入',
    '返回初始 24 条资源',
    '正在载入详情…',
  ];
  for (const key of requiredKeys) {
    assert.ok(typeof enJson[key] === 'string' && enJson[key].trim().length > 0, `i18n/en.json missing ${key}`);
    assert.equal(enDict[key], enJson[key], `public/i18n/en.js out of sync for ${key}`);
    assert.doesNotMatch(enDict[key], /[\u3400-\u9fff]/, `English translation for ${key} must not contain Chinese`);
  }
});

test('public/app.js bootstrap state machine handles pre-hydration saved counts, pending/failed search, retry, reset, and detail busy state', async () => {
  const bootBox = { window: {} };
  vm.runInNewContext(read('public/catalog-boot.js'), bootBox);
  const boot = structuredClone(bootBox.window.CHEMRESEARCH_BOOT);
  const firstBootItem = boot.initialItems[0];
  const bootAtlasNum = firstBootItem.atlasNumbers?.[0];

  const makeEl = (id = '', extra = {}) => {
    const attrs = new Map();
    const listeners = new Map();
    const classes = new Set();
    return {
      id,
      tagName: extra.tagName || 'DIV',
      value: extra.value ?? '',
      hidden: Boolean(extra.hidden),
      disabled: false,
      innerHTML: '',
      textContent: '',
      href: '',
      dataset: { ...(extra.dataset || {}) },
      options: extra.options || [],
      onclick: null,
      isConnected: true,
      classList: {
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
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
      matches: (sel) => sel === '[data-detail]' && Boolean(extra.dataset?.detail),
      closest: () => null,
      focus() {},
      scrollIntoView() {},
      showModal() { this.open = true; },
      close() { this.open = false; },
      append() {},
      ...extra,
    };
  };

  const elements = new Map([
    ['result-count', makeEl('result-count')],
    ['saved-count', makeEl('saved-count')],
    ['fav-count', makeEl('fav-count')],
    ['fav-open', makeEl('fav-open', { dataset: { count: '0' } })],
    ['results', makeEl('results')],
    ['catalog', makeEl('catalog')],
    ['catalog-state', makeEl('catalog-state', { hidden: true })],
    ['catalog-state-title', makeEl('catalog-state-title')],
    ['catalog-state-desc', makeEl('catalog-state-desc')],
    ['catalog-state-actions', makeEl('catalog-state-actions', { hidden: true })],
    ['catalog-retry', makeEl('catalog-retry', { tagName: 'BUTTON' })],
    ['catalog-reset', makeEl('catalog-reset', { tagName: 'BUTTON' })],
    ['empty', makeEl('empty', { hidden: true })],
    ['empty-saved', makeEl('empty-saved', { hidden: true })],
    ['search-next', makeEl('search-next', { hidden: true })],
    ['next-network', makeEl('next-network')],
    ['next-radar', makeEl('next-radar')],
    ['more', makeEl('more')],
    ['page-count', makeEl('page-count')],
    ['search', makeEl('search', { tagName: 'INPUT' })],
    ['collection', makeEl('collection', { tagName: 'SELECT', options: [{ value: '' }, { value: 'saved' }] })],
    ['source', makeEl('source', { tagName: 'SELECT', options: [{ value: '' }] })],
    ['type', makeEl('type', { tagName: 'SELECT', options: [{ value: '' }] })],
    ['sort', makeEl('sort', { tagName: 'SELECT', options: [{ value: 'relevance' }, { value: 'date' }] })],
    ['software-query', makeEl('software-query')],
    ['network-query', makeEl('network-query')],
    ['reset', makeEl('reset', { tagName: 'BUTTON' })],
    ['empty-reset', makeEl('empty-reset', { tagName: 'BUTTON' })],
    ['saved-browse', makeEl('saved-browse', { tagName: 'BUTTON' })],
    ['next-ai', makeEl('next-ai', { tagName: 'BUTTON' })],
    ['export', makeEl('export', { tagName: 'BUTTON' })],
    ['details', makeEl('details', { tagName: 'DIALOG' })],
    ['detail-body', makeEl('detail-body')],
    ['close-details', makeEl('close-details', { tagName: 'BUTTON' })],
    ['toast', makeEl('toast')],
    ['stat-total', makeEl('stat-total')],
    ['snapshot-date', makeEl('snapshot-date')],
    ['stat-atlas', makeEl('stat-atlas')],
    ['stat-hub', makeEl('stat-hub')],
    ['merge-note', makeEl('merge-note')],
  ]);

  const scripts = [];
  const docListeners = new Map();
  const detailBtn = makeEl('', { tagName: 'BUTTON', dataset: { detail: firstBootItem.id } });
  const storage = new Map([
    ['chemresearch-saved', JSON.stringify(['non-boot-item-id', firstBootItem.id])],
    ['chemdb-atlas-saved', JSON.stringify(bootAtlasNum != null ? [bootAtlasNum] : [])],
  ]);

  const sandbox = {
    URL,
    URLSearchParams,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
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
      documentElement: { lang: 'zh-CN' },
      activeElement: null,
      head: { append: (el) => scripts.push(el) },
      getElementById: (id) => elements.get(id) || null,
      createElement: (tag) => ({ tagName: tag.toUpperCase(), remove() {} }),
      querySelector: () => null,
      querySelectorAll: (sel) => (sel === '[data-detail]' ? [detailBtn] : []),
      addEventListener: (type, fn) => {
        if (!docListeners.has(type)) docListeners.set(type, []);
        docListeners.get(type).push(fn);
      },
    },
    window: {
      CHEMRESEARCH_BOOT: boot,
      addEventListener() {},
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('public/app.js'), sandbox);

  // 1. Pre-hydration savedN counts non-boot saved ID + deduplicates boot item's atlas number (= 2, not 3).
  assert.equal(elements.get('fav-count').textContent, '2');
  assert.equal(elements.get('saved-count').textContent, '收藏 2');
  // Background load was started because saved.size > 0.
  assert.equal(scripts.length, 1);

  // 2. Clicking [data-detail] while merged-data.js is pending disables the button and sets aria-busy="true".
  for (const fn of docListeners.get('click') || []) {
    fn({ target: { closest: (sel) => (sel === '[data-detail]' ? detailBtn : null) } });
  }
  assert.equal(detailBtn.disabled, true);
  assert.equal(detailBtn.getAttribute('aria-busy'), 'true');
  assert.equal(detailBtn.textContent, '正在载入详情…');

  // 3. Searching while merged-data.js is still pending clears #results and shows loading #catalog-state.
  elements.get('search').value = 'Gaussian';
  elements.get('search').dispatch('keydown', { key: 'Enter' });
  assert.equal(elements.get('results').innerHTML, '');
  assert.equal(elements.get('catalog-state').hidden, false);
  assert.equal(elements.get('catalog-state').getAttribute('aria-busy'), 'true');
  assert.equal(elements.get('catalog-state-actions').hidden, true);

  // 4. Failing the pending merged-data.js request resets the detail button, shows error toast, and renders retry UI.
  scripts[0].onerror();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(detailBtn.disabled, false);
  assert.equal(detailBtn.getAttribute('aria-busy'), null);
  assert.equal(elements.get('toast').textContent, '未能载入完整目录，请重试');
  assert.equal(elements.get('results').innerHTML, '');
  assert.equal(elements.get('catalog-state').hidden, false);
  assert.equal(elements.get('catalog-state').getAttribute('aria-busy'), null);
  assert.equal(elements.get('catalog-state-title').textContent, '未能载入完整目录');
  assert.equal(elements.get('catalog-state-actions').hidden, false);

  // 5. Clicking #catalog-retry immediately switches back to loading and recovers when merged-data.js succeeds.
  elements.get('catalog-retry').onclick();
  assert.equal(scripts.length, 2);
  assert.equal(elements.get('catalog-state').getAttribute('aria-busy'), 'true');
  assert.equal(elements.get('catalog-state-actions').hidden, true);

  sandbox.window.CHEMRESEARCH_DATA = {
    generatedAt: boot.generatedAt,
    stats: boot.stats,
    sources: boot.sources,
    items: [
      ...boot.initialItems,
      {
        id: 'non-boot-item-id',
        title: 'Gaussian 16 Manual',
        excerpt: 'Quantum chemistry package',
        url: 'https://gaussian.com/',
        type: 'software',
        sourceIds: [boot.sources[0].id],
        origins: ['hub'],
      },
    ],
  };
  scripts[1].onload();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(elements.get('catalog-state').hidden, true);
  assert.match(elements.get('results').innerHTML, /Gaussian 16 Manual/);
  assert.equal(elements.get('fav-count').textContent, '2');
});

test('public/app.js rowHTML marks empty and whitespace-only excerpts with excerpt-empty while keeping real excerpts plain', () => {
  const makeEl = (id = '', extra = {}) => ({
    id,
    tagName: extra.tagName || 'DIV',
    value: extra.value ?? '',
    hidden: Boolean(extra.hidden),
    disabled: false,
    innerHTML: '',
    textContent: '',
    href: '',
    dataset: { ...(extra.dataset || {}) },
    options: extra.options || [],
    onclick: null,
    isConnected: true,
    classList: { add() {}, remove() {}, contains: () => false },
    setAttribute() {},
    getAttribute: () => null,
    removeAttribute() {},
    hasAttribute: () => false,
    addEventListener() {},
    matches: () => false,
    closest: () => null,
    focus() {},
    scrollIntoView() {},
    showModal() {},
    close() {},
    append() {},
    ...extra,
  });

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
  elements.get('sort').options = [{ value: 'relevance' }];
  elements.get('sort').value = 'relevance';
  const data = {
    generatedAt: '2026-01-01',
    stats: { uniqueEntries: 5, atlasEntries: 2, hubEntries: 3, duplicates: 0 },
    sources: [{ id: 'src1', name: 'Source 1', itemCount: 5 }],
    types: ['software'],
    typeCounts: { software: 5 },
    items: [
      { id: 'r1', title: 'Item Real', excerpt: '真实爬取摘要', url: 'https://example.org/1', type: 'software', sourceIds: ['src1'], origins: ['hub'] },
      { id: 'r2', title: 'Item Atlas', excerpt: '', atlasRecords: [{ description: 'Atlas 原始说明' }], url: 'https://example.org/2', type: 'software', sourceIds: ['src1'], origins: ['atlas'] },
      { id: 'r3', title: 'Item Empty', excerpt: '', url: 'https://example.org/3', type: 'software', sourceIds: ['src1'], origins: ['hub'] },
      { id: 'r4', title: 'Item Spaces', excerpt: '   \n\t  ', url: 'https://example.org/4', type: 'software', sourceIds: ['src1'], origins: ['hub'] },
      { id: 'r5', title: 'Item SpaceAtlas', excerpt: '   ', atlasRecords: [{ description: 'Atlas fallback' }], url: 'https://example.org/5', type: 'software', sourceIds: ['src1'], origins: ['atlas'] },
    ],
  };

  const sandbox = {
    URL,
    URLSearchParams,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    setTimeout,
    clearTimeout,
    dispatchEvent() {},
    addEventListener() {},
    location: { search: '', pathname: '/', hash: '' },
    history: { state: null, replaceState() {} },
    localStorage: { getItem: () => null, setItem() {} },
    document: {
      documentElement: { lang: 'zh-CN' },
      activeElement: null,
      head: { append() {} },
      getElementById: (id) => elements.get(id) || null,
      createElement: (tag) => ({ tagName: tag.toUpperCase(), remove() {} }),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
    },
    window: { CHEMRESEARCH_DATA: data, addEventListener() {} },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('public/app.js'), sandbox);

  const html = elements.get('results').innerHTML;
  assert.ok(html.includes('<p class="excerpt">真实爬取摘要</p>'), 'real excerpt keeps plain class="excerpt"');
  assert.ok(html.includes('<p class="excerpt">Atlas 原始说明</p>'), 'atlas description keeps plain class="excerpt"');
  assert.ok(html.includes('<p class="excerpt" lang="en">Atlas fallback</p>'), 'whitespace excerpt falls back to atlas description with plain class="excerpt"');
  const emptyFallback = '<p class="excerpt excerpt-empty">原站目录未提供摘要，请点击标题查看原文。</p>';
  const emptyMatches = html.split(emptyFallback).length - 1;
  assert.equal(emptyMatches, 2, 'empty and whitespace-only excerpts both emit class="excerpt excerpt-empty"');
});

test('public/hub/app.js cardHTML marks empty and whitespace-only excerpts with excerpt-empty while keeping real excerpts plain', () => {
  const dummyEl = () => ({
    innerHTML: '',
    textContent: '',
    value: '',
    addEventListener() {},
    setAttribute() {},
    querySelectorAll: () => [],
  });
  const sandbox = {
    window: {},
    document: { getElementById: () => dummyEl() },
    fetch: () => Promise.reject(new Error('offline')),
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('public/hub/app.js'), sandbox);

  const realHtml = sandbox.cardHTML({
    source: 'sobereva',
    type: 'tutorial',
    title: 'Real Hub Entry',
    url: 'https://example.org/real',
    excerpt: '真实目录摘要',
  });
  assert.ok(realHtml.includes('<p class="excerpt">真实目录摘要</p>'), 'real hub excerpt keeps plain class="excerpt"');
  assert.ok(!realHtml.includes('excerpt-empty'), 'real hub excerpt must not include excerpt-empty');

  for (const blank of ['', '   \t\n  ', null, undefined]) {
    const emptyHtml = sandbox.cardHTML({
      source: 'sobereva',
      type: 'tutorial',
      title: 'Empty Hub Entry',
      url: 'https://example.org/empty',
      excerpt: blank,
    });
    assert.ok(
      emptyHtml.includes('<p class="excerpt excerpt-empty">（原站未在目录页提供摘要，点「原文」阅读全文）</p>'),
      `blank hub excerpt (${JSON.stringify(blank)}) emits class="excerpt excerpt-empty"`
    );
  }
});

test('public/i18n.js SKIP skips real .excerpt nodes while allowing .excerpt.excerpt-empty fallback translations', () => {
  const src = read('public/i18n.js');
  const skipMatch = src.match(/const\s+SKIP\s*=\s*'([^']+)'/);
  assert.ok(skipMatch, 'SKIP selector found in public/i18n.js');
  const selectors = skipMatch[1].split(',').map((s) => s.trim());
  assert.ok(selectors.includes('.excerpt:not(.excerpt-empty)'), 'SKIP includes .excerpt:not(.excerpt-empty)');
  assert.ok(!selectors.includes('.excerpt'), 'SKIP must not include bare .excerpt');

  const enJson = JSON.parse(read('i18n/en.json'));
  const dictBox = { window: {} };
  vm.runInNewContext(read('public/i18n/en.js'), dictBox);
  const enDict = dictBox.window.CHEMHUB_I18N_EN;

  const catalogFallback = '原站目录未提供摘要，请点击标题查看原文。';
  const hubFallback = '（原站未在目录页提供摘要，点「原文」阅读全文）';
  for (const key of [catalogFallback, hubFallback]) {
    assert.ok(typeof enJson[key] === 'string' && enJson[key].trim().length > 0, `i18n/en.json missing ${key}`);
    assert.equal(enDict[key], enJson[key], `public/i18n/en.js out of sync for ${key}`);
    assert.doesNotMatch(enDict[key], /[\u3400-\u9fff]/, `English translation for ${key} must not contain Chinese`);
  }

  // Verify SKIP matching in public/i18n.js translates .excerpt.excerpt-empty but leaves .excerpt untouched.
  const makeNode = (classes, text) => {
    const classSet = new Set(classes);
    const el = {
      nodeType: 1,
      tagName: 'P',
      isConnected: true,
      getAttribute: () => null,
      setAttribute() {},
      matches(sel) {
        return sel.split(',').some((part) => {
          const s = part.trim();
          if (s === '.excerpt:not(.excerpt-empty)') return classSet.has('excerpt') && !classSet.has('excerpt-empty');
          if (s === '.excerpt') return classSet.has('excerpt');
          return false;
        });
      },
      closest(sel) {
        return this.matches(sel) ? this : null;
      },
    };
    const textNode = { nodeType: 3, nodeValue: text, parentElement: el, isConnected: true };
    el.children = [textNode];
    return { el, textNode };
  };

  const realExcerpt = makeNode(['excerpt'], catalogFallback);
  const emptyCatalogExcerpt = makeNode(['excerpt', 'excerpt-empty'], catalogFallback);
  const emptyHubExcerpt = makeNode(['excerpt', 'excerpt-empty'], hubFallback);
  const rootEl = {
    nodeType: 1,
    tagName: 'HTML',
    lang: 'en',
    dataset: { i18n: '1' },
    isConnected: true,
    getAttribute: () => null,
    setAttribute() {},
    matches: () => false,
    closest: () => null,
    children: [realExcerpt.el, emptyCatalogExcerpt.el, emptyHubExcerpt.el],
  };

  const i18nSandbox = {
    URL,
    URLSearchParams,
    Event: class Event { constructor(t) { this.type = t; } },
    MutationObserver: class MutationObserver { observe() {} },
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    location: { search: '' },
    localStorage: { getItem: () => null, setItem() {} },
    window: { CHEMHUB_I18N_EN: enDict },
    document: {
      documentElement: rootEl,
      title: '',
      querySelector: () => null,
      querySelectorAll: () => [],
      dispatchEvent() {},
      createTreeWalker(rootNode, _what, filter) {
        const list = [];
        const visit = (node) => {
          for (const child of node.children || []) {
            if (filter.acceptNode(child) === 2) continue;
            list.push(child);
            visit(child);
          }
        };
        visit(rootNode);
        let idx = 0;
        return { nextNode: () => (idx < list.length ? list[idx++] : null) };
      },
    },
  };
  i18nSandbox.globalThis = i18nSandbox;
  vm.runInNewContext(read('public/i18n.js'), i18nSandbox);

  assert.equal(realExcerpt.textNode.nodeValue, catalogFallback, 'real .excerpt remains untranslated');
  assert.equal(emptyCatalogExcerpt.textNode.nodeValue, enDict[catalogFallback], 'catalog .excerpt.excerpt-empty translates to English');
  assert.equal(emptyHubExcerpt.textNode.nodeValue, enDict[hubFallback], 'hub .excerpt.excerpt-empty translates to English');
});

test('public/app.js rowHTML emits locale-aware .kind-icon glyphs with translate="no" and preserves fallback icons', () => {
  const renderRows = (lang) => {
    const makeEl = (id = '', extra = {}) => ({
      id,
      tagName: extra.tagName || 'DIV',
      value: extra.value ?? '',
      hidden: Boolean(extra.hidden),
      disabled: false,
      innerHTML: '',
      textContent: '',
      href: '',
      dataset: { ...(extra.dataset || {}) },
      options: extra.options || [],
      onclick: null,
      isConnected: true,
      classList: { add() {}, remove() {}, contains: () => false },
      setAttribute() {},
      getAttribute: () => null,
      removeAttribute() {},
      hasAttribute: () => false,
      addEventListener() {},
      matches: () => false,
      closest: () => null,
      focus() {},
      scrollIntoView() {},
      showModal() {},
      close() {},
      append() {},
      ...extra,
    });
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
    elements.get('sort').options = [{ value: 'relevance' }];
    elements.get('sort').value = 'relevance';
    const data = {
      generatedAt: '2026-01-01',
      stats: { uniqueEntries: 7, atlasEntries: 0, hubEntries: 7, duplicates: 0 },
      sources: [{ id: 'src1', name: 'Source 1', itemCount: 7 }],
      types: ['tutorial', 'qa', 'preprint', 'software', 'database', 'resource', 'conference'],
      typeCounts: { tutorial: 1, qa: 1, preprint: 1, software: 1, database: 1, resource: 1, conference: 1 },
      items: [
        { id: 't1', title: 'Tutorial Row', excerpt: 'e', url: 'https://example.org/t1', type: 'tutorial', sourceIds: ['src1'], origins: ['hub'] },
        { id: 'q1', title: 'QA Row', excerpt: 'e', url: 'https://example.org/q1', type: 'qa', sourceIds: ['src1'], origins: ['hub'] },
        { id: 'p1', title: 'Preprint Row', excerpt: 'e', url: 'https://example.org/p1', type: 'preprint', sourceIds: ['src1'], origins: ['hub'] },
        { id: 's1', title: 'Software Row', excerpt: 'e', url: 'https://example.org/s1', type: 'software', sourceIds: ['src1'], origins: ['hub'] },
        { id: 'd1', title: 'Database Row', excerpt: 'e', url: 'https://example.org/d1', type: 'database', sourceIds: ['src1'], origins: ['hub'] },
        { id: 'r1', title: 'Resource Row', excerpt: 'e', url: 'https://example.org/r1', type: 'resource', sourceIds: ['src1'], origins: ['hub'] },
        { id: 'u1', title: 'Unknown Icon Row', excerpt: 'e', url: 'https://example.org/u1', type: 'conference', sourceIds: ['src1'], origins: ['hub'] },
      ],
    };
    const sandbox = {
      URL,
      URLSearchParams,
      CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
      setTimeout,
      clearTimeout,
      dispatchEvent() {},
      addEventListener() {},
      location: { search: '?q=row', pathname: '/', hash: '' }, // a query: without one the list shows its first six rows only
      history: { state: null, replaceState() {} },
      localStorage: { getItem: () => null, setItem() {} },
      document: {
        documentElement: { lang },
        activeElement: null,
        head: { append() {} },
        getElementById: (id) => elements.get(id) || null,
        createElement: (tag) => ({ tagName: tag.toUpperCase(), remove() {} }),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
      },
      window: { CHEMRESEARCH_DATA: data, addEventListener() {} },
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(read('public/app.js'), sandbox);
    return elements.get('results').innerHTML;
  };

  const enHtml = renderRows('en');
  assert.ok(enHtml.includes('<span class="kind-icon" aria-hidden="true" translate="no">T</span><span class="kind-name">深度教程</span>'), 'English tutorial row uses T with translate="no"');
  assert.ok(enHtml.includes('<span class="kind-icon" aria-hidden="true" translate="no">Q</span><span class="kind-name">论坛帖</span>'), 'English qa row uses Q with translate="no"');
  assert.ok(enHtml.includes('<span class="kind-icon" aria-hidden="true" translate="no">P</span>'), 'preprint icon remains P with translate="no"');
  assert.ok(enHtml.includes('<span class="kind-icon" aria-hidden="true" translate="no">⌘</span>'), 'software icon remains ⌘ with translate="no"');
  assert.ok(enHtml.includes('<span class="kind-icon" aria-hidden="true" translate="no">◈</span>'), 'database icon remains ◈ with translate="no"');
  assert.ok(enHtml.includes('<span class="kind-icon" aria-hidden="true" translate="no">▦</span>'), 'resource icon remains ▦ with translate="no"');
  assert.ok(enHtml.includes('<span class="kind-icon" aria-hidden="true" translate="no"><i class="ico-ext" aria-hidden="true"></i></span>'), 'unknown icon falls back to ico-ext with translate="no"');

  const zhHtml = renderRows('zh-CN');
  assert.ok(zhHtml.includes('<span class="kind-icon" aria-hidden="true" translate="no">文</span><span class="kind-name">深度教程</span>'), 'Chinese tutorial row keeps 文 with translate="no"');
  assert.ok(zhHtml.includes('<span class="kind-icon" aria-hidden="true" translate="no">问</span><span class="kind-name">论坛帖</span>'), 'Chinese qa row keeps 问 with translate="no"');
  assert.ok(zhHtml.includes('<span class="kind-icon" aria-hidden="true" translate="no"><i class="ico-ext" aria-hidden="true"></i></span>'), 'Chinese unknown icon falls back to ico-ext');
});

test('public/app.js doExport localizes CSV metadata and filename via ChemI18n, awaits ChemI18n.ready, and keeps Chinese passthrough', async () => {
  const chunkSandbox = { window: { __CHEM_I18N_CHUNKS__: [] } };
  vm.runInNewContext(read('public/i18n/en-core.js'), chunkSandbox);
  vm.runInNewContext(read('public/i18n/en-home.js'), chunkSandbox);
  const enDict = Object.assign(Object.create(null), ...chunkSandbox.window.__CHEM_I18N_CHUNKS__);

  const createExportHarness = ({ lang = 'en', chemI18n = undefined, bootOnly = false } = {}) => {
    const makeEl = (id = '', extra = {}) => ({
      id,
      tagName: extra.tagName || 'DIV',
      value: extra.value ?? '',
      hidden: Boolean(extra.hidden),
      disabled: false,
      innerHTML: '',
      textContent: '',
      href: '',
      download: '',
      dataset: { ...(extra.dataset || {}) },
      options: extra.options || [],
      onclick: null,
      isConnected: true,
      classList: { add() {}, remove() {}, contains: () => false },
      setAttribute() {},
      getAttribute: () => null,
      removeAttribute() {},
      hasAttribute: () => false,
      addEventListener() {},
      matches: () => false,
      closest: () => null,
      focus() {},
      scrollIntoView() {},
      showModal() {},
      close() {},
      append() {},
      click() {},
      ...extra,
    });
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
    elements.get('sort').options = [{ value: 'relevance' }];
    elements.get('sort').value = 'relevance';

    const fullData = {
      generatedAt: '2026-01-01',
      stats: { uniqueEntries: 2, atlasEntries: 1, hubEntries: 1, duplicates: 0 },
      sources: [
        { id: 'keinsci', name: '计算化学公社', itemCount: 1 },
        { id: 'sobereva', name: 'Sobereva 博客', itemCount: 1 },
      ],
      types: ['tutorial', 'database'],
      typeCounts: { tutorial: 1, database: 1 },
      items: [
        {
          id: 'item-1',
          title: 'Gaussian 几何优化中文标题',
          excerpt: '保留原始中文摘要内容',
          url: 'https://example.org/tutorial-1',
          type: 'tutorial',
          category: '论坛镜像索引',
          date: '2026-01-02',
          sourceIds: ['keinsci', 'sobereva'],
          origins: ['hub'],
          atlasRecords: [{ number: 12 }, { number: 34 }],
        },
        {
          id: 'item-2',
          title: 'PubChem 化学数据库',
          excerpt: '原始摘要不翻译',
          url: 'https://example.org/db-1',
          type: 'database',
          category: '',
          date: '2026-01-03',
          sourceIds: ['keinsci'],
          origins: ['atlas'],
          atlasRecords: [{ number: 56 }],
        },
      ],
    };

    const downloads = [];
    const blobs = [];
    const pendingScripts = [];
    class FakeBlob {
      constructor(parts, opts) {
        this.parts = parts;
        this.text = parts.join('');
        this.type = opts?.type || '';
        blobs.push(this);
      }
    }
    const FakeURL = class extends URL {
      static createObjectURL(blob) {
        return `blob:mock-${blobs.indexOf(blob)}`;
      }
      static revokeObjectURL() {}
    };

    const windowObj = {
      addEventListener() {},
      ...(chemI18n !== undefined ? { ChemI18n: chemI18n } : {}),
    };
    if (bootOnly) {
      windowObj.CHEMRESEARCH_BOOT = {
        generatedAt: fullData.generatedAt,
        stats: fullData.stats,
        sources: fullData.sources,
        types: fullData.types,
        typeCounts: fullData.typeCounts,
        initialItems: fullData.items.slice(0, 1),
      };
    } else {
      windowObj.CHEMRESEARCH_DATA = fullData;
    }

    const sandbox = {
      URL: FakeURL,
      URLSearchParams,
      Blob: FakeBlob,
      CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
      setTimeout: (fn) => { return fn; },
      clearTimeout() {},
      dispatchEvent() {},
      addEventListener() {},
      location: { search: '', pathname: '/', hash: '' },
      history: { state: null, replaceState() {} },
      localStorage: { getItem: () => null, setItem() {} },
      document: {
        documentElement: { lang },
        activeElement: null,
        head: {
          append(el) {
            if (el.tagName === 'SCRIPT') pendingScripts.push(el);
          },
        },
        getElementById: (id) => elements.get(id) || null,
        createElement: (tag) => {
          const el = {
            tagName: tag.toUpperCase(),
            href: '',
            download: '',
            src: '',
            onload: null,
            onerror: null,
            remove() {},
            click() {
              if (this.tagName === 'A') {
                downloads.push({ href: this.href, download: this.download, csv: blobs[blobs.length - 1]?.text || '' });
              }
            },
          };
          return el;
        },
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
      },
      window: windowObj,
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(read('public/app.js'), sandbox);
    return {
      clickExport: () => elements.get('export').onclick(),
      downloads,
      toastEl: elements.get('toast'),
      pendingScripts,
      finishFullLoad: () => {
        windowObj.CHEMRESEARCH_DATA = fullData;
        const script = pendingScripts.find((s) => s.src === 'merged-data.js');
        assert.ok(script, 'merged-data.js script should be requested');
        script.onload();
      },
    };
  };

  // 1. English mode with real en-core.js + en-home.js translations
  {
    const enHarness = createExportHarness({
      lang: 'en',
      chemI18n: {
        lang: 'en',
        t: (s) => enDict[s] ?? s,
        ready: Promise.resolve(),
      },
    });
    enHarness.clickExport();
    await new Promise((r) => setImmediate(r));
    assert.equal(enHarness.downloads.length, 1);
    const dl = enHarness.downloads[0];
    assert.equal(dl.download, 'ChemResearch-resource catalogue.csv');
    assert.ok(dl.csv.startsWith('\uFEFF'), 'CSV preserves UTF-8 BOM');
    const lines = dl.csv.slice(1).split('\r\n');
    assert.equal(lines.length, 3);
    assert.equal(
      lines[0],
      '"Name","Type","Source","Original link","Abstract","Category","Date","Atlas ID"',
      'English CSV headers are localized',
    );
    const tutorialRow = lines.find((l) => l.startsWith('"Gaussian 几何优化中文标题"'));
    const dbRow = lines.find((l) => l.startsWith('"PubChem 化学数据库"'));
    assert.equal(
      tutorialRow,
      `"Gaussian 几何优化中文标题","${enDict['深度教程']}","${enDict['计算化学公社']} / ${enDict['Sobereva 博客']}","https://example.org/tutorial-1","保留原始中文摘要内容","${enDict['论坛镜像索引']}","2026-01-02","12 / 34"`,
      'English CSV translates type, multi-source names, and category while preserving raw title, excerpt, URL, date, and Atlas IDs',
    );
    assert.equal(
      dbRow,
      `"PubChem 化学数据库","${enDict['数据库']}","${enDict['计算化学公社']}","https://example.org/db-1","原始摘要不翻译","","2026-01-03","56"`,
      'English CSV translates 数据库 via en-core.js and keeps empty category empty',
    );
  }

  // 2. ChemI18n.ready deferral (both fullLoaded and bootOnly)
  {
    let resolveReady;
    let dictLoaded = false;
    const chemI18n = {
      lang: 'en',
      t: (s) => (dictLoaded ? (enDict[s] ?? s) : s),
      ready: new Promise((resolve) => { resolveReady = resolve; }),
    };
    const deferred = createExportHarness({ lang: 'en', chemI18n, bootOnly: true });
    deferred.clickExport();
    await new Promise((r) => setImmediate(r));
    assert.equal(deferred.downloads.length, 0, 'export waits for full catalog and ChemI18n.ready');

    deferred.finishFullLoad();
    await new Promise((r) => setImmediate(r));
    assert.equal(deferred.downloads.length, 0, 'export still waits while ChemI18n.ready is pending');

    dictLoaded = true;
    resolveReady();
    await new Promise((r) => setImmediate(r));
    assert.equal(deferred.downloads.length, 1, 'export runs once both full catalog and ChemI18n.ready settle');
    assert.equal(deferred.downloads[0].download, 'ChemResearch-resource catalogue.csv');
    assert.ok(deferred.downloads[0].csv.includes('"Name","Type","Source","Original link","Abstract","Category","Date","Atlas ID"'));
  }

  // 3. Chinese passthrough (with identity ChemI18n and without ChemI18n)
  for (const chemI18n of [{ lang: 'zh', t: (s) => s, ready: Promise.resolve() }, undefined]) {
    const zhHarness = createExportHarness({ lang: 'zh-CN', chemI18n });
    zhHarness.clickExport();
    await new Promise((r) => setImmediate(r));
    assert.equal(zhHarness.downloads.length, 1);
    const dl = zhHarness.downloads[0];
    assert.equal(dl.download, 'ChemResearch-资源目录.csv');
    const lines = dl.csv.slice(1).split('\r\n');
    assert.equal(lines[0], '"名称","类型","来源","原文链接","摘要","分类","日期","Atlas编号"');
    const tutorialRow = lines.find((l) => l.startsWith('"Gaussian 几何优化中文标题"'));
    assert.equal(
      tutorialRow,
      '"Gaussian 几何优化中文标题","深度教程","计算化学公社 / Sobereva 博客","https://example.org/tutorial-1","保留原始中文摘要内容","论坛镜像索引","2026-01-02","12 / 34"',
    );
  }
});

test('public/app.js hero search actions clear active catalog filters while #search and .quick-topics preserve them', async () => {
  const makeEl = (id = '', extra = {}) => {
    const attrs = new Map();
    const listeners = new Map();
    return {
      id,
      tagName: extra.tagName || 'DIV',
      value: extra.value ?? '',
      hidden: Boolean(extra.hidden),
      disabled: false,
      innerHTML: '',
      textContent: '',
      href: '',
      dataset: { ...(extra.dataset || {}) },
      options: extra.options || [],
      onclick: null,
      isConnected: true,
      classList: { add() {}, remove() {}, contains: () => false },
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
      focus() {},
      blur() {},
      scrollIntoView() {},
      getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0 }),
      showModal() {},
      close() {},
      append() {},
      ...extra,
    };
  };

  const createHarness = ({ fullData = null, bootData = null } = {}) => {
    const elements = new Map([
      ['result-count', makeEl('result-count')],
      ['saved-count', makeEl('saved-count')],
      ['fav-count', makeEl('fav-count')],
      ['fav-open', makeEl('fav-open', { dataset: { count: '0' } })],
      ['results', makeEl('results')],
      ['catalog', makeEl('catalog')],
      ['catalog-state', makeEl('catalog-state', { hidden: true })],
      ['catalog-state-title', makeEl('catalog-state-title')],
      ['catalog-state-desc', makeEl('catalog-state-desc')],
      ['catalog-state-actions', makeEl('catalog-state-actions', { hidden: true })],
      ['catalog-retry', makeEl('catalog-retry', { tagName: 'BUTTON' })],
      ['catalog-reset', makeEl('catalog-reset', { tagName: 'BUTTON' })],
      ['empty', makeEl('empty', { hidden: true })],
      ['empty-saved', makeEl('empty-saved', { hidden: true })],
      ['search-next', makeEl('search-next', { hidden: true })],
      ['next-network', makeEl('next-network')],
      ['next-radar', makeEl('next-radar')],
      ['more', makeEl('more')],
      ['page-count', makeEl('page-count')],
      ['search', makeEl('search', { tagName: 'INPUT' })],
      ['intro-q', makeEl('intro-q', { tagName: 'INPUT' })],
      ['intro-search', makeEl('intro-search', { tagName: 'FORM' })],
      ['intro-status', makeEl('intro-status', { tagName: 'BUTTON', hidden: true })],
      ['collection', makeEl('collection', { tagName: 'SELECT', options: [{ value: '' }, { value: 'atlas' }, { value: 'hub' }, { value: 'saved' }] })],
      ['source', makeEl('source', { tagName: 'SELECT', options: [{ value: '' }, { value: 'src1' }, { value: 'src2' }] })],
      ['type', makeEl('type', { tagName: 'SELECT', options: [{ value: '' }, { value: 'database' }, { value: 'tutorial' }, { value: 'software' }] })],
      ['sort', makeEl('sort', { tagName: 'SELECT', options: [{ value: 'relevance' }, { value: 'date' }, { value: 'title' }] })],
      ['software-query', makeEl('software-query')],
      ['network-query', makeEl('network-query')],
      ['reset', makeEl('reset', { tagName: 'BUTTON' })],
      ['empty-reset', makeEl('empty-reset', { tagName: 'BUTTON' })],
      ['saved-browse', makeEl('saved-browse', { tagName: 'BUTTON' })],
      ['next-ai', makeEl('next-ai', { tagName: 'BUTTON' })],
      ['export', makeEl('export', { tagName: 'BUTTON' })],
      ['details', makeEl('details', { tagName: 'DIALOG' })],
      ['detail-body', makeEl('detail-body')],
      ['close-details', makeEl('close-details', { tagName: 'BUTTON' })],
      ['toast', makeEl('toast')],
      ['stat-total', makeEl('stat-total')],
      ['snapshot-date', makeEl('snapshot-date')],
      ['stat-atlas', makeEl('stat-atlas')],
      ['stat-hub', makeEl('stat-hub')],
      ['merge-note', makeEl('merge-note')],
    ]);

    const scripts = [];
    const docListeners = new Map();
    const location = { search: '', pathname: '/', hash: '' };
    const history = {
      state: null,
      replaceState(_st, _title, next) {
        const idx = next.indexOf('?');
        const hashIdx = next.indexOf('#');
        location.search = idx >= 0 ? next.slice(idx, hashIdx >= 0 ? hashIdx : undefined) : '';
      },
    };
    const filterbar = makeEl('', { tagName: 'DIV' });
    const sandbox = {
      URL,
      URLSearchParams,
      CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
      setTimeout,
      clearTimeout,
      dispatchEvent() {},
      addEventListener() {},
      location,
      history,
      localStorage: { getItem: () => null, setItem() {} },
      document: {
        documentElement: { lang: 'zh-CN' },
        activeElement: null,
        head: { append: (el) => scripts.push(el) },
        getElementById: (id) => elements.get(id) || null,
        createElement: (tag) => ({ tagName: tag.toUpperCase(), remove() {} }),
        querySelector: (sel) => (sel === '.filterbar' ? filterbar : null),
        querySelectorAll: () => [],
        addEventListener: (type, fn) => {
          if (!docListeners.has(type)) docListeners.set(type, []);
          docListeners.get(type).push(fn);
        },
      },
      window: {
        ...(fullData ? { CHEMRESEARCH_DATA: fullData } : {}),
        ...(bootData ? { CHEMRESEARCH_BOOT: bootData } : {}),
        addEventListener() {},
      },
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(read('public/app.js'), sandbox);
    return { elements, scripts, docListeners, location, sandbox };
  };

  // Part A: hydrated catalog filter clearing vs preservation.
  const fullData = {
    generatedAt: '2026-01-01',
    stats: { uniqueEntries: 3, atlasEntries: 1, hubEntries: 2, duplicates: 0 },
    sources: [
      { id: 'src1', name: 'Source 1', itemCount: 2 },
      { id: 'src2', name: 'Source 2', itemCount: 1 },
    ],
    types: ['database', 'tutorial', 'software'],
    typeCounts: { database: 1, tutorial: 1, software: 1 },
    items: [
      { id: 'm1', title: 'Multiwfn Database Entry', excerpt: 'db', url: 'https://example.org/m1', type: 'database', sourceIds: ['src1'], origins: ['atlas'], date: '2026-01-01' },
      { id: 'm2', title: 'Multiwfn Tutorial Guide', excerpt: 'tut', url: 'https://example.org/m2', type: 'tutorial', sourceIds: ['src2'], origins: ['hub'], date: '2026-02-01' },
      { id: 'o1', title: 'ORCA Software', excerpt: 'sw', url: 'https://example.org/o1', type: 'software', sourceIds: ['src1'], origins: ['hub'], date: '2026-03-01' },
    ],
  };

  const h = createHarness({ fullData });
  const setFilter = (id, val) => {
    h.elements.get(id).value = val;
    h.elements.get(id).dispatch('change');
  };
  const clickChip = (query, inHero) => {
    const chip = {
      dataset: { query },
      closest: (sel) => (sel === '.hero-try' && inHero ? {} : null),
    };
    for (const fn of h.docListeners.get('click') || []) {
      fn({ target: { closest: (sel) => (sel === '[data-query]' ? chip : null) } });
    }
  };

  // Set active filters + non-default sort.
  setFilter('collection', 'atlas');
  setFilter('source', 'src1');
  setFilter('type', 'database');
  setFilter('sort', 'date');

  // 1. In-catalog #search preserves active filters.
  h.elements.get('search').value = 'Multiwfn';
  h.elements.get('search').dispatch('keydown', { key: 'Enter' });
  assert.equal(h.elements.get('collection').value, 'atlas');
  assert.equal(h.elements.get('source').value, 'src1');
  assert.equal(h.elements.get('type').value, 'database');
  assert.equal(h.sandbox.window.MOLASTRIA_RESULTS.total, 1);

  // 2. In-catalog .quick-topics preserves active filters.
  clickChip('Multiwfn', false);
  assert.equal(h.elements.get('collection').value, 'atlas');
  assert.equal(h.elements.get('source').value, 'src1');
  assert.equal(h.elements.get('type').value, 'database');
  assert.equal(h.sandbox.window.MOLASTRIA_RESULTS.total, 1);

  // 3. Hero .hero-try chip clears collection/source/type, preserves sort, and returns all Multiwfn matches.
  clickChip('Multiwfn', true);
  assert.equal(h.elements.get('collection').value, '');
  assert.equal(h.elements.get('source').value, '');
  assert.equal(h.elements.get('type').value, '');
  assert.equal(h.elements.get('sort').value, 'date');
  assert.equal(h.location.search, '?q=Multiwfn');
  assert.equal(h.sandbox.window.MOLASTRIA_RESULTS.total, 2);

  // 4. Typing in #intro-q clears active filters after debounce.
  setFilter('type', 'database');
  assert.equal(h.sandbox.window.MOLASTRIA_RESULTS.total, 1);
  h.elements.get('intro-q').value = 'Multiwfn';
  h.elements.get('intro-q').dispatch('input');
  await new Promise((r) => setTimeout(r, 170));
  assert.equal(h.elements.get('type').value, '');
  assert.equal(h.location.search, '?q=Multiwfn');
  assert.equal(h.sandbox.window.MOLASTRIA_RESULTS.total, 2);

  // 5. Submitting empty query in #intro-search clears active filters and shows all resources.
  setFilter('collection', 'saved');
  setFilter('type', 'database');
  h.elements.get('intro-q').value = '';
  h.elements.get('intro-search').dispatch('submit', { preventDefault() {} });
  assert.equal(h.elements.get('collection').value, '');
  assert.equal(h.elements.get('type').value, '');
  assert.equal(h.location.search, '');
  assert.equal(h.sandbox.window.MOLASTRIA_RESULTS.total, 3);

  // 6. Clicking #intro-status clears active filters and returns all matches.
  setFilter('source', 'src1');
  setFilter('type', 'database');
  h.elements.get('intro-q').value = 'Multiwfn';
  h.elements.get('intro-status').dispatch('click');
  assert.equal(h.elements.get('source').value, '');
  assert.equal(h.elements.get('type').value, '');
  assert.equal(h.sandbox.window.MOLASTRIA_RESULTS.total, 2);

  // Part B: pre-hydration hero search after #fav-open bypasses empty-saved short-circuit.
  const bootData = {
    generatedAt: '2026-01-01',
    stats: { uniqueEntries: 3, atlasEntries: 1, hubEntries: 2, duplicates: 0 },
    sources: fullData.sources,
    types: fullData.types,
    typeCounts: fullData.typeCounts,
    initialItems: [fullData.items[0]],
  };
  const pre = createHarness({ bootData });
  pre.elements.get('fav-open').onclick();
  assert.equal(pre.elements.get('collection').value, 'saved');
  assert.equal(pre.elements.get('empty-saved').hidden, false);

  const heroChip = { dataset: { query: 'Multiwfn' }, closest: (sel) => (sel === '.hero-try' ? {} : null) };
  for (const fn of pre.docListeners.get('click') || []) {
    fn({ target: { closest: (sel) => (sel === '[data-query]' ? heroChip : null) } });
  }
  assert.equal(pre.elements.get('collection').value, '');
  assert.equal(pre.elements.get('empty-saved').hidden, true, 'hero search must bypass empty-saved short-circuit before hydration');
  assert.equal(pre.elements.get('catalog-state').hidden, false, 'pre-hydration hero search shows loading state');

  pre.sandbox.window.CHEMRESEARCH_DATA = fullData;
  pre.scripts[0].onload();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(pre.elements.get('empty-saved').hidden, true);
  assert.equal(pre.sandbox.window.MOLASTRIA_RESULTS.total, 2);
});

test('public/merged-data.json and public/merged-data.js omit single-entry and empty sourceRecords while preserving multi-record items', () => {
  const merged = JSON.parse(read('public/merged-data.json'));
  const box = { window: {} };
  vm.runInNewContext(read('public/merged-data.js'), box);
  assert.deepEqual(structuredClone(box.window.CHEMRESEARCH_DATA), merged);

  let multiCount = 0;
  for (const item of merged.items) {
    if ('sourceRecords' in item) {
      assert.ok(Array.isArray(item.sourceRecords), `item ${item.id} sourceRecords must be an array`);
      assert.ok(
        item.sourceRecords.length >= 2,
        `item ${item.id} must not emit empty or single-entry sourceRecords (found length ${item.sourceRecords.length})`,
      );
      multiCount += 1;
    }
  }
  assert.ok(multiCount >= 2, `expected multi-record sourceRecords items to be preserved (found ${multiCount})`);
});

test('public/app.js showDetails renders identical provenance HTML with and without single-entry sourceRecords across all item categories', () => {
  const renderDetailsAndSearch = (catalogData, idsToInspect, query) => {
    const makeEl = (id = '', extra = {}) => {
      const listeners = new Map();
      return {
        id,
        tagName: extra.tagName || 'DIV',
        value: extra.value ?? '',
        hidden: Boolean(extra.hidden),
        disabled: false,
        innerHTML: '',
        textContent: '',
        href: '',
        dataset: { ...(extra.dataset || {}) },
        options: extra.options || [],
        onclick: null,
        isConnected: true,
        classList: { add() {}, remove() {}, contains: () => false },
        setAttribute() {},
        getAttribute: () => null,
        removeAttribute() {},
        hasAttribute: () => false,
        addEventListener: (type, fn) => {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        dispatch(type, evt = {}) {
          for (const fn of listeners.get(type) || []) fn(evt);
        },
        matches: () => false,
        closest: () => null,
        focus() {},
        scrollIntoView() {},
        showModal() { this.open = true; },
        close() { this.open = false; },
        append() {},
        ...extra,
      };
    };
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
    elements.get('sort').options = [{ value: 'relevance' }];
    elements.get('sort').value = 'relevance';
    const docListeners = new Map();
    const sandbox = {
      URL,
      URLSearchParams,
      CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
      setTimeout,
      clearTimeout,
      dispatchEvent() {},
      addEventListener() {},
      location: { search: '', pathname: '/', hash: '' },
      history: { state: null, replaceState() {} },
      localStorage: { getItem: () => null, setItem() {} },
      document: {
        documentElement: { lang: 'zh-CN' },
        activeElement: null,
        head: { append() {} },
        getElementById: (id) => elements.get(id) || null,
        createElement: (tag) => ({ tagName: tag.toUpperCase(), remove() {} }),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener: (type, fn) => {
          if (!docListeners.has(type)) docListeners.set(type, []);
          docListeners.get(type).push(fn);
        },
      },
      window: { CHEMRESEARCH_DATA: catalogData, addEventListener() {} },
    };
    sandbox.globalThis = sandbox;
    vm.runInNewContext(read('public/app.js'), sandbox);

    const detailHtmlById = {};
    for (const id of idsToInspect) {
      const btn = { dataset: { detail: id } };
      for (const fn of docListeners.get('click') || []) {
        fn({ target: { closest: (sel) => (sel === '[data-detail]' ? btn : null) } });
      }
      detailHtmlById[id] = elements.get('detail-body').innerHTML;
    }

    elements.get('search').value = query;
    elements.get('search').dispatch('keydown', { key: 'Enter' });
    return { detailHtmlById, searchResultsHtml: elements.get('results').innerHTML, total: sandbox.window.MOLASTRIA_RESULTS.total };
  };

  const merged = JSON.parse(read('public/merged-data.json'));
  const hubOnlyMirror = merged.items.find((i) => i.origins.length === 1 && i.origins[0] === 'hub' && i.mirror);
  const hubOnlyPlain = merged.items.find((i) => i.origins.length === 1 && i.origins[0] === 'hub' && !i.mirror && !i.sourceRecords);
  const hubPlusAtlas = merged.items.find((i) => i.origins.includes('hub') && i.origins.includes('atlas') && !i.sourceRecords);
  const atlasOnly = merged.items.find((i) => i.origins.length === 1 && i.origins[0] === 'atlas');
  const multiRecord = merged.items.find((i) => Array.isArray(i.sourceRecords) && i.sourceRecords.length > 1);
  assert.ok(hubOnlyMirror && hubOnlyPlain && hubPlusAtlas && atlasOnly && multiRecord, 'all representative categories exist');

  const sampleItems = [hubOnlyMirror, hubOnlyPlain, hubPlusAtlas, atlasOnly, multiRecord];
  const sampleIds = sampleItems.map((i) => i.id);

  // Build legacy-shaped equivalent items (with single-entry sourceRecords on hub items and [] on atlas-only items).
  const legacyItems = sampleItems.map((item) => {
    const copy = structuredClone(item);
    if (!copy.sourceRecords) {
      if (copy.origins.includes('hub')) {
        const raw = structuredClone(item);
        delete raw.origins;
        delete raw.sourceIds;
        delete raw.atlasRecords;
        copy.sourceRecords = [raw];
      } else {
        copy.sourceRecords = [];
      }
    }
    return copy;
  });

  const makeDataset = (items) => ({
    generatedAt: merged.generatedAt,
    stats: merged.stats,
    sources: merged.sources,
    items,
  });

  const secondaryTitle = multiRecord.sourceRecords[1].title;
  const legacyOut = renderDetailsAndSearch(makeDataset(legacyItems), sampleIds, secondaryTitle);
  const dedupOut = renderDetailsAndSearch(makeDataset(sampleItems), sampleIds, secondaryTitle);

  for (const id of sampleIds) {
    assert.equal(dedupOut.detailHtmlById[id], legacyOut.detailHtmlById[id], `detail modal HTML matches for item ${id}`);
  }
  // Verify hub-only and hub-plus-atlas include provenance links, atlas-only has no hub provenance link, and multi-record has >= 2 links.
  assert.match(dedupOut.detailHtmlById[hubOnlyMirror.id], /目录交叉引用/);
  assert.match(dedupOut.detailHtmlById[hubPlusAtlas.id], /ChemDB Atlas 目录第/);
  assert.match(dedupOut.detailHtmlById[atlasOnly.id], /ChemDB Atlas 目录第/);
  assert.doesNotMatch(dedupOut.detailHtmlById[atlasOnly.id], /<div class="origin-list"><strong>保留的原始出处<\/strong><p>[^<]*·[^<]*<br><a /);
  assert.equal(
    (dedupOut.detailHtmlById[multiRecord.id].match(/target="_blank"/g) || []).length,
    multiRecord.sourceRecords.length + 1,
    'multi-record modal renders a link for every sourceRecord plus the primary visit button',
  );
  // Secondary title from multi-record sourceRecords remains searchable.
  assert.equal(dedupOut.total, legacyOut.total);
  assert.ok(dedupOut.total >= 1, 'secondary record title in multi-record sourceRecords is searchable');
});


