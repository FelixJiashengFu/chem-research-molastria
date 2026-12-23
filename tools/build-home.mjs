// 首页（public/index.html）里由数据算出来的几处：有多少章讲解、多少个演示、最近一个月新增了什么。
//
//   node tools/build-home.mjs           改 index.html 里的这几处
//   node tools/build-home.mjs --check   只比对，有出入就以非零状态退出（tools/home-test.mjs 用）
//
// 改了栏目内容或 public/updates/updates-data.js 以后重跑；发布时 CI 也会跑。其余内容不动。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build as buildIndex, load } from './build-site-index.mjs';

const PAGE = fileURLToPath(new URL('../public/index.html', import.meta.url));
const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** 站内索引里不单列的演示有几个：谱图馆能调的现算图（sp-gens*.js 登记的）和前沿 AI 数学的（aim-demos-*.js）。README 的演示总数也包括它们。 */
function unlisted() {
  let n = 0;
  for (const [dir, file, entry] of [['spectra', /^sp-gens\d?\.js$/, /^ {2,4}(?:GENS|G|gens)\.\w+ = /gm], ['ai-math', /^aim-demos-\w\.js$/, /^ {2}D(?:\.\w+|\['[^']+'\]) = \{/gm]]) {
    const at = new URL(`../public/${dir}/`, import.meta.url);
    const found = readdirSync(at).filter((f) => file.test(f)).reduce((k, f) => k + (readFileSync(new URL(f, at), 'utf8').match(entry) || []).length, 0);
    if (!found) throw new Error(`home: no demos found in public/${dir}/`);
    n += found;
  }
  return n;
}

/** 首页要用的几个数。 */
export function facts() {
  const { units } = buildIndex();
  const n = (kinds) => units.filter((u) => kinds.includes(u.kind)).length;
  const items = Object.values(load('updates/updates-data.js'))[0].items;
  const month = items[0].date.slice(0, 7), fresh = items.filter((x) => x.date.startsWith(month)).length, m = Number(month.slice(5));
  return {
    chapters: n(['chapter', 'handbook', 'method']), demos: n(['demo', 'game']) + unlisted(),
    news: { zh: [`${m} 月新增 ${fresh} 项`, items[0].zh], en: [`${fresh} new in ${MONTHS[m - 1]}`, items[0].en] },
  };
}

export function apply(html, f = facts()) {
  const put = (re, make) => {
    if (!re.test(html)) throw new Error(`home: ${re} is missing from public/index.html`);
    html = html.replace(re, make);
  };
  put(/(<strong id="stat-chapters">)[^<]*(<\/strong>)/, (_, a, b) => `${a}${f.chapters}${b}`);
  put(/(<strong id="stat-demos">)[^<]*(<\/strong>)/, (_, a, b) => `${a}${f.demos}${b}`);
  put(/<a class="hero-new"[\s\S]*?<\/a>/, () => `<a class="hero-new" id="hero-new" href="index.html?updates=1" translate="no" data-en="${esc(JSON.stringify(f.news.en))}"><b>${esc(f.news.zh[0])}</b><span>${esc(f.news.zh[1])}</span><i class="ico-ext ico-right" aria-hidden="true"></i></a>`);
  return html;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const before = readFileSync(PAGE, 'utf8'), f = facts(), after = apply(before, f);
  if (process.argv.includes('--check')) { if (before !== after) { console.error('stale: public/index.html（运行 node tools/build-home.mjs）'); process.exit(1); } }
  else { if (before !== after) writeFileSync(PAGE, after); console.log(`public/index.html: ${f.chapters} 章，${f.demos} 个演示，${f.news.zh.join('：')}`); }
}
