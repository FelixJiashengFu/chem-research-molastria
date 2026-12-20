// Unit tests for the RDKit-free parts of public/lab/chem.js:  node --test tools/lab-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

new Function(readFileSync(new URL('../public/lab/chem.js', import.meta.url), 'utf8'))();
const L = globalThis.ChemLab;
const cfg = { priorIP: 0.44, priorEA: 0.439, disagreeIP: 0.3, disagreeEA: 0.3, disagreeLi: 0.15, simMin: 0.3, tieWithPrior: true, liWindow: [-2.2, -1.6], credits: { t3: 20 }, roundBudget: 60, maxDFT: 3 };
const mol = (key, ip, ea, li = -1.9, extra = {}) => ({ key, origin: 'ai', round: 1, props: { ip_s: ip, ea_s: ea, li_s: li, ip_m: ip, ea_m: ea, li_m: li }, filter: { sim: 0.6, info: { elements: ['C', 'H', 'O'], heavy: 8 } }, ...extra });

test('tanimoto on bit strings', () => {
  assert.equal(L.tanimoto('1100', '1100'), 1);
  assert.equal(L.tanimoto('1100', '0011'), 0);
  assert.equal(L.tanimoto('1110', '0111'), 0.5);
});

test('strict Pareto front: high IP, low EA', () => {
  const ms = [mol('a', 11, -0.5), mol('b', 10, -0.6), mol('c', 10, -0.4), mol('d', 11.5, 0)];
  const front = L.strictFront(ms, cfg).map((m) => m.key).sort();
  assert.deepEqual(front, ['a', 'b', 'd']); // c is dominated by a
});

test('rule 1: gaps inside the prior error are ties', () => {
  const ms = [mol('a', 11, -0.5), mol('c', 10.8, -0.3)];
  assert.deepEqual(L.strictFront(ms, cfg).map((m) => m.key), ['a']);
  assert.deepEqual(L.paretoFront(ms, cfg).map((m) => m.key).sort(), ['a', 'c']);
});

test('Li⁺ window acts as a constraint', () => {
  const ms = [mol('in', 11, -0.5, -1.9), mol('out', 12, -1, -2.6)];
  assert.deepEqual(L.strictFront(ms, cfg).map((m) => m.key), ['in']);
});

test('hypervolume grows when the front advances', () => {
  const ref = { ip: 10, ea: 0 };
  const before = L.hypervolume([mol('a', 11, -0.5)], ref);
  const after = L.hypervolume([mol('a', 11, -0.5), mol('b', 12, -0.2)], ref);
  assert.equal(before, 0.5);
  assert.ok(Math.abs(after - (2 * 0.2 + 1 * 0.3)) < 1e-9);
});

test('reliability: model disagreement and reference distance', () => {
  assert.equal(L.reliability(mol('ok', 11, -0.5), cfg).level, 'trusted');
  const split = mol('split', 11, -0.5); split.props.ip_m = 10.3;
  const r = L.reliability(split, cfg);
  assert.equal(r.level, 'doubtful');
  assert.match(r.reasons[0], /UMA-S 与 UMA-M 不一致/);
  const far = mol('far', 11, -0.5); far.filter.sim = 0.1;
  assert.notEqual(L.reliability(far, cfg).level, 'trusted');
  const warned = mol('warn', 11, -0.5, -1.9); warned.props.warn = 'fragmented';
  assert.equal(L.reliability(warned, cfg).level, 'doubtful');
  assert.equal(L.reliability({ key: 'x', origin: 'ai', props: {} }, cfg).level, 'pending');
});

test('reliability: MACE-OFF23 cross-check on the neutral geometry', () => {
  const agree = mol('agree', 11, -0.5); Object.assign(agree.props, { mace_rmsd: 0.05, mace_erelax: 0.03, mace_fmax: 2.1 });
  assert.equal(L.reliability(agree, cfg).level, 'trusted');
  const apart = mol('apart', 11, -0.5); Object.assign(apart.props, { mace_rmsd: 0.62, mace_erelax: 0.41 });
  const r = L.reliability(apart, cfg);
  assert.notEqual(r.level, 'trusted');
  assert.ok(r.reasons.some((x) => /UMA 与 MACE-OFF23 不一致/.test(x) && /0\.62 Å/.test(x)));
  const strict = { ...cfg, disagreeGeom: 0.03 };
  assert.ok(L.reliability(agree, strict).reasons.some((x) => /MACE-OFF23/.test(x)));
});

test('DFT verdict confirms within the prior and overturns beyond it', () => {
  const a = mol('a', 11, -0.5); a.props.ip_dft = 11.2; a.props.ea_dft = -0.4;
  const b = mol('b', 11, -0.5); b.props.ip_dft = 10.2;
  assert.equal(L.verdict(a, cfg).confirmed, true);
  assert.equal(L.verdict(b, cfg).confirmed, false);
  assert.equal(L.verdict(mol('c', 11, -0.5), cfg), null);
});

test('calibration and Spearman correlation', () => {
  const ms = [1, 2, 3, 4].map((i) => { const m = mol(`m${i}`, 10 + i, -0.5); m.props.ip_dft = 10 + i + 0.1; return m; });
  const cal = L.calibrate(ms);
  assert.equal(cal.ip.n, 4);
  assert.ok(Math.abs(cal.ip.mae - 0.1) < 1e-9);
  assert.equal(cal.ip.rho, 1);
  assert.equal(cal.ea, null);
  assert.equal(L.spearman([[1, 3], [2, 2], [3, 1]]), -1);
});

test('DFT picks stay within the round budget and prefer doubtful front members', () => {
  const ms = [mol('a', 12, -0.5), mol('b', 11.9, -0.45), mol('c', 11.8, -0.4), mol('d', 11.7, -0.35), mol('e', 9, 1)];
  ms[1].props.ip_m = 11.2; // doubtful, on the front
  const { picks, spent } = L.pickForDFT(ms, cfg, (m) => L.reliability(m, cfg));
  assert.ok(spent <= cfg.roundBudget);
  assert.ok(picks.length <= cfg.maxDFT);
  assert.equal(picks[0].m.key, 'b');
});

test('Rowan tier-2 script follows the documented example', () => {
  const py = L.rowanScript('t2', [{ key: 'EC', label: 'EC', smiles: 'O=C1OCCO1' }], { redoxMode: 'RAPID', roundBudget: 60 });
  assert.match(py, /rowan\.submit_redox_potential_workflow\(/);
  assert.match(py, /initial_molecule=rowan\.Molecule\.from_smiles\(smiles\)/);
  assert.match(py, /mode=rowan\.Mode\.RAPID/);
  assert.match(py, /\("EC", "O=C1OCCO1"\)/);
});

test('seed solvents: nine, unique, C/H/O/F only', () => {
  assert.equal(L.SEEDS.length, 9);
  assert.equal(new Set(L.SEEDS.map((s) => s.smiles)).size, 9);
  for (const s of L.SEEDS) assert.match(s.smiles, /^[CHOF0-9()=]+$/i);
});

test('seed solvents bundle valid precomputed default filter metadata', () => {
  const allowed = new Set(['C', 'H', 'O', 'F']);
  const keys = new Set();
  for (const s of L.SEEDS) {
    const f = s.filter;
    assert.ok(f && typeof f === 'object', `${s.id}: missing precomputed filter`);
    assert.equal(f.pass, true, `${s.id}: expected pass === true`);
    assert.deepEqual(f.reasons, [], `${s.id}: expected empty reasons`);
    assert.deepEqual(f.hazards, [], `${s.id}: expected empty hazards`);
    assert.equal(f.sim, 1, `${s.id}: expected sim === 1`);
    assert.equal(f.nearest, s.id, `${s.id}: expected nearest === ${s.id}`);
    assert.ok(typeof f.complexity === 'number' && f.complexity <= 6, `${s.id}: complexity ${f.complexity} exceeds default limit 6`);
    const info = f.info;
    assert.ok(info && typeof info === 'object', `${s.id}: missing filter.info`);
    assert.ok(typeof info.canonical === 'string' && info.canonical.length > 0, `${s.id}: missing canonical SMILES`);
    assert.match(info.inchikey, /^[A-Z]{14}-[A-Z]{10}-[A-Z]$/, `${s.id}: invalid InChIKey ${info.inchikey}`);
    assert.equal(f.id, info.inchikey, `${s.id}: filter.id should match inchikey`);
    assert.ok(typeof info.formula === 'string' && info.formula.length > 0, `${s.id}: missing formula`);
    assert.ok(Array.isArray(info.elements) && info.elements.length > 0, `${s.id}: missing elements`);
    for (const el of info.elements) assert.ok(allowed.has(el), `${s.id}: disallowed element ${el}`);
    assert.ok(Number.isInteger(info.heavy) && info.heavy > 0 && info.heavy <= 20, `${s.id}: heavy atom count ${info.heavy} out of range`);
    assert.equal(info.charge, 0, `${s.id}: expected neutral molecule`);
    assert.equal(info.radicals, 0, `${s.id}: expected closed-shell molecule`);
    assert.equal(info.fragments, 1, `${s.id}: expected single fragment`);
    assert.equal(f.complexity, L.complexity(info), `${s.id}: complexity mismatch`);
    keys.add(info.inchikey);
  }
  assert.equal(keys.size, L.SEEDS.length, 'Expected unique InChIKeys across all seeds');

  const script = L.rowanScript('t1', L.SEEDS.map((s) => ({ key: `seed-${s.id}`, label: s.id, smiles: s.smiles })), { umaModel: 'uma_s_1_2_omol', roundBudget: 60 }, 'en');
  assert.equal(script.trimEnd().split('\n').length, 38);
  for (const s of L.SEEDS) assert.ok(script.includes(`("${s.id}", "${s.smiles}")`), `Missing ${s.id} in Tier 1 script`);
});

test('precomputed passes only apply to matching seeds within the active project limits', () => {
  const standard = { maxHeavy: 20, maxComplexity: 6 };
  const forSeed = (s, opts = standard) => L.seedFilterFor(s, { origin: 'seed', smiles: s.smiles }, opts);
  const seed = L.SEEDS[0];
  const copy = forSeed(seed);
  assert.deepEqual(copy, seed.filter);
  assert.notEqual(copy.info, seed.filter.info);
  assert.deepEqual(L.SEEDS.filter(s => forSeed(s, { ...standard, maxHeavy: 5 })).map(s => s.id), ['DOL']);
  assert.equal(forSeed(seed, { ...standard, maxComplexity: seed.filter.complexity - 0.5 }), null);
  assert.equal(L.seedFilterFor(seed, { origin: 'seed', smiles: 'CO' }, standard), null);
  assert.equal(L.seedFilterFor(seed, { origin: 'manual', smiles: seed.smiles }, standard), null);
});

test('bilingual demo rationales and English Rowan scripts contain no Chinese in EN', () => {
  const HAN = /[\u3400-\u9fff]/;
  assert.equal(L.DEMO_ROUNDS.length, 3);
  for (const round of L.DEMO_ROUNDS) {
    for (const [smiles, why] of round) {
      assert.equal(typeof smiles, 'string');
      assert.equal(typeof why, 'object');
      assert.ok(why.zh && why.zh.length > 0);
      assert.ok(why.en && why.en.length > 0);
      assert.doesNotMatch(why.en, HAN, `EN rationale leaked Chinese: ${why.en}`);
    }
  }
  const mols = [{ key: 'EC', label: 'EC', smiles: 'O=C1OCCO1' }];
  for (const tier of ['t1', 't2', 't3']) {
    const enScript = L.rowanScript(tier, mols, { redoxMode: 'RAPID', roundBudget: 60 }, 'en');
    assert.doesNotMatch(enScript, HAN, `EN ${tier} script leaked Chinese`);
    const zhScript = L.rowanScript(tier, mols, { redoxMode: 'RAPID', roundBudget: 60 }, 'zh');
    assert.match(zhScript, HAN, `ZH ${tier} script should contain Chinese comments`);
  }
});

test('reliability supports English output without Chinese characters across all rules', () => {
  const HAN = /[\u3400-\u9fff]/;
  const checkEn = (m, label) => {
    const r = L.reliability(m, cfg, 'en');
    assert.ok(r.reasons.length > 0, `${label}: expected at least one reason`);
    for (const reason of r.reasons) {
      assert.doesNotMatch(reason, HAN, `${label}: EN reason leaked Chinese: ${reason}`);
    }
    return r;
  };

  // Pending
  assert.equal(checkEn({ key: 'p', origin: 'ai', props: {} }, 'pending').level, 'pending');

  // Trusted
  const ok = mol('ok', 11, -0.5);
  assert.equal(checkEn(ok, 'trusted').level, 'trusted');

  // UMA-S vs UMA-M disagreement (IP, EA, Li+)
  const split = mol('split', 11, -0.5, -1.9);
  split.props.ip_m = 10.3;
  split.props.ea_m = 0.2;
  split.props.li_m = -1.5;
  const rSplit = checkEn(split, 'uma-split');
  assert.equal(rSplit.level, 'doubtful');
  assert.match(rSplit.reasons[0], /UMA-S and UMA-M disagree/);

  // Missing UMA-M
  const noM = mol('nom', 11, -0.5);
  noM.props.ip_m = null;
  noM.props.ea_m = null;
  const rNoM = checkEn(noM, 'missing-uma-m');
  assert.ok(rNoM.reasons.some((x) => /Missing UMA-M/.test(x)));

  // MACE-OFF23 disagreement
  const mace = mol('mace', 11, -0.5);
  Object.assign(mace.props, { mace_rmsd: 0.62, mace_erelax: 0.41 });
  const rMace = checkEn(mace, 'mace');
  assert.ok(rMace.reasons.some((x) => /UMA and MACE-OFF23 disagree/.test(x) && /0\.62 Å/.test(x)));

  // Outside C/H/O/F domain and >20 heavy atoms
  const domain = mol('domain', 11, -0.5);
  domain.filter.info = { elements: ['C', 'H', 'O', 'N', 'S'], heavy: 24 };
  const rDomain = checkEn(domain, 'domain');
  assert.ok(rDomain.reasons.some((x) => /N, S/.test(x)));
  assert.ok(rDomain.reasons.some((x) => /20 heavy atoms/.test(x)));

  // Low reference similarity (both thresholds)
  const far = mol('far', 11, -0.5);
  far.filter.sim = 0.1;
  assert.ok(checkEn(far, 'far').reasons.some((x) => /far from the reference set/.test(x)));
  const mid = mol('mid', 11, -0.5);
  mid.filter.sim = 0.22;
  assert.ok(checkEn(mid, 'mid').reasons.some((x) => /outside the reference set/.test(x)));

  // Built-in demo Rowan warning
  const warn = mol('warn', 11, -0.5);
  warn.props.warn = '还原态出现碎片化';
  const rWarn = checkEn(warn, 'demo-warn');
  assert.equal(rWarn.level, 'doubtful');
  assert.ok(rWarn.reasons.some((x) => /Rowan warning: Fragmentation observed in reduced state/.test(x)));

  // Default (omitted lang) remains Chinese
  const rZh = L.reliability(split, cfg);
  assert.match(rZh.reasons[0], /UMA-S 与 UMA-M 不一致/);
});

test('markdownReport outputs zero Chinese in EN and preserves Chinese in ZH or omitted lang', () => {
  const HAN = /[\u3400-\u9fff]/;
  const m1 = mol('m1', 11.45, -0.62, -1.85, { label: 'R1-1', smiles: 'COC(=O)OCC(F)(F)F', pubchem: { status: 'listed', cid: 12345 } });
  m1.props.ip_dft = 11.35;
  m1.props.ea_dft = -0.58;
  const m2 = mol('m2', 11.12, -0.48, -1.92, { label: 'R1-2', smiles: 'FC(F)COC(=O)OC', pubchem: { status: 'new' } });
  m2.props.ip_m = 10.50; // doubtful
  m2.props.ip_dft = 10.40; // overturned
  m2.props.ea_dft = -0.50;
  const m3 = mol('m3', 10.80, -0.35, -1.88, { label: 'R2-1', smiles: 'O=C1OCC(F)O1' });
  m3.props.ip_dft = 10.75;
  m3.props.ea_dft = -0.30;
  const now = new Date('2026-11-04T15:30:00Z');
  const state = { cfg, active: [m1, m2, m3], rounds: [{ n: 1 }, { n: 2 }], demo: true, now };

  const enReport = L.markdownReport(state, 'en');
  assert.doesNotMatch(enReport, HAN, `EN markdownReport leaked Chinese:\n${enReport}`);
  assert.match(enReport, /^# Closed-Loop Electrolyte Solvent Discovery · Results Report/m);
  assert.match(enReport, new RegExp(`Generated on ${now.toLocaleString('en-US').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, MolAstria AI Lab\\.`));
  assert.match(enReport, /synthetic demo data/i);
  assert.match(enReport, /Rounds: 2; Molecules passing filter: 3; With Tier 1 results: 3/);
  assert.match(enReport, /UMA-S vs\. DFT IP error: MAE .* eV \(n = 3, ρ = /);
  assert.match(enReport, /UMA-S vs\. DFT EA error: MAE .* eV \(n = 3, ρ = /);
  assert.match(enReport, /\| Name \| SMILES \| IP \| EA \| Li⁺ \| Reliability \| DFT \| PubChem \|/);
  assert.match(enReport, /\| R1-1 \| `COC\(=O\)OCC\(F\)\(F\)F` \| 11\.45 \| -0\.62 \| -1\.85 \| Trusted \(0\) \| Confirmed \| CID 12345 \|/);
  assert.match(enReport, /\| R1-2 \| `FC\(F\)COC\(=O\)OC` \| 11\.12 \| -0\.48 \| -1\.92 \| Doubtful \(0\.45\) \| Overturned \| Not listed \|/);
  assert.match(enReport, /## Verified Candidates/);
  assert.match(enReport, /## Limitations/);

  // Explicit 'zh' and omitted lang preserve Chinese output
  for (const zhReport of [L.markdownReport(state, 'zh'), L.markdownReport(state)]) {
    assert.match(zhReport, /^# 闭环电解液溶剂发现 · 结果报告/m);
    assert.match(zhReport, /注意：本报告基于合成演示数据，数值不是计算结果。/);
    assert.match(zhReport, /轮次：2；通过过滤的分子：3；有 Tier 1 结果：3/);
    assert.match(zhReport, /UMA-S 对 DFT 的 IP 误差：MAE .* eV（n = 3，ρ = /);
    assert.match(zhReport, /UMA-S 对 DFT 的 EA 误差：MAE .* eV（n = 3，ρ = /);
    assert.match(zhReport, /\| 名称 \| SMILES \| IP \| EA \| Li⁺ \| 可靠性 \| DFT \| PubChem \|/);
    assert.match(zhReport, /\| R1-1 \| `COC\(=O\)OCC\(F\)\(F\)F` \| 11\.45 \| -0\.62 \| -1\.85 \| 可信 \(0\) \| 确认 \| CID 12345 \|/);
    assert.match(zhReport, /\| R1-2 \| `FC\(F\)COC\(=O\)OC` \| 11\.12 \| -0\.48 \| -1\.92 \| 存疑 \(0\.45\) \| 推翻 \| 未收录 \|/);
    assert.match(zhReport, /## 已验证的候选/);
    assert.match(zhReport, /## 局限/);
  }

  // Non-demo state with no DFT verdicts omits demo notice and keeps empty table fallback
  const plainEn = L.markdownReport({ cfg, active: [mol('p1', 11.0, -0.5, -1.9, { label: 'EC', smiles: 'O=C1OCCO1' })], rounds: 0, demo: false, now }, 'en');
  assert.doesNotMatch(plainEn, HAN);
  assert.doesNotMatch(plainEn, /synthetic demo data/i);
  assert.match(plainEn, /## Verified Candidates[\s\S]*\| — \|/);
});

test('vendored RDKit bundle and license notice exist for pinned version', () => {
  const dir = new URL('../public/lab/vendor/rdkit/', import.meta.url);
  for (const name of ['RDKit_minimal.js', 'RDKit_minimal.wasm', 'THIRD-PARTY-rdkit.md']) {
    const fileUrl = new URL(name, dir);
    assert.ok(existsSync(fileUrl), `Missing vendored RDKit file: ${name}`);
    assert.ok(statSync(fileUrl).size > 0, `Empty vendored RDKit file: ${name}`);
  }
  const notice = readFileSync(new URL('THIRD-PARTY-rdkit.md', dir), 'utf8');
  assert.ok(notice.includes(L.RDKIT_VERSION), `License notice should reference ${L.RDKIT_VERSION}`);
  assert.match(notice, /BSD|Redistribution and use in source and binary forms/);
});

test('public/lab/lab.css retains literal hex colors in .molsvg attribute selectors', () => {
  const css = readFileSync(new URL('../public/lab/lab.css', import.meta.url), 'utf8');
  assert.match(css, /\.molsvg\s+path\[style\*="stroke:#000000"(?:\s+i)?\]\{[^}]*stroke:\s*var\(--ink\)\s*!important/);
  assert.match(css, /\.molsvg\s+path\[style\*="fill:#000000"(?:\s+i)?\][^{]*\.molsvg\s+text\[style\*="fill:#000000"(?:\s+i)?\]\{[^}]*fill:\s*var\(--ink\)\s*!important/);
  assert.match(css, /\.molsvg\s+rect\[style\*="fill:#(?:FFFFFF|ffffff)"(?:\s+i)?\][^{]*\{[^}]*fill:\s*transparent\s*!important/);
  assert.doesNotMatch(css, /\[style\*="[^"]*var\(--t-/, 'Attribute selectors in lab.css must not contain var(--t-...) tokens');
});

test('tools/theme.ts excludes lab/lab.css and skips hex colors in attribute selectors and quoted strings', async () => {
  const { files, replaceCssHexColors } = await import('./theme.ts');
  assert.ok(!files.includes('lab/lab.css'), 'tools/theme.ts must not rewrite public/lab/lab.css');
  const sample = [
    '/* keep #123456 in comment */',
    '.molsvg path[style*="stroke:#000000" i]{stroke:var(--ink)!important;color:#abcdef}',
    '.molsvg rect[style*=\'fill:#FFFFFF\']{background:#fff;content:"literal #112233 \\"#445566\\""}',
    'a[data-color=#ff00aa]{border-color:#0f0}',
  ].join('\n');
  const out = replaceCssHexColors(sample);
  assert.match(out, /\/\* keep #123456 in comment \*\//);
  assert.match(out, /\[style\*="stroke:#000000" i\]/);
  assert.match(out, /\[style\*='fill:#FFFFFF'\]/);
  assert.match(out, /\[data-color=#ff00aa\]/);
  assert.match(out, /content:"literal #112233 \\"#445566\\""/);
  assert.match(out, /color:var\(--t-abcdef\)/);
  assert.match(out, /background:var\(--t-ffffff\)/);
  assert.match(out, /border-color:var\(--t-00ff00\)/);
});

test('public/lab/lab.js does not eagerly call ensureRDKit() during boot', () => {
  const src = readFileSync(new URL('../public/lab/lab.js', import.meta.url), 'utf8');
  const bootIdx = src.indexOf('// ── boot');
  assert.ok(bootIdx !== -1, 'Expected boot section marker in public/lab/lab.js');
  const bootSection = src.slice(bootIdx);
  assert.doesNotMatch(bootSection, /\bensureRDKit\s*\(/, 'Boot section must not unconditionally call ensureRDKit()');
});

test('Pareto chart disables pointer-events on .err-box and enables interior hits on .dot', () => {
  const css = readFileSync(new URL('../public/lab/lab.css', import.meta.url), 'utf8');
  assert.match(css, /\.chart\s+\.err-box[^{]*\{[^}]*pointer-events\s*:\s*none/, '.chart .err-box must set pointer-events: none');
  assert.match(css, /\.chart\s+\.pt\s+\.dot[^{]*\{[^}]*pointer-events\s*:\s*all/, '.chart .pt .dot must set pointer-events: all');
});

test('drawPareto clips .err-box rectangles to the plot frame with #pareto-plot-clip', () => {
  const src = readFileSync(new URL('../public/lab/lab.js', import.meta.url), 'utf8');
  const start = src.indexOf('function drawPareto()');
  const end = src.indexOf('function drawHV(', start);
  assert.ok(start !== -1 && end !== -1, 'Expected drawPareto() definition in public/lab/lab.js');
  const body = src.slice(start, end);
  assert.match(
    body,
    /<defs>\s*<clipPath id="pareto-plot-clip">\s*<rect x="\$\{P\.l\}" y="\$\{P\.t\}" width="\$\{W - P\.l - P\.r\}" height="\$\{H - P\.t - P\.b\}"\/>\s*<\/clipPath>\s*<\/defs>/,
    'drawPareto must define #pareto-plot-clip matching the plot frame'
  );
  assert.match(
    body,
    /<g class="err-boxes" clip-path="url\(#pareto-plot-clip\)">[\s\S]*class="err-box"[\s\S]*<\/g>/,
    'drawPareto must wrap .err-box rectangles in a clipped <g class="err-boxes"> group'
  );
});

test('drawPareto uses role="group" with bilingual aria-label and wires .pt nodes via semanticAction while drawHV retains role="img"', () => {
  const src = readFileSync(new URL('../public/lab/lab.js', import.meta.url), 'utf8');
  const paretoStart = src.indexOf('function drawPareto()');
  const hvStart = src.indexOf('function drawHV(', paretoStart);
  const hvEnd = src.indexOf("$('round').addEventListener", hvStart);
  assert.ok(paretoStart !== -1 && hvStart !== -1 && hvEnd !== -1, 'Expected drawPareto() and drawHV() in public/lab/lab.js');

  const paretoBody = src.slice(paretoStart, hvStart);
  const hvBody = src.slice(hvStart, hvEnd);

  const svgAssign = paretoBody.match(/box\.innerHTML\s*=\s*`<svg\b[^>]*>/)?.[0];
  assert.ok(svgAssign, 'drawPareto must render a root <svg> element');
  assert.match(svgAssign, /\brole="group"/, 'drawPareto <svg> must use role="group"');
  assert.doesNotMatch(svgAssign, /\brole="img"/, 'drawPareto <svg> must not use role="img"');
  assert.match(
    svgAssign,
    /aria-label="\$\{esc\(bi\('Pareto 前沿散点图：横轴电离能，纵轴电子亲和能',\s*'Pareto front scatter plot: x-axis ionization energy, y-axis electron affinity'\)\)\}"/,
    'drawPareto <svg> must keep an escaped bilingual aria-label'
  );
  assert.match(
    paretoBody,
    /window\.MolAstriaWidgets\?\.semanticAction/,
    'drawPareto must access window.MolAstriaWidgets?.semanticAction with optional chaining'
  );
  assert.match(
    paretoBody,
    /box\.querySelectorAll\('\.pt'\)\.forEach\(\(pt\)\s*=>\s*\{[\s\S]*?bindClick:\s*false[\s\S]*?onActivate:\s*\(\)\s*=>\s*openCard\(pt\.dataset\.key\)/,
    'drawPareto must wire each .pt node through semanticAction with bindClick: false and openCard(pt.dataset.key)'
  );

  const hvSvgAssign = hvBody.match(/box\.innerHTML\s*=\s*`<svg\b[^>]*>/)?.[0];
  assert.ok(hvSvgAssign, 'drawHV must render a root <svg> element');
  assert.match(hvSvgAssign, /\brole="img"/, 'drawHV static bar chart must retain role="img"');

  // Verify semanticAction runtime behavior on an SVG .pt node inside <svg role="group">.
  const widgetSrc = readFileSync(new URL('../public/shared-widgets.js', import.meta.url), 'utf8');
  class FakeSVGElement {
    constructor(tag, attrs = {}) {
      this.tagName = tag;
      this.attrs = new Map(Object.entries(attrs));
      this.dataset = {};
      this.parentNode = null;
      this.classList = { _set: new Set(), add(c) { this._set.add(c); }, has(c) { return this._set.has(c); } };
      this._listeners = new Map();
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    dispatch(type, evt = {}) {
      for (const fn of this._listeners.get(type) || []) fn(evt);
    }
  }
  const win = { window: null, document: { documentElement: { lang: 'en' } }, SVGElement: FakeSVGElement };
  win.window = win;
  new Function('window', 'document', 'SVGElement', widgetSrc)(win, win.document, FakeSVGElement);

  const svg = new FakeSVGElement('svg', { role: 'group', 'aria-label': 'Pareto front scatter plot: x-axis ionization energy, y-axis electron affinity' });
  const pt = new FakeSVGElement('g', { 'aria-label': 'EC, IP 11.40, EA -0.52, Trusted' });
  pt.dataset.key = 'seed-EC';
  pt.parentNode = svg;

  const activated = [];
  win.MolAstriaWidgets.semanticAction(pt, {
    label: pt.getAttribute('aria-label'),
    bindClick: false,
    onActivate: () => activated.push(pt.dataset.key),
  });

  assert.equal(svg.getAttribute('role'), 'group');
  assert.equal(pt.getAttribute('tabindex'), '0');
  assert.equal(pt.getAttribute('focusable'), 'true');
  assert.equal(pt.getAttribute('role'), 'button');
  assert.equal(pt.getAttribute('aria-label'), 'EC, IP 11.40, EA -0.52, Trusted');
  assert.ok(pt.classList.has('mw-action'));

  let prevented = false;
  let stopped = false;
  pt.dispatch('keydown', { key: 'Enter', preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
  assert.equal(prevented, true);
  assert.equal(stopped, true, 'semanticAction must stop keydown propagation so delegated listener does not double-fire');
  assert.deepEqual(activated, ['seed-EC']);

  // bindClick: false must not attach a click listener on the .pt element itself.
  pt.dispatch('click', {});
  assert.deepEqual(activated, ['seed-EC']);
});

function loadLabNormalizer() {
  const src = readFileSync(new URL('../public/lab/lab.js', import.meta.url), 'utf8');
  const start = src.indexOf('const DEFAULT_CFG =');
  const end = src.indexOf('function load()', start);
  assert.ok(start !== -1 && end !== -1, 'Expected DEFAULT_CFG and normalize() before load() in public/lab/lab.js');
  return new Function('L', `${src.slice(start, end)}\nreturn { DEFAULT_CFG, normalize, blank };`)(L);
}

test('normalize() coerces malformed string and HTML fields in rounds, molecules, and cfg', () => {
  const { DEFAULT_CFG, normalize } = loadLabNormalizer();
  const canary = '1<span data-molastria-canary="1"></span>';
  const out = normalize({
    version: 1,
    cfg: {
      maxHeavy: canary,
      maxComplexity: '-5',
      roundBudget: canary,
      creditUSD: 'not-a-number',
      sceToLi: '<img src=x onerror=alert(1)>',
      maxDFT: '0',
      liWindow: [canary, -1.5],
      credits: { t1: canary, t2: '12', t3: null },
      plan: { rounds: canary, perRound: '', t2Total: '30', t3Total: -2, margin: canary }
    },
    rounds: [
      { n: canary, label: 'canary-round', passed: canary, total: '<b>2</b>', cost: canary, at: '2026-01-01T00:00:00Z' },
      'not-an-object',
      null,
      { n: '2', label: 'valid-round', passed: '3', total: 4, cost: '0.125', at: '2026-01-02T00:00:00Z' }
    ],
    molecules: {
      bad: 'skip-me',
      constructor: { key: 'constructor', smiles: 'CO' },
      m1: {
        key: 'm1',
        smiles: 'COC(=O)OC',
        label: 'M1',
        round: canary,
        order: '<b>0</b>',
        origin: 'ai',
        rationale: { zh: '说明', en: 'rationale' },
        props: { ip_s: '11.2', ea_s: '-0.45', li_s: canary, ip_dft: null, demo: true },
        filter: {
          pass: true,
          complexity: canary,
          sim: 'bad-sim',
          nearest: 'EC',
          info: { canonical: 'COC(=O)OC', formula: 'C3H6O3', heavy: canary, elements: ['C', 42, 'O'] }
        }
      }
    }
  });

  // cfg defaults and valid numeric coercions
  assert.equal(out.cfg.maxHeavy, DEFAULT_CFG.maxHeavy);
  assert.equal(out.cfg.maxComplexity, DEFAULT_CFG.maxComplexity);
  assert.equal(out.cfg.roundBudget, DEFAULT_CFG.roundBudget);
  assert.equal(out.cfg.creditUSD, DEFAULT_CFG.creditUSD);
  assert.equal(out.cfg.sceToLi, DEFAULT_CFG.sceToLi);
  assert.equal(out.cfg.maxDFT, DEFAULT_CFG.maxDFT);
  assert.equal(out.cfg.liWindow, null);
  assert.deepEqual(out.cfg.credits, { t1: DEFAULT_CFG.credits.t1, t2: 12, t3: DEFAULT_CFG.credits.t3 });
  assert.deepEqual(out.cfg.plan, {
    rounds: DEFAULT_CFG.plan.rounds,
    perRound: DEFAULT_CFG.plan.perRound,
    t2Total: 30,
    t3Total: DEFAULT_CFG.plan.t3Total,
    margin: DEFAULT_CFG.plan.margin
  });

  // rounds
  assert.equal(out.rounds.length, 2);
  assert.equal(out.rounds[0].n, 1);
  assert.equal(out.rounds[0].passed, 0);
  assert.equal(out.rounds[0].total, 0);
  assert.equal(out.rounds[0].cost, null);
  assert.equal(out.rounds[1].n, 2);
  assert.equal(out.rounds[1].passed, 3);
  assert.equal(out.rounds[1].total, 4);
  assert.equal(out.rounds[1].cost, 0.125);

  // molecules
  assert.equal(Object.hasOwn(out.molecules, 'bad'), false);
  assert.equal(Object.hasOwn(out.molecules, 'constructor'), false);
  assert.equal(out.molecules.m1.round, 0);
  assert.equal(out.molecules.m1.order, 0);
  assert.deepEqual(out.molecules.m1.rationale, { zh: '说明', en: 'rationale' });
  assert.deepEqual(out.molecules.m1.props, { ip_s: 11.2, ea_s: -0.45, demo: true });
  assert.equal(out.molecules.m1.filter.complexity, null);
  assert.equal(out.molecules.m1.filter.sim, null);
  assert.equal(out.molecules.m1.filter.info.heavy, null);
  assert.deepEqual(out.molecules.m1.filter.info.elements, ['C', 'O']);
});

test('normalize() handles legacy/partial snapshots and rejects non-object roots or non-array rounds', () => {
  const { DEFAULT_CFG, normalize } = loadLabNormalizer();

  for (const invalid of [null, undefined, 'string', 123, []]) {
    const res = normalize(invalid);
    assert.equal(res.version, 1);
    assert.deepEqual(res.rounds, []);
    assert.deepEqual(res.molecules, {});
    assert.equal(res.cfg.roundBudget, DEFAULT_CFG.roundBudget);
  }

  const partial = normalize({
    version: 1,
    cfg: { liWindow: null },
    rounds: 'not-an-array',
    molecules: {
      m1: { key: 'm1', smiles: 'CO', label: 'MeOH', round: 1, order: 0, origin: 'manual', filter: null }
    }
  });
  assert.deepEqual(partial.rounds, []);
  assert.equal(partial.cfg.liWindow, null);
  assert.equal(partial.molecules.m1.filter, undefined);
  assert.deepEqual(partial.molecules.m1.props, {});

  const legacyRound = normalize({
    version: 1,
    rounds: [{ n: 1, label: 'legacy', passed: 2, total: 3 }],
    molecules: {}
  });
  assert.equal(legacyRound.rounds[0].cost, null);
  assert.equal(legacyRound.rounds[0].usage, null);
});

test('public/lab/lab.js escapes interpolated values in originTag, renderPropose, renderFilter, renderDFT, and renderBudget', () => {
  const src = readFileSync(new URL('../public/lab/lab.js', import.meta.url), 'utf8');
  const sliceBetween = (startMark, endMark) => {
    const s = src.indexOf(startMark);
    const e = src.indexOf(endMark, s);
    assert.ok(s !== -1 && e !== -1, `Missing section ${startMark} .. ${endMark}`);
    return src.slice(s, e);
  };

  const originSection = sliceBetween('const originTag =', 'const toLi =');
  assert.doesNotMatch(originSection, /\$\{m\.round\}/, 'originTag must escape m.round');
  assert.match(originSection, /\$\{esc\(m\.round\)\}/);

  const proposeSection = sliceBetween('function renderPropose()', 'function frontSummary(');
  for (const raw of [/\$\{r\.n\}/, /\$\{r\.passed\}/, /\$\{r\.total\}/, /\$\{cost\}/]) {
    assert.doesNotMatch(proposeSection, raw, `renderPropose must escape ${raw}`);
  }

  const filterSection = sliceBetween('function renderFilter()', "$('filter-view')");
  assert.match(filterSection, /\$\{esc\(f\.info\?\.heavy \?\? '—'\)\}/);
  assert.match(filterSection, /\$\{esc\(f\.complexity \?\? '—'\)\}/);

  const dftSection = sliceBetween('function renderDFT()', "$('round-budget')");
  for (const raw of [/\$\{p\.priority\}/, /\$\{c\.credits\.t3\}/, /\$\{spent\}/, /\$\{c\.roundBudget\}/]) {
    assert.doesNotMatch(dftSection, raw, `renderDFT must escape ${raw}`);
  }

  const budgetSection = sliceBetween("const budgetEl = $('budget');", "document.addEventListener('change'");
  assert.match(budgetSection, /\$\{esc\(note\)\}/);
  for (const raw of [/\$\{n\}/, /\$\{c\.credits\[k\]\}/, /\$\{p\.margin\}/, /\$\{total\}/, /\$\{c\.creditUSD\}/, /\$\{p\.rounds\}/, /\$\{p\.perRound\}/]) {
    assert.doesNotMatch(budgetSection, raw, `renderBudget must escape ${raw}`);
  }
});

test('rowanScript rejects injection payloads in umaModel, redoxMode, and roundBudget across all tiers', () => {
  const mols = [{ key: 'EC', label: 'EC', smiles: 'O=C1OCCO1' }];
  const craftedCfg = {
    umaModel: 'uma_s_1_2_omol", # MOLASTRIA_PY_CANARY_T1\n            # ',
    redoxMode: 'RAPID, # MOLASTRIA_PY_CANARY_T2',
    roundBudget: '60 # MOLASTRIA_PY_CANARY_T3',
  };

  const scripts = {};
  for (const tier of ['t1', 't2', 't3']) {
    for (const lang of ['zh', 'en']) {
      const py = L.rowanScript(tier, mols, craftedCfg, lang);
      assert.doesNotMatch(py, /MOLASTRIA_PY_CANARY_/, `${tier} (${lang}) leaked injection canary`);
      if (tier === 't1') assert.match(py, /method="uma_s_1_2_omol",/);
      if (tier === 't2') assert.match(py, /mode=rowan\.Mode\.RAPID,/);
      if (tier === 't3') assert.match(py, /^BUDGET_CREDITS = 60$/m);
      if (lang === 'en') scripts[tier] = py;
    }
  }

  // Tokenize and parse every tier with Python to guarantee valid syntax and zero canary comments.
  const pyCheck = [
    'import ast, io, json, sys, tokenize',
    'scripts = json.loads(sys.stdin.read())',
    'for tier, src in scripts.items():',
    '    ast.parse(src)',
    '    for tok in tokenize.generate_tokens(io.StringIO(src).readline):',
    '        if tok.type == tokenize.COMMENT and "MOLASTRIA_PY_CANARY_" in tok.string:',
    '            sys.exit(f"canary comment in {tier}: {tok.string}")',
  ].join('\n');
  const res = spawnSync(process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), ['-X', 'utf8', '-c', pyCheck], { input: JSON.stringify(scripts), encoding: 'utf8' });
  assert.equal(res.status, 0, `Python tokenize/AST check failed: ${res.stderr || res.stdout}`);
});

test('rowanScript handles null, non-string, non-finite, negative, and stringified numeric cfg edge cases', () => {
  const mols = [{ key: 'EC', label: 'EC', smiles: 'O=C1OCCO1' }];

  // Valid custom values are preserved and stringified finite numbers are coerced.
  assert.match(L.rowanScript('t1', mols, { umaModel: 'uma_m_1.1-omol' }, 'en'), /method="uma_m_1\.1-omol",/);
  assert.match(L.rowanScript('t2', mols, { redoxMode: 'CAREFUL' }, 'en'), /mode=rowan\.Mode\.CAREFUL,/);
  assert.match(L.rowanScript('t2', mols, { redoxMode: 'RECKLESS' }, 'en'), /mode=rowan\.Mode\.RECKLESS,/);
  assert.match(L.rowanScript('t3', mols, { roundBudget: '60' }, 'en'), /^BUDGET_CREDITS = 60$/m);
  assert.match(L.rowanScript('t3', mols, { roundBudget: ' 45 ' }, 'en'), /^BUDGET_CREDITS = 45$/m);
  assert.match(L.rowanScript('t3', mols, { roundBudget: 0 }, 'en'), /^BUDGET_CREDITS = 0$/m);
  assert.match(L.rowanScript('t3', mols, { roundBudget: '0' }, 'en'), /^BUDGET_CREDITS = 0$/m);

  // Missing or invalid values fall back to safe defaults.
  for (const badCfg of [null, undefined, {}, { umaModel: null, redoxMode: 123, roundBudget: NaN }, { umaModel: ['a'], redoxMode: {}, roundBudget: Infinity }, { umaModel: 'bad model!', redoxMode: 'rapid', roundBudget: -10 }, { umaModel: '', redoxMode: 'RAPID\nimport os', roundBudget: '' }, { umaModel: 'uma"x', redoxMode: true, roundBudget: true }]) {
    assert.match(L.rowanScript('t1', mols, badCfg, 'en'), /method="uma_s_1_2_omol",/);
    assert.match(L.rowanScript('t2', mols, badCfg, 'en'), /mode=rowan\.Mode\.RAPID,/);
    assert.match(L.rowanScript('t3', mols, badCfg, 'en'), /^BUDGET_CREDITS = 60$/m);
  }
});

test('pickForDFT coerces stringified roundBudget and falls back to 60 on invalid values', () => {
  const ms = [mol('a', 12, -0.5), mol('b', 11.9, -0.45), mol('c', 11.8, -0.4), mol('d', 11.7, -0.35)];
  const rel = (m) => L.reliability(m, cfg);

  // Stringified finite budget "20" allows only 1 pick (20 credits).
  const tight = L.pickForDFT(ms, { ...cfg, roundBudget: '20', maxDFT: 4 }, rel);
  assert.equal(tight.picks.length, 1);
  assert.equal(tight.spent, 20);

  // Zero budget allows 0 picks.
  const zero = L.pickForDFT(ms, { ...cfg, roundBudget: '0', maxDFT: 4 }, rel);
  assert.equal(zero.picks.length, 0);
  assert.equal(zero.spent, 0);

  // Malicious/invalid budgets fall back to 60 credits (3 picks at 20 credits each, never bypassing budget).
  for (const badBudget of ['60 # MOLASTRIA_PY_CANARY_T3', NaN, Infinity, -5, null, undefined, '']) {
    const res = L.pickForDFT(ms, { ...cfg, roundBudget: badBudget, maxDFT: 4 }, rel);
    assert.equal(res.picks.length, 3);
    assert.equal(res.spent, 60);
  }
});

test('sanitizeConfig validates imported project config fields and lab.js normalize delegates to it', () => {
  const defaults = {
    extraElements: [], maxHeavy: 20, maxComplexity: 6,
    priorIP: 0.44, priorEA: 0.439, priorRP: 0.261, disagreeIP: 0.3, disagreeEA: 0.3, disagreeLi: 0.15, disagreeGeom: 0.3, disagreeRelax: 0.2, simMin: 0.3, tieWithPrior: true,
    liWindow: null, liMargin: 0.1,
    credits: { t1: 5, t2: 10, t3: 20 }, creditUSD: 0.04, roundBudget: 60, maxDFT: 3,
    plan: { rounds: 10, perRound: 10, t2Total: 40, t3Total: 25, margin: 500 },
    sceToLi: 3.28, redoxMode: 'RAPID', umaModel: 'uma_s_1_2_omol'
  };

  const sanitized = L.sanitizeConfig({
    umaModel: 'uma_s_1_2_omol", # MOLASTRIA_PY_CANARY_T1\n            # ',
    redoxMode: 'RAPID, # MOLASTRIA_PY_CANARY_T2',
    roundBudget: '60 # MOLASTRIA_PY_CANARY_T3',
    maxDFT: -2,
    creditUSD: Infinity,
    sceToLi: '3.05',
    tieWithPrior: 'yes',
    credits: { t1: '8', t2: NaN, t3: -1 },
    plan: { rounds: '12', perRound: null, margin: 'bad' },
    extraElements: ['N', 'bad', 42],
    liWindow: ['-2.2', '-1.6'],
  }, defaults);

  assert.equal(sanitized.umaModel, 'uma_s_1_2_omol');
  assert.equal(sanitized.redoxMode, 'RAPID');
  assert.equal(sanitized.roundBudget, 60);
  assert.equal(sanitized.maxDFT, 3);
  assert.equal(sanitized.creditUSD, 0.04);
  assert.equal(sanitized.sceToLi, 3.05);
  assert.equal(sanitized.tieWithPrior, true);
  assert.deepEqual(sanitized.credits, { t1: 8, t2: 10, t3: 20 });
  assert.deepEqual(sanitized.plan, { rounds: 12, perRound: 10, t2Total: 40, t3Total: 25, margin: 500 });
  assert.deepEqual(sanitized.extraElements, ['N']);
  assert.deepEqual(sanitized.liWindow, [-2.2, -1.6]);

  const labSrc = readFileSync(new URL('../public/lab/lab.js', import.meta.url), 'utf8');
  const normStart = labSrc.indexOf('function normalize(p)');
  const normEnd = labSrc.indexOf('function load()', normStart);
  assert.ok(normStart !== -1 && normEnd !== -1, 'Expected normalize() before load() in public/lab/lab.js');
  assert.match(labSrc.slice(normStart, normEnd), /L\.sanitizeConfig\(p\.cfg,\s*DEFAULT_CFG\)/);
});

test('hero demo status markup, busy styles, and bilingual labels exist', () => {
  const html = readFileSync(new URL('../public/lab/index.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../public/lab/lab.css', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../public/lab/lab.js', import.meta.url), 'utf8');

  assert.match(
    html,
    /<div class="actions">[\s\S]*?id="hero-demo"[\s\S]*?<\/div>\s*<div id="hero-demo-status" class="hero-demo-status" role="status" aria-live="polite"><\/div>\s*<p class="fine">/,
    'Expected #hero-demo-status directly below .actions and above .fine'
  );
  assert.match(css, /#hero-demo\[aria-busy="true"\]/, 'Expected busy button style for #hero-demo[aria-busy="true"]');
  assert.match(css, /\.hero-demo-status:empty\s*\{\s*display:\s*none\s*\}/, 'Expected .hero-demo-status:empty to stay collapsed');
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{[^\n]*\*::before/, 'Expected prefers-reduced-motion to disable pseudo-element animations');

  for (const literal of [
    '正在载入演示…',
    'Loading demo…',
    '正在载入 RDKit 化学引擎…',
    'Loading RDKit chemistry engine…',
    'RDKit 化学引擎载入失败',
    'RDKit chemistry engine failed to load',
    '重试 RDKit',
    'Retry RDKit'
  ]) {
    assert.ok(js.includes(literal), `Expected bilingual hero demo label in lab.js: ${literal}`);
  }
});

let playwrightCore = null;
try { playwrightCore = createRequire(new URL('e2e/package.json', import.meta.url))('playwright-core'); } catch { /* optional unless tools/e2e is installed */ }
const CHROME_PATH = process.env.E2E_CHROME || process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => existsSync(p)) || '';
const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

function buildPublicAllowlist(root) {
  const map = new Map();
  const walk = (dir, prefix) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      const rel = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile()) {
        map.set(rel, full);
        if (entry.name === 'index.html') map.set(`${prefix}/`, full);
      }
    }
  };
  walk(root, '');
  return map;
}

test(
  'hero demo locks buttons during delayed RDKit WASM load, avoids duplicate confirm, and offers above-the-fold retry on failure',
  { skip: (!playwrightCore || !CHROME_PATH) && 'Requires playwright-core (npm ci --prefix tools/e2e) and Chrome' },
  async () => {
    const files = buildPublicAllowlist(PUBLIC_DIR);
    const server = createServer((req, res) => {
      const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
      const target = files.get(pathname);
      if (!target) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': MIME[extname(target)] || 'application/octet-stream' });
      res.end(readFileSync(target));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    const browser = await playwrightCore.chromium.launch({ executablePath: CHROME_PATH, headless: true, args: ['--no-sandbox'] });

    try {
      // 1. Delayed WASM load: busy lock, no duplicate confirm(), mid-load i18n switch, no flash when already loaded
      const ctx1 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await ctx1.route('**/*', async (route) => {
        const u = new URL(route.request().url());
        if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
          await route.abort();
          return;
        }
        await route.continue();
      });

      let releaseWasm;
      let wasmGate = new Promise((r) => { releaseWasm = r; });
      await ctx1.route('**/vendor/rdkit/RDKit_minimal.wasm', async (route) => {
        await wasmGate;
        await route.continue();
      });

      const page = await ctx1.newPage();
      await page.addInitScript(() => {
        localStorage.setItem('chemhub-lab-v1', JSON.stringify({
          version: 1,
          molecules: {},
          rounds: [{ n: 1, at: '2026-10-01T00:00:00Z', origin: 'manual', label: 'Existing', total: 1, passed: 1 }],
          demo: false
        }));
      });

      let confirmCount = 0;
      page.on('dialog', async (d) => {
        if (d.type() === 'confirm') confirmCount += 1;
        await d.accept();
      });

      await page.goto(`${baseUrl}/lab/?lang=en`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#hero-demo');
      await page.waitForFunction(() => document.documentElement.lang === 'en');

      // Empty #hero-demo-status stays collapsed when idle
      const idleBox = await page.locator('#hero-demo-status').boundingBox();
      assert.equal(idleBox, null, 'Idle #hero-demo-status should stay collapsed');

      await page.click('#hero-demo');
      await page.waitForFunction(() => document.getElementById('hero-demo')?.disabled === true);

      const busyState = await page.evaluate(() => {
        const hero = document.getElementById('hero-demo');
        const load = document.getElementById('load-demo');
        const status = document.getElementById('hero-demo-status');
        return {
          heroDisabled: hero.disabled,
          heroBusy: hero.getAttribute('aria-busy'),
          heroText: hero.textContent.trim(),
          loadDisabled: load.disabled,
          loadBusy: load.getAttribute('aria-busy'),
          statusText: status.textContent.trim(),
          statusState: status.dataset.state
        };
      });
      assert.equal(confirmCount, 1, 'Expected exactly one confirm() call on first click');
      assert.equal(busyState.heroDisabled, true);
      assert.equal(busyState.heroBusy, 'true');
      assert.equal(busyState.heroText, 'Loading demo…');
      assert.equal(busyState.loadDisabled, true);
      assert.equal(busyState.loadBusy, 'true');
      assert.equal(busyState.statusState, 'loading');
      assert.match(busyState.statusText, /Loading RDKit chemistry engine…/);

      const statusBox = await page.locator('#hero-demo-status').boundingBox();
      assert.ok(statusBox && statusBox.y + statusBox.height <= 800, 'Loading status should be visible above the fold');

      // Repeat click attempts while loading must not trigger another confirm()
      await page.locator('#hero-demo').click({ force: true });
      await page.evaluate(() => {
        document.getElementById('hero-demo').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document.getElementById('load-demo').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      assert.equal(confirmCount, 1, 'Concurrent clicks while loading must not trigger duplicate confirm()');

      // Language switch mid-load re-renders hero button and inline status in active language
      await page.evaluate(() => {
        document.documentElement.lang = 'zh-CN';
        document.dispatchEvent(new CustomEvent('chemhub:i18n'));
      });
      const zhBusy = await page.evaluate(() => ({
        heroText: document.getElementById('hero-demo').textContent.trim(),
        statusText: document.getElementById('hero-demo-status').textContent.trim()
      }));
      assert.equal(zhBusy.heroText, '正在载入演示…');
      assert.match(zhBusy.statusText, /正在载入 RDKit 化学引擎…/);

      await page.evaluate(() => {
        document.documentElement.lang = 'en';
        document.dispatchEvent(new CustomEvent('chemhub:i18n'));
      });

      // Release WASM and wait for demo to finish
      releaseWasm();
      await page.waitForFunction(() => document.getElementById('hero-demo')?.disabled === false);
      await page.waitForFunction(() => document.getElementById('bench-status')?.textContent.includes('Completed 3 Rounds'));

      const postLoad = await page.evaluate(() => ({
        heroBusy: document.getElementById('hero-demo').getAttribute('aria-busy'),
        heroText: document.getElementById('hero-demo').textContent.trim(),
        statusHtml: document.getElementById('hero-demo-status').innerHTML
      }));
      assert.equal(postLoad.heroBusy, null);
      assert.equal(postLoad.heroText, 'Load demo data');
      assert.equal(postLoad.statusHtml, '');

      // Already-loaded RDKit: clicking #hero-demo must not flash #hero-demo-status
      await page.evaluate(() => {
        window.__heroStatusNonEmpty = 0;
        const el = document.getElementById('hero-demo-status');
        window.__heroObs = new MutationObserver(() => {
          if (el.innerHTML.trim()) window.__heroStatusNonEmpty += 1;
        });
        window.__heroObs.observe(el, { childList: true, subtree: true, characterData: true });
        window.scrollTo(0, 0);
      });
      await page.click('#hero-demo');
      await page.waitForFunction(() => document.getElementById('hero-demo')?.disabled === false);
      const flashed = await page.evaluate(() => {
        window.__heroObs?.disconnect();
        return window.__heroStatusNonEmpty;
      });
      assert.equal(flashed, 0, 'Clicking #hero-demo when RDKit is already loaded must not flash #hero-demo-status');
      await ctx1.close();

      // 2. RDKit failure & above-the-fold inline Retry RDKit recovery
      const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      let failWasm = true;
      let releaseRetryWasm = null;
      await ctx2.route('**/*', async (route) => {
        const u = new URL(route.request().url());
        if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
          await route.abort();
          return;
        }
        if (u.pathname.endsWith('/vendor/rdkit/RDKit_minimal.wasm')) {
          if (failWasm) {
            await route.fulfill({ status: 500, contentType: 'text/plain', body: 'boom' });
            return;
          }
          if (releaseRetryWasm) await releaseRetryWasm.promise;
        }
        await route.continue();
      });

      const page2 = await ctx2.newPage();
      await page2.goto(`${baseUrl}/lab/?lang=en`, { waitUntil: 'domcontentloaded' });
      await page2.waitForSelector('#hero-demo');
      await page2.waitForFunction(() => document.documentElement.lang === 'en');

      await page2.click('#hero-demo');
      await page2.waitForSelector('#hero-demo-status [data-retry-rdkit]');

      const retryBox = await page2.locator('#hero-demo-status [data-retry-rdkit]').boundingBox();
      assert.ok(retryBox && retryBox.y + retryBox.height <= 800, 'Retry RDKit button must render above the fold in #hero-demo-status');
      const heroAfterFail = await page2.evaluate(() => ({
        disabled: document.getElementById('hero-demo').disabled,
        busy: document.getElementById('hero-demo').getAttribute('aria-busy'),
        statusState: document.getElementById('hero-demo-status').dataset.state
      }));
      assert.equal(heroAfterFail.disabled, false);
      assert.equal(heroAfterFail.busy, null);
      assert.equal(heroAfterFail.statusState, 'error');

      // Retry from #hero-demo-status clears error, shows loading feedback, and resumes loadDemo()
      failWasm = false;
      let resolveRetry;
      releaseRetryWasm = { promise: new Promise((r) => { resolveRetry = r; }) };
      await page2.click('#hero-demo-status [data-retry-rdkit]');
      await page2.waitForFunction(() => document.getElementById('hero-demo-status')?.dataset.state === 'loading');
      const retryBusy = await page2.evaluate(() => ({
        heroDisabled: document.getElementById('hero-demo').disabled,
        heroText: document.getElementById('hero-demo').textContent.trim(),
        statusText: document.getElementById('hero-demo-status').textContent.trim()
      }));
      assert.equal(retryBusy.heroDisabled, true);
      assert.equal(retryBusy.heroText, 'Loading demo…');
      assert.match(retryBusy.statusText, /Loading RDKit chemistry engine…/);

      resolveRetry();
      await page2.waitForFunction(() => document.getElementById('bench-status')?.textContent.includes('Completed 3 Rounds'));
      const afterRetry = await page2.evaluate(() => ({
        heroDisabled: document.getElementById('hero-demo').disabled,
        statusHtml: document.getElementById('hero-demo-status').innerHTML
      }));
      assert.equal(afterRetry.heroDisabled, false);
      assert.equal(afterRetry.statusHtml, '');
      await ctx2.close();
    } finally {
      await browser.close();
      server.close();
    }
  }
);

test('MolAstriaWidgets.preserveFocus and createFocusAnchor: priority order, temp tabindex cleanup, async reclaim, and tab-away safety', () => {
  const src = readFileSync(new URL('../public/shared-widgets.js', import.meta.url), 'utf8');
  assert.match(src.slice(0, 1400), /preserveFocus/, 'shared-widgets.js header comment must document preserveFocus');

  const docListeners = new Map();
  const makeNode = (tag, attrs = {}) => {
    const attrMap = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
    const listeners = new Map();
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      id: attrs.id || '',
      hidden: false,
      disabled: false,
      isConnected: true,
      children: [],
      parentNode: null,
      get attributes() {
        return [...attrMap.entries()].map(([name, value]) => ({ name, value }));
      },
      hasAttribute(k) { return attrMap.has(k); },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      setAttribute(k, v) { attrMap.set(k, String(v)); if (k === 'id') this.id = String(v); },
      removeAttribute(k) { attrMap.delete(k); if (k === 'id') this.id = ''; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      dispatch(type, evt = {}) { for (const fn of [...(listeners.get(type) || [])]) fn({ target: this, ...evt }); },
      contains(target) {
        if (!target) return false;
        if (target === this) return true;
        return this.children.some((c) => c.contains(target));
      },
      closest() { return null; },
      querySelector(sel) {
        for (const c of this.children) {
          if (sel === '[data-retry-rdkit]' && c.hasAttribute('data-retry-rdkit')) return c;
          if (sel === 'button[data-id="ok"]' && c.tagName === 'BUTTON' && c.getAttribute('data-id') === 'ok') return c;
          const nested = c.querySelector?.(sel);
          if (nested) return nested;
        }
        return null;
      },
      appendChild(child) { child.parentNode = this; child.isConnected = true; this.children.push(child); return child; },
      clearChildren() {
        for (const c of this.children) { c.isConnected = false; c.parentNode = null; }
        this.children = [];
        if (doc.activeElement && !doc.activeElement.isConnected) doc.activeElement = doc.body;
      },
      focus(opts) {
        if (this._throwOnOptions && opts !== undefined) throw new TypeError('focus options unsupported');
        const prev = doc.activeElement;
        if (prev && prev !== this) prev.dispatch('blur');
        doc.activeElement = this;
        for (const fn of [...(docListeners.get('focusin') || [])]) fn({ target: this });
      },
    };
    return node;
  };

  const body = makeNode('body');
  const container = makeNode('div', { id: 'hero-demo-status' });
  const fallbackBtn = makeNode('button', { id: 'hero-demo' });
  const otherBtn = makeNode('button', { id: 'other-btn' });
  const bySelector = new Map([
    ['#hero-demo-status', container],
    ['#hero-demo', fallbackBtn],
    ['#other-btn', otherBtn],
  ]);
  const doc = {
    documentElement: { lang: 'en' },
    body,
    activeElement: body,
    querySelector: (sel) => bySelector.get(sel) || null,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
  };
  const win = { window: null, document: doc };
  win.window = win;
  new Function('window', 'document', src)(win, doc);
  const { preserveFocus, createFocusAnchor } = win.MolAstriaWidgets;
  assert.equal(typeof preserveFocus, 'function');
  assert.equal(typeof createFocusAnchor, 'function');

  // 1. Re-rendered matching selector inside container wins + focus options fallback works
  const btn1 = makeNode('button', { 'data-id': 'ok' });
  container.appendChild(btn1);
  btn1.focus();
  let btn2;
  preserveFocus(container, () => {
    container.clearChildren();
    btn2 = makeNode('button', { 'data-id': 'ok' });
    btn2._throwOnOptions = true; // simulate older browser throwing on focus({ preventScroll: true })
    container.appendChild(btn2);
  }, { fallback: '#hero-demo' });
  assert.equal(doc.activeElement, btn2, 'matching re-rendered element inside container must win over fallback');

  // 2. Async anchor: loading -> container with temp tabindex="-1" -> fail again -> retry button -> blur cleans tabindex
  const anchor = createFocusAnchor(() => container);
  container.clearChildren();
  const retry1 = makeNode('button', { 'data-retry-rdkit': '' });
  container.appendChild(retry1);
  retry1.focus();
  anchor.arm('[data-retry-rdkit]');

  preserveFocus(container, () => { container.clearChildren(); }, { anchor, fallback: [] });
  assert.equal(doc.activeElement, container, 'loading state must focus container fallback');
  assert.equal(container.getAttribute('tabindex'), '-1', 'temporary tabindex="-1" must be set');
  assert.equal(container.getAttribute('data-mw-focus-fallback'), 'true');

  let retry2;
  preserveFocus(container, () => {
    retry2 = makeNode('button', { 'data-retry-rdkit': '' });
    container.appendChild(retry2);
  }, { anchor, fallback: [] });
  assert.equal(doc.activeElement, retry2, 'repeated failure must restore focus to re-rendered retry button');
  assert.equal(container.getAttribute('tabindex'), null, 'temporary tabindex must be removed on blur');
  assert.equal(container.getAttribute('data-mw-focus-fallback'), null);

  // 3. Async tab-away safety: user moves focus outside container during loading -> completion must not steal focus
  retry2.focus();
  anchor.arm('[data-retry-rdkit]');
  preserveFocus(container, () => { container.clearChildren(); }, { anchor, fallback: [] });
  assert.equal(doc.activeElement, container);
  otherBtn.focus();
  assert.equal(anchor.isPending(), false, 'focusing outside container must disarm anchor');
  preserveFocus(container, () => {
    container.appendChild(makeNode('button', { 'data-retry-rdkit': '' }));
  }, { anchor, fallback: [] });
  assert.equal(doc.activeElement, otherBtn, 'retry completion must not pull focus back after user tabbed away');

  // 4. Success fallback skips disabled control and moves to enabled fallback
  const retry3 = container.querySelector('[data-retry-rdkit]');
  retry3.focus();
  anchor.arm('[data-retry-rdkit]');
  preserveFocus(container, () => { container.clearChildren(); }, { anchor, fallback: [] });
  fallbackBtn.disabled = true;
  preserveFocus(container, () => { container.clearChildren(); }, { anchor, fallback: ['#hero-demo', otherBtn] });
  assert.equal(doc.activeElement, otherBtn, 'fallback must skip disabled #hero-demo and focus enabled control');
});

test('accessibility: atlas/index.html loads ../shared-widgets.js before app.js and app.js uses preserveFocus', () => {
  const html = readFileSync(new URL('../public/atlas/index.html', import.meta.url), 'utf8');
  const widgetsIdx = html.indexOf('<script src="../shared-widgets.js" defer></script>');
  const appIdx = html.indexOf('<script src="app.js" defer></script>');
  assert.ok(widgetsIdx >= 0, 'public/atlas/index.html must load ../shared-widgets.js with defer');
  assert.ok(appIdx > widgetsIdx, '../shared-widgets.js must appear before app.js');

  const js = readFileSync(new URL('../public/atlas/app.js', import.meta.url), 'utf8');
  assert.match(js, /MolAstriaWidgets\?\.preserveFocus/, 'atlas/app.js must delegate to MolAstriaWidgets.preserveFocus');
  assert.match(js, /#empty-state/, 'atlas/app.js must fall back to #empty-state when saved list empties');
  assert.match(js, /#category-select/, 'atlas/app.js must fall back to #category-select when #clear-category is removed');
});

