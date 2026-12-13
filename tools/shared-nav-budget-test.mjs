import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUB = path.join(ROOT, 'public');

const RAW_BUDGET_BYTES = 88_000;
const GZIP_BUDGET_BYTES = 33_000;

function readEagerAssets(htmlRelPath) {
  const htmlPath = path.join(PUB, htmlRelPath);
  const html = fs.readFileSync(htmlPath, 'utf8');
  const dir = path.dirname(htmlPath);
  const seen = new Set();
  let total = Buffer.byteLength(html);
  // Only count static <script src="..."> and <link rel="stylesheet" href="..."> tags
  // (exclude inline script string literals such as conditional i18n/en.js loader).
  const tagRe = /<(?:script\b[^>]*\bsrc="([^"]+)"|link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"|link\b[^>]*\bhref="([^"]+)"[^>]*\brel="stylesheet")[^>]*>/gi;
  let m;
  while ((m = tagRe.exec(html))) {
    const rawRef = m[1] || m[2] || m[3] || '';
    const ref = rawRef.split('?')[0].split('#')[0];
    if (!ref || /^(https?:|data:|mailto:|javascript:)/.test(ref)) continue;
    const resolved = path.resolve(dir, ref);
    if (seen.has(resolved) || !fs.existsSync(resolved)) continue;
    seen.add(resolved);
    total += fs.statSync(resolved).size;
  }
  return total;
}

test('public/shared-nav.js stays within raw and gzip-9 byte budgets', () => {
  const navPath = path.join(PUB, 'shared-nav.js');
  const buf = fs.readFileSync(navPath);
  const gz = zlib.gzipSync(buf, { level: 9 });

  assert.ok(
    buf.length <= RAW_BUDGET_BYTES,
    `public/shared-nav.js raw size ${buf.length} B exceeds budget ${RAW_BUDGET_BYTES} B`
  );
  assert.ok(
    gz.length <= GZIP_BUDGET_BYTES,
    `public/shared-nav.js gzip-9 size ${gz.length} B exceeds budget ${GZIP_BUDGET_BYTES} B`
  );
});

test('eager raw payload stays under budget on homepage and open-chem-index', () => {
  const homeBytes = readEagerAssets('index.html');
  const ociBytes = readEagerAssets('open-chem-index/index.html');
  assert.ok(
    homeBytes < 465 * 1024,
    `public/index.html eager raw payload ${(homeBytes / 1024).toFixed(1)} KiB exceeds 465 KiB`
  );
  assert.ok(
    ociBytes < 215 * 1024,
    `public/open-chem-index/index.html eager raw payload ${(ociBytes / 1024).toFixed(1)} KiB exceeds 215 KiB`
  );
});

test('lazy nav chunks exist, parse cleanly, and are kept out of shared-nav.js', () => {
  const chunks = [
    'nav/nav-panels.js',
    'nav/nav-download.js',
    'nav/nav-lang-restore.js',
    'nav/nav-desktop-updater.js',
  ];
  for (const rel of chunks) {
    const full = path.join(PUB, rel);
    assert.ok(fs.existsSync(full), `Missing lazy nav chunk: public/${rel}`);
    const src = fs.readFileSync(full, 'utf8');
    assert.doesNotThrow(() => new vm.Script(src, { filename: rel }), `Syntax error in public/${rel}`);
  }

  const navSrc = fs.readFileSync(path.join(PUB, 'shared-nav.js'), 'utf8');
  assert.doesNotThrow(() => new vm.Script(navSrc, { filename: 'shared-nav.js' }));

  // Ensure heavy on-demand subsystems stay split out of shared-nav.js
  for (const marker of ['SEARCH_INDEX', 'scoreItem', 'cr-arr-glass', 'cr-ap-meter', 'check_update']) {
    assert.ok(
      !navSrc.includes(marker),
      `public/shared-nav.js should not inline lazy subsystem marker "${marker}"`
    );
  }
});

test('service worker cache list and single-file bundler include lazy nav chunks', () => {
  const navSrc = fs.readFileSync(path.join(PUB, 'shared-nav.js'), 'utf8');
  assert.ok(navSrc.includes("link('nav/nav-panels.js')"), 'SW cache list missing nav/nav-panels.js');
  assert.ok(navSrc.includes("link('nav/nav-lang-restore.js')"), 'SW cache list missing nav/nav-lang-restore.js');

  for (const asset of ['nav/nav-panels.css', 'nav/nav-download.js', 'websearch/web-core.js', 'websearch/web.js']) {
    assert.ok(navSrc.includes(`link('${asset}')`), `SW cache list missing ${asset}`);
    assert.ok(fs.existsSync(path.join(PUB, asset)), `Missing offline asset ${asset}`);
  }
  const bundlerSrc = fs.readFileSync(path.join(ROOT, 'tools/bundle-single.ts'), 'utf8');
  for (const asset of ['nav/nav-panels.css', 'nav/nav-download.js', 'websearch/web-core.js', 'websearch/web.js']) {
    assert.ok(bundlerSrc.includes(asset), `Single-file edition missing ${asset}`);
  }
  assert.ok(bundlerSrc.includes('nav/nav-panels.js'), 'tools/bundle-single.ts missing nav/nav-panels.js');
  assert.ok(bundlerSrc.includes('nav/nav-lang-restore.js'), 'tools/bundle-single.ts missing nav/nav-lang-restore.js');
});
