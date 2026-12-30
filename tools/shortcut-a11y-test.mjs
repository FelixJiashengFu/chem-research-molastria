import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function extractShortcutHelper({ hasModal = false, domModal = false, omitDialog = false } = {}) {
  const src = read('public/shared-nav.js');
  const start = src.indexOf('const scEdit=');
  const end = src.indexOf('// Lazy interactive panels.', start);
  assert.ok(start > 0 && end > start, 'MolAstriaShortcut block found in public/shared-nav.js');
  const snippet = src.slice(start, end);

  const listeners = [];
  const doc = {
    querySelector: (sel) => (domModal && /dialog\[open\]|aria-modal/.test(sel) ? {} : null),
    addEventListener: (type, fn) => listeners.push({ type, fn }),
    removeEventListener: (type, fn) => {
      const i = listeners.findIndex((l) => l.type === type && l.fn === fn);
      if (i >= 0) listeners.splice(i, 1);
    },
  };
  const win = {
    document: doc,
    MolAstriaDialog: omitDialog ? undefined : { hasActiveModal: () => hasModal },
  };
  win.window = win;
  vm.runInNewContext(snippet, win);
  return { Shortcut: win.MolAstriaShortcut, listeners, doc, win };
}

function makeTarget({ tagName = 'A', isContentEditable = false, closestMatch = null } = {}) {
  return {
    tagName,
    isContentEditable,
    closest: (sel) => (closestMatch && sel.includes(closestMatch) ? {} : null),
  };
}

function makeEvent(overrides = {}) {
  let prevented = false;
  return {
    key: '/',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    keyCode: 191,
    defaultPrevented: false,
    target: makeTarget(),
    preventDefault() { prevented = true; this.defaultPrevented = true; },
    get prevented() { return prevented; },
    ...overrides,
  };
}

test('MolAstriaShortcut guards modals, editable targets, IME composition, and modifier combinations', () => {
  const { Shortcut } = extractShortcutHelper();
  assert.ok(Shortcut && Object.isFrozen(Shortcut), 'MolAstriaShortcut is frozen');

  // Bare '/' must never match
  assert.equal(Shortcut.matchMod(makeEvent({ key: '/' }), '/'), false);

  // Ctrl+/ and Cmd+/ match on non-editable targets
  assert.equal(Shortcut.matchMod(makeEvent({ key: '/', ctrlKey: true }), '/'), true);
  assert.equal(Shortcut.matchMod(makeEvent({ key: '/', metaKey: true }), '/'), true);

  // Alt or Shift modifiers are rejected
  assert.equal(Shortcut.matchMod(makeEvent({ key: '/', ctrlKey: true, altKey: true }), '/'), false);
  assert.equal(Shortcut.matchMod(makeEvent({ key: '/', ctrlKey: true, shiftKey: true }), '/'), false);
  assert.equal(Shortcut.matchMod(makeEvent({ key: '/', metaKey: true, shiftKey: true }), '/'), false);

  // Wrong key is rejected
  assert.equal(Shortcut.matchMod(makeEvent({ key: 'k', ctrlKey: true }), '/'), false);

  // Editable targets are blocked
  for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
    assert.equal(Shortcut.isEditable(makeTarget({ tagName })), true);
    assert.equal(Shortcut.matchMod(makeEvent({ ctrlKey: true, target: makeTarget({ tagName }) }), '/'), false);
  }
  assert.equal(Shortcut.isEditable(makeTarget({ tagName: 'DIV', isContentEditable: true })), true);
  assert.equal(Shortcut.isEditable(makeTarget({ tagName: 'SPAN', closestMatch: '[contenteditable]' })), true);
  assert.equal(Shortcut.matchMod(makeEvent({ ctrlKey: true, target: makeTarget({ tagName: 'DIV', isContentEditable: true }) }), '/'), false);

  // IME composition and defaultPrevented are blocked
  assert.equal(Shortcut.isBlocked(makeEvent({ ctrlKey: true, isComposing: true })), true);
  assert.equal(Shortcut.isBlocked(makeEvent({ ctrlKey: true, keyCode: 229 })), true);
  assert.equal(Shortcut.isBlocked(makeEvent({ ctrlKey: true, defaultPrevented: true })), true);

  // Modal overlays block shortcuts via MolAstriaDialog.hasActiveModal()
  const { Shortcut: ModalSC } = extractShortcutHelper({ hasModal: true });
  assert.equal(ModalSC.matchMod(makeEvent({ ctrlKey: true }), '/'), false);

  // DOM fallback blocks when MolAstriaDialog is unavailable and a dialog/aria-modal is open
  const { Shortcut: FallbackSC } = extractShortcutHelper({ omitDialog: true, domModal: true });
  assert.equal(FallbackSC.matchMod(makeEvent({ ctrlKey: true }), '/'), false);

  // Target inside #cr-mega, dialog, or [aria-modal="true"] is blocked
  for (const m of ['#cr-mega', 'dialog', '[aria-modal="true"]']) {
    assert.equal(Shortcut.isBlocked(makeEvent({ ctrlKey: true, target: makeTarget({ closestMatch: m }) })), true);
  }
});

test('MolAstriaShortcut.bindSearch invokes handler on Ctrl+/ and Cmd+/ and supports unbind', () => {
  const { Shortcut, listeners } = extractShortcutHelper();
  let calls = 0;
  const unbind = Shortcut.bindSearch(() => { calls++; });
  assert.equal(listeners.length, 1);

  const bare = makeEvent({ key: '/' });
  listeners[0].fn(bare);
  assert.equal(calls, 0);
  assert.equal(bare.prevented, false);

  const ctrl = makeEvent({ key: '/', ctrlKey: true });
  listeners[0].fn(ctrl);
  assert.equal(calls, 1);
  assert.equal(ctrl.prevented, true);

  const meta = makeEvent({ key: '/', metaKey: true });
  listeners[0].fn(meta);
  assert.equal(calls, 2);
  assert.equal(meta.prevented, true);

  unbind();
  assert.equal(listeners.length, 0);
});

test('search pages use MolAstriaShortcut.bindSearch and keep Ctrl/Cmd+K dedicated to section search', () => {
  const nav = read('public/shared-nav.js');
  assert.match(nav, /e\.key === 'k' \|\| e\.key === 'K'/, 'Ctrl/Cmd+K remains in shared-nav.js');

  for (const rel of ['public/app.js', 'public/atlas/app.js', 'public/hub/network.js', 'public/glossary/glossary.js']) {
    const src = read(rel);
    assert.ok(src.includes('MolAstriaShortcut?.bindSearch('), `${rel} uses MolAstriaShortcut.bindSearch`);
    assert.ok(!/key\s*[!=]==?\s*'\/'/.test(src), `${rel} has no bare '/' keydown listener`);
  }
});

test('review.js scopes 1-4 rating keys to #rv-rate and keeps Space/Enter reveal guarded on document', () => {
  const src = read('public/review/review.js');
  assert.match(src, /\$\('rv-rate'\)\.addEventListener\('keydown'/, '1-4 listener attached to #rv-rate');
  const docKeyMatch = src.match(/document\.addEventListener\('keydown',[\s\S]*?\n  \}\);/);
  assert.ok(docKeyMatch, 'document keydown listener present for Space/Enter reveal');
  assert.ok(!/\[1-4\]/.test(docKeyMatch[0]), 'document keydown listener does not bind 1-4 rating shortcuts');
  assert.ok(docKeyMatch[0].includes("e.key === ' ' || e.key === 'Enter'"), 'Space/Enter reveal preserved');
  assert.ok(docKeyMatch[0].includes('button,a,summary,label'), 'Space/Enter skips interactive controls');
});

test('visible shortcut hints and aria-keyshortcuts match active behavior', () => {
  for (const rel of ['public/index.html', 'public/atlas/index.html']) {
    const html = read(rel);
    assert.ok(html.includes('aria-keyshortcuts="Control+/ Meta+/"'), `${rel} exposes aria-keyshortcuts`);
    assert.ok(html.includes('>Ctrl/⌘+/</kbd>'), `${rel} renders Ctrl/⌘+/ badge`);
    assert.ok(!html.includes('<kbd>/</kbd>'), `${rel} no longer renders bare / badge`);
  }
  const netHtml = read('public/hub/network.html');
  assert.ok(netHtml.includes('aria-keyshortcuts="Control+/ Meta+/"'), 'network.html exposes aria-keyshortcuts on #netQ');

  const glossaryJs = read('public/glossary/glossary.js');
  assert.ok(glossaryJs.includes('id="gy-q"') && glossaryJs.includes('aria-keyshortcuts="Control+/ Meta+/"'), 'glossary.js exposes aria-keyshortcuts on #gy-q');
  assert.match(glossaryJs, /id="gy-tip"[\s\S]*<kbd>Ctrl\/⌘\+\/<\/kbd>[\s\S]*<kbd>Ctrl\/⌘\+\/<\/kbd>/, 'glossary.js renders bilingual Ctrl/⌘+/ hint');

  const revHtml = read('public/review/index.html');
  assert.ok(revHtml.includes('aria-describedby="rv-rate-hint"'), 'review/index.html links #rv-rate to focus-scoped hint');
  assert.ok(revHtml.includes('id="rv-rate-hint"'), 'review/index.html renders focus-scoped rating shortcut hint');
  for (const n of ['1', '2', '3', '4']) {
    assert.ok(revHtml.includes(`data-r="${n}" aria-keyshortcuts="${n}"`), `review button ${n} exposes aria-keyshortcuts`);
  }

  const worldHtml = read('public/qchem/world/index.html');
  for (const [k, n] of [['overview', '1'], ['atom', '2'], ['slit', '3'], ['tun', '4'], ['bell', '5']]) {
    assert.match(worldHtml, new RegExp(`data-k="${k}"[^>]*aria-keyshortcuts="${n}"`), `qchem/world button ${k} exposes aria-keyshortcuts="${n}"`);
  }
});

const VENDOR_PREFIXES = ['vendor', 'nmrium', 'research-atlas/app', 'radar/app', 'qchem/app'];
// Verified focus-scoped widget listeners that handle character keys only on focused elements.
const FOCUS_SCOPED_ALLOWLIST = new Set([
  'public/shared-widgets.js',
  'public/md/md-deepmd.js',
  'public/pet/pet-buddy.js',
]);

function walkPublicJs(dir, out = []) {
  const publicRoot = path.join(ROOT, 'public');
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    const relFromPublic = path.relative(publicRoot, full).split(path.sep).join('/');
    if (ent.isDirectory()) {
      if (ent.name === 'vendor' || VENDOR_PREFIXES.some((p) => relFromPublic === p || relFromPublic.startsWith(`${p}/`))) continue;
      walkPublicJs(full, out);
    } else if (ent.name.endsWith('.js') && !ent.name.endsWith('.min.js')) {
      out.push(`public/${relFromPublic}`);
    }
  }
  return out;
}

function extractBalanced(src, openIdx, openCh, closeCh) {
  let depth = 0;
  let quote = null;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') { inBlockComment = false; i++; }
      continue;
    }
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '/' && next === '/') { inLineComment = true; i++; continue; }
    if (ch === '/' && next === '*') { inBlockComment = true; i++; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue; }
    if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return src.slice(openIdx, i + 1);
    }
  }
  return src.slice(openIdx, Math.min(src.length, openIdx + 400));
}

function hasBarePrintableCharMatch(body) {
  // Single printable non-space character comparison: e.key === '/' or 'k' === e.key
  if (/\b\w+\.key\s*===?\s*['"][!-~]['"]/.test(body)) return true;
  if (/['"][!-~]['"]\s*===?\s*\b\w+\.key\b/.test(body)) return true;
  // Digit/char range checks like '12345'.indexOf(e.key), '12345'.includes(e.key), /^[1-5]$/.test(e.key)
  if (/['"][!-~]{2,}['"]\s*\.\s*(?:indexOf|includes)\s*\(\s*\w+\.key\s*\)/.test(body)) return true;
  if (/\/\^?\[[^\]]*(?:0-9|1-\d|a-z|A-Z)[^\]]*\]\$?\/i?\.test\(\s*\w+\.key\s*\)/.test(body)) return true;
  // Array membership with printable non-space chars: ['+', '=', '-'].includes(e.key)
  if (/\[[^\]]*['"][!-~]['"][^\]]*\]\s*\.includes\(\s*\w+\.key\s*\)/.test(body)) return true;
  return false;
}

function requiresNonPrintableModifier(body) {
  // Positive modifier check like (e.ctrlKey || e.metaKey) or !(e.ctrlKey || e.metaKey) return
  return /\(\s*\w+\.(?:ctrlKey|metaKey)\s*\|\|\s*\w+\.(?:metaKey|ctrlKey)\s*\)/.test(body)
    || /!\s*\(\s*\w+\.(?:ctrlKey|metaKey)\s*\|\|\s*\w+\.(?:metaKey|ctrlKey)\s*\)/.test(body)
    || /MolAstriaShortcut\??\.(?:matchMod|bindSearch)\s*\(/.test(body);
}

function findUnguardedGlobalShortcuts(src, relPath) {
  if (FOCUS_SCOPED_ALLOWLIST.has(relPath)) return [];
  const findings = [];
  const re = /(?:window\.|document\.|globalThis\.|(?<![.\w$]))addEventListener\(\s*['"]keydown['"]\s*,/g;
  let m;
  while ((m = re.exec(src))) {
    const openParen = src.indexOf('(', m.index);
    const callBody = extractBalanced(src, openParen, '(', ')');
    if (!hasBarePrintableCharMatch(callBody)) continue;
    if (requiresNonPrintableModifier(callBody)) continue;
    const line = src.slice(0, m.index).split('\n').length;
    findings.push({ relPath, line, snippet: callBody.replace(/\s+/g, ' ').slice(0, 140) });
  }
  return findings;
}

test('repo-wide CI guardrail flags unguarded global bare printable-character shortcuts across public/', () => {
  // Self-test: scanner catches a synthetic global bare '/' listener and allows a Ctrl/Cmd-guarded listener
  const bad = `addEventListener('keydown', (e) => { if (e.key === '/' && !e.ctrlKey) q.focus(); });`;
  assert.equal(findUnguardedGlobalShortcuts(bad, 'public/fake/page.js').length, 1, 'scanner catches global bare / shortcut');
  const badDigit = `document.addEventListener('keydown', (e) => { if ('12345'.includes(e.key)) go(e.key); });`;
  assert.equal(findUnguardedGlobalShortcuts(badDigit, 'public/fake/page.js').length, 1, 'scanner catches global bare digit shortcut');
  const goodMod = `document.addEventListener('keydown', (e) => { if (!(e.ctrlKey || e.metaKey)) return; if (e.key === '+') zoom(); });`;
  assert.equal(findUnguardedGlobalShortcuts(goodMod, 'public/fake/page.js').length, 0, 'scanner allows Ctrl/Cmd-guarded shortcut');

  const files = walkPublicJs(path.join(ROOT, 'public'));
  assert.ok(files.length > 20, `scanned ${files.length} non-vendor JS files under public/`);
  const violations = [];
  for (const rel of files) {
    violations.push(...findUnguardedGlobalShortcuts(read(rel), rel));
  }
  assert.deepEqual(
    violations,
    [],
    `Found unguarded global bare character keydown shortcut(s) — use window.MolAstriaShortcut (e.g. bindSearch/matchMod) or scope to a focused widget:\n${violations.map((v) => `  ${v.relPath}:${v.line} ${v.snippet}`).join('\n')}`
  );
});
