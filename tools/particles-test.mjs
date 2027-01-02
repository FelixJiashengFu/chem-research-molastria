// node --test tools/particles-test.mjs
// GPU 粒子力场（/particles/）：验证五组 YAML 预设、localStorage 读写编码、外层页、导航/SEO/更新接入，以及精简 WebGPU 产物的完整性。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const ROOT = new URL('../', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, ROOT), 'utf8');
const exists = (p) => fs.existsSync(new URL(p, ROOT));
const require = createRequire(import.meta.url);

function loadPresets() {
  const win = {};
  vm.runInNewContext(read('public/particles/particles-presets.js'), { window: win, globalThis: win });
  assert.ok(win.MOLASTRIA_PARTICLES, 'browser script global should expose window.MOLASTRIA_PARTICLES');
  return require('../public/particles/particles-presets.js');
}

function makeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    dump() { return Object.fromEntries(map); },
  };
}

test('presets carry valid bilingual metadata and Particle HIVE YAML schemas', () => {
  const api = loadPresets();
  assert.ok(Array.isArray(api.PRESETS) && api.PRESETS.length === 5);

  const ids = new Set();
  const files = new Set();
  for (const p of api.PRESETS) {
    assert.ok(!ids.has(p.id), `duplicate id ${p.id}`);
    assert.ok(!files.has(p.filename), `duplicate filename ${p.filename}`);
    ids.add(p.id);
    files.add(p.filename);

    assert.match(p.filename, /^[a-z0-9-]+\.yml$/);
    assert.ok(p.nameZh && p.nameEn && p.tagZh && p.tagEn && p.summaryZh && p.summaryEn);
    assert.match(p.yaml, /^simulation:/m, `${p.id}: missing simulation section`);
    assert.match(p.yaml, /^particles:/m, `${p.id}: missing particles section`);
    assert.match(p.yaml, /^interactions:/m, `${p.id}: missing interactions section`);

    const countMatch = p.yaml.match(/\bcount:\s*(\d+)/);
    assert.ok(countMatch, `${p.id}: missing particle count`);
    const count = Number(countMatch[1]);
    assert.ok(count >= 64 && count % 64 === 0, `${p.id}: count ${count} should be a positive multiple of WORK_GROUP_SIZE (64)`);
  }
});

test('localStorage helpers encode KAML recentProjectPaths and apply/clear presets cleanly', () => {
  const api = loadPresets();
  assert.equal(api.encodeRecentProjectsYaml([]), '[]');
  assert.deepEqual(api.parseRecentProjectsYaml('[]'), []);
  assert.deepEqual(api.parseRecentProjectsYaml(null), []);

  const st = makeStorage();
  assert.equal(api.activePresetId(st), null);

  api.applyPresetToStorage(st, api.PRESETS[1]);
  assert.equal(api.activePresetId(st), api.PRESETS[1].id);
  assert.equal(st.getItem('paths/' + api.PRESETS[1].filename), api.PRESETS[1].yaml);
  assert.equal(st.getItem('recentProjectPaths'), `- "${api.PRESETS[1].filename}"`);

  api.applyPresetToStorage(st, api.PRESETS[0]);
  assert.equal(api.activePresetId(st), api.PRESETS[0].id);
  assert.deepEqual(
    api.parseRecentProjectsYaml(st.getItem('recentProjectPaths')),
    [api.PRESETS[0].filename, api.PRESETS[1].filename],
  );

  // Selecting an already-seen preset moves it to index 0 without duplicates.
  api.applyPresetToStorage(st, api.PRESETS[1]);
  assert.deepEqual(
    api.parseRecentProjectsYaml(st.getItem('recentProjectPaths')),
    [api.PRESETS[1].filename, api.PRESETS[0].filename],
  );

  api.clearRecentPreset(st);
  assert.equal(st.getItem('recentProjectPaths'), '[]');
  assert.equal(api.activePresetId(st), null);

  // summarizeYaml + custom YAML storage round-trip
  const sum = api.summarizeYaml(api.PRESETS[0].yaml);
  assert.ok(sum.count >= 64 && sum.count % 64 === 0, 'parsed particle count');
  assert.ok(Array.isArray(sum.species) && sum.species.length >= 1, 'parsed species list');
  assert.ok(Array.isArray(sum.potentials) && sum.potentials.length >= 1, 'parsed potentials list');
  assert.ok(sum.dimensions === '2D' || sum.dimensions === '3D', 'parsed dimensions');

  const customYaml = api.PRESETS[0].yaml.replace(/count:\s*\d+/, 'count: 512');
  api.applyCustomYamlToStorage(st, 'custom-test.yml', customYaml);
  const stored = api.activeStoredYaml(st);
  assert.equal(stored.filename, 'custom-test.yml');
  assert.equal(stored.yaml, customYaml.trim());
  assert.equal(api.summarizeYaml(stored.yaml).count, 512);
});

test('outer /particles/ page follows MolAstria HTML/CSS/nav conventions', () => {
  const html = read('public/particles/index.html');
  assert.match(html, /data-section="particles"/);
  assert.match(html, /id="pt-bar"[^>]*translate="no"/);
  assert.match(html, /id="pt-summary"[^>]*translate="no"/);
  assert.match(html, /id="pt-drawer"[^>]*translate="no"/);
  assert.match(html, /id="particles-frame"[^>]*data-display-frame/);
  assert.match(html, /<script src="\.\.\/shared-nav\.js" defer><\/script>/);
  assert.match(html, /<script src="particles-presets\.js" defer><\/script>/);
  assert.match(html, /<script src="particles\.js" defer><\/script>/);

  const css = read('public/particles/particles.css');
  assert.doesNotMatch(css, /\b100dvh\b/, 'avoid 100dvh per CLAUDE.md zoom rule');

  const js = read('public/particles/particles.js');
  assert.doesNotMatch(js, /[↗→←↑↓]/, 'clickable UI buttons/links should use <i class="ico-ext"> instead of raw arrow glyphs');
  assert.match(js, /class="ico-ext"/);
  assert.match(js, /id="pt-pause"[^>]*aria-pressed=/, 'toolbar should include accessible pause/resume toggle button');
  assert.match(js, /molastria:particles-motion/, 'particles.js should post pause/resume commands to iframe');
  assert.match(js, /molastria:motion/, 'particles.js should subscribe to site-wide molastria:motion events');
  assert.ok(
    html.indexOf('<script src="../shared-widgets.js" defer></script>') >= 0 &&
    html.indexOf('<script src="../shared-widgets.js" defer></script>') < html.indexOf('<script src="particles.js" defer></script>'),
    'public/particles/index.html must load ../shared-widgets.js with defer before particles.js',
  );
  assert.match(js, /MolAstriaWidgets[\s\S]*preserveFocus/, 'particles.js must delegate to MolAstriaWidgets.preserveFocus');
  assert.doesNotMatch(js, /\bfocusedId\b/, 'particles.js should replace the focusedId workaround with preserveFocus');
  assert.match(js, /button\[data-preset=/, 'particles.js must preserve focus on [data-preset] buttons');
  // The shared controller owns Escape. The fallback also has to find the new button after render().
  assert.match(js, /fallbackFocus: function \(\) \{ return document\.getElementById\('pt-guide'\); \}/);
  assert.match(js, /onClose: function \(focusBack\) \{ closeDrawer\(focusBack\); \}/);
  assert.match(js, /ev\.key === 'Escape' && drawerOpen && !ensureDrawerDialog\(\)\)\s*\{\s*closeDrawer\(true\)/);
  assert.match(js, /function closeDrawer\(focusBack\)[\s\S]*?render\(\);[\s\S]*?dlg\.close\(focusBack\);[\s\S]*?else if \(focusBack\)[\s\S]*?getElementById\('pt-guide'\)[\s\S]*?guideBtn\.focus\(\)/);
});

test('vendored Particle HIVE build has required runtime assets, MIT license, and no source map', () => {
  for (const rel of [
    'public/particles/app/index.html',
    'public/particles/app/particles-demo.js',
    'public/particles/app/favicon.ico',
    'public/particles/app/assets/fonts/font-roboto-regular.png',
    'public/particles/app/assets/fonts/hack/font-hack-regular.png',
    'public/particles/app/assets/fonts/hack/font-hack-regular.json',
    'public/particles/app/LICENSE',
    'public/particles/app/NOTICE.txt',
    'public/particles/app/VERSION.txt',
  ]) {
    assert.ok(exists(rel), `missing vendored file: ${rel}`);
  }

  assert.ok(!exists('public/particles/app/particles-demo.js.map'), 'source map must not be vendored into public/particles/app');
  const appHtml = read('public/particles/app/index.html');
  assert.match(appHtml, /<meta name="robots" content="noindex">/);
  assert.match(appHtml, /navigator\.gpu/);
  assert.match(
    appHtml,
    /<canvas\s+[^>]*id="glCanvas"[^>]*role="img"[^>]*aria-label="[^"]+"[^>]*\btabindex="-1"[^>]*\binert\b/i,
    '#glCanvas must start with role="img", aria-label, tabindex="-1", and inert while #status-overlay is visible',
  );
  assert.doesNotMatch(
    appHtml,
    /<canvas\s+[^>]*id="glCanvas"[^>]*\btabindex="0"/i,
    '#glCanvas must not have static tabindex="0" in initial markup',
  );
  assert.match(appHtml, /function setCanvasFocusable\(focusable\)/, 'boot script should define setCanvasFocusable helper');
  assert.match(appHtml, /function showError[\s\S]*?setCanvasFocusable\(false\)/, 'showError should keep #glCanvas inert and unfocusable');
  assert.match(appHtml, /overlay\.classList\.add\("hidden"\);[\s\S]*?setCanvasFocusable\(true\)/, 'script.onload should restore #glCanvas focusability when hiding #status-overlay');
  assert.match(appHtml, /window\.requestAnimationFrame\s*=\s*function/, 'app/index.html should gate requestAnimationFrame before loading particles-demo.js');
  assert.match(appHtml, /molastria:particles-motion/, 'app/index.html should handle same-origin pause/resume postMessage commands');
  assert.ok(appHtml.indexOf('window.requestAnimationFrame = function') < appHtml.indexOf('particles-demo.js'), 'rAF gate must be installed before loading particles-demo.js');
  assert.match(read('public/particles/app/LICENSE'), /MIT License[\s\S]*Danielle Voznyy/);
});

test('Particle HIVE boot script keeps #glCanvas inert on error and restores focusability after WebGPU boot', async () => {
  const html = read('public/particles/app/index.html');
  const startMarker = '<script>';
  const endMarker = '</script>';
  const startIdx = html.lastIndexOf(startMarker);
  const endIdx = html.lastIndexOf(endMarker);
  const scriptSrc = html.slice(startIdx + startMarker.length, endIdx);

  function runBoot({ hasWebGPU }) {
    const rafQueue = [];
    const attrs = new Set(['inert']);
    let blurCalls = 0;
    const canvas = {
      tabIndex: -1,
      inert: true,
      toggleAttribute(name, force) {
        if (force) attrs.add(name);
        else attrs.delete(name);
      },
      blur() {
        blurCalls += 1;
        sandbox.document.activeElement = null;
      },
    };
    const overlayClasses = new Set();
    const overlay = {
      classList: {
        add: (c) => overlayClasses.add(c),
        remove: (c) => overlayClasses.delete(c),
      },
      remove() {},
    };
    const title = { textContent: '' };
    const msg = { textContent: '' };
    const actions = { hidden: true };
    const byId = {
      glCanvas: canvas,
      'status-overlay': overlay,
      'status-title': title,
      'status-msg': msg,
      'status-actions': actions,
    };
    let appendedScript = null;
    const sandbox = {
      window: null,
      document: {
        documentElement: { dataset: {} },
        activeElement: canvas,
        getElementById: (id) => byId[id] || null,
        createElement: () => ({}),
        body: {
          appendChild: (el) => { appendedScript = el; },
        },
      },
      localStorage: { getItem: () => null },
      navigator: hasWebGPU ? { gpu: { requestAdapter: async () => ({}) } } : {},
      location: { origin: 'http://127.0.0.1:8830' },
      matchMedia: () => ({ matches: false }),
      requestAnimationFrame: (cb) => {
        rafQueue.push(cb);
        return rafQueue.length;
      },
      cancelAnimationFrame: () => {},
      addEventListener: () => {},
      parent: { postMessage: () => {} },
      setTimeout: () => 0,
    };
    sandbox.window = sandbox;
    vm.runInNewContext(scriptSrc, sandbox);
    return {
      canvas,
      attrs,
      overlayClasses,
      actions,
      getBlurCalls: () => blurCalls,
      getAppendedScript: () => appendedScript,
      flushRaf: () => {
        const next = rafQueue.shift();
        if (next) next(16);
      },
    };
  }

  // Error path (no WebGPU): canvas stays tabindex=-1 & inert, and active focus is blurred.
  const errRun = runBoot({ hasWebGPU: false });
  assert.equal(errRun.canvas.tabIndex, -1);
  assert.equal(errRun.canvas.inert, true);
  assert.equal(errRun.attrs.has('inert'), true);
  assert.equal(errRun.getBlurCalls(), 1, 'showError should blur #glCanvas if it had focus');
  assert.equal(errRun.actions.hidden, false);

  // Success path (WebGPU available): stays inert until script.onload + 2 rAFs hide overlay, then restores tabindex=0.
  const okRun = runBoot({ hasWebGPU: true });
  await new Promise((r) => setImmediate(r));
  const scriptEl = okRun.getAppendedScript();
  assert.ok(scriptEl && typeof scriptEl.onload === 'function', 'boot script should append particles-demo.js');
  assert.equal(okRun.canvas.tabIndex, -1, '#glCanvas must stay unfocusable before onload completes');
  assert.equal(okRun.canvas.inert, true, '#glCanvas must stay inert before onload completes');

  scriptEl.onload();
  okRun.flushRaf();
  okRun.flushRaf();
  assert.equal(okRun.overlayClasses.has('hidden'), true);
  assert.equal(okRun.canvas.tabIndex, 0, '#glCanvas must regain tabindex=0 once #status-overlay hides');
  assert.equal(okRun.canvas.inert, false, '#glCanvas must clear inert once #status-overlay hides');
  assert.equal(okRun.attrs.has('inert'), false);
});

test('MolAstria navigation, updates feed, build-seo, CLAUDE.md, DECISIONS.md, and CI include /particles/', () => {
  assert.match(read('public/shared-nav.js'), /\['particles', 'particles\/index\.html'/);
  assert.match(read('public/updates/updates-data.js'), /id: 'particles'/);

  const seo = read('tools/build-seo.ts');
  assert.match(seo, /injectHead\("particles\/index\.html", "particles\/"/);
  assert.match(seo, /\["particles\/", "0\.8", "monthly"\]/);
  assert.match(seo, /path !== "particles\/app"/);

  assert.match(read('.github/workflows/pages.yml'), /node --test tools\/particles-test\.mjs/);
  assert.match(read('CLAUDE.md'), /particles\//);
  assert.match(read('docs/DECISIONS.md'), /Particle HIVE/);
});
