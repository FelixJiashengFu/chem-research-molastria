// End-to-end checks in headless Chrome against local servers: the real pages and the real account worker,
// with Stripe, mail and DeepSeek faked (tools/account-local.ts), so this is free and sends nothing.
//   npm ci --prefix tools/e2e       once
//   node tools/e2e/run.mjs          all checks, with the same isolated services as the six CI shards
//   E2E_SHARD=1/6 node tools/e2e/run.mjs  first of six disjoint CI shards
//   node tools/e2e/run.mjs vip      only checks whose name contains "vip"
//   node tools/e2e/run.mjs --net    also run a real PreprintRadar search (calls Crossref and DataCite)
//   E2E_CHROME=/usr/bin/chromium node tools/e2e/run.mjs   use an alternate Chromium binary
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { startServers } from './test-servers.mjs';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
let SITE, API;
const args = process.argv.slice(2);
const NET = args.includes('--net');
const shard = /^(\d+)\/(\d+)$/.exec(process.env.E2E_SHARD ?? '1/1');
if (!shard || +shard[1] < 1 || +shard[1] > +shard[2]) throw new Error('Expected E2E_SHARD=i/n with 1 <= i <= n');
const only = args.filter((a) => !a.startsWith('--')).map((a) => a.toLowerCase());
const HAN = /[㐀-鿿]/;

// ── local servers ───────────────────────────────────────────────────────
// Optional: E2E_UMA_PYTHON=<python with the uma-server dependencies> puts the real tools/uma-server/server.py --fake
// behind the account worker instead of account-local.ts's built-in stand-in (no model weights, toy numbers). A one-time
// key goes to both sides; secret.local is not read. The models checks then test shapes instead of the stand-in's numbers.
const UMA_PY = process.env.E2E_UMA_PYTHON;
const REAL = !!UMA_PY;
const V = (standIn, real) => (REAL ? real : standIn);

// ── browser helpers ─────────────────────────────────────────────────────
let browser;
async function open({ init, initArg, openalex429 = false, ...options } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'light', ...options });
  await ctx.route('**/pay/config.js', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()).replace(/accountApi: '[^']*'/, `accountApi: '${API}'`) });
  });
  // 联网搜索 (websearch/web.js) asks these from the browser: answer with small fakes so checks stay offline and free.
  await ctx.route(/^https:\/\/(api\.openalex\.org|api\.crossref\.org|(en|zh)\.wikipedia\.org\/w\/api\.php|pubchem\.ncbi\.nlm\.nih\.gov\/rest|api\.github\.com\/search|openlibrary\.org\/api\/books)/, (route) => route.fulfill(fakeWeb(route.request().url(), openalex429)));
  await ctx.route(/^https:\/\/unpkg\.com\//, (route) => route.abort()); // the stand-in host of viewer/cdn-load.js: a check decides by itself what the first one answers
  if (init) await ctx.addInitScript(init, initArg);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  return page;
}
/** Fake answers for the web search sources; ?fail=… in the page's query is not visible here, so failures are set per test. */
const webFakes = { calls: [] };
function fakeWeb(url, openalex429) {
  webFakes.calls.push(url);
  const json = (body, status = 200) => ({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
  const q = decodeURIComponent((url.match(/(?:search|query|srsearch|gsrsearch|q)=([^&]*)/) || [])[1] || '').replace(/\+/g, ' ');
  if (url.includes('openalex')) return openalex429 ? json({ error: 'Rate limit exceeded' }, 429) : json({ results: [{ id: 'https://openalex.org/W1', doi: 'https://doi.org/10.9999/fake.1', display_name: `A review of ${q}`, publication_year: 2024, cited_by_count: 321, primary_location: { source: { display_name: 'Fake Journal of Chemistry' } } }] });
  if (url.includes('crossref')) return json({ message: { items: [{ DOI: '10.9999/cross.1', title: [`${q} in practice`], 'container-title': ['Crossref Letters'], issued: { 'date-parts': [[2023]] }, 'is-referenced-by-count': 12 }] } });
  if (url.includes('zh.wikipedia')) return json({ query: { pages: [{ title: '乙酰水杨酸', index: 1, extract: '乙酰水杨酸，俗称阿司匹林，是一种药物。', langlinks: [{ lang: 'en', title: 'Aspirin' }] }] } });
  if (url.includes('wikipedia')) return json({ query: { pages: [{ title: q.replace(/^./, (c) => c.toUpperCase()), index: 1, extract: `${q} is a fake article.` }] } });
  if (url.includes('pubchem')) return /aspirin/i.test(url) ? json({ PropertyTable: { Properties: [{ CID: 2244, Title: 'Aspirin', MolecularFormula: 'C9H8O4', MolecularWeight: '180.16' }] } }) : json({ Fault: { Code: 'PUGREST.NotFound' } }, 404);
  if (url.includes('openlibrary')) return /9780486691862/.test(url) ? json({ 'ISBN:9780486691862': { title: 'Modern quantum chemistry', authors: [{ name: 'Attila Szabo' }, { name: 'Neil S. Ostlund' }], publishers: [{ name: 'Dover Publications' }], publish_date: '1996' } }) : json({});
  if (url.includes('github')) return json({ items: [{ full_name: 'pyscf/pyscf', html_url: 'https://github.com/pyscf/pyscf', description: `Python-based ${q}`, stargazers_count: 1500, language: 'Python' }] });
  return json({}, 404);
}
const go = (p, path) => p.goto(SITE + path, { waitUntil: 'networkidle' });
const text = (p, sel) => p.textContent(sel);
// A demo starts when it comes near the screen (public/shared-reader.js). Printing starts them all, which is what a check of every demo needs.
const startDemos = (p) => p.evaluate(() => { dispatchEvent(new Event('beforeprint')); });
/** True once every canvas under `scope` has ink on it; throws with the blank ones named when that has not happened after 10 s. */
const allPainted = async (p, scope = '#chm-panel') => {
  await startDemos(p);
  const blank = () => p.evaluate((sel) => [...document.querySelectorAll(`${sel} canvas`)].filter((c) => { const d = c.width && c.height ? c.getContext('2d').getImageData(0, 0, c.width, c.height).data : []; for (let i = 3; i < d.length; i += 4) if (d[i]) return false; return true; }).map((c) => `${c.closest('[data-demo]')?.dataset.demo || c.closest('[id]')?.id} (${c.width}×${c.height})`), scope);
  let left = await blank();
  for (let i = 0; left.length && i < 40; i++) { await p.waitForTimeout(250); left = await blank(); }
  if (left.length) throw new Error(`blank canvas in ${left.join(', ')}`);
  return true;
};
// Counts are read from the data the pages are drawn from: a new paper, story or milestone is content, not a broken layout.
const pageData = (...files) => { const w = {}; for (const f of files) new Function('window', readFileSync(join(ROOT, 'public', f), 'utf8'))(w); return w; };
const refsOf = (dir) => ['refs.json', 'refs-c.json'].map((f) => join(ROOT, 'tools', dir, f)).filter(existsSync).reduce((n, f) => n + JSON.parse(readFileSync(f, 'utf8')).length, 0);
const finish = async (p) => { assert.deepEqual(p.errors, [], 'page errors'); await p.context().close(); };
async function ensureMega(p) {
  if (await p.locator('.cr-mega a[data-id]').count()) return;
  await p.evaluate(() => (document.querySelector('.cr-grp-btn') || document.querySelector('.cr-menu-btn'))?.click());
  await p.waitForSelector('#cr-mega:not([hidden]) a.cr-item[data-id]');
  await p.keyboard.press('Escape');
  await p.waitForSelector('#cr-mega', { state: 'hidden' });
}

/** Signs in on the account page with an emailed code; the local server hands the code to the page. */
async function signIn(p, email) {
  await p.fill('#login-email', email);
  await p.click('#login-btn');
  await p.waitForFunction(() => document.getElementById('login-code').value.length === 6, null, { timeout: 10000 });
  await p.click('#login-btn');
  await p.waitForSelector('#acct-main:not([hidden])');
}

// ── checks ──────────────────────────────────────────────────────────────
const checks = [];
const check = (name, fn) => checks.push([name, fn]);

check('every main page loads without script errors', async () => {
  for (const path of ['/index.html', '/atlas/index.html', '/manual/index.html', '/ai-math/index.html', '/nequip/index.html', '/reaction/index.html', '/macro/index.html', '/optics/index.html', '/quasiparticles/index.html', '/quasiparticles/phonons/index.html', '/group-theory/index.html', '/md/index.html', '/tensor/index.html', '/photochem/index.html', '/em/index.html', '/chem-ml/index.html', '/world-models/index.html', '/protein-design/index.html', '/catalysts/index.html', '/dft/index.html', '/dft/history/index.html', '/journals/index.html', '/scimodels/index.html', '/videos/index.html', '/hub/index.html', '/hub/network.html', '/lab/index.html', '/meta/index.html', '/models/index.html', '/train/index.html', '/pro/index.html', '/pro/account.html', '/download/index.html', '/about/index.html', '/api/index.html', '/review/index.html', '/code/index.html', '/extract/index.html', '/workbench/index.html', '/paper/index.html', '/nmr/walkthrough/index.html', '/particles/index.html', '/radar/index.html', '/research-atlas/index.html', '/qchem/index.html', '/digest/index.html', '/learn/index.html', '/open-models/index.html', '/open-models/deepmind/index.html', '/programming/index.html', '/vision/index.html', '/chat/index.html', '/pet/index.html', '/shelf/index.html']) {
    const p = await open();
    await go(p, path);
    assert.deepEqual(p.errors, [], `errors on ${path}`);
    await p.context().close();
  }
});
check('route resilience: deep 404 returns to the same site, and narrow headers fit both languages', async () => {
  for (const colorScheme of ['light', 'dark']) {
    const p = await open({ viewport: { width: 320, height: 740 }, colorScheme, reducedMotion: 'reduce' });
    for (const width of [320, 360]) {
      await p.setViewportSize({ width, height: 740 });
      for (const lang of ['zh', 'en']) {
        const response = await go(p, `/missing/deep/link?lang=${lang}`);
        assert.equal(response.status(), 404);
        const toc = p.locator('main .rs-types a[href="/manual/"]');
        assert.equal(new URL(await toc.evaluate((a) => a.href)).origin, SITE);
        await toc.click();
        await p.waitForURL(`${SITE}/manual/`);
        await p.waitForSelector('#guide-article h1');
        assert.equal(await p.getAttribute('html', 'lang'), lang === 'en' ? 'en' : 'zh-CN');
        const layout = await p.evaluate(() => ({ width: document.documentElement.scrollWidth, account: document.querySelector('#cr-acct').getBoundingClientRect().right }));
        assert.ok(layout.width <= width && layout.account <= width, `${width}px ${lang} ${colorScheme}: ${JSON.stringify(layout)}`);
      }
    }
    await finish(p);
  }
});

check('RDKit runs offline from both the extracted lab and the single-file edition', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'molastria-disk-lab-'));
  const ctx = await browser.newContext({ offline: true, reducedMotion: 'reduce' });
  const networkRDKit = [];
  const rdkitRequests = [];
  ctx.on('request', req => {
    if (/RDKit_minimal/.test(req.url())) rdkitRequests.push(req.url());
    if (/^https?:.*RDKit_minimal/.test(req.url())) networkRDKit.push(req.url());
  });
  async function verify(scope) {
    await scope.locator('#bench-status .pill').first().waitFor();
    assert.deepEqual(rdkitRequests, []);
    assert.equal(await scope.locator('#bench-status .rdkit-ok').count(), 0);
    await scope.locator('[data-tab="filter"]').click();
    const pill = scope.locator('#bench-status .rdkit-ok');
    await pill.waitFor();
    const result = await pill.evaluate(async () => {
      const rdkit = await window.ChemLab.loadRDKit();
      const mol = rdkit.get_mol('CCO');
      try { return [window.ChemLab.rdkitSource(), mol.get_smiles()]; }
      finally { mol.delete(); }
    });
    assert.deepEqual(result, ['local', 'CCO']);
  }
  try {
    const p = await ctx.newPage();
    await p.goto(pathToFileURL(join(ROOT, 'public/lab/index.html')).href);
    await verify(p);
    const out = join(dir, 'lab.html');
    const build = spawnSync('deno', ['run', '--allow-read', '--allow-write', 'tools/bundle-single.ts', out], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(build.status, 0, build.stderr || build.error?.message);
    rdkitRequests.length = 0;
    const p2 = await ctx.newPage();
    await p2.goto(pathToFileURL(out).href + '#page=lab');
    await verify(p2.frameLocator('#site'));
    assert.deepEqual(networkRDKit, []);
  } finally {
    await ctx.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

check('route resilience: single-file edition opens bundled directory links and sends the Model API link online', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'molastria-single-'));
  const out = join(dir, 'site.html');
  try {
    const build = spawnSync('deno', ['run', '--allow-read', '--allow-write', 'tools/bundle-single.ts', out], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(build.status, 0, build.stderr || build.error?.message);
    const p = await open({ reducedMotion: 'reduce' });
    await p.context().route(`${SITE}/single-file-test.html`, (route) => route.fulfill({ path: out, contentType: 'text/html' }));
    await p.context().route('https://molastria.com/models/index.html', (route) => route.fulfill({ body: 'Model API online' }));
    await go(p, '/single-file-test.html#page=constructor');
    const f = p.frameLocator('#site');
    await f.locator('.cr-header').waitFor();
    await f.locator('.cr-brand').evaluate((brand) => {
      brand.setAttribute('href', 'manual/?q=$&#p11c-cat17');
      brand.click();
    });
    await p.waitForURL(/#page=manual&/);
    await f.locator('#guide-article h1').waitFor();
    assert.match(await f.locator('#guide-article h1').textContent(), /多模态/);
    const [online] = await Promise.all([
      p.waitForEvent('popup'),
      f.locator('#guide-article a[href="../models/index.html"]').first().click(),
    ]);
    await online.waitForURL('https://molastria.com/models/index.html');
    const shared = new URLSearchParams({ page: 'manual', query: '?lang=en', anchor: '#p11c-cat17' });
    await go(p, `/single-file-test.html#${shared}`);
    await f.locator('html[lang=en] #guide-article h1').waitFor();
    await f.locator('#cr-lang').click();
    await f.locator('html[lang=zh-CN] #guide-article h1').waitFor();
    assert.equal(new URLSearchParams(new URL(p.url()).hash.slice(1)).get('anchor'), '#p11c-cat17');
    const network = new URLSearchParams({ page: 'network', query: '?q=Shermo' });
    await p.goto(`${SITE}/single-file-test.html#${network}`, { waitUntil: 'domcontentloaded' });
    await f.locator('#resultTitle').filter({ hasText: 'Shermo' }).waitFor();
    await f.locator('#presetChips [data-q="ORCA"]').click();
    await f.locator('#resultTitle').filter({ hasText: 'ORCA' }).waitFor();
    await p.waitForURL(/query=%3Fq%3DORCA/);
    await p.goBack({ waitUntil: 'domcontentloaded' });
    await f.locator('#resultTitle').filter({ hasText: 'Shermo' }).waitFor();
    assert.equal(new URLSearchParams(new URL(p.url()).hash.slice(1)).get('query'), '?q=Shermo');
    await finish(p);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

check('home page: English title, bilingual description, and square icons Google can use (48 px multiples)', async () => {
  const p = await open();
  await go(p, '/index.html');
  const head = await p.evaluate(() => ({
    title: document.querySelector('title').textContent,
    desc: document.querySelector('meta[name=description]').content,
    icons: [...document.querySelectorAll('link[rel=icon]')].map((l) => ({ href: l.href, sizes: l.getAttribute('sizes') })),
  }));
  assert.match(head.title, /^MolAstria · [A-Za-z &]+$/);
  assert.match(head.desc, /[A-Za-z]{4}/); assert.match(head.desc, HAN);
  for (const href of [...head.icons.map((i) => i.href), `${SITE}/favicon.ico`]) {
    const res = await p.request.get(href);
    assert.equal(res.status(), 200, href);
    if (!href.endsWith('.png')) continue;
    const size = await p.evaluate(async (u) => { const img = new Image(); img.src = u; await img.decode(); return [img.naturalWidth, img.naturalHeight]; }, href);
    assert.equal(size[0] % 48, 0, `${href} is a multiple of 48 px`);
    assert.equal(`${size[0]}x${size[1]}`, head.icons.find((i) => i.href === href).sizes, `${href} sizes attribute`);
  }
  await p.context().close();
});

check('home contents: every header section is listed with its description and sub-pages, in both languages, and every link resolves', async () => {
  const p = await open();
  await go(p, '/index.html');
  const nav = await p.evaluate(() => window.MolAstriaNav.groups.map((g) => ({ id: g.id, items: g.items.map((x) => ({ id: x.id, path: x.path, subs: x.subs.length })) })));
  const listed = await p.$$eval('#ct-groups .ct-group', (gs) => gs.map((g) => [...g.querySelectorAll('.ct-item')].map((a) => ({ id: a.dataset.id, path: a.getAttribute('href'), desc: a.querySelector('span').textContent.trim(), subs: a.parentElement.querySelectorAll('.ct-subs a').length }))));
  assert.equal(listed.length, nav.length);
  const all = nav.flatMap((g) => g.items);
  assert.ok(all.length >= 50, `${all.length} sections`);
  assert.deepEqual(listed.flat().map((x) => [x.id, x.path, x.subs]), all.map((x) => [x.id, x.path, x.subs]));
  for (const x of listed.flat()) assert.ok(x.desc.length > 4, `${x.id} has a description`);
  assert.match(await text(p, '#ct-count'), new RegExp(`${all.length} 个栏目`));
  assert.equal(await p.getAttribute('.site-links a[href="#contents"]', 'href'), '#contents');
  // Every section and sub-page link points at a page that exists.
  const hrefs = [...new Set(await p.$$eval('#ct-groups a', (as) => as.map((a) => a.href.split('#')[0])))];
  for (const href of hrefs) assert.equal((await p.request.get(href)).status(), 200, href);
  await p.context().close();

  const en = await open({ colorScheme: 'dark', viewport: { width: 390, height: 844 } });
  await go(en, '/index.html?lang=en');
  assert.equal(await en.evaluate(() => new URLSearchParams(location.search).get('lang')), 'en', 'lang=en preserved on home');
  assert.match(await text(en, '#ct-count'), new RegExp(`^${all.length} sections in ${nav.length} groups`));
  const names = await en.$$eval('#ct-groups .ct-item b', (bs) => bs.map((b) => b.textContent));
  assert.equal(names.length, all.length);
  for (const n of names) assert.doesNotMatch(n, HAN, n);
  assert.equal(await text(en, '#cite-results .cite-l'), 'Cite these results');
  assert.equal(await en.getAttribute('#cite-results', 'aria-label'), 'Cite these results');
  const saveLabelsHome = await en.$$eval('#results button.save', (bs) => bs.map((b) => b.getAttribute('aria-label') || ''));
  assert.ok(saveLabelsHome.length > 0, 'home catalog renders save buttons');
  for (const lbl of saveLabelsHome) assert.match(lbl, /^(Save|Remove from saved) /, lbl);
  assert.ok(await en.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');

  await go(en, '/index.html?lang=en&q=DFT');
  assert.equal(await en.evaluate(() => new URLSearchParams(location.search).get('lang')), 'en', 'lang=en preserved with q=DFT');
  assert.equal(await en.evaluate(() => new URLSearchParams(location.search).get('q')), 'DFT', 'q=DFT preserved');
  assert.equal(await text(en, '#cite-results .cite-l'), 'Cite these results');
  assert.equal(await en.getAttribute('#cite-results', 'aria-label'), 'Cite these results');
  const saveLabelsDft = await en.$$eval('#results button.save', (bs) => bs.map((b) => b.getAttribute('aria-label') || ''));
  assert.ok(saveLabelsDft.length > 0, 'DFT search renders save buttons');
  for (const lbl of saveLabelsDft) assert.match(lbl, /^(Save|Remove from saved) /, lbl);
  await en.click('#results button.save');
  assert.match(await en.getAttribute('#results button.save', 'aria-label'), /^Remove from saved /);
  await en.click('#results button.save');
  assert.match(await en.getAttribute('#results button.save', 'aria-label'), /^Save /);
  await en.context().close();
});

check('home entrance: full on a first visit, brief in a later session, none within a session, on deep links or under reduced motion; skippable; the mark lands on the header', async () => {
  // Automated browsers get no entrance (navigator.webdriver), so every other check sees the plain page.
  let p = await open();
  await go(p, '/index.html');
  assert.equal(await p.evaluate(() => document.documentElement.dataset.entrance), undefined);
  assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById('entrance')).display), 'none');
  await finish(p);
  // A person's first visit: the full entrance, then the page as it always was.
  const human = () => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
  p = await open({ init: human });
  await p.goto(SITE + '/index.html', { waitUntil: 'commit' });
  await p.waitForFunction(() => document.documentElement.dataset.entranceState === 'playing');
  assert.equal(await p.evaluate(() => document.documentElement.dataset.entrance), 'full');
  const box = await p.evaluate(() => { const r = document.getElementById('entrance').getBoundingClientRect(); return [r.width, r.height, innerWidth, innerHeight]; });
  assert.deepEqual(box.slice(0, 2), box.slice(2), 'the sheet covers the window');
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.intro-copy h1')).opacity), '0', 'the hero waits behind the sheet');
  await p.waitForFunction(() => document.documentElement.dataset.entranceState === 'done', null, { timeout: 8000 });
  assert.equal(await p.locator('#entrance').count(), 0);
  await p.waitForFunction(() => getComputedStyle(document.querySelector('.metrics')).opacity === '1', null, { timeout: 5000 });
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.intro-copy h1')).transform), 'none');
  // Same session: nothing. A later session in the same browser: the brief one. Deep links: nothing.
  await p.reload({ waitUntil: 'commit' });
  assert.equal(await p.evaluate(() => document.documentElement.dataset.entrance), undefined);
  await p.evaluate(() => sessionStorage.clear());
  await p.goto(SITE + '/index.html?collection=saved', { waitUntil: 'commit' });
  assert.equal(await p.evaluate(() => document.documentElement.dataset.entrance), undefined, 'a deep link');
  await p.evaluate(() => sessionStorage.clear());
  await p.goto(SITE + '/index.html?lang=en', { waitUntil: 'commit' });
  assert.equal(await p.evaluate(() => document.documentElement.dataset.entrance), 'brief');
  await p.waitForFunction(() => document.documentElement.dataset.entranceState);
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('.ent-foot')).display), 'none', 'no hint in the brief one');
  await p.waitForFunction(() => document.documentElement.dataset.entranceState === 'done', null, { timeout: 5000 });
  await finish(p);
  // Replay link (?intro=1), skipping with a key, and where the flying mark ends: on the header's mark, also under zoom.
  for (const zoom of ['1', '1.25']) {
    p = await open({ init: `try { localStorage.setItem('molastria-zoom', '${zoom}'); } catch (e) {}` });
    await p.goto(`${SITE}/index.html?intro=1`, { waitUntil: 'domcontentloaded' });
    assert.equal(await p.evaluate(() => location.search), '', 'intro=1 leaves the address');
    assert.equal(await p.evaluate(() => document.documentElement.dataset.entranceState), 'playing');
    const end = await p.evaluate(() => {
      const mark = document.querySelector('.ent-mark'), target = document.querySelector('.cr-header .cr-mark');
      if (!mark || !target) return null;
      dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      const [flight] = mark.getAnimations();
      if (!flight) return null;
      // The sheet is removed as soon as its own animation ends. Seek the flying mark to its
      // last keyframe so the measured position is independent of the last frame the browser paints.
      flight.finish();
      const a = mark.getBoundingClientRect(), b = target.getBoundingClientRect();
      return [a.left - b.left, a.top - b.top, a.width - b.width];
    });
    assert.ok(end && end.every((d) => Math.abs(d) < 1.5), `zoom ${zoom}: the mark lands on the header's mark, off by ${end}`);
    await p.waitForFunction(() => document.documentElement.dataset.entranceState === 'done');
    await finish(p);
  }
  // Reduced motion and the "logo animation" switch: no entrance, even when asked for by address only the former holds.
  p = await open({ init: human, reducedMotion: 'reduce' });
  await go(p, '/index.html?intro=1');
  assert.equal(await p.evaluate(() => document.documentElement.dataset.entrance), undefined);
  await finish(p);
  p = await open({ init: () => { Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }); try { localStorage.setItem('chemhub-logo-motion', 'off'); } catch (e) {} } });
  await go(p, '/index.html');
  assert.equal(await p.evaluate(() => document.documentElement.dataset.entrance), undefined);
  await finish(p);
});
check('home entrance: sharp wordmark and high-density sky on a zoomed phone, no text flash on a quick skip', async () => {
  const p = await open({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    init: () => localStorage.setItem('molastria-zoom', '1.1'),
  });
  await p.goto(SITE + '/index.html?intro=1', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.MOLASTRIA_ENTRANCE && document.querySelector('.ent-sky').width !== 300);
  const paint = await p.$eval('#entrance', (ent) => {
    const animations = ent.getAnimations({ subtree: true });
    for (const a of animations) { a.pause(); a.currentTime = 1860; }
    const canvas = ent.querySelector('.ent-sky'), rect = canvas.getBoundingClientRect();
    const filters = [...ent.querySelectorAll('.ent-word span')].map((span) => getComputedStyle(span).filter);
    const result = {
      filters, backing: [canvas.width, canvas.height],
      physical: [Math.round(rect.width * devicePixelRatio), Math.round(rect.height * devicePixelRatio)],
    };
    for (const a of animations) a.currentTime = 100;
    window.MOLASTRIA_ENTRANCE.skip();
    const tagline = ent.querySelector('.ent-tag');
    result.skipOpacity = tagline.getAnimations().find((a) => !a.animationName)?.effect.getKeyframes()[0].opacity;
    return result;
  });
  assert.deepEqual(paint.filters, ['none', 'none'], 'both wordmark runs stay sharp during the wipe');
  assert.deepEqual(paint.backing, paint.physical, 'canvas uses the displayed box at device density');
  assert.equal(paint.skipOpacity, '0', 'skipping before the tagline starts does not flash it');
  await p.waitForFunction(() => document.documentElement.dataset.entranceState === 'done');
  await finish(p);
});
check('pricing page: content free, three allowances, everything marked available exists', async () => {
  const p = await open();
  await go(p, '/pro/index.html');
  assert.match(await text(p, '[data-live="hosted"]'), /开通即享/);
  // Everything marked as available has to exist; update this list when a feature really ships.
  const live = await p.$$eval('.plan .st.ok', (els) => els.map((e) => e.parentElement.textContent.replace(e.textContent, '').trim()));
  assert.deepEqual(live, ['每周精选完整一期，免费订阅邮件', '在线模型每天 100 次（不登录 40 次），含 ANI-2x', '每天 5 次免配 key 的 AI 问答', 'AI 托管额度：免配 key，每月 300 次带出处问答', '在线模型每天 200 次', '每个席位每月 300 次 AI 托管额度、在线模型每天 200 次', '在账号页添加、移除成员', 'Stripe 收据可用于报销']);
  // The allowance table has to agree with deploy/wrangler.toml.
  const toml = readFileSync(join(ROOT, 'deploy/wrangler.toml'), 'utf8');
  const v = (k) => new RegExp(`^${k} = "(\\d+)"`, 'm').exec(toml)[1];
  const rows = await p.$$eval('#tiers tbody tr', (trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent.trim())));
  const row = (label) => rows.find((r) => r[0].startsWith(label)).slice(1).join('|');
  assert.equal(row('AI 托管额度'), `—|每天 ${v('FREE_DAILY_ASKS')} 次|每月 ${v('MONTHLY_ASKS')} 次`);
  assert.equal(row('在线模型：UMA'), `每天 ${v('UMA_DAILY')} 次|每天 ${v('UMA_DAILY_ACCOUNT')} 次|每天 ${v('UMA_DAILY_PRO')} 次`);
  assert.equal(row('在线模型：MACE'), Array(3).fill(`每天 ${v('ASL_DAILY')} 次`).join('|'));
  assert.equal(await p.getAttribute('.plan[data-plan=free] a.btn', 'href'), 'account.html');
  // Pro is monthly only, ¥9.9 (2026-11-11): no year/month switch, the checkout sells pro_month.
  assert.equal(await text(p, '[data-plan=pro] .price'), '¥9.9/ 月');
  assert.equal(await p.locator('[data-billing]').count(), 0);
  assert.equal(await text(p, '[data-price=team]'), '¥500'); // ¥100 a seat a year, five seats at least
  assert.match(await text(p, '[data-seats=team]'), /每加 1 席 ¥100 \/ 年/);
  await p.click('[data-checkout=pro]');
  assert.match(await text(p, '#co-title'), /月付/);
  assert.equal(await text(p, '#co-price'), '¥9.9');
  await finish(p);
  const english = await open();
  await go(english, '/pro/index.html?lang=en');
  await english.waitForFunction(() => /CN¥9\.9/.test(document.querySelector('[data-price=pro]').textContent));
  assert.equal(await text(english, '[data-fx=pro]'), '≈ US$1.49');
  await finish(english);
});

check('paying signs the buyer in', async () => {
  const p = await open();
  await go(p, '/pro/success.html?session_id=cs_test_localpro&plan=pro_year');
  await p.waitForSelector('#activate.ok');
  await p.waitForSelector('#cr-acct[data-state=pro]');
  await p.click('#cr-acct');
  assert.match(await p.getAttribute('.cr-acct-pop .cr-ap-row:not([data-updates])', 'href'), /pro\/account\.html$/);
  await go(p, '/pro/account.html');
  await p.waitForSelector('#acct-main:not([hidden])');
  assert.equal(await text(p, '#plan-badge'), 'Pro');
  await finish(p);
});

check('hosted AI: the quota button switches away from a saved own key, and the meter moves', async () => {
  const p = await open({ reducedMotion: 'reduce', init: () => { if (!localStorage.getItem('chemhub-ai')) localStorage.setItem('chemhub-ai', JSON.stringify({ provider: 'deepseek', remember: true, keys: { deepseek: 'sk-own' } })); } });
  const calls = [];
  p.on('request', (r) => { if (/\/ai\/chat|api\.deepseek\.com/.test(r.url()) && r.method() === 'POST') calls.push(r.url()); });
  await go(p, '/pro/success.html?session_id=cs_test_localteam&plan=team_year');
  await p.waitForSelector('#activate.ok');
  await go(p, '/pro/account.html');
  await p.waitForSelector('#acct-main:not([hidden])');
  await p.click('#open-ai');
  await p.waitForSelector('.cai-drawer[data-open=true]');
  assert.deepEqual(await p.evaluate(() => [window.ChemAI.settings().provider, JSON.parse(localStorage.getItem('chemhub-ai')).keys.deepseek]), ['hosted', 'sk-own']);
  await p.fill('#cai-input', '推荐一个分子动力学软件');
  await p.press('#cai-input', 'Enter');
  await p.waitForFunction(() => Number(document.getElementById('quota-used').textContent) >= 1, null, { timeout: 20000 });
  assert.equal(await text(p, '#quota-used'), '1', 'a normal question counts once');
  assert.ok(calls.length && calls.every((u) => u.startsWith(API)), `AI calls went to ${calls}`);
  await finish(p);
});

check('hosted AI: a Pro account gets V4 Flash only (a saved V4 Pro falls back to it), and a keyless provider is refused with a reason', async () => {
  const p = await open();
  await go(p, '/pro/success.html?session_id=cs_test_localpro&plan=pro_year');
  await p.waitForSelector('#activate.ok');
  // An account cached before the service listed its models falls back to the service's default: Flash only.
  await p.evaluate(() => { const a = JSON.parse(localStorage.getItem('molastria-account')); delete a.models; localStorage.setItem('molastria-account', JSON.stringify(a)); });
  // a setting saved back when V4 Pro was offered
  await p.evaluate(() => localStorage.setItem('chemhub-ai', JSON.stringify({ provider: 'hosted', remember: true, models: { hosted: 'deepseek-v4-pro' } })));
  await go(p, '/index.html');
  await p.evaluate(() => window.ChemHub.loadAI().then((ai) => ai.openSettings()));
  await p.waitForSelector('.cai-prov input[value=hosted]');
  await p.check('.cai-prov input[value=hosted]', { force: true });
  assert.deepEqual(await p.$$eval('select[name=model] option', (o) => o.map((x) => x.value)), ['deepseek-flash']);
  await p.click('[data-act=save]');
  assert.deepEqual(await p.evaluate(() => { const s = window.ChemAI.settings(); return [s.provider, s.models.hosted]; }), ['hosted', 'deepseek-flash']);
  // DeepSeek without a key: the dialog stays open and explains, instead of silently going back to the quota.
  await p.evaluate(() => window.ChemAI.openSettings());
  await p.check('.cai-prov input[value=deepseek]', { force: true });
  await p.click('[data-act=save]');
  assert.match(await text(p, '.cai-status'), /要用你自己的 API key/);
  assert.equal(await p.evaluate(() => document.querySelector('dialog.cai-settings, dialog[aria-labelledby=cai-settings-title]').open), true);
  await finish(p);
});

check('weekly picks: the admin builds an issue, Pro reads and subscribes, visitors see the picks with comments', async () => {
  const admin = await open();
  await go(admin, '/pro/account.html');
  await signIn(admin, 'admin@example.com');
  await admin.waitForSelector('#digest-empty:not([hidden])');
  await admin.click('#digest-build');
  await admin.waitForSelector('#digest-list li');
  assert.equal(await admin.$$eval('#digest-list li', (l) => l.length), 3);
  assert.match(await text(admin, '#digest-list li:first-child p'), /解读 0/);
  await admin.click('#digest-toggle');
  await admin.waitForFunction(() => document.getElementById('digest-toggle').textContent === '退订邮件');
  await admin.reload({ waitUntil: 'networkidle' });
  await admin.waitForFunction(() => document.getElementById('digest-toggle').textContent === '退订邮件');
  await admin.click('#digest-toggle');
  await admin.waitForFunction(() => document.getElementById('digest-toggle').textContent === '订阅邮件');
  await finish(admin);

  const visitor = await open();
  await go(visitor, '/pro/index.html');
  await visitor.waitForSelector('#digest-preview:not([hidden]) li');
  assert.equal(await visitor.$$eval('#digest-preview li p', (l) => l.length), 3, 'visitors see each pick with its comment (this issue has three)');
  await finish(visitor);

  const english = await open();
  await go(english, '/pro/success.html?session_id=cs_test_localpro&plan=pro_year&lang=en');
  await english.waitForSelector('#activate.ok');
  await go(english, '/pro/account.html?lang=en');
  await english.waitForSelector('#digest-list li');
  assert.match(await text(english, '#digest-list li:first-child p'), /Why 0/);
  assert.match(await text(english, '#digest-overview'), /This week/);
  assert.equal(await text(english, '#digest-toggle'), 'Subscribe by email');
  await finish(english);
});

check('site search: the menu finds chapters, demos and tools, Enter opens the best one, and a typo gets a suggestion', async () => {
  const p = await open({ viewport: { width: 1280, height: 860 } });
  await go(p, '/index.html');
  await p.keyboard.press('Control+k');
  await p.waitForSelector('#cr-mega:not([hidden])');
  const deep = () => p.$$eval('.cr-deep .cr-item', (l) => l.map((a) => [a.dataset.deep, a.getAttribute('href').replace(/^.*?\/(?=[\w-]+\/)/, '')]));
  await p.fill('.cr-find input', '隧穿');
  await p.waitForSelector('.cr-deep .cr-item');
  const list = await deep();
  assert.ok(list.some(([k, h]) => k === 'chapter' && h.endsWith('reaction/index.html#c-tunnel')), JSON.stringify(list));
  assert.ok(list.some(([k, h]) => k === 'demo' && h.endsWith('reaction/index.html#demo-eckart')), JSON.stringify(list));
  await p.waitForFunction(() => /栏目.*章节、演示和工具/.test(document.querySelector('.cr-mega-status').textContent)); // spoken once, 0.4 s after the last change
  // no section is called Karplus: the first chapter takes the Enter key
  await p.fill('.cr-find input', 'Karplus');
  await p.waitForFunction(() => document.querySelector('.cr-deep .cr-item.cr-hit'));
  assert.equal(await p.locator('.cr-none').isHidden(), true);
  await p.keyboard.press('Enter');
  await p.waitForURL(/\/nmr\/index\.html#s-basics$/);
  // a typo
  await p.keyboard.press('Control+k');
  await p.fill('.cr-find input', 'Jablonsky');
  await p.click('.cr-guess button');
  assert.equal(await p.inputValue('.cr-find input'), 'jablonski');
  await p.waitForFunction(() => [...document.querySelectorAll('.cr-deep .cr-item')].some((a) => a.href.endsWith('photochem/index.html#c-jablonski')));
  // a peak position gives the candidate groups (sp-peaks.js has to be loaded with the index)
  await p.fill('.cr-find input', '1715');
  await p.waitForFunction(() => document.querySelector('.cr-deep .cr-item.cr-hit')?.href.endsWith('spectra/index.html#t-ir-groups'));
  assert.match(await text(p, '.cr-deep'), /1705–1725/);
  // English page, English titles only
  await go(p, '/dft/index.html?lang=en');
  await p.keyboard.press('Control+k');
  await p.fill('.cr-find input', 'how to read an IR spectrum');
  await p.waitForSelector('.cr-deep .cr-item');
  assert.ok((await deep()).slice(0, 3).some(([, h]) => h.endsWith('spectra/index.html#m-ir')));
  assert.doesNotMatch(await text(p, '.cr-deep'), HAN);
  await p.evaluate(() => localStorage.setItem('chemhub-lang', 'zh'));
  await finish(p);
});

check('site search: a homepage search shows the site’s own chapters first, says so when the catalogue has none, and fits a phone', async () => {
  const p = await open({ viewport: { width: 390, height: 844 } });
  await go(p, '/index.html');
  await p.fill('#intro-q', '隧穿');
  await p.press('#intro-q', 'Enter');
  await p.waitForSelector('#site-results .sr-card');
  const s = await p.evaluate(() => ({ hrefs: [...document.querySelectorAll('.sr-card')].map((a) => a.getAttribute('href')), top: document.querySelector('.sr-card').getBoundingClientRect().top, vh: innerHeight, over: document.documentElement.scrollWidth - innerWidth }));
  assert.ok(s.hrefs[0].endsWith('reaction/index.html#c-tunnel'), s.hrefs.join(' '));
  assert.equal(s.over, 0);
  assert.match(await text(p, '#result-count'), /资源目录里没有这个词/);
  const before = await p.locator('.sr-card').count();
  await p.click('.sr-more');
  assert.ok(await p.locator('.sr-card').count() > before);
  // a peak position lists the groups that absorb there (search/site-results.js has to load the peak table for it)
  for (const [q, lang, want] of [['1715', '', /1705–1725/], ['1715', '?lang=en', /ketone/]]) {
    if (lang) await go(p, `/index.html${lang}`);
    await p.fill(lang ? '#intro-q' : '#search', q);
    if (lang) await p.press('#intro-q', 'Enter');
    await p.waitForFunction((re) => new RegExp(re).test(document.getElementById('site-results').textContent), want.source, { timeout: 8000 });
  }
  await p.fill('#search', '');
  await p.waitForFunction(() => document.getElementById('site-results').hidden);
  await finish(p);
});

check('screen readers: the homepage, clinic and glossary searches say the outcome once, after typing stops, and the homepage says what the site has', async () => {
  const p = await open();
  for (const [path, box, word, live, want] of [['/index.html', '#intro-q', '隧穿', '#mw-live-polite', /^站内讲解和工具 \d+ 条/], ['/clinic/index.html', '#cl-q', 'memory', '#mw-live-polite', /^最像的 \d+ 条$/], ['/glossary/index.html', '#gy-q', 'dft', '#gy-say', /^找到 \d+ 个词$/]]) {
    await go(p, path);
    await p.waitForSelector(box);
    if (path === '/index.html') { await p.fill(box, word); await p.waitForSelector('#site-results .sr-card'); await p.fill(box, ''); await p.waitForTimeout(700); } // the index is loaded once
    await p.evaluate((sel) => { window.__said = []; const e = document.querySelector(sel); new MutationObserver(() => { const t = e.textContent.trim(); if (t && t !== window.__said.at(-1)) window.__said.push(t); }).observe(e, { childList: true, characterData: true, subtree: true }); }, live);
    await p.locator(box).pressSequentially(word, { delay: 80 });
    await p.waitForFunction(() => window.__said.length, null, { timeout: 5000 });
    await p.waitForTimeout(900);
    const said = await p.evaluate(() => window.__said);
    assert.equal(said.length, 1, `${path}: ${said.join(' / ')}`);
    assert.match(said[0], want);
  }
  await finish(p);
});

check('demo controls are never covered by the figure that stays in view: a wide low window, and the keyboard on a phone; quiz answers made of formulas have a name', async () => {
  const p = await open({ viewport: { width: 980, height: 640 } });
  await go(p, '/em/index.html#demo-fieldlines');
  await p.waitForSelector('.chm-topic .fs-demo-body');
  const covered = await p.evaluate(async () => {
    const box = document.querySelector('.chm-topic .fs-demo-body'), seen = new Set(), all = [...box.querySelectorAll('input,select,button')].filter((e) => e.offsetParent);
    const top = box.getBoundingClientRect().top + scrollY;
    for (let y = top - 600; y < top + box.offsetHeight; y += 40) {
      scrollTo({ top: y, behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(r));
      for (const e of all) { const b = e.getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); if (hit && (hit === e || e.contains(hit) || hit.closest('label')?.contains(e))) seen.add(e); }
    }
    return [all.length, all.length - seen.size];
  });
  assert.ok(covered[0] > 3, String(covered)); assert.equal(covered[1], 0, 'every control can be seen and clicked somewhere');
  await finish(p);
  const q = await open({ viewport: { width: 390, height: 700 } });
  await go(q, '/tensor/index.html#c-dmrg');
  await q.waitForSelector('.chm-topic .fs-demo-body input[type=range]');
  await q.locator('.chm-topic .fs-demo-body input[type=range]').first().focus();
  await q.keyboard.press('Shift+Tab'); await q.keyboard.press('Tab');
  assert.equal(await q.evaluate(() => { const e = document.activeElement, b = e.getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return hit === e || e.contains(hit); }), true, 'the control with the focus is not behind the figure');
  await go(q, '/neural-wavefunctions/index.html?lang=en');
  await q.waitForSelector('#chm-quiz-list .chm-q input');
  const names = await q.$$eval('#chm-quiz-list .chm-q label', (l) => l.filter((x) => x.querySelector('math')).map((x) => x.querySelector('input').getAttribute('aria-label')));
  assert.ok(names.length >= 2 && names.every((n) => n && n.length > 1), JSON.stringify(names.slice(0, 6)));
  await finish(q);
});

check('site search: #demo-… opens the chapter that holds the demo in every kind of reader', async () => {
  const p = await open();
  for (const [path, id] of [['/photochem/index.html', 'demo-marcus'], ['/chemistry/materials/index.html', 'demo-brus'], ['/nmr/index.html', 'demo-relax'], ['/world-models/index.html', 'demo-loop']]) {
    await go(p, `${path}#${id}`);
    await p.waitForFunction((d) => { const e = document.getElementById(d); return e && Math.abs(e.getBoundingClientRect().top) < 200; }, id, { timeout: 8000 });
  }
  await finish(p);
});

check('start page: routes open, ticks persist, chapters read elsewhere count, the next step is offered on return, both languages', async () => {
  const p = await open({ viewport: { width: 390, height: 844 } });
  await go(p, '/start/index.html#path-dft');
  assert.equal(await p.getAttribute('[data-open=dft]', 'aria-expanded'), 'true');
  assert.equal(await p.locator('#sh-resume').isHidden(), true);
  await p.click('#path-dft .sh-tick >> nth=0');
  assert.match(await text(p, '#path-dft .sh-count'), /1 \/ 7/);
  await p.evaluate(() => localStorage.setItem('molastria-dft', JSON.stringify({ seen: ['ks'] })));
  await go(p, '/start/index.html');
  assert.match(await text(p, '#path-dft .sh-count'), /2 \/ 7/);
  assert.match(await text(p, '#sh-resume'), /把 DFT 算对/);
  assert.ok((await p.getAttribute('#sh-resume .sh-go', 'href')).endsWith('dft/index.html#c-ladder'));
  await p.click('.sh-filter [data-g=frontier]');
  assert.equal(await p.locator('#path-dft').count(), 0);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  // Another tab ticks a step of another route: a tick here keeps it.
  await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('molastria-start')); s.done['md/index.html#c-basics'] = '2026-12-01'; localStorage.setItem('molastria-start', JSON.stringify(s)); });
  await p.click('.sh-head >> nth=0');
  await p.click('.sh-path.is-open .sh-tick >> nth=0');
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-start')).done['md/index.html#c-basics']), '2026-12-01');
  await go(p, '/start/index.html?lang=en');
  assert.match(await p.title(), /^Start Here/);
  assert.doesNotMatch(await text(p, '#start'), HAN);
  await go(p, '/offline.html?lang=en');
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'en');
  assert.equal(await p.title(), 'MolAstria · Offline');
  assert.equal(await text(p, '.cr-skip .en'), 'Skip to main content');
  await go(p, '/watch/index.html?lang=en');
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'en');
  assert.equal(await p.title(), 'Video Tour · MolAstria');
  assert.equal(await text(p, '.cr-skip'), 'Skip to main content');
  assert.equal(await p.getAttribute('#video', 'aria-label'), 'MolAstria full video tour');
  await go(p, '/programming/index.html?lang=en');
  assert.equal(await text(p, '.cr-skip'), 'Skip to content');
  await go(p, '/research-atlas/index.html?lang=en');
  assert.doesNotMatch(await p.title(), HAN);
  assert.match(await p.title(), /Research Atlas · MolAstria$/);
  assert.doesNotMatch(await text(p, 'p.atlas-about'), HAN);
  await p.evaluate(() => { localStorage.setItem('chemhub-lang', 'zh'); localStorage.removeItem('molastria-start'); localStorage.removeItem('molastria-dft'); });
  await finish(p);
});

check('chapter readers: every chapter counts, Next starts at the top, Back returns to the chapter before, and a return visit continues', async () => {
  const p = await open({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
  for (const [path, key, n] of [['/reaction/index.html', 'molastria-reaction', 8], ['/chemistry/organic/index.html', 'molastria-chem', 8]]) {
    await go(p, path);
    await p.waitForSelector('.chm-topic');
    assert.match(await text(p, '#chm-progress'), new RegExp(`0 / ${n}`), `${path}: opening the page is not reading`);
    await p.click('#chm-next');
    const at = () => p.evaluate(() => ({ n: document.querySelector('.chm-topic-n').textContent, top: document.querySelector('.chm-topic').getBoundingClientRect().top }));
    await p.waitForFunction(() => document.querySelector('.chm-topic-n').textContent === '02' && Math.abs(document.querySelector('.chm-topic').getBoundingClientRect().top) < 400);
    for (let i = 2; i < n; i++) await p.click('#chm-next');
    assert.match(await text(p, '#chm-progress'), new RegExp(`${n} / ${n}`), `${path}: the last chapter completes the count`);
    await p.goBack();
    await p.waitForFunction((want) => document.querySelector('.chm-topic-n').textContent === want, String(n - 1).padStart(2, '0'));
    // half way through: the next visit opens where they stopped and offers the first unread chapter
    await p.evaluate((k) => { const all = JSON.parse(localStorage.getItem(k)), o = all.organic || all; o.seen = o.seen.slice(0, 3); o.last = o.seen[2]; localStorage.setItem(k, JSON.stringify(all)); localStorage.removeItem('molastria-read'); }, key); // the combined record would bring the other chapters back
    await go(p, path);
    assert.equal((await at()).n, '03');
    assert.match(await text(p, '#chm-progress a'), /04/);
    await p.evaluate((k) => { localStorage.removeItem(k); localStorage.removeItem('molastria-read'); }, key);
  }
  await finish(p);
});

check('demos on a phone: the figure stays in view while the last slider moves, and every demo with controls can be reset', async () => {
  const p = await open({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  for (const [path, sel] of [['/photochem/index.html#c-marcus', '#demo-marcus'], ['/chemistry/physical/index.html#c-gases', '.chm-demo'], ['/nmr/index.html#demo-relax', '#demo-relax']]) {
    await go(p, path);
    await p.waitForSelector(`${sel} .fs-reset`);
    const r = await p.locator(sel).first().evaluate(async (el) => {
      const wait = (ms) => new Promise((f) => setTimeout(f, ms)), s = [...el.querySelectorAll('input[type=range]')].pop(), v0 = s.value;
      s.scrollIntoView({ block: 'center' }); await wait(150);
      const f = el.querySelector('canvas, figure svg').getBoundingClientRect(), bar = document.querySelector('.chm-bar')?.getBoundingClientRect().bottom ?? 0, top = Math.max(bar < innerHeight / 2 ? bar : 0, document.querySelector('.cr-header').getBoundingClientRect().bottom);
      const seen = Math.max(0, Math.min(f.bottom, innerHeight) - Math.max(f.top, top)) / f.height;
      s.value = s.max; s.dispatchEvent(new Event('input', { bubbles: true })); await wait(60);
      const moved = s.value; el.querySelector('.fs-reset').click(); await wait(60);
      return { seen, v0, moved, back: s.value };
    });
    assert.ok(r.seen > 0.85, `${path}: ${Math.round(100 * r.seen)} % of the figure is visible`);
    assert.notEqual(r.moved, r.v0); assert.equal(r.back, r.v0, `${path}: reset restores the slider`);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, `${path}: no sideways scrolling`);
  }
  await finish(p);
});

check('molecule page: a name in Chinese finds the structure, bands and next steps are drawn, a typo gets suggestions, English has no Chinese', async () => {
  const p = await open();
  await go(p, '/molecule/index.html?q=' + encodeURIComponent('阿司匹林'));
  await p.waitForSelector('#c-spec[data-state=ok]');
  assert.match(await text(p, '.mo-name'), /阿司匹林/);
  assert.match(await text(p, '#c-id'), /C9H8O4/);
  assert.match(await text(p, '#c-spec'), /2500–3300/); // the O–H of the carboxylic acid
  assert.ok(await p.isVisible('[data-act=code]'));
  // A second tab has looked at another molecule since: the next one here is added to its list, not written over it.
  await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('molastria-molecule')); s.recent.unshift({ s: 'CCO', n: 'ethanol', z: '乙醇', q: '乙醇', d: '2026-12-01' }); localStorage.setItem('molastria-molecule', JSON.stringify(s)); });
  await p.fill('#mo-q', '咖啡因');
  await p.click('#mo-go');
  await p.waitForFunction(() => JSON.parse(localStorage.getItem('molastria-molecule')).recent[0].z === '咖啡因');
  assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-molecule')).recent.map((r) => r.z)), ['咖啡因', '乙醇', '阿司匹林']);
  await p.fill('#mo-q', 'asprin');
  await p.click('#mo-go');
  await p.waitForSelector('#mo-state[data-kind=bad]');
  assert.match(await text(p, '#mo-state'), /没有找到/);
  assert.ok(await p.isVisible('.mo-state .mo-chip'));
  // “画一个” opens with the molecule on the page, so one thing can be changed; a drawing given up leaves the next typed name a name
  await p.fill('#mo-q', '咖啡因');
  await p.click('#mo-go');
  await p.waitForSelector('#c-spec[data-state=ok]');
  await p.click('#mo-draw');
  await p.waitForSelector('.sk-dialog[data-ready=true]', { timeout: 30000 });
  assert.equal(await p.inputValue('#mo-q'), '咖啡因');
  await p.click('.sk-cancel');
  await p.fill('#mo-q', '乙醇');
  await p.press('#mo-q', 'Tab'); // leaves the box without asking
  await p.waitForTimeout(300);
  assert.ok(await p.isHidden('#mo-state'), 'not looked up as a drawing');
  await p.fill('#mo-q', '咖啡因');
  await p.click('#mo-draw');
  await p.click('.sk-ok');
  await p.waitForURL(/smiles=/);
  await p.waitForSelector('#c-spec[data-state=ok]');
  assert.match(await text(p, '#c-id'), /C8H10N4O2/, 'the drawing board held caffeine');
  await go(p, '/molecule/index.html?lang=en&q=caffeine');
  await p.waitForSelector('#c-spec[data-state=ok]');
  assert.match(await text(p, '#c-id'), /C8H10N4O2/);
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await p.evaluate(() => localStorage.setItem('chemhub-lang', 'zh'));
  await finish(p);
});

check('calculation clinic: a pasted error gets its diagnosis, an address opens an entry, the homepage question leads there, both languages', async () => {
  const p = await open();
  await go(p, '/clinic/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_CLINIC_READY);
  await p.fill('#cl-text', 'SCF NOT CONVERGED AFTER 125 CYCLES');
  await p.click('.cl-go');
  await p.waitForSelector('.cl-card h3');
  assert.match(await text(p, '.cl-card h3'), /SCF 没有收敛/);
  await go(p, '/index.html');
  await Promise.all([p.waitForURL(/\/clinic\/index\.html\?prog=orca#c-opt-step-limit$/), p.click('#hcb-prompts a')]);
  await p.waitForFunction(() => window.MOLASTRIA_CLINIC_READY);
  assert.match(await text(p, '#clinic'), /结构优化到了步数上限还没收敛/);
  await go(p, '/clinic/index.html?lang=en');
  await p.waitForFunction(() => window.MOLASTRIA_CLINIC_READY);
  assert.doesNotMatch(await text(p, '#clinic'), HAN);
  await p.evaluate(() => localStorage.setItem('chemhub-lang', 'zh'));
  await finish(p);
});

for (const [name, path, ready, n] of [['neural-network wavefunctions', '/neural-wavefunctions/index.html', 'MOLASTRIA_NWF_READY', 10], ['chirality', '/chirality/index.html', 'MOLASTRIA_CHI_READY', 10]]) {
  check(`${name}: all ${n} chapters open in both languages, every demo draws, no readout shows NaN, nothing overflows a phone`, async () => {
    for (const [lang, size] of [['zh', { width: 1280, height: 860 }], ['en', { width: 390, height: 844 }]]) {
      const p = await open({ viewport: size, reducedMotion: 'reduce' });
      await go(p, `${path}${lang === 'en' ? '?lang=en' : ''}`);
      await p.waitForFunction((k) => window[k], ready, { timeout: 15000 });
      const ids = await p.$$eval('a.chm-ch[data-open]', (l) => [...new Set(l.map((a) => a.dataset.open))]);
      assert.equal(ids.length, n);
      for (const id of ids) {
        await p.evaluate((h) => { location.hash = h; }, `c-${id}`);
        await p.waitForFunction((x) => document.querySelector('#chm-select')?.value === x, id);
        for (const d of await p.$$('.chm-topic .chm-demo[data-demo]')) {
          await d.scrollIntoViewIfNeeded();
          await p.waitForTimeout(120);
          const s = await d.evaluate((e) => ({ id: e.dataset.demo, txt: e.innerText, drawn: !!e.querySelector('canvas, svg, table') }));
          assert.ok(s.drawn, `${id}: ${s.id} drew nothing`);
          assert.doesNotMatch(s.txt, /NaN|undefined|Infinity/, `${id}: ${s.id}`);
        }
        if (lang === 'en') assert.doesNotMatch(await text(p, '.chm-topic'), HAN, id);
      }
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, lang);
      await p.evaluate(() => localStorage.setItem('chemhub-lang', 'zh'));
      await finish(p);
    }
  });
}

check('spectra hall: “1H NMR” finds NMR first, a peak position lists candidate groups with their ranges, both languages', async () => {
  const p = await open();
  await go(p, '/spectra/index.html');
  await p.fill('#sp-q', '1H NMR');
  await p.waitForFunction(() => /核磁共振波谱/.test(document.querySelector('.sp-card h4')?.textContent || ''));
  await p.fill('#sp-q', '1715');
  await p.waitForSelector('#sp-peaks:not([hidden]) li');
  assert.match(await text(p, '#sp-peaks'), /酮[\s\S]*1705–1725/);
  assert.match(await text(p, '.sp-card h4'), /红外/);
  await p.fill('#sp-q', '');
  await p.waitForFunction(() => document.getElementById('sp-peaks').hidden);
  await go(p, '/spectra/index.html?lang=en');
  await p.fill('#sp-q', '7.26');
  await p.waitForSelector('#sp-peaks:not([hidden]) li');
  assert.match(await text(p, '#sp-peaks li'), /Residual CDCl₃/);
  assert.doesNotMatch(await text(p, '#sp-peaks'), HAN);
  await p.evaluate(() => localStorage.setItem('chemhub-lang', 'zh'));
  await finish(p);
});

check('databases: English and Chinese words find the same entries, partial matches are named as such, nothing found leads to the site search', async () => {
  const p = await open();
  await go(p, '/atlas/index.html?lang=en#resources');
  await p.waitForSelector('.resource-card');
  await p.fill('#search', 'crystal structure');
  await p.waitForFunction(() => document.querySelectorAll('.resource-card').length >= 10);
  assert.match(await text(p, '.resource-card h3'), /Crystallography Open Database/);
  await p.fill('#search', 'zzqqxxyy');
  await p.waitForSelector('#empty-state:not([hidden])');
  assert.match(await p.getAttribute('#empty-home', 'href'), /index\.html\?q=zzqqxxyy$/);
  assert.doesNotMatch(await text(p, '#empty-state'), HAN);
  await p.evaluate(() => localStorage.setItem('chemhub-lang', 'zh'));
  await finish(p);
});

check('my learning: a half-read section comes first with its next chapter, and a newcomer sees no such list', async () => {
  const p = await open();
  await go(p, '/me/index.html');
  await p.waitForSelector('.me-next-item');
  assert.equal(await p.locator('#me-reading').isVisible(), false);
  await p.evaluate(() => localStorage.setItem('molastria-dft', JSON.stringify({ seen: ['ks'], last: 'ks', at: 1 })));
  await go(p, '/me/index.html');
  await p.waitForSelector('#me-reading li');
  assert.match(await p.getAttribute('.me-next-item', 'href'), /dft\/index\.html#c-ladder$/);
  await go(p, '/index.html');
  await p.waitForFunction(() => /已读 1 \/ 10 章/.test(document.getElementById('pr-route')?.textContent || ''));
  await p.evaluate(() => localStorage.removeItem('molastria-dft'));
  await finish(p);
});

check('download card: it folds away by itself once the page is in use, and stays open for someone who opened it', async () => {
  const p = await open({ viewport: { width: 1280, height: 800 } });
  await go(p, '/journals/index.html');
  await p.waitForSelector('.cr-dl');
  assert.equal(await p.$eval('.cr-dl', (d) => d.dataset.folded), 'false');
  await p.evaluate(() => scrollTo(0, innerHeight));
  await p.waitForFunction(() => document.querySelector('.cr-dl').dataset.folded === 'true');
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-dl-folded')), null, 'not the visitor’s own choice');
  await p.click('.cr-dl-fab');
  await p.evaluate(() => scrollTo(0, innerHeight * 2));
  await p.waitForTimeout(400);
  assert.equal(await p.$eval('.cr-dl', (d) => d.dataset.folded), 'false');
  await finish(p);
});

check('search: Chinese finds English entries, and few results offer a next step', async () => {
  const p = await open();
  await go(p, '/index.html');
  await p.fill('input[type=search]', '电解液');
  // The list redraws 140 ms after the last key, so wait for the new rows rather than any rows.
  await p.waitForFunction(() => [...document.querySelectorAll('.result-row h3')].some((h) => /electrolyte/i.test(h.textContent)), null, { timeout: 5000 }).catch(() => {});
  assert.ok((await p.$$eval('.result-row h3', (h) => h.map((x) => x.textContent))).some((t) => /electrolyte/i.test(t)), 'an electrolyte paper');
  await p.fill('input[type=search]', 'zzqqxxyy');
  await p.waitForSelector('#empty:not([hidden])');
  assert.equal(await p.isVisible('#search-next'), true);
  assert.match(await p.getAttribute('#next-radar', 'href'), /radar\/index\.html\?q=zzqqxxyy/);
  await p.click('#next-ai');
  await p.waitForSelector('.cai-drawer[data-open=true]');
  assert.equal(await p.inputValue('#cai-input'), 'zzqqxxyy');
  await finish(p);
  const many = await open();
  await go(many, '/index.html?q=Multiwfn');
  await many.waitForSelector('.result-row');
  assert.equal(await many.isVisible('#search-next'), false, 'plenty of results: no panel');
  await finish(many);
  const radar = await open();
  // The hand-off is ready once the embedded search has the query. Background polls may never go idle.
  await radar.goto(SITE + '/radar/index.html?q=lithium%20electrolyte', { waitUntil:'domcontentloaded' });
  await radar.frameLocator('#radar-frame').locator('#sq').waitFor();
  const f = radar.frame({ url: /radar\/app\/index\.html/ });
  await f.waitForSelector('#sq');
  await f.waitForFunction(() => document.getElementById('sq').value === 'lithium electrolyte');
  await finish(radar);
});

check('web search: best web matches sit above the catalogue, Chinese is bridged, OpenAlex out falls back to Crossref, can be turned off', async () => {
  webFakes.calls.length = 0;
  const p = await open();
  await go(p, '/index.html');
  await p.fill('#intro-q', 'pyscf');
  await p.press('#intro-q', 'Enter');
  await p.waitForSelector('#web-results .wr-item');
  const titles = await p.$$eval('#web-results .wr-title', (a) => a.map((x) => x.textContent.trim()));
  assert.ok(titles.includes('pyscf/pyscf'), 'the GitHub repo');
  assert.ok(titles.some((t) => /review of pyscf/.test(t)), 'the OpenAlex paper');
  // The block sits between the result count and the catalogue list.
  assert.equal(await p.evaluate(() => document.getElementById('web-results').nextElementSibling.id), 'results');
  const inCat = await p.$('#web-results .wr-in');
  if (inCat) { await inCat.click(); await p.waitForSelector('#details[open]'); await p.click('#close-details'); }
  assert.ok(await p.isVisible('#web-results .wr-note'));
  // 阿司匹林: not in the glossary, so the Chinese wiki gives the English name, then PubChem finds the compound.
  await p.fill('#search', '阿司匹林');
  await p.press('#search', 'Enter');
  await p.waitForFunction(() => [...document.querySelectorAll('#web-results .wr-title')].some((a) => a.textContent.includes('Aspirin')), null, { polling: 50, timeout: 8000 });
  assert.ok(webFakes.calls.some((u) => /pubchem.*aspirin/i.test(u)), 'PubChem asked with the English name');
  assert.ok(await p.$$eval('#web-results .wr-title', (a) => a.some((x) => x.textContent.includes('乙酰水杨酸'))), 'the Chinese wiki article');
  // Wait for this query, not a stale status line from the preceding search.
  const before = webFakes.calls.length;
  await p.fill('#search', '');
  await p.type('#search', 'orca', { delay: 60 });
  await p.waitForFunction(() => [...document.querySelectorAll('#web-results .wr-title')].some(a => /orca/i.test(a.textContent)) &&
    document.querySelector('#web-results .wr-status')?.textContent.includes('共'), null, { polling: 50, timeout: 8000 });
  assert.equal(webFakes.calls.slice(before).filter((u) => u.includes('openalex')).length, 1, 'one OpenAlex request for one word');
  // Off: nothing is sent, and the choice is kept.
  await p.uncheck('#web-results .wr-toggle input');
  const off = webFakes.calls.length;
  await p.fill('#search', 'xtb');
  await p.press('#search', 'Enter');
  await p.waitForTimeout(1000);
  assert.equal(webFakes.calls.length, off, 'off: no requests');
  assert.match(await text(p, '#web-results .wr-status'), /已关闭/);
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-web-search')), 'off');
  await p.check('#web-results .wr-toggle input');
  await finish(p);
  // OpenAlex's free daily budget used up: papers come from Crossref.
  // Keep the 429 local to this page, even if a timeout interrupts the assertion.
  const q = await open({ openalex429: true });
  await go(q, '/index.html?q=electrolyte');
  await q.waitForFunction(() => [...document.querySelectorAll('#web-results .wr-src')].some((s) => s.textContent === 'Crossref'), null, { polling: 50, timeout: 8000 });
  await q.setViewportSize({ width: 390, height: 800 });
  assert.ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');
  await finish(q);
});

check('web search for Pro: general web results come through the account service; free accounts are pointed to Pro', async () => {
  const p = await open();
  await go(p, '/pro/account.html');
  await signIn(p, 'pro@example.com');
  await go(p, '/index.html?q=pyscf');
  // Plenty of catalogue hits: the web list starts folded at three, so open it before looking for the web page.
  await p.waitForFunction(() => /共 4 条/.test(document.querySelector('#web-results .wr-status')?.textContent || ''), null, { polling: 50, timeout: 8000 });
  if (await p.isVisible('#web-results .wr-more')) await p.click('#web-results .wr-more');
  assert.ok(await p.$$eval('#web-results .wr-src', (s) => s.some((x) => x.textContent === 'Brave')), 'a Brave web result');
  assert.match(await text(p, '#web-results .wr-note'), /你是 Pro 支持者/);
  await finish(p);
  const f = await open();
  await go(f, '/pro/account.html');
  await signIn(f, 'webfree@example.com');
  await go(f, '/index.html?q=pyscf');
  await f.waitForSelector('#web-results .wr-item');
  await f.waitForFunction(() => {
    const line = document.querySelector('#web-results .wr-status')?.textContent;
    return line?.includes('共 3 条') && !line.includes('正在联网搜索');
  }, null, { polling: 50, timeout: 8000 });
  assert.ok(!(await f.$$eval('#web-results .wr-src', (s) => s.some((x) => x.textContent === 'Brave'))), 'no web results for a free account');
  assert.equal(await f.getAttribute('#web-results .wr-pro a', 'href'), 'pro/index.html');
  await finish(f);
});

check('hosted AI: a long conversation sends less history and still counts once', async () => {
  const p = await open();
  const sent = [];
  p.on('request', (r) => { if (r.url().endsWith('/ai/chat') && r.method() === 'POST') sent.push(JSON.parse(r.postData()).messages); });
  await go(p, '/pro/account.html');
  await signIn(p, 'admin@example.com');
  await p.click('#open-ai');
  await p.waitForSelector('.cai-drawer[data-open=true]');
  const before = Number(await text(p, '#quota-used'));
  await p.evaluate(() => window.ChemAI.chat({ provider: 'hosted', maxTokens: 4096, messages: [
    { role: 'system', content: 'system prompt' },
    { role: 'user', content: 'old question' }, { role: 'assistant', content: 'x'.repeat(9000) },
    { role: 'user', content: 'newer question' }, { role: 'assistant', content: 'y'.repeat(9000) },
    { role: 'user', content: 'newest question' },
  ] }));
  await p.waitForFunction((n) => Number(document.getElementById('quota-used').textContent) > n, before);
  assert.equal(Number(await text(p, '#quota-used')), before + 1);
  const [messages] = sent;
  assert.equal(messages[0].content, 'system prompt');
  assert.equal(messages.at(-1).content, 'newest question');
  assert.ok(messages.reduce((n, m) => n + m.content.length, 0) <= 12000, 'history trimmed');
  assert.ok(messages.some((m) => m.content.startsWith('y')), 'the most recent answer is kept');
  await finish(p);
});

check('Pro pages: no serious accessibility problems in light or dark', async () => {
  const problems = [];
  const semanticRules = new Set(['aria-allowed-role', 'landmark-unique']);
  for (const colorScheme of ['light', 'dark']) {
    const p = await open({ colorScheme });
    const scan = async (name, onlySemantic = false) => {
      await p.waitForTimeout(400); // colour transitions finish
      await p.addScriptTag({ path: fileURLToPath(new URL('./node_modules/axe-core/axe.min.js', import.meta.url)) });
      const found = await p.evaluate(async ({ onlySemantic: semanticOnly, rules }) => {
        const opts = semanticOnly
          ? { runOnly: { type: 'rule', values: rules }, resultTypes: ['violations'] }
          : { resultTypes: ['violations'] };
        return (await window.axe.run(document, opts)).violations
          .filter((v) => semanticOnly || v.impact === 'serious' || v.impact === 'critical' || rules.includes(v.id))
          .flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target[0]} ${n.any[0]?.data?.contrastRatio ?? ''} ${n.any[0]?.data?.fgColor ?? ''} on ${n.any[0]?.data?.bgColor ?? ''}`));
      }, { onlySemantic, rules: [...semanticRules] });
      problems.push(...found.map((f) => `${colorScheme} ${name}: ${f}`));
    };
    await go(p, '/pro/index.html');
    await scan('pricing');
    await go(p, '/pro/account.html');
    await scan('sign-in');
    await signIn(p, 'admin@example.com');
    await p.waitForSelector('#card-list li');
    await scan('account');
    await go(p, '/news/');
    await scan('news', true);
    await go(p, '/train/');
    await scan('train');
    await p.context().close();
  }
  assert.deepEqual(problems, []);
});

check('gold badges and subapp labels meet >= 4.5:1 contrast in light and dark', async () => {
  const measureContrast = async (page, selector) => page.evaluate((sel) => {
    const parseColor = (str) => {
      const m = str && str.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const parts = m[1].replace(/\//g, ' ').trim().split(/[\s,]+/).map(Number);
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 && !Number.isNaN(parts[3]) ? parts[3] : 1 };
    };
    const composite = (fg, bg) => {
      const a = fg.a + bg.a * (1 - fg.a);
      if (a === 0) return { r: 0, g: 0, b: 0, a: 0 };
      return {
        r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
        g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
        b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
        a,
      };
    };
    const lum = ({ r, g, b }) => [r, g, b].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    }).reduce((acc, v, i) => acc + v * [0.2126, 0.7152, 0.0722][i], 0);
    const ratioOf = (c1, c2) => {
      const l1 = lum(c1), l2 = lum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const effectiveBg = (el) => {
      const layers = [];
      for (let cur = el; cur; cur = cur.parentElement) {
        const bg = parseColor(getComputedStyle(cur).backgroundColor);
        if (bg && bg.a > 0) layers.push(bg);
      }
      return layers.reverse().reduce((acc, layer) => composite(layer, acc), { r: 255, g: 255, b: 255, a: 1 });
    };
    const effectiveOpacity = (el) => {
      let op = 1;
      for (let cur = el; cur; cur = cur.parentElement) op *= parseFloat(getComputedStyle(cur).opacity || '1');
      return op;
    };
    const els = [...document.querySelectorAll(sel)].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    return els.map((el) => {
      const cs = getComputedStyle(el);
      const isSvgText = el instanceof SVGElement;
      const fgRaw = parseColor(isSvgText ? cs.fill : cs.color);
      const bg = effectiveBg(el);
      const op = effectiveOpacity(el);
      const fg = composite({ ...fgRaw, a: fgRaw.a * op }, bg);
      let filtered = false;
      for (let cur = el; cur; cur = cur.parentElement) {
        const f = getComputedStyle(cur).filter;
        if (f && f !== 'none') { filtered = true; break; }
      }
      return { text: el.textContent.trim().slice(0, 32), ratio: Number(ratioOf(fg, bg).toFixed(2)), filtered };
    });
  }, selector);

  const assertPass = (items, label) => {
    assert.ok(items.length > 0, `expected visible elements for ${label}`);
    for (const item of items) {
      assert.ok(item.ratio >= 4.5, `${label} ("${item.text}") contrast ${item.ratio}:1 < 4.5:1`);
    }
  };

  const owner = await chatPerson('admin@example.com', 'Owner_contrast');
  try {
    for (const colorScheme of ['light', 'dark']) {
      // 1. .cr-up-new (desktop & mobile)
      const returning = () => {
        if (!sessionStorage.getItem('seeded')) {
          sessionStorage.setItem('seeded', '1');
          localStorage.setItem('molastria-dft', JSON.stringify({ seen: ['why'] }));
        }
      };
      for (const [vpName, viewport] of [['desktop', { width: 1280, height: 900 }], ['mobile', { width: 390, height: 844 }]]) {
        const p = await open({ colorScheme, viewport, init: returning });
        await go(p, '/dft/index.html');
        await p.click('#cr-acct');
        await p.waitForSelector('.cr-acct-pop.open [data-updates] .cr-up-new');
        await p.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('.cr-acct-pop')).opacity) >= 0.99);
        assertPass(await measureContrast(p, '.cr-acct-pop [data-updates] .cr-up-new'), `${colorScheme} ${vpName} .cr-up-new`);
        await finish(p);
      }

      // 2. .tag.new on /train/
      const tr = await open({ colorScheme });
      await go(tr, '/train/');
      await tr.waitForSelector('.tag.new');
      assertPass(await measureContrast(tr, '.tag.new'), `${colorScheme} /train/ .tag.new`);
      await finish(tr);

      // 3. .ch-badge and .ch-owner on /chat/
      const ch = await open({ colorScheme });
      await go(ch, '/chat/index.html#r-lobby');
      await ch.waitForSelector('a.ch-room[data-room="lobby"][aria-current="true"]');
      const msgText = `contrast-${colorScheme}-${randomBytes(2).toString('hex')}`;
      await owner.say('study', msgText);
      await ch.waitForSelector('a.ch-room[data-room="study"] .ch-badge');
      assertPass(await measureContrast(ch, 'a.ch-room[data-room="study"] .ch-badge'), `${colorScheme} /chat/ .ch-badge`);
      await ch.click('a.ch-room[data-room="study"]');
      await chatSaid(ch, msgText);
      await ch.waitForSelector('.ch-owner');
      assertPass(await measureContrast(ch, '.ch-owner'), `${colorScheme} /chat/ .ch-owner`);
      await finish(ch);

      // 4. .wb-tab[aria-selected=true] b on /workbench/
      const wb = await open({ colorScheme });
      await go(wb, '/workbench/index.html');
      await wb.waitForSelector('.wb-tab[aria-selected=true] b');
      assertPass(await measureContrast(wb, '.wb-tab[aria-selected=true] b'), `${colorScheme} /workbench/ .wb-tab[aria-selected=true] b`);
      await finish(wb);

      // 5. .me-wd.future on /me/ (pin clock to Wednesday so future weekdays always render)
      const me = await open({
        colorScheme,
        init: () => {
          const fixed = new Date('2026-12-30T12:00:00').valueOf();
          const OrigDate = Date;
          class MockDate extends OrigDate {
            constructor(...a) { super(...(a.length ? a : [fixed])); }
            static now() { return fixed; }
          }
          globalThis.Date = MockDate;
        },
      });
      await go(me, '/me/index.html');
      await me.waitForSelector('.me-wd.future');
      assertPass(await measureContrast(me, '.me-wd.future'), `${colorScheme} /me/ .me-wd.future`);
      await finish(me);

      // 6. .metrics strong span and figure.hero-art svg text on /atlas/
      const at = await open({ colorScheme });
      await go(at, '/atlas/index.html');
      await at.waitForSelector('.metrics strong span');
      assertPass(await measureContrast(at, '.metrics strong span'), `${colorScheme} /atlas/ .metrics strong span`);
      const svgTexts = await measureContrast(at, 'figure.hero-art svg text');
      assertPass(svgTexts, `${colorScheme} /atlas/ figure.hero-art svg text`);
      for (const item of svgTexts) {
        assert.equal(item.filtered, false, `${colorScheme} /atlas/ SVG text ("${item.text}") must not be CSS-filtered`);
      }
      await finish(at);
    }
  } finally {
    owner.close();
  }
});

check('email code sign-in and group members', async () => {
  const p = await open();
  await go(p, '/pro/account.html');
  await signIn(p, 'PI@example.com');
  assert.equal(await text(p, '#plan-badge'), '课题组');
  await p.fill('#member-email', 'student@lab.edu');
  await p.click('#member-form button');
  await p.waitForFunction(() => document.getElementById('member-list').textContent.includes('student@lab.edu'));
  await p.click('[data-member="student@lab.edu"]');
  await p.waitForFunction(() => !document.getElementById('member-list').textContent.includes('student@lab.edu'));
  await finish(p);
});

check('an address with no subscription signs in as a free account: digest, a daily AI allowance and the hosted provider', async () => {
  const p = await open();
  await go(p, '/pro/account.html');
  await signIn(p, 'nobody@example.com');
  assert.equal(await text(p, '#plan-badge'), '免费');
  assert.equal(await p.isVisible('#lapsed-card'), true);
  assert.equal(await p.isVisible('#digest-card'), true, 'weekly picks for every account');
  assert.equal(await p.isVisible('#quota-card'), true);
  assert.equal(await text(p, '#quota-limit'), '5');
  assert.match(await text(p, '#quota-reset'), /24 小时/);
  await p.click('#open-ai');
  await p.waitForSelector('.cai-drawer[data-open=true]');
  assert.equal(await p.evaluate(() => window.ChemAI.settings().provider), 'hosted');
  await finish(p);
});

check('VIP cards: issue, invitation link, stacking, revoke', async () => {
  const admin = await open();
  await go(admin, '/pro/account.html');
  await signIn(admin, 'admin@example.com');
  assert.equal(await text(admin, '#plan-badge'), '站长');
  assert.equal(await admin.isVisible('#admin-card'), true);
  await admin.evaluate(() => { navigator.clipboard.writeText = (t) => { window.__clip = t; return Promise.resolve(); }; });
  await admin.fill('#card-count', '2');
  await admin.selectOption('#card-days', '30');
  await admin.click('#card-form button[type=submit]');
  await admin.waitForSelector('#card-list li.new');
  const codes = await admin.$$eval('#card-list li.new code', (els) => els.map((e) => e.textContent));
  assert.equal(codes.length, 2);
  await admin.click(`[data-copy="${codes[0]}"]`);
  await admin.waitForFunction(() => !!window.__clip);
  const link = /\?card=(VIP-[A-Z0-9-]+)/.exec(await admin.evaluate(() => window.__clip))[1];
  assert.equal(link, codes[0]);

  const friend = await open();
  await go(friend, `/pro/account.html?card=${link}`);
  assert.equal(await friend.inputValue('#login-card'), codes[0]);
  await signIn(friend, 'friend@uni.edu');
  assert.equal(await text(friend, '#plan-badge'), 'VIP');
  assert.equal(await friend.isVisible('#admin-card'), false, 'friend must not see the admin card');
  const first = await text(friend, '#plan-line');
  await friend.fill('#redeem-code', codes[1]);
  await friend.click('#redeem-form button');
  await friend.waitForFunction((before) => document.getElementById('plan-line').textContent !== before, first);
  const stacked = await text(friend, '#plan-line');

  await admin.reload({ waitUntil: 'networkidle' });
  await admin.waitForSelector('#card-list code');
  assert.match(await admin.$eval(`#card-list li:has(code:text("${codes[0]}")) small`, (e) => e.textContent), /friend@uni\.edu/);
  await admin.click(`[data-revoke="${codes[0]}"]`);
  await admin.waitForFunction((c) => [...document.querySelectorAll('#card-list li.off code')].some((e) => e.textContent === c), codes[0]);
  await friend.reload({ waitUntil: 'networkidle' });
  await friend.waitForFunction((was) => { const t = document.getElementById('plan-line').textContent; return t && t !== was; }, stacked);
  assert.equal(await text(friend, '#plan-line'), first, 'revoking takes off only that card');
  await finish(admin);
  await finish(friend);
});

check('AI drawer: drag to resize, width kept, double-click restores', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  await go(p, '/index.html');
  const openDrawer = async () => { await p.click('#cr-ai'); await p.waitForSelector('.cai-drawer[data-open=true] .cai-grip:not([inert])'); };
  const width = () => p.$eval('.cai-drawer', (e) => e.getBoundingClientRect().width);
  await openDrawer();
  assert.equal(await width(), 460);
  const g = await (await p.$('.cai-grip')).boundingBox();
  await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await p.mouse.down();
  await p.mouse.move(g.x - 200, g.y + g.height / 2, { steps: 8 });
  await p.mouse.up();
  const dragged = await width();
  assert.ok(dragged > 640, `dragged to ${dragged}`);
  await p.reload({ waitUntil: 'networkidle' });
  await openDrawer();
  assert.equal(await width(), dragged);
  await p.dblclick('.cai-grip');
  assert.equal(await width(), 460);
  assert.equal(await p.getAttribute('.cai-grip', 'aria-valuenow'), '460');
  const widthBtn = '.cai-drawer [data-act="width"]';
  await p.click(widthBtn);
  assert.equal(await width(), 680);
  assert.equal(await p.getAttribute('.cai-grip', 'aria-valuenow'), '680');
  assert.match(await p.getAttribute(widthBtn, 'aria-label'), /680/);
  await p.click(widthBtn);
  assert.equal(await width(), 920);
  assert.equal(await p.getAttribute('.cai-grip', 'aria-valuenow'), '920');
  await p.reload({ waitUntil: 'networkidle' });
  await openDrawer();
  assert.equal(await width(), 920);
  assert.equal(await p.getAttribute('.cai-grip', 'aria-valuenow'), '920');
  await p.click(widthBtn);
  assert.equal(await width(), 360);
  assert.equal(await p.getAttribute('.cai-grip', 'aria-valuenow'), '360');
  await p.click(widthBtn);
  assert.equal(await width(), 460);
  assert.equal(await p.getAttribute('.cai-grip', 'aria-valuenow'), '460');
  await finish(p);
  const phone = await open({ viewport: { width: 390, height: 844 } });
  await go(phone, '/index.html');
  await phone.click('#cr-ai');
  await phone.waitForSelector('.cai-drawer[data-open=true]');
  assert.equal(await phone.isVisible('.cai-grip'), false);
  assert.equal(await phone.isVisible('.cai-width-btn'), false);
  await finish(phone);
});

check('PreprintRadar: loads in its frame and follows the site theme', async () => {
  const p = await open();
  await go(p, '/radar/index.html');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=radar]', 'aria-current'), 'page');
  const f = p.frame({ url: /radar\/app\/index\.html/ });
  await f.waitForSelector('#nav a');
  assert.deepEqual(await f.$$eval('#nav a', (a) => a.map((x) => x.textContent.trim())), ['推荐', '搜索', '兴趣主题', '我的收藏', '设置']);
  const light = await f.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await p.click('#cr-theme');
  await p.waitForFunction(() => document.getElementById('radar-frame').contentDocument.documentElement.dataset.theme === 'dark');
  assert.notEqual(await f.evaluate(() => getComputedStyle(document.body).backgroundColor), light);
  if (NET) {
    await f.click('#nav a:nth-child(2)');
    await f.fill('#sq', 'density functional');
    await f.press('#sq', 'Enter');
    await f.waitForSelector('.paper', { timeout: 45000 });
  }
  await finish(p);
});

check('OpenChemIndex: homepage handoff, real catalogue records, bilingual filters and mobile pagination', async () => {
  const p = await open();
  await go(p, '/index.html?q=pyscf#catalog');
  assert.equal(await p.evaluate(() => performance.getEntriesByType('resource').some(r => r.name.includes('open-chem-index/'))), false);
  assert.equal(await p.getAttribute('#software-query', 'href'), 'open-chem-index/index.html?q=pyscf');
  await p.click('#software-query');
  await p.waitForSelector('#browser:not([hidden])');
  assert.equal(await p.inputValue('#query'), 'pyscf');
  const first = p.locator('.entry').first();
  assert.equal(await first.locator('h3 a').getAttribute('href'), 'https://github.com/pyscf/pyscf');
  await p.fill('#query', 'psi4');
  await p.selectOption('#domain', 'quantum-chemistry');
  await p.selectOption('#platform', 'github');
  await p.click('[data-view="known"]');
  assert.equal(new URL(p.url()).searchParams.get('view'), 'known');
  await p.context().route('**/open-chem-index/views/known.json', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue();
  });
  await p.reload();
  assert.equal(await p.inputValue('#domain'), 'quantum-chemistry');
  assert.equal(await p.getAttribute('[data-view="known"]', 'aria-pressed'), 'true');
  await p.waitForSelector('#browser:not([hidden])');
  if (process.env.MOLASTRIA_SHOTS) await p.screenshot({ path: join(process.env.MOLASTRIA_SHOTS, 'openchem-zh.png') });
  await first.locator('aside a').click();
  await p.waitForSelector('#details[open]');
  assert.match(await text(p, '#detail-title'), /psi4/i);
  await finish(p);

  const mobile = await open({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  await go(mobile, '/open-chem-index/index.html?lang=en&q=Multiwfn&platform=academic-web');
  assert.equal(await mobile.locator('.entry h3 a').first().innerText(), 'academic:Multiwfn');
  assert.match(await mobile.locator('.entry h3 a').first().getAttribute('href'), /sobereva.com\/multiwfn/i);
  assert.equal(await text(mobile, '#query-label'), 'Search software');
  if (process.env.MOLASTRIA_SHOTS) await mobile.screenshot({ path: join(process.env.MOLASTRIA_SHOTS, 'openchem-en.png') });
  await mobile.fill('#query', 'zzzz-no-such-project');
  await mobile.waitForSelector('#empty:not([hidden])');
  assert.equal(await mobile.isVisible('#empty'), true);
  await mobile.click('#reset');
  assert.equal(await mobile.locator('.entry').count(), 30);
  const top = await mobile.locator('.entry h3').first().innerText();
  await mobile.click('#next');
  await mobile.waitForURL(url => url.searchParams.get('page') === '2');
  assert.notEqual(await mobile.locator('.entry h3').first().innerText(), top);
  assert.match(mobile.url(), /page=2/);
  await mobile.click('[data-view="new"]');
  assert.ok(await mobile.locator('.entry').count() > 0);
  assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
  await finish(mobile);
});

check('OpenChemIndex: sharded bootstrap payload stays under 500 KiB and loads partitioned views, facets, and worker search lazily', async () => {
  const p = await open();
  const responses = [];
  p.on('response', (res) => responses.push(res));
  await go(p, '/open-chem-index/index.html');
  await p.waitForSelector('#browser:not([hidden])');
  assert.equal(await p.locator('.entry').count(), 30);
  const initialSizes = await Promise.all(responses.map((res) => res.body().then((body) => body.length, () => 0)));
  const initialTotal = initialSizes.reduce((sum, bytes) => sum + bytes, 0);
  assert.ok(initialTotal < 500 * 1024, `expected default load under 500 KiB, got ${(initialTotal / 1024).toFixed(1)} KiB`);
  assert.equal(responses.some(r => r.url().includes('catalog-meta.json')), true, 'should fetch catalog-meta.json');
  assert.equal(responses.some(r => r.url().includes('/search/c-')), false, 'should not fetch search chunks on default load');
  assert.equal(responses.some(r => r.url().includes('/views/')), false, 'should not fetch views on default load');
  assert.equal(responses.some(r => r.url().includes('catalog-facets.json')), false, 'should not fetch facets on default load');
  assert.equal(responses.some(r => r.url().includes('/shards/')), false, 'should not fetch any shard on default load');

  const top1 = await p.locator('.entry h3').first().innerText();
  await p.click('#next');
  await p.waitForFunction((prev) => document.querySelector('.entry h3')?.textContent !== prev, top1);
  assert.equal(responses.some(r => r.url().includes('shards/p-000.json')), true, 'should fetch shards/p-000.json on page 2');
  assert.equal(responses.some(r => r.url().includes('/search/c-')), false, 'should still not fetch search chunks on unfiltered page 2');

  await p.click('[data-view="known"]');
  await p.waitForFunction(() => document.querySelector('[data-view="known"]')?.getAttribute('aria-pressed') === 'true' && document.getElementById('loading')?.hidden === true);
  assert.equal(responses.some(r => r.url().includes('views/known.json')), true, 'known toggle should fetch views/known.json');
  assert.equal(responses.some(r => r.url().includes('/search/c-')), false, 'known toggle must not fetch search chunks');

  await p.click('[data-view="new"]');
  await p.waitForFunction(() => document.querySelector('[data-view="new"]')?.getAttribute('aria-pressed') === 'true' && document.getElementById('loading')?.hidden === true);
  assert.equal(responses.some(r => r.url().includes('views/new.json')), true, 'new toggle should fetch views/new.json');
  assert.equal(responses.some(r => r.url().includes('/search/c-')), false, 'new toggle must not fetch search chunks');

  await p.click('#reset');
  await p.selectOption('#domain', 'quantum-chemistry');
  await p.waitForFunction(() => document.getElementById('loading')?.hidden === true && document.querySelectorAll('.entry').length > 0);
  assert.equal(responses.some(r => r.url().includes('catalog-facets.json')), true, 'domain filter should fetch catalog-facets.json');
  assert.equal(responses.some(r => r.url().includes('/search/c-')), false, 'domain filter without text must not fetch search chunks');

  await p.click('#reset');
  await p.fill('#query', 'pyscf');
  await p.waitForFunction(() => document.querySelector('.entry h3 a')?.getAttribute('href') === 'https://github.com/pyscf/pyscf');
  assert.equal(responses.some(r => r.url().includes('search-worker.js')), true, 'full-text search should load search-worker.js');
  await finish(p);
});

check('research atlas: the copied site loads in its frame, follows the theme, mirrors its page in the address and opens other sites outside', async () => {
  const p = await open();
  await go(p, '/research-atlas/index.html#/cn-top20/');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=research]', 'aria-current'), 'page');
  const f = p.frame({ url: /research-atlas\/app\/cn-top20\// });
  await f.waitForSelector('.rank-tbl tbody tr');
  assert.equal(await f.$$eval('.rank-tbl tbody tr', (r) => r.length), 20);
  assert.equal(await f.evaluate(() => document.documentElement.dataset.embed), '1', 'the atlas knows it is embedded');
  assert.equal(await f.locator('.ra-theme').count(), 0, 'no second light/dark switch inside');
  await p.click('#cr-theme');
  await p.waitForFunction(() => document.getElementById('atlas-frame').contentDocument.documentElement.dataset.theme === 'dark');
  await f.click('.rank-tbl tbody tr');
  await p.waitForFunction(() => /^#\/cn-top20\/#A\d+$/.test(location.hash));
  await f.click('.ra-pill[data-key=schools]');
  await f.waitForSelector('.ra-pop:not([hidden]) .ra-sch li');
  // The atlas adds schools over time: the list must show every school in its nav.js, and at least the first 20.
  const nSchools = await f.evaluate(() => window.RA_NAV.SCHOOLS.length);
  assert.ok(nSchools >= 20, 'the atlas lists at least 20 schools');
  assert.equal(await f.$$eval('.ra-pop .ra-sch li', (l) => l.length), nSchools, 'the school list');
  await p.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(u); return null; }; });
  await f.evaluate(() => { const a = document.createElement('a'); a.href = 'https://openalex.org/'; a.textContent = 'x'; document.body.append(a); a.click(); });
  assert.deepEqual(await p.evaluate(() => window.__opened), ['https://openalex.org/'], 'other sites open outside the frame');
  assert.match(f.url(), /research-atlas\/app\//, 'the frame stayed on the atlas');
  // The typeface from the display panel reaches the atlas, also after a link inside the frame.
  await p.evaluate(() => { document.documentElement.dataset.font = 'serif'; });
  await p.waitForFunction(() => document.getElementById('atlas-frame').contentDocument.documentElement.dataset.raFont === 'serif');
  await Promise.all([p.waitForEvent('framenavigated', { predicate: (fr) => /schools\/mit\/$/.test(fr.url()) }), f.evaluate(() => { location.href = '../schools/mit/'; })]);
  const mit = p.frame({ url: /research-atlas\/app\/schools\/mit\// });
  await mit.waitForSelector('h1');
  // The host sends the typeface again once the new page has loaded (postMessage), so wait for it rather than read it at once: under load it lands after the h1.
  await mit.waitForFunction(() => document.documentElement.dataset.raFont === 'serif', null, { timeout: 5000 }).catch(() => {});
  assert.equal(await mit.evaluate(() => document.documentElement.dataset.raFont), 'serif', 'the typeface survives a link inside the frame');
  await finish(p);
  // In English the atlas is translated by the site's own i18n.js with the atlas dictionary.
  const e = await open();
  await go(e, '/research-atlas/index.html?lang=en#/');
  const ef = e.frame({ url: /research-atlas\/app\// });
  await ef.waitForFunction(() => document.documentElement.lang === 'en' && !document.documentElement.dataset.i18n);
  assert.match(await ef.textContent('.hero h1, h1'), /Research Atlas/);
  const left = await ef.evaluate(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), out = []; for (let n = w.nextNode(); n; n = w.nextNode()) if (/[\u3400-\u9fff]/.test(n.nodeValue) && !n.parentElement.closest('script,style')) out.push(n.nodeValue.trim()); return out; });
  assert.deepEqual(left, [], 'no Chinese left on the English home page');
  await finish(e);

  // Query parameters on Canada hero links, language toggles, deep links and in-frame filter updates stay mirrored.
  const q = await open();
  await go(q, '/research-atlas/index.html');
  const home = q.frame({ url: /research-atlas\/app\/\?/ });
  await home.waitForSelector('a[href="canada/?scope=new#directory"]');
  await Promise.all([
    q.waitForEvent('framenavigated', { predicate: (fr) => /research-atlas\/app\/canada\//.test(fr.url()) }),
    home.click('a[href="canada/?scope=new#directory"]'),
  ]);
  const ca = q.frame({ url: /research-atlas\/app\/canada\// });
  await ca.waitForSelector('#scope');
  await q.waitForFunction(() => location.hash === '#/canada/?scope=new#directory');
  assert.equal(await ca.locator('#scope').inputValue(), 'new', 'Canada hero link applies scope=new');
  // Switching language via #cr-lang reloads the wrapper while preserving query state and fragment.
  await Promise.all([q.waitForNavigation({ waitUntil: 'networkidle' }), q.click('#cr-lang')]);
  const caEn = q.frame({ url: /research-atlas\/app\/canada\// });
  await caEn.waitForSelector('#scope');
  await q.waitForFunction(() => document.documentElement.lang === 'en' && location.hash === '#/canada/?scope=new#directory');
  assert.equal(await caEn.locator('#scope').inputValue(), 'new', 'scope=new survives #cr-lang reload');
  // In-frame filter updates via history.replaceState mirror into location.hash without host params.
  await caEn.selectOption('#province', 'ON');
  await q.waitForFunction(() => location.hash.includes('scope=new') && location.hash.includes('province=ON'));
  assert.equal(/[?&](embed|lang|theme|font)=/.test(await q.evaluate(() => location.hash)), false, 'host params do not leak into mirrored hash');
  await finish(q);

  // Direct query deep links (including percent-encoded non-ASCII search queries) and Schools filter updates.
  const d = await open();
  await go(d, '/research-atlas/index.html#/canada/?mode=people&lang=en#directory');
  const dCa = d.frame({ url: /research-atlas\/app\/canada\// });
  await dCa.waitForSelector('#mode [data-mode="people"]');
  assert.equal(await dCa.getAttribute('#mode [data-mode="people"]', 'aria-pressed'), 'true', 'deep link opens Canada people mode');
  assert.equal(await dCa.evaluate(() => new URLSearchParams(location.search).get('lang')), '', 'host lang overrides stale hash lang');
  await d.waitForFunction(() => location.hash === '#/canada/?mode=people#directory');
  await finish(d);

  const s = await open();
  await go(s, '/research-atlas/index.html#/schools/?country=CA&q=%E5%A4%9A%E4%BC%A6%E5%A4%9A');
  const dSch = s.frame({ url: /research-atlas\/app\/schools\// });
  await dSch.waitForSelector('#find-school');
  assert.equal(await dSch.getAttribute('.seg button[data-f="CA"]', 'aria-pressed'), 'true', 'deep link applies Schools country filter');
  assert.equal(await dSch.locator('#find-school').inputValue(), '多伦多', 'percent-encoded non-ASCII q survives wrapper');
  await dSch.click('.seg button[data-f="US"]');
  await dSch.fill('#find-school', 'MIT');
  await s.waitForFunction(() => location.hash === '#/schools/?country=US&q=MIT');
  await finish(s);
});

check('PreprintRadar in the desktop app: notifications reach the system through the app, not the WebView', async () => {
  // macOS's WKWebView has no Notification API, so the frame starts without one; desktop/src-tauri/src/notify.rs
  // runs in every frame and sends notifications to the app, which is faked here (top window only, as in the app).
  const NOTIFY = readFileSync(new URL('../../desktop/src-tauri/src/notify.rs', import.meta.url), 'utf8').match(/r#"([\s\S]*?)"#;/)[1];
  const p = await open({ init: () => {
    try { delete window.Notification; } catch { /* keep going */ }
    if (window !== window.top) return;
    window.__MOLASTRIA_DESKTOP__ = true;
    window.__calls = [];
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, a) => {
      window.__calls.push([cmd, a]);
      if (cmd === 'plugin:notification|is_permission_granted') return true;
      if (cmd === 'plugin:notification|request_permission') return 'granted';
      return null;
    } };
  } });
  await p.context().addInitScript({ content: NOTIFY });
  await go(p, '/radar/index.html');
  const f = p.frame({ url: /radar\/app\/index\.html/ });
  await f.waitForSelector('#nav a');
  await f.evaluate(() => { location.hash = '#/settings'; });
  await f.click('[data-act=notify-test]');
  await f.waitForFunction(() => document.body.innerText.includes('已发送测试通知'));
  const sent = await p.evaluate(() => window.__calls.filter(([c]) => c === 'plugin:notification|notify').map(([, a]) => a.options));
  assert.deepEqual(sent, [{ title: '预印本雷达：测试通知', body: '页面开着时，自动推荐有新文章会这样提醒你。' }]);
  assert.equal(await f.evaluate(() => Notification.permission), 'granted');
  await finish(p);
});

check('desktop app on macOS: the handbook\'s print button opens the system print dialog through the app', async () => {
  // WKWebView ignores window.print(); the app's start-up script (desktop/src-tauri/src/main.rs) hands it to print_page.
  const INIT = readFileSync(new URL('../../desktop/src-tauri/src/main.rs', import.meta.url), 'utf8').match(/const INIT_SCRIPT: &str = r#"([\s\S]*?)"#;/)[1];
  const p = await open({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 15_6) AppleWebKit/605.1.15 (KHTML, like Gecko)',
    init: () => {
      if (window !== window.top) return;
      window.__calls = [];
      window.__TAURI_INTERNALS__ = { invoke: async (cmd, a) => { window.__calls.push([cmd, a]); return null; } };
    },
  });
  await p.context().addInitScript({ content: INIT });
  await go(p, '/manual/index.html');
  await p.click('#print-guide');
  assert.ok((await p.evaluate(() => window.__calls.map(([c]) => c))).includes('print_page'), 'print went to the app');
  await finish(p);
});

check('playground calculator (QChem Web): loads in its frame, computes a quantum dot, and follows the site language', async () => {
  const p = await open();
  await go(p, '/qchem/index.html#qd'); // a hash the playground does not know goes to the calculator
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=qchem]', 'aria-current'), 'page');
  assert.equal(await p.getAttribute('#play-tabs a[data-view=lab]', 'aria-current'), 'page');
  const f = p.frame({ url: /qchem\/app\/index\.html/ });
  await f.waitForSelector('#tabs button');
  assert.deepEqual(await f.$$eval('#tabs button', (b) => b.map((x) => x.textContent.trim())), ['电子结构', '量子计算', '量子点', '对拍与说明']);
  // embed=1 hides the frame's own language switch; the site's switch is the only one.
  assert.equal(await f.isVisible('#langBtn'), false);
  await f.waitForFunction(() => /eV/.test(document.getElementById('qdCards').textContent), null, { timeout: 10000 });
  await go(p, '/qchem/index.html?lang=en#qd');
  const en = p.frame({ url: /qchem\/app\/index\.html\?embed=1&lang=en/ });
  await en.waitForFunction(() => /eV/.test(document.getElementById('qdCards').textContent), null, { timeout: 10000 });
  const left = await en.evaluate(() => (document.getElementById('tabs').innerText + document.getElementById('view-qd').innerText).match(/[^\n]*[㐀-鿿][^\n]*/g));
  assert.equal(left, null, `Chinese left in the English frame: ${left}`);
  await finish(p);
});

check('playground: overview, then each game plays by its rules (configuration, spectrum, tunnelling, orbitals, rings, box)', async () => {
  const p = await open();
  await go(p, '/qchem/index.html');
  await ensureMega(p);
  assert.equal((await text(p, '.cr-mega a[data-id=qchem]')).trim().startsWith('游乐场'), true, 'nav label');
  assert.equal(await p.locator('.play-card').count(), 21, 'calculator + 20 games in four zones');
  assert.equal(await p.getAttribute('#qchem-frame', 'src'), null, 'the calculator loads only when its tab opens');
  // electron configuration: lithium, built by hand, then a Hund's-rule mistake on nitrogen
  await p.click('#play-tabs a[data-view=config]');
  await p.waitForSelector('.cfg-row');
  const place = async (Z, boxes) => {
    while (Number(await p.$eval('#cfg-el sub', (e) => e.textContent)) !== Z) await p.click('#cfg-new');
    for (const [sub, counts] of Object.entries(boxes)) for (const [i, n] of counts.entries()) for (let k = 0; k < n; k++) await p.click(`.cfg-row[data-s="${sub}"] .cfg-box >> nth=${i}`);
    await p.click('#cfg-check');
    return p.$eval('#cfg-msg', (e) => [e.dataset.tone, e.textContent]);
  };
  let [tone, msg] = await place(3, { '1s': [2], '2s': [1] });
  assert.equal(tone, 'ok', msg);
  [tone, msg] = await place(7, { '1s': [2], '2s': [2], '2p': [2, 1] });
  assert.equal(tone, 'bad'); assert.match(msg, /洪特/);
  // hydrogen spectrum: find the transition for the target line
  await p.click('#play-tabs a[data-view=lines]');
  await p.waitForSelector('#ln-task:not(:empty)'); // tabs switch on hashchange, after the click returns
  const lam = Number((await text(p, '#ln-task')).match(/λ = ([\d.]+)/)[1]);
  const [nu, nl] = await p.evaluate((l) => { const P = window.MOLASTRIA_PLAY; for (let a = 1; a <= 3; a++) for (let b = a + 1; b <= 7; b++) if (Math.abs(P.lineNm(b, a) - l) < 0.01) return [b, a]; }, lam);
  await p.click(`#ln-up button[data-n="${nu}"]`); await p.click(`#ln-low button[data-n="${nl}"]`); await p.click('#ln-emit');
  assert.equal(await p.$eval('#ln-msg', (e) => e.dataset.tone), 'ok');
  assert.match(await text(p, '[data-score=lines]'), /连续答对 1/);
  // tunnelling level 1: a 0.50 nm barrier lets about 10 % through
  await p.click('#play-tabs a[data-view=tunnel]');
  await p.click('#tun-missions button >> nth=0');
  assert.equal(await p.isDisabled('#tun-e'), true, 'level 1 locks the energy');
  await p.$eval('#tun-a', (r) => { r.value = '0.5'; r.dispatchEvent(new Event('input')); });
  assert.match(await text(p, '#tun-msg'), /过关/);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-play')).tunnel[0]), 0, 'progress saved');
  await p.click('#tun-fire');
  await p.waitForFunction(() => /穿过 \d+ 个，弹回 \d+ 个/.test(document.getElementById('tun-msg').textContent), null, { timeout: 8000 });
  // orbitals and rings: answer once each, the answer is marked
  await p.click('#play-tabs a[data-view=orbital]');
  await p.click('#orb-choices .play-choice >> nth=0');
  assert.equal(await p.locator('#orb-choices [data-mark=right]').count(), 1);
  await p.click('#play-tabs a[data-view=ring]');
  await p.click('#ring-choices .play-choice >> nth=0');
  assert.equal(await p.locator('#ring-choices [data-mark=right]').count(), 1);
  assert.match(await text(p, '#ring-read'), /离域能/);
  // particle in a box: tuning the sliders to the target wins
  await p.click('#play-tabs a[data-view=box]');
  await p.click('#box-hint');
  const target = Number((await text(p, '#box-target-v')).match(/\d+/)[0]);
  await p.evaluate((t) => { const P = window.MOLASTRIA_PLAY, n = document.getElementById('box-n'), l = document.getElementById('box-l'); n.value = '8'; l.value = P.boxLengthFor(t, 8).toFixed(2); l.dispatchEvent(new Event('input')); }, target);
  assert.equal(await p.$eval('#box-msg', (e) => e.dataset.tone), 'ok');
  // the overview shows saved progress; the calculator tab loads the frame on first open
  await p.click('#play-tabs a[data-view=home]');
  assert.match(await text(p, '[data-best=tunnel]'), /已过 1 \/ 4 关/);
  await p.click('#play-tabs a[data-view=lab]');
  await p.waitForSelector('#play-lab:not([hidden])');
  assert.match(await p.getAttribute('#qchem-frame', 'src'), /app\/index\.html\?embed=1&lang=zh/);
  await finish(p);
});

check('playground zones 2 and 3: spin filters, Bell game, circuits, error correction, Grover, noise-assisted transfer, Planck units, cube', async () => {
  const p = await open();
  const best = () => p.evaluate(() => JSON.parse(localStorage.getItem('molastria-play') || '{}'));
  const slide = (sel, v) => p.$eval(sel, (r, val) => { r.value = String(val); r.dispatchEvent(new Event('input')); }, v);
  // 07 Stern–Gerlach: level 2, a +x analyser between +z and −z passes 1/4
  await go(p, '/qchem/index.html#play-sg');
  await p.click('#sg-levels button >> nth=1');
  assert.match(await text(p, '#sg-read'), /0%/);
  await slide('#sg-sliders input', 90);
  assert.match(await text(p, '#sg-msg'), /过关！透过率 25/);
  assert.deepEqual((await best()).sg, ['paradox']);
  await p.click('#sg-fire');
  await p.waitForFunction(() => /个到达探测器/.test(document.getElementById('sg-msg').textContent), null, { timeout: 10000 });
  // 08 CHSH: the classical start is 25%; the optimal angles reach the Tsirelson bound and all quantum goals
  await p.click('#play-tabs a[data-view=bell]');
  await p.waitForSelector('#bell-read dd');
  assert.match(await text(p, '#bell-read'), /25%/);
  await p.click('#bell-mode button[data-m=q]');
  for (const [k, v] of [['a0', 0], ['a1', 45], ['b0', 22.5], ['b1', -22.5]]) await slide(`#bell-${k}`, v);
  await p.click('#bell-play');
  assert.match(await text(p, '#bell-read'), /85\.4%|85\.36%/);
  assert.deepEqual([...(await best()).bell].sort(), ['q80', 'q85']);
  // 09 circuits: puzzle 4 (Bell state) in two gates is optimal; the overview counts it
  await p.click('#play-tabs a[data-view=circuit]');
  await p.click('#cir-levels button >> nth=3');
  await p.click('#cir-pal button:has-text("H") >> nth=0');
  await p.click('#cir-pal button[data-g=CNOT] >> nth=0');
  assert.match(await text(p, '#cir-msg'), /正好是最少门数/);
  assert.equal((await best()).circuit.bell, 2);
  // 10 error correction: the decoder's choice is marked; the automatic run reports 1000 rounds
  await p.click('#play-tabs a[data-view=qec]');
  await p.click('#qec-choices .play-choice >> nth=0');
  assert.equal(await p.locator('#qec-choices [data-mark=right]').count(), 1);
  await p.click('#qec-auto');
  assert.match(await text(p, '#qec-msg'), /解码器跑了 1000 轮/);
  // 11 Grover: N = 4, one iteration makes the find certain
  await p.click('#play-tabs a[data-view=grover]');
  await p.click('#gr-sizes button >> nth=0');
  await p.click('#gr-step');
  assert.match(await text(p, '#gr-read'), /100\.00%/);
  await p.click('#gr-measure');
  assert.equal(await p.$eval('#gr-msg', (e) => e.dataset.tone), 'ok');
  // 12 noise-assisted transfer: the dark diamond fails without noise, passes at its optimum
  await p.click('#play-tabs a[data-view=enaqt]');
  await p.click('#en-nets button >> nth=2');
  assert.match(await text(p, '#en-read'), /传递效率 η0%/);
  const s = await p.evaluate(() => { const Q = window.MOLASTRIA_PLAYQ, c = Q.enaqtCurve(Q.networks[2]); return c.indexOf(Math.max(...c)); });
  await slide('#en-g', s);
  await p.click('#en-lock');
  assert.match(await text(p, '#en-msg'), /过关/);
  // 13 Planck units: the answer for length is ħ^(1/2) c^(−3/2) G^(1/2)
  await p.click('#play-tabs a[data-view=planck]');
  await p.click('#pl-targets button >> nth=0');
  for (const [i, n] of [[0, 1], [2, 1]]) for (let k = 0; k < n; k++) await p.click(`#pl-steps .pl-step >> nth=${i} >> button >> nth=1`);
  for (let k = 0; k < 3; k++) await p.click('#pl-steps .pl-step >> nth=1 >> button >> nth=0');
  assert.match(await text(p, '#pl-msg'), /普朗克长度/);
  // 14 cube: answering marks the right corner and moves the streak
  await p.click('#play-tabs a[data-view=cube]');
  await p.click('#cube-go');
  assert.match(await text(p, '[data-score=cube]'), /连续答对 [01]/);
  assert.equal(await p.isDisabled('#cube-go'), true);
  // overview shows progress for the new zones
  await p.click('#play-tabs a[data-view=home]');
  assert.match(await text(p, '[data-best=circuit]'), /已解 1 \/ 10 题/);
  assert.match(await text(p, '[data-best=bell]'), /已达成 2 \/ 3 个目标/);
  await finish(p);
});

check('playground in English: games and canvas labels are translated, no Chinese left', async () => {
  const p = await open();
  for (const v of ['', '#play-box', '#play-config', '#play-tunnel', '#play-ring', '#play-lines', '#play-orbital', '#play-sg', '#play-bell', '#play-circuit', '#play-qec', '#play-grover', '#play-enaqt', '#play-planck', '#play-cube', '#play-wave', '#play-vsepr', '#play-chiral', '#play-miller', '#play-bloch']) {
    await go(p, '/qchem/index.html?lang=en' + v);
    await p.waitForFunction(() => !document.documentElement.dataset.i18n);
    const left = await p.evaluate(() => [...document.querySelectorAll('main .play-view:not([hidden]), #play-tabs')].map((e) => e.innerText).join('\n').match(/[^\n]*[㐀-鿿][^\n]*/g));
    assert.equal(left, null, `${v || 'overview'}: Chinese left: ${left}`);
  }
  assert.equal(await p.evaluate(() => window.ChemI18n.t('能量 (eV)')), 'Energy (eV)', 'canvas text goes through the dictionary');
  await finish(p);
});

check('embedded apps follow the display scale: the frame cancels the page zoom and is scaled so the app gets the narrower viewport', async () => {
  const p = await open({ viewport: { width: 1000, height: 800 }, init: () => { try { localStorage.setItem('molastria-zoom', '1.25'); localStorage.setItem('molastria-text', '1.2'); } catch {} } });
  for (const path of ['/radar/index.html', '/qchem/index.html#lab', '/research-atlas/index.html']) {
    await go(p, path);
    const el = await p.waitForSelector('iframe[data-display-frame]');
    const f = await el.contentFrame();
    await f.waitForLoadState('load');
    const box = await el.boundingBox(), inner = await f.evaluate(() => ({ w: innerWidth, sw: document.documentElement.scrollWidth }));
    assert.ok(Math.abs(box.x + box.width - 1000) <= 2, `${path}: the frame spans the window (${box.x + box.width})`);
    assert.ok(Math.abs(inner.w - Math.round(1000 / 1.5)) <= 3, `${path}: the app lays out at window ÷ 1.5 (${inner.w})`);
    assert.ok(inner.sw <= inner.w + 1, `${path}: no sideways scroll inside the app`);
    assert.ok(box.y + box.height <= 801, `${path}: the frame ends at the bottom of the window (${box.y + box.height})`);
  }
  await finish(p);
});

check('Meta page: Muse reads a sample image, RDKit checks it, and the UMA script follows', async () => {
  // A saved Muse key and a faked Meta Model API reply: one valid and one broken SMILES.
  const p = await open({ init: () => { try { localStorage.setItem('chemhub-ai', JSON.stringify({ provider: 'muse', remember: true, keys: { muse: 'test-key' } })); } catch {} } });
  let sent = null;
  await p.context().route('https://api.meta.ai/**', async (route) => {
    sent = route.request().postDataJSON();
    const content = JSON.stringify({ molecules: [{ name: 'vinylene carbonate', smiles: 'O=C1OC=CO1', confidence: 0.95, note: '' }, { name: 'broken', smiles: 'C1CC(', confidence: 0.2, note: 'cropped' }] });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ model: 'muse-spark-1.3', choices: [{ message: { content } }], usage: { prompt_tokens: 1200, completion_tokens: 80 } }) });
  });
  await p.context().route('https://api.github.com/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ name: 'fairchem-core-9.9.9', html_url: 'https://github.com/facebookresearch/fairchem/releases/tag/x', published_at: '2026-10-27T00:00:00Z' }]) }));
  await p.context().route('https://huggingface.co/api/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ lastModified: '2026-10-27T14:58:57.000Z' }) }));
  await go(p, '/meta/index.html');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=openmodels]', 'aria-current'), 'page');
  // The generator fills in once RDKit has loaded: FEC, IP / EA with the UMA-M single points.
  await p.waitForFunction(() => /C3H3FO3/.test(document.getElementById('u-check').textContent), null, { timeout: 30000 });
  let code = await text(p, '#u-code');
  for (const s of ['get_predict_unit(MODEL', 'task_name="omol"', '"ip_uma_s"', 'uma-m-1p1', 'CATION_SPIN, ANION_SPIN = 2, 2']) assert.ok(code.includes(s), `script lacks ${s}`);
  await p.selectOption('#u-job', 'md');
  code = await text(p, '#u-code');
  assert.ok(code.includes('Langevin(') && !code.includes('csv'), 'md script');
  assert.equal(await p.isVisible('#u-m-wrap'), false);
  // A radical: one unpaired electron gives a doublet by default.
  await p.fill('#u-smiles', 'C[CH2]');
  await p.waitForFunction(() => document.getElementById('u-spin').value === '2');
  assert.equal(await p.getAttribute('#u-check', 'data-bad'), 'false');
  await p.fill('#u-spin', '1');
  await p.dispatchEvent('#u-spin', 'input');
  assert.equal(await p.getAttribute('#u-check', 'data-bad'), 'true');
  // Vision: the sample image goes to Muse as an image part; the broken SMILES is flagged, not trusted.
  await p.click('#v-sample');
  await p.waitForSelector('#v-drop img');
  await p.click('#v-run');
  await p.waitForSelector('.mx-mol');
  assert.equal(sent.model, 'muse-spark-1.3');
  assert.ok(sent.messages[1].content.some((c) => c.type === 'image_url' && /^data:image\/(png|jpeg);base64,/.test(c.image_url.url)), 'image part');
  const tags = await p.$$eval('.mx-mol .tag:first-child', (t) => t.map((x) => x.className));
  assert.deepEqual(tags, ['tag ok', 'tag bad']);
  await p.click('.mx-mol [data-act=uma]');
  assert.equal(await p.inputValue('#u-name'), ''); // a name with spaces is not used as a file name
  await p.waitForFunction(() => /C3H2O3/.test(document.getElementById('u-check').textContent));
  // Catalogue filter and the live release list.
  await p.click('.mx-filter button[data-kind=data]');
  assert.ok(await p.$$eval('#o-grid .mx-item:not([hidden])', (a) => a.length >= 10 && a.every((x) => x.dataset.kind === 'data')));
  await p.fill('#o-q', 'OPoly26');
  assert.equal(await p.$$eval('#o-grid .mx-item:not([hidden])', (a) => a.length), 1);
  await p.waitForFunction(() => /fairchem-core-9\.9\.9/.test(document.getElementById('live-list').textContent));
  await finish(p);
});

check('Meta page in the desktop app: checks Python, runs UMA locally, imports into the AI Lab', async () => {
  // The desktop commands are faked; desktop/src-tauri has the real ones (cargo test covers their input checks).
  const p = await open({ init: () => {
    const env = { python: '3.12.10', executable: 'C:\\envs\\uma\\Scripts\\python.exe', torch: '2.13.0+cu126', cuda: true, gpu: 'NVIDIA GeForce RTX 2080', fairchem: '2.25.0', rdkit: '2026.03.1', hf_login: false, uma_access: null };
    let polls = 0;
    const lines = ['@@STEP Loading uma-s-1p2p1 on cuda', 'neutral: charge +0, multiplicity 1, 12 steps, E = -10.0 eV', 'Downloading 10%', '@@RESULT {"job":"ipea","model":"uma-s-1p2p1","row":{"smiles":"O=C1OCC(F)O1","name":"FEC","ip_uma_s":10.9,"ea_uma_s":-0.31,"ip_uma_m":10.8,"ea_uma_m":-0.29},"files":["uma_results.csv"]}'];
    window.__MOLASTRIA_DESKTOP__ = true;
    window.__fake = { env, started: null };
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, a) => {
      if (cmd === 'uma_find') return [{ python: env.python, executable: env.executable, has_fairchem: true, has_torch: true, has_rdkit: true }];
      if (cmd === 'uma_inspect') return { ...window.__fake.env };
      if (cmd === 'uma_start') { window.__fake.started = a; polls = 0; return 'C:\\runs\\1'; }
      if (cmd === 'uma_poll') {
        if (!window.__fake.started) return { from: 0, lines: [], running: false, exit: null, dir: null };
        polls++;
        const n = Math.min(lines.length, polls);
        return { from: Math.max(0, a.since - 1), lines: lines.slice(Math.max(0, a.since - 1), n), running: n < lines.length, exit: n < lines.length ? null : 0, dir: 'C:\\runs\\1' };
      }
      return null;
    } };
  } });
  await go(p, '/meta/index.html');
  await p.waitForSelector('#u-local:not([hidden])');
  assert.equal(await p.isVisible('#u-desk-note'), false);
  await p.waitForFunction(() => /没有登录 Hugging Face/.test(document.getElementById('u-env').textContent));
  assert.ok(await p.isDisabled('#u-run'));
  assert.ok((await text(p, '#u-help')).includes('& "C:\\envs\\uma\\Scripts\\python.exe" -c "from huggingface_hub import login; login()"'));
  // Logged in with access: the run starts with the generator's parameters and ends in a result card.
  await p.evaluate(() => { Object.assign(window.__fake.env, { hf_login: true, uma_access: true }); });
  await p.waitForFunction(() => /C3H3FO3/.test(document.getElementById('u-check').textContent), null, { timeout: 30000 });
  await p.click('#u-recheck');
  await p.waitForFunction(() => !document.getElementById('u-run').disabled);
  await p.click('#u-run');
  await p.waitForSelector('.mx-res');
  const started = await p.evaluate(() => window.__fake.started);
  assert.equal(started.python, 'C:\\envs\\uma\\Scripts\\python.exe');
  assert.deepEqual(started.params, { smiles: 'O=C1OCC(F)O1', name: 'FEC', job: 'ipea', model: 'uma-s-1p2p1', device: 'auto', charge: 0, spin: 1, with_m: true });
  const log = await text(p, '#u-log');
  assert.ok(log.includes('▸ Loading uma-s-1p2p1') && !log.includes('@@RESULT'), log);
  assert.ok((await text(p, '.mx-res')).includes('10.900'));
  await p.click('.mx-res [data-act=lab]');
  await p.waitForURL(/lab\/index\.html/);
  // FEC is one of the lab's seed solvents, so the result updates it instead of adding a molecule.
  await p.waitForFunction(() => /更新 1 个分子/.test(document.getElementById('import-msg')?.textContent || ''), null, { timeout: 30000 });
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-lab-import')), null);
  await finish(p);
});

check('MACE-OFF23: the Meta page writes a mace-torch script for neutral jobs, and the AI Lab reads its cross-check', async () => {
  const p = await open();
  await go(p, '/meta/index.html#uma');
  await p.waitForFunction(() => /C3H3FO3/.test(document.getElementById('u-check').textContent), null, { timeout: 30000 });
  await p.selectOption('#u-model', 'mace-off23-medium');
  assert.equal(await p.inputValue('#u-job'), 'opt');
  assert.equal(await p.evaluate(() => document.querySelector('#u-job option[value=ipea]').disabled), true);
  const code = await text(p, '#u-code');
  assert.match(code, /from mace\.calculators import mace_off/);
  assert.doesNotMatch(code, /from fairchem|FAIRChemCalculator/);
  assert.equal(await text(p, '#u-file'), 'mace_FEC_opt.py');
  await p.fill('#u-smiles', 'B(OC)(OC)OC');
  await p.waitForFunction(() => /MACE-OFF23 不认识 B/.test(document.getElementById('u-check').textContent));
  await p.selectOption('#u-model', 'uma-s-1p2p1');
  assert.equal(await p.evaluate(() => document.querySelector('#u-job option[value=ipea]').disabled), false);
  // A cloud-batch result where MACE-OFF23 relaxes FEC far from the UMA geometry.
  await go(p, '/lab/index.html');
  await p.click('[data-tab=results]');
  await p.fill('#paste-results', 'smiles,name,ip_uma_s,ea_uma_s,ip_uma_m,ea_uma_m,mace_rmsd,mace_erelax\nO=C1OCC(F)O1,FEC,10.9,-0.4,10.95,-0.38,0.71,0.55');
  await p.click('#apply-paste');
  await p.waitForFunction(() => /更新 1 个分子/.test(document.getElementById('import-msg')?.textContent || ''), null, { timeout: 30000 });
  await p.click('[data-tab=reliability]');
  await p.waitForFunction(() => document.getElementById('tab-reliability').textContent.includes('UMA 与 MACE-OFF23 不一致'), null, { timeout: 10000 });
  await finish(p);
});

check('AI Lab demo data: the long note can be closed, the status row still says the numbers are synthetic and reopens it', async () => {
  const p = await open();
  await go(p, '/lab/index.html');
  await p.click('#load-demo');
  await p.waitForSelector('#demo-banner:not([hidden])', { timeout: 30000 });
  await p.click('#demo-close');
  assert.equal(await p.isHidden('#demo-banner'), true);
  assert.match(await text(p, '#bench-status [data-demo-note]'), /合成演示数据/);
  await go(p, '/lab/index.html'); // remembered in this browser
  await p.waitForSelector('#bench-status [data-demo-note]', { timeout: 30000 });
  assert.equal(await p.isHidden('#demo-banner'), true);
  await p.click('#bench-status [data-demo-note]');
  assert.equal(await p.isVisible('#demo-banner'), true);
  await finish(p);
});

check('AI Lab dark mode: RDKit svg.molsvg carbon strokes follow var(--ink) with high contrast while heteroatoms keep their colors', async () => {
  const p = await open();
  await go(p, '/lab/index.html');
  await p.evaluate(() => {
    localStorage.setItem('chemhub-theme', 'dark');
    document.documentElement.dataset.theme = 'dark';
  });
  await p.click('#load-demo');
  await p.waitForSelector('#demo-banner:not([hidden])', { timeout: 30000 });
  await p.click('[data-tab=cards]');
  await p.waitForSelector('#tab-cards:not([hidden]) svg.molsvg path[style*="stroke:#000000" i]', { timeout: 30000 });
  const checkSvg = await p.evaluate(() => {
    const parseRgb = (s) => {
      const m = String(s).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      return m ? [+m[1], +m[2], +m[3]] : null;
    };
    const lum = ([r, g, b]) => {
      const lin = [r, g, b].map((v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    };
    const contrast = (c1, c2) => {
      const l1 = lum(c1), l2 = lum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const inkProbe = document.createElement('span');
    inkProbe.style.color = 'var(--ink)';
    document.body.appendChild(inkProbe);
    const inkRgb = parseRgb(getComputedStyle(inkProbe).color);
    inkProbe.remove();

    const cards = [...document.querySelectorAll('#tab-cards .mcard .art')];
    let carbonCount = 0, mismatched = 0, minContrast = Infinity, heteroCount = 0;
    for (const art of cards) {
      const bgRgb = parseRgb(getComputedStyle(art).backgroundColor);
      for (const path of art.querySelectorAll('svg.molsvg path[style*="stroke:"]')) {
        const inline = path.getAttribute('style') || '';
        const computed = parseRgb(getComputedStyle(path).stroke);
        if (/stroke:\s*#000000/i.test(inline)) {
          carbonCount++;
          if (!computed || !inkRgb || computed.join(',') !== inkRgb.join(',')) mismatched++;
          if (computed && bgRgb) minContrast = Math.min(minContrast, contrast(computed, bgRgb));
        } else if (computed && inkRgb && computed.join(',') !== inkRgb.join(',')) {
          heteroCount++;
        }
      }
    }
    return { svgCount: document.querySelectorAll('#tab-cards svg.molsvg').length, carbonCount, mismatched, minContrast, heteroCount, inkRgb };
  });
  assert.ok(checkSvg.svgCount > 0, 'Expected rendered svg.molsvg cards');
  assert.ok(checkSvg.carbonCount > 0, 'Expected inline stroke:#000000 paths');
  assert.equal(checkSvg.mismatched, 0, `All carbon strokes must follow var(--ink) (${checkSvg.inkRgb})`);
  assert.ok(checkSvg.minContrast >= 4.5, `Dark-mode carbon stroke contrast too low: ${checkSvg.minContrast.toFixed(2)}`);
  assert.ok(checkSvg.heteroCount > 0, 'Expected non-black heteroatom paths to keep their own colors');
  await finish(p);
});

// ── models page (public/models/): the online model API v3 through the account service and the fake computer ──
const MODEL_WINDOWS = {
  charged: { models: ['uma-s-1p2p1', 'uma-s-1p2', 'uma-s-1p2p1-ft-d4rev', 'allscaip-md-conserving-all-omol', 'allscaip-md-direct-all-omol', 'aimnet2'], jobs: ['sp', 'opt', 'freq', 'conf', 'scan', 'md', 'rxn', 'ts', 'neb', 'ipea', 'spin', 'bde', 'pa', 'flow'] },
  neutral: { models: ['uma-s-1p1', 'esen-sm-conserving-all-omol', 'esen-sm-direct-all-omol', 'esen-md-direct-all-omol', 'mace-omol-0'], jobs: ['sp', 'opt', 'freq', 'conf', 'scan', 'md', 'rxn', 'ts', 'neb'] },
  organic: { models: ['mace-off23-small', 'mace-off23-medium', 'mace-off23-large', 'ani-2x', 'gfn-ff'], jobs: ['sp', 'opt', 'freq', 'conf', 'scan', 'md', 'rxn', 'ts', 'neb'] },
  props: { models: ['mace-mdp'], jobs: ['polar', 'ir'] },
  xtb: { models: ['gfn2-xtb', 'gfn2-xtb-alpb-water', 'gfn1-xtb'], jobs: ['sp', 'opt', 'freq', 'conf', 'scan', 'md', 'rxn', 'ts', 'neb', 'spin', 'bde', 'pa'] },
  protein: { models: ['openmm-amber14'], jobs: ['pmd'] },
};
/** Opens the models page once the fake computer is online and RDKit has checked the sample SMILES; records each job sent. */
async function openModels(win = '', { health, ...options } = {}) {
  const p = await open(options);
  p.posts = [];
  p.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/uma/jobs')) p.posts.push(JSON.parse(r.postData() || '{}')); });
  // the page keeps polling the health check; a poll still in flight when the check closes the page is not a failure
  if (health) await p.route(`${API}/uma/health`, async (route) => {
    try { const res = await route.fetch(); await route.fulfill({ response: res, json: health(await res.json()) }); } catch (err) { if (!p.isClosed() && !/has been closed/.test(err.message)) throw err; }
  });
  await go(p, `/models/index.html${win ? `#${win}` : ''}`);
  await p.waitForFunction((re) => new RegExp(re).test(document.getElementById('m-status').textContent), V('在线 · \\d+ 个模型 · Test GPU', '在线 · \\d+ 个模型'), { timeout: 30000 });
  await p.waitForFunction(() => /C3H3FO3/.test(document.getElementById('m-check').textContent), null, { timeout: 30000 });
  return p;
}
const runOff = (p) => p.isDisabled('#m-run');
async function runJob(p, job, setup) {
  await p.selectOption('#m-job', job);
  if (setup) await setup();
  try { await p.waitForFunction(() => !document.getElementById('m-run').disabled, null, { timeout: 5000 }); }
  catch { throw new Error(`${job}: the run button stays off: ${await text(p, '#m-why')}`); }
  await p.click('#m-run');
  await p.waitForSelector('#m-result :is(.md-res, .md-err)', { timeout: 20000 });
  await p.waitForFunction(() => !document.getElementById('m-progress').textContent, null, { timeout: 20000 });
  const out = await text(p, '#m-result');
  assert.ok(!(await p.locator('#m-result .md-err').count()), `${job}: ${out}`);
  return out;
}

check('models page: each window lists only its own models and jobs, and the button shows the cost', async () => {
  const p = await openModels();
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=models]', 'aria-current'), 'page');
  assert.match(await text(p, '.md-disclaim'), /不是 DFT 计算/);
  for (const [win, want] of Object.entries(MODEL_WINDOWS)) {
    await p.click(`#m-tabs [data-win=${win}]`);
    assert.equal(await p.getAttribute(`#m-tabs [data-win=${win}]`, 'aria-selected'), 'true');
    assert.deepEqual(await p.$$eval('#m-model option', (os) => os.map((o) => o.value)), want.models, `${win} models`);
    assert.deepEqual(await p.$$eval('#m-job option', (os) => os.map((o) => o.value)), want.jobs, `${win} jobs`);
    assert.equal(await p.isVisible('#m-cs'), win === 'charged' || win === 'xtb', `charge and spin only in windows 1 and 5 (${win})`);
    assert.equal(await p.locator('#m-cards .md-model').count(), want.models.length, `${win} model cards`);
  }
  await p.click('#m-tabs [data-win=charged]');
  const costs = { sp: 1, opt: 1, freq: 3, conf: 5, scan: 5, md: 5, rxn: 3, ts: 5, neb: 8, ipea: 1, spin: 2, bde: 2, pa: 2, flow: 4 };
  for (const [job, n] of Object.entries(costs)) {
    await p.selectOption('#m-job', job);
    assert.equal(await text(p, '#m-run'), `运行 · 消耗 ${n} 次`, job);
  }
  await p.selectOption('#m-job', 'pa');
  await p.check('#m-params input[data-k=thermo]');
  assert.equal(await text(p, '#m-run'), '运行 · 消耗 5 次', 'thermochemistry costs 5');
  assert.match(await text(p, '#m-costs'), /构象搜索、二面角扫描、分子动力学/);
  // Direct-force models say what their forces are.
  await p.selectOption('#m-model', 'allscaip-md-direct-all-omol');
  assert.equal(await p.isVisible('#m-direct'), true);
  await p.selectOption('#m-model', 'uma-s-1p2p1');
  assert.equal(await p.isVisible('#m-direct'), false);
  await finish(p);
});

check('models page: every job runs once and its result is shown', async () => {
  const p = await openModels();
  const last = () => p.posts.at(-1);
  assert.match(await runJob(p, 'sp'), V(/最大受力 0\.0120 eV\/Å/, /最大受力 -?\d+\.\d{4} eV\/Å/));
  assert.deepEqual(last(), { model: 'uma-s-1p2p1', job: 'sp', smiles: 'O=C1OCC(F)O1', charge: 0, spin: 1 });
  let r = await runJob(p, 'freq');
  assert.match(r, V(/有 1 个虚频/, /振动频率（cm⁻¹，共 \d+ 个）/)); assert.match(r, /吉布斯自由能 G/); assert.match(r, V(/-112\.4/, /零点能 ZPE-?\d+\.\d{4}/));
  assert.deepEqual(last().params, { temperature: 298.15, symmetry: 1 });
  r = await runJob(p, 'conf');
  assert.match(r, V(/去重后 3 个/, /去重后 \d+ 个/)); assert.match(r, V(/71\.2%/, /\d+\.\d%/));
  // Scan: the dihedral defaults to one around a rotatable bond of the numbered structure.
  await p.fill('#m-smiles', 'CCCO');
  await p.waitForFunction(() => /C3H8O/.test(document.getElementById('m-check').textContent));
  r = await runJob(p, 'scan');
  assert.match(r, /二面角 0-1-2-3，13 个点/);
  assert.deepEqual(last().params, { atoms: [0, 1, 2, 3], start: -180, end: 180, points: 13 });
  assert.equal(await p.locator('#m-result svg.md-plot polyline').count(), 1);
  assert.ok(await p.locator('#m-art svg').count(), 'the numbered 2D structure is drawn');
  r = await runJob(p, 'md');
  assert.match(r, V(/平均温度 301\.2 K/, /平均温度 -?\d+\.\d K/));
  assert.equal(await p.locator('#m-result svg.md-plot').count(), 2, 'energy and temperature curves');
  r = await runJob(p, 'rxn', () => p.check('#m-params input[data-k=thermo]'));
  assert.match(r, V(/ΔE = -1\.370 eV/, /ΔE = -?\d+\.\d{3} eV/)); assert.match(r, V(/ΔG\(298\.15 K\) = -1\.050 eV/, /ΔG\(298\.15 K\) = -?\d+\.\d{3} eV/));
  assert.equal(last().smiles, undefined, 'a reaction sends no structure');
  assert.equal(last().params.reaction, 'C=C.[H][H]>>CC');
  r = await runJob(p, 'ipea', () => p.selectOption('#m-params select[data-k=mode]', 'both'));
  assert.match(r, V(/绝热10\.900-0\.400/, /绝热-?\d+\.\d{3}-?\d+\.\d{3}/)); assert.match(r, V(/垂直11\.320-0\.950/, /垂直-?\d+\.\d{3}-?\d+\.\d{3}/));
  r = await runJob(p, 'spin');
  assert.match(r, V(/能隙 1\.020 eV/, /能隙 -?\d+\.\d{3} eV/));
  assert.deepEqual(last().params.spins, [1, 3]);
  r = await runJob(p, 'bde');
  assert.match(r, V(/BDE = 88\.8 kcal\/mol/, /BDE = -?\d+\.\d kcal\/mol/));
  assert.deepEqual(last().params.bond, [0, 1]);
  assert.ok((await p.$$eval('#m-params select[data-k=bond] option', (os) => os.map((o) => o.textContent))).includes('O3–H11'), 'X–H bonds use the AddHs numbering');
  r = await runJob(p, 'pa');
  assert.match(r, V(/质子亲和能 216\.8 kcal\/mol/, /质子亲和能 -?\d+\.\d kcal\/mol/));
  assert.deepEqual([last().params.site, last().params.mode], [3, 'protonate']);
  // Window 4: MACE-MDP.
  await p.click('#m-tabs [data-win=props]');
  r = await runJob(p, 'polar', async () => { await p.check('#m-academic'); await p.check('#m-params input[data-k=average]'); assert.equal(await text(p, '#m-run'), '运行 · 消耗 5 次'); });
  assert.match(r, V(/按 2 个构象的 Boltzmann 权重平均/, /按 \d+ 个构象的 Boltzmann 权重平均/)); assert.match(r, V(/4\.81 D/, /偶极矩 -?\d+\.\d{2} D/));
  assert.equal(last().academic, true);
  r = await runJob(p, 'ir');
  assert.ok(V((n) => n === 3, (n) => n > 0)(await p.locator('#m-result line.stick').count()), 'one stick per real mode');
  await p.locator('#m-result input[type=range]').fill('50');
  assert.equal(await text(p, '#m-result .md-fwhm'), '50');
  await p.check('#m-result input[value=raman]');
  assert.match(await p.getAttribute('#m-result .md-spec svg', 'aria-label'), /拉曼/);
  await finish(p);
});

check('models page: transition state search and IRC, and NEB from the HCN example; ?job=ts opens it', async () => {
  const p = await openModels('xtb');
  const last = () => p.posts.at(-1);
  await p.selectOption('#m-job', 'ts');
  assert.ok(await runOff(p), 'a SMILES is not a transition state');
  assert.match(await text(p, '#m-why'), /要用 XYZ 坐标/);
  await p.click('#m-params [data-act=ts-sample]');
  assert.equal(await text(p, '#m-run'), '运行 · 消耗 5 次');
  let r = await runJob(p, 'ts');
  assert.deepEqual([last().job, last().smiles, last().params], ['ts', undefined, { fmax: 0.01, irc: true, irc_steps: 60 }]);
  assert.match(last().xyz, /^3\n/);
  assert.match(r, V(/一个虚频 -1426 cm⁻¹：是一阶鞍点/, /是一阶鞍点|虚频/));
  if (V(true, false)) { assert.match(r, /73\.20/); assert.match(r, /53\.20/); }
  assert.equal(await p.locator('#m-result svg.md-plot').count(), 1, 'the IRC profile');
  assert.equal(await p.locator('#m-result .md-freqs span.neg').count(), V(1, 1));
  await p.click('#m-result [data-act=ts-anim][data-what=mode]');
  await p.waitForSelector('#m-result .md-3d[data-ready]', { timeout: 30000 });
  assert.equal(await p.getAttribute('#m-result [data-act=ts-anim][data-what=mode]', 'aria-pressed'), 'true');
  assert.match(await text(p, '#m-result .m3-fnum'), /\/ 16 帧/);
  await p.click('#m-result [data-act=ts-anim][data-what=mode]');
  assert.equal(await p.getAttribute('#m-result [data-act=ts-anim][data-what=mode]', 'aria-pressed'), 'false', 'a second click stops it');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#m-result [data-act=ts-xyz]')]);
  assert.match(dl.suggestedFilename(), /_ts\.xyz$/);
  // NEB: reactant and product must have the same atoms in the same order.
  await p.selectOption('#m-job', 'neb');
  assert.equal(await text(p, '#m-run'), '运行 · 消耗 8 次');
  await p.click('#m-params [data-act=ts-sample]');
  await p.fill('#m-params textarea[data-k=product_xyz]', '3\nbad\nH 2.1 0.3 0\nN 1.17 0 0\nC 0 0 0\n');
  assert.ok(await runOff(p)); assert.match(await text(p, '#m-why'), /同样的顺序排/);
  await p.click('#m-params [data-act=ts-sample]');
  r = await runJob(p, 'neb', () => p.fill('#m-params input[data-k=images]', '5'));
  assert.equal(last().job, 'neb'); assert.equal(last().params.images, 5); assert.match(last().params.product_xyz, /^3\nHNC\n/);
  assert.match(r, /交给 Sella 精修/);
  assert.equal(await p.locator('#m-result svg.md-plot').count(), V(2, 2), 'the IRC profile and the NEB band');
  await finish(p);
  // The reaction-dynamics zone links here: ?job=ts fills the example.
  const q = await open();
  await go(q, '/models/index.html?job=ts#xtb');
  await q.waitForFunction(() => document.getElementById('m-job').value === 'ts' && /HCN/.test(document.getElementById('m-xyz').value), null, { timeout: 15000 });
  await finish(q);
});

check('models page: the one-click pipeline runs frequencies, then IP / EA on the optimised structure, and stops at an imaginary frequency', async () => {
  const p = await openModels();
  const jobs = () => p.posts.map((b) => b.job);
  // The fake computer's freq has one imaginary mode: by default the pipeline stops there and charges nothing more.
  let r = await runJob(p, 'flow');
  assert.deepEqual(jobs(), ['freq']);
  assert.deepEqual(p.posts[0].params, { temperature: 298.15, symmetry: 1 }, 'the pipeline-only option is not sent to the server');
  if (V(true, false)) {
    assert.match(r, /第 2 步没有算/); assert.match(r, /1 个虚频/);
    assert.match(await text(p, '#m-result .md-flow'), /流水线汇总/);
    // Untick the stop: step 2 runs on the coordinates step 1 returned.
    p.posts.length = 0;
    r = await runJob(p, 'flow', () => p.uncheck('#m-params input[data-k=stop_imag]'));
    assert.deepEqual(jobs(), ['freq', 'ipea']);
  } else if (!p.posts.some((b) => b.job === 'ipea')) return finish(p); // a real model found a minimum: nothing more to check offline
  const [freq, ip] = p.posts;
  assert.equal(ip.smiles, undefined); assert.match(ip.xyz, /^\s*\d+\n/); assert.deepEqual(ip.params, { mode: 'both' });
  assert.deepEqual([ip.charge, ip.spin], [freq.charge, freq.spin]);
  const sum = await text(p, '#m-result .md-flow');
  assert.match(sum, V(/10\.900/, /\d+\.\d{3}/)); assert.match(sum, V(/11\.320/, /\d+\.\d{3}/));
  assert.equal(await p.locator('#m-result .md-res h3', { hasText: /第 1 步/ }).count(), 1);
  assert.equal(await p.locator('#m-result .md-res h3', { hasText: /第 2 步/ }).count(), 1);
  await p.click('#m-result [data-act=flow-csv]');
  const csv = await p.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  if (csv) assert.match(csv, /^model,energy_ev,n_imag,zpe_ev,g_ev,ip_adiabatic_ev/);
  await finish(p);
});

check('models page: window 5 runs xTB on an ion and shows the gap, dipole and charges', async () => {
  const p = await openModels('xtb');
  assert.equal(await p.getAttribute('#m-tabs [data-win=xtb]', 'aria-selected'), 'true');
  assert.match(await text(p, '#m-cards'), /免费 · 开源/);
  assert.match(await text(p, '#m-fine'), /grimme-lab\/xtb，LGPL-3\.0/);
  await p.fill('#m-smiles', '[NH4+]');
  await p.waitForFunction(() => /H4N/.test(document.getElementById('m-check').textContent));
  await p.fill('#m-charge', '1');
  const r = await runJob(p, 'opt');
  assert.match(r, /HOMO–LUMO 能隙 14\.693 eV/); assert.match(r, /偶极矩 2\.27 D/); assert.match(r, /每个原子的部分电荷/);
  assert.deepEqual([p.posts.at(-1).model, p.posts.at(-1).charge], ['gfn2-xtb', 1]);
  await p.selectOption('#m-model', 'gfn2-xtb-alpb-water');
  assert.match(await text(p, '#m-about'), /ALPB/);
  await finish(p);
});

check('models page: AIMNet2 in window 1 takes a closed-shell ion, refuses a radical and offers no IP / EA', async () => {
  const p = await openModels('charged');
  await p.selectOption('#m-model', 'aimnet2');
  assert.match(await text(p, '#m-about'), /只读总电荷、不读自旋多重度/);
  assert.match(await text(p, '#m-fine'), /Chem\. Sci\. 2025, 16, 10228/);
  const off = await p.$$eval('#m-job option', (os) => os.filter((o) => o.disabled).map((o) => o.value));
  assert.deepEqual(off.sort(), ['bde', 'flow', 'ipea', 'spin'], 'only the jobs that need a radical are off');
  await p.fill('#m-smiles', 'CC(=O)[O-]');
  await p.waitForFunction(() => /C2H3O2/.test(document.getElementById('m-check').textContent));
  await p.fill('#m-charge', '-1');
  await p.fill('#m-spin', '3');
  await p.selectOption('#m-job', 'opt');
  assert.ok(await runOff(p));
  assert.match(await text(p, '#m-why'), /AIMNet2 只算闭壳层分子/);
  await p.fill('#m-spin', '1');
  const r = await runJob(p, 'opt');
  assert.match(r, /能量/);
  assert.deepEqual([p.posts.at(-1).model, p.posts.at(-1).charge, p.posts.at(-1).spin], ['aimnet2', -1, 1]);
  await finish(p);
});

check('models page: window 6 runs protein MD from a PDB ID: curves, fluctuation, 3D trajectory, downloads', async () => {
  const p = await openModels('protein');
  assert.equal(await p.isVisible('#m-struct'), false, 'no SMILES or XYZ box');
  assert.equal(await p.isVisible('#m-cs'), false);
  assert.match(await text(p, '#m-fine'), /OpenMM 8/);
  await p.selectOption('#m-job', 'pmd');
  await p.fill('#m-params input[data-k=pdb_id]', '1l2');
  assert.match(await text(p, '#m-why'), /PDB 编号是四位/);
  assert.equal(await runOff(p), true);
  await p.fill('#m-params input[data-k=pdb_id]', '1l2y');
  await p.fill('#m-params input[data-k=chains]', 'A B');
  assert.match(await text(p, '#m-why'), /链只写链的字母/);
  await p.fill('#m-params input[data-k=chains]', '');
  await p.fill('#m-params input[data-k=ps]', '50');
  assert.equal(await text(p, '#m-run'), '运行 · 消耗 10 次', 'longer than 20 ps costs 10');
  await p.fill('#m-params input[data-k=ps]', '20');
  assert.equal(await text(p, '#m-run'), '运行 · 消耗 5 次');
  const r = await runJob(p, 'pmd');
  assert.deepEqual(p.posts.at(-1), { model: 'openmm-amber14', job: 'pmd', params: { pdb_id: '1L2Y', chains: '', ps: 20, temperature: 300 } }, 'a PDB ID, no structure, no charge');
  assert.match(r, /1L2Y · 所选的链 A · 20 个残基 · 304 个原子/); assert.match(r, /OpenCL/); assert.match(r, /最终 Cα RMSD 1\.\d\d Å/);
  assert.match(r, /动得最多的残基：A:ASN1 /); assert.match(r, /经典力场的模拟/);
  assert.equal(await p.locator('#m-result svg.md-plot').count(), 5, 'RMSD, Rg, RMSF, then temperature and energy');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#m-result [data-act=pdb-traj]')]);
  assert.equal(dl.suggestedFilename(), '1L2Y_openmm-amber14_pmd_trajectory_ca.pdb');
  assert.equal(readFileSync(await dl.path(), 'utf8').match(/^MODEL /gm).length, 25);
  await p.click('#m-result [data-act="3d"]');
  await p.waitForSelector('#m-result .md-3d[data-ready]', { timeout: 30000 });
  assert.equal(await text(p, '#m-result .m3-fnum'), '第 1 / 25 帧');
  await finish(p);
});

check('models page: MACE academic box, ANI-2x free, ions kept to window 1, XYZ input, parameter limits', async () => {
  const p = await openModels('organic');
  await p.selectOption('#m-model', 'mace-off23-small');
  assert.equal(await p.isVisible('#m-asl'), true);
  assert.equal(await runOff(p), true);
  assert.match(await text(p, '#m-why'), /学术用途/);
  assert.match(await text(p, '#m-fine'), /ASL/);
  await p.check('#m-academic');
  assert.equal(await runOff(p), false, await text(p, '#m-why'));
  await p.selectOption('#m-model', 'ani-2x');
  assert.doesNotMatch(await text(p, '#m-why'), /Pro/);
  assert.equal(await runOff(p), false, 'ANI-2x is free for everyone');
  // A cation is fine in window 1 and refused in window 2.
  await p.click('#m-tabs [data-win=charged]');
  await p.fill('#m-smiles', '[NH4+]');
  await p.waitForFunction(() => /H4N/.test(document.getElementById('m-check').textContent));
  assert.equal(await p.inputValue('#m-charge'), '1');
  assert.equal(await runOff(p), false, await text(p, '#m-why'));
  await p.click('#m-tabs [data-win=neutral]');
  assert.match(await text(p, '#m-why'), /只算中性闭壳层分子/);
  assert.equal(await runOff(p), true);
  // XYZ: conformers need SMILES, a single point does not; no charge or spin is sent outside window 1.
  await p.check('input[name=m-mode][value=xyz]');
  await p.click('#m-xyz-sample');
  await p.waitForFunction(() => /XYZ · 3 个原子 · H2O/.test(document.getElementById('m-check').textContent));
  await p.selectOption('#m-job', 'conf');
  assert.match(await text(p, '#m-why'), /要从 SMILES 生成结构/);
  const r = await runJob(p, 'sp');
  assert.match(r, V(/能量 -2079\.6200 eV/, /能量 -?\d+\.\d{4} eV/));
  const sent = p.posts.at(-1);
  assert.deepEqual([sent.model, sent.job, sent.charge, sent.spin, sent.smiles], ['uma-s-1p1', 'sp', undefined, undefined, undefined]);
  assert.match(sent.xyz, /^3\nwater\nO 0\.000/);
  await p.fill('#m-xyz', `121\nbig\n${'C 0 0 0\n'.repeat(121)}`);
  await p.waitForFunction(() => /最多 120 个原子/.test(document.getElementById('m-check').textContent));
  assert.equal(await runOff(p), true);
  await p.check('input[name=m-mode][value=smiles]');
  // Parameter limits are checked before sending.
  await p.click('#m-tabs [data-win=charged]');
  await p.fill('#m-smiles', 'CCO');
  await p.waitForFunction(() => /C2H6O/.test(document.getElementById('m-check').textContent));
  await p.selectOption('#m-job', 'opt');
  await p.fill('#m-params input[data-k=fmax]', '0.5');
  assert.match(await text(p, '#m-why'), /fmax.*0\.001 到 0\.1/);
  await p.fill('#m-params input[data-k=fmax]', '0.1');
  assert.equal(await runOff(p), false, await text(p, '#m-why'));
  await p.selectOption('#m-job', 'md');
  await p.fill('#m-params input[data-k=steps]', '2001');
  assert.match(await text(p, '#m-why'), /步数要在 100 到 2000 之间/);
  await p.fill('#m-params input[data-k=steps]', '2000');
  assert.equal(await runOff(p), false);
  await p.selectOption('#m-job', 'scan');
  await p.fill('#m-params input[data-k=start]', '90');
  await p.fill('#m-params input[data-k=end]', '90');
  assert.match(await text(p, '#m-why'), /终止角要大于起始角|至少 4 个重原子/);
  // A reaction may have 6 species in all, both sides together (server.py counts the same way).
  await p.selectOption('#m-job', 'rxn');
  await p.fill('#m-params input[data-k=reaction]', 'C.C.C.C>>C.C.C.C');
  assert.match(await text(p, '#m-why'), /一共最多 6 个物种/);
  await p.fill('#m-params input[data-k=reaction]', 'C.C.C>>C.C.C');
  assert.equal(await runOff(p), false, await text(p, '#m-why'));
  await p.selectOption('#m-job', 'opt'); // a reaction hides the structure input
  // Deprotonation needs a hydrogen on the chosen atom: acetone's oxygen has none.
  await p.fill('#m-smiles', 'CC(C)=O');
  await p.waitForFunction(() => /C3H6O/.test(document.getElementById('m-check').textContent));
  await p.selectOption('#m-job', 'pa');
  await p.selectOption('#m-params select[data-k=mode]', 'deprotonate');
  await p.selectOption('#m-params select[data-k=site]', '3');
  assert.match(await text(p, '#m-why'), /O3 上没有氢，不能去质子/);
  await p.selectOption('#m-params select[data-k=site]', '0');
  assert.equal(await runOff(p), false, await text(p, '#m-why'));
  await finish(p);
});

check('models page: compare several models in one table, and a model that is off cannot be picked', async () => {
  const p = await openModels('', { health: (h) => { h.models['uma-s-1p2p1-ft-d4rev'].ready = false; return h; } });
  assert.equal(await p.$eval('#m-model option[value=uma-s-1p2p1-ft-d4rev]', (o) => o.disabled), true, 'an unloaded model is off');
  await p.check('#m-compare-on');
  await p.selectOption('#m-job', 'ipea');
  assert.equal(await text(p, '#m-run'), '依次运行 2 个模型 · 消耗 2 次');
  await p.check('#m-compare input[value=uma-s-1p2p1-ft-d4rev]');
  assert.match(await text(p, '#m-why'), /UMA-S 1\.2\.1 D4rev 现在没有在站长电脑上运行/);
  assert.equal(await runOff(p), true);
  await p.uncheck('#m-compare input[value=uma-s-1p2p1-ft-d4rev]');
  await p.check('#m-compare input[value=allscaip-md-conserving-all-omol]');
  assert.equal(await text(p, '#m-run'), '依次运行 3 个模型 · 消耗 3 次');
  await p.click('#m-run');
  await p.waitForFunction(() => document.querySelectorAll('#m-result .md-cmp tbody tr').length === 3 && !document.getElementById('m-progress').textContent, null, { timeout: 40000 });
  assert.deepEqual(p.posts.map((b) => b.model), ['uma-s-1p2p1', 'uma-s-1p2', 'allscaip-md-conserving-all-omol'], 'one after another');
  assert.match(await text(p, '#m-result .md-cmp'), /绝热 IP（eV）/);
  await finish(p);
});

check('models page: UMA-S 1.2.1 adiabatic IP / EA imports into the AI Lab, and progress is shown', async () => {
  const p = await openModels();
  await p.selectOption('#m-job', 'ipea');
  await p.click('#m-run');
  // The real --fake server finishes these jobs before the first poll, so only the stand-in shows progress.
  if (!REAL) await p.waitForFunction(() => /进度 1\/3 · test step/.test(document.getElementById('m-progress').textContent), null, { timeout: 10000 });
  await p.waitForSelector('#m-result [data-act=lab]', { timeout: 20000 });
  assert.match(await text(p, '#m-result'), V(/10\.900/, /绝热-?\d+\.\d{3}/));
  await p.click('#m-result [data-act=lab]');
  await p.waitForURL(/lab\/index\.html/);
  await p.waitForFunction(() => /更新 1 个分子/.test(document.getElementById('import-msg')?.textContent || ''), null, { timeout: 30000 });
  await finish(p);
});

// The DBCata window (public/models/dbcata.js): hidden until the account service lists the model, then its own form; the
// computer is faked here (tools/e2e/dbcata-result.json, dbcata_core.ToyEngine's numbers), since the local account
// service keeps the lane closed (DBCATA_ENABLED is not set).
const DBCATA_RESULT = JSON.parse(readFileSync(join(ROOT, 'tools/e2e/dbcata-result.json'), 'utf8'));
const withDbcata = (h) => ({ ...h, models: { ...h.models, dbcata: { ready: true, jobs: ['adsgen'], queue: 0, running: false, tier: 'open' } } });
async function fakeDbcataJobs(p) {
  let polls = 0;
  await p.route(`${API}/uma/jobs`, (route) => route.fulfill({ status: 202, json: { id: 'dbca0123456789ab', status: 'queued', position: 0, model: 'dbcata', job: 'adsgen', smiles: null } }));
  await p.route(`${API}/uma/jobs/dbca0123456789ab`, (route) => route.fulfill({ json: ++polls < 2
    ? { id: 'dbca0123456789ab', status: 'running', model: 'dbcata', job: 'adsgen', progress: { done: 1, total: 4, note: 'UMA 2/4' } }
    : { id: 'dbca0123456789ab', status: 'done', model: 'dbcata', job: 'adsgen', result: DBCATA_RESULT } }));
}
check('models page: the DBCata window (hidden while closed, the domain only, a result with its table and 3D frames)', async () => {
  // closed: no tab, and a direct link says it is not open yet
  let p = await openModels();
  assert.equal(await p.isHidden('#m-tabs [data-win=dbcata]'), true, 'no tab while the account service does not list it');
  await finish(p);
  p = await open();
  await go(p, '/models/index.html#dbcata');
  await p.waitForFunction(() => /还没有开放/.test(document.getElementById('db-why')?.textContent || ''), null, { timeout: 30000 });
  assert.equal(await p.isVisible('#m-dbcata'), true);
  assert.equal(await p.isHidden('#m-panel'), true);
  assert.equal(await p.isDisabled('#db-run'), true);
  await finish(p);
  // open
  p = await openModels('', { health: withDbcata });
  await fakeDbcataJobs(p);
  await p.click('#m-tabs [data-win=dbcata]');
  assert.equal(await p.getAttribute('#m-tabs [data-win=dbcata]', 'aria-selected'), 'true');
  assert.equal(await p.isHidden('#m-panel'), true);
  assert.match(await text(p, '#m-status'), /DBCata：空闲，排队 0 个/);
  assert.equal(await p.locator('#m-cards .md-model').count(), 1);
  assert.match(await text(p, '#m-dbcata .md-db-domain'), /12 种吸附物/);
  assert.match(await text(p, '#m-dbcata .md-db-cite'), /10\.1038\/s41467-026-79243-9/);
  assert.match(await text(p, '#m-dbcata .md-fine'), /GPL-3\.0 许可，不是本站的一部分/);
  assert.equal(await p.locator('#db-a option').count(), 31);
  assert.equal(await p.locator('input[name=db-ads]').count(), 12);
  // the domain: two different metals
  await p.selectOption('#db-a', 'Ni');
  await p.selectOption('#db-b', 'Ni');
  assert.match(await text(p, '#db-why'), /两种金属要不同/);
  assert.equal(await p.isDisabled('#db-run'), true);
  await p.selectOption('#db-a', 'Pt');
  await p.selectOption('#db-x', '0.75');
  await p.check('input[name=db-facet][value="111"]');
  await p.check('input[name=db-ads][value=OH]', { force: true });
  assert.match(await text(p, '#db-system'), /Pt₃Ni\(111\) · L1₂/);
  assert.equal(await text(p, '#db-run'), '运行 · 消耗 5 次');
  await p.uncheck('#db-polish');
  assert.equal(await text(p, '#db-run'), '运行 · 消耗 3 次', 'without the UMA polish');
  await p.check('#db-polish');
  await p.click('#db-run');
  await p.waitForSelector('#db-result .md-db-table tbody tr', { timeout: 20000 });
  assert.deepEqual(p.posts.at(-1), { model: 'dbcata', job: 'adsgen', params: { metal_a: 'Ni', metal_b: 'Pt', ratio: 0.25, facet: '111', adsorbate: 'OH' } }, 'the canonical form, defaults left out');
  assert.equal(await p.locator('#db-result tbody tr').count(), 4);
  assert.equal(await p.getAttribute('#db-result tbody tr:first-child', 'data-site'), String(DBCATA_RESULT.best), 'the best site first');
  assert.equal(await p.getAttribute('#db-result tbody tr:last-child', 'data-bad'), 'true', 'the flagged site last');
  assert.match(await text(p, '#db-result tbody tr:last-child'), /脱附/);
  assert.match(await text(p, '#db-result'), /测试用的假数字/);
  assert.match(await text(p, '#db-result .md-db-best'), /fcc 空位 · Pt-Pt-Pt/);
  assert.match(await text(p, '#db-result'), /4 个起始位点，落成 3 个不同的结构/);
  assert.match(await text(p, '#db-result tbody tr:first-child'), /同 #2/, 'the best site ended where site 2 ended');
  assert.equal(await p.getAttribute('#db-result tbody tr:first-child', 'data-same'), 'true');
  assert.match(await text(p, '#db-result tbody tr:last-child'), /没有接触表面/, 'where the desorbed one ended');
  assert.match(await text(p, '#m-dbcata .md-db-domain'), /没有一块 fcc\(110\) 板/);
  assert.equal(await p.locator('input[name=db-facet]').count(), 1, '(111) only');
  assert.equal(await p.isVisible('#db-view'), true);
  assert.match(await text(p, '#db-view-frames'), /帧 3: DBCata \+ UMA 短程优化/);
  await p.waitForSelector('#db-3d .m3-stage');
  await p.click('#db-result [data-view="0"]');
  assert.match(await text(p, '#db-view-title'), /#0 顶位 · Ni/);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#db-view [data-save=csv]')]);
  assert.equal(dl.suggestedFilename(), 'NiPt3-111-OH.csv');
  await finish(p);
  // the computer offline
  p = await open();
  await p.route(`${API}/uma/health`, async (route) => { const res = await route.fetch(); await route.fulfill({ response: res, json: { ...withDbcata(await res.json()), online: false } }); });
  await go(p, '/models/index.html#dbcata');
  await p.waitForFunction(() => /离线/.test(document.getElementById('db-why')?.textContent || ''), null, { timeout: 30000 });
  assert.equal(await p.isDisabled('#db-run'), true);
  await finish(p);
});

check('English and phone width: the DBCata window has no Chinese left and no sideways scroll', async () => {
  for (const options of [{}, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }]) {
    const p = await open(options);
    await p.route(`${API}/uma/health`, async (route) => { const res = await route.fetch(); await route.fulfill({ response: res, json: withDbcata(await res.json()) }); });
    await fakeDbcataJobs(p);
    p.posts = [];
    await go(p, `/models/index.html${options.viewport ? '' : '?lang=en'}#dbcata`);
    await p.waitForFunction(() => !document.getElementById('db-run').disabled, null, { timeout: 30000 });
    await p.click('#db-run');
    await p.waitForSelector('#db-result .md-db-table tbody tr', { timeout: 20000 });
    await p.waitForFunction(() => !document.documentElement.dataset.i18n);
    await p.waitForTimeout(400);
    if (!options.viewport) {
      const left = await p.evaluate(() => {
        const out = [], w = document.createTreeWalker(document.getElementById('m-dbcata'), NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,code,textarea')) out.push(n.nodeValue.trim());
        return out;
      });
      assert.deepEqual(left, [], 'no Chinese in the English DBCata window');
      assert.match(await text(p, '#db-run'), /^Run · 5 uses$/);
    } else {
      const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(wide <= 0, `the page scrolls sideways by ${wide} px at phone width`);
    }
    await finish(p);
  }
});

check('English: the models page has no Chinese left in its windows and a result', async () => {
  const p = await openModels('', {});
  await go(p, '/models/index.html?lang=en#charged');
  await p.waitForFunction(() => /21/.test(document.getElementById('m-status').textContent) && /C3H3FO3/.test(document.getElementById('m-check').textContent), null, { timeout: 30000 });
  await runJob(p, 'freq');
  const left = new Set();
  for (const win of ['charged', 'neutral', 'organic', 'props', 'xtb', 'protein']) {
    await p.click(`#m-tabs [data-win=${win}]`);
    if (win === 'xtb') await runJob(p, 'opt'); // the gap, dipole and charges of an xTB result
    if (win === 'protein') await runJob(p, 'pmd'); // curves, fluctuation, fixes
    await p.waitForFunction(() => !document.documentElement.dataset.i18n);
    await p.waitForTimeout(400);
    for (const t of await p.evaluate(() => {
      const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,code,textarea,[translate=no]')) out.push(n.nodeValue.trim());
      return out;
    })) left.add(t);
  }
  assert.deepEqual([...left], []);
  await finish(p);
});

check('Meta page: the online panel moved to the models page', async () => {
  const p = await open();
  await go(p, '/meta/index.html#uma');
  assert.equal(await p.locator('#u-online').count(), 0, 'the old online panel is gone');
  assert.equal(await p.locator('#u-code').count(), 1, 'the script generator stays');
  await p.click('#u-models a[href$="models/index.html"]');
  await p.waitForURL(/models\/index\.html/);
  await p.waitForSelector('#m-tabs');
  await finish(p);
});

check('AI settings: vendor presets fill the endpoint, list models and adapt to the API', async () => {
  // Vendor APIs are faked: a model list, and a chat endpoint that only accepts max_completion_tokens.
  const p = await open();
  const calls = [];
  await p.context().route('https://api.openai.com/v1/**', async (route) => {
    const req = route.request();
    const body = req.method() === 'POST' ? req.postDataJSON() : null;
    calls.push({ url: req.url(), method: req.method(), headers: req.headers(), body });
    if (req.url().endsWith('/models')) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'gpt-test-mini' }, { id: 'gpt-test' }] }) });
    if ('max_tokens' in body) return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead." } }) });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ model: body.model, choices: [{ message: { content: 'ok' } }], usage: { total_tokens: 3 } }) });
  });
  await p.context().route('https://api.anthropic.com/v1/**', (route) => {
    calls.push({ url: route.request().url(), method: route.request().method(), headers: route.request().headers() });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'claude-test' }] }) });
  });
  await go(p, '/index.html');
  await p.evaluate(() => window.ChemHub.loadAI().then((ai) => ai.openSettings()));
  await p.check('input[name=provider][value=custom]', { force: true });
  await p.selectOption('select[name=vendor]', 'openai');
  assert.equal(await p.inputValue('input[name=customBase]'), 'https://api.openai.com/v1');
  assert.equal(await p.getAttribute('[data-keyurl]', 'href'), 'https://platform.openai.com/api-keys');
  await p.fill('input[name=key]', 'sk-test');
  await p.click('[data-act=models]');
  await p.waitForFunction(() => document.querySelectorAll('#cai-models option').length === 2);
  await p.fill('input[name=customModel]', 'gpt-test-mini');
  await p.click('[data-act=test]');
  await p.waitForFunction(() => /连接成功/.test(document.querySelector('.cai-status').textContent));
  const posts = calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 2, 'one rejected request, one retried');
  assert.ok('max_tokens' in posts[0].body && 'max_completion_tokens' in posts[1].body && !('max_tokens' in posts[1].body));
  assert.equal(posts[1].headers.authorization, 'Bearer sk-test');
  // Claude answers browsers only with its opt-in header.
  await p.selectOption('select[name=vendor]', 'anthropic');
  await p.click('[data-act=models]');
  await p.waitForFunction(() => document.querySelectorAll('#cai-models option').length === 1);
  const claude = calls.find((c) => new URL(c.url).origin === 'https://api.anthropic.com');
  assert.equal(claude.headers['anthropic-dangerous-direct-browser-access'], 'true');
  await finish(p);
});

check('handbook: its own page, Chinese and English chapters, the choice is remembered, the English site opens in English', async () => {
  const p = await open();
  await go(p, '/manual/index.html');
  assert.equal(await text(p, '#reader-progress'), '01 / 25 · 封面与阅读地图');
  await go(p, '/manual/index.html#p08-cat05');
  await p.waitForSelector('#guide-article h1');
  assert.match(await text(p, '#view-guide .page-intro h1'), /^说明讲解手册/);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=manual]', 'aria-current'), 'page');
  assert.equal(await p.locator('#guide-toc button').count(), 25);
  assert.equal(await p.locator('.sidebar, #view-resources, #view-agent').count(), 0, 'no database views on the handbook page');
  assert.equal(await p.locator('#view-guide .page-intro p').count(), 0);
  assert.equal(await text(p, '#guide-article h1'), '药物、生物活性与化学空间');
  // Switching via #guide-lang (zh -> en) syncs the whole site language, preserves hash & scroll, and hands off to /atlas/ in English.
  await p.evaluate(() => scrollTo({ top: 360, behavior: 'instant' }));
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle' }), p.$eval('[data-guide-lang=en]', (b) => b.click())]);
  await p.waitForSelector('#guide-article h1');
  await p.waitForTimeout(400);
  assert.equal(new URL(p.url()).hash, '#p08-cat05');
  assert.ok(await p.evaluate(() => scrollY > 200), 'scroll position survives #guide-lang reload');
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'en');
  assert.equal(await p.evaluate(() => localStorage.getItem('chemhub-lang')), 'en');
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-guide-lang')), null);
  assert.equal(await p.getAttribute('[data-guide-lang=en]', 'aria-pressed'), 'true');
  assert.equal(await p.getAttribute('[data-guide-lang=zh]', 'aria-pressed'), 'false');
  assert.equal((await text(p, '.cr-grp-btn[data-group=learn]')).trim(), 'Learn');
  assert.match(await text(p, '#view-guide .page-intro h1'), /^Explainer Handbook/);
  assert.equal(await text(p, '#guide-article h1'), 'Drugs, bioactivity & chemical space');
  assert.equal(await p.getAttribute('#guide-article', 'lang'), 'en');
  assert.equal(await p.getAttribute('#guide-toc', 'lang'), 'en');
  assert.equal(await text(p, '#reader-progress'), '09 / 25 · 05 · Drugs & chemical space');
  assert.equal(await text(p, '#guide-modules .guide-modules-head'), 'Continue in MolAstria');
  assert.match(await text(p, '#guide-modules a[href="../atlas/"]'), /Database Atlas/);
  assert.ok(!HAN.test(await text(p, 'footer')), 'footer renders in English');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle' }), p.click('#guide-modules a[href="../atlas/"]')]);
  assert.match(p.url(), /\/atlas\/(index\.html)?$/);
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'en');
  await go(p, '/manual/index.html#p08-cat05');
  await p.waitForSelector('#guide-article h1');
  await p.click('#guide-next');
  assert.equal(await text(p, '#guide-article h1'), 'Metabolites, natural products & reaction pathways');
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForSelector('#guide-article h1');
  assert.equal(await text(p, '#guide-article h1'), 'Metabolites, natural products & reaction pathways');
  // English chapters keep Chinese only in names given in parentheses (no Chinese title subtitles).
  assert.equal(await p.evaluate(() => window.CHEMDB_GUIDES_EN.guides.filter((g) => /<div class="en"/.test(g.html)).length), 0);
  const left = await p.evaluate(() => window.CHEMDB_GUIDES_EN.guides.flatMap((g) => g.html.replace(/\([^)]*\)/g, '').match(/[一-鿿]+/g) || []));
  assert.deepEqual(left, []);
  // Switching back via #guide-lang (en -> zh) updates site language without writing molastria-guide-lang.
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle' }), p.click('[data-guide-lang=zh]')]);
  await p.waitForSelector('#guide-article h1');
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'zh-CN');
  assert.equal(await p.evaluate(() => localStorage.getItem('chemhub-lang')), 'zh');
  assert.equal(await p.getAttribute('#guide-article', 'lang'), 'zh-CN');
  assert.equal(await p.getAttribute('[data-guide-lang=zh]', 'aria-pressed'), 'true');
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-guide-lang')), null);
  // Switching site language via #cr-lang (zh -> en) also switches the handbook and persists across reloads.
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle' }), p.click('#cr-lang')]);
  await p.waitForSelector('#guide-article h1');
  assert.equal(await p.evaluate(() => localStorage.getItem('chemhub-lang')), 'en');
  assert.equal(await p.getAttribute('#guide-article', 'lang'), 'en');
  assert.equal(await p.getAttribute('[data-guide-lang=en]', 'aria-pressed'), 'true');
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-guide-lang')), null);
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForSelector('#guide-article h1');
  assert.equal(await p.getAttribute('#guide-article', 'lang'), 'en');
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-guide-lang')), null);
  await finish(p);
  const en = await open();
  await go(en, '/manual/index.html?lang=en#p08-cat05');
  await en.waitForSelector('#guide-article h1');
  assert.equal(await text(en, '#guide-article h1'), 'Drugs, bioactivity & chemical space');
  assert.equal(await en.getAttribute('[data-guide-lang=en]', 'aria-pressed'), 'true');
  // Switching back (en -> zh) via #guide-lang drops ?lang=en, preserves #p08-cat05, updates full chrome, and hands off to /atlas/ in Chinese.
  await Promise.all([en.waitForNavigation({ waitUntil: 'networkidle' }), en.click('[data-guide-lang=zh]')]);
  await en.waitForSelector('#guide-article h1');
  assert.ok(!en.url().includes('lang=en'), 'query lang=en dropped after switching to Chinese');
  assert.equal(new URL(en.url()).hash, '#p08-cat05');
  assert.equal(await en.evaluate(() => document.documentElement.lang), 'zh-CN');
  assert.equal(await en.evaluate(() => localStorage.getItem('chemhub-lang')), 'zh');
  assert.equal(await en.evaluate(() => localStorage.getItem('molastria-guide-lang')), null);
  assert.equal((await text(en, '.cr-grp-btn[data-group=learn]')).trim(), '学习');
  assert.match(await text(en, '#view-guide .page-intro h1'), /^说明讲解手册/);
  assert.equal(await text(en, '#guide-article h1'), '药物、生物活性与化学空间');
  assert.equal(await en.getAttribute('#guide-article', 'lang'), 'zh-CN');
  assert.equal(await en.getAttribute('[data-guide-lang=zh]', 'aria-pressed'), 'true');
  assert.equal(await en.getAttribute('[data-guide-lang=en]', 'aria-pressed'), 'false');
  assert.equal(await text(en, '#guide-modules .guide-modules-head'), '在 MolAstria 中继续');
  assert.match(await text(en, '#guide-modules a[href="../atlas/"]'), /数据库图谱/);
  assert.ok(HAN.test(await text(en, 'footer')), 'footer renders in Chinese');
  await Promise.all([en.waitForNavigation({ waitUntil: 'networkidle' }), en.click('#guide-modules a[href="../atlas/"]')]);
  assert.match(en.url(), /\/atlas\/(index\.html)?$/);
  assert.equal(await en.evaluate(() => document.documentElement.lang), 'zh-CN');
  await finish(en);
});

check('handbook: chapter switches record browser history for Back and Forward navigation', async () => {
  const p = await open();
  await go(p, '/');
  await go(p, '/manual/?lang=en');
  await p.waitForSelector('#guide-article h1');
  assert.equal(new URL(p.url()).hash, '');
  assert.equal(await text(p, '#reader-progress'), '01 / 25 · Cover & reading map');
  const startLen = await p.evaluate(() => history.length);

  // Switch to chapter 2 via #guide-toc.
  await p.click('#guide-toc button[data-guide="1"]');
  assert.equal(new URL(p.url()).hash, '#p01-intro');
  assert.equal(await text(p, '#reader-progress'), '02 / 25 · Three-minute overview');
  assert.equal(await p.evaluate(() => history.length), startLen + 1, 'TOC switch pushes a history entry');

  // Clicking the active chapter again does not push a duplicate history entry.
  await p.click('#guide-toc button[data-guide="1"]');
  assert.equal(new URL(p.url()).hash, '#p01-intro');
  assert.equal(await p.evaluate(() => history.length), startLen + 1, 're-clicking active TOC item does not duplicate history');

  // Switch to chapter 3 via #guide-next.
  await p.click('#guide-next');
  assert.equal(new URL(p.url()).hash, '#p02-panorama');
  assert.equal(await text(p, '#reader-progress'), '03 / 25 · The big picture: layers');
  assert.equal(await p.evaluate(() => history.length), startLen + 2, '#guide-next pushes a history entry');

  // Visiting #main anchor link leaves the active chapter open, and Back returns to #p02-panorama on chapter 3.
  await p.click('footer a[href="#main"]');
  await p.waitForFunction(() => location.hash === '#main');
  assert.equal(await text(p, '#reader-progress'), '03 / 25 · The big picture: layers');
  await p.goBack();
  await p.waitForFunction(() => location.hash === '#p02-panorama');
  assert.equal(await text(p, '#reader-progress'), '03 / 25 · The big picture: layers');

  // Back steps from chapter 3 -> chapter 2 -> chapter 1 (empty hash).
  await p.goBack();
  await p.waitForFunction(() => location.hash === '#p01-intro');
  assert.equal(await text(p, '#reader-progress'), '02 / 25 · Three-minute overview');
  await p.goBack();
  await p.waitForFunction(() => location.hash === '');
  assert.equal(await text(p, '#reader-progress'), '01 / 25 · Cover & reading map');

  // Forward steps from chapter 1 -> chapter 2 -> chapter 3.
  await p.goForward();
  await p.waitForFunction(() => location.hash === '#p01-intro');
  assert.equal(await text(p, '#reader-progress'), '02 / 25 · Three-minute overview');
  await p.goForward();
  await p.waitForFunction(() => location.hash === '#p02-panorama');
  assert.equal(await text(p, '#reader-progress'), '03 / 25 · The big picture: layers');

  // Stepping Back through chapters 2 and 1 and once more exits /manual/ back to /.
  await p.goBack();
  await p.waitForFunction(() => location.hash === '#p01-intro');
  assert.equal(await text(p, '#reader-progress'), '02 / 25 · Three-minute overview');
  await p.goBack();
  await p.waitForFunction(() => location.hash === '');
  assert.equal(await text(p, '#reader-progress'), '01 / 25 · Cover & reading map');
  await p.goBack({ waitUntil: 'networkidle' });
  assert.equal(new URL(p.url()).pathname, '/', 'Back after chapter 1 returns to /');
  await finish(p);
});

check('handbook: old atlas #guide addresses open the same chapter in manual/, the database page has no handbook left', async () => {
  // The old address runs the database page first, which replaces itself with the handbook.
  const oldAddress = async (p, path, url) => { await p.goto(SITE + path, { waitUntil: 'commit' }); await p.waitForURL(url); await p.waitForSelector('#guide-article h1'); };
  const p = await open();
  await oldAddress(p, '/atlas/index.html#guide/p08-cat05', /\/manual\/index\.html#p08-cat05$/);
  assert.equal(await text(p, '#guide-article h1'), '药物、生物活性与化学空间');
  await oldAddress(p, '/atlas/index.html#guide', /\/manual\/index\.html#p01-intro$/);
  assert.equal(await text(p, '#reader-progress'), '02 / 25 · 三分钟导读');
  await finish(p);
  const en = await open();
  await oldAddress(en, '/atlas/index.html?lang=en#guide/p00-cover', /\/manual\/index\.html\?lang=en#p00-cover$/);
  assert.match(await text(en, '#guide-article h1'), /^103 entry points/);
  await finish(en);
  // The database page: resource navigation, research topics and Agent engineering only.
  const db = await open();
  await go(db, '/atlas/index.html');
  assert.deepEqual(await db.$$eval('.main-nav [data-view]', (b) => b.map((x) => x.dataset.view)), ['resources', 'agent']);
  assert.ok(await db.locator('#category-nav .category-button').count() > 10);
  assert.equal(await db.locator('#view-guide, [data-view=guide], [data-open-guide], .reading-banner, script[src*="guides-en"]').count(), 0);
  await ensureMega(db);
  assert.equal(await db.getAttribute('.cr-mega a[data-id=atlas]', 'aria-current'), 'page');
  await db.evaluate(() => { location.hash = '#agent'; });
  await db.waitForFunction(() => document.querySelector('.cr-mega a[data-id=agent]').getAttribute('aria-current') === 'page' && !document.getElementById('view-agent').hidden);
  await finish(db);
  // Entry points elsewhere on the site lead to the new address: the home page and a handbook card in the network view.
  const home = await open();
  await go(home, '/index.html');
  assert.deepEqual(await home.$$eval('a[href*="atlas/index.html#guide"]', (a) => a.length), 0);
  assert.equal(await home.getAttribute('#pr-links', 'aria-labelledby'), 'pr-tab-compchem');
  assert.equal(await home.getByRole('tabpanel', { name: '计算化学研究者' }).getAttribute('id'), 'pr-links');
  await home.click('#persona-router [data-persona="learner"]');
  assert.equal(await home.getAttribute('#pr-links', 'aria-labelledby'), 'pr-tab-learner');
  assert.equal(await home.getAttribute('#pr-tab-learner', 'aria-controls'), 'pr-links');
  assert.equal(await home.getByRole('tabpanel', { name: '新手与学生' }).getAttribute('id'), 'pr-links');
  assert.equal(await home.locator('#pr-links a[href="chemistry/computational/index.html"]').count(), 1, 'learners start with the computational chemistry hall');
  assert.match(await home.getAttribute('#pr-route', 'href'), /start\/index\.html#path-zero$/, 'and with a guided route');
  await go(home, '/hub/network.html?q=PubChem');
  const card = home.locator('#netResults a[href*="manual/index.html#"]').first();
  await card.waitFor();
  const href = await card.getAttribute('href');
  await card.click();
  await home.waitForURL(new RegExp(`/manual/index\\.html${href.slice(href.indexOf('#'))}$`));
  await home.waitForSelector('#guide-toc button.active');
  await finish(home);
});

check('agent: the Agent section shows chemdb-agent 0.4.0 as implemented, the integrated counts match the catalogue, the download is the packed source', async () => {
  const p = await open();
  await go(p, '/atlas/index.html#agent');
  await p.waitForFunction(() => !document.getElementById('view-agent').hidden);
  assert.match(await text(p, '#view-agent .agent-intro .pill'), /v0\.4\.0/);
  // The query tools, QCArchive and export are wired now; only the "not yet covered" row stays pending.
  assert.doesNotMatch(await p.innerText('#view-agent'), /占位|待接线/);
  assert.equal(await p.locator('#view-agent .state.pending').count(), 1);
  assert.equal(await p.locator('#view-agent .agent-flow .planned').count(), 0);
  // "已有接入模块" in the metrics and the filter tab is the number of catalogue entries with a module.
  const n = await p.evaluate(() => window.CHEMDB_CONTENT.resources.filter((r) => ['adapter', 'optimade'].includes(r.integration)).length);
  assert.equal(n, 13);
  assert.equal(await text(p, '[data-filter=integrated] span'), String(n));
  assert.match(await text(p, '.metrics > div:nth-child(3) strong'), new RegExp(`^${n}`));
  // Four research paths, every resource they name is in the catalogue.
  for (const task of ['molecule', 'crystal', 'basis', 'qm']) {
    await p.click(`[data-task=${task}]`);
    const names = await p.$$eval('#plan-result .plan-resource-list button', (b) => b.map((x) => x.textContent.replace('↗', '').trim()));
    assert.ok(names.length >= 3 && names.every(Boolean), `${task}: ${names}`);
  }
  await p.click('[data-code=python]');
  assert.match(await text(p, '#code-content'), /export_training_set/);
  await p.click('[data-code=mcp]');
  assert.match(await text(p, '#code-content'), /chemdb_agent\.server/);
  await p.click('#am-example');
  await p.waitForSelector('#am-result:not([hidden])');
  assert.equal(await p.locator('table#am-records thead th[scope="col"]').count(), 3);
  assert.ok((await text(p, 'table#am-records caption.sr-only')).trim().length > 0);
  assert.equal(await p.locator('#am-records tbody tr').count(), 8);
  const cellMeta = await p.evaluate(() => {
    const cells = [...document.querySelectorAll('#am-records tbody th, #am-records tbody td')];
    return {
      count: cells.length,
      allLabeled: cells.every((c) => Boolean(c.getAttribute('data-label')?.trim())),
      rowHeaders: document.querySelectorAll('#am-records tbody th[scope="row"]').length,
    };
  });
  assert.equal(cellMeta.count, 24);
  assert.equal(cellMeta.rowHeaders, 8);
  assert.equal(cellMeta.allLabeled, true);
  const origViewport = p.viewportSize();
  await p.setViewportSize({ width: 320, height: 800 });
  const narrow = await p.evaluate(() => {
    const thead = document.querySelector('table#am-records thead');
    const firstTd = document.querySelector('table#am-records tbody td');
    return {
      theadDisplay: thead ? getComputedStyle(thead).display : null,
      beforeContent: firstTd ? getComputedStyle(firstTd, '::before').content : null,
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  });
  assert.notEqual(narrow.theadDisplay, 'none');
  assert.ok(narrow.beforeContent && narrow.beforeContent !== 'none' && narrow.beforeContent !== '""');
  assert.equal(narrow.overflow, false);
  if (origViewport) await p.setViewportSize(origViewport);
  await p.check('#am-flagged');
  assert.equal(await p.locator('#am-records tbody tr').count(), 2);
  assert.equal(await p.locator('#am-records tbody .am-flag').count(), 2);
  await p.click('#am-clear');
  assert.ok(await p.isHidden('#am-result'));
  const sample = Buffer.from('synthetic data for local verification');
  const manifest = { file: 'sample.extxyz', format: 'extxyz', n_records: 1, sha256: createHash('sha256').update(sample).digest('hex'),
    records: [{ record_id: 'sample:LiF', database: 'test', theory_key: 'PBE', level_of_theory: {method:'PBE'},
      energy_type: 'formation_per_atom', energy_unit: 'eV/atom', energy_field: 'formation_energy_per_atom', license: 'CC0-1.0' }] };
  await p.setInputFiles('#am-manifest', {name:'sample.manifest.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(manifest))});
  await p.waitForSelector('#am-data', { state: 'attached' });
  assert.match(await text(p, '#am-result'), /eV\/atom/);
  const upload = buffer => p.setInputFiles('#am-data', {name:'sample.extxyz',mimeType:'text/plain',buffer});
  await upload(sample);
  await p.waitForSelector('#am-match.am-ok');
  await upload(Buffer.from('mismatch'));
  await p.waitForSelector('#am-match.am-error');
  await p.click('#am-clear');
  // The download button serves the zip built by tools/pack-chemdb-agent.py.
  const href = await p.getAttribute('#view-agent a[download]', 'href');
  assert.equal(href, 'downloads/chemdb-agent.zip');
  const res = await p.request.get(new URL(href, p.url()).href);
  assert.equal(res.status(), 200);
  const zip = await res.body();
  assert.equal(zip.subarray(0, 2).toString(), 'PK');
  assert.ok(['src/chemdb_agent/server.py', 'src/chemdb_agent/export.py', 'CHANGELOG.md'].every((f) => zip.includes(`chemdb-agent/${f}`)));
  assert.ok(!zip.includes('__pycache__') && !zip.includes('.venv/'));
  await go(p, '/atlas/index.html#resources');
  await p.click('[data-filter=integrated]');
  assert.match(await text(p, '#results-count'), new RegExp(`共 ${n} 条`));
  await finish(p);
});

check('top bar: five groups in one row at desktop widths in both languages, a single 栏目 sheet when they do not fit, the menu opens, switches and closes', async () => {
  for (const lang of ['zh', 'en']) {
    for (const width of [390, 768, 1024, 1181, 1366, 1920]) {
      const p = await open({ viewport: { width, height: 800 } });
      await go(p, `/atlas/index.html${lang === 'en' ? '?lang=en' : ''}#agent`);
      await p.waitForFunction(() => !document.documentElement.dataset.i18n);
      const bar = await p.evaluate(() => {
        const row = document.querySelector('.cr-links');
        const shown = [...row.children].filter((el) => el.offsetWidth);
        return {
          tops: [...new Set(shown.map((el) => Math.round(el.getBoundingClientRect().top)))],
          groups: [...row.querySelectorAll('.cr-grp-btn')].filter((b) => b.offsetWidth).map((b) => b.dataset.group),
          menu: !!row.querySelector('.cr-menu-btn').offsetWidth,
          where: row.querySelector('.cr-where').textContent,
          current: document.querySelector('.cr-grp-btn[data-group=models]').hasAttribute('data-current'),
          header: document.querySelector('.cr-header').offsetHeight, wide: document.documentElement.scrollWidth > innerWidth + 1,
        };
      });
      const where = `${lang} ${width}px`;
      assert.ok(!bar.wide, `${where}: the page scrolls sideways`);
      if (width >= 1024) {
        assert.deepEqual(bar.groups, ['find', 'learn', 'explore', 'models', 'make'], `${where}: groups`);
        assert.equal(bar.tops.length, 1, `${where}: on ${bar.tops.length} rows`);
        assert.ok(bar.header <= 70 && !bar.menu, `${where}: header ${bar.header}px, 栏目 button ${bar.menu}`);
        assert.ok(bar.current, `${where}: 模型与 AI marked current for Agent 工程`);
      } else {
        assert.ok(bar.menu && !bar.groups.length, `${where}: one 栏目 button`);
        assert.match(bar.where, lang === 'en' ? /Agent/ : /Agent 工程/, `${where}: the button says where you are`);
      }
      await p.context().close();
    }
  }
  // Every section of the old flat list is still one click away, and every link in the menu resolves to a page.
  const p = await open({ viewport: { width: 1366, height: 800 } });
  await go(p, '/manual/index.html');
  await ensureMega(p);
  const ids = await p.$$eval('.cr-mega a.cr-item[data-id]', (a) => a.map((x) => x.dataset.id));
  for (const id of ['search', 'atlas', 'network', 'research', 'radar', 'digest', 'hub', 'chat', 'manual', 'videos', 'programming', 'learn', 'review', 'shelf', 'pet', 'qchem', 'quantum', 'fundamental', 'realms', 'openmodels', 'aimath', 'scimodels', 'models', 'lab', 'train', 'agent', 'code', 'journals', 'api', 'download']) assert.ok(ids.includes(id), `menu has ${id}`);
  assert.ok(!ids.includes('meta'), 'Meta is no longer its own section; it sits under 开放模型馆');
  const hrefs = await p.$$eval('.cr-mega a[href]', (a) => [...new Set(a.map((x) => x.href.split('#')[0]))]);
  for (const h of hrefs) assert.equal((await p.request.get(h)).status(), 200, h);
  // Keyboard: ArrowDown on a group opens it with focus on its first link; Escape closes and returns focus. Hover switches groups.
  await p.focus('.cr-grp-btn[data-group=learn]');
  await p.keyboard.press('ArrowDown');
  assert.equal(await p.getAttribute('.cr-grp-btn[data-group=learn]', 'aria-expanded'), 'true');
  assert.equal(await p.evaluate(() => document.activeElement.dataset.id), 'start', 'the guided routes come first in 学习');
  assert.ok(await p.locator('.cr-sec[data-group=learn][data-active]').isVisible());
  await p.hover('.cr-grp-btn[data-group=models]');
  await p.waitForSelector('.cr-sec[data-group=models][data-active]');
  assert.ok(await p.locator('.cr-mega a[data-id=openmodels] ~ .cr-subs a[href*="open-models/deepmind"]').count() || await p.locator('.cr-cell[data-id=openmodels] .cr-subs a[href*="open-models/deepmind"]').count(), 'pavilions under 开放模型馆');
  await p.keyboard.press('Escape');
  assert.ok(await p.locator('#cr-mega').isHidden());
  assert.equal(await p.evaluate(() => document.activeElement.dataset.group), 'models', 'focus back on the group that was open');
  await p.click('.cr-grp-btn[data-group=find]');
  await p.click('main', { position: { x: 5, y: 400 } });
  assert.ok(await p.locator('#cr-mega').isHidden(), 'a click outside closes the menu');
  // The menu stays inside the window at a short height.
  await p.setViewportSize({ width: 1366, height: 520 });
  await p.click('.cr-grp-btn[data-group=find]');
  assert.ok(await p.evaluate(() => document.getElementById('cr-mega').getBoundingClientRect().bottom <= innerHeight + 1), 'menu fits the window');
  await finish(p);
});

check('sub-page links: #cr-mega and #contents meet WCAG 2.2 target-size (24px min, no overlap) on desktop and mobile', async () => {
  const axePath = fileURLToPath(new URL('./node_modules/axe-core/axe.min.js', import.meta.url));
  const scanTargetSize = (p, selector) => p.evaluate(async (sel) => {
    const res = await window.axe.run(sel, { runOnly: ['target-size'], resultTypes: ['violations'] });
    return res.violations.flatMap((v) => v.nodes.map((n) => `${n.target.join(' ')}: ${n.failureSummary}`));
  }, selector);

  const groups = ['find', 'learn', 'explore', 'models', 'make'];
  for (const [path, colorScheme] of [['/index.html', 'light'], ['/atlas/index.html', 'dark']]) {
    // Desktop (1280x800): check every mega-menu group and (on /) #contents
    const d = await open({ viewport: { width: 1280, height: 800 }, colorScheme });
    await go(d, path);
    await d.addScriptTag({ path: axePath });
    let totalPills = 0;
    for (const g of groups) {
      await d.click(`.cr-grp-btn[data-group=${g}]`);
      await d.waitForSelector(`.cr-sec[data-group=${g}][data-active]`);
      const violations = await scanTargetSize(d, '#cr-mega');
      assert.deepEqual(violations, [], `${path} desktop group=${g} target-size violations`);
      const stats = await d.$$eval(`.cr-sec[data-group=${g}] .cr-cell`, (cells) => cells.flatMap((cell) => {
        const item = cell.querySelector('.cr-item');
        const itemRect = item.getBoundingClientRect();
        return [...cell.querySelectorAll('.cr-subs a')].map((a) => {
          const r = a.getBoundingClientRect();
          return { text: a.textContent.trim(), w: r.width, h: r.height, sep: r.top - itemRect.bottom };
        });
      }));
      for (const s of stats) {
        assert.ok(s.w >= 24 && s.h >= 26, `${path} desktop pill "${s.text}" size ${s.w.toFixed(1)}x${s.h.toFixed(1)}`);
        assert.ok(s.sep >= 0, `${path} desktop pill "${s.text}" overlaps .cr-item by ${s.sep.toFixed(1)}px`);
      }
      totalPills += stats.length;
      await d.keyboard.press('Escape');
    }
    assert.ok(totalPills >= 19, `${path} desktop saw ${totalPills} sub-page pills`);

    if (path === '/index.html') {
      const violations = await scanTargetSize(d, '#contents');
      assert.deepEqual(violations, [], '/index.html desktop #contents target-size violations');
      const ctStats = await d.$$eval('#contents .ct-subs a', (as) => as.map((a) => {
        const r = a.getBoundingClientRect();
        return { text: a.textContent.trim(), w: r.width, h: r.height };
      }));
      assert.ok(ctStats.length >= 19, `desktop #contents saw ${ctStats.length} sub-page links`);
      for (const s of ctStats) {
        assert.ok(s.w >= 24 && s.h >= 24, `desktop #contents link "${s.text}" size ${s.w.toFixed(1)}x${s.h.toFixed(1)}`);
      }
    }
    await finish(d);

    // Mobile (390x844): open #cr-mega sheet (all groups visible) and check #contents + horizontal overflow
    const m = await open({ viewport: { width: 390, height: 844 }, colorScheme });
    await go(m, path);
    await m.addScriptTag({ path: axePath });
    assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${path} mobile no horizontal overflow`);
    if (path === '/index.html') {
      const violations = await scanTargetSize(m, '#contents');
      assert.deepEqual(violations, [], '/index.html mobile #contents target-size violations');
      const ctStats = await m.$$eval('#contents .ct-subs a', (as) => as.map((a) => {
        const r = a.getBoundingClientRect();
        return { text: a.textContent.trim(), w: r.width, h: r.height };
      }));
      for (const s of ctStats) {
        assert.ok(s.w >= 24 && s.h >= 24, `mobile #contents link "${s.text}" size ${s.w.toFixed(1)}x${s.h.toFixed(1)}`);
      }
    }
    await m.click('.cr-menu-btn');
    await m.waitForSelector('#cr-mega:not([hidden])');
    const mobileViolations = await scanTargetSize(m, '#cr-mega');
    assert.deepEqual(mobileViolations, [], `${path} mobile #cr-mega target-size violations`);
    const mStats = await m.$$eval('#cr-mega .cr-cell', (cells) => cells.flatMap((cell) => {
      const item = cell.querySelector('.cr-item');
      const itemRect = item.getBoundingClientRect();
      return [...cell.querySelectorAll('.cr-subs a')].map((a) => {
        const r = a.getBoundingClientRect();
        return { text: a.textContent.trim(), w: r.width, h: r.height, sep: r.top - itemRect.bottom };
      });
    }));
    assert.ok(mStats.length >= 19, `${path} mobile saw ${mStats.length} sub-page pills`);
    for (const s of mStats) {
      assert.ok(s.w >= 24 && s.h >= 26, `${path} mobile pill "${s.text}" size ${s.w.toFixed(1)}x${s.h.toFixed(1)}`);
      assert.ok(s.sep >= 0, `${path} mobile pill "${s.text}" overlaps .cr-item by ${s.sep.toFixed(1)}px`);
    }
    assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${path} mobile open menu no horizontal overflow`);
    await finish(m);
  }
});

check('top bar search: Ctrl+K opens it on every route, Ctrl+/ focuses local catalog search, openMenu focuses inside #cr-mega, and ranked search puts exact hits first', async () => {
  const p = await open({ viewport: { width: 1280, height: 800 } });
  // Ctrl+K opens #cr-mega and focuses .cr-find input on every route, with .cr-kbd visible
  for (const route of ['/index.html', '/atlas/index.html', '/manual/index.html', '/lab/index.html', '/spectra/index.html']) {
    await go(p, route);
    // Chromium may still be handing focus to the new document on a cold navigation.
    await p.bringToFront();
    await p.waitForFunction(() => document.hasFocus() && document.body.classList.contains('cr-ready'));
    await p.keyboard.press('Control+k');
    try {
      await p.waitForSelector('#cr-mega:not([hidden])');
    } catch (error) {
      const state = await p.evaluate(() => ({
        focus: document.activeElement?.tagName,
        dialogs: [...document.querySelectorAll('dialog[open], [aria-modal="true"]:not([hidden])')].map(el => el.id),
        loaded: typeof window.__MOLASTRIA_NAV_PANELS_INIT__ === 'function',
      }));
      throw new Error(`${route}: Ctrl+K failed ${JSON.stringify({ ...state, errors: p.errors })}`, { cause: error });
    }
    assert.ok(await p.locator('#cr-mega').isVisible(), `${route}: Ctrl+K opens #cr-mega`);
    assert.ok(await p.evaluate(() => document.activeElement.matches('.cr-find input')), `${route}: Ctrl+K focuses search input`);
    assert.ok(await p.locator('#cr-mega .cr-kbd').isVisible(), `${route}: .cr-kbd is visible`);
    await p.keyboard.press('Escape');
    assert.ok(await p.locator('#cr-mega').isHidden(), `${route}: Escape closes #cr-mega`);
  }
  // Bare '/' never steals focus (WCAG 2.2 SC 2.1.4); Ctrl+/ focuses local #search on / and /atlas/ (with <kbd>Ctrl/⌘+/</kbd>)
  for (const route of ['/index.html', '/atlas/index.html']) {
    await go(p, route);
    assert.equal((await text(p, route === '/index.html' ? '.searchbar kbd' : '.searchbox kbd')).trim(), 'Ctrl/⌘+/', `${route}: kbd hint is Ctrl/⌘+/`);
    await p.keyboard.press('/');
    assert.notEqual(await p.evaluate(() => document.activeElement.id), 'search', `${route}: bare / does not steal focus to #search`);
    await p.keyboard.press('Control+/');
    assert.equal(await p.evaluate(() => document.activeElement.id), 'search', `${route}: Ctrl+/ focuses #search`);
    await p.keyboard.type('a/b');
    assert.equal(await p.inputValue('#search'), 'a/b', `${route}: / types normally inside input`);
    await p.fill('#search', '');
  }
  // Enter on Discover (desktop) moves focus into #cr-mega immediately; Escape returns focus to trigger
  await go(p, '/index.html?lang=en');
  await p.focus('.cr-grp-btn[data-group=find]');
  await p.keyboard.press('Enter');
  await p.waitForSelector('#cr-mega:not([hidden])');
  assert.ok(await p.locator('#cr-mega').isVisible());
  assert.ok(await p.evaluate(() => document.getElementById('cr-mega').contains(document.activeElement)), 'desktop Enter moves focus inside #cr-mega');
  await p.keyboard.press('Escape');
  assert.ok(await p.locator('#cr-mega').isHidden());
  assert.equal(await p.evaluate(() => document.activeElement.dataset.group), 'find', 'Escape returns focus to trigger');
  // Tiered ranked search: exact queries rank their target first with .cr-hit and Enter opens it
  await p.keyboard.press('Control+k');
  for (const [q, expectedId] of [['quantum', 'quantum'], ['nmr', 'nmr'], ['handbook', 'manual'], ['lab', 'lab'], ['md', 'md'], ['fortran', 'programming'], ['DeepMind', 'openmodels']]) {
    await p.fill('.cr-find input', q);
    const rankedIds = await p.$$eval('.cr-cell:not([hidden])', (c) => c.map((x) => x.dataset.id));
    assert.equal(rankedIds[0], expectedId, `query "${q}" ranks ${expectedId} first (got ${rankedIds.slice(0, 3)})`);
    assert.equal(await p.getAttribute('.cr-item.cr-hit', 'data-id'), expectedId, `query "${q}" marks ${expectedId} with .cr-hit`);
  }
  // ArrowDown / ArrowUp traverse ranked results in visual score order (first ArrowDown moves directly from result 1 to result 2)
  await p.fill('.cr-find input', 'quantum');
  const qIds = await p.$$eval('.cr-ranked .cr-item[data-id]', (a) => a.map((x) => x.dataset.id));
  assert.ok(qIds.length >= 2);
  await p.keyboard.press('ArrowDown');
  assert.equal(await p.evaluate(() => document.activeElement.dataset.id), qIds[1]);
  assert.equal(await p.getAttribute('.cr-item.cr-hit', 'data-id'), qIds[1]);
  await p.keyboard.press('ArrowUp');
  assert.equal(await p.evaluate(() => document.activeElement.dataset.id), qIds[0]);
  assert.equal(await p.getAttribute('.cr-item.cr-hit', 'data-id'), qIds[0]);
  // Clearing restores all 5 groups, removes .cr-hit, and Enter on blank input does not navigate
  await p.fill('.cr-find input', '');
  assert.equal(await p.locator('.cr-item.cr-hit').count(), 0);
  assert.equal(await p.locator('.cr-sec:not([hidden])').count(), 5);
  const urlBeforeBlankEnter = p.url();
  await p.keyboard.press('Enter');
  assert.equal(p.url(), urlBeforeBlankEnter, 'Enter on blank Ctrl+K input performs no navigation');
  // Empty state renders interactive catalog handoff rows and Enter navigates to Unified Search
  // (a word no section, chapter, demo or tool of the site mentions: “PubChem” now finds the pages that use it)
  await p.fill('.cr-find input', 'zzqqxxyy');
  await p.waitForSelector('.cr-none:not([hidden])');
  assert.equal(await p.locator('.cr-ranked .cr-handoff-item').count(), 2, 'zero-hit query renders two handoff links');
  assert.equal(await p.getAttribute('.cr-item.cr-hit', 'data-handoff'), 'search', 'Unified Search handoff is active by default');
  await p.fill('.cr-find input', 'quantum');
  await p.keyboard.press('Enter');
  await p.waitForURL(/\/quantum\/index\.html/);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=quantum]', 'aria-current'), 'page');
  await p.evaluate(() => localStorage.setItem('chemhub-lang', 'zh'));
  // phones: Enter/tap on Sections keeps .cr-find input unfocused, focuses current section, hides .cr-mega-foot; Escape returns focus to trigger
  const m = await open({ viewport: { width: 390, height: 844 } });
  await go(m, '/manual/index.html');
  await m.focus('.cr-menu-btn');
  await m.keyboard.press('Enter');
  await m.waitForSelector('#cr-mega.cr-all:not([hidden])');
  assert.ok(await m.evaluate(() => document.getElementById('cr-mega').classList.contains('cr-all')));
  assert.ok(await m.evaluate(() => !document.activeElement.matches('.cr-find input')), 'mobile Sections does not focus .cr-find input');
  assert.equal(await m.evaluate(() => document.activeElement.dataset.id), 'manual', 'mobile Sections focuses current section item');
  assert.equal(await m.evaluate(() => getComputedStyle(document.querySelector('.cr-mega-foot')).display), 'none', 'mobile hides .cr-mega-foot');
  assert.equal(await m.$$eval('.cr-sec', (s) => s.filter((x) => x.offsetHeight).length), 5);
  const box = await m.$eval('#cr-mega', (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right }; });
  assert.ok(box.l >= -1 && box.r <= 391, `sheet inside the screen: ${box.l}–${box.r}`);
  await m.fill('.cr-find input', 'python');
  assert.ok((await m.$$eval('.cr-cell:not([hidden])', (c) => c.map((x) => x.dataset.id))).includes('programming'));
  await m.keyboard.press('Escape');
  assert.ok(await m.locator('#cr-mega').isHidden());
  assert.ok(await m.evaluate(() => document.activeElement.classList.contains('cr-menu-btn')), 'mobile Escape returns focus to trigger');
  await finish(m);
  await finish(p);
});

check('header order and account: groups and buttons drag into a new order that is kept; Sign in panel; signed-in avatar, plan, allowance, sign out', async () => {
  const p = await open({ viewport: { width: 1440, height: 900 } });
  await go(p, '/manual/index.html');
  const order = () => p.evaluate(() => ({ g: [...document.querySelectorAll('.cr-grps .cr-grp-btn')].map((b) => b.dataset.group), rail: [...document.querySelectorAll('.cr-rail [data-rail]')].map((b) => b.dataset.rail), t: [...document.querySelectorAll('.cr-tools > [data-tool]')].map((b) => b.dataset.tool) }));
  const drag = async (from, to) => {
    const a = await p.locator(from).boundingBox(), b = await p.locator(to).boundingBox();
    await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await p.mouse.down();
    for (let i = 1; i <= 12; i++) { await p.mouse.move(a.x + a.width / 2 + (b.x - 10 - a.x) * i / 12, a.y + a.height / 2); await p.waitForTimeout(16); }
    assert.ok(await p.locator('.cr-header .cr-lifted').count() === 1, 'the dragged item is lifted');
    await p.mouse.up();
    await p.waitForTimeout(500);
  };
  await drag('.cr-grp-btn[data-group=explore]', '.cr-grp-btn[data-group=find]');
  let o = await order();
  assert.deepEqual(o.g, ['explore', 'find', 'learn', 'models', 'make']);
  assert.deepEqual(o.rail, o.g, 'the menu rail follows');
  assert.ok(await p.locator('#cr-mega').isHidden(), 'a drag does not open the menu');
  await drag('#cr-theme', '#cr-jump');
  o = await order();
  assert.equal(o.t[0], 'theme');
  assert.equal(await p.evaluate(() => document.documentElement.dataset.theme || ''), '', 'a drag does not press the button');
  // keyboard: Alt + Shift + arrow
  await p.focus('#cr-theme');
  await p.keyboard.press('Alt+Shift+ArrowRight');
  assert.equal((await order()).t[1], 'theme');
  await p.reload();
  o = await order();
  assert.deepEqual(o.g, ['explore', 'find', 'learn', 'models', 'make'], 'kept after reload');
  assert.equal(o.t[1], 'theme');
  // a plain click still opens the group
  await p.click('.cr-grp-btn[data-group=learn]');
  await p.waitForSelector('#cr-mega:not([hidden])');
  assert.ok(await p.locator('#cr-mega').isVisible());
  await p.keyboard.press('Escape');
  // the arrange panel puts the default order back
  await p.evaluate(() => document.querySelector('.cr-pins-edit').click());
  await p.click('.cr-arr-order');
  await p.click('.cr-arr-done');
  o = await order();
  assert.deepEqual(o.g, ['find', 'learn', 'explore', 'models', 'make']);
  assert.equal(o.t.join(), 'jump,acct,lang,disp,bg,theme,ai');
  assert.deepEqual(await p.evaluate(() => [localStorage.getItem('molastria-nav-groups'), localStorage.getItem('molastria-nav-tools')]), [null, null]);

  // signed out: "登录" opens a panel that leads to sign-in, Pro, the API, the weekly picks and the desktop app
  assert.equal(await text(p, '#cr-acct'), '登录');
  await p.click('#cr-acct');
  await p.waitForSelector('#cr-acct-pop:not([hidden])');
  assert.ok(await p.locator('#cr-acct-pop').isVisible());
  const hrefs = await p.$$eval('#cr-acct-pop a', (a) => a.map((x) => new URL(x.href).pathname + new URL(x.href).hash));
  for (const h of ['/pro/account.html', '/pro/index.html', '/api/index.html', '/digest/index.html', '/download/index.html', '/pro/account.html#vip']) assert.ok(hrefs.includes(h), `panel links ${h}: ${hrefs}`);
  await p.keyboard.press('Escape');
  assert.ok(await p.locator('#cr-acct-pop').isHidden());
  // #vip on the account page opens the card field
  await go(p, '/pro/account.html#vip');
  await p.waitForSelector('#card-field:not([hidden])');

  // signed in (Pro): the initial, the plan, this month's allowance, the account page's parts, and signing out from the header
  await p.evaluate(() => { localStorage.setItem('molastria-session', 'tok'); localStorage.setItem('molastria-account', JSON.stringify({ email: 'ada@example.edu', pro: true, role: 'pro', plan: 'pro_year', cycle: 'year', usage: { period: 'month', asks: 42, limit: 300 } })); sessionStorage.setItem('molastria-account-checked', '1'); });
  await go(p, '/manual/index.html');
  assert.equal(await p.getAttribute('#cr-acct', 'data-state'), 'pro');
  assert.equal(await text(p, '#cr-acct .cr-avatar'), 'A');
  await p.click('#cr-acct');
  await p.waitForSelector('#cr-acct-pop:not([hidden])');
  assert.equal(await text(p, '.cr-ap-mail'), 'ada@example.edu');
  assert.equal(await text(p, '.cr-ap-plan'), 'Pro');
  assert.match(await text(p, '.cr-ap-meter'), /42 \/ 300/);
  const inHrefs = await p.$$eval('#cr-acct-pop a', (a) => a.map((x) => new URL(x.href).pathname + new URL(x.href).hash));
  for (const h of ['/pro/account.html', '/pro/account.html#keys-card', '/pro/account.html#digest-card', '/pro/account.html#manage', '/download/index.html']) assert.ok(inHrefs.includes(h), `signed-in panel links ${h}`);
  await p.click('.cr-ap-out');
  await p.waitForSelector('#cr-acct[data-state=out]');
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-session')), null);

  // English and phones: the panel speaks English; on a phone the button sits in the second row and the panel fits the screen
  await go(p, '/manual/index.html?lang=en');
  assert.equal(await text(p, '#cr-acct'), 'Sign in');
  assert.equal(await text(p, '#cr-lang'), '中', 'the language button is not run through the dictionary');
  const m = await open({ viewport: { width: 390, height: 844 } });
  await go(m, '/manual/index.html');
  assert.ok(await m.evaluate(() => document.getElementById('cr-acct').parentElement.matches('.cr-links')));
  assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  await m.click('#cr-acct');
  await m.waitForSelector('#cr-acct-pop:not([hidden])');
  const box = await m.$eval('#cr-acct-pop', (el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right }; });
  assert.ok(box.l >= 0 && box.r <= 390, `panel inside the screen: ${box.l}–${box.r}`);
  await finish(m);
  await finish(p);
});

check('what’s new: a dot on the account button, a row in its panel, the sheet with rings, more, mark all, back to the panel; once-per-release popup on the home page; never for a first visit', async () => {
  const returning = () => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('chemhub-theme', 'light'); localStorage.setItem('molastria-dft', JSON.stringify({ seen: ['why', 'hk', 'ks'] })); } };
  const p = await open({ init: returning });
  await go(p, '/dft/index.html');
  assert.equal(await p.locator('#cr-acct .cr-up-dot').count(), 1, 'a returning visitor sees the dot');
  await p.click('#cr-acct');
  await p.waitForSelector('#cr-acct-pop:not([hidden])');
  assert.equal(await p.locator('.cr-acct-pop [data-updates] .cr-up-new').count(), 1);
  await p.click('.cr-acct-pop [data-updates]');
  await p.waitForSelector('.up-scrim.open');
  assert.ok(await p.locator('.up-back').isVisible(), 'back button when opened from the account panel');
  assert.equal(await p.locator('#cr-acct .cr-up-dot').count(), 0, 'opening the sheet clears the dot');
  assert.equal(await p.getAttribute('.up-row[data-id=dft] .up-ring', 'aria-label'), '已读 3 / 10 章');
  assert.ok((await p.locator('.up-row').count()) >= 10);
  await p.click('.up-row[data-id=dft] .up-more');
  assert.ok(await p.locator('#up-m-dft').isVisible());
  assert.match(await p.getAttribute('#up-m-dft .up-go', 'href'), /\/dft\/index\.html$/);
  const n = Number(await text(p, '.up-all-n'));
  assert.ok(n > 0);
  await p.click('.up-all-btn');
  assert.equal(await text(p, '.up-all-n'), '0');
  assert.equal(await p.locator('.up-new').count(), 0);
  await p.click('.up-back');
  await p.waitForSelector('#cr-acct-pop:not([hidden])');
  await p.waitForSelector('.up-scrim', { state: 'hidden' });
  await p.keyboard.press('Escape');
  // footer link on any page; Esc closes
  await p.click('.cr-legal a[data-updates]');
  await p.waitForSelector('.up-scrim.open');
  assert.ok(await p.locator('.up-back').isHidden());
  await p.keyboard.press('Escape');
  await p.waitForSelector('.up-scrim', { state: 'hidden' });
  // ?updates=1 opens it and leaves the address clean
  await go(p, '/spectra/index.html?updates=1');
  await p.waitForSelector('.up-scrim.open');
  assert.ok(!p.url().includes('updates=1'));
  // English
  await go(p, '/dft/index.html?lang=en&updates=1');
  await p.waitForSelector('.up-scrim.open');
  assert.equal(await text(p, '#up-title'), 'What’s new');
  assert.ok(!/[一-鿿]/.test(await text(p, '.up-sheet')), 'no Chinese in the English sheet');
  await finish(p);
  // the home page pops it once per release for returning visitors (automation is told apart by navigator.webdriver, so hide it)
  const q = await open({ init: () => { Object.defineProperty(navigator, 'webdriver', { get: () => false }); if (!sessionStorage.getItem('s')) { sessionStorage.setItem('s', '1'); localStorage.setItem('chemhub-theme', 'light'); localStorage.setItem('molastria-entrance', '1'); sessionStorage.setItem('molastria-entrance', '1'); } } });
  await q.bringToFront();
  await go(q, '/index.html');
  await q.waitForFunction(() => document.visibilityState === 'visible');
  await q.waitForSelector('.up-scrim.open', { timeout: 6000 });
  const opened = await q.evaluate(() => JSON.parse(localStorage.getItem('molastria-updates')));
  assert.ok(opened.seen && opened.seen === opened.pop, 'only a rendered sheet counts as seen');
  await q.keyboard.press('Escape');
  await q.reload({ waitUntil: 'networkidle' });
  await q.waitForTimeout(3200);
  assert.equal(await q.locator('.up-scrim.open').count(), 0, 'only once');
  await finish(q);
  // a first visit: no dot, no popup (including ?lang=en on subpages and reduced-motion home)
  const r = await open({ init: () => Object.defineProperty(navigator, 'webdriver', { get: () => false }) });
  await go(r, '/dft/index.html');
  assert.equal(await r.locator('#cr-acct .cr-up-dot').count(), 0);
  const enManual = await open({ init: () => Object.defineProperty(navigator, 'webdriver', { get: () => false }) });
  await go(enManual, '/manual/index.html?lang=en');
  const enManualUp = await enManual.evaluate(() => JSON.parse(localStorage.getItem('molastria-updates') || 'null'));
  assert.match(enManualUp?.seen || '', /^\d{4}-\d{2}-\d{2}$/, 'manual ?lang=en first visit sets seen');
  assert.equal(enManualUp?.pop, enManualUp?.seen, 'manual ?lang=en first visit sets pop');
  assert.equal(await enManual.locator('#cr-acct .cr-up-dot').count(), 0, 'manual ?lang=en first visit has no dot');
  assert.equal(await enManual.locator('.up-scrim.open').count(), 0, 'manual ?lang=en first visit does not open sheet');
  const enHome = await open({ reducedMotion: 'reduce', init: () => Object.defineProperty(navigator, 'webdriver', { get: () => false }) });
  await go(enHome, '/?lang=en');
  await enHome.waitForTimeout(2000);
  const enHomeUp = await enHome.evaluate(() => JSON.parse(localStorage.getItem('molastria-updates') || 'null'));
  assert.match(enHomeUp?.seen || '', /^\d{4}-\d{2}-\d{2}$/, 'reduced-motion /?lang=en first visit sets seen');
  assert.equal(enHomeUp?.pop, enHomeUp?.seen, 'reduced-motion /?lang=en first visit sets pop');
  assert.equal(await enHome.locator('#cr-acct .cr-up-dot').count(), 0, 'reduced-motion /?lang=en first visit has no dot');
  assert.equal(await enHome.locator('.up-scrim.open').count(), 0, 'reduced-motion /?lang=en first visit does not auto-open sheet');
  assert.deepEqual([...r.errors, ...enManual.errors, ...enHome.errors], []);
  await enManual.context().close();
  await enHome.context().close();
});

check('open model hall: every pavilion (Shanghai AI Lab with Sage-S2.1-Flash, SenseTime with SenseNova-Loop-9B and its how-to), task comparison, filters; a pavilion page with crumbs, releases and the switcher; Meta joins in; English', async () => {
  const p = await open({ viewport: { width: 1366, height: 900 } });
  await p.context().route(/^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/releases/, (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify([{ tag_name: 'v9.9.9', name: 'Stand-in release', html_url: 'https://github.com/example/example/releases/tag/v9.9.9', published_at: '2026-11-01T00:00:00Z' }]) }));
  await go(p, '/open-models/index.html');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=openmodels]', 'aria-current'), 'page');
  const orgs = pageData('open-models/om-data.js').MOLASTRIA_OM.orgs.length;
  assert.equal(await p.locator('.om-org-card').count(), orgs);
  assert.match(await p.getAttribute('.om-org-card[data-org=meta]', 'href'), /^\.\.\/meta\/index\.html$/);
  const all = await p.locator('#om-all .om-item').count();
  assert.ok(all >= 50, `${all} entries`);
  assert.ok(await p.locator('#om-tasks .om-task').count() >= 6);
  await p.click('#om-all .mx-filter button[data-kind=bio]');
  const bio = await p.locator('#om-all .om-item:not([hidden])').count();
  assert.ok(bio > 0 && bio < all, `bio filter: ${bio}`);
  assert.equal(await p.locator('#om-all .om-item:not([hidden]):not([data-kind=bio])').count(), 0);
  await p.click('#om-all .mx-filter button[data-kind=""]');
  await p.fill('#om-all .mx-search input', 'alphafold');
  const hits = await p.$$eval('#om-all .om-item:not([hidden])', (a) => a.map((x) => x.dataset.key));
  assert.ok(hits.includes('deepmind:alphafold2') && hits.includes('deepmind:alphafold3') && hits.length < 12, `search: ${hits}`);
  // a pavilion
  await p.click('.om-org-card[data-org=deepmind]');
  await p.waitForURL(/open-models\/deepmind\/index\.html/);
  assert.match(await text(p, '#om-crumbs'), /开放模型馆/);
  assert.equal(await p.locator('#om-grid .om-item').count(), 7);
  await p.waitForFunction(() => /Stand-in release/.test(document.getElementById('om-rel').textContent));
  assert.equal(await p.getAttribute('#om-switch a[aria-current=page]', 'href'), '../../open-models/deepmind/index.html');
  await p.click('#om-switch a[href$="meta/index.html"]');
  await p.waitForURL(/\/meta\/index\.html/);
  assert.match(await text(p, '#om-crumbs'), /开放模型馆/);
  assert.equal(await p.locator('#om-switch a').count(), orgs + 1);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=openmodels]', 'aria-current'), 'page', 'Meta counts as part of the hall');
  await finish(p);
  const e = await open({ viewport: { width: 390, height: 844 } });
  // GitHub refuses unauthenticated readers after 60 requests an hour; the fallback sentence must still fit a phone
  await e.context().route('https://api.github.com/**', (r) => r.fulfill({ status: 403, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"message":"API rate limit exceeded"}' }));
  await go(e, '/open-models/microsoft/index.html?lang=en');
  assert.match(await text(e, '#om-rel'), /Could not read releases/);
  assert.match(await text(e, 'main h1'), /Microsoft/);
  assert.doesNotMatch(await e.innerText('main'), /[一-鿿]{4}/, 'no Chinese left in English');
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');
  // the Shanghai AI Lab pavilion: a scientific LLM, MIT, only the official card's numbers
  await go(e, '/open-models/shlab/index.html?lang=en');
  assert.match(await text(e, 'main h1'), /Shanghai AI Laboratory/);
  assert.ok(await e.locator('#om-grid .om-item[data-key="shlab:sage-s2-1-flash"][data-kind=llm][data-use=open]').count());
  assert.match(await text(e, '#om-grid'), /320B total and 18B active/);
  assert.doesNotMatch(await e.innerText('main'), /[一-鿿]{4}/, 'no Chinese left in English (shlab)');
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone (shlab)');
  // the SenseTime pavilion: a small multimodal model with a how-to (download, Transformers, vLLM, memory table)
  await go(e, '/open-models/sensetime/index.html?lang=en');
  assert.match(await text(e, 'main h1'), /SenseTime/);
  assert.ok(await e.locator('#om-grid .om-item[data-key="sensetime:sensenova-loop-9b"][data-kind=mm][data-use=open]').count());
  assert.equal(await e.locator('#om-howto .om-code').count(), 4);
  assert.match(await text(e, '#om-howto'), /hf download sensenova\/SenseNova-Loop-9B/);
  assert.match(await text(e, '#om-howto'), /vllm serve/);
  assert.equal(await e.locator('#om-howto .om-mem tbody tr').count(), 3);
  assert.match(await text(e, '#om-howto'), /vendor-reported|not a measurement/);
  assert.doesNotMatch(await e.innerText('main'), /[一-鿿]{4}/, 'no Chinese left in English (sensetime)');
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone (sensetime)');
  await finish(e);
});

check('programming: twenty languages, filters and search, the same task in every language by address, copy, untested marked, Python runs in the browser (stand-in Pyodide)', async () => {
  const p = await open({ viewport: { width: 1366, height: 900 } });
  if (!NET) await p.context().route(/^https:\/\/cdn\.jsdelivr\.net\/pyodide\/v[\d.]+\/full\/pyodide\.mjs$/, (r) => r.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: FAKE_PYODIDE }));
  await go(p, '/programming/index.html');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=programming]', 'aria-current'), 'page');
  assert.equal(await p.locator('.pl-card').count(), 20);
  await p.click('.pl-filter button[data-tier=parallel]');
  assert.deepEqual(await p.$$eval('.pl-card:not([hidden])', (c) => c.map((x) => x.id)), ['lang-openmp', 'lang-mpi', 'lang-cuda']);
  await p.click('.pl-filter button[data-tier=""]');
  await p.fill('.pl-search input', 'VASP');
  assert.deepEqual(await p.$$eval('.pl-card:not([hidden])', (c) => c.map((x) => x.id)), ['lang-fortran', 'lang-mpi']);
  await p.fill('.pl-search input', 'zzzz');
  assert.ok(await p.locator('.pl-empty').isVisible());
  // by address: the Fortran tab with its tested code and command
  await go(p, '/programming/index.html#code-fortran');
  assert.equal(await p.getAttribute('#tab-fortran', 'aria-selected'), 'true');
  assert.match(await text(p, '#pl-panel pre'), /program lj/);
  assert.match(await text(p, '#pl-panel .pl-cmd'), /gfortran/);
  assert.ok(await p.locator('#pl-panel .pl-badge.ok').count());
  await p.focus('#tab-fortran');
  await p.keyboard.press('ArrowRight');
  assert.equal(await p.getAttribute('#tab-cpp', 'aria-selected'), 'true', 'arrow keys move between tabs');
  await p.click('#tab-julia');
  assert.ok(await p.locator('#pl-panel .pl-badge.warn').count(), 'Julia is marked as not run');
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await p.click('#pl-panel .pl-copy');
  assert.match(await p.evaluate(() => navigator.clipboard.readText()), /println/);
  // #lang- scrolls to the card even when a filter hid it
  await p.click('.pl-filter button[data-tier=quantum]');
  await p.evaluate(() => { location.hash = '#lang-rust'; });
  await p.waitForFunction(() => !document.getElementById('lang-rust').hidden);
  // Python runs in place
  await p.click('#tab-python-0');
  await p.click('#pl-panel .pl-run');
  await p.waitForFunction(() => /stand-in run|E = -3\.000000/.test(document.querySelector('#pl-panel .py-out')?.textContent || ''), null, { timeout: NET ? 120000 : 15000 });
  await finish(p);
  for (const [w, lang, theme] of [[390, 'en', 'dark'], [768, 'zh', 'light']]) {
    const q = await open({ viewport: { width: w, height: 844 }, colorScheme: theme });
    await go(q, `/programming/index.html${lang === 'en' ? '?lang=en' : ''}`);
    assert.ok(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${w}px: no sideways scroll`);
    if (lang === 'en') assert.doesNotMatch(await q.innerText('main'), /[一-鿿]{4}/, 'no Chinese left in English');
    await finish(q);
  }
});

check('network: the searched term is the centre, suggestions complete, clicking a node recentres, Back returns', async () => {
  // Use the static layout so the click test has stable coordinates even when CI renders slowly.
  const p = await open({ reducedMotion: 'reduce' });
  await go(p, '/hub/network.html?q=Shermo');
  await p.waitForFunction(() => window.MolAstriaNetView?.current().center?.name === 'Shermo');
  assert.equal((await text(p, '#resultTitle')).trim(), 'Shermo');
  assert.match(await p.innerText('#netRelated'), /热力学/);
  assert.match(await p.innerText('#netResults'), /Shermo/);
  // Suggestions while typing; Enter on a partial name completes it.
  await p.fill('#netQ', 'multiw');
  await p.waitForFunction(() => !document.getElementById('netSuggest').hidden && /Multiwfn/.test(document.getElementById('netSuggest').innerText));
  await p.press('#netQ', 'Enter');
  await p.waitForFunction(() => window.MolAstriaNetView.current().center?.name === 'Multiwfn');
  // Clicking a first-ring node on the canvas makes it the centre.
  await p.waitForFunction(() => window.MolAstriaNetView.settled());
  await p.locator('#graph').scrollIntoViewIfNeeded();
  const target = await p.evaluate(() => { const v = window.MolAstriaNetView, n = v.nodes().find((x) => x.ring === 1 && x.entity); return { id: n.id, name: n.entity.name, at: v.screenOf(n.id) }; });
  await p.mouse.click(target.at.x, target.at.y);
  await p.waitForFunction((name) => window.MolAstriaNetView.current().center?.name === name, target.name);
  assert.match(p.url(), /[?&]q=/);
  await p.goBack();
  await p.waitForFunction(() => window.MolAstriaNetView.current().center?.name === 'Multiwfn');
  await finish(p);
  const en = await open();
  await go(en, '/hub/network.html?lang=en&q=' + encodeURIComponent('静电势'));
  await en.waitForFunction(() => document.getElementById('resultTitle')?.textContent.trim() === 'Electrostatic potential');
  await finish(en);
});

check('network: rAF loop stops when settled, off screen, or in reduced motion', async () => {
  const p = await open({
    init: () => {
      window.__netRafCount = 0;
      const orig = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => {
        window.__netRafCount++;
        return orig(cb);
      };
    },
  });
  await go(p, '/hub/network.html?q=Shermo');
  await p.waitForFunction(() => window.MolAstriaNetView?.current().center?.name === 'Shermo');
  await p.waitForFunction(() => window.MolAstriaNetView.settled(), null, { timeout: 15000 });
  // Wait for final alpha decay and visual transitions to finish cleanly, then verify 0 idle frames.
  await p.waitForFunction(() => {
    const now = performance.now();
    if (!window.__idleCheck || window.__idleCheck.count !== window.__netRafCount) {
      window.__idleCheck = { count: window.__netRafCount, since: now };
      return false;
    }
    return now - window.__idleCheck.since >= 300;
  }, null, { polling: 50, timeout: 15000 });
  const beforeIdle = await p.evaluate(() => window.__netRafCount);
  await p.waitForTimeout(450);
  const afterIdle = await p.evaluate(() => window.__netRafCount);
  assert.equal(afterIdle - beforeIdle, 0, 'idle rAF count should stay zero after settling');

  // Moving the pointer over empty canvas while settled should not wake the loop.
  const emptyPt = await p.evaluate(() => {
    const r = document.getElementById('graph').getBoundingClientRect();
    return { x: r.left + 8, y: r.top + 8 };
  });
  await p.mouse.move(emptyPt.x, emptyPt.y);
  await p.mouse.move(emptyPt.x + 6, emptyPt.y + 6);
  await p.waitForTimeout(250);
  assert.equal(await p.evaluate(() => window.__netRafCount), afterIdle, 'pointermove over empty canvas should not wake rAF');

  // Scrolling #graph off screen pauses an active relayout animation immediately.
  await p.click('#relayoutBtn');
  await p.waitForFunction((prev) => window.__netRafCount > prev + 2, afterIdle, { polling: 50 });
  await p.locator('#directory').scrollIntoViewIfNeeded();
  await p.waitForTimeout(150);
  const offStart = await p.evaluate(() => window.__netRafCount);
  await p.waitForTimeout(450);
  const offEnd = await p.evaluate(() => window.__netRafCount);
  assert.equal(offEnd - offStart, 0, 'rAF count should stay zero when #graph is scrolled off screen');

  // Scrolling back into view resumes rendering; runtime molastria:motion reduced: true stops it.
  await p.locator('#graph').scrollIntoViewIfNeeded();
  await p.waitForFunction((prev) => window.__netRafCount > prev, offEnd, { polling: 50 });
  await p.click('#relayoutBtn');
  await p.evaluate(() => window.dispatchEvent(new CustomEvent('molastria:motion', { detail: { reduced: true } })));
  assert.equal(await p.evaluate(() => window.MolAstriaNetView.settled()), true, 'reduced motion should settle immediately');
  await p.waitForTimeout(150);
  const redStart = await p.evaluate(() => window.__netRafCount);
  await p.waitForTimeout(450);
  const redEnd = await p.evaluate(() => window.__netRafCount);
  assert.equal(redEnd - redStart, 0, 'rAF count should stay zero after molastria:motion reduced: true');

  // Clicking relayout in reduced-motion mode settles synchronously and draws at most one static frame.
  await p.click('#relayoutBtn');
  assert.equal(await p.evaluate(() => window.MolAstriaNetView.settled()), true, 'relayout in reduced motion should settle immediately');
  await p.waitForTimeout(150);
  const redRelayoutStart = await p.evaluate(() => window.__netRafCount);
  await p.waitForTimeout(450);
  const redRelayoutEnd = await p.evaluate(() => window.__netRafCount);
  assert.equal(redRelayoutEnd - redRelayoutStart, 0, 'relayout in reduced motion should not run a perpetual rAF loop');
  await finish(p);
});

check('network: a word the term table does not know is kept on this device, reported once anonymously, can be removed, copied out and turned off; the admin sees the site-wide list', async () => {
  const p = await open({ permissions: ['clipboard-read', 'clipboard-write'] });
  // The shell can be interactive before the deferred catalogue exposes a view.
  // Waiting for text mode alone can also match the previous unknown query.
  const waitForMiss = (q) => p.waitForFunction((expected) => {
    const result = window.MolAstriaNetView?.current();
    return result?.mode === 'text' && result.q === expected;
  }, q);
  const reports = [], outside = [];
  const WORDS = /qwertyzz|zzqq|unsharedzz/i;
  p.on('request', (r) => {
    if (r.url() === `${API}/net/miss` && r.method() === 'POST') { reports.push({ body: JSON.parse(r.postData()), auth: r.headers().authorization || null }); return; }
    if (!r.url().startsWith(SITE) && WORDS.test(r.url() + (r.postData() || ''))) outside.push(r.url());
  });
  const reported = async (n) => { for (let i = 0; i < 50 && reports.length < n; i++) await p.waitForTimeout(100); return reports.length; };
  await go(p, '/hub/network.html');
  assert.equal(await p.locator('#missActions').isVisible(), false);
  assert.match(await p.innerText('#missList'), /还没有记下的词/);
  assert.equal(await p.isChecked('#missShare'), true, 'reporting is on by default and says so');
  assert.match(await p.innerText('#missShareNote'), /匿名报给站长一次/);
  await p.fill('#netQ', 'qwertyzz');
  await p.press('#netQ', 'Enter');
  await waitForMiss('qwertyzz');
  assert.equal(await reported(1), 1);
  assert.deepEqual(reports[0], { body: { q: 'qwertyzz', hits: 0 }, auth: null }, 'only the word and its hit count, no token');
  assert.match(await p.innerText('#netFocus'), /已记进这台设备上的“没找到的词”，这个词也匿名报给了站长/);
  assert.match(await p.innerText('#missList'), /qwertyzz\s*1 次 · 全文 0 条/);
  // A known term, and the same word again in this visit, add nothing and report nothing.
  await p.fill('#netQ', 'Multiwfn'); await p.press('#netQ', 'Enter');
  await p.waitForFunction(() => window.MolAstriaNetView.current().center?.name === 'Multiwfn');
  await p.goBack();
  await waitForMiss('qwertyzz');
  let stored = await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-net-misses')));
  assert.deepEqual(stored.items.map((x) => [x.q, x.n]), [['qwertyzz', 1]]);
  // A ?q= link counts once per visit, and the list survives a reload.
  await go(p, '/hub/network.html?q=' + encodeURIComponent('zzqq plasmonic gizmo'));
  await waitForMiss('zzqq plasmonic gizmo');
  assert.equal(await reported(2), 2);
  assert.deepEqual(await p.$$eval('#missList .net-miss-q', (b) => b.map((x) => x.textContent)), ['zzqq plasmonic gizmo', 'qwertyzz'], 'same count: the latest first');
  assert.equal(await p.getAttribute('#missList .net-miss-q', 'translate'), 'no');
  const issue = new URL(await p.getAttribute('#missIssue', 'href'));
  assert.equal(issue.pathname, '/FelixJiashengFu/chem-research-molastria/issues/new');
  assert.match(issue.searchParams.get('body'), /- qwertyzz（1 次，全文命中 0 条）/);
  await p.click('#missCopy');
  await p.waitForFunction(() => /已复制/.test(document.getElementById('missMsg').textContent));
  assert.match(await p.evaluate(() => navigator.clipboard.readText()), /^qwertyzz\t1 次\t0 条全文命中/m);
  // Clicking a word searches it again without counting or reporting it; × removes it.
  await p.click('#missList .net-miss-q >> text=qwertyzz');
  await p.waitForFunction(() => window.MolAstriaNetView.current().q === 'qwertyzz');
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-net-misses')).items.find((x) => x.q === 'qwertyzz').n), 1);
  await p.click('[data-miss-x="qwertyzz"]');
  assert.deepEqual(await p.$$eval('#missList .net-miss-q', (b) => b.map((x) => x.textContent)), ['zzqq plasmonic gizmo']);
  // Unticking "report" keeps new words on this device only.
  await p.uncheck('#missShare');
  await p.fill('#netQ', 'unsharedzz'); await p.press('#netQ', 'Enter');
  await waitForMiss('unsharedzz');
  assert.match(await p.innerText('#missList'), /unsharedzz/);
  assert.doesNotMatch(await p.innerText('#netFocus'), /报给了站长/);
  // Turning recording off clears the list, stops it, and keeps the reporting choice.
  await p.uncheck('#missOn');
  stored = await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-net-misses')));
  assert.deepEqual(stored, { v: 1, off: true, share: false, items: [] });
  assert.equal(await p.isDisabled('#missShare'), true);
  await p.fill('#netQ', 'qwertyzz'); await p.press('#netQ', 'Enter');
  await waitForMiss('qwertyzz');
  assert.doesNotMatch(await p.innerText('#netFocus'), /已记进/);
  assert.match(await p.innerText('#missList'), /已关闭/);
  await p.waitForTimeout(300);
  assert.deepEqual(reports.map((r) => r.body.q), ['qwertyzz', 'zzqq plasmonic gizmo'], 'one report per new word, none after unticking');
  assert.deepEqual(outside, [], 'the words go nowhere else');
  await finish(p);
  const phone = await open({ viewport: { width: 390, height: 844 }, init: () => localStorage.setItem('molastria-net-misses', JSON.stringify({ v: 1, items: [{ q: 'a-very-long-unbroken-search-word-that-must-wrap-somewhere', n: 3, hits: 0, first: 1, last: 1 }] })) });
  await go(phone, '/hub/network.html');
  await phone.locator('#missList .net-miss-q').first().waitFor();
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll with a long word');
  await finish(phone);
  // The site owner sees the reported words on the account page and deletes them; other accounts do not see the card.
  const admin = await open();
  await go(admin, '/pro/account.html');
  await signIn(admin, 'owner@example.com');   // admin@example.com's five codes an hour are spent by the other checks
  await admin.waitForSelector('#misses-list li code');
  assert.equal(await admin.isVisible('#misses-card'), true);
  const words = await admin.$$eval('#misses-list li code', (els) => els.map((e) => e.textContent));
  assert.ok(words.includes('qwertyzz') && words.includes('zzqq plasmonic gizmo') && !words.includes('unsharedzz'), String(words));
  assert.match(await admin.innerText('#misses-list'), /报过 1 次 · 全文 0 条 · 最近/);
  await admin.click('[data-miss="qwertyzz"]');
  await admin.waitForFunction(() => ![...document.querySelectorAll('#misses-list li code')].some((e) => e.textContent === 'qwertyzz'));
  assert.match(await admin.innerText('#misses-msg'), /已删掉 qwertyzz/);
  await finish(admin);
  const reader = await open();
  await go(reader, '/pro/account.html');
  await signIn(reader, 'reader@uni.edu');
  assert.equal(await reader.isVisible('#misses-card'), false);
  await finish(reader);
});

check('growth card: the site owner sees sign-ups and usage on the account page, other accounts do not', async () => {
  const admin = await open();
  await go(admin, '/pro/account.html');
  await signIn(admin, 'owner@example.com');
  await admin.waitForSelector('#growth-stats dd');
  assert.equal(await admin.isVisible('#growth-card'), true);
  const stats = await admin.$$eval('#growth-stats > div', (els) => els.map((e) => [e.querySelector('dt').textContent, Number(e.querySelector('dd').firstChild.textContent)]));
  assert.equal(stats[0][0], '账号总数');
  assert.ok(stats[0][1] >= 1, String(stats));
  assert.equal(await admin.$$eval('#growth-bars span', (els) => els.length), 30);
  assert.match(await admin.getAttribute('#growth-bars', 'aria-label'), /最近 30 天每天的新注册，共 \d+ 个/);
  await admin.click('.acct-growth-recent summary');
  assert.ok((await admin.$$eval('#growth-recent code', (els) => els.map((e) => e.textContent))).every((t) => /^.\*+@/.test(t)), 'emails are masked');
  await finish(admin);
  const reader = await open();
  await go(reader, '/pro/account.html');
  await signIn(reader, 'reader@uni.edu');
  assert.equal(await reader.isVisible('#growth-card'), false);
  await finish(reader);
});

check('narrow phones: no sideways scroll at 320–390 px on the main pages; the video tour downloads nothing until asked', async () => {
  for (const width of [320, 360, 375, 390]) {
    const p = await open({ viewport: { width, height: 760 } });
    for (const path of ['/index.html', '/lab/index.html', '/vision/index.html', '/manual/index.html', '/code/index.html', '/watch/index.html']) {
      await go(p, path);
      assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${path} at ${width} px scrolls sideways`);
      if (path === '/watch/index.html') {
        await p.focus('.transcript summary');
        await p.keyboard.press('Enter');
        assert.equal(await p.$eval('.transcript', (el) => el.open), true, `transcript opens via keyboard at ${width} px`);
        assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `/watch/index.html with open transcript at ${width} px scrolls sideways`);
      }
    }
    await finish(p);
  }
  const v = await open();
  const parts = [];
  v.on('request', (r) => { if (r.url().endsWith('.bin')) parts.push(r.url()); });
  await v.route('**/watch/video-0*.bin', (route) => route.fulfill({ status: 200, body: Buffer.alloc(8) }));
  await go(v, '/watch/index.html');
  await v.waitForTimeout(500);
  assert.deepEqual(parts, [], 'nothing downloaded before the button');
  const tracks = await v.$$eval('#video track', (els) => els.map((t) => ({
    kind: t.getAttribute('kind'),
    src: t.getAttribute('src'),
    srclang: t.getAttribute('srclang'),
    label: t.getAttribute('label'),
    isDefault: t.hasAttribute('default'),
  })));
  assert.equal(tracks.length, 2, 'two <track> elements on #video');
  assert.deepEqual(tracks.map((t) => t.kind), ['captions', 'descriptions']);
  assert.equal(tracks[0].isDefault, true, 'captions track is default');
  for (const t of tracks) {
    assert.equal(t.srclang, 'zh-CN');
    const res = await v.request.get(`${SITE}/watch/${t.src}`);
    assert.equal(res.status(), 200, `${t.src} status`);
    assert.match(res.headers()['content-type'] || '', /text\/vtt/i, `${t.src} MIME type`);
    assert.match(await res.text(), /^WEBVTT\b/, `${t.src} starts with WEBVTT`);
  }
  assert.equal(await v.$eval('.transcript', (el) => el.open), false, 'transcript starts collapsed');
  await v.focus('.transcript summary');
  await v.keyboard.press('Enter');
  assert.equal(await v.$eval('.transcript', (el) => el.open), true, 'transcript opens with Enter');
  assert.ok((await v.$$eval('.transcript-list li', (els) => els.length)) >= 10, 'transcript contains timestamped entries');
  await v.keyboard.press('Enter');
  assert.equal(await v.$eval('.transcript', (el) => el.open), false, 'transcript closes with Enter');
  await v.click('#load');
  await v.waitForFunction(() => document.getElementById('load').hidden);
  await v.waitForTimeout(500);
  assert.ok(parts.length >= 1, 'the button starts the download');
  v.errors.length = 0; // the 8-byte stand-in is not a playable video
  await v.context().close();
});

check('home hero: the book of figures draws a real plot for each of its plates, turns its pages, links into the sections; the belt runs; nothing moves under reduced motion', async () => {
  const p = await open({ viewport: { width: 1440, height: 900 } });
  await go(p, '/index.html');
  await p.waitForFunction(() => document.getElementById('hero-stage').classList.contains('is-live'));
  const chips = await p.$$eval('.st-track .st-chip', (cs) => cs.map((c) => [c.dataset.i, c.getAttribute('aria-hidden'), c.textContent]));
  const n = chips.length / 2;
  assert.ok(n >= 12, `${n} plates`); assert.ok(chips.slice(n).every((c) => c[1] === 'true') && chips.slice(0, n).every((c) => c[1] === null), 'the second run of the belt is hidden from assistive technology');
  assert.equal(await p.textContent('#st-of'), ` / ${n}`);
  // How much of the canvas is not background: a drawn figure has axes, labels and a curve.
  const inked = () => p.$eval('#st-fig', (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, bg = [d[0], d[1], d[2]]; let k = 0; for (let i = 0; i < d.length; i += 16) if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 40) k++; return k / (d.length / 16); });
  const seen = new Set(), hrefs = new Set();
  await p.hover('#st-plate'); // the page stays while the pointer is on it
  for (let i = 0; i < n; i++) {
    await p.evaluate((i) => document.querySelector(`.st-chip[data-i="${i}"]`).click(), i);
    await p.waitForFunction((t) => document.getElementById('st-no').textContent === t, 'FIG. ' + String(i + 1).padStart(2, '0'));
    await p.waitForTimeout(700);
    assert.ok((await inked()) > 0.004, `plate ${i + 1} is drawn`);
    const w = await p.evaluate(() => ({ q: document.getElementById('st-q').textContent, cap: document.getElementById('st-cap').textContent, sec: document.getElementById('st-sec').textContent, href: document.getElementById('st-go').getAttribute('href'), on: [...document.querySelectorAll('.st-chip[aria-pressed=true]')].map((c) => c.dataset.i) }));
    assert.ok(/？$/.test(w.q) && w.cap.length > 30 && w.sec, JSON.stringify(w)); assert.deepEqual(w.on, [String(i), String(i)]);
    assert.ok(!seen.has(w.q), 'each plate has its own question'); seen.add(w.q); hrefs.add(w.href);
  }
  for (const h of hrefs) assert.equal((await p.request.get(SITE + '/' + h)).status(), 200, h);
  assert.ok(hrefs.size >= 9, 'the plates lead into many sections');
  // The page turns: the old page curls over like paper (WebGL, over the new one, which is live at once) and is gone again;
  // the words never change the plate's height.
  const tall = await p.$eval('#st-plate', (e) => e.offsetHeight);
  await p.waitForSelector('.st-curl', { state: 'attached' }); // the curl is fetched once the page is quiet; until then pages turn the simple way
  await p.click('#st-next');
  assert.equal(await p.textContent('#st-no'), 'FIG. 01'); assert.equal(await p.$$eval('.st-curl:not([hidden])', (l) => l.length), 1, 'the curl is drawn');
  await p.waitForTimeout(500);
  assert.equal(await p.$eval('.st-curl', (c) => !c.hidden && c.width > 0), true, 'half way, the page is still curling');
  await p.waitForFunction(() => document.querySelector('.st-curl').hidden, null, { timeout: 3000 });
  await p.click('#st-prev'); assert.equal(await p.textContent('#st-no'), 'FIG. ' + n);
  await p.focus('#st-next'); await p.keyboard.press('ArrowRight'); assert.equal(await p.textContent('#st-no'), 'FIG. 01');
  assert.equal(await p.$eval('#st-plate', (e) => e.offsetHeight), tall, 'no jump between plates');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  // The belt moves by itself and stops under the pointer; the picture is alive.
  await p.mouse.move(200, 300);
  const beltAt = () => p.$eval('.st-track', (t) => new DOMMatrix(getComputedStyle(t).transform).m41);
  const b0 = await beltAt(); await p.waitForTimeout(500); assert.ok((await beltAt()) < b0 - 3, 'the belt runs');
  await p.hover('#st-belt'); await p.waitForTimeout(100); const b1 = await beltAt(); await p.waitForTimeout(400); assert.ok(Math.abs((await beltAt()) - b1) < 0.5, 'and stops under the pointer');
  const shot = () => p.$eval('#st-fig', (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 64) s += d[i] * (1 + (i % 251)); return s; });
  // The IR plate holds the labelled spectrum still between successive scans.
  const s0 = await shot();
  await p.waitForFunction(previous => {
    const c = document.querySelector('#st-fig');
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 64) sum += data[i] * (1 + (i % 251));
    return sum !== previous;
  }, s0, { polling: 100, timeout: 4000 });
  assert.equal(await p.textContent('#st-no'), 'FIG. 01', 'the same plate animated');
  // A hand pulls the page: a short pull falls back, a long one turns it; neither counts as a click on the figure.
  const pr = await p.$eval('#st-plate', (e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
  const pullTo = async (fx) => { await p.mouse.move(pr.x + pr.w - 30, pr.y + pr.h * 0.4); await p.mouse.down(); await p.mouse.move(pr.x + pr.w * fx, pr.y + pr.h * 0.38, { steps: 8 }); await p.waitForTimeout(150); await p.mouse.up(); await p.waitForFunction(() => document.querySelector('.st-curl').hidden, null, { timeout: 3000 }); };
  const was = await p.textContent('#st-no');
  await pullTo(0.86); assert.equal(await p.textContent('#st-no'), was, 'a short pull falls back'); assert.match(p.url(), /index\.html$/);
  await pullTo(0.2); assert.notEqual(await p.textContent('#st-no'), was, 'a long pull turns the page'); assert.match(p.url(), /index\.html$/);
  await p.click('#st-prev'); await p.waitForFunction(() => document.querySelector('.st-curl').hidden, null, { timeout: 3000 }); assert.equal(await p.textContent('#st-no'), was);
  // A click on the figure goes to its section with its deep anchor.
  await Promise.all([p.waitForURL(/\/spectra\/index\.html#m-ir$/), p.click('#st-fig')]);
  // A quick keyword fills the bar; the figures under the hero are doors.
  await go(p, '/index.html');
  await p.click('.hero-try [data-query="PubChem"]');
  assert.equal(await p.inputValue('#intro-q'), 'PubChem'); assert.equal(await p.inputValue('#search'), 'PubChem');
  assert.deepEqual(await p.$$eval('.metrics > a', (as) => as.map((a) => a.getAttribute('href'))), ['#contents', '#contents', '#catalog', 'atlas/index.html']);
  await finish(p);
  // Deep-linked hero figures (FIG. 01, FIG. 10, FIG. 12), homepage footer -> bilingual manual, and 25-chapter static guide archive.
  const dl = await open({ viewport: { width: 1440, height: 900 } });
  const readerInViewport = () => dl.evaluate(() => {
    const r = document.getElementById('sp-reader')?.getBoundingClientRect();
    return !!r && r.top >= -2 && r.top < innerHeight * 0.75 && r.bottom > 0;
  });
  // FIG. 01 -> spectra/index.html#m-ir (FTIR active, #sp-reader scrolled into viewport)
  await go(dl, '/index.html?lang=en');
  await dl.waitForFunction(() => document.getElementById('hero-stage').classList.contains('is-live'));
  assert.equal(await dl.getAttribute('#st-go', 'href'), 'spectra/index.html#m-ir');
  await Promise.all([dl.waitForURL(/\/spectra\/index\.html#m-ir$/), dl.click('#st-go')]);
  await dl.waitForFunction(() => document.querySelector('#sp-m-title .sp-abbr')?.textContent === 'FTIR');
  await dl.waitForFunction(() => { const r = document.getElementById('sp-reader')?.getBoundingClientRect(); return !!r && r.top >= -2 && r.top < innerHeight * 0.75; }, null, { timeout: 5000 });
  assert.equal(await readerInViewport(), true, 'FIG. 01 scrolls #sp-reader into view');
  // FIG. 12 -> spectra/index.html#m-isotope (HRMS active, #sp-reader scrolled into viewport)
  await go(dl, '/index.html?lang=en');
  await dl.waitForFunction(() => document.getElementById('hero-stage').classList.contains('is-live'));
  await dl.evaluate(() => document.querySelector('.st-chip[data-i="11"]').click());
  await dl.waitForFunction(() => document.getElementById('st-no').textContent === 'FIG. 12');
  assert.equal(await dl.getAttribute('#st-go', 'href'), 'spectra/index.html#m-isotope');
  await Promise.all([dl.waitForURL(/\/spectra\/index\.html#m-isotope$/), dl.click('#st-go')]);
  await dl.waitForFunction(() => document.querySelector('#sp-m-title .sp-abbr')?.textContent === 'HRMS');
  await dl.waitForFunction(() => { const r = document.getElementById('sp-reader')?.getBoundingClientRect(); return !!r && r.top >= -2 && r.top < innerHeight * 0.75; }, null, { timeout: 5000 });
  assert.equal(await readerInViewport(), true, 'FIG. 12 scrolls #sp-reader into view');
  // FIG. 10 -> manual/index.html#p12-cat10a (English chapter with H2 potential curve Try It exercise)
  await go(dl, '/index.html?lang=en');
  await dl.waitForFunction(() => document.getElementById('hero-stage').classList.contains('is-live'));
  await dl.evaluate(() => document.querySelector('.st-chip[data-i="9"]').click());
  await dl.waitForFunction(() => document.getElementById('st-no').textContent === 'FIG. 10');
  assert.equal(await dl.getAttribute('#st-go', 'href'), 'manual/index.html#p12-cat10a');
  await Promise.all([dl.waitForURL(/\/manual\/index\.html#p12-cat10a$/), dl.click('#st-go')]);
  await dl.waitForFunction(() => document.querySelector('.guide-try[data-try="p12-cat10a"]') && document.getElementById('guide-article')?.lang === 'en');
  assert.match(await dl.textContent('.guide-try[data-try="p12-cat10a"] .guide-try-intro'), /H₂.*potential energy curve/i);
  // Homepage footer handbook link -> manual/index.html with 25 English chapters
  await go(dl, '/index.html?lang=en');
  await dl.waitForFunction(() => document.documentElement.lang === 'en' && !document.documentElement.dataset.i18n);
  const footManual = dl.locator('footer .site-links a[href="manual/index.html"]');
  assert.equal(await footManual.count(), 1, 'homepage footer routes 25-chapter handbook to manual/index.html');
  await Promise.all([dl.waitForURL(/\/manual\/index\.html$/), footManual.click()]);
  await dl.waitForFunction(() => document.querySelectorAll('#guide-toc [data-guide]').length === 25 && document.getElementById('guide-article')?.lang === 'en');
  assert.equal(await dl.locator('#guide-toc [data-guide]').count(), 25);
  assert.doesNotMatch(await dl.textContent('#guide-toc'), HAN, 'all 25 chapter titles are in English');
  // Static guide archive reflects all 25 chapters, shows English handoff banner, and links to ../manual/index.html
  await go(dl, '/guide/index.html?lang=en');
  assert.equal(await dl.locator('.sg-toc li').count(), 25, 'static guide TOC lists all 25 chapters');
  assert.equal(await dl.locator('.guide-article ol li').count(), 25, 'static guide index lists all 25 chapters');
  assert.equal(await dl.getAttribute('.sg-tools .sg-en-link', 'href'), '../manual/index.html?lang=en');
  assert.equal(await dl.getAttribute('.sg-tools .sg-reader-link', 'href'), '../manual/index.html');
  assert.equal(await dl.isVisible('.en-only.sg-handoff'), true, 'static guide index displays English handoff banner');
  assert.equal(await dl.getAttribute('.sg-handoff-btn', 'href'), '../manual/index.html?lang=en');
  // Chinese view without ?lang=en still exposes the always-visible English edition link in .sg-tools
  await go(dl, '/guide/p12-cat10a.html?lang=zh');
  assert.equal(await dl.isVisible('.sg-tools .sg-en-link'), true, 'English edition toolbar link is visible without ?lang=en');
  assert.equal(await dl.getAttribute('.sg-tools .sg-en-link', 'href'), '../manual/index.html?lang=en#p12-cat10a');
  // English view shows compact handoff banner (no browser-translation notice) and opens Chapter 14 in English
  await go(dl, '/guide/p12-cat10a.html?lang=en');
  assert.equal(await dl.getAttribute('.sg-tools .sg-en-link', 'href'), '../manual/index.html?lang=en#p12-cat10a');
  assert.equal(await dl.getAttribute('.sg-tools .sg-reader-link', 'href'), '../manual/index.html#p12-cat10a');
  assert.equal(await dl.isVisible('.en-only.sg-handoff'), true, 'static chapter page displays English handoff banner');
  assert.doesNotMatch(await dl.textContent('.en-only.sg-handoff'), /browser.?s translate feature/i);
  assert.equal(await dl.getAttribute('.sg-handoff-btn', 'href'), '../manual/index.html?lang=en#p12-cat10a');
  await Promise.all([dl.waitForURL(/\/manual\/index\.html\?lang=en#p12-cat10a$/), dl.click('.sg-handoff-btn')]);
  await dl.waitForFunction(() => document.getElementById('guide-article')?.lang === 'en' && /14 \/ 25/.test(document.getElementById('reader-progress')?.textContent || ''));
  // Mesh Query and Resource Directory footers route handbook links to ../manual/index.html
  await go(dl, '/hub/network.html');
  assert.equal(await dl.locator('footer a[href="../guide/index.html"]').count(), 0, 'network.html footer has no legacy guide link');
  assert.equal(await dl.locator('footer a[href="../manual/index.html"]').count(), 1, 'network.html footer routes handbook to manual');
  await go(dl, '/resources/index.html');
  assert.equal(await dl.locator('a[href="../guide/index.html"]').count(), 0, 'resources/index.html has no legacy guide link');
  assert.equal(await dl.locator('.rs-foot a[href="../manual/index.html"]').count(), 1, 'resources/index.html footer routes handbook to manual');
  await finish(dl);
  // By itself the page turns after a while.
  const a = await open({ viewport: { width: 1440, height: 900 } });
  await go(a, '/index.html'); await a.mouse.move(200, 300);
  await a.waitForFunction(() => document.getElementById('st-no').textContent === 'FIG. 02', null, { timeout: 14000 });
  await finish(a);
  // The site's own zoom and text size: the headline keeps to two lines, the plate stays inside the page; the dark plate differs from the light one.
  const z = await open({ viewport: { width: 1440, height: 900 }, init: () => { try { localStorage.setItem('molastria-zoom', '1.25'); localStorage.setItem('molastria-text', '1.15'); } catch {} } });
  await go(z, '/index.html');
  await z.waitForFunction(() => document.getElementById('hero-stage').classList.contains('is-live'));
  const g = await z.evaluate(() => { const h = document.querySelector('.intro h1'), r = document.getElementById('st-plate').getBoundingClientRect(); return { lines: Math.round(h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).lineHeight) / (h.getBoundingClientRect().width / h.offsetWidth)), right: r.right <= innerWidth, wide: document.documentElement.scrollWidth - innerWidth }; });
  assert.deepEqual(g, { lines: 2, right: true, wide: 0 });
  const corner = () => z.$eval('#st-fig', (c) => [...c.getContext('2d').getImageData(2, 2, 1, 1).data].slice(0, 3).join());
  const light = await corner(); await z.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await z.waitForTimeout(200);
  assert.notEqual(await corner(), light, 'the canvas follows the theme');
  await finish(z);
  // Phones: one column, nothing wider than the screen; English has its own words.
  for (const lang of ['zh', 'en']) {
    const m = await open({ viewport: { width: 360, height: 760 }, isMobile: true, hasTouch: true });
    await go(m, '/index.html' + (lang === 'en' ? '?lang=en' : ''));
    await m.waitForFunction(() => document.getElementById('hero-stage').classList.contains('is-live'));
    const r = await m.evaluate(() => ({ wide: document.documentElement.scrollWidth - innerWidth, q: document.getElementById('st-q').textContent, inside: document.getElementById('st-plate').getBoundingClientRect().right <= innerWidth }));
    assert.equal(r.wide, 0, lang); assert.ok(r.inside, lang); assert.ok(lang === 'en' ? /^[\x20-\x7e’]+$/.test(r.q) : HAN.test(r.q), r.q);
    await finish(m);
  }
  // Reduced motion: one still frame, no page turning by itself, the belt stands and can be scrolled.
  const q = await open({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await go(q, '/index.html');
  await q.waitForFunction(() => document.getElementById('hero-stage').classList.contains('is-live'));
  assert.equal(await q.getAttribute('#st-pause', 'aria-pressed'), 'true', 'pause button reflects OS reduced motion');
  assert.equal(await q.getAttribute('#st-pause', 'aria-disabled'), 'true');
  await q.click('#st-pause', { force: true });
  assert.equal(await q.getAttribute('#st-pause', 'aria-pressed'), 'true', 'clicking pause under OS reduced motion does not pretend to resume');
  const sum = () => q.$eval('#st-fig', (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 64) s += d[i] * (1 + (i % 251)); return s; });
  const f0 = await sum(); await q.waitForTimeout(700); assert.equal(await sum(), f0);
  assert.equal(await q.$eval('.st-track', (t) => getComputedStyle(t).animationName), 'none');
  await q.click('#st-next'); assert.equal(await q.textContent('#st-no'), 'FIG. 02'); assert.equal(await q.$$eval('.st-leaf, .st-curl:not([hidden])', (l) => l.length), 0);
  // A swipe still turns the page, at once and without the curl.
  const qr = await q.$eval('#st-plate', (e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
  await q.mouse.move(qr.x + qr.w - 30, qr.y + qr.h * 0.4); await q.mouse.down(); await q.mouse.move(qr.x + qr.w * 0.3, qr.y + qr.h * 0.4, { steps: 6 });
  assert.equal(await q.$$eval('.st-curl:not([hidden])', (l) => l.length), 0); await q.mouse.up();
  assert.equal(await q.textContent('#st-no'), 'FIG. 03');
  await finish(q);
  // Persistent motion pause toggle (#st-pause): freezes all four animations, prevents auto-advance, persists, and syncs with #cr-bg.
  const pm = await open({ viewport: { width: 1440, height: 900 } });
  await go(pm, '/index.html');
  await pm.waitForFunction(() => document.getElementById('hero-stage').classList.contains('is-live'));
  assert.equal(await pm.getAttribute('#st-pause', 'aria-pressed'), 'false');
  assert.equal(await pm.getAttribute('#st-pause', 'aria-label'), '暂停动画');
  const pmTall = await pm.$eval('#st-plate', (e) => e.offsetHeight);
  await pm.click('#st-pause');
  await pm.mouse.move(200, 300);
  await pm.evaluate(() => document.activeElement?.blur());
  assert.equal(await pm.getAttribute('#st-pause', 'aria-pressed'), 'true');
  assert.equal(await pm.getAttribute('#st-pause', 'aria-label'), '继续动画');
  assert.equal(await pm.evaluate(() => document.documentElement.dataset.logoMotion), 'off');
  assert.equal(await pm.evaluate(() => localStorage.getItem('chemhub-logo-motion')), 'off');
  assert.equal(await pm.$eval('.st-track', (t) => getComputedStyle(t).animationName), 'none', 'marquee stops when paused');
  assert.equal(await pm.$eval('.intro-search', (el) => getComputedStyle(el, '::before').animationName), 'none', 'search rim stops when paused');
  assert.deepEqual(await pm.$eval('.brand-loop video', (v) => [v.paused, v.getAttribute('src')]), [true, null], 'brand logo video pauses');
  const pmShot = () => pm.$eval('#st-fig', (c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 64) s += d[i] * (1 + (i % 251)); return s; });
  const ps0 = await pmShot(); await pm.waitForTimeout(800); assert.equal(await pmShot(), ps0, 'canvas freezes when paused');
  // Manual navigation still works without curl/leaf or layout shift while paused.
  await pm.click('#st-next'); assert.equal(await pm.textContent('#st-no'), 'FIG. 02');
  assert.equal(await pm.$$eval('.st-leaf, .st-curl:not([hidden])', (l) => l.length), 0, 'no curl when paused');
  await pm.click('#st-prev'); assert.equal(await pm.textContent('#st-no'), 'FIG. 01');
  assert.equal(await pm.$eval('#st-plate', (e) => e.offsetHeight), pmTall, 'no height shift while paused');
  await pm.mouse.move(200, 300); await pm.evaluate(() => document.activeElement?.blur());
  // Auto-advance (9s DWELL) does not trigger while paused.
  await pm.waitForTimeout(9600);
  assert.equal(await pm.textContent('#st-no'), 'FIG. 01', 'no auto-advance while paused');
  // Persists across reload and syncs bidirectionally with #cr-bg picker.
  await pm.reload({ waitUntil: 'networkidle' });
  await pm.waitForFunction(() => document.getElementById('hero-stage').classList.contains('is-live'));
  assert.equal(await pm.getAttribute('#st-pause', 'aria-pressed'), 'true', 'pause persists across reload');
  assert.equal(await pm.$eval('.st-track', (t) => getComputedStyle(t).animationName), 'none');
  const ps1 = await pmShot(); await pm.waitForTimeout(700); assert.equal(await pmShot(), ps1, 'canvas stays frozen after reload');
  await pm.click('#cr-bg');
  await pm.waitForSelector('.cr-bgpick[data-open=true]');
  assert.equal(await pm.isChecked('.cr-bgpick input[data-logo-motion]'), false, '#cr-bg checkbox reflects paused state');
  await pm.check('.cr-bgpick input[data-logo-motion]');
  assert.equal(await pm.getAttribute('#st-pause', 'aria-pressed'), 'false', '#st-pause syncs when #cr-bg re-enables motion');
  assert.notEqual(await pm.$eval('.st-track', (t) => getComputedStyle(t).animationName), 'none');
  await pm.keyboard.press('Escape');
  await pm.click('#st-pause');
  await pm.click('#cr-bg');
  await pm.waitForSelector('.cr-bgpick[data-open=true]');
  assert.equal(await pm.isChecked('.cr-bgpick input[data-logo-motion]'), false, '#cr-bg checkbox updates after #st-pause click');
  await finish(pm);
  // English aria-labels and private-browsing localStorage failure fallback.
  const enPm = await open({
    viewport: { width: 1440, height: 900 },
    init: () => {
      Object.defineProperty(Storage.prototype, 'getItem', { value: () => { throw new DOMException('Blocked', 'SecurityError'); } });
      Object.defineProperty(Storage.prototype, 'setItem', { value: () => { throw new DOMException('Blocked', 'SecurityError'); } });
    },
  });
  await go(enPm, '/index.html?lang=en');
  await enPm.waitForFunction(() => document.getElementById('hero-stage').classList.contains('is-live'));
  assert.equal(await enPm.getAttribute('#st-pause', 'aria-label'), 'Pause animations');
  await enPm.click('#st-pause');
  assert.equal(await enPm.getAttribute('#st-pause', 'aria-pressed'), 'true');
  assert.equal(await enPm.getAttribute('#st-pause', 'aria-label'), 'Play animations');
  assert.equal(await enPm.$eval('.st-track', (t) => getComputedStyle(t).animationName), 'none');
  await finish(enPm);
});
check('first screen: the home search box is at the top, typing waits for a pause, Enter jumps to the results; touch inputs are 16 px; the header and drawn pages do not jump', async () => {
  const p = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await go(p, '/index.html');
  const top = await p.evaluate(() => document.getElementById('intro-q').getBoundingClientRect().bottom);
  assert.ok(top < 844, `the search box is below the first screen (${top})`);
  await p.click('#intro-q');
  await p.keyboard.type('Multiwfn');
  assert.equal(await p.inputValue('#search'), 'Multiwfn', 'the catalogue box follows');
  await p.waitForFunction(() => /Multiwfn/.test(document.querySelector('.result-row h3')?.textContent || ''));
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => Math.abs(document.getElementById('catalog').getBoundingClientRect().top) < 200);
  assert.match(p.url(), /[?&]q=Multiwfn/);
  for (const path of ['/index.html', '/atlas/index.html', '/journals/index.html', '/code/index.html']) {
    await go(p, path);
    const small = await p.evaluate(() => [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]):not([type=file]),select,textarea')]
      .filter((e) => e.getBoundingClientRect().width && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.id || e.className));
    assert.deepEqual(small, [], `${path}: inputs under 16 px make iPhone Safari zoom in`);
  }
  await finish(p);
  const d = await open({ init: () => { window.__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } });
  for (const path of ['/journals/index.html', '/quantum/index.html', '/videos/index.html', '/about/index.html']) {
    await go(d, path);
    await d.waitForTimeout(400);
    const cls = await d.evaluate(() => window.__cls);
    assert.ok(cls < 0.05, `${path} jumps while loading (CLS ${cls.toFixed(3)})`);
  }
  await finish(d);
});

check('English address: hreflang alternates come from the build; at ?lang=en the summary and stray Chinese full stops turn English', async () => {
  const p = await open();
  await p.route(/\/scimodels\/index\.html/, async (route) => {
    const res = await route.fetch();
    const html = (await res.text()).replace('</title>', '</title><link rel="canonical" href="https://molastria.com/scimodels/"><meta property="og:url" content="https://molastria.com/scimodels/">' +
      '<script>if(/[?&]lang=en(&|$)/.test(location.search))document.querySelectorAll(\'link[rel=canonical],meta[property="og:url"]\').forEach(function(e){var a=e.tagName==="LINK"?"href":"content",u=e.getAttribute(a);e.setAttribute(a,u+(u.indexOf("?")<0?"?":"&")+"lang=en")})</script>');
    await route.fulfill({ response: res, body: html });
  });
  await go(p, '/scimodels/index.html?lang=en');
  await p.waitForFunction(() => document.documentElement.lang === 'en' && !document.documentElement.dataset.i18n);
  assert.equal(await p.getAttribute('link[rel=canonical]', 'href'), 'https://molastria.com/scimodels/?lang=en');
  const desc = await p.getAttribute('meta[name=description]', 'content');
  assert.doesNotMatch(desc, HAN, desc);
  assert.match(desc, /^Science language and multimodal foundation models/);
  const stray = await p.evaluate(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); const out = []; for (let n = w.nextNode(); n; n = w.nextNode()) if (/^\s*。\s*$/.test(n.nodeValue) && n.parentElement.offsetParent) out.push(n.parentElement.outerHTML.slice(0, 80)); return out; });
  assert.deepEqual(stray, []);
  await finish(p);
});

check('English early i18n boot: i18n/en-core.js and section chunk start fetching before i18n.js executes, with no duplicate requests and zero fetch in Chinese', async () => {
  const p = await open();
  const enReqs = [];
  p.on('request', (req) => { const m = req.url().match(/\/i18n\/(en(?:-[a-z]+)?\.js)(?:\?|$)/); if (m) enReqs.push(m[1]); });
  await p.route(/\/i18n\.js(\?|$)/, async (route) => {
    const res = await route.fetch();
    const body = `window.__i18nExecStart=performance.now();window.__hadEarlyI18n=Array.isArray(window.__CHEM_I18N_SCRIPTS__)&&window.__CHEM_I18N_SCRIPTS__.length>0;\n${await res.text()}\nwindow.__i18nExecEnd=performance.now();`;
    await route.fulfill({ response: res, body });
  });
  await go(p, '/index.html?lang=en');
  await p.waitForFunction(() => document.documentElement.lang === 'en' && !document.documentElement.dataset.i18n);
  const timing = await p.evaluate(() => {
    const chunks = performance.getEntriesByType('resource').filter((r) => /\/i18n\/en-[a-z]+\.js(\?|$)/.test(r.name));
    return {
      hadEarly: window.__hadEarlyI18n,
      i18nExecStart: window.__i18nExecStart,
      i18nExecEnd: window.__i18nExecEnd,
      starts: chunks.map((c) => ({ name: c.name, start: c.startTime })),
    };
  });
  assert.deepEqual([...enReqs].sort(), ['en-core.js', 'en-home.js'], 'exactly en-core.js and en-home.js requested with no duplicates or full en.js');
  assert.equal(timing.hadEarly, true, 'early boot script created window.__CHEM_I18N_SCRIPTS__ before i18n.js ran');
  assert.equal(timing.starts.length, 2, 'both chunk resource timings recorded');
  for (const s of timing.starts) {
    assert.ok(s.start < timing.i18nExecStart, `${s.name} started at ${s.start}ms, expected before i18n.js started at ${timing.i18nExecStart}ms`);
    assert.ok(s.start < timing.i18nExecEnd, `${s.name} started at ${s.start}ms, expected before i18n.js finished at ${timing.i18nExecEnd}ms`);
  }
  await finish(p);

  const zh = await open();
  let zhEnReqs = 0;
  zh.on('request', (req) => { if (/\/i18n\/en(?:-[a-z]+)?\.js(\?|$)/.test(req.url())) zhEnReqs++; });
  await go(zh, '/index.html');
  assert.equal(zhEnReqs, 0, 'Chinese page issues zero requests for i18n/en*.js');
  await finish(zh);
});

check('handbook: the five chapters for categories 12–16 open in both languages and link to the site pages they name', async () => {
  const p = await open();
  await go(p, '/manual/index.html#p14f-cat16');
  await p.waitForSelector('#guide-article h1');
  assert.equal(await text(p, '#guide-article h1'), '量子计算与量子化学算法');
  assert.match(await text(p, '#reader-progress'), /^21 \/ 25 · 16 · /);
  assert.ok(await p.locator('#guide-article a[href="../quantum/algorithms/index.html"]').count() > 0);
  await p.click('#guide-next');
  assert.equal(new URL(p.url()).hash, '#p11c-cat17');
  assert.match(await text(p, '#reader-progress'), /^22 \/ 25 · 17 · /);
  await p.click('#guide-prev');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle' }), p.click('[data-guide-lang=en]')]);
  await p.waitForSelector('#guide-article h1');
  assert.match(await text(p, '#guide-article h1'), /^Quantum computing/);
  for (const [id, h1] of [['p14b-cat12', /^Quantum chemistry programs/], ['p14c-cat13', /^Periodic systems/], ['p14d-cat14', /^Wavefunction analysis/], ['p14e-cat15', /^Courses/]]) {
    await go(p, `/manual/index.html#${id}`);
    await p.waitForSelector('#guide-article h1');
    assert.match(await text(p, '#guide-article h1'), h1, id);
  }
  await finish(p);
});

check('train page: the weekly Hugging Face check shows its date, link stats and new models', async () => {
  const p = await open();
  await go(p, '/train/index.html');
  const live = await p.evaluate(() => window.MOLASTRIA_MODELS_LIVE);
  assert.ok(live && live.checkedAt && live.linked > 30, 'models-live.js loaded');
  assert.match(await text(p, '#stamp-date'), new RegExp(live.checkedAt));
  assert.ok(await p.locator('.hf-stats').count() >= live.ok);
  assert.equal(await p.locator('.news-item').count(), live.fresh.length);
  assert.equal(await p.locator('#model-news').isVisible(), live.fresh.length > 0);
  await finish(p);
});

check('catalogue: ChemRxiv card, mixed papers section, home search', async () => {
  const p = await open();
  await go(p, '/hub/index.html');
  await p.waitForSelector('#sourceCards .source-card');
  assert.ok((await p.$$eval('#sourceCards h3', (h) => h.map((x) => x.textContent))).some((t) => /ChemRxiv/.test(t)));
  const fresh = await p.$$eval('#freshCards .card', (c) => c.map((x) => (x.textContent.match(/ChemRxiv|arXiv|期刊/) || ['?'])[0]));
  for (const s of ['ChemRxiv', 'arXiv']) assert.ok(fresh.includes(s), `papers section lacks ${s}: ${fresh}`);
  await go(p, '/index.html');
  await p.fill('input[type=search]', 'ChemRxiv machine learning');
  await p.waitForFunction(() => [...document.querySelectorAll('.result-row')].some((r) => /ChemRxiv/.test(r.textContent)), null, { timeout: 8000 });
  await finish(p);
});

check('catalogue: international sources outnumber Chinese ones, the topic chart has topics, search and network find them', async () => {
  const p = await open();
  await go(p, '/hub/index.html');
  await p.waitForSelector('#sourceCards .source-card');
  const cards = await p.$$eval('#sourceCards h3', (h) => h.map((x) => x.textContent));
  for (const s of ['Matter Modeling Stack Exchange', 'matsci.org', 'Computational Chemistry Highlights', '主流程序发布说明']) assert.ok(cards.some((t) => t.includes(s)), `no source card for ${s}`);
  const split = await text(p, '#langSplit');
  const [, zh, intl] = split.match(/中文来源 (\d+) 条 · 国际来源 (\d+) 条/) || [];
  assert.ok(+intl > +zh, split);
  const topics = await p.$$eval('#tagBars .name', (n) => n.map((x) => x.textContent));
  assert.equal(topics.length, 10);
  for (const t of ['站长随笔', '论坛问答', '预印本', '期刊论文']) assert.ok(!topics.includes(t), `type tag ${t} in the topic chart`);
  await p.selectOption('#fSource', 'gromacsforum'); // an English forum question is filed under a topic
  assert.match(await p.innerText('#cards .card .chips'), /分子动力学/);
  const phone = await open({ viewport: { width: 390, height: 844 } }); // long URLs in forum excerpts must wrap
  await go(phone, '/hub/index.html');
  for (const id of ['mattermodeling', 'matsci', 'chemse']) {
    await phone.selectOption('#fSource', id);
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `sideways scroll with ${id} cards`);
  }
  await finish(phone);
  await go(p, '/index.html');
  await p.fill('input[type=search]', 'LAMMPS');
  await p.waitForFunction(() => [...document.querySelectorAll('.result-row')].some((r) => /matsci\.org/.test(r.textContent)), null, { timeout: 8000 });
  await go(p, '/hub/network.html?q=GROMACS');
  await p.waitForFunction(() => window.MolAstriaNetView?.current().center?.name === 'GROMACS');
  assert.match(await p.innerText('#netResults'), /GROMACS 论坛/);
  await finish(p);
});

check('sign in with Google: the button, the round trip to (a pretend) Google and back, the same account as codes; Cancel and unverified emails say why', async () => {
  const p = await open();
  // Plays Google's sign-in page: straight back to the account service with a code that says which email Google confirmed.
  let as = 'pro@example.com', deny = false;
  await p.context().route(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth/, (route) => {
    const q = new URL(route.request().url()).searchParams;
    const mail = Buffer.from(as).toString('base64url');
    const back = deny ? `${q.get('redirect_uri')}?error=access_denied&state=${q.get('state')}` : `${q.get('redirect_uri')}?code=e2e.${mail}.${q.get('nonce')}&state=${q.get('state')}`;
    assert.equal(q.get('code_challenge_method'), 'S256');
    return route.fulfill({ status: 302, headers: { Location: back } });
  });
  // Playwright does not see requests a redirect leads to, so the account service's redirect to Google becomes a page that goes there.
  await p.context().route(`${API}/auth/google/start?*`, async (route) => {
    const res = await route.fetch({ maxRedirects: 0 });
    const h = res.headers();
    return route.fulfill({ status: 200, headers: { 'Content-Type': 'text/html', 'Set-Cookie': h['set-cookie'] }, body: `<script>location.replace(${JSON.stringify(h.location)})</script>` });
  });
  await go(p, '/pro/account.html');
  await p.waitForSelector('#google-box:not([hidden])');
  assert.equal(await text(p, '#login-h'), '登录');
  await p.click('#google-btn');
  await p.waitForSelector('#acct-main:not([hidden])');
  assert.equal(await text(p, '#acct-email'), 'pro@example.com');
  assert.equal(await p.evaluate(() => location.hash), '', 'the one-time code is gone from the address');
  assert.ok(await p.evaluate(() => !!localStorage.getItem('molastria-session')));
  await p.click('#signout');
  await p.waitForSelector('#acct-login:not([hidden])');
  deny = true;
  await p.click('#google-btn');
  await p.waitForFunction(() => /已取消/.test(document.getElementById('login-msg').textContent));
  deny = false; as = 'unverified@example.com';
  await p.click('#google-btn');
  await p.waitForFunction(() => /还没有验证/.test(document.getElementById('login-msg').textContent));
  // a VIP card needs the emailed code, so the Google button steps aside — and switching back to Sign in restores it
  await p.click('#tab-vip');
  assert.ok(await p.locator('#google-box').isHidden());
  assert.equal(await p.getAttribute('#tab-vip', 'aria-selected'), 'true');
  assert.equal(await p.evaluate(() => location.hash), '#vip');
  await p.click('#tab-signin');
  assert.ok(await p.locator('#google-box').isVisible());
  assert.equal(await p.getAttribute('#tab-signin', 'aria-selected'), 'true');
  assert.equal(await p.evaluate(() => location.hash), '');
  await finish(p);
});

check('account sign-in mode tabs: reversible #vip hash sync, clean footer, mid-OTP lock, and live language switch', async () => {
  const p = await open();
  await go(p, '/pro/account.html?next=%2Fchat%2F#vip');
  await p.waitForSelector('#card-field:not([hidden])');
  assert.equal(await p.getAttribute('#tab-vip', 'aria-selected'), 'true');
  assert.equal(await p.getAttribute('#tab-signin', 'aria-selected'), 'false');
  assert.equal(await p.getAttribute('#tab-vip', 'tabindex'), '0');
  assert.equal(await p.getAttribute('#tab-signin', 'tabindex'), '-1');
  assert.equal(await p.getAttribute('#tab-signin', 'aria-controls'), 'login-panel');
  assert.equal(await p.getAttribute('#tab-vip', 'aria-controls'), 'login-panel');
  assert.equal(await p.getAttribute('#login-panel', 'role'), 'tabpanel');
  assert.equal(await p.getAttribute('#login-panel', 'aria-labelledby'), 'tab-vip');
  assert.equal(await p.getAttribute('#login-form', 'role'), null);
  assert.equal(await p.getAttribute('#login-form', 'aria-labelledby'), null);
  assert.equal(await text(p, '#acct-login .acct-fine'), '看看 Pro 支持者');
  assert.ok(!/·/.test(await text(p, '#acct-login .acct-fine')), 'no dangling separator in .acct-fine');
  assert.equal(await p.locator('#card-toggle').count(), 0);
  // Switch back to standard Sign in: restores Google button + return context and strips #vip so reload stays on Sign in
  await p.click('#tab-signin');
  await p.waitForSelector('#card-field', { state: 'hidden' });
  assert.equal(await p.getAttribute('#tab-signin', 'aria-selected'), 'true');
  assert.equal(await p.getAttribute('#tab-vip', 'aria-selected'), 'false');
  assert.equal(await p.getAttribute('#tab-signin', 'tabindex'), '0');
  assert.equal(await p.getAttribute('#tab-vip', 'tabindex'), '-1');
  assert.equal(await p.getAttribute('#login-panel', 'aria-labelledby'), 'tab-signin');
  assert.equal(await p.evaluate(() => location.hash), '');
  assert.ok(await p.locator('#login-next').isVisible());
  assert.ok(await p.locator('#login-free').isVisible());
  // Keyboard navigation: ArrowRight, Home, End, and ArrowLeft keep selection, roving tabindex, panel label, and focus in sync
  await p.focus('#tab-signin');
  await p.keyboard.press('ArrowRight');
  await p.waitForSelector('#card-field:not([hidden])');
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'tab-vip');
  assert.equal(await p.getAttribute('#tab-vip', 'aria-selected'), 'true');
  assert.equal(await p.getAttribute('#tab-vip', 'tabindex'), '0');
  assert.equal(await p.getAttribute('#tab-signin', 'tabindex'), '-1');
  assert.equal(await p.getAttribute('#login-panel', 'aria-labelledby'), 'tab-vip');
  await p.keyboard.press('Home');
  await p.waitForSelector('#card-field', { state: 'hidden' });
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'tab-signin');
  assert.equal(await p.getAttribute('#tab-signin', 'aria-selected'), 'true');
  assert.equal(await p.getAttribute('#tab-signin', 'tabindex'), '0');
  assert.equal(await p.getAttribute('#tab-vip', 'tabindex'), '-1');
  assert.equal(await p.getAttribute('#login-panel', 'aria-labelledby'), 'tab-signin');
  await p.keyboard.press('End');
  await p.waitForSelector('#card-field:not([hidden])');
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'tab-vip');
  assert.equal(await p.getAttribute('#tab-vip', 'aria-selected'), 'true');
  assert.equal(await p.getAttribute('#tab-vip', 'tabindex'), '0');
  assert.equal(await p.getAttribute('#tab-signin', 'tabindex'), '-1');
  assert.equal(await p.getAttribute('#login-panel', 'aria-labelledby'), 'tab-vip');
  await p.keyboard.press('ArrowLeft');
  await p.waitForSelector('#card-field', { state: 'hidden' });
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'tab-signin');
  assert.equal(await p.getAttribute('#tab-signin', 'aria-selected'), 'true');
  assert.equal(await p.getAttribute('#tab-signin', 'tabindex'), '0');
  assert.equal(await p.getAttribute('#tab-vip', 'tabindex'), '-1');
  assert.equal(await p.getAttribute('#login-panel', 'aria-labelledby'), 'tab-signin');
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#acct-login:not([hidden])');
  assert.equal(await p.getAttribute('#tab-signin', 'aria-selected'), 'true');
  assert.equal(await p.getAttribute('#tab-signin', 'tabindex'), '0');
  assert.equal(await p.getAttribute('#tab-vip', 'tabindex'), '-1');
  assert.equal(await p.getAttribute('#login-panel', 'aria-labelledby'), 'tab-signin');
  assert.ok(await p.locator('#card-field').isHidden());
  // Mid-OTP: mode tabs are disabled and re-enabled on Change email
  await p.fill('#login-email', 'tabs-e2e@example.com');
  await p.click('#login-btn');
  await p.waitForSelector('#code-field:not([hidden])');
  assert.ok(await p.locator('#tab-signin').isDisabled());
  assert.ok(await p.locator('#tab-vip').isDisabled());
  assert.ok(await p.locator('#card-field').isHidden());
  await p.click('#login-back');
  await p.waitForSelector('#code-field', { state: 'hidden' });
  assert.ok(await p.locator('#tab-signin').isEnabled());
  assert.ok(await p.locator('#tab-vip').isEnabled());
  assert.equal(await p.getAttribute('#tab-signin', 'tabindex'), '0');
  assert.equal(await p.getAttribute('#tab-vip', 'tabindex'), '-1');
  await finish(p);
});

check('account sign-in return URL: strips lang so language switch survives while keeping other query params and hash', async () => {
  // 1) lang as the only query param: no dangling ? in ?next= or after OTP redirect, and switching to zh persists
  let p = await open();
  await go(p, '/index.html?lang=en');
  await p.waitForFunction(() => document.documentElement.lang === 'en' && !document.documentElement.dataset.i18n);
  await p.click('#cr-acct');
  await p.waitForSelector('#cr-acct-pop:not([hidden])');
  const bareNext = new URL(await p.locator('#cr-acct-pop .cr-ap-go').evaluate((a) => a.href)).searchParams.get('next');
  assert.equal(bareNext, '/index.html', 'lang-only query param is stripped with no dangling ?');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle' }), p.click('#cr-acct-pop .cr-ap-go')]);
  await p.waitForSelector('#acct-login:not([hidden])');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle' }), p.click('#cr-lang')]);
  await p.waitForSelector('#acct-login:not([hidden])');
  assert.equal(await p.evaluate(() => localStorage.getItem('chemhub-lang')), 'zh');
  await p.fill('#login-email', 'lang-return-bare@example.com');
  await p.click('#login-btn');
  await p.waitForFunction(() => document.getElementById('login-code').value.length === 6, null, { timeout: 10000 });
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle' }), p.click('#login-btn')]);
  const bareLanded = await p.evaluate(() => ({ href: location.href, path: location.pathname, search: location.search, hash: location.hash, docLang: document.documentElement.lang, savedLang: localStorage.getItem('chemhub-lang') }));
  assert.equal(bareLanded.path, '/index.html');
  assert.equal(bareLanded.search, '', 'return URL omits lang with no dangling ?');
  assert.ok(!bareLanded.href.includes('?'), 'no dangling ? in return URL');
  assert.equal(bareLanded.savedLang, 'zh');
  assert.equal(bareLanded.docLang, 'zh-CN');
  await finish(p);

  // 2) non-lang query params + #hash survive via #cr-acct, and manually shared ?next= with multiple lang params is normalized by safeNext()
  p = await open();
  await go(p, '/index.html?lang=en&q=aspirin#contents');
  await p.waitForFunction(() => document.documentElement.lang === 'en' && !document.documentElement.dataset.i18n);
  await p.click('#cr-acct');
  await p.waitForSelector('#cr-acct-pop:not([hidden])');
  const keptNext = new URL(await p.locator('#cr-acct-pop .cr-ap-go').evaluate((a) => a.href)).searchParams.get('next');
  assert.equal(keptNext, '/index.html?q=aspirin#contents');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle' }), p.click('#cr-acct-pop .cr-ap-go')]);
  await p.waitForSelector('#acct-login:not([hidden])');
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle' }), p.click('#cr-lang')]);
  await p.waitForSelector('#acct-login:not([hidden])');
  await p.fill('#login-email', 'lang-return-params@example.com');
  await p.click('#login-btn');
  await p.waitForFunction(() => document.getElementById('login-code').value.length === 6, null, { timeout: 10000 });
  await Promise.all([p.waitForNavigation({ waitUntil: 'networkidle' }), p.click('#login-btn')]);
  const keptLanded = await p.evaluate(() => ({ path: location.pathname, search: location.search, hash: location.hash, docLang: document.documentElement.lang, savedLang: localStorage.getItem('chemhub-lang') }));
  assert.equal(keptLanded.path, '/index.html');
  assert.equal(keptLanded.search, '?q=aspirin');
  assert.equal(keptLanded.hash, '#contents');
  assert.equal(keptLanded.savedLang, 'zh');
  assert.equal(keptLanded.docLang, 'zh-CN');

  // Manually shared ?next= with multiple lang params is also stripped on signed-in refresh() redirect
  await go(p, '/pro/account.html?next=%2Findex.html%3Flang%3Den%26q%3Dwater%26lang%3Dzh%23contents');
  await p.waitForFunction(() => location.pathname === '/index.html');
  const manualLanded = await p.evaluate(() => ({ path: location.pathname, search: location.search, hash: location.hash, docLang: document.documentElement.lang, savedLang: localStorage.getItem('chemhub-lang') }));
  assert.equal(manualLanded.path, '/index.html');
  assert.equal(manualLanded.search, '?q=water');
  assert.equal(manualLanded.hash, '#contents');
  assert.equal(manualLanded.savedLang, 'zh');
  assert.equal(manualLanded.docLang, 'zh-CN');
  await finish(p);
});

check('English: account page and radar are translated, paper-free UI has no Chinese left', async () => {
  const p = await open();
  await go(p, '/pro/account.html?lang=en');
  await p.waitForSelector('#acct-login:not([hidden])');
  await p.waitForFunction(() => !document.documentElement.dataset.i18n);
  const heading = await text(p, '#login-h');
  assert.ok(!HAN.test(heading), `account heading: ${heading}`);
  await go(p, '/radar/index.html?lang=en');
  const f = p.frame({ url: /radar\/app\/index\.html/ });
  await f.waitForSelector('#nav a');
  await f.waitForFunction(() => !document.documentElement.dataset.i18n && !/[㐀-鿿]/.test(document.getElementById('nav').textContent), null, { timeout: 8000 });
  // Single-quoted placeholders (the topic query syntax hint) are translated too.
  await f.click('[data-act=new-topic]');
  await f.waitForSelector('#tq');
  await f.waitForFunction(() => !/[㐀-鿿]/.test(document.getElementById('tq').placeholder), null, { timeout: 5000 });
  assert.match(await f.getAttribute('#tq', 'placeholder'), /Comma or new line = OR/);
  await finish(p);
});

check('journals: 35+ journals by category, filters and search combine, empty state, sourced details, deep links', async () => {
  const p = await open();
  await go(p, '/journals/index.html');
  const visible = () => p.$$eval('.jr-card:not([hidden])', (c) => c.map((x) => x.dataset.id));
  const all = await visible();
  const journals = await p.locator('.jr-group:not([data-cat=preprint]) .jr-card').count();
  assert.ok(journals >= 35, `${journals} journals`);
  assert.ok(await p.locator('.jr-group[data-cat=preprint] .jr-card').count() >= 2, 'ChemRxiv and arXiv');
  // Every item has at least one field, and every field names its source with a link; every item has official links.
  const unsourced = await p.$$eval('.jr-card', (cards) => cards.filter((c) => !c.querySelector('.jr-fields > div') || [...c.querySelectorAll('.jr-fields > div')].some((f) => !f.querySelector('.jr-src a[href^="http"]')) || !c.querySelector('.jr-links a[href^="http"]')).map((c) => c.dataset.id));
  assert.deepEqual(unsourced, []);
  // One filter, two combined, search by ISSN with or without the hyphen, and an empty combination with its reset.
  await p.selectOption('#jr-cat', 'china');
  assert.ok((await visible()).length >= 5 && (await p.$$eval('.jr-card:not([hidden])', (c) => c.every((x) => x.closest('.jr-group').dataset.cat === 'china'))));
  assert.ok(await p.locator('.jr-group[data-cat=core]').isHidden(), 'empty groups are hidden');
  await p.selectOption('#jr-cat', '');
  await p.selectOption('#jr-pub', 'acs');
  await p.selectOption('#jr-oa', 'full');
  assert.deepEqual((await visible()).sort(), ['apcau', 'jacsau']);
  assert.match(await text(p, '#jr-count'), /2/);
  await p.click('#jr-reset');
  assert.equal((await visible()).length, all.length);
  for (const q of ['1549-9618', '15499618', 'JCTC']) {
    await p.fill('#jr-q', q);
    assert.deepEqual(await visible(), ['jctc'], `search ${q}`);
  }
  await p.fill('#jr-q', '');
  await p.selectOption('#jr-type', 'software');
  assert.ok((await visible()).includes('joss') && !(await visible()).includes('jacs'));
  await p.selectOption('#jr-cat', 'china');
  assert.equal((await visible()).length, 0);
  assert.ok(await p.locator('#jr-empty').isVisible(), 'empty-state message');
  await p.click('#jr-empty-reset');
  assert.equal((await visible()).length, all.length);
  assert.ok(await p.locator('#jr-empty').isHidden());
  // Details open in place and give the item an address; the address opens it again.
  await p.click('#j-pccp .jr-toggle');
  assert.equal(await p.getAttribute('#j-pccp .jr-toggle', 'aria-expanded'), 'true');
  assert.ok(await p.locator('#jd-pccp a[href*="rsc.org"]').first().isVisible());
  assert.match(p.url(), /#j-pccp$/);
  await go(p, '/journals/index.html#j-ccs');
  await p.waitForSelector('#jd-ccs:not([hidden])');
  await finish(p);
});

check('journals: the guide has a table of contents that jumps to each chapter, in Chinese and in English', async () => {
  const p = await open();
  await go(p, '/journals/index.html');
  const ids = await p.$$eval('#jr-toc a', (a) => a.map((x) => x.dataset.chapter));
  assert.ok(ids.length >= 15 && ['g-methods', 'g-details', 'g-cover', 'g-response', 'g-ethics', 'g-reject'].every((id) => ids.includes(id)), `chapters: ${ids}`);
  assert.deepEqual(await p.$$eval('#jr-guide-body .jr-chapter', (s) => s.map((x) => x.id)), ids);
  for (const id of ['g-response', 'g-repro']) {
    await p.click(`#jr-toc a[data-chapter=${id}]`);
    await p.waitForFunction((cid) => { const top = document.getElementById(cid).getBoundingClientRect().top, nav = document.querySelector('.cr-header').offsetHeight; return top >= nav - 2 && top < nav + 60; }, id);
    assert.match(p.url(), new RegExp(`#${id}$`));
    assert.equal(await p.getAttribute(`#jr-toc a[data-chapter=${id}]`, 'aria-current'), 'true');
  }
  await finish(p);
  // English: the same chapters in English, and the journal facts too (names in Chinese only where given in parentheses).
  const en = await open();
  await go(en, '/journals/index.html?lang=en#g-ethics');
  assert.match(await text(en, '#g-map h3'), /Overview/);
  assert.deepEqual(await en.$$eval('#jr-guide-body .jr-chapter', (s) => s.map((x) => x.id)), ids);
  const left = await en.evaluate(() => [...document.querySelectorAll('#jr-guide-body, .jr-fields dd > span[translate=no], .jr-scope, .jr-tags')].flatMap((n) => n.textContent.match(/[㐀-鿿]+/g) || []));
  assert.deepEqual([...new Set(left)], ['中科院分区']);
  await finish(en);
});

check('journals: the top bar marks 期刊发表 current under 工具', async () => {
  const p = await open({ viewport: { width: 1366, height: 800 } });
  await go(p, '/journals/index.html');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=journals]', 'aria-current'), 'page');
  assert.ok(await p.evaluate(() => document.querySelector('.cr-grp-btn[data-group=make]').hasAttribute('data-current')));
  await finish(p);
});

check('scimodels: 27 model cards by subcategory with official links, filters and search, details by address, price chart with its table', async () => {
  const p = await open();
  await go(p, '/scimodels/index.html');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=scimodels]', 'aria-current'), 'page');
  const visible = () => p.$$eval('.sm-card:not([hidden])', (c) => c.map((x) => x.dataset.slug).sort());
  const all = await visible();
  assert.equal(all.length, 27);
  assert.equal(await p.locator('.sm-group').count(), 6);
  // Every card has a release link, and a trial link or a plain statement that there is none; external links open safely.
  const incomplete = await p.$$eval('.sm-card', (cards) => cards.filter((c) => { const [, trial, release] = c.querySelectorAll('.sm-links > div'); return !release.querySelector('a[href^="https://"]') || !(trial.querySelector('a[href^="https://"]') || trial.querySelector('.sm-none').textContent.trim()); }).map((c) => c.dataset.slug));
  assert.deepEqual(incomplete, []);
  const unsafe = await p.$$eval('main a[href]', (a) => a.filter((x) => new URL(x.href).origin !== location.origin && (x.target !== '_blank' || !/noopener/.test(x.rel) || !/noreferrer/.test(x.rel))).map((x) => x.href));
  assert.deepEqual(unsafe, []);
  assert.match(await text(p, '#m-mechgpt .sm-links'), /没有 Hugging Face 页面/);
  assert.match(await text(p, '#m-s1-base .sm-links'), /只提供权重，需自行部署/);
  // Filters alone and combined, search, the empty state and its reset.
  await p.selectOption('#sm-access', 'paid');
  assert.deepEqual(await visible(), ['hydrogen-1-0']);
  await p.selectOption('#sm-access', 'paper');
  assert.deepEqual(await visible(), ['chemmllm', 'mechgpt']);
  await p.selectOption('#sm-group', 'mat');
  assert.deepEqual(await visible(), ['mechgpt']);
  assert.ok(await p.locator('.sm-group[data-group=chem]').isHidden(), 'empty groups are hidden');
  await p.click('#sm-reset');
  await p.fill('#sm-q', 'MOF');
  assert.ok((await visible()).includes('mofreasoner'));
  await p.fill('#sm-q', 'zzzz');
  assert.ok(await p.locator('#sm-empty').isVisible(), 'empty-state message');
  await p.click('#sm-empty-reset');
  assert.equal((await visible()).length, 27);
  // Details open in place and give the card an address.
  await p.click('#m-ether0 .sm-toggle');
  assert.equal(await p.getAttribute('#m-ether0 .sm-toggle', 'aria-expanded'), 'true');
  assert.match(await text(p, '#md-ether0'), /Apache-2\.0/);
  assert.match(p.url(), /#m-ether0$/);
  // The chart and the table hold the same rows; one science model has a public price; each row names its official source.
  const rows = await p.locator('.sm-row').count();
  assert.ok(rows >= 14 && rows === await p.locator('#sm-table tbody tr').count(), `${rows} chart rows`);
  assert.equal(await p.locator('.sm-row.sci').count(), 1);
  assert.ok(await p.$$eval('#sm-table tbody tr', (r) => r.every((tr) => tr.lastElementChild.querySelector('a[href^="https://"]'))));
  assert.ok(await p.$$eval('.sm-track', (t) => t.every((x) => { const [i, o] = x.querySelectorAll('.sm-bar'); return i.offsetWidth > 0 && i.offsetWidth <= o.offsetWidth; })), 'input bar no longer than output bar');
  assert.equal(await p.locator('#sm-unpriced li a[href^="#m-"]').count(), 26);
  await finish(p);
  // From the database: a category-17 entry links to its card, which opens; other entries keep their old wording.
  const d = await open();
  await go(d, '/atlas/index.html#resources/205');
  assert.match(await text(d, '#dialog-body'), new RegExp(`${pageData('scimodels/scimodels-data.js').MOLASTRIA_SCIMODELS.checked} · 已对照官方页面逐条核对`));
  assert.match(await d.getAttribute('#dialog-body a[href*="scimodels"]', 'href'), /#m-mofreasoner$/);
  await d.click('#dialog-body a[href*="scimodels"]');
  await d.waitForSelector('#md-mofreasoner:not([hidden])');
  await go(d, '/atlas/index.html#resources/80');
  assert.match(await text(d, '#dialog-body'), /2026-10-27/);
  assert.equal(await d.locator('#dialog-body a[href*="scimodels"]').count(), 0);
  await go(d, '/manual/index.html#p11c-cat17');
  await d.waitForSelector('#guide-article a[href$="scimodels/index.html"]');
  await finish(d);
  // English: the model data is in English.
  const en = await open();
  await go(en, '/scimodels/index.html?lang=en#m-hydrogen-1-0');
  await en.waitForSelector('#md-hydrogen-1-0:not([hidden])');
  const left = await en.evaluate(() => [...document.querySelectorAll('.sm-card [translate=no], #sm-table [translate=no], #sm-unpriced a')].flatMap((n) => n.textContent.match(/[㐀-鿿]+/g) || []));
  assert.deepEqual(left, []);
  await finish(en);
});

check('teaching videos: cards by topic with original links, covers with fallbacks, play on click, filters, desktop opens outside', async () => {
  // No real video sites in tests: covers come back as a tiny PNG (or fail), players as a stub page.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
  const stub = async (p, covers) => {
    await p.context().route(/^https:\/\/(i\.ytimg\.com|[^/]*\.hdslb\.com)\//, (r) => (covers ? r.fulfill({ contentType: 'image/png', body: png }) : r.abort()));
    await p.context().route(/^https:\/\/(www\.youtube-nocookie\.com|player\.bilibili\.com)\//, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>player</title><p>player</p>' }));
  };
  const p = await open();
  await stub(p, true);
  await go(p, '/videos/index.html');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=videos]', 'aria-current'), 'page');
  const data = await p.evaluate(() => window.MOLASTRIA_VIDEOS);
  const n = data.items.length;
  assert.ok(n >= 100, `${n} videos`);
  assert.equal(new Set(data.items.map((v) => v.id)).size, n, 'no duplicate ids');
  assert.ok(data.items.every((v) => (v.p === 'yt' ? /^([\w-]{11}|PL[\w-]{16,})$/.test(v.id) : /^BV[0-9A-Za-z]{10}$/.test(v.id))), 'ids look like YouTube / Bilibili ids');
  assert.ok(data.items.every((v) => v.title && v.channel && v.note?.zh && v.note?.en && data.topics.some((t) => t.id === v.topic)), 'every video has a title, channel, both notes and a topic');
  assert.ok(data.items.some((v) => v.p === 'bili') && data.items.some((v) => v.lang === 'zh'), 'Chinese material from Bilibili');
  const visible = () => p.$$eval('.vd-card:not([hidden])', (c) => c.map((x) => x.dataset.id));
  assert.equal((await visible()).length, n);
  assert.equal(await p.locator('.vd-group').count(), new Set(data.items.map((v) => v.topic)).size);
  // Every card links to its original on YouTube or Bilibili; external links open safely.
  const noLink = await p.$$eval('.vd-card', (cards) => cards.filter((c) => !c.querySelector('.vd-link a[href^="https://www.youtube.com/"], .vd-link a[href^="https://www.bilibili.com/video/"]')).map((c) => c.dataset.id));
  assert.deepEqual(noLink, []);
  const unsafe = await p.$$eval('main a[href]', (a) => a.filter((x) => new URL(x.href).origin !== location.origin && (x.target !== '_blank' || !/noopener/.test(x.rel) || !/noreferrer/.test(x.rel))).map((x) => x.href));
  assert.deepEqual(unsafe, []);
  // Covers: thumbs/<id>.jpg is not in git, so locally the platform's image stands in (YouTube always has one).
  const yt = data.items.find((v) => v.p === 'yt' && v.k === 'video' && v.embed !== false);
  await p.locator(`#v-${yt.id} img`).scrollIntoViewIfNeeded();
  await p.waitForFunction((id) => document.querySelector(`#v-${id} img`)?.src.startsWith('https://i.ytimg.com/'), yt.id);
  assert.equal(await p.locator('iframe').count(), 0, 'no player before a click');
  // Click: the player loads in place, from youtube-nocookie, and the card gets an address.
  await p.click(`#v-${yt.id} button.vd-cover`);
  const src = await p.getAttribute(`#v-${yt.id} iframe`, 'src');
  assert.match(src, new RegExp(`^https://www\\.youtube-nocookie\\.com/embed/${yt.id}\\?`));
  assert.match(await p.getAttribute(`#v-${yt.id} iframe`, 'allow'), /fullscreen/);
  assert.match(p.url(), new RegExp(`#v-${yt.id}$`));
  const bili = data.items.find((v) => v.p === 'bili' && v.embed !== false);
  await p.click(`#v-${bili.id} button.vd-cover`);
  assert.match(await p.getAttribute(`#v-${bili.id} iframe`, 'src'), new RegExp(`^https://player\\.bilibili\\.com/player\\.html\\?bvid=${bili.id}&`));
  // A video whose platform does not allow embedding opens the original instead.
  const off = data.items.find((v) => v.embed === false);
  if (off) assert.equal(await p.getAttribute(`#v-${off.id} .vd-cover`, 'target'), '_blank');
  // Filters alone and combined, search, the empty state and its reset.
  await p.selectOption('#vd-platform', 'bili');
  assert.ok((await visible()).every((id) => data.items.find((v) => v.id === id).p === 'bili'));
  await p.selectOption('#vd-platform', '');
  await p.selectOption('#vd-lang', 'zh');
  const zh = await visible();
  assert.ok(zh.length && zh.every((id) => { const v = data.items.find((x) => x.id === id); return v.lang === 'zh' || v.subs === 'zh'; }));
  await p.selectOption('#vd-level', 'intro');
  assert.ok((await visible()).every((id) => data.items.find((v) => v.id === id).level === 'intro'));
  await p.click('#vd-reset');
  await p.fill('#vd-q', 'ORCA');
  const orca = await visible();
  assert.ok(orca.length >= 1 && orca.length < n, `${orca.length} ORCA videos`);
  await p.fill('#vd-q', 'zzzzqqq');
  assert.ok(await p.locator('#vd-empty').isVisible(), 'empty-state message');
  await p.click('#vd-empty-reset');
  assert.equal((await visible()).length, n);
  await finish(p);
  // An address opens straight to its video, even past a filter; with no cover at all a placeholder is drawn.
  const a = await open();
  await stub(a, false);
  const last = data.items[data.items.length - 1];
  await go(a, `/videos/index.html#v-${last.id}`);
  assert.ok(await a.locator(`#v-${last.id}`).isVisible());
  await a.waitForSelector(`#v-${last.id} .vd-cover.no-img .vd-ph`);
  await finish(a);
  // Desktop app: no embedded players; every cover opens the original in the system browser.
  const dsk = await open({ init: () => { window.__MOLASTRIA_DESKTOP__ = true; } });
  await stub(dsk, true);
  await go(dsk, '/videos/index.html');
  assert.equal(await dsk.locator('button.vd-cover').count(), 0);
  assert.equal(await dsk.locator('a.vd-cover[target=_blank]').count(), n);
  assert.ok(await dsk.locator('#vd-desktop').isVisible());
  await finish(dsk);
  // English: notes, facts and topic names are English (titles and channels keep their original language).
  const en = await open();
  await stub(en, true);
  await go(en, '/videos/index.html?lang=en');
  const left = await en.evaluate(() => [...document.querySelectorAll('.vd-note, .vd-facts, .vd-group h3, #vd-jump, #vd-topic option, #vd-lang option, #vd-level option, #vd-platform option')].flatMap((x) => x.textContent.match(/[㐀-鿿]+/g) || []));
  assert.deepEqual(left, []);
  await finish(en);
});

check('decor: the home logo loop and the download intro film play muted, are hidden decoration, and stay still under reduced motion', async () => {
  for (const [path, sel, loop] of [['/index.html', '.brand-loop video', true], ['/download/index.html', '.dl-intro video', false]]) {
    const p = await open();
    await go(p, path);
    await p.waitForFunction((s) => document.querySelector(s).currentTime > 0.5, sel);
    const v = await p.$eval(sel, (el) => ({ muted: el.muted, loop: el.loop, controls: el.controls, hidden: el.parentElement.getAttribute('aria-hidden'), tab: el.tabIndex }));
    assert.deepEqual(v, { muted: true, loop, controls: false, hidden: 'true', tab: -1 }, path);
    await finish(p);
    const still = await open({ reducedMotion: 'reduce' });
    await go(still, path);
    assert.deepEqual(await still.$eval(sel, (el) => [el.currentSrc, el.paused, !!el.getAttribute('poster')]), ['', true, true], `${path} under reduced motion`);
    await finish(still);
  }
});

check('AI panel entrance: the chosen mascot hops in on open (no video), Esc skips it, the logo-animation switch and the picker switch turn it off', async () => {
  const p = await open();
  let films = 0;
  p.on('request', (r) => { if (r.url().includes('intro.mp4')) films++; });
  await go(p, '/index.html');
  await p.click('#cr-ai');
  await p.waitForSelector('.cai-film[data-state=play] .cai-hero[data-mascot=astra] svg');
  assert.match(await text(p, '.cai-film .cai-hello'), /MolAstria/);
  assert.equal(films, 0, 'the old film is not fetched');
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => document.querySelector('.cai-film').hidden);
  assert.equal(await p.$eval('.cai-drawer', (d) => d.dataset.open), 'true', 'Esc skips the entrance, not the panel');
  // it ends by itself after about five seconds
  await p.click('.cai-mascots ~ .cai-id, .cai-head h2').catch(() => {});
  await p.click('.cai-orb-btn');
  await p.click('[data-intro-play]');
  await p.waitForSelector('.cai-film[data-state=play]');
  await p.waitForFunction(() => document.querySelector('.cai-film').hidden, null, { timeout: 7000 });
  // the switch in the mascot picker turns it off and is remembered
  await p.click('.cai-orb-btn');
  await p.uncheck('[data-intro-toggle]');
  await p.keyboard.press('Escape');
  await p.keyboard.press('Escape');
  await p.reload({ waitUntil: 'networkidle' });
  await p.click('#cr-ai');
  await p.waitForSelector('.cai-drawer[data-open=true]');
  await p.waitForTimeout(300);
  assert.equal(await p.locator('.cai-film:not([hidden])').count(), 0, 'no entrance with the picker switch off');
  await p.evaluate(() => localStorage.removeItem('molastria-ai-intro'));
  // the site's logo-animation switch still turns it off
  await p.keyboard.press('Escape');
  await p.click('#cr-bg');
  await p.uncheck('.cr-bgpick input[data-logo-motion]');
  await p.keyboard.press('Escape');
  await p.reload({ waitUntil: 'networkidle' });
  await p.click('#cr-ai');
  await p.waitForSelector('.cai-drawer[data-open=true]');
  await p.waitForTimeout(300);
  assert.equal(await p.locator('.cai-film:not([hidden])').count(), 0, 'no entrance with the logo-animation switch off');
  await go(p, '/download/index.html');
  assert.deepEqual(await p.$eval('.dl-intro video', (v) => [v.currentSrc, !!v.getAttribute('poster')]), ['', true], 'download film: poster only');
  await finish(p);
  const still = await open({ reducedMotion: 'reduce' });
  await go(still, '/index.html');
  await still.click('#cr-ai');
  await still.waitForSelector('.cai-drawer[data-open=true]');
  assert.equal(await still.$('.cai-film'), null, 'no entrance under reduced motion');
  await finish(still);
});

check('AI mascots: the header face opens a picker of six; the choice changes every face, labels answers MolAstria and is remembered', async () => {
  const p = await open({ init: () => { try { localStorage.setItem('molastria-ai-intro', 'off'); } catch {} } });
  await go(p, '/index.html');
  await p.click('#cr-ai');
  await p.waitForSelector('.cai-drawer[data-open=true]');
  await p.click('.cai-orb-btn');
  assert.equal(await p.locator('.cai-mascots [data-mascot-pick]').count(), 6);
  assert.equal(await p.getAttribute('.cai-mascots [data-mascot-pick=astra]', 'aria-checked'), 'true', 'the classic one by default');
  await p.click('.cai-mascots [data-mascot-pick=owl]');
  assert.equal(await p.isHidden('.cai-mascots'), true);
  assert.deepEqual([...new Set(await p.$$eval('.cai-drawer .cai-orb:not(.cai-mascots .cai-orb)', (o) => o.map((x) => x.dataset.mascot)))], ['owl']);
  await p.reload({ waitUntil: 'networkidle' });
  await p.click('#cr-ai');
  await p.waitForSelector('.cai-drawer[data-open=true]');
  assert.equal(await p.getAttribute('.cai-orb-btn', 'data-mascot'), 'owl', 'remembered');
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-ai-mascot')), 'owl');
  await finish(p);
});

check('AI drawer accessibility: WCAG 2.2 A/AA contrast, dialog/radiogroup mascot picker, tablist arrows, live tray status, film skip focus, and clean settings labels', async () => {
  const problems = [];
  for (const colorScheme of ['light', 'dark']) {
    const p = await open({ colorScheme, init: () => { delete window.webkitSpeechRecognition; delete window.SpeechRecognition; } });
    const scan = async (sel, name) => {
      // Sample the final colors, after the picker/dialog fades in. Ongoing
      // decorative animations are independent of the panel opacity.
      await p.locator(sel).evaluate(async root => {
        const panels = [root, ...root.querySelectorAll('.cai-mascots:not([hidden])')];
        await Promise.allSettled(panels.flatMap(el => el.getAnimations())
          .filter(a => Number.isFinite(a.effect?.getComputedTiming().endTime))
          .map(a => a.finished));
      });
      const hasAxe = await p.evaluate(() => Boolean(window.axe));
      if (!hasAxe) await p.addScriptTag({ path: fileURLToPath(new URL('./node_modules/axe-core/axe.min.js', import.meta.url)) });
      const found = await p.evaluate(async (s) => (await window.axe.run(document.querySelector(s), {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
        resultTypes: ['violations'],
      })).violations.flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target[0]}`)), sel);
      problems.push(...found.map((f) => `${colorScheme} ${name}: ${f}`));
    };
    await go(p, '/index.html');
    await p.click('#cr-ai');
    await p.waitForSelector('.cai-film[data-state=play] button.cai-skip');
    await p.waitForTimeout(100);
    assert.equal(await p.evaluate(() => document.activeElement?.classList.contains('cai-skip')), true, `${colorScheme}: .cai-skip focused during film`);
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => document.querySelector('.cai-film').hidden);
    assert.equal(await p.evaluate(() => document.activeElement?.id), 'cai-input', `${colorScheme}: #cai-input focused after film ends`);
    // Mode tablist keyboard navigation
    await p.focus('#cai-tab-catalog');
    await p.keyboard.press('ArrowRight');
    assert.equal(await p.evaluate(() => document.activeElement?.id), 'cai-tab-free');
    assert.equal(await p.getAttribute('#cai-panel', 'aria-labelledby'), 'cai-tab-free');
    await p.keyboard.press('ArrowLeft');
    assert.equal(await p.evaluate(() => document.activeElement?.id), 'cai-tab-catalog');
    // Persistent tray status live region without moving focus
    await p.focus('.cai-drawer [data-act=mic]');
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => (document.querySelector('.cai-tray-status')?.textContent || '').length > 0);
    assert.equal(await p.evaluate(() => document.activeElement?.dataset?.act), 'mic');
    // Mascot dialog & radiogroup
    await p.click('.cai-orb-btn');
    await p.waitForSelector('.cai-mascots[role=dialog]:not([hidden]) [role=radiogroup] [role=radio]');
    await scan('.cai-drawer', 'drawer+mascots');
    await p.keyboard.press('Escape');
    // Settings dialog explicit labels
    await p.click('.cai-drawer [data-act=settings]');
    await p.waitForSelector('dialog.cai-settings[open]');
    await p.check('.cai-prov input[value=custom]', { force: true });
    await scan('dialog.cai-settings', 'settings');
    await p.context().close();
  }
  assert.deepEqual(problems, []);
});

check('download card: bottom-left on web pages, × folds it and is remembered, absent on the download page and phones', async () => {
  const p = await open();
  await go(p, '/index.html');
  assert.match(await p.getAttribute('.cr-dl-card', 'href'), /download\/index\.html$/);
  await p.click('.cr-dl-x');
  await p.reload({ waitUntil: 'networkidle' });
  assert.equal(await p.$eval('.cr-dl', (d) => d.dataset.folded), 'true');
  await p.click('.cr-dl-fab');
  assert.equal(await p.$eval('.cr-dl', (d) => d.dataset.folded), 'false');
  await go(p, '/download/index.html');
  assert.equal(await p.locator('.cr-dl').count(), 0);
  await finish(p);
  const phone = await open({ viewport: { width: 390, height: 844 } });
  await go(phone, '/index.html');
  assert.equal(await phone.isVisible('.cr-dl'), false);
  await finish(phone);
});

check('PWA: no service worker on localhost, valid manifest, tablets get 添加到主屏幕 linking to the download page steps', async () => {
  // sw.js never registers on localhost (it would bypass the page.route mocks here); the full PWA checks need a secure
  // non-local host and the build-seo.ts head tags, see docs/RUNBOOK.md.
  const p = await open();
  await go(p, '/index.html');
  await p.waitForTimeout(500);
  assert.equal(await p.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => r.length)), 0);
  const m = await (await fetch(`${SITE}/manifest.webmanifest`)).json();
  assert.deepEqual([m.short_name, m.display, m.start_url, m.scope, m.icons.map((i) => `${i.sizes} ${i.purpose}`)], ['MolAstria', 'standalone', './', './', ['192x192 any', '512x512 any', '512x512 maskable']]);
  for (const i of [...m.icons, { src: 'assets/pwa/apple-touch-icon.png' }, { src: 'sw.js' }, { src: 'offline.html' }]) assert.equal((await fetch(`${SITE}/${i.src}`)).status, 200, i.src);
  await finish(p);
  // iPadOS Safari reports a Mac user agent; its touch screen (maxTouchPoints 5) tells it apart.
  const iPad = { viewport: { width: 820, height: 1180 }, hasTouch: true, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15' };
  const tablet = await open({ ...iPad, init: () => Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 }) });
  await go(tablet, '/index.html');
  assert.equal(await tablet.textContent('.cr-dl[data-variant=home] .cr-dl-tx b'), '添加到主屏幕');
  await tablet.click('.cr-dl-card');
  await tablet.waitForURL(/download\/index\.html#home-screen$/);
  assert.ok(await tablet.isVisible('#home-screen'));
  assert.equal(await tablet.isVisible('.pwa-install'), false, 'install button only after beforeinstallprompt');
  await finish(tablet);
  const app = await open({ ...iPad, init: () => { Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 }); Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true }); } });
  await go(app, '/index.html');
  assert.equal(await app.$('.cr-dl'), null, 'no card when the site already runs from the home screen');
  await finish(app);
});

check('home: the 收藏夹 button counts favourites from home and the database page, opens them in place, and removes from both', async () => {
  const p = await open();
  await go(p, '/index.html');
  assert.equal(await text(p, '#fav-count'), '0');
  await p.click('#fav-open');
  assert.equal(await p.inputValue('#collection'), 'saved');
  assert.ok(await p.isVisible('#empty-saved'), 'empty state explains how to save');
  // Saved on the database page (ORCA is atlas #80), then the home page reloaded.
  await go(p, '/atlas/index.html#resources/80');
  await p.click('#dialog-save');
  await go(p, '/index.html');
  assert.equal(await text(p, '#fav-count'), '1');
  await p.click('#fav-open');
  assert.match(await text(p, '.result-row h3'), /ORCA/);
  await p.click('.result-row .save');
  assert.equal(await text(p, '#fav-count'), '0');
  assert.equal(await p.evaluate(() => localStorage.getItem('chemdb-atlas-saved')), '[]');
  assert.ok(await p.isVisible('#empty-saved'));
  await finish(p);
});

check('fundamental science: nav entry, pillars and tabs, MathML formulas, three working demos, references, English', async () => {
  const p = await open();
  await go(p, '/fundamental-science/index.html');
  const setRange = (sel, v) => p.$eval(sel, (el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, String(v));
  await ensureMega(p);
  assert.equal(await p.locator('.cr-header a[data-id=fundamental]').count(), 1, 'nav entry');
  assert.equal(await p.locator('.fs-pillar').count(), 5);
  assert.equal(await p.locator('.fs-tab').count(), 6);
  assert.equal(await p.locator('.fs-dir').count(), 3);
  assert.equal(await p.locator('.fs-dir .fs-st[data-s=proposed]').count(), 3, 'every priority direction is labelled proposed');
  assert.ok(await p.locator('#s-qm math').count() >= 4, 'MathML formulas render');
  assert.equal(await p.locator('#s-qm .fs-topic').count(), 10);
  // A pillar card opens its tab; the FCI calculator counts exactly.
  await p.click('.fs-pillar[data-tab=math]');
  assert.equal(await p.isVisible('#s-math'), true);
  assert.equal(await p.isVisible('#s-qm'), false);
  assert.match(await text(p, '#calc-out'), /847,660,528/);
  await p.fill('#calc-n', '14'); await p.fill('#calc-k', '60');
  assert.match(await text(p, '#calc-out'), /17,345,898,649,800[\s\S]*4,144,481,640,000/); // C(60,14) and C(30,7)², checked with Python's math.comb
  // Demo 3: Berry phase π around the conical intersection, 0 when the loop misses it, Ω/2 once Δ opens a gap.
  assert.match(await text(p, '#b-read'), /1\.0000 π/);
  await setRange('#b-cx', 1.2); await setRange('#b-r', 0.5);
  assert.match(await text(p, '#b-read'), /0\.0000 π/);
  await setRange('#b-cx', 0); await setRange('#b-delta', 0.3);
  const ci = await text(p, '#b-read');
  const [num, ana] = [...ci.matchAll(/(-?\d\.\d{4}) π/g)].map((m) => Math.abs(Number(m[1])));
  assert.ok(Math.abs(num - ana) < 1e-3 && num < 1, `numerical vs analytic Berry phase: ${ci}`);
  // Demo 1: one localization picks a packet when the peaks are far apart compared with r_C.
  await p.click('#g-hit');
  const left = Number((await text(p, '#g-read')).match(/(\d\.\d{3})/)[1]);
  assert.ok(left < 0.01 || left > 0.99, `left-packet probability after a hit: ${left}`);
  // Demo 2: ammonia oscillates with a 42 ps period; strong decoherence freezes it.
  assert.match(await text(p, '#c-read'), /42 ps/);
  await setRange('#c-env', 13);
  assert.match(await text(p, '#c-read'), /过阻尼/);
  // Theory explorer and library filters.
  await p.click('.fs-chip[data-kind=modification]');
  assert.equal(await p.locator('.fs-theory').count(), 3);
  assert.equal(await p.locator('.fs-ref').count(), 36);
  await p.selectOption('#fs-lib-status', 'hypothesis');
  assert.equal(await p.locator('.fs-ref').count(), 4); // GRW 1986, Pearle 1989, GPR 1990, Smirne & Bassi 2015
  assert.match(await p.locator('.fs-ref').first().locator('a[href^="https://doi.org/"]').getAttribute('href'), /^https:\/\/doi\.org\/10\./);
  await finish(p);
  // English: content comes from the English half of the data, interface text from the dictionary.
  const e = await open();
  await go(e, '/fundamental-science/index.html?lang=en');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#fs-h1'), /Advancing Fundamental Science/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math') && n.parentElement.checkVisibility()) out.push(n.nodeValue.trim()); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('math foundations: sub-module page, relations map, subject reader, self-check progress, library filters, English', async () => {
  const p = await open();
  await go(p, '/fundamental-science/index.html');
  await p.click('.fs-module');
  await p.waitForURL(/fundamental-science\/math\/index\.html/);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=fundamental]', 'aria-current'), 'page', 'nav marks the parent section');
  assert.equal(await p.locator('.fm-tier').count(), 3);
  assert.equal(await p.locator('#fm-graph .fm-node').count(), 12, '10 subjects + 2 goals');
  assert.equal(await p.locator('#fm-graph .fm-edge').count(), 25);
  // Clicking a node lists its links and highlights only its edges: functional analysis has la, mt in and oa, var, na, qm out.
  await p.click('#fm-graph .fm-node[data-id=fa]');
  assert.match(await text(p, '#fm-map-panel'), /泛函分析与谱理论[\s\S]*建立在这些之上[\s\S]*通向/);
  assert.equal(await p.locator('#fm-graph .fm-edge.on').count(), 6);
  // Reader: one panel at a time, MathML formulas, books with DOIs, the hash opens a subject.
  assert.equal(await p.locator('.fm-panel:not([hidden])').count(), 1);
  await p.click('.fm-side-b[data-sub=dg]');
  assert.ok(await p.isVisible('#m-dg'));
  assert.ok(await p.locator('#m-dg math').count() >= 3, 'MathML formulas render');
  assert.equal(await p.locator('#m-dg .fm-book a[href="https://doi.org/10.1098/rspa.1984.0023"]').count(), 1, 'Berry 1984 with its DOI');
  await go(p, '/fundamental-science/math/index.html#m-tn');
  assert.ok(await p.isVisible('#m-tn'));
  // Self-check ticks drive the suggestion and survive a reload.
  assert.match(await text(p, '#fm-start-box'), /线性代数/);
  await p.click('.fm-side-b[data-sub=la]');
  for (const box of await p.$$('#m-la input[data-check]')) await box.check();
  assert.match(await text(p, '#fm-start-box'), /数值分析/, 'next on the chemistry track after linear algebra');
  await p.reload();
  assert.equal(JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-fm-progress'))).length, 4);
  await p.click('#fm-reset');
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-fm-progress')), '[]');
  // Library filters.
  await p.selectOption('#fm-f-sub', 'tn');
  assert.match(await text(p, '#fm-lib-count'), /共 9 本书与论文、3 门视频课/);
  await p.selectOption('#fm-f-sub', ''); await p.check('#fm-f-free');
  assert.ok(await p.locator('#fm-lib .fm-book').count() >= 8, 'free books listed');
  assert.equal(await p.locator('#fm-lib .fm-book:not(:has(.fm-free))').count(), 0, 'only free books');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  await finish(p);
  // English: everything except original Chinese book and video titles is English.
  const e = await open();
  await go(e, '/fundamental-science/math/index.html?lang=en');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#fm-h1'), /Mathematical Foundations & Exploration/);
  assert.equal(await e.title(), 'Mathematical Foundations & Exploration · MolAstria');
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,.fm-cite[lang="zh-CN"],.fm-cite [lang="zh-CN"],.fm-au') && n.parentElement.checkVisibility()) out.push(n.nodeValue.trim()); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('realms of physics: nav entry, graph selects from the hash, panel, filters, local graph, cube, English', async () => {
  const p = await open({ viewport: { width: 1440, height: 1000 } });
  await go(p, '/physics-realms/index.html#n-gr');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=realms]', 'aria-current'), 'page', 'nav entry marks the section');
  assert.equal(await p.locator('#pr-graph .pr-node').count(), await p.evaluate(() => window.MOLASTRIA_REALMS.theories.length + window.MOLASTRIA_REALMS.problems.length));
  assert.match(await text(p, '#pr-panel'), /广义相对论/);
  assert.match(await text(p, '#pr-panel'), /疆界：在这里失效/);
  assert.match(await text(p, '#pr-panel'), /水星近日点进动/, 'lists what it explains');
  // A chip in the panel moves the selection and the address.
  await p.click('#pr-panel [data-go="p-mercury"]');
  assert.match(p.url(), /#n-p-mercury$/);
  assert.match(await text(p, '#pr-panel'), /牛顿万有引力/);
  // Clicking a node on the canvas selects it.
  await p.keyboard.press('Escape');
  await p.evaluate(() => document.querySelector('#pr-graph-wrap').scrollIntoView({ block: 'center', behavior: 'instant' }));
  await p.click('#pr-zoom [data-z=fit]'); await p.waitForTimeout(600);
  const qm = p.locator('#pr-graph .pr-node[data-id=qm]');
  const { box, coversDot } = await qm.evaluate(node => {
    // Read both circles in the same frame. A hover/focus stroke is not the node's fill radius.
    const hit = node.querySelector('circle.pr-hit'), dot = node.querySelector('circle:not(.pr-hit)');
    const centerDistance = Math.hypot(hit.cx.baseVal.value - dot.cx.baseVal.value, hit.cy.baseVal.value - dot.cy.baseVal.value);
    return { box: hit.getBoundingClientRect().toJSON(), coversDot: hit.r.baseVal.value >= dot.r.baseVal.value + centerDistance };
  });
  assert.ok(box.width >= 24 && box.height >= 24, 'the transparent target is at least 24 CSS pixels after fit');
  assert.ok(coversDot, 'the hit area covers the visible dot');
  await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  assert.equal(await p.evaluate(() => window.__realms.picked()), 'qm');
  // Local graph keeps only qm and its neighbours; a branch filter hides a whole branch.
  await p.check('#pr-local');
  const n = await p.evaluate(() => window.__realms.nodes());
  assert.ok(n > 5 && n < 40, `local graph shows ${n} nodes`);
  await p.uncheck('#pr-local');
  const all = await p.evaluate(() => window.__realms.nodes());
  await p.click('.pr-bchip[data-b=cosmo]');
  assert.ok(await p.evaluate(() => window.__realms.nodes()) < all, 'branch filter hides nodes');
  await p.click('.pr-bchip[data-b=cosmo]');
  // Search: Enter picks the first match.
  await p.fill('#pr-q', 'GPS'); await p.press('#pr-q', 'Enter');
  assert.equal(await p.evaluate(() => window.__realms.picked()), 'p-gps');
  // The cube points into the graph.
  await p.click('.pr-cube-v[data-i="4"]');
  await p.click('#pr-cube-info [data-go]');
  assert.equal(await p.evaluate(() => window.__realms.picked()), 'gr');
  assert.ok(await p.locator('#pr-bounds-list .pr-bound').count() >= 40, 'one boundary card per theory');
  assert.ok(await p.locator('#pr-open-list .pr-oq').count() >= 10, 'open problems listed');
  await p.evaluate(() => localStorage.removeItem('molastria-realms-view'));
  await finish(p);
  const e = await open({ viewport: { width: 390, height: 844 } });
  await go(e, '/physics-realms/index.html?lang=en#n-qm');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.equal(await e.title(), 'Realms of Physics · MolAstria');
  assert.match(await text(e, '#pr-panel'), /Where it works/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,noscript')) out.push(n.nodeValue.trim()); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll on a phone');
  await finish(e);
});

check('quantum carnival: the hub links its live pavilions, the physics page computes its demos, opens chapters and is English in English', async () => {
  const h = await open();
  await go(h, '/quantum/index.html');
  await ensureMega(h);
  assert.equal(await h.getAttribute('.cr-mega a[data-id=quantum]', 'aria-current'), 'page', 'nav marks the carnival');
  assert.equal(await h.locator('#qc-hall-grid .qc-hall').count(), 4, 'four pavilions');
  await h.click('#qc-hall-grid a[href="physics/index.html"]');
  await h.waitForSelector('#qp-panels .fm-panel');
  assert.match(h.url(), /\/quantum\/physics\/index\.html$/);
  await ensureMega(h);
  assert.equal(await h.getAttribute('.cr-mega a[data-id=quantum]', 'aria-current'), 'page', 'nav still marks the carnival');
  assert.match(await text(h, '#qp-crumbs'), /量子嘉年华/);
  await finish(h);
  const p = await open();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await go(p, '/quantum/physics/index.html');
  assert.equal(await p.locator('#qp-act-grid .fm-tier').count(), 3, 'three acts');
  assert.equal(await p.locator('#qp-time-list li').count(), 21, 'timeline');
  // Demo 1: the harmonic oscillator ground state matches ħω/2.
  await p.fill('#d1-p', '38'); // ω = 0.4 + 1.6 × 0.38 = 1.008
  assert.match(await text(p, '#d1-read'), /0\.50[34]\d*\s*\((解析|exact) 0\.504\)/);
  await p.selectOption('#d1-kind', 'double');
  assert.match(await text(p, '#d1-read'), /隧穿劈裂/);
  // Demo 2: a deuteron tunnels far less than an electron, and the packet run moves weight past the barrier.
  const T = async () => Number((await text(p, '#d2-read .fs-big')).replace(/\s*×\s*10/, 'e').replace(/[⁻⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => '-0123456789'['⁻⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c)]));
  const te = await T(); await p.selectOption('#d2-m', 'd'); assert.ok(await T() < te * 1e-3, 'deuteron ≪ electron');
  await p.selectOption('#d2-m', 'e'); await p.click('#d2-go');
  await p.locator('#d2-packet').scrollIntoViewIfNeeded(); // the packet only moves while its canvas is on screen
  await p.waitForFunction(() => /已穿过势垒的概率：0\.[1-9]/.test(document.querySelector('#d2-pcap').textContent), null, { timeout: 15000 });
  // Demo 3: 0°, 90°, 0° lets a quarter through; demo 4: the optimal angles give 2√2.
  assert.match(await text(p, '#d3-read'), /穿过全部三台\s*0\.25/);
  await p.click('#d3-go'); assert.match(await text(p, '#d3-chain'), /1000/);
  await p.fill('#d4-b', '10'); assert.doesNotMatch(await text(p, '#d4-read'), /-2\.828/);
  await p.click('#d4-best'); assert.match(await text(p, '#d4-read'), /量子力学的 S\s*-2\.828/);
  await p.click('#d4-go'); assert.match(await text(p, '#d4-read'), /模拟实验的 S\s*-2\.[6-9]\d*\s*±/);
  // Reader: one panel at a time, MathML, the hash opens a chapter, ticks are remembered.
  assert.equal(await p.locator('.fm-panel:not([hidden])').count(), 1);
  await p.click('.fm-side-b[data-sub=ent]');
  assert.ok(await p.isVisible('#c-ent'));
  assert.ok(await p.locator('#c-ent math').count() >= 3, 'MathML formulas render');
  assert.equal(await p.locator('#c-ent a[href="https://doi.org/10.1103/PhysRev.47.777"]').count(), 1, 'EPR with its DOI');
  await go(p, '/quantum/physics/index.html#c-cond');
  assert.ok(await p.isVisible('#c-cond'));
  await p.click('.fm-side-b[data-sub=birth]');
  for (const box of await p.$$('#c-birth input[data-check]')) await box.check();
  assert.match(await text(p, '#qp-start-box'), /薛定谔方程/, 'next chapter suggested');
  await p.reload();
  assert.equal(JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-qp-progress'))).length, 4);
  // Library filters.
  await p.selectOption('#qp-f-type', 'paper');
  assert.match(await text(p, '#qp-lib-count'), /共 36 篇论文、0 本教材与讲义、0 门课程/);
  await p.selectOption('#qp-f-type', ''); await p.check('#qp-f-free');
  assert.equal(await p.locator('#qp-lib .fm-book:not(:has(.fm-free))').count(), 0, 'only free books');
  assert.deepEqual(errs, []);
  await finish(p);
  const e = await open();
  await go(e, '/quantum/physics/index.html?lang=en');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.equal(await e.title(), 'Quantum Physics · Quantum Carnival · MolAstria');
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,.fm-cite[lang="zh-CN"],.fm-cite [lang="zh-CN"],.fm-au,.fm-video .fm-title') && n.parentElement.checkVisibility()) out.push(n.nodeValue.trim()); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
  for (const path of ['/quantum/index.html', '/quantum/physics/index.html']) {
    const m = await open({ viewport: { width: 390, height: 844 } });
    await go(m, path);
    assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at phone width: ${path}`);
    await finish(m);
  }
});

check('quantum algorithms: ledger, map, circuit simulator, four demos, Shor calculator, reader, progress, library and English', async () => {
  const p = await open({ viewport: { width: 1360, height: 900 } });
  await go(p, '/quantum/algorithms/index.html');
  assert.match(await text(p, '#qa-crumbs'), /量子嘉年华/);
  assert.equal(await p.locator('#qa-ledger-table tbody tr').count(), 14);
  await p.click('#qa-ledger-filter [data-ev=heuristic]');
  assert.equal(await p.locator('#qa-ledger-table tbody tr').count(), 3, 'VQE, QAOA and mitigation are heuristic');
  await p.click('#qa-graph .fm-node[data-id=qpe]');
  assert.match(await text(p, '#qa-map-panel'), /相位估计/);
  assert.equal(await p.locator('#qa-graph .fm-edge.on').count(), 4);
  // Circuit simulator: GHZ gives |000⟩ and |111⟩ at 50 % each; the circuit survives a reload.
  await p.selectOption('#c-preset', 'ghz');
  assert.equal(await p.locator('#c-bars .qa-bar').count(), 8);
  assert.equal(await p.locator('#c-bars .qa-bar:not([data-zero])').count(), 2);
  assert.match(await text(p, '#c-bars'), /\|111⟩[\s\S]*50\.0%/);
  await p.click('#c-sample');
  assert.equal(await p.locator('#c-bars .qa-track b').count(), 8);
  await p.click('.qa-pal[data-g=X]'); await p.click('.qa-cell[data-q="2"][data-c="5"]');
  assert.match(await text(p, '#c-read'), /\|110⟩|\|001⟩/);
  await p.reload();
  assert.equal(await p.locator('#c-bars .qa-bar').count(), 8, 'circuit kept in localStorage');
  await p.click('#c-clear');
  // Grover: the best k for N = 256, M = 1 is 12.
  await p.fill('#g-qubits', '8'); await p.click('#g-best');
  assert.equal(await p.inputValue('#g-k'), '12');
  assert.match(await text(p, '#g-read'), /99\.99%/);
  for (const id of ['g-canvas', 'p-canvas', 't-canvas', 'v-canvas']) assert.ok(await p.evaluate((i) => document.getElementById(i).width > 300, id), `${id} drawn`);
  assert.match(await text(p, '#v-read'), /-1\.56/);
  // Reader: the hash opens a panel; the Shor calculator factors 21.
  await go(p, '/quantum/algorithms/index.html#a-shor');
  assert.ok(await p.isVisible('#a-shor'));
  assert.equal(await p.locator('#qa-panels .fm-panel:not([hidden])').count(), 1);
  assert.match(await text(p, '#a-shor [data-shor-out]'), /21 = 3 × 7/);
  await p.fill('#a-shor [data-shor-n]', '35'); await p.fill('#a-shor [data-shor-a]', '2'); await p.click('#a-shor [data-shor-go]');
  assert.match(await text(p, '#a-shor [data-shor-out]'), /35 = (5 × 7|7 × 5)/);
  assert.ok(await p.locator('#a-shor math').count() >= 2, 'MathML formulas render');
  // A demo button loads its preset into the simulator.
  await p.click('.fm-side-b[data-sub=query]');
  await p.click('#a-query a[data-demo=circuit]');
  assert.equal(await p.locator('#c-grid .qa-q').count(), 3, 'Deutsch–Jozsa preset loaded');
  // Self-checks are stored and can be cleared.
  await p.click('.fm-side-b[data-sub=mapping]');
  for (const box of await p.$$('#a-mapping input[data-check]')) await box.check();
  assert.ok(JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-qa-progress'))).length >= 3);
  await p.click('#qa-reset');
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-qa-progress')), '[]');
  // Library.
  assert.equal(await p.locator('#qa-lib .fs-ref').count(), pageData('quantum/algorithms/qa-data.js').MOLASTRIA_QA.refs.length);
  await p.selectOption('#qa-f-kind', 'estimate');
  assert.ok(await p.locator('#qa-lib .fs-ref').count() >= 4);
  assert.equal(await p.locator('#qa-lib .fm-video').count(), 0);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  await finish(p);
  const e = await open();
  await e.route('**/i18n/en*.js', (route) => route.abort());
  await go(e, '/quantum/algorithms/index.html?lang=en');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  assert.equal(await e.title(), 'Quantum Algorithms · MolAstria');
  assert.match(await text(e, '#qa-crumbs'), /Quantum Carnival/);
  assert.equal(await e.locator('#qa-ledger-table tbody tr').count(), 14, 'English ledger renders without the site dictionary');
  const skip = e.locator('.cr-skip[href="#qa-lab"]');
  assert.equal(await skip.textContent(), 'Skip to the interactive lab');
  await skip.press('Enter');
  assert.equal(await e.evaluate(() => document.activeElement.id), 'qa-lab');
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,[lang="zh-CN"],.fm-au') && n.parentElement.checkVisibility()) out.push(n.nodeValue.trim()); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

// A stand-in DeepSeek for the Study Desk: reads the TASK: marker learn-core puts on the first line of each system
// message and answers with fixed JSON (the non-streaming shape ChemAI.chat accepts).
function studyDeskAI() {
  let teach = 0, practice = 0;
  const calls = [];
  const P1 = '一个能量子的大小等于 hν。', P2 = '高频模式在 hν ≫ kT 时被冻结。', P3 = '量子化消除了紫外灾难。';
  const reply = (task, user) => {
    calls.push(task);
    switch (task) {
      case 'probe': return { goalRestated: '说清楚能量为什么是量子化的', questions: [
        { id: 'q1', kind: 'choice', prompt: '黑体辐射在紫外区的经典预言是什么？<b>粗体</b>', options: ['发散', '趋于零', '常数'], answer: 0 },
        { id: 'q2', kind: 'choice', prompt: '光子能量和频率的关系？', options: ['E ∝ 1/ν', 'E ∝ ν²', 'E = hν'], answer: 2 },
        { id: 'q3', kind: 'short', prompt: '为什么光电效应有截止频率？', answer: 'hν 要大于逸出功' },
      ] };
      case 'plan': return { goalId: 'n3', startNote: '你熟悉经典图像，从能量子开始。', nodes: [
        { id: 'n1', label: '经典波动图像', deps: [], status: 'held' },
        { id: 'n2', label: '能量子 E = hν', deps: ['n1'], status: 'todo' },
        { id: 'n3', label: '为什么能量量子化', deps: ['n2'], status: 'todo' },
      ], grades: [{ id: 'q3', correct: true, feedback: '对' }] };
      case 'teach':
        teach++;
        if (teach === 1) return { step: { node: 'n2', kind: 'teach', predict: '频率翻倍，能量子怎么变？', explain: '普朗克假设振子的能量只能是 **hν** 的整数倍 [1]。<script>alert(1)</script> [9]', diagram: { nodes: [{ id: 'a', label: 'ν' }, { id: 'b', label: 'E = hν' }], edges: [{ from: 'a', to: 'b', label: '×h' }] }, demo: (/DEMOS \(on-site, use the id\):\n([\w-]+)/.exec(user) || [])[1] || 'none', refs: [1], check: { kind: 'choice', prompt: '频率加倍时，一个能量子的大小？', options: ['减半', '加倍', '不变'], answer: 1 }, props: [P1] } };
        if (teach === 2) return { grade: { correct: false, feedback: '方向反了。', misconception: '把频率和波长弄混了' }, step: { node: 'n2', kind: 'repair', explain: '换个角度：E = hν，ν 在分子上。', check: { kind: 'choice', prompt: 'ν 变成 3 倍，E 变成？', options: ['3 倍', '1/3', '不变'], answer: 0 } } };
        if (teach === 3) return { grade: { correct: true, feedback: '对。' }, nodeDone: true, step: { node: 'n3', kind: 'teach', explain: '把能量子放回黑体：高频模式激发不起来。', check: { kind: 'short', prompt: '为什么紫外发散消失了？', answer: 'hν ≫ kT' }, props: [P2] } };
        // The goal is done; a step sent anyway (as the prompt's example shape suggests) must not keep the session going.
        return { grade: { correct: true, feedback: '很好。' }, nodeDone: true, step: { node: 'n3', kind: 'teach', explain: '多余的一步。', check: { kind: 'choice', prompt: '多余？', options: ['是', '否'], answer: 0 } } };
      case 'summary': return { goalSentence: '能量只能一份一份地交换，每份 hν，所以高频模式冻结。', props: [P1, P2, P3], chains: [{ premises: [P1, P2], conclusion: P3 }] };
      case 'practice':
        practice++;
        return { topic: `能量子 ${practice}`, problem: `绿光和红光，哪个的光子能量大？（第 ${practice} 题）`, kind: 'choice', options: ['红光', '一样', '绿光'], answer: 2, hints: ['想想频率', 'E = hν', '绿光频率更高'], solution: '绿光频率更高，所以 E 更大。' };
      case 'practiceGrade': return { correct: true, feedback: '对。' };
      case 'photo': return { transcript: '[photo 1]\n题 3：氢原子 n = 2 能级的能量是多少？\n[figure] 能级图，n = 1 到 4', goal: '弄懂氢原子的能级公式' };
      default: return {};
    }
  };
  const route = async (r) => {
    const body = JSON.parse(r.request().postData());
    const task = /^TASK: (\w+)/.exec(body.messages[0].content)?.[1];
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ model: 'deepseek-v4-flash', choices: [{ message: { content: JSON.stringify(reply(task, body.messages.at(-1).content)) } }], usage: { prompt_tokens: 100, completion_tokens: 23, total_tokens: 123 } }) });
  };
  return { route, calls };
}
const studyKey = () => { try { localStorage.setItem('chemhub-ai', JSON.stringify({ provider: 'deepseek', remember: true, keys: { deepseek: 'sk-test' } })); } catch {} };

// A small red-and-blue PNG, made in the page so no binary file sits in the repo.
const pngIn = (p) => p.evaluate(() => { const c = document.createElement('canvas'); c.width = 64; c.height = 40; const g = c.getContext('2d'); g.fillStyle = '#c33'; g.fillRect(0, 0, 32, 40); g.fillStyle = '#36c'; g.fillRect(32, 0, 32, 40); return c.toDataURL('image/png').split(',')[1]; });
const pastePng = (p, selector, b64) => p.evaluate(([sel, b]) => {
  const bytes = Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0));
  const dt = new DataTransfer();
  dt.items.add(new File([bytes], 'screenshot.png', { type: 'image/png' }));
  document.querySelector(sel).dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
}, [selector, b64]);

check('photos: the AI panel takes pasted and picked photos (text still works), the Study Desk reads them into editable text', async () => {
  const p = await open({ init: studyKey, reducedMotion: 'reduce' });
  const bodies = [];
  await p.route('https://api.deepseek.com/**', async (r) => {
    const body = JSON.parse(r.request().postData());
    bodies.push(body);
    if (/^TASK: /.test(body.messages[0].content)) return studyDeskAI().route(r);
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ model: body.model, choices: [{ message: { content: '图里左边红色、右边蓝色。' } }], usage: { prompt_tokens: 300, completion_tokens: 12 } }) });
  });
  await go(p, '/index.html');
  const b64 = await pngIn(p);
  await p.evaluate(() => window.ChemHub.loadAI().then((ai) => ai.openDrawer({ mode: 'free' })));
  await p.waitForSelector('.cai-drawer[data-open=true]');
  // A streaming reply already has a body while the form is still busy.
  // Verify completion and the response text before submitting the next turn.
  const replied = count => p.waitForFunction(n => {
    const messages = document.querySelectorAll('.cai-msg.bot .cai-body');
    return messages.length === n && document.querySelector('.cai-drawer [data-act=stop]')?.hidden &&
      messages[n - 1].textContent.includes('图里左边红色、右边蓝色。');
  }, count);
  // Plain text first, exactly as before.
  await p.fill('#cai-input', '什么是 DFT？');
  await p.press('#cai-input', 'Enter');
  await replied(1);
  assert.equal(typeof bodies.at(-1).messages.at(-1).content, 'string', 'text only stays a plain string');
  // One photo from the picture button, one pasted; then a question.
  await p.setInputFiles('.cai-drawer [data-attach]', { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') });
  await p.waitForSelector('.cai-tray .cai-thumb img');
  await pastePng(p, '#cai-input', b64);
  await p.waitForFunction(() => document.querySelectorAll('.cai-tray .cai-thumb img').length === 2);
  await p.fill('#cai-input', '这张图是什么颜色？');
  await p.press('#cai-input', 'Enter');
  await p.waitForFunction(() => document.querySelectorAll('.cai-msg.user .cai-pics img').length === 2);
  await replied(2);
  let last = bodies.at(-1).messages.at(-1).content;
  assert.ok(Array.isArray(last), 'photos go as content parts');
  assert.equal(last[0].text, '这张图是什么颜色？');
  assert.deepEqual(last.slice(1).map((x) => x.image_url.url.slice(0, 23)), ['data:image/jpeg;base64,', 'data:image/jpeg;base64,']);
  assert.equal(bodies.at(-1).model, 'deepseek-flash');
  assert.equal(await p.locator('.cai-tray').isHidden(), true, 'tray empties after sending');
  // A follow-up in words: earlier photos are not sent again, the model is told they were there.
  await p.fill('#cai-input', '那蓝色是什么意思？');
  await p.press('#cai-input', 'Enter');
  await replied(3);
  const msgs = bodies.at(-1).messages;
  assert.equal(typeof msgs.at(-1).content, 'string');
  assert.ok(msgs.some((m) => typeof m.content === 'string' && /附了 2 张图/.test(m.content)), 'earlier photos noted in words');
  assert.ok(!JSON.stringify(msgs).includes('image_url'), 'no image resent');
  // V4 Pro does not read images: a photo question goes to Flash instead.
  await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('chemhub-ai')); s.models = { deepseek: 'deepseek-v4-pro' }; localStorage.setItem('chemhub-ai', JSON.stringify(s)); document.dispatchEvent(new Event('chemhub:ai-config')); });
  await pastePng(p, '#cai-input', b64);
  await p.waitForSelector('.cai-tray-note');
  assert.match(await text(p, '.cai-tray-note'), /deepseek-flash/);
  await p.press('#cai-input', 'Enter'); // a photo with no words gets a default question
  await replied(4);
  assert.equal(bodies.at(-1).model, 'deepseek-flash');
  assert.match(bodies.at(-1).messages.at(-1).content[0].text, /请看这张图/);
  // Study Desk: paste a photo into the goal; the AI reads it, fills the empty goal, and the text can be edited.
  await go(p, '/learn/index.html#learn');
  await p.waitForSelector('#ln-goal');
  await pastePng(p, '#ln-goal', b64);
  await p.waitForSelector('.ln-photo-text textarea', { state: 'attached' });
  assert.equal(await p.inputValue('#ln-goal'), '弄懂氢原子的能级公式', 'goal suggested from the photo');
  assert.equal(await p.locator('.ln-photo .ln-thumbs img').count(), 1);
  const read = bodies.at(-1);
  assert.equal(read.model, 'deepseek-flash');
  assert.match(read.messages[0].content, /^TASK: photo/);
  assert.equal(read.messages[1].content.filter((x) => x.type === 'image_url').length, 1);
  await p.click('.ln-photo-text summary');
  await p.fill('.ln-photo-text textarea', '题 3：氢原子 n = 2 能级的能量（我改过）');
  await p.click('[data-act=new]');
  await p.waitForSelector('.ln-q');
  const probe = bodies.find((b) => /^TASK: probe/.test(b.messages[0].content));
  assert.equal(typeof probe.messages[1].content, 'string', 'the probe gets text, not the photo');
  assert.match(probe.messages[1].content, /我改过/, 'the edited transcript goes with the session');
  assert.ok(!JSON.stringify(probe).includes('image_url'));
  assert.ok(!(await p.evaluate(() => localStorage.getItem('molastria-learn'))).includes('data:image'), 'photos are not stored');
  await finish(p);
});

// Files and voice. pdf.js comes from jsDelivr on the site; here it is served from tools/e2e/node_modules.
const pdfjsLocal = (ctx) => ctx.route(/^https:\/\/cdn\.jsdelivr\.net\/npm\/pdfjs-dist@[\d.]+\/build\/(pdf(?:\.worker)?\.min\.mjs)$/, (r) => r.fulfill({
  contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' },
  body: readFileSync(new URL(`./node_modules/pdfjs-dist/build/${/build\/(.+)$/.exec(r.request().url())[1]}`, import.meta.url))
}));
const aiFixture = (n) => readFileSync(join(ROOT, 'tools/ai-fixtures', n));
// A stand-in for the browser's speech recognizer: says the words in window.__say, a partial result first, then final.
function fakeSpeech() {
  try { localStorage.setItem('chemhub-ai', JSON.stringify({ provider: 'deepseek', remember: true, keys: { deepseek: 'sk-test' } })); } catch {}
  window.__speech = [];
  class FakeRecognition {
    start() {
      window.__speech.push({ lang: this.lang, continuous: this.continuous, interim: this.interimResults });
      const words = window.__say || '你好';
      const res = (text, isFinal) => { const r = [{ transcript: text }]; r.isFinal = isFinal; return r; };
      setTimeout(() => this.onresult?.({ resultIndex: 0, results: [res(words.slice(0, 2), false)] }), 30);
      setTimeout(() => this.onresult?.({ resultIndex: 0, results: [res(words, true)] }), 80);
      this.timer = setTimeout(() => this.onend?.(), 2000);
    }
    stop() { clearTimeout(this.timer); setTimeout(() => this.onend?.(), 10); }
    abort() { this.stop(); }
  }
  window.webkitSpeechRecognition = FakeRecognition;
  delete window.SpeechRecognition;
}

check('files and voice: the AI panel reads PDF, Word, Excel, PowerPoint and chemistry files into the question, dictation types at the caret; the Study Desk takes the same', async () => {
  const p = await open({ init: fakeSpeech, reducedMotion: 'reduce' });
  await pdfjsLocal(p.context());
  const bodies = [];
  await p.route('https://api.deepseek.com/**', async (r) => {
    const body = JSON.parse(r.request().postData());
    bodies.push(body);
    if (/^TASK: /.test(body.messages[0].content)) return studyDeskAI().route(r);
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ model: body.model, choices: [{ message: { content: '读完了。' } }], usage: { prompt_tokens: 900, completion_tokens: 4 } }) });
  });
  await go(p, '/index.html');
  await p.evaluate(() => window.ChemHub.loadAI().then((ai) => ai.openDrawer({ mode: 'free' })));
  await p.waitForSelector('.cai-drawer[data-open=true]');
  assert.match(await p.$eval('.cai-drawer [data-attach]', (e) => e.accept), /\.pdf,.*\.docx.*\.xyz/, 'the picker offers documents and structures');
  const xyz = '3\nwater\nO 0.000 0.000 0.117\nH 0.000 0.757 -0.469\nH 0.000 -0.757 -0.469\n';
  await p.setInputFiles('.cai-drawer [data-attach]', [
    { name: 'water.xyz', mimeType: '', buffer: Buffer.from(xyz) },
    { name: 'sample.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: aiFixture('sample.docx') },
    { name: 'sample.pdf', mimeType: 'application/pdf', buffer: aiFixture('sample.pdf') },
    { name: 'sample.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: aiFixture('sample.xlsx') }
  ]);
  await p.waitForFunction(() => document.querySelectorAll('.cai-tray .cai-doc').length === 4 && !document.querySelector('.cai-tray .cai-busy'), null, { timeout: 30000 });
  assert.match(await text(p, '.cai-tray'), /water\.xyz[\s\S]*XYZ 坐标[\s\S]*sample\.pdf[\s\S]*PDF[\s\S]*共 1 页/);
  // remove one, then ask
  await p.click('.cai-doc:nth-child(4) [data-act=undoc]');
  await p.waitForFunction(() => document.querySelectorAll('.cai-tray .cai-doc').length === 3);
  await p.fill('#cai-input', '这几个文件说的是同一个分子吗？');
  await p.press('#cai-input', 'Enter');
  await p.waitForFunction(() => document.querySelectorAll('.cai-msg.user .cai-files > span').length === 3);
  await p.waitForFunction(() => document.querySelectorAll('.cai-msg.bot .cai-body').length === 1 && !document.querySelector('.cai-msg.bot').textContent.includes('生成中'));
  let sent = bodies.at(-1).messages.at(-1).content;
  assert.equal(typeof sent, 'string', 'documents go as text');
  assert.ok(sent.startsWith('这几个文件说的是同一个分子吗？\n\n下面是提问者附上的 3 个文件'), sent.slice(0, 80));
  assert.match(sent, /【附件：water\.xyz（XYZ 坐标，\d+ 字）】\n```\n3\nwater\nO 0\.000/);
  assert.match(sent, /【附件：sample\.docx（Word，[^】]+）】[\s\S]*O–H 键长 0\.961 Å[\s\S]*104\.5°/);
  assert.match(sent, /【附件：sample\.pdf（PDF，\d+ 字，1 页）】\n```\n\[第 1 页\]\n[\s\S]*水分子的几何优化[\s\S]*-76\.4636/, 'the PDF text layer, Chinese included');
  assert.ok(!sent.includes('sample.xlsx'), 'the removed file is not sent');
  // A follow-up with your own key: the documents go again (the model has no memory); the saved history keeps names only.
  await p.fill('#cai-input', '键角是多少？');
  await p.press('#cai-input', 'Enter');
  await p.waitForFunction((n) => document.querySelectorAll('.cai-msg.bot .cai-body').length === n, 2);
  const follow = bodies.at(-1).messages;
  assert.equal(follow.at(-1).content, '键角是多少？');
  assert.ok(follow.some((m) => m.role === 'user' && /【附件：sample\.docx/.test(m.content)), 'earlier documents sent again');
  const saved = await p.evaluate(() => sessionStorage.getItem('chemhub-ai-history'));
  assert.ok(saved.includes('sample.docx') && !saved.includes('104.5°'), 'history keeps the file names, not their text');
  // A long output: beginning and end go, the middle is left out and said so; a file with no words gets a default question.
  const log = `${'Iteration    Energy (Eh)\n'.repeat(5000)}FINAL SINGLE POINT ENERGY     -76.463600\n****ORCA TERMINATED NORMALLY****\n`;
  await p.setInputFiles('.cai-drawer [data-attach]', { name: 'job.out', mimeType: '', buffer: Buffer.from(log) });
  await p.waitForSelector('.cai-tray .cai-doc');
  assert.match(await text(p, '.cai-tray-note'), /超过一次能发的 100,000 字/);
  await p.press('#cai-input', 'Enter');
  await p.waitForFunction((n) => document.querySelectorAll('.cai-msg.bot .cai-body').length === n, 3);
  sent = bodies.at(-1).messages.at(-1).content;
  assert.match(sent, /^请读一下这个文件/);
  assert.match(sent, /太长，只附了开头和结尾/);
  assert.match(sent, /中间省略约 \d+ 字/);
  assert.match(sent, /FINAL SINGLE POINT ENERGY {5}-76\.463600\n\*\*\*\*ORCA TERMINATED NORMALLY\*\*\*\*\n```$/, 'the end of the output, where the results are, is kept');
  assert.ok(sent.length < 101500);
  assert.match(await p.locator('.cai-msg.user .cai-files').last().textContent(), /job\.out（只发了首尾）/);
  // Things it cannot read say why.
  await p.setInputFiles('.cai-drawer [data-attach]', { name: 'old.doc', mimeType: 'application/msword', buffer: Buffer.from('\xd0\xcf\x11\xe0', 'latin1') });
  await p.waitForFunction(() => /另存为 \.docx/.test(document.querySelector('.cai-tray-note')?.textContent || ''));
  await p.setInputFiles('.cai-drawer [data-attach]', { name: 'blob.bin', mimeType: 'application/octet-stream', buffer: Buffer.from([0, 1, 2, 0, 255, 0]) });
  await p.waitForFunction(() => /不是文本文件/.test(document.querySelector('.cai-tray-note')?.textContent || ''));
  assert.equal(await p.locator('.cai-tray .cai-doc').count(), 0);
  // Voice: words go in at the caret, live, and the button shows it is listening until clicked again.
  await p.fill('#cai-input', '请解释和区别');
  await p.evaluate(() => { window.__say = '密度泛函'; const t = document.querySelector('#cai-input'); t.focus(); t.setSelectionRange(3, 3); });
  await p.click('.cai-drawer [data-act=mic]');
  await p.waitForFunction(() => document.querySelector('#cai-input').value === '请解释密度泛函和区别');
  assert.equal(await p.getAttribute('.cai-drawer [data-act=mic]', 'aria-pressed'), 'true');
  assert.deepEqual(await p.evaluate(() => window.__speech.at(-1)), { lang: 'zh-CN', continuous: true, interim: true });
  await p.click('.cai-drawer [data-act=mic]');
  await p.waitForFunction(() => document.querySelector('.cai-drawer [data-act=mic]').getAttribute('aria-pressed') === 'false');
  assert.equal(await p.inputValue('#cai-input'), '请解释密度泛函和区别');
  // Sending while listening sends what is there and stops listening; late words do not come back into the empty box.
  await p.fill('#cai-input', '');
  await p.click('.cai-drawer [data-act=mic]');
  await p.waitForFunction(() => document.querySelector('#cai-input').value === '密度泛函');
  await p.press('#cai-input', 'Enter');
  await p.waitForFunction((n) => document.querySelectorAll('.cai-msg.bot .cai-body').length === n, 4);
  assert.equal(bodies.at(-1).messages.at(-1).content, '密度泛函');
  await p.waitForTimeout(150);
  assert.equal(await p.inputValue('#cai-input'), '');
  // Study Desk: a Word file in the attachments, the goal said aloud.
  await go(p, '/learn/index.html#learn');
  await p.waitForSelector('#ln-goal');
  await p.evaluate(() => { window.__say = '弄懂水分子的键角'; });
  await p.$eval('.ln-mic[data-target=ln-goal]', (b) => b.click()); // (a click at the very top would land on the sticky header)
  await p.waitForFunction(() => document.querySelector('#ln-goal').value === '弄懂水分子的键角');
  await p.$eval('.ln-mic[data-target=ln-goal]', (b) => b.click()); // (a click at the very top would land on the sticky header)
  await p.setInputFiles('#ln-files', { name: 'sample.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: aiFixture('sample.docx') });
  await p.waitForFunction(() => /sample\.docx/.test(document.querySelector('.ln-file-list')?.textContent || ''));
  await p.click('[data-act=new]');
  await p.waitForSelector('.ln-q');
  const probe = bodies.find((b) => /^TASK: probe/.test(b.messages[0].content));
  assert.match(probe.messages[1].content, /弄懂水分子的键角/);
  assert.match(probe.messages[1].content, /104\.5°/, 'the Word text goes with the session');
  await finish(p);
  // Without a recognizer (Firefox, the desktop app) the button explains the system's own dictation.
  const q = await open({ init: () => { delete window.webkitSpeechRecognition; delete window.SpeechRecognition; }, reducedMotion: 'reduce' });
  await go(q, '/index.html');
  await q.evaluate(() => window.ChemHub.loadAI().then((ai) => ai.openDrawer({ mode: 'free' })));
  await q.waitForSelector('.cai-drawer[data-open=true]');
  await q.click('.cai-drawer [data-act=mic]');
  await q.waitForFunction(() => /语音输入|听写|麦克风/.test(document.querySelector('.cai-tray-note')?.textContent || ''));
  assert.equal(await q.getAttribute('.cai-drawer [data-act=mic]', 'aria-pressed'), 'false');
  await finish(q);
});

check('study desk: probe, plan, one step with a check and a repair, practice, knowledge graph, export', async () => {
  const p = await open({ init: studyKey, reducedMotion: 'reduce' });
  const ai = studyDeskAI();
  await p.route('https://api.deepseek.com/**', ai.route);
  // The chapter link on the quantum physics page opens the Study Desk with that chapter as grounding.
  await go(p, '/quantum/physics/index.html#c-birth');
  assert.equal(await p.getAttribute('#c-birth a[href$="learn/index.html#goal=qp:birth"]', 'href'), '../../learn/index.html#goal=qp:birth');
  await p.click('#c-birth a[href$="#goal=qp:birth"]');
  await p.waitForFunction(() => document.querySelector('#ln-goal')?.value.length > 0);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=learn]', 'aria-current'), 'page', 'nav marks the Study Desk');
  assert.equal(await p.locator('.ln-chip-src').count(), 1, 'chapter chosen as grounding');
  // Probe: three questions, the model's HTML is shown as text, confidence is required.
  await p.click('[data-act=new]');
  await p.waitForSelector('.ln-q');
  const qs = p.locator('.ln-q');
  assert.equal(await qs.count(), 3);
  assert.equal(await p.locator('.ln-q b').count(), 0, 'no model HTML');
  await qs.nth(0).locator('.ln-opt').nth(0).click(); await qs.nth(0).locator('.ln-seg label').nth(0).click();
  await qs.nth(1).locator('.ln-opt').nth(0).click();
  await p.click('[data-act=probe-submit]');
  assert.ok((await qs.nth(1).locator('.ln-hint-msg').textContent()).length > 0, 'asks how sure');
  await qs.nth(1).locator('.ln-seg label').nth(0).click();
  await qs.nth(2).locator('textarea').first().fill('光子能量要大于逸出功');
  await qs.nth(2).locator('.ln-seg label').nth(2).click();
  await p.click('[data-act=probe-submit]');
  // Plan: three nodes, the held one marked, a note on calibration (one answer was wrong while "sure").
  await p.waitForSelector('.ln-plan .lg-pnode');
  assert.equal(await p.locator('.lg-pnode').count(), 3);
  assert.ok(await p.locator('.ln-calib').count() >= 1, 'calibration note');
  // Teach: predict first, explanation without the script tag or the invented [9], a diagram and a demo card.
  await p.click('[data-act=teach-start]');
  await p.waitForSelector('.ln-step .ln-predict');
  await p.fill('.ln-predict textarea', '变大');
  await p.click('[data-act=reveal]:not([data-skip])');
  await p.waitForSelector('.ln-step .ln-prose');
  const prose = await p.locator('.ln-step .ln-prose').first().innerHTML();
  assert.doesNotMatch(prose, /<script|\[9\]/);
  assert.ok(await p.locator('.ln-step svg').count() >= 1, 'diagram drawn');
  assert.equal(await p.locator('.ln-step .ln-demo').count(), 1, 'demo card');
  // A wrong answer brings a repair step on the same point.
  const s1 = p.locator('.ln-step').nth(0);
  await s1.locator('.ln-opt').nth(0).click(); await s1.locator('.ln-seg label').nth(1).click();
  await s1.locator('[data-act=check-submit]').click();
  await p.waitForSelector('.ln-step.is-repair');
  assert.equal(await s1.locator('.ln-answered.is-wrong').count(), 1);
  assert.equal(await p.locator('.ln-miscon').count(), 1, 'misconception shown');
  const s2 = p.locator('.ln-step').nth(1);
  await s2.locator('.ln-opt').nth(0).click(); await s2.locator('.ln-seg label').nth(0).click();
  await s2.locator('[data-act=check-submit]').click();
  await p.waitForFunction(() => document.querySelectorAll('.ln-step').length === 3);
  const s3 = p.locator('.ln-step').nth(2);
  await s3.locator('textarea').first().fill('hν ≫ kT'); await s3.locator('.ln-seg label').nth(0).click();
  await s3.locator('[data-act=check-submit]').click();
  // Summary: the goal sentence, then the ticked claims and the chain go into the knowledge graph.
  await p.waitForSelector('#ln-summary .ln-goalsent');
  await p.click('[data-act=summary-add]');
  await p.waitForSelector('#ln-summary .ln-picks[disabled]');
  let st = await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-learn')));
  assert.equal(st.props.length, 3); assert.equal(st.chains.length, 1);
  // The fourth teach call only grades the last check and closes the goal (the extra step in its reply is dropped).
  assert.equal(await p.locator('#ln-summary').count(), 1);
  assert.deepEqual(ai.calls, ['probe', 'plan', 'teach', 'teach', 'teach', 'teach', 'summary']);
  assert.equal(st.usage.calls, 7); assert.equal(st.usage.tokens, 7 * 123);
  // Practice: the topic stays hidden until the answer, hints come one at a time.
  await p.click('.ln-tab[data-tab=practice]');
  await p.selectOption('#pr-k', '3');
  await p.click('[data-act=practice-start]');
  await p.waitForSelector('.ln-item');
  const it = p.locator('.ln-item').nth(0);
  assert.doesNotMatch(await it.innerText(), /能量子 1/, 'topic not named before answering');
  await p.click('[data-act=hint]'); await p.click('[data-act=hint]');
  assert.equal(await p.locator('.ln-hints li').count(), 2);
  await it.locator('.ln-opt').nth(2).click(); await it.locator('.ln-seg label').nth(0).click();
  await it.locator('[data-act=practice-submit]').click();
  await p.waitForSelector('.ln-item .ln-answered.is-right');
  assert.match(await it.innerText(), /能量子 1/, 'topic revealed');
  for (let n = 2; n <= 3; n++) {
    await p.click('[data-act=practice-next]');
    await p.waitForFunction((k) => document.querySelectorAll('.ln-item').length === k, n);
    const x = p.locator('.ln-item').nth(n - 1);
    await x.locator('.ln-opt').nth(2).click(); await x.locator('.ln-seg label').nth(1).click();
    await x.locator('[data-act=practice-submit]').click();
    await p.waitForFunction((k) => document.querySelectorAll('.ln-item .ln-answered.is-right').length === k, n);
  }
  await p.click('[data-act=practice-next]');
  await p.waitForSelector('#pr-done');
  assert.match(await text(p, '#pr-done .ln-big'), /3\s*\/\s*3/);
  st = await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-learn')));
  assert.ok(st.props.some((x) => x.practiced?.n > 0), 'practice recorded on the claims');
  // Knowledge graph: three nodes; selecting one opens its card; deleting it removes the node and its chain.
  await p.click('.ln-tab[data-tab=graph]');
  await p.waitForSelector('.lg-kn');
  assert.equal(await p.locator('.lg-kn').count(), 3);
  await p.locator('#ln-kg').scrollIntoViewIfNeeded();
  await p.waitForTimeout(800);
  const box = await p.locator('.lg-kn circle').first().boundingBox();
  await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await p.waitForSelector('#ln-kg-card [data-act=kg-del]');
  await p.$eval('#ln-kg-card [data-act=kg-del]', (b) => b.click());
  await p.waitForFunction(() => document.querySelectorAll('.lg-kn').length === 2);
  st = await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-learn')));
  assert.equal(st.props.length, 2); assert.equal(st.chains.length, 0);
  // Data: export, then merging the export back changes nothing; a prompt edit is saved and reset.
  await p.click('.ln-tab[data-tab=data]');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-act=export]')]);
  const exported = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  assert.equal(exported.state.props.length, 2);
  await p.setInputFiles('#data-file', await dl.path());
  await p.waitForSelector('#data-pi');
  await p.click('[data-act=import-merge]');
  await p.waitForTimeout(200);
  const merged = await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-learn')));
  assert.equal(merged.props.length, 2); assert.equal(merged.usage.calls, exported.state.usage.calls, 'usage not counted twice');
  await p.locator('.ln-prompt[data-key=teach] summary').click();
  await p.fill('#pr-teach', 'CUSTOM {lang} prompt');
  await p.click('[data-act=prompt-save][data-key=teach]');
  assert.equal(JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-learn-prompts'))).teach, 'CUSTOM {lang} prompt');
  await p.click('[data-act=prompt-reset][data-key=teach]');
  assert.equal(JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-learn-prompts')) || '{}').teach, undefined);
  await finish(p);

  // English at phone width: the math page's subject link fills the goal, the probe, the map and a step appear, and no
  // Chinese is left in the page chrome on any tab. The page's own fixed text is in L() spans (translate="no" lang="en"),
  // so those are checked; only data containers (translate="no" without lang: what the model or the learner wrote) are skipped.
  const e = await open({ init: studyKey, reducedMotion: 'reduce', viewport: { width: 390, height: 844 } });
  await e.route('https://api.deepseek.com/**', studyDeskAI().route);
  await go(e, '/fundamental-science/math/index.html?lang=en');
  const href = await e.getAttribute('.fm-panel:not([hidden]) a[href*="learn/index.html#goal=fm:"]', 'href');
  assert.match(href, /^\.\.\/\.\.\/learn\/index\.html#goal=fm:[\w-]+$/);
  await go(e, `/learn/index.html?lang=en${href.slice(href.indexOf('#'))}`);
  await e.waitForFunction(() => /^Understand/.test(document.querySelector('#ln-goal')?.value || ''));
  await e.click('[data-act=new]');
  await e.waitForSelector('.ln-q');
  const hanLeft = async (where) => {
    await e.waitForFunction(() => !document.documentElement.dataset.i18n);
    await e.waitForTimeout(300);
    const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,noscript,textarea,[translate=no]:not([lang]),[translate=no][lang="zh-CN"]')) out.push(n.nodeValue.trim()); return out; });
    assert.deepEqual(han, [], `no Chinese left on the English page (${where})`);
    assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll on a phone (${where})`);
  };
  await hanLeft('probe');
  // Focus moves to the questions when they arrive.
  assert.equal(await e.evaluate(() => document.activeElement?.id), 'ln-probe-h');
  const eq = e.locator('.ln-q');
  await eq.nth(0).locator('.ln-opt').nth(0).click(); await eq.nth(0).locator('.ln-seg label').nth(0).click();
  await eq.nth(1).locator('.ln-opt').nth(2).click(); await eq.nth(1).locator('.ln-seg label').nth(1).click();
  await e.click('[data-act=probe-submit]');
  await e.waitForSelector('.ln-plan .lg-pnode');
  assert.equal(await e.evaluate(() => document.activeElement?.id), 'ln-plan-h');
  await hanLeft('map');
  await e.click('[data-act=teach-start]');
  await e.waitForSelector('.ln-step .ln-predict');
  await e.click('[data-act=reveal][data-skip]');
  await e.waitForSelector('.ln-step .ln-prose');
  await hanLeft('step');
  const refSources = await e.evaluate(() => [...document.querySelectorAll('.ln-refs small')].map((x) => x.textContent));
  assert.ok(refSources.every((x) => !/[㐀-鿿]/.test(x)), `reference sources in English: ${refSources}`);
  for (const tab of ['practice', 'graph', 'import', 'data', 'learn']) {
    await e.click(`.ln-tab[data-tab=${tab}]`);
    await e.waitForFunction((t) => document.getElementById('ln-panel').dataset.tab === t, tab);
    await hanLeft(`#${tab}`);
  }
  await finish(e);
});

check('display settings: scale, reading size and typeface apply, carry to other pages, are capped in narrow windows and reset', async () => {
  const p = await open({ viewport: { width: 1280, height: 900 } });
  await go(p, '/index.html');
  await p.click('#cr-disp');
  await p.waitForSelector('.cr-disp[data-open=true]');
  await p.click('[data-step=zoom][data-dir="1"]');
  await p.click('[data-step=text][data-dir="1"]');
  await p.click('[data-font-id=serif]');
  const s = () => p.evaluate(() => ({ zoom: document.documentElement.style.zoom, text: getComputedStyle(document.querySelector('main')).zoom, font: getComputedStyle(document.body).fontFamily }));
  let v = await s();
  assert.equal(v.zoom, '1.1');
  assert.equal(v.text, '1.1');
  assert.match(v.font, /Songti|Serif/);
  await p.keyboard.press('Escape');
  assert.equal(await p.getAttribute('#cr-disp', 'aria-expanded'), 'false');
  await go(p, '/journals/index.html');
  v = await s();
  assert.deepEqual([v.zoom, v.text], ['1.1', '1.1'], 'kept on the next page');
  // A narrow window cannot hold 150 % × 140 %: the reading size gives way, nothing scrolls sideways, the panel says why.
  await p.evaluate(() => { localStorage.setItem('molastria-zoom', '1.5'); localStorage.setItem('molastria-text', '1.4'); });
  await p.setViewportSize({ width: 820, height: 900 });
  await go(p, '/index.html');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  await p.click('#cr-disp');
  await p.waitForSelector('.cr-disp[data-open=true]');
  assert.equal(await p.isVisible('.cr-disp-note'), true);
  assert.equal(await p.isDisabled('[data-step=text][data-dir="1"]'), true);
  await p.click('.cr-disp-reset');
  v = await s();
  assert.deepEqual([v.zoom, v.text], ['', '1']);
  assert.doesNotMatch(v.font, /Songti/);
  await p.evaluate(() => { localStorage.setItem('molastria-zoom', '2.5'); localStorage.setItem('molastria-text', '1.23'); });
  await go(p, '/manual/index.html');
  v = await s();
  assert.deepEqual([v.zoom, v.text], ['', '1'], 'unsupported saved values use the default without locking the page');
  await finish(p);
});

check('display settings: sticky handbook and resource navigation fit inside the scaled viewport', async () => {
  const p = await open({ viewport: { width: 1280, height: 760 }, init: () => {
    localStorage.setItem('molastria-zoom', '1.25');
    localStorage.setItem('molastria-text', '1.2');
  } });
  for (const [path, selector] of [['/manual/#p00-cover', '.guide-toc'], ['/guide/', '.sg-toc'], ['/hub/network.html', '.net-results-panel']]) {
    await go(p, path);
    await p.locator(selector).waitFor();
    await p.locator(selector).evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY + 120));
    const bounds = await p.locator(selector).evaluate((el) => ({ bottom: el.getBoundingClientRect().bottom, limit: innerHeight }));
    assert.ok(bounds.bottom <= bounds.limit + 1, `${path}: sidebar bottom ${bounds.bottom}, viewport ${bounds.limit}`);
  }
  await finish(p);
});

check('weekly picks: the page, the homepage card and the pricing page show the first five picks with comments; an empty week waits politely', async () => {
  const issue = {
    week: '2026-11-02', overview_zh: '本周概览：机器学习势和激发态各有亮点。', overview_en: 'This week: machine-learning potentials and excited states.', total: 10,
    items: Array.from({ length: 5 }, (_, i) => ({ source: i % 2 ? 'arXiv' : 'ChemRxiv', title: `Paper ${i + 1}`, url: `https://doi.org/10.1/p${i + 1}`, date: '2026-10-30', authors: 'A. Author', why_zh: `中文解读 ${i + 1}`, why_en: `English comment ${i + 1}` })),
  };
  const p = await open();
  let body = issue;
  await p.route(`${API}/digest/preview`, (route) => route.fulfill({ json: body }));
  await go(p, '/digest/index.html');
  await p.waitForSelector('#dg-letter:not([hidden])');
  assert.equal(await p.locator('.dg-pick').count(), 5);
  assert.match(await text(p, '.dg-pick:first-child .dg-why'), /中文解读 1/);
  assert.match(await text(p, '#dg-overview'), /机器学习势/);
  assert.match(await text(p, '#dg-more'), /还有 5 篇/);
  assert.match(await text(p, '#dg-issue'), /下一期/);
  // The sponsored link is outside the editorial list. Never follow it in tests.
  const promo = p.locator('#teacake a[rel~="sponsored"]');
  assert.equal(await promo.getAttribute('href'), 'https://teacake.app/?via=AlqrYBq');
  assert.match(await promo.getAttribute('rel'), /\bnoreferrer\b/);
  assert.equal(await promo.getAttribute('aria-describedby'), 'dg-disclosure');
  assert.match(await text(p, '#dg-disclosure'), /佣金/);
  assert.equal(await p.locator('#dg-letter [rel~="sponsored"]').count(), 0);
  assert.equal(await p.getAttribute('.dg-pick:first-child a', 'href'), issue.items[0].url);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-mega a[data-id=digest]', 'aria-current'), 'page');
  await go(p, '/digest/index.html?lang=en');
  await p.waitForFunction(() => /English comment 1/.test(document.querySelector('.dg-pick .dg-why')?.textContent || ''));
  assert.match(await text(p, '#dg-disclosure'), /commission/);
  assert.match(await text(p, '#dg-tool-h'), /Affiliate link/);
  await p.evaluate(() => localStorage.setItem('chemhub-lang', 'zh')); // ?lang=en is remembered; back to Chinese
  await go(p, '/index.html');
  await p.waitForSelector('#digest-card:not([hidden])');
  assert.equal(await p.locator('#digest-card .dc-list li').count(), 3);
  await go(p, '/pro/index.html');
  await p.waitForSelector('#digest-preview:not([hidden])');
  assert.match(await text(p, '#digest-preview-list li:first-child p'), /中文解读 1/);
  body = { items: [], total: 0 };
  await go(p, '/digest/index.html');
  await p.waitForSelector('#dg-waiting:not([hidden])');
  assert.equal(await p.isHidden('#dg-letter'), true);
  await go(p, '/index.html');
  await p.waitForTimeout(400);
  assert.equal(await p.isHidden('#digest-card'), true, 'no card without an issue');
  await finish(p);
});

check('brand notice: every page carries one copyright line linking to TRADEMARKS.md; the full-screen radar page does not', async () => {
  const p = await open();
  for (const path of ['/index.html', '/manual/index.html', '/digest/index.html', '/pro/account.html', '/qchem/index.html']) {
    await go(p, path);
    assert.equal(await p.locator('.cr-legal').count(), 1, path);
    // The line now starts with the About link (阿斯特赖亚科技), so look for the TRADEMARKS.md link itself.
    assert.equal(await p.locator('.cr-legal a[href$="TRADEMARKS.md"]').count(), 1, path);
  }
  await go(p, '/radar/index.html');
  assert.equal(await p.locator('.cr-legal').count(), 0, 'not on the radar page');
  await finish(p);
});

check('pinned sections: pin from the menu, they show in the header in order, the glass panel reorders and clears, kept after reload', async () => {
  const p = await open({ viewport: { width: 1440, height: 900 } });
  await go(p, '/manual/index.html');
  const pinned = () => p.$$eval('.cr-pins a[data-id]', (a) => a.filter((x) => x.offsetWidth).map((x) => x.dataset.id));
  assert.deepEqual(await pinned(), [], 'nothing pinned by default');
  await p.click('.cr-grp-btn[data-group=learn]');
  await p.hover('.cr-cell[data-id=videos]');
  await p.click('.cr-pin-t[data-pin=videos]');
  await p.click('.cr-grp-btn[data-group=find]');
  await p.hover('.cr-cell[data-id=atlas]');
  await p.click('.cr-pin-t[data-pin=atlas]');
  assert.equal(await p.getAttribute('.cr-pin-t[data-pin=atlas]', 'aria-pressed'), 'true');
  assert.deepEqual(await pinned(), ['videos', 'atlas']);
  assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-nav-pins'))), ['videos', 'atlas']);
  await p.keyboard.press('Escape');
  // the panel: arrow keys move a tile, the pool adds one, Delete removes one
  await p.click('#cr-disp');
  await p.click('.cr-disp-arr');
  await p.waitForSelector('.cr-arrange.open');
  await p.focus('.cr-arr-tile[data-id=atlas]');
  await p.keyboard.press('ArrowLeft');
  assert.deepEqual(await pinned(), ['atlas', 'videos'], 'moved with the keyboard');
  await p.click('.cr-arr-chip[data-add=code]');
  assert.deepEqual(await pinned(), ['atlas', 'videos', 'code']);
  await p.focus('.cr-arr-tile[data-id=videos]');
  await p.keyboard.press('Delete');
  assert.deepEqual(await pinned(), ['atlas', 'code']);
  await p.click('.cr-arr-done');
  await p.waitForSelector('.cr-arrange', { state: 'hidden' });
  await go(p, '/index.html');
  assert.deepEqual(await pinned(), ['atlas', 'code'], 'kept on the next page');
  // a pinned link is a plain link; the current page is marked
  await p.click('.cr-pins a[data-id=atlas]');
  await p.waitForURL(/\/atlas\/index\.html/);
  assert.equal(await p.getAttribute('.cr-pins a[data-id=atlas]', 'aria-current'), 'page');
  // dragging a pinned link along the header reorders it without opening it
  const url = p.url();
  const from = await (await p.$('.cr-pins a[data-id=code]')).boundingBox(), to = await (await p.$('.cr-pins a[data-id=atlas]')).boundingBox();
  await p.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await p.mouse.down();
  for (let i = 1; i <= 12; i++) await p.mouse.move(from.x + from.width / 2 + ((to.x + 4 - from.x - from.width / 2) * i) / 12, from.y + from.height / 2 + 1);
  await p.mouse.up();
  assert.equal(p.url(), url, 'the drag did not open the page');
  assert.deepEqual(await pinned(), ['code', 'atlas'], 'dragged to the front');
  // clear
  await p.click('#cr-disp');
  await p.click('.cr-disp-arr');
  await p.waitForSelector('.cr-arrange.open');
  await p.click('.cr-arr-reset');
  await p.click('.cr-arr-done');
  assert.deepEqual(await pinned(), []);
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-nav-pins')), null);
  await finish(p);
});
check('language switch: every page stays where it was (radar view, calculator tab, tabs, filters, scroll)', async () => {
  const p = await open();
  const flip = async () => { await Promise.all([p.waitForEvent('load'), p.$eval('#cr-lang', (b) => b.click())]); await p.waitForTimeout(900); }; // a DOM click: Playwright's own would scroll the page first
  await go(p, '/radar/index.html');
  const radar = () => p.frames().find((f) => /radar\/app/.test(f.url()));
  await p.waitForFunction(() => document.getElementById('radar-frame').contentDocument?.readyState === 'complete');
  await radar().evaluate(() => { location.hash = '#/saved'; });
  await p.waitForURL(/#\/saved$/);
  await flip();
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'en');
  assert.match(p.url(), /radar\/index\.html#\/saved$/, 'radar page and view kept');
  await p.waitForFunction(() => /#\/saved$/.test(document.getElementById('radar-frame').contentWindow.location.hash));
  await go(p, '/qchem/index.html#lab');
  await p.waitForFunction(() => document.getElementById('qchem-frame').contentDocument?.querySelector('#tabs [data-v="qd"]'));
  await p.frames().find((f) => /qchem\/app/.test(f.url())).click('#tabs [data-v="qd"]');
  assert.match(p.url(), /#qd$/);
  await flip();
  assert.equal(await p.frames().find((f) => /qchem\/app/.test(f.url())).evaluate(() => document.querySelector('#tabs .on')?.dataset.v), 'qd', 'calculator tab kept');
  await go(p, '/lab/index.html');
  await p.click('[data-tab="pareto"]');
  await flip();
  assert.equal(await p.$eval('[role=tab][aria-selected=true]', (b) => b.dataset.tab), 'pareto', 'lab tab kept');
  await go(p, '/journals/index.html');
  const cat = await p.$eval('#jr-cat', (s) => s.options[2].value);
  await p.selectOption('#jr-cat', cat);
  await p.fill('#jr-q', 'chem');
  await p.evaluate(() => scrollTo({ top: 400, behavior: 'instant' }));
  await flip();
  assert.deepEqual(await p.evaluate(() => [document.querySelector('#jr-cat').value, document.querySelector('#jr-q').value]), [cat, 'chem'], 'filters kept');
  assert.ok(await p.evaluate(() => scrollY > 300), 'scroll kept');
  // a chapter opened from a link: the English page is longer, and the reader stays at the same heading, not at the same pixel
  await p.evaluate(() => localStorage.setItem('chemhub-lang', 'zh'));
  await go(p, '/tensor/index.html#c-dmrg');
  await p.waitForSelector('#chm-panel h4');
  const spot = () => p.evaluate(() => { const l = [...document.querySelectorAll('main h2, main h3, main h4')].filter((h) => h.checkVisibility()); return l.filter((h) => h.getBoundingClientRect().top < 400).length; });
  for (const down of [0, 2500]) {
    await p.evaluate((y) => scrollBy({ top: y, behavior: 'instant' }), down);
    await p.waitForTimeout(400);
    const before = await spot(), y = await p.evaluate(() => scrollY);
    await flip();
    assert.ok(Math.abs(await spot() - before) <= (down ? 1 : 0), `${down}: heading ${before} became ${await spot()}`);
    assert.notEqual(await p.evaluate(() => scrollY), y);
  }
  await finish(p);
});

check('quantum computers: under the Quantum Carnival nav entry, seven parts, six platforms, three working demos, references, English', async () => {
  const p = await open();
  await go(p, '/quantum/computing/index.html');
  const setRange = (sel, v) => p.$eval(sel, (el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, String(v));
  const settle = async () => { await startDemos(p); await p.waitForTimeout(80); }; // demos redraw on the next animation frame
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=quantum]', 'aria-current'), 'page', 'the Quantum Carnival nav entry is current');
  assert.equal(await p.getAttribute('.qc-crumbs a', 'href'), '../index.html');
  assert.equal(await p.locator('.qc-level').count(), 3);
  assert.equal(await p.locator('.fs-pillar').count(), 7);
  assert.equal(await p.locator('.fs-tab').count(), 7);
  assert.ok(await p.locator('#s-qubit math').count() >= 3, 'MathML formulas render');
  await p.click('.fs-pillar[data-tab=qec]');
  assert.equal(await p.isVisible('#s-qec'), true);
  assert.equal(await p.isVisible('#s-qubit'), false);
  assert.equal(await p.locator('.qc-plat').count(), 6);
  assert.equal(await p.locator('#qc-timeline li').count(), pageData('quantum/computing/qc-data.js').MOLASTRIA_QC.milestones.length);
  // Demo 1: default π pulse (Ω/2π = 5 MHz, T₁ = 10 μs, T₂ ≈ 4 μs), then an ideal qubit flips fully.
  assert.match(await text(p, '#b-read'), /π[\s\S]*99\.\d\d %/);
  await p.click('#b-ideal'); await settle();
  assert.match(await text(p, '#b-read'), /100\.00 %/);
  await p.click('#b-detune'); await settle();
  assert.match(await text(p, '#b-cap'), /50%/);
  // Demo 2: Sycamore-level errors on 53 qubits and 20 layers give F ≈ 0.09 % (sliders snap to 0.001 in log₁₀).
  await p.click('#c-syc'); await settle();
  assert.match(await text(p, '#c-read'), /0\.09\d\d %/);
  await p.click('#c-logical'); await settle();
  assert.match(await text(p, '#c-read'), /98\.4 %/);
  // Demo 3: repetition code below and above the threshold; the surface-code calculator at p = 0.1 %.
  assert.match(await text(p, '#q-read'), /d31(?!\d)[\s\S]*192,100/);
  await setRange('#q-p', 0.6); await settle();
  assert.match(await text(p, '#q-rep-cap'), /50%/);
  await p.click('#q-good'); await settle();
  assert.match(await text(p, '#q-read'), /d13(?!\d)/);
  // Ledger, library and the hub card.
  assert.equal(await p.locator('#qc-ledger-grid .fs-theory').count(), 7);
  await p.click('#qc-ledger-filter .fs-chip[data-kind=contested]');
  assert.equal(await p.locator('#qc-ledger-grid .fs-theory').count(), 4);
  assert.equal(await p.locator('.fs-ref').count(), pageData('quantum/computing/qc-data.js').MOLASTRIA_QC.refs.length);
  await p.click('#s-qec .fs-cite a[data-ref=google2025]');
  assert.match(await text(p, '#ref-google2025'), /below the surface code threshold/);
  await go(p, '/quantum/computing/index.html#qc-noise');
  await p.waitForTimeout(150);
  assert.equal(await p.isVisible('#s-noise'), true, '#qc-noise opens part 02');
  await finish(p);
  const e = await open();
  await go(e, '/quantum/computing/index.html?lang=en');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#qcomp-h1'), /Quantum Computers/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math') && n.parentElement.checkVisibility()) out.push(n.nodeValue.trim()); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('Frontier AI Maths: nav entry, 44 topics and 12 appendices, working demos, the re-run of the notes’ checks, references, English', async () => {
  const p = await open();
  await go(p, '/ai-math/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_AIM_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(150); }; // demos redraw on the next animation frame
  const read = () => text(p, '#aim-panel .fs-readout');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=aimath]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.aim-card').count(), 56);
  assert.equal(await p.locator('#aim-select option').count(), 56);
  assert.equal(await p.locator('.aim-part').count(), 8);
  // Topic 01 is open; its formulas are MathML and the demo has drawn something.
  assert.ok(await p.locator('#aim-panel math').count() >= 2, 'MathML formulas render');
  assert.equal(await p.locator('#aim-panel .aim-demo').count(), 1);
  assert.ok(await allPainted(p, '#aim-panel'), 'every canvas of the demo is painted');
  // Topic 11: the worked attention example of the notes, then the mask.
  await p.click('.aim-card[data-open="11"]'); await settle();
  assert.equal(await p.evaluate(() => location.hash), '#t-11');
  assert.match(await read(), /0\.401, 0\.198, 0\.401[\s\S]*0\.802, 0\.797/);
  await p.check('#aim-panel .aim-check input'); await settle();
  assert.match(await read(), /0\.500, 0\.500, 0\.000|0\.670, 0\.330, 0\.000/);
  // Topic 33: the tilted policy with β = 1 and rewards (0, 1, −1).
  await p.selectOption('#aim-select', '33'); await settle();
  assert.match(await read(), /0\.2055[\s\S]*0\.3133/);
  await p.click('#aim-panel [data-preset="0"]'); await settle();
  assert.doesNotMatch(await read(), /0\.2055|NaN|undefined/);
  // Next / previous, and the seen mark.
  await p.click('#aim-next'); await settle();
  assert.equal(await p.evaluate(() => location.hash), '#t-34');
  assert.ok((await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-aim')).seen)).includes('33'));
  assert.equal(await p.locator('.aim-card.is-seen').count() >= 3, true);
  // Appendix K re-runs the notes’ numerical checks in the browser: the twelve error-table numbers agree.
  await go(p, '/ai-math/index.html#a-K');
  await p.waitForFunction(() => window.MOLASTRIA_AIM_READY); await p.waitForTimeout(300);
  assert.match(await text(p, '#aim-panel'), /三个可复现数值检查/);
  assert.match(await read(), /逐位一致/);
  assert.match(await text(p, '#aim-panel'), /0\.1575[\s\S]*0\.2100[\s\S]*1\.595e-1 \/ 4\.835e-3[\s\S]*5\.755e-3 \/ 1\.401e-5/);
  // Quiz, audit, references.
  assert.equal(await p.locator('#aim-quiz-list details').count(), 10);
  assert.ok(await p.locator('#aim-audit-body li').count() >= 8);
  assert.equal(await p.locator('.fs-ref').count(), 43);
  await go(p, '/ai-math/index.html#t-08'); await p.waitForFunction(() => window.MOLASTRIA_AIM_READY); await p.waitForTimeout(300);
  await p.click('#aim-panel a[data-ref=amari1998]');
  assert.match(await text(p, '#ref-amari1998'), /Amari[\s\S]*08/);
  await finish(p);
  const e = await open();
  await go(e, '/ai-math/index.html?lang=en#t-22');
  await e.waitForFunction(() => window.MOLASTRIA_AIM_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#aim-h1'), /Frontier AI Mathematics/);
  assert.match(await text(e, '#aim-panel'), /Fokker–Planck[\s\S]*probability-flow|Fokker–Planck/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('Heat, Statistics and Flow: nav entry, four chapters, ten live demos (Ising Monte Carlo, block spins, RG flow), quiz, references, English', async () => {
  const p = await open();
  await go(p, '/macro/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_MACRO_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(150); };
  const read = () => text(p, '#chm-panel .fs-readout');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=macro]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 4);
  assert.equal(await p.locator('#chm-demo-list li').count(), 10);
  // Chapter 1 is open: MathML, the Kac ring painted; reversing it returns exactly to all white.
  assert.ok(await p.locator('#chm-panel math').count() >= 10, 'MathML formulas render');
  assert.ok(await allPainted(p), 'every canvas is painted');
  const kac = '#chm-panel [data-demo=kac]';
  await p.click(`${kac} [data-play]`); await p.waitForTimeout(1200); await p.click(`${kac} [data-play]`);
  assert.doesNotMatch(await text(p, `${kac} .fs-readout`), /时刻 t\s*0\b/);
  await p.click(`${kac} [data-act="0"]`); await p.click(`${kac} [data-play]`);
  await p.waitForFunction((sel) => /时刻 t\s*0\b/.test(document.querySelector(sel).innerText) && /向前/.test(document.querySelector(sel).innerText), `${kac} .fs-readout`, { timeout: 15000 });
  assert.match(await text(p, `${kac} .fs-readout`), /Δ\s*\+1\.000/, 'back to all white');
  // Chapter 2: the two-level preset gives the worked example’s numbers.
  await p.click('#chm-next'); await settle();
  assert.equal(await p.evaluate(() => location.hash), '#c-statmech');
  await p.click('#chm-panel [data-demo=levels] [data-preset="0"]'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=levels] .fs-readout'), /0\.269[\s\S]*0\.582[\s\S]*0\.197/);
  assert.ok((await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-macro')).seen)).includes('statmech'));
  // Chapter 3: the lattice gas conserves particles while it runs.
  await p.selectOption('#chm-select', 'fluid'); await settle();
  const lg = '#chm-panel [data-demo=lgas]';
  await p.click(`${lg} [data-play]`); await p.waitForTimeout(800); await p.click(`${lg} [data-play]`);
  assert.match(await text(p, `${lg} .fs-readout`), /没变/);
  assert.equal(await p.locator('#chm-panel [data-demo=lbm] canvas').count(), 2);
  // Chapter 4: five demos painted; the 3D Ising exponents give the worked example's β; the 2D Migdal–Kadanoff fixed point; Ising Monte Carlo runs.
  await p.selectOption('#chm-select', 'critical'); await settle(); await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => location.hash), '#c-critical');
  assert.equal(await p.locator('#chm-panel article[data-demo]').count(), 5);
  assert.ok(await allPainted(p), 'every canvas in chapter 4 is painted');
  assert.match(await text(p, '#chm-panel [data-demo=exponents]'), /0\.326/);
  await p.selectOption('#chm-panel [data-demo=rgflow] select[data-k=model]', 'mk2'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=rgflow] .fs-readout'), /0\.30[45]/);
  const ising = '#chm-panel [data-demo=ising]';
  const before = await text(p, `${ising} .fs-readout`);
  await p.click(`${ising} [data-play]`); await p.waitForTimeout(800); await p.click(`${ising} [data-play]`);
  assert.notEqual(await text(p, `${ising} .fs-readout`), before, 'the Monte Carlo moves');
  // Quiz and references.
  await p.check('#chm-quiz-list .chm-q[data-q="1"] input[value="1"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="1"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), 88);
  await p.selectOption('#chm-select', 'fluid'); await settle();
  await p.click('#chm-panel a[data-ref=fhp1986]');
  assert.match(await text(p, '#ref-fhp1986'), /Frisch[\s\S]*1986/);
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/macro/index.html?lang=en#c-fluid');
  await e.waitForFunction(() => window.MOLASTRIA_MACRO_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /Heat, Statistics and Flow/);
  assert.match(await text(e, '#chm-panel'), /Navier–Stokes[\s\S]*lattice Boltzmann/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('Optics: nav entry, eight chapters, twelve live demos (wave tank, Bragg, Jones, Abbe), quiz, references, English', async () => {
  const p = await open();
  await go(p, '/optics/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_OPTICS_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(200); };
  const read = (id) => text(p, `#chm-panel [data-demo=${id}] .fs-readout`);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=optics]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 8);
  assert.equal(await p.locator('#chm-demo-list li').count(), 12);
  // Chapter 1: the wave tank from Fe’s page runs by itself; its canvases are painted and the single-slit readout is λ/a.
  assert.ok(await p.locator('#chm-panel math').count() >= 5, 'MathML formulas render');
  await p.waitForTimeout(600);
  assert.ok(await allPainted(p), 'every canvas is painted');
  assert.match(await read('tank'), /sin θ = λ\/a\s*0\.296/);
  await p.click('#chm-panel [data-demo=tank] [data-preset="5"]'); await settle(); // 泊松亮斑
  assert.equal(await p.inputValue('#chm-panel [data-demo=tank] select'), 'obstacle');
  assert.match(await read('tank'), /泊松|亮斑|N_?F/);
  // Chapter 5: tuned to the first order the Bragg phasors line up; NaCl’s (200) peak sits at 31.70°.
  await p.selectOption('#chm-select', 'xray'); await settle();
  assert.equal(await p.evaluate(() => location.hash), '#c-xray');
  await p.click('#chm-panel [data-demo=bragg] [data-preset="0"]'); await settle();
  assert.match(await read('bragg'), /2d sin θ \/ λ\s*1\.000[\s\S]*1\.000/);
  await p.click('#chm-panel [data-demo=powder] [data-preset="0"]'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=powder] .opt-peaks'), /2002\.820\d31\.70/);
  // Chapter 6: three polarisers pass one eighth.
  await p.click('#chm-next'); await settle();
  await p.click('#chm-panel [data-demo=jones] [data-preset="0"]'); await settle();
  assert.match(await read('jones'), /0\.1250（1\/8）/);
  // Chapter 8: Abbe imaging, the ±1 orders just in vs just out.
  await p.selectOption('#chm-select', 'fourier'); await settle();
  await p.click('#chm-panel [data-demo=abbe] [data-preset="0"]'); await settle();
  assert.match(await read('abbe'), /0, ±1/);
  await p.click('#chm-panel [data-demo=abbe] [data-preset="1"]'); await settle();
  assert.match(await read('abbe'), /只有零级/);
  assert.ok((await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-optics')).seen)).includes('fourier'));
  await p.check('#chm-quiz-list .chm-q[data-q="7"] input[value="3"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="7"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), 46);
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/optics/index.html?lang=en#c-polarization');
  await e.waitForFunction(() => window.MOLASTRIA_OPTICS_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /Optics/);
  assert.match(await text(e, '#chm-panel'), /Brewster[\s\S]*Jones/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('NequIP: nav entry, eight chapters, ten live demos (equivariance, spherical harmonics, tensor product, NVE, learning curve), quiz, references, English', async () => {
  const p = await open();
  await go(p, '/nequip/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_NEQUIP_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(200); };
  const read = (id) => text(p, `#chm-panel [data-demo=${id}] .fs-readout`);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=nequip]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 8);
  assert.equal(await p.locator('#chm-demo-list li').count(), 10);
  // Chapter 2: rotating the molecule, the equivariant model agrees to rounding, the skewed one does not.
  await p.selectOption('#chm-select', 'symmetry'); await settle();
  assert.equal(await p.evaluate(() => location.hash), '#c-symmetry');
  assert.ok(await p.locator('#chm-panel math').count() >= 4, 'MathML formulas render');
  assert.match(await read('equiv'), /10⁻¹[⁴-⁷]（浮点舍入）/);
  // Chapter 4: the paper’s l = 1 gives ten paths, and 1 ⊗ 1 → 1e is the cross product over √2.
  await p.selectOption('#chm-select', 'tensor'); await settle();
  await p.click('#chm-panel [data-demo=tp] [data-preset="0"]'); await settle();
  assert.match(await read('tp'), /路径总数\s*10/);
  assert.match(await read('tp'), /0\.7071 × \|x × y\|/);
  // Chapter 6: the conservative cluster keeps its energy, the one with curl drifts.
  await p.selectOption('#chm-select', 'forces'); await settle();
  await p.locator('#chm-panel [data-demo=nve]').scrollIntoViewIfNeeded(); await p.waitForTimeout(2500);
  const nve = await read('nve'), dE = [...nve.matchAll(/ΔE\s*(−?[\d.]+(?: × 10[⁻⁰-⁹]+)?)/g)].map((m) => m[1]);
  assert.equal(dE.length, 2, nve);
  assert.ok(await allPainted(p), 'every canvas is painted');
  // Chapter 7: the LiPS power law fitted live.
  await p.selectOption('#chm-select', 'results'); await settle();
  assert.match(await read('curve'), /−0\.560/);
  assert.ok((await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-nequip')).seen)).includes('results'));
  await p.check('#chm-quiz-list .chm-q[data-q="2"] input[value="1"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="2"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), 37);
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/nequip/index.html?lang=en#c-practice');
  await e.waitForFunction(() => window.MOLASTRIA_NEQUIP_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /NequIP/);
  assert.match(await text(e, '#chm-panel'), /Allegro[\s\S]*nequip-compile/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('Quasiparticles: nav entry, twelve chapters, thirteen live demos (spectral function, holes, Feynman polaron, BCS, Kitaev chain, ARPES), quiz, references, English', async () => {
  const p = await open();
  await go(p, '/quasiparticles/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_QUASI_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(200); };
  const read = (id) => text(p, `#chm-panel [data-demo=${id}] .fs-readout`);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=quasi]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 12);
  assert.equal(await p.locator('#chm-demo-list li').count(), 13);
  assert.ok(await p.locator('#chm-panel math').count() >= 3, 'MathML formulas render');
  await p.waitForTimeout(400);
  assert.ok(await allPainted(p), 'every canvas is painted');
  assert.match(await read('spectral'), /好的准粒子/);
  // Chapter 2 links to the phonon hall.
  await p.selectOption('#chm-select', 'phonons'); await settle();
  assert.equal(await p.evaluate(() => location.hash), '#c-phonons');
  assert.ok(await p.locator('#chm-panel a[href*="quasiparticles/phonons/"]').count() >= 1, 'links to the phonon hall');
  // Chapter 3: a full band carries no current; electrons and holes give the same current.
  await p.selectOption('#chm-select', 'holes'); await settle();
  await p.click('#chm-panel [data-demo=band] [data-preset="2"]'); await settle();
  const band = await read('band'), cur = [...band.matchAll(/电流([−-]?\d+\.\d{6})/g)].map((m) => m[1]);
  assert.equal(cur.length, 2); assert.equal(cur[0], cur[1], 'electron and hole currents agree');
  // Chapter 7: Feynman’s polaron at α = 3.
  await p.selectOption('#chm-select', 'polarons'); await settle();
  assert.match(await read('polaron'), /−3\.1333/);
  // Chapter 10: weak-coupling BCS gives 2Δ/k_BT_c = 3.53.
  await p.selectOption('#chm-select', 'cooper'); await settle();
  assert.match(await read('bcs'), /3\.52\d/);
  // Chapter 11: at the sweet spot the Majorana modes sit entirely on the two end sites.
  await p.click('#chm-next'); await settle();
  await p.click('#chm-panel [data-demo=kitaev] [data-preset="0"]'); await settle();
  assert.match(await read('kitaev'), /拓扑相[\s\S]*100\.0 %/);
  // Chapter 12: the ARPES velocity is divided by 1 + λ.
  await p.click('#chm-next'); await settle();
  assert.match(await read('arpes'), /0\.625/);
  assert.ok((await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-quasi')).seen)).includes('measure'));
  await p.check('#chm-quiz-list .chm-q[data-q="0"] input[value="1"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="0"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), refsOf('quasi'));
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/quasiparticles/index.html?lang=en#c-anyons');
  await e.waitForFunction(() => window.MOLASTRIA_QUASI_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /Quasiparticles/);
  assert.match(await text(e, '#chm-panel'), /anyons[\s\S]*Majorana/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('Phonon hall: under Quasiparticles in the nav, nine chapters, eleven live demos, quiz, references, English', async () => {
  const p = await open();
  await go(p, '/quasiparticles/phonons/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_PHONON_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(200); };
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=quasi]', 'aria-current'), 'page', 'the Quasiparticles nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 9);
  assert.equal(await p.locator('#chm-demo-list li').count(), 11);
  for (const id of ['chain', 'quantum', 'heat', 'compute']) {
    await p.selectOption('#chm-select', id); await settle(); await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => location.hash), `#c-${id}`);
    assert.ok(await p.locator('#chm-panel math').count() >= 3, `MathML formulas render in ${id}`);
    assert.ok(await allPainted(p), `every canvas is painted in ${id}`);
  }
  await p.check('#chm-quiz-list .chm-q[data-q="0"] input[value="1"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="0"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), refsOf('phonon'));
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/quasiparticles/phonons/index.html?lang=en#c-transport');
  await e.waitForFunction(() => window.MOLASTRIA_PHONON_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /Phonons/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('Group theory: nav entry, twelve chapters, fifteen live demos (the clickable point-group flow chart, paste XYZ for a point group), quiz, references, English', async () => {
  const p = await open();
  await go(p, '/group-theory/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_GROUP_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(250); };
  const read = (id) => text(p, `#chm-panel [data-demo=${id}] .fs-readout`);
  const painted = () => allPainted(p);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=group]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 12);
  assert.equal(await p.locator('#chm-demo-list li').count(), 15);
  // Every chapter: formulas render and every demo canvas is painted.
  for (const id of ['what', 'pointgroups', 'reps', 'reduce', 'orbitals', 'vibrations', 'ligand', 'crystals', 'lie', 'angular', 'bands', 'beyond']) {
    await p.selectOption('#chm-select', id); await settle(); await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => location.hash), `#c-${id}`);
    assert.ok(await p.locator('#chm-panel math').count() >= 3, `MathML formulas render in ${id}`);
    assert.ok(await painted(), `every canvas is painted in ${id}`);
  }
  // Chapter 2: the flow chart (Fe's example 1 is Cs, example 2 is C2v of order 4), and clicking a step works.
  await p.selectOption('#chm-select', 'pointgroups'); await settle();
  assert.match(await read('flow'), /C[ₛs][\s\S]*2/);
  await p.click('#chm-panel [data-demo=flow] [data-preset="1"]'); await settle();
  assert.match(await read('flow'), /C₂ᵥ|C2v/); assert.match(await read('flow'), /阶[^\d]*4/);
  assert.ok(await p.locator('#chm-panel [data-demo=flow] .gt-steps button').count() >= 4, 'the flow chart lists its steps');
  await p.click('#chm-panel [data-demo=flow] .gt-steps li:first-child button'); await settle();
  await p.click('#chm-panel [data-demo=flow] .gt-chip >> nth=0'); await settle();
  assert.match(await read('flow'), /做完后原子都落到同种原子上是/);
  // Paste XYZ: noisy methane is Td; typed benzene with a bad line is D6h and the bad line is reported.
  const xyz = '#chm-panel [data-demo=xyz]';
  assert.match(await read('xyz'), /T[dｄ][\s\S]*24/);
  await p.fill(`${xyz} textarea.gt-xyz >> nth=0`, '6\nbenzene\nC 1.39 0 0\nC 0.695 1.204 0\nC -0.695 1.204 0\nC -1.39 0 0\nC -0.695 -1.204 0\nC 0.695 -1.204 0\nnot an atom\n');
  await p.waitForTimeout(600);
  assert.match(await read('xyz'), /D₆ₕ[\s\S]*24/);
  assert.match(await text(p, `${xyz} .gt-xyz-msg`), /第 9 行/);
  // Chapter 12: the Landau example.
  await p.selectOption('#chm-select', 'beyond'); await settle();
  await p.click('#chm-panel [data-demo=landau] [data-preset="1"]'); await settle();
  assert.match(await read('landau'), /0\.5000/);
  await p.check('#chm-quiz-list .chm-q[data-q="0"] input[value="3"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="0"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), 54);
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/group-theory/index.html?lang=en#c-vibrations');
  await e.waitForFunction(() => window.MOLASTRIA_GROUP_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /Group Theory/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  assert.deepEqual(e.errors, []);
  await finish(e);
});

check('Density functional theory: nav entry, ten chapters, thirteen live demos, quiz, references, English', async () => {
  const p = await open();
  await go(p, '/dft/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_DFT_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(250); };
  const read = (id) => text(p, `#chm-panel [data-demo=${id}] .fs-readout`);
  const painted = () => allPainted(p);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=dft]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 10);
  assert.equal(await p.locator('#chm-demo-list li').count(), 13);
  for (const id of ['why', 'hk', 'ks', 'ladder', 'errors', 'disp', 'basis', 'solids', 'tddft', 'practice']) {
    await p.selectOption('#chm-select', id); await settle(); await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => location.hash), `#c-${id}`);
    assert.ok(await p.locator('#chm-panel math').count() >= 3, `MathML formulas render in ${id}`);
    assert.ok(await painted(), `every canvas is painted in ${id}`);
  }
  // Chapter 5: the worked example (carbon, GGA-like curvature b = 2 eV gives a 6.00 eV gap).
  await p.selectOption('#chm-select', 'errors'); await settle();
  await p.click('#chm-panel [data-demo=frac] [data-preset="1"]'); await settle();
  assert.match(await read('frac'), /6\.00/);
  // Chapter 9: range separation restores the exact charge-transfer energy at 10 Å.
  await p.selectOption('#chm-select', 'tddft'); await settle();
  assert.match(await read('casida'), /5\.00 eV/);
  await p.click('#chm-panel [data-demo=casida] [data-preset="1"]'); await settle();
  assert.match(await read('casida'), /6\.56 eV \(应为 6\.56/);
  await p.check('#chm-quiz-list .chm-q[data-q="0"] input[value="0"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="0"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), refsOf('dft'));
  assert.equal(await p.locator('#chm-exc-dial .dft-route-card').count(), 7);
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/dft/index.html?lang=en#c-ks');
  await e.waitForFunction(() => window.MOLASTRIA_DFT_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /Density Functional Theory/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  assert.deepEqual(e.errors, []);
  await finish(e);
});
check('Density functional theory: chapter 10 spin gaps, paired pools, exchange and a single case on mobile', async () => {
  const p = await open({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  await go(p, '/dft/index.html?lang=en#demo-dfa');
  const lab = p.locator('#demo-dfa .dfa-lab');
  await lab.waitFor({ state: 'visible' });
  const click = (selector) => lab.locator(selector).click();
  const choose = (field, value) => lab.locator('[data-field="' + field + '"]').selectOption(String(value));
  const fits = async () => assert.ok(await lab.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'lab fits its column');
  assert.equal(await p.inputValue('#chm-select'), 'practice');
  assert.equal(await p.evaluate(() => location.hash), '#demo-dfa');
  assert.equal(await lab.locator('.dfa-bars button').count(), 5);
  const pair = () => lab.locator('.dfa-pair strong').allTextContents();
  assert.deepEqual(await pair(), ['3.22', '5.13']);
  await click('[data-band="5"]');
  assert.match(await lab.locator('.dfa-counts').textContent(), /ID 7\/152 .*OOD 14\/76/);
  await fits();
  await choose('metric', 'p90');
  assert.deepEqual(await pair(), ['7.18', '12.57']);
  await click('[data-set="rule"][data-value="1"]');
  await choose('baseline', -1);
  assert.match(await lab.locator('.dfa-changes').innerText(), /−1\.37/);
  await click('[data-set="pool"][data-value="23"]');
  assert.equal(await lab.locator('.dfa-bars button').count(), 4, 'cannot filter a saved histogram');
  await click('[data-field="complete"]');
  assert.match(await lab.locator('.dfa-legend').innerText(), /114/);
  assert.match(await lab.locator('.dfa-changes').innerText(), /110/);
  await click('[data-do="worst1"]');
  assert.match(await lab.locator('.dfa-case-info').innerText(), /CSD-76/);
  assert.equal(await lab.locator('.dfa-molecule').count(), 0);
  await click('[data-do="reset"]');
  await click('[data-value="dfas"]');
  assert.equal(await lab.locator('.dfa-curve+div button').count(), 6);
  assert.deepEqual(await pair(), ['4.79', '5.53']);
  await fits();
  await click('.dfa-inspect [data-set="f"][data-value="5"]');
  await click('[data-do="try"]');
  assert.equal(await lab.locator('.dfa-answer').count(), 0);
  const structure = lab.locator('.dfa-molecule');
  const before = await structure.innerHTML();
  await structure.press('ArrowRight');
  assert.notEqual(await structure.innerHTML(), before);
  await click('[data-do="reveal"]');
  assert.equal(await lab.locator('.dfa-answer strong').textContent(), '28.13');
  await choose('pick', 40);
  assert.equal(await lab.locator('.dfa-answer strong').textContent(), '0.78');
  await fits();
  // The shared navigation reloads the page. Restore the case by ID, not the
  // position of a pressed button, and preserve a custom hybrid even on mobile.
  const flip = async () => {
    await Promise.all([p.waitForEvent('load'), p.$eval('#cr-lang', (el) => el.click())]);
    await lab.waitFor({ state: 'visible' });
    assert.equal(await p.evaluate(() => location.hash), '#demo-dfa');
    await fits();
  };
  await click('[data-field="complete"]');
  await click('[data-set="metal"][data-value="Fe"]');
  await click('[data-set="domain"][data-value="1"]');
  await click('[data-do="another"]');
  await choose('pick', 40);
  await click('[data-do="reveal"]');
  const row = await lab.locator('[data-field="id"]').inputValue();
  const error = await lab.locator('.dfa-answer strong').textContent();
  await flip();
  assert.match(await lab.textContent(), /单例挑战/);
  assert.ok(await lab.locator('[data-field="complete"]').isChecked());
  assert.equal(await lab.locator('[data-field="id"]').inputValue(), row);
  assert.equal(await lab.locator('[data-field="pick"]').inputValue(), '40');
  assert.equal(await lab.locator('.dfa-answer strong').textContent(), error);
  await click('[data-value="rules"]');
  await choose('metric', 'p90');
  await choose('baseline', -1);
  await click('[data-band="5"]');
  await flip();
  assert.equal(await lab.locator('[data-field="metric"]').inputValue(), 'p90');
  assert.equal(await lab.locator('[data-field="baseline"]').inputValue(), '-1');
  assert.equal(await lab.locator('[data-band="5"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await lab.locator('[data-set="metal"][aria-pressed="true"]').textContent(), 'Fe');
  await click('[data-value="case"]');
  await click('[data-set="pool"][data-value="23"]');
  assert.equal(await lab.locator('[data-field="pick"]').inputValue(), '-1', 'a custom hybrid never silently becomes stock M06-L');
  assert.equal(await lab.locator('.dfa-answer').count(), 0);
  assert.doesNotMatch(await lab.textContent(), /[㐀-鿿]/);
  assert.deepEqual(p.errors, []);
  await finish(p);
});
check('Reaction kinetics: nav entry, eight chapters, thirteen live demos (stationary points, CI-NEB on the saddle, Eckart, energetic span against the exact steady state), quiz, references, English', async () => {
  const p = await open();
  await go(p, '/reaction/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_RXN_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(200); };
  const read = (id) => text(p, `#chm-panel [data-demo=${id}] .fs-readout`);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=reaction]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 8);
  assert.equal(await p.locator('#chm-demo-list li').count(), 13);
  // Chapter 1: Newton's method from the default start lands on saddle S1.
  await p.selectOption('#chm-select', 'pes'); await settle();
  assert.equal(await p.evaluate(() => location.hash), '#c-pes');
  assert.ok(await p.locator('#chm-panel math').count() >= 4, 'MathML formulas render');
  assert.match(await read('pes'), /S1 · 一阶鞍点/);
  assert.match(await read('pes'), /V = −40\.66/);
  // Chapter 2: relax the band, switch on the climbing image, and the top image sits on S1.
  await p.selectOption('#chm-select', 'paths'); await settle();
  const neb = p.locator('#chm-panel [data-demo=neb]');
  await neb.locator('[data-act="1"]').click(); await settle();
  await neb.locator('input[type=checkbox][data-k=ci]').check();
  await neb.locator('[data-act="1"]').click(); await neb.locator('[data-act="1"]').click(); await settle();
  assert.match(await read('neb'), /−40\.66\d/);
  assert.match(await read('irc'), /MA[\s\S]*MC|MC[\s\S]*MA/);
  // Chapter 5: the numerical Schrödinger check is drawn, κ is finite.
  await p.selectOption('#chm-select', 'tunnel'); await settle();
  assert.match(await read('eckart'), /Eckart κ\(T\)\s*14\.5/);
  // Chapter 8: the energetic span formula and the exact steady state agree.
  await p.selectOption('#chm-select', 'span'); await settle();
  const span = await read('span');
  assert.match(span, /75\.0 kJ\/mol/); assert.match(span, /0\.4\d\d s⁻¹[\s\S]*0\.4\d\d s⁻¹/);
  assert.match(span, /相对差\s*(0|[\d.]+ × 10⁻¹[⁰¹²³⁴⁵⁶⁷⁸⁹])/);
  assert.ok(await allPainted(p), 'every canvas is painted');
  assert.ok((await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-reaction')).seen)).includes('span'));
  await p.check('#chm-quiz-list .chm-q[data-q="0"] input[value="0"]');
  assert.ok(await p.locator('#chm-quiz-list .chm-q[data-q="0"] .chm-why').count());
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), 55);
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/reaction/index.html?lang=en#c-kie');
  await e.waitForFunction(() => window.MOLASTRIA_RXN_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /Reaction Kinetics/);
  await startDemos(e); await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-panel [data-demo=kie] .fs-readout'), /k_?H \/ k_?D\s*6\.4\d/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  assert.deepEqual(e.errors, []);
  await finish(e);
});
check('Photochemistry: nav entry, eleven chapters, fifteen live demos, excited-state potentials and TADF presets, quiz, references, English', async () => {
  const p = await open();
  await go(p, '/photochem/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_PHOTOCHEM_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(250); };
  const read = (id) => text(p, `#chm-panel [data-demo=${id}] .fs-readout`);
  const painted = () => allPainted(p);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=photochem]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 11);
  assert.equal(await p.locator('#chm-demo-list li').count(), 15);
  for (const id of ['light', 'jablonski', 'franck', 'kasha', 'transfer', 'ci', 'marcus', 'tadf', 'photocat', 'life', 'measure']) {
    await p.selectOption('#chm-select', id); await settle(); await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => location.hash), `#c-${id}`);
    assert.ok(await p.locator('#chm-panel math').count() >= 3, `MathML formulas render in ${id}`);
    assert.ok(await painted(), `every canvas is painted in ${id}`);
  }
  // Chapter 9: Ru(bpy)₃²⁺ excited-state potentials from the Prier 2013 table.
  await p.selectOption('#chm-select', 'photocat'); await settle();
  assert.match(await read('redox'), /−0\.81 V|-0\.81 V/); assert.match(await read('redox'), /0\.77 V/);
  // Chapter 8: the 4CzIPN-like preset at room temperature and at 77 K.
  await p.selectOption('#chm-select', 'tadf'); await settle();
  await p.click('#chm-panel [data-demo=tadf] [data-preset="0"]'); await settle();
  assert.match(await read('tadf'), /10⁵/);
  await p.click('#chm-panel [data-demo=tadf] [data-preset="2"]'); await settle();
  assert.match(await read('tadf'), /10¹|6[12]\.?\d* s⁻¹/);
  await p.check('#chm-quiz-list .chm-q[data-q="0"] input[value="1"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="0"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), 72);
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/photochem/index.html?lang=en#c-marcus');
  await e.waitForFunction(() => window.MOLASTRIA_PHOTOCHEM_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /Photochemistry/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  assert.deepEqual(e.errors, []);
  await finish(e);
});


check('Chemistry ML: nav entry, ten chapters, eighteen live demos (fingerprints, WL limit, BO, leakage), quiz, references, English', async () => {
  const p = await open();
  await go(p, '/chem-ml/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_CHEMML_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(250); };
  const read = (id) => text(p, `#chm-panel [data-demo=${id}] .fs-readout`);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=chemml]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 10);
  assert.equal(await p.locator('#chm-demo-list li').count(), 18);
  // Chapter 2: phenol vs aniline share six of eleven ECFP bits; the same molecule written two ways gives 1.
  await p.selectOption('#chm-select', 'repr'); await settle();
  assert.equal(await p.evaluate(() => location.hash), '#c-repr');
  assert.ok(await p.locator('#chm-panel math').count() >= 3, 'MathML formulas render');
  assert.match(await read('fp'), /0\.375/);
  assert.match(await read('coulomb'), /< 10⁻⁹/);
  // Chapter 4: decalin and bicyclopentyl stay identical under 1-WL.
  await p.selectOption('#chm-select', 'nn'); await settle();
  await p.locator('#chm-panel [data-demo=mpnn]').scrollIntoViewIfNeeded(); await settle();
  assert.match(await read('mpnn'), /分不开/);
  // Chapter 5: one click on “next experiment” adds a point.
  await p.selectOption('#chm-select', 'bo'); await settle();
  assert.match(await read('bo'), /3 \/ 15/);
  await p.click('#chm-panel [data-demo=bo] [data-act="0"]'); await settle();
  assert.match(await read('bo'), /4 \/ 15/);
  // Chapter 9: selecting features before cross-validation fakes a positive R² on pure noise.
  await p.selectOption('#chm-select', 'eval'); await settle();
  await p.locator('#chm-panel [data-demo=leak]').scrollIntoViewIfNeeded(); await p.waitForTimeout(1500);
  assert.match(await read('leak'), /10 \/ 10/);
  assert.match(await read('leak'), /−0\.\d+/);
  assert.ok(await allPainted(p), 'every canvas is painted');
  assert.ok((await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-chemml')).seen)).includes('eval'));
  await p.check('#chm-quiz-list .chm-q[data-q="2"] input[value="1"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="2"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), refsOf('chemml'));
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/chem-ml/index.html?lang=en#c-eval');
  await e.waitForFunction(() => window.MOLASTRIA_CHEMML_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /Chemistry Machine Learning/);
  assert.match(await text(e, '#chm-panel'), /scaffold[\s\S]*leakage/i);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

/** Serves Chemiscope (the structure–property explorer the chem-ml chapter 9 demo loads from jsDelivr) from tools/e2e/node_modules. */
check('Chemistry ML: Chemiscope structure–property map (real data, splits, click a point, linked 3D viewer), English, dark, phone', async () => {
  const CMS = join(ROOT, 'tools/e2e/node_modules/chemiscope/dist/chemiscope.min.js');
  const shot = (name) => (process.env.E2E_SHOTS ? join(process.env.E2E_SHOTS, name) : undefined); // 想看截图时设 E2E_SHOTS=目录
  const p = await open();
  let served = 0;
  await p.context().route(/^https:\/\/cdn\.jsdelivr\.net\/npm\/chemiscope@[\d.]+\/dist\/chemiscope\.min\.js$/, (r) => { served++; return r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: readFileSync(CMS) }); });
  await go(p, '/chem-ml/index.html#c-eval');
  await p.waitForFunction(() => window.MOLASTRIA_CHEMML_READY);
  const demo = p.locator('#chm-panel [data-demo=scope]');
  await demo.scrollIntoViewIfNeeded();
  const read = () => demo.locator('.fs-readout').innerText();
  await p.waitForFunction(() => window.MOLASTRIA_CHEMML_MAP_DATA && document.querySelector('#chm-panel [data-demo=scope] canvas').cmlHit);
  assert.equal(served, 0, 'Chemiscope is not loaded until asked');
  assert.match(await read(), /c1ccccc1/, 'benzene is selected first');
  const nn = async () => (await read()).match(/中位数：[^\n]*\n([\d.]+) \/ ([\d.]+)/).slice(1).map(Number);
  const [scafNN, randNN] = await nn();
  assert.ok(scafNN < randNN, `scaffold split lowers the test similarity (${scafNN} < ${randNN})`);
  await demo.locator('select[data-k=how]').selectOption('random'); await p.waitForTimeout(300);
  assert.match(await read(), /57 \/ 227/);
  // Click a point on our own map: the readout follows.
  const pickOnCanvas = async (i) => { const cv = demo.locator('figure.fs-figure canvas'); const [x, y] = await cv.evaluate((c, k) => c.cmlHit[k], i); await cv.evaluate((c, yy) => window.scrollBy(0, c.getBoundingClientRect().top + yy - innerHeight / 2), y); const b = await cv.boundingBox(); const w = await cv.evaluate((c) => c.clientWidth); await p.mouse.click(b.x + (x * b.width) / w, b.y + (y * b.width) / w); await p.waitForTimeout(300); };
  const smiles = (i) => p.evaluate((k) => window.MOLASTRIA_CHEMML_MAP_DATA.mols[k].s, i);
  // two dots that have no neighbour within the click radius
  const [i1, i2] = await demo.locator('figure.fs-figure canvas').evaluate((c) => c.cmlHit.map((h, i) => [h, i]).filter(([h], _, all) => all.every(([g], j) => g === h || (g[0] - h[0]) ** 2 + (g[1] - h[1]) ** 2 > 30 * 30)).map(([, i]) => i).filter((i) => i > 0).slice(0, 2));
  await pickOnCanvas(i1);
  assert.ok((await read()).includes(await smiles(i1)), 'clicking a dot selects that molecule');
  // Open Chemiscope: the map and the 3D viewer appear, and the two maps stay in step both ways.
  await demo.locator('[data-act="0"]').click();
  await p.waitForSelector('#chm-panel [data-demo=scope] .cms-str canvas', { timeout: 30000 });
  await p.waitForSelector('#chm-panel [data-demo=scope] .cms-map .js-plotly-plot', { timeout: 30000 });
  assert.equal(served, 1);
  const csIndex = () => demo.locator('.cms-info input[type=number], .cms-info input[type=text]').first().inputValue();
  await p.waitForTimeout(800);
  assert.equal(await csIndex(), String(i1), 'Chemiscope shows the molecule picked on our map');
  await pickOnCanvas(i2); await p.waitForTimeout(500);
  assert.equal(await csIndex(), String(i2));
  const box = demo.locator('.cms-info input').first();
  await box.fill('7'); await box.press('Enter'); await p.waitForTimeout(800);
  assert.ok((await read()).includes(await smiles(7)), 'picking in Chemiscope updates our readout');
  await p.screenshot({ path: shot('chemml-scope-light.png'), fullPage: false });
  assert.deepEqual(p.errors, []);
  await finish(p);
  // English and dark, phone width: no Chinese in the demo, nothing wider than the screen.
  const e = await open({ colorScheme: 'dark', viewport: { width: 390, height: 860 } });
  await go(e, '/chem-ml/index.html?lang=en#c-eval');
  await e.waitForFunction(() => window.MOLASTRIA_CHEMML_READY && !document.documentElement.dataset.i18n);
  await startDemos(e); // the map's data come with the demo, and the demo starts near the screen
  await e.waitForFunction(() => window.MOLASTRIA_CHEMML_MAP_DATA);
  const ed = e.locator('#chm-panel [data-demo=scope]');
  await ed.scrollIntoViewIfNeeded(); await e.waitForTimeout(500);
  assert.match(await ed.innerText(), /structure–property map[\s\S]*Nearest-neighbour/i);
  assert.doesNotMatch(await ed.innerText(), /[㐀-鿿]/, 'the demo is English');
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no sideways scroll on a phone');
  await e.screenshot({ path: shot('chemml-scope-dark-en-phone.png'), fullPage: false });
  assert.deepEqual(e.errors, []);
  await finish(e);
});

check('Electromagnetism: nav entry, twelve chapters, fifteen live demos, quiz, references, English', async () => {
  const p = await open();
  await go(p, '/em/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_EM_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(250); };
  const read = (id) => text(p, `#chm-panel [data-demo=${id}] .fs-readout`);
  const painted = () => allPainted(p);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=em]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 12);
  assert.equal(await p.locator('#chm-demo-list li').count(), 15);
  for (const id of ['maxwell', 'electrostatics', 'multipoles', 'dielectrics', 'solvation', 'relaxation', 'spectrum', 'magnetostatics', 'magnetism', 'radiation', 'quantum', 'computing']) {
    await p.selectOption('#chm-select', id); await settle(); await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => location.hash), `#c-${id}`);
    assert.ok(await p.locator('#chm-panel math').count() >= 3, `MathML formulas render in ${id}`);
    assert.ok(await painted(), `every canvas is painted in ${id}`);
  }
  // Chapter 4: Onsager gives about 28.7 for water and g ≈ 2.79; chapter 12: Ewald gives the Madelung constant.
  await p.selectOption('#chm-select', 'dielectrics'); await settle();
  assert.match(await read('polar'), /28\.7/); assert.match(await read('polar'), /2\.79/);
  await p.selectOption('#chm-select', 'computing'); await settle();
  assert.match(await read('ewald'), /1\.74756/);
  await p.check('#chm-quiz-list .chm-q[data-q="0"] input[value="1"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="0"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), 55);
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/em/index.html?lang=en#c-solvation');
  await e.waitForFunction(() => window.MOLASTRIA_EM_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /Electromagnetism/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  assert.deepEqual(e.errors, []);
  await finish(e);
});

check('Tensor networks: nav entry, ten chapters, fourteen live demos (a real DMRG converging), quiz, references, English', async () => {
  const p = await open();
  await go(p, '/tensor/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_TENSOR_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(250); };
  const read = (id) => text(p, `#chm-panel [data-demo=${id}] .fs-readout`);
  const painted = () => allPainted(p);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=tensor]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 10);
  assert.equal(await p.locator('#chm-demo-list li').count(), 14);
  for (const id of ['strong', 'entangle', 'mps', 'dmrg', 'dynamics', 'higher', 'qcdmrg', 'casscf', 'femoco', 'frontier']) {
    await p.selectOption('#chm-select', id); await settle(); await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => location.hash), `#c-${id}`);
    assert.ok(await p.locator('#chm-panel math').count() >= 3, `MathML formulas render in ${id}`);
    assert.ok(await painted(), `every canvas is painted in ${id}`);
  }
  // Chapter 3: the AKLT transfer matrix gives ξ = 1/ln 3 and string order −4/9.
  await p.selectOption('#chm-select', 'mps'); await settle();
  assert.match(await read('aklt'), /0\.9102/); assert.match(await read('aklt'), /-0\.44444|−0\.44444/);
  // Chapter 4: the DMRG runs by itself and its sweeps advance; the error shrinks.
  await p.selectOption('#chm-select', 'dmrg'); await settle();
  await p.locator('#chm-panel [data-demo=dmrg]').scrollIntoViewIfNeeded(); await p.waitForTimeout(600); // autoplay starts once the demo is in view
  if (await p.getAttribute('#chm-panel [data-demo=dmrg] [data-play]', 'aria-pressed') !== 'true') await p.click('#chm-panel [data-demo=dmrg] [data-play]');
  await p.waitForFunction(() => /完成的来回扫描\s*[1-9]/.test(document.querySelector('#chm-panel [data-demo=dmrg] .fs-readout')?.textContent || ''), null, { timeout: 30000 });
  assert.match(await read('dmrg'), /-30\.1997123313|−30\.1997123313/);
  // Chapter 8: the dimer preset near equilibrium.
  await p.selectOption('#chm-select', 'casscf'); await settle();
  await p.click('#chm-panel [data-demo=dimer] [data-preset="1"]'); await settle();
  assert.match(await read('dimer'), /UHF/);
  await p.check('#chm-quiz-list .chm-q[data-q="0"] input[value="2"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="0"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), refsOf('tensor'));
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/tensor/index.html?lang=en#c-femoco');
  await e.waitForFunction(() => window.MOLASTRIA_TENSOR_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /Tensor Networks/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  assert.deepEqual(e.errors, []);
  await finish(e);
});

check('Molecular dynamics: DeePMD offline cyclohexane dynamics and time navigation', async () => {
  const p = await open();
  await go(p, '/md/index.html#chm-deepmd');
  const panel = p.locator('#dp-chair');
  await panel.scrollIntoViewIfNeeded();
  await p.waitForSelector('#dp-chair[data-ready=true]');
  const ctrl = (id) => panel.locator('[data-dp="' + id + '"]');
  assert.equal(await ctrl('tk').textContent(), '300.0');
  const start = await ctrl('cc').textContent();
  assert.ok(Number(start) > 1.4 && Number(start) < 1.7);
  await ctrl('step').click();
  assert.equal(await ctrl('time').textContent(), '0.5');
  await ctrl('go').click();
  await p.waitForFunction(() => +document.querySelector('#dp-chair [data-dp=time]').textContent >= 2);
  await ctrl('go').click();
  await ctrl('seek').press('Home');
  assert.equal(await ctrl('cc').textContent(), start);
  await ctrl('temp').press('ArrowRight');
  assert.equal(await ctrl('tk').textContent(), '310.0');
  assert.equal(await ctrl('time').textContent(), '0.0');
  await ctrl('hydrogen').uncheck();
  await ctrl('forces').check();
  await ctrl('side').click();
  assert.deepEqual(p.errors, []);
  await finish(p);
});

check('Molecular dynamics: nav entry, ten chapters, twelve live demos, quiz, references, English', async () => {
  const p = await open();
  await go(p, '/md/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_MD_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(300); };
  const painted = () => allPainted(p);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=md]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 10);
  assert.equal(await p.locator('#chm-demo-list li').count(), 12);
  // Every chapter: formulas render, every demo canvas is painted and no readout shows NaN.
  for (const id of ['basics', 'integrators', 'thermostats', 'forcefields', 'fep', 'umbrella', 'metad', 'jarzynski', 'msm', 'practice']) {
    await p.selectOption('#chm-select', id); await settle();
    assert.equal(await p.evaluate(() => location.hash), `#c-${id}`);
    assert.ok(await p.locator('#chm-panel math').count() >= 3, `MathML formulas render in ${id}`);
    assert.ok(await painted(), `every canvas is painted in ${id}`);
    assert.doesNotMatch(await text(p, '#chm-panel'), /NaN|undefined/, `no NaN in ${id}`);
  }
  // Chapter 5: the BAR readout is near ln 2.
  await p.selectOption('#chm-select', 'fep'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=fep] .fs-readout'), /0\.69/);
  await p.check('#chm-quiz-list .chm-q[data-q="0"] input[value="2"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="0"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), 78);
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/md/index.html?lang=en#c-metad');
  await e.waitForFunction(() => window.MOLASTRIA_MD_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /Molecular Dynamics/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  assert.deepEqual(e.errors, []);
  await finish(e);
});

check('World models: nav entry, eleven chapters, thirteen live demos, chemistry links, model overview, quiz, references, English', async () => {
  const p = await open();
  await go(p, '/world-models/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_WM_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(300); };
  const painted = () => allPainted(p);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=world]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 11);
  assert.equal(await p.locator('#chm-demo-list li').count(), 13);
  // The bridge table links every row to another MolAstria section; the overview filters by family.
  assert.ok(await p.locator('table.wm-bridge tbody tr').count() >= 12);
  assert.ok(await p.locator('table.wm-bridge a[href*="md/"]').count() >= 1, 'links to molecular dynamics');
  assert.ok(await p.locator('table.wm-bridge a[href*="nequip/"]').count() >= 1, 'links to NequIP');
  const all = await p.locator('#wm-cat-body tr').count();
  assert.ok(all >= 60, `overview has ${all} models`);
  await p.click('#wm-fam .fs-chip[data-fam=mol]');
  const mol = await p.locator('#wm-cat-body tr').count();
  assert.ok(mol > 3 && mol < all && await p.locator('#wm-cat-body tr:not([data-fam=mol])').count() === 0, 'the family filter works');
  // Every chapter: formulas render, every demo canvas is painted and no readout shows NaN.
  for (const id of ['what', 'latent', 'dream', 'planning', 'jepa', 'video', 'physics', 'earth', 'molecular', 'lab', 'limits']) {
    await p.selectOption('#chm-select', id); await settle();
    assert.equal(await p.evaluate(() => location.hash), `#c-${id}`);
    assert.ok(await p.locator('#chm-panel math').count() >= 3, `MathML formulas render in ${id}`);
    assert.ok(await painted(), `every canvas is painted in ${id}`);
    assert.doesNotMatch(await text(p, '#chm-panel'), /NaN|undefined/, `no NaN in ${id}`);
  }
  // Chapter 7: DMD recovers the exact eigenvalues at r = 6 and not at r = 4; the learned pair potential collapses when hot unless it has a prior.
  await p.selectOption('#chm-select', 'physics'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=dmd] .fs-readout'), /10⁻¹[²³⁴⁵⁶]/);
  await p.locator('#chm-panel [data-demo=dmd] [data-preset]').nth(1).click(); await settle();
  assert.doesNotMatch(await text(p, '#chm-panel [data-demo=dmd] .fs-readout'), /10⁻¹[²³⁴⁵⁶]/);
  await p.locator('#chm-panel [data-demo=pairfit] [data-preset]').nth(1).click(); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=pairfit] .fs-readout'), /塌缩/);
  await p.locator('#chm-panel [data-demo=pairfit] [data-preset]').nth(2).click(); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=pairfit] .fs-readout'), /稳定/);
  // Chapter 3: the shortest path in the maze is 14 steps.
  await p.selectOption('#chm-select', 'dream'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=dyna] .fs-readout'), /14 步/);
  await p.check('#chm-quiz-list .chm-q[data-q="0"] input[value="1"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="0"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), refsOf('wm'));
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/world-models/index.html?lang=en#c-molecular');
  await e.waitForFunction(() => window.MOLASTRIA_WM_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /World Models/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  assert.deepEqual(e.errors, []);
  await finish(e);
});

check('Artificial catalysts: nav entry, ten chapters, fourteen live demos, overview with evidence labels, quiz, references, English', async () => {
  const p = await open();
  await go(p, '/catalysts/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_CAT_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(300); };
  const painted = () => allPainted(p);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=catalyst]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 10);
  assert.equal(await p.locator('#chm-demo-list li').count(), 14);
  // The links table points at other MolAstria sections; the overview filters by family and labels the evidence.
  assert.ok(await p.locator('table.cat-bridge tbody tr').count() >= 12);
  for (const href of ['reaction/', 'chem-ml/', 'protein-design/', 'dft/']) assert.ok(await p.locator(`table.cat-bridge a[href*="${href}"]`).count() >= 1, `links to ${href}`);
  const all = await p.locator('#cat-list-body tr').count();
  assert.ok(all >= 24, `the overview has ${all} systems`);
  assert.ok(await p.locator('#cat-list-body .cat-ev[data-s=multi]').count() >= 1, 'multiply-reproduced results are labelled');
  assert.ok(await p.locator('#cat-list-body .cat-ev[data-s=single]').count() >= 5, 'single-paper results are labelled');
  await p.click('#cat-fam .fs-chip[data-fam=cage]');
  const cages = await p.locator('#cat-list-body tr').count();
  assert.ok(cages > 2 && cages < all && await p.locator('#cat-list-body tr:not([data-fam=cage])').count() === 0, 'the family filter works');
  // Every chapter: formulas render, every demo canvas is painted and no readout shows NaN.
  for (const id of ['why', 'cage', 'data', 'mof', 'metal', 'denovo', 'organo', 'sac', 'nano', 'read']) {
    await p.selectOption('#chm-select', id); await settle();
    assert.equal(await p.evaluate(() => location.hash), `#c-${id}`);
    assert.ok(await p.locator('#chm-panel math').count() >= 3, `MathML formulas render in ${id}`);
    assert.ok(await painted(), `every canvas is painted in ${id}`);
    assert.doesNotMatch(await text(p, '#chm-panel'), /NaN|undefined/, `no NaN in ${id}`);
  }
  // Chapter 1: one order of magnitude in rate is 1.364 kcal/mol. Chapter 8: the scaling relation floors the OER overpotential at 0.37 V.
  await p.selectOption('#chm-select', 'why'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=accel] .fs-readout'), /1\.36\d/);
  await p.selectOption('#chm-select', 'sac'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=scaling] .fs-readout'), /0\.37/);
  // Chapter 3: the exact Shapley values add up to the prediction minus the mean (the efficiency axiom).
  await p.selectOption('#chm-select', 'data'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=forest] .fs-readout'), /kcal\/mol/);
  // Chapter 9: per surface site the nanozyme falls far below the natural enzyme.
  await p.selectOption('#chm-select', 'nano'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=nano] .fs-readout'), /\d/);
  await p.check('#chm-quiz-list .chm-q[data-q="0"] input[value="1"]');
  assert.ok(/答对了|再想想/.test(await text(p, '#chm-quiz-list .chm-q[data-q="0"] .chm-why')), 'the quiz answers');
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), 61);
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/catalysts/index.html?lang=en#c-data');
  await e.waitForFunction(() => window.MOLASTRIA_CAT_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /Artificial Catalysts/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  assert.deepEqual(e.errors, []);
  await finish(e);
});

check('AI protein design: nav entry, eleven chapters, twelve live demos, results overview with evidence labels, quiz, references, English', async () => {
  const p = await open();
  await go(p, '/protein-design/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_PD_READY);
  const settle = async () => { await startDemos(p); await p.waitForTimeout(300); };
  const painted = () => allPainted(p);
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=protein]', 'aria-current'), 'page', 'the nav entry is current');
  assert.equal(await p.locator('.chm-ch').count(), 11);
  assert.equal(await p.locator('#chm-demo-list li').count(), 12);
  // The links table points at other MolAstria sections; the overview filters by family and labels the evidence.
  assert.ok(await p.locator('table.pd-bridge tbody tr').count() >= 15);
  for (const href of ['nequip/', 'reaction/', 'chem-ml/', 'world-models/']) assert.ok(await p.locator(`table.pd-bridge a[href*="${href}"]`).count() >= 1, `links to ${href}`);
  const all = await p.locator('#pd-cat-body tr').count();
  assert.ok(all >= 50, `the overview has ${all} results`);
  assert.ok(await p.locator('#pd-cat-body .pd-ev[data-s=wet]').count() >= 15, 'wet-lab results are labelled');
  assert.ok(await p.locator('#pd-cat-body .pd-ev[data-s=claim]').count() >= 1, 'announcement-only results are labelled');
  assert.ok(await p.locator('#pd-cat-body .pd-ev[data-s=selfpub]').count() >= 1, 'self-published results are labelled');
  await p.click('#pd-fam .fs-chip[data-fam=binder]');
  const bind = await p.locator('#pd-cat-body tr').count();
  assert.ok(bind > 3 && bind < all && await p.locator('#pd-cat-body tr:not([data-fam=binder])').count() === 0, 'the family filter works');
  // Every chapter: formulas render, every demo canvas is painted and no readout shows NaN.
  for (const id of ['why', 'fold', 'rosetta', 'plm', 'inverse', 'gen', 'binder', 'enzyme', 'general', 'wet', 'safe']) {
    await p.selectOption('#chm-select', id); await settle();
    assert.equal(await p.evaluate(() => location.hash), `#c-${id}`);
    assert.ok(await p.locator('#chm-panel math').count() >= 3, `MathML formulas render in ${id}`);
    assert.ok(await painted(), `every canvas is painted in ${id}`);
    assert.doesNotMatch(await text(p, '#chm-panel'), /NaN|undefined/, `no NaN in ${id}`);
  }
  // Chapter 1: a 100-residue chain has 10^130.1 sequences. Chapter 4: the precision matrix has no false signal at all.
  await p.selectOption('#chm-select', 'why'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=seqspace] .fs-readout'), /10\^?130/);
  await p.selectOption('#chm-select', 'plm'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=msa] .fs-readout'), /0（机器精度）/);
  // Chapter 7: one order of magnitude in K_D is worth 1.364 kcal/mol. Chapter 10: hill-climbing gets stuck on a local maximum.
  await p.selectOption('#chm-select', 'binder'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=kd] .fs-readout'), /1\.36\d\d kcal\/mol/);
  await p.selectOption('#chm-select', 'wet'); await settle();
  assert.match(await text(p, '#chm-panel [data-demo=evo] .fs-readout'), /局部极大|全局最优/);
  // Chapter 11 opens by saying it covers defences and governance only.
  await p.selectOption('#chm-select', 'safe'); await settle();
  assert.match(await text(p, '#chm-panel'), /这一章只讲防御机制和治理/);
  assert.match(await text(p, '#chm-panel'), /不写任何实验步骤/);
  await p.check('#chm-quiz-list .chm-q[data-q="0"] input[value="1"]');
  assert.match(await text(p, '#chm-quiz-list .chm-q[data-q="0"] .chm-why'), /答对了/);
  assert.equal(await p.locator('#chm-refs .fs-ref').count(), refsOf('pd'));
  assert.deepEqual(p.errors, []);
  await finish(p);
  const e = await open();
  await go(e, '/protein-design/index.html?lang=en#c-general');
  await e.waitForFunction(() => window.MOLASTRIA_PD_READY && !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#chm-h1'), /AI Protein Design/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math,noscript')) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  assert.deepEqual(e.errors, []);
  await finish(e);
});

check('NMR: nav entry, eleven parts, eight method families, timeline, five working demos, references, English', async () => {
  const p = await open();
  await go(p, '/nmr/index.html');
  const settle = async () => { await startDemos(p); await p.waitForTimeout(120); }; // demos redraw on the next animation frame
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=nmr]', 'aria-current'), 'page', 'the NMR nav entry is current');
  assert.equal(await p.locator('.nmr-level').count(), 3);
  assert.equal(await p.locator('.fs-pillar').count(), 11);
  assert.equal(await p.locator('.fs-tab').count(), 11);
  assert.ok(await p.locator('#s-basics math').count() >= 4, 'MathML formulas render');
  await p.click('.fs-pillar[data-tab=solid]');
  assert.equal(await p.isVisible('#s-solid'), true);
  assert.equal(await p.isVisible('#s-basics'), false);
  assert.equal(await p.locator('.nmr-fam').count(), 8);
  assert.equal(await p.locator('#nmr-timeline li').count(), pageData('nmr/nmr-data.js').MOLASTRIA_NMR.milestones.length);
  // Demo 1: the measured linewidth follows 1/(πT₂*); a matched filter doubles it.
  assert.match(await text(p, '#f-read'), /1\.0\d Hz/);
  await p.click('#f-match'); await settle();
  assert.match(await text(p, '#f-cap'), /匹配滤波/);
  assert.match(await text(p, '#f-read'), /2\.0\d Hz/);
  // Demo 2: two protons 0.25 ppm apart with J = 12 Hz are strongly coupled at 60 MHz and first order at 1.2 GHz; ethyl has five spins.
  await p.click('#s-60'); await settle();
  assert.match(await text(p, '#s-read'), /1\.25/);
  assert.match(await text(p, '#s-cap'), /强耦合/);
  await p.click('#s-presets [data-preset=ethyl]'); await p.click('#s-1200'); await settle();
  assert.match(await text(p, '#s-cap'), /弱耦合/);
  assert.match(await text(p, '#s-read'), /自旋数5/);
  // Demo 3: small molecules give nearly +50% NOE, a 20 kDa protein a negative one; the zero crossing sits at ωτc = 1.12.
  await p.click('#r-small'); await settle();
  assert.match(await text(p, '#r-read'), /\+49\.\d %/);
  await p.click('#r-prot'); await settle();
  assert.match(await text(p, '#r-read'), /-9\d\.\d %/);
  await p.click('#r-zero'); await settle();
  assert.match(await text(p, '#r-read'), /1\.1[12]/);
  // Demo 4: slow spinning spreads the intensity over sidebands, 150 kHz leaves only the centreband.
  await p.click('#m-slow'); await settle();
  assert.match(await text(p, '#m-cap'), /Herzfeld–Berger/);
  await p.click('#m-fast'); await settle();
  assert.match(await text(p, '#m-read'), /99\.\d %|100\.0 %/);
  // Demo 5: ¹H at 9.4 T and 298 K has 32.2 ppm polarisation; electrons at 3.35 T and 1.2 K have 95.4%.
  await p.click('#p-room'); await settle();
  assert.match(await text(p, '#p-read'), /32\.2 ppm[\s\S]*658\.2/);
  await p.click('#p-ddnp'); await settle();
  assert.match(await text(p, '#p-read'), /95\.4\d? %[\s\S]*2618/);
  // Ledger, library, citations.
  assert.equal(await p.locator('#nmr-ledger-grid .fs-theory').count(), 6);
  assert.equal(await p.locator('.fs-ref').count(), pageData('nmr/nmr-data.js').MOLASTRIA_NMR.refs.length);
  await p.click('#s-solid .fs-cite a[data-ref=andrew1958]');
  assert.match(await text(p, '#ref-andrew1958'), /Andrew/);
  await p.selectOption('#nmr-lib-area', 'hyper');
  assert.ok(await p.locator('.fs-ref').count() < 60);
  await go(p, '/nmr/index.html#s-hyper');
  await p.waitForTimeout(150);
  assert.equal(await p.isVisible('#s-hyper'), true, '#s-hyper opens part 06');
  await finish(p);
  const e = await open();
  await go(e, '/nmr/index.html?lang=en');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#nmr-h1'), /Nuclear Magnetic Resonance/);
  assert.match(await text(e, '#s-cap'), /coupling/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math') && n.parentElement.checkVisibility()) out.push(n.nodeValue.trim()); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('U of T zone and company map: nav entries, graph, filters, cross-links both ways, English', async () => {
  const p = await open();
  await go(p, '/toronto/index.html');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=toronto]', 'aria-current'), 'page', 'the U of T nav entry is current');
  const orgs = await p.evaluate(() => window.MOLASTRIA_UOFT.orgs.length);
  assert.equal(await p.locator('.to-org').count(), orgs);
  assert.equal(await p.locator('.to-graph .to-node').count(), orgs, 'every organisation is on the graph');
  assert.equal(await p.locator('.to-sdl').count(), 8);
  assert.match(await text(p, '#o-ac'), /C\$2 亿/);
  await p.click('#to-filter button[data-k=lab]');
  assert.equal(await p.isVisible('#o-ac'), false);
  assert.equal(await p.isVisible('#o-cel'), true);
  await p.click('#to-filter button[data-k=""]');
  // A company chip on the Clean Energy Lab card opens that company in the map, and its tie links back.
  await p.click('#o-cel .to-chip[href$="#co-meta"]');
  await p.waitForURL(/industry\/index\.html#co-meta$/);
  await p.waitForSelector('#co-meta.is-target');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=industry]', 'aria-current'), 'page', 'the company map nav entry is current');
  const total = await p.evaluate(() => window.MOLASTRIA_IND.companies.length);
  assert.ok(total >= 80);
  assert.equal(await p.locator('.ind-co').count(), total);
  await p.click('#ind-scope button[data-v=uoft]');
  const tied = await p.evaluate(() => window.MOLASTRIA_IND.companies.filter((c) => c.uoft?.length).length);
  assert.equal(await p.locator('.ind-co:not([hidden])').count(), tied);
  await p.click('#ind-scope button[data-v=""]');
  await p.fill('#ind-q', 'ORCA');
  assert.equal(await p.isVisible('#co-faccts'), true);
  assert.equal(await p.isVisible('#co-meta'), false);
  await p.fill('#ind-q', '');
  await p.click('#co-meta .ind-to a[href$="#o-cel"]');
  await p.waitForURL(/toronto\/index\.html#o-cel$/);
  await p.waitForSelector('#o-cel.is-target');
  assert.equal(await p.locator('main img').count(), 0, 'no logos on the page');
  await finish(p);
  for (const path of ['/toronto/index.html?lang=en', '/industry/index.html?lang=en']) {
    const e = await open();
    await go(e, path);
    await e.waitForFunction(() => !document.documentElement.dataset.i18n);
    await e.waitForTimeout(600);
    const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style') && n.parentElement.checkVisibility()) out.push(n.nodeValue.trim()); return out; });
    assert.deepEqual(han.filter((t) => !/字节跳动|百度螺旋桨|深势科技|晶泰科技/.test(t)), [], `${path}: no Chinese left except company names`);
    await finish(e);
  }
});

check('AI materials labs: map zoom, labels, deep links, filters, evidence, demos, narrow screen, English', async () => {
  const p = await open();
  await go(p, '/ai-labs/index.html');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=ailabs]', 'aria-current'), 'page', 'the AI labs nav entry is current');
  const D = await p.evaluate(() => { const d = window.MOLASTRIA_AILABS; return { n: d.labs.length, na: d.labs.filter((l) => l.region === 'na').length, refs: d.refs.length, robot: d.labs.filter((l) => l.ways.includes('robot')).length, disp: d.labs.filter((l) => l.out.some((o) => o[0] === 'disp')).length }; });
  assert.equal(await p.locator('#al-map-box .al-dot').count(), D.n, 'every laboratory has a dot');
  assert.equal(await p.locator('.al-lab:not([hidden])').count(), 18, 'six per region to start with');
  // Zooming in shows one labelled link per laboratory; a label opens its card even when the card was folded away.
  await p.click('#al-map-box .al-pin[data-r=na]');
  assert.equal(await p.getAttribute('#al-zoom [data-r=na]', 'aria-pressed'), 'true');
  assert.equal(await p.locator('#al-map-box a.al-pin').count(), D.na);
  await p.click('#al-map-box a[href="#l-lila"]');
  await p.waitForSelector('#l-lila.is-target');
  assert.equal(await p.locator('#l-lila details').evaluate((d) => d.open), true);
  // Filters, search and clearing them.
  await p.selectOption('#al-way', 'robot');
  assert.equal(await p.locator('.al-lab:not([hidden])').count(), D.robot);
  await p.selectOption('#al-way', ''); await p.selectOption('#al-evi', 'disp');
  assert.equal(await p.locator('.al-lab:not([hidden])').count(), D.disp);
  await p.click('#al-clear');
  await p.fill('#al-q', '利物浦 光催化');
  assert.equal(await p.isVisible('#l-liverpool'), true);
  assert.equal(await p.isVisible('#l-ustc'), false);
  await p.fill('#al-q', 'zzzz');
  assert.match(await text(p, '#al-count'), /没有符合条件/);
  await p.click('#al-clear');
  const alab = await text(p, '#l-lbl');
  for (const x of ['36', '57', '41', '58']) assert.ok(alab.includes(x), `the A-Lab card shows both the corrected and the original count: ${x}`);
  // Demos: the readouts follow the sliders and agree with the model.
  const set = (id, v) => p.locator(id).evaluate((e, x) => { e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, String(v));
  await set('#al-w-n', 57); await set('#al-w-k', 36);
  assert.match(await text(p, '#al-wilson-r'), /63%[\s\S]*50% – 74%/);
  const before = await text(p, '#al-hull-r .fs-big');
  await set('#al-h-mae', 80);
  assert.ok(parseInt(await text(p, '#al-hull-r .fs-big'), 10) < parseInt(before, 10), 'a worse model gives a worse list');
  await set('#al-l-robot', 24); await set('#al-l-af', 1);
  assert.match(await text(p, '#al-loop-r'), /永远不回本/);
  await p.click('.al-reflist summary');
  assert.equal(await p.locator('.fs-ref').count(), D.refs);
  assert.equal(await p.locator('main img').count(), 0, 'no logos on the page');
  await finish(p);
  const e = await open({ viewport: { width: 390, height: 844 } });
  await go(e, '/ai-labs/index.html?lang=en');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  await e.click('#al-zoom [data-r=na]');
  assert.equal(await e.locator('.al-names a').count(), D.na, 'on a phone the crowded region lists its names under the map');
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'no sideways scrolling on a phone');
  const han = await e.evaluate(() => { document.querySelectorAll('main details').forEach((d) => { d.open = true; }); const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style')) out.push(n.nodeValue.trim()); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('News explainers: nav entry, item list and filter, every story and brief, all demos, key numbers, English', async () => {
  const p = await open();
  await go(p, '/news/index.html');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=news]', 'aria-current'), 'page', 'the news nav entry is current');
  const { items: STORIES, briefs: BRIEFS } = pageData('news/news-data.js').MOLASTRIA_NEWS;
  assert.equal(await p.locator('.nw-card').count(), STORIES.length);
  const newest = (l) => l.every((x, i) => !i || l[i - 1].date >= x.date);
  assert.ok(newest(STORIES), 'newest first');
  assert.deepEqual(await p.locator('.nw-item').evaluateAll((a) => a.map((x) => x.id)), STORIES.map((x) => `n-${x.id}`));
  for (const id of ['ilmlip', 'dbcata-adsorption', 'pd-cage-catalysis', 'mof-radical-pairs', 'chemeleon', 'mof-odmr', 'nobel-handedness', 'corrected-claims-2026', 'femoco-classical', 'lasch-superconductor', 'water-potentials', 'femoco-variational-record', 'adsorption-functional-benchmark', 'methane-polariton-null', 'learned-density-crystallography', 'charge-spin-size-errors']) assert.ok(STORIES.some((x) => x.id === id), id);
  assert.deepEqual(await p.locator('.nw-brief').evaluateAll((briefs) => briefs.map((brief) => brief.id)), BRIEFS.map((x) => `b-${x.id}`));
  assert.match(await text(p, '#b-lead-phase-diagram'), /10\.1021\/acs\.jpcc\.6c05462/);
  assert.equal(await text(p, '#b-unipotbench [data-kind=preprint]'), '预印本');
  assert.equal(await p.locator('#b-albert-series-b .nw-src[data-s=press]').count(), await p.locator('#b-albert-series-b .nw-facts tr').count());
  assert.match(await text(p, '#b-review-chemrev-2026'), /10\.1021\/acs\.chemrev\.6c00154/);
  assert.match(await text(p, '#b-review-acm-2026'), /10\.1145\/3822503/);
  assert.match(await text(p, '#n-chemeleon .nw-paper'), /10\.1021\/acs\.jcim\.6c01546[\s\S]*MIT News/);
  assert.match(await text(p, '#n-ilmlip .nw-paper'), /arXiv:2611\.33538/);
  assert.equal(await p.locator('#n-pd-cage-catalysis a[href*="catalysts/index.html#c-data"]').count(), 1, 'the cage item links to the catalysts chapter on the same paper');
  assert.match(await text(p, '#n-dbcata-adsorption .nw-paper'), /10\.1038\/s41467-026-79243-9[\s\S]*GPL-3\.0/);
  assert.equal(await p.locator('#n-dbcata-adsorption .nw-paper-l', { hasText: '新闻报道' }).count(), 0, 'no empty coverage row');
  assert.match(await text(p, '#n-dbcata-adsorption .nw-nums'), /68\.9%/);
  assert.match(await text(p, '#n-mof-radical-pairs .nw-paper'), /10\.1038\/s41467-026-79262-6/);
  assert.match(await text(p, '#n-mof-odmr .nw-nums'), /920 MHz, 150 MHz/);
  await p.click('#nw-filter button[data-f=spectroscopy]');
  assert.equal(await p.isVisible('#n-mof-radical-pairs'), false);
  assert.equal(await p.isVisible('#n-mof-odmr'), true);
  await p.click('#nw-filter button[data-f=""]');
  await p.evaluate(() => window.MOLASTRIA_NEWS_START());
  assert.equal(await p.locator('.nw-demo').count(), STORIES.reduce((n, x) => n + (x.demos || []).length, 0));
  assert.deepEqual(await p.$$eval('.nw-demo', (l) => l.filter((d) => !d.querySelector('.sp-plot')).map((d) => d.id)), [], 'every demo draws');
  assert.deepEqual(await p.$$eval('.nw-demo', (l) => l.filter((d) => /NaN|undefined|Infinity/.test(d.innerText)).map((d) => d.id)), [], 'no demo shows a broken number');
  // Demo: ILMlip wall time. S on 10⁴ atoms at 1 fs: 1 ns in about 14.4 min; MACE-OMAT-0 is ~920× slower.
  const md = p.locator('#demo-ilmlip-mdtime');
  assert.match(await md.locator('.sp-out').innerText(), /14\.4 分钟[\s\S]*92\d ×/);
  // Demo: Eyring. 5.46 kcal/mol is four orders of magnitude; 0.4 kcal/mol is a factor of 1.96.
  assert.match(await p.locator('#demo-pd-cage-catalysis-eyring .sp-out').innerText(), /4\.00[\s\S]*1\.96/);
  // Demo: pretraining toy. Smooth property: pretrained beats scratch at N = 20; cliff: scratch wins at N = 640.
  const pt = p.locator('#demo-chemeleon-pretrain');
  const pair = async (n) => (await pt.locator('.sp-out').innerText()).match(new RegExp(`N = ${n}[^\\d]*([\\d.]+) / ([\\d.]+)`)).slice(1).map(Number);
  let [sc, pr] = await pair(20); assert.ok(pr < sc, `smooth: pretrained ${pr} < scratch ${sc}`);
  await pt.locator('button[data-k=kind][data-v=cliff]').click();
  [sc, pr] = await pair(640); assert.ok(sc < pr, `cliff: scratch ${sc} < pretrained ${pr}`);
  // Demo: DBCata bridge. Near a rule site with wrong forces the bridge is right and the ML potential wrong; off the rule the bridge fails too.
  const br = p.locator('#demo-dbcata-adsorption-bridge');
  const rows = async () => (await br.locator('.sp-out').innerText()).split('\n');
  let out = (await rows()).join(' ');
  assert.match(out, /机器学习势的终点离答案\s*0\.\d+（错/);
  assert.match(out, /布朗桥的终点离答案\s*0\.000（对/);
  assert.match(out, /桥 \/ 机器学习势答对\s*90% \/ 67%/);
  await br.locator('button[data-k=pre][data-v=ood]').click();
  assert.match((await rows()).join(' '), /布朗桥的终点离答案\s*0\.\d+（错/);
  assert.match(await br.locator('image.nw-heat').getAttribute('href'), /^data:image\/png;base64,/, 'the surface is shaded');
  // Demo: periodic interpolation. 0.95 → 0.05 is 0.90 cells straight, 0.10 by the nearest image.
  assert.match(await p.locator('#demo-dbcata-adsorption-pbc .sp-out').innerText(), /0\.90 个晶胞 = 2\.49 Å[\s\S]*0\.10 个晶胞 = 0\.28 Å/);
  // Demo: radical pair. A large J suppresses the T₀ yield.
  const rp = p.locator('#demo-mof-radical-pairs-rp');
  const yieldOf = async () => +(await rp.locator('.sp-out').innerText()).match(/([\d.]+)%/)[1];
  const weak = await yieldOf();
  await rp.locator('button[data-k=pre][data-v=strong]').click();
  assert.ok(await yieldOf() < weak / 3, 'strong exchange gives a much smaller T₀ yield');
  // Demo: EPR. Al-PMOF spans about 66 mT; the T₀-only preset is narrow.
  const epr = p.locator('#demo-mof-radical-pairs-epr');
  assert.match(await epr.locator('.sp-out').innerText(), /66\.1 mT/);
  await epr.locator('button[data-k=pre][data-v=rp]').click();
  assert.match(await epr.locator('.sp-out').innerText(), /1\.10 nm/);
  // Demo: zero-field ODMR lines.
  assert.match(await p.locator('#demo-mof-odmr-zf .sp-out').innerText(), /300, 770, 1070 MHz/);
  await p.locator('#demo-mof-odmr-zf button[data-k=pre][data-v=epr]').click();
  assert.match(await p.locator('#demo-mof-odmr-zf .sp-out').innerText(), /242, 805, 1047 MHz/);
  // December 2026: FeMoco record, functionals for adsorption, methane in a cavity, hydrogen positions, charge shared by far-apart molecules.
  const out10 = (id) => p.locator(`#demo-${id} .sp-out`).innerText();
  assert.match(await out10('femoco-variational-record-orbchain'), /−3\.9059 t[\s\S]*64/, 'the exact energy of the six-orbital chain');
  const S0 = await out10('femoco-variational-record-orbchain');
  await p.locator('#demo-femoco-variational-record-orbchain button[data-k=ord][data-v=near]').click();
  const S1 = await out10('femoco-variational-record-orbchain');
  assert.match(S1, /−3\.9059 t/, 'reordering leaves the energy alone'); assert.notEqual(S1, S0, 'and changes the entanglement');
  assert.match(await out10('femoco-variational-record-femoscale'), /11\.3[\s\S]*22\.9/);
  assert.match(await out10('adsorption-functional-benchmark-cadstable'), /HSE06-D3\(0\) 55 meV[\s\S]*第 3 名（共 29 个），58 meV/);
  assert.match(await out10('adsorption-functional-benchmark-cadsboot'), /17% 的重抽/);
  assert.match(await out10('methane-polariton-null-cavityfp'), /539 MHz[\s\S]*554 MHz/);
  assert.match(await out10('methane-polariton-null-cavitytau'), /误差棒相碰[\s\S]*误差棒不相碰/);
  assert.match(await out10('learned-density-crystallography-xhball'), /1\.016 Å[\s\S]*−74 mÅ/);
  assert.match(await out10('charge-spin-size-errors-holeshare'), /575\.2 eV[\s\S]*4\.85 eV/);
  await p.locator('#demo-charge-spin-size-errors-gapcopies button[data-k=n][data-v="1"]').click();
  assert.match(await out10('charge-spin-size-errors-gapcopies'), /N = 1\s*8\.55 eV/, 'one copy has the right gap by definition');
  await finish(p);
  const e = await open();
  await go(e, '/news/index.html?lang=en');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  await e.evaluate(() => window.MOLASTRIA_NEWS_START());
  assert.match(await text(e, '#nw-h1'), /Chemistry & Materials News/);
  assert.equal(await text(e, '#b-unipotbench [data-kind=preprint]'), 'Preprint');
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math') && n.parentElement.checkVisibility()) out.push(n.nodeValue.trim()); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('Chemistry Disciplines: nav entry, fourteen halls, map, every chapter and demo of the open halls draws, a worked number, English', async () => {
  const p = await open();
  const demoErrors = [];
  p.on('console', (m) => { if (m.type() === 'error') demoErrors.push(m.text()); });
  await go(p, '/chemistry/index.html');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=chemistry]', 'aria-current'), 'page', 'the chemistry nav entry is current');
  assert.equal(await p.locator('a.chm-card').count(), 14, 'fourteen halls, all links');
  assert.equal(await p.locator('.chm-card.is-soon').count(), 0);
  assert.equal(await p.locator('#chm-map .chm-node').count(), 14);
  const subjects = pageData('chemistry/chem-subjects.js').MOLASTRIA_CHEM_SUBJECTS.subjects, total = (i) => subjects.reduce((n, h) => n + h[i], 0);
  assert.match(await text(p, '#chm-lead'), new RegExp(`十四个展馆[\\s\\S]*${total(6)} 章、${total(7)} 个演示、${total(8)} 篇文献`));
  const halls = await p.evaluate(() => window.MOLASTRIA_CHEM_SUBJECTS.subjects.filter((s) => !(window.MOLASTRIA_CHEM_SUBJECTS.soon || []).includes(s[0])).map((s) => [s[0], s[6], s[7]]));
  assert.equal(halls.length, 14);
  for (const [id, chapters, demos] of halls) {
    await go(p, `/chemistry/${id}/index.html`);
    assert.equal(await p.locator('#chm-chapters .chm-ch').count(), chapters, `${id}: chapter cards`);
    assert.equal(await p.locator('#chm-switch a[href$="/index.html"]').count(), 15, `${id}: all halls plus the hub in the switcher`);
    const ids = await p.evaluate(() => window.MOLASTRIA_CHEM.chapters.filter((c) => c.demos?.length).map((c) => c.id));
    let drawn = 0;
    for (const ch of ids) {
      await p.evaluate((h) => { location.hash = h; }, `#c-${ch}`);
      await p.waitForTimeout(200);
      drawn += await p.locator('.chm-demo:visible').count();
    }
    assert.equal(drawn, demos, `${id}: every demo is shown`);
  }
  assert.deepEqual(demoErrors, [], 'no demo threw');
  // A worked number: McCabe–Thiele at α = 2.5, R = 2 needs 11 theoretical stages, R_min = 1.10.
  await go(p, '/chemistry/chemeng/index.html#c-separation');
  await p.waitForTimeout(300);
  assert.match(await p.locator('#demo-mccabe .fs-readout').innerText(), /理论板数\s*11[\s\S]*1\.10/);
  // The materials hall links back to the MOF news items.
  await go(p, '/chemistry/materials/index.html#c-porous');
  await p.waitForTimeout(300);
  assert.equal(await p.locator('a[href$="news/index.html#n-mof-radical-pairs"]').count() >= 1, true);
  await finish(p);
  const e = await open();
  for (const path of ['/chemistry/index.html', '/chemistry/organic/index.html', '/chemistry/nuclear/index.html']) {
    await go(e, `${path}?lang=en`);
    await e.waitForFunction(() => !document.documentElement.dataset.i18n);
    await e.waitForTimeout(400);
    const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math') && n.parentElement.checkVisibility()) out.push(n.nodeValue.trim().slice(0, 40)); return out; });
    assert.deepEqual(han, [], `no Chinese left on ${path} in English`);
  }
  await finish(e);
});

check('Spectra Hall practice: three NMR problems, hidden solutions, redrawn spectra with provenance, 2D switch, English', async () => {
  const p = await open();
  await go(p, '/spectra/index.html#pr-tbe');
  await p.waitForTimeout(400);
  assert.equal(await p.locator('#sp-pr-tabs [data-pr]').count(), 3);
  assert.equal(await p.getAttribute('#pr-tbe', 'aria-selected'), 'true', '#pr-tbe opens problem 2');
  assert.equal(await p.locator('#sp-pr-panel .sp-pr-sol').evaluate((d) => d.open), false, 'the solution starts folded');
  await p.locator('#sp-pr-panel .sp-fig').nth(1).scrollIntoViewIfNeeded();
  await p.waitForFunction(() => document.querySelectorAll('#sp-pr-panel .sp-fig[data-done] svg.sp-plot').length >= 3);
  const kinds = await p.$$eval('#sp-pr-panel .sp-fig', (fs) => fs.map((f) => f.dataset.kind));
  assert.ok(kinds.every((k) => ['measured', 'computed', 'constants', 'sketch'].includes(k)), kinds.join());
  assert.match(await p.locator('#sp-pr-panel .sp-out').nth(1).innerText(), /10\.63, 6\.83, 10\.63/);
  await p.click('#sp-pr-panel .sp-pr-sol summary');
  assert.match(await text(p, '#sp-pr-panel .sp-pr-answer'), /3,3-二甲基-1-丁烯/);
  assert.ok(await p.locator('#sp-pr-panel .sp-struct svg').count() === 1, 'structure drawn');
  await p.click('#sp-pr-tabs [data-pr=sbu]');
  const fig2d = p.locator('#sp-pr-panel .sp-fig').nth(2);
  await fig2d.scrollIntoViewIfNeeded();
  await p.waitForFunction(() => document.querySelectorAll('#sp-pr-panel .sp-fig[data-done]').length >= 3);
  await fig2d.locator('button', { hasText: 'HSQC' }).click();
  assert.match(await fig2d.locator('.sp-out').innerText(), /65\.5/);
  await go(p, '/spectra/index.html?lang=en#pr-etoac');
  await p.waitForTimeout(600);
  assert.match(await text(p, '#sp-practice-h'), /Practice/);
  assert.match(await text(p, '#sp-pr-panel .sp-pr-ask'), /Deduce the structure and measure the coupling constant/);
  await finish(p);
});

check('Spectra Hall: nav entry, 91 methods, Core default, filter and search, a method opens with drawn spectra, atlas, references, English', async () => {
  const p = await open();
  await go(p, '/spectra/index.html');
  await ensureMega(p);
  assert.equal(await p.getAttribute('.cr-header a[data-id=spectra]', 'aria-current'), 'page', 'the Spectra Hall nav entry is current');
  assert.equal(await p.getAttribute('#sp-fams button[data-fam=core]', 'aria-pressed'), 'true', 'Core filter is active by default');
  assert.equal(await p.locator('.sp-card').count(), 33, 'Core filter shows 33 methods by default');
  await p.click('#sp-fams button[data-fam=""]');
  assert.equal(await p.locator('.sp-card').count(), 91, 'All filter shows 91 methods');
  await p.click('#sp-fams button[data-fam=ms]');
  const ms = await p.locator('.sp-card').count();
  assert.ok(ms > 5 && ms < 91, `mass spectrometry family shows ${ms}`);
  await p.click('#sp-fams button[data-fam=core]');
  await p.fill('#sp-q', 'GC-MS');
  assert.ok(await p.locator('.sp-card[data-id=gcms]').count() === 1);
  await p.fill('#sp-q', 'chirality');
  for (const id of ['vcd', 'cd', 'chiral', 'polarimetry']) {
    assert.equal(await p.locator(`.sp-card[data-id=${id}]`).count(), 1, `chirality matches ${id}`);
  }
  await p.fill('#sp-q', '');
  await go(p, '/spectra/index.html#m-isotope');
  await p.waitForFunction(() => {
    const nav = document.querySelector('.cr-header');
    const reader = document.getElementById('sp-reader');
    const grid = document.getElementById('sp-grid');
    const card = grid?.querySelector('.sp-card.is-on');
    if (!nav || !reader || !grid || !card || card.dataset.id !== 'isotope') return false;
    const gr = grid.getBoundingClientRect(), cr = card.getBoundingClientRect();
    return Math.abs(reader.getBoundingClientRect().top - (nav.offsetHeight + 16)) <= 2
      && grid.scrollTop > 0 && cr.top >= gr.top - 1 && cr.bottom <= gr.bottom + 1;
  }, null, { timeout: 5000 });
  assert.match(await text(p, '#sp-m-title'), /HRMS/);
  assert.equal(await p.evaluate(() => getComputedStyle(document.getElementById('sp-reader')).scrollMarginTop), '0px', '#sp-reader has no duplicate scroll-margin-top');
  // Clicking an already-visible card in #sp-grid updates the reader without jumping #sp-grid.
  const visibleOther = await p.evaluate(() => {
    const grid = document.getElementById('sp-grid'), gr = grid.getBoundingClientRect();
    const other = [...grid.querySelectorAll('.sp-card')].find((c) => !c.classList.contains('is-on') && c.getBoundingClientRect().top >= gr.top + 2 && c.getBoundingClientRect().bottom <= gr.bottom - 2);
    return other ? { id: other.dataset.id, scrollTop: grid.scrollTop } : null;
  });
  assert.ok(visibleOther, 'another visible card exists in #sp-grid');
  await p.click(`#sp-grid .sp-card[data-id="${visibleOther.id}"]`);
  await p.waitForTimeout(200);
  const afterClickTop = await p.evaluate(() => document.getElementById('sp-grid').scrollTop);
  assert.ok(Math.abs(afterClickTop - visibleOther.scrollTop) < 1, '#sp-grid stays put when clicking a visible card');
  // Non-core deep link expands to All, aligns #sp-reader, and scrolls #sp-grid to the active card.
  await go(p, '/spectra/index.html#m-vcd');
  await p.waitForFunction(() => {
    const nav = document.querySelector('.cr-header');
    const reader = document.getElementById('sp-reader');
    const grid = document.getElementById('sp-grid');
    const card = grid?.querySelector('.sp-card.is-on');
    if (!nav || !reader || !grid || !card || card.dataset.id !== 'vcd') return false;
    const gr = grid.getBoundingClientRect(), cr = card.getBoundingClientRect();
    return document.querySelector('#sp-fams button[data-fam=""]')?.getAttribute('aria-pressed') === 'true'
      && Math.abs(reader.getBoundingClientRect().top - (nav.offsetHeight + 16)) <= 2
      && grid.scrollTop > 0 && cr.top >= gr.top - 1 && cr.bottom <= gr.bottom + 1;
  }, null, { timeout: 5000 });
  await go(p, '/spectra/index.html#m-gcms');
  await p.waitForTimeout(400);
  assert.match(await text(p, '#sp-m-title'), /GC-MS/);
  await p.locator('#sp-method .sp-fig').first().scrollIntoViewIfNeeded();
  await p.waitForFunction(() => document.querySelectorAll('#sp-method .sp-fig[data-done] svg.sp-plot').length > 0);
  // Every figure says where its data come from.
  const kinds = await p.$$eval('#sp-method .sp-fig', (fs) => fs.map((f) => f.dataset.kind));
  assert.ok(kinds.length && kinds.every((k) => ['measured', 'computed', 'constants', 'sketch'].includes(k)), kinds.join());
  // Infrared opens with computed and measured spectra; the computed one carries a provenance tag.
  await go(p, '/spectra/index.html#m-ir');
  await p.waitForTimeout(400);
  assert.ok(await p.locator('#sp-method .sp-fig[data-kind=computed]').count() >= 1, 'IR has a computed spectrum');
  // Atlas tables are filled when opened.
  await p.click('#sp-atlas-list details summary >> nth=0');
  await p.locator('#sp-atlas-list details[open] table tr').nth(3).waitFor({ timeout: 5000 });
  assert.equal(await p.locator('#sp-refs > li').count(), 178);
  await p.click('#sp-case-tabs [data-case]:nth-child(2)');
  assert.equal(await p.locator('#sp-case-panel .sp-steps li').count() > 2, true);
  await finish(p);
  const e = await open();
  await go(e, '/spectra/index.html?lang=en#m-ms');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  await e.waitForTimeout(800);
  assert.match(await text(e, '#sp-h1'), /Spectra Hall/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math') && n.parentElement.checkVisibility()) out.push(n.nodeValue.trim()); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('quantum biology: under Quantum Carnival, seven directions, evidence ledger, three working demos, references, English', async () => {
  const p = await open();
  await go(p, '/quantum/biology/index.html');
  const setRange = (sel, v) => p.$eval(sel, (el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, String(v));
  assert.equal(await p.getAttribute('body', 'data-section'), 'quantum', 'part of Quantum Carnival');
  await ensureMega(p);
  assert.equal(await p.locator('.cr-header a[data-id=quantumbio]').count(), 0, 'no nav entry of its own');
  assert.equal(await p.getAttribute('.cr-header a[data-id=quantum]', 'aria-current'), 'page', 'the 量子嘉年华 entry is current');
  assert.equal(await p.getAttribute('#qb-crumbs a', 'href'), '../index.html', 'breadcrumb back to the hub');
  assert.match(await p.textContent('#qb-crumbs'), /量子嘉年华\s*\/\s*量子生物学/);
  await p.click('#qb-crumbs a');
  await p.waitForURL(/\/quantum\/index\.html$/);
  assert.equal(await p.getAttribute('.qc-hall[data-hall=biology]', 'href'), 'biology/index.html', 'the hub card is open and links here');
  await p.click('.qc-hall[data-hall=biology]');
  await p.waitForURL(/\/quantum\/biology\/index\.html$/);
  assert.equal(await p.locator('.qb-level').count(), 3);
  assert.equal(await p.locator('.fs-pillar').count(), 7);
  assert.equal(await p.locator('.fs-tab').count(), 7);
  assert.ok(await p.locator('#s-photo math').count() >= 3, 'MathML formulas render');
  await p.click('.fs-pillar[data-tab=compass]');
  assert.equal(await p.isVisible('#s-compass'), true);
  assert.equal(await p.isVisible('#s-photo'), false);
  // Demo 1: FMO efficiency at γ = 10 ps⁻¹ beats fully coherent transport (values from tools/quantum-bio-test.mjs).
  assert.match(await text(p, '#e-read'), /99\.02 %/);
  await p.click('#e-coherent');
  assert.match(await text(p, '#e-read'), /90\.56 %/);
  await p.click('#e-best');
  await p.waitForFunction(() => /99\.\d\d %/.test(document.querySelector('#e-read').textContent));
  // Demo 2: radical-pair yield at 30°, then no direction dependence for an isotropic coupling.
  assert.match(await text(p, '#r-read'), /0\.4371/);
  await p.click('#r-iso');
  assert.match(await text(p, '#r-cap'), /各向同性/);
  // Demo 3: tunnelling signature, then a wide barrier is nearly classical.
  const kie = await text(p, '#k-read');
  assert.match(kie, /16\.3[\s\S]*7\.77[\s\S]*0\.183/);
  await p.click('#k-classical');
  assert.match(await text(p, '#k-cap'), /0\.7–1\.2/);
  await setRange('#k-t', 330);
  await p.waitForFunction(() => /330 K/.test(document.querySelector('#k-t-v').textContent));
  // Evidence ledger and library filters.
  assert.equal(await p.locator('#qb-ledger-grid .fs-theory').count(), 7);
  await p.click('#qb-ledger-filter .fs-chip[data-kind=contested]');
  assert.equal(await p.locator('#qb-ledger-grid .fs-theory').count(), 2);
  assert.equal(await p.locator('.fs-ref').count(), 56);
  await p.selectOption('#qb-lib-status', 'contested');
  assert.equal(await p.locator('.fs-ref').count(), 8);
  await p.click('#s-compass .fs-cite a[data-ref=xu2021]');
  // a citation opens in place; from there the reference list, whose filter gives way
  assert.match(await text(p, '.rd-cite'), /cryptochrome 4/);
  await p.click('.rd-cite .rd-to');
  await p.waitForSelector('#ref-xu2021');
  assert.match(await text(p, '#ref-xu2021'), /cryptochrome 4/);
  assert.deepEqual(await p.$$eval('#qb-road a', (as) => as.map((a) => new URL(a.href).pathname).filter((x) => !/\.html$/.test(x))), [], 'learning-path links point at pages');
  await finish(p);
  const e = await open();
  await go(e, '/quantum/biology/index.html?lang=en');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  await e.waitForTimeout(600);
  assert.match(await text(e, '#qb-h1'), /Quantum Biology/);
  const han = await e.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,math') && n.parentElement.checkVisibility()) out.push(n.nodeValue.trim()); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page');
  await finish(e);
});

check('arrows: the site draws its own metallic arrow icons, no ↗ characters are left, the 收藏夹 button is gold', async () => {
  for (const path of ['/index.html', '/hub/index.html', '/train/index.html', '/manual/index.html', '/fundamental-science/index.html', '/quantum/biology/index.html', '/quantum/computing/index.html', '/nmr/index.html', '/news/index.html', '/spectra/index.html', '/ai-math/index.html', '/nequip/index.html', '/reaction/index.html', '/macro/index.html', '/optics/index.html', '/quasiparticles/index.html', '/quasiparticles/phonons/index.html', '/group-theory/index.html', '/md/index.html', '/tensor/index.html', '/photochem/index.html', '/em/index.html', '/chem-ml/index.html', '/world-models/index.html', '/protein-design/index.html', '/catalysts/index.html', '/dft/index.html']) {
    const p = await open();
    await go(p, path);
    assert.ok(await p.locator('.ico-ext').count() > 0, `${path}: arrow icons`);
    assert.equal(await p.evaluate(() => document.body.innerText.includes('↗')), false, `${path}: no ↗ characters`);
    assert.match(await p.$eval('.ico-ext', (i) => getComputedStyle(i).backgroundImage), /linear-gradient/, `${path}: gold fill`);
    if (path === '/index.html') assert.match(await p.$eval('#fav-open', (b) => getComputedStyle(b).backgroundImage), /linear-gradient/);
    await finish(p);
  }
});

check('about: Morning Glory page, every non-MolAstria direction labelled planned, footer link, English', async () => {
  const p = await open();
  await go(p, '/about/index.html');
  assert.match(await text(p, 'h1'), /Intelligence Beyond Boundaries/);
  assert.match(await text(p, '.mg-facts'), /16513778 Canada Inc\.[\s\S]*Toronto, Ontario, Canada/);
  assert.equal(await p.locator('.mg-branches .mg-node').count(), 4);
  assert.equal(await p.locator('.mg-branches .mg-tag.live').count(), 1, 'only MolAstria is live');
  assert.equal(await p.locator('.mg-dir').count(), 4);
  assert.equal(await p.locator('.mg-dir .mg-plan').count(), 4, 'every direction says what is still planned');
  assert.equal(await p.locator('img[src*="openai.com"]').count(), 0);
  // Every page's footer line links here.
  await go(p, '/download/index.html');
  await p.click('.cr-legal a[href*="about/"]');
  await p.waitForURL(/\/about\//);
  await go(p, '/about/index.html?lang=en');
  await p.waitForFunction(() => !document.documentElement.dataset.i18n);
  assert.match(await text(p, '.lead-left'), /AI & Scientific Computing project of Morning Glory/);
  assert.match(await text(p, '.cr-legal'), /A Morning Glory project/);
  await finish(p);
});

check('about: MolAstria brand story, five chapters, hand-written English, new Chinese company name', async () => {
  const p = await open({ viewport: { width: 390, height: 844 } });
  await go(p, '/about/index.html#story');
  assert.match(await text(p, '#story h2'), /从分子出发，探索现实的深层本质/);
  assert.equal(await p.locator('#story .story-ch').count(), 5);
  assert.equal(await p.locator('#story .story-ladder li').count(), 5);
  assert.match(await text(p, '.cr-legal'), /阿斯特赖亚科技（Morning Glory）旗下项目/);
  assert.ok(!/晨光/.test(await text(p, 'body')), 'the old Chinese name is gone');
  assert.equal(await p.locator('#story .story-questions li').count(), 3);
  assert.match(await text(p, '#story .story-quote'), /shoulders of giants[\s\S]*巨人的肩膀/);
  assert.equal(await p.locator('#story .cr-legal').count(), 0, 'the site footer line is not pulled into the story');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll at phone width');
  await go(p, '/index.html');
  assert.equal(await p.locator('footer a[href="about/index.html#story"]').count(), 1);
  await go(p, '/about/index.html?lang=en#story');
  await p.waitForFunction(() => !document.documentElement.dataset.i18n);
  assert.match(await text(p, '#story h2'), /From Molecules to the Deeper Nature of Reality/);
  assert.match(await text(p, '#story .story-ch h3'), /The Origin of Our Name/);
  assert.equal(await p.locator('#story .story-zh:visible, #story .story-en:visible').count(), 0, 'no doubled lines in English');
  assert.ok(!/[\u4e00-\u9fff]/.test(await text(p, '#story')), 'story fully in English');
  await finish(p);
});

check('vision: the operator\'s essay in full (28 paragraphs, 3 source links), bilingual toggle, outlook with status tags, nav and footer links', async () => {
  const p = await open({ viewport: { width: 390, height: 844 } });
  await go(p, '/vision/index.html');
  assert.match(await text(p, '.vs-hero h1'), /工业革命2.5/);
  assert.equal(await p.locator('.vs-essay .vs-para').count(), 28);
  assert.match(await text(p, '#part-1'), /我把正在发生的人工智能浪潮称为“工业革命2.5”。/);
  assert.match(await text(p, '#part-5'), /以自己的知识、劳动与判断，参与创造值得拥有的未来。/);
  const srcs = await p.$$eval('.vs-src', (xs) => xs.map((x) => x.href));
  assert.deepEqual(srcs, ['https://www.nps.gov/mapr/learn/historyculture/index.htm', 'https://www.whitehouse.gov/releases/2025/07/white-house-unveils-americas-ai-action-plan/', 'https://www.energy.gov/science/articles/genesis-mission-frameworks-advancing-frontiers-american-discovery']);
  assert.equal(await p.locator('.vs-en:visible').count(), 0, 'Chinese page shows only Chinese at first');
  await p.click('.vs-bi');
  assert.equal(await p.locator('.vs-en:visible').count(), 28, 'every paragraph gets its translation');
  assert.equal(await p.locator('.vo-card').count(), 4);
  // Every outlook item is drawn with its own status tag; "next" items move to "live" as the roadmap ships, so count against the data.
  const want = await p.evaluate(() => { const n = { live: 0, next: 0, idea: 0 }; for (const c of window.MOLASTRIA_VISION.outlook.pledges) for (const [st] of c.items) n[st]++; return n; });
  for (const st of ['live', 'next', 'idea']) assert.equal(await p.locator(`.vo-card .vo-${st}`).count(), want[st], `${st} items`);
  assert.ok(want.live >= 4 && want.idea >= 4, `live ${want.live}, idea ${want.idea}`);
  for (const href of await p.$$eval('.vo-card a[href]', (xs) => xs.map((x) => x.getAttribute('href')).filter((h) => !/^https?:/.test(h)))) assert.match(href, /^\.\.\/(?!\.\.\/)/, `site link ${href} is relative to /vision/ (one level up, the data gives paths from the site root)`);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll at phone width');
  assert.equal(await p.locator('.cr-legal a[href$="vision/index.html"]').count(), 1);
  await go(p, '/about/index.html');
  assert.equal(await p.locator('main a[href="../vision/index.html"]').count(), 1);
  await go(p, '/vision/index.html?lang=en');
  await p.waitForFunction(() => !document.documentElement.dataset.i18n);
  assert.match(await text(p, '.vs-hero h1'), /Industrial Revolution 2.5/);
  assert.ok(!/[\u4e00-\u9fff]/.test(await text(p, '#vision')), 'page fully in English');
  await finish(p);
});

check('open data API: files are valid, docs page lists them from index.json, footer link, English, phone width', async () => {
  const p = await open({ viewport: { width: 390, height: 844 } });
  await go(p, '/api/index.html');
  await p.waitForSelector('.api-set');
  const index = await (await p.request.get(`${SITE}/api/v1/index.json`)).json();
  assert.equal(await p.locator('.api-set').count(), index.endpoints.length);
  for (const e of index.endpoints) {
    const res = await p.request.get(`${SITE}/api/v1/${e.id}.json`);
    assert.equal(res.status(), 200, e.id);
    assert.equal((await res.json()).items.length, e.count, e.id);
    assert.match(await text(p, `.api-set:has(a.api-url[href="v1/${e.id}.json"])`), new RegExp(`共 ${e.count} 条`));
  }
  for (const f of ['api/v1/openapi.json', 'api/v1/molastria.mjs', 'api/embed.js', 'llms.txt']) assert.equal((await p.request.get(`${SITE}/${f}`)).status(), 200, f);
  for (const href of await p.locator('.api-files a').evaluateAll((as) => as.map((a) => a.href.split('#')[0]))) assert.equal((await p.request.get(href)).status(), 200, href);
  assert.match(await text(p, '#api-updated'), /最近核对 \d{4}-\d{2}-\d{2}/);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll at phone width');
  // Every page's footer line links here.
  await go(p, '/about/index.html');
  await p.click('.cr-legal a[href*="api/"]');
  await p.waitForURL(/\/api\//);
  await go(p, '/api/index.html?lang=en');
  await p.waitForFunction(() => !document.documentElement.dataset.i18n);
  await p.waitForSelector('.api-set'); await p.waitForSelector('.api-hit');
  assert.match(await text(p, 'h1'), /Open data API/);
  assert.match(await text(p, '.api-set'), /Resource catalogue[\s\S]*\d+ entries · checked/);
  assert.equal(await p.inputValue('#api-q'), 'density functional', 'English pages start with an English query');
  assert.match(await text(p, '#api-status'), /^\d+ results, showing the first 6$/);
  assert.ok(!/[\u4e00-\u9fff]/.test(await p.evaluate(() => [...document.querySelectorAll('main > :not(#api-hits):not(.api-embed):not(pre), .api-form')].map((n) => n.innerText).join('\n').replace(/密度泛函/g, ''))), 'page text fully in English');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll in English at phone width');
  await finish(p);
});

check('open data API: live search (bilingual synonyms, dataset chips, shareable address) and code that follows the search', async () => {
  const p = await open();
  await p.addInitScript(() => { navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve(); }; });
  await go(p, '/api/index.html');
  await p.waitForSelector('.api-hit');
  assert.equal(await p.inputValue('#api-q'), '密度泛函');
  const count = async () => +(await text(p, '#api-status')).match(/共 (\d+) 条/)[1];
  const zh = await count(), zhTitles = await p.locator('.api-hit-title').allTextContents();
  assert.ok(zh > 20);
  assert.ok(zhTitles.some((t) => /DFT/.test(t) && !/密度泛函/.test(t)), 'finds entries that only say DFT');
  await p.fill('#api-q', 'DFT');
  await p.waitForFunction(() => /#q=DFT$/.test(location.hash));
  await p.waitForTimeout(200);
  assert.equal(await count(), zh, '“DFT” and “密度泛函” match the same entries');
  assert.deepEqual(await p.locator('.api-hit-title').allTextContents(), zhTitles);
  // Chips: counts for every dataset; pressing one narrows the list and the code.
  const videos = +(await text(p, '#api-in [data-set=videos] b'));
  assert.ok(videos > 0 && videos < zh);
  await p.click('#api-in [data-set=videos]');
  await p.waitForFunction(() => /in=videos/.test(location.hash));
  await p.waitForFunction((n) => new RegExp(`共 ${n} 条`).test(document.querySelector('#api-status').textContent), videos);
  assert.deepEqual([...new Set(await p.locator('.api-kind').allTextContents())], ['videos']);
  assert.match(await text(p, '#api-code'), /search\("DFT", \{ datasets: \["videos"\], limit: 6 \}\)/);
  await p.click('.api-tabs [data-tab=py]');
  assert.match(await text(p, '#api-code'), /words = "DFT"\.lower\(\)\.split\(\)[\s\S]*for name in \["videos"\]/);
  await p.click('.api-tabs [data-tab=curl]');
  assert.match(await text(p, '#api-code'), /^curl -s https:\/\/molastria\.com\/api\/v1\/videos\.json \| jq -r --arg w0 'dft' /);
  await p.click('.api-copy[data-copy=api-code]');
  assert.match(await p.evaluate(() => window.__copied), /^curl -s /);
  assert.match(await text(p, '.api-copy[data-copy=api-code]'), /已复制/);
  // A result shows its raw entry; its title goes to the resource itself.
  await p.click('.api-hit summary');
  assert.match(await text(p, '.api-hit details[open] pre'), /"platform": "(youtube|bilibili)"/);
  assert.match(await p.getAttribute('.api-hit-title', 'href'), /^https:\/\/(www\.youtube\.com|www\.bilibili\.com)\//);
  // The address restores the search (embed cards link here this way); nonsense finds nothing, without errors.
  await go(p, '/api/index.html#q=orca&in=resources');
  await p.waitForSelector('.api-hit');
  assert.equal(await p.inputValue('#api-q'), 'orca');
  assert.equal(await text(p, '.api-hit-title'), 'ORCA');
  assert.equal(await p.getAttribute('#api-in [data-set=resources]', 'aria-pressed'), 'true');
  await p.fill('#api-q', 'zzzz-nothing');
  await p.waitForFunction(() => /没有找到/.test(document.querySelector('#api-status').textContent));
  assert.equal(await p.locator('.api-hit').count(), 0);
  await p.click('#api-tries [data-try] >> nth=1');
  await p.waitForSelector('.api-hit');
  assert.equal(await p.inputValue('#api-q'), 'ORCA');
  await finish(p);
});

check('API keys on the account page: made once and shown once, listed by prefix, revoked', async () => {
  const p = await open();
  await p.addInitScript(() => { navigator.clipboard.writeText = (t) => { window.__copied = t; return Promise.resolve(); }; });
  await go(p, '/pro/account.html');
  await signIn(p, 'keys@example.com');
  await p.waitForSelector('#key-list .acct-empty');
  assert.ok(await p.isHidden('#key-new'));
  assert.match(await text(p, '#keys-card .acct-sub'), /RTX 2080，尽力而为，可能离线/);
  await p.fill('#key-name', 'lab workstation');
  await p.click('#key-form button');
  await p.waitForSelector('#key-new:not([hidden])');
  const key = await text(p, '#key-value');
  assert.match(key, /^mola_[A-Za-z0-9_-]{43}$/);
  assert.match(await text(p, '#key-new'), /只显示这一次/);
  await p.click('#key-copy');
  assert.equal(await p.evaluate(() => window.__copied), key);
  assert.match(await text(p, '#key-list li'), new RegExp(`^${key.slice(0, 10)}…撤销lab workstation · .+生成 · 还没用过$`));
  assert.ok(!(await text(p, '#key-list')).includes(key), 'the list shows the prefix only');
  // The key works from a program, and that shows as used.
  const me = await p.request.get(`${API}/v1/me`, { headers: { Authorization: `Bearer ${key}`, Origin: 'https://elsewhere.example' } });
  assert.deepEqual([me.status(), (await me.json()).tier, me.headers()['access-control-allow-origin']], [200, 'free', '*']);
  // After a reload the key is gone for good; the list stays.
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForSelector('#key-list li code');
  assert.ok(await p.isHidden('#key-new'));
  assert.ok(!(await p.content()).includes(key), 'the key is nowhere on the page after a reload');
  assert.ok(!(await p.evaluate(() => JSON.stringify({ ...localStorage }))).includes(key), 'and not in the browser storage');
  assert.match(await text(p, '#key-list li'), /最近使用/);
  // Usage: nothing computed yet, then one job with the key (a frequency job costs 3 uses). The molecule is not shown, because it is not kept.
  assert.match(await text(p, '#key-usage-line'), /^今天还没用过，每天 \d+ 次，网站上算的和用 key 算的加在一起。$/);
  assert.ok(await p.isHidden('#key-jobs-box'));
  const sent = await p.request.post(`${API}/v1/jobs`, { data: { smiles: 'CC(=O)Oc1ccccc1C(=O)O', job: 'freq', model: 'ani-2x' }, headers: { Authorization: `Bearer ${key}` } });
  assert.deepEqual([sent.status(), (await sent.json()).cost], [202, 3]);
  await p.reload({ waitUntil: 'networkidle' });
  await p.waitForSelector('#key-jobs tr');
  assert.match(await text(p, '#key-usage-line'), /^已用 3 \/ \d+ 次，网站上算的和用 key 算的加在一起；.+重新计数。$/);
  assert.match(await text(p, '#key-jobs tr'), new RegExp(`${key.slice(0, 10)}…lab workstationani-2x振动频率与热化学3$`));
  assert.match(await text(p, '#key-list li'), /过去 24 小时用了 3 次/);
  assert.match(await text(p, '#key-usage'), /不记录你算的分子/);
  assert.ok(!(await p.content()).includes('CC(=O)O'), 'the molecule is nowhere on the page');
  // English
  await go(p, '/pro/account.html?lang=en');
  await p.waitForFunction(() => !document.documentElement.dataset.i18n);
  await p.waitForSelector('#key-list li code');
  await p.waitForSelector('#key-jobs tr');
  assert.ok(!HAN.test(await p.innerText('#keys-card')), 'the API key card is fully in English');
  assert.match(await p.innerText('#keys-card'), /best effort.*may be offline[\s\S]*Revoke[\s\S]*Last used[\s\S]*3 of \d+ uses[\s\S]*Vibrational frequencies/);
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the usage table does not push the page sideways at phone width');
  await p.setViewportSize({ width: 1280, height: 900 });
  await go(p, '/pro/account.html?lang=zh');
  await p.waitForSelector('#key-list li code');
  // Three at most; revoking stops the key at once.
  for (let i = 0; i < 2; i++) { await p.click('#key-form button'); await p.waitForFunction((n) => document.querySelectorAll('#key-list li code').length === n, i + 2); }
  await p.click('#key-form button');
  await p.waitForFunction(() => /最多 3 个 API key/.test(document.querySelector('#key-msg').textContent));
  await p.click('#key-list li:first-child [data-key]'); // the confirm dialog is accepted
  await p.waitForFunction(() => document.querySelectorAll('#key-list li code').length === 2);
  assert.match(await text(p, '#key-msg'), /已撤销 mola_/);
  assert.equal((await p.request.get(`${API}/v1/me`, { headers: { Authorization: `Bearer ${key}` } })).status(), 401);
  // Signing out clears the card.
  await p.click('#signout');
  await p.waitForSelector('#acct-login:not([hidden])');
  assert.equal(await p.locator('#key-list li').count(), 0);
  assert.ok(await p.isHidden('#key-usage'), 'and the usage with it');
  await finish(p);
});

check('cloud sync: two devices on one account merge favourites and progress, an open page is told to reload, the panel shows it, English, wiping the cloud copy', async () => {
  const email = 'sync-e2e@example.com';
  const laptop = await open(), phone = await open({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
  // The laptop has favourites and a self-check from before signing in.
  await go(laptop, '/pro/account.html');
  await laptop.evaluate(() => { localStorage.setItem('chemresearch-saved', JSON.stringify(['pyscf', 'orca'])); localStorage.setItem('molastria-qp-progress', JSON.stringify({ c1: true })); });
  await signIn(laptop, email);
  await laptop.waitForSelector('#sync-card:not([hidden])');
  const { default: SyncCore } = await import(pathToFileURL(join(ROOT, 'public/sync/sync-core.js')));
  assert.equal(await laptop.locator('#sync-list li').count(), Array.isArray(SyncCore.KEYS) ? SyncCore.KEYS.length : Object.keys(SyncCore.KEYS).length, 'every synced record is listed');
  assert.match(await text(laptop, '#sync-card'), /不同步/);
  assert.equal(await text(laptop, '#sync-toggle'), '打开云同步');
  await laptop.click('#sync-toggle');
  await laptop.waitForFunction(() => /已打开/.test(document.getElementById('sync-msg').textContent));
  assert.match(await text(laptop, '#sync-line'), /上次同步：.*已用 \d+ KB \/ 1\.0 MB/);
  // The phone signs in with its own favourites, and gets the laptop's.
  await go(phone, '/pro/account.html');
  await phone.evaluate(() => localStorage.setItem('chemresearch-saved', JSON.stringify(['cp2k'])));
  await signIn(phone, email);
  await phone.click('#sync-toggle');
  await phone.waitForFunction(() => /已打开/.test(document.getElementById('sync-msg').textContent));
  assert.match(await text(phone, '#sync-msg'), /取回了 2 份记录/);
  const saved = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('chemresearch-saved')).sort());
  assert.deepEqual(await saved(phone), ['cp2k', 'orca', 'pyscf']);
  assert.deepEqual(await phone.evaluate(() => JSON.parse(localStorage.getItem('molastria-qp-progress'))), { c1: true });
  // The laptop is on the home page (which holds the favourites in memory) when the phone removes one.
  await go(laptop, '/index.html');
  await laptop.waitForFunction(() => window.MolAstriaSync && window.MolAstriaSync.status().state === 'ok');
  await laptop.evaluate(() => window.MolAstriaSync.now());
  assert.deepEqual(await saved(laptop), ['cp2k', 'orca', 'pyscf']);
  assert.equal(await laptop.locator('.cr-sync-bar').count(), 1, 'the open page is told to reload');
  await phone.evaluate(() => { localStorage.setItem('chemresearch-saved', JSON.stringify(['cp2k', 'pyscf'])); return window.MolAstriaSync.now(); });
  await laptop.evaluate(() => window.MolAstriaSync.now());
  assert.deepEqual(await saved(laptop), ['cp2k', 'pyscf'], 'orca stays removed');
  // The header's account panel shows that it is on.
  await laptop.click('#cr-acct');
  await laptop.waitForSelector('#cr-acct-pop:not([hidden])');
  assert.match(await laptop.innerText('#cr-acct-pop'), /云同步\s*已打开 · 刚刚同步/);
  // English, at phone width, in the dark.
  await go(phone, '/pro/account.html?lang=en#sync-card');
  await phone.waitForFunction(() => document.documentElement.lang === 'en' && !document.documentElement.dataset.i18n);
  await phone.waitForSelector('#sync-list li');
  assert.ok(!HAN.test(await phone.innerText('#sync-card')), 'the sync card is fully in English');
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll at phone width');
  // Wiping the cloud copy keeps the local records and switches this device off.
  await go(laptop, '/pro/account.html?lang=zh#sync-card');
  await laptop.waitForSelector('#sync-wipe:not([hidden])');
  await laptop.click('#sync-wipe'); // the confirm dialog is accepted
  await laptop.waitForFunction(() => /云端副本已删除/.test(document.getElementById('sync-msg').textContent));
  assert.equal(await text(laptop, '#sync-toggle'), '打开云同步');
  assert.deepEqual(await saved(laptop), ['cp2k', 'pyscf']);
  const token = await laptop.evaluate(() => localStorage.getItem('molastria-session'));
  const cloud = await (await laptop.request.get(`${API}/sync`, { headers: { Origin: SITE, Authorization: `Bearer ${token}` } })).json();
  assert.deepEqual(cloud.versions, {});
  await finish(laptop);
  await finish(phone);
});

check('compute API on the docs page: is the computer on and how often it was, a job with a key, code that follows the choice (Python client first), MACE-OFF23 refused, English', async () => {
  const p = await open();
  // A key, made the way the account page makes one.
  const post = async (path, data, token) => (await p.request.post(API + path, { data, headers: { Origin: SITE, ...(token ? { Authorization: `Bearer ${token}` } : {}) } })).json();
  const { devCode } = await post('/auth/start', { email: 'compute@example.com' });
  const { token } = await post('/auth/verify', { email: 'compute@example.com', code: devCode });
  const { key } = await post('/keys', { name: 'e2e' }, token);
  await go(p, '/api/index.html#compute');
  await p.waitForSelector('#gpu-live[data-state=on]');
  assert.match(await text(p, '#gpu-text'), /现在在线/);
  assert.match(await text(p, '.api-gpu'), /算力是站长电脑上的 RTX 2080，尽力而为，可能离线/);
  // The record of the last 7 days: the local service probed once when it started, so today has a sample and the days before have none.
  await p.waitForSelector('#gpu-uptime:not([hidden])');
  assert.equal(await p.locator('#gpu-days .api-upday').count(), 7);
  assert.match(await text(p, '#gpu-ratio'), /^最近 7 天在线 100%，每 15 分钟探测一次，日期按 UTC。$/);
  assert.match(await p.getAttribute('#gpu-days .api-upday:last-child', 'title'), /^\d+月\d+日：在线 100%$/);
  assert.match(await p.getAttribute('#gpu-days .api-upday:first-child', 'title'), /：没有记录$/);
  const status = await (await p.request.get(`${API}/v1/status`, { headers: { Origin: 'https://elsewhere.example' } })).json();
  assert.deepEqual([status.online, status.uptime.samples, status.uptime.days.length], [true, 1, 7], 'the same record is public, without a key');
  assert.equal(await p.locator('#run-jobs tr').count(), 21);
  assert.match(await text(p, '#run-jobs tr:nth-child(20)'), /^crystal周期晶体能量、力和应力/);
  assert.match(await text(p, '#run-jobs tr:nth-child(19)'), /^docseg整页找结构（DECIMER/);
  assert.match(await text(p, '#run-jobs tr:nth-child(5)'), /^scan二面角扫描5atoms 必填 start end points$/);
  assert.match(await text(p, '#run-jobs tr:last-child'), /^adsgenDBCata 合金表面吸附结构/, 'the DBCata lane, open since 2026-11-22');
  const models = await p.locator('#run-model option').evaluateAll((os) => os.map((o) => o.value));
  assert.equal(models.length, 15); // ten machine-learning potentials, the four xTB models (#123) and AIMNet2
  assert.ok(!models.some((m) => m.startsWith('mace')), 'the SMILES form offers no MACE model');
  // The code follows the form and never holds the key.
  await p.fill('#run-key', key);
  await p.fill('#run-smiles', 'c1ccccc1O');
  await p.selectOption('#run-model', 'ani-2x');
  assert.deepEqual(await p.locator('#run-job option').evaluateAll((os) => os.map((o) => o.value)), ['opt', 'sp', 'freq', 'conf', 'md'], 'ANI-2x: neutral molecules only, so no ionisation energy');
  await p.selectOption('#run-job', 'freq');
  // The first tab is the one-file Python client, which the site serves.
  assert.match(await text(p, '#run-code'), /curl -O https:\/\/molastria\.com\/api\/v1\/molastria\.py[\s\S]*molastria\.Compute\(\)[\s\S]*\.run\(smiles="c1ccccc1O", model="ani-2x", job="freq"\)/);
  const client = await p.request.get(`${SITE}/api/v1/molastria.py`);
  assert.ok(client.ok() && /^__version__ = "\d+\.\d+\.\d+"$/m.test(await client.text()), 'molastria.py is served');
  await p.click('#run-tabs [data-tab=py]');
  assert.match(await text(p, '#run-code'), /call\("\/jobs", \{"smiles": "c1ccccc1O", "model": "ani-2x", "job": "freq"\}\)/);
  await p.click('#run-tabs [data-tab=js]');
  assert.match(await text(p, '#run-code'), /call\('\/jobs', \{ smiles: 'c1ccccc1O', model: 'ani-2x', job: 'freq' \}\)/);
  await p.click('#run-tabs [data-tab=curl]');
  assert.match(await text(p, '#run-code'), /-d '\{"smiles":"c1ccccc1O","model":"ani-2x","job":"freq"\}'/);
  assert.match(await text(p, '#api-code'), /import \{ search \}/, 'the search example above keeps its own tab');
  for (const tab of ['client', 'py', 'js', 'curl']) { await p.click(`#run-tabs [data-tab=${tab}]`); assert.ok(!(await text(p, '#run-code')).includes(key), `${tab}: no key in the code`); }
  // Run it: queued, running, done, with what is left today.
  await p.click('#run-go');
  await p.waitForSelector('#run-result:not([hidden])', { timeout: 15000 });
  const job = JSON.parse(await text(p, '#run-result'));
  assert.deepEqual([job.status, job.result.job, job.result.model, job.result.smiles, job.result.frequencies_cm1.length], ['done', 'freq', 'ani-2x', 'c1ccccc1O', 4]);
  assert.match(await text(p, '#run-status'), /^算完了。今天还剩 \d+ 次计算。$/);
  assert.ok(!(await p.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + location.href)).includes(key), 'the key stays in memory');
  // A bad key, and a model the API does not offer.
  await p.fill('#run-key', 'not-a-key');
  await p.click('#run-go');
  assert.match(await text(p, '#run-status'), /先填一个 API key/);
  await p.fill('#run-key', `mola_${'A'.repeat(43)}`);
  await p.click('#run-go');
  await p.waitForFunction(() => /无效或已撤销/.test(document.querySelector('#run-status').textContent));
  const mace = await p.request.post(`${API}/v1/jobs`, { data: { smiles: 'CCO', job: 'opt', model: 'mace-off23-small', academic: true }, headers: { Authorization: `Bearer ${key}` } });
  assert.deepEqual([mace.status(), (await mace.json()).error.code], [403, 'licence']);
  // Offline: said plainly.
  await p.route('**/uma/health', (r) => r.fulfill({ json: { online: false } }));
  await go(p, '/api/index.html?lang=en#compute');
  await p.waitForFunction(() => !document.documentElement.dataset.i18n);
  await p.waitForSelector('#gpu-live[data-state=off]');
  assert.match(await text(p, '#gpu-text'), /offline right now/);
  assert.match(await text(p, '.api-gpu'), /RTX 2080.*best effort.*may be offline/);
  assert.match(await text(p, '#run-jobs tr:nth-child(20)'), /^crystalPeriodic crystal/);
  assert.match(await text(p, '#run-jobs tr:nth-child(5)'), /^scanDihedral scan5atoms required/);
  assert.ok(!HAN.test(await p.evaluate(() => { const out = []; for (let n = document.getElementById('compute'); n; n = n.nextElementSibling) out.push(n.innerText); return out.join('\n'); })), 'the compute section is fully in English');
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll at phone width');
  await finish(p);
});

check('open data API: embed card (builder preview and snippet, a bare script tag on another page, dark theme, English, no style leaks)', async () => {
  const p = await open();
  await go(p, '/api/index.html');
  const card = (sel, q) => p.evaluate(([s, inner]) => { const r = document.querySelector(s)?.shadowRoot; return inner ? [...(r?.querySelectorAll(inner) || [])].map((n) => n.textContent) : !!r; }, [sel, q]);
  await p.waitForFunction(() => document.querySelector('#api-preview').shadowRoot?.querySelectorAll('li').length === 4);
  assert.match(await text(p, '#api-snippet'), /^<script async src="https:\/\/molastria\.com\/api\/embed\.js" data-q="机器学习势" data-limit="4"><\/script>$/);
  await p.fill('#api-embed-form [name=q]', 'ORCA');
  await p.selectOption('#api-embed-form [name=dataset]', 'resources');
  await p.fill('#api-embed-form [name=limit]', '2');
  await p.selectOption('#api-embed-form [name=lang]', 'en');
  await p.selectOption('#api-embed-form [name=theme]', 'dark');
  await p.waitForFunction(() => document.querySelector('#api-preview').shadowRoot?.querySelectorAll('li').length === 2 && document.querySelector('#api-preview').dataset.theme === 'dark');
  assert.equal((await card('#api-preview', '.t'))[0], 'ORCA');
  assert.deepEqual([...new Set(await card('#api-preview', '.k'))], ['Resource']);
  assert.match((await card('#api-preview', 'footer'))[0], /See all \d+ on MolAstria.*Data: MolAstria open data API.*CC BY 4\.0/);
  assert.match(await text(p, '#api-snippet'), /data-q="ORCA" data-dataset="resources" data-limit="2" data-lang="en" data-theme="dark"/);
  // On someone else's page: one script tag, the card appears after it and the page's own CSS does not reach inside.
  await go(p, '/offline.html');
  await p.evaluate(() => {
    document.head.insertAdjacentHTML('beforeend', '<style>a{color:rgb(255,0,0)!important} li{padding:99px!important}</style>');
    const s = Object.assign(document.createElement('script'), { src: '/api/embed.js' });
    Object.assign(s.dataset, { q: '密度泛函', dataset: 'journals,videos', limit: '3', title: 'DFT 入门' });
    document.body.append(s);
  });
  await p.waitForFunction(() => document.querySelector('.molastria-embed')?.shadowRoot?.querySelectorAll('li').length === 3);
  assert.equal((await card('.molastria-embed', 'header span'))[0], 'DFT 入门');
  assert.ok((await card('.molastria-embed', '.k')).every((k) => k === '期刊' || k === '视频'));
  const style = await p.evaluate(() => { const r = document.querySelector('.molastria-embed').shadowRoot; return [getComputedStyle(r.querySelector('a')).color, getComputedStyle(r.querySelector('li')).paddingTop]; });
  assert.notEqual(style[0], 'rgb(255, 0, 0)'); assert.equal(style[1], '12px');
  assert.ok(await p.evaluate(() => [...document.querySelector('.molastria-embed').shadowRoot.querySelectorAll('a')].every((a) => /^https:\/\//.test(a.href) && a.rel === 'noopener')));
  // Nothing matches: says so instead of an empty box.
  await p.evaluate(() => window.MolAstriaEmbed.render(document.querySelector('.molastria-embed'), { q: 'zzzz-nothing', lang: 'en' }));
  await p.waitForFunction(() => /Nothing matches/.test(document.querySelector('.molastria-embed').shadowRoot.querySelector('.state')?.textContent));
  await finish(p);
});

// Compare the camera, not the announcement. 3Dmol.zoomTo alone leaves rotation
// and any camera-relative translation in place.
async function check3DmolControls(page, selector) {
  const stage = page.locator(selector);
  const view = () => stage.evaluate((el) => {
    const viewer = el.closest('.m3-box')?.m3?.viewer ?? window.MolAstriaWorkbench.view.viewer;
    return viewer.getView().map(n => Number(n.toFixed(6)));
  });
  await stage.focus();
  const initial = await view();
  await page.keyboard.press('ArrowRight');
  const rotated = await view();
  assert.notDeepEqual(rotated.slice(4), initial.slice(4), 'Arrow rotates the model');
  await page.keyboard.press('Shift+ArrowUp');
  const moved = await view();
  assert.notDeepEqual(moved.slice(0, 3), rotated.slice(0, 3), 'Shift+Arrow pans');
  assert.deepEqual(moved.slice(4), rotated.slice(4), 'panning preserves orientation');
  await page.keyboard.press('=');
  assert.notEqual((await view())[3], moved[3], 'zoom changes camera distance');
  await page.keyboard.press('Home');
  assert.deepEqual(await view(), initial, 'Home restores position, zoom and orientation');
  await page.keyboard.press('Tab');
  const buttons = page.locator(selector + ' + .mw-canvas-ctl button');
  assert.ok(await buttons.first().evaluate(el => el === document.activeElement), 'Tab leaves the stage');
  await buttons.first().click();
  assert.notDeepEqual((await view()).slice(4), initial.slice(4), 'pointer rotates the model');
  await buttons.last().click();
  assert.deepEqual(await view(), initial, 'the reset button also restores the view');
}

check('3D molecule viewer and sketcher: the model API sample turns in 3D, the sketcher hands the SMILES back', async () => {
  const p = await open();
  await go(p, '/models/index.html');
  await p.check('input[name=m-mode][value=xyz]');
  await p.click('#m-xyz-sample');
  await p.click('#m-xyz-3d .m3-open');
  await p.waitForSelector('#m-xyz-3d[data-ready=true]', { timeout: 30000 });
  assert.match(await text(p, '#m-xyz-3d .m3-info'), /H2O · 3 个原子/);
  assert.ok(await p.evaluate(() => document.querySelector('#m-xyz-3d canvas').width > 300), '3Dmol.js drew on a canvas');
  await check3DmolControls(p, '#m-xyz-3d .m3-stage');
  await p.selectOption('#m-xyz-3d .m3-bar select', 'sphere');
  // The sketcher opens with the current SMILES drawn and gives back the same molecule.
  await p.check('input[name=m-mode][value=smiles]').catch(() => {});
  await p.waitForFunction(() => /C3H3FO3/.test(document.getElementById('m-check').textContent), null, { timeout: 30000 });
  const before = await p.inputValue('#m-smiles');
  await p.click('.sk-open');
  await p.waitForSelector('.sk-dialog[data-ready=true]', { timeout: 30000 });
  await p.click('.sk-ok');
  await p.waitForFunction(() => !document.querySelector('.sk-dialog').open, null, { timeout: 10000 });
  assert.ok((await p.inputValue('#m-smiles')).length >= before.length - 2, 'a SMILES came back');
  await p.waitForFunction(() => /C3H3FO3/.test(document.getElementById('m-check').textContent), null, { timeout: 10000 });
  await finish(p);
});

check('quantum biology structure gallery: six PDB structures, the first loads when scrolled to, buttons switch', async () => {
  const cif = ['data_MINI', 'loop_', ...'group_PDB id type_symbol label_atom_id label_alt_id label_comp_id label_asym_id label_entity_id label_seq_id pdbx_PDB_ins_code Cartn_x Cartn_y Cartn_z occupancy B_iso_or_equiv auth_seq_id auth_comp_id auth_asym_id auth_atom_id pdbx_PDB_model_num'.split(' ').map((k) => `_atom_site.${k}`),
    'ATOM 1 N N . GLY A 1 1 ? 0.000 0.000 0.000 1.00 10.00 1 GLY A N 1', 'ATOM 2 C CA . GLY A 1 1 ? 1.458 0.000 0.000 1.00 10.00 1 GLY A CA 1',
    'ATOM 3 C C . GLY A 1 1 ? 2.009 1.420 0.000 1.00 10.00 1 GLY A C 1', 'ATOM 4 O O . GLY A 1 1 ? 1.251 2.390 0.000 1.00 10.00 1 GLY A O 1',
    'HETATM 5 FE FE . FE2 B 2 . ? 4.000 5.000 1.000 1.00 10.00 901 FE2 A FE 1', ''].join('\n');
  for (const lang of ['', '?lang=en']) {
    const p = await open({ viewport: { width: lang ? 390 : 1280, height: 900 }, colorScheme: lang ? 'dark' : 'light' });
    const asked = [];
    await p.context().route('https://files.rcsb.org/**', (r) => { asked.push(r.request().url()); return r.fulfill({ body: cif, headers: { 'access-control-allow-origin': '*' } }); });
    await go(p, `/quantum/biology/index.html${lang}`);
    assert.equal(await p.locator('.qb-struct-btn').count(), 6);
    assert.equal(asked.length, 0, 'nothing downloads before the gallery is on screen');
    await p.locator('#qb-structures').scrollIntoViewIfNeeded();
    await p.waitForSelector('#qb-struct-3d[data-ready=true]', { timeout: 30000 });
    await p.click('.qb-struct-btn[data-pdb="3PZW"]');
    await p.waitForFunction(() => document.querySelector('.qb-struct-btn[data-pdb="3PZW"]').getAttribute('aria-pressed') === 'true');
    assert.ok(asked.some((u) => /3PZW/i.test(u)), 'the chosen entry is fetched from RCSB');
    assert.match(await text(p, '#qb-struct-text'), lang ? /[A-Za-z]{4}/ : /[一-鿿]/);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
    await finish(p);
  }
});

check('quantum algorithms circuit: rotation gates, mid-circuit measurement, step through columns, Bloch spheres', async () => {
  const p = await open({ viewport: { width: 1360, height: 900 } });
  await go(p, '/quantum/algorithms/index.html');
  // Teleportation: after the whole circuit, q2 carries the pure state that started on q0.
  await p.selectOption('#c-preset', 'teleport');
  assert.equal(await p.locator('#c-bloch .qa-bl').count(), 3);
  assert.deepEqual(await p.$$eval('#c-bloch figcaption', (x) => x.map((y) => y.textContent)), ['q0 · |r| 0.00', 'q1 · |r| 0.00', 'q2 · |r| 1.00']);
  assert.match(await text(p, '#c-read'), /测量分支数/);
  // Step back to after column 5: q0 is still partly coherent, q2 is not yet.
  await p.fill('#c-step', '5'); await p.dispatchEvent('#c-step', 'input');
  assert.match(await text(p, '#c-step-o'), /5/);
  assert.equal(await p.locator('#c-grid .qa-after').count() > 0, true, 'later columns are greyed');
  assert.deepEqual(await p.$$eval('#c-bloch figcaption', (x) => x.map((y) => y.textContent)), ['q0 · |r| 0.45', 'q1 · |r| 0.00', 'q2 · |r| 0.00']);
  // Rx(π/2) on |0⟩ gives 50 % / 50 %.
  await p.selectOption('#c-preset', 'rotation');
  assert.equal(await p.locator('#c-bars .qa-bar:not([data-zero])').count(), 2);
  assert.match(await text(p, '#c-bars'), /50\.0%[\s\S]*50\.0%/);
  // A rotation gate placed by hand keeps its angle through a reload.
  await p.click('#c-clear');
  await p.fill('#c-angle', '1'); await p.dispatchEvent('#c-angle', 'input');
  await p.click('.qa-pal[data-g=Ry]'); await p.click('.qa-cell[data-q="0"][data-c="0"]');
  assert.match(await text(p, '#c-bars'), /\|1⟩[\s\S]*100\.0%|\|10?⟩[\s\S]*100\.0%/);
  await p.reload();
  assert.match(await text(p, '#c-grid'), /Ry/);
  await p.click('#c-clear');
  await finish(p);
});

check('resource catalogue: 253 entries, the 2026-11-10 additions are searchable in both languages', async () => {
  const p = await open();
  await go(p, '/atlas/index.html');
  assert.match(await text(p, '.filter[data-filter=all]'), /253/);
  await p.fill('#search', 'PySCF');
  await p.waitForTimeout(300);
  assert.match(await text(p, 'main'), /Apache-2.0/);
  await p.fill('#search', 'Quirk');
  await p.waitForTimeout(300);
  assert.match(await text(p, 'main'), /Quirk/);
  for (const [q, lic] of [['Environ', /GPL-2\.0/], ['VOTCA', /Apache-2\.0/]]) { // 2026-11-12 content-gap additions
    await p.fill('#search', q);
    await p.waitForTimeout(300);
    assert.match(await text(p, 'main'), lic, q);
  }
  await finish(p);
  const e = await open();
  await go(e, '/index.html?lang=en');
  await e.waitForFunction(() => document.getElementById('stat-atlas').textContent === '253', null, { timeout: 5000 }); // the figure counts up when it comes into view
  await finish(e);
});

check('code desk: inputs for nine programs, spin check, output reader, software check-up (mocked APIs), code search links, English', async () => {
  const p = await open({ acceptDownloads: true });
  const ctx = p.context();
  await ctx.route('https://pypi.org/pypi/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ info: { name: 'pyscf', version: '2.15.0', summary: 'PySCF', license: 'Apache-2.0', requires_python: '>=3.9', project_urls: { Repository: 'https://github.com/pyscf/pyscf' }, classifiers: [] }, urls: [{ upload_time_iso_8601: '2026-11-05T05:41:29Z' }] }) }));
  await ctx.route('https://api.osv.dev/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' }));
  await ctx.route('https://api.github.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ full_name: 'pyscf/pyscf', html_url: 'https://github.com/pyscf/pyscf', stargazers_count: 1720, pushed_at: '2026-11-10T02:30:05Z', archived: false, license: { spdx_id: 'Apache-2.0' } }) }));
  await ctx.route('https://archive.softwareheritage.org/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ date: '2026-10-30T12:00:00Z', status: 'full' }) }));
  await go(p, '/code/index.html');
  assert.match(await text(p, '#in-status'), /H2O · 3 个原子 · 10 个电子/);
  assert.match(await text(p, '#in-code'), /dft\.RKS\(mol\)/);
  await p.fill('#in-mult', '2');
  assert.equal(await p.getAttribute('#in-status', 'data-bad'), 'true');
  assert.equal(await p.isDisabled('#in-copy'), true);
  await p.click('[data-sample=o2]');
  await p.selectOption('#in-task', 'optfreq');
  await p.click('[data-prog=xtb]');
  assert.equal(await text(p, '#in-run'), 'xtb o2.xyz --ohess --gfn 2 --chrg 0 --uhf 2');
  await p.click('[data-prog=orca]');
  assert.match(await text(p, '#in-code'), /! B3LYP def2-SVP UKS Opt Freq[\s\S]*\* xyz 0 3/);
  const dl = p.waitForEvent('download');
  await p.click('#in-save');
  assert.equal((await dl).suggestedFilename(), 'o2.inp');
  await p.click('[data-prog=qcschema]');
  assert.match(await text(p, '#in-code'), /qcschema_optimization_input/);
  // 读输出
  await p.click('#t-output');
  await p.click('#out-demo');
  assert.match(await text(p, '#out-result'), /ORCA[\s\S]*-114\.50123046 Eh[\s\S]*1 个虚频/);
  await p.click('.cd-diff summary');
  await p.fill('#d-e2', '-114.4');
  assert.match(await text(p, '#d-out'), /kcal\/mol/);
  // 软件体检
  await p.click('#t-check');
  await p.waitForSelector('#ck-swh .ok');
  assert.match(await text(p, '#ck-out'), /pyscf 2\.15\.0[\s\S]*最新版本没有已知漏洞[\s\S]*Apache-2\.0[\s\S]*1,720[\s\S]*已存档/);
  assert.match(await text(p, '#lic-table'), /GPL[\s\S]*不行/);
  // 搜代码
  await p.click('#t-search');
  const gh = await p.getAttribute('[data-engine=github]', 'href');
  assert.match(decodeURIComponent(gh), /def get_veff \(repo:pyscf\/pyscf OR/);
  await p.uncheck('#sr-chem');
  assert.doesNotMatch(decodeURIComponent(await p.getAttribute('[data-engine=github]', 'href')), /repo:/);
  // 刷新后回到同一个标签和分子
  await p.reload({ waitUntil: 'networkidle' });
  assert.equal(await p.evaluate(() => document.body.dataset.tab), 'search');
  await finish(p);
  const e = await open();
  await go(e, '/code/index.html?lang=en#input');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  assert.match(await text(e, '.cd-tabs'), /Write inputs[\s\S]*Read outputs/);
  assert.match(await text(e, '#in-status'), /electrons/);
  assert.doesNotMatch(await e.evaluate(() => document.querySelector('main').innerText), /[㐀-鿿]/, 'no Chinese left on the input tab');
  await finish(e);
});

check('code desk: same-page hashchange switches tabs, triggers lazy check and chem initializers, scrolls ensemble, ignores unknown hashes', async () => {
  const p = await open();
  const ctx = p.context();
  let pypiCalls = 0;
  await ctx.route('https://pypi.org/pypi/**', (r) => { pypiCalls++; return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ info: { name: 'pyscf', version: '2.15.0', summary: 'PySCF', license: 'Apache-2.0', requires_python: '>=3.9', project_urls: { Repository: 'https://github.com/pyscf/pyscf' }, classifiers: [] }, urls: [{ upload_time_iso_8601: '2026-11-05T05:41:29Z' }] }) }); });
  await ctx.route('https://api.osv.dev/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{}' }));
  await ctx.route('https://api.github.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ full_name: 'pyscf/pyscf', html_url: 'https://github.com/pyscf/pyscf', stargazers_count: 1720, pushed_at: '2026-11-10T02:30:05Z', archived: false, license: { spdx_id: 'Apache-2.0' } }) }));
  await ctx.route('https://archive.softwareheritage.org/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ date: '2026-10-30T12:00:00Z', status: 'full' }) }));
  await go(p, '/code/index.html');
  assert.equal(await p.evaluate(() => document.body.dataset.tab), 'input');
  // #p-phonon
  await p.evaluate(() => { location.hash = '#p-phonon'; });
  await p.waitForFunction(() => document.body.dataset.tab === 'phonon');
  assert.equal(await p.getAttribute('#t-phonon', 'aria-selected'), 'true');
  assert.equal(await p.isVisible('#p-phonon'), true);
  assert.equal(await p.evaluate(() => location.hash), '#p-phonon');
  // #p-chem: RDKit table populates automatically
  await p.evaluate(() => { location.hash = '#p-chem'; });
  await p.waitForFunction(() => document.body.dataset.tab === 'chem');
  assert.equal(await p.isVisible('#p-chem'), true);
  assert.equal(await p.evaluate(() => location.hash), '#p-chem');
  await p.waitForFunction(() => /算了 6 个分子/.test(document.getElementById('ci-status').textContent), null, { timeout: 60000 });
  assert.equal(await p.locator('#ci-table tbody tr[data-i]').count(), 6);
  // #p-check: software check-up runs once automatically
  await p.evaluate(() => { location.hash = '#p-check'; });
  await p.waitForFunction(() => document.body.dataset.tab === 'check');
  assert.equal(await p.isVisible('#p-check'), true);
  assert.equal(await p.evaluate(() => location.hash), '#p-check');
  await p.waitForSelector('#ck-swh .ok');
  assert.match(await text(p, '#ck-out'), /pyscf 2\.15\.0/);
  assert.equal(pypiCalls, 1);
  // #ensemble: switches to output and shows ensemble block
  await p.evaluate(() => { location.hash = '#ensemble'; });
  await p.waitForFunction(() => document.body.dataset.tab === 'output');
  assert.equal(await p.isVisible('#p-output'), true);
  assert.equal(await p.isVisible('#ensemble'), true);
  assert.equal(await p.evaluate(() => location.hash), '#ensemble');
  // unknown hash: ignored, does not reset to input
  await p.evaluate(() => { location.hash = '#unknown-anchor'; });
  await p.waitForTimeout(50);
  assert.equal(await p.evaluate(() => document.body.dataset.tab), 'output');
  assert.equal(await p.isVisible('#p-output'), true);
  // non-prefixed tab hash (#search) and returning to #p-check does not re-fetch
  await p.evaluate(() => { location.hash = '#search'; });
  await p.waitForFunction(() => document.body.dataset.tab === 'search');
  assert.equal(await p.isVisible('#p-search'), true);
  await p.evaluate(() => { location.hash = '#p-check'; });
  await p.waitForFunction(() => document.body.dataset.tab === 'check');
  await p.waitForTimeout(50);
  assert.equal(pypiCalls, 1);
  await finish(p);
});

/** Serves OpenChemLib (the SMILES → 3D library the code desk loads from jsDelivr) from tools/e2e/node_modules. */
const OCL_DIST = join(ROOT, 'tools/e2e/node_modules/openchemlib/dist/');
async function localOCL(ctx, delay = 0) {
  const served = { 'openchemlib.js': 0, 'resources.json': 0 };
  await ctx.route(/^https:\/\/cdn\.jsdelivr\.net\/npm\/openchemlib@[\d.]+\/dist\/(openchemlib\.js|resources\.json)$/, async (r) => {
    const f = new URL(r.request().url()).pathname.split('/').pop();
    served[f]++;
    if (delay) await new Promise((ok) => setTimeout(ok, delay));
    await r.fulfill({ status: 200, contentType: f.endsWith('.json') ? 'application/json' : 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: readFileSync(join(OCL_DIST, f)) });
  });
  return served;
}

check('code desk: SMILES to 3D in a worker, frame picker, NWChem / CP2K / Q-Chem demos, English', async () => {
  const p = await open();
  const served = await localOCL(p.context());
  p.workerCount = 0;
  p.on('worker', () => { p.workerCount++; });
  await go(p, '/code/index.html');
  const embed = async (page, smiles) => {
    await page.fill('#in-smiles', smiles);
    await page.click('#in-embed');
    await page.waitForFunction(() => !document.getElementById('in-embed').disabled, null, { timeout: 60000 });
    return text(page, '#in-embed-status');
  };
  // L-alanine: several conformers, all the same enantiomer, sorted by MMFF94 energy
  assert.match(await embed(p, 'C[C@H](N)C(=O)O'), /搭了 \d+ 个构象，去掉重复的还剩 \d+ 个/);
  assert.equal(p.workerCount, 1, 'the force field runs in a Web Worker');
  assert.match(await text(p, '#in-status'), /C3H7NO2 · 13 个原子 · 48 个电子/);
  assert.match(await p.inputValue('#in-xyz'), /^13\nconformer 1\/\d+ from SMILES C\[C@H\]\(N\)C\(=O\)O \| MMFF94s\+ E = -?\d+\.\d{3} kcal\/mol\n/);
  assert.equal(await p.isVisible('#in-frame-row'), true);
  const n = await p.locator('#in-frame option').count();
  assert.ok(n >= 2, `${n} conformers`);
  const first = await text(p, '#in-code');
  await p.selectOption('#in-frame', String(n - 1));
  assert.notEqual(await text(p, '#in-code'), first, 'the input is written from the chosen frame');
  assert.match(await text(p, '#in-status'), /C3H7NO2/);
  assert.match(await text(p, '#in-embed-status'), new RegExp(`现在用的是第 ${n} 个，比最低的高 \\d+\\.\\d\\d kcal/mol`), 'the status follows the chosen frame');
  // pasting another multi-frame file starts again from its first frame
  await p.fill('#in-xyz', '3\nfirst\nO 0 0 0\nH 0 0.76 0.59\nH 0 -0.76 0.59\n3\nsecond\nO 0 0 0.1\nH 0 0.76 0.69\nH 0 -0.76 0.69\n3\nthird\nO 0 0 0.2\nH 0 0.76 0.79\nH 0 -0.76 0.79\n');
  assert.equal(await p.inputValue('#in-frame'), '0');
  assert.equal(await text(p, '#in-embed-status'), '', 'the SMILES status went with the molecule it described');
  await embed(p, 'C[C@H](N)C(=O)O');
  // charge and multiplicity come from the SMILES
  await embed(p, '[CH3]');
  assert.equal(await p.inputValue('#in-mult'), '2');
  assert.equal(await p.getAttribute('#in-status', 'data-bad'), 'false');
  assert.match(await text(p, '#in-embed-notes'), /未成对电子/);
  await embed(p, 'CC(=O)[O-]');
  assert.equal(await p.inputValue('#in-charge'), '-1');
  assert.equal(p.workerCount, 1, 'one worker for every run: the library stays loaded');
  // viewer/cdn-load.js downloads the files, the worker then takes them from the browser cache; a mocked route switches that cache off, so 2 here is 1 on a real page
  assert.deepEqual(served, { 'openchemlib.js': 2, 'resources.json': 2 }, 'OpenChemLib is downloaded once however many molecules are built');
  // an odd electron count OpenChemLib does not flag still gets an even multiplicity; a bare atom follows Hund's rule
  await embed(p, '[Cu+2]');
  assert.deepEqual([await p.inputValue('#in-mult'), await p.getAttribute('#in-status', 'data-bad')], ['2', 'false']);
  await embed(p, '[N]');
  assert.equal(await p.inputValue('#in-mult'), '4');
  assert.match(await text(p, '#in-embed-notes'), /洪特规则/);
  // a bracket atom OpenChemLib would give a hydrogen is refused, not silently changed
  assert.match(await embed(p, 'O=[N]=O'), /方括号里的 \[N\] 写明了 0 个氢，OpenChemLib 读成了 1 个/);
  // unspecified stereo is fixed and said; a bad SMILES is said and the coordinates stay
  await embed(p, 'CC(N)C(=O)O');
  assert.match(await text(p, '#in-embed-notes'), /1 处立体构型没写，按第一个搭出的结构定成了 \S*@/);
  const before = await p.inputValue('#in-xyz');
  assert.match(await embed(p, 'C1CC'), /这个 SMILES 读不出来：.*ring closure/);
  assert.equal(await p.getAttribute('#in-embed-status', 'data-bad'), 'true');
  assert.equal(await p.inputValue('#in-xyz'), before);
  // the sketcher button sits next to the SMILES box
  assert.equal(await p.isVisible('.cd-smi-row .sk-open'), true);
  // a sample clears the frames and the notes about the old molecule
  await p.click('[data-sample=water]');
  assert.equal(await p.isHidden('#in-frame-row'), true);
  assert.deepEqual([await text(p, '#in-embed-status'), await text(p, '#in-embed-notes')], ['', '']);
  // output demos for the three new readers
  await p.click('#t-output');
  await p.selectOption('#out-demo-prog', 'nwchem');
  assert.match(await text(p, '#out-result'), /NWChem[\s\S]*-76\.40702414 Eh[\s\S]*结构优化收敛[\s\S]*9\.673 eV[\s\S]*1710\.8 3721\.1 3844\.9/);
  await p.selectOption('#out-demo-prog', 'cp2k');
  assert.match(await text(p, '#out-result'), /CP2K[\s\S]*结构优化没有收敛/);
  await p.selectOption('#out-demo-prog', 'qchem');
  assert.match(await text(p, '#out-result'), /Q-Chem[\s\S]*1\.823 eV开壳层：HOMO 取 α、β 里较高的一个/);
  await p.selectOption('#out-demo-prog', 'orca');
  assert.match(await text(p, '#out-result'), /ORCA[\s\S]*1 个虚频/);
  // the library cannot load: the page says so and nothing breaks
  await p.click('#t-input');
  await p.context().unrouteAll();
  await p.context().route(/cdn\.jsdelivr\.net\/npm\/openchemlib/, (r) => r.abort());
  await p.evaluate(() => window.MolAstriaSmiles3D.stop(true)); // the idle worker holds the loaded copy; end it so a new one fetches again
  assert.match(await embed(p, 'CCO'), /没载入 OpenChemLib/);
  await finish(p);
  const e = await open();
  await localOCL(e.context());
  await go(e, '/code/index.html?lang=en#input');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  await embed(e, 'CC(N)C(=O)O'); // frames, a status line and a note showing
  assert.equal(await e.isVisible('#in-frame-row'), true);
  assert.doesNotMatch(await e.evaluate(() => document.querySelector('main').innerText), HAN, 'no Chinese left on the input tab with frames and notes');
  await e.click('#t-output');
  for (const k of ['nwchem', 'cp2k', 'qchem']) {
    await e.selectOption('#out-demo-prog', k);
    assert.doesNotMatch(await text(e, '#out-result'), HAN, `${k} result in English`);
  }
  await finish(e);
});

check('code desk: without module workers the SMILES runs in the page, and Stop still stops it', async () => {
  const p = await open({ init: { content: 'window.Worker = function () { throw new Error(\'no module workers\'); };' } });
  await localOCL(p.context(), 1500);
  await go(p, '/code/index.html');
  const before = await p.inputValue('#in-xyz');
  await p.fill('#in-smiles', 'CCO');
  await p.click('#in-embed');
  await p.waitForTimeout(300);
  await p.dispatchEvent('#in-embed-stop', 'click');
  await p.waitForFunction(() => !document.getElementById('in-embed').disabled);
  assert.equal(await text(p, '#in-embed-status'), '已停止。');
  await p.waitForTimeout(2500); // the library arrives after the stop: nothing may change
  assert.equal(await p.inputValue('#in-xyz'), before);
  assert.equal(await text(p, '#in-embed-status'), '已停止。');
  await p.fill('#in-smiles', 'CCN'); // and the next run works in the page
  await p.click('#in-embed');
  await p.waitForFunction(() => !document.getElementById('in-embed').disabled, null, { timeout: 60000 });
  assert.match(await p.inputValue('#in-xyz'), /from SMILES CCN/);
  await finish(p);
});

check('code desk: cheminformatics with RDKit (descriptors, Lipinski, SMARTS, similarity, CSV, Python), English', async () => {
  const p = await open({ acceptDownloads: true });
  await go(p, '/code/index.html#chem');
  assert.equal(await p.getAttribute('#t-chem', 'aria-selected'), 'true');
  await p.waitForFunction(() => /算了 6 个分子/.test(document.getElementById('ci-status').textContent), null, { timeout: 60000 });
  assert.equal(await p.locator('#ci-table tbody tr[data-i]').count(), 6);
  const aspirin = await text(p, '#ci-table tbody tr[data-i="0"]');
  assert.match(aspirin, /阿司匹林[\s\S]*C9H8O4[\s\S]*180\.16[\s\S]*1\.31[\s\S]*63\.6/); // RDKit: MW, Crippen cLogP, TPSA
  assert.match(await text(p, '#ci-detail'), /BSYNRYMUTXBXSQ-UHFFFAOYSA-N/);
  // a carboxylic acid SMARTS: aspirin, ibuprofen, salicylic acid
  await p.selectOption('#ci-smarts-pick', { label: '羧酸' });
  await p.waitForFunction(() => /3 个含有这个子结构/.test(document.getElementById('ci-status').textContent));
  // similarity to salicylic acid: itself first, Tanimoto 1
  await p.fill('#ci-ref', 'OC(=O)c1ccccc1O');
  await p.waitForFunction(() => /Tanimoto/.test(document.getElementById('ci-status').textContent));
  assert.match(await text(p, '#ci-table tbody tr[data-i="0"]'), /水杨酸[\s\S]*1\.000/);
  // a broken line is marked, the rest still computed
  await p.fill('#ci-list', 'CCO ethanol\nC1CC broken\n');
  await p.click('#ci-run');
  await p.waitForFunction(() => /有 1 行读不出 SMILES/.test(document.getElementById('ci-status').textContent));
  assert.equal(await p.locator('#ci-table tr.ci-bad').count(), 1);
  const dl = p.waitForEvent('download');
  await p.click('#ci-csv');
  const csv = readFileSync(await (await dl).path(), 'utf8');
  assert.match(csv, /^name,input_smiles,canonical_smiles,formula,inchikey,amw/);
  assert.match(csv, /ethanol,CCO,CCO,C2H6O,LFQSCWFLJHTTHZ-UHFFFAOYSA-N,46\.069/);
  await p.click('#ci-py');
  assert.match(await text(p, '#ci-pycode'), /pip install rdkit[\s\S]*\("CCO", "ethanol"\)[\s\S]*MolFromSmarts\("\[CX3\]\(=O\)\[OX2H1\]"\)[\s\S]*TanimotoSimilarity/);
  // the row hands its SMILES to the input tab
  await p.click('#ci-table tbody tr[data-i="0"]');
  await p.click('#ci-to3d');
  assert.equal(await p.getAttribute('#t-input', 'aria-selected'), 'true');
  assert.equal(await p.inputValue('#in-smiles'), 'CCO');
  await finish(p);
  const e = await open();
  await go(e, '/code/index.html?lang=en#chem');
  await e.waitForFunction(() => /6 molecules/.test(document.getElementById('ci-status').textContent), null, { timeout: 60000 });
  assert.match(await text(e, '#ci-table tbody tr[data-i="0"]'), /aspirin/);
  assert.doesNotMatch(await e.evaluate(() => document.getElementById('p-chem').innerText), /[㐀-鿿]/, 'no Chinese left on the cheminformatics tab');
  await finish(e);
});

check('code desk: quacc pipelines (recipe cards, batch sent to the fake computer, table, CSV, slabs chart, Psi4 and ORCA), English', async () => {
  const p = await open({ acceptDownloads: true });
  const posts = [];
  p.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/uma/jobs')) posts.push(JSON.parse(r.postData() || '{}')); });
  await go(p, '/code/index.html#quacc');
  assert.equal(await p.getAttribute('#t-quacc', 'aria-selected'), 'true');
  assert.equal(await p.locator('#qc-recipes [data-recipe]').count(), 4);
  await p.click('[data-recipe="relax_freq"]');
  assert.equal(await p.getAttribute('[data-recipe="relax_freq"]', 'aria-checked'), 'true');
  await p.click('#qc-sample');
  assert.match(await text(p, '#qc-count'), /共 5 个分子/);
  await p.waitForFunction(() => /用掉今天在线计算次数 15 次/.test(document.getElementById('qc-cost').textContent), null, { timeout: 30000 });
  assert.match(await text(p, '#qc-script'), /from quacc\.recipes\.tblite\.core import freq_job, relax_job[\s\S]*"\[CH3\]",/);
  await p.click('#qc-run');
  await p.waitForFunction(() => /^完成/.test(document.getElementById('qc-status').textContent), null, { timeout: 30000 });
  assert.equal(posts.at(-1).model, 'quacc-gfn2');
  assert.equal(posts.at(-1).job, 'qflow');
  assert.equal(posts.at(-1).params.recipe, 'relax_freq');
  assert.equal(posts.at(-1).params.items.length, 5);
  assert.equal(await p.locator('#qc-table tbody tr').count(), 5);
  assert.match(await text(p, '#qc-table tbody tr:first-child'), /ethanol[\s\S]*C2H6O[\s\S]*C2v/);
  assert.match(await text(p, '#qc-meta'), /成功 5\/5[\s\S]*测试用的假数据/);
  const dl = p.waitForEvent('download');
  await p.click('#qc-csv');
  const csv = readFileSync(await (await dl).path(), 'utf8');
  assert.match(csv, /^smiles,name,/);
  assert.match(csv, /\nCCO,ethanol,/);
  // a broken line is pointed out; more than 8 molecules turns the online button off
  await p.fill('#qc-list', 'CCO\n乙醇\n' + Array.from({ length: 8 }, (_, i) => 'C'.repeat(i + 1)).join('\n'));
  assert.match(await text(p, '#qc-count'), /不是 SMILES 的行：2[\s\S]*在线一批最多 8/);
  assert.equal(await p.isDisabled('#qc-run'), true);
  // Psi4 is single-point only; ORCA only gives a local script
  await p.click('[data-recipe="static"]');
  await p.selectOption('#qc-engine', 'psi4');
  assert.equal(await p.isVisible('#qc-basis'), true);
  assert.match(await text(p, '#qc-script'), /quacc\.recipes\.psi4\.core import static_job/);
  await p.click('[data-recipe="relax"]');
  await p.selectOption('#qc-engine', 'orca');
  assert.match(await text(p, '#qc-cost'), /只给本机脚本/);
  assert.equal(await p.isDisabled('#qc-run'), true);
  assert.match(await text(p, '#qc-script'), /QUACC_ORCA_CMD/);
  // EMT surface energies: three facets, (111) lowest, drawn as bars
  await p.click('[data-recipe="slabs"]');
  assert.equal(await p.isVisible('#qc-slab'), true);
  await p.selectOption('#qc-metal', 'Cu');
  await p.waitForFunction(() => !document.getElementById('qc-run').disabled, null, { timeout: 10000 });
  await p.click('#qc-run');
  await p.waitForFunction(() => /^完成/.test(document.getElementById('qc-status').textContent), null, { timeout: 30000 });
  assert.equal(posts.at(-1).job, 'qslab');
  assert.equal(posts.at(-1).params.element, 'Cu');
  assert.match(await text(p, '#qc-table tbody tr:first-child'), /\(111\)[\s\S]*1\.044/);
  assert.equal(await p.locator('#qc-chart svg rect.qc-svg-b').count(), 3);
  await finish(p);
  const e = await open();
  await go(e, '/code/index.html?lang=en#quacc');
  await e.waitForFunction(() => /online runs/.test(document.getElementById('qc-cost').textContent), null, { timeout: 30000 });
  assert.doesNotMatch(await e.evaluate(() => document.getElementById('p-quacc').innerText), /[㐀-鿿]/, 'no Chinese left on the quacc tab');
  await finish(e);
});

check('code desk: crystal phonons (presets, EMT job sent to the fake computer, space group, dispersion, DOS, thermal table, CSV, limits, own POSCAR)', async () => {
  const p = await open({ acceptDownloads: true });
  const posts = [];
  p.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/uma/jobs')) posts.push(JSON.parse(r.postData() || '{}')); });
  await go(p, '/code/index.html#phonon');
  assert.equal(await p.getAttribute('#t-phonon', 'aria-selected'), 'true');
  assert.equal(await p.locator('#ph-presets [data-preset]').count(), 12);
  await p.click('[data-preset="Cu"]');
  await p.selectOption('#ph-engine', 'emt');
  assert.match(await text(p, '#ph-estimate'), /晶胞 4 个原子，超胞 32 个原子/);
  await p.waitForFunction(() => /用掉今天在线计算次数 5 次/.test(document.getElementById('ph-cost').textContent), null, { timeout: 30000 });
  assert.match(await text(p, '#ph-script'), /bulk\("Cu", "fcc", a=3\.615, cubic=True\)[\s\S]*calc = EMT\(\)[\s\S]*auto_band_structure/);
  await p.click('#ph-run');
  await p.waitForFunction(() => /^完成/.test(document.getElementById('ph-status').textContent), null, { timeout: 30000 });
  const b = posts.at(-1);
  assert.equal(b.job, 'phon');
  assert.equal(b.model, 'phonopy-emt');
  assert.deepEqual(b.params, { preset: 'Cu', supercell: [2, 2, 2], displacement: 0.01, relax: true, mesh: 16, t_max: 1000 });
  assert.match(await text(p, '#ph-meta'), /空间群 Fm-3m[\s\S]*No\. 225[\s\S]*a = 3\.5898 Å[\s\S]*32 个原子/);
  assert.match(await text(p, '#ph-verdict'), /没有虚频/);
  // the dispersion: 6 segments (Γ-X, X-U, K-Γ, Γ-L, L-W, W-X) x 3 branches, Γ X U|K Γ L W X along the bottom
  assert.equal(await p.locator('#ph-band path.sp-line').count(), 18);
  const ticks = await p.locator('#ph-band text.sp-tick').allTextContents();
  for (const l of ['Γ', 'X', 'U|K', 'L', 'W']) assert.ok(ticks.includes(l), `band tick ${l}`);
  assert.equal(await p.locator('#ph-dos path.sp-fill').count(), 1);
  assert.equal(await p.locator('#ph-thermal path.sp-line').count(), 2);
  assert.deepEqual(await p.locator('#ph-table tbody tr:last-child td').allTextContents().then((c) => c.slice(0, 3)), ['1000', '24.791', '0.994']);
  // units: cm-1 relabels the axis
  await p.selectOption('#ph-unit', 'cm1');
  assert.match(await text(p, '#ph-band'), /cm⁻¹/);
  const dl = p.waitForEvent('download');
  await p.click('#ph-csv');
  const csv = readFileSync(await (await dl).path(), 'utf8');
  assert.match(csv, /^distance,segment,band1_thz,band2_thz,band3_thz\n0\.00000,Γ-X,/);
  assert.match(csv, /\ntemperature_k,free_energy_kj_mol,entropy_j_k_mol,heat_capacity_j_k_mol\n/);
  // limits: Si with a 3x3x4 supercell is 288 atoms; EMT does not take Si
  await p.click('[data-preset="Si"]');
  assert.equal(await p.inputValue('#ph-engine'), 'uma');
  await p.fill('#ph-sc', '4'); await p.fill('#ph-sa', '3'); await p.fill('#ph-sb', '3');
  assert.match(await text(p, '#ph-estimate'), /超胞有 288 个原子，在线计算最多 216 个/);
  assert.equal(await p.isDisabled('#ph-run'), true);
  await p.fill('#ph-sc', '2'); await p.fill('#ph-sa', '2'); await p.fill('#ph-sb', '2');
  await p.selectOption('#ph-engine', 'emt');
  assert.match(await text(p, '#ph-estimate'), /EMT 只算/);
  assert.equal(await p.isDisabled('#ph-run'), true);
  // own structure: the sample POSCAR goes out as text with its format
  await p.click('[data-preset="__own"]');
  assert.equal(await p.isVisible('#ph-text'), true);
  await p.click('#ph-sample-poscar');
  await p.selectOption('#ph-engine', 'uma');
  assert.match(await text(p, '#ph-estimate'), /晶胞 2 个原子，超胞 16 个原子（估算）/);
  assert.match(await text(p, '#ph-script'), /STRUCTURE = "Si primitive cell[\s\S]*format="vasp"[\s\S]*task_name="omat"/);
  await p.waitForFunction(() => !document.getElementById('ph-run').disabled, null, { timeout: 10000 });
  await p.click('#ph-run');
  await p.waitForFunction(() => /^完成/.test(document.getElementById('ph-status').textContent), null, { timeout: 30000 });
  assert.equal(posts.at(-1).model, 'uma-s-1p2p1');
  assert.equal(posts.at(-1).params.format, 'poscar');
  assert.match(posts.at(-1).params.structure, /^Si primitive cell/);
  await finish(p);
  // the tab is linked from the phonon hall and from group theory
  const g = await open();
  await go(g, '/quasiparticles/phonons/index.html#c-compute');
  await g.waitForSelector('a[href$="code/#phonon"]', { state: 'attached', timeout: 15000 });
  await go(g, '/group-theory/index.html#c-crystals');
  await g.waitForSelector('a[href$="code/#phonon"]', { state: 'attached', timeout: 15000 });
  await finish(g);
});

check('code desk: structure search asks PubChem (mocked) by drawing or SMILES, ranks by Morgan similarity, adds a hit to the list', async () => {
  const p = await open();
  const asked = [];
  await p.route(/pubchem\.ncbi\.nlm\.nih\.gov\/rest\/pug\/compound\//, (route) => {
    const r = route.request(), url = r.url();
    asked.push({ url, body: r.postData() || '' });
    if (/fastsimilarity_2d|fastsubstructure/.test(url)) return route.fulfill({ json: { IdentifierList: { CID: [1983, 2244, 338] } }, headers: { 'Access-Control-Allow-Origin': '*' } });
    if (/fastidentity/.test(url)) return route.fulfill({ status: 404, json: { Fault: { Code: 'PUGREST.NotFound', Message: 'No CID found' } }, headers: { 'Access-Control-Allow-Origin': '*' } });
    return route.fulfill({ json: { PropertyTable: { Properties: [
      { CID: 2244, MolecularFormula: 'C9H8O4', MolecularWeight: '180.16', SMILES: 'CC(=O)OC1=CC=CC=C1C(=O)O', Title: 'Aspirin' },
      { CID: 1983, MolecularFormula: 'C8H9NO2', MolecularWeight: '151.16', SMILES: 'CC(=O)NC1=CC=C(C=C1)O', Title: 'Acetaminophen' },
      { CID: 338, MolecularFormula: 'C7H6O3', MolecularWeight: '138.12', SMILES: 'C1=CC=C(C(=C1)C(=O)O)O', Title: 'Salicylic Acid' },
    ] } }, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await go(p, '/code/index.html#chem');
  await p.waitForFunction(() => /算了 6 个分子/.test(document.getElementById('ci-status').textContent), null, { timeout: 60000 });
  assert.ok(await p.locator('#ss-box .ms-sketch-btn, #ss-box button', { hasText: '画结构' }).count(), 'the drawing button sits next to the search box');
  await p.click('#ss-go');
  await p.waitForFunction(() => /找到 3 个/.test(document.getElementById('ss-status').textContent), null, { timeout: 30000 });
  assert.match(asked[0].url, /fastsimilarity_2d\/smiles\/cids\/JSON\?MaxRecords=20&Threshold=90$/);
  assert.equal(decodeURIComponent(asked[0].body.replace(/^smiles=/, '')), 'CC(=O)Oc1ccccc1C(=O)O', 'RDKit canonical SMILES in the form body');
  assert.match(asked[1].url, /cid\/1983,2244,338\/property\//);
  const names = await p.$$eval('#ss-table tbody tr b', (bs) => bs.map((b) => b.textContent));
  assert.deepEqual(names, ['Aspirin', 'Salicylic Acid', 'Acetaminophen'], 'ranked by Morgan Tanimoto to the query');
  assert.match(await text(p, '#ss-table tbody tr:first-child'), /CID 2244[\s\S]*C9H8O4[\s\S]*180\.16[\s\S]*1\.000/);
  assert.equal(await p.getAttribute('#ss-table tbody tr:first-child a[href*="pubchem"]', 'href'), 'https://pubchem.ncbi.nlm.nih.gov/compound/2244');
  assert.equal(await p.getAttribute('#ss-table tbody tr:first-child a[href*="index.html?q="]', 'href'), '../index.html?q=Aspirin');
  await p.click('#ss-table tbody tr:nth-child(2) [data-ss=add]');
  await p.waitForFunction(() => /算了 7 个分子/.test(document.getElementById('ci-status').textContent));
  assert.match(await p.inputValue('#ci-list'), /C1=CC=C\(C\(=C1\)C\(=O\)O\)O Salicylic Acid\n$/);
  // the threshold box is only for similarity; no match is not an error
  await p.selectOption('#ss-mode', 'identity');
  assert.equal(await p.isVisible('#ss-th'), false);
  await p.click('#ss-go');
  await p.waitForFunction(() => /没有找到/.test(document.getElementById('ss-status').textContent));
  assert.equal(await p.getAttribute('#ss-status', 'data-bad'), 'false');
  assert.match(asked.at(-1).url, /identity_type=same_connectivity/);
  // a SMILES RDKit cannot read never reaches PubChem
  const n = asked.length;
  await p.fill('#ss-q', 'C1CC');
  await p.click('#ss-go');
  await p.waitForFunction(() => /RDKit 读不出/.test(document.getElementById('ss-status').textContent));
  assert.equal(asked.length, n);
  await finish(p);
  const e = await open();
  await go(e, '/code/index.html?lang=en#chem');
  await e.waitForFunction(() => /6 molecules/.test(document.getElementById('ci-status').textContent), null, { timeout: 60000 });
  assert.doesNotMatch(await e.evaluate(() => document.getElementById('ss-box').innerText), /[㐀-鿿]/, 'the structure search box is translated');
  await finish(e);
});

check('code desk: the output reader shows every structure of an optimisation, its energies and the 3D trajectory', async () => {
  const p = await open({ acceptDownloads: true });
  await go(p, '/code/index.html#output');
  await p.fill('#out-text', readFileSync(join(ROOT, 'tools/code-fixtures/orca5-dvb-gopt.out'), 'utf8'));
  assert.match(await text(p, '#out-result'), /共 4 个结构（每一步一个），最后一个有 20 个原子C10H10/);
  assert.match(await text(p, '#out-result figcaption'), /共 4 次/);
  assert.equal(await p.locator('#out-result .cd-steps circle').count(), 4);
  const dl = p.waitForEvent('download');
  await p.click('#out-xyz');
  const xyz = readFileSync(await (await dl).path(), 'utf8');
  assert.equal(xyz.split('\n').filter((l) => l.trim() === '20').length, 4, 'four frames of 20 atoms');
  assert.match(xyz, /ORCA 4\/4 E = -382\.05513337 Eh/);
  await p.click('#out-3d button');
  await p.waitForSelector('#out-3d[data-ready=true]', { timeout: 60000 });
  assert.match(await text(p, '#out-3d'), /第 1 \/ 4 帧/);
  await p.click('#out-to-input');
  assert.equal(await p.getAttribute('#t-input', 'aria-selected'), 'true');
  assert.match(await text(p, '#in-status'), /C10H10 · 20 个原子/);
  await finish(p);
});

check('models page: a result goes to the code desk with its frames, charges and multiplicities', async () => {
  const p = await openModels();
  await runJob(p, 'spin');
  await p.click('#m-result [data-act=code]');
  await p.waitForURL(/code\/index\.html#input/);
  await p.waitForSelector('#in-import:not([hidden])');
  assert.match(await text(p, '#in-import'), /这个结构来自模型接口：UMA-S 1\.2\.1 · 自旋态能隙/);
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-code-import')), null, 'read once');
  assert.equal(await p.locator('#in-frame option').count(), 2, 'one frame per spin state');
  assert.deepEqual([await p.inputValue('#in-frame'), await p.inputValue('#in-mult')], ['0', '1'], 'starts on the lower state');
  await p.selectOption('#in-frame', '1');
  assert.equal(await p.inputValue('#in-mult'), '3', 'each state keeps its own multiplicity');
  assert.equal(await p.getAttribute('#in-status', 'data-bad'), 'false');
  assert.equal(await p.inputValue('#in-name'), 'uma-spin');
  // a reload keeps the molecule but not the notice
  await p.reload({ waitUntil: 'networkidle' });
  assert.equal(await p.isHidden('#in-import'), true);
  assert.equal(await p.inputValue('#in-mult'), '3');
  await finish(p);
  // a model name with Chinese in it is translated on the English page
  const IMPORT = JSON.stringify({ xyz: '3\nw\nO 0 0 0\nH 0 0.76 0.59\nH 0 -0.76 0.59\n', charge: 0, mult: 1, name: 'esen-opt', model: 'eSEN-sm 直接受力型', job: '结构优化', at: Date.now() });
  const e = await open({ init: { content: `try { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('molastria-code-import', ${JSON.stringify(IMPORT)}); sessionStorage.setItem('seeded', '1'); } } catch {}` } });
  await go(e, '/code/index.html?lang=en#input');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  await e.waitForSelector('#in-import:not([hidden])');
  assert.doesNotMatch(await text(e, '#in-import'), HAN, await text(e, '#in-import'));
  assert.match(await text(e, '#in-import'), /eSEN-sm/);
  await finish(e);
});

check('pets: adopt one of five mascots, pat / feed / play / sleep, outfits by level, the corner buddy elsewhere, English, picture fallback', async () => {
  const p = await open();
  await go(p, '/pet/index.html');
  const mode = () => p.evaluate(() => window.MolAstriaPet?.mode);
  await p.waitForFunction(() => window.MolAstriaPet?.mode && window.MolAstriaPet.mode !== 'loading', null, { timeout: 30000 });
  assert.ok(['3d', 'still'].includes(await mode()), 'stage is 3D or the picture');
  assert.equal(await p.locator('.pt-kind[data-kind]').count(), 5, 'five mascots to choose from');
  if (await mode() === '3d') {
    await p.locator('.pt-stage-wrap').getByRole('button', { name: '放大', exact: true }).click();
    assert.match(await text(p, '.pt-stage-wrap .mw-canvas-status'), /120%/);
    await p.locator('#pt-canvas').press('Home');
    assert.match(await text(p, '.pt-stage-wrap .mw-canvas-status'), /100%/);
  }
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-pet')), null, 'nothing saved before adopting');
  await p.click('.pt-kind[data-kind="astra"]');
  assert.equal(await p.getAttribute('.pt-kind[data-kind="astra"]', 'aria-checked'), 'true');
  await p.fill('#pt-name-in', '  星星  ');
  await p.click('#pt-adopt-form button[type=submit]');
  await p.waitForSelector('#pt-title');
  const saved = () => p.evaluate(() => JSON.parse(localStorage.getItem('molastria-pet')));
  let s = await saved();
  assert.equal(s.kind, 'astra');
  assert.equal(s.name, '星星');
  assert.equal(await text(p, '#pt-title'), '星星');
  // 摸摸、喂食（吃饱了会拒绝）、玩耍、睡觉和叫醒
  await p.click('[data-act="pet"]');
  s = await saved();
  assert.equal(s.count.pet, 1);
  assert.equal(s.xp, 1);
  await p.click('[data-act="feed"]');
  assert.ok(await p.isVisible('#pt-snacks'), 'snack row opens');
  await p.click('[data-snack="benzene"]');
  assert.ok(await p.isHidden('#pt-snacks'), 'snack row closes');
  s = await saved();
  assert.equal(s.count.feed, 1);
  assert.ok(s.full > 95, 'full after a cookie');
  await p.click('[data-act="feed"]');
  await p.click('[data-snack="water"]');
  assert.match(await text(p, '#pt-say'), /吃不下/);
  await p.click('[data-act="play"]');
  s = await saved();
  assert.equal(s.count.play, 1);
  assert.equal(s.xp, 1 + 3 + 4);
  await p.click('[data-act="sleep"]');
  assert.equal(await text(p, '#pt-sleep-t'), '叫醒');
  assert.ok(await p.isDisabled('[data-act="feed"]'), 'no feeding while asleep');
  assert.equal(await p.getAttribute('#pt-stage', 'data-mood'), 'sleeping');
  await p.click('[data-act="wake"]');
  assert.equal(await text(p, '#pt-sleep-t'), '睡觉');
  // 配饰：2 级才有护目镜
  assert.ok(await p.isDisabled('[data-acc="goggles"]'));
  await p.evaluate(() => { const o = JSON.parse(localStorage.getItem('molastria-pet')); o.xp = 65; localStorage.setItem('molastria-pet', JSON.stringify(o)); });
  await go(p, '/pet/index.html');
  assert.equal(await text(p, '#pt-lv'), 'Lv 3');
  assert.ok(await p.isEnabled('[data-acc="cap"]'));
  assert.ok(await p.isDisabled('[data-acc="halo"]'));
  await p.click('[data-acc="cap"]');
  assert.equal((await saved()).acc, 'cap');
  // 改名
  await p.click('#pt-rename');
  await p.fill('#pt-rename-in', '小星');
  await p.click('#pt-rename-form button[type=submit]');
  assert.equal((await saved()).name, '小星');
  // 换一只：进度留着
  await p.click('.pt-more summary');
  await p.click('[data-swap="budi"]');
  s = await saved();
  assert.deepEqual([s.kind, s.name, s.xp, s.acc], ['budi', '小星', 65, 'cap']);
  assert.equal((await p.request.get(`${SITE}/pet/models/budi.glb`)).status(), 200, 'model download');
  // 别的页面右下角的小伙伴：点开、收起（这个会话不再出现）
  await go(p, '/review/index.html');
  await p.waitForSelector('#pb-buddy .pb-pet');
  assert.match(await p.getAttribute('#pb-buddy img', 'src'), /pet\/img\/budi\.webp$/);
  await p.click('#pb-pet');
  assert.match(await text(p, '#pb-bub'), /小星/);
  assert.match(await p.getAttribute('#pb-bub a', 'href'), /\/pet\/index\.html$/);
  await p.click('#pb-hide');
  assert.equal(await p.locator('#pb-buddy').count(), 0);
  await go(p, '/manual/index.html');
  assert.equal(await p.locator('#pb-buddy').count(), 0, 'hidden for the rest of the session');
  // 在小窝里关掉以后，新的会话里也不出现
  await go(p, '/pet/index.html');
  await p.click('.pt-more summary');
  await p.uncheck('#pt-buddy');
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-pet-buddy')), 'off');
  await p.evaluate(() => sessionStorage.clear());
  await go(p, '/review/index.html');
  assert.equal(await p.locator('#pb-buddy').count(), 0, 'switched off');
  await p.evaluate(() => localStorage.removeItem('molastria-pet-buddy'));
  await go(p, '/review/index.html');
  await p.waitForSelector('#pb-buddy .pb-pet');
  // 重新领养
  await go(p, '/pet/index.html');
  await p.click('.pt-more summary');
  await p.click('#pt-reset');
  await p.click('#pt-reset-yes');
  await p.waitForSelector('#pt-adopt-form');
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-pet')), null);
  // The navigation panel is built on demand.
  await ensureMega(p);
  assert.ok(await p.evaluate(() => [...document.querySelectorAll('a[href]')].some((a) => /\/pet\/index\.html$/.test(a.href))), 'nav links to the pet page');
  await finish(p);

  // 英文，以及载不到 three.js 时用图片
  const e = await open({ init: () => { try { localStorage.setItem('molastria-pet', JSON.stringify({ v: 1, kind: 'budi-plain', name: 'Bao', born: Date.now() - 2 * 864e5, t: Date.now(), full: 20, joy: 50, energy: 60, xp: 0 })); } catch { /* ignore */ } } });
  await e.context().route(/\/\/(cdn\.jsdelivr\.net\/npm|unpkg\.com)\/three@/, (r) => r.abort()); // the first host and its stand-in (viewer/cdn-load.js)
  await go(e, '/pet/index.html?lang=en');
  await e.waitForFunction(() => window.MolAstriaPet?.mode === 'still', null, { timeout: 20000 });
  assert.ok(await e.isVisible('#pt-still'), 'picture shown');
  assert.match(await e.getAttribute('#pt-still', 'src'), /img\/budi-plain\.webp$/);
  assert.match(await text(e, 'h1'), /Bao.*corner/);
  assert.equal((await text(e, '[data-act="pet"]')).trim(), 'Pat');
  assert.match(await text(e, '#pt-mood'), /Hungry/);
  await e.click('#pt-still', { force: true });
  assert.equal((await e.evaluate(() => JSON.parse(localStorage.getItem('molastria-pet')))).count.pet, 1, 'tapping the picture pats');
  assert.doesNotMatch(await text(e, 'main'), HAN, 'no Chinese left on the English page');
  await finish(e);
});

check('pet buddy: drag, resize, restore across pages, clamp on phones and reset without changing care', async () => {
  const p = await open({ reducedMotion: 'reduce', hasTouch: true, init: () => {
    if (!localStorage.getItem('molastria-pet')) localStorage.setItem('molastria-pet', JSON.stringify({
      v: 1, kind: 'budi-rose', name: 'Rose', born: Date.now() - 864e5, t: Date.now(), xp: 80, full: 70, energy: 70, joy: 70,
    }));
  } });
  const icon = p.locator('#pb-pet'), bubble = p.locator('#pb-bub');
  const saved = () => p.evaluate(() => localStorage.getItem('molastria-pet'));
  const rect = async () => { await icon.waitFor(); return icon.boundingBox(); };
  const near = (a, b) => assert.ok(Math.abs(a - b) < 3, 'expected ' + a + ' to be near ' + b);
  const drag = async (x, y) => {
    const r = await rect();
    await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2);
    await p.mouse.down();
    await p.mouse.move(x, y, { steps: 8 });
    await p.mouse.up();
    assert.ok(await bubble.isHidden(), 'dragging must not open the bubble');
  };
  await go(p, '/review/index.html');
  const original = await saved();
  near((await rect()).width, 64);
  await drag(320, 300);
  const placed = await rect();
  near(placed.x + placed.width / 2, 320);
  near(placed.y + placed.height / 2, 300);
  const scroll = await p.evaluate(() => scrollY);
  await p.mouse.wheel(0, -270);
  await p.waitForFunction(() => document.querySelector('#pb-pet').getBoundingClientRect().width > 95);
  assert.equal(await p.evaluate(() => scrollY), scroll);
  const enlarged = await rect();
  await go(p, '/manual/index.html');
  const restored = await rect();
  for (const k of ['x', 'y', 'width']) near(restored[k], enlarged[k]);
  await icon.click();
  await p.click('#pb-plus');
  assert.ok((await rect()).width > enlarged.width);
  await p.focus('#pb-size');
  await p.keyboard.press('End');
  near((await rect()).width, 256);
  await p.keyboard.press('Escape');
  assert.ok(await bubble.isHidden());
  await p.reload({ waitUntil: 'networkidle' });
  near((await rect()).width, 256);
  await p.setViewportSize({ width: 360, height: 640 });
  await drag(180, 230);
  const touch = await p.context().newCDPSession(p);
  const fingers = (d) => [{ x: 180 - d, y: 230, id: 1 }, { x: 180 + d, y: 230, id: 2 }];
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(60) });
  for (const d of [50, 40, 30]) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(d) });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
  near((await rect()).width, 128);
  assert.ok(await bubble.isHidden(), 'pinching must not open the bubble');
  await drag(2, 2);
  await icon.tap();
  const panel = await bubble.boundingBox();
  assert.ok(panel && panel.x >= 0 && panel.y >= 0 && panel.x + panel.width <= 361 && panel.y + panel.height <= 641);
  await p.tap('#pb-reset');
  const reset = await rect();
  near(reset.width, 64);
  assert.ok(reset.x > 260 && reset.y > 530);
  await icon.focus();
  await p.keyboard.press('ArrowLeft');
  near((await rect()).x, reset.x - 10);
  await go(p, '/pet/index.html?lang=en');
  await p.click('.pt-more summary');
  await p.focus('#pt-size');
  await p.keyboard.press('Home');
  assert.equal(await text(p, '#pt-percent'), '60%');
  await go(p, '/review/index.html?lang=en');
  near((await rect()).width, 64 * 0.6);
  await icon.click();
  assert.doesNotMatch(await text(p, '#pb-bub'), HAN);
  assert.equal(await saved(), original, 'moving a buddy never changes the adopted pet');
  await finish(p);
});

check('pet in the menu: the current group is marked by your pet (Budi by default), clicking it opens the floating garden to adopt, pat, feed and sleep; phone, English, the pet page repaints', async () => {
  const p = await open();
  await go(p, '/videos/index.html');
  await p.click('.cr-grp-btn[data-group=learn]');
  await p.waitForSelector('.cr-petm-rail:not([hidden])');
  assert.match(await p.getAttribute('.cr-petm-rail img', 'src'), /pet\/img\/budi\.webp$/, 'Budi when nothing is adopted');
  // it sits right after the group's name on the current row, not on the others
  const box = await p.evaluate(() => {
    const m = document.querySelector('.cr-petm-rail').getBoundingClientRect(), b = document.querySelector('[data-rail=learn] b').getBoundingClientRect();
    return { dx: m.left - b.right, feet: m.bottom - b.bottom };
  });
  assert.ok(box.dx >= 0 && box.dx < 12 && Math.abs(box.feet) < 6, `next to the group name ${JSON.stringify(box)}`);
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('[data-rail=learn] b'), '::after').content), 'none', 'the old green dot is gone');
  await p.click('.cr-petm-rail');
  await p.waitForSelector('#pet-garden:not([hidden])');
  assert.ok(await p.evaluate(() => document.querySelector('.cr-mega').hidden), 'the menu closes');
  assert.equal(await text(p, '#pg-t'), '苞苞的花园');
  assert.ok(await p.isVisible('[data-adopt]'), 'offers to adopt Budi');
  assert.ok(!(await p.isVisible('.pg-acts')));
  await p.click('[data-adopt]');
  const saved = () => p.evaluate(() => JSON.parse(localStorage.getItem('molastria-pet')));
  assert.equal((await saved()).kind, 'budi');
  await p.click('.pg-acts [data-act=pet]');
  assert.equal((await saved()).count.pet, 1);
  await p.click('.pg-acts [data-act=feed]');
  await p.click('[data-snack=water]');
  assert.equal((await saved()).count.feed, 1);
  await p.click('.pg-acts [data-act=sleep]');
  assert.equal((await saved()).asleep, true);
  assert.equal((await text(p, '.pg-acts [data-act=sleep]')).trim(), '叫醒');
  await p.click('.pg-acts [data-act=play]');
  assert.match(await text(p, '.pg-msg'), /睡着/, 'asleep: no playing');
  await p.keyboard.press('Escape');
  assert.ok(await p.evaluate(() => document.getElementById('pet-garden').hidden), 'Escape closes');
  await p.waitForSelector('#pb-buddy .pb-pet', { timeout: 3000 }).catch(() => {}); // the corner buddy appears on the next page
  await finish(p);

  // phone, English, an adopted Astra: the mark is next to the group title in the all-groups list
  const e = await open({ viewport: { width: 390, height: 844 }, init: () => { try { localStorage.setItem('molastria-pet', JSON.stringify({ v: 1, kind: 'astra', name: 'Star', born: Date.now() - 864e5, t: Date.now(), full: 70, joy: 70, energy: 70, xp: 0 })); } catch { /* ignore */ } } });
  await go(e, '/videos/index.html?lang=en');
  await e.click('.cr-menu-btn');
  await e.waitForSelector('.cr-sec[data-group=learn] h3 .cr-petm-head:not([hidden])');
  assert.match(await e.getAttribute('.cr-petm-head img', 'src'), /pet\/img\/astra\.webp$/);
  assert.match(await e.getAttribute('.cr-petm-head', 'aria-label'), /Star/);
  await e.click('.cr-petm-head');
  await e.waitForSelector('#pet-garden:not([hidden])');
  assert.equal(await text(e, '#pg-t'), 'Star’s garden');
  assert.doesNotMatch(await text(e, '#pet-garden'), HAN, 'no Chinese in the English garden');
  const w = await e.evaluate(() => document.querySelector('.pg-win').getBoundingClientRect().width);
  assert.equal(Math.round(w), 390, 'a bottom sheet on phones');
  assert.equal(await e.evaluate(() => document.documentElement.scrollWidth), 390, 'no sideways scroll');
  await finish(e);

  // on the pet page itself, the den repaints after acting in the garden
  const d = await open({ init: () => { try { localStorage.setItem('molastria-pet', JSON.stringify({ v: 1, kind: 'budi', name: '苞苞', born: Date.now() - 864e5, t: Date.now(), full: 70, joy: 50, energy: 70, xp: 0 })); } catch { /* ignore */ } } });
  await go(d, '/pet/index.html');
  await d.click('.cr-grp-btn[data-current]');
  await d.click('.cr-petm-rail');
  await d.click('.pg-acts [data-act=pet]');
  assert.equal(await d.evaluate(() => window.MolAstriaPet.state.count.pet), 1, 'the den saw the pat');
  await finish(d);
});

check('bookshelf: site shelves, pull a book out, status / stars / notes, my shelf, DOI / ISBN / title lookup, typed-in book, reorder, BibTeX, covers view, English', async () => {
  const p = await open();
  await go(p, '/shelf/index.html');
  const saved = () => p.evaluate(() => JSON.parse(localStorage.getItem('molastria-shelf') || 'null'));
  assert.equal(await saved(), null, 'nothing saved before touching anything');
  assert.ok(await p.locator('.sh-case').count() >= 6, 'site shelves');
  assert.equal(await p.locator('[data-shelf="handbook"] .sp').count(), 25, 'the Handbook series');
  // 搜索和筛选
  await p.fill('#sh-q', 'helgaker');
  await p.waitForFunction(() => document.querySelectorAll('.sp').length === 1);
  await p.fill('#sh-q', '');
  await p.waitForFunction(() => document.querySelectorAll('.sp').length > 100);
  await p.click('[data-filter="free"]');
  assert.ok(await p.locator('.sp[data-id="fm-axler-ladr"]').count() === 1 && await p.locator('.sp[data-id="helgaker"]').count() === 0, 'free-to-read filter');
  await p.click('[data-filter="all"]');
  // 抽出一本书：详情、站内推荐的链接、状态、评分、笔记、放上书架
  await p.click('.sp[data-id="helgaker"]');
  await p.waitForSelector('.sh-dlg.on #bk-title');
  assert.equal(await text(p, '#bk-title'), 'Molecular Electronic-Structure Theory');
  assert.match(await p.getAttribute('.bk-ids a', 'href'), /doi\.org\/10\.1002\/9781119019572$/);
  assert.ok(await p.locator('.bk-from a[href$="manual/index.html#p14e-cat15"]').count(), 'links back to the handbook chapter');
  assert.match(p.url(), /#b-helgaker$/);
  await p.click('[data-status="reading"]');
  await p.click('[data-rate="4"]');
  await p.fill('#bk-note', '第 9 章');
  let s = await saved();
  assert.equal(s.items.helgaker.s, 'reading');
  assert.equal(s.items.helgaker.r, 4);
  assert.deepEqual(s.order, ['helgaker'], 'marking a status puts it on my shelf');
  await p.click('.bk-x');
  await p.waitForFunction(() => document.querySelector('.sh-dlg').hidden);
  assert.equal((await saved()).items.helgaker.n, '第 9 章', 'note saved on close');
  assert.ok(await p.locator('.sp[data-id="helgaker"] .sp-reading').count(), 'ribbon on the spine');
  // 地址打开一本书，Esc 放回去
  await go(p, '/shelf/index.html#b-szabo-ostlund');
  await p.waitForSelector('.sh-dlg.on');
  await p.click('[data-act="shelve"]');
  await p.keyboard.press('Escape');
  assert.deepEqual((await saved()).order, ['helgaker', 'szabo-ostlund']);
  // 我的书架：DOI、ISBN、书名查找，手填（校验位错的 ISBN 被拦下）
  await p.click('[data-tab="mine"]');
  assert.equal(await p.locator('[data-shelf="mine"] .sp').count(), 2);
  await p.fill('#sh-find-q', '10.9999/fake.1');
  await p.click('#sh-find button[type=submit]');
  await p.waitForSelector('[data-add="0"]');
  assert.equal(await saved().then((x) => x.mine.length), 0, 'nothing added until picked');
  await p.click('[data-add="0"]');
  s = await saved();
  assert.equal(s.mine.length, 1);
  assert.equal(s.mine[0].doi, '10.9999/fake.1');
  const fake = s.mine[0].id;
  await p.fill('#sh-find-q', '978-0-486-69186-9');
  await p.click('#sh-find button[type=submit]');
  await p.waitForFunction(() => /校验位/.test(document.querySelector('.sh-find-msg').textContent));
  await p.fill('#sh-find-q', '9780486691862');
  await p.click('#sh-find button[type=submit]');
  await p.waitForSelector('[data-add="0"]');
  assert.match(await text(p, '.sh-hit'), /Modern quantum chemistry/);
  await p.click('[data-add="0"]');
  s = await saved();
  assert.equal(s.mine.length, 1, 'same ISBN as a site book: the site book is used');
  assert.match(await text(p, '.sh-find-msg'), /站内已经有了/);
  await p.click('[data-act="manual"]');
  await p.fill('#sh-manual [name=t]', 'Essentials of Computational Chemistry');
  await p.fill('#sh-manual [name=a]', 'C. J. Cramer');
  await p.fill('#sh-manual [name=isbn]', '0470091827');
  await p.click('#sh-manual button[type=submit]');
  s = await saved();
  assert.equal(s.mine.length, 2);
  const own = s.mine[1].id;
  assert.equal(s.mine[1].isbn, '9780470091821');
  assert.deepEqual(s.order, ['helgaker', 'szabo-ostlund', fake, own]);
  // 拖动换位
  const from = await p.locator(`.sp[data-id="${own}"]`).boundingBox(), to = await p.locator('.sp[data-id="helgaker"]').boundingBox();
  await p.mouse.move(from.x + from.width / 2, from.y + 40);
  await p.mouse.down();
  await p.mouse.move(from.x - 20, from.y + 40, { steps: 4 });
  await p.mouse.move(to.x + 4, to.y + 40, { steps: 8 });
  await p.mouse.up();
  assert.deepEqual((await saved()).order, [own, 'helgaker', 'szabo-ostlund', fake], 'dragged to the front');
  // 键盘换位
  await p.focus(`.sp[data-id="${own}"]`);
  await p.keyboard.press('Alt+Shift+ArrowRight');
  assert.deepEqual((await saved()).order, ['helgaker', own, 'szabo-ostlund', fake]);
  // BibTeX
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-act="bib"]')]);
  const bib = readFileSync(await dl.path(), 'utf8');
  assert.match(bib, /@book\{helgaker2000molecular,/);
  assert.match(bib, /isbn += \{978-0-47009-182-1\}/);
  // 封面朝外，删掉自己的书
  await p.click('[data-view="cover"]');
  assert.equal(await p.locator('[data-shelf="mine"] .face-btn').count(), 4);
  await p.click(`.face-btn[data-id="${own}"]`);
  await p.click('[data-act="unshelve"]');
  s = await saved();
  assert.equal(s.mine.length, 1);
  assert.deepEqual(s.order, ['helgaker', 'szabo-ostlund', fake]);
  await p.locator('.sh-dlg').waitFor({ state: 'hidden' });
  await ensureMega(p);
  assert.ok(await p.evaluate(() => [...document.querySelectorAll('a[href]')].some((a) => /\/shelf\/index\.html$/.test(a.href))), 'nav links to the shelf');
  await finish(p);

  const e = await open({ init: () => { try { localStorage.setItem('molastria-shelf', JSON.stringify({ v: 1, items: { 'qp-zeng': { s: 'want' } }, mine: [], order: ['qp-zeng', 'hb-p14e-cat15'] })); } catch { /* ignore */ } } });
  await go(e, '/shelf/index.html?lang=en#mine');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  assert.equal(await e.locator('[data-shelf="mine"] .sp').count(), 2);
  assert.match(await text(e, 'h1'), /Bookshelf/);
  const desc = await e.locator('.sp[data-id="qp-zeng"]').getAttribute('aria-describedby');
  assert.ok(desc && await e.locator(`#${desc}`).textContent(), 'original book label remains available to screen readers');
  await e.click('.sp[data-id="hb-p14e-cat15"]');
  assert.equal(await text(e, '#bk-title'), '15 · Quantum courses & textbooks');
  await e.keyboard.press('Escape');
  // 书脊上的书名是原文（这本书本来就是中文书），其余都要是英文
  const main = (await e.evaluate(() => { const m = document.querySelector('main').cloneNode(true); m.querySelectorAll('.sp, .sp-slot > .cr-sr[id^="sh-sp-d-"]').forEach((x) => x.remove()); return m.textContent; })).replace(/书架/g, '');
  assert.doesNotMatch(main, HAN, 'no Chinese left on the English page apart from book titles');
  await finish(e);
});

check('review cards: three decks, FSRS schedule, own cards, Anki export and backup, offline fallback, English', async () => {
  const LEARN = JSON.stringify({ sessions: [{ id: 's1', title: '谐振子' }], props: [{ id: 'p1', text: '谐振子的能级等间距', sessionIds: ['s1'] }, { id: 'p2', text: '升降算符满足 [a, a†] = 1', sessionIds: ['s1'] }, { id: 'p3', text: '基态能量是 ħω/2', sessionIds: ['s1'] }], chains: [{ id: 'c1', premises: ['p1', 'p2'], conclusion: 'p3' }] });
  const seed = (l) => { try { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('molastria-learn', l); sessionStorage.setItem('seeded', '1'); } } catch { /* private mode */ } };
  const p = await open({ init: { content: `(${seed})(${JSON.stringify(LEARN)})` }, acceptDownloads: true });
  await go(p, '/review/index.html');
  await p.waitForFunction(() => document.body.dataset.scheduler, null, { timeout: 20000 });
  assert.equal(await p.evaluate(() => document.body.dataset.scheduler), 'fsrs', 'ts-fsrs loaded from jsDelivr');
  // One card per group of the term table (public/search-terms.js), plus the Study Desk's four.
  const terms = (() => { const w = {}; new Function('window', readFileSync(join(ROOT, 'public/search-terms.js'), 'utf8'))(w); return w.MolAstriaTerms.groups.length; })();
  assert.match(await text(p, '#rv-status'), new RegExp(`到期 0 张 · 新卡 15 张（共 ${terms + 4} 张）`));
  assert.match(await text(p, '#rv-decks'), new RegExp(`共 ${terms} 张[\\s\\S]*共 4 张`));
  // The Study Desk's chain comes first: premises on the front, the conclusion on the back.
  assert.match(await text(p, '#rv-front'), /由这些推出什么？[\s\S]*升降算符/);
  await p.keyboard.press('Space');
  assert.match(await text(p, '#rv-back'), /基态能量/);
  assert.deepEqual(await p.$$eval('#rv-rate small', (x) => x.map((y) => y.textContent)), ['1 分钟后', '6 分钟后', '10 分钟后', await p.$eval('#rv-rate [data-iv="4"]', (y) => y.textContent)]);
  assert.equal(await p.evaluate(() => document.activeElement.closest('#rv-rate')?.id), 'rv-rate');
  await p.focus('#rv-f');
  await p.keyboard.press('3');
  assert.equal(await p.inputValue('#rv-f'), '3', 'a digit in an editor does not grade the card');
  assert.match(await text(p, '#rv-status'), /新卡 15 张/);
  await p.focus('#rv-rate [data-r="3"]');
  await p.keyboard.press('3');
  assert.match(await text(p, '#rv-status'), /新卡 14 张/);
  const stored = JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-review')));
  assert.equal(Object.keys(stored.sched).length, 1);
  assert.equal(stored.newDay.n, 1);
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-learn').length > 50), true, 'the Study Desk store is untouched');
  // An own card goes to the front of the new cards.
  await p.fill('#rv-f', ' ');
  await p.click('#rv-form button[type=submit]');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'rv-f');
  for (const input of ['#rv-f', '#rv-b']) {
    assert.equal(await p.getAttribute(input, 'aria-invalid'), 'true');
    assert.equal(await p.getAttribute(input, 'aria-describedby'), 'rv-form-msg');
  }
  await p.fill('#rv-f', '相关能的定义？'); await p.fill('#rv-b', 'E_exact − E_HF'); await p.fill('#rv-t', '量子化学');
  assert.equal(await p.locator('#rv-form [aria-invalid="true"]').count(), 0);
  await p.click('#rv-form button[type=submit]');
  assert.match(await text(p, '#rv-front'), /相关能的定义/);
  assert.match(await text(p, '#rv-mine-sum'), /共 1 张/);
  // Anki export: headers, one line per card, tags.
  const dl = p.waitForEvent('download'); await p.click('#rv-anki');
  const anki = readFileSync(await (await dl).path(), 'utf8').trimEnd().split('\n');
  assert.deepEqual(anki.slice(0, 5), ['#separator:Tab', '#html:true', '#notetype:Basic', '#deck:MolAstria', '#tags column:3']);
  assert.equal(anki.length, 5 + terms + 5);
  assert.ok(anki.includes('相关能的定义？\tE_exact − E_HF\tMolAstria MolAstria::mine 量子化学'));
  // Backup and restore round-trip; clearing asks first.
  const bk = p.waitForEvent('download'); await p.click('#rv-backup');
  const backup = await (await bk).path();
  await p.click('#rv-reset');
  assert.match(await text(p, '#rv-mine-sum'), /共 0 张/);
  await p.setInputFiles('#rv-restore', backup);
  await p.waitForFunction(() => /共 1 张/.test(document.getElementById('rv-mine-sum').textContent));
  assert.match(await text(p, '#rv-status'), new RegExp(`新卡 14 张（共 ${terms + 5} 张）`), 'the review done before the backup still counts today');
  assert.equal(Object.keys(JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-review'))).sched).length, 1);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await finish(p);
  // Offline: the simple schedule takes over and says so.
  const o = await open({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
  await o.context().route('https://cdn.jsdelivr.net/npm/ts-fsrs@*/**', (r) => r.abort());
  await go(o, '/review/index.html?lang=en');
  await o.waitForFunction(() => document.body.dataset.scheduler === 'simple', null, { timeout: 20000 });
  await o.waitForFunction(() => !document.documentElement.dataset.i18n);
  assert.match(await text(o, '#rv-sched-note'), /FSRS/);
  assert.match(await text(o, '#rv-status'), /Due 0/);
  await o.click('#rv-show');
  assert.deepEqual(await o.$$eval('#rv-rate small', (x) => x.map((y) => y.textContent)), ['in 10 min', 'in 1 day', 'in 1 day', 'in 4 days']);
  const han = await o.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('script,style,[translate=no],textarea') && n.parentElement.checkVisibility()) out.push(n.nodeValue.trim()); return out; });
  assert.deepEqual(han, [], 'no Chinese left on the English page outside card content');
  assert.ok(await o.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await finish(o);
});

check('math foundations: probability demos (law of large numbers, CLT) and Lean resources; realms: double pendulum', async () => {
  const p = await open({ viewport: { width: 1280, height: 900 } });
  await go(p, '/fundamental-science/math/index.html#m-pr');
  // The demos sit in the probability panel only and compute once scrolled into view.
  assert.equal(await p.locator('.fm-panel .fm-prob').count(), 1);
  assert.equal(await p.locator('#m-pr #fm-prob + .fm-res').count(), 1, 'placed before the books');
  await p.locator('#fm-prob').scrollIntoViewIfNeeded();
  await p.waitForFunction(() => document.querySelector('#fm-lln-read dd'));
  assert.match(await text(p, '#fm-lln-read'), /种子\s*2026/);
  // Law of large numbers: N = 10 000 draws of a fair die, the running mean sits near 3.5.
  await p.locator('#fm-lln-n').fill('4');
  assert.equal(await text(p, '#fm-lln-n-v'), 'N = 10000');
  const xN = Number(await p.getAttribute('#fm-lln-read dd[data-v]', 'data-v'));
  assert.ok(Math.abs(xN - 3.5) < 0.06, `running mean ${xN}`);
  await p.click('#fm-lln-new');
  assert.match(await text(p, '#fm-lln-read'), /种子\s*2027/);
  // Central limit theorem: loaded die, n = 30; the spread of the means matches σ/√n, more draws accumulate, reset is reproducible.
  await p.selectOption('#fm-clt-d', 'loaded');
  await p.locator('#fm-clt-n').fill('9');
  assert.equal(await text(p, '#fm-clt-n-v'), 'n = 30');
  const ratio = Number(await p.getAttribute('#fm-clt-read dd.fs-big', 'data-v'));
  assert.ok(Math.abs(ratio - 1) < 0.1, `sd of means / (σ/√n) = ${ratio}`);
  await p.click('#fm-clt-go');
  assert.equal(await p.getAttribute('#fm-clt-read dd[data-v]', 'data-v'), '2000');
  const once = await text(p, '#fm-clt-read');
  await p.click('#fm-clt-reset'); await p.click('#fm-clt-go');
  assert.equal(await text(p, '#fm-clt-read'), once, 'same seed, same histogram');
  // Lean resources in the bibliographies.
  assert.equal(await p.locator('#m-la a.fm-title[href^="https://adam.math.hhu.de/"]', { hasText: 'Natural Number Game' }).count(), 1);
  assert.match(await text(p, '#m-mt .fm-res'), /Mathematics in Lean[\s\S]*Set Theory Game[\s\S]*Theorem Proving in Lean 4/);
  assert.match(await text(p, '#m-na .fm-res'), /Functional Programming in Lean/);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  await finish(p);
  const e = await open({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
  await go(e, '/fundamental-science/math/index.html?lang=en#m-pr');
  await e.locator('#fm-prob').scrollIntoViewIfNeeded();
  await e.waitForFunction(() => document.querySelector('#fm-clt-read dd'));
  assert.match(await text(e, '#fm-prob-h'), /law of large numbers/);
  assert.doesNotMatch(await text(e, '#fm-prob'), /[㐀-鿿]/, 'demo is English on the English page');
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll on a phone');
  await finish(e);

  // Double pendulum: loads its maths only when the chaos (or analytical mechanics) panel opens; RK4 keeps energy; pause stops time.
  const r = await open({ viewport: { width: 1440, height: 1000 } });
  await go(r, '/physics-realms/index.html#n-gr');
  assert.equal(await r.evaluate(() => !!window.MOLASTRIA_REALMS_MODELS), false, 'not loaded up front');
  await r.evaluate(() => window.__realms.select('chaos'));
  await r.waitForSelector('#pr-dp-cv');
  assert.equal(await r.evaluate(() => !!window.MOLASTRIA_REALMS_MODELS), true);
  await r.evaluate(() => { const pn = document.querySelector('#pr-panel'); pn.scrollTop = pn.scrollHeight; });
  await r.click('#pr-dp-play');
  assert.equal(await r.getAttribute('#pr-dp-play', 'aria-pressed'), 'true');
  await r.waitForFunction(() => {
    const [time, separation] = [...document.querySelectorAll('#pr-dp-read dd')].map((d) => Number(d.dataset.v));
    return time > 1 && separation > 1e-6;
  });
  await r.click('#pr-dp-play');
  const v = await r.$$eval('#pr-dp-read dd', (dd) => dd.map((d) => d.dataset.v));
  assert.ok(Number(v[0]) > 1, `time advanced: ${v[0]} s`);
  assert.ok(Number(v[1]) > 1e-6 && Number(v[1]) < 1e-2, `separation grew from 1e-6: ${v[1]}`);
  assert.ok(Number(v[3]) < 1e-6, `energy drift ${v[3]}`);
  await r.waitForTimeout(400);
  assert.equal(await r.$eval('#pr-dp-read dd', (d) => d.dataset.v), v[0], 'paused: time stands still');
  await r.click('#pr-dp-reset');
  assert.equal(await r.$eval('#pr-dp-read dd', (d) => d.dataset.v), '0');
  await r.evaluate(() => window.__realms.select('newton'));
  assert.equal(await r.locator('#pr-dp').count(), 0, 'other theories have no demo');
  await r.evaluate(() => window.__realms.select('analytic'));
  await r.waitForSelector('#pr-dp-cv');
  await finish(r);
});

// A stand-in for Pyodide (the real one is 9 MB from jsDelivr; --net uses it): prints a line, returns a small chart,
// raises for print(y) with Pyodide-style frames, and never returns for `while True`, so Stop can be tested.
const FAKE_PYODIDE = `export async function loadPyodide() {
  let out = () => {};
  const dict = () => { const m = new Map(); return { get: (k) => m.get(k), has: (k) => m.has(k), set: (k, v) => m.set(k, v), destroy() {} }; };
  return {
    loadedPackages: {},
    setStdout(o) { out = o.batched; }, setStderr() {}, setStdin() {},
    globals: { get: () => dict },
    runPython(src, { globals }) { globals.set('to_json', (c) => JSON.stringify(c)); },
    async loadPackage(names) { for (const n of names) this.loadedPackages[n] = 'stand-in'; },
    async loadPackagesFromImports() {},
    async runPythonAsync(code, { globals }) {
      if (code.includes('while True')) await new Promise(() => {});
      if (code.includes('print(y)')) throw new Error('Traceback (most recent call last):\\n  File "/lib/python314.zip/_pyodide/_base.py", line 597, in eval_code_async\\n    await CodeRunner(\\n  File "h2_rhf.py", line 2, in <module>\\nNameError: name \\'y\\' is not defined');
      out('stand-in run, ' + code.split('\\n').length + ' lines');
      globals.set('chart', { title: 'stand-in', x: [0, 1, 2], series: [{ name: 'E', y: [1, 0, 1] }] });
    },
  };
}`;
check('python in the browser: run, output, chart, errors, stop and offline in the handbook and the physics pavilion (stand-in Pyodide unless --net)', async () => {
  const stand = async (p) => { if (!NET) await p.context().route(/^https:\/\/cdn\.jsdelivr\.net\/pyodide\/v[\d.]+\/full\/pyodide\.mjs$/, (r) => r.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: FAKE_PYODIDE })); };
  const settled = (p, box) => p.waitForFunction((s) => ['done', 'error', 'offline'].includes(document.querySelector(s).dataset.state), box, { timeout: 60000 });
  // Handbook: the Hartree–Fock box sits only after the compute-engines chapter.
  const p = await open();
  await stand(p);
  await go(p, '/manual/index.html#p12-cat10a');
  const box = '.guide-try-run';
  await p.waitForSelector(`${box}[data-ready=true]`);
  assert.match(await text(p, `${box} .py-status`), /约 9\.2 MB，含 numpy/, 'says how much the first run downloads');
  assert.match(await p.inputValue(`${box} .py-code`), /^R = 1\.4 /m);
  await p.click(`${box} .py-run`);
  await settled(p, box);
  assert.equal(await p.getAttribute(box, 'data-state'), 'done');
  assert.match(await text(p, `${box} .py-out`), NET ? /total energy\s+-1\.116714 hartree/ : /stand-in run/);
  assert.ok(await p.isVisible(`${box} .py-chart canvas`), 'the chart is drawn');
  await p.fill(`${box} .py-code`, 'x = 1\nprint(y)\n');
  await p.click(`${box} .py-run`);
  await settled(p, box);
  assert.equal(await p.getAttribute(box, 'data-state'), 'error');
  const err = await text(p, `${box} .py-out`);
  assert.match(err, /File "h2_rhf\.py", line 2[\s\S]*NameError/); assert.doesNotMatch(err, /_pyodide/, 'Pyodide\'s own frames are dropped');
  await p.fill(`${box} .py-code`, 'while True:\n    pass\n');
  await p.click(`${box} .py-run`);
  await p.waitForSelector(`${box}[data-state=running]`);
  await p.click(`${box} .py-stop`);
  assert.equal(await p.getAttribute(box, 'data-state'), 'stopped');
  await p.click(`${box} .py-reset`);
  assert.match(await p.inputValue(`${box} .py-code`), /^# Restricted Hartree-Fock/);
  await p.click('#guide-next');
  assert.ok(await p.locator('.guide-try').isHidden(), 'other chapters have no box');
  await finish(p);
  // Pavilion: English and phone width.
  const e = await open({ viewport: { width: 390, height: 844 } });
  await stand(e);
  await go(e, '/quantum/physics/index.html?lang=en#c-wave');
  const qb = '#c-wave .qp-py-run';
  await e.waitForSelector(`${qb}[data-ready=true]`);
  assert.equal(await text(e, `${qb} .py-run`), 'Run');
  await e.click(`${qb} .py-run`);
  await settled(e, qb);
  assert.match(await text(e, `${qb} .py-out`), NET ? /^ 0 {4}0\.499988 {4}0\.500000/m : /stand-in run/);
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll at phone width');
  await finish(e);
  // Offline: says so and starts nothing.
  const o = await open();
  await go(o, '/quantum/physics/index.html#c-wave');
  await o.context().setOffline(true);
  await o.click(`${qb} .py-run`);
  assert.match(await text(o, `${qb} .py-status`), /现在离线/);
  assert.equal(o.workers().length, 0);
  await finish(o);
});

check('playground 15: a mirror steers the wave packet into the box; the demo is not scored', async () => {
  const p = await open();
  await go(p, '/qchem/index.html#play-wave');
  const at = async (cx, cy) => { const b = await p.locator('#wv-cv').boundingBox(), G = b.width < 520 ? b.width : Math.min(b.height, b.width * 0.68); return [b.x + cx * G / 128, b.y + cy * G / 128]; };
  await p.click('#wv-levels button >> nth=2');
  const [x0, y0] = await at(81, 105), [x1, y1] = await at(101, 85);
  await p.mouse.move(x0, y0); await p.mouse.down(); await p.mouse.move(x1, y1, { steps: 30 }); await p.mouse.up();
  await p.click('#wv-go');
  await p.waitForFunction(() => /过关|还没过关/.test(document.getElementById('wv-msg').textContent), null, { timeout: 60000 });
  assert.match(await text(p, '#wv-msg'), /过关！框里的概率最高/);
  const best = () => p.evaluate(() => JSON.parse(localStorage.getItem('molastria-play')).wave);
  assert.ok((await best()).steer >= 1);
  await p.click('#wv-levels button >> nth=1'); await p.click('#wv-demo'); await p.click('#wv-go');
  await p.waitForFunction(() => /示范解法：/.test(document.getElementById('wv-msg').textContent), null, { timeout: 60000 });
  assert.equal((await best()).tunnel, undefined);
  assert.ok(await p.$eval('#wv-cv', (e) => e.dataset.msPerStep));
  await finish(p);
});

check('playground 16–19 (3D hall): drag an electron pair, turn a molecule to read R/S, Miller planes, Bloch-sphere gates', async () => {
  const p = await open();
  const best = () => p.evaluate(() => JSON.parse(localStorage.getItem('molastria-play') || '{}'));
  // 16: CO₂. Drag one oxygen anywhere: on release it slides to the far side of the carbon, which is the minimum.
  await go(p, '/qchem/index.html#play-vsepr');
  await p.click('#vs-levels button >> nth=0');
  const [x0, y0] = JSON.parse(await p.$eval('#vs-cv', (e) => e.dataset.points))[0], box = await p.locator('#vs-cv').boundingBox();
  await p.mouse.move(box.x + x0, box.y + y0); await p.mouse.down(); await p.mouse.move(box.x + x0 + 30, box.y + y0 + 20, { steps: 8 }); await p.mouse.up();
  await p.waitForSelector('#vs-ask:not([hidden])');
  assert.match(await text(p, '#vs-msg'), /排好了！用了 1 次拖动/);
  await p.click('#vs-choices button:text-is("直线形")');
  assert.equal((await best()).vsepr.co2, 3);
  // PCl₅: “auto relax” finds the trigonal bipyramid, a wrong name is marked, and nothing is scored.
  await p.click('#vs-levels button >> nth=6'); await p.click('#vs-auto');
  await p.waitForSelector('#vs-ask:not([hidden])');
  await p.click('#vs-choices button:text-is("四方锥形")');
  assert.match(await text(p, '#vs-msg'), /不是这个/);
  await p.click('#vs-choices button:text-is("三角双锥形")');
  assert.match(await text(p, '#vs-msg'), /不计分/);
  assert.equal((await best()).vsepr.pcl5, undefined);
  // 17: R and S stay locked until group 4 points away; turn the molecule with the keyboard (30° steps, then 10°).
  await go(p, '/qchem/index.html#play-chiral');
  assert.ok(await p.isDisabled('#ch-ans [data-a=R]'));
  await p.focus('#ch-cv');
  const away = async () => Number(await p.$eval('#ch-cv', (e) => e.dataset.away));
  for (let i = 0; i < 400 && await away() > 28; i++) await p.keyboard.press(i < 156 ? (i % 13 === 12 ? 'Shift+ArrowDown' : 'Shift+ArrowRight') : (i % 37 === 36 ? 'ArrowDown' : 'ArrowRight'));
  assert.ok(await p.isEnabled('#ch-ans [data-a=R]'));
  await p.click('#ch-ans [data-a=R]');
  assert.match(await text(p, '#ch-msg'), /^(对了：R|应该是 S)/);
  // 18: a wrong answer is drawn and marked; the shown answer checks out but is not scored.
  await go(p, '/qchem/index.html#play-miller');
  await p.click('#mi-steps [data-i="0"][data-d="-1"]'); await p.click('#mi-steps [data-i="0"][data-d="-1"]'); await p.click('#mi-steps [data-i="1"][data-d="-1"]'); await p.click('#mi-steps [data-i="1"][data-d="-1"]');
  await p.click('#mi-go');
  assert.match(await text(p, '#mi-msg'), /^还不对：/);
  await p.click('#mi-show'); await p.click('#mi-go');
  assert.match(await text(p, '#mi-msg'), /看过答案，这一题不计分/);
  // 19: |1⟩ without X is H Z H, three gates: three stars.
  await go(p, '/qchem/index.html#play-bloch');
  await p.click('#bl-levels button >> nth=1');
  for (const g of ['H', 'Z', 'H']) { await p.click(`#bl-gates [data-g=${g}]`); await p.waitForFunction(() => !document.querySelector('#bl-gates button').disabled || /到了/.test(document.getElementById('bl-msg').textContent)); }
  assert.match(await text(p, '#bl-msg'), /到了！★★★/);
  assert.equal((await best()).bloch.one, 3);
  await go(p, '/qchem/index.html');
  assert.match(await text(p, '.play-card [data-best=bloch]'), /已得 3 \/ 27 颗星/);
  await finish(p);
});

check('playground 20 (quantum world): the WebGL page loads in its frame, switches scenes, follows the language and theme, pauses when left', async () => {
  const p = await open();
  await go(p, '/qchem/index.html#play-world');
  const frame = p.frameLocator('#qw-frame');
  await frame.locator('#nav button[data-k=atom]').waitFor();
  const f = p.frames().find((x) => x.url().includes('/qchem/world/'));
  assert.ok(f, 'the frame loaded world/');
  assert.match(f.url(), /embed=1/);
  assert.equal(await f.$eval('#home', (e) => getComputedStyle(e).display), 'none', 'no "back" link inside the playground');
  if (await f.$eval('#nogl', (e) => !e.hidden)) { console.log('    (no WebGL2 in this browser: checked the notice only)'); return; }
  await f.waitForFunction(() => window.__quantum && window.__quantum.time > 0.2);
  // scenes: the nav switches the panel; the tunnelling read-out has both transmissions and the barrier is the slider's width
  await frame.locator('#nav button[data-k=tun]').click();
  assert.ok(await f.isVisible('section[data-k=tun]'));
  await f.waitForFunction(() => /T = \d/.test(document.querySelector('#tRead').textContent));
  assert.match(await f.textContent('#tRead'), /平面波理论透射率 T = 23\.5%.*按波包的动量分布平均 23\.9%/);
  assert.equal(await f.evaluate(() => window.__quantum.mods.tun.sim.w), 1);
  await frame.locator('#nav button[data-k=bell]').click();
  await f.evaluate(() => window.__quantum.advance(3));
  assert.match(await f.textContent('#bRead'), /已统计 \d+ 对/);
  // leaving the tab pauses the scene; coming back resumes it
  await go(p, '/qchem/index.html#play-bloch');
  await f.waitForFunction(() => !window.__quantum.running);
  await go(p, '/qchem/index.html#play-world');
  await f.waitForFunction(() => window.__quantum.running);
  // the site's theme reaches the frame
  await p.evaluate(() => { localStorage.setItem('chemhub-theme', 'light'); document.documentElement.dataset.theme = 'light'; window.dispatchEvent(new Event('resize')); });
  await f.waitForFunction(() => window.__quantum.light === true);
  await p.evaluate(() => { localStorage.setItem('chemhub-theme', 'dark'); document.documentElement.dataset.theme = 'dark'; window.dispatchEvent(new Event('resize')); });
  await f.waitForFunction(() => window.__quantum.light === false);
  // English: the frame gets ?lang=en and writes its own English
  await go(p, '/qchem/index.html?lang=en#play-world');
  const g = await (async () => { for (let i = 0; i < 50; i++) { const x = p.frames().find((y) => /\/qchem\/world\/.*lang=en/.test(y.url())); if (x) return x; await p.waitForTimeout(100); } })();
  assert.ok(g, 'the frame reloaded in English');
  await g.waitForSelector('#nav button[data-k=slit]');
  assert.equal(await g.textContent('#nav button[data-k=slit]'), 'Slits');
  assert.equal(await g.textContent('section[data-k=overview] h2'), 'The quantum world, as I see it');
  await p.evaluate(() => localStorage.removeItem('chemhub-theme'));
  await p.close();
});

check('formula questions: MathLive answers graded with targeted hints, nudge, worked answer, stored progress, text fallback, English', async () => {
  const quiz = async (p, path, sel, kind = 'math-field') => {
    await go(p, path);
    await p.waitForTimeout(300); // the page scrolls to the chapter list 60 ms after the hash is read
    await p.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'start' }), sel);
    await p.waitForSelector(`${sel} ${kind}`, { timeout: 40000 }); // MathLive loads from jsDelivr once the block is in view
  };
  const grade = async (p, li, value) => {
    await p.evaluate(([s, v]) => { document.querySelector(`${s} math-field, ${s} .fq-text`).value = v; document.querySelector(`${s} .fq-check`).click(); }, [li, value]);
    await p.waitForFunction((s) => { const f = document.querySelector(`${s} .fq-fb`); return f.textContent && !/判分|Checking/.test(f.textContent); }, li, { timeout: 40000 }); // Compute Engine loads on first check
    return text(p, `${li} .fq-fb`);
  };
  const p = await open();
  await quiz(p, '/quantum/physics/index.html#c-wave', '#c-wave .fq');
  const li = '#c-wave #fq-wave-1';
  assert.match(await grade(p, li, String.raw`\frac{n^2\pi^2\hbar^2}{8mL^2}`), /^提示：.*换成 ħ/, 'the h-versus-ħ mistake gets its own hint');
  assert.ok(await p.isHidden(`${li} .fq-hint`) && await p.isHidden(`${li} .fq-sol`));
  assert.match(await grade(p, li, String.raw`\frac{n^2\pi^2\hbar^2}{mL^2}`), /^提示：.*p²\/\(2m\)/);
  assert.match(await text(p, `${li} .fq-hint`), /^再想想：/, 'a general nudge after two tries');
  assert.match(await grade(p, li, String.raw`\frac{\hbar^2}{2mL^2}`), /答案里应该出现：n/);
  assert.ok(await p.isVisible(`${li} .fq-sol`), 'the worked answer opens after three tries');
  assert.match(await grade(p, li, String.raw`\frac{n^2h^2}{8mL^2}`), /^答对了/, 'written with h instead of ħ is still right');
  assert.match(await grade(p, '#c-wave #fq-wave-2', String.raw`\sqrt{\frac{2}{L}}`), /^答对了/);
  assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-qp-quiz'))).sort(), ['wave-1', 'wave-2']);
  await p.reload();
  await p.waitForSelector('#c-wave #fq-wave-1 .fq-done');
  await finish(p);
  // jsDelivr unreachable: plain text boxes with ASCII maths and a note; still graded.
  const t = await open();
  await t.context().route(/cdn\.jsdelivr\.net/, (r) => r.abort());
  await quiz(t, '/fundamental-science/math/index.html#m-la', '#m-la .fq', '.fq-text');
  assert.match(await text(t, '#m-la .fq-note'), /普通文本框/);
  await t.fill('#m-la #fq-la-1 .fq-text', 'alpha+-beta');
  await t.press('#m-la #fq-la-1 .fq-text', 'Enter');
  await t.waitForFunction(() => /答对了/.test(document.querySelector('#m-la #fq-la-1 .fq-fb').textContent));
  assert.match(await grade(t, '#m-la #fq-la-2', '8^4'), /^提示：.*8⁴/);
  await finish(t);
  // English, phone width: the block is English and fits.
  const e = await open({ viewport: { width: 390, height: 844 } });
  await quiz(e, '/quantum/physics/index.html?lang=en#c-ent', '#c-ent .fq');
  assert.match(await text(e, '#c-ent .fq-h'), /Work it out/);
  assert.match(await grade(e, '#c-ent #fq-ent-1', '2'), /^Hint: 2 is the bound for local hidden variables/);
  assert.match(await grade(e, '#c-ent #fq-ent-1', String.raw`2\sqrt{2}`), /^Correct/);
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  await finish(e);
});

check('home glass switches: loaded only near view, silent until pressed, one plays at a time, keyboard works, bilingual', async () => {
  // Count AudioContexts the page creates: none may exist before a press (no autoplay).
  const countAudio = () => { const A = window.AudioContext; window.__acN = 0; if (A) window.AudioContext = class extends A { constructor(...a) { super(...a); window.__acN++; } }; };
  let p = await open({ init: countAudio });
  // The discussion-room card above grows when the latest messages arrive (earlier checks leave some): an empty summary keeps
  // the distance to this block what the first layout says.
  await p.route('**/chat/summary', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"state":"on","online":0,"rooms":7,"top":[],"latest":[]}' }));
  // The weekly-picks card between them appears once an issue exists (earlier checks generate one) and pushes the block down
  // after the observer has fired: no issue keeps that card folded away.
  await p.route('**/digest/preview', (r) => r.fulfill({ status: 404, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' }));
  // The loader starts 400 px before the block scrolls in. Where the block is when the script is asked for is what counts: a
  // look after the page settles races cards above it that grow or shrink while the home page fills in.
  let askedAt = null;
  await p.route('**/viewer/glass-switch.js', async (r) => {
    askedAt = await p.evaluate(() => document.getElementById('glass-duo').getBoundingClientRect().top - innerHeight).catch(() => null);
    await r.continue();
  });
  await go(p, '/index.html');
  if (askedAt !== null) assert.ok(askedAt < 400 + 60, `not loaded before scrolling near it (asked for ${Math.round(askedAt)} px below the screen)`);
  await p.locator('#glass-duo').scrollIntoViewIfNeeded();
  await p.waitForSelector('#glass-duo .gsw-hydrogen .gsw-switch');
  await p.waitForSelector('#glass-duo .gsw-blackhole .gsw-switch');
  await p.waitForTimeout(500);
  assert.equal(await p.evaluate(() => window.__acN), 0, 'no audio before a press');
  const H = '#glass-duo .gsw-hydrogen', B = '#glass-duo .gsw-blackhole';
  await p.click(`${H} .gsw-switch`);
  assert.equal(await p.getAttribute(`${H} .gsw-switch`, 'aria-checked'), 'true');
  assert.equal(await text(p, `${H} .gsw-state`), '2p 激发态');
  assert.ok(await p.evaluate(() => window.__acN) >= 1, 'audio starts on a press');
  await p.waitForFunction((sel) => /−3\.40 eV/.test(document.querySelector(sel).textContent), `${H} .gsw-read`);
  // Turning the black hole on turns the hydrogen off: one switch sounds at a time.
  await p.click(`${B} .gsw-switch`);
  assert.equal(await p.getAttribute(`${B} .gsw-switch`, 'aria-checked'), 'true');
  assert.equal(await p.getAttribute(`${H} .gsw-switch`, 'aria-checked'), 'false');
  assert.equal(await text(p, `${H} .gsw-state`), '1s 基态');
  // Keyboard: Space on the focused switch toggles it.
  await p.focus(`${B} .gsw-switch`);
  await p.keyboard.press('Space');
  assert.equal(await p.getAttribute(`${B} .gsw-switch`, 'aria-checked'), 'false');
  assert.equal(await text(p, `${B} .gsw-state`), '静默');
  await finish(p);
  // English: the switches carry their own English (translate="no"), the section copy comes from the dictionary.
  p = await open({ init: () => { try { localStorage.setItem('chemhub-lang', 'en'); } catch (e) {} } });
  await go(p, '/index.html?lang=en');
  await p.locator('#glass-duo').scrollIntoViewIfNeeded();
  await p.waitForSelector('#glass-duo .gsw-blackhole .gsw-switch');
  assert.equal(await text(p, `${H} .gsw-state`), '1s ground state');
  assert.equal(await p.getAttribute(`${B} .gsw-switch`, 'aria-label'), 'Cosmic music');
  await p.waitForFunction(() => !/[㐀-鿿]/.test(document.getElementById('glass-duo').innerText));
  await finish(p);
});
check('phone width: no sideways scrolling', async () => {
  for (const path of ['/index.html', '/manual/index.html', '/journals/index.html', '/scimodels/index.html', '/videos/index.html', '/fundamental-science/index.html', '/fundamental-science/math/index.html', '/quantum/biology/index.html', '/quantum/algorithms/index.html', '/quantum/computing/index.html', '/nmr/index.html', '/news/index.html', '/toronto/index.html', '/industry/index.html', '/spectra/index.html', '/ai-math/index.html', '/nequip/index.html', '/reaction/index.html', '/macro/index.html', '/optics/index.html', '/quasiparticles/index.html', '/quasiparticles/phonons/index.html', '/group-theory/index.html', '/md/index.html', '/tensor/index.html', '/photochem/index.html', '/em/index.html', '/ai-labs/index.html', '/chem-ml/index.html', '/world-models/index.html', '/protein-design/index.html', '/catalysts/index.html', '/dft/index.html', '/dft/history/index.html', '/pro/index.html', '/pro/account.html', '/hub/index.html', '/particles/index.html', '/radar/index.html', '/research-atlas/index.html', '/qchem/index.html', '/digest/index.html', '/meta/index.html', '/models/index.html', '/download/index.html', '/about/index.html', '/api/index.html', '/review/index.html', '/learn/index.html', '/open-models/index.html', '/open-models/deepmind/index.html', '/programming/index.html', '/chat/index.html']) {
    const p = await open({ viewport: { width: 390, height: 844 } });
    await go(p, path);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `sideways scroll on ${path}`);
    await p.context().close();
  }
});

// ── discussion rooms (/chat/, deploy/chat.js behind tools/chat-local.ts) ─
/** A signed-in person on a bare WebSocket (no browser), to put something in the rooms that a page should then show. */
// Sign-in codes are limited to 20 an hour per address, and the whole suite signs in from one: the chat checks sign in
// over the API, each from an address of its own (TEST-NET-2), so they neither hit that limit nor use it up for others.
let chatAddr = 0;
async function chatToken(email) {
  const headers = { 'Content-Type': 'application/json', Origin: SITE, 'CF-Connecting-IP': `198.51.100.${(++chatAddr % 250) + 1}` };
  const post = async (path, body) => (await fetch(API + path, { method: 'POST', headers, body: JSON.stringify(body) })).json();
  const { devCode } = await post('/auth/start', { email });
  const { token } = await post('/auth/verify', { email, code: devCode });
  assert.ok(token, `no session for ${email}`);
  return token;
}
async function chatPerson(email, name) {
  const token = await chatToken(email);
  const ws = new WebSocket(`${API.replace('http', 'ws')}/chat/ws`, ['molastria-chat', `t.${token}`]);
  const frames = [], waiting = [];
  ws.addEventListener('message', (e) => {
    if (!String(e.data).startsWith('{')) return;
    const f = JSON.parse(e.data);
    frames.push(f);
    for (const w of [...waiting]) if (w.test(f)) { waiting.splice(waiting.indexOf(w), 1); w.resolve(f); }
  });
  await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', () => no(new Error('the chat WebSocket did not open')), { once: true }); });
  const until = (test, what) => frames.find(test) ? Promise.resolve(frames.find(test)) : new Promise((resolve, reject) => {
    waiting.push({ test, resolve });
    setTimeout(() => reject(new Error(`chat: no ${what} for ${email}; last frames ${JSON.stringify(frames.slice(-3))}`)), 8000);
  });
  let n = 0, last = 0;
  const ask = async (f) => { const cid = `e2e${++n}${randomBytes(3).toString('hex')}`; ws.send(JSON.stringify({ ...f, cid })); const r = await until((x) => x.cid === cid, f.t); assert.notEqual(r.t, 'err', `chat ${f.t}: ${r.code}`); return r; };
  await until((f) => f.t === 'hello', 'hello');
  await ask({ t: 'name', name });
  return {
    frames, until, ask, close: () => ws.close(),
    async say(room, text) { // the rooms take one message every 1.5 s from a person
      await new Promise((r) => setTimeout(r, Math.max(0, last + 1650 - Date.now())));
      const r = await ask({ t: 'say', room, text });
      last = Date.now();
      return r.m;
    }
  };
}
const chatSaid = (p, s) => p.waitForFunction((x) => [...document.querySelectorAll('.ch-rows .ch-msg .ch-text')].some((el) => el.textContent.includes(x)), s);
const chatRow = (p, s) => p.locator('.ch-rows .ch-msg').filter({ has: p.locator('.ch-text', { hasText: s }) }).last(); // by its own text, not by a line it quotes
async function chatSignedIn(email, hash) {
  const token = await chatToken(email);
  const p = await open({ init: (tk) => { try { localStorage.setItem('molastria-session', tk); } catch {} }, initArg: token });
  await go(p, `/chat/index.html${hash}`);
  return p;
}
async function chatNickname(p, name) {
  await p.waitForSelector('#ch-name');
  await p.fill('#ch-name', name);
  await p.click('dialog.ch-dlg button[type=submit]');
  await p.waitForSelector('#ch-name', { state: 'detached' });
}

check('chat: a guest reads every room, cannot post, and is offered the sign-in page', async () => {
  const p = await open();
  await go(p, '/chat/index.html#r-qc');
  await p.waitForSelector('a.ch-room[data-room="qc"][aria-current="true"]');
  assert.deepEqual(await p.$$eval('a.ch-room[data-kind="official"]', (a) => a.map((x) => x.dataset.room)), ['lobby', 'qc', 'mlip', 'software', 'papers', 'study', 'site']);
  assert.match(await text(p, '.ch-status'), /\d+ 人在线/);
  assert.match(await text(p, '#ch-hint'), /发言需要免费账号/);
  // Guests can draft, then sign in from the room. Nothing appears in the room log before sign-in.
  const draft = '访客草稿 · e2e';
  await p.fill('#ch-input', draft);
  await p.click('#ch-send');
  assert.equal(await text(p, 'dialog.ch-dlg[open] h2'), '登录后发布你的消息');
  assert.equal(await chatRow(p, draft).count(), 0);
  await p.keyboard.press('Escape');
  assert.equal(await p.inputValue('#ch-input'), draft);
  await p.click('#ch-new-room');
  assert.equal(await text(p, 'dialog.ch-dlg[open] h2'), '登录后开启新房间');
  await p.keyboard.press('Escape');
  // The two links under the room list lead to sections that exist.
  const foot = await p.$$eval('#ch-foot a', (a) => a.map((x) => x.href));
  assert.equal(foot.length, 2);
  for (const href of foot) {
    const [page, id] = href.split('#');
    assert.ok(id && (await (await p.request.get(page)).text()).includes(`id="${id}"`), `${href} has its section`);
  }
  await finish(p);
});

check('chat: two people talk live: nickname, message, unread, reply, markup stays text, delete, a room of their own', async () => {
  const a = await chatSignedIn('chat-ada@example.com', '#r-study');
  await a.waitForSelector('#ch-input');
  // The first message asks for a nickname and is sent once the name is taken.
  await a.fill('#ch-input', 'e2e 第一问：B3LYP 还是 TPSSh？');
  await a.press('#ch-input', 'Enter');
  await chatNickname(a, 'Ada_e2e');
  await chatSaid(a, 'e2e 第一问');
  assert.equal(await a.inputValue('#ch-input'), '');

  const b = await chatSignedIn('chat-ben@example.com', '#r-study');
  await chatSaid(b, 'e2e 第一问'); // history for someone who arrives later
  await b.click('#ch-name-btn');
  await chatNickname(b, 'Ben_e2e');
  await b.click('a.ch-room[data-room="lobby"]');
  await b.waitForSelector('a.ch-room[data-room="lobby"][aria-current="true"]');

  // A message in a room that is not open shows as unread; opening the room clears it.
  await a.fill('#ch-input', 'e2e 第二问：def2-TZVP 够吗');
  await a.press('#ch-input', 'Enter');
  await chatSaid(a, 'e2e 第二问');
  await b.waitForSelector('a.ch-room[data-room="study"][data-unread]');
  await b.click('a.ch-room[data-room="study"]');
  await chatSaid(b, 'e2e 第二问');
  await b.waitForSelector('a.ch-room[data-room="study"]:not([data-unread])');

  // A reply carries the line it answers.
  const second = chatRow(b, 'e2e 第二问');
  await second.hover();
  await second.locator('.ch-act-reply').click();
  assert.match(await text(b, '#ch-replying'), /Ada_e2e/);
  await b.fill('#ch-input', 'e2e 回答：单点够了');
  await b.press('#ch-input', 'Enter');
  await chatSaid(a, 'e2e 回答');
  assert.match(await chatRow(a, 'e2e 回答').locator('.ch-quote').textContent(), /Ada_e2e.*e2e 第二问/s);

  // What people type is text: no element comes out of it, a web address becomes a link that says it is user content.
  await a.fill('#ch-input', '<img src=x onerror="window.__chatXss=1"> <b>e2e-bold</b> 见 https://example.org/a?b=1 和 javascript:alert(1)');
  await a.press('#ch-input', 'Enter');
  await chatSaid(b, 'e2e-bold');
  const markup = chatRow(b, 'e2e-bold').locator('.ch-text');
  assert.equal(await markup.locator('img, b').count(), 0);
  assert.equal(await b.evaluate(() => window.__chatXss), undefined);
  assert.deepEqual(await markup.locator('a').evaluateAll((l) => l.map((x) => [x.getAttribute('href'), x.target, x.rel])), [['https://example.org/a?b=1', '_blank', 'noopener noreferrer nofollow ugc']]);

  // Deleting your own message blanks it for everybody.
  const mine = chatRow(a, 'e2e 第二问：def2');
  await mine.hover();
  await mine.locator('.ch-act-more').click();
  await a.click('dialog.ch-menu button.danger');
  await a.click('dialog.ch-dlg .ch-btn.danger.solid');
  await b.waitForFunction(() => [...document.querySelectorAll('.ch-rows .ch-msg.gone .ch-text')].some((x) => x.textContent === '这条消息已删除'));
  assert.equal(await b.locator('.ch-rows .ch-msg .ch-text', { hasText: 'e2e 第二问：def2' }).count(), 0);

  // A room of one's own: it opens at once, has its address, and a guest can walk in by that address.
  await a.click('#ch-new-room');
  await a.fill('#ch-room-title', 'E2E reading group');
  await a.fill('#ch-room-topic', 'One paper a week');
  await a.click('dialog.ch-dlg button[type=submit]');
  await a.waitForFunction(() => /^#r-[a-z0-9]+$/.test(location.hash) && document.querySelector('#ch-pane h2')?.textContent.includes('E2E reading group'));
  const room = await a.evaluate(() => location.hash);
  await b.waitForSelector(`a.ch-room[data-room="${room.slice(3)}"]`); // the list of everyone who is connected gets it
  const g = await open();
  await go(g, `/chat/index.html${room}`);
  await g.waitForFunction(() => document.querySelector('#ch-pane h2')?.textContent.includes('E2E reading group'));
  await g.context().close();
  // …and the next one has to wait: one new room in ten minutes.
  await a.click('#ch-new-room');
  await a.fill('#ch-room-title', 'E2E second room');
  await a.click('dialog.ch-dlg button[type=submit]');
  await a.waitForSelector('#ch-room-say[data-bad]');
  assert.ok((await text(a, '#ch-room-say')).length > 4);
  await finish(a);
  await finish(b);
});

check('chat: a report reaches the owner\'s panel; delete and mute take effect at once; unmute gives the voice back', async () => {
  const dave = await chatPerson('chat-dave@example.com', 'Dave_e2e');
  await dave.say('site', 'e2e 广告：便宜的机时，加我');
  const e = await chatSignedIn('chat-erin@example.com', '#r-site');
  await chatSaid(e, 'e2e 广告');
  const row = chatRow(e, 'e2e 广告');
  await row.hover();
  await row.locator('.ch-act-more').click();
  await e.locator('dialog.ch-menu button', { hasText: '举报' }).click();
  await chatNickname(e, 'Erin_e2e'); // reporting needs a nickname as well; the report dialog follows
  await e.fill('#ch-report-why', 'e2e 广告刷屏');
  await e.click('dialog.ch-dlg button[type=submit]');
  await e.waitForFunction(() => document.querySelector('.ch-toast')?.textContent.includes('已举报'));

  const o = await chatSignedIn('chat-owner@example.com', '#mod'); // a third admin: the other checks spend admin@example.com's five codes an hour
  const report = o.locator('.ch-report', { hasText: 'e2e 广告：便宜的机时' });
  await report.waitFor();
  assert.match(await report.textContent(), /Dave_e2e/);
  assert.match(await report.locator('.ch-reasons').textContent(), /e2e 广告刷屏/);
  await report.locator('button', { hasText: '删除并禁言 1 天' }).click();
  await report.waitFor({ state: 'detached' });
  const held = o.locator('.ch-users li', { hasText: 'Dave_e2e' });
  await held.waitFor();
  // The author is told at once, and everybody sees the message go.
  const muted = await dave.until((f) => f.t === 'me' && f.me.muted > Date.now(), 'mute');
  assert.ok(muted.me.muted - Date.now() > 23 * 3600e3);
  await e.waitForFunction(() => [...document.querySelectorAll('.ch-rows .ch-msg.gone .ch-text')].some((x) => x.textContent === '这条消息已被站长删除'));
  await assert.rejects(dave.ask({ t: 'say', room: 'site', text: 'e2e 还能说话吗' }), /muted/); // refused by the server, whatever a page shows
  await held.locator('button', { hasText: '解除禁言' }).click();
  await dave.until((f) => f.t === 'me' && f.me.muted === 0 && dave.frames.indexOf(f) > dave.frames.indexOf(muted), 'unmute');
  // A guest who types the panel's address gets the rooms, and is told why.
  const g = await open();
  await go(g, '/chat/index.html#mod');
  await g.waitForFunction(() => document.querySelector('.ch-toast')?.textContent.includes('只有站长'));
  assert.equal(await g.$('.ch-report'), null);
  await g.context().close();
  dave.close();
  await finish(e);
  await finish(o);
});

check('chat: the daily problem is the same for everyone today, graded in place, and hands a draft to the study room', async () => {
  const req = (await import('node:module')).createRequire(import.meta.url);
  const D = req('../../public/chat/daily-core.js');
  const vmLoad = async (file, name) => { const ctx = { window: {} }; (await import('node:vm')).runInNewContext(readFileSync(join(ROOT, 'public', file), 'utf8'), ctx); return ctx.window[name]; };
  const want = D.pick(D.pool({ qp: await vmLoad('quantum/physics/qp-quiz.js', 'MOLASTRIA_QP_QUIZ'), fm: await vmLoad('fundamental-science/math/fm-quiz.js', 'MOLASTRIA_FM_QUIZ') }), D.dayKey());
  const p = await chatSignedIn('chat-dora@example.com', '#r-lobby');
  await p.waitForSelector('a.ch-room[data-room="lobby"][aria-current="true"]');
  const card = await text(p, '#ch-daily');
  assert.match(card, /每日一题/); assert.doesNotMatch(card, /已答对/);
  await p.click('.ch-daily-btn');
  await p.waitForSelector('dialog.ch-daily-dlg .fq-item', { timeout: 40000 });
  assert.equal(await p.getAttribute('dialog.ch-daily-dlg .fq-item', 'data-q'), want.item.id, 'the problem the core picks for today');
  assert.match(await p.getAttribute('dialog.ch-daily-dlg .ch-daily-src a', 'href'), want.set === 'qp' ? new RegExp(`quantum/physics/index\\.html#c-${want.chapter}$`) : new RegExp(`math/index\\.html#m-${want.chapter}$`));
  await p.waitForSelector('dialog.ch-daily-dlg :is(math-field, .fq-text)', { timeout: 40000 });
  await p.evaluate((v) => { document.querySelector('dialog.ch-daily-dlg :is(math-field, .fq-text)').value = v; document.querySelector('dialog.ch-daily-dlg .fq-check').click(); }, want.item.answer);
  await p.waitForFunction(() => /答对了/.test(document.querySelector('dialog.ch-daily-dlg .fq-fb').textContent), null, { timeout: 40000 });
  assert.ok(JSON.parse(await p.evaluate((k) => localStorage.getItem(k), D.SETS[want.set].store)).includes(want.item.id), 'counts in its section too');
  await p.click('dialog.ch-daily-dlg .ch-dlg-f .ch-btn.primary');
  await p.waitForSelector('a.ch-room[data-room="study"][aria-current="true"]');
  await p.waitForSelector('#ch-input');
  assert.match(await p.inputValue('#ch-input'), /^【每日一题 \d\d-\d\d】[\s\S]+\n我的思路：$/);
  await p.waitForFunction(() => /已答对/.test(document.getElementById('ch-daily').textContent), null, { timeout: 5000 });
  await p.reload();
  await p.waitForSelector('.ch-daily-btn[data-solved]');
  await finish(p);
});

check('chat: English and a phone: the page speaks English by itself, list first, one column, no sideways scroll', async () => {
  const p = await open({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, init: () => { try { localStorage.setItem('chemhub-lang', 'en'); } catch (e) {} } });
  await go(p, '/chat/index.html?lang=en');
  await p.waitForSelector('a.ch-room[data-room="mlip"]');
  assert.equal(await p.getAttribute('#ch-app', 'data-view'), 'list');
  assert.match(await text(p, '.ch-h1'), /Discussion rooms/);
  assert.equal(await text(p, 'a.ch-room[data-room="mlip"] .ch-room-t'), 'ML potentials & models');
  // Official rooms, the status line, the buttons: nothing of the page's own is left in Chinese (community rooms are named by people).
  assert.deepEqual(await p.evaluate(() => {
    const out = [], w = document.createTreeWalker(document.getElementById('ch-app'), NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('a.ch-room:not([data-kind="official"]), .ch-text, .ch-quote, .ch-name')) out.push(n.nodeValue.trim());
    return out;
  }), []);
  await p.tap('a.ch-room[data-room="mlip"]');
  await p.waitForFunction(() => document.getElementById('ch-app').dataset.view === 'pane' && location.hash === '#r-mlip');
  assert.match(await text(p, '.ch-compose'), /Sign in/);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll in a room');
  await p.tap('#ch-back');
  await p.waitForFunction(() => document.getElementById('ch-app').dataset.view === 'list');
  await finish(p);
});

check('chat: post-sign-in actions resume for room creation, first-time drafts, and single-socket Google OAuth boot', async () => {
  const modalSignIn = async (p, email) => {
    await p.waitForSelector('#ch-auth-email');
    await p.fill('#ch-auth-email', email);
    await p.click('#ch-auth-submit');
    await p.waitForFunction(() => document.getElementById('ch-auth-code')?.value.length === 6, null, { timeout: 10000 });
    await p.click('#ch-auth-submit');
    await p.waitForSelector('#ch-auth-email', { state: 'detached' });
  };

  // 1. First-time user drafts as a guest, signs in via email OTP, sets nickname → draft auto-sends.
  const p1 = await open();
  await go(p1, '/chat/index.html#r-qc');
  await p1.waitForSelector('#ch-input');
  const firstDraft = `e2e 首条草稿 ${randomBytes(3).toString('hex')}`;
  await p1.fill('#ch-input', firstDraft);
  await p1.click('#ch-send');
  assert.equal(await text(p1, 'dialog.ch-dlg[open] h2'), '登录后发布你的消息');
  await modalSignIn(p1, 'chat-first-send@example.com');
  await chatNickname(p1, 'FirstSend_e2e');
  await chatSaid(p1, firstDraft);
  assert.equal(await p1.inputValue('#ch-input'), '');
  await finish(p1);

  // Returning user (already has a nickname) drafts as a guest, signs in → draft stays in box with toast, not auto-sent.
  const p2 = await open();
  await go(p2, '/chat/index.html#r-qc');
  await p2.waitForSelector('#ch-input');
  const keptDraft = `e2e 保留草稿 ${randomBytes(3).toString('hex')}`;
  await p2.fill('#ch-input', keptDraft);
  await p2.click('#ch-send');
  await modalSignIn(p2, 'chat-first-send@example.com');
  await p2.waitForFunction(() => /草稿已保留/.test(document.querySelector('.ch-toast')?.textContent || ''));
  assert.equal(await p2.inputValue('#ch-input'), keptDraft);
  assert.equal(await chatRow(p2, keptDraft).count(), 0);
  await finish(p2);

  // 2. Guest clicks #ch-new-room, signs in via email OTP (first-time user) → nickname dialog → room dialog → room created.
  const p3 = await open();
  await go(p3, '/chat/index.html#r-lobby');
  await p3.waitForSelector('#ch-new-room');
  await p3.click('#ch-new-room');
  assert.equal(await text(p3, 'dialog.ch-dlg[open] h2'), '登录后开启新房间');
  await modalSignIn(p3, 'chat-room-otp@example.com');
  await chatNickname(p3, 'RoomOtp_e2e');
  await p3.waitForSelector('#ch-room-title');
  assert.equal(await text(p3, 'dialog.ch-dlg[open] h2'), '开一个房间');
  await p3.fill('#ch-room-title', 'OTP resumed room');
  await p3.click('dialog.ch-dlg button[type=submit]');
  await p3.waitForFunction(() => /^#r-[a-z0-9]+$/.test(location.hash) && document.querySelector('#ch-pane h2')?.textContent.includes('OTP resumed room'));
  await finish(p3);

  // 3. Guest clicks #ch-new-room, signs in via Google OAuth → single WebSocket on #google= boot and room dialog resumes.
  const gUser = await chatPerson('chat-room-google@example.com', 'RoomGoogle_e2e');
  gUser.close();
  const p4 = await open();
  await p4.context().route(/^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth/, (route) => {
    const q = new URL(route.request().url()).searchParams;
    const mail = Buffer.from('chat-room-google@example.com').toString('base64url');
    const back = `${q.get('redirect_uri')}?code=e2e.${mail}.${q.get('nonce')}&state=${q.get('state')}`;
    return route.fulfill({ status: 302, headers: { Location: back } });
  });
  await p4.context().route(`${API}/auth/google/start?*`, async (route) => {
    const res = await route.fetch({ maxRedirects: 0 });
    const h = res.headers();
    return route.fulfill({ status: 200, headers: { 'Content-Type': 'text/html', 'Set-Cookie': h['set-cookie'] }, body: `<script>location.replace(${JSON.stringify(h.location)})</script>` });
  });
  await go(p4, '/chat/index.html#r-lobby');
  await p4.waitForSelector('#ch-new-room');
  await p4.click('#ch-new-room');
  await p4.waitForSelector('#ch-auth-google-box:not([hidden])');
  let bootSockets = 0;
  p4.on('websocket', (ws) => { if (ws.url().includes('/chat/ws')) bootSockets++; });
  await p4.click('#ch-auth-google');
  await p4.waitForSelector('#ch-room-title');
  assert.equal(await text(p4, 'dialog.ch-dlg[open] h2'), '开一个房间');
  assert.equal(await p4.evaluate(() => location.hash), '#r-lobby');
  assert.equal(bootSockets, 1, 'Google OAuth return should open only one authenticated WebSocket');
  await finish(p4);
});

check('chat: pre-connect states hide sign-in CTAs, explain disabled sends, and show mobile pane status', async () => {
  const scenarios = [
    { name: 'retry', summary: { status: 500, body: '{}' }, expectHint: /Reconnecting/, expectErr: /Disconnected\. Reconnecting/, expectPane: /Reconnecting in \d+ s/, hasRetryBtn: true },
    { name: 'off', summary: { status: 200, body: '{"state":"off"}' }, expectHint: /closed for now/, expectErr: /closed for now/, expectPane: /closed for now/, hasRetryBtn: true },
    { name: 'missing', summary: { status: 404, body: '{}' }, expectHint: /not open yet/, expectErr: /not open yet/, expectPane: /not open yet/, hasRetryBtn: true },
    { name: 'offline', offline: true, expectHint: /offline/, expectErr: /offline/, expectPane: /offline/, hasRetryBtn: false },
  ];
  for (const sc of scenarios) {
    const p = await open({
      viewport: { width: 390, height: 844 },
      init: (isOffline) => {
        try { localStorage.setItem('chemhub-lang', 'en'); } catch {}
        if (isOffline) Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
        window.WebSocket = class FakeWebSocket {
          constructor() {
            this.readyState = 3;
            setTimeout(() => { if (this.onclose) this.onclose({ code: 1006 }); }, 15);
          }
          send() {}
          close() {}
        };
      },
      initArg: !!sc.offline,
    });
    if (sc.summary) {
      await p.context().route(`${API}/chat/summary`, (r) => r.fulfill({ status: sc.summary.status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: sc.summary.body }));
    }
    // The first retry lasts just 500–1000 ms. Freeze the page clock across
    // assertions so the next connection cannot replace the retry UI mid-check.
    if (sc.name === 'retry') {
      const start = Date.now();
      await p.clock.install({ time: start });
      await p.clock.pauseAt(start + 1000);
      await p.goto(SITE + '/chat/index.html?lang=en#r-lobby', { waitUntil: 'load' });
      await p.clock.runFor(80); // deliver the simulated socket close (15 ms)
    } else {
      await go(p, '/chat/index.html?lang=en#r-lobby');
    }
    await p.waitForSelector(`#ch-pane-status[data-s="${sc.name}"]:not([hidden])`);
    assert.equal(await p.getAttribute('#ch-app', 'data-view'), 'pane', `${sc.name}: mobile deep link opens pane`);
    assert.equal(await p.locator('#ch-empty-signin').count(), 0, `${sc.name}: #ch-empty-signin stays absent`);
    assert.equal(await p.locator('#ch-composer-signin').count(), 0, `${sc.name}: #ch-composer-signin stays absent`);
    assert.equal(await p.getAttribute('#ch-hint', 'data-guest'), null, `${sc.name}: #ch-hint omits data-guest`);
    assert.match(await text(p, '#ch-hint'), sc.expectHint, `${sc.name}: #ch-hint matches state`);
    assert.match(await text(p, '#ch-pane-status'), sc.expectPane, `${sc.name}: #ch-pane-status visible with state`);
    if (sc.hasRetryBtn) assert.match(await text(p, '#ch-pane-status button'), /Reconnect now/, `${sc.name}: pane status offers Reconnect now`);
    // Clicking a starter chip fills the composer and explains why #ch-send is disabled.
    await p.click('.ch-starter-chip');
    assert.equal(await p.isDisabled('#ch-send'), true, `${sc.name}: #ch-send stays disabled`);
    assert.equal(await p.getAttribute('#ch-err', 'data-soft'), '', `${sc.name}: #ch-err has data-soft`);
    assert.match(await text(p, '#ch-err'), sc.expectErr, `${sc.name}: #ch-err explains disabled send`);
    // Pressing Enter in #ch-input keeps the soft explanation and does not open sign-in.
    await p.press('#ch-input', 'Enter');
    assert.equal(await p.locator('dialog.ch-dlg[open]').count(), 0, `${sc.name}: Enter does not open sign-in modal`);
    assert.match(await text(p, '#ch-err'), sc.expectErr, `${sc.name}: Enter preserves #ch-err explanation`);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${sc.name}: no horizontal overflow at 390x844`);
    await finish(p);
  }
});

check('home: the chat card and the pill on the first screen show who is online and the latest messages, and step aside when the rooms are closed', async () => {
  const mia = await chatPerson('chat-mia@example.com', 'Mia_e2e');
  const said = `e2e home ${randomBytes(3).toString('hex')} <b>not bold</b> & co`;
  await mia.say('papers', said);
  let p = await open();
  await go(p, '/index.html');
  assert.equal(await p.getAttribute('#chat-pill', 'href'), 'chat/index.html');
  await p.waitForFunction(() => /现在 \d+ 人在线/.test(document.getElementById('cc-online').textContent) && /讨论室现在 \d+ 人在线/.test(document.getElementById('chat-pill-text').textContent));
  assert.ok(await p.isVisible('#chat-pill'), 'the pill is on the first screen');
  assert.ok((await p.locator('#chat-pill').boundingBox()).y < 900, 'the pill is above the fold');
  assert.deepEqual((await p.$$eval('#cc-rooms a', (a) => a.map((x) => x.getAttribute('href')))).slice(0, 7), ['lobby', 'qc', 'mlip', 'software', 'papers', 'study', 'site'].map((id) => `chat/index.html#r-${id}`));
  assert.equal(await text(p, '#cc-label'), '最新发言');
  const feed = p.locator('#cc-feed a.cc-msg');
  assert.ok((await feed.count()) >= 1 && (await feed.count()) <= 3);
  const newest = feed.last(); // the newest is at the bottom, as in a room
  assert.equal(await newest.getAttribute('href'), 'chat/index.html#r-papers');
  assert.equal(await newest.locator('.cc-say').textContent(), said);
  assert.equal(await newest.locator('.cc-say b').count(), 0, 'markup in a message stays text');
  assert.match(await newest.locator('.cc-meta').textContent(), /Mia_e2e.*论文与预印本 · 刚刚/s);
  // The button leads into the rooms.
  await p.click('#chat-card .cc-go');
  await p.waitForURL(/\/chat\/index\.html$/);
  await p.waitForSelector('a.ch-room[data-room="lobby"]');
  await finish(p);

  // English: the card's own words come from the dictionary and from chat-card.js; only what people wrote stays as written.
  p = await open({ init: () => { try { localStorage.setItem('chemhub-lang', 'en'); } catch (e) {} } });
  await go(p, '/index.html?lang=en');
  await p.waitForFunction(() => /\d+ online now/.test(document.getElementById('cc-online').textContent) && document.querySelector('#cc-feed a.cc-msg'));
  await p.waitForFunction(() => {
    for (const root of [document.getElementById('chat-card'), document.getElementById('chat-pill')]) {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n; (n = w.nextNode());) if (/[㐀-鿿]/.test(n.nodeValue) && !n.parentElement.closest('.cc-say, .cc-meta b')) return false;
    }
    return true;
  });
  assert.match(await p.locator('#cc-feed a.cc-msg').last().locator('.cc-meta').textContent(), /Papers & preprints · just now/);
  await finish(p);
  mia.close();

  // Closed by the owner, an account service without rooms, or a failed /chat/summary fetch: both entries stay visible with curated starters and working room links.
  const cors = { 'Access-Control-Allow-Origin': '*' };
  for (const how of [{ status: 200, headers: cors, json: { state: 'off' } }, { status: 404, headers: cors, json: { error: { message: '没有这个接口' } } }, { status: 503, headers: cors, json: { error: { message: '暂不可用' } } }, null]) {
    p = await open();
    await p.route('**/chat/summary', (route) => (how ? route.fulfill(how) : route.abort()));
    await go(p, '/index.html');
    await p.waitForFunction(() => document.getElementById('chat-card').hidden === false && document.getElementById('chat-pill').hidden === false && document.querySelectorAll('#cc-feed a.cc-starter').length >= 3 && document.querySelectorAll('#cc-rooms a').length >= 7);
    await finish(p);
  }
});

check('vault: a stranger sees only a lock; the one-off payment opens the reader, which fetches chapters from the account service', async () => {
  // the stand-in text is tools/premium-fixture.json (the real text is not in the repository); cs_test_localv1 is a paid ¥199 one-off session
  const p = await open();
  const asked = [];
  p.on('request', (r) => { if (r.url().includes('/premium/')) asked.push(new URL(r.url()).search); });
  await go(p, '/vault/index.html');
  await p.waitForSelector('#vault-buy');
  assert.equal(await p.isVisible('#vault'), false, 'nothing behind the lock');
  assert.match(await text(p, '.vlt-price'), /¥199/);
  assert.doesNotMatch(await p.innerText('main'), /示例专区|第一章/, 'no title and no table of contents before paying');
  assert.equal(await p.isDisabled('#vault-buy'), false, 'the payment link is configured: the button is live');
  assert.match(await text(p, '#vault-buy'), /解锁/);
  assert.deepEqual(asked, [], 'signed out: the service is not even asked');
  assert.equal(await p.locator('.cr-header .cr-lock, #cr-mega .cr-lock').count(), 0, 'no lock in the header or the menu');
  assert.equal(await p.getAttribute('.cr-legal #cr-lock', 'aria-current'), 'page');
  assert.equal((await text(p, '.cr-legal #cr-lock')).trim(), '', 'the small lock under the page carries no name');
  // signed in but not a buyer: still the lock, with "restore"
  await p.click('#vault-signin');
  await p.fill('#vault-email', 'vaultfree@example.com');
  const [started] = await Promise.all([p.waitForResponse((r) => r.url().endsWith('/auth/start')), p.click('#vault-send')]);
  const code = (await started.json()).devCode;
  await p.waitForSelector('#vault-code:not([hidden])');
  await p.fill('#vault-code', String(code));
  await p.click('#vault-send');
  await p.waitForSelector('#vault-restore');
  assert.match(await text(p, '.vlt-who'), /vaultfree@example\.com/);
  assert.equal(await p.isVisible('#vault'), false);
  await p.click('#vault-restore');
  await p.waitForSelector('#vault-msg.is-err');
  await finish(p);

  // the buyer: the confirmation page signs them in, the lock opens
  const b = await open();
  await go(b, '/pro/success.html?session_id=cs_test_localv1&plan=v1');
  await b.waitForSelector('#activate.ok');
  assert.match(await text(b, '#activate'), /已经解锁/);
  await b.click('#activate a');
  await b.waitForFunction(() => window.MOLASTRIA_VAULT_READY);
  await b.waitForSelector('#chm-panel .chm-topic');
  assert.equal(await b.isVisible('#vault-gate'), false);
  assert.equal(await text(b, '#chm-h1'), '示例专区');
  assert.equal(await b.title(), '示例专区 · MolAstria');
  assert.equal(await b.locator('.chm-ch').count(), 2);
  assert.match(await text(b, '#chm-topic-h'), /第一章/);
  assert.equal(await b.locator('#chm-panel .chm-demo canvas').count(), 1, 'the demo code came with the payload and drew');
  assert.equal(await b.locator('#chm-panel math').count(), 1);
  const before = await text(b, '#chm-panel .fs-readout dd');
  await b.locator('#chm-panel input[type=range]').fill('3');
  await b.waitForFunction((v) => document.querySelector('#chm-panel .fs-readout dd').textContent !== v, before);
  await b.click('#chm-panel [data-play]');
  assert.equal(await b.getAttribute('#chm-panel [data-play]', 'aria-pressed'), 'true');
  await b.click('#chm-next');
  await b.waitForFunction(() => /第二章/.test(document.querySelector('#chm-topic-h')?.textContent || ''));
  assert.equal(new URL(b.url()).hash, '#c-two');
  await b.click('#chm-quiz-list input[value="0"]');
  assert.match(await text(b, '#chm-score'), /1 \/ 1/);
  await b.click('#chm-panel a[data-open=one]');
  await b.waitForFunction(() => /第一章/.test(document.querySelector('#chm-topic-h')?.textContent || ''));
  await b.click('#chm-panel a[data-ref=sample1900]');
  await b.waitForSelector('#ref-sample1900.flash');
  assert.ok(await b.evaluate(() => !Object.keys(localStorage).some((k) => /示例专区|占位/.test(localStorage.getItem(k)))), 'the text is not written to this device');
  // English, a phone, dark: the same account, the English rows
  const e = await open({ viewport: { width: 360, height: 760 }, colorScheme: 'dark', storageState: await b.context().storageState() });
  await go(e, '/vault/index.html?lang=en#c-two');
  await e.waitForFunction(() => window.MOLASTRIA_VAULT_READY);
  await e.waitForFunction(() => /Chapter two/.test(document.querySelector('#chm-topic-h')?.textContent || ''));
  assert.equal(await text(e, '#chm-h1'), 'Sample Section');
  assert.doesNotMatch(await e.innerText('#vault'), HAN, 'no Chinese left on the English page');
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');
  await finish(e);
  await finish(b);
});

check('literature extractor: demo without AI, a real run through a fake model (plan check, R-group enumeration, scoring), editing, exports, English phone', async () => {
  const p = await open({ init: studyKey, reducedMotion: 'reduce' });
  await go(p, '/extract/index.html');
  // the demo replays prewritten replies; everything after the model steps is computed in the page
  await p.click('#ex-demo');
  await p.waitForFunction(() => document.querySelector('[data-step=check]')?.dataset.status === 'done', null, { timeout: 60000 });
  assert.equal(await p.locator('#ex-table tbody tr').count(), 7, 'template + six products');
  assert.match(await text(p, '#ex-sum'), /7 条反应.*高 7/);
  assert.equal(await p.locator('[data-step=molecules]').getAttribute('data-status'), 'skip');
  assert.equal(await p.locator('[data-step=scope]').getAttribute('data-status'), 'skip', 'R table and scope panel never both');
  assert.equal(await p.inputValue('#ex-table tr[data-row="2"] .ex-smi >> nth=-1'), 'CC(=O)c1ccc(c2ccc(OC)cc2)cc1', '3b enumerated by rule');
  // ARIA disclosure state, focus restoration, and row/molecule context labels (zh)
  assert.equal(await p.getAttribute('#ex-table tr[data-row="1"] .ex-condsum .ex-add', 'aria-expanded'), 'false');
  assert.match(await p.getAttribute('#ex-table tr[data-row="1"] .ex-condsum .ex-add', 'aria-label'), /^和 0_1 相同 · 展开编辑（1_1）$/);
  assert.equal(await p.getAttribute('#ex-table tr[data-row="0"] td:nth-child(2) .ex-add', 'aria-expanded'), null, 'non-disclosure + buttons do not set aria-expanded');
  const zhDelLabels = await p.locator('#ex-table .ex-delrow').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  assert.equal(new Set(zhDelLabels).size, 7, 'every delete-row button has a distinct aria-label');
  assert.ok(zhDelLabels.every((s) => /^删掉这条 \S+/.test(s)));
  const zhWbLabels = await p.locator('#ex-table .ex-wb').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  assert.ok(zhWbLabels.length >= 18 && new Set(zhWbLabels).size === zhWbLabels.length, 'every Workbench link in the table has a distinct aria-label');
  assert.ok(zhWbLabels.every((s) => /^在计算工作台打开：\S+ \S+/.test(s)));
  await p.click('#ex-table tr[data-row="1"] .ex-condsum .ex-add');
  assert.equal(await p.locator('#ex-table tr[data-row="1"] .ex-condsum').count(), 0, 'shared conditions expanded');
  assert.equal(await p.evaluate(() => {
    const first = document.querySelector('#ex-table tr[data-row="1"] td:nth-child(3) select');
    return !!first && document.activeElement === first;
  }), true, 'expanding shared conditions moves focus to the first control in the Conditions cell');
  // a real run: the fake model answers each agent by its task, like the demo but with a broken SMILES in the R table
  const asked = [];
  const D = await p.evaluate(() => window.MOLASTRIA_EXTRACT_DEMO.replies);
  D.rtable.rows[5].values.Ar = 'unobtainium';
  await p.route('https://api.deepseek.com/**', async (r) => {
    const body = JSON.parse(r.request().postData());
    const sys = body.messages[0].content;
    const id = /^You plan/.test(sys) ? 'planner' : /main reaction scheme/.test(sys) ? 'template' : /R-group table/.test(sys) ? 'rtable' : /reaction conditions/.test(sys) ? 'conditions' : /text below/.test(sys) ? 'text' : /check an extraction/.test(sys) ? 'verify' : 'other';
    asked.push({ id, image: Array.isArray(body.messages[1].content), json: body.response_format?.type });
    const reply = id === 'verify' ? { reactions: [{ id: '2_1', reactants: 'yes', products: 'no', conditions: 'yes', yield: 'yes', note: 'methoxy is meta' }] } : D[id];
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ model: body.model, choices: [{ message: { content: '```json\n' + JSON.stringify(reply) + '\n```' } }], usage: { prompt_tokens: 900, completion_tokens: 200 } }) });
  });
  await p.check('#ex-verify');
  await p.click('#ex-run');
  await p.waitForFunction(() => document.querySelector('[data-step=check]')?.dataset.status === 'done' && !document.querySelector('#ex-stop:not([hidden])'), null, { timeout: 60000 });
  assert.deepEqual(asked.map((a) => a.id).sort(), ['conditions', 'planner', 'rtable', 'template', 'text', 'verify']);
  assert.ok(asked.filter((a) => a.id !== 'text').every((a) => a.image) && !asked.find((a) => a.id === 'text').image, 'the figure goes to the image agents only');
  assert.ok(asked.every((a) => a.json === 'json_object'));
  assert.match(await text(p, '#ex-status'), /调用模型 6 次/);
  assert.match(await text(p, '#ex-table tr[data-row="6"] .ex-c-conf'), /低[\s\S]*认不出这个取代基/);
  assert.match(await text(p, '#ex-table tr[data-row="2"] .ex-c-conf'), /模型复核说不对：products · methoxy is meta/);
  // edit: fix the unknown substituent's product by hand, the row is rechecked
  const smi = p.locator('#ex-table tr[data-row="6"] td:nth-child(4) .ex-smi');
  await smi.fill('CC(=O)c1ccc(-c2cccs2)cc1');
  await smi.press('Tab');
  await p.waitForFunction(() => !/R 基团没有代完：3f/.test(document.querySelector('#ex-table tr[data-row="6"] .ex-c-conf').textContent));
  // exports
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#ex-json')]);
  const json = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  assert.equal(json.format, 'molastria-extract/1');
  assert.equal(json.reactions.length, 7);
  assert.equal(json.reactions[6].products[0].smiles, 'CC(=O)c1ccc(-c2cccs2)cc1');
  const [dc] = await Promise.all([p.waitForEvent('download'), p.click('#ex-csv')]);
  const csv = readFileSync(await dc.path(), 'utf8');
  assert.equal(csv.charCodeAt(0), 0xfeff, 'BOM for Excel');
  assert.equal(csv.trim().split('\r\n').length, 8);
  await finish(p);
  // English, phone width
  const e = await open({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await go(e, '/extract/index.html?lang=en');
  await e.click('#ex-demo');
  await e.waitForFunction(() => document.querySelector('[data-step=check]')?.dataset.status === 'done', null, { timeout: 60000 });
  assert.match(await text(e, 'h1'), /Literature Extractor/);
  assert.doesNotMatch(await e.innerText('#ex'), /[一-鿿]/, 'no Chinese left on the English page');
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');
  // ARIA disclosure state, focus restoration, and row/molecule context labels (en)
  assert.equal(await e.getAttribute('#ex-table tr[data-row="1"] .ex-condsum .ex-add', 'aria-expanded'), 'false');
  assert.match(await e.getAttribute('#ex-table tr[data-row="1"] .ex-condsum .ex-add', 'aria-label'), /^Same as 0_1 · expand to edit \(1_1\)$/);
  assert.equal(await e.getAttribute('#ex-table tr[data-row="0"] td:nth-child(2) .ex-add', 'aria-expanded'), null);
  const enDelLabels = await e.locator('#ex-table .ex-delrow').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  assert.equal(new Set(enDelLabels).size, 7);
  assert.ok(enDelLabels.every((s) => /^Delete row \S+/.test(s)));
  const enWbLabels = await e.locator('#ex-table .ex-wb').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  assert.ok(enWbLabels.length >= 18 && new Set(enWbLabels).size === enWbLabels.length);
  assert.ok(enWbLabels.every((s) => /^Open in Workbench: \S+ \S+/.test(s)));
  await e.click('#ex-table tr[data-row="1"] .ex-condsum .ex-add');
  assert.equal(await e.evaluate(() => {
    const first = document.querySelector('#ex-table tr[data-row="1"] td:nth-child(3) select');
    return !!first && document.activeElement === first;
  }), true, 'expanding shared conditions focuses the first control in English view');
  await finish(e);
});

check('literature extractor: MolNexTR on the fake computer reads the boxed structures first, the vision answer cross-checks, source tags and swap, a boxed structure without AI, English phone', async () => {
  const p = await open({ init: studyKey, reducedMotion: 'reduce', acceptDownloads: true });
  const posts = [], prompts = {};
  p.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/uma/jobs')) posts.push(JSON.parse(r.postData() || '{}')); });
  await go(p, '/extract/index.html');
  await p.waitForFunction(() => document.getElementById('ex-ocsr-state')?.dataset.ready === 'true', null, { timeout: 30000 });
  // the fake computer has both recognisers; DECIMER is the default, MolNexTR one pick away (and remembered)
  assert.match(await text(p, '#ex-ocsr-state'), /DECIMER 在线/);
  await p.selectOption('#ex-engine', 'molnextr');
  assert.match(await text(p, '#ex-ocsr-state'), /MolNexTR 在线/);
  assert.equal(JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-extract'))).engine, 'molnextr');
  assert.equal(await p.isVisible('#ex-hand'), false, 'no hand-drawn model for MolNexTR');
  assert.equal(await p.isChecked('#ex-ocsr'), true, 'on by default');
  // the fake model gives each drawn molecule a box (thousandths of the figure) and one standalone molecule it misreads
  const D = await p.evaluate(() => window.MOLASTRIA_EXTRACT_DEMO.replies);
  D.planner.components.standalone = true;
  const B = { r1: [40, 120, 250, 420], r2: [300, 120, 470, 420], p3: [640, 120, 900, 420], L1: [60, 760, 260, 960] };
  D.template.reactants[0].box = B.r1; D.template.reactants[1].box = B.r2; D.template.products[0].box = B.p3;
  D.molecules = { molecules: [{ label: 'L1', smiles: 'CC(=O)c1ccc(Cl)cc1', name: '', role: 'other', box: B.L1 }], note: '' };
  await p.route('https://api.deepseek.com/**', async (r) => {
    const body = JSON.parse(r.request().postData());
    const sys = body.messages[0].content;
    const id = /^You plan/.test(sys) ? 'planner' : /OUTSIDE the main reaction scheme/.test(sys) ? 'molecules' : /main reaction scheme/.test(sys) ? 'template' : /R-group table/.test(sys) ? 'rtable' : /reaction conditions/.test(sys) ? 'conditions' : /text below/.test(sys) ? 'text' : 'other';
    const user = body.messages[1].content;
    prompts[id] = Array.isArray(user) ? user.map((x) => x.text || '').join('') : user;
    await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ model: body.model, choices: [{ message: { content: JSON.stringify(D[id] || {}) } }], usage: { prompt_tokens: 900, completion_tokens: 200 } }) });
  });
  await p.click('#ex-sample');
  await p.click('#ex-run');
  await p.waitForFunction(() => document.querySelector('[data-step=check]')?.dataset.status === 'done' && !document.querySelector('#ex-stop:not([hidden])'), null, { timeout: 60000 });
  assert.match(prompts.template, /"box": \[x0, y0, x1, y1\]/, 'the scheme agent is asked for boxes');
  assert.match(prompts.molecules, /"box"/);
  assert.doesNotMatch(prompts.rtable, /Also give every drawn molecule a "box"/, 'the R table has no drawn structures');
  // one job, one crop per distinct box (reactant 1 of the scheme and of every row share one), PNG base64
  const jobs = posts.filter((b) => b.job === 'ocsr');
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].model, 'molnextr');
  assert.equal(jobs[0].params.images.length, 4);
  assert.ok(jobs[0].params.images.every((b) => /^iVBORw0KGgo/.test(b) && b.length > 200), 'bare PNG base64, no data: prefix');
  // the fake computer reads every crop as 4-bromoacetophenone with confidence 0.98
  const row0 = '#ex-table tr[data-row="0"]';
  const tags = await p.locator(`${row0} .ex-srctag`).allTextContents();
  assert.deepEqual(tags, ['两者一致 · 0.98', '视觉模型', '视觉模型'], 'reactant 1 agrees; the R-group structures keep the vision answer');
  assert.equal(await p.getAttribute(`${row0} td:nth-child(2) .ex-mol >> nth=1 >> .ex-src`, 'data-disagree'), 'true');
  assert.match(await text(p, `${row0} .ex-c-conf`), /结构识别模型（MolNexTR \/ DECIMER）和视觉模型读出的结构不一样：2, 3/);
  assert.equal(await p.locator('#ex-table tr[data-row="2"] td:nth-child(4) .ex-srctag').textContent(), '规则代入', 'enumerated products say they came from the rule');
  // the misread standalone molecule: MolNexTR is confident, so it wins; the vision answer is one click away
  const L1 = p.locator('.ex-mols .ex-mol').first();
  assert.equal(await L1.locator('.ex-smi').inputValue(), 'CC(=O)c1ccc(Br)cc1');
  assert.equal(await L1.locator('.ex-srctag').textContent(), 'MolNexTR · 0.98');
  await L1.locator('.ex-swap').click();
  assert.equal(await p.locator('.ex-mols .ex-mol').first().locator('.ex-smi').inputValue(), 'CC(=O)c1ccc(Cl)cc1');
  assert.equal(await p.locator('.ex-mols .ex-mol').first().locator('.ex-srctag').textContent(), '视觉模型');
  assert.match(await text(p, '[data-step=merge] .ex-step-note'), /MolNexTR 识别了 4 个结构：两者一致 1 个，用 MolNexTR 的 1 个，保留视觉模型的 2 个，其中 3 个两边不一样[\s\S]*测试用的假结果/);
  // the export says where each SMILES came from
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#ex-json')]);
  const json = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  assert.deepEqual(json.reactions[0].reactants[0].molnextr, { smiles: 'CC(=O)c1ccc(Br)cc1', confidence: 0.9799, agrees: true });
  assert.equal(json.molecules[0].source, 'vision');
  assert.equal(json.molecules[0].molnextr.other, 'CC(=O)c1ccc(Br)cc1');
  if (process.env.MOLASTRIA_SHOTS) await p.locator('#ex-out-card').screenshot({ path: `${process.env.MOLASTRIA_SHOTS}/extract-molnextr-tags.png` });
  // one boxed structure straight to MolNexTR, no AI call
  const before = posts.length, models = Object.keys(prompts).length;
  await p.locator('#ex-canvas').scrollIntoViewIfNeeded();
  const c = await p.locator('#ex-canvas').boundingBox();
  await p.mouse.move(c.x + c.width * 0.05, c.y + c.height * 0.1);
  await p.mouse.down();
  await p.mouse.move(c.x + c.width * 0.3, c.y + c.height * 0.4, { steps: 4 });
  await p.mouse.up();
  await p.waitForFunction(() => !document.getElementById('ex-ocsr-one').disabled);
  await p.click('#ex-ocsr-one');
  await p.waitForFunction(() => /MolNexTR 读出 CC\(=O\)c1ccc\(Br\)cc1（C8H7BrO，置信度 0\.98）/.test(document.getElementById('ex-status').textContent), null, { timeout: 30000 });
  assert.equal(posts.length, before + 1);
  assert.equal(posts.at(-1).params.images.length, 1);
  assert.equal(Object.keys(prompts).length, models, 'no model call');
  assert.equal(await p.locator('.ex-mols .ex-mol').count(), 2);
  assert.equal(await p.locator('.ex-mols .ex-mol').last().locator('.ex-srctag').textContent(), 'MolNexTR · 0.98');
  // the switch is remembered, and with it off no job is sent
  await p.uncheck('#ex-ocsr');
  assert.equal(JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-extract'))).ocsr, false);
  await p.click('#ex-clearsel');
  await p.click('#ex-run');
  await p.waitForFunction(() => document.querySelector('[data-step=check]')?.dataset.status === 'done' && !document.querySelector('#ex-stop:not([hidden])'), null, { timeout: 60000 });
  assert.equal(posts.filter((b) => b.job === 'ocsr').length, 2, 'no MolNexTR job with the switch off');
  assert.doesNotMatch(prompts.template, /Also give every drawn molecule a "box"/);
  // MOLASTRIA_SHOTS=<folder> keeps a screenshot of each view for a look by eye
  if (process.env.MOLASTRIA_SHOTS) await p.screenshot({ path: `${process.env.MOLASTRIA_SHOTS}/extract-molnextr.png`, fullPage: true });
  await finish(p);
  // English, phone width, dark: the lane line and a boxed structure
  const e = await open({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', colorScheme: 'dark' });
  await go(e, '/extract/index.html?lang=en');
  await e.waitForFunction(() => document.getElementById('ex-ocsr-state')?.dataset.ready === 'true', null, { timeout: 30000 });
  await e.selectOption('#ex-engine', 'molnextr');
  assert.match(await text(e, '#ex-ocsr-state'), /^MolNexTR is online/);
  await e.click('#ex-sample');
  await e.locator('#ex-canvas').scrollIntoViewIfNeeded();
  const ce = await e.locator('#ex-canvas').boundingBox();
  await e.mouse.move(ce.x + ce.width * 0.05, ce.y + ce.height * 0.1);
  await e.mouse.down();
  await e.mouse.move(ce.x + ce.width * 0.35, ce.y + ce.height * 0.45, { steps: 4 });
  await e.mouse.up();
  await e.click('#ex-ocsr-one');
  await e.waitForFunction(() => /^MolNexTR read CC\(=O\)c1ccc\(Br\)cc1/.test(document.getElementById('ex-status').textContent), null, { timeout: 30000 });
  assert.equal(await e.locator('.ex-mols .ex-srctag').textContent(), 'MolNexTR · 0.98');
  assert.doesNotMatch(await e.innerText('#ex'), /[一-鿿]/, 'no Chinese left on the English page');
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');
  if (process.env.MOLASTRIA_SHOTS) await e.screenshot({ path: `${process.env.MOLASTRIA_SHOTS}/extract-molnextr-en-phone-dark.png`, fullPage: true });
  await finish(e);
});

check('literature extractor: DECIMER finds every structure on a page without an AI key, numbered boxes, the hand-drawn model, links to the Workbench, English phone', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  const posts = [];
  let ai = 0;
  p.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/uma/jobs')) posts.push(JSON.parse(r.postData() || '{}')); if (/api\.deepseek\.com|\/ai\/chat/.test(r.url())) ai++; });
  await go(p, '/extract/index.html');
  await p.waitForFunction(() => document.getElementById('ex-ocsr-state')?.dataset.ready === 'true', null, { timeout: 30000 });
  assert.match(await text(p, '#ex-ocsr-state'), /^DECIMER 在线/);
  assert.equal(await p.locator('#ex-engine option').count(), 2);
  await p.waitForSelector('#ex-hand', { state: 'visible' });
  assert.match(await text(p, '#ex-page-note'), /不用 AI key[\s\S]*4 次在线计算/);
  assert.equal(await p.getAttribute('#ex-page-note a', 'href'), 'https://decimer.ai');
  assert.equal(await p.isDisabled('#ex-page'), true, 'nothing to read yet');
  await p.click('#ex-sample');
  await p.waitForFunction(() => !document.getElementById('ex-page').disabled);
  await p.click('#ex-page');
  await p.waitForFunction(() => /DECIMER 在这一页找到 3 个结构，读出 2 个（另有 1 个置信度低于 0\.7/.test(document.getElementById('ex-status').textContent), null, { timeout: 30000 });
  assert.match(await text(p, '#ex-status'), /测试用的假结果/);
  const page = posts.filter((b) => b.job === 'docseg');
  assert.equal(page.length, 1);
  assert.equal(page[0].model, 'decimer');
  assert.ok(/^(iVBORw0KGgo|\/9j\/)/.test(page[0].params.page) && page[0].params.page.length * 3 / 4 <= 400000, 'one bare PNG / JPEG under the page limit');
  assert.equal(ai, 0, 'no AI call');
  const mols = p.locator('.ex-mols .ex-mol');
  assert.equal(await mols.count(), 2);
  assert.deepEqual(await p.locator('.ex-mols .ex-lab').evaluateAll((els) => els.map((x) => x.value)), ['D1', 'D2']);
  assert.deepEqual(await p.locator('.ex-mols .ex-srctag').allTextContents(), ['DECIMER · 0.95', 'DECIMER · 0.95']);
  assert.equal(await p.getAttribute('.ex-mols .ex-mol >> nth=1 >> .ex-wb', 'href'), '../workbench/?smiles=CC(%3DO)Oc1ccccc1C(%3DO)O');
  // the boxes are drawn on the preview in gold
  assert.ok(await p.evaluate(() => { const c = document.getElementById('ex-canvas'), g = c.getContext('2d'); const d = g.getImageData(Math.round(c.width * 0.08), Math.round(c.height * 0.2), 1, 1).data; return d[0] > 150 && d[2] < 90; }), 'a gold box edge at the first structure');
  // the Workbench opens on that molecule
  const wb = await p.context().newPage();
  await wb.goto(new URL(await p.getAttribute('.ex-mols .ex-mol >> nth=1 >> .ex-wb', 'href'), p.url()).href);
  await wb.waitForFunction(() => /\?smiles=/.test(location.search), null, { timeout: 15000 });
  await wb.close();
  // one boxed structure with the hand-drawn model
  await p.check('#ex-hand');
  assert.equal(JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-extract'))).hand, true);
  await p.locator('#ex-canvas').scrollIntoViewIfNeeded();
  const c = await p.locator('#ex-canvas').boundingBox();
  await p.mouse.move(c.x + c.width * 0.05, c.y + c.height * 0.1);
  await p.mouse.down();
  await p.mouse.move(c.x + c.width * 0.3, c.y + c.height * 0.4, { steps: 4 });
  await p.mouse.up();
  await p.waitForFunction(() => !document.getElementById('ex-ocsr-one').disabled);
  assert.match(await text(p, '#ex-ocsr-one'), /（DECIMER）/);
  await p.click('#ex-ocsr-one');
  await p.waitForFunction(() => /^DECIMER 读出 CC\(=O\)c1ccc\(Br\)cc1/.test(document.getElementById('ex-status').textContent), null, { timeout: 30000 });
  assert.deepEqual(posts.at(-1), { model: 'decimer', job: 'ocsr', params: { images: posts.at(-1).params.images, hand_drawn: true } });
  assert.equal(await mols.count(), 3);
  assert.equal(ai, 0);
  // the low-scoring one waits behind a button and joins as D3 when asked
  assert.equal(await text(p, '#ex-page-low'), '也加上 1 个低置信度的结果');
  await p.click('#ex-page-low');
  assert.equal(await p.isHidden('#ex-page-low'), true);
  assert.equal(await mols.count(), 4);
  assert.deepEqual(await p.locator('.ex-mols .ex-lab').evaluateAll((els) => els.map((x) => x.value)), ['D1', 'D2', '', 'D4']);
  assert.equal(await p.getAttribute('.ex-mols .ex-mol >> nth=0 >> .ex-wb', 'aria-label'), '在计算工作台打开：D1');
  assert.equal(await p.getAttribute('.ex-mols .ex-mol >> nth=2 >> .ex-wb', 'aria-label'), '在计算工作台打开：CC(=O)c1ccc(Br)cc1');
  assert.match(await text(p, '#ex-status'), /加上了 1 个低置信度的结果/);
  if (process.env.MOLASTRIA_SHOTS) await p.screenshot({ path: `${process.env.MOLASTRIA_SHOTS}/extract-decimer.png`, fullPage: true });
  await finish(p);
  const e = await open({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', colorScheme: 'dark' });
  await go(e, '/extract/index.html?lang=en');
  await e.waitForFunction(() => document.getElementById('ex-ocsr-state')?.dataset.ready === 'true', null, { timeout: 30000 });
  assert.match(await text(e, '#ex-ocsr-state'), /^DECIMER is online/);
  await e.click('#ex-sample');
  await e.waitForFunction(() => !document.getElementById('ex-page').disabled);
  await e.click('#ex-page');
  await e.waitForFunction(() => /^DECIMER found 3 structures on the page and read 2 \(1 more scored under 0\.7/.test(document.getElementById('ex-status').textContent), null, { timeout: 30000 });
  assert.equal(await text(e, '#ex-page-low'), 'Also add the 1 low-scoring result');
  assert.equal(await e.locator('.ex-mols .ex-wb').first().textContent(), 'Open in Workbench ');
  assert.equal(await e.getAttribute('.ex-mols .ex-wb >> nth=0', 'aria-label'), 'Open in Workbench: D1');
  assert.doesNotMatch(await e.innerText('#ex'), /[一-鿿]/, 'no Chinese left on the English page');
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');
  if (process.env.MOLASTRIA_SHOTS) await e.screenshot({ path: `${process.env.MOLASTRIA_SHOTS}/extract-decimer-en-phone-dark.png`, fullPage: true });
  await finish(e);
});

check('paper studio: key only in this tab and only sent to the chosen provider, the five steps with a fake model, a zip with the template files, hand-off to the submission check, English phone', async () => {
  const KEY = 'sk-e2e-SECRET-0123456789abcdef';
  const p = await open({ reducedMotion: 'reduce' });
  const ctx = p.context();
  const leaks = [];
  ctx.on('request', (r) => { const all = r.url() + JSON.stringify(r.headers()) + (r.postData() || ''); if (all.includes(KEY) && !r.url().startsWith('https://api.deepseek.com/')) leaks.push(r.url()); });
  const plan = { plotting_plan: [{ figure_id: 'fig_curve', plot_type: 'plot', title: 'Learning curve' }, { figure_id: 'fig_scheme', plot_type: 'diagram', title: 'Scheme' }],
    intro_related_work_plan: { introduction_strategy: { problem_gap_hypothesis: 'xTB barriers are inaccurate', search_directions: ['delta learning barriers'] }, related_work_strategy: { subsections: [] } },
    section_plan: [{ section_title: 'Methods', subsections: [] }] };
  const tex = (body) => '```latex\n\\documentclass{achemso}\n\\begin{document}\n\\begin{abstract}We correct barriers. MAE 6.8 to 1.4 kcal/mol.\\end{abstract}\n' + body + '\n\\bibliography{references}\n\\end{document}\n```';
  const answer = (prompt) => {
    if (/Here are the input materials for the paper/.test(prompt) && !/REFLECTION/.test(prompt)) return tex('\\section{Methods}Model \\cite{Lee2023DeltaLearning}.');
    if (prompt.includes("'idea.md':")) return '```json\n' + JSON.stringify(plan) + '\n```';
    if (/likely_titles/.test(prompt)) return '{"queries": ["delta learning barriers"], "likely_titles": []}';
    if (/"irrelevant"/.test(prompt)) return '{"irrelevant": []}';
    if (/Generate the LaTeX for/.test(prompt)) return tex('\\section{Introduction}Prior \\cite{Lee2023DeltaLearning}.');
    if (/chart specification/.test(prompt)) return '{"type":"line","xLabel":"Training reactions","yLabel":"MAE (kcal/mol)","series":[{"name":"net","x":[100,200,400],"y":[3.9,2.9,2.2]}],"caption":"Error falls."}';
    if (/Review \d+\/\d+:/.test(prompt) || /Here is the paper you are asked to review/.test(prompt)) return '{"Summary":"S","Strengths":["clear"],"Weaknesses":["small"],"Overall":5,"Originality":3,"Quality":2,"Clarity":3,"Significance":3,"Soundness":2,"Presentation":3,"Contribution":3,"Confidence":4}';
    if (/REFLECTION ITERATION/.test(prompt)) return '{"plan":"x"}\n' + tex('\\section{Methods}Better \\cite{Lee2023DeltaLearning}.');
    return '## Report\n\n- ok';
  };
  await ctx.route(/^https:\/\/api\.deepseek\.com\//, (r) => {
    if (r.request().headers().authorization !== `Bearer ${KEY}`) return r.fulfill({ status: 401, body: '{"error":{"message":"bad key"}}' });
    if (/\/models$/.test(r.request().url())) return r.fulfill({ status: 200, contentType: 'application/json', body: '{"data":[{"id":"deepseek-v4-pro"}]}' });
    const body = JSON.parse(r.request().postData());
    const text = answer(body.messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((c) => c.text || '').join(''))).join('\n'));
    const chunks = (text.match(/[\s\S]{1,50}/g) || []).map((t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`).join('');
    return r.fulfill({ status: 200, contentType: 'text/event-stream', body: chunks + `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 1000, completion_tokens: 200 } })}\n\ndata: [DONE]\n\n` });
  });
  const inv = (s) => Object.fromEntries(s.split(' ').map((w, i) => [w, [i]]));
  const work = (t, y) => ({ id: 'https://openalex.org/W' + y, doi: `https://doi.org/10.9999/${y}`, display_name: t, publication_year: y, publication_date: `${y}-02-01`, authorships: [{ author: { display_name: 'Ann Lee' } }], primary_location: { source: { display_name: 'JCTC', type: 'journal' } }, abstract_inverted_index: inv('An abstract about barriers'), cited_by_count: 3, biblio: {} });
  await ctx.route(/^https:\/\/api\.openalex\.org\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ results: [work('Delta learning of barrier heights', 2023), work('A paper from the future', 2099)] }) }));
  await ctx.route(/^https:\/\/api\.(semanticscholar\.org|crossref\.org)\//, (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{"data":[],"message":{"items":[]}}' }));
  await go(p, '/paper/index.html#settings');
  const keyIn = p.locator('#po-p-settings input[data-provider=deepseek]');
  await keyIn.fill(KEY);
  await keyIn.press('Tab');
  await p.locator('#po-p-settings .po-pv').filter({ hasText: 'DeepSeek' }).getByRole('button', { name: '测试连接' }).click();
  await p.waitForFunction(() => /连上了/.test(document.querySelector('#po-p-settings').textContent));
  const stores = await p.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)]);
  assert.ok(!stores[0].includes('SECRET') && stores[1].includes('SECRET'), 'without “remember” the key lives only in sessionStorage');
  await p.click('#po-t-write');
  await p.getByRole('button', { name: '填入示例' }).click();
  await p.selectOption('#po-p-write select[aria-label=修改轮数]', '1');
  await p.selectOption('#po-p-write select[aria-label=审稿人数]', '2');
  await p.getByRole('button', { name: '开始写' }).click();
  await p.waitForFunction(() => /写完了/.test(document.querySelector('#po-p-write').textContent), null, { timeout: 60000 });
  const states = await p.evaluate(() => [...document.querySelectorAll('.po-step')].map((s) => s.dataset.state));
  assert.deepEqual(states, ['done', 'done', 'done', 'done', 'done']);
  assert.match(await p.locator('#po-step-literature').innerText(), /找到并核对了 1 篇/, 'the paper after the cutoff is left out');
  assert.equal(await p.locator('#po-step-plots img').count(), 1, 'the planned plot is drawn, the diagram is left to the author');
  assert.match(await p.locator('.po-meter').innerText(), /次调用/);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: /下载 zip/ }).click()]);
  const dir = mkdtempSync(join(tmpdir(), 'paper-'));
  await dl.saveAs(join(dir, 'paper.zip'));
  const names = spawnSync('python3', ['-I', '-c', 'import sys, zipfile; print("\\n".join(zipfile.ZipFile(sys.argv[1]).namelist()))', join(dir, 'paper.zip')]).stdout.toString().split('\n');
  for (const f of ['main.tex', 'references.bib', 'achemso.cls', 'fig_curve.png', 'paperorchestra/run.json']) assert.ok(names.includes(f), `zip has ${f}`);
  assert.ok(!readFileSync(join(dir, 'paper.zip')).includes('SECRET'), 'the export has no key');
  rmSync(dir, { recursive: true, force: true });
  await p.getByRole('button', { name: '送去投稿体检' }).click();
  await p.waitForSelector('#po-p-audit .po-ck');
  assert.match(await p.locator('#po-p-audit').innerText(), /稿件体检[\s\S]*引用核对/);
  assert.deepEqual(leaks, [], 'the key went nowhere but the provider');
  assert.deepEqual(p.errors, []);
  await ctx.close();
  const e = await open({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
  await go(e, '/paper/index.html?lang=en#settings');
  await e.waitForSelector('#po-p-settings input[data-provider=openai]');
  assert.match(await e.locator('#po-p-settings').innerText(), /Where your key goes/);
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');
  assert.deepEqual(e.errors, []);
  await e.context().close();
});
check('materials lab: one-click handoff, queue recovery, saved report, offline example, English phone', async () => {
  const p = await open();
  const fixture = JSON.parse(readFileSync(join(ROOT, 'public/workbench/si-mace-report.json'), 'utf8'));
  let submissions = 0;
  const headers = { 'Access-Control-Allow-Origin': SITE, 'Access-Control-Allow-Headers': 'Content-Type' };
  const id = 'a0123456789bcdef';
  await p.route('**/uma/**', async route => {
    const req = route.request();
    const reply = json => route.fulfill({ headers, json });
    if (req.method() === 'OPTIONS') return route.fulfill({ headers, status: 204 });
    if (req.url().endsWith('/health')) return reply({ online: true, models: { 'mace-mp-small': { ready:true, jobs:['crystal'] } } });
    if (req.method() === 'POST') {
      submissions++;
      assert.deepEqual(req.postDataJSON(), fixture.request);
      return reply({ id, status:'queued', position:1 });
    }
    assert.ok(req.url().endsWith('/jobs/' + id));
    return reply({ id, status:'done', result:fixture.result });
  });
  await go(p, '/workbench/index.html#crystal');
  await p.locator('#wb-p-crystal select').first().selectOption('si');
  await p.locator('#wb-p-crystal').getByRole('button', { name:'载入', exact:true }).click();
  await p.locator('#wb-p-crystal').getByRole('button', { name:'送到计算材料实验室' }).first().click();
  assert.equal(await p.getAttribute('body','data-tab'), 'materials');
  await p.selectOption('#mat-model', 'mace-mp-small');
  await p.selectOption('#mat-relax', 'cell');
  assert.equal(submissions, 0);
  await p.click('#mat-run');
  await p.waitForFunction(() => sessionStorage.getItem('molastria-materials-pending-v1'));
  await p.reload();
  await p.waitForSelector('#mat-json');
  assert.equal(submissions, 1);
  assert.equal(await p.locator('#mat-results table').last().locator('tbody tr').count(), 8);
  assert.match(await text(p, '#mat-results'), /已收敛/);
  await p.click('#mat-apply');
  assert.ok((await p.evaluate(() => window.MolAstriaWorkbench.current().cell[0][0])) > 5.45);
  await p.click('#mat-restore');
  assert.equal(await p.inputValue('#mat-relax'), 'cell');
  assert.equal(await p.evaluate(() => window.MolAstriaWorkbench.current().cell[0][0]), 5.431);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#mat-json')]);
  const data = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  assert.deepEqual(data.request, fixture.request);
  assert.equal(data.result.provenance.input_sha256, fixture.result.provenance.input_sha256);
  await p.reload(); await p.waitForSelector('#mat-json');
  assert.equal(await p.locator('#mat-archive option').count(), 1);
  assert.equal(submissions, 1);
  await finish(p);
  const e = await open({ viewport: { width:390, height:844 }, colorScheme:'dark' });
  await e.route('**/uma/health', route => route.fulfill({ headers, json:{ online:false } }));
  await go(e, '/workbench/index.html?lang=en#materials');
  assert.equal(await e.isDisabled('#mat-run'), true);
  await e.click('#mat-example');
  await e.waitForSelector('#mat-restore');
  assert.match(await text(e, '#mat-results'), /Converged/);
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await finish(e);
});

check('workbench: R/S labels, Hirshfeld + IGMH on the water dimer, spectra from real outputs, a Slurm batch zip, hand-off to the code desk, English phone', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  await localOCL(p.context());
  await go(p, '/workbench/index.html?smiles=' + encodeURIComponent('C[C@@H](O)/C=C/C(=O)O'));
  await p.waitForFunction(() => window.MolAstriaWorkbench?.S.smiles === 'C[C@@H](O)/C=C/C(=O)O', null, { timeout: 60000 });
  const S = () => p.evaluate(() => { const s = window.MolAstriaWorkbench.S; return { n: s.frames[s.frame]?.atoms.length, cip: s.cip, tab: document.body.dataset.tab }; });
  assert.equal((await S()).n, 16, "C5H8O3");
  assert.match(await p.locator('#wb-p-build').innerText(), /-?\d+\.\d{3} kcal\/mol \(MMFF94s\+\)/, 'a force-field energy is shown in kcal/mol, not as Eh');
  const panel = (id) => `#wb-p-${id}`;
  const statusIn = (id) => p.locator(`${panel(id)} .wb-status:not(:empty)`);
  // R/S and E/Z from the 3D coordinates (OpenChemLib served from tools/e2e)
  await p.click(`${panel('build')} button:has-text("标出 R/S 和 E/Z")`);
  await p.waitForFunction(() => window.MolAstriaWorkbench.S.cip, null, { timeout: 30000 });
  const cip = (await S()).cip;
  assert.deepEqual(cip.centres.map((c) => c[1]), ['R']);
  assert.deepEqual(cip.bonds.map((b) => b[2]), ['E']);
  assert.match(await statusIn('build').filter({ hasText: '手性中心' }).textContent(), /找到 1 个手性中心、1 个有 E\/Z 之分的双键/);
  // wavefunction tab: the water-dimer Molden sample, a closed Hirshfeld surface, then IGMH on its real density
  await p.click('#wb-t-wfn');
  await p.click(`${panel('wfn')} button:has-text("示例：水二聚体（试 IGMH）")`);
  await p.waitForFunction(() => window.MolAstriaWorkbench.S.frames[0]?.atoms.length === 6);
  await p.click(`${panel('wfn')} button:has-text("画 Hirshfeld 面")`);
  await p.waitForFunction(() => [...document.querySelectorAll('#wb-p-wfn .wb-status')].some((e) => e.textContent === '画好了。'), null, { timeout: 90000 });
  assert.match(await p.locator('#wb-p-wfn').innerText(), /H···O/);
  await p.selectOption(`${panel('wfn')} select:has(option[value=igmh])`, 'igmh');
  await p.click(`${panel('wfn')} button:has-text("计算并画面")`);
  await p.waitForFunction(() => [...document.querySelectorAll('#wb-p-wfn .wb-status')].some((e) => /等值 0\.005/.test(e.textContent)), null, { timeout: 90000 });
  // spectra tab: a Gaussian TD-DFT output → UV–vis with ten states, then an ORCA Raman output
  await p.click('#wb-t-spec');
  await p.click(`${panel('spec')} button:has-text("二乙烯基苯：Gaussian 16 TD-DFT")`);
  await p.waitForFunction(() => document.querySelectorAll('#wb-p-spec .wb-table tbody tr').length >= 5, null, { timeout: 30000 });
  assert.ok(await p.locator('#wb-p-spec svg').count() >= 1, 'the UV–vis spectrum is drawn');
  await p.click(`${panel('spec')} button:has-text("二乙烯基苯：ORCA 5 频率和拉曼")`);
  await p.waitForFunction(() => /拉曼/.test(document.querySelector('#wb-p-spec').innerText));
  // batch tab: ORCA inputs for every frame plus a Slurm array script, all in one zip
  await p.click('#wb-t-batch');
  await p.click(`${panel('batch')} button:has-text("写输入和脚本")`);
  await p.waitForFunction(() => /写好了/.test(document.querySelector('#wb-p-batch .wb-status:not(:empty)')?.textContent || ''));
  assert.match(await p.locator('#wb-p-batch').innerText(), /#SBATCH|#!\/bin\/bash/);
  const zipBtn = p.locator(`${panel('batch')} button:has-text("全部打成 zip")`);
  if (await zipBtn.count()) {
    const [dl] = await Promise.all([p.waitForEvent('download'), zipBtn.first().click()]);
    const zip = readFileSync(await dl.path());
    assert.equal(zip.readUInt32LE(0), 0x04034b50, 'a zip file');
  }
  // nothing on the page reads null / undefined / NaN (a null passed to the DOM's append() turns into the text "null")
  const junk = await p.evaluate(() => { const t = document.createTreeWalker(document.querySelector('.wb') || document.body, NodeFilter.SHOW_TEXT), bad = []; for (let n; (n = t.nextNode());) if (/^(null|undefined|NaN|false|\[object Object\])$/.test(n.textContent.trim())) bad.push(`${n.parentElement.className}: ${n.textContent}`); return bad; });
  assert.deepEqual(junk, []);
  // hand-off: the current structure goes to the code desk with its charge and multiplicity
  await p.click('#wb-t-build');
  await p.click(`${panel('build')} button:has-text("送进开源代码台写输入")`);
  await p.waitForURL(/\/code\/(index\.html)?#input/);
  await p.waitForFunction(() => !document.getElementById('in-import').hidden);
  assert.equal(await text(p, '#in-import'), '这个结构来自计算工作台。电荷和多重度照那边填好了。');
  assert.match(await p.inputValue('#in-xyz'), /^20\n/, 'divinylbenzene from the last output read');
  await finish(p);
  // the structure can change while OpenChemLib is still loading: the labels follow the structure now on screen
  const q = await open({ reducedMotion: 'reduce' });
  await localOCL(q.context(), 2000);
  await go(q, '/workbench/index.html');
  await q.waitForFunction(() => window.MolAstriaWorkbench?.S.frames.length);
  const ala = JSON.parse(readFileSync(join(ROOT, 'tools/workbench/fixtures/cip.json'), 'utf8')).cases.find((c) => /alanine$/.test(c.name));
  await q.click('#wb-p-build button:has-text("标出 R/S 和 E/Z")');
  await q.evaluate((atoms) => window.MolAstriaWorkbench.setFrames([{ atoms: atoms.map(([el, x, y, z]) => ({ el, x, y, z })) }], { name: 'ala' }), ala.atoms);
  await q.waitForFunction(() => window.MolAstriaWorkbench.S.cip, null, { timeout: 30000 });
  assert.deepEqual(await q.evaluate(() => window.MolAstriaWorkbench.S.cip.centres.map((c) => c[1])), ['S'], 'L-alanine, not the aspirin that was on screen when the button was pressed');
  await finish(q);
  // English, phone width, dark
  const e = await open({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  await localOCL(e.context());
  await go(e, '/workbench/index.html?lang=en');
  await e.waitForFunction(() => window.MolAstriaWorkbench?.S.frames.length);
  assert.match(await text(e, 'h1'), /Workbench/);
  for (const id of ['build', 'crystal', 'path', 'conf', 'wfn', 'spec', 'batch', 'project']) {
    await e.click(`#wb-t-${id}`);
    assert.doesNotMatch(await e.innerText(`#wb-p-${id}`), /[一-鿿]/, `no Chinese left on the English ${id} tab`);
    assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `no sideways scroll on a phone (${id})`);
  }
  await finish(e);
});

check('workbench project: import, measurements CSV, local restore and clear', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  await go(p, '/workbench/index.html?lang=en#project');
  const project = {
    app: 'molastria-workbench', version: 1, name: 'measurements', frame: 1, charge: -1, mult: 1,
    frames: [
      { a: [['O', 0, 0, 0, 1], ['H', 1, 0, 0, 0]], e: -0.003, ff: 'MMFF94s+' },
      { a: [['O', 0, 0, 0, 1], ['H', 1.23456789012, 0, 0, 0]], e: -0.004, ff: 'MMFF94s+' },
    ],
    measures: [{ type: 'bond', picks: [0, 1] }], frag: [1], used: ['mmff'],
  };
  const load = (data) => p.locator('#wb-p-project input[type=file]').setInputFiles({
    name: 'measurements.molastria.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  });
  const projectStatus = p.locator('#wb-p-project [role=status]');
  await load(project);
  await p.waitForFunction(() => document.querySelector('#wb-p-project [role=status]').textContent.startsWith('Opened project'));
  const getState = () => p.evaluate(() => {
    const { S } = window.MolAstriaWorkbench;
    return { frame: S.frame, count: S.frames.length, frag: [...S.frag], measures: S.measures, mmff: S.used.has('mmff') };
  });
  const state = { frame: 1, count: 2, frag: [1], measures: project.measures, mmff: true };
  assert.deepEqual(await getState(), state);
  const [snapshot] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Save project' }).click()]);
  const saved = JSON.parse(readFileSync(await snapshot.path(), 'utf8'));
  assert.equal(saved.frames[1].a[1][1], 1.23456789012);
  assert.equal(saved.frames[1].ff, 'MMFF94s+');
  assert.equal(saved.frames[1].a[0][4], 1);

  await load({ ...project, frames: [{ a: [['H', null, 0, 0]] }] });
  await p.waitForFunction(() => document.querySelector('#wb-p-project [role=status]').dataset.bad === 'true');
  assert.match(await projectStatus.textContent(), /invalid atom/);
  assert.deepEqual(await getState(), state);

  await p.click('#wb-t-build');
  const [csv] = await Promise.all([p.waitForEvent('download'), p.getByRole('button', { name: 'Export measurements for all frames (CSV)' }).click()]);
  assert.match(readFileSync(await csv.path(), 'utf8'), /1,1,bond,1,2,,,1,angstrom\n2,1,bond,1,2,,,1\.23456789012,angstrom/);
  await p.getByRole('slider', { name: 'Frame', exact: true }).press('Home');
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.MolAstriaWorkbench?.S.source === 'restore');
  assert.deepEqual(await getState(), { ...state, frame: 0 });

  await p.evaluate(() => { window.MolAstriaWorkbench.S.picks = [0, 1]; });
  await p.getByRole('button', { name: 'Delete picked atoms' }).click();
  assert.match(await p.locator('#wb-p-build').innerText(), /Keep at least one atom in each frame/);
  await p.getByRole('button', { name: 'Keep only the picked fragment' }).click();
  assert.deepEqual(await p.evaluate(() => window.MolAstriaWorkbench.S.frames.map((f) => [f.atoms.length, f.energy, f.ff ?? null])), [[1, null, null], [1, null, null]]);

  await p.click('#wb-t-project');
  await p.getByRole('button', { name: 'Clear the workbench' }).click();
  await p.reload({ waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.MolAstriaWorkbench && !window.MolAstriaWorkbench.S.frames.length);
  assert.equal(await p.getByRole('button', { name: 'Save project' }).isDisabled(), true);
  await finish(p);
});

check('nmrium: samples, a practice spectrum, your own files and a Bruker folder go into the embedded NMRium; links from the NMR and Spectra pages; English phone', async () => {
  const { spawnSync } = await import('node:child_process');
  const p = await open({ reducedMotion: 'reduce' });
  await go(p, '/nmr/nmrium/index.html#sample=aspirin');
  const loaded = async (label) => {
    await p.waitForFunction(() => /^已载入：/.test(document.getElementById('nmrium-status').textContent), null, { timeout: 60000 });
    await p.waitForFunction(() => +document.body.dataset.spectra >= 1, null, { timeout: 60000 });
    assert.doesNotMatch(await text(p, '#nmrium-status'), /报错/, label);
  };
  await loaded('aspirin FID');
  assert.match(await text(p, '#nmrium-status'), /阿司匹林/);
  const frame = p.frameLocator('#nmrium-frame');
  await frame.locator('text=1H').first().waitFor({ timeout: 30000 });
  assert.equal(await p.getAttribute('[data-sample=aspirin]', 'aria-pressed'), 'true');
  // the 2D sample: two spectra (1H and the COSY)
  await p.evaluate(() => { delete document.body.dataset.spectra; });
  await p.click('[data-sample=cyclosporin]');
  await loaded('cyclosporin');
  await p.waitForFunction(() => +document.body.dataset.spectra === 2, null, { timeout: 60000 });
  await frame.locator('text=1H,1H').first().waitFor({ timeout: 30000 });
  // a practice spectrum from the Spectra Hall, written as JCAMP-DX on the page
  await p.evaluate(() => { delete document.body.dataset.spectra; location.hash = '#practice=etoac-0'; });
  await p.waitForFunction(() => /练习题的谱/.test(document.getElementById('nmrium-status').textContent), null, { timeout: 30000 });
  await p.waitForFunction(() => +document.body.dataset.spectra >= 1, null, { timeout: 60000 });
  await frame.locator('text=/molastria-etoac/').first().waitFor({ timeout: 30000 });
  // your own files: a JCAMP-DX goes, a picture is named as skipped
  await p.evaluate(() => { delete document.body.dataset.spectra; });
  await p.setInputFiles('#nmrium-files', [join(ROOT, 'public/nmr/nmrium/samples/indometacin-1h.dx'), join(ROOT, 'public/favicon.svg')]);
  await p.waitForFunction(() => /indometacin-1h\.dx/.test(document.getElementById('nmrium-status').textContent));
  assert.match(await text(p, '#nmrium-status'), /认不出.*favicon\.svg/);
  await p.waitForFunction(() => +document.body.dataset.spectra >= 1, null, { timeout: 60000 });
  // a Bruker experiment folder (the aspirin zip unpacked): packed into one zip on the page
  const dir = mkdtempSync(join(tmpdir(), 'molastria-bruker-'));
  const unzip = spawnSync('python3', ['-I', '-m', 'zipfile', '-e', join(ROOT, 'public/nmr/nmrium/samples/aspirin-1h.zip'), join(dir, 'aspirin')]);
  if (unzip.status === 0) {
    await p.evaluate(() => { delete document.body.dataset.spectra; });
    await p.setInputFiles('#nmrium-folder', join(dir, 'aspirin'));
    await p.waitForFunction(() => /已载入：aspirin\.zip/.test(document.getElementById('nmrium-status').textContent), null, { timeout: 30000 });
    await p.waitForFunction(() => +document.body.dataset.spectra >= 1, null, { timeout: 60000 });
  }
  rmSync(dir, { recursive: true, force: true });
  assert.equal((await p.request.get(`${SITE}/nmr/nmrium/app/THIRD-PARTY-LICENSES.md`)).status(), 200);
  await finish(p);
  // the NMR page and the Spectra Hall's practice problems link here
  const q = await open({ reducedMotion: 'reduce' });
  await go(q, '/nmr/index.html');
  assert.ok(await q.locator('a[href="nmrium/index.html#sample=aspirin"]').count(), 'NMR page: open the aspirin sample');
  await go(q, '/spectra/index.html#pr-etoac');
  await q.waitForSelector('[data-nmrium="etoac-0"]');
  assert.equal(await q.getAttribute('[data-nmrium="etoac-0"]', 'href'), '../nmr/nmrium/index.html#practice=etoac-0');
  await q.click('#pr-sbu');
  assert.equal(await q.locator('#sp-pr-panel [data-nmrium]').count(), 2, 'problem 3: the 1H and 13C sketches, not the 2D one');
  await finish(q);
  // English, dark, phone width: the bar is in English and nothing scrolls sideways
  const e = await open({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  await go(e, '/nmr/nmrium/index.html?lang=en');
  await e.waitForFunction(() => /NMRium is ready/.test(document.getElementById('nmrium-status').textContent), null, { timeout: 60000 });
  assert.doesNotMatch(await e.innerText('#nmrium-bar'), /[一-鿿]/, 'no Chinese in the English bar');
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');
  assert.ok(await e.evaluate(() => document.getElementById('nmrium-frame').getBoundingClientRect().height > 300), 'NMRium keeps most of the screen');
  await finish(e);
});

check('nmr walkthroughs: examples play in a sandboxed frame; generate with a fake model and your own key (repair round, a made-up shift marked ≈, user data as the only source); open a JSON; links; English dark phone', async () => {
  const KEY = 'sk-e2e-NMRW-0123456789abcdef';
  const p = await open({ reducedMotion: 'reduce' });
  const ctx = p.context();
  const leaks = [];
  ctx.on('request', (r) => { const all = r.url() + JSON.stringify(r.headers()) + (r.postData() || ''); if (all.includes(KEY) && !r.url().startsWith('https://api.deepseek.com/')) leaks.push(r.url()); });
  await go(p, '/nmr/walkthrough/index.html');
  await p.waitForFunction(() => document.getElementById('nw-frame').srcdoc.length > 20000);
  assert.equal(await p.getAttribute('#nw-frame', 'sandbox'), 'allow-scripts', 'model-written pages run without this site’s origin');
  assert.equal(await p.locator('#nw-ex-cards [data-ex]').count(), 6);
  assert.equal((await p.locator('#nw-ex-cards .nw-level').first().textContent()).trim(), '入门 · ¹H 400 MHz');
  const frame = p.frameLocator('#nw-frame');
  await frame.locator('#next').click();
  await frame.locator('#stepcard h2').waitFor();
  await p.click('[data-ex=vanillin]');
  await p.waitForFunction(() => document.getElementById('nw-main').dataset.playing === 'c8h8o3-nmr-walkthrough');
  // a multi-spectrum example (¹H, ¹³C, COSY, HSQC, HMBC) plays too, and steps forward
  await p.click('[data-ex=melatonin]');
  await p.waitForFunction(() => document.getElementById('nw-main').dataset.playing === 'c13h16n2o2-nmr-walkthrough');
  await frame.locator('#next').click();
  await frame.locator('#stepcard h2').waitFor();
  // the fake model: first a spec with a broken step (validation sends it back), then a fixed one with one shift the user never gave
  const crot = await p.evaluate(() => JSON.parse(JSON.stringify(window.MOLASTRIA_NMRW_GUIDE.examples[0].spec)));
  const h = crot.spectra.find((sp) => sp.nucleus === '1H');
  const data = crot.spectra.filter((sp) => sp.kind !== '2d').map((sp) => `${sp.nucleus}: ` + sp.peaks.map((q) => `${q.ppm}${q.J ? ` (J = ${q.J.join(', ')} Hz)` : ''}`).join(', ')).join('\n');
  const good = JSON.parse(JSON.stringify(crot));
  delete good.sources;
  good.sources = [{ label: 'A paper the model remembered', url: 'https://doi.org/10.0000/made-up' }];
  const fake = good.spectra.find((sp) => sp.nucleus === '1H').peaks[0];
  delete fake.est; fake.ppm = +(fake.ppm + 0.41).toFixed(2);
  const broken = JSON.parse(JSON.stringify(good));
  broken.steps[1].peaks = ['no-such-peak'];
  const prompts = [];
  await ctx.route(/^https:\/\/api\.deepseek\.com\//, (r) => {
    if (r.request().headers().authorization !== `Bearer ${KEY}`) return r.fulfill({ status: 401, body: '{"error":{"message":"bad key"}}' });
    const body = JSON.parse(r.request().postData());
    prompts.push(body);
    const reply = prompts.length === 1 ? 'Here it is:\n```json\n' + JSON.stringify(broken) + '\n```' : JSON.stringify(good);
    const chunks = (reply.match(/[\s\S]{1,400}/g) || []).map((t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`).join('');
    return r.fulfill({ status: 200, contentType: 'text/event-stream', headers: { 'Access-Control-Allow-Origin': '*' }, body: chunks + `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 20000, completion_tokens: 9000 } })}\n\ndata: [DONE]\n\n` });
  });
  await p.fill('#nw-f-formula', 'C6H10O2');
  await p.fill('#nw-f-data', data);
  await p.fill('#nw-f-label', 'My own spectra, 2026-11-20');
  await p.click('#nw-gen');
  await p.waitForFunction(() => /先填|API key/.test(document.getElementById('nw-status').textContent));
  await p.selectOption('#nw-prov', 'deepseek');
  await p.fill('#nw-key', KEY);
  await p.click('#nw-gen');
  await p.waitForFunction(() => document.getElementById('nw-status').dataset.kind === 'ok', null, { timeout: 30000 });
  assert.equal(prompts.length, 2, 'one repair round');
  assert.match(prompts[0].messages[0].content, /Use ONLY the numbers the user gives you/);
  assert.ok(prompts[0].messages[1].content.includes(data), 'the user data go in the prompt');
  assert.match(prompts[1].messages.at(-1).content, /unknown peak "no-such-peak"/);
  assert.match(await text(p, '#nw-report'), /1 个在你的数据里找不到/);
  assert.match(await text(p, '#nw-report'), new RegExp(fake.id));
  const srcdoc = await p.getAttribute('#nw-frame', 'srcdoc');
  assert.ok(srcdoc.includes('My own spectra, 2026-11-20') && !srcdoc.includes('made-up'), 'the user data is the only source');
  assert.ok(srcdoc.includes(`"ppm":${fake.ppm},"est":true`) || /"est":true/.test(srcdoc.slice(srcdoc.indexOf(`"ppm":${fake.ppm}`) - 80, srcdoc.indexOf(`"ppm":${fake.ppm}`) + 120)), 'the made-up shift is marked ≈');
  // the key: only in this tab (no Remember), only sent to DeepSeek
  const stores = await p.evaluate(() => [JSON.stringify(localStorage), JSON.stringify(sessionStorage)]);
  assert.ok(!stores[0].includes(KEY) && stores[1].includes(KEY), 'key in sessionStorage only');
  assert.deepEqual(leaks, []);
  // reload: the last walkthrough comes back from this tab
  await p.reload();
  await p.waitForFunction(() => document.getElementById('nw-main').dataset.playing === 'ethyl-crotonate-nmr-walkthrough' && !document.getElementById('nw-report').hidden);
  // open a JSON: the vanillin example without its sources is refused, with them it plays
  const van = await p.evaluate(() => window.MOLASTRIA_NMRW_GUIDE.examples.find((x) => x.id === 'vanillin').spec);
  await p.setInputFiles('#nw-load-file', { name: 'bare.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...van, sources: [] })) });
  await p.waitForFunction(() => /打不开/.test(document.getElementById('nw-load-status').textContent));
  await p.setInputFiles('#nw-load-file', { name: 'vanillin.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(van)) });
  await p.waitForFunction(() => document.getElementById('nw-main').dataset.playing === 'c8h8o3-nmr-walkthrough');
  await finish(p);
  // the NMR page and the nav link here
  const q = await open({ reducedMotion: 'reduce' });
  await go(q, '/nmr/index.html');
  assert.ok(await q.locator('a[href="walkthrough/index.html#ex=vanillin"]').count());
  for (const id of ['estragole', 'pulegone', 'melatonin']) assert.ok(await q.locator(`a[href="walkthrough/index.html#ex=${id}"]`).count(), id);
  await finish(q);
  // English, dark, phone: no Chinese outside the frame, no sideways scroll, the player fills the frame
  const e = await open({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  await go(e, '/nmr/walkthrough/index.html?lang=en#ex=ibuprofen');
  await e.waitForFunction(() => document.getElementById('nw-main').dataset.playing);
  assert.doesNotMatch(await e.innerText('#nw-main'), /[一-鿿]{2}/, 'no Chinese in the English page');
  assert.match(await e.getAttribute('#nw-frame', 'srcdoc'), /data-theme="dark"/);
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');
  await finish(e);
});

check('thermochemistry (GoodVibes port): code desk and workbench show ZPE, H, T·S, G for a frequency output; options move the numbers; σ from the point group; English phone', async () => {
  const fix = (f) => readFileSync(join(ROOT, 'tools/thermo-fixtures', f), 'utf8');
  const ref = JSON.parse(fix('goodvibes-ref.json')).files['gaussian-h2o.out'];
  const shots = process.env.THERMO_SHOTS; // a folder: also save screenshots there (light, dark, English phone)
  const p = await open();
  await go(p, '/code/index.html#output');
  await p.fill('#out-text', fix('gaussian-h2o.out'));
  await p.waitForSelector('#out-thermo .th-table');
  const cell = (row, col) => p.locator(`#out-thermo .th-result tbody tr:nth-child(${row}) td:nth-of-type(${col})`).textContent();
  assert.equal(await cell(5, 1), ref['rrho-grimme'].gibbs_free_energy.toFixed(6), 'G (RRHO) as GoodVibes gives it');
  assert.equal(await cell(5, 2), ref['rrho-grimme'].qh_gibbs_free_energy.toFixed(6), 'quasi-RRHO G');
  assert.equal(await cell(2, 1), ref['rrho-grimme'].zpe.toFixed(6), 'ZPE');
  assert.match(await text(p, '#out-thermo .th-sig'), /程序印的/);
  const corr = async () => Number(await text(p, '#out-thermo [data-th=qhcorr]'));
  const gas = await corr();
  await p.selectOption('#out-thermo [data-k=std]', '1M');
  const sol = await corr();
  assert.ok(Math.abs(sol - gas - 1.89) < 0.011, `1 atm → 1 M adds about 1.89 kcal/mol (${gas} → ${sol})`);
  await p.fill('#out-thermo [data-k=T]', '350');
  assert.equal(await cell(5, 2), ref['T350-1M'].qh_gibbs_free_energy.toFixed(6), '350 K and 1 M');
  await p.selectOption('#out-thermo [data-k=std]', '1atm');
  await p.fill('#out-thermo [data-k=T]', '298.15');
  await p.check('#out-thermo [data-k=qh]');
  await p.fill('#out-thermo [data-k=hCutoff]', '150');
  await p.fill('#out-thermo [data-k=sCutoff]', '50');
  assert.equal(await cell(3, 2), ref['qh-150-s50'].qh_enthalpy.toFixed(6), 'Head-Gordon quasi-harmonic H');
  assert.equal(await cell(5, 2), ref['qh-150-s50'].qh_gibbs_free_energy.toFixed(6));
  // the options are remembered
  assert.equal(JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-thermo'))).qh, true);
  if (shots) await p.locator('#out-thermo').screenshot({ path: join(shots, 'code-light.png') });
  // a TS-like output: the imaginary mode is left out and said so; it can be counted as real
  await p.fill('#out-text', fix('gaussian-hcn-triplet.out'));
  await p.waitForSelector('#out-thermo .th-warn');
  assert.match(await text(p, '#out-thermo .th-warn'), /1 个虚频（1327\.0i）/);
  assert.match(await text(p, '#out-thermo .th-facts'), /直线形分子[\s\S]*多重度 3/);
  await p.uncheck('#out-thermo [data-k=qh]');
  await p.fill('#out-thermo [data-k=sCutoff]', '100');
  await p.check('#out-thermo [data-k=invert]');
  await p.fill('#out-thermo [data-k=invertAt]', '-1500');
  assert.equal(await cell(5, 1), JSON.parse(fix('goodvibes-ref.json')).files['gaussian-hcn-triplet.out']['invert-1500'].gibbs_free_energy.toFixed(6));
  // no symmetry number printed: it comes from the point group of the geometry (group-theory/gt-models.js, loaded on demand)
  await p.fill('#out-text', fix('gaussian-h2o.out').replace(/^ Rotational symmetry number.*\n/m, ''));
  await p.waitForFunction(() => /按结构判为 C2v/.test(document.querySelector('#out-thermo .th-sig')?.textContent || ''), null, { timeout: 15000 });
  assert.equal(await p.inputValue('#out-thermo [data-k=sigma]'), '2');
  assert.equal(await cell(5, 2), ref['rrho-grimme'].qh_gibbs_free_energy.toFixed(6), 'same G as with the printed σ');
  // frequencies but no geometry and no rotational constants (the NWChem demo is an excerpt): the panel is not drawn at all
  await p.fill('#out-text', '');
  await p.selectOption('#out-demo-prog', 'nwchem');
  await p.waitForFunction(() => !document.querySelector('#out-thermo .th-table'), null, { timeout: 10000 });
  assert.equal(await p.locator('#out-thermo .th-result').count(), 0, 'no half-drawn thermochemistry panel for an excerpt');
  await finish(p);

  // dark theme, then the workbench's outputs tab with its Gaussian 16 sample
  const d = await open({ colorScheme: 'dark' });
  await go(d, '/workbench/index.html#spec');
  await d.click('#wb-t-spec');
  await d.click('#wb-p-spec button:has-text("二乙烯基苯：Gaussian 16 频率和拉曼")');
  await d.waitForSelector('#wb-p-spec .th-table');
  assert.match(await d.innerText('#wb-p-spec .th-box'), /热化学[\s\S]*G\(298\.15 K\)/);
  if (shots) await d.locator('#wb-p-spec .th-box').screenshot({ path: join(shots, 'workbench-dark.png') });
  await finish(d);

  // English on a phone: no Chinese, nothing wider than the screen
  const e = await open({ viewport: { width: 390, height: 844 } });
  await go(e, '/code/index.html?lang=en#output');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  await e.click('#t-output');
  await e.fill('#out-text', fix('orca5-dvb-freq.out'));
  await e.waitForSelector('#out-thermo .th-table');
  assert.doesNotMatch(await e.innerText('#out-thermo'), HAN, 'no Chinese in the English thermochemistry panel');
  assert.match(await e.innerText('#out-thermo'), /as printed by the program \(C2h\)/);
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');
  if (shots) await e.locator('#out-thermo').screenshot({ path: join(shots, 'code-en-phone.png') });
  await finish(e);
});

// ── Mol* (public/viewer/molstar.js): served here from tools/e2e/node_modules/molstar, the same pinned version as on jsDelivr ──
const molstarLocal = (ctx) => ctx.route(/^https:\/\/cdn\.jsdelivr\.net\/npm\/molstar@[\d.]+\/build\/viewer\/([\w/.-]+)$/, (r) => {
  const f = /build\/viewer\/([\w/.-]+)$/.exec(r.request().url())[1];
  return r.fulfill({ contentType: f.endsWith('.css') ? 'text/css' : 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: readFileSync(new URL(`./node_modules/molstar/build/viewer/${f}`, import.meta.url)) });
});
check('molstar viewer: the protein MD result plays its Cα trajectory coloured by RMSF; quantum biology and the MD section open it; RCSB offline says why', async () => {
  const p = await openModels('protein');
  await molstarLocal(p.context());
  await p.context().route(/^https:\/\/files\.rcsb\.org\//, (r) => r.abort());
  await runJob(p, 'pmd');
  assert.equal(await p.locator('#m-result [data-act=ms]').count(), 3, 'trajectory, starting PDB entry, final structure');
  await p.click('#m-result [data-act=ms][data-src=traj]');
  await p.waitForSelector('#m-result .md-ms[data-ready=true]', { timeout: 60000 });
  const box = '#m-result .md-ms';
  assert.equal(await p.getAttribute(box, 'data-frames'), '25');
  assert.equal(await p.getAttribute(box, 'data-color'), 'rmsf', 'RMSF colouring is the default when the result has RMSF');
  assert.match(await text(p, `${box} .ms-fnum`), /^第 1 \/ 25 帧 · 0\.8 ps$/);
  assert.match(await text(p, `${box} .ms-legend`), /Cα RMSF 从 0\.\d\d 到 \d\.\d\d Å/);
  assert.ok(await p.evaluate((s) => document.querySelector(`${s} canvas`)?.width > 200, box), 'Mol* drew on a canvas');
  assert.equal(await p.evaluate(() => document.getElementById('molastria-molstar-css').getAttribute('href').endsWith('theme/light.css')), true);
  // Check the actual camera, including the orientation that Mol* normally preserves on reset.
  await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.focus(`${box} .ms-stage`);
  const camera = () => p.locator(box).evaluate(el => el.ms.plugin.canvas3d.camera.getSnapshot());
  await p.waitForFunction(s => {
    const cam = document.querySelector(s).ms.plugin.canvas3d.camera;
    return cam.getSnapshot().radius > 0 && !cam.transition.inTransition;
  }, box);
  const initialCamera = await camera();
  await p.keyboard.press('ArrowRight');
  assert.notDeepEqual((await camera()).position, initialCamera.position);
  await p.keyboard.press('Shift+ArrowUp');
  assert.notDeepEqual((await camera()).target, initialCamera.target);
  await p.keyboard.press('=');
  assert.ok((await camera()).radius < initialCamera.radius);
  await p.keyboard.press('Home');
  await p.waitForFunction(({ box, before }) => {
    const now = document.querySelector(box).ms.plugin.canvas3d.camera.getSnapshot();
    return ['position', 'target', 'up'].every(k => now[k].every((v, i) => Math.abs(v - before[k][i]) < 1e-4))
      && Math.abs(now.radius - before.radius) < 1e-4;
  }, { box, before: initialCamera });
  await p.emulateMedia({ reducedMotion: 'no-preference' });
  // the slider moves the model index in Mol*'s state tree
  await p.fill(`${box} .ms-frames input`, '10');
  await p.waitForFunction((s) => document.querySelector(s).dataset.frame === '9', box);
  assert.equal(await p.evaluate((s) => [...document.querySelector(s).ms.plugin.state.data.cells.values()].find((c) => /model-from-trajectory$/.test(c.transform.transformer.id)).transform.params.modelIndex, box), 9);
  await p.selectOption(`${box} .ms-color select`, 'chain-id');
  await p.waitForFunction((s) => document.querySelector(s).dataset.color === 'chain-id', box);
  assert.equal(await p.isHidden(`${box} .ms-legend`), true);
  // dark theme swaps Mol*'s stylesheet
  await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await p.waitForFunction(() => document.getElementById('molastria-molstar-css').getAttribute('href').endsWith('theme/dark.css'));
  // the final structure, then the PDB entry with no network to RCSB: the box says why, the page has no error
  await p.click('#m-result [data-act=ms][data-src=final]');
  await p.waitForSelector('#m-result .md-ms[data-ready=true]', { timeout: 30000 });
  assert.equal(await p.getAttribute(box, 'data-frames'), '1');
  await p.click('#m-result [data-act=ms][data-src=start]');
  await p.waitForSelector('#m-result .md-ms[data-failed=true]', { timeout: 30000 });
  assert.match(await text(p, `${box} .ms-state`), /1L2Y 下载失败（需要联网访问 files\.rcsb\.org）/);
  await finish(p);

  // the MD section: the toy helix trajectory, 40 frames, coloured by its own RMSF
  const m = await open();
  await molstarLocal(m.context());
  await go(m, '/md/index.html');
  await m.waitForSelector('#chm-protein #mdp-rmsf path.mdp-fr');
  await m.click('#mdp-toy');
  await m.waitForSelector('#mdp-view[data-ready=true]', { timeout: 60000 });
  assert.equal(await m.getAttribute('#mdp-view', 'data-frames'), '40');
  assert.equal(await m.getAttribute('#mdp-view', 'data-color'), 'rmsf');
  await m.fill('#mdp-id', '12');
  await m.click('#mdp-pdb');
  assert.match(await text(m, '#mdp-why'), /PDB 编号是四位/);
  // in English the viewer carries its own text (the section is translate="no", so i18n.js does not reach it)
  await go(m, '/md/index.html?lang=en');
  await m.waitForSelector('#mdp-toy');
  await m.click('#mdp-toy');
  await m.waitForSelector('#mdp-view[data-ready=true]', { timeout: 60000 });
  assert.match(await text(m, '#mdp-view .ms-fnum'), /^Frame 1 \/ 40 · 0\.0 ps$/);
  assert.match(await text(m, '#mdp-view .ms-legend'), /Blue moves least/);
  assert.doesNotMatch(await text(m, '#mdp-view .ms-bar'), HAN);
  await finish(m);

  // quantum biology's structure hall: the Mol* switch opens the same PDB entry in Mol* (RCSB answered with a tiny mmCIF here)
  const q = await open();
  await molstarLocal(q.context());
  const CIF = 'data_TEST\nloop_\n_atom_site.group_PDB\n_atom_site.id\n_atom_site.type_symbol\n_atom_site.label_atom_id\n_atom_site.label_comp_id\n_atom_site.label_asym_id\n_atom_site.label_seq_id\n_atom_site.Cartn_x\n_atom_site.Cartn_y\n_atom_site.Cartn_z\n_atom_site.auth_seq_id\n_atom_site.auth_asym_id\n_atom_site.pdbx_PDB_model_num\n'
    + [0, 1, 2, 3].map((i) => `ATOM ${i + 1} C CA ALA A ${i + 1} ${(3.8 * i).toFixed(3)} 0.000 0.000 ${i + 1} A 1`).join('\n') + '\n';
  await q.context().route(/^https:\/\/files\.rcsb\.org\/download\/\w+\.cif$/, (r) => r.fulfill({ contentType: 'text/plain', headers: { 'access-control-allow-origin': '*' }, body: CIF }));
  await go(q, '/quantum/biology/index.html');
  await q.locator('#qb-structures').scrollIntoViewIfNeeded();
  await q.click('#qb-struct-engine [data-eng=molstar]');
  await q.waitForSelector('#qb-struct-3d.ms-box[data-ready=true]', { timeout: 60000 });
  assert.equal(await q.getAttribute('#qb-struct-engine [data-eng=molstar]', 'aria-pressed'), 'true');
  assert.match(await text(q, '#qb-struct-3d .ms-info'), /RCSB PDB/);
  await q.click('#qb-struct-engine [data-eng=mol3d]');
  await q.waitForSelector('#qb-struct-3d.m3-box[data-ready=true]', { timeout: 60000 });
  await finish(q);
});

check('GPU Particle HIVE (/particles/): presets, storage, guide drawer, English mobile', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  await go(p, '/particles/index.html');
  assert.match(await text(p, 'h1'), /GPU 粒子力场/);
  assert.equal(await p.locator('.pt-preset').count(), 5);
  assert.match(await p.evaluate(() => localStorage.getItem('recentProjectPaths') || ''), /argon-lj\.yml/);
  await p.click('[data-preset="tersoff-covalent"]');
  assert.match(await p.evaluate(() => localStorage.getItem('recentProjectPaths') || ''), /tersoff-covalent\.yml/);
  assert.match(await p.evaluate(() => localStorage.getItem('paths/tersoff-covalent.yml') || ''), /tersoff_simple:/);
  await p.click('#pt-guide');
  assert.equal(await p.locator('#pt-drawer').isVisible(), true);
  assert.match(await p.locator('#pt-drawer').innerText(), /tersoff-covalent\.yml/);
  await finish(p);

  const e = await open({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  await go(e, '/particles/index.html?lang=en');
  assert.match(await text(e, 'h1'), /GPU Particle HIVE/);
  assert.doesNotMatch(await e.locator('#pt-bar').innerText(), /[一-鿿]/, 'no Chinese left on English #pt-bar');
  assert.doesNotMatch(await e.locator('#pt-summary').innerText(), /[一-鿿]/, 'no Chinese left on English #pt-summary');
  await e.click('#pt-guide');
  assert.doesNotMatch(await e.locator('#pt-drawer').innerText(), /[一-鿿]/, 'no Chinese left on English #pt-drawer');
  await e.click('#pt-close');
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on phone');
  await finish(e);
});

check('Keyboard focus indicators: Quantum World (#gl) and Group Theory (.gt-ct th button) in light and dark themes', async () => {
  for (const theme of ['light', 'dark']) {
    // Quantum World: keyboard Tab shows a 3px inset focus ring, pointer click/drag keeps #gl clean.
    const w = await open({ colorScheme: theme });
    await go(w, `/qchem/world/index.html?theme=${theme}`);
    await w.waitForSelector('#gl');
    await w.waitForFunction(() => window.__quantum?.running && window.__quantum.time > 0);
    await w.keyboard.press('Tab');
    assert.equal(await w.locator('a.cr-skip[href="#main"]:focus-visible').count(), 1, `first Tab reveals the skip link (${theme})`);
    await w.keyboard.press('Enter');
    assert.equal(await w.evaluate(() => document.activeElement?.id), 'main', `skip link focuses the main landmark (${theme})`);
    await w.keyboard.press('Tab');
    const tabStyle = await w.evaluate(() => {
      const gl = document.getElementById('gl');
      const cs = getComputedStyle(gl);
      return { active: document.activeElement?.id, fv: gl.matches(':focus-visible'), style: cs.outlineStyle, width: cs.outlineWidth, offset: cs.outlineOffset };
    });
    assert.equal(tabStyle.active, 'gl', `keyboard Tab focuses #gl (${theme})`);
    assert.equal(tabStyle.fv, true, `keyboard Tab triggers :focus-visible on #gl (${theme})`);
    assert.equal(tabStyle.style, 'solid', `#gl :focus-visible outline-style is solid (${theme})`);
    assert.equal(tabStyle.width, '3px', `#gl :focus-visible outline-width is 3px (${theme})`);
    assert.equal(tabStyle.offset, '-3px', `#gl :focus-visible outline-offset is -3px (${theme})`);
    await w.click('#nav button[data-k="overview"]');
    await w.mouse.click(640, 450);
    const clickStyle = await w.evaluate(() => {
      const gl = document.getElementById('gl');
      const cs = getComputedStyle(gl);
      return { active: document.activeElement?.id, fv: gl.matches(':focus-visible'), style: cs.outlineStyle };
    });
    assert.equal(clickStyle.active, 'gl', `mouse click focuses #gl (${theme})`);
    assert.equal(clickStyle.fv, false, `mouse click does not trigger :focus-visible on #gl (${theme})`);
    assert.equal(clickStyle.style, 'none', `mouse click keeps #gl outline hidden (${theme})`);
    await w.click('[data-mw-motion="1"]');
    assert.equal(await w.evaluate(() => window.__quantum.running), false);
    await w.click('#nav button[data-k="atom"]');
    await w.click('#aMeasure');
    await w.click('#aMeasure');
    assert.match(await w.innerText('#aRead'), /已测量\s*2\s*次|Measured\s*2\s*times/);
    await w.click('[data-mw-motion="1"]');
    assert.equal(await w.evaluate(() => window.__quantum.running), true);
    await finish(w);

    // Group Theory Chapter 06: column header click still selects, keyboard Tab shows a 3px gold focus ring.
    const g = await open({ colorScheme: theme, init: (t) => localStorage.setItem('chemhub-theme', t), initArg: theme });
    await go(g, '/group-theory/index.html#c-vibrations');
    await g.waitForFunction(() => window.MOLASTRIA_GROUP_READY);
    await g.waitForSelector('.gt-ct th button[data-col="2"]');
    await g.click('.gt-ct th button[data-col="2"]');
    await g.waitForSelector('.gt-ct th.is-col button[data-col="2"]');
    assert.equal(await g.locator('.gt-ct th.is-col button[data-col="2"]').count(), 1, `clicking column header selects column (${theme})`);
    await g.locator('.gt-ct th button[data-col="0"]').focus();
    await g.keyboard.press('Tab');
    const gtStyle = await g.evaluate(() => {
      const el = document.activeElement;
      const cs = getComputedStyle(el);
      return { matches: el?.matches('.gt-ct th button'), col: el?.dataset?.col, fv: el?.matches(':focus-visible'), style: cs.outlineStyle, width: cs.outlineWidth, offset: cs.outlineOffset, radius: cs.borderRadius };
    });
    assert.equal(gtStyle.matches, true, `keyboard Tab focuses .gt-ct th button (${theme})`);
    assert.equal(gtStyle.col, '1', `keyboard Tab moved to next column header (${theme})`);
    assert.equal(gtStyle.fv, true, `keyboard Tab triggers :focus-visible on .gt-ct th button (${theme})`);
    assert.equal(gtStyle.style, 'solid', `.gt-ct th button :focus-visible outline-style is solid (${theme})`);
    assert.equal(gtStyle.width, '3px', `.gt-ct th button :focus-visible outline-width is 3px (${theme})`);
    assert.equal(gtStyle.offset, '2px', `.gt-ct th button :focus-visible outline-offset is 2px (${theme})`);
    assert.equal(gtStyle.radius, '3px', `.gt-ct th button :focus-visible border-radius is 3px (${theme})`);
    await finish(g);
  }
});

check('Particle/Dance: browser worker, parameter sweep, XYZ exchange and standalone HTML offline', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  await go(p, '/dance/index.html?lang=en');
  await p.locator('#play:enabled').waitFor();
  const legal = await text(p, '.cr-legal');
  assert.match(legal, /A Morning Glory project/);
  assert.match(legal, /Brand notice/);
  assert.doesNotMatch(legal, HAN, 'no Chinese left in .cr-legal on English Particle/Dance');
  assert.equal(await p.locator('#preset option').count(), 27);
  assert.match(await text(p, '#system'), /392/);
  await p.click('#step');
  await p.locator('#clock').filter({ hasText: 'Step 1 ·' }).waitFor();
  await p.click('#rdf');
  await p.locator('#gr').waitFor();
  await p.click('#batch summary');
  await p.selectOption('#parameter', { index: 1 });
  await p.fill('#values', '4,65');
  await p.fill('#seeds', '17,42');
  await p.fill('#steps', '12');
  await p.click('#compare');
  await p.locator('#results tr').nth(3).waitFor();
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('#xyz')]);
  assert.equal(download.suggestedFilename(), 'dance.xyz');
  await p.setInputFiles('#file', { name: 'test.xyz', mimeType: 'text/plain', buffer: readFileSync(await download.path()) });
  await p.locator('#live').filter({hasText: 'Trajectory'}).waitFor();
  await p.click('#latest');
  await p.locator('#clock').filter({ hasText: 'Step 1 ·' }).waitFor();
  await p.click('#molecules summary');
  await p.selectOption('#conformer', '1');
  assert.match(await text(p, '#energy-zao'), /kcal/);
  await p.click('#edit');
  await p.fill('#yaml', 'simulation: [bad');
  await p.click('#apply');
  await p.locator('#error').waitFor();
  await p.selectOption('#preset', '22_mos2');
  await p.locator('#system').filter({hasText: '3D'}).waitFor();
  await p.click('#play');
  await p.locator('#live').filter({hasText:'Running'}).waitFor();
  await p.click('#play');
  await p.locator('#live').filter({hasText:'Paused'}).waitFor();
  assert.equal(await p.locator('#native').isVisible(), false);
  await finish(p);

  // Exercise the same fixed command the desktop page sends to its native dialog.
  const desktop = await open({ init: () => {
    Object.defineProperty(navigator, 'platform', {value: 'Win32', configurable: true});
    window.__MOLASTRIA_DESKTOP__ = true;
    window.__danceCalls = [];
    window.__TAURI_INTERNALS__ = { invoke: async (cmd, args) => {
      if (cmd === 'open_dance') { window.__danceCalls.push(args); return true; }
      return null;
    }};
  }});
  await go(desktop, '/dance/index.html?lang=en');
  await desktop.locator('#step:enabled').waitFor();
  await desktop.locator('button[data-panel=deepmd]').click();
  await desktop.locator('#native-msg').filter({hasText:'Native app started'}).waitFor();
  assert.deepEqual(await desktop.evaluate(() => window.__danceCalls), [
    { panel: 'deepmd', english: true, yaml: '' },
  ]);
  await finish(desktop);

  const tmp = mkdtempSync(join(tmpdir(), 'molastria-dance-'));
  try {
    const out = join(tmp, 'offline.html');
    const result = spawnSync('deno', ['run','--allow-read','--allow-write','tools/bundle-single.ts',out], {cwd: ROOT, encoding:'utf8'});
    assert.equal(result.status, 0, result.stderr);
    const offline = await open({ offline:true, viewport:{width:320, height:720}, colorScheme:'dark' });
    await offline.goto(pathToFileURL(out).href+'#page=dance');
    const scope = offline.frameLocator('#site');
    await scope.locator('#step:enabled').waitFor();
    await scope.locator('#step').click();
    await scope.locator('#frame').filter({hasText:'2 / 2'}).waitFor();
    await scope.locator('#dance-dp > summary').click();
    await scope.locator('#dp-chair[data-ready=true]').waitFor();
    await scope.locator('#dp-chair [data-dp=step]').click();
    assert.equal(await scope.locator('#dp-chair [data-dp=time]').textContent(), '0.5');
    await scope.locator('#frame').filter({hasText:'2 / 2'}).waitFor();
    assert.ok(await scope.locator('main.dance').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await finish(offline);
  } finally { rmSync(tmp,{recursive:true,force:true}); }
});

check('zoom: sticky navigation, update sheet, Atlas and pricing dialogs stay in the viewport', async () => {
  const bounds = async (p, selector) => {
    const box = p.locator(selector).first();
    await box.waitFor({ state:'visible' });
    const rect = await box.evaluate(el => {
      const b = el.getBoundingClientRect();
      return [b.left, b.top, innerWidth - b.right, innerHeight - b.bottom];
    });
    assert.ok(Math.min(...rect) >= -1, selector + ' viewport margins ' + rect.join(', '));
  };
  for (const [zoom,size,width,height] of [[1,1,1280,720],[1.25,1.2,1366,768],[1.5,1.4,1280,720],[1.5,1.2,1024,620]]) {
    const p = await open({ viewport:{width,height}, reducedMotion:'reduce', initArg:{zoom,size},
      init: ({zoom,size}) => {
        localStorage.setItem('molastria-zoom', String(zoom));
        localStorage.setItem('molastria-text', String(size));
      } });
    await go(p, '/manual/index.html?lang=en#p11c-cat17');
    assert.equal(await p.evaluate(() => +getComputedStyle(document.documentElement).zoom),zoom);
    await p.evaluate(()=>scrollTo({top:800,behavior:'instant'}));
    await bounds(p, '#guide-toc');
    await go(p, '/atlas/index.html?lang=en&updates=1');
    await bounds(p, '.up-scrim.open .up-sheet');
    await bounds(p, '.up-scrim.open .up-x');
    await p.keyboard.press('Escape');
    await p.waitForSelector('.up-scrim', {state:'hidden'});
    const nav = await p.evaluate(()=>{
      const rect = s => document.querySelector(s).getBoundingClientRect();
      const menu = rect('.cr-menu-btn');
      return { overlap:menu.width ? menu.right - rect('.cr-tools').left : 0,
        overflow:document.documentElement.scrollWidth-innerWidth };
    });
    assert.ok(nav.overlap<=1 && nav.overflow<=1, 'Atlas reflow: ' + JSON.stringify(nav));
    await go(p, '/atlas/index.html?lang=en#resources/1');
    await bounds(p, '#resource-dialog[open]');
    await p.keyboard.press('Escape');
    await go(p, '/pro/index.html?lang=en');
    await p.click('[data-checkout=pro]');
    await bounds(p, '.checkout[open]');
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1), 'plan grid has no horizontal overflow');
    await finish(p);
  }
});

check('zoom: AI drawer resizes in CSS coordinates and its modal remains reachable', async () => {
  const p = await open({viewport:{width:1280,height:720},reducedMotion:'reduce',
    init:()=>localStorage.setItem('molastria-zoom','1.5')});
  await go(p,'/atlas/index.html');
  await p.click('#cr-ai');
  const handle = p.locator('.cai-drawer[data-open=true] .cai-grip');
  await handle.waitFor();
  await handle.focus();
  const width=()=>p.locator('.cai-drawer').evaluate(e=>e.getBoundingClientRect().width);
  const w=await width();
  await handle.press('ArrowLeft');
  assert.ok(Math.abs(await width()-w-60)<=2,'40 CSS pixels scale to 60 viewport pixels');
  const grip=await handle.boundingBox();
  await p.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);
  await p.mouse.down();
  await p.mouse.move(410,grip.y+grip.height/2,{steps:4});
  await p.mouse.up();
  assert.ok(Math.abs(await width()-870)<3,'drag follows the pointer at 150%');
  await p.setViewportSize({width:930,height:600});
  await p.waitForFunction(()=>document.querySelector('.cai-drawer').getBoundingClientRect().left>=119);
  await p.locator('.cai-drawer [data-act=settings]').first().click();
  const d = await p.locator('.cai-settings[open]').boundingBox();
  assert.ok(d.x>=0 && d.y>=0 && d.x+d.width<=931 && d.y+d.height<=601);
  await finish(p);
});

check('updates: a failed lazy download does not consume the release announcement', async () => {
  const p = await open({reducedMotion:'reduce',init:()=>{
    Object.defineProperty(navigator,'webdriver',{get:()=>false});
    localStorage.setItem('chemhub-theme','light');
  }});
  const url = '**/updates/updates-data.js';
  let failed = 0;
  await p.route(url, route => { failed++; return route.abort(); });
  const request = p.waitForEvent('requestfailed', r => r.url().endsWith('/updates/updates-data.js'));
  await go(p,'/index.html');
  await request;
  const state=()=>p.evaluate(()=>JSON.parse(localStorage.getItem('molastria-updates')));
  assert.equal(failed,1);
  const before = await state();
  assert.ok(!before.pop && !before.seen,'a failed request cannot mark the update as opened');
  await p.unroute(url);
  await p.reload({waitUntil:'domcontentloaded'});
  await p.locator('.up-scrim.open').waitFor({timeout:6000});
  const after = await state();
  assert.ok(after.pop && after.pop===after.seen);
  await finish(p);
});

check('conformer populations: real xTB, single points, degeneracy, sweep, downloads and invalidation', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  await go(p, '/code/index.html#ensemble');
  const panel = p.locator('#ensemble'), run = (id) => panel.locator('[data-ens="' + id + '"]');
  const opt = (k) => panel.locator('[data-opt="' + k + '"]');
  const save = async (id) => {
    const [file] = await Promise.all([p.waitForEvent('download'), run(id).click()]);
    return readFileSync(await file.path(), 'utf8');
  };
  const writes = [];
  p.on('request', (r) => { if (!['GET', 'HEAD', 'OPTIONS'].includes(r.method())) writes.push(r.url()); });
  await run('demo').click();
  assert.equal(await text(p, '.ens-bars .ens-bar:first-child strong'), '60.39%');
  assert.deepEqual(await panel.locator('.ens-newman figcaption').allTextContents(), ['anti · 180.0°', 'gauche · 67.2°']);
  await opt('spc').check();
  assert.equal(await text(p, '.ens-bars .ens-bar:first-child strong'), '67.15%');
  assert.match(await text(p, '.ens-caution'), /IEEE/);
  const r = JSON.parse(await save('json'));
  assert.equal(r.schema, 'molastria-conformers-v1');
  assert.equal(r.entries[1].g, 2);
  assert.equal(r.entries[0].info.atoms.length, 14);
  assert.equal(r.entries[0].info.freqs.length, 36);
  assert.ok(Math.abs(r.result.G + 158.2032610777) < 1e-9);
  assert.match(await save('results'), /-158\.3064365988/);
  assert.equal((await save('sweep')).trim().split(/\r?\n/).length, 32);
  assert.equal((await save('xyz')).match(/^14$/gm).length, 2);
  await panel.locator('.ens-slider').press('End');
  assert.equal(await opt('T').inputValue(), '500');
  await opt('T').fill('298.15');
  await opt('unit').selectOption('kJ/mol');
  assert.match(await text(p, '.ens-bars'), /3\.491 kJ\/mol/);
  await opt('start').fill('501');
  assert.ok(await opt('start').isVisible(), 'invalid bounds can be corrected');
  assert.ok(await run('results').isDisabled());
  await opt('start').fill('200');
  await opt('steps').fill('5');
  await panel.locator('.ens-data summary').click();
  await panel.locator('.ens-data tbody tr').first().waitFor();
  assert.equal(await panel.locator('.ens-data tbody tr').count(), 5);
  await panel.locator('[data-entry=g]').nth(1).fill('0');
  assert.ok(await run('json').isDisabled());
  assert.equal(await panel.locator('.ens-bars strong').count(), 0);
  await panel.locator('[data-entry=g]').nth(1).fill('1');
  const sp = panel.locator('[data-entry=sp]').nth(1);
  await sp.fill('');
  assert.ok(await run('results').isDisabled(), 'one missing single point disables the entire corrected set');
  await panel.locator('.ens-paste summary').click();
  await panel.locator('textarea').fill('anti.out\t-100\nanti.out\t-99');
  await run('apply').click();
  assert.match(await text(p, '.ens-paste-msg'), /制表符/);
  assert.equal(await sp.inputValue(), '');
  await panel.locator('textarea').fill('gauche.out\t-100.0002\nanti.out\t-100.0001');
  await run('apply').click();
  assert.equal(await sp.inputValue(), '-100.0002');
  assert.equal(await run('results').isDisabled(), false);
  await run('remove').last().click();
  assert.equal(await text(p, '.ens-bars strong'), '100.00%');
  await run('clear').click();
  assert.ok(await panel.locator('.ens-body').isHidden());
  r.result.G = 42; // Ignore previously exported answers and recompute from the validated input.
  await panel.locator('input[type=file]').setInputFiles({ name:'reopen.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(r)) });
  await panel.locator('.ens-results tbody tr').first().waitFor();
  assert.equal(await opt('spc').isChecked(), true);
  assert.match(await text(p, '.ens-summary'), /-158\.20326108/);
  assert.equal(await text(p, '.ens-bars .ens-bar:first-child strong'), '67.15%');
  assert.deepEqual(writes, [], 'opening, editing and exporting the local example sends no data');
  await finish(p);
});

check('conformer files: English 320px workbench, paired Hessian worker, no uploads, failed or cancelled input', async () => {
  const p = await open({ viewport: { width: 320, height: 850 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  await go(p, '/workbench/index.html?lang=en#spec');
  const fix = (s) => join(ROOT, 'tools/thermo-fixtures', s);
  const panel = p.locator('#ensemble');
  const files = panel.locator('input[type=file]');
  const messages = panel.locator('.ens-error');
  const writes = [], workers = [];
  p.on('request', (r) => { if (r.method() === 'POST' || r.url().includes('xtb-anti-hess')) writes.push(r.url()); });
  p.on('worker', (w) => workers.push(w.url()));
  const inputs = ['xtb-anti-hess.xyz', 'xtb-gauche-hess.out', 'xtb-anti-hess.out', 'xtb-gauche-hess.xyz'].map(fix);
  await files.setInputFiles(inputs);
  await panel.locator('.ens-results tbody tr').first().waitFor();
  assert.ok(workers.some((u) => u.endsWith('ensemble-worker.js')), 'file parser uses a worker');
  assert.equal(await panel.locator('.ens-entry').count(), 2);
  assert.doesNotMatch(await panel.innerText(), HAN);
  assert.match(await panel.innerText(), /75\.31%/);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways page scroll');
  await files.setInputFiles(fix('xtb-anti-hess.out'));
  await messages.waitFor();
  assert.match(await messages.innerText(), /matching .xyz/);
  assert.ok(await panel.locator('[data-ens=json]').isDisabled());
  await panel.locator('[data-ens=restore]').click();
  assert.match(await panel.innerText(), /75\.31%/);
  assert.equal(await panel.locator('.ens-entry').count(), 2);
  assert.ok(await panel.locator('[data-ens=json]').isEnabled());
  await files.setInputFiles(fix('gaussian-hcn-triplet.out'));
  await messages.waitFor();
  assert.match(await messages.innerText(), /Imaginary frequency/);
  await files.setInputFiles(inputs);
  await panel.locator('[data-ens=clear]').click();
  await panel.locator('[data-ens=demo]').click();
  assert.match(await panel.innerText(), /60\.39%/);
  assert.deepEqual(writes, []);
  await finish(p);
});

check('single-output thermochemistry: no stale corrections, zero cutoff persists, single-point energy is never stored', async () => {
  const p = await open();
  await go(p, '/code/index.html?lang=en#output');
  const fix = (f) => readFileSync(join(ROOT, 'tools/thermo-fixtures', f), 'utf8');
  await p.fill('#out-text', fix('xtb-anti-ohess.out'));
  const th = p.locator('#out-thermo');
  const input = (k) => th.locator('[data-k="' + k + '"]');
  const save = th.locator('[data-act=csv]');
  await save.waitFor();
  assert.doesNotMatch(await th.innerText(), HAN);
  await input('T').fill('');
  assert.ok(await save.isDisabled());
  assert.equal(await th.locator('.th-table').count(), 0);
  await input('T').fill('298.15');
  await input('spc').check();
  assert.ok(await save.isDisabled());
  await input('sp').fill('-158.3064365988');
  assert.ok(await save.isEnabled());
  assert.match(await th.innerText(), /-158\.202885/);
  assert.doesNotMatch(await p.evaluate(() => localStorage.getItem('molastria-thermo')), /158\.306/);
  await input('sCutoff').fill('0');
  await p.fill('#out-text', fix('xtb-gauche-ohess.out'));
  await p.waitForFunction(() => document.querySelector('#out-thermo .th-result')?.textContent.includes('-13.664177'));
  assert.equal(await input('sCutoff').inputValue(), '0');
  assert.equal(await input('spc').isChecked(), false);
  await p.fill('#out-text', fix('xtb-anti-hess.out'));
  await th.getByRole('button', { name: 'Go to conformers' }).click();
  assert.equal(await p.evaluate(() => document.activeElement.dataset.ens), 'choose');
  await finish(p);
});

check('conformer batch: limit, worker sweep, text-only filenames and temperature scan reuse', async () => {
  // Synthetic perturbations exercise the batch limits only. These are not reference energies.
  const p = await open({ reducedMotion: 'reduce' });
  await go(p, '/code/index.html?lang=en#ensemble');
  const fixture = readFileSync(join(ROOT, 'tools/thermo-fixtures/xtb-anti-ohess.out'), 'utf8');
  const batch = Array.from({ length: 65 }, (_, i) => ({
    name: i === 1 ? '=test-<b>synthetic.out' : 'synthetic-' + (i + 1) + '.out',
    mimeType: 'text/plain',
    buffer: Buffer.from(fixture.replace('1.93953453229558', (1.93953453229558 + i * 0.00001).toFixed(13))
      .replace(/TOTAL ENERGY\s+(-?\d+\.\d+)\s+Eh/, (_, e) => 'TOTAL ENERGY ' + (Number(e) + i * 0.00001).toFixed(12) + ' Eh')),
  }));
  const el = p.locator('#ensemble'), files = el.locator('input[type=file]');
  const workers = [];
  p.on('worker', (w) => { if (w.url().endsWith('/ensemble-worker.js')) workers.push(w.url()); });
  const ready = async () => {
    await el.locator('.ens-results tbody tr').first().waitFor();
    assert.equal(await el.locator('.ens-results tbody tr').count(), 64);
  };
  await files.setInputFiles(batch.slice(0, 64));
  await ready();
  assert.equal(await el.locator('.ens-source bdi b').count(), 0);
  assert.equal(await el.locator('.ens-chart polyline').count(), 6);
  assert.equal(workers.length, 2, 'one file worker and a separate worker for the sweep');
  await el.locator('[data-opt=T]').fill('400');
  await ready();
  assert.equal(workers.length, 2, 'the existing sweep is still valid');
  await el.locator('[data-opt=steps]').fill('81');
  await ready();
  const [download] = await Promise.all([p.waitForEvent('download'), el.locator('[data-ens=json]').click()]);
  const data = JSON.parse(readFileSync(await download.path(), 'utf8'));
  assert.equal(data.result.sweep.length, 81);
  for (const s of data.result.sweep) assert.ok(Math.abs(s.p.reduce((a, b) => a + b, 0) - 1) < 1e-12);
  await files.setInputFiles(batch);
  await el.locator('.ens-error').waitFor();
  assert.match(await text(p, '.ens-error'), /64/);
  assert.ok(await el.locator('[data-ens=json]').isDisabled());
  await el.locator('[data-ens=restore]').click();
  await ready();
  assert.equal(await el.locator('[data-opt=steps]').inputValue(), '81');
  await finish(p);
});

// ── chapters as pages ──
check('review: the chapters you have read become cards, newest chapter first, with formulas, in both languages; a newcomer sees the old decks', async () => {
  const p = await open();
  const files = []; p.on('request', (r) => { if (/\/review\/points\//.test(r.url())) files.push(r.url().split('/').pop()); });
  await go(p, '/review/index.html');
  await p.waitForSelector('#rv-card');
  assert.deepEqual(files, [], 'nothing extra is loaded for someone who has read nothing');
  assert.match(await text(p, '#rv-decks'), /读过的要点[\s\S]*还没有读过的章/);
  await p.evaluate(() => { localStorage.setItem('molastria-dft', JSON.stringify({ seen: ['why', 'ks'], last: 'ks', at: 5 })); localStorage.setItem('molastria-reaction', JSON.stringify({ seen: ['tst'], last: 'tst', at: 9 })); });
  await go(p, '/review/index.html');
  await p.waitForFunction(() => /反应动力学/.test(document.getElementById('rv-front')?.textContent || ''));
  assert.deepEqual(files.sort(), ['dft.js', 'reaction.js'], 'only the sections that were read');
  assert.ok(await p.locator('#rv-front math').count() >= 1, 'the heading keeps its formula');
  assert.equal(await p.isVisible('.rv-link'), false, 'the answer waits');
  await p.keyboard.press('Space');
  assert.match(await p.getAttribute('.rv-link', 'href'), /reaction\/index\.html#c-tst$/);
  await p.keyboard.press('3');
  assert.match(await text(p, '#rv-status'), /新卡 14 张/, 'the daily limit of 15 new cards still holds');
  const key = Object.keys(JSON.parse(await p.evaluate(() => localStorage.getItem('molastria-review'))).sched)[0];
  assert.match(key, /^read:reaction-tst-/);
  // the same card, already scheduled, in English
  await go(p, '/review/index.html?lang=en');
  await p.waitForFunction(() => !document.documentElement.dataset.i18n && /Reaction Kinetics/.test(document.getElementById('rv-front')?.textContent || ''));
  assert.doesNotMatch(await text(p, '#rv-front .rv-q'), HAN);
  assert.equal(await p.evaluate((k) => k in JSON.parse(localStorage.getItem('molastria-review')).sched, key), true);
  await p.evaluate(() => { localStorage.removeItem('molastria-dft'); localStorage.removeItem('molastria-reaction'); localStorage.removeItem('molastria-review'); localStorage.setItem('chemhub-lang', 'zh'); });
  await finish(p);
});

check('my learning: six of ten DFT chapters, the next one first, and chapters read on another device arrive with cloud sync', async () => {
  const p = await open();
  await go(p, '/me/index.html');
  await p.evaluate(() => localStorage.setItem('molastria-dft', JSON.stringify({ seen: ['why', 'hk', 'ks', 'ladder', 'errors', 'disp'], last: 'disp', at: 1 })));
  await go(p, '/me/index.html');
  await p.waitForSelector('#me-reading li');
  assert.match(await text(p, '#me-reading'), /密度泛函理论[\s\S]*6 ?\/ ?10/);
  assert.match(await p.getAttribute('.me-next-item', 'href'), /dft\/index\.html#c-basis$/);
  assert.match(await text(p, '#me-next'), /复习读过的要点：6 章/);
  const rec = await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-read')));
  assert.deepEqual(rec.s.dft.done.length, 6, 'one combined record for the cloud');
  // what another device read comes in through the combined record and lands in the section’s own store
  await p.evaluate(() => {
    const r = JSON.parse(localStorage.getItem('molastria-read'));
    r.s.dft.done.push('basis'); r.s.md = { done: ['basics'], open: { basics: 7 } };
    localStorage.setItem('molastria-read', JSON.stringify(r));
    document.dispatchEvent(new CustomEvent('molastria:sync', { detail: { state: 'ok' } }));
  });
  await p.waitForFunction(() => /7 ?\/ ?10/.test(document.getElementById('me-reading').textContent) && /分子动力学/.test(document.getElementById('me-reading').textContent));
  assert.deepEqual(await p.evaluate(() => [JSON.parse(localStorage.getItem('molastria-dft')).seen.length, JSON.parse(localStorage.getItem('molastria-md')).seen]), [7, ['basics']]);
  await go(p, '/dft/index.html');
  await p.waitForFunction(() => document.querySelectorAll('.chm-ch.is-seen').length === 7);
  await p.evaluate(() => { for (const k of ['molastria-dft', 'molastria-md', 'molastria-read']) localStorage.removeItem(k); });
  await finish(p);
});

check('reading record: a chapter read in the interactive reader goes into the one record for the cloud, and a chapter read on another device is ticked when its section opens', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  await go(p, '/dft/index.html#c-hk'); await p.waitForSelector('.chm-topic');
  await p.waitForFunction(() => JSON.parse(localStorage.getItem('molastria-read') || '{}').s?.dft?.open?.hk > 0);
  await p.click('#chm-next'); await p.waitForFunction(() => { const r = JSON.parse(localStorage.getItem('molastria-read')).s.dft; return r.done.includes('hk') && r.open.ks > 0 && Object.keys(r.open).length === 1; });
  // cloud sync has brought a newer record: tensor networks and a hall read elsewhere
  await p.evaluate(() => { const r = JSON.parse(localStorage.getItem('molastria-read')); r.s.tensor = { done: ['strong', 'mps'], open: { mps: Date.now() } }; r.s['chemistry/organic'] = { done: ['stereo'], open: { stereo: Date.now() } }; localStorage.setItem('molastria-read', JSON.stringify(r)); });
  for (const [path, n, next] of [['/tensor/index.html', 2, /接着读[\s\S]*04/], ['/chemistry/organic/index.html', 1, /接着读[\s\S]*03/]]) {
    await go(p, path); await p.waitForFunction((k) => document.querySelectorAll('.chm-ch.is-seen').length === k, n);
    assert.match(await text(p, '.rd-start'), next, `${path}: go on after the chapter opened last, wherever that was`);
  }
  assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-tensor')).seen), ['strong', 'mps']);
  await p.evaluate(() => { for (const k of ['molastria-dft', 'molastria-tensor', 'molastria-chem', 'molastria-read']) localStorage.removeItem(k); });
  await finish(p);
});

const BUILT = existsSync(join(ROOT, 'public/read/read.css')), built = BUILT ? check : () => {};

built('chapter pages: Chinese and English addresses follow the visitor’s language, every way in; the end of the page counts the chapter', async () => {
  const at = (p) => p.evaluate(() => location.pathname.split('/').slice(-2).join('/') + location.hash), lang = (p) => p.evaluate(() => [document.documentElement.lang, localStorage.getItem('chemhub-lang')]);
  const p = await open({ reducedMotion: 'reduce' });
  await go(p, '/read/dft/ks.html');
  assert.deepEqual(await lang(p), ['zh-CN', null]); assert.match(await text(p, 'h1'), /03\s*Kohn–Sham 方程/);
  assert.equal(await p.locator('main h1').count(), 1);
  await p.click('#cr-lang'); await p.waitForURL(/ks\.en\.html/); await p.waitForLoadState('load');
  assert.deepEqual(await lang(p), ['en', 'en']); assert.match(await text(p, 'h1'), /The Kohn–Sham equations/);
  await p.waitForSelector('#cr-lang'); await p.click('#cr-lang'); await p.waitForURL((u) => /ks\.html$/.test(u.pathname)); await p.waitForLoadState('load');
  assert.deepEqual(await lang(p), ['zh-CN', 'zh']);
  // someone who chose English opens a Chinese address: the English page, at the same reference
  await p.evaluate(() => localStorage.setItem('chemhub-lang', 'en'));
  await p.goto(`${SITE}/read/dft/hk.html#ref-hk1964`); await p.waitForURL(/hk\.en\.html/);
  assert.equal(await at(p), 'dft/hk.en.html#ref-hk1964');
  // an English address stays English for someone who reads Chinese elsewhere
  await p.evaluate(() => localStorage.setItem('chemhub-lang', 'zh'));
  await go(p, '/read/dft/ks.en.html'); assert.deepEqual(await lang(p), ['en', 'zh']);
  await finish(p);
  // a newcomer on an English page keeps English in the interactive chapter; reading to the end counts it, and the demo link lands on the demo
  const q = await open({ reducedMotion: 'reduce', locale: 'en-CA' });
  await go(q, '/read/dft/ks.en.html');
  assert.equal(await q.evaluate(() => JSON.parse(localStorage.getItem('molastria-dft')).seen.length), 0, 'opened, not yet read');
  await q.evaluate(() => document.getElementById('ct-end').scrollIntoView());
  await q.waitForFunction(() => JSON.parse(localStorage.getItem('molastria-dft')).seen.includes('ks'));
  assert.equal(await q.evaluate(() => Object.values(JSON.parse(localStorage.getItem('molastria-me')).days)[0].k.read), 1, 'and shows in My Learning');
  await q.click('.ct-demo a'); await q.waitForSelector('#demo-scf');
  await q.waitForFunction(() => { const t = document.getElementById('demo-scf').getBoundingClientRect().top; return t > 0 && t < 400; });
  assert.equal(await q.evaluate(() => document.documentElement.lang), 'en');
  await finish(q);
});

built('chapter pages: no sideways scrolling, no script errors, readable text on a phone, in light and dark', async () => {
  for (const [path, options] of [['/read/protein-design/wet.html', { viewport: { width: 320, height: 740 }, isMobile: true, hasTouch: true }], ['/read/em/solvation.en.html', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' }], ['/read/chemistry/structural/crystals.html', { viewport: { width: 768, height: 1024 } }], ['/read/group-theory/bands.en.html', { colorScheme: 'dark' }]]) {
    const p = await open(options);
    await go(p, path);
    const seen = await p.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, small: [...document.querySelectorAll('main p, main li, main a')].filter((e) => e.innerText.trim() && parseFloat(getComputedStyle(e).fontSize) < 13).length, lead: parseFloat(getComputedStyle(document.querySelector('.ct-prose p')).fontSize), tall: [...document.querySelectorAll('.ct-btn')].every((b) => b.getBoundingClientRect().height >= 44) }));
    assert.ok(seen.over <= 0, `${path} scrolls sideways by ${seen.over}`); assert.equal(seen.small, 0, path); assert.ok(seen.lead >= 16 && seen.tall, path);
    await finish(p);
  }
});

built('teaching sections: title, introduction and chapters are there before the scripts, and the finished page puts them at the same place, once', async () => {
  const spots = () => { const top = (s) => { const e = [...document.querySelectorAll(s)].find((x) => x.checkVisibility()); return e ? Math.round(e.getBoundingClientRect().top + scrollY) : null; }; return [top('main h1'), top('.rd-start'), top('main .lead')]; };
  for (const [dir, options] of [['dft', { viewport: { width: 390, height: 844 } }], ['world-models', {}], ['neural-wavefunctions', { locale: 'en-CA' }], ['chirality', { viewport: { width: 390, height: 844 } }], ['chemistry/organic', { viewport: { width: 390, height: 844 } }]]) {
    // without scripts
    const off = await open({ ...options, javaScriptEnabled: false });
    await off.goto(`${SITE}/${dir}/`);
    const plain = await off.innerText('main'), cards = off.locator('.chm-ch:visible');
    assert.ok(plain.length > 900, `${dir}: ${plain.length} characters`); assert.equal(await off.locator('main h1:visible').count(), 1);
    const n = await cards.count(), first = await cards.first().getAttribute('href');
    assert.ok(n >= 6); assert.match(first, /read\/.+\.html$/);
    await cards.first().click(); assert.ok((await off.innerText('main article')).length > 600, 'the chapter opens as text');
    await off.context().close();
    // with scripts, the content arriving late
    const p = await open({ ...options, reducedMotion: 'reduce', init: () => { window.shift = 0; new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.shift += e.value; })).observe({ type: 'layout-shift', buffered: true }); } });
    await p.context().route(/\/[a-z]+-(zh|en)\.js$|\/chem\.js$/, async (r) => { if (!/i18n/.test(r.request().url())) await new Promise((x) => setTimeout(x, 1600)); await r.continue(); });
    await p.goto(`${SITE}/${dir}/`, { waitUntil: 'commit' }); await p.waitForSelector('main .lead:visible');
    const [before, drawn] = await p.evaluate(`[(${spots})(), document.querySelectorAll('.chm-topic').length]`);
    assert.equal(drawn, 0, `${dir}: measured before the reader arrives`);
    await p.waitForSelector('.chm-topic'); await p.waitForTimeout(500);
    const after = await p.evaluate(spots);
    assert.ok(before.every((y, i) => y !== null && Math.abs(y - after[i]) <= 30), `${dir}: ${before} → ${after}`);
    assert.equal(await p.locator('main h1:visible').count(), 1); assert.equal(await p.locator('.rd-start:visible').count(), 1); assert.equal(await p.locator('.rd-labels:visible').count(), 1);
    assert.equal(await p.locator('.chm-ch:visible').count(), n, 'every chapter once');
    assert.match(await p.locator('.chm-ch:visible').first().getAttribute('href'), /^#c-/);
    assert.ok(await p.evaluate(() => window.shift) < 0.02, `${dir}: layout shift ${await p.evaluate(() => window.shift)}`);
    await finish(p);
  }
});
// ── end of chapters as pages ──

// ── glossary ──
check('glossary: a term is found by name, abbreviation and pinyin; a dotted word in a chapter opens its card by click and by keyboard and can be switched off; both languages', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  await go(p, '/glossary/index.html');
  await p.waitForFunction(() => window.MOLASTRIA_GLOSSARY_READY);
  for (const q of ['自洽场', 'SCF', 'ziqiachang']) {
    await p.fill('#gy-q', q);
    await p.waitForFunction(() => document.querySelector('#gy-list .gy-t')?.id === 't-scf');
  }
  const word = p.locator('.gl-m[data-gl="jacobs-ladder"]');
  const chapter = async (path) => { await go(p, path); await p.evaluate(() => document.querySelector('#chm-panel').scrollIntoView()); await word.waitFor(); };
  await chapter('/dft/index.html#c-ladder');
  await word.click();
  assert.match(await text(p, '#gl-card'), /排成五级/);
  await p.keyboard.press('Escape');
  assert.ok(await p.isHidden('#gl-card'));
  await chapter('/dft/index.html?lang=en#c-ladder');
  await word.focus();
  await p.keyboard.press('Enter');
  assert.match(await text(p, '#gl-card'), /five rungs/);
  assert.doesNotMatch(await text(p, '#gl-card'), HAN);
  await p.click('#gl-card .gl-off');
  assert.equal(await p.locator('.gl-m').count(), 0);
  await p.reload();
  await p.waitForTimeout(1200);
  assert.equal(await p.locator('.gl-m').count(), 0, 'still off after a reload');
  await p.evaluate(() => { localStorage.setItem('chemhub-lang', 'zh'); localStorage.removeItem('molastria-gloss'); });
  await finish(p);
});
// ── end of glossary ──

// ── Model API page ──
const UMA_JOBS = { geom: ['sp', 'opt', 'freq', 'conf', 'scan', 'md', 'rxn', 'ts', 'neb'] };
UMA_JOBS.all = [...UMA_JOBS.geom, 'ipea', 'spin', 'bde', 'pa'];
const UMA_XYZ = '3\nwater\nO 0.000 0.000 0.000\nH 0.000 0.000 0.960\nH 0.930 0.000 -0.240\n';
/** Answers the account service inside the page (page.route), so a check can hold a job "running" as long as it needs.
    state: { online, hold (keep jobs running), gone (404), refuse: [status, message] }; posts, polls are filled in. */
async function fakeUma(p, state = {}) {
  Object.assign(state, { posts: [], polls: 0, jobs: {}, ...state });
  const json = (r, body, status = 200) => r.fulfill({ status, json: body, headers: { 'Access-Control-Allow-Origin': '*' } });
  const models = { ...Object.fromEntries(['uma-s-1p2p1', 'uma-s-1p2', 'allscaip-md-conserving-all-omol'].map((m) => [m, UMA_JOBS.all])), aimnet2: [...UMA_JOBS.geom, 'pa'], 'uma-s-1p1': UMA_JOBS.geom, 'ani-2x': UMA_JOBS.geom, 'mace-mdp': ['polar', 'ir'], 'gfn2-xtb': [...UMA_JOBS.geom, 'spin', 'bde', 'pa'], 'openmm-amber14': ['pmd'] };
  await p.route(`${API}/uma/**`, (r) => {
    const url = new URL(r.request().url()), id = /\/jobs\/([0-9a-f]{16})$/.exec(url.pathname)?.[1];
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    if (url.pathname === '/uma/health') return json(r, state.online === false ? { online: false } : { online: true, gpu: 'Test GPU', models: Object.fromEntries(Object.entries(models).map(([m, jobs]) => [m, { ready: true, jobs, queue: 0, running: false }])) });
    if (url.pathname === '/uma/jobs') {
      const body = JSON.parse(r.request().postData());
      state.posts.push(body);
      if (state.refuse) return json(r, { error: state.refuse[1] }, state.refuse[0]);
      const n = `00000000000000${(0xa0 + state.posts.length).toString(16)}`;
      state.jobs[n] = body;
      return json(r, { id: n, status: 'queued', position: 1 }, 202);
    }
    state.polls++;
    const b = state.jobs[id];
    if (!b || state.gone) return json(r, { error: '没有找到这个任务（完成后保留一小时）' }, 404);
    if (state.hold) return json(r, { id, status: 'running', progress: { done: 1, total: 4 } });
    const base = { model: b.model, job: b.job, smiles: b.smiles ?? null, charge: b.charge ?? 0, spin: b.spin ?? 1, params: b.params || {}, seconds: 1, fake: true, xyz: UMA_XYZ, energy_ev: -2079.62, steps: 7 };
    return json(r, { id, status: 'done', result: b.job === 'freq' ? { ...base, frequencies_cm1: [1595.2, 3657.1, 3756], n_imag: 0, zpe_ev: 0.561, thermo: { temperature_k: 298.15, h_corr_ev: 0.664, s_ev_k: 0.00195, g_corr_ev: 0.083, h_ev: -2078.9, g_ev: -2079.5 } }
      : b.job === 'ipea' ? { ...base, mode: 'both', ip_ev: 12.5, ea_ev: -0.4 } : { ...base, converged: true, fmax_ev_a: 0.012 } });
  });
  return state;
}
const modelsReady = (p, formula, label = '') => p.waitForFunction((f) => new RegExp(f).test(document.getElementById('m-check').textContent), formula, { timeout: 30000 }).catch(async (e) => { throw new Error(`${label || formula}: ${await text(p, '#m-check')} | ${await text(p, '#m-read')} (${e.message.split('\n')[0]})`); });
const canRun = (p) => p.waitForFunction(() => !document.getElementById('m-run').disabled, null, { timeout: 15000 });

check('models page: a reload picks the running job up again without a second submission; results stay on this device', async () => {
  const p = await open(), uma = await fakeUma(p, { hold: true });
  await go(p, '/models/index.html');
  await modelsReady(p, 'C3H3FO3');
  assert.equal(await p.inputValue('#m-job'), 'opt', 'geometry optimisation is what the page starts on');
  await p.fill('#m-smiles', 'CCO');
  await modelsReady(p, 'C2H6O');
  await p.fill('#m-params input[data-k=fmax]', '0.05');
  await canRun(p);
  await p.click('#m-run');
  await p.waitForFunction(() => /进度 1\/4/.test(document.getElementById('m-progress').textContent));
  await p.reload();
  await p.waitForFunction(() => /接着等上次交的“几何优化”，没有重新提交/.test(document.getElementById('m-progress').textContent) && /进度 1\/4/.test(document.getElementById('m-progress').textContent), null, { timeout: 15000 });
  assert.equal(uma.posts.length, 1, 'one submission, before the reload');
  await modelsReady(p, 'C2H6O', 'the form as it was left');
  assert.deepEqual([await p.inputValue('#m-smiles'), await p.inputValue('#m-job'), await p.inputValue('#m-params input[data-k=fmax]')], ['CCO', 'opt', '0.05']);
  uma.hold = false;
  await p.waitForSelector('#m-result .md-res', { timeout: 40000 });
  assert.equal(uma.posts.length, 1, 'still one submission');
  assert.match(await text(p, '#m-done'), /上次交的任务算完了/);
  assert.match(await text(p, '#m-recent-n'), /最近的结果（1）/);
  assert.deepEqual(await p.evaluate(() => [sessionStorage.getItem('molastria-models-run'), localStorage.getItem('molastria-models-job')]), [null, null], 'nothing left pending');
  // a click elsewhere and Back: the result is still there
  await go(p, '/scimodels/index.html');
  await p.goBack();
  await p.waitForSelector('#m-result .md-res', { timeout: 20000 });
  assert.match(await text(p, '#m-recent-list'), /CCO.*几何优化.*UMA-S 1\.2\.1/s);
  await p.click('#m-recent-list button');
  assert.match(await text(p, '#m-result'), /留在这台设备上的结果/);
  await p.click('#m-recent-clear'); // the confirm box is accepted by open()
  assert.equal(await p.isHidden('#m-recent'), true);
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-models-recent')), null);
  assert.equal(uma.posts.length, 1);
  // a slow connection: what is typed before the script arrives stays, the saved form (CCO) does not overwrite it
  await p.context().route(/\/models\/models\.js/, async (r) => { await new Promise((k) => setTimeout(k, 1500)); await r.continue().catch(() => { /* page closed */ }); });
  await p.goto(`${SITE}/models/index.html`, { waitUntil: 'commit' });
  await p.waitForSelector('#m-smiles');
  await p.fill('#m-smiles', '苯酚');
  await p.waitForFunction(() => /C6H6O/.test(document.getElementById('m-check').textContent), null, { timeout: 20000 });
  assert.equal(await p.inputValue('#m-smiles'), '苯酚');
  await finish(p);
});

check('models page: a job outlives its tab, an expired one says so, a lost connection can be resumed', async () => {
  const p = await open(), uma = await fakeUma(p, { hold: true });
  await go(p, '/models/index.html');
  await modelsReady(p, 'C3H3FO3');
  await canRun(p);
  await p.click('#m-run');
  await p.waitForFunction(() => /进度 1\/4/.test(document.getElementById('m-progress').textContent));
  const q = await p.context().newPage(); // the tab is closed, the page opened again
  q.errors = [];
  q.on('pageerror', (e) => q.errors.push(e.message));
  const uma2 = await fakeUma(q, { jobs: uma.jobs });
  await p.close();
  await go(q, '/models/index.html');
  await q.waitForSelector('#m-result .md-res', { timeout: 60000 });
  assert.equal(uma2.posts.length, 0, 'the new tab submits nothing');
  // the computer keeps a finished job for an hour
  uma2.hold = true;
  await canRun(q);
  await q.click('#m-run');
  await q.waitForFunction(() => /进度 1\/4/.test(document.getElementById('m-progress').textContent));
  uma2.gone = true;
  await q.reload();
  await q.waitForSelector('#m-result .md-err', { timeout: 30000 });
  assert.match(await text(q, '#m-result .md-err'), /结果只保留一小时/);
  assert.equal(uma2.posts.length, 1);
  await finish(q);
});

check('models page: ?smiles= and a structure handed over by another page fill the form', async () => {
  let p = await open();
  await fakeUma(p);
  await go(p, '/models/index.html?smiles=CCO&job=freq#charged');
  await modelsReady(p, 'C2H6O');
  assert.deepEqual([await p.inputValue('#m-smiles'), await p.inputValue('#m-job'), await p.inputValue('#m-model')], ['CCO', 'freq', 'uma-s-1p2p1']);
  assert.equal(await p.evaluate(() => location.search), '', 'read once, so a later reload opens the edited form');
  await finish(p);
  // methanol is CO, which typed as a name means carbon monoxide: what an address or the drawing tool brings is a SMILES
  p = await open();
  await fakeUma(p);
  await go(p, '/models/index.html?smiles=CO#charged');
  await modelsReady(p, 'CH4O', '?smiles=CO is methanol');
  await p.fill('#m-smiles', 'CCO');
  await modelsReady(p, 'C2H6O');
  await p.evaluate(() => { const e = document.getElementById('m-smiles'); e.value = e.dataset.smiles = 'CO'; e.dispatchEvent(new Event('input', { bubbles: true })); }); // what viewer/sketch.js does
  await modelsReady(p, 'CH4O', 'a drawn methanol');
  await p.reload();
  await modelsReady(p, 'CH4O', 'and still after a reload');
  await finish(p);
  const NH4 = '5\nammonium\nN 0.000 0.000 0.000\nH 0.590 0.590 0.590\nH -0.590 -0.590 0.590\nH 0.590 -0.590 -0.590\nH -0.590 0.590 -0.590\n';
  const item = (at) => `try { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('molastria-models-import', JSON.stringify({ xyz: ${JSON.stringify(NH4)}, charge: 1, mult: 1, name: 'ammonium', smiles: '[NH4+]', from: 'workbench', at: ${at} })); sessionStorage.setItem('seeded', '1'); } } catch {}`;
  p = await open({ init: { content: item('Date.now()') } });
  const uma = await fakeUma(p);
  await go(p, '/models/index.html');
  await modelsReady(p, 'XYZ · 5 个原子 · H4N');
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-models-import')), null, 'read once');
  assert.deepEqual([await p.inputValue('#m-charge'), await p.inputValue('#m-spin'), await p.inputValue('#m-smiles'), await p.inputValue('#m-job')], ['1', '1', '[NH4+]', 'opt']);
  await canRun(p);
  await p.click('#m-run');
  await p.waitForSelector('#m-result .md-res', { timeout: 20000 });
  assert.deepEqual([uma.posts[0].xyz, uma.posts[0].charge, uma.posts[0].spin, uma.posts[0].smiles], [NH4, 1, 1, undefined], 'exactly these coordinates, this charge and spin');
  assert.match(await text(p, '#m-recent-list'), /ammonium/);
  await finish(p);
  p = await open({ init: { content: item('Date.now() - 11 * 60000') } });
  await fakeUma(p);
  await go(p, '/models/index.html');
  await modelsReady(p, 'C3H3FO3', 'an item older than ten minutes is ignored');
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-models-import')), null, 'and deleted');
  await finish(p);
});

check('models page: "what do you want to know?" sets the window and the calculation; the molecule box is on the first screen', async () => {
  for (const [viewport, lang] of [[{ width: 1440, height: 900 }, 'zh'], [{ width: 1440, height: 900 }, 'en'], [{ width: 390, height: 844 }, 'zh'], [{ width: 390, height: 844 }, 'en']]) {
    const p = await open({ viewport, ...(viewport.width < 500 ? { isMobile: true, hasTouch: true } : {}) });
    await fakeUma(p);
    await go(p, `/models/index.html?lang=${lang}`);
    await modelsReady(p, 'C3H3FO3');
    const at = await p.evaluate(() => ['#m-goals button', '#m-smiles'].map((s) => document.querySelector(s).getBoundingClientRect().bottom));
    assert.ok(at.every((y) => y > 0 && y <= viewport.height), `${lang} ${viewport.width}: first chip and molecule box end at ${at.map(Math.round)}`);
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `${lang} ${viewport.width}: no sideways scroll`);
    await finish(p);
  }
  const p = await open();
  await fakeUma(p);
  await go(p, '/models/index.html');
  await modelsReady(p, 'C3H3FO3');
  assert.match(await text(p, '.md-disclaim'), /不是 DFT 计算/);
  assert.equal(await p.isVisible('.md-disclaim'), true);
  const shown = await p.$$eval('#m-tabs [data-win]', (bs) => bs.filter((b) => !b.hidden).length);
  assert.match(await text(p, '#m-win-n'), new RegExp(`分成 ${shown} 个窗口`), 'the windows that are really shown');
  const state = () => p.evaluate(() => [document.querySelector('#m-tabs [aria-selected=true]').dataset.win, document.getElementById('m-job').value, document.getElementById('m-model').value, document.querySelector('#m-goals [aria-pressed=true]')?.dataset.job]);
  await p.click('#m-goals [data-job=ir]');
  assert.deepEqual(await state(), ['props', 'ir', 'mace-mdp', 'ir']);
  await p.click('#m-goals [data-job=opt]');
  assert.deepEqual(await state(), ['charged', 'opt', 'uma-s-1p2p1', 'opt']);
  await p.click('#m-goals [data-job=ipea]');
  assert.deepEqual(await state(), ['charged', 'ipea', 'uma-s-1p2', 'ipea'], 'the model whose ionisation energies were checked against experiment');
  await p.click('#m-goals [data-job=freq]');
  assert.deepEqual(await state(), ['charged', 'freq', 'uma-s-1p2p1', 'freq']);
  await p.click('#m-goals [data-job=pmd]');
  assert.deepEqual(await state(), ['protein', 'pmd', 'openmm-amber14', 'pmd']);
  assert.equal(await p.isVisible('#m-struct'), false);
  // a class of models picked by hand stays, as long as it can do the calculation
  await p.click('#m-tabs [data-win=xtb]');
  await p.click('#m-goals [data-job=conf]');
  assert.deepEqual(await state(), ['xtb', 'conf', 'gfn2-xtb', 'conf']);
  await p.click('#m-tabs [data-win=charged]');
  await p.click('#m-cards [data-use=aimnet2]');
  assert.equal(await p.inputValue('#m-model'), 'aimnet2');
  // an address opens a window and a calculation too: from another page, and from a link on this page
  await p.evaluate(() => { location.hash = '#xtb'; });
  await p.waitForFunction(() => document.querySelector('#m-tabs [data-win=xtb]').getAttribute('aria-selected') === 'true');
  await finish(p);
  for (const kept of ['', 'aimnet2']) { // the molecule page links here; the second visitor's usual model has no ionisation energies
    const q = await open({ init: { content: kept ? `try { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('molastria-models-form', JSON.stringify({ v: 1, win: 'charged', model: { charged: '${kept}' }, job: { charged: 'opt' }, values: {}, mode: 'smiles', smiles: 'CCO', charge: 0, spin: 1 })); } } catch {}` : '' } });
    await fakeUma(q);
    await go(q, '/models/index.html?smiles=O&job=ipea#charged');
    await modelsReady(q, 'H2O');
    await canRun(q);
    const now = () => q.evaluate(() => [document.getElementById('m-job').value, document.getElementById('m-model').value]);
    assert.deepEqual(await now(), ['ipea', 'uma-s-1p2'], 'the same model as the button: 1.2.1 gives water half its ionisation energy');
    await q.click('#m-goals [data-job=freq]');
    assert.deepEqual(await now(), ['freq', kept || 'uma-s-1p2p1'], 'and their own model again for the next calculation');
    await finish(q);
  }
});

check('models page: a finished run brings its result into view, unless the visitor scrolled away', async () => {
  const p = await open({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }), uma = await fakeUma(p, { hold: true });
  await go(p, '/models/index.html');
  await modelsReady(p, 'C3H3FO3');
  await canRun(p);
  const inView = () => p.evaluate(() => { const b = document.querySelector('#m-result .md-res').getBoundingClientRect(); return b.top >= 0 && b.top < innerHeight; });
  await p.click('#m-run');
  await p.waitForFunction(() => /进度/.test(document.getElementById('m-progress').textContent));
  uma.hold = false;
  await p.waitForSelector('#m-result .md-res', { timeout: 20000 });
  await p.waitForFunction(() => !document.getElementById('m-done').hidden);
  assert.equal(await inView(), true, 'the card is on the screen');
  assert.match(await text(p, '#m-done'), /算完了/);
  uma.hold = true;
  await p.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  await p.click('#m-run');
  await p.waitForFunction(() => /进度/.test(document.getElementById('m-progress').textContent));
  await p.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  const y = await p.evaluate(() => scrollY);
  uma.hold = false;
  await p.waitForFunction(() => !document.getElementById('m-done').hidden, null, { timeout: 20000 });
  assert.ok(await p.evaluate((was) => scrollY >= was - 5, y), 'someone reading further down is left alone');
  await p.click('#m-done [data-go=m-result]');
  assert.equal(await inView(), true, 'the button goes there');
  await finish(p);
});

check('models page: a result goes to the Workbench, or on to frequencies and IR from its optimised coordinates', async () => {
  const p = await open(), uma = await fakeUma(p);
  await go(p, '/models/index.html');
  await modelsReady(p, 'C3H3FO3');
  await p.fill('#m-smiles', 'O');
  await modelsReady(p, 'H2O');
  await canRun(p);
  await p.click('#m-run');
  await p.waitForSelector('#m-result [data-act=next]', { timeout: 20000 });
  await p.waitForFunction(() => !document.getElementById('m-run').disabled);
  await p.click('#m-result [data-act=next][data-job=freq]');
  assert.deepEqual([await p.inputValue('#m-job'), await p.inputValue('#m-model'), await text(p, '#m-run')], ['freq', 'uma-s-1p2p1', '运行 · 消耗 3 次'], 'the form is filled in, nothing is sent yet');
  assert.equal(uma.posts.length, 1);
  await p.click('#m-run');
  await p.waitForFunction(() => /振动频率/.test(document.getElementById('m-result').textContent), null, { timeout: 20000 });
  assert.deepEqual([uma.posts[1].xyz, uma.posts[1].job, uma.posts[1].charge, uma.posts[1].spin], [UMA_XYZ, 'freq', 0, 1]);
  await p.click('#m-result [data-act=next][data-job=ir]');
  assert.deepEqual([await p.getAttribute('#m-tabs [data-win=props]', 'aria-selected'), await p.inputValue('#m-job'), await p.inputValue('#m-xyz')], ['true', 'ir', UMA_XYZ]);
  await p.click('#m-result [data-act=wb]');
  await p.waitForURL(/\/workbench\/index\.html/);
  const item = await p.evaluate(() => JSON.parse(localStorage.getItem('molastria-workbench-import')));
  if (item) assert.deepEqual([item.xyz, item.charge, item.mult, item.smiles, item.from, Date.now() - item.at < 60000], [UMA_XYZ, 0, 1, 'O', 'models', true]); // null once the Workbench reads it
  await finish(p);
});

check('models page: offline says so in one line and gives three ways on with the same molecule, and a stored real example', async () => {
  let p = await open({ viewport: { width: 1440, height: 900 } });
  await fakeUma(p, { online: false });
  await go(p, '/models/index.html?lang=en&smiles=O');
  await modelsReady(p, 'H2O');
  await p.waitForSelector('#m-ways:not([hidden])');
  assert.equal(await p.isDisabled('#m-run'), true);
  assert.equal(await p.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector('#m-status .chip')); return new Set([...r.getClientRects()].map((b) => Math.round(b.top))).size; }), 1, 'one line');
  assert.equal(await p.locator('#m-ways [data-way]:not([disabled])').count(), 3);
  await finish(p);
  p = await open();
  await fakeUma(p, { online: false });
  await go(p, '/models/index.html');
  await modelsReady(p, 'C3H3FO3');
  await p.waitForSelector('#m-ways:not([hidden])');
  await p.click('#m-example');
  const card = await text(p, '#m-result');
  assert.match(card, /算完的例子 · GFN2-xTB · 几何优化/);
  assert.match(card, /存好的真实结果，不是刚算的：MolAstria 在 2026-11-23 用 GFN2-xTB（tblite 0\.8\.0）算的/);
  assert.match(card, /-542\.9798 eV/);
  assert.doesNotMatch(card, /测试数据/);
  await p.fill('#m-smiles', 'c1ccccc1Br');
  await modelsReady(p, 'C6H5Br');
  assert.equal(await p.isDisabled('#m-ways [data-way=qchem]'), true, 'the calculator in the browser stops at argon');
  assert.match(await text(p, '#m-way-size'), /不认识 Br/);
  await p.fill('#m-smiles', 'O');
  await modelsReady(p, 'H2O');
  await p.click('#m-ways [data-way=workbench]');
  await p.waitForURL(/\/workbench\/index\.html\?smiles=O/);
  await p.goBack();
  await p.waitForSelector('#m-ways:not([hidden])');
  await modelsReady(p, 'H2O', 'the form is still there after Back');
  await p.click('#m-ways [data-way=qchem]'); // builds 3D coordinates first
  await p.waitForURL(/\/qchem\/index\.html#lab/, { timeout: 60000 });
  await p.waitForFunction(() => /^O /.test(document.getElementById('qchem-frame').contentDocument?.getElementById('xyz')?.value || ''), null, { timeout: 30000 });
  const lab = await p.evaluate(() => { const d = document.getElementById('qchem-frame').contentDocument; return { rows: d.getElementById('xyz').value.trim().split('\n').length, q: d.getElementById('charge').value, m: d.getElementById('mult').value, left: localStorage.getItem('molastria-qchem-import') }; });
  assert.deepEqual(lab, { rows: 3, q: '0', m: '1', left: null });
  await finish(p);
});

check('models page: RDKit (2 MB) is downloaded only once the molecule box is used; until then the example shows its stored formula and drawing', async () => {
  const watch = async () => { const p = await open(); await fakeUma(p); p.asked = []; p.on('request', (r) => { if (/RDKit_minimal\.(js|wasm)/.test(r.url())) p.asked.push(r.url()); }); return p; };
  const scroll = async (p, end) => { await p.evaluate((down) => scrollTo({ top: down ? document.documentElement.scrollHeight : 0, behavior: 'instant' }), end); await p.waitForTimeout(400); };
  // someone who only reads: nothing is downloaded, and the example is complete
  let p = await watch(), release;
  const held = new Promise((r) => { release = r; }); // the download takes as long as this check needs
  await p.route('**/RDKit_minimal.wasm', async (r) => { await held; await r.fallback(); });
  await go(p, '/models/index.html');
  await modelsReady(p, 'C3H3FO3 · 7 个重原子 · 54 个电子');
  assert.equal(await p.locator('#m-art svg').count(), 1, 'its drawing');
  await canRun(p);
  await scroll(p, true);
  await p.waitForTimeout(1500);
  assert.deepEqual(p.asked, [], 'nothing on arrival, and nothing for reading on');
  // the box is used: a changed molecule waits for the real check, as before
  await p.focus('#m-smiles');
  await p.waitForFunction(() => [...document.scripts].some((s) => /RDKit_minimal\.js/.test(s.src)));
  await p.fill('#m-smiles', 'CCO');
  await p.waitForFunction(() => /正在载入 RDKit/.test(document.getElementById('m-check').textContent));
  assert.equal(await p.isDisabled('#m-run'), true, 'not before RDKit has seen it');
  // a number being typed while the download ends stays in its box (the form was rebuilt under the visitor's hands)
  await p.click('#m-params input[data-k=fmax]', { clickCount: 3 }); await p.keyboard.type('0');
  release();
  await modelsReady(p, 'C2H6O');
  await p.keyboard.type('.05');
  assert.equal(await p.inputValue('#m-params input[data-k=fmax]'), '0.05');
  await canRun(p);
  await p.fill('#m-smiles', 'c1ccccc');
  await p.waitForFunction(() => /这个 SMILES 读不出来/.test(document.getElementById('m-read').textContent), null, { timeout: 15000 });
  assert.equal(await p.isDisabled('#m-run'), true);
  await finish(p);
  // someone who read on and comes back to the form; a charge set before RDKit is there stays
  p = await watch();
  await go(p, '/models/index.html');
  await modelsReady(p, 'C3H3FO3');
  await p.fill('#m-charge', '-1');
  await scroll(p, true);
  assert.deepEqual(p.asked, []);
  await scroll(p, false);
  await p.waitForFunction(() => !!window.RDKitModule, null, { timeout: 15000 });
  await p.selectOption('#m-job', 'bde'); // bonds are picked by atom number
  await p.waitForFunction(() => document.querySelector('#m-params select[data-k=bond]')?.value === '4-5', null, { timeout: 15000 });
  assert.deepEqual([await p.inputValue('#m-charge'), await p.inputValue('#m-spin')], ['-1', '2']);
  await finish(p);
});

check('models page: the molecule box takes a name in Chinese or English, a CAS number or a SMILES', async () => {
  const p = await open(), uma = await fakeUma(p);
  await go(p, '/models/index.html');
  await modelsReady(p, 'C3H3FO3');
  assert.equal(await p.evaluate(() => !!window.MolAstriaMolecule || !!window.MolAstriaSmiles3D), false, 'the name reader is loaded only when a name is typed');
  for (const name of ['阿司匹林', 'aspirin', '50-78-2']) {
    await p.fill('#m-smiles', 'O');
    await modelsReady(p, 'H2O');
    await p.fill('#m-smiles', name);
    assert.equal(await p.isDisabled('#m-run'), true, 'nothing can be sent before the new text has been read');
    await modelsReady(p, 'C9H8O4', name);
    assert.match(await text(p, '#m-read'), /阿司匹林 → CC\(=O\)Oc1ccccc1C\(=O\)O/, name);
  }
  await canRun(p);
  await p.click('#m-run');
  await p.waitForSelector('#m-result .md-res', { timeout: 20000 });
  assert.equal(uma.posts[0].smiles, 'CC(=O)Oc1ccccc1C(=O)O', 'the SMILES is sent, not the name');
  assert.match(await text(p, '#m-recent-list'), /阿司匹林/);
  await p.fill('#m-smiles', 'CC(=O)Oc1ccccc1C(=O');
  await p.waitForFunction(() => /这个 SMILES 读不出来：.*“\(”/.test(document.getElementById('m-read').textContent), null, { timeout: 15000 });
  assert.equal(await p.isDisabled('#m-run'), true);
  await p.fill('#m-smiles', '50-78-3');
  await p.waitForFunction(() => /应该是 2/.test(document.getElementById('m-read').textContent), null, { timeout: 15000 });
  await p.fill('#m-smiles', 'aspirni');
  await p.waitForSelector('#m-read [data-pick]', { timeout: 15000 });
  await p.click('#m-read [data-pick="0"]');
  await modelsReady(p, 'C9H8O4', 'picking a suggestion');
  // CO is carbon monoxide, and also the SMILES of methanol: the page says which one it took and offers the other
  await p.fill('#m-smiles', 'CO');
  await p.waitForFunction(() => /一氧化碳 → /.test(document.getElementById('m-read').textContent), null, { timeout: 15000 });
  await p.click('#m-read [data-as]');
  await modelsReady(p, 'CH4O', 'read as SMILES');
  await finish(p);
});
// ── end of Model API page ──

// ── web search, site search, AI answers, Paper Studio ──
check('web search: a molecule is the first result, by name, CAS number or SMILES, and opens on this site; a pasted SMILES asks PubChem only; DFT and HF stay methods', async () => {
  const ASPIRIN = 'CC(=O)Oc1ccccc1C(=O)O', asked = [];
  // PubChem's real answers for these words: it has a compound for DFT too, which must not become the first result.
  const compounds = { aspirin: [2244, 'Aspirin', 'C9H8O4', 'CC(=O)OC1=CC=CC=C1C(=O)O'], remdesivir: [121304016, 'Remdesivir', 'C27H35N6O8P', 'CCC(CC)COC(=O)[C@H](C)N'], dft: [2392, 'Diphenylthiourea', 'C13H12N2S', 'C1=CC=C(C=C1)NC(=S)NC2=CC=CC=C2'] };
  const home = async (options) => {
    const p = await open(options);
    p.on('request', (r) => { if (/openalex|crossref|wikipedia|github\.com\/search|pubchem\.ncbi/.test(r.url())) asked.push(r.url()); });
    await p.context().route(/^https:\/\/pubchem\.ncbi\.nlm\.nih\.gov\/rest/, (route) => {
      const u = new URL(route.request().url()), name = decodeURIComponent((u.pathname.match(/\/name\/([^/]+)\//) || [])[1] || '').toLowerCase();
      const hit = compounds[u.searchParams.get('smiles') === ASPIRIN || name === '50-78-2' ? 'aspirin' : name];
      const body = hit ? { PropertyTable: { Properties: [{ CID: hit[0], Title: hit[1], MolecularFormula: hit[2], MolecularWeight: '1.0', IUPACName: 'x', SMILES: hit[3] }] } } : { Fault: { Code: 'PUGREST.NotFound' } };
      return route.fulfill({ status: hit ? 200 : 404, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(body) });
    });
    await go(p, '/index.html');
    return p;
  };
  /** Types a query, presses Enter and waits until the block shows (or, for ordinary words, that the chapters show). */
  const search = async (p, q, molecule = true) => {
    asked.length = 0;
    await p.fill('#intro-q', q);
    await p.press('#intro-q', 'Enter');
    await p.waitForFunction(([want, typed]) => { const b = document.querySelector('#site-results'); return !b.hidden && !!b.querySelector('.sr-mol') === want && document.querySelector('#search').value === typed; }, [molecule, q], { timeout: 8000 });
    await p.waitForFunction(() => !/正在联网搜索|Searching/.test(document.querySelector('#web-results .wr-status')?.textContent || '正在联网搜索'), null, { timeout: 8000 });
  };
  const links = (p) => p.$$eval('#site-results .sr-mol a', (a) => a.map((x) => new URL(x.href).pathname + new URL(x.href).search));
  const isFirst = (p) => p.$eval('#site-results', (b) => b.firstElementChild.className === 'sr-mol');

  const p = await home();
  await search(p, 'aspirin');
  assert.ok(await isFirst(p), 'the molecule comes before the chapters');
  assert.match(await p.innerText('#site-results .sr-mol'), /阿司匹林[\s\S]*aspirin[\s\S]*打开这个分子/);
  assert.equal(await p.locator('.sr-mol .sr-formula sub').count(), 3, 'C9H8O4 with subscripts');
  assert.deepEqual(await links(p), ['/molecule/index.html?q=aspirin', `/workbench/index.html?smiles=${encodeURIComponent(ASPIRIN)}`]);
  assert.equal(asked.filter((u) => u.includes('pubchem')).length, 1, 'PubChem is asked once, as before');
  assert.equal(await p.getAttribute('#web-results .wr-item:has(.wr-here) .wr-title', 'href'), 'https://pubchem.ncbi.nlm.nih.gov/compound/2244', 'the row keeps its PubChem link');
  assert.equal(await p.getAttribute('#web-results .wr-here', 'href'), 'molecule/index.html?q=aspirin', 'and gains one to this site');
  assert.doesNotMatch(await text(p, '#result-count'), /找到 0 条/);

  await search(p, ASPIRIN);
  assert.equal(asked.length, 1, `only PubChem: ${asked.join(' ')}`);
  assert.equal(new URL(asked[0]).searchParams.get('smiles'), ASPIRIN);
  await p.waitForFunction(() => /Aspirin/.test(document.querySelector('.sr-mol h3').textContent));
  assert.deepEqual(await links(p), [`/molecule/index.html?q=${encodeURIComponent(ASPIRIN)}`, `/workbench/index.html?smiles=${encodeURIComponent(ASPIRIN)}`]);
  assert.match(await text(p, '#web-results .wr-note'), /只问了 PubChem/);
  assert.deepEqual(await p.$$eval('#web-results .wr-links a', (a) => a.map((x) => x.textContent)), ['PubChem']);
  assert.equal(await p.isVisible('#results'), false, 'no list of entries that merely share letters with the SMILES');
  // the same SMILES cut short is not taken apart into “CC” and “C”: no journals and videos that have nothing to do with it
  await p.fill('#intro-q', ASPIRIN.slice(0, -2)); await p.press('#intro-q', 'Enter');
  await p.waitForFunction((t) => document.querySelector('#search').value === t && document.querySelector('#site-results').hidden, ASPIRIN.slice(0, -2), { timeout: 8000 });
  assert.equal(await p.locator('#site-results .sr-card').count(), 0);

  await search(p, '50-78-2');
  assert.match(await text(p, '#site-results .sr-mol h3'), /阿司匹林/);
  assert.equal(asked.length, 1);
  await search(p, 'remdesivir');
  assert.match(await text(p, '#site-results .sr-mol h3'), /Remdesivir/, 'a name only PubChem knows, from the answer the web search already has');
  await search(p, 'DFT', false);
  assert.ok(await p.locator('#site-results .sr-card').count() > 3, 'DFT is density functional theory, whatever PubChem calls DFT');
  await search(p, 'HF');
  assert.equal(await isFirst(p), false, 'Hartree-Fock first, hydrogen fluoride after it');
  await search(p, '过渡态', false);
  // Web search switched off: the molecule is still recognised on this device, and nothing is sent.
  await p.uncheck('#web-results .wr-toggle input');
  await search(p, 'c1ccccc1');
  assert.match(await text(p, '#site-results .sr-mol h3'), /c1ccccc1/);
  await search(p, 'caffeine');
  assert.match(await text(p, '#site-results .sr-mol h3'), /咖啡因/);
  assert.deepEqual(asked, []);
  await p.check('#web-results .wr-toggle input');

  await search(p, '阿司匹林');
  await p.click('#site-results .sr-go');
  await p.waitForURL((u) => u.pathname === '/molecule/index.html' && u.searchParams.get('q') === '阿司匹林');
  await finish(p);

  const e = await home({ viewport: { width: 390, height: 844 }, colorScheme: 'dark', isMobile: true, hasTouch: true });
  await go(e, '/index.html?lang=en');
  await search(e, 'CCO');
  assert.match(await e.innerText('#site-results .sr-mol'), /Molecule[\s\S]*Ethanol[\s\S]*Open this molecule[\s\S]*Open in the Workbench/);
  assert.doesNotMatch(await e.innerText('#site-results .sr-mol'), HAN);
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');
  await finish(e);
});

check('site search: a bare topic word opens with the section, not with a headline about it; a whole question finds its chapters; both languages', async () => {
  const p = await open({ viewport: { width: 390, height: 844 } });
  const ask = async (q) => {
    await p.fill('#intro-q', q);
    await p.press('#intro-q', 'Enter');
    await p.waitForFunction((t) => document.querySelector('#search').value === t && !document.querySelector('#site-results').hidden, q);
    await p.waitForTimeout(250);
    return p.$$eval('#site-results .sr-card', (l) => l.map((a) => [a.dataset.kind, new URL(a.href).pathname.slice(1) + new URL(a.href).hash]));
  };
  await go(p, '/index.html');
  for (const [q, first] of [['DFT', 'dft/index.html'], ['机器学习', 'chem-ml/index.html'], ['力场', 'md/index.html#c-forcefields']]) assert.equal((await ask(q))[0][1], first, q);
  const both = (await ask('激子和极化子有什么不同')).map(([, h]) => h);
  for (const c of ['quasiparticles/index.html#c-excitons', 'quasiparticles/index.html#c-polarons']) assert.ok(both.includes(c), both.join(' '));
  assert.doesNotMatch(await text(p, '#result-count'), /找到 0 条/);
  await go(p, '/index.html?lang=en');
  for (const [q, first] of [['learn DFT', 'dft/index.html'], ['exciton', 'quasiparticles/index.html#c-excitons']]) assert.equal((await ask(q))[0][1], first, q);
  const list = await ask('DFT'), news = list.findIndex(([k]) => k === 'news'), chapter = list.findIndex(([k]) => k === 'chapter');
  assert.ok(chapter > 0 && (news < 0 || news > chapter), JSON.stringify(list));
  assert.doesNotMatch((await p.$$eval('#site-results .sr-card:not([data-kind=video])', (l) => l.map((a) => a.textContent))).join(), HAN); // video titles stay as published
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');
  await finish(p);
});

check('AI assistant: a question about a topic the site explains is answered with links to its chapters; nothing is loaded before the question; without the index the catalogue answers alone', async () => {
  const key = () => localStorage.setItem('chemhub-ai', JSON.stringify({ provider: 'deepseek', remember: true, keys: { deepseek: 'sk-e2e-not-a-key' } }));
  const start = async (path, options) => {
    const p = await open({ reducedMotion: 'reduce', init: key, ...options });
    p.sent = []; p.index = [];
    p.on('request', (r) => { if (/\/search\/site-/.test(r.url())) p.index.push(new URL(r.url()).pathname); });
    await p.context().route('https://api.deepseek.com/**', async (r) => {
      const body = r.request().postDataJSON(), wantsJSON = !!body.response_format;
      p.sent.push(body);
      const content = wantsJSON ? '{"keywords":["过渡态","transition state"]}' : 'Read the chapter first [1], then use a tool [2][6].';
      await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ model: body.model, choices: [{ message: { content } }], usage: { prompt_tokens: 900, completion_tokens: 20 } }) });
    });
    await go(p, path);
    await p.evaluate(() => window.ChemHub.loadAI().then((ai) => ai.openDrawer({ mode: 'catalog' })));
    await p.waitForSelector('.cai-drawer[data-open=true]');
    return p;
  };
  const ask = async (p, q) => {
    const n = await p.locator('.cai-msg.bot').count();
    await p.fill('#cai-input', q);
    await p.press('#cai-input', 'Enter');
    await p.waitForFunction((k) => document.querySelectorAll('.cai-msg.bot').length > k && document.querySelector('.cai-drawer [data-act=stop]').hidden, n, { timeout: 20000 });
  };
  const refs = (p) => p.$$eval('.cai-msg.bot:last-child .cai-refs a', (l) => l.map((a) => [a.querySelector('b').textContent, new URL(a.href).pathname + new URL(a.href).hash, a.querySelector('small').textContent, a.target]));

  const p = await start('/dft/index.html');
  assert.deepEqual(p.index, [], 'opening the panel loads no index');
  await ask(p, '过渡态理论是什么？怎么算反应速率？');
  assert.deepEqual([...new Set(p.index)].sort(), ['/search/site-index-zh.js', '/search/site-search.js']);
  const list = await refs(p);
  assert.deepEqual(list[0], ['1', '/reaction/index.html#c-tst', '本站 · 反应动力学', '_blank']);
  assert.equal(list.length, 3, 'only what the answer cites');
  assert.match(list[2][2], /^(?!本站)/, 'the catalogue is still there');
  assert.equal(await p.getAttribute('.cai-msg.bot:last-child .cai-cite', 'href'), `${SITE}/reaction/index.html#c-tst`, '[1] in the text is the same link');
  assert.match(await text(p, '.cai-msg.bot:last-child .cai-meta'), /检索到本站 \d 处、目录资源 12 条/);
  const prompt = p.sent.at(-1).messages;
  assert.match(prompt[0].content, /来源写着“本站”/, 'the model is told to send the reader there');
  assert.match(prompt.at(-1).content, /\[1\] 过渡态理论和 Eyring 公式\n来源：本站 · 反应动力学/);
  const [chapter] = await Promise.all([p.context().waitForEvent('page'), p.click('.cai-msg.bot:last-child .cai-refs a')]);
  await chapter.waitForFunction(() => /过渡态理论/.test(document.querySelector('.chm-topic h2, .chm-topic h3, #chm-topic-h')?.textContent || ''));
  await chapter.close();
  // Small talk: nothing of the site is offered, and the prompt stays as it was.
  await ask(p, '谢谢');
  assert.doesNotMatch(p.sent.at(-1).messages[0].content, /来源写着“本站”/);
  await finish(p);

  const e = await start('/index.html?lang=en', { viewport: { width: 390, height: 844 }, colorScheme: 'dark' });
  await ask(e, 'What is transition state theory?');
  assert.deepEqual((await refs(e))[0], ['1', '/reaction/index.html#c-tst', 'This site · Reaction Kinetics', '_blank']);
  assert.ok((await e.$$eval('.cai-msg.bot:last-child .cai-refs a', (l) => l.map((a) => a.getBoundingClientRect().height))).every((h) => h >= 24));
  await finish(e);

  const off = await open({ reducedMotion: 'reduce', init: key });
  await off.context().route(/\/search\/site-index/, (r) => r.abort());
  await go(off, '/dft/index.html');
  const got = await off.evaluate(async () => (await (await window.ChemHub.loadAI()).retrieve('过渡态理论', 12, { site: '过渡态理论是什么' })).map((r) => !!r.page));
  assert.deepEqual([got.length, got.some(Boolean)], [12, false], 'no index: twelve catalogue entries, as before');
  await finish(off);
});

check('paper studio without a key: the submission check opens first and says it needs no key, the sample manuscript shows blocking items without any outside request; a key or a started paper opens the writing tab', async () => {
  const outside = [];
  const visit = async (options, path = '/paper/index.html') => {
    const p = await open({ reducedMotion: 'reduce', ...options });
    p.on('request', (r) => { if (!/^(data|blob):|^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(r.url())) outside.push(r.url()); });
    await go(p, path);
    await p.waitForSelector('.po-panel:not([hidden])');
    return p;
  };
  const tab = (p) => p.getAttribute('.po-tab[aria-selected=true]', 'id');
  const p = await visit();
  assert.equal(await tab(p), 'po-t-audit');
  assert.match(await p.innerText('.po-mast'), /不用 key\s*投稿体检、arXiv 打包/);
  assert.match(await p.innerText('#po-t-audit'), /不用 key/);
  assert.equal(await p.locator('.po-way .po-btn').count(), 1, 'one button');
  assert.ok(await p.locator('#po-p-audit').getByRole('button', { name: '拿一份示例稿试试' }).evaluate((b) => b.getBoundingClientRect().bottom < innerHeight), 'the sample is on the first screen');
  await p.click('.po-way .po-btn');
  await p.getByRole('button', { name: '拿一份示例稿试试' }).click();
  await p.waitForSelector('.po-out .po-ck[data-state=fail]');
  assert.ok(await p.locator('.po-out .po-ck[data-state=fail]').count() >= 2);
  assert.match(await p.innerText('.po-out .po-note'), /示例稿是编的/);
  assert.match(await p.locator('.po-out .po-ck').first().innerText(), /^阻塞/, 'what blocks a submission comes first');
  assert.ok(await p.$eval('.po-out', (o) => o.getBoundingClientRect().top < innerHeight / 2), 'the result is on screen');
  assert.deepEqual(outside, [], 'nothing left the browser');
  // One's own paper replaces the sample: its references do not mix in.
  await p.setInputFiles('#po-p-audit input[type=file]', { name: 'mine.tex', mimeType: 'text/plain', buffer: Buffer.from('\\documentclass{article}\\begin{document}Mine \\cite{own}.\\end{document}') });
  await p.waitForFunction(() => /mine\.tex/.test(document.querySelector('#po-p-audit .po-files').textContent));
  await p.locator('#po-p-audit').getByRole('button', { name: '检查', exact: true }).click();
  await p.waitForFunction(() => /own/.test(document.querySelector('.po-out').textContent));
  assert.doesNotMatch(await p.innerText('#po-p-audit'), /编的|nobody2031|refs\.bib/);
  // Something written: the writing tab is what they come back to.
  await p.click('#po-t-write');
  await p.fill('#po-p-write textarea', 'An idea');
  await p.waitForTimeout(900); // the project is saved 0.6 s after the last key
  await go(p, '/paper/index.html');
  await p.waitForSelector('.po-panel:not([hidden])');
  assert.equal(await tab(p), 'po-t-write');
  await finish(p);
  const k = await visit({ init: () => sessionStorage.setItem('molastria-paper-keys', JSON.stringify({ keys: { deepseek: 'sk-e2e-not-a-key' } })) });
  assert.equal(await tab(k), 'po-t-write', 'with a key');
  assert.equal(await k.isVisible('.po-way.po-nokey'), false, 'and nothing about doing without one');
  assert.equal(await k.locator('.po-nokey:visible').count(), 0);
  await finish(k);
  const e = await visit({ viewport: { width: 390, height: 844 }, colorScheme: 'dark' }, '/paper/index.html?lang=en');
  assert.equal(await tab(e), 'po-t-audit');
  assert.match(await e.title(), /^Paper Studio/);
  assert.doesNotMatch(await e.title(), HAN);
  assert.ok(await e.$eval('#po-t-audit', (t) => { const r = t.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }), 'the open tab is in view in the tab strip');
  await e.getByRole('button', { name: 'Try a sample manuscript' }).click();
  await e.waitForSelector('.po-out .po-ck[data-state=fail]');
  assert.doesNotMatch(await e.innerText('.po'), HAN);
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone');
  assert.deepEqual(outside, []);
  // Every control on all five tabs is at least 24 px high (links inside a sentence do not count).
  for (const id of ['write', 'studio', 'audit', 'copilot', 'settings']) {
    await e.click(`#po-t-${id}`);
    const small = await e.$$eval(`.po-bar :is(button,a), #po-p-${id} :is(button,summary,select,textarea,input:not([type=checkbox]))`, (l) => l.map((x) => [x, x.getBoundingClientRect().height]).filter(([, h]) => h && h < 24).map(([x, h]) => `${x.tagName} ${h} ${x.textContent.slice(0, 30)}`));
    assert.deepEqual(small, [], id);
  }
  await finish(e);
});
// ── end of web search, site search, AI answers, Paper Studio ──

// ── Workbench and Code Desk: structures in and out ──
const WB_BOX = '#wb-p-build input[type=text]', WB_SAY = '#wb-p-build .wb-status';
const ETHANOL_XYZ = '9\nethanol\nC -0.888300 0.167000 -0.027300\nC 0.465800 -0.511600 -0.036800\nO 1.431100 0.322900 0.586700\nH -0.848700 1.117500 -0.569500\nH -1.647100 -0.470400 -0.489600\nH -1.196400 0.397800 0.997700\nH 0.792000 -0.722400 -1.059700\nH 0.424600 -1.455900 0.513800\nH 1.467100 1.155000 0.084800\n';
const wbNow = (p) => p.evaluate(() => { const { S, current } = window.MolAstriaWorkbench; return { atoms: current()?.atoms.length, formula: window.MolAstriaMol3D.formula(current().atoms.map((a) => [a.el])), smiles: S.smiles, charge: S.charge, mult: S.mult, name: S.name }; });
/** Waits until the status line of the Structure tab has said its last word, and returns it. */
const wbSaid = async (p) => { await p.waitForFunction((s) => { const t = document.querySelector(s).textContent; return t && !/正在|Building|Asking|Reading/.test(t); }, WB_SAY, { timeout: 30000 }); return text(p, WB_SAY); };
const wbFile = async (p, name, body) => { await p.setInputFiles('#wb-p-build input[type=file]', { name, mimeType: 'text/plain', buffer: Buffer.from(body) }); await p.waitForTimeout(150); return wbSaid(p); };

check('workbench: a molecule by name, CAS number or SMILES, near misses and damaged input explained, nothing wrong passes as success, English', async () => {
  const p = await open({ reducedMotion: 'reduce' }), asked = [];
  await localOCL(p.context());
  p.on('request', (r) => { if (/pubchem|wikidata/.test(r.url())) asked.push(r.url()); });
  await go(p, '/workbench/index.html');
  const build = async (t) => { await p.fill(WB_BOX, t); await p.press(WB_BOX, 'Enter'); return wbSaid(p); };
  assert.match(await build('咖啡因'), /^按名字找到：咖啡因（caffeine），C8H10N4O2。/);
  assert.deepEqual([(await wbNow(p)).atoms, (await wbNow(p)).name], [24, 'caffeine']);
  assert.match(await build('50-78-2'), /^按 CAS 号找到：阿司匹林（aspirin），C9H8O4。/);
  assert.deepEqual(asked, [], 'names on the site’s own list are not looked up anywhere');
  // one character short of aspirin: refused with the place, and the molecule on screen stays
  assert.match(await build('CC(=O)Oc1ccccc1C(=O'), /这个 SMILES 读不出来：第 17 个字符“\(”一直没有配上“\)”/);
  assert.equal(await p.getAttribute(WB_SAY, 'data-bad'), 'true');
  assert.equal((await wbNow(p)).formula, 'C9H8O4');
  // a slip in the name: the nearest one is a button
  assert.match(await build('aspirn'), /没找到“aspirn”[\s\S]*是不是想找：/);
  await p.focus('#wb-p-build .wb-btn:has-text("阿司匹林")'); await p.keyboard.press('Enter');
  assert.match(await wbSaid(p), /^按名字找到：阿司匹林/);
  assert.equal(await p.evaluate(() => document.activeElement.className), 'wb-status', 'the button is gone, the keyboard is not thrown back to the top of the page');
  assert.match(await build('<img src=x onerror=alert(1)>'), /第 1 个字符“<”/);
  assert.match(await build('<img src>'), /没找到“<img src>”|第 1 个字符“<”/);
  assert.equal(await p.locator('#wb-p-build img').count(), 0);
  // CO is carbon monoxide, and one click away from methanol
  assert.match(await build('CO'), /^按分子式找到：一氧化碳/);
  await p.click('#wb-p-build .wb-btn:has-text("改按 SMILES 读 CO")');
  await p.waitForFunction(() => window.MolAstriaWorkbench.S.smiles === 'CO');
  assert.equal((await wbNow(p)).formula, 'CH4O');
  // files: the missing number is named, a wrong count is counted, what cannot be read says what to do instead
  assert.match(await wbFile(p, 'a.xyz', ETHANOL_XYZ), /读成 XYZ：1 帧，9 个原子/);
  assert.match(await wbFile(p, 'a.xyz', ETHANOL_XYZ.replace(' 0.586700', '')), /第 5 行读不懂：“O 1\.431100 0\.322900”/);
  assert.equal((await wbNow(p)).atoms, 9, 'the structure on screen is still the good one');
  assert.doesNotMatch(await p.innerText('#wb-p-build .wb-pre'), /NaN/);
  assert.match(await wbFile(p, 'a.xyz', ETHANOL_XYZ.replace(/^9/, '12')), /第 1 行写着 12 个原子，后面有 9 行坐标/);
  assert.match(await wbFile(p, 'a.mol2', '@<TRIPOS>MOLECULE\nx\n'), /另存为 MOL、SDF 或 XYZ/);
  assert.match(await wbFile(p, 'notes.txt', 'the barrier looks too low\n'), /没认出坐标/);
  assert.match(await wbFile(p, 'list.smi', 'CCO ethanol\nCO methanol\n'), /文件里有 2 个 SMILES，搭了第一个。/);
  assert.deepEqual([(await wbNow(p)).formula, (await wbNow(p)).name], ['C2H6O', 'ethanol']);
  // a file opened while a molecule is still being built stays: the build does not replace it later
  await p.fill(WB_BOX, 'CCCCCCCCO'); await p.press(WB_BOX, 'Enter');
  assert.match(await wbFile(p, 'a.xyz', ETHANOL_XYZ.replace('H 1.467100 1.155000 0.084800', 'F 1.467100 1.155000 0.084800')), /读成 XYZ/);
  await p.waitForTimeout(1500);
  assert.equal((await wbNow(p)).formula, 'C2H5FO');
  await finish(p);
  const e = await open({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await localOCL(e.context());
  await go(e, '/workbench/index.html?lang=en');
  await e.fill(WB_BOX, 'caffeine'); await e.press(WB_BOX, 'Enter');
  assert.match(await wbSaid(e), /^Found by name: caffeine, C8H10N4O2\. Done \(MMFF94s\+ optimised/);
  for (const [name, body, want] of [['a.xyz', ETHANOL_XYZ.replace(' 0.586700', ''), /^Line 5 cannot be read: “O 1\.431100 0\.322900”/], ['a.cif', 'data_x\n_cell_length_a 5\n', /cell parameter _cell_length_b/], ['a.txt', 'InChI=1S/CH4/h1H4\n', /This is an InChI/]]) assert.match(await wbFile(e, name, body), want);
  assert.doesNotMatch(await e.innerText('#wb-p-build'), HAN);
  await finish(e);
});

check('workbench and code desk: a drawn molecule is built as soon as the drawing window is closed', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  await localOCL(p.context());
  await go(p, '/workbench/index.html');
  await p.fill(WB_BOX, 'CO'); // what is typed is drawn first; read as SMILES that is methanol
  await p.click('#wb-p-build .sk-open');
  await p.waitForSelector('.sk-dialog[data-ready=true]', { timeout: 30000 });
  await p.click('.sk-ok');
  await p.waitForFunction(() => window.MolAstriaWorkbench.S.smiles === 'CO', null, { timeout: 30000 });
  assert.match(await wbSaid(p), /^按 SMILES 读：CH4O。/, 'a drawing of methanol is not looked up as carbon monoxide');
  await go(p, '/code/index.html#input');
  await p.fill('#in-smiles', 'CCO');
  await p.click('.cd-smi-row .sk-open');
  await p.waitForSelector('.sk-dialog[data-ready=true]', { timeout: 30000 });
  await p.click('.sk-ok');
  await p.waitForFunction(() => /C2H6O/.test(document.getElementById('in-status').textContent), null, { timeout: 30000 });
  await finish(p);
});

check('workbench: structures come in from other pages once, and go to the Model API with charge, multiplicity and SMILES', async () => {
  const cation = { xyz: '3\nwater\nO 0 0 0.1173\nH 0 0.7572 -0.4692\nH 0 -0.7572 -0.4692\n', charge: 1, mult: 2, name: 'water_cation', smiles: '[OH2+]', from: 'models' };
  const send = (item, age = 0) => ({ init: ([v, ago]) => { try { if (!sessionStorage.getItem('sent')) { sessionStorage.setItem('sent', '1'); localStorage.setItem('molastria-workbench-import', JSON.stringify({ ...v, at: Date.now() - ago })); } } catch { /* storage */ } }, initArg: [item, age], reducedMotion: 'reduce' });
  const p = await open(send(cation));
  await go(p, '/workbench/index.html');
  assert.equal(await text(p, WB_SAY), '这个结构来自模型接口。电荷和多重度照那边填好了。');
  assert.deepEqual(await wbNow(p), { atoms: 3, formula: 'H2O', smiles: '[OH2+]', charge: 1, mult: 2, name: 'water_cation' });
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-workbench-import')), null, 'read once');
  await p.click('#wb-p-build .wb-btn:has-text("在线计算")');
  await p.waitForURL(/\/models\/index\.html#charged/);
  await p.waitForFunction(() => /H2O/.test(document.getElementById('m-check')?.textContent || ''), null, { timeout: 15000 });
  assert.match(await p.inputValue('#m-xyz'), /^3\n[^\n]*\nO +0\.0+ +0\.0+ +0\.1173/);
  assert.equal(await p.evaluate(() => localStorage.getItem('molastria-models-import')), null, 'the Model API page took it');
  await finish(p);
  const old = await open(send(cation, 11 * 60e3));
  await go(old, '/workbench/index.html');
  assert.deepEqual([await text(old, WB_SAY), (await wbNow(old)).formula], ['', 'C9H8O4'], 'older than ten minutes: ignored');
  await finish(old);
  const bad = await open(send({ ...cation, xyz: '3\nw\nO 0 0\nH 0 0 1\nH 0 1 0\n', name: '<img src=x onerror=alert(1)>' }));
  await go(bad, '/workbench/index.html');
  assert.match(await text(bad, WB_SAY), /模型接口送来的结构读不了：第 3 行读不懂/);
  // a crystal goes to the page’s own Materials Lab, a big molecule is told the limit
  await bad.click('#wb-t-crystal'); await bad.click('#wb-p-crystal .wb-btn.primary'); await bad.click('#wb-t-build');
  await bad.click('#wb-p-build .wb-btn:has-text("在线计算")');
  assert.equal(await bad.evaluate(() => document.body.dataset.tab), 'materials');
  await bad.click('#wb-t-build');
  await wbFile(bad, 'big.xyz', `130\nhelium\n${Array.from({ length: 130 }, (_, i) => `He ${i * 3} 0 0`).join('\n')}\n`);
  await bad.click('#wb-p-build .wb-btn:has-text("在线计算")');
  assert.match(await bad.innerText('#wb-p-build'), /在线计算一次最多 120 个原子，这个结构有 130 个/);
  assert.match(bad.url(), /\/workbench\//);
  await finish(bad);
});

check('workbench: when jsDelivr does not answer the page says it is loading, then takes the same files from the second host; with neither it says so and tries again on request', async () => {
  const silent = () => undefined; // never answered
  const p = await open({ reducedMotion: 'reduce' }), second = [];
  const view = (q) => q.evaluate(() => ({ state: document.querySelector('.wb-stage').dataset.state, msg: document.querySelector('.wb-stage-msg').hidden ? '' : document.querySelector('.wb-stage-msg').textContent }));
  await p.context().route(/^https:\/\/cdn\.jsdelivr\.net\//, silent);
  await p.context().route(/^https:\/\/unpkg\.com\//, (r) => { second.push(r.request().url().split('/').pop()); return r.continue(); });
  await p.goto(`${SITE}/workbench/index.html`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.MolAstriaWorkbench?.S.frames.length);
  assert.deepEqual(await view(p), { state: 'loading', msg: '正在载入 3D 查看器……' }, 'never “no structure yet” while 21 atoms are listed');
  await p.fill(WB_BOX, 'CCO'); await p.press(WB_BOX, 'Enter');
  await p.waitForSelector('.wb-stage[data-state=shown]', { timeout: 30000 }); // five seconds of silence, then the download; more on a busy machine
  let said = await wbSaid(p);
  for (let k = 0; k < 2 && /过一会儿再试/.test(said); k++) { await p.press(WB_BOX, 'Enter'); await p.waitForTimeout(200); said = await wbSaid(p); } // a busy test machine can miss the loader’s twelve seconds: do what the message says
  assert.match(said, /^按 SMILES 读：C2H6O/);
  assert.ok(second.includes('3Dmol-min.js') && second.includes('openchemlib.js') && second.includes('resources.json'), second.join(' '));
  await p.context().close(); // its unanswered requests are the point: no finish()
  const q = await open({ reducedMotion: 'reduce' });
  await q.context().route(/^https:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com)\//, silent);
  await q.goto(`${SITE}/workbench/index.html?lang=en`, { waitUntil: 'domcontentloaded' });
  await q.fill(WB_BOX, 'CCO'); await q.press(WB_BOX, 'Enter');
  await q.waitForSelector('.wb-stage[data-state=failed]', { timeout: 25000 }); // after twelve seconds
  assert.match((await view(q)).msg, /^The 3D viewer failed to load/);
  await q.waitForFunction((s) => /OpenChemLib did not load/.test(document.querySelector(s).textContent), WB_SAY, { timeout: 15000 });
  assert.equal((await wbNow(q)).atoms, 21, 'files and inputs still work');
  await q.context().unroute(/^https:\/\/(?:cdn\.jsdelivr\.net|unpkg\.com)\//);
  await q.click('.wb-stage-msg button');
  await q.waitForSelector('.wb-stage[data-state=shown]', { timeout: 20000 });
  await check3DmolControls(q, '.wb-stage');
  assert.deepEqual(q.errors, []);
  await q.context().close();
});

check('workbench on a phone: a swipe that starts on the 3D viewer scrolls the page until the viewer is tapped, a tap outside gives the finger back; the tab bar shows that it scrolls', async () => {
  const p = await open({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await go(p, '/workbench/index.html?lang=en');
  await p.waitForSelector('.wb-stage[data-state=shown]', { timeout: 30000 });
  const cdp = await p.context().newCDPSession(p), stage = p.locator('.wb-stage');
  const centre = async () => { await stage.evaluate((n) => n.scrollIntoView({ block: 'center', behavior: 'instant' })); await p.waitForTimeout(250); const b = await stage.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  const turned = () => p.evaluate(() => JSON.stringify(window.MolAstriaWorkbench.view.viewer.getView()));
  const swipe = async () => {
    const at = await centre(), y = await p.evaluate(() => scrollY), v = await turned();
    await swipeTouch(p, cdp, at.x, at.y, 0, -250);
    return [await p.evaluate(() => scrollY) - y > 150, v !== await turned()];
  };
  assert.deepEqual(await swipe(), [true, false], 'the page scrolls, the molecule stays');
  assert.equal(await p.innerText('.wb-stage .mw-tap'), 'Tap to turn and zoom');
  const at = await centre();
  await p.touchscreen.tap(at.x, at.y);
  await p.waitForSelector('.wb-stage[data-mw-held]');
  assert.deepEqual(await swipe(), [false, true], 'after a tap the same swipe turns the molecule');
  await p.evaluate(() => document.querySelector('.wb-mast h1').scrollIntoView({ block: 'center', behavior: 'instant' })); await p.waitForTimeout(250);
  await p.locator('.wb-mast h1').tap();
  await p.waitForSelector('.wb-stage:not([data-mw-held])');
  assert.deepEqual(await swipe(), [true, false]);
  assert.match(await text(p, '.wb-modehint'), /one finger turns it/);
  // nine tabs on 390 px: an arrow on the side that has more
  const bar = () => p.evaluate(() => [...document.querySelectorAll('.wb-more')].map((b) => !b.hidden));
  assert.deepEqual(await bar(), [false, true]);
  await p.locator('.wb-more[data-side=right]').tap();
  await p.waitForFunction(() => document.querySelector('.wb-tabs').scrollLeft > 100 && !document.querySelector('.wb-more[data-side=left]').hidden);
  await finish(p);
  const d = await open({ viewport: { width: 1280, height: 720 } });
  await go(d, '/workbench/index.html?lang=en');
  assert.ok(await d.evaluate(() => { const b = document.querySelector('.wb-tabs'); return b.scrollWidth <= b.clientWidth; }), 'nine English tabs fit at 1280 px');
  assert.equal(await d.getAttribute('#wb-t-project', 'title'), 'Project & citations');
  await finish(d);
});

check('code desk: names in the SMILES box; a CIF, a drawing or a program output pasted as coordinates is recognised and used; compute online; English', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  await localOCL(p.context());
  await go(p, '/code/index.html#input');
  const embed = async (page, t) => { await page.fill('#in-smiles', t); await page.click('#in-embed'); await page.waitForFunction(() => !document.getElementById('in-embed').disabled, null, { timeout: 60000 }); return text(page, '#in-embed-status'); };
  const paste = async (page, t, sel = '#in-offer button') => { await page.fill('#in-xyz', t); if (sel) await page.waitForSelector(sel); return text(page, '#in-status'); };
  assert.match(await embed(p, '咖啡因'), /^按名字找到：咖啡因（caffeine），C8H10N4O2。/);
  assert.equal(await p.inputValue('#in-name'), 'caffeine');
  assert.match(await embed(p, 'CN(C)(C)C'), /第 2 个原子 N 连了 4 根键，最多 3 根/);
  assert.match(await text(p, '#in-status'), /C8H10N4O2/, 'the good coordinates stay');
  // twenty bad lines give one sentence, not twenty
  const cif = "data_quartz\n_cell_length_a 4.9134\n_cell_length_b 4.9134\n_cell_length_c 5.4052\n_cell_angle_alpha 90\n_cell_angle_beta 90\n_cell_angle_gamma 120\n_symmetry_space_group_name_H-M 'P 32 2 1'\nloop_\n_symmetry_equiv_pos_as_xyz\nx,y,z\n-y,x-y,z+2/3\n-x+y,-x,z+1/3\ny,x,-z\nx-y,-y,-z+1/3\n-x,-x+y,-z+2/3\nloop_\n_atom_site_label\n_atom_site_type_symbol\n_atom_site_fract_x\n_atom_site_fract_y\n_atom_site_fract_z\nSi1 Si 0.4697 0 0.666667\nO1 O 0.4135 0.2669 0.785767\n";
  assert.match(await paste(p, cif), /^这是 CIF，一个晶胞里有 9 个原子。/);
  await p.click('#in-offer button');
  assert.match(await text(p, '#in-status'), /O6Si3 · 9 个原子/);
  assert.match(await text(p, '#in-import'), /坐标取自贴进来的 CIF 文件/);
  assert.match(await paste(p, readFileSync(join(ROOT, 'tools/code-fixtures/orca5-dvb-gopt.out'), 'utf8')), /^这是 ORCA 的输出，里面有 \d+ 个结构。/);
  await p.click('#in-offer button');
  assert.match(await text(p, '#in-status'), /C10H10 · 20 个原子/);
  assert.match(await paste(p, 'meeting at ten\nbring the slides\nand the notes\n', null), /第 1 行读不懂：meeting at ten（一共 3 行读不懂）/);
  assert.match(await paste(p, `C${' '.repeat(36)}x\n`, null), /^第 1 行读不懂：C/, 'a word, a wide gap and another word: answered at once (this once froze the page)');
  await paste(p, 'c1ccccc1\n'); await p.click('#in-offer button');
  await p.waitForFunction(() => /C6H6/.test(document.getElementById('in-status').textContent), null, { timeout: 60000 });
  await p.selectOption('#in-task', 'optfreq');
  await p.click('#in-online');
  await p.waitForURL(/\/models\/index\.html#charged/);
  await p.waitForFunction(() => /C6H6/.test(document.getElementById('m-check')?.textContent || ''), null, { timeout: 15000 });
  assert.equal(await p.inputValue('#m-job'), 'freq');
  await finish(p);
  const e = await open({ reducedMotion: 'reduce', init: () => { try { localStorage.setItem('molastria-code-import', JSON.stringify({ xyz: '3\nw\nO 0 0 0.1173\nH 0 0.7572 -0.4692\nH 0 -0.7572 -0.4692\n', charge: 0, mult: 1, name: 'water', from: 'molecule', at: Date.now() })); } catch { /* storage */ } } });
  await localOCL(e.context());
  await go(e, '/code/index.html?lang=en#input');
  await e.waitForFunction(() => !document.documentElement.dataset.i18n);
  assert.match(await text(e, '#in-import'), /^This structure came from “Start with a molecule”/);
  for (const t of [cif, '@<TRIPOS>MOLECULE\nx\n', '3\nw\nO 0 0\nH 0 0 1\nH 0 1 0\n', 'hello\nthere\n']) { await e.fill('#in-xyz', t); await e.waitForTimeout(500); assert.doesNotMatch(await e.innerText('#p-input'), HAN); assert.ok((await text(e, '#in-status')).length < 260, 'one sentence'); }
  for (const t of ['caffeine', 'aspirn', 'C1CC', 'CO']) { await embed(e, t); assert.doesNotMatch(await e.innerText('#p-input'), HAN, t); }
  await e.setViewportSize({ width: 390, height: 844 });
  assert.match(await embed(e, 'methyl'.repeat(66)), /^“(?:methyl)+…” was not found/);
  assert.ok(await e.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'a long unknown name does not push the page sideways');
  await finish(e);
});

check('a failed output pasted into a search box is not searched for: one line leads to the clinic, which reads it once; nothing leaves the browser', async () => {
  const out = ` Entering Gaussian System, Link 0=g16\n # B3LYP/6-31G(d) opt\n${' SCF Done:  E(RB3LYP) =  -230.1 A.U. after 128 cycles\n'.repeat(6)} Convergence failure -- run terminated.\n Error termination via Lnk1e in /g16/l502.exe\n`;
  const paste = (p, sel, t) => p.evaluate(([s, x]) => { const d = new DataTransfer(); d.setData('text/plain', x); return document.querySelector(s).dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, [sel, t]);
  for (const [sel, lang] of [['#intro-q', ''], ['.cr-find input', '?lang=en']]) {
    const p = await open(), asked = [];
    await go(p, `/index.html${lang}`);
    p.on('request', (r) => { if (/openalex|crossref|wikipedia|github|pubchem|wikidata/.test(r.url())) asked.push(r.url()); });
    if (lang) { await p.keyboard.press('ControlOrMeta+k'); await p.waitForSelector(sel); }
    await p.focus(sel);
    assert.equal(await paste(p, sel, 'C6H5OH\nphenol'), true, 'two short lines are pasted as usual');
    assert.equal(await paste(p, sel, out), false);
    assert.equal(await p.evaluate(() => sessionStorage.getItem('molastria-clinic-paste')), null, 'not stored before the link is used');
    await p.keyboard.press('Enter'); // the focus is on the link
    await p.waitForURL(/\/clinic\/index\.html/);
    await p.waitForFunction(() => /l502|SCF/.test(document.querySelector('#cl-result')?.textContent || ''));
    assert.equal(await p.evaluate(() => sessionStorage.getItem('molastria-clinic-paste')), null, 'read once');
    assert.deepEqual(asked, []);
    await finish(p);
  }
});

check('code desk: a failed output gets at most three next steps with sources and a link to the clinic; a good one gets none and loads nothing', async () => {
  const orca = (body) => `                                 * O   R   C   A *\n                           Program Version 6.1.0\n${body}\n`;
  const failed = orca('               *****************************************************\n               *            SCF NOT CONVERGED AFTER 125 CYCLES     *\n               *****************************************************\nORCA finished by error termination in SCF');
  for (const lang of ['zh', 'en']) {
    const p = await open({ reducedMotion: 'reduce', colorScheme: lang === 'en' ? 'dark' : 'light', viewport: lang === 'en' ? { width: 390, height: 844 } : { width: 1280, height: 900 } }), clinic = [];
    p.on('request', (r) => { if (/\/clinic\//.test(r.url())) clinic.push(r.url()); });
    await go(p, `/code/index.html?lang=${lang}#output`);
    await p.waitForFunction(() => !document.documentElement.dataset.i18n);
    await p.fill('#out-text', readFileSync(join(ROOT, 'tools/code-fixtures/cp2k-o2-uks.out'), 'utf8'));
    await p.waitForTimeout(700);
    assert.deepEqual([await p.isVisible('#out-next'), clinic.length], [false, 0], 'a converged output loads nothing');
    await p.fill('#out-text', failed);
    await p.waitForSelector('#out-next:not([hidden])');
    const steps = await p.locator('#out-next ol > li').count();
    assert.ok(steps > 0 && steps <= 3, `${steps} steps`);
    assert.match(await p.innerText('#out-next'), lang === 'en' ? /What to do next: The SCF did not converge[\s\S]*line \d+ of the output[\s\S]*Source:[\s\S]*See all the fixes in the Calculation Clinic/ : /接下来怎么办：SCF 没有收敛[\s\S]*输出第 \d+ 行[\s\S]*出处：[\s\S]*在计算诊所看全部改法/);
    assert.match(await p.getAttribute('#out-next .cd-small a', 'href'), /^https:\/\/www\.faccts\.de\/docs\/orca\//);
    assert.equal(await p.getAttribute('#out-next .cd-row a', 'href'), '../clinic/index.html?prog=orca#c-scf-not-converged');
    if (lang === 'en') { assert.doesNotMatch(await p.innerText('#out-result'), HAN); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll on a phone'); }
    await p.fill('#out-text', 'slurmstepd: error: *** JOB 4242 ON node7 CANCELLED AT 2026-12-20T10:00:00 DUE TO TIME LIMIT ***\n'); // not one of the eight programs
    await p.waitForFunction(() => /c-time-limit$/.test(document.querySelector('#out-next .cd-row a')?.getAttribute('href') || ''));
    await p.click('#out-next .cd-row a');
    await p.waitForURL(/\/clinic\/index\.html\?prog=slurm#c-time-limit/);
    await finish(p);
  }
});

check('code desk: the chemistry tab takes names in its list, its add box, its reference box and the PubChem search, and stays in English', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  await go(p, '/code/index.html?lang=en#chem');
  await p.waitForFunction(() => !document.documentElement.dataset.i18n);
  const settled = () => p.waitForFunction(() => !document.getElementById('ci-run').disabled && document.getElementById('ci-status').textContent && !/Loading|RDKit（/.test(document.getElementById('ci-status').textContent), null, { timeout: 60000 });
  await settled();
  await p.fill('#ci-list', 'CCO ethanol\n阿司匹林\n50-78-2\nC1CC broken\n');
  await p.click('#ci-run'); await p.waitForTimeout(400); await settled();
  assert.equal(await p.inputValue('#ci-list'), 'CCO ethanol\nCC(=O)Oc1ccccc1C(=O)O aspirin\nCC(=O)Oc1ccccc1C(=O)O aspirin\nC1CC broken\n');
  assert.match(await text(p, '#ci-status'), /Computed 3 molecules\.[\s\S]*Found by name and changed to SMILES: 2\./);
  assert.match(await p.innerText('#ci-table'), /ring closure 1 appears only once/);
  await p.fill('#ci-ref', 'salicylic acid'); await p.press('#ci-ref', 'Tab'); await p.waitForTimeout(400); await settled();
  assert.equal(await p.inputValue('#ci-ref'), 'OC(=O)c1ccccc1O');
  assert.match(await text(p, '#ci-status'), /The reference is salicylic acid\./);
  assert.doesNotMatch(await p.innerText('#p-chem'), HAN);
  await finish(p);
});
// ── end of Workbench and Code Desk: structures in and out ──

// ── the shared frame of every page ──
check('first visit from a browser without Chinese: English is offered once, after the entrance, without moving the page; a Chinese browser never sees it', async () => {
  const human = () => {
    Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
    window.shift = 0;
    new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.shift += e.value; })).observe({ type: 'layout-shift', buffered: true });
  };
  const p = await open({ init: human, locale: 'en-US' });
  await p.goto(SITE + '/index.html', { waitUntil: 'load' });
  assert.equal(await p.locator('.cr-offer').count(), 0, 'not over the entrance');
  await p.waitForSelector('.cr-offer', { timeout: 12000 });
  assert.equal(await p.evaluate(() => document.documentElement.dataset.entranceState), 'done');
  assert.ok(await p.evaluate(() => window.shift) < 0.05, 'nothing moves when it appears');
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'zh-CN', 'offered, not switched: the address stays the Chinese one');
  // closing it is remembered on every page
  await p.click('.cr-offer-x');
  await p.goto(SITE + '/dft/index.html', { waitUntil: 'load' });
  await p.waitForSelector('.chm-topic');
  assert.equal(await p.locator('.cr-offer').count(), 0, 'closed for good');
  await finish(p);
  // straight to a section on a phone: the button switches this page, and then there is nothing left to offer
  const q = await open({ init: human, locale: 'de-DE', viewport: { width: 390, height: 664 } });
  await q.goto(SITE + '/optics/index.html', { waitUntil: 'load' });
  await q.waitForSelector('.cr-offer');
  await Promise.all([q.waitForNavigation({ waitUntil: 'load' }), q.click('.cr-offer-go')]);
  assert.equal(await q.evaluate(() => document.documentElement.lang), 'en');
  await q.waitForSelector('.chm-topic');
  assert.equal(await q.locator('.cr-offer').count(), 0);
  await finish(q);
  for (const [locale, languages] of [['zh-CN'], ['en-CA', ['en-CA', 'zh-Hans']]]) {
    const z = await open({ locale, init: ([l]) => { Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }); if (l) Object.defineProperty(Navigator.prototype, 'languages', { get: () => l }); }, initArg: [languages] });
    await z.goto(SITE + '/about/index.html', { waitUntil: 'networkidle' });
    assert.equal(await z.locator('.cr-offer').count(), 0, `${locale} ${languages || ''}`);
    await finish(z);
  }
});

check('site search: a molecule typed into the menu search is its first row and takes Enter; DFT and HF do not become molecules; a whole question finds its chapters', async () => {
  const p = await open({ viewport: { width: 1280, height: 860 } });
  const outside = []; p.on('request', (r) => { if (/pubchem|openalex|wikidata/.test(r.url())) outside.push(r.url()); });
  await p.context().route(/\/molecule\/[\w-]+\.js$/, async (r) => { await new Promise((f) => setTimeout(f, 600)); await r.continue(); }); // the lists arrive late, while the visitor is still typing
  await go(p, '/dft/index.html');
  await p.keyboard.press('Control+k'); await p.waitForSelector('#cr-mega:not([hidden])');
  const rows = () => p.$$eval('.cr-mol .cr-item', (l) => l.map((a) => [a.querySelector('.cr-rank-name').textContent, a.querySelector('.cr-parent-tag')?.textContent || '', a.classList.contains('cr-hit'), new URL(a.href).pathname + decodeURIComponent(new URL(a.href).search)]));
  for (const q of ['阿', '阿司匹林', '阿司匹', '阿司匹林']) await p.fill('.cr-find input', q);
  await p.waitForSelector('.cr-mol .cr-item');
  await p.waitForTimeout(300);
  assert.deepEqual(await rows(), [['阿司匹林', 'C9H8O4', true, '/molecule/index.html?q=阿司匹林']], 'one row, however often it was asked for');
  assert.equal(await p.locator('.cr-ranked .cr-hit').count(), 1);
  await p.waitForFunction(() => /^分子：阿司匹林/.test(document.querySelector('.cr-mega-status').textContent));
  const type = async (q) => { await p.fill('.cr-find input', q); await p.waitForTimeout(500); return rows(); };
  assert.equal((await type('aspirin'))[0][0], '阿司匹林');
  assert.equal((await type('50-78-2'))[0][1], 'C9H8O4');
  assert.equal((await type('CC(=O)Oc1ccccc1C(=O)O'))[0][3], '/molecule/index.html?q=CC(=O)Oc1ccccc1C(=O)O');
  for (const q of ['DFT', 'HF', '过渡态', 'NMR', 'orca']) assert.deepEqual(await type(q), [], q);
  // a whole question: nothing holds all of its words, so they are looked for one by one; the name of a drug is not taken apart
  const deep = () => p.$$eval('.cr-deep .cr-item', (l) => l.map((a) => new URL(a.href).pathname.replace('/index.html', '/') + new URL(a.href).hash));
  assert.deepEqual(await type('激子和极化子有什么不同'), []);
  let list = await deep();
  assert.ok(list.includes('/quasiparticles/#c-excitons') && list.includes('/quasiparticles/#c-polarons'), JSON.stringify(list));
  assert.ok(await p.locator('.cr-none').isHidden() && await p.locator('.cr-deep .cr-item').first().evaluate((a) => a.classList.contains('cr-hit')), 'the best chapter takes Enter');
  assert.equal((await type('对乙酰氨基酚')).length, 1);
  assert.deepEqual(await deep(), [], 'no chapter on amino acids for paracetamol');
  assert.deepEqual(outside, []);
  await type('caffeine'); await p.keyboard.press('Enter');
  await p.waitForURL((u) => u.pathname === '/molecule/index.html' && u.searchParams.get('q') === 'caffeine');
  await go(p, '/dft/index.html?lang=en');
  await p.keyboard.press('Control+k'); await p.waitForSelector('#cr-mega:not([hidden])');
  await p.fill('.cr-find input', 'what is the difference between excitons and polarons');
  await p.waitForSelector('.cr-deep .cr-item');
  list = await deep();
  assert.ok(list.includes('/quasiparticles/#c-excitons') && list.includes('/quasiparticles/#c-polarons'), JSON.stringify(list));
  await p.fill('.cr-find input', 'aspirin');
  await p.waitForSelector('.cr-mol .cr-item');
  assert.doesNotMatch(await text(p, '.cr-mol'), HAN);
  await p.evaluate(() => localStorage.setItem('chemhub-lang', 'zh'));
  await finish(p);
});

check('download card: folded, it stays in the page margin; where that is narrower than the button it gets smaller, so no line of text is covered', async () => {
  const at = (p) => p.evaluate(() => { const r = document.querySelector('.cr-dl').getBoundingClientRect(), x = [...document.querySelectorAll('main :is(h1,h2,h3,p)')].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 2 && b.left >= 0).map((b) => b.left); return { left: Math.round(r.left), size: Math.round(r.width), right: r.right, text: Math.min(...x) }; });
  const p = await open({ init: () => localStorage.setItem('molastria-dl-folded', '1') });
  for (const [path, width, size, left] of [['/dft/index.html', 1280, 32, 4], ['/dft/index.html', 1600, 44, 18], ['/index.html', 1024, 24, 2], ['/about/index.html', 1280, 44, 18]]) {
    await p.setViewportSize({ width, height: 800 });
    await go(p, path);
    await p.waitForFunction((n) => Math.round(document.querySelector('.cr-dl')?.getBoundingClientRect().width) === n, size, { timeout: 8000 });
    const s = await at(p);
    assert.equal(s.left, left, `${path} at ${width}: ${JSON.stringify(s)}`);
    assert.ok(s.right <= s.text, `${path} at ${width}: ${JSON.stringify(s)}`);
  }
  // opening it brings the whole card back at its usual place, closing it the small button
  await p.setViewportSize({ width: 1280, height: 800 });
  await go(p, '/dft/index.html');
  await p.waitForFunction(() => Math.round(document.querySelector('.cr-dl').getBoundingClientRect().width) === 32);
  await p.click('.cr-dl-fab');
  let s = await at(p);
  assert.ok(s.left === 18 && s.size > 120, JSON.stringify(s));
  await p.click('.cr-dl-x');
  s = await at(p);
  assert.deepEqual([s.left, s.size], [4, 32]);
  await finish(p);
});

check('small and zoomed windows: the header leaves while reading down and comes back on the way up, on focus and for the menu; wide windows keep it', async () => {
  const at = (p) => p.evaluate(() => ({ head: Math.round(document.querySelector('.cr-header').getBoundingClientRect().bottom), bar: Math.round(document.querySelector('.chm-bar').getBoundingClientRect().top), y: scrollY }));
  const wheel = async (p, dy, n) => { for (let i = 0; i < n; i++) { await p.mouse.wheel(0, dy); await p.waitForTimeout(30); } await p.waitForTimeout(350); };
  for (const viewport of [{ width: 390, height: 664 }, { width: 640, height: 400 }, { width: 844, height: 340 }]) {
    const p = await open({ viewport });
    await go(p, '/dft/index.html#c-ks');
    await p.waitForTimeout(1200);
    const size = `${viewport.width}x${viewport.height}`;
    assert.ok((await at(p)).head > 50, `${size}: the header is there when a link opens a chapter`);
    await p.mouse.move(viewport.width / 2, viewport.height - 40);
    await wheel(p, 140, 10);
    let s = await at(p);
    assert.ok(s.head <= 0 && s.bar < 10, `${size}: reading down ${JSON.stringify(s)}`);
    await wheel(p, -60, 3);
    s = await at(p);
    assert.ok(s.head > 50 && s.bar >= s.head, `${size}: on the way up ${JSON.stringify(s)}`);
    await wheel(p, 140, 5);
    await p.locator('.cr-brand').focus();
    await p.waitForTimeout(300);
    assert.ok((await at(p)).head > 50, `${size}: focus brings it back`);
    await p.evaluate(() => document.activeElement.blur());
    await wheel(p, 140, 5);
    assert.ok((await at(p)).head <= 0);
    // the page's own jump to the next chapter leaves the header where it is, and the chapter starts in view
    await p.click('#chm-next');
    await p.waitForTimeout(1500);
    const top = await p.evaluate(() => document.querySelector('.chm-topic-head').getBoundingClientRect().top);
    s = await at(p);
    assert.ok(top > Math.max(0, s.head) && top < viewport.height, `${size}: the next chapter starts on screen, at ${top}`);
    await wheel(p, 140, 5);
    await p.keyboard.press('Control+k');
    await p.waitForSelector('#cr-mega:not([hidden]) input');
    await p.waitForTimeout(300);
    const box = await p.locator('#cr-mega input').first().boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= viewport.height, `${size}: the search opens on screen`);
    await finish(p);
  }
  const wide = await open();
  await go(wide, '/dft/index.html#c-ks');
  await wide.mouse.move(640, 600);
  await wheel(wide, 200, 8);
  assert.equal((await at(wide)).head, 64, 'a desktop window keeps the header');
  await finish(wide);
});

check('phones: a swipe that starts on the network graph, the physics map or the pet scrolls the page; after a tap the graph follows the finger, a tap outside gives it back', async () => {
  for (const [path, sel] of [['/hub/network.html', '#graph'], ['/physics-realms/index.html', '#pr-graph'], ['/pet/index.html', '.pt-stage']]) {
    const p = await open({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
    await go(p, path);
    if (sel === '#graph') await p.waitForFunction(() => window.MolAstriaNetView?.current());
    if (sel === '.pt-stage') await p.waitForFunction(() => window.MolAstriaPet?.mode && window.MolAstriaPet.mode !== 'loading', null, { timeout: 30000 });
    const fig = p.locator(sel), cdp = await p.context().newCDPSession(p);
    const centre = async () => { await fig.evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' })); await p.waitForTimeout(500); };
    const swipe = async (dy, x, y) => {
      const b = await fig.boundingBox();
      await swipeTouch(p, cdp, x ?? b.x + b.width / 2, y ?? Math.min(600, Math.max(170, b.y + b.height * 0.6)), 0, -dy);
    };
    await centre();
    const y = () => p.evaluate(() => scrollY), before = await y(), heading = sel === '#graph' ? await text(p, '#graphTitle') : '';
    await swipe(250);
    assert.ok(await y() - before >= 150, `${path}: the page moved ${await y() - before} px`);
    if (sel === '.pt-stage') { await finish(p); continue; } // turning the pet is sideways only, so it needs no tap first
    if (heading) assert.equal(await text(p, '#graphTitle'), heading, 'scrolling past a node does not open it');
    await centre();
    const where = () => p.evaluate((s) => (s === '#graph' ? JSON.stringify(window.MolAstriaNetView.view()) : document.querySelector('#pr-graph > g').getAttribute('transform')), sel);
    const b = await fig.boundingBox();
    await p.touchscreen.tap(b.x + 20, b.y + b.height - 24);
    await p.waitForTimeout(300);
    assert.match(await text(p, `${sel} ~ .mw-tap`), /点外面/);
    const y0 = await y(), v0 = await where();
    await swipe(100, b.x + 20, b.y + b.height - 24); // the empty corner again: a finger that lands on a node drags the node, not the view
    assert.equal(await y(), y0, `${path}: tapped, so the finger moves the figure`);
    assert.notEqual(await where(), v0);
    await p.$eval('h1', (h) => h.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' }))); // a real tap close to the figure is moved onto it by Chrome
    assert.match(await text(p, `${sel} ~ .mw-tap`), /点一下/);
    await centre();
    const y1 = await y();
    await swipe(250);
    assert.ok(await y() - y1 >= 150, `${path}: given back, the page moved ${await y() - y1} px`);
    await finish(p);
  }
});

check('loading on a phone: the pages drawn by script do not push their first screen around', async () => {
  for (const path of ['/quantum/algorithms/', '/nmr/', '/ai-math/', '/learn/', '/open-chem-index/', '/dft/', '/workbench/', '/paper/', '/chemistry/organic/', '/hub/network.html']) {
    const p = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, init: () => {
      window.shift = 0;
      new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) window.shift += e.value; })).observe({ type: 'layout-shift', buffered: true });
    } });
    const cdp = await p.context().newCDPSession(p);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 400000, uploadThroughput: 100000 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await p.goto(SITE + path, { waitUntil: 'load' });
    await p.waitForTimeout(1500);
    const shift = await p.evaluate(() => window.shift);
    assert.ok(shift <= 0.1, `${path}: layout shift ${shift.toFixed(3)}`);
    await finish(p);
  }
});

check('a CDN that never answers: the pet shows its picture at once, a 3D viewer says so within 15 s and can be tried again, the history dial shows its text; the spare host is used, and only with the right file', async () => {
  const HOSTS = /^https:\/\/(cdn\.jsdelivr\.net|unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;
  const silent = async () => { const p = await open(); await p.context().route(HOSTS, () => {}); return p; };
  const water = "{ xyz: '3\\nw\\nO 0 0 0\\nH 0 0.76 0.59\\nH 0 -0.76 0.59\\n' }";
  await Promise.all([
    (async () => {
      const p = await silent();
      await p.goto(SITE + '/pet/index.html', { waitUntil: 'load' });
      await p.waitForSelector('#pt-still', { state: 'visible', timeout: 3000 });
      await p.waitForFunction(() => window.MolAstriaPet.mode === 'still', null, { timeout: 15000 });
      await finish(p);
    })(),
    (async () => {
      const p = await silent();
      await p.goto(SITE + '/models/index.html', { waitUntil: 'load' });
      await p.evaluate(`(() => { const d = document.createElement('div'); d.id = 'try3d'; document.querySelector('main').prepend(d); MolAstriaMol3D.mount(d, ${water}).catch(() => {}); })()`);
      await p.waitForFunction(() => /载入失败/.test(document.getElementById('try3d').textContent), null, { timeout: 15000 });
      assert.equal(await p.locator('#try3d .m3-bar').count(), 0, 'no buttons that do nothing');
      await p.click('#try3d button');
      assert.match(await text(p, '#try3d'), /正在载入/);
      await finish(p);
    })(),
    (async () => {
      const p = await silent();
      await p.goto(SITE + '/dft/history/index.html', { waitUntil: 'domcontentloaded' });
      const f = p.frameLocator('#exc-frame');
      await f.locator('#card').filter({ hasText: /\S/ }).waitFor({ state: 'visible', timeout: 3000 });
      await p.context().close();
    })(),
  ]);
  // jsDelivr refuses: the same pinned file comes from the spare host. A different file is not run.
  const p = await open(), log = [];
  await p.context().route(/^https:\/\/cdn\.jsdelivr\.net\//, (r) => { log.push('main'); return r.abort(); });
  await p.context().route(/^https:\/\/unpkg\.com\//, (r) => {
    log.push('spare');
    const real = /molstar@/.test(r.request().url());
    if (/openchemlib@/.test(r.request().url())) return r.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' }, body: r.request().resourceType() === 'script' ? 'window.swapped = true; export const Molecule = {};' : readFileSync(join(ROOT, 'tools/e2e/node_modules/openchemlib/dist/openchemlib.js')) });
    return r.fulfill({ contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: real ? readFileSync(join(ROOT, 'tools/e2e/node_modules/molstar/build/viewer/molstar.js')) : 'window.$3Dmol = { fake: true };' });
  });
  await p.goto(SITE + '/md/index.html', { waitUntil: 'load' });
  await p.addScriptTag({ url: `${SITE}/viewer/smiles3d.js` });
  const got = await p.evaluate(async () => {
    const good = await MolAstriaCDN.script(MolAstriaMolstarCore.SRC, { ready: () => !!window.molstar?.Viewer });
    const bad = await MolAstriaCDN.script('https://cdn.jsdelivr.net/npm/3dmol@2.5.5/build/3Dmol-min.js').then(() => 'ran', () => 'refused');
    // A module and a worker have no integrity attribute: they run the copy that was checked, whatever the host answers the second time.
    const at = `${MolAstriaSmiles3D.BASE}openchemlib.js`, lib = await MolAstriaCDN.module(at), from = await MolAstriaCDN.pick(at);
    return { good, bad, fake: !!window.$3Dmol, real: !!lib.Molecule?.fromSmiles, swapped: !!window.swapped, from: new URL(from).host, runs: MolAstriaCDN.safe(from).slice(0, 5), kept: MolAstriaCDN.safe('https://cdn.jsdelivr.net/x.js') };
  });
  assert.deepEqual(got, { good: true, bad: 'refused', fake: false, real: true, swapped: false, from: 'unpkg.com', runs: 'blob:', kept: 'https://cdn.jsdelivr.net/x.js' });
  assert.ok(log.includes('main') && log.includes('spare'));
  await finish(p);
});

check('high-contrast mode: arrow buttons are not blank and the selected tab stands out', async () => {
  const p = await open({ forcedColors: 'active', colorScheme: 'dark' });
  await go(p, '/dft/index.html#c-ks');
  const arrow = await p.$eval('#chm-prev .ico-ext', (e) => { const c = getComputedStyle(e), b = getComputedStyle(e.closest('.button')); return [c.backgroundColor, b.backgroundColor, c.backgroundImage]; });
  assert.notEqual(arrow[0], arrow[1], 'the arrow has a colour of its own');
  assert.equal(arrow[2], 'none');
  await go(p, '/workbench/index.html');
  const [on, off, ink] = await p.evaluate(() => { const a = document.querySelector('.wb-tab[aria-selected=true]'), b = document.querySelector('.wb-tab[aria-selected=false]'); return [getComputedStyle(a).backgroundColor, getComputedStyle(b).backgroundColor, getComputedStyle(a).color]; });
  assert.notEqual(on, off);
  assert.notEqual(on, ink);
  await finish(p);
});

check('bookshelf on a phone: after scrolling, every control in the bar can be tapped, under the header or without it', async () => {
  for (const width of [390, 320]) {
    const p = await open({ viewport: { width, height: 664 } });
    await go(p, '/shelf/index.html');
    await p.mouse.move(width / 2, 600);
    const covered = () => p.$$eval('.sh-bar button, .sh-bar input, .sh-bar select, .sh-bar a', (list) => list.filter((e) => { const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; if (!r.width || x < 0 || x > innerWidth) return false; const hit = document.elementFromPoint(x, y); return !hit || !(e.contains(hit) || hit.contains(e)); }).map((e) => e.textContent.trim() || e.placeholder));
    for (const dy of [200, -60]) { // down: the header is away; back up: it is there
      for (let i = 0; i < 5; i++) { await p.mouse.wheel(0, dy); await p.waitForTimeout(40); }
      await p.waitForTimeout(400);
      assert.deepEqual(await covered(), [], `${width} px, scrolling ${dy > 0 ? 'down' : 'up'}`);
    }
    await finish(p);
  }
});

check('network in English: the table of databases, the example words and the page titles have no Chinese', async () => {
  const p = await open();
  await go(p, '/hub/network.html?lang=en');
  await p.waitForFunction(() => !document.documentElement.dataset.i18n && document.querySelectorAll('.db-cell').length > 100, null, { timeout: 20000 });
  await p.waitForTimeout(300);
  for (const sel of ['.db-cell', '#presetChips', '.net-hero', '.net-stats']) for (const t of await p.$$eval(sel, (l) => l.map((e) => e.innerText))) assert.doesNotMatch(t, HAN, `${sel}: ${t.slice(0, 80)}`);
  const chips = await p.$$eval('#presetChips button', (l) => l.map((b) => b.textContent.toLowerCase()));
  assert.equal(new Set(chips).size, chips.length, 'no example twice');
  await p.click('#presetChips [data-q="transition state"]');
  assert.equal(await p.inputValue('#netQ'), 'transition state');
  assert.doesNotMatch(await text(p, '#graphTitle'), HAN);
  for (const path of ['toronto', 'ai-labs', 'industry', 'vision', 'pet']) { await go(p, `/${path}/index.html?lang=en`); assert.doesNotMatch(await p.title(), HAN, path); }
  await p.setViewportSize({ width: 320, height: 600 });
  await go(p, '/physics-realms/index.html?lang=en');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the physics map fits 320 px in English');
  await finish(p);
});

check('GPU Particle HIVE with site storage switched off: the page draws and says why presets cannot reach the simulator', async () => {
  const p = await open({ init: () => { for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { configurable: true, get() { throw new DOMException('The operation is insecure.', 'SecurityError'); } }); } });
  await p.goto(SITE + '/particles/index.html', { waitUntil: 'load' });
  await p.waitForSelector('.pt-preset');
  assert.match(await text(p, '#pt-summary'), /关掉了网站存储/);
  await p.click('.pt-preset >> nth=1');
  assert.equal(await p.getAttribute('.pt-preset >> nth=1', 'aria-pressed'), 'true');
  assert.deepEqual(p.errors, []);
  await p.context().close();
});
// ── end of the shared frame of every page ──

// ── chapter readers ──
const CHAPTER_BOOKS = ['macro', 'optics', 'quasiparticles', 'quasiparticles/phonons', 'group-theory', 'md', 'catalysts', 'dft', 'reaction', 'em', 'tensor', 'photochem', 'nequip', 'chem-ml', 'world-models', 'protein-design', 'neural-wavefunctions', 'chirality']; // the eighteen sections that share one reader
const CHAPTER_HALLS = ['chemistry/organic', 'chemistry/physical']; // two of the fourteen halls: all have the same reader
const CHAPTER_TABS = [['nmr', '.fs-pillar, .fs-tab'], ['quantum/computing', '.fs-pillar'], ['quantum/biology', '.fs-pillar'], ['fundamental-science', '.fs-pillar']]; // parts as tabs, with cards above them
/** Scrolls an element to `top` px below the top edge, at once, and waits until the demos on the way have taken their final height. */
const bringTo = async (p, sel, top = 160) => {
  for (let i = 0, last = NaN; i < 14; i++) {
    const y = await p.evaluate(([s, t]) => { const e = document.querySelector(s); if (!e) throw new Error(`no ${s}`); scrollTo({ top: scrollY + e.getBoundingClientRect().top - t, behavior: 'instant' }); return Math.round(e.getBoundingClientRect().top + scrollY); }, [sel, top]);
    if (y === last && i > 1) return;
    last = y; await p.waitForTimeout(110);
  }
};
const focusNow = (p) => p.evaluate(() => { const e = document.activeElement, r = e.getBoundingClientRect(); return { id: e.id, tag: e.localName, cls: e.className, seen: r.bottom > 0 && r.top < innerHeight }; });

check('chapter readers: Enter on a chapter moves the focus to its heading, Tab goes on inside it, the last link opens the next one, on every page', async () => {
  const p = await open({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  for (const [dir, k] of [...CHAPTER_BOOKS, ...CHAPTER_HALLS].map((d) => [d, 'chm']).concat([['ai-math', 'aim']])) {
    await p.goto(`${SITE}/${dir}/index.html`, { waitUntil: 'load' });
    await p.waitForSelector(`.${k}-topic .rd-end, .${k}-topic .${k}-pager`);
    assert.equal((await focusNow(p)).tag, 'body', `${dir}: opening the page does not take the focus`);
    await p.locator(k === 'aim' ? 'a.aim-card' : 'a.chm-ch').nth(1).focus();
    await p.keyboard.press('Enter');
    await p.waitForFunction((id) => document.activeElement.id === id, `${k}-topic-h`);
    assert.ok((await focusNow(p)).seen, `${dir}: the heading is on the screen`);
    await p.keyboard.press('Tab');
    assert.ok(await p.evaluate((id) => document.getElementById(id).contains(document.activeElement), `${k}-panel`), `${dir}: Tab stays in the chapter`);
    const n = await text(p, `.${k}-topic-n`);
    await p.locator(`#${k}-panel .${k}-pager a.primary`).focus();
    await p.keyboard.press('Enter');
    await p.waitForFunction(([c, was, id]) => document.querySelector(c).textContent !== was && document.activeElement.id === id, [`.${k}-topic-n`, n, `${k}-topic-h`]);
    // the arrows of the bar keep the focus, so that one can go on pressing them
    await p.locator(`#${k}-next`).focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(60);
    assert.equal((await focusNow(p)).id, `${k}-next`, `${dir}: the arrow keeps the focus`);
    assert.deepEqual(p.errors, [], dir);
  }
  // a list beside the text: a link to a chapter moves the focus into it as well
  for (const [dir, a] of [['quantum/physics', 'c'], ['quantum/algorithms', 'a'], ['fundamental-science/math', 'm']]) {
    await p.goto(`${SITE}/${dir}/index.html`, { waitUntil: 'load' });
    const link = p.locator('main a[data-open]:visible').nth(1), id = await link.getAttribute('data-open');
    await link.focus(); await p.keyboard.press('Enter');
    await p.waitForFunction((x) => document.activeElement.matches('h3') && document.activeElement.closest('.fm-panel')?.id === x, `${a}-${id}`);
    assert.deepEqual(p.errors, [], dir);
  }
  for (const [dir, sel] of CHAPTER_TABS) {
    await p.goto(`${SITE}/${dir}/index.html`, { waitUntil: 'load' });
    await p.locator(`:is(${sel}):visible`).nth(1).focus(); await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.activeElement.closest('.fs-panel, [role=tablist]'));
    assert.ok((await focusNow(p)).seen, dir);
    const next = p.locator('.fs-panel:not([hidden]) .rd-pager a.primary'); await next.focus(); await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.activeElement.matches('h3') && !document.activeElement.closest('.fs-panel').hidden);
    assert.deepEqual(p.errors, [], dir);
  }
  await finish(p);
});

check('chapter readers: a demo is computed when it comes near the screen, still answers after a theme or chapter change, and printing starts them all', async () => {
  const p = await open({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  for (const [dir, file] of [['tensor', 'tn-zh.js'], ['chem-ml', 'cml-zh.js']]) {
    await go(p, `/${dir}/index.html`);
    await p.waitForSelector('.chm-topic');
    const rows = () => p.evaluate(() => [...document.querySelectorAll('.chm-demo .fs-readout')].map((e) => e.children.length));
    assert.equal((await rows())[0], 0, `${dir}: nothing computed at load, the demo is far below`);
    const how = await p.evaluate((f) => performance.getEntriesByType('resource').filter((e) => e.name.endsWith(`/${f}`)).map((e) => e.initiatorType), file);
    assert.deepEqual(how, ['link'], `${dir}: the text is fetched ahead, once`);
    await bringTo(p, '.chm-demo');
    await p.waitForFunction(() => document.querySelector('.chm-demo .fs-readout').children.length > 0);
    assert.ok(await p.evaluate(() => { const c = document.querySelector('.chm-demo canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; return d.some((v, i) => i % 4 === 3 && v); }), `${dir}: drawn`);
    // the page redraws its demos on a theme change; the ones not started yet must not break that
    await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await p.waitForTimeout(150);
    await p.click('#chm-next'); await p.waitForTimeout(150);
    await p.evaluate(() => { document.documentElement.dataset.theme = 'light'; }); await p.waitForTimeout(150);
    await startDemos(p);
    await p.waitForFunction(() => [...document.querySelectorAll('.chm-demo .fs-readout')].every((e) => e.children.length || e.hidden));
    assert.deepEqual(p.errors, [], dir);
  }
  await finish(p);
});

check('citations: a tap shows the paper in a small card where you are reading, Esc returns to the sentence, the list has a way back; phone sheet, NMR, AI maths', async () => {
  const p = await open({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
  await go(p, '/dft/index.html#c-ks');
  await p.waitForSelector('.chm-prose a[data-ref]');
  const third = p.locator('.chm-prose a[data-ref]').nth(2);
  await third.evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(700);
  await third.evaluate((e) => e.scrollIntoView({ block: 'center' })); await p.waitForTimeout(120);
  const y0 = await p.evaluate(() => scrollY);
  await third.click();
  await p.waitForSelector('.rd-cite:not([hidden]) a[href^="https://doi.org/"]');
  const at = await p.evaluate(() => { const c = document.querySelector('.rd-cite'), r = c.getBoundingClientRect(); return { y: scrollY, hash: location.hash, role: c.getAttribute('role'), name: c.getAttribute('aria-label'), in: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight }; });
  assert.ok(Math.abs(at.y - y0) < 40, `moved ${at.y - y0} px`);
  assert.deepEqual([at.hash, at.role, at.in], ['#c-ks', 'dialog', true]); assert.match(at.name, /^文献：/);
  await p.keyboard.press('Escape');
  assert.ok(await p.evaluate(() => document.querySelector('.rd-cite').hidden && document.activeElement.matches('.chm-prose a[data-ref]')), 'Esc closes it and the focus is back on the citation');
  // the list, and back to the same sentence
  await third.click(); await p.click('.rd-to');
  await p.waitForFunction(() => /^#ref-/.test(location.hash) && document.activeElement.matches('.rd-back'));
  await p.click('.rd-back');
  await p.waitForFunction(() => location.hash === '#c-ks' && document.activeElement.matches('.chm-prose a[data-ref]'));
  assert.ok(Math.abs(await p.evaluate(() => scrollY) - y0) < 60, 'back at the sentence');
  // Tab walks through the card and out of it again, back to the citation
  await third.click(); await p.waitForSelector('.rd-cite:not([hidden])');
  for (let i = 0; i < 8 && await p.evaluate(() => !document.querySelector('.rd-cite').hidden); i++) await p.keyboard.press('Tab');
  assert.ok(await p.evaluate(() => document.querySelector('.rd-cite').hidden && document.activeElement.matches('a[data-ref]')));
  await finish(p);
  const q = await open({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  for (const [path, sel] of [['/nmr/index.html', '.fs-panel:not([hidden]) a[data-ref]'], ['/ai-math/index.html#t-11', '.aim-topic a[data-ref]'], ['/chemistry/physical/index.html', '.chm-topic a[data-ref]']]) {
    await go(q, path);
    const a = q.locator(sel).first(); await a.waitFor();
    await a.evaluate((e) => e.scrollIntoView({ block: 'center' })); await q.waitForTimeout(500); await a.evaluate((e) => e.scrollIntoView({ block: 'center' })); await q.waitForTimeout(120);
    const y = await q.evaluate(() => scrollY); await a.tap();
    await q.waitForSelector('.rd-cite.is-sheet:not([hidden])');
    const s = await q.evaluate(() => { const r = document.querySelector('.rd-cite').getBoundingClientRect(); return { dy: scrollY, bottom: Math.round(innerHeight - r.bottom), w: Math.round(r.width), text: document.querySelector('.rd-cite-b').innerText.length }; });
    assert.ok(Math.abs(s.dy - y) < 40 && Math.abs(s.bottom) <= 1 && s.w === 390 && s.text > 40, `${path}: ${JSON.stringify(s)}`);
    await q.tap('.rd-x'); assert.equal(await q.isVisible('.rd-cite'), false);
    assert.deepEqual(q.errors, [], path);
  }
  await finish(q);
});

check('chapter readers: a start button and the time it takes at the top, routes, and every chapter opens with its gist; “continue” on return; English', async () => {
  const p = await open({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  for (const dir of ['dft', 'world-models', 'protein-design', 'chemistry/organic']) {
    await go(p, `/${dir}/index.html`);
    await p.waitForFunction(() => /小时|分钟/.test(document.querySelector('.rd-start-n')?.textContent || ''));
    const s = await p.evaluate(() => { const b = document.querySelector('.rd-start .button').getBoundingClientRect(); return { text: document.querySelector('.rd-start').innerText.replace(/\s+/g, ' '), end: (b.bottom + scrollY) / innerHeight, primary: document.querySelectorAll('.fs-hero .button.primary').length }; });
    assert.match(s.text, /开始读 01/); assert.ok(s.end < 1.5, `${dir}: the button ends ${s.end.toFixed(2)} screens down`); assert.equal(s.primary, 1, `${dir}: one highlighted button`);
    const g = await p.evaluate(() => { const e = document.querySelector('.chm-topic-head').nextElementSibling, card = document.querySelector('.chm-ch .chm-ch-s'); return [e.className, e.innerText, card.innerText]; });
    assert.equal(g[0], 'chm-gist'); assert.match(g[1], /约 \d+ 分钟/); assert.ok(g[1].includes(g[2].slice(0, 24)), `${dir}: the chapter's own summary`);
    assert.equal(await p.evaluate(() => document.querySelector('.rd-labels').open), false, 'the labels are one line until asked for');
  }
  await go(p, '/dft/index.html');
  assert.deepEqual(await p.locator('.rd-routes li').first().locator('a').allTextContents(), ['1', '3', '4', '6', '7', '10']);
  await p.locator('.rd-routes li').first().locator('a').nth(1).tap();
  await p.waitForFunction(() => location.hash === '#c-ks' && document.querySelector('.chm-topic-n').textContent === '03');
  await go(p, '/dft/index.html');
  assert.match(await text(p, '.rd-start'), /接着读 04[\s\S]*已读 1 \/ 10/);
  await p.evaluate(() => { localStorage.removeItem('molastria-dft'); localStorage.removeItem('molastria-read'); });
  await go(p, '/dft/index.html?lang=en#c-hk');
  await p.waitForSelector('.chm-gist');
  assert.match(await text(p, '.rd-start'), /Continue 03[\s\S]*1 of 10 read/);
  assert.match(await text(p, '.chm-gist'), /In this chapter[\s\S]*about \d+ min/);
  assert.doesNotMatch(await p.evaluate(() => [...document.querySelectorAll('.rd-start, .rd-route, .rd-labels summary, .chm-gist, .rd-end')].map((e) => e.textContent).join(' ')), HAN);
  await p.evaluate(() => localStorage.setItem('chemhub-lang', 'zh'));
  await finish(p);
});

check('chapter end: its own questions with a second try, solved ones remembered, somewhere to go next, and a proper end after the last chapter', async () => {
  const p = await open({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
  await go(p, '/dft/index.html#c-ks');
  await p.waitForSelector('.rd-end .chm-q');
  const q = await p.evaluate(() => { const e = document.querySelector('.rd-end .chm-q'), d = window.MOLASTRIA_DFT.index.quiz[Number(e.dataset.q)]; return { i: Number(e.dataset.q), ch: d.ch, a: d.a, n: d.opts.length }; });
  assert.equal(q.ch, 'ks');
  assert.equal(await p.locator('.rd-end input[type=radio]').first().getAttribute('name'), `rd-q${q.i}`, 'its own radio group');
  const wrong = [...Array(q.n).keys()].filter((i) => i !== q.a), pick = (v) => p.locator(`.rd-end .chm-q[data-q="${q.i}"] input[value="${v}"]`).check();
  await pick(wrong[0]);
  assert.equal(await p.locator('.chm-q .is-right').count(), 0, 'the first wrong pick gives nothing away');
  assert.match(await text(p, '.rd-end .chm-why'), /再想想/);
  await pick(wrong[1]);
  assert.ok(await p.locator('.rd-end .chm-q .is-right').count() === 1 && await p.locator('.rd-end .chm-q input').first().isDisabled(), 'the second one shows the answer, and it no longer counts');
  assert.doesNotMatch(await text(p, '#chm-score'), /答对过 1 /);
  await go(p, '/dft/index.html#c-ks'); await p.reload(); await p.waitForSelector('.rd-end .chm-q');
  await pick(q.a);
  await p.waitForSelector('.rd-end .chm-q .rd-ok');
  assert.match(await text(p, '#chm-score'), /答对过 1 /);
  await p.reload(); await p.waitForSelector('.rd-end .chm-q .rd-ok');
  assert.equal(await p.locator(`#chm-quiz-list .chm-q[data-q="${q.i}"] .rd-ok`).count(), 1, 'the same question in the self-test is ticked too');
  const next = await p.locator('.rd-next a').evaluateAll((as) => as.map((a) => a.href));
  assert.ok(next.length >= 1 && next.length <= 3);
  for (const href of next) assert.equal((await p.request.get(href.split('#')[0])).status(), 200, href);
  // the last chapter: what is left, and the next section where "next chapter" would be
  await go(p, '/dft/index.html#c-practice'); await p.waitForSelector('.rd-done');
  assert.match(await text(p, '.rd-done'), /这是最后一章[\s\S]*还有 8 章没读/);
  assert.match(await p.getAttribute('.chm-pager a.primary', 'href'), /\/reaction\/index\.html$/);
  await p.evaluate(() => localStorage.setItem('molastria-dft', JSON.stringify({ seen: window.MOLASTRIA_DFT.index.chapters.map((c) => c.id), last: 'practice', at: 1 })));
  await p.reload(); await p.waitForSelector('.rd-done.is-all');
  assert.match(await text(p, '.rd-done'), /你读完了：密度泛函理论/);
  // a hall leads to the next hall
  await go(p, '/chemistry/organic/index.html#c-synthesis'); await p.waitForSelector('.rd-done');
  assert.match(await text(p, '.chm-pager a.primary'), /下一个展馆/);
  await p.evaluate(() => { for (const k of ['molastria-dft', 'molastria-chem', 'molastria-read']) localStorage.removeItem(k); });
  await finish(p);
});

// Deliver each touch move even when a slow software renderer produces fewer
// frames than a time-based synthetic scroll gesture. The page decides whether
// the gesture scrolls the document or manipulates the active viewer.
async function swipeTouch(p, cdp, x, y, dx, dy, n = 14) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  try {
    for (let i = 1; i <= n; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / n, y: y + dy * i / n }] });
      await p.waitForTimeout(14);
    }
    // Lift after the last move so fling inertia cannot carry into the next tap.
    await p.waitForTimeout(125);
  } finally {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await p.waitForTimeout(420);
}

check('demos by touch: a swipe that starts on a slider or a figure turns the page and changes nothing, a drag sideways and a tap still work', async () => {
  const p = await open({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' }), cdp = await p.context().newCDPSession(p);
  const swipe = (...args) => swipeTouch(p, cdp, ...args);
  const spot = (sel, fx, fy) => p.evaluate(([s, x, y]) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left + r.width * x, r.top + r.height * y]; }, [sel, fx, fy]);
  await p.goto(`${SITE}/dft/index.html#c-ks`, { waitUntil: 'load' }); await p.waitForSelector('.chm-demo'); await startDemos(p);
  const range = '.chm-demo .fs-controls input[type=range]', value = () => p.inputValue(range), y = () => p.evaluate(() => scrollY);
  await bringTo(p, range, 470); const v0 = await value(), y0 = await y();
  await swipe(...await spot(range, 0.85, 0.5), 4, -170);
  assert.ok(await y() - y0 > 100, `the page moved ${await y() - y0} px`); assert.equal(await value(), v0, 'the slider did not');
  await bringTo(p, range, 520); await swipe(...await spot(range, 0.3, 0.5), 110, 1);
  assert.notEqual(await value(), v0, 'dragged sideways it moves');
  // a molecule that turns, and a picture one can tap
  for (const [path, sel, tap] of [['/group-theory/index.html#c-pointgroups', 'canvas.gt-drag'], ['/chem-ml/index.html#c-gp', 'canvas.cml-click', true]]) {
    await p.goto(SITE + path, { waitUntil: 'load' }); await p.waitForSelector('.chm-demo'); await startDemos(p); await p.waitForSelector(sel);
    // Scrolling can redraw a canvas and change antialiasing. Compare the
    // underlying view (yaw/pitch or cursor/point count) and the visible readout.
    const canvas = p.locator(sel).first();
    const figure = () => canvas.evaluate(el => ({
      values: el.closest('.chm-demo').querySelector('.fs-readout').innerText,
      view: el._mwCanvasCtl.getStatus(),
      message: el._mwCanvasCtl.statusEl.textContent,
    }));
    await bringTo(p, sel, 200); const a = await figure(), y1 = await y();
    if (tap) assert.match(a.values, /数据点\s+18\b/);
    else assert.match(a.view, /方位 \d+°，俯仰 -?\d+°/);
    await swipe(...await spot(sel, 0.6, 0.6), 3, -170);
    assert.ok(await y() - y1 > 100, `${path}: the page moved ${await y() - y1} px`);
    assert.deepEqual(await figure(), a, `${path}: scrolling must not edit the figure`);
    await bringTo(p, sel, 200);
    if (tap) await p.touchscreen.tap(...await spot(sel, 0.6, 0.6)); else await swipe(...await spot(sel, 0.3, 0.5), 120, 2);
    if (tap) {
      await p.waitForFunction(s => /数据点\s+(17|19)\b/.test(document.querySelector(s).closest('.chm-demo').querySelector('.fs-readout').innerText), sel);
      assert.match((await figure()).message, /已(添加|删除)数据点/);
    } else {
      assert.notEqual((await figure()).view, a.view, `${path}: dragging sideways rotates the molecule`);
    }
    assert.deepEqual(p.errors, [], path);
  }
  await finish(p);
});

check('quantum physics, algorithms and maths on a phone: tapping a chapter shows it, a link lands on it, and it ends with the next one', async () => {
  const p = await open({ viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  const on = (id) => p.waitForFunction((x) => { const e = document.getElementById(x), t = e && !e.hidden ? e.getBoundingClientRect().top : NaN; return t > -4 && t < innerHeight / 2; }, id);
  for (const [dir, a, deep] of [['quantum/physics', 'c', 'ent'], ['quantum/algorithms', 'a', 'hamsim'], ['fundamental-science/math', 'm', 'gr']]) {
    await go(p, `/${dir}/index.html`);
    const b = p.locator('.fm-side-b').nth(3), id = await b.getAttribute('data-sub');
    await b.scrollIntoViewIfNeeded(); await b.tap(); await on(`${a}-${id}`);
    assert.equal(await p.evaluate(() => location.hash), `#${a}-${id}`);
    const next = p.locator(`#${a}-${id} .rd-pager a.primary`), to = await next.getAttribute('data-open');
    await next.scrollIntoViewIfNeeded(); await next.tap(); await on(`${a}-${to}`);
    await p.goBack(); await p.waitForFunction((x) => !document.getElementById(x).hidden, `${a}-${id}`);
    await p.goto('about:blank'); await p.goto(`${SITE}/${dir}/index.html#${a}-${deep}`, { waitUntil: 'load' }); await on(`${a}-${deep}`);
    assert.deepEqual(p.errors, [], dir);
  }
  await finish(p);
});

check('reading on a desktop: no line is longer than about 85 letters or 46 Chinese characters, in the chapters and in the handbook', async () => {
  // letters in the fullest line of the longest paragraphs, and how wide the text is in units of its own size
  const fullest = (sel) => { let top = 0, em = 0; for (const el of [...document.querySelectorAll(sel)].filter((e) => e.offsetParent && e.innerText.length > 160).slice(0, 8)) { const r = document.createRange(), w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), by = {}; for (let n; (n = w.nextNode());) { if (n.parentElement.closest('math')) continue; for (let i = 0; i < n.length; i++) { r.setStart(n, i); r.setEnd(n, i + 1); const q = r.getClientRects()[0]; if (q?.width) { const k = Math.round(q.bottom / 12); by[k] = (by[k] || 0) + 1; } } } top = Math.max(top, ...Object.values(by)); em = Math.max(em, el.getBoundingClientRect().width / parseFloat(getComputedStyle(el).fontSize)); } return { letters: top, em }; };
  const p = await open({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  for (const [path, sel] of [['/dft/index.html?lang=en#c-ks', '.chm-prose p, .chm-gist p'], ['/photochem/index.html?lang=en#c-marcus', '.chm-prose p, .chm-gist p'], ['/manual/index.html?lang=en', '#guide-article p'], ['/dft/index.html?lang=zh#c-ks', '.chm-prose p'], ['/manual/index.html?lang=zh', '#guide-article p']]) {
    await go(p, path); await p.waitForFunction(() => !document.documentElement.dataset.i18n && getComputedStyle(document.body).visibility === 'visible' && document.querySelector('.chm-topic, #guide-toc button')); // hidden text has no lines
    if (path.startsWith('/manual')) { await p.evaluate(() => document.querySelectorAll('#guide-toc button')[1].click()); await p.waitForTimeout(300); }
    const n = await p.evaluate(fullest, sel);
    if (path.includes('lang=en')) assert.ok(n.letters > 50 && n.letters <= 88, `${path}: ${n.letters} letters in a line`); else assert.ok(n.em > 30 && n.em <= 46.1, `${path}: ${n.em.toFixed(1)} em wide`);
  }
  assert.ok(await p.evaluate(() => [...document.querySelectorAll('#guide-article p')].filter((e) => e.offsetParent && !e.closest('table')).every((e) => e.getBoundingClientRect().width <= 44.5 * parseFloat(getComputedStyle(e).fontSize) + 47)), 'handbook paragraphs are at most 44 em wide');
  await finish(p);
});

check('formula code: no k_ISC or e^{−S} is left in a chapter, its demos, menus and questions, in both languages', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  for (const [path, ids] of [['/photochem/index.html', ['jablonski', 'marcus', 'tadf']], ['/dft/index.html', ['why', 'hk', 'errors']], ['/em/index.html', ['dielectrics', 'relaxation']], ['/chemistry/electrochem/index.html', ['kinetics']]]) for (const lang of ['zh', 'en']) {
    await go(p, `${path}?lang=${lang}`); await p.waitForFunction(() => document.querySelector('.chm-topic') && !document.documentElement.dataset.i18n);
    for (const id of ids) {
      await p.selectOption('#chm-select', id); await startDemos(p); await p.waitForTimeout(150);
      const raw = await p.evaluate(() => { const out = [], w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) if (/\^\{|(?<![A-Za-z_])[A-Za-zα-ωΑ-Ω]_[A-Za-z0-9{]/.test(n.data) && !n.parentElement.closest('math,code,pre,script,style,.fs-refs,a[href^="http"]:not(.rd-end a)')) out.push(n.data.trim().slice(0, 60)); return out; });
      assert.deepEqual(raw, [], `${path} ${lang} ${id}`);
    }
    assert.ok(await p.locator('.fs-demo sub').count() > 0, `${path} ${lang}: set as subscripts instead`);
  }
  await p.evaluate(() => localStorage.setItem('chemhub-lang', 'zh'));
  await finish(p);
});

check('chapter readers: arrow keys walk through the answers and Space chooses, an address puts the focus on its chapter, Back closes an open citation, long formulas and values keep to their place', async () => {
  const p = await open({ viewport: { width: 1280, height: 860 }, reducedMotion: 'reduce' });
  // an address: the page is hidden for a moment while it is drawn, the focus still has to arrive
  for (const [path, id] of [['/dft/index.html#c-ks', 'chm-topic-h'], ['/ai-math/index.html#t-20', 'aim-topic-h']]) { await p.goto('about:blank'); await p.goto(SITE + path, { waitUntil: 'load' }); await p.waitForFunction((x) => document.activeElement.id === x, id); }
  await p.goto('about:blank'); await p.goto(`${SITE}/quantum/physics/index.html#c-ent`, { waitUntil: 'load' }); await p.waitForFunction(() => document.activeElement.closest('.fm-panel')?.id === 'c-ent');
  // a part of the page that a script draws
  await p.goto('about:blank'); await p.goto(`${SITE}/dft/index.html#chm-quiz`, { waitUntil: 'load' }); await p.waitForFunction(() => { const t = document.querySelector('#chm-quiz').getBoundingClientRect().top; return t > -4 && t < innerHeight / 2; });
  // keyboard: passing an answer is not choosing it; after the second wrong one the focus is on the explanation, not lost
  await p.goto('about:blank'); await p.goto(`${SITE}/dft/index.html#c-ks`, { waitUntil: 'load' }); await p.waitForSelector('.rd-end .chm-q');
  const a = await p.evaluate(() => window.MOLASTRIA_DFT.index.quiz[Number(document.querySelector('.rd-end .chm-q').dataset.q)].a), on = () => p.evaluate(() => [...document.querySelectorAll('.rd-end .chm-q input')].indexOf(document.activeElement));
  await p.locator('.rd-end .chm-q input').first().focus();
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowUp');
  assert.equal(await on(), 1); assert.equal(await p.locator('.rd-end .chm-q input:checked').count(), 0, 'nothing chosen yet'); assert.equal(await p.isVisible('.rd-end .chm-why'), false);
  for (let left = 2; left;) { if (await on() !== a) { await p.keyboard.press('Space'); left--; } if (left) await p.keyboard.press('ArrowDown'); }
  await p.waitForFunction(() => document.activeElement.matches('.rd-end .chm-why')); assert.equal(await p.locator('.rd-end .chm-q .is-right').count(), 1);
  // Back while a citation is open: the sentence is gone, so is its card
  await p.click('.chm-topic .chm-pager a.primary'); await p.waitForFunction(() => document.querySelector('.chm-topic-n').textContent === '04');
  await p.locator('.chm-prose a[data-ref]').first().click(); await p.waitForSelector('.rd-cite:not([hidden])');
  await p.goBack(); await p.waitForFunction(() => document.querySelector('.chm-topic-n').textContent === '03' && document.querySelector('.rd-cite').hidden);
  // a long value in a readout leaves its name room (it used to squeeze the name to one character a line)
  await p.goto(`${SITE}/optics/index.html#c-interference`, { waitUntil: 'load' }); await p.waitForSelector('#demo-michelson'); await startDemos(p); await p.waitForFunction(() => document.querySelector('#demo-michelson .fs-readout dt'));
  assert.ok(await p.evaluate(() => { const box = document.querySelector('#demo-michelson .fs-readout'); return [...box.querySelectorAll('dt')].every((t) => t.getBoundingClientRect().width > box.getBoundingClientRect().width * 0.3); }), 'the names in a readout keep a third of its width');
  await finish(p);
  const q = await open({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  for (const dir of ['optics', 'macro', 'catalysts']) {
    await q.goto(`${SITE}/${dir}/index.html`, { waitUntil: 'load' }); await q.waitForSelector('#chm-quiz-list .chm-q');
    await q.evaluate(async () => { for (const x of document.querySelectorAll('#chm-quiz-list .chm-q')) for (const i of x.querySelectorAll('input')) { if (i.disabled || x.querySelector('.is-right')) break; i.click(); await new Promise((r) => setTimeout(r, 4)); } });
    assert.equal(await q.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, `${dir}: every answer open, no sideways scrolling`);
  }
  await finish(q);
  // a phone on its side: no room for a card above or below the sentence, so it comes from the bottom edge
  const r = await open({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  await r.goto(`${SITE}/dft/index.html#c-ks`, { waitUntil: 'load' }); const c = r.locator('.chm-prose a[data-ref]').nth(3); await c.waitFor(); await c.scrollIntoViewIfNeeded(); await c.tap();
  await r.waitForSelector('.rd-cite.is-sheet:not([hidden])'); assert.ok(await r.evaluate(() => { const b = document.querySelector('.rd-cite').getBoundingClientRect(); return b.top > 60 && Math.abs(innerHeight - b.bottom) <= 1; }));
  await finish(r);
});

// The round trip itself (open, go on, another device) is in "reading record: a chapter read in the interactive reader …"; here are its edges.
check('reading record: looking at a page records nothing, the chapter it opens by itself counts at its end, AI maths takes part, and a page without storage still reads', async () => {
  const p = await open({ reducedMotion: 'reduce' });
  const rec = () => p.evaluate(() => JSON.parse(localStorage.getItem('molastria-read') || 'null'));
  await go(p, '/tensor/index.html'); await p.waitForSelector('.chm-topic'); await p.waitForTimeout(150);
  assert.equal(await rec(), null, 'looking at the page is not reading');
  await bringTo(p, '.chm-pager', 500);
  await p.waitForFunction(() => /"strong"/.test(localStorage.getItem('molastria-read')));
  assert.deepEqual((await rec()).s, { tensor: { done: ['strong'], open: {} } });
  await p.evaluate(() => { const r = JSON.parse(localStorage.getItem('molastria-read')); r.s['ai-math'] = { done: ['01', '02'], open: {} }; localStorage.setItem('molastria-read', JSON.stringify(r)); });
  await go(p, '/ai-math/index.html'); await p.waitForSelector('.rd-start');
  assert.equal(await p.locator('.aim-card.is-seen').count(), 2); assert.match(await text(p, '.rd-start'), /接着读 03/);
  await finish(p);
  const off = await open({ init: () => { for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(window, k, { get() { throw new DOMException('denied', 'SecurityError'); } }); } });
  await off.goto(`${SITE}/dft/index.html#c-ks`, { waitUntil: 'load' }); await off.waitForSelector('.chm-gist'); await off.click('.chm-pager a.primary');
  await off.waitForFunction(() => document.querySelector('.chm-topic-n').textContent === '04');
  await finish(off);
});
// ── end of chapter readers ──

// ── run ─────────────────────────────────────────────────────────────────
let failed = 0;
// One local account fixture for every CI shard. Sharing one database across the
// full suite used up the hourly sign-in allowance before compute, chat and vault.
// Partition before matching names so filtered runs keep the same fixtures.
const parts = Number(shard[2]) === 1 ? 6 : Number(shard[2]);
const batches = new Map();
for (const [i, check] of checks.entries()) {
  const part = i % parts;
  if (Number(shard[2]) > 1 && part !== Number(shard[1]) - 1) continue;
  if (only.length && !only.some(term => check[0].toLowerCase().includes(term))) continue;
  if (!batches.has(part)) batches.set(part, []);
  batches.get(part).push(check);
}
if (!batches.size) throw new Error('Empty browser test shard');
const count = [...batches.values()].reduce((sum, batch) => sum + batch.length, 0);
console.log(`Running ${count} of ${checks.length} browser checks (shard ${shard[0]})`);
for (const batch of batches.values()) await runBatch(batch);

async function runBatch(selected) {
  const listeners = await startServers({ python: UMA_PY });
  ({ site: SITE, api: API } = listeners);
  try {
    for (let i = 0; REAL && i < 120; i++) { // server.py --fake takes a few seconds to import RDKit and ASE
      if ((await (await fetch(`${API}/uma/health`, { headers: { Origin: SITE } })).json().catch(() => ({}))).online) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    if (REAL) console.log(`models checks run against tools/uma-server/server.py --fake (${UMA_PY})`);
    const executablePath = process.env.E2E_CHROME;
    // Linux CI and headless macOS use the CPU backend. E2E_SOFTWARE_GL=0 exercises the system GPU.
    const softwareGL = process.env.E2E_SOFTWARE_GL ?? (process.env.CI || process.platform === 'darwin' ? '1' : '0');
    const argsGL = softwareGL !== '0' ? ['--use-gl=angle', '--use-angle=swiftshader'] : [];
    browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel: 'chrome' }), headless: true, args: argsGL });
    for (const [name, fn] of selected) {
      try { await fn(); console.log(`ok   ${name}`); }
      catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e.stack || e.message).split('\n').slice(0, 24).join('\n     ')}`); }
      finally { await Promise.allSettled(browser.contexts().map((context) => context.close())); }
    }
  } finally {
    try { await browser?.close(); } finally { await listeners.close(); }
  }
}
console.log(failed ? `\n${failed} failed` : '\nall passed');
process.exit(failed ? 1 : 0);
