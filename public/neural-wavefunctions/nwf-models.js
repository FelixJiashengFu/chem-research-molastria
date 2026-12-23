'use strict';
// 神经网络波函数（/neural-wavefunctions/）演示背后的数学：纯函数，没有 DOM。tools/nwf-models-test.mjs 对照解析解、独立的数值积分和文献数值测这里的函数。
// 页面里 nwf-demos.js 经 window.MOLASTRIA_NWF_MODELS 拿到它们；在 node 里直接载入时挂在 globalThis 上。
// 除非另外说明，全部用原子单位：长度 a₀，能量 Eh（hartree），ħ = m = e = 1。随机数都由种子决定，同一个种子得到同一串结果。
// 按章：网格的指数墙和 FermiNet 的参数个数、Metropolis 游走和分块误差（径向转移矩阵给出精确的自相关时间）、氢原子的局域能量和零方差、
// 氦的尖点和 Slater–Jastrow 变分蒙特卡洛（s、t、u 坐标的求积当参照）、二维谐振势里的行列式和节面、回流、两参数的变分地形和自然梯度、
// 一维振子的神经网络波函数、横场 Ising 链的受限玻尔兹曼机、一维软库仑 H₂ 的断键、论文里的代价。
(() => {
  const TAU = 2 * Math.PI, LN10 = Math.LN10;

  // ── 数值工具 ──────────────────────────────────────────────────────
  // 随机数（mulberry32）：返回 [0, 1) 上的均匀随机数发生器；gaussian(rand) 再变成标准正态
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function gaussian(rand) {
    let spare = 0, has = false;
    return () => {
      if (has) { has = false; return spare; }
      const r = Math.sqrt(-2 * Math.log(1 - rand())), a = TAU * rand();
      spare = r * Math.sin(a); has = true;
      return r * Math.cos(a);
    };
  }
  const lin = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
  const mean = (a) => { let s = 0; for (const x of a) s += x; return s / a.length; };
  function variance(a) { const m = mean(a); let s = 0; for (const x of a) s += (x - m) ** 2; return s / a.length; }
  function trapz(xs, ys) { let s = 0; for (let i = 1; i < xs.length; i++) s += 0.5 * (xs[i] - xs[i - 1]) * (ys[i] + ys[i - 1]); return s; }
  // ln Γ(x)（Lanczos，g = 7）
  const LZ = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  function lnGamma(x) {
    if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x);
    x -= 1; let a = LZ[0]; const t = x + 7.5;
    for (let i = 1; i < 9; i++) a += LZ[i] / (x + i);
    return 0.5 * Math.log(TAU) + (x + 0.5) * Math.log(t) - t + Math.log(a);
  }
  // Gauss–Legendre 求积，区间 (0, 1)；Gauss–Laguerre 求积，∫₀^∞ e^{−x} f(x) dx。节点用 Newton 法求，算过的存起来
  const quadCache = {};
  function legendre(n) {
    const key = `P${n}`;
    if (quadCache[key]) return quadCache[key];
    const x = new Float64Array(n), w = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5)), pp = 1;
      for (let it = 0; it < 100; it++) {
        let p1 = 1, p2 = 0;
        for (let j = 0; j < n; j++) { const p3 = p2; p2 = p1; p1 = ((2 * j + 1) * z * p2 - j * p3) / (j + 1); }
        pp = (n * (z * p1 - p2)) / (z * z - 1);
        const dz = p1 / pp; z -= dz;
        if (Math.abs(dz) < 1e-15) break;
      }
      x[n - 1 - i] = 0.5 * (1 + z); w[n - 1 - i] = 1 / ((1 - z * z) * pp * pp);
    }
    return (quadCache[key] = { x, w });
  }
  function laguerre(n) {
    const key = `L${n}`;
    if (quadCache[key]) return quadCache[key];
    // 三对角 Jacobi 矩阵（Golub–Welsch）：对角 2i + 1，次对角 i + 1；本征值是节点，本征向量首分量的平方是权重
    const T = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => (i === j ? 2 * i + 1 : Math.abs(i - j) === 1 ? Math.min(i, j) + 1 : 0)));
    const { values } = symEig(T), x = new Float64Array(n), w = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let z = values[i];
      for (let it = 0; it < 4; it++) { let p1 = 1, p2 = 0; for (let j = 0; j < n; j++) { const p3 = p2; p2 = p1; p1 = ((2 * j + 1 - z) * p2 - j * p3) / (j + 1); } const pp = (n * (p1 - p2)) / z; z -= p1 / pp; }
      // 权重 x / ((n + 1)² L_{n+1}(x)²)
      let p1 = 1, p2 = 0; for (let j = 0; j <= n; j++) { const p3 = p2; p2 = p1; p1 = ((2 * j + 1 - z) * p2 - j * p3) / (j + 1); }
      x[i] = z; w[i] = z / ((n + 1) ** 2 * p1 * p1);
    }
    return (quadCache[key] = { x, w });
  }
  // 对称矩阵的本征值和本征向量（Jacobi 旋转）：values 从小到大，vectors[k] 是第 k 个本征向量。只用在小矩阵上
  function symEig(A0) {
    const n = A0.length, A = A0.map((r) => Float64Array.from(r)), V = A.map((_, i) => Float64Array.from({ length: n }, (__, j) => (i === j ? 1 : 0)));
    for (let sweep = 0; sweep < 100; sweep++) {
      let off = 0, dia = 0;
      for (let p = 0; p < n; p++) { dia += A[p][p] * A[p][p]; for (let q = p + 1; q < n; q++) off += A[p][q] * A[p][q]; }
      if (off <= 1e-28 * (dia + off) || off < 1e-300) break;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
        const apq = A[p][q];
        if (Math.abs(apq) < 1e-300) continue;
        const th = (A[q][q] - A[p][p]) / (2 * apq), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) { const a = A[k][p], b = A[k][q]; A[k][p] = c * a - s * b; A[k][q] = s * a + c * b; }
        const Ap = A[p], Aq = A[q], Vp = V[p], Vq = V[q];
        for (let k = 0; k < n; k++) { const a = Ap[k], b = Aq[k]; Ap[k] = c * a - s * b; Aq[k] = s * a + c * b; }
        for (let k = 0; k < n; k++) { const a = Vp[k], b = Vq[k]; Vp[k] = c * a - s * b; Vq[k] = s * a + c * b; }
      }
    }
    const idx = Array.from({ length: n }, (_, i) => i).sort((i, j) => A[i][i] - A[j][j]);
    return { values: idx.map((i) => A[i][i]), vectors: idx.map((i) => Array.from(V[i])) };
  }
  // 解对称正定方程 (A + ε·对角)x = b（Cholesky，A 按行存成一维数组，不改动 A 和 b）。对角上另加一点相对的位移，参数几乎冗余时也解得动
  function solveSPD(A, b, n, eps = 0, rel = 0) {
    const L = new Float64Array(n * n), x = new Float64Array(n);
    for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
      let s = A[i * n + j];
      if (i === j) s += eps + rel * A[i * n + i];
      for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
      L[i * n + j] = i === j ? Math.sqrt(Math.max(s, 1e-300)) : s / L[j * n + j];
    }
    for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i * n + k] * x[k]; x[i] = s / L[i * n + i]; }
    for (let i = n - 1; i >= 0; i--) { let s = x[i]; for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k]; x[i] = s / L[i * n + i]; }
    return x;
  }
  // 对称三对角矩阵（对角 d，次对角 e）最低的本征值和本征向量：Sturm 序列二分，再用反幂法（位移略低于本征值，矩阵正定，不用选主元）
  function tridiagLow(d, e) {
    const n = d.length, below = (x) => { let c = 0, q = 1; for (let i = 0; i < n; i++) { q = d[i] - x - (i ? (e[i - 1] * e[i - 1]) / q : 0); if (q === 0) q = 1e-300; if (q < 0) c++; } return c; };
    let lo = Infinity, hi = Infinity; for (let i = 0; i < n; i++) { const r = (i ? Math.abs(e[i - 1]) : 0) + (i < n - 1 ? Math.abs(e[i]) : 0); lo = Math.min(lo, d[i] - r); hi = Math.min(hi, d[i]); }
    hi += 1e-12 * (1 + Math.abs(hi));
    for (let it = 0; it < 80 && hi - lo > 1e-14 * (1 + Math.abs(hi)); it++) { const x = 0.5 * (lo + hi); if (below(x)) hi = x; else lo = x; }
    const s = lo - 1e-11 * (1 + Math.abs(lo)), c = new Float64Array(n), q = new Float64Array(n); let v = new Float64Array(n).fill(1);
    for (let i = 0; i < n; i++) { q[i] = d[i] - s - (i ? e[i - 1] * c[i - 1] : 0); if (i < n - 1) c[i] = e[i] / q[i]; }
    for (let it = 0; it < 4; it++) {
      for (let i = 0; i < n; i++) v[i] = (v[i] - (i ? e[i - 1] * v[i - 1] : 0)) / q[i];
      for (let i = n - 2; i >= 0; i--) v[i] -= c[i] * v[i + 1];
      let m = 0; for (const z of v) m += z * z; m = 1 / Math.sqrt(m); for (let i = 0; i < n; i++) v[i] *= m;
    }
    return { E: 0.5 * (lo + hi), v };
  }
  // 行列式（部分选主元的 LU；A 是按行存的 n × n，会被改写）
  function detLU(A, n) {
    let d = 1;
    for (let c = 0; c < n; c++) {
      let p = c, m = Math.abs(A[c * n + c]);
      for (let r = c + 1; r < n; r++) { const v = Math.abs(A[r * n + c]); if (v > m) { m = v; p = r; } }
      if (m === 0) return 0;
      if (p !== c) { d = -d; for (let k = c; k < n; k++) { const t = A[p * n + k]; A[p * n + k] = A[c * n + k]; A[c * n + k] = t; } }
      const iv = 1 / A[c * n + c]; d *= A[c * n + c];
      for (let r = c + 1; r < n; r++) { const f = A[r * n + c] * iv; if (f !== 0) for (let k = c + 1; k < n; k++) A[r * n + k] -= f * A[c * n + k]; }
    }
    return d;
  }
  // 等值线（marching squares）：f 按行存 nx × ny 个格点的值，返回一段段 [x0, y0, x1, y1]，坐标是格点下标
  function isoLines(f, nx, ny, level = 0) {
    const out = [], at = (i, j) => f[j * nx + i] - level, cut = (a, b) => a / (a - b);
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1), p = [];
      if (!(Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(c) && Number.isFinite(d))) continue;
      if ((a < 0) !== (b < 0)) p.push([i + cut(a, b), j]);
      if ((b < 0) !== (c < 0)) p.push([i + 1, j + cut(b, c)]);
      if ((c < 0) !== (d < 0)) p.push([i + 1 - cut(c, d), j + 1]);
      if ((d < 0) !== (a < 0)) p.push([i, j + 1 - cut(d, a)]);
      if (p.length === 2) out.push([p[0][0], p[0][1], p[1][0], p[1][1]]);
      else if (p.length === 4) { const m = (a + b + c + d) / 4, k = (m < 0) === (a < 0) ? [0, 1, 2, 3] : [0, 3, 1, 2]; out.push([p[k[0]][0], p[k[0]][1], p[k[1]][0], p[k[1]][1]], [p[k[2]][0], p[k[2]][1], p[k[3]][0], p[k[3]][1]]); }
    }
    return out;
  }

  // ── 第一章 指数墙 ────────────────────────────────────────────────
  // 全部返回以 10 为底的对数：真的数大到 10¹⁰⁰ 以上
  const lgGrid = (N, G) => 3 * N * Math.log10(G); // N 个电子、每个坐标轴 G 个点：G^{3N}
  // 组合数 C(M, k) 的对数，M 可以大到 10⁶ 以上
  function lgBinom(M, k) { if (k < 0 || k > M) return -Infinity; let s = 0; for (let i = 0; i < k; i++) s += Math.log10((M - i) / (k - i)); return s; }
  // 反对称波函数在同一张网格上独立的数的个数 C(G³, N↑) C(G³, N↓)；也就是用 G³ 个轨道做全组态相互作用（full CI）的行列式个数
  const lgFCI = (M, nUp, nDn) => lgBinom(M, nUp) + lgBinom(M, nDn);
  const lgGridFermi = (N, G) => lgFCI(G ** 3, Math.ceil(N / 2), Math.floor(N / 2));
  // FermiNet 的参数个数：Pfau 等 2020 年表 4 的形状（L 层，单电子流宽 n1，双电子流宽 n2，nk 个行列式）。
  // 和 von Glehn 等 2022 年（Psiformer 论文）表 7 里 [43] 那一列逐个对得上：最后一层双电子流、轨道层的偏置和行列式的权重不计
  function ferminetParams(Na, Ne, { L = 4, n1 = 256, n2 = 32, nk = 16 } = {}) {
    let p = n1 * (3 * 4 * Na + 2 * 4) + n1; // 第一层：每个电子的输入是到每个核的向量和距离（4 Na 个数），每对电子 4 个数
    p += (L - 1) * (n1 * (3 * n1 + 2 * n2) + n1);
    p += n2 * 4 + n2 + (L - 2) * (n2 * n2 + n2);
    p += Ne * nk * n1 + 10 * nk * Na * Ne; // 轨道层；指数包络：每个核一个权重和一个 3 × 3 矩阵
    return p;
  }
  // 地球上有多少个原子：质量 × 整个地球的元素质量分数 ÷ 原子量；质量和质量分数（表 1）都取自 Wang、Lineweaver、Ireland 2018 年的论文
  const EARTH = {
    kg: 5.9722e24,
    wt: { O: 30.8, Fe: 31.2, Si: 16.0, Mg: 15.1, Ni: 1.77, Ca: 1.67, Al: 1.54, S: 0.6096, Cr: 0.3883, C: 0.2648, Na: 0.2201, P: 0.0957, H: 0.0258 },
    A: { O: 15.999, Fe: 55.845, Si: 28.085, Mg: 24.305, Ni: 58.693, Ca: 40.078, Al: 26.982, S: 32.06, Cr: 51.996, C: 12.011, Na: 22.990, P: 30.974, H: 1.008 },
  };
  const earthAtoms = () => { let mol = 0; for (const k in EARTH.wt) mol += (EARTH.wt[k] / 100) * (EARTH.kg * 1000) / EARTH.A[k]; return mol * 6.02214076e23; };
  // 每轴 G 个点时，第几个电子让网格的点数超过 10^lg
  const wallAt = (G, lg) => Math.floor(lg / (3 * Math.log10(G))) + 1;

  // ── 第二章 Metropolis 游走 ───────────────────────────────────────
  // 氢原子试探函数 ψ = e^{−αr}：局域能量 E_L = −α²/2 + (α − 1)/r，精确的平均 α²/2 − α，方差 α²(α − 1)²
  const hEL = (r, a) => -0.5 * a * a + (a - 1) / r;
  const hE = (a) => 0.5 * a * a - a;
  const hVar = (a) => a * a * (a - 1) ** 2;
  // W 个走子从同一个点出发，每一步各向同性的正态提议（每个坐标的标准差是 step），按 |ψ′/ψ|² 接受
  function walkInit({ W = 100, alpha = 0.8, step = 1, seed = 1, start = [3, 0, 0] } = {}) {
    const rand = rng(seed), st = { W, alpha, step, rand, gauss: gaussian(rand), x: new Float64Array(3 * W), n: 0, acc: 0, tot: 0, series: [], trail: [] };
    for (let i = 0; i < W; i++) for (let k = 0; k < 3; k++) st.x[3 * i + k] = start[k];
    return st;
  }
  // 走一步（每个走子各提议一次），返回这一步里全部走子局域能量的平均；record = false 时只走不记
  function walkStep(st, record = true) {
    const { x, W, alpha, step, rand, gauss } = st; let e = 0, a = 0;
    for (let i = 0; i < W; i++) {
      const o = 3 * i, X = x[o] + step * gauss(), Y = x[o + 1] + step * gauss(), Z = x[o + 2] + step * gauss();
      const r0 = Math.sqrt(x[o] * x[o] + x[o + 1] * x[o + 1] + x[o + 2] * x[o + 2]), r1 = Math.sqrt(X * X + Y * Y + Z * Z);
      let r = r0;
      if (r1 <= r0 || rand() < Math.exp(-2 * alpha * (r1 - r0))) { x[o] = X; x[o + 1] = Y; x[o + 2] = Z; r = r1; a++; }
      e += hEL(r, alpha);
    }
    e /= W;
    if (record) { st.series.push(e); st.acc += a; st.tot += W; st.n++; }
    return e;
  }
  // 分块（Flyvbjerg–Petersen）：相邻两块合成一块，一直合下去；每一层给出平均值的标准误差 err 和它自己的误差 dErr。
  // 数据有关联时 err 随块长上升，到块长超过关联时间才走平。
  // 取哪一层照 Lee 等 2011 年的办法：从最长的块往短里走，只要 块长³ > 2 n (err/err₀)⁴ 还成立就继续，停在最后一个成立的；块长小于 n/50 才算可靠（settled）
  function blocking(series) {
    let a = Float64Array.from(series); const n0 = a.length, m = mean(a), levels = [];
    let len = 1;
    while (a.length >= 2) {
      const n = a.length; let s = 0; for (let i = 0; i < n; i++) s += (a[i] - m) ** 2;
      const err = Math.sqrt(s / n / (n - 1)); levels.push({ len, n, err, dErr: err / Math.sqrt(2 * (n - 1)) });
      const b = new Float64Array(n >> 1); for (let i = 0; i < b.length; i++) b[i] = 0.5 * (a[2 * i] + a[2 * i + 1]);
      a = b; len *= 2;
    }
    if (!levels.length) return { mean: m, naive: NaN, err: NaN, levels, pick: -1 };
    const e0 = levels[0].err; let pick = levels.length - 1;
    for (let i = pick; i >= 0 && levels[i].len ** 3 > 2 * n0 * (levels[i].err / (e0 || 1)) ** 4; i--) pick = i;
    return { mean: m, naive: e0, err: levels[pick].err, levels, pick, settled: levels[pick].len < n0 / 50 };
  }
  // 归一化的自相关函数 ρ(t)，和积分自相关时间 τ = ½ + Σ ρ(t)（Sokal 的自洽窗口：加到 t ≥ 6τ 为止）。平均值的方差是 2τ σ²/n
  function autocorr(series, maxLag = 200) {
    const n = series.length, m = mean(series), rho = []; let c0 = 0;
    for (let i = 0; i < n; i++) c0 += (series[i] - m) ** 2;
    c0 /= n;
    let tau = 0.5, open = true;
    for (let t = 0; t <= Math.min(maxLag, n - 2); t++) {
      let c = 0; for (let i = 0; i + t < n; i++) c += (series[i] - m) * (series[i + t] - m);
      const r = c0 > 0 ? c / (n - t) / c0 : 0; rho.push(r);
      if (t && open) { tau += r; if (t >= 6 * tau) open = false; }
    }
    return { rho, tau: Math.max(tau, 0.5) };
  }
  // 精确的参照：目标分布和提议都是球对称的，所以离核的距离 r 自己就是一条马尔可夫链。把 r 分成 n 格，写出转移矩阵 P，
  // 解线性方程 (I − P) g = f 就得到观测量 f 的积分自相关时间，不用抽样。这里 α = 1，步长以 1/α 为单位；返回接受率和 1/r、r 的 τ
  function radialChain(step, n = 170, R = 9.5) {
    const h = R / n, r = Float64Array.from({ length: n }, (_, i) => (i + 0.5) * h), pi = r.map((x) => x * x * Math.exp(-2 * x)); let Z = 0; for (const p of pi) Z += p; for (let i = 0; i < n; i++) pi[i] /= Z;
    const s2 = 2 * step * step, pref = h / (step * Math.sqrt(TAU)), K = new Float64Array(n * n); // K 是对称化的转移矩阵 √π_i P_ij /√π_j
    let acc = 0; const out = new Float64Array(n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const g = pref * (Math.exp(-((r[j] - r[i]) ** 2) / s2) - Math.exp(-((r[j] + r[i]) ** 2) / s2)), p = (r[j] / r[i]) * g * Math.min(1, Math.exp(-2 * (r[j] - r[i])));
      acc += pi[i] * p; if (i !== j) { out[i] += p; K[i * n + j] = Math.sqrt(pi[i] / pi[j]) * p; }
    }
    for (let i = 0; i < n; i++) K[i * n + i] = 1 - out[i];
    // (I − K + √π √πᵀ) y = √π f，τ = Σ y √π f / Σ π f² − ½
    const A = new Float64Array(n * n); for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) A[i * n + j] = (i === j ? 1 : 0) - 0.5 * (K[i * n + j] + K[j * n + i]) + Math.sqrt(pi[i] * pi[j]);
    const tau = (f) => { let m = 0; for (let i = 0; i < n; i++) m += pi[i] * f(r[i]); const b = new Float64Array(n); let v = 0; for (let i = 0; i < n; i++) { b[i] = Math.sqrt(pi[i]) * (f(r[i]) - m); v += b[i] * b[i]; } const y = solveSPD(A, b, n); let s = 0; for (let i = 0; i < n; i++) s += y[i] * b[i]; return s / v - 0.5; };
    return { acc, tau: tau((x) => 1 / x), tauR: tau((x) => x) };
  }
  // r 的精确分布 4α³ r² e^{−2αr}
  const hRadial = (r, a) => 4 * a ** 3 * r * r * Math.exp(-2 * a * r);

  // ── 第三章 零方差 ────────────────────────────────────────────────
  // 直接从 |ψ|² 抽 r：三个指数分布之和（Γ(3) 分布），样本之间没有关联
  const hSample = (rand, a) => -Math.log((1 - rand()) * (1 - rand()) * (1 - rand())) / (2 * a);
  function hMC(a, n, seed) {
    const rand = rng(seed), e = new Float64Array(n); let m = 0;
    for (let i = 0; i < n; i++) { e[i] = hEL(hSample(rand, a), a); m += e[i]; }
    m /= n; let v = 0; for (let i = 0; i < n; i++) v += (e[i] - m) ** 2; v /= n - 1;
    return { mean: m, var: v, err: Math.sqrt(v / n), e };
  }
  // 局域能量的精确概率密度：令 u = 1/r，p(u) = 4α³ u⁻⁴ e^{−2α/u}，E_L = −α²/2 + (α − 1)u。α ≠ 1 时它拖着一条 |E|⁻⁴ 的长尾巴（方差有限，四阶矩发散）
  function hELdensity(e, a) { const k = a - 1, u = (e + 0.5 * a * a) / k; return k !== 0 && u > 0 ? (4 * a ** 3 * Math.exp(-2 * a / u)) / (u ** 4 * Math.abs(k)) : 0; }
  // 不知道答案也成立的两条界：Weinstein：[E − σ, E + σ] 里一定有一个本征值；Temple：E₀ ≥ E − σ²/(E₁ − E)，E₁ 是第一个同对称性的激发态（氢的 2s，−1/8）
  const temple = (E, v, E1) => (E < E1 ? E - v / (E1 - E) : -Infinity);

  // ── 第四章 氦：尖点、Jastrow 和变分蒙特卡洛 ──────────────────────────
  // ψ = φ(r₁) φ(r₂) · exp(b u / (1 + βu)) · (1 + c t²)，u = r₁₂，t = r₁ − r₂，Z = 2。φ 有三种：
  //   slater  e^{−αr}；gauss  e^{−ζr²}；g3  三个高斯函数去拟合 e^{−αr}（STO-3G 的指数和系数，按 α² 缩放）
  // 参数 p：{ orb, alpha, zeta, jas（有没有 Jastrow）, b（尖点条件要求反平行自旋是 ½）, beta, c }
  const HE = { Z: 2, HF: -2.861680, exact: -2.903724 };
  // STO-3G：对 ζ = 1 的 1s Slater 函数的最小二乘拟合（归一化原函数的系数）；测试里检查它确实让重叠取极大
  const G3 = { a: [2.227660584, 0.4057711562, 0.1098175104], d: [0.1543289673, 0.5353281423, 0.4446345422] };
  const G3c = G3.a.map((a, i) => G3.d[i] * (2 * a / Math.PI) ** 0.75);
  // ln φ、它的一阶和二阶导数
  function orbLog(r, p) {
    if (p.orb === 'gauss') return [-p.zeta * r * r, -2 * p.zeta * r, -2 * p.zeta];
    if (p.orb === 'g3') {
      const s2 = p.alpha * p.alpha; let f = 0, f1 = 0, f2 = 0;
      for (let k = 0; k < 3; k++) { const a = G3.a[k] * s2, g = G3c[k] * Math.exp(-a * r * r); f += g; f1 += -2 * a * r * g; f2 += (4 * a * a * r * r - 2 * a) * g; }
      const d = f1 / f; return [Math.log(f), d, f2 / f - d * d];
    }
    return [-p.alpha * r, -p.alpha, 0];
  }
  const jasLog = (u, p) => { if (!p.jas) return [0, 0, 0]; const q = 1 + p.beta * u, b = p.b ?? 0.5; return [(b * u) / q, b / (q * q), (-2 * b * p.beta) / (q * q * q)]; };
  const splitLog = (t, p) => { const c = p.c || 0; if (!c) return [0, 0, 0]; const q = 1 + c * t * t, d = (2 * c * t) / q; return [Math.log(q), d, (2 * c) / q - d * d]; };
  const heLog = (r1, r2, u, p) => orbLog(r1, p)[0] + orbLog(r2, p)[0] + jasLog(u, p)[0] + splitLog(r1 - r2, p)[0];
  // 局域能量只依赖 r₁、r₂、r₁₂。返回 [E_L, 动能部分, 势能部分]
  function heLocal(r1, r2, u, p) {
    const [, g1, h1] = orbLog(r1, p), [, g2, h2] = orbLog(r2, p), [, j, jj] = jasLog(u, p), [, q, qq] = splitLog(r1 - r2, p);
    const c1 = (r1 * r1 + u * u - r2 * r2) / (2 * r1 * u), c2 = (r2 * r2 + u * u - r1 * r1) / (2 * r2 * u), a1 = g1 + q, a2 = g2 - q; // c1、c2：电子连线和到核连线夹角的余弦
    const lap = h1 + (2 * a1) / r1 + h2 + (2 * a2) / r2 + 2 * qq + 2 * jj + (4 * j) / u, sq = a1 * a1 + a2 * a2 + 2 * j * j + 2 * j * (a1 * c1 + a2 * c2);
    const T = -0.5 * (lap + sq), V = -HE.Z / r1 - HE.Z / r2 + 1 / u;
    return [T + V, T, V];
  }
  // 参照一：Hylleraas 坐标 s = r₁ + r₂、t、u 里的求积（体积元 ∝ u (s² − t²)），动能用梯度平方的形式。只给 Slater 轨道用。返回能量和几个期望值
  function heEnergy(p, nS = 28, nU = 20, nT = 6) {
    const L = laguerre(nS), U = legendre(nU), G = legendre(nT), k = Math.max(0.6, 2 * p.alpha - 0.6); let N = 0, H = 0;
    for (let a = 0; a < nS; a++) {
      const s = L.x[a] / k, ws = (L.w[a] / k) * Math.exp(L.x[a] - 2 * p.alpha * s);
      for (let b = 0; b < nU; b++) {
        const u = s * U.x[b], [j0, j] = jasLog(u, p), wu = ws * U.w[b] * s * Math.exp(2 * j0);
        for (let g = 0; g < nT; g++) {
          const t = u * G.x[g], [q0, q] = splitLog(t, p), w = wu * G.w[g] * u * Math.exp(2 * q0), d = s * s - t * t, A = p.alpha;
          N += w * u * d;
          H += w * (u * d * (A * A + q * q + j * j) - 2 * A * j * s * (u * u - t * t) + 2 * j * q * t * (s * s - u * u) - 4 * HE.Z * s * u + d);
        }
      }
    }
    return H / N;
  }
  // 参照二：任何轨道都行的求积，直接积局域能量，顺带给出它的方差。坐标 s、t、u，0 < t < s、t < u < s（对 t 对称）
  function heMoments(p, nS = p.orb === 'g3' ? 40 : 24, nT = 24, nU = 18) { // 三个高斯函数跨着二十倍的指数，s 要多取些点
    const L = laguerre(nS), S = legendre(nS), G = legendre(nT), U = legendre(nU), gs = p.orb === 'gauss' || p.orb === 'g3'; let N = 0, E1 = 0, E2 = 0;
    const k = Math.max(0.6, 2 * (p.alpha || 1.6) - 0.6), smax = gs ? 6.2 / Math.sqrt(p.orb === 'gauss' ? p.zeta : G3.a[2] * p.alpha * p.alpha) : 0;
    for (let a = 0; a < nS; a++) {
      // Slater 轨道用 Laguerre；高斯轨道衰减快得多，用有限区间，s = s_max x²，格点往核附近挤
      const s = gs ? smax * S.x[a] * S.x[a] : L.x[a] / k, ws = gs ? 2 * smax * S.x[a] * S.w[a] : (L.w[a] / k) * Math.exp(L.x[a]);
      for (let b = 0; b < nT; b++) {
        // t = s(1 − y²)：往 t = s（电子 2 贴着核）那一头挤
        const y = G.x[b], t = s * (1 - y * y), r1 = 0.5 * (s + t), r2 = 0.5 * s * y * y;
        for (let g = 0; g < nU; g++) {
          const u = t + (s - t) * U.x[g], w = ws * G.w[b] * 2 * s * y * U.w[g] * (s - t) * u * r1 * r2 * Math.exp(2 * heLog(r1, r2, u, p)), e = heLocal(r1, r2, u, p)[0];
          N += w; E1 += w * e; E2 += w * e * e;
        }
      }
    }
    E1 /= N; return { E: E1, var: Math.max(0, E2 / N - E1 * E1) };
  }
  // 让电脑自己调：从 p 出发，对 keys 里的参数做 Nelder–Mead，最小化上面求积得到的能量（没有抽样噪声）
  function heOptimise(p, keys, lo = {}, hi = {}) {
    const f = (v) => { const q = { ...p }; let bad = 0; keys.forEach((k, i) => { q[k] = v[i]; if (v[i] < (lo[k] ?? -1e9)) bad += lo[k] - v[i]; if (v[i] > (hi[k] ?? 1e9)) bad += v[i] - hi[k]; }); return bad ? 10 + bad : heEnergy(q); };
    const n = keys.length; let S = [keys.map((k) => p[k])]; for (let i = 0; i < n; i++) { const v = S[0].slice(); v[i] += v[i] > 0.3 ? -0.15 : 0.12; S.push(v); }
    let F = S.map(f);
    for (let it = 0; it < 220; it++) {
      const o = F.map((_, i) => i).sort((a, b) => F[a] - F[b]); S = o.map((i) => S[i]); F = o.map((i) => F[i]);
      if (F[n] - F[0] < 1e-10) break;
      const c = keys.map((_, i) => { let s = 0; for (let k = 0; k < n; k++) s += S[k][i]; return s / n; }), at = (g) => c.map((x, i) => x + g * (S[n][i] - x));
      const r = at(-1), fr = f(r);
      if (fr < F[0]) { const e = at(-2), fe = f(e); if (fe < fr) { S[n] = e; F[n] = fe; } else { S[n] = r; F[n] = fr; } } else if (fr < F[n - 1]) { S[n] = r; F[n] = fr; } else { const q = at(0.5), fq = f(q); if (fq < F[n]) { S[n] = q; F[n] = fq; } else for (let k = 1; k <= n; k++) { S[k] = S[k].map((x, i) => S[0][i] + 0.5 * (x - S[0][i])); F[k] = f(S[k]); } }
    }
    const out = { ...p }; keys.forEach((k, i) => { out[k] = S[0][i]; }); return { p: out, E: F[0] };
  }
  // 变分蒙特卡洛：W 个走子，每个是两个电子的六个坐标；一步里两个电子轮流提议
  function heInit(W = 200, seed = 1) {
    const rand = rng(seed), g = gaussian(rand), x = new Float64Array(6 * W); for (let i = 0; i < 6 * W; i++) x[i] = 0.7 * g();
    return { W, rand, gauss: g, x, series: [], acc: 0, tot: 0, hist: new Float64Array(60), nh: 0 };
  }
  const len3 = (a, b, c) => Math.sqrt(a * a + b * b + c * c);
  function heStep(st, p, step = 0.55, record = true) {
    const { x, W, rand, gauss } = st; let e = 0;
    for (let i = 0; i < W; i++) {
      const o = 6 * i; let r1 = len3(x[o], x[o + 1], x[o + 2]), r2 = len3(x[o + 3], x[o + 4], x[o + 5]), u = len3(x[o] - x[o + 3], x[o + 1] - x[o + 4], x[o + 2] - x[o + 5]), L0 = heLog(r1, r2, u, p);
      for (let k = 0; k < 2; k++) {
        const a = o + 3 * k, b = o + 3 * (1 - k), X = x[a] + step * gauss(), Y = x[a + 1] + step * gauss(), Z = x[a + 2] + step * gauss(), r = len3(X, Y, Z), v = len3(X - x[b], Y - x[b + 1], Z - x[b + 2]), L1 = k ? heLog(r1, r, v, p) : heLog(r, r2, v, p);
        if (L1 >= L0 || rand() < Math.exp(2 * (L1 - L0))) { x[a] = X; x[a + 1] = Y; x[a + 2] = Z; if (k) r2 = r; else r1 = r; u = v; L0 = L1; if (record) st.acc++; }
        if (record) st.tot++;
      }
      e += heLocal(r1, r2, u, p)[0];
      if (record) { const b = Math.floor(u * 15); if (b < 60) st.hist[b]++; st.nh++; }
    }
    e /= W; if (record) st.series.push(e); return e;
  }
  // 两个电子的距离 r₁₂ 的分布（求积；没有归一到特定单位，积分为 1）
  function hePairDist(p, us, nR = 26, nA = 14) {
    // P(u) = 8π² u ∬_{|r₁−r₂| ≤ u ≤ r₁+r₂} ψ² r₁ r₂ dr₁ dr₂；换成 s（u 到 ∞）和 t（−u 到 u）
    const L = laguerre(nR), G = legendre(nA), k = Math.max(0.6, 2 * p.alpha);
    const f = us.map((u) => { let v = 0; for (let a = 0; a < nR; a++) { const s = u + L.x[a] / k, ws = (L.w[a] / k) * Math.exp(L.x[a]); for (let b = 0; b < nA; b++) { const t = u * G.x[b], r1 = 0.5 * (s + t), r2 = 0.5 * (s - t); v += ws * G.w[b] * u * r1 * r2 * Math.exp(2 * heLog(r1, r2, u, p)); } } return u * v; });
    const Z = trapz(us, f); return f.map((y) => y / Z);
  }

  // ── 第五章 二维谐振势里的同自旋费米子：行列式和节面 ──────────────────────
  // ħ = m = ω = 1，粒子之间没有相互作用，所以行列式就是精确的本征态。轨道是 φ_{nx}(x) φ_{ny}(y)，按能量 nx + ny + 1 一层层填；N = 3、6、10 正好填满
  const trapOrbs = (N) => { const o = []; for (let s = 0; o.length < N; s++) for (let ny = 0; ny <= s && o.length < N; ny++) o.push([s - ny, ny]); return o; };
  const trapEnergy = (N) => trapOrbs(N).reduce((s, [a, b]) => s + a + b + 1, 0);
  // 归一化的谐振子本征函数 φ₀ … φ_nmax 在 x 处的值，写进 out[off…]
  function hoFill(nmax, x, out, off = 0) {
    out[off] = Math.PI ** -0.25 * Math.exp(-0.5 * x * x);
    if (nmax > 0) out[off + 1] = Math.SQRT2 * x * out[off];
    for (let n = 1; n < nmax; n++) out[off + n + 1] = Math.sqrt(2 / (n + 1)) * x * out[off + n] - Math.sqrt(n / (n + 1)) * out[off + n - 1];
    return out;
  }
  // R 是 [x₁, y₁, x₂, y₂, …]。Slater 矩阵：第 i 行是第 i 个粒子，第 j 列是第 j 个轨道
  function trapMatrix(N, R) {
    const o = trapOrbs(N), n = o[N - 1][0] + o[N - 1][1], hx = new Float64Array(n + 1), hy = new Float64Array(n + 1), A = new Float64Array(N * N);
    for (let i = 0; i < N; i++) { hoFill(n, R[2 * i], hx); hoFill(n, R[2 * i + 1], hy); for (let j = 0; j < N; j++) A[i * N + j] = hx[o[j][0]] * hy[o[j][1]]; }
    return A;
  }
  const trapDet = (N, R) => detLU(trapMatrix(N, R), N);
  // 直积（Hartree 乘积）：每个粒子老老实实待在自己的轨道里，粒子被当成认得出来的。粒子 1 占 pₓ、粒子 2 占 s，其余按顺序（这样粒子 1 的符号图里有一条节线可看）
  const seat = (i) => (i === 0 ? 1 : i === 1 ? 0 : i);
  const trapProduct = (N, R) => { const A = trapMatrix(N, R); let p = 1; for (let i = 0; i < N; i++) p *= A[i * N + seat(i)]; return p; };
  // 其他粒子不动、只动第 k 个：ψ(r_k) = Σ_j C_j φ_j(r_k)。返回系数 C（行列式按第 k 行展开；直积时只有一项），画符号图时一次算好
  function trapCoef(N, R, k, kind = 'det') {
    const A = trapMatrix(N, R), C = new Float64Array(N);
    if (kind === 'prod') { let p = 1; for (let i = 0; i < N; i++) if (i !== k) p *= A[i * N + seat(i)]; C[seat(k)] = p; return C; }
    const B = new Float64Array((N - 1) * (N - 1));
    for (let j = 0; j < N; j++) {
      let m = 0; for (let r = 0; r < N; r++) if (r !== k) for (let c = 0; c < N; c++) if (c !== j) B[m++] = A[r * N + c];
      C[j] = ((k + j) & 1 ? -1 : 1) * (N > 1 ? detLU(B, N - 1) : 1);
    }
    return C;
  }
  // 在 [−L, L]² 的 n × n 个格点上算 ψ(r_k)，按行存（y 从下往上）
  function trapMap(N, R, k, L, n, kind = 'det') {
    const o = trapOrbs(N), nm = o[N - 1][0] + o[N - 1][1], C = trapCoef(N, R, k, kind), H = new Float64Array(n * (nm + 1)), f = new Float64Array(n * n);
    for (let i = 0; i < n; i++) hoFill(nm, -L + (2 * L * i) / (n - 1), H, i * (nm + 1));
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { let s = 0; for (let q = 0; q < N; q++) if (C[q] !== 0) s += C[q] * H[i * (nm + 1) + o[q][0]] * H[j * (nm + 1) + o[q][1]]; f[j * n + i] = s; }
    return f;
  }
  // 把粒子 a 和 b 绕它们的中点转 πt：t = 0 是原来的位置，t = 1 正好互换
  function swapPath(R, a, b, t) {
    const Q = Float64Array.from(R), mx = 0.5 * (R[2 * a] + R[2 * b]), my = 0.5 * (R[2 * a + 1] + R[2 * b + 1]), dx = R[2 * a] - mx, dy = R[2 * a + 1] - my, c = Math.cos(Math.PI * t), s = Math.sin(Math.PI * t);
    Q[2 * a] = mx + c * dx - s * dy; Q[2 * a + 1] = my + s * dx + c * dy; Q[2 * b] = mx - c * dx + s * dy; Q[2 * b + 1] = my - s * dx - c * dy;
    return Q;
  }
  // 从 |ψ|² 抽一个构型（Metropolis，单粒子移动）
  function trapSample(N, seed, sweeps = 200) {
    const rand = rng(seed), R = Float64Array.from({ length: 2 * N }, () => 2.4 * (rand() - 0.5) * Math.sqrt(trapOrbs(N)[N - 1][0] + trapOrbs(N)[N - 1][1] + 1)); let p = trapDet(N, R);
    for (let s = 0; s < sweeps; s++) for (let i = 0; i < N; i++) { const a = R[2 * i], b = R[2 * i + 1]; R[2 * i] += 2 * (rand() - 0.5); R[2 * i + 1] += 2 * (rand() - 0.5); const q = trapDet(N, R); if (q * q > rand() * p * p) p = q; else { R[2 * i] = a; R[2 * i + 1] = b; } }
    return R;
  }
  // 最可能的构型（|ψ|² 的极大，“泡利晶体”）：对 ln|ψ|² 做梯度上升，从几个随机起点里挑最高的
  function trapLikely(N, tries = 6) {
    let best = null; const lnp = (R) => 2 * Math.log(Math.abs(trapDet(N, R)) + 1e-300);
    for (let s = 1; s <= tries; s++) {
      const R = trapSample(N, 40 + s, 30); let f = lnp(R), h = 0.05;
      for (let it = 0; it < 400 && h > 1e-7; it++) {
        const g = new Float64Array(2 * N), d = 1e-4; let nn = 0;
        for (let k = 0; k < 2 * N; k++) { const x = R[k]; R[k] = x + d; const a = lnp(R); R[k] = x - d; const b = lnp(R); R[k] = x; g[k] = (a - b) / (2 * d); nn += g[k] * g[k]; }
        const Q = R.map((x, k) => x + h * g[k]), q = lnp(Q);
        if (q > f) { R.set(Q); f = q; h *= 1.3; } else h *= 0.4;
        if (nn < 1e-16) break;
      }
      if (!best || f > best.f + 1e-9) best = { R, f };
    }
    // 转到一个固定的方向（离中心最远的粒子朝上），编号从它开始逆时针
    const P = Array.from({ length: N }, (_, i) => [best.R[2 * i], best.R[2 * i + 1]]), far = P.reduce((a, p) => (Math.hypot(...p) > Math.hypot(...a) + 1e-6 ? p : a)), th = Math.PI / 2 - Math.atan2(far[1], far[0]), c = Math.cos(th), sn = Math.sin(th);
    const Q = P.map(([x, y]) => [c * x - sn * y, sn * x + c * y]), ang = ([x, y]) => (Math.hypot(x, y) < 0.3 ? 99 : (Math.atan2(y, x) - Math.PI / 2 + 2 * TAU + 1e-6) % TAU) + (Math.hypot(x, y) < 0.3 ? 0 : -10 * Math.round(4 * Math.hypot(x, y)));
    Q.sort((a, b) => ang(a) - ang(b));
    return Float64Array.from(Q.flat());
  }

  // ── 第六章 回流 ──────────────────────────────────────────────────
  // 准坐标 x̃ᵢ = xᵢ + Σ_{j≠i} c e^{−r²/2w²} (xᵢ − xⱼ)：c > 0 把别的粒子“推开”。用准坐标填轨道，行列式照样反对称
  function bfCoords(N, R, c, w) {
    const Q = Float64Array.from(R);
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) { const dx = R[2 * i] - R[2 * j], dy = R[2 * i + 1] - R[2 * j + 1], e = c * Math.exp(-(dx * dx + dy * dy) / (2 * w * w)); Q[2 * i] += e * dx; Q[2 * i + 1] += e * dy; Q[2 * j] -= e * dx; Q[2 * j + 1] -= e * dy; }
    return Q;
  }
  // 只差一个处处为正的因子（高斯函数、归一化常数），行列式可以用单项式 xᵃyᵇ 算：节面和符号都不变
  const monoCache = {};
  function monoDet(N, Q) {
    const o = (monoCache[N] ||= trapOrbs(N)), A = new Float64Array(N * N);
    for (let i = 0; i < N; i++) { const x = Q[2 * i], y = Q[2 * i + 1]; for (let j = 0; j < N; j++) { let v = 1; for (let a = 0; a < o[j][0]; a++) v *= x; for (let a = 0; a < o[j][1]; a++) v *= y; A[i * N + j] = v; } }
    return detLU(A, N);
  }
  const bfDet = (N, R, c, w) => monoDet(N, bfCoords(N, R, c, w));
  // 动第 k 个粒子时回流行列式的图；高斯包络用真实坐标，保证远处趋于零
  function bfMap(N, R0, k, L, n, c, w) {
    const R = Float64Array.from(R0), f = new Float64Array(n * n); let g0 = 0; for (let i = 0; i < 2 * N; i++) if (i >> 1 !== k) g0 += R0[i] * R0[i];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const x = -L + (2 * L * i) / (n - 1), y = -L + (2 * L * j) / (n - 1); R[2 * k] = x; R[2 * k + 1] = y; f[j * n + i] = bfDet(N, R, c, w) * Math.exp(-0.5 * (g0 + x * x + y * y)); }
    return f;
  }
  // 两个自旋向上 (1, 2)、两个向下 (3, 4) 的电子：ψ = D↑D↓ + g D′↑D′↓，D 填 s 和 pₓ，D′ 填 s 和 p_y（g = 1 是二维谐振势里 p² 的 L = 0 单重态）。
  // 去掉处处为正的因子后，D↑ ∝ x̃₂ − x̃₁，D′↑ ∝ ỹ₂ − ỹ₁。回流让每个电子的准坐标依赖另外三个
  const rooms = (Q, g) => (Q[2] - Q[0]) * (Q[6] - Q[4]) + g * (Q[3] - Q[1]) * (Q[7] - Q[5]);
  const chamber = (R, c, w, g) => rooms(bfCoords(4, R, c, w), g);
  // 横轴是一个向上的电子的 x，纵轴是一个向下的电子的 x，其余坐标不动。lab 给了就记下两个因子 D↑、D↓ 各自的符号（只在 g = 0 时有意义）
  function chamberMap(R0, L, n, c, w, g, lab) {
    const R = Float64Array.from(R0), f = new Float64Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { R[0] = -L + (2 * L * i) / (n - 1); R[4] = -L + (2 * L * j) / (n - 1); const Q = bfCoords(4, R, c, w), k = j * n + i; f[k] = rooms(Q, g); if (lab) lab[k] = (Q[2] > Q[0] ? 1 : 0) + (Q[6] > Q[4] ? 2 : 0); }
    return f;
  }
  // 一张符号图里有几个连通的同号区域（四连通，太小的碎块不算）。两条节线斜着相交时，对角的两块在格子图上会假装挨着：
  // 给了 lab 就只让 lab 相同的格子相连（两个因子的符号都一样才算同一块）
  function regions(f, nx, ny, minCells = 12, lab = null) {
    const seen = new Uint8Array(nx * ny), stack = []; let plus = 0, minus = 0;
    for (let s = 0; s < nx * ny; s++) {
      if (seen[s]) continue; const sg = f[s] > 0; let m = 0; stack.push(s); seen[s] = 1;
      while (stack.length) { const q = stack.pop(), i = q % nx, j = (q / nx) | 0; m++; for (const [a, b] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) { if (a < 0 || b < 0 || a >= nx || b >= ny) continue; const t = b * nx + a; if (!seen[t] && f[t] > 0 === sg && (!lab || lab[t] === lab[q])) { seen[t] = 1; stack.push(t); } } }
      if (m >= minCells) { if (sg) plus++; else minus++; }
    }
    return { plus, minus, total: plus + minus };
  }

  // ── 第七章（一）两参数的变分地形：第四章那个氦原子的 α 和 β ──────────────────
  // ψ = e^{−α(r₁ + r₂) + u/2(1 + βu)}。t 的积分可以解析做掉，只剩 s、u 两重求积：一次几十微秒，整张地形图和三条路径都能精确地现算。
  // 返回能量 E、梯度 g = (∂E/∂α, ∂E/∂β) 和量子几何张量（对数导数的协方差）S = [Sαα, Sαβ, Sββ]
  function heGeom(alpha, beta, nS = 24, nU = 16) {
    const L = laguerre(nS), U = legendre(nU), k = Math.max(0.6, 2 * alpha - 0.6), b = 0.5, Z = HE.Z;
    let N = 0, H = 0, Ha = 0, Hb = 0, oa = 0, ob = 0, aa = 0, ab = 0, bb = 0;
    for (let i = 0; i < nS; i++) {
      const s = L.x[i] / k, ws = (L.w[i] / k) * Math.exp(L.x[i] - 2 * alpha * s);
      for (let m = 0; m < nU; m++) {
        const u = s * U.x[m], q = 1 / (1 + beta * u), j = b * q * q, dj = -2 * b * u * q * q * q, Ob = -b * u * u * q * q, Oa = -s;
        const w = ws * U.w[m] * s * Math.exp(2 * b * u * q), u2 = u * u, d = s * s - u2 / 3, W = 2 * u2 * d, X = (8 / 3) * s * u2 * u;
        const K = (alpha * alpha + j * j) * W - alpha * j * X - 8 * Z * s * u2 + 2 * u * d, wW = w * W;
        N += wW; H += w * K; oa += wW * Oa; ob += wW * Ob; aa += wW * Oa * Oa; ab += wW * Oa * Ob; bb += wW * Ob * Ob;
        Ha += w * (2 * Oa * K + 2 * alpha * W - j * X); Hb += w * (2 * Ob * K + 2 * j * dj * W - alpha * dj * X);
      }
    }
    const E = H / N; oa /= N; ob /= N;
    return { E, g: [Ha / N - 2 * E * oa, Hb / N - 2 * E * ob], S: [aa / N - oa * oa, ab / N - oa * ob, bb / N - ob * ob] };
  }
  // 最低点（Newton 法，Hessian 用梯度的差分）和那里的 Hessian
  function heBest() {
    let a = 1.84, b = 0.35, H;
    for (let it = 0; it < 12; it++) {
      const g = heGeom(a, b).g, h = 1e-4, ga = heGeom(a + h, b).g, gA = heGeom(a - h, b).g, gb = heGeom(a, b + h).g, gB = heGeom(a, b - h).g;
      H = [(ga[0] - gA[0]) / (2 * h), (ga[1] - gA[1] + gb[0] - gB[0]) / (4 * h), (gb[1] - gB[1]) / (2 * h)];
      const D = H[0] * H[2] - H[1] * H[1], da = (H[2] * g[0] - H[1] * g[1]) / D, db = (H[0] * g[1] - H[1] * g[0]) / D; a -= da; b -= db; if (Math.abs(da) + Math.abs(db) < 1e-11) break;
    }
    return { a, b, E: heGeom(a, b).E, H };
  }
  // 2 × 2 对称矩阵 [a, c, b]（对角 a、b，非对角 c）较大和较小的本征值
  const eig2 = ([a, c, b]) => { const m = 0.5 * (a + b), r = Math.hypot(0.5 * (a - b), c); return [m + r, m - r]; };
  // 三种走法各自最大的稳定步长。k 是 β 的刻度：程序里真正的参数是 β′ = kβ（只是换个写法，波函数没变）。
  // 普通梯度下降 2/λ_max(H′)，动量 2(1 + μ)/λ_max(H′)，自然梯度 2/λ_max(½ S⁻¹H)（和 k 无关）
  function lsLimits(best, k = 1, mu = 0.9) {
    const H = best.H, Hk = [H[0], H[1] / k, H[2] / (k * k)], [l1, l2] = eig2(Hk), S = heGeom(best.a, best.b).S, D = S[0] * S[2] - S[1] * S[1];
    const m = [(S[2] * H[0] - S[1] * H[1]) / D, (S[2] * H[1] - S[1] * H[2]) / D, (S[0] * H[1] - S[1] * H[0]) / D, (S[0] * H[2] - S[1] * H[1]) / D], tr = m[0] + m[3], dt = m[0] * m[3] - m[1] * m[2], big = 0.5 * (tr + Math.sqrt(Math.max(0, tr * tr - 4 * dt)));
    return { gd: 2 / l1, mom: (2 * (1 + mu)) / l1, sr: 4 / big, cond: l1 / l2, condSR: big / (tr - big) };
  }
  // 一步。st = { a, b, va, vb }；eta 是步长（不是比例）。参数出了合理范围就停在边上
  function lsStep(kind, st, eta, k = 1, mu = 0.9, nS = 24, nU = 16) {
    const G = heGeom(st.a, st.b, nS, nU); let da, db;
    if (kind === 'sr') { const [p, q, r] = G.S, D = p * r - q * q, f0 = 0.5 * G.g[0], f1 = 0.5 * G.g[1]; da = (-eta * (r * f0 - q * f1)) / D; db = (-eta * (p * f1 - q * f0)) / D; }
    else { const ga = G.g[0], gb = G.g[1] / (k * k); if (kind === 'mom') { st.va = mu * (st.va || 0) - eta * ga; st.vb = mu * (st.vb || 0) - eta * gb; da = st.va; db = st.vb; } else { da = -eta * ga; db = -eta * gb; } }
    st.a = Math.min(3.2, Math.max(0.7, st.a + da)); st.b = Math.min(3, Math.max(0.01, st.b + db));
    return G.E;
  }

  // 一条路径：走 n 步，返回每一点的 [α, β, E − E_min]，和从哪一步起差距小于 tol（之后又跳出去就重新算）。格点取粗一点（误差 10⁻⁸ Eh），到了底就不再算
  function lsPath(kind, a, b, eta, k, n, E0, tol = 1e-4) {
    const st = { a, b }, P = []; let hit = -1, still = 0;
    for (let i = 0; i <= n; i++) {
      const p = [st.a, st.b, 0]; if (still < 3) { p[2] = lsStep(kind, st, eta, k, 0.9, 18, 12) - E0; still = Math.abs(st.a - p[0]) + Math.abs(st.b - p[1]) < 1e-10 ? still + 1 : 0; } else p[2] = P[i - 1][2];
      P.push(p); if (i && hit < 0 && p[2] < tol) hit = i; else if (hit >= 0 && p[2] > 3 * tol) hit = -1;
    }
    return { P, hit };
  }

  // ── 第七章（二）一维振子的神经网络波函数 ─────────────────────────────
  // ψ(x) = exp f(x)，f(x) = Σₖ vₖ tanh(wₖx + bₖ) − ½κ²x²（一个隐藏层，H 个神经元，3H + 1 个参数）；最后一项保证它在远处趋于零
  const oscV = {
    harm: () => (x) => 0.5 * x * x,
    quart: (lam) => (x) => 0.5 * x * x + lam * x ** 4,
    well: (h) => (x) => h * ((x * x) / 2.25 - 1) ** 2, // 两个谷底在 x = ±1.5，中间的垒高是 h
  };
  // 精确的基态：[−L, L] 上 n 个点的三点差分，最低本征值用三对角矩阵求，再用两套格点做 Richardson 外推（误差从 h² 降到 h⁴）
  function grid1D(V, L = 7, n = 1400) {
    const run = (n) => { const h = (2 * L) / (n + 1), d = new Float64Array(n), e = new Float64Array(n - 1).fill(-0.5 / (h * h)); for (let i = 0; i < n; i++) d[i] = 1 / (h * h) + V(-L + (i + 1) * h); const r = tridiagLow(d, e); return { E: r.E, v: r.v, h }; };
    const a = run(n), b = run(2 * n + 1), s = a.v[n >> 1] < 0 ? -1 : 1; // 2n + 1 个点正好把间距减半
    return { E: (4 * b.E - a.E) / 3, x: Float64Array.from({ length: n }, (_, i) => -L + (i + 1) * a.h), psi: a.v.map((z) => (s * z) / Math.sqrt(a.h)), h: a.h };
  }
  function netInit(H, seed, scale = 1) {
    const g = gaussian(rng(seed)), th = new Float64Array(3 * H + 1);
    for (let k = 0; k < H; k++) { th[k] = 0.15 * scale * g(); th[H + k] = 1.2 * g(); th[2 * H + k] = 1.2 * g(); } // v、w、b
    th[3 * H] = 0.9; return th;
  }
  // f、f′、f″；O 给了就把 ∂f/∂θ 写进 O[off…]
  function netEval(th, H, x, O, off = 0) {
    const k2 = th[3 * H] * th[3 * H]; let f = -0.5 * k2 * x * x, f1 = -k2 * x, f2 = -k2;
    for (let k = 0; k < H; k++) { const v = th[k], w = th[H + k], t = Math.tanh(w * x + th[2 * H + k]), s = 1 - t * t; f += v * t; f1 += v * w * s; f2 -= 2 * v * w * w * t * s; if (O) { O[off + k] = t; O[off + H + k] = v * s * x; O[off + 2 * H + k] = v * s; } }
    if (O) O[off + 3 * H] = -th[3 * H] * x * x;
    return [f, f1, f2];
  }
  const netEL = (r, V, x) => -0.5 * (r[2] + r[1] * r[1]) + V(x);
  // 网络当前的能量和局域能量的方差：在细格子上数值积分，没有抽样噪声（训练时网络自己看不到这个数）
  function netExact(th, H, V, L = 7, n = 401) {
    let N = 0, E = 0, E2 = 0, fm = -Infinity; const h = (2 * L) / (n - 1), F = new Float64Array(n), e = new Float64Array(n);
    for (let i = 0; i < n; i++) { const x = -L + i * h, r = netEval(th, H, x); F[i] = r[0]; e[i] = netEL(r, V, x); if (r[0] > fm) fm = r[0]; }
    for (let i = 0; i < n; i++) { const p = Math.exp(2 * (F[i] - fm)); N += p; E += p * e[i]; E2 += p * e[i] * e[i]; }
    E /= N; return { E, var: Math.max(0, E2 / N - E * E), norm: Math.exp(-fm) / Math.sqrt(N * h) }; // norm·exp f 是归一化的波函数
  }
  // 一场训练：走子数 W（0 表示直接在格点上精确求和），方法 opt：gd / adam / sr
  function trainInit({ H = 10, seed = 1, W = 400, opt = 'sr' } = {}) {
    const g = gaussian(rng(seed + 77)); return { H, W, opt, th: netInit(H, seed), x: Float64Array.from({ length: Math.max(W, 1) }, () => 1.2 * g()), rand: rng(seed + 5), n: 0, m: null, v: null, acc: 0 };
  }
  function trainStep(st, V, lr) {
    const { H, W, th } = st, P = 3 * H + 1; let X, w, n;
    if (W) {
      // 先让走子在当前的 |ψ|² 里走 8 步
      n = W; X = st.x; let ac = 0; const F = new Float64Array(n); for (let i = 0; i < n; i++) F[i] = netEval(th, H, X[i])[0];
      for (let k = 0; k < 8; k++) for (let i = 0; i < n; i++) { const y = X[i] + 1.8 * (2 * st.rand() - 1), f = netEval(th, H, y)[0]; if (f >= F[i] || st.rand() < Math.exp(2 * (f - F[i]))) { X[i] = y; F[i] = f; ac++; } }
      st.acc = ac / (8 * n); w = new Float64Array(n).fill(1 / n);
    } else {
      n = 161; X = Float64Array.from({ length: n }, (_, i) => -6 + (12 * i) / (n - 1)); w = new Float64Array(n); let fm = -Infinity, N = 0; for (let i = 0; i < n; i++) { w[i] = netEval(th, H, X[i])[0]; fm = Math.max(fm, w[i]); } for (let i = 0; i < n; i++) { w[i] = Math.exp(2 * (w[i] - fm)); N += w[i]; } for (let i = 0; i < n; i++) w[i] /= N;
    }
    const O = new Float64Array(n * P), e = new Float64Array(n); let E = 0; const o = new Float64Array(P), g = new Float64Array(P);
    for (let i = 0; i < n; i++) { e[i] = netEL(netEval(th, H, X[i], O, i * P), V, X[i]); E += w[i] * e[i]; }
    // 离平均值超过 20 的局域能量削平，只影响梯度（论文里是按中位数和平均偏差来削）
    for (let i = 0; i < n; i++) for (let k = 0; k < P; k++) o[k] += w[i] * O[i * P + k];
    for (let i = 0; i < n; i++) { const d = w[i] * Math.max(-20, Math.min(20, e[i] - E)); for (let k = 0; k < P; k++) g[k] += d * (O[i * P + k] - o[k]); }
    st.n++;
    if (st.opt === 'gd') for (let k = 0; k < P; k++) th[k] -= lr * 2 * g[k];
    else if (st.opt === 'adam') {
      st.m ||= new Float64Array(P); st.v ||= new Float64Array(P);
      for (let k = 0; k < P; k++) { const d = 2 * g[k]; st.m[k] = 0.9 * st.m[k] + 0.1 * d; st.v[k] = 0.999 * st.v[k] + 0.001 * d * d; th[k] -= (lr * st.m[k]) / (1 - 0.9 ** st.n) / (Math.sqrt(st.v[k] / (1 - 0.999 ** st.n)) + 1e-8); }
    } else {
      const S = new Float64Array(P * P); for (let i = 0; i < n; i++) { const wi = w[i], r = i * P; if (wi < 1e-14) continue; for (let a = 0; a < P; a++) { const z = wi * (O[r + a] - o[a]); for (let b = 0; b <= a; b++) S[a * P + b] += z * (O[r + b] - o[b]); } }
      for (let a = 0; a < P; a++) for (let b = 0; b < a; b++) S[b * P + a] = S[a * P + b];
      const d = solveSPD(S, g, P, st.W ? 1e-3 : 1e-4); let nn = 0; for (let k = 0; k < P; k++) nn += d[k] * g[k]; // 步子在波函数空间里的长度² ≈ lr² dᵀSd，太长就缩短
      const c = Math.min(1, 0.25 / (lr * Math.sqrt(Math.max(nn, 1e-300)))); for (let k = 0; k < P; k++) th[k] -= lr * c * d[k];
    }
    if (th[3 * H] < 0.15) th[3 * H] = 0.15;
    for (let k = H; k < 2 * H; k++) th[k] = Math.max(-8, Math.min(8, th[k])); // 权重不让超过 ±8：特征不会比检查用的格子还窄
    return E;
  }

  // ── 第八章 横场 Ising 链的受限玻尔兹曼机 ──────────────────────────────
  // H = −Σ σᶻᵢσᶻᵢ₊₁ − h Σ σˣᵢ（周期链，J = 1）。态用 N 位整数表示，第 i 位是 1 表示 σᶻᵢ = −1
  const spin = (s, i) => 1 - 2 * ((s >> i) & 1);
  const isingDiag = (N) => { const d = new Float64Array(1 << N); for (let s = 0; s < 1 << N; s++) { let e = 0; for (let i = 0; i < N; i++) e -= spin(s, i) * spin(s, (i + 1) % N); d[s] = e; } return d; };
  // 精确对角化（Lanczos）：基态能量和全部 2^N 个振幅（取正号）
  function isingED(N, h) {
    const D = isingDiag(N), M = 1 << N, r = lanczos((v, w) => { for (let s = 0; s < M; s++) { let e = D[s] * v[s]; for (let i = 0; i < N; i++) e -= h * v[s ^ (1 << i)]; w[s] = e; } }, new Float64Array(M).fill(1), 90, 1e-9);
    if (r.psi[0] < 0) for (let s = 0; s < M; s++) r.psi[s] = -r.psi[s];
    return r;
  }
  // 解析解（Jordan–Wigner 变换成自由费米子，周期链、偶数格点、偶宇称）：E₀ = −Σ √(1 + h² − 2h cos k)，k = π(2n + 1)/N
  const isingExact = (N, h) => { let e = 0; for (let n = 0; n < N; n++) e -= Math.sqrt(1 + h * h - 2 * h * Math.cos((Math.PI * (2 * n + 1)) / N)); return e; };
  // RBM：ψ(σ) = Πⱼ 2cosh(bⱼ + Σᵢ Wⱼᵢσᵢ) · exp(Σᵢ aᵢσᵢ)，αN 个隐藏自旋。
  // shared = true：同一组权重沿链平移 N 次共用、不要偏置（波函数自动满足平移和整体翻转对称），参数只有 αN 个；false：每个权重各自独立，αN² + αN + N 个
  function rbmInit({ N = 10, alpha = 2, shared = true, seed = 1, sd = 0.08 } = {}) {
    const P = shared ? alpha * N : alpha * N * N + alpha * N + N, g = gaussian(rng(seed)), th = Float64Array.from({ length: P }, () => sd * g());
    const M = 1 << N, sp = new Int8Array(2 * N * M); for (let s = 0; s < M; s++) for (let i = 0; i < 2 * N; i++) sp[2 * N * s + i] = spin(s, i % N); // 每个态写两遍，平移 t 就是从第 t 个读起
    return { N, alpha, shared, P, th, sp, D: isingDiag(N), n: 0, O: new Float64Array(M * P), ln: new Float64Array(M), m: null, v: null };
  }
  const lcosh = (x) => { const a = Math.abs(x); return a + Math.log1p(Math.exp(-2 * a)) - Math.LN2; };
  // 全部 2^N 个态的 ln ψ 和对数导数
  function rbmTable(st) {
    const { N, alpha, shared, th, sp, O, ln, P } = st, M = 1 << N; O.fill(0);
    for (let s = 0; s < M; s++) {
      let L = 0; const r = s * P, q = 2 * N * s;
      if (shared) for (let f = 0; f < alpha; f++) for (let t = 0; t < N; t++) { const w = f * N, u = q + t; let x = 0; for (let i = 0; i < N; i++) x += th[w + i] * sp[u + i]; L += lcosh(x); const y = Math.tanh(x); for (let i = 0; i < N; i++) O[r + w + i] += y * sp[u + i]; }
      else {
        const K = alpha * N, B = K * N, A = B + K;
        for (let j = 0; j < K; j++) { let x = th[B + j]; for (let i = 0; i < N; i++) x += th[j * N + i] * sp[q + i]; L += lcosh(x); const y = Math.tanh(x); O[r + B + j] = y; for (let i = 0; i < N; i++) O[r + j * N + i] = y * sp[q + i]; }
        for (let i = 0; i < N; i++) { L += th[A + i] * sp[q + i]; O[r + A + i] = sp[q + i]; }
      }
      ln[s] = L;
    }
  }
  // 当前的能量、方差（对全部态精确求和，没有抽样噪声）和 V-score = N Var E / (E − E∞)²；这个哈密顿量没有恒等项，E∞ = Tr H / 2^N = 0（Wu 等 2024 年的定义）
  function rbmEnergy(st, h) {
    const { N, D, ln } = st, M = 1 << N; let mx = -Infinity; for (const v of ln) if (v > mx) mx = v;
    const p = new Float64Array(M), e = new Float64Array(M); let Z = 0, E = 0, E2 = 0;
    for (let s = 0; s < M; s++) { p[s] = Math.exp(2 * (ln[s] - mx)); Z += p[s]; let x = 0; for (let i = 0; i < N; i++) x += Math.exp(ln[s ^ (1 << i)] - ln[s]); e[s] = D[s] - h * x; }
    for (let s = 0; s < M; s++) { p[s] /= Z; E += p[s] * e[s]; E2 += p[s] * e[s] * e[s]; }
    const v = Math.max(0, E2 - E * E); return { E, var: v, V: (N * v) / (E * E), p, e };
  }
  // 走一步：先算表和能量，再更新参数。返回更新之前的能量
  function rbmStep(st, h, opt = 'sr', lr = 0.05) {
    let R = st.next; if (!R) { rbmTable(st); R = rbmEnergy(st, h); } st.next = null; // SR 试步时已经算过新位置的表，就不再重算
    const { P, O, th } = st, M = 1 << st.N, o = new Float64Array(P), g = new Float64Array(P);
    for (let s = 0; s < M; s++) { const q = R.p[s], d = q * (R.e[s] - R.E), r = s * P; for (let k = 0; k < P; k++) { o[k] += q * O[r + k]; g[k] += d * O[r + k]; } }
    st.n++;
    if (opt === 'gd') for (let k = 0; k < P; k++) th[k] -= lr * 2 * g[k];
    else if (opt === 'adam') { st.m ||= new Float64Array(P); st.v ||= new Float64Array(P); for (let k = 0; k < P; k++) { const d = 2 * g[k]; st.m[k] = 0.9 * st.m[k] + 0.1 * d; st.v[k] = 0.999 * st.v[k] + 0.001 * d * d; th[k] -= (lr * st.m[k]) / (1 - 0.9 ** st.n) / (Math.sqrt(st.v[k] / (1 - 0.999 ** st.n)) + 1e-9); } }
    else {
      const S = new Float64Array(P * P);
      for (let s = 0; s < M; s++) { const q = R.p[s], r = s * P; if (q < 1e-16) continue; for (let a = 0; a < P; a++) { const z = q * (O[r + a] - o[a]); for (let b = 0; b <= a; b++) S[a * P + b] += z * (O[r + b] - o[b]); } }
      for (let a = 0; a < P; a++) for (let b = 0; b < a; b++) S[b * P + a] = S[a * P + b];
      // S 往往接近奇异（参数有冗余），对角上加 ε：开始 10⁻²，逐步降到 10⁻⁴；再把步子在波函数空间里的长度限制在 0.15 以内（K-FAC 里也有同样的一道限制）
      const d = solveSPD(S, g, P, Math.max(1e-4, 1e-2 * 0.93 ** st.n)); let nn = 0; for (let k = 0; k < P; k++) nn += d[k] * g[k];
      let t = lr * Math.min(1, 0.15 / (lr * Math.sqrt(Math.max(nn, 1e-300)))); const t0 = th.slice();
      // 步子太大时高能量的成分会被放大，能量反而升高：那就减半再试（这里能把全部的态加一遍，所以试得起）；一直不降就留在原地
      let ok = false; for (let k = 0; k < 9 && !ok; k++) { for (let q = 0; q < P; q++) th[q] = t0[q] - t * d[q]; rbmTable(st); st.next = rbmEnergy(st, h); ok = st.next.E <= R.E + 1e-12 * Math.abs(R.E); t *= 0.5; }
      if (!ok) { th.set(t0); st.next = null; }
    }
    return R;
  }

  // ── 第九章 断键：一维软库仑 H₂ ─────────────────────────────────────
  // H = Σᵢ [−½ ∂ᵢ² − v(xᵢ − R/2) − v(xᵢ + R/2)] + v(x₁ − x₂) + v(R)，v(x) = 1/√(x² + 1)（Wagner 等 2012 年用的就是这个模型，原子核之间也用 v）。
  // sinc-DVR 格点 x = 0, ±h, … ±mh；用总反演对称把两电子波函数拆成 偶×偶 和 奇×奇 两块，矩阵小一半，乘法快四倍
  const soft = (x) => 1 / Math.sqrt(x * x + 1);
  function h2Grid(h = 0.5, L = 12) {
    const m = Math.round(L / h), n = m + 1, x = Float64Array.from({ length: n }, (_, a) => a * h), Te = new Float64Array(n * n), To = new Float64Array(n * n);
    const t = (d) => (d === 0 ? Math.PI ** 2 / (6 * h * h) : (d & 1 ? -1 : 1) / (h * h * d * d));
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      Te[a * n + b] = (a === 0 && b === 0 ? t(0) : (t(a - b) + t(a + b)) * (a === 0 || b === 0 ? Math.SQRT1_2 : 1));
      To[a * n + b] = a && b ? t(a - b) - t(a + b) : 0; // 奇的一块没有 a = 0，留成零
    }
    return { h, m, n, x, Te, To };
  }
  // 两电子势能在 (x_a, x_b) 和 (x_a, −x_b) 两个象限的值（另外两个象限由反演给出）
  function h2Pot(G, R) {
    const { n, x } = G, v = Float64Array.from(x, (z) => -soft(z - R / 2) - soft(z + R / 2)), P = new Float64Array(n * n), Q = new Float64Array(n * n);
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { P[a * n + b] = v[a] + v[b] + soft(x[a] - x[b]); Q[a * n + b] = v[a] + v[b] + soft(x[a] + x[b]); }
    return { v, P, Q };
  }
  // 波函数用两块系数 [E, O] 存：E = 偶×偶，O = 奇×奇。P(a, b) = ψ(x_a, x_b)，M(a, b) = ψ(x_a, −x_b)；a、b ≥ 1 时 E = P + M，O = P − M
  function h2Pack(G, f) {
    const { n, x } = G, C = new Float64Array(2 * n * n);
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { const i = a * n + b; if (a && b) { const p = f(x[a], x[b]), q = f(x[a], -x[b]); C[i] = p + q; C[n * n + i] = p - q; } else C[i] = f(x[a], x[b]) * (a || b ? Math.SQRT2 : 1); }
    return C;
  }
  function h2Apply(G, V, C, out) {
    const { n, Te, To } = G, N = n * n; out.fill(0);
    // 动能：T C + C T；C 对称，所以只算 T C 再加上转置
    for (const [T, o] of [[Te, 0], [To, N]]) {
      const s = o ? 1 : 0;
      for (let a = s; a < n; a++) for (let k = s; k < n; k++) { const t = T[a * n + k], ka = o + k * n, aa = o + a * n; for (let b = s; b < n; b++) out[aa + b] += t * C[ka + b]; }
      for (let a = s; a < n; a++) for (let b = a; b < n; b++) { const v = out[o + a * n + b] + out[o + b * n + a]; out[o + a * n + b] = v; out[o + b * n + a] = v; }
    }
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { const i = a * n + b; if (a && b) { const p = 0.5 * (C[i] + C[N + i]) * V.P[i], q = 0.5 * (C[i] - C[N + i]) * V.Q[i]; out[i] += p + q; out[N + i] += p - q; } else out[i] += V.P[i] * C[i]; }
    return out;
  }
  const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  const unit = (a) => { const s = 1 / Math.sqrt(dot(a, a)); for (let i = 0; i < a.length; i++) a[i] *= s; return a; };
  // 对称算符最低的本征态（Lanczos，全部重新正交）；apply(v, out) 写结果
  function lanczos(apply, start, maxIt = 80, tol = 1e-7) {
    let q = unit(Float64Array.from(start)), E = NaN, vec = [1]; const Q = [], al = [], be = [], N = q.length;
    for (let it = 0; it < Math.min(maxIt, N); it++) {
      Q.push(q); const w = new Float64Array(N); apply(q, w); al.push(dot(w, q));
      for (let p = 0; p < 2; p++) for (const u of Q) { const d = dot(w, u); for (let k = 0; k < N; k++) w[k] -= d * u[k]; }
      const b = Math.sqrt(dot(w, w)), last = it === Math.min(maxIt, N) - 1 || b < 1e-12;
      if (last || (it > 4 && it % 6 === 0)) {
        const m = al.length, e = tridiagLow(al, be);
        E = e.E; vec = e.v; if (last || Math.abs(b * vec[m - 1]) < tol) break;
      }
      be.push(b); for (let k = 0; k < N; k++) w[k] /= b; q = w;
    }
    const psi = new Float64Array(N); for (let k = 0; k < vec.length; k++) for (let i = 0; i < N; i++) psi[i] += vec[k] * Q[k][i];
    return { E, psi: unit(psi), its: al.length };
  }
  // 一个行列式（限制性 Hartree–Fock）：两个电子共用一个偶的轨道，自洽迭代。返回能量（含核排斥）和轨道
  function h2HF(G, R, V, f0) {
    const { n, x, Te } = G, h = new Float64Array(n * n); for (let i = 0; i < n * n; i++) h[i] = Te[i]; for (let a = 0; a < n; a++) h[a * n + a] += V.v[a];
    let f = unit(Float64Array.from(f0 || x, f0 ? undefined : (z) => soft(z - R / 2) ** 2 + soft(z + R / 2) ** 2)), E = 0; const A = new Float64Array(n * n);
    for (let it = 0; it < 120; it++) {
      const J = new Float64Array(n); let e1 = 0, e2 = 0;
      for (let a = 0; a < n; a++) { let s = 0; for (let b = 0; b < n; b++) s += 0.5 * (soft(x[a] - x[b]) + soft(x[a] + x[b])) * f[b] * f[b]; J[a] = s; }
      for (let a = 0; a < n; a++) { let s = 0; for (let b = 0; b < n; b++) s += h[a * n + b] * f[b]; e1 += f[a] * s; e2 += J[a] * f[a] * f[a]; }
      const En = 2 * e1 + e2; if (Math.abs(En - E) < 1e-9) { E = En; break; } E = En;
      // 反幂法：(F − σ)⁻¹，σ 比当前轨道能低 0.5，保证正定
      for (let i = 0; i < n * n; i++) A[i] = h[i]; for (let a = 0; a < n; a++) A[a * n + a] += J[a] - (e1 + e2 - 0.5);
      let g = f; for (let k = 0; k < 6; k++) g = unit(solveSPD(A, g, n));
      const s = dot(f, g) < 0 ? -1 : 1; for (let a = 0; a < n; a++) f[a] = 0.45 * f[a] + 0.55 * s * g[a]; unit(f);
    }
    return { E: E + soft(R), f };
  }
  // “看得见对方”的轨道：φ(x; y) = g(x + R/2)[1 + τ tanh κy] + g(x − R/2)[1 − τ tanh κy]，g(x) = (1 + q s) e^{−ζs}，s = √(x² + 1)；ψ = φ(x₁; x₂) φ(x₂; x₁) e^{−A v(x₁ − x₂)}。
  // τ = 0 就是普通的一个行列式（乘上只看距离的 Jastrow）；τ > 0：另一个电子在右边时，这个电子的轨道往左边偏。p = [ζ, q, τ, κ, A]
  function h2Aware(R, p) {
    const [z, q, t, k, A] = p, g = (x) => { const s = Math.sqrt(x * x + 1); return (1 + q * s) * Math.exp(-z * s); };
    const phi = (x, y) => { const w = t * Math.tanh(k * y); return g(x + R / 2) * (1 + w) + g(x - R / 2) * (1 - w); };
    return (x, y) => phi(x, y) * phi(y, x) * Math.exp(-A * soft(x - y));
  }
  // 同一个函数直接写成两块系数：先把 g 和 tanh 在格点上算好，再逐点相乘（和 h2Pack(G, h2Aware(R, p)) 逐位一致，快十倍；优化时要算几百遍）
  function h2AwareC(G, R, p, out) {
    const { n, x } = G, N = n * n, [z, q, t, k, A] = p, g = (r) => { const s = Math.sqrt(r * r + 1); return (1 + q * s) * Math.exp(-z * s); };
    const near = Float64Array.from(x, (r) => g(r - R / 2)), far = Float64Array.from(x, (r) => g(r + R / 2)), w = Float64Array.from(x, (r) => t * Math.tanh(k * r)), C = out || new Float64Array(2 * N);
    // x > 0 时离右核近：g(x + R/2) = far，g(x − R/2) = near；x < 0 时反过来
    for (let a = 0; a < n; a++) for (let b = 0; b <= a; b++) {
      const P = (far[a] * (1 + w[b]) + near[a] * (1 - w[b])) * (far[b] * (1 + w[a]) + near[b] * (1 - w[a])) * Math.exp(-A * soft(x[a] - x[b])), i = a * n + b, j = b * n + a;
      if (b) { const Q = (far[a] * (1 - w[b]) + near[a] * (1 + w[b])) * (near[b] * (1 + w[a]) + far[b] * (1 - w[a])) * Math.exp(-A * soft(x[a] + x[b])); C[i] = C[j] = P + Q; C[N + i] = C[N + j] = P - Q; } else { C[i] = C[j] = P * (a ? Math.SQRT2 : 1); C[N + i] = C[N + j] = 0; }
    }
    return C;
  }
  // 能量期望值（格点上精确求和），C 是 h2Pack 出来的系数
  function h2Energy(G, V, C, R) {
    const { n, Te, To } = G, N = n * n; let nn = 0, pot = 0, kin = 0;
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { const i = a * n + b, e = C[i], o = C[N + i]; nn += e * e + o * o; pot += a && b ? 0.25 * (2 * (e + o) ** 2 * V.P[i] + 2 * (e - o) ** 2 * V.Q[i]) : e * e * V.P[i]; }
    for (const [T, off, s] of [[Te, 0, 0], [To, N, 1]]) for (let a = s; a < n; a++) for (let k = s; k <= a; k++) { let d = 0; const i = off + a * n, j = off + k * n; for (let b = s; b < n; b++) d += C[i + b] * C[j + b]; kin += (k === a ? 1 : 2) * T[a * n + k] * d; }
    return (2 * kin + pot) / nn + soft(R);
  }
  // Nelder–Mead（几个参数的小优化）；f 自己对出界的点返回很大的数
  function nelder(f, x0, d, maxEval = 260, tol = 2e-7) {
    const n = x0.length; let S = [x0.slice()]; for (let i = 0; i < n; i++) { const v = x0.slice(); v[i] += d[i]; S.push(v); }
    let F = S.map(f), c = n + 1;
    while (c < maxEval) {
      const o = F.map((_, i) => i).sort((a, b) => F[a] - F[b]); S = o.map((i) => S[i]); F = o.map((i) => F[i]); if (F[n] - F[0] < tol) break;
      const m = x0.map((_, i) => { let s = 0; for (let k = 0; k < n; k++) s += S[k][i]; return s / n; }), at = (g) => m.map((v, i) => v + g * (S[n][i] - v)), r = at(-1), fr = f(r); c++;
      if (fr < F[0]) { const e = at(-2), fe = f(e); c++; if (fe < fr) { S[n] = e; F[n] = fe; } else { S[n] = r; F[n] = fr; } } else if (fr < F[n - 1]) { S[n] = r; F[n] = fr; } else { const q = at(0.5), fq = f(q); c++; if (fq < F[n]) { S[n] = q; F[n] = fq; } else for (let k = 1; k <= n; k++) { S[k] = S[k].map((v, i) => S[0][i] + 0.5 * (v - S[0][i])); F[k] = f(S[k]); c++; } }
    }
    let b = 0; for (let i = 1; i <= n; i++) if (F[i] < F[b]) b = i; return { x: S[b], f: F[b], evals: c };
  }
  // 一个键长上的全部结果：一个行列式、只加 Jastrow、“看得见对方”的轨道（h2Trial），再加上精确解（h2Exact）。warm 是上一个键长的结果，当起点。分成两半是为了每帧只算一半
  function h2Trial(G, R, warm = {}) {
    const V = h2Pot(G, R), N = 2 * G.n * G.n, hf = h2HF(G, R, V, warm.hf?.f);
    const ok = (z, k) => z > 0.25 && k > 0.03, buf = new Float64Array(N), en = (p) => h2Energy(G, V, h2AwareC(G, R, p, buf), R);
    const aw = nelder((p) => (ok(p[0], p[3]) && p[2] >= 0 && p[2] <= 1.3 && p[1] > -0.5 && p[1] < 8 && Math.abs(p[4]) < 4 ? en(p) : 9), warm.aw?.x || [1.2, 0.8, 0.5, 0.8, 0.3], [0.08, 0.15, 0.1, 0.1, 0.1]);
    const ja = nelder((p) => (ok(p[0], 1) && p[1] > -0.5 && p[1] < 8 && Math.abs(p[2]) < 9 ? en([p[0], p[1], 0, 1, p[2]]) : 9), warm.ja?.x || [1.2, 0.8, 0.5], [0.08, 0.15, 0.2]);
    return { R, V, hf, aw, ja, EHF: hf.E, Eaw: aw.f, Eja: ja.f, N };
  }
  // 精确解从“看得见对方”的波函数出发迭代：它已经很接近，几十步就收敛
  function h2Exact(G, T) { const ex = lanczos((a, b) => h2Apply(G, T.V, a, b), h2AwareC(G, T.R, T.aw.x), 80, 2e-6); return { ...T, ex, E: ex.E + soft(T.R) }; }
  const h2Point = (G, R, warm = {}) => h2Exact(G, h2Trial(G, R, warm));
  // 两个电子在分子中点同一侧的概率（“离子”构型）
  function h2Ionic(G, C) { const { n } = G, N = n * n; let s = 0, t = 0; for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) { const i = a * n + b; if (a && b) { const p = 0.5 * (C[i] + C[N + i]) ** 2, q = 0.5 * (C[i] - C[N + i]) ** 2; s += p; t += p + q; } else { s += 0.5 * C[i] * C[i]; t += C[i] * C[i]; } } return s / t; }
  // 把系数展开成 (2m + 1)² 的密度 |ψ(x₁, x₂)|²
  function h2Density(G, C) {
    const { n, m } = G, N = n * n, w = 2 * m + 1, D = new Float64Array(w * w);
    for (let i = -m; i <= m; i++) for (let j = -m; j <= m; j++) { const a = Math.abs(i), b = Math.abs(j), k = a * n + b; let v; if (a && b) v = 0.5 * (i * j > 0 ? C[k] + C[N + k] : C[k] - C[N + k]); else v = C[k] * (a || b ? Math.SQRT1_2 : 1); D[(j + m) * w + i + m] = v * v; }
    return D;
  }
  const h2FromOrbital = (G, f) => { const { n } = G, C = new Float64Array(2 * n * n); for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) C[a * n + b] = f[a] * f[b]; return C; };
  // 模型里一个氢原子的能量（同一套格点；Wagner 等给出 −0.66977714 Eh）
  function h2Atom(G) { const { n, x, Te } = G, A = new Float64Array(n * n); let e = -0.66, f = Float64Array.from(x, (z) => Math.exp(-z)); for (let it = 0; it < 8; it++) { for (let i = 0; i < n * n; i++) A[i] = Te[i]; for (let a = 0; a < n; a++) A[a * n + a] -= soft(x[a]) + e - 0.05; f = unit(solveSPD(A, f, n)); e = 0; for (let a = 0; a < n; a++) { let s = 0; for (let b = 0; b < n; b++) s += Te[a * n + b] * f[b]; e += f[a] * (s - soft(x[a]) * f[a]); } } return e; }

  // ── 第四章的切面：电子 1 沿 x 轴走，先经过原子核（x = 0），再经过电子 2（x = x2） ─────
  // 返回 ln ψ、局域能量、动能部分、势能部分；正好落在奇点上的点往旁边挪一点点
  function cuspLine(p, xs, x2) {
    const L = [], E = [], T = [], V = [];
    for (let x of xs) {
      if (Math.abs(x) < 1e-6) x = 1e-6; if (Math.abs(x - x2) < 1e-6) x = x2 + 1e-6;
      const r1 = Math.abs(x), u = Math.abs(x - x2), e = heLocal(r1, x2, u, p);
      L.push(heLog(r1, x2, u, p)); E.push(e[0]); T.push(e[1]); V.push(e[2]);
    }
    return { L, E, T, V };
  }
  // 两个尖点处的对数斜率：到核 ∂ln φ/∂r|₀（Kato 要求 −Z = −2），电子之间 ∂ln J/∂u|₀（反平行自旋要求 ½）
  const cuspSlopes = (p) => ({ nuc: orbLog(1e-9, p)[1], ee: jasLog(0, p)[1] });

  // ── 第十章 代价：只放论文里写明的指数和机时 ─────────────────────────────
  const COST = {
    // 每走一步优化（或做一次计算）的代价 ∝ nᵖ，n 是电子数
    laws: [
      { id: 'cc', p: 7 }, // CCSD(T)：O(n⁷)（Psiformer 论文第 4.4 节，FiRE 论文引言）
      { id: 'th', p: 4 }, // 神经网络 VMC 每一步的理论渐近：O(n⁴)（FermiNet、PauliNet、Psiformer、FiRE 论文）
      { id: 'nn', p: 3.0 }, // 现有的神经网络 VMC 每一步实测：n^3.0（FiRE 论文 2.1 节）；Psiformer 论文也说“大致是三次方”
      { id: 'fire', p: 2.3 }, // FiRE（有限程嵌入）每一步实测，到 500 个价电子：n^2.3
    ],
    steps: 2.3, // 要达到同样的绝对能量误差，优化步数 ∝ n^2.3（FiRE 论文 2.3 节从累积烯和并苯的训练曲线外推）
    // A100 GPU 小时：Psiformer 论文表 9（20 万步，含预训练），小网络；Forward Laplacian 论文正文（LapNet，苯二聚体）
    hours: [
      { sys: 'bicyclobutane', n: 30, ferminet: 484, psiformer: 712 },
      { sys: 'zinc', n: 30, ferminet: 592, psiformer: 1317 },
      { sys: 'benzene', n: 42, ferminet: 1224, psiformer: 1768 },
      { sys: 'dimer', n: 84, ferminet: 10576, psiformer: 10695, lapnet: 1800 },
    ],
  };
  // 从 n0 个电子到 n 个电子，代价变成几倍；withSteps 时再乘上步数的增长
  const costRatio = (n, n0, p, withSteps = false) => (n / n0) ** (p + (withSteps ? COST.steps : 0));
  // 统计误差：局域能量的标准差 σ、自相关时间 τ、目标标准误差 ε，要多少个样本 n = 2τ σ²/ε²
  const samplesFor = (sigma, eps, tau = 0.5) => (2 * tau * sigma * sigma) / (eps * eps);
  const KCAL = 1 / 627.5094740631; // 1 kcal/mol 是多少 Eh

  const API = {
    TAU, rng, gaussian, lin, mean, variance, trapz, lnGamma, legendre, laguerre, symEig, solveSPD, tridiagLow, detLU, isoLines, lanczos, nelder,
    lgGrid, lgBinom, lgFCI, lgGridFermi, ferminetParams, EARTH, earthAtoms, wallAt,
    hEL, hE, hVar, walkInit, walkStep, blocking, autocorr, radialChain, hRadial, hSample, hMC, hELdensity, temple,
    HE, G3, orbLog, jasLog, heLog, heLocal, heEnergy, heMoments, heOptimise, heInit, heStep, hePairDist, cuspLine, cuspSlopes,
    trapOrbs, trapEnergy, hoFill, trapMatrix, trapDet, trapProduct, trapCoef, trapMap, swapPath, trapSample, trapLikely, bfCoords, monoDet, bfDet, bfMap, chamber, chamberMap, regions,
    heGeom, heBest, eig2, lsLimits, lsStep, lsPath, oscV, grid1D, netInit, netEval, netEL, netExact, trainInit, trainStep,
    spin, isingED, isingExact, rbmInit, rbmTable, rbmEnergy, rbmStep,
    soft, h2Grid, h2Pot, h2Pack, h2Apply, h2HF, h2Aware, h2AwareC, h2Energy, h2Trial, h2Exact, h2Point, h2Ionic, h2Density, h2FromOrbital, h2Atom,
    COST, costRatio, samplesFor, KCAL,
  };
  if (typeof window !== 'undefined') window.MOLASTRIA_NWF_MODELS = API;
  else globalThis.MOLASTRIA_NWF_MODELS = API;
})();
