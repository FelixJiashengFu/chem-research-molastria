// Exercise the actual service worker on a disposable loopback origin.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { chromium } from 'playwright-core';

const files = new Map([
  ...['index.html','dance.css','dance.js','engine.js','runtime.js','plot.js'].map(f =>
    ['/dance/'+f, [f.endsWith('.js') ? 'text/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8', 'dance/'+f]]),
  ['/shared-nav.js', ['text/javascript','shared-nav.js']],
  ['/shared-nav.css', ['text/css','shared-nav.css']],
  ['/particles/particles-presets.js', ['text/javascript','particles/particles-presets.js']],
  ['/sw.js', ['text/javascript', 'sw.js']],
  ['/i18n.js', ['text/javascript', 'i18n.js']],
  ['/i18n/en-core.js', ['text/javascript', 'i18n/en-core.js']],
  ['/i18n/en-home.js', ['text/javascript', 'i18n/en-home.js']],
  ['/offline.html', ['text/html', 'offline.html']],
].map(([path, [type, file]]) => [path, [type, readFileSync(new URL(`../../public/${file}`, import.meta.url))]]));
let chapterStatus = 200;
const hits = new Map();
const bigPayload = 'x'.repeat(1024 * 1024 + 64);
const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { pathname } = new URL(req.url, 'http://localhost');
  hits.set(pathname, (hits.get(pathname) || 0) + 1);
  if (files.has(pathname)) {
    const [type, body] = files.get(pathname);
    res.writeHead(200, { 'Content-Type': type }).end(body);
  } else if (pathname === '/assets/lesson.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' }).end('window.lesson = "cached script";');
  } else if (pathname === '/assets/html-fallback.js') {
    res.writeHead(200, { 'Content-Type': 'text/html' }).end('<h1>Wrong response</h1>');
  } else if (pathname === '/assets/replay.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' }).end('window.replay = "replayed";');
  } else if (pathname === '/assets/big.json') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(bigPayload) }).end(bigPayload);
  } else if (pathname === '/chapter/' || pathname === '/chapter/index.html') {
    res.writeHead(chapterStatus, { 'Content-Type': 'text/html' })
      .end(`<h1>${chapterStatus === 200 ? 'Cached chapter' : `Origin ${chapterStatus}`}</h1>`);
  } else if (pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' }).end('<h1>PWA test</h1>');
  } else {
    res.writeHead(404).end();
  }
});

server.listen(0, '127.0.0.1');
await once(server, 'listening');
const site = `http://127.0.0.1:${server.address().port}`;
const executablePath = process.env.E2E_CHROME;
let browser;
try {
  browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel: 'chrome' }), headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(site);
  // The normal shared navigation deliberately skips automatic registration on loopback.
  await page.evaluate(() => navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready));
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  const cached = (path) => page.waitForFunction(async (key) => Boolean(await caches.match(key)), path);
  await cached('/i18n.js');
  await cached('/i18n/en-core.js');
  const homeChunk = await page.evaluate(() => fetch('/i18n/en-home.js').then((r) => r.text()));
  assert.match(homeChunk, /__CHEM_I18N_CHUNKS__/);
  await cached('/i18n/en-home.js');
  await page.goto(`${site}/chapter/`);
  await cached('/chapter/index.html');
  const lesson = () => page.evaluate(() => fetch('/assets/lesson.js').then((r) => r.text()));
  assert.match(await lesson(), /cached script/);
  await cached('/assets/lesson.js');
  assert.equal(hits.get('/assets/lesson.js'), 1, 'first fetch hits origin once');

  // Cache-first: a second fetch of a cached static asset must not contact the origin.
  assert.match(await lesson(), /cached script/);
  await page.waitForTimeout(150);
  assert.equal(hits.get('/assets/lesson.js'), 1, 'cached static asset triggers zero origin refetches');

  chapterStatus = 503;
  await page.goto(`${site}/chapter/?lang=en`);
  assert.equal(await page.locator('h1').textContent(), 'Cached chapter');
  chapterStatus = 404;
  assert.equal((await page.goto(`${site}/chapter/`)).status(), 404);

  // Cache miss returning 200 text/html for a .js URL must not populate ASSETS.
  const htmlFallback = await page.evaluate(() => fetch('/assets/html-fallback.js').then((r) => r.text()));
  assert.match(htmlFallback, /Wrong response/);
  assert.equal(hits.get('/assets/html-fallback.js'), 1);
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(async () => Boolean(await caches.match('/assets/html-fallback.js'))), false, 'HTML fallback must not be cached in ASSETS');

  // First-visit replay: skip precached/already-cached URLs, cache missing assets, skip oversized payloads.
  const i18nBefore = hits.get('/i18n.js') || 0;
  const i18nEnBefore = hits.get('/i18n/en-core.js') || 0;
  await page.evaluate(() => navigator.serviceWorker.controller.postMessage({
    cache: ['/dance/engine.js', '/i18n.js', '/i18n/en-core.js', '/assets/lesson.js', '/assets/replay.js', '/assets/replay.js', '/assets/big.json'],
  }));
  await cached('/assets/replay.js');
  await cached('/dance/engine.js');
  await page.waitForTimeout(150);
  assert.equal(hits.get('/i18n.js') || 0, i18nBefore, 'precached /i18n.js is not refetched on replay');
  assert.equal(hits.get('/i18n/en-core.js') || 0, i18nEnBefore, 'precached /i18n/en-core.js is not refetched on replay');
  assert.equal(hits.get('/assets/lesson.js'), 1, 'already-cached asset is not refetched on replay');
  assert.equal(hits.get('/assets/replay.js'), 1, 'duplicate replay URL is fetched once');
  assert.equal(await page.evaluate(async () => Boolean(await caches.match('/assets/big.json'))), false, 'oversized payload is skipped during background replay');

  await page.goto(site+'/dance/index.html');
  await page.locator('#play:enabled').waitFor();
  await cached('/dance/index.html');
  await cached('/dance/dance.js');
  const stopped = once(server, 'close');
  server.close();
  server.closeAllConnections();
  await stopped;
  await page.goto(site+'/dance/?lang=en');
  await page.locator('#step:enabled').click();
  await page.locator('#frame').filter({hasText:'2 / 2'}).waitFor();
  assert.match(await page.locator('#system').textContent(), /392/);
  await page.goto(`${site}/chapter/index.html?lang=en`);
  assert.equal(await page.locator('h1').textContent(), 'Cached chapter');
  assert.match(await lesson(), /cached script/);
  await page.goto(`${site}/unvisited/?lang=en`);
  assert.equal(await page.locator('h1').innerText(), 'You are offline');
  await page.evaluate(() => localStorage.setItem('chemhub-lang', 'en'));
  await page.goto(`${site}/unvisited/?lang=zh`);
  assert.equal(await page.locator('h1').innerText(), '现在没有网络');
  console.log('PWA: cache-first static assets, replay dedupe, offline pages, status fallback, 404 and HTML asset rejection passed');
} finally {
  await browser?.close();
  server.close();
}
