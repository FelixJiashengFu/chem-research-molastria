// Run with node tools/e2e/affiliate-links.mjs. Use only synthetic links, even after approval.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PUBLIC, startAudit } from './a11y-browser.mjs';

const programs = [
  { path: '/paper/', id: 'paperpal', href: 'https://paperpal.com/?via=fixture' },
  { path: '/extract/', id: 'scispace', href: 'https://scispace.com/?via=fixture' },
  { path: '/programming/', id: 'datacamp', href: 'https://www.datacamp.com/?via=fixture' },
];
const source = readFileSync(join(PUBLIC, 'partners.js'), 'utf8');

function fixture(enabled) {
  let script = source;
  for (const { id, href } of programs) {
    const config = new RegExp(`(\\b${id}\\s*:\\s*)'[^']*'`, 'g');
    assert.equal(script.match(config)?.length, 1, `Expected one link setting for ${id}`);
    script = script.replace(config, `$1'${enabled ? href : ''}'`);
  }
  return script;
}

async function check({ browser, baseUrl }, { path, id, href }, lang, width, enabled, script) {
  const label = `${path} ${lang} ${width}px ${enabled ? 'enabled' : 'pending'}`;
  const ctx = await browser.newContext({
    viewport: { width, height: 850 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  try {
    let served = false;
    const requests = [];
    await ctx.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== baseUrl) {
        if (/(^|\.)(paperpal\.com|scispace\.com|datacamp\.com|pxf\.io|trackdesk\.com|impact\.com|impactradius\.com)$/i.test(url.hostname)) {
          requests.push(url.hostname);
        }
        return route.abort();
      }
      if (url.pathname !== '/partners.js') return route.continue();
      served = true;
      return route.fulfill({ contentType: 'application/javascript', body: script });
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    const res = await page.goto(`${baseUrl}${path}?lang=${lang}`, { waitUntil: 'load' });
    assert.equal(res.status(), 200, label);
    await page.waitForFunction(() => !document.documentElement.dataset.i18n);
    await page.evaluate(() => document.fonts.ready);
    assert.ok(served, `${label} did not load partners.js`);
    assert.equal(await page.locator('aside.partner-note').count(), Number(enabled), label);
    assert.equal(await page.locator('a[rel~="sponsored"]').count(), Number(enabled), label);
    if (enabled) {
      const note = page.locator(`aside.partner-note#${id}`);
      const link = note.locator('a[rel~="sponsored"]');
      await link.waitFor({ state: 'visible' });
      assert.match(await note.locator('.partner-label').innerText(), lang === 'zh' ? /推广链接/ : /affiliate link/i, label);
      assert.equal(await link.getAttribute('href'), href, label);
      assert.equal(await link.getAttribute('target'), '_blank', label);
      const rel = (await link.getAttribute('rel')).split(/\s+/);
      assert.ok(rel.includes('noopener') && rel.includes('noreferrer'), label);
      const disclosure = await link.evaluate((a) => {
        const ids = (a.getAttribute('aria-describedby') || '').split(/\s+/);
        return ids.map((id) => document.getElementById(id))
          .filter((el) => el && a.closest('aside').contains(el) && el.getClientRects().length)
          .map((el) => el.innerText).join(' ');
      });
      assert.match(disclosure, lang === 'zh' ? /佣金/ : /commission/i, label);
      if (lang === 'en') assert.doesNotMatch(await note.innerText(), /[\u4e00-\u9fff]/, label);
      await link.hover(); // Exercise hover without opening the destination.
      assert.ok(await note.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return el.scrollWidth <= el.clientWidth + 1 && rect.left >= -1 && rect.right <= innerWidth + 1;
      }), `${label} overflows the viewport`);
    }
    assert.deepEqual(requests, [], `${label} attempted a partner request`);
    assert.deepEqual(errors, [], `${label} raised a page error`);
    console.log('PASS', label);
  } finally {
    await ctx.close();
  }
}

const site = await startAudit();
try {
  for (const enabled of [false, true]) {
    const script = fixture(enabled);
    for (const lang of ['zh', 'en']) {
      for (const width of [360, 1280]) {
        await Promise.all(programs.map((program) => check(site, program, lang, width, enabled, script)));
      }
    }
  }
} finally {
  await site.browser.close();
  site.server.close();
}
