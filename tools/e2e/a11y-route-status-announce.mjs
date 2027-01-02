// Automated Playwright accessibility verification for routing dynamic status updates through MolAstriaWidgets.announce.
// Usage: node tools/e2e/a11y-route-status-announce.mjs [--shots]
import assert from 'node:assert/strict';
import { startAudit } from './a11y-browser.mjs';

const TAKE_SHOTS = process.argv.includes('--shots');

async function openMonitoredPage(browser, baseUrl, route) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.__liveLog = { polite: [], assertive: [] };
    window.__installLiveWatch = () => {
      const watch = (id, key) => {
        const el = document.getElementById(id);
        if (!el || el.__mwWatched) return;
        el.__mwWatched = true;
        new MutationObserver(() => {
          const t = el.textContent.trim();
          if (t) window.__liveLog[key].push(t);
        }).observe(el, { childList: true, characterData: true, subtree: true });
      };
      watch('mw-live-polite', 'polite');
      watch('mw-live-assertive', 'assertive');
    };
    document.addEventListener('DOMContentLoaded', () => {
      window.__installLiveWatch();
      if (document.body) {
        new MutationObserver(() => window.__installLiveWatch()).observe(document.body, { childList: true });
      }
    });
  });
  await page.goto(baseUrl + route, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(550);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return { ctx, page, errors };
}

async function assertLiveRegionsAndSilentLoad(page, label, statusIds) {
  const info = await page.evaluate((ids) => {
    const polite = document.getElementById('mw-live-polite');
    const assertive = document.getElementById('mw-live-assertive');
    return {
      hasAnnounce: typeof window.MolAstriaWidgets?.announce === 'function',
      polite: polite ? {
        role: polite.getAttribute('role'),
        live: polite.getAttribute('aria-live'),
        atomic: polite.getAttribute('aria-atomic'),
        text: polite.textContent.trim(),
      } : null,
      assertive: assertive ? {
        role: assertive.getAttribute('role'),
        live: assertive.getAttribute('aria-live'),
        atomic: assertive.getAttribute('aria-atomic'),
        text: assertive.textContent.trim(),
      } : null,
      log: window.__liveLog,
      elements: ids.map((id) => {
        const el = document.getElementById(id);
        return {
          id,
          exists: Boolean(el),
          role: el?.getAttribute('role') || null,
          live: el?.getAttribute('aria-live') || null,
        };
      }),
    };
  }, statusIds);

  assert.equal(info.hasAnnounce, true, `${label}: window.MolAstriaWidgets.announce defined`);
  assert.deepEqual(info.polite, { role: 'status', live: 'polite', atomic: 'true', text: '' }, `${label}: #mw-live-polite mounted and silent on load`);
  assert.deepEqual(info.assertive, { role: 'alert', live: 'assertive', atomic: 'true', text: '' }, `${label}: #mw-live-assertive mounted and silent on load`);
  assert.deepEqual(info.log, { polite: [], assertive: [] }, `${label}: zero unsolicited announcements on initial load`);
  for (const el of info.elements) {
    assert.equal(el.exists, true, `${label}: #${el.id} exists`);
    assert.equal(el.role, null, `${label}: #${el.id} has no role attribute`);
    assert.equal(el.live, null, `${label}: #${el.id} has no aria-live attribute`);
  }
}

async function verifyHub(browser, baseUrl, lang) {
  const route = lang === 'en' ? '/hub/?lang=en' : '/hub/';
  const label = `hub (${lang})`;
  const { ctx, page, errors } = await openMonitoredPage(browser, baseUrl, route);
  try {
    await page.waitForFunction(() => {
      const el = document.getElementById('resultInfo');
      return el && !el.textContent.includes('加载中') && !el.textContent.includes('Loading');
    }, { timeout: 10000 });
    await page.waitForTimeout(450);
    await assertLiveRegionsAndSilentLoad(page, label, ['resultInfo']);

    // Rapid typing into #q -> single debounced polite announcement, focus remains on #q.
    await page.focus('#q');
    await page.type('#q', 'orca', { delay: 30 });
    await page.waitForTimeout(650);

    const afterType = await page.evaluate(() => ({
      activeId: document.activeElement?.id || null,
      visible: document.getElementById('resultInfo').textContent.trim(),
      politeLog: window.__liveLog.polite.slice(),
      assertiveLog: window.__liveLog.assertive.slice(),
    }));
    assert.equal(afterType.activeId, 'q', `${label}: focus stays on #q`);
    assert.equal(afterType.politeLog.length, 1, `${label}: rapid typing produces one debounced polite announcement`);
    assert.equal(afterType.assertiveLog.length, 0, `${label}: filtering does not trigger assertive channel`);
    assert.ok(afterType.politeLog[0].includes('orca'), `${label}: polite announcement includes query`);
    if (lang === 'en') {
      assert.doesNotMatch(afterType.politeLog[0], /[一-龥]/, `${label}: English announcement has no Chinese characters`);
    }

    if (TAKE_SHOTS && lang === 'zh') {
      await page.locator('#explore').scrollIntoViewIfNeeded();
      await page.screenshot({ path: '/tmp/a11y-hub-status.png' });
    }
    assert.deepEqual(errors, [], `${label}: zero page errors`);
    console.log(`PASS ${label}: "${afterType.politeLog[0]}"`);
  } finally {
    await ctx.close();
  }
}

async function verifyQchemApp(browser, baseUrl, lang) {
  const route = lang === 'en' ? '/qchem/app/?lang=en#qd' : '/qchem/app/?lang=zh#qd';
  const label = `qchem/app (${lang})`;
  const { ctx, page, errors } = await openMonitoredPage(browser, baseUrl, route);
  try {
    await page.waitForTimeout(500);
    await assertLiveRegionsAndSilentLoad(page, label, ['pStatus', 'qdStatus']);

    // 1. Invalid #qdD diameter -> assertive error, focus stays on #qdD.
    await page.focus('#qdD');
    await page.fill('#qdD', '0.1');
    await page.waitForTimeout(350);
    const qdErr = await page.evaluate(() => ({
      activeId: document.activeElement?.id || null,
      visible: document.getElementById('qdStatus').textContent.trim(),
      assertiveLog: window.__liveLog.assertive.slice(),
      politeLog: window.__liveLog.polite.slice(),
    }));
    assert.equal(qdErr.activeId, 'qdD', `${label}: focus stays on #qdD`);
    assert.equal(qdErr.assertiveLog.length, 1, `${label}: invalid diameter commits assertive error`);
    assert.equal(qdErr.assertiveLog[0], qdErr.visible, `${label}: assertive text matches #qdStatus`);

    // 2. Valid #qdD diameter -> debounced polite update, focus stays on #qdD.
    await page.evaluate(() => { window.__liveLog.polite = []; window.__liveLog.assertive = []; });
    await page.fill('#qdD', '4.2');
    await page.waitForTimeout(60);
    await page.fill('#qdD', '4.5');
    await page.waitForFunction(() => window.__liveLog.polite.length >= 1, { timeout: 5000 });
    await page.waitForTimeout(200);
    const qdOk = await page.evaluate(() => ({
      activeId: document.activeElement?.id || null,
      visible: document.getElementById('qdStatus').textContent.trim(),
      politeLog: window.__liveLog.polite.slice(),
      assertiveLog: window.__liveLog.assertive.slice(),
    }));
    assert.equal(qdOk.activeId, 'qdD', `${label}: focus stays on #qdD after valid update`);
    assert.equal(qdOk.politeLog.length, 1, `${label}: rapid #qdD edits coalesce into one polite announcement`);
    assert.equal(qdOk.assertiveLog.length, 0, `${label}: valid #qdD produces no assertive announcement`);
    if (lang === 'en') {
      assert.doesNotMatch(qdOk.politeLog[0], /[一-龥]/, `${label}: English #qdStatus announcement has no Chinese`);
    }

    if (TAKE_SHOTS && lang === 'zh') {
      await page.screenshot({ path: '/tmp/a11y-qchem-app-status.png' });
    }

    // 3. Switch to Quantum tab (#q) and test #pRunBtn invalid range (twice!) and valid fast scan.
    await page.click('#tabs button[data-v="q"]');
    await page.waitForFunction(() => !document.getElementById('pRunBtn').disabled, { timeout: 15000 });
    await page.waitForTimeout(300);
    await page.evaluate(() => { window.__liveLog.polite = []; window.__liveLog.assertive = []; });

    await page.fill('#pR0', '3.0');
    await page.fill('#pR1', '1.0');
    await page.focus('#pRunBtn');
    await page.click('#pRunBtn');
    await page.waitForTimeout(120);
    await page.click('#pRunBtn');
    await page.waitForTimeout(120);

    const pesErr = await page.evaluate(() => ({
      activeId: document.activeElement?.id || null,
      visible: document.getElementById('pStatus').textContent.trim(),
      assertiveLog: window.__liveLog.assertive.slice(),
    }));
    assert.equal(pesErr.activeId, 'pRunBtn', `${label}: focus stays on #pRunBtn`);
    assert.equal(pesErr.assertiveLog.length, 2, `${label}: repeated identical bond-range errors re-announce via clear-then-rAF`);
    assert.equal(pesErr.assertiveLog[0], pesErr.visible, `${label}: #pStatus assertive error matches visible text`);

    // Valid fast scan (H2, STO-3G, 3 points, VQE unchecked for speed).
    await page.evaluate(() => { window.__liveLog.polite = []; window.__liveLog.assertive = []; });
    await page.fill('#pR0', '0.5');
    await page.fill('#pR1', '1.5');
    await page.fill('#pN', '3');
    const vqeChecked = await page.isChecked('#pVQE');
    if (vqeChecked) await page.uncheck('#pVQE');
    await page.focus('#pRunBtn');
    await page.click('#pRunBtn');
    await page.waitForFunction(() => {
      const t = document.getElementById('pStatus').textContent;
      return t.includes('完成') || t.includes('Done');
    }, { timeout: 15000 });
    await page.waitForTimeout(200);

    const pesOk = await page.evaluate(() => ({
      activeId: document.activeElement?.id || null,
      visible: document.getElementById('pStatus').textContent.trim(),
      politeLog: window.__liveLog.polite.slice(),
      assertiveLog: window.__liveLog.assertive.slice(),
    }));
    assert.notEqual(pesOk.activeId, 'pStatus', `${label}: #pStatus does not steal focus after PES completion`);
    assert.ok(pesOk.politeLog.length >= 1, `${label}: PES scan commits polite announcements`);
    assert.equal(pesOk.politeLog[pesOk.politeLog.length - 1], pesOk.visible, `${label}: final polite PES announcement matches #pStatus`);
    assert.equal(pesOk.assertiveLog.length, 0, `${label}: valid PES scan produces no assertive announcements`);

    assert.deepEqual(errors, [], `${label}: zero page errors`);
    console.log(`PASS ${label}: qd="${qdOk.politeLog[0]}", pes="${pesOk.politeLog[pesOk.politeLog.length - 1]}"`);
  } finally {
    await ctx.close();
  }
}

async function verifyQchemPlay(browser, baseUrl, lang) {
  const route = lang === 'en' ? '/qchem/?lang=en#play-config' : '/qchem/#play-config';
  const label = `qchem/play (${lang})`;
  const { ctx, page, errors } = await openMonitoredPage(browser, baseUrl, route);
  try {
    await page.waitForSelector('.cfg-box', { timeout: 10000 });
    await page.waitForTimeout(350);
    await assertLiveRegionsAndSilentLoad(page, label, ['cfg-count']);

    // Click first .cfg-box -> updates #cfg-count and announces politely without moving focus.
    const box = page.locator('.cfg-box').first();
    await box.focus();
    await box.click();
    await page.waitForTimeout(150);

    const afterClick = await page.evaluate(() => ({
      focusedIsBox: document.activeElement?.classList.contains('cfg-box') || false,
      visible: document.getElementById('cfg-count').textContent.trim(),
      politeLog: window.__liveLog.polite.slice(),
      assertiveLog: window.__liveLog.assertive.slice(),
    }));
    assert.equal(afterClick.focusedIsBox, true, `${label}: focus stays on .cfg-box`);
    assert.equal(afterClick.politeLog.length, 1, `${label}: clicking .cfg-box commits one polite announcement`);
    assert.equal(afterClick.politeLog[0], afterClick.visible, `${label}: polite announcement matches #cfg-count`);
    assert.equal(afterClick.assertiveLog.length, 0, `${label}: no assertive announcement`);
    if (lang === 'en') {
      assert.doesNotMatch(afterClick.politeLog[0], /[一-龥]/, `${label}: English #cfg-count announcement has no Chinese`);
    }

    if (TAKE_SHOTS && lang === 'zh') {
      await page.screenshot({ path: '/tmp/a11y-qchem-play-status.png' });
    }

    // Clicking #cfg-new resets element without announcing #cfg-count.
    await page.evaluate(() => { window.__liveLog.polite = []; });
    await page.click('#cfg-new');
    await page.waitForTimeout(150);
    const afterNew = await page.evaluate(() => window.__liveLog.polite.slice());
    assert.equal(afterNew.length, 0, `${label}: #cfg-new skips #cfg-count announcement`);

    assert.deepEqual(errors, [], `${label}: zero page errors`);
    console.log(`PASS ${label}: "${afterClick.politeLog[0]}"`);
  } finally {
    await ctx.close();
  }
}

async function verifyCodeQuacc(browser, baseUrl, lang) {
  const route = lang === 'en' ? '/code/?lang=en#quacc' : '/code/#quacc';
  const label = `code/quacc (${lang})`;
  const { ctx, page, errors } = await openMonitoredPage(browser, baseUrl, route);
  try {
    await page.waitForSelector('#qc-list', { timeout: 10000 });
    await page.waitForTimeout(400);
    await assertLiveRegionsAndSilentLoad(page, label, ['qc-count']);

    // 1. Valid edit in #qc-list -> single debounced polite announcement, focus stays on #qc-list.
    await page.focus('#qc-list');
    await page.fill('#qc-list', 'CCO ethanol');
    await page.waitForTimeout(80);
    await page.fill('#qc-list', 'CCO ethanol\nO water');
    await page.waitForTimeout(500);

    const validRes = await page.evaluate(() => ({
      activeId: document.activeElement?.id || null,
      visible: document.getElementById('qc-count').textContent.trim(),
      politeLog: window.__liveLog.polite.slice(),
      assertiveLog: window.__liveLog.assertive.slice(),
    }));
    assert.equal(validRes.activeId, 'qc-list', `${label}: focus stays on #qc-list`);
    assert.equal(validRes.politeLog.length, 1, `${label}: rapid #qc-list edits coalesce into one polite announcement`);
    assert.equal(validRes.politeLog[0], validRes.visible, `${label}: polite announcement matches #qc-count`);
    assert.equal(validRes.assertiveLog.length, 0, `${label}: valid SMILES produces no assertive announcement`);
    if (lang === 'en') {
      assert.doesNotMatch(validRes.politeLog[0], /[一-龥]/, `${label}: English #qc-count announcement has no Chinese`);
    }

    // 2. Invalid SMILES in #qc-list -> assertive announcement, focus stays on #qc-list.
    await page.evaluate(() => { window.__liveLog.polite = []; window.__liveLog.assertive = []; });
    await page.fill('#qc-list', 'CCO ethanol\nNOT_A_SMILES!!!');
    await page.waitForTimeout(500);

    const badRes = await page.evaluate(() => ({
      activeId: document.activeElement?.id || null,
      visible: document.getElementById('qc-count').textContent.trim(),
      politeLog: window.__liveLog.polite.slice(),
      assertiveLog: window.__liveLog.assertive.slice(),
    }));
    assert.equal(badRes.activeId, 'qc-list', `${label}: focus stays on #qc-list on invalid SMILES`);
    assert.equal(badRes.assertiveLog.length, 1, `${label}: invalid SMILES commits assertive announcement`);
    assert.equal(badRes.assertiveLog[0], badRes.visible, `${label}: assertive announcement matches #qc-count`);
    assert.equal(badRes.politeLog.length, 0, `${label}: invalid SMILES does not also announce politely`);

    if (TAKE_SHOTS && lang === 'zh') {
      await page.screenshot({ path: '/tmp/a11y-code-quacc-status.png' });
    }

    assert.deepEqual(errors, [], `${label}: zero page errors`);
    console.log(`PASS ${label}: polite="${validRes.politeLog[0]}", assertive="${badRes.assertiveLog[0]}"`);
  } finally {
    await ctx.close();
  }
}

const { browser, server, baseUrl } = await startAudit();
try {
  for (const lang of ['zh', 'en']) {
    await verifyHub(browser, baseUrl, lang);
    await verifyQchemApp(browser, baseUrl, lang);
    await verifyQchemPlay(browser, baseUrl, lang);
    await verifyCodeQuacc(browser, baseUrl, lang);
  }
  console.log('ALL ROUTE STATUS ANNOUNCE CHECKS PASSED (ZH + EN)');
} finally {
  await browser.close();
  server.close();
}
