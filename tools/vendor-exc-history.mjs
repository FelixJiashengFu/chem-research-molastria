// Copies the built rotating-dial site from https://github.com/FelixJiashengFu/exc-functional-history
// into public/dft/history/app/, where public/dft/history/index.html embeds it under the MolAstria header
// and public/dft/index.html links directly to its 7 routes and 49 nodes.
// Everything in public/dft/history/app/ is generated: never edit it by hand; update upstream and re-run:
//   node tools/vendor-exc-history.mjs                    clone the pinned commit into a temporary folder
//   node tools/vendor-exc-history.mjs path/to/checkout   copy from an existing checkout (must be at COMMIT)
import { cpSync, rmSync, readFileSync, writeFileSync, readdirSync, statSync, existsSync, mkdtempSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// On the branch molastria-embed: main has been redesigned since (XC Atlas, 2026-12) and is not embedded here. Corrections to the texts go to both.
export const COMMIT = '991e95c6d6d3cc2dae04244031d9bcf447df70fa';
export const REPO_URL = 'https://github.com/FelixJiashengFu/exc-functional-history.git';
const LANGS = ['zh', 'en', 'de', 'ja', 'ru', 'fr'];

// Keep the scripts and stylesheet at the same release. Verify these SHA-384 digests
// against both the package bytes and https://katex.org/docs/browser.html when updating.
const KATEX = '0.19.1';
const pinned = {
  'katex.min.css': 'WwGtaC6ywCHxA5cstpj/3+xIZvTez8dq2IcBQaXRkenHZ7FVVq1ZROtURwfbtTlG',
  'katex.min.js': 'a1WQdjRj162i159OYq041X6I4K8NenkrI09LlPmiHg0YOb7CR+wJOraXwK9abpnE',
  'contrib/auto-render.min.js': 'bjyGPfbij8/NDKJhSGZNP/khQVgtHUE5exjm4Ydllo42FwIgYsdLO2lXGmRBf5Mz',
};
function pinMath(html) {
  for (const [asset, digest] of Object.entries(pinned)) {
    const tags = [...html.matchAll(/<(?:script|link)\b[^>]*>/gi)].map(([tag]) => tag)
      .filter((tag) => tag.includes('/' + asset + '"') && /katex/i.test(tag));
    if (tags.length !== 1) throw Error(`Expected exactly one KaTeX resource for ${asset}`);
    const attr = asset.endsWith('.css') ? 'link rel="stylesheet" href' : 'script src';
    const url = `https://cdn.jsdelivr.net/npm/katex@${KATEX}/dist/${asset}`;
    html = html.replace(tags[0], `<${attr}="${url}" integrity="sha384-${digest}" crossorigin="anonymous">`);
  }
  return html;
}

const repo = fileURLToPath(new URL('../', import.meta.url));
const out = join(repo, 'public', 'dft', 'history', 'app');
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'inherit'] }).toString();

const args = process.argv.slice(2);
const inPlace = args.includes('--in-place');
let src = inPlace ? out : args[0];
let tmp = '';
if (!src) {
  tmp = mkdtempSync(join(tmpdir(), 'exc-history-'));
  src = join(tmp, 'repo');
  run('git', ['clone', '--quiet', REPO_URL, src], tmp);
  run('git', ['checkout', '--quiet', COMMIT], src);
}

try {
  if (!inPlace) {
    const head = run('git', ['-C', src, 'rev-parse', 'HEAD'], repo).trim();
    if (head !== COMMIT) throw new Error(`${src} is at ${head}, expected ${COMMIT}`);
  }

  const required = ['index.html', 'content/shared.js', ...LANGS.map((l) => `content/${l}.js`)];
  for (const f of required) {
    if (!existsSync(join(src, f))) throw new Error(`missing built file ${f} in ${src} (run python3 build.py first)`);
  }

  if (!inPlace) {
    rmSync(out, { recursive: true, force: true });
    mkdirSync(join(out, 'content'), { recursive: true });

    for (const f of required.slice(1)) cpSync(join(src, f), join(out, f));
  }

  let html = pinMath(readFileSync(join(src, 'index.html'), 'utf8'));
  // The fonts and KaTeX come from CDNs that may not answer, and the page must not wait for them. The stylesheets load as print styles,
  // which never hold back painting, and switch to all media on arrival. KaTeX is deferred: the text is drawn first and typeset
  // when it arrives; until then the card stays hidden for at most 1.2 s, so nobody sees a flash of raw LaTeX.
  html = html
    .replace(/<link\b[^>]*\brel="stylesheet"[^>]*>/gi, (tag) => (tag.includes(' media=') ? tag : tag.replace(/>$/, ' media="print" data-late>')))
    .replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/katex@[^>]*>/g, (tag) => (tag.includes(' defer') ? tag : tag.replace(/>$/, ' defer>')));
  if (!html.includes('.tex-wait')) {
    html = html
      .replace('</style>', `.tex-wait #title,.tex-wait .card{visibility:hidden;animation:tex-show 0s 1.2s forwards}\n@keyframes tex-show{to{visibility:visible}}\n</style>`)
      .replace('</head>', `<script>\ndocument.documentElement.classList.add('tex-wait');\ndocument.querySelectorAll('link[data-late]').forEach(function(l){function on(){l.media='all';} if(l.sheet) on(); else l.addEventListener('load',on);});\n</script>\n</head>`)
      .replace(
        'function math(el){ if(window.renderMathInElement) renderMathInElement(el,MOPT); }',
        "function math(el){ if(window.renderMathInElement) renderMathInElement(el,MOPT); }\ndocument.addEventListener('DOMContentLoaded',function(){ math($('title')); math(card); document.documentElement.classList.remove('tex-wait'); });",
      );
  }
  if ((html.match(/ media="print" data-late>/g) || []).length !== 2 || (html.match(/katex@[^>]* defer>/g) || []).length !== 2 || !html.includes("classList.remove('tex-wait')")) {
    throw new Error('exc-functional-history: expected two late stylesheets and two deferred KaTeX scripts in index.html; update tools/vendor-exc-history.mjs');
  }
  if (!html.includes('name="robots"')) {
    html = html.replace(
      '<head>',
      `<head>\n<!-- Vendored from https://github.com/FelixJiashengFu/exc-functional-history @ ${COMMIT.slice(0, 7)} via tools/vendor-exc-history.mjs -->\n<meta name="robots" content="noindex">`
    );
  }
  // WCAG 2.2 SC 1.4.10 (Reflow): contain root and .stage horizontal overflow with overflow-x:clip (with hidden fallback)
  // and wrap long tokens inside .card so readable card text is never clipped (avoiding WCAG Failure F102).
  const oldRootCss = `html,body{margin:0}\nbody{background:var(--bg);color:var(--ink);font-family:var(--body);font-size:16.5px;line-height:1.8;-webkit-text-size-adjust:100%;overflow-x:hidden}`;
  const newRootCss = `html,body{margin:0;overflow-x:hidden;overflow-x:clip}\nbody{background:var(--bg);color:var(--ink);font-family:var(--body);font-size:16.5px;line-height:1.8;-webkit-text-size-adjust:100%;overflow-x:hidden;overflow-x:clip}`;
  if (html.includes(oldRootCss)) {
    html = html.replace(oldRootCss, newRootCss);
  }
  if (!html.includes(newRootCss)) {
    throw new Error('exc-functional-history: expected root overflow-x:clip rule in index.html; update tools/vendor-exc-history.mjs');
  }
  const oldStageCss = `.stage{position:relative;height:calc(var(--top) + 206px);margin:14px -20px 0;overflow:hidden;touch-action:pan-y;user-select:none;-webkit-user-select:none;cursor:grab}`;
  const newStageCss = `.stage{position:relative;height:calc(var(--top) + 206px);margin:14px -20px 0;overflow:hidden;overflow:clip;touch-action:pan-y;user-select:none;-webkit-user-select:none;cursor:grab}`;
  if (html.includes(oldStageCss)) {
    html = html.replace(oldStageCss, newStageCss);
  }
  if (!html.includes(newStageCss)) {
    throw new Error('exc-functional-history: expected .stage overflow:clip rule in index.html; update tools/vendor-exc-history.mjs');
  }
  const oldCardCss = `.card{background:var(--surface);border:1px solid var(--line);border-top:4px solid var(--rc);border-radius:12px;padding:24px 30px 22px;transform-origin:50% var(--orig,800px);will-change:transform,opacity}`;
  const newCardCss = `.card{background:var(--surface);border:1px solid var(--line);border-top:4px solid var(--rc);border-radius:12px;padding:24px 30px 22px;transform-origin:50% var(--orig,800px);will-change:transform,opacity;overflow-wrap:anywhere}`;
  if (html.includes(oldCardCss)) {
    html = html.replace(oldCardCss, newCardCss);
  }
  if (!html.includes(newCardCss)) {
    throw new Error('exc-functional-history: expected .card overflow-wrap:anywhere rule in index.html; update tools/vendor-exc-history.mjs');
  }
  // WCAG 2.2 SC 2.5.3 (Label in Name): rely on native button text content for .nd accessible names
  // without an aria-label override, hide duplicate non-year .y prefixes from AT, and append full
  // multi-year ranges via a visually hidden .sr-range span.
  const srOnlyCss = `.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0}`;
  if (!html.includes('.sr-only{')) {
    html = html.replace('</style>', `${srOnlyCss}\n</style>`);
  }
  if (!html.includes('.sr-only{')) {
    throw new Error('exc-functional-history: expected .sr-only rule in index.html; update tools/vendor-exc-history.mjs');
  }
  const oldBuildNode = `b.innerHTML='<span class="y"></span><span class="d"></span><span class="t"></span>';`;
  const prevBuildNode = `b.innerHTML='<span class="y"></span> <span class="d"></span><span class="t"></span>';`;
  const newBuildNode = `b.innerHTML='<span class="y"></span> <span class="d"></span><span class="t"></span><span class="sr-only sr-range"></span>';`;
  if (html.includes(oldBuildNode)) {
    html = html.replace(oldBuildNode, newBuildNode);
  } else if (html.includes(prevBuildNode)) {
    html = html.replace(prevBuildNode, newBuildNode);
  }
  if (html.includes(oldBuildNode) || html.includes(prevBuildNode)) {
    throw new Error('exc-functional-history: outdated dial node markup still present in build(); update tools/vendor-exc-history.mjs');
  }
  if (!html.includes(newBuildNode)) {
    throw new Error('exc-functional-history: expected native-text dial node markup with .sr-range in build(); update tools/vendor-exc-history.mjs');
  }
  const oldLabels = `  ORDER.forEach(function(id){\n    var n=NODES[id], s=L.sections[id];\n    n.el.querySelector('.y').textContent=firstYear(s.y);\n    n.el.querySelector('.t').textContent=L.ui.short[id]||id;\n    n.el.setAttribute('aria-label',s.y+' '+(L.ui.short[id]||id));\n  });`;
  const prevLabels = `  ORDER.forEach(function(id){\n    var n=NODES[id], s=L.sections[id], fy=firstYear(s.y), sh=L.ui.short[id]||id;\n    n.el.querySelector('.y').textContent=fy;\n    n.el.querySelector('.t').textContent=sh;\n    n.el.setAttribute('aria-label',fy+' '+sh+(s.y&&s.y!==fy?' ('+s.y+')':''));\n  });`;
  const newLabels = `  ORDER.forEach(function(id){\n    var n=NODES[id], s=L.sections[id], fy=firstYear(s.y), sh=L.ui.short[id]||id;\n    var yEl=n.el.querySelector('.y'), tEl=n.el.querySelector('.t'), srEl=n.el.querySelector('.sr-range');\n    var fyLower=String(fy||'').trim().toLowerCase(), shLower=String(sh||'').trim().toLowerCase();\n    var dup=!/^\\d{4}$/.test(fy)&&!!fyLower&&(shLower===fyLower||shLower.indexOf(fyLower)===0);\n    yEl.textContent=dup?fy:(fy+' ');\n    if(dup) yEl.setAttribute('aria-hidden','true'); else yEl.removeAttribute('aria-hidden');\n    tEl.textContent=sh;\n    if(srEl) srEl.textContent=(s.y&&s.y!==fy)?(' ('+s.y+')'):'';\n  });`;
  if (html.includes(oldLabels)) {
    html = html.replace(oldLabels, newLabels);
  } else if (html.includes(prevLabels)) {
    html = html.replace(prevLabels, newLabels);
  }
  if (html.includes("n.el.setAttribute('aria-label',")) {
    throw new Error('exc-functional-history: aria-label override on .nd buttons still present in labels(); update tools/vendor-exc-history.mjs');
  }
  if (!html.includes("if(srEl) srEl.textContent=(s.y&&s.y!==fy)?(' ('+s.y+')'):'';")) {
    throw new Error('exc-functional-history: expected native-text labels() patch with .sr-range in index.html; update tools/vendor-exc-history.mjs');
  }
  // WCAG 2.2 SC 2.1.1 / 2.4.3 / 4.1.2: roving tabindex, Arrow/Home/End navigation, and tabpanel linkage on #tabs.
  html = html
    .replace('<nav class="tabs" id="tabs" role="tablist"></nav>', '<nav class="tabs" id="tabs" role="tablist" aria-label="路线"></nav>')
    .replace('<div class="cardwrap"><article class="card" id="card" aria-live="polite"></article></div>', '<div class="cardwrap"><article class="card" id="card" role="tabpanel" aria-live="polite"></article></div>')
    .replace("t.className='tab';t.dataset.r=r;t.setAttribute('role','tab');", "t.type='button';t.className='tab';t.id='route-tab-'+r;t.dataset.r=r;t.setAttribute('role','tab');t.setAttribute('aria-controls','card');t.setAttribute('tabindex',r===0?'0':'-1');")
    .replace("  Array.prototype.forEach.call(tabsEl.children,function(t,r){t.setAttribute('aria-selected',r===n.r?'true':'false');});", "  Array.prototype.forEach.call(tabsEl.children,function(t,r){var on=r===n.r;t.setAttribute('aria-selected',on?'true':'false');t.setAttribute('tabindex',on?'0':'-1');});\n  card.setAttribute('aria-labelledby','route-tab-'+n.r);");
  if (!html.includes("tabsEl.setAttribute('aria-label',L.ui.routeWord);")) {
    html = html.replace("  Array.prototype.forEach.call(tabsEl.children,function(t,r){\n    t.querySelector('.n')", "  tabsEl.setAttribute('aria-label',L.ui.routeWord);\n  Array.prototype.forEach.call(tabsEl.children,function(t,r){\n    t.querySelector('.n')");
  }
  html = html.replace(
    "  tabsEl.setAttribute('aria-label',L.ui.routeWord);\n  tabsEl.setAttribute('aria-label',L.ui.routeWord);",
    "  tabsEl.setAttribute('aria-label',L.ui.routeWord);",
  );
  if (!html.includes("tabsEl.addEventListener('keydown'")) {
    html = html.replace("document.addEventListener('keydown',function(e){", "tabsEl.addEventListener('keydown',function(e){\n  if(e.altKey||e.ctrlKey||e.metaKey) return;\n  if(['ArrowLeft','ArrowRight','Home','End'].indexOf(e.key)<0) return;\n  var curTab=e.target.closest&&e.target.closest('[role=\"tab\"]');\n  if(!curTab||!tabsEl.contains(curTab)) return;\n  var list=Array.prototype.slice.call(tabsEl.querySelectorAll('[role=\"tab\"]'));\n  var idx=list.indexOf(curTab);\n  if(idx<0||!list.length) return;\n  e.preventDefault();\n  e.stopPropagation();\n  var nextIdx=idx;\n  if(e.key==='ArrowRight') nextIdx=(idx+1)%list.length;\n  else if(e.key==='ArrowLeft') nextIdx=(idx-1+list.length)%list.length;\n  else if(e.key==='Home') nextIdx=0;\n  else if(e.key==='End') nextIdx=list.length-1;\n  var r=Number(list[nextIdx].dataset.r);\n  if(cur&&NODES[cur].r!==r) go(ROUTES[r][0]);\n  list[nextIdx].focus();\n});\ndocument.addEventListener('keydown',function(e){");
  }
  // WCAG 2.2 SC 2.4.1 (Bypass Blocks) & SC 1.3.1 (Main landmark): add skip link and wrap dial + card in <main id="main" tabindex="-1">.
  const skipCss = `.cr-skip{position:fixed;left:12px;top:8px;z-index:9999;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}\n.cr-skip:focus,.cr-skip:focus-visible{width:auto;height:auto;margin:0;overflow:visible;clip-path:none;display:inline-flex;align-items:center;padding:7px 14px;border-radius:8px;background:var(--rc,#173f34);color:#fff;font:600 12.5px/1.3 var(--body,system-ui,sans-serif);letter-spacing:.02em;text-decoration:none;outline:2.5px solid #c89b3c;outline-offset:2px;box-shadow:0 6px 16px -2px rgba(20,30,40,.28)}`;
  if (!html.includes('.cr-skip{')) {
    html = html.replace('</style>', `${skipCss}\n</style>`);
  }
  if (!html.includes('id="skip-link"')) {
    html = html.replace(
      '<div class="wrap">\n  <header class="top">',
      '<div class="wrap">\n  <a class="cr-skip" id="skip-link" href="#main" translate="no">跳到主要内容</a>\n  <header class="top">',
    );
  }
  if (!html.includes('<main id="main" tabindex="-1">')) {
    html = html
      .replace(
        '  <section class="stage" id="stage" aria-roledescription="timeline dial">',
        '  <main id="main" tabindex="-1">\n  <section class="stage" id="stage" aria-roledescription="timeline dial">',
      )
      .replace(
        '  <div class="cardwrap"><article class="card" id="card" role="tabpanel" aria-live="polite"></article></div>\n  <footer id="foot"></footer>',
        '  <div class="cardwrap"><article class="card" id="card" role="tabpanel" aria-live="polite"></article></div>\n  </main>\n  <footer id="foot"></footer>',
      );
  }
  const skipJsMarker = 'var skipEl=$(\'skip-link\');';
  if (!html.includes(skipJsMarker)) {
    html = html.replace(
      "  math($('title'));\n}",
      "  var skipEl=$('skip-link');\n  if(skipEl){var SKIP_LBL={zh:'跳到主要内容',en:'Skip to main content',de:'Zum Hauptinhalt springen',ja:'メインコンテンツへ移動',ru:'Перейти к основному содержанию',fr:'Aller au contenu principal'};skipEl.textContent=SKIP_LBL[lang]||SKIP_LBL.en;if(!skipEl.dataset.bound){skipEl.dataset.bound='1';skipEl.addEventListener('click',function(e){var m=$('main');if(!m)return;e.preventDefault();m.focus({preventScroll:true});m.scrollIntoView({block:'start'});});}}\n  math($('title'));\n}",
    );
  }
  if (!html.includes('<main id="main" tabindex="-1">') || !html.includes('id="skip-link"') || !html.includes('.cr-skip{')) {
    throw new Error('exc-functional-history: missing required <main id="main" tabindex="-1"> landmark or skip link; update tools/vendor-exc-history.mjs');
  }
  writeFileSync(join(out, 'index.html'), html);

  writeFileSync(join(out, 'VERSION.txt'), [
    `exc-functional-history ${COMMIT}`,
    `source ${REPO_URL}`,
    `languages ${LANGS.join(' ')}`,
    'vendored by tools/vendor-exc-history.mjs',
    '',
  ].join('\n'));

  writeFileSync(join(out, 'NOTICE.txt'), [
    'This directory contains the built single-page rotating-dial history of the exchange-correlation',
    'functional E_xc[rho] (1927-2026) vendored from the site owner\'s repository:',
    `  ${REPO_URL.replace(/\.git$/, '')}`,
    `  Commit: ${COMMIT}`,
    '',
    `Math rendering uses KaTeX ${KATEX} (MIT) with SHA-384 integrity metadata and web fonts from public CDNs.`,
    'Do not edit files in this folder by hand; re-run node tools/vendor-exc-history.mjs instead.',
    '',
  ].join('\n'));

  const size = (dir) => readdirSync(dir, { withFileTypes: true }).reduce((t, e) => t + (e.isDirectory() ? size(join(dir, e.name)) : statSync(join(dir, e.name)).size), 0);
  console.log(`exc-functional-history ${COMMIT.slice(0, 7)} → public/dft/history/app/ (${(size(out) / 1024).toFixed(0)} KB; ${required.length} files, ${LANGS.length} languages)`);
} finally {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
}
