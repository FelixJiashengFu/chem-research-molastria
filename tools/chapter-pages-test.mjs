// 章节的文字版（tools/chapter-pages.mjs）：每个栏目每一章两种语言都有页面，链接都打得开，标题和描述各不相同，没有没转换的标记；栏目页先显示的文字齐全。
//   node --test tools/chapter-pages-test.mjs
// 页面在发布时才生成（tools/build-seo.ts），这里在内存里生成一遍来查；生成到磁盘以后的检查在 seo-sync-test.mjs。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { books, openingText, openingHead, noScript, pretty, readingPage, text } from './chapter-pages.mjs';

const PUB = fileURLToPath(new URL('../public/', import.meta.url));
const START = createRequire(import.meta.url)('../public/start/start-core.js');
const HAN = /[一-鿿]/;
const B = books(), PAGES = new Map();
for (const b of B) for (const lang of ['zh', 'en']) for (const c of b.langs[lang].chapters) { const p = readingPage(b, c.id, lang); PAGES.set(p.path, { ...p, b, c }); }

test('every section that remembers which chapters were read has a text page for each of them, in both languages', () => {
  const want = Object.keys(START.SEEN).filter((d) => d !== 'ai-math/').map((d) => d.slice(0, -1)); // 前沿 AI 数学是主题，不是同一种章节
  const got = B.map((b) => b.book);
  assert.deepEqual(got.filter((x) => !x.startsWith('chemistry/')).sort(), want.sort());
  assert.equal(got.filter((x) => x.startsWith('chemistry/')).length, 14);
  for (const x of ['neural-wavefunctions', 'chirality', 'quasiparticles/phonons']) assert.ok(got.includes(x), x);
  for (const b of B) {
    assert.deepEqual(b.langs.zh.chapters.map((c) => c.id), b.langs.en.chapters.map((c) => c.id), b.book);
    assert.ok(b.langs.zh.chapters.length >= 4, b.book); assert.ok(b.section, `${b.book} has no data-section`);
  }
  assert.ok(PAGES.size >= 540, `${PAGES.size} pages`);
});

test('titles, descriptions and addresses are each page’s own, in its own language', () => {
  const titles = new Set(), said = new Set();
  for (const p of PAGES.values()) {
    assert.ok(!titles.has(p.title), `title used twice: ${p.title}`); titles.add(p.title);
    assert.ok(!said.has(p.description), `description used twice: ${p.path}`); said.add(p.description);
    assert.ok(p.description.length >= 24 && Array.from(p.description).length <= 200, `${p.path}: ${p.description}`);
    assert.ok(PAGES.has(p.other) && PAGES.get(p.other).other === p.path && PAGES.get(p.other).lang !== p.lang, p.path);
    assert.doesNotMatch(p.title + p.description, /[<>]|&\w+;|undefined|\$/, p.path);
    assert.match(p.path, /^read\/[a-z/-]+\/[\w-]+(\.en)?\.html$/); assert.equal(p.path.endsWith('.en.html'), p.lang === 'en');
    if (p.lang === 'en') assert.doesNotMatch(p.title + p.description + JSON.stringify(p.crumbs), HAN, p.path);
    else assert.match(p.description, HAN, p.path);
    assert.ok(p.minutes >= 5 && p.minutes <= 40, `${p.path}: ${p.minutes} min`);
  }
});

test('each page is a complete, well-formed document: one h1, no skipped heading level, balanced tags, real text', () => {
  const VOID = /^(br|img|hr|input|meta|link)$/;
  for (const p of PAGES.values()) {
    const open = [];
    for (const m of p.body.matchAll(/<(\/?)([a-z][a-z0-9]*)\b[^>]*?(\/?)>/g)) {
      if (m[1]) assert.equal(open.pop(), m[2], `${p.path}: unbalanced </${m[2]}> after …${p.body.slice(Math.max(0, m.index - 60), m.index)}`);
      else if (!m[3] && !VOID.test(m[2])) open.push(m[2]);
    }
    assert.deepEqual(open, [], p.path);
    const levels = [...p.body.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
    assert.equal(levels.filter((x) => x === 1).length, 1, p.path);
    levels.reduce((a, x) => { assert.ok(x <= a + 1, `${p.path}: h${a} then h${x}`); return x; });
    const words = text(p.body.replace(/<nav[\s\S]*?<\/nav>/g, ' '));
    assert.ok(words.length > (p.lang === 'en' ? 1500 : 600), `${p.path}: only ${words.length} characters`);
    assert.ok(words.includes(p.name), p.path);
    // 英文页上只有“中文版”那个链接是中文
    if (p.lang === 'en') assert.doesNotMatch(p.body.replace(/<a[^>]*hreflang="zh-CN"[^>]*>[^<]*<\/a>/, ''), HAN, p.path);
    assert.doesNotMatch(p.body, /data-open|data-ref|<annotation|undefined|\[\[|\{\{|\[@|&amp;amp;/, p.path);
  }
});

test('no keyboard notation such as E_xc or e^{−x} is left in the text', () => {
  for (const p of PAGES.values()) {
    const t = p.body.replace(/<math[\s\S]*?<\/math>|<code[\s\S]*?<\/code>|<[^>]+>/g, ' ').replace(/(doi|arXiv):\S+/g, ' ');
    const m = /[\^_]\{|[A-Za-zΑ-Ωα-ω)⟩][_^][A-Za-z0-9({−]/.exec(t);
    assert.ok(!m, m && `${p.path}: …${t.slice(Math.max(0, m.index - 30), m.index + 30)}…`);
  }
  assert.equal(pretty('E_xc 和 k_BT，e^{−E_a/kT}、10^−7.98、e^(f(x))；K_cK_p，V_max[S]，⟨U⟩_λ，2fk_d[I]，P*_甲苯 = 38，h²/8m_eL²'), 'E<sub>xc</sub> 和 k<sub>B</sub>T，e<sup>−E<sub>a</sub>/kT</sup>、10<sup>−7.98</sup>、e<sup>f(x)</sup>；K<sub>c</sub>K<sub>p</sub>，V<sub>max</sub>[S]，⟨U⟩<sub>λ</sub>，2fk<sub>d</sub>[I]，P*<sub>甲苯</sub> = 38，h²/8m<sub>e</sub>L²');
  // 文件名、代码、公式和地址不动
  for (const s of ['run_opt_freq.py', '<code>k_BT</code>', '<math><mi>x_1</mi></math>', '<a href="x_y.html">doi:10.1/a-1_6</a>', 'r2SCAN', 'snake_case_name']) assert.equal(pretty(s), s);
  assert.equal(text('k<sub>B</sub>T/h ≈ 6 × 10<sup>12</sup> s<sup>−1</sup> &amp; r<sub>0</sub>'), 'kBT/h ≈ 6 × 10¹² s⁻¹ & r₀');
});

test('formulas in the chapters are formulas: these sections have no keyboard notation left in their sources', () => {
  // 正文里写成 $…$，由各栏目的生成脚本排成 MathML；其余栏目还有一些，由 shared-reader.js 和这里的 pretty() 临时排成上下标
  const strings = (v, out = []) => { if (typeof v === 'string') out.push(v); else if (v && typeof v === 'object') for (const k in v) if (!['id', 'src', 'refs'].includes(k)) strings(v[k], out); return out; };
  for (const book of ['macro', 'optics', 'group-theory', 'reaction', 'em', 'photochem', 'md', 'catalysts', 'nequip', 'neural-wavefunctions', 'chirality']) {
    const b = B.find((x) => x.book === book);
    for (const lang of ['zh', 'en']) for (const s of strings({ ...b.langs[lang], src: 0, refs: 0 })) assert.equal(pretty(s), s, `${book} (${lang}): write the formula as $…$ in tools/`);
  }
});

test('every link opens: chapters, references, demos and other sections', () => {
  const chapters = new Map(B.map((b) => [b.page, new Set(b.langs.zh.chapters.map((c) => `c-${c.id}`))])), demos = new Map();
  for (const b of B) demos.set(b.page, new Set(b.langs.zh.chapters.flatMap((c) => c.demos).filter(b.demo).map((d) => `demo-${d}`)));
  let demoLinks = 0;
  for (const p of PAGES.values()) for (const [, raw] of p.body.matchAll(/\bhref="([^"]*)"/g)) {
    const h = raw.replace(/&amp;/g, '&');
    if (/^https?:/.test(h)) continue;
    if (h.startsWith('#')) { assert.ok(p.body.includes(`id="${h.slice(1)}"`), `${p.path}: ${h}`); continue; }
    const u = new URL(h, `https://site/${p.path}`), file = u.pathname.slice(1), hash = u.hash.slice(1);
    if (file.startsWith('read/')) { assert.ok(PAGES.has(file), `${p.path} → ${h}`); continue; }
    assert.ok(existsSync(PUB + (file === '' || file.endsWith('/') ? `${file}index.html` : file)), `${p.path} → ${h}`);
    assert.equal(u.searchParams.get('lang'), p.lang === 'en' ? 'en' : null, `${p.path} → ${h}: the English page keeps English`);
    const page = file.endsWith('/') ? `${file}index.html` : file;
    if (hash.startsWith('c-') && chapters.has(page)) assert.ok(chapters.get(page).has(hash), `${p.path} → ${h}`);
    if (hash.startsWith('demo-') && demos.has(page)) { demoLinks++; assert.ok(demos.get(page).has(hash), `${p.path} → ${h}`); }
  }
  assert.ok(demoLinks > 500, `${demoLinks} links to demos`);
  // 互动版的链接就是这一章
  for (const p of PAGES.values()) assert.match(p.body, new RegExp(`class="ct-btn is-main" href="(\\.\\./)+${p.b.page.replace(/[\\^$.*+?()[\]{}|/#]/g, '\\$&')}(\\?lang=en)?#c-${p.c.id}"`), p.path);
});

test('the section pages show their title, introduction and all chapters before any script runs, in both languages', () => {
  for (const b of B) {
    const o = openingText(b), html = readFileSync(PUB + b.page, 'utf8');
    const all = typeof o === 'string' ? o : [o.fill, o.after].flatMap(Object.entries).map(([id, s]) => { assert.match(html, new RegExp(`\\bid="${id}"`), `${b.page} has no ${id}`); return s; }).join('\n');
    for (const lang of ['zh', 'en']) {
      const L = b.langs[lang];
      const title = L.title.replace(/&/g, '&amp;');
      assert.ok(all.includes(title) || html.includes(title), `${b.book}: ${L.title}`);
      for (const c of L.chapters) { assert.ok(all.includes(pretty(c.title)) || all.includes(c.title), `${b.book}: ${c.title}`); assert.ok(all.includes(`read/${b.book}/${c.id}${lang === 'en' ? '.en' : ''}.html`), `${b.book}: no link to ${c.id}`); }
      assert.match(all, new RegExp(`class="[^"]*\\bpre-${lang}\\b`));
    }
    // 和画好以后的首屏同样的几行：一个“开始读”按钮（这时指到第一章的文字版）、收起来的标签说明，每种语言各一份
    for (const [re, n] of [[/<p class="rd-start[ "]/g, 2], [/<details class="rd-labels\b/g, 2], [/class="button primary" href="[^"]*read\/[^"]+\.html"/g, 2]]) assert.equal([...all.matchAll(re)].length, n, `${b.book}: ${re}`);
    if (b.hall) assert.ok(!('chm-question' in o.after && /pre-row/.test(o.fill['chm-question'])) && [...all.matchAll(/pre-row/g)].length === 4, b.book);
    // 阅读器接手前没有的东西（文献、页内的章）不能是链接；没有重复的 id
    assert.doesNotMatch(all, /href="#|\bid="|data-open|undefined/, b.book);
    if (typeof o === 'string') assert.match(html, new RegExp(`<div id="${b.root}" translate="no">(?:<!-- text:start -->[\\s\\S]*?<!-- text:end -->\\s*)?<noscript>`), `${b.page}: the root element moved`); // 本地跑过 build-seo.ts 的话文字已经在里面
  }
  assert.match(openingHead(), /:root:not\(\[lang=en\]\) \.pre-en,:root\[lang=en\] \.pre-zh,\.fs-hero\[data-rd\] \.pre-row\{display:none!important\}/);
  assert.match(noScript(), HAN); assert.match(noScript(), /JavaScript/);
});

test('static reading-path links begin their aria-label and title with the exact visible chapter number', () => {
  let sections = 0, links = 0;
  for (const b of B) {
    const o = openingText(b);
    if (typeof o !== 'string' || !o.includes('class="rd-route"')) continue;
    sections++;
    const chains = [...o.matchAll(/<span class="rd-chain">([\s\S]*?)<\/span>/g)];
    assert.ok(chains.length >= 2, `${b.book}: expected zh and en route chains`);
    for (const [, chain] of chains) {
      for (const m of chain.matchAll(/<a href="[^"]+" title="([^"]+)" aria-label="([^"]+)">([^<]+)<\/a>/g)) {
        const [, titleAttr, ariaLabel, visible] = m;
        assert.match(visible, /^[1-9]\d*$/, `${b.book}: unpadded visible number ${visible}`);
        assert.equal(ariaLabel, titleAttr, `${b.book}: aria-label matches title`);
        assert.ok(ariaLabel.startsWith(`${visible} · `), `${b.book}: "${ariaLabel}" must start with "${visible} · "`);
        assert.ok(ariaLabel.length > `${visible} · `.length, `${b.book}: "${ariaLabel}" must keep full chapter title`);
        links++;
      }
    }
  }
  assert.equal(sections, 12, 'all 12 ROUTES sections rendered statically');
  assert.ok(links >= 200, `checked ${links} static route links`);
});

test('a chapter read on its text page is counted by the section itself', () => {
  for (const p of PAGES.values()) {
    assert.ok(p.script.includes(`noteChapter("${p.b.book}","${p.c.id}",true)`), p.path); assert.match(p.body, /<div id="ct-end"><\/div>/);
    const m = new Map(), io = { get: (k) => m.get(k) ?? null, set: (k, v) => m.set(k, v) };
    assert.equal(START.noteChapter(p.b.book, p.c.id, true, io), true, p.path);
  }
});
