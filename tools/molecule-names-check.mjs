// public/molecule/common-names.js 的名单：按 CAS 号问 PubChem，核对结构（比 InChIKey）、分子式和名字。
// 加了新分子、或者过一阵子想重查一遍时跑；平时的测试（tools/molecule-test.mjs）不联网，只用 OpenChemLib 核对分子式。
//
//   node tools/molecule-names-check.mjs                 全查一遍（三百多条，每秒 4 个请求，约两分钟）
//   node tools/molecule-names-check.mjs aspirin 咖啡因   只查名字里带这些字的
//   node tools/molecule-names-check.mjs --json out.json  顺便把 PubChem 的回答写下来
//
// 规矩：每秒最多 4 个请求（PubChem 要求不超过 5），一次只问一条，User-Agent 不写站名和联系方式。
// 不改任何文件：对不上的在这里打印出来，由人决定怎么改。
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PUB = `${ROOT}public/`;
const NAMES = require('../public/molecule/common-names.js');
require('../public/extract/extract-core.js');
const X = globalThis.MolAstriaExtract;
const C = require('../public/molecule/molecule-core.js');
const R = await require('../public/lab/vendor/rdkit/RDKit_minimal.js')({ wasmBinary: readFileSync(`${PUB}lab/vendor/rdkit/RDKit_minimal.wasm`) });

const args = process.argv.slice(2);
const jsonAt = args.indexOf('--json');
const outFile = jsonAt >= 0 ? args[jsonAt + 1] : '';
const only = args.filter((a, i) => !a.startsWith('--') && i !== jsonAt + 1).map((s) => s.toLowerCase());

// PubChem 在这个 CAS 号下收的记录和名单里的不是同一个东西，而且名单是对的。每条写明为什么，跑的时候照样打印出来。
const KNOWN = {
  porphine: 'PubChem 的 CID 66868 是 21H,22H 互变体（两个 N–H 相邻）；游离卟吩是 21H,23H（两个 N–H 相对），InChIKey RKCAIXNGYQCCAL-UHFFFAOYSA-N，名单用的是后者',
  indigo: 'PubChem 的 CID 10215 是烯醇式；靛蓝通常写成酮式的反式（E）异构体，骨架散列 COHYTHOBJLSHDF，名单用的是后者',
  'monosodium glutamate': 'PubChem 在这个 CAS 号下收的是一水合物（C5H10NNaO5）；名单写的是无水的谷氨酸钠本身',
  superoxide: '同一个离子的两种 InChI 写法：PubChem 由 HO2 去质子得到 OUUQCZGPVNCOIJ-UHFFFAOYSA-M，RDKit 直接写成 O2 带一个负电荷，得到 MXDZWXWHPVATGF-UHFFFAOYSA-N',
};

const GAP = 250; // ms between requests: 4 a second
const PROPS = 'property/Title,MolecularFormula,SMILES,ConnectivitySMILES,InChIKey,Charge/JSON';
let last = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function ask(url) {
  const wait = last + GAP - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  for (let tries = 0; tries < 3; tries++) {
    let res;
    try { res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; structure-check)' }, signal: AbortSignal.timeout(25000) }); }
    catch (e) { if (tries === 2) throw e; await sleep(2000 * (tries + 1)); continue; }
    if (res.status === 404) return null;
    if (res.status === 429 || res.status === 503) { await sleep(3000 * (tries + 1)); last = Date.now(); continue; }
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
  }
  throw new Error(`PubChem kept rate-limiting: ${url}`);
}

const keyOf = (smiles) => {
  const m = R.get_mol(smiles);
  if (!m || !m.is_valid()) { m?.delete(); return ''; }
  try { return R.get_inchikey_for_inchi(m.get_inchi()); } finally { m.delete(); }
};
const sameName = (a, b) => C.nameKey(a) === C.nameKey(b);

const rows = NAMES.GROUPS.flatMap(([id]) => NAMES.LIST[id].map((r) => ({ group: id, en: r[0], zh: r[1], cas: r[2], raw: r[3], formula: r[4], alt: r[5] ? r[5].split('|') : [] })))
  .filter((r) => !only.length || only.some((q) => `${r.en} ${r.zh} ${r.cas}`.toLowerCase().includes(q)));

console.log(`checking ${rows.length} molecules against PubChem, 4 requests a second…\n`);
const problems = [], answers = {};
let asked = 0;
for (const r of rows) {
  const s = r.raw[0] === '=' ? X.reagent(r.raw.slice(1)) : { smiles: r.raw, formula: r.formula };
  if (!s) { problems.push(`${r.en}: ${r.raw} is not in the reagent table of extract-core.js`); continue; }
  if (!C.casValid(r.cas)) { problems.push(`${r.en}: CAS ${r.cas} fails its check digit (should end in ${C.casDigit(r.cas)})`); continue; }
  let json;
  try { json = await ask(`https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/name/${encodeURIComponent(r.cas)}/${PROPS}`); }
  catch (e) { problems.push(`${r.en}: asking PubChem failed (${e.message})`); continue; }
  asked++;
  const list = C.pubchemRows(json);
  answers[r.cas] = list;
  if (!list.length) { problems.push(`${r.en}: PubChem has no compound for CAS ${r.cas}`); continue; }
  const mine = keyOf(s.smiles);
  if (!mine) { problems.push(`${r.en}: RDKit cannot read ${s.smiles}`); continue; }
  const exact = list.find((p) => p.inchikey === mine);
  const skeleton = list.find((p) => p.inchikey.slice(0, 14) === mine.slice(0, 14));
  if (!exact) {
    const p = skeleton || list[0];
    if (KNOWN[r.en]) { console.log(`  known  ${r.en} (${r.cas}) differs from PubChem on purpose: ${KNOWN[r.en]}`); continue; }
    problems.push(`${r.en} (${r.cas}): ${skeleton ? 'same skeleton, different stereochemistry or isotopes' : 'DIFFERENT STRUCTURE'}\n    ours     ${s.smiles}  ${mine}  ${s.formula}\n    PubChem  ${p.smiles}  ${p.inchikey}  ${p.formula}  “${p.name}” CID ${p.cid}`);
    continue;
  }
  const want = exact.formula.replace(/[+-]\d*$/, '');
  if (KNOWN[r.en]) console.log(`  known  ${r.en}: ${KNOWN[r.en]}`);
  if (want && want !== s.formula) problems.push(`${r.en} (${r.cas}): formula written ${s.formula}, PubChem says ${exact.formula}`);
  // 名字只提醒，不算错：PubChem 的 Title 常常是商品名或另一种写法
  if (exact.name && !sameName(exact.name, r.en) && !r.alt.some((a) => sameName(a, exact.name))) {
    console.log(`  note  ${r.en} (${r.cas}) is called “${exact.name}” in PubChem`);
  }
}

if (outFile) { writeFileSync(outFile, JSON.stringify(answers, null, 1)); console.log(`\nPubChem's answers written to ${outFile}`); }
const skipped = rows.filter((r) => KNOWN[r.en]).length;
console.log(`\n${asked} molecules checked against PubChem, ${problems.length} problem${problems.length === 1 ? '' : 's'}${skipped ? `, ${skipped} known difference${skipped === 1 ? '' : 's'} listed above` : ''}.`);
if (problems.length) { console.log(`\n${problems.join('\n')}`); process.exitCode = 1; }
