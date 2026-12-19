// Copies the built website of 中美·研究图谱 (a separate repository, university-science-research-network) into
// public/research-atlas/app/, where public/research-atlas/index.html shows it under the MolAstria header.
//   cd ../university-science-research-network && ./build_site.sh
//   node tools/vendor-atlas.mjs [path/to/university-science-research-network]
//   node tools/vendor-atlas.mjs --in-place
// The atlas is plain static pages with its own navigation (assets/nav.js). Inside the frame that script notices the
// MolAstria page around it: it takes the light/dark choice from the outer page and hides its own switch.
// Every copied page gets <meta name="robots" content="noindex"> (the outer page carries the SEO head).
import { cpSync, rmSync, readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const repo = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const inPlace = args.includes('--in-place');
const src = inPlace ? join(repo, 'public', 'research-atlas', 'app') : (args[0] ?? join(repo, '..', 'university-science-research-network'));
const site = inPlace ? src : join(src, '_site');
const out = join(repo, 'public', 'research-atlas', 'app');
if (!existsSync(join(site, 'index.html')) || !existsSync(join(site, 'assets', 'nav.js'))) throw new Error(`${site}: build the atlas first (./build_site.sh)`);
if (!readFileSync(join(site, 'assets', 'nav.js'), 'utf8').includes('data.embed') && !readFileSync(join(site, 'assets', 'nav.js'), 'utf8').includes('dataset.embed'))
  throw new Error('assets/nav.js has no embedded mode; update the atlas or this script');

if (!inPlace) {
  rmSync(out, { recursive: true, force: true });
  cpSync(site, out, { recursive: true });
}

function patchOnce(text, from, to, label) {
  if (text.includes(to)) return text;
  if (!text.includes(from)) throw new Error(`vendor-atlas: expected pattern for ${label} not found; update tools/vendor-atlas.mjs`);
  return text.replace(from, () => to);
}

// 1. Patch shared assets/site.css: WCAG 1.4.3 contrast tokens & WCAG 1.4.1 inline link underlines.
{
  const cssPath = join(out, 'assets', 'site.css');
  let css = readFileSync(cssPath, 'utf8');
  css = css.replace(/--muted:\s*#6b767d;/g, '--muted: #59646b;');
  css = css.replace(/--us:\s*#2a78d6;/g, '--us: #1e66c0;');
  css = css.replace(/--cn:\s*#e0542a;/g, '--cn: #c23b14;');
  css = css.replace(/--us:\s*#3987e5;/g, '--us: #5aa0f2;');
  const oldLinkRule = 'p a, li a, td a, .finding a, .scope a { text-decoration: underline; text-underline-offset: 2px; }';
  const linkRule = 'p a, li a, td a, .finding a, .scope a, .vs a { text-decoration: underline; text-underline-offset: 2px; }';
  if (css.includes(oldLinkRule)) {
    css = css.replace(oldLinkRule, linkRule);
  } else if (!css.includes(linkRule)) {
    css = patchOnce(css, 'a:hover { text-decoration: underline; }', `a:hover { text-decoration: underline; }\n${linkRule}`, 'site.css inline link underline');
  }
  writeFileSync(cssPath, css);
}

// 2. Patch assets/nav.js: contrast fallback + WCAG 2.5.7 keyboard & single-pointer reordering in sortable().
{
  const navPath = join(out, 'assets', 'nav.js');
  let nav = readFileSync(navPath, 'utf8');
  nav = nav.replace(/#6b767d/g, '#59646b');

  // Add keyboard arrow reordering (Alt+ArrowUp/Down/Left/Right) inside sortable()
  const oldDragEnd = `    box.addEventListener("dragstart", e => e.preventDefault());
  }`;
  const newDragEnd = `    box.addEventListener("dragstart", e => e.preventDefault());
    box.addEventListener("keydown", e => {
      if (!e.altKey) return;
      const delta = (e.key === "ArrowUp" || e.key === "ArrowLeft") ? -1 : (e.key === "ArrowDown" || e.key === "ArrowRight") ? 1 : 0;
      if (!delta) return;
      const it = e.target.closest(sel);
      if (!it || !box.contains(it)) return;
      const L = [...box.querySelectorAll(sel)].filter(n => n.parentNode === it.parentNode);
      const idx = L.indexOf(it), next = idx + delta;
      if (idx < 0 || next < 0 || next >= L.length) return;
      e.preventDefault();
      it.parentNode.insertBefore(it, delta < 0 ? L[next] : L[next].nextSibling);
      onEnd([...box.querySelectorAll(sel)].filter(n => n.parentNode === it.parentNode).map(n => n.dataset.key));
      const focusEl = it.matches("a,button,[tabindex]") ? it : (it.querySelector("a,button") || it);
      focusEl.focus();
    });
  }`;
  nav = patchOnce(nav, oldDragEnd, newDragEnd, 'nav.js keyboard sortable');

  // Add CSS for single-pointer move buttons in school list
  const mvCss = `.ra-sch .grip{color:var(--muted,#59646b);opacity:.55;font-size:13px;letter-spacing:-2px}
  .ra-mv-grp{display:inline-flex;gap:2px;flex:none}
  .ra-mv{border:1px solid var(--line,#dedbd2);background:var(--glass-2);color:var(--ink,#1d262c);border-radius:6px;min-width:24px;min-height:24px;padding:0;font-size:10px;line-height:1;cursor:pointer;display:inline-grid;place-items:center}
  .ra-mv:hover{border-color:var(--accent,#1f5f8b);color:var(--accent,#1f5f8b)}
  .ra-mv:disabled{opacity:.35;cursor:default}`;
  if (!nav.includes('.ra-mv-grp{')) {
    nav = patchOnce(nav, '.ra-sch .grip{color:var(--muted,#59646b);opacity:.55;font-size:13px;letter-spacing:-2px}', mvCss, 'nav.js move button CSS');
  }

  // Add single-pointer move-up / move-down buttons to schoolItems()
  const oldSchoolItems = `  function schoolItems() {
    const cs = curSchool();
    return ordered(SCHOOLS, "schools").map(([k, zh, en, cc, p]) => \`<li data-key="\${k}"\${cs && cs[0] === k ? ' aria-current="page"' : ""}><span class="fl \${cc}">\${FLAG[cc]}</span>
      <span class="nm">\${p ? \`<a href="\${R(p)}">\${zh}</a>\` : \`<a href="\${R("schools/#" + k)}">\${zh}</a>\`}<small>\${en}</small></span>
      <span class="st\${p ? " on" : ""}">\${p ? "已上线" : "建设中"}</span><span class="grip" aria-hidden="true">⋮⋮</span></li>\`).join("");
  }`;
  const newSchoolItems = `  function schoolItems() {
    const cs = curSchool(), list = ordered(SCHOOLS, "schools"), isEn = document.documentElement.lang === "en";
    return list.map(([k, zh, en, cc, p], idx) => {
      const nm = isEn ? en : zh;
      return \`<li data-key="\${k}"\${cs && cs[0] === k ? ' aria-current="page"' : ""}><span class="fl \${cc}">\${FLAG[cc]}</span>
      <span class="nm">\${p ? \`<a href="\${R(p)}">\${zh}</a>\` : \`<a href="\${R("schools/#" + k)}">\${zh}</a>\`}<small>\${en}</small></span>
      <span class="st\${p ? " on" : ""}">\${p ? "已上线" : "建设中"}</span><span class="ra-mv-grp" data-nodrag><button type="button" class="ra-mv" data-move="-1" data-nodrag aria-label="\${isEn ? "Move " + nm + " up" : "上移 " + nm}"\${idx === 0 ? " disabled" : ""}><span aria-hidden="true">▲</span></button><button type="button" class="ra-mv" data-move="1" data-nodrag aria-label="\${isEn ? "Move " + nm + " down" : "下移 " + nm}"\${idx === list.length - 1 ? " disabled" : ""}><span aria-hidden="true">▼</span></button></span><span class="grip" aria-hidden="true">⋮⋮</span></li>\`;
    }).join("");
  }`;
  nav = patchOnce(nav, oldSchoolItems, newSchoolItems, 'nav.js schoolItems move buttons');

  // Wire click handler for single-pointer move buttons in schoolPanel()
  const oldPopClick = `    pop.addEventListener("click", e => {
      if (e.target.closest("a, button")) return;
      const li = e.target.closest(".ra-sch li"); if (li) { const a = li.querySelector("a"); a && (location.href = a.href); }
    });`;
  const newPopClick = `    pop.addEventListener("click", e => {
      const mv = e.target.closest("button.ra-mv");
      if (mv) {
        e.stopPropagation();
        const li = mv.closest(".ra-sch li");
        if (!li) return;
        const delta = Number(mv.dataset.move), items = [...pop.querySelectorAll(".ra-sch li")], idx = items.indexOf(li), next = idx + delta;
        if (idx < 0 || next < 0 || next >= items.length) return;
        const key = li.dataset.key;
        li.parentNode.insertBefore(li, delta < 0 ? items[next] : items[next].nextSibling);
        save("schools", [...pop.querySelectorAll(".ra-sch li")].map(n => n.dataset.key));
        const btn = pop.querySelector(\`.ra-sch li[data-key="\${key}"] button.ra-mv[data-move="\${delta}"]\`);
        if (btn && !btn.disabled) btn.focus();
        return;
      }
      if (e.target.closest("a, button")) return;
      const li = e.target.closest(".ra-sch li"); if (li) { const a = li.querySelector("a"); a && (location.href = a.href); }
    });`;
  nav = patchOnce(nav, oldPopClick, newPopClick, 'nav.js schoolPanel move handler');

  writeFileSync(navPath, nav);
}

// 2b. Copy shared hover-optimized Sigma reducer helper into assets/school-graph.js.
const schoolGraphSrc = join(repo, 'tools', 'atlas-school-graph.js');
const schoolGraphDst = join(out, 'assets', 'school-graph.js');
cpSync(schoolGraphSrc, schoolGraphDst);

// 3. Walk all HTML pages: doctype/lang/robots + school pages + top20/cn-top20 + na-companies.
let pages = 0;
let schoolPages = 0;
const schoolPageFiles = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.html')) {
      let html = readFileSync(p, 'utf8');
      let next = html;
      if (!/^\s*<!doctype\s+html>/i.test(next)) next = `<!doctype html>\n<html lang="zh-CN">\n${next}`;
      else if (!/<html\b[^>]*\blang\s*=/i.test(next)) next = next.replace(/<html\b([^>]*)>/i, '<html lang="zh-CN"$1>');
      if (!next.includes('name="robots"')) next = next.replace(/<head>/i, '<head>\n<meta name="robots" content="noindex">');

      // The map filters need a full-size checkbox even on systems with compact native controls.
      if (p.endsWith('-quantum-chem-map/index.html')) {
        next = next.replace('.area input { margin: 0; accent-color: var(--accent); }', '.area input { width: 24px; height: 24px; flex: none; margin: 0; accent-color: var(--accent); }');
      }

      // School pages (all 33): select#colorBy label, checkbox 24x24 target size, focusable scrollable <aside>, #q aria-label,
      // and shared hover-optimized Sigma reducer helper (assets/school-graph.js).
      if (next.includes('id="colorBy"')) {
        schoolPages++;
        const relPath = relative(out, p).split(sep).join('/');
        const assetPrefix = relPath.startsWith('schools/') ? '../../assets/' : '../assets/';
        schoolPageFiles.push({ path: p, rel: relPath, assetPrefix });

        next = next.replace(
          '<h3>着色</h3>\n    <select id="colorBy">',
          '<h3><label for="colorBy">着色</label></h3>\n    <select id="colorBy" aria-label="着色方式">',
        );
        next = next.replace(
          '<input id="q" type="search" placeholder=',
          '<input id="q" type="search" aria-label="搜索教授或主题" placeholder=',
        );
        next = next.replace(
          'label{display:flex;align-items:center;gap:6px;margin:3px 0;cursor:pointer}',
          'label{display:flex;align-items:center;gap:6px;min-height:24px;margin:3px 0;cursor:pointer}\nlabel input[type=checkbox]{min-width:24px;min-height:24px;width:24px;height:24px;margin:0;padding:4px;accent-color:var(--accent);flex:none}',
        );
        next = next.replace('<aside>', '<aside tabindex="0" aria-label="筛选面板">');
        next = next.replace('<aside class="right">', '<aside class="right" tabindex="0" aria-label="节点详情">');

        next = patchOnce(
          next,
          '<script src="vendor/sigma.min.js"></script>',
          `<script src="vendor/sigma.min.js"></script>\n<script src="${assetPrefix}school-graph.js"></script>`,
          `${relPath} school-graph.js script tag`,
        );
        next = patchOnce(
          next,
          'el.querySelectorAll("input").forEach(i => i.onchange = () => { i.checked ? set.add(i.dataset.k) : set.delete(i.dataset.k); refresh(); });',
          'el.querySelectorAll("input").forEach(i => i.onchange = () => { i.checked ? set.add(i.dataset.k) : set.delete(i.dataset.k); graphCtrl.updateFilters(); });',
          `${relPath} filter onchange cache rebuild`,
        );
        next = patchOnce(
          next,
          'function refresh(){ if (renderer) renderer.refresh(); }',
          'const graphCtrl = createSchoolGraph({state, visible, nodeColor});\nfunction refresh(){ graphCtrl.refresh(); }',
          `${relPath} graphCtrl initialization`,
        );
        next = patchOnce(
          next,
          'if (renderer) { renderer.kill(); renderer = null; }',
          'if (renderer) { graphCtrl.detach(); renderer.kill(); renderer = null; }',
          `${relPath} graphCtrl detach on kill`,
        );
        next = patchOnce(
          next,
          'state.hover = null; state.sel = null;\n  renderer = new Sigma(graph, $("#graph"), {',
          'state.hover = null; state.sel = null;\n  graphCtrl.setGraph(graph);\n  renderer = new Sigma(graph, $("#graph"), {',
          `${relPath} graphCtrl setGraph`,
        );
        const oldReducers = `    nodeReducer: (n, a) => {
      const r = {...a, color: nodeColor(a)};
      if (!visible(n, a)) { r.hidden = true; return r; }
      const focus = state.hover || state.sel;
      if (focus && n !== focus && !graph.areNeighbors(n, focus)) { r.color = "#cbd5e166"; r.label = ""; r.zIndex = 0; }
      else if (focus) { r.zIndex = 2; r.forceLabel = a.kind !== "paper" || n === focus; }
      if (n === state.sel) { r.highlighted = true; }
      return r;
    },
    edgeReducer: (e, a) => {
      const r = {...a};
      const [s, t] = graph.extremities(e);
      if (!state.ekind.has(a.kind) || !visible(s, graph.getNodeAttributes(s)) || !visible(t, graph.getNodeAttributes(t))) { r.hidden = true; return r; }
      const focus = state.hover || state.sel;
      if (focus && s !== focus && t !== focus) r.hidden = true;
      else if (focus) r.size = (a.size||0.5) * 1.6;
      return r;
    }
  });
  renderer.on("enterNode", ({node}) => { state.hover = node; refresh(); });
  renderer.on("leaveNode", () => { state.hover = null; refresh(); });
  renderer.on("clickNode", ({node}) => select(node));
  renderer.on("clickStage", () => { state.sel = null; refresh(); });`;
        const newReducers = `    nodeReducer: graphCtrl.nodeReducer,
    edgeReducer: graphCtrl.edgeReducer
  });
  graphCtrl.setRenderer(renderer);
  renderer.on("enterNode", ({node}) => { graphCtrl.setHover(node); });
  renderer.on("leaveNode", () => { graphCtrl.setHover(null); });
  renderer.on("clickNode", ({node}) => select(node));
  renderer.on("clickStage", () => { graphCtrl.setSelection(null); });`;
        next = patchOnce(next, oldReducers, newReducers, `${relPath} Sigma reducers and hover handlers`);
        next = patchOnce(
          next,
          'state.sel = n; refresh(); if (zoom) focusNode(n);',
          'graphCtrl.setSelection(n); if (zoom) focusNode(n);',
          `${relPath} select state update`,
        );
      }

      // top20 & cn-top20: raise .pc .rk and .dh .big contrast from var(--line) to var(--muted).
      if (p.endsWith('/top20/index.html') || p.endsWith('/cn-top20/index.html')) {
        next = next.replace(
          '.pc .rk { position: absolute; top: 12px; right: 14px; font: 900 26px var(--display); color: var(--line); }',
          '.pc .rk { position: absolute; top: 12px; right: 14px; font: 900 26px var(--display); color: var(--muted); }',
        );
        next = next.replace(
          '.dh .big { font: 900 72px/1 var(--display); color: var(--line); }',
          '.dh .big { font: 900 72px/1 var(--display); color: var(--muted); }',
        );
      }

      // na-companies: native <button type="button"> inside sortable <th> with aria-sort synchronization.
      if (p.endsWith('/na-companies/index.html')) {
        const oldThCss = 'table.sortable th{cursor:pointer} table.sortable th:hover{color:var(--accent)}';
        const newThCss = 'table.sortable th{padding:0} table.sortable th button.th-sort{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:4px;width:100%;padding:8px 12px;cursor:pointer;color:inherit;font:inherit;text-align:inherit} table.sortable th.n button.th-sort{justify-content:flex-end} table.sortable th button.th-sort:hover{color:var(--accent)} table.sortable th button.th-sort:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}';
        next = patchOnce(next, oldThCss, newThCss, 'na-companies th-sort CSS');

        const oldSortJs = `  // sortable tables
  document.querySelectorAll('table.sortable').forEach(tb=>{tb.querySelectorAll('th').forEach((th,i)=>th.addEventListener('click',()=>{
    const body=tb.tBodies[0],rows=[...body.rows],dir=th.dataset.dir==='d'?1:-1;th.dataset.dir=dir===1?'a':'d';
    const val=r=>{const c=r.cells[i];if(c.dataset.v!==undefined)return +c.dataset.v;const t=c.textContent.trim();const n=parseFloat(t.replace(/[^0-9.\\-]/g,''));return th.classList.contains('n')&&!isNaN(n)?n:t;};
    rows.sort((a,b)=>{const x=val(a),y=val(b);return (x>y?1:x<y?-1:0)*dir;});rows.forEach(r=>body.appendChild(r));}));});`;
        const newSortJs = `  // sortable tables (native <button> inside <th> with aria-sort per WCAG 2.1.1 / G202)
  document.querySelectorAll('table.sortable').forEach(tb=>{
    const ths=[...tb.querySelectorAll('th')];
    ths.forEach((th,i)=>{
      th.setAttribute('aria-sort','none');
      let btn=th.querySelector('button.th-sort');
      if(!btn){
        btn=document.createElement('button');
        btn.type='button';
        btn.className='th-sort';
        while(th.firstChild)btn.appendChild(th.firstChild);
        th.appendChild(btn);
      }
      btn.addEventListener('click',()=>{
        const body=tb.tBodies[0],rows=[...body.rows],dir=th.dataset.dir==='d'?1:-1;
        ths.forEach(h=>{delete h.dataset.dir;h.setAttribute('aria-sort','none');});
        th.dataset.dir=dir===1?'a':'d';
        th.setAttribute('aria-sort',dir===1?'ascending':'descending');
        const val=r=>{const c=r.cells[i];if(c.dataset.v!==undefined)return +c.dataset.v;const t=c.textContent.trim();const n=parseFloat(t.replace(/[^0-9.\\-]/g,''));return th.classList.contains('n')&&!isNaN(n)?n:t;};
        rows.sort((a,b)=>{const x=val(a),y=val(b);return (x>y?1:x<y?-1:0)*dir;});
        rows.forEach(r=>body.appendChild(r));
      });
    });
  });`;
        next = patchOnce(next, oldSortJs, newSortJs, 'na-companies sortable button JS');
      }

      if (next !== html) writeFileSync(p, next);
      pages++;
    }
  }
};
walk(out);

// 4. Post-copy accessibility validation pass.
function verifyAtlasA11y() {
  const siteCss = readFileSync(join(out, 'assets', 'site.css'), 'utf8');
  if (siteCss.includes('#6b767d') || siteCss.includes('#2a78d6') || siteCss.includes('#e0542a') || siteCss.includes('#3987e5')) {
    throw new Error('vendor-atlas: low-contrast color token still present in assets/site.css');
  }
  if (!siteCss.includes('text-decoration: underline; text-underline-offset: 2px;')) {
    throw new Error('vendor-atlas: missing inline link underline rule in assets/site.css');
  }
  const navJs = readFileSync(join(out, 'assets', 'nav.js'), 'utf8');
  if (!navJs.includes('button.ra-mv') || !navJs.includes('e.altKey')) {
    throw new Error('vendor-atlas: missing keyboard/single-pointer reordering controls in assets/nav.js');
  }
  const companies = readFileSync(join(out, 'na-companies', 'index.html'), 'utf8');
  if (!companies.includes("btn.className='th-sort'") || !companies.includes("th.setAttribute('aria-sort'")) {
    throw new Error('vendor-atlas: missing accessible sortable table headers in na-companies/index.html');
  }
  for (const rel of ['top20/index.html', 'cn-top20/index.html']) {
    const t = readFileSync(join(out, rel), 'utf8');
    if (t.includes('.pc .rk { position: absolute; top: 12px; right: 14px; font: 900 26px var(--display); color: var(--line); }')) {
      throw new Error(`vendor-atlas: low-contrast .pc .rk still present in ${rel}`);
    }
  }
  const uoft = readFileSync(join(out, 'uoft', 'index.html'), 'utf8');
  if (!uoft.includes('<label for="colorBy">') || !uoft.includes('min-width:24px;min-height:24px')) {
    throw new Error('vendor-atlas: missing school page label or 24px target size in uoft/index.html');
  }
  if (!existsSync(schoolGraphDst) || readFileSync(schoolGraphDst, 'utf8') !== readFileSync(schoolGraphSrc, 'utf8')) {
    throw new Error('vendor-atlas: assets/school-graph.js is missing or out of sync with tools/atlas-school-graph.js');
  }
  if (schoolPages < 33 || schoolPageFiles.length < 33) {
    throw new Error(`vendor-atlas: expected at least 33 school pages, found ${schoolPages}`);
  }
  for (const { path: pagePath, rel, assetPrefix } of schoolPageFiles) {
    const html = readFileSync(pagePath, 'utf8');
    const expectedScript = `<script src="${assetPrefix}school-graph.js"></script>`;
    if (!html.includes(expectedScript)) {
      throw new Error(`vendor-atlas: missing ${expectedScript} in ${rel}`);
    }
    if (
      !html.includes('createSchoolGraph({state, visible, nodeColor})') ||
      !html.includes('nodeReducer: graphCtrl.nodeReducer') ||
      !html.includes('edgeReducer: graphCtrl.edgeReducer') ||
      !html.includes('graphCtrl.setHover(') ||
      !html.includes('graphCtrl.updateFilters()')
    ) {
      throw new Error(`vendor-atlas: incomplete school-graph.js wiring in ${rel}`);
    }
    if (html.includes('graph.areNeighbors(') || html.includes('graph.extremities(')) {
      throw new Error(`vendor-atlas: uncached reducer lookup still present in ${rel}`);
    }
  }
}
verifyAtlasA11y();

let commit = '';
if (!inPlace) {
  try { commit = execFileSync('git', ['-C', src, 'rev-parse', '--short', 'HEAD']).toString().trim(); } catch { /* not a git checkout */ }
  writeFileSync(join(out, 'VERSION.txt'), `中美·研究图谱 https://github.com/FelixJiashengFu/university-science-research-network ${commit}\ncopied by tools/vendor-atlas.mjs\n`);
} else {
  const ver = existsSync(join(out, 'VERSION.txt')) ? readFileSync(join(out, 'VERSION.txt'), 'utf8') : '';
  commit = (ver.split('\n')[0] || '').trim().split(/\s+/).pop() || '';
}
const size = (dir) => readdirSync(dir, { withFileTypes: true }).reduce((t, e) => t + (e.isDirectory() ? size(join(dir, e.name)) : statSync(join(dir, e.name)).size), 0);
console.log(`research atlas ${commit} → public/research-atlas/app/ (${pages} pages, ${schoolPages} school pages, ${(size(out) / 1048576).toFixed(1)} MB)`);
