import test from 'node:test';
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
    directives.set(name.toLowerCase(), new Set(values));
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

function findInlineEventHandlers(html) {
  const handlerRe = /\s(on[a-z]+)\s*=\s*(?:(["'])([\s\S]*?)\2|([^\s"'=<>`]+))/gi;
  const found = [];
  const lower = html.toLowerCase();
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;

    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? html.length : end + 3;
      continue;
    }

    const next = html[lt + 1] || '';
    if (!/[a-z]/i.test(next)) {
      const gt = html.indexOf('>', lt + 1);
      i = gt === -1 ? html.length : gt + 1;
      continue;
    }

    let nameEnd = lt + 1;
    while (nameEnd < html.length && /[a-z0-9-]/i.test(html[nameEnd])) nameEnd++;
    const tagName = lower.slice(lt + 1, nameEnd);

    let j = nameEnd;
    let quote = '';
    while (j < html.length) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }

    const attrs = html.slice(nameEnd, j);
    handlerRe.lastIndex = 0;
    let match;
    while ((match = handlerRe.exec(attrs)) !== null) {
      const val = match[3] ?? match[4] ?? '';
      const q = match[2] || '';
      found.push(`${match[1]}=${q}${val.slice(0, 40)}${q}`);
    }

    i = j < html.length ? j + 1 : html.length;
    if (tagName === 'script' || tagName === 'style') {
      const closeTag = `</${tagName}`;
      const closeIdx = lower.indexOf(closeTag, i);
      if (closeIdx === -1) break;
      const closeGt = html.indexOf('>', closeIdx + closeTag.length);
      i = closeGt === -1 ? html.length : closeGt + 1;
    }
  }
  return found;
}

test('tauri.conf.json defines a restrictive non-null CSP', () => {
  const conf = JSON.parse(readFileSync(tauriConfPath, 'utf8'));
  const csp = conf?.app?.security?.csp;
  assert.equal(typeof csp, 'string', 'app.security.csp must be a non-null string');
  assert.ok(csp.trim().length > 0, 'app.security.csp must not be empty');

  const dirs = parseCsp(csp);

  // Core restrictive baseline
  assert.deepEqual([...(dirs.get('default-src') || [])], ["'self'"]);
  assert.deepEqual([...(dirs.get('object-src') || [])], ["'none'"]);
  assert.deepEqual([...(dirs.get('base-uri') || [])], ["'self'"]);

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
    const html = readFileSync(file.full, 'utf8');
    for (const hit of findInlineEventHandlers(html)) {
      violations.push(`${file.rel}: ${hit}`);
    }
  }
  assert.deepEqual(violations, [], `Found inline HTML event handlers:\n${violations.join('\n')}`);
});
