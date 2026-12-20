// Run with node tools/e2e/atlas-controls.mjs. The WebGL failure is intentional.
import assert from 'node:assert/strict';
import { startAudit } from './a11y-browser.mjs';

const { server, baseUrl, browser } = await startAudit();
try {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 320, height: 680 } });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort());
  await ctx.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...args) {
      return /webgl/i.test(type) ? null : original.call(this, type, ...args);
    };
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const go = path => page.goto(baseUrl + '/research-atlas/app/' + path, { waitUntil: 'domcontentloaded' });

  for (const region of ['na', 'cn']) {
    await go(region + '-quantum-chem-map/');
    const controls = page.locator('.ra-map-ctl');
    await controls.waitFor();
    const box = await controls.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 320, region + ' tools fit a 320px viewport');
    await page.focus('#map');
    await page.keyboard.press(']');
    const name = await page.textContent('#tip b');
    assert.ok(name && await page.isVisible('#tip'), 'keyboard focus shows professor name');
    await page.keyboard.press('Enter');
    assert.equal(await page.textContent('#card h2'), name);
    await page.waitForSelector('#card .paper');
    await page.keyboard.press('Escape');
    assert.ok(await page.isHidden('#card') && await page.isHidden('#tip'));
    await page.keyboard.press('=');
    assert.match(await controls.innerText(), /180%/);
    await page.keyboard.press('Home');
    console.log('PASS keyboard map, detail shards, zoom and mobile controls:', region);
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await go('compare/');
  const first = page.locator('.ra-nav-item').first();
  const key = await first.getAttribute('data-key');
  await first.locator('.ra-pill').press('Alt+ArrowRight');
  assert.equal(await page.locator('.ra-nav-item').nth(1).getAttribute('data-key'), key);
  assert.equal(await page.locator(':focus').getAttribute('data-key'), key, 'focus follows rerendered navigation item');
  await page.click('.ra-reorder-btn');
  await page.locator('.ra-nav-item').nth(1).locator('button[data-move="-1"]').click();
  assert.equal(await first.getAttribute('data-key'), key);
  assert.equal(await first.locator(':focus').getAttribute('data-move'), '1', 'focus lands on enabled move button');
  await page.click('.ra-pill[data-key="schools"]');
  const school = page.locator('.ra-sch li').first();
  const schoolKey = await school.getAttribute('data-key');
  await school.locator('a').press('Alt+ArrowDown');
  assert.equal(await page.locator('.ra-sch li:focus-within').getAttribute('data-key'), schoolKey);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator(':focus').getAttribute('data-key'), 'schools');
  console.log('PASS keyboard and pointer reorder with focus restoration');

  await go('schools/mit/');
  const list = page.locator('.ra-node-list select');
  await list.waitFor();
  const count = await list.locator('option').count();
  assert.ok(count > 0);
  const prof = await page.evaluate(() => graph.findNode((id, a) => a.kind === 'prof' && graphCtrl.nodeVisible.has(id)));
  await list.selectOption(prof);
  await list.press('Enter');
  await page.waitForSelector('#detail .kv');
  assert.equal(await page.textContent('#detail h2'), await list.locator('option:checked').textContent());
  await page.locator('#kindF input').first().uncheck();
  assert.ok(await list.locator('option').count() < count, 'fallback list tracks filters');
  await page.locator('#nets button:not(.on)').first().click();
  await page.waitForFunction(() => location.hash !== '#main' && document.querySelector('#loading').style.display === 'none');
  assert.equal(await list.count(), 1, 'switching networks leaves one list');
  assert.deepEqual(errors, []);
  console.log('PASS school list, details, filters and network switch without WebGL');
} finally {
  await browser.close();
  server.close();
}
