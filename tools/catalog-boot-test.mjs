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
