// 计算工作台（public/workbench/）的测试：node --test tools/workbench-test.mjs
// - 格式读写来回一致，晶体和表面的层间距对照解析值，IDPP、原子对应、构象归簇、Boltzmann；
// - 一张真实世界的文件表（没有表头、个数不对、MOL2、断掉的 CIF……）过三个读法，读不了的每个代号都有一句中英文的话；
// - Molden 读法、轨道、密度和它的梯度与 Hessian 对照 PySCF（tools/workbench/fixtures.py），cube 读写和积分；
// - 自由原子密度的归一（∫ρ = Z）和氢原子的解析密度；Hirshfeld 面（孤立团簇合上、d_i + d_e 不小于核间距）、IGM 和 IGMH；
// - R/S 和 E/Z 对照 RDKit 的新 CIP 标注器（tools/workbench/cip-fixture.py），镜像后全部翻转；
// - 红外、拉曼、紫外、轨道能级、扫描能量对照 cclib 读出来的值（tools/workbench/cclib-excerpt.py），紫外谱的面积等于振子强度；
// - 反应路径输入、作业脚本过 bash -n、zip 能被 Python 读回、文献齐全；页面接进了顶栏、SEO、站点地图、CI 和最近更新。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const ROOT = new URL('../', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, ROOT), 'utf8');
const WB = require('../public/workbench/wb-struct.js');
const C = require('../public/workbench/wb-calc.js');
const F = require('../public/workbench/wb-wfn.js');
const PROMOL = require('../public/workbench/wb-promol.js');
const Code = require('../public/code/code-core.js');
const FIX = 'tools/workbench/fixtures/';
let OCL = null;
try { OCL = createRequire(new URL('e2e/package.json', import.meta.url))('openchemlib'); } catch { /* 没装 tools/e2e 的依赖：R/S 那一项跳过 */ }
const has = (cmd) => { try { execFileSync(cmd, ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } };
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} vs ${b} (±${tol})`);
const rhoFn = F.makePromol(PROMOL);

const WATER2 = `O -1.551007 -0.114520 0.000000
H -1.934259 0.762503 0.000000
H -0.599677 0.040712 0.000000
O 1.350625 0.111469 0.000000
H 1.680398 -0.373741 -0.758561
H 1.680398 -0.373741 0.758561`.split('\n').map((l) => { const [el, x, y, z] = l.split(/\s+/); return { el, x: +x, y: +y, z: +z }; });
const bohrAtoms = (atoms) => atoms.map((a) => ({ el: a.el, Z: WB.ZOF[a.el], x: a.x / WB.BOHR, y: a.y / WB.BOHR, z: a.z / WB.BOHR }));

// ── 结构 ──────────────────────────────────────────────────────────────
test('每种格式写出去再读回来，坐标、元素、晶胞都不变', () => {
  const mol = [{ atoms: WATER2, cell: null, energy: -152.7, comment: 'water dimer' }];
  for (const fmt of ['xyz', 'pdb', 'mol', 'gjf', 'orca']) {
    const text = WB.write(fmt, mol, { frame: 0 });
    const r = WB.parseAny(text, `x.${WB.EXT[fmt]}`);
    assert.equal(r.frames[0].atoms.length, 6, fmt);
    r.frames[0].atoms.forEach((a, i) => { assert.equal(a.el, WATER2[i].el, fmt); for (const c of ['x', 'y', 'z']) close(a[c], WATER2[i][c], 1e-3, `${fmt} ${c}`); });
  }
  const nacl = WB.crystal('nacl');
  for (const fmt of ['cif', 'poscar']) {
    const r = WB.parseAny(WB.write(fmt, [nacl], { frame: 0 }), `x.${WB.EXT[fmt]}`);
    const fr = r.frames[0];
    assert.equal(fr.atoms.length, nacl.atoms.length, fmt);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) close(fr.cell[i][j], nacl.cell[i][j], 1e-4, `${fmt} cell`);
  }
  // 多帧 XYZ（含 extxyz 的能量注释）
  const two = [{ atoms: WATER2, cell: null, energy: -1, comment: '' }, { atoms: WATER2.map((a) => ({ ...a, x: a.x + 0.1 })), cell: null, energy: -2, comment: '' }];
  const r = WB.parseAny(WB.write('xyz', two, { all: true }), 'path.xyz');
  assert.equal(r.frames.length, 2);
  close(r.frames[1].atoms[0].x, WATER2[0].x + 0.1, 1e-5);
  close(r.frames[1].energy, -2, 1e-12, 'energy= 是 Eh');
  // 注释里写了单位的能量换成 Eh（帧里的能量一律是 Eh，构象归簇和能量曲线都按 Eh 算）
  for (const [c, e] of [['conformer 1/3 from SMILES CCO | MMFF94s+ E = -37.435 kcal/mol', -37.435 / WB.HARTREE_KCAL], ['E = -2.5 eV', -2.5 / WB.HARTREE_EV], ['energy: -150.0 kJ/mol', -150 / WB.HARTREE_KJ], ['-76.02670311', -76.02670311]]) {
    close(WB.parseAny(`1\n${c}\nH 0 0 0\n`, 'x.xyz').frames[0].energy, e, 1e-12, c);
  }
});

test('项目保留完整坐标精度、冻结原子、晶胞和力场，兼容旧帧，不跳过损坏的原子', () => {
  const frames = [{
    atoms: [{ el: 'O', x: 0.123456789012345, y: 1, z: 2, frozen: true }, { el: 'X', x: 3, y: 4, z: 5 }],
    cell: WB.cellFromParams(8.5, 9, 10, 86, 87, 88), energy: -0.00123, comment: 'water', ff: 'MMFF94s+',
  }];
  assert.deepEqual(WB.unpackProjectFrames(JSON.parse(JSON.stringify(WB.packProjectFrames(frames)))), frames);
  assert.deepEqual(WB.unpackProjectFrames([{ a: [['C', 0, 0, 0, 1]], c: null, e: null, t: 'old v1' }]), [
    { atoms: [{ el: 'C', x: 0, y: 0, z: 0, frozen: true }], cell: null, energy: null, comment: 'old v1' },
  ]);
  assert.throws(() => WB.unpackProjectFrames([{ a: [['O', 1, 2, 3], ['H', null, 0, 0]] }]), /project:atom/);
  assert.throws(() => WB.unpackProjectFrames([{ a: [['O', 1, 2, 3]], c: [[1, 0, 0]] }]), /project:cell/);
  assert.throws(() => WB.unpackProjectFrames([{ a: [['O', 1, 2, 3]], c: [[1, 0, 0], [0, 1, 0], [1, 1, 0]] }]), /project:cell/);
});

test('内坐标导出：每帧单独计算，编号从 1 开始，缺失值留空', () => {
  const linear = [0, 1, 2, 3].map((x) => ({ el: 'C', x, y: 0, z: 0 }));
  const frames = [{ atoms: linear, cell: null }, {
    atoms: [{ el: 'C', x: 0.25, y: 0, z: 0 }, { el: 'C', x: 9.75, y: 0, z: 0 }],
    cell: [[10, 0, 0], [0, 10, 0], [0, 0, 10]],
  }];
  const result = WB.measurementCsv(frames, [
    { type: 'bond', picks: [0, 1] }, { type: 'angle', picks: [0, 1, 2] }, { type: 'dihedral', picks: [0, 1, 2, 3] },
  ]).trim().split('\n').map((line) => line.split(','));
  assert.deepEqual(result[0], ['frame', 'measurement', 'type', 'atom_1', 'atom_2', 'atom_3', 'atom_4', 'value', 'unit']);
  assert.deepEqual(result[1], ['1', '1', 'bond', '1', '2', '', '', '1', 'angstrom']);
  assert.deepEqual(result[2], ['1', '2', 'angle', '1', '2', '3', '', '180', 'degree']);
  assert.deepEqual(result[3], ['1', '3', 'dihedral', '1', '2', '3', '4', '', 'degree']);
  close(+result[4][7], 0.5, 1e-12, 'periodic distance');
  assert.equal(result[5][7], '', 'atom absent from the second frame');
});

test('晶体：超胞的原子数、fcc 铜三个面的层间距（a/√3、a/2、a/2√2）', () => {
  const cu = WB.crystal('cu');
  const a = WB.cellParams(cu.cell).a;
  assert.equal(WB.supercell(cu, 2, 3, 1).atoms.length, cu.atoms.length * 6);
  for (const [hkl, d] of [[[1, 1, 1], a / Math.sqrt(3)], [[1, 0, 0], a / 2], [[1, 1, 0], a / (2 * Math.SQRT2)]]) {
    const s = WB.slab(cu, hkl, { layers: 4, vacuum: 12 });
    const z = [...new Set(s.atoms.map((p) => +p.z.toFixed(3)))].sort((x, y) => x - y);
    assert.equal(z.length, 4, `${hkl} 层数`);
    for (let i = 1; i < z.length; i++) close(z[i] - z[i - 1], d, 2e-3, `${hkl} 层间距`);
    assert.ok(WB.cellParams(s.cell).c > z[3] - z[0] + 11.9, '真空层');
  }
});

test('IDPP 路径不让原子撞在一起；原子对应能认出打乱的顺序；构象归簇和 Boltzmann', () => {
  const A = [{ el: 'N', x: 0, y: 0, z: 0.38 }, { el: 'H', x: 0.94, y: 0, z: 0.03 }, { el: 'H', x: -0.47, y: 0.814, z: 0.03 }, { el: 'H', x: -0.47, y: -0.814, z: 0.03 }];
  const B = A.map((p) => ({ ...p, z: -p.z }));
  const r = WB.idpp(A, B, { images: 7 });
  const lin = WB.linearPath(A, B, 7);
  assert.equal(r.frames.length, 9);
  const minLin = Math.min(...lin.map((f) => Math.min(...f.flatMap((p, i) => f.slice(i + 1).map((q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z))))));
  assert.ok(Math.min(...r.minDist) >= minLin - 1e-9);
  const mid = r.frames[4];
  for (let i = 1; i < 4; i++) { const d = Math.hypot(mid[i].x - mid[0].x, mid[i].y - mid[0].y, mid[i].z - mid[0].z); assert.ok(d > 0.85 && d < 1.2, `中间像的 N–H ${d}`); }
  // 打乱 + 转动 + 平移
  const perm = [3, 5, 4, 0, 2, 1], th = 0.7;
  const moved = perm.map((k) => { const p = WATER2[k]; return { el: p.el, x: Math.cos(th) * p.x - Math.sin(th) * p.y + 2, y: Math.sin(th) * p.x + Math.cos(th) * p.y - 1, z: p.z + 0.5 }; });
  const m = WB.mapAtoms(WATER2, moved);
  assert.ok(m.ok && m.changed);
  assert.deepEqual(m.order, WATER2.map((_, i) => perm.indexOf(i)));
  assert.ok(m.rmsd < 1e-6);
  // Boltzmann：差 1 kcal/mol，298.15 K 下布居比是 exp(−1/RT)
  const bz = WB.boltzmann([0, 1 / WB.HARTREE_KCAL], 'eh', 298.15);
  close(bz.pop[1] / bz.pop[0], Math.exp(-1 / (0.0019872043 * 298.15)), 1e-9);
  // 三个构象：两个是同一个（转了一下），一个不同
  const f = (atoms, e) => ({ atoms, energy: e, cell: null });
  const other = WATER2.map((p, i) => (i >= 3 ? { ...p, x: p.x + 0.8 } : p));
  const cl = WB.clusterConformers([f(WATER2, 0), f(moved.map((_, i) => moved[perm.indexOf(i)]), 1e-5), f(other, 0.002)], { rmsd: 0.1, heavy: false });
  assert.equal(cl.clusters.length, 2);
  close(cl.clusters.reduce((s, c) => s + c.pop, 0), 1, 1e-12);
});

// ── R/S 和 E/Z ────────────────────────────────────────────────────────
test('R/S 和 E/Z：18 个分子和 RDKit 的新 CIP 标注器一致，镜像后全部翻转', { skip: !OCL && '要先 npm ci --prefix tools/e2e' }, () => {
  const fx = JSON.parse(read(`${FIX}cip.json`));
  assert.ok(fx.cases.length >= 18);
  const flip = { R: 'S', S: 'R', E: 'E', Z: 'Z' };
  for (const c of fx.cases) {
    const atoms = c.atoms.map(([el, x, y, z]) => ({ el, x, y, z }));
    const r = WB.cipLabels(OCL, atoms, c.charge);
    assert.ok(r.ok, `${c.name}: ${r.why}`);
    assert.deepEqual(Object.fromEntries(r.centres.map(([i, l]) => [String(i), l])), c.centres, c.name);
    assert.deepEqual(r.bonds, c.bonds, c.name);
    const m = WB.cipLabels(OCL, atoms.map((a) => ({ ...a, x: -a.x })), c.charge);
    assert.deepEqual(m.centres.map(([i, l]) => [i, flip[l]]), r.centres, `${c.name} 镜像`);
    assert.deepEqual(m.bonds, r.bonds, `${c.name} 镜像的 E/Z 不变`);
  }
});

test('键级推断：苯是凯库勒式，乙腈是三键，硝基是 N⁺–O⁻，总电荷对不上就不标', () => {
  const benz = [];
  for (let k = 0; k < 6; k++) { const t = (k * Math.PI) / 3; benz.push({ el: 'C', x: 1.397 * Math.cos(t), y: 1.397 * Math.sin(t), z: 0 }, { el: 'H', x: 2.481 * Math.cos(t), y: 2.481 * Math.sin(t), z: 0 }); }
  const b = WB.bondOrders(benz);
  assert.ok(b.ok);
  const cc = b.orders.filter(([i, j]) => benz[i].el === 'C' && benz[j].el === 'C').map((o) => o[2]).sort();
  assert.deepEqual(cc, [1, 1, 1, 2, 2, 2]);
  const mecn = [{ el: 'C', x: 0, y: 0, z: 0 }, { el: 'C', x: 1.46, y: 0, z: 0 }, { el: 'N', x: 2.62, y: 0, z: 0 }, { el: 'H', x: -0.37, y: 1.03, z: 0 }, { el: 'H', x: -0.37, y: -0.51, z: 0.89 }, { el: 'H', x: -0.37, y: -0.51, z: -0.89 }];
  const m = WB.bondOrders(mecn);
  assert.ok(m.ok);
  assert.equal(m.orders.find(([i, j]) => (i === 1 && j === 2) || (i === 2 && j === 1))[2], 3);
  const nitro = [{ el: 'C', x: 0, y: 0, z: 0 }, { el: 'N', x: 1.49, y: 0, z: 0 }, { el: 'O', x: 2.09, y: 1.07, z: 0 }, { el: 'O', x: 2.09, y: -1.07, z: 0 }, { el: 'H', x: -0.36, y: 1.02, z: 0 }, { el: 'H', x: -0.36, y: -0.51, z: 0.89 }, { el: 'H', x: -0.36, y: -0.51, z: -0.89 }];
  const n = WB.bondOrders(nitro, undefined, 0);
  assert.ok(n.ok);
  assert.deepEqual(n.charges.slice(1, 4).sort(), [-1, 0, 1]);
  assert.equal(WB.bondOrders(nitro, undefined, 1).why, 'charge');
  assert.equal(WB.bondOrders([{ el: 'Fe', x: 0, y: 0, z: 0 }]).why, 'elements');
});

// ── 波函数 ────────────────────────────────────────────────────────────
test('Molden：基函数个数、轨道、密度、密度的梯度和 Hessian 都和 PySCF 一致（球谐、笛卡尔、开壳层）', () => {
  const ref = JSON.parse(read(`${FIX}reference.json`));
  for (const [name, r] of Object.entries(ref)) {
    const w = F.parseMolden(read(FIX + r.molden));
    assert.equal(w.nbf, r.nbas, `${name} nbf`);
    close(w.mos.reduce((s, m) => s + m.occ, 0), r.nelec, 1e-6, `${name} 电子数`);
    const homo = w.mos[r.homo_index];
    close(homo.e, r.homo_energy, 1e-5, `${name} HOMO 能量`);
    const ws = F.derivWork(w);
    r.points_bohr.forEach((p, i) => {
      close(F.densityAt(w, ...p), r.rho[i], 1e-9 + 1e-7 * r.rho[i], `${name} ρ`);
      close(Math.abs(F.moAt(w, homo, ...p)), Math.abs(r.homo[i]), 1e-8, `${name} HOMO`);
      const d = F.rhoDerivsAt(w, ...p, ws);
      const gn = Math.max(1e-4, Math.hypot(...r.grad[i]));
      for (let c = 0; c < 3; c++) close(d.g[c], r.grad[i][c], 1e-6 * gn, `${name} ∇ρ`);
      const H = ['xx', 'yy', 'zz', 'xy', 'xz', 'yz'].map((k) => r.hess[k][i]), hn = Math.max(1e-4, Math.hypot(...H));
      for (let c = 0; c < 6; c++) close(d.H[c], H[c], 1e-6 * hn, `${name} Hessian`);
    });
  }
});

test('cube：PySCF 写的密度 cube 和从 Molden 现算的密度逐点一致；格子够细时积分是 10 个电子；写出去再读回来一样', () => {
  const c = F.parseCube(read(`${FIX}water-density.cube`));
  const w = F.parseMolden(read(`${FIX}water-tz.molden`));
  assert.equal(c.atoms.length, 3);
  assert.deepEqual(c.n, [24, 24, 24]);
  // 逐点：cube 的 (i, j, k) 在 origin + i·a + j·b + k·c 处，k 变得最快
  const [nx, ny, nz] = c.n;
  for (let idx = 0; idx < c.data.length; idx += 131) {
    const i = Math.floor(idx / (ny * nz)), j = Math.floor(idx / nz) % ny, k = idx % nz;
    const p = [0, 1, 2].map((d) => c.origin[d] + i * c.axes[0][d] + j * c.axes[1][d] + k * c.axes[2][d]);
    close(F.densityAt(w, ...p), c.data[idx], 1e-4 * c.data[idx] + 1e-10, `点 ${i},${j},${k}`); // cube 只写 6 位有效数字，Molden 的系数也是截过的
  }
  // 24³ 的粗格子漏掉了氧核附近的尖峰，所以 cube 自己的积分只有约 9.1；在细格子上现算是 10
  const coarse = F.cubeIntegral(c);
  assert.ok(coarse > 8.8 && coarse < 9.4, `粗格子 ${coarse}`);
  // h = 0.15 bohr 时剩下的误差（约 0.5 %）来自核附近的尖峰；h = 0.09 时是 9.989，但要算 8 秒
  const g = F.gridFor(w.atoms.map((a) => [a.x, a.y, a.z]), { margin: 4.5, h: 0.15, maxPts: 1e6 });
  const data = F.fillGrid(g, (x, y, z) => F.densityAt(w, x, y, z));
  const fine = data.reduce((t, v) => t + v, 0) * g.h ** 3;
  close(fine, 10, 0.08, '细格子 ∫ρ');
  const back = F.parseCube(F.cubeText(g, data, w.atoms));
  assert.deepEqual(back.n, g.n);
  close(F.cubeIntegral(back), fine, 1e-4 * fine, '写出去再读回来');
  for (let i = 0; i < data.length; i += 997) close(back.data[i], data[i], 1e-5 * Math.abs(data[i]) + 1e-12);
});

test('自由原子密度：∫4πr²ρ dr = Z，氢原子接近解析的 e^{−2r}/π', () => {
  for (const Z of [1, 6, 7, 8, 9, 15, 16, 17, 26, 35]) {
    let s = 0;
    const n = 20000, r1 = 14;
    for (let k = 1; k <= n; k++) { const r = (k - 0.5) * (r1 / n); s += 4 * Math.PI * r * r * rhoFn(Z, r)[0] * (r1 / n); }
    close(s, Z, 0.01 * Z, `Z = ${Z}`);
  }
  for (const r of [0.2, 0.5, 1, 2, 3]) close(rhoFn(1, r)[0], Math.exp(-2 * r) / Math.PI, 0.05 * Math.exp(-2 * r) / Math.PI, `H r = ${r}`);
});

test('Hirshfeld 面：水二聚体的面合上了，接触比例加起来是 1，d_i + d_e 不小于氢键的核间距', () => {
  const atoms = bohrAtoms(WATER2);
  const r = F.hirshfeldGrid(rhoFn, atoms, [0, 1, 2], (el) => WB.VDW[el], { h: 0.3, maxPts: 2e5, envelope: 0.001 });
  const free = r.surface.filter((p) => p.free).length;
  assert.ok(free > 0 && free < r.surface.length);
  close(F.contactShares(r.surface).reduce((s, c) => s + c.share, 0), 1, 1e-12);
  const hb = Math.hypot(WATER2[2].x - WATER2[3].x, WATER2[2].y - WATER2[3].y);
  const contact = r.surface.filter((p) => !p.free);
  const dmin = Math.min(...contact.map((p) => p.di + p.de));
  assert.ok(dmin >= hb - 1e-6 && dmin < hb + 0.12, `${dmin} vs H···O ${hb}`);
  assert.equal(F.contactShares(r.surface)[0].pair, 'H···O');
  const fp = F.fingerprint(r.surface);
  assert.equal(fp.used, contact.filter((p) => p.di >= 0.4 && p.de >= 0.4 && p.di < 2.6 && p.de < 2.6).length);
  // 不加 envelope：w = ½ 的面在背向邻居那一侧打开，一直到格子边上
  const open = F.hirshfeldGrid(rhoFn, atoms, [0, 1, 2], (el) => WB.VDW[el], { h: 0.3, maxPts: 2e5 });
  assert.ok(open.surface.every((p) => !p.free));
});

test('IGM 和 IGMH：水二聚体的 δg^inter 最大处在氢键上，sign(λ₂)ρ 是负的；IGMH 用真实密度', () => {
  const frag = [0, 0, 0, 1, 1, 1];
  const igm = F.nciGrid(rhoFn, bohrAtoms(WATER2), frag, 'igm', { h: 0.3, maxPts: 2e5 });
  const w = F.parseMolden(read('public/workbench/samples/water-dimer.molden'));
  const igmh = F.igmhGrid(rhoFn, w, frag, { h: 0.3, maxPts: 2e5 });
  const H = w.atoms[2], O = w.atoms[3];
  for (const [r, lo, hi] of [[igm, -0.045, -0.02], [igmh, -0.032, -0.018]]) {
    let k = 0;
    for (let i = 1; i < r.main.length; i++) if (r.main[i] > r.main[k]) k = i;
    const [nx, ny, nz] = r.grid.n, ix = Math.floor(k / (ny * nz)), iy = Math.floor(k / nz) % ny, iz = k % nz;
    const p = [r.grid.origin[0] + ix * r.grid.h, r.grid.origin[1] + iy * r.grid.h, r.grid.origin[2] + iz * r.grid.h];
    const mid = [(H.x + O.x) / 2, (H.y + O.y) / 2, (H.z + O.z) / 2];
    assert.ok(Math.hypot(p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]) < 1.2, '最大值在 H···O 之间');
    assert.ok(r.sl2r[k] > lo && r.sl2r[k] < hi, `sign(λ₂)ρ = ${r.sl2r[k]}`);
    assert.ok(r.scatter.length > 100);
  }
  // 两个片段的 Hirshfeld 梯度加起来就是 ∇ρ：远离分子的地方 δg^inter 趋于 0
  assert.ok(Math.abs(igmh.main[0]) < 1e-6);
});

test('解析壳层导数（SPH[0..4] 与 CART[0..4]）、eig3Mid 和可复用缓冲与直接调用完全一致', () => {
  // 对每个角动量 l=0..4（球谐）和 l=2..4（笛卡尔），逐分量验证 rhoDerivsAt 的值、梯度、Hessian 与高精度中心差分一致
  const letters = ['s', 'p', 'd', 'f', 'g'];
  const p = [0.73, -0.41, 0.59], h = 1e-5;
  for (let l = 0; l <= 4; l++) {
    const kinds = l < 2 ? [true] : [true, false];
    for (const pure of kinds) {
      const flag = pure ? (l === 2 ? '[5D]\n' : l === 3 ? '[7F]\n' : l === 4 ? '[9G]\n' : '') : '';
      const ncomp = pure || l < 2 ? 2 * l + 1 : F.CART[l].length;
      const moLines = Array.from({ length: ncomp }, (_, q) => `${q + 1} ${(0.31 * (q + 1) - 0.17 * ((q % 3) - 1)).toFixed(6)}`).join('\n');
      const molden = `[Molden Format]\n[Atoms] AU\nC 1 6 0.1 -0.2 0.15\n[GTO]\n1 0\n${letters[l]} 2 1.00\n1.25 0.65\n0.35 0.45\n\n${flag}[MO]\nEne= -0.5\nSpin= Alpha\nOccup= 2.0\n${moLines}\n`;
      const w = F.parseMolden(molden);
      assert.equal(w.nbf, ncomp, `l=${l} pure=${pure} nbf`);
      const ws = F.derivWork(w);
      const d = F.rhoDerivsAt(w, ...p, ws);
      const dScratch = F.rhoDerivsAt(w, ...p, ws, ws.out);
      close(d.rho, F.densityAt(w, ...p), 1e-12, `l=${l} pure=${pure} rho`);
      close(dScratch.rho, d.rho, 1e-15, `l=${l} pure=${pure} scratch rho`);
      // 梯度：对照 densityAt 中心差分
      for (let a = 0; a < 3; a++) {
        const pp = p.slice(), pm = p.slice();
        pp[a] += h; pm[a] -= h;
        const fdg = (F.densityAt(w, ...pp) - F.densityAt(w, ...pm)) / (2 * h);
        close(d.g[a], fdg, 1e-7 * (1 + Math.abs(fdg)), `l=${l} pure=${pure} g[${a}]`);
        close(dScratch.g[a], d.g[a], 1e-15, `l=${l} pure=${pure} scratch g[${a}]`);
      }
      // Hessian：对照解析梯度的中心差分
      const pairs = [[0, 0], [1, 1], [2, 2], [0, 1], [0, 2], [1, 2]];
      for (let t = 0; t < 6; t++) {
        const [a, b] = pairs[t];
        const pp = p.slice(), pm = p.slice();
        pp[b] += h; pm[b] -= h;
        const fdh = (F.rhoDerivsAt(w, ...pp, ws).g[a] - F.rhoDerivsAt(w, ...pm, ws).g[a]) / (2 * h);
        close(d.H[t], fdh, 1e-6 * (1 + Math.abs(fdh)), `l=${l} pure=${pure} H[${t}]`);
        close(dScratch.H[t], d.H[t], 1e-15, `l=${l} pure=${pure} scratch H[${t}]`);
      }
      // 远点截断返回 0
      assert.equal(F.densityAt(w, 500, 500, 500), 0);
      assert.equal(F.rhoDerivsAt(w, 500, 500, 500, ws, ws.out).rho, 0);
    }
  }
  // eig3 与 eig3Mid（含对角矩阵全部 6 种排列和一般对称矩阵）
  const diagCases = [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1], [-5, 0, -5]];
  for (const [a, b, c] of diagCases) {
    const e = F.eig3(a, b, c, 0, 0, 0);
    assert.deepEqual(e, [a, b, c].sort((x, y) => x - y));
    assert.equal(F.eig3Mid(a, b, c, 0, 0, 0), e[1]);
  }
  const symCases = [[-2.1, 0.5, 1.7, 0.4, -0.3, 0.8], [3.0, -1.2, 0.4, 1.1, 0.9, -0.6]];
  for (const m of symCases) {
    const e = F.eig3(...m);
    assert.ok(e[0] <= e[1] && e[1] <= e[2]);
    close(F.eig3Mid(...m), e[1], 1e-15);
  }
  // promolAt 复用缓冲 vs 直接调用（含 Z > 36 代理元素与各半径区间）
  const atoms = [...bohrAtoms(WATER2), { el: 'I', Z: 53, x: 3.1, y: -1.4, z: 0.8 }];
  const frag = [0, 0, 0, 1, 1, 1, 1];
  const pwsFull = F.promolWork(2, true, true);
  const pwsNoH = F.promolWork(2, false, true);
  const pwsRhoOnly = F.promolWork(0, false, false);
  for (const pt of [[0.1, -0.2, 0.3], [atoms[0].x, atoms[0].y, atoms[0].z], [15, 0, 0]]) {
    const ref = F.promolAt(rhoFn, atoms, ...pt, frag);
    const rFull = F.promolAt(rhoFn, atoms, ...pt, frag, 10, pwsFull);
    const rNoH = F.promolAt(rhoFn, atoms, ...pt, frag, 10, pwsNoH);
    const rVal = F.promolAt(rhoFn, atoms, ...pt, null, 10, pwsRhoOnly);
    close(rFull.rho, ref.rho, 1e-15);
    close(rNoH.rho, ref.rho, 1e-15);
    close(rVal.rho, ref.rho, 1e-15);
    for (let c = 0; c < 3; c++) { close(rFull.g[c], ref.g[c], 1e-15); close(rNoH.g[c], ref.g[c], 1e-15); }
    for (let c = 0; c < 6; c++) close(rFull.H[c], ref.H[c], 1e-15);
    for (let g = 0; g < 2; g++) {
      close(rFull.parts[g].rho, ref.parts[g].rho, 1e-15);
      close(rNoH.parts[g].rho, ref.parts[g].rho, 1e-15);
      for (let c = 0; c < 3; c++) { close(rFull.parts[g].g[c], ref.parts[g].g[c], 1e-15); close(rNoH.parts[g].g[c], ref.parts[g].g[c], 1e-15); }
    }
  }
});

// ── 光谱和输出 ────────────────────────────────────────────────────────
test('光谱和轨道对照 cclib：拉曼活性、紫外激发态、轨道能量、扫描能量', () => {
  const ref = JSON.parse(read(`${FIX}cclib/cclib-ref.json`));
  const cc = (f) => read(`${FIX}cclib/${f}`);
  for (const f of ['g16-raman.out', 'orca5-raman.out']) {
    const ra = C.ramanOf(cc(f)), want = ref[f];
    const pos = ra.filter((m) => m.freq > 0);
    assert.equal(pos.length, want.vibfreqs.length, f);
    pos.forEach((m, i) => { close(m.freq, want.vibfreqs[i], 0.01, `${f} ν`); close(m.act, want.vibramans[i], 1e-3 * Math.max(1, want.vibramans[i]), `${f} S`); });
  }
  // cclib 把单重态和三重态按能量排在一起；我们照程序的顺序列，三重态标 mult = 3、f = 0
  const sameStates = (uv, want, f) => {
    assert.equal(uv.length, want.etenergies.length, f);
    const ours = uv.map((t) => [t.ev * C.EV_CM, t.f]).sort((x, y) => x[0] - y[0]);
    ours.forEach(([e, osc], i) => { close(e, want.etenergies[i], 2, `${f} 激发能`); close(osc, want.etoscs[i], 1e-4, `${f} f`); });
  };
  sameStates(C.uvOf(cc('g16-td.out')), ref['g16-td.out'], 'g16-td.out');
  const o5 = C.uvOf(cc('orca5-td.out')), o6 = C.uvOf(cc('orca6-td.out'));
  sameStates(o5, ref['orca5-td.out'], 'orca5-td.out');
  assert.deepEqual(o5.map((t) => t.mult), [null, null, null, null, null, 3, 3, 3, 3, 3]);
  // ORCA 6（cclib 1.8.1 还读不了）：同一个分子、同样的设置，和 ORCA 5 的结果对照；多重度从态的名字（1-3Bu）读
  assert.deepEqual(o6.map((t) => t.mult), [3, 3, 3, 3, 3, 1, 1, 1, 1, 1]);
  const byE = (L) => L.slice().sort((x, y) => x.ev - y.ev);
  byE(o6).forEach((t, i) => { const u = byE(o5)[i]; close(t.ev, u.ev, 0.002, 'ORCA 6 vs 5 激发能'); close(t.f, u.f, 0.001, 'ORCA 6 vs 5 f'); assert.equal(t.mult ?? 1, u.mult ?? 1); });
  const r6 = C.ramanOf(cc('orca6-raman.out')).filter((m) => m.freq > 0), r5 = C.ramanOf(cc('orca5-raman.out')).filter((m) => m.freq > 0);
  // 两次计算的数值 Hessian 设置不同，低频的软模差得多；比模式数和最强的三条拉曼带
  assert.equal(r6.length, r5.length);
  const top = (L) => L.slice().sort((x, y) => y.act - x.act).slice(0, 3);
  top(r6).forEach((m, i) => { close(m.freq, top(r5)[i].freq, 0.005 * m.freq, 'ORCA 6 vs 5 ν'); close(m.act, top(r5)[i].act, 0.06 * m.act, 'ORCA 6 vs 5 S'); });
  for (const f of ['g16-sp.out', 'g16-un-sp.log', 'orca5-sp.out', 'orca5-sp-un.out']) {
    const o = C.orbitalsOf(cc(f)), want = ref[f].moenergies;
    assert.ok(o, f);
    assert.equal(o.alpha.length, want[0].length, `${f} α`);
    o.alpha.forEach((x, i) => close(x.e * C.HARTREE_EV, want[0][i], 2e-3, `${f} α ${i}`));
    if (want.length > 1) { assert.equal(o.beta.length, want[1].length, `${f} β`); o.beta.forEach((x, i) => close(x.e * C.HARTREE_EV, want[1][i], 2e-3, `${f} β`)); }
  }
  const scan = C.readPath(cc('g16-scan.log'), (t) => WB.parseAny(t, 'x.xyz'));
  assert.ok(scan);
  assert.equal(scan.energies.length, ref['g16-scan.log'].scanenergies.length);
  scan.energies.forEach((e, i) => close(e * C.HARTREE_EV, ref['g16-scan.log'].scanenergies[i], 1e-3));
  // ORCA 的弛豫扫描表（cclib 1.8.1 不读）：ORCA 5 和 6 同一个二面角扫描，12 个点、0° 到 360°，能量差不到 0.01 mEh
  const [s5, s6] = ['orca5-scan.out', 'orca6-scan.out'].map((f) => C.readPath(cc(f), (t) => WB.parseAny(t, 'x.xyz')));
  assert.equal(s5.energies.length, 12);
  assert.equal(s6.energies.length, 12);
  close(s5.x[11], 360, 1e-6);
  s5.energies.forEach((e, i) => close(s6.energies[i], e, 1e-5, `ORCA 6 vs 5 扫描 ${i}`));
});

test('谱的换算：紫外谱的面积等于 f / 4.319e-9，展宽保面积，拉曼强度的 Polavarapu 公式', () => {
  const s = C.uvSpectrum([{ ev: 5, nm: 1239.84198 / 5, f: 0.5 }], { fromNm: 120, toNm: 1200, n: 20000, fwhmEv: 0.3 });
  let area = 0;
  for (let i = 1; i < s.nm.length; i++) area += 0.5 * (s.eps[i] + s.eps[i - 1]) * Math.abs(1e7 / s.nm[i] - 1e7 / s.nm[i - 1]);
  close(area, 0.5 / 4.319e-9, 0.002 * area, '∫ε dν̃');
  for (const shape of ['gauss', 'lorentz']) {
    const b = C.broaden([{ pos: 1000, h: 3 }], { from: -20000, to: 22000, n: 84001, fwhm: 10, shape });
    let a = 0; for (let i = 1; i < b.x.length; i++) a += 0.5 * (b.y[i] + b.y[i - 1]) * (b.x[i] - b.x[i - 1]);
    close(a, 3, 0.01, shape);
  }
  const I = C.ramanIntensity([{ freq: 500, act: 1 }, { freq: 1500, act: 1 }], 532, 298.15);
  const nu0 = 1e7 / 532, c2 = 1.438776877;
  const raw = (v) => ((nu0 - v) ** 4) / (v * (1 - Math.exp((-c2 * v) / 298.15)));
  close(I[1].int / I[0].int, raw(1500) / raw(500), 1e-12);
});

test('能量曲线：样条插出来的最高点，能垒和反应能', () => {
  const x = [0, 1, 2, 3, 4, 5, 6], E = x.map((v) => (-0.5 * (v - 3.3) ** 2 + 10) / C.HARTREE_KCAL);
  const p = C.profile({ energies: E, x }, { unit: 'kcal' });
  assert.equal(p.top, 3);
  close(p.smooth.x, 3.3, 0.02);
  close(p.smooth.e - p.rel[0], 10 - (-0.5 * 3.3 ** 2 + 10), 0.02);
  close(p.reaction, (-0.5 * 2.7 ** 2) - (-0.5 * 3.3 ** 2), 1e-9);
});

// ── 输入和作业脚本 ────────────────────────────────────────────────────
test('反应路径输入：每种程序和任务都写得出来，没有 undefined', () => {
  const atoms = WATER2;
  const o = { charge: 0, mult: 1, name: 'w2', cores: 4, mem: 8, constraints: [{ type: 'bond', atoms: [1, 2], value: 0.97 }], scan: { type: 'bond', atoms: [3, 4], from: 1.8, to: 3.0, steps: 7 }, frozen: [1], product: WATER2.map((p) => ({ ...p, x: p.x * 1.05 })), images: 6, ircPoints: 20 };
  for (const prog of ['xtb', 'orca', 'gaussian']) for (const task of ['constrain', 'scan', 'ts', 'irc', 'neb']) {
    const r = C.pathInput(prog, task, atoms, { ...o, method: prog === 'orca' ? 'B3LYP' : prog === 'gaussian' ? 'B3LYP' : 'GFN2', basis: 'def2-SVP' });
    if (!r.supported) continue;
    assert.ok(r.files.length, `${prog} ${task}`);
    for (const f of r.files) assert.doesNotMatch(f.text, /undefined|NaN/, `${prog} ${task} ${f.name}`);
  }
  // 扫描 7 步是 8 个点：xtb 的第三个数是点数（含两端），ORCA 也写点数，Gaussian 写步数
  const txt = (prog, m) => C.pathInput(prog, 'scan', atoms, { ...o, method: m, basis: 'def2-SVP' }).files.map((f) => f.text).join('\n');
  assert.match(txt('xtb', 'GFN2'), /\$scan\s+mode=sequential\s+1: 1\.8, 3, 8\s/);
  assert.match(txt('xtb', 'GFN2'), /distance: 3, 4, 1\.8\n\s+distance: 1, 2, 0\.97/);
  assert.match(txt('orca', 'B3LYP'), /B 2 3 = 1\.8, 3, 8/);
  assert.match(txt('gaussian', 'B3LYP'), /B 3 4 S 7 0\.171429/);
});

test('作业脚本：Slurm / PBS 作业数组和 bash 过 bash -n，CREST 在自己的目录里跑，命令里的引号不出错', { skip: !has('bash') && '没有 bash' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-job-'));
  try {
    for (const scheduler of ['slurm', 'pbs', 'bash']) for (const program of ['orca', 'gaussian', 'xtb', 'crest', 'psi4', 'pyscf']) for (const n of [1, 3]) {
      const files = Array.from({ length: n }, (_, i) => `mol_${i + 1}.${program === 'gaussian' ? 'gjf' : program === 'orca' ? 'inp' : program === 'pyscf' ? 'py' : program === 'psi4' ? 'in' : 'xyz'}`);
      const commands = program === 'xtb' ? files.map((f) => `xtb ${f} --opt --chrg 0 --uhf 0 --input "it's.inp" > ${f}.out`) : null;
      const text = C.jobScript({ scheduler, program, files, commands, cores: 8, memGB: 16, hours: 12, partition: 'compute', account: 'abc' });
      const p = path.join(dir, `${scheduler}-${program}-${n}.sh`);
      fs.writeFileSync(p, text);
      execFileSync('bash', ['-n', p]);
      if (scheduler === 'slurm' && n > 1) assert.match(text, /#SBATCH --array=1-3/);
      if (scheduler === 'pbs' && n > 1) assert.match(text, /#PBS -J 1-3/);
      if (program === 'crest') assert.match(text, /mkdir -p mol_1 && cp mol_1\.xyz mol_1\//);
    }
    // 不认识的程序名（包括 toString 这类对象自带的键）按 ORCA 写，不去调用别的东西
    assert.match(C.jobScript({ scheduler: 'bash', program: 'toString', files: ['a.inp'] }), /"\$\(which orca\)" a\.inp > a\.out/);
    // 作业数组里第 2 个任务真的跑第 2 条命令（把命令换成 echo 实际跑一遍）
    const t = C.jobScript({ scheduler: 'slurm', program: 'xtb', files: ['a.xyz', 'b.xyz'], commands: ["echo 'first'", "echo \"it's second\""], module: false });
    const out = execFileSync('bash', ['-c', t.split('\n').filter((l) => !/^cd /.test(l)).join('\n')], { env: { ...process.env, SLURM_ARRAY_TASK_ID: '2' } }).toString().trim();
    assert.equal(out, "it's second");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('zip 能被 Python 的 zipfile 读回来，CRC 对得上，中文文件名不乱', { skip: !has('python3') && '没有 python3' }, () => {
  const files = [{ name: 'a.inp', text: '! B3LYP\n' }, { name: '中文.xyz', text: '1\n\nH 0 0 0\n' }, { name: 'job.slurm', text: '#!/bin/bash\n' }];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-zip-'));
  try {
    const p = path.join(dir, 'x.zip');
    fs.writeFileSync(p, C.zip(files));
    const out = execFileSync('python3', ['-I', '-c', 'import sys, zipfile, json; z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps({n: z.read(n).decode() for n in z.namelist()}, ensure_ascii=False))', p]).toString();
    assert.deepEqual(JSON.parse(out), Object.fromEntries(files.map((f) => [f.name, f.text])));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('开源代码台的生成器能给每一帧写输入（批量作业页用它）', () => {
  for (const [prog] of Code.PROGRAMS) {
    const g = Code.generate(prog, WATER2.map((a) => ({ el: a.el, x: a.x, y: a.y, z: a.z })), { charge: 0, mult: 1, method: prog === 'xtb' || prog === 'crest' ? 'GFN2-xTB' : 'B3LYP', basis: 'def2-svp', task: 'opt', name: 'w2_01' });
    assert.ok(g.supported, prog);
    assert.ok(g.filename.startsWith('w2_01'), prog);
  }
});

test('文献：每条有 DOI 或网址，DOI 不重复，BibTeX / RIS / CSV 都写得出来', () => {
  const ids = Object.keys(C.REFS);
  assert.ok(ids.length >= 30);
  const dois = ids.map((k) => C.REFS[k].doi).filter(Boolean);
  assert.equal(new Set(dois).size, dois.length);
  for (const k of ids) assert.ok(C.REFS[k].doi || C.REFS[k].url, k);
  const bib = C.bibtex(ids);
  assert.equal((bib.match(/^@/gm) || []).length, ids.length);
  assert.equal((C.ris(ids).match(/^ER {2}-/gm) || []).length, ids.length);
  assert.equal(C.refsCsv(ids).trim().split('\n').length, ids.length + 1);
  for (const k of ['ester', 'igmh', 'cip', 'cclib', 'hirshfeld']) assert.ok(C.REFS[k], k);
});

// ── 页面 ──────────────────────────────────────────────────────────────
test('页面：脚本顺序、顶栏、SEO、站点地图、CI、最近更新和示例文件都接上了', () => {
  const html = read('public/workbench/index.html');
  assert.match(html, /data-section="workbench"/);
  assert.match(html, /translate="no"/);
  assert.match(html, /mol3d\.js[\s\S]*smiles3d\.js[\s\S]*code-core\.js[\s\S]*wb-struct\.js[\s\S]*wb-calc\.js[\s\S]*wb-wfn\.js[\s\S]*wb-tab-path\.js[\s\S]*wb-tab-wfn\.js[\s\S]*wb-tab-spec\.js[\s\S]*workbench\.js/);
  assert.match(read('public/shared-nav.js'), /\['workbench', 'workbench\/index\.html'/);
  const seo = read('tools/build-seo.ts');
  assert.match(seo, /injectHead\("workbench\/index\.html"/);
  assert.match(seo, /\["workbench\/", "0\.8", "monthly"\]/);
  assert.match(read('.github/workflows/pages.yml'), /node --test tools\/workbench-test\.mjs/);
  assert.match(read('public/updates/updates-data.js'), /id: 'workbench'/);
  const notice = read('public/workbench/samples/NOTICE.txt');
  for (const f of fs.readdirSync(new URL('public/workbench/samples/', ROOT))) if (f !== 'NOTICE.txt') assert.ok(notice.includes(f), `NOTICE 里没写 ${f}`);
  // 每个标签都登记了，编号不重复
  const tabs = [...['wb-tab-path.js', 'wb-tab-wfn.js', 'wb-tab-spec.js', 'workbench.js'].map((f) => read(`public/workbench/${f}`)).join('\n').matchAll(/\{ id: '(\w+)', n: (\d+), zh: '/g)].map((m) => [m[1], +m[2]]);
  assert.deepEqual(tabs.map((t) => t[1]).sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 9]);
  assert.equal(new Set(tabs.map((t) => t[0])).size, tabs.length);
  // 生成的原子密度表没有被手改（文件头写着由 promol.py 生成）
  assert.match(read('public/workbench/wb-promol.js'), /^\/\* Generated by tools\/workbench\/promol\.py/);
});

test('英文模式设置干净的英文页面标题，中文模式保留静态标题', () => {
  const src = read('public/workbench/workbench.js');
  const staticTitle = read('public/workbench/index.html').match(/<title>([^<]+)<\/title>/)?.[1];
  assert.ok(staticTitle);
  const runTitle = (lang) => {
    const STOP = Symbol('stop');
    const doc = {
      title: staticTitle,
      documentElement: { lang },
      getElementById: (id) => (id === 'wb' ? {} : null),
      createElement: () => { throw STOP; },
    };
    const win = { MolAstriaWB: WB, MolAstriaWBCalc: C, MolAstriaWBWfn: F, MolAstriaWidgets: {}, addEventListener: () => { throw STOP; } };
    try {
      vm.runInNewContext(src, {
        window: win,
        document: doc,
        localStorage: { getItem: () => '{}', setItem: () => {} },
      });
    } catch (e) {
      if (e !== STOP) throw e;
    }
    return doc.title;
  };
  const enTitle = runTitle('en');
  assert.equal(enTitle, 'Workbench · Structures, Paths, Conformers, Orbitals & NCI · MolAstria');
  assert.doesNotMatch(enTitle, /[\u4e00-\u9fff]/);
  const parts = enTitle.split(' · ');
  assert.equal(new Set(parts).size, parts.length, `标题有重复片段: ${enTitle}`);
  assert.equal(runTitle('zh-CN'), staticTitle);
});

test('plot() 与 levels() 具备键盘导航、ARIA 语义、焦点保持与高对比度 focus-visible 样式', () => {
  const js = read('public/workbench/workbench.js');
  const wfn = read('public/workbench/wb-tab-wfn.js');
  const pathTab = read('public/workbench/wb-tab-path.js');
  const css = read('public/workbench/workbench.css');

  // plot(): focusable SVG, polite live region, focus marker, keyboard stepping & onPick activation
  assert.match(js, /svg\.setAttribute\('tabindex',\s*'0'\)/);
  assert.match(js, /'aria-live':\s*'polite'/);
  assert.match(js, /class:\s*'wb-focus-pt'/);
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End', 'PageUp', 'PageDown', 'Escape']) {
    assert.ok(js.includes(`'${key}'`), `plot() handles ${key}`);
  }
  assert.match(js, /e\.key === 'Enter' \|\| e\.key === ' '[\s\S]*spec\.onPick\(activeIndex\)/);

  // levels(): role="group" when interactive, <g role="button"> with roving tabindex, aria-pressed, aria-label, arrow navigation
  assert.match(js, /role:\s*pick \? 'group' : 'img'/);
  assert.match(js, /role:\s*'button'/);
  assert.match(js, /'aria-pressed':\s*String\(on\)/);
  assert.match(js, /'aria-label':\s*ariaLabel/);
  assert.match(js, /class:\s*'lv-focus'/);
  for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
    assert.ok(js.includes(`'${key}'`), `levels() handles ${key}`);
  }

  // Focus preservation after re-render in wb-tab-wfn.js and wb-tab-path.js
  assert.match(wfn, /mLev\.contains\(document\.activeElement\)/);
  assert.match(wfn, /focus\(\{\s*preventScroll:\s*true\s*\}\)/);
  assert.match(pathTab, /prOut\.contains\(document\.activeElement\)/);
  assert.match(pathTab, /focus\(\{\s*preventScroll:\s*true\s*\}\)/);

  // High-contrast focus-visible styles in workbench.css
  assert.match(css, /\.wb-plot svg:focus-visible\{outline:3px solid var\(--gold\)/);
  assert.match(css, /\.wb-levels g\.lv-item:focus-visible \.lv-focus\{stroke:var\(--gold\)/);
});

test('IDPP：typed-array 实现与基线数值等价（1e-12）、边界校验、onProgress、wb-worker 派发与性能预算', async () => {
  // 参考基线实现（重构前的逐向量写法，用于验证精确数值等价）
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = (a) => Math.hypot(a[0], a[1], a[2]);
  const P = (a) => [a.x, a.y, a.z];
  function baselineIdpp(A, B, opts = {}) {
    const n = A.length;
    const nim = Math.max(1, Math.min(30, Math.round(opts.images ?? 8)));
    const steps = opts.steps ?? 1500, kspring = opts.k ?? 1.0, tol = opts.fmax ?? 5e-3, maxMove = 0.05;
    const pa = A.map(P), pb = WB.superpose(pa, B.map(P)).apply(B.map(P));
    const dA = [], dB = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { dA.push(norm(sub(pa[i], pa[j]))); dB.push(norm(sub(pb[i], pb[j]))); }
    const imgs = [];
    for (let k = 0; k <= nim + 1; k++) { const t = k / (nim + 1); imgs.push(pa.map((p, i) => add(mul(p, 1 - t), mul(pb[i], t)))); }
    const grad = (X, t) => {
      const g = X.map(() => [0, 0, 0]);
      let q = 0;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++, q++) {
        const target = dA[q] * (1 - t) + dB[q] * t;
        const r = sub(X[i], X[j]), d = Math.max(norm(r), 0.1);
        const dS = -2 * (target - d) / d ** 4 - 4 * (target - d) ** 2 / d ** 5;
        const v = mul(r, dS / d);
        g[i] = add(g[i], v); g[j] = sub(g[j], v);
      }
      return g;
    };
    let it = 0, fmax = Infinity;
    const vel = imgs.map((X) => X.map(() => [0, 0, 0]));
    for (; it < steps; it++) {
      fmax = 0;
      const forces = [];
      for (let k = 1; k <= nim; k++) {
        const t = k / (nim + 1);
        const g = grad(imgs[k], t);
        let tau = imgs[k + 1].map((p, i) => sub(p, imgs[k - 1][i]));
        const tn = Math.sqrt(tau.reduce((s, v) => s + dot(v, v), 0)) || 1;
        tau = tau.map((v) => mul(v, 1 / tn));
        const fdot = -g.reduce((s, v, i) => s + dot(v, tau[i]), 0);
        const dn = Math.sqrt(imgs[k + 1].reduce((s, p, i) => s + dot(sub(p, imgs[k][i]), sub(p, imgs[k][i])), 0));
        const dp = Math.sqrt(imgs[k].reduce((s, p, i) => s + dot(sub(p, imgs[k - 1][i]), sub(p, imgs[k - 1][i])), 0));
        const fs = kspring * (dn - dp);
        const F = g.map((v, i) => add(sub(mul(v, -1), mul(tau[i], fdot)), mul(tau[i], fs)));
        for (const v of F) fmax = Math.max(fmax, norm(v));
        forces.push(F);
      }
      if (fmax < tol) break;
      for (let k = 1; k <= nim; k++) {
        const F = forces[k - 1], V = vel[k];
        const vf = V.reduce((s, v, i) => s + dot(v, F[i]), 0), ff = F.reduce((s, v) => s + dot(v, v), 0) || 1;
        for (let i = 0; i < n; i++) V[i] = vf > 0 ? mul(F[i], vf / ff) : [0, 0, 0];
        for (let i = 0; i < n; i++) {
          V[i] = add(V[i], mul(F[i], 0.02));
          let step = mul(V[i], 0.1);
          const s = norm(step);
          if (s > maxMove) step = mul(step, maxMove / s);
          imgs[k][i] = add(imgs[k][i], step);
        }
      }
    }
    const minDist = imgs.map((X) => { let m = Infinity; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) m = Math.min(m, norm(sub(X[i], X[j]))); return m; });
    const frames = imgs.map((X) => X.map((p, i) => ({ el: A[i].el, x: p[0], y: p[1], z: p[2] })));
    return { frames, iterations: it, fmax, minDist };
  }

  function makeRotated(n, deg) {
    const A = [];
    const half = Math.floor(n / 2);
    for (let i = 0; i < n; i++) {
      const el = i % 3 === 0 ? 'C' : 'H';
      const back = Math.floor(i / 3), s = i % 3;
      const x = back * 1.25 + (s === 1 ? 0.3 : s === 2 ? -0.3 : 0);
      const y = (back % 2 === 0 ? 0.45 : -0.45) + (s === 1 ? 0.95 : s === 2 ? -0.85 : 0);
      const z = (s === 1 ? 0.6 : s === 2 ? -0.6 : 0) + 0.12 * Math.sin(i);
      A.push({ el, x, y, z });
    }
    const th = (deg * Math.PI) / 180, c = Math.cos(th), sn = Math.sin(th);
    const B = A.map((a, i) => (i < half ? { ...a } : { el: a.el, x: a.x, y: c * a.y - sn * a.z, z: sn * a.y + c * a.z }));
    return { A, B };
  }

  const assertEquiv = (label, got, want) => {
    assert.equal(got.iterations, want.iterations, `${label} iterations`);
    close(got.fmax, want.fmax, 1e-12, `${label} fmax`);
    assert.equal(got.minDist.length, want.minDist.length, `${label} minDist length`);
    want.minDist.forEach((d, k) => close(got.minDist[k], d, 1e-12, `${label} minDist[${k}]`));
    assert.equal(got.frames.length, want.frames.length, `${label} frames length`);
    want.frames.forEach((fr, k) => {
      assert.equal(got.frames[k].length, fr.length, `${label} frame ${k} length`);
      fr.forEach((a, i) => {
        assert.equal(got.frames[k][i].el, a.el, `${label} frame ${k} atom ${i} el`);
        for (const c of ['x', 'y', 'z']) close(got.frames[k][i][c], a[c], 1e-12, `${label} frame ${k} atom ${i} ${c}`);
      });
    });
  };

  // 1. 数值等价：氨翻转、20 原子旋转、40 原子旋转
  const nh3A = [{ el: 'N', x: 0, y: 0, z: 0.38 }, { el: 'H', x: 0.94, y: 0, z: 0.03 }, { el: 'H', x: -0.47, y: 0.814, z: 0.03 }, { el: 'H', x: -0.47, y: -0.814, z: 0.03 }];
  const nh3B = nh3A.map((p) => ({ ...p, z: -p.z }));
  assertEquiv('nh3', WB.idpp(nh3A, nh3B, { images: 7 }), baselineIdpp(nh3A, nh3B, { images: 7 }));
  // Large turns amplify tiny changes to norms and powers in the pair force.
  for (const [n, deg] of [[20, 60], [40, 60], [20, 150], [40, 150]]) {
    const { A, B } = makeRotated(n, deg);
    const path = WB.idpp(A, B, { images: 8 });
    assertEquiv(`rot-${n}-${deg}`, path, baselineIdpp(A, B, { images: 8 }));
    assert.equal(path.converged, path.iterations < 1500);
    const min = Math.min(...WB.linearPath(A, B, 8).map((X) => Math.min(...X.flatMap((a, i) =>
      X.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z))))));
    close(path.linearMin, min, 1e-12, 'linear reference');
    if (n === 40 && deg === 150) {
      const sliced = await WB.idppInSlices(A, B, { images: 8 });
      assertEquiv('cooperative fallback', sliced, path);
      let cancelled = false;
      const running = WB.idppInSlices(A, B, { images: 8, cancelled: () => cancelled, onProgress: () => { cancelled = true; } });
      await assert.rejects(running, /stopped/);
    }
  }

  // 2. idpp:count 校验与 images 钳制（1 到 30）
  assert.throws(() => WB.idpp(nh3A, nh3B.slice(1)), /^Error: idpp:count$/);
  assert.equal(WB.idpp(nh3A, nh3B, { images: 0 }).frames.length, 3);
  assert.equal(WB.idpp(nh3A, nh3B, { images: 50 }).frames.length, 32);
  assert.equal(WB.idpp(nh3A, nh3B, { steps: 1 }).converged, false);
  assert.throws(() => WB.idpp([], []), /idpp:geometry/);
  assert.throws(() => WB.idpp(nh3A, nh3B.map((a) => ({ ...a, z: NaN }))), /idpp:geometry/);
  assert.throws(() => WB.idpp(nh3A, nh3B, { steps: Infinity }), /idpp:options/);
  assert.throws(() => WB.idpp(nh3A, nh3B, { images: NaN }), /idpp:options/);
  assert.throws(() => WB.idpp(new Array(5000), new Array(5000)), /idpp:memory/);

  // 3. onProgress 回调按节流步长触发
  const progCalls = [];
  const rProg = WB.idpp(nh3A, nh3B, { images: 7, onProgress: (step, maxSteps) => progCalls.push([step, maxSteps]) });
  assert.ok(progCalls.length >= 2, `expected throttled progress calls, got ${progCalls.length}`);
  assert.deepEqual(progCalls[0], [0, 1500]);
  assert.deepEqual(progCalls[1], [25, 1500]);
  for (const [step, maxSteps] of progCalls) {
    assert.ok(step >= 0 && step < maxSteps && maxSteps === 1500);
  }

  // 4. wb-worker.js 的 idpp 作业派发（含进度消息、完成结果和 idpp:count 报错）
  const posted = [];
  const imports = [];
  const workerSelf = {
    postMessage: (msg) => posted.push(msg),
    importScripts: (...files) => {
      for (const f of files) {
        imports.push(f);
        vm.runInContext(read(`public/workbench/${f}`), workerCtx, { filename: f });
      }
    },
  };
  workerSelf.self = workerSelf;
  const workerCtx = vm.createContext(workerSelf);
  vm.runInContext(read('public/workbench/wb-worker.js'), workerCtx, { filename: 'wb-worker.js' });
  workerSelf.onmessage({ data: { id: 7, job: 'idpp', A: nh3A, B: nh3B, images: 7 } });
  const progMsgs = posted.filter((m) => m.id === 7 && m.type === 'progress');
  const doneMsg = posted.find((m) => m.id === 7 && m.type === 'done');
  assert.ok(progMsgs.length >= 2, 'worker posts progress messages');
  assert.ok(doneMsg, 'worker posts done message');
  assertEquiv('worker-nh3', doneMsg, rProg);
  assert.equal(doneMsg.converged, rProg.converged);
  assert.equal(doneMsg.linearMin, rProg.linearMin);
  assert.deepEqual(imports, ['wb-struct.js'], 'an IDPP job should not load the orbital or promolecular tables');

  workerSelf.onmessage({ data: { id: 8, job: 'idpp', A: nh3A, B: nh3B.slice(1), images: 5 } });
  const errMsg = posted.find((m) => m.id === 8 && m.type === 'error');
  assert.ok(errMsg && errMsg.message === 'idpp:count', 'worker forwards idpp:count error');

  // 5. 性能预算：40 原子、10 个中间像、满 1500 步。保留两秒预算。
  const { A: benchA, B: benchB } = makeRotated(40, 150);
  // 共用的 CI 机器时快时慢（同一份代码 1.7–2.4 秒），所以超了就再量，最多三次取最快的一次；预算不变。
  let elapsedMs = Infinity;
  for (let run = 0; run < 3 && elapsedMs >= 2000; run++) {
    const t0 = performance.now();
    const rBench = WB.idpp(benchA, benchB, { images: 10, steps: 1500, fmax: 0 });
    elapsedMs = Math.min(elapsedMs, performance.now() - t0);
    assert.equal(rBench.iterations, 1500);
  }
  console.log('IDPP 40 × 10 × 1500:', elapsedMs.toFixed(1), 'ms');
  assert.ok(elapsedMs < 2000, `40-atom 10-image 1500-step IDPP took ${elapsedMs.toFixed(1)} ms (budget 2000 ms)`);
});

test('构象归簇：预计算描述符与基线等价（1e-9）、clusterConformersInSlices 取消与分片、wb-worker cluster 派发与性能回归', async () => {
  // 改动前的构象归簇基线（逐对重算过滤、坐标数组与 mapAtoms/superpose）
  const P = (a) => [a.x, a.y, a.z];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function baselineMapAtoms(A, B, opts = {}) {
    if (A.length !== B.length) return { ok: false, why: 'count' };
    const els = (X) => X.map((a) => a.el).slice().sort().join(',');
    if (els(A) !== els(B)) return { ok: false, why: 'elements' };
    const pa = A.map(P), pbAll = B.map(P), kinds = [...new Set(A.map((a) => a.el))];
    const assign = (moved) => {
      const next = new Array(A.length);
      for (const el of kinds) {
        const ia = A.map((a, i) => (a.el === el ? i : -1)).filter((i) => i >= 0);
        const jb = B.map((b, j) => (b.el === el ? j : -1)).filter((j) => j >= 0);
        const cost = ia.map((i) => jb.map((j) => { const d = sub(pa[i], moved[j]); return dot(d, d); }));
        const as = WB.hungarian(cost);
        ia.forEach((i, k) => { next[i] = jb[as[k]]; });
      }
      return next;
    };
    const refine = (order) => {
      let best = null;
      for (let round = 0; round < (opts.rounds || 8); round++) {
        const fit = WB.superpose(pa, order.map((j) => pbAll[j]));
        const next = assign(fit.apply(pbAll));
        const r = WB.superpose(pa, next.map((j) => pbAll[j])).rmsd;
        if (!best || r < best.rmsd - 1e-9) best = { order: next.slice(), rmsd: r };
        if (next.every((j, i) => j === order[i])) break;
        order = next;
      }
      return best;
    };
    const starts = [];
    if (A.every((a, i) => a.el === B[i].el)) starts.push(A.map((_, i) => i));
    else {
      const pool = {};
      B.forEach((b, j) => (pool[b.el] = pool[b.el] || []).push(j));
      starts.push(A.map((a) => pool[a.el].shift()));
    }
    if (A.length >= 3) {
      const frame = (pts, X) => {
        const w = X.map((a) => WB.ZOF[a.el] || 1), W = w.reduce((t, x) => t + x, 0), c = [0, 0, 0];
        pts.forEach((p, i) => { for (let d = 0; d < 3; d++) c[d] += (w[i] * p[d]) / W; });
        const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
        pts.forEach((p, i) => { const x = sub(p, c); for (let r = 0; r < 3; r++) for (let q = 0; q < 3; q++) M[r][q] += w[i] * x[r] * x[q]; });
        return { c, E: WB.eigSym3(M).vectors };
      };
      const fa = frame(pa, A), fb = frame(pbAll, B);
      const det = (E) => dot(E[0], [E[1][1] * E[2][2] - E[1][2] * E[2][1], E[1][2] * E[2][0] - E[1][0] * E[2][2], E[1][0] * E[2][1] - E[1][1] * E[2][0]]);
      const sgn = det(fa.E) * det(fb.E) > 0 ? 1 : -1;
      for (const [s1, s2] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const s = [s1, s2, s1 * s2 * sgn];
        const moved = pbAll.map((p) => { const x = sub(p, fb.c), u = fb.E.map((e, k) => s[k] * dot(e, x)); return add(fa.c, add(add(mul(fa.E[0], u[0]), mul(fa.E[1], u[1])), mul(fa.E[2], u[2]))); });
        starts.push(assign(moved));
      }
    }
    let best = null;
    for (const st of starts) { const r = refine(st); if (!best || r.rmsd < best.rmsd - 1e-9) best = r; }
    return { ok: true, order: best.order, rmsd: best.rmsd, changed: best.order.some((j, i) => j !== i) };
  }
  function baselineCluster(frames, opts = {}) {
    const thr = opts.rmsd ?? 0.5, heavy = opts.heavy !== false;
    const E = frames.map((f) => (Number.isFinite(f.energy) ? f.energy : NaN));
    const hasE = E.some(Number.isFinite);
    const bz = hasE ? WB.boltzmann(E.map((e) => (Number.isFinite(e) ? e : Infinity)), opts.unit || 'eh', opts.T || 298.15) : { rel: E.map(() => 0) };
    const idx = frames.map((_, i) => i).filter((i) => !hasE || bz.rel[i] <= (opts.window ?? Infinity));
    const dropped = frames.length - idx.length;
    idx.sort((a, b) => (bz.rel[a] - bz.rel[b]) || a - b);
    const sel = (f) => f.atoms.filter((a) => !heavy || a.el !== 'H');
    const reps = [];
    for (const i of idx) {
      const Ai = sel(frames[i]);
      let home = null;
      for (const c of reps) {
        const Ar = sel(frames[c.rep]);
        if (Ar.length !== Ai.length) continue;
        let r;
        if (opts.permute) { const m = baselineMapAtoms(Ar, Ai, { rounds: 4 }); r = m.ok ? m.rmsd : Infinity; }
        else r = WB.superpose(Ar.map(P), Ai.map(P)).rmsd;
        if (r < thr) { home = c; c.rmsds.push(r); break; }
      }
      if (home) home.members.push(i); else reps.push({ rep: i, members: [i], rmsds: [0] });
    }
    const keptE = idx.map((i) => E[i]);
    const b2 = hasE ? WB.boltzmann(keptE, opts.unit || 'eh', opts.T || 298.15) : null;
    const popOf = new Map(idx.map((i, k) => [i, b2 ? b2.pop[k] : 1 / idx.length]));
    const clusters = reps.map((c) => ({ rep: c.rep, members: c.members, rel: hasE ? bz.rel[c.rep] : null, pop: c.members.reduce((s, i) => s + popOf.get(i), 0), maxRmsd: Math.max(...c.rmsds) }));
    return { clusters, kept: idx.length, dropped, hasEnergy: hasE };
  }

  function makeEnsemble(nFrames, nClusters, nHeavy, nH = 6, seed = 1337) {
    let s = seed >>> 0;
    const rng = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const els = Array.from({ length: nHeavy }, (_, i) => (i % 6 === 0 ? 'O' : i % 4 === 0 ? 'N' : 'C')).concat(Array.from({ length: nH }, () => 'H'));
    const protos = Array.from({ length: nClusters }, (_, c) => els.map((el, i) => ({
      el,
      x: Math.cos(i * 0.7 + c * 1.2) * (1.4 + (i % 5) * 0.6) + (rng() - 0.5) * 1.6,
      y: Math.sin(i * 0.7 + c * 1.2) * (1.4 + (i % 5) * 0.6) + (rng() - 0.5) * 1.6,
      z: (i * 0.32 - els.length * 0.16) + (rng() - 0.5) * 1.6,
    })));
    return Array.from({ length: nFrames }, (_, f) => {
      const cid = f % nClusters;
      const a = rng() * Math.PI * 2, b = rng() * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
      const tx = (rng() - 0.5) * 3, ty = (rng() - 0.5) * 3, tz = (rng() - 0.5) * 3;
      const atoms = protos[cid].map((p) => {
        const x1 = p.x + (rng() - 0.5) * 0.06, y1 = p.y + (rng() - 0.5) * 0.06, z1 = p.z + (rng() - 0.5) * 0.06;
        const x2 = ca * x1 - sa * y1, y2 = sa * x1 + ca * y1;
        return { el: p.el, x: cb * x2 + sb * z1 + tx, y: y2 + ty, z: -sb * x2 + cb * z1 + tz };
      });
      if (f % 3 === 1) {
        for (let i = 0; i < nHeavy - 1; i += 2) {
          if (atoms[i].el === atoms[i + 1].el) [atoms[i], atoms[i + 1]] = [atoms[i + 1], atoms[i]];
        }
      }
      return { atoms, energy: -50 + cid * 0.0015 + rng() * 0.0003 };
    });
  }

  const assertClusterEquiv = (label, got, want) => {
    assert.equal(got.kept, want.kept, `${label} kept`);
    assert.equal(got.dropped, want.dropped, `${label} dropped`);
    assert.equal(got.hasEnergy, want.hasEnergy, `${label} hasEnergy`);
    assert.equal(got.clusters.length, want.clusters.length, `${label} cluster count`);
    for (let k = 0; k < want.clusters.length; k++) {
      const g = got.clusters[k], w = want.clusters[k];
      assert.equal(g.rep, w.rep, `${label} cluster ${k} rep`);
      assert.deepEqual([...g.members], [...w.members], `${label} cluster ${k} members`);
      if (w.rel === null) assert.equal(g.rel, null, `${label} cluster ${k} rel`);
      else close(g.rel, w.rel, 1e-9, `${label} cluster ${k} rel`);
      close(g.pop, w.pop, 1e-9, `${label} cluster ${k} pop`);
      close(g.maxRmsd, w.maxRmsd, 1e-9, `${label} cluster ${k} maxRmsd`);
    }
  };

  // 1. 数值等价：permute × heavy × window 及无能量情形
  const ens = makeEnsemble(20, 6, 12, 6, 42);
  for (const permute of [true, false]) {
    for (const heavy of [true, false]) {
      for (const win of [Infinity, 3.5]) {
        const opts = { rmsd: 0.5, heavy, permute, window: win, unit: 'eh', T: 298.15 };
        const want = baselineCluster(ens, opts);
        const got = WB.clusterConformers(ens, opts);
        assertClusterEquiv(`sync-p${+permute}-h${+heavy}-w${win}`, got, want);
        if (win === Infinity) {
          const sliced = await WB.clusterConformersInSlices(ens, opts);
          assertClusterEquiv(`sliced-p${+permute}-h${+heavy}`, sliced, want);
        }
      }
    }
  }
  const noE = ens.slice(0, 8).map((f) => ({ atoms: f.atoms, energy: null }));
  assertClusterEquiv('no-energy', WB.clusterConformers(noE, { rmsd: 0.5, heavy: true, permute: true }), baselineCluster(noE, { rmsd: 0.5, heavy: true, permute: true }));

  // 2. onProgress 与 clusterConformersInSlices 取消
  const prog = [];
  const rProg = WB.clusterConformers(ens, { rmsd: 0.5, heavy: true, permute: true, onProgress: (done, total) => prog.push([done, total]) });
  assert.equal(prog.length, ens.length);
  assert.deepEqual(prog[0], [0, ens.length]);
  assert.deepEqual(prog[prog.length - 1], [ens.length - 1, ens.length]);

  const ensMed = makeEnsemble(40, 12, 18, 4, 99);
  let cancelNow = false;
  const cancelledRun = WB.clusterConformersInSlices(ensMed, {
    rmsd: 0.5, heavy: true, permute: true,
    cancelled: () => cancelNow,
    onProgress: (done) => { if (done >= 2) cancelNow = true; },
  });
  await assert.rejects(cancelledRun, /stopped/);

  // 3. wb-worker.js 的 cluster 作业派发（进度消息、done 结果、仅加载 wb-struct.js、错误透传）
  const posted = [];
  const imports = [];
  const workerSelf = {
    postMessage: (msg) => posted.push(msg),
    importScripts: (...files) => {
      for (const f of files) {
        imports.push(f);
        vm.runInContext(read(`public/workbench/${f}`), workerCtx, { filename: f });
      }
    },
  };
  workerSelf.self = workerSelf;
  const workerCtx = vm.createContext(workerSelf);
  vm.runInContext(read('public/workbench/wb-worker.js'), workerCtx, { filename: 'wb-worker.js' });
  workerSelf.onmessage({ data: { id: 11, job: 'cluster', frames: ens, opts: { rmsd: 0.5, heavy: true, permute: true } } });
  const cProgMsgs = posted.filter((m) => m.id === 11 && m.type === 'progress');
  const cDoneMsg = posted.find((m) => m.id === 11 && m.type === 'done');
  assert.equal(cProgMsgs.length, ens.length, 'worker posts incremental progress per conformer');
  assert.ok(cDoneMsg, 'worker posts done message for cluster job');
  assertClusterEquiv('worker-cluster', cDoneMsg, rProg);
  assert.deepEqual(imports, ['wb-struct.js'], 'a cluster job should only load wb-struct.js');

  workerSelf.onmessage({ data: { id: 12, job: 'cluster', frames: [{ atoms: [{ el: 'H', x: 0, y: 0, z: 0 }] }, { atoms: [{ el: 'H', x: 1, y: 0, z: 0 }] }], opts: { heavy: true } } });
  const cErrMsg = posted.find((m) => m.id === 12 && m.type === 'error');
  assert.ok(cErrMsg && cErrMsg.message === 'superpose:length', 'worker forwards cluster errors');

  // 4. 性能回归：优化版显著快于基线
  const benchEns = makeEnsemble(30, 10, 18, 6, 7);
  const tBase0 = performance.now();
  const baseRes = baselineCluster(benchEns, { rmsd: 0.5, heavy: true, permute: true });
  const baseMs = performance.now() - tBase0;
  const tOpt0 = performance.now();
  const optRes = WB.clusterConformers(benchEns, { rmsd: 0.5, heavy: true, permute: true });
  const optMs = performance.now() - tOpt0;
  assertClusterEquiv('perf-regression', optRes, baseRes);
  assert.ok(optMs < baseMs * 0.75, `expected optimized clustering (${optMs.toFixed(1)} ms) to be substantially faster than baseline (${baseMs.toFixed(1)} ms)`);
});

test('轨迹播放：隐藏标签页时暂停且零 tick、零 autosave，切回后恢复，换结构不误恢复，手动切帧与停止时保留 autosave', () => {
  const src = read('public/workbench/workbench.js');

  function makeEl(tag) {
    const listeners = new Map();
    const attrs = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      className: '',
      children: [],
      dataset: {},
      style: {},
      hidden: false,
      disabled: false,
      value: '',
      textContent: '',
      tabIndex: 0,
      offsetLeft: 0,
      offsetWidth: 0,
      scrollLeft: 0,
      clientWidth: 1000,
      append(...nodes) {
        for (const n of nodes) if (n != null && n !== false) this.children.push(n);
      },
      replaceChildren(...nodes) {
        this.children = [];
        this.append(...nodes);
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'class') this.className = String(v);
        if (k === 'hidden') this.hidden = true;
        if (k === 'disabled') this.disabled = true;
      },
      getAttribute(k) { return attrs.get(k) ?? null; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch(type, ev = {}) {
        for (const fn of listeners.get(type) || []) fn({ target: this, preventDefault() {}, ...ev });
      },
      click() { this.dispatch('click'); },
      focus() {},
      remove() {},
      closest() { return null; },
    };
    return el;
  }

  function findAll(root, pred, out = []) {
    if (!root || typeof root !== 'object') return out;
    if (pred(root)) out.push(root);
    for (const c of root.children || []) findAll(c, pred, out);
    return out;
  }

  const docListeners = new Map();
  const winListeners = new Map();
  const app = makeEl('div');
  const doc = {
    title: '',
    hidden: false,
    documentElement: { lang: 'en', dataset: {} },
    body: { dataset: {}, append() {} },
    activeElement: null,
    getElementById: (id) => (id === 'wb' ? app : null),
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatch(type) {
      for (const fn of docListeners.get(type) || []) fn({});
    },
  };

  let nextTimerId = 1;
  const intervals = new Map();
  const timeouts = new Map();
  const timeoutScheduleLog = [];
  const fakeSetInterval = (fn, ms) => {
    const id = nextTimerId++;
    intervals.set(id, { fn, ms });
    return id;
  };
  const fakeClearInterval = (id) => { intervals.delete(id); };
  const fakeSetTimeout = (fn, ms) => {
    const id = nextTimerId++;
    timeouts.set(id, { fn, ms });
    timeoutScheduleLog.push(ms);
    return id;
  };
  const fakeClearTimeout = (id) => { timeouts.delete(id); };
  const stepIntervals = (count = 1) => {
    let fired = 0;
    for (let i = 0; i < count; i++) {
      for (const { fn } of [...intervals.values()]) {
        fn();
        fired++;
      }
    }
    return fired;
  };
  const flushTimeouts = () => {
    let fired = 0;
    for (const [id, { fn }] of [...timeouts.entries()]) {
      timeouts.delete(id);
      fn();
      fired++;
    }
    return fired;
  };

  const store = new Map();
  let setItemCalls = 0;
  const localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => { setItemCalls++; store.set(k, String(v)); },
  };

  const win = {
    MolAstriaWB: WB,
    MolAstriaWBCalc: C,
    MolAstriaWBWfn: F,
    MolAstriaWidgets: {
      fileBox: () => makeEl('div'),
      scrollableOutput: () => makeEl('pre'),
      setStatus: () => {},
      announce: () => {},
    },
    MOLASTRIA_WB_TABS: [],
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
  };

  vm.runInNewContext(src, {
    window: win,
    document: doc,
    localStorage,
    location: { hash: '', search: '', pathname: '/workbench/' },
    history: { replaceState() {} },
    URLSearchParams,
    matchMedia: () => ({ matches: false }),
    setInterval: fakeSetInterval,
    clearInterval: fakeClearInterval,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    console: { error() {}, warn() {}, log() {} },
  });

  const ctx = win.MolAstriaWorkbench;
  assert.ok(ctx, 'workbench ctx initialized');

  const frameBox = findAll(app, (el) => el.className === 'wb-frames')[0];
  assert.ok(frameBox, 'frameBox rendered');
  const playBtn = frameBox.children[0];
  const frameRange = frameBox.children[1];

  const makeTrajectory = (n, offset = 0) => Array.from({ length: n }, (_, i) => ({
    atoms: WATER2.map((a) => ({ ...a, x: a.x + offset + i * 0.1 })),
    cell: null,
    energy: -152.7 - i * 0.01,
    comment: `f${i}`,
  }));

  // 1) Single-frame structure: clicking Play must not start an interval
  ctx.setFrames(makeTrajectory(1), { name: 'single' });
  flushTimeouts();
  playBtn.click();
  assert.equal(intervals.size, 0, 'single-frame structure should not start playback');

  // 2) Multi-frame playback while visible: advances frames with zero autosave timers
  ctx.setFrames(makeTrajectory(4), { name: 'traj4' });
  flushTimeouts();
  timeoutScheduleLog.length = 0;
  setItemCalls = 0;

  let frameEvents = 0;
  ctx.on('frame', () => { frameEvents++; });

  playBtn.click();
  assert.equal(intervals.size, 1);
  assert.equal([...intervals.values()][0].ms, 140);
  assert.equal(stepIntervals(3), 3);
  assert.equal(ctx.S.frame, 3);
  assert.equal(frameEvents, 3);
  assert.equal(timeouts.size, 0, 'playback ticks must not schedule autosave');
  assert.equal(timeoutScheduleLog.length, 0);
  assert.equal(setItemCalls, 0);

  // 3) Hide tab while playing: interval cleared, zero ticks & zero autosave while hidden
  doc.hidden = true;
  doc.dispatch('visibilitychange');
  assert.equal(intervals.size, 0, 'hidden tab must clear playback interval');
  assert.equal(stepIntervals(5), 0, 'hidden tab must emit zero playback ticks');
  assert.equal(ctx.S.frame, 3);
  assert.equal(timeouts.size, 0, 'hiding tab must not schedule autosave');
  assert.equal(setItemCalls, 0);

  // 4) Return to visible: playback resumes smoothly with zero tick autosaves
  doc.hidden = false;
  doc.dispatch('visibilitychange');
  assert.equal(intervals.size, 1, 'visible tab must resume paused playback');
  assert.equal(stepIntervals(2), 2);
  assert.equal(ctx.S.frame, 1); // wrapped 3 -> 0 -> 1
  assert.equal(timeouts.size, 0);
  assert.equal(setItemCalls, 0);

  // 5) Manually clicking Stop persists the final displayed frame once
  playBtn.click();
  assert.equal(intervals.size, 0);
  assert.equal(timeouts.size, 1, 'stopping playback should schedule autosave once');
  assert.equal(timeoutScheduleLog.at(-1), 400);
  flushTimeouts();
  assert.equal(setItemCalls, 1);
  assert.equal(JSON.parse(store.get('molastria-workbench')).last.frame, 1);

  // 6) Starting playback while hidden must not spawn an orphan interval
  doc.hidden = true;
  playBtn.click();
  assert.equal(intervals.size, 0, 'cannot start playback while document.hidden is true');
  doc.hidden = false;

  // 7) Replacing frames while paused-by-hidden must prevent resuming on the new structure
  playBtn.click();
  assert.equal(intervals.size, 1);
  doc.hidden = true;
  doc.dispatch('visibilitychange');
  assert.equal(intervals.size, 0);
  ctx.setFrames(makeTrajectory(3, 1.0), { name: 'replacement' });
  flushTimeouts();
  doc.hidden = false;
  doc.dispatch('visibilitychange');
  assert.equal(intervals.size, 0, 'returning to visible must not resume after frames were replaced');

  // 8) Manual setFrame() and frameRange input still schedule autosave
  timeoutScheduleLog.length = 0;
  setItemCalls = 0;
  ctx.setFrame(2);
  assert.equal(timeouts.size, 1, 'manual setFrame() must schedule autosave');
  flushTimeouts();
  assert.equal(setItemCalls, 1);
  assert.equal(JSON.parse(store.get('molastria-workbench')).last.frame, 2);

  frameRange.value = '2'; // 1-indexed -> frame 1
  frameRange.dispatch('input');
  assert.equal(ctx.S.frame, 1);
  assert.equal(timeouts.size, 1, 'manual frameRange input must schedule autosave');
  flushTimeouts();
  assert.equal(JSON.parse(store.get('molastria-workbench')).last.frame, 1);

  // A page can be discarded after visibilitychange without an explicit Stop.
  playBtn.click();
  stepIntervals(1);
  assert.equal(ctx.S.frame, 2);
  doc.hidden = true;
  doc.dispatch('visibilitychange');
  const writes = setItemCalls;
  for (const fn of winListeners.get('pagehide')) fn();
  assert.equal(setItemCalls, writes + 1);
  assert.equal(JSON.parse(store.get('molastria-workbench')).last.frame, 2);
  assert.equal(timeouts.size, 0);
});

test('XYZ 和 Gaussian 输入里小数点写成逗号也读对', () => {
  const xyz = WB.parseAny('2\nx\nO 0,000 0,000 0,1173\nH 0,000 0,7572 -2,050000\n', 'a.xyz').frames[0].atoms;
  assert.deepEqual(xyz.map((a) => [a.el, a.x, a.y, a.z]), [['O', 0, 0, 0.1173], ['H', 0, 0.7572, -2.05]]);
  const gjf = WB.parseAny('# hf/sto-3g\n\nt\n\n0 1\nO 0,000 0,000 0,1173\nH, 0.0, 0.7572, -0.4692\n\n', 'a.gjf').frames[0].atoms;
  assert.deepEqual(gjf.map((a) => a.z), [0.1173, -0.4692]);
});

// ── 真实世界里的文件 ──────────────────────────────────────────────────
// 一张表：文件 → 读出几个原子，或者哪个代号。同一份文件拿给三个读法：工作台（wb-struct.js 的 parseAny）、代码台的坐标框
// （code-core.js 的 parseXYZ）和坐标框认别的格式用的 recognise。第一列是工作台的答案，第二列是坐标框自己读得出几个（读不出写 0）。
const ETHANOL = ['C -0.888300 0.167000 -0.027300', 'C 0.465800 -0.511600 -0.036800', 'O 1.431100 0.322900 0.586700', 'H -0.848700 1.117500 -0.569500', 'H -1.647100 -0.470400 -0.489600',
  'H -1.196400 0.397800 0.997700', 'H 0.792000 -0.722400 -1.059700', 'H 0.424600 -1.455900 0.513800', 'H 1.467100 1.155000 0.084800'];
const rows = (f = (s) => s) => ETHANOL.map(f).join('\n');
const xyz = (body, n = 9, note = 'ethanol') => `${n}\n${note}\n${body}\n`;
const CIF_NACL = WB.write('cif', [WB.crystal('nacl')], { frame: 0 });
const MOL_FLAT = `ethanol
  -DEMO-  12232026002D

  3  2  0  0  0  0  0  0  0  0999 V2000
    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    1.2990    0.7500    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0
    2.5981    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0
  1  2  1  0
  2  3  1  0
M  END
`;
const G_ROUTE = '%chk=a.chk\n# B3LYP/6-31G(d) Opt\n\nethanol\n\n';
const FILES = [
  ['标准 XYZ', 'a.xyz', xyz(rows()), 9, 9],
  ['没有前两行', 'a.xyz', rows(), 9, 9],
  ['Windows 换行', 'a.xyz', xyz(rows()).replace(/\n/g, '\r\n'), 9, 9],
  ['老 Mac 换行', 'a.xyz', xyz(rows()).replace(/\n/g, '\r'), 9, 9],
  ['制表符', 'a.xyz', xyz(rows((s) => s.replace(/ /g, '\t'))), 9, 9],
  ['小数点是逗号', 'a.xyz', xyz(rows((s) => s.replace(/\./g, ','))), 9, 9],
  ['后面还有受力和电荷', 'a.xyz', xyz(rows((s) => `${s} 0.001 -0.002 0.003 -0.18`)), 9, 9],
  ['从 PDF 抄来的长减号', 'a.xyz', xyz(rows((s) => s.replace(/-/g, '−'))), 9, 9],
  ['原子序数代替元素', 'a.xyz', xyz(rows((s) => s.replace(/^\w/, (e) => ({ C: 6, O: 8, H: 1 })[e]))), 9, 9],
  ['元素带编号（C1、H4）', 'a.xyz', xyz(ETHANOL.map((s, i) => s.replace(/^\w/, (e) => `${e}${i + 1}`)).join('\n')), 9, 9],
  ['每行前面有序号', 'a.xyz', xyz(ETHANOL.map((s, i) => `${i + 1} ${s}`).join('\n')), 9, 9],
  ['漏写了注释行', 'a.xyz', `9\n${rows()}\n`, 9, 9],
  ['开头一行是电荷和多重度', 'a.xyz', `0 1\n${rows()}\n`, 9, 9],
  ['后面有空行', 'a.xyz', `\n${xyz(rows())}\n\n\n`, 9, 9],
  ['extxyz，带晶胞', 'a.extxyz', xyz(rows((s) => `${s} 0.1 0.2 0.3`), 9, 'Lattice="10 0 0 0 10 0 0 0 10" Properties=species:S:1:pos:R:3:forces:R:3 energy=-154.1 pbc="T T T"'), 9, 9],
  ['extxyz，坐标在元素前面', 'a.extxyz', xyz(rows((s) => s.replace(/^(\w) (.*)$/, '$2 $1')), 9, 'Properties=pos:R:3:species:S:1'), 9, 9],
  ['轨迹的最后一帧没写完', 'a.xyz', xyz(rows()) + xyz(rows()) + xyz(ETHANOL.slice(0, 4).join('\n')), 9, 9],
  ['写着 12 个、只有 9 个', 'a.xyz', xyz(rows(), 12), 'xyz:count', 0],
  ['写着 8 个、其实 9 个', 'a.xyz', xyz(rows(), 8), 'xyz:count', 0],
  ['有一行只有两个数', 'a.xyz', xyz(rows((s) => (s[0] === 'O' ? 'O 1.431100 0.322900' : s))), 'xyz:line', 0],
  ['有一格是星号（溢出）', 'a.xyz', xyz(rows((s) => (s[0] === 'O' ? 'O 1.4311 ****** 0.5867' : s))), 'xyz:line', 0],
  ['空文件', 'a.xyz', ' \n', 'file:empty', 0],
  ['二进制文件', 'a.chk', '\x01\x02\x03\x04gauss\x05\x06\x07'.repeat(9), 'file:binary', 0],
  ['MOL2', 'a.mol2', '@<TRIPOS>MOLECULE\nethanol\n 3 2\n@<TRIPOS>ATOM\n1 C1 0.0 0.0 0.0 C.3\n', 'file:mol2', 0],
  ['文本文件里是 SMILES', 'a.txt', 'CC(=O)Oc1ccccc1C(=O)O\n', 'file:smiles', 0],
  ['.smi，一行一个，带名字', 'a.smi', 'CCO ethanol\nc1ccccc1 benzene\n', 'file:smiles', 0],
  ['InChI', 'a.txt', 'InChI=1S/C2H6O/c1-2-3/h3H,2H2,1H3\n', 'file:inchi', 0],
  ['实验记录', 'notes.txt', 'Tuesday: ran the SN2 path again.\nThe barrier looks too low, check the basis set.\n', 'file:unknown', 0],
  ['CIF', 'a.cif', CIF_NACL, 8, 0],
  ['CIF 存成了 .txt', 'a.txt', CIF_NACL, 8, 0],
  ['CIF 断在原子表里', 'a.cif', CIF_NACL.trimEnd().split('\n').slice(0, -2).join('\n') + '\nCl Cl', 'cif:cut', 0],
  ['CIF 断在原子表之前', 'a.cif', CIF_NACL.slice(0, CIF_NACL.indexOf('_atom_site')).replace(/loop_\s*$/, ''), 'cif:sites', 0],
  ['CIF 少一个晶胞参数', 'a.cif', CIF_NACL.replace(/_cell_length_b.*\n/, ''), 'cif:cell', 0],
  ['生物大分子的 mmCIF', 'a.cif', 'data_1ABC\nloop_\n_atom_site.group_PDB\n_atom_site.Cartn_x\nATOM 1.0\n', 'file:mmcif', 0],
  ['平面的 MOL（ChemDraw）', 'a.mol', MOL_FLAT, 3, 0],
  ['MOL 断在半路', 'a.mol', MOL_FLAT.split('\n').slice(0, 6).join('\n'), 'mol:count', 0],
  ['MOL 里有 R 基团', 'a.mol', MOL_FLAT.replace(' O   0', ' R#  0'), 'mol:atom', 0],
  ['V3000 的 MOL', 'a.mol', 'x\n\n\n  0  0  0     0  0            999 V3000\nM  V30 BEGIN CTAB\nM  END\n', 'mol:v3000', 0],
  ['Gaussian 输入', 'a.gjf', `${G_ROUTE}0 1\n${rows()}\n\n`, 9, 0],
  ['Gaussian 输入，内坐标', 'a.gjf', `${G_ROUTE}0 1\nC\nC 1 1.52\nO 2 1.42 1 109.5\n\n`, 'file:zmatrix', 0],
  ['Gaussian 输入，坐标在 .chk 里', 'a.gjf', '%chk=a.chk\n# B3LYP/6-31G(d) Freq Geom=AllCheck\n\n', 'gjf:empty', 0],
  ['ORCA 输入', 'a.inp', `! B3LYP def2-SVP\n* xyz 0 1\n${rows()}\n*\n`, 9, 0],
  ['ORCA 输入，有一行缺一个数', 'a.inp', `! B3LYP\n* xyz 0 1\n${rows((s) => (s[0] === 'O' ? 'O 1.431100 0.322900' : s))}\n*\n`, 'orca:line', 0],
  ['ORCA 输入，坐标段没有结尾', 'a.inp', `! B3LYP\n* xyz 0 1\n${rows()}\n`, 'orca:end', 0],
  ['ORCA 输入，坐标在别的文件里', 'a.inp', '! B3LYP\n* xyzfile 0 1 start.xyz\n', 'orca:file', 0],
  ['ORCA 输入，内坐标', 'a.inp', '! HF\n* int 0 1\nC 0 0 0 0 0 0\nO 1 0 0 1.2 0 0\n*\n', 'file:zmatrix', 0],
  ['POSCAR 少一行坐标', 'POSCAR', WB.write('poscar', [WB.crystal('nacl')], { frame: 0 }).trimEnd().split('\n').slice(0, -1).join('\n'), 'poscar:count', 0],
];
const HAN = /[㐀-鿿]/;

test('真实世界里的文件：每个读法要么读对，要么说出是什么、哪一行、怎么办', () => {
  for (const [what, name, text, want, box] of FILES) {
    let r = null, err = null;
    try { r = WB.parseAny(text, name); } catch (e) { err = e; }
    if (typeof want === 'number') {
      assert.ok(!err, `${what}：${err?.message}`);
      const { atoms } = r.frames[0];
      assert.equal(atoms.length, want, what);
      assert.ok(r.frames.every((f) => f.atoms.every((a) => Object.hasOwn(WB.ZOF, a.el) && [a.x, a.y, a.z].every(Number.isFinite))), `${what}：有的原子不完整`);
      if (want === 9) { assert.equal(atoms.map((a) => a.el).join(''), 'CCOHHHHHH', what); close(atoms[2].x, 1.4311, 1e-9, what); close(atoms[8].z, 0.0848, 1e-9, what); }
    } else {
      assert.equal(err?.message, want, what);
      const [zh, en] = WB.explain(err);
      assert.ok(HAN.test(zh) && !HAN.test(en) && !/undefined|NaN/.test(zh + en) && !zh.includes(want) && !en.includes(want), `${what}：${zh} / ${en}`);
      if (err.line && /:(?:line|count|cut|charge|end)$/.test(want)) assert.ok(zh.includes(`第 ${err.line} 行`) && en.includes(`ine ${err.line}`), `${what}：没说是哪一行：${zh}`);
    }
    // 代码台的坐标框：自己读得出的个数；读不出时至少一句错，而且没有一个原子缺坐标
    const c = Code.parseXYZ(text);
    assert.equal(c.errors.length ? 0 : c.atoms.length, box, `${what}（坐标框）：${c.errors[0] ?? ''}`);
    assert.ok(c.atoms.every((a) => [a.x, a.y, a.z].every(Number.isFinite)), `${what}（坐标框）：有的原子不完整`);
    // 坐标框再用 recognise 认：和工作台同一个答案
    const s = Code.recognise(text, WB);
    if (want === 'file:smiles') assert.deepEqual([s.kind, s.smiles, s.count], ['smiles', text.split(/\s/)[0], text.trim().split('\n').length], what);
    else if (typeof want === 'number') assert.deepEqual([s.kind, s.atoms.length], ['file', want], `${what}（recognise）`);
    else assert.ok(s.kind === 'why' && s.why.every((x) => x.length > 8), `${what}（recognise）：${JSON.stringify(s)}`);
  }
  // 行号数的是原文的行；两个数是写着的和实际的
  const of = (what) => { const f = FILES.find((x) => x[0] === what); try { WB.parseAny(f[2], f[1]); } catch (e) { return e; } return null; };
  assert.deepEqual([of('有一行只有两个数').line, of('有一行只有两个数').text], [5, 'O 1.431100 0.322900']);
  assert.deepEqual([of('写着 12 个、只有 9 个').want, of('写着 12 个、只有 9 个').got, of('写着 8 个、其实 9 个').got], [12, 9, 9]);
  // 读出来的附带信息：帧数、电荷和多重度、晶胞、平面图、没写完的一帧
  const got = (what) => { const f = FILES.find((x) => x[0] === what); return WB.parseAny(f[2], f[1]); };
  assert.deepEqual([got('轨迹的最后一帧没写完').frames.length, got('轨迹的最后一帧没写完').notes], [2, ['cut-frame']]);
  assert.deepEqual([got('开头一行是电荷和多重度').charge, got('开头一行是电荷和多重度').mult, got('Gaussian 输入').mult, got('ORCA 输入').charge], [0, 1, 1, 0]);
  close(got('extxyz，带晶胞').frames[0].cell[2][2], 10, 0);
  assert.ok(got('平面的 MOL（ChemDraw）').notes.includes('flat'));
  assert.equal(WB.parseAny(MOL_FLAT.replace('2D', '3D'), 'a.mol').notes.length, 0, '标着 3D 的平面分子（苯、水）不是平面图');
  assert.equal(WB.parseAny([...xyz(rows())].join('\0'), 'a.xyz').frames[0].atoms.length, 9, 'PowerShell 存成 UTF-16 的文件');
  // 是不是 SMILES：.smi 看文件名（第一行可以是列名），别的看内容
  const why = (text, name) => { try { WB.parseAny(text, name); } catch (e) { return [e.message, e.smiles, e.name, e.count]; } return null; };
  assert.deepEqual(why('smiles name\nCCO ethanol\nCO methanol\n', 'a.smi'), ['file:smiles', 'CCO', 'ethanol', 2]);
  assert.equal(why('NO reaction\n', 'notes.txt')[0], 'file:unknown');
});

test('缺一个坐标的行：每种格式都不读成原子', () => {
  const water = [{ atoms: WATER2, cell: null, energy: null, comment: 'w' }], nacl = [WB.crystal('nacl')];
  for (const f of ['xyz', 'gjf', 'orca', 'pdb', 'mol', 'cif', 'poscar']) {
    const crystal = f === 'cif' || f === 'poscar', text = WB.write(f, crystal ? nacl : water, { frame: 0 }), lines = text.split('\n');
    assert.ok(WB.parseAny(text, `a.${WB.EXT[f]}`).frames[0].atoms.length > 2, f);
    const isRow = { xyz: /^O/, gjf: /^\s*O/, orca: /^\s*O/, pdb: /^(?:ATOM|HETATM)/, mol: /^\s+-?\d+\.\d+\s+-?\d+\.\d+\s+-?\d+\.\d+ [A-Z]/, cif: /^\s*Na\d*\s+Na/, poscar: /^\s*-?\d+\.\d+\s+-?\d+\.\d+\s+-?\d+\.\d+/ }[f];
    const at = lines.reduce((k, l, i) => (isRow.test(l) ? i : k), -1); // 最后一个这样的行
    assert.ok(at > 0, `${f}：没找到坐标行`);
    lines[at] = f === 'pdb' ? lines[at].slice(0, 46) + ' '.repeat(8) + lines[at].slice(54) : f === 'mol' ? ' '.repeat(10) + lines[at].slice(10) : lines[at].replace(/\s+\S+\s*$/, '');
    assert.throws(() => WB.parseAny(lines.join('\n'), `a.${WB.EXT[f]}`), (e) => !!WB.explain(e), `${f}：${lines[at]}`);
  }
});

test('wb-struct.js 抛出的每个代号都有一句话（中英两版），别的页面不会看到 “cif:atoms” 这样的代号', () => {
  const src = read('public/workbench/wb-struct.js'), thrown = src.slice(0, src.indexOf('const WHY = {')) + src.slice(src.indexOf('function explain('));
  const codes = new Set([...thrown.matchAll(/'((?:file|xyz|pdb|mol|cif|poscar|gjf|orca|cdxml|project|supercell|slab|superpose|idpp):[\w-]+)'/g)].map((m) => m[1]));
  for (const f of ['xyz', 'pdb', 'mol', 'cif', 'poscar', 'gjf', 'orca']) codes.add(`${f}:empty`);
  for (const c of ['preset:unknown', 'write:nope', 'stopped']) codes.add(c);
  assert.ok(codes.size > 50, `${codes.size} 个`);
  for (const c of codes) {
    const why = WB.explain(c);
    assert.ok(Array.isArray(why) && HAN.test(why[0]) && !HAN.test(why[1]) && why[1].length > 7, `${c}：${why}`);
  }
  assert.equal(WB.explain('molden:gto'), null, '别的模块的代号不归它管');
});

test('认格式：几万个空行的文件也马上有答案（行首的空白不跨行）', () => {
  for (const [head, want] of [['', 'xyz'], ['data_x\n_cell_length_a 5\n', 'cif'], ['#p b3lyp\n\nt\n\n0 1\n', 'gjf']]) {
    const t0 = performance.now();
    assert.equal(WB.detectFormat(`${'\n'.repeat(50000)}${head}x`, ''), want);
    assert.ok(performance.now() - t0 < 2000, `${Math.round(performance.now() - t0)} ms`); // 以前要十几秒，页面卡住
  }
  assert.equal(WB.detectFormat('  \t data_quartz\n', ''), 'cif', '行首有空格也认得');
});

test('工作台的外壳：别的代号也有话说，标签的英文短名，在线计算的上限和模型接口一样', () => {
  const src = read('public/workbench/workbench.js'), err = src.slice(src.indexOf('const ERR = {'), src.indexOf('function errText'));
  for (const f of ['wb-wfn.js', 'wb-calc.js', 'wb-worker.js']) {
    for (const [, c] of read(`public/workbench/${f}`).matchAll(/(?:new Error|fail)\('([a-z]+:[\w-]+)'/g)) assert.ok(err.includes(`'${c}'`) || WB.explain(c), `${f} 抛的 ${c} 没有一句话`);
  }
  const max = Number(/ONLINE_MAX = (\d+)/.exec(src)[1]);
  assert.equal(max, Number(/n < 1 \|\| n > (\d+)\) return \{ error: 'XYZ 的第一行/.exec(read('public/models/models.js'))[1]), '模型接口页的上限');
  assert.equal(max, Number(/MAX_HEAVY, MAX_ATOMS, MAX_QUEUE = \d+, (\d+)/.exec(read('tools/uma-server/server.py'))[1]), '计算服务的上限');
  assert.match(src, /const SHORT = \{ crystal: 'Crystals', wfn: 'Orbitals & NCI', spec: 'Spectra', project: 'Project' \}/);
  // 查看器还没好的时候，有结构就说“正在载入”，不说“还没有结构”
  assert.match(src, /tell\(current\(\) \? 'loading' : 'empty'\)/);
  // 触屏：点过之后手指才归查看器管，没点时页面照常滚动；样式里不能再写死 touch-action:none
  assert.match(src, /MW\.tapToUse\?\.\(stage, \{ frame: stage/);
  assert.match(read('public/shared-widgets.js'), /function tapToUse\(target, \{ frame[\s\S]*\btapToUse,/);
  assert.doesNotMatch(read('public/workbench/workbench.css'), /touch-action:none/);
});

test('工作台 #ensemble 锚点：初始载入和 hashchange 都切到 spec 标签并滚动聚焦', () => {
  const wb = read('public/workbench/workbench.js');
  const spec = read('public/workbench/wb-tab-spec.js');
  assert.match(spec, /id:\s*'spec'[\s\S]*h\('section',\s*\{\s*id:\s*'ensemble'/);
  assert.match(wb, /const hashTab = hash === 'ensemble' \? 'spec' : hash;/);
  assert.match(wb, /if \(hash === 'ensemble'\) focusEnsemble\(\);/);
  assert.match(wb, /if \(id === 'ensemble'\) \{ show\('spec', false\); focusEnsemble\(\); \}/);
  assert.match(wb, /function focusEnsemble\(\) \{[\s\S]*requestAnimationFrame\(\(\) => \{[\s\S]*document\.getElementById\('ensemble'\)[\s\S]*if \(!el\) return;[\s\S]*setAttribute\('tabindex', '-1'\)[\s\S]*scrollIntoView\(\)[\s\S]*focus\(\{ preventScroll: true \}\)/);
});
