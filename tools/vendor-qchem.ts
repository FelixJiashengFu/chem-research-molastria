// Copies 量子化学计算 QChem Web (a separate repository, one self-contained HTML file) into public/qchem/app/,
// where public/qchem/index.html shows it under the MolAstria header. Build it first, then run this:
//   cd ../qchem-web && python3 tools/build.py
//   deno run --allow-read --allow-write --allow-run=git tools/vendor-qchem.ts [path/to/qchem-web]
//   node tools/vendor-qchem.ts --in-place
// QChem Web carries its own Chinese/English dictionary (MolAstria's i18n.js is not loaded in the frame);
// qchem/index.html passes ?embed=1&lang=… so the frame follows the site's language and hides its own switch.
// It has a single dark theme and ignores MolAstria's light/dark switch (docs/DECISIONS.md, 2026-11-03).
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
const inPlace = args.includes("--in-place");
const src = inPlace ? `${repo}public/qchem/app/` : `${args[0] ?? `${repo}../qchem-web`}/`;
const out = `${repo}public/qchem/app/`;
mkdirSync(out, { recursive: true });

let html = readFileSync(`${src}index.html`, "utf8");
if (!/^<!doctype html>\s*<html[^>]*>\s*<head>/i.test(html) || !html.includes("window.QCHEM_I18N_EN")) {
  throw new Error("index.html: unexpected layout or no built-in dictionary; rebuild qchem-web or update tools/vendor-qchem.ts");
}

function patchOnce(source: string, from: string, to: string, label: string): string {
  if (source.includes(to)) return source;
  if (!source.includes(from)) {
    throw new Error(`qchem/index.html: expected block for ${label} changed; update tools/vendor-qchem.ts`);
  }
  return source.replace(from, () => to);
}

function patchAny(source: string, froms: string[], to: string, label: string): string {
  if (source.includes(to)) return source;
  for (const from of froms) {
    if (source.includes(from)) return source.replace(from, () => to);
  }
  throw new Error(`qchem/index.html: expected block for ${label} changed; update tools/vendor-qchem.ts`);
}

let version = "";
if (!inPlace) {
  try {
    version = execFileSync("git", ["-C", src, "rev-parse", "--short", "HEAD"], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch { /* not a checkout */ }
  // The note and noindex go inside <head>: anything before the doctype would put the page in quirks mode.
  if (!html.includes('name="robots"')) {
    html = html.replace(/<head>/i, `<head>
<!-- 量子化学计算 QChem Web${version ? ` ${version}` : ""} (https://github.com/FelixJiashengFu/qchem-web), copied by tools/vendor-qchem.ts; do not edit here -->
<meta name="robots" content="noindex">`);
  }
} else {
  const m = /QChem Web\s+([0-9a-f]{7,})/i.exec(html);
  version = m ? m[1] : "";
}

// Benchmark errors appear in both text and quoted attributes.
html = patchOnce(html, "const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));", "const esc = s => String(s).replace(/[&<>\"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', \"'\": '&#39;' }[c]));", "attribute escaping");

// 0. Load shared MolAstriaWidgets motion controller (gracefully falls back inline if unavailable offline).
html = patchOnce(
  html,
  '<meta name="claude:viewport-fit-sides" content="cover">',
  '<script src="../../shared-widgets.js"></script>\n<meta name="claude:viewport-fit-sides" content="cover">',
  "shared-widgets.js script",
);

// 1. Add English translations for newly added accessibility labels/buttons in QCHEM_I18N_EN.
const EXTRA_I18N = `"左转": "Rotate left", "右转": "Rotate right", "上仰": "Tilt up", "下俯": "Tilt down", "重置视角": "Reset view", "3D 分子视图（方向键旋转，R 重置）": "3D molecular view (arrow keys rotate, R resets)", "简正模式 3D 视图（方向键旋转，R 重置）": "Normal mode 3D view (arrow keys rotate, R resets)", "硅纳米团簇 3D 视图（方向键旋转，R 重置）": "Silicon nanocluster 3D view (arrow keys rotate, R resets)", "视角控制": "View rotation controls", `;
if (!html.includes('"重置视角": "Reset view"')) {
  html = patchOnce(html, "window.QCHEM_I18N_EN = {", `window.QCHEM_I18N_EN = {${EXTRA_I18N}`, "QCHEM_I18N_EN additions");
}
const MOTION_I18N = `"暂停动画": "Pause animation", "继续动画": "Play animation", "动画已暂停": "Animation paused", "动画已继续": "Animation playing", `;
if (!html.includes('"暂停动画": "Pause animation"')) {
  html = patchOnce(html, "window.QCHEM_I18N_EN = {", `window.QCHEM_I18N_EN = {${MOTION_I18N}`, "QCHEM_I18N_EN motion additions");
}
const FORM_LABEL_I18N = `"键长扫描范围（Å）": "Bond-length scan range (Å)", "核直径滑块（nm）": "Core diameter slider (nm)", "核直径数值（nm）": "Core diameter value (nm)", "第一层壳材料": "Inner shell material", "第一层壳厚度（nm）": "Inner shell thickness (nm)", "第二层壳材料": "Outer shell material", "第二层壳厚度（nm）": "Outer shell thickness (nm)", `;
if (!html.includes('"键长扫描范围（Å）": "Bond-length scan range (Å)"')) {
  html = patchOnce(html, "window.QCHEM_I18N_EN = {", `window.QCHEM_I18N_EN = {${FORM_LABEL_I18N}`, "QCHEM_I18N_EN form label additions");
}
const CANVAS_LABEL_I18N = `"电子相关能对比图": "Electron correlation energy comparison chart", "激发态吸收光谱": "Excited-state absorption spectrum", "几何优化收敛曲线": "Geometry optimisation convergence curve", "红外光谱图": "Infrared spectrum", "轨道与电子密度切面图": "Orbital and electron density slice plot", "切面图色标": "Slice plot colour bar", "分子轨道能级图": "Molecular orbital energy level diagram", "SCF 收敛曲线": "SCF convergence curve", "VQE 收敛曲线": "VQE convergence curve", "量子相位估计概率分布图": "Quantum phase estimation probability distribution", "双原子分子势能曲线图": "Diatomic potential energy curve", "相对 FCI 的能量误差曲线": "Energy error relative to FCI", "量子点能带排列与 1S 包络函数图": "Quantum dot band alignment and 1S envelope functions", "第一激子能随核直径变化曲线": "First exciton energy versus core diameter curve", "吸收峰波长与核直径经验曲线": "Empirical curve of absorption peak wavelength versus core diameter", "石墨烯量子点结构与轨道波函数图": "Graphene quantum dot structure and orbital wavefunction", "石墨烯量子点能级图": "Graphene quantum dot energy level diagram", "石墨烯量子点能隙随尺寸变化曲线": "Graphene quantum dot energy gap versus size curve", `;
if (!html.includes('"电子相关能对比图": "Electron correlation energy comparison chart"')) {
  html = patchOnce(html, "window.QCHEM_I18N_EN = {", `window.QCHEM_I18N_EN = {${CANVAS_LABEL_I18N}`, "QCHEM_I18N_EN canvas label additions");
}
const TABS_UPSTREAM = '<nav class="tabs" id="tabs"><button data-v="es" class="on">电子结构</button><button data-v="q">量子计算</button><button data-v="qd">量子点</button><button data-v="bench">对拍与说明</button></nav>';
const TABS_LABELED = '<nav class="tabs" id="tabs" aria-label="计算模块"><button data-v="es" class="on">电子结构</button><button data-v="q">量子计算</button><button data-v="qd">量子点</button><button data-v="bench">对拍与说明</button></nav>';
const TABS_ROLE_UNLABELED = '<nav class="tabs" id="tabs" role="tablist"><button type="button" id="tab-es" role="tab" aria-controls="view-es" aria-selected="true" tabindex="0" data-v="es" class="on">电子结构</button><button type="button" id="tab-q" role="tab" aria-controls="view-q" aria-selected="false" tabindex="-1" data-v="q">量子计算</button><button type="button" id="tab-qd" role="tab" aria-controls="view-qd" aria-selected="false" tabindex="-1" data-v="qd">量子点</button><button type="button" id="tab-bench" role="tab" aria-controls="view-bench" aria-selected="false" tabindex="-1" data-v="bench">对拍与说明</button></nav>';
const TABS_PATCHED = '<nav class="tabs" id="tabs" aria-label="计算模块" role="tablist"><button type="button" id="tab-es" role="tab" aria-controls="view-es" aria-selected="true" tabindex="0" data-v="es" class="on">电子结构</button><button type="button" id="tab-q" role="tab" aria-controls="view-q" aria-selected="false" tabindex="-1" data-v="q">量子计算</button><button type="button" id="tab-qd" role="tab" aria-controls="view-qd" aria-selected="false" tabindex="-1" data-v="qd">量子点</button><button type="button" id="tab-bench" role="tab" aria-controls="view-bench" aria-selected="false" tabindex="-1" data-v="bench">对拍与说明</button></nav>';
html = patchAny(html, [TABS_UPSTREAM, TABS_LABELED, TABS_ROLE_UNLABELED], TABS_PATCHED, 'module navigation');
html = patchOnce(html, 'window.QCHEM_I18N_EN = {', 'window.QCHEM_I18N_EN = {"计算模块": "Calculation modules", ', 'module navigation label');
html = patchOnce(html, '<div class="view on" id="view-es">', '<div class="view on" id="view-es" role="tabpanel" aria-labelledby="tab-es">', '#view-es tabpanel');
html = patchOnce(html, '<div class="view" id="view-q">', '<div class="view" id="view-q" role="tabpanel" aria-labelledby="tab-q">', '#view-q tabpanel');
html = patchOnce(html, '<div class="view" id="view-qd">', '<div class="view" id="view-qd" role="tabpanel" aria-labelledby="tab-qd">', '#view-qd tabpanel');
html = patchOnce(html, '<div class="view" id="view-bench">', '<div class="view" id="view-bench" role="tabpanel" aria-labelledby="tab-bench">', '#view-bench tabpanel');

// 2. WCAG 2.2 SC 1.4.3 (Contrast Minimum): raise --faint contrast on #151b24 from 3.06:1 to >= 5.3:1,
// and WCAG 2.2 SC 1.4.11 / SC 2.4.7: add --control-border, replace --line on interactive controls, remove outline:none, and add :focus-visible.
html = patchOnce(
  html,
  "--bg:#0d1117; --panel:#151b24; --panel2:#1b2330; --line:#283244; --line2:#334055;",
  "--bg:#0d1117; --panel:#151b24; --panel2:#1b2330; --line:#283244; --line2:#334055; --control-border:#6f7f96;",
  "control-border contrast token",
);
html = patchOnce(
  html,
  "--text:#e6edf3; --muted:#8b97a8; --faint:#5d6879;",
  "--text:#e6edf3; --muted:#8b97a8; --faint:#8592a6;",
  "faint contrast token",
);
html = patchOnce(
  html,
  `select,input[type=number],textarea{width:100%;font:inherit;color:var(--text);background:var(--panel2);
  border:1px solid var(--line);border-radius:8px;padding:6px 8px;outline:none}
select:focus,input:focus,textarea:focus{border-color:var(--accent)}`,
  `select,input[type=number],textarea{width:100%;font:inherit;color:var(--text);background:var(--panel2);
  border:1px solid var(--control-border);border-radius:8px;padding:6px 8px}
select:focus,input:focus,textarea:focus{border-color:var(--accent)}
select:focus-visible,input:focus-visible,textarea:focus-visible,.seg button:focus-visible,button.primary:focus-visible,button.ghost:focus-visible,.tabs button:focus-visible,.langBtn:focus-visible{outline:2px solid var(--accent);outline-offset:2px}`,
  "form control borders and focus-visible",
);
html = patchOnce(
  html,
  `.seg button{font:inherit;font-size:13px;color:var(--text);background:var(--panel2);border:1px solid var(--line);`,
  `.seg button{font:inherit;font-size:13px;color:var(--text);background:var(--panel2);border:1px solid var(--control-border);`,
  "seg button control border",
);
html = patchOnce(
  html,
  `button.primary,button.ghost{font:inherit;border-radius:8px;padding:7px 14px;cursor:pointer;border:1px solid var(--line)}`,
  `button.primary,button.ghost{font:inherit;border-radius:8px;padding:7px 14px;cursor:pointer;border:1px solid var(--control-border)}`,
  "primary/ghost button control border",
);
html = patchOnce(
  html,
  `.langBtn{float:right;font:inherit;font-size:13px;color:var(--text);background:var(--panel2);border:1px solid var(--line);`,
  `.langBtn{float:right;font:inherit;font-size:13px;color:var(--text);background:var(--panel2);border:1px solid var(--control-border);`,
  "langBtn control border",
);

// 2b. WCAG 2.2 SC 1.4.10 (Reflow): constrain all canvases to container bounds and avoid inline overflow on resize.
html = patchOnce(
  html,
  "#plot{display:block;border-radius:10px;border:1px solid var(--line);background:#0a0d12;cursor:crosshair;touch-action:none}",
  "#plot{display:block;width:100%;max-width:100%;height:auto;border-radius:10px;border:1px solid var(--line);background:#0a0d12;cursor:crosshair;touch-action:none}",
  "#plot responsive canvas CSS",
);
html = patchOnce(
  html,
  "#levels,#mol3d{display:block;width:100%;border-radius:10px;border:1px solid var(--line);background:#0a0d12}",
  "#levels,#mol3d{display:block;width:100%;max-width:100%;height:auto;border-radius:10px;border:1px solid var(--line);background:#0a0d12}",
  "#levels/#mol3d responsive canvas CSS",
);
html = patchOnce(
  html,
  "#conv{display:block;width:100%;border-radius:10px;border:1px solid var(--line);background:#0a0d12}",
  "#conv{display:block;width:100%;max-width:100%;height:auto;border-radius:10px;border:1px solid var(--line);background:#0a0d12}",
  "#conv responsive canvas CSS",
);
html = patchOnce(
  html,
  "canvas.chart{display:block;width:100%;border-radius:10px;border:1px solid var(--line);background:#0a0d12}",
  "canvas.chart{display:block;width:100%;max-width:100%;height:auto;border-radius:10px;border:1px solid var(--line);background:#0a0d12}",
  "canvas.chart responsive canvas CSS",
);
html = patchAny(
  html,
  [
    `function fitCanvas(cv, w, h) {
  const dpr = window.devicePixelRatio || 1;
  w = Math.max(60, w || 0); h = Math.max(60, h || 0);   // 隐藏的分页里 clientWidth 为 0
  cv.style.width = w + 'px'; cv.style.height = h + 'px';
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}`,
    `function fitCanvas(cv, w, h) {
  const dpr = window.devicePixelRatio || 1;
  const parentW = cv.parentElement ? cv.parentElement.clientWidth : 0;
  if (parentW > 0) w = Math.min(w || parentW, parentW);
  w = Math.max(60, w || 0); h = Math.max(60, h || 0);   // 隐藏的分页里 clientWidth 为 0
  cv.style.width = '100%'; cv.style.maxWidth = w + 'px'; cv.style.height = 'auto';
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}`,
  ],
  `let _parentWidthCache = new WeakMap();
const _parentWidthObserved = new WeakSet();
let _parentWidthRO = null;
function observeParentWidth(el) {
  if (!el || typeof ResizeObserver !== 'function' || _parentWidthObserved.has(el)) return;
  if (!_parentWidthRO) {
    _parentWidthRO = new ResizeObserver(entries => {
      for (const e of entries) {
        const w = e.target.clientWidth || 0;
        if (w > 0) _parentWidthCache.set(e.target, w);
        else _parentWidthCache.delete(e.target);
      }
    });
  }
  _parentWidthObserved.add(el);
  _parentWidthRO.observe(el);
}
function clearParentWidthCache() {
  _parentWidthCache = new WeakMap();
}
function canvasParentWidth(cv) {
  const p = cv && cv.parentElement;
  if (!p) return 0;
  if (typeof ResizeObserver !== 'function') return p.clientWidth || 0;
  let w = _parentWidthCache.get(p);
  if (w > 0) return w;
  w = p.clientWidth || 0;
  if (w > 0) {
    _parentWidthCache.set(p, w);
    observeParentWidth(p);
  }
  return w;
}
function fitCanvas(cv, w, h) {
  const dpr = window.devicePixelRatio || 1;
  const parentW = canvasParentWidth(cv);
  if (parentW > 0) w = Math.min(w || parentW, parentW);
  w = Math.max(60, w || 0); h = Math.max(60, h || 0);   // 隐藏的分页里 clientWidth 为 0
  const maxW = w + 'px';
  if (cv.style.width !== '100%') cv.style.width = '100%';
  if (cv.style.maxWidth !== maxW) cv.style.maxWidth = maxW;
  if (cv.style.height !== 'auto') cv.style.height = 'auto';
  const bw = Math.round(w * dpr), bh = Math.round(h * dpr);
  if (cv.width !== bw) cv.width = bw;
  if (cv.height !== bh) cv.height = bh;
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.globalAlpha = 1;
  if (typeof ctx.setLineDash === 'function') ctx.setLineDash([]);
  return ctx;
}`,
  "fitCanvas responsive sizing and write guards",
);
html = patchOnce(
  html,
  `    if ($('view-es').classList.contains('on')) {
      if (S.res) { drawConv(S.res.history, S.res); drawLevels(); redrawPlane(); draw3D(g3); renderPost(); } else { drawConv([], null); drawLevels(); }
    }`,
  `    if ($('view-es').classList.contains('on')) {
      if (S.res) { drawConv(S.res.history, S.res); drawLevels(); redrawPlane(); draw3D(g3); renderPost(); } else { drawConv([], null); drawLevels(); drawPlotPlaceholder(); }
    }`,
  "resize handler #plot placeholder redraw",
);

// The color key has a fixed intrinsic width. Keep the swatch flexible and let
// only the numeric tables scroll, without wrapping signs away from values.
const reflowCss = `.cbar canvas{min-width:0}
.qc-table{overflow-x:auto;max-width:100%}
.qc-table table{overflow-wrap:normal}
.qc-table td.num{white-space:nowrap}
.qc-table:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.legend,.btns,.ctrl,h2{flex-wrap:wrap}
@media (max-width:480px){
  .panel,.chip,.foot{overflow-wrap:anywhere}
  .row2,.optgrid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .ctrl,.field,select{min-width:0;max-width:100%}
  .card .v{white-space:normal}
}`;
html = patchOnce(html, ".cbar{display:flex;", reflowCss + "\n.cbar{display:flex;", "color key and result reflow");
for (const [id, title, body] of [
  ["corr", '电子相关 <span class="tag" id="corrTag"></span>', '<table id="corrTable"></table>'],
  ["energy", "能量分解", '<table id="eTable"><tbody><tr><td class="empty">尚未计算。</td></tr></tbody></table>'],
  ["population", "布居分析与偶极矩", '<div id="popBox" class="empty">尚未计算。</div>'],
]) {
  html = patchOnce(html, `<h2>${title}</h2>`, `<h2 id="${id}-label">${title}</h2>`, id + " heading");
  html = patchOnce(html, body, `<div class="qc-table" tabindex="0" role="region" aria-labelledby="${id}-label">${body}</div>`, id + " table scroll");
}

// 3. CSS for keyboard-focusable MO row buttons and single-pointer 3D rotation toolbars.
const A11Y_CSS = `#moTable tr{cursor:pointer}
label.ck input[type="checkbox"]{width:24px;height:24px;flex:none;margin:0}
.mo-sel{background:none;border:0;color:inherit;font:inherit;padding:2px 4px;margin:-2px -4px;cursor:pointer;text-align:left;width:100%;border-radius:4px}
.mo-sel:focus-visible,.rot-bar button:focus-visible,canvas[tabindex="0"]:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.rot-bar{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
.rot-bar button{font:inherit;font-size:12px;color:var(--text);background:var(--panel2);border:1px solid var(--control-border);border-radius:6px;padding:3px 8px;min-height:26px;cursor:pointer}
.rot-bar button:hover{border-color:var(--accent)}
.rot-bar button[aria-pressed="true"]{border-color:var(--accent);background:var(--accent-soft);font-weight:600}
.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0}
fieldset.ctrl-group{border:0;padding:0;min-width:0}
fieldset.ctrl-group:not(.field){margin:0}
fieldset.ctrl-group>legend:not(.lab):not(.sr-only){padding:0;font-size:12.5px;color:var(--muted);margin-bottom:4px}`;
if (!html.includes(".rot-bar{")) {
  html = patchOnce(html, "#moTable tr{cursor:pointer}", A11Y_CSS, "a11y CSS");
} else if (!html.includes('.rot-bar button[aria-pressed="true"]')) {
  html = patchOnce(
    html,
    ".rot-bar button:hover{border-color:var(--accent)}",
    '.rot-bar button:hover{border-color:var(--accent)}\n.rot-bar button[aria-pressed="true"]{border-color:var(--accent);background:var(--accent-soft);font-weight:600}\n.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0}\nfieldset.ctrl-group{border:0;padding:0;min-width:0}\nfieldset.ctrl-group:not(.field){margin:0}\nfieldset.ctrl-group>legend:not(.lab):not(.sr-only){padding:0;font-size:12.5px;color:var(--muted);margin-bottom:4px}',
    "a11y motion button CSS",
  );
} else if (!html.includes("fieldset.ctrl-group{")) {
  html = patchOnce(
    html,
    '.rot-bar button[aria-pressed="true"]{border-color:var(--accent);background:var(--accent-soft);font-weight:600}',
    '.rot-bar button[aria-pressed="true"]{border-color:var(--accent);background:var(--accent-soft);font-weight:600}\n.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0}\nfieldset.ctrl-group{border:0;padding:0;min-width:0}\nfieldset.ctrl-group:not(.field){margin:0}\nfieldset.ctrl-group>legend:not(.lab):not(.sr-only){padding:0;font-size:12.5px;color:var(--muted);margin-bottom:4px}',
    "a11y form label CSS",
  );
}

// --in-place can start from a copy that already has the rotation controls.
const rotBorder = ".rot-bar button{font:inherit;font-size:12px;color:var(--text);background:var(--panel2);border:1px solid ";
html = patchOnce(html, rotBorder + "var(--line);", rotBorder + "var(--control-border);", "rotation button border");

// 4. WCAG 2.2 SC 4.1.3 (Status Messages): add role="status" aria-live="polite" to #status and #qStatus.
html = patchOnce(
  html,
  '<div class="status" id="status">',
  '<div class="status" id="status" role="status" aria-live="polite">',
  "#status live region",
);
html = patchOnce(
  html,
  '<div class="status" id="qStatus">',
  '<div class="status" id="qStatus" role="status" aria-live="polite">',
  "#qStatus live region",
);

// 5. WCAG 2.2 SC 4.1.2 (Name, Role, Value) / H44: associate explicit <label for> with #offset, #zoom, and #modeAmp.
html = patchOnce(
  html,
  '<div class="ctrl">沿法向偏移 <input type="range" id="offset" min="-3" max="3" step="0.05" value="0"><span class="val num" id="offsetVal">0.00 Å</span></div>',
  '<div class="ctrl"><label for="offset">沿法向偏移</label> <input type="range" id="offset" min="-3" max="3" step="0.05" value="0"><span class="val num" id="offsetVal">0.00 Å</span></div>',
  "#offset label",
);
html = patchOnce(
  html,
  '<div class="ctrl">视野 <input type="range" id="zoom" min="0.5" max="2" step="0.05" value="1"><span class="val num" id="zoomVal">×1.00</span></div>',
  '<div class="ctrl"><label for="zoom">视野</label> <input type="range" id="zoom" min="0.5" max="2" step="0.05" value="1"><span class="val num" id="zoomVal">×1.00</span></div>',
  "#zoom label",
);
html = patchOnce(
  html,
  '<div class="ctrl">振幅 <input type="range" id="modeAmp" min="0.1" max="1.5" step="0.05" value="0.6"></div>',
  '<div class="ctrl"><label for="modeAmp">振幅</label> <input type="range" id="modeAmp" min="0.1" max="1.5" step="0.05" value="0.6"></div>',
  "#modeAmp label",
);
// 5b. WCAG 2.2 SC 1.3.1 / 3.3.2 / 4.1.2 (H44, H71): explicit <label for> and <fieldset>/<legend> for the remaining 15 controls.
html = patchOnce(
  html,
  '<div class="ctrl">根数 <input type="number" id="tdRoots" min="1" max="20" value="6"><label class="ck" id="ckTrip"><input type="checkbox" id="tdTrip">三重态</label></div>',
  '<div class="ctrl"><label for="tdRoots">根数</label> <input type="number" id="tdRoots" min="1" max="20" value="6"><label class="ck" id="ckTrip"><input type="checkbox" id="tdTrip">三重态</label></div>',
  "#tdRoots label",
);
html = patchOnce(
  html,
  '<div class="ctrl">活性空间 <input type="number" id="casN" min="0" placeholder="全部">个轨道 <input type="number" id="casE" min="0" placeholder="全部">个电子</div>',
  '<fieldset class="ctrl-group"><legend>活性空间</legend><div class="ctrl"><input type="number" id="casN" min="0" placeholder="全部"><label for="casN">个轨道</label> <input type="number" id="casE" min="0" placeholder="全部"><label for="casE">个电子</label></div></fieldset>',
  "#casN/#casE active space group",
);
html = patchOnce(
  html,
  '<div class="ctrl" style="margin-top:4px">活性轨道数 <select id="qNcas" style="width:auto"></select></div>',
  '<div class="ctrl" style="margin-top:4px"><label for="qNcas">活性轨道数</label> <select id="qNcas" style="width:auto"></select></div>',
  "#qNcas label",
);
html = patchOnce(
  html,
  '<div class="ctrl">R 从 <input type="number" id="pR0" value="0.5" step="0.1" style="width:64px"> 到 <input type="number" id="pR1" value="3.0" step="0.1" style="width:64px"> Å，<input type="number" id="pN" value="16" min="3" max="40" style="width:56px"> 个点</div>',
  '<fieldset class="ctrl-group"><legend class="sr-only">键长扫描范围（Å）</legend><div class="ctrl"><label for="pR0">R 从</label> <input type="number" id="pR0" value="0.5" step="0.1" style="width:64px"> <label for="pR1">到</label> <input type="number" id="pR1" value="3.0" step="0.1" style="width:64px"> Å，<input type="number" id="pN" value="16" min="3" max="40" style="width:56px"> <label for="pN">个点</label></div></fieldset>',
  "#pR0/#pR1/#pN scan range group",
);
html = patchOnce(
  html,
  `<div class="field"><span class="lab">核直径 D = 2R</span>
    <div class="ctrl"><input type="range" id="qdDr" min="1.5" max="12" step="0.1" value="4" style="flex:1;width:auto"><input type="number" id="qdD" min="1" max="20" step="0.1" value="4" style="width:72px"> nm</div>
  </div>`,
  `<fieldset class="field ctrl-group"><legend class="lab">核直径 D = 2R</legend>
    <div class="ctrl"><label class="sr-only" for="qdDr">核直径滑块（nm）</label><input type="range" id="qdDr" min="1.5" max="12" step="0.1" value="4" style="flex:1;width:auto"><label class="sr-only" for="qdD">核直径数值（nm）</label><input type="number" id="qdD" min="1" max="20" step="0.1" value="4" style="width:72px"> nm</div>
  </fieldset>`,
  "#qdDr/#qdD core diameter group",
);
html = patchOnce(
  html,
  `<div class="field"><span class="lab">壳层（由内向外）</span>
    <div class="shellrow"><select id="qdS1"></select><input type="number" id="qdT1" min="0" max="5" step="0.1" value="0.6"><span class="mini">nm</span></div>
    <div class="shellrow"><select id="qdS2"></select><input type="number" id="qdT2" min="0" max="5" step="0.1" value="0.5"><span class="mini">nm</span></div>
  </div>`,
  `<fieldset class="field ctrl-group"><legend class="lab">壳层（由内向外）</legend>
    <div class="shellrow"><label class="sr-only" for="qdS1">第一层壳材料</label><select id="qdS1"></select><label class="sr-only" for="qdT1">第一层壳厚度（nm）</label><input type="number" id="qdT1" min="0" max="5" step="0.1" value="0.6"><span class="mini">nm</span></div>
    <div class="shellrow"><label class="sr-only" for="qdS2">第二层壳材料</label><select id="qdS2"></select><label class="sr-only" for="qdT2">第二层壳厚度（nm）</label><input type="number" id="qdT2" min="0" max="5" step="0.1" value="0.5"><span class="mini">nm</span></div>
  </fieldset>`,
  "#qdS1/#qdT1/#qdS2/#qdT2 shell group",
);
html = patchOnce(
  html,
  '<div class="ctrl">每边环数 n <input type="number" id="gqN" min="1" max="12" value="3" style="width:56px"></div>',
  '<div class="ctrl"><label for="gqN">每边环数 n</label> <input type="number" id="gqN" min="1" max="12" value="3" style="width:56px"></div>',
  "#gqN label",
);
html = patchOnce(
  html,
  '<div class="ctrl">跳跃积分 t <input type="number" id="gqT" min="1" max="4" step="0.1" value="2.7" style="width:62px"> eV</div>',
  '<div class="ctrl"><label for="gqT">跳跃积分 t</label> <input type="number" id="gqT" min="1" max="4" step="0.1" value="2.7" style="width:62px"> eV</div>',
  "#gqT label",
);

// 6. WCAG 2.2 SC 2.1.1 & SC 2.5.7: keyboard-focusable 3D canvases + single-pointer rotation/reset buttons.
const rotBarHtml = (target: string) =>
  `<div class="rot-bar" role="group" aria-label="视角控制" data-rot-target="${target}">` +
  `<button type="button" data-rot="left">左转</button>` +
  `<button type="button" data-rot="right">右转</button>` +
  `<button type="button" data-rot="up">上仰</button>` +
  `<button type="button" data-rot="down">下俯</button>` +
  `<button type="button" data-rot="reset">重置视角</button></div>`;

html = patchOnce(
  html,
  '<canvas class="chart" id="modeCv" style="cursor:grab;touch-action:none"></canvas>',
  `<canvas class="chart" id="modeCv" tabindex="0" role="img" aria-label="简正模式 3D 视图（方向键旋转，R 重置）" style="cursor:grab;touch-action:none"></canvas>${rotBarHtml("modeCv")}`,
  "#modeCv controls",
);
html = patchOnce(
  html,
  '<canvas id="mol3d"></canvas>',
  `<canvas id="mol3d" tabindex="0" role="img" aria-label="3D 分子视图（方向键旋转，R 重置）"></canvas>${rotBarHtml("mol3d")}`,
  "#mol3d controls",
);
html = patchOnce(
  html,
  '<div><canvas class="chart" id="siCv" style="cursor:grab;touch-action:none"></canvas></div>',
  `<div><canvas class="chart" id="siCv" tabindex="0" role="img" aria-label="硅纳米团簇 3D 视图（方向键旋转，R 重置）" style="cursor:grab;touch-action:none"></canvas>${rotBarHtml("siCv")}</div>`,
  "#siCv controls",
);

// 6b. WCAG 2.2 SC 1.1.1 & SC 4.1.2 (ARIA6, G94, ARIA14, G108): role="img" and aria-label on all 18 2D chart/diagram canvases.
const CANVAS_LABELS: [string, string, string][] = [
  ['<canvas class="chart" id="corrChart"></canvas>', '<canvas class="chart" id="corrChart" role="img" aria-label="电子相关能对比图"></canvas>', "#corrChart label"],
  ['<canvas class="chart" id="tdChart"></canvas>', '<canvas class="chart" id="tdChart" role="img" aria-label="激发态吸收光谱"></canvas>', "#tdChart label"],
  ['<canvas class="chart" id="optChart"></canvas>', '<canvas class="chart" id="optChart" role="img" aria-label="几何优化收敛曲线"></canvas>', "#optChart label"],
  ['<canvas class="chart" id="irChart"></canvas>', '<canvas class="chart" id="irChart" role="img" aria-label="红外光谱图"></canvas>', "#irChart label"],
  ['<canvas id="plot"></canvas>', '<canvas id="plot" role="img" aria-label="轨道与电子密度切面图"></canvas>', "#plot label"],
  ['<canvas id="cbar" width="300" height="10"></canvas>', '<canvas id="cbar" width="300" height="10" role="img" aria-label="切面图色标"></canvas>', "#cbar label"],
  ['<canvas id="levels"></canvas>', '<canvas id="levels" role="img" aria-label="分子轨道能级图"></canvas>', "#levels label"],
  ['<canvas id="conv"></canvas>', '<canvas id="conv" role="img" aria-label="SCF 收敛曲线"></canvas>', "#conv label"],
  ['<canvas class="chart" id="qVChart"></canvas>', '<canvas class="chart" id="qVChart" role="img" aria-label="VQE 收敛曲线"></canvas>', "#qVChart label"],
  ['<canvas class="chart" id="qPChart"></canvas>', '<canvas class="chart" id="qPChart" role="img" aria-label="量子相位估计概率分布图"></canvas>', "#qPChart label"],
  ['<canvas class="chart" id="pChart"></canvas>', '<canvas class="chart" id="pChart" role="img" aria-label="双原子分子势能曲线图"></canvas>', "#pChart label"],
  ['<canvas class="chart" id="pErrChart"></canvas>', '<canvas class="chart" id="pErrChart" role="img" aria-label="相对 FCI 的能量误差曲线"></canvas>', "#pErrChart label"],
  ['<canvas class="chart" id="qdBand"></canvas>', '<canvas class="chart" id="qdBand" role="img" aria-label="量子点能带排列与 1S 包络函数图"></canvas>', "#qdBand label"],
  ['<canvas class="chart" id="qdSize"></canvas>', '<canvas class="chart" id="qdSize" role="img" aria-label="第一激子能随核直径变化曲线"></canvas>', "#qdSize label"],
  ['<canvas class="chart" id="yuChart"></canvas>', '<canvas class="chart" id="yuChart" role="img" aria-label="吸收峰波长与核直径经验曲线"></canvas>', "#yuChart label"],
  ['<canvas class="chart" id="gqMol"></canvas>', '<canvas class="chart" id="gqMol" role="img" aria-label="石墨烯量子点结构与轨道波函数图"></canvas>', "#gqMol label"],
  ['<canvas class="chart" id="gqLev"></canvas>', '<canvas class="chart" id="gqLev" role="img" aria-label="石墨烯量子点能级图"></canvas>', "#gqLev label"],
  ['<canvas class="chart" id="gqGap" style="margin-top:10px"></canvas>', '<canvas class="chart" id="gqGap" role="img" aria-label="石墨烯量子点能隙随尺寸变化曲线" style="margin-top:10px"></canvas>', "#gqGap label"],
];
for (const [from, to, label] of CANVAS_LABELS) {
  html = patchOnce(html, from, to, label);
}

// 7. WCAG 2.2 SC 2.1.1 / G202: render native <button class="mo-sel" aria-pressed> inside renderMOTable() and sync aria-pressed in selectMO().
html = patchOnce(
  html,
  `  for (let i = 0; i < o.eps.length; i++) {
    const cls = [i === no - 1 ? 'homo' : '', i === no ? 'lumo' : '', S.sel.spin === sp && S.sel.index === i ? 'sel' : ''].join(' ');
    h += \`<tr data-i="\${i}" class="\${cls}"><td class="num">\${i + 1}</td><td>\${moName(sp, i)}</td><td class="r num \${o.occ[i] ? 'occ2' : 'occ0'}">\${o.occ[i]}</td>\` +`,
  `  for (let i = 0; i < o.eps.length; i++) {
    const isSel = S.sel.spin === sp && S.sel.index === i;
    const cls = [i === no - 1 ? 'homo' : '', i === no ? 'lumo' : '', isSel ? 'sel' : ''].join(' ');
    h += \`<tr data-i="\${i}" class="\${cls}"><td class="num">\${i + 1}</td><td><button type="button" class="mo-sel" aria-pressed="\${isSel ? 'true' : 'false'}">\${moName(sp, i)}</button></td><td class="r num \${o.occ[i] ? 'occ2' : 'occ0'}">\${o.occ[i]}</td>\` +`,
  "renderMOTable button",
);
html = patchOnce(
  html,
  `  else for (const tr of $('moTable').tBodies[0].rows) tr.classList.toggle('sel', +tr.dataset.i === i);`,
  `  else for (const tr of $('moTable').tBodies[0].rows) { const on = +tr.dataset.i === i; tr.classList.toggle('sel', on); const b = tr.querySelector('.mo-sel'); if (b) b.setAttribute('aria-pressed', String(on)); }`,
  "selectMO aria-pressed",
);
html = patchOnce(
  html,
  `function refreshSeg(el, v) { for (const b of el.children) b.classList.toggle('on', b.dataset.v === v); }`,
  `function refreshSeg(el, v) { for (const b of el.children) { const on = b.dataset.v === v; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); } }`,
  "refreshSeg aria-pressed",
);

// 8. Wire keyboard arrow rotation, single-pointer rotation buttons, and rAF coalescing for #mol3d, #modeCv, and #siCv.
html = patchAny(
  html,
  [
    `(function () {
  const cv = $('mol3d');
  let last = null;
  cv.addEventListener('pointerdown', e => { last = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', e => {
    if (!last || !S.R3) return;
    const dx = e.clientX - last[0], dy = e.clientY - last[1];
    last = [e.clientX, e.clientY];
    S.R3 = matMul3(matMul3(rotY(dx * 0.012), rotX(dy * 0.012)), S.R3);
    draw3D(g3);
  });
  const up = () => { last = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
})();`,
    `(function () {
  const cv = $('mol3d');
  let last = null;
  cv.addEventListener('pointerdown', e => { last = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', e => {
    if (!last || !S.R3) return;
    const dx = e.clientX - last[0], dy = e.clientY - last[1];
    last = [e.clientX, e.clientY];
    S.R3 = matMul3(matMul3(rotY(dx * 0.012), rotX(dy * 0.012)), S.R3);
    draw3D(g3);
  });
  const up = () => { last = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  const step = (dx, dy, reset) => {
    if (reset) { S.R3 = null; draw3D(g3); return; }
    if (!S.R3) return;
    S.R3 = matMul3(matMul3(rotY(dx), rotX(dy)), S.R3);
    draw3D(g3);
  };
  cv.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-0.2, 0, false); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(0.2, 0, false); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(0, -0.2, false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); step(0, 0.2, false); }
    else if (e.key === 'r' || e.key === 'R' || e.key === '0') { e.preventDefault(); step(0, 0, true); }
  });
  const bar = document.querySelector('[data-rot-target="mol3d"]');
  if (bar) bar.addEventListener('click', e => {
    const b = e.target.closest('button[data-rot]'); if (!b) return;
    const d = b.dataset.rot;
    if (d === 'left') step(-0.25, 0, false); else if (d === 'right') step(0.25, 0, false);
    else if (d === 'up') step(0, -0.25, false); else if (d === 'down') step(0, 0.25, false);
    else if (d === 'reset') step(0, 0, true);
  });
})();`,
  ],
  `(function () {
  const cv = $('mol3d');
  let last = null, raf = null, rafToken = 0;
  const cancelDraw = () => {
    rafToken++;
    if (raf !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      raf = null;
    }
  };
  const scheduleDraw = () => {
    if (typeof requestAnimationFrame !== 'function') { draw3D(g3); return; }
    if (raf !== null) return;
    const token = ++rafToken;
    raf = requestAnimationFrame(() => {
      if (token !== rafToken) return;
      raf = null;
      draw3D(g3);
    });
  };
  cv.addEventListener('pointerdown', e => { last = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', e => {
    if (!last || !S.R3) return;
    const dx = e.clientX - last[0], dy = e.clientY - last[1];
    last = [e.clientX, e.clientY];
    S.R3 = matMul3(matMul3(rotY(dx * 0.012), rotX(dy * 0.012)), S.R3);
    scheduleDraw();
  });
  const up = () => { last = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  const step = (dx, dy, reset) => {
    cancelDraw();
    if (reset) { S.R3 = null; draw3D(g3); return; }
    if (!S.R3) return;
    S.R3 = matMul3(matMul3(rotY(dx), rotX(dy)), S.R3);
    draw3D(g3);
  };
  cv.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-0.2, 0, false); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(0.2, 0, false); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(0, -0.2, false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); step(0, 0.2, false); }
    else if (e.key === 'r' || e.key === 'R' || e.key === '0') { e.preventDefault(); step(0, 0, true); }
  });
  const bar = document.querySelector('[data-rot-target="mol3d"]');
  if (bar) bar.addEventListener('click', e => {
    const b = e.target.closest('button[data-rot]'); if (!b) return;
    const d = b.dataset.rot;
    if (d === 'left') step(-0.25, 0, false); else if (d === 'right') step(0.25, 0, false);
    else if (d === 'up') step(0, -0.25, false); else if (d === 'down') step(0, 0.25, false);
    else if (d === 'reset') step(0, 0, true);
  });
})();`,
  "#mol3d keyboard/button rotation and rAF coalescing",
);

// 8b. WCAG 2.2 SC 2.1.1 / 2.2.2 / 4.1.2 / 4.1.3: wrap #freqTable mode selection in native <button class="mo-sel" aria-pressed>,
// normalize S.mode before row rendering, mount motionControl in #modeCv toolbar, gate startModeAnim/modeFrame with saved phase, and redraw on demand while paused.
html = patchAny(
  html,
  [
    `  let h = '<thead><tr><th>#</th><th class="r">ν / cm⁻¹</th><th class="r">红外强度 / (km/mol)</th></tr></thead><tbody>';
  f.modes.forEach((m, k) => { h += \`<tr class="pick\${k === S.mode ? ' sel' : ''}" data-k="\${k}"><td class="num">\${k + 1}</td><td class="r num">\${lab(m.freq)}</td><td class="r num">\${m.ir.toFixed(2)}</td></tr>\`; });
  $('freqTable').innerHTML = h + '</tbody>';
  for (const tr of $('freqTable').tBodies[0].rows) tr.onclick = () => {
    S.mode = +tr.dataset.k;
    for (const x of $('freqTable').tBodies[0].rows) x.classList.toggle('sel', x === tr);
    $('modeLab').textContent = \`#\${S.mode + 1}  \${lab(f.modes[S.mode].freq)} cm⁻¹\`;
  };
  const top = Math.max(4000, ...f.modes.map(m => m.freq + 300)), Imax = Math.max(1, ...f.modes.map(m => m.ir)), g = 10, pts = [];
  for (let i = 0; i <= 800; i++) {
    const nu = top * i / 800;
    let s = 0; for (const m of f.modes) if (m.freq > 0) s += m.ir * g * g / ((nu - m.freq) ** 2 + g * g);
    pts.push([nu, s]);
  }
  plot($('irChart'), {
    x: [0, top], y: [0, Imax * 1.15], h: 220, xrev: true, xlabel: '波数 / cm⁻¹', ylabel: 'km/mol',
    series: [{ pts, color: '#f0883e', w: 1.3 }],
    sticks: f.modes.filter(m => m.freq > 0).map(m => ({ x: m.freq, y: Math.max(m.ir, Imax * 0.01), color: '#58a6ff', w: 2 })),
  });
  if (S.mode >= f.modes.length) S.mode = 0;
  if (f.nImag) S.mode = 0;`,
    `  let h = '<thead><tr><th>#</th><th class="r">ν / cm⁻¹</th><th class="r">红外强度 / (km/mol)</th></tr></thead><tbody>';
  f.modes.forEach((m, k) => { h += \`<tr class="pick\${k === S.mode ? ' sel' : ''}" data-k="\${k}"><td class="num">\${k + 1}</td><td class="r num">\${lab(m.freq)}</td><td class="r num">\${m.ir.toFixed(2)}</td></tr>\`; });
  $('freqTable').innerHTML = h + '</tbody>';
  for (const tr of $('freqTable').tBodies[0].rows) tr.onclick = () => {
    S.mode = +tr.dataset.k;
    for (const x of $('freqTable').tBodies[0].rows) x.classList.toggle('sel', x === tr);
    $('modeLab').textContent = \`#\${S.mode + 1}  \${lab(f.modes[S.mode].freq)} cm⁻¹\`;
    if (modeMotion.isPaused()) redrawModeStatic();
  };
  const top = Math.max(4000, ...f.modes.map(m => m.freq + 300)), Imax = Math.max(1, ...f.modes.map(m => m.ir)), g = 10, pts = [];
  for (let i = 0; i <= 800; i++) {
    const nu = top * i / 800;
    let s = 0; for (const m of f.modes) if (m.freq > 0) s += m.ir * g * g / ((nu - m.freq) ** 2 + g * g);
    pts.push([nu, s]);
  }
  plot($('irChart'), {
    x: [0, top], y: [0, Imax * 1.15], h: 220, xrev: true, xlabel: '波数 / cm⁻¹', ylabel: 'km/mol',
    series: [{ pts, color: '#f0883e', w: 1.3 }],
    sticks: f.modes.filter(m => m.freq > 0).map(m => ({ x: m.freq, y: Math.max(m.ir, Imax * 0.01), color: '#58a6ff', w: 2 })),
  });
  if (S.mode >= f.modes.length) S.mode = 0;
  if (f.nImag) S.mode = 0;`,
  ],
  `  if (S.mode >= f.modes.length) S.mode = 0;
  if (f.nImag) S.mode = 0;
  let h = '<thead><tr><th>#</th><th class="r">ν / cm⁻¹</th><th class="r">红外强度 / (km/mol)</th></tr></thead><tbody>';
  f.modes.forEach((m, k) => { const on = k === S.mode; h += \`<tr class="pick\${on ? ' sel' : ''}" data-k="\${k}"><td class="num">\${k + 1}</td><td class="r num"><button type="button" class="mo-sel" style="text-align:right" aria-pressed="\${on ? 'true' : 'false'}">\${lab(m.freq)}</button></td><td class="r num">\${m.ir.toFixed(2)}</td></tr>\`; });
  $('freqTable').innerHTML = h + '</tbody>';
  for (const tr of $('freqTable').tBodies[0].rows) tr.onclick = () => {
    S.mode = +tr.dataset.k;
    for (const x of $('freqTable').tBodies[0].rows) {
      const on = x === tr;
      x.classList.toggle('sel', on);
      const b = x.querySelector('.mo-sel');
      if (b) b.setAttribute('aria-pressed', String(on));
    }
    $('modeLab').textContent = \`#\${S.mode + 1}  \${lab(f.modes[S.mode].freq)} cm⁻¹\`;
    if (modeMotion.isPaused()) redrawModeStatic();
  };
  const top = Math.max(4000, ...f.modes.map(m => m.freq + 300)), Imax = Math.max(1, ...f.modes.map(m => m.ir)), g = 10, pts = [];
  for (let i = 0; i <= 800; i++) {
    const nu = top * i / 800;
    let s = 0; for (const m of f.modes) if (m.freq > 0) s += m.ir * g * g / ((nu - m.freq) ** 2 + g * g);
    pts.push([nu, s]);
  }
  plot($('irChart'), {
    x: [0, top], y: [0, Imax * 1.15], h: 220, xrev: true, xlabel: '波数 / cm⁻¹', ylabel: 'km/mol',
    series: [{ pts, color: '#f0883e', w: 1.3 }],
    sticks: f.modes.filter(m => m.freq > 0).map(m => ({ x: m.freq, y: Math.max(m.ir, Imax * 0.01), color: '#58a6ff', w: 2 })),
  });`,
  "#freqTable buttons, aria-pressed, and paused redraw",
);

html = patchAny(
  html,
  [
    `let modeRAF = null, modeR = null;
function startModeAnim() { if (!modeRAF) modeRAF = requestAnimationFrame(modeFrame); }
function stopModeAnim() { if (modeRAF) cancelAnimationFrame(modeRAF); modeRAF = null; }
function modeFrame(t) {
  modeRAF = null;
  const r = S.res;
  if (!r || !r.freq || !$('view-es').classList.contains('on')) return;
  drawMode(Math.sin(t / 1000 * 2 * Math.PI * 0.7));
  modeRAF = requestAnimationFrame(modeFrame);
}`,
    `let modeRAF = null, modeR = null, modePhase = 0, modeLastT = null;
function createFallbackMotion(opts) {
  const en = document.documentElement.lang === 'en';
  const pick = (v) => (Array.isArray(v) ? (en ? v[1] : v[0]) : String(v || ''));
  const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const readStored = () => { try { return localStorage.getItem('molastria-motion'); } catch { return null; } };
  const resolveReduced = () => {
    const ds = document.documentElement?.dataset?.motion;
    if (ds === 'off') return true;
    if (ds === 'on') return false;
    const st = readStored();
    if (st === 'off') return true;
    if (st === 'on') return false;
    return !!(mq && mq.matches);
  };
  let reduced = resolveReduced(), userOverride = null, paused = reduced;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.dataset.mwMotion = '1';
  const statusEl = document.createElement('span');
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-live', 'polite');
  statusEl.setAttribute('aria-atomic', 'true');
  statusEl.style.cssText = 'position:fixed;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0;pointer-events:none';
  const sync = () => {
    btn.setAttribute('aria-pressed', String(paused));
    btn.textContent = pick(paused ? ['继续动画', 'Play animation'] : ['暂停动画', 'Pause animation']);
  };
  sync();
  btn.addEventListener('click', () => {
    paused = !paused;
    userOverride = paused;
    sync();
    statusEl.textContent = pick(paused ? ['动画已暂停', 'Animation paused'] : ['动画已继续', 'Animation playing']);
    if (opts && opts.onChange) opts.onChange({ paused, running: !paused, reduced, userOverride, source: 'user' });
  });
  const applyPref = (next) => {
    reduced = !!next;
    if (userOverride !== null) return;
    const ch = paused !== reduced;
    paused = reduced;
    sync();
    if (ch && opts && opts.onChange) opts.onChange({ paused, running: !paused, reduced, userOverride, source: 'pref' });
  };
  window.addEventListener('molastria:motion', e => {
    if (typeof e?.detail?.reduced === 'boolean') applyPref(e.detail.reduced);
    else if (typeof e?.detail?.on === 'boolean') applyPref(!e.detail.on);
    else applyPref(resolveReduced());
  });
  window.addEventListener('storage', e => {
    if (e && e.key !== null && e.key !== 'molastria-motion') return;
    const v = e && e.key === 'molastria-motion' ? e.newValue : readStored();
    applyPref(v === 'off' ? true : v === 'on' ? false : !!(mq && mq.matches));
  });
  mq?.addEventListener?.('change', () => {
    const st = readStored();
    if (st === 'off' || st === 'on' || document.documentElement?.dataset?.motion === 'off') return;
    applyPref(!!mq.matches);
  });
  if (opts && opts.container) { opts.container.appendChild(btn); opts.container.appendChild(statusEl); }
  return { button: btn, statusEl, isPaused: () => paused, isReduced: () => reduced };
}
const modeRotBar = document.querySelector('[data-rot-target="modeCv"]');
const modeMotionOpts = {
  container: modeRotBar,
  onChange(st) {
    if (st.paused) stopModeAnim();
    else startModeAnim();
  },
};
const modeMotion = window.MolAstriaWidgets?.motionControl
  ? window.MolAstriaWidgets.motionControl(modeMotionOpts)
  : createFallbackMotion(modeMotionOpts);
function redrawModeStatic() {
  const r = S.res;
  if (!r || !r.freq || !$('view-es').classList.contains('on')) return;
  drawMode(Math.sin(modePhase));
}
function startModeAnim() {
  const r = S.res;
  if (!r || !r.freq || !$('view-es').classList.contains('on')) return;
  if (modeMotion.isPaused()) {
    stopModeAnim();
    drawMode(Math.sin(modePhase));
    return;
  }
  if (!modeRAF) {
    modeLastT = null;
    modeRAF = requestAnimationFrame(modeFrame);
  }
}
function stopModeAnim() {
  if (modeRAF) cancelAnimationFrame(modeRAF);
  modeRAF = null;
  modeLastT = null;
}
function modeFrame(t) {
  modeRAF = null;
  const r = S.res;
  if (!r || !r.freq || !$('view-es').classList.contains('on') || modeMotion.isPaused()) return;
  if (modeLastT !== null) modePhase = (modePhase + (t - modeLastT) / 1000 * 2 * Math.PI * 0.7) % (2 * Math.PI);
  modeLastT = t;
  drawMode(Math.sin(modePhase));
  modeRAF = requestAnimationFrame(modeFrame);
}`,
  ],
  `let modeRAF = null, modeR = null, modePhase = 0, modeLastT = null, modeInView = true;
function isModeVisible() {
  return !document.hidden && modeInView;
}
function createFallbackMotion(opts) {
  const en = document.documentElement.lang === 'en';
  const pick = (v) => (Array.isArray(v) ? (en ? v[1] : v[0]) : String(v || ''));
  const mq = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const readStored = () => { try { return localStorage.getItem('molastria-motion'); } catch { return null; } };
  const resolveReduced = () => {
    const ds = document.documentElement?.dataset?.motion;
    if (ds === 'off') return true;
    if (ds === 'on') return false;
    const st = readStored();
    if (st === 'off') return true;
    if (st === 'on') return false;
    return !!(mq && mq.matches);
  };
  let reduced = resolveReduced(), userOverride = null, paused = reduced;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.dataset.mwMotion = '1';
  const statusEl = document.createElement('span');
  statusEl.setAttribute('role', 'status');
  statusEl.setAttribute('aria-live', 'polite');
  statusEl.setAttribute('aria-atomic', 'true');
  statusEl.style.cssText = 'position:fixed;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0;pointer-events:none';
  const sync = () => {
    btn.setAttribute('aria-pressed', String(paused));
    btn.textContent = pick(paused ? ['继续动画', 'Play animation'] : ['暂停动画', 'Pause animation']);
  };
  sync();
  btn.addEventListener('click', () => {
    paused = !paused;
    userOverride = paused;
    sync();
    statusEl.textContent = pick(paused ? ['动画已暂停', 'Animation paused'] : ['动画已继续', 'Animation playing']);
    if (opts && opts.onChange) opts.onChange({ paused, running: !paused, reduced, userOverride, source: 'user' });
  });
  const applyPref = (next) => {
    reduced = !!next;
    if (userOverride !== null) return;
    const ch = paused !== reduced;
    paused = reduced;
    sync();
    if (ch && opts && opts.onChange) opts.onChange({ paused, running: !paused, reduced, userOverride, source: 'pref' });
  };
  window.addEventListener('molastria:motion', e => {
    if (typeof e?.detail?.reduced === 'boolean') applyPref(e.detail.reduced);
    else if (typeof e?.detail?.on === 'boolean') applyPref(!e.detail.on);
    else applyPref(resolveReduced());
  });
  window.addEventListener('storage', e => {
    if (e && e.key !== null && e.key !== 'molastria-motion') return;
    const v = e && e.key === 'molastria-motion' ? e.newValue : readStored();
    applyPref(v === 'off' ? true : v === 'on' ? false : !!(mq && mq.matches));
  });
  mq?.addEventListener?.('change', () => {
    const st = readStored();
    if (st === 'off' || st === 'on' || document.documentElement?.dataset?.motion === 'off') return;
    applyPref(!!mq.matches);
  });
  if (opts && opts.container) { opts.container.appendChild(btn); opts.container.appendChild(statusEl); }
  return { button: btn, statusEl, isPaused: () => paused, isReduced: () => reduced };
}
const modeRotBar = document.querySelector('[data-rot-target="modeCv"]');
const modeMotionOpts = {
  container: modeRotBar,
  onChange(st) {
    if (st.paused) stopModeAnim();
    else startModeAnim();
  },
};
const modeMotion = window.MolAstriaWidgets?.motionControl
  ? window.MolAstriaWidgets.motionControl(modeMotionOpts)
  : createFallbackMotion(modeMotionOpts);
if (typeof IntersectionObserver === 'function' && $('modeCv')) {
  new IntersectionObserver(entries => {
    const e = entries[entries.length - 1];
    modeInView = !!(e && (e.isIntersecting || e.intersectionRatio > 0));
    if (!modeInView) stopModeAnim();
    else if (!document.hidden && !modeMotion.isPaused()) { modeLastT = null; startModeAnim(); }
  }, { threshold: 0 }).observe($('modeCv'));
}
if (typeof document.addEventListener === 'function') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopModeAnim();
    else if (modeInView && !modeMotion.isPaused()) { modeLastT = null; startModeAnim(); }
  });
}
function redrawModeStatic() {
  const r = S.res;
  if (!r || !r.freq || !$('view-es').classList.contains('on')) return;
  drawMode(Math.sin(modePhase));
}
function startModeAnim() {
  const r = S.res;
  if (!r || !r.freq || !$('view-es').classList.contains('on')) return;
  if (modeMotion.isPaused()) {
    stopModeAnim();
    drawMode(Math.sin(modePhase));
    return;
  }
  if (!isModeVisible()) {
    stopModeAnim();
    return;
  }
  if (!modeRAF) {
    modeLastT = null;
    modeRAF = requestAnimationFrame(modeFrame);
  }
}
function stopModeAnim() {
  if (modeRAF) cancelAnimationFrame(modeRAF);
  modeRAF = null;
  modeLastT = null;
}
function modeFrame(t) {
  modeRAF = null;
  const r = S.res;
  if (!r || !r.freq || !$('view-es').classList.contains('on') || modeMotion.isPaused() || !isModeVisible()) return;
  if (modeLastT !== null) modePhase = (modePhase + (t - modeLastT) / 1000 * 2 * Math.PI * 0.7) % (2 * Math.PI);
  modeLastT = t;
  drawMode(Math.sin(modePhase));
  modeRAF = requestAnimationFrame(modeFrame);
}`,
  "#modeCv motion control, visibility pausing, and phase gating",
);

html = patchAny(
  html,
  [
    `(function () {
  const cv = $('modeCv');
  let last = null;
  cv.addEventListener('pointerdown', e => { last = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', e => {
    if (!last || !modeR) return;
    const dx = e.clientX - last[0], dy = e.clientY - last[1];
    last = [e.clientX, e.clientY];
    modeR = matMul3(matMul3(rotY(dx * 0.012), rotX(dy * 0.012)), modeR);
  });
  const up = () => { last = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
})();

// ============================================================ 量子计算页`,
    `(function () {
  const cv = $('modeCv');
  let last = null;
  cv.addEventListener('pointerdown', e => { last = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', e => {
    if (!last || !modeR) return;
    const dx = e.clientX - last[0], dy = e.clientY - last[1];
    last = [e.clientX, e.clientY];
    modeR = matMul3(matMul3(rotY(dx * 0.012), rotX(dy * 0.012)), modeR);
  });
  const up = () => { last = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  const step = (dx, dy, reset) => {
    if (reset) { modeR = matMul3(rotX(0.45), rotY(-0.5)); return; }
    if (!modeR) return;
    modeR = matMul3(matMul3(rotY(dx), rotX(dy)), modeR);
  };
  cv.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-0.2, 0, false); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(0.2, 0, false); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(0, -0.2, false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); step(0, 0.2, false); }
    else if (e.key === 'r' || e.key === 'R' || e.key === '0') { e.preventDefault(); step(0, 0, true); }
  });
  const bar = document.querySelector('[data-rot-target="modeCv"]');
  if (bar) bar.addEventListener('click', e => {
    const b = e.target.closest('button[data-rot]'); if (!b) return;
    const d = b.dataset.rot;
    if (d === 'left') step(-0.25, 0, false); else if (d === 'right') step(0.25, 0, false);
    else if (d === 'up') step(0, -0.25, false); else if (d === 'down') step(0, 0.25, false);
    else if (d === 'reset') step(0, 0, true);
  });
})();

// ============================================================ 量子计算页`,
    `(function () {
  const cv = $('modeCv');
  let last = null;
  cv.addEventListener('pointerdown', e => { last = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', e => {
    if (!last || !modeR) return;
    const dx = e.clientX - last[0], dy = e.clientY - last[1];
    last = [e.clientX, e.clientY];
    modeR = matMul3(matMul3(rotY(dx * 0.012), rotX(dy * 0.012)), modeR);
    if (modeMotion.isPaused()) redrawModeStatic();
  });
  const up = () => { last = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  const step = (dx, dy, reset) => {
    if (reset) { modeR = matMul3(rotX(0.45), rotY(-0.5)); if (modeMotion.isPaused()) redrawModeStatic(); return; }
    if (!modeR) return;
    modeR = matMul3(matMul3(rotY(dx), rotX(dy)), modeR);
    if (modeMotion.isPaused()) redrawModeStatic();
  };
  cv.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-0.2, 0, false); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(0.2, 0, false); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(0, -0.2, false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); step(0, 0.2, false); }
    else if (e.key === 'r' || e.key === 'R' || e.key === '0') { e.preventDefault(); step(0, 0, true); }
  });
  const bar = document.querySelector('[data-rot-target="modeCv"]');
  if (bar) bar.addEventListener('click', e => {
    const b = e.target.closest('button[data-rot]'); if (!b) return;
    const d = b.dataset.rot;
    if (d === 'left') step(-0.25, 0, false); else if (d === 'right') step(0.25, 0, false);
    else if (d === 'up') step(0, -0.25, false); else if (d === 'down') step(0, 0.25, false);
    else if (d === 'reset') step(0, 0, true);
  });
  $('modeAmp').addEventListener('input', () => { if (modeMotion.isPaused()) redrawModeStatic(); });
  $('modeArrows').addEventListener('change', () => { if (modeMotion.isPaused()) redrawModeStatic(); });
})();

// ============================================================ 量子计算页`,
  ],
  `(function () {
  const cv = $('modeCv');
  let last = null, raf = null, rafToken = 0;
  const cancelDraw = () => {
    rafToken++;
    if (raf !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      raf = null;
    }
  };
  const scheduleDraw = () => {
    if (typeof requestAnimationFrame !== 'function') { if (modeMotion.isPaused()) redrawModeStatic(); return; }
    if (raf !== null) return;
    const token = ++rafToken;
    raf = requestAnimationFrame(() => {
      if (token !== rafToken) return;
      raf = null;
      if (modeMotion.isPaused()) redrawModeStatic();
    });
  };
  cv.addEventListener('pointerdown', e => { last = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', e => {
    if (!last || !modeR) return;
    const dx = e.clientX - last[0], dy = e.clientY - last[1];
    last = [e.clientX, e.clientY];
    modeR = matMul3(matMul3(rotY(dx * 0.012), rotX(dy * 0.012)), modeR);
    if (modeMotion.isPaused()) scheduleDraw();
  });
  const up = () => { last = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  const step = (dx, dy, reset) => {
    cancelDraw();
    if (reset) { modeR = matMul3(rotX(0.45), rotY(-0.5)); if (modeMotion.isPaused()) redrawModeStatic(); return; }
    if (!modeR) return;
    modeR = matMul3(matMul3(rotY(dx), rotX(dy)), modeR);
    if (modeMotion.isPaused()) redrawModeStatic();
  };
  cv.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-0.2, 0, false); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(0.2, 0, false); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(0, -0.2, false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); step(0, 0.2, false); }
    else if (e.key === 'r' || e.key === 'R' || e.key === '0') { e.preventDefault(); step(0, 0, true); }
  });
  const bar = document.querySelector('[data-rot-target="modeCv"]');
  if (bar) bar.addEventListener('click', e => {
    const b = e.target.closest('button[data-rot]'); if (!b) return;
    const d = b.dataset.rot;
    if (d === 'left') step(-0.25, 0, false); else if (d === 'right') step(0.25, 0, false);
    else if (d === 'up') step(0, -0.25, false); else if (d === 'down') step(0, 0.25, false);
    else if (d === 'reset') step(0, 0, true);
  });
  $('modeAmp').addEventListener('input', () => { cancelDraw(); if (modeMotion.isPaused()) redrawModeStatic(); });
  $('modeArrows').addEventListener('change', () => { cancelDraw(); if (modeMotion.isPaused()) redrawModeStatic(); });
})();

// ============================================================ 量子计算页`,
  "#modeCv keyboard/button rotation, paused redraws, and rAF coalescing",
);

html = patchAny(
  html,
  [
    `{ // 拖动旋转
  const cv = $('siCv'); let drag = null;
  cv.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', e => { if (!drag) return; QDS.rot[0] += (e.clientX - drag[0]) * 0.01; QDS.rot[1] += (e.clientY - drag[1]) * 0.01; drag = [e.clientX, e.clientY]; siDraw(); });
  const up = () => { drag = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
}`,
    `{ // 拖动旋转
  const cv = $('siCv'); let drag = null;
  cv.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', e => { if (!drag) return; QDS.rot[0] += (e.clientX - drag[0]) * 0.01; QDS.rot[1] += (e.clientY - drag[1]) * 0.01; drag = [e.clientX, e.clientY]; siDraw(); });
  const up = () => { drag = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  const step = (dx, dy, reset) => {
    if (reset) { QDS.rot = [0.4, 0.35]; siDraw(); return; }
    QDS.rot[0] += dx; QDS.rot[1] += dy; siDraw();
  };
  cv.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-0.2, 0, false); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(0.2, 0, false); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(0, -0.2, false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); step(0, 0.2, false); }
    else if (e.key === 'r' || e.key === 'R' || e.key === '0') { e.preventDefault(); step(0, 0, true); }
  });
  const bar = document.querySelector('[data-rot-target="siCv"]');
  if (bar) bar.addEventListener('click', e => {
    const b = e.target.closest('button[data-rot]'); if (!b) return;
    const d = b.dataset.rot;
    if (d === 'left') step(-0.25, 0, false); else if (d === 'right') step(0.25, 0, false);
    else if (d === 'up') step(0, -0.25, false); else if (d === 'down') step(0, 0.25, false);
    else if (d === 'reset') step(0, 0, true);
  });
}`,
  ],
  `{ // 拖动旋转
  const cv = $('siCv'); let drag = null, raf = null, rafToken = 0;
  const cancelDraw = () => {
    rafToken++;
    if (raf !== null) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      raf = null;
    }
  };
  const scheduleDraw = () => {
    if (typeof requestAnimationFrame !== 'function') { siDraw(); return; }
    if (raf !== null) return;
    const token = ++rafToken;
    raf = requestAnimationFrame(() => {
      if (token !== rafToken) return;
      raf = null;
      siDraw();
    });
  };
  cv.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); cv.style.cursor = 'grabbing'; });
  cv.addEventListener('pointermove', e => { if (!drag) return; QDS.rot[0] += (e.clientX - drag[0]) * 0.01; QDS.rot[1] += (e.clientY - drag[1]) * 0.01; drag = [e.clientX, e.clientY]; scheduleDraw(); });
  const up = () => { drag = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  const step = (dx, dy, reset) => {
    cancelDraw();
    if (reset) { QDS.rot = [0.4, 0.35]; siDraw(); return; }
    QDS.rot[0] += dx; QDS.rot[1] += dy; siDraw();
  };
  cv.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-0.2, 0, false); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(0.2, 0, false); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(0, -0.2, false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); step(0, 0.2, false); }
    else if (e.key === 'r' || e.key === 'R' || e.key === '0') { e.preventDefault(); step(0, 0, true); }
  });
  const bar = document.querySelector('[data-rot-target="siCv"]');
  if (bar) bar.addEventListener('click', e => {
    const b = e.target.closest('button[data-rot]'); if (!b) return;
    const d = b.dataset.rot;
    if (d === 'left') step(-0.25, 0, false); else if (d === 'right') step(0.25, 0, false);
    else if (d === 'up') step(0, -0.25, false); else if (d === 'down') step(0, 0.25, false);
    else if (d === 'reset') step(0, 0, true);
  });
}`,
  "#siCv keyboard/button rotation and rAF coalescing",
);

// 9. Cache hot render loop state: offscreen plane/colorbar buffers, cached parent widths, and WeakMap geometry caches.
html = patchOnce(
  html,
  `function redrawPlane() {
  const pl = S.pl; if (!pl || !S.res) return;
  const { data, req, g } = pl, N = req.nx;
  const cv = $('plot'), W = Math.min(cv.parentElement.clientWidth, 620), H = W;
  const ctx = fitCanvas(cv, W, H);
  const sc = scaleFor(req.kind, data);
  const off = document.createElement('canvas'); off.width = N; off.height = N;
  const octx = off.getContext('2d'), img = octx.createImageData(N, N);`,
  `let _planeOff = null, _planeOctx = null, _planeImg = null, _planeImgN = 0, _cbarImg = null;
function redrawPlane() {
  const pl = S.pl; if (!pl || !S.res) return;
  const { data, req, g } = pl, N = req.nx;
  const cv = $('plot'), W = Math.min(canvasParentWidth(cv), 620), H = W;
  const ctx = fitCanvas(cv, W, H);
  const sc = scaleFor(req.kind, data);
  if (!_planeOff) { _planeOff = document.createElement('canvas'); _planeOctx = _planeOff.getContext('2d'); }
  if (_planeImgN !== N) { _planeOff.width = N; _planeOff.height = N; _planeImg = _planeOctx.createImageData(N, N); _planeImgN = N; }
  const off = _planeOff, octx = _planeOctx, img = _planeImg;`,
  "redrawPlane persistent offscreen buffer",
);
html = patchOnce(
  html,
  `  // 色标
  const cb = $('cbar'), cctx = cb.getContext('2d'), ci = cctx.createImageData(300, 10);`,
  `  // 色标
  const cb = $('cbar'), cctx = cb.getContext('2d');
  if (!_cbarImg) _cbarImg = cctx.createImageData(300, 10);
  const ci = _cbarImg;`,
  "redrawPlane persistent colorbar ImageData",
);
html = patchOnce(
  html,
  `function draw3D(gIn) {
  const cv = $('mol3d'), W = cv.parentElement.clientWidth, H = 250;
  const ctx = fitCanvas(cv, W, H);
  ctx.fillStyle = '#0a0d12'; ctx.fillRect(0, 0, W, H);
  const r = S.res; if (!r) return;
  const g = gIn || (g3 = planeGeom()); if (gIn) g3 = gIn;
  if (!S.R3) {
    const auto = autoPlane(r.atoms.map(a => a.r), centroid(r.atoms.map(a => a.r)));
    S.R3 = matMul3(matMul3(rotX(0.5), rotY(-0.55)), [...auto.u, ...auto.v, ...auto.n]);
  }`,
  `const _molGeomCache = new WeakMap();
function getMolGeom(atoms) {
  let g = _molGeomCache.get(atoms);
  if (g) return g;
  const N = atoms.length;
  const center = centroid(atoms.map(a => a.r));
  const bonds = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < i; j++) {
    const d = Math.hypot(...sub(atoms[i].r, atoms[j].r));
    const rc = (ELEM[atoms[i].sym] || [0, 0.8])[1] + (ELEM[atoms[j].sym] || [0, 0.8])[1];
    if (d < 1.25 * rc) bonds.push([i, j]);
  }
  g = { center, bonds };
  _molGeomCache.set(atoms, g);
  return g;
}
function draw3D(gIn) {
  const cv = $('mol3d'), W = canvasParentWidth(cv), H = 250;
  const ctx = fitCanvas(cv, W, H);
  ctx.fillStyle = '#0a0d12'; ctx.fillRect(0, 0, W, H);
  const r = S.res; if (!r) return;
  const g = gIn || (g3 = planeGeom()); if (gIn) g3 = gIn;
  const mg = getMolGeom(r.atoms);
  if (!S.R3) {
    const auto = autoPlane(r.atoms.map(a => a.r), mg.center);
    S.R3 = matMul3(matMul3(rotX(0.5), rotY(-0.55)), [...auto.u, ...auto.v, ...auto.n]);
  }`,
  "draw3D cached parent width and molecular geometry",
);
html = patchOnce(
  html,
  `  // 键与原子按深度排序
  const items = [];
  for (let i = 0; i < P.length; i++) for (let j = 0; j < i; j++) {
    const d = Math.hypot(...sub(r.atoms[i].r, r.atoms[j].r));
    const rc = (ELEM[r.atoms[i].sym] || [0, 0.8])[1] + (ELEM[r.atoms[j].sym] || [0, 0.8])[1];
    if (d < 1.25 * rc) items.push({ z: (P[i][2] + P[j][2]) / 2 - 0.01, bond: [i, j] });
  }`,
  `  // 键与原子按深度排序
  const items = [];
  for (const [i, j] of mg.bonds) items.push({ z: (P[i][2] + P[j][2]) / 2 - 0.01, bond: [i, j] });`,
  "draw3D cached bonds",
);
html = patchOnce(
  html,
  `function drawMode(s) {
  const cv = $('modeCv'), W = cv.parentElement.clientWidth, H = 300, ctx = fitCanvas(cv, W, H);
  ctx.fillStyle = '#0a0d12'; ctx.fillRect(0, 0, W, H);
  const r = S.res, md = r.freq.modes[S.mode], N = r.atoms.length;
  const dv = i => [md.disp[3 * i], md.disp[3 * i + 1], md.disp[3 * i + 2]];
  let dmax = 0; for (let i = 0; i < N; i++) dmax = Math.max(dmax, Math.hypot(...dv(i)));
  const amp = +$('modeAmp').value * 0.5 / (dmax || 1);
  const c = centroid(r.atoms.map(a => a.r));
  if (!modeR) { const ap = autoPlane(r.atoms.map(a => a.r), c); modeR = matMul3(matMul3(rotX(0.45), rotY(-0.5)), [...ap.u, ...ap.v, ...ap.n]); }
  const P0 = r.atoms.map(a => apply3(modeR, sub(a.r, c)));
  const D = r.atoms.map((a, i) => apply3(modeR, dv(i).map(v => v * amp)));
  const P = P0.map((p, i) => [p[0] + s * D[i][0], p[1] + s * D[i][1], p[2] + s * D[i][2]]);
  let mx = 0.8, my = 0.8;
  P0.forEach((p, i) => { mx = Math.max(mx, Math.abs(p[0]) + Math.abs(D[i][0]) + 0.6); my = Math.max(my, Math.abs(p[1]) + Math.abs(D[i][1]) + 0.6); });
  const sc = Math.min((W / 2 - 10) / mx, (H / 2 - 10) / my, 110);
  const X = p => W / 2 + p[0] * sc, Y = p => H / 2 - p[1] * sc;
  const items = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < i; j++) {
    const d = Math.hypot(...sub(r.atoms[i].r, r.atoms[j].r));
    const rc = (ELEM[r.atoms[i].sym] || [0, 0.8])[1] + (ELEM[r.atoms[j].sym] || [0, 0.8])[1];
    if (d < 1.25 * rc) items.push({ z: (P[i][2] + P[j][2]) / 2 - 0.01, bond: [i, j] });
  }`,
  `const _modeDmaxCache = new WeakMap();
function getModeDmax(md, N) {
  let dmax = _modeDmaxCache.get(md);
  if (dmax !== undefined) return dmax;
  dmax = 0;
  for (let i = 0; i < N; i++) dmax = Math.max(dmax, Math.hypot(md.disp[3 * i], md.disp[3 * i + 1], md.disp[3 * i + 2]));
  _modeDmaxCache.set(md, dmax);
  return dmax;
}
function drawMode(s) {
  const cv = $('modeCv'), W = canvasParentWidth(cv), H = 300, ctx = fitCanvas(cv, W, H);
  ctx.fillStyle = '#0a0d12'; ctx.fillRect(0, 0, W, H);
  const r = S.res, md = r.freq.modes[S.mode], N = r.atoms.length;
  const dv = i => [md.disp[3 * i], md.disp[3 * i + 1], md.disp[3 * i + 2]];
  const dmax = getModeDmax(md, N);
  const amp = +$('modeAmp').value * 0.5 / (dmax || 1);
  const mg = getMolGeom(r.atoms), c = mg.center;
  if (!modeR) { const ap = autoPlane(r.atoms.map(a => a.r), c); modeR = matMul3(matMul3(rotX(0.45), rotY(-0.5)), [...ap.u, ...ap.v, ...ap.n]); }
  const P0 = r.atoms.map(a => apply3(modeR, sub(a.r, c)));
  const D = r.atoms.map((a, i) => apply3(modeR, dv(i).map(v => v * amp)));
  const P = P0.map((p, i) => [p[0] + s * D[i][0], p[1] + s * D[i][1], p[2] + s * D[i][2]]);
  let mx = 0.8, my = 0.8;
  P0.forEach((p, i) => { mx = Math.max(mx, Math.abs(p[0]) + Math.abs(D[i][0]) + 0.6); my = Math.max(my, Math.abs(p[1]) + Math.abs(D[i][1]) + 0.6); });
  const sc = Math.min((W / 2 - 10) / mx, (H / 2 - 10) / my, 110);
  const X = p => W / 2 + p[0] * sc, Y = p => H / 2 - p[1] * sc;
  const items = [];
  for (const [i, j] of mg.bonds) items.push({ z: (P[i][2] + P[j][2]) / 2 - 0.01, bond: [i, j] });`,
  "drawMode cached parent width, dmax, centroid, and bonds",
);
html = patchOnce(
  html,
  `function siDraw() {
  const c = QDS.si; if (!c) return;
  const cv = $('siCv'), W = cv.parentElement.clientWidth, H = Math.min(380, Math.max(240, W * 0.8)), ctx = fitCanvas(cv, W, H);
  ctx.fillStyle = '#0a0d12'; ctx.fillRect(0, 0, W, H);
  const [a, b] = QDS.rot, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  const P = c.atoms.map(at => { const [x, y, z] = at.r, x1 = ca * x + sa * z, z1 = -sa * x + ca * z, y1 = cb * y - sb * z1, z2 = sb * y + cb * z1; return { x: x1, y: y1, z: z2, sym: at.sym }; });
  const ext = Math.max(...P.map(p => Math.hypot(p.x, p.y))) || 1, sc = (Math.min(W, H) / 2 - 18) / ext;
  const bonds = [];
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
    if (P[i].sym === 'H' && P[j].sym === 'H') continue;
    const d = Math.hypot(P[i].x - P[j].x, P[i].y - P[j].y, P[i].z - P[j].z);
    if (d < (P[i].sym === 'Si' && P[j].sym === 'Si' ? 2.6 : 1.7)) bonds.push([i, j, (P[i].z + P[j].z) / 2]);
  }
  const items = P.map((p, i) => ({ z: p.z, atom: i })).concat(bonds.map(([i, j, z]) => ({ z: z - 0.01, bond: [i, j] }))).sort((u, v) => u.z - v.z);`,
  `const _siBondCache = new WeakMap();
function getSiBonds(atoms) {
  let bonds = _siBondCache.get(atoms);
  if (bonds) return bonds;
  bonds = [];
  for (let i = 0; i < atoms.length; i++) for (let j = i + 1; j < atoms.length; j++) {
    if (atoms[i].sym === 'H' && atoms[j].sym === 'H') continue;
    const a = atoms[i].r, b = atoms[j].r;
    const d = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    if (d < (atoms[i].sym === 'Si' && atoms[j].sym === 'Si' ? 2.6 : 1.7)) bonds.push([i, j]);
  }
  _siBondCache.set(atoms, bonds);
  return bonds;
}
function siDraw() {
  const c = QDS.si; if (!c) return;
  const cv = $('siCv'), W = canvasParentWidth(cv), H = Math.min(380, Math.max(240, W * 0.8)), ctx = fitCanvas(cv, W, H);
  ctx.fillStyle = '#0a0d12'; ctx.fillRect(0, 0, W, H);
  const [a, b] = QDS.rot, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  const P = c.atoms.map(at => { const [x, y, z] = at.r, x1 = ca * x + sa * z, z1 = -sa * x + ca * z, y1 = cb * y - sb * z1, z2 = sb * y + cb * z1; return { x: x1, y: y1, z: z2, sym: at.sym }; });
  const ext = Math.max(...P.map(p => Math.hypot(p.x, p.y))) || 1, sc = (Math.min(W, H) / 2 - 18) / ext;
  const bonds = getSiBonds(c.atoms);
  const items = P.map((p, i) => ({ z: p.z, atom: i })).concat(bonds.map(([i, j]) => ({ z: (P[i].z + P[j].z) / 2 - 0.01, bond: [i, j] }))).sort((u, v) => u.z - v.z);`,
  "siDraw cached parent width and bonds",
);
html = patchAny(
  html,
  [
    `function showView(v) {
  for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.v === v);
  for (const id of ['es', 'q', 'qd', 'bench']) $('view-' + id).classList.toggle('on', id === v);
  if (v === 'es') {`,
    `function showView(v) {
  for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.v === v);
  for (const id of ['es', 'q', 'qd', 'bench']) $('view-' + id).classList.toggle('on', id === v);
  clearParentWidthCache();
  if (v === 'es') {`,
  ],
  `function showView(v) {
  for (const b of $('tabs').children) {
    const on = b.dataset.v === v;
    b.classList.toggle('on', on);
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  for (const id of ['es', 'q', 'qd', 'bench']) $('view-' + id).classList.toggle('on', id === v);
  clearParentWidthCache();
  if (v === 'es') {`,
  "showView ARIA tab sync and parent width cache invalidation",
);
html = patchOnce(
  html,
  `for (const b of $('tabs').children) b.onclick = () => showView(b.dataset.v);`,
  `for (const b of $('tabs').children) b.onclick = () => showView(b.dataset.v);
$('tabs').addEventListener('keydown', e => {
  const tabs = [...$('tabs').children];
  const i = tabs.indexOf(e.target.closest('button[role="tab"]'));
  if (i < 0) return;
  let next = -1;
  if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
  else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = tabs.length - 1;
  if (next < 0) return;
  e.preventDefault();
  showView(tabs[next].dataset.v);
  tabs[next].focus();
});`,
  "#tabs keyboard navigation",
);
html = patchOnce(
  html,
  `window.addEventListener('resize', () => {
  clearTimeout(rz);
  rz = setTimeout(() => {`,
  `window.addEventListener('resize', () => {
  clearParentWidthCache();
  clearTimeout(rz);
  rz = setTimeout(() => {
    clearParentWidthCache();`,
  "resize parent width cache invalidation",
);

// 4. WCAG 2.2 SC 2.4.1 (Bypass Blocks): add id="main" tabindex="-1" and install bilingual skip link via shared-widgets.js.
html = patchOnce(
  html,
  '<main>\n  <section class="panel">\n    <h2>结果概览 <span class="tag" id="sumTag"></span></h2>',
  '<main id="main" tabindex="-1">\n  <section class="panel">\n    <h2>结果概览 <span class="tag" id="sumTag"></span></h2>',
  "primary main landmark id/tabindex",
);
html = patchOnce(
  html,
  "const hash = (location.hash || '').slice(1);",
  "window.MolAstriaWidgets?.installSkipLink({ target: () => document.querySelector('.view.on main') || document.getElementById('main') || document.querySelector('main') });\nconst hash = (location.hash || '').slice(1);",
  "installSkipLink call",
);

// Post-copy accessibility assertions
const REQUIRED_MARKERS = [
  '<nav class="tabs" id="tabs" aria-label="计算模块" role="tablist">',
  'id="tab-es" role="tab" aria-controls="view-es" aria-selected="true" tabindex="0"',
  'id="view-es" role="tabpanel" aria-labelledby="tab-es"',
  'id="view-q" role="tabpanel" aria-labelledby="tab-q"',
  'id="view-qd" role="tabpanel" aria-labelledby="tab-qd"',
  'id="view-bench" role="tabpanel" aria-labelledby="tab-bench"',
  "b.setAttribute('aria-pressed', String(on));",
  "b.setAttribute('aria-selected', String(on));",
  "e.key === 'ArrowRight'",
  '<button type="button" class="mo-sel" style="text-align:right" aria-pressed="',
  '<script src="../../shared-widgets.js"></script>',
  '<main id="main" tabindex="-1">',
  'window.MolAstriaWidgets?.installSkipLink(',
  '<label for="offset">',
  '<label for="zoom">',
  '<label for="tdRoots">',
  '<label for="casN">',
  '<label for="casE">',
  '<label for="qNcas">',
  '<label for="pR0">',
  '<label for="pR1">',
  '<label for="pN">',
  'for="qdDr"',
  'for="qdD"',
  'for="qdS1"',
  'for="qdT1"',
  'for="qdS2"',
  'for="qdT2"',
  '<label for="gqN">',
  '<label for="gqT">',
  'id="status" role="status" aria-live="polite"',
  'class="mo-sel"',
  'data-rot-target="mol3d"',
  'data-rot-target="modeCv"',
  'data-rot-target="siCv"',
  'id="corrChart" role="img" aria-label="电子相关能对比图"',
  'id="tdChart" role="img" aria-label="激发态吸收光谱"',
  'id="optChart" role="img" aria-label="几何优化收敛曲线"',
  'id="irChart" role="img" aria-label="红外光谱图"',
  'id="plot" role="img" aria-label="轨道与电子密度切面图"',
  'id="cbar" width="300" height="10" role="img" aria-label="切面图色标"',
  'id="levels" role="img" aria-label="分子轨道能级图"',
  'id="conv" role="img" aria-label="SCF 收敛曲线"',
  'id="qVChart" role="img" aria-label="VQE 收敛曲线"',
  'id="qPChart" role="img" aria-label="量子相位估计概率分布图"',
  'id="pChart" role="img" aria-label="双原子分子势能曲线图"',
  'id="pErrChart" role="img" aria-label="相对 FCI 的能量误差曲线"',
  'id="qdBand" role="img" aria-label="量子点能带排列与 1S 包络函数图"',
  'id="qdSize" role="img" aria-label="第一激子能随核直径变化曲线"',
  'id="yuChart" role="img" aria-label="吸收峰波长与核直径经验曲线"',
  'id="gqMol" role="img" aria-label="石墨烯量子点结构与轨道波函数图"',
  'id="gqLev" role="img" aria-label="石墨烯量子点能级图"',
  'id="gqGap" role="img" aria-label="石墨烯量子点能隙随尺寸变化曲线"',
  'window.MolAstriaWidgets?.motionControl',
  'redrawModeStatic()',
  "--faint:#8592a6;",
  "#plot{display:block;width:100%;max-width:100%;height:auto;",
  "if (cv.style.width !== '100%') cv.style.width = '100%';",
  "if (cv.width !== bw) cv.width = bw;",
  "function canvasParentWidth(cv)",
  "function isModeVisible()",
  "function getMolGeom(atoms)",
  "function getModeDmax(md, N)",
  "function getSiBonds(atoms)",
];
for (const marker of REQUIRED_MARKERS) {
  if (!html.includes(marker)) {
    throw new Error(`qchem/index.html: post-copy accessibility assertion failed (missing ${marker})`);
  }
}

writeFileSync(`${out}index.html`, html);
console.log(`qchem ${version || "(no git)"} → public/qchem/app/index.html (${Math.round(html.length / 1024)} KB)`);
