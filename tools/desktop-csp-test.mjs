import test from 'node:test';
import { elements } from './e2e/markup.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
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

// The molecule page asks PubChem and Wikidata straight from the browser; in the desktop app the policy has to let it.
test('every service the molecule page asks is allowed in connect-src', () => {
  const connect = parseCsp(JSON.parse(readFileSync(tauriConfPath, 'utf8')).app.security.csp).get('connect-src');
  const hosts = new Set([...readFileSync(join(publicDir, 'molecule/molecule-core.js'), 'utf8').matchAll(/https:\/\/([\w.-]+)\/(?:rest\/pug|w\/api\.php)/g)].map((m) => m[1]));
  assert.ok(hosts.has('www.wikidata.org') && hosts.has('pubchem.ncbi.nlm.nih.gov'), [...hosts].join(' '));
  for (const host of hosts) assert.ok(connect.has(`https://${host}`), `connect-src must allow https://${host}`);
});

// viewer/cdn-load.js asks a second host for the same pinned file when jsDelivr does not answer.
test('the spare CDN host is allowed wherever jsDelivr is, and its files are checked against a hash', () => {
  const require = createRequire(import.meta.url);
  const cdn = require('../public/viewer/cdn-load.js');
  const dirs = parseCsp(JSON.parse(readFileSync(tauriConfPath, 'utf8')).app.security.csp);
  const main = new URL(cdn.MAIN).origin, spare = new URL(cdn.SPARE).origin;
  const uses = [...dirs].filter(([, values]) => values.has(main)).map(([id]) => id);
  for (const need of ['script-src', 'connect-src', 'style-src', 'worker-src']) assert.ok(uses.includes(need), `${need} must allow ${main}`);
  for (const id of uses) assert.ok(dirs.get(id).has(spare), `${id} allows ${main} but not the spare host ${spare}`);
  assert.ok(dirs.get('script-src').has('blob:'), 'modules from the spare host run from the checked copy, a blob: address');
  assert.ok(cdn.LIMIT <= 12000, 'gives up within 12 s without an answer');
  for (const [file, sha] of Object.entries(cdn.SHA384)) {
    assert.match(file, /^(@[\w-]+\/)?[\w-]+@\d+\.\d+\.\d+\/.+\.(js|json|css)$/, `${file} is a pinned npm file`);
    assert.match(sha, /^[A-Za-z0-9+/]{64}$/, `${file} has a SHA-384 in base64`);
    assert.equal(cdn.mirror(cdn.MAIN + file), cdn.SPARE + file);
  }
  for (const file of ['molstar.js', 'theme/light.css', 'theme/dark.css']) assert.ok(cdn.mirror(require('../public/viewer/molstar-core.js').BASE + file), `Mol* ${file} has a hash`);
  assert.match(cdn.sri(`${cdn.SPARE}kekule@1.0.4/dist/themes/default/kekule.css`), /^sha384-/);
  assert.equal(cdn.sri(`${cdn.MAIN}kekule@1.0.4/dist/themes/default/kekule.css`), '');
  assert.equal(cdn.mirror(`${cdn.MAIN}left-pad@1.3.0/index.js`), '', 'no spare copy without a hash');
  // The versions here and in the viewers move together; a bump without a new hash would silently lose the spare host.
  const pet = readFileSync(join(publicDir, 'pet/pet-3d.js'), 'utf8').match(/THREE_VERSION = '([\d.]+)'/)[1];
  for (const url of [require('../public/viewer/mol3d.js').SRC, require('../public/viewer/molstar-core.js').SRC, `${cdn.MAIN}three@${pet}/build/three.module.min.js`]) {
    assert.ok(cdn.mirror(url), `${url}: add its SHA-384 to public/viewer/cdn-load.js`);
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
