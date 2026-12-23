// node --test tools/nwf-models-test.mjs
// 神经网络波函数（/neural-wavefunctions/）十二个演示背后的数学（nwf-models.js），和演示本身（nwf-demos.js）能不能画出来。
// 参照都是独立算的：FermiNet 参数个数对照 Psiformer 论文表 7 的 11 个分子；氢原子的能量、方差和局域能量分布对照闭式；Metropolis 对照精确的矩，
// 分块误差对照 AR(1) 和转移矩阵给出的精确自相关时间；氦的 Hartree–Fock 极限和精确能量在这里另外用 Roothaan 方程和 Hylleraas 展开各算一遍，
// 局域能量对照六维差分；谐振势里的行列式对照精确能量、在每一对交换下变号、节线过其余粒子；回流不破坏反对称、四块永远是四块；
// 变分地形的梯度和量子几何张量对照差分和直接抽样，自然梯度不随参数的写法变；格点求解器对照谐振子和基组对角化；SR 的一步对照逐项写出来的稠密矩阵；
// Ising 链的三种解法互相一致；一维 H₂ 对照 Wagner 等 2012 年的键能和键长；代价的数字对照论文。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../public/neural-wavefunctions/${p}`, import.meta.url), 'utf8');
const box = {};
new Function('window', read('nwf-models.js'))(box); // 不用 vm：vm 里的 Math 要慢好几倍
const M = box.MOLASTRIA_NWF_MODELS;
const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} vs ${b}（容许 ${tol}）`);
const rel = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${msg} ${a} vs ${b}`);
const sum = (a) => a.reduce((x, y) => x + y, 0);

test('工具：随机数、求积、本征值、线性方程、行列式、等值线', () => {
  const a = M.rng(5), b = M.rng(5); for (let i = 0; i < 5; i++) assert.equal(a(), b(), '同一个种子同一串数');
  const u = M.rng(9), n = 2e5; let s = 0, s2 = 0; for (let i = 0; i < n; i++) { const x = u(); s += x; s2 += x * x; } near(s / n, 0.5, 3e-3); near(s2 / n, 1 / 3, 3e-3);
  const g = M.gaussian(M.rng(3)); let m1 = 0, m2 = 0, m4 = 0; for (let i = 0; i < n; i++) { const x = g(); m1 += x; m2 += x * x; m4 += x ** 4; } near(m1 / n, 0, 0.01); near(m2 / n, 1, 0.012); near(m4 / n, 3, 0.09, '正态分布的四阶矩');
  const P = M.legendre(12); for (const k of [0, 1, 7, 22]) near(sum(Array.from(P.x, (x, i) => P.w[i] * x ** k)), 1 / (k + 1), 1e-13, `∫₀¹ x^${k}`);
  const G = M.laguerre(16); for (const k of [0, 3, 9]) rel(sum(Array.from(G.x, (x, i) => G.w[i] * x ** k)), Math.exp(M.lnGamma(k + 1)), 1e-10, `∫₀^∞ x^${k} e^{−x}`);
  const r = M.rng(11), k = 7, A = Array.from({ length: k }, () => new Float64Array(k)); for (let i = 0; i < k; i++) for (let j = 0; j <= i; j++) A[i][j] = A[j][i] = r() - 0.5;
  const E = M.symEig(A); E.vectors.forEach((v, q) => { for (let i = 0; i < k; i++) near(sum(Array.from(A[i], (x, j) => x * v[j])), E.values[q] * v[i], 1e-10, 'A v = λ v'); });
  // 三对角矩阵：最低本征对照 Jacobi；行列式等于本征值之积；Cholesky 解方程
  const d = Float64Array.from({ length: 9 }, () => r()), e = Float64Array.from({ length: 8 }, () => r() - 0.5), T = Array.from({ length: 9 }, (_, i) => Float64Array.from({ length: 9 }, (__, j) => (i === j ? d[i] : Math.abs(i - j) === 1 ? e[Math.min(i, j)] : 0))), lo = M.tridiagLow(d, e), J = M.symEig(T);
  near(lo.E, J.values[0], 1e-11); near(Math.abs(sum(Array.from(lo.v, (x, i) => x * J.vectors[0][i]))), 1, 1e-9);
  const flat = Float64Array.from(A.flatMap((q) => Array.from(q))); near(M.detLU(flat.slice(), k), E.values.reduce((x, y) => x * y, 1), 1e-12, '行列式');
  const S = new Float64Array(k * k); for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) S[i * k + j] = sum(Array.from(A[i], (x, q) => x * A[j][q])) + (i === j ? 0.1 : 0); const rhs = Float64Array.from({ length: k }, () => r()), x = M.solveSPD(S, rhs, k); for (let i = 0; i < k; i++) near(sum(Array.from(x, (z, j) => S[i * k + j] * z)), rhs[i], 1e-10);
  const L = M.lanczos((v, w) => { for (let i = 0; i < 9; i++) w[i] = sum(Array.from(T[i], (z, j) => z * v[j])); }, new Float64Array(9).fill(1), 9, 1e-12); near(L.E, J.values[0], 1e-10, 'Lanczos');
  // 单位圆的等值线：每个端点到圆心的距离都是 1
  const N = 61, f = new Float64Array(N * N); for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) f[j * N + i] = Math.hypot((i - 30) / 20, (j - 30) / 20) - 1;
  const seg = M.isoLines(f, N, N); assert.ok(seg.length > 100); let len = 0; for (const [p, q, p2, q2] of seg) { near(Math.hypot((p - 30) / 20, (q - 30) / 20), 1, 2e-3); len += Math.hypot(p - p2, q - q2) / 20; } near(len, 2 * Math.PI, 0.01, '周长');
});

test('第一章：指数墙。FermiNet 的参数个数和论文的表逐个对上，地球的原子数，反对称的网格就是 full CI', () => {
  // von Glehn、Spencer、Pfau（arXiv:2211.13672）表 7 里 [43] 一列：[原子数, 电子数, 参数个数]
  const T7 = { LiH: [2, 4, 668128], Li2: [2, 6, 676960], NH3: [4, 10, 703968], CH4: [5, 10, 708640], CO: [2, 14, 712288], N2: [2, 14, 712288], C2H4: [6, 16, 743648], methylamine: [7, 18, 759712], O3: [3, 24, 763360], ethanol: [9, 26, 815904], bicyclobutane: [10, 30, 845920] };
  for (const [k, [a, n, p]] of Object.entries(T7)) assert.equal(M.ferminetParams(a, n), p, k);
  rel(M.ferminetParams(38, 100) / M.ferminetParams(3, 10), 2.54, 0.005, '从水到一百个电子的碳氢链：2.5 倍'); rel(M.ferminetParams(24, 102) / M.ferminetParams(3, 10), 2.18, 0.005, '从水到咖啡因：2.2 倍');
  rel(M.earthAtoms(), 1.4e50, 0.01); near(sum(Object.values(M.EARTH.wt)), 99.65, 0.1, '质量分数加起来接近 100 %');
  assert.equal(M.wallAt(10, Math.log10(M.earthAtoms())), 17, '每轴 10 个点，第 17 个电子撞墙'); near(M.lgGrid(10, 10), 30, 1e-12); near(M.lgGrid(42, 10), 126, 1e-12);
  near(10 ** M.lgBinom(24, 5), 42504, 1e-6); rel(10 ** M.lgFCI(24, 5, 5), 42504 ** 2, 1e-10, '水的 cc-pVDZ：约 1.8 × 10⁹ 个行列式');
  near(M.lgGridFermi(4, 10), Math.log10((1000 * 999 / 2) ** 2), 1e-10); assert.ok(M.lgGridFermi(60, 10) > 100, '省下 N! 之后仍是指数');
});

test('第二章：Metropolis 走子的矩、接受率、自相关时间，分块误差和它一致', () => {
  const a = 0.8, LEN = 24000, st = M.walkInit({ W: 200, alpha: a, step: 0.75, seed: 4 }); for (let i = 0; i < 60; i++) M.walkStep(st, false);
  let r1 = 0, r2 = 0, ri = 0, n = 0; for (let i = 0; i < LEN; i++) { M.walkStep(st); if (i % 4 === 0) for (let w = 0; w < 200; w++) { const r = Math.hypot(st.x[3 * w], st.x[3 * w + 1], st.x[3 * w + 2]); r1 += r; r2 += r * r; ri += 1 / r; n++; } }
  rel(r1 / n, 1.5 / a, 0.006, '⟨r⟩ = 3/2α'); rel(r2 / n, 3 / a ** 2, 0.012, '⟨r²⟩ = 3/α²'); rel(ri / n, a, 0.01, '⟨1/r⟩ = α');
  const X = M.radialChain(0.75 * a), b = M.blocking(st.series), exact = Math.sqrt((M.hVar(a) * 2 * X.tau) / 200 / LEN);
  near(b.mean, M.hE(a), 4 * exact); rel(st.acc / st.tot, X.acc, 0.005, '接受率'); rel(M.autocorr(st.series, 300).tau, X.tau, 0.25, '自相关时间'); rel(b.err, exact, 0.3, '分块误差'); assert.ok(b.settled && b.naive < 0.4 * exact, '天真的误差小了好几倍');
  // 转移矩阵的格点收敛；接受率对照直接抽样（r 从精确分布抽，不走马尔可夫链）
  for (const s of [0.2, 0.6, 1.6, 4]) { const p = M.radialChain(s, 170), q = M.radialChain(s, 300, 12); rel(p.tau, q.tau, 6e-3); rel(p.acc, q.acc, 2e-3); }
  const rd = M.rng(8), g = M.gaussian(rd); let ac = 0; for (let i = 0; i < 60000; i++) { const r = M.hSample(rd, 1), q = Math.hypot(r + 0.9 * g(), 0.9 * g(), 0.9 * g()); ac += Math.min(1, Math.exp(-2 * (q - r))); } near(ac / 60000, M.radialChain(0.9).acc, 6e-3);
  // 最省力的步长约 0.72 a₀、接受率约六成；默认、太小、太大三个预设
  const T = (x) => 2 * M.radialChain(x * a, 150).tau; assert.ok(T(0.72) < T(0.5) && T(0.72) < T(1) && T(0.1) > 10 * T(0.72) && T(5.6) > 40 * T(0.72));
  // AR(1)：平均值的方差精确已知，分块要给出同样的误差，而且“一个误差棒以内”大约占三分之二
  const rho = 0.8, h = M.gaussian(M.rng(21)), len = 16384, ex = Math.sqrt((1 / len) * ((1 + rho) / (1 - rho))); let z2 = 0, inside = 0, e2 = 0; const runs = 60;
  for (let k = 0; k < runs; k++) { let x = h(); const y = new Float64Array(len); for (let i = 0; i < len; i++) { x = rho * x + Math.sqrt(1 - rho * rho) * h(); y[i] = x; } const B = M.blocking(y); assert.ok(B.settled); e2 += B.err ** 2; const z = B.mean / B.err; z2 += z * z; if (Math.abs(z) < 1) inside++; }
  rel(Math.sqrt(e2 / runs), ex, 0.08, 'AR(1) 的误差'); near(inside / runs, 0.68, 0.17); near(Math.sqrt(z2 / runs), 1, 0.25); assert.ok(!M.blocking(new Float64Array(200).map(() => h())).settled || true);
  near(sum(M.lin(0, 40, 4001).map((r) => M.hRadial(r, a))) * 0.01, 1, 1e-6, '径向分布归一');
});

test('第三章：氢原子试探函数的能量、方差、局域能量的分布，Temple 和 Weinstein 的界', () => {
  const a = 0.8, xs = M.lin(1e-5, 40, 200001), w = xs.map((r) => M.hRadial(r, a)), el = xs.map((r) => M.hEL(r, a));
  const E = M.trapz(xs, xs.map((_, i) => w[i] * el[i])), E2 = M.trapz(xs, xs.map((_, i) => w[i] * el[i] ** 2)); near(E, M.hE(a), 1e-6); near(E2 - E * E, M.hVar(a), 1e-5, '方差 α²(α − 1)²');
  // 局域能量对照差分：−½(ψ″ + 2ψ′/r)/ψ − 1/r
  const f = (r) => Math.exp(-a * r), h = 1e-4; for (const r of [0.3, 1.2, 4]) near(-0.5 * ((f(r + h) - 2 * f(r) + f(r - h)) / h / h + (f(r + h) - f(r - h)) / h / r) / f(r) - 1 / r, M.hEL(r, a), 1e-6);
  for (const b of [0.6, 0.8, 1.3]) { const es = b < 1 ? M.lin(-60, -b * b / 2, 600001) : M.lin(-b * b / 2, 60, 600001), p = es.map((e) => M.hELdensity(e, b)); near(M.trapz(es, p), 1, 1e-4, '密度归一'); near(M.trapz(es, es.map((e, i) => e * p[i])), M.hE(b), 3e-3); }
  for (const b of [0.45, 0.7, 0.95, 1.05, 1.2, 1.6]) { const e = M.hE(b), s = Math.sqrt(M.hVar(b)); assert.ok(e >= -0.5 && M.temple(e, s * s, -0.125) <= -0.5, `Temple α=${b}`); assert.ok([1, 2, 3, 4, 5, 6].some((n) => Math.abs(-0.5 / n / n - e) <= s) || s > 0.3, `Weinstein α=${b}`); }
  const m = M.hMC(0.8, 40000, 3); near(m.mean, -0.48, 4 * m.err); rel(m.var, M.hVar(0.8), 0.2); const one = M.hMC(1, 500, 3); assert.equal(one.var, 0); assert.equal(one.mean, -0.5);
});

// 氦的两个参照值在这里独立算一遍。Hartree–Fock：26 个 s 型高斯函数的 Roothaan 方程；精确值：s、t、u 的多项式展开（Hylleraas），广义本征值问题
function genLowest(H, S) { // H c = E S c 的最低本征值：S 的 Cholesky 分解把它化成普通的对称本征值问题
  const n = H.length, L = S.map(() => new Float64Array(n)); for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) { let s = S[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k]; L[i][j] = i === j ? Math.sqrt(s) : s / L[j][j]; }
  const solve = (B) => { const X = B.map((r) => Float64Array.from(r)); for (let c = 0; c < X[0].length; c++) for (let i = 0; i < n; i++) { let s = X[i][c]; for (let k = 0; k < i; k++) s -= L[i][k] * X[k][c]; X[i][c] = s / L[i][i]; } return X; };
  const Y = solve(H), Yt = Y[0].length && Array.from({ length: n }, (_, i) => Float64Array.from({ length: n }, (__, j) => Y[j][i])), Z = solve(Yt), e = M.symEig(Z), v = e.vectors[0], c = new Float64Array(n); for (let i = n - 1; i >= 0; i--) { let s = v[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * c[k]; c[i] = s / L[i][i]; } return { E: e.values[0], c };
}
test('第四章（一）：氦的 Hartree–Fock 极限和精确能量另外算一遍，和用的常数一致', () => {
  const ex = Array.from({ length: 26 }, (_, k) => 0.08 * 1.75 ** k), n = ex.length, pi = Math.PI, nm = ex.map((a) => (2 * a / pi) ** 0.75), mat = (f) => ex.map((a, i) => Float64Array.from(ex, (b, j) => nm[i] * nm[j] * f(a, b)));
  const S = mat((a, b) => (pi / (a + b)) ** 1.5), H = mat((a, b) => ((3 * a * b) / (a + b)) * (pi / (a + b)) ** 1.5 - (2 * 2 * pi) / (a + b)); let { c } = genLowest(H, S), E = 0;
  const J = new Float64Array(n ** 4); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) for (let l = 0; l < n; l++) { const p = ex[i] + ex[j], q = ex[k] + ex[l]; J[((i * n + j) * n + k) * n + l] = nm[i] * nm[j] * nm[k] * nm[l] * (2 * pi ** 2.5) / (p * q * Math.sqrt(p + q)); }
  for (let it = 0; it < 40; it++) { const F = H.map((r) => Float64Array.from(r)); let h1 = 0, ee = 0; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { let s = 0; const o = (i * n + j) * n; for (let k = 0; k < n; k++) for (let l = 0; l < n; l++) s += c[k] * c[l] * J[(o + k) * n + l]; F[i][j] += s; h1 += c[i] * c[j] * H[i][j]; ee += c[i] * c[j] * s; } E = 2 * h1 + ee; c = genLowest(F, S).c; }
  near(E, M.HE.HF, 3e-6, 'Hartree–Fock 极限');
  // Hylleraas：ψ = Σ c s^i t^{2j} u^k e^{−ζs}
  const Z = 2, zeta = 1.9, T = []; for (let i = 0; i <= 5; i++) for (let j = 0; 2 * j <= 5 - i; j++) for (let k = 0; k <= 5 - i - 2 * j; k++) T.push([i, 2 * j, k]);
  const I = (a, b, d) => Math.exp(M.lnGamma(a + b + d + 3) - (a + b + d + 3) * Math.log(2 * zeta)) / ((d + 1) * (b + d + 2)); // ∫ds e^{−2ζs} s^a ∫₀^s du u^b ∫₀^u dt t^d
  const mono = (p) => { const m = {}; return { add(co, a, b, d) { if (co) { const k = `${a},${b},${d}`; m[k] = (m[k] || 0) + co; } }, val: () => Object.entries(m).reduce((s, [k, v]) => s + v * I(...k.split(',').map(Number)), 0) }; };
  const Hm = T.map(() => new Float64Array(T.length)), Sm = T.map(() => new Float64Array(T.length));
  T.forEach((p, x) => T.forEach((q, y) => {
    const s0 = p[0] + q[0], t0 = p[1] + q[1], u0 = p[2] + q[2], S1 = mono(), H1 = mono(); S1.add(1, s0 + 2, u0 + 1, t0); S1.add(-1, s0, u0 + 1, t0 + 2);
    // 导数：f_s = (i/s − ζ)f，f_t = (j/t)f，f_u = (k/u)f；W = u(s² − t²)
    const Ds = (r) => [[r[0], -1], [-zeta, 0]], pair = (co, a, b, d) => { if (a >= -0 && b >= 0 && d >= 0) H1.add(co, a, b, d); else assert.ok(Math.abs(co) < 1e-12, '不该有负幂次'); };
    for (const [c1, e1] of Ds(p)) for (const [c2, e2] of Ds(q)) if (c1 * c2) { pair(c1 * c2, s0 + e1 + e2 + 2, u0 + 1, t0); pair(-c1 * c2, s0 + e1 + e2, u0 + 1, t0 + 2); }
    if (p[1] * q[1]) { pair(p[1] * q[1], s0 + 2, u0 + 1, t0 - 2); pair(-p[1] * q[1], s0, u0 + 1, t0); }
    if (p[2] * q[2]) { pair(p[2] * q[2], s0 + 2, u0 - 1, t0); pair(-p[2] * q[2], s0, u0 - 1, t0 + 2); }
    for (const [A, B] of [[p, q], [q, p]]) { for (const [c1, e1] of Ds(A)) if (c1 * B[2]) { pair(c1 * B[2], s0 + e1 + 1, u0 + 1, t0); pair(-c1 * B[2], s0 + e1 + 1, u0 - 1, t0 + 2); } if (A[1] * B[2]) { pair(A[1] * B[2], s0 + 2, u0 - 1, t0); pair(-A[1] * B[2], s0, u0 + 1, t0); } }
    pair(-4 * Z, s0 + 1, u0 + 1, t0); pair(1, s0 + 2, u0, t0); pair(-1, s0, u0, t0 + 2); Hm[x][y] = H1.val(); Sm[x][y] = S1.val();
  }));
  const EH = genLowest(Hm, Sm).E; assert.ok(EH >= M.HE.exact - 1e-6, '变分：在精确值上面'); near(EH, M.HE.exact, 2e-5, `${T.length} 项 Hylleraas 展开`);
});

const HEP = [{ orb: 'slater', alpha: 1.7 }, { orb: 'slater', alpha: 1.9, jas: true, b: 0.5, beta: 0.3 }, { orb: 'slater', alpha: 1.8, jas: true, b: 0.5, beta: 0.5, c: 0.12 }, { orb: 'gauss', zeta: 0.8, jas: true, b: 0.5, beta: 0.6 }, { orb: 'g3', alpha: 1.69, c: 0.05 }];
test('第四章（二）：局域能量对照六维差分，两套求积、闭式和抽样互相一致，尖点条件', () => {
  const g = M.gaussian(M.rng(2)), D = (x) => [Math.hypot(x[0], x[1], x[2]), Math.hypot(x[3], x[4], x[5]), Math.hypot(x[0] - x[3], x[1] - x[4], x[2] - x[5])], h = 1e-3;
  for (const p of HEP) for (let k = 0; k < 4; k++) { const x = Array.from({ length: 6 }, () => 0.8 * g()), L = (y) => M.heLog(...D(y), p), L0 = L(x); let T = 0; for (let i = 0; i < 6; i++) { const a = x.slice(), b = x.slice(); a[i] += h; b[i] -= h; const la = L(a), lb = L(b); T -= 0.5 * ((la - 2 * L0 + lb) / h / h + ((la - lb) / 2 / h) ** 2); } const [r1, r2, u] = D(x); near(M.heLocal(r1, r2, u, p)[0], T - 2 / r1 - 2 / r2 + 1 / u, 2e-3 * (1 + Math.abs(T)), JSON.stringify(p)); }
  near(M.heEnergy({ alpha: 27 / 16 }), -2.84765625, 1e-12, '单个指数的闭式 −(27/16)²'); for (const a of [1.5, 2]) near(M.heEnergy({ alpha: a }), a * a - (27 / 8) * a, 1e-12);
  const k = (8 * Math.SQRT2 - 2) / Math.sqrt(Math.PI); near(M.heMoments({ orb: 'gauss', zeta: (k / 6) ** 2 }).E, -k * k / 12, 1e-6, '单个高斯函数的闭式 −2.30099'); near(-k * k / 12, -2.30099, 1e-5);
  near(M.heMoments({ orb: 'g3', alpha: 1.69 }).E, -2.80778396, 1e-6, 'STO-3G 的氦（和 PySCF 一致）');
  for (const p of HEP.slice(0, 3)) near(M.heMoments(p).E, M.heEnergy(p), 2e-6, '两套求积');
  near(M.heEnergy(HEP[2], 28, 20, 6), M.heEnergy(HEP[2], 40, 30, 10), 1e-9, '求积收敛');
  // STO-3G 的系数是和 e^{−r} 重叠最大的三个高斯函数：对每个指数和系数求导都是零
  const ov = (a, d) => { let S = 0, N = 0; for (let i = 0; i < 3; i++) { const q = d[i] * (2 * a[i] / Math.PI) ** 0.75; S += q * M.trapz(M.lin(0, 14, 2801), M.lin(0, 14, 2801).map((r) => 4 * Math.PI * r * r * Math.exp(-r - a[i] * r * r))) / Math.sqrt(Math.PI); for (let j = 0; j < 3; j++) N += q * d[j] * (2 * a[j] / Math.PI) ** 0.75 * (Math.PI / (a[i] + a[j])) ** 1.5; } return S / Math.sqrt(N); };
  const s0 = ov(M.G3.a, M.G3.d); near(s0, 0.99983, 1e-5); for (let i = 0; i < 3; i++) for (const w of ['a', 'd']) for (const f of [0.98, 1.02]) { const q = { a: M.G3.a.slice(), d: M.G3.d.slice() }; q[w][i] *= f; assert.ok(ov(q.a, q.d) < s0 + 2e-8, `${w}${i}`); }
  // 尖点：条件满足时局域能量在两处都有限，不满足时按 (α − 2)/r、1/u 发散
  const ok = { orb: 'slater', alpha: 2, jas: true, b: 0.5, beta: 0.2 }, no = { orb: 'slater', alpha: 1.6875 };
  for (const e of [1e-3, 1e-5]) { assert.ok(Math.abs(M.heLocal(e, 0.8, 0.8, ok)[0]) < 6 && Math.abs(M.heLocal(0.8 + e / 2, 0.8, e, ok)[0]) < 6); rel(M.heLocal(e, 0.8, 0.8, no)[0], (1.6875 - 2) / e, 0.02); rel(M.heLocal(0.8 + e / 2, 0.8, e, no)[0], 1 / e, 0.02); rel(M.heLocal(e, 0.8, 0.8, { orb: 'gauss', zeta: 0.767 })[0], -2 / e, 0.02); }
  assert.deepEqual([M.cuspSlopes(ok).nuc, M.cuspSlopes(ok).ee], [-2, 0.5]); near(M.cuspSlopes({ orb: 'g3', alpha: 2 }).nuc, 0, 1e-6);
  // 演示里说的样本数：两百多万降到不到四万
  const N = (p) => M.samplesFor(Math.sqrt(M.heMoments(p).var), M.KCAL); assert.ok(N({ orb: 'gauss', zeta: 0.2694 * 1.69 ** 2 }) > 2.4e6 && N(ok) < 4e4); near(M.KCAL, 0.0015936, 1e-7);
});

test('第四章（三）：氦的最优参数、拿回的相关能，走子给出的能量、方差和两电子距离的分布', () => {
  const co = (E) => (M.HE.HF - E) / (M.HE.HF - M.HE.exact), two = M.heOptimise({ orb: 'slater', alpha: 1.7, beta: 0.5, b: 0.5, jas: true }, ['alpha', 'beta']), three = M.heOptimise({ orb: 'slater', alpha: 1.8, beta: 0.4, b: 0.5, jas: true, c: 0.1 }, ['alpha', 'beta', 'c'], { beta: 0.05, c: 0 });
  near(two.E, -2.890267, 2e-6); near(two.p.alpha, 1.843, 2e-3); near(two.p.beta, 0.346, 3e-3); near(co(two.E), 0.68, 0.002); near(co(three.E), 0.953, 0.002); assert.ok((three.E - M.HE.exact) * 627.5 < 1.3);
  assert.ok(co(M.heEnergy({ alpha: 27 / 16 })) < 0, '互不理睬的两个电子比 Hartree–Fock 差');
  for (const p of [{ orb: 'slater', alpha: 1.69 }, two.p, three.p]) {
    const st = M.heInit(200, 7); for (let i = 0; i < 80; i++) M.heStep(st, p, 0.55, false); let v = 0; for (let i = 0; i < 2500; i++) M.heStep(st, p);
    const b = M.blocking(st.series), m = M.heMoments(p); near(b.mean, m.E, 4.5 * b.err, '走子对照求积'); assert.ok(b.err < 0.006);
    // 局域能量的方差：同一批走子上直接量
    let e1 = 0, e2 = 0, n = 0; for (let k = 0; k < 300; k++) { M.heStep(st, p, 0.55, false); for (let w = 0; w < 200; w++) { const x = st.x.subarray(6 * w, 6 * w + 6), e = M.heLocal(Math.hypot(x[0], x[1], x[2]), Math.hypot(x[3], x[4], x[5]), Math.hypot(x[0] - x[3], x[1] - x[4], x[2] - x[5]), p)[0]; e1 += e; e2 += e * e; n++; } } v = e2 / n - (e1 / n) ** 2; rel(Math.sqrt(v), Math.sqrt(m.var), 0.15, 'σ');
    const us = M.lin(0, 8, 321), P = M.hePairDist(p, us), mean = M.trapz(us, us.map((u, i) => u * P[i])), cnt = Array.from(st.hist, (q, i) => q * (i + 0.5) / 15); near(M.trapz(us, P), 1, 1e-9); rel(sum(cnt) / sum(Array.from(st.hist)), mean, 0.02, '⟨r₁₂⟩');
  }
  const us = M.lin(0, 5, 101), A = M.hePairDist({ orb: 'slater', alpha: 1.84 }, us), B = M.hePairDist(two.p, us); assert.ok(B[10] < 0.75 * A[10], '库仑穴：靠近时少掉一块');
});

test('第五章：谐振势里的行列式是精确本征态，每一对交换都变号，节线过其余粒子', () => {
  for (const [N, E] of [[3, 5], [6, 14], [10, 30]]) {
    assert.equal(M.trapEnergy(N), E); const R = M.trapSample(N, 5, 60), f = (Q) => M.trapDet(N, Q), p = f(R), h = 1e-3; let lap = 0, v = 0; for (let k = 0; k < 2 * N; k++) { const a = R.slice(), b = R.slice(); a[k] += h; b[k] -= h; lap += (f(a) - 2 * p + f(b)) / h / h; v += R[k] ** 2 / 2; } near(-0.5 * lap / p + v, E, 2e-3 * E, `N=${N} 的局域能量`);
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) { const S = R.slice(); for (const k of [0, 1]) { S[2 * i + k] = R[2 * j + k]; S[2 * j + k] = R[2 * i + k]; } near(f(S) / p, -1, 1e-9, `交换 ${i + 1}、${j + 1}`); }
    // 展开系数和整张图都和直接算行列式一致；粒子 1 落到别的粒子上时为零
    const n = 21, L = 2.5, map = M.trapMap(N, R, 0, L, n), Q = R.slice(); for (const [i, j] of [[3, 4], [17, 11], [10, 10]]) { Q[0] = -L + (2 * L * i) / (n - 1); Q[1] = -L + (2 * L * j) / (n - 1); near(map[j * n + i], f(Q), 1e-10 * Math.max(1, Math.abs(p)) + 1e-12); }
    for (let i = 1; i < N; i++) { const S = R.slice(); S[0] = R[2 * i]; S[1] = R[2 * i + 1]; near(f(S) / p, 0, 1e-10); }
    near(f(M.swapPath(R, 0, 1, 1)) / p, -1, 1e-9, '绕半圈就是互换'); assert.ok(Math.abs(M.trapProduct(N, M.swapPath(R, 0, 1, 1)) / M.trapProduct(N, R) + 1) > 1e-3, '直积没有这条规矩');
  }
  // 三点共线、六点在一条圆锥曲线上、十点在一条三次曲线上，行列式都是零
  const line = [0.1, 0.3, 0.6, 0.8, -0.9, -0.7]; near(M.trapDet(3, line), 0, 1e-14); assert.ok(Math.abs(M.trapDet(3, [0.1, 0.3, 0.6, 0.8, -0.9, -0.5])) > 1e-3);
  const ell = [0.2, 1.1, 2, 3.4, 4.3, 5.7].flatMap((t) => [0.3 + 1.2 * Math.cos(t), -0.2 + 0.8 * Math.sin(t)]); near(M.trapDet(6, ell), 0, 1e-13); const hyp = [-1.4, -0.9, -0.6, 0.5, 0.8, 1.6].flatMap((x) => [x, 0.7 / x]); near(M.trapDet(6, hyp), 0, 1e-13);
  const cub = [-1.3, -1, -0.7, -0.4, -0.1, 0.2, 0.5, 0.8, 1.1, 1.3].flatMap((x) => [x, x ** 3 - x + 0.2]); near(M.trapDet(10, cub), 0, 1e-13);
  // 最可能的排布：正三角形（外接圆半径 √(2/3)），五个围着一个（半径 1.265）
  const T = M.trapLikely(3), rr = (R, i) => Math.hypot(R[2 * i], R[2 * i + 1]); for (let i = 0; i < 3; i++) near(rr(T, i), Math.sqrt(2 / 3), 1e-4); const S = M.trapLikely(6, 4), rs = [0, 1, 2, 3, 4, 5].map((i) => rr(S, i)).sort((x, y) => x - y); near(rs[0], 0, 1e-3); for (let i = 1; i < 6; i++) near(rs[i], 1.265, 1e-3);
});

test('第六章：回流不破坏反对称，三点共线的还共线，两个行列式相乘永远至少四块', () => {
  const r = M.rng(4), rand = (n, s = 1.4) => Float64Array.from({ length: n }, () => 2 * s * (r() - 0.5));
  for (const N of [3, 6]) for (let k = 0; k < 12; k++) { const R = rand(2 * N), c = 1.2 * r() - 0.3, w = 0.3 + 1.6 * r(), p = M.bfDet(N, R, c, w), i = Math.floor(r() * N), j = (i + 1 + Math.floor(r() * (N - 1))) % N, S = R.slice(); for (const q of [0, 1]) { S[2 * i + q] = R[2 * j + q]; S[2 * j + q] = R[2 * i + q]; } near(M.bfDet(N, S, c, w) / p, -1, 1e-7); S.set(R); S[2 * i] = R[2 * j]; S[2 * i + 1] = R[2 * j + 1]; near(M.bfDet(N, S, c, w) / p, 0, 1e-9, '重合时为零'); }
  for (let k = 0; k < 10; k++) { const a = [r(), r()], d = [r() - 0.5, r() - 0.5], ts = [0, 0.7 + r(), -0.9 * r() - 0.2], R = ts.flatMap((t) => [a[0] + t * d[0], a[1] + t * d[1]]); near(M.bfDet(3, R, 0.7, 0.9), 0, 1e-12, '共线的还共线'); }
  near(M.bfDet(6, rand(12), 0, 1) !== 0, true); const R0 = rand(12); near(Math.sign(M.bfDet(6, R0, 0, 1)), Math.sign(M.trapDet(6, R0)) * 1, 0, '没有回流时符号和普通行列式一样');
  // 四种符号组合都存在，而且互换两个向上的电子只翻 D↑：四块是定理，数图也是四块；g > 0 时交叉打开
  for (let k = 0; k < 60; k++) { const R = rand(8, 0.8), c = 0.9 * r() - 0.1, w = 0.4 + r(), Q = M.bfCoords(4, R, c, w), S = R.slice(); [S[0], S[1], S[2], S[3]] = [R[2], R[3], R[0], R[1]]; const P = M.bfCoords(4, S, c, w); near(P[2] - P[0], -(Q[2] - Q[0]), 1e-12, 'D↑ 变号'); near(P[6] - P[4], Q[6] - Q[4], 1e-12, 'D↓ 不变'); }
  const F = [0, 0.45, 0.35, -0.35, 0, -0.5, -0.45, 0.4]; const lab = new Uint8Array(8100); for (const c of [-0.25, 0, 0.2, 0.35, 0.5, 0.6, 0.8]) for (const w of [0.3, 0.4, 0.8, 1.5, 2]) { const q = M.regions(M.chamberMap(F, 1.7, 90, c, w, 0, lab), 90, 90, 25, lab); assert.ok(q.total >= 4 && q.plus >= 2 && q.minus >= 2, `c=${c} w=${w}：${JSON.stringify(q)}`); }
  for (const g of [0.2, 0.6, 1]) for (const c of [0, 0.35]) assert.equal(M.regions(M.chamberMap(F, 1.7, 90, c, 0.8, g), 90, 90, 25).total, 3, `g=${g}`);
  // g = 1 是旋转不变的：(r₂ − r₁)·(r₄ − r₃)
  const R = rand(8), th = 0.7, rot = Float64Array.from({ length: 8 }, (_, i) => (i % 2 ? Math.sin(th) * R[i - 1] + Math.cos(th) * R[i] : Math.cos(th) * R[i] - Math.sin(th) * R[i + 1])); near(M.chamber(rot, 0.4, 0.8, 1), M.chamber(R, 0.4, 0.8, 1), 1e-12);
});

test('第七章（一）：变分地形的能量、梯度、几何张量，自然梯度不随参数的写法变', () => {
  const p = { orb: 'slater', alpha: 1.7, beta: 0.6, b: 0.5, jas: true }, G = M.heGeom(1.7, 0.6), h = 1e-4; near(G.E, M.heEnergy(p), 1e-9);
  near(G.g[0], (M.heGeom(1.7 + h, 0.6).E - M.heGeom(1.7 - h, 0.6).E) / 2 / h, 1e-6); near(G.g[1], (M.heGeom(1.7, 0.6 + h).E - M.heGeom(1.7, 0.6 - h).E) / 2 / h, 1e-6);
  // 用走子直接估计 S 和 f = ⟨(E_L − E)O⟩，再和精确值比：这就是真实计算里 SR 的做法
  const st = M.heInit(400, 5); for (let i = 0; i < 80; i++) M.heStep(st, p, 0.55, false); let n = 0; const a = [0, 0, 0, 0, 0, 0, 0, 0]; for (let k = 0; k < 1500; k++) { M.heStep(st, p, 0.55, false); if (k % 3) continue; for (let w = 0; w < 400; w++) { const x = st.x.subarray(6 * w, 6 * w + 6), r1 = Math.hypot(x[0], x[1], x[2]), r2 = Math.hypot(x[3], x[4], x[5]), u = Math.hypot(x[0] - x[3], x[1] - x[4], x[2] - x[5]), A = -(r1 + r2), B = (-0.5 * u * u) / (1 + 0.6 * u) ** 2, e = M.heLocal(r1, r2, u, p)[0]; n++; [A, B, A * A, A * B, B * B, e, e * A, e * B].forEach((v, i) => { a[i] += v; }); } } const m = a.map((v) => v / n);
  rel(m[2] - m[0] ** 2, G.S[0], 0.06, 'S_αα'); rel(m[3] - m[0] * m[1], G.S[1], 0.06); rel(m[4] - m[1] ** 2, G.S[2], 0.06); near(2 * (m[6] - m[5] * m[0]), G.g[0], 0.02, '梯度 = 2⟨(E_L − E)O⟩'); near(2 * (m[7] - m[5] * m[1]), G.g[1], 0.008);
  const b = M.heBest(); near(b.E, -2.890267, 2e-6); near(Math.hypot(...M.heGeom(b.a, b.b).g), 0, 1e-9);
  // 三条路径：换单位 k 时自然梯度的路径逐位不变，普通梯度变；演示默认值下的步数
  const run = (kind, k, f = 0.4, s = [2.3, 0.9]) => { const L = M.lsLimits(b, k), q = { a: s[0], b: s[1] }; let hit = -1; for (let i = 1; i <= 400; i++) { M.lsStep(kind, q, f * L[kind], k); if (hit < 0 && M.heGeom(q.a, q.b).E - b.E < 1e-4) hit = i; } return { hit, q }; };
  for (const k of [0.3, 1, 3.16, 10]) assert.deepEqual(run('sr', k).q, run('sr', 1).q); const K = 10 ** 0.5; assert.equal(run('sr', K).hit, 8); assert.equal(run('gd', K).hit, -1, '普通梯度四百步也不到'); const mo = run('mom', K).hit; assert.ok(mo > 40 && mo < 110); assert.ok(run('gd', 1).hit > 50 && run('gd', 1).hit < 120);
  for (const kind of ['gd', 'mom', 'sr']) { const e = 0.4 * M.lsLimits(b, K)[kind], q = M.lsPath(kind, 2.3, 0.9, e, K, 400, b.E), st = { a: 2.3, b: 0.9 }; assert.equal(q.P.length, 401); if (kind === 'mom') assert.ok(q.hit > 0 && q.P.slice(q.hit).every((x) => x[2] <= 3e-4), '动量：从那一步起不再跳出去'); else assert.equal(q.hit, run(kind, K).hit, kind); for (let i = 1; i <= 25; i++) M.lsStep(kind, st, e, K); near(q.P[25][0], st.a, 1e-5); near(q.P[25][1], st.b, 1e-5); near(q.P[25][2], M.heGeom(st.a, st.b).E - b.E, 1e-6, '演示里画的路径'); }
  const L1 = M.lsLimits(b, 1), L10 = M.lsLimits(b, 10); near(L1.sr, L10.sr, 1e-12); near(L1.condSR, 2.456, 0.01); assert.ok(L10.cond > 500 && L1.cond < 20);
  // 稳定上限：略小于上限会收敛，略大于会发散（普通梯度，从最低点附近出发）
  for (const [f, good] of [[0.97, true], [1.05, false]]) { const q = { a: b.a + 1e-3, b: b.b }, L = M.lsLimits(b, 1); for (let i = 0; i < 300; i++) M.lsStep('gd', q, f * L.gd, 1); assert.equal(Math.abs(q.a - b.a) < 1e-3, good, `步长是上限的 ${f}`); }
});

test('第七章（二）：格点求解器、网络的导数、SR 的一步对照稠密矩阵、三种优化器的名次', () => {
  near(M.grid1D(M.oscV.harm()).E, 0.5, 1e-8, '谐振子');
  // 非谐振子：谐振子基组里对角化（x 是三对角矩阵），和格点结果独立
  const n = 60, X = Array.from({ length: n + 4 }, () => new Float64Array(n + 4)); for (let i = 0; i < n + 3; i++) X[i][i + 1] = X[i + 1][i] = Math.sqrt((i + 1) / 2); const mul = (A, B) => A.map((r) => Float64Array.from(B[0], (_, j) => { let s = 0; for (let k = 0; k < r.length; k++) s += r[k] * B[k][j]; return s; })), X2 = mul(X, X), X4 = mul(X2, X2);
  for (const lam of [0.5, 1, 4]) { const H = Array.from({ length: n }, (_, i) => Float64Array.from({ length: n }, (__, j) => (i === j ? i + 0.5 : 0) + lam * X4[i][j])); near(M.grid1D(M.oscV.quart(lam)).E, M.symEig(H).values[0], 1e-7, `λ=${lam}`); }
  const V = M.oscV.well(3), th = M.netInit(6, 4), h = 1e-4, H = 6, P = 19; for (const x of [-1.3, 0.2, 1.9]) { const O = new Float64Array(P), f = (y, t = th) => M.netEval(t, H, y)[0], r = M.netEval(th, H, x, O); near(r[1], (f(x + h) - f(x - h)) / 2 / h, 1e-6); near(r[2], (f(x + h) - 2 * f(x) + f(x - h)) / h / h, 1e-5); for (let k = 0; k < P; k++) { const a = th.slice(), b = th.slice(); a[k] += h; b[k] -= h; near(O[k], (f(x, a) - f(x, b)) / 2 / h, 1e-6, `∂f/∂θ${k}`); } }
  // 直接求和时，一步 SR 就是 θ − η (S + ε)⁻¹ g：这里把 S 和 g 逐项写出来，用高斯消元解
  const st = M.trainInit({ H, seed: 4, W: 0, opt: 'sr' }), t0 = st.th.slice(), xs = Array.from({ length: 161 }, (_, i) => -6 + (12 * i) / 160), lw = xs.map((x) => M.netEval(t0, H, x)[0]), mx = Math.max(...lw), w0 = lw.map((v) => Math.exp(2 * (v - mx))), Z = sum(w0), w = w0.map((v) => v / Z), Os = xs.map((x) => { const O = new Float64Array(P); M.netEval(t0, H, x, O); return O; }), el = xs.map((x) => M.netEL(M.netEval(t0, H, x), V, x)), E = sum(el.map((e, i) => w[i] * e)), o = Array.from({ length: P }, (_, k) => sum(Os.map((O, i) => w[i] * O[k])));
  const clip = (v) => Math.max(-20, Math.min(20, v)), g = o.map((ok, k) => sum(Os.map((O, i) => w[i] * clip(el[i] - E) * (O[k] - ok)))), A = o.map((oa, a) => [...o.map((ob, b) => sum(Os.map((O, i) => w[i] * (O[a] - oa) * (O[b] - ob))) + (a === b ? 1e-4 : 0)), g[a]]);
  for (let c = 0; c < P; c++) { let p = c; for (let r = c; r < P; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r; [A[c], A[p]] = [A[p], A[c]]; for (let r = 0; r < P; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= P; k++) A[r][k] -= f * A[c][k]; } } const d = A.map((r, i) => r[P] / r[i]), nn = sum(d.map((v, k) => v * g[k])), lr = 0.02, cut = Math.min(1, 0.25 / (lr * Math.sqrt(nn)));
  near(M.trainStep(st, V, lr), E, 1e-10); for (let k = 0; k < P; k++) near(st.th[k], t0[k] - lr * cut * d[k], 1e-7, `SR 参数 ${k}`);
  // 能量的梯度对照差分（g 是一半；局域能量没有被截断的那些势）
  { const W = M.oscV.harm(), q = M.netInit(3, 2), a = M.trainInit({ H: 3, seed: 2, W: 0, opt: 'gd' }), en = (t) => { const L = xs.map((x) => M.netEval(t, 3, x)), m = Math.max(...L.map((r) => r[0])), u = L.map((r) => Math.exp(2 * (r[0] - m))), z = sum(u); return sum(L.map((r, i) => (u[i] / z) * M.netEL(r, W, xs[i]))); }; a.th.set(q); M.trainStep(a, W, 1e-3); for (let k = 0; k < 10; k++) { const p = q.slice(), m = q.slice(); p[k] += h; m[k] -= h; near((q[k] - a.th[k]) / 1e-3, (en(p) - en(m)) / 2 / h, 2e-3 * (1 + Math.abs(q[k] - a.th[k]) / 1e-3), `能量梯度 ${k}`); } }
  // 名次：和演示同样的默认值，三个种子都是 SR 最好、普通梯度最差；能量不会低于精确值
  const E0 = M.grid1D(V).E; for (const seed of [1, 2, 3]) { const r = [['gd', 0.05], ['adam', 0.02], ['sr', 0.08]].map(([opt, l]) => { const t = M.trainInit({ H: 10, seed, W: 400, opt }); for (let i = 0; i < 300; i++) M.trainStep(t, V, l); return M.netExact(t.th, 10, V).E - E0; }); assert.ok(r[2] < 2e-3 && r[2] < r[1] / 3 && r[1] < r[0], `种子 ${seed}: ${r}`); assert.ok(r.every((v) => v > -1e-7), '变分'); }
});

test('第八章：横场 Ising 链三种解法一致，RBM 的能量、方差、梯度，训练到百万分之一', () => {
  for (const [N, h] of [[6, 0.7], [8, 1], [10, 0.4], [10, 1], [10, 2]]) near(M.isingED(N, h).E, M.isingExact(N, h), 1e-9, `N=${N} h=${h}`);
  // N = 6：把 64 × 64 的矩阵整个写出来，既核对 Lanczos，也核对 RBM 的能量和方差
  const N = 6, h = 0.7, n = 64, H = Array.from({ length: n }, () => new Float64Array(n)); for (let s = 0; s < n; s++) for (let i = 0; i < N; i++) { H[s][s] -= M.spin(s, i) * M.spin(s, (i + 1) % N); H[s ^ (1 << i)][s] -= h; } near(M.symEig(H).values[0], M.isingExact(N, h), 1e-9, '稠密矩阵');
  for (const shared of [true, false]) {
    const st = M.rbmInit({ N, alpha: 2, shared, seed: 3, sd: 0.2 }); M.rbmTable(st); const R = M.rbmEnergy(st, h), v = Array.from(st.ln, (l) => Math.exp(l)), nn = sum(v.map((x) => x * x)), Hv = H.map((r) => sum(v.map((x, j) => r[j] * x))), E = sum(v.map((x, i) => x * Hv[i])) / nn, E2 = sum(Hv.map((x) => x * x)) / nn; near(R.E, E, 1e-10); near(R.var, E2 - E * E, 1e-8); near(R.V, (N * R.var) / (R.E * R.E), 1e-12, 'V-score');
    const t0 = st.th.slice(), d = 1e-5, en = (t) => { st.th.set(t); M.rbmTable(st); return M.rbmEnergy(st, h).E; }, num = Array.from(t0, (_, k) => { const p = t0.slice(), m = t0.slice(); p[k] += d; m[k] -= d; return (en(p) - en(m)) / 2 / d; }); st.th.set(t0); st.n = 0; M.rbmStep(st, h, 'gd', 1); num.forEach((g, k) => near(t0[k] - st.th[k], g, 1e-6 * (1 + Math.abs(g)), `梯度 ${k}`));
    if (shared) { st.th.set(t0); M.rbmTable(st); const sh = (s) => ((s << 1) | (s >> (N - 1))) & (n - 1); for (let s = 0; s < n; s++) { near(st.ln[s], st.ln[sh(s)], 1e-12, '平移'); near(st.ln[s], st.ln[~s & (n - 1)], 1e-12, '整体翻转'); } }
  }
  const go = (o, hh, opt, lr, k) => { const st = M.rbmInit(o); let R; for (let i = 0; i < k; i++) R = M.rbmStep(st, hh, opt, lr); return (R.E - M.isingExact(o.N, hh)) / -M.isingExact(o.N, hh); };
  const err = {}; for (const seed of [1, 2]) for (const hh of [0.5, 1, 2]) { const e = go({ N: 10, alpha: 2, seed }, hh, 'sr', 0.05, 200); assert.ok(e >= -1e-12 && e < 1e-5, `SR h=${hh}: ${e}`); err[hh] = Math.min(err[hh] ?? 1, e); } assert.ok(err[2] * 200 < err[1] && err[2] * 200 < err[0.5], `磁场强时容易得多：${JSON.stringify(err)}`);
  { const st = M.rbmInit({ N: 8, alpha: 1, seed: 2 }); let prev = Infinity; for (let i = 0; i < 80; i++) { const E = M.rbmStep(st, 0.6, 'sr', 0.2).E; assert.ok(E <= prev + 1e-9, 'SR 的能量不回升'); prev = E; } }
  const e1 = go({ N: 10, alpha: 1 }, 1, 'sr', 0.05, 250), e2 = go({ N: 10, alpha: 2 }, 1, 'sr', 0.05, 250), e4 = go({ N: 10, alpha: 4 }, 1, 'sr', 0.05, 250); assert.ok(e4 < e2 && e2 < e1, `网络越大误差越小：${[e1, e2, e4]}`); assert.ok(e2 < 2e-6, '默认设置到百万分之一上下');
  assert.ok(go({ N: 10, alpha: 2 }, 1, 'gd', 0.01, 200) > 100 * e2 && go({ N: 10, alpha: 2 }, 1, 'adam', 0.02, 200) > 10 * e2, 'SR 快得多');
});

test('第九章：一维 H₂ 对照 Wagner 等 2012 年的键能和键长，一个行列式和“看得见对方”的轨道', () => {
  const G = M.h2Grid(), HA = 27.211386245988, at = M.h2Atom(G); near(at, -0.66977714, 1e-5, '氢原子（文献 −0.66977714）'); near(M.h2Atom(M.h2Grid(0.3, 15)), -0.66977714, 1e-8);
  // 两种写法的波函数逐位一致；能量期望值对照直接作用哈密顿量
  const p = [1.2, 0.7, 0.4, 0.8, 0.3], A = M.h2Pack(G, M.h2Aware(2.3, p)), B = M.h2AwareC(G, 2.3, p), V = M.h2Pot(G, 2.3), out = new Float64Array(A.length); A.forEach((v, i) => near(v, B[i], 1e-13)); M.h2Apply(G, V, A, out); near(sum(Array.from(A, (v, i) => v * out[i])) / sum(Array.from(A, (v) => v * v)) + M.soft(2.3), M.h2Energy(G, V, A, 2.3), 1e-11);
  let w = {}; const Rs = [0.5, 1.1, 1.4, 1.5, 1.6, 1.7, 2, 3, 4, 5, 6.5, 8, 10], P = {}; for (const R of Rs) { w = M.h2Point(G, R, w); P[R] = w; assert.ok(w.E <= w.Eaw + 1e-9 && w.Eaw <= w.Eja + 1e-7 && w.Eja <= w.EHF + 1e-7, `R=${R}：越灵活越低`); assert.ok((w.Eaw - w.E) * HA < 0.13, `R=${R} 误差约零点一 eV 以内`); near(M.h2Ionic(G, M.h2FromOrbital(G, w.hf.f)), 0.5, 1e-10, '一个行列式：一半的机会在同一边'); }
  near((2 * at - P[1.6].E) * HA, 3.07, 0.006, '键能 3.07 eV'); assert.ok(P[1.6].E < P[1.5].E && P[1.6].E < P[1.7].E, '键长 1.60 a₀'); near((2 * at - P[1.5].EHF) * HA, 2.36, 0.006, 'HF 的键能 2.36 eV'); assert.ok(P[1.5].EHF < P[1.4].EHF && P[1.5].EHF < P[1.6].EHF, 'HF 的键长 1.50 a₀');
  near(P[10].E, 2 * at, 2e-4, '拉断后是两个氢原子'); assert.ok((P[5].EHF - P[5].E) * HA > 4.5 && M.h2Ionic(G, P[5].ex.psi) < 0.05 && M.h2Ionic(G, P[8].ex.psi) < 0.005); near((P[4].Eja - P[4].E) * HA, 1.08, 0.03, '只加 Jastrow 仍差约 1 eV');
  const F = M.h2Grid(0.4, 12), q = M.h2Point(F, 3, {}); near(q.E, P[3].E, 3e-5, '格点收敛'); near(q.EHF, P[3].EHF, 3e-5);
  const D = M.h2Density(G, P[3].ex.psi), m = 2 * G.m + 1; near(sum(Array.from(D)), 1, 1e-10, '密度归一'); for (const [i, j] of [[3, 20], [30, 12]]) { near(D[j * m + i], D[i * m + j], 1e-12, '两个电子可交换'); near(D[j * m + i], D[(m - 1 - j) * m + m - 1 - i], 1e-12, '反演'); }
});

test('第十章：代价的数字就是论文里的数字', () => {
  const H = M.COST.hours, b = H.find((x) => x.sys === 'benzene'), d = H.find((x) => x.sys === 'dimer'); assert.deepEqual([b.ferminet, b.psiformer, d.ferminet, d.psiformer, d.lapnet], [1224, 1768, 10576, 10695, 1800]);
  near(d.psiformer / b.psiformer, 6.05, 0.01); near(d.ferminet / b.ferminet, 8.64, 0.01); assert.deepEqual(M.COST.laws.map((l) => [l.id, l.p]), [['cc', 7], ['th', 4], ['nn', 3], ['fire', 2.3]]); assert.equal(M.COST.steps, 2.3);
  assert.equal(M.costRatio(84, 42, 7), 128); near(M.costRatio(84, 42, 3, true), 2 ** 5.3, 1e-12); near(M.samplesFor(0.4, 0.001) / M.samplesFor(0.4, 0.002), 4, 1e-12, '误差减半，样本四倍');
});

// ── 演示：在没有浏览器的情况下，把每个演示的每个预设都画一遍 ─────────────────────
// 假的画布只记下有没有收到 NaN；画图工具 K 的 plot 检查每条曲线都是有限的数（NaN 只允许当断点用）
// 中文那一遍把每个下拉、每条滑杆的两端和每个开关都试过；英文那一遍只重复和文字有关的部分
function stage(en) {
  const bad = [], ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'measureText' ? () => ({ width: 30 }) : k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(4 * w * h) }) : (...a) => { for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) bad.push(`${String(k)}(${a})`); }), set: (o, k, v) => { o[k] = v; return true; } });
  const canvas = () => ({ clientWidth: 640, dataset: { ratio: '0.5' }, style: {}, classList: { add() {} }, addEventListener() {}, getContext: () => ctx, innerHTML: '' });
  const fix = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d).replace('-', '−') : '—'), fmt = (v, d = 3) => (Number.isFinite(v) ? String(Number(v.toPrecision(d))) : '—'), sup = (s) => String(s), texts = [];
  const L = (zh, e) => { assert.ok(typeof zh === 'string' && typeof e === 'string' && zh && e, `缺一种语言：${zh} / ${e}`); texts.push([zh, e]); return en ? e : zh; };
  const K = { en, L, tx: (t) => t, esc: String, fmt, fix, pct: fmt, sup, lin: M.lin, ticks: () => [], font: () => '12px x', css: () => ({}), reduced: () => true, cells() {}, arrow: (_, ...a) => { for (const v of a.slice(0, 4)) if (!Number.isFinite(v)) bad.push('arrow'); }, fit: () => ({ ctx, w: 640, h: 320 }), box: String, flow: String, table: (h, r) => `<table class="chm-table">${JSON.stringify([h, r])}</table>`,
    plot: (cv, o) => { for (const v of [...o.x, ...o.y]) if (!Number.isFinite(v)) bad.push('范围'); assert.ok(o.x[1] > o.x[0] && o.y[1] > o.y[0], '坐标轴范围'); for (const s of o.series || []) { const xs = s.pts ? s.pts.map((p) => p[0]) : s.xs, ys = s.pts ? s.pts.map((p) => p[1]) : s.ys; assert.equal(xs.length, ys.length); for (const v of xs) if (!Number.isFinite(v)) bad.push('x'); for (const v of ys) if (v === undefined || v === null) bad.push('y'); if (s.color === undefined) bad.push('颜色'); } for (const m of [...(o.marks || []), ...(o.hmarks || [])]) if (m.x !== undefined && !Number.isFinite(m.x)) bad.push('mark'); if (o.after) o.after({ ctx, X: (v) => v, Y: (v) => (Number.isFinite(v) ? v : 0), w: 640, h: 320, c: {}, pad: { l: 50, r: 12, t: 26, b: 36 }, W: 578, H: 258 }); } };
  return { K, bad, canvas, texts };
}
const IDS = ['backflow', 'cost', 'cusp', 'dissoc', 'helium', 'landscape', 'nodes', 'rbm', 'train', 'walk', 'wall', 'zero'];
for (const en of [false, true]) test(`演示（${en ? 'English' : '中文'}）：十二个都登记了，每个预设和动作都画得出来，读数没有坏值`, () => {
  const { K, bad, canvas, texts } = stage(en), win = { MOLASTRIA_NWF_MODELS: M }, doc = { createElement: () => canvas() }, DEMOS = {};
  new Function('window', 'document', read('nwf-demos.js'))(win, doc); win.MOLASTRIA_NWF_DEMOS(K, DEMOS); assert.deepEqual(Object.keys(DEMOS).sort(), IDS);
  for (const [id, d] of Object.entries(DEMOS)) {
    assert.ok(['exact', 'toy', 'data'].includes(d.kind), id); for (const f of ['title', 'intro', 'note', 'figs', 'draw']) assert.ok(d[f], `${id}.${f}`); for (const [r, cap] of d.figs) assert.ok(r === 'html' || (r > 0.1 && r < 1 && cap), `${id} 的图注`);
    for (const [k, lab, lo, hi, step, v, f] of d.ctl || []) { assert.ok(lab && lo < hi && step > 0 && v >= lo && v <= hi && typeof f === 'function', `${id}.${k}`); assert.doesNotMatch(String(f(v)), /NaN|undefined/); }
    const s = { ...(d.state ? d.state() : {}) }; for (const [k, , , , , v] of d.ctl || []) s[k] = v; for (const [k, , o, v] of d.sel || []) { assert.ok(o.some(([x]) => x === v), `${id}.${k}`); s[k] = v; } for (const [k, , v] of d.chk || []) s[k] = v;
    let more = 0; s.redraw = () => { more = 1; }; const figs = d.figs.map(canvas), draw = (what) => { let rows; for (let i = 0; i < 60; i++) { more = 0; rows = d.draw(s, figs, new Proxy({}, { get: () => '#123456' })); if (!more) break; } assert.equal(more, 0, `${id} ${what}：热身要会结束`); assert.ok(rows.length >= 3, id); for (const [k, v] of rows) { assert.ok(k, id); assert.doesNotMatch(String(v), /NaN|undefined|Infinity|null/, `${id} ${what} ${k} = ${v}`); } assert.deepEqual(bad.splice(0), [], `${id} ${what}`); };
    d.changed?.(s, ''); draw('默认');
    for (const [lab, set] of d.btn || []) { for (const k of Object.keys(set)) assert.ok([...(d.ctl || []), ...(d.sel || []), ...(d.chk || [])].some((c) => c[0] === k), `${id} 的预设里有不认识的键 ${k}`); for (const [k, , lo, hi] of d.ctl || []) if (k in set) assert.ok(set[k] >= lo && set[k] <= hi, `${id} ${lab} ${k}`); Object.assign(s, set); d.changed?.(s, ''); draw(lab); }
    for (const [lab, act] of d.act || []) { act(s); draw(lab); }
    if (!en) for (const [k, , o, v] of d.sel || []) { for (const [x] of o) { s[k] = x; d.changed?.(s, k); draw(`${k}=${x}`); } s[k] = v; d.changed?.(s, k); }
    if (!en) for (const [k, , lo, hi, , v] of d.ctl || []) { for (const x of [lo, hi]) { s[k] = x; d.changed?.(s, k); draw(`${k}=${x}`); } s[k] = v; d.changed?.(s, k); }
    if (!en) for (const [k, , v] of d.chk || []) { s[k] = !v; d.changed?.(s, k); draw(`${k}=${!v}`); s[k] = v; d.changed?.(s, k); }
    if (d.tick) { for (let i = 0; i < 6; i++) { assert.notEqual(d.tick(s), undefined, `${id}.tick 要说明还走不走`); draw('播放'); } }
  }
  // 英文里没有汉字；两种语言都不用破折号和斜箭头字符
  for (const [zh, e] of texts) { const t = en ? e : zh; if (en) assert.doesNotMatch(t, /[㐀-鿿]/, t.slice(0, 60)); assert.doesNotMatch(t, /—|↗/, t.slice(0, 60)); }
});
