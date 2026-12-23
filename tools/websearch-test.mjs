// 联网搜索的纯逻辑（public/websearch/web-core.js）：查询改写、请求地址、各家返回值的整理、排序、去重、资源库已收录，
// 还有认出“输入的是一个分子”：贴 SMILES 不去搜论文，首页第一条是它，而 DFT、NMR、orca 这些词不会被认成分子。
//   node --test tools/websearch-test.mjs
// 返回值是照各家接口文档的格式写的小样本，不联网。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const W = require('../public/websearch/web-core.js');
const box = { window: {} };
vm.runInNewContext(readFileSync(new URL('../public/search-terms.js', import.meta.url), 'utf8'), box);
const G = box.window.MolAstriaTerms.groups;
const M = require('../public/molecule/molecule-core.js');
const ASPIRIN = 'CC(=O)Oc1ccccc1C(=O)O';

test('plan: Chinese glossary terms become English, other Chinese stays for the Chinese wiki', () => {
  const a = W.plan('电解液', G);
  assert.equal(a.english, 'electrolyte');
  assert.equal(a.zh, '电解液');
  assert.equal(a.compound, '', 'a glossary concept is not a compound name');
  const b = W.plan('密度泛函 教程', G);
  assert.match(b.english, /density functional/);
  assert.match(b.english, /tutorial/);
  const c = W.plan('怎么用分子动力学模拟蛋白质', G);
  assert.match(c.english, /molecular dynamics/);
  assert.ok(!/怎么/.test(c.zh), 'question words dropped');
  const d = W.plan('阿司匹林', G);
  assert.equal(d.english, '');
  assert.equal(d.zh, '阿司匹林');
  assert.equal(W.plan('中子星', G).zh, '中子星', 'single characters such as 中 are kept');
  const e = W.plan('aspirin', G);
  assert.equal(e.compound, 'aspirin');
  assert.equal(W.plan('  ', G).english, '');
});

test('urls: who gets asked', () => {
  const s = (p, o) => W.urls(p, o).map(([x]) => x);
  assert.deepEqual(s(W.plan('aspirin', G)), ['openalex', 'wikipedia', 'pubchem', 'github']);
  assert.deepEqual(s(W.plan('aspirin', G), { openalexFailed: true }), ['crossref', 'wikipedia', 'pubchem', 'github']);
  assert.deepEqual(s(W.plan('阿司匹林', G)), ['wikipedia-zh'], 'Chinese the glossary does not know: the Chinese wiki first');
  assert.deepEqual(s(W.plan('电解液', G)), ['openalex', 'wikipedia', 'wikipedia-zh', 'github']);
  const bridged = W.withEnglish(W.plan('阿司匹林', G), 'Aspirin');
  assert.deepEqual(s(bridged), ['openalex', 'wikipedia', 'pubchem', 'github'], 'after the bridge, no second Chinese-wiki request');
  for (const [, u] of W.urls(W.plan('C# "x" & y', G))) assert.doesNotThrow(() => new URL(u));
  const [, oa] = W.urls(W.plan('orca', G))[0];
  assert.match(oa, /^https:\/\/api\.openalex\.org\/works\?search=orca&/);
});

test('a pasted structure or CAS number asks PubChem only, by what it is; papers, articles and code are not searched', () => {
  const ask = (q) => { const all = W.urls(W.plan(q, G)); assert.deepEqual(all.map(([s]) => s), ['pubchem'], q); return new URL(all[0][1]); };
  const smiles = ask(ASPIRIN);
  assert.equal(smiles.searchParams.get('smiles'), ASPIRIN, 'in the query string: a SMILES may contain slashes');
  assert.match(smiles.pathname, /\/compound\/smiles\/property\/[^/]*\bSMILES\b[^/]*\/JSON$/);
  assert.equal(ask('F/C=C/F').searchParams.get('smiles'), 'F/C=C/F');
  const inchi = 'InChI=1S/C9H8O4/c1-6(10)13-8-5-3-2-4-7(8)9(11)12/h2-5H,1H3,(H,11,12)';
  assert.equal(ask(inchi).searchParams.get('inchi'), inchi);
  assert.match(ask('BSYNRYMUTXBXSQ-UHFFFAOYSA-N').pathname, /\/compound\/inchikey\/BSYNRYMUTXBXSQ-UHFFFAOYSA-N\/property\//);
  assert.match(ask('CAS 50-78-2').pathname, /\/compound\/name\/50-78-2\/property\//);
  const long = `C1CC1${'C'.repeat(400)}`;
  assert.equal(ask(long).searchParams.get('smiles'), long, 'not cut at 200 characters like a sentence');
  assert.deepEqual(W.urls(W.plan('50-78-3', G)).map(([s]) => s), ['openalex', 'wikipedia', 'pubchem', 'github'], 'a wrong check digit is not a CAS number');
  assert.match(W.SOURCES.pubchem.home(ASPIRIN), /&input_type=smiles$/);
  assert.doesNotMatch(W.SOURCES.pubchem.home('aspirin'), /input_type/);
});

test('parse: each source becomes the same shape; bad JSON gives nothing', () => {
  const oa = W.parse('openalex', { results: [{ id: 'https://openalex.org/W1', doi: 'https://doi.org/10.1000/ABC', display_name: 'Aspirin <i>in</i> water', publication_year: 2020, cited_by_count: 99, primary_location: { source: { display_name: 'J. Chem.' } } }, { id: '', display_name: '' }] });
  assert.equal(oa.length, 1);
  assert.deepEqual([oa[0].title, oa[0].url, oa[0].doi, oa[0].snippet], ['Aspirin in water', 'https://doi.org/10.1000/abc', '10.1000/abc', 'J. Chem. · 2020']);
  const cr = W.parse('crossref', { message: { items: [{ DOI: '10.2/X', title: ['Electrolytes'], 'container-title': ['Nature'], issued: { 'date-parts': [[2019]] }, 'is-referenced-by-count': 5 }] } });
  assert.equal(cr[0].url, 'https://doi.org/10.2/x');
  const wz = W.parse('wikipedia-zh', { query: { pages: [{ title: '乙酰水杨酸', index: 1, extract: '一种药物。', langlinks: [{ lang: 'en', title: 'Aspirin' }] }] } });
  assert.equal(wz[0].url, 'https://zh.wikipedia.org/wiki/%E4%B9%99%E9%85%B0%E6%B0%B4%E6%9D%A8%E9%85%B8');
  assert.equal(wz[0].source, 'wikipedia');
  assert.equal(W.bridge({ query: { pages: [{ title: 'b', index: 2, langlinks: [{ title: 'Second' }] }, { title: 'a', index: 1, langlinks: [{ title: 'Aspirin' }] }] } }), 'Aspirin');
  assert.equal(W.bridge({}), '');
  const pc = W.parse('pubchem', { PropertyTable: { Properties: [{ CID: 2244, Title: 'Aspirin', MolecularFormula: 'C9H8O4', MolecularWeight: '180.16' }] } });
  assert.equal(pc[0].url, 'https://pubchem.ncbi.nlm.nih.gov/compound/2244');
  assert.match(pc[0].snippet, /C9H8O4 · 180\.16 g\/mol/);
  const one = (c) => W.parse('pubchem', { PropertyTable: { Properties: [c] } });
  assert.equal(one({ CID: 2244, Title: 'Aspirin', MolecularFormula: 'C9H8O4', SMILES: 'CC(=O)OC1=CC=CC=C1C(=O)O' })[0].smiles, 'CC(=O)OC1=CC=CC=C1C(=O)O', 'the SMILES is kept for the links on this site');
  assert.equal(one({ CID: 23925, Title: 'Iron', MolecularFormula: 'Fe', SMILES: '[Fe]' })[0].smiles, '', 'a single atom is not a molecule to open');
  assert.deepEqual(one({ CID: 0 }), [], 'CID 0 is how PubChem says it does not know a structure');
  const gh = W.parse('github', { items: [{ full_name: 'pyscf/pyscf', html_url: 'https://github.com/pyscf/pyscf', description: 'Python SCF', stargazers_count: 1500, language: 'Python' }, { full_name: 'evil', html_url: 'javascript:alert(1)' }] });
  assert.equal(gh.length, 1, 'only github.com addresses');
  assert.equal(gh[0].meta, '★ 1500 · Python');
  const tricky = W.parse('github', { items: [{ full_name: 'a/b', html_url: 'https://github.com/a/b', description: '<scr<script>ipt>x &amp;lt;b&amp;gt; <b>bold</b> 1 &lt; 2' }] });
  assert.equal(tricky[0].snippet, 'x &lt;b&gt; bold 1 2', 'no tags or angle brackets survive; &amp;lt; decodes once');
  for (const s of ['openalex', 'crossref', 'wikipedia', 'pubchem', 'github', 'nope']) { assert.deepEqual(W.parse(s, null), []); assert.deepEqual(W.parse(s, { results: 'x', items: 3 }), []); }
});

test('rank: title matches first, exact names on top, duplicates merged, at most three per source up top', () => {
  const p = W.plan('aspirin', G);
  const r = W.rank([
    { source: 'openalex', title: 'A study of something else', url: 'https://doi.org/10.1/a', doi: '10.1/a', signal: 3, pos: 0 },
    { source: 'openalex', title: 'Aspirin and platelets', url: 'https://doi.org/10.1/b', doi: '10.1/b', signal: 2, pos: 1 },
    { source: 'crossref', title: 'Aspirin and platelets', url: 'https://doi.org/10.1/B', doi: '10.1/b', signal: 0, pos: 4 },
    { source: 'pubchem', title: 'Aspirin', url: 'https://pubchem.ncbi.nlm.nih.gov/compound/2244', signal: 2, pos: 0 },
  ], p);
  assert.equal(r[0].source, 'pubchem', 'exact compound name first');
  assert.equal(r.filter((x) => x.doi === '10.1/b').length, 1, 'same DOI once');
  assert.ok(!r.some((x) => x.doi === '10.1/a'), 'nothing in common with the query: dropped');
  const many = Array.from({ length: 6 }, (_, i) => ({ source: 'github', title: `aspirin-${i}`, url: `https://github.com/a/${i}`, signal: 1, pos: i }));
  const mixed = W.rank([...many, { source: 'wikipedia', title: 'Aspirin tablets', url: 'https://en.wikipedia.org/wiki/Aspirin_tablets', signal: 0.6, pos: 2 }], p, { limit: 4 });
  assert.deepEqual(mixed.map((x) => x.source), ['github', 'github', 'github', 'wikipedia']);
});

test('catalogue: a web result that is already in the catalogue is marked', () => {
  const index = W.catalogIndex([{ id: 'x1', url: 'https://www.github.com/pyscf/pyscf/' }, { id: 'x2', url: 'https://doi.org/10.1/ABC' }]);
  assert.equal(W.inCatalog({ url: 'https://github.com/pyscf/pyscf' }, index).id, 'x1');
  assert.equal(W.inCatalog({ url: 'http://doi.org/10.1/abc' }, index).id, 'x2');
  assert.equal(W.inCatalog({ url: 'https://github.com/other/repo' }, index), null);
  assert.equal(W.normURL('not a url'), '');
  const ranked = W.rank([{ source: 'github', title: 'pyscf/pyscf', url: 'https://github.com/pyscf/pyscf', signal: 2, pos: 0 }], W.plan('pyscf', G), { index });
  assert.equal(ranked[0].catalog.id, 'x1');
});

// ── 输入的是不是一个分子 ──────────────────────────────────────────────────
// 首页怎么问：先看写法（structure），再查站内名单（lookup，不联网），最后 molecule() 决定要不要当第一条。
const known = async (q, more = {}) => { const shape = W.structure(q); return W.molecule(q, { shape, found: shape && shape.kind !== 'cas' ? null : await W.lookup(q, M), ...more }); };
// 站内索引的真实得分：HF、LDA 在这个站上首先是方法
const site = (() => {
  const S = require('../public/search/site-search.js'), w = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../public/search/site-index-zh.js', import.meta.url), 'utf8'), w);
  const index = S.prepare(w.window.MOLASTRIA_SITE_INDEX);
  return (q) => { const [r] = S.search(index, q, { lang: 'zh', terms: box.window.MolAstriaTerms, limit: 1 }); return r?.hit === 'title' ? r.score : 0; };
})();

test('structure: a SMILES, InChI, InChIKey or CAS number is recognised by how it is written', () => {
  for (const q of [ASPIRIN, 'CN1C=NC2=C1C(=O)N(C(=O)N2C)C', 'c1ccccc1', 'C1CCCCC1', 'O=C=O', '[Na+].[Cl-]', 'CC#N', 'F/C=C/F', 'C[C@@H](O)/C=C/C(=O)O', 'CCCCCC', 'CCN(CC)CC', 'C12C3C4C1C5C2C3C45', '[C-]#[O+]', '[O-][N+](=O)c1ccccc1', 'C1CC%10CC1CC%10', 'BrC1=CC=CC=C1']) assert.deepEqual(W.structure(q), { kind: 'smiles', value: q }, q);
  assert.deepEqual(W.structure('InChI=1S/C9H8O4/c1-6(10)13-8-5-3-2-4-7(8)9(11)12/h2-5H,1H3,(H,11,12)').formula, 'C9H8O4');
  assert.deepEqual(W.structure(' InChIKey=BSYNRYMUTXBXSQ-UHFFFAOYSA-N '), { kind: 'inchikey', value: 'BSYNRYMUTXBXSQ-UHFFFAOYSA-N' });
  for (const q of ['7732-18-5', 'CAS 7732-18-5', 'CAS号：7732-18-5', 'cas no. 7732-18-5']) assert.deepEqual(W.structure(q), { kind: 'cas', value: '7732-18-5' }, q);
});

test('structure: abbreviations, formulas, bonds, keywords, numbers and broken input are not structures', () => {
  for (const q of ['', 'C', 'CO', 'CCO', 'SCF', 'FCI', 'CNN', 'NBO', 'PINN', 'SPIN', 'COF', 'CO2', 'C60', 'C11', 'S1', 'N2O2', 'C2NO2', 'B3LYP', '6-31G(d)', 'CCSD(T)', 'cc-pVTZ', 'p53', '1715', '7.26', '2024', '2024-12-2', '50-78-3',
    'C=O', 'C=C', 'C#N', 'C-O-C', 'O-H', 'P=NP', 'POP=NBO', 'SCF=(XQC)', 'C#', 'C++', 'I/O', 'S/N', 'Co(III)', 'B(C6F5)3', 'C(CF3)3', 'CF3SO3', 'COF-505', 'PCN-222', 'PF6-', 'Pbcn', 'SO(3)', 'O(N)', '[1]', '[ref]', '[Cu]', '[R1]CC',
    'CC(=O', 'c1ccccc', 'C==C', '(', '[a-z', '\\', '*', '"', '<b>', '?', '10.1021/acs.jctc.5b00001', 'https://doi.org/10.1/x', `C1CC1${'C'.repeat(1500)}`, 'benzene', '过渡态', null, undefined]) assert.equal(W.structure(q), null, String(q).slice(0, 40));
});

test('ordinary queries are not turned into molecules, whatever PubChem calls by that name', async () => {
  const words = ['DFT', 'dft', 'TDDFT', 'NMR', 'IR', 'NOE', 'MOF', 'COF', 'orca', 'ORCA', 'xtb', 'xTB', 'VASP', 'Gaussian', 'CP2K', 'LAMMPS', 'PySCF', 'Multiwfn', 'Psi4', 'RDKit', 'UMA', 'MACE', 'NequIP', 'basis set', '基组', '过渡态', 'transition state',
    'SCF', 'SCF 不收敛', 'CI', 'FCI', 'CCSD(T)', 'MP2', 'CASSCF', 'DMRG', 'B3LYP', 'PBE0', 'GGA', 'M06-2X', 'HOMO', 'HOMO-LUMO gap', 'NBO', 'NCI', 'NICS', 'SPIN', 'PBC', 'BCC', 'FCC', 'SOC', 'ISC', 'ICP', 'PCM', 'QM/MM', 'AIMD', 'MD', 'CNN', 'PINN', 'GNN', 'S1', 'T1', 'C2', 'C2v', 'Td', 'P1', 'p53',
    '1715', '7.26 ppm', '2024', '红外', '红外光谱怎么看', '核磁共振', '分子动力学', '机器学习', '力场', '溶剂化', '电解液', '催化', '声子', '隧穿', 'phonon', 'entropy', 'catalyst', 'solvation', 'band gap', 'force field', 'machine learning', 'water dimer', 'hydrogen bond',
    'amino acid', '氨基酸', 'vitamin', '维生素', 'sugar', '糖', 'Pd', 'Cu', 'iron', 'gold', 'zinc', 'argon', 'graphene', 'PubChem', '从哪里开始'];
  assert.ok(words.length > 60);
  // PubChem 对这些词的真实回答（2026-12-23 问的）：什么词都找得到一个同名的化合物
  const pub = { DFT: ['Diphenylthiourea', 'C13H12N2S'], MOF: ['Mometasone Furoate', 'C27H30Cl2O6'], COF: ['Trifluoroacetonyl coenzyme A', 'C24H37F3N7O17P3S'], UMA: ["Uridine-5'-Diphosphate-N-Acetylmuramoyl-L-Alanine", 'C23H36N4O20P2'], CNN: ['Diazomethane', 'CH2N2'], SPIN: ['Carbendazim', 'C9H9N3O2'], catalyst: ['Bode Catalyst 3', 'C14H18ClN3'], IR: ['Iridium', 'Ir'], iron: ['Iron', 'Fe'], gold: ['Gold', 'Au'], graphene: ['Carbon', 'C'] };
  for (const q of words) {
    const [Title, MolecularFormula] = pub[q] || ['Something Else', 'C6H6'];
    const [row] = W.parse('pubchem', { PropertyTable: { Properties: [{ CID: 1, Title, MolecularFormula, SMILES: 'C1=CC=CC=C1', IUPACName: 'x' }] } });
    assert.equal(await known(q), null, q);
    assert.equal(await known(q, { pub: { ...row, asked: q.toLowerCase() } }), null, `${q} with PubChem's ${Title}`);
  }
});

test('names, formulas and identifiers the built-in list knows are the molecule, in both languages and without a request', async () => {
  const expect = { aspirin: ['aspirin', '阿司匹林', 'C9H8O4'], 阿司匹林: ['aspirin', '阿司匹林', 'C9H8O4'], ASPIRIN: ['aspirin', '阿司匹林', 'C9H8O4'], 'CAS 50-78-2': ['aspirin', '阿司匹林', 'C9H8O4'], water: ['water', '水', 'H2O'], benzene: ['benzene', '苯', 'C6H6'], 苯: ['benzene', '苯', 'C6H6'], CO2: ['carbon dioxide', '二氧化碳', 'CO2'], 咖啡因: ['caffeine', '咖啡因', 'C8H10N4O2'], THF: ['tetrahydrofuran', '四氢呋喃', 'C4H8O'],
    CCO: ['ethanol', '乙醇', 'C2H6O'], 氯化钠: ['sodium chloride', '氯化钠', 'NaCl'], ammonia: ['ammonia', '氨', 'NH3'],
    'NH4+': ['ammonium', '铵离子', 'NH4+'], acetate: ['acetate', '乙酸根', 'C2H3O2-'], superoxide: ['superoxide', '超氧根', 'O2-'], carbonate: ['carbonate', '碳酸根', 'CO3-2'] };
  for (const [q, [name, zh, formula]] of Object.entries(expect)) {
    const m = await known(q, { top: site(q) });
    assert.deepEqual([m?.name, m?.zh, m?.formula, m?.first, m?.pick], [name, zh, formula, true, false], q);
    assert.ok(m.smiles && m.q === q);
  }
  const isomers = await known('二甲苯');
  assert.deepEqual([isomers.formula, isomers.pick, isomers.smiles], ['C8H10', true, ''], 'three isomers: opened first, chosen there');
});

test('HF and LDA are methods first on this site: the molecule comes after the chapters', async () => {
  for (const q of ['HF', 'LDA', 'lda', 'met', 'pro']) assert.equal((await known(q, { top: site(q) }))?.first, false, q);
  for (const q of ['KOH', 'DMSO', 'dmso', 'thf', 'urea', 'NaCl']) assert.equal((await known(q, { top: site(q) }))?.first, true, q);
});

test('a name only PubChem knows: its main name counts; an alias only when there is nothing else to show', () => {
  const row = (Title, more = {}) => ({ ...W.parse('pubchem', { PropertyTable: { Properties: [{ CID: 5, Title, MolecularFormula: 'C8H9NO2', SMILES: 'CC(=O)NC1=CC=C(C=C1)O', IUPACName: 'N-(4-hydroxyphenyl)acetamide', ...more }] } })[0] });
  assert.equal(W.molecule('remdesivir', { pub: { ...row('Remdesivir'), asked: 'remdesivir' }, top: 90 }).name, 'Remdesivir');
  assert.equal(W.molecule('ibuprofen', { pub: row('Ibuprofen, (+-)-') }).alias, false);
  assert.equal(W.molecule('瑞德西韦', { pub: { ...row('Remdesivir'), asked: 'Remdesivir' } }).q, 'Remdesivir', 'found through the English name: that is what the molecule page is given');
  assert.equal(W.molecule('tylenol', { pub: row('Acetaminophen') }), null, 'only an alias, and there are other results');
  assert.equal(W.molecule('tylenol', { pub: row('Acetaminophen'), alone: true }).alias, true, 'nothing else: shown, and said to be an alias');
  assert.equal(W.molecule('focus', { pub: row('Cycloxydim'), alone: true }), null, 'short words are aliases of everything');
  assert.equal(W.molecule('gold', { pub: row('Gold', { MolecularFormula: 'Au' }) }), null);
});

test('a structure is always the molecule: named by PubChem when it can, and its row leads the web results', () => {
  const p = W.plan(ASPIRIN, G), rows = W.parse('pubchem', { PropertyTable: { Properties: [{ CID: 2244, Title: 'Aspirin', MolecularFormula: 'C9H8O4', SMILES: 'CC(=O)OC1=CC=CC=C1C(=O)O' }] } });
  assert.deepEqual(W.rank(rows, p).map((r) => r.title), ['Aspirin'], 'the title shares no word with a SMILES and is kept all the same');
  const before = W.molecule(ASPIRIN, { shape: p.structure }), after = W.molecule(ASPIRIN, { shape: p.structure, pub: rows[0] });
  assert.deepEqual([before.name, before.smiles, before.first], ['', ASPIRIN, true]);
  assert.deepEqual([after.name, after.formula, after.smiles], ['Aspirin', 'C9H8O4', ASPIRIN], 'the SMILES stays as it was pasted');
  assert.equal(W.here(ASPIRIN), `molecule/index.html?q=${encodeURIComponent(ASPIRIN)}`);
  assert.equal(new URL(W.here('a&b #1'), 'https://x/').searchParams.get('q'), 'a&b #1');
});
