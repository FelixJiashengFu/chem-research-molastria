// node --test tools/backdrop-assets-test.mjs
// Verifies precomputed contour/orbital SVG asset freshness, baseline hashes,
// script-relative URL resolution, fast startup, out-of-order fetch guarding,
// and procedural fallback in public/backdrop.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { generateBackdropSvgs, sha256Hex, STATIC_BACKDROPS } from './build-backdrops.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const BACKDROP_JS_PATH = path.join(ROOT, 'public', 'backdrop.js');
const ASSETS_DIR = path.join(ROOT, 'public', 'assets', 'backdrops');
const BACKDROP_SRC = fs.readFileSync(BACKDROP_JS_PATH, 'utf8');

const EXPECTED_HASHES = {
  contour: '7bf28183a14c97b3',
  orbital: '3a7882be0ab80563',
};

function createBackdropEnv({
  bg = 'stars',
  scriptSrc = 'https://molastria.com/backdrop.js',
  locationHref = 'https://molastria.com/index.html',
  fetchImpl,
  storageInit = {},
  reducedMotion = false,
  chemLink = null,
} = {}) {
  const storage = new Map([['chemhub-bg', bg], ...Object.entries(storageInit)]);
  const layer = {
    className: '',
    dataset: {},
    attrs: {},
    innerHTML: '',
    setAttribute(k, v) { this.attrs[k] = v; },
  };
  const rootEl = {
    lang: 'en',
    dataset: {},
    style: {
      props: {},
      setProperty(k, v) { this.props[k] = v; },
    },
  };
  const body = {
    children: [],
    prepend(el) { this.children.unshift(el); },
    append(el) { this.children.push(el); },
  };
  const doc = {
    documentElement: rootEl,
    currentScript: scriptSrc ? { src: scriptSrc } : null,
    createElement: () => layer,
    querySelector: () => null,
    getElementById: () => null,
    addEventListener() {},
    body,
  };
  const ctx = {
    window: null,
    document: doc,
    location: locationHref ? { href: locationHref } : undefined,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
    },
    matchMedia: () => ({ matches: reducedMotion }),
    addEventListener() {},
    dispatchEvent() {},
    CustomEvent: class CustomEvent {
      constructor(type, opts) {
        this.type = type;
        this.detail = opts?.detail;
      }
    },
    URL,
    fetch: fetchImpl,
  };
  if (chemLink) ctx.__CHEM_LINK__ = chemLink;
  ctx.window = ctx;
  return { ctx, layer, rootEl, storage };
}

function flushMicrotasks() {
  return new Promise((resolve) => setImmediate(resolve));
}

test('precomputed contour.svg and orbital.svg exist, match baseline hashes, and are fresh', () => {
  const generated = generateBackdropSvgs();
  for (const id of STATIC_BACKDROPS) {
    const filePath = path.join(ASSETS_DIR, `${id}.svg`);
    assert.ok(fs.existsSync(filePath), `Missing precomputed asset: public/assets/backdrops/${id}.svg`);
    const onDisk = fs.readFileSync(filePath, 'utf8');
    assert.equal(
      onDisk,
      generated[id],
      `public/assets/backdrops/${id}.svg is out of date; run: node tools/build-backdrops.mjs`
    );
    assert.equal(
      sha256Hex(onDisk).slice(0, 16),
      EXPECTED_HASHES[id],
      `public/assets/backdrops/${id}.svg SHA-256 prefix mismatch`
    );
  }
});

test('resolves static backdrop URLs relative to backdrop.js across all directory depths', async () => {
  const cases = [
    {
      label: 'root page (backdrop.js)',
      locationHref: 'https://molastria.com/index.html',
      scriptSrc: 'backdrop.js',
      expected: 'https://molastria.com/assets/backdrops/contour.svg',
    },
    {
      label: 'depth 1 (../backdrop.js)',
      locationHref: 'https://molastria.com/atlas/index.html',
      scriptSrc: '../backdrop.js',
      expected: 'https://molastria.com/assets/backdrops/contour.svg',
    },
    {
      label: 'depth 2 (../../backdrop.js)',
      locationHref: 'https://molastria.com/chemistry/organic/index.html',
      scriptSrc: '../../backdrop.js',
      expected: 'https://molastria.com/assets/backdrops/contour.svg',
    },
    {
      label: 'root-relative (/backdrop.js)',
      locationHref: 'https://molastria.com/deep/missing/page.html',
      scriptSrc: '/backdrop.js',
      expected: 'https://molastria.com/assets/backdrops/contour.svg',
    },
    {
      label: 'subpath hosting',
      locationHref: 'https://example.github.io/molastria/chemistry/organic/index.html',
      scriptSrc: '../../backdrop.js',
      expected: 'https://example.github.io/molastria/assets/backdrops/contour.svg',
    },
  ];

  for (const c of cases) {
    const fetchedUrls = [];
    const { ctx, layer } = createBackdropEnv({
      bg: 'contour',
      locationHref: c.locationHref,
      scriptSrc: c.scriptSrc,
      fetchImpl: (url) => {
        fetchedUrls.push(url);
        return Promise.resolve({ ok: true, text: () => Promise.resolve('<svg data-test="ok"></svg>') });
      },
    });
    vm.runInNewContext(BACKDROP_SRC, ctx);
    await flushMicrotasks();
    assert.deepEqual(fetchedUrls, [c.expected], `URL mismatch for ${c.label}`);
    assert.equal(layer.innerHTML, '<svg data-test="ok"></svg>');
  }
});

test('startup with contour or orbital is fast (<2ms) without procedural generation, and caches responses in memory', async () => {
  // Pre-compile script once so V8 compilation does not skew runtime measurement.
  const compiled = new vm.Script(BACKDROP_SRC, { filename: 'public/backdrop.js' });
  const diskSvgs = {
    contour: fs.readFileSync(path.join(ASSETS_DIR, 'contour.svg'), 'utf8'),
    orbital: fs.readFileSync(path.join(ASSETS_DIR, 'orbital.svg'), 'utf8'),
  };

  // Warm up VM context creation once.
  {
    const warm = createBackdropEnv({
      bg: 'paper',
      fetchImpl: () => Promise.resolve({ ok: true, text: () => Promise.resolve('<svg></svg>') }),
    });
    compiled.runInNewContext(warm.ctx);
  }

  for (const bg of STATIC_BACKDROPS) {
    const calls = [];
    const { ctx, layer } = createBackdropEnv({
      bg,
      fetchImpl: (url) => {
        calls.push(url);
        return Promise.resolve({ ok: true, text: () => Promise.resolve(diskSvgs[bg]) });
      },
    });

    const t0 = performance.now();
    compiled.runInNewContext(ctx);
    const syncMs = performance.now() - t0;

    assert.ok(syncMs < 2, `Expected synchronous startup for "${bg}" < 2 ms, got ${syncMs.toFixed(2)} ms`);
    assert.equal(calls.length, 1, `Expected 1 fetch call for "${bg}"`);
    assert.equal(layer.innerHTML, '', 'layer should not synchronously run procedural generator before fetch resolves');

    await flushMicrotasks();
    assert.equal(layer.innerHTML, diskSvgs[bg], `Expected fetched SVG to be injected for "${bg}"`);

    // Switching away and back should hit the in-memory cache with no extra fetch.
    ctx.window.ChemBackdrop.apply('paper', false);
    assert.equal(layer.innerHTML, '');
    const t1 = performance.now();
    ctx.window.ChemBackdrop.apply(bg, false);
    const warmMs = performance.now() - t1;
    assert.ok(warmMs < 2, `Expected cached apply("${bg}") < 2 ms, got ${warmMs.toFixed(2)} ms`);
    assert.equal(calls.length, 1, `Expected "${bg}" to be served from memory cache without refetching`);
    assert.equal(layer.innerHTML, diskSvgs[bg]);
  }
});

test('out-of-order fetch resolutions never overwrite a newer theme selection', async () => {
  const pending = new Map();
  const { ctx, layer } = createBackdropEnv({
    bg: 'paper',
    fetchImpl: (url) =>
      new Promise((resolve, reject) => {
        const name = url.endsWith('contour.svg') ? 'contour' : 'orbital';
        pending.set(name, { resolve, reject });
      }),
  });
  vm.runInNewContext(BACKDROP_SRC, ctx);

  // Switch contour -> orbital, then resolve orbital BEFORE contour.
  ctx.window.ChemBackdrop.apply('contour', false);
  ctx.window.ChemBackdrop.apply('orbital', false);
  pending.get('orbital').resolve({ ok: true, text: () => Promise.resolve('<svg id="orbital-svg"></svg>') });
  await flushMicrotasks();
  assert.equal(layer.innerHTML, '<svg id="orbital-svg"></svg>');

  pending.get('contour').resolve({ ok: true, text: () => Promise.resolve('<svg id="contour-svg"></svg>') });
  await flushMicrotasks();
  assert.equal(layer.dataset.kind, 'orbital');
  assert.equal(layer.innerHTML, '<svg id="orbital-svg"></svg>', 'Stale contour response must not overwrite orbital');

  // Also verify async fetch resolving after a synchronous theme switch (stars).
  pending.clear();
  const { ctx: ctx2, layer: layer2 } = createBackdropEnv({
    bg: 'contour',
    fetchImpl: () =>
      new Promise((resolve) => {
        pending.set('contour', { resolve });
      }),
  });
  vm.runInNewContext(BACKDROP_SRC, ctx2);
  ctx2.window.ChemBackdrop.apply('stars', false);
  const starsHtml = layer2.innerHTML;
  assert.ok(starsHtml.startsWith('<svg') && starsHtml.includes('bg-star'));

  pending.get('contour').resolve({ ok: true, text: () => Promise.resolve('<svg id="stale-contour"></svg>') });
  await flushMicrotasks();
  assert.equal(layer2.dataset.kind, 'stars');
  assert.equal(layer2.innerHTML, starsHtml, 'Stale contour response must not overwrite stars');
});

test('falls back to procedural generation when fetch rejects, returns HTTP error, or is undefined', async () => {
  // 1. fetch rejects
  {
    const { ctx, layer } = createBackdropEnv({
      bg: 'contour',
      fetchImpl: () => Promise.reject(new Error('offline')),
    });
    vm.runInNewContext(BACKDROP_SRC, ctx);
    await flushMicrotasks();
    assert.equal(sha256Hex(layer.innerHTML).slice(0, 16), EXPECTED_HASHES.contour);
  }

  // 2. fetch returns HTTP 404
  {
    const { ctx, layer } = createBackdropEnv({
      bg: 'orbital',
      fetchImpl: () => Promise.resolve({ ok: false, status: 404, text: () => Promise.resolve('Not Found') }),
    });
    vm.runInNewContext(BACKDROP_SRC, ctx);
    await flushMicrotasks();
    assert.equal(sha256Hex(layer.innerHTML).slice(0, 16), EXPECTED_HASHES.orbital);
  }

  // 3. fetch is undefined
  {
    const { ctx, layer } = createBackdropEnv({
      bg: 'contour',
      fetchImpl: undefined,
    });
    assert.doesNotThrow(() => vm.runInNewContext(BACKDROP_SRC, ctx));
    assert.equal(sha256Hex(layer.innerHTML).slice(0, 16), EXPECTED_HASHES.contour);
  }
});

test('preserves ChemBackdrop public API, motion attributes, and non-static themes', () => {
  let fetchCalled = false;
  const { ctx, layer, rootEl } = createBackdropEnv({
    bg: 'stars',
    storageInit: { 'molastria-motion': 'off' },
    fetchImpl: () => {
      fetchCalled = true;
      return Promise.resolve({ ok: true, text: () => Promise.resolve('<svg></svg>') });
    },
  });
  vm.runInNewContext(BACKDROP_SRC, ctx);

  assert.equal(fetchCalled, false, 'non-static theme must not invoke fetch');
  assert.equal(rootEl.dataset.motion, 'off');
  assert.equal(rootEl.dataset.logoMotion, 'off');
  assert.equal(rootEl.dataset.bgMotion, 'off');
  assert.equal(rootEl.dataset.bg, 'stars');
  assert.ok(layer.innerHTML.includes('bg-star'));

  const api = ctx.window.ChemBackdrop;
  for (const key of ['list', 'apply', 'open', 'close', 'setMotion', 'setLogoMotion', 'toggle']) {
    assert.ok(key in api, `window.ChemBackdrop missing "${key}"`);
  }
});
