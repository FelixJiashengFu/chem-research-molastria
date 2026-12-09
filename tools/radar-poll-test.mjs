// 预印本雷达（public/radar/app/app.js）轮询串行化、防定时器泄漏与后台标签页暂停的虚拟时钟回归测试。
//   node --test tools/radar-poll-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const APP_SRC = fs.readFileSync(new URL('../public/radar/app/app.js', import.meta.url), 'utf8');

function makeElement(id = '') {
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
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() { return false; },
    },
    addEventListener() {},
    removeEventListener() {},
    append(...nodes) { this.children.push(...nodes); },
    remove() {},
    focus() {},
    insertAdjacentHTML() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
  };
}

async function flushMicrotasks(rounds = 12) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

/**
 * Loads the real public/radar/app/app.js inside a deterministic virtual-clock + mock-DOM sandbox.
 */
async function createRadarHarness({
  initialHidden = false,
  stateLatencyMs = 200,
  initialState = {},
  stateHandler = null,
} = {}) {
  let now = 0;
  let nextTimerId = 1;
  const timers = new Map(); // id -> { fn, at }
  const networkQueue = []; // { at, fn } — internal virtual latency queue (not counted as setTimeout)

  let activeTimers = 0;
  let peakActiveTimers = 0;
  let stateRequests = 0;
  let inFlightState = 0;
  let peakInFlightState = 0;
  let toastMessages = [];

  function scheduleNetwork(delayMs, fn) {
    if (delayMs <= 0) {
      Promise.resolve().then(fn);
      return;
    }
    networkQueue.push({ at: now + delayMs, fn });
  }

  function vSetTimeout(fn, delay = 0) {
    const id = nextTimerId++;
    timers.set(id, { fn, at: now + Math.max(0, Number(delay) || 0) });
    activeTimers = timers.size;
    if (activeTimers > peakActiveTimers) peakActiveTimers = activeTimers;
    return id;
  }

  function vClearTimeout(id) {
    if (timers.delete(id)) {
      activeTimers = timers.size;
    }
  }

  async function advanceBy(ms) {
    const target = now + ms;
    await flushMicrotasks();
    while (true) {
      let nextTime = Infinity;
      let nextKind = null;
      let nextKey = null;

      for (let i = 0; i < networkQueue.length; i++) {
        if (networkQueue[i].at <= target && networkQueue[i].at < nextTime) {
          nextTime = networkQueue[i].at;
          nextKind = 'net';
          nextKey = i;
        }
      }
      for (const [id, t] of timers) {
        if (t.at <= target && t.at < nextTime) {
          nextTime = t.at;
          nextKind = 'timer';
          nextKey = id;
        }
      }

      if (!nextKind) break;
      now = nextTime;
      if (nextKind === 'net') {
        const [item] = networkQueue.splice(nextKey, 1);
        item.fn();
      } else {
        const t = timers.get(nextKey);
        timers.delete(nextKey);
        activeTimers = timers.size;
        t.fn();
      }
      await flushMicrotasks();
    }
    now = target;
    await flushMicrotasks();
  }

  const baseState = {
    sources: [{ id: 'arxiv', name: 'arXiv', color: '#b31b1b', dark: '#ff6b6b' }],
    topics: [{ id: 1, name: 'Chem', query: 'dft', sources: ['arxiv'], arxivCats: [], enabled: true }],
    jobs: [],
    running: false,
    unread: 0,
    settings: { scheduleEnabled: true, scheduleMode: 'daily', scheduleTime: '08:00', scheduleDays: [1, 2, 3, 4, 5] },
    links: { download: 'https://example.com/download', repo: 'https://example.com/repo' },
    lastRun: null,
    nextRunAt: null,
    ...initialState,
  };

  let currentState = structuredClone(baseState);
  let customStateHandler = stateHandler;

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
    ['#toasts', makeElement('toasts')],
  ]);
  elements.get('#toasts').append = (el) => {
    toastMessages.push(el.textContent);
  };

  const docListeners = new Map();
  const winListeners = new Map();

  const documentMock = {
    hidden: initialHidden,
    documentElement: { lang: 'zh-CN', dataset: {} },
    head: makeElement('head'),
    querySelector(sel) {
      if (elements.has(sel)) return elements.get(sel);
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createElement(tag) {
      return makeElement(tag);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  const windowMock = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener() {},
    radarWeb: {
      request(path) {
        if (path === '/api/state') {
          stateRequests++;
          inFlightState++;
          if (inFlightState > peakInFlightState) peakInFlightState = inFlightState;
          const reqNo = stateRequests;
          return new Promise((resolve, reject) => {
            const finish = () => {
              inFlightState--;
              if (customStateHandler) {
                try {
                  resolve(structuredClone(customStateHandler(reqNo, currentState)));
                } catch (err) {
                  reject(err);
                }
              } else {
                resolve(structuredClone(currentState));
              }
            };
            scheduleNetwork(stateLatencyMs, finish);
          });
        }
        if (path.startsWith('/api/feed')) {
          return Promise.resolve({ batches: [], hasMore: false });
        }
        return Promise.resolve({});
      },
    },
  };

  const store = new Map();
  const sandbox = {
    window: windowMock,
    document: documentMock,
    location: { hash: '#/feed', search: '' },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    navigator: { clipboard: { writeText: async () => {} } },
    confirm: () => true,
    setTimeout: vSetTimeout,
    clearTimeout: vClearTimeout,
    Date,
    Math,
    Map,
    Set,
    Promise,
    Error,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    RegExp,
    URL,
    Blob,
    encodeURIComponent,
    decodeURIComponent,
    isNaN,
    console,
  };
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  const wrapped = `(async () => {\n${APP_SRC}\nreturn { poll, state };\n})()`;
  const bootPromise = vm.runInContext(wrapped, ctx, { filename: 'public/radar/app/app.js' });

  // Allow boot poll to complete using virtual time
  await advanceBy(stateLatencyMs);
  const exports = await bootPromise;

  function setHidden(hidden) {
    documentMock.hidden = hidden;
    for (const fn of docListeners.get('visibilitychange') ?? []) {
      fn({ type: 'visibilitychange' });
    }
  }

  return {
    poll: exports.poll,
    state: exports.state,
    advanceBy,
    setHidden,
    setState(patch) {
      currentState = { ...currentState, ...patch };
    },
    setStateHandler(fn) {
      customStateHandler = fn;
    },
    getMetrics() {
      return {
        now,
        activeTimers,
        peakActiveTimers,
        stateRequests,
        inFlightState,
        peakInFlightState,
        toastMessages: [...toastMessages],
      };
    },
    resetCounters() {
      stateRequests = 0;
      peakActiveTimers = activeTimers;
      peakInFlightState = inFlightState;
      toastMessages = [];
    },
  };
}

test('four overlapping poll() calls serialize requests and keep peak active timers at 1', async () => {
  const h = await createRadarHarness({ stateLatencyMs: 250 });
  h.resetCounters();

  // Trigger 4 overlapping poll() calls (simulating rapid action handlers / timer overlap)
  const p1 = h.poll();
  const p2 = h.poll();
  const p3 = h.poll();
  const p4 = h.poll();

  // Advance enough for initial + coalesced follow-up to complete (2 * 250ms = 500ms)
  await h.advanceBy(600);
  await Promise.all([p1, p2, p3, p4]);

  const afterBurst = h.getMetrics();
  assert.equal(afterBurst.peakInFlightState, 1, 'at most one /api/state request in flight');
  assert.equal(afterBurst.stateRequests, 2, '4 overlapping calls coalesce into 1 active + 1 follow-up fetch');
  assert.equal(afterBurst.activeTimers, 1, 'exactly one pollTimer scheduled');
  assert.equal(afterBurst.peakActiveTimers, 1, 'peak active timers stays at 1');

  // Advance 20 seconds total in idle mode (4000ms interval + 250ms latency = 4250ms per cycle => 4 scheduled polls)
  await h.advanceBy(19_400);
  const after20s = h.getMetrics();
  assert.equal(after20s.peakActiveTimers, 1, 'peak active timers remains 1 over 20s');
  assert.equal(after20s.peakInFlightState, 1, 'never more than 1 in-flight request over 20s');
  // 2 from initial burst + 4 scheduled over remaining 19.4s = 6 total (vs 20+ with 4 leaked timers)
  assert.ok(after20s.stateRequests <= 6, `expected <= 6 poll cycles over 20s, got ${after20s.stateRequests}`);
});

test('hidden tab executes 0 scheduled polls over 60 seconds (idle and busy) and resumes immediately on visible', async () => {
  // Idle mode
  const idle = await createRadarHarness({ stateLatencyMs: 100 });
  idle.resetCounters();
  idle.setHidden(true);
  await idle.advanceBy(60_000);
  assert.equal(idle.getMetrics().stateRequests, 0, 'idle hidden tab executes 0 polls over 60s');
  assert.equal(idle.getMetrics().activeTimers, 0, 'idle hidden tab has 0 active timers');

  // Restore visibility -> 1 immediate poll and single timer resumed
  idle.setHidden(false);
  await idle.advanceBy(150);
  assert.equal(idle.getMetrics().stateRequests, 1, 'visibility restore triggers 1 immediate poll');
  assert.equal(idle.getMetrics().activeTimers, 1, 'visibility restore schedules 1 timer');

  // Busy mode (running = true => 1000ms interval)
  const busy = await createRadarHarness({ stateLatencyMs: 100, initialState: { running: true } });
  busy.resetCounters();
  busy.setHidden(true);
  await busy.advanceBy(60_000);
  assert.equal(busy.getMetrics().stateRequests, 0, 'busy hidden tab executes 0 polls over 60s');
  assert.equal(busy.getMetrics().activeTimers, 0, 'busy hidden tab has 0 active timers');

  // Restore visibility in busy mode -> immediate poll + 1000ms interval
  busy.setHidden(false);
  await busy.advanceBy(150);
  assert.equal(busy.getMetrics().stateRequests, 1, 'busy visibility restore triggers 1 immediate poll');
  await busy.advanceBy(1150);
  assert.equal(busy.getMetrics().stateRequests, 2, 'busy interval remains 1000ms after resume');
});

test('hiding tab while a poll is in flight prevents scheduling a stale timer', async () => {
  const h = await createRadarHarness({ stateLatencyMs: 300 });
  h.resetCounters();

  const p = h.poll();
  await h.advanceBy(100); // mid-flight
  h.setHidden(true);
  await h.advanceBy(300); // in-flight finishes while hidden
  await p;

  assert.equal(h.getMetrics().activeTimers, 0, 'no timer scheduled when hidden mid-flight');
  await h.advanceBy(60_000);
  assert.equal(h.getMetrics().stateRequests, 1, 'no further polls while hidden');
});

test('awaited poll() called mid-flight resolves only after coalesced follow-up fetches fresh post-mutation state', async () => {
  const h = await createRadarHarness({ stateLatencyMs: 200 });
  h.resetCounters();

  let version = 1;
  h.setStateHandler((_reqNo, base) => ({ ...base, unread: version }));

  // Start poll #1 while version === 1
  const p1 = h.poll();
  await h.advanceBy(50);

  // Mutation happens mid-flight (e.g. addTemplate / modal save), then caller awaits poll()
  version = 2;
  const p2 = h.poll();

  // Advance past poll #1 (200ms) but before poll #2 finishes (400ms)
  await h.advanceBy(200);
  let p2Resolved = false;
  p2.then(() => { p2Resolved = true; });
  await flushMicrotasks();
  assert.equal(p2Resolved, false, 'caller awaiting overlapping poll must wait for post-mutation follow-up');

  // Finish poll #2
  await h.advanceBy(200);
  await Promise.all([p1, p2]);
  assert.equal(p2Resolved, true, 'overlapping caller resolves after follow-up fetch');
  assert.equal(h.state.app.unread, 2, 'awaited caller observes fresh post-mutation state');
});

test('booting in a background tab populates state.app once and skips timer until visible', async () => {
  const h = await createRadarHarness({ initialHidden: true, stateLatencyMs: 100 });
  assert.ok(h.state.app, 'boot poll populated state.app even when opened in background tab');
  assert.equal(h.getMetrics().stateRequests, 1, 'only boot poll ran');
  assert.equal(h.getMetrics().activeTimers, 0, 'no timer scheduled while hidden at boot');

  await h.advanceBy(60_000);
  assert.equal(h.getMetrics().stateRequests, 1, 'still 0 scheduled polls over 60s while hidden');

  h.setHidden(false);
  await h.advanceBy(150);
  assert.equal(h.getMetrics().stateRequests, 2, 'visibility restore immediately syncs state');
  assert.equal(h.getMetrics().activeTimers, 1, 'single timer loop started on visible');
});

test('failed /api/state requests clear pollInFlight and still schedule retry timer when visible', async () => {
  const h = await createRadarHarness({ stateLatencyMs: 100 });
  h.resetCounters();

  let failOnce = true;
  h.setStateHandler((_reqNo, base) => {
    if (failOnce) {
      failOnce = false;
      throw new Error('server restarting');
    }
    return { ...base, unread: 7 };
  });

  await Promise.all([h.poll(), h.advanceBy(150)]);
  assert.equal(h.getMetrics().inFlightState, 0, 'in-flight counter cleared after failure');
  assert.equal(h.getMetrics().activeTimers, 1, 'retry timer still scheduled after failure');

  // Next scheduled poll (4000ms later) succeeds without deadlock
  await h.advanceBy(4200);
  assert.equal(h.state.app.unread, 7, 'subsequent poll recovered and updated state');
  assert.equal(h.getMetrics().peakActiveTimers, 1, 'peak active timers stays 1');
});

test('runFinished() fires only once per completed run under overlapping poll() calls', async () => {
  const h = await createRadarHarness({
    stateLatencyMs: 150,
    initialState: { lastRun: { id: 10, finishedAt: null, status: 'running', nNew: 0 } },
  });
  h.resetCounters();

  h.setState({ lastRun: { id: 10, finishedAt: '2026-12-09T12:00:00Z', status: 'done', nNew: 3 } });

  const p1 = h.poll();
  const p2 = h.poll();
  await h.advanceBy(400);
  await Promise.all([p1, p2]);

  const toasts = h.getMetrics().toastMessages.filter((m) => m.includes('新推荐 3 篇'));
  assert.equal(toasts.length, 1, 'runFinished toast fires exactly once per completed run');
});
