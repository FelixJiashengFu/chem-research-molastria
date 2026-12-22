import test from 'node:test';
import { elements } from './e2e/markup.mjs';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const tauriConfPath = join(root, 'desktop', 'src-tauri', 'tauri.conf.json');
const publicDir = join(root, 'public');
const STAGE_LEAVE_OUT = new Set(['watch', 'research-atlas/app']);

function parseCsp(csp) {
  const directives = new Map();
  for (const raw of csp.split(';')) {
    const part = raw.trim();
    if (!part) continue;
    const [name, ...values] = part.split(/\s+/);
    const id = name.toLowerCase();
    assert.ok(!directives.has(id), 'duplicate CSP directive ' + id);
    directives.set(id, new Set(values));
  }
  return directives;
}

function walkHtml(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const rel = relative(publicDir, full).split(sep).join('/');
    if (STAGE_LEAVE_OUT.has(rel)) continue;
    if (entry.isDirectory()) walkHtml(full, out);
    else if (rel.endsWith('.html')) out.push({ full, rel });
  }
  return out;
}

test('tauri.conf.json defines a restrictive non-null CSP', () => {
  const conf = JSON.parse(readFileSync(tauriConfPath, 'utf8'));
  const csp = conf?.app?.security?.csp;
  assert.equal(typeof csp, 'string', 'app.security.csp must be a non-null string');
  assert.ok(csp.trim().length > 0, 'app.security.csp must not be empty');

  const dirs = parseCsp(csp);

  // Core restrictive baseline
  assert.deepEqual([...dirs.get('default-src')], ["'self'"]);
  assert.deepEqual([...dirs.get('object-src')], ["'none'"]);
  assert.deepEqual([...dirs.get('base-uri')], ["'self'"]);

  // script-src must never allow unsafe-inline (inline scripts use Tauri compile-time hashes)
  const scriptSrc = dirs.get('script-src') || new Set();
  assert.ok(scriptSrc.has("'self'"), "script-src must include 'self'");
  assert.ok(!scriptSrc.has("'unsafe-inline'"), "script-src must not include 'unsafe-inline'");
  assert.ok(scriptSrc.has('https://cdnjs.cloudflare.com'), 'script-src must allow cdnjs.cloudflare.com');
  assert.ok(scriptSrc.has('https://cdn.jsdelivr.net'), 'script-src must allow cdn.jsdelivr.net');
  assert.ok(scriptSrc.has('https://molastria.com'), 'script-src must allow molastria.com');

  // style-src & font-src
  const styleSrc = dirs.get('style-src') || new Set();
  assert.ok(styleSrc.has('https://fonts.googleapis.com'), 'style-src must allow fonts.googleapis.com');
  assert.ok(styleSrc.has('https://cdnjs.cloudflare.com'), 'style-src must allow cdnjs.cloudflare.com');
  const fontSrc = dirs.get('font-src') || new Set();
  assert.ok(fontSrc.has('https://fonts.gstatic.com'), 'font-src must allow fonts.gstatic.com');

  // frame-src
  const frameSrc = dirs.get('frame-src') || new Set();
  assert.ok(frameSrc.has("'self'"), "frame-src must include 'self'");
  assert.ok(frameSrc.has('https://molastria.com'), 'frame-src must allow molastria.com for research-atlas');

  // img-src & connect-src (including blob:/data: for save.rs & uploads, MolAstria API, and local AI servers)
  const imgSrc = dirs.get('img-src') || new Set();
  assert.ok(imgSrc.has('blob:') && imgSrc.has('data:'), 'img-src must allow blob: and data:');

  const connectSrc = dirs.get('connect-src') || new Set();
  for (const required of [
    "'self'",
    'blob:',
    'data:',
    'https://molastria.com',
    'https://api.molastria.com',
    'wss://api.molastria.com',
    'http://localhost:*',
    'http://127.0.0.1:*',
  ]) {
    assert.ok(connectSrc.has(required), `connect-src must include ${required}`);
  }
});

test('staged HTML pages in public/ contain no inline event handlers', () => {
  const htmlFiles = walkHtml(publicDir);
  assert.ok(htmlFiles.length > 0, 'expected staged HTML files in public/');
  const violations = [];
  for (const file of htmlFiles) {
    for (const { tagName, attrs } of elements(readFileSync(file.full, 'utf8'))) {
      for (const { name } of attrs) {
        if (/^on[a-z]+$/i.test(name)) violations.push(file.rel + ' <' + tagName + '> ' + name);
      }
    }
  }
  assert.deepEqual(violations, [], `Found inline HTML event handlers:\n${violations.join('\n')}`);
});
