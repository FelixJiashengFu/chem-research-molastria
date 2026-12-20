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
    Date, Math, Map, Set, Promise, Error, Number, String, Boolean, Array, Object, JSON, RegExp, URL, Blob,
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
  assert.match(appHtml, /<div id="jobs" class="jobs" aria-live="polite"><\/div>/);

  const wrapperHtml = read('public/radar/index.html');
  assert.match(wrapperHtml, /s\.getItem\("molastria-motion"\)/);
  assert.match(wrapperHtml, /r\.dataset\.motion\s*=\s*root\.dataset\.motion/);
  assert.match(wrapperHtml, /window\.addEventListener\('molastria:motion',\s*sync\)/);

  const css = read('public/radar/app/style.css');
  assert.match(css, /--focus-ring:\s*var\(--accent\);/);
  assert.doesNotMatch(css, /outline:\s*none;/);
  assert.doesNotMatch(css, /box-shadow:\s*0 0 0 3px var\(--accent-soft\);/);
  assert.match(css, /:focus-visible\s*\{\s*outline:\s*2px solid var\(--focus-ring\);\s*outline-offset:\s*2px;/);
  assert.match(css, /\.switch input:focus-visible \+ span\s*\{\s*outline:\s*2px solid var\(--focus-ring\);\s*outline-offset:\s*2px;/);
  assert.match(css, /minmax\(min\(300px,\s*100%\),\s*1fr\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.dot\.busy,\s*\.spinner,\s*\.toast\s*\{\s*animation:\s*none;/);
  assert.match(css, /:root\[data-motion="off"\]\s*\.dot\.busy,[\s\S]*?:root\[data-motion="off"\]\s*\.spinner,[\s\S]*?:root\[data-motion="off"\]\s*\.toast\s*\{\s*animation:\s*none;/);
});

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
  --line-strong: #cbbc9f;
  --accent: #a8322a;
  --accent-soft: #f3e1d4;
}
@media (prefers-color-scheme: dark) {
  :root {
    --line-strong: #463d32;
    --accent: #d46a5b;
  }
}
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
.field .ctl input[type="text"] { flex: 1; min-width: 220px; }
.toast { animation: drop .2s ease-out; }
`;
    const upstreamApp = `const main = $("#main");
async function api() {}
function toast(msg, err = false) {
  const el = document.createElement("div");
  el.className = "toast" + (err ? " err" : "");
  el.textContent = msg;
  $("#toasts").append(el);
  setTimeout(() => el.remove(), err ? 6500 : 3200);
}
const css = \`@media (prefers-color-scheme: dark){\${sources().map((s) => \`.src.\${s.id}{--c:\${s.dark}}\`).join("")}}\`;
function safeHttpUrl(raw) { return raw; }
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
    assert.match(outApp, /window\.MolAstriaWidgets\?\.announce/);
    assert.match(outApp, /el\.setAttribute\?\.\("role", err \? "alert" : "status"\)/);
    assert.match(outHtml, /shared-live\.js/);
    assert.match(outHtml, /molastria-motion/);
    assert.match(outHtml, /id="jobs" class="jobs" aria-live="polite"/);

    // Verify fail-loud guard when an upstream hook changes
    fs.writeFileSync(path.join(upstream, 'site', 'app.js'), upstreamApp.replace('$("#toasts").append(el);', '$("#toasts").appendChild(el);'));
    assert.throws(
      () => execFileSync(process.execPath, [runner, upstream], { stdio: 'pipe' }),
      /toast\(\) implementation changed/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
