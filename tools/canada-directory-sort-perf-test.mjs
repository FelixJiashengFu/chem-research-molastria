// Regression tests and benchmarks for hoisted Intl.Collator, deferred tie-breakers,
// and debounced researcher search in public/research-atlas/app/canada/directory.js.
//   node --test tools/canada-directory-sort-perf-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), 'utf8');
const readJson = (rel) => JSON.parse(read(rel));

const indexData = readJson('public/research-atlas/app/canada/data/index.json');
const searchData = readJson('public/research-atlas/app/canada/data/search.json');
const topicsData = readJson('public/research-atlas/app/canada/data/topics.json');
const provincesData = readJson('public/research-atlas/app/canada/data/provinces.json');

const commonSrc = read('public/research-atlas/app/canada/common.js');
const directorySrc = read('public/research-atlas/app/canada/directory.js');

function makeFakeClock() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    get now() {
      return now;
    },
    get pendingCount() {
      return timers.size;
    },
    setTimeout(fn, delay = 0) {
      const id = nextId++;
      timers.set(id, { fn, at: now + Math.max(0, Number(delay) || 0) });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    advance(ms) {
      const target = now + ms;
      while (true) {
        let earliestId = null;
        let earliest = null;
        for (const [id, entry] of timers.entries()) {
          if (entry.at <= target && (!earliest || entry.at < earliest.at)) {
            earliest = entry;
            earliestId = id;
          }
        }
        if (!earliest) break;
        timers.delete(earliestId);
        now = earliest.at;
        earliest.fn();
      }
      now = target;
    },
  };
}

function makeEl(id = '', extra = {}) {
  const attrs = new Map();
  const listeners = new Map();
  let innerHtmlValue = '';
  let innerHtmlWrites = 0;
  return {
    id,
    value: extra.value ?? '',
    hidden: Boolean(extra.hidden),
    disabled: false,
    textContent: '',
    placeholder: '',
    href: '',
    dataset: { ...(extra.dataset || {}) },
    onclick: null,
    onchange: null,
    oninput: null,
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
    resetWrites() {
      innerHtmlWrites = 0;
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    focus() {},
    scrollIntoView() {},
    ...extra,
  };
}

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i++) {
    await Promise.resolve();
  }
}

async function createDirectoryHarness({ search = '', useFakeClock = false } = {}) {
  const clock = useFakeClock ? makeFakeClock() : null;
  const ids = [
    'content', 'map-card', 'year', 'proof', 'query', 'sort', 'province',
    'field', 'scope', 'recent-only', 'list', 'export', 'count', 'mode',
    'map-fields', 'reset', 'directory', 'methods',
  ];
  const elements = new Map(ids.map((id) => [id, makeEl(id)]));
  const searchJump = makeEl('search-jump');
  const mapBox = makeEl('map-box');
  const langLink = makeEl('lang-link');

  const queryUpdates = [];
  const csvExports = [];
  const worksCalls = [];
  let mapRenders = 0;

  const loc = {
    href: `https://molastria.com/research-atlas/app/canada/${search}`,
    search,
    pathname: '/research-atlas/app/canada/',
    hash: '',
    toString() {
      return this.href;
    },
  };

  const selectorMap = {
    '.search-jump': searchJump,
    '.map-box': mapBox,
    '.atlas-top .lang': langLink,
  };

  const sandbox = {
    URL,
    URLSearchParams,
    Intl,
    console,
    setTimeout: clock ? clock.setTimeout.bind(clock) : setTimeout,
    clearTimeout: clock ? clock.clearTimeout.bind(clock) : clearTimeout,
    requestAnimationFrame: (fn) => fn(),
    matchMedia: () => ({ matches: false }),
    location: loc,
    history: {
      replaceState(_state, _title, nextUrl) {
        const u = new URL(String(nextUrl), loc.href);
        loc.href = u.href;
        loc.search = u.search;
        queryUpdates.push(u.search);
      },
    },
    document: {
      title: '',
      documentElement: { lang: 'en', dataset: {} },
      body: { dataset: {} },
      querySelector(sel) {
        if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
        return selectorMap[sel] || null;
      },
      querySelectorAll() {
        return [];
      },
    },
    window: null,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(commonSrc, sandbox);

  const CA = sandbox.CA;
  CA.load = async (name) => {
    if (name === 'data/index.json') return structuredClone(indexData);
    if (name === 'data/provinces.json') return provincesData;
    if (name === 'data/search.json') return searchData;
    if (name === 'data/topics.json') return topicsData;
    throw new Error(`Unexpected CA.load(${name})`);
  };
  CA.makeMap = () => ({
    render() {
      mapRenders += 1;
    },
  });
  CA.publications = () => ({
    async find(opts) {
      worksCalls.push(opts);
      return [
        { id: 'W1', d: '10.1000/test', title: 'Test work', date: '2025-01-01', c: 12, keys: ['uoft'], topic: 'Chemistry', field: '16' },
      ];
    },
    format(rows) {
      return `<div class="works">${rows.length}</div>`;
    },
    download(rows) {
      csvExports.push({ name: 'canada-works', rows });
    },
  });
  CA.csv = (name, header, rows) => {
    csvExports.push({ name, header, rows });
  };
  CA.fail = (err) => {
    throw err;
  };

  vm.runInNewContext(directorySrc, sandbox);
  await flushMicrotasks();

  const clickMode = async (nextMode) => {
    elements.get('mode').onclick({
      target: { closest: (sel) => (sel === '[data-mode]' ? { dataset: { mode: nextMode } } : null) },
    });
    await flushMicrotasks();
  };

  const setSelect = async (id, value) => {
    const el = elements.get(id);
    el.value = value;
    el.onchange({ target: el });
    await flushMicrotasks();
  };

  const typeQuery = (value) => {
    const el = elements.get('query');
    el.value = value;
    el.oninput({ target: el });
  };

  const exportRows = () => {
    csvExports.length = 0;
    elements.get('export').onclick();
    return csvExports[0];
  };

  return {
    elements,
    clock,
    queryUpdates,
    worksCalls,
    get mapRenders() {
      return mapRenders;
    },
    CA,
    clickMode,
    setSelect,
    typeQuery,
    exportRows,
  };
}

function buildBaselineDataset() {
  const schools = indexData.schools;
  const schoolValues = Object.values(schools);
  const norm = (s) =>
    String(s || '')
      .normalize('NFKD')
      .toLowerCase()
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[’'·“”’‐‑‒–—.?,:/_\-\s]+/gu, '')
      .replace(/ø/g, 'o')
      .replace(/ł/g, 'l');
  const pNames = {
    AB: ['阿尔伯塔省', 'Alberta'], BC: ['不列颠哥伦比亚省', 'British Columbia'],
    MB: ['曼尼托巴省', 'Manitoba'], NB: ['新不伦瑞克省', 'New Brunswick'],
    NL: ['纽芬兰与拉布拉多省', 'Newfoundland and Labrador'], NS: ['新斯科舍省', 'Nova Scotia'],
    ON: ['安大略省', 'Ontario'], PE: ['爱德华王子岛省', 'Prince Edward Island'],
    QC: ['魁北克省', 'Québec'], SK: ['萨斯喀彻温省', 'Saskatchewan'],
    NT: ['西北地区', 'Northwest Territories'], NU: ['努纳武特地区', 'Nunavut'], YT: ['育空地区', 'Yukon'],
  };
  const quantum = {
    es: 'Electronic structure and quantum chemistry',
    ex: 'Excited states, spectroscopy and nonadiabatic dynamics',
    rd: 'Reaction dynamics and rate theory',
    md: 'Molecular dynamics and statistical mechanics',
    mat: 'Computational materials and density functional theory',
    ml: 'Machine learning and data-driven chemistry',
  };
  const texts = Object.fromEntries(
    schoolValues.map((s) => [
      s.slug,
      norm([
        s.name, s.zh, s.aliases, s.slug, s.city, s.province, ...(pNames[s.province] || []),
        s.affiliation, ...s.directory.flatMap((r) => [r.name, r.city, r.province]),
      ].join(' ')),
    ])
  );
  const scholars = searchData.map(([k, id, name, fs, ev, n, tt, gr, campus, q]) => {
    const tags = tt.map((t) => topicsData[t]?.[0]).filter(Boolean);
    if (q) tags.unshift(quantum[q]);
    const topicTerms = tt.map((t) => topicsData[t]?.[2] || '');
    return {
      school: schools[k],
      id,
      name,
      fs,
      ev,
      n,
      tags,
      gr,
      campus,
      quantum: q,
      text: norm([name, id, ...tags, ...topicTerms, ...gr, campus, q ? 'computational chemistry 计算化学' : ''].join(' ')),
    };
  });
  return { schools, schoolValues, scholars, texts, norm };
}

function makeBaselineComparator({ sort, scope = 'all', subject = '' }) {
  const standalone = (s) => s && s.group === 'university';
  const value = (s, col) => (col === 'papers' ? (subject ? s.fields[subject][0] : s.core) : s[col]);
  return function baselineSortRows(a, b) {
    const aa = a.school || a;
    const bb = b.school || b;
    const alphabet = (a.name || aa.name).localeCompare(b.name || bb.name, 'en', { sensitivity: 'base' });
    if (sort === 'name') return alphabet;
    if (sort === 'province') return aa.province.localeCompare(bb.province) || alphabet;
    if (a.school) return (sort === 'grants' ? b.gr.length - a.gr.length : b.n - a.n) || alphabet;
    if (scope === 'all' && standalone(aa) !== standalone(bb)) return standalone(aa) ? -1 : 1;
    return value(bb, sort) - value(aa, sort) || bb.core - aa.core || alphabet;
  };
}

function makeOptimizedComparator({ sort, scope = 'all', subject = '' }) {
  const nameCollator = new Intl.Collator('en', { sensitivity: 'base' });
  const provCollator = new Intl.Collator();
  const cmpName = (a, b, aa, bb) => nameCollator.compare(a.name || aa.name, b.name || bb.name);
  const standalone = (s) => s && s.group === 'university';
  const value = (s, col) => (col === 'papers' ? (subject ? s.fields[subject][0] : s.core) : s[col]);
  return function optimizedSortRows(a, b) {
    const aa = a.school || a;
    const bb = b.school || b;
    if (sort === 'name') return cmpName(a, b, aa, bb);
    if (sort === 'province') return provCollator.compare(aa.province, bb.province) || cmpName(a, b, aa, bb);
    if (a.school) return (sort === 'grants' ? b.gr.length - a.gr.length : b.n - a.n) || cmpName(a, b, aa, bb);
    if (scope === 'all' && standalone(aa) !== standalone(bb)) return standalone(aa) ? -1 : 1;
    return value(bb, sort) - value(aa, sort) || bb.core - aa.core || cmpName(a, b, aa, bb);
  };
}

test('sortRows preserves exact order across all people and schools sort modes on the full Canada dataset', async () => {
  const { schoolValues, scholars, texts, norm } = buildBaselineDataset();
  assert.equal(schoolValues.length, 218, 'expected 218 schools in Canada dataset');
  assert.equal(scholars.length, 5508, 'expected 5,508 researcher profiles in Canada dataset');

  const app = await createDirectoryHarness({ useFakeClock: true });

  // 1. Schools mode: all sort keys, scope="all" standalone grouping, non-all scopes, and subject filter.
  const schoolCases = [
    { sort: 'papers', scope: 'all', subject: '' },
    { sort: 'people', scope: 'all', subject: '' },
    { sort: 'grants', scope: 'all', subject: '' },
    { sort: 'name', scope: 'all', subject: '' },
    { sort: 'province', scope: 'all', subject: '' },
    { sort: 'papers', scope: 'all', subject: '16' },
    { sort: 'papers', scope: 'university', subject: '' },
    { sort: 'grants', scope: 'members', subject: '' },
    { sort: 'name', scope: 'new', subject: '' },
  ];

  const standalone = (s) => s && s.group === 'university';
  const filterSchools = ({ scope, subject }) =>
    schoolValues.filter((s) => {
      const scopeOk =
        scope === 'all' ||
        (scope === 'members' ? s.member : scope === 'active' ? s.core > 0 : scope === 'new' ? standalone(s) && !s.legacy : scope === s.group);
      return (!subject || s.fields[subject].some(Boolean)) && scopeOk;
    });

  for (const tc of schoolCases) {
    await app.setSelect('scope', tc.scope);
    await app.setSelect('field', tc.subject);
    await app.setSelect('sort', tc.sort);

    const exported = app.exportRows();
    assert.equal(exported.name, 'canada-institutions');
    const actualKeys = Array.from(exported.rows, (r) => `${r[0]}\t${r[2]}\t${r[10]}`);

    const expected = filterSchools(tc).sort(makeBaselineComparator(tc));
    const expectedKeys = expected.map(
      (s) => `${s.name}\t${s.province}\thttps://molastria.com/research-atlas/app/canada/${encodeURIComponent(s.slug)}/?lang=en`
    );
    assert.deepEqual(actualKeys, expectedKeys, `schools mode mismatch for ${JSON.stringify(tc)}`);
  }

  // 2. People mode: all sort keys on all 5,508 profiles plus filtered subsets.
  await app.setSelect('scope', 'all');
  await app.setSelect('field', '');
  await app.clickMode('people');

  for (const sort of ['papers', 'grants', 'name', 'province']) {
    await app.setSelect('sort', sort);
    const exported = app.exportRows();
    assert.equal(exported.name, 'canada-profiles');
    assert.equal(exported.rows.length, 5508, `people sort=${sort} should include all 5,508 profiles`);

    const actualKeys = Array.from(exported.rows, (r) => `${r[0]}\t${r[1]}\t${r[7]}`);
    const expected = scholars.slice().sort(makeBaselineComparator({ sort }));
    const expectedKeys = expected.map(
      (p) => `${p.name}\t${p.school.name}\thttps://molastria.com/research-atlas/app/canada/${encodeURIComponent(p.school.slug)}/?lang=en&person=${encodeURIComponent(p.id)}`
    );
    assert.deepEqual(actualKeys, expectedKeys, `people mode mismatch for sort=${sort}`);
  }

  // Filtered people query ("chemistry") sorted by grants.
  await app.setSelect('sort', 'grants');
  app.typeQuery('chemistry');
  app.clock.advance(180);
  await flushMicrotasks();

  const exportedChem = app.exportRows();
  const q = norm('chemistry');
  const expectedChem = scholars
    .filter((p) => p.text.includes(q) || texts[p.school.slug].includes(q))
    .sort(makeBaselineComparator({ sort: 'grants' }));
  assert.equal(exportedChem.rows.length, expectedChem.length);
  assert.deepEqual(
    Array.from(exportedChem.rows, (r) => `${r[0]}\t${r[1]}\t${r[7]}`),
    expectedChem.map(
      (p) => `${p.name}\t${p.school.name}\thttps://molastria.com/research-atlas/app/canada/${encodeURIComponent(p.school.slug)}/?lang=en&person=${encodeURIComponent(p.id)}`
    ),
    'people mode filtered query="chemistry" sort="grants" matches baseline'
  );
});

test('#query.oninput debounces people mode, disables #export while pending, cancels on filter changes, and keeps schools synchronous', async () => {
  const app = await createDirectoryHarness({ useFakeClock: true });
  const listEl = app.elements.get('list');
  const exportBtn = app.elements.get('export');

  // Schools mode stays synchronous.
  listEl.resetWrites();
  app.typeQuery('tor');
  await flushMicrotasks();
  assert.equal(app.clock.pendingCount, 0, 'schools mode must not schedule a debounce timer');
  assert.equal(listEl.innerHtmlWrites, 1, 'schools mode must render synchronously on input');
  assert.equal(exportBtn.disabled, false);

  // Reset query and switch to people mode.
  app.typeQuery('');
  await app.clickMode('people');
  assert.equal(exportBtn.disabled, false);
  listEl.resetWrites();

  // Rapid 9-keystroke typing of "chemistry" in people mode must coalesce into 1 render.
  const word = 'chemistry';
  for (let i = 1; i <= word.length; i++) {
    app.typeQuery(word.slice(0, i));
    assert.equal(exportBtn.disabled, true, `#export must be disabled while debounce is pending (step ${i})`);
    assert.equal(listEl.innerHtmlWrites, 0, `people mode must not render synchronously on keystroke ${i}`);
    if (i < word.length) app.clock.advance(20);
  }

  assert.equal(app.clock.pendingCount, 1, 'only one debounce timer should be active');
  app.clock.advance(179);
  assert.equal(listEl.innerHtmlWrites, 0, 'render must not fire before 180 ms');
  assert.equal(exportBtn.disabled, true);

  app.clock.advance(1);
  await flushMicrotasks();
  assert.equal(listEl.innerHtmlWrites, 1, '9 rapid keystrokes must coalesce into exactly 1 render');
  assert.equal(exportBtn.disabled, false, '#export must re-enable after debounced render completes');
  assert.ok(app.queryUpdates.at(-1)?.includes('q=chemistry'), 'URL query syncs after debounced render');

  // Changing a filter while a people debounce timer is pending must cancel the timer and render once immediately.
  listEl.resetWrites();
  app.typeQuery('catalysis');
  assert.equal(exportBtn.disabled, true);
  assert.equal(app.clock.pendingCount, 1);

  await app.setSelect('province', 'ON');
  assert.equal(app.clock.pendingCount, 0, 'filter change must cancel pending people debounce timer');
  assert.equal(listEl.innerHtmlWrites, 1, 'filter change must render immediately');
  assert.equal(exportBtn.disabled, false);

  app.clock.advance(500);
  await flushMicrotasks();
  assert.equal(listEl.innerHtmlWrites, 1, 'cancelled debounce timer must not trigger a duplicate render');

  // Clicking #reset while a people debounce timer is pending must cancel the timer and clear query.
  listEl.resetWrites();
  app.typeQuery('quantum');
  assert.equal(exportBtn.disabled, true);
  assert.equal(app.clock.pendingCount, 1);

  app.elements.get('reset').onclick();
  await flushMicrotasks();
  assert.equal(app.clock.pendingCount, 0, 'reset must cancel pending people debounce timer');
  assert.equal(app.elements.get('query').value, '');
  assert.equal(listEl.innerHtmlWrites, 1);
  assert.equal(exportBtn.disabled, false);

  app.clock.advance(500);
  await flushMicrotasks();
  assert.equal(listEl.innerHtmlWrites, 1, 'reset-cancelled timer must not fire later');

  // Works mode continues to debounce by 180 ms and disable #export while pending.
  await app.clickMode('works');
  app.worksCalls.length = 0;
  listEl.resetWrites();
  app.typeQuery('df');
  app.clock.advance(50);
  app.typeQuery('dft');
  assert.equal(exportBtn.disabled, true);
  assert.equal(app.worksCalls.length, 0);
  app.clock.advance(180);
  await flushMicrotasks();
  assert.equal(app.worksCalls.length, 1, 'works mode coalesces rapid keystrokes into 1 corpus.find call');
  assert.equal(exportBtn.disabled, false);
});

test('benchmark: hoisted Intl.Collator with deferred tie-breakers and debounce speeds up 5,508-profile sorting and typing', () => {
  const { scholars, texts, norm } = buildBaselineDataset();

  const medianMs = (fn, runs = 3) => {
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

  const results = {};
  for (const sort of ['papers', 'grants', 'province', 'name']) {
    const baseCmp = makeBaselineComparator({ sort });
    const optCmp = makeOptimizedComparator({ sort });
    const baseMs = medianMs(() => scholars.slice().sort(baseCmp));
    const optMs = medianMs(() => scholars.slice().sort(optCmp));
    results[sort] = { baseMs, optMs, speedup: baseMs / optMs };
  }

  // Simulate 9-keystroke typing of "chemistry" in people mode (sort=papers).
  const word = 'chemistry';
  const prefixes = Array.from({ length: word.length }, (_, i) => norm(word.slice(0, i + 1)));
  const filterAndSort = (q, cmp) =>
    scholars.filter((p) => p.text.includes(q) || texts[p.school.slug].includes(q)).sort(cmp);

  const baseCmpPapers = makeBaselineComparator({ sort: 'papers' });
  const optCmpPapers = makeOptimizedComparator({ sort: 'papers' });

  const typingBaseMs = medianMs(() => {
    for (const q of prefixes) filterAndSort(q, baseCmpPapers);
  }, 3);
  const typingOptSyncMs = medianMs(() => {
    for (const q of prefixes) filterAndSort(q, optCmpPapers);
  }, 3);
  const typingOptDebouncedMs = medianMs(() => {
    filterAndSort(prefixes.at(-1), optCmpPapers);
  }, 5);

  console.log(
    `[canada directory benchmark on ${scholars.length} profiles]\n` +
      Object.entries(results)
        .map(([k, r]) => `  sort=${k}: ${r.baseMs.toFixed(2)}ms -> ${r.optMs.toFixed(2)}ms (${r.speedup.toFixed(1)}x)`)
        .join('\n') +
      `\n  9-keystroke "chemistry": ${typingBaseMs.toFixed(2)}ms (sync baseline) -> ` +
      `${typingOptSyncMs.toFixed(2)}ms (sync opt, ${(typingBaseMs / typingOptSyncMs).toFixed(1)}x) -> ` +
      `${typingOptDebouncedMs.toFixed(2)}ms (debounced opt, ${(typingBaseMs / typingOptDebouncedMs).toFixed(1)}x)`
  );

  for (const sort of ['papers', 'grants', 'province', 'name']) {
    assert.ok(
      results[sort].optMs < results[sort].baseMs,
      `sort=${sort}: optimized (${results[sort].optMs.toFixed(2)}ms) must beat baseline (${results[sort].baseMs.toFixed(2)}ms)`
    );
  }
  assert.ok(
    results.papers.optMs < 50,
    `sort=papers optimized (${results.papers.optMs.toFixed(2)}ms) should stay well under 50ms`
  );
  assert.ok(
    typingOptDebouncedMs < typingBaseMs,
    `debounced typing (${typingOptDebouncedMs.toFixed(2)}ms) must beat baseline (${typingBaseMs.toFixed(2)}ms)`
  );
});
