// Copies the built website of 中美·研究图谱 (a separate repository, university-science-research-network) into
// public/research-atlas/app/, where public/research-atlas/index.html shows it under the MolAstria header.
//   cd ../university-science-research-network && ./build_site.sh
//   node tools/vendor-atlas.mjs [path/to/university-science-research-network]
//   node tools/vendor-atlas.mjs --in-place
// The atlas is plain static pages with its own navigation (assets/nav.js). Inside the frame that script notices the
// MolAstria page around it: it takes the light/dark choice from the outer page and hides its own switch.
// Every copied page gets <meta name="robots" content="noindex"> (the outer page carries the SEO head).
import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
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

// The two Canvas2D map shells fetch all research data from files under data/.
// They, the renderer and the chart/navigation controls are MolAstria source
// files, checked in alongside the generated pages. Carry them into the staged
// build, but refresh both navigation registries from the new atlas.
export function installAtlasUi(local, staged) {
  const read = (root, rel) => normalizeEol(readFileSync(join(root, rel), 'utf8')).text;
  const upstream = read(staged, 'assets/nav.js');
  let nav = read(local, 'assets/nav.js');
  for (const name of ['NAV', 'SCHOOLS']) {
    const pattern = new RegExp('  const ' + name + ' = \\[\\n[\\s\\S]*?\\n  \\];');
    const registry = upstream.match(pattern)?.[0];
    if (!registry || !pattern.test(nav)) throw new Error(`vendor-atlas: cannot locate ${name} in assets/nav.js`);
    nav = nav.replace(pattern, () => registry);
  }
  writeFileSync(join(staged, 'assets/nav.js'), nav);
  for (const rel of ['assets/map-renderer.js', 'assets/charts.js', ...QUANTUM_CHEM_MAPS.map(dir => dir + '/index.html')]) {
    cpSync(join(local, rel), join(staged, rel));
  }
  // Keep the new report body, figures, filters and table. Only the tooltip
  // controller block between these two stable markers is host-specific.
  const report = 'na-companies/index.html';
  const block = /<div class="viz-tip" id="tip"[^>]*>[\s\S]*?(?=  \/\/ map legend filter)/;
  const current = read(local, report);
  const tooltip = current.match(block)?.[0];
  const fresh = read(staged, report);
  if (!tooltip || !block.test(fresh)) throw new Error('vendor-atlas: company tooltip block changed');
  let next = fresh.replace(block, () => tooltip);
  next = next.replace('<nav class="toc">', '<nav class="toc" aria-label="报告目录">');
  if (!next.includes('<main')) {
    next = patchOnce(next, '</div></header>\n<section class="block" id="s00">', '</div></header>\n<main id="main" tabindex="-1">\n<section class="block" id="s00">', 'company report main');
    next = patchOnce(next, '<footer class="site">', '</main>\n<footer class="site">', 'company report footer');
  }
  const plots = current.split('\n').find(line => line.includes("document.querySelectorAll('.plot').forEach("));
  if (!plots) throw new Error('vendor-atlas: missing focusable company chart controls');
  const lastFilter = "  document.getElementById('q3').addEventListener('input',filt3);filt3();";
  next = patchOnce(next, lastFilter, lastFilter + '\n' + plots, 'company chart keyboard focus');
  if (tooltip.includes('function boot(){') && !next.includes('DOMContentLoaded')) {
    next = patchOnce(
      next,
      plots + '\n})();\n</script>',
      plots + "\n  }\n  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();\n})();\n</script>",
      'company chart boot wrapper end',
    );
  }
  writeFileSync(join(staged, report), next);

  // Scrollable tables have individual accessible names, including dynamic
  // country labels. Reject shape changes instead of mislabelling new tables.
  for (const rel of [report, 'compare/index.html']) {
    const wraps = /<div class="tbl-wrap"[^>]*>/g;
    const labels = read(local, rel).match(wraps) || [];
    let i = 0;
    const html = read(staged, rel).replace(wraps, tag => {
      const named = labels[i++];
      if (!named?.includes(' aria-label=') || (tag !== named && named.replace(/ tabindex="0" role="region" aria-label=.*>$/, '>') !== tag)) {
        throw new Error(`vendor-atlas: unexpected table wrapper ${i} in ${rel}`);
      }
      return named;
    });
    if (i !== labels.length) throw new Error(`vendor-atlas: table count changed in ${rel}`);
    writeFileSync(join(staged, rel), html);
  }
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
const live = join(repo, 'public', 'research-atlas', 'app');
if (!existsSync(join(site, 'index.html')) || !existsSync(join(site, 'assets', 'nav.js'))) throw new Error(`${site}: build the atlas first (./build_site.sh)`);
if (!readFileSync(join(site, 'assets', 'nav.js'), 'utf8').includes('data.embed') && !readFileSync(join(site, 'assets', 'nav.js'), 'utf8').includes('dataset.embed'))
  throw new Error('assets/nav.js has no embedded mode; update the atlas or this script');

if (inPlace) return build(live, { repo, src, inPlace });
const stage = mkdtempSync(join(repo, 'public', 'research-atlas', '.atlas-sync-'));
const out = join(stage, 'app');
const backup = join(stage, 'previous');
try {
  cpSync(site, out, { recursive: true });
  installAtlasUi(live, out);
  build(out, { repo, src, inPlace }); // Validate before replacing the checked-in app, including its UI sources.
  renameSync(live, backup);
  try { renameSync(out, live); }
  catch (err) { renameSync(backup, live); throw err; }
} finally {
  if (existsSync(live)) rmSync(stage, { recursive: true, force: true });
}
}

function build(out, { repo, src, inPlace }) {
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
  css = css.replace(/--ca:\s*#1baf7a;/g, '--ca: #0f7550;');
  css = css.replace(/--us:\s*#3987e5;/g, '--us: #5aa0f2;');
  css = patchOnce(css, '--line: #dedbd2; --line-2: #ebe8df; --accent: #1f5f8b;', '--line: #dedbd2; --line-2: #ebe8df; --control-border: #76828a; --accent: #1f5f8b;', 'site.css light --control-border');
  css = css.replace(/--line: #2a363e; --line-2: #222d34; --accent: #7cb8e6;/g, '--line: #2a363e; --line-2: #222d34; --control-border: #6e7d87; --accent: #7cb8e6;');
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
  css = patchOnce(css, '.viz-tip { position: fixed; pointer-events: none;', '.viz-tip { position: fixed; pointer-events: auto;', 'hoverable chart tooltips');
  if (css !== origCss) writeFileSync(cssPath, restoreEol(css, eol));
}

// 1b. Patch canada/canada.css: WCAG 1.4.11 control borders using --control-border.
{
  const canadaCssPath = join(out, 'canada', 'canada.css');
  const { text: origCss, eol } = normalizeEol(readFileSync(canadaCssPath, 'utf8'));
  let css = origCss;
  css = patchOnce(
    css,
    '.zoom { display:flex; flex-direction:column; position:absolute; bottom:12px; right:14px; background:var(--raise); border-radius:8px; border:1px solid var(--line); overflow:hidden; }',
    '.zoom { display:flex; flex-direction:column; position:absolute; bottom:12px; right:14px; background:var(--raise); border-radius:8px; border:1px solid var(--control-border); overflow:hidden; }',
    'canada.css .zoom --control-border',
  );
  css = patchOnce(
    css,
    '.searchbox { display:flex; gap:8px; align-items:center; color:var(--quiet); padding:0 13px; background:var(--raise); border:1px solid var(--line); border-radius:8px; }',
    '.searchbox { display:flex; gap:8px; align-items:center; color:var(--quiet); padding:0 13px; background:var(--raise); border:1px solid var(--control-border); border-radius:8px; }',
    'canada.css .searchbox --control-border',
  );
  css = patchOnce(
    css,
    '.atlas select { max-width:100%; padding:10px 28px 10px 12px; background:var(--raise); color:var(--ink-2); border:1px solid var(--line); border-radius:8px; font-size:13.5px; text-overflow:ellipsis; }',
    '.atlas select { max-width:100%; padding:10px 28px 10px 12px; background:var(--raise); color:var(--ink-2); border:1px solid var(--control-border); border-radius:8px; font-size:13.5px; text-overflow:ellipsis; }',
    'canada.css .atlas select --control-border',
  );
  css = patchOnce(
    css,
    '.atlas .pager button { font-size:13px; border:1px solid var(--line); color:var(--fir); border-radius:7px; padding:8px 14px; background:var(--surface); }',
    '.atlas .pager button { font-size:13px; border:1px solid var(--control-border); color:var(--fir); border-radius:7px; padding:8px 14px; background:var(--surface); }',
    'canada.css .atlas .pager button --control-border',
  );
  css = patchOnce(
    css,
    '.atlas .index-context button { padding:4px 10px; border:1px solid var(--line); border-radius:5px; color:var(--fir); }',
    '.atlas .index-context button { padding:4px 10px; border:1px solid var(--control-border); border-radius:5px; color:var(--fir); }',
    'canada.css .atlas .index-context button --control-border',
  );
  if (css !== origCss) writeFileSync(canadaCssPath, restoreEol(css, eol));
}

// 1c. Patch assets/nav.js: WCAG 1.4.11 .ra-pill hover and active borders using --ra-control-border.
{
  const navPath = join(out, 'assets', 'nav.js');
  const { text: origNav, eol } = normalizeEol(readFileSync(navPath, 'utf8'));
  let nav = origNav;
  nav = patchOnce(
    nav,
    '.ra-pill:hover{background:var(--glass-2);border-color:var(--glass-edge)}',
    '.ra-pill:hover{background:var(--glass-2);border-color:var(--ra-control-border)}',
    'nav.js .ra-pill:hover --ra-control-border',
  );
  nav = patchOnce(
    nav,
    '.ra-pill[aria-current]{color:var(--accent,#1f5f8b);background:var(--glass-2);border-color:var(--glass-edge);box-shadow:inset 0 1px 0 var(--glass-hi),0 2px 8px var(--glass-shade)}',
    '.ra-pill[aria-current]{color:var(--accent,#1f5f8b);background:var(--glass-2);border-color:var(--ra-control-border);box-shadow:inset 0 1px 0 var(--glass-hi),0 2px 8px var(--glass-shade)}',
    'nav.js .ra-pill[aria-current] --ra-control-border',
  );
  if (nav !== origNav) writeFileSync(navPath, restoreEol(nav, eol));
}

// 1b. Patch canada/inspector.js and canada/canada.css: keep heading hierarchy h1 -> h2 -> h3 -> h4.
{
  const inspPath = join(out, 'canada', 'inspector.js');
  if (existsSync(inspPath)) {
    const { text: origInsp, eol } = normalizeEol(readFileSync(inspPath, 'utf8'));
    const nextInsp = patchOnce(
      origInsp,
      'render(`<div class="minihead">${L("校内概览","At a glance")}</div><p class="intro">${intro}</p>`+',
      'render(`<h3 class="minihead">${L("校内概览","At a glance")}</h3><p class="intro">${intro}</p>`+',
      'canada/inspector.js home() h3.minihead',
    );
    if (nextInsp !== origInsp) writeFileSync(inspPath, restoreEol(nextInsp, eol));
  }
  const caCssPath = join(out, 'canada', 'canada.css');
  if (existsSync(caCssPath)) {
    const { text: origCaCss, eol } = normalizeEol(readFileSync(caCssPath, 'utf8'));
    const nextCaCss = patchOnce(
      origCaCss,
      '.minihead { font-size:12.5px; letter-spacing:0; gap:5px; }',
      '.minihead,.atlas h3.minihead { margin:0; font:600 12.5px/1.4 var(--mono); letter-spacing:0; gap:5px; }',
      'canada/canada.css .atlas h3.minihead typography',
    );
    if (nextCaCss !== origCaCss) writeFileSync(caCssPath, restoreEol(nextCaCss, eol));
  }
}

// 1d. Patch canada/publications.js and canada/directory.js: progressive year shard loading, lazy norm(), and cached pagination.
{
  const pubsPath = join(out, 'canada', 'publications.js');
  if (existsSync(pubsPath)) {
    const { text: origPubs, eol } = normalizeEol(readFileSync(pubsPath, 'utf8'));
    const nextPubs = patchOnce(
      origPubs,
      `    const cache = new Map();
    const {schools, years}=data;
    let topics;
    const getTopics=()=>topics ||= CA.load("data/topics.json").catch(e=>{topics=null;throw e;});
    async function getYear(year) {
      if (!cache.has(year)) cache.set(year, Promise.all([CA.load(\`data/find-\${year}.json\`),getTopics()])
        .then(([rows,lookup])=>rows.map(([id,d,title,date,c,topic,keys])=>{
          const tag=lookup[topic];
          const text=norm([id,d,title,tag?.[0],tag?.[2]].join(" "));
          return {id,d,title,date,c,keys,text,topic:tag?.[0]||"",field:fids.includes(tag?.[3])?tag[3]:"other"};
        })).catch(e=>{cache.delete(year);throw e;}));
      return cache.get(year);
    }
    async function find({year,region,field,terms,sort,inScope}) {
      const slices=await Promise.all((year?[year]:years.map(String)).map(getYear));
      const match=t=>terms.some(q=>t.includes(q));
      const matches=new Set(Object.keys(texts).filter(k=>match(texts[k])));
      const rows=[];
      for(const slice of slices){
        for(const r of slice){
          if(field&&r.field!==field)continue;
          if(!r.keys.some(k=>inScope(schools[k])&&(!region||schools[k].province===region)))continue;
          if(terms.length&&!match(r.text)&&!r.keys.some(k=>matches.has(k)))continue;
          rows.push(r);
        }
      }
      const newest=(a,b)=>b.date.localeCompare(a.date)||b.c-a.c;
      if(sort==="cited")rows.sort((a,b)=>b.c-a.c||newest(a,b));
      else if(sort==="oldest")rows.sort((a,b)=>a.date.localeCompare(b.date)||b.c-a.c);
      else rows.sort(newest);
      return rows;
    }`,
      `    const cache = new Map();
    const sortedCache = new Map();
    const {schools, years}=data;
    const schoolList=Object.values(schools);
    const fidsSet=new Set(fids);
    let topics;
    const getTopics=()=>topics ||= CA.load("data/topics.json").catch(e=>{topics=null;throw e;});
    const cmpNewest=(a,b)=>a.date<b.date?1:a.date>b.date?-1:b.c-a.c;
    const cmpOldest=(a,b)=>a.date<b.date?-1:a.date>b.date?1:b.c-a.c;
    const cmpCited=(a,b)=>b.c-a.c||cmpNewest(a,b);
    const rowText=r=>(r.text===null&&(r.text=norm([r.id,r.d,r.title,r.topic,r.sub].join(" "))),r.text);
    async function getYear(year) {
      if (!cache.has(year)) cache.set(year, Promise.all([CA.load(\`data/find-\${year}.json\`),getTopics()])
        .then(([raw,lookup])=>{
          const n=raw.length, out=new Array(n);
          for(let i=0;i<n;i++){
            const row=raw[i], tag=lookup[row[5]], f=tag?tag[3]:"";
            out[i]={id:row[0],d:row[1],title:row[2],date:row[3],c:row[4],keys:row[6],topic:tag?tag[0]||"":"",sub:tag?tag[2]||"":"",text:null,field:fidsSet.has(f)?f:"other"};
          }
          return out;
        }).catch(e=>{cache.delete(year);throw e;}));
      return cache.get(year);
    }
    function getSorted(year, slice, sortKey) {
      const key=\`\${year}:\${sortKey}\`;
      let sorted=sortedCache.get(key);
      if(!sorted){
        const cmp=sortKey==="oldest"?cmpOldest:sortKey==="cited"?cmpCited:cmpNewest;
        sorted=slice.slice().sort(cmp);
        sortedCache.set(key,sorted);
      }
      return sorted;
    }
    async function find({year,region,field,terms,sort,inScope,limit}) {
      const sortKey=sort==="cited"?"cited":sort==="oldest"?"oldest":"newest";
      const orderedYears=year?[String(year)]:(sortKey==="newest"?years.slice().reverse():years.slice()).map(String);
      const hasTerms=terms.length>0;
      const allScope=!region&&schoolList.every(inScope);
      const unfiltered=!field&&allScope&&!hasTerms;
      const match=t=>terms.some(q=>t.includes(q));
      const matches=hasTerms?new Set(Object.keys(texts).filter(k=>match(texts[k]))):null;
      const rows=[];
      const appendSlice=(y,slice)=>{
        const ordered=getSorted(y,slice,sortKey);
        if(unfiltered){
          for(let i=0;i<ordered.length;i++)rows.push(ordered[i]);
          return;
        }
        for(const r of ordered){
          if(field&&r.field!==field)continue;
          if(!allScope&&!r.keys.some(k=>inScope(schools[k])&&(!region||schools[k].province===region)))continue;
          if(hasTerms&&!r.keys.some(k=>matches.has(k))&&!match(rowText(r)))continue;
          rows.push(r);
        }
      };
      if(limit>0&&!year&&sortKey!=="cited"&&!hasTerms){
        for(let i=0;i<orderedYears.length;i++){
          const y=orderedYears[i], slice=await getYear(y);
          if(unfiltered&&i===0){
            const ordered=getSorted(y,slice,sortKey);
            if(ordered.length>=limit)return ordered;
            for(let j=0;j<ordered.length;j++)rows.push(ordered[j]);
            continue;
          }
          appendSlice(y,slice);
          if(rows.length>=limit)break;
        }
        return rows;
      }
      const slices=await Promise.all(orderedYears.map(getYear));
      for(let i=0;i<orderedYears.length;i++)appendSlice(orderedYears[i],slices[i]);
      if(sortKey==="cited"&&orderedYears.length>1)rows.sort(cmpCited);
      return rows;
    }`,
      'canada/publications.js progressive shard loading and lazy norm',
    );
    if (nextPubs !== origPubs) writeFileSync(pubsPath, restoreEol(nextPubs, eol));
  }
  const dirPath = join(out, 'canada', 'directory.js');
  if (existsSync(dirPath)) {
    const { text: origDir, eol } = normalizeEol(readFileSync(dirPath, 'utf8'));
    let nextDir = origDir;
    nextDir = patchOnce(
      nextDir,
      `  let scholars, downloading, last = [], version = 0, wait = 0;
  let year = get("year", data.years.map(String));
  let paperSort=get("order",["newest","oldest","cited"],"newest");`,
      `  let scholars, downloading, last = [], version = 0, wait = 0;
  let worksKey = "", worksTotal = 0, worksComplete = false;
  let year = get("year", data.years.map(String));
  let paperSort=get("order",["newest","oldest","cited"],"newest");
  const currentWorksKey=()=>JSON.stringify([year,region,subject,scope,query,paperSort]);`,
      'canada/directory.js works cache state',
    );
    nextDir = patchOnce(
      nextDir,
      `  async function render() {
    const seq=++version;
    filters();
    if (mode==="people" && !scholars) {
      $("#list").innerHTML=\`<div class="wait" role="status">\${L("正在读取研究人员和课题…","Loading profiles and topics…")}</div>\`;
      $("#export").disabled=true;
      try { scholars=await getPeople(); }
      catch(e){ downloading=null; if(mode==="people") CA.fail(e,$("#list")); return; }
      if (seq!==version) return;
    }
    const q=norm(query);
    const terms=q?[q,...(translations[query.trim()]||[])]:[];
    const geoOk = s => !region || s.province===region;
    const matchText = text => !q || terms.some(t=>text.includes(t));
    if (mode==="schools") {
      last=values.filter(s=>geoOk(s) && (!subject || s.fields[subject].some(Boolean)) &&
        inScope(s) &&
        matchText(texts[s.slug]));
    } else if(mode==="works"){
      $("#export").disabled=true;
      $("#count").textContent=L("正在检索文献…","Searching works…");
      $("#list").innerHTML='<div class="wait" role="status">'+L("正在读取文献索引…","Loading publication index…")+'</div>';
      try {
        const result=await corpus.find({year,region,field:subject,terms,sort:paperSort,inScope});
        if(seq!==version)return;
        last=result;
      } catch(e) {
        if(seq===version) CA.fail(e,$("#list"));
        return;
      }
    } else {
      last=scholars.filter(p=>geoOk(p.school) && inScope(p.school) && (!subject||p.fs.includes(subject)) &&
        (!proof||(proof==="quantum"?p.quantum:p.ev.includes(proof))) && (matchText(p.text)||matchText(texts[p.school.slug])));
    }
    if(mode!=="works")last.sort(sortRows);
    page=Math.max(1,Math.min(page,Math.ceil(last.length/pageSize)));
    const rows=last.slice((page-1)*pageSize,page*pageSize);
    $("#count").textContent=mode==="schools" ?
      L(\`\${num(last.length)} 条院校资料 · \${num(last.filter(s=>s.core).length)} 项含文献\`,\`\${num(last.length)} entries · \${num(last.filter(s=>s.core).length)} with works\`) :
      mode==="works"?L(\`\${num(last.length)} 篇文献\`,\`\${num(last.length)} works\`):
      L(\`\${num(last.length)} 份校内档案\`,\`\${num(last.length)} institutional profiles\`);
    $("#list").innerHTML=last.length?(mode==="schools"?fmtSchools(rows):mode==="works"?corpus.format(rows,region,inScope):fmtPeople(rows,terms))+pager(last.length,page,pageSize):
      \`<div class="empty"><b>\${L("没有符合条件的结果","No matching entries")}</b><p>\${L("可放宽省区或学科限制，也可以试试原文校名和英文研究方向。","Try a different region, subject or spelling.")}</p>
      <button class="soft" data-alternate>\${mode==="schools"?L("改查研究人员","Search researchers"):L("改查院校","Search institutions")}</button> <button class="soft" data-clear>\${L("清除筛选","Clear filters")}</button></div>\`;
    $("#export").disabled=!last.length;
    updateQuery({q:query,mode:mode==="schools"?"":mode,year:mode==="works"?year:"",order:mode==="works"&&paperSort!=="newest"?paperSort:"",province:region,field:subject,sort:sort==="papers"?"":sort,
      page:page===1?"":page,scope:scope!=="all"?scope:"",evidence:mode==="people"?proof:""});
  }`,
      `  function renderPage(terms) {
    const total=mode==="works"?worksTotal:last.length;
    page=Math.max(1,Math.min(page,Math.ceil(total/pageSize)));
    const rows=last.slice((page-1)*pageSize,page*pageSize);
    $("#count").textContent=mode==="schools" ?
      L(\`\${num(last.length)} 条院校资料 · \${num(last.filter(s=>s.core).length)} 项含文献\`,\`\${num(last.length)} entries · \${num(last.filter(s=>s.core).length)} with works\`) :
      mode==="works"?L(\`\${num(total)} 篇文献\`,\`\${num(total)} works\`):
      L(\`\${num(last.length)} 份校内档案\`,\`\${num(last.length)} institutional profiles\`);
    $("#list").innerHTML=total?(mode==="schools"?fmtSchools(rows):mode==="works"?corpus.format(rows,region,inScope):fmtPeople(rows,terms))+pager(total,page,pageSize):
      \`<div class="empty"><b>\${L("没有符合条件的结果","No matching entries")}</b><p>\${L("可放宽省区或学科限制，也可以试试原文校名和英文研究方向。","Try a different region, subject or spelling.")}</p>
      <button class="soft" data-alternate>\${mode==="schools"?L("改查研究人员","Search researchers"):L("改查院校","Search institutions")}</button> <button class="soft" data-clear>\${L("清除筛选","Clear filters")}</button></div>\`;
    $("#export").disabled=!total;
    updateQuery({q:query,mode:mode==="schools"?"":mode,year:mode==="works"?year:"",order:mode==="works"&&paperSort!=="newest"?paperSort:"",province:region,field:subject,sort:sort==="papers"?"":sort,
      page:page===1?"":page,scope:scope!=="all"?scope:"",evidence:mode==="people"?proof:""});
  }
  async function render() {
    const seq=++version;
    filters();
    if (mode==="people" && !scholars) {
      $("#list").innerHTML=\`<div class="wait" role="status">\${L("正在读取研究人员和课题…","Loading profiles and topics…")}</div>\`;
      $("#export").disabled=true;
      try { scholars=await getPeople(); }
      catch(e){ downloading=null; if(mode==="people") CA.fail(e,$("#list")); return; }
      if (seq!==version) return;
    }
    const q=norm(query);
    const terms=q?[q,...(translations[query.trim()]||[])]:[];
    const geoOk = s => !region || s.province===region;
    const matchText = text => !q || terms.some(t=>text.includes(t));
    if (mode==="schools") {
      worksKey=""; worksTotal=0; worksComplete=false;
      last=values.filter(s=>geoOk(s) && (!subject || s.fields[subject].some(Boolean)) &&
        inScope(s) &&
        matchText(texts[s.slug]));
    } else if(mode==="works"){
      const key=currentWorksKey();
      const knownTotal=!year&&!region&&scope==="all"&&!terms.length
        ?(subject?totals.fields?.[subject]:totals.papers):null;
      const progressive=knownTotal!=null&&paperSort!=="cited";
      if(progressive) page=Math.max(1,Math.min(page,Math.ceil(knownTotal/pageSize)));
      const need=page*pageSize;
      if(key!==worksKey||(!worksComplete&&last.length<need)){
        $("#export").disabled=true;
        $("#count").textContent=L("正在检索文献…","Searching works…");
        $("#list").innerHTML='<div class="wait" role="status">'+L("正在读取文献索引…","Loading publication index…")+'</div>';
        try {
          const result=await corpus.find(progressive
            ?{year,region,field:subject,terms,sort:paperSort,inScope,limit:need}
            :{year,region,field:subject,terms,sort:paperSort,inScope});
          if(seq!==version)return;
          last=result;
          worksKey=key;
          worksTotal=progressive?knownTotal:result.length;
          worksComplete=!progressive||result.length>=knownTotal;
        } catch(e) {
          if(seq===version){ worksKey=""; worksTotal=0; worksComplete=false; CA.fail(e,$("#list")); }
          return;
        }
      }
    } else {
      worksKey=""; worksTotal=0; worksComplete=false;
      last=scholars.filter(p=>geoOk(p.school) && inScope(p.school) && (!subject||p.fs.includes(subject)) &&
        (!proof||(proof==="quantum"?p.quantum:p.ev.includes(proof))) && (matchText(p.text)||matchText(texts[p.school.slug])));
    }
    if(mode!=="works")last.sort(sortRows);
    renderPage(terms);
  }`,
      'canada/directory.js renderPage and progressive works cache',
    );
    nextDir = patchOnce(
      nextDir,
      `    if(b.dataset.page){page=Number(b.dataset.page);render();$("#directory").scrollIntoView({block:"start",behavior:motion});}`,
      `    if(b.dataset.page){
      page=Number(b.dataset.page);
      if(mode==="works"&&currentWorksKey()===worksKey&&(worksComplete||last.length>=page*pageSize)){
        renderPage([]);
      } else {
        render();
      }
      $("#directory").scrollIntoView({block:"start",behavior:motion});
    }`,
      'canada/directory.js cached pagination click',
    );
    nextDir = patchOnce(
      nextDir,
      `  $("#export").onclick=()=>{
    if(mode==="schools")CA.csv("canada-institutions",["name","zh","region","city","group","profiles","core","extended","grants","homepage","atlas"],
      last.map(s=>[s.name,s.zh,s.province,s.city,s.group,s.people,s.core,s.extra,s.grants,s.home,new URL(url(s.slug),location).href]));
    else if(mode==="works")corpus.download(last);
    else CA.csv("canada-profiles",["name","institution","fields","evidence","works","topics","projects","profile"],
      last.map(p=>[p.name,p.school.name,p.fs.join("|"),p.ev,p.n,p.tags.join("|"),p.gr.join("|"),new URL(url(p.school.slug,{person:p.id}),location).href]));
  };`,
      `  $("#export").onclick=async()=>{
    if(mode==="schools")CA.csv("canada-institutions",["name","zh","region","city","group","profiles","core","extended","grants","homepage","atlas"],
      last.map(s=>[s.name,s.zh,s.province,s.city,s.group,s.people,s.core,s.extra,s.grants,s.home,new URL(url(s.slug),location).href]));
    else if(mode==="works"){
      if(worksComplete&&currentWorksKey()===worksKey){corpus.download(last);return;}
      const seq=version, key=currentWorksKey();
      const q=norm(query), terms=q?[q,...(translations[query.trim()]||[])]:[];
      $("#export").disabled=true;
      try {
        const allRows=await corpus.find({year,region,field:subject,terms,sort:paperSort,inScope});
        if(seq!==version||mode!=="works"||currentWorksKey()!==key)return;
        last=allRows; worksKey=key; worksTotal=allRows.length; worksComplete=true;
        $("#export").disabled=!last.length;
        corpus.download(last);
      } catch(e) {
        if(seq===version) CA.fail(e,$("#list"));
      }
    }
    else CA.csv("canada-profiles",["name","institution","fields","evidence","works","topics","projects","profile"],
      last.map(p=>[p.name,p.school.name,p.fs.join("|"),p.ev,p.n,p.tags.join("|"),p.gr.join("|"),new URL(url(p.school.slug,{person:p.id}),location).href]));
  };`,
      'canada/directory.js full-shard works CSV export',
    );
    if (nextDir !== origDir) writeFileSync(dirPath, restoreEol(nextDir, eol));
  }
}

// 2. Copy shared Sigma reducer and non-WebGL list view.
const schoolGraphSrc = join(repo, 'tools', 'atlas-school-graph.js');
const schoolGraphDst = join(out, 'assets', 'school-graph.js');
cpSync(schoolGraphSrc, schoolGraphDst);

// 3. Walk all HTML pages: doctype/lang/robots + school pages + top20/cn-top20 + na-companies.
let pages = 0;
let schoolPages = 0;
const htmlPageFiles = [];
const schoolPageFiles = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.html')) {
      const pNorm = p.split(sep).join('/');
      const relHtmlPath = relative(out, p).split(sep).join('/');
      htmlPageFiles.push({ path: p, rel: relHtmlPath });
      const { text: html, eol } = normalizeEol(readFileSync(p, 'utf8'));
      let next = html;
      if (!/^\s*<!doctype\s+html>/i.test(next)) next = `<!doctype html>\n<html lang="zh-CN">\n${next}`;
      else if (!/<html\b[^>]*\blang\s*=/i.test(next)) next = next.replace(/<html\b([^>]*)>/i, '<html lang="zh-CN"$1>');
      if (!next.includes('name="robots"')) next = next.replace(/<head>/i, '<head>\n<meta name="robots" content="noindex">');

      if (next.includes('../assets/charts.js')) {
        next = next.replace('<script src="../assets/vendor/d3.min.js"></script>', '<script src="../assets/vendor/d3.min.js" defer></script>');
        next = next.replace('<script src="../../../shared-widgets.js"></script>', '<script src="../../../shared-widgets.js" defer></script>');
        next = next.replace('<script src="../assets/charts.js"></script>', '<script src="../assets/charts.js" defer></script>');
        const charts = '<script src="../assets/charts.js" defer></script>';
        if (!next.includes('src="../../../shared-widgets.js"')) {
          next = patchOnce(next, charts, '<script src="../../../shared-widgets.js" defer></script>\n' + charts, 'shared chart tooltip controller');
        }
        next = next.replace('RA.tip.hide(); route();', 'RA.tip.hide(true); route();');
        if (!next.includes('DOMContentLoaded')) {
          next = patchOnce(
            next,
            '<script>\n(async function () {',
            '<script>\n(function () {\nasync function boot() {',
            `${relHtmlPath} chart boot wrapper start`,
          );
          next = patchOnce(
            next,
            '\n})();\n</script>',
            '\n}\nif (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true }); else boot();\n})();\n</script>',
            `${relHtmlPath} chart boot wrapper end`,
          );
        }
      }

      // School pages (all 33): select#colorBy label, checkbox 24x24 target size, focusable scrollable <aside>, #q aria-label,
      // shared hover-optimized Sigma reducer helper (assets/school-graph.js), and deferred data/profs.json loading on professor click.
      if (next.includes('id="colorBy"')) {
        schoolPages++;
        const relPath = relative(out, p).split(sep).join('/');
        const assetPrefix = relPath.startsWith('schools/') ? '../../assets/' : '../assets/';
        schoolPageFiles.push({ path: p, rel: relPath, assetPrefix });

        // Normalize previously patched copies too, so repeated imports keep a single selector.
        next = next.replace(
          /(?:aside:not\(\.right\) h2,)*h3(?=\{font-size:12px;text-transform:uppercase;)/,
          'aside:not(.right) h2,h3',
        );
        next = next.replace('<main>\n', '<main id="main" tabindex="-1">\n');
        next = next.replace(
          /<(h[23])>着色<\/\1>\n    <select id="colorBy">/,
          '<h2><label for="colorBy">着色</label></h2>\n    <select id="colorBy" aria-label="着色方式">',
        );
        next = next.replace(
          '<input id="q" type="search" placeholder=',
          '<input id="q" type="search" aria-label="搜索教授或主题" placeholder=',
        );
        next = next.replace(
          'label{display:flex;align-items:center;gap:6px;margin:3px 0;cursor:pointer}',
          'label{display:flex;align-items:center;gap:6px;min-height:24px;margin:3px 0;cursor:pointer}\nlabel input[type=checkbox]{min-width:24px;min-height:24px;width:24px;height:24px;margin:0;padding:4px;accent-color:var(--accent);flex:none}',
        );
        next = patchOnce(
          next,
          '#graph{position:relative;background:var(--canvas)}',
          '#graph{position:relative;background:var(--canvas);overflow:hidden;min-width:0;max-width:100%}',
          `${relPath} #graph reflow containment CSS`,
        );
        next = patchOnce(
          next,
          '#sugg li{padding:4px 6px;border-radius:6px;cursor:pointer}\n#sugg li:hover{background:var(--chip)}',
          '#sugg li{margin:0}\n#sugg button{display:block;width:100%;padding:4px 6px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}\n#sugg button:hover,#sugg button:focus-visible{background:var(--chip)}',
          `${relPath} #sugg button CSS`,
        );
        next = patchOnce(
          next,
          '.link{cursor:pointer;color:var(--accent);text-decoration:underline dotted}',
          '.link{cursor:pointer;color:var(--accent);text-decoration:underline dotted}\nbutton.link{appearance:none;border:0;background:transparent;padding:0;margin:0;font:inherit;line-height:inherit;text-align:left;vertical-align:baseline}\nbutton.tag.link{background:var(--chip);border-radius:6px;padding:1px 6px;margin:2px 3px 2px 0;font-size:12px}\nbutton.link:focus-visible,#sugg button:focus-visible,#nets button:focus-visible,#themeBtn:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
          `${relPath} native button link CSS`,
        );
        next = patchOnce(
          next,
          '<button id="themeBtn" title="切换明暗">◐</button>',
          '<button type="button" id="themeBtn" title="切换明暗" aria-label="切换明暗主题 / Toggle light or dark theme">◐</button>',
          `${relPath} #themeBtn bilingual aria-label`,
        );
        next = patchOnce(
          next,
          '<div id="stats"></div>',
          '<div id="stats" role="status" aria-live="polite" aria-atomic="true"></div>',
          `${relPath} #stats live region`,
        );
        next = patchOnce(
          next,
          '<div id="loading">加载中…</div>',
          '<div id="loading" role="status" aria-live="polite">加载中…</div>',
          `${relPath} #loading live region`,
        );
        next = next.replace('<aside>', '<aside tabindex="0" aria-label="筛选面板">');
        next = next.replace('<aside class="right">', '<aside class="right" tabindex="0" aria-label="节点详情">');
        next = next.replace(
          /(<aside tabindex="0" aria-label="筛选面板">)([\s\S]*?)(<\/aside>)/,
          (_, open, body, close) => open + body.replace(/<h3>/g, '<h2>').replace(/<\/h3>/g, '</h2>') + close,
        );

        next = next.replace('<script src="vendor/graphology.umd.min.js"></script>', '<script src="vendor/graphology.umd.min.js" defer></script>');
        next = next.replace('<script src="vendor/sigma.min.js"></script>', '<script src="vendor/sigma.min.js" defer></script>');
        next = next.replace(`<script src="${assetPrefix}school-graph.js"></script>`, `<script src="${assetPrefix}school-graph.js" defer></script>`);
        if (!next.includes(`src="${assetPrefix}school-graph.js"`)) {
          next = patchOnce(
            next,
            '<script src="vendor/sigma.min.js" defer></script>',
            `<script src="vendor/sigma.min.js" defer></script>\n<script src="${assetPrefix}school-graph.js" defer></script>`,
            `${relPath} school-graph.js script tag`,
          );
        }
        next = patchOnce(
          next,
          'el.querySelectorAll("input").forEach(i => i.onchange = () => { i.checked ? set.add(i.dataset.k) : set.delete(i.dataset.k); refresh(); });',
          'el.querySelectorAll("input").forEach(i => i.onchange = () => { i.checked ? set.add(i.dataset.k) : set.delete(i.dataset.k); graphCtrl.updateFilters(); });',
          `${relPath} filter onchange cache rebuild`,
        );
        next = next.replace(
          'const graphCtrl = createSchoolGraph({state, visible, nodeColor});\nfunction refresh(){ graphCtrl.refresh(); }',
          'let graphCtrl = null;\nfunction refresh(){ if (graphCtrl) graphCtrl.refresh(); }',
        );
        next = patchOnce(
          next,
          'function refresh(){ if (renderer) renderer.refresh(); }',
          'let graphCtrl = null;\nfunction refresh(){ if (graphCtrl) graphCtrl.refresh(); }',
          `${relPath} graphCtrl declaration`,
        );
        next = patchOnce(
          next.replace('if (renderer) { graphCtrl.detach(); renderer.kill(); renderer = null; }', 'if (renderer) { renderer.kill(); renderer = null; }'),
          'if (renderer) { renderer.kill(); renderer = null; }',
          'graphCtrl.detach();\n  if (renderer) { renderer.kill(); renderer = null; }',
          `${relPath} graphCtrl detach on kill`,
        );
        next = patchOnce(
          next.replace('  graphCtrl.setGraph(graph);\n  renderer = new Sigma(', '  renderer = new Sigma('),
          '  renderer = new Sigma(graph, $("#graph"), {',
          '  graphCtrl.setGraph(graph);\n  renderer = graphCtrl.createRenderer($("#graph"), {',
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
        const legacyReducers = `    nodeReducer: graphCtrl.nodeReducer,
    edgeReducer: graphCtrl.edgeReducer
  });
  graphCtrl.setRenderer(renderer);
  renderer.on("enterNode", ({node}) => { graphCtrl.setHover(node); });
  renderer.on("leaveNode", () => { graphCtrl.setHover(null); });
  renderer.on("clickNode", ({node}) => select(node));
  renderer.on("clickStage", () => { graphCtrl.setSelection(null); });`;
        const newReducers = legacyReducers.replace('  });', '  }, select);').replaceAll('renderer.on(', 'renderer?.on(');
        next = next.replace(legacyReducers, () => newReducers);
        next = next.replace('renderer.getNodeDisplayData(n)', 'renderer?.getNodeDisplayData(n)');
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
          '  document.querySelectorAll("#nets button").forEach(b => b.classList.toggle("on", b.dataset.id === id));',
          '  document.querySelectorAll("#nets button").forEach(b => { const on = b.dataset.id === id; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false"); });',
          `${relPath} #nets aria-pressed sync`,
        );
        next = next.replace(
          '<button data-id="${n.id}"',
          '<button type="button" aria-pressed="false" data-id="${n.id}"',
        );
        next = next.replace(
          'return `<span class="link" data-p="${esc(id)}">${esc(p.name)}</span> <span class="dot" style="background:${(DEPT[p.dept] && DEPT[p.dept][1]) || "#999"}"></span>`;',
          'return `<button type="button" class="link" data-p="${esc(id)}">${esc(p.name)}</button> <span class="dot" aria-hidden="true" style="background:${(DEPT[p.dept] && DEPT[p.dept][1]) || "#999"}"></span>`;',
        );
        next = next.replace(
          'return `<span class="link" data-p="${esc(id)}">${esc(a.label || id)}</span> <span class="dot" style="background:${col}"></span>`;',
          'return `<button type="button" class="link" data-p="${esc(id)}">${esc(a.label || id)}</button> <span class="dot" aria-hidden="true" style="background:${col}"></span>`;',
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
  if (p) return \`<button type="button" class="link" data-p="\${esc(id)}">\${esc(p.name)}</button> <span class="dot" aria-hidden="true" style="background:\${(DEPT[p.dept] && DEPT[p.dept][1]) || "#999"}"></span>\`;
  if (graph && graph.hasNode(id)) {
    const a = graph.getNodeAttributes(id);
    const col = (DEPT[a.dept] && DEPT[a.dept][1]) || a.color || "#999";
    return \`<button type="button" class="link" data-p="\${esc(id)}">\${esc(a.label || id)}</button> <span class="dot" aria-hidden="true" style="background:\${col}"></span>\`;
  }
  return esc(id);
}`,
          `${relPath} ensureProfs and profLink fallback`,
        );
        const legacyShowProf = `async function showProf(id){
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
  if (!p) return;`;
        const nextShowProf = `async function showProf(id){
  const tok = ++detailSeq;
  let p = profs[id];
  if (!p && !profsLoaded) {
    const lbl = graph && graph.hasNode(id) ? graph.getNodeAttribute(id, "label") : "";
    $("#detail").innerHTML = \`\${lbl ? \`<h2>\${esc(lbl)}</h2>\` : ""}<p class="meta" role="status" aria-live="polite">正在加载教授详情…</p>\`;
    graphCtrl.announceStatus(lbl ? \`正在加载 \${lbl} 的教授详情…\` : "正在加载教授详情…");
    try {
      await ensureProfs();
    } catch (e) {
      if (tok === detailSeq) {
        $("#detail").innerHTML = \`\${lbl ? \`<h2>\${esc(lbl)}</h2>\` : ""}<p class="meta" role="alert">教授详情加载失败，请重试。</p>\`;
        graphCtrl.announceAlert(lbl ? \`\${lbl} 教授详情加载失败，请重试。\` : "教授详情加载失败，请重试。");
      }
      return;
    }
    if (tok !== detailSeq) return;
    p = profs[id];
    if (p) graphCtrl.announceStatus(\`已加载 \${p.name} 的教授详情\`);
  }
  if (!p) return;`;
        next = next.replace(legacyShowProf, () => nextShowProf);
        next = patchOnce(
          next,
          'function showProf(id){\n  const p = profs[id]; if (!p) return;',
          nextShowProf,
          `${relPath} async showProf`,
        );
        next = patchOnce(
          next,
          '<span class="tag link" data-t="${esc(t)}">${esc(graph.getNodeAttribute(t,"label"))}</span>',
          '<button type="button" class="tag link" data-t="${esc(t)}">${esc(graph.getNodeAttribute(t,"label"))}</button>',
          `${relPath} showTopic native button tags`,
        );
        next = patchOnce(
          next,
          `  $("#sugg").innerHTML = out.map(([n,a]) => \`<li data-n="\${esc(n)}"><span class="dot" style="background:\${nodeColor(a)}"></span> \${esc(a.label)} <span class="meta">\${a.kind==="prof"?DEPT[a.dept][0]:KIND[a.kind]}</span></li>\`).join("");
  $("#sugg").querySelectorAll("li").forEach(li => li.onclick = () => select(li.dataset.n, true));`,
          `  $("#sugg").innerHTML = out.map(([n,a]) => \`<li><button type="button" data-n="\${esc(n)}"><span class="dot" aria-hidden="true" style="background:\${nodeColor(a)}"></span> \${esc(a.label)} <span class="meta">\${a.kind==="prof"?DEPT[a.dept][0]:KIND[a.kind]}</span></button></li>\`).join("");
  $("#sugg").querySelectorAll("button[data-n]").forEach(btn => btn.onclick = () => select(btn.dataset.n, true));
  graphCtrl.announceSearch(q, out.length);`,
          `${relPath} #sugg native button suggestions`,
        );
        next = patchOnce(
          next,
          '(async () => {\n  const [idx, pr] = await Promise.all([fetch("data/index.json").then(r => r.json()), fetch("data/profs.json").then(r => r.json())]);\n  profs = pr;',
          '(async () => {\n  const idx = await fetch("data/index.json").then(r => r.json());',
          `${relPath} startup IIFE defer profs.json`,
        );
        if (!next.includes('DOMContentLoaded')) {
          const schoolBootStart = '(async () => {\n  const idx = await fetch("data/index.json").then(r => r.json());';
          const schoolBootEnd = '  const want = location.hash.slice(1); loadNet(idx.some(n => n.id === want) ? want : "main");\n})();\n</script>';
          next = patchOnce(
            next,
            schoolBootStart,
            'function boot(){\n  graphCtrl = createSchoolGraph({state, visible, nodeColor});\n  ' + schoolBootStart,
            `${relPath} school boot wrapper start`,
          );
          next = patchOnce(
            next,
            schoolBootEnd,
            '  const want = location.hash.slice(1); loadNet(idx.some(n => n.id === want) ? want : "main");\n})();\n}\nif (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true }); else boot();\n</script>',
            `${relPath} school boot wrapper end`,
          );
        }
      }

      // top20 & cn-top20: raise .pc .rk and .dh .big contrast from var(--line) to var(--muted),
      // and wrap scholar names in native <a href="#<id>"> links with clean row-click delegation.
      if (pNorm.endsWith('/top20/index.html') || pNorm.endsWith('/cn-top20/index.html')) {
        const relPath = relative(out, p).split(sep).join('/');
        next = next.replace(
          '.pc .rk { position: absolute; top: 12px; right: 14px; font: 900 26px var(--display); color: var(--line); }',
          '.pc .rk { position: absolute; top: 12px; right: 14px; font: 900 26px var(--display); color: var(--muted); }',
        );
        next = next.replace(
          '.dh .big { font: 900 72px/1 var(--display); color: var(--line); }',
          '.dh .big { font: 900 72px/1 var(--display); color: var(--muted); }',
        );
        next = patchOnce(
          next,
          '.rank-tbl .nm { font-weight: 500; color: var(--ink); }',
          '.rank-tbl .nm { font-weight: 500; color: var(--ink); }\n.rank-tbl .nm a { color: inherit; }\n.rank-tbl .nm a:hover { color: var(--accent); }',
          `${relPath} .rank-tbl .nm a CSS`,
        );
        next = patchOnce(
          next,
          '<div class="nm">${esc(p.n)}</div>',
          '<div class="nm"><a href="#${p.id}">${esc(p.n)}</a></div>',
          `${relPath} ranking row native anchor`,
        );
        next = patchOnce(
          next,
          'app.querySelectorAll(".rank-tbl tbody tr").forEach(tr => tr.onclick = () => location.hash = tr.dataset.id);',
          'app.querySelectorAll(".rank-tbl tbody tr").forEach(tr => tr.onclick = e => { if (e.target.closest("a,button")) return; location.hash = tr.dataset.id; });',
          `${relPath} ranking row click delegation`,
        );
        next = patchOnce(
          next,
          'const s = d3.select(el).append("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("height", H);',
          'const s = RA.svg(el, W, H);',
          `${relPath} ego graph RA.svg`,
        );
      }

      // compare: use minmax(0, 1fr) and min-width: 0 on .vs children per WCAG 2.2 Technique C32 so .tbl-wrap scrolls locally.
      if (pNorm.endsWith('/compare/index.html')) {
        const oldVsCss = '.vs { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }\n@media (max-width: 760px) { .vs { grid-template-columns: 1fr; } }';
        const newVsCss = '.vs { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 18px; }\n.vs > * { min-width: 0; }\n@media (max-width: 760px) { .vs { grid-template-columns: minmax(0, 1fr); } }';
        next = patchOnce(next, oldVsCss, newVsCss, 'compare .vs 320px reflow');
      }

      // schools directory: WCAG 1.4.11 control borders on #find-school and #clear.
      if (pNorm.endsWith('/schools/index.html')) {
        next = patchOnce(
          next,
          '#find-school { flex:1; min-width:min(230px,100%); padding:10px 13px; border-radius:9px; border:1px solid var(--line); font:14px var(--body); color:var(--ink); background:var(--raise); }',
          '#find-school { flex:1; min-width:min(230px,100%); padding:10px 13px; border-radius:9px; border:1px solid var(--control-border); font:14px var(--body); color:var(--ink); background:var(--raise); }',
          'schools/index.html #find-school --control-border',
        );
        next = patchOnce(
          next,
          '#clear { padding:6px 10px; background:var(--raise); color:var(--accent); border:1px solid var(--line); border-radius:8px; cursor:pointer; }',
          '#clear { padding:6px 10px; background:var(--raise); color:var(--accent); border:1px solid var(--control-border); border-radius:8px; cursor:pointer; }',
          'schools/index.html #clear --control-border',
        );
      }

      // schools/index.html: render <h2> school titles beneath <h1> and keep matching .sc h2 styles.
      if (pNorm.endsWith('/schools/index.html')) {
        next = patchOnce(next, '.sc h3 { margin: 14px 0 2px; font-size: 20px; }', '.sc h2 { margin: 14px 0 2px; font-size: 20px; }', 'schools .sc h2 margin/size');
        next = patchOnce(next, '.sc h3 a { color: var(--ink); } .sc h3 a::after { content: ""; position: absolute; inset: 0; z-index: 1; }', '.sc h2 a { color: var(--ink); } .sc h2 a::after { content: ""; position: absolute; inset: 0; z-index: 1; }', 'schools .sc h2 a');
        next = patchOnce(next, '.sc.off { opacity: .82; } .sc.off h3 a { color: var(--ink-2); }', '.sc.off { opacity: .82; } .sc.off h2 a { color: var(--ink-2); }', 'schools .sc.off h2 a');
        next = patchOnce(next, '.sc h3 { overflow-wrap:anywhere; }', '.sc h2 { overflow-wrap:anywhere; }', 'schools .sc h2 overflow-wrap');
        next = patchOnce(next, '<h3><a href="../${path}">${en?original:zh}</a></h3>', '<h2><a href="../${path}">${en?original:zh}</a></h2>', 'schools card() h2');
      }

      // Quantum Chemistry maps: mount canvasControls inside <main id="main"> instead of after it.
      if (QUANTUM_CHEM_MAPS.some((dir) => pNorm.endsWith(`/${dir}/index.html`))) {
        next = patchOnce(
          next,
          'insertAfter: document.getElementById("main"),',
          'container: document.getElementById("main"),',
          `${relative(out, p).split(sep).join('/')} canvasControls container #main`,
        );
      }

      // na-companies: native <button type="button"> inside sortable <th> with aria-sort synchronization,
      // and native <button type="button"> legend filters (.mapleg .pill) with aria-pressed synchronization.
      if (pNorm.endsWith('/na-companies/index.html')) {
        next = patchOnce(
          next,
          '.filters input,.filters select{font:inherit;font-size:14px;padding:7px 10px;border:1px solid var(--line);border-radius:8px;background:var(--raise);color:var(--ink)}',
          '.filters input,.filters select{font:inherit;font-size:14px;padding:7px 10px;border:1px solid var(--control-border);border-radius:8px;background:var(--raise);color:var(--ink)}\n.filters input:focus-visible,.filters select:focus-visible{outline:2px solid var(--accent);outline-offset:2px}',
          'na-companies filter control border and focus-visible',
        );
        const oldThCss = 'table.sortable th{cursor:pointer} table.sortable th:hover{color:var(--accent)}';
        const newThCss = 'table.sortable th{padding:0} table.sortable th button.th-sort{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;gap:4px;width:100%;padding:8px 12px;cursor:pointer;color:inherit;font:inherit;text-align:inherit} table.sortable th.n button.th-sort{justify-content:flex-end} table.sortable th button.th-sort:hover{color:var(--accent)} table.sortable th button.th-sort:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}';
        next = patchOnce(next, oldThCss, newThCss, 'na-companies th-sort CSS');

        // An existing copy already has the complete legend rule except for the border.
        // Upgrade it before matching the upstream suffix, or the old rule is duplicated.
        const legend = '.mapleg button.pill{cursor:pointer;font-family:inherit;line-height:inherit;appearance:none';
        next = next.replace(legend + '}', legend + ';border-color:var(--control-border)}');
        next = patchOnce(
          next,
          '.mapleg .pill.off{opacity:.35}',
          '.mapleg button.pill{cursor:pointer;font-family:inherit;line-height:inherit;appearance:none;border-color:var(--control-border)} .mapleg button.pill:focus-visible{outline:2px solid var(--accent);outline-offset:2px} .mapleg .pill.off{opacity:.35}',
          'na-companies mapleg button CSS',
        );
        next = next.replace(
          /<div class="legend mapleg">([\s\S]*?)<\/div>/g,
          (whole, inner) => '<div class="legend mapleg">' + inner.replace(
            /<span class="pill" data-cat="([^"]+)" style="cursor:pointer">([\s\S]*?)<\/span>/g,
            '<button type="button" class="pill" data-cat="$1" aria-pressed="false">$2</button>',
          ) + '</div>',
        );
        const oldLegendJs = `  // map legend filter
  document.querySelectorAll('.mapfig').forEach(fg=>{const on=new Set();fg.querySelectorAll('.mapleg .pill').forEach(p=>p.addEventListener('click',()=>{const c=p.dataset.cat;on.has(c)?on.delete(c):on.add(c);
    fg.querySelectorAll('.mapleg .pill').forEach(q=>q.classList.toggle('off',on.size&&!on.has(q.dataset.cat)));
    fg.querySelectorAll('.mdot').forEach(d=>d.style.display=(!on.size||on.has(d.dataset.cat))?'':'none');}));});`;
        const newLegendJs = `  // map legend filter
  document.querySelectorAll('.mapfig').forEach(fg=>{const on=new Set();const pills=[...fg.querySelectorAll('.mapleg button.pill')];pills.forEach(p=>{p.setAttribute('aria-pressed','false');p.addEventListener('click',()=>{const c=p.dataset.cat;on.has(c)?on.delete(c):on.add(c);
    pills.forEach(q=>{const active=on.has(q.dataset.cat);q.setAttribute('aria-pressed',active?'true':'false');q.classList.toggle('off',on.size&&!active);});
    fg.querySelectorAll('.mdot').forEach(d=>d.style.display=(!on.size||on.has(d.dataset.cat))?'':'none');});});});`;
        next = patchOnce(next, oldLegendJs, newLegendJs, 'na-companies map legend filter buttons JS');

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
        next = next.replace('<script src="../../../shared-widgets.js"></script>', '<script src="../../../shared-widgets.js" defer></script>');
        if (!next.includes('DOMContentLoaded')) {
          next = patchOnce(
            next,
            "<script>\n(function(){\n  const tip=document.getElementById('tip')",
            "<script>\n(function(){\n  function boot(){\n  const tip=document.getElementById('tip')",
            'na-companies boot wrapper start',
          );
          next = patchOnce(
            next,
            '\n})();\n</script>\n</body>',
            "\n  }\n  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',boot,{once:true});else boot();\n})();\n</script>\n</body>",
            'na-companies boot wrapper end',
          );
        }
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
  if (siteCss.includes('#6b767d') || siteCss.includes('#2a78d6') || siteCss.includes('#e0542a') || siteCss.includes('#3987e5') || siteCss.includes('#1baf7a')) {
    throw new Error('vendor-atlas: low-contrast color token still present in assets/site.css');
  }
  if (!siteCss.includes('text-decoration: underline; text-underline-offset: 2px;')) {
    throw new Error('vendor-atlas: missing inline link underline rule in assets/site.css');
  }
  if (!siteCss.includes('--control-border: #76828a;') || !siteCss.includes('--control-border: #6e7d87;')) {
    throw new Error('vendor-atlas: missing --control-border token in assets/site.css');
  }
  if (!siteCss.includes('minmax(min(100%, 300px), 1fr)')) {
    throw new Error('vendor-atlas: missing 320px reflow .cards grid rule in assets/site.css');
  }
  const compare = readFileSync(join(out, 'compare', 'index.html'), 'utf8');
  if (!compare.includes('grid-template-columns: minmax(0, 1fr)') || !compare.includes('.vs > * { min-width: 0; }')) {
    throw new Error('vendor-atlas: missing 320px reflow .vs grid rules in compare/index.html');
  }
  const navJs = readFileSync(join(out, 'assets', 'nav.js'), 'utf8');
  if (!navJs.includes('bindReorderButtons') || !navJs.includes('button.ra-mv') || !navJs.includes('e.altKey')) {
    throw new Error('vendor-atlas: missing keyboard/single-pointer reordering controls in assets/nav.js');
  }
  if (!navJs.includes('ra-skip') || !navJs.includes('Skip to main content')) {
    throw new Error('vendor-atlas: missing bilingual skip link in assets/nav.js');
  }
  if (navJs.includes('#2a78d6') || navJs.includes('#1baf7a') || navJs.includes('#e0542a')) {
    throw new Error('vendor-atlas: low-contrast badge fallback still present in assets/nav.js');
  }
  if (!navJs.includes(':root[data-theme="dark"] .ra-sch .fl') || !navJs.includes('color:#0f1519') || !navJs.includes('var(--ca,#2cc48c)')) {
    throw new Error('vendor-atlas: missing dark-mode country badge contrast rules in assets/nav.js');
  }
  if (!navJs.includes('scroll-padding-top') || !navJs.includes('--ra-nav-height')) {
    throw new Error('vendor-atlas: missing dynamic scroll-padding-top rule in assets/nav.js');
  }
  if (
    !navJs.includes('--ra-control-border:') ||
    !/\.ra-theme\{[^}]*var\(--ra-control-border\)/.test(navJs) ||
    !/\.ra-reorder-btn\{[^}]*var\(--ra-control-border\)/.test(navJs) ||
    !/\.ra-mv\{[^}]*var\(--ra-control-border\)/.test(navJs) ||
    !/\.ra-pill:hover\{[^}]*border-color:var\(--ra-control-border\)/.test(navJs) ||
    !/\.ra-pill\[aria-current\]\{[^}]*border-color:var\(--ra-control-border\)/.test(navJs) ||
    !/input\[type="search"\],select,#nets button:not\(\.on\),#themeBtn,\.seg,\.close,\.collab button,\.toggle\{border-color:var\(--ra-control-border\)\}/.test(navJs)
  ) {
    throw new Error('vendor-atlas: missing --ra-control-border token or control border rules in assets/nav.js');
  }
  const canadaCss = readFileSync(join(out, 'canada', 'canada.css'), 'utf8');
  for (const [label, re] of [
    ['.zoom', /\.zoom\s*\{[^}]*border:1px solid var\(--control-border\)/],
    ['.searchbox', /\.searchbox\s*\{[^}]*border:1px solid var\(--control-border\)/],
    ['.atlas select', /\.atlas select\s*\{[^}]*border:1px solid var\(--control-border\)/],
    ['.atlas .pager button', /\.atlas \.pager button\s*\{[^}]*border:1px solid var\(--control-border\)/],
    ['.atlas .index-context button', /\.atlas \.index-context button\s*\{[^}]*border:1px solid var\(--control-border\)/],
  ]) {
    if (!re.test(canadaCss)) {
      throw new Error(`vendor-atlas: missing --control-border on ${label} in canada/canada.css`);
    }
  }
  const schoolsHtml = readFileSync(join(out, 'schools', 'index.html'), 'utf8');
  if (
    !/#find-school\s*\{[^}]*border:1px solid var\(--control-border\)/.test(schoolsHtml) ||
    !/#clear\s*\{[^}]*border:1px solid var\(--control-border\)/.test(schoolsHtml)
  ) {
    throw new Error('vendor-atlas: missing --control-border on #find-school or #clear in schools/index.html');
  }
  for (const asset of ['map-renderer.js', 'charts.js']) {
    if (!readFileSync(join(out, 'assets', asset), 'utf8').includes('MolAstriaWidgets.createTooltip(')) throw new Error(`vendor-atlas: missing tooltip controller in ${asset}`);
  }
  const chartsJs = readFileSync(join(out, 'assets', 'charts.js'), 'utf8');
  if (
    !chartsJs.includes('RA.svg = svg') ||
    !chartsJs.includes('.attr("role", "img")') ||
    !chartsJs.includes('aria-labelledby') ||
    !chartsJs.includes('aria-describedby')
  ) {
    throw new Error('vendor-atlas: assets/charts.js must expose RA.svg with role="img", aria-labelledby, and aria-describedby');
  }
  for (const dir of [...QUANTUM_CHEM_MAPS, 'na-companies', 'top20', 'cn-top20', 'compare']) {
    const html = readFileSync(join(out, dir, 'index.html'), 'utf8');
    if (html.split('src="../../../shared-widgets.js"').length !== 2) throw new Error(`vendor-atlas: expected one shared-widgets script in ${dir}`);
    if (QUANTUM_CHEM_MAPS.includes(dir)) {
      if (!html.includes('canvasControls(mapCanvas') || !html.includes('../assets/map-renderer.js')) {
        throw new Error(`vendor-atlas: missing keyboard map controls in ${dir}`);
      }
      if (html.includes('insertAfter: document.getElementById("main")') || !html.includes('container: document.getElementById("main")')) {
        throw new Error(`vendor-atlas: canvasControls must mount inside #main via container in ${dir}/index.html`);
      }
    }
  }
  const companies = readFileSync(join(out, 'na-companies', 'index.html'), 'utf8');
  if (!companies.includes('border:1px solid var(--control-border)') || !companies.includes('.filters input:focus-visible,.filters select:focus-visible')) {
    throw new Error('vendor-atlas: missing --control-border or :focus-visible rules on .filters in na-companies/index.html');
  }
  if (!companies.includes("btn.className='th-sort'") || !companies.includes("th.setAttribute('aria-sort'")) {
    throw new Error('vendor-atlas: missing accessible sortable table headers in na-companies/index.html');
  }
  if (companies.includes('<span class="pill" data-cat=') || !companies.includes('<button type="button" class="pill" data-cat=') || !companies.includes("q.setAttribute('aria-pressed'")) {
    throw new Error('vendor-atlas: map legend filters must be native <button type="button"> elements with aria-pressed in na-companies/index.html');
  }
  for (const rel of ['top20/index.html', 'cn-top20/index.html']) {
    const t = readFileSync(join(out, rel), 'utf8');
    if (t.includes('.pc .rk { position: absolute; top: 12px; right: 14px; font: 900 26px var(--display); color: var(--line); }')) {
      throw new Error(`vendor-atlas: low-contrast .pc .rk still present in ${rel}`);
    }
    if (!t.includes('<div class="nm"><a href="#${p.id}">${esc(p.n)}</a></div>') || !t.includes('e.target.closest("a,button")')) {
      throw new Error(`vendor-atlas: missing native ranking row anchor link or clean click delegation in ${rel}`);
    }
    if (t.includes('d3.select(el).append("svg")') || !t.includes('const s = RA.svg(el, W, H);')) {
      throw new Error(`vendor-atlas: ego graph must use RA.svg(el, W, H) in ${rel}`);
    }
  }
  const uoft = readFileSync(join(out, 'uoft', 'index.html'), 'utf8');
  if (!uoft.includes('<label for="colorBy">') || !uoft.includes('min-width:24px;min-height:24px')) {
    throw new Error('vendor-atlas: missing school page label or 24px target size in uoft/index.html');
  }
  if (!existsSync(schoolGraphDst) || readFileSync(schoolGraphDst, 'utf8') !== readFileSync(schoolGraphSrc, 'utf8')) {
    throw new Error('vendor-atlas: assets/school-graph.js is missing or out of sync with tools/atlas-school-graph.js');
  }
  const schoolGraphCode = readFileSync(schoolGraphDst, 'utf8');
  if (
    !schoolGraphCode.includes('setAttribute("role", "region")') ||
    !schoolGraphCode.includes('setAttribute("aria-label", label)') ||
    !schoolGraphCode.includes('setAttribute("aria-hidden", "true")')
  ) {
    throw new Error('vendor-atlas: assets/school-graph.js must label #graph as role="region" and hide Sigma canvases with aria-hidden="true"');
  }
  if (schoolPages < 33 || schoolPageFiles.length < 33) {
    throw new Error(`vendor-atlas: expected at least 33 school pages, found ${schoolPages}`);
  }
  for (const { path: pagePath, rel, assetPrefix } of schoolPageFiles) {
    const html = readFileSync(pagePath, 'utf8');
    if (!html.includes('aside:not(.right) h2,h3{font-size:12px;')) {
      throw new Error(`vendor-atlas: missing aside h2 visual style rule in ${rel}`);
    }
    const leftAside = /<aside tabindex="0" aria-label="筛选面板">([\s\S]*?)<\/aside>/.exec(html);
    if (!leftAside || !leftAside[1].includes('<h2>') || leftAside[1].includes('<h3>')) {
      throw new Error(`vendor-atlas: left <aside> headings must use <h2> without skipped <h3> in ${rel}`);
    }
    if (!html.includes('#graph{position:relative;background:var(--canvas);overflow:hidden;min-width:0;max-width:100%}')) {
      throw new Error(`vendor-atlas: missing #graph reflow containment CSS in ${rel}`);
    }
    if (!html.includes('<main id="main" tabindex="-1">')) {
      throw new Error(`vendor-atlas: missing <main id="main" tabindex="-1"> in ${rel}`);
    }
    const expectedScript = `<script src="${assetPrefix}school-graph.js" defer></script>`;
    if (!html.includes(expectedScript)) {
      throw new Error(`vendor-atlas: missing ${expectedScript} in ${rel}`);
    }
    if (
      !html.includes('createSchoolGraph({state, visible, nodeColor})') ||
      !html.includes('nodeReducer: graphCtrl.nodeReducer') ||
      !html.includes('edgeReducer: graphCtrl.edgeReducer') ||
      !html.includes('graphCtrl.createRenderer(') ||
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
    if (!html.includes('<button type="button" id="themeBtn"') || !/<button[^>]*id="themeBtn"[^>]*aria-label="[^"]+"/.test(html)) {
      throw new Error(`vendor-atlas: #themeBtn must be a button with a non-empty aria-label in ${rel}`);
    }
    if (!html.includes('id="stats" role="status" aria-live="polite"') || !html.includes('id="loading" role="status" aria-live="polite"')) {
      throw new Error(`vendor-atlas: #stats and #loading must have role="status" aria-live="polite" in ${rel}`);
    }
    if (!html.includes('b.setAttribute("aria-pressed", on ? "true" : "false")')) {
      throw new Error(`vendor-atlas: #nets buttons must synchronize aria-pressed in loadNet() in ${rel}`);
    }
    if (html.includes('<span class="link" data-p=') || !html.includes('<button type="button" class="link" data-p=')) {
      throw new Error(`vendor-atlas: professor links must be native <button type="button"> elements in ${rel}`);
    }
    if (html.includes('<span class="tag link" data-t=') || !html.includes('<button type="button" class="tag link" data-t=')) {
      throw new Error(`vendor-atlas: topic tag links must be native <button type="button"> elements in ${rel}`);
    }
    if (html.includes('querySelectorAll("li").forEach(li => li.onclick') || !html.includes('<li><button type="button" data-n=') || !html.includes('graphCtrl.announceSearch(')) {
      throw new Error(`vendor-atlas: #sugg must use native <button type="button"> elements and announce search counts in ${rel}`);
    }
    if (!html.includes('role="status" aria-live="polite">正在加载教授详情…') || !html.includes('role="alert">教授详情加载失败，请重试。') || !html.includes('graphCtrl.announceStatus(') || !html.includes('graphCtrl.announceAlert(')) {
      throw new Error(`vendor-atlas: async #detail loading/error states must announce via live regions in ${rel}`);
    }
  }
  for (const { path: pagePath, rel } of htmlPageFiles) {
    const html = readFileSync(pagePath, 'utf8');
    for (const match of html.matchAll(/<script\b[^>]*\bsrc\s*=[^>]*>/gi)) {
      const tag = match[0];
      if (!/\b(defer|async)\b/i.test(tag) && !/\btype\s*=\s*["']?module\b/i.test(tag)) {
        throw new Error(`vendor-atlas: parser-blocking external script in ${rel}: ${tag}`);
      }
    }
  }
  const inspectorJs = readFileSync(join(out, 'canada', 'inspector.js'), 'utf8');
  if (inspectorJs.includes('<div class="minihead">') || !inspectorJs.includes('<h3 class="minihead">${L("校内概览","At a glance")}</h3>')) {
    throw new Error('vendor-atlas: canada/inspector.js home() must render <h3 class="minihead"> above <h4> sections');
  }
  if (!canadaCss.includes('.atlas h3.minihead')) {
    throw new Error('vendor-atlas: canada/canada.css must style .atlas h3.minihead to preserve minihead typography');
  }
  const publicationsJs = readFileSync(join(out, 'canada', 'publications.js'), 'utf8');
  if (
    publicationsJs.includes('localeCompare') ||
    !publicationsJs.includes('const sortedCache = new Map()') ||
    !publicationsJs.includes('text:null') ||
    !publicationsJs.includes('if(rows.length>=limit)break;')
  ) {
    throw new Error('vendor-atlas: canada/publications.js must use progressive shard loading, lazy norm(), and cached ASCII date sorting');
  }
  const directoryJs = readFileSync(join(out, 'canada', 'directory.js'), 'utf8');
  if (
    !directoryJs.includes('currentWorksKey') ||
    !directoryJs.includes('function renderPage(terms)') ||
    !directoryJs.includes('limit:need') ||
    !directoryJs.includes('worksComplete&&currentWorksKey()===worksKey')
  ) {
    throw new Error('vendor-atlas: canada/directory.js must cache works pagination and load all shards on CSV export');
  }
  if (schoolsHtml.includes('<h3><a href="../${path}">') || !schoolsHtml.includes('<h2><a href="../${path}">${en?original:zh}</a></h2>')) {
    throw new Error('vendor-atlas: schools/index.html card() must render <h2> beneath <h1>');
  }
  if (schoolsHtml.includes('.sc h3') || schoolsHtml.includes('.sc.off h3') || !schoolsHtml.includes('.sc h2 { margin: 14px 0 2px; font-size: 20px; }')) {
    throw new Error('vendor-atlas: schools/index.html must style .sc h2 identically to former .sc h3');
  }
  verifyQuantumChemMapSplits(out);
}
verifyAtlasA11y();

let commit = '';
if (!inPlace) {
  try { commit = execFileSync('git', ['-C', src, 'rev-parse', '--short=7', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { commit = 'local'; }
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
