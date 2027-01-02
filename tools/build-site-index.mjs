// 全站内容索引：把各栏目的章节、演示、新闻、分析方法、模型和工具整理成一份按需载入的索引，
// 顶栏的搜索（Ctrl / ⌘ + K）和首页搜索靠它直达某一章、某一个演示，而不只是栏目的首页。
//
//   node tools/build-site-index.mjs           写 public/search/site-index-zh.js 和 site-index-en.js
//   node tools/build-site-index.mjs --check   只比对，不写；有出入就以非零状态退出（tools/site-search-test.mjs 用）
//   node tools/build-site-index.mjs --stats   顺便打印条数和大小
//
// 只读仓库里的数据文件，不联网，不带生成时间：同样的源码得到同样的文件。改了任何栏目的内容后重跑；发布时 CI 也会跑。
// 文件格式（按语言各一份，标题两种语言都带，简介和关键词只带本语言）：
//   { v, kinds: [代号…], sections: [[栏目代号, 页面地址, 中文名, 英文名]…],
//     items: [[种类, 栏目, 锚点, 中文标题, 英文标题, 简介, 关键词]…], names: '词 条目号 条目号|…' }
// 关键词前面带 = 的是别名：整句对上时和标题对上一样算（“红外光谱”就是“红外吸收光谱”）。
// names 是正文里出现的人名、方法名和缩写（Karplus、NOE、DMRG 这类拉丁字母的词）到条目的倒排表，条目号是升序差分、三十六进制。
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { TOOL_ENTRIES } from './site-index/tools.mjs';

const PEAKS = createRequire(import.meta.url)('../public/spectra/sp-peaks.js');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(ROOT, 'public');
const OUT = join(PUBLIC, 'search');

// 种类的顺序就是文件里的编号，也是同分时的先后。加新种类只能往后加。
export const KINDS = ['tool', 'chapter', 'demo', 'news', 'method', 'theory', 'game', 'language', 'model', 'llm', 'handbook', 'journal', 'video', 'company', 'lab', 'section', 'term', 'table'];

/** 载入浏览器用的数据文件（window.X = …），不需要 DOM。 */
export function load(...files) {
  const window = {};
  for (const f of files) new Function('window', readFileSync(join(PUBLIC, f), 'utf8'))(window);
  return window;
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", ndash: '–', mdash: '—', middot: '·' };
const decode = (s) => s.replace(/&(#?\w+);/g, (m, k) => ENT[k] ?? m);
/** 去掉公式、标签、文献标记和行内 LaTeX，只留能读的文字。 */
export const plain = (v) => decode(String(v ?? '')
  .replace(/<math[\s\S]*?<\/math>/g, ' ')
  .replace(/<(style|script|svg)[\s\S]*?<\/\1>/g, ' ')
  .replace(/<[^>]+>/g, ' ')
  .replace(/\[@[^\]]*\]/g, ' ')
  .replace(/\$[^$]*\$/g, ' '))
  .replace(/\s+/g, ' ').trim();

/** 中英成对的写法有两种：{ zh, en } 和 ['中文', 'English']。 */
const pick = (v, i) => (v == null ? '' : Array.isArray(v) ? v[i] ?? v[0] : typeof v === 'object' ? (i ? v.en : v.zh) ?? '' : v);
const zh = (v) => plain(pick(v, 0));
const en = (v) => plain(pick(v, 1));

/** 截到大约 n 个显示宽度（汉字算 2），在标点或空格处断开。 */
export function clip(text, n) {
  let w = 0, cut = 0;
  for (let i = 0; i < text.length; i++) {
    w += /[⺀-鿿\uf900-\ufaff︰-﹏＀-｠]/.test(text[i]) ? 2 : 1;
    if (w > n) {
      const head = text.slice(0, i);
      const stop = Math.max(head.lastIndexOf('。'), head.lastIndexOf('；'), head.lastIndexOf('，'), head.lastIndexOf('. '), head.lastIndexOf(', '), head.lastIndexOf('; '));
      const at = stop > head.length * 0.6 ? stop : Math.max(cut, Math.floor(head.length * 0.9));
      return `${head.slice(0, at).replace(/[，；、,;:\s]+$/, '')}…`;
    }
    if (/\s/.test(text[i])) cut = i;
  }
  return text;
}

/** 走遍一个值里的全部文字。 */
function strings(v, out = []) {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, out);
  return out;
}

/** 正文里加粗的短语：作者自己标出来的关键概念。 */
const bolds = (raw) => [...String(raw).matchAll(/<b>([\s\S]*?)<\/b>/g)].map((m) => plain(m[1])).concat([...String(raw).matchAll(/\*\*([^*]+)\*\*/g)].map((m) => plain(m[1])));

const uniq = (list) => [...new Set(list.map((s) => s.trim()).filter(Boolean))];

// ── 栏目和条目 ──────────────────────────────────────────────────────────
const sections = [], secAt = new Map(), units = [];
let peaks = []; // 红外和核磁速查表的数字范围：搜 1715 或 7.26 时给候选
function section(id, path, z, e) {
  const key = path;
  if (!secAt.has(key)) { secAt.set(key, sections.length); sections.push([id, path, z, e]); }
  return secAt.get(key);
}
/** 一条：kind 种类，sec 栏目编号，hash 锚点（不带 #），title / sum / words 都是 [中文, 英文]，body 是给倒排表用的正文 [中文, 英文]。 */
function add(kind, sec, hash, title, sum = ['', ''], words = [[], []], body = ['', ''], demos = 0) {
  const t = [title[0], title[1]].map((s) => plain(s));
  // 英文标题里附带的中文名（“Sage-S2.1-Flash（书生 S2.1 Flash）”“ByteDance Seed · 字节跳动”）去掉；视频标题照平台原文
  if (kind !== 'video') t[1] = t[1].replace(/\s*[（(][^（）()]*[一-鿿][^（）()]*[）)]/g, '').split(' · ').filter((x, _, all) => !/[一-鿿]/.test(x) || all.every((y) => /[一-鿿]/.test(y))).join(' · ').trim();
  if (!t[0] || !t[1]) throw new Error(`site index: ${sections[sec][1]}#${hash} has no ${t[0] ? 'English' : 'Chinese'} title`);
  units.push({ kind, sec, hash, title: t, sum: sum.map((s) => plain(s)), words: words.map((l) => uniq(l.map((s) => plain(s)))), body, demos });
}

/** 登记演示要的工具箱：L(中, 英) 原样返回两种语言，其余都是空函数。 */
const demoKit = new Proxy({}, { get: (_, k) => (k === 'L' ? (a, b) => [a, b] : k === 'M' ? demoKit : () => '') });
const demoTitle = (d) => (Array.isArray(d.title) ? d.title : [pick(d.title, 0), pick(d.title, 1)]);

// ── 1. 同一套阅读器的十八个栏目：<前缀>-zh.js、-en.js、-models.js、-demos.js，地址 #c-<章> 和 #demo-<演示>
const BOOKS = [
  ['macro', 'macro', 'macro', '热、统计与流体', 'Heat, Statistics & Flow'],
  ['optics', 'optics', 'optics', '光学', 'Optics'],
  ['quasiparticles', 'quasi', 'quasi', '准粒子', 'Quasiparticles'],
  ['quasiparticles/phonons', 'phonon', 'quasi', '声子馆', 'Phonon Hall'],
  ['group-theory', 'gt', 'group', '群论', 'Group Theory'],
  ['dft', 'dft', 'dft', '密度泛函理论', 'Density Functional Theory'],
  ['reaction', 'rx', 'reaction', '反应动力学', 'Reaction Kinetics'],
  ['em', 'em', 'em', '电磁学与介电', 'Electromagnetism & Dielectrics'],
  ['tensor', 'tn', 'tensor', '张量网络与强关联', 'Tensor Networks'],
  ['photochem', 'pc', 'photochem', '光化学与激发态', 'Photochemistry & Excited States'],
  ['md', 'md', 'md', '分子动力学与自由能', 'Molecular Dynamics & Free Energy'],
  ['catalysts', 'cat', 'catalyst', '人工催化剂', 'Artificial Catalysts'],
  ['nequip', 'nequip', 'nequip', 'NequIP 等变势', 'NequIP'],
  ['chem-ml', 'cml', 'chemml', '化学机器学习', 'Chemistry ML'],
  ['world-models', 'wm', 'world', '世界模型', 'World Models'],
  ['protein-design', 'pd', 'protein', 'AI 蛋白质设计', 'AI Protein Design'],
  ['neural-wavefunctions', 'nwf', 'nwf', '神经网络波函数', 'Neural-Network Wavefunctions'],
  ['chirality', 'chi', 'chiral', '手性与不对称催化', 'Chirality & Asymmetric Catalysis'],
];
function books() {
  for (const [dir, pre, id, z, e] of BOOKS) {
    const one = (lang) => Object.values(load(`${dir}/${pre}-${lang}.js`))[0];
    const Z = one('zh'), E = one('en');
    const w = load(`${dir}/${pre}-demos.js`), DEMOS = {};
    // 演示文件在登记时才用到 window 里的模型；这里只取标题，给它一个什么都答应的替身。
    const reg = Object.values(w).find((v) => typeof v === 'function');
    runDemos(`${dir}/${pre}-demos.js`, reg, DEMOS);
    const sec = section(id, `${dir}/index.html`, z, e);
    const byId = new Map(E.index.chapters.map((c) => [c.id, c]));
    for (const c of Z.index.chapters) {
      const ce = byId.get(c.id), bz = Z.chapters[c.id], be = E.chapters[c.id];
      const words = (b) => [...(b.body || []).filter((x) => x.h).map((x) => x.h), ...(b.points || []).map((p) => p.h), ...strings(b.body).flatMap(bolds)];
      add('chapter', sec, `c-${c.id}`, [c.title, ce.title], [c.summary, ce.summary], [words(bz), words(be)], [strings([c.summary, bz.body, bz.points, bz.example]).join(' '), strings([ce.summary, be.body, be.points, be.example]).join(' ')], (c.demos || []).length);
      for (const d of c.demos || []) if (DEMOS[d]) add('demo', sec, `demo-${d}`, demoTitle(DEMOS[d]), DEMOS[d].intro ? [pick(DEMOS[d].intro, 0), pick(DEMOS[d].intro, 1)] : undefined);
    }
  }
}
function runDemos(file, reg, into) {
  // 登记函数里会先从 window 读模型常数；用一个深层替身代替，算出来的数不会用到。
  const src = readFileSync(join(PUBLIC, file), 'utf8');
  const stub = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 1 : k === Symbol.iterator ? [][Symbol.iterator].bind([]) : k === 'length' ? 0 : stub), apply: () => stub, construct: () => stub });
  const window = new Proxy({}, { get: (t, k) => (k in t ? t[k] : stub), has: () => true, set: (t, k, v) => { t[k] = v; return true; } });
  new Function('window', src)(window);
  const fn = Object.entries(window).map(([, v]) => v).find((v) => typeof v === 'function' && v !== stub) || reg;
  fn(demoKit, into);
}

// ── 2. 化学学科馆：#c-<章>，演示同上
function chemistry() {
  const { MOLASTRIA_CHEM_SUBJECTS: S } = load('chemistry/chem-subjects.js');
  for (const [id, , , z, e] of S.subjects) {
    if ((S.soon || []).includes(id)) continue;
    const H = load(`chemistry/${id}/data.js`).MOLASTRIA_CHEM;
    const w = load(`chemistry/${id}/demos.js`), DEMOS = {};
    for (const reg of w.MOLASTRIA_CHEM_DEMOS || []) reg(demoKit, DEMOS);
    const sec = section('chemistry', `chemistry/${id}/index.html`, z, e);
    for (const c of H.chapters) {
      const words = (i) => [...(c.points || []).map((p) => pick(p[0], i)), ...strings((c.body || []).map((b) => pick(b, i))).flatMap(bolds)];
      const body = (i) => strings([pick(c.summary, i), (c.body || []).map((b) => (Array.isArray(b) ? b[i] : pick(b, i))), (c.points || []).map((p) => p.map((q) => pick(q, i)))]).join(' ');
      add('chapter', sec, `c-${c.id}`, [pick(c.title, 0), pick(c.title, 1)], [pick(c.summary, 0), pick(c.summary, 1)], [words(0), words(1)], [body(0), body(1)]);
    }
    for (const [d, def] of Object.entries(DEMOS)) add('demo', sec, `demo-${d}`, demoTitle(def), def.intro ? [pick(def.intro, 0), pick(def.intro, 1)] : undefined);
  }
}

/** 演示写在页面 HTML 里的栏目：从 index.html 读 <h3 id="…-h">，英文在 i18n/en.json。 */
const dict = JSON.parse(readFileSync(join(ROOT, 'i18n/en.json'), 'utf8'));
function htmlDemos(sec, page, demos) {
  const html = readFileSync(join(PUBLIC, page), 'utf8');
  for (const m of html.matchAll(/<article[^>]*class="fs-demo[^"]*"[^>]*id="(demo-[\w-]+)"[^>]*>([\s\S]*?)<\/article>/g)) {
    const h = m[2].match(/<h3[^>]*>([\s\S]*?)<\/h3>/);
    if (!h) continue;
    const z = plain(h[1]), own = h[1].match(/data-en="([^"]+)"/)?.[1] || h[0].match(/data-en="([^"]+)"/)?.[1];
    const e = own ? plain(own) : dict[z];
    const def = demos?.[m[1].slice(5)];
    if (e) add('demo', sec, m[1], [z, e], def?.intro ? [zh(def.intro), en(def.intro)] : undefined);
  }
}

// 大家搜的词和章名不一样的几章（= 开头的是别名，整句对上时当标题算）
const CHAPTER_SAY = {
  'nmr/index.html#s-basics': [['=耦合常数', '=J 耦合', '=自旋耦合', '=裂分', '=化学位移', '=核磁基础', '=氢谱怎么看'], ['=coupling constant', '=J coupling', '=spin–spin coupling', '=splitting', '=chemical shift', '=multiplicity', '=NMR basics']],
};

// ── 3. 手写数据的栏目
function handWritten() {
  const body = (o) => [strings(mapLang(o, 0)).join(' '), strings(mapLang(o, 1)).join(' ')];
  let sec;

  const qp = load('quantum/physics/qp-data.js').MOLASTRIA_QP;
  sec = section('quantum', 'quantum/physics/index.html', '量子物理', 'Quantum Physics');
  for (const c of qp.chapters) add('chapter', sec, `c-${c.id}`, [c.name.zh, c.name.en], [c.tagline.zh, c.tagline.en], [(c.outline || []).map((o) => pick(o[0], 0)), (c.outline || []).map((o) => pick(o[0], 1))], body({ e: c.explain, o: c.outline, i: c.inChem, p: c.pitfalls }));

  for (const [file, key, page, z, e] of [
    ['quantum/computing/qc-data.js', 'MOLASTRIA_QC', 'quantum/computing/index.html', '量子计算机', 'Quantum Computers'],
    ['quantum/biology/qb-data.js', 'MOLASTRIA_QB', 'quantum/biology/index.html', '量子生物学', 'Quantum Biology'],
    ['nmr/nmr-data.js', 'MOLASTRIA_NMR', 'nmr/index.html', '核磁共振', 'NMR'],
    ['fundamental-science/fs-data.js', 'MOLASTRIA_FS', 'fundamental-science/index.html', '进一步基础科学发现', 'Fundamental Science'],
  ]) {
    const D = load(file)[key];
    sec = section(page.startsWith('quantum') ? 'quantum' : page.startsWith('nmr') ? 'nmr' : 'fundamental', page, z, e);
    for (const s of D.sections) {
      const heads = (i) => (s.topics || []).map((t) => pick(Array.isArray(t) ? t[1] : t.title ?? t.name, i));
      const say = CHAPTER_SAY[`${page}#s-${s.id}`] || [[], []];
      add('chapter', sec, `s-${s.id}`, [s.title.zh, s.title.en], [pick(s.intro, 0), pick(s.intro, 1)], [[...say[0], ...heads(0)], [...say[1], ...heads(1)]], body({ i: s.intro, t: s.topics, q: s.questions }));
    }
    htmlDemos(sec, page, D.demos);
  }

  const qa = load('quantum/algorithms/qa-data.js').MOLASTRIA_QA;
  sec = section('quantum', 'quantum/algorithms/index.html', '量子算法', 'Quantum Algorithms');
  for (const a of qa.algos) add('chapter', sec, `a-${a.id}`, [a.name.zh, a.name.en], [a.tagline.zh, a.tagline.en], [[], []], body({ ...a, demo: 0, id: 0 }));

  const fm = load('fundamental-science/math/fm-data.js').MOLASTRIA_FM;
  sec = section('fundamental', 'fundamental-science/math/index.html', '数学基础与探索', 'Mathematical Foundations');
  for (const s of fm.subjects) add('chapter', sec, `m-${s.id}`, [s.name.zh, s.name.en], [s.tagline.zh, s.tagline.en], [(s.outline || []).map((o) => pick(Array.isArray(o) ? o[0] : o, 0)), (s.outline || []).map((o) => pick(Array.isArray(o) ? o[0] : o, 1))], body({ e: s.explain, o: s.outline }));

  const aim = load('ai-math/aim-data.js', 'ai-math/aim-topics.js').MOLASTRIA_AIM;
  sec = section('aimath', 'ai-math/index.html', '前沿 AI 数学', 'Frontier AI Maths');
  for (const t of aim.topics) add('chapter', sec, `t-${t.id}`, [t.title.zh, t.title.en], [t.lead.zh, t.lead.en], [[], []], body({ l: t.lead, s: t.secs, k: t.take }));
  for (const t of aim.appendices) add('chapter', sec, `a-${t.id}`, [t.title.zh, t.title.en], [t.lead?.zh || '', t.lead?.en || '']);

  const news = load('news/news-data.js').MOLASTRIA_NEWS;
  sec = section('news', 'news/index.html', '化学与材料新闻', 'Chemistry News');
  // 标题里没有、大家却会这样搜的几条
  const NEWS_SAY = {
    'nobel-handedness': [['诺贝尔奖', '诺奖', '诺贝尔化学奖', '2026 诺贝尔奖'], ['Nobel Prize', 'Nobel Prize in Chemistry', '2026 Nobel Prize']],
    'lasch-superconductor': [['室温超导', '近室温超导', '超导氢化物'], ['room-temperature superconductor', 'room temperature superconductivity', 'hydride superconductor']],
    'water-potentials': [['水的密度', '水的机器学习势'], ['water density', 'density of water']],
    'femoco-variational-record': [['FeMoco 新纪录', 'FeMoco 变分能量'], ['FeMoco record', 'FeMoco variational energy']],
    'charge-spin-size-errors': [['带电体系的机器学习势', '机器学习势 电荷'], ['ML potentials for charged systems', 'charged systems machine-learned potential']],
    'adsorption-functional-benchmark': [['吸附用什么泛函', '表面吸附选泛函'], ['best functional for adsorption', 'which functional for adsorption']],
    'methane-polariton-null': [['腔化学', '振动强耦合', '极化激元化学'], ['cavity chemistry', 'vibrational strong coupling', 'polaritonic chemistry']],
    'learned-density-crystallography': [['氢原子定位', '晶体里氢的位置'], ['hydrogen positions in crystals', 'quantum crystallography', 'Hirshfeld atom refinement']],
    'corrected-claims-2026': [['撤稿', '论文更正', '撤回的论文'], ['retraction', 'retracted papers', 'corrected papers']],
  };
  for (const n of news.items) add('news', sec, `n-${n.id}`, [n.title.zh, n.title.en], [zh(n.dek), en(n.dek)], (NEWS_SAY[n.id] || [[], []]).map((l) => l.map((x) => `=${x}`)), body({ p: n.plain, s: n.steps, w: n.why }));
  for (const n of news.briefs) add('news', sec, `b-${n.id}`, [n.title.zh, n.title.en], [zh(n.text?.[0]), en(n.text?.[0])], [[], []], body(n.text));

  const sp = load('spectra/sp-index.js').MOLASTRIA_SPECTRA_INDEX;
  sec = section('spectra', 'spectra/index.html', '谱图馆', 'Spectra Hall');
  // 大家平时的叫法和正式名称不一样的几种。
  const SAY = { ir: [['红外光谱', '红外谱', '红外', 'IR'], ['IR', 'IR spectrum', 'IR spectroscopy', 'infrared spectrum', 'FT-IR']], raman: [['拉曼谱', '拉曼'], ['Raman spectrum']], uvvis: [['紫外光谱', '紫外谱', '吸收光谱'], ['UV-vis spectrum', 'absorption spectrum']], pxrd: [['粉末衍射', 'XRD'], ['XRD', 'powder diffraction']], scxrd: [['单晶衍射', '单晶'], ['single-crystal diffraction', 'crystal structure']], gcms: [['气质', '气质联用'], ['GC-MS']], lcms: [['液质', '液质联用'], ['LC-MS']], hplc: [['液相', '高效液相'], ['HPLC']], nmr: [['氢谱', '碳谱', '核磁', '核磁共振谱', '核磁氢谱', '核磁碳谱'], ['NMR spectrum', 'proton NMR', '1H NMR', '13C NMR', 'carbon NMR']],
    xps: [['XPS 谱'], ['XPS spectrum']], tga: [['热重'], ['thermogravimetry']], bet: [['比表面积', 'BET'], ['BET surface area']], cv: [['循环伏安'], ['CV curve']], fluor: [['荧光光谱', '荧光'], ['fluorescence spectrum']], ei: [['质谱', '质谱图'], ['mass spectrum']] };
  for (const id of Object.keys(SAY)) if (!sp.some((m) => m.id === id)) delete SAY[id];
  for (const m of sp) add('method', sec, `m-${m.id}`, [m.name.zh + (m.abbr && !m.name.zh.includes(m.abbr) ? `（${m.abbr}）` : ''), m.name.en + (m.abbr && !m.name.en.includes(m.abbr) ? ` (${m.abbr})` : '')], [m.one.zh, m.one.en], [[...(SAY[m.id]?.[0] || []).map((x) => `=${x}`), ...(m.tells || '').split(' ').filter((t) => /[一-鿿]/.test(t))], [...(SAY[m.id]?.[1] || []).map((x) => `=${x}`), ...(m.tells || '').split(' ').filter((t) => !/[一-鿿]/.test(t))]]);

  // 速查表：#t-<表>
  const TABLES = load('spectra/sp-atlas.js').MOLASTRIA_SPECTRA_ATLAS.TABLES;
  const TSAY = { 'ir-groups': [['=红外特征峰', '=官能团红外', '=峰归属', '=红外峰归属', '基团频率'], ['=IR table', '=IR correlation table', '=peak assignment', '=functional group frequencies']], 'nmr-shifts': [['=化学位移表', '=氢谱化学位移', '=碳谱化学位移', '=核磁峰归属', '化学位移'], ['=chemical shift table', '=NMR peak assignment', 'chemical shift']],
    'nmr-solvents': [['=溶剂峰', '=残留溶剂峰', '=氘代溶剂', '水峰', 'CDCl3', 'DMSO'], ['=solvent residual peaks', '=residual solvent signals', '=NMR solvent peaks', 'CDCl3', 'DMSO-d6']], 'ms-losses': [['=质谱中性丢失'], ['=neutral loss table']], 'ref-electrodes': [['=参比电极换算', 'SCE', 'Ag/AgCl', 'Fc+/Fc'], ['=reference electrode conversion', 'SCE', 'Ag/AgCl']], 'xps-be': [['=XPS 结合能表'], ['=XPS binding energy table']], 'ms-isotopes': [['=同位素丰度表'], ['=isotope abundance table']] };
  for (const t of TABLES) add('table', sec, `t-${t.id}`, [t.title.zh, t.title.en], [t.note?.zh || '', t.note?.en || ''], TSAY[t.id] || [[], []]);
  peaks = PEAKS.compile(TABLES);

  const pr = load('physics-realms/pr-data.js').MOLASTRIA_REALMS;
  sec = section('realms', 'physics-realms/index.html', '物理疆界图', 'Realms of Physics');
  for (const t of pr.theories) add('theory', sec, `n-${t.id}`, [t.name.zh, t.name.en], [zh(t.gist), en(t.gist)]);
  for (const t of pr.problems) add('theory', sec, `n-${t.id}`, [t.name.zh, t.name.en], [zh(t.desc), en(t.desc)]);

  const pl = load('programming/pl-data.js').MOLASTRIA_PL;
  sec = section('programming', 'programming/index.html', '编程语言', 'Programming');
  for (const l of pl.langs) add('language', sec, `lang-${l.id}`, [zh(l.name), en(l.name)], [zh(l.role), en(l.role)]);

  const me = JSON.parse(JSON.stringify(gamesOf()));
  sec = section('qchem', 'qchem/index.html', '游乐场', 'Playground');
  for (const [id, z, e] of me) add('game', sec, `play-${id}`, [z, e]);

  const om = load('open-models/om-data.js').MOLASTRIA_OM;
  for (const o of om.orgs) {
    // Meta 的展馆就是 meta/ 页（path 写的是 ../meta/index.html），其余在 open-models/<id>/。
    sec = section('openmodels', o.path ? o.path.replace(/^\.\.\//, '') : `open-models/${o.id}/index.html`, zh(o.name), en(o.name));
    for (const it of o.items) add('model', sec, '', [zh(it.name), en(it.name)], [zh(it.desc), en(it.desc)]);
  }

  const sm = load('scimodels/scimodels-data.js').MOLASTRIA_SCIMODELS;
  sec = section('scimodels', 'scimodels/index.html', '科学大模型', 'Science LLMs');
  for (const m of sm.models) add('llm', sec, `m-${m.slug}`, [zh(m.name), typeof m.name === 'string' && dict[m.name] || en(m.name).replace(/\s*系列$/, ' series')], [zh(m.what), en(m.what)]);

  const jn = load('journals/journals-data.js').MOLASTRIA_JOURNALS;
  sec = section('journals', 'journals/index.html', '期刊发表', 'Journals');
  for (const j of jn.journals) add('journal', sec, `j-${j.id}`, [j.zh ? `${j.name}（${plain(j.zh)}）` : j.name, j.name], undefined, [uniq([j.short, j.abbr].filter(Boolean)), uniq([j.short, j.abbr].filter(Boolean))]);

  const vd = load('videos/videos-data.js').MOLASTRIA_VIDEOS;
  sec = section('videos', 'videos/index.html', '教学视频', 'Videos');
  for (const v of vd.items) add('video', sec, `v-${v.id}`, [v.title, v.title], [zh(v.note), en(v.note)], [[v.channel], [v.channel]]);

  const ind = load('industry/ind-data.js');
  sec = section('industry', 'industry/index.html', 'AI 化学企业图谱', 'AI Chemistry Companies');
  for (const c of Object.values(ind)[0].companies) add('company', sec, `co-${c.id}`, [zh(c.name), en(c.name)], [zh(c.what), en(c.what)]);

  const to = Object.values(load('toronto/to-data.js'))[0];
  sec = section('toronto', 'toronto/index.html', '多伦多大学 · AI 化学', 'U of T · AI Chemistry');
  for (const o of to.orgs || []) add('lab', sec, `o-${o.id}`, [zh(o.name), en(o.name)], [zh(o.line), en(o.line)]);

  const labWhoEn = (s) => String(s || '')
    .replace(/\bCompany team\b/gi, '')
    .replace(/\((?:founders|\d+\s+authors?[^)]*)\)/gi, '')
    .replace(/\band\s+(?:colleagues|co-authors(?:\s+of\s+the\s+paper)?)\b/gi, '')
    .replace(/\bas\s+a\s+co-author\b|\bamong\s+the\s+partners\b/gi, '')
    .replace(/\bwith\s+partners\s+in\b/gi, ',')
    .split(/[,;()]|\b(?:and|with)\b/i)
    .map((x) => x.trim().replace(/^the\s+/i, ''))
    .filter(Boolean);
  const al = load('ai-labs/al-data.js').MOLASTRIA_AILABS;
  sec = section('ailabs', 'ai-labs/index.html', '世界 AI 材料实验室', 'AI Materials Labs');
  for (const l of al.labs) add('lab', sec, `l-${l.id}`, l.name, l.line, [[l.abbr, l.place[0], ...l.who[0].split(/[、，]|等/)].filter(Boolean), [l.abbr, l.place[1], ...labWhoEn(l.who[1])].filter(Boolean)]);
}
/** 只取一种语言的那一半，结构不变。 */
function mapLang(v, i) {
  if (v == null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => mapLang(x, i));
  if ('zh' in v && 'en' in v) return i ? v.en : v.zh;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapLang(x, i)]));
}
function gamesOf() {
  const module = { exports: {} };
  new Function('module', 'window', readFileSync(join(PUBLIC, 'me/me-core.js'), 'utf8'))(module, {});
  return module.exports.GAMES;
}

// ── 4. 讲解手册：manual/index.html#<章>（#guide/<章> 是数据库页的旧地址，手册自己不认）
function handbook() {
  const Z = load('atlas/guides-zh.js').CHEMDB_CONTENT.guides, E = load('atlas/guides-en.js').CHEMDB_GUIDES_EN;
  const sec = section('manual', 'manual/index.html', '讲解手册', 'Handbook');
  Z.forEach((g, i) => {
    const e = Array.isArray(E.guides) ? E.guides[i] : E.guides[g.id];
    const heads = (html) => [...html.matchAll(/<h[234][^>]*>([\s\S]*?)<\/h[234]>/g)].map((m) => plain(m[1]));
    const first = (html) => plain(html.match(/<(?:p|div)[^>]*class="(?:deck|lead|lede)[^"]*"[^>]*>([\s\S]*?)<\/(?:p|div)>/)?.[1] || html.match(/<p[^>]*>([\s\S]*?)<\/p>/)?.[1] || '');
    add('handbook', sec, g.id, [g.title, e.title], [first(g.html), first(e.html)], [heads(g.html), heads(e.html)], [plain(g.html), plain(e.html)]);
  });
}

// ── 5. 栏目本身：顶栏的 GROUPS（shared-nav.js 里的那份），搜“密度泛函理论”先看到整个栏目
// 栏目平时的叫法：整句对上时，栏目自己排第一
const SECTION_SAY = {
  chiral: [['手性', '不对称催化'], ['chirality', 'asymmetric catalysis']], nwf: [['量子蒙特卡洛', '变分蒙特卡洛'], ['quantum Monte Carlo', 'neural network wavefunction', 'neural wavefunctions']],
  em: [['电磁学'], ['electromagnetism', 'dielectrics']], photochem: [['光化学', '激发态'], ['photochemistry', 'excited states']], md: [['分子动力学'], ['molecular dynamics']],
  chemml: [['机器学习'], ['machine learning']], tensor: [['张量网络'], ['tensor network']], macro: [['统计力学', '热力学'], ['statistical mechanics', 'thermodynamics']], reaction: [['化学动力学'], ['chemical kinetics']],
};

function navSections() {
  const src = readFileSync(join(PUBLIC, 'shared-nav.js'), 'utf8');
  const from = src.indexOf('const GROUPS = ['), to = src.indexOf('\n  ];', from);
  if (from < 0 || to < 0) throw new Error('site index: GROUPS not found in shared-nav.js');
  const GROUPS = new Function(`return ${src.slice(from + 'const GROUPS = '.length, to + 4)}`)();
  for (const g of GROUPS) {
    const sec = section(`g-${g.id}`, `#${g.id}`, g.zh, g.en);
    for (const [id, path, z, e, dz, de, , subs] of g.items) {
      if (id === 'search') continue;
      const say = SECTION_SAY[id] || [[], []];
      add('section', sec, path, [z, e], [dz, de], [0, 1].map((i) => [id, ...say[i].map((x) => `=${x}`)]));
      for (const [sz, se, sp] of subs || []) if (!/#|open-models|^meta/.test(sp)) add('section', sec, sp, [sz, se], [`${z} · 子栏目`, `Part of ${e}`]);
    }
  }
}

// ── 6. 工具：手写的入口清单，用“想做的事”当标题
function tools() {
  for (const t of TOOL_ENTRIES) {
    const sec = section(t.id, t.path, t.section[0], t.section[1]);
    add('tool', sec, t.hash || '', t.title, t.sum, t.words.map((l) => l.map((w) => (w[0] === '~' ? w.slice(1) : w[0] === '=' || /^[一-鿿]{1,2}$/.test(w) || /^[\w-]+$/.test(w) ? w : `=${w}`)))); // 两个字的泛称（“泛函”“频率”）和单个英文词不算别名
  }
}

// ── 倒排表 ──────────────────────────────────────────────────────────────
// 中文正文里的拉丁字母词几乎都是人名、方法名、软件名和缩写，正是要能搜到的东西；英文版沿用同一批词。
const STOP = new Set('the and for with from that this are was not you its can has all one two but our new use via per out may more than into over such only also when then they them their there which while where what how why who will would could should about after before between through under these those does did done been being have had were each both same other most many much very well just like even still here zh en px html http https www com org net io doi arxiv eq fig min max var abs exp log sin cos tan mol kcal cal kj ev mev kev hz khz mhz ghz nm cm mm km ps fs ns us ms kg mg ml pa kpa mpa gpa bar atm au ha eh ry deg rad vs etc et al ii iii iv vi vii viii ix xi'.split(' '));
function names() {
  const df = new Map();
  units.forEach((u, i) => {
    const found = new Set();
    for (const m of plain(u.body[0]).matchAll(/[A-Za-z][A-Za-z0-9]*(?:[-–+][A-Za-z0-9]+)*/g)) {
      const raw = m[0].replace(/–/g, '-');
      for (const w of raw.includes('-') ? [raw, ...raw.split('-')] : [raw]) {
        const low = w.toLowerCase();
        if (low.length < 3 || low.length > 24 || STOP.has(low) || /^\d/.test(low)) continue;
        if (!/[A-Z0-9]/.test(w)) continue; // 小写的普通词交给标题和关键词
        found.add(low);
      }
    }
    for (const w of found) { if (!df.has(w)) df.set(w, []); df.get(w).push(i); }
  });
  // 到处都有的词没有区分度，不收；标题、关键词里已经有的条目也不重复记。
  const out = [];
  for (const [w, list] of [...df].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (list.length > 40) continue;
    out.push([w, list]);
  }
  return out;
}

export function build() {
  sections.length = 0; units.length = 0; secAt.clear();
  tools(); navSections(); books(); chemistry(); handWritten(); handbook();
  const seen = new Set();
  for (const u of units) {
    const key = `${sections[u.sec][1]}#${u.hash}|${u.title[0]}`;
    if (seen.has(key)) throw new Error(`site index: duplicate ${key}`);
    seen.add(key);
  }
  const post = names();
  const file = (i) => {
    const data = {
      v: 1,
      kinds: KINDS,
      sections,
      items: units.map((u) => {
        const title = u.title.join(' ').toLowerCase();
        // 标题里已经有的词不再记；工具条目的别名例外：“报错”在标题里，搜这两个字时仍要当成整条对上
        const words = u.words[i].filter((w) => w.length <= (i ? 60 : 24) && ((w[0] === '=' && ['tool', 'section', 'method'].includes(u.kind)) || !title.includes(w.replace(/^=/, '').toLowerCase())));
        const row = [KINDS.indexOf(u.kind), u.sec, u.hash, u.title[0], u.title[1] === u.title[0] ? 0 : u.title[1], clip(u.sum[i], i ? 110 : 92), words.slice(0, 40).join('|')];
        while (row.length > 5 && !row[row.length - 1]) row.pop();
        return row;
      }),
      peaks,
      names: post.map(([w, list]) => { let last = 0; return `${w} ${list.map((n) => { const d = n - last; last = n; return d.toString(36); }).join(' ')}`; }).join('|'),
    };
    return `// 由 tools/build-site-index.mjs 生成，不要手改。全站章节、演示、新闻、方法、模型和工具的索引（${i ? '英文简介' : '中文简介'}）。\nwindow.MOLASTRIA_SITE_INDEX = ${JSON.stringify(data).replace(/\u2028|\u2029/g, ' ')};\n`;
  };
  return { files: { 'site-index-zh.js': file(0), 'site-index-en.js': file(1) }, sections, units, names: post };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { files, units: all, names: post } = build();
  const check = process.argv.includes('--check');
  let stale = 0;
  if (!check) mkdirSync(OUT, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    const path = join(OUT, name);
    const same = existsSync(path) && readFileSync(path, 'utf8').replace(/\r\n/g, '\n') === text;
    if (check) { if (!same) { stale++; console.error(`stale: public/search/${name}（运行 node tools/build-site-index.mjs）`); } }
    else if (!same) writeFileSync(path, text);
    if (!check) console.log(`public/search/${name}: ${(text.length / 1024).toFixed(0)} KB, gzip ${(gzipSync(text, { level: 9 }).length / 1024).toFixed(0)} KB`);
  }
  if (process.argv.includes('--stats') || !check) {
    const by = {};
    for (const u of all) by[u.kind] = (by[u.kind] || 0) + 1;
    console.log(`${all.length} 条：${Object.entries(by).map(([k, n]) => `${k} ${n}`).join('，')}；名字 ${post.length} 个`);
  }
  if (stale) process.exit(1);
}
