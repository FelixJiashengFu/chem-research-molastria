// Repo-wide structural accessibility test across all HTML pages under public/.
// Verifies WCAG 2.2 SC 2.4.1 (Bypass Blocks: skip links) and SC 1.3.1 (Info and Relationships:
// <main> landmarks and heading hierarchy) plus MolAstriaWidgets.installSkipLink().
//   node --test tools/structure-a11y-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PUB = join(ROOT, 'public');

function collectHtml(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectHtml(full, out);
    else if (entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

const ALL_HTML = collectHtml(PUB).sort();

function scanVisibleStructure(html) {
  const lower = html.toLowerCase();
  const n = html.length;
  let i = 0;
  let hasMain = false;
  let hiddenTrDepth = 0;
  const headingLevels = [];

  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;

    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }

    let j = lt + 1;
    let quote = '';
    while (j < n) {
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
    if (j >= n) break;

    const tagContent = html.slice(lt + 1, j);
    i = j + 1;

    const nameMatch = tagContent.match(/^(\/?)([a-zA-Z0-9-]+)/);
    if (!nameMatch) continue;
    const isClosing = nameMatch[1] === '/';
    const tagName = nameMatch[2].toLowerCase();

    if (!isClosing && (tagName === 'script' || tagName === 'style')) {
      const closePrefix = `</${tagName}`;
      let closeIdx = lower.indexOf(closePrefix, i);
      while (closeIdx !== -1) {
        const afterName = closeIdx + closePrefix.length;
        const ch = lower[afterName];
        if (ch === '>' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '/') {
          const closeEnd = html.indexOf('>', afterName);
          i = closeEnd === -1 ? n : closeEnd + 1;
          break;
        }
        closeIdx = lower.indexOf(closePrefix, afterName);
      }
      if (closeIdx === -1) break;
      continue;
    }

    if (tagName === 'tr') {
      if (isClosing) {
        if (hiddenTrDepth > 0) hiddenTrDepth--;
      } else {
        const attrs = tagContent.slice(nameMatch[0].length);
        if (hiddenTrDepth > 0 || /(?:^|\s)hidden(?:\s*=|\s|\/|$)/i.test(attrs)) {
          hiddenTrDepth++;
        }
      }
      continue;
    }

    if (isClosing || hiddenTrDepth > 0) continue;

    if (tagName === 'main') {
      hasMain = true;
    } else if (/\brole\s*=\s*(?:"main"|'main')/i.test(tagContent.slice(nameMatch[0].length))) {
      hasMain = true;
    }

    if (tagName.length === 2 && tagName[0] === 'h' && tagName[1] >= '1' && tagName[1] <= '6') {
      headingLevels.push(Number(tagName[1]));
    }
  }

  return { hasMain, headingLevels };
}

test('scanVisibleStructure ignores comments, script/style (including spaced end tags), and hidden tr rows', () => {
  const sample = [
    '<!-- <h3>comment</h3> <main></main> -->',
    '<script>const x = "<h4>in-script</h4><main>";</script >',
    '<style>/* <h5>in-style</h5> */</style\t>',
    '<h1>Title</h1>',
    '<table><tr class="detail" hidden><td><h4>Hidden detail</h4></td></tr></table>',
    '<main id="main"><h2>Section</h2></main>',
  ].join('\n');
  const res = scanVisibleStructure(sample);
  assert.equal(res.hasMain, true);
  assert.deepEqual(res.headingLevels, [1, 2]);
  assert.equal(scanVisibleStructure('<!-- <main></main> --><div role="main"></div>').hasMain, true);
  assert.equal(scanVisibleStructure('<!-- <main></main> --><script><main></script >').hasMain, false);
});

test('all HTML pages under public/ expose a skip link or load a shared script that injects one', () => {
  assert.ok(ALL_HTML.length >= 194, `expected at least 194 HTML pages under public/, found ${ALL_HTML.length}`);
  const missing = [];
  for (const file of ALL_HTML) {
    const rel = relative(ROOT, file).split(sep).join('/');
    const html = readFileSync(file, 'utf8');
    const loadsSharedNav = /<script\b[^>]*src=["'][^"']*shared-nav\.js["']/i.test(html);
    const loadsAtlasNav = /<script\b[^>]*src=["'][^"']*assets\/nav\.js["']/i.test(html);
    const loadsWidgetsSkip =
      /<script\b[^>]*src=["'][^"']*shared-widgets\.js["'][^>]*\bdata-skip-link\b/i.test(html) ||
      (/<script\b[^>]*src=["'][^"']*shared-widgets\.js["']/i.test(html) && html.includes('installSkipLink('));
    const hasInlineSkip = /<a\b[^>]*class=["'][^"']*\b(?:cr-skip|ra-skip|skip-link|skip)\b[^"']*["'][^>]*href=["']#[^"']+["']/i.test(html);
    if (!loadsSharedNav && !loadsAtlasNav && !loadsWidgetsSkip && !hasInlineSkip) {
      missing.push(rel);
    }
  }
  assert.deepEqual(missing, [], `HTML pages missing skip link: ${missing.join(', ')}`);
});

test('all HTML pages under public/ contain a <main> landmark', () => {
  const missing = [];
  for (const file of ALL_HTML) {
    const rel = relative(ROOT, file).split(sep).join('/');
    const { hasMain } = scanVisibleStructure(readFileSync(file, 'utf8'));
    if (!hasMain) {
      missing.push(rel);
    }
  }
  assert.deepEqual(missing, [], `HTML pages missing <main> landmark: ${missing.join(', ')}`);
});

test('no HTML page under public/ skips heading levels in initial visible markup (including all 33 Research Atlas school pages)', () => {
  const skipped = [];
  let schoolPages = 0;
  for (const file of ALL_HTML) {
    const rel = relative(ROOT, file).split(sep).join('/');
    const raw = readFileSync(file, 'utf8');
    if (rel.startsWith('public/research-atlas/app/') && raw.includes('id="colorBy"')) {
      schoolPages++;
      const leftAside = /<aside[^>]*aria-label="筛选面板"[^>]*>([\s\S]*?)<\/aside>/.exec(raw);
      assert.ok(leftAside, `${rel}: missing filter <aside>`);
      assert.ok(leftAside[1].includes('<h2>'), `${rel}: expected <h2> headings in filter <aside>`);
      assert.ok(!leftAside[1].includes('<h3>'), `${rel}: unexpected <h3> heading in filter <aside>`);
    }
    const { headingLevels: levels } = scanVisibleStructure(raw);
    for (let i = 1; i < levels.length; i++) {
      if (levels[i] > levels[i - 1] + 1) {
        skipped.push(`${rel}: h${levels[i - 1]} -> h${levels[i]}`);
        break;
      }
    }
  }
  assert.ok(schoolPages >= 33, `expected at least 33 Research Atlas school pages, found ${schoolPages}`);
  assert.deepEqual(skipped, [], `HTML pages with skipped heading levels: ${skipped.join('; ')}`);
});

test('public/offline.html has inline skip link, <main id="main" tabindex="-1">, and zero external requests', () => {
  const html = readFileSync(join(PUB, 'offline.html'), 'utf8');
  assert.match(html, /<a\b[^>]*class="cr-skip"[^>]*href="#main"/);
  assert.match(html, /<main id="main" tabindex="-1">/);
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc=/i, 'offline.html must not load external scripts');
  assert.doesNotMatch(html, /<link\b[^>]*\bhref=/i, 'offline.html must not load external stylesheets or assets');
  assert.doesNotMatch(html, /<img\b[^>]*\bsrc=/i, 'offline.html must not load external images');
});

test('public/research-atlas/app/assets/nav.js injects a bilingual skip link before navigation', () => {
  const navJs = readFileSync(join(PUB, 'research-atlas', 'app', 'assets', 'nav.js'), 'utf8');
  assert.ok(navJs.includes('.ra-skip'), 'nav.js defines .ra-skip styles');
  assert.ok(navJs.includes('Skip to main content') && navJs.includes('跳到主要内容'), 'nav.js has bilingual skip label');
  assert.ok(navJs.includes('document.body.prepend(installAtlasSkip())'), 'nav.js prepends skip link to body');
  assert.ok(navJs.includes('syncSkipLabel()'), 'nav.js updates skip label on language changes');
});

test('MolAstriaWidgets.installSkipLink() injects bilingual skip link, focuses <main>, and deduplicates', () => {
  const listeners = new Map();
  const makeNode = (tag) => {
    const attrs = new Map();
    const nodeListeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id: '',
      className: '',
      textContent: '',
      dataset: {},
      children: [],
      parentNode: null,
      focused: false,
      scrolled: false,
      get isConnected() { return this.parentNode !== null; },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') this.id = String(v);
        if (k === 'class') this.className = String(v);
      },
      getAttribute(k) {
        if (k === 'id' && this.id) return this.id;
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) { return attrs.has(k) || (k === 'id' && Boolean(this.id)); },
      matches() { return false; },
      classList: {
        contains(c) { return el.className.split(/\s+/).includes(c); },
      },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      prepend(child) {
        child.parentNode = this;
        this.children.unshift(child);
      },
      insertBefore(child, ref) {
        child.parentNode = this;
        const idx = this.children.indexOf(ref);
        if (idx >= 0) this.children.splice(idx, 0, child);
        else this.children.push(child);
      },
      addEventListener(type, fn) {
        if (!nodeListeners.has(type)) nodeListeners.set(type, []);
        nodeListeners.get(type).push(fn);
      },
      dispatch(type, evt = {}) {
        for (const fn of nodeListeners.get(type) || []) fn(evt);
      },
      focus() { this.focused = true; },
      scrollIntoView() { this.scrolled = true; },
    };
    return el;
  };

  const head = makeNode('head');
  const body = makeNode('body');
  const main = makeNode('main');
  body.appendChild(main);

  const doc = {
    readyState: 'complete',
    documentElement: { lang: 'zh-CN', dataset: {} },
    head,
    body,
    currentScript: null,
    createElement: (tag) => makeNode(tag),
    getElementById(id) {
      if (id === 'mw-skip-style') return head.children.find((c) => c.id === 'mw-skip-style') || null;
      if (main.id === id) return main;
      return body.children.find((c) => c.id === id) || null;
    },
    querySelector(sel) {
      if (sel.includes('cr-skip')) return body.children.find((c) => c.className.includes('cr-skip')) || null;
      if (sel.includes('main')) return main;
      return null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };

  const sandbox = { window: {}, document: doc };
  vm.runInNewContext(readFileSync(join(PUB, 'shared-widgets.js'), 'utf8'), sandbox);

  const ctl = sandbox.window.MolAstriaWidgets.installSkipLink();
  assert.ok(ctl && ctl.el, 'returns skip link handle');
  assert.equal(body.children[0], ctl.el, 'prepended before existing body children');
  assert.equal(ctl.el.textContent, '跳到主要内容');
  assert.equal(main.id, 'main');
  assert.equal(main.getAttribute('tabindex'), '-1');
  assert.equal(ctl.el.getAttribute('href'), '#main');
  assert.ok(head.children.some((c) => c.id === 'mw-skip-style'), 'injects .cr-skip stylesheet');

  let prevented = false;
  ctl.el.dispatch('click', { preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(main.focused, true);
  assert.equal(main.scrolled, true);

  // Bilingual switch via chemhub:i18n
  doc.documentElement.lang = 'en';
  for (const fn of listeners.get('chemhub:i18n') || []) fn();
  assert.equal(ctl.el.textContent, 'Skip to main content');

  // Deduplication on second call
  const beforeCount = body.children.length;
  sandbox.window.MolAstriaWidgets.installSkipLink();
  assert.equal(body.children.length, beforeCount, 'does not insert duplicate skip link');
});
