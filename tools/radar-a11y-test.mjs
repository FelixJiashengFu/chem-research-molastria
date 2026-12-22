// Preprint Radar (public/radar/) WCAG 2.2 accessibility and vendor-radar.ts regression tests.
//   node --test tools/radar-a11y-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = new URL('../', import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, ROOT), 'utf8');

function makeElement(id = '') {
  const attrs = new Map();
  return {
    id,
    innerHTML: '',
    textContent: '',
    className: '',
    hidden: false,
    scrollTop: 0,
    dataset: {},
    style: {},
    children: [],
    attrs,
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {},
    removeEventListener() {},
    append(...nodes) { this.children.push(...nodes); },
    remove() {},
    focus() {},
    click() {},
    insertAdjacentHTML() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
  };
}

async function loadRadarToast({ withSharedLive = true } = {}) {
  const appSrc = read('public/radar/app/app.js');
  const announced = [];
  const toasts = makeElement('toasts');
  const elements = new Map([
    ['#main', makeElement('main')],
    ['#modal', makeElement('modal')],
    ['#nav', makeElement('nav')],
    ['#side-foot', makeElement('side-foot')],
    ['#jobs', makeElement('jobs')],
    ['#selbar', makeElement('selbar')],
    ['#strip', makeElement('strip')],
    ['#feed', makeElement('feed')],
    ['#feed-more', makeElement('feed-more')],
    ['#toasts', toasts],
  ]);

  const windowMock = {
    addEventListener() {},
    removeEventListener() {},
    radarWeb: {
      request(p) {
        if (p === '/api/state') {
          return Promise.resolve({
            version: '1.1.0',
            sources: [],
            topics: [],
            jobs: [],
            running: false,
            unread: 0,
            settings: { scheduleEnabled: false, scheduleMode: 'daily', dailyTime: '08:00', intervalValue: 6, intervalUnit: 'hours', notify: false },
            links: { download: 'https://example.com/d', repo: 'https://example.com/r', web: 'https://molastria.com/radar/' },
          });
        }
        return Promise.resolve({ batches: [], hasMore: false });
      },
    },
  };
  if (withSharedLive) {
    windowMock.MolAstriaWidgets = {
      announce(msg, politeness) {
        announced.push({ msg, politeness });
      },
    };
  }

  const sandbox = {
    window: windowMock,
    document: {
      hidden: true,
      documentElement: { lang: 'zh-CN', dataset: {} },
      head: makeElement('head'),
      querySelector: (sel) => elements.get(sel) ?? null,
      querySelectorAll: () => [],
      createElement: (tag) => makeElement(tag),
      addEventListener() {},
      removeEventListener() {},
    },
    location: { hash: '#/feed', search: '' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { clipboard: { writeText: async () => {} } },
    confirm: () => true,
    setTimeout: () => 0,
    clearTimeout: () => {},
    Date, Math, Map, Set, Promise, Error, Number, String, Boolean, Array, Object, JSON, RegExp, URL, URLSearchParams, Blob,
    encodeURIComponent, decodeURIComponent, isNaN, console,
  };
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  const wrapped = `(async () => {\n${appSrc}\nreturn { toast };\n})()`;
  const { toast } = await vm.runInContext(wrapped, ctx, { filename: 'public/radar/app/app.js' });
  return { toast, announced, toasts };
}

test('toast() routes through MolAstriaWidgets.announce with polite/assertive channels and falls back locally when absent', async () => {
  const live = await loadRadarToast({ withSharedLive: true });
  live.toast('Saved topic', false);
  live.toast('Query required', true);
  assert.deepEqual(live.announced, [
    { msg: 'Saved topic', politeness: 'polite' },
    { msg: 'Query required', politeness: 'assertive' },
  ]);
  assert.equal(live.toasts.children.length, 2);
  assert.equal(live.toasts.children[0].getAttribute('role'), null, 'must not double-announce when shared-live is present');
  assert.equal(live.toasts.children[1].getAttribute('role'), null, 'must not double-announce when shared-live is present');

  const fallback = await loadRadarToast({ withSharedLive: false });
  fallback.toast('Saved topic', false);
  fallback.toast('Query required', true);
  assert.equal(fallback.toasts.children[0].getAttribute('role'), 'status');
  assert.equal(fallback.toasts.children[0].getAttribute('aria-live'), 'polite');
  assert.equal(fallback.toasts.children[1].getAttribute('role'), 'alert');
  assert.equal(fallback.toasts.children[1].getAttribute('aria-live'), 'assertive');
});

test('HTML and CSS contracts enforce live regions, focus rings, motion sync, and 320px reflow', () => {
  const appHtml = read('public/radar/app/index.html');
  assert.match(appHtml, /s\.getItem\("molastria-motion"\)/);
  assert.match(appHtml, /d\.dataset\.motion="off"/);
  assert.match(appHtml, /<script src="\.\.\/\.\.\/shared-live\.js" defer><\/script>/);
  assert.match(appHtml, /<script src="\.\.\/\.\.\/shared-widgets\.js" defer data-skip-link><\/script>/);
  assert.match(appHtml, /<main id="main" tabindex="-1"><\/main>/);
  assert.match(appHtml, /<div id="jobs" class="jobs" aria-live="polite"><\/div>/);

  const wrapperHtml = read('public/radar/index.html');
  assert.match(wrapperHtml, /s\.getItem\("molastria-motion"\)/);
  assert.match(wrapperHtml, /r\.dataset\.motion\s*=\s*root\.dataset\.motion/);
  assert.match(wrapperHtml, /window\.addEventListener\('molastria:motion',\s*sync\)/);

  const css = read('public/radar/app/style.css');
  assert.match(css, /--faint:\s*#6f6250;/);
  assert.doesNotMatch(css, /--faint:\s*#9a8d7a;/);
  assert.equal(css.match(/--faint:\s*#a29680;/g)?.length, 2, 'both dark blocks should define --faint: #a29680');
  assert.doesNotMatch(css, /--faint:\s*#847965;/);
  assert.equal(css.match(/--accent:\s*#e07d6f;/g)?.length, 2, 'both dark blocks should define --accent: #e07d6f');
  assert.doesNotMatch(css, /--accent:\s*#d46a5b;/);
  assert.equal(css.match(/--accent-hover:\s*#eb9385;/g)?.length, 2, 'both dark blocks should define --accent-hover: #eb9385');
  assert.match(css, /\.pill\.gone\s*\{\s*background:\s*var\(--line\);\s*color:\s*var\(--text\);\s*\}/);
  assert.match(css, /--focus-ring:\s*var\(--accent\);/);
  assert.doesNotMatch(css, /outline:\s*none;/);
  assert.doesNotMatch(css, /box-shadow:\s*0 0 0 3px var\(--accent-soft\);/);
  assert.match(css, /:focus-visible\s*\{\s*outline:\s*2px solid var\(--focus-ring\);\s*outline-offset:\s*2px;/);
  assert.match(css, /\.switch input:focus-visible \+ span\s*\{\s*outline:\s*2px solid var\(--focus-ring\);\s*outline-offset:\s*2px;/);
  assert.match(css, /minmax\(min\(300px,\s*100%\),\s*1fr\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.dot\.busy,\s*\.spinner,\s*\.toast\s*\{\s*animation:\s*none;/);
  assert.match(css, /:root\[data-motion="off"\]\s*\.dot\.busy,[\s\S]*?:root\[data-motion="off"\]\s*\.spinner,[\s\S]*?:root\[data-motion="off"\]\s*\.toast\s*\{\s*animation:\s*none;/);
  assert.match(css, /\.sr-only\s*\{[^}]*position:\s*absolute;/);
  assert.match(css, /\.field > div:first-child b,\s*\.field > div:first-child label\s*\{/);
  assert.match(css, /\.field \.ctl-group\s*\{[^}]*border:\s*0;/);
});

async function loadRadarInteractive({ lang = 'zh-CN', withSharedWidgets = false } = {}) {
  const appSrc = read('public/radar/app/app.js');
  const widgetsSrc = withSharedWidgets ? read('public/shared-widgets.js') : '';
  const docListeners = new Map();
  let activeElement = null;
  let popmenuNode = null;
  const focusLog = [];

  function makeNode(tag, { id = '', attrs = {}, classes = [], dataset = {}, parent = null } = {}) {
    const attrMap = new Map(Object.entries(attrs));
    const cls = new Set(classes);
    const listeners = new Map();
    const node = {
      tagName: tag.toUpperCase(),
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      className: classes.join(' '),
      hidden: false,
      scrollTop: 0,
      isConnected: true,
      parentElement: parent,
      dataset: { ...dataset },
      style: {},
      children: [],
      setAttribute(k, v) { attrMap.set(k, String(v)); },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      hasAttribute(k) { return attrMap.has(k); },
      removeAttribute(k) { attrMap.delete(k); },
      classList: {
        add(c) { cls.add(c); },
        remove(c) { cls.delete(c); },
        toggle(c, force) {
          const on = force === undefined ? !cls.has(c) : Boolean(force);
          if (on) cls.add(c);
          else cls.delete(c);
          return on;
        },
        contains(c) { return cls.has(c); },
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type);
        if (!list) return;
        const i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      },
      dispatch(type, ev = {}) {
        const event = {
          target: node,
          defaultPrevented: false,
          preventDefault() { this.defaultPrevented = true; },
          stopPropagation() {},
          ...ev,
        };
        for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
        return event;
      },
      append(...nodes) {
        for (const n of nodes) {
          n.parentElement = node;
          node.children.push(n);
          if (n.id === 'popmenu') popmenuNode = n;
        }
      },
      remove() {
        node.isConnected = false;
        if (node.id === 'popmenu' && popmenuNode === node) popmenuNode = null;
      },
      focus() {
        activeElement = node;
        focusLog.push(node.id || node.getAttribute('data-act') || node.getAttribute('data-m') || node.getAttribute('data-i') || node.tagName);
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === node) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      closest(sel) {
        let cur = node;
        while (cur) {
          if (sel === '.menu-wrap' && cur.classList.contains('menu-wrap')) return cur;
          if (sel === '.src-groups' && cur.classList.contains('src-groups')) return cur;
          if (sel === 'button' && cur.tagName === 'BUTTON') return cur;
          if (sel === '[data-src]' && 'src' in cur.dataset) return cur;
          if (sel === '[data-src-group]' && 'srcGroup' in cur.dataset) return cur;
          if (sel === '[data-src-preset]' && 'srcPreset' in cur.dataset) return cur;
          if (sel === '[data-cat]' && 'cat' in cur.dataset) return cur;
          if (sel === '[data-m]' && 'm' in cur.dataset) return cur;
          if (sel === '[data-act]' && 'act' in cur.dataset) return cur;
          if (sel === '.paper' && cur.classList.contains('paper')) return cur;
          if ((sel === '[hidden]' || sel === '[hidden],[inert]') && (cur.hidden || cur.hasAttribute('inert'))) return cur;
          if (sel === 'details' && cur.tagName === 'DETAILS') return cur;
          if (sel === 'summary' && cur.tagName === 'SUMMARY') return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return node.querySelectorAll(sel)[0] ?? null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children) {
            if (sel === '[role="menuitem"]' && c.getAttribute('role') === 'menuitem') out.push(c);
            else if (sel === '[data-src]' && 'src' in c.dataset) out.push(c);
            else if (sel.startsWith('[data-cat="') && c.dataset.cat === sel.slice(11, -2)) out.push(c);
            else if (sel === '[data-m="close"]' && c.dataset.m === 'close') out.push(c);
            else if (sel === '.abstract' && c.classList.contains('abstract')) out.push(c);
            else if (sel === 'span' && c.tagName === 'SPAN') out.push(c);
            else if (sel === '[data-act="toggle"] span' && c.tagName === 'SPAN' && c.parentElement?.dataset?.act === 'toggle') out.push(c);
            else if (sel.startsWith('[data-act="') && sel.endsWith('"]') && c.dataset.act === sel.slice(11, -2).replace(/\\(.)/g, '$1')) out.push(c);
            else if (sel.startsWith('.paper[data-uid="')) {
              const m = /^\.paper\[data-uid="((?:\\.|[^"\\])*)"\](?:\s+\[data-act="((?:\\.|[^"\\])*)"\])?$/.exec(sel);
              if (m) {
                const uid = m[1].replace(/\\(.)/g, '$1');
                const act = m[2]?.replace(/\\(.)/g, '$1');
                if (!act && c.classList.contains('paper') && c.dataset.uid === uid) out.push(c);
                else if (act && c.dataset.act === act && c.closest('.paper')?.dataset?.uid === uid) out.push(c);
              }
            }
            else if (sel.includes('a[href]') && (c.tagName === 'BUTTON' || c.tagName === 'INPUT' || c.tagName === 'TEXTAREA')) out.push(c);
            walk(c);
          }
        };
        walk(node);
        return out;
      },
    };
    return node;
  }

  const body = makeNode('body', { id: 'body' });
  const main = makeNode('main', { id: 'main', attrs: { tabindex: '-1' }, parent: body });
  const modal = makeNode('div', { id: 'modal', parent: body });
  modal.hidden = true;
  const tnInput = makeNode('input', { id: 'tn', parent: modal });
  const tqInput = makeNode('textarea', { id: 'tq', parent: modal });
  const closeBtn = makeNode('button', { id: 'modal-close', attrs: { 'data-m': 'close' }, dataset: { m: 'close' }, parent: modal });
  const saveBtn = makeNode('button', { id: 'modal-save', attrs: { 'data-m': 'save' }, dataset: { m: 'save' }, parent: modal });
  const tpreview = makeNode('div', { id: 'tpreview', parent: modal });
  const topicFilter = makeNode('div', { id: 'topic-filter', parent: main });
  const elements = new Map([
    ['#main', main],
    ['#modal', modal],
    ['#nav', makeNode('nav', { id: 'nav' })],
    ['#side-foot', makeNode('div', { id: 'side-foot' })],
    ['#jobs', makeNode('div', { id: 'jobs' })],
    ['#selbar', makeNode('div', { id: 'selbar' })],
    ['#strip', makeNode('div', { id: 'strip' })],
    ['#feed', makeNode('div', { id: 'feed' })],
    ['#feed-more', makeNode('div', { id: 'feed-more' })],
    ['#toasts', makeNode('div', { id: 'toasts' })],
    ['#topic-filter', topicFilter],
    ['#sresults', makeNode('div', { id: 'sresults' })],
    ['#smore', makeNode('div', { id: 'smore' })],
    ['#tn', tnInput],
    ['#tq', tqInput],
    ['#tpreview', tpreview],
    ['#tq-check', makeNode('small', { id: 'tq-check' })],
    ['#tcat-extra', makeNode('input', { id: 'tcat-extra' })],
  ]);

  const doc = {
    hidden: true,
    body,
    documentElement: { lang, dataset: {} },
    head: makeNode('head', { id: 'head' }),
    get activeElement() { return activeElement ?? body; },
    set activeElement(v) { activeElement = v; },
    querySelector(sel) {
      if (sel === '#popmenu') return popmenuNode;
      if (sel.startsWith('#topic-filter [data-act="filter"][data-id="')) {
        const id = sel.slice('#topic-filter [data-act="filter"][data-id="'.length, -2);
        return topicFilter.children.find((c) => c.dataset.id === id) ?? null;
      }
      if (sel.startsWith('.paper[data-uid="')) {
        return elements.get('#feed')?.querySelector(sel) ?? null;
      }
      return elements.get(sel) ?? null;
    },
    querySelectorAll: () => [],
    createElement(tag) {
      const el = makeNode(tag);
      Object.defineProperty(el, 'innerHTML', {
        get() { return this._html ?? ''; },
        set(html) {
          this._html = html;
          this.children = [];
          const re = /<button\b([^>]*)>/g;
          let m;
          while ((m = re.exec(html))) {
            const attrsStr = m[1];
            const attrs = {};
            for (const am of attrsStr.matchAll(/([\w-]+)="([^"]*)"/g)) attrs[am[1]] = am[2];
            const dataset = {};
            if ('data-i' in attrs) dataset.i = attrs['data-i'];
            this.children.push(makeNode('button', { id: `mi-${attrs['data-i'] ?? this.children.length}`, attrs, dataset, parent: this }));
          }
        },
      });
      return el;
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    dispatchKey(key, extra = {}) {
      const ev = {
        key,
        shiftKey: false,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {},
        ...extra,
      };
      for (const fn of [...(docListeners.get('keydown') ?? [])]) fn(ev);
      return ev;
    },
  };

  // Wire modal.children when openTopicEditor sets modal.innerHTML
  let modalHtml = '';
  Object.defineProperty(modal, 'innerHTML', {
    get() { return modalHtml; },
    set(html) {
      modalHtml = html;
      modal.children = html ? [closeBtn, tnInput, tqInput, saveBtn] : [];
    },
  });

  const windowMock = {
    addEventListener() {},
    removeEventListener() {},
    radarWeb: {
      request(p) {
        if (p === '/api/state') {
          return Promise.resolve({
            version: '1.1.0',
            sources: [
              { id: 'arxiv', name: 'arXiv', group: 'multi', field: 'Physics', default: true },
              { id: 'chemrxiv', name: 'ChemRxiv', group: 'chem', field: 'Chemistry', default: true },
              { id: 'biorxiv', name: 'bioRxiv', group: 'bio', field: 'Biology', default: false },
            ],
            sourceGroups: [['multi', '综合'], ['chem', '化学'], ['bio', '生物']],
            topics: [
              { id: 1, name: 'AI × 化学', query: 'ml', sources: ['arxiv'], arxivCats: ['physics.chem-ph'], enabled: true },
              { id: 2, name: '催化', query: 'catal*', sources: ['chemrxiv'], arxivCats: [], enabled: true },
            ],
            jobs: [],
            running: false,
            unread: 0,
            settings: { scheduleEnabled: false, scheduleMode: 'daily', dailyTime: '08:00', intervalValue: 6, intervalUnit: 'hours', notify: false },
            links: { download: 'https://example.com/d', repo: 'https://example.com/r', web: 'https://molastria.com/radar/' },
          });
        }
        if (p === '/api/topics/preview') return Promise.resolve({ notes: [], total: 0, papers: [] });
        return Promise.resolve({ batches: [], hasMore: false });
      },
    },
  };

  const sandbox = {
    window: windowMock,
    document: doc,
    CSS: { escape: (s) => String(s).replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~\s])/g, '\\$1') },
    location: { hash: '#/feed', search: '' },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { clipboard: { writeText: async () => {} } },
    confirm: () => true,
    setTimeout: () => 0,
    clearTimeout: () => {},
    Date, Math, Map, Set, WeakMap, Promise, Error, Number, String, Boolean, Array, Object, JSON, RegExp, URL, URLSearchParams, Blob,
    encodeURIComponent, decodeURIComponent, isNaN, console,
  };
  sandbox.globalThis = sandbox;
  doc.readyState = 'complete';

  const ctx = vm.createContext(sandbox);
  if (withSharedWidgets) {
    vm.runInContext(widgetsSrc, ctx, { filename: 'public/shared-widgets.js' });
  }
  const wrapped = `(async () => {\n${appSrc}\nreturn { loadFeed, doSearch, ops, card, rerender, setExpanded, paperAction, I, sourceChips, chipClick, openMenu, closeMenu, openTopicEditor, closeModal, renderTopicFilter, batchHtml, tplCard, topicCard, state };\n})()`;
  const exports = await vm.runInContext(wrapped, ctx, { filename: 'public/radar/app/app.js' });
  return { ...exports, web: windowMock.radarWeb, window: windowMock, doc, main, feed: elements.get('#feed'), modal, closeBtn, tnInput, saveBtn, topicFilter, focusLog, makeNode, getPopmenu: () => popmenuNode };
}

test('late search results and errors cannot overwrite a newer query or duplicate its papers', async () => {
  const r = await loadRadarInteractive();
  r.state.route = 'search';
  const queue = [];
  r.web.request = () => new Promise((resolve, reject) => queue.push({ resolve, reject }));
  const search = (q) => {
    Object.assign(r.state.search, { q, sources: ['arxiv'] });
    return r.doSearch(0);
  };
  const paper = { uid: 'arxiv:01', source: 'arxiv', titleHtml: 'New result', categories: [], updated: '2026-01-01' };
  const first = search('old-1');
  const second = search('old-2');
  const current = search('current');
  queue[2].resolve({ papers: [paper, paper], interpreted: 'current' });
  await current;
  queue[0].resolve({ papers: [], interpreted: 'old-1' });
  queue[1].reject(new Error('late failure'));
  await Promise.all([first, second]);
  assert.equal(r.state.search.interpreted, 'current');
  assert.equal(r.state.search.results.length, 1);
  assert.match(r.doc.querySelector('#sresults').innerHTML, /New result/);
  const failed = search('unavailable');
  queue[3].reject(new Error('Service unavailable'));
  await failed;
  assert.match(r.doc.querySelector('#sresults').innerHTML, /Service unavailable/);
  assert.equal(r.state.search.results.length, 0);
  assert.equal(r.state.search.interpreted, '');
});

test('a slow feed cannot replace a newer topic filter or advance its pagination', async () => {
  const r = await loadRadarInteractive();
  const queue = [];
  r.web.request = () => new Promise((resolve) => queue.push(resolve));
  r.state.feedTopic = 1;
  const slow = r.loadFeed(false);
  r.state.feedTopic = 2;
  const latest = r.loadFeed(false);
  queue[1]({ batches: [], hasMore: false });
  await latest;
  const feed = r.doc.querySelector('#feed');
  const expected = feed.innerHTML;
  queue[0]({ batches: [{ run: { id: 7, startedAt: '2026-01-01', trigger: 'manual' }, papers: [] }], hasMore: true });
  await slow;
  assert.equal(r.state.feedOffset, 0);
  assert.equal(feed.innerHTML, expected);
  assert.equal(r.doc.querySelector('#feed-more').innerHTML, '');
});

test('parsed queries preserve parentheses and translate all operators in English only', async () => {
  const en = await loadRadarInteractive({ lang: 'en' });
  const zh = await loadRadarInteractive();
  const query = '非 review 或 (非 methods 且 catalyst) 且 非 abstract';
  assert.equal(zh.ops(query), query);
  assert.equal(en.ops(query), 'NOT review OR (NOT methods AND catalyst) AND NOT abstract');
});

test('repeated papers have distinct checkbox labels tied to their own headings', async () => {
  const r = await loadRadarInteractive();
  const paper = { uid: 'arxiv:01/2', titleHtml: 'Example title', source: 'arxiv', categories: [], updated: '2026-01-01' };
  const ids = [r.card(paper), r.card(paper)].map((html) => {
    const [, id] = /<h3 class="title" id="([^"]+)"/.exec(html);
    assert.ok(html.includes('aria-labelledby="' + id + '-sel ' + id + '"'));
    return id;
  });
  assert.notEqual(ids[0], ids[1]);
});

test('dialog ARIA, decorative SVG hiding, focus trap, previewNow focus, and focus restoration with #main fallback', async () => {
  const zh = await loadRadarInteractive({ lang: 'zh-CN' });
  assert.match(zh.I('x'), /aria-hidden="true"/);

  // Opener button focused before opening topic editor
  const opener = zh.makeNode('button', { id: 'opener-btn', parent: zh.main });
  opener.focus();

  zh.openTopicEditor({ id: 1, name: 'AI', query: 'ml', sources: ['arxiv'], arxivCats: ['physics.chem-ph'], enabled: true });
  assert.equal(zh.modal.hidden, false);
  assert.match(zh.modal.innerHTML, /<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="modal-title">/);
  assert.match(zh.modal.innerHTML, /<h2 id="modal-title">编辑主题<\/h2>/);
  assert.match(zh.modal.innerHTML, /<button type="button" class="btn ghost x" data-m="close" aria-label="关闭">/);
  assert.match(zh.modal.innerHTML, /<button type="button" class="chip on" data-cat="physics\.chem-ph" aria-pressed="true"/);
  assert.match(zh.modal.innerHTML, /<button type="button" class="chip" data-cat="cs\.LG" aria-pressed="false"/);
  assert.equal(zh.doc.activeElement, zh.tnInput, 'edit path should focus #tn');

  // Tab from last focusable wraps to first; Shift+Tab from first wraps to last
  zh.saveBtn.focus();
  const tabEv = zh.doc.dispatchKey('Tab', { shiftKey: false });
  assert.equal(tabEv.defaultPrevented, true);
  assert.equal(zh.doc.activeElement, zh.closeBtn, 'Tab at last element must wrap to first focusable');

  const shiftTabEv = zh.doc.dispatchKey('Tab', { shiftKey: true });
  assert.equal(shiftTabEv.defaultPrevented, true);
  assert.equal(zh.doc.activeElement, zh.saveBtn, 'Shift+Tab at first element must wrap to last focusable');

  // Escape closes modal and restores focus to connected opener
  const escEv = zh.doc.dispatchKey('Escape');
  assert.equal(escEv.defaultPrevented, true);
  assert.equal(zh.modal.hidden, true);
  assert.equal(zh.doc.activeElement, opener, 'Escape must restore focus to opener');

  // previewNow path moves focus inside dialog; detached opener falls back to #main
  opener.focus();
  zh.openTopicEditor({ id: 1, name: 'AI', query: 'ml', sources: ['arxiv'], arxivCats: [], enabled: true }, null, true);
  assert.equal(zh.doc.activeElement, zh.closeBtn, 'previewNow path must move focus into dialog');
  opener.isConnected = false;
  zh.closeModal();
  assert.equal(zh.doc.activeElement, zh.main, 'detached opener must fall back to #main');

  // English localization check
  const en = await loadRadarInteractive({ lang: 'en' });
  en.openTopicEditor();
  assert.match(en.modal.innerHTML, /aria-label="Close"/);
});

test('batch menu button ARIA, popup menu roles, arrow/Home/End navigation, and Escape/Tab focus restoration', async () => {
  const zh = await loadRadarInteractive({ lang: 'zh-CN' });
  const htmlZh = zh.batchHtml({ run: { id: 42, startedAt: '2026-01-01T00:00:00Z', trigger: 'manual' }, papers: [] });
  assert.match(
    htmlZh,
    /<button type="button" class="btn small" data-act="batch-menu" data-run="42" aria-haspopup="menu" aria-expanded="false" aria-label="更多批次操作">/,
  );

  const en = await loadRadarInteractive({ lang: 'en' });
  const htmlEn = en.batchHtml({ run: { id: 7, startedAt: '2026-01-01T00:00:00Z', trigger: 'manual' }, papers: [] });
  assert.match(htmlEn, /aria-label="More batch actions"/);

  const wrap = zh.makeNode('div', { id: 'wrap', classes: ['menu-wrap'], parent: zh.main });
  const trigger = zh.makeNode('button', {
    id: 'batch-menu-trigger',
    attrs: { 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
    parent: wrap,
  });
  let ran = '';
  zh.openMenu(trigger, [
    { label: '逐篇 PDF', run: () => { ran = 'sep'; } },
    { label: '摘要清单 PDF', run: () => { ran = 'dig'; } },
    { label: '本批全部标为已读', run: () => { ran = 'read'; } },
  ]);

  const pop = zh.getPopmenu();
  assert.ok(pop, '#popmenu must be mounted');
  assert.equal(pop.getAttribute('role'), 'menu');
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(trigger.getAttribute('aria-controls'), 'popmenu');
  assert.equal(pop.children.length, 3);
  assert.equal(pop.children[0].getAttribute('role'), 'menuitem');
  assert.equal(pop.children[0].getAttribute('type'), 'button');
  assert.equal(zh.doc.activeElement, pop.children[0], 'openMenu must focus first menuitem');

  pop.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(zh.doc.activeElement, pop.children[1]);
  pop.dispatch('keydown', { key: 'End' });
  assert.equal(zh.doc.activeElement, pop.children[2]);
  pop.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(zh.doc.activeElement, pop.children[0], 'ArrowDown should wrap to first item');
  pop.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(zh.doc.activeElement, pop.children[2], 'ArrowUp should wrap to last item');
  pop.dispatch('keydown', { key: 'Home' });
  assert.equal(zh.doc.activeElement, pop.children[0]);

  // Escape dismisses menu, resets aria-expanded, and restores focus to trigger
  pop.dispatch('keydown', { key: 'Escape' });
  assert.equal(zh.getPopmenu(), null);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(trigger.getAttribute('aria-controls'), null);
  assert.equal(zh.doc.activeElement, trigger);

  // Tab also dismisses menu and restores focus to trigger
  zh.openMenu(trigger, [{ label: '逐篇 PDF', run: () => {} }]);
  const pop2 = zh.getPopmenu();
  const tabEv = pop2.dispatch('keydown', { key: 'Tab' });
  assert.equal(tabEv.defaultPrevented, true);
  assert.equal(zh.getPopmenu(), null);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(zh.doc.activeElement, trigger);
  assert.equal(ran, '');
});

test('interactive chips render as native buttons with aria-pressed while display chips remain spans', async () => {
  const r = await loadRadarInteractive({ lang: 'zh-CN' });

  // Topic filter chips
  r.renderTopicFilter();
  assert.match(r.topicFilter.innerHTML, /<button type="button" class="chip on" data-act="filter" data-id="0" aria-pressed="true">全部主题<\/button>/);
  assert.match(r.topicFilter.innerHTML, /<button type="button" class="chip" data-act="filter" data-id="1" aria-pressed="false">AI × 化学<\/button>/);
  assert.doesNotMatch(r.topicFilter.innerHTML, /<span class="chip/);

  // Filter handler restores focus to the active filter button after re-rendering
  const btn1 = r.makeNode('button', { id: 'f1', dataset: { act: 'filter', id: '1' }, parent: r.topicFilter });
  r.topicFilter.children = [btn1];
  await r.state.handlers.filter(btn1);
  assert.equal(r.doc.activeElement, btn1, 'filter handler must restore focus to active filter chip');

  // Source chips & preset buttons
  const srcHtml = r.sourceChips('ssrc', ['arxiv']);
  assert.match(srcHtml, /<button type="button" class="chip src-chip on" data-src="arxiv" aria-pressed="true"/);
  assert.match(srcHtml, /<button type="button" class="chip src-chip" data-src="chemrxiv" aria-pressed="false"/);
  assert.match(srcHtml, /<button type="button" class="chip ghost-chip" data-src-preset="default"/);
  assert.doesNotMatch(srcHtml, /<span class="chip/);

  // chipClick syncs aria-pressed for single chip, group toggle, and presets
  const groups = r.makeNode('div', { id: 'ssrc', classes: ['src-groups'] });
  const row = r.makeNode('div', { classes: ['src-group'], parent: groups });
  const groupBtn = r.makeNode('button', { dataset: { srcGroup: 'multi' }, parent: row });
  const c1 = r.makeNode('button', { classes: ['chip', 'on'], attrs: { 'aria-pressed': 'true' }, dataset: { src: 'arxiv' }, parent: row });
  const c2 = r.makeNode('button', { classes: ['chip'], attrs: { 'aria-pressed': 'false' }, dataset: { src: 'chemrxiv' }, parent: row });
  row.children = [groupBtn, c1, c2];
  const presetNone = r.makeNode('button', { dataset: { srcPreset: 'none' }, parent: groups });
  const presetAll = r.makeNode('button', { dataset: { srcPreset: 'all' }, parent: groups });
  groups.children = [row, presetNone, presetAll];

  r.chipClick({ target: c1 });
  assert.equal(c1.classList.contains('on'), false);
  assert.equal(c1.getAttribute('aria-pressed'), 'false');

  r.chipClick({ target: groupBtn });
  assert.equal(c1.getAttribute('aria-pressed'), 'true');
  assert.equal(c2.getAttribute('aria-pressed'), 'true');

  r.chipClick({ target: presetNone });
  assert.equal(c1.getAttribute('aria-pressed'), 'false');
  assert.equal(c2.getAttribute('aria-pressed'), 'false');

  r.chipClick({ target: presetAll });
  assert.equal(c1.getAttribute('aria-pressed'), 'true');
  assert.equal(c2.getAttribute('aria-pressed'), 'true');

  // Read-only display chips inside tplCard() and topicCard() remain <span> elements
  const tplHtml = r.tplCard({ name: 'T', query: 'q', sources: ['arxiv'], arxivCats: ['cs.LG'] }, 0);
  assert.match(tplHtml, /<span class="chip">cs\.LG<\/span>/);
  assert.doesNotMatch(tplHtml, /<button[^>]*class="chip/);

  const topicHtml = r.topicCard({ id: 1, name: 'T', query: 'q', interpreted: 'q', sources: ['arxiv'], arxivCats: ['cs.LG'], enabled: true });
  assert.match(topicHtml, /<span class="chip">cs\.LG<\/span>/);
  assert.doesNotMatch(topicHtml, /<button[^>]*class="chip/);
});

function mountCardDom(r, html) {
  const uidMatch = /data-uid="([^"]+)"/.exec(html);
  const art = r.makeNode('article', {
    classes: ['paper'],
    dataset: { uid: uidMatch ? uidMatch[1] : '' },
    parent: r.feed,
  });
  const absMatch = /<div class="([^"]*abstract[^"]*)" id="([^"]+)"/.exec(html);
  const abs = r.makeNode('div', {
    id: absMatch?.[2] ?? '',
    classes: (absMatch?.[1] ?? 'abstract collapsed').split(/\s+/),
    dataset: { act: 'expand' },
    parent: art,
  });
  art.children.push(abs);
  const btnRe = /<button\b([^>]*)>([\s\S]*?)<\/button>/g;
  let m;
  while ((m = btnRe.exec(html))) {
    const attrs = {};
    for (const am of m[1].matchAll(/([\w-]+)="([^"]*)"/g)) attrs[am[1]] = am[2];
    const dataset = {};
    if ('data-act' in attrs) dataset.act = attrs['data-act'];
    const btn = r.makeNode('button', {
      attrs,
      classes: (attrs.class ?? '').split(/\s+/).filter(Boolean),
      dataset,
      parent: art,
    });
    const spanMatch = /<span>([^<]*)<\/span>/.exec(m[2]);
    if (spanMatch) {
      const sp = r.makeNode('span', { parent: btn });
      sp.textContent = spanMatch[1];
      btn.children.push(sp);
    }
    art.children.push(btn);
  }
  Object.defineProperty(art, 'outerHTML', {
    get() { return html; },
    set(nextHtml) {
      const idx = r.feed.children.indexOf(art);
      const hadActive = art.contains(r.doc.activeElement);
      art.isConnected = false;
      const markDetached = (n) => {
        n.isConnected = false;
        for (const c of n.children) markDetached(c);
      };
      markDetached(art);
      const replacement = mountCardDom(r, nextHtml);
      if (idx >= 0) r.feed.children.splice(idx, 1, replacement);
      else r.feed.children.push(replacement);
      if (hadActive) r.doc.activeElement = r.doc.body;
    },
  });
  return art;
}

test('card() renders aria-expanded, aria-controls, and aria-pressed states, and setExpanded() toggles aria-expanded', async () => {
  const r = await loadRadarInteractive();
  const basePaper = {
    uid: 'arxiv:2601.00001',
    source: 'arxiv',
    updated: '2026-01-01T00:00:00Z',
    categories: ['physics.chem-ph'],
    titleHtml: 'Accessible Card',
    authors: ['Ada Lovelace'],
    abstractHtml: '<p>Abstract body</p>',
    starred: false,
    rating: 0,
  };

  const neutralHtml = r.card(basePaper);
  const [, titleId] = /<h3 class="title" id="([^"]+)"/.exec(neutralHtml);
  assert.ok(neutralHtml.includes(`<div class="abstract collapsed" id="${titleId}-abs" lang="en" data-act="expand">`));
  assert.ok(neutralHtml.includes(`<button type="button" class="btn ghost" data-act="toggle" aria-expanded="false" aria-controls="${titleId}-abs">`));
  assert.match(neutralHtml, /<button type="button" class="btn ghost" data-act="star" aria-pressed="false">/);
  assert.match(neutralHtml, /<button type="button" class="btn ghost" data-act="like" aria-pressed="false"/);
  assert.match(neutralHtml, /<button type="button" class="btn ghost" data-act="dislike" aria-pressed="false"/);

  const starredLikedHtml = r.card({ ...basePaper, starred: true, rating: 1, hasPdf: true });
  assert.match(starredLikedHtml, /<button type="button" class="btn ghost" data-act="local"/);
  assert.match(starredLikedHtml, /<button type="button" class="btn ghost on" data-act="star" aria-pressed="true">/);
  assert.match(starredLikedHtml, /<button type="button" class="btn ghost on" data-act="like" aria-pressed="true"/);
  assert.match(starredLikedHtml, /<button type="button" class="btn ghost" data-act="dislike" aria-pressed="false"/);

  const dislikedHtml = r.card({ ...basePaper, starred: false, rating: -1 });
  assert.match(dislikedHtml, /<button type="button" class="btn ghost" data-act="like" aria-pressed="false"/);
  assert.match(dislikedHtml, /<button type="button" class="btn ghost on bad" data-act="dislike" aria-pressed="true"/);

  const art = mountCardDom(r, neutralHtml);
  r.feed.children = [art];
  r.setExpanded(art, true);
  assert.equal(art.querySelector('.abstract').classList.contains('collapsed'), false);
  assert.equal(art.querySelector('[data-act="toggle"]').getAttribute('aria-expanded'), 'true');
  assert.equal(art.querySelector('[data-act="toggle"] span').textContent, '收起摘要');

  r.setExpanded(art, false);
  assert.equal(art.querySelector('.abstract').classList.contains('collapsed'), true);
  assert.equal(art.querySelector('[data-act="toggle"]').getAttribute('aria-expanded'), 'false');
  assert.equal(art.querySelector('[data-act="toggle"] span').textContent, '展开摘要');
});

for (const withSharedWidgets of [true, false]) {
  test(`rerender() preserves keyboard focus on star/like/dislike and respects external focus (${withSharedWidgets ? 'MolAstriaWidgets.preserveFocus' : 'local fallback'})`, async () => {
    const r = await loadRadarInteractive({ withSharedWidgets });
    assert.equal(typeof r.window.MolAstriaWidgets?.preserveFocus === 'function', withSharedWidgets);

    const paper = {
      uid: 'chemrxiv:2026/a:1',
      source: 'chemrxiv',
      updated: '2026-01-01T00:00:00Z',
      categories: [],
      titleHtml: 'Focus Preservation Paper',
      authors: ['Marie Curie'],
      abstractHtml: '<p>Details</p>',
      starred: false,
      rating: 0,
      hasPdf: true,
    };

    const initialArt = mountCardDom(r, r.card(paper));
    r.feed.children = [initialArt];

    // 1. Star action restores focus to new [data-act="star"] button with aria-pressed="true"
    initialArt.querySelector('[data-act="star"]').focus();
    paper.starred = true;
    r.rerender(paper);
    const afterStar = r.feed.children[0];
    assert.notEqual(afterStar, initialArt, 'outerHTML replacement should mount a new article');
    assert.equal(r.doc.activeElement, afterStar.querySelector('[data-act="star"]'));
    assert.equal(r.doc.activeElement.getAttribute('aria-pressed'), 'true');

    // 2. Like action on an expanded card preserves focus AND keeps abstract expanded with aria-expanded="true"
    r.setExpanded(afterStar, true);
    afterStar.querySelector('[data-act="like"]').focus();
    paper.rating = 1;
    r.rerender(paper);
    const afterLike = r.feed.children[0];
    assert.equal(r.doc.activeElement, afterLike.querySelector('[data-act="like"]'));
    assert.equal(r.doc.activeElement.getAttribute('aria-pressed'), 'true');
    assert.equal(afterLike.querySelector('.abstract').classList.contains('collapsed'), false);
    assert.equal(afterLike.querySelector('[data-act="toggle"]').getAttribute('aria-expanded'), 'true');

    // 3. Dislike action restores focus to new [data-act="dislike"] button
    afterLike.querySelector('[data-act="dislike"]').focus();
    paper.rating = -1;
    r.rerender(paper);
    const afterDislike = r.feed.children[0];
    assert.equal(r.doc.activeElement, afterDislike.querySelector('[data-act="dislike"]'));
    assert.equal(r.doc.activeElement.getAttribute('aria-pressed'), 'true');

    // 4. Removed control falls back to [data-act="toggle"]
    afterDislike.querySelector('[data-act="local"]').focus();
    paper.hasPdf = false;
    r.rerender(paper);
    const afterLocalRemoved = r.feed.children[0];
    assert.equal(r.doc.activeElement, afterLocalRemoved.querySelector('[data-act="toggle"]'));

    // 5. External focus must NOT be stolen back into the card when /api/mark resolves late
    const externalBtn = r.makeNode('button', { id: 'outside-card-btn', parent: r.main });
    externalBtn.focus();
    paper.starred = false;
    r.rerender(paper);
    assert.equal(r.doc.activeElement, externalBtn, 'rerender() must not steal focus moved outside the card');
  });
}

test('tools/vendor-radar.ts reproduces all accessibility patches and fails loudly on upstream drift', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vendor-radar-test-'));
  try {
    const fakeRepo = path.join(tmp, 'repo');
    const upstream = path.join(tmp, 'PreprintRadar');
    fs.mkdirSync(path.join(fakeRepo, 'tools'), { recursive: true });
    fs.mkdirSync(path.join(upstream, 'site', 'assets'), { recursive: true });
    fs.copyFileSync(new URL('tools/vendor-radar.ts', ROOT), path.join(fakeRepo, 'tools', 'vendor-radar.ts'));

    // Minimal upstream fixtures containing all hooks expected by vendor-radar.ts
    const upstreamCss = `:root {
  --faint: #9a8d7a;
  --line-strong: #cbbc9f;
  --accent: #a8322a;
  --accent-soft: #f3e1d4;
}
@media (prefers-color-scheme: dark) {
  :root {
    --faint: #847965;
    --line-strong: #463d32;
    --accent: #d46a5b;
    --accent-hover: #e07d6f;
  }
}
:root[lang="en"] :is(.logo b, .field > div:first-child b, .dialog header h2) { letter-spacing: .01em; }
.dot.busy { animation: pulse 1.2s ease-in-out infinite; }
.btn { display: inline-flex; align-items: center; gap: 7px; border: 1px solid var(--line-strong); background: var(--panel); border-radius: 4px; padding: 7px 14px; cursor: pointer; font: 15px/1.3 var(--kai); letter-spacing: .05em; white-space: nowrap; color: var(--text); }
input[type="text"], input[type="number"], input[type="time"], select, textarea {
  background: var(--panel); border: 1px solid var(--line-strong); border-radius: 4px; padding: 7px 10px; outline: none; min-width: 0;
}
input:focus, select:focus, textarea:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.switch span { position: absolute; inset: 0; background: var(--line-strong); border-radius: 99px; transition: background .15s; }
.switch input:checked + span::after { transform: translateX(18px); }
.chip { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--line-strong); border-radius: 3px; padding: 2px 10px; font: 13.5px/1.5 var(--kai); color: var(--muted); background: var(--panel); cursor: pointer; white-space: nowrap; }
.spinner { animation: spin .8s linear infinite; }
.searchbar .srcrow { align-items: flex-start; flex-wrap: nowrap; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }
.tpl { cursor: pointer; text-align: left; border: 1px dashed var(--line-strong); background: transparent; box-shadow: none; font: inherit; }
.field > div:first-child b { display: block; font: 600 16px/1.4 var(--kai); letter-spacing: .04em; }
.field .ctl { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.field .ctl input[type="text"] { flex: 1; min-width: 220px; }
.toast { animation: drop .2s ease-out; }
.pill.gone { background: var(--line); color: var(--faint); }
`;
    const upstreamApp = `const main = $("#main");
async function api() {}
let pollTimer = 0;
let booted = false; // the first poll only learns the current state
async function poll() {
  clearTimeout(pollTimer);
  // upstream refresh
  try {} catch { /* server restarting */ }
  const busy = state.app?.running || state.app?.jobs.some((j) => !["done", "error"].includes(j.status));
  pollTimer = setTimeout(poll, busy ? 1000 : 4000);
}

function runFinished() {}
async function loadFeed(more) {
  state.feedOffset += data.batches.length;
}
async function doSearch(page) {
  const s = state.search;
  if (page === 0) {}
  try {
    s.page = page;
    s.results = [...(page ? s.results : []), ...r.papers.filter((p) => !seen.has(p.uid))];
  } catch (e) {
    if (state.route === "search") {}
  }
}
function toast(msg, err = false) {
  const el = document.createElement("div");
  el.className = "toast" + (err ? " err" : "");
  el.textContent = msg;
  $("#toasts").append(el);
  setTimeout(() => el.remove(), err ? 6500 : 3200);
}
const I = (name) => \`<svg class="i" viewBox="0 0 24 24">\${ICONS[name] ?? ""}</svg>\`;
const css = \`@media (prefers-color-scheme: dark){\${sources().map((s) => \`.src.\${s.id}{--c:\${s.dark}}\`).join("")}}\`;
function sourceChips(id, selected) {
  const chip = (s) =>
    \`<span class="chip src-chip\${selected.includes(s.id) ? " on" : ""}" data-src="\${s.id}" title="\${esc(s.field)}\${
      s.pdf === "browser" ? "（PDF 需在浏览器中下载）" : ""
    }">\${esc(s.name)}</span>\`;
  const rows = sourceGroups()
    .map(([g, label]) => [g, label, sources().filter((s) => (s.group ?? "multi") === g)])
    .filter(([, , list]) => list.length)
    .map(([g, label, list]) =>
      \`<div class="src-group"><button type="button" class="src-group-name" data-src-group="\${g}" title="全选或取消这一组">\${label}</button><div class="chips">\${
        list.map(chip).join("")
      }</div></div>\`
    );
  return \`<div class="src-groups" id="\${id}">\${rows.join("")}<div class="chips src-presets"><span class="chip ghost-chip" data-src-preset="default" title="arXiv、ChemRxiv、bioRxiv 等常用来源">常用</span><span class="chip ghost-chip" data-src-preset="all">全部</span><span class="chip ghost-chip" data-src-preset="none">清空</span></div></div>\`;
}

function chipClick(e) {
  const chip = e.target.closest("[data-src]");
  if (chip) {
    chip.classList.toggle("on");
    return true;
  }
  const group = e.target.closest("[data-src-group]");
  if (group) {
    const chips = $$("[data-src]", group.parentElement);
    const on = !chips.every((c) => c.classList.contains("on"));
    for (const c of chips) c.classList.toggle("on", on);
    return true;
  }
  const preset = e.target.closest("[data-src-preset]");
  if (!preset) return false;
  const p = preset.dataset.srcPreset;
  const want = p === "all" ? sources().map((s) => s.id) : p === "none" ? [] : defaultSources();
  for (const c of $$("[data-src]", preset.closest(".src-groups") ?? preset.parentElement)) c.classList.toggle("on", want.includes(c.dataset.src));
  return true;
}
function openMenu(anchor, items) {
  closeMenu();
  const m = document.createElement("div");
  m.className = "menu";
  m.id = "popmenu";
  m.innerHTML = items.map((it, i) => \`<button data-i="\${i}">\${esc(it.label)}\${it.sub ? \`<small>\${esc(it.sub)}</small>\` : ""}</button>\`)
    .join("");
  m.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    e.stopPropagation();
    closeMenu();
    Promise.resolve(items[Number(b.dataset.i)].run()).catch(fail);
  });
  (anchor.closest(".menu-wrap") ?? anchor.parentElement).append(m);
  setTimeout(() => document.addEventListener("click", closeMenu, { once: true }), 0);
}
const closeMenu = () => $("#popmenu")?.remove();

function closeModal() {
  modal.hidden = true;
  modal.innerHTML = "";
}
modal.addEventListener("mousedown", (e) => e.target === modal && closeModal());
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeMenu();
    closeModal();
  }
});
function renderTopicFilter() {
  const el = $("#topic-filter");
  const topics = state.app?.topics ?? [];
  if (!el || topics.length < 2) return el && (el.innerHTML = "");
  el.innerHTML = [[0, "全部主题"], ...topics.map((t) => [t.id, t.name])]
    .map(([id, name]) => \`<span class="chip\${state.feedTopic === id ? " on" : ""}" data-act="filter" data-id="\${id}">\${esc(name)}</span>\`)
    .join("");
}
function batchHtml({ run }) {
  return \`\${I("download")}导出本批PDF</button><button class="btn small" data-act="batch-menu" data-run="\${run.id}">\${I("chev")}</button></div>\` + "";
}
const handlers = {
    filter: (el) => {
      state.feedTopic = Number(el.dataset.id);
      renderTopicFilter();
      return loadFeed(false);
    },
    "del-topic": async (el) => {
      const t = byId(el);
      if (!confirm(\`删除主题「\${t.name}」？已推荐的文章会保留。\`)) return;
      await api(\`/api/topics/\${t.id}\`, { method: "DELETE" });
      toast("已删除");
      poll();
      renderTopics();
    },
};
function openTopicEditor(t = null, preset = null, previewNow = false) {
  const v = t ?? preset ?? { name: "", query: "", sources: defaultSources(), arxivCats: [], enabled: true };
  const known = new Set([...ARXIV_CATS.map(([c]) => c), ...ARXIV_NAME.keys()]);
  const catChip = ([c, n]) => \`<span class="chip\${v.arxivCats.includes(c) ? " on" : ""}" data-cat="\${c}" title="\${c}">\${n}</span>\`;
  const allPicked = v.arxivCats.filter((c) => ARXIV_NAME.has(c) && !ARXIV_CATS.some(([x]) => x === c)).length;
  modal.innerHTML = \`<div class="dialog"><header><h2>\${t ? "编辑主题" : "新建兴趣主题"}</h2>
    <button class="btn ghost x" data-m="close">\${I("x")}</button></header>
        <input type="text" id="tcat-extra" placeholder="其他分类代码，逗号分隔，如 cond-mat.supr-con" value="\${esc(v.arxivCats.join(", "))}">\`;
  modal.onclick = async (e) => {
    const chip = e.target.closest("[data-cat]");
    if (chip) {
      // a category can show twice (common row and the full list): keep both in step
      const on = !chip.classList.contains("on");
      for (const c of $$(\`[data-cat="\${chip.dataset.cat}"]\`, modal)) c.classList.toggle("on", on);
      return;
    }
    const b = e.target.closest("[data-m]");
    if (!b) return;
    if (b.dataset.m === "close") return closeModal();
    if (b.dataset.m === "preview") return preview();
    try {
      const body = collect();
      if (t) await api(\`/api/topics/\${t.id}\`, { method: "PUT", body });
      else await api("/api/topics", { method: "POST", body });
      closeModal();
      toast(t ? "已保存" : "已保存，几秒后按新主题推荐…");
      await poll();
      if (state.route === "topics") renderTopics();
      if (state.route === "feed") loadFeed(false);
    } catch (err) {
      fail(err);
    }
  };
  if (previewNow) preview();
  else $("#tn").focus();
}
function go() {
  closeMenu();
  closeModal();
}
function safeHttpUrl(raw) { return raw; }
function card(p) {
  return \`<article class="\${cls}" data-uid="\${esc(p.uid)}">
  <div class="pick"><input type="checkbox" data-act="select" \${sel ? "checked" : ""} title="选中后可批量导出 PDF"></div>
  <h3 class="title" lang="en">\${p.titleHtml}</h3>
    <div class="abstract collapsed" lang="en" data-act="expand">\${p.abstractHtml || "<p>（没有摘要）</p>"}</div>
    <div class="actions">
      <button class="btn ghost" data-act="toggle">\${I("chev")}<span>展开摘要</span></button>
      \${p.hasPdf ? \`<button class="btn ghost" data-act="local" title="用本机的 PDF 阅读器打开已下载的文件">\${I("folder")}本地PDF</button>\` : ""}
      <button class="btn ghost\${p.starred ? " on" : ""}" data-act="star">\${I("star")}\${p.starred ? "已收藏" : "收藏"}</button>
      <span class="sep"></span>
      <button class="btn ghost\${p.rating > 0 ? " on" : ""}" data-act="like" title="相关：以后多推荐类似的">\${I("up")}相关</button>
      <button class="btn ghost\${p.rating < 0 ? " on bad" : ""}" data-act="dislike" title="不相关：以后少推荐类似的">\${I("down")}不相关</button>
    </div></article>\`;
}

function rerender(p) {
  const art = $(\`.paper[data-uid="\${CSS.escape(p.uid)}"]\`);
  if (!art) return;
  const open = !$(".abstract", art).classList.contains("collapsed");
  art.outerHTML = card(p);
  if (open) setExpanded($(\`.paper[data-uid="\${CSS.escape(p.uid)}"]\`), true);
}

function setExpanded(art, open) {
  $(".abstract", art).classList.toggle("collapsed", !open);
  $('[data-act="toggle"] span', art).textContent = open ? "收起摘要" : "展开摘要";
}

function markRead() {}
function renderSearch() {
  main.innerHTML = \`<form class="searchbar" id="sform">
      <div class="row"><input type="text" id="sq" placeholder='例如："C-H activation" photoredox -review' value="\${esc(s.q)}"></div>
      <div class="row opts">
        <span>时间 <select id="sdays">\${
    [["7", "最近 7 天"], ["30", "最近 30 天"], ["90", "最近 3 个月"], ["365", "最近 1 年"], ["0", "不限"]]
      .map(([v, l]) => opt(v, l, s.days)).join("")
  }</select></span>
        <span>范围 <select id="sfield">\${opt("all", "标题 + 摘要", s.field)}\${opt("ti", "仅标题", s.field)}\${opt("au", "作者", s.field)}</select></span>
        <span>排序 <select id="ssort">\${opt("date", "最新优先", s.sort)}\${opt("relevance", "相关度优先", s.sort)}</select></span>
      </div></form>\`;
}
function topicCard(t) {
  return \`<div class="card"><h3>\${esc(t.name)}<label class="switch">
      <input type="checkbox" data-change="topic-enable" data-id="\${t.id}" \${t.enabled ? "checked" : ""}><span></span></label></h3></div>\`;
}
function renderSettings() {
  const sel = (id, opts, cur) =>
    \`<select id="\${id}">\${opts.map(([v, l]) => \`<option value="\${v}" \${cur === v ? "selected" : ""}>\${l}</option>\`).join("")}</select>\`;
  const sw = (id, on, extra = "") => \`<label class="switch"><input type="checkbox" id="\${id}" \${on ? "checked" : ""} \${extra}><span></span></label>\`;
  const field = (title, help, ctl) =>
    \`<div class="field"><div><b>\${title}</b>\${help ? \`<small>\${help}</small>\` : ""}</div><div class="ctl">\${ctl}</div></div>\`;
  const desktopOnly = \`
    \${field(
      "每天生成一份",
      "help",
      sw("s-brief", s.briefEnabled !== false),
    )}
    \${field(
      "生成时间",
      "help",
      \`<input type="time" id="s-brieftime" value="\${esc(s.briefTime || "08:40")}">\` +
        \`<button class="btn small" data-act="brief-now">\${I("file")}现在生成一份</button>\`,
    )}
    \${field(
      "导出文件夹",
      "",
      \`<input type="text" id="s-export" class="path" value="\${esc(s.exportDir)}"><button class="btn small" data-act="pick" data-target="s-export">选择…</button>
       <button class="btn small ghost" data-act="open-dir">打开</button>\`,
    )}
    \${field(
      "推荐后自动导出",
      "help",
      sel("s-auto", [["off", "不自动导出"], ["merged", "合并为一个PDF（含目录）"], ["separate", "逐篇PDF（文件夹）"], ["digest", "摘要清单PDF"]], s.autoExport),
    )}
    \${field(
      "浏览器下载文件夹",
      "",
      \`<input type="text" id="s-dl" class="path" value="\${esc(s.downloadsDir)}"><button class="btn small" data-act="pick" data-target="s-dl">选择…</button>\`,
    )}
    \${field("桌面通知", "自动推荐出新文章时弹出 Windows 通知", \`\${sw("s-notify", s.notify)}<button class="btn small" data-act="notify-test">\${I("bell")}发送测试通知</button>\`)}
    \${field(
      "开机自动启动",
      "help",
      sw("s-autostart", s.autostart, a.compiled ? "" : "disabled"),
    )}
    \${field(
      "主窗口",
      "help",
      sel("s-browser", [["edge", "Edge 应用窗口"], ["chrome", "Chrome 应用窗口"], ["default", "默认浏览器标签页"]], s.uiBrowser),
    )}\`;
  const webOnly = \`
    \${field(
      "浏览器通知",
      "help",
      \`\${sw("s-notify", s.notify)}<button class="btn small" data-act="notify-test">\${I("bell")}测试通知</button>\`,
    )}\`;
  main.innerHTML = \`
    \${field(
      "自动推荐",
      "help",
      sw("s-enabled", s.scheduleEnabled),
    )}
    \${field(
      "频率",
      "help",
      \`<label class="check"><input type="radio" name="s-mode" value="interval" \${s.scheduleMode === "interval" ? "checked" : ""}>每隔</label>
       <input type="number" id="s-every" min="1" max="999" value="\${s.intervalValue}">
       \${sel("s-unit", [["minutes", "分钟"], ["hours", "小时"], ["days", "天"]], s.intervalUnit)}
       <span style="width:18px"></span>
       <label class="check"><input type="radio" name="s-mode" value="daily" \${s.scheduleMode === "daily" ? "checked" : ""}>每天</label>
       <input type="time" id="s-daily" value="\${s.dailyTime}">\`,
    )}
    \${field("每次最多推荐", "", \`<input type="number" id="s-max" min="1" max="200" value="\${s.maxPerRun}"> 篇\`)}
    \${field("回看天数", "每次检查最近几天发布的文章；推荐过的不会重复出现", \`<input type="number" id="s-look" min="1" max="30" value="\${s.lookbackDays}"> 天\`)}
    \${field("相关度门槛", "0–100；低于这个分数的文章不推荐", \`<input type="number" id="s-min" min="0" max="100" value="\${s.minScore}">\`)}
  \${desktopOnly}\${webOnly}\`;
}
`;
    const upstreamWeb = 'const ok = u.protocol === "http:" || u.protocol === "https:";';
    const upstreamHtml = `<!doctype html><html><head><script type="application/ld+json">{"softwareVersion":"1.1.0"}</script></head><body>
  <nav id="nav"></nav>
  <main id="main">crawler text</main>
  <div id="jobs" class="jobs"></div>
  <div id="toasts" class="toasts"></div>
</body></html>`;

    fs.writeFileSync(path.join(upstream, 'site', 'style.css'), upstreamCss);
    fs.writeFileSync(path.join(upstream, 'site', 'app.js'), upstreamApp);
    fs.writeFileSync(path.join(upstream, 'site', 'radar-web.js'), upstreamWeb);
    fs.writeFileSync(path.join(upstream, 'site', 'index.html'), upstreamHtml);
    fs.writeFileSync(path.join(upstream, 'site', 'icon.svg'), '<svg/>');
    fs.writeFileSync(path.join(upstream, 'site', 'assets', 'icon.png'), 'png');

    const runner = path.join(tmp, 'run-vendor.mjs');
    fs.writeFileSync(runner, `
      import fs from 'node:fs/promises';
      globalThis.Deno = {
        args: [process.argv[2]],
        mkdir: (p, opts) => fs.mkdir(p, opts),
        readTextFile: (p) => fs.readFile(p, 'utf8'),
        writeTextFile: (p, data) => fs.writeFile(p, data, 'utf8'),
        copyFile: (src, dst) => fs.copyFile(src, dst),
      };
      await import(${JSON.stringify(pathToFileURL(path.join(fakeRepo, 'tools', 'vendor-radar.ts')).href)});
    `);

    execFileSync(process.execPath, [runner, upstream], { stdio: 'pipe' });

    const outDir = path.join(fakeRepo, 'public', 'radar', 'app');
    const outCss = fs.readFileSync(path.join(outDir, 'style.css'), 'utf8');
    const outApp = fs.readFileSync(path.join(outDir, 'app.js'), 'utf8');
    const outHtml = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
    new vm.Script(outApp, { filename: 'generated-radar-fixture.js' });

    assert.match(outCss, /--faint: #6f6250;/);
    assert.doesNotMatch(outCss, /--faint: #9a8d7a;/);
    assert.equal(outCss.match(/--faint: #a29680;/g)?.length, 2, 'both dark blocks should define --faint: #a29680');
    assert.equal(outCss.match(/--accent: #e07d6f;/g)?.length, 2, 'both dark blocks should define --accent: #e07d6f');
    assert.equal(outCss.match(/--accent-hover: #eb9385;/g)?.length, 2, 'both dark blocks should define --accent-hover: #eb9385');
    assert.match(outCss, /\.pill\.gone \{ background: var\(--line\); color: var\(--text\); \}/);
    assert.match(outCss, /--radar-control-border: #7d705c;/);
    assert.equal(outCss.match(/--radar-control-border: #857865;/g)?.length, 2, 'both dark blocks should define --radar-control-border');
    assert.match(outCss, /\.btn \{[^}]*border: 1px solid var\(--radar-control-border\);/);
    assert.match(outCss, /input\[type="text"\][^{]*\{[^}]*border: 1px solid var\(--radar-control-border\);/);
    assert.match(outCss, /\.switch span \{[^}]*background: var\(--radar-control-border\);/);
    assert.match(outCss, /\.chip \{[^}]*border: 1px solid var\(--radar-control-border\);/);
    assert.match(outCss, /\.tpl \{[^}]*border: 1px dashed var\(--radar-control-border\);/);
    assert.match(outCss, /--focus-ring: var\(--accent\);/);
    assert.match(outCss, /\.switch input:focus-visible \+ span/);
    assert.match(outCss, /minmax\(min\(300px, 100%\), 1fr\)/);
    assert.match(outCss, /:root\[data-motion="off"\] \.dot\.busy/);
    assert.match(outCss, /\.sr-only\s*\{[^}]*position:\s*absolute;/);
    assert.match(outCss, /\.field > div:first-child b,\s*\.field > div:first-child label/);
    assert.match(outCss, /\.field \.ctl-group\s*\{[^}]*border:\s*0;/);
    assert.match(outApp, /window\.MolAstriaWidgets\?\.announce/);
    assert.match(outApp, /el\.setAttribute\?\.\("role", err \? "alert" : "status"\)/);
    assert.ok(outApp.includes('return $$(FOCUSABLE_SEL, root).filter('));
    assert.ok(outApp.includes('const chips = $$("[data-src]", group.parentElement)'));
    assert.ok(outApp.includes("const list = $$('[role=\"menuitem\"]', m)"));
    assert.ok(outApp.includes('"$1NOT "'));
    const shipped = read('public/radar/app/app.js').replaceAll('\r\n', '\n');
    const pollLoop = (source) => source.slice(source.indexOf('function poll()'), source.indexOf('function runFinished()'));
    assert.ok(outApp.includes('async function runPollOnce()'));
    assert.equal(pollLoop(outApp), pollLoop(shipped));
    assert.ok(outApp.includes('if (request !== feedRequest || feed !== $("#feed")) return;'));
    assert.equal(outApp.split('if (request !== searchRequest) return;').length - 1, 2);
    assert.ok(outApp.includes('seen.add(paper.uid);'));
    assert.match(outApp, /aria-hidden="true"/);
    assert.match(outApp, /role="dialog" aria-modal="true" aria-labelledby="modal-title"/);
    assert.match(outApp, /role="menuitem"/);
    assert.match(outApp, /aria-haspopup="menu" aria-expanded="false"/);
    assert.match(outApp, /<button type="button" class="chip\$\{on \? " on" : ""\}" data-act="filter"/);
    assert.match(outApp, /<button type="button" class="chip src-chip/);
    assert.match(outApp, /<button type="button" class="chip\$\{on \? " on" : ""\}" data-cat=/);
    assert.match(outApp, /aria-labelledby="\$\{titleId\}-sel \$\{titleId\}"/);
    assert.match(outApp, /<div class="abstract collapsed" id="\$\{titleId\}-abs" lang="en" data-act="expand">/);
    assert.match(outApp, /<button type="button" class="btn ghost" data-act="toggle" aria-expanded="false" aria-controls="\$\{titleId\}-abs">/);
    assert.match(outApp, /data-act="star" aria-pressed="\$\{Boolean\(p\.starred\)\}"/);
    assert.match(outApp, /data-act="like" aria-pressed="\$\{p\.rating > 0\}"/);
    assert.match(outApp, /data-act="dislike" aria-pressed="\$\{p\.rating < 0\}"/);
    assert.match(outApp, /window\.MolAstriaWidgets\?\.preserveFocus/);
    const cardFocusSlice = (source) => source.slice(source.indexOf('function rerender(p)'), source.indexOf('function markRead('));
    assert.equal(cardFocusSlice(outApp), cardFocusSlice(shipped));
    assert.match(outApp, /<label for="sq" class="sr-only">搜索关键词<\/label>/);
    assert.match(outApp, /<label>时间 <select id="sdays">/);
    assert.match(outApp, /aria-label="启用主题：\$\{esc\(t\.name\)\}"/);
    assert.match(outApp, /<fieldset class="ctl-group"><legend class="sr-only">推荐频率<\/legend>/);
    assert.match(outApp, /id="s-every"[^>]*aria-label="间隔数值"/);
    assert.match(outApp, /id="s-daily"[^>]*aria-label="每天推荐时间"/);
    assert.match(outApp, /<label for="tcat-extra">\$\{esc\(uiLabel\("其他 arXiv 分类代码", "Other arXiv category codes"\)\)\}<\/label>/);
    assert.match(outApp, /<label for="\$\{forId\}">\$\{title\}<\/label>/);
    assert.ok(outHtml.includes('<nav id="nav" aria-label="视图导航">'));
    assert.match(outHtml, /shared-live\.js/);
    assert.match(outHtml, /shared-widgets\.js/);
    assert.match(outHtml, /molastria-motion/);
    assert.match(outHtml, /<main id="main" tabindex="-1"><\/main>/);
    assert.match(outHtml, /id="jobs" class="jobs" aria-live="polite"/);

    for (const [name, src] of [['app.js', upstreamApp], ['style.css', upstreamCss], ['index.html', upstreamHtml]]) {
      fs.writeFileSync(path.join(upstream, 'site', name), src.replaceAll('\n', '\r\n'));
    }
    execFileSync(process.execPath, [runner, upstream], { stdio: 'pipe' });
    assert.equal(fs.readFileSync(path.join(outDir, 'app.js'), 'utf8'), outApp);
    assert.equal(fs.readFileSync(path.join(outDir, 'style.css'), 'utf8'), outCss);
    assert.equal(fs.readFileSync(path.join(outDir, 'index.html'), 'utf8'), outHtml);

    // Invalid upstream bundles must leave the last working UI intact.
    fs.writeFileSync(path.join(upstream, 'site', 'app.js'), upstreamApp.replace('async function api', '// updated\nasync function api'));
    fs.writeFileSync(path.join(upstream, 'site', 'style.css'), upstreamCss + '/* updated */');
    fs.writeFileSync(path.join(upstream, 'site', 'radar-web.js'), 'const invalid = true;');
    assert.throws(() => execFileSync(process.execPath, [runner, upstream], { stdio: 'pipe' }), /URL scheme validation/);
    assert.equal(fs.readFileSync(path.join(outDir, 'app.js'), 'utf8'), outApp);
    assert.equal(fs.readFileSync(path.join(outDir, 'style.css'), 'utf8'), outCss);
    fs.writeFileSync(path.join(upstream, 'site', 'radar-web.js'), upstreamWeb);
    fs.writeFileSync(path.join(upstream, 'site', 'style.css'), upstreamCss);

    // Verify fail-loud guard when an upstream toast hook changes
    fs.writeFileSync(path.join(upstream, 'site', 'app.js'), upstreamApp.replace('$("#toasts").append(el);', '$("#toasts").appendChild(el);'));
    assert.throws(
      () => execFileSync(process.execPath, [runner, upstream], { stdio: 'pipe' }),
      /toast\(\) implementation changed/,
    );

    fs.writeFileSync(path.join(upstream, 'site', 'app.js'), upstreamApp.replace('const closeMenu = () => $("#popmenu")?.remove();', 'function closeMenu() {}'));
    assert.throws(
      () => execFileSync(process.execPath, [runner, upstream], { stdio: 'pipe' }),
      /openMenu\(\) and closeModal\(\) overlays changed/,
    );

    // Verify fail-loud guard when an upstream form accessibility hook changes
    fs.writeFileSync(path.join(upstream, 'site', 'app.js'), upstreamApp.replace('id="sdays"', 'id="s-days"'));
    assert.throws(
      () => execFileSync(process.execPath, [runner, upstream], { stdio: 'pipe' }),
      /renderSearch\(\) filter select wrappers hook changed/,
    );

    // Verify fail-loud guard when upstream rerender()/setExpanded() changes
    fs.writeFileSync(path.join(upstream, 'site', 'app.js'), upstreamApp.replace('art.outerHTML = card(p);', 'art.replaceWith(card(p));'));
    assert.throws(
      () => execFileSync(process.execPath, [runner, upstream], { stdio: 'pipe' }),
      /rerender\(\) focus preservation and setExpanded\(\) aria-expanded changed/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
