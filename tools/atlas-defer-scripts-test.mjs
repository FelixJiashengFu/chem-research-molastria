// Run with node --test tools/atlas-defer-scripts-test.mjs
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, extname, join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { installAtlasUi, QUANTUM_CHEM_MAPS } from './vendor-atlas.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const ATLAS_ROOT = join(PUBLIC, 'research-atlas');
const ATLAS_APP = join(ATLAS_ROOT, 'app');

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

function findHtmlFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) findHtmlFiles(full, out);
    else if (entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

function findBlockingExternalScripts(html) {
  const blocking = [];
  for (const match of html.matchAll(/<script\b[^>]*\bsrc\s*=[^>]*>/gi)) {
    const tag = match[0];
    if (!/\b(defer|async)\b/i.test(tag) && !/\btype\s*=\s*["']?module\b/i.test(tag)) {
      blocking.push(tag);
    }
  }
  return blocking;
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

test('zero parser-blocking external <script src=...> tags remain across all Research Atlas HTML pages', () => {
  const htmlFiles = findHtmlFiles(ATLAS_ROOT);
  assert.ok(htmlFiles.length >= 42, `expected at least 42 HTML files under public/research-atlas, found ${htmlFiles.length}`);

  const violations = [];
  for (const file of htmlFiles) {
    const html = readFileSync(file, 'utf8');
    const blocking = findBlockingExternalScripts(html);
    if (blocking.length > 0) {
      violations.push(`${relative(ATLAS_ROOT, file)}: ${blocking.join(' | ')}`);
    }
  }
  assert.deepEqual(violations, [], `Found parser-blocking external scripts:\n${violations.join('\n')}`);

  // Verify nav.js keeps defer and data-root across key templates.
  for (const rel of ['top20/index.html', 'cn-top20/index.html', 'compare/index.html', 'na-quantum-chem-map/index.html', 'mcgill/index.html']) {
    const html = readFileSync(join(ATLAS_APP, rel), 'utf8');
    assert.match(html, /<script src="\.\.\/assets\/nav\.js" data-root="\.\." defer><\/script>/, `${rel}: nav.js must remain deferred with data-root`);
  }
});

test('installAtlasUi preserves deferred shared-widgets.js and DOMContentLoaded closing wrapper on fresh upstream na-companies report', (t) => {
  const stage = mkdtempSync(join(tmpdir(), 'atlas-defer-sync-'));
  t.after(() => rmSync(stage, { recursive: true, force: true }));
  const read = (root, rel) => readFileSync(join(root, rel), 'utf8').replaceAll('\r\n', '\n');
  const write = (rel, body) => {
    mkdirSync(dirname(join(stage, rel)), { recursive: true });
    writeFileSync(join(stage, rel), body);
  };
  write('assets/nav.js', '  const NAV = [\n    ["new", "01", "Newest", "new/"],\n  ];\n  const SCHOOLS = [\n    ["fresh-school"],\n  ];');
  for (const region of QUANTUM_CHEM_MAPS) {
    write(`${region}/index.html`, 'upstream map');
  }
  const unlabelled = (rel) => read(ATLAS_APP, rel).replace(/(<div class="tbl-wrap"[^>]*?) tabindex="0" role="region" aria-label=.*?>/g, '$1>');
  write('compare/index.html', unlabelled('compare/index.html'));

  // Simulate a fresh upstream na-companies report without the deferred wrapper closing lines.
  const freshCompanies = unlabelled('na-companies/index.html')
    .replace(/<div class="viz-tip" id="tip"[\s\S]*?(?=  \/\/ map legend filter)/, '<div class="viz-tip" id="tip" hidden></div>\n<script>\n(function(){\n')
    .replace(/  document\.querySelectorAll\('\.plot'\)\.forEach\(.*\n/, '')
    .replace("  }\n  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();\n", '')
    .replace('<main id="main" tabindex="-1">\n', '')
    .replace('</main>\n', '');
  write('na-companies/index.html', freshCompanies);

  installAtlasUi(ATLAS_APP, stage);
  const synced = read(stage, 'na-companies/index.html');
  assert.equal(synced, read(ATLAS_APP, 'na-companies/index.html'));
  assert.deepEqual(findBlockingExternalScripts(synced), []);
});

const pw = loadPlaywright();
const chromePath = findChrome();

test(
  'browser E2E: top20, na-quantum-chem-map, mcgill, and na-companies initialize cleanly with deferred scripts and zero console errors',
  { skip: !pw || !chromePath ? 'playwright-core or Chrome not available' : false },
  async () => {
    const { server, baseUrl } = await startStaticServer();
    const browser = await pw.chromium.launch({
      executablePath: chromePath,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle', '--use-angle=swiftshader'],
    });

    try {
      const checks = [
        {
          rel: 'top20/index.html',
          ready: async (page) => {
            await page.waitForSelector('#t1 svg', { timeout: 15000 });
            await page.waitForSelector('#t2 svg', { timeout: 15000 });
            const info = await page.evaluate(() => ({
              rows: document.querySelectorAll('.rank-tbl tbody tr').length,
              hasD3: typeof window.d3 === 'object',
              hasRA: typeof window.RA === 'object',
            }));
            assert.equal(info.rows, 20, 'top20 should render 20 scholar rows');
            assert.ok(info.hasD3 && info.hasRA, 'd3 and RA globals should be defined');
          },
        },
        {
          rel: 'na-quantum-chem-map/index.html',
          ready: async (page) => {
            await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 15000 });
            await page.waitForSelector('.ra-map-ctl', { timeout: 15000 });
            const info = await page.evaluate(() => ({
              statsText: document.getElementById('stats')?.textContent || '',
              hasMap: typeof window.RA_MAP === 'object',
              hasWidgets: typeof window.MolAstriaWidgets === 'object',
            }));
            assert.match(info.statsText, /位教授/, 'na-quantum-chem-map should render stats');
            assert.ok(info.hasMap && info.hasWidgets, 'RA_MAP and MolAstriaWidgets should be defined');
          },
        },
        {
          rel: 'mcgill/index.html',
          ready: async (page) => {
            await page.waitForFunction(() => {
              const loading = document.getElementById('loading');
              const stats = document.getElementById('stats');
              return loading && loading.style.display === 'none' && stats && stats.textContent.includes('个节点');
            }, null, { timeout: 20000 });
            const info = await page.evaluate(() => ({
              order: graph ? graph.order : 0,
              hasCtrl: !!graphCtrl,
              hasGraphology: typeof window.graphology?.Graph === 'function',
              hasSigma: typeof window.Sigma === 'function',
            }));
            assert.ok(info.order > 0, `mcgill graph.order should be > 0, got ${info.order}`);
            assert.ok(info.hasCtrl, 'mcgill graphCtrl should be initialized');
            assert.ok(info.hasGraphology, 'mcgill graphology.Graph should be defined');
            assert.ok(info.hasSigma, 'mcgill Sigma should be defined');
          },
        },
        {
          rel: 'na-companies/index.html',
          ready: async (page) => {
            await page.waitForFunction(() => (document.getElementById('cnt')?.textContent || '').trim().length > 0, null, { timeout: 15000 });
            const info = await page.evaluate(() => ({
              cnt: document.getElementById('cnt')?.textContent || '',
              sortButtons: document.querySelectorAll('table.sortable th button.th-sort').length,
              pills: document.querySelectorAll('.mapleg button.pill[aria-pressed="false"]').length,
              hasWidgets: typeof window.MolAstriaWidgets === 'object',
            }));
            assert.match(info.cnt, /\d+/, 'na-companies should populate company count');
            assert.ok(info.sortButtons > 0, 'na-companies should bind sortable table buttons');
            assert.ok(info.pills > 0, 'na-companies should bind map legend buttons');
            assert.ok(info.hasWidgets, 'MolAstriaWidgets should be defined');
          },
        },
      ];

      for (const { rel, ready } of checks) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
        const page = await ctx.newPage();
        const pageErrors = [];
        const consoleErrors = [];
        page.on('pageerror', (err) => pageErrors.push(String(err)));
        page.on('console', (msg) => {
          if (msg.type() === 'error') consoleErrors.push(msg.text());
        });

        await page.goto(`${baseUrl}/research-atlas/app/${rel}`, { waitUntil: 'load', timeout: 30000 });
        await ready(page);

        const blockingScripts = await page.evaluate(() =>
          performance
            .getEntriesByType('resource')
            .filter((r) => r.initiatorType === 'script' && r.renderBlockingStatus === 'blocking')
            .map((r) => r.name),
        );
        assert.deepEqual(blockingScripts, [], `${rel}: expected zero render-blocking scripts`);
        assert.deepEqual(pageErrors, [], `${rel}: unexpected page errors`);
        assert.deepEqual(consoleErrors, [], `${rel}: unexpected console errors`);
        await ctx.close();
      }
    } finally {
      await browser.close();
      server.close();
    }
  },
);
