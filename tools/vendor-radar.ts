// Copies the web build of 预印本雷达 PreprintRadar (a separate repository) into public/radar/app/, where
// public/radar/index.html shows it under the MolAstria header. Build the radar first, then run this:
//   cd ../PreprintRadar && deno task web
//   deno run --allow-read --allow-write tools/vendor-radar.ts [path/to/PreprintRadar]
// The radar follows the system's light/dark setting through prefers-color-scheme; the copy also obeys
// MolAstria's own switch (data-theme on <html>, which radar/index.html mirrors into the frame), and its
// page loads MolAstria's i18n.js so the English site translates it like every other module.
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const site = `${Deno.args[0] ?? `${repo}../PreprintRadar`}/site/`;
const out = `${repo}public/radar/app/`;
await Deno.mkdir(`${out}assets`, { recursive: true });

/** Each rule inside @media (prefers-color-scheme: dark) twice: forced by data-theme=dark, and automatic unless data-theme=light. */
function themeable(css: string) {
  const AT = "@media (prefers-color-scheme: dark)";
  let res = "", i = 0;
  for (let at = css.indexOf(AT); at >= 0; at = css.indexOf(AT, i)) {
    const open = css.indexOf("{", at);
    let depth = 1, j = open + 1;
    for (; depth && j < css.length; j++) depth += css[j] === "{" ? 1 : css[j] === "}" ? -1 : 0;
    const inner = css.slice(open + 1, j - 1);
    const rules = [...inner.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1].trim(), m[2]] as const);
    const scope = (sel: string, root: string) => sel.split(",").map((s) => s.trim().startsWith(":root") ? s.trim().replace(":root", root) : `${root} ${s.trim()}`).join(", ");
    res += css.slice(i, at)
      + rules.map(([sel, body]) => `${scope(sel, ':root[data-theme="dark"]')} {${body}}`).join("\n")
      + `\n${AT} {\n${rules.map(([sel, body]) => `  ${scope(sel, ':root:not([data-theme="light"])')} {${body}}`).join("\n")}\n}`;
    i = j;
  }
  return res + css.slice(i);
}

let css = await Deno.readTextFile(`${site}style.css`);
const autoRules = css.split("@media (prefers-color-scheme: dark)").length - 1;
css = themeable(css);
// MolAstria WCAG 2.2 accessibility patches: control-border tokens, focus-ring token, :focus-visible (including .switch), 320px reflow, and reduced motion.
const cssPatches: Array<[string, string, string]> = [
  [
    "  --line-strong: #cbbc9f;",
    "  --line-strong: #cbbc9f;\n  --radar-control-border: #7d705c;",
    ":root --line-strong light token",
  ],
  [
    "    --line-strong: #463d32;",
    "    --line-strong: #463d32;\n    --radar-control-border: #857865;",
    "dark --line-strong token",
  ],
  [
    "  --accent-soft: #f3e1d4;",
    "  --accent-soft: #f3e1d4;\n  --focus-ring: var(--accent);",
    ":root --accent-soft token",
  ],
  [
    ".btn { display: inline-flex; align-items: center; gap: 7px; border: 1px solid var(--line-strong); background: var(--panel); border-radius: 4px; padding: 7px 14px; cursor: pointer; font: 15px/1.3 var(--kai); letter-spacing: .05em; white-space: nowrap; color: var(--text); }",
    ".btn { display: inline-flex; align-items: center; gap: 7px; border: 1px solid var(--radar-control-border); background: var(--panel); border-radius: 4px; padding: 7px 14px; cursor: pointer; font: 15px/1.3 var(--kai); letter-spacing: .05em; white-space: nowrap; color: var(--text); }",
    ".btn border rule",
  ],
  [
    'input[type="text"], input[type="number"], input[type="time"], select, textarea {\n  background: var(--panel); border: 1px solid var(--line-strong); border-radius: 4px; padding: 7px 10px; outline: none; min-width: 0;\n}\ninput:focus, select:focus, textarea:focus { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }',
    'input[type="text"], input[type="number"], input[type="time"], select, textarea {\n  background: var(--panel); border: 1px solid var(--radar-control-border); border-radius: 4px; padding: 7px 10px; min-width: 0;\n}\n:is(a, button, input, select, textarea, summary, [tabindex]):focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }\ninput:focus-visible, select:focus-visible, textarea:focus-visible { border-color: var(--focus-ring); }',
    "input/select/textarea focus suppression rule",
  ],
  [
    ".switch span { position: absolute; inset: 0; background: var(--line-strong); border-radius: 99px; transition: background .15s; }",
    ".switch span { position: absolute; inset: 0; background: var(--radar-control-border); border-radius: 99px; transition: background .15s; }",
    ".switch unchecked track rule",
  ],
  [
    ".switch input:checked + span::after { transform: translateX(18px); }",
    ".switch input:checked + span::after { transform: translateX(18px); }\n.switch input:focus-visible + span { outline: 2px solid var(--focus-ring); outline-offset: 2px; }",
    ".switch checked rule",
  ],
  [
    ".chip { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--line-strong); border-radius: 3px; padding: 2px 10px; font: 13.5px/1.5 var(--kai); color: var(--muted); background: var(--panel); cursor: pointer; white-space: nowrap; }",
    ".chip { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--radar-control-border); border-radius: 3px; padding: 2px 10px; font: 13.5px/1.5 var(--kai); color: var(--muted); background: var(--panel); cursor: pointer; white-space: nowrap; }",
    ".chip border rule",
  ],
  [
    ".grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }",
    ".grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr)); gap: 14px; }",
    ".grid responsive column rule",
  ],
  [
    ".tpl { cursor: pointer; text-align: left; border: 1px dashed var(--line-strong); background: transparent; box-shadow: none; font: inherit; }",
    ".tpl { cursor: pointer; text-align: left; border: 1px dashed var(--radar-control-border); background: transparent; box-shadow: none; font: inherit; }",
    ".tpl border rule",
  ],
];
for (const [before, after, label] of cssPatches) {
  if (!css.includes(before)) throw new Error(`style.css: expected ${label} changed; update tools/vendor-radar.ts`);
  css = css.replaceAll(before, after);
}
for (const hook of [".dot.busy", ".spinner", ".toast", ".searchbar .srcrow", '.field .ctl input[type="text"]']) {
  if (!css.includes(hook)) throw new Error(`style.css: expected ${hook} hook changed; update tools/vendor-radar.ts`);
}
css = css.trimEnd() + `\n
@media (max-width: 640px) {
  .searchbar { grid-template-columns: minmax(0, 1fr); }
  .searchbar .srcrow { flex-wrap: wrap; }
  .field .ctl input[type="text"] { min-width: 0; }
  .strip .grow { min-width: 0; }
  .card { min-width: 0; }
  .card .foot { flex-wrap: wrap; }
}

@media (prefers-reduced-motion: reduce) {
  .dot.busy, .spinner, .toast { animation: none; }
  .switch span, .switch span::after, .paper, .job .bar span { transition: none; }
}
:root[data-motion="off"] .dot.busy,
:root[data-motion="off"] .spinner,
:root[data-motion="off"] .toast { animation: none; }
:root[data-motion="off"] .switch span,
:root[data-motion="off"] .switch span::after,
:root[data-motion="off"] .paper,
:root[data-motion="off"] .job .bar span { transition: none; }
`;
await Deno.writeTextFile(`${out}style.css`, `/* Copied from PreprintRadar by tools/vendor-radar.ts; dark rules also follow MolAstria's data-theme. */\n${css}`);

// The per-source colours are written into a <style> at run time with the same media query.
let app = await Deno.readTextFile(`${site}app.js`);
const SRC_DARK = "`@media (prefers-color-scheme: dark){${sources().map((s) => `.src.${s.id}{--c:${s.dark}}`).join(\"\")}}`";
if (!app.includes(SRC_DARK)) throw new Error("app.js: the source-colour rule changed; update tools/vendor-radar.ts");
app = app.replace(SRC_DARK, "sources().map((s) => `:root[data-theme=\"dark\"] .src.${s.id}{--c:${s.dark}}`).join(\"\") +\n    `@media (prefers-color-scheme: dark){${sources().map((s) => `:root:not([data-theme=\"light\"]) .src.${s.id}{--c:${s.dark}}`).join(\"\")}}`");
// A parsed query reads "a 且 b 或 c"; on the English site show the operators in English.
const OPS = 'const ops = (s) => document.documentElement.lang === "en" ? String(s).replace(/ 且 /g, " AND ").replace(/ 或 /g, " OR ").replace(/(^|[\\s(])非 /g, "$1NOT ") : s;\n';
app = app.replaceAll("esc(s.interpreted)", "esc(ops(s.interpreted))").replaceAll("esc(t.interpreted)", "esc(ops(t.interpreted))").replaceAll("${r.interpreted}", "${ops(r.interpreted)}");
app = app.replace(/^(async function api\()/m, `${OPS}$1`);
// "收藏" is both the Save button and the list's name; call the list 我的收藏 so English can say Save / My saved papers.
app = app.replace('["saved", "star", "收藏"]', '["saved", "star", "我的收藏"]').replace("<h1>收藏</h1>", "<h1>我的收藏</h1>");
// Route toast() through MolAstria shared live regions (public/shared-live.js) with a local ARIA fallback.
const TOAST_ORIG = `function toast(msg, err = false) {
  const el = document.createElement("div");
  el.className = "toast" + (err ? " err" : "");
  el.textContent = msg;
  $("#toasts").append(el);
  setTimeout(() => el.remove(), err ? 6500 : 3200);
}`;
const TOAST_PATCHED = `function toast(msg, err = false) {
  const el = document.createElement("div");
  el.className = "toast" + (err ? " err" : "");
  el.textContent = msg;
  if (window.MolAstriaWidgets?.announce) {
    window.MolAstriaWidgets.announce(msg, err ? "assertive" : "polite");
  } else {
    el.setAttribute?.("role", err ? "alert" : "status");
    el.setAttribute?.("aria-live", err ? "assertive" : "polite");
  }
  $("#toasts").append(el);
  setTimeout(() => el.remove(), err ? 6500 : 3200);
}`;
if (!app.includes(TOAST_ORIG)) throw new Error("app.js: toast() implementation changed; update tools/vendor-radar.ts");
app = app.replace(TOAST_ORIG, TOAST_PATCHED);
// Ensure external anchor sinks in app.js only emit http:/https: URLs (and blob: for locally generated j.output).
if (!app.includes("function safeHttpUrl(")) {
  const URL_GUARDS = `function safeHttpUrl(raw) {
  try {
    const u = new URL(String(raw ?? ""));
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : "";
  } catch {
    return "";
  }
}
function safeOutputUrl(raw) {
  try {
    const u = new URL(String(raw ?? ""));
    return u.protocol === "http:" || u.protocol === "https:" || u.protocol === "blob:" ? u.href : "";
  } catch {
    return "";
  }
}\n`;
  app = app.replace(/^(const main = )/m, `${URL_GUARDS}$1`);
  const replacements: Array<[string, string]> = [
    [
      '  $("#side-foot").innerHTML = line + (WEB\n    ? `<div class="web-links">网页版 · <a href="${esc(a.links.download)}" target="_blank" rel="noopener">下载桌面版</a> · ` +\n      `<a href="${esc(a.links.repo)}" target="_blank" rel="noopener">GitHub</a></div>`\n    : "");',
      '  const webLink = (href, label) => {\n    const u = safeHttpUrl(href);\n    return u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${label}</a>` : label;\n  };\n  $("#side-foot").innerHTML = line + (WEB\n    ? `<div class="web-links">网页版 · ${webLink(a.links.download, "下载桌面版")} · ` +\n      `${webLink(a.links.repo, "GitHub")}</div>`\n    : "");',
    ],
    [
      '  if (j.status === "done" && j.output && WEB) {\n    btns.push(\n      j.openLabel\n        ? `<a class="btn small primary" href="${esc(j.output)}" target="_blank" rel="noopener">${esc(j.openLabel)}</a>`\n        : `<a class="btn small primary" href="${esc(j.output)}" download="${esc(j.filename ?? "")}">再次下载</a>`,\n    );\n  }',
      '  if (j.status === "done" && j.output && WEB) {\n    const outUrl = safeOutputUrl(j.output);\n    if (outUrl) {\n      btns.push(\n        j.openLabel\n          ? `<a class="btn small primary" href="${esc(outUrl)}" target="_blank" rel="noopener">${esc(j.openLabel)}</a>`\n          : `<a class="btn small primary" href="${esc(outUrl)}" download="${esc(j.filename ?? "")}">再次下载</a>`,\n      );\n    }\n  }',
    ],
    [
      '      ? `<div class="links">${j.links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener"><span>${esc(l.source)}</span>${esc(l.title)}</a>`).join("")}</div>`',
      '      ? `<div class="links">${j.links.map((l) => {\n        const u = safeHttpUrl(l.url);\n        return u\n          ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer"><span>${esc(l.source)}</span>${esc(l.title)}</a>`\n          : `<span><span>${esc(l.source)}</span>${esc(l.title)}</span>`;\n      }).join("")}</div>`',
    ],
    [
      '  const cls = ["paper", sel && "selected", p.isRec && !p.read && "unread", p.rating < 0 && "disliked"].filter(Boolean).join(" ");\n  return `<article class="${cls}" data-uid="${esc(p.uid)}">',
      '  const cls = ["paper", sel && "selected", p.isRec && !p.read && "unread", p.rating < 0 && "disliked"].filter(Boolean).join(" ");\n  const paperUrl = safeHttpUrl(p.url);\n  const pdfUrl = safeHttpUrl(p.pdfUrl);\n  return `<article class="${cls}" data-uid="${esc(p.uid)}">',
    ],
    [
      '    <h3 class="title" lang="en"><a href="${esc(p.url)}" target="_blank" rel="noopener" data-act="read">${p.titleHtml}</a></h3>',
      '    <h3 class="title" lang="en">${paperUrl ? `<a href="${esc(paperUrl)}" target="_blank" rel="noopener noreferrer" data-act="read">${p.titleHtml}</a>` : p.titleHtml}</h3>',
    ],
    [
      '      <a class="btn ghost" href="${esc(p.pdfUrl)}" target="_blank" rel="noopener" data-act="read">${I("file")}PDF</a>',
      '      ${pdfUrl ? `<a class="btn ghost" href="${esc(pdfUrl)}" target="_blank" rel="noopener noreferrer" data-act="read">${I("file")}PDF</a>` : ""}',
    ],
    [
      '  const link = (href, text) => `<a href="${esc(href)}" target="_blank" rel="noopener">${text}</a>`;',
      '  const link = (href, text) => {\n    const u = safeHttpUrl(href);\n    return u ? `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text;\n  };',
    ],
  ];
  for (const [before, after] of replacements) {
    if (!app.includes(before)) throw new Error("app.js: expected anchor sink changed; update URL scheme guard in tools/vendor-radar.ts");
    app = app.replace(before, after);
  }
}
for (const unsafe of ['href="${esc(p.url)}"', 'href="${esc(p.pdfUrl)}"', 'href="${esc(l.url)}"', 'href="${esc(a.links.download)}"', 'href="${esc(a.links.repo)}"', 'href="${esc(href)}"', 'href="${esc(j.output)}"']) {
  if (app.includes(unsafe)) throw new Error(`app.js: unguarded anchor sink (${unsafe}); update tools/vendor-radar.ts`);
}
await Deno.writeTextFile(`${out}app.js`, app);

const web = await Deno.readTextFile(`${site}radar-web.js`);
if (
  !/protocol\s*===\s*["']http:["'][\s\S]{0,80}protocol\s*===\s*["']https:["']/.test(web) ||
  web.includes("f=r.url||i.landing(n)") ||
  web.includes("u=t.resource?.primary?.URL??") ||
  web.includes('<a href="${Ae(t.url)}">') ||
  web.includes('<a href="${Ae(t.pdfUrl)}">')
) {
  throw new Error("radar-web.js: missing http/https URL scheme validation in parsers or digest exporter; update PreprintRadar before vendoring");
}
await Deno.writeTextFile(`${out}radar-web.js`, web);

for (const f of ["icon.svg", "assets/icon.png"]) await Deno.copyFile(`${site}${f}`, `${out}${f}`);

// The radar's own page, minus its standalone SEO head and the crawler text inside <main>.
const html = await Deno.readTextFile(`${site}index.html`);
let body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1].replace(/<main id="main">[\s\S]*?<\/main>/, '<main id="main"></main>');
if (!body?.includes('id="nav"')) throw new Error("index.html: unexpected layout; update tools/vendor-radar.ts");
const JOBS_ORIG = '<div id="jobs" class="jobs"></div>';
if (!body.includes(JOBS_ORIG)) throw new Error("index.html: expected #jobs container changed; update tools/vendor-radar.ts");
body = body.replace(JOBS_ORIG, '<div id="jobs" class="jobs" aria-live="polite"></div>');
const version = /"softwareVersion":"([^"]+)"/.exec(html)?.[1] ?? "";
await Deno.writeTextFile(`${out}index.html`, `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>预印本雷达 · MolAstria</title>
  <!-- 预印本雷达 PreprintRadar ${version} (https://github.com/FelixJiashengFu/PreprintRadar), copied by tools/vendor-radar.ts -->
  <script>try{var d=document.documentElement,s=localStorage,t=s.getItem("chemhub-theme"),l=(location.search.match(/[?&]lang=(en|zh)/)||[])[1]||s.getItem("chemhub-lang");if(t==="dark"||t==="light")d.dataset.theme=t;var m=s.getItem("molastria-motion");if(m==="off"||(!m&&window.matchMedia&&matchMedia("(prefers-reduced-motion:reduce)").matches))d.dataset.motion="off";if(l==="en"){d.lang="en";d.dataset.i18n="pending";setTimeout(function(){delete d.dataset.i18n},3000);if(!window.__CHEM_LOCATION__&&!window.CHEMHUB_I18N_EN){var u=["../../i18n/en-core.js","../../i18n/en-radar.js"],a=window.__CHEM_I18N_SCRIPTS__=[];u.forEach(function(p){var i=document.createElement("script");i.async=true;i.src=p;i.onload=function(){i.__ok=1};i.onerror=function(){i.__err=1};a.push(i);document.head.appendChild(i)});window.__CHEM_I18N_SCRIPT__=a[0]}}}catch(e){}</script>
  <style>:root[data-i18n=pending] body{visibility:hidden}</style>
  <script src="../../i18n.js" defer></script>
  <script src="../../shared-live.js" defer></script>
  <link rel="icon" href="assets/icon.png">
  <link rel="stylesheet" href="style.css">
</head>
<body>${body}</body>
</html>
`);
console.log(`radar ${version} → public/radar/app/ (${autoRules} dark-mode blocks made themeable)`);
