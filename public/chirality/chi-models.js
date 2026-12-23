'use strict';
// 手性与不对称催化（/chirality/）演示背后的数学：纯函数，没有 DOM。tools/chiral-models-test.mjs 对照闭式解、逐个枚举和另写的数值积分测这里的每一个函数。
// 页面里 chi-demos.js 经 window.MOLASTRIA_CHI_MODELS 拿到它们；node 里可以放进 vm 跑，也可以直接 require。
// 约定：ee 是带符号的小数 (R − S)/(R + S)，正号是 R 多；能量用 kcal/mol（parity 一段用 kJ/mol），温度用 K；随机数都带种子，同一个种子给同一串结果。
// 模型都是教科书和原始论文里的小模型：公平硬币的二项分布、过渡态能量差的 tanh 关系、Curtin–Hammett、Kagan–Fiaud 动力学拆分、动态动力学拆分、
// Kagan 的 ML₂ 和 ML₃、单体–二聚体的储库、自催化一轮一轮的放大、Frank 模型、溶度积定出的共晶、研磨熟化的六变量模型、
// 一组过渡态的 Boltzmann 平均、两个偶极的激子耦合圆二色、宇称不守恒的能量差要多少分子才看得见。
(() => {
  // 常数（CODATA 2018）
  const C = {
    R: 1.987204259e-3, // kcal/(mol·K)
    RkJ: 8.314462618e-3, // kJ/(mol·K)
    kcal: 4.184, // 1 kcal 是多少 kJ
    kBh: 2.083661912e10, // k_B/h，Hz/K
    NA: 6.02214076e23,
    eVkJ: 96.48533212, // 1 eV 是多少 kJ/mol
    D2A3: 5034.117, // 1 D²/(4πε₀ · 1 Å³) 是多少 cm⁻¹
  };

  // ── 数值工具 ──────────────────────────────────────────────────────
  const lin = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
  // 带种子的随机数（mulberry32）：u() 是 [0, 1) 上的均匀分布，u.int() 是 32 位无符号整数
  function rng(seed) {
    let a = seed >>> 0;
    const int = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return (t ^ (t >>> 14)) >>> 0; };
    const u = () => int() / 4294967296;
    u.int = int;
    return u;
  }
  const randn = (u) => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()); // 标准正态（Box–Muller）
  // 误差函数，双精度：|x| < 2.5 用全是正项的级数，再大用连分式
  function erfc(x) {
    if (x < 0) return 2 - erfc(-x);
    if (x < 2.5) return 1 - erf(x);
    if (x > 27) return 0;
    let f = x;
    for (let k = 60; k >= 1; k--) f = x + k / 2 / f;
    return Math.exp(-x * x) / (f * Math.sqrt(Math.PI));
  }
  function erf(x) {
    if (x < 0) return -erf(-x);
    if (x >= 2.5) return 1 - erfc(x);
    let t = x, s = x;
    for (let n = 1; n < 80; n++) { t *= (2 * x * x) / (2 * n + 1); s += t; if (t < 1e-17 * s) break; }
    return (2 / Math.sqrt(Math.PI)) * Math.exp(-x * x) * s;
  }
  const phi = (z) => 0.5 * erfc(-z / Math.SQRT2); // 标准正态的累积分布
  // 解 A x = b（列主元消元）
  function solve(A0, b0) {
    const n = b0.length, A = A0.map((r, i) => [...r, b0[i]]);
    for (let k = 0; k < n; k++) {
      let p = k;
      for (let i = k + 1; i < n; i++) if (Math.abs(A[i][k]) > Math.abs(A[p][k])) p = i;
      [A[k], A[p]] = [A[p], A[k]];
      for (let i = k + 1; i < n; i++) { const f = A[i][k] / A[k][k]; for (let j = k; j <= n; j++) A[i][j] -= f * A[k][j]; }
    }
    const x = new Array(n).fill(0);
    for (let i = n - 1; i >= 0; i--) { let s = A[i][n]; for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j]; x[i] = s / A[i][i]; }
    return x;
  }
  // 对称矩阵的本征值和本征向量（Jacobi 旋转），vectors[k] 是第 k 个本征向量，values 从小到大
  function symEig(A0) {
    const n = A0.length, A = A0.map((r) => r.slice()), V = A.map((_, i) => A.map((__, j) => (i === j ? 1 : 0)));
    for (let sweep = 0; sweep < 100; sweep++) {
      let off = 0, all = 0;
      for (let p = 0; p < n; p++) for (let q = 0; q < n; q++) { all += A[p][q] * A[p][q]; if (p !== q) off += A[p][q] * A[p][q]; }
      if (off <= 1e-34 * all) break;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
        if (A[p][q] === 0) continue;
        const th = (A[q][q] - A[p][p]) / (2 * A[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) { const x = A[k][p], y = A[k][q]; A[k][p] = c * x - s * y; A[k][q] = s * x + c * y; }
        for (let k = 0; k < n; k++) { const x = A[p][k], y = A[q][k]; A[p][k] = c * x - s * y; A[q][k] = s * x + c * y; }
        for (let k = 0; k < n; k++) { const x = V[k][p], y = V[k][q]; V[k][p] = c * x - s * y; V[k][q] = s * x + c * y; }
      }
    }
    const idx = A.map((_, i) => i).sort((i, j) => A[i][i] - A[j][j]);
    return { values: idx.map((i) => A[i][i]), vectors: idx.map((i) => V.map((r) => r[i])) };
  }
  // 自适应 Runge–Kutta（Dormand–Prince 5(4)）：在 ts 的每个时刻给出解，ts[0] 是起点
  function ode(f, y0, ts, rtol = 1e-8, atol = 1e-12) {
    const A = [[], [1 / 5], [3 / 40, 9 / 40], [44 / 45, -56 / 15, 32 / 9], [19372 / 6561, -25360 / 2187, 64448 / 6561, -212 / 729], [9017 / 3168, -355 / 33, 46732 / 5247, 49 / 176, -5103 / 18656], [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84]];
    const Cc = [0, 1 / 5, 3 / 10, 4 / 5, 8 / 9, 1, 1], E = [71 / 57600, 0, -71 / 16695, 71 / 1920, -17253 / 339200, 22 / 525, -1 / 40];
    const n = y0.length, out = [y0.slice()];
    let y = y0.slice(), t = ts[0], h = (ts[ts.length - 1] - t) / 1000 || 1;
    for (let k = 1; k < ts.length; k++) {
      while (t < ts[k] - 1e-14 * Math.abs(ts[k])) {
        const last = t + h >= ts[k], hh = last ? ts[k] - t : h, K = [];
        for (let i = 0; i < 7; i++) K.push(f(t + Cc[i] * hh, y.map((v, j) => { let s = 0; for (let m = 0; m < i; m++) s += A[i][m] * K[m][j]; return v + hh * s; })));
        let err = 0;
        const yn = y.map((v, j) => { let s = 0; for (let m = 0; m < 6; m++) s += A[6][m] * K[m][j]; return v + hh * s; });
        for (let j = 0; j < n; j++) { let e = 0; for (let m = 0; m < 7; m++) e += E[m] * K[m][j]; err += ((hh * e) / (atol + rtol * Math.max(Math.abs(y[j]), Math.abs(yn[j])))) ** 2; }
        err = Math.sqrt(err / n);
        if (err <= 1 || hh < 1e-12) { t = last ? ts[k] : t + hh; y = yn; }
        const g = Math.min(5, Math.max(0.2, 0.9 * (err || 1e-10) ** -0.2));
        if (!last || err > 1) h = hh * g; else if (g > 1 && hh * g > h) h = hh * g;
      }
      out.push(y.slice());
    }
    return out;
  }
  // 单调函数的根（二分）
  function bisect(f, a, b, n = 200) { let fa = f(a); for (let i = 0; i < n; i++) { const m = 0.5 * (a + b); if (m === a || m === b) break; const v = f(m); if (v === 0) return m; if (v < 0 === fa < 0) { a = m; fa = v; } else b = m; } return 0.5 * (a + b); }

  // ── 第一章 抛硬币 ────────────────────────────────────────────────
  // C(2m, m)/4^m：2m 次公平硬币正好一半一半的概率
  function central(m) {
    if (m < 64) { let p = 1; for (let k = 1; k <= m; k++) p *= (2 * k - 1) / (2 * k); return p; }
    const x = 1 / m;
    return (1 - x / 8 + (x * x) / 128 + (5 * x ** 3) / 1024 - (21 * x ** 4) / 32768 - (399 * x ** 5) / 262144 + (869 * x ** 6) / 4194304) / Math.sqrt(Math.PI * m);
  }
  // 平均 |ee| = E|R − S|/N 的精确值；N 大时趋于 √(2/πN)
  const meanAbsEe = (N) => { const m = Math.ceil(N / 2); return (central(m) * 2 * m) / N; };
  const asymAbsEe = (N) => Math.sqrt(2 / (Math.PI * N));
  // 二项分布：N 个分子里有 lo…hi 个 R 的概率（每个是 R 的概率 p），从峰顶往两边递推，不用阶乘
  function binomRange(N, lo, hi, p = 0.5) {
    const a = Math.max(0, Math.ceil(lo)), b = Math.min(N, Math.floor(hi)), mode = Math.min(N, Math.floor((N + 1) * p)), r = p / (1 - p);
    if (a > b) return 0;
    let sum = 0, tot = 0, w = 1;
    for (let k = mode; k <= N; k++) { tot += w; if (k >= a && k <= b) sum += w; w *= ((N - k) / (k + 1)) * r; if (w < 1e-18 * tot) break; }
    w = 1;
    for (let k = mode; k > 0; k--) { w *= k / ((N - k + 1) * r); tot += w; if (k - 1 >= a && k - 1 <= b) sum += w; if (w < 1e-18 * tot) break; }
    return sum / tot;
  }
  const pop32 = (v) => { v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return Math.imul((v + (v >>> 4)) & 0x0F0F0F0F, 0x01010101) >>> 24; };
  // 造一瓶：N 次公平硬币，返回多出来的 R 的个数 R − S。N ≤ 20000 真的逐位抛（一次 32 枚），再大用正态近似，取整到同奇偶的整数
  function tossFlask(N, u) {
    if (N > 20000) { const x = randn(u) * Math.sqrt(N), par = N % 2; return 2 * Math.round((x - par) / 2) + par; }
    let heads = 0, left = N;
    while (left >= 32) { heads += pop32(u.int()); left -= 32; }
    if (left) heads += pop32(u.int() >>> (32 - left));
    return 2 * heads - N;
  }

  // ── 第二章 过渡态的能量差和 ee ─────────────────────────────────────
  const RT = (T) => C.R * T;
  // ee = tanh(ΔΔG‡ / 2RT)，反过来 ΔΔG‡ = 2RT artanh(ee) = RT ln[(1 + ee)/(1 − ee)]
  const eeOfGap = (g, T) => Math.tanh(g / (2 * RT(T)));
  const gapOfEe = (ee, T) => 2 * RT(T) * Math.atanh(ee);
  // 算出来的 g 带标准差 sig 的正态误差时，真实的 ee 落在 [a, b] 里的概率
  const eeProb = (a, b, g, sig, T) => phi((gapOfEe(b, T) - g) / sig) - phi((gapOfEe(a, T) - g) / sig);
  const eyring = (dG, T) => C.kBh * T * Math.exp(-dG / RT(T)); // s⁻¹

  // 几个会互相转换的构象，各走各的过渡态：G[i] 是构象的自由能，TS[i] 是它的过渡态的自由能，X 是构象之间翻转的过渡态的自由能（同一个零点，kcal/mol）。
  // 开始时按 start（不给就按平衡布居）。M 对布居满足细致平衡，所以能对称化后精确对角化。
  // 返回平衡布居 p、每个构象走成产物的份额 yields（完全反应后）、冻住的极限 frozen、Curtin–Hammett 极限 ch、任意时刻的 at(t) = { conf, prod }
  function conformers({ G, TS, X, T, start }) {
    const n = G.length, g0 = Math.min(...G), w = G.map((g) => Math.exp(-(g - g0) / RT(T))), Z = w.reduce((a, b) => a + b, 0), p = w.map((v) => v / Z);
    const kp = G.map((g, i) => eyring(TS[i] - g, T)), kx = G.map((g) => eyring(X - g, T)); // kx[i]：从 i 翻到任何一个别的构象
    const c0 = start || p;
    // −M：对角是走掉的总速率，(j, i) 是 −k(i → j)
    const N = G.map((_, j) => G.map((__, i) => (i === j ? kp[i] + (n - 1) * kx[i] : -kx[i])));
    const I = solve(N, c0), raw = I.map((v, i) => v * kp[i]), tot = raw.reduce((a, b) => a + b, 0), yields = raw.map((v) => v / tot);
    const b = TS.map((g) => Math.exp(-(g - Math.min(...TS)) / RT(T))), B = b.reduce((x, y) => x + y, 0);
    const S = N.map((r, j) => r.map((v, i) => (i === j ? v : v * Math.sqrt(p[i] / p[j])))); // 对称
    const E = symEig(S), a0 = E.vectors.map((u) => u.reduce((s, x, i) => s + (x * c0[i]) / Math.sqrt(p[i]), 0));
    const at = (t) => {
      const conf = G.map((_, i) => E.values.reduce((s, l, m) => s + Math.sqrt(p[i]) * E.vectors[m][i] * a0[m] * Math.exp(-l * t), 0));
      const prod = G.map((_, i) => kp[i] * E.values.reduce((s, l, m) => s + (Math.sqrt(p[i]) * E.vectors[m][i] * a0[m] * -Math.expm1(-l * t)) / l, 0));
      return { conf, prod };
    };
    return { p, kp, kx, yields, frozen: c0.slice(), ch: b.map((v) => v / B), slow: E.values[0], fast: E.values[n - 1], at };
  }
  // 各构象的份额 y 和它们给的手（+1 是 R，−1 是 S）→ ee
  const eeOfHands = (y, hand) => y.reduce((s, v, i) => s + v * hand[i], 0) / y.reduce((s, v) => s + v, 0);

  // ── 第三章 动力学拆分 ─────────────────────────────────────────────
  // 外消旋的底物，快的那只手（R）的速率是慢的（S）的 s 倍，都是一级。x = k_慢 t：R 剩 e^{−sx}，S 剩 e^{−x}（各以自己的起始量为 1）
  function krAt(s, x) {
    const R = Math.exp(-s * x), S = Math.exp(-x), pR = -Math.expm1(-s * x), pS = -Math.expm1(-x);
    return { c: (pR + pS) / 2, R: R / 2, S: S / 2, PR: pR / 2, PS: pS / 2, eeS: R + S > 0 ? (S - R) / (S + R) : 1, eeP: pR + pS > 0 ? (pR - pS) / (pR + pS) : (s - 1) / (s + 1) };
  }
  // 给转化率 c 求 x（单调，二分）
  const krFromC = (s, c) => { if (c <= 0) return krAt(s, 0); let hi = 1; while (krAt(s, hi).c < c && hi < 1e6) hi *= 2; return krAt(s, bisect((x) => krAt(s, x).c - c, 0, hi)); };
  // Kagan–Fiaud：由转化率和剩下的底物的 ee 反推 s；由产物的 ee 反推 s
  const sFromSub = (c, ee) => Math.log((1 - c) * (1 - ee)) / Math.log((1 - c) * (1 + ee));
  const sFromProd = (c, ee) => Math.log(1 - c * (1 + ee)) / Math.log(1 - c * (1 - ee));
  // 剩下的底物要达到给定的 ee，还能剩多少（占原来全部底物的份额，最多 1/2）
  const krLeft = (s, ee) => ((1 - ee) / (1 + ee)) ** (1 / (s - 1)) / (1 + ee);
  // 直接积分速率方程（两只手抢同一个会饱和的催化剂，K 是米氏常数，K 很大时就是一级反应）：在 ts 给出 [R, S]，用来核对上面的公式
  const krIntegrate = (s, ts, K = 1e9) => ode((_, [R, S]) => { const d = 1 + (s * R + S) / K; return [(-s * R) / d, -S / d]; }, [0.5, 0.5], ts);

  // 动态动力学拆分：底物的两只手以速率常数 k_i 互相翻转。时间以 1/k_快 为单位，kap = k_i/k_快。M 是对称的 2 × 2，直接写出本征值
  function dkrAt(s, kap, t) {
    const a = 1 + kap, d = 1 / s + kap, m = (a + d) / 2, q = Math.hypot((a - d) / 2, kap), hi = m + q, lo = (1 / s + kap * (1 + 1 / s)) / hi; // lo·hi = 行列式，这样写不丢精度
    const E1 = Math.exp(-lo * t), E2 = Math.exp(-hi * t), F1 = -Math.expm1(-lo * t) / lo, F2 = -Math.expm1(-hi * t) / hi;
    // 投影到慢模：P1 = (hi − M)/(hi − lo)，c0 = (½, ½)
    const v = (x, y) => [((hi - a) * x + kap * y) / (hi - lo), (kap * x + (hi - d) * y) / (hi - lo)];
    const [r1, s1] = hi - lo < 1e-14 * hi ? [0.5, 0.5] : v(0.5, 0.5), r2 = 0.5 - r1, s2 = 0.5 - s1;
    const IR = r1 * F1 + r2 * F2, IS = s1 * F1 + s2 * F2;
    return { R: r1 * E1 + r2 * E2, S: s1 * E1 + s2 * E2, PR: IR, PS: IS / s, c: IR + IS / s };
  }
  // 反应到底时想要的那只手的产率：(½ + κs)/(1 + κ(s + 1))；κ = 0 是 1/2，κ → ∞ 是 s/(s + 1)
  const dkrYield = (s, kap) => (0.5 + kap * s) / (1 + kap * (s + 1));
  const dkrEe = (s, kap) => (kap * (s - 1)) / (1 + kap * (s + 1));

  // ── 第四章 非线性效应 ─────────────────────────────────────────────
  // Kagan 的 ML₂：K = [RS]²/([RR][SS])（统计分布是 4），g = 混合配合物的相对活性。β = [RS]/([RR] + [SS])。
  // ee_产物/ee_max = ee (1 + β)/(1 + gβ)，相对速率（对映纯的配体为 1）= (1 + gβ)/(1 + β)
  function ml2(ee, K, g) {
    const e2 = ee * ee, beta = (-K * e2 + Math.sqrt(4 * K * (1 - e2) + K * K * e2)) / (4 + K * e2), f = beta / (1 + beta), d = ee * (1 + beta);
    return { beta, ee: (ee * (1 + beta)) / (1 + g * beta), rate: (1 + g * beta) / (1 + beta), RS: f, RR: ((1 - f) * (1 + d)) / 2, SS: ((1 - f) * (1 - d)) / 2 };
  }
  // 储库模型（单体–二聚体）：只有单体 ML 有活性，二聚体都没有。总配体浓度为 1，a = 同手二聚的平衡常数 × 总浓度，h = 混合二聚体比统计值稳定多少倍。
  // [RR] = a r²，[SS] = a s²，[RS] = 2a h r s。h = 1 时不管 a 多大都是直线
  function reservoir(ee, a, h) {
    const Rt = (1 + ee) / 2, St = (1 - ee) / 2, free = (tot, B) => (2 * tot) / (B + Math.sqrt(B * B + 8 * a * tot)); // 2a x² + B x = tot 的正根
    if (ee < 0) { const q = reservoir(-ee, a, h); return { ee: -q.ee, rate: q.rate, r: q.s, s: q.r, RR: q.SS, SS: q.RR, RS: q.RS }; }
    const rOf = (s) => free(Rt, 1 + 2 * a * h * s);
    const s = St <= 0 ? 0 : bisect((x) => x * (1 + 2 * a * x + 2 * a * h * rOf(x)) - St, 0, St), r = rOf(s);
    return { ee: (r - s) / (r + s), rate: (r + s) / free(1, 1), r, s, RR: 2 * a * r * r, SS: 2 * a * s * s, RS: 4 * a * h * r * s }; // RR、SS、RS 按占用的配体算，和 r、s 加起来是 1
  }
  // ML₃，配体按统计分布：RRR、RRS、RSS、SSS 的份额是 p³、3p²q、3pq²、q³。纯的配合物给 ee_max，RRS 给 em（带符号），相对活性 g
  function ml3(ee, g, emax, em) {
    const p = (1 + ee) / 2, q = (1 - ee) / 2, v = p ** 3 + q ** 3 + 3 * g * p * q;
    return { ee: (emax * (p ** 3 - q ** 3) + 3 * g * em * p * q * (p - q)) / v, rate: v, RRR: p ** 3, RRS: 3 * p * p * q, RSS: 3 * p * q * q, SSS: q ** 3 };
  }

  // ── 第五章 自催化 ────────────────────────────────────────────────
  // 每轮只放大一次：上一轮的产物当这一轮的催化剂，新产物的 ee = m · ML₂(ee)。K = 4、g = 0、m = 1 时 artanh(ee) 每轮翻一倍
  const roundOnce = (ee, K, g, m) => m * ml2(ee, K, g).ee;
  // 产物一生成就加入催化剂：总量 N 从 1 长到 F，新长出来的那一点的 ee 是 m · ML₂(e)，所以 de/d ln N = m · ML₂(e) − e（RK4，步数跟着放大的快慢定）。
  // K = 4、g = 0、m = 1 时 e/(1 − e²) 和 N 成正比
  function roundLive(ee, K, g, m, F) {
    const n = Math.max(120, Math.ceil(12 * Math.log(F) * (1 + Math.sqrt(K) / 2))), h = Math.log(F) / n, f = (e) => m * ml2(e, K, g).ee - e;
    let e = ee;
    for (let i = 0; i < n; i++) { const a = f(e), b = f(e + (h / 2) * a), c = f(e + (h / 2) * b), d = f(e + h * c); e += (h / 6) * (a + 2 * b + 2 * c + d); }
    return e;
  }
  // ee 很小时一轮放大多少倍：只用一次是 A = ee_max(1 + √K/2)/(1 + g√K/2)；当场参与时总量长到 F 倍，放大 F^{A − 1}（F 给 0 表示只用一次）
  const smallGain = (K, g, m, F = 0) => { const A = (m * (1 + Math.sqrt(K) / 2)) / (1 + (g * Math.sqrt(K)) / 2); return F ? F ** (A - 1) : A; };
  // Soai 反应的两个系列（ee，%）：诺贝尔化学奖委员会 2026 年科学背景的图 7，第 1–5 行（R = H）和第 6–8 行（R = C≡C-tBu）。最后一个点原文写 > 99.5
  const SOAI = { h: [5, 55, 87, 88, 90, 90], alkyne: [0.00005, 57, 99, 99.5], runs37: { R: 18, S: 19, lo: 15, hi: 91 } };

  // Frank 模型：r′ = r − q r s，s′ = s − q r s（时间以 1/k 为单位；r、s 以外消旋的平台 k/k₂ 为单位，q 是互相抑制开多大）。
  // r − s = (r₀ − s₀)eᵗ 对任何 q 都成立，ln(r/s) = ln(r₀/s₀) + q(r₀ − s₀)(eᵗ − 1)，所以每一刻都有闭式解
  function frank(r0, s0, q, t) {
    const D0 = r0 - s0, G = Math.expm1(t);
    if (D0 === 0) { const r = (r0 * (G + 1)) / (1 + q * r0 * G); return { r, s: r, ee: 0 }; }
    if (D0 < 0) { const f = frank(s0, r0, q, t); return { r: f.s, s: f.r, ee: -f.ee }; }
    const L = Math.log1p(D0 / s0) + q * D0 * G, D = D0 * (G + 1);
    return { r: D / -Math.expm1(-L), s: D / Math.expm1(L), ee: Math.tanh(L / 2) };
  }
  // 起点是 N 个抛硬币来的分子、总量 eps（以平台为单位）：起始 ee 是 e0 时，t 时刻的 ee；反过来，t 时刻的 ee 是 x 时起始的 e0
  const frankEe = (e0, eps, q, t) => Math.tanh(Math.atanh(Math.max(-1 + 1e-16, Math.min(1 - 1e-16, e0))) + 0.5 * q * eps * e0 * Math.expm1(t));
  const frankInv = (x, eps, q, t) => (x === 0 ? 0 : Math.abs(x) >= 1 ? x : Math.sign(x) * bisect((e) => frankEe(e, eps, q, t) - Math.abs(x), 0, 1));

  // ── 第六章 结晶和溶解 ─────────────────────────────────────────────
  // 量都按“每份溶剂”算（溶剂全在溶液里，所以物料平衡是直接相加）。纯对映体的溶解度 s0；外消旋化合物的溶度积 K = r·s。
  // alpha = 外消旋体的溶解度（两只手合计）/ 纯对映体的溶解度 = 2√K/s0；alpha ≥ 2 时外消旋化合物不出现，是聚集体（conglomerate）
  const kspOf = (s0, alpha) => ((alpha * s0) / 2) ** 2;
  const eutecticEe = (alpha) => (alpha >= 2 ? 0 : (4 - alpha * alpha) / (4 + alpha * alpha));
  // field 是落在相图的哪一块：L 全溶，R / S 和纯晶体共存，RS 和外消旋化合物共存，R+RS / S+RS 三相（溶液钉在共晶上），R+S 是聚集体的三相区
  const MIRROR = { L: 'L', R: 'S', RS: 'RS', 'R+RS': 'S+RS', 'R+S': 'R+S' };
  function dissolve(Rt, St, s0, alpha) {
    if (St > Rt) { const q = dissolve(St, Rt, s0, alpha); return { ...q, r: q.s, s: q.r, solR: q.solS, solS: q.solR, ee: -q.ee, field: MIRROR[q.field] }; }
    const K = kspOf(s0, alpha), out = (r, s, solR, solS, solRS, field) => ({ r, s, solR, solS, solRS, field, ee: r + s > 0 ? (r - s) / (r + s) : 0 });
    if (alpha >= 2) { const r = Math.min(Rt, s0), s = Math.min(St, s0); return out(r, s, Rt - r, St - s, 0, Rt > s0 ? (St > s0 ? 'R+S' : 'R') : 'L'); }
    if (Rt <= s0 && Rt * St <= K) return out(Rt, St, 0, 0, 0, 'L');
    // 只有外消旋化合物：(Rt − x)(St − x) = K
    const x = (2 * (Rt * St - K)) / (Rt + St + Math.sqrt((Rt - St) ** 2 + 4 * K));
    if (x >= 0 && Rt - x <= s0) return out(Rt - x, St - x, 0, 0, x, 'RS');
    if (s0 * St <= K) return out(s0, St, Rt - s0, 0, 0, 'R');
    const s = K / s0, y = St - s;
    return out(s0, s, Rt - s0 - y, 0, y, 'R+RS');
  }

  // 研磨熟化的玩具模型。总量守恒为 1 的六个变量：x、y 是两只手的晶体，u、v 是磨下来的小碎片，a、b 是溶解的分子。
  // 研磨 lam（晶体 → 碎片），碎片粘回同一只手的晶体 kap（和晶体的量成正比），碎片溶解 mu，分子长到晶体上 gam，溶液里两只手互变 rho
  function viedmaRhs({ lam, kap, mu, gam, rho }) {
    return (_, [x, u, a, y, v, b]) => {
      const gx = lam * x, gy = lam * y, cx = kap * u * x, cy = kap * v * y, dx = mu * u, dy = mu * v, ax = gam * a * x, ay = gam * b * y, f = rho * (a - b);
      return [cx + ax - gx, gx - cx - dx, dx - ax - f, cy + ay - gy, gy - cy - dy, dy - ay + f];
    };
  }
  // 从晶体的 ee = e0 开始（碎片和溶液都空着），在 ts 给出六个变量
  const viedma = (p, e0, ts) => ode(viedmaRhs(p), [(1 + e0) / 2, 0, 0, (1 - e0) / 2, 0, 0], ts, 1e-7, 1e-11);
  // 对称的稳态 X + U + A = 1/2 和它的失稳速率：反对称的小偏差按 e^{σt} 长大，σ 是 3 × 3 矩阵最大的本征值
  function viedmaGrowth({ lam, kap, mu, gam, rho }) {
    if (!(lam > 0)) return { X: 0.5, U: 0, A: 0, sigma: 0 };
    const rest = (X) => { const U = (lam * X) / (kap * X + mu); return [X, U, (mu * lam) / (gam * (kap * X + mu))]; };
    const X0 = bisect((X) => rest(X).reduce((s, v) => s + v, 0) - 0.5, 0, 0.5), [X, U, A] = rest(X0);
    // 特征多项式 σ³ + c2 σ² + c1 σ + c0。c0 = −2ρ · κX · γA：研磨（A > 0）、碎片粘回同手晶体（κ > 0）、溶液里消旋（ρ > 0）三样齐了才有正根
    const P = kap * X + mu, Q = gam * X + 2 * rho, k = kap * X, g = gam * X, h = gam * A;
    const c2 = P + Q, c1 = P * Q - k * h + g * h, c0 = -2 * rho * k * h;
    const f = (z) => ((z + c2) * z + c1) * z + c0;
    if (c0 >= 0) return { X, U, A, sigma: 0 };
    let hi = 1; while (f(hi) < 0) hi *= 2;
    return { X, U, A, sigma: bisect(f, 0, hi) };
  }

  // ── 第七章 一组过渡态 ─────────────────────────────────────────────
  const boltz = (Es, T) => Es.reduce((s, e) => s + Math.exp(-e / RT(T)), 0);
  const eeOfSets = (R, S, T) => { const a = boltz(R, T), b = boltz(S, T); return (a - b) / (a + b); };
  // 每个过渡态的能量带一个标准差 sig 的正态误差，其中方差的份额 rho 是所有过渡态共有的（会抵消）：n 次抽样的 ee
  function eeSamples(R, S, T, sig, rho, n, seed = 1) {
    const u = rng(seed), own = sig * Math.sqrt(1 - rho), com = sig * Math.sqrt(rho), out = new Float64Array(n);
    for (let k = 0; k < n; k++) { const c = com * randn(u), r = R.map((e) => e + c + own * randn(u)), s = S.map((e) => e + c + own * randn(u)); out[k] = eeOfSets(r, s, T); }
    return out;
  }

  // ── 第九章 激子耦合的圆二色 ─────────────────────────────────────────
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // 两个一样的跃迁偶极（mu，德拜），中心相距 R（Å，沿 z），和连线的夹角 alpha（C₂ 对称），从前往后看后面那个转过 theta（顺时针为正）。
  // H = [[ν₀, V], [V, ν₀]]。旋转强度用 Rosenfeld 公式：位于 r 处的偶极带着磁偶极 iπν₀ r × μ，R_k = πν₀ Σᵢⱼ cᵢcⱼ μᵢ·(rⱼ × μⱼ)。
  // 返回耦合 V（cm⁻¹）、两个态的能量 E、偶极强度 D（D²）、旋转强度 Rot（10⁻⁴⁰ esu² cm²）；shift 把原点挪开，结果不该变
  function couplet({ mu, R, theta, alpha = 90, nu0, shift = [0, 0, 0] }) {
    const t = (theta * Math.PI) / 180, a = (alpha * Math.PI) / 180, sa = Math.sin(a), ca = Math.cos(a);
    // 第一个在 z = 0，观察者从 −z 往 +z 看；x → y 的转动在他眼里是顺时针
    const m = [[mu * sa, 0, mu * ca], [mu * sa * Math.cos(t), mu * sa * Math.sin(t), -mu * ca]], r = [[0, 0, 0], [0, 0, R]].map((v) => v.map((x, i) => x + shift[i]));
    const V = (C.D2A3 * (dot(m[0], m[1]) - 3 * m[0][2] * m[1][2])) / R ** 3, H = [[nu0, V], [V, nu0]];
    // V 正好是 0 时两个态简并，任取一组基都行：取 (1, ±1)/√2
    const { values: E, vectors: c } = V === 0 ? { values: [nu0, nu0], vectors: [[Math.SQRT1_2, -Math.SQRT1_2], [Math.SQRT1_2, Math.SQRT1_2]] } : symEig(H);
    const D = c.map((v) => [0, 1, 2].reduce((s, i) => s + (v[0] * m[0][i] + v[1] * m[1][i]) ** 2, 0));
    // 1 D² Å cm⁻¹ = 10⁻³⁶ × 10⁻⁸ × 1 esu² cm² → 以 10⁻⁴⁰ 计要乘 10⁻⁴
    const Rot = c.map((v) => { const M = [0, 1].map((j) => cross(r[j], m[j])); let s = 0; for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) s += v[i] * v[j] * dot(m[i], M[j]); return Math.PI * nu0 * s * 1e-4; });
    return { V, E, D, Rot, m, r };
  }
  // 旋转强度和偶极强度 → 谱：R = 22.96 × 10⁻⁴⁰ ∫ Δε/ν̃ dν̃，D = 4 × 22.96 × 10⁻⁴⁰ ∫ ε/ν̃ dν̃（cgs；系数是 3000 ln10 · hc / 32π³N_A）
  const CDK = (3000 * Math.LN10 * 6.62607015e-27 * 2.99792458e10) / (32 * Math.PI ** 3 * C.NA) / 1e-40;
  const band = (nu, n0, fwhm) => Math.sqrt((4 * Math.LN2) / Math.PI) / fwhm * Math.exp((-4 * Math.LN2 * (nu - n0) ** 2) / (fwhm * fwhm)); // 面积为 1 的高斯
  const cdAt = (nu, X, fwhm) => X.E.map((e, k) => (X.Rot[k] * nu * band(nu, e, fwhm)) / CDK);
  const uvAt = (nu, X, fwhm) => X.E.map((e, k) => (X.D[k] * 1e4 * nu * band(nu, e, fwhm)) / (4 * CDK));

  // ── 第十章 宇称不守恒的能量差 ───────────────────────────────────────
  // 两只手差 dE（kJ/mol）时平衡（或两条过渡态差 dE 时动力学）留下的偏差 ee = tanh(dE/2RT)
  const biasOf = (dE, T) => Math.tanh(dE / (2 * C.RkJ * T));
  // N 个分子的一瓶，偏差是 b：受偏爱的那只手占多数的概率减去 1/2（正态近似；N 大到偏差只有 10⁻¹⁵ 时也不丢精度）
  const winEdge = (b, N) => 0.5 * erf((b * Math.sqrt(N)) / Math.sqrt(2 * (1 - b * b)));
  // 同一件事的精确值：二项分布的尾巴，正好平局算半次
  const winExact = (b, N) => { const p = (1 + b) / 2, half = N / 2; return binomRange(N, Math.floor(half) + 1, N, p) + (N % 2 === 0 ? 0.5 * binomRange(N, half, half, p) : 0); };
  // 只看每瓶哪只手多：要多少瓶才能以 95 % 的把握（双侧）、80 % 的机会看出 1/2 + d 和 1/2 不一样
  const runsNeeded = (d) => ((1.959964 * 0.5 + 0.841621 * Math.sqrt(Math.max(0, 0.25 - d * d))) / d) ** 2;
  // 一次试验里偏差能盖过随机的涨落（z 倍标准差）要的分子数
  const moleculesFor = (b, z = 1.644854) => (z * z * (1 - b * b)) / (b * b);
  // k 次成功 / n 次的精确 95 % 置信区间（Clopper–Pearson）
  function clopper(k, n, conf = 0.95) {
    const a = (1 - conf) / 2;
    return [k === 0 ? 0 : bisect((p) => binomRange(n, k, n, p) - a, 1e-9, 1 - 1e-9), k === n ? 1 : bisect((p) => a - binomRange(n, 0, k, p), 1e-9, 1 - 1e-9)];
  }

  const M = { C, lin, rng, randn, erf, erfc, phi, solve, symEig, ode, bisect, central, meanAbsEe, asymAbsEe, binomRange, pop32, tossFlask, RT, eeOfGap, gapOfEe, eeProb, eyring, conformers, eeOfHands, krAt, krFromC, sFromSub, sFromProd, krLeft, krIntegrate, dkrAt, dkrYield, dkrEe, ml2, reservoir, ml3, roundOnce, roundLive, smallGain, SOAI, frank, frankEe, frankInv, kspOf, eutecticEe, dissolve, viedmaRhs, viedma, viedmaGrowth, boltz, eeOfSets, eeSamples, cross, dot, couplet, CDK, band, cdAt, uvAt, biasOf, winEdge, winExact, runsNeeded, moleculesFor, clopper };
  (typeof window === 'undefined' ? globalThis : window).MOLASTRIA_CHI_MODELS = M;
  if (typeof module === 'object' && module.exports) module.exports = M;
})();
