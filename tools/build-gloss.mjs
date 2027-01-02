// 从手写的 glossary-data.js 生成单语数据：
//   public/glossary/gloss-zh.js / gloss-en.js         正文里的名词标注（gloss.js）用，只留标注和小卡片需要的字段
//   public/glossary/glossary-zh.js / glossary-en.js   名词解释页（glossary.js）用，保留双语词名/别名搜索，只留当前语言的释义、例子、领域名和章节名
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
/** 章节标注用的一份单语数据；形状和 glossary-data.js 一样，另一种语言的位置空着，认词和小卡片的代码不用分两套。 */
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
/** 名词解释页用的一份单语数据；保留双语词名与别名（zh/en/ab/fz/fe）以便跨语搜索，中文版带 py，省掉另一语释义和章节专用的 skip/x。 */
export function page(G, lang) {
  const k = lang === 'en' ? 1 : 0, one = (pair) => (k ? ['', pair[1]] : [pair[0]]);
  const terms = {};
  for (const [field, list] of Object.entries(G.terms)) terms[field] = list.map((t) => {
    const o = { id: t.id, zh: t.zh, en: t.en, lv: t.lv, d: one(t.d), m: one(t.m), r: t.r, c: t.c };
    if (!k && t.py !== undefined) o.py = t.py;
    for (const f of ['ab', 'fz', 'fe', 's', 'u']) if (t[f] !== undefined) o[f] = t[f];
    return o;
  });
  const used = new Set(Object.values(terms).flat().map((t) => t.c));
  const chapters = Object.fromEntries(Object.entries(G.chapters).filter(([path]) => used.has(path)).map(([path, c]) => [path, c.map((x, i) => (i % 2 === k ? x : ''))]));
  const fields = G.fields.map(([id, zh, en]) => (k ? [id, '', en] : [id, zh, '']));
  return { v: G.v, fields, terms, chapters };
}
export const text = (lang, G = full()) => `// 生成的文件，不要手改：node tools/build-gloss.mjs（来源 glossary-data.js）\nwindow.MOLASTRIA_GLOSS_DATA=${JSON.stringify(slim(G, lang))};\n`;
export const pageText = (lang, G = full()) => `// 生成的文件，不要手改：node tools/build-gloss.mjs（来源 glossary-data.js）\nwindow.MOLASTRIA_GLOSSARY=${JSON.stringify(page(G, lang))};\n`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const G = full();
  let stale = false;
  const targets = [
    ...['zh', 'en'].map((lang) => [`gloss-${lang}.js`, text(lang, G)]),
    ...['zh', 'en'].map((lang) => [`glossary-${lang}.js`, pageText(lang, G)]),
  ];
  for (const [name, now] of targets) {
    const file = `${DIR}${name}`, same = existsSync(file) && readFileSync(file, 'utf8') === now;
    if (process.argv.includes('--check')) { if (!same) { stale = true; console.error(`stale: public/glossary/${name}（运行 node tools/build-gloss.mjs）`); } continue; }
    if (!same) writeFileSync(file, now);
    console.log(`public/glossary/${name}: ${Math.round(now.length / 1024)} K 字符，gzip ${Math.round(gzipSync(now).length / 1024)} KB`);
  }
  if (stale) process.exit(1);
}
