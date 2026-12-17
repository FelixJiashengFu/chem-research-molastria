import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { pollJob, parseRetryAfter, computeBackoffMs } = require('../public/shared-uma-poll.js');

/** Deterministic virtual clock + timers for fast multi-hour simulations. */
function makeClock(startMs = 1_700_000_000_000) {
  let current = startMs;
  let nextId = 1;
  const timers = new Map();

  const flushMicrotasks = async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  };

  return {
    now: () => current,
    setTimeout(fn, ms) {
      const id = nextId++;
      timers.set(id, { at: current + Math.max(0, ms), fn });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    pendingCount: () => timers.size,
    async advanceBy(ms) {
      const target = current + ms;
      await flushMicrotasks();
      while (true) {
        let earliest = null;
        for (const [id, entry] of timers.entries()) {
          if (entry.at <= target && (!earliest || entry.at < earliest.entry.at)) {
            earliest = { id, entry };
          }
        }
        if (!earliest) break;
        timers.delete(earliest.id);
        current = earliest.entry.at;
        earliest.entry.fn();
        await flushMicrotasks();
      }
      current = target;
      await flushMicrotasks();
    },
  };
}

function makeDoc(initialState = 'visible') {
  const listeners = new Map();
  return {
    visibilityState: initialState,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    listenerCount(type) {
      return listeners.get(type)?.size || 0;
    },
    setVisibility(state) {
      this.visibilityState = state;
      for (const fn of [...(listeners.get('visibilitychange') || [])]) fn();
    },
  };
}

function makeSharedStorage() {
  const map = new Map();
  const windows = [];
  const makeWin = () => {
    const listeners = new Set();
    const win = {
      addEventListener(type, fn) { if (type === 'storage') listeners.add(fn); },
      removeEventListener(type, fn) { if (type === 'storage') listeners.delete(fn); },
      listenerCount() { return listeners.size; },
      _fire(ev) { for (const fn of [...listeners]) fn(ev); },
    };
    windows.push(win);
    return win;
  };
  const makeStorageFor = (ownerWin) => ({
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) {
      const oldValue = map.has(k) ? map.get(k) : null;
      const newValue = String(v);
      map.set(k, newValue);
      for (const w of windows) {
        if (w !== ownerWin) w._fire({ key: k, oldValue, newValue });
      }
    },
    removeItem(k) {
      const oldValue = map.has(k) ? map.get(k) : null;
      map.delete(k);
      for (const w of windows) {
        if (w !== ownerWin) w._fire({ key: k, oldValue, newValue: null });
      }
    },
  });
  return { makeWin, makeStorageFor, map };
}

function makeBroadcastHub() {
  const channels = new Map();
  let openCount = 0;
  class FakeBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      this.closed = false;
      if (!channels.has(name)) channels.set(name, new Set());
      channels.get(name).add(this);
      openCount++;
    }
    postMessage(data) {
      if (this.closed) return;
      for (const peer of [...(channels.get(this.name) || [])]) {
        if (peer !== this && !peer.closed && typeof peer.onmessage === 'function') {
          peer.onmessage({ data: structuredClone(data) });
        }
      }
    }
    close() {
      if (this.closed) return;
      this.closed = true;
      channels.get(this.name)?.delete(this);
      openCount--;
    }
  }
  return { FakeBroadcastChannel, openCount: () => openCount };
}

test('parseRetryAfter handles delta-seconds, HTTP-date, and invalid inputs', () => {
  const now = Date.UTC(2026, 11, 15, 12, 0, 0);
  assert.equal(parseRetryAfter('45', now), 45000);
  assert.equal(parseRetryAfter('0', now), 1000);
  assert.equal(parseRetryAfter('Tue, 15 Dec 2026 12:02:00 GMT', now), 120000);
  assert.equal(parseRetryAfter('Tue, 15 Dec 2026 11:00:00 GMT', now), 1000);
  assert.equal(parseRetryAfter('', now), null);
  assert.equal(parseRetryAfter('not-a-date', now), null);
  assert.equal(parseRetryAfter(null, now), null);
});

test('computeBackoffMs steps up progressively and respects initial and max bounds', () => {
  assert.equal(computeBackoffMs(0, 3500, 30000), 3500);
  assert.equal(computeBackoffMs(14999, 3500, 30000), 3500);
  assert.equal(computeBackoffMs(15000, 3500, 30000), 5000);
  assert.equal(computeBackoffMs(45000, 3500, 30000), 10000);
  assert.equal(computeBackoffMs(120000, 3500, 30000), 15000);
  assert.equal(computeBackoffMs(300000, 3500, 30000), 30000);
  assert.equal(computeBackoffMs(300000, 1200, 20000), 20000);
});

test('hidden tabs emit 0 polls and wake immediately on visibilitychange to visible', async () => {
  const clock = makeClock();
  const doc = makeDoc('hidden');
  let polls = 0;

  const promise = pollJob({
    initialJob: { id: '0123456789abcdef', status: 'queued', position: 2 },
    fetchJob: async () => {
      polls++;
      return { id: '0123456789abcdef', status: 'done', result: { ok: true } };
    },
    initialIntervalMs: 3500,
    timeoutMs: 60 * 60 * 1000,
    env: { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, doc },
  });

  // Stay hidden for 30 minutes: zero polls and zero timers
  await clock.advanceBy(30 * 60 * 1000);
  assert.equal(polls, 0);
  assert.equal(clock.pendingCount(), 0);

  // Switch back to visible: immediate status check without waiting another 30s
  const tBeforeVisible = clock.now();
  doc.setVisibility('visible');
  await clock.advanceBy(0);
  const res = await promise;
  assert.equal(res.status, 'done');
  assert.equal(polls, 1);
  assert.equal(clock.now(), tBeforeVisible);
  assert.equal(doc.listenerCount('visibilitychange'), 0, 'visibilitychange listener cleaned up');
});

test('adaptive backoff resets once on queued -> running transition', async () => {
  const clock = makeClock();
  const doc = makeDoc('visible');
  const pollTimes = [];
  let count = 0;

  const promise = pollJob({
    initialJob: { id: 'aaaaaaaaaaaaaaaa', status: 'queued', position: 3 },
    fetchJob: async () => {
      pollTimes.push(clock.now());
      count++;
      // Stay queued past 60s so interval reaches 10s, then transition to running
      if (clock.now() < 1_700_000_000_000 + 60_000) {
        return { id: 'aaaaaaaaaaaaaaaa', status: 'queued', position: 1 };
      }
      if (count < 20) {
        return { id: 'aaaaaaaaaaaaaaaa', status: 'running' };
      }
      return { id: 'aaaaaaaaaaaaaaaa', status: 'done', result: {} };
    },
    initialIntervalMs: 3500,
    maxIntervalMs: 30000,
    timeoutMs: 10 * 60 * 1000,
    env: { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, doc },
  });

  await clock.advanceBy(5 * 60 * 1000);
  const res = await promise;
  assert.equal(res.status, 'done');

  const deltas = pollTimes.slice(1).map((t, i) => t - pollTimes[i]);
  assert.equal(deltas[0], 3500);
  assert.ok(deltas.includes(5000), 'stepped up to 5000 ms');
  assert.ok(deltas.includes(10000), 'stepped up to 10000 ms');
  const firstTenIdx = deltas.indexOf(10000);
  const afterTen = deltas.slice(firstTenIdx + 1);
  assert.ok(afterTen.includes(3500), 'reset back to initial 3500 ms once on queued -> running');
});

test('HTTP 429 honors Retry-After instead of rapid retry storm', async () => {
  const clock = makeClock();
  const doc = makeDoc('visible');
  const pollTimes = [];
  const rateLimitWaits = [];
  let calls = 0;

  const promise = pollJob({
    initialJob: { id: 'bbbbbbbbbbbbbbbb', status: 'running' },
    fetchJob: async () => {
      pollTimes.push(clock.now());
      calls++;
      if (calls === 1) {
        throw Object.assign(new Error('Too many requests'), { status: 429, retryAfter: '90' });
      }
      return { id: 'bbbbbbbbbbbbbbbb', status: 'done', result: { ok: 1 } };
    },
    initialIntervalMs: 3500,
    maxRetries: 6,
    timeoutMs: 10 * 60 * 1000,
    onRateLimit: (waitMs) => rateLimitWaits.push(waitMs),
    env: { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, doc },
  });

  // First poll at 3.5s gets 429 with Retry-After: 90
  await clock.advanceBy(3500);
  assert.equal(calls, 1);
  assert.deepEqual(rateLimitWaits, [90000]);

  // No retry should happen during the 90s Retry-After window (even if tab visibility toggles)
  await clock.advanceBy(89000);
  doc.setVisibility('hidden');
  doc.setVisibility('visible');
  await clock.advanceBy(0);
  assert.equal(calls, 1, 'did not violate Retry-After window');

  // At 90s after 429, the second poll fires and succeeds
  await clock.advanceBy(1000);
  const res = await promise;
  assert.equal(res.status, 'done');
  assert.equal(calls, 2);
  assert.equal(pollTimes[1] - pollTimes[0], 90000);
});

test('multi-tab coordination via BroadcastChannel deduplicates polls and hands off on hide', async () => {
  const clock = makeClock();
  const shared = makeSharedStorage();
  const hub = makeBroadcastHub();
  const docA = makeDoc('visible');
  const docB = makeDoc('visible');
  const winA = shared.makeWin();
  const winB = shared.makeWin();
  let pollsA = 0, pollsB = 0;
  const updatesB = [];

  let totalPolls = 0;
  const makeFetch = (who) => async () => {
    if (who === 'A') pollsA++; else pollsB++;
    totalPolls++;
    if (totalPolls === 1) return { id: 'cccccccccccccccc', status: 'running' };
    if (totalPolls === 2) return { id: 'cccccccccccccccc', status: 'done', result: { ok: true } };
    return { id: 'cccccccccccccccc', status: 'done', result: { ok: true } };
  };

  const pA = pollJob({
    initialJob: { id: 'cccccccccccccccc', status: 'queued', position: 1 },
    jobId: 'cccccccccccccccc',
    fetchJob: makeFetch('A'),
    initialIntervalMs: 3500,
    coordinate: true,
    env: {
      tabId: 'tab-A', now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      doc: docA, win: winA, storage: shared.makeStorageFor(winA), BroadcastChannel: hub.FakeBroadcastChannel,
    },
  });

  const pB = pollJob({
    initialJob: { id: 'cccccccccccccccc' },
    jobId: 'cccccccccccccccc',
    fetchJob: makeFetch('B'),
    initialIntervalMs: 3500,
    pollImmediately: true,
    coordinate: true,
    onUpdate: (j) => updatesB.push(j.status),
    env: {
      tabId: 'tab-B', now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      doc: docB, win: winB, storage: shared.makeStorageFor(winB), BroadcastChannel: hub.FakeBroadcastChannel,
    },
  });

  // Tab A polls once at 3.5s; Tab B does NOT poll and receives the update via BroadcastChannel
  await clock.advanceBy(3500);
  assert.equal(pollsA, 1);
  assert.equal(pollsB, 0);
  assert.deepEqual(updatesB, ['running']);

  // Hide Tab A -> Tab A releases lease, Tab B takes over and finishes the job
  docA.setVisibility('hidden');
  await clock.advanceBy(5000);
  const [resA, resB] = await Promise.all([pA, pB]);
  assert.equal(resA.status, 'done');
  assert.equal(resB.status, 'done');
  assert.equal(pollsA, 1);
  assert.equal(pollsB, 1);
  assert.equal(hub.openCount(), 0, 'all BroadcastChannel instances closed');
  assert.equal(docA.listenerCount('visibilitychange'), 0);
  assert.equal(docB.listenerCount('visibilitychange'), 0);
  assert.equal(winA.listenerCount(), 0);
  assert.equal(winB.listenerCount(), 0);
});

test('multi-tab coordination falls back to localStorage storage events when BroadcastChannel is absent', async () => {
  const clock = makeClock();
  const shared = makeSharedStorage();
  const docA = makeDoc('visible');
  const docB = makeDoc('visible');
  const winA = shared.makeWin();
  const winB = shared.makeWin();
  let pollsA = 0, pollsB = 0;

  const pA = pollJob({
    initialJob: { id: 'dddddddddddddddd', status: 'queued', position: 0 },
    jobId: 'dddddddddddddddd',
    fetchJob: async () => {
      pollsA++;
      return { id: 'dddddddddddddddd', status: 'done', result: { via: 'storage' } };
    },
    initialIntervalMs: 3500,
    coordinate: true,
    env: {
      tabId: 'tab-A', now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      doc: docA, win: winA, storage: shared.makeStorageFor(winA), BroadcastChannel: null,
    },
  });

  const pB = pollJob({
    initialJob: { id: 'dddddddddddddddd' },
    jobId: 'dddddddddddddddd',
    fetchJob: async () => {
      pollsB++;
      return { id: 'dddddddddddddddd', status: 'done', result: { via: 'B' } };
    },
    initialIntervalMs: 3500,
    pollImmediately: true,
    coordinate: true,
    env: {
      tabId: 'tab-B', now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
      doc: docB, win: winB, storage: shared.makeStorageFor(winB), BroadcastChannel: null,
    },
  });

  await clock.advanceBy(4000);
  const [resA, resB] = await Promise.all([pA, pB]);
  assert.equal(pollsA, 1);
  assert.equal(pollsB, 0);
  assert.deepEqual(resA.result, { via: 'storage' });
  assert.deepEqual(resB.result, { via: 'storage' });
});

test('AbortSignal cancels polling immediately and cleans up all listeners', async () => {
  const clock = makeClock();
  const doc = makeDoc('visible');
  const ac = new AbortController();
  let polls = 0;

  const promise = pollJob({
    initialJob: { id: 'eeeeeeeeeeeeeeee', status: 'running' },
    fetchJob: async () => { polls++; return { id: 'eeeeeeeeeeeeeeee', status: 'running' }; },
    initialIntervalMs: 1200,
    timeoutMs: 5 * 60 * 1000,
    signal: ac.signal,
    env: { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, doc },
  });

  await clock.advanceBy(600);
  ac.abort();
  await assert.rejects(promise, (e) => e && e.name === 'AbortError');
  assert.equal(polls, 0);
  assert.equal(clock.pendingCount(), 0);
  assert.equal(doc.listenerCount('visibilitychange'), 0);
});

test('virtual-time 60-minute benchmark: <200 polls/hr active, 0 hidden, 0 HTTP 429 for 3 concurrent tabs', async () => {
  const ONE_HOUR_MS = 60 * 60 * 1000;
  const IP_HOURLY_CAP = 1200;

  // Scenario A: single active Materials Lab tab over 60 minutes
  {
    const clock = makeClock();
    const doc = makeDoc('visible');
    let polls = 0;
    const ac = new AbortController();
    const p = pollJob({
      initialJob: { id: '1111111111111111', status: 'queued', position: 1 },
      jobId: '1111111111111111',
      fetchJob: async () => {
        polls++;
        return { id: '1111111111111111', status: polls >= 3 ? 'running' : 'queued', position: 1 };
      },
      initialIntervalMs: 3500,
      maxIntervalMs: 30000,
      timeoutMs: 8 * ONE_HOUR_MS,
      signal: ac.signal,
      env: { now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, doc },
    });
    await clock.advanceBy(ONE_HOUR_MS);
    ac.abort();
    await assert.rejects(p);
    assert.ok(polls < 200, `expected <200 polls/hr for 1 active tab, got ${polls}`);
  }

  // Scenario B: 3 concurrent Materials Lab tabs on the same IP over 60 minutes
  // (2 duplicated tabs on same job + 1 independent job tab) against the 1,200/hr cap
  {
    const clock = makeClock();
    const shared = makeSharedStorage();
    const hub = makeBroadcastHub();
    const ac = new AbortController();
    let totalIpPolls = 0;
    let http429Count = 0;

    const serverFetch = (id) => async () => {
      totalIpPolls++;
      if (totalIpPolls > IP_HOURLY_CAP) {
        http429Count++;
        throw Object.assign(new Error('Too many requests'), { status: 429, retryAfter: '60' });
      }
      return { id, status: 'running' };
    };

    const startTab = (tabId, jobId, pollImmediately = false) => {
      const doc = makeDoc('visible');
      const win = shared.makeWin();
      return pollJob({
        initialJob: pollImmediately ? { id: jobId } : { id: jobId, status: 'queued', position: 0 },
        jobId,
        fetchJob: serverFetch(jobId),
        initialIntervalMs: 3500,
        maxIntervalMs: 30000,
        timeoutMs: 8 * ONE_HOUR_MS,
        pollImmediately,
        coordinate: true,
        signal: ac.signal,
        env: {
          tabId, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
          doc, win, storage: shared.makeStorageFor(win), BroadcastChannel: hub.FakeBroadcastChannel,
        },
      });
    };

    const tabs = [
      startTab('tab-1', '2222222222222222', false),
      startTab('tab-2', '2222222222222222', true), // duplicated tab
      startTab('tab-3', '3333333333333333', false), // separate job on same IP
    ];

    await clock.advanceBy(ONE_HOUR_MS);
    ac.abort();
    await Promise.allSettled(tabs);
    assert.equal(http429Count, 0, '3 concurrent tabs must not hit HTTP 429 within 60 minutes');
    assert.ok(totalIpPolls < 400, `expected <400 combined polls/hr for 3 tabs, got ${totalIpPolls}`);
  }
});

test('all 4 HTML pages load shared-uma-poll.js after pay/config.js and all 6 callers use MolAstriaUmaPoll', () => {
  const htmlFiles = [
    '../public/workbench/index.html',
    '../public/models/index.html',
    '../public/code/index.html',
    '../public/extract/index.html',
  ];
  for (const rel of htmlFiles) {
    const html = readFileSync(new URL(rel, import.meta.url), 'utf8');
    const cfgIdx = html.indexOf('../pay/config.js');
    const pollIdx = html.indexOf('../shared-uma-poll.js');
    assert.ok(cfgIdx > 0, `${rel} loads ../pay/config.js`);
    assert.ok(pollIdx > cfgIdx, `${rel} loads ../shared-uma-poll.js after ../pay/config.js`);
  }

  const callers = [
    '../public/workbench/wb-materials.js',
    '../public/models/models.js',
    '../public/models/dbcata.js',
    '../public/code/phonon.js',
    '../public/code/quacc.js',
    '../public/extract/extract.js',
  ];
  for (const rel of callers) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.ok(src.includes('MolAstriaUmaPoll.pollJob'), `${rel} uses MolAstriaUmaPoll.pollJob`);
    assert.ok(src.includes('timeoutMs:'), `${rel} configures explicit finite timeoutMs`);
    assert.ok(src.includes('Retry-After'), `${rel} captures Retry-After header`);
  }
});
