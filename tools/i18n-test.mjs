import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { CORE_SOURCES, SECTION_SOURCES, chunkForPage } from './i18n-sections.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PUBLIC = join(ROOT, 'public');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

function evalChunk(relPath) {
  const box = { window: {} };
  vm.runInNewContext(read(relPath), box);
  if (Array.isArray(box.window.__CHEM_I18N_CHUNKS__)) {
    return Object.assign({}, ...box.window.__CHEM_I18N_CHUNKS__);
  }
  return box.window.CHEMHUB_I18N_EN || {};
}

// Reference pre-change compile/tr/glue implementation for exact equivalence testing.
function makeReferenceRuntime(dict) {
  const HAN = /[㐀-鿿]/;
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const exact = new Map();
  const patterns = [];
  for (const [k, v] of Object.entries(dict)) {
    if (!v) continue;
    if (!/\{\d\}/.test(k)) { exact.set(k, v); continue; }
    const parts = k.split(/\{(\d)\}/);
    let re = '^';
    const order = [];
    let literal = '';
    parts.forEach((p, i) => {
      if (i % 2) { re += '([\\s\\S]*?)'; order.push(Number(p)); }
      else { re += p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); literal += p; }
    });
    if ((literal.match(new RegExp(HAN.source, 'g')) || []).length < 2) continue;
    const runs = parts.filter((_, i) => i % 2 === 0).flatMap((p) => p.match(/[㐀-鿿]+/g) || []);
    const anchor = runs.sort((a, b) => b.length - a.length)[0] || '';
    patterns.push({ re: new RegExp(re + '$'), order, en: v, weight: literal.length, anchor: anchor.slice(0, 2) });
  }
  patterns.sort((a, b) => b.weight - a.weight);
  const pieces = [...exact].filter(([k]) => HAN.test(k) && k.length <= 40).sort((a, b) => b[0].length - a[0].length);
  const hasHan = (s) => HAN.test(s);
  function glue(core) {
    let s = core;
    for (const [k, v] of pieces) {
      if (!s.includes(k)) continue;
      s = s.split(k).join(`\u0001${v}\u0001`);
      if (!hasHan(s.replace(/\u0001[^\u0001]*\u0001/g, ''))) break;
    }
    if (hasHan(s.replace(/\u0001[^\u0001]*\u0001/g, ''))) return undefined;
    return s.replace(/([\w)\]%])\u0001/g, '$1 ').replace(/\u0001(?=[\w(\[])/g, ' ').replace(/\u0001/g, '')
      .replace(/（/g, ' (').replace(/）/g, ')').replace(/：/g, ': ').replace(/，/g, ', ').replace(/；/g, '; ').replace(/。/g, '. ')
      .replace(/\s+([,.;:)])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  }
  function tr(raw, depth = 0) {
    if (!raw || !HAN.test(raw)) return raw;
    const lead = raw.match(/^\s*/)[0], trail = raw.match(/\s*$/)[0], core = norm(raw);
    let out = exact.get(core);
    if (out === undefined && depth < 3) {
      for (const p of patterns) {
        if (p.anchor && !core.includes(p.anchor)) continue;
        const m = core.match(p.re);
        if (!m) continue;
        const caps = m.slice(1).map((c) => tr(c, depth + 1));
        if (caps.some(hasHan)) continue;
        out = p.en.replace(/\{(\d)\}/g, (_, n) => { const i = p.order.indexOf(Number(n)); return i < 0 ? '' : caps[i]; });
        break;
      }
    }
    if (out === undefined) out = glue(core);
    return out === undefined ? raw : lead + out + trail;
  }
  return { t: (s) => tr(String(s ?? '')) };
}

// Lightweight mock DOM for exercising public/i18n.js in Node VM.
function createMockEnv({ lang = 'en', search = '', dict = null, parentDict = null, earlyScripts = null, chunks = null } = {}) {
  const listeners = new Map();
  let observerInstance = null;
  let treeWalkerCount = 0;
  let closestCount = 0;

  let root = null;
  class MockNode {
    constructor(nodeType) {
      this.nodeType = nodeType;
      this.parentElement = null;
      this.childNodes = [];
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === root) return true;
        cur = cur.parentElement;
      }
      return false;
    }
  }
  class MockText extends MockNode {
    constructor(value) {
      super(3);
      this._value = value;
    }
    get nodeValue() { return this._value; }
    set nodeValue(v) {
      this._value = v;
      if (observerInstance && observerInstance._active && this.isConnected) {
        observerInstance._records.push({ type: 'characterData', target: this });
        observerInstance._schedule();
      }
    }
  }
  class MockElement extends MockNode {
    constructor(tagName, attrs = {}) {
      super(1);
      this.tagName = tagName.toUpperCase();
      this._attrs = new Map(Object.entries(attrs));
      this.dataset = {};
      this.lang = '';
    }
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; }
    hasAttribute(k) { return this._attrs.has(k); }
    removeAttribute(k) { this._attrs.delete(k); }
    get textContent() {
      return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join('');
    }
    setAttribute(k, v) {
      this._attrs.set(k, String(v));
      if (observerInstance && observerInstance._active && this.isConnected && observerInstance._attrFilter?.includes(k)) {
        observerInstance._records.push({ type: 'attributes', target: this, attributeName: k });
        observerInstance._schedule();
      }
    }
    append(child) {
      child.parentElement = this;
      this.childNodes.push(child);
      if (observerInstance && observerInstance._active && this.isConnected) {
        observerInstance._records.push({ type: 'childList', target: this, addedNodes: [child] });
        observerInstance._schedule();
      }
      return child;
    }
    matches(sel) {
      if (sel.includes('[translate=no]') && this.getAttribute('translate') === 'no') return true;
      const cls = (this.getAttribute('class') || '').split(/\s+/).filter(Boolean);
      const tagLower = this.tagName.toLowerCase();
      for (const part of sel.split(',')) {
        const s = part.trim();
        if (!s || s.includes(' ') || s.includes(':')) continue;
        if (s === tagLower) return true;
        if (s.startsWith('.') && cls.includes(s.slice(1))) return true;
      }
      return false;
    }
    closest(sel) {
      closestCount++;
      let cur = this;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
  }

  class MockMutationObserver {
    constructor(cb) {
      this._cb = cb;
      this._records = [];
      this._active = false;
      this._scheduled = false;
      this._attrFilter = null;
      this.callbackInvocations = 0;
      if (!observerInstance) observerInstance = this;
    }
    observe(_target, opts) {
      this._active = true;
      this._attrFilter = opts?.attributeFilter || null;
    }
    takeRecords() {
      const out = this._records;
      this._records = [];
      return out;
    }
    _schedule() {
      if (this._scheduled) return;
      this._scheduled = true;
      queueMicrotask(() => {
        this._scheduled = false;
        const recs = this.takeRecords();
        if (recs.length) {
          this.callbackInvocations++;
          this._cb(recs, this);
        }
      });
    }
  }

  root = new MockElement('html');
  root.lang = lang;
  root.dataset.i18n = 'pending';
  const head = new MockElement('head');
  const body = new MockElement('body');
  root.append(head);
  root.append(body);

  const document = {
    documentElement: root,
    head,
    body,
    title: '统一搜索 · MolAstria',
    currentScript: { src: 'https://molastria.com/i18n.js' },
    createElement: (tag) => new MockElement(tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    dispatchEvent: (ev) => {
      const list = listeners.get(ev.type) || [];
      for (const fn of list) fn(ev);
    },
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    createTreeWalker: (rootNode, _whatToShow, filter) => {
      treeWalkerCount++;
      const flat = [];
      const visit = (node) => {
        for (const child of node.childNodes || []) {
          const decision = filter ? filter.acceptNode(child) : 1;
          if (decision === 1) {
            flat.push(child);
            if (child.nodeType === 1) visit(child);
          }
        }
      };
      visit(rootNode);
      let idx = 0;
      return { nextNode: () => (idx < flat.length ? flat[idx++] : null) };
    },
  };

  const parentWin = parentDict ? { CHEMHUB_I18N_EN: parentDict } : null;
  const win = {
    document,
    location: { search },
    localStorage: { getItem: () => null, setItem: () => {} },
    URL,
    URLSearchParams,
    Event: class Event { constructor(type) { this.type = type; } },
    MutationObserver: MockMutationObserver,
    NodeFilter: { SHOW_TEXT: 4, SHOW_ELEMENT: 1, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    queueMicrotask,
  };
  win.window = win;
  win.parent = parentWin || win;
  if (dict) win.CHEMHUB_I18N_EN = dict;
  if (earlyScripts) win.__CHEM_I18N_SCRIPTS__ = earlyScripts;
  if (chunks) win.__CHEM_I18N_CHUNKS__ = chunks;

  const ctx = vm.createContext(win);
  vm.runInContext(read('public/i18n.js'), ctx);

  return {
    win,
    document,
    root,
    body,
    MockElement,
    MockText,
    getObserver: () => observerInstance,
    getTreeWalkerCount: () => treeWalkerCount,
    resetTreeWalkerCount: () => { treeWalkerCount = 0; },
    getClosestCount: () => closestCount,
    resetClosestCount: () => { closestCount = 0; },
  };
}

function makeFakeScript() {
  const map = new Map();
  return {
    __ok: 0,
    __err: 0,
    addEventListener(type, fn) {
      if (!map.has(type)) map.set(type, []);
      map.get(type).push(fn);
    },
    fire(type) {
      if (type === 'load') this.__ok = 1;
      if (type === 'error') this.__err = 1;
      for (const fn of map.get(type) || []) fn();
    },
  };
}

test('build-time coverage: every page and script key in i18n/sources.json is covered by en-core.js or its section chunk', () => {
  const en = JSON.parse(read('i18n/en.json'));
  const sources = JSON.parse(read('i18n/sources.json'));
  const coreDict = evalChunk('public/i18n/en-core.js');
  const fullDict = evalChunk('public/i18n/en.js');

  // Verify en-core.js size reduction (>85% smaller than en.js)
  const fullBytes = Buffer.byteLength(read('public/i18n/en.js'));
  const coreBytes = Buffer.byteLength(read('public/i18n/en-core.js'));
  assert.ok(coreBytes < fullBytes * 0.15, `expected en-core.js (${coreBytes} B) to be >85% smaller than en.js (${fullBytes} B)`);

  // Verify every source in sources.json is mapped
  const mapped = new Set([...CORE_SOURCES, ...Object.values(SECTION_SOURCES).flat()]);
  const unmapped = new Set();
  for (const list of Object.values(sources)) {
    for (const s of list) if (!mapped.has(s)) unmapped.add(s);
  }
  assert.deepEqual([...unmapped], [], 'all sources in i18n/sources.json must be mapped');

  // Load all section chunks
  const sectionDicts = {};
  for (const sec of Object.keys(SECTION_SOURCES)) {
    sectionDicts[sec] = evalChunk(`public/i18n/en-${sec}.js`);
  }

  // Every translated HTML page key in sources.json must exist in en-core.js or that page's chunk
  for (const [k, srcList] of Object.entries(sources)) {
    if (!en[k]) continue;
    assert.equal(fullDict[k], en[k], `compatibility en.js missing ${k}`);
    for (const s of srcList) {
      if (!s.endsWith('.html')) continue;
      const chunk = chunkForPage(s);
      const present = (k in coreDict) || Boolean(chunk && sectionDicts[chunk] && (k in sectionDicts[chunk]));
      assert.ok(present, `missing translation for ${s} (chunk=${chunk ?? 'core-only'}): ${k}`);
    }
  }

  // Every HTML page in public/ with a boot script must load en-core.js (and section chunk if any), never en.js
  const walkHtml = (dir, out = []) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walkHtml(p, out);
      else if (e.name.endsWith('.html')) out.push(p);
    }
    return out;
  };
  const htmlFiles = walkHtml(PUBLIC);
  let checkedBoot = 0;
  for (const abs of htmlFiles) {
    const rel = abs.slice(PUBLIC.length + 1).replace(/\\/g, '/');
    const html = readFileSync(abs, 'utf8');
    if (!html.includes('dataset.i18n="pending"')) continue;
    checkedBoot++;
    assert.ok(!html.includes('i18n/en.js'), `${rel} must not load monolithic i18n/en.js`);
    assert.ok(html.includes('i18n/en-core.js'), `${rel} must load i18n/en-core.js`);
    const chunk = chunkForPage(rel);
    if (chunk) {
      assert.ok(html.includes(`i18n/en-${chunk}.js`), `${rel} must load i18n/en-${chunk}.js`);
    } else {
      assert.ok(!/i18n\/en-(?!core\.js)[a-z]+\.js/.test(html), `${rel} is core-only and must not load a section chunk`);
    }
    // Check that all page scripts listed in sources.json are covered by core or page chunk
    if (chunk) {
      const dir = posix.dirname(rel);
      const scriptSrcs = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => posix.normalize(posix.join(dir === '.' ? '' : dir, m[1])));
      for (const sc of scriptSrcs) {
        for (const [k, srcList] of Object.entries(sources)) {
          if (!en[k] || !srcList.includes(sc)) continue;
          const present = (k in coreDict) || (k in sectionDicts[chunk]);
          assert.ok(present, `${rel} loads ${sc} which needs key "${k.slice(0, 40)}" in core or en-${chunk}.js`);
        }
      }
    }
  }
  assert.ok(checkedBoot >= 138, `expected at least 138 HTML pages with i18n boot script, found ${checkedBoot}`);
});

// Splitting en.js once left the network page without the catalogue's descriptions: 185 of them stayed Chinese although they were translated.
test('catalogue texts: every name and description a page shows from its data files, once translated, is in that page\'s chunks', () => {
  const data = (rel) => { const box = {}; box.window = box; vm.runInNewContext(read(rel), box); return box; };
  const official = data('public/merged-data.js').CHEMRESEARCH_DATA.items.filter((x) => x.source === 'resdir' || x.origins?.includes('atlas'));
  const resources = data('public/atlas/resources.js').CHEMDB_CONTENT.resources;
  const shown = {
    'hub/network.html': official.flatMap((x) => [x.title, x.excerpt, x.category]),
    'atlas/index.html': resources.flatMap((x) => [x.name, x.description, x.category]),
  };
  const full = evalChunk('public/i18n/en.js'), core = evalChunk('public/i18n/en-core.js');
  for (const [page, texts] of Object.entries(shown)) {
    const chunk = chunkForPage(page), dict = { ...core, ...evalChunk(`public/i18n/en-${chunk}.js`) };
    const keys = [...new Set(texts)].filter((k) => k && k in full);
    assert.ok(keys.length > 180, `${page}: only ${keys.length} translated catalogue texts found`);
    const missing = keys.filter((k) => !(k in dict));
    assert.deepEqual(missing.slice(0, 5), [], `${page} loads en-${chunk}.js, which lacks ${missing.length} translated texts`);
  }
});

test('runtime equivalence: tr() and glue() match reference output across all 7,285 entries and representative slotted/glued strings', () => {
  const fullDict = evalChunk('public/i18n/en.js');
  const ref = makeReferenceRuntime(fullDict);
  const { win } = createMockEnv({ lang: 'en', dict: fullDict });
  const actual = win.ChemI18n;

  // 1. Exact check over every single entry in i18n/en.json
  let exactChecked = 0;
  let patternTested = 0;
  for (const [k] of Object.entries(fullDict)) {
    if (!/\{\d\}/.test(k)) {
      assert.equal(actual.t(k), ref.t(k), `exact mismatch for: ${k}`);
      exactChecked++;
    } else {
      // Instantiate every pattern with ASCII slot fillers and verify exact match
      const sample = k.replace(/\{(\d)\}/g, (_, n) => `VAL${n}`);
      assert.equal(actual.t(sample), ref.t(sample), `pattern mismatch for: ${sample}`);
      patternTested++;
    }
  }
  assert.ok(exactChecked > 6000, `checked ${exactChecked} exact entries`);
  assert.ok(patternTested > 700, `checked ${patternTested} pattern entries`);

  // 2. Representative glued strings, whitespace, punctuation, and worst-case misses
  const samples = [
    '  统一搜索  ',
    '数据库：分子动力学（教程）',
    '来源：计算化学公社，共 42 条目',
    '过滤：通过 / 未通过',
    '无法翻译的随机汉字组合甲乙丙丁戊己庚辛壬癸',
    '另一段完全不存在于字典里的长中文测试文本用于触发缓存未命中逻辑',
    'Already English text 123',
    '',
  ];
  for (const s of samples) {
    assert.equal(actual.t(s), ref.t(s), `sample mismatch for: ${s}`);
    // Second call exercises miss cache
    assert.equal(actual.t(s), ref.t(s), `cached sample mismatch for: ${s}`);
  }
});

test('MutationObserver regression: translating dynamic subtree and attributes emits zero follow-up walk() calls', async () => {
  const dict = {
    '统一搜索': 'Search',
    '数据库': 'Databases',
    '搜索目录': 'Search catalogue',
    '关闭': 'Close',
  };
  const { body, MockElement, MockText, getObserver, getTreeWalkerCount, resetTreeWalkerCount } = createMockEnv({ lang: 'en', dict });
  const observer = getObserver();
  assert.ok(observer, 'MutationObserver should be registered');
  resetTreeWalkerCount();

  // Add a dynamic subtree with text nodes and ATTRS
  const panel = new MockElement('div', { title: '数据库', 'aria-label': '关闭' });
  const input = new MockElement('input', { placeholder: '搜索目录' });
  const label = new MockText('统一搜索');
  panel.append(input);
  panel.append(label);
  body.append(panel);

  // Flush microtasks twice to ensure any spurious follow-up walk would have fired
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(label.nodeValue, 'Search');
  assert.equal(panel.getAttribute('title'), 'Databases');
  assert.equal(panel.getAttribute('aria-label'), 'Close');
  assert.equal(input.getAttribute('placeholder'), 'Search catalogue');
  assert.equal(getTreeWalkerCount(), 1, 'exactly one walk() on added subtree, zero follow-up walks from own writes');
  assert.equal(observer.callbackInvocations, 1, 'MutationObserver callback fired only once for the external insert');

  // Now mutate an attribute on panel — should call translateAttrs only, NOT walk()
  resetTreeWalkerCount();
  panel.setAttribute('title', '统一搜索');
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(panel.getAttribute('title'), 'Search');
  assert.equal(getTreeWalkerCount(), 0, 'attribute mutation must dispatch to translateAttrs, not walk()');
  assert.equal(observer.callbackInvocations, 2, 'own attribute write must not trigger a follow-up observer callback');
});

test('a second render between observer delivery and translation flush is preserved', async () => {
  const { body, MockElement, MockText } = createMockEnv({ lang: 'en', dict: { '统一搜索': 'Search', '关闭': 'Close' } });
  const panel = new MockElement('div');
  const label = new MockText('统一搜索');
  panel.append(label);
  body.append(panel);
  await Promise.resolve();
  panel.setAttribute('title', '关闭');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(panel.getAttribute('title'), 'Close');
  assert.equal(label.nodeValue, 'Search');
});

test('chunk merging, single-chunk, parent reuse, error fallback, and Chinese mode early exit', async () => {
  const coreDict = evalChunk('public/i18n/en-core.js');
  const homeDict = evalChunk('public/i18n/en-home.js');

  // 1. Multi-chunk async merge
  const s1 = makeFakeScript();
  const s2 = makeFakeScript();
  const chunks = [];
  const env1 = createMockEnv({ lang: 'en', earlyScripts: [s1, s2], chunks });
  assert.equal(env1.root.dataset.i18n, 'pending');
  chunks.push(coreDict);
  s1.fire('load');
  // Still pending until s2 settles
  assert.equal(env1.root.dataset.i18n, 'pending');
  chunks.push(homeDict);
  s2.fire('load');
  await env1.win.ChemI18n.ready;
  assert.equal(env1.root.dataset.i18n, undefined);
  assert.equal(env1.win.ChemI18N_EN || env1.win.CHEMHUB_I18N_EN ? true : false, true);
  assert.equal(env1.win.ChemI18n.t('统一搜索'), 'Search');
  assert.equal(env1.win.ChemI18n.t('搜索'), 'Search');
  assert.equal(env1.win.ChemI18n.t('正在载入完整目录…'), 'Loading the full catalogue…');

  // 2. All chunks error -> graceful fallback clears data-i18n="pending"
  const e1 = makeFakeScript();
  const e2 = makeFakeScript();
  const envErr = createMockEnv({ lang: 'en', earlyScripts: [e1, e2], chunks: [] });
  e1.fire('error');
  e2.fire('error');
  await envErr.win.ChemI18n.ready;
  assert.equal(envErr.root.dataset.i18n, undefined, 'data-i18n cleared when all chunks fail');

  // 3. Iframe parent reuse
  const envFrame = createMockEnv({ lang: 'en', parentDict: { '统一搜索': 'Search' } });
  assert.equal(envFrame.root.dataset.i18n, undefined);
  assert.equal(envFrame.win.ChemI18n.t('统一搜索'), 'Search');

  // 4. Chinese mode early exit
  const envZh = createMockEnv({ lang: 'zh-CN' });
  assert.equal(envZh.root.dataset.i18n, undefined);
  assert.equal(envZh.win.ChemI18n.lang, 'zh');
  assert.equal(envZh.win.ChemI18n.t('统一搜索'), '统一搜索');
});

test('public/i18n.js SKIP excludes .kind-icon while still translating .kind-name', async () => {
  const src = read('public/i18n.js');
  const skipMatch = src.match(/const\s+SKIP\s*=\s*'([^']+)'/);
  assert.ok(skipMatch, 'SKIP selector found in public/i18n.js');
  const selectors = skipMatch[1].split(',').map((s) => s.trim());
  assert.ok(selectors.includes('.kind-icon'), 'SKIP includes .kind-icon');

  const homeDict = evalChunk('public/i18n/en-home.js');
  const { body, MockElement, MockText } = createMockEnv({ lang: 'en', dict: homeDict });

  const row = new MockElement('div', { class: 'row-kind' });
  // Even without translate="no", .kind-icon must be skipped by SKIP.
  const tutIcon = new MockElement('span', { class: 'kind-icon' });
  const tutIconText = new MockText('文');
  tutIcon.append(tutIconText);

  const qaIcon = new MockElement('span', { class: 'kind-icon' });
  const qaIconText = new MockText('问');
  qaIcon.append(qaIconText);

  const tutName = new MockElement('span', { class: 'kind-name' });
  const tutNameText = new MockText('深度教程');
  tutName.append(tutNameText);

  const qaName = new MockElement('span', { class: 'kind-name' });
  const qaNameText = new MockText('论坛帖');
  qaName.append(qaNameText);

  row.append(tutIcon);
  row.append(qaIcon);
  row.append(tutName);
  row.append(qaName);
  body.append(row);

  await new Promise((r) => setTimeout(r, 20));

  assert.equal(tutIconText.nodeValue, '文', '.kind-icon tutorial glyph must not be translated to Papers');
  assert.equal(qaIconText.nodeValue, '问', '.kind-icon qa glyph must not be translated to Ask');
  assert.equal(tutNameText.nodeValue, homeDict['深度教程'], '.kind-name tutorial label translates normally');
  assert.equal(qaNameText.nodeValue, homeDict['论坛帖'], '.kind-name qa label translates normally');
});

function extractStaticHtmlStrings(html) {
  const HAN = /[㐀-鿿]/;
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const ATTRS = new Set(['placeholder', 'title', 'aria-label', 'alt']);
  const extracted = new Set();
  const lower = html.toLowerCase();
  let hasTitle = false;
  let hasMetaDescription = false;

  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      const text = norm(html.slice(i));
      if (text && HAN.test(text)) extracted.add(text);
      break;
    }
    if (lt > i) {
      const text = norm(html.slice(i, lt));
      if (text && HAN.test(text)) extracted.add(text);
    }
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

    if (!isClosing) {
      if (tagName === 'title') hasTitle = true;
      const attrMap = new Map();
      for (const m of tagContent.matchAll(/\s([a-zA-Z0-9_-]+)=(?:"([^"]*)"|'([^']*)')/g)) {
        const attrName = m[1].toLowerCase();
        const attrVal = norm(m[2] ?? m[3]);
        attrMap.set(attrName, attrVal);
        if (ATTRS.has(attrName) && attrVal && HAN.test(attrVal)) {
          extracted.add(attrVal);
        }
      }
      if (tagName === 'meta' && attrMap.get('name') === 'description') {
        const content = attrMap.get('content');
        if (content) {
          hasMetaDescription = true;
          extracted.add(content);
        }
      }
    }
  }

  return { extracted, hasTitle, hasMetaDescription };
}

test('My Study (public/me/index.html) loads en-me.js and translates all static strings with zero CJK leftovers', () => {
  assert.equal(chunkForPage('me/index.html'), 'me');
  const html = read('public/me/index.html');
  assert.ok(html.includes('../i18n/en-core.js'), 'public/me/index.html must load en-core.js');
  assert.ok(html.includes('../i18n/en-me.js'), 'public/me/index.html must load en-me.js');

  const coreDict = evalChunk('public/i18n/en-core.js');
  const meDict = evalChunk('public/i18n/en-me.js');
  const { win } = createMockEnv({ lang: 'en', dict: { ...coreDict, ...meDict } });
  const HAN = /[㐀-鿿]/;

  const { extracted, hasTitle, hasMetaDescription } = extractStaticHtmlStrings(html);
  assert.ok(hasTitle, 'public/me/index.html has <title>');
  assert.ok(hasMetaDescription, 'public/me/index.html has meta description');

  assert.ok(extracted.size >= 13, `expected at least 13 extracted strings from public/me/index.html, got ${extracted.size}`);
  for (const zh of extracted) {
    const translated = win.ChemI18n.t(zh);
    assert.notEqual(translated, zh, `untranslated string on My Study: ${zh}`);
    assert.ok(!HAN.test(translated), `CJK character left in My Study translation for "${zh}": "${translated}"`);
  }
});

test('Preprint Radar (public/radar/) loads en-radar.js and translates all 6 discipline groups, 28 source tooltips, and runtime errors with zero CJK leftovers', () => {
  assert.equal(chunkForPage('radar/index.html'), 'radar');
  assert.equal(chunkForPage('radar/app/index.html'), 'radar');
  const outerHtml = read('public/radar/index.html');
  const appHtml = read('public/radar/app/index.html');
  assert.ok(outerHtml.includes('../i18n/en-core.js'), 'public/radar/index.html must load en-core.js');
  assert.ok(outerHtml.includes('../i18n/en-radar.js'), 'public/radar/index.html must load en-radar.js');
  assert.ok(appHtml.includes('../../i18n/en-core.js'), 'public/radar/app/index.html must load en-core.js');
  assert.ok(appHtml.includes('../../i18n/en-radar.js'), 'public/radar/app/index.html must load en-radar.js');

  const coreDict = evalChunk('public/i18n/en-core.js');
  const radarDict = evalChunk('public/i18n/en-radar.js');
  const { win } = createMockEnv({ lang: 'en', dict: { ...coreDict, ...radarDict } });
  const HAN = /[㐀-鿿]/;

  // Single-character non-UI / operator tokens from radar-web.js must stay excluded from bundles
  // so glue() does not apply them globally across unrelated strings.
  for (const tok of ['且', '非', '雷', '达']) {
    assert.ok(!(tok in coreDict), `1-char token "${tok}" must not be in en-core.js`);
    assert.ok(!(tok in radarDict), `1-char token "${tok}" must not be in en-radar.js`);
  }

  // Decode the 6 discipline groups and 28 source definitions directly from public/radar/app/radar-web.js.
  const radarWeb = read('public/radar/app/radar-web.js')
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  const groupLabels = ['综合', '理工', '生命与医学', '地球与环境', '社会科学', '人文与传播'];
  for (const label of groupLabels) {
    assert.ok(radarWeb.includes(`"${label}"`), `expected discipline group "${label}" in radar-web.js`);
    const translated = win.ChemI18n.t(label);
    assert.notEqual(translated, label, `untranslated discipline group: ${label}`);
    assert.ok(!HAN.test(translated), `CJK left in discipline group translation for "${label}": "${translated}"`);
  }

  const sourceMatches = [...radarWeb.matchAll(/\{id:"([^"]+)",name:"([^"]+)",field:"([^"]+)",group:"([^"]+)",perDay:[^,]+,pdf:"(direct|browser)"/g)];
  assert.equal(sourceMatches.length, 28, `expected 28 preprint sources in radar-web.js, found ${sourceMatches.length}`);
  const browserSuffix = '（PDF 需在浏览器中下载）';
  for (const [, id, , field] of sourceMatches) {
    const bare = win.ChemI18n.t(field);
    assert.notEqual(bare, field, `untranslated source tooltip for ${id}: ${field}`);
    assert.ok(!HAN.test(bare), `CJK left in bare tooltip for ${id} ("${field}"): "${bare}"`);

    const withSuffix = `${field}${browserSuffix}`;
    const glued = win.ChemI18n.t(withSuffix);
    assert.notEqual(glued, withSuffix, `untranslated browser-PDF tooltip for ${id}: ${withSuffix}`);
    assert.ok(!HAN.test(glued), `CJK left in browser-PDF tooltip for ${id} ("${withSuffix}"): "${glued}"`);
  }

  const runtimeErrors = [
    '括号不匹配：多了右括号 )',
    '括号不匹配：缺少右括号 )',
    '无法解析这个表达式',
    '请给主题起个名字',
    '请填写关键词（或为 arXiv 选择分类）',
    '至少选择一个来源',
    '请输入关键词',
    '请先选择文章',
    '还没有启用的兴趣主题',
    '主题不存在',
    '任务不存在',
    '文章不存在',
    '主题「Catalysis」的关键词有误：括号不匹配：缺少右括号 )',
    'arXiv（physics.chem-ph）获取失败：HTTP 503',
    'ChemRxiv 响应太慢（超过 15 秒），请稍后再试',
    'ChemRxiv 检索失败：HTTP 500',
    'ChemRxiv 获取失败：HTTP 502',
    'arXiv 这段时间的新文章太多，只检查了最新的一部分',
  ];
  for (const msg of runtimeErrors) {
    const translated = win.ChemI18n.t(msg);
    assert.notEqual(translated, msg, `untranslated radar runtime error: ${msg}`);
    assert.ok(!HAN.test(translated), `CJK left in radar runtime error for "${msg}": "${translated}"`);
  }
});

test('static HTML attributes and titles: every section-chunked page translates placeholder, aria-label, and <title> with zero CJK leftovers', () => {
  const HAN = /[㐀-鿿]/;
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ', times: '×', middot: '·', rarr: '→', larr: '←', hellip: '…' };
  const decode = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m));
  const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

  const coreDict = evalChunk('public/i18n/en-core.js');
  const translators = new Map();
  for (const sec of Object.keys(SECTION_SOURCES)) {
    const secDict = evalChunk(`public/i18n/en-${sec}.js`);
    const { win } = createMockEnv({ lang: 'en', dict: { ...coreDict, ...secDict } });
    translators.set(sec, win.ChemI18n.t);
  }

  const sectionHtmlPages = [...new Set(Object.values(SECTION_SOURCES).flat().filter((s) => s.endsWith('.html')))].sort();
  assert.ok(sectionHtmlPages.length >= 35, `expected at least 35 section-chunked HTML pages, found ${sectionHtmlPages.length}`);

  const failures = [];
  for (const rel of sectionHtmlPages) {
    const chunk = chunkForPage(rel);
    assert.ok(chunk && translators.has(chunk), `expected section chunk for ${rel}`);
    const t = translators.get(chunk);
    const html = read(`public/${rel}`);

    const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
    if (titleMatch) {
      const titleVal = norm(decode(titleMatch[1]));
      if (HAN.test(titleVal)) {
        const out = t(titleVal);
        if (out === titleVal || HAN.test(out)) {
          failures.push(`${rel} <title>: "${titleVal}" -> "${out}"`);
        }
      }
    }

    const lower = html.toLowerCase();
    let i = 0;
    const n = html.length;
    const stack = [];
    let noTransDepth = 0;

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
      const selfClosing = tagContent.trimEnd().endsWith('/') || VOID.has(tagName);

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

      if (isClosing) {
        for (let k = stack.length - 1; k >= 0; k--) {
          if (stack[k].tag === tagName) {
            const removed = stack.splice(k);
            for (const entry of removed) if (entry.isNo) noTransDepth--;
            break;
          }
        }
        continue;
      }

      const attrMap = new Map();
      for (const m of tagContent.matchAll(/\s([a-zA-Z0-9_-]+)=(?:"([^"]*)"|'([^']*)')/g)) {
        attrMap.set(m[1].toLowerCase(), norm(decode(m[2] ?? m[3])));
      }
      const isNo = attrMap.get('translate') === 'no';
      const parentSkipped = noTransDepth > 0;

      if (!parentSkipped) {
        for (const attrName of ['placeholder', 'aria-label']) {
          const val = attrMap.get(attrName);
          if (!val || !HAN.test(val)) continue;
          // Preserve intentional bilingual controls (e.g. "上一张图 / Previous figure")
          if (/ \/ [A-Za-z]/.test(val)) continue;
          const out = t(val);
          if (out === val || HAN.test(out)) {
            failures.push(`${rel} [${attrName}]: "${val}" -> "${out}"`);
          }
        }
      }

      if (!selfClosing) {
        stack.push({ tag: tagName, isNo });
        if (isNo) noTransDepth++;
      }
    }
  }

  assert.deepEqual(failures, [], `untranslated static HTML attributes/titles found:\n${failures.join('\n')}`);
});

function extractScripts(html) {
  const scripts = [];
  const lower = html.toLowerCase();
  const n = html.length;
  let i = 0;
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
    if (!nameMatch || nameMatch[1] === '/') continue;
    const tagName = nameMatch[2].toLowerCase();
    if (tagName !== 'script' && tagName !== 'style') continue;
    const closePrefix = `</${tagName}`;
    let closeIdx = lower.indexOf(closePrefix, i);
    while (closeIdx !== -1) {
      const afterName = closeIdx + closePrefix.length;
      const ch = lower[afterName];
      if (ch === '>' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '/') {
        const closeEnd = html.indexOf('>', afterName);
        if (tagName === 'script') {
          scripts.push({
            attrs: tagContent.slice(nameMatch[0].length),
            body: html.slice(i, closeIdx),
          });
        }
        i = closeEnd === -1 ? n : closeEnd + 1;
        break;
      }
      closeIdx = lower.indexOf(closePrefix, afterName);
    }
    if (closeIdx === -1) break;
  }
  return scripts;
}

function stripHtmlTags(html) {
  let out = '';
  let inTag = false;
  let quote = '';
  for (let i = 0; i < html.length; i++) {
    const ch = html[i];
    if (inTag) {
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        inTag = false;
      }
    } else if (ch === '<') {
      inTag = true;
    } else {
      out += ch;
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

test('non-chunked HTML pages: static CJK titles, skip links, and aria-label/placeholder attributes declare English overrides', () => {
  const HAN = /[㐀-鿿]/;
  const norm = (s) => s.replace(/\s+/g, ' ').trim();
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ', times: '×', middot: '·', rarr: '→', larr: '←', hellip: '…' };
  const decode = (s) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m));
  const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const SHARED_SCRIPTS = new Set([
    'i18n.js',
    'shared-nav.js',
    'shared-widgets.js',
    'shared-live.js',
    'shared-reader.js',
    'shared-canvas-theme.js',
    'backdrop.js',
    'glossary/gloss.js',
    'search-terms.js',
  ]);
  const SKIP_PREFIXES = ['research-atlas/app/', 'nmr/nmrium/app/', 'dft/history/app/', 'qchem/app/'];
  const SKIP_FILES = new Set(['nmr/walkthrough/player.html']);

  const coreDict = evalChunk('public/i18n/en-core.js');
  const { win } = createMockEnv({ lang: 'en', dict: coreDict });
  const t = win.ChemI18n.t;
  const coreTranslates = (val) => {
    const out = t(val);
    return out !== val && !HAN.test(out);
  };

  function walkHtml(dir, base = '') {
    const out = [];
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const rel = base ? `${base}/${ent.name}` : ent.name;
      if (ent.isDirectory()) out.push(...walkHtml(join(dir, ent.name), rel));
      else if (ent.name.endsWith('.html')) out.push(rel);
    }
    return out;
  }

  const nonChunkedPages = walkHtml(PUBLIC)
    .filter((rel) => chunkForPage(rel) === null && !SKIP_FILES.has(rel) && !SKIP_PREFIXES.some((p) => rel.startsWith(p)))
    .sort();
  assert.ok(nonChunkedPages.length >= 60, `expected at least 60 non-chunked HTML pages, found ${nonChunkedPages.length}`);

  const failures = [];
  for (const rel of nonChunkedPages) {
    const html = read(`public/${rel}`);
    const pageDir = posix.dirname(rel);
    let pageJs = '';
    for (const script of extractScripts(html)) {
      const srcMatch = script.attrs.match(/\bsrc=(?:"([^"]*)"|'([^']*)')/i);
      if (!srcMatch) {
        pageJs += `\n${script.body}`;
        continue;
      }
      const src = (srcMatch[1] ?? srcMatch[2]).split(/[?#]/)[0];
      if (/^https?:\/\//i.test(src)) continue;
      const resolved = posix.normalize(src.startsWith('/') ? src.slice(1) : posix.join(pageDir === '.' ? '' : pageDir, src));
      if (SHARED_SCRIPTS.has(resolved)) continue;
      const abs = join(PUBLIC, resolved);
      if (existsSync(abs)) pageJs += `\n${readFileSync(abs, 'utf8')}`;
    }

    const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
    if (titleMatch) {
      const titleVal = norm(decode(titleMatch[1]));
      if (HAN.test(titleVal) && !coreTranslates(titleVal) && !/document\.title\s*=/.test(pageJs)) {
        failures.push(`${rel} <title>: "${titleVal}" has no en-core.js translation or document.title override`);
      }
    }

    for (const m of html.matchAll(/<a\b([^>]*\bclass=(?:"[^"]*\b(?:skip|skip-link|network-skip|cr-skip)\b[^"]*"|'[^']*\b(?:skip|skip-link|network-skip|cr-skip)\b[^']*')[^>]*)>([\s\S]*?)<\/a>/gi)) {
      const attrs = m[1];
      const inner = m[2];
      const skipText = norm(decode(inner.replace(/<[^>]+>/g, ' ')));
      if (!HAN.test(skipText)) continue;
      const dataEnMatch = attrs.match(/\bdata-en=(?:"([^"]*)"|'([^']*)')/i);
      const dataEn = dataEnMatch ? norm(decode(dataEnMatch[1] ?? dataEnMatch[2])) : '';
      const enSpanMatch = inner.match(/<span\b[^>]*\bclass=(?:"[^"]*\ben\b[^"]*"|'[^']*\ben\b[^']*')[^>]*>([\s\S]*?)<\/span>/i);
      const enSpan = enSpanMatch ? norm(decode(enSpanMatch[1].replace(/<[^>]+>/g, ' '))) : '';
      const idMatch = attrs.match(/\bid=(?:"([^"]*)"|'([^']*)')/i);
      const skipId = idMatch ? (idMatch[1] ?? idMatch[2]) : '';
      const updatedById = Boolean(skipId && pageJs.includes(skipId));
      const hasValidDataEn = Boolean(dataEn && !HAN.test(dataEn));
      const hasValidEnSpan = Boolean(enSpan && !HAN.test(enSpan));
      if (!hasValidDataEn && !hasValidEnSpan && !coreTranslates(skipText) && !updatedById) {
        failures.push(`${rel} skip link: "${skipText}" lacks CJK-free data-en, .en span, en-core.js entry, or JS override`);
      }
    }

    const hasAriaOverride = /setAttribute\s*\(\s*['"]aria-label['"]|ariaLabel\s*=/.test(pageJs);
    const hasPlaceholderOverride = /setAttribute\s*\(\s*['"]placeholder['"]|\.placeholder\s*=/.test(pageJs);

    const lower = html.toLowerCase();
    let i = 0;
    const n = html.length;
    const stack = [];
    let noTransDepth = 0;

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
      const selfClosing = tagContent.trimEnd().endsWith('/') || VOID.has(tagName);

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

      if (isClosing) {
        for (let k = stack.length - 1; k >= 0; k--) {
          if (stack[k].tag === tagName) {
            const removed = stack.splice(k);
            for (const entry of removed) if (entry.isNo) noTransDepth--;
            break;
          }
        }
        continue;
      }

      const attrMap = new Map();
      for (const m of tagContent.matchAll(/\s([a-zA-Z0-9_-]+)=(?:"([^"]*)"|'([^']*)')/g)) {
        attrMap.set(m[1].toLowerCase(), norm(decode(m[2] ?? m[3])));
      }
      const isNo = attrMap.get('translate') === 'no';
      const parentSkipped = noTransDepth > 0;

      if (!parentSkipped) {
        for (const attrName of ['placeholder', 'aria-label']) {
          const val = attrMap.get(attrName);
          if (!val || !HAN.test(val)) continue;
          if (/ \/ [A-Za-z]/.test(val)) continue;
          const dataEn = attrMap.get('data-en') || '';
          const overridden = attrName === 'aria-label' ? hasAriaOverride : hasPlaceholderOverride;
          if (!coreTranslates(val) && !(dataEn && !HAN.test(dataEn)) && !overridden) {
            failures.push(`${rel} [${attrName}]: "${val}" has no en-core.js translation or JS override`);
          }
        }
      }

      if (!selfClosing) {
        stack.push({ tag: tagName, isNo });
        if (isNo) noTransDepth++;
      }
    }
  }

  assert.deepEqual(failures, [], `untranslated non-chunked HTML metadata/accessibility found:\n${failures.join('\n')}`);
});

test('watch page (public/watch/index.html): static UI, transcript, metadata, tracks, and runtime strings support English mode without CJK leftovers', () => {
  const HAN = /[㐀-鿿]/;
  const html = read('public/watch/index.html');

  // 1. Inline stylesheet hides inactive language spans
  const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/i);
  assert.ok(styleMatch, 'expected inline <style> block in public/watch/index.html');
  assert.match(styleMatch[1], /\[lang=en\]\s*\.zh\s*,\s*\[lang=zh-CN\]\s*\.en\s*\{\s*display\s*:\s*none\s*;?\s*\}/,
    'expected bilingual display:none CSS rule matching offline.html');

  // 2. Helper to verify paired .zh and CJK-free .en spans inside a container fragment
  function assertBilingualPair(label, fragment) {
    const zhMatch = fragment.match(/<span\b[^>]*\bclass="zh"[^>]*>([\s\S]*?)<\/span>(?=\s*<span\b[^>]*\bclass="en")/i)
      || fragment.match(/<span\b[^>]*\bclass="zh"[^>]*>([\s\S]*?)<\/span>/i);
    const enMatch = fragment.match(/<span\b[^>]*\bclass="en"[^>]*>([\s\S]*?)<\/span>(?:\s*<\/span>|\s*<i\b|\s*$)/i)
      || fragment.match(/<span\b[^>]*\bclass="en"[^>]*>([\s\S]*?)<\/span>/i);
    assert.ok(zhMatch, `${label}: missing .zh span`);
    assert.ok(enMatch, `${label}: missing .en span`);
    const zhText = stripHtmlTags(zhMatch[1]);
    const enText = stripHtmlTags(enMatch[1]);
    assert.ok(zhText.length > 0 && HAN.test(zhText), `${label}: .zh span should contain Chinese text`);
    assert.ok(enText.length > 0, `${label}: .en span must not be empty`);
    assert.ok(!HAN.test(enText), `${label}: .en span must be CJK-free, got "${enText}"`);
  }

  // Static UI chrome: h1, subtitle <p>, #load, #status, transcript summary, footer link
  const h1Match = html.match(/<h1>([\s\S]*?)<\/h1>/i);
  assert.ok(h1Match, 'missing <h1>');
  assertBilingualPair('<h1>', h1Match[1]);

  const subtitleMatch = html.match(/<\/h1>\s*<p>([\s\S]*?)<\/p>/i);
  assert.ok(subtitleMatch, 'missing subtitle <p>');
  assertBilingualPair('subtitle <p>', subtitleMatch[1]);

  const loadBtnMatch = html.match(/<button\b[^>]*\bid="load"[^>]*>([\s\S]*?)<\/button>/i);
  assert.ok(loadBtnMatch, 'missing #load button');
  assertBilingualPair('#load button', loadBtnMatch[1]);

  const statusMatch = html.match(/<p\b[^>]*\bid="status"[^>]*\brole="status"[^>]*>([\s\S]*?)<\/p>/i);
  assert.ok(statusMatch, 'missing #status role="status" live region');
  assertBilingualPair('#status initial warning', statusMatch[1]);

  const summaryMatch = html.match(/<summary>([\s\S]*?)<\/summary>/i);
  assert.ok(summaryMatch, 'missing transcript <summary>');
  assertBilingualPair('transcript <summary>', summaryMatch[1]);

  const footerLinkMatch = html.match(/<\/details>\s*<p><a\s+href="\/">([\s\S]*?)<\/a><\/p>/i);
  assert.ok(footerLinkMatch, 'missing footer link');
  assertBilingualPair('footer link', footerLinkMatch[1]);

  // All 19 transcript entries
  const transcriptListMatch = html.match(/<ol\s+class="transcript-list">([\s\S]*?)<\/ol>/i);
  assert.ok(transcriptListMatch, 'missing .transcript-list');
  const items = [...transcriptListMatch[1].matchAll(/<li>([\s\S]*?)<\/li>/gi)];
  assert.equal(items.length, 19, `expected 19 transcript entries, found ${items.length}`);
  items.forEach((m, idx) => {
    const li = m[1];
    const zhStart = li.indexOf('<span class="zh">');
    const enStart = li.indexOf('<span class="en"');
    assert.ok(zhStart !== -1 && enStart !== -1 && enStart > zhStart, `transcript entry #${idx + 1}: missing paired .zh and .en spans`);
    const zhText = stripHtmlTags(li.slice(zhStart, enStart));
    const enText = stripHtmlTags(li.slice(enStart));
    assert.ok(HAN.test(zhText), `transcript entry #${idx + 1}: .zh span should contain Chinese text`);
    assert.ok(enText.length > 0 && !HAN.test(enText), `transcript entry #${idx + 1}: .en span must be non-empty and CJK-free, got "${enText}"`);
  });

  // 3. Extract inline boot and footer scripts and verify English-mode metadata, tracks, and localStorage error resilience
  const inlineScripts = extractScripts(html)
    .filter((s) => !/\bsrc=/i.test(s.attrs))
    .map((s) => s.body);
  assert.equal(inlineScripts.length, 2, `expected 2 inline scripts (boot + footer), found ${inlineScripts.length}`);
  const [bootScript, footerScript] = inlineScripts;

  // Verify static <track> elements preserve srclang="zh-CN"
  assert.match(html, /<track\b[^>]*kind="captions"[^>]*srclang="zh-CN"/i, 'captions track must keep srclang="zh-CN"');
  assert.match(html, /<track\b[^>]*kind="descriptions"[^>]*srclang="zh-CN"/i, 'descriptions track must keep srclang="zh-CN"');

  // Execute boot + footer scripts in English mode (even when localStorage throws)
  function runWatchScripts({ search = '', storedLang = null, throwStorage = false }) {
    const attrs = (init = {}) => {
      const map = new Map(Object.entries(init));
      return {
        getAttribute: (k) => map.get(k) ?? null,
        setAttribute: (k, v) => map.set(k, String(v)),
      };
    };
    const metaDesc = attrs({ name: 'description', content: '观看 MolAstria 的完整视频导览。' });
    const captionsTrack = attrs({ kind: 'captions', srclang: 'zh-CN', label: '简体中文字幕' });
    const descTrack = attrs({ kind: 'descriptions', srclang: 'zh-CN', label: '简体中文口述影像' });
    const videoEl = {
      ...attrs({ 'aria-label': 'MolAstria 完整视频导览' }),
      querySelector: (sel) => {
        if (sel.includes('captions')) return captionsTrack;
        if (sel.includes('descriptions')) return descTrack;
        return null;
      },
      addEventListener: () => {},
    };
    const statusEl = { textContent: '' };
    const loadEl = { hidden: false, addEventListener: () => {} };
    const root = { lang: 'zh-CN' };
    const doc = {
      documentElement: root,
      title: '视频导览 · MolAstria',
      querySelector: (sel) => (sel.includes('meta[name="description"]') ? metaDesc : null),
      getElementById: (id) => ({ video: videoEl, status: statusEl, load: loadEl }[id] || null),
    };
    const box = {
      document: doc,
      window: {},
      location: { search },
      URLSearchParams,
      localStorage: {
        getItem: () => {
          if (throwStorage) throw new Error('SecurityError');
          return storedLang;
        },
      },
    };
    vm.runInNewContext(bootScript, box);
    vm.runInNewContext(footerScript, box);
    return { root, doc, metaDesc, videoEl, captionsTrack, descTrack };
  }

  const enRun = runWatchScripts({ search: '?lang=en', throwStorage: true });
  assert.equal(enRun.root.lang, 'en');
  assert.ok(!HAN.test(enRun.doc.title), `English document.title must be CJK-free, got "${enRun.doc.title}"`);
  assert.ok(enRun.metaDesc.getAttribute('content') && !HAN.test(enRun.metaDesc.getAttribute('content')),
    `English meta description must be CJK-free, got "${enRun.metaDesc.getAttribute('content')}"`);
  assert.ok(!HAN.test(enRun.videoEl.getAttribute('aria-label')), 'English #video aria-label must be CJK-free');
  assert.ok(!HAN.test(enRun.captionsTrack.getAttribute('label')), 'English captions track label must be CJK-free');
  assert.ok(!HAN.test(enRun.descTrack.getAttribute('label')), 'English descriptions track label must be CJK-free');
  assert.equal(enRun.captionsTrack.getAttribute('srclang'), 'zh-CN');
  assert.equal(enRun.descTrack.getAttribute('srclang'), 'zh-CN');

  const zhFallback = runWatchScripts({ search: '', throwStorage: true });
  assert.equal(zhFallback.root.lang, 'zh-CN');
  assert.equal(zhFallback.captionsTrack.getAttribute('label'), '简体中文字幕');
  assert.equal(zhFallback.descTrack.getAttribute('label'), '简体中文口述影像');

  // 4. Verify no unbranched Chinese strings remain in status.textContent assignments or thrown Error() calls
  const statusAssignments = [...footerScript.matchAll(/status\.textContent\s*=\s*([^;]+);/g)].map((m) => m[1].trim());
  assert.ok(statusAssignments.length >= 5, `expected at least 5 status.textContent assignments, found ${statusAssignments.length}`);
  for (const rhs of statusAssignments) {
    if (rhs === "''" || rhs === '""') continue;
    const tCall = rhs.match(/^t\(\s*(['"])([\s\S]*?)\1\s*,\s*(['"])([\s\S]*?)\3\s*\)$/);
    assert.ok(tCall, `unbranched status.textContent assignment: ${rhs}`);
    assert.ok(tCall[4].trim().length > 0 && !HAN.test(tCall[4]), `English status string must be CJK-free: ${rhs}`);
  }

  const errorCalls = [];
  for (const m of footerScript.matchAll(/new\s+Error\s*\(/g)) {
    let depth = 1;
    let idx = m.index + m[0].length;
    while (idx < footerScript.length && depth > 0) {
      if (footerScript[idx] === '(') depth++;
      else if (footerScript[idx] === ')') depth--;
      idx++;
    }
    assert.equal(depth, 0, 'unterminated new Error(...) call');
    errorCalls.push(footerScript.slice(m.index + m[0].length, idx - 1).trim());
  }
  assert.ok(errorCalls.length >= 2, `expected at least 2 thrown Error() calls, found ${errorCalls.length}`);
  for (const arg of errorCalls) {
    const tCall = arg.match(/^t\(\s*(['"])([\s\S]*?)\1\s*,\s*(['"])([\s\S]*?)\3\s*\)$/);
    assert.ok(tCall, `unbranched Error() message: ${arg}`);
    assert.ok(tCall[4].trim().length > 0 && !HAN.test(tCall[4]), `English Error() message must be CJK-free: ${arg}`);
  }
});

test('SKIP-boundary attribute translation: translates UI attributes on top-level SKIP elements while preserving child content, nested translate="no", and explicit lang="zh-CN" controls', async () => {
  const dict = {
    '画一个或写一个 SMILES': 'Draw or type a SMILES',
    '加一个分子': 'Add a molecule',
    '生成的输入': 'Generated input',
    'quacc 脚本': 'quacc script',
    '把 .out / .log 的内容粘贴到这里': 'Paste the contents of .out / .log here',
    '栏目图版': 'Figures from the sections',
    '关闭': 'Close',
    '切换到中文': 'Switch to Chinese',
    'Rowan 运行脚本': 'Rowan run script',
  };
  const { body, MockElement, MockText } = createMockEnv({ lang: 'en', dict });

  // 1. Top-level <input translate="no"> translates placeholder & aria-label
  const ciOne = new MockElement('input', {
    id: 'ci-one',
    translate: 'no',
    placeholder: '画一个或写一个 SMILES',
    'aria-label': '加一个分子',
    title: '关闭',
  });

  // 2. Top-level <pre> translates aria-label while keeping <code> child text untouched
  const pre = new MockElement('pre', { id: 'in-code', 'aria-label': '生成的输入' });
  const code = new MockElement('code');
  const codeText = new MockText('生成的输入');
  code.append(codeText);
  pre.append(code);

  // 3. Top-level <textarea> translates placeholder while keeping inner text untouched
  const ta = new MockElement('textarea', { placeholder: '把 .out / .log 的内容粘贴到这里' });
  const taText = new MockText('关闭');
  ta.append(taText);

  // 4. Top-level <aside translate="no"> translates its own aria-label while preserving nested children & nested translate="no"
  const stage = new MockElement('aside', { id: 'hero-stage', translate: 'no', 'aria-label': '栏目图版' });
  const stPrev = new MockElement('button', { id: 'st-prev', 'aria-label': '上一张图 / Previous figure' });
  const nestedNo = new MockElement('div', { translate: 'no', 'aria-label': '生成的输入', title: '关闭' });
  const nestedText = new MockText('关闭');
  nestedNo.append(nestedText);
  stage.append(stPrev);
  stage.append(nestedNo);

  // 5. Intentional Chinese language-switch control (#cr-lang with explicit lang="zh-CN") stays untouched
  const crLang = new MockElement('button', {
    id: 'cr-lang',
    translate: 'no',
    lang: 'zh-CN',
    'aria-label': '中：切换到中文',
    title: '切换到中文',
  });
  const crLangText = new MockText('中');
  crLang.append(crLangText);

  const container = new MockElement('div');
  container.append(ciOne);
  container.append(pre);
  container.append(ta);
  container.append(stage);
  container.append(crLang);
  body.append(container);

  await new Promise((r) => setTimeout(r, 20));

  assert.equal(ciOne.getAttribute('placeholder'), 'Draw or type a SMILES');
  assert.equal(ciOne.getAttribute('aria-label'), 'Add a molecule');
  assert.equal(ciOne.getAttribute('title'), 'Close');

  assert.equal(pre.getAttribute('aria-label'), 'Generated input');
  assert.equal(codeText.nodeValue, '生成的输入', 'child text inside <pre><code> must stay untranslated');

  assert.equal(ta.getAttribute('placeholder'), 'Paste the contents of .out / .log here');
  assert.equal(taText.nodeValue, '关闭', 'user text inside <textarea> must stay untranslated');

  assert.equal(stage.getAttribute('aria-label'), 'Figures from the sections');
  assert.equal(stPrev.getAttribute('aria-label'), '上一张图 / Previous figure', 'bilingual button inside translate="no" must stay untouched');
  assert.equal(nestedNo.getAttribute('aria-label'), '生成的输入', 'nested translate="no" aria-label must stay untouched');
  assert.equal(nestedNo.getAttribute('title'), '关闭', 'nested translate="no" title must stay untouched');
  assert.equal(nestedText.nodeValue, '关闭', 'nested translate="no" text must stay untouched');

  assert.equal(crLang.getAttribute('aria-label'), '中：切换到中文', '#cr-lang aria-label must stay untouched');
  assert.equal(crLang.getAttribute('title'), '切换到中文', '#cr-lang title must stay untouched');
  assert.equal(crLangText.nodeValue, '中', '#cr-lang text must stay untouched');

  // 6. Subsequent attribute mutations: top-level SKIP boundary translates, nested child does not
  pre.setAttribute('aria-label', 'Rowan 运行脚本');
  nestedNo.setAttribute('aria-label', 'Rowan 运行脚本');
  crLang.setAttribute('title', '切换到中文');
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(pre.getAttribute('aria-label'), 'Rowan run script', 'mutated aria-label on top-level <pre> translates even after auto lang="zh-CN"');
  assert.equal(nestedNo.getAttribute('aria-label'), 'Rowan 运行脚本', 'mutated aria-label on nested translate="no" stays untranslated');
  assert.equal(crLang.getAttribute('title'), '切换到中文', 'mutated title on explicit lang="zh-CN" control stays untranslated');
});

test('homepage mixed-language headings retain their English wording when split into text nodes', async () => {
  const dict = { ...evalChunk('public/i18n/en-core.js'), ...evalChunk('public/i18n/en-home.js') };
  const { body, MockElement, MockText } = createMockEnv({ lang: 'en', dict });
  const expected = new Map([['SOUND & LIGHT', 'GLASS SWITCHES'], ['CONTENTS', 'All sections']]);
  const nodes = [];
  const headings = /<p class="eyebrow"><span lang="en">([^<]+)<\/span>([^<]+)<\/p>/g;
  for (const [, prefix, suffix] of read('public/index.html').matchAll(headings)) {
    const name = prefix.replace(/&amp;/g, '&');
    if (!expected.has(name)) continue;
    const heading = new MockElement('p', { class: 'eyebrow' });
    const english = new MockElement('span', { lang: 'en' });
    const lead = new MockText(name), tail = new MockText(suffix);
    english.append(lead);
    heading.append(english);
    heading.append(tail);
    body.append(heading);
    nodes.push({ lead, tail, name });
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(nodes.map((n) => n.name).sort(), [...expected.keys()].sort());
  for (const { lead, tail, name } of nodes) {
    assert.equal(lead.nodeValue + tail.nodeValue, name + ' · ' + expected.get(name));
  }
});

test('walk() executes at most 1 closest(SKIP) call per subtree and skips yielded descendants', async () => {
  const dict = {
    '统一搜索': 'Search',
    '数据库': 'Databases',
    '搜索目录': 'Search catalogue',
    '关闭': 'Close',
    '生成的输入': 'Generated input',
  };
  const { body, MockElement, MockText, getClosestCount, resetClosestCount, getTreeWalkerCount, resetTreeWalkerCount } = createMockEnv({ lang: 'en', dict });

  // Initial walk(document.documentElement) should call closest(SKIP) at most once.
  assert.ok(getClosestCount() <= 1, `initial walk called closest() ${getClosestCount()} times, expected <= 1`);

  resetClosestCount();
  resetTreeWalkerCount();

  // Build a subtree with nested elements, text nodes, attributes, and SKIP boundaries before attaching.
  const container = new MockElement('section', { title: '数据库' });
  for (let i = 0; i < 5; i++) {
    const card = new MockElement('div', { 'aria-label': '关闭' });
    const span = new MockElement('span', { title: '统一搜索' });
    span.append(new MockText('统一搜索'));
    card.append(span);
    container.append(card);
  }
  const skippedInput = new MockElement('input', { translate: 'no', placeholder: '搜索目录', 'aria-label': '关闭' });
  const skippedPre = new MockElement('pre', { 'aria-label': '生成的输入' });
  const preCode = new MockElement('code');
  preCode.append(new MockText('统一搜索'));
  skippedPre.append(preCode);
  container.append(skippedInput);
  container.append(skippedPre);

  body.append(container);
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(getTreeWalkerCount(), 1, 'walk() creates exactly one TreeWalker for the subtree');
  assert.equal(getClosestCount(), 1, 'walk() calls closest(SKIP) once on rootNode and zero times on yielded descendants or SKIP boundaries');
  assert.equal(container.getAttribute('title'), 'Databases');
  assert.equal(container.childNodes[0].getAttribute('aria-label'), 'Close');
  assert.equal(container.childNodes[0].childNodes[0].childNodes[0].nodeValue, 'Search');
  assert.equal(skippedInput.getAttribute('placeholder'), 'Search catalogue');
  assert.equal(skippedInput.getAttribute('aria-label'), 'Close');
  assert.equal(skippedPre.getAttribute('aria-label'), 'Generated input');
  assert.equal(preCode.childNodes[0].nodeValue, '统一搜索', 'child text inside <pre> stays untranslated');

  // Appending a nested SKIP element directly inside an existing SKIP parent must not translate its boundary attrs.
  const nestedSkip = new MockElement('div', { translate: 'no', 'aria-label': '关闭', title: '数据库' });
  skippedPre.append(nestedSkip);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(nestedSkip.getAttribute('aria-label'), '关闭', 'nested SKIP boundary aria-label stays untranslated');
  assert.equal(nestedSkip.getAttribute('title'), '数据库', 'nested SKIP boundary title stays untranslated');
});

test('flush() prunes queued descendants and descendant attribute mutations when an ancestor is in the same batch', async () => {
  const dict = {
    '统一搜索': 'Search',
    '数据库': 'Databases',
    '关闭': 'Close',
    '搜索目录': 'Search catalogue',
  };
  const { body, MockElement, MockText, getTreeWalkerCount, resetTreeWalkerCount, getClosestCount, resetClosestCount } = createMockEnv({ lang: 'en', dict });

  const standalone = new MockElement('div', { title: '数据库' });
  body.append(standalone);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(standalone.getAttribute('title'), 'Databases');

  resetTreeWalkerCount();
  resetClosestCount();

  // Queue a parent container together with nested descendants and descendant attribute mutations in one batch.
  const section = new MockElement('section', { title: '数据库' });
  body.append(section);
  const cards = [];
  for (let i = 0; i < 4; i++) {
    const card = new MockElement('div');
    section.append(card);
    card.setAttribute('title', '关闭');
    const label = new MockElement('span');
    card.append(label);
    label.setAttribute('aria-label', '搜索目录');
    const txt = new MockText('统一搜索');
    label.append(txt);
    cards.push({ card, label, txt });
  }

  await new Promise((r) => setTimeout(r, 20));

  assert.equal(getTreeWalkerCount(), 1, 'flush() walks only the top-level section once with zero redundant descendant walks');
  assert.equal(getClosestCount(), 1, 'flush() runs zero redundant closest(SKIP) checks for queued descendants or their attribute mutations');
  assert.equal(section.getAttribute('title'), 'Databases');
  for (const { card, label, txt } of cards) {
    assert.equal(card.getAttribute('title'), 'Close');
    assert.equal(label.getAttribute('aria-label'), 'Search catalogue');
    assert.equal(txt.nodeValue, 'Search');
  }

  // Standalone attribute mutation outside a queued container still translates in the same batch.
  resetTreeWalkerCount();
  resetClosestCount();
  const section2 = new MockElement('section');
  body.append(section2);
  const child = new MockElement('span');
  section2.append(child);
  child.setAttribute('title', '关闭');
  standalone.setAttribute('title', '统一搜索');

  await new Promise((r) => setTimeout(r, 20));

  assert.equal(getTreeWalkerCount(), 1, 'only section2 is walked');
  assert.equal(getClosestCount(), 2, '1 closest(SKIP) for section2 walk root + 1 for standalone attribute target');
  assert.equal(child.getAttribute('title'), 'Close');
  assert.equal(standalone.getAttribute('title'), 'Search');
});
