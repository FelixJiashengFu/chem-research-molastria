// Build the offline single-file edition: every module inlined into one HTML file.
//   deno run --allow-read --allow-write tools/bundle-single.ts [out.html]
// Pages run in a srcdoc iframe. A small shim stands in for location / history and turns in-site links into
// messages to the wrapper, which swaps pages and keeps #page=…&query=…&anchor=… in the address bar.
// The two data catalogs are embedded once in the wrapper and handed to the pages through `parent`.
// Links to pages that only exist online (static guide / resource directory, downloads) open the live site.
import { parse, type DefaultTreeAdapterMap } from 'npm:parse5@8.1.1';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = new URL("../", import.meta.url);
const pub = new URL("public/", repo);
const cfg = JSON.parse(await Deno.readTextFile(new URL("site.config.json", repo)));
const SITE: string = cfg.siteUrl.endsWith("/") ? cfg.siteUrl : cfg.siteUrl + "/";
const out = Deno.args[0] ?? fileURLToPath(new URL("dist/MolAstria-单文件版.html", repo));

const PAGES: Record<string, { file: string; title: string }> = {
  search: { file: "index.html", title: "统一搜索" },
  network: { file: "hub/network.html", title: "网状查询" },
  manual: { file: "manual/index.html", title: "讲解手册" },
  journals: { file: "journals/index.html", title: "期刊发表" },
  scimodels: { file: "scimodels/index.html", title: "科学大模型" },
  videos: { file: "videos/index.html", title: "教学视频" },
  fundamental: { file: "fundamental-science/index.html", title: "进一步基础科学发现" },
  quantum: { file: "quantum/index.html", title: "量子嘉年华" },
  quantumbio: { file: "quantum/biology/index.html", title: "量子生物学" },
  atlas: { file: "atlas/index.html", title: "数据库" },
  hub: { file: "hub/index.html", title: "论文与社区" },
  lab: { file: "lab/index.html", title: "AI 实验室" },
  dance: { file: "dance/index.html", title: "Particle/Dance" },
  train: { file: "train/index.html", title: "训练 Agent" },
};
const DATA_FILES = new Set(["merged-data.js", "catalog-boot.js", "hub/data.js", "atlas/resources.js", "atlas/guides-zh.js", "atlas/guides-en.js"]);
const read = (path: string) => Deno.readTextFile(new URL(path, pub));
const resolve = (from: string, ref: string) => new URL(ref, new URL(from, "https://x.invalid/")).pathname.slice(1);
const favicon = `data:image/svg+xml;base64,${btoa(await read("favicon.svg"))}`;
const safeScript = (js: string) => js.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
const style = async (path: string, attrs = "") => `<style${attrs}>\n${(await read(path)).replace(/<\/style/gi, "<\\/style")}\n</style>`;
const rewrite = (js: string) => js
  .replace(/(?<![\w.$])location\.(hash|search|pathname)\b/g, "window.__CHEM_LOCATION__.$1")
  .replace(/(?<![\w.$])history\.replaceState\(/g, "window.__CHEM_HISTORY__.replaceState(");

const FILES = Object.fromEntries(Object.entries(PAGES).map(([k, v]) => [k, v.file]));
const SHIM = `window.__CHEM_PAGE_CONFIG__ = __CHEM_CONFIG_PLACEHOLDER__;
(() => {
  const config = window.__CHEM_PAGE_CONFIG__;
  const root = 'https://chemresearch.invalid/';
  const site = ${JSON.stringify(SITE)};
  const files = ${JSON.stringify(FILES)};
  const paths = new Map();
  for (const [page, file] of Object.entries(files)) {
    paths.set(file, page);
    if (file.endsWith('index.html')) paths.set(file.slice(0, -'index.html'.length), page);
  }
  const currentFile = files[config.page];
  const address = {pathname:'/'+currentFile, search:config.search||'', hash:config.hash||''};
  window.__CHEM_LOCATION__ = address;
  try { window.CHEMRESEARCH_DATA = window.CHEMRESEARCH_DATA || parent.CHEMRESEARCH_DATA; window.CHEMVIS_DATA = window.CHEMVIS_DATA || parent.CHEMVIS_DATA; window.CHEMDB_CONTENT = window.CHEMDB_CONTENT || parent.CHEMDB_CONTENT; window.CHEMDB_GUIDES_EN = window.CHEMDB_GUIDES_EN || parent.CHEMDB_GUIDES_EN; } catch {}
  const route = () => ({page:config.page,search:address.search,hash:address.hash});
  const publish = () => parent.postMessage({type:'chem-state',route:route()},'*');
  window.__CHEM_HISTORY__ = {
    pushState(_state,_title,url) {
      const u = new URL(String(url),root+currentFile+address.search+address.hash);
      address.search=u.search;address.hash=u.hash;
      parent.postMessage({type:'chem-push',route:route()},'*');
    },
    replaceState(_state,_title,url) {
      if(url!==undefined && url!==null) {
        const u = new URL(String(url),root+currentFile+address.search+address.hash);
        address.search=u.search;address.hash=u.hash;publish();
      }
    },
    reload(search) {
      address.search=search;
      parent.postMessage({type:'chem-reload',route:route()},'*');
    }
  };
  window.__CHEM_LINK__ = path => root + path;
  const resolveLink = raw => {
    const u=new URL(raw,root+currentFile+address.search+address.hash);
    if(u.origin!==new URL(root).origin)return null;
    const path=u.pathname.replace(/^\\//,'');
    const page=paths.get(path);
    return page?{page,search:u.search,hash:u.hash}:{online:site+path+u.search+u.hash};
  };
  const anchorElement = () => {
    try { return address.hash ? document.getElementById(decodeURIComponent(address.hash.slice(1))) : null; }
    catch { return null; }
  };
  document.addEventListener('click',event=>{
    const link=event.target.closest('a[href]');if(!link)return;
    const raw=link.getAttribute('href');
    if(!raw || /^(data:|blob:|mailto:|tel:|https?:)/i.test(raw) && !raw.startsWith(root))return;
    const next=resolveLink(raw);if(!next)return;
    event.preventDefault();
    if(next.online){window.open(next.online,'_blank','noopener');return;}
    if(next.page===config.page && next.search===address.search) {
      address.hash=next.hash;
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      const target=anchorElement();
      if(target)target.scrollIntoView({behavior:'smooth'});
      else if(!next.hash)window.scrollTo({top:0});
      publish();
    } else parent.postMessage({type:'chem-nav',route:next},'*');
  },true);
  document.addEventListener('DOMContentLoaded',()=>{
    anchorElement()?.scrollIntoView();
  });
})();`;

// Use the HTML parser for tag boundaries, keeping the original page source intact.
function localScripts(html: string) {
  const scripts: [string, string, boolean][] = [];
  function visit(node: DefaultTreeAdapterMap["node"]) {
    if ("tagName" in node && node.tagName === "script") {
      const src = node.attrs.find((a) => a.name === "src")?.value;
      if (!src || node.attrs.some((a) => a.name !== "src" && a.name !== "defer")) return;
      const loc = node.sourceCodeLocation;
      if (!loc?.endTag) throw new Error(`Unclosed script tag for ${src}`);
      scripts.push([html.slice(loc.startOffset, loc.endOffset), src, node.attrs.some((a) => a.name === "defer")]);
    } else if ("childNodes" in node) {
      for (const child of node.childNodes) visit(child);
    }
  }
  visit(parse(html, { sourceCodeLocationInfo: true }));
  return scripts;
}

async function bundlePage(file: string) {
  let html = await read(file);
  html = html.replace(/\s*<!-- seo:start -->[\s\S]*?<!-- seo:end -->/, "");
  html = html.replace(/\s*<!-- pwa:start -->[\s\S]*?<!-- pwa:end -->/, ""); // manifest and home-screen tags (build-seo.ts) are for the website only
  html = html.replace(/<link rel="icon"[^>]*>/, `<link rel="icon" href="${favicon}" type="image/svg+xml">`);
  html = html.replace(/\s*<link rel="icon" href="[^"]*favicon-\d+\.png"[^>]*>/g, ""); // the PNG sizes are for search engines; the inlined SVG covers the single file
  html = html.replace(/\s*<link\b[^>]*\brel="preload"[^>]*>/gi, ""); // data is injected by the wrapper shim; srcdoc iframes cannot resolve relative preload links
  // Decorative videos are not inlined (too large): each one is replaced by its poster image, inlined like the favicon.
  for (const [tag, poster] of [...html.matchAll(/<video\b[^>]*\bposter="([^"]+)"[^>]*><\/video>/g)]) {
    let bin = "";
    for (const b of await Deno.readFile(new URL(resolve(file, poster), pub))) bin += String.fromCharCode(b);
    const type = poster.endsWith(".webp") ? "image/webp" : "image/png";
    html = html.replace(tag, () => `<img src="data:${type};base64,${btoa(bin)}" alt="">`);
  }
  // Inline optional assets for disk use before their callers run.
  if (file === "index.html") {
    html = html.replace('<script src="app.js" defer>', '<script src="websearch/web-core.js" defer></script><script src="websearch/web.js" defer></script><script src="app.js" defer>');
    // home-hero.js fetches the page curl after the page is quiet; here it has to be in the file already.
    html = html.replace('<script src="home-hero.js" defer>', '<script src="home-curl-models.js" defer></script><script src="home-curl.js" defer></script><script src="home-hero.js" defer>');
  }
  const panelStyles = await style("nav/nav-panels.css");
  html = html.replace("</head>", () => panelStyles + "</head>");
  // Stylesheets.
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)];
  for (const [tag, href] of links) {
    const css = await style(resolve(file, href));
    html = html.replace(tag, () => css);
  }
  // Scripts: data files come from the wrapper; the AI modules are inlined so nothing loads lazily.
  // Deferred scripts move to the end of <body> in their original order, which keeps their timing.
  const scripts = localScripts(html);
  const deferred: string[] = [];
  let sawAI = false;
  for (const [tag, src, defer] of scripts) {
    const path = resolve(file, src);
    if (DATA_FILES.has(path)) { html = html.replace(tag, ""); continue; }
    if (path === "cite/cite.js") {
      const css = await style("cite/cite.css", " data-cite-css");
      html = html.replace("</head>", () => `${css}\n</head>`);
    }
    if (path.startsWith("ai/")) sawAI = true;
    let code = path.startsWith("ai/") ? await read(path) : rewrite(await read(path));
    if (path === "shared-nav.js") code = rewrite(await read("nav/nav-download.js")) + "\n" + code;
    if (path === "md/md-deepmd.js") {
      code = (await read("md/md-deepmd-model.js")) + "\n" + code;
    }
    if (path === "lab/chem.js") {
      const rdkit = await read("lab/vendor/rdkit/RDKit_minimal.js");
      const wasm = await read("lab/vendor/rdkit/RDKit_wasm_gzip.js");
      code = [rdkit, wasm, code].join("\n");
    }
    const inline = `<script>\n${safeScript(code)}\n</script>`;
    if (defer) { deferred.push(inline); html = html.replace(tag, ""); } else html = html.replace(tag, () => inline);
  }
  if (!sawAI) for (const p of ["ai/config.js", "ai/ai.js"]) deferred.push(`<script>\n${safeScript(await read(p))}\n</script>`);
  for (const p of ["nav/nav-panels.js", "nav/nav-lang-restore.js"]) deferred.push(`<script>\n${safeScript(rewrite(await read(p)))}\n</script>`);
  html = html.replace("</body>", () => `${deferred.join("\n")}\n</body>`);
  // The shim runs first, before the theme boot and any page script.
  html = html.replace(/<head>/, () => `<head>\n<script>${SHIM}</script>`);
  return html;
}

const pages: Record<string, string> = {};
for (const [key, p] of Object.entries(PAGES)) pages[key] = await bundlePage(p.file);
const json = (path: string, name: string) => read(path).then((js) => js.replace(new RegExp(`^\\s*window\\.${name}\\s*=\\s*`), "").replace(/;\s*$/, ""));
const merged = await json("merged-data.js", "CHEMRESEARCH_DATA");
const hub = await json("hub/data.js", "CHEMVIS_DATA");
const atlasResources = (await read("atlas/resources.js")).replace(/^[\s\S]*?Object\.assign\(window\.CHEMDB_CONTENT\s*\|\|\s*\{\},\s*/, "").replace(/\);\s*$/, "");
const atlasGuidesZh = (await read("atlas/guides-zh.js")).replace(/^[\s\S]*?Object\.assign\(window\.CHEMDB_CONTENT\s*\|\|\s*\{\},\s*/, "").replace(/\);\s*$/, "");
const atlasGuidesEn = (await read("atlas/guides-en.js")).replace(/^[\s\S]*?window\.CHEMDB_GUIDES_EN\s*=\s*/, "").replace(/;\s*$/, "");
const english = (await read("i18n/en.js")).replace(/^\/\*[\s\S]*?\*\/\s*window\.CHEMHUB_I18N_EN\s*=\s*/, "").replace(/;\s*$/, "");
JSON.parse(merged); JSON.parse(hub); JSON.parse(atlasResources); JSON.parse(atlasGuidesZh); JSON.parse(atlasGuidesEn); JSON.parse(english);
const embed = (s: string) => s.replace(/<\//g, "<\\/");

const wrapper = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="description" content="MolAstria 单文件版：1,600 多条计算化学资源、网状查询、25 章中英双语讲解手册与 AI 实验室，一个文件即可离线打开。">
<title>MolAstria · 单文件版</title>
<link rel="icon" href="${favicon}" type="image/svg+xml">
<style>html,body{margin:0;width:100%;height:100%;background:#f6f5ee}#site{border:0;width:100%;height:100%;display:block}#loading{position:fixed;inset:0;display:grid;place-items:center;font:16px "Microsoft YaHei",sans-serif;color:#204f3d;background:#f6f5ee}@media (prefers-color-scheme:dark){html,body,#loading{background:#101613;color:#9fd0aa}}</style></head>
<body><div id="loading" role="status">正在打开 Integrated Chemical Research & Computing Foundry…</div><iframe id="site" title="Integrated Chemical Research & Computing Foundry" allow="clipboard-write"></iframe><noscript>请在浏览器中启用 JavaScript 后重新打开此文件。</noscript>
<script type="application/json" id="data-merged">${embed(merged)}</script>
<script type="application/json" id="data-hub">${embed(hub)}</script>
<script type="application/json" id="data-atlas-resources">${embed(atlasResources)}</script>
<script type="application/json" id="data-atlas-guides-zh">${embed(atlasGuidesZh)}</script>
<script type="application/json" id="data-atlas-guides-en">${embed(atlasGuidesEn)}</script>
<script type="application/json" id="data-en">${embed(english)}</script>
<script>
window.CHEMRESEARCH_DATA=JSON.parse(document.getElementById('data-merged').textContent);
window.CHEMVIS_DATA=JSON.parse(document.getElementById('data-hub').textContent);
window.CHEMDB_CONTENT=Object.assign(JSON.parse(document.getElementById('data-atlas-resources').textContent),JSON.parse(document.getElementById('data-atlas-guides-zh').textContent));
window.CHEMDB_GUIDES_EN=JSON.parse(document.getElementById('data-atlas-guides-en').textContent);
window.CHEMHUB_I18N_EN=JSON.parse(document.getElementById('data-en').textContent);
const CHEM_PAGES=${JSON.stringify(pages).replace(/<\//g, "<\\/")};
const TITLES=${JSON.stringify(Object.fromEntries(Object.entries(PAGES).map(([k, v]) => [k, v.title])))};
const frame=document.getElementById('site');
function decodeRoute(){const p=new URLSearchParams(location.hash.slice(1));const page=p.get('page')||'search';return {page:Object.hasOwn(CHEM_PAGES,page)?page:'search',search:p.get('query')||'',hash:p.get('anchor')||''};}
function encodeRoute(route){const p=new URLSearchParams({page:route.page});if(route.search)p.set('query',route.search);if(route.hash)p.set('anchor',route.hash);return '#'+p;}
function render(route){frame.srcdoc=CHEM_PAGES[route.page].replace('__CHEM_CONFIG_PLACEHOLDER__',()=>JSON.stringify(route).replace(/</g,'\\\\u003c'));document.title=TITLES[route.page]+' · MolAstria 单文件版';}
window.addEventListener('message',event=>{
  if(event.source!==frame.contentWindow)return;
  const m=event.data;
  if(!m||!['chem-nav','chem-state','chem-reload','chem-push'].includes(m.type)||!Object.hasOwn(CHEM_PAGES,m.route?.page))return;
  const r={page:m.route.page,search:String(m.route.search||''),hash:String(m.route.hash||'')}, next=encodeRoute(r);
  if(m.type==='chem-push') {
    if(location.hash!==next)history.pushState(null,'',next);
  } else if(m.type==='chem-nav') {
    if(location.hash===next)render(r);else location.hash=next;
  } else {
    history.replaceState(null,'',next);
    if(m.type==='chem-reload')render(r);
  }
});
window.addEventListener('hashchange',()=>render(decodeRoute()));
frame.addEventListener('load',()=>document.getElementById('loading').style.display='none');
render(decodeRoute());
</script></body></html>
`;
await Deno.mkdir(dirname(out), { recursive: true });
await Deno.writeTextFile(out, wrapper);
console.log(`${out}: ${(new TextEncoder().encode(wrapper).length / 1048576).toFixed(2)} MB, pages ${Object.keys(pages).join(", ")}`);
