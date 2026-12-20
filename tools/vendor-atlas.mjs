// Copies the built website of 中美·研究图谱 (a separate repository, university-science-research-network) into
// public/research-atlas/app/, where public/research-atlas/index.html shows it under the MolAstria header.
//   cd ../university-science-research-network && ./build_site.sh
//   node tools/vendor-atlas.mjs [path/to/university-science-research-network]
//   node tools/vendor-atlas.mjs --in-place
// The atlas is plain static pages with its own navigation (assets/nav.js). Inside the frame that script notices the
// MolAstria page around it: it takes the light/dark choice from the outer page and hides its own switch.
// Every copied page gets <meta name="robots" content="noindex"> (the outer page carries the SEO head).
import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

export const QUANTUM_CHEM_MAPS = ['na-quantum-chem-map', 'cn-quantum-chem-map'];
export const SLIM_NODE_FIELDS = ['id', 'n', 'i', 'a', 'np'];
export const DETAIL_NODE_FIELDS = ['h', 'orcid', 'kw', 'top', 'rec', 'y0', 'y1'];
export const UNUSED_NODE_FIELDS = ['ac', 'cit', 'deg'];
export const DETAIL_SHARD_COUNT = 32;

export function detailBucket(id) {
  if (typeof id !== 'string' || !/^A\d+$/.test(id)) {
    throw new Error(`vendor-atlas: unexpected professor id "${id}"`);
  }
  return String(Number(id.slice(1)) % DETAIL_SHARD_COUNT).padStart(2, '0');
}

export function splitQuantumChemMapData(appDir, { inPlace = false } = {}) {
  let splitCount = 0;
  for (const mapDir of QUANTUM_CHEM_MAPS) {
    const dataDir = join(appDir, mapDir, 'data');
    const netPath = join(dataDir, 'network.json');
    const detailsDir = join(dataDir, 'details');
    const net = JSON.parse(readFileSync(netPath, 'utf8'));
    if (!Array.isArray(net.nodes)) {
      throw new Error(`vendor-atlas: ${mapDir}/data/network.json is missing nodes array`);
    }
    const hasDetailOrUnused = net.nodes.some(
      (n) => DETAIL_NODE_FIELDS.some((k) => k in n) || UNUSED_NODE_FIELDS.some((k) => k in n),
    );
    if (inPlace && !hasDetailOrUnused && existsSync(detailsDir)) {
      continue;
    }
    if (!hasDetailOrUnused) {
      if (existsSync(detailsDir)) continue;
      throw new Error(`vendor-atlas: ${mapDir}/data/network.json is already slim but data/details/ is missing`);
    }

    const shards = Array.from({ length: DETAIL_SHARD_COUNT }, () => ({}));
    const slimNodes = net.nodes.map((n) => {
      const bucket = Number(detailBucket(n.id));
      const detail = {};
      for (const k of DETAIL_NODE_FIELDS) {
        if (n[k] !== undefined) detail[k] = n[k];
      }
      shards[bucket][n.id] = detail;
      const slim = {};
      for (const k of SLIM_NODE_FIELDS) {
        if (n[k] !== undefined) slim[k] = n[k];
      }
      return slim;
    });

    rmSync(detailsDir, { recursive: true, force: true });
    mkdirSync(detailsDir, { recursive: true });
    for (let i = 0; i < DETAIL_SHARD_COUNT; i++) {
      const file = `${String(i).padStart(2, '0')}.json`;
      writeFileSync(join(detailsDir, file), JSON.stringify(shards[i]));
    }
    const slimNet = { meta: net.meta, inst: net.inst, nodes: slimNodes, edges: net.edges };
    writeFileSync(netPath, JSON.stringify(slimNet));
    splitCount++;
  }
  return splitCount;
}

export function patchQuantumChemMapHtml(html, mapDir) {
  let next = html.replace(
    '.area input { margin: 0; accent-color: var(--accent); }',
    '.area input { width: 24px; height: 24px; flex: none; margin: 0; accent-color: var(--accent); }',
  );
  if (next.includes('function loadDetail(id)')) return next;

  const isCn = mapDir.endsWith('cn-quantum-chem-map') || mapDir.endsWith('cn-quantum-chem-map/index.html');
  const whereLine = isCn
    ? '    <h2>${esc(n.n)}</h2><div class="where">${esc(I.n)}${I.en && I.en !== I.n ? " · " + esc(I.en) : ""} · ${esc([I.city, I.reg].filter(Boolean).join(", "))}${I.cc === "HK" ? " · 香港" : I.cc === "MO" ? " · 澳门" : ""}</div>'
    : '    <h2>${esc(n.n)}</h2><div class="where">${esc(I.n)} · ${esc([I.city, I.reg].filter(Boolean).join(", "))}${I.cc === "CA" ? " · 加拿大" : " · 美国"}</div>';

  const oldSelect = `const card = document.getElementById("card");
function select(n, fly) {
  sel = n || null;
  if (!n) { card.hidden = true; draw(); return; }
  const I = inst[n.i], co = (adj[n.id] || []).slice().sort((a, b) => b[1] - a[1]);
  card.hidden = false;
  card.innerHTML = \`<div class="hd"><button class="close" id="cls" aria-label="关闭">×</button>
${whereLine}
    <span class="chip"><span class="dot" style="background:var(--a-\${n.a})"></span>\${AREA_NAME[n.a]}</span>
    <div class="kv"><div><b>\${n.np}</b>相关论文 \${n.y0}–\${n.y1}</div><div><b>\${n.h ?? "—"}</b>h 指数</div><div><b>\${co.length}</b>网内合作者</div></div>
    <div class="links"><a href="https://openalex.org/\${n.id}" target="_blank" rel="noopener">OpenAlex 档案</a>\${n.orcid ? \`<a href="https://orcid.org/\${esc(n.orcid)}" target="_blank" rel="noopener">ORCID</a>\` : ""}\${I.url ? \`<a href="\${esc(I.url)}" target="_blank" rel="noopener">学校主页</a>\` : ""}
    <a href="https://scholar.google.com/scholar?q=\${encodeURIComponent('author:"' + n.n + '"')}" target="_blank" rel="noopener">Google Scholar</a></div></div>
    <div class="body">
      \${n.kw.length ? \`<div><div class="label">主要研究主题</div><div class="note" style="font-size:12px;color:var(--ink)">\${n.kw.map(esc).join(" · ")}</div></div>\` : ""}
      <div><div class="label">主要论文（按被引排序）</div>\${n.top.map(paperHTML).join("")}</div>
      \${n.rec.length ? \`<div><div class="label">近期论文</div>\${n.rec.map(paperHTML).join("")}</div>\` : ""}
      \${co.length ? \`<div><div class="label">网内合作者（共同论文数）</div><div class="collab">\${co.slice(0, 40).map(([id, k]) => \`<button data-id="\${id}"><span class="dot" style="background:var(--a-\${byId[id].a})"></span>\${esc(byId[id].n)}<span class="n">\${k}</span></button>\`).join("")}</div></div>\` : ""}
    </div>\`;
  card.querySelector("#cls").onclick = () => select(null);
  card.querySelectorAll(".collab button").forEach(b => b.onclick = () => select(byId[b.dataset.id], true));
  if (fly) flyTo(n.bx, n.by, Math.max(T.k, 6)); else draw();
}`;

  const newSelect = `const card = document.getElementById("card");
const detailCache = new Map();
let selSeq = 0;
function loadDetail(id) {
  const b = String(Number(id.slice(1)) % 32).padStart(2, "0");
  let p = detailCache.get(b);
  if (!p) {
    p = fetch(\`data/details/\${b}.json\`).then(r => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).catch(err => {
      detailCache.delete(b);
      throw err;
    });
    detailCache.set(b, p);
  }
  return p.then(shard => {
    const d = shard && shard[id];
    if (!d) throw new Error("Missing detail for " + id);
    return d;
  });
}
function select(n, fly) {
  const seq = ++selSeq;
  sel = n || null;
  if (!n) { card.hidden = true; draw(); return; }
  const I = inst[n.i], co = (adj[n.id] || []).slice().sort((a, b) => b[1] - a[1]);
  card.hidden = false;
  card.innerHTML = \`<div class="hd"><button class="close" id="cls" aria-label="关闭">×</button>
${whereLine}
    <span class="chip"><span class="dot" style="background:var(--a-\${n.a})"></span>\${AREA_NAME[n.a]}</span>
    <div class="kv"><div><b>\${n.np}</b>相关论文 <span class="kv-yr">…</span></div><div><b class="kv-h">…</b>h 指数</div><div><b>\${co.length}</b>网内合作者</div></div>
    <div class="links"><a href="https://openalex.org/\${n.id}" target="_blank" rel="noopener">OpenAlex 档案</a>\${I.url ? \`<a href="\${esc(I.url)}" target="_blank" rel="noopener">学校主页</a>\` : ""}
    <a href="https://scholar.google.com/scholar?q=\${encodeURIComponent('author:"' + n.n + '"')}" target="_blank" rel="noopener">Google Scholar</a></div></div>
    <div class="body">
      <div class="detail-slot" style="display:contents"><div class="note">正在载入论文与指标…</div></div>
      \${co.length ? \`<div><div class="label">网内合作者（共同论文数）</div><div class="collab">\${co.slice(0, 40).map(([id, k]) => \`<button data-id="\${id}"><span class="dot" style="background:var(--a-\${byId[id].a})"></span>\${esc(byId[id].n)}<span class="n">\${k}</span></button>\`).join("")}</div></div>\` : ""}
    </div>\`;
  card.querySelector("#cls").onclick = () => select(null);
  card.querySelectorAll(".collab button").forEach(b => b.onclick = () => select(byId[b.dataset.id], true));
  if (fly) flyTo(n.bx, n.by, Math.max(T.k, 6)); else draw();
  const yrEl = card.querySelector(".kv-yr"), hEl = card.querySelector(".kv-h"), linksEl = card.querySelector(".links"), slotEl = card.querySelector(".detail-slot");
  function loadIntoCard() {
    if (selSeq !== seq || sel !== n) return;
    yrEl.textContent = "…";
    hEl.textContent = "…";
    slotEl.innerHTML = '<div class="note">正在载入论文与指标…</div>';
    loadDetail(n.id).then(d => {
      if (selSeq !== seq || sel !== n) return;
      yrEl.textContent = \`\${d.y0}–\${d.y1}\`;
      hEl.textContent = d.h ?? "—";
      if (d.orcid && !linksEl.querySelector("a[data-orcid]")) {
        linksEl.firstElementChild.insertAdjacentHTML("afterend", \`<a data-orcid href="https://orcid.org/\${esc(d.orcid)}" target="_blank" rel="noopener">ORCID</a>\`);
      }
      slotEl.innerHTML = \`\${d.kw && d.kw.length ? \`<div><div class="label">主要研究主题</div><div class="note" style="font-size:12px;color:var(--ink)">\${d.kw.map(esc).join(" · ")}</div></div>\` : ""}
      <div><div class="label">主要论文（按被引排序）</div>\${(d.top || []).map(paperHTML).join("")}</div>
      \${d.rec && d.rec.length ? \`<div><div class="label">近期论文</div>\${d.rec.map(paperHTML).join("")}</div>\` : ""}\`;
    }).catch(() => {
      if (selSeq !== seq || sel !== n) return;
      yrEl.textContent = "—";
      hEl.textContent = "—";
      slotEl.innerHTML = '<div class="note">论文与指标载入失败。<button type="button" class="retry" style="margin-left:8px;padding:2px 8px;border:1px solid var(--line);border-radius:6px;background:var(--land);color:var(--ink);font:inherit;cursor:pointer">重试</button></div>';
      slotEl.querySelector(".retry").onclick = loadIntoCard;
    });
  }
  loadIntoCard();
}`;

  return patchOnce(next, oldSelect, newSelect, `${mapDir} select(n, fly) lazy detail shard`);
}

export function verifyQuantumChemMapSplits(appDir) {
  const forbidden = [...DETAIL_NODE_FIELDS, ...UNUSED_NODE_FIELDS];
  for (const mapDir of QUANTUM_CHEM_MAPS) {
    const mapRoot = join(appDir, mapDir);
    const netPath = join(mapRoot, 'data', 'network.json');
    const detailsDir = join(mapRoot, 'data', 'details');
    const net = JSON.parse(readFileSync(netPath, 'utf8'));
    if (!Array.isArray(net.nodes) || net.nodes.length === 0) {
      throw new Error(`vendor-atlas: ${mapDir}/data/network.json has no nodes`);
    }
    const nodeIds = new Set();
    for (const n of net.nodes) {
      for (const k of forbidden) {
        if (k in n) {
          throw new Error(`vendor-atlas: slim ${mapDir}/data/network.json must omit "${k}" (found on ${n.id})`);
        }
      }
      for (const k of SLIM_NODE_FIELDS) {
        if (!(k in n)) {
          throw new Error(`vendor-atlas: slim ${mapDir}/data/network.json is missing required field "${k}" on ${n.id}`);
        }
      }
      nodeIds.add(n.id);
    }

    const shards = new Map();
    for (let i = 0; i < DETAIL_SHARD_COUNT; i++) {
      const b = String(i).padStart(2, '0');
      const shardPath = join(detailsDir, `${b}.json`);
      if (!existsSync(shardPath)) {
        throw new Error(`vendor-atlas: missing detail shard ${mapDir}/data/details/${b}.json`);
      }
      const shard = JSON.parse(readFileSync(shardPath, 'utf8'));
      if (!shard || typeof shard !== 'object' || Array.isArray(shard)) {
        throw new Error(`vendor-atlas: invalid detail shard ${mapDir}/data/details/${b}.json`);
      }
      for (const id of Object.keys(shard)) {
        if (!nodeIds.has(id)) {
          throw new Error(`vendor-atlas: orphan detail id "${id}" in ${mapDir}/data/details/${b}.json`);
        }
        if (detailBucket(id) !== b) {
          throw new Error(`vendor-atlas: misplaced detail id "${id}" in ${mapDir}/data/details/${b}.json`);
        }
      }
      shards.set(b, shard);
    }

    for (const n of net.nodes) {
      const b = detailBucket(n.id);
      const shard = shards.get(b);
      if (!Object.prototype.hasOwnProperty.call(shard, n.id)) {
        throw new Error(`vendor-atlas: professor "${n.id}" missing from ${mapDir}/data/details/${b}.json`);
      }
    }

    const htmlPath = join(mapRoot, 'index.html');
    if (existsSync(htmlPath)) {
      const html = readFileSync(htmlPath, 'utf8');
      if (!html.includes('function loadDetail(id)') || !html.includes('data/details/')) {
        throw new Error(`vendor-atlas: ${mapDir}/index.html is missing lazy detail shard loader`);
      }
    }
  }
}

function normalizeEol(text) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return { text: eol === '\r\n' ? text.replace(/\r\n/g, '\n') : text, eol };
}

function restoreEol(text, eol) {
  return eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text;
}

function patchOnce(text, from, to, label) {
  if (text.includes(to)) return text;
  if (!text.includes(from)) throw new Error(`vendor-atlas: expected pattern for ${label} not found; update tools/vendor-atlas.mjs`);
  return text.replace(from, () => to);
}

function main() {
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

// 0. Split quantum chemistry map payloads into slim network.json + 32 detail shards.
splitQuantumChemMapData(out, { inPlace });

// 1. Patch shared assets/site.css: WCAG 1.4.3 contrast tokens & WCAG 1.4.1 inline link underlines.
{
  const cssPath = join(out, 'assets', 'site.css');
  const { text: origCss, eol } = normalizeEol(readFileSync(cssPath, 'utf8'));
  let css = origCss;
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
  css = patchOnce(
    css,
    '.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; }',
    '.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 16px; }',
    'site.css .cards 320px reflow',
  );
  if (css !== origCss) writeFileSync(cssPath, restoreEol(css, eol));
}

// 2. Patch assets/nav.js: contrast fallback + WCAG 2.5.7 keyboard & single-pointer reordering in sortable().
{
  const navPath = join(out, 'assets', 'nav.js');
  const { text: origNav, eol } = normalizeEol(readFileSync(navPath, 'utf8'));
  let nav = origNav;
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

  if (nav !== origNav) writeFileSync(navPath, restoreEol(nav, eol));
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
      const pNorm = p.split(sep).join('/');
      const { text: html, eol } = normalizeEol(readFileSync(p, 'utf8'));
      let next = html;
      if (!/^\s*<!doctype\s+html>/i.test(next)) next = `<!doctype html>\n<html lang="zh-CN">\n${next}`;
      else if (!/<html\b[^>]*\blang\s*=/i.test(next)) next = next.replace(/<html\b([^>]*)>/i, '<html lang="zh-CN"$1>');
      if (!next.includes('name="robots"')) next = next.replace(/<head>/i, '<head>\n<meta name="robots" content="noindex">');

      // The map filters need a full-size checkbox even on systems with compact native controls,
      // and select(n, fly) loads professor detail shards on demand.
      if (pNorm.endsWith('-quantum-chem-map/index.html')) {
        next = patchQuantumChemMapHtml(next, pNorm);
      }

      // School pages (all 33): select#colorBy label, checkbox 24x24 target size, focusable scrollable <aside>, #q aria-label,
      // shared hover-optimized Sigma reducer helper (assets/school-graph.js), and deferred data/profs.json loading on professor click.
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
          '  renderer = new Sigma(graph, $("#graph"), {',
          '  graphCtrl.setGraph(graph);\n  renderer = new Sigma(graph, $("#graph"), {',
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

        // Defer data/profs.json fetch until a professor detail card is opened.
        next = patchOnce(
          next,
          '  state.hover = null; state.sel = null;',
          '  state.hover = null; state.sel = null; detailSeq++;',
          `${relPath} loadNet detailSeq reset`,
        );
        next = patchOnce(
          next,
          'function select(n, zoom){\n  if (!graph.hasNode(n)) { showProf(n); return; }',
          'function select(n, zoom){\n  detailSeq++;\n  if (!graph.hasNode(n)) { showProf(n); return; }',
          `${relPath} select detailSeq increment`,
        );
        next = patchOnce(
          next,
          'function profLink(id){ const p = profs[id]; if (!p) return esc(id); return `<span class="link" data-p="${id}">${esc(p.name)}</span> <span class="dot" style="background:${DEPT[p.dept][1]}"></span>`; }',
          `let profsLoaded = false, profsPromise = null, detailSeq = 0;
function ensureProfs(){
  if (profsLoaded) return Promise.resolve(profs);
  if (!profsPromise) {
    profsPromise = fetch("data/profs.json").then(r => {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    }).then(pr => {
      profs = pr;
      profsLoaded = true;
      return profs;
    }).catch(err => {
      profsPromise = null;
      throw err;
    });
  }
  return profsPromise;
}
function profLink(id){
  const p = profs[id];
  if (p) return \`<span class="link" data-p="\${esc(id)}">\${esc(p.name)}</span> <span class="dot" style="background:\${(DEPT[p.dept] && DEPT[p.dept][1]) || "#999"}"></span>\`;
  if (graph && graph.hasNode(id)) {
    const a = graph.getNodeAttributes(id);
    const col = (DEPT[a.dept] && DEPT[a.dept][1]) || a.color || "#999";
    return \`<span class="link" data-p="\${esc(id)}">\${esc(a.label || id)}</span> <span class="dot" style="background:\${col}"></span>\`;
  }
  return esc(id);
}`,
          `${relPath} ensureProfs and profLink fallback`,
        );
        next = patchOnce(
          next,
          'function showProf(id){\n  const p = profs[id]; if (!p) return;',
          `async function showProf(id){
  const tok = ++detailSeq;
  let p = profs[id];
  if (!p && !profsLoaded) {
    const lbl = graph && graph.hasNode(id) ? graph.getNodeAttribute(id, "label") : "";
    $("#detail").innerHTML = \`\${lbl ? \`<h2>\${esc(lbl)}</h2>\` : ""}<p class="meta">正在加载教授详情…</p>\`;
    try {
      await ensureProfs();
    } catch (e) {
      if (tok === detailSeq) $("#detail").innerHTML = \`\${lbl ? \`<h2>\${esc(lbl)}</h2>\` : ""}<p class="meta">教授详情加载失败，请重试。</p>\`;
      return;
    }
    if (tok !== detailSeq) return;
    p = profs[id];
  }
  if (!p) return;`,
          `${relPath} async showProf`,
        );
        next = patchOnce(
          next,
          '(async () => {\n  const [idx, pr] = await Promise.all([fetch("data/index.json").then(r => r.json()), fetch("data/profs.json").then(r => r.json())]);\n  profs = pr;',
          '(async () => {\n  const idx = await fetch("data/index.json").then(r => r.json());',
          `${relPath} startup IIFE defer profs.json`,
        );
      }

      // top20 & cn-top20: raise .pc .rk and .dh .big contrast from var(--line) to var(--muted).
      if (pNorm.endsWith('/top20/index.html') || pNorm.endsWith('/cn-top20/index.html')) {
        next = next.replace(
          '.pc .rk { position: absolute; top: 12px; right: 14px; font: 900 26px var(--display); color: var(--line); }',
          '.pc .rk { position: absolute; top: 12px; right: 14px; font: 900 26px var(--display); color: var(--muted); }',
        );
        next = next.replace(
          '.dh .big { font: 900 72px/1 var(--display); color: var(--line); }',
          '.dh .big { font: 900 72px/1 var(--display); color: var(--muted); }',
        );
      }

      // compare: use minmax(0, 1fr) and min-width: 0 on .vs children per WCAG 2.2 Technique C32 so .tbl-wrap scrolls locally.
      if (pNorm.endsWith('/compare/index.html')) {
        const oldVsCss = '.vs { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }\n@media (max-width: 760px) { .vs { grid-template-columns: 1fr; } }';
        const newVsCss = '.vs { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 18px; }\n.vs > * { min-width: 0; }\n@media (max-width: 760px) { .vs { grid-template-columns: minmax(0, 1fr); } }';
        next = patchOnce(next, oldVsCss, newVsCss, 'compare .vs 320px reflow');
      }

      // na-companies: native <button type="button"> inside sortable <th> with aria-sort synchronization.
      if (pNorm.endsWith('/na-companies/index.html')) {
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

      if (next !== html) writeFileSync(p, restoreEol(next, eol));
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
  if (!siteCss.includes('minmax(min(100%, 300px), 1fr)')) {
    throw new Error('vendor-atlas: missing 320px reflow .cards grid rule in assets/site.css');
  }
  const compare = readFileSync(join(out, 'compare', 'index.html'), 'utf8');
  if (!compare.includes('grid-template-columns: minmax(0, 1fr)') || !compare.includes('.vs > * { min-width: 0; }')) {
    throw new Error('vendor-atlas: missing 320px reflow .vs grid rules in compare/index.html');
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
    const bootIdx = html.indexOf('(async () => {');
    const bootEnd = bootIdx >= 0 ? html.indexOf('})();', bootIdx) : -1;
    if (bootIdx < 0 || bootEnd < 0) {
      throw new Error(`vendor-atlas: missing startup IIFE in ${rel}`);
    }
    const boot = html.slice(bootIdx, bootEnd);
    if (boot.includes('profs.json')) {
      throw new Error(`vendor-atlas: startup IIFE still fetches data/profs.json in ${rel}`);
    }
    if (!html.includes('function ensureProfs()') || !html.includes('async function showProf(id)') || !html.includes('graph.getNodeAttributes(id)')) {
      throw new Error(`vendor-atlas: missing deferred profs.json loader or profLink fallback in ${rel}`);
    }
  }
  verifyQuantumChemMapSplits(out);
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
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main();
}
