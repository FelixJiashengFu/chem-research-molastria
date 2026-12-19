import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const ATLAS = join(PUBLIC, 'research-atlas', 'app');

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

function findSchoolPages(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) findSchoolPages(p, out);
    else if (e.name.endsWith('.html')) {
      const html = readFileSync(p, 'utf8');
      if (html.includes('id="colorBy"')) out.push({ path: p, rel: relative(ATLAS, p).replace(/\\/g, '/'), html });
    }
  }
  return out;
}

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

test('all 33 Research Atlas school pages defer data/profs.json out of startup and keep regional maps untouched', () => {
  const schools = findSchoolPages(ATLAS);
  assert.equal(schools.length, 33, `Expected 33 school pages, found ${schools.length}`);

  let minProfs = Infinity;
  let maxProfs = 0;
  let totalProfs = 0;
  let totalIndex = 0;
  let totalMain = 0;

  for (const { path: p, rel, html } of schools) {
    const bootIdx = html.indexOf('(async () => {');
    const bootEnd = bootIdx >= 0 ? html.indexOf('})();', bootIdx) : -1;
    assert.ok(bootIdx >= 0 && bootEnd > bootIdx, `${rel}: missing startup IIFE`);
    const boot = html.slice(bootIdx, bootEnd);
    assert.ok(!boot.includes('profs.json'), `${rel}: startup IIFE must not fetch data/profs.json`);
    assert.ok(boot.includes('fetch("data/index.json")'), `${rel}: startup IIFE must fetch data/index.json`);
    assert.ok(html.includes('function ensureProfs()'), `${rel}: missing memoized ensureProfs()`);
    assert.ok(html.includes('async function showProf(id)'), `${rel}: showProf(id) must be async`);
    assert.ok(html.includes('graph.getNodeAttributes(id)'), `${rel}: profLink(id) must fall back to Graphology attributes`);

    const dataDir = join(dirname(p), 'data');
    const profsBytes = statSync(join(dataDir, 'profs.json')).size;
    const indexBytes = statSync(join(dataDir, 'index.json')).size;
    const mainBytes = statSync(join(dataDir, 'main.json')).size;
    minProfs = Math.min(minProfs, profsBytes);
    maxProfs = Math.max(maxProfs, profsBytes);
    totalProfs += profsBytes;
    totalIndex += indexBytes;
    totalMain += mainBytes;
  }

  // Record & verify startup payload reduction (before: index + profs + main; after: index + main).
  assert.ok(minProfs >= 300_000, `Expected min profs.json >= 300 KB, got ${minProfs}`);
  assert.ok(maxProfs >= 1_200_000, `Expected max profs.json >= 1.2 MB, got ${maxProfs}`);
  assert.ok(totalProfs > 20_000_000, `Expected total profs.json > 20 MB across 33 schools, got ${totalProfs}`);
  assert.ok(totalIndex > 0 && totalMain > 0);

  // Regional Canvas2D quantum chemistry maps must remain untouched (no ensureProfs injected).
  for (const mapRel of ['cn-quantum-chem-map/index.html', 'na-quantum-chem-map/index.html']) {
    const mapHtml = readFileSync(join(ATLAS, mapRel), 'utf8');
    assert.ok(!mapHtml.includes('function ensureProfs()'), `${mapRel}: regional map must not be modified`);
  }
});

const pw = loadPlaywright();
const chromePath = findChrome();

test('browser E2E: ustc and uoft defer profs.json until professor click, fall back on non-prof nodes, guard races, and retry on error', { skip: !pw || !chromePath ? 'playwright-core or Chrome not available' : false }, async () => {
  const { server, baseUrl } = await startStaticServer();
  const browser = await pw.chromium.launch({
    executablePath: chromePath,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader'],
  });

  try {
    for (const rel of ['schools/ustc/index.html', 'uoft/index.html']) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
      const page = await ctx.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(String(err)));

      const dataRequests = [];
      page.on('request', (req) => {
        const u = req.url();
        if (u.includes('/data/') && u.endsWith('.json')) {
          dataRequests.push(u.slice(u.lastIndexOf('/data/') + 1));
        }
      });

      await page.goto(`${baseUrl}/research-atlas/app/${rel}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForFunction(() => {
        const loading = document.getElementById('loading');
        const stats = document.getElementById('stats');
        return loading && loading.style.display === 'none' && stats && stats.textContent.includes('个节点');
      }, null, { timeout: 20000 });

      // 1. Startup requests: data/index.json then data/main.json, ZERO data/profs.json
      assert.deepEqual(dataRequests, ['data/index.json', 'data/main.json'], `${rel}: unexpected startup data requests`);

      // 2. Search works immediately from Graphology attributes without fetching profs.json
      const sampleProf = await page.evaluate(() => {
        let found = null;
        graph.forEachNode((n, a) => {
          if (!found && a.kind === 'prof' && a.label && a.label.length >= 4) found = { id: n, label: a.label };
        });
        return found;
      });
      assert.ok(sampleProf, `${rel}: expected at least one professor node`);
      await page.fill('#q', sampleProf.label.slice(0, 4));
      await page.waitForFunction(() => document.querySelectorAll('#sugg li').length > 0);
      assert.equal(dataRequests.filter((u) => u === 'data/profs.json').length, 0, `${rel}: search must not fetch profs.json`);

      // 3. Clicking topic, org/company, and paper nodes renders human-readable professor names & dots with 0 profs.json fetches
      const nonProfIds = await page.evaluate(() => {
        const pick = (kinds) => {
          let id = null;
          graph.forEachNode((n, a) => {
            if (!id && kinds.includes(a.kind) && graph.neighbors(n).some((m) => graph.getNodeAttribute(m, 'kind') === 'prof')) {
              id = n;
            }
          });
          return id;
        };
        return {
          topic: pick(['topic', 'subfield', 'field']),
          org: pick(['company', 'startup']),
          paper: pick(['paper']),
        };
      });
      for (const [kind, nodeId] of Object.entries(nonProfIds)) {
        if (!nodeId) continue;
        await page.evaluate((id) => select(id, false), nodeId);
        const panel = await page.evaluate(() => {
          const links = [...document.querySelectorAll('#detail [data-p]')].map((el) => ({
            id: el.dataset.p,
            text: el.textContent.trim(),
          }));
          const dots = document.querySelectorAll('#detail .dot').length;
          return { links, dots, text: document.getElementById('detail').textContent };
        });
        assert.ok(panel.links.length > 0, `${rel}: ${kind} detail should list clickable professor links`);
        assert.ok(panel.dots >= panel.links.length, `${rel}: ${kind} detail should render department dots`);
        for (const l of panel.links) {
          assert.notEqual(l.text, l.id, `${rel}: ${kind} profLink must show human-readable name, not raw ID ${l.id}`);
        }
      }
      assert.equal(dataRequests.filter((u) => u === 'data/profs.json').length, 0, `${rel}: topic/org/paper clicks must not fetch profs.json`);

      // 4. Clicking a professor link fetches data/profs.json ONCE and renders full profile; second click fetches 0 additional times
      await page.locator('#detail [data-p]').first().click();
      await page.waitForFunction(() => {
        const d = document.getElementById('detail');
        return d && d.textContent.includes('被引最多的论文') && d.textContent.includes('研究最相近的同行');
      }, null, { timeout: 15000 });
      assert.equal(dataRequests.filter((u) => u === 'data/profs.json').length, 1, `${rel}: first professor click must fetch profs.json once`);

      const secondProfId = await page.evaluate(() => {
        let id = null;
        graph.forEachNode((n, a) => {
          if (!id && a.kind === 'prof' && n !== state.sel) id = n;
        });
        return id;
      });
      assert.ok(secondProfId, `${rel}: expected a second professor node`);
      await page.evaluate((id) => select(id, false), secondProfId);
      const secondRendered = await page.evaluate((id) => {
        const h2 = document.querySelector('#detail h2');
        return h2 ? h2.textContent.trim() : '';
      }, secondProfId);
      assert.ok(secondRendered.length > 0, `${rel}: second professor click must render immediately`);
      assert.equal(dataRequests.filter((u) => u === 'data/profs.json').length, 1, `${rel}: subsequent professor clicks must not refetch profs.json`);
      assert.deepEqual(pageErrors, [], `${rel}: unexpected page errors`);
      await ctx.close();
    }

    // 5. Stale-selection guard & single-flight deduplication under delayed profs.json
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
      const page = await ctx.newPage();

      let releaseProfs;
      const profsGate = new Promise((res) => { releaseProfs = res; });
      let profsFetchCount = 0;

      await page.route('**/data/profs.json', async (route) => {
        profsFetchCount++;
        await profsGate;
        await route.continue();
      });

      await page.goto(`${baseUrl}/research-atlas/app/schools/ustc/index.html`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.getElementById('loading')?.style.display === 'none');

      const ids = await page.evaluate(() => {
        const profsList = [];
        let topicId = null;
        graph.forEachNode((n, a) => {
          if (a.kind === 'prof' && profsList.length < 2) profsList.push({ id: n, label: a.label });
          if (!topicId && a.kind === 'topic') topicId = { id: n, label: a.label };
        });
        return { profA: profsList[0], profB: profsList[1], topic: topicId };
      });

      // Click profA -> shows loading -> click profB (same in-flight promise) -> click topic before fetch resolves
      await page.evaluate(({ a, b, t }) => {
        select(a.id, false);
        select(b.id, false);
        select(t.id, false);
      }, { a: ids.profA, b: ids.profB, t: ids.topic });

      // Release profs.json and wait a tick; topic must NOT be overwritten by profA or profB
      releaseProfs();
      await page.waitForFunction(() => profsLoaded === true);
      await page.waitForTimeout(100);
      const heading = await page.locator('#detail h2').textContent();
      assert.equal(heading.trim(), ids.topic.label, 'Stale pending showProf must not overwrite newer topic selection');
      assert.equal(profsFetchCount, 1, 'Multiple clicks before profs.json resolves must share a single in-flight fetch');
      await ctx.close();
    }

    // 6. Error recovery: failed profs.json shows error and clears cached promise so next click retries
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
      const page = await ctx.newPage();

      let attempt = 0;
      await page.route('**/data/profs.json', async (route) => {
        attempt++;
        if (attempt === 1) {
          await route.fulfill({ status: 500, body: 'Internal Server Error' });
        } else {
          await route.continue();
        }
      });

      await page.goto(`${baseUrl}/research-atlas/app/schools/ustc/index.html`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.getElementById('loading')?.style.display === 'none');

      const profId = await page.evaluate(() => {
        let id = null;
        graph.forEachNode((n, a) => { if (!id && a.kind === 'prof') id = n; });
        return id;
      });

      await page.evaluate((id) => select(id, false), profId);
      await page.waitForFunction(() => document.getElementById('detail')?.textContent.includes('加载失败'));
      assert.equal(attempt, 1, 'First click should attempt fetch once');

      // Retry by clicking again
      await page.evaluate((id) => select(id, false), profId);
      await page.waitForFunction(() => document.getElementById('detail')?.textContent.includes('被引最多的论文'));
      assert.equal(attempt, 2, 'Second click after failure must retry profs.json fetch');
      await ctx.close();
    }
  } finally {
    await browser.close();
    server.close();
  }
});
