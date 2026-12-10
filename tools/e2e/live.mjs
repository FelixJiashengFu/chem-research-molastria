// Read-only checks against the live site and account service. Sends no mail and writes nothing.
//   node tools/e2e/live.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const SITE = 'https://molastria.com', API = 'https://api.molastria.com';
const REPO = 'FelixJiashengFu/chem-research-molastria';
const bust = `v=${Date.now()}`; // GitHub Pages lets browsers cache files for 10 minutes

const checks = [];
const check = (name, fn) => checks.push([name, fn]);

check('account service answers and guards its routes', async () => {
  assert.deepEqual(await (await fetch(`${API}/`)).json(), { ok: true, service: 'molastria-account' });
  assert.equal((await fetch(`${API}/me`)).status, 401);
  assert.equal((await fetch(`${API}/admin/cards`)).status, 401);
});

check('compute API for programs: open to any origin, described without a key, closed without one (open data API page documents it)', async () => {
  const elsewhere = { Origin: 'https://someone-elses-lab.example' };
  const root = await fetch(`${API}/v1`, { headers: elsewhere });
  const info = await root.json();
  assert.deepEqual([root.status, root.headers.get('access-control-allow-origin'), info.service, info.docs], [200, '*', 'molastria-compute', `${SITE}/api/#compute`]);
  assert.match(info.note.en, /RTX 2080.*best effort.*may be offline/);
  const pre = await fetch(`${API}/v1/jobs`, { method: 'OPTIONS', headers: { ...elsewhere, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization, content-type' } });
  assert.deepEqual([pre.status, pre.headers.get('access-control-allow-origin')], [204, '*']);
  for (const [method, path] of [['GET', '/v1/me'], ['GET', '/v1/models'], ['POST', '/v1/jobs'], ['GET', '/v1/jobs/0123456789abcdef']]) {
    const r = await fetch(API + path, { method, headers: elsewhere });
    assert.deepEqual([r.status, (await r.json()).error.code], [401, 'unauthorized'], `${method} ${path} without a key`);
  }
  assert.equal((await fetch(`${API}/keys`)).status, 401, 'keys are made by a signed-in account');
  const page = await (await fetch(`${SITE}/api/?v=${Date.now()}`)).text();
  assert.match(page, /id="compute"/);
  // Cloudflare refuses urllib's default user agent (403, seen 2026-11-09); the documented example sets its own, which must get through.
  const py = await fetch(`${API}/v1`, { headers: { 'User-Agent': 'my-script/1.0' } });
  assert.equal(py.status, 200, 'the user agent of the Python example is not blocked');
  assert.match(page.includes('compute.js') ? await (await fetch(`${SITE}/api/compute.js?v=${Date.now()}`)).text() : '', /"User-Agent": "my-script\/1\.0"/);
});

check('compute API: the uptime record is public, and the one-file Python client is served and not blocked', async () => {
  // Probed every 15 minutes by the account service's cron; this only reads the record.
  const res = await fetch(`${API}/v1/status`, { headers: { Origin: 'https://someone-elses-lab.example' } });
  const s = await res.json();
  assert.deepEqual([res.status, res.headers.get('access-control-allow-origin')], [200, '*']);
  assert.ok([true, false, null].includes(s.online), 'online is yes, no, or unknown');
  assert.deepEqual([s.uptime.window_days, s.uptime.every_minutes, s.uptime.days.length], [7, 15, 7]);
  assert.ok(s.uptime.days.every((d) => /^\d{4}-\d\d-\d\d$/.test(d.date) && (d.ratio === null || (d.ratio >= 0 && d.ratio <= 1))));
  assert.match(s.note.en, /RTX 2080.*best effort.*may be offline/);
  // The cron has run since the deployment if a probe is on record (the first one comes within 15 minutes).
  assert.ok(s.checked === null || Date.now() / 1000 - s.checked < 86400, 'the last probe is less than a day old');
  const client = await (await fetch(`${SITE}/api/v1/molastria.py?v=${Date.now()}`)).text();
  const agent = /^USER_AGENT = "(molastria-python\/)" \+ __version__$/m.exec(client)?.[1] + /^__version__ = "([\d.]+)"$/m.exec(client)?.[1];
  assert.match(agent, /^molastria-python\/\d+\.\d+\.\d+$/);
  assert.equal((await fetch(`${API}/v1/status`, { headers: { 'User-Agent': agent } })).status, 200, `Cloudflare lets ${agent} through`);
  const spec = await (await fetch(`${SITE}/api/v1/openapi.json?v=${Date.now()}`)).json();
  assert.ok(spec.paths['/v1/status'] && spec.paths['/v1/jobs'], 'openapi.json describes the compute API');
});

check('account service allows the site and the desktop app, and nobody else', async () => {
  const preflight = (origin) => fetch(`${API}/auth/start`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } });
  for (const origin of ['https://molastria.com', 'http://tauri.localhost', 'tauri://localhost']) {
    assert.equal((await preflight(origin)).headers.get('access-control-allow-origin'), origin);
  }
  assert.equal((await preflight('https://example.com')).status, 403);
});

check('desktop update feed matches the latest release', async () => {
  const latest = await (await fetch(`https://github.com/${REPO}/releases/latest/download/latest.json`)).json();
  const release = await (await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })).json();
  assert.equal(`desktop-v${latest.version}`, release.tag_name);
  for (const [platform, entry] of Object.entries(latest.platforms)) assert.ok(entry.signature && entry.url.includes(release.tag_name), `${platform} entry`);
  console.log(`     desktop ${latest.version}`);
});

check('weekly picks: the whole issue is public, the subscription state needs an account', async () => {
  const r = await fetch(`${API}/digest/preview`);
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.ok(Array.isArray(d.items));
  assert.ok(d.items.length === d.total && d.items.every((it) => it.title)); // content is free since 2026-11-08; before that the preview stopped at five
  assert.equal((await fetch(`${API}/digest/latest`)).status, 401);
  console.log(`     ${d.week || 'no issue yet'}, ${d.total} papers${d.items.some((it) => it.why_zh) ? ', comments public' : ''}`);
});

let browser;
async function page(path) {
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  p.errors = [];
  p.on('pageerror', (e) => p.errors.push(e.message));
  await p.goto(`${SITE}${path}${path.includes('?') ? '&' : '?'}${bust}`, { waitUntil: 'networkidle' });
  return p;
}

check('account page offers sign-in, and an invitation link opens VIP mode', async () => {
  const p = await page('/pro/account.html?card=VIP-TEST-TEST-TEST');
  assert.equal(await p.isVisible('#acct-login'), true);
  assert.equal(await p.isVisible('#card-field'), true);
  assert.deepEqual(p.errors, []);
});

check('PreprintRadar opens in its frame', async () => {
  const p = await page('/radar/');
  const f = p.frame({ url: /radar\/app/ });
  await f.waitForSelector('#nav a', { timeout: 20000 });
  assert.deepEqual(p.errors, []);
});

check('playground: the games load, and the calculator opens in its frame and computes a quantum dot', async () => {
  const p = await page('/qchem/'); // page() appends ?v=…, which would land inside a #hash
  await p.click('#play-tabs a[data-view=tunnel]');
  await p.waitForFunction(() => /透射率/.test(document.getElementById('tun-msg').textContent));
  await p.click('#play-tabs a[data-view=lab]');
  await p.waitForSelector('#qchem-frame[src]');
  const f = await (await p.$('#qchem-frame')).contentFrame();
  await f.click('#tabs button[data-v=qd]', { timeout: 20000 });
  await f.waitForFunction(() => /eV/.test(document.getElementById('qdCards')?.textContent || ''), null, { timeout: 20000 });
  assert.deepEqual(p.errors, []);
});

check('quantum algorithms: the page renders its demos and the Shor calculator', async () => {
  const p = await page('/quantum/algorithms/index.html');
  await p.waitForSelector('#qa-ledger-table tbody tr');
  assert.equal(await p.locator('#qa-panels .fm-panel').count(), 14);
  assert.ok(await p.locator('#qa-panels math').count() > 10, 'MathML formulas');
  assert.match(await p.locator('[data-shor-out]').innerText(), /21 = 3 × 7/);
  assert.deepEqual(p.errors, []);
});

check('search: a Chinese term finds English entries, and the pricing page loads', async () => {
  const p = await page('/index.html?q=' + encodeURIComponent('电解液'));
  await p.waitForSelector('.result-row');
  assert.deepEqual(p.errors, []);
  const pro = await page('/pro/index.html');
  assert.deepEqual(pro.errors, []);
});

check('Meta page: the UMA script builds once RDKit loads', async () => {
  const p = await page('/meta/');
  await p.waitForFunction(() => /C3H3FO3/.test(document.getElementById('u-check')?.textContent || ''), null, { timeout: 30000 });
  assert.ok((await p.textContent('#u-code')).includes('FAIRChemCalculator'));
  assert.deepEqual(p.errors, []);
});

check('scientific models page: 27 model cards and the price chart with its table', async () => {
  const p = await page('/scimodels/');
  await p.waitForSelector('.sm-card');
  assert.equal(await p.locator('.sm-card').count(), 27);
  const rows = await p.locator('.sm-row').count();
  assert.ok(rows >= 14 && rows === await p.locator('#sm-table tbody tr').count(), `${rows} chart rows`);
  assert.deepEqual(p.errors, []);
});

check('fundamental science page: pillars, MathML formulas, the three demos and the reference library', async () => {
  const p = await page('/fundamental-science/');
  await p.waitForSelector('.fs-pillar');
  assert.equal(await p.locator('.fs-pillar').count(), 5);
  assert.ok(await p.locator('math').count() >= 20, 'formulas render as MathML');
  assert.match(await p.textContent('#b-read'), /1\.0000 π/);
  assert.match(await p.textContent('#c-read'), /42 ps/);
  assert.equal(await p.locator('.fs-ref').count(), 36);
  assert.deepEqual(p.errors, []);
});

check('quantum biology page: seven directions, MathML formulas, the three demos and the reference library', async () => {
  const p = await page('/quantum/biology/');
  await p.waitForSelector('.fs-pillar');
  assert.equal(await p.locator('.fs-pillar').count(), 7);
  assert.ok(await p.locator('math').count() >= 10, 'formulas render as MathML');
  assert.match(await p.textContent('#e-read'), /99\.02 %/);
  assert.match(await p.textContent('#r-read'), /0\.4371/);
  assert.equal(await p.locator('.fs-ref').count(), 56);
  assert.deepEqual(p.errors, []);
});

check('installable web app: manifest and its icons, a CI-stamped sw.js, the offline page, the head tags', async () => {
  const get = (path) => fetch(`${SITE}/${path}${path.includes('?') ? '&' : '?'}${bust}`);
  const m = await (await get('manifest.webmanifest')).json();
  assert.equal(m.display, 'standalone');
  for (const i of [...m.icons, { src: 'assets/pwa/apple-touch-icon.png' }]) assert.equal((await get(i.src)).status, 200, i.src);
  const sw = await get('sw.js');
  assert.equal(sw.status, 200);
  const src = await sw.text();
  assert.match(src, /const KILL = false;/);
  assert.doesNotMatch(src, /const VERSION = 'dev'/, 'build-seo.ts stamps the version on deploy');
  const off = await get('offline.html');
  assert.equal(off.status, 200);
  assert.match(await off.text(), /noindex/);
  assert.match(await (await get('')).text(), /<link rel="manifest" href="manifest\.webmanifest">/);
});

check('catalogue page lists its sources, ChemRxiv among them', async () => {
  const p = await page('/hub/');
  await p.waitForSelector('#sourceCards .source-card');
  assert.ok((await p.$$eval('#sourceCards h3', (h) => h.map((x) => x.textContent))).some((t) => /ChemRxiv/.test(t)));
  assert.deepEqual(p.errors, []);
});

let failed = 0;
const executablePath = process.env.E2E_CHROME;
browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel: 'chrome' }), headless: true });
for (const [name, fn] of checks) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e.message).split('\n').slice(0, 6).join('\n     ')}`); }
}
await browser.close();
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
