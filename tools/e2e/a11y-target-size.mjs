// Automated WCAG 2.2 SC 2.5.8 (Target Size Minimum) verification across MolAstria pages.
// Usage: node tools/e2e/a11y-target-size.mjs
// Optional: SAVE_SHOTS=1 node tools/e2e/a11y-target-size.mjs
import assert from 'node:assert/strict';
import { startAudit } from './a11y-browser.mjs';
const SAVE_SHOTS = process.env.SAVE_SHOTS === '1';
const MIN_TARGET = 23.5; // allow 0.5px subpixel rounding in headless font metrics

async function openPage(browser, baseUrl, route, viewport, connected = false) {
  const ctx = await browser.newContext({
    viewport,
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  // HTTP interception does not block the chat WebSocket. Keep both states local:
  // a closed room with a reconnect button, and a guest with a sign-in button.
  if (route.startsWith('/chat/')) {
    await ctx.route('**/chat/summary', r => r.fulfill({
      status: 200, headers: { 'access-control-allow-origin': '*' }, json: { state: 'off' },
    }));
    await ctx.routeWebSocket(/.*/, ws => {
      if (!connected) return ws.close({ code: 1000 });
      ws.onMessage(raw => {
        const frame = JSON.parse(String(raw));
        if (frame.t === 'join') ws.send(JSON.stringify({ t: 'room', room: frame.room, msgs: [], more: false, online: 1 }));
      });
      ws.send(JSON.stringify({
        t: 'hello', v: 1, state: 'on', auth: 'none', online: 1, now: Date.now(),
        rooms: [{ id: 'qc', kind: 'official', title: 'QC', topic: '', n: 0, last: 0, online: 1, closed: false }],
      }));
    });
  }
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(baseUrl + route, { waitUntil: 'load' });
  await page.waitForTimeout(700);
  return { ctx, page, errors };
}

function circleIntersectsRect(cx, cy, radius, r) {
  const nearestX = Math.max(r.left, Math.min(cx, r.right));
  const nearestY = Math.max(r.top, Math.min(cy, r.bottom));
  const dx = cx - nearestX;
  const dy = cy - nearestY;
  return dx * dx + dy * dy < radius * radius;
}

async function auditSpacingViolations(page) {
  const targets = await page.evaluate(() => {
    const selector = 'a[href], button, summary, input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="link"]';
    const nodes = [...document.querySelectorAll(selector)];
    const out = [];
    for (const el of nodes) {
      if (el.matches('.cr-skip, .skip, .skip-link, .sr-only, .cr-sr')) continue;
      if (el.matches('input[type="checkbox"], input[type="radio"]') && el.closest('label')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      // Skip targets completely clipped outside a scrollable or overflow-clipping ancestor.
      let clipped = false;
      for (let anc = el.parentElement; anc && anc !== document.body && anc !== document.documentElement; anc = anc.parentElement) {
        const acs = getComputedStyle(anc);
        if (/(auto|scroll|hidden|clip)/.test(acs.overflowY) || /(auto|scroll|hidden|clip)/.test(acs.overflowX)) {
          const ar = anc.getBoundingClientRect();
          if (r.bottom <= ar.top || r.top >= ar.bottom || r.right <= ar.left || r.left >= ar.right) {
            clipped = true;
            break;
          }
        }
      }
      if (clipped) continue;
      // Inline prose links inside genuine sentences fall under the WCAG 2.5.8 Inline exception.
      // Never exempt links inside navigation landmarks or standalone link lists (e.g. middot-separated links).
      const inNavOrFootList = Boolean(el.closest('nav, .site-links, .fs-foot-links'));
      let isInlineProse = false;
      if (!inNavOrFootList && el.tagName === 'A' && cs.display === 'inline') {
        const container = el.closest('p, li, dd, td, .guide-article');
        if (container) {
          const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
          let nonLinkText = '';
          let node;
          while ((node = walker.nextNode())) {
            if (node.parentElement && node.parentElement.closest('a')) continue;
            nonLinkText += node.nodeValue || '';
          }
          const stripped = nonLinkText.replace(/[\s·•|/,;—–\-()[\]{}]+/g, '');
          isInlineProse = stripped.length >= 2;
        }
      }
      if (isInlineProse) continue;
      const id = el.id ? `#${el.id}` : '';
      const cls = typeof el.className === 'string' && el.className.trim()
        ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}`
        : '';
      const rects = cs.display === 'inline'
        ? [...el.getClientRects()]
            .filter((cr) => cr.width > 1 && cr.height > 1)
            .map((cr) => ({ left: cr.left, right: cr.right, top: cr.top, bottom: cr.bottom, width: cr.width, height: cr.height }))
        : [{ left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }];
      if (!rects.length) continue;
      out.push({
        desc: `${el.tagName.toLowerCase()}${id}${cls}`,
        text: (el.textContent || '').trim().slice(0, 24),
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        width: r.width,
        height: r.height,
        cx: r.left + r.width / 2,
        cy: r.top + r.height / 2,
        rects,
      });
    }
    return out;
  });

  const violations = [];
  for (let i = 0; i < targets.length; i++) {
    const a = targets[i];
    if (a.width >= MIN_TARGET && a.height >= MIN_TARGET) continue;
    // Undersized target: check WCAG 2.5.8 Spacing exception (24px diameter / 12px radius circle
    // centered on target must not intersect another target or another undersized target's circle).
    for (let j = 0; j < targets.length; j++) {
      if (i === j) continue;
      const b = targets[j];
      if (b.rects.some((br) => circleIntersectsRect(a.cx, a.cy, 12, br))) {
        violations.push({ target: a, neighbor: b, reason: '24px circle intersects neighbor' });
        break;
      }
      if (b.width < MIN_TARGET || b.height < MIN_TARGET) {
        const dist = Math.hypot(a.cx - b.cx, a.cy - b.cy);
        if (dist < 24) {
          violations.push({ target: a, neighbor: b, reason: `undersized centers ${dist.toFixed(1)}px apart` });
          break;
        }
      }
    }
  }
  return violations;
}

async function checkHome(browser, baseUrl, viewport) {
  const { ctx, page, errors } = await openPage(browser, baseUrl, '/index.html', viewport);
  try {
    assert.equal(errors.length, 0, `home (${viewport.width}x${viewport.height}) pageerror: ${errors.join('; ')}`);
    const room = await page.locator('a#pr-room-link.pr-room').boundingBox();
    assert.ok(room, 'a#pr-room-link.pr-room must be visible');
    assert.ok(room.height >= MIN_TARGET, `a#pr-room-link.pr-room height ${room.height.toFixed(1)}px < 24px`);
    assert.ok(room.width >= MIN_TARGET, `a#pr-room-link.pr-room width ${room.width.toFixed(1)}px < 24px`);

    const tabs = await page.locator('.pr-tab').evaluateAll((els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }));
    assert.ok(tabs.length >= 4, 'expected 4 .pr-tab buttons');
    const roomCenter = { x: room.x + room.width / 2, y: room.y + room.height / 2 };
    for (const tab of tabs) {
      assert.ok(
        !circleIntersectsRect(roomCenter.x, roomCenter.y, 12, tab),
        `a#pr-room-link.pr-room 24px circle intersects .pr-tab at ${viewport.width}x${viewport.height}`
      );
      assert.ok(
        tab.top - (room.y + room.height) >= 8,
        `expected >= 8px separation between .pr-room and .pr-tab (got ${(tab.top - (room.y + room.height)).toFixed(1)}px)`
      );
    }

    const footerLinks = await page.locator('footer nav.site-links ul li a').evaluateAll((els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      return { text: (el.textContent || '').trim(), width: r.width, height: r.height };
    }));
    assert.ok(footerLinks.length >= 18, `expected >= 18 links in footer nav.site-links, got ${footerLinks.length}`);
    for (const fl of footerLinks) {
      assert.ok(fl.height >= MIN_TARGET, `footer .site-links a (${fl.text}) height ${fl.height.toFixed(1)}px < 24px`);
      assert.ok(fl.width >= MIN_TARGET, `footer .site-links a (${fl.text}) width ${fl.width.toFixed(1)}px < 24px`);
    }
    const homeMiddots = await page.locator('footer .site-links').evaluate((nav) => {
      const walker = document.createTreeWalker(nav, NodeFilter.SHOW_TEXT);
      let count = 0;
      let n;
      while ((n = walker.nextNode())) {
        if (!n.parentElement?.closest('a') && n.nodeValue?.includes('·')) count++;
      }
      return count;
    });
    assert.equal(homeMiddots, 0, 'footer .site-links must not contain middot separators');

    const violations = await auditSpacingViolations(page);
    assert.equal(violations.length, 0, `home (${viewport.width}x${viewport.height}) target spacing violations: ${JSON.stringify(violations)}`);

    if (SAVE_SHOTS && viewport.width === 1280) {
      await page.screenshot({ path: '/tmp/target-size-home-1280.png', clip: { x: 0, y: 0, width: 1280, height: 800 } });
    }
    console.log(`PASS home ${viewport.width}x${viewport.height}: #pr-room-link ${room.width.toFixed(1)}x${room.height.toFixed(1)}px (${footerLinks.length} footer links >= 24px)`);
  } finally {
    await ctx.close();
  }
}

async function checkSpectra(browser, baseUrl, viewport) {
  const { ctx, page, errors } = await openPage(browser, baseUrl, '/spectra/index.html', viewport);
  try {
    assert.equal(errors.length, 0, `spectra (${viewport.width}x${viewport.height}) pageerror: ${errors.join('; ')}`);
    const footerLinks = await page.locator('footer.fs-foot nav.fs-foot-links ul li a').evaluateAll((els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      return { text: (el.textContent || '').trim(), width: r.width, height: r.height };
    }));
    assert.ok(footerLinks.length >= 9, `expected >= 9 links in .fs-foot nav.fs-foot-links, got ${footerLinks.length}`);
    for (const fl of footerLinks) {
      assert.ok(fl.height >= MIN_TARGET, `spectra .fs-foot-links a (${fl.text}) height ${fl.height.toFixed(1)}px < 24px`);
      assert.ok(fl.width >= MIN_TARGET, `spectra .fs-foot-links a (${fl.text}) width ${fl.width.toFixed(1)}px < 24px`);
    }
    const spectraMiddots = await page.locator('footer.fs-foot .fs-foot-links').evaluate((nav) => {
      const walker = document.createTreeWalker(nav, NodeFilter.SHOW_TEXT);
      let count = 0;
      let n;
      while ((n = walker.nextNode())) {
        if (!n.parentElement?.closest('a') && n.nodeValue?.includes('·')) count++;
      }
      return count;
    });
    assert.equal(spectraMiddots, 0, 'spectra .fs-foot-links must not contain middot separators');

    const violations = await auditSpacingViolations(page);
    assert.equal(violations.length, 0, `spectra (${viewport.width}x${viewport.height}) target spacing violations: ${JSON.stringify(violations)}`);

    if (SAVE_SHOTS && viewport.width === 1280) {
      await page.screenshot({ path: '/tmp/target-size-spectra-1280.png', clip: { x: 0, y: 0, width: 1280, height: 800 } });
    }
    const minH = Math.min(...footerLinks.map((l) => l.height));
    const minW = Math.min(...footerLinks.map((l) => l.width));
    console.log(`PASS spectra ${viewport.width}x${viewport.height}: ${footerLinks.length} .fs-foot-links (min ${minW.toFixed(1)}x${minH.toFixed(1)}px)`);
  } finally {
    await ctx.close();
  }
}

async function checkChat(browser, baseUrl, viewport, connected) {
  const route = '/chat/index.html#r-qc';
  const { ctx, page, errors } = await openPage(browser, baseUrl, route, viewport, connected);
  try {
    await page.locator(connected ? '#ch-composer-signin' : '[data-s="off"] button.ch-link:visible').first().waitFor();
    assert.equal(errors.length, 0, `chat (${viewport.width}x${viewport.height}) pageerror: ${errors.join('; ')}`);

    let signinSummary = 'offline-draft (suppressed)';
    const hasSignin = await page.locator('button#ch-composer-signin').count() > 0;
    assert.equal(hasSignin, connected, 'guest sign-in available only after the room connects');
    if (hasSignin) {
      await page.locator('button#ch-composer-signin').waitFor({ state: 'visible', timeout: 5000 });
      const signin = await page.locator('button#ch-composer-signin').boundingBox();
      assert.ok(signin, `button#ch-composer-signin must be visible at ${viewport.width}x${viewport.height}`);
      assert.ok(signin.height >= MIN_TARGET, `button#ch-composer-signin height ${signin.height.toFixed(1)}px < 24px`);
      assert.ok(signin.width >= MIN_TARGET, `button#ch-composer-signin width ${signin.width.toFixed(1)}px < 24px`);

      const textarea = await page.locator('#ch-input').boundingBox();
      assert.ok(textarea, '#ch-input must be visible');
      assert.ok(
        signin.y - (textarea.y + textarea.height) >= 6,
        `button#ch-composer-signin too close to textarea (${(signin.y - (textarea.y + textarea.height)).toFixed(1)}px)`
      );
      signinSummary = `${signin.width.toFixed(1)}x${signin.height.toFixed(1)}px`;
    }

    const visibleLinks = await page.locator('button.ch-link').evaluateAll((els) => els
      .map((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
          id: el.id,
          text: (el.textContent || '').trim(),
          visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
          width: r.width,
          height: r.height,
        };
      })
      .filter((x) => x.visible));
    assert.ok(visibleLinks.length >= 1, 'expected at least one visible button.ch-link');
    for (const link of visibleLinks) {
      assert.ok(link.height >= MIN_TARGET, `button.ch-link (${link.text}) height ${link.height.toFixed(1)}px < 24px`);
      assert.ok(link.width >= MIN_TARGET, `button.ch-link (${link.text}) width ${link.width.toFixed(1)}px < 24px`);
    }

    const violations = await auditSpacingViolations(page);
    assert.equal(violations.length, 0, `chat (${viewport.width}x${viewport.height}) target spacing violations: ${JSON.stringify(violations)}`);

    if (SAVE_SHOTS && viewport.width === 1280) {
      await page.screenshot({ path: '/tmp/target-size-chat-1280.png', clip: { x: 0, y: 0, width: 1280, height: 800 } });
    }
    console.log(`PASS chat ${viewport.width}x${viewport.height}: #ch-composer-signin ${signinSummary} (${visibleLinks.length} .ch-link checked)`);
  } finally {
    await ctx.close();
  }
}

async function checkManual(browser, baseUrl, viewport) {
  const { ctx, page, errors } = await openPage(browser, baseUrl, '/manual/index.html', viewport);
  try {
    assert.equal(errors.length, 0, `manual (${viewport.width}x${viewport.height}) pageerror: ${errors.join('; ')}`);
    const langBtns = await page.locator('button[data-guide-lang]').evaluateAll((els) => els.map((el) => {
      const r = el.getBoundingClientRect();
      return { lang: el.dataset.guideLang, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
    }));
    assert.equal(langBtns.length, 2, 'expected 2 button[data-guide-lang] toggles');
    for (const btn of langBtns) {
      assert.ok(btn.height >= MIN_TARGET, `button[data-guide-lang=${btn.lang}] height ${btn.height.toFixed(1)}px < 24px`);
      assert.ok(btn.width >= MIN_TARGET, `button[data-guide-lang=${btn.lang}] width ${btn.width.toFixed(1)}px < 24px`);
    }
    const innerGap = langBtns[1].left - langBtns[0].right;
    assert.ok(innerGap >= 3.5, `expected >= 4px inner separation between language toggles, got ${innerGap.toFixed(1)}px`);

    const printBtn = await page.locator('#print-guide').boundingBox();
    assert.ok(printBtn && printBtn.height >= MIN_TARGET, `#print-guide height ${printBtn?.height?.toFixed(1)}px < 24px`);

    const violations = await auditSpacingViolations(page);
    assert.equal(violations.length, 0, `manual (${viewport.width}x${viewport.height}) target spacing violations: ${JSON.stringify(violations)}`);

    if (SAVE_SHOTS && viewport.width === 1280) {
      await page.screenshot({ path: '/tmp/target-size-manual-1280.png', clip: { x: 0, y: 0, width: 1280, height: 800 } });
    }
    console.log(`PASS manual ${viewport.width}x${viewport.height}: lang buttons ${langBtns[0].width.toFixed(1)}x${langBtns[0].height.toFixed(1)}px & ${langBtns[1].width.toFixed(1)}x${langBtns[1].height.toFixed(1)}px (gap ${innerGap.toFixed(1)}px)`);
  } finally {
    await ctx.close();
  }
}

async function checkOpenChemIndex(browser, baseUrl, viewport) {
  const { ctx, page, errors } = await openPage(browser, baseUrl, '/open-chem-index/index.html', viewport);
  try {
    assert.equal(errors.length, 0, `open-chem-index (${viewport.width}x${viewport.height}) pageerror: ${errors.join('; ')}`);
    const ids = ['snapshot', 'upstream', 'weekly'];
    const rects = [];
    for (const id of ids) {
      const box = await page.locator(`a#${id}`).boundingBox();
      assert.ok(box, `a#${id} must be visible`);
      assert.ok(box.height >= MIN_TARGET, `a#${id} height ${box.height.toFixed(1)}px < 24px`);
      assert.ok(box.width >= MIN_TARGET, `a#${id} width ${box.width.toFixed(1)}px < 24px`);
      rects.push({ id, ...box });
    }
    for (let i = 0; i < rects.length - 1; i++) {
      const gap = rects[i + 1].y - (rects[i].y + rects[i].height);
      assert.ok(gap >= 7.5, `expected >= 8px gap between #${rects[i].id} and #${rects[i + 1].id}, got ${gap.toFixed(1)}px`);
    }

    const violations = await auditSpacingViolations(page);
    assert.equal(violations.length, 0, `open-chem-index (${viewport.width}x${viewport.height}) target spacing violations: ${JSON.stringify(violations)}`);

    if (SAVE_SHOTS && viewport.width === 1280) {
      await page.screenshot({ path: '/tmp/target-size-oci-1280.png', clip: { x: 0, y: 0, width: 1280, height: 800 } });
    }
    console.log(`PASS open-chem-index ${viewport.width}x${viewport.height}: #snapshot/#upstream/#weekly >= ${Math.min(...rects.map((r) => r.height)).toFixed(1)}px tall`);
  } finally {
    await ctx.close();
  }
}

async function checkWorkbench(browser, baseUrl, viewport) {
  const { ctx, page, errors } = await openPage(browser, baseUrl, '/workbench/index.html', viewport);
  try {
    assert.equal(errors.length, 0, `workbench (${viewport.width}x${viewport.height}) pageerror: ${errors.join('; ')}`);
    const summaryLoc = page.locator('.wb-paste summary').first();
    await summaryLoc.scrollIntoViewIfNeeded();
    const box = await summaryLoc.boundingBox();
    assert.ok(box, '.wb-paste summary must be visible');
    assert.ok(box.height >= MIN_TARGET, `.wb-paste summary height ${box.height.toFixed(1)}px < 24px`);
    assert.ok(box.width >= MIN_TARGET, `.wb-paste summary width ${box.width.toFixed(1)}px < 24px`);

    const markerInfo = await summaryLoc.evaluate((el) => {
      const cs = getComputedStyle(el);
      const before = getComputedStyle(el, '::before');
      return {
        display: cs.display,
        beforeContent: before.content,
        detailsOpenBefore: el.parentElement?.hasAttribute('open') || false,
      };
    });
    assert.equal(markerInfo.display, 'inline-flex', `.wb-paste summary display should be inline-flex, got ${markerInfo.display}`);
    assert.ok(
      markerInfo.beforeContent && markerInfo.beforeContent !== 'none' && markerInfo.beforeContent !== 'normal',
      `.wb-paste summary disclosure marker must be visible via ::before (got ${markerInfo.beforeContent})`
    );

    const dropBox = await page.locator('.wb-drop, button.mw-drop').first().boundingBox();
    if (dropBox) {
      const vGap = box.y - (dropBox.y + dropBox.height);
      assert.ok(vGap >= 7.5, `expected >= 8px vertical spacing above .wb-paste summary, got ${vGap.toFixed(1)}px`);
    }

    const violations = await auditSpacingViolations(page);
    assert.equal(violations.length, 0, `workbench (${viewport.width}x${viewport.height}) target spacing violations: ${JSON.stringify(violations)}`);

    // Verify disclosure opens cleanly on click
    await summaryLoc.click();
    const isOpen = await summaryLoc.evaluate((el) => el.parentElement?.hasAttribute('open') || false);
    assert.equal(isOpen, true, '.wb-paste details should open when summary is clicked');

    if (SAVE_SHOTS && viewport.width === 1280) {
      await summaryLoc.click(); // close again for clean default-state screenshot
      await page.screenshot({ path: '/tmp/target-size-workbench-1280.png', clip: { x: 0, y: 0, width: 1280, height: 800 } });
    }
    console.log(`PASS workbench ${viewport.width}x${viewport.height}: .wb-paste summary ${box.width.toFixed(1)}x${box.height.toFixed(1)}px (marker ${markerInfo.beforeContent})`);
  } finally {
    await ctx.close();
  }
}

async function checkArrangeModal(browser, baseUrl, viewport) {
  const { ctx, page, errors } = await openPage(browser, baseUrl, '/index.html', viewport);
  try {
    assert.equal(errors.length, 0, `arrange (${viewport.width}x${viewport.height}) pageerror: ${errors.join('; ')}`);
    await page.locator('#cr-disp').click();
    await page.locator('.cr-disp-arr').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('.cr-disp-arr').click();
    await page.locator('.cr-arrange.open').waitFor({ state: 'visible', timeout: 5000 });

    for (const id of ['videos', 'atlas', 'code']) {
      await page.locator(`.cr-arr-chip[data-add="${id}"]`).click();
    }

    const controls = await page.evaluate(() => {
      const glass = document.querySelector('.cr-arr-glass');
      const items = [...document.querySelectorAll('.cr-arr-grid > .cr-arr-item')];
      const buttons = items.flatMap((item) =>
        [...item.querySelectorAll(':scope > button')].map((btn) => {
          const r = btn.getBoundingClientRect();
          return {
            id: item.dataset.id,
            cls: btn.className,
            label: btn.getAttribute('aria-label') || btn.textContent.trim(),
            width: r.width,
            height: r.height,
          };
        })
      );
      return {
        itemCount: items.length,
        buttons,
        glassOverflow: glass ? glass.scrollWidth - glass.clientWidth : 0,
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });

    assert.equal(controls.itemCount, 3, 'expected 3 pinned items in Arrange modal');
    assert.equal(controls.buttons.length, 12, 'expected 4 sibling buttons per pinned item (tile, prev, next, unpin)');
    for (const b of controls.buttons) {
      assert.ok(b.width >= MIN_TARGET, `Arrange ${b.id} ${b.cls} width ${b.width.toFixed(1)}px < 24px`);
      assert.ok(b.height >= MIN_TARGET, `Arrange ${b.id} ${b.cls} height ${b.height.toFixed(1)}px < 24px`);
    }
    assert.ok(controls.glassOverflow <= 1, `Arrange modal overflows horizontally by ${controls.glassOverflow}px at ${viewport.width}x${viewport.height}`);
    assert.ok(controls.docOverflow <= 1, `Document overflows horizontally with Arrange modal open by ${controls.docOverflow}px at ${viewport.width}x${viewport.height}`);

    const violations = await auditSpacingViolations(page);
    assert.equal(violations.length, 0, `arrange (${viewport.width}x${viewport.height}) target spacing violations: ${JSON.stringify(violations)}`);

    if (SAVE_SHOTS) {
      await page.evaluate(() => { const b = document.querySelector('.cr-arr-body'); if (b) b.scrollTop = 0; });
      await page.screenshot({ path: `/tmp/arrange-modal-${viewport.width}.png` });
    }
    const minW = Math.min(...controls.buttons.map((b) => b.width));
    const minH = Math.min(...controls.buttons.map((b) => b.height));
    console.log(`PASS arrange ${viewport.width}x${viewport.height}: ${controls.buttons.length} sibling buttons >= ${minW.toFixed(1)}x${minH.toFixed(1)}px`);
  } finally {
    await ctx.close();
  }
}

async function checkScienceModule(browser, baseUrl, viewport, name, route) {
  const { ctx, page, errors } = await openPage(browser, baseUrl, route, viewport);
  try {
    assert.equal(errors.length, 0, `${name} (${viewport.width}x${viewport.height}) pageerror: ${errors.join('; ')}`);

    const citeLinks = await page.locator('.fs-cite a').evaluateAll((els) => els
      .map((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
          text: (el.textContent || '').trim(),
          visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
          width: r.width,
          height: r.height,
        };
      })
      .filter((x) => x.visible));
    assert.ok(citeLinks.length >= 1, `${name}: expected visible .fs-cite a links`);
    for (const link of citeLinks) {
      assert.ok(link.width >= MIN_TARGET, `${name} .fs-cite a (${link.text}) width ${link.width.toFixed(1)}px < 24px`);
      assert.ok(link.height >= MIN_TARGET, `${name} .fs-cite a (${link.text}) height ${link.height.toFixed(1)}px < 24px`);
    }

    const refLinks = await page.locator('.fs-ref-meta a').evaluateAll((els) => els
      .map((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
          text: (el.textContent || '').trim(),
          visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
          width: r.width,
          height: r.height,
        };
      })
      .filter((x) => x.visible));
    assert.ok(refLinks.length >= 1, `${name}: expected visible .fs-ref-meta a links`);
    for (const link of refLinks) {
      assert.ok(link.width >= MIN_TARGET, `${name} .fs-ref-meta a (${link.text}) width ${link.width.toFixed(1)}px < 24px`);
      assert.ok(link.height >= MIN_TARGET, `${name} .fs-ref-meta a (${link.text}) height ${link.height.toFixed(1)}px < 24px`);
    }

    const violations = await auditSpacingViolations(page);
    assert.equal(violations.length, 0, `${name} (${viewport.width}x${viewport.height}) target spacing violations: ${JSON.stringify(violations)}`);

    if (SAVE_SHOTS && viewport.width === 1280) {
      await page.screenshot({ path: `/tmp/target-size-${name}-1280.png`, clip: { x: 0, y: 0, width: 1280, height: 800 } });
    }
    const minCiteW = Math.min(...citeLinks.map((l) => l.width));
    const minCiteH = Math.min(...citeLinks.map((l) => l.height));
    const minRefW = Math.min(...refLinks.map((l) => l.width));
    const minRefH = Math.min(...refLinks.map((l) => l.height));
    console.log(`PASS ${name} ${viewport.width}x${viewport.height}: ${citeLinks.length} .fs-cite a (min ${minCiteW.toFixed(1)}x${minCiteH.toFixed(1)}px), ${refLinks.length} .fs-ref-meta a (min ${minRefW.toFixed(1)}x${minRefH.toFixed(1)}px)`);
  } finally {
    await ctx.close();
  }
}

async function checkNews(browser, baseUrl, viewport) {
  const { ctx, page, errors } = await openPage(browser, baseUrl, '/news/index.html', viewport);
  try {
    assert.equal(errors.length, 0, `news (${viewport.width}x${viewport.height}) pageerror: ${errors.join('; ')}`);

    const briefLists = await page.locator('.nw-brief-links').evaluateAll((els) => els.map((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let middots = 0;
      let node;
      while ((node = walker.nextNode())) {
        if ((node.nodeValue || '').includes('·')) middots++;
      }
      return { tag: el.tagName, middots };
    }));
    assert.ok(briefLists.length >= 1, 'news: expected at least 1 .nw-brief-links list');
    for (const list of briefLists) {
      assert.equal(list.tag, 'UL', `news: expected .nw-brief-links to be <ul>, got <${list.tag.toLowerCase()}>`);
      assert.equal(list.middots, 0, `news: expected zero middot text nodes inside .nw-brief-links, got ${list.middots}`);
    }

    const briefLinks = await page.locator('.nw-brief-links a').evaluateAll((els) => els
      .map((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return {
          text: (el.textContent || '').trim(),
          visible: cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0,
          width: r.width,
          height: r.height,
        };
      })
      .filter((x) => x.visible));
    assert.ok(briefLinks.length >= 1, 'news: expected visible .nw-brief-links a links');
    for (const link of briefLinks) {
      assert.ok(link.width >= MIN_TARGET, `news .nw-brief-links a (${link.text}) width ${link.width.toFixed(1)}px < 24px`);
      assert.ok(link.height >= MIN_TARGET, `news .nw-brief-links a (${link.text}) height ${link.height.toFixed(1)}px < 24px`);
    }

    const violations = await auditSpacingViolations(page);
    assert.equal(violations.length, 0, `news (${viewport.width}x${viewport.height}) target spacing violations: ${JSON.stringify(violations)}`);

    if (SAVE_SHOTS) {
      await page.evaluate(() => {
        const target = [...document.querySelectorAll('.nw-brief-links')].find((ul) => ul.querySelectorAll('a').length >= 2)
          || document.querySelector('.nw-brief-links');
        if (target) target.scrollIntoView({ block: 'center' });
      });
      await page.waitForTimeout(200);
      await page.screenshot({ path: `/tmp/target-size-news-${viewport.width}.png` });
    }
    const minW = Math.min(...briefLinks.map((l) => l.width));
    const minH = Math.min(...briefLinks.map((l) => l.height));
    console.log(`PASS news ${viewport.width}x${viewport.height}: ${briefLists.length} .nw-brief-links lists, ${briefLinks.length} links (min ${minW.toFixed(1)}x${minH.toFixed(1)}px)`);
  } finally {
    await ctx.close();
  }
}

async function checkNoHorizontalOverflow(browser, baseUrl, routes, viewport) {
  for (const route of routes) {
    const { ctx, page } = await openPage(browser, baseUrl, route, viewport);
    try {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `${route} overflows horizontally by ${overflow}px at ${viewport.width}x${viewport.height}`);
    } finally {
      await ctx.close();
    }
  }
  console.log(`PASS overflow ${viewport.width}x${viewport.height}: zero horizontal overflow across ${routes.length} pages`);
}

async function main() {
  const only = process.argv[2]?.toLowerCase() || '';
  const want = (name) => !only || name.includes(only);
  const { server, baseUrl, browser } = await startAudit();
  try {
    const viewports = [
      { width: 1280, height: 800 },
      { width: 390, height: 844 },
    ];
    for (const vp of viewports) {
      if (want('home')) await checkHome(browser, baseUrl, vp);
      if (want('spectra')) await checkSpectra(browser, baseUrl, vp);
      if (want('chat')) for (const connected of [false, true]) await checkChat(browser, baseUrl, vp, connected);
      if (want('manual')) await checkManual(browser, baseUrl, vp);
      if (want('open-chem-index')) await checkOpenChemIndex(browser, baseUrl, vp);
      if (want('workbench')) await checkWorkbench(browser, baseUrl, vp);
      if (want('arrange')) await checkArrangeModal(browser, baseUrl, vp);
      if (want('fundamental-science')) await checkScienceModule(browser, baseUrl, vp, 'fundamental-science', '/fundamental-science/index.html');
      if (want('nequip')) await checkScienceModule(browser, baseUrl, vp, 'nequip', '/nequip/index.html');
      if (want('news')) await checkNews(browser, baseUrl, vp);
    }
    const routes = [
      '/index.html',
      '/spectra/index.html',
      '/chat/index.html',
      '/manual/index.html',
      '/open-chem-index/index.html',
      '/workbench/index.html',
      '/fundamental-science/index.html',
      '/nequip/index.html',
      '/news/index.html',
    ];
    if (want('overflow')) {
      await checkNoHorizontalOverflow(browser, baseUrl, routes, { width: 320, height: 568 });
      await checkNoHorizontalOverflow(browser, baseUrl, routes, { width: 1280, height: 800 });
    }
    console.log('ALL TARGET-SIZE CHECKS PASSED');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
