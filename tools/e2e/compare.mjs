// Browser-level checks for the lazy OpenChemIndex comparison and its local snapshot export.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startAudit } from './a11y-browser.mjs';

const { server, baseUrl, browser } = await startAudit();
try {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', colorScheme: 'dark', acceptDownloads: true });
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort());
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const base = baseUrl + '/open-chem-index/';
  await page.goto(base + '?q=pyscf&lang=en');
  const first = page.locator('.entry').first();
  const pick = first.locator('.pick');
  await pick.waitFor();
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(r => /compare\.(js|css)$/.test(r.name))), false);
  await pick.click();
  await page.locator('#compare').waitFor();
  assert.equal(await pick.getAttribute('aria-pressed'), 'true');
  await page.fill('#query', 'psi4');
  await first.locator('h3 a[href="https://github.com/psi4/psi4"]').waitFor();
  await pick.click();
  await page.goto(base + '?lang=en');
  await page.locator('#compare').waitFor();
  await page.route('**/shards/p-000.json', r => r.abort(), { times: 1 });
  await page.click('#next');
  await page.waitForSelector('#loading:not([hidden])');
  assert.equal(await page.isEnabled('#next'), true, 'failed page can be retried');
  assert.equal(await page.isDisabled('#previous'), true);
  await page.click('#next');
  await page.waitForURL(url => url.searchParams.get('page') === '2');
  await pick.click();
  await page.click('#compare');
  const dialog = page.locator('#oci-comparison[open]');
  await dialog.waitFor();
  assert.equal(await dialog.locator('tbody tr').count(), 3);
  assert.match(await dialog.innerText(), /License/);
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByText('Export CSV').click()]);
  const text = readFileSync(await download.path(), 'utf8');
  assert.ok(text.startsWith('\uFEFF"Project"'));
  assert.match(text, /https:\/\/github.com\/pyscf\/pyscf/);
  assert.match(text, /https:\/\/github.com\/psi4\/psi4/);
  assert.match(text, /"[a-f0-9]{40}"\r\n/);
  const cells = await page.evaluate(async () => {
    const { csvText, restoreList } = await import('./compare.js');
    const saved = JSON.parse(localStorage.getItem('molastria-oci-comparison-v1'));
    const entry = saved[0];
    return [
      csvText([['=1+1', 'a"b,c', '  @test', 'line\nbreak']]),
      restoreList('[damaged').size,
      restoreList(JSON.stringify([entry, entry, { ...entry, url: 'javascript:void(0)' }])).size,
    ];
  });
  assert.deepEqual(cells, ["\uFEFF\"'=1+1\",\"a\"\"b,c\",\"'  @test\",\"line\nbreak\"\r\n", 0, 1]);
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'compare');
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(base + '?lang=zh');
  await page.click('#compare');
  assert.match(await dialog.innerText(), /软件对比/);
  assert.equal(await dialog.locator('tbody tr').count(), 3);
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#oci-comparison tbody')).display === 'block');
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  for (let i = 0; i < 3; i++) await dialog.locator('tbody button').first().click();
  assert.ok(await page.isHidden('#compare'));
  assert.equal(await page.evaluate(() => document.activeElement.id), 'query');
  assert.deepEqual(errors, []);
  console.log('PASS comparison, lazy load, paging, persisted bilingual selection, safe CSV, keyboard and 320px layout');
} finally {
  await browser.close();
  server.close();
}
