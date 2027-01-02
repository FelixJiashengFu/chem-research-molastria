// 全站搜索：生成的索引是最新的、每条中英齐全、每个地址都打得开；常见的问法能直接找到该去的那一章、那个演示或那个工具。
//   node --test tools/site-search-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build, KINDS, clip, plain } from './build-site-index.mjs';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const read = (f) => readFileSync(root + f, 'utf8');
const require = createRequire(import.meta.url);
const S = require('../public/search/site-search.js');
const load = (f) => { const w = {}; new Function('window', read(f))(w); return w; };
const terms = load('search-terms.js').MolAstriaTerms;
const data = { zh: load('search/site-index-zh.js').MOLASTRIA_SITE_INDEX, en: load('search/site-index-en.js').MOLASTRIA_SITE_INDEX };
const index = { zh: S.prepare(data.zh), en: S.prepare(data.en) };
const find = (lang, q, o = {}) => S.search(index[lang], q, { lang, terms, ...o });

const built = build();

test('the generated index is up to date (node tools/build-site-index.mjs)', () => {
  for (const [name, text] of Object.entries(built.files)) assert.ok(read(`search/${name}`).replace(/\r\n/g, '\n') === text, `public/search/${name} is stale`);
});

test('the index stays small enough to load on the first search', () => {
  for (const l of ['zh', 'en']) assert.ok(gzipSync(read(`search/site-index-${l}.js`), { level: 9 }).length < 250 * 1024, `${l} index is over 250 KB gzipped`);
});

test('every entry has both titles, a known kind and a page that exists', () => {
  for (const l of ['zh', 'en']) {
    const d = data[l];
    assert.deepEqual(d.kinds, KINDS);
    assert.ok(KINDS.every((k) => S.KIND[k]), 'every kind has a name and a weight');
    for (const it of index[l].items) {
      assert.ok(it.zh && it.en, JSON.stringify(it));
      const path = (it.kind === 'section' ? it.hash : it.path).split(/[#?]/)[0];
      assert.ok(existsSync(root + path), `${it.zh}: ${path}`);
    }
  }
  assert.equal(data.zh.items.length, data.en.items.length);
});

test('English titles have no Chinese left in them, except titles quoted from their source', () => {
  for (const it of index.en.items) {
    if (it.kind === 'video') continue; // video titles stay as published
    assert.doesNotMatch(it.en, /[一-鿿]/, `${it.path}#${it.hash}: ${it.en}`);
  }
  for (const it of index.en.items) if (it.kind !== 'video') assert.doesNotMatch(it.sum, /[一-鿿]{2}/, `${it.path}#${it.hash}: ${it.sum}`);
});

test('titles and summaries carry no leftover markup or LaTeX', () => {
  for (const l of ['zh', 'en']) for (const it of index[l].items) assert.doesNotMatch(`${it.zh} ${it.en} ${it.sum}`, /<\/?(p|b|i|a|em|strong|code|span|sub|sup|br|math|m[a-z]+)\b[^<>]*>|\\[a-z]+\{|\[@|\$[^$ ]+\$/, `${it.path}#${it.hash}`);
});

/** 锚点怎么核对：页面里有静态 id 的查页面，由脚本画的查那一页的脚本认不认这种写法。没有列在这里的写法一律不通过
    （以前有一条“脚本里提到 location.hash 就算”的后备，期刊、科学大模型和手册的一百条错地址就是这样混过去的）。
    真的在浏览器里逐种打开的检查在 tools/e2e/run.mjs 的“site search”里。 */
test('every kind of anchor used in the index is one the page’s script or markup understands', () => {
  const known = {
    'c-': /\^#c-|startsWith\('c-'\)/, 's-': /startsWith\('s-'\)/, 'a-': /startsWith\('a-'\)|\^#\(\[ta\]\)/, 'm-': /startsWith\('m-'\)|\^#m-/,
    't-': /\^#\(\[ta\]\)|id="t-\$\{/, 'n-': /id="n-\$\{|startsWith\('n-'\)/, 'b-': /id="b-\$\{/, 'j-': /startsWith\('j-'\)/, 'lang-': /\(code\|lang\)/, 'play-': /play-/,
    'v-': /\^#v-/, 'co-': /\^#co-/, 'o-': /\^#o-/, 'p-': /\^p-/, 'l-': /\^#\(\(\?:l\|al-d\)-/,
  };
  const guides = new Set(load('atlas/guides-zh.js').CHEMDB_CONTENT.guides.map((g) => g.id));
  const nav = read('shared-nav.js'), seen = new Set();
  for (const it of index.zh.items) {
    if (it.kind === 'section' || !it.hash) continue;
    const at = `${it.path}#${it.hash}`;
    if (it.path === 'manual/index.html') { assert.ok(guides.has(it.hash), `${at} is not a chapter of the handbook`); continue; }
    const shape = it.hash.replace(/^([a-z]+-).*$/, '$1');
    const key = `${it.path}|${shape}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const dir = it.path.replace(/[^/]*$/, '');
    const html = read(it.path.split('?')[0]);
    if (html.includes(`id="${it.hash}"`)) continue;
    if (shape === 'demo-') { assert.match(nav, /#demo-/, `${at}: shared-nav.js opens the chapter that holds a demo`); continue; }
    const srcs = [...html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]).filter((x) => !/^https?:/.test(x));
    const js = srcs.map((x) => new URL(x, `https://x/${dir}`).pathname.slice(1)).filter((p) => existsSync(root + p)).map(read).join('\n');
    if (known[shape]) assert.match(js, known[shape], `${at}: ${shape} is not handled by ${srcs.join(', ')}`);
    else assert.ok(js.includes(`'${it.hash}'`) || js.includes(`"${it.hash}"`) || new RegExp(`[\\s{,]${it.hash}: \\{`).test(js), `${at}: no script of that page mentions this anchor`);
  }
  assert.ok(seen.size > 60);
});

// 问法 → 前几条里应该有的地址。加新栏目时，把大家会怎么问写一条进来。
const ASK = {
  zh: [
    ['倒置区', 'photochem/index.html#c-marcus', 1], ['Marcus', 'photochem/index.html#demo-marcus', 2], ['隧穿', 'reaction/index.html#c-tunnel', 1], ['特征标表', 'group-theory/index.html#demo-chartable', 2],
    ['Kasha', 'photochem/index.html#c-kasha', 1], ['声子', 'quasiparticles/index.html#c-phonons', 2], ['Karplus', 'nmr/index.html#s-basics', 1], ['NOE', 'nmr/index.html#demo-relax', 2], ['DMRG', 'tensor/index.html#c-dmrg', 1],
    ['过渡态', 'reaction/index.html#c-tst', 2], ['红外光谱怎么看', 'spectra/index.html#m-ir', 3], ['氢谱', 'spectra/index.html#m-nmr', 1], ['什么是密度泛函理论', 'dft/index.html', 1], ['零基础学密度泛函', 'dft/index.html', 2],
    ['算能量', 'qchem/index.html#lab', 1], ['从哪里开始', 'start/index.html', 1], ['最近更新', 'index.html?updates=1', 1], ['耦合常数', 'nmr/index.html#s-basics', 1], ['峰归属', 'spectra/index.html#t-ir-groups', 2], ['几何优化', 'models/index.html#charged', 1], ['格式转换', 'workbench/index.html#build', 1],
    ['SCF 不收敛怎么办', 'code/index.html#p-output', 2], ['优化不收敛', 'code/index.html#p-output', 2], ['过渡态搜索', 'workbench/index.html#path', 2], ['溶剂化', 'em/index.html#c-solvation', 3], ['Hartree-Fock 是什么', 'chemistry/computational/index.html#c-hf', 1],
    ['诺贝尔奖', 'news/index.html#n-nobel-handedness', 1], ['手性', 'chirality/index.html', 1], ['分子动力学', 'md/index.html', 1], ['从头开始学', 'start/index.html', 1], ['教程', 'start/index.html', 1], ['室温超导', 'news/index.html#n-lasch-superconductor', 1],
    ['DFT', 'dft/index.html', 1], ['MD', 'md/index.html', 1], ['机器学习', 'chem-ml/index.html', 1], ['怎么学习机器学习', 'chem-ml/index.html', 1], ['力场', 'md/index.html#c-forcefields', 1], ['LLM', 'scimodels/index.html', 1], ['耦合簇', 'chemistry/computational/index.html#c-correlation', 1], ['JACS', 'journals/index.html#j-jacs', 1], ['ensemble', 'code/index.html#ensemble', 2],
    ['A-Lab', 'ai-labs/index.html#l-lbl', 1], ['机器化学家', 'ai-labs/index.html#l-ustc', 2], ['AI 材料实验室', 'ai-labs/index.html', 1],
  ],
  en: [
    ['chirality', 'chirality/index.html', 1], ['molecular dynamics', 'md/index.html', 1], ['how to read ir', 'spectra/index.html#m-ir', 2], ['Nobel prize', 'news/index.html#n-nobel-handedness', 1], ['tutorial', 'start/index.html', 1],
    ['tunnelling', 'reaction/index.html#c-tunnel', 1], ['tunneling', 'reaction/index.html#c-tunnel', 1], ['active learning', 'chem-ml/index.html#c-active', 1], ['umbrella sampling', 'md/index.html#c-umbrella', 1],
    ['how to read an IR spectrum', 'spectra/index.html#m-ir', 3], ['proton NMR', 'spectra/index.html#m-nmr', 1], ['SCF not converged', 'code/index.html#p-output', 2], ['optimize a molecule', 'models/index.html#charged', 2],
    ['geometry optimization', 'models/index.html#charged', 3], ["what's new", 'index.html?updates=1', 1], ['where do I start', 'start/index.html', 1], ['coupling constant', 'nmr/index.html#s-basics', 1], ['peak assignment', 'spectra/index.html#t-ir-groups', 1],
    ['convert smiles to xyz', 'workbench/index.html#build', 2], ['protein folding', 'chemistry/biochem/index.html#c-folding', 1], ['learn DFT', 'dft/index.html', 1], ['Boltzmann', 'chemistry/physical/index.html#demo-rotational', 3],
    ['DFT', 'dft/index.html', 1], ['DFT tutorial', 'dft/index.html', 1], ['exciton', 'quasiparticles/index.html#c-excitons', 1], ['catalysts', 'catalysts/index.html', 1], ['exchange-correlation functional', 'dft/index.html#c-ladder', 1], ['conformer', 'code/index.html#ensemble', 1], ['ORCA', 'code/index.html#p-input', 1],
    ['transition states', 'reaction/index.html#c-tst', 1], ['phonons', 'quasiparticles/index.html#c-phonons', 1], ['basis sets', 'dft/index.html#c-basis', 1], ['Chemputer', 'ai-labs/index.html#l-glasgow', 1], ['AI materials labs', 'ai-labs/index.html', 1],
  ],
};
for (const lang of ['zh', 'en']) {
  test(`common questions land on the right chapter, demo or tool (${lang})`, () => {
    for (const [q, href, within] of ASK[lang]) {
      const got = find(lang, q).map((r) => r.href);
      assert.ok(got.slice(0, within).includes(href), `“${q}” → ${href} should be in the first ${within}: ${got.join(' | ')}`);
    }
  });
}

// 新闻、视频的标题和计算诊所的症状都是一句话。只搜一个主题词时，它们不排在本站以这个词为题的栏目、章节、演示和工具前面。
test('for a bare topic word, no headline comes before a page of this site that has the word in its title', () => {
  const event = (r) => r.kind === 'news' || r.kind === 'video' || (r.section === 'clinic' && r.href.includes('#'));
  const own = new Set(['section', 'tool', 'chapter', 'demo', 'method', 'table', 'handbook', 'theory']);
  const named = (r, w) => own.has(r.kind) && !event(r) && [r.title, r.other].some((t) => (/[一-鿿]/.test(w) ? S.norm(t).includes(w) : ` ${S.norm(t).replace(/[^a-z0-9+#-]+/g, ' ')} `.includes(` ${w} `)));
  const words = [...new Set([...terms.groups.flat(), ...index.zh.items.filter((x) => x.kind === 'section').flatMap((x) => [x.zh, x.en])].map(S.norm))];
  let checked = 0;
  for (const lang of ['zh', 'en']) for (const w of words) {
    const q = S.parse(w, terms);
    if (!q.topic || q.tokens[0].t !== w) continue; // 不止一个词，或者整句是虚词（“教程”）
    const list = find(lang, w, { limit: 80, perSection: 80 }), first = list.findIndex(event);
    if (first < 0) continue;
    checked++;
    const late = list.slice(first + 1).find((r) => named(r, w));
    assert.ok(!late, `[${lang}] “${w}”: “${list[first].title}” comes before “${late?.title}”`);
  }
  assert.ok(checked > 300, `${checked} words checked`);
});

test('a video still leads when nothing on the site is named after the word', () => {
  assert.equal(find('en', 'GROMACS')[0].kind, 'video');
});

test('words that contain a filler, a dash or a plural stay whole, and short synonyms match whole words only', () => {
  const word = (q) => S.parse(q, terms).tokens[0].t;
  assert.deepEqual(['机器学习', '学习密度泛函', '吗啡', '目的', 'DFT 收敛了吗'].map(word), ['机器学习', '密度泛函', '吗啡', '目的', 'dft']);
  assert.equal(S.norm('自旋–轨道耦合'), S.norm('自旋轨道耦合'));
  assert.ok(find('zh', '自旋轨道耦合').every((r) => r.kind !== 'journal'), 'SOC is not the Soc. of J. Am. Chem. Soc.');
  const top = (q) => find('en', q).slice(0, 5).map((r) => r.href);
  assert.ok(top('LLM').includes('scimodels/index.html') && top('LLMs').includes('scimodels/index.html'));
});

// 一整句问话（AI 助手用，也是首页搜索一条都找不到时的退路）→ 前几条里应该有的地址
const QUESTIONS = {
  zh: [
    ['过渡态理论是什么？怎么算反应速率？', 'reaction/index.html#c-tst', 1], ['为什么 Marcus 理论会有倒置区？', 'photochem/index.html#c-marcus', 2], ['DMRG 是怎么工作的', 'tensor/index.html#c-dmrg', 1], ['激子和极化子有什么不同', 'quasiparticles/index.html#c-polarons', 3], ['激子和极化子有什么不同', 'quasiparticles/index.html#c-excitons', 4],
    ['虚频说明什么，怎么消掉？', 'clinic/index.html#c-imaginary-small', 3], ['NOE 为什么会过零点', 'nmr/index.html#demo-relax', 1], ['蛋白质设计现在能做到什么程度', 'protein-design/index.html', 1], ['LDA 和 GGA 有什么区别', 'dft/index.html#c-ladder', 1], ['怎么判断一个分子的点群？', 'group-theory/index.html#c-pointgroups', 1],
    ['分析分子静电势用什么软件，有哪些教程？', 'workbench/index.html#wfn', 1], ['我的 SCF 不收敛怎么办', 'clinic/index.html#c-scf-not-converged', 1], ['帮我选一个投稿的期刊', 'journals/index.html', 1],
    ['溶剂化自由能怎么算', 'em/index.html#c-solvation', 1], ['我只有一个 SMILES，能做什么？', 'molecule/index.html', 1], ['不用装软件能算分子吗', 'models/index.html#charged', 1], ['投稿前怎么检查参考文献是不是真的', 'paper/index.html#audit', 1],
  ],
  en: [
    ['How does DMRG work?', 'tensor/index.html#c-dmrg', 1], ['What is the difference between LDA and GGA?', 'dft/index.html#c-ladder', 1], ['Which software can I use to analyse the electrostatic potential of a molecule?', 'workbench/index.html#wfn', 1],
    ['Why is there an inverted region in Marcus theory?', 'photochem/index.html#c-marcus', 2], ['Explain umbrella sampling and WHAM', 'md/index.html#c-umbrella', 1], ['What is a phonon?', 'quasiparticles/index.html#c-phonons', 1], ['What does an imaginary frequency mean?', 'clinic/index.html#c-imaginary-small', 1], ['How is protein design done with diffusion models?', 'protein-design/index.html', 1],
    ['Can I run a calculation without installing anything?', 'qchem/index.html#lab', 3], ['plotting an IR spectrum', 'workbench/index.html#spec', 1],
  ],
};
for (const lang of ['zh', 'en']) {
  test(`a whole question finds the chapter that answers it (${lang})`, () => {
    for (const [q, href, within] of QUESTIONS[lang]) {
      const got = S.ask(index[lang], q, { lang, terms, kinds: ['section', 'tool', 'chapter', 'demo', 'method', 'table', 'handbook', 'theory'] }).map((r) => r.href);
      assert.ok(got.slice(0, within).includes(href), `“${q}” → ${href} should be in the first ${within}: ${got.join(' | ')}`);
    }
  });
}

test('small talk finds nothing, and search takes a question apart only when asked to', () => {
  for (const q of ['你好', '谢谢', '那怎么算？', 'hello', '']) assert.equal(S.ask(index.zh, q, { lang: 'zh', terms }).length, 0, q);
  assert.equal(find('zh', '激子和极化子有什么不同').length, 0);
  assert.ok(find('zh', '激子和极化子有什么不同', { loose: true }).length > 3);
  for (const q of ['隧穿', '1715']) assert.deepEqual(find('zh', q, { loose: true }).map((r) => r.href), find('zh', q).map((r) => r.href), 'nothing changes where the search already finds something');
  assert.equal(S.suggest(index.zh, 'Jablonsky', { lang: 'zh', terms, loose: true }), 'jablonski');
  assert.equal(S.prepare(data.zh), index.zh, 'the menu, the home page and the assistant share one prepared index');
});

// AI 助手“问目录”（ai/ai.js 的 retrieve）：真的跑一遍 ai.js，document 换成一个只会“载入脚本”的替身。
async function assistant({ lang = 'zh', broken = /^$/, extra = {} } = {}) {
  const loaded = [], store = { getItem: () => null, setItem() {}, removeItem() {} };
  const win = { ChemHub: { link: (p) => `https://site.test/${p}` }, ...extra };
  const document = {
    documentElement: { lang, dataset: {} }, currentScript: null, addEventListener() {}, dispatchEvent() {}, getElementById: () => null, querySelector: () => null,
    createElement: () => ({}),
    head: { append(el) {
      const path = el.src.replace('https://site.test/', '');
      loaded.push(path);
      queueMicrotask(() => { if (broken.test(path)) el.onerror(); else { new Function('window', 'module', read(path))(win, undefined); el.onload(); } });
    } },
  };
  new Function('window', 'document', 'localStorage', 'sessionStorage', 'matchMedia', 'Event', read('ai/ai.js'))(win, document, store, store, () => ({ matches: false }), class {});
  return { ai: win.ChemAI, loaded };
}

test('the assistant answers a question about a topic of the site with links to its chapters, loaded with the first such question', async () => {
  for (const [lang, q, href, source] of [['zh', '过渡态理论是什么？', 'reaction/index.html#c-tst', /^本站 · /], ['en', 'What is transition state theory?', 'reaction/index.html#c-tst', /^This site · /]]) {
    const { ai, loaded } = await assistant({ lang });
    assert.deepEqual(loaded, [], 'nothing is loaded before a question');
    const refs = await ai.retrieve(q, 12, { site: q });
    assert.deepEqual([...loaded].sort(), ['merged-data.js', `search/site-index-${lang}.js`, 'search/site-search.js', 'search-terms.js'].sort());
    const here = refs.filter((r) => r.page);
    assert.ok(here.length >= 2 && here.length <= 4, `${here.length} pages of this site`);
    assert.equal(refs.findIndex((r) => !r.page), here.length, 'they come first');
    assert.equal(refs.length - here.length, 12, 'the catalogue keeps its twelve');
    assert.equal(here[0].page, href, here.map((r) => r.page).join(' '));
    assert.equal(here[0].url, `https://site.test/${href}`);
    assert.match(here[0].sources[0], source);
    if (lang === 'en') assert.doesNotMatch(here.map((r) => r.title + r.excerpt + r.sources).join(), /[一-鿿]/);
    // [1] in the answer becomes a link to that chapter; an address that is not one of ours becomes none
    assert.match(ai.markdown('See [1].', refs), new RegExp(`href="https://site\\.test/${href.replace(/[\\^$.*+?()[\]{}|/#]/g, '\\$&')}" target="_blank"`));
    assert.match(ai.markdown('[1]', [{ title: 'x', page: 'javascript:alert(1)' }]), /href="#"/);
    await ai.retrieve(q, 12, { site: q });
    assert.equal(loaded.length, 4, 'and only once');
  }
});

test('the assistant works as before without the index, without a site question, and in the single-file edition; the desktop app opens chapters in its own window', async () => {
  const q = '过渡态理论是什么？', pages = (l) => l.filter((r) => r.page).length;
  const a = await assistant({ broken: /site-index/ });
  const refs = await a.ai.retrieve(q, 12, { site: q });
  assert.deepEqual([refs.length, pages(refs)], [12, 0], 'no index: the catalogue alone');
  await a.ai.retrieve(q, 12, { site: q });
  assert.equal(a.loaded.filter((p) => /site-index/.test(p)).length, 2, 'and it is tried again with the next question');
  const b = await assistant();
  assert.deepEqual([pages(await b.ai.retrieve(q, 5)), b.loaded.some((p) => p.startsWith('search/'))], [0, false], 'the study desk asks for catalogue entries only');
  const c = await assistant({ extra: { __CHEM_LINK__: (p) => p } });
  assert.equal(pages(await c.ai.retrieve(q, 12, { site: q })), 0);
  const d = await assistant({ extra: { __MOLASTRIA_DESKTOP__: true, ChemHub: { link: (p) => `https://site.test/${p}` } } });
  const inApp = await d.ai.retrieve(q, 12, { site: q });
  assert.match(inApp[0].url, /^https:\/\/molastria\.com\/reaction\//, 'the model reads the public address');
  assert.doesNotMatch(d.ai.markdown('[1]', inApp), /target=/);
  assert.match(d.ai.markdown('[9]', inApp), /target="_blank"/, 'outside links still leave the app');
});

test('synonyms work across languages, and spelling variants count as one word', () => {
  const top = (l, q) => find(l, q).slice(0, 4).map((r) => r.href);
  assert.ok(top('zh', 'tunnelling').some((h) => top('zh', '隧穿').includes(h)));
  assert.deepEqual(top('en', 'optimisation'), top('en', 'optimization'));
  assert.equal(S.norm('Møller–Plesset'), 'moller-plesset');
});

test('a peak position finds the reference table with candidate groups', () => {
  const one = (l, q) => find(l, q)[0];
  assert.equal(one('zh', '1715').href, 'spectra/index.html#t-ir-groups');
  assert.match(one('zh', '1715 cm⁻¹').sum, /酮 1705–1725.*羧酸/);
  assert.match(one('en', '7.26 ppm').sum, /Residual CDCl₃ 7\.26.*Aromatic/);
  assert.equal(find('zh', '2024').filter((r) => r.kind === 'table').length, 0, 'no group absorbs there, so no made-up answer');
});

test('a misspelt word gets a suggestion that finds something', () => {
  assert.equal(S.suggest(index.zh, 'Jablonsky', { lang: 'zh', terms }), 'jablonski');
  assert.equal(S.suggest(index.en, 'cataylst', { lang: 'en', terms }), 'catalyst');
  assert.equal(S.suggest(index.en, 'qqqqqqqq', { lang: 'en', terms }), '');
  assert.equal(S.suggest(index.zh, '倒置区', { lang: 'zh', terms }), '');
});

test('results are capped per page, empty queries return nothing, and odd input is safe', () => {
  assert.equal(find('zh', '').length, 0);
  assert.equal(find('zh', '   ').length, 0);
  for (const q of ['(', '[a-z', '\\', '*', '"', '<b>', '?', '的', 'a', '怎么办', '\u0000', 'x'.repeat(500)]) assert.doesNotThrow(() => find('zh', q), q);
  const r = find('zh', '声子', { limit: 6, perSection: 2 });
  assert.equal(r.length, 6);
  const per = {};
  for (const x of r) { const k = `${x.path}|${x.kind === 'demo'}`; per[k] = (per[k] || 0) + 1; }
  assert.ok(Object.values(per).every((n) => n <= 2), JSON.stringify(per));
  assert.ok(r.total > 6);
  assert.ok(find('zh', '隧穿', { kinds: ['demo'] }).every((x) => x.kind === 'demo'));
});

test('helpers: clip breaks at punctuation and plain drops formulas', () => {
  assert.equal(clip('短句。', 20), '短句。');
  assert.match(clip('这是一段比较长的话，后面还有很多内容，需要截断才能放得下。', 30), /…$/);
  assert.equal(plain('能量 <math><mi>E</mi></math> 与 <b>力</b> [@ref1] &amp; $x$'), '能量 与 力 &');
});

test('out.top exposes the pre-filter top hit across section, table, chapter, and zero-hit queries', () => {
  const nonSection = Object.keys(S.KIND).filter((k) => k !== 'section');
  const cases = [
    ['en', 'DFT', nonSection],
    ['zh', 'DFT', nonSection],
    ['en', 'LDA', nonSection],
    ['en', 'HF', nonSection],
    ['zh', '1715', nonSection],
    ['en', '7.26 ppm', ['chapter']],
    ['en', 'tunnelling', nonSection],
    ['zh', '倒置区', nonSection],
    ['en', 'qqqqqqqq', nonSection],
  ];
  for (const [lang, q, kinds] of cases) {
    const unfiltered = find(lang, q, { limit: 1 });
    const filtered = find(lang, q, { kinds, limit: 8 });
    const expected = unfiltered[0] ? { hit: unfiltered[0].hit, score: unfiltered[0].score } : null;
    assert.deepEqual(filtered.top, expected, `[${lang}] "${q}" (kinds=${kinds.join(',')})`);
  }
  assert.equal(find('en', '').top, null);
});

test('the home page block loads only files that exist', () => {
  const src = read('search/site-results.js').replace("${en ? 'en' : 'zh'}", 'zh');
  const paths = [...src.matchAll(/\badd\(['`]([^'`]+)['`]\)/g)].map((m) => m[1]);
  assert.deepEqual(paths.sort(), ['extract/extract-core.js', 'molecule/common-names.js', 'molecule/molecule-core.js', 'search/site-index-zh.js', 'search/site-search.js', 'spectra/sp-peaks.js', 'websearch/web-core.js']);
  for (const p of [...paths, 'search/site-results.css', 'molecule/index.html', 'workbench/index.html']) assert.ok(existsSync(root + p), p);
});
