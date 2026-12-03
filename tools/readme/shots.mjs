// README media: screenshots of the live pages and the banner, written to docs/media/readme/ as WebP.
//
//   npm ci --prefix tools/e2e          # once: playwright-core (uses the installed Chrome)
//   node tools/readme/shots.mjs        # every shot in SHOTS plus the banner
//   node tools/readme/shots.mjs nmr    # only shots whose name contains "nmr"
//
// The pages are served from public/ by a small static server in this file, so no deno is needed. Libraries the
// pages load on demand (3Dmol, three.js, RDKit, OpenChemLib …) come from jsDelivr, so the machine needs that host.
// Calls to the account service are answered as "offline". Screens are 1440 × 900 CSS px at 2× and saved as WebP
// at 1600 px wide (the banner at 2560 px), encoded by the browser itself (canvas.toBlob), so nothing else is needed.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const OUT = join(ROOT, 'docs/media/readme');
const require = createRequire(join(ROOT, 'tools/e2e/package.json'));
const { chromium } = require('playwright-core');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.mp4': 'video/mp4', '.webmanifest': 'application/manifest+json', '.xml': 'application/xml', '.txt': 'text/plain; charset=utf-8', '.glb': 'model/gltf-binary', '.zip': 'application/zip', '.jdx': 'text/plain', '.pdb': 'text/plain', '.cif': 'text/plain', '.xyz': 'text/plain', '.log': 'text/plain', '.out': 'text/plain', '.molden': 'text/plain' };

const serve = (dir, port) => new Promise((done) => {
  const server = createServer(async (req, res) => {
    try {
      let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (path.endsWith('/')) path += 'index.html';
      const file = normalize(join(dir, path));
      if (!file.startsWith(dir)) throw new Error('outside');
      const s = await stat(file).catch(() => null);
      const real = s?.isDirectory() ? join(file, 'index.html') : file;
      const body = await readFile(real);
      res.writeHead(200, { 'content-type': TYPES[extname(real)] || 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('not found'); }
  });
  server.listen(port, '127.0.0.1', () => done(server));
});

// Each shot: name (file name, starts with its group), path (from the site root, may carry ?query and #hash), and
// options: theme 'light' | 'dark' (default light), lang 'en' (default Chinese), store { localStorage key: value } seeded
// before the first load, steps: async (page) => {…} run after load (click, scroll, fill…), wait (ms after the steps,
// default 1600), clip (CSS selector: capture just that element), full (whole page height), width / height (viewport in
// CSS px, default 1440 × 900), outWidth (px of the saved WebP, default 1600), quality (0–1, default 0.82).
export const SHOTS = [];
const shot = (name, path, o = {}) => SHOTS.push({ name, path, theme: 'light', wait: 1600, ...o });

// The lists live in shots/<group>.mjs (one file per header group, names start with the group) so they can be
// edited without touching the machinery here.
for (const group of ['discover', 'learn', 'explore', 'models', 'tools', 'extra']) {
  const { default: define } = await import(`./shots/${group}.mjs`);
  define(shot);
}

const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
let PORT = 0;

const main = async () => {
  await mkdir(OUT, { recursive: true });
  const server = await serve(PUBLIC, 0);
  PORT = server.address().port;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const failures = [];
  try {
    const todo = SHOTS.filter((s) => !only.length || only.some((o) => s.name.includes(o)));
    for (const s of todo) {
      const t0 = Date.now();
      try {
        await take(browser, s);
        console.log(`ok   ${s.name}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
      } catch (err) {
        failures.push(s.name);
        console.log(`FAIL ${s.name}: ${err.message.split('\n')[0]}`);
      }
    }
    // The banner is drawn from the screenshots above, so it comes last (or alone: node tools/readme/shots.mjs banner).
    if (!only.length || only.includes('banner')) {
      for (const theme of ['light', 'dark']) {
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 2, colorScheme: theme });
        const page = await ctx.newPage();
        await page.goto(`${pathToFileURL(join(ROOT, 'tools/readme/banner.html')).href}?theme=${theme}`, { waitUntil: 'networkidle' });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(600);
        const png = await page.screenshot({ type: 'png' });
        await writeFile(join(OUT, `banner-${theme}.webp`), await toWebp(ctx, png, 2560, 0.86));
        await ctx.close();
        console.log(`ok   banner-${theme}`);
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  if (failures.length) { console.log(`\n${failures.length} failed: ${failures.join(', ')}`); process.exitCode = 1; }
};

const take = async (browser, s) => {
  const width = s.width || 1440, height = s.height || 900;
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: s.theme, locale: s.lang === 'en' ? 'en-US' : 'zh-CN' });
  await ctx.addInitScript(({ theme, store }) => {
    try {
      if (!sessionStorage.getItem('readme-seeded')) {
        sessionStorage.setItem('readme-seeded', '1');
        localStorage.setItem('chemhub-theme', theme);
        localStorage.setItem('molastria-dl-folded', '1');
        localStorage.setItem('molastria-entrance', '1');
        sessionStorage.setItem('molastria-entrance', '1');
        for (const [k, v] of Object.entries(store || {})) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
      }
    } catch { /* ignore */ }
  }, { theme: s.theme, store: s.store });
  // The account service is not part of a screenshot: answer every call as offline so pages show their resting state.
  await ctx.route(/^https:\/\/api\.molastria\.com\//, (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"offline"}' }));
  await ctx.route(/static\.cloudflareinsights\.com/, (r) => r.abort());
  const page = await ctx.newPage();
  const url = `http://127.0.0.1:${PORT}/${s.path}${s.lang === 'en' ? (s.path.includes('?') ? '&' : '?') + 'lang=en' : ''}`;
  // A hash goes after the query string.
  const fixed = url.replace(/^(.*?)(#[^?]*)(\?lang=en)$/, '$1$3$2');
  await page.goto(fixed, { waitUntil: 'networkidle', timeout: 90000 }).catch(() => page.waitForLoadState('load'));
  await page.addStyleTag({ content: '.cr-dl,.cr-dl-space,.pet-buddy,#pet-buddy{display:none!important} *{caret-color:transparent!important}' });
  if (s.steps) await s.steps(page);
  await page.waitForTimeout(s.wait);
  let png;
  if (s.clip) {
    const el = page.locator(s.clip).first();
    await el.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    png = await el.screenshot({ type: 'png', animations: 'allow' });
  } else if (s.full) {
    png = await page.screenshot({ type: 'png', fullPage: true, animations: 'allow' });
  } else {
    png = await page.screenshot({ type: 'png', animations: 'allow' });
  }
  const webp = await toWebp(ctx, png, s.outWidth || 1600, s.quality || 0.82);
  await writeFile(join(OUT, `${s.name}.webp`), webp);
  await ctx.close();
};

// Encode in the browser: draw the PNG on a canvas scaled to outWidth and export WebP.
const toWebp = async (ctx, png, outWidth, quality) => {
  const p = await ctx.newPage();
  await p.setContent('<canvas></canvas>');
  const b64 = await p.evaluate(async ({ data, outWidth, quality }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${data}`;
    await img.decode();
    const w = Math.min(outWidth, img.naturalWidth), h = Math.round(img.naturalHeight * (w / img.naturalWidth));
    const c = document.querySelector('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, w, h);
    const blob = await new Promise((r) => c.toBlob(r, 'image/webp', quality));
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  }, { data: png.toString('base64'), outWidth, quality });
  await p.close();
  return Buffer.from(b64, 'base64');
};

if (process.argv[1] && fileURLToPath(import.meta.url) === normalize(process.argv[1])) main();
