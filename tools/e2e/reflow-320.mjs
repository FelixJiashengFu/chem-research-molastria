// Automated WCAG 2.2 SC 1.4.10 Reflow (320x568) regression suite for science pages.
// Usage: node tools/e2e/reflow-320.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PUBLIC = join(ROOT, 'public');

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
  '.webmanifest': 'application/manifest+json',
};

const TARGET_PAGES = [
  '/chemistry/polymer/index.html',
  '/chemistry/coordination/index.html',
  '/em/index.html',
  '/photochem/index.html',
  '/quasiparticles/phonons/index.html',
  '/quasiparticles/index.html',
  '/world-models/index.html',
  '/catalysts/index.html',
  '/optics/index.html',
  '/ai-math/index.html',
];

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

async function openPage(browser, baseUrl, route, viewport = { width: 320, height: 568 }) {
  const ctx = await browser.newContext({ viewport, colorScheme: 'light' });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(baseUrl + route, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(350);
  return { ctx, page, errors };
}

async function measureReflow(page) {
  return page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
}

async function main() {
  const { server, baseUrl } = await startStaticServer();
  const executablePath = findChrome();
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    // 1. Check all 10 science pages at 320x568 in both zh and en, initially and with all <details> expanded.
    for (const pagePath of TARGET_PAGES) {
      for (const lang of ['zh', 'en']) {
        const route = lang === 'en' ? `${pagePath}?lang=en` : pagePath;
        const { ctx, page, errors } = await openPage(browser, baseUrl, route);
        try {
          const initial = await measureReflow(page);
          assert.ok(
            initial.scrollWidth <= initial.clientWidth,
            `Initial 320px overflow on ${route}: scrollWidth=${initial.scrollWidth} > clientWidth=${initial.clientWidth}`
          );

          const detailsCount = await page.evaluate(() => {
            const list = [...document.querySelectorAll('details')];
            for (const d of list) d.open = true;
            return list.length;
          });
          await page.waitForTimeout(100);

          const expanded = await measureReflow(page);
          assert.ok(
            expanded.scrollWidth <= expanded.clientWidth,
            `Expanded (<details> x${detailsCount}) 320px overflow on ${route}: scrollWidth=${expanded.scrollWidth} > clientWidth=${expanded.clientWidth}`
          );

          // Verify wide inline <math> elements scroll locally rather than clipping with overflow: hidden.
          const mathAudit = await page.evaluate(() => {
            const clipped = [];
            let scrollableInlineMath = 0;
            for (const m of document.querySelectorAll('math:not([display="block"])')) {
              const cs = getComputedStyle(m);
              if (m.scrollWidth > m.clientWidth + 1) {
                if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') {
                  scrollableInlineMath++;
                } else {
                  clipped.push({ overflowX: cs.overflowX, sw: m.scrollWidth, cw: m.clientWidth });
                }
              }
            }
            return { clipped, scrollableInlineMath };
          });
          assert.deepEqual(
            mathAudit.clipped,
            [],
            `Inline <math> clipped instead of horizontally scrollable on ${route}`
          );

          assert.deepEqual(errors, [], `Uncaught page errors on ${route}`);
          console.log(
            `PASS 320px reflow: ${route} (init ${initial.scrollWidth}/${initial.clientWidth}, expanded ${expanded.scrollWidth}/${expanded.clientWidth}, details=${detailsCount}, scrollableInlineMath=${mathAudit.scrollableInlineMath})`
          );
        } finally {
          await ctx.close();
        }
      }
    }

    // 2. Verify /em/index.html?lang=en worked example inline math scrolls locally without page overflow.
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/em/index.html?lang=en');
      try {
        await page.evaluate(() => {
          for (const d of document.querySelectorAll('.chm-example details')) d.open = true;
        });
        await page.waitForTimeout(100);
        const emCheck = await page.evaluate(() => {
          const mathEls = [...document.querySelectorAll('.chm-example details math:not([display="block"])')];
          const wide = mathEls.filter((m) => m.scrollWidth > m.clientWidth + 1);
          const first = wide[0];
          if (!first) return null;
          const cs = getComputedStyle(first);
          const rect = first.getBoundingClientRect();
          return {
            wideCount: wide.length,
            overflowX: cs.overflowX,
            scrollWidth: first.scrollWidth,
            clientWidth: first.clientWidth,
            right: rect.right,
            viewportWidth: document.documentElement.clientWidth,
          };
        });
        assert.ok(emCheck && emCheck.wideCount > 0, '/em/index.html?lang=en should contain at least one locally scrollable wide inline <math>');
        assert.equal(emCheck.overflowX, 'auto', 'wide inline <math> should use overflow-x: auto');
        assert.ok(emCheck.right <= emCheck.viewportWidth + 0.5, `inline <math> right edge (${emCheck.right}) must stay within viewport (${emCheck.viewportWidth})`);
        assert.deepEqual(errors, [], 'page errors on /em/index.html?lang=en');
        console.log(`PASS /em/index.html?lang=en local inline math scroll (${emCheck.scrollWidth}px inside ${emCheck.clientWidth}px)`);
      } finally {
        await ctx.close();
      }
    }

    // 3. Verify /ai-math/index.html?lang=en Q&A links wrap cleanly.
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/ai-math/index.html?lang=en');
      try {
        await page.evaluate(() => {
          for (const d of document.querySelectorAll('.fs-qa details')) d.open = true;
        });
        await page.waitForTimeout(100);
        const linkCheck = await page.evaluate(() => {
          const links = [...document.querySelectorAll('.fs-qa details p a')];
          const nowrap = links.filter((a) => getComputedStyle(a).whiteSpace === 'nowrap').length;
          const overflowing = links.filter((a) => a.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5).length;
          return { total: links.length, nowrap, overflowing };
        });
        assert.ok(linkCheck.total > 0, '/ai-math/index.html?lang=en should have .fs-qa details p a links');
        assert.equal(linkCheck.nowrap, 0, '.fs-qa details p a must not use white-space: nowrap');
        assert.equal(linkCheck.overflowing, 0, '.fs-qa details p a links must stay within 320px viewport');
        assert.deepEqual(errors, [], 'page errors on /ai-math/index.html?lang=en');
        console.log(`PASS /ai-math/index.html?lang=en Q&A link wrapping (${linkCheck.total} links)`);
      } finally {
        await ctx.close();
      }
    }

    console.log('\nALL 320PX REFLOW CHECKS PASSED');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
