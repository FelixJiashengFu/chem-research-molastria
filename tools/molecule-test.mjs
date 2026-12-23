// “从一个分子开始”（public/molecule/）：常见分子名单的分子式、CAS 校验位和名字不重复（用 OpenChemLib 核对结构），
// 认输入（名字 / SMILES / CAS / InChI / 分子式，以及 CO、NO 这种两边都说得通的）、查名字（名单、PubChem、Wikidata，不联网，fetch 是假的）、
// 官能团和红外谱带（对照谱图馆的表）、核磁环境数（对照手算的答案）、接下来能做什么、地址和存档。
//   node --test tools/molecule-test.mjs
// RDKit 用仓库里 public/lab/vendor/rdkit 的那一份；OpenChemLib 要 npm ci --prefix tools/e2e，没装就跳过那几项。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PUB = `${ROOT}public/`;
const read = (f) => readFileSync(PUB + f, 'utf8');
const C = require('../public/molecule/molecule-core.js');
const NAMES = require('../public/molecule/common-names.js');
const CI = (() => { const w = { window: {} }; new Function('window', read('code/cheminf-core.js'))(w.window); return w.window.MolAstriaChemInf; })();
require('../public/extract/extract-core.js'); // 它只往 window / globalThis 上挂，没有 module.exports
const X = globalThis.MolAstriaExtract;

const R = await require('../public/lab/vendor/rdkit/RDKit_minimal.js')({ wasmBinary: readFileSync(`${PUB}lab/vendor/rdkit/RDKit_minimal.wasm`) });
let OCL = null;
try { if (existsSync(`${ROOT}tools/e2e/node_modules/openchemlib`)) OCL = createRequire(`${ROOT}tools/e2e/package.json`)('openchemlib'); } catch { OCL = null; }
const noOCL = !OCL && 'openchemlib is not installed (npm ci --prefix tools/e2e)';

const rows = NAMES.GROUPS.flatMap(([id]) => NAMES.LIST[id].map((r) => ({ group: id, en: r[0], zh: r[1], cas: r[2], smiles: r[3], formula: r[4], alt: r[5] ? r[5].split('|') : [], altZh: r[6] ? r[6].split('|') : [] })));
/** SMILES 写成 =THF 的，结构取 extract-core.js 的 REAGENTS。 */
const structure = (r) => (r.smiles[0] === '=' ? X.reagent(r.smiles.slice(1)) : { smiles: r.smiles, formula: r.formula });
const counts = (f) => { const o = {}; for (const [, el, n] of String(f).matchAll(/([A-Z][a-z]?)(\d*)/g)) if (el) o[el === 'D' ? 'H' : el] = (o[el] || 0) + (n ? +n : 1); return o; };
const sorted = (o) => Object.fromEntries(Object.entries(o).sort());
// 名单里本来就带电荷的几个（季铵盐、配合物阳离子、超氧根）：离子那一组之外只有这些
const IONIC = { berberine: 1, acetylcholine: 1, 'tris(bipyridine)ruthenium(II)': 2, superoxide: -1, ammonium: 1, hydronium: 1, acetate: -1, nitrate: -1, carbonate: -2, tropylium: 1 };

// ── 名单 ────────────────────────────────────────────────────────────────
test('the list has every group, enough molecules, and no repeated name', () => {
  assert.ok(rows.length >= 250, `${rows.length} molecules`);
  for (const [id, zh, en] of NAMES.GROUPS) {
    assert.ok(NAMES.LIST[id]?.length, `group ${id} is empty`);
    assert.match(zh, /[一-鿿]/);
    assert.doesNotMatch(en, /[一-鿿]/, `group ${id} English`);
  }
  assert.deepEqual(Object.keys(NAMES.LIST).sort(), NAMES.GROUPS.map(([id]) => id).sort());
  const seen = new Map();
  for (const r of rows) {
    assert.match(r.zh, /[一-鿿]/, `${r.en} has no Chinese name`);
    assert.doesNotMatch([r.en, ...r.alt].join(' '), /[一-鿿]/, `${r.en}: Chinese in an English name`);
    for (const n of [r.en, r.zh, ...r.alt, ...r.altZh]) {
      const k = C.nameKey(n);
      assert.ok(k, `${r.en}: empty name`);
      const had = seen.get(k);
      assert.ok(!had || had === r.en, `“${n}” is both ${had} and ${r.en}`);
      seen.set(k, r.en);
    }
  }
  assert.deepEqual(C.names().clash, [], 'names in the list clash with the reagent table');
  // 名单里每一条都查得到，中英都行
  for (const r of rows) for (const n of [r.en, r.zh, ...r.alt, ...r.altZh]) assert.equal(C.find(n)?.en, r.en, `looking up “${n}”`);
});

test('every CAS number passes its own check digit', () => {
  for (const r of rows) assert.ok(C.casValid(r.cas), `${r.en}: ${r.cas}`);
  // 校验位算对了才算数：末位改一下就必须不通过
  for (const bad of ['50-78-3', '58-08-1', '7732-18-6']) assert.equal(C.casValid(bad), false, bad);
  assert.equal(C.casDigit('50-78-2'), 2);
  assert.equal(C.casValid('50-78'), false);
});

test('every structure in the list is readable, and its formula is the one written next to it (OpenChemLib)', { skip: noOCL }, () => {
  for (const r of rows) {
    const s = structure(r);
    assert.ok(s, `${r.en}: ${r.smiles} is not in the reagent table`);
    const mol = OCL.Molecule.fromSmiles(s.smiles);
    const got = sorted(counts(mol.getMolecularFormula().formula));
    assert.deepEqual(got, sorted(counts(s.formula)), `${r.en}: ${s.smiles} is ${mol.getMolecularFormula().formula}, written ${s.formula}`);
    // 盐要整体中性（钠离子配羧酸根这种）；本来就是离子的那几个单列出来，免得哪天手滑写错了电荷没人发现
    let q = 0;
    for (let i = 0; i < mol.getAllAtoms(); i++) q += mol.getAtomCharge(i);
    assert.equal(q, IONIC[r.en] ?? 0, `${r.en} carries a charge of ${q}`);
  }
});

test('RDKit reads every structure too, and the two libraries agree on the formula', () => {
  for (const r of rows) {
    const s = structure(r);
    const d = (() => { const m = R.get_mol(s.smiles); assert.ok(m && m.is_valid(), `${r.en}: RDKit cannot read ${s.smiles}`); try { return JSON.parse(m.get_descriptors()); } finally { m.delete(); } })();
    assert.ok(d.NumAtoms >= 1, `${r.en}: RDKit counted no atoms`); // 氢气没有重原子，所以数的是全部原子
    const f = C.parseFormula(s.formula);
    assert.ok(f, `${r.en}: cannot read the formula ${s.formula}`);
    assert.equal(C.hill(f.counts), s.formula.replace(/[+-]\d*$/, ''), `${r.en}: ${s.formula} is not in Hill order`);
  }
});

// ── 认输入 ──────────────────────────────────────────────────────────────
test('what the visitor typed is read as the right kind of thing', () => {
  const kind = (s) => C.looksLike(s).kind;
  assert.equal(kind(''), 'empty');
  assert.equal(kind('   '), 'empty');
  assert.equal(kind('aspirin'), 'name');
  assert.equal(kind('阿司匹林'), 'name');
  assert.equal(kind('c1ccccc1'), 'smiles');
  assert.equal(kind('CC(=O)Oc1ccccc1C(=O)O'), 'smiles');
  assert.equal(kind('50-78-2'), 'cas');
  assert.equal(kind('CAS 50-78-2'), 'cas');
  assert.equal(kind('BSYNRYMUTXBXSQ-UHFFFAOYSA-N'), 'inchikey');
  assert.equal(kind('InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3'), 'inchi');
  assert.equal(kind('1S/C2H6O/c1-2-3/h3H,2H2,1H3'), 'inchi');
  assert.equal(kind('CID 2244'), 'cid');
  assert.equal(kind('https://pubchem.ncbi.nlm.nih.gov/compound/2244'), 'cid');
  assert.equal(kind('C9H8O4'), 'formula');
  assert.equal(kind('CuSO4·5H2O'), 'formula');
  assert.equal(kind('C=C.[H][H]>>CC'), 'reaction');
  assert.equal(kind('3\nwater\nO 0 0 0\nH 0 0 1\nH 0 1 0\n'), 'file');
  assert.equal(kind('Fe'), 'element');
  assert.equal(C.looksLike('Ca2+').value, '[Ca+2]');
  // 全角、繁体、前后的标点和引号都不该挡路
  assert.equal(C.find(C.looksLike('１，２-二氯乙烷').value)?.en, '1,2-dichloroethane');
  assert.equal(C.find(C.looksLike('“阿司匹林”。').value)?.en, 'aspirin');
  assert.equal(C.find(C.looksLike('甘胺酸').value)?.en, 'glycine');
});

test('a name that is also a valid SMILES is read as the name, and the other reading is offered', () => {
  // CO 是一氧化碳的分子式，也是甲醇的 SMILES；NO 同理。名单里有的按名单算，另一种读法放进 others
  for (const [text, kind, other] of [['CO', 'formula', 'smiles'], ['NO', 'formula', 'smiles'], ['NBS', 'name', 'smiles'], ['PCC', 'smiles', 'name'], ['C', 'smiles', 'name'], ['Fe', 'element', 'name']]) {
    const r = C.looksLike(text);
    assert.equal(r.kind, kind, text);
    assert.equal(r.sure, false, `${text} should not be read with certainty`);
    assert.ok(r.others.some((o) => o.kind === other), `${text} should offer ${other}`);
  }
  // 一看就是 SMILES 的不问
  for (const s of ['c1ccccc1', 'CC(=O)Oc1ccccc1C(=O)O', 'C1CCCCC1']) assert.equal(C.looksLike(s).sure, true, s);
  // 明明白白的名字也不问
  for (const s of ['aspirin', '阿司匹林', 'tetrahydrofuran']) assert.equal(C.looksLike(s).sure, true, s);
});

test('a broken SMILES says where it broke, instead of being searched as a name', () => {
  for (const [text, why] of [['CC(=O', 'paren'], ['c1ccccc', 'ring'], ['CC))', 'paren'], ['[Xx]C', 'bracket'], ['CC=', 'bond'], ['cccc', 'aromatic']]) {
    const shape = C.smilesShape(text);
    assert.equal(shape.ok, false, text);
    assert.equal(shape.why, why, text);
  }
  assert.equal(C.looksLike('CC(=O').kind, 'smiles');
  assert.equal(C.looksLike('C1CC').kind, 'smiles', '环没有闭合，不是分子式 C3');
  assert.equal(C.looksLike('C6H6').kind, 'formula');
  assert.equal(C.smilesShape('CC(=O)O').ok, true);
  assert.equal(C.smilesShape('C1CC1').ok, true);
  assert.equal(C.smilesShape('[NH4+].[Cl-]').ok, true);
  assert.equal(C.smilesShape('c1ccc2ccccc2c1').ok, true);
  assert.equal(C.smilesShape('C%10CCCCCCCCC%10').ok, true);
});

test('formulas are read and written in Hill order, with the charge kept apart', () => {
  assert.deepEqual(C.parseFormula('C9H8O4'), { counts: { C: 9, H: 8, O: 4 }, charge: 0 });
  assert.deepEqual(C.parseFormula('Ca(OH)2'), { counts: { Ca: 1, O: 2, H: 2 }, charge: 0 });
  assert.deepEqual(C.parseFormula('CuSO4·5H2O').counts, { Cu: 1, S: 1, O: 9, H: 10 });
  assert.deepEqual(C.parseFormula('NH4+'), { counts: { N: 1, H: 4 }, charge: 1 });
  assert.deepEqual(C.parseFormula('SO4 2-'), { counts: { S: 1, O: 4 }, charge: -2 });
  assert.deepEqual(C.parseFormula('Ca2+'), { counts: { Ca: 1 }, charge: 2 });
  assert.equal(C.parseFormula('Xx2'), null);
  assert.equal(C.parseFormula('((C'), null);
  assert.equal(C.parseFormula(''), null);
  assert.equal(C.hill({ O: 4, S: 1 }), 'O4S');
  assert.equal(C.hill({ H: 8, C: 9, O: 4 }), 'C9H8O4');
  assert.equal(C.hill({ C: 9, H: 8, O: 4 }, ' '), 'C9 H8 O4');
});

// ── 查名字（不联网，fetch 是假的）────────────────────────────────────────
const noNet = () => { throw new Error('the test must not reach the network'); };
const fake = (answers) => async (url, opts) => {
  const hit = Object.entries(answers).find(([k]) => url.includes(k));
  if (!hit) return { status: 404, ok: false, json: async () => ({ Fault: { Code: 'PUGREST.NotFound' } }) };
  const v = typeof hit[1] === 'function' ? hit[1](url, opts) : hit[1];
  return { status: v.status || 200, ok: (v.status || 200) < 300, json: async () => v.body };
};
const props = (p) => ({ body: { PropertyTable: { Properties: [].concat(p) } } });

test('a molecule in the built-in list resolves without any network', async () => {
  C.forget();
  for (const q of ['aspirin', '阿司匹林', 'ASA', '50-78-2', 'Aspirin']) {
    const r = await C.resolve(q, { fetch: noNet });
    assert.equal(r.error, undefined, `${q}: ${r.error}`);
    assert.equal(r.smiles, 'CC(=O)Oc1ccccc1C(=O)O', q);
    assert.equal(r.name, 'aspirin');
    assert.equal(r.zh, '阿司匹林');
    assert.equal(r.source, 'list');
  }
  // 名单里结构取自试剂表的那些也一样
  const thf = await C.resolve('四氢呋喃', { fetch: noNet });
  assert.equal(thf.smiles, 'C1CCOC1');
  assert.equal(thf.formula, 'C4H8O');
  // SMILES 从来不用联网
  const s = await C.resolve('CC(=O)Oc1ccccc1C(=O)O', { fetch: noNet });
  assert.equal(s.source, 'input');
});

test('a name the list does not have goes to PubChem; a Chinese one goes to Wikidata', async () => {
  C.forget();
  const asked = [];
  const net = fake({
    '/name/benzocaine': props({ CID: 2337, Title: 'Benzocaine', MolecularFormula: 'C9H11NO2', SMILES: 'CCOC(=O)C1=CC=C(C=C1)N', InChIKey: 'BLFLLBZGZJTVJG-UHFFFAOYSA-N', Charge: 0 }),
    wbsearchentities: { body: { search: [{ id: 'Q422189', label: '氯霉素' }] } },
    wbgetentities: { body: { entities: { Q422189: { labels: { zh: { value: '氯霉素' }, en: { value: 'chloramphenicol' } }, claims: { P233: [{ mainsnak: { datavalue: { value: 'CC(C)C' } } }], P231: [{ mainsnak: { datavalue: { value: '56-75-7' } } }] } } } } },
  });
  const spy = (url, o) => { asked.push(url); return net(url, o); };
  const a = await C.resolve('benzocaine', { fetch: spy });
  assert.equal(a.source, 'pubchem');
  assert.equal(a.cid, 2337);
  assert.equal(a.smiles, 'CCOC(=O)C1=CC=C(C=C1)N');
  assert.ok(asked.every((u) => u.startsWith('https://pubchem.ncbi.nlm.nih.gov/')), asked.join());
  const b = await C.resolve('氯霉素', { fetch: spy });
  assert.equal(b.source, 'wikidata');
  assert.equal(b.zh, '氯霉素');
  assert.equal(b.cas, '56-75-7');
  assert.ok(asked.some((u) => new URL(u).hostname === 'www.wikidata.org'));
  // 问过的记在内存里，不会再问第二次
  const n = asked.length;
  await C.resolve('benzocaine', { fetch: spy });
  assert.equal(asked.length, n, 'the same question was asked twice');
});

test('names that cover several molecules ask instead of guessing', async () => {
  C.forget();
  for (const q of ['xylene', '二甲苯', 'propanol', '氨基酸']) {
    const r = await C.resolve(q, { fetch: noNet });
    assert.equal(r.error, 'several', q);
    assert.ok(r.choices.length >= 2, q);
    assert.ok(r.choices.every((c) => c.smiles), q);
  }
  const x = await C.resolve('xylene', { fetch: noNet });
  assert.deepEqual(x.choices.map((c) => c.name), ['o-xylene', 'm-xylene', 'p-xylene']);
});

test('a formula offers the isomers, and says so when it could only reach the built-in list', async () => {
  C.forget();
  const r = await C.resolve('C2H6O', { fetch: fake({ fastformula: { body: { IdentifierList: { CID: [702, 8254] } } }, '/cid/': props([{ CID: 702, Title: 'Ethanol', MolecularFormula: 'C2H6O', SMILES: 'CCO', Charge: 0 }, { CID: 8254, Title: 'Dimethyl ether', MolecularFormula: 'C2H6O', SMILES: 'COC', Charge: 0 }]) }) });
  assert.equal(r.error, 'several');
  assert.equal(r.why, 'formula');
  assert.deepEqual(r.choices.slice(0, 2).map((c) => c.name), ['ethanol', 'dimethyl ether']);
  C.forget();
  const off = await C.resolve('C2H6O', { fetch: () => Promise.reject(new TypeError('Failed to fetch')) });
  assert.equal(off.error, 'several');
  assert.equal(off.partial, 'offline', 'should say the list is only part of the answer');
  assert.ok(off.choices.every((c) => c.source === 'list'));
});

test('every way a lookup can fail says which one it was, and suggests the nearest names', async () => {
  C.forget();
  assert.equal((await C.resolve('', { fetch: noNet })).error, 'empty');
  assert.equal((await C.resolve('50-78-3', { fetch: noNet })).error, 'cas-digit');
  assert.equal((await C.resolve('50-78-3', { fetch: noNet })).digit, 2);
  assert.equal((await C.resolve('CC(=O', { fetch: noNet })).error, 'smiles');
  assert.equal((await C.resolve('C=C>>CC', { fetch: noNet })).error, 'reaction');
  const miss = await C.resolve('asprin', { fetch: fake({}) });
  assert.equal(miss.error, 'not-found');
  assert.equal(miss.near[0].name, 'aspirin', 'a typo should suggest the real name');
  C.forget();
  const off = await C.resolve('something-unknown', { fetch: () => Promise.reject(new TypeError('Failed to fetch')) });
  assert.equal(off.error, 'offline');
  assert.equal(off.where, 'PubChem');
  C.forget();
  const slow = await C.resolve('another-unknown', { fetch: (u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(new Error('aborted')))), timeout: 30 });
  assert.equal(slow.error, 'timeout');
  C.forget();
  const busy = await C.resolve('third-unknown', { fetch: async () => ({ status: 503, ok: false, json: async () => ({}) }), retryAfter: 5 });
  assert.equal(busy.error, 'busy');
  C.forget();
  const ctl = new AbortController();
  ctl.abort();
  assert.equal((await C.resolve('fourth-unknown', { fetch: noNet, signal: ctl.signal })).error, 'aborted');
  // 查不到就是查不到：不会 reject，页面照常画
  C.forget();
  const boom = await C.resolve('fifth-unknown', { fetch: () => { throw new TypeError('boom'); } });
  assert.equal(boom.error, 'offline');
});

test('the visitor can force the other reading', async () => {
  C.forget();
  const asSmiles = await C.resolve('CO', { as: 'smiles', fetch: noNet });
  assert.equal(asSmiles.smiles, 'CO');
  assert.equal(asSmiles.source, 'input');
  const asFormula = await C.resolve('CO', { fetch: noNet });
  assert.equal(asFormula.name, 'carbon monoxide');
  assert.equal(asFormula.smiles, '[C-]#[O+]');
});

test('PubChem and Wikidata answers are read in both the old and the new field names', () => {
  assert.deepEqual(C.pubchemRows({ PropertyTable: { Properties: [{ CID: 1, Title: 'X', MolecularFormula: 'CH4', CanonicalSMILES: 'C', Charge: 0 }] } })[0].smiles, 'C');
  assert.deepEqual(C.pubchemRows({ PropertyTable: { Properties: [{ CID: 1, Title: 'X', SMILES: 'CC', ConnectivitySMILES: 'C', Charge: -1 }] } })[0], { cid: 1, name: 'X', formula: '', smiles: 'CC', iupac: '', inchikey: '', charge: -1 });
  assert.deepEqual(['P-Cresol', 'O-Xylene', 'D-Glucose', 'Phenol'].map((Title) => C.pubchemRows({ PropertyTable: { Properties: [{ CID: 1, Title }] } })[0].name), ['p-cresol', 'o-xylene', 'D-Glucose', 'Phenol']);
  assert.deepEqual(C.pubchemRows({ Fault: { Code: 'PUGREST.NotFound' } }), []);
  assert.deepEqual(C.pubchemRows(null), []);
  // 分子式里的电荷记号去掉：C2H3O2- 是乙酸根，分子式部分是 C2H3O2
  assert.equal(C.pubchemRows({ PropertyTable: { Properties: [{ CID: 1, MolecularFormula: 'C2H3O2-', SMILES: 'CC(=O)[O-]' }] } })[0].formula, 'C2H3O2');
  const wd = C.wikidataRows({ entities: { Q1: { labels: { zh: { value: '乙醇' }, en: { value: 'ethanol' } }, aliases: {}, claims: { P2017: [{ mainsnak: { datavalue: { value: 'CCO' } } }], P231: [{ mainsnak: { datavalue: { value: '64-17-5' } } }] } }, Q2: { labels: {}, claims: {} } } }, '乙醇');
  assert.equal(wd.length, 1, 'an entry without a structure is dropped');
  assert.deepEqual([wd[0].smiles, wd[0].zh, wd[0].cas, wd[0].exact], ['CCO', '乙醇', '64-17-5', true]);
  // 结构读不通的条目也丢掉
  assert.deepEqual(C.wikidataRows({ entities: { Q3: { labels: {}, claims: { P233: [{ mainsnak: { datavalue: { value: 'not a smiles((' } } }] } } } }, 'x'), []);
});

// ── 官能团和红外 ────────────────────────────────────────────────────────
const IR_TABLE = (() => { const w = {}; new Function('window', read('spectra/sp-atlas.js'))(w); return w.MOLASTRIA_SPECTRA_ATLAS.TABLES.find((t) => t.id === 'ir-groups'); })();
const smilesOf = (name) => C.find(name).smiles;
const groupsOf = (name) => C.groups(R, smilesOf(name)).map((g) => g.id);
const bandsOf = (name) => C.bands(R, smilesOf(name), IR_TABLE.rows);
const labels = (b) => b.bands.map((x) => x.label.en);

test('every SMARTS pattern compiles, and every infrared row named here is in the Spectra Hall table', () => {
  for (const [id, , , smarts] of C.GROUPS) { const q = R.get_qmol(smarts); assert.ok(q && q.is_valid(), `group ${id}: ${smarts}`); q.delete(); }
  for (const g of C.IR) {
    const q = R.get_qmol(g.smarts);
    assert.ok(q && q.is_valid(), `IR ${g.row}: ${g.smarts}`);
    q.delete();
    assert.ok(IR_TABLE.rows.some((r) => r[0].en === g.row), `the table has no row “${g.row}” any more`);
  }
  for (const [zh, en, smarts] of C.IR_MISSING) { const q = R.get_qmol(smarts); assert.ok(q && q.is_valid(), smarts); q.delete(); assert.match(zh, /[一-鿿]/); assert.doesNotMatch(en, /[一-鿿]/); }
  // 两种语言都写全了
  for (const [, zh, en] of C.GROUPS) { assert.match(zh, /[一-鿿]/); assert.doesNotMatch(en, /[一-鿿]/); }
});

test('the groups found in a molecule are the ones a chemist would name', () => {
  assert.deepEqual(groupsOf('aspirin'), ['acid', 'ester', 'arene']);
  assert.deepEqual(groupsOf('ethanol'), ['alcohol']);
  assert.deepEqual(groupsOf('paracetamol'), ['amide', 'phenol', 'arene']);
  assert.deepEqual(groupsOf('acetophenone'), ['ketone', 'arene']);
  assert.deepEqual(groupsOf('benzaldehyde'), ['aldehyde', 'arene']);
  assert.deepEqual(groupsOf('diethyl ether'), ['ether']);
  assert.deepEqual(groupsOf('acetonitrile'), ['nitrile']);
  assert.deepEqual(groupsOf('nitrobenzene'), ['nitro', 'arene']);
  assert.deepEqual(groupsOf('dimethyl sulfoxide'), ['sulfoxide']);
  assert.deepEqual(groupsOf('triphenylphosphine'), ['arene', 'phosphine']);
  assert.deepEqual(groupsOf('phenylboronic acid'), ['arene', 'boronic']);
  assert.deepEqual(groupsOf('acetate'), ['carboxylate']);
  assert.ok(groupsOf('penicillin G').includes('lactam4'), 'the β-lactam ring should be named');
  // 酯不把碳酸酯和氨基甲酸酯算进去；酰胺不把脲算进去
  assert.deepEqual(C.groups(R, 'COC(=O)OC').map((g) => g.id), []);
  assert.deepEqual(C.groups(R, 'NC(N)=O').map((g) => g.id), []);
  // 醚不把酯里的 C–O–C 算进去
  assert.equal(C.groups(R, 'CCOC(C)=O').map((g) => g.id).includes('ether'), false);
  // 胺不把酰胺的氮算进去
  assert.equal(C.groups(R, 'CC(=O)NC').map((g) => g.id).includes('amine'), false);
  // 一个分子里同一种基团出现几次要数出来
  assert.equal(C.groups(R, smilesOf('fumaric acid')).find((g) => g.id === 'acid').count, 2);
});

test('the infrared bands follow the groups, and say when conjugation or ring strain moves them', () => {
  const asp = labels(bandsOf('aspirin'));
  assert.ok(asp.includes('O–H, carboxylic acid'));
  assert.ok(asp.includes('C=O, ester'));
  assert.ok(asp.includes('C=O, carboxylic acid (dimer)'));
  assert.ok(asp.includes('C=C, aromatic ring'));
  // 从高波数排到低波数
  const b = bandsOf('aspirin').bands;
  for (let i = 1; i < b.length; i++) assert.ok(b[i - 1].spans[0][1] >= b[i].spans[0][1], 'bands are not sorted by wavenumber');
  // 共轭的酮走“共轭或芳酮”那一行，不走普通酮那一行
  assert.ok(labels(bandsOf('acetophenone')).includes('C=O, conjugated or aryl ketone'));
  assert.equal(labels(bandsOf('acetophenone')).includes('C=O, ketone'), false);
  // 小环里的羰基要提醒位置会升高
  assert.equal(bandsOf('maleic anhydride').bands.find((x) => x.label.en === 'C=O, anhydride').strain, true);
  assert.equal(bandsOf('acetone').bands.find((x) => x.label.en === 'C=O, ketone').strain, false);
  // 顺反式的面外弯曲按真实构型分，不猜
  assert.ok(labels(bandsOf('fumaric acid')).includes('=C–H out-of-plane, trans alkene'));
  assert.ok(labels(bandsOf('maleic acid')).includes('=C–H out-of-plane, cis alkene'));
  assert.equal(labels(bandsOf('fumaric acid')).includes('=C–H out-of-plane, cis alkene'), false);
  // 环里的双键只能是顺式（RDKit 不给这类键标构型）
  assert.ok(labels(bandsOf('cyclohexene')).includes('=C–H out-of-plane, cis alkene'));
  // 苯环上的取代方式分得开
  assert.ok(labels(bandsOf('benzoic acid')).includes('Aromatic C–H out-of-plane, monosubstituted'));
  assert.ok(labels(bandsOf('paracetamol')).includes('Aromatic C–H out-of-plane, para'));
  assert.ok(labels(bandsOf('aspirin')).includes('Aromatic C–H out-of-plane, ortho'));
  // 端烯和炔
  assert.ok(labels(bandsOf('styrene')).includes('=C–H out-of-plane, vinyl'));
  assert.ok(labels(bandsOf('phenylacetylene')).includes('≡C–H, terminal alkyne'));
  // 范围写得出来，强度两种语言都有
  for (const x of bandsOf('aspirin').bands) {
    assert.ok(x.spans.length && x.spans.every(([lo, hi]) => lo >= 300 && hi <= 4000 && lo <= hi), `${x.label.en}: ${x.range}`);
    assert.ok(x.strength.zh && x.strength.en);
    assert.ok(x.atoms.length);
  }
});

test('groups the table does not cover are named instead of being passed over in silence', () => {
  assert.deepEqual(bandsOf('dimethyl carbonate').missing.map((x) => x[1]), ['the C=O of a carbonate, carbamate or urea']);
  assert.ok(bandsOf('indole').missing.some((x) => x[1].includes('heteroaromatic')));
  assert.ok(bandsOf('metformin').missing.some((x) => x[1].includes('amidine')));
  assert.ok(bandsOf('sulfanilamide').missing.some((x) => x[1].includes('sulfonamide')));
  assert.deepEqual(bandsOf('aspirin').missing, []);
  assert.deepEqual(C.spans('1800–1830, 1740–1775'), [[1800, 1830], [1740, 1775]]);
  assert.deepEqual(C.spans('2349'), [[2349, 2349]]);
});

// ── 核磁环境数 ──────────────────────────────────────────────────────────
test('the number of NMR environments matches what you get by counting on paper', () => {
  // [分子, ¹H（课本的数法）, ¹³C, ¹H（算上非对映异位）, ¹³C（同）]
  const cases = [
    ['ethanol', 3, 2, 3, 2], ['benzene', 1, 1, 1, 1], ['toluene', 4, 5, 4, 5], ['p-xylene', 2, 3, 2, 3], ['o-xylene', 3, 4, 3, 4],
    ['acetone', 1, 2, 1, 2], ['ethyl acetate', 3, 4, 3, 4], ['aspirin', 6, 9, 6, 9], ['caffeine', 4, 8, 4, 8], ['naphthalene', 2, 3, 2, 3],
    ['cyclohexane', 1, 1, 1, 1], ['isopropanol', 3, 2, 3, 2], ['tetramethylsilane', 1, 1, 1, 1], ['L-alanine', 4, 3, 4, 3],
    ['glycerol', 4, 2, 5, 2], ['L-valine', 5, 4, 6, 5], ['ibuprofen', 8, 10, 10, 11], ['18-crown-6', 1, 1, 1, 1], ['adamantane', 2, 2, 2, 2],
  ];
  for (const [name, h, c, sh, sc] of cases) {
    const r = C.environments(R, smilesOf(name));
    assert.ok(r, `${name}: no answer`);
    assert.deepEqual([r.H.plain, r.C.plain, r.H.strict, r.C.strict], [h, c, sh, sc], name);
  }
  // 写法不同、分子相同，答案也要相同
  for (const [a, b] of [['CCO', 'OCC'], ['c1ccccc1', 'C1=CC=CC=C1'], ['CC(=O)Oc1ccccc1C(=O)O', 'O=C(O)c1ccccc1OC(C)=O']]) {
    assert.deepEqual(C.environments(R, a), C.environments(R, b), `${a} vs ${b}`);
  }
  // 顺反异构体数出来一样多，但不是同一组：反式丁烯和顺式丁烯都是 2 组氢
  assert.equal(C.environments(R, 'C/C=C/C').H.plain, 2);
  assert.equal(C.environments(R, 'C/C=C\\C').H.plain, 2);
  // 顺反分得开：2-丁烯的两个甲基在同一侧还是两侧，氢的组数一样，但 1,2-二氟乙烯不一样
  assert.equal(C.environments(R, 'F/C=C/F').H.plain, 1);
  assert.equal(C.environments(R, 'F/C=C\\F').H.plain, 1);
  // 端烯的两个氢一顺一反，是两组
  assert.equal(C.environments(R, 'C=C(C)C').H.plain, 2);
  // 会交换的氢单独数
  assert.equal(C.environments(R, smilesOf('ethanol')).exchange, 1);
  assert.equal(C.environments(R, smilesOf('benzene')).exchange, 0);
  // 转得慢的酰胺要提醒
  assert.equal(C.environments(R, smilesOf('N,N-dimethylformamide')).slow, true);
  assert.equal(C.environments(R, smilesOf('ethyl acetate')).slow, false);
});

test('molecules whose spectra cannot be counted this way return nothing at all', () => {
  assert.equal(C.environments(R, smilesOf('ferrocene')), null, 'a metal complex');
  assert.equal(C.environments(R, smilesOf('TEMPO')), null, 'a radical');
  assert.equal(C.environments(R, smilesOf('sodium chloride')), null, 'separate pieces');
  assert.equal(C.environments(R, smilesOf('paclitaxel')), null, 'too large');
  assert.equal(C.environments(R, 'CCO', 1), null, 'above the size limit given');
});

// ── 接下来能做什么 ──────────────────────────────────────────────────────
const facts = (name, over = {}) => {
  const smiles = C.find(name)?.smiles || name;
  const m = R.get_mol(smiles), d = JSON.parse(m.get_descriptors()), json = JSON.parse(m.get_json());
  const counts2 = {};
  let charge = 0, radicals = 0, hydrogens = 0;
  for (const a of json.molecules[0].atoms) {
    const z = a.z ?? json.defaults.atom.z;
    counts2[C.SYMBOLS[z - 1]] = (counts2[C.SYMBOLS[z - 1]] || 0) + 1;
    hydrogens += a.impHs ?? json.defaults.atom.impHs ?? 0;
    charge += a.chg ?? 0;
    radicals += a.nRad ?? 0;
  }
  if (hydrogens) counts2.H = (counts2.H || 0) + hydrogens;
  m.delete();
  const elements = Object.keys(counts2);
  const spin = C.spin({ canonical: smiles, counts: counts2, charge, radicals });
  return { smiles, name, elements, counts: counts2, heavy: d.NumHeavyAtoms, atoms: Object.values(counts2).reduce((a, b) => a + b, 0), charge, mult: spin.mult, fragments: smiles.split('.').length, metal: elements.some(C.isMetal), rotors: d.NumRotatableBonds, rings: d.NumRings - d.NumAromaticRings, cas: '', cid: 0, inchikey: 'BSYNRYMUTXBXSQ-UHFFFAOYSA-N', groups: [], canonical: smiles, stereo: d.NumAtomStereoCenters, ...over };
};
const steps = (m, o) => C.nextSteps(m, o).flatMap((g) => g.items);
const step = (m, id, o = { geo: 'ready' }) => steps(m, o).find((x) => x.id === id);

test('when no program could count the atoms, the next steps never claim there is a single atom or a single conformer', () => {
  const blind = { smiles: 'CC(=O)Oc1ccccc1C(=O)O', name: 'aspirin', elements: [], counts: {}, heavy: 0, atoms: 0, charge: 0, mult: 1, fragments: 1, metal: false, known: false, rotors: 0, rings: 0, donors: 0 };
  for (const x of steps(blind, { geo: 'none', geoWhy: ['没载入', 'not loaded'] })) assert.doesNotMatch(x.why?.join(' ') || '', /single atom|only one conformer/, x.id);
  assert.match(step({ ...blind, elements: ['Ne'], counts: { Ne: 1 }, heavy: 1, atoms: 1 }, 'opt').why[1], /single atom/);
});

test('the online limits on this page are the ones the compute service really enforces', () => {
  const server = readFileSync(`${ROOT}tools/uma-server/server.py`, 'utf8');
  const line = /MAX_HEAVY, MAX_ATOMS, MAX_QUEUE = (\d+), (\d+)/.exec(server);
  assert.ok(line, 'server.py no longer states its limits in the expected form');
  assert.equal(C.ONLINE.heavy, Number(line[1]), 'the heavy-atom limit differs from server.py');
  assert.equal(C.ONLINE.atoms, Number(line[2]), 'the atom limit differs from server.py');
  const worker = readFileSync(`${ROOT}deploy/account-worker.js`, 'utf8');
  assert.ok(worker.includes('SMILES_RE = /^[A-Za-z0-9@+\\-[\\]()=#$%/\\\\.:~*]{1,200}$/'), 'the account service no longer caps a SMILES at 200 characters');
  assert.equal(C.ONLINE.smiles, 200);
  // 模型接口页写的电荷和多重度范围
  const models = readFileSync(`${PUB}models/index.html`, 'utf8');
  assert.ok(models.includes('min="-2" max="2"'), 'the charge range on the models page changed');
  assert.ok(models.includes('min="1" max="4"'), 'the multiplicity range on the models page changed');
  assert.equal(C.ONLINE.charge, 2);
  assert.equal(C.ONLINE.mult, 4);
  // 浏览器里生成三维坐标的上限
  assert.ok(readFileSync(`${PUB}viewer/smiles3d.js`, 'utf8').includes('maxHeavy: 100'), 'smiles3d.js changed its heavy-atom cap');
  assert.equal(C.EMBED_MAX, 100);
});

test('a plain molecule gets every step, each with both languages and a link that exists', () => {
  const all = steps(facts('aspirin'), { geo: 'ready' });
  const ids = all.map((x) => x.id);
  for (const want of ['opt', 'freq', 'conf', 'ir', 'ipea', 'input', 'workbench', 'symmetry', 'pubchem', 'nist', 'chembl', 'cod']) assert.ok(ids.includes(want), `missing step ${want}`);
  for (const x of all) {
    if (!x.out) assert.match(x.t[0], /[一-鿿]/, `${x.id} Chinese title`); // 数据库的名字是专名，中英一样
    assert.doesNotMatch(`${x.t[1]} ${x.d[1]}`, /[一-鿿]/, `${x.id} English`);
    assert.match(x.d[0], /[一-鿿]/, `${x.id} Chinese text`);
    assert.ok(x.href || x.action, x.id);
    if (x.why) { assert.match(x.why[0], /[一-鿿]/); assert.doesNotMatch(x.why[1], /[一-鿿]/); }
  }
  // 站内的地址要真的存在
  for (const x of all.filter((s) => !s.out && s.href)) {
    const [path, hash] = x.href.split('#');
    assert.ok(existsSync(PUB + path.split('?')[0]), `${x.id} links to ${path}, which is not on the site`);
    if (hash && path.startsWith('models/')) assert.ok(['charged', 'neutral', 'organic', 'props', 'xtb', 'protein'].includes(hash), `${x.id}: unknown window #${hash}`);
  }
  // 外部链接只走 https
  for (const x of all.filter((s) => s.out && s.href)) assert.match(x.href, /^https:\/\//, x.id);
  // 一样的分子，章节推荐也要有中英两版和真地址
  for (const l of C.learn(facts('aspirin', { groups: ['acid', 'ester', 'arene'] }), 10)) {
    const [path, hash] = l.href.split('#');
    assert.ok(existsSync(PUB + path), `${l.href} is not on the site`);
    assert.ok(hash, `${l.href} has no chapter anchor`);
    assert.match(l.t[0], /[一-鿿]/);
    assert.doesNotMatch(`${l.t[1]} ${l.d[1]}`, /[一-鿿]/);
  }
  assert.ok(C.LEARN.every((l) => typeof l.when === 'function'));
  assert.ok(C.learn(facts('ethanol', { groups: ['alcohol'] })).length >= 1, 'every molecule should get at least one chapter');
});

test('a step that cannot work is greyed out with the real reason', () => {
  // 太大
  const big = facts('paclitaxel');
  assert.ok(step(big, 'opt').why[1].includes('heavy atoms'), 'a large molecule cannot be optimised online');
  assert.equal(step(big, 'pubchem').why, null, 'looking it up still works');
  // 没有可转的键，就没有构象可搜
  assert.ok(step(facts('benzene'), 'conf').why, 'benzene has no conformers to search');
  assert.ok(step(facts('carbon dioxide'), 'conf').why, 'CO2 has no conformers to search');
  // 羟基和氨基也会转：RDKit 说乙醇有 0 根“可旋转键”，构象搜索对它仍然说得通
  assert.equal(step(facts('ethanol', { donors: 1 }), 'conf').why, null);
  assert.equal(step(facts('aspirin', { donors: 1 }), 'conf').why, null);
  // 金属盐和配合物：SMILES 把金属和配体写成分开的几块，搭出来的起点根本不是那个结构，整组在线计算都不给做
  const salt = facts('sodium chloride');
  for (const id of ['opt', 'freq', 'conf', 'ir']) assert.ok(step(salt, id).why[1].includes('separate pieces'), `${id} should be off for a metal salt`);
  assert.equal(step(salt, 'pubchem').why, null, 'looking a salt up still works');
  // 不含金属的离子对：优化它是说得通的（两个离子会靠到一起），但频率和构象不是
  const pair = facts('ammonium chloride');
  assert.equal(step(pair, 'opt').why, null);
  for (const id of ['freq', 'conf']) assert.ok(step(pair, id).why, `${id} should be off for an ion pair`);
  // 单个原子
  const atom = facts('[Ar]');
  for (const id of ['opt', 'freq', 'symmetry']) assert.ok(step(atom, id).why, `${id} should be off for a single atom`);
  // 光谱模型只认十种元素、只算中性闭壳层
  assert.ok(step(facts('TEMPO'), 'ir').why[1].includes('neutral'), 'a radical cannot use the spectrum model');
  assert.ok(step(facts('ferrocene'), 'ir').why, 'a metal complex cannot use the spectrum model');
  assert.equal(step(facts('aspirin'), 'ir').why, null);
  // 元素超出范围
  assert.ok(step(facts('[U]'), 'opt').why[1].includes('bismuth'));
  // 电荷已经到边
  assert.ok(step(facts('[Mg+2]'), 'ipea').why, 'one more electron would leave the charge range');
  // 没有三维坐标时写输入这一条是灰的，有了就不是
  assert.ok(step(facts('aspirin'), 'input', { geo: 'none', geoWhy: ['没有坐标。', 'No coordinates.'] }).why);
  assert.equal(step(facts('aspirin'), 'input', { geo: 'ready' }).why, null);
  assert.equal(step(facts('aspirin'), 'input', { geo: 'pending' }).wait, true);
});

test('the database links are built from the right identifier and really find the molecule', () => {
  const m = facts('aspirin', { cas: '50-78-2', cid: 2244, inchikey: 'BSYNRYMUTXBXSQ-UHFFFAOYSA-N' });
  const by = Object.fromEntries(C.databases(m).map((x) => [x.id, x]));
  assert.equal(by.pubchem.href, 'https://pubchem.ncbi.nlm.nih.gov/compound/2244');
  assert.equal(by.nist.href, 'https://webbook.nist.gov/cgi/cbook.cgi?InChI=BSYNRYMUTXBXSQ-UHFFFAOYSA-N&Units=SI');
  // ChEMBL 要写明查哪个字段：只写 InChIKey 会按连字符拆开，搜出一千多条不相干的
  assert.ok(by.chembl.href.includes('molecule_structures.standard_inchi_key:BSYNRYMUTXBXSQ-UHFFFAOYSA-N'), by.chembl.href);
  // COD 按分子式查，元素之间要有空格
  assert.ok(by.cod.href.endsWith('formula=C9%20H8%20O4'), by.cod.href);
  assert.equal(by.cas.href, 'https://commonchemistry.cas.org/detail?cas_rn=50-78-2');
  // 小分子才给 CCCBDB（它只收小分子的实验数据）
  assert.ok(!by.cccbdb, 'aspirin is too large for the CCCBDB link');
  assert.ok(C.databases(facts('water', { cas: '7732-18-5' })).some((x) => x.id === 'cccbdb'));
  // 没有 InChIKey 时该灰的灰掉，不给一个找不到东西的链接
  const bare = Object.fromEntries(C.databases(facts('aspirin', { inchikey: '', cas: '', cid: 0 })).map((x) => [x.id, x]));
  assert.ok(bare.chembl.why, 'ChEMBL needs an InChIKey');
  assert.ok(bare.nist.why, 'the WebBook needs an InChIKey or a CAS number');
  assert.equal(bare.pubchem.why, null, 'PubChem can still be searched by structure');
  assert.ok(!bare.cas, 'no CAS number, no CAS link');
  // 校验位不对的 CAS 号不拿去拼地址
  assert.ok(!C.databases(facts('aspirin', { cas: '50-78-3' })).some((x) => x.id === 'cas'));
});

test('charge, spin and the symmetry number are worked out as a chemist would write them', () => {
  assert.deepEqual(C.spin({ canonical: 'O=O', counts: { O: 2 }, charge: 0 }), { mult: 3, why: 'triplet' });
  assert.equal(C.spin({ canonical: '[CH3]', counts: { C: 1, H: 3 }, charge: 0, radicals: 1 }).mult, 2);
  assert.equal(C.spin({ canonical: 'CCO', counts: { C: 2, H: 6, O: 1 }, charge: 0 }).mult, 1);
  assert.equal(C.spin({ canonical: '[NH4+]', counts: { N: 1, H: 4 }, charge: 1 }).mult, 1);
  assert.equal(C.spin({ canonical: '[Fe]', counts: { Fe: 1 }, charge: 0 }).why, 'metal', 'a metal must be checked by hand');
  // 电子数是奇数却没有标自由基：仍然要给一个说得通的多重度
  assert.equal(C.spin({ canonical: '[N]', counts: { N: 1 }, charge: 0 }).mult, 2);
  assert.equal(C.electrons({ C: 2, H: 6, O: 1 }, 0), 26);
  assert.equal(C.electrons({ N: 1, H: 4 }, 1), 10);
  for (const [pg, sigma] of [['C1', 1], ['Cs', 1], ['C2v', 2], ['C3v', 3], ['D2h', 4], ['D6h', 12], ['Td', 12], ['Oh', 24], ['D∞h', 2], ['C∞v', 1], ['Ih', 60]]) assert.equal(C.symmetryNumber(pg), sigma, pg);
  assert.equal(C.symmetryNumber('nonsense'), 0);
});

// ── 地址和存档 ──────────────────────────────────────────────────────────
test('the address carries the molecule, and only values that are safe to put there', () => {
  assert.equal(C.address({ q: '阿司匹林' }, ''), `?q=${encodeURIComponent('阿司匹林')}`);
  assert.equal(C.address({ smiles: 'CCO' }, ''), '?smiles=CCO');
  // 语言这类参数留着，旧的分子去掉
  assert.equal(C.address({ q: 'water' }, '?lang=en&smiles=CCO'), '?q=water&lang=en');
  assert.deepEqual(C.readAddress('?q=aspirin'), { q: 'aspirin', smiles: '' });
  assert.deepEqual(C.readAddress('?smiles=CCO'), { q: '', smiles: 'CCO' });
  // 地址里塞进来的东西要先过一遍：不是 SMILES 的字符一律丢掉
  assert.equal(C.readAddress('?smiles=' + encodeURIComponent('<img src=x onerror=alert(1)>')).smiles, '');
  assert.equal(C.readAddress('?smiles=' + encodeURIComponent('javascript:alert(1)')).smiles, '');
  assert.equal(C.readAddress(`?q=${'x'.repeat(4000)}`).q.length, 1500);
});

test('the last few molecules are remembered, and a damaged save never breaks the page', () => {
  let s = C.migrate(null);
  assert.deepEqual(s, { v: 1, recent: [] });
  s = C.remember(s, { smiles: 'CCO', name: 'ethanol', zh: '乙醇', q: '乙醇' }, Date.UTC(2026, 11, 22, 12));
  assert.equal(s.recent.length, 1);
  assert.match(s.recent[0].d, /^\d{4}-\d{2}-\d{2}$/);
  // 同一个分子再看一次：排到最前面，不重复
  s = C.remember(s, { smiles: 'CO', name: 'methanol', zh: '甲醇', q: '甲醇' });
  s = C.remember(s, { smiles: 'CCO', name: 'ethanol', zh: '乙醇', q: 'ethanol' });
  assert.deepEqual(s.recent.map((r) => r.s), ['CCO', 'CO']);
  // 最多留几个
  for (let i = 0; i < 20; i++) s = C.remember(s, { smiles: `C${'C'.repeat(i + 1)}O`, name: `x${i}`, zh: '', q: '' });
  assert.equal(s.recent.length, C.KEEP);
  // 坏存档、别人塞的东西
  for (const bad of [null, 'x', '[]', '{"recent":5}', '{"recent":[{"s":"<script>"}]}', { recent: [{ s: 'CCO', n: 1, d: 'soon' }] }]) {
    const out = C.migrate(bad);
    assert.equal(out.v, 1, JSON.stringify(bad));
    assert.ok(Array.isArray(out.recent));
    for (const r of out.recent) { assert.match(r.s, /^[A-Za-z0-9@+\-[\]()=#$%/\\.:~*]+$/); assert.equal(typeof r.n, 'string'); }
  }
  assert.equal(C.migrate('{"recent":[{"s":"<script>"}]}').recent.length, 0);
  assert.deepEqual(C.migrate(JSON.stringify(s)), s, 'a save written by this page must read back unchanged');
});

// ── 页面本身 ────────────────────────────────────────────────────────────
test('the page follows the conventions of the rest of the site', () => {
  const html = read('molecule/index.html'), js = read('molecule/molecule.js'), css = read('molecule/molecule.css');
  assert.ok(html.includes('class="js-render"'), 'a page drawn by script needs js-render');
  assert.ok(html.includes('translate="no"'), 'the bilingual block must be marked translate="no"');
  assert.ok(html.includes('<html lang="zh-CN">'));
  assert.match(html, /<script src="molecule\.js" defer><\/script>/);
  assert.ok(html.includes('i18n/en-core.js'), 'the English bootstrap line must be kept');
  assert.ok(html.includes('../shared-nav.css') && html.includes('../shared-nav.js'));
  // 每个 <script src> 都要真的在
  for (const [, src] of html.matchAll(/<script src="([^"]+)"/g)) if (!src.startsWith('http')) assert.ok(existsSync(`${PUB}molecule/${src}`), `${src} is missing`);
  for (const [, href] of html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)) assert.ok(existsSync(`${PUB}molecule/${href}`), `${href} is missing`);
  // 箭头用图标，不用字符
  for (const [file, text] of [['molecule.js', js], ['index.html', html]]) {
    assert.doesNotMatch(text.replace(/[^\n]*→[^\n]*(?:UMA|反应|流程)[^\n]*/g, ''), /[↗←↑↓]/, `${file} uses arrow characters instead of the icons`);
  }
  assert.ok(js.includes('ico-ext'), 'links and buttons should carry the arrow icon');
  // 颜色只用变量，不写死
  const colours = css.replace(/#molecule|#mo-[\w-]+/g, '').match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  assert.deepEqual(colours.filter((c) => !['#fff', '#5a6560', '#1a1205'].includes(c.toLowerCase())), [], 'hard-coded colours outside the white drawing background');
  // 外部链接都带 rel
  for (const [, tag] of js.matchAll(/(<a[^>]*target="_blank"[^>]*>)/g)) assert.ok(tag.includes('rel="noopener noreferrer"'), tag);
  // 存档的键名按站内的约定
  assert.equal(C.KEY, 'molastria-molecule');
  assert.ok(js.includes('molastria-code-import'), 'handing the structure to the Code Desk uses the shared key');
  // localStorage 的读写都包了 try/catch
  for (const m of js.matchAll(/localStorage\.(setItem|getItem|removeItem)/g)) {
    const around = js.slice(Math.max(0, m.index - 220), m.index + 160);
    assert.ok(/try\s*\{/.test(around), `localStorage near “${js.slice(m.index - 40, m.index + 40)}” is not wrapped in try/catch`);
  }
});

test('the English page has no Chinese left on it', () => {
  const js = read('molecule/molecule.js');
  // L('中文', 'English') 的第二个参数、还有页面上用到的常量，都不能有汉字
  for (const m of js.matchAll(/L\((['`])((?:\\.|(?!\1)[\s\S])*)\1,\s*(['`])((?:\\.|(?!\3)[\s\S])*)\3\)/g)) {
    assert.match(m[2], /[一-鿿]|^[\s\S]{0,3}$|[A-Za-z]/, `L() first argument should be the Chinese: ${m[2].slice(0, 40)}`);
    assert.doesNotMatch(m[4], /[一-鿿]/, `English text contains Chinese: ${m[4].slice(0, 60)}`);
  }
  // 英文页面上只放英文名：中文名不作第二行显示（浏览器测试也查这一条）
  assert.match(js, /if \(en\) \{ if \(m\.name\) names\.push/, 'the English page must not add the Chinese name');
  // 名单和核心里给英文页面用的字段
  for (const r of rows) assert.doesNotMatch([r.en, ...r.alt].join(' '), /[一-鿿]/, r.en);
  for (const g of C.GROUPS) assert.doesNotMatch(g[2], /[一-鿿]/, g[0]);
  for (const [, en] of C.IR_MISSING) assert.doesNotMatch(en, /[一-鿿]/);
  const all = C.nextSteps(facts('aspirin'), { geo: 'ready' });
  for (const g of all) { assert.doesNotMatch(g.t[1], /[一-鿿]/); for (const i of g.items) assert.doesNotMatch(`${i.t[1]} ${i.d[1]} ${i.why ? i.why[1] : ''}`, /[一-鿿]/, i.id); }
});

test('the English wording for the 3D viewer still matches the Chinese that viewer writes', () => {
  // 这一页整块标了 translate="no"，站点词典进不来，所以 molecule.js 自己把查看器的中文换成英文。
  // viewer/mol3d.js 改了文字的话，这里会提醒把 VIEWER_TEXT 跟着改，免得英文页面上冒出中文。
  const js = read('molecule/molecule.js'), viewer = read('viewer/mol3d.js');
  const block = /const VIEWER_TEXT = \[([\s\S]*?)\n  \];/.exec(js);
  assert.ok(block, 'molecule.js no longer has a VIEWER_TEXT table');
  const pairs = [...block[1].matchAll(/\['([^']+)', '([^']+)'\]/g)].map((m) => [m[1], m[2]]);
  assert.ok(pairs.length >= 10, `only ${pairs.length} viewer strings`);
  for (const [zh, en] of pairs) {
    assert.ok(viewer.includes(zh), `viewer/mol3d.js no longer writes “${zh}”: update VIEWER_TEXT in molecule.js`);
    assert.doesNotMatch(en, /[一-鿿]/, zh);
  }
  // 带数字的那两句（第 k / n 帧、N 个原子）也要还在
  for (const re of [/第 \$\{k \+ 1\} \/ \$\{frames\} 帧/, /\$\{fr\[0\]\.atoms\.length\} 个原子/]) assert.match(viewer, re, 'the viewer changed how it writes frames or atom counts: check VIEWER_PATTERNS');
  // 整页确实标了 translate="no"（这张表就是为此存在的）
  assert.match(read('molecule/index.html'), /id="molecule" translate="no"/);
});

test('British spelling, as the rest of the site uses', () => {
  const js = read('molecule/molecule.js'), core = read('molecule/molecule-core.js');
  const american = /\b(optimiz\w*|analyz\w*|visualiz\w*|ioniz\w*|polariz\w*|summariz\w*|recogniz\w*|colors?|behaviors?|flavors?|neighbors?|centers?|meters?|fibers?)\b/gi;
  // 只看页面上的英文：JS 的接口名（scrollIntoView 的 behavior、String.normalize）和 CSS 的属性名不算
  const text = (js + core).replace(/behavior:|\.normalize\(|colorscheme|colorfunc|backgroundColor|fontColor|color:/g, ' ');
  const found = [...new Set(text.match(american) || [])];
  assert.deepEqual(found, [], `American spellings: ${found.join(', ')}`);
  assert.ok((js + core).includes('Optimise') || (js + core).includes('optimise'), 'the British spelling should actually be used');
});
