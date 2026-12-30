// Automated accessibility regression suite for shared accessible widgets and ARIA remediation.
// Usage: node tools/e2e/a11y-widgets.mjs
import assert from 'node:assert/strict';
import { AXE_PATH, startAudit } from './a11y-browser.mjs';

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

async function openPage(browser, baseUrl, route, options = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light', ...options });
  // Block external network requests so tests remain fast, offline, and deterministic.
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(baseUrl + route, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(350);
  return { ctx, page, errors };
}

// Keep interception active for the entire sequence. A one-shot listener per key
// can toggle Chromium's file-dialog interception while the next key is in flight.
async function checkFileChooser(page, selector) {
  const button = page.locator(selector).first();
  const events = [];
  const capture = chooser => events.push(chooser);
  page.on('filechooser', capture);
  try {
    for (const gesture of ['click', 'Enter', 'Space']) {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser'),
        gesture === 'click' ? button.click() : button.press(gesture),
      ]);
      const target = await chooser.element().evaluate((input, sel) =>
        input === document.querySelector(sel).parentElement.querySelector(':scope > input[type="file"]'), selector);
      assert.equal(target, true, `${selector} ${gesture} opens its own file input`);
      await chooser.setFiles([]);
    }
    assert.equal(events.length, 3, `${selector} opens exactly once per gesture`);
  } finally {
    page.off('filechooser', capture);
  }
}

async function main() {
  const { server, baseUrl, browser } = await startAudit();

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
        await checkFileChooser(page, '.wb-drop');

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
        await page.waitForFunction(before => document.querySelector('pre.wb-pre').scrollTop > before, focusedPre.scrollBefore, { timeout: 3000 });
        const scrollAfter = await page.evaluate(() => document.querySelector('pre.wb-pre').scrollTop);
        assert.ok(scrollAfter > focusedPre.scrollBefore, `pre.wb-pre scrolled with keyboard (${focusedPre.scrollBefore} -> ${scrollAfter})`);

        await runAxe(page, '/workbench/ (overflowing pre)');

        // Verify p.wb-modehint exposes polite status semantics and updates on click-mode switch.
        const modeHintBefore = await page.evaluate(() => {
          const hint = document.querySelector('p.wb-modehint');
          return {
            role: hint?.getAttribute('role'),
            ariaLive: hint?.getAttribute('aria-live'),
            ariaAtomic: hint?.getAttribute('aria-atomic'),
            text: hint?.textContent.trim() || '',
          };
        });
        assert.equal(modeHintBefore.role, 'status', 'p.wb-modehint must expose role="status"');
        assert.equal(modeHintBefore.ariaLive, 'polite', 'p.wb-modehint must expose aria-live="polite"');
        assert.equal(modeHintBefore.ariaAtomic, 'true', 'p.wb-modehint must expose aria-atomic="true"');
        assert.ok(modeHintBefore.text.length > 0, 'p.wb-modehint must have initial mode hint text');

        await page.locator('.wb-seg button[data-mode="measure"]').click();
        const modeHintAfter = await page.evaluate(() => ({
          pressed: document.querySelector('.wb-seg button[data-mode="measure"]')?.getAttribute('aria-pressed'),
          text: document.querySelector('p.wb-modehint')?.textContent.trim() || '',
        }));
        assert.equal(modeHintAfter.pressed, 'true', 'measure button must set aria-pressed="true"');
        assert.ok(modeHintAfter.text.length > 0 && modeHintAfter.text !== modeHintBefore.text,
          'p.wb-modehint text must update when switching to measure mode');

        assert.deepEqual(errors, [], 'workbench page errors');
        console.log('PASS workbench dropzone, scrollable <pre> & modehint status');
      } finally {
        await ctx.close();
      }
    }

    // 3. The three file inputs are built lazily in Write. A new profile starts on Audit.
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/paper/#write');
      try {
        await page.locator('#po-p-write .po-drop').first().waitFor({ state: 'visible' });
        const dropInfo = await page.evaluate(() => {
          const drops = [...document.querySelectorAll('#po-p-write .po-drop')];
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

        await checkFileChooser(page, '#po-p-write .po-drop');

        // Drag-and-drop loads a text file into the first textarea on /paper/.
        await page.evaluate(() => {
          const drop = document.querySelector('#po-p-write .po-drop');
          const dt = new DataTransfer();
          dt.items.add(new File(['Sample research idea for drag-and-drop test.'], 'idea.txt', { type: 'text/plain' }));
          drop.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
          drop.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
        });
        await page.waitForFunction(() => document.querySelector('#po-p-write textarea')?.value.includes('Sample research idea'));
        const ideaVal = await page.locator('#po-p-write textarea').first().inputValue();
        assert.ok(ideaVal.includes('Sample research idea'), 'drag-and-drop populates paper textarea');

        // Verify scrollableOutput helper on /paper/ renders focusable region with gold outline and arrow scrolling.
        const paperScroll = await page.evaluate(() => {
          const el = window.MolAstriaWidgets.scrollableOutput({
            text: Array.from({ length: 80 }, (_, i) => `Line ${i + 1}: LaTeX output content`).join('\n'),
            className: 'po-pre',
            label: '测试输出',
          });
          el.id = 'test-po-pre';
          const trigger = document.createElement('button');
          trigger.type = 'button';
          trigger.textContent = '查看输出';
          trigger.id = 'test-po-open';
          document.querySelector('#po').append(trigger, el);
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

        // Tab into the region as a reader does. Let page scrolling settle before sending scroll keys.
        await page.locator('#test-po-open').focus();
        await page.locator('#test-po-pre').evaluate(async el => {
          el.scrollIntoView({ block:'center', behavior:'instant' });
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        await page.keyboard.press('Tab');
        assert.equal(await page.evaluate(()=>document.activeElement?.id), 'test-po-pre');
        assert.ok(await page.locator('#test-po-pre').evaluate(el => getComputedStyle(el).outlineStyle !== 'none'));
        // Tab can itself scroll an ancestor. Wait for the focused scroller to be painted.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('PageDown');
        await page.waitForFunction(before => document.querySelector('#test-po-pre').scrollTop > before, 0, { timeout: 3000 });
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
        await page.waitForFunction(before => document.querySelector('#in-code').scrollTop > before, 0, { timeout: 3000 });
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

    // 7. Verify static and script-based inline lang attributes (WCAG 3.1.2 / H58) in zh and en.
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/');
      try {
        // The home page previews six records. Expand to the first full catalogue page.
        await page.locator('#more').click();
        await page.locator('#results .row-main h3', { hasText: /^Quantum ESPRESSO\s*$/ }).waitFor();
        const zhCheck = await page.evaluate(() => {
          const rows = [...document.querySelectorAll('#results .result-row')].map((row) => ({
            title: row.querySelector('.row-main h3')?.textContent.trim() || '',
            titleLang: row.querySelector('.row-main h3')?.getAttribute('lang'),
            excerpt: row.querySelector('.excerpt')?.textContent.trim() || '',
            excerptLang: row.querySelector('.excerpt')?.getAttribute('lang'),
          }));
          return {
            htmlLang: document.documentElement.lang,
            navTaglineLang: document.querySelector('.cr-brand small')?.getAttribute('lang'),
            heroEyebrowLang: document.querySelector('#hero .eyebrow')?.getAttribute('lang'),
            catalogEyebrowLang: document.querySelector('#catalog .eyebrow')?.getAttribute('lang'),
            glassEyebrowLang: document.querySelector('#glass-duo .eyebrow')?.getAttribute('lang'),
            glassPrefixLang: document.querySelector('#glass-duo .eyebrow > span')?.getAttribute('lang'),
            glassPrefixText: document.querySelector('#glass-duo .eyebrow > span')?.textContent.trim(),
            contentsEyebrowLang: document.querySelector('#contents .eyebrow')?.getAttribute('lang'),
            contentsPrefixLang: document.querySelector('#contents .eyebrow > span')?.getAttribute('lang'),
            contentsPrefixText: document.querySelector('#contents .eyebrow > span')?.textContent.trim(),
            rows,
          };
        });
        assert.equal(zhCheck.htmlLang, 'zh-CN');
        assert.equal(zhCheck.navTaglineLang, 'en', 'shared-nav tagline <small> must have lang="en"');
        assert.equal(zhCheck.heroEyebrowLang, 'en', 'hero eyebrow must have lang="en"');
        assert.equal(zhCheck.catalogEyebrowLang, 'en', 'catalog eyebrow must have lang="en"');
        assert.equal(zhCheck.glassEyebrowLang, null, 'mixed glass-duo eyebrow <p> must not force lang');
        assert.equal(zhCheck.glassPrefixLang, 'en', 'glass-duo eyebrow prefix span must have lang="en"');
        assert.equal(zhCheck.glassPrefixText, 'SOUND & LIGHT');
        assert.equal(zhCheck.contentsEyebrowLang, null, 'mixed contents eyebrow <p> must not force lang');
        assert.equal(zhCheck.contentsPrefixLang, 'en', 'contents eyebrow prefix span must have lang="en"');
        assert.equal(zhCheck.contentsPrefixText, 'CONTENTS');

        const multiWordRow = zhCheck.rows.find((r) => r.title === 'Quantum ESPRESSO');
        assert.ok(multiWordRow, 'initial catalog includes Quantum ESPRESSO');
        assert.equal(multiWordRow.titleLang, 'en', 'multi-word English title must have lang="en" in zh mode');
        assert.equal(multiWordRow.excerptLang, 'en', 'English excerpt must have lang="en" in zh mode');

        for (const acronym of ['ORCA', 'VASP', 'RDKit']) {
          const row = zhCheck.rows.find((r) => r.title === acronym);
          assert.ok(row, `initial catalog includes ${acronym}`);
          assert.equal(row.titleLang, null, `single-word acronym ${acronym} must not force lang="en"`);
        }

        // Open detail dialog for Quantum ESPRESSO and verify eyebrow + English metadata.
        await page.locator('#results .result-row', { hasText: 'Quantum ESPRESSO' }).locator('.detail-link').click();
        await page.locator('#details[open]').waitFor({ timeout: 5000 });
        const zhDetail = await page.evaluate(() => ({
          eyebrowLang: document.querySelector('#detail-body .eyebrow')?.getAttribute('lang'),
          titleLang: document.querySelector('#detail-title')?.getAttribute('lang'),
        }));
        assert.equal(zhDetail.eyebrowLang, 'en', 'detail RESOURCE / PROVENANCE eyebrow must have lang="en"');
        assert.equal(zhDetail.titleLang, 'en', 'multi-word English detail title must have lang="en" in zh mode');
        await page.locator('#close-details').click();

        // Search a Chinese query and ensure bilingual/Chinese rows keep zh-CN (no lang="en").
        await page.fill('#search', '基组');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => [...document.querySelectorAll('#results .row-main h3')].some((el) => /[㐀-鿿]/.test(el.textContent)));
        const zhHanRows = await page.evaluate(() =>
          [...document.querySelectorAll('#results .result-row')]
            .filter((row) => /[㐀-鿿]/.test(row.querySelector('.row-main h3')?.textContent || ''))
            .map((row) => ({
              titleLang: row.querySelector('.row-main h3')?.getAttribute('lang'),
              excerptHasHan: /[㐀-鿿]/.test(row.querySelector('.excerpt')?.textContent || ''),
              excerptLang: row.querySelector('.excerpt')?.getAttribute('lang'),
            }))
        );
        assert.ok(zhHanRows.length > 0, 'Chinese search returns rows with Han titles');
        for (const r of zhHanRows) {
          assert.equal(r.titleLang, null, 'Chinese/bilingual title must not get lang="en" in zh mode');
          if (r.excerptHasHan) assert.equal(r.excerptLang, null, 'Chinese/bilingual excerpt must not get lang="en" in zh mode');
        }
        assert.deepEqual(errors, [], 'zh inline lang check page errors');
        console.log('PASS inline lang attributes (zh-CN mode)');
      } finally {
        await ctx.close();
      }
    }

    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/?lang=en');
      try {
        await page.evaluate(() => window.ChemI18n?.ready);
        await page.waitForTimeout(250);
        const enCheck = await page.evaluate(() => ({
          htmlLang: document.documentElement.lang,
          navTaglineLang: document.querySelector('.cr-brand small')?.getAttribute('lang'),
          glassText: document.querySelector('#glass-duo .eyebrow')?.textContent.replace(/\s+/g, ' ').trim(),
          contentsText: document.querySelector('#contents .eyebrow')?.textContent.replace(/\s+/g, ' ').trim(),
          enOnlyLang: document.querySelector('.en-only')?.getAttribute('lang'),
          heroStageLang: document.querySelector('#hero-stage')?.getAttribute('lang'),
          taggedScriptOrStyle: [...document.querySelectorAll('script[lang="zh-CN"], style[lang="zh-CN"]')].length,
        }));
        assert.equal(enCheck.htmlLang, 'en');
        assert.equal(enCheck.navTaglineLang, 'en');
        assert.equal(enCheck.glassText, 'SOUND & LIGHT · GLASS SWITCHES', 'mixed glass-duo eyebrow translates cleanly in en mode');
        assert.equal(enCheck.contentsText, 'CONTENTS · All sections', 'mixed contents eyebrow translates cleanly in en mode');
        assert.equal(enCheck.enOnlyLang, null, 'English-only translate="no" .en-only must not get lang="zh-CN"');
        assert.equal(enCheck.heroStageLang, null, 'English-localized #hero-stage must not keep lang="zh-CN"');
        assert.equal(enCheck.taggedScriptOrStyle, 0, 'script and style elements must never receive lang="zh-CN"');

        // Search a Chinese term in English mode and verify skipped Chinese catalog rows + detail metadata get lang="zh-CN".
        await page.fill('#search', '基组');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => [...document.querySelectorAll('#results .row-main h3')].some((el) => /[㐀-鿿]/.test(el.textContent)));
        await page.waitForTimeout(150);
        const enHanRows = await page.evaluate(() =>
          [...document.querySelectorAll('#results .result-row')]
            .filter((row) => /[㐀-鿿]/.test(row.querySelector('.row-main h3')?.textContent || ''))
            .map((row) => ({
              title: row.querySelector('.row-main h3')?.textContent.trim(),
              titleLang: row.querySelector('.row-main h3')?.getAttribute('lang'),
              excerptHasHan: /[㐀-鿿]/.test(row.querySelector('.excerpt')?.textContent || ''),
              excerptLang: row.querySelector('.excerpt')?.getAttribute('lang'),
            }))
        );
        assert.ok(enHanRows.length > 0, 'en mode Chinese search returns Han rows');
        for (const r of enHanRows) {
          assert.equal(r.titleLang, 'zh-CN', `Chinese title "${r.title}" must have lang="zh-CN" in en mode`);
          if (r.excerptHasHan) assert.equal(r.excerptLang, 'zh-CN', 'Chinese excerpt must have lang="zh-CN" in en mode');
        }

        // Open detail dialog for the first Chinese catalog row.
        await page.evaluate(() => {
          const row = [...document.querySelectorAll('#results .result-row')].find((r) => /[㐀-鿿]/.test(r.querySelector('.row-main h3')?.textContent || ''));
          row?.querySelector('.detail-link')?.click();
        });
        await page.locator('#details[open]').waitFor({ timeout: 5000 });
        await page.waitForTimeout(100);
        const enDetail = await page.evaluate(() => ({
          eyebrowLang: document.querySelector('#detail-body .eyebrow')?.getAttribute('lang'),
          titleLang: document.querySelector('#detail-title')?.getAttribute('lang'),
          originLinkLangs: [...document.querySelectorAll('#detail-body .origin-list a')]
            .filter((a) => /[㐀-鿿]/.test(a.textContent || ''))
            .map((a) => a.getAttribute('lang')),
        }));
        assert.equal(enDetail.eyebrowLang, 'en', 'detail RESOURCE / PROVENANCE eyebrow must have lang="en"');
        assert.equal(enDetail.titleLang, 'zh-CN', 'Chinese detail title must have lang="zh-CN" in en mode');
        assert.ok(enDetail.originLinkLangs.length > 0 && enDetail.originLinkLangs.every((l) => l === 'zh-CN'), 'Chinese origin record links must have lang="zh-CN" in en mode');
        await page.locator('#close-details').click();

        // Verify MutationObserver tags dynamically inserted SKIP nodes with Han text while preserving explicit lang / English-only nodes.
        const dynCheck = await page.evaluate(async () => {
          const host = document.createElement('div');
          host.id = 'test-skip-lang-host';
          const directSkip = document.createElement('p');
          directSkip.className = 'why';
          directSkip.textContent = '动态插入的中文跳过节点';
          const nestedWrap = document.createElement('div');
          nestedWrap.className = 'net-item';
          const nestedH4 = document.createElement('h4');
          nestedH4.textContent = '动态嵌套中文标题';
          nestedWrap.append(nestedH4);
          const existingLang = document.createElement('p');
          existingLang.className = 'why';
          existingLang.setAttribute('lang', 'ja');
          existingLang.textContent = '日本語テスト';
          const englishSkip = document.createElement('p');
          englishSkip.className = 'why';
          englishSkip.textContent = 'English only skipped note';
          host.append(directSkip, nestedWrap, existingLang, englishSkip);
          document.body.append(host);
          await new Promise((r) => setTimeout(r, 50));
          const out = {
            directLang: directSkip.getAttribute('lang'),
            nestedLang: nestedH4.getAttribute('lang'),
            existingLang: existingLang.getAttribute('lang'),
            englishLang: englishSkip.getAttribute('lang'),
          };
          host.remove();
          return out;
        });
        assert.equal(dynCheck.directLang, 'zh-CN', 'dynamically inserted SKIP node with Han must get lang="zh-CN"');
        assert.equal(dynCheck.nestedLang, 'zh-CN', 'dynamically inserted nested SKIP node with Han must get lang="zh-CN"');
        assert.equal(dynCheck.existingLang, 'ja', 'existing lang attribute on SKIP node must be preserved');
        assert.equal(dynCheck.englishLang, null, 'English-only SKIP node must not get lang="zh-CN"');

        assert.deepEqual(errors, [], 'en inline lang check page errors');
        console.log('PASS inline lang attributes (en mode)');
      } finally {
        await ctx.close();
      }
    }

    // 8. Verify homepage Ctrl+/ shortcut is guarded when custom [aria-modal="true"] modals are open, and bare '/' never steals focus.
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/');
      try {
        const assertSlashBlockedInModal = async (selector, label) => {
          // A previous successful search can still be scrolling towards the catalogue.
          await page.evaluate(async () => {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            window.scrollTo({ top: 0, behavior: 'instant' });
          });
          const state = await page.evaluate((sel) => {
            const modal = document.querySelector(sel);
            return {
              scrollY: window.scrollY,
              focusInside: !!modal && modal.contains(document.activeElement),
              activeId: document.activeElement?.id || '',
            };
          }, selector);
          assert.equal(state.scrollY, 0, `${label}: scrollY should start at 0`);
          assert.equal(state.focusInside, true, `${label}: focus should start inside modal`);
          await page.keyboard.press('Control+/');
          await page.waitForTimeout(80);
          const after = await page.evaluate((sel) => {
            const modal = document.querySelector(sel);
            return {
              scrollY: window.scrollY,
              focusInside: !!modal && modal.contains(document.activeElement),
              activeId: document.activeElement?.id || '',
            };
          }, selector);
          assert.equal(after.focusInside, true, `${label}: pressing Ctrl+/ must keep focus inside modal`);
          assert.notEqual(after.activeId, 'search', `${label}: pressing Ctrl+/ must not focus #search`);
          assert.equal(after.scrollY, 0, `${label}: pressing Ctrl+/ must keep window.scrollY at 0`);
        };

        const assertSlashFocusesSearchAfterClose = async (label) => {
          await page.evaluate(() => {
            if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
            window.scrollTo({ top: 0, behavior: 'instant' });
          });
          await page.keyboard.press('/');
          await page.waitForTimeout(40);
          assert.notEqual(await page.evaluate(() => document.activeElement?.id || ''), 'search', `${label}: bare / must not steal focus to #search`);
          await page.keyboard.press('Control+/');
          await page.waitForTimeout(80);
          const activeId = await page.evaluate(() => document.activeElement?.id || '');
          assert.equal(activeId, 'search', `${label}: pressing Ctrl+/ after closing modal must focus #search`);
          await page.evaluate(() => {
            document.getElementById('search')?.blur();
            window.scrollTo({ top: 0, behavior: 'instant' });
          });
        };

        // 8a. Updates modal (.up-sheet) + fallback when window.MolAstriaDialog is unavailable.
        await page.evaluate(() => window.MolAstriaOpenUpdates?.());
        await page.locator('.up-sheet').waitFor({ state: 'visible', timeout: 5000 });
        await assertSlashBlockedInModal('.up-sheet', 'Updates modal');

        // Verify DOM [aria-modal="true"] fallback still blocks / if MolAstriaDialog is undefined.
        await page.evaluate(() => {
          window.__savedMolAstriaDialog = window.MolAstriaDialog;
          window.MolAstriaDialog = undefined;
        });
        await assertSlashBlockedInModal('.up-sheet', 'Updates modal (DOM fallback)');
        await page.evaluate(() => {
          window.MolAstriaDialog = window.__savedMolAstriaDialog;
          delete window.__savedMolAstriaDialog;
        });

        await page.locator('.up-sheet .up-x').click();
        await page.locator('.up-sheet').waitFor({ state: 'hidden', timeout: 5000 });
        await assertSlashFocusesSearchAfterClose('Updates modal');

        // 8b. Arrange modal (.cr-arr-glass).
        await page.locator('#cr-jump').click();
        await page.locator('#cr-mega .cr-pin-t').first().waitFor({ state: 'visible', timeout: 5000 });
        if (!(await page.locator('#cr-mega .cr-pins-edit').isVisible())) {
          await page.locator('#cr-mega .cr-pin-t').first().click();
        }
        await page.locator('#cr-mega .cr-pins-edit').waitFor({ state: 'visible', timeout: 5000 });
        await page.locator('#cr-mega .cr-pins-edit').click();
        await page.locator('.cr-arr-glass').waitFor({ state: 'visible', timeout: 5000 });
        await assertSlashBlockedInModal('.cr-arr-glass', 'Arrange modal');
        await page.locator('.cr-arr-glass .cr-arr-done').click();
        await page.locator('.cr-arr-glass').waitFor({ state: 'hidden', timeout: 5000 });
        await assertSlashFocusesSearchAfterClose('Arrange modal');

        assert.deepEqual(errors, [], 'homepage slash modal guard (desktop) page errors');
        console.log('PASS homepage slash guard (Updates & Arrange modals)');
      } finally {
        await ctx.close();
      }
    }

    // 8c. Mobile AI drawer (#cai-drawer at <= 560px viewport).
    {
      const ctx = await browser.newContext({ viewport: { width: 480, height: 900 }, colorScheme: 'light' });
      await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      try {
        await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(350);
        await page.locator('#cr-ai').click();
        await page.locator('#cai-drawer[data-open="true"][aria-modal="true"]').waitFor({ state: 'visible', timeout: 8000 });
        const skipBtn = page.locator('.cai-skip');
        if (await skipBtn.isVisible().catch(() => false)) {
          await skipBtn.click();
          await page.waitForTimeout(100);
        }
        // Focus a non-input control inside #cai-drawer so we exercise the modal guard (not TEXTAREA).
        await page.locator('#cai-drawer [data-act="close"]').focus();
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        await page.keyboard.press('Control+/');
        await page.waitForTimeout(80);
        const mobileState = await page.evaluate(() => {
          const drawer = document.getElementById('cai-drawer');
          return {
            scrollY: window.scrollY,
            focusInside: !!drawer && drawer.contains(document.activeElement),
            activeId: document.activeElement?.id || '',
          };
        });
        assert.equal(mobileState.focusInside, true, 'Mobile AI drawer: pressing Ctrl+/ must keep focus inside #cai-drawer');
        assert.notEqual(mobileState.activeId, 'search', 'Mobile AI drawer: pressing Ctrl+/ must not focus #search');
        assert.equal(mobileState.scrollY, 0, 'Mobile AI drawer: pressing Ctrl+/ must keep window.scrollY at 0');

        await page.locator('#cai-drawer [data-act="close"]').click();
        await page.waitForFunction(() => document.getElementById('cai-drawer')?.dataset.open !== 'true', { timeout: 5000 });
        await page.evaluate(() => {
          if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
          window.scrollTo({ top: 0, behavior: 'instant' });
        });
        await page.keyboard.press('/');
        await page.waitForTimeout(40);
        assert.notEqual(await page.evaluate(() => document.activeElement?.id || ''), 'search', 'Mobile AI drawer: bare / after closing must not focus #search');
        await page.keyboard.press('Control+/');
        await page.waitForTimeout(80);
        const afterCloseId = await page.evaluate(() => document.activeElement?.id || '');
        assert.equal(afterCloseId, 'search', 'Mobile AI drawer: pressing Ctrl+/ after closing must focus #search');

        assert.deepEqual(errors, [], 'homepage slash modal guard (mobile AI drawer) page errors');
        console.log('PASS homepage slash guard (mobile AI drawer)');
      } finally {
        await ctx.close();
      }
    }

    // 9. Verify Materials Lab semantics, form error binding, offline note, polling actions, and Escape tooltip dismissal.
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/workbench/?lang=en#materials');
      try {
        // Wait for initial offline health check to settle (external API requests are aborted by openPage).
        await page.waitForFunction(() => {
          const note = document.getElementById('mat-offline-note');
          return note && !note.hidden && note.textContent.trim().length > 0;
        }, { timeout: 5000 });

        // 9a. Visible offline guidance without title tooltip on non-focusable #mat-online span.
        const offlineState = await page.evaluate(() => {
          const badge = document.getElementById('mat-online');
          const note = document.getElementById('mat-offline-note');
          return {
            badgeTitle: badge?.getAttribute('title'),
            badgeText: badge?.textContent.trim(),
            noteHidden: note?.hidden,
            noteText: note?.textContent.trim(),
          };
        });
        assert.equal(offlineState.badgeTitle, null, '#mat-online must not hide offline help in a title attribute');
        assert.equal(offlineState.noteHidden, false, '#mat-offline-note must be visible when offline');
        assert.ok(offlineState.noteText.includes('Model service offline'), '#mat-offline-note must expose offline guidance text');

        // 9b. Programmatic form errors (aria-invalid + aria-describedby="mat-warn") on #mat-steps and #mat-fmax.
        await page.selectOption('#mat-relax', 'positions');
        await page.fill('#mat-steps', '200');
        const invalidSteps = await page.evaluate(() => {
          const steps = document.getElementById('mat-steps');
          const fmax = document.getElementById('mat-fmax');
          const warn = document.getElementById('mat-warn');
          const run = document.getElementById('mat-run');
          return {
            stepsInvalid: steps?.getAttribute('aria-invalid'),
            stepsDescribedBy: steps?.getAttribute('aria-describedby') || '',
            fmaxInvalid: fmax?.getAttribute('aria-invalid'),
            warnText: warn?.textContent.trim() || '',
            runDisabled: run?.disabled,
          };
        });
        assert.equal(invalidSteps.stepsInvalid, 'true', '#mat-steps must have aria-invalid="true" when > 100');
        assert.ok(invalidSteps.stepsDescribedBy.split(/\s+/).includes('mat-warn'), '#mat-steps aria-describedby must reference mat-warn');
        assert.equal(invalidSteps.fmaxInvalid, null, 'valid #mat-fmax must not be marked aria-invalid');
        assert.ok(invalidSteps.warnText.length > 0, '#mat-warn must display validation message');
        assert.equal(invalidSteps.runDisabled, true, '#mat-run must be disabled when steps is invalid');

        // Verify repeated invalid edits and blur/change keep aria-invalid="true".
        await page.fill('#mat-steps', '201');
        await page.locator('#mat-steps').blur();
        const stillInvalid = await page.evaluate(() => ({
          stepsInvalid: document.getElementById('mat-steps')?.getAttribute('aria-invalid'),
          stepsDescribedBy: document.getElementById('mat-steps')?.getAttribute('aria-describedby') || '',
        }));
        assert.equal(stillInvalid.stepsInvalid, 'true', '#mat-steps must keep aria-invalid="true" after subsequent invalid edit and blur');
        assert.ok(stillInvalid.stepsDescribedBy.split(/\s+/).includes('mat-warn'), '#mat-steps must keep aria-describedby after blur');

        // Invalid #mat-fmax also gets aria-invalid and aria-describedby; fixing #mat-steps clears only #mat-steps.
        await page.fill('#mat-fmax', '1.5');
        await page.fill('#mat-steps', '40');
        const fmaxOnlyInvalid = await page.evaluate(() => ({
          stepsInvalid: document.getElementById('mat-steps')?.getAttribute('aria-invalid'),
          stepsDescribedBy: document.getElementById('mat-steps')?.getAttribute('aria-describedby') || '',
          fmaxInvalid: document.getElementById('mat-fmax')?.getAttribute('aria-invalid'),
          fmaxDescribedBy: document.getElementById('mat-fmax')?.getAttribute('aria-describedby') || '',
        }));
        assert.equal(fmaxOnlyInvalid.stepsInvalid, null, 'valid #mat-steps must clear aria-invalid');
        assert.ok(!fmaxOnlyInvalid.stepsDescribedBy.split(/\s+/).includes('mat-warn'), 'valid #mat-steps must remove mat-warn from aria-describedby');
        assert.equal(fmaxOnlyInvalid.fmaxInvalid, 'true', 'invalid #mat-fmax must have aria-invalid="true"');
        assert.ok(fmaxOnlyInvalid.fmaxDescribedBy.split(/\s+/).includes('mat-warn'), 'invalid #mat-fmax aria-describedby must reference mat-warn');

        // Switching relax back to 'none' clears field error states.
        await page.selectOption('#mat-relax', 'none');
        const clearedOnNone = await page.evaluate(() => ({
          stepsInvalid: document.getElementById('mat-steps')?.getAttribute('aria-invalid'),
          fmaxInvalid: document.getElementById('mat-fmax')?.getAttribute('aria-invalid'),
          fmaxDescribedBy: document.getElementById('mat-fmax')?.getAttribute('aria-describedby') || '',
        }));
        assert.equal(clearedOnNone.stepsInvalid, null, '#mat-steps aria-invalid must clear when relax is none');
        assert.equal(clearedOnNone.fmaxInvalid, null, '#mat-fmax aria-invalid must clear when relax is none');
        assert.ok(!clearedOnNone.fmaxDescribedBy.split(/\s+/).includes('mat-warn'), '#mat-fmax aria-describedby must clear when relax is none');

        // 9c. POSCAR <pre> exposes role="region" and aria-label.
        await page.locator('#wb-p-materials details.mat-details summary', { hasText: 'Inspect submitted POSCAR' }).click();
        const poscarPre = await page.evaluate(() => {
          const det = [...document.querySelectorAll('#wb-p-materials details.mat-details')]
            .find((d) => d.querySelector('summary')?.textContent.includes('Inspect submitted POSCAR'));
          const pre = det?.querySelector('pre.wb-pre');
          return pre ? {
            tabIndex: pre.getAttribute('tabindex'),
            role: pre.getAttribute('role'),
            ariaLabel: pre.getAttribute('aria-label'),
          } : null;
        });
        assert.ok(poscarPre, 'POSCAR <pre.wb-pre> must exist');
        assert.equal(poscarPre.tabIndex, '0', 'POSCAR <pre> must be keyboard focusable');
        assert.equal(poscarPre.role, 'region', 'POSCAR <pre> must have role="region"');
        assert.equal(poscarPre.ariaLabel, 'Submitted POSCAR', 'POSCAR <pre> must have localized aria-label');

        // 9d. Silicon example report: stress tensor <th scope="row"> (non-sticky) and Escape tooltip dismissal.
        await page.locator('#mat-example').click();
        await page.locator('#mat-results .wb-plot svg').waitFor({ state: 'visible', timeout: 5000 });

        const stressCheck = await page.evaluate(() => {
          const table = document.querySelector('#mat-results table[aria-label*="Stress tensor"]');
          const rowHeaders = [...(table?.querySelectorAll('tbody th[scope="row"]') || [])];
          const colHeader = table?.querySelector('thead th');
          return {
            exists: !!table,
            rowHeaderTexts: rowHeaders.map((th) => th.textContent.trim()),
            rowHeaderPositions: rowHeaders.map((th) => getComputedStyle(th).position),
            colHeaderPosition: colHeader ? getComputedStyle(colHeader).position : null,
          };
        });
        assert.equal(stressCheck.exists, true, 'stress tensor table must render');
        assert.deepEqual(stressCheck.rowHeaderTexts, ['x', 'y', 'z'], 'stress tensor rows must use <th scope="row"> for x, y, z');
        assert.ok(stressCheck.rowHeaderPositions.every((p) => p !== 'sticky'), 'stress tensor row headers must not be sticky');
        assert.equal(stressCheck.colHeaderPosition, 'sticky', 'stress tensor thead column headers must remain sticky');

        // Hover the relaxation SVG plot, verify role="tooltip", dismiss with Escape, stay hidden on same-point jitter, reappear on new point or after pointerleave.
        const svgBox = await page.locator('#mat-results .wb-plot svg').boundingBox();
        assert.ok(svgBox && svgBox.width > 50, 'relaxation SVG plot must have non-zero bounding box');

        const tipState = () => page.evaluate(() => {
          const tip = document.querySelector('#mat-results .wb-plot .wb-tip');
          return tip ? { role: tip.getAttribute('role'), hidden: tip.hidden, text: tip.textContent.trim() } : null;
        });
        const moveSvg = (fracX, fracY = 0.5) => page.evaluate(({ x, y }) => {
          const svg = document.querySelector('#mat-results .wb-plot svg');
          svg.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x, clientY: y }));
        }, { x: svgBox.x + svgBox.width * fracX, y: svgBox.y + svgBox.height * fracY });
        const leaveSvg = () => page.evaluate(() => {
          const svg = document.querySelector('#mat-results .wb-plot svg');
          svg.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false }));
        });

        await moveSvg(0.25);
        const shownTip = await tipState();
        assert.equal(shownTip?.role, 'tooltip', '.wb-tip must have role="tooltip"');
        assert.equal(shownTip?.hidden, false, '.wb-tip must appear on pointermove');
        assert.ok(shownTip?.text.length > 0, '.wb-tip must show point readout');

        await page.keyboard.press('Escape');
        const afterEscape = await tipState();
        assert.equal(afterEscape?.hidden, true, 'pressing Escape must dismiss .wb-tip');

        // Minor pointer jitter on the same nearest data point must not reopen the dismissed tooltip.
        await moveSvg(0.251);
        const afterJitter = await tipState();
        assert.equal(afterJitter?.hidden, true, '.wb-tip must stay hidden on same-point jitter after Escape');

        // Moving to a different data point index reopens .wb-tip.
        await moveSvg(0.85);
        const afterNewPoint = await tipState();
        assert.equal(afterNewPoint?.hidden, false, '.wb-tip must reopen when pointer moves to a different point index');

        // Dismiss with Escape, leave SVG, and re-enter the same point -> tooltip reopens.
        await page.keyboard.press('Escape');
        assert.equal((await tipState())?.hidden, true, 'second Escape must dismiss .wb-tip');
        await leaveSvg();
        await moveSvg(0.85);
        assert.equal((await tipState())?.hidden, false, '.wb-tip must reopen after pointerleave and re-entry');

        await runAxe(page, '/workbench/?lang=en#materials', '#wb-p-materials');
        assert.deepEqual(errors, [], 'Materials Lab page errors');
        console.log('PASS Materials Lab form errors, POSCAR region, stress tensor headers & Escape tooltip');
      } finally {
        await ctx.close();
      }
    }

    // 9e. Verify Resume polling button is rendered outside role="status" in #mat-progress-actions.
    {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
      await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
      await ctx.addInitScript(() => {
        const origSetTimeout = window.setTimeout.bind(window);
        window.setTimeout = (fn, ms, ...args) => origSetTimeout(fn, ms >= 3000 ? 5 : ms, ...args);
        sessionStorage.setItem('molastria-materials-pending-v1', JSON.stringify({
          id: '0123456789abcdef',
          body: { job: 'crystal', model: 'chgnet', params: { relax: 'none', format: 'poscar', structure: '' } },
        }));
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      try {
        await page.goto(`${baseUrl}/workbench/?lang=en#materials`, { waitUntil: 'domcontentloaded' });
        await page.locator('#mat-progress-actions button').waitFor({ state: 'visible', timeout: 5000 });
        const pollingCheck = await page.evaluate(() => {
          const actions = document.getElementById('mat-progress-actions');
          const statusButtons = [...document.querySelectorAll('#wb-p-materials [role="status"] button')];
          return {
            actionsHidden: actions?.hidden,
            actionButtonText: actions?.querySelector('button')?.textContent.trim() || '',
            statusButtonCount: statusButtons.length,
          };
        });
        assert.equal(pollingCheck.actionsHidden, false, '#mat-progress-actions must be visible on polling error with pending job');
        assert.equal(pollingCheck.actionButtonText, 'Resume polling', '#mat-progress-actions must contain Resume polling button');
        assert.equal(pollingCheck.statusButtonCount, 0, 'role="status" elements must not contain interactive <button> descendants');
        assert.deepEqual(errors, [], 'Materials Lab polling action separation page errors');
        console.log('PASS Materials Lab polling actions separated from role="status"');
      } finally {
        await ctx.close();
      }
    }

    // 10. Verify modal focus containment, light-dismiss, Ctrl+K toggle, and #cai-drawer role/film focus.
    {
      const { ctx, page, errors } = await openPage(browser, baseUrl, '/');
      try {
        const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
        const assertFocusWrap = async (panelSel, label) => {
          const count = await page.evaluate(({ sel, q }) => {
            const p = document.querySelector(sel);
            if (!p) return 0;
            const list = [...p.querySelectorAll(q)].filter((n) => !n.hidden && n.offsetParent !== null && !n.closest('[hidden], [inert]'));
            if (list.length) list[list.length - 1].focus();
            return list.length;
          }, { sel: panelSel, q: focusableSelector });
          assert.ok(count >= 2, `${label}: expected >= 2 focusables, got ${count}`);

          await page.keyboard.press('Tab');
          const afterTab = await page.evaluate(({ sel, q }) => {
            const p = document.querySelector(sel);
            const list = [...p.querySelectorAll(q)].filter((n) => !n.hidden && n.offsetParent !== null && !n.closest('[hidden], [inert]'));
            return {
              inside: p.contains(document.activeElement),
              isFirst: document.activeElement === list[0],
              activeTag: document.activeElement?.tagName,
              activeId: document.activeElement?.id || '',
            };
          }, { sel: panelSel, q: focusableSelector });
          assert.equal(afterTab.inside, true, `${label}: Tab from last must stay inside panel (got ${afterTab.activeTag}#${afterTab.activeId})`);
          assert.equal(afterTab.isFirst, true, `${label}: Tab from last must wrap to first focusable`);

          await page.keyboard.press('Shift+Tab');
          const afterShiftTab = await page.evaluate(({ sel, q }) => {
            const p = document.querySelector(sel);
            const list = [...p.querySelectorAll(q)].filter((n) => !n.hidden && n.offsetParent !== null && !n.closest('[hidden], [inert]'));
            return {
              inside: p.contains(document.activeElement),
              isLast: document.activeElement === list[list.length - 1],
              activeTag: document.activeElement?.tagName,
              activeId: document.activeElement?.id || '',
            };
          }, { sel: panelSel, q: focusableSelector });
          assert.equal(afterShiftTab.inside, true, `${label}: Shift+Tab from first must stay inside panel (got ${afterShiftTab.activeTag}#${afterShiftTab.activeId})`);
          assert.equal(afterShiftTab.isLast, true, `${label}: Shift+Tab from first must wrap to last focusable`);
        };

        // 10a. #cr-mega focus wrap (normal + search filtered), outside click, Escape, and Ctrl+K toggle.
        await page.locator('.cr-grp-btn[data-group="find"]').click();
        await page.locator('#cr-mega:not([hidden])').waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await page.getAttribute('#cr-mega', 'aria-modal'), 'true', '#cr-mega aria-modal="true" when open');
        await assertFocusWrap('#cr-mega', '#cr-mega (group view)');

        await page.fill('#cr-mega .cr-find input', 'quantum');
        await page.waitForTimeout(100);
        await assertFocusWrap('#cr-mega', '#cr-mega (search filtered)');

        // Outside click closes #cr-mega
        await page.mouse.click(10, 700);
        await page.locator('#cr-mega').waitFor({ state: 'hidden', timeout: 5000 });

        // Escape closes #cr-mega and restores focus to opener
        await page.locator('.cr-grp-btn[data-group="find"]').click();
        await page.locator('#cr-mega:not([hidden])').waitFor({ state: 'visible', timeout: 5000 });
        await page.keyboard.press('Escape');
        await page.locator('#cr-mega').waitFor({ state: 'hidden', timeout: 5000 });
        assert.equal(await page.evaluate(() => document.activeElement?.dataset?.group), 'find', '#cr-mega Escape restores focus to group button');

        // Ctrl+K opens #cr-mega when closed and closes it when open
        await page.keyboard.press('Control+k');
        await page.locator('#cr-mega:not([hidden])').waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await page.evaluate(() => document.activeElement?.matches('.cr-find input')), true, 'Ctrl+K focuses search input');
        await page.keyboard.press('Control+k');
        await page.locator('#cr-mega').waitFor({ state: 'hidden', timeout: 5000 });

        // #cr-jump click toggles #cr-mega open and closed on desktop
        await page.locator('#cr-jump').click();
        await page.locator('#cr-mega:not([hidden])').waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await page.getAttribute('#cr-jump', 'aria-expanded'), 'true', '#cr-jump aria-expanded="true" when open (click)');
        assert.equal(await page.evaluate(() => document.activeElement?.matches('.cr-find input')), true, '#cr-jump click focuses search input');
        await page.fill('#cr-mega .cr-find input', 'quantum');
        await page.locator('#cr-jump').click();
        await page.locator('#cr-mega').waitFor({ state: 'hidden', timeout: 5000 });
        assert.equal(await page.getAttribute('#cr-jump', 'aria-expanded'), 'false', '#cr-jump aria-expanded="false" after second click');
        assert.equal(await page.inputValue('#cr-mega .cr-find input'), '', '#cr-jump second click clears search input');
        assert.equal(await page.evaluate(() => document.activeElement?.matches('.cr-find input')), false, '#cr-jump second click does not re-focus search input');

        // #cr-jump Enter toggles #cr-mega open and closed on desktop
        await page.locator('#cr-jump').focus();
        await page.keyboard.press('Enter');
        await page.locator('#cr-mega:not([hidden])').waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await page.getAttribute('#cr-jump', 'aria-expanded'), 'true', '#cr-jump aria-expanded="true" when open (Enter)');
        assert.equal(await page.evaluate(() => document.activeElement?.matches('.cr-find input')), true, '#cr-jump Enter focuses search input');
        await page.fill('#cr-mega .cr-find input', 'spectra');
        await page.locator('#cr-jump').focus();
        await page.keyboard.press('Enter');
        await page.locator('#cr-mega').waitFor({ state: 'hidden', timeout: 5000 });
        assert.equal(await page.getAttribute('#cr-jump', 'aria-expanded'), 'false', '#cr-jump aria-expanded="false" after second Enter');
        assert.equal(await page.inputValue('#cr-mega .cr-find input'), '', '#cr-jump second Enter clears search input');
        assert.equal(await page.evaluate(() => document.activeElement?.matches('.cr-find input')), false, '#cr-jump second Enter does not re-focus search input');

        // #cr-jump tap toggles #cr-mega open and closed on mobile
        {
          const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: 'light' });
          await mCtx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
          const mPage = await mCtx.newPage();
          const mErrors = [];
          mPage.on('pageerror', (e) => mErrors.push(e.message));
          try {
            await mPage.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
            await mPage.waitForTimeout(350);
            await mPage.locator('#cr-jump').tap();
            await mPage.locator('#cr-mega:not([hidden])').waitFor({ state: 'visible', timeout: 5000 });
            assert.equal(await mPage.getAttribute('#cr-jump', 'aria-expanded'), 'true', '#cr-jump mobile aria-expanded="true" when open');
            await mPage.fill('#cr-mega .cr-find input', 'nmr');
            await mPage.locator('#cr-jump').tap();
            await mPage.locator('#cr-mega').waitFor({ state: 'hidden', timeout: 5000 });
            assert.equal(await mPage.getAttribute('#cr-jump', 'aria-expanded'), 'false', '#cr-jump mobile aria-expanded="false" after second tap');
            assert.equal(await mPage.inputValue('#cr-mega .cr-find input'), '', '#cr-jump mobile second tap clears search input');
            assert.equal(await mPage.evaluate(() => document.activeElement?.matches('.cr-find input')), false, '#cr-jump mobile second tap does not re-focus search input');
            assert.deepEqual(mErrors, [], '#cr-jump mobile tap toggle page errors');
          } finally {
            await mCtx.close();
          }
        }

        // Ctrl+K stays blocked while arrange modal is open
        await page.locator('#cr-jump').click();
        await page.locator('#cr-mega .cr-pin-t').first().waitFor({ state: 'visible', timeout: 5000 });
        if (!(await page.locator('#cr-mega .cr-pins-edit').isVisible())) {
          await page.locator('#cr-mega .cr-pin-t').first().click();
        }
        await page.locator('#cr-mega .cr-pins-edit').click();
        await page.locator('.cr-arr-glass').waitFor({ state: 'visible', timeout: 5000 });
        await page.keyboard.press('Control+k');
        await page.waitForTimeout(100);
        assert.equal(await page.locator('#cr-mega').isHidden(), true, 'Ctrl+K blocked when arrange modal is open');
        await page.locator('.cr-arr-glass .cr-arr-done').click();
        await page.locator('.cr-arr-glass').waitFor({ state: 'hidden', timeout: 5000 });

        // 10b. #cr-disp-panel focus wrap, outside click, and Escape restore
        await page.locator('#cr-disp').click();
        await page.locator('#cr-disp-panel[data-open="true"]').waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await page.getAttribute('#cr-disp-panel', 'aria-modal'), 'true', '#cr-disp-panel aria-modal="true" when open');
        await assertFocusWrap('#cr-disp-panel', '#cr-disp-panel');
        await page.mouse.click(10, 700);
        await page.locator('#cr-disp-panel').waitFor({ state: 'hidden', timeout: 5000 });
        await page.locator('#cr-disp').click();
        await page.locator('#cr-disp-panel[data-open="true"]').waitFor({ state: 'visible', timeout: 5000 });
        await page.keyboard.press('Escape');
        await page.locator('#cr-disp-panel').waitFor({ state: 'hidden', timeout: 5000 });
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'cr-disp', '#cr-disp-panel Escape restores focus to #cr-disp');

        // 10c. #cr-acct-pop focus wrap, outside click, and Escape restore
        await page.locator('#cr-acct').click();
        await page.locator('#cr-acct-pop:not([hidden])').waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await page.getAttribute('#cr-acct-pop', 'aria-modal'), 'true', '#cr-acct-pop aria-modal="true" when open');
        await assertFocusWrap('#cr-acct-pop', '#cr-acct-pop');
        await page.mouse.click(10, 700);
        await page.locator('#cr-acct-pop').waitFor({ state: 'hidden', timeout: 5000 });
        await page.locator('#cr-acct').click();
        await page.locator('#cr-acct-pop:not([hidden])').waitFor({ state: 'visible', timeout: 5000 });
        await page.keyboard.press('Escape');
        await page.locator('#cr-acct-pop').waitFor({ state: 'hidden', timeout: 5000 });
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'cr-acct', '#cr-acct-pop Escape restores focus to #cr-acct');

        assert.deepEqual(errors, [], 'navigation dialog focus containment page errors');
        console.log('PASS navigation dialogs (#cr-mega, #cr-disp-panel, #cr-acct-pop) modal focus containment & light-dismiss');
      } finally {
        await ctx.close();
      }
    }

    // 10d. #cai-drawer role="dialog" on <div>, axe aria-allowed-role, and focus containment during .cai-film & chat on desktop and mobile.
    for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['mobile', { width: 480, height: 900 }]]) {
      const ctx = await browser.newContext({ viewport, colorScheme: 'light' });
      await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      try {
        await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(350);
        await page.locator('#cr-ai').click();
        await page.locator('#cai-drawer[data-open="true"]').waitFor({ state: 'visible', timeout: 8000 });

        const drawerMeta = await page.evaluate(() => {
          const d = document.getElementById('cai-drawer');
          return {
            tagName: d?.tagName,
            role: d?.getAttribute('role'),
            ariaLabelledby: d?.getAttribute('aria-labelledby'),
            ariaModal: d?.getAttribute('aria-modal'),
          };
        });
        assert.equal(drawerMeta.tagName, 'DIV', `#cai-drawer (${label}) must be a <div>`);
        assert.equal(drawerMeta.role, 'dialog', `#cai-drawer (${label}) must have role="dialog"`);
        assert.equal(drawerMeta.ariaLabelledby, 'cai-title', `#cai-drawer (${label}) must keep aria-labelledby="cai-title"`);
        assert.equal(drawerMeta.ariaModal, 'true', `#cai-drawer (${label}) must have aria-modal="true"`);

        // During .cai-film playback, siblings are inert and Tab / Shift+Tab keep focus on .cai-skip (never BODY)
        await page.locator('.cai-film[data-state="play"] .cai-skip').waitFor({ state: 'visible', timeout: 5000 });
        await page.waitForTimeout(100);
        const filmCheck = await page.evaluate(() => {
          const d = document.getElementById('cai-drawer');
          const siblings = [...d.children].filter((c) => !c.classList.contains('cai-film'));
          return {
            allSiblingsInert: siblings.every((c) => c.inert === true),
            activeIsSkip: document.activeElement?.classList.contains('cai-skip'),
          };
        });
        assert.equal(filmCheck.allSiblingsInert, true, `#cai-drawer (${label}): siblings must be inert during .cai-film`);
        assert.equal(filmCheck.activeIsSkip, true, `#cai-drawer (${label}): .cai-skip focused during .cai-film`);

        await page.keyboard.press('Tab');
        const afterFilmTab = await page.evaluate(() => ({
          tag: document.activeElement?.tagName,
          isSkip: document.activeElement?.classList.contains('cai-skip'),
          inside: document.getElementById('cai-drawer')?.contains(document.activeElement),
        }));
        assert.equal(afterFilmTab.inside, true, `#cai-drawer (${label}): Tab during .cai-film must stay inside drawer (got ${afterFilmTab.tag})`);
        assert.equal(afterFilmTab.isSkip, true, `#cai-drawer (${label}): Tab during .cai-film keeps focus on .cai-skip`);

        await page.keyboard.press('Shift+Tab');
        const afterFilmShiftTab = await page.evaluate(() => ({
          tag: document.activeElement?.tagName,
          isSkip: document.activeElement?.classList.contains('cai-skip'),
          inside: document.getElementById('cai-drawer')?.contains(document.activeElement),
        }));
        assert.equal(afterFilmShiftTab.inside, true, `#cai-drawer (${label}): Shift+Tab during .cai-film must stay inside drawer (got ${afterFilmShiftTab.tag})`);
        assert.equal(afterFilmShiftTab.isSkip, true, `#cai-drawer (${label}): Shift+Tab during .cai-film keeps focus on .cai-skip`);

        // Axe aria-allowed-role check on #cai-drawer
        await page.addScriptTag({ path: AXE_PATH });
        const axeRoleViolations = await page.evaluate(async () => {
          const res = await window.axe.run(document.getElementById('cai-drawer'), {
            runOnly: { type: 'rule', values: ['aria-allowed-role', 'aria-prohibited-attr'] },
          });
          return res.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
        });
        assert.deepEqual(axeRoleViolations, [], `#cai-drawer (${label}) axe aria-allowed-role violations`);

        // Skip film with Escape -> focus moves to #cai-input and siblings are no longer inert
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.querySelector('.cai-film')?.hidden === true, { timeout: 5000 });
        const afterSkip = await page.evaluate(() => {
          const d = document.getElementById('cai-drawer');
          const siblings = [...d.children].filter((c) => !c.classList.contains('cai-film'));
          return {
            anySiblingInert: siblings.some((c) => c.inert === true),
            activeId: document.activeElement?.id || '',
          };
        });
        assert.equal(afterSkip.anySiblingInert, false, `#cai-drawer (${label}): siblings must not be inert after .cai-film`);
        assert.equal(afterSkip.activeId, 'cai-input', `#cai-drawer (${label}): focus moves to #cai-input after skipping film`);

        // Tab & Shift+Tab wrap inside #cai-drawer in normal chat state
        const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
        await page.evaluate((q) => {
          const d = document.getElementById('cai-drawer');
          const list = [...d.querySelectorAll(q)].filter((n) => !n.hidden && n.offsetParent !== null && !n.closest('[hidden], [inert]'));
          list[list.length - 1].focus();
        }, focusableSelector);
        await page.keyboard.press('Tab');
        assert.equal(await page.evaluate((q) => {
          const d = document.getElementById('cai-drawer');
          const list = [...d.querySelectorAll(q)].filter((n) => !n.hidden && n.offsetParent !== null && !n.closest('[hidden], [inert]'));
          return document.activeElement === list[0];
        }, focusableSelector), true, `#cai-drawer (${label}): Tab from last wraps to first`);

        await page.keyboard.press('Shift+Tab');
        assert.equal(await page.evaluate((q) => {
          const d = document.getElementById('cai-drawer');
          const list = [...d.querySelectorAll(q)].filter((n) => !n.hidden && n.offsetParent !== null && !n.closest('[hidden], [inert]'));
          return document.activeElement === list[list.length - 1];
        }, focusableSelector), true, `#cai-drawer (${label}): Shift+Tab from first wraps to last`);

        // Escape closes #cai-drawer and restores focus to #cr-ai
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => document.getElementById('cai-drawer')?.dataset.open !== 'true', { timeout: 5000 });
        assert.equal(await page.evaluate(() => document.activeElement?.id), 'cr-ai', `#cai-drawer (${label}): Escape restores focus to #cr-ai`);

        assert.deepEqual(errors, [], `#cai-drawer (${label}) page errors`);
        console.log(`PASS #cai-drawer role, aria-allowed-role, film inert & focus wrap (${label})`);
      } finally {
        await ctx.close();
      }
    }

    // 11. Verify Arrange modal sibling move/unpin buttons, ARIA names, boundary states, and focus management (zh & en).
    for (const [lang, route] of [['zh', '/'], ['en', '/?lang=en']]) {
      const { ctx, page, errors } = await openPage(browser, baseUrl, route);
      try {
        await page.locator('#cr-disp').click();
        await page.locator('.cr-disp-arr').waitFor({ state: 'visible', timeout: 5000 });
        await page.locator('.cr-disp-arr').click();
        await page.locator('.cr-arrange.open').waitFor({ state: 'visible', timeout: 5000 });

        for (const id of ['videos', 'atlas', 'code']) {
          await page.locator(`.cr-arr-chip[data-add="${id}"]`).click();
        }

        const structure = await page.evaluate(() => {
          return [...document.querySelectorAll('.cr-arr-grid > .cr-arr-item')].map((item) => {
            const tile = item.querySelector(':scope > button.cr-arr-tile');
            const prev = item.querySelector(':scope > button.cr-arr-mv[data-move="-1"]');
            const next = item.querySelector(':scope > button.cr-arr-mv[data-move="1"]');
            const rm = item.querySelector(':scope > button.cr-arr-x');
            return {
              id: item.dataset.id,
              role: item.getAttribute('role'),
              tileTag: tile?.tagName,
              tileType: tile?.getAttribute('type'),
              tileId: tile?.dataset.id,
              tileHasNestedX: !!tile?.querySelector('.cr-arr-x'),
              tileHasNestedBtn: !!tile?.querySelector('button'),
              tileText: tile?.textContent.trim(),
              prevLabel: prev?.getAttribute('aria-label') || '',
              prevDisabled: prev?.disabled,
              prevType: prev?.getAttribute('type'),
              nextLabel: next?.getAttribute('aria-label') || '',
              nextDisabled: next?.disabled,
              nextType: next?.getAttribute('type'),
              rmLabel: rm?.getAttribute('aria-label') || '',
              rmDisabled: rm?.disabled,
              rmType: rm?.getAttribute('type'),
            };
          });
        });

        assert.deepEqual(structure.map((s) => s.id), ['videos', 'atlas', 'code'], `${lang}: 3 pinned items rendered`);
        for (const s of structure) {
          assert.equal(s.role, 'listitem', `${lang} ${s.id}: role="listitem"`);
          assert.equal(s.tileTag, 'BUTTON', `${lang} ${s.id}: .cr-arr-tile is native button`);
          assert.equal(s.tileType, 'button', `${lang} ${s.id}: .cr-arr-tile type="button"`);
          assert.equal(s.tileId, s.id, `${lang} ${s.id}: .cr-arr-tile keeps data-id`);
          assert.equal(s.tileHasNestedX, false, `${lang} ${s.id}: no nested .cr-arr-x inside .cr-arr-tile`);
          assert.equal(s.tileHasNestedBtn, false, `${lang} ${s.id}: no nested button inside .cr-arr-tile`);
          assert.ok(!s.tileText.includes('×'), `${lang} ${s.id}: tile text excludes ×`);
          assert.equal(s.prevType, 'button');
          assert.equal(s.nextType, 'button');
          assert.equal(s.rmType, 'button');
          assert.ok(s.prevLabel.length > 0, `${lang} ${s.id}: move-earlier button has aria-label`);
          assert.ok(s.nextLabel.length > 0, `${lang} ${s.id}: move-later button has aria-label`);
          assert.ok(s.rmLabel.length > 0, `${lang} ${s.id}: unpin button has aria-label`);
          assert.equal(s.rmDisabled, false, `${lang} ${s.id}: unpin button enabled`);
        }

        // Boundary disabled states for 3 items.
        assert.equal(structure[0].prevDisabled, true, `${lang}: first item move-earlier disabled`);
        assert.equal(structure[0].nextDisabled, false, `${lang}: first item move-later enabled`);
        assert.equal(structure[1].prevDisabled, false, `${lang}: middle item move-earlier enabled`);
        assert.equal(structure[1].nextDisabled, false, `${lang}: middle item move-later enabled`);
        assert.equal(structure[2].prevDisabled, false, `${lang}: last item move-earlier enabled`);
        assert.equal(structure[2].nextDisabled, true, `${lang}: last item move-later disabled`);

        // Verify Chromium accessibility tree exposes sibling buttons with roles and accessible names.
        const ax = await page.accessibility.snapshot();
        const axButtons = [];
        const walkAx = (node) => {
          if (!node) return;
          if (node.role === 'button' && node.name) axButtons.push(node.name);
          for (const c of node.children || []) walkAx(c);
        };
        walkAx(ax);
        for (const s of structure) {
          assert.ok(axButtons.includes(s.prevLabel), `${lang}: AX tree exposes "${s.prevLabel}"`);
          assert.ok(axButtons.includes(s.nextLabel), `${lang}: AX tree exposes "${s.nextLabel}"`);
          assert.ok(axButtons.includes(s.rmLabel), `${lang}: AX tree exposes "${s.rmLabel}"`);
        }

        // Single-pointer move-earlier on middle item -> reaches index 0, button disables, focus stays in item (not body).
        await page.locator('.cr-arr-item[data-id="atlas"] .cr-arr-mv[data-move="-1"]').click();
        const afterMoveEarlier = await page.evaluate(() => ({
          order: [...document.querySelectorAll('.cr-arr-grid > .cr-arr-item')].map((el) => el.dataset.id),
          stored: JSON.parse(localStorage.getItem('molastria-nav-pins') || '[]'),
          live: document.querySelector('.cr-arr-live')?.textContent || '',
          prevDisabled: document.querySelector('.cr-arr-item[data-id="atlas"] .cr-arr-mv[data-move="-1"]')?.disabled,
          activeClass: document.activeElement?.className || '',
          activeInAtlas: !!document.querySelector('.cr-arr-item[data-id="atlas"]')?.contains(document.activeElement),
          activeIsBody: document.activeElement === document.body,
        }));
        assert.deepEqual(afterMoveEarlier.order, ['atlas', 'videos', 'code'], `${lang}: single-pointer move-earlier reorders DOM`);
        assert.deepEqual(afterMoveEarlier.stored, ['atlas', 'videos', 'code'], `${lang}: single-pointer move-earlier persists to localStorage`);
        assert.ok(afterMoveEarlier.live.includes('1') && afterMoveEarlier.live.includes('3'), `${lang}: live region announces new position`);
        assert.equal(afterMoveEarlier.prevDisabled, true, `${lang}: atlas move-earlier disabled at index 0`);
        assert.equal(afterMoveEarlier.activeIsBody, false, `${lang}: focus never drops to document.body at boundary`);
        assert.equal(afterMoveEarlier.activeInAtlas, true, `${lang}: focus stays inside moved item at boundary`);

        // Single-pointer move-later on first item -> moves back to index 1 and keeps focus on the enabled move-later button.
        await page.locator('.cr-arr-item[data-id="atlas"] .cr-arr-mv[data-move="1"]').click();
        const afterMoveLater = await page.evaluate(() => ({
          order: [...document.querySelectorAll('.cr-arr-grid > .cr-arr-item')].map((el) => el.dataset.id),
          activeIsNextBtn: document.activeElement === document.querySelector('.cr-arr-item[data-id="atlas"] .cr-arr-mv[data-move="1"]'),
        }));
        assert.deepEqual(afterMoveLater.order, ['videos', 'atlas', 'code'], `${lang}: single-pointer move-later reorders DOM`);
        assert.equal(afterMoveLater.activeIsNextBtn, true, `${lang}: enabled move-later button retains focus`);

        await runAxe(page, `Arrange modal (${lang})`, '.cr-arr-glass');

        // Verify Header navigation groups (5) and Header utility buttons (7) lists, buttons, boundary states, and AX names.
        const extraLists = await page.evaluate(() => {
          const readList = (listSel, key) => {
            const list = document.querySelector(listSel);
            return {
              role: list?.getAttribute('role'),
              items: [...document.querySelectorAll(`${listSel} > .cr-arr-item`)].map((item) => {
                const tile = item.querySelector(':scope > button.cr-arr-tile');
                const prev = item.querySelector(':scope > button.cr-arr-mv[data-move="-1"]');
                const next = item.querySelector(':scope > button.cr-arr-mv[data-move="1"]');
                const rm = item.querySelector(':scope > button.cr-arr-x');
                return {
                  id: item.dataset[key],
                  role: item.getAttribute('role'),
                  tileTag: tile?.tagName,
                  tileText: tile?.textContent.trim(),
                  prevLabel: prev?.getAttribute('aria-label') || '',
                  prevDisabled: prev?.disabled,
                  nextLabel: next?.getAttribute('aria-label') || '',
                  nextDisabled: next?.disabled,
                  hasUnpin: !!rm,
                };
              }),
            };
          };
          return {
            groups: readList('.cr-arr-groups', 'group'),
            tools: readList('.cr-arr-tools', 'tool'),
          };
        });

        assert.equal(extraLists.groups.role, 'list', `${lang}: .cr-arr-groups has role="list"`);
        assert.deepEqual(extraLists.groups.items.map((x) => x.id), ['find', 'learn', 'explore', 'models', 'make'], `${lang}: 5 navigation groups rendered in default order`);
        assert.equal(extraLists.groups.items[0].prevDisabled, true, `${lang}: first group move-earlier disabled`);
        assert.equal(extraLists.groups.items[0].nextDisabled, false, `${lang}: first group move-later enabled`);
        assert.equal(extraLists.groups.items[4].prevDisabled, false, `${lang}: last group move-earlier enabled`);
        assert.equal(extraLists.groups.items[4].nextDisabled, true, `${lang}: last group move-later disabled`);

        assert.equal(extraLists.tools.role, 'list', `${lang}: .cr-arr-tools has role="list"`);
        assert.deepEqual(extraLists.tools.items.map((x) => x.id), ['jump', 'acct', 'lang', 'disp', 'bg', 'theme', 'ai'], `${lang}: 7 utility tools rendered in default order`);
        assert.equal(extraLists.tools.items[0].prevDisabled, true, `${lang}: first tool move-earlier disabled`);
        assert.equal(extraLists.tools.items[0].nextDisabled, false, `${lang}: first tool move-later enabled`);
        assert.equal(extraLists.tools.items[6].prevDisabled, false, `${lang}: last tool move-earlier enabled`);
        assert.equal(extraLists.tools.items[6].nextDisabled, true, `${lang}: last tool move-later disabled`);

        for (const item of [...extraLists.groups.items, ...extraLists.tools.items]) {
          assert.equal(item.role, 'listitem', `${lang} ${item.id}: role="listitem"`);
          assert.equal(item.tileTag, 'BUTTON', `${lang} ${item.id}: .cr-arr-tile is native button`);
          assert.equal(item.hasUnpin, false, `${lang} ${item.id}: built-in group/tool has no unpin button`);
          assert.ok(item.prevLabel.length > 0 && item.nextLabel.length > 0, `${lang} ${item.id}: move buttons have aria-labels`);
          assert.ok(axButtons.includes(item.prevLabel), `${lang}: AX tree exposes "${item.prevLabel}"`);
          assert.ok(axButtons.includes(item.nextLabel), `${lang}: AX tree exposes "${item.nextLabel}"`);
        }

        // Single-pointer move-earlier on group "make" (Tools) -> updates dialog, header, mega-menu rail/sections, localStorage, live region, focus.
        await page.locator('.cr-arr-groups .cr-arr-item[data-group="make"] .cr-arr-mv[data-move="-1"]').click();
        const afterGroupMove = await page.evaluate(() => ({
          dialogOrder: [...document.querySelectorAll('.cr-arr-groups > .cr-arr-item')].map((el) => el.dataset.group),
          headerOrder: [...document.querySelectorAll('.cr-grps > .cr-grp-btn')].map((el) => el.dataset.group),
          railOrder: [...document.querySelectorAll('#cr-mega .cr-rail > [data-rail]')].map((el) => el.dataset.rail),
          secOrder: [...document.querySelectorAll('#cr-mega .cr-sections > .cr-sec')].map((el) => el.dataset.group),
          stored: JSON.parse(localStorage.getItem('molastria-nav-groups') || '[]'),
          live: document.querySelector('.cr-arr-live')?.textContent || '',
          activeIsPrevBtn: document.activeElement === document.querySelector('.cr-arr-groups .cr-arr-item[data-group="make"] .cr-arr-mv[data-move="-1"]'),
          activeIsBody: document.activeElement === document.body,
        }));
        assert.deepEqual(afterGroupMove.dialogOrder, ['find', 'learn', 'explore', 'make', 'models'], `${lang}: group move-earlier updates dialog list`);
        assert.deepEqual(afterGroupMove.headerOrder, afterGroupMove.dialogOrder, `${lang}: group move-earlier updates live header`);
        assert.deepEqual(afterGroupMove.railOrder, afterGroupMove.dialogOrder, `${lang}: group move-earlier updates mega-menu rail`);
        assert.deepEqual(afterGroupMove.secOrder, afterGroupMove.dialogOrder, `${lang}: group move-earlier updates mega-menu sections`);
        assert.deepEqual(afterGroupMove.stored, afterGroupMove.dialogOrder, `${lang}: group move-earlier persists to molastria-nav-groups`);
        assert.ok(afterGroupMove.live.includes('4') && afterGroupMove.live.includes('5'), `${lang}: live region announces group position`);
        assert.equal(afterGroupMove.activeIsPrevBtn, true, `${lang}: group move-earlier button retains focus`);
        assert.equal(afterGroupMove.activeIsBody, false, `${lang}: focus never drops to body on group move`);

        // Single-pointer move-earlier on tool "ai" -> updates dialog, header, localStorage, live region, focus.
        await page.locator('.cr-arr-tools .cr-arr-item[data-tool="ai"] .cr-arr-mv[data-move="-1"]').click();
        const afterToolMove = await page.evaluate(() => ({
          dialogOrder: [...document.querySelectorAll('.cr-arr-tools > .cr-arr-item')].map((el) => el.dataset.tool),
          headerOrder: [...document.querySelectorAll('.cr-tools > [data-tool]')].map((el) => el.dataset.tool),
          stored: JSON.parse(localStorage.getItem('molastria-nav-tools') || '[]'),
          live: document.querySelector('.cr-arr-live')?.textContent || '',
          activeIsPrevBtn: document.activeElement === document.querySelector('.cr-arr-tools .cr-arr-item[data-tool="ai"] .cr-arr-mv[data-move="-1"]'),
        }));
        assert.deepEqual(afterToolMove.dialogOrder, ['jump', 'acct', 'lang', 'disp', 'bg', 'ai', 'theme'], `${lang}: tool move-earlier updates dialog list`);
        assert.deepEqual(afterToolMove.headerOrder, afterToolMove.dialogOrder, `${lang}: tool move-earlier updates live header`);
        assert.deepEqual(afterToolMove.stored, afterToolMove.dialogOrder, `${lang}: tool move-earlier persists to molastria-nav-tools`);
        assert.ok(afterToolMove.live.includes('6') && afterToolMove.live.includes('7'), `${lang}: live region announces tool position`);
        assert.equal(afterToolMove.activeIsPrevBtn, true, `${lang}: tool move-earlier button retains focus`);

        // Keyboard reorder (Home / Delete guard) on group and tool tiles.
        await page.locator('.cr-arr-groups .cr-arr-tile[data-group="make"]').focus();
        await page.keyboard.press('Home');
        await page.keyboard.press('Delete');
        const afterGroupHome = await page.evaluate(() => ({
          order: [...document.querySelectorAll('.cr-arr-groups > .cr-arr-item')].map((el) => el.dataset.group),
          prevDisabled: document.querySelector('.cr-arr-groups .cr-arr-item[data-group="make"] .cr-arr-mv[data-move="-1"]')?.disabled,
          activeInMake: !!document.querySelector('.cr-arr-groups .cr-arr-item[data-group="make"]')?.contains(document.activeElement),
        }));
        assert.deepEqual(afterGroupHome.order, ['make', 'find', 'learn', 'explore', 'models'], `${lang}: Home moves group to index 0 and Delete does not remove it`);
        assert.equal(afterGroupHome.prevDisabled, true, `${lang}: group move-earlier disabled at index 0`);
        assert.equal(afterGroupHome.activeInMake, true, `${lang}: focus remains inside moved group item at boundary`);

        // Target size >= 24x24 CSS px and no horizontal overflow inside .cr-arr-glass (desktop).
        const desktopGeometry = await page.evaluate(() => {
          const glass = document.querySelector('.cr-arr-glass');
          const mvs = [...document.querySelectorAll('.cr-arr-glass .cr-arr-mv')].map((btn) => {
            const r = btn.getBoundingClientRect();
            return { w: r.width, h: r.height, label: btn.getAttribute('aria-label') };
          });
          return {
            overflowX: glass ? glass.scrollWidth - glass.clientWidth : 0,
            minW: Math.min(...mvs.map((m) => m.w)),
            minH: Math.min(...mvs.map((m) => m.h)),
            count: mvs.length,
          };
        });
        assert.ok(desktopGeometry.count >= 24, `${lang}: all move buttons measured (${desktopGeometry.count})`);
        assert.ok(desktopGeometry.minW >= 23.5 && desktopGeometry.minH >= 23.5, `${lang}: desktop move buttons >= 24x24 (${desktopGeometry.minW}x${desktopGeometry.minH})`);
        assert.ok(desktopGeometry.overflowX <= 1, `${lang}: no horizontal overflow in .cr-arr-glass on desktop (${desktopGeometry.overflowX}px)`);

        // Reset groups and tools via .cr-arr-order -> resets both header and dialog lists + announces.
        await page.locator('.cr-arr-order').click();
        const afterOrderReset = await page.evaluate(() => ({
          dialogGroups: [...document.querySelectorAll('.cr-arr-groups > .cr-arr-item')].map((el) => el.dataset.group),
          headerGroups: [...document.querySelectorAll('.cr-grps > .cr-grp-btn')].map((el) => el.dataset.group),
          dialogTools: [...document.querySelectorAll('.cr-arr-tools > .cr-arr-item')].map((el) => el.dataset.tool),
          headerTools: [...document.querySelectorAll('.cr-tools > [data-tool]')].map((el) => el.dataset.tool),
          storedGroups: localStorage.getItem('molastria-nav-groups'),
          storedTools: localStorage.getItem('molastria-nav-tools'),
          live: document.querySelector('.cr-arr-live')?.textContent || '',
          firstGroupPrevDisabled: document.querySelector('.cr-arr-groups > .cr-arr-item:first-child .cr-arr-mv[data-move="-1"]')?.disabled,
          lastToolNextDisabled: document.querySelector('.cr-arr-tools > .cr-arr-item:last-child .cr-arr-mv[data-move="1"]')?.disabled,
        }));
        assert.deepEqual(afterOrderReset.dialogGroups, ['find', 'learn', 'explore', 'models', 'make'], `${lang}: .cr-arr-order resets dialog groups`);
        assert.deepEqual(afterOrderReset.headerGroups, ['find', 'learn', 'explore', 'models', 'make'], `${lang}: .cr-arr-order resets header groups`);
        assert.deepEqual(afterOrderReset.dialogTools, ['jump', 'acct', 'lang', 'disp', 'bg', 'theme', 'ai'], `${lang}: .cr-arr-order resets dialog tools`);
        assert.deepEqual(afterOrderReset.headerTools, ['jump', 'acct', 'lang', 'disp', 'bg', 'theme', 'ai'], `${lang}: .cr-arr-order resets header tools`);
        assert.equal(afterOrderReset.storedGroups, null, `${lang}: .cr-arr-order clears molastria-nav-groups`);
        assert.equal(afterOrderReset.storedTools, null, `${lang}: .cr-arr-order clears molastria-nav-tools`);
        assert.ok(afterOrderReset.live.length > 0, `${lang}: .cr-arr-order announces reset in live region`);
        assert.equal(afterOrderReset.firstGroupPrevDisabled, true, `${lang}: boundary disabled state refreshed for groups`);
        assert.equal(afterOrderReset.lastToolNextDisabled, true, `${lang}: boundary disabled state refreshed for tools`);

        // Unpin down to 1 item -> both move buttons disabled, unpin still enabled.
        await page.locator('.cr-arr-item[data-id="videos"] .cr-arr-x').click();
        await page.locator('.cr-arr-item[data-id="code"] .cr-arr-x').click();
        const singleState = await page.evaluate(() => {
          const item = document.querySelector('.cr-arr-grid > .cr-arr-item');
          return {
            count: document.querySelectorAll('.cr-arr-grid > .cr-arr-item').length,
            id: item?.dataset.id,
            prevDisabled: item?.querySelector('.cr-arr-mv[data-move="-1"]')?.disabled,
            nextDisabled: item?.querySelector('.cr-arr-mv[data-move="1"]')?.disabled,
            rmDisabled: item?.querySelector('.cr-arr-x')?.disabled,
          };
        });
        assert.equal(singleState.count, 1, `${lang}: 1 item remaining`);
        assert.equal(singleState.id, 'atlas');
        assert.equal(singleState.prevDisabled, true, `${lang}: single item move-earlier disabled`);
        assert.equal(singleState.nextDisabled, true, `${lang}: single item move-later disabled`);
        assert.equal(singleState.rmDisabled, false, `${lang}: single item unpin button remains enabled`);

        // Unpin last item -> focus moves to first pool chip button.
        await page.locator('.cr-arr-item[data-id="atlas"] .cr-arr-x').click();
        const afterLastUnpin = await page.evaluate(() => ({
          count: document.querySelectorAll('.cr-arr-grid > .cr-arr-item').length,
          focusedPoolChip: document.activeElement === document.querySelector('.cr-arr-pool button'),
        }));
        assert.equal(afterLastUnpin.count, 0, `${lang}: all items unpinned`);
        assert.equal(afterLastUnpin.focusedPoolChip, true, `${lang}: focus moves to first pool chip when last item unpinned`);

        await page.locator('.cr-arr-done').click();
        await page.locator('.cr-arr-glass').waitFor({ state: 'hidden', timeout: 5000 });
        assert.deepEqual(errors, [], `Arrange modal (${lang}) page errors`);
        console.log(`PASS Arrange modal sibling reorder/unpin buttons & focus (${lang})`);
      } finally {
        await ctx.close();
      }
    }

    // ── WCAG 2.2 SC 1.4.13 Accessible Tooltips (MolAstriaWidgets.createTooltip) ──
    {
      // Helper to verify tooltip hoverability, Escape dismissal, and same-mark suppression.
      const assertTooltipBox = async (page, tipSelector, label) => {
        const info = await page.evaluate((sel) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return {
            hidden: el.hidden,
            role: el.getAttribute('role'),
            pointerEvents: cs.pointerEvents,
            text: (el.textContent || '').trim(),
            rect: { x: r.x, y: r.y, width: r.width, height: r.height },
          };
        }, tipSelector);
        assert.ok(info, `${label}: tooltip element exists`);
        assert.equal(info.hidden, false, `${label}: tooltip is visible`);
        assert.equal(info.role, 'tooltip', `${label}: tooltip has role="tooltip"`);
        assert.equal(info.pointerEvents, 'auto', `${label}: tooltip has pointer-events: auto`);
        assert.ok(info.text.length > 0 && info.rect.width > 0 && info.rect.height > 0, `${label}: tooltip has content and non-zero box`);
        return info;
      };

      // 1. AI Lab (/lab/) Pareto chart tooltip: hoverable, dismissible, same-mark suppression, keyboard focus, click activation.
      {
        const { ctx, page, errors } = await openPage(browser, baseUrl, '/lab/');
        try {
          await page.locator('[data-load-demo]').first().click();
          await page.waitForSelector('#pareto-chart .pt', { timeout: 5000 });
          // The SVG group also contains a label. Its bounding-box centre may land
          // in whitespace between the text and the marker, depending on the font.
          const dot = page.locator('#pareto-chart .pt .dot').first();
          await page.evaluate(() => document.fonts.ready.then(() => true));
          // Let the scroll event settle before hovering; scrolling dismisses tooltips.
          await dot.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
          await dot.hover();
          await page.locator('#tip').waitFor({ state: 'visible' });
          const ptBox = await dot.boundingBox();
          assert.ok(ptBox, '/lab/: Pareto point bounding box found');
          const px = ptBox.x + ptBox.width / 2;
          const py = ptBox.y + ptBox.height / 2;

          await page.mouse.move(px, py);
          const shown = await assertTooltipBox(page, '#tip', '/lab/ hover');

          // Move pointer onto the tooltip box and wait past the 200 ms close grace timer.
          await page.mouse.move(shown.rect.x + shown.rect.width / 2, shown.rect.y + shown.rect.height / 2, { steps: 4 });
          await page.waitForTimeout(320);
          assert.equal(await page.evaluate(() => document.getElementById('tip').hidden), false, '/lab/: tooltip stays visible when pointer hovers tooltip');

          // Move back onto mark, press Escape, verify immediate hide without moving pointer.
          await page.mouse.move(px, py);
          await page.keyboard.press('Escape');
          assert.equal(await page.evaluate(() => document.getElementById('tip').hidden), true, '/lab/: Escape dismisses tooltip immediately');

          // Slight move within the same mark must not reopen it.
          await page.mouse.move(px + 1, py + 1);
          assert.equal(await page.evaluate(() => document.getElementById('tip').hidden), true, '/lab/: slight pointermove on same mark keeps dismissed tooltip hidden');

          // Leave mark then re-enter -> reopens.
          await page.mouse.move(10, 10);
          await page.waitForTimeout(50);
          await page.mouse.move(px, py);
          await assertTooltipBox(page, '#tip', '/lab/ reopen after leave');

          // Keyboard focus on .pt shows tooltip; Escape dismisses without moving focus.
          await page.mouse.move(10, 10);
          await page.waitForTimeout(260);
          const focusedKey = await page.evaluate(() => {
            const pt = document.querySelector('#pareto-chart .pt');
            pt.focus();
            return pt.dataset.key;
          });
          await assertTooltipBox(page, '#tip', '/lab/ keyboard focus');
          await page.keyboard.press('Escape');
          const afterEscFocus = await page.evaluate(() => ({
            hidden: document.getElementById('tip').hidden,
            activeKey: document.activeElement?.dataset?.key || null,
          }));
          assert.equal(afterEscFocus.hidden, true, '/lab/: Escape dismisses focused tooltip');
          assert.equal(afterEscFocus.activeKey, focusedKey, '/lab/: Escape preserves keyboard focus on .pt');

          // Click activation still opens cards tab.
          await dot.click();
          await page.waitForTimeout(100);
          const cardsActive = await page.evaluate(() => !document.getElementById('tab-cards')?.hidden);
          assert.equal(cardsActive, true, '/lab/: clicking Pareto point still opens cards view');

          assert.deepEqual(errors, [], '/lab/ tooltip page errors');
          console.log('PASS /lab/ accessible tooltip (hoverable, Escape, focus, click)');
        } finally {
          await ctx.close();
        }
      }

      // 2. Hub Entity Network (/hub/network.html): hoverable, Escape with search suggestions, wheel zoom hides, click activates.
      {
        const { ctx, page, errors } = await openPage(browser, baseUrl, '/hub/network.html?q=DFT', { reducedMotion: 'reduce' });
        try {
          // The force layout is random. Use the graph's keyboard navigation to centre
          // a real node, then leave and re-enter it with the pointer.
          const graph = page.locator('#graph');
          await page.locator('#netStats .stat').first().waitFor();
          await graph.scrollIntoViewIfNeeded();
          await graph.focus();
          const settleScroll = () => page.evaluate(() => new Promise(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
          await settleScroll();
          await graph.press(']');
          await page.locator('#tooltip').waitFor({ state: 'visible' });
          const focused = await assertTooltipBox(page, '#tooltip', '/hub/network.html keyboard');
          const graphBox = await graph.boundingBox();
          assert.ok(graphBox, '/hub/network.html: graph canvas box found');
          const hit = { x: graphBox.x + graphBox.width / 2, y: graphBox.y + graphBox.height / 2 };
          await page.mouse.move(hit.x, hit.y);
          await page.mouse.move(10, 10);
          await page.locator('#tooltip').waitFor({ state: 'hidden' });
          await page.mouse.move(hit.x, hit.y);
          const shown = await assertTooltipBox(page, '#tooltip', '/hub/network.html hover');

          assert.equal(shown.text, focused.text, 'keyboard and pointer expose the same node');
          // Move pointer onto #tooltip and verify persistence past grace delay.
          await page.mouse.move(shown.rect.x + shown.rect.width / 2, shown.rect.y + shown.rect.height / 2, { steps: 4 });
          await page.waitForTimeout(320);
          assert.equal(await page.evaluate(() => document.getElementById('tooltip').hidden), false, '/hub/network.html: tooltip stays visible when pointer hovers tooltip');

          // Return to node, press Escape -> dismisses immediately; slight move on same node keeps it dismissed.
          await page.mouse.move(hit.x, hit.y);
          await assertTooltipBox(page, '#tooltip', '/hub/network.html re-hover');
          await page.keyboard.press('Escape');
          assert.equal(await page.evaluate(() => document.getElementById('tooltip').hidden), true, '/hub/network.html: Escape dismisses graph tooltip');
          await page.mouse.move(hit.x + 1, hit.y + 1);
          assert.equal(await page.evaluate(() => document.getElementById('tooltip').hidden), true, '/hub/network.html: slight move on same node keeps tooltip dismissed');

          // Leave canvas, re-hover node, open search suggestions without scrolling, press Escape -> both dismiss.
          await page.mouse.move(10, 10);
          await page.waitForTimeout(50);
          await page.mouse.move(hit.x, hit.y);
          await assertTooltipBox(page, '#tooltip', '/hub/network.html reopen before search Escape');
          await page.evaluate(() => {
            const q = document.getElementById('netQ');
            q.value = 'DFT';
            q.focus({ preventScroll: true });
          });
          await page.locator('#netSuggest').waitFor({ state: 'visible' });
          await settleScroll();
          const current = await graph.boundingBox();
          const x = current.x + current.width / 2, y = current.y + current.height / 2;
          await page.mouse.move(x, y);
          await assertTooltipBox(page, '#tooltip', '/hub/network.html before search Escape');
          await page.keyboard.press('Escape');
          const afterSearchEsc = await page.evaluate(() => ({
            suggestHidden: document.getElementById('netSuggest').hidden,
            tipHidden: document.getElementById('tooltip').hidden,
          }));
          assert.equal(afterSearchEsc.suggestHidden, true, '/hub/network.html: Escape closes search suggestions');
          assert.equal(afterSearchEsc.tipHidden, true, '/hub/network.html: Escape also dismisses open graph tooltip');

          // Dispatch in one task so Escape always precedes the pending 60ms suggestion timer.
          const stayedClosed = await page.evaluate(async () => {
            const q = document.getElementById('netQ');
            q.value = 'DFT methods';
            q.dispatchEvent(new Event('input', { bubbles: true }));
            q.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            await new Promise(resolve => setTimeout(resolve, 120));
            return document.getElementById('netSuggest').hidden && q.getAttribute('aria-expanded') === 'false';
          });
          assert.equal(stayedClosed, true, '/hub/network.html: pending suggestions stay dismissed after a quick Escape');

          // Moving focus to search may have scrolled the page for keyboard clearance.
          await page.mouse.move(10, 10);
          await settleScroll();
          await page.mouse.move(x, y);
          await assertTooltipBox(page, '#tooltip', '/hub/network.html reopen before wheel');
          await page.mouse.wheel(0, -120);
          await page.locator('#tooltip').waitFor({ state: 'hidden', timeout: 1000 });
          assert.equal(await page.evaluate(() => document.getElementById('tooltip').hidden), true, '/hub/network.html: wheel zoom hides tooltip immediately');

          assert.deepEqual(errors, [], '/hub/network.html tooltip page errors');
          console.log('PASS /hub/network.html accessible tooltip (hoverable, Escape, wheel zoom)');
        } finally {
          await ctx.close();
        }
      }

      // 3. Research Atlas charts (/compare/, /top20/, /cn-top20/)
      for (const route of ['/research-atlas/app/compare/', '/research-atlas/app/top20/', '/research-atlas/app/cn-top20/']) {
        const { ctx, page, errors } = await openPage(browser, baseUrl, route);
        try {
          await page.waitForSelector('.plot svg path[fill], .plot svg circle, .plot svg rect[fill]', { timeout: 8000 });
          const mark = await page.evaluate(() => {
            const candidates = [...document.querySelectorAll('.plot svg path[fill], .plot svg rect[fill], .plot svg circle')];
            for (const el of candidates) {
              const fill = el.getAttribute('fill');
              if (!fill || fill === 'none' || fill === 'transparent') continue;
              const r = el.getBoundingClientRect();
              if (r.width >= 6 && r.height >= 6) {
                el.scrollIntoView({ block: 'center' });
                const r2 = el.getBoundingClientRect();
                return { x: r2.x + r2.width / 2, y: r2.y + r2.height / 2 };
              }
            }
            return null;
          });
          assert.ok(mark, `${route}: chart mark found`);
          await page.waitForTimeout(100);
          await page.mouse.move(mark.x, mark.y);
          const shown = await assertTooltipBox(page, '.viz-tip', `${route} hover`);

          await page.mouse.move(shown.rect.x + shown.rect.width / 2, shown.rect.y + shown.rect.height / 2, { steps: 4 });
          await page.waitForTimeout(320);
          assert.equal(await page.evaluate(() => document.querySelector('.viz-tip').hidden), false, `${route}: tooltip persists when hovered`);

          await page.mouse.move(mark.x, mark.y);
          await page.keyboard.press('Escape');
          assert.equal(await page.evaluate(() => document.querySelector('.viz-tip').hidden), true, `${route}: Escape dismisses tooltip`);

          await page.mouse.move(mark.x + 1, mark.y + 1);
          assert.equal(await page.evaluate(() => document.querySelector('.viz-tip').hidden), true, `${route}: slight move on same mark stays dismissed`);

          assert.deepEqual(errors, [], `${route} tooltip page errors`);
          console.log(`PASS ${route} accessible tooltip`);
        } finally {
          await ctx.close();
        }
      }

      // 4. Research Atlas maps (/na-quantum-chem-map/, /cn-quantum-chem-map/)
      for (const route of ['/research-atlas/app/na-quantum-chem-map/', '/research-atlas/app/cn-quantum-chem-map/']) {
        const { ctx, page, errors } = await openPage(browser, baseUrl, route);
        try {
          await page.waitForFunction(() => !document.getElementById('loading'), null, { timeout: 10000 });
          await page.waitForTimeout(300);

          // Scan canvas grid (avoiding left panel x < 340) to find a professor node.
          let hit = null;
          for (let y = 140; y <= 760 && !hit; y += 22) {
            for (let x = 380; x <= 1180 && !hit; x += 22) {
              await page.mouse.move(x, y);
              const open = await page.evaluate(() => !document.getElementById('tip').hidden);
              if (open) hit = { x, y };
            }
          }
          assert.ok(hit, `${route}: found hoverable professor node on map canvas`);
          const shown = await assertTooltipBox(page, '#tip', `${route} hover`);

          await page.mouse.move(shown.rect.x + shown.rect.width / 2, shown.rect.y + shown.rect.height / 2, { steps: 4 });
          await page.waitForTimeout(320);
          assert.equal(await page.evaluate(() => document.getElementById('tip').hidden), false, `${route}: map tooltip persists when hovered`);

          await page.mouse.move(hit.x, hit.y);
          await page.keyboard.press('Escape');
          assert.equal(await page.evaluate(() => document.getElementById('tip').hidden), true, `${route}: Escape dismisses map tooltip`);

          await page.mouse.move(hit.x + 0.5, hit.y + 0.5);
          assert.equal(await page.evaluate(() => document.getElementById('tip').hidden), true, `${route}: slight move on same map node stays dismissed`);

          // Leave, re-hover, then wheel zoom -> hides immediately.
          await page.mouse.move(10, 10);
          await page.waitForTimeout(50);
          await page.mouse.move(hit.x, hit.y);
          await assertTooltipBox(page, '#tip', `${route} reopen before zoom`);
          await page.mouse.wheel(0, -120);
          await page.locator('#tip').waitFor({ state: 'hidden', timeout: 1000 });
          assert.equal(await page.evaluate(() => document.getElementById('tip').hidden), true, `${route}: wheel zoom hides map tooltip immediately`);

          assert.deepEqual(errors, [], `${route} tooltip page errors`);
          console.log(`PASS ${route} accessible tooltip`);
        } finally {
          await ctx.close();
        }
      }

      // 5. Research Atlas Companies (/research-atlas/app/na-companies/)
      {
        const { ctx, page, errors } = await openPage(browser, baseUrl, '/research-atlas/app/na-companies/');
        try {
          const bar = await page.evaluate(() => {
            const el = document.querySelector('rect[data-tip]');
            if (!el) return null;
            el.scrollIntoView({ block: 'center' });
            const r = el.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          });
          assert.ok(bar, '/research-atlas/app/na-companies/: [data-tip] bar found');
          await page.waitForTimeout(100);
          await page.mouse.move(bar.x, bar.y);
          const shown = await assertTooltipBox(page, '#tip', '/research-atlas/app/na-companies/ hover');

          await page.mouse.move(shown.rect.x + shown.rect.width / 2, shown.rect.y + shown.rect.height / 2, { steps: 4 });
          await page.waitForTimeout(320);
          assert.equal(await page.evaluate(() => document.getElementById('tip').hidden), false, '/research-atlas/app/na-companies/: tooltip persists when hovered');

          await page.mouse.move(bar.x, bar.y);
          await page.keyboard.press('Escape');
          assert.equal(await page.evaluate(() => document.getElementById('tip').hidden), true, '/research-atlas/app/na-companies/: Escape dismisses tooltip');

          await page.mouse.move(bar.x + 1, bar.y + 1);
          assert.equal(await page.evaluate(() => document.getElementById('tip').hidden), true, '/research-atlas/app/na-companies/: slight move on same bar stays dismissed');

          assert.deepEqual(errors, [], '/research-atlas/app/na-companies/ tooltip page errors');
          console.log('PASS /research-atlas/app/na-companies/ accessible tooltip');
        } finally {
          await ctx.close();
        }
      }
    }

    // 10. Semantic roles and unique landmarks across /news/, /pro/, /pro/account.html, and /train/ in light & dark modes.
    {
      const LANDMARK_RULES = ['aria-allowed-role', 'landmark-unique', 'scrollable-region-focusable'];
      const routes = ['/news/', '/pro/', '/pro/account.html', '/train/'];
      for (const colorScheme of ['light', 'dark']) {
        for (const route of routes) {
          const { ctx, page, errors } = await openPage(browser, baseUrl, route, { colorScheme });
          try {
            if (route === '/pro/account.html') {
              await page.waitForSelector('#acct-login:not([hidden])');
              assert.equal(await page.getAttribute('#tab-signin', 'aria-controls'), 'login-panel');
              assert.equal(await page.getAttribute('#tab-vip', 'aria-controls'), 'login-panel');
              assert.equal(await page.getAttribute('#login-panel', 'role'), 'tabpanel');
              assert.equal(await page.getAttribute('#login-panel', 'aria-labelledby'), 'tab-signin');
              assert.equal(await page.getAttribute('#login-form', 'role'), null);
              assert.equal(await page.getAttribute('#login-form', 'aria-labelledby'), null);
              await page.click('#tab-vip');
              assert.equal(await page.getAttribute('#login-panel', 'aria-labelledby'), 'tab-vip');
              await page.click('#tab-signin');
              assert.equal(await page.getAttribute('#login-panel', 'aria-labelledby'), 'tab-signin');
            } else if (route === '/news/') {
              const newsInfo = await page.evaluate(() => ({
                schemes: [...document.querySelectorAll('figure.nw-scheme')].map((el) => ({
                  role: el.getAttribute('role'),
                  tabindex: el.getAttribute('tabindex'),
                  svgRole: el.querySelector('svg')?.getAttribute('role'),
                })),
                tables: [...document.querySelectorAll('.nw-table-wrap')].map((el) => ({
                  role: el.getAttribute('role'),
                  tabindex: el.getAttribute('tabindex'),
                  label: el.getAttribute('aria-label'),
                })),
              }));
              // Lower bounds: every new story adds tables and diagrams, so an exact count breaks on the next one.
              assert.ok(newsInfo.schemes.length >= 3, `news renders its figure.nw-scheme diagrams (${newsInfo.schemes.length})`);
              for (const s of newsInfo.schemes) {
                assert.equal(s.role, null, 'figure.nw-scheme must not set role="region"');
                assert.equal(s.tabindex, '0', 'figure.nw-scheme must remain keyboard focusable');
                assert.equal(s.svgRole, 'img', 'figure.nw-scheme svg keeps role="img"');
              }
              assert.ok(newsInfo.tables.length >= 35, `news renders its .nw-table-wrap containers (${newsInfo.tables.length})`);
              for (const t of newsInfo.tables) {
                assert.equal(t.role, 'group', '.nw-table-wrap must use role="group"');
                assert.equal(t.tabindex, '0', '.nw-table-wrap must remain keyboard focusable');
                assert.ok(t.label && t.label.length > 0, '.nw-table-wrap keeps accessible label');
              }
            } else {
              const expectedTables = route === '/pro/' ? 1 : 7;
              const tableInfo = await page.evaluate(() =>
                [...document.querySelectorAll('.table-wrap')].map((el) => ({
                  role: el.getAttribute('role'),
                  tabindex: el.getAttribute('tabindex'),
                  labelledby: el.getAttribute('aria-labelledby'),
                })),
              );
              assert.equal(tableInfo.length, expectedTables, `${route} renders ${expectedTables} .table-wrap containers`);
              for (const t of tableInfo) {
                assert.equal(t.role, 'group', `${route} .table-wrap must use role="group"`);
                assert.equal(t.tabindex, '0', `${route} .table-wrap must remain keyboard focusable`);
                assert.ok(t.labelledby && t.labelledby.length > 0, `${route} .table-wrap keeps aria-labelledby`);
              }
            }

            await page.addScriptTag({ path: AXE_PATH });
            const results = await page.evaluate(async (rules) => {
              return await window.axe.run(document, {
                runOnly: { type: 'rule', values: rules },
              });
            }, LANDMARK_RULES);
            const fmt = (list) =>
              list.map((r) => `${r.id}: ${r.nodes.map((n) => `${n.target.join(' ')} (${n.failureSummary || ''})`).join('; ')}`);
            assert.deepEqual(fmt(results.violations), [], `axe violations on ${colorScheme} ${route}`);
            assert.deepEqual(errors, [], `page errors on ${colorScheme} ${route}`);
            console.log(`PASS semantic roles & landmarks (${colorScheme}): ${route}`);
          } finally {
            await ctx.close();
          }
        }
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
