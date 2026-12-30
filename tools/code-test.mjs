// 开源代码台（public/code/code-core.js）的纯逻辑测试：node --test tools/code-test.mjs
// 输入文件生成器：每个程序的关键字都对、电荷和多重度自洽检查对；本机装了 PySCF（pip install pyscf）时，
// 真的跑一遍生成的脚本，对照参考能量，再用输出解读读回来（CODE_SKIP_PYTHON=1 跳过）。
// 输出解读：xTB、ORCA、Psi4、Gaussian 的片段照这些程序真实输出的格式写，PySCF 的是本机实跑的输出；
// NWChem、CP2K、Q-Chem 用 tools/code-fixtures/ 里的真实输出（来源见那里的 README），本机有 nwchem、cp2k.psmp 时也真跑一遍。
// 每一步的结构和能量（cclib 的 atomcoords、scfenergies）对照 cclib 1.8.1 读 cclib 回归数据全文的结果（code-fixtures/cclib-geoms.json）。
// 从 SMILES 生成坐标（public/viewer/smiles3d.js）：用 tools/e2e 装的 openchemlib（npm ci --prefix tools/e2e），没装就跳过。
// 写坏了的 SMILES 和坐标、框里写名字（molecule/ 的名单，假的 PubChem）、失败的输出对应计算诊所的哪一条，都在最后一段。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const C = require('../public/code/code-core.js');
const DEMOS = require('../public/code/code-demos.js');
const S3 = require('../public/viewer/smiles3d.js');
const HERE = dirname(fileURLToPath(import.meta.url));
// Windows 上的 Git 默认把换行改成 CRLF；样本按 LF 比（示例的每一行要在样本里找到）
const fixture = (f) => readFileSync(join(HERE, 'code-fixtures', f), 'utf8').replace(/\r/g, '');

const WATER = '3\nwater\nO 0.000000 0.000000 0.117300\nH 0.000000 0.757200 -0.469200\nH 0.000000 -0.757200 -0.469200\n';
const w = C.parseXYZ(WATER).atoms;
const o2 = C.parseXYZ('O 0 0 0.6\nO 0 0 -0.6').atoms;

test('XYZ：标准格式、裸坐标、原子序数、标签和错误', () => {
  const r = C.parseXYZ(WATER);
  assert.deepEqual(r.errors, []);
  assert.equal(r.comment, 'water');
  assert.equal(C.formula(r.atoms), 'H2O');
  assert.equal(C.parseXYZ('8 0 0 0\n1 0 0 1').atoms[0].el, 'O');
  assert.deepEqual(C.parseXYZ('c1 0 0 0\nCL 1 0 0\nh_a 0 1 0').atoms.map((a) => a.el), ['C', 'Cl', 'H']);
  assert.equal(C.formula(C.parseXYZ('C 0 0 0\nH 1 0 0\nH 0 1 0\nH 0 0 1\nCl 1 1 1').atoms), 'CH3Cl');
  assert.match(C.parseXYZ('4\n\nO 0 0 0\nH 0 0 1').errors[0], /4 个原子，实际读到 2 个/);
  assert.match(C.parseXYZ('Xx 0 0 0').errors[0], /读不懂/);
  assert.match(C.parseXYZ('').errors[0], /没有读到原子/);
});

test('XYZ：小数点写成逗号的文件读对，逗号当分隔符的写法照旧', () => {
  const at = (t) => C.parseXYZ(t).atoms.map((a) => [a.el, a.x, a.y, a.z]);
  assert.deepEqual(at('2\nx\nO 0,000000 0,000000 0,117300\nH 0,0 -0,7572 2,050000'), [['O', 0, 0, 0.1173], ['H', 0, -0.7572, 2.05]]);
  assert.deepEqual(at('C 2,050000 1 -1.5'), [['C', 2.05, 1, -1.5]]);
  assert.deepEqual(at('O;0,1;0,2;0,3'), [['O', 0.1, 0.2, 0.3]]);
  for (const t of ['O, 0.1, 0.2, 0.3', 'O,0.1,0.2,0.3', 'O 0.1,0.2,0.3', 'O 0.1 0.2 0.3', 'O\t1,2,3']) assert.equal(at(t).length, 1, t);
  assert.deepEqual(at('O\t1,2,3'), [['O', 1, 2, 3]]);
});

test('电荷与多重度：偶数电子配奇数多重度', () => {
  assert.equal(C.checkSpin(w, 0, 1).ok, true);
  assert.equal(C.checkSpin(w, 0, 1).electrons, 10);
  assert.equal(C.checkSpin(w, 0, 2).ok, false);
  assert.equal(C.checkSpin(w, 1, 2).ok, true); // H2O⁺ 双重态
  assert.equal(C.checkSpin(o2, 0, 3).ok, true); // 三重态氧
  assert.match(C.checkSpin(w, 11, 1).message, /没有电子/);
  assert.match(C.checkSpin(C.parseXYZ('H 0 0 0').atoms, 0, 4).message, /最多 1 个未成对/);
  assert.equal(C.checkSpin(w, 0.5, 1).ok, false);
});

test('输入生成：每个程序的关键字', () => {
  const g = (p, o) => C.generate(p, w, { name: 'w', ...o });
  let r = g('pyscf', { method: 'B3LYP', basis: 'def2-svp', task: 'optfreq', d3: true });
  assert.match(r.text, /dft\.RKS\(mol\)\nmf\.xc = "b3lyp"/);
  assert.match(r.text, /mf\.disp = "d3bj"/);
  assert.match(r.text, /geometric_solver import optimize/);
  assert.match(r.text, /harmonic_analysis/);
  assert.match(C.generate('pyscf', o2, { method: 'HF', mult: 3 }).text, /spin=2[\s\S]*scf\.UHF\(mol\)/);
  r = g('pyscf', { method: 'CCSD(T)', task: 'opt' });
  assert.match(r.text, /scf\.RHF\(mol\)/, 'post-HF 从 RHF 出发');
  assert.doesNotMatch(r.text, /optimize/);
  assert.match(r.notes.join(), /先用 DFT 优化/);
  assert.equal(g('pyscf', { method: 'GFN2-xTB' }).supported, false);

  r = g('psi4', { method: 'B3LYP', d3: true, task: 'optfreq' });
  assert.match(r.text, /molecule \{\n  0 1\n/);
  assert.match(r.text, /optimize\('b3lyp-d3bj'\)\nfrequency\('b3lyp-d3bj'\)/);
  assert.match(C.generate('psi4', o2, { method: 'B3LYP', mult: 3 }).text, /reference uks/);
  assert.match(g('psi4', { method: 'HF' }).text, /energy\('scf'\)/);

  r = C.generate('xtb', o2, { method: 'GFN2-xTB', mult: 3, task: 'optfreq', solvent: 'water', name: 'o2' });
  assert.equal(r.run, 'xtb o2.xyz --ohess --gfn 2 --chrg 0 --uhf 2 --alpb water');
  assert.match(r.text, /^2\n/);
  assert.equal(g('xtb', { method: 'GFN-FF', task: 'opt' }).run, 'xtb w.xyz --opt --gfnff --chrg 0 --uhf 0');
  assert.equal(g('crest', { method: 'GFN2-xTB' }).run, 'crest w.xyz --gfn2 --chrg 0 --uhf 0 -T 4');

  r = g('orca', { method: 'B3LYP', basis: 'def2-tzvp', task: 'optfreq', d3: true, solvent: 'water' });
  assert.match(r.text, /^! B3LYP def2-TZVP D3BJ Opt Freq CPCM\(water\)\n/);
  assert.match(r.text, /\* xyz 0 1\n/);
  assert.match(C.generate('orca', o2, { method: 'CCSD(T)', basis: 'def2-svp', mult: 3 }).text, /^! CCSD\(T\) def2-SVP UHF def2-SVP\/C/);
  assert.match(g('orca', { method: 'GFN2-xTB', task: 'opt' }).text, /^! XTB2 Opt/);

  r = g('gaussian', { method: 'PBE0', basis: '6-31g*', task: 'optfreq', d3: true, solvent: 'water' });
  assert.match(r.text, /#p PBE1PBE\/6-31G\(d\) Opt Freq EmpiricalDispersion=GD3BJ SCRF=\(SMD,Solvent=Water\)/);
  assert.match(r.text, /\n0 1\nO /);
  assert.ok(r.text.endsWith('\n\n'), 'Gaussian 输入以空行结尾');
  assert.match(C.generate('gaussian', o2, { method: 'B3LYP', mult: 3 }).text, /#p UB3LYP\//);

  r = g('nwchem', { method: 'PBE', task: 'opt', d3: true });
  assert.match(r.text, /xc xpbe96 cpbe96\n  mult 1\n  disp vdw 4/);
  assert.match(r.text, /task dft optimize/);
  assert.match(C.generate('nwchem', o2, { method: 'HF', mult: 3 }).text, /uhf\n  nopen 2[\s\S]*task scf energy/);

  r = g('cp2k', { method: 'PBE', task: 'opt' });
  assert.match(r.text, /RUN_TYPE GEO_OPT/);
  assert.match(r.text, /POTENTIAL GTH-PBE-q6/);
  assert.match(r.text, /POTENTIAL GTH-PBE-q1/);
  assert.match(r.text, /ABC 10 12 11/, '分子大小加 10 Å 真空，向上取整');
  assert.match(g('cp2k', { method: 'GFN1-xTB' }).text, /METHOD xTB[\s\S]*GFN_TYPE 1/);
  r = g('cp2k', { method: 'GFN2-xTB' }); // CP2K 2026.2 只认 GFN_TYPE 0、1、TBLITE；写 2 会报 invalid value for enumeration（见 code-fixtures/cp2k-input-abort.out）
  assert.match(r.text, /GFN_TYPE TBLITE\n\s+&TBLITE\n\s+METHOD GFN2\n\s+&END TBLITE/);
  assert.doesNotMatch(r.text, /GFN_TYPE 2/);
  assert.ok(r.notes.some((n) => /tblite/.test(n)));
  assert.equal(g('cp2k', { method: 'GFN-FF' }).supported, false);

  r = g('ase', { method: 'GFN2-xTB', task: 'optfreq' });
  assert.match(r.text, /TBLite\(method="GFN2-xTB", charge=0, multiplicity=1\)/);
  assert.match(r.text, /BFGS[\s\S]*Vibrations/);
});

test('QCSchema：坐标换成 bohr，优化用 optimization_input', () => {
  const d = JSON.parse(C.generate('qcschema', w, { method: 'B3LYP', basis: 'cc-pvdz' }).text);
  assert.equal(d.schema_name, 'qcschema_input');
  assert.equal(d.driver, 'energy');
  assert.deepEqual(d.model, { method: 'b3lyp', basis: 'cc-pvdz' });
  assert.deepEqual(d.molecule.symbols, ['O', 'H', 'H']);
  assert.ok(Math.abs(d.molecule.geometry[4] - 0.7572 / 0.529177210903) < 1e-7);
  assert.equal(d.molecule.molecular_multiplicity, 1);
  const o = JSON.parse(C.generate('qcschema', o2, { method: 'HF', mult: 3, task: 'opt' }).text);
  assert.equal(o.schema_name, 'qcschema_optimization_input');
  assert.equal(o.input_specification.driver, 'gradient');
  assert.equal(o.input_specification.keywords.reference, 'uhf');
  assert.equal(JSON.parse(C.generate('qcschema', w, { task: 'freq' }).text).driver, 'hessian');
});

// ── 输出解读 ──
const XTB = `      -----------------------------------------------------------
     |                   =====================                   |
     |                           x T B                           |
     |                   =====================                   |
      -----------------------------------------------------------
   * xtb version 6.7.1 (edcfbbe) compiled by 'conda@1efc2f54142f' on 2024-07-22
   *** GEOMETRY OPTIMIZATION CONVERGED AFTER 5 ITERATIONS ***
           -------------------------------------------------
          |               Frequency Printout                |
           -------------------------------------------------
 projected vibrational frequencies (6 translations/rotations projected out)
eigval :       -0.00    -0.00    -0.00     0.00     0.00     0.00
eigval :     1539.13  3643.62  3651.66
 reduced masses (amu)
           -------------------------------------------------
          | TOTAL ENERGY               -5.070544440612 Eh   |
          | GRADIENT NORM               0.000057213433 Eh/α |
          | HOMO-LUMO GAP              14.645949553209 eV   |
           -------------------------------------------------
   * finished run on 2026/11/10 at 06:00:00.000
 normal termination of xtb
`;
const ORCA = `                                 *****************
                                 * O   R   C   A *
                                 *****************
               *** SCF CONVERGED AFTER   9 CYCLES ***
----------------
ORBITAL ENERGIES
----------------

  NO   OCC          E(Eh)            E(eV)
   0   2.0000     -19.141519      -520.8672
   3   2.0000      -0.313127        -8.5206
   4   2.0000      -0.247063        -6.7229
   5   0.0000       0.009880         0.2689
   6   0.0000       0.083641         2.2760

                    ********************************
                    * MULLIKEN POPULATION ANALYSIS *
                    ********************************
                    ***        THE OPTIMIZATION HAS CONVERGED     ***
-------------------------   --------------------
FINAL SINGLE POINT ENERGY       -76.407993545624
-------------------------   --------------------
-----------------------
VIBRATIONAL FREQUENCIES
-----------------------

Scaling factor for frequencies =  1.000000000  (already applied!)

     0:         0.00 cm**-1
     5:         0.00 cm**-1
     6:      -212.37 cm**-1 ***imaginary mode***
     7:      1626.37 cm**-1
     8:      3812.36 cm**-1


------------
NORMAL MODES
------------
                             ****ORCA TERMINATED NORMALLY****
`;
const PSI4 = `    Psi4: An Open-Source Ab Initio Electronic Structure Package
    Orbital Energies [Eh]
    ---------------------

    Doubly Occupied:

       1A    -20.557846     2A     -1.316181     3A     -0.677073
       4A     -0.558726     5A     -0.490383

    Virtual:

       6A      0.178011     7A      0.249490

    Final Occupation by Irrep:
  @DF-RHF Final Energy:   -76.02663273410671
	-----------------------------------------------------------
	 ==================> DF-MP2 Energies <====================
	-----------------------------------------------------------
	 Reference Energy          =     -76.0266327341067112 [Eh]
	 Correlation Energy        =      -0.2033051587254410 [Eh]
	 Total Energy              =     -76.2299378928321547 [Eh]
  Freq [cm^-1]                1625.84             3801.31             3905.24
    Optimization is complete!
*** Psi4 exiting successfully. Buy a developer a beer!
`;
const GAUSS = ` Entering Gaussian System, Link 0=g16
 SCF Done:  E(RB3LYP) =  -76.4089533787     A.U. after   10 cycles
 Optimization completed.
    -- Stationary point found.
 **********************************************************************

            Population analysis using the SCF Density.

 **********************************************************************
 Alpha  occ. eigenvalues --  -19.13780  -0.99800  -0.52102  -0.37394  -0.29140
 Alpha virt. eigenvalues --    0.06454   0.15142   0.75532   0.82341
 Frequencies --   1647.4237              3801.7062              3905.6711
 Normal termination of Gaussian 16 at Tue Nov 10 06:00:00 2026.
`;

test('输出解读：xTB', () => {
  const r = C.parseOutput(XTB);
  assert.equal(r.program, 'xtb');
  assert.equal(r.energy, -5.070544440612);
  assert.equal(r.gap, 14.645949553209);
  assert.deepEqual(r.freqs, [1539.13, 3643.62, 3651.66]);
  assert.equal(r.optConverged, true);
  assert.equal(r.normal, true);
  assert.deepEqual(r.warnings, []);
});

test('输出解读：ORCA（一个虚频）', () => {
  const r = C.parseOutput(ORCA);
  assert.equal(r.program, 'orca');
  assert.equal(r.energy, -76.407993545624);
  assert.ok(Math.abs(r.gap - (0.2689 - -6.7229)) < 1e-9);
  assert.deepEqual(r.freqs, [-212.37, 1626.37, 3812.36]);
  assert.deepEqual(r.imaginary, [-212.37]);
  assert.match(r.warnings.join(), /1 个虚频/);
  assert.equal(r.scfConverged, true);
  assert.equal(r.optConverged, true);
  assert.equal(r.normal, true);
});

test('输出解读：Psi4（MP2 能量优先于 SCF）', () => {
  const r = C.parseOutput(PSI4);
  assert.equal(r.program, 'psi4');
  assert.equal(r.energy, -76.2299378928321547);
  assert.equal(r.energyLabel, 'MP2 Total Energy');
  assert.ok(Math.abs(r.gap - (0.178011 - -0.490383) * C.HARTREE_EV) < 1e-9);
  assert.deepEqual(r.freqs, [1625.84, 3801.31, 3905.24]);
  assert.equal(r.normal, true);
  const i = C.parseOutput('Psi4: An Open-Source Ab Initio\n  Freq [cm^-1]   312.40i   1625.84\n  @RKS Final Energy:   -76.3\nPsiException: Could not converge SCF iterations in 100 iterations.');
  assert.deepEqual(i.imaginary, [-312.4]);
  assert.equal(i.scfConverged, false);
  assert.equal(i.normal, false);
});

test('输出解读：Gaussian（定宽数字连在一起也能拆）', () => {
  const r = C.parseOutput(GAUSS);
  assert.equal(r.program, 'gaussian');
  assert.equal(r.energy, -76.4089533787);
  assert.equal(r.energyLabel, 'SCF Done: E(RB3LYP)');
  assert.ok(Math.abs(r.gap - (0.06454 - -0.29140) * C.HARTREE_EV) < 1e-9);
  assert.equal(r.optConverged, true);
  assert.equal(r.normal, true);
  const mp = C.parseOutput(' Entering Gaussian System\n SCF Done:  E(RHF) =  -76.02  A.U.\n E2 =    -0.2013D+00 EUMP2 =    -0.76229D+02\n Error termination via Lnk1e');
  assert.equal(mp.energy, -76.229);
  assert.equal(mp.normal, false);
  assert.deepEqual(C.parseOutput(' Frequencies -- -1234.5678-1000.1234   12.3456\n Entering Gaussian System').imaginary, [-1234.5678, -1000.1234]);
});

test('输出解读：认不出的输出、能量差换算', () => {
  const r = C.parseOutput('hello');
  assert.equal(r.program, '');
  assert.match(r.warnings[0], /认不出/);
  const d = C.energyDiff(-76.0, -75.9);
  assert.ok(Math.abs(d.kcal - 62.7509474) < 1e-6);
  assert.ok(Math.abs(d.ev - 2.7211386245988) < 1e-9);
  assert.ok(Math.abs(d.kj - 262.5499639) < 1e-6);
});

test('许可证：各族的结论', () => {
  const v = (s) => C.licenceVerdict(s);
  assert.equal(v('MIT').family, 'permissive');
  assert.equal(v('BSD-3-Clause').verdicts.web, 'ok');
  assert.equal(v('Apache Software License').family, 'apache');
  assert.equal(v('License :: OSI Approved :: GNU Lesser General Public License v3 (LGPLv3)').family, 'lgpl');
  assert.equal(v('LGPL-3.0-or-later').verdicts.desktop, 'cond');
  assert.equal(v('GPL-2.0-only').verdicts.web, 'no');
  assert.equal(v('GPL-3.0').verdicts.service, 'ok');
  assert.equal(v('AGPL-3.0-only').verdicts.service, 'cond');
  assert.equal(v('MPL-2.0').verdicts.web, 'cond');
  assert.equal(v('CC-BY-NC-4.0').verdicts.web, 'no');
  assert.equal(v('CC-BY-SA-4.0').family, 'ccbysa');
  assert.equal(v('CC-BY-4.0').family, 'ccby');
  assert.equal(v('NOASSERTION').family, 'none');
  assert.equal(v('').verdicts.web, 'no');
  assert.equal(v('MIT OR GPL-3.0').family, 'permissive', 'OR 取最宽松');
  assert.equal(v('MIT AND GPL-3.0').family, 'gpl', 'AND 取最严');
  assert.equal(v('(Apache-2.0 OR MIT) AND LGPL-2.1').family, 'lgpl');
  for (const [use] of C.USES) assert.equal(v('NOASSERTION').verdicts.link === 'ok' && use ? true : false, true);
});

test('代码搜索：语言和计算化学仓库的筛选', () => {
  assert.deepEqual(C.searchLinks('  '), []);
  const L = C.searchLinks('def kernel', { lang: 'python', chem: true });
  const by = Object.fromEntries(L.map((x) => [x.id, decodeURIComponent(x.url)]));
  assert.match(by.github, /q=def kernel language:Python \(repo:pyscf\/pyscf OR repo:psi4\/psi4/);
  assert.match(by.github, /&type=code$/);
  assert.match(by.sourcegraph, /context:global def kernel lang:python repo:\^github\\\.com\/\(pyscf\/pyscf\|/);
  assert.match(by.grep, /filter\[lang\]\[0\]=Python/);
  assert.match(by.grep, /filter\[repo\]\[0\]=pyscf\/pyscf/);
  assert.match(C.searchLinks('x', { lang: 'cpp' })[0].url, /language%3A%22C%2B%2B%22/);
  assert.equal(L.length, 5);
});

test('软件体检：输入判断、PyPI 与 OSV 的整理', () => {
  assert.deepEqual(C.parseTarget('PySCF'), { kind: 'pypi', name: 'pyscf' });
  assert.equal(C.parseTarget('pyscf_dispersion').name, 'pyscf-dispersion');
  assert.deepEqual(C.parseTarget('https://github.com/grimme-lab/xtb.git'), { kind: 'github', owner: 'grimme-lab', repo: 'xtb', url: 'https://github.com/grimme-lab/xtb' });
  assert.equal(C.parseTarget('github.com/pyscf/pyscf/tree/master').repo, 'pyscf');
  assert.equal(C.parseTarget('https://gitlab.com/ase/ase').kind, 'gitlab');
  assert.equal(C.parseTarget('什么').kind, '');
  // 2026-11-10 https://pypi.org/pypi/pyscf/json 的相关字段
  const s = C.summarizePypi({ info: { name: 'pyscf', version: '2.15.0', license: 'Apache-2.0', license_expression: null, requires_python: '>=3.9', home_page: null, summary: 'PySCF: Python-based Simulations of Chemistry Framework', project_urls: { Documentation: 'http://www.pyscf.org', Homepage: 'http://www.pyscf.org', Repository: 'https://github.com/pyscf/pyscf' }, classifiers: ['License :: OSI Approved :: Apache Software License'] }, urls: [{ upload_time_iso_8601: '2026-11-05T05:41:29.587646Z' }] });
  assert.equal(s.licence, 'Apache-2.0');
  assert.equal(s.repo.url, 'https://github.com/pyscf/pyscf');
  assert.equal(s.released, '2026-11-05');
  assert.equal(C.summarizePypi({ info: { license: 'Copyright (c) 2020\nPermission is hereby granted…', classifiers: ['License :: OSI Approved :: MIT License'] } }).licence, 'MIT License');
  assert.equal(C.summarizePypi({ info: { license_expression: 'LGPL-3.0-or-later' } }).licence, 'LGPL-3.0-or-later');
  const v = C.summarizeOsv({ vulns: [{ id: 'GHSA-xxxx-yyyy', aliases: ['CVE-2024-1', 'PYSEC-1'], details: 'first line\nmore', database_specific: { severity: 'HIGH' } }] });
  assert.deepEqual(v, [{ id: 'GHSA-xxxx-yyyy', aliases: ['CVE-2024-1'], summary: 'first line', severity: 'HIGH', url: 'https://osv.dev/vulnerability/GHSA-xxxx-yyyy' }]);
  assert.deepEqual(C.summarizeOsv({}), []);
});

test('XYZ：多帧（构象、自旋态、轨迹）选一帧', () => {
  const two = `${WATER}3\nwater, stretched\nO 0 0 0.2\nH 0 0.8 -0.5\nH 0 -0.8 -0.5\n`;
  let r = C.parseXYZ(two);
  assert.equal(r.frames, 2);
  assert.equal(r.frame, 0);
  assert.deepEqual(r.comments, ['water', 'water, stretched']);
  assert.equal(r.atoms[0].z, 0.1173);
  r = C.parseXYZ(two, 1);
  assert.equal(r.comment, 'water, stretched');
  assert.equal(r.atoms[0].z, 0.2);
  assert.equal(C.parseXYZ(two, 9).frame, 1, '超出范围就用最后一帧');
  assert.equal(C.parseXYZ(two, -3).frame, 0);
  // 帧之间可以有空行，原子数可以不同（反应里的几个分子）
  r = C.parseXYZ(`2\nH2\nH 0 0 0\nH 0 0 0.74\n\n${WATER}`, 1);
  assert.equal(r.frames, 2);
  assert.equal(C.formula(r.atoms), 'H2O');
  // 单帧照旧；不像多帧的文字也照单帧读，原来的报错不变
  assert.equal(C.parseXYZ(WATER).frames, 1);
  assert.equal(C.splitFrames(WATER), null);
  assert.match(C.parseXYZ('4\n\nO 0 0 0\nH 0 0 1').errors[0], /4 个原子，实际读到 2 个/);
  assert.equal(C.splitFrames('O 0 0 0\nH 0 0 1'), null);
  // 报错的行号按整个文件数，多帧时说是第几帧
  const bad = '3\nf1\nO 0 0 0\nH 0 0 1\nH 0 1 0\n3\nf2\nO 0 0 0\nXx 0 0 1\nH 0 1 0\n';
  assert.deepEqual(C.parseXYZ(bad, 1).errors, ['第 9 行读不懂：Xx 0 0 1']);
  assert.deepEqual(C.parseXYZ(bad, 0).errors, []);
  assert.deepEqual(C.parseXYZ('\n\nO 0 0 0\nH 0 0\n').errors, ['第 4 行读不懂：H 0 0'], '前面的空行也算行号');
  assert.deepEqual(C.parseXYZ('3\nw\nO 0 0 0\nH 0 0 1\nH 0 1 0\n3\nw2\nO 0 0 0\n# 注释\nH 0 1 0\n', 1).errors, ['第 2 帧写的是 3 个原子，实际读到 2 个']);
});

// ── NWChem、CP2K、Q-Chem：真实输出 ──
const near = (a, b, tol, msg) => assert.ok(a !== null && Math.abs(a - b) < tol, `${msg || ''} ${a} ≠ ${b}`);
const OUTS = [
  // [文件, 程序, 能量, { 其他要核对的 }]
  ['nwchem-water-b3lyp-optfreq.out', 'nwchem', -76.407024141046, { normal: true, scf: true, opt: true, gap: 9.673, freqs: [1710.83, 3721.07, 3844.86] }],
  ['nwchem-water-mp2.out', 'nwchem', -76.230775616089, { normal: true, label: /MP2/ }],
  ['nwchem-water-ccsdt.out', 'nwchem', -75.01252910731762, { normal: true, label: /CCSD\(T\)/ }],
  ['nwchem-o2-uhf.out', 'nwchem', -147.633942066969, { normal: true, gap: 18.638, gapNote: true }],
  ['nwchem-o2-tce-ccsdt.out', 'nwchem', -147.74259162487206, { normal: true, label: /CCSD\(T\).*TCE/, gap: 18.638, gapNote: true }],
  ['nwchem-scf-fail.out', 'nwchem', undefined, { normal: false, scf: false, error: 'dft energy failed' }],
  ['nwchem-opt-fail.out', 'nwchem', undefined, { normal: false, opt: false, error: 'dft optimize failed' }],
  ['nwchem-input-error.out', 'nwchem', null, { normal: false, error: 'scf_input: unrecognized directive' }],
  // 数值差分：最后一个能量是某个位移结构的，要取参考结构的那一次
  ['nwchem-water-cosmo-freq.out', 'nwchem', -75.23204617842, { normal: true, freqs: [1734.01, 4328.85, 4608.44] }], // COSMO 没有解析 Hessian，走有限差分
  ['nwchem-water-mp2-freq.out', 'nwchem', -74.998568775084, { normal: true, label: /MP2/, freqs: [1896.98, 4414.78, 4715.02] }],
  ['nwchem-water-ccsdt-opt.out', 'nwchem', -75.02321343686762, { normal: true, opt: true, label: /CCSD\(T\)/ }], // 数值梯度；“@ 3 -75.02321344”
  ['nwchem-water-two-opt.out', 'nwchem', -76.407024389851, { normal: false, opt: false, error: 'dft optimize failed' }], // 先 SCF 优化收敛，再 DFT 优化没收敛
  ['cp2k-water-pbe-opt.out', 'cp2k', -17.219621443226934, { normal: true, scf: true, opt: true, gap: null }],
  ['cp2k-water-pbe-freq.out', 'cp2k', null, { normal: true, freqs: [1577.11, 3878.43, 3986.16], warn: /PROJECT-r-0\.out/ }],
  ['cp2k-o2-uks.out', 'cp2k', -31.927136079422276, { normal: true, scf: true }],
  ['cp2k-water-gfn1.out', 'cp2k', -5.768733676277428, { normal: true, scf: true }],
  ['cp2k-scf-fail.out', 'cp2k', null, { normal: false, scf: false, error: /^SCF run NOT converged/ }],
  ['cp2k-opt-fail.out', 'cp2k', -17.219605246001397, { normal: true, opt: false }],
  ['cp2k-input-abort.out', 'cp2k', null, { normal: false, error: 'invalid value for enumeration:2' }],
  ['qchem-dvb-gopt.out', 'qchem', -382.3082955186, { normal: true, opt: true, gap: 5.170 }],
  ['qchem-dvb-raman.out', 'qchem', -382.3003620945, { normal: true, imaginary: [-106.88, -102.92], nfreqs: 54 }], // 有限差分前的参考结构
  ['qchem-water-mp4.out', 'qchem', -75.016143404, { normal: true, label: /^EMP4$/ }],
  ['qchem-dvb-cation-uhf.out', 'qchem', -382.0653088345, { normal: true, gap: 1.823, gapNote: true }],
  ['qchem-water-ccsdt.out', 'qchem', -75.0177603, { label: /CCSD\(T\)/ }],
  ['qchem-water-mp2.out', 'qchem', -75.00228214, { label: /MP2/ }],
  ['qchem-water-ir-anharm.out', 'qchem', -75.2909617066, { freqs: [1860.1, 3939.13, 4272.66] }], // 非谐分析后面又印一遍频率，只算一次
  ['qchem6-water-smd.out', 'qchem', -74.9672988069, { normal: true }],
];
for (const [file, prog, energy, x] of OUTS) {
  test(`输出解读：${file}`, () => {
    const r = C.parseOutput(fixture(file));
    assert.equal(r.program, prog);
    if (energy === null) assert.equal(r.energy, null);
    else if (energy !== undefined) near(r.energy, energy, 1e-9, 'E');
    if ('normal' in x) assert.equal(r.normal, x.normal);
    if ('scf' in x) assert.equal(r.scfConverged, x.scf);
    if ('opt' in x) assert.equal(r.optConverged, x.opt);
    if (x.gap === null) assert.equal(r.gap, null);
    else if (x.gap !== undefined) near(r.gap, x.gap, 5e-4, 'gap');
    if (x.gapNote) assert.match(r.gapNote, /开壳层/);
    else assert.equal(r.gapNote, '');
    if (x.label) assert.match(r.energyLabel, x.label);
    if (x.freqs) { assert.equal(r.freqs.length, x.freqs.length); x.freqs.forEach((v, i) => near(r.freqs[i], v, 0.01, `ν${i + 1}`)); }
    if (x.nfreqs) assert.equal(r.freqs.length, x.nfreqs);
    if (x.imaginary) assert.deepEqual(r.imaginary, x.imaginary);
    else assert.deepEqual(r.imaginary, []);
    if (x.error instanceof RegExp) assert.match(r.errorText, x.error);
    else if (x.error) assert.equal(r.errorText, x.error);
    if (x.error) assert.ok(r.warnings.some((w) => w.includes(r.errorText)), '报错写进提示');
    if (x.warn) assert.ok(r.warnings.some((w) => x.warn.test(w)), r.warnings.join(' / '));
    assert.deepEqual(C.parseOutput(fixture(file), prog), r, '自动识别和指定程序，结果一样');
  });
}

test('输出解读：程序选错了不该从别家的输出里读出能量', () => {
  // 唯一的例外：Psi4 和 Q-Chem 印 CCSD(T) 能量的那一行一字不差（“CCSD(T) total energy = …”），分不出来
  const SAME_LINE = new Set(['psi4 qchem-water-ccsdt.out']);
  for (const [file, prog] of OUTS) {
    for (const other of ['xtb', 'orca', 'psi4', 'gaussian', 'pyscf', 'nwchem', 'cp2k', 'qchem']) {
      if (other === prog || SAME_LINE.has(`${other} ${file}`)) continue;
      assert.equal(C.parseOutput(fixture(file), other).energy, null, `${file} 当成 ${other} 读`);
    }
  }
});

test('输出解读：NWChem 里正常的 CCSD 也会印 “IO error message >End of File”，不算出错', () => {
  const t = fixture('nwchem-water-ccsdt.out');
  assert.match(t, /IO error message >End of File\n\s+file_read_ga: failing reading[\s\S]*Failed reading restart vector/);
  const r = C.parseOutput(t);
  assert.equal(r.normal, true);
  assert.equal(r.errorText, '');
});

test('输出解读：Q-Chem 的报错（照手册格式写的一段，没有真实样本）', () => {
  const t = ' Welcome to Q-Chem\n\n Q-Chem fatal error occurred in module /home/qchem/libgen/molecule.C, line 1234:\n\n  Wrong number of electrons for given multiplicity\n\n';
  const r = C.parseOutput(t);
  assert.equal(r.program, 'qchem');
  assert.equal(r.normal, false);
  assert.equal(r.errorText, 'Wrong number of electrons for given multiplicity');
});

test('输出解读：样本里确实有数值差分（不然上面几条测不到要测的东西）', () => {
  const after = (file, marker, re) => { const t = fixture(file); const i = t.lastIndexOf(marker); assert.ok(i > 0, `${file} 里有 ${marker}`); return [...t.slice(i).matchAll(re)].length; };
  assert.ok(after('nwchem-water-cosmo-freq.out', 'Finite-difference Hessian', /Total DFT energy =/g) > 10);
  assert.ok(after('nwchem-water-mp2-freq.out', 'Finite-difference Hessian', /Total MP2 energy/g) > 10);
  assert.ok(after('nwchem-water-ccsdt-opt.out', 'Numerical Gradients Module', /Total CCSD\(T\) energy:/g) > 3);
  assert.ok(after('qchem-dvb-raman.out', '# Starting finite difference', /Total energy in the final basis set/g) > 10);
  assert.match(fixture('nwchem-water-two-opt.out'), /Optimization converged[\s\S]*Failed to converge in maximum number of steps/);
});

test('输出解读：CP2K 7.x 以前的写法 “energy (a.u.):”', () => {
  const t = fixture('cp2k-water-pbe-opt.out').replace(/energy \[hartree\]/g, 'energy (a.u.):');
  assert.match(t, /ENERGY\| Total FORCE_EVAL \( QS \) energy \(a\.u\.\):/);
  near(C.parseOutput(t).energy, -17.219621443226934, 1e-9, 'E');
});

test('输出解读：多个 task / job 只看最后一个，Q-Chem 只有有限差分的能量时不硬给一个', () => {
  // NWChem：先 MP2 单点，再 DFT 单点：最终能量是 DFT 的（以前会挑“级别最高”的 MP2）
  const nw = (body) => `Northwest Computational Chemistry Package (NWChem) 7.2.2\n${body}\n Total times  cpu:        1.0s\n`;
  let r = C.parseOutput(nw('                                NWChem Input Module\n         Total SCF energy =    -74.963023129097\n          Total MP2 energy           -74.998568775084\n Task  times  cpu:        0.1s\n                                NWChem Input Module\n         Total DFT energy =      -75.312345678901\n Task  times  cpu:        0.1s'));
  near(r.energy, -75.312345678901, 1e-12, 'E');
  assert.equal(r.energyLabel, 'Total DFT energy');
  // Q-Chem：极化率用外加电场的有限差分算，没有不加电场的能量
  r = C.parseOutput(' Welcome to Q-Chem\n # Starting finite difference calculation for IDERIV  #\n Total energy in the final basis set = -7.2328981140\n Total energy in the final basis set = -7.2328624033\n');
  assert.equal(r.energy, null);
  assert.ok(r.warnings.some((w) => /有限差分/.test(w)), r.warnings.join(' / '));
});

test('输出解读：每一步的结构和 SCF 能量，对照 cclib 读全文的结果（Gaussian、ORCA、Psi4、NWChem、Q-Chem）', () => {
  const ref = JSON.parse(fixture('cclib-geoms.json'));
  const progs = { 'gaussian16-dvb-gopt.out': 'gaussian', 'orca5-dvb-gopt.out': 'orca', 'psi4-dvb-gopt.out': 'psi4', 'nwchem7-dvb-gopt.out': 'nwchem', 'qchem-dvb-gopt.out': 'qchem' };
  for (const [file, prog] of Object.entries(progs)) {
    const r = C.parseOutput(fixture(file)), want = ref[file];
    assert.equal(r.program, prog, file);
    const fin = r.geoms.at(-1);
    assert.ok(r.geoms.length >= 4, `${file}: an optimisation has several structures (${r.geoms.length})`);
    assert.deepEqual(fin.map((a) => C.Z[a.el]), want.atomnos, `${file}: elements`);
    fin.forEach((a, i) => [a.x, a.y, a.z].forEach((v, k) => assert.ok(Math.abs(v - want.final[i][k]) < 2e-6, `${file}: atom ${i}`)));
    // cclib keeps every SCF of the optimisation; NWChem also prints the DFT energy of the guess, so ours may have more
    want.scf_hartree.forEach((e) => assert.ok(r.steps.some((x) => Math.abs(x - e) < 2e-6), `${file}: SCF ${e}`));
    assert.ok(Math.abs(r.steps.at(-1) - r.energy) < 1e-6 || prog === 'nwchem', `${file}: the last step is the final energy`);
    // the trajectory as multi-frame XYZ reads back
    const xyz = C.framesToXyz(r.geoms, r.steps, 'dvb');
    const back = C.parseXYZ(xyz, r.geoms.length - 1);
    assert.equal(back.frames, r.geoms.length);
    assert.deepEqual(back.errors, []);
  }
});

test('输出解读：xTB 优化（xtb 6.7.1 实跑）的最终结构和每一轮的能量', () => {
  const r = C.parseOutput(fixture('xtb-water-opt.out'));
  assert.equal(r.program, 'xtb');
  assert.equal(r.geoms.length, 1);
  assert.deepEqual(r.geoms[0].map((a) => a.el), ['O', 'H', 'H']);
  assert.ok(Math.abs(Math.hypot(r.geoms[0][1].x - r.geoms[0][0].x, r.geoms[0][1].y - r.geoms[0][0].y, r.geoms[0][1].z - r.geoms[0][0].z) - 0.96) < 0.02);
  assert.deepEqual(r.steps, [-5.0620388, -5.0694016, -5.0703253, -5.0705409, -5.0705444]);
  assert.equal(r.optConverged, true);
  // a single point prints no "final structure": no geometry, one energy
  const sp = C.parseOutput('x T B\n          | TOTAL ENERGY               -5.070375897275 Eh   |\n');
  assert.deepEqual([sp.geoms, sp.steps], [[], [-5.070375897275]]);
});

test('读输出的示例：每一段都能读对', () => {
  assert.deepEqual(Object.keys(DEMOS), ['gaussian-ir', 'orca', 'nwchem', 'cp2k', 'qchem']);
  const r = Object.fromEntries(Object.entries(DEMOS).map(([k, t]) => [k, C.parseOutput(t)]));
  for (const k of Object.keys(DEMOS)) assert.equal(r[k].program, k.replace(/-ir$/, ''));
  assert.equal(r['gaussian-ir'].ir.length, 54);
  assert.deepEqual(r.orca.imaginary, [-212.37]);
  near(r.nwchem.energy, -76.407024141046, 1e-12);
  assert.deepEqual(r.nwchem.freqs, [1710.83, 3721.07, 3844.86]);
  near(r.nwchem.gap, 9.673, 5e-4);
  assert.equal(r.cp2k.optConverged, false);
  assert.match(r.qchem.gapNote, /开壳层/);
  // 示例里的数字都摘自真实输出：每一行能在对应的样本文件里找到
  for (const [k, file] of [['gaussian-ir', 'ir-gaussian16-dvb.out'], ['cp2k', 'cp2k-opt-fail.out'], ['qchem', 'qchem-dvb-cation-uhf.out'], ['nwchem', 'nwchem-water-b3lyp-optfreq.out']]) {
    const src = new Set(fixture(file).split('\n'));
    for (const line of DEMOS[k].split('\n')) if (line.trim()) assert.ok(src.has(line), `${k}: ${line}`);
  }
});

// ── 从 SMILES 生成三维坐标（OpenChemLib） ──
const OCL_PATH = join(HERE, 'e2e', 'node_modules', 'openchemlib', 'dist', 'openchemlib.js');
let OCL = null;
if (existsSync(OCL_PATH)) {
  OCL = await import(pathToFileURL(OCL_PATH).href);
  OCL.Resources.registerFromNodejs();
}
const noOCL = !OCL && '没装 openchemlib（npm ci --prefix tools/e2e）';
const pos = (r, k = 0) => r.frames[k].atoms;
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** 手性中心四个邻居的有符号体积：两个对映体符号相反。 */
function chiralVolume(atoms, c, nbrs) {
  const [a, b, d] = nbrs.map((i) => [atoms[i].x - atoms[c].x, atoms[i].y - atoms[c].y, atoms[i].z - atoms[c].z]);
  return a[0] * (b[1] * d[2] - b[2] * d[1]) - a[1] * (b[0] * d[2] - b[2] * d[0]) + a[2] * (b[0] * d[1] - b[1] * d[0]);
}
const neighbours = (atoms, i, cut = 1.7) => atoms.map((a, j) => [j, dist(a, atoms[i])]).filter(([j, d]) => j !== i && d < cut).map(([j]) => j);

test('SMILES → 坐标：小分子、电荷、自由基、键长合理', { skip: noOCL }, () => {
  let r = S3.embed(OCL, 'O');
  assert.equal(r.frames.length, 1);
  assert.equal(C.formula(pos(r)), 'H2O');
  for (const h of [1, 2]) near(dist(pos(r)[0], pos(r)[h]), 0.97, 0.05, 'O–H');
  assert.deepEqual([r.charge, r.mult, r.warnings], [0, 1, []]);
  r = S3.embed(OCL, 'CC(=O)[O-]');
  assert.deepEqual([r.charge, r.mult], [-1, 1]);
  assert.equal(C.checkSpin(pos(r), r.charge, r.mult).ok, true);
  r = S3.embed(OCL, '[NH4+]');
  assert.deepEqual([r.charge, C.formula(pos(r))], [1, 'H4N']);
  r = S3.embed(OCL, '[CH3]');
  assert.deepEqual([r.unpaired, r.mult], [1, 2]);
  assert.ok(r.warnings.includes('radical'));
  assert.equal(C.checkSpin(pos(r), r.charge, r.mult).ok, true);
  r = S3.embed(OCL, '[Na+].[Cl-]');
  assert.ok(r.warnings.includes('fragments'));
  // 几何中心在原点；多帧 XYZ 能被代码台读回来
  r = S3.embed(OCL, 'CCCC');
  const c = pos(r).reduce((s, a) => s + a.x + a.y + a.z, 0);
  near(c, 0, 1e-4, '中心');
  const xyz = S3.toXYZ(r);
  const back = C.parseXYZ(xyz, r.frames.length - 1);
  assert.equal(back.frames, r.frames.length);
  assert.deepEqual(back.errors, []);
  assert.match(back.comments[0], /^conformer 1\/\d+ from SMILES CCCC \| MMFF94s\+ E = -?\d+\.\d{3} kcal\/mol$/);
  for (let k = 1; k < r.frames.length; k++) assert.ok(r.frames[k].energy >= r.frames[k - 1].energy, '按能量排好');
});

test('SMILES → 坐标：立体构型照写的来（L / D 丙氨酸、顺反二氟乙烯）', { skip: noOCL }, () => {
  const sign = (smi) => {
    const r = S3.embed(OCL, smi);
    assert.equal(r.unspecified, 0);
    return r.frames.map((f) => {
      const a = f.atoms, ca = 1; // C[C@H](N)C(=O)O：第 1 个原子是 α 碳
      const heavy = neighbours(a, ca).filter((j) => a[j].el !== 'H').sort((x, y) => x - y); // 甲基 C0、N2、羧基 C3
      return Math.sign(chiralVolume(a, ca, heavy));
    });
  };
  const L = sign('C[C@H](N)C(=O)O'), D = sign('C[C@@H](N)C(=O)O');
  assert.ok(L.every((s) => s === L[0]) && D.every((s) => s === D[0]), '每个构象都是同一个对映体');
  assert.equal(L[0], -D[0], 'L 和 D 符号相反');
  // 绝对构型：C[C@H](N)C(=O)O 的 @ 是从 C0 看过去，H、N2、C3 逆时针，混合积 (C0−C1)·((N2−C1)×(C3−C1)) 为正
  assert.equal(L[0], 1, '镜像了');
  const ff = (smi) => { const a = pos(S3.embed(OCL, smi)); const f = a.map((x, i) => [x, i]).filter(([x]) => x.el === 'F'); return dist(f[0][0], f[1][0]); };
  const trans = ff('F/C=C/F'), cis = ff('F/C=C\\F');
  assert.ok(trans > 3.3 && cis < 3.0, `反式 F–F ${trans.toFixed(2)} Å，顺式 ${cis.toFixed(2)} Å`);
});

test('SMILES → 坐标：没写的构型定成一种并提示，坏 SMILES 和力场不认识的分子', { skip: noOCL }, () => {
  let r = S3.embed(OCL, 'CC(N)C(=O)O');
  assert.equal(r.unspecified, 1);
  assert.ok(r.warnings.includes('unspecified'));
  assert.match(r.fixedSmiles, /@/);
  assert.equal(r.stereoSmiles, r.fixedSmiles);
  // 定下的是哪一个，每个构象就都是哪一个：原子顺序跟着补了构型的 SMILES 走，所以按几何找 α 碳和它的三个重原子邻居
  const signs = r.frames.map(({ atoms: a }) => {
    const ca = a.findIndex((x, i) => x.el === 'C' && neighbours(a, i).some((j) => a[j].el === 'N'));
    const nb = neighbours(a, ca).filter((j) => a[j].el !== 'H');
    const me = nb.find((j) => a[j].el === 'C' && !neighbours(a, j).some((k) => a[k].el === 'O'));
    const co = nb.find((j) => a[j].el === 'C' && j !== me), n = nb.find((j) => a[j].el === 'N');
    return Math.sign(chiralVolume(a, ca, [me, n, co])); // 和上面 L 丙氨酸同样的顺序：L 是 +1
  });
  assert.ok(signs.every((x) => x === signs[0]), String(signs));
  const isL = OCL.Molecule.fromSmiles(r.fixedSmiles).getIDCode() === OCL.Molecule.fromSmiles('C[C@H](N)C(=O)O').getIDCode();
  assert.equal(signs[0], isL ? 1 : -1, `${r.fixedSmiles} 和坐标对得上`);
  r = S3.embed(OCL, 'O=O');
  assert.ok(r.warnings.includes('no-forcefield'));
  assert.equal(r.frames.length, 1);
  assert.equal(r.frames[0].energy, null);
  assert.match(S3.toXYZ(r), /not optimised/);
  assert.equal(S3.embed(OCL, '').error, 'empty');
  assert.deepEqual(S3.embed(OCL, 'c1ccccc1 C'), { error: 'parse', detail: 'whitespace' });
  r = S3.embed(OCL, 'C1CC');
  assert.equal(r.error, 'parse');
  assert.match(r.detail, /ring closure/);
  r = S3.embed(OCL, 'C'.repeat(101));
  assert.deepEqual([r.error, r.heavy, r.max], ['big', 101, 100]);
  for (const smi of ['OB(O)[*:1]', 'CC*', '[*]c1ccccc1']) assert.equal(S3.embed(OCL, smi).error, 'rgroup', `${smi}：连接点不能悄悄变成碳`);
});

test('SMILES → 坐标：多重度的奇偶总是对的，孤立原子按洪特规则', { skip: noOCL }, () => {
  // OpenChemLib 读这些方括号原子时不标自由基；电子数是奇数，多重度至少是 2
  for (const [smi, mult] of [['[H]', 2], ['[Li]', 2], ['[Na]', 2], ['[CH]', 2], ['[NH4]', 2], ['[Cu+2]', 2], ['[Cu]', 2], ['[N]', 4], ['[P]', 4], ['[C]', 3], ['[O]', 3], ['[C-]', 4], ['[Ar]', 1], ['[Na+]', 1], ['[Cl-]', 1], ['[Fe+2]', 1]]) {
    const r = S3.embed(OCL, smi);
    assert.equal(r.mult, mult, smi);
    assert.equal(C.checkSpin(pos(r), r.charge, r.mult).ok, true, smi);
  }
  assert.ok(S3.embed(OCL, '[C]').warnings.includes('atom'));
  assert.ok(S3.embed(OCL, '[Fe+2]').warnings.includes('atom-check'), '过渡金属只按奇偶，提示查表');
  assert.deepEqual(S3.embed(OCL, '[Ar]').warnings, [], '闭壳层的单个原子不用提示');
});

test('SMILES → 坐标：方括号原子的氢数被改了就报错（O=[N]=O 不能变成 HNO2）', { skip: noOCL }, () => {
  assert.deepEqual(S3.embed(OCL, 'O=[N]=O'), { error: 'hcount', detail: '[N]', want: 0, got: 1 });
  assert.equal(S3.embed(OCL, '[N](=O)=O').error, 'hcount');
  const r = S3.embed(OCL, 'N(=O)[O]');
  assert.deepEqual([C.formula(pos(r)), r.mult], ['NO2', 2]);
  // 这些都是照写的读，不能误报
  for (const smi of ['[nH]1cccc1', '[NH4+]', '[C@@H](N)(C)C(=O)O', 'C[N+](C)(C)C', '[O-]S(=O)(=O)[O-]', '[B-](F)(F)(F)F', '[PH4+]', 'c1cc[n+]([O-])cc1', '[13CH4]', '[2H]C([2H])([2H])O', '[H]C([H])([H])O', '[Cu+2]', '[O-][N+]=O', 'C[Si](C)(C)C', '[OH-]', '[se]1cccc1', '[C-]#[O+]', '[NH3+]CC([O-])=O']) {
    assert.notEqual(S3.embed(OCL, smi).error, 'hcount', smi);
  }
});

test('SMILES → 坐标：阻转异构体、I₃⁻ 不再误报立体构型；力场给 NaN 的构象排在最后', { skip: noOCL }, () => {
  let r = S3.embed(OCL, 'Oc1ccc2ccccc2c1-c1c(O)ccc2ccccc12'); // 联萘酚：轴手性写不进 SMILES
  assert.equal(r.error, undefined);
  assert.equal(C.formula(pos(r)), 'C20H14O2');
  for (const smi of ['I[I-]I', 'Cl[I-]Cl']) assert.equal(S3.embed(OCL, smi).error, undefined, smi);
  r = S3.embed(OCL, 'CCCCC=[N+]=[N-]'); // 重氮化合物：MMFF94 对一部分构象给 NaN
  const E = r.frames.map((f) => f.energy);
  assert.ok(E.some((e) => e === null) && E.some((e) => e !== null), String(E));
  const firstNull = E.indexOf(null);
  assert.ok(E.slice(firstNull).every((e) => e === null), '没优化的排在最后');
  for (let k = 1; k < firstNull; k++) assert.ok(E[k] >= E[k - 1], '优化过的按能量排好');
  assert.ok(r.warnings.includes('partly-optimised'));
  assert.doesNotMatch(S3.toXYZ(r), /NaN/);
  r = S3.embed(OCL, 'C=[N+]=[N-]');
  assert.deepEqual([r.forcefield, r.frames[0].energy], ['', null]);
  assert.ok(r.warnings.includes('no-forcefield'));
});

test('SMILES → 坐标：去重要能量和几何都一样（布洛芬的几个构象能量很接近，不能当成同一个）', { skip: noOCL }, () => {
  const r = S3.embed(OCL, 'CC(C)Cc1ccc(cc1)[C@@H](C)C(=O)O');
  assert.ok(r.frames.length >= 5, `留下 ${r.frames.length} 个`);
  const fp = (atoms) => { const h = atoms.filter((a) => a.el !== 'H'), d = []; for (let i = 0; i < h.length; i++) for (let j = i + 1; j < h.length; j++) d.push(dist(h[i], h[j])); return d.sort((a, b) => a - b); };
  for (let i = 0; i < r.frames.length; i++) for (let j = i + 1; j < r.frames.length; j++) {
    const a = fp(r.frames[i].atoms), b = fp(r.frames[j].atoms);
    const same = Math.abs(r.frames[i].energy - r.frames[j].energy) < 0.01 && a.every((v, k) => Math.abs(v - b[k]) < 0.1);
    assert.ok(!same, `第 ${i + 1} 和第 ${j + 1} 个是同一个构象`);
  }
  // 真正重复的（直链烷烃的镜像）照样合并
  const hex = S3.embed(OCL, 'CCCCCC');
  assert.ok(hex.frames.length < hex.tried, `${hex.frames.length} / ${hex.tried}`);
});

// ── 真的跑 PySCF ──
let hasPyscf = false;
if (!process.env.CODE_SKIP_PYTHON) {
  try { execFileSync('python3', ['-c', 'import pyscf'], { stdio: 'ignore' }); hasPyscf = true; } catch { /* 没装 */ }
}
test('生成的 PySCF 脚本能跑：水 HF/STO-3G 单点和频率、氧气三重态 UHF，输出解读读回来', { skip: !hasPyscf && '本机没装 PySCF（pip install pyscf）' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'code-test-'));
  try {
    const run = (atoms, o) => {
      const g = C.generate('pyscf', atoms, { name: 't', ...o });
      writeFileSync(join(dir, 't.py'), g.text);
      return execFileSync('python3', ['-I', join(dir, 't.py')], { encoding: 'utf8', timeout: 300000 });
    };
    let out = run(w, { method: 'HF', basis: 'sto-3g', task: 'freq' });
    let r = C.parseOutput(out);
    assert.equal(r.program, 'pyscf');
    // 参考值：同一几何，PySCF 2.15 RHF/STO-3G
    assert.ok(Math.abs(r.energy - -74.9630231384613) < 1e-6, `E = ${r.energy}`);
    assert.equal(r.scfConverged, true);
    const fr = (/Frequencies \/ cm\^-1: \[([^\]]+)\]/.exec(out) || [])[1].trim().split(/\s+/).map(Number);
    assert.equal(fr.length, 3);
    assert.ok(fr.every((x) => x > 1500 && x < 5000), String(fr));
    out = run(o2, { method: 'HF', basis: 'sto-3g', mult: 3 });
    r = C.parseOutput(out);
    assert.match(out, /2S\+1 = 3\.0/);
    assert.ok(r.energy < -145 && r.energy > -150, `E = ${r.energy}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ── 本机有 NWChem、CP2K 时真跑生成的输入（CI 里没有，跳过） ──
const onPath = (cmd) => { try { execFileSync('which', [cmd], { stdio: 'ignore', timeout: 20000 }); return true; } catch { return false; } };
const NWCHEM = !process.env.CODE_SKIP_PYTHON && onPath('nwchem');
const CP2K = !process.env.CODE_SKIP_PYTHON && (process.env.CP2K_EXE || (onPath('cp2k.psmp') ? 'cp2k.psmp' : ''));
test('生成的 NWChem 输入能跑：水 HF/STO-3G，和 PySCF 的参考能量一致', { skip: !NWCHEM && '本机没有 nwchem' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'code-nw-'));
  try {
    const g = C.generate('nwchem', w, { method: 'HF', basis: 'sto-3g', name: 't' });
    writeFileSync(join(dir, g.filename), g.text);
    const out = execFileSync('nwchem', [g.filename], { cwd: dir, encoding: 'utf8', timeout: 300000 });
    const r = C.parseOutput(out);
    assert.equal(r.program, 'nwchem');
    assert.equal(r.normal, true);
    near(r.energy, -74.9630231384613, 1e-6, 'E'); // 同一几何，PySCF RHF/STO-3G
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('生成的 CP2K 输入能跑：水 GFN1-xTB 单点', { skip: !CP2K && '本机没有 cp2k.psmp（或设 CP2K_EXE）' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'code-cp-'));
  try {
    const g = C.generate('cp2k', w, { method: 'GFN1-xTB', name: 't' });
    writeFileSync(join(dir, g.filename), g.text);
    execFileSync(CP2K, ['-i', g.filename, '-o', 't.out'], { cwd: dir, stdio: 'ignore', timeout: 300000 });
    const r = C.parseOutput(readFileSync(join(dir, 't.out'), 'utf8'));
    assert.equal(r.program, 'cp2k');
    assert.equal(r.normal, true);
    near(r.energy, -5.768733676277428, 1e-6, 'E'); // CP2K 2026.2 跑同一个输入的结果（code-fixtures/cp2k-water-gfn1.out）
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('一份输出里有两次频率计算（Gaussian 的 Link1、Psi4 的两次 frequency()）：频率和红外只留最后一次，不叠在一起', () => {
  const g = (nu, inten) => ` Harmonic frequencies (cm**-1), IR intensities (KM/Mole), Raman scattering\n                      1                      2                      3\n Frequencies --   ${nu.map((v) => v.toFixed(4)).join('              ')}\n Red. masses --      1.0824                 1.0455                 1.0805\n IR Inten    --     ${inten.map((v) => v.toFixed(4)).join('                ')}\n`;
  const gauss = ` Entering Gaussian System, Link 0=g16\n SCF Done:  E(RB3LYP) =  -76.4089     A.U. after    1 cycles\n${g([1600, 3700, 3800], [70, 2, 50])}\n Normal termination of Gaussian 16\n Link1:  Proceeding to internal job step number  2.\n${g([1650, 3750, 3850], [71, 3, 51])}\n Normal termination of Gaussian 16\n`;
  const r = C.parseOutput(gauss);
  assert.equal(r.program, 'gaussian');
  assert.deepEqual(r.freqs, [1650, 3750, 3850]);
  assert.deepEqual(r.ir.map((x) => x.freq), [1650, 3750, 3850]);
  assert.deepEqual(r.ir.map((x) => x.int), [71, 3, 51]);
  // 一次频率计算时不受影响（没有标题的摘录也是）
  assert.deepEqual(C.parseOutput(gauss.split(' Link1:')[0]).freqs, [1600, 3700, 3800]);
  assert.equal(C.parseOutput(fixture('ir-gaussian16-dvb.out')).ir.length, 54);
  const p = (nu) => `  ==> Harmonic Vibrational Analysis <==\n\n  Freq [cm^-1]                ${nu.map((v) => v.toFixed(4)).join('           ')}\n  IR activ [km/mol]             0.0544              0.0000              0.0655\n`;
  const psi = `          Psi4: An Open-Source Ab Initio Electronic Structure Package\n${p([1600, 3700, 3800])}\n${p([1610, 3710, 3810])}\n    Psi4 exiting successfully. Buy a developer a beer!\n`;
  const q = C.parseOutput(psi);
  assert.equal(q.program, 'psi4');
  assert.deepEqual(q.freqs, [1610, 3710, 3810]);
  assert.deepEqual(q.ir.map((x) => x.freq), [1610, 3710, 3810]);
  assert.equal(C.parseOutput(fixture('ir-psi4-dvb.out')).freqs.length, 54);
});

// ── 坏输入不能当成读懂了；名字也能写 ─────────────────────────────────
const WB = require('../public/workbench/wb-struct.js');
require('../public/extract/extract-core.js'); // 试剂表：登记在 globalThis.MolAstriaExtract，molecule-core.js 会用
const MOL = require('../public/molecule/molecule-core.js');
const CLINIC = require('../public/clinic/clinic-data.js');
const HAN = /[㐀-鿿]/;
const read = (p) => readFileSync(join(HERE, '..', p), 'utf8');

test('XYZ：少一个数、写了一半的行都不算原子；最后一帧没写完时用前面的', () => {
  for (const t of ['O 0.1 0.2', 'O 0.1 0.2 ', 'O 0.1 0.2 ***', 'O 0.1 0.2 0..3', 'O 1 2 abc', 'O']) assert.equal(C.parseXYZ(`3\nw\nH 0 0 1\n${t}\nH 0 1 0\n`).errors.length > 0, true, t);
  assert.deepEqual(C.parseXYZ('3\nw\nO 0 0\nH 0 0 1\nH 0 1 0\n').errors, ['第 3 行读不懂：O 0 0']);
  const cut = C.parseXYZ(`${WATER}${WATER}3\nwater\nO 0.0 0.0 0.1\n`, 1);
  assert.deepEqual([cut.frames, cut.frame, cut.cut, cut.errors.length, cut.atoms.length], [2, 1, true, 0, 3]);
  assert.equal(C.parseXYZ(WATER + WATER).cut, false);
  // 元素：PDF 里抄来的标签，和真的重元素
  assert.deepEqual(['C1', 'C(2)', 'H_a', 'CM', 'Cm', 'NO', 'No', 'cl', 'Og', '118', 'Xx', 'water'].map(C.element), ['C', 'C', 'H', 'C', 'Cm', 'N', 'No', 'Cl', 'Og', 'Og', '', '']);
});

test('坐标框贴了别的文件：认出是什么，给出里面的结构', () => {
  const cif = WB.write('cif', [WB.crystal('nacl')], { frame: 0 });
  let r = C.recognise(cif, WB);
  assert.deepEqual([r.kind, r.format, r.atoms.length, r.cell, r.flat], ['file', 'cif', 8, true, false]);
  r = C.recognise(fixture('orca5-dvb-gopt.out'), WB);
  assert.deepEqual([r.kind, r.program, r.count > 1, r.atoms.length], ['output', 'orca', true, 20]);
  r = C.recognise(fixture('gaussian16-dvb-gopt.out'), WB);
  assert.deepEqual([r.kind, r.program, r.atoms.length], ['output', 'gaussian', 20]);
  r = C.recognise('%chk=a.chk\n# HF/STO-3G\n\nt\n\n-1 2\nO 0 0 0.1\nH 0 0.7 -0.4\n\n', WB);
  assert.deepEqual([r.format, r.charge, r.mult, r.atoms.length], ['gjf', -1, 2, 2], '电荷和多重度跟着过来');
  assert.deepEqual(C.recognise('c1ccccc1\n', WB), { kind: 'smiles', smiles: 'c1ccccc1', count: 1 });
  for (const t of ['@<TRIPOS>MOLECULE\nx\n', 'hello world\nthis is a note\n', fixture('nwchem-input-error.out')]) {
    const w = C.recognise(t, WB);
    assert.ok(w.kind === 'why' && HAN.test(w.why[0]) && !HAN.test(w.why[1]), JSON.stringify(w).slice(0, 120));
  }
});

test('输出解读：算没算成要认得准，每种失败在计算诊所里有条目', () => {
  // 下面几段照各程序真实输出的格式写；真实的失败输出（GoodVibes、ARC 的测试数据）在本机逐份核对过，没有放进仓库
  const orca = (body) => `                                 * O   R   C   A *\n${body}\n`, END = '                             ****ORCA TERMINATED NORMALLY****';
  const of = (t) => { const r = C.parseOutput(t); return [r.scfConverged, r.optConverged, r.normal, r.cut, C.troubleOf(r)]; };
  const SCF = '          *           SCF CONVERGED AFTER  12 CYCLES          *\nFINAL SINGLE POINT ENERGY       -76.321000000000\n';
  // 输入文件原样抄在输出里：注释里的报错和结束语都不是真的
  assert.deepEqual(of(orca(`|  1> # last time: SCF NOT CONVERGED AFTER 125 CYCLES\n|  2> ! B3LYP def2-SVP\n${SCF}${END}`)), [true, null, true, false, '']);
  assert.deepEqual(of(orca(`|  1> # wanted: ORCA TERMINATED NORMALLY\n|  2> ! B3LYP Opt\n${SCF}`)), [true, null, null, true, 'output-cut-off']);
  assert.deepEqual(of(orca('               *****  SCF NOT CONVERGED AFTER 125 CYCLES  *****\nORCA finished by error termination in SCF')), [false, null, false, false, 'scf-not-converged']);
  assert.deepEqual(of(orca(`${SCF}   The optimization did not converge but reached the maximum number of\n${END}`)), [true, false, true, false, 'opt-step-limit']);
  // 中间一步没收敛、后来收敛了：算收敛
  assert.deepEqual(of(orca(`SCF NOT CONVERGED AFTER 125 CYCLES\n${SCF}   ***        THE OPTIMIZATION HAS CONVERGED     ***\n${END}`)).slice(0, 3), [true, true, true]);
  // SCF 好好的，后面的 CCSD 没收敛：能量不能用
  const cc = C.parseOutput(orca('          *           SCF CONVERGED AFTER  12 CYCLES          *\nFINAL SINGLE POINT ENERGY      -609.155669143400   (Wavefunction not fully converged!)\n' + END));
  assert.deepEqual([cc.scfConverged, cc.loose, C.troubleOf(cc)], [true, true, 'cc-not-converged']);
  assert.ok(cc.warnings.some((w) => /后面的迭代/.test(w)));
  // 输入写错：没有 error termination 那一句也算没有正常结束
  assert.deepEqual(of(orca('                                              INPUT ERROR\nUNRECOGNIZED OR DUPLICATED KEYWORD(S) IN SIMPLE INPUT LINE\n  B3LPY')).slice(2), [false, false, 'generic-crash']);
  // Gaussian：SCF=XQC 换了算法自己救回来的不算失败
  const g = (body) => ` Entering Gaussian System, Link 0=g16\n${body}\n`;
  const BAD = ' >>>>>>>>>> Convergence criterion not met.\n SCF Done:  E(RB3LYP) =  -100.10     A.U. after  129 cycles\n';
  assert.deepEqual(of(g(`${BAD} Convergence failure -- run terminated.\n Error termination via Lnk1e in l502.exe`)), [false, null, false, false, 'scf-not-converged']);
  assert.deepEqual(of(g(`${BAD} SCF Done:  E(RB3LYP) =  -100.22     A.U. after   21 cycles\n Normal termination of Gaussian 16`)).slice(0, 3), [true, null, true]);
  // 真实样本
  assert.equal(C.troubleOf(C.parseOutput(fixture('cp2k-scf-fail.out'))), 'scf-not-converged');
  assert.equal(C.troubleOf(C.parseOutput(fixture('nwchem-scf-fail.out'))), 'scf-not-converged');
  assert.equal(C.troubleOf(C.parseOutput(fixture('cp2k-opt-fail.out'))), 'opt-step-limit');
  assert.equal(C.troubleOf(C.parseOutput(fixture('nwchem-opt-fail.out'))), 'opt-step-limit');
  for (const f of ['orca5-dvb-gopt.out', 'cp2k-water-pbe-opt.out', 'nwchem-water-ccsdt-opt.out', 'psi4-dvb-gopt.out', 'qchem-dvb-gopt.out', 'cp2k-o2-uks.out']) assert.equal(C.troubleOf(C.parseOutput(fixture(f))), '', f);
  assert.equal(C.troubleOf(C.parseOutput('Slurm: job 12 cancelled')), 'unknown', '认不出的程序也去问诊所');
  // 每个代号都是诊所的条目；imaginary 和 unknown 由诊所自己诊断
  const src = read('public/code/code-core.js'), ids = [...src.slice(src.indexOf('const troubleOf'), src.indexOf('function framesToXyz')).matchAll(/'([a-z]+(?:-[a-z]+)+)'/g)].map((m) => m[1]);
  assert.ok(ids.length >= 5);
  for (const id of ids) { const e = CLINIC.ENTRIES.find((x) => x.id === id); assert.ok(e && e.title.length === 2, id); }
  // 接着做什么只有一块：诊所的小条不再另放一份
  assert.doesNotMatch(read('public/code/index.html'), /clinic-badge/);
});

test('ORCA 6 和 7：命令用完整路径，没有解析梯度的方法写明 NumGrad，xtb 的频率是数值的', () => {
  const gen = (o) => C.generate('orca', w, { charge: 0, mult: 1, name: 'w', ...o });
  let g = gen({ method: 'CCSD(T)', basis: 'cc-pvtz', task: 'optfreq' });
  assert.match(g.text, /^! CCSD\(T\) cc-pVTZ .*Opt NumFreq NumGrad$/m);
  assert.equal(g.run, '$(which orca) w.inp > w.out');
  assert.ok(g.notes.some((n) => /orca\.exe/.test(n)));
  g = gen({ method: 'MP2', basis: 'def2-svp', task: 'opt' });
  assert.doesNotMatch(g.text, /NumGrad/, 'MP2 有解析梯度');
  g = gen({ method: 'GFN2-xTB', task: 'freq' });
  assert.match(g.text, /^! XTB2 NumFreq$/m);
  assert.ok(g.notes.some((n) => /otool_xtb/.test(n)));
  assert.match(gen({ method: 'B3LYP', basis: 'def2-svp', task: 'optfreq' }).text, /^! B3LYP def2-SVP .*Opt Freq$/m);
});

test('SMILES 的写法：写坏了的说出哪里坏，写对了的不误报', { skip: noOCL }, () => {
  // [写法, 原因, 第几个字符（从 1 数）]；OpenChemLib 自己对大半都不报错，会给出另一个分子
  for (const [smi, why, at] of [['CC(=O)Oc1ccccc1C(=O', 'paren', 17], ['CC(=O))C', 'extra', 7], ['C()C', 'empty-paren', 3], ['(C)C', 'empty-paren', 1], ['C1CC', 'ring', 2], ['C1C1', 'ring-small', 4], ['C[CH3', 'bracket', 2], ['C[Zz]C', 'bracket', 2],
    ['CC=', 'bond', 3], ['C==C', 'bond', 3], ['=CC', 'bond', 1], ['CC(=)C', 'bond', 4], ['C..C', 'bond', 3], ['CCQ', 'char', 3], ['c1cccc1', 'aromatic', 1], ['n1cccc1', 'aromatic', 1], ['cc', 'aromatic', 1]]) {
    const r = S3.embed(OCL, smi);
    assert.deepEqual([r.error, r.why, r.at + 1], ['parse', why, at], smi);
    const [zh, en] = S3.explain(r);
    assert.ok(HAN.test(zh) && !HAN.test(en) && !/undefined/.test(zh + en), `${smi}：${zh} / ${en}`);
  }
  for (const [smi, el, bonds] of [['CC(C)(C)(C)C', 'C', 5], ['CN(C)(C)C', 'N', 4], ['CO(C)C', 'O', 3], ['CF(C)C', 'F', 3]]) {
    const r = S3.embed(OCL, smi);
    assert.deepEqual([r.error, r.text, r.bonds], ['valence', el, bonds], smi);
    assert.match(S3.explain(r)[1], new RegExp(`${el}, has ${bonds} bonds`));
  }
  assert.match(S3.explain(S3.embed(OCL, 'CN(C)(C)C'))[0], /\[N\+\]/);
  for (const smi of ['FS(F)(F)(F)(F)F', 'OS(=O)(=O)O', 'CN(=O)=O', 'CN=[N+]=[N-]', '[C-]#[O+]', 'c1ccc2c(c1)[nH]c1ccccc12', 'Cn1cnc2c1c(=O)n(C)c(=O)n2C', '[cH-]1cccc1', 'C%10CCCC%10', 'F/C=C\\F', 'C[C@@H](N)C(=O)O', 'CC(=O)[O-].[Na+]', 'O=[Mn](=O)(=O)[O-]', '[2H]O[2H]', 'c1c[nH]cn1', 'C1CC12CC2', 'C12C3C4C1C5C2C3C45']) {
    assert.equal(S3.shape(smi).ok, true, smi);
    const r = S3.embed(OCL, smi, { conformers: 1 });
    assert.ok(!['parse', 'valence'].includes(r.error), `${smi}：${r.error} ${r.why || r.text || ''}`);
  }
  // 站内名单里的每个分子都过得了这一关
  let n = 0;
  for (const m of MOL.names().entries) if (m.smiles) { n++; assert.equal(S3.shape(m.smiles).ok, true, `${m.en} ${m.smiles}`); }
  assert.ok(n > 300, `${n} 个`);
});

test('平面的 MOL：楔形键的构型留住，搭成三维', { skip: noOCL }, () => {
  const mol = `alanine
  -DEMO-  12232026002D

  6  5  0  0  1  0  0  0  0  0999 V2000
   -1.2990    0.7500    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    0.0000   -1.5000    0.0000 N   0  0  0  0  0  0  0  0  0  0  0  0
    1.2990    0.7500    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    2.5981    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
    1.2990    2.2500    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
  2  1  1  0
  2  3  1  1
  2  4  1  0
  4  5  1  0
  4  6  2  0
M  END
`;
  const r = S3.embed(OCL, '', { molfile: mol });
  assert.equal(C.formula(pos(r)), 'C3H7NO2');
  assert.match(r.smiles, /@/);
  const mirror = S3.embed(OCL, '', { molfile: mol.replace('  2  3  1  1', '  2  3  1  6') });
  assert.notEqual(OCL.Molecule.fromSmiles(r.smiles).getIDCode(), OCL.Molecule.fromSmiles(mirror.smiles).getIDCode(), '楔形换成虚线就是另一个对映体');
  assert.equal(S3.embed(OCL, '', { molfile: 'nonsense' }).error, 'molfile');
  assert.ok(pos(r).some((a) => Math.abs(a.z) > 0.3), '真的有厚度');
});

test('框里写名字、CAS 号、分子式或 SMILES：读成什么、问不问外面、出错说什么', async () => {
  let asked = [];
  const fetch = async (u) => { asked.push(String(u)); return { ok: false, status: 404, json: async () => ({}), text: async () => '' }; };
  const go = async (t, o = {}) => { asked = []; return S3.read(t, { core: MOL, fetch, ...o }); };
  // 读得出：[写的, 读成, 名字里有]；都不用问外面
  for (const [t, by, smiles, name] of [['CCO', 'smiles', 'CCO', ''], ['CCO ethanol', 'smiles', 'CCO', 'ethanol'], ['  c1ccccc1 ', 'smiles', 'c1ccccc1', ''], ['CC（=O）O', 'smiles', 'CC(=O)O', ''],
    ['aspirin', 'name', 'CC(=O)Oc1ccccc1C(=O)O', 'aspirin'], ['阿司匹林', 'name', 'CC(=O)Oc1ccccc1C(=O)O', 'aspirin'], ['Aspirin。', 'name', 'CC(=O)Oc1ccccc1C(=O)O', 'aspirin'], ['50-78-2', 'cas', 'CC(=O)Oc1ccccc1C(=O)O', 'aspirin'], ['CO', 'formula', '[C-]#[O+]', 'carbon monoxide']]) {
    const r = await go(t);
    assert.deepEqual([r.error, r.by, r.smiles, r.name], [undefined, by, smiles, name], t);
    assert.deepEqual(asked, [], `${t} 不用问外面`);
    const [zh, en] = S3.found(r, 'C9H8O4');
    assert.ok(HAN.test(zh) && !HAN.test(en) && !/undefined/.test(zh + en), `${zh} / ${en}`);
  }
  assert.equal((await go('CO')).alt, true, 'CO 也凑得成 SMILES：页面给一个“按 SMILES 读”');
  assert.deepEqual([(await go('CO', { as: 'smiles' })).by, (await go('CO', { as: 'smiles' })).smiles], ['smiles', 'CO'], '画出来的、地址里带来的甲醇就是甲醇');
  // 写坏了的 SMILES 不拿去当名字查；真的名字才问
  for (const t of ['CC(=O)Oc1ccccc1C(=O', 'C1CC', 'C1CC broken', 'CC(=O)Oc1ccccc1C(=O)Q']) { const r = await go(t); assert.deepEqual([r.error, asked.length], ['parse', 0], t); }
  for (const t of ['unobtainium', 'N-methyl nonsense']) { const r = await go(t); assert.equal(r.error, 'not-found', t); assert.ok(asked.length > 0 && asked.every((u) => u.startsWith('https://pubchem.ncbi.nlm.nih.gov/')), t); }
  const near = await go('aspirn');
  assert.deepEqual([near.error, S3.picks(near)[0].name], ['not-found', 'aspirin'], '拼错了：给最接近的');
  const several = await go('二甲苯');
  assert.deepEqual([several.error, S3.picks(several).length], ['several', 3]);
  assert.deepEqual([(await go('')).error, (await go('？？')).error, (await go('50-78-3')).error], ['empty', 'not-found', 'cas-digit']);
  const off = await S3.read('sotorasib', { core: MOL, fetch: async () => { throw new TypeError('Failed to fetch'); } });
  assert.equal(off.error, 'offline');
  assert.match(S3.explain(off)[1], /could not be reached/);
  assert.match(S3.explain(await go('50-78-3'))[0], /应该是 2/);
  const stop = new AbortController(); stop.abort();
  assert.equal((await S3.read('sotorasib', { core: MOL, fetch, signal: stop.signal })).error, 'stopped');
  // 写分子的框不说“文件”：每个代号都有自己的话，名字的错不会变成“这个文件里没读出原子”
  const src = read('public/viewer/smiles3d.js') + read('public/molecule/molecule-core.js');
  for (const c of new Set([...src.matchAll(/error: '([a-z-]+)'/g)].map((m) => m[1]))) {
    if (c === 'smiles' || c === 'aborted') continue; // 在 read() 里换成 parse 和 stopped
    const [zh, en] = S3.explain({ error: c, typed: 'x', why: 'ring', at: 0, text: '1', where: 'PubChem', digit: 2, atom: 1, bonds: 5, max: 4 });
    assert.ok(!/出错了|Something went wrong/.test(zh + en) && HAN.test(zh) && !HAN.test(en), `${c}：${zh}`);
  }
  const long = S3.explain({ error: 'not-found', typed: 'methyl'.repeat(66) }); // 误贴的一大段只抄开头，不整段抄回来
  assert.ok(long.every((t) => t.length < 160 && t.includes('methylmethyl') && t.includes('…')), long[1]);
});

test('OpenChemLib 的两个文件经 cdn-load.js 取：换了备用站 Worker 也跟着换；取不到、按了停止都有结果', async () => {
  const vm = await import('node:vm'), src = read('public/viewer/smiles3d.js');
  const page = (pick, module = true, safe) => {
    const posts = [], workers = [];
    class Worker { constructor() { if (!module) throw new Error('no module workers'); workers.push(this); } postMessage(m) { posts.push(m); setImmediate(() => this.onmessage({ data: { type: 'done', result: { ok: m.smiles } } })); } terminate() { this.gone = true; } }
    const window = { MolAstriaCDN: { pick, safe } };
    vm.runInNewContext(src, { window, Worker, Blob, URL: { createObjectURL: () => 'blob:x' }, document: {}, setTimeout, Promise, console });
    return { S: window.MolAstriaSmiles3D, posts, workers };
  };
  const asked = [], mirror = async (u) => { asked.push(u); return u.replace('https://cdn.jsdelivr.net/npm/', 'https://unpkg.com/'); };
  const a = page(mirror);
  assert.equal((await a.S.run('CCO')).ok, 'CCO');
  const base = `https://unpkg.com/openchemlib@${S3.VERSION}/dist/`;
  assert.deepEqual([...asked, a.posts[0].from.lib, a.posts[0].from.data], [`${S3.BASE}openchemlib.js`, `${S3.BASE}resources.json`, `${base}openchemlib.js`, `${base}resources.json`], '两个文件都按 jsDelivr 的地址问，各自可以换站');
  const kept = page(mirror, true, (u) => `blob:checked/${u.split('/').pop()}`);
  await kept.S.run('CCO');
  assert.deepEqual([kept.posts[0].from.lib, kept.posts[0].from.data], ['blob:checked/openchemlib.js', 'blob:checked/resources.json'], '备用站给的库和力场参数，用的都是核对过哈希的那一份');
  await assert.rejects(page(async () => { throw new Error('could not load'); }).S.run('CCO'), /^Error: load$/);
  let go;
  const b = page(() => new Promise((ok) => { go = ok; })), waiting = b.S.run('CCO');
  await new Promise((ok) => setImmediate(ok));
  b.S.stop();
  await assert.rejects(waiting, /stopped/);
  go(`${S3.BASE}openchemlib.js`);
  await new Promise((ok) => setTimeout(ok, 20));
  assert.equal(b.workers.length, 0, '停了以后才下载完：不再开 Worker');
  for (const f of ['public/viewer/sketch.js', 'public/workbench/workbench.js']) assert.match(read(f), /MolAstriaCDN\.(?:script|module)\(/, f);
});

test('代码台：在线计算的上限和模型接口一样，从“从一个分子开始”来的结构说对来处', () => {
  const src = read('public/code/code.js');
  assert.equal(Number(/ONLINE_MAX = (\d+)/.exec(src)[1]), Number(/n < 1 \|\| n > (\d+)\) return \{ error: 'XYZ 的第一行/.exec(read('public/models/models.js'))[1]));
  assert.match(src, /d\.from === 'molecule'\) part\('span', tr\('这个结构来自“从一个分子开始”。[^']*力场[^']*'\)\)/);
  for (const id of ['in-offer', 'in-embed-picks', 'in-online', 'in-smiles']) assert.match(read('public/code/index.html'), new RegExp(`id="${id}"`));
});

test('代码台：hashchange 路由覆盖所有标签、#ensemble 和延迟初始化，忽略未知锚点', async () => {
  const vm = await import('node:vm');
  const src = read('public/code/code.js');
  const chemSrc = read('public/code/cheminf.js');
  const tabsDecl = /const TABS = \[[^\]]+\];/.exec(src)?.[0];
  const hashTabDecl = /const hashTab = \(h\) => \{[\s\S]*?\n  \};/.exec(src)?.[0];
  assert.ok(tabsDecl && hashTabDecl, 'code.js 定义了 TABS 和 hashTab');
  const { TABS, hashTab } = vm.runInNewContext(`${tabsDecl}\n${hashTabDecl}\n({ TABS, hashTab })`);
  for (const t of TABS) {
    assert.equal(hashTab(`#p-${t}`), t, `#p-${t}`);
    assert.equal(hashTab(`#${t}`), t, `#${t}`);
  }
  assert.equal(hashTab('#ensemble'), 'output');
  for (const bad of ['', '#', '#p-', '#unknown', '#p-unknown', '#p-p-phonon', 'phonon']) {
    assert.equal(hashTab(bad), '', JSON.stringify(bad));
  }
  // 站内搜索索引里登记的全部代码台锚点都能解析到合法标签
  const toolsSrc = read('tools/site-index/tools.mjs');
  const indexed = [...toolsSrc.matchAll(/code\('([^']+)'/g)].map((m) => `#${m[1]}`);
  assert.ok(indexed.length >= 9);
  for (const h of indexed) assert.ok(TABS.includes(hashTab(h)), `${h} -> ${hashTab(h)}`);
  assert.match(src, /if \(tab === 'check'\) ensureCheck\(\);/);
  assert.match(src, /addEventListener\('hashchange', \(\) => \{\s*const tab = hashTab\(location\.hash\);\s*if \(!tab\) return;\s*show\(tab, false\);\s*if \(location\.hash === '#ensemble'\) \$\('ensemble'\)\.scrollIntoView\(\);\s*\}\);/);
  assert.match(chemSrc, /window\.addEventListener\('hashchange', \(\) => setTimeout\(maybe, 0\)\);/);
});
