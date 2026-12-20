// node --test tools/motion-control-test.mjs
// Verifies WCAG 2.2 SC 2.2.2 unified motion control, CSS animation pausing, 3D pet subscription,
// pre-paint data-motion initialization, and Particle HIVE lossless requestAnimationFrame gating.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ROOT = new URL('../', import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, ROOT), 'utf8');

test('all five animated modules and nav-panels pause infinite decorative CSS animations under data-motion=off and data-bg-motion=off', () => {
  const checks = [
    ['public/quantum/carnival.css', /:root\[data-motion=off\]\s+\.qc-orbit span/, /:root\[data-bg-motion=off\]\s+\.qc-orbit span/],
    ['public/chat/chat-card.css', /:root\[data-motion=off\]\s+\.cc-live::after/, /:root\[data-bg-motion=off\]\s+\.cc-live::after/],
    ['public/chat/chat.css', /:root\[data-motion=off\]\s+\.ch-status \.ch-dot/, /:root\[data-bg-motion=off\]\s+\.ch-status \.ch-dot/],
    ['public/vault/vault.css', /:root\[data-motion=off\]\s+\.vlt-lock svg/, /:root\[data-bg-motion=off\]\s+\.vlt-shadow/],
    ['public/pet/pet.css', /:root\[data-motion=off\]\s+\.pt-stage img/, /:root\[data-bg-motion=off\]\s+\.pt-stage img/],
    ['public/nav/nav-panels.css', /:root\[data-motion=off\]\s+\.cr-petm img/, /:root\[data-bg-motion=off\]\s+\.cr-petm img/],
    ['public/shared-nav.css', /:root\[data-motion="off"\],:root\[data-motion="off"\] \*,:root\[data-motion="off"\] \*::before,:root\[data-motion="off"\] \*::after\{/, /:root\[data-bg-motion=on\]\s+\.cr-bg/],
  ];
  for (const [rel, motionRe, bgMotionRe] of checks) {
    const css = read(rel);
    assert.match(css, motionRe, `${rel} missing :root[data-motion=off] rule`);
    assert.match(css, bgMotionRe, `${rel} missing :root[data-bg-motion=...] rule`);
  }
});

test('global reduced-motion rule in shared-nav.css suppresses infinite loops while preserving cr-reveal and Study Desk static fallbacks', () => {
  const sharedNavCss = read('public/shared-nav.css');
  assert.match(
    sharedNavCss,
    /:root\[data-motion="off"\],:root\[data-motion="off"\] \*,:root\[data-motion="off"\] \*::before,:root\[data-motion="off"\] \*::after\{animation-duration:0\.01ms!important;animation-iteration-count:1!important;transition-duration:0\.01ms!important;scroll-behavior:auto!important\}/,
    'public/shared-nav.css missing global :root[data-motion="off"] suppression declarations'
  );
  assert.match(
    sharedNavCss,
    /body\.js-render:not\(\.cr-ready\)>:not\(\.cr-header\)\{visibility:hidden;animation:cr-reveal 0s \.8s forwards\}/,
    'public/shared-nav.css must preserve cr-reveal forwards fallback'
  );

  const learnCss = read('public/learn/learn.css');
  assert.match(
    learnCss,
    /@media \(prefers-reduced-motion:reduce\)\{[\s\S]*\.ln-spin\{animation:none\}/,
    'public/learn/learn.css must stop .ln-spin under prefers-reduced-motion: reduce'
  );
  assert.doesNotMatch(
    learnCss,
    /\.ln-spin\{animation-duration:2\.4s\}/,
    'public/learn/learn.css must not keep 2.4s infinite .ln-spin under prefers-reduced-motion: reduce'
  );

  const learnGraphCss = read('public/learn/learn-graph.css');
  assert.match(
    learnGraphCss,
    /:root\[data-motion="off"\] \.lg-pulse\{opacity:\.4\}/,
    'public/learn/learn-graph.css missing :root[data-motion="off"] .lg-pulse resting opacity'
  );
});

test('shared Display panel, shared-nav, backdrop, and pet scripts wire molastria:motion cleanly', () => {
  const navPanels = read('public/nav/nav-panels.js');
  assert.match(navPanels, /role="switch"[^>]*id="cr-disp-motion"/);
  assert.match(navPanels, /Reduce motion/);
  assert.match(navPanels, /减少动态效果/);

  const sharedNav = read('public/shared-nav.js');
  assert.match(sharedNav, /molastria-motion/);
  assert.match(sharedNav, /molastria:motion/);
  assert.match(sharedNav, /chemhub-bg-motion/);
  assert.match(sharedNav, /chemhub-logo-motion/);

  const backdrop = read('public/backdrop.js');
  assert.match(backdrop, /molastria:motion/);
  assert.match(backdrop, /setMotion,\s*setLogoMotion/);

  const pet = read('public/pet/pet.js');
  assert.match(pet, /addEventListener\('molastria:motion'/);
  assert.match(pet, /stage\?\.setReduce\?\.\(reduce\)/);

  const pet3d = read('public/pet/pet-3d.js');
  assert.match(pet3d, /function setReduce\(/);
  assert.match(pet3d, /addEventListener\('molastria:motion',\s*onMotion\)/);
  assert.match(pet3d, /removeEventListener\('molastria:motion',\s*onMotion\)/);
});

test('target pages and build-seo template initialize data-motion before first paint', () => {
  const files = [
    'public/index.html',
    'public/quantum/index.html',
    'public/chat/index.html',
    'public/vault/index.html',
    'public/pet/index.html',
    'public/particles/index.html',
    'tools/build-seo.ts',
  ];
  for (const rel of files) {
    const src = read(rel);
    assert.match(src, /s\.getItem\("molastria-motion"\)/, `${rel} missing pre-paint molastria-motion read`);
    assert.match(src, /d\.dataset\.motion="off"/, `${rel} missing pre-paint data-motion="off" init`);
  }
});

test('Particle HIVE app/index.html rAF gate pauses, queues, cancels, and resumes losslessly via same-origin postMessage', () => {
  const html = read('public/particles/app/index.html');
  const startMarker = '<script>';
  const endMarker = '</script>';
  const startIdx = html.lastIndexOf(startMarker);
  const endIdx = html.lastIndexOf(endMarker);
  assert.ok(startIdx >= 0 && endIdx > startIdx, 'expected inline boot script in particles/app/index.html');
  const scriptSrc = html.slice(startIdx + startMarker.length, endIdx);

  let nativeNext = 100;
  const nativeQueue = new Map();
  const listeners = new Map();
  const posted = [];
  const storage = new Map([['molastria-motion', 'off']]);
  const dummyEl = {
    classList: { add() {}, remove() {} },
    textContent: '',
    hidden: false,
    remove() {},
  };

  const sandbox = {
    window: null,
    document: {
      documentElement: { dataset: { motion: 'off' } },
      getElementById: () => dummyEl,
      createElement: () => ({}),
      body: { appendChild() {} },
    },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    },
    navigator: {},
    location: { origin: 'http://127.0.0.1:8830' },
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (cb) => {
      const id = ++nativeNext;
      nativeQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => {
      nativeQueue.delete(id);
    },
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    parent: {
      postMessage: (data, origin) => posted.push({ data, origin }),
    },
    setTimeout,
  };
  sandbox.window = sandbox;

  vm.runInNewContext(scriptSrc, sandbox);
  const api = sandbox.__molastriaParticlesMotion;
  assert.ok(api, 'expected __molastriaParticlesMotion helper');
  assert.equal(api.paused, true, 'should start paused when data-motion=off');

  let calls = 0;
  let canceledCalled = false;
  const id1 = sandbox.requestAnimationFrame(() => { calls += 1; });
  const id2 = sandbox.requestAnimationFrame(() => { canceledCalled = true; });
  assert.equal(nativeQueue.size, 0, 'paused rAF calls must not schedule native rAF');
  assert.equal(api.pendingCount, 2, 'callbacks should be queued while paused');

  sandbox.cancelAnimationFrame(id2);
  assert.equal(api.pendingCount, 1, 'cancelAnimationFrame should remove queued callback');

  // Cross-origin message must be ignored.
  for (const fn of listeners.get('message') || []) {
    fn({ origin: 'https://evil.example', data: { type: 'molastria:particles-motion', paused: false } });
  }
  assert.equal(api.paused, true, 'cross-origin resume message must be ignored');

  // Same-origin resume schedules queued callback without losing id1.
  for (const fn of listeners.get('message') || []) {
    fn({ origin: 'http://127.0.0.1:8830', data: { type: 'molastria:particles-motion', paused: false } });
  }
  assert.equal(api.paused, false);
  assert.equal(nativeQueue.size, 1, 'queued callback should move to native rAF on resume');

  // Pausing while a native rAF is active cancels native rAF and re-queues callback losslessly.
  for (const fn of listeners.get('message') || []) {
    fn({ origin: 'http://127.0.0.1:8830', data: { type: 'molastria:particles-motion', paused: true } });
  }
  assert.equal(api.paused, true);
  assert.equal(nativeQueue.size, 0, 'pausing should cancel active native rAF');
  assert.equal(api.pendingCount, 1, 'active callback should be re-queued on pause');

  // Resuming again and flushing native queue runs id1 once and never runs canceled id2.
  for (const fn of listeners.get('message') || []) {
    fn({ origin: 'http://127.0.0.1:8830', data: { type: 'molastria:particles-motion', paused: false } });
  }
  assert.equal(nativeQueue.size, 1);
  for (const [nid, cb] of Array.from(nativeQueue.entries())) {
    nativeQueue.delete(nid);
    cb(16.6);
  }
  assert.equal(calls, 1, 'resumed callback should execute once');
  assert.equal(canceledCalled, false, 'canceled callback must not execute');
  assert.ok(posted.some((m) => m.data.type === 'molastria:particles-state' && m.origin === 'http://127.0.0.1:8830'));
  assert.ok(id1 > 0);
});
