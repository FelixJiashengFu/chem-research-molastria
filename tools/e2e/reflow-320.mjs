// Automated WCAG 2.2 SC 1.4.10 Reflow (320x568) regression suite for science pages.
// Usage: node tools/e2e/reflow-320.mjs
import assert from 'node:assert/strict';
import { startAudit } from './a11y-browser.mjs';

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

const SHARED_REFLOW_PAGES = [
  '/resources/forum.html',
  '/resources/conferences.html',
  '/resources/software.html',
  '/research-atlas/app/compare/',
  '/api/',
  '/dft/history/app/',
];

const RESIZE_REFLOW_PAGES = [
  '/qchem/app/index.html',
  '/qchem/app/index.html?lang=en',
  '/research-atlas/app/mcgill/index.html',
  '/research-atlas/app/uoft/index.html',
  '/research-atlas/app/stanford/index.html',
  '/research-atlas/app/schools/mit/index.html',
  '/research-atlas/app/schools/tsinghua/index.html',
  '/news/index.html?lang=en',
];

const TEXT_SPACING_PAGES = [
  '/shelf/index.html',
  '/videos/index.html',
  '/index.html',
  '/spectra/index.html',
  '/news/index.html',
  '/news/index.html?lang=en',
];

const WCAG_TEXT_SPACING_CSS = `
* {
  line-height: 1.5 !important;
  letter-spacing: 0.12em !important;
  word-spacing: 0.16em !important;
}
p {
  margin-bottom: 2em !important;
}
`;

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
  const { server, baseUrl, browser } = await startAudit();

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

    // 4. Verify the six shared-template routes at 320x568 with zero horizontal scroll and no clipped content.
    for (const route of SHARED_REFLOW_PAGES) {
      const { ctx, page, errors } = await openPage(browser, baseUrl, route);
      try {
        const check = await page.evaluate(() => {
          window.scrollTo(1000, 0);
          return {
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            scrollX: window.scrollX,
          };
        });
        assert.ok(
          check.scrollWidth <= check.clientWidth,
          `320px overflow on ${route}: scrollWidth=${check.scrollWidth} > clientWidth=${check.clientWidth}`
        );
        assert.equal(
          check.scrollX,
          0,
          `Horizontal scroll possible on ${route}: window.scrollX=${check.scrollX} after window.scrollTo(1000, 0)`
        );

        if (route.startsWith('/resources/')) {
          const resCheck = await page.evaluate(() => {
            const cw = document.documentElement.clientWidth;
            const links = [...document.querySelectorAll('.rs-list a')];
            const overflowing = links.filter((a) => a.getBoundingClientRect().right > cw + 0.5).length;
            return { total: links.length, overflowing };
          });
          assert.ok(resCheck.total > 0, `${route} should render .rs-list links`);
          assert.equal(resCheck.overflowing, 0, `${route} .rs-list links must stay within 320px viewport`);
        } else if (route === '/api/') {
          const apiCheck = await page.evaluate(() => {
            const cw = document.documentElement.clientWidth;
            const inlineCodes = [...document.querySelectorAll('.doc p code, .doc li code')].filter((el) => !el.closest('pre'));
            const overflowingInline = inlineCodes.filter((el) => el.getBoundingClientRect().right > cw + 0.5).length;
            const preCode = document.querySelector('.doc .api-code code');
            const preWrap = preCode ? getComputedStyle(preCode).whiteSpace : null;
            return { inlineCount: inlineCodes.length, overflowingInline, preWrap };
          });
          assert.ok(apiCheck.inlineCount > 0, '/api/ should contain inline .doc code elements');
          assert.equal(apiCheck.overflowingInline, 0, '/api/ inline .doc code must wrap within 320px viewport');
          assert.equal(apiCheck.preWrap, 'pre', '/api/ .api-code code must retain white-space: pre');
        } else if (route === '/research-atlas/app/compare/') {
          const cmpCheck = await page.evaluate(() => {
            const wraps = [...document.querySelectorAll('.vs .tbl-wrap')];
            const scrollable = wraps.filter((w) => {
              const ov = getComputedStyle(w).overflowX;
              return ov === 'auto' || ov === 'scroll';
            }).length;
            return { total: wraps.length, scrollable };
          });
          assert.ok(cmpCheck.total > 0, '/research-atlas/app/compare/ should have .vs .tbl-wrap containers');
          assert.equal(cmpCheck.scrollable, cmpCheck.total, '/research-atlas/app/compare/ .vs .tbl-wrap must scroll locally');
        } else if (route === '/dft/history/app/') {
          const dftCheck = await page.evaluate(() => {
            const card = document.querySelector('.card');
            const stage = document.querySelector('.stage');
            return {
              hasCard: !!card,
              cardScrollWidth: card ? card.scrollWidth : 0,
              cardClientWidth: card ? card.clientWidth : 0,
              stageOverflowX: stage ? getComputedStyle(stage).overflowX : null,
            };
          });
          assert.ok(dftCheck.hasCard, '/dft/history/app/ should render .card');
          assert.ok(
            dftCheck.cardScrollWidth <= dftCheck.cardClientWidth + 1,
            `/dft/history/app/ .card text must not overflow or clip (${dftCheck.cardScrollWidth} > ${dftCheck.cardClientWidth})`
          );
          assert.ok(
            dftCheck.stageOverflowX === 'clip' || dftCheck.stageOverflowX === 'hidden',
            `/dft/history/app/ .stage must contain horizontal overflow (got ${dftCheck.stageOverflowX})`
          );
        }

        assert.deepEqual(errors, [], `Uncaught page errors on ${route}`);
        console.log(`PASS 320px shared reflow: ${route} (${check.scrollWidth}/${check.clientWidth}, scrollX=${check.scrollX})`);
      } finally {
        await ctx.close();
      }
    }

    // 5. Verify 1280x800 -> 320x568 viewport resize reflow on QChem, sampled research-atlas school pages, and news demos.
    for (const route of RESIZE_REFLOW_PAGES) {
      const { ctx, page, errors } = await openPage(browser, baseUrl, route, { width: 1280, height: 800 });
      try {
        const isQchem = route.startsWith('/qchem/app/');
        const isNews = route.startsWith('/news/');
        if (isQchem) {
          // The color scale and numeric tables only reach their final width after the water example runs.
          await page.waitForFunction(() => document.querySelector('#popBox table .num') &&
            document.querySelector('#eTable .num') && document.getElementById('cbMax')?.textContent.trim());
        } else if (isNews) {
          await page.evaluate(() => window.MOLASTRIA_NEWS_START && window.MOLASTRIA_NEWS_START());
          await page.waitForSelector('.nw-demo[data-demo="orbchain"] svg.nw-dpsvg');
          await page.waitForSelector('.nw-demo[data-demo="femoscale"] svg.sp-plot');
          const desktopNews = await page.evaluate(() => {
            const read = (demo, sel) => {
              const svg = document.querySelector(`.nw-demo[data-demo="${demo}"] .sp-plot-host ${sel}`);
              return svg ? svg.viewBox.baseVal.width : null;
            };
            return {
              orbchain: read('orbchain', 'svg.nw-dpsvg'),
              femoscale: read('femoscale', 'svg.sp-plot'),
            };
          });
          assert.equal(desktopNews.orbchain, 720, 'orbchain should mount with 720px viewBox at 1280px');
          assert.equal(desktopNews.femoscale, 720, 'femoscale should mount with 720px viewBox at 1280px');
          // Change controls before resize to verify state preservation across breakpoint redraws.
          await page.click('.nw-demo[data-demo="orbchain"] button[data-k="ord"][data-v="near"]');
          await page.click('.nw-demo[data-demo="femoscale"] button[data-k="unit"][data-v="kcal"]');
        } else {
          await page.waitForSelector('#graph');
        }
        await page.setViewportSize({ width: 320, height: 568 });
        await page.waitForTimeout(350);
        const check = await page.evaluate(() => {
          window.scrollTo(1000, 0);
          return {
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            scrollX: window.scrollX,
          };
        });
        assert.ok(
          check.scrollWidth <= check.clientWidth,
          `1280->320px resize overflow on ${route}: scrollWidth=${check.scrollWidth} > clientWidth=${check.clientWidth}`
        );
        assert.equal(
          check.scrollX,
          0,
          `Horizontal scroll possible after 1280->320px resize on ${route}: window.scrollX=${check.scrollX}`
        );

        if (isQchem) {
          const canvasCheck = await page.evaluate(() => {
            const cw = document.documentElement.clientWidth;
            const ids = ['plot', 'levels', 'mol3d', 'conv', 'cbar', 'cbMax'];
            const overflowing = [];
            for (const id of ids) {
              const el = document.getElementById(id);
              if (!el) throw new Error('Missing QChem result element #' + id);
              const rect = el.getBoundingClientRect();
              if (rect.width <= 0 || rect.right > cw + 0.5) {
                overflowing.push({ id, right: rect.right, width: rect.width, cw });
              }
            }
            return { checked: ids.length, overflowing };
          });
          assert.deepEqual(
            canvasCheck.overflowing,
            [],
            `QChem canvases overflow 320px viewport after resize: ${JSON.stringify(canvasCheck.overflowing)}`
          );
          for (const selector of ['#eTable', '#popBox table']) {
            const accessible = await page.locator(selector).evaluate((table) => {
              const region = table.closest('[role="region"]');
              if (!region || region.tabIndex !== 0 || !document.getElementById(region.getAttribute('aria-labelledby'))) return false;
              const max = region.scrollWidth - region.clientWidth;
              region.scrollLeft = max;
              return region.scrollLeft >= max - 1 && region.getBoundingClientRect().right <= window.innerWidth;
            });
            assert.ok(accessible, selector + ' must stay readable in a labelled, keyboard-accessible scroll region');
          }
        } else if (route.startsWith('/research-atlas/app/')) {
          const graphCheck = await page.evaluate(() => {
            const graph = document.getElementById('graph');
            if (!graph) return null;
            const cs = getComputedStyle(graph);
            const rect = graph.getBoundingClientRect();
            return {
              overflow: cs.overflow,
              overflowX: cs.overflowX,
              minWidth: cs.minWidth,
              right: rect.right,
              cw: document.documentElement.clientWidth,
            };
          });
          assert.ok(graphCheck, `${route} should render #graph`);
          assert.ok(
            graphCheck.overflowX === 'hidden' || graphCheck.overflowX === 'clip',
            `${route} #graph must contain horizontal overflow (got ${graphCheck.overflowX})`
          );
          assert.ok(
            graphCheck.right <= graphCheck.cw + 0.5,
            `${route} #graph right edge (${graphCheck.right}) exceeds 320px viewport (${graphCheck.cw})`
          );
        } else if (isNews) {
          const measureNewsDemos = () => page.evaluate(() => {
            const cw = document.documentElement.clientWidth;
            const inspect = (demo, sel, btnSel) => {
              const root = document.querySelector(`.nw-demo[data-demo="${demo}"]`);
              const host = root?.querySelector('.sp-plot-host');
              const svg = host?.querySelector(sel);
              const btn = root?.querySelector(btnSel);
              const rect = svg?.getBoundingClientRect();
              return {
                found: !!(host && svg),
                hostScrollWidth: host ? host.scrollWidth : 0,
                hostClientWidth: host ? host.clientWidth : 0,
                viewBoxWidth: svg ? svg.viewBox.baseVal.width : 0,
                svgRight: rect ? rect.right : 0,
                pressed: btn ? btn.getAttribute('aria-pressed') : null,
                cw,
              };
            };
            return {
              orbchain: inspect('orbchain', 'svg.nw-dpsvg', 'button[data-k="ord"][data-v="near"]'),
              femoscale: inspect('femoscale', 'svg.sp-plot', 'button[data-k="unit"][data-v="kcal"]'),
            };
          });
          const slimNews = await measureNewsDemos();
          for (const [name, info] of Object.entries(slimNews)) {
            assert.ok(info.found, `${route} should render responsive SVG for ${name}`);
            assert.equal(info.viewBoxWidth, 400, `${name} viewBox width should switch to 400 after 1280->320px resize (got ${info.viewBoxWidth})`);
            assert.ok(
              info.hostScrollWidth <= info.hostClientWidth,
              `${name} .sp-plot-host overflows after 1280->320px resize: scrollWidth=${info.hostScrollWidth} > clientWidth=${info.hostClientWidth}`
            );
            assert.ok(
              info.svgRight <= info.cw + 0.5,
              `${name} SVG right edge (${info.svgRight}) exceeds 320px viewport (${info.cw})`
            );
            assert.equal(info.pressed, 'true', `${name} control state must be preserved after 1280->320px resize`);
          }

          // Resize back to 1280x800 without reload and verify desktop viewBox and state are restored.
          await page.setViewportSize({ width: 1280, height: 800 });
          await page.waitForTimeout(250);
          const restoredNews = await measureNewsDemos();
          for (const [name, info] of Object.entries(restoredNews)) {
            assert.equal(info.viewBoxWidth, 720, `${name} viewBox width should return to 720 after 320->1280px resize (got ${info.viewBoxWidth})`);
            assert.equal(info.pressed, 'true', `${name} control state must be preserved after 320->1280px resize`);
          }
        }

        assert.deepEqual(errors, [], `Uncaught page errors on ${route}`);
        console.log(`PASS 1280->320px resize reflow: ${route} (${check.scrollWidth}/${check.clientWidth}, scrollX=${check.scrollX})`);
      } finally {
        await ctx.close();
      }
    }

    // 6. Verify WCAG 2.2 SC 1.4.12 text-spacing overrides introduce zero newly clipped text elements.
    const measureClippedText = (page) => page.evaluate(() => {
      const clipped = [];
      for (const el of document.querySelectorAll('*')) {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden') continue;
        const text = [...el.childNodes]
          .filter((n) => n.nodeType === 3 && n.textContent.trim())
          .map((n) => n.textContent.trim())
          .join(' ');
        if (!text) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width < 2 || rect.height < 2) continue;
        const clipX = (cs.overflowX === 'hidden' || cs.overflowX === 'clip') && el.scrollWidth > el.clientWidth + 2;
        const clipY = (cs.overflowY === 'hidden' || cs.overflowY === 'clip') && el.scrollHeight > el.clientHeight + 2;
        if (clipX || clipY) {
          const cls = typeof el.className === 'string' && el.className.trim()
            ? '.' + el.className.trim().split(/\s+/).join('.')
            : '';
          clipped.push({
            key: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${cls}|${text.slice(0, 40)}`,
            clipX: clipX ? el.scrollWidth - el.clientWidth : 0,
            clipY: clipY ? el.scrollHeight - el.clientHeight : 0,
          });
        }
      }
      return clipped;
    });

    for (const route of TEXT_SPACING_PAGES) {
      const { ctx, page, errors } = await openPage(browser, baseUrl, route, { width: 1280, height: 800 });
      try {
        await page.waitForTimeout(300);
        const before = await measureClippedText(page);
        const beforeKeys = new Set(before.map((item) => item.key));
        await page.addStyleTag({ content: WCAG_TEXT_SPACING_CSS });
        await page.waitForTimeout(200);
        const after = await measureClippedText(page);
        const newlyClipped = after.filter((item) => !beforeKeys.has(item.key));
        assert.deepEqual(
          newlyClipped,
          [],
          `WCAG 1.4.12 text-spacing overrides caused ${newlyClipped.length} newly clipped text element(s) on ${route}: ${JSON.stringify(newlyClipped.slice(0, 5))}`
        );
        assert.deepEqual(errors, [], `Uncaught page errors on ${route}`);
        console.log(`PASS WCAG 1.4.12 text spacing: ${route} (baseline=${before.length}, after=${after.length}, newlyClipped=0)`);
      } finally {
        await ctx.close();
      }
    }

    // 7. Verify news card summaries (.nw-card p) have zero clipping under WCAG 1.4.12 text spacing at 1280x800 and 320x568.
    const measureClippedNewsCards = (page) => page.evaluate(() => {
      const cards = [...document.querySelectorAll('.nw-card p')];
      const clipped = [];
      for (const el of cards) {
        const cs = getComputedStyle(el);
        const clipX = (cs.overflowX === 'hidden' || cs.overflowX === 'clip') && el.scrollWidth > el.clientWidth + 2;
        const clipY = (cs.overflowY === 'hidden' || cs.overflowY === 'clip') && el.scrollHeight > el.clientHeight + 2;
        if (clipX || clipY) {
          clipped.push({
            text: el.textContent.trim().slice(0, 40),
            clipX: clipX ? el.scrollWidth - el.clientWidth : 0,
            clipY: clipY ? el.scrollHeight - el.clientHeight : 0,
          });
        }
      }
      return { total: cards.length, clipped };
    });

    for (const route of ['/news/index.html', '/news/index.html?lang=en']) {
      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 320, height: 568 },
      ]) {
        const { ctx, page, errors } = await openPage(browser, baseUrl, route, viewport);
        try {
          await page.waitForTimeout(300);
          const beforeCards = await measureClippedNewsCards(page);
          assert.ok(beforeCards.total > 0, `${route} should render .nw-card p elements`);
          assert.deepEqual(
            beforeCards.clipped,
            [],
            `Baseline clipped .nw-card p on ${route} at ${viewport.width}x${viewport.height}: ${JSON.stringify(beforeCards.clipped.slice(0, 5))}`
          );

          await page.addStyleTag({ content: WCAG_TEXT_SPACING_CSS });
          await page.waitForTimeout(200);
          const afterCards = await measureClippedNewsCards(page);
          assert.deepEqual(
            afterCards.clipped,
            [],
            `WCAG 1.4.12 text-spacing overrides clipped .nw-card p on ${route} at ${viewport.width}x${viewport.height}: ${JSON.stringify(afterCards.clipped.slice(0, 5))}`
          );
          assert.deepEqual(errors, [], `Uncaught page errors on ${route} at ${viewport.width}x${viewport.height}`);
          console.log(
            `PASS WCAG 1.4.12 news cards: ${route} @ ${viewport.width}x${viewport.height} (cards=${afterCards.total}, clipped=0)`
          );
        } finally {
          await ctx.close();
        }
      }
    }

    console.log('\nALL 320PX REFLOW AND TEXT-SPACING CHECKS PASSED');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
