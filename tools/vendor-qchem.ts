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

// 1. Add English translations for newly added accessibility labels/buttons in QCHEM_I18N_EN.
const EXTRA_I18N = `"左转": "Rotate left", "右转": "Rotate right", "上仰": "Tilt up", "下俯": "Tilt down", "重置视角": "Reset view", "3D 分子视图（方向键旋转，R 重置）": "3D molecular view (arrow keys rotate, R resets)", "简正模式 3D 视图（方向键旋转，R 重置）": "Normal mode 3D view (arrow keys rotate, R resets)", "硅纳米团簇 3D 视图（方向键旋转，R 重置）": "Silicon nanocluster 3D view (arrow keys rotate, R resets)", "视角控制": "View rotation controls", `;
if (!html.includes('"重置视角": "Reset view"')) {
  html = patchOnce(html, "window.QCHEM_I18N_EN = {", `window.QCHEM_I18N_EN = {${EXTRA_I18N}`, "QCHEM_I18N_EN additions");
}

// 2. WCAG 2.2 SC 1.4.3 (Contrast Minimum): raise --faint contrast on #151b24 from 3.06:1 to >= 5.3:1.
html = patchOnce(
  html,
  "--text:#e6edf3; --muted:#8b97a8; --faint:#5d6879;",
  "--text:#e6edf3; --muted:#8b97a8; --faint:#8592a6;",
  "faint contrast token",
);

// 3. CSS for keyboard-focusable MO row buttons and single-pointer 3D rotation toolbars.
const A11Y_CSS = `#moTable tr{cursor:pointer}
label.ck input[type="checkbox"]{width:24px;height:24px;flex:none;margin:0}
.mo-sel{background:none;border:0;color:inherit;font:inherit;padding:2px 4px;margin:-2px -4px;cursor:pointer;text-align:left;width:100%;border-radius:4px}
.mo-sel:focus-visible,.rot-bar button:focus-visible,canvas[tabindex="0"]:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.rot-bar{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
.rot-bar button{font:inherit;font-size:12px;color:var(--text);background:var(--panel2);border:1px solid var(--line);border-radius:6px;padding:3px 8px;min-height:26px;cursor:pointer}
.rot-bar button:hover{border-color:var(--accent)}`;
if (!html.includes(".rot-bar{")) {
  html = patchOnce(html, "#moTable tr{cursor:pointer}", A11Y_CSS, "a11y CSS");
}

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

// 8. Wire keyboard arrow rotation & single-pointer rotation buttons for #mol3d, #modeCv, and #siCv.
html = patchOnce(
  html,
  `  const up = () => { last = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
})();`,
  `  const up = () => { last = null; cv.style.cursor = 'grab'; };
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
  "#mol3d keyboard/button rotation",
);

html = patchOnce(
  html,
  `  const up = () => { last = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
})();

// ============================================================ 量子计算页`,
  `  const up = () => { last = null; cv.style.cursor = 'grab'; };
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
  "#modeCv keyboard/button rotation",
);

html = patchOnce(
  html,
  `  const up = () => { drag = null; cv.style.cursor = 'grab'; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
}`,
  `  const up = () => { drag = null; cv.style.cursor = 'grab'; };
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
  "#siCv keyboard/button rotation",
);

// Post-copy accessibility assertions
const REQUIRED_MARKERS = [
  '<label for="offset">',
  '<label for="zoom">',
  'id="status" role="status" aria-live="polite"',
  'class="mo-sel"',
  'data-rot-target="mol3d"',
  'data-rot-target="modeCv"',
  'data-rot-target="siCv"',
  "--faint:#8592a6;",
];
for (const marker of REQUIRED_MARKERS) {
  if (!html.includes(marker)) {
    throw new Error(`qchem/index.html: post-copy accessibility assertion failed (missing ${marker})`);
  }
}

writeFileSync(`${out}index.html`, html);
console.log(`qchem ${version || "(no git)"} → public/qchem/app/index.html (${Math.round(html.length / 1024)} KB)`);
