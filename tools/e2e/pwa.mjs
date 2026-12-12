// Exercise the actual service worker on a disposable loopback origin.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { chromium } from 'playwright-core';

const files = new Map([
  ['/sw.js', ['text/javascript', 'sw.js']],
  ['/i18n.js', ['text/javascript', 'i18n.js']],
  ['/i18n/en-core.js', ['text/javascript', 'i18n/en-core.js']],
  ['/i18n/en-home.js', ['text/javascript', 'i18n/en-home.js']],
  ['/offline.html', ['text/html', 'offline.html']],
].map(([path, [type, file]]) => [path, [type, readFileSync(new URL(`../../public/${file}`, import.meta.url))]]));
let chapterStatus = 200;
let htmlInsteadOfScript = false;
const server = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { pathname } = new URL(req.url, 'http://localhost');
  if (files.has(pathname)) {
    const [type, body] = files.get(pathname);
    res.writeHead(200, { 'Content-Type': type }).end(body);
  } else if (pathname === '/assets/lesson.js') {
    const type = htmlInsteadOfScript ? 'text/html' : 'text/javascript';
    res.writeHead(200, { 'Content-Type': type }).end(htmlInsteadOfScript ? '<h1>Wrong response</h1>' : 'window.lesson = "cached script";');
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

  chapterStatus = 503;
  await page.goto(`${site}/chapter/?lang=en`);
  assert.equal(await page.locator('h1').textContent(), 'Cached chapter');
  chapterStatus = 404;
  assert.equal((await page.goto(`${site}/chapter/`)).status(), 404);

  htmlInsteadOfScript = true;
  const refresh = once(server, 'request');
  assert.match(await lesson(), /cached script/);
  const [request, response] = await refresh;
  assert.equal(request.url, '/assets/lesson.js');
  if (!response.writableFinished) await once(response, 'finish');

  const stopped = once(server, 'close');
  server.close();
  server.closeAllConnections();
  await stopped;
  await page.goto(`${site}/chapter/index.html?lang=en`);
  assert.equal(await page.locator('h1').textContent(), 'Cached chapter');
  assert.match(await lesson(), /cached script/);
  await page.goto(`${site}/unvisited/?lang=en`);
  assert.equal(await page.locator('h1').innerText(), 'You are offline');
  await page.evaluate(() => localStorage.setItem('chemhub-lang', 'en'));
  await page.goto(`${site}/unvisited/?lang=zh`);
  assert.equal(await page.locator('h1').innerText(), '现在没有网络');
  console.log('PWA: bilingual assets, offline pages, status fallback, 404 and HTML asset recovery passed');
} finally {
  await browser?.close();
  server.close();
}
