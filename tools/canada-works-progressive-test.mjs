import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const CANADA_DIR = join(PUBLIC, 'research-atlas', 'app', 'canada');
const DATA_DIR = join(CANADA_DIR, 'data');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const normFn = (s) =>
  String(s || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’'·“”’‐‑‒–—.?,:/_\-\s]+/gu, '')
    .replace(/ø/g, 'o')
    .replace(/ł/g, 'l');

const fids = ['26', '31', '16'];
const pNames = {
  AB: ['阿尔伯塔省', 'Alberta'], BC: ['不列颠哥伦比亚省', 'British Columbia'],
  MB: ['曼尼托巴省', 'Manitoba'], NB: ['新不伦瑞克省', 'New Brunswick'],
  NL: ['纽芬兰与拉布拉多省', 'Newfoundland and Labrador'], NS: ['新斯科舍省', 'Nova Scotia'],
  ON: ['安大略省', 'Ontario'], PE: ['爱德华王子岛省', 'Prince Edward Island'],
  QC: ['魁北克省', 'Québec'], SK: ['萨斯喀彻温省', 'Saskatchewan'],
  NT: ['西北地区', 'Northwest Territories'], NU: ['努纳武特地区', 'Nunavut'], YT: ['育空地区', 'Yukon'],
};

const indexData = JSON.parse(readFileSync(join(DATA_DIR, 'index.json'), 'utf8'));
const topicsData = JSON.parse(readFileSync(join(DATA_DIR, 'topics.json'), 'utf8'));
const rawShards = new Map(
  indexData.years.map((y) => [String(y), JSON.parse(readFileSync(join(DATA_DIR, `find-${y}.json`), 'utf8'))]),
);

const schoolTexts = Object.fromEntries(
  Object.values(indexData.schools).map((s) => [
    s.slug,
    normFn([
      s.name, s.zh, s.aliases, s.slug, s.city, s.province,
      ...(pNames[s.province] || []), s.affiliation,
      ...s.directory.flatMap((r) => [r.name, r.city, r.province]),
    ].join(' ')),
  ]),
);

const makeInScope = (scope) => (s) =>
  scope === 'all' ||
  (scope === 'members'
    ? s.member
    : scope === 'active'
      ? s.core > 0
      : scope === 'new'
        ? s && s.group === 'university' && !s.legacy
        : scope === s.group);

function loadPublicationsModule() {
  const fetched = [];
  let normCalls = 0;
  let lastCsv = null;
  const CA = {
    L: (_zh, en) => en,
    esc: (v) => String(v ?? ''),
    label: (s) => s.name,
    fields: { 26: 'Mathematics', 31: 'Physics', 16: 'Chemistry', other: 'Other fields' },
    fids,
    url: (slug, q = {}) => `${slug}/?${new URLSearchParams(q)}`,
    norm: (s) => {
      normCalls++;
      return normFn(s);
    },
    num: (n) => Number(n || 0).toLocaleString('en-CA'),
    external: (href, name) => (href ? `<a href="${href}">${name}</a>` : ''),
    doi: (v) => (v ? `https://doi.org/${v.split('/').map(encodeURIComponent).join('/')}` : ''),
    OA: (id) => `https://openalex.org/${encodeURIComponent(id)}`,
    pill: (f) => `<span>${f}</span>`,
    load: async (name) => {
      fetched.push(name);
      if (name === 'data/topics.json') return topicsData;
      const m = /^data\/find-(\d{4})\.json$/.exec(name);
      if (m && rawShards.has(m[1])) return rawShards.get(m[1]);
      throw new Error(`Unexpected CA.load(${name})`);
    },
    csv: (name, header, rows) => {
      lastCsv = { name, header, rows };
    },
  };
  const code = readFileSync(join(CANADA_DIR, 'publications.js'), 'utf8');
  new Function('CA', code)(CA);
  const corpus = CA.publications(indexData, schoolTexts);
  return {
    corpus,
    fetched,
    getNormCalls: () => normCalls,
    resetNormCalls: () => { normCalls = 0; },
    getLastCsv: () => lastCsv,
  };
}

// Reference baseline implementation matching pre-optimization publications.js
function baselineFind({ year, region, field, terms, sort, inScope }) {
  const { schools, years } = indexData;
  const targetYears = year ? [String(year)] : years.map(String);
  const match = (t) => terms.some((q) => t.includes(q));
  const matches = new Set(Object.keys(schoolTexts).filter((k) => match(schoolTexts[k])));
  const rows = [];
  for (const y of targetYears) {
    for (const [id, d, title, date, c, topic, keys] of rawShards.get(y)) {
      const tag = topicsData[topic];
      const rowField = fids.includes(tag?.[3]) ? tag[3] : 'other';
      if (field && rowField !== field) continue;
      if (!keys.some((k) => inScope(schools[k]) && (!region || schools[k].province === region))) continue;
      if (terms.length) {
        const text = normFn([id, d, title, tag?.[0], tag?.[2]].join(' '));
        if (!match(text) && !keys.some((k) => matches.has(k))) continue;
      }
      rows.push({ id, d, title, date, c, keys, topic: tag?.[0] || '', field: rowField });
    }
  }
  const newest = (a, b) => b.date.localeCompare(a.date) || b.c - a.c;
  if (sort === 'cited') rows.sort((a, b) => b.c - a.c || newest(a, b));
  else if (sort === 'oldest') rows.sort((a, b) => a.date.localeCompare(b.date) || b.c - a.c);
  else rows.sort(newest);
  return rows;
}

test('static checks: publications.js and directory.js have progressive loading, lazy norm, and cached pagination', () => {
  const pubs = readFileSync(join(CANADA_DIR, 'publications.js'), 'utf8');
  const dir = readFileSync(join(CANADA_DIR, 'directory.js'), 'utf8');
  assert.ok(!pubs.includes('localeCompare'), 'publications.js must not use localeCompare');
  assert.ok(pubs.includes('text:null'), 'publications.js must defer norm() with text:null');
  assert.ok(pubs.includes('const sortedCache = new Map()'), 'publications.js must cache per-shard sorted arrays');
  assert.ok(pubs.includes('if(rows.length>=limit)break;'), 'publications.js must stop fetching shards once limit is met');
  assert.ok(dir.includes('currentWorksKey'), 'directory.js must cache works filter key');
  assert.ok(dir.includes('function renderPage(terms)'), 'directory.js must separate pagination rendering from filtering');
  assert.ok(dir.includes('limit:need'), 'directory.js must pass progressive page limit to corpus.find');
});

test('progressive initial load fetches only find-2026.json + topics.json and performs 0 norm() calls', async () => {
  const env = loadPublicationsModule();
  const rows = await env.corpus.find({
    year: '',
    region: '',
    field: '',
    terms: [],
    sort: 'newest',
    inScope: makeInScope('all'),
    limit: 24,
  });
  assert.deepEqual(env.fetched, ['data/find-2026.json', 'data/topics.json']);
  assert.equal(env.getNormCalls(), 0, 'opening works tab without a query must not call CA.norm()');
  assert.equal(rows.length, rawShards.get('2026').length);

  // Verify exact parity with baseline top 24 rows
  const expected = baselineFind({
    year: '',
    region: '',
    field: '',
    terms: [],
    sort: 'newest',
    inScope: makeInScope('all'),
  });
  assert.equal(expected.length, indexData.totals.papers);
  assert.deepEqual(
    rows.slice(0, 24).map((r) => r.id),
    expected.slice(0, 24).map((r) => r.id),
  );
  assert.deepEqual(
    rows.slice(0, 24).map((r) => [r.date, r.c, r.field, r.topic]),
    expected.slice(0, 24).map((r) => [r.date, r.c, r.field, r.topic]),
  );

  // Crossing shard boundary (limit > 2026 count) fetches only 2025 next
  const page800Rows = await env.corpus.find({
    year: '',
    region: '',
    field: '',
    terms: [],
    sort: 'newest',
    inScope: makeInScope('all'),
    limit: 20000,
  });
  assert.deepEqual(env.fetched, ['data/find-2026.json', 'data/topics.json', 'data/find-2025.json']);
  assert.equal(env.getNormCalls(), 0);
  assert.deepEqual(
    page800Rows.slice(18890, 18920).map((r) => r.id),
    expected.slice(18890, 18920).map((r) => r.id),
  );
});

test('oldest sort progressive load fetches only find-2019.json + topics.json with 0 norm() calls', async () => {
  const env = loadPublicationsModule();
  const rows = await env.corpus.find({
    year: '',
    region: '',
    field: '',
    terms: [],
    sort: 'oldest',
    inScope: makeInScope('all'),
    limit: 24,
  });
  assert.deepEqual(env.fetched, ['data/find-2019.json', 'data/topics.json']);
  assert.equal(env.getNormCalls(), 0);

  const expected = baselineFind({
    year: '',
    region: '',
    field: '',
    terms: [],
    sort: 'oldest',
    inScope: makeInScope('all'),
  });
  assert.deepEqual(
    rows.slice(0, 48).map((r) => r.id),
    expected.slice(0, 48).map((r) => r.id),
  );
});

test('functional equivalence across all sort orders, filters, accented text queries, and CSV export', async () => {
  const env = loadPublicationsModule();
  const cases = [
    { name: 'newest all', year: '', region: '', field: '', terms: [], sort: 'newest', scope: 'all' },
    { name: 'oldest all', year: '', region: '', field: '', terms: [], sort: 'oldest', scope: 'all' },
    { name: 'cited all', year: '', region: '', field: '', terms: [], sort: 'cited', scope: 'all' },
    { name: 'single year newest', year: '2024', region: '', field: '', terms: [], sort: 'newest', scope: 'all' },
    { name: 'single year cited', year: '2022', region: '', field: '', terms: [], sort: 'cited', scope: 'all' },
    { name: 'field chemistry', year: '', region: '', field: '16', terms: [], sort: 'newest', scope: 'all' },
    { name: 'field math', year: '', region: '', field: '26', terms: [], sort: 'oldest', scope: 'all' },
    { name: 'province ON', year: '', region: 'ON', field: '', terms: [], sort: 'newest', scope: 'all' },
    { name: 'province QC + field physics', year: '', region: 'QC', field: '31', terms: [], sort: 'cited', scope: 'all' },
    { name: 'scope members', year: '', region: '', field: '', terms: [], sort: 'newest', scope: 'members' },
    { name: 'scope new', year: '', region: '', field: '', terms: [], sort: 'newest', scope: 'new' },
    { name: 'text ASCII', year: '', region: '', field: '', terms: [normFn('catalysis')], sort: 'newest', scope: 'all' },
    { name: 'text accented Schrödinger', year: '', region: '', field: '', terms: [normFn('Schrödinger')], sort: 'newest', scope: 'all' },
    { name: 'text accented Québec', year: '', region: '', field: '', terms: [normFn('Québec')], sort: 'cited', scope: 'all' },
    { name: 'text accented Montréal', year: '', region: '', field: '16', terms: [normFn('Montréal')], sort: 'newest', scope: 'all' },
    { name: 'text Chinese translation terms', year: '', region: '', field: '', terms: [normFn('量子化学'), 'quantumchemistry', 'densityfunctionaltheory'], sort: 'newest', scope: 'all' },
  ];

  for (const c of cases) {
    const inScope = makeInScope(c.scope);
    const actual = await env.corpus.find({
      year: c.year,
      region: c.region,
      field: c.field,
      terms: c.terms,
      sort: c.sort,
      inScope,
    });
    const expected = baselineFind({
      year: c.year,
      region: c.region,
      field: c.field,
      terms: c.terms,
      sort: c.sort,
      inScope,
    });
    assert.equal(actual.length, expected.length, `${c.name}: row count mismatch`);
    for (let i = 0; i < expected.length; i++) {
      if (actual[i].id !== expected[i].id) {
        assert.fail(`${c.name}: row ${i} mismatch: got ${actual[i].id}, expected ${expected[i].id}`);
      }
    }
  }

  // Verify lazy norm() result is cached on rows: repeating an all-year text query performs 0 new norm() calls
  env.resetNormCalls();
  const repeat = await env.corpus.find({
    year: '',
    region: '',
    field: '',
    terms: [normFn('Schrödinger')],
    sort: 'newest',
    inScope: makeInScope('all'),
  });
  assert.ok(repeat.length > 0);
  assert.equal(env.getNormCalls(), 0, 'cached lazy row.text must avoid recomputing norm() on subsequent searches');

  // Verify CSV export columns and values match baseline
  const chem2026 = await env.corpus.find({
    year: '2026',
    region: '',
    field: '16',
    terms: [],
    sort: 'newest',
    inScope: makeInScope('all'),
  });
  env.corpus.download(chem2026.slice(0, 5));
  const csv = env.getLastCsv();
  assert.equal(csv.name, 'canada-works');
  assert.deepEqual(csv.header, ['title', 'date', 'field', 'topic', 'institutions', 'citations', 'DOI', 'OpenAlex']);
  assert.equal(csv.rows.length, 5);
  assert.equal(csv.rows[0][0], chem2026[0].title);
  assert.equal(csv.rows[0][1], chem2026[0].date);
  assert.equal(csv.rows[0][2], '16');
});

function buildPublicFileMap(dir, urlPrefix = '', map = new Map()) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    const entryUrl = `${urlPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      buildPublicFileMap(fullPath, entryUrl, map);
    } else if (entry.isFile()) {
      map.set(entryUrl, fullPath);
      if (entry.name === 'index.html') {
        map.set(`${urlPrefix}/`, fullPath);
        if (urlPrefix) map.set(urlPrefix, fullPath);
      }
    }
  }
  return map;
}

function startStaticServer() {
  const publicFiles = buildPublicFileMap(PUBLIC);
  return new Promise((resolveServer) => {
    const server = createServer((req, res) => {
      let urlPath;
      try {
        urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
      } catch {
        res.writeHead(400);
        res.end('Bad request');
        return;
      }
      const filePath = publicFiles.get(urlPath);
      if (!filePath) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const type = MIME[extname(filePath).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type });
      res.end(readFileSync(filePath));
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolveServer({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function loadPlaywright() {
  try {
    const req = createRequire(import.meta.url);
    return req('./e2e/node_modules/playwright-core');
  } catch {
    return null;
  }
}

function findChrome() {
  for (const candidate of [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ]) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return undefined;
}

const pw = loadPlaywright();
const chromePath = findChrome();

test(
  'browser E2E: Canada works tab fetches only find-2026.json, caches page clicks without calling corpus.find, and loads remaining shards on cited/search/CSV export',
  { skip: !pw || !chromePath ? 'playwright-core or Chrome not available' : false },
  async () => {
    const { server, baseUrl } = await startStaticServer();
    const browser = await pw.chromium.launch({
      executablePath: chromePath,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    try {
      // 1. Progressive open + cached pagination + oldest + field + cited + search
      {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
        const page = await ctx.newPage();
        const pageErrors = [];
        page.on('pageerror', (err) => pageErrors.push(String(err)));

        const dataRequests = [];
        page.on('request', (req) => {
          const u = req.url();
          if (u.includes('/canada/data/') && u.endsWith('.json')) {
            dataRequests.push(u.slice(u.lastIndexOf('/data/') + 1));
          }
        });

        // Wrap CA.publications to count corpus.find() calls and CA.norm() calls on publication rows
        await page.addInitScript(() => {
          window.__findCalls = 0;
          let origPubs;
          const wrapPubs = (fn) => function (...args) {
            const inst = fn.apply(this, args);
            const origFind = inst.find;
            inst.find = function (...fArgs) {
              window.__findCalls++;
              return origFind.apply(this, fArgs);
            };
            return inst;
          };
          Object.defineProperty(window, 'CA', {
            configurable: true,
            set(val) {
              Object.defineProperty(window, 'CA', { value: val, writable: true, configurable: true });
              Object.defineProperty(val, 'publications', {
                configurable: true,
                get() { return origPubs; },
                set(fn) { origPubs = wrapPubs(fn); },
              });
            },
          });
        });

        await page.goto(`${baseUrl}/research-atlas/app/canada/index.html?mode=works&lang=en`, {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        });
        await page.waitForFunction(() => document.querySelectorAll('#list .paper-item').length === 24, null, { timeout: 20000 });

        const shardRequests = dataRequests.filter((r) => r.startsWith('data/find-'));
        assert.deepEqual(shardRequests, ['data/find-2026.json'], 'initial works tab load must fetch ONLY find-2026.json');
        assert.ok(dataRequests.includes('data/topics.json'));
        assert.equal(await page.evaluate(() => window.__findCalls), 1, 'initial render calls corpus.find once');

        const initialCount = await page.locator('#count').textContent();
        assert.equal(initialCount.trim(), '117,493 works');
        const initialPager = await page.locator('.pager span').textContent();
        assert.equal(initialPager.trim(), '1 / 4896');

        const page1FirstHref = await page.locator('#list .paper-item .record-link').first().getAttribute('href');

        // Click Next (Page 2) — must NOT call corpus.find() and must NOT fetch any new shard
        await page.locator('.pager button[data-page="2"]').click();
        await page.waitForFunction(() => document.querySelector('.pager span')?.textContent?.trim() === '2 / 4896');
        assert.equal(await page.evaluate(() => window.__findCalls), 1, 'page 2 click must NOT re-run corpus.find()');
        assert.deepEqual(
          dataRequests.filter((r) => r.startsWith('data/find-')),
          ['data/find-2026.json'],
          'page 2 click must not fetch additional shards',
        );
        const page2FirstHref = await page.locator('#list .paper-item .record-link').first().getAttribute('href');
        assert.notEqual(page2FirstHref, page1FirstHref, 'page 2 must render different rows from page 1');
        assert.ok(page.url().includes('page=2'), 'URL must update to page=2');

        // Click Previous (Page 1) — still cached, 0 additional corpus.find() calls
        await page.locator('.pager button[data-page="1"]').click();
        await page.waitForFunction(() => document.querySelector('.pager span')?.textContent?.trim() === '1 / 4896');
        assert.equal(await page.evaluate(() => window.__findCalls), 1, 'page 1 click must NOT re-run corpus.find()');
        assert.equal(
          await page.locator('#list .paper-item .record-link').first().getAttribute('href'),
          page1FirstHref,
        );

        // Filter by Chemistry (field=16) — uses totals.fields["16"] and only find-2026.json
        await page.selectOption('#field', '16');
        await page.waitForFunction(() => document.querySelector('#count')?.textContent?.trim() === '12,550 works');
        assert.deepEqual(
          dataRequests.filter((r) => r.startsWith('data/find-')),
          ['data/find-2026.json'],
          'subject filter on newest must reuse find-2026.json without fetching older shards',
        );

        // Switch sort to oldest — fetches only find-2019.json next
        await page.selectOption('#field', '');
        await page.waitForFunction(() => document.querySelector('#count')?.textContent?.trim() === '117,493 works');
        await page.selectOption('#sort', 'oldest');
        await page.waitForFunction(() => {
          const meta = document.querySelector('#list .paper-item .pub-meta span:last-child')?.textContent || '';
          return meta.startsWith('2019-');
        }, null, { timeout: 15000 });
        assert.deepEqual(
          dataRequests.filter((r) => r.startsWith('data/find-')),
          ['data/find-2026.json', 'data/find-2019.json'],
          'switching to oldest must fetch only find-2019.json',
        );

        // Switch sort to cited — loads all remaining shards automatically
        await page.selectOption('#sort', 'cited');
        await page.waitForFunction(() => {
          const meta = document.querySelector('#list .paper-item .pub-meta span:last-child')?.textContent || '';
          return meta.includes('citations') && document.querySelectorAll('#list .paper-item').length === 24;
        }, null, { timeout: 20000 });
        const uniqueShardsAfterCited = new Set(dataRequests.filter((r) => r.startsWith('data/find-')));
        assert.equal(uniqueShardsAfterCited.size, 8, 'sort=cited must load all 8 year shards');

        // Accented text query works and renders matching works
        await page.fill('#query', 'Québec');
        await page.waitForFunction(() => {
          const c = document.querySelector('#count')?.textContent?.trim() || '';
          return c.endsWith('works') && c !== '117,493 works' && c !== 'Searching works…';
        }, null, { timeout: 20000 });
        assert.ok((await page.locator('#list .paper-item').count()) > 0);
        assert.deepEqual(pageErrors, [], 'no page errors during works navigation');
        await ctx.close();
      }

      // 2. CSV export from fresh progressive page-1 load fetches remaining shards and exports full corpus
      {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
        const page = await ctx.newPage();
        const pageErrors = [];
        page.on('pageerror', (err) => pageErrors.push(String(err)));

        const shardRequests = [];
        page.on('request', (req) => {
          const u = req.url();
          if (u.includes('/canada/data/find-') && u.endsWith('.json')) {
            shardRequests.push(u.slice(u.lastIndexOf('/data/') + 1));
          }
        });

        await page.addInitScript(() => {
          window.__csvExport = null;
          let origCsv;
          Object.defineProperty(window, 'CA', {
            configurable: true,
            set(val) {
              Object.defineProperty(window, 'CA', { value: val, writable: true, configurable: true });
              origCsv = val.csv;
              val.csv = (name, header, rows) => {
                window.__csvExport = { name, header, count: rows.length };
              };
            },
          });
        });

        await page.goto(`${baseUrl}/research-atlas/app/canada/index.html?mode=works&lang=en`, {
          waitUntil: 'domcontentloaded',
          timeout: 30000,
        });
        await page.waitForFunction(() => document.querySelectorAll('#list .paper-item').length === 24, null, { timeout: 20000 });
        assert.deepEqual(shardRequests, ['data/find-2026.json']);

        await page.locator('#export').click();
        await page.waitForFunction(() => window.__csvExport !== null, null, { timeout: 20000 });
        const exported = await page.evaluate(() => window.__csvExport);
        assert.equal(exported.name, 'canada-works');
        assert.equal(exported.count, indexData.totals.papers, 'CSV export must download all 117,493 matching rows');
        assert.equal(new Set(shardRequests).size, 8, 'CSV export must load all remaining year shards');
        assert.deepEqual(pageErrors, []);
        await ctx.close();
      }
    } finally {
      await browser.close();
      server.close();
    }
  },
);
