// node --test tools/nwf-test.mjs
// 神经网络波函数（/neural-wavefunctions/）：十章的例题和正文里自己算的数（指数墙的格点数和行列式个数、误差棒和自相关、氢原子的局域能量和 Temple 下界、
// 氦原子的 Slater–Jastrow 和三项 Hylleraas 函数、二维阱里三个粒子的行列式、换参数之后的梯度和自然梯度、V-score、速率比、误差抵消）
// 都用这里自己写的积分和公式重算，不依赖演示的代码；再拿演示的模型核对同一批数。
// 生成的内容是最新的、十章中英齐全、章节链接和站内链接都通、引用的文献都在、每篇文献都被引用、演示都登记了也都放进了某一章。
// tools/nwf-models-test.mjs（演示的数学）在的话一起跑。顶栏和 SEO 接上以后，最后一项才算数（没接上时标成 todo）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { inputHash, outFile, stamp } from './nwf-build.mjs';

const pub = new URL('../public/', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, pub), 'utf8');
const DIR = 'neural-wavefunctions/', IDS = ['wall', 'vmc', 'local', 'cusp', 'nodes', 'nets', 'opt', 'spins', 'chem', 'limits'];
const DEMO_IDS = ['backflow', 'cost', 'cusp', 'dissoc', 'helium', 'landscape', 'nodes', 'rbm', 'train', 'walk', 'wall', 'zero'];
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b}`);
const rel = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${msg} ${a} vs ${b}`);
const content = (lang) => { const s = { window: {} }; vm.runInNewContext(read(`${DIR}nwf-${lang}.js`), s); return JSON.parse(JSON.stringify(s.window.MOLASTRIA_NWF)); };
const models = () => { const s = { window: {} }; vm.runInNewContext(read(DIR + 'nwf-models.js'), s); return s.window.MOLASTRIA_NWF_MODELS; };

// ── 这里自己用的数值工具 ─────────────────────────────────────────────
const binom = (n, k) => { let v = 1; for (let i = 1; i <= k; i++) v = (v * (n - k + i)) / i; return Math.round(v); };
// Gauss–Legendre 节点和权重，区间 [0, 1]
function legendre(n) {
  const x = [], w = [];
  for (let i = 0; i < n; i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5)), d = 1;
    for (let it = 0; it < 60; it++) { let p = 1, q = 0; for (let j = 1; j <= n; j++) [p, q] = [((2 * j - 1) * z * p - (j - 1) * q) / j, p]; d = (n * (z * p - q)) / (z * z - 1); const s = p / d; z -= s; if (Math.abs(s) < 1e-15) break; }
    x.push((1 + z) / 2); w.push(1 / ((1 - z * z) * d * d));
  }
  return { x, w };
}
// 氦原子的 S 态：s = r₁ + r₂、t = r₁ − r₂、u = r₁₂，体积元 u(s² − t²)，0 ≤ t ≤ u ≤ s。f 返回 [ψ, ψ_s, ψ_t, ψ_u]，用梯度平方算动能
const G = legendre(32);
function helium(f, k) {
  let N = 0, E = 0;
  const S = 26 / k; // 函数按 e^{−2ks} 衰减，在这里截断，误差可以忽略
  for (let i = 0; i < 32; i++) for (let p = 0; p < 3; p++) { // s 分三段，靠近零的一段密一些
    const [a, b] = [[0, 0.08], [0.08, 0.35], [0.35, 1]][p], s = S * (a + (b - a) * G.x[i]), ws = S * (b - a) * G.w[i];
    for (let j = 0; j < 32; j++) { const u = s * G.x[j], wu = s * G.w[j]; for (let l = 0; l < 32; l++) {
      const t = u * G.x[l], W = ws * wu * u * G.w[l], [v, vs, vt, vu] = f(s, t, u), q = s * s - t * t;
      N += W * u * q * v * v;
      E += W * (u * q * (vs * vs + vt * vt + vu * vu) + 2 * s * (u * u - t * t) * vs * vu + 2 * t * (s * s - u * u) * vt * vu + (q - 8 * s * u) * v * v);
    } }
  }
  return E / N;
}
const slaterJastrow = (a, b, c = 0.5) => helium((s, t, u) => { const d = 1 + b * u, v = Math.exp(-a * s + (c * u) / d); return [v, -a * v, 0, (c / (d * d)) * v]; }, a);
const HF = -2.861679995612, EXACT = -2.903724377034, KCAL = 627.5094740631;
const pct = (E) => (100 * (E - HF)) / (EXACT - HF);

test('第一章：每维 10 个点时 17 个电子的格点数超过地球上的原子，5 个点时是 24 个；FCI 的行列式个数；相关能的换算', () => {
  const atoms = (() => { const wt = { O: 30.8, Mg: 15.1, Al: 1.54, Si: 16.0, S: 0.6096, Ca: 1.67, Fe: 31.2, Ni: 1.77 }, A = { O: 15.999, Mg: 24.305, Al: 26.982, Si: 28.085, S: 32.06, Ca: 40.078, Fe: 55.845, Ni: 58.693 }; let n = 0; for (const k in wt) n += (wt[k] / 100) / A[k]; return n * 5972.2e24 * 6.02214076e23; })(); // Wang 等 2018 年表 1，总质量 5972.2 × 10²¹ kg
  rel(atoms, 1.4e50, 0.03, '地球上的原子数');
  const first = (g) => { let N = 1; while (3 * N * Math.log10(g) <= Math.log10(atoms)) N++; return N; };
  assert.equal(first(10), 17); assert.equal(first(5), 24);
  near(Math.log10(1.4e50), 50.15, 0.005); near(50.15 / Math.log10(5), 71.7, 0.06);
  rel(binom(24, 5) ** 2, 1.8e9, 0.01, '水 cc-pVDZ'); rel(binom(58, 5) ** 2, 2.1e13, 0.01, '水 cc-pVTZ'); assert.ok(Math.abs(Math.log10(binom(114, 21) ** 2) - 45.3) < 0.1, '苯 cc-pVDZ');
  near((HF - EXACT) * KCAL, 26.4, 0.05); near((100 * (HF - EXACT)) / -EXACT, 1.45, 0.01);
  near(0.0019872 * 298.15 * Math.log((2.083662e10 * 298.15 * 3600) / Math.LN2), 22.5, 0.05, '半衰期一小时的能垒');
  assert.ok(Math.log10(7e5) < 6 && Math.log10(7e5) > 5.8);
  // Kohn 的估计：p = 3、十亿个参数是 6 个电子；电脑快一千倍多买来一两个电子
  assert.equal(Math.floor(9 / (3 * Math.log10(3))), 6); for (const p of [3, 10]) { const d = 3 / (3 * Math.log10(p)); assert.ok(d >= 1 && d < 2.2, `p=${p} ${d}`); }
  near(7e5 * 4 / 1e6, 2.8, 1e-9, '单精度 MB');
});

test('第二章：误差棒和步数、Simpson 和随机抽样打平的维数、FermiNet 的计算次数', () => {
  const err = (s, Tc, M) => s * Math.sqrt(Tc / M);
  near(err(0.5, 20, 1e6), 2.24e-3, 1e-5); near(0.5 / 1e3, 5e-4, 1e-12); near(Math.sqrt(20), 4.5, 0.03);
  rel(20 * (0.5 / 1e-4) ** 2, 5e8, 1e-12); rel(20 * (0.05 / 1e-4) ** 2, 5e6, 1e-12); near(2.24e-3 * KCAL, 1.4, 0.01);
  near(4 / 8, 1 / 2, 0, 'd = 8 时 M^(−4/d) 和 M^(−1/2) 一样快'); rel(2 ** (30 / 4), 180, 0.01); rel(4096 * 10 * 2e5, 8e9, 0.03);
});

test('第三章：氢原子 e^{−αr} 的能量、方差、样本数和 Temple 下界，数值积分对照闭式', () => {
  for (const a of [0.8, 0.99, 1.2]) {
    let N = 0, E = 0, E2 = 0; const n = 200000, R = 40;
    for (let i = 0; i < n; i++) { const r = ((i + 0.5) * R) / n, w = r * r * Math.exp(-2 * a * r), e = -a * a / 2 + (a - 1) / r; N += w; E += w * e; E2 += w * e * e; }
    E /= N; E2 = E2 / N - E * E;
    near(E, a * a / 2 - a, 1e-7, `能量 α=${a}`); near(E2, a * a * (a - 1) ** 2, 1e-5, `方差 α=${a}`);
  }
  near(0.32 - 0.8, -0.48, 1e-12); near(0.02 * KCAL, 12.6, 0.06); assert.equal(Math.round((0.16 / 0.001) ** 2), 25600);
  near(0.99 ** 2 / 2 - 0.99, -0.49995, 1e-9); near(0.99 * 0.01, 0.0099, 1e-12); assert.equal(Math.round(9.9 ** 2), 98);
  const lower = -0.48 - 0.16 ** 2 / (-0.125 + 0.48); near(lower, -0.552, 5e-4); assert.ok(lower < -0.5 && -0.5 < -0.48);
  near(((0.999 - 1) ** 2 / 2) / (0.999 ** 2 * (0.999 - 1) ** 2), 0.5, 2e-3, '靠近答案时能量误差是方差的一半');
});

test('第四章：氦原子的两参数 Slater–Jastrow 拿回 68 %，α = 2 时只有 39 %，加第三个旋钮 95 %，三项 Hylleraas 函数 97 %', () => {
  near(helium((s) => { const v = Math.exp(-1.6875 * s); return [v, -1.6875 * v, 0, 0]; }, 1.6875), -((27 / 16) ** 2), 1e-7, '没有 Jastrow 时是 −(27/16)²');
  const best = slaterJastrow(1.8433, 0.3465); near(best, -2.8903, 5e-5); near(pct(best), 68, 0.1); near((best - EXACT) * KCAL, 8.4, 0.06);
  for (const [a, b] of [[1.80, 0.3465], [1.89, 0.3465], [1.8433, 0.30], [1.8433, 0.40]]) assert.ok(slaterJastrow(a, b) > best, `(${a}, ${b}) 不比最好的低`);
  const cusp = slaterJastrow(2, 0.1433); near(cusp, -2.8782, 5e-5); near(pct(cusp), 39, 0.4); assert.ok(slaterJastrow(2, 0.10) > cusp && slaterJastrow(2, 0.19) > cusp);
  // 第三个旋钮：再乘 1 + ct²
  const three = helium((s, t, u) => { const d = 1 + 0.5174 * u, g = Math.exp(-1.8016 * s + (0.5 * u) / d), h = 1 + 0.08763 * t * t; return [g * h, -1.8016 * g * h, 2 * 0.08763 * t * g, (0.5 / (d * d)) * g * h]; }, 1.8016);
  near(pct(three), 95.3, 0.1); near((three - EXACT) * KCAL, 1.2, 0.06);
  // 三项 Hylleraas 函数 e^{−ks}(1 + c₁u + c₂t²)：逐个参数试着走，步子越来越小
  const hyl = (k, c1, c2) => helium((s, t, u) => { const e = Math.exp(-k * s), g = 1 + c1 * u + c2 * t * t; return [e * g, -k * e * g, 2 * c2 * t * e, c1 * e]; }, k);
  let p = [1.816, 0.30, 0.13], step = [0.02, 0.03, 0.02], v = hyl(...p);
  for (let it = 0; it < 40 && Math.max(...step) > 1e-4; it++) { let moved = false; for (let i = 0; i < 3; i++) for (const d of [1, -1]) { const q = p.slice(); q[i] += d * step[i]; const w = hyl(...q); if (w < v) { p = q; v = w; moved = true; break; } } if (!moved) step = step.map((x) => x / 2); }
  near(v, -2.9024, 1e-4, 'Hylleraas'); near(pct(v), 97, 0.3); near((v - EXACT) * KCAL, 0.8, 0.06);
  near(((-2.8903 + 2.8617) / (-2.9037 + 2.8617)) * 100, 68, 0.2, '例题'); near((2.9037 - 2.8903) * 627.5, 8.4, 0.02);
  // 氦的精确能量：Schwartz 2006 和 Nakashima、Nakatsuji 2007 两篇论文摘要里印的数，直到小数点后第 40 位一样，第 41 位不同
  const schwartz = '2.90372437703411959831115924519440444669692530', ici = '2.90372437703411959831115924519440444669690537'; let same = 0; while (schwartz[2 + same] === ici[2 + same]) same++; assert.equal(same, 40); near(-Number(schwartz), EXACT, 1e-12);
});

test('第五章：三个粒子的行列式是有向面积的两倍，交换变号，共线为零；六个粒子在同一条二次曲线上时为零', () => {
  const det = (m) => (m.length === 1 ? m[0][0] : m[0].reduce((s, v, j) => s + (j % 2 ? -v : v) * det(m.slice(1).map((r) => r.filter((_, k) => k !== j))), 0));
  const three = (P) => det(P.map(([x, y]) => [1, x, y])), a = [0, 0], b = [1, 0], c = [0.5, 0.8];
  near(three([a, b, c]), 0.8, 1e-12); near(three([b, a, c]), -0.8, 1e-12); near(three([a, b, [0.5, -0.8]]), -0.8, 1e-12); near(three([a, b, [5, 0]]), 0, 1e-12);
  const six = (P) => det(P.map(([x, y]) => [1, x, y, x * x, x * y, y * y])), on = [0.3, 1.1, 2.0, 3.2, 4.4, 5.5].map((t) => [2 * Math.cos(t) + 0.3, 0.8 * Math.sin(t) - 0.2]);
  near(six(on), 0, 1e-10, '椭圆上的六个点'); assert.ok(Math.abs(six([...on.slice(0, 5), [0.1, 0.1]])) > 1e-3);
  assert.equal(10 * 9 * 8 * 7 * 6 * 5 * 4 * 3 * 2, 3628800);
});

test('第六、七章：等变的轨道让行列式变号；氢原子换一套参数，普通梯度的一步就变了，自然梯度几乎不变', () => {
  const see = (x, o) => x * (1 + 0.5 * Math.abs(x - o)), fair = (a, b) => see(b, a) - see(a, b), unfair = (a, b) => b - see(a, b);
  near(fair(1, 2), 1.5, 1e-12); near(fair(2, 1), -1.5, 1e-12); near(unfair(1, 2), 0.5, 1e-12); near(unfair(2, 1), -2, 1e-12);
  // E(α) = α²/2 − α，β = 1/α；S 是 ∂ln ψ 的方差：⟨r²⟩ − ⟨r⟩² = 3/(4α²)。⟨rⁿ⟩ 在这里用数值积分
  const mom = (n, a) => { let N = 0, V = 0; for (let i = 0; i < 40000; i++) { const r = (i + 0.5) * 1e-3, w = r * r * Math.exp(-2 * a * r); N += w; V += w * r ** n; } return V / N; };
  const a = 2, b = 0.5, Sa = mom(2, a) - mom(1, a) ** 2, Sb = Sa * (1 / (b * b)) ** 2, ga = a - 1, gb = -1 / b ** 3 + 1 / b ** 2;
  near(Sa, 0.1875, 1e-6); near(Sb, 3, 1e-5); near(ga, 1, 1e-12); near(gb, -4, 1e-12);
  near(a - 0.1 * ga, 1.9, 1e-12); near(1 / (b - 0.1 * gb), 1.11, 2e-3);
  const natural = (h) => [a - (h * ga) / 2 / Sa, 1 / (b - (h * gb) / 2 / Sb)];
  near(natural(0.1)[0], 1.733, 1e-3); near(natural(0.1)[1], 1.765, 1e-3); near(natural(0.01)[0], 1.9733, 1e-4); near(natural(0.01)[1], 1.9737, 1e-4);
  near((1e6 ** 2 * 4) / 1e12, 4, 1e-12, 'S 占的 TB 数');
});

test('第八到第十章：V-score 的例题、二环丁烷两条路的速率比、NiH 的误差抵消、花费的倍数', () => {
  const e = -0.438156, exact = -0.438704, V = 0.00139 / e ** 2; near(V, 0.0072, 5e-5); near((e - exact) / -exact, 0.00125, 2e-6); near((e - exact) / -exact / V, 0.17, 0.005); near(Math.exp(-1.8), 0.17, 0.006);
  near(Math.log10(2) * 100, 30.1, 0.01, '2¹⁰⁰ ≈ 10³⁰');
  const RT = 0.0019872 * 500; near(RT, 0.994, 1e-3); rel(Math.exp((40.4 - 21.8) / RT), 1.3e8, 0.05); rel(Math.exp((40.2 - 57.7) / RT), 2.2e-8, 0.05); near(Math.log10(Math.exp((18.6 + 17.5) / RT)), 16, 0.5);
  const ni = -169.37924 + 169.38830, nih = -169.98598 + 169.99985; near(ni * 1000, 9.1, 0.05); near(nih * 1000, 13.9, 0.05); near(ni * KCAL, 5.7, 0.05); near(nih * KCAL, 8.7, 0.05);
  near((nih - ni) * 2625.5, 12.6, 0.05); near(280.7 - 268.1, 12.6, 1e-9); near((nih - ni) * KCAL, 3.0, 0.05); near(12.6 / 0.65, 19, 0.5);
  near((-169.98598 + 169.99354) * 1000, 7.6, 0.05, 'NiH 外推到无穷多步还会降多少'); near(280.7 - 271.9, 8.8, 1e-9); near((-155.9263 + 155.9348) * 1000, 8.5, 0.01, '二环丁烷 2020 年两次计算之差');
  // 苯二聚体（Psiformer 论文表 2、表 3）：相距 10 Å 时减去靠在一起时，和两个单独的苯减去二聚体
  const mono = [-232.2205, -232.2400, -232.2393], near5 = [-464.3770, -464.4624, -464.4667], far = [-464.3724, -464.4674, -464.4660];
  [4.6, -5.0, 0.7].forEach((v, i) => near((far[i] - near5[i]) * 1000, v, 0.05, '10 Å')); [-64.0, -17.6, -11.9].forEach((v, i) => near((2 * mono[i] - near5[i]) * 1000, v, 0.05, '单体')); assert.deepEqual([64.0, 17.6, 11.9].map(Math.round), [64, 18, 12]); near((-464.3770 + 464.4646) * 1000, 90, 5, 'FermiNet 高出多少');
  near((5.51 - 4.1) / 5.51, 0.25, 0.01, '正电子和苯的结合能差四分之一'); near((-155.9263 + 155.9575) * 1000, 31, 0.3); near((-155.94836 + 155.9575) * 1000, 9, 0.2);
  near(2 ** 2.3, 5, 0.1); near(2 ** 5.3, 39, 0.5); rel(10 ** 5.3, 2e5, 0.01); rel(1768 * 68.6, 1.2e5, 0.02);
});

test('演示的模型和正文用的是同一批数', { skip: !fs.existsSync(new URL(DIR + 'nwf-models.js', pub)) && '还没有 nwf-models.js' }, () => {
  const M = models();
  rel(M.earthAtoms(), 1.4e50, 0.03); assert.equal(M.wallAt(10, Math.log10(M.earthAtoms())), 17); assert.equal(M.wallAt(5, Math.log10(M.earthAtoms())), 24);
  near(M.HE.HF, -2.86168, 1e-5); near(M.HE.exact, -2.903724, 1e-6);
  for (const a of [0.8, 0.99]) { near(M.hE(a), a * a / 2 - a, 1e-12); near(M.hVar(a), a * a * (a - 1) ** 2, 1e-12); }
  near(M.heMoments({ orb: 'slater', alpha: 1.8433, jas: true, b: 0.5, beta: 0.3465 }).E, slaterJastrow(1.8433, 0.3465), 2e-4, '氦：两套求积');
  // 第七章的地形：最陡和最平的曲率之比在原来的写法里约 13，β 的单位换成十分之一就过千，按波函数量总是两倍半；三种走法各要多少步
  const B = M.heBest(), hit = (m, k) => M.lsPath(m, 2.3, 0.9, 0.4 * M.lsLimits(B, k)[m], k, 400, B.E).hit; near(M.lsLimits(B, 1).cond, 13, 0.5); near(M.lsLimits(B, 10).cond, 1166, 5); for (const k of [0.3, 1, 3, 10]) near(M.lsLimits(B, k).condSR, 2.5, 0.05);
  near(hit('gd', 1), 80, 3); near(hit('mom', 1), 65, 3); for (const k of [0.32, 1, 3, 10]) assert.equal(hit('sr', k), 8); assert.equal(hit('gd', 10 ** 0.48), -1); assert.equal(hit('mom', 10), -1); assert.equal(hit('gd', 10 ** -0.5), 10);
});

test('生成的内容是最新的、十章中英齐全、链接和文献对得上、演示都放进了某一章', () => {
  const h = inputHash();
  for (const lang of ['zh', 'en']) assert.equal(stamp(outFile(lang)), h, `public/${DIR}nwf-${lang}.js 不是最新的：运行 node tools/nwf-build.mjs`);
  const zh = content('zh'), en = content('en');
  assert.deepEqual(zh.index.chapters.map((c) => c.id), IDS); assert.deepEqual(en.index.chapters.map((c) => c.id), IDS);
  assert.deepEqual(zh.index.groups.flatMap((g) => g.ids), IDS);
  const s = { window: {} }; vm.runInNewContext(read(DIR + 'nwf-models.js') + '\n' + read(DIR + 'nwf-demos.js'), s);
  const DEMOS = {}; s.window.MOLASTRIA_NWF_DEMOS(new Proxy({}, { get: (_, k) => (k === 'L' ? (a) => a : () => '') }), DEMOS);
  assert.deepEqual(Object.keys(DEMOS).sort(), DEMO_IDS);
  for (const [lang, C] of [['zh', zh], ['en', en]]) {
    const refs = new Set(C.refs.map((r) => r.id)), chapters = new Set(IDS), html = JSON.stringify([C.index, C.chapters]), shown = new Set();
    for (const id of IDS) {
      const ch = C.chapters[id]; assert.ok(ch.body.length >= 6, id); assert.ok(ch.points.length >= 4 && ch.math.length >= 2 && ch.example, id);
      for (const p of ch.points) assert.ok(C.index.levels[p.st], `${id}: ${p.st}`);
      for (const b of ch.body) if (b.demo) { assert.ok(DEMOS[b.demo], b.demo); shown.add(b.demo); }
    }
    for (const c of C.index.chapters) { assert.ok(C.index.levels[c.level], c.id); for (const d of c.demos) { assert.ok(DEMOS[d], d); shown.add(d); } }
    assert.deepEqual([...shown].sort(), DEMO_IDS, '每个演示都放进了某一章');
    for (const id of DEMO_IDS) assert.ok(C.index.demoKinds[DEMOS[id].kind], `${id}: ${DEMOS[id].kind}`);
    // 每个引用都指向一篇文献，每篇文献都被引用；章节链接都指向存在的章
    const cited = new Set([...html.matchAll(/#ref-([\w-]+)/g)].map((m) => m[1])); for (const id of cited) assert.ok(refs.has(id), `没有这篇文献 ${id}`); for (const id of refs) assert.ok(cited.has(id), `没有被引用 ${id}`);
    for (const m of html.matchAll(/href=\\"#c-([\w-]+)\\"/g)) assert.ok(chapters.has(m[1]), m[1]);
    for (const m of html.matchAll(/href=\\"\.\.\/([^"\\#]*)(#[^"\\]*)?\\"/g)) assert.ok(fs.existsSync(new URL(m[1].endsWith('/') || !m[1] ? `${m[1]}index.html` : m[1], pub)), m[1]);
    assert.ok(C.index.quiz.length >= 14); for (const q of C.index.quiz) { assert.ok(q.a >= 0 && q.a < q.opts.length); assert.ok(chapters.has(q.ch), q.q); }
    assert.ok(C.index.milestones.length >= 20); const years = C.index.milestones.map((m) => Number(m.year)); assert.deepEqual(years, years.slice().sort((a, b) => a - b), '时间线按年份排');
    const t = JSON.stringify(C), m = /\[@|\{\{ch:|\[\[[^"[]|\$[^$"]{1,40}\$|\\`|undefined|NaN|&amp;amp;/.exec(t);
    assert.ok(!m, m && `${lang} 没转换的标记：…${t.slice(Math.max(0, m.index - 50), m.index + 30)}…`);
  }
  assert.equal(zh.refs.length, en.refs.length); assert.doesNotMatch(JSON.stringify(en), /[㐀-鿿]/);
  // 两种语言的结构一样：每一章的段落、表格、要点、公式、例题的步数都对得上
  const shape = (C) => IDS.map((id) => { const c = C.chapters[id]; return [c.body.map((b) => Object.keys(b)[0] + (b.table ? `${b.table.rows.length}x${b.table.head.length}` : b.list ? b.list.length : b.steps ? b.steps.length : '')).join(), c.points.length, c.math.length, c.example.steps.length].join('|'); });
  assert.deepEqual(shape(zh), shape(en));
});

test('链到站内别的章节的锚点都存在', () => {
  const load = (...files) => { const s = { window: {} }; vm.runInNewContext(files.map(read).join('\n'), s); return Object.values(s.window).find((v) => v && typeof v === 'object'); };
  // 同一套阅读器的栏目：章的 id 在 index.chapters 里；其余三种各有各的写法
  const ids = {}, set = (dir, list) => { ids[dir] = new Set(list); };
  for (const [dir, f] of [['dft/', 'dft'], ['tensor/', 'tn'], ['nequip/', 'nequip'], ['md/', 'md'], ['reaction/', 'rx'], ['photochem/', 'pc'], ['group-theory/', 'gt'], ['chem-ml/', 'cml']]) set(dir, load(`${dir}${f}-zh.js`).index.chapters.map((c) => `#c-${c.id}`));
  set('quantum/physics/', load('quantum/physics/qp-data.js').chapters.map((c) => `#c-${c.id}`));
  set('quantum/algorithms/', load('quantum/algorithms/qa-data.js').algos.map((a) => `#a-${a.id}`));
  set('ai-math/', load('ai-math/aim-data.js', 'ai-math/aim-topics.js').topics.map((t) => `#t-${t.id}`));
  const cc = load('chemistry/computational/data.js'); set('chemistry/computational/', (cc.chapters || Object.values(cc).find((v) => v?.chapters).chapters).map((c) => `#c-${c.id}`));
  for (const lang of ['zh', 'en']) {
    const links = [...JSON.stringify(content(lang)).matchAll(/href=\\"\.\.\/([^"\\#]*)(#[^"\\]+)\\"/g)]; assert.ok(links.length >= 20, String(links.length));
    for (const [, dir, hash] of links) { assert.ok(ids[dir], `还不会核对 ${dir} 的锚点，加进上面的表`); assert.ok(ids[dir].has(hash), `${dir}${hash}`); }
  }
});

const linked = /neural-wavefunctions/.test(read('shared-nav.js'));
test('顶栏、SEO 和站点地图接上了', { todo: linked ? false : '还没有接进顶栏' }, () => {
  const has = (text, re, where) => assert.ok(re.test(text), `${where} 里没有 ${re}`);
  has(read('shared-nav.js'), /'neural-wavefunctions\/index\.html'/, 'shared-nav.js');
  const seo = fs.readFileSync(new URL('build-seo.ts', import.meta.url), 'utf8');
  has(seo, /injectHead\("neural-wavefunctions\/index\.html"/, 'build-seo.ts'); has(seo, /\["neural-wavefunctions\/", "0\.8", "monthly"\]/, 'build-seo.ts');
});

test('页面文件：栏目代号、脚本顺序、存档的键名', () => {
  const html = read(DIR + 'index.html'), js = read(DIR + 'nwf.js');
  assert.match(html, /data-section="nwf"/); assert.match(html, /nwf-models\.js[\s\S]*nwf-demos\.js[\s\S]*nwf\.js/); assert.match(html, /id="nwf"/);
  assert.match(js, /'molastria-nwf'/); assert.doesNotMatch(js + html, /photochem\b(?!\/pc\.js)|MOLASTRIA_PHOTOCHEM/);
});

if (fs.existsSync(new URL('nwf-models-test.mjs', import.meta.url))) await import('./nwf-models-test.mjs');
