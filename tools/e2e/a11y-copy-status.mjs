// Automated Playwright accessibility verification for MolAstriaWidgets.copyWithStatus across all 11 scripts.
// Usage: node tools/e2e/a11y-copy-status.mjs [--shots]
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const TAKE_SHOTS = process.argv.includes('--shots');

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

async function openPage(browser, baseUrl, route) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.__copied = [];
    window.__clipFail = false;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => {
          if (window.__clipFail) throw new Error('Clipboard permission denied');
          window.__copied.push(text);
        },
      },
    });
  });
  await page.goto(baseUrl + route, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(350);
  await page.evaluate(() => {
    window.__liveLog = { polite: [], assertive: [] };
    const watch = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      new MutationObserver(() => {
        const t = el.textContent.trim();
        if (t) window.__liveLog[key].push(t);
      }).observe(el, { childList: true, characterData: true, subtree: true });
    };
    watch('mw-live-polite', 'polite');
    watch('mw-live-assertive', 'assertive');
  });
  return { ctx, page, errors };
}

async function verifyCopyButton(page, selector, label, {
  checkRapid = false,
  checkRestore = true,
  checkSelectionOnError = false,
  checkDoneAttr = false,
  checkSpanIntact = false,
  checkToastEmpty = false,
  shotPath = null,
} = {}) {
  const pre = await page.evaluate((sel) => {
    const btn = document.querySelector(sel);
    if (!btn) return null;
    btn.scrollIntoView({ block: 'center' });
    return {
      hasHelper: typeof window.MolAstriaWidgets?.copyWithStatus === 'function',
      politeRole: document.getElementById('mw-live-polite')?.getAttribute('role'),
      assertiveRole: document.getElementById('mw-live-assertive')?.getAttribute('role'),
      idleText: btn.textContent,
      childCount: btn.childElementCount,
      firstTag: btn.firstElementChild?.tagName || null,
    };
  }, selector);

  assert.ok(pre, `${label}: button ${selector} exists`);
  assert.equal(pre.hasHelper, true, `${label}: window.MolAstriaWidgets.copyWithStatus defined`);
  assert.equal(pre.politeRole, 'status', `${label}: #mw-live-polite has role="status"`);
  assert.equal(pre.assertiveRole, 'alert', `${label}: #mw-live-assertive has role="alert"`);

  // 1. Success flow via keyboard focus + Enter
  await page.evaluate(() => {
    window.__clipFail = false;
    window.__copied = [];
    window.__liveLog.polite = [];
    window.__liveLog.assertive = [];
  });
  const loc = page.locator(selector).first();
  await loc.focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(120);

  if (shotPath && TAKE_SHOTS) {
    await page.screenshot({ path: shotPath, fullPage: false });
  }

  const afterOk = await page.evaluate((sel) => {
    const btn = document.querySelector(sel);
    return {
      text: btn.textContent,
      done: btn.dataset.done || null,
      focused: document.activeElement === btn,
      copiedCount: window.__copied.length,
      copiedLen: (window.__copied[0] || '').length,
      polite: [...window.__liveLog.polite],
      childCount: btn.childElementCount,
      firstTag: btn.firstElementChild?.tagName || null,
      toastText: document.getElementById('toast')?.textContent || '',
    };
  }, selector);

  assert.equal(afterOk.copiedCount, 1, `${label}: clipboard.writeText called once`);
  assert.ok(afterOk.copiedLen > 0, `${label}: non-empty text copied`);
  assert.notEqual(afterOk.text, pre.idleText, `${label}: button text changed on copy`);
  assert.equal(afterOk.focused, true, `${label}: focus stayed on copy button after success`);
  assert.equal(afterOk.polite.length, 1, `${label}: polite live region announced once`);
  assert.ok(afterOk.polite[0].length > 0, `${label}: polite announcement is non-empty`);
  if (checkDoneAttr) assert.equal(afterOk.done, '1', `${label}: dataset.done set on success`);
  if (checkSpanIntact) {
    assert.equal(afterOk.childCount, pre.childCount, `${label}: button DOM structure preserved`);
    assert.equal(afterOk.firstTag, pre.firstTag, `${label}: inner span preserved`);
  }
  if (checkToastEmpty) assert.equal(afterOk.toastText, '', `${label}: hidden #toast not written`);

  // 2. Rapid double-click within 500ms
  if (checkRapid) {
    await page.waitForTimeout(200);
    await loc.click();
    await page.waitForTimeout(120);
    const rapidMid = await page.evaluate((sel) => ({
      politeCount: window.__liveLog.polite.length,
      text: document.querySelector(sel).textContent,
      focused: document.activeElement === document.querySelector(sel),
    }), selector);
    assert.equal(rapidMid.politeCount, 2, `${label}: rapid second click emitted second polite announcement`);
    assert.equal(rapidMid.focused, true, `${label}: focus stayed on button after rapid click`);
  }

  // Wait for idle restoration
  if (checkRestore) {
    await page.waitForTimeout(1800);
    const restored = await page.evaluate((sel) => {
      const btn = document.querySelector(sel);
      return { text: btn.textContent, done: btn.dataset.done || null };
    }, selector);
    assert.equal(restored.text, pre.idleText, `${label}: exact idle label restored ("${pre.idleText}")`);
    if (checkDoneAttr) assert.equal(restored.done, null, `${label}: dataset.done cleared on restore`);
  }

  // 3. Failure flow (rejected clipboard write)
  await page.evaluate(() => {
    window.__clipFail = true;
    window.__liveLog.assertive = [];
    window.getSelection?.()?.removeAllRanges?.();
  });
  await loc.focus();
  await page.keyboard.press('Space');
  await page.waitForTimeout(120);

  const afterFail = await page.evaluate((sel) => {
    const btn = document.querySelector(sel);
    return {
      text: btn.textContent,
      focused: document.activeElement === btn,
      assertive: [...window.__liveLog.assertive],
      selection: window.getSelection?.()?.toString() || '',
      toastText: document.getElementById('toast')?.textContent || '',
    };
  }, selector);

  assert.notEqual(afterFail.text, pre.idleText, `${label}: button text updated on failure`);
  assert.equal(afterFail.focused, true, `${label}: focus stayed on copy button after failure`);
  assert.equal(afterFail.assertive.length, 1, `${label}: assertive live region announced error`);
  assert.ok(afterFail.assertive[0].length > 0, `${label}: assertive announcement is non-empty`);
  if (checkSelectionOnError) {
    assert.ok(afterFail.selection.length > 0, `${label}: code text selected as fallback on clipboard failure`);
  }
  if (checkToastEmpty) assert.equal(afterFail.toastText, '', `${label}: hidden #toast not written on error`);

  console.log(`PASS ${label} (polite="${afterOk.polite[0]}", assertive="${afterFail.assertive[0]}")`);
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
    // 1. /code/ — all 4 scripts (code.js, cheminf.js, quacc.js, phonon.js)
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/code/');
      try {
        await verifyCopyButton(page, '#in-copy', '/code/ (code.js #in-copy)', {
          checkRapid: true,
          shotPath: '/tmp/copy-status-code.png',
        });

        // Switch to chem tab and reveal Python script
        await page.locator('#t-chem').click();
        await page.locator('#ci-py').click();
        await verifyCopyButton(page, '#ci-pycopy', '/code/ (cheminf.js #ci-pycopy)', { checkRestore: false });

        // Switch to quacc tab
        await page.locator('#t-quacc').click();
        await verifyCopyButton(page, '#qc-copy', '/code/ (quacc.js #qc-copy)', { checkRestore: false });

        // Switch to phonon tab
        await page.locator('#t-phonon').click();
        await verifyCopyButton(page, '#ph-copy', '/code/ (phonon.js #ph-copy)', { checkRestore: false });

        assert.deepEqual(errors, [], '/code/ page errors');
      } finally {
        await ctx.close();
      }
    }

    // 2. /api/ (zh and en) — api.js with doneAttr and text-selection fallback
    for (const route of ['/api/', '/api/?lang=en']) {
      const { ctx, page, errors } = await openPage(browser, baseUrl, route);
      try {
        await verifyCopyButton(page, '.api-copy', `${route} (api.js .api-copy)`, {
          checkRapid: route === '/api/',
          checkDoneAttr: true,
          checkSelectionOnError: true,
          shotPath: route === '/api/?lang=en' ? '/tmp/copy-status-api-en.png' : null,
        });
        assert.deepEqual(errors, [], `${route} page errors`);
      } finally {
        await ctx.close();
      }
    }

    // 3. /train/ — train.js (no #toast writes)
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/train/');
      try {
        await verifyCopyButton(page, '[data-copy]', '/train/ (train.js [data-copy])', {
          checkToastEmpty: true,
          checkRestore: true,
        });
        assert.deepEqual(errors, [], '/train/ page errors');
      } finally {
        await ctx.close();
      }
    }

    // 4. /open-models/ and /open-models/sensetime/ — om.js
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/open-models/');
      try {
        const hasHelper = await page.evaluate(() => typeof window.MolAstriaWidgets?.copyWithStatus === 'function');
        assert.equal(hasHelper, true, '/open-models/: copyWithStatus defined');
        assert.deepEqual(errors, [], '/open-models/ page errors');
        console.log('PASS /open-models/ (shared-live.js loaded)');
      } finally {
        await ctx.close();
      }
    }
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/open-models/sensetime/');
      try {
        await verifyCopyButton(page, '.om-copy', '/open-models/sensetime/ (om.js .om-copy)', { checkRestore: false });
        assert.deepEqual(errors, [], '/open-models/sensetime/ page errors');
      } finally {
        await ctx.close();
      }
    }

    // 5. /programming/ — pl.js
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/programming/');
      try {
        await verifyCopyButton(page, '.pl-copy', '/programming/ (pl.js .pl-copy)', { checkRestore: false });
        assert.deepEqual(errors, [], '/programming/ page errors');
      } finally {
        await ctx.close();
      }
    }

    // 6. /fundamental-science/math/ — fm.js (loads shared-live.js + shared-widgets.js)
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/fundamental-science/math/');
      try {
        await verifyCopyButton(page, '.fm-panel:not([hidden]) .fm-copy', '/fundamental-science/math/ (fm.js .fm-copy)', {
          checkSpanIntact: true,
          checkRestore: true,
        });
        assert.deepEqual(errors, [], '/fundamental-science/math/ page errors');
      } finally {
        await ctx.close();
      }
    }

    // 7. /quantum/algorithms/ — qa.js (loads shared-live.js + shared-widgets.js)
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/quantum/algorithms/');
      try {
        const algoId = await page.evaluate(() => {
          const btn = document.querySelector('#qa-panels .fm-copy');
          return btn?.dataset.copy || null;
        });
        assert.ok(algoId, '/quantum/algorithms/: at least one algorithm has a .fm-copy button');
        await page.locator(`#qa-side .fm-side-b[data-sub="${algoId}"]`).click();
        await verifyCopyButton(page, '#qa-panels .fm-panel:not([hidden]) .fm-copy', `/quantum/algorithms/ (qa.js #a-${algoId} .fm-copy)`, {
          checkSpanIntact: true,
          checkRestore: false,
        });
        assert.deepEqual(errors, [], '/quantum/algorithms/ page errors');
      } finally {
        await ctx.close();
      }
    }

    // 8. /quantum/physics/ — qp.js
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/quantum/physics/');
      try {
        await verifyCopyButton(page, '#qp-panels .fm-panel:not([hidden]) .fm-copy', '/quantum/physics/ (qp.js .fm-copy)', {
          checkSpanIntact: true,
          checkRestore: false,
        });
        assert.deepEqual(errors, [], '/quantum/physics/ page errors');
      } finally {
        await ctx.close();
      }
    }

    console.log('\nALL COPY-STATUS LIVE-REGION CHECKS PASSED');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
