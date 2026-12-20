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
  assert.match(css, /\.sr-only\s*\{[^}]*position:\s*absolute;/);
  assert.match(css, /\.field > div:first-child b,\s*\.field > div:first-child label\s*\{/);
  assert.match(css, /\.field \.ctl-group\s*\{[^}]*border:\s*0;/);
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
  --accent: #a8322a;
  --accent-soft: #f3e1d4;
}
@media (prefers-color-scheme: dark) {
  :root { --accent: #d46a5b; }
}
:root[lang="en"] :is(.logo b, .field > div:first-child b, .dialog header h2) { letter-spacing: .01em; }
.dot.busy { animation: pulse 1.2s ease-in-out infinite; }
input[type="text"], input[type="number"], input[type="time"], select, textarea {
  background: var(--panel); border: 1px solid var(--line-strong); border-radius: 4px; padding: 7px 10px; outline: none; min-width: 0;
}
input:focus, select:focus, textarea:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.switch input:checked + span::after { transform: translateX(18px); }
.spinner { animation: spin .8s linear infinite; }
.searchbar .srcrow { align-items: flex-start; flex-wrap: nowrap; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }
.field > div:first-child b { display: block; font: 600 16px/1.4 var(--kai); letter-spacing: .04em; }
.field .ctl { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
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
function card(p) {
  return \`<article class="\${cls}" data-uid="\${esc(p.uid)}">
  <div class="pick"><input type="checkbox" data-act="select" \${sel ? "checked" : ""} title="选中后可批量导出 PDF"></div>
  <h3 class="title" lang="en">\${p.titleHtml}</h3></article>\`;
}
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

    assert.match(outCss, /--focus-ring: var\(--accent\);/);
    assert.match(outCss, /\.switch input:focus-visible \+ span/);
    assert.match(outCss, /minmax\(min\(300px, 100%\), 1fr\)/);
    assert.match(outCss, /:root\[data-motion="off"\] \.dot\.busy/);
    assert.match(outCss, /\.sr-only\s*\{[^}]*position:\s*absolute;/);
    assert.match(outCss, /\.field > div:first-child b,\s*\.field > div:first-child label/);
    assert.match(outCss, /\.field \.ctl-group\s*\{[^}]*border:\s*0;/);
    assert.match(outApp, /window\.MolAstriaWidgets\?\.announce/);
    assert.match(outApp, /el\.setAttribute\?\.\("role", err \? "alert" : "status"\)/);
    assert.match(outApp, /aria-labelledby="\$\{titleId\}-sel \$\{titleId\}"/);
    assert.match(outApp, /<label for="sq" class="sr-only">搜索关键词<\/label>/);
    assert.match(outApp, /<label>时间 <select id="sdays">/);
    assert.match(outApp, /aria-label="启用主题：\$\{esc\(t\.name\)\}"/);
    assert.match(outApp, /<fieldset class="ctl-group"><legend class="sr-only">推荐频率<\/legend>/);
    assert.match(outApp, /id="s-every"[^>]*aria-label="间隔数值"/);
    assert.match(outApp, /id="s-daily"[^>]*aria-label="每天推荐时间"/);
    assert.match(outApp, /<label for="\$\{forId\}">\$\{title\}<\/label>/);
    assert.match(outHtml, /shared-live\.js/);
    assert.match(outHtml, /molastria-motion/);
    assert.match(outHtml, /id="jobs" class="jobs" aria-live="polite"/);

    // Verify fail-loud guard when an upstream toast hook changes
    fs.writeFileSync(path.join(upstream, 'site', 'app.js'), upstreamApp.replace('$("#toasts").append(el);', '$("#toasts").appendChild(el);'));
    assert.throws(
      () => execFileSync(process.execPath, [runner, upstream], { stdio: 'pipe' }),
      /toast\(\) implementation changed/,
    );

    // Verify fail-loud guard when an upstream form accessibility hook changes
    fs.writeFileSync(path.join(upstream, 'site', 'app.js'), upstreamApp.replace('id="sdays"', 'id="s-days"'));
    assert.throws(
      () => execFileSync(process.execPath, [runner, upstream], { stdio: 'pipe' }),
      /renderSearch\(\) filter select wrappers hook changed/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
