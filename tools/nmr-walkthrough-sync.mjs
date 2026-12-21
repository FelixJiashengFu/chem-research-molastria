#!/usr/bin/env node
// 逐步解谱讲解（public/nmr/walkthrough/）：从站长的 nmr-walkthrough 仓库（github.com/FelixJiashengFu/nmr-walkthrough，MIT）
// 复制播放器和讲解方法。生成的文件，不要手改：
//   player.html   ← lib/player.html（原样）
//   nw-guide.js   ← STYLE-GUIDE.md、SCHEMA.md、examples/*.json 和上游的版本
//   LICENSE.txt   ← LICENSE
// 用法：node tools/nmr-walkthrough-sync.mjs --src <nmr-walkthrough 的路径> [--check]
// --check 不写文件，只看生成的和仓库里的是不是一样（没有 --src 时只检查 nw-guide.js 里记的文件指纹）。
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public/nmr/walkthrough');
// 上游 examples/ 里的每个示例都带过来；页面上按这个顺序排（大致由浅到深），名单外的新示例排在后面，按文件名
export const ORDER = ['ethyl-crotonate', 'estragole', 'pulegone', 'vanillin', 'melatonin', 'ibuprofen'];
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

export function generate(src) {
  const read = (f) => readFileSync(join(src, f), 'utf8');
  let commit = '';
  try { commit = execFileSync('git', ['-C', src, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { /* 不是 git 检出 */ }
  const pkg = JSON.parse(read('package.json'));
  let player = read('lib/player.html');
  if (!/^\s*<!doctype\s+html>/i.test(player)) player = `<!doctype html>\n<html lang="zh-CN">\n${player}`;
  else if (!/<html\b[^>]*\blang\s*=/i.test(player)) player = player.replace(/<html\b([^>]*)>/i, '<html lang="zh-CN"$1>');
  player = player
    .replace('.script li.now>b{color:var(--hot)}\n.script li>b{cursor:pointer}', '.script li.now>.step-jump{color:var(--hot)}\n.script li>.step-jump{appearance:none;-webkit-appearance:none;display:inline-block;margin:0;padding:2px 4px;margin-left:-4px;border:0;border-radius:6px;background:none;color:inherit;font:inherit;font-weight:700;text-align:left;cursor:pointer}\n.script li>.step-jump:hover{text-decoration:underline;text-underline-offset:3px}')
    .replace('<b>${bi(s.title)}</b>', '<button type="button" class="step-jump">${bi(s.title)}</button>')
    .replace('const li = e.target.closest(\'.script li>b\'); if (li) show(+li.parentElement.dataset.k, true); });\nstage.addEventListener(\'keydown\', e => { if (e.key === \'Enter\'){ e.preventDefault(); next(); } });', 'const btn = e.target.closest(\'.script li>.step-jump\'); if (btn) show(+btn.parentElement.dataset.k, true); });\nstage.addEventListener(\'keydown\', e => { if (e.key === \'Enter\' && !e.target.closest(\'button,a\')){ e.preventDefault(); next(); } });')
    .replace('@media (prefers-reduced-motion:reduce){*{animation:none!important}.draw{stroke-dashoffset:0}}\n</style>', '@media (prefers-reduced-motion:reduce){*{animation:none!important}.draw{stroke-dashoffset:0}}\n.cr-skip{position:fixed;left:12px;top:8px;z-index:9999;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}\n.cr-skip:focus,.cr-skip:focus-visible{width:auto;height:auto;margin:0;overflow:visible;clip-path:none;display:inline-flex;align-items:center;padding:7px 14px;border-radius:8px;background:var(--ink);color:var(--panel);font:600 12.5px/1.3 var(--sans);letter-spacing:.02em;text-decoration:none;outline:2.5px solid var(--hot);outline-offset:2px;box-shadow:var(--shadow)}\n</style>')
    .replace('<div class="app" id="app" data-lang="both">\n  <header class="top">', '<div class="app" id="app" data-lang="both">\n  <a class="cr-skip inl" id="skip-link" href="#main"><span class="zh">跳到主要内容</span><span class="en">Skip to main content</span></a>\n  <header class="top">')
    .replace('<main class="grid">', '<main id="main" tabindex="-1" class="grid">')
    .replace('show(0);\n', 'show(0);\nconst skipLink = $(\'#skip-link\'); if (skipLink) skipLink.addEventListener(\'click\', e => { const m = $(\'#main\'); if (!m) return; e.preventDefault(); m.focus({ preventScroll: true }); m.scrollIntoView({ block: \'start\' }); });\n');
  const guide = read('STYLE-GUIDE.md'), schema = read('SCHEMA.md');
  const rank = (id) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length);
  const ids = readdirSync(join(src, 'examples')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const examples = ids.map((id) => ({ id, spec: JSON.parse(read(`examples/${id}.json`)) }));
  const data = {
    upstream: { repo: 'https://github.com/FelixJiashengFu/nmr-walkthrough', version: pkg.version, commit, license: 'MIT', playerSha: sha(player) },
    guide, schema, examples,
  };
  const js = `/* 生成的文件，不要手改：node tools/nmr-walkthrough-sync.mjs --src <nmr-walkthrough 的路径>。
   内容来自站长的 nmr-walkthrough（${data.upstream.repo}，MIT）：讲解方法 STYLE-GUIDE.md、数据格式 SCHEMA.md、examples/ 里的全部示例。
   示例里的每个位移、J 值和相关峰都来自各自 sources 所列的实测数据。 */
window.MOLASTRIA_NMRW_GUIDE = ${JSON.stringify(data, null, 1)};
`;
  return { 'player.html': player, 'nw-guide.js': js, 'LICENSE.txt': read('LICENSE') };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--src');
  const src = i > 0 ? process.argv[i + 1] : '';
  const check = process.argv.includes('--check');
  if (!src) {
    if (!check) { console.error('usage: node tools/nmr-walkthrough-sync.mjs --src <path to nmr-walkthrough> [--check]'); process.exit(2); }
    const g = readFileSync(join(OUT, 'nw-guide.js'), 'utf8');
    const want = JSON.parse(g.slice(g.indexOf('{'), g.lastIndexOf('}') + 1)).upstream.playerSha;
    const ok = sha(readFileSync(join(OUT, 'player.html'), 'utf8')) === want;
    console.log(ok ? 'player.html matches nw-guide.js' : 'player.html was edited by hand: re-run with --src');
    process.exit(ok ? 0 : 1);
  }
  const files = generate(src);
  let stale = 0;
  for (const [name, text] of Object.entries(files)) {
    const p = join(OUT, name);
    const same = existsSync(p) && readFileSync(p, 'utf8') === text;
    if (check) { if (!same) { console.log(`stale: ${name}`); stale++; } }
    else if (!same) { writeFileSync(p, text); console.log(`wrote public/nmr/walkthrough/${name}`); }
  }
  if (check) { console.log(stale ? `${stale} file(s) out of date` : 'up to date'); process.exit(stale ? 1 : 0); }
}
