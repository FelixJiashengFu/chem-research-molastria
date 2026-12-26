#!/usr/bin/env node
/**
 * Chromium keyboard focus regression test for:
 * 1. All 14 chemistry halls (/chemistry/<hall>/index.html)
 * 2. All 10 standalone readers that use the chemistry chapter controls
 * 3. Lab budget inputs (/lab/index.html)
 *
 * Verifies WCAG 2.2 SC 2.4.3 (Focus Order) and SC 2.4.7 (Focus Visible).
 */
import assert from 'node:assert/strict';
import { startAudit } from './a11y-browser.mjs';

const CHEMISTRY_HALLS = [
  'analytical',
  'biochem',
  'chemeng',
  'computational',
  'coordination',
  'electrochem',
  'environmental',
  'inorganic',
  'materials',
  'nuclear',
  'organic',
  'physical',
  'polymer',
  'structural',
];

const STANDALONE_READERS = [
  { path: '/dft/index.html', readyVar: 'MOLASTRIA_DFT_READY' },
  { path: '/md/index.html', readyVar: 'MOLASTRIA_MD_READY' },
  { path: '/optics/index.html', readyVar: 'MOLASTRIA_OPTICS_READY' },
  { path: '/group-theory/index.html', readyVar: 'MOLASTRIA_GT_READY' },
  { path: '/photochem/index.html', readyVar: 'MOLASTRIA_PC_READY' },
  { path: '/nequip/index.html', readyVar: 'MOLASTRIA_NEQUIP_READY' },
  { path: '/reaction/index.html', readyVar: 'MOLASTRIA_RX_READY' },
  { path: '/chem-ml/index.html', readyVar: 'MOLASTRIA_CML_READY' },
  { path: '/chirality/index.html', readyVar: 'MOLASTRIA_CHI_READY' },
  { path: '/neural-wavefunctions/index.html', readyVar: 'MOLASTRIA_NWF_READY' },
];

const CHAPTER_ROUTES = [
  ...CHEMISTRY_HALLS.map((h) => ({ path: `/chemistry/${h}/index.html`, readyVar: 'MOLASTRIA_CHEM_READY' })),
  ...STANDALONE_READERS,
];

const CAPTURE_SHOTS = process.env.CAPTURE_SHOTS === '1';

async function auditChapterRoute(context, baseUrl, route, captureShot = false) {
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  try {
    await page.goto(`${baseUrl}${route.path}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#chm-panel #chm-topic-h', { timeout: 15000 });
    await page.waitForSelector('#chm-panel .chm-pager a[data-open]', { timeout: 15000 });

    // 1. Initial page load (auto: true) must NOT steal focus from document.body.
    const initialActive = await page.evaluate(() => document.activeElement?.tagName);
    assert.equal(
      initialActive,
      'BODY',
      `${route.path}: initial auto load must keep focus on document.body, got ${initialActive}`,
    );

    const firstHeading = await page.locator('#chm-topic-h').textContent();

    // 2. Keyboard activation (Enter) on .chm-pager a[data-open] must move focus to #chm-topic-h
    //    with a visible :focus-visible outline.
    const nextLink = page.locator('#chm-panel .chm-pager a[data-open]').first();
    await nextLink.focus();
    await page.keyboard.press('Enter');

    await page.waitForFunction(
      (prevText) => {
        const h = document.getElementById('chm-topic-h');
        return h && h.textContent !== prevText;
      },
      firstHeading,
      { timeout: 10000 },
    );

    const afterPager = await page.evaluate(() => {
      const active = document.activeElement;
      const heading = document.getElementById('chm-topic-h');
      const style = heading ? window.getComputedStyle(heading) : null;
      return {
        activeId: active?.id || null,
        activeTag: active?.tagName || null,
        inPanel: Boolean(document.getElementById('chm-panel')?.contains(active)),
        focusVisible: Boolean(heading?.matches(':focus-visible')),
        outlineStyle: style?.outlineStyle || '',
        outlineWidth: parseFloat(style?.outlineWidth || '0'),
      };
    });

    assert.equal(
      afterPager.activeId,
      'chm-topic-h',
      `${route.path}: pressing Enter on pager link must focus #chm-topic-h (got ${afterPager.activeTag}#${afterPager.activeId})`,
    );
    assert.equal(afterPager.inPanel, true, `${route.path}: activeElement must be inside #chm-panel`);
    assert.equal(afterPager.focusVisible, true, `${route.path}: #chm-topic-h must match :focus-visible after keyboard activation`);
    assert.notEqual(afterPager.outlineStyle, 'none', `${route.path}: #chm-topic-h must have visible outlineStyle`);
    assert.ok(afterPager.outlineWidth >= 2, `${route.path}: #chm-topic-h outlineWidth must be >= 2px (got ${afterPager.outlineWidth})`);

    if (captureShot) {
      await page.evaluate(() => {
        document.getElementById('chm-reader')?.scrollIntoView({ behavior: 'instant', block: 'start' });
      });
      await page.waitForTimeout(150);
      await page.screenshot({ path: '/tmp/chapter-focus-visible.png', fullPage: false });
    }

    // 3. Toolbar control outside #chm-panel (#chm-prev) must retain focus when activated.
    const headingBeforeToolbar = await page.locator('#chm-topic-h').textContent();
    await page.locator('#chm-prev').focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(
      (prevText) => {
        const h = document.getElementById('chm-topic-h');
        return h && h.textContent !== prevText;
      },
      headingBeforeToolbar,
      { timeout: 10000 },
    );
    const afterToolbar = await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
    assert.equal(
      afterToolbar,
      'chm-prev',
      `${route.path}: activating #chm-prev outside #chm-panel must keep focus on #chm-prev (got ${afterToolbar})`,
    );

    // 4. Pointer click on .chm-pager a[data-open] must focus #chm-topic-h without showing
    //    a keyboard-only focus ring (:focus-visible is false, outlineStyle is none).
    const headingBeforeClick = await page.locator('#chm-topic-h').textContent();
    await page.locator('#chm-panel .chm-pager a[data-open]').first().click();
    await page.waitForFunction(
      (prevText) => {
        const h = document.getElementById('chm-topic-h');
        return h && h.textContent !== prevText;
      },
      headingBeforeClick,
      { timeout: 10000 },
    );
    const afterPointer = await page.evaluate(() => {
      const heading = document.getElementById('chm-topic-h');
      const style = heading ? window.getComputedStyle(heading) : null;
      return {
        activeId: document.activeElement?.id || null,
        focusVisible: Boolean(heading?.matches(':focus-visible')),
        outlineStyle: style?.outlineStyle || '',
      };
    });
    assert.equal(afterPointer.activeId, 'chm-topic-h', `${route.path}: pointer click on pager should focus #chm-topic-h`);
    assert.equal(afterPointer.focusVisible, false, `${route.path}: pointer click should not match :focus-visible`);
    assert.equal(afterPointer.outlineStyle, 'none', `${route.path}: pointer click should hide outline on #chm-topic-h`);

    assert.deepEqual(pageErrors, [], `${route.path}: unexpected page errors: ${pageErrors.join('; ')}`);
  } finally {
    await page.close();
  }
}

async function auditLabBudget(context, baseUrl) {
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  try {
    await page.goto(`${baseUrl}/lab/index.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#step-tab-pareto', { timeout: 15000 });
    await page.click('#step-tab-pareto');
    await page.waitForSelector('#budget input[data-plan="t2Total"]', { timeout: 15000 });
    await page.waitForSelector('#budget-note input[data-plan="rounds"]', { timeout: 15000 });

    const targets = [
      { container: '#budget', selector: '#budget input[data-plan="t2Total"]', attr: 'data-plan', val: 't2Total', nextValue: '42' },
      { container: '#budget', selector: '#budget input[data-credit="t1"]', attr: 'data-credit', val: 't1', nextValue: '6' },
      { container: '#budget', selector: '#budget input[data-plan="margin"]', attr: 'data-plan', val: 'margin', nextValue: '550' },
      { container: '#budget-note', selector: '#budget-note input[data-plan="rounds"]', attr: 'data-plan', val: 'rounds', nextValue: '12' },
      { container: '#budget-note', selector: '#budget-note input[data-plan="perRound"]', attr: 'data-plan', val: 'perRound', nextValue: '15' },
    ];

    for (const target of targets) {
      // Test 1: ArrowUp + Enter (keyboard increment + commit)
      const loc = page.locator(target.selector);
      await loc.focus();
      const beforeVal = await loc.inputValue();
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('Enter');

      const afterArrow = await page.evaluate(({ attr, container }) => {
        const active = document.activeElement;
        return {
          tag: active?.tagName || null,
          attrVal: active?.getAttribute?.(attr) || null,
          inContainer: Boolean(document.querySelector(container)?.contains(active)),
          value: active?.value || null,
        };
      }, target);

      assert.equal(
        afterArrow.tag,
        'INPUT',
        `/lab/index.html (${target.selector} ArrowUp+Enter): focus must stay on INPUT, got ${afterArrow.tag}`,
      );
      assert.equal(
        afterArrow.attrVal,
        target.val,
        `/lab/index.html (${target.selector} ArrowUp+Enter): focus must stay on ${target.attr}="${target.val}", got "${afterArrow.attrVal}"`,
      );
      assert.equal(afterArrow.inContainer, true, `/lab/index.html (${target.selector}): activeElement must stay in ${target.container}`);
      assert.notEqual(afterArrow.value, beforeVal, `/lab/index.html (${target.selector}): value should update after ArrowUp`);

      // Test 2: Type new value + Enter (triggers change -> renderBudget -> preserveFocus)
      await page.locator(target.selector).focus();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type(target.nextValue);
      await page.keyboard.press('Enter');

      const afterEnter = await page.evaluate(({ attr, container }) => {
        const active = document.activeElement;
        return {
          tag: active?.tagName || null,
          attrVal: active?.getAttribute?.(attr) || null,
          inContainer: Boolean(document.querySelector(container)?.contains(active)),
          value: active?.value || null,
        };
      }, target);

      assert.equal(
        afterEnter.tag,
        'INPUT',
        `/lab/index.html (${target.selector} type+Enter): focus must stay on INPUT, got ${afterEnter.tag}`,
      );
      assert.equal(
        afterEnter.attrVal,
        target.val,
        `/lab/index.html (${target.selector} type+Enter): focus must stay on ${target.attr}="${target.val}", got "${afterEnter.attrVal}"`,
      );
      assert.equal(afterEnter.inContainer, true, `/lab/index.html (${target.selector}): activeElement must stay in ${target.container}`);
      assert.equal(afterEnter.value, target.nextValue, `/lab/index.html (${target.selector}): value must match typed value`);

      if (CAPTURE_SHOTS && target.val === 't2Total') {
        await page.locator('#budget').scrollIntoViewIfNeeded();
        await page.waitForTimeout(150);
        await page.screenshot({ path: '/tmp/lab-budget-focus.png', fullPage: false });
      }
    }

    assert.deepEqual(pageErrors, [], `/lab/index.html: unexpected page errors: ${pageErrors.join('; ')}`);
  } finally {
    await page.close();
  }
}

async function main() {
  const { browser, server, baseUrl } = await startAudit();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    // Block external network requests so the suite is 100% local and deterministic.
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(baseUrl) || url.startsWith('data:') || url.startsWith('blob:')) {
        return route.continue();
      }
      return route.abort();
    });

    await auditLabBudget(context, baseUrl);
    console.log('PASS /lab/index.html (5 budget & rounds inputs via ArrowUp + Enter and type + Enter)');

    for (let i = 0; i < CHAPTER_ROUTES.length; i++) {
      const route = CHAPTER_ROUTES[i];
      await auditChapterRoute(context, baseUrl, route, CAPTURE_SHOTS && route.path === '/chemistry/inorganic/index.html');
      console.log(`PASS ${route.path} (${i + 1}/${CHAPTER_ROUTES.length})`);
    }

    await context.close();
    console.log(`All ${CHAPTER_ROUTES.length + 1} audited routes passed keyboard focus regression checks.`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
