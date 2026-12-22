// Run the generated, CSP-protected calculator directly from disk with the browser offline.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startAudit, ROOT } from './a11y-browser.mjs';
import { packConformers } from '../pack-conformers.mjs';

const { server, browser } = await startAudit();
const dir = mkdtempSync(join(tmpdir(), 'molastria-conformers-'));
try {
  const file = join(dir, 'conformers.html');
  writeFileSync(file, packConformers());
  const url = pathToFileURL(file).href;
  for (const width of [1280, 320]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, offline: true, colorScheme: 'light' });
    const p = await ctx.newPage();
    const errors = [], external = [];
    p.setDefaultTimeout(10000);
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('request', (r) => { if (r.url() !== url) external.push(r.url()); });
    await p.goto(url);
    const status = p.locator('.ens-status');
    assert.match(await status.innerText(), /60\.39%/);
    const notice = await p.locator('footer pre').textContent();
    assert.match(notice, /Jiasheng Fu/);
    assert.match(notice, /Robert Paton/);
    await p.check('[data-opt=spc]');
    await p.click('#language');
    await p.click('#theme');
    assert.match(await status.innerText(), /Single points.*67\.15%/);
    assert.equal(await p.evaluate(() => getComputedStyle(document.documentElement).colorScheme), 'dark');
    const fixtures = ['xtb-anti-hess.xyz', 'xtb-gauche-hess.out', 'xtb-anti-hess.out', 'xtb-gauche-hess.xyz'];
    await p.setInputFiles('#ensemble input[type=file]', fixtures.map((f) => join(ROOT, 'tools/thermo-fixtures', f)));
    await p.locator('.ens-results tbody').waitFor();
    assert.match(await status.innerText(), /75\.31%/);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    await ctx.close();
    console.log('PASS offline calculator', width);
  }
} finally {
  await browser.close();
  server.close();
  rmSync(dir, { recursive: true, force: true });
}
