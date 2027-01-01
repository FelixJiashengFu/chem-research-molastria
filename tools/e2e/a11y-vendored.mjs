// Automated WCAG 2.2 Level A & AA regression suite for all 5 vendored sub-apps (45 embedded HTML pages)
// plus interactive keyboard/ARIA verification for each sub-app.
// Usage:
//   node tools/e2e/a11y-vendored.mjs
//   node tools/e2e/a11y-vendored.mjs --only research-atlas
//   node tools/e2e/a11y-vendored.mjs --only qchem
//   node tools/e2e/a11y-vendored.mjs --only dft
//   node tools/e2e/a11y-vendored.mjs --only nmrium
//   node tools/e2e/a11y-vendored.mjs --only particles
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { AXE_PATH, PUBLIC, ROOT, startAudit } from './a11y-browser.mjs';

const SUBAPPS = {
  'research-atlas': 'public/research-atlas/app',
  qchem: 'public/qchem/app',
  dft: 'public/dft/history/app',
  nmrium: 'public/nmr/nmrium/app',
  particles: 'public/particles/app',
};

function parseArgs(argv) {
  const onlyIdx = argv.indexOf('--only');
  if (onlyIdx >= 0) {
    const target = argv[onlyIdx + 1];
    if (!target || !SUBAPPS[target]) {
      throw new Error(`Invalid --only value "${target}". Expected one of: ${Object.keys(SUBAPPS).join(', ')}`);
    }
    return [target];
  }
  return Object.keys(SUBAPPS);
}

function walkHtml(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkHtml(p, out);
    else if (e.name.endsWith('.html')) out.push('/' + relative(PUBLIC, p).replace(/\\/g, '/'));
  }
  return out;
}

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function runAxeSweep(browser, baseUrl, pages) {
  const failures = [];
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: theme });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
    const page = await ctx.newPage();
    await page.addInitScript((th) => {
      try {
        localStorage.setItem('theme', th);
        localStorage.setItem('chemhub-theme', th);
      } catch {}
    }, theme);

    for (const route of pages) {
      await page.goto(baseUrl + route, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.evaluate((th) => {
        document.documentElement.dataset.theme = th;
      }, theme);
      const waitMs = route.includes('nmrium') ? 2500 : 450;
      await page.waitForTimeout(waitMs);
      await page.addScriptTag({ path: AXE_PATH });
      const res = await page.evaluate(async (tags) => {
        return await window.axe.run(document, {
          runOnly: { type: 'tag', values: tags },
        });
      }, WCAG_TAGS);

      const nodeCount = res.violations.reduce((s, v) => s + v.nodes.length, 0);
      if (nodeCount > 0) {
        const detail = res.violations.map((v) =>
          `${v.id}(${v.nodes.length}): ${v.nodes.slice(0, 2).map((n) => `${n.target.join(' ')} — ${n.failureSummary?.replace(/\s+/g, ' ').slice(0, 120)}`).join(' | ')}`,
        ).join('\n    ');
        failures.push(`[${theme}] ${route} (${nodeCount} violations)\n    ${detail}`);
      }
    }
    await ctx.close();
  }
  assert.equal(failures.length, 0, `WCAG 2.2 A/AA axe violations found:\n${failures.join('\n')}`);
}

async function testResearchAtlasInteractive(browser, baseUrl) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  const page = await ctx.newPage();

  // 1. School page: #colorBy label, #q accessible name, 24x24 checkbox target, focusable <aside>
  await page.goto(baseUrl + '/research-atlas/app/schools/mit/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);
  const schoolCheck = await page.evaluate(() => {
    const colorBy = document.getElementById('colorBy');
    const colorLabel = document.querySelector('label[for="colorBy"]');
    const q = document.getElementById('q');
    const aside = document.querySelector('aside');
    const cb = document.querySelector('label input[type="checkbox"]');
    const cbRect = cb ? cb.getBoundingClientRect() : null;
    return {
      hasColorBy: Boolean(colorBy),
      hasColorLabel: Boolean(colorLabel && colorLabel.textContent.trim()),
      hasQLabel: Boolean(q && (q.getAttribute('aria-label') || document.querySelector('label[for="q"]'))),
      asideTabIndex: aside ? aside.getAttribute('tabindex') : null,
      cbWidth: cbRect ? cbRect.width : 0,
      cbHeight: cbRect ? cbRect.height : 0,
      raNavHeight: document.documentElement.style.getPropertyValue('--ra-nav-height').trim(),
      hasRaBarAttr: document.documentElement.hasAttribute('data-ra-bar'),
      scrollPaddingTop: getComputedStyle(document.documentElement).scrollPaddingTop,
    };
  });
  assert.ok(schoolCheck.hasColorBy && schoolCheck.hasColorLabel, 'mit/index.html #colorBy must have <label for="colorBy">');
  assert.ok(schoolCheck.hasQLabel, 'mit/index.html #q must have an accessible name');
  assert.equal(schoolCheck.asideTabIndex, '0', 'mit/index.html <aside> must be keyboard-focusable');
  assert.ok(schoolCheck.cbWidth >= 24 && schoolCheck.cbHeight >= 24, `checkbox target must be >=24x24, got ${schoolCheck.cbWidth}x${schoolCheck.cbHeight}`);
  assert.equal(schoolCheck.raNavHeight, '0px', 'non-bar Research Atlas page should set --ra-nav-height to 0px');
  assert.equal(schoolCheck.hasRaBarAttr, false, 'non-bar Research Atlas page should not set data-ra-bar');
  assert.ok(schoolCheck.scrollPaddingTop === 'auto' || parseFloat(schoolCheck.scrollPaddingTop) === 0,
    `non-bar Research Atlas page should not apply bar scroll-padding-top, got ${schoolCheck.scrollPaddingTop}`);

  // 2. na-companies/index.html: native <button class="th-sort"> with aria-sort updated via keyboard
  await page.goto(baseUrl + '/research-atlas/app/na-companies/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);
  const sortBtn = page.locator('th button.th-sort').first();
  assert.ok(await sortBtn.count() > 0, 'na-companies.html must use native <button class="th-sort">');
  await sortBtn.focus();
  await page.keyboard.press('Enter');
  const ariaSort = await page.evaluate(() => {
    const th = document.querySelector('th[aria-sort]:not([aria-sort="none"])');
    return th ? th.getAttribute('aria-sort') : null;
  });
  assert.ok(ariaSort === 'ascending' || ariaSort === 'descending', `aria-sort should update on Enter, got ${ariaSort}`);

  // 3. nav.js school reordering via single-pointer .ra-mv buttons
  await page.goto(baseUrl + '/research-atlas/app/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);
  const toggle = page.locator('button[aria-haspopup], .ra-nav-schools-btn').first();
  if (await toggle.count() > 0) {
    await toggle.click();
    await page.waitForTimeout(200);
  }
  const mvCount = await page.locator('.ra-mv').count();
  assert.ok(mvCount > 0, 'research-atlas nav.js must expose single-pointer .ra-mv reorder buttons');

  // 4. WCAG 2.2 SC 2.4.11: dynamic scroll-padding-top, Shift+Tab focus clearance, and anchor jumps
  const barRoutes = [
    '/research-atlas/app/',
    '/research-atlas/app/compare/',
    '/research-atlas/app/na-companies/',
  ];
  const viewports = [
    { width: 1280, height: 720 },
    { width: 320, height: 568 },
  ];
  for (const vp of viewports) {
    await page.setViewportSize(vp);
    for (const route of barRoutes) {
      await page.goto(baseUrl + route, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(350);

      const metrics = await page.evaluate(() => {
        const bar = document.querySelector('nav.ra-bar');
        const barHeight = bar ? bar.getBoundingClientRect().height : 0;
        const spt = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
        return {
          hasBar: Boolean(bar),
          barHeight,
          spt,
          expected: Math.ceil(barHeight) + 16,
        };
      });
      assert.equal(metrics.hasBar, true, `${route} (${vp.width}x${vp.height}) must render nav.ra-bar`);
      assert.equal(metrics.spt, metrics.expected,
        `${route} (${vp.width}x${vp.height}) scroll-padding-top should equal ceil(barHeight)+16 (${metrics.expected}px), got ${metrics.spt}px`);

      // Verify ResizeObserver updates --ra-nav-height when nav.ra-bar grows
      if (vp.width === 1280 && route === '/research-atlas/app/compare/') {
        await page.evaluate(() => {
          const bar = document.querySelector('nav.ra-bar');
          if (bar) bar.style.paddingTop = '28px';
        });
        // ResizeObserver runs during rendering. Wait for the actual offset, even on busy runners.
        await page.waitForFunction((initial) => {
          const bar = document.querySelector('nav.ra-bar');
          const height = bar.getBoundingClientRect().height;
          const offset = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
          return height > initial && offset === Math.ceil(height) + 16;
        }, metrics.barHeight, { timeout: 5000 });
        const grown = await page.evaluate(() => {
          const bar = document.querySelector('nav.ra-bar');
          const barHeight = bar ? bar.getBoundingClientRect().height : 0;
          const spt = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop);
          if (bar) bar.style.paddingTop = '';
          return { barHeight, spt, expected: Math.ceil(barHeight) + 16 };
        });
        assert.ok(grown.barHeight > metrics.barHeight, 'test bar height should increase');
        assert.equal(grown.spt, grown.expected,
          `scroll-padding-top should update dynamically via ResizeObserver (${grown.expected}px), got ${grown.spt}px`);
        await page.waitForTimeout(100);
      }

      // Focus the last visible focusable element outside nav.ra-bar and Shift+Tab upward
      const focusedLast = await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
        const candidates = [...document.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]')]
          .filter((el) => {
            if (el.closest('nav.ra-bar, .ra-pop, .ra-skip')) return false;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          });
        const last = candidates[candidates.length - 1];
        if (!last) return false;
        last.focus();
        return true;
      });
      assert.equal(focusedLast, true, `${route} (${vp.width}x${vp.height}) should have focusable content outside nav.ra-bar`);

      const obscured = [];
      for (let step = 0; step < 30; step++) {
        await page.keyboard.press('Shift+Tab');
        const check = await page.evaluate(() => {
          const el = document.activeElement;
          const bar = document.querySelector('nav.ra-bar');
          if (!el || !bar || el === document.body || el === document.documentElement) return { done: true };
          if (bar.contains(el) || el.classList.contains('ra-skip')) return { done: true };
          const r = el.getBoundingClientRect();
          const br = bar.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return { done: false, ok: true };
          const overlapsBar = r.top < br.bottom - 1 && r.bottom > br.top && r.left < br.right && r.right > br.left;
          return {
            done: false,
            ok: !overlapsBar,
            tag: el.tagName.toLowerCase(),
            text: (el.textContent || '').trim().slice(0, 40),
            top: Math.round(r.top),
            bottom: Math.round(r.bottom),
            barBottom: Math.round(br.bottom),
          };
        });
        if (check.done) break;
        if (!check.ok) obscured.push({ step, ...check });
      }
      assert.deepEqual(obscured, [],
        `${route} (${vp.width}x${vp.height}) Shift+Tab focused elements obscured by nav.ra-bar: ${JSON.stringify(obscured)}`);

      // Verify in-page anchor jump (#s00) lands below nav.ra-bar without clipping
      if (route === '/research-atlas/app/na-companies/') {
        const anchorCheck = await page.evaluate(() => {
          const link = document.querySelector('nav.toc a[href="#s00"]');
          const target = document.getElementById('s00');
          if (!link || !target) return { skipped: true };
          window.scrollTo(0, document.documentElement.scrollHeight);
          link.click();
          const tr = target.getBoundingClientRect();
          const br = document.querySelector('nav.ra-bar').getBoundingClientRect();
          return {
            skipped: false,
            targetTop: Math.round(tr.top),
            barBottom: Math.round(br.bottom),
          };
        });
        assert.equal(anchorCheck.skipped, false, 'na-companies must have TOC link to #s00');
        assert.ok(anchorCheck.targetTop >= anchorCheck.barBottom - 1,
          `na-companies (${vp.width}x${vp.height}) #s00 anchor landed under nav.ra-bar: targetTop=${anchorCheck.targetTop}, barBottom=${anchorCheck.barBottom}`);
      }
    }
  }

  await ctx.close();
}

async function testQchemInteractive(browser, baseUrl) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  const page = await ctx.newPage();

  await page.goto(baseUrl + '/qchem/app/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  const check = await page.evaluate(() => {
    const status = document.getElementById('status');
    const qStatus = document.getElementById('qStatus');
    const labels = ['offset', 'zoom', 'modeAmp'].map((id) => Boolean(document.querySelector(`label[for="${id}"]`)));
    const mol3d = document.getElementById('mol3d');
    const rotBtns = document.querySelectorAll('.rot-bar button');
    return {
      statusRole: status?.getAttribute('role'),
      statusLive: status?.getAttribute('aria-live'),
      qStatusRole: qStatus?.getAttribute('role'),
      qStatusLive: qStatus?.getAttribute('aria-live'),
      labels,
      mol3dTab: mol3d?.getAttribute('tabindex'),
      rotBtnCount: rotBtns.length,
    };
  });
  assert.equal(check.statusRole, 'status');
  assert.equal(check.statusLive, 'polite');
  assert.equal(check.qStatusRole, 'status');
  assert.equal(check.qStatusLive, 'polite');
  assert.deepEqual(check.labels, [true, true, true], 'offset, zoom, modeAmp must have associated <label>');
  assert.equal(check.mol3dTab, '0', '#mol3d canvas must be keyboard focusable');
  assert.ok(check.rotBtnCount >= 4, 'single-pointer rotation controls must exist');

  // Verify keyboard arrow rotation does not throw
  await page.locator('#mol3d').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('r');

  // Verify #tabs ARIA tablist/tab/tabpanel semantics and keyboard arrow/Home/End navigation
  const tabsInitial = await page.evaluate(() => {
    const nav = document.getElementById('tabs');
    const tabs = [...nav.children].map((b) => ({
      id: b.id,
      type: b.getAttribute('type'),
      role: b.getAttribute('role'),
      controls: b.getAttribute('aria-controls'),
      selected: b.getAttribute('aria-selected'),
      tabIndex: b.getAttribute('tabindex'),
      v: b.dataset.v,
    }));
    const panels = ['es', 'q', 'qd', 'bench'].map((v) => {
      const p = document.getElementById(`view-${v}`);
      return {
        id: p?.id,
        role: p?.getAttribute('role'),
        labelledBy: p?.getAttribute('aria-labelledby'),
        on: p?.classList.contains('on'),
      };
    });
    return { navRole: nav?.getAttribute('role'), navLabel: nav?.getAttribute('aria-label'), tabs, panels };
  });
  assert.equal(tabsInitial.navRole, 'tablist', '#tabs must declare role="tablist"');
  assert.ok(tabsInitial.navLabel, '#tabs must have aria-label');
  assert.equal(tabsInitial.tabs.length, 4, '#tabs must have 4 tab buttons');
  for (const t of tabsInitial.tabs) {
    assert.equal(t.type, 'button', `${t.id} must have type="button"`);
    assert.equal(t.role, 'tab', `${t.id} must have role="tab"`);
    assert.equal(t.id, `tab-${t.v}`, `tab id must match tab-${t.v}`);
    assert.equal(t.controls, `view-${t.v}`, `${t.id} must control view-${t.v}`);
    assert.equal(t.selected, t.v === 'es' ? 'true' : 'false', `${t.id} initial aria-selected mismatch`);
    assert.equal(t.tabIndex, t.v === 'es' ? '0' : '-1', `${t.id} initial roving tabindex mismatch`);
  }
  for (const p of tabsInitial.panels) {
    assert.equal(p.role, 'tabpanel', `${p.id} must declare role="tabpanel"`);
    assert.equal(p.labelledBy, p.id.replace('view-', 'tab-'), `${p.id} must reference its tab via aria-labelledby`);
  }

  const readTabState = () => page.evaluate(() => ({
    activeId: document.activeElement?.id || '',
    selected: [...document.getElementById('tabs').children].filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.id),
    tabZero: [...document.getElementById('tabs').children].filter((b) => b.tabIndex === 0).map((b) => b.id),
    activePanels: ['es', 'q', 'qd', 'bench'].filter((v) => document.getElementById(`view-${v}`).classList.contains('on')),
  }));

  await page.locator('#tab-es').focus();
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await readTabState(), { activeId: 'tab-q', selected: ['tab-q'], tabZero: ['tab-q'], activePanels: ['q'] });
  await page.keyboard.press('End');
  assert.deepEqual(await readTabState(), { activeId: 'tab-bench', selected: ['tab-bench'], tabZero: ['tab-bench'], activePanels: ['bench'] });
  await page.keyboard.press('ArrowRight');
  assert.deepEqual(await readTabState(), { activeId: 'tab-es', selected: ['tab-es'], tabZero: ['tab-es'], activePanels: ['es'] });
  await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await readTabState(), { activeId: 'tab-bench', selected: ['tab-bench'], tabZero: ['tab-bench'], activePanels: ['bench'] });
  await page.keyboard.press('Home');
  assert.deepEqual(await readTabState(), { activeId: 'tab-es', selected: ['tab-es'], tabZero: ['tab-es'], activePanels: ['es'] });

  // Verify all populated .seg groups expose aria-pressed and sync on click while respecting disabled buttons
  const segAudit = await page.evaluate(() => {
    const groups = [...document.querySelectorAll('.seg')].filter((g) => g.children.length > 0);
    const bad = [];
    for (const g of groups) {
      const btns = [...g.children];
      let pressedCount = 0;
      for (const b of btns) {
        const ap = b.getAttribute('aria-pressed');
        const on = b.classList.contains('on');
        if (ap !== String(on)) bad.push({ id: g.id, v: b.dataset.v, ap, on });
        if (ap === 'true') pressedCount++;
      }
      if (pressedCount !== 1) bad.push({ id: g.id, reason: 'pressed-count', pressedCount });
    }
    return { groupCount: groups.length, bad };
  });
  assert.ok(segAudit.groupCount >= 20, `Expected at least 20 populated .seg groups, got ${segAudit.groupCount}`);
  assert.deepEqual(segAudit.bad, [], `All populated .seg buttons must sync aria-pressed with .on: ${JSON.stringify(segAudit.bad)}`);

  // Clicking a .seg button updates aria-pressed
  await page.locator('#segBasis button[data-v="3-21G"]').click();
  assert.equal(await page.locator('#segBasis button[data-v="3-21G"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#segBasis button[data-v="STO-3G"]').getAttribute('aria-pressed'), 'false');
  await page.locator('#segBasis button[data-v="STO-3G"]').click();
  assert.equal(await page.locator('#segBasis button[data-v="STO-3G"]').getAttribute('aria-pressed'), 'true');

  // Disabled .seg buttons (e.g. #segGrid when HF is selected) keep aria-pressed synced and ignore clicks
  await page.locator('#segMethod button[data-v="HF"]').click();
  assert.equal(await page.locator('#segMethod button[data-v="HF"]').getAttribute('aria-pressed'), 'true');
  const disabledGrid = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('#segGrid button')];
    return btns.map((b) => ({ v: b.dataset.v, disabled: b.disabled, pressed: b.getAttribute('aria-pressed'), on: b.classList.contains('on') }));
  });
  assert.ok(disabledGrid.length >= 2 && disabledGrid.every((b) => b.disabled), '#segGrid buttons must be disabled for HF');
  assert.ok(disabledGrid.every((b) => b.pressed === String(b.on)), 'disabled #segGrid buttons must keep aria-pressed synced');
  const inactiveGrid = disabledGrid.find((b) => b.pressed === 'false');
  if (inactiveGrid) {
    await page.evaluate((v) => { document.querySelector(`#segGrid button[data-v="${v}"]`)?.click(); }, inactiveGrid.v);
    assert.equal(await page.locator(`#segGrid button[data-v="${inactiveGrid.v}"]`).getAttribute('aria-pressed'), 'false',
      'clicking a disabled .seg button must not change aria-pressed');
  }

  // The mode viewer is hidden until a real vibration analysis completes.
  await page.locator('#runBtn:enabled').waitFor();
  await page.selectOption('#preset', 'H2');
  await page.check('#optFreq');
  await page.click('#runBtn');
  await page.locator('#freqPanel #freqTable tbody tr').first().waitFor();
  assert.equal(await page.locator('#freqTable tbody tr').count(), 1, 'H₂ has one vibrational mode');

  // Run H2O frequency analysis (3 modes) to verify native button keyboard activation & aria-pressed in #freqTable
  await page.locator('#runBtn:enabled').waitFor();
  await page.selectOption('#preset', 'H2O');
  await page.click('#runBtn');
  await page.waitForFunction(() => document.querySelectorAll('#freqTable tbody tr').length === 3, null, { timeout: 15000 });
  const freqButtons = page.locator('#freqTable tbody tr button.mo-sel');
  assert.equal(await freqButtons.count(), 3, 'H₂O #freqTable must render 3 native button.mo-sel controls');
  assert.equal(await freqButtons.nth(0).getAttribute('aria-pressed'), 'true');
  assert.equal(await freqButtons.nth(1).getAttribute('aria-pressed'), 'false');
  assert.equal(await freqButtons.nth(2).getAttribute('aria-pressed'), 'false');

  // Keyboard Enter on mode #2 button selects mode #2 and updates aria-pressed and #modeLab
  await freqButtons.nth(1).focus();
  await page.keyboard.press('Enter');
  assert.equal(await freqButtons.nth(0).getAttribute('aria-pressed'), 'false');
  assert.equal(await freqButtons.nth(1).getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('#modeLab').textContent(), /^#2\b/);

  // Keyboard Space on mode #3 button selects mode #3
  await freqButtons.nth(2).focus();
  await page.keyboard.press('Space');
  assert.equal(await freqButtons.nth(1).getAttribute('aria-pressed'), 'false');
  assert.equal(await freqButtons.nth(2).getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('#modeLab').textContent(), /^#3\b/);

  // Pointer click on first cell (outside button) of row 0 still selects mode #1
  await page.locator('#freqTable tbody tr').nth(0).locator('td').first().click();
  assert.equal(await freqButtons.nth(0).getAttribute('aria-pressed'), 'true');
  assert.equal(await freqButtons.nth(2).getAttribute('aria-pressed'), 'false');
  assert.match(await page.locator('#modeLab').textContent(), /^#1\b/);

  // Verify #modeCv pause/play toggle exposes aria-pressed and toggles cleanly
  const motionBtn = page.locator('[data-rot-target="modeCv"] button[data-mw-motion="1"]');
  assert.equal(await motionBtn.count(), 1, '#modeCv toolbar must mount the motion pause/play button');
  const initialPressed = await motionBtn.getAttribute('aria-pressed');
  assert.ok(initialPressed === 'true' || initialPressed === 'false', 'motion button must set aria-pressed');
  await motionBtn.click();
  assert.equal(
    await motionBtn.getAttribute('aria-pressed'),
    initialPressed === 'true' ? 'false' : 'true',
    'clicking motion button must toggle aria-pressed',
  );

  // Verify initial load with #qd hash syncs aria-selected and roving tabindex without stealing focus
  await page.goto('about:blank');
  await page.goto(`${baseUrl}/qchem/app/index.html#qd`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(450);
  const hashState = await readTabState();
  assert.deepEqual(hashState.selected, ['tab-qd'], 'hash #qd must set aria-selected="true" on #tab-qd');
  assert.deepEqual(hashState.tabZero, ['tab-qd'], 'hash #qd must set tabindex="0" on #tab-qd');
  assert.deepEqual(hashState.activePanels, ['qd'], 'hash #qd must activate #view-qd');
  assert.notEqual(hashState.activeId, 'tab-qd', 'initial hash load must not steal focus to #tab-qd');

  // WCAG 2.2 SC 1.1.1 & 4.1.2: verify all 21 canvases across all tabs (including hidden panels) have role="img" and localized aria-label
  for (const lang of ['zh', 'en']) {
    await page.goto(`${baseUrl}/qchem/app/index.html?lang=${lang}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(450);
    const canvasAudit = await page.evaluate(() => {
      const canvases = [...document.querySelectorAll('canvas')];
      return canvases.map((c) => ({
        id: c.id || '(no-id)',
        role: c.getAttribute('role'),
        label: (c.getAttribute('aria-label') || '').trim(),
      }));
    });
    assert.equal(canvasAudit.length, 21, `Expected 21 <canvas> elements in qchem (${lang}), got ${canvasAudit.length}`);
    const bad = canvasAudit.filter((c) => {
      if (c.role !== 'img' || !c.label) return true;
      if (lang === 'en' && /[㐀-鿿]/.test(c.label)) return true;
      return false;
    });
    assert.deepEqual(
      bad,
      [],
      `All 21 qchem canvases must declare role="img" and localized aria-label (${lang}): ${JSON.stringify(bad)}`,
    );
  }

  await ctx.close();
}

async function testDftInteractive(browser, baseUrl) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  const page = await ctx.newPage();

  const inspectNodes = () => page.evaluate(() => {
    const btns = [...document.querySelectorAll('button.nd')];
    const bad = [];
    let multiYearCount = 0;
    let dedupCount = 0;
    for (const b of btns) {
      const yEl = b.querySelector('.y');
      const tEl = b.querySelector('.t');
      const srEl = b.querySelector('.sr-range');
      const aria = b.getAttribute('aria-label');
      const yRaw = yEl ? yEl.textContent : '';
      const fy = yRaw.trim();
      const sh = tEl ? tEl.textContent.trim() : '';
      const sr = srEl ? srEl.textContent : '';
      const yHidden = yEl ? yEl.getAttribute('aria-hidden') === 'true' : false;
      const fyLower = fy.toLowerCase();
      const shLower = sh.toLowerCase();
      const expectedDup = !/^\d{4}$/.test(fy) && !!fyLower && (shLower === fyLower || shLower.startsWith(fyLower));

      if (aria !== null) {
        bad.push({ reason: 'unexpected-aria-label', fy, sh, aria });
      }
      if (!sh || !yEl || !tEl || !srEl) {
        bad.push({ reason: 'missing-node-parts', fy, sh });
      }
      if (yHidden !== expectedDup) {
        bad.push({ reason: 'aria-hidden-mismatch', fy, sh, yHidden, expectedDup });
      }
      if (!expectedDup && !/\s$/.test(yRaw)) {
        bad.push({ reason: 'missing-y-space-separator', yRaw, sh });
      }
      const accessibleText = `${yHidden ? '' : yRaw}${sh}${sr}`.replace(/\s+/g, ' ').trim();
      if (!accessibleText) {
        bad.push({ reason: 'empty-accessible-text', fy, sh });
      }
      if (expectedDup) {
        dedupCount++;
        if (accessibleText.toLowerCase().startsWith(`${fyLower} ${fyLower}`)) {
          bad.push({ reason: 'duplicated-non-year-label', fy, sh, accessibleText });
        }
      }
      if (sr.trim()) {
        multiYearCount++;
        if (!/^\s*\(.+\)$/.test(sr)) {
          bad.push({ reason: 'malformed-sr-range', fy, sh, sr });
        }
      }
    }
    return { total: btns.length, bad, multiYearCount, dedupCount };
  });

  for (const lang of ['zh', 'en', 'de', 'ja', 'ru', 'fr']) {
    await page.goto(`${baseUrl}/dft/history/app/index.html?lang=${lang}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(400);
    const check = await inspectNodes();
    assert.equal(check.total, 49, `Expected 49 DFT timeline node buttons (${lang}), got ${check.total}`);
    assert.deepEqual(check.bad, [], `DFT history native button text check failed (${lang}): ${JSON.stringify(check.bad)}`);
    assert.ok(check.multiYearCount > 0, `Expected multi-year .sr-range nodes in DFT history (${lang})`);
    assert.ok(check.dedupCount > 0, `Expected deduplicated non-year nodes in DFT history (${lang})`);

    await page.addScriptTag({ path: AXE_PATH });
    const axeRes = await page.evaluate(async () => {
      return await window.axe.run(document, {
        runOnly: { type: 'rule', values: ['label-content-name-mismatch'] },
      });
    });
    assert.equal(
      axeRes.violations.length,
      0,
      `axe-core label-content-name-mismatch violations in DFT history (${lang}): ${JSON.stringify(axeRes.violations.map((v) => v.nodes.map((n) => n.html)))}`,
    );
  }

  // Verify dynamic language switching via #langs resets aria-hidden and .sr-range cleanly
  await page.goto(`${baseUrl}/dft/history/app/index.html?lang=en`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);
  for (const nextLang of ['zh', 'fr', 'ru', 'de', 'ja', 'en']) {
    await page.click(`#langs button[data-l="${nextLang}"]`);
    await page.waitForFunction((l) => {
      const btn = document.querySelector(`#langs button[data-l="${l}"]`);
      return btn && btn.getAttribute('aria-pressed') === 'true';
    }, nextLang, { timeout: 5000 });
    const check = await inspectNodes();
    assert.equal(check.total, 49, `Expected 49 DFT timeline node buttons after switching to ${nextLang}`);
    assert.deepEqual(check.bad, [], `DFT history dynamic lang switch failed (${nextLang}): ${JSON.stringify(check.bad)}`);
  }

  await ctx.close();
}

async function testNmriumInteractive(browser, baseUrl) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  const page = await ctx.newPage();

  // Check vendored app controls all have accessible names and satisfy Label in Name
  await page.goto(baseUrl + '/nmr/nmrium/app/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const check = await page.evaluate(() => {
    const els = [...document.querySelectorAll('button, [role="button"]')];
    let unlabeled = 0;
    const mismatches = [];
    for (const el of els) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      const aria = (el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      const inner = (el.innerText || '').replace(/\s+/g, ' ').trim();
      const title = (el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
      const name = aria || text || title;
      if (!name) unlabeled++;
      if (text) {
        if (el.getAttribute('data-molastria-a11y-label') === '1') {
          mismatches.push({ reason: 'stale-synthetic-attr', text, aria });
        } else if (aria) {
          const ariaLower = aria.toLowerCase();
          if (!ariaLower.includes(text.toLowerCase()) || (inner && !ariaLower.includes(inner.toLowerCase()))) {
            mismatches.push({ reason: 'label-content-name-mismatch', text, inner, aria });
          }
        }
      }
    }
    return { unlabeled, mismatches };
  });
  assert.equal(check.unlabeled, 0, `NMRium should have 0 unlabeled buttons, found ${check.unlabeled}`);
  assert.deepEqual(check.mismatches, [], `WCAG 2.5.3 Label in Name mismatch in NMRium: ${JSON.stringify(check.mismatches)}`);

  // Check outer wrapper exposes live summary region
  await page.goto(baseUrl + '/nmr/nmrium/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  const wrapperCheck = await page.evaluate(() => ({
    hasStatus: Boolean(document.querySelector('#nmrium-status[role="status"][aria-live="polite"]')),
    hasSummary: Boolean(document.querySelector('#nmrium-summary[aria-live="polite"]')),
  }));
  assert.ok(wrapperCheck.hasStatus && wrapperCheck.hasSummary, 'NMRium outer wrapper must expose #nmrium-status and #nmrium-summary');

  await ctx.close();
}

async function testParticlesInteractive(browser, baseUrl) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  const page = await ctx.newPage();

  // Vendored app canvas accessibility
  await page.goto(baseUrl + '/particles/app/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(400);
  const canvasCheck = await page.evaluate(() => {
    const c = document.getElementById('glCanvas');
    return {
      role: c?.getAttribute('role'),
      label: c?.getAttribute('aria-label'),
    };
  });
  assert.equal(canvasCheck.role, 'img');
  assert.ok(canvasCheck.label && canvasCheck.label.length > 10, 'glCanvas must have descriptive aria-label');

  // Outer wrapper accessible preset + parameter summary + YAML editor
  await page.goto(baseUrl + '/particles/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  const outerCheck = await page.evaluate(() => ({
    hasSummary: Boolean(document.getElementById('pt-summary')?.textContent.trim()),
    hasLive: Boolean(document.querySelector('#pt-live[role="status"][aria-live="polite"]')),
    presetCount: document.querySelectorAll('[data-preset]').length,
  }));
  assert.ok(outerCheck.hasSummary, 'Particle HIVE outer wrapper must render parameter summary');
  assert.ok(outerCheck.hasLive, 'Particle HIVE outer wrapper must expose #pt-live status region');
  assert.equal(outerCheck.presetCount, 5, 'Particle HIVE outer wrapper must render 5 presets');

  // Guide & YAML drawer modal dialog semantics, focus transfer, Tab/Shift+Tab trapping, and Escape restore
  await page.locator('#pt-guide').click();
  const drawerOpenState = await page.evaluate(() => {
    const drawer = document.getElementById('pt-drawer');
    const title = document.getElementById('pt-drawer-title');
    const frame = document.getElementById('particles-frame');
    return {
      hidden: drawer?.hidden,
      role: drawer?.getAttribute('role'),
      ariaModal: drawer?.getAttribute('aria-modal'),
      ariaLabelledBy: drawer?.getAttribute('aria-labelledby'),
      tabIndex: drawer?.getAttribute('tabindex'),
      titleText: title?.textContent.trim() || '',
      activeId: document.activeElement?.id || '',
      frameInert: frame ? Boolean(frame.inert) : null,
      guideExpanded: document.getElementById('pt-guide')?.getAttribute('aria-expanded'),
    };
  });
  assert.equal(drawerOpenState.hidden, false, '#pt-drawer must be visible after activating #pt-guide');
  assert.equal(drawerOpenState.role, 'dialog', '#pt-drawer must expose role="dialog"');
  assert.equal(drawerOpenState.ariaModal, 'true', '#pt-drawer must expose aria-modal="true" when open');
  assert.equal(drawerOpenState.ariaLabelledBy, 'pt-drawer-title', '#pt-drawer must reference #pt-drawer-title');
  assert.equal(drawerOpenState.tabIndex, '-1', '#pt-drawer must have tabindex="-1"');
  assert.ok(drawerOpenState.titleText.length > 0, '#pt-drawer-title heading must be rendered');
  assert.equal(drawerOpenState.activeId, 'pt-close', 'opening #pt-drawer must move focus to #pt-close');
  assert.equal(drawerOpenState.frameInert, true, '#particles-frame must be inert while #pt-drawer is open');
  assert.equal(drawerOpenState.guideExpanded, 'true', '#pt-guide must expose aria-expanded="true" when open');

  // Shift+Tab from first focusable (#pt-close) wraps to last focusable inside #pt-drawer
  await page.keyboard.press('Shift+Tab');
  const wrappedBack = await page.evaluate(() => {
    const drawer = document.getElementById('pt-drawer');
    const focusables = [...drawer.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.hidden && el.offsetParent !== null);
    return {
      inDrawer: drawer.contains(document.activeElement),
      isLast: focusables.length > 1 && document.activeElement === focusables[focusables.length - 1],
    };
  });
  assert.equal(wrappedBack.inDrawer, true, 'Shift+Tab must stay trapped inside #pt-drawer');
  assert.equal(wrappedBack.isLast, true, 'Shift+Tab from #pt-close must wrap to the last focusable element in #pt-drawer');

  // Tab from last focusable wraps back to #pt-close
  await page.keyboard.press('Tab');
  const wrappedForward = await page.evaluate(() => ({
    inDrawer: Boolean(document.getElementById('pt-drawer')?.contains(document.activeElement)),
    activeId: document.activeElement?.id || '',
  }));
  assert.equal(wrappedForward.inDrawer, true, 'Tab must stay trapped inside #pt-drawer');
  assert.equal(wrappedForward.activeId, 'pt-close', 'Tab from last focusable must wrap back to #pt-close');

  // Escape closes #pt-drawer, clears iframe inert, and restores focus to #pt-guide
  await page.keyboard.press('Escape');
  const drawerClosedState = await page.evaluate(() => ({
    hidden: document.getElementById('pt-drawer')?.hidden,
    frameInert: Boolean(document.getElementById('particles-frame')?.inert),
    guideExpanded: document.getElementById('pt-guide')?.getAttribute('aria-expanded'),
    activeId: document.activeElement?.id || '',
  }));
  assert.equal(drawerClosedState.hidden, true, 'Escape must close #pt-drawer');
  assert.equal(drawerClosedState.frameInert, false, '#particles-frame inert must clear when #pt-drawer closes');
  assert.equal(drawerClosedState.guideExpanded, 'false', '#pt-guide must expose aria-expanded="false" after closing');
  assert.equal(drawerClosedState.activeId, 'pt-guide', 'Escape must return focus to #pt-guide');

  await ctx.close();
}

const INTERACTIVE_TESTS = {
  'research-atlas': testResearchAtlasInteractive,
  qchem: testQchemInteractive,
  dft: testDftInteractive,
  nmrium: testNmriumInteractive,
  particles: testParticlesInteractive,
};

async function main() {
  const selected = parseArgs(process.argv.slice(2));
  const pages = selected.flatMap((key) => walkHtml(join(ROOT, SUBAPPS[key]))).sort();
  assert.ok(pages.length > 0, 'No vendored HTML pages found');

  const { server, baseUrl, browser } = await startAudit();

  try {
    console.log(`Running WCAG 2.2 A/AA axe-core sweep on ${pages.length} vendored page(s) [${selected.join(', ')}] in light & dark themes...`);
    await runAxeSweep(browser, baseUrl, pages);
    console.log(`PASS: 0 axe-core violations across all ${pages.length} page(s) in both light and dark themes.`);

    for (const key of selected) {
      console.log(`Running interactive a11y checks for ${key}...`);
      await INTERACTIVE_TESTS[key](browser, baseUrl);
      console.log(`PASS: ${key} interactive checks.`);
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
