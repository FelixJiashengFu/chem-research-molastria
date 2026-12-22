// node tools/pack-conformers.mjs output.html
// A single-file edition built exclusively from tracked sources and the built-in butane example.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const read = (name) => readFileSync(new URL('../public/' + name, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
export function packConformers() {
  const notice = read('../LICENSE') + '\n\nGoodVibes\n\n' + read('code/THIRD-PARTY-goodvibes.md').split('## 许可证').at(-1).replace(/^```.*$/gm, '').trim();
  const licence = notice.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const theme = read('shared-nav.css').split('\nhtml{')[0];
  if (!theme.includes('--accent-text:') || !theme.includes('[data-theme=dark]') || !theme.trim().endsWith('}')) throw Error('Check shared theme tokens');
  const style = theme + '\n' + read('code/ensemble.css') + `
    body{background:var(--paper);color:var(--ink);font:14px/1.6 var(--font-sans);padding:0 14px;margin:0 auto;max-width:1100px}
    header,footer{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px}
    header{padding-top:22px}
    h1{font-size:16px;margin:0;letter-spacing:.02em}
    h1 b{display:inline-block;font:700 25px var(--font-num);color:var(--accent-text);margin-right:14px;letter-spacing:-.02em}
    button{font:inherit;color:var(--ink);cursor:pointer;background:var(--surface);border:1px solid var(--control-border);border-radius:8px;padding:7px 14px}
    button:focus-visible{outline:2px solid var(--accent-text);outline-offset:3px}
    a{color:var(--accent-text)}footer{font-size:12.5px;padding:4px 0 32px;color:var(--muted)}
    footer details{flex-basis:100%;min-width:0}footer summary{cursor:pointer}footer pre{white-space:pre-wrap;overflow-wrap:anywhere}
    @media(max-width:440px){body{padding:0 8px}header{padding:12px 6px 0}}
  `;
  const app = `(() => {
    const byId = (s) => document.getElementById(s);
    const words = () => {
      const en = document.documentElement.lang === 'en';
      byId('title').textContent = en ? 'Offline thermochemistry' : '离线热化学';
      byId('theme').textContent = en ? 'Switch theme' : '切换主题';
      byId('language').textContent = en ? '中文' : 'English';
      byId('privacy').textContent = en ? 'Local calculation. Use JSON to save your inputs before closing.' : '本机计算。关闭前可用 JSON 保存输入和设置。';
      byId('source').textContent = en ? 'Source and references' : '源码与计算依据';
      byId('license').textContent = en ? 'Software licences' : '软件许可';
      document.title = 'MolAstria · ' + byId('title').textContent;
    };
    words();
    byId('theme').addEventListener('click', () => {
      document.documentElement.dataset.theme = getComputedStyle(document.documentElement).colorScheme === 'dark' ? 'light' : 'dark';
    });
    byId('language').addEventListener('click', () => {
      document.documentElement.lang = document.documentElement.lang === 'en' ? 'zh-CN' : 'en';
      words();
    });
    window.MolAstriaEnsembleUI.mount(byId('ensemble'));
    byId('ensemble').querySelector('[data-ens=demo]').click();
  })();`;
  const scripts = ['code-core', 'thermo-core', 'ensemble-core', 'ensemble-example', 'ensemble'].map((f) => read('code/' + f + '.js')).concat(app);
  if (scripts.some((s) => /<\/script/i.test(s)) || /<\/style/i.test(style)) throw Error('Inline delimiter found in source');
  const hashes = scripts.map((s) => "'sha256-" + createHash('sha256').update(s).digest('base64') + "'").join(' ');
  const csp = "default-src 'none'; base-uri 'none'; form-action 'none'; connect-src 'none'; style-src 'unsafe-inline'; script-src " + hashes;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>MolAstria · 离线热化学</title>
<style>${style}</style>
</head>
<body>
<header>
<h1><b>MolAstria</b><span id="title"></span></h1>
<div><button id="theme" type="button"></button> <button id="language" type="button"></button></div>
</header>
<main><section id="ensemble" translate="no"></section><noscript>请开启 JavaScript。 · Enable JavaScript to calculate.</noscript></main>
<footer><span id="privacy"></span><a id="source" href="https://github.com/FelixJiashengFu/chem-research-molastria/tree/main/tools/thermo-fixtures" target="_blank" rel="noopener noreferrer"></a>
<details><summary id="license"></summary><pre>${licence}</pre></details></footer>
${scripts.map((s) => '<script>' + s + '</script>').join('\n')}
</body></html>
`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out || !/\.html$/i.test(out)) throw Error('Usage: node tools/pack-conformers.mjs output.html');
  writeFileSync(out, packConformers(), 'utf8');
}
