import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const CANADA = join(PUBLIC, 'research-atlas', 'app', 'canada');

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

function loadGraphModule() {
  const context = {
    CA: {
      L: (zh) => zh,
      $: () => null,
      label: (s) => s.zh || s.name,
      esc: (s) => String(s ?? ''),
      fids: ['26', '31', '16'],
      fields: { 26: '数学', 31: '物理', 16: '化学', other: '跨学科补充' },
      num: (n) => String(n),
      motion: 'instant',
    },
  };
  vm.createContext(context);
  vm.runInContext(readFileSync(join(CANADA, 'graph.js'), 'utf8'), context);
  return context.CA;
}

test('profile-backed main and topics graphs match works-based builder across top 5 Canadian schools', () => {
  const { network, needsWorks } = loadGraphModule();
  const idx = JSON.parse(readFileSync(join(CANADA, 'data', 'index.json'), 'utf8'));

  for (const slug of ['uoft', 'ubc', 'mcgill', 'waterloo', 'ualberta']) {
    const detail = JSON.parse(readFileSync(join(CANADA, slug, 'profile.json'), 'utf8'));
    const works = JSON.parse(readFileSync(join(CANADA, slug, 'papers.json'), 'utf8'));
    const school = idx.schools[slug];
    const baseModel = {
      school,
      schools: idx.schools,
      detail,
      localName: (id) => detail.people[id]?.name || detail.bylines[id] || id,
    };

    assert.equal(needsWorks(baseModel, 'main'), false, `${slug}: main should not require works`);
    assert.equal(needsWorks(baseModel, 'topics'), false, `${slug}: topics should not require works`);
    assert.equal(needsWorks(baseModel, 'papers'), true, `${slug}: papers should require works`);
    assert.equal(needsWorks(baseModel, '26'), true, `${slug}: field 26 should require works`);

    for (const view of ['main', 'topics']) {
      const fromProfile = network({ ...baseModel, works: null, worksLoaded: false }, view);
      const fromWorks = network({ ...baseModel, works, worksLoaded: true }, view);

      assert.equal(fromProfile.verts.length, fromWorks.verts.length, `${slug} ${view}: node count mismatch`);
      assert.equal(fromProfile.lines.length, fromWorks.lines.length, `${slug} ${view}: edge count mismatch`);

      const topPeople = (res) =>
        res.verts
          .filter((v) => v.type === 'person')
          .sort((a, b) => b.n - a.n || a.id.localeCompare(b.id))
          .slice(0, 10)
          .map((v) => v.id);
      assert.deepEqual(topPeople(fromProfile), topPeople(fromWorks), `${slug} ${view}: top 10 people IDs mismatch`);

      if (view === 'main') {
        const pIds = new Set(fromProfile.verts.map((v) => v.id));
        const wIds = new Set(fromWorks.verts.map((v) => v.id));
        assert.deepEqual([...pIds].sort(), [...wIds].sort(), `${slug} main: exact node ID set mismatch`);
      }
    }
  }

  // Byline-only school (uq) must require works for main/topics
  const uqDetail = JSON.parse(readFileSync(join(CANADA, 'uq', 'profile.json'), 'utf8'));
  assert.equal(needsWorks({ detail: uqDetail }, 'main'), true, 'uq: byline-only school must require works for main');
  assert.equal(needsWorks({ detail: uqDetail }, 'topics'), true, 'uq: byline-only school must require works for topics');
});

const pw = loadPlaywright();
const chromePath = findChrome();

test(
  'browser E2E: Canada school pages lazy-load papers.json, deduplicate requests, guard races, recover from errors, and preserve deep links',
  { skip: !pw || !chromePath ? 'playwright-core or Chrome not available' : false },
  async () => {
    const { server, baseUrl } = await startStaticServer();
    const browser = await pw.chromium.launch({
      executablePath: chromePath,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });

    const idx = JSON.parse(readFileSync(join(CANADA, 'data', 'index.json'), 'utf8'));
    const uoftWorks = JSON.parse(readFileSync(join(CANADA, 'uoft', 'papers.json'), 'utf8'));
    const sampleWorkId = uoftWorks[0][0];
    const zeroPaperSlug = Object.keys(idx.schools).find((k) => idx.schools[k].papers === 0);

    try {
      // 1. Default uoft boot: 0 requests to papers.json; profile views & tabs stay at 0; clicking researcher fetches once
      {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
        const page = await ctx.newPage();
        const pageErrors = [];
        page.on('pageerror', (e) => pageErrors.push(String(e)));

        let papersRequests = 0;
        let releasePapers;
        const papersGate = new Promise((res) => { releasePapers = res; });
        await page.route('**/uoft/papers.json', async (route) => {
          papersRequests++;
          await papersGate;
          await route.continue();
        });

        await page.goto(`${baseUrl}/research-atlas/app/canada/uoft/index.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => {
          const count = document.getElementById('net-count')?.textContent || '';
          const rows = document.querySelectorAll('#records .person-record').length;
          return count.includes('660') && rows > 0 && !document.getElementById('loading');
        }, null, { timeout: 20000 });

        assert.equal(papersRequests, 0, 'uoft initial load must make 0 requests to papers.json');

        // Verify works tab displays school.papers count from index.json without fetching papers.json
        const worksTabText = await page.locator('#tabs [data-tab="works"]').textContent();
        assert.ok(worksTabText.includes('16,531'), `Expected works tab count 16,531, got: ${worksTabText}`);

        // Switch through profile-only graph views and catalog tabs: still 0 papers.json requests
        await page.selectOption('#network', 'topics');
        await page.waitForFunction(() => (document.getElementById('net-count')?.textContent || '').includes('474'));
        await page.selectOption('#network', 'coauthor');
        await page.locator('#tabs [data-tab="funding"]').click();
        await page.waitForFunction(() => document.querySelectorAll('#records .paper-item').length > 0);
        await page.locator('#tabs [data-tab="people"]').click();
        await page.waitForFunction(() => document.querySelectorAll('#records .person-record').length > 0);
        assert.equal(papersRequests, 0, 'Profile-only views and tabs must not fetch papers.json');

        // Clicking a researcher renders profile metadata immediately and shows loading indicator for works
        await page.locator('#records .person-record .record-link').first().click();
        await page.waitForFunction(() => {
          const info = document.getElementById('info')?.textContent || '';
          return info.includes('正在载入论文记录') && info.includes('研究主题');
        });
        assert.equal(papersRequests, 1, 'Selecting a researcher must trigger exactly 1 papers.json fetch');

        // Release papers.json -> inspector populates selected works
        releasePapers();
        await page.waitForFunction(() => (document.getElementById('info')?.textContent || '').includes('查看相关论文'), null, { timeout: 20000 });

        // Subsequent works tab and papers graph view reuse cached data with 0 additional fetches
        await page.locator('#tabs [data-tab="works"]').click();
        await page.waitForFunction(() => document.querySelectorAll('#records .paper-item').length > 0);
        await page.selectOption('#network', 'papers');
        await page.waitForFunction(() => (document.getElementById('net-count')?.textContent || '').includes('个节点'));
        assert.equal(papersRequests, 1, 'Subsequent works tab and papers view must reuse cached papers.json');
        assert.deepEqual(pageErrors, [], 'uoft interactive flow must have zero page errors');
        await ctx.close();
      }

      // 2. Single-flight deduplication & race guard when switching away before papers.json resolves
      {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
        const page = await ctx.newPage();
        const pageErrors = [];
        page.on('pageerror', (e) => pageErrors.push(String(e)));

        let papersRequests = 0;
        let releasePapers;
        const papersGate = new Promise((res) => { releasePapers = res; });
        await page.route('**/uoft/papers.json', async (route) => {
          papersRequests++;
          await papersGate;
          await route.continue();
        });

        await page.goto(`${baseUrl}/research-atlas/app/canada/uoft/index.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => (document.getElementById('net-count')?.textContent || '').includes('660'));

        // Request both works tab and papers graph while papers.json is gated
        await page.locator('#tabs [data-tab="works"]').click();
        await page.selectOption('#network', 'papers');
        await page.waitForFunction(() => {
          return (
            (document.getElementById('records')?.textContent || '').includes('正在载入论文列表') &&
            (document.getElementById('graph-board')?.textContent || '').includes('正在载入论文')
          );
        });
        assert.equal(papersRequests, 1, 'Concurrent works tab + papers graph must share a single papers.json request');

        // Switch away to coauthor graph and people tab before resolving
        await page.selectOption('#network', 'coauthor');
        await page.locator('#tabs [data-tab="people"]').click();
        const coauthorCount = await page.locator('#net-count').textContent();

        releasePapers();
        await page.waitForTimeout(400);
        assert.equal(await page.locator('#net-count').textContent(), coauthorCount, 'Stale papers view must not overwrite coauthor view');
        assert.equal(await page.locator('#tabs [data-tab="people"]').getAttribute('aria-pressed'), 'true', 'Stale works tab must not overwrite people tab');
        assert.deepEqual(pageErrors, [], 'Race guard test must have zero page errors');
        await ctx.close();
      }

      // 3. Error recovery: failed papers.json renders retry UI in requesting panel and succeeds on retry
      {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
        const page = await ctx.newPage();
        const pageErrors = [];
        page.on('pageerror', (e) => pageErrors.push(String(e)));

        let attempts = 0;
        await page.route('**/uoft/papers.json', async (route) => {
          attempts++;
          if (attempts === 1) {
            await route.fulfill({ status: 500, body: 'Server Error' });
          } else {
            await route.continue();
          }
        });

        await page.goto(`${baseUrl}/research-atlas/app/canada/uoft/index.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => (document.getElementById('net-count')?.textContent || '').includes('660'));

        await page.locator('#tabs [data-tab="works"]').click();
        await page.waitForSelector('#records [data-retry-works]');
        assert.equal(attempts, 1, 'Failed works load should attempt once');
        // Graph stays intact despite works fetch failure
        assert.ok((await page.locator('#net-count').textContent()).includes('660'));

        // Retry succeeds
        await page.locator('#records [data-retry-works]').click();
        await page.waitForFunction(() => document.querySelectorAll('#records .paper-item').length > 0, null, { timeout: 20000 });
        assert.equal(attempts, 2, 'Retry button should trigger second fetch');
        assert.deepEqual(pageErrors, [], 'Error recovery must not throw uncaught page errors');
        await ctx.close();
      }

      // 4. Byline-only school (uq), deep links (?tab=works, ?view=papers, ?item=W...), and 0-paper school
      {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
        const page = await ctx.newPage();
        const pageErrors = [];
        page.on('pageerror', (e) => pageErrors.push(String(e)));

        // uq (byline-only)
        await page.goto(`${baseUrl}/research-atlas/app/canada/uq/index.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => {
          const count = document.getElementById('net-count')?.textContent || '';
          const info = document.getElementById('info')?.textContent || '';
          return count.includes('个节点') && !count.includes('载入') && info.includes('署名作者');
        }, null, { timeout: 15000 });

        // Deep link ?tab=works
        await page.goto(`${baseUrl}/research-atlas/app/canada/uoft/index.html?tab=works`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => document.querySelectorAll('#records .paper-item').length > 0, null, { timeout: 20000 });

        // Deep link ?view=papers
        await page.goto(`${baseUrl}/research-atlas/app/canada/uoft/index.html?view=papers`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => {
          const count = document.getElementById('net-count')?.textContent || '';
          return count.includes('个节点') && !count.includes('载入');
        }, null, { timeout: 20000 });

        // Deep link ?item=W...
        await page.goto(`${baseUrl}/research-atlas/app/canada/uoft/index.html?item=${encodeURIComponent(sampleWorkId)}`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => (document.getElementById('info')?.textContent || '').includes('论文'), null, { timeout: 20000 });

        // Zero-paper school must not request papers.json
        let zeroPaperRequests = 0;
        page.on('request', (req) => {
          if (req.url().endsWith('/papers.json')) zeroPaperRequests++;
        });
        await page.goto(`${baseUrl}/research-atlas/app/canada/${zeroPaperSlug}/index.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 10000 });
        assert.equal(zeroPaperRequests, 0, `${zeroPaperSlug}: 0-paper school must never request papers.json`);

        assert.deepEqual(pageErrors, [], 'Byline-only, deep-link, and 0-paper checks must have zero page errors');
        await ctx.close();
      }
    } finally {
      await browser.close();
      server.close();
    }
  },
);
