// Automated accessibility regression suite for shared accessible widgets and ARIA remediation.
// Usage: node tools/e2e/a11y-widgets.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const AXE_PATH = fileURLToPath(new URL('./node_modules/axe-core/axe.min.js', import.meta.url));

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
  '.xyz': 'text/plain; charset=utf-8',
  '.molden': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.out': 'text/plain; charset=utf-8',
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

const TARGET_RULES = [
  'label-content-name-mismatch',
  'aria-prohibited-attr',
  'scrollable-region-focusable',
];

async function runAxe(page, label, context = undefined) {
  await page.addScriptTag({ path: AXE_PATH });
  const results = await page.evaluate(async ({ rules, selector }) => {
    const target = selector ? document.querySelector(selector) : document;
    return await window.axe.run(target, {
      runOnly: { type: 'rule', values: rules },
    });
  }, { rules: TARGET_RULES, selector: context });

  const fmt = (list) =>
    list.map((r) => `${r.id}: ${r.nodes.map((n) => `${n.target.join(' ')} (${n.failureSummary || ''})`).join('; ')}`);

  assert.deepEqual(fmt(results.violations), [], `axe violations on ${label}`);
  assert.deepEqual(fmt(results.incomplete), [], `axe incomplete checks on ${label}`);
}

async function openPage(browser, baseUrl, route) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  // Block external network requests so tests remain fast, offline, and deterministic.
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(baseUrl + route, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(350);
  return { ctx, page, errors };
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
    // 1. Audit all 7 target routes with axe-core.
    const auditRoutes = [
      '/workbench/',
      '/paper/',
      '/models/',
      '/chemistry/',
      '/atlas/',
      '/code/',
      '/',
    ];
    for (const route of auditRoutes) {
      const { ctx, page, errors } = await openPage(browser, baseUrl, route);
      try {
        await runAxe(page, route);
        assert.deepEqual(errors, [], `page errors on ${route}`);
        console.log(`PASS axe audit: ${route}`);
      } finally {
        await ctx.close();
      }
    }

    // 2. Verify .wb-drop and scrollable <pre> on /workbench/.
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/workbench/');
      try {
        const dropInfo = await page.evaluate(() => {
          const drops = [...document.querySelectorAll('.wb-drop')];
          return drops.map((el) => ({
            tag: el.tagName,
            type: el.getAttribute('type'),
            hasAriaLabel: el.hasAttribute('aria-label'),
            nestedInput: !!el.querySelector('input[type="file"]'),
            siblingInput: !!el.parentElement?.querySelector(':scope > input[type="file"][hidden]'),
            text: el.textContent.trim(),
          }));
        });
        assert.ok(dropInfo.length > 0, 'workbench renders at least one .wb-drop');
        for (const d of dropInfo) {
          assert.equal(d.tag, 'BUTTON', '.wb-drop must be a native <button>');
          assert.equal(d.type, 'button', '.wb-drop must have type="button"');
          assert.equal(d.hasAriaLabel, false, '.wb-drop must not override accessible name with aria-label');
          assert.equal(d.nestedInput, false, 'file input must not be nested inside <button>');
          assert.equal(d.siblingInput, true, 'hidden file input must be a sibling inside wrapper');
          assert.ok(d.text.length > 0, '.wb-drop must have visible text');
        }

        // Click, Enter, and Space activate the file chooser.
        const firstDrop = page.locator('.wb-drop').first();
        const [clickChooser] = await Promise.all([page.waitForEvent('filechooser'), firstDrop.click()]);
        assert.ok(clickChooser, '.wb-drop click opens file chooser');
        await firstDrop.focus();
        const [enterChooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
        assert.ok(enterChooser, '.wb-drop Enter opens file chooser');
        const [spaceChooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Space')]);
        assert.ok(spaceChooser, '.wb-drop Space opens file chooser');

        // Drag-and-drop loads an XYZ structure into workbench.
        await page.evaluate(() => {
          const drop = document.querySelector('.wb-drop');
          const dt = new DataTransfer();
          dt.items.add(new File(['3\nwater\nO 0 0 0\nH 0 0 0.96\nH 0.93 0 -0.24\n'], 'water.xyz', { type: 'text/plain' }));
          drop.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
          drop.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        });
        await page.waitForTimeout(200);

        // Verify scrollable <pre class="wb-pre"> keyboard focus, role, focus ring, and arrow scrolling.
        const preCheck = await page.evaluate(() => {
          const pre = document.querySelector('pre.wb-pre');
          if (!pre) return null;
          // Ensure overflow so arrow-key scrolling can be tested reliably.
          pre.textContent = Array.from({ length: 80 }, (_, i) => `ATOM ${i + 1} H 0.000 0.000 ${(i * 0.1).toFixed(3)}`).join('\n');
          return {
            tabIndex: pre.getAttribute('tabindex'),
            role: pre.getAttribute('role'),
            label: pre.getAttribute('aria-label') || pre.getAttribute('aria-labelledby'),
            overflows: pre.scrollHeight > pre.clientHeight,
          };
        });
        assert.ok(preCheck, 'workbench has pre.wb-pre');
        assert.equal(preCheck.tabIndex, '0');
        assert.equal(preCheck.role, 'region');
        assert.ok(preCheck.label && preCheck.label.length > 0, 'pre.wb-pre has accessible name');
        assert.equal(preCheck.overflows, true, 'pre.wb-pre overflows for scroll test');

        // Focus pre.wb-pre via keyboard Tab (from the previous focusable element).
        await page.evaluate(() => {
          const pre = document.querySelector('pre.wb-pre');
          pre.scrollIntoView({ block: 'center' });
          const focusables = [...document.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]):not([hidden]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')]
            .filter((el) => el.offsetParent !== null);
          const idx = focusables.indexOf(pre);
          if (idx > 0) focusables[idx - 1].focus();
        });
        await page.keyboard.press('Tab');
        const focusedPre = await page.evaluate(() => {
          const pre = document.querySelector('pre.wb-pre');
          const cs = getComputedStyle(pre);
          return {
            isFocused: document.activeElement === pre,
            outlineStyle: cs.outlineStyle,
            outlineWidth: cs.outlineWidth,
            scrollBefore: pre.scrollTop,
          };
        });
        assert.equal(focusedPre.isFocused, true, 'pre.wb-pre receives focus via Tab');
        assert.notEqual(focusedPre.outlineStyle, 'none', 'pre.wb-pre shows visible focus outline');
        assert.notEqual(focusedPre.outlineWidth, '0px', 'pre.wb-pre outline width > 0');

        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('PageDown');
        await page.waitForTimeout(150);
        const scrollAfter = await page.evaluate(() => document.querySelector('pre.wb-pre').scrollTop);
        assert.ok(scrollAfter > focusedPre.scrollBefore, `pre.wb-pre scrolled with keyboard (${focusedPre.scrollBefore} -> ${scrollAfter})`);

        await runAxe(page, '/workbench/ (overflowing pre)');
        assert.deepEqual(errors, [], 'workbench page errors');
        console.log('PASS workbench dropzone & scrollable <pre>');
      } finally {
        await ctx.close();
      }
    }

    // 3. Verify .po-drop and scrollable outputs on /paper/.
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/paper/');
      try {
        const dropInfo = await page.evaluate(() => {
          const drops = [...document.querySelectorAll('.po-drop')];
          return drops.map((el) => ({
            tag: el.tagName,
            type: el.getAttribute('type'),
            hasAriaLabel: el.hasAttribute('aria-label'),
            nestedInput: !!el.querySelector('input[type="file"]'),
            siblingInput: !!el.parentElement?.querySelector(':scope > input[type="file"][hidden]'),
            text: el.textContent.trim(),
          }));
        });
        assert.ok(dropInfo.length >= 3, `paper renders at least 3 .po-drop widgets (got ${dropInfo.length})`);
        for (const d of dropInfo) {
          assert.equal(d.tag, 'BUTTON', '.po-drop must be a native <button>');
          assert.equal(d.type, 'button', '.po-drop must have type="button"');
          assert.equal(d.hasAriaLabel, false, '.po-drop must not override accessible name with aria-label');
          assert.equal(d.nestedInput, false, 'file input must not be nested inside <button>');
          assert.equal(d.siblingInput, true, 'hidden file input must be a sibling inside wrapper');
          assert.ok(d.text.length > 0, '.po-drop must have visible text');
        }

        const firstDrop = page.locator('.po-drop').first();
        const [clickChooser] = await Promise.all([page.waitForEvent('filechooser'), firstDrop.click()]);
        assert.ok(clickChooser, '.po-drop click opens file chooser');
        await firstDrop.focus();
        const [enterChooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Enter')]);
        assert.ok(enterChooser, '.po-drop Enter opens file chooser');
        const [spaceChooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Space')]);
        assert.ok(spaceChooser, '.po-drop Space opens file chooser');

        // Drag-and-drop loads a text file into the first textarea on /paper/.
        await page.evaluate(() => {
          const drop = document.querySelector('.po-drop');
          const dt = new DataTransfer();
          dt.items.add(new File(['Sample research idea for drag-and-drop test.'], 'idea.txt', { type: 'text/plain' }));
          drop.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
          drop.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        });
        await page.waitForTimeout(200);
        const ideaVal = await page.locator('textarea').first().inputValue();
        assert.ok(ideaVal.includes('Sample research idea'), 'drag-and-drop populates paper textarea');

        // Verify scrollableOutput helper on /paper/ renders focusable region with gold outline and arrow scrolling.
        const paperScroll = await page.evaluate(() => {
          const el = window.MolAstriaWidgets.scrollableOutput({
            text: Array.from({ length: 80 }, (_, i) => `Line ${i + 1}: LaTeX output content`).join('\n'),
            className: 'po-pre',
            label: '测试输出',
          });
          el.id = 'test-po-pre';
          document.querySelector('#po').append(el);
          return {
            tabIndex: el.getAttribute('tabindex'),
            role: el.getAttribute('role'),
            label: el.getAttribute('aria-label'),
            overflows: el.scrollHeight > el.clientHeight,
          };
        });
        assert.equal(paperScroll.tabIndex, '0');
        assert.equal(paperScroll.role, 'region');
        assert.equal(paperScroll.label, '测试输出');
        assert.equal(paperScroll.overflows, true);

        await page.locator('#test-po-pre').scrollIntoViewIfNeeded();
        await page.locator('#test-po-pre').focus();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('PageDown');
        await page.waitForTimeout(150);
        const poScrolled = await page.evaluate(() => document.getElementById('test-po-pre').scrollTop);
        assert.ok(poScrolled > 0, 'po-pre scrolls with keyboard');

        await runAxe(page, '/paper/ (overflowing pre)');
        assert.deepEqual(errors, [], 'paper page errors');
        console.log('PASS paper dropzone & scrollable <pre>');
      } finally {
        await ctx.close();
      }
    }

    // 4. Verify scrollable <pre> on /code/.
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/code/');
      try {
        const codePre = await page.evaluate(() => {
          const pre = document.getElementById('in-code');
          if (pre.scrollHeight <= pre.clientHeight) {
            pre.textContent = Array.from({ length: 80 }, (_, i) => `# line ${i + 1}`).join('\n');
          }
          return {
            tabIndex: pre.getAttribute('tabindex'),
            role: pre.getAttribute('role'),
            label: pre.getAttribute('aria-label'),
            overflows: pre.scrollHeight > pre.clientHeight,
          };
        });
        assert.equal(codePre.tabIndex, '0');
        assert.equal(codePre.role, 'region');
        assert.ok(codePre.label && codePre.label.length > 0);
        assert.equal(codePre.overflows, true);

        await page.evaluate(() => {
          const pre = document.getElementById('in-code');
          const focusables = [...document.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]):not([hidden]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')]
            .filter((el) => el.offsetParent !== null);
          const idx = focusables.indexOf(pre);
          if (idx > 0) focusables[idx - 1].focus();
        });
        await page.keyboard.press('Tab');
        const focusState = await page.evaluate(() => {
          const pre = document.getElementById('in-code');
          const cs = getComputedStyle(pre);
          return {
            isFocused: document.activeElement === pre,
            outlineStyle: cs.outlineStyle,
            outlineWidth: cs.outlineWidth,
          };
        });
        assert.equal(focusState.isFocused, true, '#in-code receives focus via Tab');
        assert.notEqual(focusState.outlineStyle, 'none', '#in-code shows focus outline');
        assert.notEqual(focusState.outlineWidth, '0px', '#in-code outline width > 0');

        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('PageDown');
        await page.waitForTimeout(150);
        const scrollTop = await page.evaluate(() => document.getElementById('in-code').scrollTop);
        assert.ok(scrollTop > 0, '#in-code scrolls with keyboard');

        await runAxe(page, '/code/ (overflowing pre)');
        assert.deepEqual(errors, [], 'code page errors');
        console.log('PASS code scrollable <pre>');
      } finally {
        await ctx.close();
      }
    }

    // 5. Verify all 14 a.chm-node links on /chemistry/ in both zh and en.
    for (const [lang, route] of [['zh', '/chemistry/'], ['en', '/chemistry/?lang=en']]) {
      const { ctx, page, errors } = await openPage(browser, baseUrl, route);
      try {
        const nodes = await page.evaluate(() =>
          [...document.querySelectorAll('#chm-map a.chm-node')].map((a) => {
            const texts = [...a.querySelectorAll('text')].map((t) => t.textContent.trim()).filter(Boolean);
            return {
              id: a.dataset.id,
              visible: texts.join(' '),
              ariaLabel: a.getAttribute('aria-label') || '',
            };
          })
        );
        assert.equal(nodes.length, 14, `${lang}: expected 14 a.chm-node links`);
        for (const n of nodes) {
          assert.ok(
            n.ariaLabel.startsWith(n.visible),
            `${lang} node ${n.id}: aria-label "${n.ariaLabel}" must start with visible SVG text "${n.visible}"`
          );
        }
        await runAxe(page, `/chemistry/ (${lang}) #chm-map`, '#chm-map');
        assert.deepEqual(errors, [], `chemistry (${lang}) page errors`);
        console.log(`PASS chemistry (${lang}) 14 SVG node labels`);
      } finally {
        await ctx.close();
      }
    }

    // 6. Verify /atlas/ sidebar brand link.
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/atlas/');
      try {
        const brand = await page.evaluate(() => {
          const a = document.querySelector('aside.sidebar a.brand');
          const mark = a?.querySelector('.brand-mark');
          return {
            hasAriaLabel: a?.hasAttribute('aria-label'),
            markHidden: mark?.getAttribute('aria-hidden'),
            srOnly: a?.querySelector('.sr-only')?.textContent.trim(),
          };
        });
        assert.equal(brand.hasAriaLabel, false, 'atlas a.brand must not have overriding aria-label');
        assert.equal(brand.markHidden, 'true', 'atlas .brand-mark must have aria-hidden="true"');
        assert.equal(brand.srOnly, '首页', 'atlas a.brand must contain .sr-only 首页');

        // Check actual computed accessible name via Chromium accessibility tree.
        const ax = await page.accessibility.snapshot();
        const findBrand = (node) => {
          if (!node) return null;
          if (node.role === 'link' && node.name && node.name.includes('ChemDB Atlas')) return node;
          for (const c of node.children || []) {
            const hit = findBrand(c);
            if (hit) return hit;
          }
          return null;
        };
        const axBrand = findBrand(ax);
        assert.ok(axBrand, 'atlas brand link found in accessibility tree');
        assert.ok(
          axBrand.name.includes('ChemDB Atlas 计算化学资源导航'),
          `atlas brand accessible name "${axBrand.name}" must contain "ChemDB Atlas 计算化学资源导航"`
        );
        assert.ok(!axBrand.name.includes('C·'), `atlas brand accessible name "${axBrand.name}" must exclude decorative "C·"`);
        assert.deepEqual(errors, [], 'atlas page errors');
        console.log(`PASS atlas brand link accessible name: "${axBrand.name}"`);
      } finally {
        await ctx.close();
      }
    }

    console.log('\nALL A11Y WIDGET REGRESSION CHECKS PASSED');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
