// Automated accessibility regression suite for global scroll padding, focus clearance
// (WCAG 2.2 SC 2.4.11 / SC 2.4.12), and scrollable hero belt (WCAG 2.2 SC 2.4.7).
// Usage: node tools/e2e/a11y-focus-clearance.mjs
import assert from 'node:assert/strict';
import { startAudit } from './a11y-browser.mjs';
const SAVE_SHOTS = process.env.SAVE_SHOTS === '1';

async function openPage(browser, baseUrl, route, { viewport, reducedMotion = 'no-preference' }) {
  const ctx = await browser.newContext({
    viewport,
    colorScheme: 'light',
    reducedMotion,
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(baseUrl + route, { waitUntil: 'load' });
  await page.waitForTimeout(450);
  return { ctx, page, errors };
}

async function inspectActiveOverlap(page) {
  return await page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body || el === document.documentElement) {
      return { skip: true, issues: [] };
    }
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return { skip: true, issues: [] };

    const overlaps = (a, b) => (
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    );
    const isVisible = (node) => {
      if (!node) return false;
      const cs = getComputedStyle(node);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
      const nr = node.getBoundingClientRect();
      return nr.width > 0 && nr.height > 0;
    };

    const issues = [];
    const describe = (node) => {
      const id = node.id ? `#${node.id}` : '';
      const cls = typeof node.className === 'string' && node.className.trim()
        ? `.${node.className.trim().split(/\s+/).slice(0, 2).join('.')}`
        : '';
      return `${node.tagName.toLowerCase()}${id}${cls}`;
    };

    const checkObs = (sel) => {
      const obs = document.querySelector(sel);
      if (!obs || !isVisible(obs)) return;
      if (obs.contains(el) || el.contains(obs)) return;
      const or = obs.getBoundingClientRect();
      if (overlaps(r, or)) {
        issues.push({
          obstructor: sel,
          target: describe(el),
          targetRect: { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) },
          obsRect: { top: Math.round(or.top), bottom: Math.round(or.bottom), left: Math.round(or.left), right: Math.round(or.right) },
        });
      }
    };

    if (!el.closest('.cr-header, .cr-dl, .cr-arrange, .cr-bgpick, .cr-disp, .cr-acct-pop, .cr-mega, dialog, [role="dialog"]')) {
      checkObs('.cr-header');
      checkObs('.wb-tabs');
      checkObs('.cr-dl');
    }

    return {
      skip: false,
      target: describe(el),
      issues,
    };
  });
}

async function testScrollPaddingAndClearance(browser, baseUrl, reducedMotion) {
  const { ctx, page, errors } = await openPage(browser, baseUrl, '/', {
    viewport: { width: 1280, height: 800 },
    reducedMotion,
  });
  try {
    const initial = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      const prop = document.documentElement.style.getPropertyValue('--cr-dl-clearance').trim();
      const dl = document.querySelector('.cr-dl');
      return {
        scrollPaddingTop: cs.scrollPaddingTop,
        scrollPaddingBottom: cs.scrollPaddingBottom,
        clearanceProp: prop,
        dlVisible: dl ? getComputedStyle(dl).visibility !== 'hidden' && getComputedStyle(dl).display !== 'none' : false,
      };
    });

    assert.ok(parseFloat(initial.scrollPaddingTop) >= 64, `scroll-padding-top should be >= 64px, got ${initial.scrollPaddingTop}`);
    assert.ok(parseFloat(initial.scrollPaddingBottom) > 40, `scroll-padding-bottom should be > 40px when .cr-dl is visible, got ${initial.scrollPaddingBottom}`);
    assert.ok(initial.clearanceProp && initial.clearanceProp !== '0px', `--cr-dl-clearance should be active, got "${initial.clearanceProp}"`);
    assert.equal(initial.dlVisible, true, '.cr-dl should be visible during idle browsing');

    // Fold .cr-dl -> --cr-dl-clearance updates to 0px
    await page.click('.cr-dl-x');
    await page.waitForTimeout(100);
    const folded = await page.evaluate(() => ({
      prop: document.documentElement.style.getPropertyValue('--cr-dl-clearance').trim(),
      computed: getComputedStyle(document.documentElement).scrollPaddingBottom,
      foldedAttr: document.querySelector('.cr-dl')?.dataset.folded,
    }));
    assert.equal(folded.foldedAttr, 'true', '.cr-dl should be folded');
    assert.equal(folded.prop, '0px', '--cr-dl-clearance should be 0px when folded');
    assert.equal(parseFloat(folded.computed), 0, 'scroll-padding-bottom should be 0px when folded');

    // Unfold .cr-dl -> --cr-dl-clearance restores
    await page.click('.cr-dl-fab');
    await page.waitForTimeout(100);
    const unfolded = await page.evaluate(() => ({
      prop: document.documentElement.style.getPropertyValue('--cr-dl-clearance').trim(),
      computed: getComputedStyle(document.documentElement).scrollPaddingBottom,
      foldedAttr: document.querySelector('.cr-dl')?.dataset.folded,
    }));
    assert.equal(unfolded.foldedAttr, 'false', '.cr-dl should be unfolded');
    assert.ok(parseFloat(unfolded.computed) > 40, 'scroll-padding-bottom should restore when unfolded');

    // Hide .cr-dl on narrow viewport (<760px) -> --cr-dl-clearance updates to 0px
    await page.setViewportSize({ width: 640, height: 800 });
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.cr-dl')).display === 'none' &&
      document.documentElement.style.getPropertyValue('--cr-dl-clearance').trim() === '0px', null, { timeout:3000 });
    const hidden = await page.evaluate(() => ({
      prop: document.documentElement.style.getPropertyValue('--cr-dl-clearance').trim(),
      computed: getComputedStyle(document.documentElement).scrollPaddingBottom,
    }));
    assert.equal(hidden.prop, '0px', '--cr-dl-clearance should be 0px when .cr-dl is hidden');
    assert.equal(parseFloat(hidden.computed), 0, 'scroll-padding-bottom should be 0px when hidden');

    assert.deepEqual(errors, [], `page errors on scroll-padding test (${reducedMotion})`);
    console.log(`PASS scroll-padding & --cr-dl-clearance (${reducedMotion})`);
  } finally {
    await ctx.close();
  }
}

async function testHeroBelt(browser, baseUrl, reducedMotion) {
  const { ctx, page, errors } = await openPage(browser, baseUrl, '/', {
    viewport: { width: 1280, height: 800 },
    reducedMotion,
  });
  try {
    const firstChip = page.locator('#st-belt .st-chip').first();
    await firstChip.focus();
    // Simulate keyboard navigation so :focus-visible activates on Tab
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await page.waitForTimeout(150);

    const chipChecks = [];
    for (let i = 0; i < 12; i++) {
      const state = await page.evaluate((idx) => {
        const belt = document.getElementById('st-belt');
        const track = belt.querySelector('.st-track');
        const active = document.activeElement;
        const br = belt.getBoundingClientRect();
        const ar = active.getBoundingClientRect();
        const bcs = getComputedStyle(belt);
        const tcs = getComputedStyle(track);
        const acs = getComputedStyle(active);
        const dupes = [...belt.querySelectorAll('.st-chip[aria-hidden="true"]')];
        const allDupesHidden = dupes.every((d) => getComputedStyle(d).display === 'none' && d.getAttribute('tabindex') === '-1');
        return {
          idx,
          isChip: active.classList.contains('st-chip'),
          dataI: Number(active.dataset.i),
          beltOverflowX: bcs.overflowX,
          beltMask: bcs.maskImage || bcs.webkitMaskImage,
          trackAnimationName: tcs.animationName,
          allDupesHidden,
          outlineWidth: parseFloat(acs.outlineWidth),
          // Allow 1px rounding tolerance; outline+offset (5px) should fit inside belt bounds
          leftClear: ar.left >= br.left + 3,
          rightClear: ar.right <= br.right - 3,
          topClear: ar.top >= br.top + 3,
          bottomClear: ar.bottom <= br.bottom - 3,
          br: { left: Math.round(br.left), right: Math.round(br.right), top: Math.round(br.top), bottom: Math.round(br.bottom) },
          ar: { left: Math.round(ar.left), right: Math.round(ar.right), top: Math.round(ar.top), bottom: Math.round(ar.bottom) },
        };
      }, i);
      chipChecks.push(state);
      assert.equal(state.isChip, true, `Tab step ${i} should focus a .st-chip`);
      assert.equal(state.dataI, i, `Tab step ${i} should focus chip index ${i}, got ${state.dataI}`);
      assert.equal(state.beltOverflowX, 'auto', `#st-belt should be overflow-x: auto when focused`);
      assert.equal(state.beltMask, 'none', `#st-belt mask should be removed when focused`);
      assert.equal(state.trackAnimationName, 'none', `.st-track animation should be suspended when focused`);
      assert.equal(state.allDupesHidden, true, `duplicate .st-chip pass should be hidden and non-tabbable`);
      assert.ok(state.outlineWidth >= 2.5, `chip ${i} should preserve 3px focus outline, got ${state.outlineWidth}`);
      assert.ok(state.leftClear && state.rightClear && state.topClear && state.bottomClear,
        `chip ${i} focus ring clipped: belt=${JSON.stringify(state.br)} chip=${JSON.stringify(state.ar)}`);

      if (SAVE_SHOTS && reducedMotion === 'no-preference' && i === 4) {
        await page.screenshot({ path: '/tmp/home-belt-chip05.png' });
      }
      if (i < 11) {
        await page.keyboard.press('Tab');
        await page.waitForTimeout(60);
      }
    }

    // Tabbing past the 12th chip should leave #st-belt (never focus duplicate pass)
    await page.keyboard.press('Tab');
    await page.waitForTimeout(80);
    const leftBelt = await page.evaluate(() => !document.getElementById('st-belt').contains(document.activeElement));
    assert.equal(leftBelt, true, 'Tab past chip 12 should exit #st-belt without entering duplicate chips');

    assert.deepEqual(errors, [], `page errors on hero belt test (${reducedMotion})`);
    console.log(`PASS hero belt 12-chip keyboard scroll (${reducedMotion})`);
  } finally {
    await ctx.close();
  }
}

async function testSpecificControls(browser, baseUrl, reducedMotion) {
  // 1. .metrics > a on /
  {
    const { ctx, page, errors } = await openPage(browser, baseUrl, '/', {
      viewport: { width: 1280, height: 800 },
      reducedMotion,
    });
    try {
      const count = await page.locator('.metrics > a').count();
      assert.ok(count >= 4, 'Home page should have 4 .metrics > a links');
      // Position page so .metrics > a starts near bottom behind .cr-dl, then focus via keyboard
      await page.evaluate(() => {
        const firstMetric = document.querySelector('.metrics > a');
        const rect = firstMetric.getBoundingClientRect();
        window.scrollBy(0, rect.bottom - window.innerHeight + 10);
      });
      await page.waitForTimeout(100);
      await page.keyboard.press('Shift'); // ensure keyboard mode
      for (let i = 0; i < count; i++) {
        await page.locator('.metrics > a').nth(i).focus();
        await page.waitForTimeout(80);
        const check = await inspectActiveOverlap(page);
        assert.deepEqual(check.issues, [], `Overlap on .metrics > a[${i}] (${reducedMotion}): ${JSON.stringify(check.issues)}`);
        if (SAVE_SHOTS && reducedMotion === 'no-preference' && i === 0) {
          await page.screenshot({ path: '/tmp/home-metrics-focus.png' });
        }
      }
      assert.deepEqual(errors, [], `page errors on / metrics test (${reducedMotion})`);
    } finally {
      await ctx.close();
    }
  }

  // 2. <select> controls on /workbench/
  {
    const { ctx, page, errors } = await openPage(browser, baseUrl, '/workbench/', {
      viewport: { width: 1280, height: 800 },
      reducedMotion,
    });
    try {
      const selects = await page.locator('main select').all();
      assert.ok(selects.length > 0, '/workbench/ should have <select> controls');
      await page.keyboard.press('Shift');
      for (let i = 0; i < selects.length; i++) {
        const visible = await selects[i].isVisible();
        if (!visible) continue;
        // Scroll the select near the bottom behind .cr-dl before focusing
        await selects[i].evaluate((el) => {
          const r = el.getBoundingClientRect();
          window.scrollBy(0, r.bottom - window.innerHeight + 12);
        });
        await page.waitForTimeout(60);
        await selects[i].focus();
        await page.waitForTimeout(80);
        const check = await inspectActiveOverlap(page);
        assert.deepEqual(check.issues, [], `Overlap on /workbench/ select[${i}] (${reducedMotion}): ${JSON.stringify(check.issues)}`);
        if (SAVE_SHOTS && reducedMotion === 'no-preference' && i === 0) {
          await page.screenshot({ path: '/tmp/workbench-select-focus.png' });
        }
      }
      assert.deepEqual(errors, [], `page errors on /workbench/ select test (${reducedMotion})`);
    } finally {
      await ctx.close();
    }
  }

  console.log(`PASS specific controls (.metrics > a, /workbench/ <select>) (${reducedMotion})`);
}

async function testTabAndShiftTabSweep(browser, baseUrl, route, viewport, reducedMotion) {
  const { ctx, page, errors } = await openPage(browser, baseUrl, route, { viewport, reducedMotion });
  try {
    // Focus first visible interactive element inside <main>
    await page.evaluate(() => {
      const main = document.querySelector('main');
      const candidates = [...(main?.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])') || [])];
      const first = candidates.find((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      if (first) first.focus();
    });
    await page.waitForTimeout(80);

    const steps = 45;
    for (let i = 0; i < steps; i++) {
      const check = await inspectActiveOverlap(page);
      assert.deepEqual(
        check.issues,
        [],
        `Forward Tab overlap on ${route} (${viewport.width}x${viewport.height}, ${reducedMotion}) step ${i}: ${JSON.stringify(check.issues)}`,
      );
      await page.keyboard.press('Tab');
      await page.waitForTimeout(35);
    }

    // Reverse Shift+Tab sweep
    for (let i = 0; i < steps; i++) {
      await page.keyboard.press('Shift+Tab');
      await page.waitForTimeout(35);
      const check = await inspectActiveOverlap(page);
      assert.deepEqual(
        check.issues,
        [],
        `Reverse Shift+Tab overlap on ${route} (${viewport.width}x${viewport.height}, ${reducedMotion}) step ${i}: ${JSON.stringify(check.issues)}`,
      );
      if (SAVE_SHOTS && route === '/manual/' && viewport.width === 1280 && reducedMotion === 'no-preference' && i === 12) {
        await page.screenshot({ path: '/tmp/manual-shift-tab.png' });
      }
    }

    // Verify .cr-dl yields on a non-scrollable bottom overlap and recovers on pointer interaction
    if (route === '/' && viewport.width === 1280) {
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
      });
      await page.waitForTimeout(100);
      await page.mouse.click(640, 200);
      await page.waitForTimeout(100);
      const dlVisibleAfterPointer = await page.evaluate(() => {
        const dl = document.querySelector('.cr-dl');
        return dl ? !dl.hasAttribute('data-focus-yield') && getComputedStyle(dl).visibility !== 'hidden' : true;
      });
      assert.equal(dlVisibleAfterPointer, true, '.cr-dl should remain visible during pointer interaction');
    }

    assert.deepEqual(errors, [], `page errors on ${route} sweep (${viewport.width}x${viewport.height}, ${reducedMotion})`);
    console.log(`PASS Tab/Shift+Tab sweep: ${route} @ ${viewport.width}x${viewport.height} (${reducedMotion})`);
  } finally {
    await ctx.close();
  }
}

async function testQchemWorldMobileCameraControls(browser, baseUrl, reducedMotion) {
  const cases = [
    { route: '/qchem/world/', viewport: { width: 390, height: 844 }, fold: false, label: '390x844 expanded', shot: '/tmp/qchem-world-390x844-expanded.png' },
    { route: '/qchem/world/', viewport: { width: 390, height: 844 }, fold: true, label: '390x844 folded', shot: '/tmp/qchem-world-390x844-folded.png' },
    { route: '/qchem/world/?lang=en', viewport: { width: 390, height: 844 }, fold: false, label: '390x844 en', shot: '/tmp/qchem-world-390x844-en.png' },
    { route: '/qchem/world/?embed=1', viewport: { width: 390, height: 844 }, fold: false, label: '390x844 embed', shot: '/tmp/qchem-world-390x844-embed.png' },
    { route: '/qchem/world/', viewport: { width: 768, height: 1024 }, fold: false, label: '768x1024', shot: '/tmp/qchem-world-768x1024.png' },
    { route: '/qchem/world/', viewport: { width: 820, height: 1180 }, fold: false, label: '820x1180', shot: '/tmp/qchem-world-820x1180.png' },
  ];

  for (const tc of cases) {
    const { ctx, page, errors } = await openPage(browser, baseUrl, tc.route, {
      viewport: tc.viewport,
      reducedMotion,
    });
    try {
      await page.waitForSelector('.mw-canvas-ctl.mw-canvas-float button', { timeout: 5000 });
      if (tc.fold) {
        await page.click('#fold');
        await page.waitForTimeout(120);
        const isFolded = await page.evaluate(() => document.getElementById('panel')?.classList.contains('folded') === true);
        assert.equal(isFolded, true, `#panel should be folded for ${tc.label}`);
      }

      const btnLocator = page.locator('.mw-canvas-ctl.mw-canvas-float button');
      const btnCount = await btnLocator.count();
      assert.equal(btnCount, 8, `Expected 8 camera buttons on ${tc.route} (${tc.label}), got ${btnCount}`);

      const toolbarOverlap = await page.evaluate(() => {
        const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        const roundRect = (r) => ({ left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) });
        const ctl = document.querySelector('.mw-canvas-ctl.mw-canvas-float');
        const panel = document.getElementById('panel');
        const brand = document.getElementById('brand');
        const cr = ctl.getBoundingClientRect();
        const pr = panel.getBoundingClientRect();
        const br = brand.getBoundingClientRect();
        return {
          ctlRect: roundRect(cr),
          panelRect: roundRect(pr),
          brandRect: roundRect(br),
          overlapsPanel: overlaps(cr, pr),
          overlapsBrand: overlaps(cr, br),
        };
      });
      assert.equal(toolbarOverlap.overlapsPanel, false,
        `Camera toolbar overlaps #panel on ${tc.label} (${reducedMotion}): ${JSON.stringify(toolbarOverlap)}`);
      assert.equal(toolbarOverlap.overlapsBrand, false,
        `Camera toolbar overlaps #brand on ${tc.label} (${reducedMotion}): ${JSON.stringify(toolbarOverlap)}`);

      await page.keyboard.press('Shift');
      for (let i = 0; i < btnCount; i++) {
        const btn = btnLocator.nth(i);
        await btn.focus();
        await page.waitForTimeout(30);
        const res = await btn.evaluate((el) => {
          const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
          const r = el.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          const hit = document.elementFromPoint(cx, cy);
          const pr = document.getElementById('panel').getBoundingClientRect();
          const br = document.getElementById('brand').getBoundingClientRect();
          return {
            text: el.textContent.trim(),
            focused: document.activeElement === el,
            hitMatches: hit === el || (hit !== null && el.contains(hit)),
            hitDesc: hit ? `${hit.tagName.toLowerCase()}${hit.id ? '#' + hit.id : ''}${typeof hit.className === 'string' && hit.className.trim() ? '.' + hit.className.trim().split(/\s+/).join('.') : ''}` : null,
            overlapsPanel: overlaps(r, pr),
            overlapsBrand: overlaps(r, br),
          };
        });
        assert.equal(res.focused, true, `Camera button[${i}] (${res.text}) should receive focus on ${tc.label}`);
        assert.equal(res.hitMatches, true,
          `Camera button[${i}] (${res.text}) obscured on ${tc.label} (${reducedMotion}): elementFromPoint hit ${res.hitDesc}`);
        assert.equal(res.overlapsPanel, false, `Camera button[${i}] (${res.text}) overlaps #panel on ${tc.label}`);
        assert.equal(res.overlapsBrand, false, `Camera button[${i}] (${res.text}) overlaps #brand on ${tc.label}`);
      }

      const homeVisible = await page.locator('#home').isVisible();
      if (homeVisible) {
        await page.locator('#home').focus();
        await page.waitForTimeout(30);
        const homeRes = await page.locator('#home').evaluate((el) => {
          const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          const cr = document.querySelector('.mw-canvas-ctl.mw-canvas-float').getBoundingClientRect();
          const pr = document.getElementById('panel').getBoundingClientRect();
          return {
            focused: document.activeElement === el,
            hitMatches: hit === el || (hit !== null && el.contains(hit)),
            hitDesc: hit ? `${hit.tagName.toLowerCase()}${hit.id ? '#' + hit.id : ''}` : null,
            overlapsCtl: overlaps(r, cr),
            overlapsPanel: overlaps(r, pr),
          };
        });
        assert.equal(homeRes.focused, true, `#home should receive focus on ${tc.label}`);
        assert.equal(homeRes.hitMatches, true, `#home obscured on ${tc.label}: elementFromPoint hit ${homeRes.hitDesc}`);
        assert.equal(homeRes.overlapsCtl, false, `#home overlaps camera controls on ${tc.label}`);
        assert.equal(homeRes.overlapsPanel, false, `#home overlaps #panel on ${tc.label}`);
      }

      if (SAVE_SHOTS && reducedMotion === 'no-preference' && tc.shot) {
        await btnLocator.first().focus();
        await page.waitForTimeout(40);
        await page.screenshot({ path: tc.shot });
      }

      assert.deepEqual(errors, [], `page errors on /qchem/world/ ${tc.label} (${reducedMotion})`);
    } finally {
      await ctx.close();
    }
  }
  console.log(`PASS /qchem/world/ mobile camera controls focus & hit-test (${reducedMotion})`);
}

async function main() {
  const { server, baseUrl, browser } = await startAudit();

  try {
    for (const reducedMotion of ['no-preference', 'reduce']) {
      await testScrollPaddingAndClearance(browser, baseUrl, reducedMotion);
      await testHeroBelt(browser, baseUrl, reducedMotion);
      await testSpecificControls(browser, baseUrl, reducedMotion);
      await testQchemWorldMobileCameraControls(browser, baseUrl, reducedMotion);

      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 768, height: 1024 },
      ]) {
        for (const route of ['/', '/manual/', '/workbench/']) {
          await testTabAndShiftTabSweep(browser, baseUrl, route, viewport, reducedMotion);
        }
      }
    }
    console.log('ALL focus-clearance & hero-belt checks passed.');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
