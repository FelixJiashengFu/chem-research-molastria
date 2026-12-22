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

let css = (await Deno.readTextFile(`${site}style.css`)).replace(/\r\n/g, "\n");
const autoRules = css.split("@media (prefers-color-scheme: dark)").length - 1;
css = themeable(css);
// MolAstria WCAG 2.2 accessibility patches: control-border tokens, text/accent contrast tokens, focus-ring token, :focus-visible (including .switch), 320px reflow, and reduced motion.
const cssPatches: Array<[string, string, string]> = [
  [
    "  --faint: #9a8d7a;",
    "  --faint: #6f6250;",
    ":root --faint light token",
  ],
  [
    "  --line-strong: #cbbc9f;",
    "  --line-strong: #cbbc9f;\n  --radar-control-border: #7d705c;",
    ":root --line-strong light token",
  ],
  [
    "    --faint: #847965;",
    "    --faint: #a29680;",
    "dark --faint token",
  ],
  [
    "    --line-strong: #463d32;",
    "    --line-strong: #463d32;\n    --radar-control-border: #857865;",
    "dark --line-strong token",
  ],
  [
    "    --accent: #d46a5b;",
    "    --accent: #e07d6f;",
    "dark --accent token",
  ],
  [
    "    --accent-hover: #e07d6f;",
    "    --accent-hover: #eb9385;",
    "dark --accent-hover token",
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
  [
    '.field > div:first-child b, .dialog header h2',
    '.field > div:first-child b, .field > div:first-child label, .dialog header h2',
    ":root[lang=en] .field heading selector",
  ],
  [
    ".field > div:first-child b { display: block; font: 600 16px/1.4 var(--kai); letter-spacing: .04em; }",
    ".field > div:first-child b, .field > div:first-child label { display: block; font: 600 16px/1.4 var(--kai); letter-spacing: .04em; }",
    ".field heading typography rule",
  ],
  [
    ".field .ctl { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }",
    ".field .ctl { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }\n.field .ctl-group { border: 0; margin: 0; padding: 0; min-width: 0; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }",
    ".field .ctl flex rule",
  ],
  [
    ".pill.gone { background: var(--line); color: var(--faint); }",
    ".pill.gone { background: var(--line); color: var(--text); }",
    ".pill.gone contrast rule",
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
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
`;

// The per-source colours are written into a <style> at run time with the same media query.
let app = (await Deno.readTextFile(`${site}app.js`)).replace(/\r\n/g, "\n");
const SRC_DARK = "`@media (prefers-color-scheme: dark){${sources().map((s) => `.src.${s.id}{--c:${s.dark}}`).join(\"\")}}`";
if (!app.includes(SRC_DARK)) throw new Error("app.js: the source-colour rule changed; update tools/vendor-radar.ts");
app = app.replace(SRC_DARK, "sources().map((s) => `:root[data-theme=\"dark\"] .src.${s.id}{--c:${s.dark}}`).join(\"\") +\n    `@media (prefers-color-scheme: dark){${sources().map((s) => `:root:not([data-theme=\"light\"]) .src.${s.id}{--c:${s.dark}}`).join(\"\")}}`");
// A parsed query reads "a 且 b 或 c"; on the English site show the operators in English.
const OPS = 'const ops = (s) => document.documentElement.lang === "en" ? String(s).replace(/ 且 /g, " AND ").replace(/ 或 /g, " OR ").replace(/(^|[\\s(])非 /g, "$1NOT ") : s;\n';
app = app.replaceAll("esc(s.interpreted)", "esc(ops(s.interpreted))").replaceAll("esc(t.interpreted)", "esc(ops(t.interpreted))").replaceAll("${r.interpreted}", "${ops(r.interpreted)}");
// Use callbacks for source text so JS replacement tokens like $1 and $$ remain literal.
if (!/^async function api\(/m.test(app)) throw new Error("app.js: api() hook changed; update tools/vendor-radar.ts");
app = app.replace(/^async function api\(/m, (match) => OPS + match);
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
// Keep the upstream state refresh body, but serialize requests and pause background timers.
const pollPatches: Array<[string, string]> = [
  [
    `let pollTimer = 0;
let booted = false; // the first poll only learns the current state
async function poll() {
  clearTimeout(pollTimer);
`,
    `let pollTimer = 0;
let pollInFlight = null;
let pollQueued = false;
let pollQueuedPromise = null;
let pollQueuedResolve = null;
let pollGen = 0;
let booted = false; // the first poll only learns the current state

function clearPollTimer() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = 0;
  }
}

async function runPollOnce() {
`,
  ],
  [
    `
  const busy = state.app?.running || state.app?.jobs.some((j) => !["done", "error"].includes(j.status));
  pollTimer = setTimeout(poll, busy ? 1000 : 4000);
}`,
    `
}

function poll() {
  clearPollTimer();
  if (pollInFlight) {
    pollQueued = true;
    if (!pollQueuedPromise) {
      pollQueuedPromise = new Promise((resolve) => {
        pollQueuedResolve = resolve;
      });
    }
    return pollQueuedPromise;
  }
  const gen = pollGen;
  const run = (async () => {
    let currentGen = gen;
    try {
      await runPollOnce();
      while (pollQueued) {
        pollQueued = false;
        const resolveQueued = pollQueuedResolve;
        pollQueuedPromise = null;
        pollQueuedResolve = null;
        currentGen = pollGen;
        try {
          await runPollOnce();
        } finally {
          resolveQueued?.();
        }
      }
    } finally {
      pollInFlight = null;
      if (pollQueuedResolve) {
        const resolveQueued = pollQueuedResolve;
        pollQueuedPromise = null;
        pollQueuedResolve = null;
        pollQueued = false;
        resolveQueued();
      }
      clearPollTimer();
      if (!document.hidden && !pollQueued && currentGen === pollGen) {
        const busy = state.app?.running || state.app?.jobs?.some((j) => !["done", "error"].includes(j.status));
        pollTimer = setTimeout(poll, busy ? 1000 : 4000);
      }
    }
  })();
  pollInFlight = run;
  return run;
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    pollGen++;
    clearPollTimer();
  } else {
    poll();
  }
});`,
  ],
];
for (const [before, after] of pollPatches) {
  if (!app.includes(before)) throw new Error("app.js: polling loop changed; update tools/vendor-radar.ts");
  app = app.replace(before, () => after);
}
// Requests may finish out of order when a user changes filters or starts a second search.
const requestPatches: Array<[string, string]> = [
  [
    "async function loadFeed(more) {",
    `let feedRequest = 0;
async function loadFeed(more) {
  const request = ++feedRequest;`,
  ],
  [
    "  state.feedOffset += data.batches.length;",
    `  if (request !== feedRequest || feed !== $("#feed")) return;
  state.feedOffset += data.batches.length;`,
  ],
  [
    `async function doSearch(page) {
  const s = state.search;
  if (page === 0) {`,
    `let searchRequest = 0;
async function doSearch(page) {
  const request = ++searchRequest;
  const s = state.search;
  if (page === 0) {
    Object.assign(s, { page: 0, results: [], interpreted: "", notes: [], hasMore: false });`,
  ],
  [
    "    s.page = page;",
    `    if (request !== searchRequest) return;
    s.page = page;`,
  ],
  [
    "    s.results = [...(page ? s.results : []), ...r.papers.filter((p) => !seen.has(p.uid))];",
    `    for (const paper of r.papers) {
      if (seen.has(paper.uid)) continue;
      seen.add(paper.uid);
      s.results.push(paper);
    }`,
  ],
  [
    `  } catch (e) {
    if (state.route === "search") {`,
    `  } catch (e) {
    if (request !== searchRequest) return;
    if (state.route === "search") {`,
  ],
];
for (const [before, after] of requestPatches) {
  if (!app.includes(before)) throw new Error("app.js: feed or search hook changed; update tools/vendor-radar.ts");
  app = app.replace(before, () => after);
}
// MolAstria WCAG 2.2 keyboard & ARIA patches: icon hiding, native button chips, ARIA menu, and modal focus management.
const a11yAppPatches: Array<[string, string, string]> = [
  [
    'const I = (name) => `<svg class="i" viewBox="0 0 24 24">${ICONS[name] ?? ""}</svg>`;',
    'const uiLabel = (zh, en) => (document.documentElement.lang === "en" ? en : zh);\nconst I = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;',
    "I() SVG icon helper",
  ],
  [
    `function sourceChips(id, selected) {
  const chip = (s) =>
    \`<span class="chip src-chip\${selected.includes(s.id) ? " on" : ""}" data-src="\${s.id}" title="\${esc(s.field)}\${
      s.pdf === "browser" ? "（PDF 需在浏览器中下载）" : ""
    }">\${esc(s.name)}</span>\`;
  const rows = sourceGroups()
    .map(([g, label]) => [g, label, sources().filter((s) => (s.group ?? "multi") === g)])
    .filter(([, , list]) => list.length)
    .map(([g, label, list]) =>
      \`<div class="src-group"><button type="button" class="src-group-name" data-src-group="\${g}" title="全选或取消这一组">\${label}</button><div class="chips">\${
        list.map(chip).join("")
      }</div></div>\`
    );
  return \`<div class="src-groups" id="\${id}">\${rows.join("")}<div class="chips src-presets"><span class="chip ghost-chip" data-src-preset="default" title="arXiv、ChemRxiv、bioRxiv 等常用来源">常用</span><span class="chip ghost-chip" data-src-preset="all">全部</span><span class="chip ghost-chip" data-src-preset="none">清空</span></div></div>\`;
}

function chipClick(e) {
  const chip = e.target.closest("[data-src]");
  if (chip) {
    chip.classList.toggle("on");
    return true;
  }
  const group = e.target.closest("[data-src-group]");
  if (group) {
    const chips = $$("[data-src]", group.parentElement);
    const on = !chips.every((c) => c.classList.contains("on"));
    for (const c of chips) c.classList.toggle("on", on);
    return true;
  }
  const preset = e.target.closest("[data-src-preset]");
  if (!preset) return false;
  const p = preset.dataset.srcPreset;
  const want = p === "all" ? sources().map((s) => s.id) : p === "none" ? [] : defaultSources();
  for (const c of $$("[data-src]", preset.closest(".src-groups") ?? preset.parentElement)) c.classList.toggle("on", want.includes(c.dataset.src));
  return true;
}`,
    `function sourceChips(id, selected) {
  const chip = (s) => {
    const on = selected.includes(s.id);
    return \`<button type="button" class="chip src-chip\${on ? " on" : ""}" data-src="\${s.id}" aria-pressed="\${on}" title="\${esc(s.field)}\${
      s.pdf === "browser" ? "（PDF 需在浏览器中下载）" : ""
    }">\${esc(s.name)}</button>\`;
  };
  const rows = sourceGroups()
    .map(([g, label]) => [g, label, sources().filter((s) => (s.group ?? "multi") === g)])
    .filter(([, , list]) => list.length)
    .map(([g, label, list]) =>
      \`<div class="src-group"><button type="button" class="src-group-name" data-src-group="\${g}" title="全选或取消这一组">\${label}</button><div class="chips">\${
        list.map(chip).join("")
      }</div></div>\`
    );
  return \`<div class="src-groups" id="\${id}">\${rows.join("")}<div class="chips src-presets"><button type="button" class="chip ghost-chip" data-src-preset="default" title="arXiv、ChemRxiv、bioRxiv 等常用来源">常用</button><button type="button" class="chip ghost-chip" data-src-preset="all">全部</button><button type="button" class="chip ghost-chip" data-src-preset="none">清空</button></div></div>\`;
}

function chipClick(e) {
  const chip = e.target.closest("[data-src]");
  if (chip) {
    const on = chip.classList.toggle("on");
    chip.setAttribute?.("aria-pressed", String(on));
    return true;
  }
  const group = e.target.closest("[data-src-group]");
  if (group) {
    const chips = $$("[data-src]", group.parentElement);
    const on = !chips.every((c) => c.classList.contains("on"));
    for (const c of chips) {
      c.classList.toggle("on", on);
      c.setAttribute?.("aria-pressed", String(on));
    }
    return true;
  }
  const preset = e.target.closest("[data-src-preset]");
  if (!preset) return false;
  const p = preset.dataset.srcPreset;
  const want = p === "all" ? sources().map((s) => s.id) : p === "none" ? [] : defaultSources();
  for (const c of $$("[data-src]", preset.closest(".src-groups") ?? preset.parentElement)) {
    const on = want.includes(c.dataset.src);
    c.classList.toggle("on", on);
    c.setAttribute?.("aria-pressed", String(on));
  }
  return true;
}`,
    "sourceChips() and chipClick()",
  ],
  [
    `function openMenu(anchor, items) {
  closeMenu();
  const m = document.createElement("div");
  m.className = "menu";
  m.id = "popmenu";
  m.innerHTML = items.map((it, i) => \`<button data-i="\${i}">\${esc(it.label)}\${it.sub ? \`<small>\${esc(it.sub)}</small>\` : ""}</button>\`)
    .join("");
  m.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    e.stopPropagation();
    closeMenu();
    Promise.resolve(items[Number(b.dataset.i)].run()).catch(fail);
  });
  (anchor.closest(".menu-wrap") ?? anchor.parentElement).append(m);
  setTimeout(() => document.addEventListener("click", closeMenu, { once: true }), 0);
}
const closeMenu = () => $("#popmenu")?.remove();

function closeModal() {
  modal.hidden = true;
  modal.innerHTML = "";
}
modal.addEventListener("mousedown", (e) => e.target === modal && closeModal());
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeMenu();
    closeModal();
  }
});`,
    `const FOCUSABLE_SEL =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

function focusables(root) {
  return $$(FOCUSABLE_SEL, root).filter((el) => {
    if (el.hidden || el.closest?.("[hidden]")) return false;
    const det = el.closest?.("details");
    if (det && !det.open && !el.closest?.("summary")) return false;
    if (typeof el.getClientRects === "function" && el.getClientRects().length === 0) return false;
    return true;
  });
}

function focusMainFallback() {
  if (!main) return;
  if (!main.hasAttribute?.("tabindex")) main.setAttribute?.("tabindex", "-1");
  main.focus?.();
}

let menuTrigger = null;
let menuDocClick = null;

function openMenu(anchor, items) {
  const same = menuTrigger === anchor && !!$("#popmenu");
  closeMenu(false);
  if (same) return;
  const m = document.createElement("div");
  m.className = "menu";
  m.id = "popmenu";
  m.setAttribute?.("role", "menu");
  m.innerHTML = items.map((it, i) =>
    \`<button type="button" role="menuitem" data-i="\${i}">\${esc(it.label)}\${it.sub ? \`<small>\${esc(it.sub)}</small>\` : ""}</button>\`
  ).join("");
  m.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    e.stopPropagation();
    closeMenu(true);
    Promise.resolve(items[Number(b.dataset.i)].run()).catch(fail);
  });
  m.addEventListener("keydown", (e) => {
    const list = $$('[role="menuitem"]', m);
    if (!list.length) return;
    const idx = list.indexOf(document.activeElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      list[(idx + 1) % list.length]?.focus?.();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      list[(idx <= 0 ? list.length : idx) - 1]?.focus?.();
    } else if (e.key === "Home") {
      e.preventDefault();
      list[0]?.focus?.();
    } else if (e.key === "End") {
      e.preventDefault();
      list[list.length - 1]?.focus?.();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
    } else if (e.key === "Tab") {
      e.preventDefault();
      closeMenu(true);
    }
  });
  menuTrigger = anchor;
  anchor?.setAttribute?.("aria-expanded", "true");
  anchor?.setAttribute?.("aria-controls", "popmenu");
  (anchor.closest(".menu-wrap") ?? anchor.parentElement).append(m);
  $$('[role="menuitem"]', m)[0]?.focus?.();
  menuDocClick = (e) => {
    if (!m.contains?.(e.target)) closeMenu(false);
  };
  setTimeout(() => {
    if (menuDocClick) document.addEventListener("click", menuDocClick);
  }, 0);
}

function closeMenu(restoreFocus = false) {
  $("#popmenu")?.remove?.();
  if (menuDocClick) {
    document.removeEventListener("click", menuDocClick);
    menuDocClick = null;
  }
  const trigger = menuTrigger;
  menuTrigger = null;
  if (trigger) {
    trigger.setAttribute?.("aria-expanded", "false");
    trigger.removeAttribute?.("aria-controls");
    if (restoreFocus && trigger.isConnected !== false && typeof trigger.focus === "function") {
      trigger.focus();
    }
  }
}

let modalReturnFocus = null;

function closeModal(restoreFocus = true) {
  const wasOpen = !modal.hidden;
  modal.hidden = true;
  modal.innerHTML = "";
  const prev = modalReturnFocus;
  modalReturnFocus = null;
  if (!wasOpen || !restoreFocus) return;
  if (prev && prev.isConnected !== false && typeof prev.focus === "function" && prev !== document.body) {
    prev.focus();
  } else {
    focusMainFallback();
  }
}
modal.addEventListener("mousedown", (e) => e.target === modal && closeModal());
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if ($("#popmenu")) {
      e.preventDefault();
      closeMenu(true);
      return;
    }
    if (!modal.hidden) {
      e.preventDefault();
      closeModal(true);
    }
    return;
  }
  if (e.key === "Tab" && !modal.hidden) {
    const list = focusables(modal);
    if (!list.length) {
      e.preventDefault();
      return;
    }
    const first = list[0];
    const last = list[list.length - 1];
    const cur = document.activeElement;
    if (e.shiftKey) {
      if (cur === first || !modal.contains?.(cur)) {
        e.preventDefault();
        last.focus?.();
      }
    } else if (cur === last || !modal.contains?.(cur)) {
      e.preventDefault();
      first.focus?.();
    }
  }
});`,
    "openMenu() and closeModal() overlays",
  ],
  [
    `function renderTopicFilter() {
  const el = $("#topic-filter");
  const topics = state.app?.topics ?? [];
  if (!el || topics.length < 2) return el && (el.innerHTML = "");
  el.innerHTML = [[0, "全部主题"], ...topics.map((t) => [t.id, t.name])]
    .map(([id, name]) => \`<span class="chip\${state.feedTopic === id ? " on" : ""}" data-act="filter" data-id="\${id}">\${esc(name)}</span>\`)
    .join("");
}`,
    `function renderTopicFilter() {
  const el = $("#topic-filter");
  const topics = state.app?.topics ?? [];
  if (!el || topics.length < 2) return el && (el.innerHTML = "");
  el.innerHTML = [[0, "全部主题"], ...topics.map((t) => [t.id, t.name])]
    .map(([id, name]) => {
      const on = state.feedTopic === id;
      return \`<button type="button" class="chip\${on ? " on" : ""}" data-act="filter" data-id="\${id}" aria-pressed="\${on}">\${esc(name)}</button>\`;
    })
    .join("");
}`,
    "renderTopicFilter() chips",
  ],
  [
    '`${I("download")}导出本批PDF</button><button class="btn small" data-act="batch-menu" data-run="${run.id}">${I("chev")}</button></div>` +',
    '`${I("download")}导出本批PDF</button><button type="button" class="btn small" data-act="batch-menu" data-run="${run.id}" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(uiLabel("更多批次操作", "More batch actions"))}">${I("chev")}</button></div>` +',
    "batchHtml() batch-menu button",
  ],
  [
    `    filter: (el) => {
      state.feedTopic = Number(el.dataset.id);
      renderTopicFilter();
      return loadFeed(false);
    },`,
    `    filter: (el) => {
      state.feedTopic = Number(el.dataset.id);
      renderTopicFilter();
      $(\`#topic-filter [data-act="filter"][data-id="\${state.feedTopic}"]\`)?.focus?.();
      return loadFeed(false);
    },`,
    "renderFeed() filter handler",
  ],
  [
    `    "del-topic": async (el) => {
      const t = byId(el);
      if (!confirm(\`删除主题「\${t.name}」？已推荐的文章会保留。\`)) return;
      await api(\`/api/topics/\${t.id}\`, { method: "DELETE" });
      toast("已删除");
      poll();
      renderTopics();
    },`,
    `    "del-topic": async (el) => {
      const t = byId(el);
      if (!confirm(\`删除主题「\${t.name}」？已推荐的文章会保留。\`)) return;
      await api(\`/api/topics/\${t.id}\`, { method: "DELETE" });
      toast("已删除");
      poll();
      await renderTopics();
      focusMainFallback();
    },`,
    "renderTopics() del-topic handler",
  ],
  [
    `function openTopicEditor(t = null, preset = null, previewNow = false) {
  const v = t ?? preset ?? { name: "", query: "", sources: defaultSources(), arxivCats: [], enabled: true };
  const known = new Set([...ARXIV_CATS.map(([c]) => c), ...ARXIV_NAME.keys()]);
  const catChip = ([c, n]) => \`<span class="chip\${v.arxivCats.includes(c) ? " on" : ""}" data-cat="\${c}" title="\${c}">\${n}</span>\`;
  const allPicked = v.arxivCats.filter((c) => ARXIV_NAME.has(c) && !ARXIV_CATS.some(([x]) => x === c)).length;
  modal.innerHTML = \`<div class="dialog"><header><h2>\${t ? "编辑主题" : "新建兴趣主题"}</h2>
    <button class="btn ghost x" data-m="close">\${I("x")}</button></header>`,
    `function openTopicEditor(t = null, preset = null, previewNow = false) {
  if (modal.hidden) modalReturnFocus = document.activeElement ?? null;
  const v = t ?? preset ?? { name: "", query: "", sources: defaultSources(), arxivCats: [], enabled: true };
  const known = new Set([...ARXIV_CATS.map(([c]) => c), ...ARXIV_NAME.keys()]);
  const catChip = ([c, n]) => {
    const on = v.arxivCats.includes(c);
    return \`<button type="button" class="chip\${on ? " on" : ""}" data-cat="\${c}" aria-pressed="\${on}" title="\${c}">\${n}</button>\`;
  };
  const allPicked = v.arxivCats.filter((c) => ARXIV_NAME.has(c) && !ARXIV_CATS.some(([x]) => x === c)).length;
  modal.innerHTML = \`<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="modal-title"><header><h2 id="modal-title">\${t ? "编辑主题" : "新建兴趣主题"}</h2>
    <button type="button" class="btn ghost x" data-m="close" aria-label="\${esc(uiLabel("关闭", "Close"))}">\${I("x")}</button></header>`,
    "openTopicEditor() dialog header and catChip",
  ],
  [
    `    const chip = e.target.closest("[data-cat]");
    if (chip) {
      // a category can show twice (common row and the full list): keep both in step
      const on = !chip.classList.contains("on");
      for (const c of $$(\`[data-cat="\${chip.dataset.cat}"]\`, modal)) c.classList.toggle("on", on);
      return;
    }
    const b = e.target.closest("[data-m]");
    if (!b) return;
    if (b.dataset.m === "close") return closeModal();
    if (b.dataset.m === "preview") return preview();
    try {
      const body = collect();
      if (t) await api(\`/api/topics/\${t.id}\`, { method: "PUT", body });
      else await api("/api/topics", { method: "POST", body });
      closeModal();
      toast(t ? "已保存" : "已保存，几秒后按新主题推荐…");
      await poll();
      if (state.route === "topics") renderTopics();
      if (state.route === "feed") loadFeed(false);
    } catch (err) {
      fail(err);
    }
  };
  if (previewNow) preview();
  else $("#tn").focus();
}`,
    `    const chip = e.target.closest("[data-cat]");
    if (chip) {
      // a category can show twice (common row and the full list): keep both in step
      const on = !chip.classList.contains("on");
      for (const c of $$(\`[data-cat="\${chip.dataset.cat}"]\`, modal)) {
        c.classList.toggle("on", on);
        c.setAttribute?.("aria-pressed", String(on));
      }
      return;
    }
    const b = e.target.closest("[data-m]");
    if (!b) return;
    if (b.dataset.m === "close") return closeModal();
    if (b.dataset.m === "preview") return preview();
    try {
      const body = collect();
      if (t) await api(\`/api/topics/\${t.id}\`, { method: "PUT", body });
      else await api("/api/topics", { method: "POST", body });
      closeModal();
      toast(t ? "已保存" : "已保存，几秒后按新主题推荐…");
      await poll();
      if (state.route === "topics") {
        await renderTopics();
        if (!document.activeElement || document.activeElement === document.body || document.activeElement.isConnected === false) {
          focusMainFallback();
        }
      }
      if (state.route === "feed") loadFeed(false);
    } catch (err) {
      fail(err);
    }
  };
  if (previewNow) {
    preview();
    ($('[data-m="close"]', modal) ?? $("#tn"))?.focus?.();
  } else {
    $("#tn")?.focus?.();
  }
}`,
    "openTopicEditor() catChip aria-pressed, save fallback, and previewNow focus",
  ],
  [
    `  closeMenu();
  closeModal();`,
    `  closeMenu(false);
  closeModal(false);`,
    "go() overlay cleanup",
  ],
  [
    `    <div class="abstract collapsed" lang="en" data-act="expand">\${p.abstractHtml || "<p>（没有摘要）</p>"}</div>
    <div class="actions">
      <button class="btn ghost" data-act="toggle">\${I("chev")}<span>展开摘要</span></button>`,
    `    <div class="abstract collapsed" id="\${titleId}-abs" lang="en" data-act="expand">\${p.abstractHtml || "<p>（没有摘要）</p>"}</div>
    <div class="actions">
      <button type="button" class="btn ghost" data-act="toggle" aria-expanded="false" aria-controls="\${titleId}-abs">\${I("chev")}<span>展开摘要</span></button>`,
    "card() abstract and toggle button",
  ],
  [
    `      \${p.hasPdf ? \`<button class="btn ghost" data-act="local" title="用本机的 PDF 阅读器打开已下载的文件">\${I("folder")}本地PDF</button>\` : ""}
      <button class="btn ghost\${p.starred ? " on" : ""}" data-act="star">\${I("star")}\${p.starred ? "已收藏" : "收藏"}</button>
      <span class="sep"></span>
      <button class="btn ghost\${p.rating > 0 ? " on" : ""}" data-act="like" title="相关：以后多推荐类似的">\${I("up")}相关</button>
      <button class="btn ghost\${p.rating < 0 ? " on bad" : ""}" data-act="dislike" title="不相关：以后少推荐类似的">\${I("down")}不相关</button>`,
    `      \${p.hasPdf ? \`<button type="button" class="btn ghost" data-act="local" title="用本机的 PDF 阅读器打开已下载的文件">\${I("folder")}本地PDF</button>\` : ""}
      <button type="button" class="btn ghost\${p.starred ? " on" : ""}" data-act="star" aria-pressed="\${Boolean(p.starred)}">\${I("star")}\${p.starred ? "已收藏" : "收藏"}</button>
      <span class="sep"></span>
      <button type="button" class="btn ghost\${p.rating > 0 ? " on" : ""}" data-act="like" aria-pressed="\${p.rating > 0}" title="相关：以后多推荐类似的">\${I("up")}相关</button>
      <button type="button" class="btn ghost\${p.rating < 0 ? " on bad" : ""}" data-act="dislike" aria-pressed="\${p.rating < 0}" title="不相关：以后少推荐类似的">\${I("down")}不相关</button>`,
    "card() star/like/dislike toggle buttons",
  ],
  [
    `function rerender(p) {
  const art = $(\`.paper[data-uid="\${CSS.escape(p.uid)}"]\`);
  if (!art) return;
  const open = !$(".abstract", art).classList.contains("collapsed");
  art.outerHTML = card(p);
  if (open) setExpanded($(\`.paper[data-uid="\${CSS.escape(p.uid)}"]\`), true);
}

function setExpanded(art, open) {
  $(".abstract", art).classList.toggle("collapsed", !open);
  $('[data-act="toggle"] span', art).textContent = open ? "收起摘要" : "展开摘要";
}`,
    `function rerender(p) {
  const uidSel = \`.paper[data-uid="\${CSS.escape(p.uid)}"]\`;
  const art = $(uidSel);
  if (!art) return;
  const open = !$(".abstract", art)?.classList.contains("collapsed");
  const active = document.activeElement;
  const hadFocus = Boolean(active && art.contains?.(active));
  const actEl = hadFocus ? (active.closest?.("[data-act]") ?? active) : null;
  const act = actEl?.dataset?.act ?? actEl?.getAttribute?.("data-act") ?? "";
  const focusSel = act ? \`\${uidSel} [data-act="\${CSS.escape(act)}"]\` : null;
  const replace = () => {
    art.outerHTML = card(p);
    const nextArt = $(uidSel);
    if (open && nextArt) setExpanded(nextArt, true);
    return nextArt;
  };
  if (!hadFocus) {
    replace();
    return;
  }
  const host = art.parentElement;
  if (typeof window.MolAstriaWidgets?.preserveFocus === "function" && host) {
    window.MolAstriaWidgets.preserveFocus(host, replace, {
      selector: focusSel || undefined,
      fallback: [() => $(\`\${uidSel} [data-act="toggle"]\`, host), () => main],
    });
    return;
  }
  const nextArt = replace();
  const target = (act && nextArt && $(\`[data-act="\${CSS.escape(act)}"]\`, nextArt)) ??
    (nextArt && $('[data-act="toggle"]', nextArt));
  if (target && typeof target.focus === "function") target.focus();
  else focusMainFallback();
}

function setExpanded(art, open) {
  if (!art) return;
  const expanded = Boolean(open);
  $(".abstract", art)?.classList.toggle("collapsed", !expanded);
  const btn = $('[data-act="toggle"]', art);
  btn?.setAttribute?.("aria-expanded", String(expanded));
  const label = (btn && $("span", btn)) ?? $('[data-act="toggle"] span', art);
  if (label) label.textContent = expanded ? "收起摘要" : "展开摘要";
}`,
    "rerender() focus preservation and setExpanded() aria-expanded",
  ],
];
for (const [before, after, label] of a11yAppPatches) {
  if (!app.includes(before)) throw new Error(`app.js: expected ${label} changed; update tools/vendor-radar.ts`);
  app = app.replace(before, () => after);
}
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
    app = app.replace(before, () => after);
  }
}
for (const unsafe of ['href="${esc(p.url)}"', 'href="${esc(p.pdfUrl)}"', 'href="${esc(l.url)}"', 'href="${esc(a.links.download)}"', 'href="${esc(a.links.repo)}"', 'href="${esc(href)}"', 'href="${esc(j.output)}"']) {
  if (app.includes(unsafe)) throw new Error(`app.js: unguarded anchor sink (${unsafe}); update tools/vendor-radar.ts`);
}
// MolAstria WCAG 2.2 form labeling and radio group patches (card, renderSearch, topicCard, renderSettings).
const formA11yPatches: Array<[string, string, string]> = [
  [
    "function card(p) {",
    "let cardSequence = 0;\nfunction card(p) {",
    "card() instance counter",
  ],
  [
    '  return `<article class="${cls}" data-uid="${esc(p.uid)}">\n  <div class="pick"><input type="checkbox" data-act="select" ${sel ? "checked" : ""} title="选中后可批量导出 PDF"></div>',
    '  const titleId = "pt-" + ++cardSequence;\n  return `<article class="${cls}" data-uid="${esc(p.uid)}">\n  <div class="pick"><span id="${titleId}-sel" class="sr-only">选择论文</span><input type="checkbox" data-act="select" ${sel ? "checked" : ""} aria-labelledby="${titleId}-sel ${titleId}" title="选中后可批量导出 PDF"></div>',
    "card() paper selection checkbox",
  ],
  [
    '<h3 class="title" lang="en">',
    '<h3 class="title" id="${titleId}" lang="en">',
    "card() paper title heading",
  ],
  [
    '<div class="row"><input type="text" id="sq" placeholder=\'例如："C-H activation" photoredox -review\' value="${esc(s.q)}">',
    '<div class="row"><label for="sq" class="sr-only">搜索关键词</label><input type="text" id="sq" placeholder=\'例如："C-H activation" photoredox -review\' value="${esc(s.q)}">',
    "renderSearch() #sq input",
  ],
  [
    '        <span>时间 <select id="sdays">${\n    [["7", "最近 7 天"], ["30", "最近 30 天"], ["90", "最近 3 个月"], ["365", "最近 1 年"], ["0", "不限"]]\n      .map(([v, l]) => opt(v, l, s.days)).join("")\n  }</select></span>\n        <span>范围 <select id="sfield">${opt("all", "标题 + 摘要", s.field)}${opt("ti", "仅标题", s.field)}${opt("au", "作者", s.field)}</select></span>\n        <span>排序 <select id="ssort">${opt("date", "最新优先", s.sort)}${opt("relevance", "相关度优先", s.sort)}</select></span>',
    '        <label>时间 <select id="sdays">${\n    [["7", "最近 7 天"], ["30", "最近 30 天"], ["90", "最近 3 个月"], ["365", "最近 1 年"], ["0", "不限"]]\n      .map(([v, l]) => opt(v, l, s.days)).join("")\n  }</select></label>\n        <label>范围 <select id="sfield">${opt("all", "标题 + 摘要", s.field)}${opt("ti", "仅标题", s.field)}${opt("au", "作者", s.field)}</select></label>\n        <label>排序 <select id="ssort">${opt("date", "最新优先", s.sort)}${opt("relevance", "相关度优先", s.sort)}</select></label>',
    "renderSearch() filter select wrappers",
  ],
  [
    '<input type="checkbox" data-change="topic-enable" data-id="${t.id}" ${t.enabled ? "checked" : ""}><span></span></label></h3>',
    '<input type="checkbox" data-change="topic-enable" data-id="${t.id}" aria-label="启用主题：${esc(t.name)}" ${t.enabled ? "checked" : ""}><span></span></label></h3>',
    "topicCard() enable switch",
  ],
  [
    '  const sel = (id, opts, cur) =>\n    `<select id="${id}">${opts.map(([v, l]) => `<option value="${v}" ${cur === v ? "selected" : ""}>${l}</option>`).join("")}</select>`;\n  const sw = (id, on, extra = "") => `<label class="switch"><input type="checkbox" id="${id}" ${on ? "checked" : ""} ${extra}><span></span></label>`;\n  const field = (title, help, ctl) =>\n    `<div class="field"><div><b>${title}</b>${help ? `<small>${help}</small>` : ""}</div><div class="ctl">${ctl}</div></div>`;',
    '  const sel = (id, opts, cur, label = "") =>\n    `<select id="${id}"${label ? ` aria-label="${esc(label)}"` : ""}>${opts.map(([v, l]) => `<option value="${v}" ${cur === v ? "selected" : ""}>${l}</option>`).join("")}</select>`;\n  const sw = (id, on, label = "", extra = "") =>\n    `<label class="switch"><input type="checkbox" id="${id}" ${on ? "checked" : ""}${label ? ` aria-label="${esc(label)}"` : ""}${extra ? ` ${extra}` : ""}><span></span></label>`;\n  const field = (title, help, ctl, forId = "") => {\n    const helpId = forId && help ? `${forId}-help` : "";\n    const head = forId ? `<label for="${forId}">${title}</label>` : `<b>${title}</b>`;\n    const body = helpId ? ctl.replace(`id="${forId}"`, `id="${forId}" aria-describedby="${helpId}"`) : ctl;\n    return `<div class="field"><div>${head}${help ? `<small${helpId ? ` id="${helpId}"` : ""}>${help}</small>` : ""}</div><div class="ctl">${body}</div></div>`;\n  };',
    "renderSettings() sel/sw/field helpers",
  ],
  [
    '      sw("s-brief", s.briefEnabled !== false),\n    )',
    '      sw("s-brief", s.briefEnabled !== false, "每天生成一份"),\n      "s-brief",\n    )',
    "renderSettings() #s-brief field",
  ],
  [
    '      `<input type="time" id="s-brieftime" value="${esc(s.briefTime || "08:40")}">` +\n        `<button class="btn small" data-act="brief-now">${I("file")}现在生成一份</button>`,\n    )',
    '      `<input type="time" id="s-brieftime" value="${esc(s.briefTime || "08:40")}">` +\n        `<button class="btn small" data-act="brief-now">${I("file")}现在生成一份</button>`,\n      "s-brieftime",\n    )',
    "renderSettings() #s-brieftime field",
  ],
  [
    '      `<input type="text" id="s-export" class="path" value="${esc(s.exportDir)}"><button class="btn small" data-act="pick" data-target="s-export">选择…</button>\n       <button class="btn small ghost" data-act="open-dir">打开</button>`,\n    )',
    '      `<input type="text" id="s-export" class="path" value="${esc(s.exportDir)}"><button class="btn small" data-act="pick" data-target="s-export">选择…</button>\n       <button class="btn small ghost" data-act="open-dir">打开</button>`,\n      "s-export",\n    )',
    "renderSettings() #s-export field",
  ],
  [
    '      sel("s-auto", [["off", "不自动导出"], ["merged", "合并为一个PDF（含目录）"], ["separate", "逐篇PDF（文件夹）"], ["digest", "摘要清单PDF"]], s.autoExport),\n    )',
    '      sel("s-auto", [["off", "不自动导出"], ["merged", "合并为一个PDF（含目录）"], ["separate", "逐篇PDF（文件夹）"], ["digest", "摘要清单PDF"]], s.autoExport),\n      "s-auto",\n    )',
    "renderSettings() #s-auto field",
  ],
  [
    '      `<input type="text" id="s-dl" class="path" value="${esc(s.downloadsDir)}"><button class="btn small" data-act="pick" data-target="s-dl">选择…</button>`,\n    )',
    '      `<input type="text" id="s-dl" class="path" value="${esc(s.downloadsDir)}"><button class="btn small" data-act="pick" data-target="s-dl">选择…</button>`,\n      "s-dl",\n    )',
    "renderSettings() #s-dl field",
  ],
  [
    '    ${field("桌面通知", "自动推荐出新文章时弹出 Windows 通知", `${sw("s-notify", s.notify)}<button class="btn small" data-act="notify-test">${I("bell")}发送测试通知</button>`)}',
    '    ${field("桌面通知", "自动推荐出新文章时弹出 Windows 通知", `${sw("s-notify", s.notify, "桌面通知")}<button class="btn small" data-act="notify-test">${I("bell")}发送测试通知</button>`, "s-notify")}',
    "renderSettings() desktop #s-notify field",
  ],
  [
    '      sw("s-autostart", s.autostart, a.compiled ? "" : "disabled"),\n    )',
    '      sw("s-autostart", s.autostart, "开机自动启动", a.compiled ? "" : "disabled"),\n      "s-autostart",\n    )',
    "renderSettings() #s-autostart field",
  ],
  [
    '      sel("s-browser", [["edge", "Edge 应用窗口"], ["chrome", "Chrome 应用窗口"], ["default", "默认浏览器标签页"]], s.uiBrowser),\n    )',
    '      sel("s-browser", [["edge", "Edge 应用窗口"], ["chrome", "Chrome 应用窗口"], ["default", "默认浏览器标签页"]], s.uiBrowser),\n      "s-browser",\n    )',
    "renderSettings() #s-browser field",
  ],
  [
    '      `${sw("s-notify", s.notify)}<button class="btn small" data-act="notify-test">${I("bell")}测试通知</button>`,\n    )',
    '      `${sw("s-notify", s.notify, "浏览器通知")}<button class="btn small" data-act="notify-test">${I("bell")}测试通知</button>`,\n      "s-notify",\n    )',
    "renderSettings() web #s-notify field",
  ],
  [
    '      sw("s-enabled", s.scheduleEnabled),\n    )',
    '      sw("s-enabled", s.scheduleEnabled, "自动推荐"),\n      "s-enabled",\n    )',
    "renderSettings() #s-enabled field",
  ],
  [
    '      `<label class="check"><input type="radio" name="s-mode" value="interval" ${s.scheduleMode === "interval" ? "checked" : ""}>每隔</label>\n       <input type="number" id="s-every" min="1" max="999" value="${s.intervalValue}">\n       ${sel("s-unit", [["minutes", "分钟"], ["hours", "小时"], ["days", "天"]], s.intervalUnit)}\n       <span style="width:18px"></span>\n       <label class="check"><input type="radio" name="s-mode" value="daily" ${s.scheduleMode === "daily" ? "checked" : ""}>每天</label>\n       <input type="time" id="s-daily" value="${s.dailyTime}">`,',
    '      `<fieldset class="ctl-group"><legend class="sr-only">推荐频率</legend>\n       <label class="check"><input type="radio" name="s-mode" value="interval" ${s.scheduleMode === "interval" ? "checked" : ""}>每隔</label>\n       <input type="number" id="s-every" min="1" max="999" value="${s.intervalValue}" aria-label="间隔数值">\n       ${sel("s-unit", [["minutes", "分钟"], ["hours", "小时"], ["days", "天"]], s.intervalUnit, "间隔单位")}\n       <span style="width:18px"></span>\n       <label class="check"><input type="radio" name="s-mode" value="daily" ${s.scheduleMode === "daily" ? "checked" : ""}>每天</label>\n       <input type="time" id="s-daily" value="${s.dailyTime}" aria-label="每天推荐时间"></fieldset>`,',
    "renderSettings() s-mode radio group and schedule controls",
  ],
  [
    '        <input type="text" id="tcat-extra" placeholder="其他分类代码，逗号分隔，如 cond-mat.supr-con" value="${',
    '        <label for="tcat-extra">${esc(uiLabel("其他 arXiv 分类代码", "Other arXiv category codes"))}</label>\n        <input type="text" id="tcat-extra" placeholder="其他分类代码，逗号分隔，如 cond-mat.supr-con" value="${',
    "openTopicEditor() #tcat-extra input",
  ],
  [
    '    ${field("每次最多推荐", "", `<input type="number" id="s-max" min="1" max="200" value="${s.maxPerRun}"> 篇`)}\n    ${field("回看天数", "每次检查最近几天发布的文章；推荐过的不会重复出现", `<input type="number" id="s-look" min="1" max="30" value="${s.lookbackDays}"> 天`)}\n    ${field("相关度门槛", "0–100；低于这个分数的文章不推荐", `<input type="number" id="s-min" min="0" max="100" value="${s.minScore}">`)}',
    '    ${field("每次最多推荐", "", `<input type="number" id="s-max" min="1" max="200" value="${s.maxPerRun}"> 篇`, "s-max")}\n    ${field("回看天数", "每次检查最近几天发布的文章；推荐过的不会重复出现", `<input type="number" id="s-look" min="1" max="30" value="${s.lookbackDays}"> 天`, "s-look")}\n    ${field("相关度门槛", "0–100；低于这个分数的文章不推荐", `<input type="number" id="s-min" min="0" max="100" value="${s.minScore}">`, "s-min")}',
    "renderSettings() #s-max, #s-look, #s-min fields",
  ],
];
for (const [before, after, label] of formA11yPatches) {
  if (!app.includes(before)) throw new Error(`app.js: expected ${label} hook changed; update tools/vendor-radar.ts`);
  app = app.replace(before, () => after);
}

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

// The radar's own page, minus its standalone SEO head and the crawler text inside <main>.
const html = (await Deno.readTextFile(`${site}index.html`)).replace(/\r\n/g, "\n");
let body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1].replace(/<main id="main">[\s\S]*?<\/main>/, '<main id="main" tabindex="-1"></main>');
if (!body?.includes('id="nav"')) throw new Error("index.html: unexpected layout; update tools/vendor-radar.ts");
body = body.replace('<nav id="nav">', '<nav id="nav" aria-label="视图导航">');
const JOBS_ORIG = '<div id="jobs" class="jobs"></div>';
if (!body.includes(JOBS_ORIG)) throw new Error("index.html: expected #jobs container changed; update tools/vendor-radar.ts");
body = body.replace(JOBS_ORIG, '<div id="jobs" class="jobs" aria-live="polite"></div>');
const version = /"softwareVersion":"([^"]+)"/.exec(html)?.[1] ?? "";
// Only update the shipped assets once all upstream patches and URL guards have passed.
await Deno.mkdir(`${out}assets`, { recursive: true });
await Deno.writeTextFile(`${out}style.css`, `/* Copied from PreprintRadar by tools/vendor-radar.ts; dark rules also follow MolAstria's data-theme. */\n${css}`);
await Deno.writeTextFile(`${out}app.js`, app);
await Deno.writeTextFile(`${out}radar-web.js`, web);
for (const f of ["icon.svg", "assets/icon.png"]) await Deno.copyFile(`${site}${f}`, `${out}${f}`);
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
  <script src="../../shared-widgets.js" defer data-skip-link></script>
  <link rel="icon" href="assets/icon.png">
  <link rel="stylesheet" href="style.css">
</head>
<body>${body}</body>
</html>
`);
console.log(`radar ${version} → public/radar/app/ (${autoRules} dark-mode blocks made themeable)`);
