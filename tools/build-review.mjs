// 复习卡片的“读过的要点”：把各栏目每一章的要点抽出来，一个栏目一份，写成 public/review/points/<栏目>.js（学科馆是 chemistry-<馆>.js）。
// 复习页只载入读过的那几个栏目，每份压缩后几 KB。章节改了以后重跑；发布时 CI 也会跑。
//   node tools/build-review.mjs           写文件
//   node tools/build-review.mjs --check   只比对（tools/review-test.mjs 用）
// 格式：MOLASTRIA_REVIEW_POINTS[栏目] = { n: 栏目名, ch: { 章: { t: 章名, p: [[编号, 标题, 正文]…] } } }，文字都是 [中文, 英文]，是可以直接放进页面的 HTML，公式是 MathML。
// 编号是中文标题的哈希，两种语言共用：换语言、调换要点的顺序都不会丢进度；改了标题就算一张新卡。
import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';
import { books, pretty } from './chapter-pages.mjs';

const { hash, pointFile } = createRequire(import.meta.url)('../public/review/review-core.js');
const DIR = fileURLToPath(new URL('../public/review/points/', import.meta.url));

/** 卡片上不要文献标记和链接（卡片自己有一个回到这一章的链接），公式里的 LaTeX 原文也不要；照着键盘写的 E_xc 排成下标。 */
const clean = (html) => pretty(html).replace(/\s*<span class="chm-cites">[\s\S]*?<\/span>/g, '').replace(/<annotation\b[\s\S]*?<\/annotation>/g, '').replace(/<\/?a\b[^>]*>/g, '').replace(/\s+/g, ' ').trim();

/** 编号只看标题里的字，和公式怎么排、有没有链接都没关系。 */
const keyOf = (html) => hash(html.replace(/<annotation\b[\s\S]*?<\/annotation>/g, '').replace(/<[^>]+>|\s+/g, ''));

export function build() {
  const files = {};
  for (const b of books()) {
    const { zh, en } = b.langs, ch = {};
    for (const [i, c] of zh.chapters.entries()) {
      const z = zh.text[c.id].points || [], e = en.text[c.id].points || [], used = new Set();
      if (z.length !== e.length) throw new Error(`review: ${b.book}/${c.id} has ${z.length} key points in Chinese and ${e.length} in English`);
      if (z.length) ch[c.id] = { t: [pretty(c.title), pretty(en.chapters[i].title)], p: z.map((p, k) => { let id = keyOf(p.h); while (used.has(id)) id += 'x'; used.add(id); return [id, [clean(p.h), clean(e[k].h)], [clean(p.p), clean(e[k].p)]]; }) };
    }
    const name = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    files[pointFile(b.book)] = `// 由 tools/build-review.mjs 从 ${b.page} 的要点生成，不要手改。\n(window.MOLASTRIA_REVIEW_POINTS ||= {})[${JSON.stringify(b.book)}] = ${JSON.stringify({ n: [name(zh.title), name(en.title)], ch })};\n`;
  }
  return files;
}
/** 目录里多出来的（栏目改名或去掉以后留下的）。 */
export const extra = (files) => (existsSync(DIR) ? readdirSync(DIR).filter((f) => !f.startsWith('.') && !(f in files)) : []);

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check'), files = build(), old = extra(files);
  let stale = old.length, raw = 0, gz = 0;
  if (!check) { mkdirSync(DIR, { recursive: true }); for (const f of old) rmSync(DIR + f); }
  for (const [name, body] of Object.entries(files)) {
    const same = existsSync(DIR + name) && readFileSync(DIR + name, 'utf8').replace(/\r\n/g, '\n') === body;
    raw += Buffer.byteLength(body); gz += gzipSync(body, { level: 9 }).length;
    if (check) { if (!same) { stale++; console.error(`stale: public/review/points/${name}（运行 node tools/build-review.mjs）`); } } else if (!same) writeFileSync(DIR + name, body);
  }
  console.log(`public/review/points/：${Object.keys(files).length} 个栏目，平均每份 ${(raw / 1024 / Object.keys(files).length).toFixed(0)} KB，压缩后 ${(gz / 1024 / Object.keys(files).length).toFixed(1)} KB`);
  if (check && stale) process.exit(1);
}
