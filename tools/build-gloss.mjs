// 正文里的名词标注（public/glossary/gloss.js）用的数据：从手写的 glossary-data.js 里只取一种语言、只取标注和小卡片用得到的字段，
// 写成 public/glossary/gloss-zh.js 和 gloss-en.js。整份 glossary-data.js 只有名词解释页自己用，章节页不用为另一种语言和拼音多等一百多 KB。
//   node tools/build-gloss.mjs           写文件
//   node tools/build-gloss.mjs --check   只比对（tools/glossary-test.mjs 用）
// 改了 glossary-data.js 以后重跑；发布时 CI 也会跑。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const DIR = fileURLToPath(new URL('../public/glossary/', import.meta.url));

export function full() {
  const w = {};
  new Function('window', readFileSync(`${DIR}glossary-data.js`, 'utf8'))(w);
  return w.MOLASTRIA_GLOSSARY;
}
/** 一种语言的那一份；形状和 glossary-data.js 一样，另一种语言的位置空着，认词和小卡片的代码不用分两套。 */
export function slim(G, lang) {
  const k = lang === 'en' ? 1 : 0, one = (pair) => (k ? ['', pair[1]] : [pair[0]]);
  const terms = {};
  for (const [field, list] of Object.entries(G.terms)) terms[field] = list.map((t) => {
    const o = { id: t.id, zh: t.zh, en: t.en, d: one(t.d), m: one(t.m), c: t.c }, forms = k ? t.fe : t.fz;
    for (const f of ['ab', 's', 'u', 'x']) if (t[f] !== undefined) o[f] = t[f];
    if (forms) o[k ? 'fe' : 'fz'] = forms;
    return o;
  });
  const used = new Set(Object.values(terms).flat().map((t) => t.c));
  const chapters = Object.fromEntries(Object.entries(G.chapters).filter(([path]) => used.has(path)).map(([path, c]) => [path, c.map((x, i) => (i % 2 === k ? x : ''))]));
  return { v: G.v, fields: G.fields.map(([id]) => [id, '', '']), terms, skip: k ? { zh: [], en: G.skip.en } : { zh: G.skip.zh, en: [] }, chapters };
}
export const text = (lang, G = full()) => `// 生成的文件，不要手改：node tools/build-gloss.mjs（来源 glossary-data.js）\nwindow.MOLASTRIA_GLOSS_DATA=${JSON.stringify(slim(G, lang))};\n`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const G = full();
  let stale = false;
  for (const lang of ['zh', 'en']) {
    const file = `${DIR}gloss-${lang}.js`, now = text(lang, G), same = existsSync(file) && readFileSync(file, 'utf8') === now;
    if (process.argv.includes('--check')) { if (!same) { stale = true; console.error(`stale: public/glossary/gloss-${lang}.js（运行 node tools/build-gloss.mjs）`); } continue; }
    if (!same) writeFileSync(file, now);
    console.log(`public/glossary/gloss-${lang}.js: ${Math.round(now.length / 1024)} K 字符，gzip ${Math.round(gzipSync(now).length / 1024)} KB`);
  }
  if (stale) process.exit(1);
}
