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
    directives.set(name.toLowerCase(), values);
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
  assert.deepEqual(dirs.get('default-src'), ["'self'"]);
  assert.deepEqual(dirs.get('object-src'), ["'none'"]);
  assert.deepEqual(dirs.get('base-uri'), ["'self'"]);

  // script-src must never allow unsafe-inline (inline scripts use Tauri compile-time hashes)
  const scriptSrc = dirs.get('script-src') || [];
  assert.ok(scriptSrc.includes("'self'"), "script-src must include 'self'");
  assert.ok(!scriptSrc.includes("'unsafe-inline'"), "script-src must not include 'unsafe-inline'");
  assert.ok(scriptSrc.includes('https://cdnjs.cloudflare.com'), 'script-src must allow cdnjs.cloudflare.com');
  assert.ok(scriptSrc.includes('https://cdn.jsdelivr.net'), 'script-src must allow cdn.jsdelivr.net');
  assert.ok(scriptSrc.includes('https://molastria.com'), 'script-src must allow molastria.com');

  // style-src & font-src
  const styleSrc = dirs.get('style-src') || [];
  assert.ok(styleSrc.includes('https://fonts.googleapis.com'), 'style-src must allow fonts.googleapis.com');
  assert.ok(styleSrc.includes('https://cdnjs.cloudflare.com'), 'style-src must allow cdnjs.cloudflare.com');
  const fontSrc = dirs.get('font-src') || [];
  assert.ok(fontSrc.includes('https://fonts.gstatic.com'), 'font-src must allow fonts.gstatic.com');

  // frame-src
  const frameSrc = dirs.get('frame-src') || [];
  assert.ok(frameSrc.includes("'self'"), "frame-src must include 'self'");
  assert.ok(frameSrc.includes('https://molastria.com'), 'frame-src must allow molastria.com for research-atlas');

  // img-src & connect-src (including blob:/data: for save.rs & uploads, MolAstria API, and local AI servers)
  const imgSrc = dirs.get('img-src') || [];
  assert.ok(imgSrc.includes('blob:') && imgSrc.includes('data:'), 'img-src must allow blob: and data:');

  const connectSrc = dirs.get('connect-src') || [];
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
    assert.ok(connectSrc.includes(required), `connect-src must include ${required}`);
  }
});

test('staged HTML pages in public/ contain no inline event handlers', () => {
  const htmlFiles = walkHtml(publicDir);
  assert.ok(htmlFiles.length > 0, 'expected staged HTML files in public/');
  const handlerRe = /\s(on[a-z]+)\s*=\s*(["'])([\s\S]*?)\2/gi;
  const violations = [];
  for (const file of htmlFiles) {
    const html = readFileSync(file.full, 'utf8');
    // Strip <script> and <style> blocks so JS strings are not mistaken for HTML attributes
    const stripped = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
    let match;
    handlerRe.lastIndex = 0;
    while ((match = handlerRe.exec(stripped)) !== null) {
      violations.push(`${file.rel}: ${match[1]}=${match[2]}${match[3].slice(0, 40)}${match[2]}`);
    }
  }
  assert.deepEqual(violations, [], `Found inline HTML event handlers:\n${violations.join('\n')}`);
});
