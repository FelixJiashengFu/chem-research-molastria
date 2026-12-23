// “从这里开始”的学习路线：把 tools/start/paths.mjs 里的地址换成真正的章节标题、栏目名、种类和阅读时间，
// 写成 public/start/start-paths.js；再把会记“读过的章”的栏目的章节目录写成 public/start/start-chapters.js（首页和“我的学习”的“接着读”用）。
// 章节改名或改长后重跑就行；地址打不开时直接报错。
//
//   node tools/build-start.mjs           写文件
//   node tools/build-start.mjs --check   只比对（tools/start-test.mjs 用）
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { build as buildIndex, plain } from './build-site-index.mjs';
import { GROUPS, PATHS } from './start/paths.mjs';

const { SEEN } = createRequire(import.meta.url)('../public/start/start-core.js');
const DIR = fileURLToPath(new URL('../public/start/', import.meta.url));

/** 读一章要几分钟：汉字每分钟约 220 个，拉丁词每分钟约 130 个，每个演示加 2 分钟，四舍五入到 5 分钟（public/shared-reader.js 同一个算法）。
    工具和游戏按动手时间给固定值。body 要先去掉标签和公式。 */
export function minutes(kind, body, demos = 0) {
  const fixed = { tool: 10, method: 10, game: 5, section: 15, news: 10, demo: 5 }[kind];
  if (fixed) return fixed;
  const cjk = (body.match(/[一-鿿]/g) || []).length, words = (body.match(/[A-Za-z]+/g) || []).length;
  return Math.max(5, Math.round((cjk / 220 + words / 130 + 2 * demos) / 5) * 5);
}

export function build() {
  const { units, sections } = buildIndex();
  const at = new Map();
  for (const u of units) {
    const href = u.kind === 'section' ? u.hash : sections[u.sec][1] + (u.hash ? `#${u.hash}` : '');
    at.set(href, [...(at.get(href) || []), u]);
  }
  // 同一个地址有几条时（一个标签页对应几件事）：路线里写了第三项就按标题里的字挑，否则先要正文章节，再要工具，最后才是整个栏目
  const rank = { chapter: 0, method: 0, handbook: 0, tool: 1, game: 1 };
  const choose = (href, word) => {
    const list = at.get(href) || [];
    return word ? list.find((u) => u.title[0].includes(word)) : [...list].sort((a, b) => (rank[a.kind] ?? 2) - (rank[b.kind] ?? 2))[0];
  };
  const paths = PATHS.map((p) => {
    if (!GROUPS.some(([id]) => id === p.group)) throw new Error(`start: ${p.id} is in unknown group ${p.group}`);
    const steps = p.steps.map(([href, why, word]) => {
      const u = choose(href, word);
      if (!u) throw new Error(`start: ${p.id} links to ${href}${word ? `（${word}）` : ''}, which is not on the site`);
      const page = u.kind === 'section' ? ['', ''] : [sections[u.sec][2], sections[u.sec][3]];
      return { href, kind: u.kind, t: u.title, s: page, why, min: minutes(u.kind, plain(u.body[0]), u.demos) };
    });
    return { id: p.id, group: p.group, glyph: p.glyph, t: p.title, who: p.who, get: p.get, min: steps.reduce((a, s) => a + s.min, 0), steps };
  });
  // 章节目录：[页面, 存档的键, 学科馆 id, 中文名, 英文名, [[章 id, 中文, 英文]…]]
  const books = new Map();
  for (const u of units) {
    if (u.kind !== 'chapter' || !u.hash.startsWith('c-')) continue;
    const [, page, zh, en] = sections[u.sec], dir = page.replace(/index\.html$/, ''), hall = dir.match(/^chemistry\/([\w-]+)\/$/)?.[1] || '';
    const key = hall ? 'molastria-chem' : SEEN[dir];
    if (!key) continue;
    if (!books.has(page)) books.set(page, [page, key, hall, zh, en, []]);
    books.get(page)[5].push([u.hash.slice(2), u.title[0], u.title[1]]);
  }
  return {
    'start-paths.js': `// 由 tools/build-start.mjs 从 tools/start/paths.mjs 和各栏目的章节生成，不要手改。\nwindow.MOLASTRIA_START_PATHS = ${JSON.stringify({ groups: GROUPS, paths })};\n`,
    'start-chapters.js': `// 由 tools/build-start.mjs 从各栏目的章节生成，不要手改。\nwindow.MOLASTRIA_CHAPTERS = ${JSON.stringify([...books.values()])};\n`,
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check');
  let stale = 0;
  if (!check) mkdirSync(DIR, { recursive: true });
  for (const [name, text] of Object.entries(build())) {
    const same = existsSync(DIR + name) && readFileSync(DIR + name, 'utf8').replace(/\r\n/g, '\n') === text;
    if (check) { if (!same) { stale++; console.error(`stale: public/start/${name}（运行 node tools/build-start.mjs）`); } }
    else { if (!same) writeFileSync(DIR + name, text); console.log(`public/start/${name}: ${(text.length / 1024).toFixed(0)} KB`); }
  }
  if (stale) process.exit(1);
}
