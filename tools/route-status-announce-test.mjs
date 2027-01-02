// Unit and static regression tests for routing dynamic status updates through MolAstriaWidgets.announce (WCAG 2.2 SC 4.1.3).
// Usage: node --test tools/route-status-announce-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ROOT = new URL('../', import.meta.url);
const read = (rel) => readFileSync(new URL(rel, ROOT), 'utf8');

test('all four route HTML files load shared-live.js before shared-widgets.js and subapp scripts', () => {
  const checks = [
    {
      path: 'public/hub/index.html',
      live: '<script src="../shared-live.js" defer></script>',
      after: ['<script src="app.js" defer></script>'],
    },
    {
      path: 'public/qchem/app/index.html',
      live: '<script src="../../shared-live.js"></script>',
      after: ['<script src="../../shared-widgets.js"></script>'],
    },
    {
      path: 'public/qchem/index.html',
      live: '<script src="../shared-live.js" defer></script>',
      after: ['<script src="../shared-widgets.js" defer></script>', '<script src="play.js" defer></script>'],
    },
    {
      path: 'public/code/index.html',
      live: '<script src="../shared-live.js" defer></script>',
      after: ['<script src="../shared-widgets.js" defer></script>', '<script src="quacc.js" defer></script>'],
    },
  ];

  for (const { path, live, after } of checks) {
    const html = read(path);
    const liveIdx = html.indexOf(live);
    assert.ok(liveIdx >= 0, `${path} must load ${live}`);
    for (const marker of after) {
      const idx = html.indexOf(marker);
      assert.ok(idx > liveIdx, `${path} must load ${live} before ${marker}`);
    }
  }
});

test('the five visual status elements omit role="status", role="alert", and aria-live to prevent duplicate speech', () => {
  const targets = [
    ['public/hub/index.html', 'resultInfo'],
    ['public/qchem/app/index.html', 'pStatus'],
    ['public/qchem/app/index.html', 'qdStatus'],
    ['public/qchem/index.html', 'cfg-count'],
    ['public/code/index.html', 'qc-count'],
  ];

  for (const [path, id] of targets) {
    const html = read(path);
    const re = new RegExp(`<[^>]*\\bid="${id}"[^>]*>`, 'i');
    const match = html.match(re);
    assert.ok(match, `${path} must contain element #${id}`);
    assert.doesNotMatch(match[0], /\baria-live\s*=/i, `${path} #${id} must not have aria-live`);
    assert.doesNotMatch(match[0], /\brole\s*=\s*["'](status|alert)["']/i, `${path} #${id} must not have role="status" or role="alert"`);
  }
});

function createFakeTimers() {
  let now = 0;
  let nextId = 1;
  const tasks = new Map();
  return {
    setTimeout(fn, ms = 0) {
      const id = nextId++;
      tasks.set(id, { fn, runAt: now + Math.max(0, Number(ms) || 0) });
      return id;
    },
    clearTimeout(id) { tasks.delete(id); },
    advance(ms) {
      const target = now + ms;
      while (true) {
        let next = null;
        for (const [id, task] of tasks.entries()) {
          if (task.runAt <= target && (!next || task.runAt < next.task.runAt || (task.runAt === next.task.runAt && id < next.id))) {
            next = { id, task };
          }
        }
        if (!next) break;
        tasks.delete(next.id);
        now = next.task.runAt;
        next.task.fn();
      }
      now = target;
    },
  };
}

function makeStubElement(id) {
  const listeners = new Map();
  return {
    id,
    value: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    disabled: false,
    style: { display: '' },
    dataset: {},
    attrs: new Map(),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, evt = {}) {
      for (const fn of (listeners.get(type) || [])) fn({ target: this, ...evt });
    },
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    querySelectorAll() { return []; },
    scrollIntoView() {},
  };
}

test('public/hub/app.js skips initial-load announcement, debounces typing, and announces loadData errors assertively', async () => {
  const appSource = read('public/hub/app.js');
  const sampleData = {
    generatedAt: '2026-01-01T00:00:00Z',
    sources: [{ id: 's1', name: 'Source 1', role: 'blog', status: 'ok', statusLabel: 'OK', color: '#2b7', lang: 'zh', fetchedAt: '2026-01-01T00:00:00Z' }],
    items: [
      { id: '1', source: 's1', type: 'tutorial', title: 'ORCA DFT Guide', excerpt: 'basis sets', tags: ['DFT'], date: '2026-01-01', sob_id: 10 },
      { id: '2', source: 's1', type: 'paper', title: 'Multiwfn ESP', excerpt: 'electrostatic', tags: ['Multiwfn'], date: '2026-01-02', sob_id: 20 },
    ],
  };

  const timers = createFakeTimers();
  const calls = [];
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeStubElement(id));
    return elements.get(id);
  };
  const sandbox = {
    window: {
      CHEMVIS_DATA: structuredClone(sampleData),
      MolAstriaWidgets: { announce: (msg, opts) => calls.push({ msg, opts: { ...opts } }) },
    },
    document: { getElementById: getEl },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    fetch: () => Promise.reject(new Error('unexpected fetch')),
    console,
  };
  sandbox.globalThis = sandbox;
  vm.runInContext(appSource, vm.createContext(sandbox));

  // Initial load produces zero announcements.
  assert.equal(calls.length, 0, 'initial load must not announce');

  // Typing into #q schedules debounced polite announcement (300 ms, key hub-filter).
  getEl('q').value = 'orca';
  getEl('q').dispatch('input');
  timers.advance(140);
  assert.equal(calls.length, 1);
  assert.match(calls[0].msg, /共 1 条真实条目.*搜索：orca/);
  assert.deepEqual(calls[0].opts, { politeness: 'polite', debounce: 300, key: 'hub-filter' });

  // Changing #fSource announces immediately (debounce: 0, same key).
  getEl('fSource').value = 's1';
  getEl('fSource').dispatch('change');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].opts, { politeness: 'polite', debounce: 0, key: 'hub-filter' });

  // Load failure announces assertively.
  const errCalls = [];
  const errElements = new Map();
  const errGetEl = (id) => {
    if (!errElements.has(id)) errElements.set(id, makeStubElement(id));
    return errElements.get(id);
  };
  const errScripts = [];
  const errSandbox = {
    window: {
      MolAstriaWidgets: { announce: (msg, opts) => errCalls.push({ msg, opts: { ...opts } }) },
    },
    location: { protocol: 'https:' },
    document: {
      getElementById: errGetEl,
      createElement: () => ({ src: '', remove() {} }),
      head: { append(el) { errScripts.push(el); } },
    },
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    fetch: async () => ({ ok: false, status: 503 }),
    console,
  };
  errSandbox.globalThis = errSandbox;
  vm.runInContext(appSource, vm.createContext(errSandbox));
  await new Promise((r) => setImmediate(r));
  errScripts[0].onerror();
  await new Promise((r) => setImmediate(r));
  assert.equal(errCalls.length, 1);
  assert.match(errCalls[0].msg, /数据加载失败.*HTTP 503/);
  assert.equal(errCalls[0].opts.politeness, 'assertive');
});

test('public/code/quacc.js skips initial render announcement, debounces #qc-list input, and escalates warnings to assertive', () => {
  const coreSource = read('public/code/quacc-core.js');
  const uiSource = read('public/code/quacc.js');
  const calls = [];
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeStubElement(id));
    return elements.get(id);
  };
  const sandbox = {
    window: {
      MolAstriaWidgets: { announce: (msg, opts) => calls.push({ msg, opts: { ...opts } }) },
    },
    document: {
      documentElement: { lang: 'zh-CN' },
      getElementById: getEl,
      querySelectorAll: () => [],
      querySelector: () => null,
      addEventListener() {},
    },
    localStorage: { getItem: () => null, setItem() {} },
    console,
  };
  sandbox.window.window = sandbox.window;
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(coreSource, ctx);
  vm.runInContext(uiSource, ctx);

  // Initial render() + refresh() must produce zero announcements.
  assert.equal(calls.length, 0, 'initial quacc render must not announce');

  // Valid SMILES edit -> debounced polite announcement.
  getEl('qc-list').value = 'CCO ethanol\nO water';
  getEl('qc-list').dispatch('input');
  assert.equal(calls.length, 1);
  assert.match(calls[0].msg, /共 2 个分子/);
  assert.deepEqual(calls[0].opts, { politeness: 'polite', debounce: 300, key: 'quacc-count' });

  // Invalid SMILES edit -> debounced assertive announcement.
  getEl('qc-list').value = 'CCO ethanol\nNOT_A_SMILES!!!';
  getEl('qc-list').dispatch('input');
  assert.equal(calls.length, 2);
  assert.match(calls[1].msg, /不是 SMILES 的行/);
  assert.deepEqual(calls[1].opts, { politeness: 'assertive', debounce: 300, key: 'quacc-count' });

  // Exceeding MAX_ITEMS -> debounced assertive announcement.
  getEl('qc-list').value = Array.from({ length: 10 }, (_, i) => `C mol${i}`).join('\n');
  getEl('qc-list').dispatch('input');
  assert.equal(calls.length, 3);
  assert.match(calls[2].msg, /在线一批最多/);
  assert.deepEqual(calls[2].opts, { politeness: 'assertive', debounce: 300, key: 'quacc-count' });

  // Clicking #qc-sample -> immediate polite announcement.
  getEl('qc-sample').dispatch('click');
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[3].opts, { politeness: 'polite', debounce: 0, key: 'quacc-count' });
});
