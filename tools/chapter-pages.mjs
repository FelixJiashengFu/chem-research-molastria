// 章节的文字版：给搜索引擎、AI 助手、分享链接的预览和没开脚本的人看。内容全部取自各栏目已经生成的数据
// （dft-zh.js / dft-en.js 这一类，和化学学科馆的 data.js），这里只把它们换成不用脚本就能读的 HTML，不改一个字。
//   readingPage(book, 章, 语言)   一章一页：public/read/<栏目>/<章>.html（中文）和 <章>.en.html（英文），有自己的标题、描述和地址
//   openingText(book)             栏目页在脚本跑完之前先显示的标题、导语和章节目录（中英两份，CSS 按 <html lang> 显示一份）
// 只由 tools/build-seo.ts 在发布时调用，页面不进仓库。books() 也给 tools/build-review.mjs（复习卡片的要点）用。
// tools/chapter-pages-test.mjs 测。没有 DOM，不联网；Node 和 Deno 都能载入。
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { build as siteIndex } from './build-site-index.mjs';

const require = createRequire(import.meta.url);
const START = require('../public/start/start-core.js');
const { simpleMath } = require('../public/review/review-core.js');
const { script, plain, minutes, ROUTES, routeLabel } = require('../public/shared-reader.js'); // 上下标怎么认、阅读时间怎么算、常见的几条读法：和阅读页是同一份
const PUB = fileURLToPath(new URL('../public/', import.meta.url));

const read = (f) => readFileSync(PUB + f, 'utf8');
const load = (...files) => { const window = {}; for (const f of files) new Function('window', read(f))(window); return window; };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clip = (s, n) => { const a = Array.from(s); return a.length > n ? `${a.slice(0, n - 1).join('').replace(/[，；、,;:\s]+$/, '')}…` : s; };

// ── 文字 ────────────────────────────────────────────────────────────────
/** 演示的说明、学科馆的正文是纯文字，公式照着键盘写（E_xc、k_BT、e^{−S}）：排成真的上下标。标签、公式、代码不动。 */
const MISSED = /(?<=(?<![\p{L}\d_])\d*\p{L}{1,2}\u0303?\*?)_([*‡]|[一-鿿]{1,3}(?![一-鿿])|[a-z](?![\p{L}\d_]))/gu; // script() 不认的几种：P*_甲苯、2fk_d[I]、k_*
const tags = (segs) => segs.map(([t, tag]) => (tag ? `<${tag}>${tags(t)}</${tag}>` : t.replace(MISSED, '<sub>$1</sub>'))).join('');
export const pretty = (html) => String(html ?? '').split(/(<math[\s\S]*?<\/math>|<code[\s\S]*?<\/code>|<[^>]+>)/).map((s) => (s && s[0] !== '<' ? tags(script(s.replace(/m_e(?=L)/g, 'm_{e}'))) : s)).join(''); // 8m_eL²：下标只有 e
/** 去掉标签的纯文字，给标题栏和网页描述用：公式先变成只用上下标的 HTML，再写成 Unicode 的小字（10¹²、r₀）。 */
export function text(html) {
  let s = simpleMath(html), was;
  do { was = s; s = s.replace(/<(sub|sup)>([^<]*)<\/\1>/g, (_, tag, x) => `${tag === 'sub' ? '_' : '^'}{${x}}`); } while (s !== was);
  return plain(s.split(/<[^>]+>/).join('').replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' })[k]).replace(/\s+/g, ' ').trim());
}
// 一章里算进阅读时间的字，和 shared-reader.js 的 words() 一样：公式、代号、文献标记不算
const UNREAD = new Set(['math', 'm', 'demo', 'demos', 'kind', 'st', 'level', 'cites', 'refs', 'site', 'id', 'n', 'num', 'part', 'title', 'summary', 'src']), HAN = /[一-鿿]/;
function words(v, k, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) { if (v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'string' && HAN.test(v[0]) && !HAN.test(v[1])) out.push(v[k]); else for (const x of v) words(x, k, out); }
  else if (v && typeof v === 'object') for (const key in v) if (!UNREAD.has(key)) words(v[key], k, out);
  return out;
}
const minOf = (chapter, lang, demos = 0) => minutes(words(chapter, lang === 'en' ? 1 : 0).join(' ').replace(/<math[\s\S]*?<\/math>/g, ' ').replace(/<[^>]+>/g, ' '), demos);

// ── 两种来源整理成同一个样子 ──────────────────────────────────────────────
// 每种语言一份：{ title 栏目名, h1, sub, eyebrow, question, lead, scope, levels, groups, mapNote, chapters: [{ id, n, title, summary, level, demos }], text: { 章: { body, points, math, example, site } }, src: { 章: 原来的数据，算阅读时间用 }, refs }
// 字段都是可以直接放进页面的 HTML，只有 title、eyebrow、sub、levels 是纯文字（用的时候再转义）。
const LANGS = ['zh', 'en'];

/** 用同一套阅读器的栏目：目录里有 <前缀>-zh.js、-en.js 和 -demos.js。 */
function reader(book) {
  const dir = `${book}/`, name = readdirSync(PUB + dir).find((f) => !f.startsWith('.') && f.endsWith('-zh.js') && existsSync(PUB + dir + f.replace('-zh.js', '-demos.js')));
  if (!name) return null;
  const pre = name.slice(0, -'-zh.js'.length), html = read(`${dir}index.html`), js = read(`${dir}${pre}.js`);
  const root = html.match(/<div id="([\w-]+)" translate="no">\s*(?:<!-- text:start -->[\s\S]*?<!-- text:end -->\s*)?<noscript>/)?.[1];
  if (!root) throw new Error(`chapter pages: no root element in ${dir}index.html`);
  const langs = Object.fromEntries(LANGS.map((lang) => {
    const { index, chapters, refs } = Object.values(load(`${dir}${pre}-${lang}.js`))[0];
    return [lang, { ...index, h1: index.h1 || esc(index.title), mapNote: index.notes?.map || '', text: chapters, src: chapters, refs }];
  }));
  return { book, page: `${dir}index.html`, section: html.match(/<body[^>]*\bdata-section="([\w-]+)"/)?.[1] || '', root, css: js.match(/class="([a-z]+)-sub"/)?.[1] || 'opt', langs };
}

/** 化学学科馆：正文里的标记照 public/chemistry/chem.js 的 rich() 换成 HTML。 */
function halls() {
  const S = load('chemistry/chem-subjects.js').MOLASTRIA_CHEM_SUBJECTS;
  const open = S.subjects.filter(([id]) => !(S.soon || []).includes(id));
  return open.map(([id, num, , zh, en]) => {
    const w = load(`chemistry/${id}/data.js`, `chemistry/${id}/math.js`), D = w.MOLASTRIA_CHEM, MATH = w.MOLASTRIA_CHEM_MATH || {}, refs = new Map(D.refs.map((r) => [r.id, r])), n = new Map(D.chapters.map((c, i) => [c.id, String(i + 1).padStart(2, '0')]));
    const surname = (a) => a.trim().replace(/ et al\..*/, '').split(' ').pop();
    const short = (r) => { const list = r.authors.replace(/ et al\..*/, '').split(','), many = list.length > 2 || /et al/.test(r.authors); return `${surname(list[0])}${many ? ' et al.' : list.length === 2 ? ` & ${surname(list[1])}` : ''} ${r.year}`; };
    const langs = Object.fromEntries(LANGS.map((lang, k) => {
      const tx = (t) => (Array.isArray(t) ? t[k] : typeof t === 'string' ? t : t?.[lang] ?? '');
      const at = (path) => (/^https?:/.test(path) ? path : `../../${path}`);
      const rich = (t) => esc(tx(t))
        .replace(/\[@([\w-]+(?:\s*,\s*[\w-]+)*)\]/g, (_, list) => `<span class="chm-cites">[${list.split(',').map((x) => x.trim()).filter((x) => refs.has(x)).map((x) => `<a href="#ref-${x}" data-ref="${x}">${esc(short(refs.get(x)))}</a>`).join('; ')}]</span>`)
        .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, (_, p, label) => `<a href="${at(p)}"${/^https?:/.test(p) ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`)
        .replace(/\{\{ch:([\w-]+)\}\}/g, (_, x) => (n.has(x) ? `<a href="#c-${x}" data-open="${x}">${n.get(x)} · ${esc(tx(D.chapters.find((c) => c.id === x).title))}</a>` : ''))
        .replace(/\^\{([^}]*)\}/g, '<sup>$1</sup>').replace(/_\{([^}]*)\}/g, '<sub>$1</sub>');
      const used = new Map(D.refs.map((r) => [r.id, []]));
      for (const c of D.chapters) for (const m of new Set([...(c.refs || []), ...(c.points || []).flatMap((p) => p[2] || []), ...[...JSON.stringify([c.body, c.points, c.example, c.math]).matchAll(/\[@([^\]]+)\]/g)].flatMap((x) => x[1].split(',').map((y) => y.trim()))])) used.get(m)?.push(c.id);
      return [lang, {
        title: tx([zh, en]), h1: lang === 'en' ? esc(en) : `${esc(zh)}<span class="fs-h1-en" lang="en">${esc(en)}</span>`, eyebrow: `MOLASTRIA · CHEMISTRY DISCIPLINES · ${num}`, question: esc(tx(D.hero.question)) + (lang === 'en' ? '' : `<span class="fs-q-en" lang="en">${esc(D.hero.question[1])}</span>`), lead: rich(D.hero.lead), scope: rich(D.hero.scope),
        levels: Object.fromEntries(Object.entries(S.levels).map(([key, v]) => [key, v.map(tx)])), groups: [],
        chapters: D.chapters.map((c) => ({ id: c.id, n: n.get(c.id), title: esc(tx(c.title)), summary: esc(tx(c.summary)), level: c.level, demos: c.demos || [] })),
        text: Object.fromEntries(D.chapters.map((c) => [c.id, {
          body: c.body.map((p) => ({ p: rich(p) })), points: (c.points || []).map(([h, p]) => ({ h: esc(tx(h)), p: rich(p), st: '' })),
          math: (c.math || []).filter(([key]) => MATH[key]).map(([key, cap]) => ({ m: MATH[key], cap: cap ? rich(cap) : '' })),
          example: c.example && { q: rich(c.example.q), steps: c.example.steps.map(rich), a: rich(c.example.a) },
          site: (c.site || []).map(([p, t]) => [at(p), esc(tx(t))]),
        }])),
        src: Object.fromEntries(D.chapters.map((c) => [c.id, c])),
        refs: D.refs.map((r) => ({ ...r, used: used.get(r.id), note: '' })),
      }];
    }));
    return { book: `chemistry/${id}`, page: `chemistry/${id}/index.html`, section: 'chemistry', hall: id, halls: open.map(([x, k, , z, e]) => [x, k, z, e]), langs };
  });
}

let cache = null;
/** 全部有章节的栏目。和“记住读过哪些章”的栏目（start-core.js 的 SEEN）是同一批：在那里登记过的新栏目自动有文字版。 */
export function books() {
  if (cache) return cache;
  const list = [...Object.keys(START.SEEN).map((dir) => reader(dir.slice(0, -1))).filter(Boolean), ...halls()];
  // 演示的名字和一句说明：全站索引已经从各栏目的登记函数里取好了
  const { units, sections } = siteIndex(), demos = new Map();
  for (const u of units) if (u.kind === 'demo') demos.set(`${sections[u.sec][1]}#${u.hash}`, u);
  for (const b of list) b.demo = (id) => demos.get(`${b.page}#demo-${id}`);
  return (cache = list);
}

// ── 链接 ────────────────────────────────────────────────────────────────
// 正文里的链接是照栏目页的位置写的（#c-ks、#ref-kohn1965、../nequip/）。搬到 read/ 下面以后：同栏目的章指到它的文字版，
// 文献留在本页，别的栏目指到原来的互动页；英文页给互动页带上 ?lang=en，点过去还是英文。
const ext = (lang) => (lang === 'en' ? '.en.html' : '.html');
const up = (b) => '../'.repeat(b.book.split('/').length + 1);
export const href = (path, lang) => { const [p, hash] = path.split('#'); return `${p}${lang === 'en' ? `${p.includes('?') ? '&' : '?'}lang=en` : ''}${hash ? `#${hash}` : ''}`; };
function relink(html, b, lang) {
  return pretty(html)
    .replace(/<annotation\b[\s\S]*?<\/annotation>/g, '')
    .replace(/<a href="#ref-([\w-]+)" data-ref="[\w-]+">/g, '<a href="#ref-$1">')
    .replace(/<a href="#c-([\w-]+)" data-open="[\w-]+">/g, (_, id) => `<a href="${id}${ext(lang)}">`)
    .replace(/<a href="((?:\.\.\/)+[^"]*)"/g, (_, h) => {
      const u = new URL(h.replace(/&amp;/g, '&'), `https://site/${b.page}`);
      return `<a href="${esc(up(b) + href((u.pathname.slice(1) + u.search + u.hash), lang))}"`;
    });
}

const WORDS = {
  zh: {
    home: '首页', where: '位置', chapter: (n, total) => `第 ${Number(n)} 章，共 ${total} 章`, time: (m) => `约 ${m} 分钟`, live: (k) => (k ? `打开互动版，有 ${k} 个演示` : '打开互动版'), other: 'Read in English',
    demo: '演示', tryIt: '动手试一试', points: '要点', math: '核心公式', example: '例题', solution: '看解答', site: '站内延伸', refs: '本章文献', pager: '上一章和下一章', prev: '上一章', next: '下一章', toc: (t, n) => `${t} · ${n} 章`, link: '链接',
    chapters: (n) => `${n} 章`, begin: '开始读', all: (n, m) => `${n} 章，全部读完约 ${m < 60 ? `${m} 分钟` : `${Math.round(m / 30) / 2} 小时`}`, labels: '怎么读这些标签', routes: '从哪里开始', jump: (demos) => [demos ? `${demos} 个演示` : '全部演示', demos ? '发展时间线' : '时间线', '自测', demos ? '教材与路线' : '读什么', '文献'],
    halls: '全部展馆', scope: '本馆讲什么、站里别处讲什么', more: '互动演示要打开 JavaScript 才能用；每一章的文字版都能直接读。',
  },
  en: {
    home: 'Home', where: 'Breadcrumb', chapter: (n, total) => `Chapter ${Number(n)} of ${total}`, time: (m) => `about ${m} min`, live: (k) => (k ? `Open the interactive chapter, ${k} live demo${k > 1 ? 's' : ''}` : 'Open the interactive chapter'), other: '中文版',
    demo: 'Demo', tryIt: 'Try it', points: 'Key points', math: 'Key formulas', example: 'Worked example', solution: 'Show the solution', site: 'Elsewhere on MolAstria', refs: 'References for this chapter', pager: 'Previous and next chapter', prev: 'Previous', next: 'Next', toc: (t, n) => `${t} · ${n} chapters`, link: 'Link',
    chapters: (n) => `${n} chapters`, begin: 'Start reading', all: (n, m) => `${n} chapters, about ${m < 60 ? `${m} min` : `${Math.round(m / 30) / 2} h`} in all`, labels: 'How to read the labels', routes: 'Where to start', jump: (demos) => [demos ? `${demos} demos` : 'All demos', 'Timeline', 'Self-test', demos ? 'Books and path' : 'Reading', 'References'],
    halls: 'All halls', scope: 'What this hall covers, and what lives elsewhere on the site', more: 'The interactive demos need JavaScript; the text of every chapter can be read without it.',
  },
};
const icon = (dir = '') => `<i class="ico-ext${dir ? ` ico-${dir}` : ''}" aria-hidden="true"></i>`;
const label = (L, key) => (L.levels?.[key] ? `<span class="ct-st" data-s="${esc(key)}" title="${esc(L.levels[key][1] || '')}">${esc(L.levels[key][0])}</span>` : '');

/** 正文的一块。标题从 h2 起（h1 是章名）。 */
function block(x, b, L, lang) {
  const W = WORDS[lang], r = (h) => relink(h, b, lang);
  if (x.p !== undefined) return `<p>${r(x.p)}</p>`;
  if (x.h) return `<h2>${r(x.h)}</h2>`;
  if (x.list) return `<ul>${x.list.map((i) => `<li>${r(i)}</li>`).join('')}</ul>`;
  if (x.steps) return `<ol>${x.steps.map((i) => `<li>${r(i)}</li>`).join('')}</ol>`;
  if (x.quote) return `<blockquote>${r(x.quote)}${x.by ? `<footer>${r(x.by)}</footer>` : ''}</blockquote>`;
  if (x.note) return `<div class="ct-note" data-k="${esc(x.kind || 'info')}">${r(x.note)}</div>`;
  if (x.table) return `<figure class="ct-table"><div tabindex="0"><table><thead><tr>${x.table.head.map((c) => `<th scope="col">${r(c)}</th>`).join('')}</tr></thead><tbody>${x.table.rows.map((row) => `<tr>${row.map((c) => `<td>${r(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>${x.table.cap ? `<figcaption>${r(x.table.cap)}</figcaption>` : ''}</figure>`;
  if (x.math) return formula(x.math, x.cap, b, lang);
  if (x.demo) {
    const d = b.demo(x.demo), k = lang === 'en' ? 1 : 0;
    return d ? `<div class="ct-demo"><p><b>${W.demo}${lang === 'en' ? ': ' : '：'}${pretty(esc(d.title[k]))}</b>${d.sum[k] ? `<br>${pretty(esc(d.sum[k]))}` : ''}</p><a class="ct-btn" href="${up(b)}${href(`${b.page}#demo-${x.demo}`, lang)}">${W.tryIt} ${icon('right')}</a></div>` : '';
  }
  throw new Error(`chapter pages: unknown block ${Object.keys(x)} in ${b.book}`);
}
const formula = (m, cap, b, lang) => `<figure class="ct-math"><div tabindex="0">${relink(m, b, lang)}</div>${cap ? `<figcaption>${relink(cap, b, lang)}</figcaption>` : ''}</figure>`;
function reference(r, lang) {
  const out = (url, t) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${t} ${icon()}</a>`;
  const link = r.doi ? out(`https://doi.org/${r.doi}`, `doi:${esc(r.doi)}`) : r.arxiv ? out(`https://arxiv.org/abs/${r.arxiv}`, `arXiv:${esc(r.arxiv)}`) : r.url ? out(r.url, WORDS[lang].link) : '';
  return `<li id="ref-${esc(r.id)}">${esc(r.authors)} (${esc(r.year)}). <cite>${pretty(esc(r.title))}</cite>. <i>${esc(r.journal || '')}</i>${r.vol ? ` ${esc(r.vol)}` : ''}${r.pages ? `, ${esc(r.pages)}` : ''}. ${link}${r.note ? ` <span>${pretty(esc(r.note))}</span>` : ''}</li>`;
}

/** 一章的文字版。返回 { path, other 另一种语言的地址, lang, title, description, name 章名, crumbs, body, minutes }。path 从 public/ 写起。 */
export function readingPage(b, id, lang) {
  const L = b.langs[lang], W = WORDS[lang], i = L.chapters.findIndex((c) => c.id === id), c = L.chapters[i], t = L.text[id] || {}, r = (h) => relink(h, b, lang);
  const total = L.chapters.length, inBody = new Set((t.body || []).filter((x) => x.demo).map((x) => x.demo)), loose = (c.demos || []).filter((d) => !inBody.has(d) && b.demo(d));
  const live = [...inBody, ...loose].filter((d) => b.demo(d)).length, name = text(pretty(c.title)), here = `${up(b)}${href(`${b.page}#c-${id}`, lang)}`;
  const min = minOf(L.src[id], lang);
  const refs = L.refs.filter((x) => (x.used || []).includes(id));
  const step = (x, dir) => (x ? `<a href="${x.id}${ext(lang)}" rel="${dir === 'left' ? 'prev' : 'next'}"><small>${dir === 'left' ? `${icon('left')} ${W.prev}` : `${W.next} ${icon('right')}`}</small>${x.n} · ${pretty(x.title)}</a>` : '<span></span>');
  const body = `<main class="ct" translate="no" lang="${lang === 'en' ? 'en' : 'zh-CN'}">
<div class="ct-main">
<nav class="ct-crumbs" aria-label="${W.where}"><a href="${up(b)}${href('index.html', lang)}">${W.home}</a> / <a href="${up(b)}${href(b.page, lang)}">${esc(L.title)}</a> / <span>${W.chapter(c.n, total)}</span></nav>
<article>
<header>
<h1><span class="ct-n">${c.n}</span> ${pretty(c.title)} ${label(L, c.level)}</h1>
<p class="ct-gist">${r(c.summary)}</p>
<p class="ct-acts"><a class="ct-btn is-main" href="${here}">${W.live(live)} ${icon('right')}</a><a class="ct-btn" href="${id}${ext(lang === 'en' ? 'zh' : 'en')}?lang=${lang === 'en' ? 'zh' : 'en'}" lang="${lang === 'en' ? 'zh-CN' : 'en'}" hreflang="${lang === 'en' ? 'zh-CN' : 'en'}">${W.other}</a><span class="ct-time">${W.time(min)}</span></p>
</header>
<div class="ct-prose">
${(t.body || []).map((x) => block(x, b, L, lang)).join('\n')}
</div>
${t.points?.length ? `<section><h2>${W.points}</h2><ul class="ct-points">${t.points.map((p) => `<li><h3>${r(p.h)} ${p.st ? label(L, p.st) : ''}</h3><p>${r(p.p)}</p></li>`).join('')}</ul></section>` : ''}
${t.math?.length ? `<section><h2>${W.math}</h2>${t.math.map((m) => formula(m.m, m.cap, b, lang)).join('')}</section>` : ''}
${loose.map((d) => block({ demo: d }, b, L, lang)).join('\n')}
${t.example ? `<section class="ct-example"><h2>${W.example}</h2><p>${r(t.example.q)}</p><details><summary>${W.solution}</summary><ol>${t.example.steps.map((s) => `<li>${r(s)}</li>`).join('')}</ol><p class="ct-answer">${r(t.example.a)}</p></details></section>` : ''}
${t.site?.length ? `<section><h2>${W.site}</h2><ul class="ct-site">${t.site.map(([p, s]) => `<li>${r(`<a href="${esc(p)}">${s}</a>`)}</li>`).join('')}</ul></section>` : ''}
<div id="ct-end"></div>
${refs.length ? `<section class="ct-refs"><h2>${W.refs}</h2><ol>${refs.map((x) => reference(x, lang)).join('')}</ol></section>` : ''}
</article>
<nav class="ct-pager" aria-label="${W.pager}">${step(L.chapters[i - 1], 'left')}${step(L.chapters[i + 1], 'right')}</nav>
</div>
<nav class="ct-toc" aria-labelledby="ct-toc-h"><h2 id="ct-toc-h">${esc(W.toc(L.title, total))}</h2><ol>${L.chapters.map((x) => `<li><a href="${x.id}${ext(lang)}"${x.id === id ? ' aria-current="page"' : ''}><span>${x.n}</span>${pretty(x.title)}</a></li>`).join('')}</ol></nav>
</main>`;
  return {
    path: `read/${b.book}/${id}${ext(lang)}`, other: `read/${b.book}/${id}${ext(lang === 'en' ? 'zh' : 'en')}`, lang, name, body, minutes: min,
    title: `${name} · ${L.title} · MolAstria`, description: clip(text(pretty(c.summary)), lang === 'en' ? 200 : 120),
    crumbs: [[W.home, href('', lang)], [L.title, href(b.page.replace('index.html', ''), lang)], [name, `read/${b.book}/${id}${ext(lang)}`]],
    // 读到末尾算读完，记进这个栏目自己的“读过的章”；英文页上按“中”要跳到中文页（按了之后页面会刷新，刷新时头部的脚本看这个记号）
    script: `${lang === 'en' ? 'document.addEventListener("molastria:lang-switch",function(e){try{sessionStorage.setItem("molastria-read-lang",e.detail.lang)}catch(x){}});' : ''}addEventListener("DOMContentLoaded",function(){var C=window.MOLASTRIA_START_CORE,e=document.getElementById("ct-end");if(!C||!e)return;C.noteChapter("${b.book}","${id}",false);if("IntersectionObserver"in window)new IntersectionObserver(function(x,o){if(!x.some(function(i){return i.isIntersecting}))return;o.disconnect();if(C.noteChapter("${b.book}","${id}",true)&&window.MolAstriaActivity)MolAstriaActivity("read")}).observe(e)})`,
  };
}

// ── 栏目页里先显示的文字 ────────────────────────────────────────────────
// 和画好以后的首屏用同样的标签、类名和次序（阅读器的骨架，加上 shared-reader.js 补的“开始读”按钮和收起来的标签说明），
// 所以脚本接手时位置都对得上。中英两份都在，CSS 按 <html lang> 显示一份；按钮和卡片这时指到文字版，脚本没来也能读。
//   pre-hold  按钮、进度条占的位置：要等脚本来了才有用，先不显示
//   pre-row   学科馆的架子写在页面里、不会整块换掉，这几行等 shared-reader.js 补上真的（hero 上有 data-rd）就让开
/** 放进 <head>：两份文字只显示一份；没开脚本的人不用等，也看不到空的标题和空位。 */
export const openingHead = () => '<style>:root:not([lang=en]) .pre-en,:root[lang=en] .pre-zh,.fs-hero[data-rd] .pre-row{display:none!important}.pre-hold{visibility:hidden}.fs-legend:empty{margin:0}</style>'
  + '<noscript><style>.pre-hold,#chm-reader,#chm-labs,#chm-history,#chm-quiz,#chm-path,#chm-library,#chm-more{display:none!important}body.js-render *{visibility:visible!important}</style></noscript>';
/** 没开脚本时的一句话，换掉原来“这一页要用 JavaScript”的那句：章节现在都能读了。 */
export const noScript = (style = '') => `<noscript><p${style ? ` style="${style}"` : ''}>${WORDS.zh.more} <span lang="en">${WORDS.en.more}</span></p></noscript>`;

const root = (b) => '../'.repeat(b.book.split('/').length);
const stamp = (L, key) => (L.levels?.[key] ? `<span class="fs-st" data-s="${esc(key)}" title="${esc(L.levels[key][1] || '')}">${esc(L.levels[key][0])}</span>` : '');
// 栏目页上的链接：文献和本栏目的章要等阅读器来了才有，先只留文字；去别处的链接照旧
const local = (html) => pretty(html).replace(/<annotation\b[\s\S]*?<\/annotation>/g, '').replace(/<a href="#(?:ref|c)-[^>]*>([\s\S]*?)<\/a>/g, '$1');
const toText = (b, id, lang) => `${root(b)}read/${b.book}/${id}${ext(lang)}`;
const own = (lang, cls = '') => `class="${cls ? `${cls} ` : ''}pre-${lang}"${lang === 'en' ? ' lang="en"' : ''}`;

function opening(b, lang) {
  const L = b.langs[lang], W = WORDS[lang], n = L.chapters.length, one = L.chapters[0], live = (c) => (c.demos || []).filter(b.demo).length;
  const scope = L.scope && /^<b>(?:怎么读这些标签|How to read)[^<]*<\/b>/.test(L.scope) ? L.scope.replace(/^<b>[^<]*<\/b>\s*/, '') : ''; // 讲标签的那段跟着标签收起来
  return {
    start: (cls = '') => `<p ${cls ? own(lang, `rd-start ${cls}`) : 'class="rd-start"'}><a class="button primary" href="${toText(b, one.id, lang)}">${W.begin} <b>${one.n} · ${esc(text(one.title))}</b> ${icon('right')}</a><span class="rd-start-n">${W.all(n, L.chapters.reduce((sum, c) => sum + minOf(L.src[c.id], lang, live(c)), 0))}</span></p>`,
    scope: L.scope && !scope ? L.scope : '',
    labels: (cls = '') => `<details ${cls ? own(lang, `rd-labels ${cls}`) : 'class="rd-labels"'}><summary><span>${W.labels}</span><span class="rd-chips" aria-hidden="true">${Object.keys(L.levels || {}).map((key) => stamp(L, key)).join('')}</span></summary>${scope ? `<p class="chm-scope">${local(scope)}</p>` : ''}<ul class="fs-legend">${Object.keys(L.levels || {}).map((key) => `<li>${stamp(L, key)}<span>${esc(L.levels[key][1])}</span></li>`).join('')}</ul></details>`,
    jump: [`${W.chapters(n)} ${icon('down')}`, ...W.jump(b.hall ? L.chapters.reduce((sum, c) => sum + (c.demos || []).length, 0) : 0)],
    card: (c, cls = '') => `<a ${cls ? own(lang, 'chm-ch') : 'class="chm-ch"'} href="${toText(b, c.id, lang)}"><span class="chm-ch-n">${c.n}</span><span class="chm-ch-t">${pretty(c.title)}</span><span class="chm-ch-s">${local(c.summary)}</span>${stamp(L, c.level)}</a>`,
  };
}

/** 栏目页先显示的文字。阅读器栏目返回整块 HTML；学科馆的架子已经在页面里，返回 { fill: { 元素 id: 填进去的 HTML }, after: { 元素 id: 接在它后面的 HTML } }。 */
export function openingText(b) {
  if (b.hall) {
    const O = Object.fromEntries(LANGS.map((lang) => [lang, opening(b, lang)])), each = (f) => LANGS.map((lang) => f(b.langs[lang], lang, O[lang])).join(''), both = (f) => each((L, lang) => `<span ${own(lang)}>${f(L, lang)}</span>`);
    return {
      fill: {
        'chm-switch': each((L, lang) => `<a ${own(lang)} href="../index.html">${WORDS[lang].halls}</a>${b.halls.map(([id, num, zh, en]) => `<a ${own(lang)} href="../${id}/index.html"${id === b.hall ? ' aria-current="page"' : ''}><b>${num}</b>${esc(lang === 'en' ? en : zh)}</a>`).join('')}`),
        'chm-question': both((L) => L.question), 'chm-lead': both((L) => local(L.lead)), 'chm-scope': both((L, lang) => `<b>${WORDS[lang].scope}</b><br>${local(L.scope)}`),
        'chm-jump': each((L, lang, o) => o.jump.map((t) => `<span ${own(lang, 'button pre-hold')} aria-hidden="true">${t}</span>`).join('')),
        'chm-map-h': both((L, lang) => WORDS[lang].chapters(L.chapters.length)), 'chm-progress': '<span class="pre-hold" aria-hidden="true">0</span>',
        'chm-chapters': each((L, lang, o) => L.chapters.map((c) => o.card(c, 'own')).join('')),
      },
      after: { 'chm-question': each((L, lang, o) => o.start('pre-row')), 'chm-legend': each((L, lang, o) => o.labels('pre-row')) }, // 标签说明要排在真的那份后面：shared-reader.js 收的是第一份
    };
  }
  return LANGS.map((lang) => {
    const L = b.langs[lang], W = WORDS[lang], o = opening(b, lang), byId = new Map(L.chapters.map((c) => [c.id, c])), routes = ROUTES[`${b.book}/`];
    return `<div ${own(lang)}><section class="fs-hero">
<p class="eyebrow">${esc(L.eyebrow || '')}</p>
<h1>${L.h1}${L.sub ? `<span class="${b.css}-sub">${esc(L.sub)}</span>` : ''}</h1>
${L.question ? `<blockquote class="fs-question">${local(L.question)}</blockquote>` : ''}
${o.start()}
<p class="lead">${local(L.lead)}</p>
${o.scope ? `<p class="chm-scope">${local(o.scope)}</p>` : ''}
${o.labels()}
<p class="fs-jump pre-hold" aria-hidden="true">${o.jump.map((t) => `<span class="button">${t}</span>`).join('')}</p>
</section>
<section class="fs-block"><h2>${W.chapters(L.chapters.length)}</h2>${L.mapNote ? `<p class="muted">${local(L.mapNote)}</p>` : ''}<p class="chm-progress pre-hold" aria-hidden="true">0</p>
${routes ? `<div class="rd-route"><p class="rd-route-h">${W.routes}</p><ul class="rd-routes">${routes.map(([zh, en, ids]) => `<li><b>${esc(lang === 'en' ? en : zh)}</b><span class="rd-chain">${ids.split(' ').filter((id) => byId.has(id)).map((id) => { const c = byId.get(id), r = routeLabel(`${c.n} · ${text(c.title)}`), t = esc(r.label); return `<a href="${toText(b, id, lang)}" title="${t}" aria-label="${t}">${esc(r.text)}</a>`; }).join('')}</span></li>`).join('')}</ul></div>` : ''}
${(L.groups?.length ? L.groups : [{ ids: L.chapters.map((c) => c.id) }]).map((g) => `${g.title ? `<h3 class="${b.css}-group">${esc(g.title)}</h3>` : ''}<div class="chm-chapters">${g.ids.filter((id) => byId.has(id)).map((id) => o.card(byId.get(id))).join('')}</div>`).join('')}</section></div>`;
  }).join('\n');
}

// ── 版式 ────────────────────────────────────────────────────────────────
export const READ_CSS = `/* Generated by tools/build-seo.ts (tools/chapter-pages.mjs): the text pages of the chapters. Colours and fonts come from shared-nav.css. */
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.75 var(--font-sans)}
a{color:var(--accent-text)}
a:focus-visible,summary:focus-visible,div:focus-visible{outline:3px solid var(--focus-ring,var(--gold));outline-offset:2px}
math{font-family:"Cambria Math","STIX Two Math","Latin Modern Math","Noto Sans Math",math;font-size:1.08em}
math:not([display=block]){max-width:100%;overflow-x:auto;overflow-y:hidden;vertical-align:-.12em}
sub,sup{font-size:.76em;line-height:0}
.ct{display:grid;grid-template-columns:minmax(0,1fr) 270px;gap:56px;max-width:1180px;margin:0 auto;padding:28px 40px 56px}
.ct-main{min-width:0;max-width:46em}
:root[lang=en] .ct-main{max-width:78ch}
.ct-crumbs{font-size:14px;color:var(--muted)}
.ct-crumbs a{color:var(--muted)}
.ct h1{margin:18px 0 14px;font-size:clamp(26px,3.2vw,36px);line-height:1.3;font-weight:600;letter-spacing:-.3px}
.ct-n{font:600 1.05em/1 var(--font-num);color:var(--gold-ink);margin-right:.15em}
.ct-gist{margin:0 0 16px;font-size:17px;line-height:1.85;color:var(--ink-2)}
.ct-acts{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;margin:0 0 30px}
.ct-btn{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:9px 18px;border:1px solid var(--control-border);border-radius:8px;background:var(--surface);color:var(--ink);font-weight:600;font-size:15px;line-height:1.4;text-decoration:none}
.ct-btn:hover{border-color:var(--accent-text);background:var(--surface-2)}
.ct-btn.is-main{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.ct-btn.is-main:hover{background:var(--accent-hover)}
.ct-time{font-size:14px;color:var(--muted)}
.ct h2{margin:34px 0 10px;font-size:20px;line-height:1.45;font-weight:600}
.ct h3{margin:0 0 4px;font-size:16px;line-height:1.5;font-weight:600}
.ct-prose p{margin:0 0 14px;line-height:1.95}
.ct-prose ul,.ct-prose ol,.ct-example ol{margin:0 0 14px;padding-left:24px;line-height:1.9}
.ct-prose blockquote{margin:0 0 16px;padding:10px 18px;border-left:3px solid var(--gold);background:var(--gold-soft)}
.ct-prose blockquote footer{font-size:14px;color:var(--muted)}
.ct-note{margin:0 0 16px;padding:12px 18px;border:1px solid var(--line);border-left:3px solid var(--info);border-radius:6px;background:var(--surface);font-size:15px;line-height:1.85;color:var(--ink-2)}
.ct-note[data-k=warn]{border-left-color:var(--warn)}
.ct-note[data-k=ok]{border-left-color:var(--ok)}
.ct figure{margin:0 0 18px;min-width:0}
.ct figcaption{margin-top:6px;font-size:14px;color:var(--muted)}
.ct-math>div{padding:12px 16px;border:1px solid var(--line);border-radius:8px;background:var(--surface);overflow-x:auto;overflow-y:hidden}
.ct-math math{font-size:1.12em;margin:0}
.ct-table>div{overflow-x:auto}
.ct-table table{width:100%;min-width:460px;border-collapse:collapse;font-size:15px}
.ct-table th,.ct-table td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;line-height:1.65}
.ct-table th{font-size:14px;color:var(--muted)}
.ct-demo{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 20px;margin:18px 0 20px;padding:14px 18px;border:1px dashed var(--line-strong);border-radius:8px;background:var(--surface)}
.ct-demo p{flex:1 1 300px;margin:0!important;font-size:15px;line-height:1.75;color:var(--ink-2)}
.ct-demo b{color:var(--ink)}
.ct-points{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.ct-points li{padding:12px 16px;border:1px solid var(--line);border-radius:8px;background:var(--surface)}
.ct-points p{margin:0;font-size:15.5px;line-height:1.85;color:var(--ink-2);overflow-wrap:anywhere}
.ct-example{margin-top:30px;padding:4px 20px 16px;border:1px solid var(--line);border-left:3px solid var(--gold);border-radius:8px;background:var(--gold-soft)}
.ct-example h2{margin-top:14px}
.ct-example p{margin:0 0 10px}
.ct-example summary{cursor:pointer;min-height:36px;font-weight:600;color:var(--accent-text)}
.ct-answer{font-weight:600}
.ct-site{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:8px 18px}
.ct-refs ol{margin:0;padding-left:26px;font-size:14px;line-height:1.7;color:var(--ink-2)}
.ct-refs li{margin:0 0 8px;overflow-wrap:anywhere;scroll-margin-top:calc(var(--cr-nav-height,64px) + 12px)}
.ct-refs li:target{background:var(--gold-soft);box-shadow:0 0 0 6px var(--gold-soft)}
.ct-refs cite{font-style:normal;font-weight:600;color:var(--ink)}
.ct-st{display:inline-block;padding:3px 9px;border:1px solid var(--line-strong);border-radius:99px;font:600 12.5px/1.3 var(--font-sans);letter-spacing:0;color:var(--ink-2);vertical-align:middle;white-space:nowrap}
.ct-pager{display:flex;justify-content:space-between;gap:12px;margin-top:34px;padding-top:18px;border-top:1px solid var(--line)}
.ct-pager a{display:grid;gap:2px;max-width:48%;padding:12px 16px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);font-weight:600;line-height:1.5;text-decoration:none}
.ct-pager a:hover{border-color:var(--accent-text)}
.ct-pager small{font-weight:400;font-size:13.5px;color:var(--muted)}
.ct-pager a:last-child{margin-left:auto;text-align:right}
.ct-toc{position:sticky;top:calc(var(--cr-layout-nav,64px) + 20px);align-self:start;max-height:calc(var(--cr-layout-height,100vh) - var(--cr-layout-nav,64px) - 40px);overflow:auto;padding-left:18px;border-left:1px solid var(--line)}
.ct-toc h2{margin:0 0 8px;font-size:14px;color:var(--muted)}
.ct-toc ol{list-style:none;margin:0;padding:0}
.ct-toc a{display:flex;gap:10px;padding:8px 10px;border-radius:6px;font-size:14.5px;line-height:1.5;color:var(--ink-2);text-decoration:none}
.ct-toc a span{flex:none;min-width:1.35em;font:500 13.5px/1.6 var(--font-num);color:var(--muted)}
.ct-toc a:hover{background:var(--surface-2)}
.ct-toc a[aria-current=page]{background:var(--accent-soft);color:var(--ink);font-weight:600}
@media(max-width:960px){.ct{grid-template-columns:minmax(0,1fr);gap:34px;padding:20px 16px 40px}.ct-main,:root[lang=en] .ct-main{max-width:none}.ct-toc{position:static;max-height:none;padding:18px 0 0;border-left:0;border-top:1px solid var(--line)}}
@media print{.ct{display:block;padding:0}.ct-acts,.ct-demo a,.ct-pager,.ct-toc{display:none}}
`;
