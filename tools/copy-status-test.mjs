// Unit and static regression tests for MolAstriaWidgets.copyWithStatus and its adoption across 11 scripts / 18 HTML pages.
// Usage: node --test tools/copy-status-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ROOT = new URL('../public/', import.meta.url);
const liveSrc = readFileSync(new URL('shared-live.js', ROOT), 'utf8');
const widgetsSrc = readFileSync(new URL('shared-widgets.js', ROOT), 'utf8');

function createMockDom({ lang = 'zh-CN', clipboard = null } = {}) {
  const byId = new Map();
  const bodyChildren = [];
  const makeNode = (tag) => {
    let text = '';
    const attrs = {};
    const node = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      style: { cssText: '' },
      dataset: {},
      children: [],
      isConnected: false,
      get childElementCount() { return this.children.length; },
      get firstElementChild() { return this.children[0] || null; },
      get textContent() {
        if (this.children.length) return this.children.map((c) => c.textContent).join('');
        return text;
      },
      set textContent(v) {
        const next = v == null ? '' : String(v);
        text = next;
        this.children = [];
        if (this._onText) this._onText(next);
      },
      setAttribute(k, v) { attrs[k] = String(v); },
      getAttribute(k) { return k in attrs ? attrs[k] : null; },
      appendChild(child) {
        child.isConnected = true;
        this.children.push(child);
        if (child.id) byId.set(child.id, child);
        return child;
      },
    };
    return node;
  };

  const body = makeNode('body');
  body.isConnected = true;
  body.appendChild = (child) => {
    child.isConnected = true;
    bodyChildren.push(child);
    if (child.id) byId.set(child.id, child);
    return child;
  };

  const doc = {
    documentElement: { lang },
    body,
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => makeNode(tag),
    addEventListener() {},
  };

  const rafQueue = [];
  let rafId = 0;
  const timers = new Map();
  let timerId = 0;

  const ctx = {
    window: {},
    document: doc,
    navigator: clipboard === undefined ? {} : { clipboard },
    requestAnimationFrame(fn) {
      const id = ++rafId;
      rafQueue.push({ id, fn });
      return id;
    },
    cancelAnimationFrame(id) {
      const idx = rafQueue.findIndex((item) => item.id === id);
      if (idx >= 0) rafQueue.splice(idx, 1);
    },
    setTimeout(fn, ms) {
      const id = ++timerId;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
  };
  ctx.window = ctx;

  const flushRaf = () => {
    while (rafQueue.length) {
      const item = rafQueue.shift();
      item.fn();
    }
  };
  const flushTimers = () => {
    const entries = [...timers.entries()];
    timers.clear();
    for (const [, t] of entries) t.fn();
  };

  return { ctx, doc, makeNode, flushRaf, flushTimers, timers };
}

test('copyWithStatus is exposed regardless of shared-live.js / shared-widgets.js load order', () => {
  // 1. Only shared-live.js
  {
    const { ctx } = createMockDom();
    vm.runInNewContext(liveSrc, ctx);
    assert.equal(typeof ctx.window.MolAstriaWidgets?.copyWithStatus, 'function');
    assert.equal(typeof ctx.window.MolAstriaWidgets?.announce, 'function');
  }
  // 2. shared-live.js then shared-widgets.js
  {
    const { ctx } = createMockDom();
    vm.runInNewContext(liveSrc, ctx);
    vm.runInNewContext(widgetsSrc, ctx);
    assert.equal(typeof ctx.window.MolAstriaWidgets?.copyWithStatus, 'function');
    assert.equal(typeof ctx.window.MolAstriaWidgets?.announce, 'function');
    assert.equal(typeof ctx.window.MolAstriaWidgets?.fileBox, 'function');
  }
  // 3. shared-widgets.js then shared-live.js
  {
    const { ctx } = createMockDom();
    vm.runInNewContext(widgetsSrc, ctx);
    vm.runInNewContext(liveSrc, ctx);
    assert.equal(typeof ctx.window.MolAstriaWidgets?.copyWithStatus, 'function');
    assert.equal(typeof ctx.window.MolAstriaWidgets?.announce, 'function');
    assert.equal(typeof ctx.window.MolAstriaWidgets?.fileBox, 'function');
  }
});

test('copyWithStatus success updates button, sets doneAttr, announces politely, and restores idle label', async () => {
  let written = '';
  const { ctx, doc, makeNode, flushRaf, flushTimers } = createMockDom({
    lang: 'en',
    clipboard: { writeText: async (t) => { written = t; } },
  });
  vm.runInNewContext(liveSrc, ctx);

  const btn = makeNode('button');
  btn.textContent = 'Copy code';

  const ok = await ctx.window.MolAstriaWidgets.copyWithStatus('console.log(1)', {
    button: btn,
    copiedLabel: 'Copied',
    announceSuccess: 'Code copied to clipboard',
    delay: 1600,
    doneAttr: true,
  });

  assert.equal(ok, true);
  assert.equal(written, 'console.log(1)');
  assert.equal(btn.textContent, 'Copied');
  assert.equal(btn.dataset.done, '1');

  const polite = doc.getElementById('mw-live-polite');
  assert.equal(polite.getAttribute('role'), 'status');
  assert.equal(polite.getAttribute('aria-live'), 'polite');
  assert.equal(polite.textContent, '', 'cleared before next frame');
  flushRaf();
  assert.equal(polite.textContent, 'Code copied to clipboard');

  flushTimers();
  assert.equal(btn.textContent, 'Copy code');
  assert.equal('done' in btn.dataset, false);
});

test('copyWithStatus failure invokes onError, updates button, announces assertively, and guards missing clipboard', async () => {
  // Rejected writeText
  {
    let fallbackCalled = false;
    const { ctx, doc, makeNode, flushRaf, flushTimers } = createMockDom({
      lang: 'zh-CN',
      clipboard: { writeText: async () => { throw new Error('NotAllowedError'); } },
    });
    vm.runInNewContext(liveSrc, ctx);

    const btn = makeNode('button');
    btn.textContent = '复制代码';
    btn.dataset.done = '1';

    const ok = await ctx.window.MolAstriaWidgets.copyWithStatus('x', {
      button: btn,
      errorLabel: '已选中，请按 Ctrl+C',
      announceError: '复制失败，已选中代码，请按 Ctrl+C 复制。',
      doneAttr: true,
      onError: () => { fallbackCalled = true; },
    });

    assert.equal(ok, false);
    assert.equal(fallbackCalled, true);
    assert.equal(btn.textContent, '已选中，请按 Ctrl+C');
    assert.equal('done' in btn.dataset, false);

    const assertive = doc.getElementById('mw-live-assertive');
    assert.equal(assertive.getAttribute('role'), 'alert');
    assert.equal(assertive.getAttribute('aria-live'), 'assertive');
    flushRaf();
    assert.equal(assertive.textContent, '复制失败，已选中代码，请按 Ctrl+C 复制。');

    flushTimers();
    assert.equal(btn.textContent, '复制代码');
  }

  // Missing navigator.clipboard
  {
    const { ctx, doc, makeNode, flushRaf } = createMockDom({ lang: 'en', clipboard: undefined });
    vm.runInNewContext(liveSrc, ctx);
    const btn = makeNode('button');
    btn.textContent = 'Copy';

    const ok = await ctx.window.MolAstriaWidgets.copyWithStatus('x', { button: btn });
    assert.equal(ok, false);
    assert.equal(btn.textContent, 'Copy failed');
    flushRaf();
    assert.match(doc.getElementById('mw-live-assertive').textContent, /Copy failed/i);
  }
});

test('copyWithStatus rapid double-click preserves idle label and emits two distinct announcements', async () => {
  const { ctx, doc, makeNode, flushRaf, flushTimers, timers } = createMockDom({
    lang: 'en',
    clipboard: { writeText: async () => {} },
  });
  vm.runInNewContext(liveSrc, ctx);

  const polite = doc.getElementById('mw-live-polite');
  const history = [];
  polite._onText = (val) => history.push(val);

  const btn = makeNode('button');
  btn.textContent = 'Copy';

  await ctx.window.MolAstriaWidgets.copyWithStatus('first', {
    button: btn,
    copiedLabel: 'Copied',
    announceSuccess: 'Copied to clipboard',
    delay: 1500,
  });
  flushRaf();
  assert.equal(btn.textContent, 'Copied');
  assert.equal(timers.size, 1);

  // Second click before timeout expires
  await ctx.window.MolAstriaWidgets.copyWithStatus('second', {
    button: btn,
    copiedLabel: 'Copied',
    announceSuccess: 'Copied to clipboard',
    delay: 1500,
  });
  flushRaf();
  assert.equal(btn.textContent, 'Copied');
  assert.equal(timers.size, 1, 'prior timer was cancelled and replaced');

  // Expect clear -> set -> clear -> set
  assert.deepEqual(history, ['', 'Copied to clipboard', '', 'Copied to clipboard']);

  flushTimers();
  assert.equal(btn.textContent, 'Copy', 'original idle label restored, not "Copied"');
});

test('copyWithStatus preserves single-span button DOM structure', async () => {
  const { ctx, makeNode, flushTimers } = createMockDom({
    lang: 'en',
    clipboard: { writeText: async () => {} },
  });
  vm.runInNewContext(liveSrc, ctx);

  const btn = makeNode('button');
  const span = makeNode('span');
  span.setAttribute('translate', 'no');
  span.textContent = 'Copy code';
  btn.appendChild(span);

  await ctx.window.MolAstriaWidgets.copyWithStatus('abc', {
    button: btn,
    copiedLabel: 'Copied',
  });
  assert.equal(btn.childElementCount, 1);
  assert.equal(btn.firstElementChild, span);
  assert.equal(span.textContent, 'Copied');
  assert.equal(btn.textContent, 'Copied');

  flushTimers();
  assert.equal(btn.firstElementChild, span);
  assert.equal(span.textContent, 'Copy code');
});

test('all 18 updated HTML pages and 2 existing pages load shared-live.js before module scripts', () => {
  const expected = [
    ['code/index.html', '../shared-live.js', 'code.js'],
    ['api/index.html', '../shared-live.js', 'api.js'],
    ['train/index.html', '../shared-live.js', 'train.js'],
    ['open-models/index.html', '../shared-live.js', '../open-models/om.js'],
    ['open-models/baidu/index.html', '../../shared-live.js', '../../open-models/om.js'],
    ['open-models/bytedance/index.html', '../../shared-live.js', '../../open-models/om.js'],
    ['open-models/chai/index.html', '../../shared-live.js', '../../open-models/om.js'],
    ['open-models/deepmind/index.html', '../../shared-live.js', '../../open-models/om.js'],
    ['open-models/dp/index.html', '../../shared-live.js', '../../open-models/om.js'],
    ['open-models/ibm/index.html', '../../shared-live.js', '../../open-models/om.js'],
    ['open-models/microsoft/index.html', '../../shared-live.js', '../../open-models/om.js'],
    ['open-models/nvidia/index.html', '../../shared-live.js', '../../open-models/om.js'],
    ['open-models/orbital/index.html', '../../shared-live.js', '../../open-models/om.js'],
    ['open-models/rowan/index.html', '../../shared-live.js', '../../open-models/om.js'],
    ['open-models/sensetime/index.html', '../../shared-live.js', '../../open-models/om.js'],
    ['open-models/shlab/index.html', '../../shared-live.js', '../../open-models/om.js'],
    ['programming/index.html', '../shared-live.js', '../programming/pl.js'],
    ['quantum/physics/index.html', '../../shared-live.js', 'qp.js'],
    ['fundamental-science/math/index.html', '../../shared-live.js', 'fm.js'],
    ['quantum/algorithms/index.html', '../../shared-live.js', 'qa.js'],
  ];

  for (const [page, livePath, modScript] of expected) {
    const html = readFileSync(new URL(page, ROOT), 'utf8');
    const liveTag = `<script src="${livePath}" defer></script>`;
    const liveIdx = html.indexOf(liveTag);
    const modIdx = html.indexOf(`src="${modScript}"`);
    assert.ok(liveIdx !== -1, `${page} missing ${liveTag}`);
    assert.ok(modIdx !== -1, `${page} missing ${modScript}`);
    assert.ok(liveIdx < modIdx, `${page} must load ${livePath} before ${modScript}`);
  }
});

test('all 11 migrated scripts use copyWithStatus instead of direct navigator.clipboard.writeText', () => {
  const scripts = [
    'code/code.js',
    'code/cheminf.js',
    'code/phonon.js',
    'code/quacc.js',
    'api/api.js',
    'train/train.js',
    'open-models/om.js',
    'programming/pl.js',
    'fundamental-science/math/fm.js',
    'quantum/algorithms/qa.js',
    'quantum/physics/qp.js',
  ];
  for (const s of scripts) {
    const src = readFileSync(new URL(s, ROOT), 'utf8');
    assert.match(src, /MolAstriaWidgets\?\.copyWithStatus\(/, `${s} should call MolAstriaWidgets?.copyWithStatus`);
    assert.doesNotMatch(src, /navigator\.clipboard\.writeText/, `${s} should not call navigator.clipboard.writeText directly`);
  }
});
