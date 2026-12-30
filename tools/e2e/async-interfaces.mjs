// Focused browser checks for delayed network search and cancellable Workbench paths.
// Uses only the project loopback server. No remote provider, database or job is contacted.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startAudit } from './a11y-browser.mjs';

const { browser, server, baseUrl } = await startAudit();
const problems = [];
async function pageFor(width = 1180) {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width, height: 860 } });
  await ctx.route('**/*', (route) => route.request().url().startsWith(baseUrl + '/') ? route.continue() : route.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.setDefaultTimeout(20000);
  return page;
}

async function network() {
  const p = await pageFor(390);
  let release;
  const hold = new Promise((resolve) => { release = resolve; });
  const calls = [];
  await p.route('**/net/miss', (route) => {
    calls.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true }, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await p.route('**/merged-data.js', async (route) => { await hold; await route.continue(); });
  const loading = p.waitForRequest('**/merged-data.js');
  await p.goto(baseUrl + '/hub/network.html?lang=en&q=Shermo', { waitUntil: 'domcontentloaded' });
  await loading;
  assert.equal(await p.inputValue('#netQ'), 'Shermo');
  assert.ok(await p.locator('#presetChips [data-q=ORCA]').isVisible());
  assert.ok(await p.locator('#netRetry').isHidden());
  assert.ok(await p.locator('#netMore').isHidden());
  assert.equal(await p.evaluate(() => !!window.MolAstriaNetView), false);
  await p.fill('#netQ', 'draftcatalogword');
  release();
  await p.waitForFunction(() => window.MolAstriaNetView?.current().q === 'draftcatalogword');
  await p.locator('#dbDirectory .db-group').first().waitFor({ state: 'attached' });
  assert.equal(new URL(p.url()).searchParams.get('q'), 'Shermo');
  assert.ok(!((await p.title()).includes('draftcatalogword')));
  assert.doesNotMatch(await p.textContent('#missList'), /draftcatalogword/);
  assert.deepEqual(calls, []);
  await p.press('#netQ', 'Enter');
  await p.waitForURL(/q=draftcatalogword/);
  await p.waitForFunction(() => document.querySelector('#missList').textContent.includes('draftcatalogword'));
  await p.goBack({ waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.MolAstriaNetView?.current().center?.name === 'Shermo');
  await p.context().close();

  const other = await pageFor();
  let attempts = 0;
  await other.route('**/merged-data.js', (route) => ++attempts === 1 ? route.abort() : route.continue());
  await other.goto(baseUrl + '/hub/network.html?lang=en', { waitUntil: 'domcontentloaded' });
  await other.locator('#netRetry').waitFor();
  assert.match(await other.textContent('#netFocus'), /Could not load/);
  await other.click('#presetChips [data-q=ORCA]');
  await other.click('#netRetry');
  await other.waitForFunction(() => window.MolAstriaNetView?.current().center?.name === 'ORCA');
  assert.equal(attempts, 2);
  assert.ok(await other.isHidden('#netRetry'));
  await other.context().close();

  const empty = await pageFor();
  await empty.goto(baseUrl + '/hub/network.html?lang=en&q=xyznonexistentterm999', { waitUntil: 'domcontentloaded' });
  await empty.waitForFunction(() => window.MolAstriaNetView?.current().q === 'xyznonexistentterm999');
  await empty.evaluate(() => window.ChemI18n?.ready);
  assert.equal((await empty.textContent('#netRelated')).trim(), '');
  const emptyText = await empty.textContent('#netResults');
  assert.match(emptyText, /No matching entries/i);
  assert.doesNotMatch(emptyText, /related concept above/i);
  const resetBtn = empty.locator('#netResults [data-net-reset]');
  assert.ok(await resetBtn.isVisible());
  await resetBtn.click();
  await empty.waitForFunction(() => window.MolAstriaNetView?.current().mode === 'overview');
  const resetUrl = new URL(empty.url());
  assert.equal(resetUrl.pathname, '/hub/network.html');
  assert.equal(resetUrl.searchParams.get('q'), null);
  assert.equal(await empty.inputValue('#netQ'), '');
  assert.equal(await empty.locator('[data-net-reset]').count(), 0);
  await empty.context().close();
  console.log('PASS network shell, private preview, explicit submit, history, retry and empty-state reset');
}

async function setEndpoints(p, reverse = false) {
  await p.evaluate((reverse) => {
    const a = [{ el: 'N', x: 0, y: 0, z: .38 }, { el: 'H', x: .94, y: 0, z: .03 },
      { el: 'H', x: -.47, y: .814, z: .03 }, { el: 'H', x: -.47, y: -.814, z: .03 }];
    const b = a.map((x) => ({ ...x, z: -x.z }));
    window.MolAstriaWorkbench.setFrames([{ atoms: a }, { atoms: reverse ? b.reverse() : b }], { name: 'NH3' });
  }, reverse);
  await p.selectOption('#wb-p-path select[aria-label="Product structure"]', 'f1');
}

async function workbench() {
  const p = await pageFor();
  const workers = [];
  p.on('worker', (w) => workers.push(w.url()));
  await p.goto(baseUrl + '/workbench/index.html?lang=en#path', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => !!window.MolAstriaWorkbench);
  const tab = p.locator('#wb-p-path');
  const build = tab.locator('[data-idpp=build]'), stop = tab.locator('[data-idpp=stop]');
  await setEndpoints(p, true);
  await tab.getByRole('button', { name: 'Check the two ends' }).click();
  await tab.getByRole('button', { name: 'Reorder the product' }).click();
  assert.equal(await tab.locator('select[aria-label="Product structure"]').inputValue(), 'file');
  await tab.getByLabel('Intermediate images').fill('7');
  await build.click();
  await tab.locator('[data-idpp=downloads] button').first().waitFor();
  assert.ok(workers.some((url) => url.endsWith('/wb-worker.js')));
  assert.ok(await stop.isDisabled());
  assert.match(await tab.locator('[data-idpp=status]').textContent(), /Converged/);
  assert.equal(await tab.locator('select[aria-label="Product structure"]').inputValue(), 'f8');
  assert.equal(await tab.getByLabel('NEB images').inputValue(), '7');
  for (const [name, ext] of [[/multi-frame XYZ/, '.xyz'], [/ORCA \.allxyz/, '.allxyz']]) {
    const [download] = await Promise.all([p.waitForEvent('download'), tab.getByRole('button', { name }).click()]);
    assert.ok(download.suggestedFilename().endsWith(ext));
    const contents = readFileSync(await download.path(), 'utf8');
    assert.equal(contents.match(/^\s*4\s*$/gm).length, 9);
    assert.doesNotMatch(contents, /NaN|Infinity/);
  }
  await tab.locator('select:has(option[value=neb])').selectOption('neb');
  const write = tab.getByRole('button', { name: 'Write inputs' });
  await write.click();
  assert.match(await tab.innerText(), /Restart_ALLXYZFile/);
  await tab.getByLabel('NEB images').fill('6');
  await write.click();
  assert.doesNotMatch(await tab.innerText(), /Restart_ALLXYZFile/);
  await p.evaluate(() => window.MolAstriaWorkbench.setFrames([{ atoms: [{ el: 'He', x: 0, y: 0, z: 0 }] }], { name: 'helium' }));
  assert.equal(await tab.locator('[data-idpp=downloads] button').count(), 0);
  await p.context().close();
  console.log('PASS IDPP worker, reorder, downloads, matching NEB restart and invalidation');
}

async function jobs() {
  // Hold both jobs until the test explicitly delivers their messages.
  const p = await pageFor();
  await p.addInitScript(() => {
    window.queue = [];
    const Native = window.Worker;
    window.Worker = class {
      constructor(url, ...rest) {
        if (!String(url).endsWith('wb-worker.js')) return new Native(url, ...rest);
      }
      postMessage(msg) { window.queue.push({ worker: this, msg }); }
      terminate() { this.stopped = true; }
    };
  });
  await p.goto(baseUrl + '/workbench/index.html?lang=en#path', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => !!window.MolAstriaWorkbench);
  await setEndpoints(p);
  const state = await p.evaluate(async () => {
    const ctx = window.MolAstriaWorkbench;
    const btn = (s) => document.querySelector('[data-idpp=' + s + ']');
    const grid = ctx.runJob({ job: 'density' }).then(() => 'done', (e) => e.message);
    const [other] = window.queue;
    btn('stop').click();
    btn('build').click();
    const first = window.queue.at(-1);
    btn('build').click();
    const second = window.queue.at(-1);
    btn('stop').click();
    const stopped = btn('status').textContent;
    btn('build').click();
    const last = window.queue.at(-1);
    ctx.setFrames([{ atoms: [{ el: 'He', x: 0, y: 0, z: 0 }] }], { name: 'fresh' });
    for (const task of [first, second, last]) {
      const { worker, msg } = task;
      if (msg.job !== 'idpp') throw Error('Expected a pending IDPP task');
      const r = ctx.WB.idpp(msg.A, msg.B, { images: msg.images });
      worker.onmessage?.({ data: { type: 'done', id: msg.id, ...r } });
    }
    other.worker.onmessage?.({ data: { type: 'done', id: other.msg.id } });
    const gridResult = await grid;
    await Promise.resolve();
    return { cancelled: [first, second, last].every((t) => t.worker.stopped), stopped,
      gridResult, frames: ctx.S.frames.length, name: ctx.S.name, enabled: !btn('stop').disabled,
      downloads: btn('downloads').children.length };
  });
  assert.deepEqual(state, { cancelled: true, stopped: 'Stopped.', gridResult: 'done', frames: 1, name: 'fresh', enabled: false, downloads: 0 });
  await p.context().close();

  const local = await pageFor(390);
  await local.addInitScript(() => {
    window.Worker = class { constructor() { throw new Error('worker blocked in test'); } };
  });
  await local.goto(baseUrl + '/workbench/index.html?lang=en#path', { waitUntil: 'domcontentloaded' });
  await local.waitForFunction(() => !!window.MolAstriaWorkbench);
  await setEndpoints(local);
  await local.click('[data-idpp=build]');
  await local.locator('[data-idpp=downloads] button').first().waitFor();
  assert.match(await local.textContent('[data-idpp=status]'), /Converged/);
  assert.ok(await local.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await local.context().close();
  console.log('PASS isolated worker cancellation, stale message guard and local fallback');
}

try {
  await network();
  await workbench();
  await jobs();
  assert.deepEqual(problems, []);
} finally {
  await browser.close();
  server.close();
}
