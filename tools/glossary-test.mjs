// 名词解释：每个词中英齐全、解释够短、不用比它更难的词、相关词和章节地址都在；认词的规则（最长优先、词的边界、复数、缩写、否定前缀）；
// 章节里常见而没有解释的缩写都在、全称中英都有；同一个字面在别处另有意思时不乱标；一个词一章只标一次、一屏不超过十四个（手机八个）；搜索（中文、英文、缩写、拼音、打错字）；复习卡片；正文标注脚本认得的正文容器真的在各栏目里。
//   node --test tools/glossary-test.mjs
//   node tools/glossary-test.mjs --sync    章节改名之后，按全站索引更新 glossary-data.js 末尾的 chapters 表
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const read = (f) => readFileSync(root + f, 'utf8');
const require = createRequire(import.meta.url);
const C = require('../public/glossary/glossary-core.js');
const R = require('../public/review/review-core.js');
const load = (...files) => { const w = {}; for (const f of files) new Function('window', read(f))(w); return w; };
const G = load('glossary/glossary-data.js').MOLASTRIA_GLOSSARY;
const ix = C.index(G);
const CJK = /[㐀-鿿]/;

/** 全站索引里的章节：地址 → [中文标题, 英文标题, 中文栏目, 英文栏目]。 */
function siteChapters() {
  const S = load('search/site-index-zh.js').MOLASTRIA_SITE_INDEX, out = new Map();
  for (const it of S.items) {
    if (!['chapter', 'handbook', 'method', 'news'].includes(S.kinds[it[0]])) continue;
    const [, page, zh, en] = S.sections[it[1]], href = page + (it[2] ? `#${it[2]}` : '');
    if (!out.has(href)) out.set(href, [it[3], it[4] || it[3], zh, en]);
  }
  return out;
}

if (process.argv.includes('--sync')) {
  const site = siteChapters(), used = [...new Set(ix.terms.map((t) => t.c))].sort(), missing = used.filter((h) => !site.has(h));
  if (missing.length) { console.error(`站内没有这些地址：\n${missing.join('\n')}`); process.exit(1); }
  const q = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const file = 'glossary/glossary-data.js', old = read(file);
  const text = old.replace(/\n {2}chapters: \{[\s\S]*?\n? *\},\n\};\s*$/, () => `\n  chapters: {\n${used.map((h) => `    ${q(h)}: [${site.get(h).map(q).join(', ')}],`).join('\n')}\n  },\n};\n`);
  if (text !== old) writeFileSync(root + file, text);
  console.log(`${used.length} 个章节${text === old ? '，没有变化' : '，已更新'}`);
  process.exit(0);
}

const { default: test } = await import('node:test');
const { default: assert } = await import('node:assert/strict');

/** 显示宽度：汉字和中文标点算 1，其余算半个。 */
const width = (s) => [...s].reduce((a, c) => a + (/[⺀-鿿＀-￯“”‘’—…]/.test(c) ? 1 : 0.5), 0);
const words = (s) => s.split(/\s+/).filter(Boolean).length;
const ids = (hits) => hits.map((h) => h.id);
const zh = (page = '') => C.matcher(ix, false, page), en = (page = '') => C.matcher(ix, true, page);
const mark = (m, s) => C.scan(m, s).map((h) => `${s.slice(h.start, h.end)}=${h.id}`);

test('enough terms, every field covered, every id usable in an address', () => {
  assert.ok(ix.terms.length >= 260, `${ix.terms.length} terms`);
  assert.equal(new Set(ix.terms.map((t) => t.id)).size, ix.terms.length, 'duplicate id');
  for (const f of ix.fields) { assert.ok(f.n >= 5, `${f.id} has only ${f.n} terms`); assert.match(f.zh, CJK); assert.doesNotMatch(f.en, CJK); }
  assert.deepEqual(Object.keys(G.terms).sort(), G.fields.map((f) => f[0]).sort());
  for (const t of ix.terms) assert.match(t.id, /^[a-z0-9]+(-[a-z0-9]+)*$/, t.id);
});

test('every term is bilingual, short, and free of arrows, emoji and American spelling', () => {
  for (const t of ix.terms) {
    const at = t.id, eng = [t.en, ...(t.fe || []), t.d[1], t.m[1]].join(' ');
    assert.ok(t.zh && t.en && t.py, at);
    assert.ok([1, 2, 3].includes(t.lv), `${at}: lv`);
    assert.match(t.d[0], CJK, at); assert.match(t.m[0], CJK, at);
    assert.doesNotMatch(eng, /[㐀-鿿　-〿！-～]/, `${at}: Chinese in the English text`);
    assert.match(t.d[0], /[。）]$/, at); assert.match(t.m[0], /[。）”]$/, at); assert.match(t.d[1], /[.)]$/, at); assert.match(t.m[1], /[.)”?]$/, at);
    assert.ok(width(t.d[0]) >= 12 && width(t.d[0]) <= 60, `${at}: Chinese definition is ${width(t.d[0])} wide`);
    assert.ok(words(t.d[1]) >= 7 && words(t.d[1]) <= 33, `${at}: English definition has ${words(t.d[1])} words`);
    assert.ok(width(t.m[0]) <= 78, `${at}: Chinese example is ${width(t.m[0])} wide`);
    assert.ok(words(t.m[1]) <= 44, `${at}: English example has ${words(t.m[1])} words`);
    assert.doesNotMatch([...t.d, ...t.m].join(' '), /[←→↑↓↗]|\p{Extended_Pictographic}/u, `${at}: arrow or emoji`);
    assert.doesNotMatch(eng, /\b\w{3,}(iz(e|es|ed|ing|ation|ations|er)|yz(e|ed|es|ing))\b|\b(color|behavior|center|fiber|gray)s?\b/i, `${at}: American spelling`);
    assert.doesNotMatch(eng, /'/, `${at}: straight apostrophe`);
  }
});

test('the pinyin fits the name: one syllable a character, no tones', () => {
  for (const t of ix.terms) {
    assert.match(t.py, /^[a-zü0-9/ -]+$/, t.id);
    const han = (t.zh.replace(/[（(].*$/, '').match(/[㐀-鿿]/g) || []).length;
    assert.ok(t.py.split(/[\s-]+/).length >= Math.min(han, 3), `${t.id}: ${t.zh} / ${t.py}`);
    assert.match(C.initial(t, false), /^[A-Z]$/, t.id);
    assert.match(C.initial(t, true), /^[A-Z#]$/, t.id);
  }
});

test('a definition never leans on a term harder than the one it explains', () => {
  const m = [zh(), en()];
  for (const t of ix.terms) for (const L of [0, 1]) for (const h of C.scan(m[L], t.d[L])) {
    const x = ix.byId.get(h.id);
    assert.ok(x === t || x.lv <= t.lv, `${t.id} (${t.lv}) uses ${x.id} (${x.lv}) in: ${t.d[L]}`);
  }
});

test('symbols: subscripts and superscripts are marked up, nothing raw is left', () => {
  assert.deepEqual(C.symbol('v = k_{cat}[E]/K_m'), [['v = k', ''], ['cat', 'sub'], ['[E]/K', ''], ['m', 'sub']]);
  assert.deepEqual(C.symbol('S'), [['S', '']]);
  for (const t of ix.terms) for (const s of [t.s, t.u]) if (s) for (const [x] of C.symbol(s)) { assert.ok(x, t.id); assert.doesNotMatch(x, /[_^{}\\]/, `${t.id}: ${s}`); }
  for (const t of ix.terms) assert.doesNotMatch([...t.d, ...t.m, t.zh, t.en].join(' '), /[_^{}\\]/, t.id);
});

test('related terms exist, at most three, never itself', () => {
  for (const t of ix.terms) {
    assert.ok(t.r.length >= 1 && t.r.length <= 3, t.id);
    assert.equal(new Set(t.r).size, t.r.length, t.id);
    for (const r of t.r) assert.ok(r !== t.id && ix.byId.has(r), `${t.id} -> ${r}`);
  }
});

test('every chapter address is on the site and its title is current (node tools/glossary-test.mjs --sync)', () => {
  const site = siteChapters();
  for (const t of ix.terms) { assert.ok(site.has(t.c), `${t.id}: ${t.c} is not in public/search/site-index-zh.js`); assert.ok(existsSync(root + t.c.split('#')[0]), t.c); }
  assert.deepEqual(Object.keys(G.chapters).sort(), [...new Set(ix.terms.map((t) => t.c))].sort());
  for (const [h, v] of Object.entries(G.chapters)) assert.deepEqual(v, site.get(h), `${h} has been renamed`);
  for (const v of Object.values(G.chapters)) assert.doesNotMatch(v[1] + v[3], CJK);
});

test('no wording belongs to two terms on the same page', () => {
  const dirs = new Set(['']);
  for (const h of siteChapters().keys()) dirs.add(C.dirOf(h.split('#')[0]));
  for (const page of dirs) for (const L of [false, true]) {
    const seen = new Map();
    for (const t of ix.terms) for (const f of C.formsOf(t, L)) {
      if (!C.inScope(f, page)) continue;
      const k = f.exact ? `=${f.text}` : f.text.toLowerCase(), was = seen.get(k);
      assert.ok(!was || was === t.id, `“${f.text}” means both ${was} and ${t.id} on ${page || 'any page'}`);
      seen.set(k, t.id);
    }
  }
});

test('no entry is hidden by the list of long words that are passed over', () => {
  for (const [i, k] of ['zh', 'en'].entries()) {
    const forms = new Map(); for (const t of ix.terms) for (const f of C.formsOf(t, !!i)) forms.set(f.text.toLowerCase(), t.id);
    for (const s of G.skip[k]) assert.ok(!forms.has(s.toLowerCase()), `${k}: “${s}” hides ${forms.get(s.toLowerCase())}`);
    assert.equal(new Set(G.skip[k]).size, G.skip[k].length, `${k}: listed twice`);
  }
});

test('Chinese: the longest wording wins, and what looks like a term inside another word is left alone', () => {
  const m = zh('dft');
  assert.deepEqual(mark(m, '约化密度矩阵和密度矩阵'), ['约化密度矩阵=reduced-density-matrix', '密度矩阵=density-matrix']);
  assert.deepEqual(mark(m, '含时密度泛函理论不是密度泛函理论'), ['含时密度泛函理论=tddft', '密度泛函理论=dft']);
  for (const s of ['羟基组成和氨基组成', '两个状态互相变换', '可能带来误差', '自改变构象以后', '泛函分析这门课', '互不相干', '两列波互相干涉处', '核磁矩', '亚稳态', '准一维']) assert.deepEqual(mark(m, s).filter((x) => !/干涉|构象/.test(x)), [], s);
  assert.deepEqual(mark(m, '非共轭'), []);
  assert.deepEqual(mark(m, '用 def2-TZVP 基组做自洽场（SCF）'), ['基组=basis-set', '自洽场=scf', 'SCF=scf']);
  assert.deepEqual(mark(zh('nmr'), '3J耦合常数、J 耦合和J耦合'), ['耦合常数=j-coupling', 'J 耦合=j-coupling', 'J耦合=j-coupling']);
  assert.deepEqual(mark(m, '价带、k点、k 点、π键'), ['价带=valence-band', 'k点=k-point', 'k 点=k-point', 'π键=sigma-pi']);
});

test('English: word boundaries, plurals, hyphens, both spellings, and abbreviations by exact case', () => {
  const m = en('dft');
  assert.deepEqual(mark(m, 'Density-functional theory needs basis sets and activation energies.'), ['Density-functional theory=dft', 'basis sets=basis-set', 'activation energies=activation-energy']);
  assert.deepEqual(mark(m, 'The polarizability and the polarisabilities'), ['polarizability=polarisability', 'polarisabilities=polarisability']);
  assert.deepEqual(mark(m, 'Born-Oppenheimer and Born–Oppenheimer'), ['Born-Oppenheimer=born-oppenheimer', 'Born–Oppenheimer=born-oppenheimer']);
  assert.deepEqual(mark(m, 'MOFs and a mof; HOMOs, homo; SCF, scf, DFTB, preDFT'), ['MOFs=mof', 'HOMOs=homo-lumo', 'SCF=scf']);
  assert.deepEqual(mark(m, 'spinning, respin, spins'), ['spins=spin']);
  assert.deepEqual(mark(m, 'non-degenerate, degenerate, anti-ferromagnetic'), ['degenerate=degeneracy']);
  assert.deepEqual(mark(m, 'a functional group is not the exchange–correlation functional'), ['exchange–correlation functional=exchange-correlation']);
  assert.deepEqual(mark(en('nmr'), 'T₁ and T₂ but not T₂* or T₁ρ'), ['T₁=t1-relaxation', 'T₂=t2-relaxation']);
});

test('an ambiguous word counts only in the sections where it has this meaning', () => {
  assert.deepEqual(mark(en('spectra'), 'GC×GC-TOF'), ['GC=chromatography', 'GC=chromatography', 'TOF=time-of-flight']);
  assert.deepEqual(mark(en('chemistry/biochem'), 'the GC content of DNA'), []);
  assert.deepEqual(mark(en('reaction'), 'the TOF of a catalyst'), ['TOF=turnover-frequency']);
  assert.deepEqual(mark(en('chemistry/organic'), 'LDA at −78 °C'), []);
  assert.deepEqual(mark(en('dft'), 'LDA and GGA'), ['LDA=lda', 'GGA=gga']);
  assert.deepEqual(mark(en('photochem'), 'the T₁ state'), []);
  assert.deepEqual(mark(en('quasiparticles/phonons'), 'electrons and holes'), ['holes=electron-hole']);
  assert.deepEqual(mark(en('chemistry/chemeng'), 'a hole in the pipe'), []);
});

test('what looks like a term but means something else in that section is left alone', () => {
  const none = (page, L, ...list) => { const m = L ? en(page) : zh(page); for (const s of list) assert.deepEqual(mark(m, s), [], `${page}: ${s}`); };
  none('chemistry/structural', false, '立方、四方、正交、六方');            // 晶系，不是两两垂直
  none('optics', false, '光还能带一点角度');                                  // 还能 / 带
  none('dft', false, '满足“空穴”的求和规则');                                 // 交换关联空穴，不是缺了一个电子
  none('quantum/algorithms', false, '推广到任意子程序');                      // 任意 / 子程序
  none('quantum/physics', false, 'EPR 据此论证');                             // Einstein–Podolsky–Rosen
  none('fundamental-science/math', false, '离散谱与本质谱');                  // 本质 / 谱
  none('chemistry/organic', false, '卤素钝化苯环');                           // 反应活性变低，不是金属长出氧化膜
  none('chemistry/nuclear', false, '半经验的公式');
  none('chemistry/analytical', false, '基质辅助激光解吸以后');
  none('reaction', false, '反应路径的简并度', '活化络合物');
  none('manual', false, '灵感检索（IR）模型', '两个原子之间的键临界点', '可对接多种程序');
  none('fundamental-science', false, '时间远超分子碰撞一次的间隔');            // 远超 / 分子
  none('photochem', false, '光化学的第二定律');                               // Stark–Einstein，不是热力学的
  none('spectra', false, '金属的分散度', '交替用空心阴极灯', '用多普勒效应微调', '只出现在正交晶相里');
  none('quantum/algorithms', true, 'unlike a DFT matrix');             // 离散傅里叶变换
  none('quantum/physics', true, 'uncertainty arises only for pairs', 'the EPR argument');
  none('chemistry/analytical', true, 'repeatability and intermediate precision');
  none('chemistry/electrochem', true, 'dissolved oxygen, pH, inhibitors');
  none('chemistry/polymer', true, 'time–temperature superposition');
  none('dft', true, 'no superposition error', 'proved Generalisations');
  none('reaction', true, 'the reaction-path degeneracy');
  none('spectra', true, 'the tube anode', 'a hollow-cathode lamp', 'the polydispersity index', 'proton affinity');
  none('quantum/algorithms', true, 'the parity encoding');             // 电子数的奇偶
  none('photochem', true, 'the second law of photochemistry');
  none('ai-math', true, 'only a convenient surrogate');                // PPO 的替代目标，不是代替计算的模型
  none('catalysts', true, 'dozens of steps without interference');
  none('manual', true, 'an inspiration-retrieval (IR) model', 'coupled through electrostatic embedding', 'Continuum embedding');
  // 同一栏目里只有某一章不是这个意思
  assert.ok(C.otherSense(ix.byId.get('chemical-shift'), 'spectra/index.html#m-xps') && !C.otherSense(ix.byId.get('chemical-shift'), 'spectra/index.html#m-nmr') && !C.otherSense(ix.byId.get('scf'), 'dft/index.html#c-ks'));
  const site = siteChapters();
  for (const t of ix.terms) for (const c of t.x || []) assert.ok(site.has(c), `${t.id}: ${c}`);
  // 原来的意思照样认
  assert.deepEqual(mark(zh('nequip'), '它们两两正交'), ['正交=orthogonal']);
  assert.deepEqual(mark(zh('photochem'), '电子和空穴'), ['空穴=electron-hole']);
  assert.deepEqual(mark(zh('chemistry/electrochem'), '钝化、阳极'), ['钝化=corrosion', '阳极=anode-cathode']);
  assert.deepEqual(mark(zh('catalysts'), '超分子笼、金属有机框架、金属有机化学'), ['超分子=supramolecular', '金属有机框架=mof', '金属有机=organometallic']);
  assert.deepEqual(mark(zh('macro'), '第一定律、热力学第二定律'), ['第一定律=first-law', '热力学第二定律=second-law']);
  assert.deepEqual(mark(en('dft'), 'periodic DFT, CAM-B3LYP and B3LYP, DFT+U, DFT-D3'), ['DFT=dft', 'CAM-B3LYP=range-separated', 'B3LYP=b3lyp', 'DFT+U=dft-plus-u', 'DFT-D3=dispersion-correction']);
});

test('the abbreviations chapters use without explaining are all here, spelled out in both languages', () => {
  // 试用者列出的（审查 terms-never-explained），加上语料里出现最多的几个
  const want = {
    LDA: ['dft', '局域密度近似', 'local density approximation'], GGA: ['dft', '广义梯度近似', 'generalised gradient approximation'], PBE: ['dft', 'Perdew、Burke 和 Ernzerhof', 'Perdew, Burke and Ernzerhof'],
    HSE06: ['dft', 'Heyd、Scuseria 和 Ernzerhof', 'Heyd, Scuseria and Ernzerhof'], LYP: ['dft', 'Lee、Yang、Parr', 'Lee, Yang and Parr'], DIIS: ['dft', '迭代子空间直接求逆', 'direct inversion in the iterative subspace'],
    HOMO: ['photochem', '最高占据分子轨道', 'highest occupied'], LUMO: ['photochem', '最低未占分子轨道', 'lowest unoccupied molecular orbital'], GW: ['dft', '格林函数', 'Green’s function'], 'DFT+U': ['dft', '排斥能 U', 'repulsion energy U'],
    TDDFT: ['photochem', '含时密度泛函理论', 'time-dependent density functional theory'], MPS: ['tensor', '矩阵乘积态', 'matrix product state'], CASPT2: ['tensor', '完全活性空间二阶微扰', 'complete active space second-order perturbation theory'],
    NEVPT2: ['tensor', 'n 电子价态微扰理论', 'n-electron valence state perturbation theory'], FRET: ['photochem', '共振能量转移', 'Förster resonance energy transfer'], TADF: ['photochem', '热活化延迟荧光', 'thermally activated delayed fluorescence'],
    ARPES: ['quasiparticles', '角分辨光电子能谱', 'angle-resolved photoemission spectroscopy'], MACE: ['nequip', '原子簇展开', 'atomic cluster expansion'], LAMMPS: ['md', '大规模原子/分子大规模并行模拟器', 'Large-scale Atomic/Molecular Massively Parallel Simulator'],
    GROMACS: ['md', '格罗宁根化学模拟机', 'Groningen Machine for Chemical Simulations'], VAMPnets: ['md', '马尔可夫过程的变分方法', 'variational approach for Markov processes'], FDTD: ['em', '时域有限差分', 'finite-difference time-domain'],
    RMSD: ['md', '均方根偏差', 'root-mean-square deviation'], NA: ['optics', '数值孔径', 'numerical aperture'],
    PME: ['em', '粒子网格 Ewald', 'particle-mesh Ewald'], PCM: ['em', '极化连续介质模型', 'polarisable continuum model'], COSMO: ['em', '类导体屏蔽模型', 'conductor-like screening model'], PAW: ['dft', '投影缀加平面波', 'projector augmented-wave'], NequIP: ['nequip', '神经等变原子间势', 'neural equivariant interatomic potentials'],
    UMA: ['nequip', '通用原子模型', 'universal models for atoms'], GPU: ['md', '图形处理器', 'graphics processing unit'], FeMoco: ['tensor', '铁钼辅因子', 'iron–molybdenum cofactor'], ATP: ['chemistry/biochem', '三磷酸腺苷', 'adenosine triphosphate'], VASP: ['dft', '维也纳从头算模拟包', 'Vienna Ab initio Simulation Package'],
  };
  for (const [a, [page, z, e]] of Object.entries(want)) for (const [m, full] of [[zh(page), z], [en(page), e]]) {
    const h = C.scan(m, `x ${a} x`);
    assert.equal(h.length, 1, `${a} is not marked on ${page}`);
    const t = ix.byId.get(h[0].id), text = [t.zh, t.en, ...t.d, ...t.m].join('\n');
    assert.ok(text.includes(full), `${a} (${t.id}) is not spelled out: ${full}`);
  }
});

test('an abbreviation is not repeated when the name already shows it', () => {
  const t = (id) => ix.byId.get(id);
  assert.deepEqual(C.abbrs(t('pbe'), false), []);
  assert.deepEqual(C.abbrs(t('diis'), false), []); assert.deepEqual(C.abbrs(t('diis'), true), ['DIIS']);
  assert.deepEqual(C.abbrs(t('scf'), true), ['SCF']);
  assert.equal(C.abbrs(t('cryo-em'), true).length, 1, 'two spellings that differ only in case');
});

test('text split by tags is not mistaken for a whole word, and positions refer to the original text', () => {
  const m = en('dft');
  assert.deepEqual(C.scan(m, 'spin', 'x', ''), []);
  assert.deepEqual(C.scan(m, 'spin', '', '2'), []);
  assert.deepEqual(ids(C.scan(m, 'spin', ' ', ',')), ['spin']);
  const s = 'İ\u00a0The self\u2011consistent\u2009field'; // 变小写会变长的字母、不换行的空格和连字符
  const [h] = C.scan(m, s);
  assert.equal(s.slice(h.start, h.end), 'self\u2011consistent\u2009field');
});

test('each term is marked once, at its first place; a crowded screen pushes the rest further down', () => {
  const at = (id, pos) => ({ id, pos });
  assert.deepEqual(C.pick([at('a', 0), at('b', 5), at('a', 9)]).map((h) => [h.id, h.pos]), [['a', 0], ['b', 5]]);
  const many = Array.from({ length: 20 }, (_, i) => at(`t${i}`, i)), later = Array.from({ length: 20 }, (_, i) => at(`t${i}`, 1000 + i * 3));
  const got = C.pick([...many, ...later], { cap: 14, span: 900 });
  assert.equal(got.length, 20);
  assert.equal(got.filter((h) => h.pos < 900).length, 14);
  for (const h of got) assert.ok(got.filter((x) => x.pos >= h.pos && x.pos < h.pos + 900).length <= 14);
  // 两栏的页面：先读完左栏再读右栏，高度会跳回去，每一屏照样不超过
  const two = [...Array.from({ length: 30 }, (_, i) => at(`l${i}`, i * 60)), ...Array.from({ length: 30 }, (_, i) => at(`r${i}`, i * 60))];
  const ys = C.pick(two, { cap: 14, span: 900 }).map((h) => h.pos).sort((a, b) => a - b);
  assert.deepEqual([320, 358, 640, 760, 1100].map(C.capFor), [7, 8, 14, 14, 14], 'fewer on a phone');
  assert.ok(ys.length >= 24, `${ys.length}`);
  for (const y of ys) assert.ok(ys.filter((x) => x >= y && x < y + 900).length <= 14);
});

test('addresses: the page relative to the site, with or without index.html, in a subfolder too', () => {
  assert.equal(C.pageOf('/', '/dft/index.html'), 'dft/index.html');
  assert.equal(C.pageOf('/', '/dft/'), 'dft/index.html');
  assert.equal(C.pageOf('/', '/dft'), 'dft/index.html');
  assert.equal(C.pageOf('/', '/'), 'index.html');
  assert.equal(C.pageOf('/molastria/', '/molastria/chemistry/organic/'), 'chemistry/organic/index.html');
  assert.equal(C.dirOf('chemistry/organic/index.html'), 'chemistry/organic');
  assert.equal(C.dirOf('index.html'), '');
});

test('search finds a term by either language, abbreviation, pinyin, or with a typing slip', () => {
  const first = (q) => C.search(ix, q, false)[0]?.id;
  for (const [q, id] of [['自洽场', 'scf'], ['SCF', 'scf'], ['self consistent', 'scf'], ['ziqiachang', 'scf'], ['zqc', 'scf'], ['重组能', 'reorganisation-energy'], ['reorganization energy', 'reorganisation-energy'], ['active space', 'active-space'], ['MPO', 'mpo'], ['pKa', 'pka'], ['Schrodinger', 'schrodinger-equation'], ['sulv', 'rate-constant'], ['T1', 't1-relaxation']]) {
    const got = first(q);
    assert.ok(got === id || (q === 'sulv' && /rate/.test(got)), `${q} -> ${got}`);
  }
  assert.ok(C.search(ix, '过渡', false).slice(0, 2).every((t) => /过渡/.test(t.zh)));
  // 拉丁字母的查询从词头认起：短的缩写不会带出一大串只是中间含着这几个字母的词
  for (const q of ['mpo', 'cas', 'ion', 'dos']) for (const t of C.search(ix, q, false)) {
    const hay = ` ${C.plain([t.zh, t.en, t.py, ...t.ab, ...(t.fe || []), ...(t.fz || []), ...t.d, ...t.m].join(' ')).toLowerCase().replace(/[^a-z0-9]+/g, ' ')}`, ini = t.py.split(/[\s-]+/).map((x) => x[0]).join('');
    assert.ok(hay.includes(` ${q}`) || ini.startsWith(q) || t.py.replace(/[\s-]/g, '').startsWith(q), `${q} -> ${t.id}`);
  }
  assert.ok(C.search(ix, 'mpo', true).length <= 4);
  assert.deepEqual(C.search(ix, '   ', false), []);
  assert.deepEqual(C.search(ix, 'qqqqzz', false), []);
  assert.equal(C.suggest(ix, 'hamiltonain')[0].id, 'hamiltonian');
  assert.equal(C.suggest(ix, 'ortogonal')[0].id, 'orthogonal');
  assert.equal(C.suggest(ix, '过度态')[0].id, 'transition-state');
  assert.deepEqual(C.suggest(ix, '基组'), []);
  // 每个词都能用自己的名字、缩写和拼音搜到，而且排在最前面几个
  for (const t of ix.terms) for (const q of [t.zh, t.en, ...t.ab]) assert.ok(C.search(ix, q, false).slice(0, 4).includes(t), `${q} does not find ${t.id}`);
});

test('browsing order: pinyin in Chinese, letters in English, Greek names under their spelling', () => {
  const z = [...ix.terms].sort(C.collate(false)), e = [...ix.terms].sort(C.collate(true));
  assert.ok(z.every((t, i) => !i || C.sortKey(z[i - 1], false) <= C.sortKey(t, false)));
  assert.equal(C.initial(ix.byId.get('sigma-pi'), true), 'S');
  assert.equal(C.initial(ix.byId.get('pi-stacking'), true), 'P');
  assert.equal(C.initial(ix.byId.get('eighteen-electron'), true), '#');
  assert.equal(C.initial(ix.byId.get('scf'), false), 'Z');
  assert.ok(e.indexOf(ix.byId.get('basis-set')) < e.indexOf(ix.byId.get('zeolite')));
});

test('flashcards go into the review deck in its own format, once each', () => {
  const s = R.migrate(null), t = ix.byId.get('scf');
  const { id, ...card } = C.flashcard(t, false);
  assert.equal(R.addMine(s, card, { id, now: 1 }), 'mine:gloss-scf');
  assert.equal(R.addMine(s, card, { id, now: 2 }), '', 'the same term is not added twice');
  assert.deepEqual(R.migrate(JSON.stringify(s)), s, 'the review page keeps the card as it is');
  assert.match(s.mine[0].front, /自洽场（SCF）/);
  assert.match(s.mine[0].back, /self-consistent field/);
  assert.doesNotMatch(Object.values(C.flashcard(t, true)).flat().join(' '), CJK);
  for (const x of ix.terms) for (const L of [false, true]) { const c = C.flashcard(x, L); assert.ok(`mine:${c.id}`.length <= 67 && c.front.length < 200 && c.back.length < 1000, x.id); }
});

test('the marks script knows the reading area of every section, and the pages exist', () => {
  const js = read('glossary/gloss.js');
  assert.match(js, /gloss-\$\{en/); assert.match(js, /glossary-core\.js/); assert.match(js, /gloss\.css/);
  assert.doesNotMatch(js, /innerHTML/, 'text from the page and the data goes in as text');
  const spots = [...js.match(/const SPOTS = \[([\s\S]*?)\];/)[1].matchAll(/\['([^']+)'/g)].map((m) => m[1]);
  assert.ok(spots.length >= 6);
  // 每个正文容器都要在某个栏目的页面或脚本里真的出现
  const dirs = ['dft', 'nmr', 'quantum/physics', 'quantum/algorithms', 'quantum/computing', 'ai-math', 'spectra', 'news', 'manual', 'fundamental-science', 'fundamental-science/math'];
  const text = dirs.map((d) => readdirSync(root + d).filter((f) => /\.(js|html)$/.test(f) && !f.startsWith('._') && statSync(`${root}${d}/${f}`).size < 4e5).map((f) => read(`${d}/${f}`)).join('\n')).join('\n');
  for (const s of spots) for (const one of s.split(',')) {
    const name = one.trim().match(/[#.]([\w-]+)$/)?.[1];
    if (name && name !== 'gloss') assert.ok(text.includes(name), `${one} is not used by any section`);
  }
});

test('the page loads what it needs, in order', () => {
  const html = read('glossary/index.html'), src = [...html.matchAll(/<script src="([^"]+)" defer>/g)].map((m) => m[1]);
  for (const f of ['../shared-nav.js', '../review/review-core.js', 'glossary-core.js', 'glossary.js']) assert.ok(src.includes(f), f);
  assert.ok(!src.includes('glossary-data.js'), 'glossary-data.js should not be loaded statically');
  assert.ok(src.indexOf('glossary-core.js') < src.indexOf('glossary.js'));
  assert.match(html, /l\.rel="preload"[\s\S]*l\.href="glossary-"\+\(d\.documentElement\.lang==="en"\?"en":"zh"\)\+"\.js"/);
  assert.match(read('glossary/glossary.js'), /glossary-\$\{en \? 'en' : 'zh'\}\.js/);
  assert.match(html, /translate="no"/); assert.match(html, /<noscript>/);
});

test('the one-language files for the chapters are up to date and mark and explain exactly what the full data would (node tools/build-gloss.mjs)', async () => {
  const { slim, text } = await import('./build-gloss.mjs');
  for (const lang of ['zh', 'en']) {
    assert.equal(read(`glossary/gloss-${lang}.js`), text(lang), `gloss-${lang}.js is stale`);
    const en = lang === 'en', k = en ? 1 : 0, small = C.index(slim(G, lang)), big = C.index(G);
    assert.deepEqual(small.terms.map((t) => t.id), big.terms.map((t) => t.id));
    for (const dir of ['dft', 'chirality', 'chemistry/organic', 'nmr']) {
      const a = C.matcher(small, en, dir), b = C.matcher(big, en, dir);
      for (const t of big.terms) { const s = `${en ? 'the ' : '这里的'}${en ? t.en : t.zh}${en ? ' and ' : '和'}${t.d[k]}`; assert.deepEqual(C.scan(a, s, '', ''), C.scan(b, s, '', ''), `${lang} ${dir} ${t.id}`); }
    }
    for (const t of big.terms) {
      const o = small.byId.get(t.id);
      assert.deepEqual([o.d[k], o.m[k], o.zh, o.en, o.s, o.u, o.c, C.abbrs(o, en)], [t.d[k], t.m[k], t.zh, t.en, t.s, t.u, t.c, C.abbrs(t, en)], t.id);
      assert.deepEqual([small.chapters[t.c]?.[k], small.chapters[t.c]?.[k + 2]], [big.chapters[t.c]?.[k], big.chapters[t.c]?.[k + 2]], t.id);
    }
  }
});

test('the one-language files for the glossary page are up to date and match the full data for rendering, sorting, flashcards and search', async () => {
  const { pageText } = await import('./build-gloss.mjs');
  for (const lang of ['zh', 'en']) {
    assert.equal(read(`glossary/glossary-${lang}.js`), pageText(lang), `glossary-${lang}.js is stale`);
    const en = lang === 'en', k = en ? 1 : 0;
    const raw = load(`glossary/glossary-${lang}.js`).MOLASTRIA_GLOSSARY;
    assert.equal(raw.skip, undefined, `${lang}: skip should be omitted from page bundle`);
    const small = C.index(raw), big = C.index(G);
    assert.deepEqual(small.fields.map((f) => [f.id, en ? f.en : f.zh, f.n]), big.fields.map((f) => [f.id, en ? f.en : f.zh, f.n]));
    assert.deepEqual([...small.terms].sort(C.collate(en)).map((t) => t.id), [...big.terms].sort(C.collate(en)).map((t) => t.id));
    for (const t of big.terms) {
      const o = small.byId.get(t.id);
      assert.equal(o.x, undefined, `${lang} ${t.id}: x should be omitted`);
      if (en) assert.equal(o.py, undefined, `${t.id}: py should be omitted on English bundle`);
      else assert.equal(o.py, t.py, `${t.id}: py should be kept on Chinese bundle`);
      assert.equal(C.initial(o, en), C.initial(t, en), `${lang} ${t.id} initial`);
      assert.deepEqual([o.d[k], o.m[k], o.zh, o.en, o.lv, o.r, o.s, o.u, o.c, C.abbrs(o, en)], [t.d[k], t.m[k], t.zh, t.en, t.lv, t.r, t.s, t.u, t.c, C.abbrs(t, en)], t.id);
      assert.deepEqual([small.chapters[t.c]?.[k], small.chapters[t.c]?.[k + 2]], [big.chapters[t.c]?.[k], big.chapters[t.c]?.[k + 2]], t.id);
      assert.deepEqual(C.flashcard(o, en), C.flashcard(t, en), `${lang} ${t.id} flashcard`);
    }
    const queries = en
      ? ['SCF', 'self consistent', '自洽场', 'reorganization energy', 'active space', 'MPO', 'pKa', 'Schrodinger', 'Schrödinger', 'T1', '哈密顿算符', 'wave function']
      : ['自洽场', 'SCF', 'self consistent', 'ziqiachang', 'zqc', '重组能', 'reorganization energy', 'active space', 'MPO', 'pKa', 'Schrodinger', 'Schrödinger', 'sulv', 'T1', '哈密顿算符', 'wave function'];
    for (const q of queries) {
      assert.equal(C.search(small, q, en)[0]?.id, C.search(big, q, en)[0]?.id, `${lang} top hit for ${q}`);
    }
    // Direct score(t, rawString) still works for external callers
    assert.ok(C.score(small.byId.get('scf'), 'SCF') >= 100);
    assert.ok(C.score(small.byId.get('schrodinger-equation'), 'Schrödinger') >= 70);
  }
});

test('collate, search and chunked warm stay within a strict normalize(NFD) call budget', () => {
  const orig = String.prototype.normalize;
  let nfd = 0;
  String.prototype.normalize = function (form) {
    if (form === 'NFD') nfd++;
    return orig.apply(this, arguments);
  };
  try {
    for (const lang of ['zh', 'en']) {
      const en = lang === 'en';
      const fresh = C.index(load(`glossary/glossary-${lang}.js`).MOLASTRIA_GLOSSARY);
      nfd = 0;
      [...fresh.terms].sort(C.collate(en));
      assert.ok(nfd <= 30, `${lang} initial sort used ${nfd} NFD calls`);

      nfd = 0;
      C.search(fresh, 'scf', en);
      assert.ok(nfd <= 150, `${lang} cold search used ${nfd} NFD calls`);

      nfd = 0;
      C.search(fresh, 'basis set', en);
      assert.equal(nfd, 0, `${lang} warm ASCII search should make 0 NFD calls`);

      nfd = 0;
      C.search(fresh, 'Schrödinger', en);
      assert.equal(nfd, 1, `${lang} warm accented search should normalize query once, got ${nfd}`);

      // Chunked warm helper warms all terms incrementally
      const fresh2 = C.index(load(`glossary/glossary-${lang}.js`).MOLASTRIA_GLOSSARY);
      let pos = 0, steps = 0;
      while (pos < fresh2.terms.length) { pos = C.warm(fresh2, pos, 60); steps++; }
      assert.ok(steps >= 2 && pos === fresh2.terms.length);
      nfd = 0;
      C.search(fresh2, 'scf', en);
      assert.equal(nfd, 0, `${lang} search after warm() should make 0 NFD calls`);
    }
  } finally {
    String.prototype.normalize = orig;
  }
});
