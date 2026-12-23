// node --test tools/chiral-models-test.mjs
// 手性与不对称催化（/chirality/）的模型和演示（内容的检查在 tools/chiral-test.mjs）。每个模型都对照闭式解、逐个枚举，或者这里另写的积分器：
// 公平硬币的平均 |ee| 对照逐项枚举、抽样对照二项分布；ee 和能量差互为反函数、误差落进每一格的概率加起来是 1；
// Curtin–Hammett 对照 Radau IIA 刚性积分和两个极限；Kagan–Fiaud 对照直接积分（一级和会饱和的速率方程）；动态拆分对照闭式产率；
// ML₂ 对照质量作用定律、g = 1 是直线、K = 4 且 g = 0 是 2ee/(1 + ee²)；储库模型的物料平衡和直线条件；ML₃ 对照八种配体排列的枚举；
// 每轮翻倍的 tanh、产物当场参与时 e/(1 − e²) ∝ N；Frank 模型的 R − S = D₀eᵗ 和数值积分；共晶对照溶度积的互补条件；
// 研磨熟化的物料平衡、每只手守恒和指数增长率；算反手的概率对照正态分布；两个旋转强度之和是零、镜像变号、和原点无关；宇称一章对照精确的二项尾巴。
// 最后把十三个演示的每个预设、每个选项在两种语言下都画一遍（坐标不许出现 NaN，英文里不许有汉字），并核对引言里写出来的数字。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const pub = new URL('../public/chirality/', import.meta.url);
const read = (p) => fs.readFileSync(new URL(p, pub), 'utf8');
// 页面脚本只往 window 上挂东西，给它一个空的 window 就能在这里跑（不用 vm：那里面每次用到 Math 都要绕一圈，慢十倍）
const run = (file, window) => { new Function('window', read(file))(window); return window; };
const M = run('chi-models.js', {}).MOLASTRIA_CHI_MODELS;
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b}`);
const rel = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${msg} ${a} vs ${b}`);
const T0 = 298.15;

// ── 这里另写的积分器，不用 chi-models.js 里的 ode ───────────────────────
// 定步长 RK4
function rk4(f, y0, T, n) {
  let y = y0.slice(); const h = T / n, add = (a, b, s) => a.map((v, i) => v + s * b[i]);
  for (let k = 0; k < n; k++) { const a = f(y), b = f(add(y, a, h / 2)), c = f(add(y, b, h / 2)), d = f(add(y, c, h)); y = y.map((v, i) => v + (h / 6) * (a[i] + 2 * b[i] + 2 * c[i] + d[i])); }
  return y;
}
// 线性刚性方程 y′ = Ay：三级 Radau IIA（五阶，L 稳定），步长按几何级数放大
function radau(A, y0, T, n = 260) {
  const s6 = Math.sqrt(6), B = [[(88 - 7 * s6) / 360, (296 - 169 * s6) / 1800, (-2 + 3 * s6) / 225], [(296 + 169 * s6) / 1800, (88 + 7 * s6) / 360, (-2 - 3 * s6) / 225], [(16 - s6) / 36, (16 + s6) / 36, 1 / 9]], m = y0.length;
  const gauss = (Q, r) => { const N = r.length, W = Q.map((row, i) => [...row, r[i]]); for (let k = 0; k < N; k++) { let p = k; for (let i = k + 1; i < N; i++) if (Math.abs(W[i][k]) > Math.abs(W[p][k])) p = i; [W[k], W[p]] = [W[p], W[k]]; for (let i = 0; i < N; i++) if (i !== k) { const f = W[i][k] / W[k][k]; for (let j = k; j <= N; j++) W[i][j] -= f * W[k][j]; } } return W.map((row, i) => row[N] / row[i]); };
  let y = y0.slice(), t = 0; const t1 = T * 1e-14, q = (T / t1) ** (1 / (n - 1));
  for (let k = 0; k < n; k++) {
    const h = k === n - 1 ? T - t : t1 * q ** k - t, big = Array.from({ length: 3 * m }, () => new Array(3 * m).fill(0)), rhs = [];
    for (let i = 0; i < 3; i++) for (let a = 0; a < m; a++) { rhs.push(y[a]); for (let j = 0; j < 3; j++) for (let b = 0; b < m; b++) big[i * m + a][j * m + b] = (i === j && a === b ? 1 : 0) - h * B[i][j] * A[a][b]; }
    y = gauss(big, rhs).slice(2 * m); t += h;
  }
  return y;
}
const choose = (n, k) => { let r = 1n; for (let i = 1n; i <= BigInt(k); i++) r = (r * (BigInt(n) - i + 1n)) / i; return Number(r); };

test('数值工具：误差函数、正态分布、本征值、自适应积分', () => {
  for (const [x, v] of [[0.5, 0.5204998778130465], [1e-9, 1.1283791670955126e-9], [-1.3, -0.9340079449406524]]) rel(M.erf(x), v, 1e-14, `erf(${x})`);
  for (const [x, v] of [[3, 2.2090496998585441e-5], [5, 1.5374597944280349e-12], [10, 2.088487583762545e-45], [-1, 1.8427007929497148]]) rel(M.erfc(x), v, 1e-13, `erfc(${x})`);
  near(M.erf(2.5 - 1e-12), M.erf(2.5 + 1e-12), 1e-11, '两种算法在 2.5 接得上'); near(M.phi(1.959963984540054), 0.975, 1e-15); assert.equal(M.phi(Infinity), 1); assert.equal(M.phi(-Infinity), 0);
  const { values, vectors } = M.symEig([[2, 1, 0], [1, 3, -1], [0, -1, 1]]);
  near(values.reduce((a, b) => a + b, 0), 6, 1e-12, '迹'); near(values[0] * values[1] * values[2], 3, 1e-12, '行列式'); for (const v of vectors) near(v.reduce((s, x) => s + x * x, 0), 1, 1e-12);
  const Z = M.ode((_, [x, v]) => [v, -x], [1, 0], [0, 1, 10], 1e-10, 1e-14); near(Z[2][0], Math.cos(10), 1e-8); near(Z[1][1], -Math.sin(1), 1e-8);
});

test('第一章 toss：平均 |ee| 对照逐项枚举，大 N 是 √(2/πN)，抽样对照二项分布', () => {
  for (let N = 1; N <= 40; N++) { let s = 0; for (let k = 0; k <= N; k++) s += (choose(N, k) * Math.abs(2 * k - N)) / N; rel(M.meanAbsEe(N), s / 2 ** N, 1e-13, `N=${N}`); }
  near(M.central(63), choose(126, 63) / 2 ** 126, 1e-15); rel(M.central(64), choose(128, 64) / 2 ** 128, 1e-13, '闭式和渐近式接得上');
  rel(M.meanAbsEe(1e6), M.asymAbsEe(1e6), 3e-7); rel(M.asymAbsEe(M.C.NA) * M.C.NA, 6.19e11, 1e-3, '一摩尔平均多出 6.2 × 10¹¹ 个分子');
  for (const [N, lo, hi, p] of [[20, 8, 12, 0.5], [33, 0, 10, 0.31], [50, 26, 50, 0.52]]) { let s = 0; for (let k = lo; k <= hi; k++) s += choose(N, k) * p ** k * (1 - p) ** (N - k); rel(M.binomRange(N, lo, hi, p), s, 1e-11, `二项分布 N=${N}`); }
  for (const v of [0, 1, 0xffffffff, 0x80000001, 0x12345678]) assert.equal(M.pop32(v), v.toString(2).replace(/0/g, '').length);
  // 抽样：N = 20 的每个取值的次数做 χ²（21 个取值合并到 11 格），N = 101 的奇偶，N 很大时的方差
  const u = M.rng(1), n = 40000, cnt = new Array(21).fill(0); for (let i = 0; i < n; i++) cnt[(M.tossFlask(20, u) + 20) / 2]++;
  let chi = 0; for (let k = 5; k <= 15; k++) { const lo = k === 5 ? 0 : k, hi = k === 15 ? 20 : k, e = n * M.binomRange(20, lo, hi); let o = 0; for (let j = lo; j <= hi; j++) o += cnt[j]; chi += (o - e) ** 2 / e; } assert.ok(chi < 29.6, `χ² = ${chi}（自由度 10，99.9 % 分位 29.6）`);
  for (let i = 0; i < 50; i++) assert.equal(Math.abs(M.tossFlask(101, u)) % 2, 1, '奇数个分子不会打平');
  let v = 0; for (let i = 0; i < 20000; i++) { const x = M.tossFlask(1e6, u); assert.ok(x % 2 === 0); v += x * x; } rel(v / 20000, 1e6, 0.04, '大 N：方差是 N');
  assert.deepEqual([1, 2, 3].map((s) => M.tossFlask(1000, M.rng(s))), [1, 2, 3].map((s) => M.tossFlask(1000, M.rng(s))), '同一个种子同一个结果');
});

test('第二章 gap：tanh 关系和指数之比一致，误差落进每一格的概率加起来是 1', () => {
  for (const g of [-2, 0.3, 1.74, 4]) { const r = Math.exp(g / (M.C.R * T0)); near(M.eeOfGap(g, T0), (r - 1) / (r + 1), 1e-14); near(M.gapOfEe(M.eeOfGap(g, T0), T0), g, 1e-10); }
  rel(M.gapOfEe(0.9, T0), M.C.R * T0 * Math.log(19), 1e-12); near(M.gapOfEe(0.9, T0), 1.7445, 1e-4); near(M.gapOfEe(0.99, T0), 3.1362, 1e-4); near(M.gapOfEe(0.999, T0) - M.gapOfEe(0.99, T0), 1.37, 0.01, '99 % 和 99.9 % 差 1.4 kcal/mol');
  near(M.eeOfGap(1, 298), 0.69, 0.005, '说明：外消旋 ±1 kcal/mol 是 69 % ee'); near(M.eeOfGap(1.745, 298), 0.9, 5e-4, '引言：90 %'); near(M.eeOfGap(0.745, 298), 0.56, 0.005, '从 56 %'); near(M.eeOfGap(2.745, 298), 0.98, 0.005, '到 98 %');
  const e = M.lin(-1, 1, 41); let s = 0; for (let i = 0; i < 40; i++) s += M.eeProb(e[i], e[i + 1], 1.74, 1, T0); near(s, 1, 1e-14);
  const u = M.rng(3); let k = 0; const n = 200000; for (let i = 0; i < n; i++) { const x = M.eeOfGap(1.74 + M.randn(u), T0); if (x > 0.5 && x < 0.9) k++; } near(k / n, M.eeProb(0.5, 0.9, 1.74, 1, T0), 0.004, '对照抽样');
});

test('第二章 curtin：精确解对照 Radau IIA 刚性积分，两个极限，两构象的闭式', () => {
  const rate = (Q, hands) => { const n = hands.length, A = Array.from({ length: 2 * n }, () => new Array(2 * n).fill(0)); for (let i = 0; i < n; i++) { A[i][i] = -(Q.kp[i] + (n - 1) * Q.kx[i]); for (let j = 0; j < n; j++) if (j !== i) A[j][i] = Q.kx[i]; A[n + i][i] = Q.kp[i]; } return A; };
  for (const X of [8, 17, 18.7, 20, 24, 29]) for (const third of [false, true]) {
    const o = { G: [0, 1, 2.5].slice(0, third ? 3 : 2), TS: [20, 18.5, 17].slice(0, third ? 3 : 2), X, T: T0 }, Q = M.conformers(o), n = o.G.length, A = rate(Q, o.G);
    for (const t of [0.3 / Q.slow, 40 / Q.slow]) {
      const y = radau(A, [...Q.p, ...new Array(n).fill(0)], t), q = Q.at(t);
      for (let i = 0; i < n; i++) { near(q.conf[i], y[i], 2e-7, `构象 ${i}，X=${X}`); near(q.prod[i], y[n + i], 2e-7, `产物 ${i}，X=${X}`); }
      near([...q.conf, ...q.prod].reduce((a, b) => a + b, 0), 1, 1e-7, '物料平衡');
    }
    near(Q.yields.reduce((a, b) => a + b, 0), 1, 1e-14); const inf = Q.at(60 / Q.slow); for (let i = 0; i < n; i++) near(inf.prod[i], Q.yields[i], 1e-7, '线性方程组和时间过程的终点一致');
    if (!third) { const [kA, kB] = Q.kp, [kAB, kBA] = Q.kx, [pA, pB] = Q.p; rel(Q.yields[0] / Q.yields[1], (kA * (pA * kB + kBA)) / (kB * (pB * kA + kAB)), 1e-10, '说明里写的闭式'); }
  }
  const fast = M.conformers({ G: [0, 1], TS: [20, 18.5], X: 6, T: T0 }), slow = M.conformers({ G: [0, 1], TS: [20, 18.5], X: 32, T: T0 });
  rel(fast.yields[1] / fast.yields[0], Math.exp(1.5 / (M.C.R * T0)), 1e-6, 'Curtin–Hammett 极限'); rel(slow.yields[1] / slow.yields[0], Math.exp(-1 / (M.C.R * T0)), 1e-6, '冻住的极限');
  rel(fast.p[0], 1 / (1 + Math.exp(-1 / (M.C.R * T0))), 1e-12); assert.ok(M.eeOfHands(fast.yields, [1, -1]) < -0.8 && M.eeOfHands(slow.yields, [1, -1]) > 0.6, '同一对过渡态，手反了');
});

test('第三章 kr：Kagan–Fiaud 关系对照直接积分（一级和会饱和的速率方程）', () => {
  for (const s of [1.5, 10, 73, 500]) {
    for (const K of [1e9, 0.2]) { // 米氏常数很大是一级反应，很小是饱和
      const y = rk4(([R, S]) => { const d = 1 + (s * R + S) / K; return [(-s * R) / d, -S / d]; }, [0.5, 0.5], K > 1 ? Math.min(2.2 / Math.sqrt(s), 12 / s) : 6 / s ** 0.45, 40000), c = 1 - y[0] - y[1], ee = (y[1] - y[0]) / (y[0] + y[1]), ep = (y[1] - y[0]) / c;
      rel(M.sFromSub(c, ee), s, 1e-6, `s=${s} K=${K} 底物`); rel(M.sFromProd(c, ep), s, 1e-6, `s=${s} K=${K} 产物`);
      const q = M.krFromC(s, c); near(q.eeS, ee, 1e-7); near(q.eeP, ep, 1e-7); near(q.R + q.S + q.PR + q.PS, 1, 1e-12); near(q.eeS / (q.eeS + q.eeP), c, 1e-9, 'c = ee_S/(ee_S + ee_P)');
    }
    const left = M.krLeft(s, 0.99), q = M.krFromC(s, 1 - left); near(q.eeS, 0.99, 1e-9, '剩下的量的闭式'); assert.ok(left < 0.5);
  }
  near(M.krLeft(10, 0.99), 0.279, 5e-4); near(M.krLeft(50, 0.99), 0.451, 5e-4); near(M.krFromC(10, 0.72).eeS, 0.99, 5e-4, '引言里的例子'); near(M.krAt(10, 1e-9).eeP, 9 / 11, 1e-6, '开头的产物 ee 是 (s − 1)/(s + 1)');
  { const e = M.krFromC(50, 0.5).eeS, f = M.krFromC(200, 0.5).eeS; near(M.sFromSub(0.49, e), 75.6, 0.1, '说明里的 76'); near(M.sFromSub(0.51, e), 37.3, 0.1, '和 37'); near(M.sFromSub(0.51, f), 99.2, 0.1); assert.ok(!(M.sFromSub(0.49, f) > 0), 's = 200、转化率量小了：没有解'); }
  const I = M.krIntegrate(10, [0, 0.1, 0.5, 2]); for (const [t, y] of [[0.5, I[2]], [2, I[3]]]) { near(y[0], 0.5 * Math.exp(-10 * t), 1e-7); near(y[1], 0.5 * Math.exp(-t), 1e-7); }
});

test('第三章 dkr：时间过程对照 RK4，反应到底的产率和 ee 有闭式，消旋要多快', () => {
  for (const s of [3, 50, 400]) for (const k of [0, 0.003, 0.37, 1, 30]) {
    const f = ([R, S]) => [-R - k * R + k * S, -S / s - k * S + k * R, R, S / s], t = 3, y = rk4(f, [0.5, 0.5, 0, 0], t, 6000), q = M.dkrAt(s, k, t);
    near(q.R, y[0], 1e-9); near(q.S, y[1], 1e-9); near(q.PR, y[2], 1e-9); near(q.PS, y[3], 1e-9); near(q.R + q.S + q.PR + q.PS, 1, 1e-12);
    const inf = M.dkrAt(s, k, 1e7); near(inf.PR, M.dkrYield(s, k), 1e-9, '产率'); near(inf.PR - inf.PS, M.dkrEe(s, k), 1e-9, 'ee');
  }
  near(M.dkrYield(50, 0), 0.5, 1e-15); near(M.dkrYield(50, 1e12), 50 / 51, 1e-9); near(M.dkrYield(50, 1), 0.971, 5e-4, '引言：97 %');
  // ee 达到上限的 95 %：κ(s + 1) = 19，也就是比慢的那只手快一二十倍，和 s 几乎无关
  for (const s of [20, 50, 400]) { const k = 19 / (s + 1); near(M.dkrEe(s, k) / ((s - 1) / (s + 1)), 0.95, 1e-12); assert.ok(k * s > 15 && k * s < 20); }
});

test('第四章 nle · ML₂：质量作用定律、直线、tanh 翻倍、极限和速率的代价', () => {
  for (const K of [0.04, 4, 250, 1e6]) for (const e of [0, 0.1, 0.5, 0.93, 1]) {
    const q = M.ml2(e, K, 0.3), [x, y, z] = [q.RR, q.SS, q.RS];
    near(x + y + z, 1, 1e-12); near(x - y, e, 1e-12, '配体的 ee'); near(z * z, K * x * y, 1e-10 * Math.max(1, K), 'K 的定义'); near(q.beta, z / (x + y), 1e-9);
    near(q.ee, (x - y) / (x + y + 0.3 * z), 1e-12); near(q.rate, x + y + 0.3 * z, 1e-12, '速率');
    near(M.ml2(e, K, 1).ee, e, 1e-12, 'g = 1 总是直线'); near(M.ml2(e, K, 1).rate, 1, 1e-12); near(M.ml2(-e, K, 0.3).ee, -q.ee, 1e-14, '镜像');
  }
  for (const e of [0.05, 0.5, 0.9]) { near(M.ml2(e, 4, 0).ee, (2 * e) / (1 + e * e), 1e-14); near(M.ml2(e, 4, 0).rate, (1 + e * e) / 2, 1e-14); near(M.ml2(e, 1e14, 0).ee, 1, 1e-6, 'K → ∞：任何 ee 都给 ee_max'); near(M.ml2(e, 1e14, 0).rate, e, 1e-6, '代价：速率只剩 ee 那么多'); }
  near(M.ml2(0.5, 4, 0).ee, 0.8, 1e-14); near(M.ml2(0.5, 4, 0).rate, 0.625, 1e-14, '引言里的 80 % 和 62.5 %'); assert.ok(M.ml2(0.5, 4, 5).ee < 0.5, 'g > 1 是负的非线性效应');
});

test('第四章 nle · 储库和 ML₃：物料平衡、什么时候是直线、和 ML₂ 几乎一样的 ee 曲线、超过 ee_max 的条件', () => {
  for (const a of [0.01, 1, 1e3, 1e6]) for (const h of [1e-3, 1, 100, 1e5]) for (const e of [-0.4, 0, 0.15, 0.8, 1]) {
    const q = M.reservoir(e, a, h); near(q.r + q.s + q.RR + q.SS + q.RS, 1, 1e-9, '配体守恒'); near(q.r + q.RR + q.RS / 2, (1 + e) / 2, 1e-9, 'R 守恒'); near(q.RR, 2 * a * q.r * q.r, 1e-12 + 1e-12 * q.RR); near(q.RS, 4 * a * h * q.r * q.s, 1e-9 * (1 + q.RS));
    if (h === 1) near(q.ee, e, 1e-7, '混合二聚体只有统计值时是直线'); if (h > 1 && e > 0 && e < 1) assert.ok(q.ee > e); if (h < 1 && e > 0 && e < 1) assert.ok(q.ee < e);
  }
  near(M.reservoir(0.3, 1e-9, 1e3).ee, 0.3, 1e-5, '不二聚就是直线'); near(M.reservoir(1, 1e3, 50).rate, 1, 1e-12);
  // 演示里“曲线几乎一样、速率差得远”的一对
  for (const e of [0.05, 0.15, 0.3, 0.6]) { const p = M.ml2(e, 1e5, 0), q = M.reservoir(e, 1e3, 1e4); assert.ok(Math.abs(p.ee - q.ee) < 0.006, 'ee 几乎一样'); assert.ok(q.rate > 1.25 * p.rate, '速率不同'); }
  // ML₃：把三个配体的八种排列逐个加起来
  for (const e of [0.2, 0.7, 1]) for (const [g, em] of [[10, 0.95], [0.2, -0.5]]) {
    let v = 0, d = 0; for (let b = 0; b < 8; b++) { const r = [b & 1, (b >> 1) & 1, (b >> 2) & 1].reduce((x, y) => x + y, 0), w = ((1 + e) / 2) ** r * ((1 - e) / 2) ** (3 - r), k = r === 0 || r === 3 ? 1 : g, x = r === 3 ? 0.6 : r === 2 ? em : r === 1 ? -em : -0.6; v += w * k; d += w * k * x; }
    const q = M.ml3(e, g, 0.6, em); near(q.ee, d / v, 1e-14); near(q.rate, v, 1e-14); near(q.RRR + q.RRS + q.RSS + q.SSS, 1, 1e-14);
  }
  near(M.ml3(0.37, 1, 0.9, 0.3).ee, 0.9 * 0.37, 1e-14, 'g = 1、ee_混 = ee_max/3 时是直线');
  for (const e of M.lin(0, 1, 21)) for (const g of [0, 1, 20]) assert.ok(M.ml3(e, g, 0.6, 0.5).ee <= 0.6 + 1e-12, '混合物种不比纯的更有选择性，就超不过 ee_max'); assert.ok(M.ml3(0.8, 10, 0.6, 0.95).ee > 0.6, '超正效应');
});

test('第五章 soai：每轮翻倍的 tanh、产物当场参与的守恒量、和文献系列的比较', () => {
  let e = 0.05; for (let n = 1; n <= 7; n++) { e = M.roundOnce(e, 4, 0, 1); near(e, Math.tanh(2 ** n * Math.atanh(0.05)), 1e-13, `第 ${n} 轮`); if (n <= 5) near(100 * e, [10, 20, 38, 66, 92][n - 1], 0.6, '引言里的 10、20、38、66、92'); }
  for (const F of [2, 6, 101]) for (const e0 of [5e-7, 0.05, 0.6]) { const x = M.roundLive(e0, 4, 0, 1, F); rel(x / (1 - x * x), (F * e0) / (1 - e0 * e0), 2e-7, `e/(1 − e²) ∝ N，F=${F}`); near(M.roundLive(-e0, 4, 0, 1, F), -x, 1e-15); }
  // 一般的 K 对照直接积分两种醇盐的量：每生成一份，R 多的那一侧拿 (1 + ee)/2
  for (const [K, m, F] of [[19.4, 0.9, 6], [602, 1, 6], [40, 0.95, 51]]) { const y = rk4(([R, S]) => { const N = R + S, f = m * M.ml2((R - S) / N, K, 0).ee; return [(N * (1 + f)) / 2, (N * (1 - f)) / 2]; }, [0.505, 0.495], Math.log(F), 6000); near(M.roundLive(0.01, K, 0, m, F), (y[0] - y[1]) / (y[0] + y[1]), 1e-6, `K=${K}`); }
  for (const [K, g, m, F] of [[4, 0, 1, 6], [602, 0, 1, 6], [30, 0.4, 0.9, 101]]) { rel(M.roundLive(1e-15, K, g, m, F) / 1e-15, M.smallGain(K, g, m, F), 1e-5, '小 ee：放大 F^(A − 1) 倍'); rel(M.roundOnce(1e-9, K, g, m) / 1e-9, M.smallGain(K, g, m), 1e-6, '小 ee：放大 A 倍'); }
  assert.deepEqual(Array.from(M.SOAI.h), [5, 55, 87, 88, 90, 90]); assert.deepEqual(Array.from(M.SOAI.alkyne), [0.00005, 57, 99, 99.5]);
  const series = (f, x, n) => { const o = []; for (let i = 0; i < n; i++) o.push((x = f(x))); return o; };
  near(M.roundOnce(0.05, 804, 0, 0.9), 0.55, 0.002, 'K = 800 才凑上第一步'); series((x) => M.roundLive(x, 19.4, 0, 0.9, 6), 0.05, 5).forEach((x, i) => near(100 * x, M.SOAI.h[i + 1], 4, `K = 19 描出整个系列，第 ${i + 1} 轮`));
  near(M.roundLive(5e-7, 602, 0, 1, 6), 0.57, 0.003, '从 0.00005 % 出发'); series((x) => M.roundOnce(x, 100, 1, 0.9), 1, 3).forEach((x, i) => near(x, 0.9 ** (i + 1), 1e-12, '没有非线性效应：90、81、73 %'));
});

test('第五章 frank：精确解对照 RK4，R − S 按 eᵗ 长，没有互相抑制时比例不动，抛硬币的分布', () => {
  for (const q of [0, 0.4, 1]) for (const [r0, s0] of [[5.01e-4, 5e-4], [2e-3, 3e-3], [0.7, 0.2]]) for (const t of [1, 6, 11]) {
    const y = rk4(([r, s]) => [r - q * r * s, s - q * r * s], [r0, s0], t, 12000), z = M.frank(r0, s0, q, t);
    rel(z.r, y[0], 1e-6, `r q=${q} t=${t}`); near(z.s, y[1], 1e-6 * Math.max(1, y[1]), 's'); rel(z.r - z.s, (r0 - s0) * Math.exp(t), 1e-9, 'R − S'); near(z.ee, (z.r - z.s) / (z.r + z.s), 1e-9);
    if (q === 0) near(z.ee, (r0 - s0) / (r0 + s0), 1e-12, '比例冻在起点'); const w = M.frank(s0, r0, q, t); near(w.r, z.s, 1e-12 * (1 + z.s)); near(w.ee, -z.ee, 1e-12);
  }
  const tie = M.frank(1e-3, 1e-3, 1, 30); near(tie.r, 1, 1e-9, '正好相等时停在鞍点'); near(tie.ee, 0, 0);
  const eps = 1e-3; for (const e0 of [3e-3, -0.02]) { const z = M.frank((eps * (1 + e0)) / 2, (eps * (1 - e0)) / 2, 1, 12); near(M.frankEe(e0, eps, 1, 12), z.ee, 1e-10); rel(M.frankInv(z.ee, eps, 1, 12), e0, 1e-8, '反解起点'); }
  const N = 1e5, u = M.rng(9), n = 20000, x0 = M.frankInv(0.5, eps, 1, 13); let k = 0, R = 0; for (let i = 0; i < n; i++) { const e = M.tossFlask(N, u) / N; if (e > 0) R++; if (Math.abs(M.frankEe(e, eps, 1, 13)) > 0.5) k++; }
  near(k / n, 2 * M.phi(-x0 * Math.sqrt(N)), 0.012, '|ee| > 50 % 的瓶子的份额由硬币的分布推出'); near(R / n, 0.5, 0.012);
});

test('第六章 eutectic：溶度积的互补条件、物料平衡、平台就是共晶', () => {
  for (const al of [0.1, 0.9, 1.155, 1.95, 2, 2.4]) for (const T of [0.1, 0.5, 1.5, 4]) for (const e of M.lin(-1, 1, 41)) {
    const s0 = 0.4, K = M.kspOf(s0, al), Rt = (T * (1 + e)) / 2, St = (T * (1 - e)) / 2, q = M.dissolve(Rt, St, s0, al), tag = `α=${al} T=${T} e=${e}`;
    near(q.r + q.solR + q.solRS, Rt, 1e-12, `R 守恒 ${tag}`); near(q.s + q.solS + q.solRS, St, 1e-12, `S 守恒 ${tag}`); for (const v of [q.r, q.s, q.solR, q.solS, q.solRS]) assert.ok(v >= -1e-12, tag);
    // 平衡的充要条件：不过饱和；哪种晶体在，溶液对它就正好饱和
    assert.ok(q.r <= s0 + 1e-12 && q.s <= s0 + 1e-12, tag); if (al < 2) assert.ok(q.r * q.s <= K * (1 + 1e-9), tag);
    if (q.solR > 1e-10) near(q.r, s0, 1e-12, tag); if (q.solS > 1e-10) near(q.s, s0, 1e-12, tag); if (q.solRS > 1e-10) near(q.r * q.s, K, 1e-10, tag);
    if (q.field === 'R+RS') near(q.ee, M.eutecticEe(al), 1e-10, `三相时溶液钉在共晶 ${tag}`); if (q.field === 'R+S') near(q.ee, 0, 1e-12, `聚集体的溶液是外消旋的 ${tag}`);
    const m = M.dissolve(St, Rt, s0, al); near(m.ee, -q.ee, 1e-12, '镜像');
  }
  near(M.eutecticEe(2 / Math.sqrt(3)), 0.5, 1e-15, 'α = 1.155 是 50 %'); near(M.eutecticEe(2), 0, 0); near(M.eutecticEe(0.142), 0.99, 1e-3); near(M.eutecticEe(1.88), 0.06, 2e-3);
  for (const e of [0.2, 0.8]) assert.equal(M.dissolve(1.5 * (1 + e) / 2, 1.5 * (1 - e) / 2, 0.4, 1.155).field, 'R+RS', '引言：放进去 20 % 还是 80 % 都在平台上');
});

test('第六章 viedma：总量守恒、不消旋时每只手守恒、三样缺一不可、指数增长率对照模拟、时间刻度', () => {
  const P = { lam: 3, kap: 60, mu: 12, gam: 60, rho: 50 }, ee = (z) => (z[0] - z[3]) / (z[0] + z[3]), ts = M.lin(0, 30, 121);
  const Z = M.viedma(P, 0.05, ts); for (const z of Z) { near(z.reduce((a, b) => a + b, 0), 1, 1e-9, '总量'); assert.ok(z.every((v) => v > -1e-7)); }
  const y = rk4((z) => M.viedmaRhs(P)(0, z), [0.525, 0, 0, 0.475, 0, 0], 5, 50000); y.forEach((v, i) => near(Z[20][i], v, 1e-5, `t = 5 h 的变量 ${i}`));
  const t99 = ts[Z.findIndex((z) => ee(z) > 0.99)]; assert.ok(t99 > 7 && t99 < 9, `5 % 起步约 8 小时到 99 %（${t99}）`); assert.ok(ee(M.viedma(P, 1e-3, [0, 24])[1]) > 0.999, '千分之一起步，24 小时后也只剩一只手');
  const no = M.viedma({ ...P, rho: 0 }, 0.05, ts); for (const z of no) { near(z[0] + z[1] + z[2], 0.525, 1e-8, '不消旋：R 的总量不变'); near(z[3] + z[4] + z[5], 0.475, 1e-8); } assert.ok(Math.abs(ee(no[120])) < 0.08);
  near(ee(M.viedma({ ...P, lam: 0 }, 0.05, [0, 100])[1]), 0.05, 1e-12, '不磨：什么都不发生'); assert.ok(Math.abs(ee(M.viedma({ ...P, kap: 0 }, 0.05, [0, 100])[1])) < 0.06, '碎片不认手：不放大');
  for (const k of ['lam', 'kap', 'rho']) assert.equal(M.viedmaGrowth({ ...P, [k]: 0 }).sigma, 0, `${k} = 0 时没有增长的模式`);
  for (const p of [P, { ...P, rho: 5 }, { ...P, lam: 1, kap: 100 }]) {
    const g = M.viedmaGrowth(p), W = M.viedma(p, 1e-5, [0, 4, 6]); rel(Math.log(ee(W[2]) / ee(W[1])) / 2, g.sigma, 2e-3, '增长率对照模拟的斜率'); near(g.X + g.U + g.A, 0.5, 1e-12);
    const d = M.viedmaRhs(p)(0, [g.X, g.U, g.A, g.X, g.U, g.A]); for (const v of d) near(v, 0, 1e-10, '确实是稳态');
  }
});

test('第七章 ensemble：一对过渡态退回 tanh，共有的误差抵消，算反手的概率对照正态分布，漏掉的构象翻转预测', () => {
  near(M.eeOfSets([0], [1.5], T0), M.eeOfGap(1.5, T0), 1e-14); near(M.eeOfSets([0.7, 1.9], [2.1, 3], T0), M.eeOfSets([5.7, 6.9], [7.1, 8], T0), 1e-13, '整体平移不改变 ee');
  for (const rho of [0, 0.5, 0.9]) { const S = M.eeSamples([0], [1.2], T0, 1, rho, 60000, 5); let k = 0; for (const v of S) if (v < 0) k++; near(k / S.length, M.phi(-1.2 / Math.sqrt(2 * (1 - rho))), 0.006, `ρ=${rho}`); }
  const all = M.eeSamples([0, 1], [2], T0, 2, 1, 200, 1); for (const v of all) near(v, M.eeOfSets([0, 1], [2], T0), 1e-12, '误差全部共有时没有影响');
  const R = [0, 0.8, 1.5, 2.3].map((v) => 0.7 * v), S = [0, 0.6, 1.3, 1.9].map((v) => 1.5 + 0.7 * v); near(M.eeOfSets(R, S, 298), 0.837, 1e-3, '引言：84 % R'); near(M.eeOfSets(R, [...S, -0.6], 298), -0.282, 1e-3, '补上之后：28 % S');
});

test('第九章 couplet：两个旋转强度之和是零、镜像变号、和原点无关、闭式、顺时针为正和它失灵的地方', () => {
  for (const th of [-150, -60, 10, 45, 100, 170]) for (const al of [90, 65]) {
    const o = { mu: 7, R: 10, theta: th, alpha: al, nu0: 41000 }, X = M.couplet(o), Y = M.couplet({ ...o, shift: [13, -7, 40] }), Z = M.couplet({ ...o, theta: -th }), V = X.V, t = (th * Math.PI) / 180, a = (al * Math.PI) / 180;
    rel(V, (M.C.D2A3 * 49 * (Math.sin(a) ** 2 * Math.cos(t) + 2 * Math.cos(a) ** 2)) / 1000, 1e-12, '点偶极耦合'); near(X.E[0], 41000 - Math.abs(V), 1e-8); near(X.E[1], 41000 + Math.abs(V), 1e-8);
    near(X.Rot[0] + X.Rot[1], 0, 1e-8, '旋转强度之和'); near(X.D[0] + X.D[1], 98, 1e-9, '偶极强度之和是 2μ²'); near(Y.Rot[0], X.Rot[0], 1e-6, '和原点无关'); near(Z.Rot[0], -X.Rot[0], 1e-8, '镜像变号'); near(Z.D[0], X.D[0], 1e-9, '紫外不变');
    // 闭式：能量为 ν₀ − V 的那个态是 +½πν₀ R·(μ₁ × μ₂)
    const RxM = 10 * 49 * Math.sin(a) ** 2 * Math.sin(t), low = 0.5 * Math.PI * 41000 * RxM * 1e-4; near(V > 0 ? X.Rot[0] : X.Rot[1], low, 1e-7, 'Harada–Nakanishi 的闭式');
  }
  // 单位换算：∫ Δε/ν̃ dν̃ 乘 22.96 × 10⁻⁴⁰ 正好还原旋转强度；常数对照手册值
  near(M.CDK, 22.96, 0.01); const X = M.couplet({ mu: 7, R: 10, theta: 60, nu0: 41000 }), xs = M.lin(25000, 57000, 8001); let I = 0; for (let i = 1; i < xs.length; i++) I += ((M.cdAt(xs[i], X, 3000)[0] / xs[i] + M.cdAt(xs[i - 1], X, 3000)[0] / xs[i - 1]) / 2) * 4; rel(I * M.CDK, X.Rot[0], 1e-6);
  let D = 0; for (let i = 1; i < xs.length; i++) D += (M.uvAt(xs[i], X, 3000).reduce((a, b) => a + b, 0) / xs[i]) * 4; rel(D * 4 * M.CDK, 98e4, 1e-4, '9.18 × 10⁻³⁹ ∫ ε/ν̃ dν̃ = D');
  assert.ok(M.couplet({ mu: 7, R: 10, theta: 60, nu0: 41000 }).Rot[0] > 0, '0–90° 顺时针：长波一侧为正'); assert.ok(M.couplet({ mu: 7, R: 10, theta: 120, nu0: 41000 }).Rot[0] < 0, '过了 90° 变号'); near(M.couplet({ mu: 7, R: 10, theta: 90, nu0: 41000 }).V, 0, 1e-9);
  // 偶极倾斜时翻号的角度挪到 cos θ = −2cot²α
  const al = 70, flip = (Math.acos(-2 / Math.tan((al * Math.PI) / 180) ** 2) * 180) / Math.PI; assert.ok(flip > 100 && M.couplet({ mu: 7, R: 10, theta: flip - 0.5, alpha: al, nu0: 41000 }).Rot[0] > 0 && M.couplet({ mu: 7, R: 10, theta: flip + 0.5, alpha: al, nu0: 41000 }).Rot[0] < 0);
});

test('第十章 parity：偏差的线性近似、正态近似对照精确二项尾巴、重复次数、引言里的数字', () => {
  const b = M.biasOf(1e-14, 298), NA = M.C.NA; rel(b, 1e-14 / (2 * M.C.RkJ * 298), 1e-12); rel(b, 2.02e-15, 2e-3); rel(1 / Math.sqrt(NA), 1.29e-12, 2e-3); near(1 / Math.sqrt(NA) / b, 638, 2, '涨落大六百多倍');
  // 精确：逐项枚举（N = 20），以及二项递推（N 到 10⁴）对照正态近似
  { const p = 0.55; let s = 0; for (let k = 11; k <= 20; k++) s += choose(20, k) * p ** k * (1 - p) ** (20 - k); rel(M.winExact(0.1, 20), s + 0.5 * choose(20, 10) * p ** 10 * (1 - p) ** 10, 1e-12); }
  for (const [N, x] of [[101, 0.05], [1000, 0.02], [10000, 0.03], [10000, 0.001]]) near(M.winExact(x, N) - 0.5, M.winEdge(x, N), 0.004, `N=${N} b=${x}`);
  rel(M.winEdge(b, NA), (b * Math.sqrt(NA)) / Math.sqrt(2 * Math.PI), 1e-6, '小偏差时是线性的');
  rel(M.runsNeeded(M.winEdge(b, NA)), 5.0e6, 0.02, '五百万次'); rel(M.moleculesFor(b, 1) / NA, 4.1e5, 0.01, '41 万摩尔'); rel((M.moleculesFor(b, 1) / NA) * 89.09 / 1e6, 36, 0.02, '36 吨丙氨酸');
  // 重复次数的公式：取这么多次，双侧 95 % 的符号检验看出来的机会应当是八成左右（精确二项分布）
  for (const d of [0.1, 0.05, 0.03]) { const n = Math.ceil(M.runsNeeded(d)); let c = Math.floor(n / 2); while (2 * M.binomRange(n, c, n) > 0.05) c++; near(M.binomRange(n, c, n, 0.5 + d), 0.8, 0.045, `d=${d}`); }
  // 说明里的话：和精确的二项分布比（机会从哪个次数起一直在八成以上），几十次时偏低一成多，上千次只差百分之几
  const need = (d) => { const est = M.runsNeeded(d); let last = 0; for (let n = Math.floor(est * 0.8); n < est * 1.3; n++) { let c = Math.ceil(n / 2), hi = n; while (c < hi) { const m = (c + hi) >> 1; if (2 * M.binomRange(n, m, n) <= 0.05) hi = m; else c = m + 1; } if (M.binomRange(n, c, n, 0.5 + d) < 0.8) last = n; } return (last + 1) / est; };
  { const few = need(0.2), many = need(0.04); assert.ok(few > 1.1 && few < 1.2, `几十次：${few}`); assert.ok(many > 1.01 && many < 1.05, `上千次：${many}`); }
  // 换算：1 feV 是 10⁻¹⁰ J/mol 的量级；18/37 的精确 95 % 区间
  rel(1e-15 * M.C.eVkJ * 1000, 1e-10, 0.05); rel(235.6e-18 * M.C.eVkJ, 2.27e-14, 0.005); const [lo, hi] = M.clopper(18, 37); near(lo, 0.319, 1e-3); near(hi, 0.656, 1e-3);
});

// ── 演示 ─────────────────────────────────────────────────────────────
const IDS = ['toss', 'gap', 'curtin', 'kr', 'dkr', 'nle', 'soai', 'frank', 'eutectic', 'viedma', 'ensemble', 'couplet', 'parity'];
const COLORS = Object.fromEntries(['ink', 'ink2', 'muted', 'faint', 'line', 'accent', 'gold', 'info', 'warn', 'ok', 'danger', 'paper', 'surface', 'violet'].map((k) => [k, `#${k}`]));
// 图里写出来的字（轴名、图例、画布上的字）都记在这里，和其他文字一起查语言
const drawn = new Set();
// 假画布：任何方法收到 NaN 或 undefined 的坐标就报错
function fakeCanvas(where) {
  const calls = {}, method = (k) => (k === 'measureText' ? (s) => ({ width: 7 * String(s).length }) : (...a) => { for (const v of a) if (typeof v === 'number' ? !Number.isFinite(v) : v === undefined) throw new Error(`${where}: ${String(k)}(${a})`); if (k === 'fillText') drawn.add(String(a[0])); });
  const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (calls[k] ||= method(k))), set: (t, k, v) => { if (typeof v === 'number' && !Number.isFinite(v)) throw new Error(`${where}: ${String(k)} = ${v}`); if (v === undefined) throw new Error(`${where}: ${String(k)} = undefined`); t[k] = v; return true; } });
  return { ctx, dataset: {}, getContext: () => ctx };
}
function kit(en) {
  const sup = (s) => String(s).replace(/[-0-9]/g, (ch) => '⁻⁰¹²³⁴⁵⁶⁷⁸⁹'['-0123456789'.indexOf(ch)]), L = (zh, e) => (en ? e : zh);
  const fmt = (v, d = 3) => (!Number.isFinite(v) ? (Number.isNaN(v) ? '—' : v > 0 ? '∞' : '−∞') : v === 0 ? '0' : Math.abs(v) >= 1e5 || Math.abs(v) < 1e-3 ? v.toExponential(d - 1).replace(/e\+?(-?)(\d+)/, (_, s, e) => ` × 10${sup(`${s}${e}`)}`).replace('-', '−') : String(Number(v.toPrecision(d))).replace('-', '−'));
  const fix = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d).replace('-', '−') : '—'), fit = (cv) => ({ ctx: cv.ctx, w: 400, h: 260 });
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  // 和阅读器的 plot 同样的参数，只检查不画：范围有限且递增，曲线等长、至少有一个有限的点，刻度写得出字
  const plot = (cv, o) => {
    assert.ok([...o.x, ...o.y].every(num) && o.x[1] > o.x[0] && o.y[1] > o.y[0], `范围 ${o.x} ${o.y}`); assert.ok(o.xl && (o.yl || o.yt), '两根轴都要有名字');
    for (const w of [o.xl, o.yl, ...(o.series || []).map((s) => s.label), ...(o.texts || []).map((q) => q.s)]) if (w) drawn.add(w);
    for (const s of o.series || []) { const xs = s.pts ? s.pts.map((p) => p[0]) : s.xs, ys = s.pts ? s.pts.map((p) => p[1]) : s.ys; assert.equal(xs.length, ys.length, s.label); assert.ok(s.color, `没有颜色：${s.label}`); if (xs.length) assert.ok(ys.some(Number.isFinite) && xs.every(num), `曲线里没有有限的点：${s.label}`); }
    for (const m of o.marks || []) assert.ok(num(m.x), 'marks'); for (const m of o.hmarks || []) assert.ok(num(m.y) && m.color, 'hmarks');
    for (const [ts, f] of [[o.xt || [o.x[0], o.x[1]], o.xf], [o.yt || [o.y[0], o.y[1]], o.yf]]) if (f) for (const t of ts) assert.ok(!/NaN|undefined/.test(String(f(t))), `刻度 ${t}`);
    const lx = o.logx ? Math.log10 : (v) => v, ly = o.logy ? Math.log10 : (v) => v, X = (v) => 50 + ((lx(v) - o.x[0]) / (o.x[1] - o.x[0])) * 338, Y = (v) => 224 - ((ly(v) - o.y[0]) / (o.y[1] - o.y[0])) * 198;
    o.after?.({ ctx: cv.ctx, X, Y, w: 400, h: 260, c: COLORS, pad: { l: 50, r: 12, t: 26, b: 36 }, W: 338, H: 198 });
  };
  const ticks = (a, b, n = 5) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
  return { en, L, tx: (t) => (Array.isArray(t) ? t[en ? 1 : 0] : t ?? ''), esc: String, fmt, fix, pct: (v, d = 1) => `${(100 * v).toFixed(d)} %`, plot, cells: () => ({}), fit, arrow: (ctx, ...a) => ctx.arrow(...a.slice(0, 4)), css: () => COLORS, font: (px, w = 500) => `${w} ${px}px sans`, ticks, lin: M.lin, sup, box: () => '', flow: () => '', table: () => '', reduced: () => true };
}
function load(en) { const D = {}; run('chi-demos.js', { MOLASTRIA_CHI_MODELS: M }).MOLASTRIA_CHI_DEMOS(kit(en), D); return D; }
const CJK = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/;
// 和阅读器的 mountDemo 一样建立状态
const mount = (d) => { const s = { ...(typeof d.state === 'function' ? d.state() : d.state || {}) }; for (const [k, , , , , v] of d.ctl || []) s[k] = v; for (const [k, , , v] of d.sel || []) s[k] = String(v); for (const [k, , v] of d.chk || []) s[k] = !!v; d.changed?.(s, ''); return s; };

for (const en of [false, true]) test(`十三个演示都登记了，每个预设和选项都画得出来（${en ? 'English' : '中文'}）`, () => {
  const D = load(en); assert.deepEqual(Object.keys(D).sort(), [...IDS].sort());
  const long = new Set(), wide = (v) => [...String(v).replace(/<[^>]*>/g, '')].reduce((n, ch) => n + (CJK.test(ch) ? 1.8 : /[⁰¹²³⁴-⁹⁻\s.,:]/.test(ch) ? 0.6 : 1), 0); // 读数太宽会把左边的名字挤成一字一行
  for (const id of IDS) {
    drawn.clear();
    const d = D[id], keys = new Set([...(d.ctl || []), ...(d.sel || []), ...(d.chk || [])].map((c) => c[0]));
    assert.ok(['exact', 'toy', 'data'].includes(d.kind), `${id} 的身份`); for (const k of ['title', 'intro', 'note']) assert.ok(d[k].length > 10, `${id}.${k}`);
    assert.ok(d.intro.length > 120 && d.note.length > 200, `${id} 的引言和说明`); assert.ok(d.figs.length >= 2 && d.btn.length + (d.act || []).length >= 4, `${id} 的图和预设`);
    const words = [d.title, d.intro, d.note, ...d.figs.map((f) => f[1]), ...[...(d.ctl || []), ...(d.sel || []), ...(d.chk || [])].map((c) => c[1]), ...(d.sel || []).flatMap((c) => c[2].map((o) => o[1])), ...d.btn.map((b) => b[0]), ...(d.act || []).map((a) => a[0])];
    for (const [k, lab, lo, hi, step, v, f] of d.ctl || []) { assert.ok(lo < hi && step > 0 && v >= lo && v <= hi, `${id}.${k} 的范围`); for (const x of [lo, v, hi]) { const t = f ? f(x) : String(x); assert.ok(t && !/NaN|undefined|—/.test(t), `${id}.${k}(${x}) = ${t}`); words.push(t); } }
    for (const [lab, set] of d.btn) for (const k of Object.keys(set)) { assert.ok(keys.has(k), `${id} 的预设“${lab}”里有不认识的 ${k}`); const c = (d.ctl || []).find((q) => q[0] === k); if (c) assert.ok(set[k] >= c[2] - 1e-9 && set[k] <= c[3] + 1e-9, `${id} 的预设“${lab}”：${k} 超出滑杆`); }
    const draw = (s, what) => { const rows = d.draw(s, d.figs.map((_, i) => fakeCanvas(`${id} ${what} 图${i + 1}`)), COLORS); assert.ok(rows.length >= 3, `${id} ${what} 的读数`); for (const [k, v] of rows) { const t = `${k}: ${v}`; assert.ok(!/NaN|undefined|∞|—/.test(t), `${id} ${what}：${t}`); words.push(t); if (wide(v) > 23) long.add(`${id}：${v}`); } };
    draw(mount(d), '默认');
    for (const [lab, set] of d.btn) { const s = mount(d); Object.assign(s, set); d.changed?.(s, ''); draw(s, lab); }
    for (const [k, , opts] of d.sel || []) for (const [v, lab] of opts) { const s = mount(d); s[k] = v; d.changed?.(s, k); draw(s, lab); }
    for (const [k, lab] of d.chk || []) { const s = mount(d); s[k] = !s[k]; d.changed?.(s, k); draw(s, lab); }
    for (const [lab, f] of d.act || []) { const s = mount(d); f(s); draw(s, lab); }
    for (const [k, lab, lo, hi] of d.ctl || []) for (const v of [lo, hi]) { const s = mount(d); s[k] = v; d.changed?.(s, k); draw(s, `${lab} = ${v}`); }
    if (d.tick) { const s = mount(d); let n = 0; while (d.tick(s) !== false && n < 3000) n++; assert.ok(n < 3000, `${id} 的播放会停`); draw(s, '播放到底'); }
    words.push(...drawn); assert.ok(drawn.size >= 4, `${id} 的图里有字`);
    if (en) for (const t of words) assert.ok(!CJK.test(t), `${id} 的英文里有汉字或全角标点：${t.slice(0, 90)}`); else assert.ok(words.filter((t) => CJK.test(t)).length > words.length * 0.35, `${id} 的中文`);
    for (const t of words) assert.ok(!/[→←↑↓↗]/.test(t) || id === 'soai', `${id}：箭头用图标或文字，不用字符`);
  }
  assert.deepEqual([...long], [], '读数的值太宽');
});
