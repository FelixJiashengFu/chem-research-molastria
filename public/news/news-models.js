'use strict';
// 化学与材料新闻 · 演示用的数学（纯函数，没有 DOM；tools/news-test.mjs 测）。
// 1. 自由基对的单重态–T0 混合（两能级，高场近似）；2. 三重态（S = 1）在 X 波段的粉末 EPR 谱，带自旋极化；
// 3. 三重态的零场能级、ODMR 跃迁和弱磁场下的能级（3×3 精确对角化）；4. 两个电子自旋的点偶极 D 值；
// 6. 二维玩具表面上的吸附：真实势上的弛豫、近平衡才准的“机器学习势”、周期布朗桥（DBCata 的演示）；
// 7. 活化自由能差和速率比（钯笼一条）；8. 机器学习势跑分子动力学的时间账（ILMlip 一条）；
// 9. 先学“算得出来的描述符”再微调的玩具：随机特征岭回归，对照从头学（CheMeleon 一条）；
// 10–11. Kagan 的 ML₂ 模型和把它接成的不对称自催化（2026 年诺贝尔化学奖一条）；12. Allen–Dynes 公式、同位素效应和镧钪氢化物论文里的数据点；
// 13–14. 电阻校正和 Tafel 图、开关电流下的连续还原（被更正的结论一条）；15–16. 七个铁的自旋排法、行列式计数和已发表的量子资源估算（FeMoco 一条）；
// 17–18. 水分子偶极的抵消和涨落指标、十个机器学习势考水的成绩（arXiv:2612.31292 的数据）。
// 单位：频率 MHz，磁场 mT，时间 ns 或 μs（各函数注明）。
(() => {
  // g = 2.0023 的电子：γ = gμB/h，单位 MHz/mT（μB/h = 13.996 245 GHz/T）
  const MUB_H = 13.996245; // MHz/mT
  const gamma = (g = 2.0023) => g * MUB_H;

  // ── 1. 自由基对：|S⟩ 和 |T0⟩ 两个态 ─────────────────────────────────────────
  // H = h[[J, Q], [Q, −J]]：S 和 T0 的能量差是 2J（单位 MHz），Q 是把两者混起来的那一项：
  // Q = (Δg μB B0 / h + a1 − a2) / 2，a1、a2 是两个自由基各自感受到的超精细场（这里取一个有效值）。
  // 从 S 出发，t 时刻在 T0 的概率 P(t) = Q²/(J²+Q²) · sin²(2π√(J²+Q²) t)，t 单位 μs（MHz·μs = 1）。
  function stMix(J, Q, t) {
    const w = Math.hypot(J, Q);
    if (w === 0) return 0;
    const s = Math.sin(2 * Math.PI * w * t);
    return (Q * Q) / (w * w) * s * s;
  }
  // Δg 带来的混合频率：Q_Δg = Δg μB B0 / (2h)，单位 MHz（B0 单位 mT）
  const qFromDg = (dg, B0) => (dg * MUB_H * B0) / 2;
  // 自由基对有寿命 τ（μs，指数分布）时，最后落在 T0 的平均比例：
  // ∫ k e^{−kt} P(t) dt = Q²/(J²+Q²) · 2Ω²/(k²+4Ω²)，Ω = 2π√(J²+Q²)，k = 1/τ
  function stYield(J, Q, tau) {
    const w = Math.hypot(J, Q);
    if (w === 0 || !(tau > 0)) return 0;
    const W = 2 * Math.PI * w, k = 1 / tau;
    return (Q * Q) / (w * w) * (2 * W * W) / (k * k + 4 * W * W);
  }
  // 超精细场不止一个值：取高斯分布（宽 sigma，MHz）上的平均。在 ±6σ 上用 241 点的 Simpson 积分，结果确定、可复现
  // ⟨f(Q0 + q)⟩，q ~ N(0, sigma²)。f 随 q 振荡得越快（t 越长），格点要越密，否则会出现假的“回潮”：n 由调用方给（偶数）
  function gaussAvg(f, Q0, sigma, n = 240) {
    if (!(sigma > 0)) return f(Q0);
    const a = -6, h = 12 / n;
    let s = 0, wsum = 0;
    for (let i = 0; i <= n; i++) {
      const x = a + i * h, c = i === 0 || i === n ? 1 : i % 2 ? 4 : 2, w = c * Math.exp(-x * x / 2);
      s += w * f(Q0 + sigma * x); wsum += w;
    }
    return s / wsum;
  }
  // sin²(2π√(J²+q²)t) 在 q 上的周期不短于 1/(2t)，每个周期取至少 16 个点
  const gridFor = (sigma, t) => 2 * Math.ceil(Math.min(6000, Math.max(240, 12 * sigma * 2 * t * 16)) / 2);
  const stMixAvg = (J, Q0, sigma, t) => gaussAvg((q) => stMix(J, q, t), Q0, sigma, gridFor(sigma, t));
  const stYieldAvg = (J, Q0, sigma, tau) => gaussAvg((q) => stYield(J, q, tau), Q0, sigma);

  // ── 2. 三重态的粉末 EPR 谱 ───────────────────────────────────────────────
  // 零场分裂 H = D(Sz² − S²/3) + E(Sx² − Sy²)。磁场方向 n（在零场主轴系里）上的一阶能量：
  // E_m = gμB B m + X (m² − 2/3)，X = D(3n_z² − 1)/2 + (3/2)E(n_x² − n_y²)。
  // 于是 −1↔0 在 B = (ν + X)/γ 共振，0↔+1 在 B = (ν − X)/γ 共振。
  // 布居：系间窜越（ISC）给的是零场能级 Tx、Ty、Tz 的布居 Px、Py、Pz，投到高场：
  // p0 = Σ Pi ni²，p± = Σ Pi (1 − ni²)/2；只进 T0 的情形 p0 = 1、p± = 0。
  // 强度 ∝ 下能级布居 − 上能级布居：正的是吸收（A），负的是发射（E）。
  function sphere(n) {
    // Fibonacci 球面点，只取上半球（谱对 n → −n 不变）
    const out = [], ga = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < n; i++) {
      const z = 1 - (i + 0.5) / n, r = Math.sqrt(1 - z * z), p = ga * i;
      out.push([r * Math.cos(p), r * Math.sin(p), z]);
    }
    return out;
  }
  const popsAt = (n, pops) => {
    if (pops.mode === 't0') return [0, 1, 0];
    const [Px, Py, Pz] = pops.P, s = Px + Py + Pz || 1;
    const p0 = (Px * n[0] * n[0] + Py * n[1] * n[1] + Pz * n[2] * n[2]) / s;
    const pm = (1 - p0) / 2;
    return [pm, p0, pm]; // m = −1, 0, +1
  };
  /**
   * 粉末谱的“棍”：每个方向两条线 { B, I }。o = { D, E, nu (MHz), g, pops: { mode:'isc', P:[Px,Py,Pz] } | { mode:'t0' }, n }
   */
  function tripletSticks(o) {
    const gm = gamma(o.g), pts = sphere(o.n || 1500), out = [];
    for (const n of pts) {
      const X = (o.D * (3 * n[2] * n[2] - 1)) / 2 + 1.5 * o.E * (n[0] * n[0] - n[1] * n[1]);
      const [pm, p0, pp] = popsAt(n, o.pops);
      out.push({ B: (o.nu + X) / gm, I: pm - p0 }, { B: (o.nu - X) / gm, I: p0 - pp });
    }
    return out;
  }
  // 把棍展成高斯线（半高宽 fwhm，mT），在 [b0, b1] 上取 npts 个点
  function broaden(sticks, b0, b1, npts, fwhm) {
    const xs = [], ys = new Array(npts).fill(0), s = fwhm / 2.3548200450309493, inv = 1 / (2 * s * s), dx = (b1 - b0) / (npts - 1);
    for (let i = 0; i < npts; i++) xs.push(b0 + i * dx);
    const reach = 5 * s;
    for (const st of sticks) {
      const i0 = Math.max(0, Math.floor((st.B - reach - b0) / dx)), i1 = Math.min(npts - 1, Math.ceil((st.B + reach - b0) / dx));
      for (let i = i0; i <= i1; i++) { const d = xs[i] - st.B; ys[i] += st.I * Math.exp(-d * d * inv); }
    }
    const m = Math.max(1e-12, ...ys.map(Math.abs));
    return { xs, ys: ys.map((v) => v / m) };
  }
  // 粉末谱最外面两条线（z 方向）之间的距离 2|D|/γ（mT）
  const spanMT = (D, g) => (2 * Math.abs(D)) / gamma(g);

  // ── 3. 零场和弱磁场下的三重态能级 ────────────────────────────────────────
  // 零场：E_X = D/3 − E，E_Y = D/3 + E，E_Z = −2D/3；ODMR 看到三条跃迁：2E、D − E、D + E。
  function zeroField(D, E) {
    const lv = { X: D / 3 - E, Y: D / 3 + E, Z: (-2 * D) / 3 };
    const lines = [Math.abs(lv.X - lv.Y), Math.abs(lv.X - lv.Z), Math.abs(lv.Y - lv.Z)].sort((a, b) => a - b);
    return { levels: lv, lines };
  }
  // 反过来：由三条 ODMR 线读出 |D|、|E|（三条线排好序：2E、D − E、D + E）
  function fromLines(lines) {
    const [a, b, c] = [...lines].sort((x, y) => x - y);
    return { D: (b + c) / 2, E: (c - b) / 2, check: a - (c - b) };
  }
  // 3×3 实对称矩阵的本征值（Jacobi 旋转），从小到大
  function eig3(A) {
    const a = A.map((r) => r.slice());
    for (let sweep = 0; sweep < 60; sweep++) {
      let off = 0;
      for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) off += a[p][q] * a[p][q];
      if (off < 1e-24) break;
      for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < 3; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
        for (let k = 0; k < 3; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      }
    }
    return [a[0][0], a[1][1], a[2][2]].sort((x, y) => x - y);
  }
  // 在 |+1⟩、|0⟩、|−1⟩ 基里写 H（MHz）：零场部分 diag(D/3, −2D/3, D/3)，E 连着 +1 和 −1；
  // 磁场沿 z：γB·diag(1, 0, −1)；沿 x：γB·Sx，Sx = [[0,1,0],[1,0,1],[0,1,0]]/√2。两种都是实矩阵。
  function levelsAt(D, E, B, axis = 'z', g = 2.0023) {
    const z = gamma(g) * B, H = [[D / 3, 0, E], [0, (-2 * D) / 3, 0], [E, 0, D / 3]];
    if (axis === 'z') { H[0][0] += z; H[2][2] -= z; }
    else { const v = z / Math.SQRT2; H[0][1] += v; H[1][0] += v; H[1][2] += v; H[2][1] += v; }
    return eig3(H);
  }

  // ── 4. 两个电子自旋的点偶极相互作用 ───────────────────────────────────────
  // 偶极耦合常数 d = (μ0/4π) g² μB² / (h r³) = 52.04 MHz·nm³ / r³（g ≈ 2.0023）；
  // 把两个自旋看成一个三重态时，零场分裂 |D| = (3/2) d。
  const DIP = 52.04;
  const dipD = (rNm) => (1.5 * DIP) / (rNm * rNm * rNm);
  const rFromD = (D) => Math.cbrt((1.5 * DIP) / Math.abs(D));

  // ── 5. 两条路竞争：k1/(k1 + k2) ──────────────────────────────────────────
  const branch = (tau1, tau2) => (1 / tau1) / (1 / tau1 + 1 / tau2);

  // ── 6. 吸附结构：一个二维玩具表面上的力弛豫和布朗桥（DBCata 那一条的演示） ──────────────────
  // 一个吸附原子在周期为 1 的正方形表面上的位置 (x, y)。势能 V 是几口周期排列的高斯井：空位（0.5, 0.5）最深，
  // 两个桥位（0.5, 0）、（0, 0.5）是浅井，顶位（0, 0）是一个鼓包。“DFT”就是在 V 上最速下降到局部极小。
  // “机器学习势”在极小附近和 V 一样（训练数据都是近平衡的），离极小远了就叠上一个固定的起伏误差 ε·S(d)·G(x, y)。
  // 布朗桥：训练数据是 N 对（初猜 y，弛豫后的 x），初猜按“规则位点 + 高斯偏移”生成；去噪器用这批数据的
  // 经验分布的最优去噪器（核回归），也就是一个训练好的网络想逼近的那个函数。采样走 ODE（σ_t = 0），K 步。
  const SURF = [
    { c: [0.5, 0.5], a: -1.0, s: 0.16, name: 'hollow' },
    { c: [0.5, 0], a: -0.4, s: 0.10, name: 'bridge' },
    { c: [0, 0.5], a: -0.4, s: 0.10, name: 'bridge' },
    { c: [0, 0], a: 0.6, s: 0.12, name: 'top' },
  ];
  const SITES = [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]]; // 规则枚举的位点：顶、桥、桥、空
  const MINIMA = [[0.5, 0.5], [0.5, 0], [0, 0.5]];
  const wrap1 = (v) => v - Math.floor(v);
  const mimg = (d) => d - Math.round(d); // 最小像：差值折到 [−½, ½]
  const pdist = (a, b) => Math.hypot(mimg(a[0] - b[0]), mimg(a[1] - b[1]));
  function surfV(x, y) {
    x = wrap1(x); y = wrap1(y); // 先折回晶胞，九个像就够，而且严格周期
    let e = 0;
    for (const w of SURF) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const dx = x - w.c[0] - i, dy = y - w.c[1] - j;
      e += w.a * Math.exp(-(dx * dx + dy * dy) / (2 * w.s * w.s));
    }
    return e;
  }
  function surfGrad(x, y) {
    x = wrap1(x); y = wrap1(y); // 先折回晶胞，九个像就够，而且严格周期
    let gx = 0, gy = 0;
    for (const w of SURF) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const dx = x - w.c[0] - i, dy = y - w.c[1] - j, s2 = w.s * w.s, f = w.a * Math.exp(-(dx * dx + dy * dy) / (2 * s2));
      gx -= (f * dx) / s2; gy -= (f * dy) / s2;
    }
    return [gx, gy];
  }
  const minDist = (x, y) => Math.min(...MINIMA.map((c) => pdist([x, y], c)));
  const smoothstep = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
  // 误差只在离最近的极小超过 0.07 之后出现，0.19 以外全开；G 是整数频率的三角函数，所以 V_ML 仍然是周期的
  const mlipErr = (x, y) => smoothstep((minDist(x, y) - 0.07) / 0.12) * Math.sin(2 * Math.PI * (2 * x + y) + 1.3) * Math.cos(2 * Math.PI * (x - 2 * y) + 0.4);
  const mlipV = (x, y, eps) => surfV(x, y) + eps * mlipErr(x, y);
  function mlipGrad(x, y, eps) {
    const h = 1e-5, f = (a, b) => mlipV(a, b, eps);
    return [(f(x + h, y) - f(x - h, y)) / (2 * h), (f(x, y + h) - f(x, y - h)) / (2 * h)];
  }
  // 最速下降：步长 η·|∇V|，每步最多 0.02，|∇V| < tol 停；坐标不折回（画轨迹用），终点另外折回到 [0, 1)
  function descend(grad, x, y, { eta = 0.003, steps = 6000, tol = 1e-4, every = 5 } = {}) {
    const path = [[x, y]];
    let k = 0;
    for (; k < steps; k++) {
      const [gx, gy] = grad(x, y), n = Math.hypot(gx, gy);
      if (n < tol) break;
      let sx = eta * gx, sy = eta * gy;
      const m = Math.hypot(sx, sy);
      if (m > 0.02) { sx *= 0.02 / m; sy *= 0.02 / m; }
      x -= sx; y -= sy;
      if (k % every === 0) path.push([x, y]);
    }
    path.push([x, y]);
    return { x: [wrap1(x), wrap1(y)], end: [x, y], path, steps: k };
  }
  const relaxTrue = (y) => descend(surfGrad, y[0], y[1]);
  const relaxML = (y, eps) => descend((a, b) => mlipGrad(a, b, eps), y[0], y[1]);
  // 可复现的随机数（mulberry32）和 Box–Muller
  function rng(seed) {
    let s = seed >>> 0;
    return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  // N 对训练数据：第 i 个初猜放在规则位点 SITES[i mod 4]，加标准差 sig 的高斯偏移；弛豫用真实的 V
  function adsPairs(n, seed = 7, sig = 0.08) {
    const r = rng(seed), g = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()), out = [];
    for (let i = 0; i < n; i++) {
      const s = SITES[i % 4], y = [wrap1(s[0] + sig * g()), wrap1(s[1] + sig * g())];
      out.push({ y, x: relaxTrue(y).x });
    }
    return out;
  }
  // 桥的方差 δ_t = 2s(m_t − m_t²)，m_t = t/T（论文式 2）
  const bridgeVar = (m, s) => 2 * s * (m - m * m);
  // 周期插值：从 x0 到 y 的第 m 处。nearest = true 用最小像位移（论文式 8），false 是直接线性插值
  const periodicInterp = (x0, y, m, nearest = true) => [0, 1].map((k) => { const d = y[k] - x0[k]; return x0[k] + m * (nearest ? mimg(d) : d); });
  // 经验分布的最优去噪器：给定 x_t，预测 x_t − x0 的条件期望。每对数据在 t 处的桥均值 μ_i = x0_i + m·mimg(y_i − x0_i)，
  // 方差 δ_t + h²（h 是核宽，δ_t = 0 的两端靠它不退化）。返回 [εx, εy]，都按最小像算
  function denoise(data, xt, m, s, h) {
    const v2 = 2 * (bridgeVar(m, s) + h * h), n = data.length, lw = new Float64Array(n);
    let wmax = -Infinity;
    for (let i = 0; i < n; i++) {
      const p = data[i], mx = p.x[0] + m * mimg(p.y[0] - p.x[0]), my = p.x[1] + m * mimg(p.y[1] - p.x[1]);
      const dx = mimg(xt[0] - mx), dy = mimg(xt[1] - my), l = -(dx * dx + dy * dy) / v2;
      lw[i] = l; if (l > wmax) wmax = l;
    }
    let sw = 0, ex = 0, ey = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.exp(lw[i] - wmax);
      if (w < 1e-12) continue;
      sw += w; ex += w * mimg(xt[0] - data[i].x[0]); ey += w * mimg(xt[1] - data[i].x[1]);
    }
    return [ex / sw, ey / sw];
  }
  // 反向 ODE 采样（论文式 10，σ_t = 0）：x̂0 = x_t − ε̂；x_{t−1} = (1 − m_{t−1}) x̂0 + m_{t−1} y + √(δ_{t−1}/δ_t)·(x_t − (1 − m_t) x̂0 − m_t y)。
  // y 取离 x̂0 最近的像（最近原子插值）。返回终点（折回 [0, 1)）和每一步的位置
  function bridgeSample(data, y, { K = 20, s = 0.02, h = 0.035 } = {}) {
    let xt = [y[0], y[1]];
    const path = [[xt[0], xt[1]]], preds = [];
    for (let k = K; k >= 1; k--) {
      const m = k / K, mp = (k - 1) / K, dt = bridgeVar(m, s), e = denoise(data, xt, m, s, h);
      const x0 = [xt[0] - e[0], xt[1] - e[1]], yy = [x0[0] + mimg(y[0] - x0[0]), x0[1] + mimg(y[1] - x0[1])];
      const r = dt > 0 ? Math.sqrt(bridgeVar(mp, s) / dt) : 0;
      const res = [0, 1].map((q) => mimg(xt[q] - ((1 - m) * x0[q] + m * yy[q])));
      xt = [0, 1].map((q) => (1 - mp) * x0[q] + mp * yy[q] + r * res[q]);
      path.push([xt[0], xt[1]]); preds.push(x0);
    }
    return { x: [wrap1(xt[0]), wrap1(xt[1])], end: xt, path, preds };
  }
  // 一批初猜上的成功率：终点离真实弛豫结果（同一个初猜在 V 上最速下降）不到 tol 算成功
  function adsScore(data, tests, { eps = 0.5, K = 20, s = 0.02, h = 0.035, tol = 0.03 } = {}) {
    let b = 0, ml = 0;
    for (const p of tests) {
      if (pdist(bridgeSample(data, p.y, { K, s, h }).x, p.x) < tol) b++;
      if (pdist(relaxML(p.y, eps).x, p.x) < tol) ml++;
    }
    return { bridge: b / tests.length, mlip: ml / tests.length, n: tests.length };
  }

  // ── 7. 活化自由能和速率：k₁/k₂ = exp(ΔΔG‡/RT)（Eyring，前因子相同时在比值里约掉）─────────────
  const R_KCAL = 1.987204259e-3; // kcal mol⁻¹ K⁻¹
  const rateRatio = (ddG, T = 298.15) => Math.exp(ddG / (R_KCAL * T));
  const ddgFromRatio = (r, T = 298.15) => R_KCAL * T * Math.log(r);
  const perDecade = (T = 298.15) => R_KCAL * T * Math.LN10;

  // ── 8. 分子动力学的时间账 ─────────────────────────────────────────────────
  // 吞吐量 tp 以“原子·步 / 秒”计（论文在 10⁴ 个 Cu 原子、一张 B200、ASE 下测的）；N 个原子、步长 dt（fs）跑 1 ns 要多少秒。
  // 这里假设吞吐量和体系大小无关（原子数变了，实际吞吐量会变，演示里写明）
  const secPerNs = (tp, N, dtFs = 1) => (1e6 / dtFs) * N / tp;
  const nsPerDay = (tp, N, dtFs = 1) => 86400 / secPerNs(tp, N, dtFs);
  // 论文表 I 和正文的数（fcc Cu，10⁴ 个原子，ASE，一张 Nvidia B200）。f1 是 Matbench Discovery 的 F1；
  // XL 的吞吐量论文只说“比 MACE-OMAT-0 快 104 倍”，这里按 104 × 1.26 × 10⁴ 算；MACE-OMAT-0 的 F1 写的是同架构 MACE-MPA-0 的 0.852
  const MLIPS = [
    { id: 'xs', name: 'ILMlip-XS', params: 1.4e5, tp: 1.2e7, f1: 0.748, ours: true },
    { id: 's', name: 'ILMlip-S', params: 3.01e5, tp: 1.16e7, f1: 0.788, ours: true },
    { id: 'xl', name: 'ILMlip-XL', params: 6.95e6, tp: 104 * 1.26e4, f1: 0.895, ours: true, derived: true },
    { id: 'xxl', name: 'ILMlip-XXL', params: 2.782e7, tp: 5.1e5, f1: 0.911, ours: true },
    { id: 'dpa', name: 'DPA-4.1C-Air', params: 4.3e5, tp: 3.7e6, f1: 0.799 },
    { id: 'nep', name: 'NEP89', params: 9.8e5, tp: 2.2e6, f1: null },
    { id: 'mace', name: 'MACE-OMAT-0 (medium)', params: 9.1e6, tp: 1.26e4, f1: 0.852 },
  ];

  // ── 9. 描述符预训练的玩具 ────────────────────────────────────────────────
  // “分子”是 6 维的随机向量 x；“描述符”d(x) = tanh(Ax + b)，6 个，算得出来、不要标注（像 Mordred）。A 的第 0 列是 0：
  // 描述符看不见 x₀。两种性质：smooth = v·d + 噪声（像溶解度，描述符说得清）；cliff = v·d + 0.9·tanh(4x₀)（结构上的一点改动
  // 引起活性的大跳，描述符看不见）。三种模型都是岭回归：
  //   scratch：在 F 个随机傅里叶特征 φ(x) 上直接学性质（灵活，但缺数据时不行，相当于从头训练的网络）；
  //   pretrained：先用 M 个没有标注的分子学 φ(x) → d（预训练），再在学到的 d̂(x) 上学性质（相当于 CheMeleon 再微调最后一层）；
  //   desc：直接在真的 d(x) 上学（算好描述符再拟合的经典做法，是 pretrained 的上限）。
  const DX = 6, DD = 6, NF = 160;
  function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r()); }
  // 对称正定方程组（Cholesky）
  function cholSolve(A, b) {
    const n = b.length, L = A.map((r) => r.slice());
    for (let j = 0; j < n; j++) {
      let d = L[j][j]; for (let k = 0; k < j; k++) d -= L[j][k] * L[j][k];
      d = Math.sqrt(Math.max(d, 1e-14)); L[j][j] = d;
      for (let i = j + 1; i < n; i++) { let s = L[i][j]; for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k]; L[i][j] = s / d; }
    }
    const y = new Array(n);
    for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i][k] * y[k]; y[i] = s / L[i][i]; }
    const x = new Array(n);
    for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k]; x[i] = s / L[i][i]; }
    return x;
  }
  // 岭回归，截距不罚：先中心化。X 是行的数组，Y 是一列或多列（数组的数组，按列）
  function ridge(X, Ys, lam) {
    const n = X.length, p = X[0].length, mu = new Array(p).fill(0);
    for (const r of X) for (let j = 0; j < p; j++) mu[j] += r[j] / n;
    const G = Array.from({ length: p }, () => new Array(p).fill(0));
    const Xc = X.map((r) => r.map((v, j) => v - mu[j]));
    for (const r of Xc) for (let i = 0; i < p; i++) { const ri = r[i]; if (!ri) continue; const gi = G[i]; for (let j = i; j < p; j++) gi[j] += ri * r[j]; }
    for (let i = 0; i < p; i++) { G[i][i] += lam * n; for (let j = 0; j < i; j++) G[i][j] = G[j][i]; }
    return Ys.map((y) => {
      const ym = y.reduce((a, v) => a + v, 0) / n, b = new Array(p).fill(0);
      for (let k = 0; k < n; k++) { const t = y[k] - ym, r = Xc[k]; for (let j = 0; j < p; j++) b[j] += r[j] * t; }
      const w = cholSolve(G, b), c = ym - w.reduce((a, v, j) => a + v * mu[j], 0);
      return (x) => c + w.reduce((a, v, j) => a + v * x[j], 0);
    });
  }
  function ptWorld(seed = 11) {
    const r = rng(seed), g = () => gauss(r);
    const A = Array.from({ length: DD }, () => Array.from({ length: DX }, (_, j) => (j === 0 ? 0 : g() / Math.sqrt(DX - 1))));
    const b = Array.from({ length: DD }, () => 0.3 * g());
    const W = Array.from({ length: NF }, () => Array.from({ length: DX }, () => g() / 2.2)), c = Array.from({ length: NF }, () => 2 * Math.PI * r());
    let v = Array.from({ length: DD }, () => g()); const vn = Math.hypot(...v); v = v.map((x) => (1.4 * x) / vn);
    const desc = (x) => A.map((a, i) => Math.tanh(a.reduce((s, w, j) => s + w * x[j], b[i])));
    const feat = (x) => W.map((w, i) => Math.SQRT2 * Math.cos(w.reduce((s, q, j) => s + q * x[j], c[i])));
    const mol = () => Array.from({ length: DX }, g);
    const prop = (x, kind) => { const d = desc(x); return v.reduce((s, q, j) => s + q * d[j], 0) + (kind === 'cliff' ? 0.9 * Math.tanh(4 * x[0]) : 0); };
    return { desc, feat, mol, prop, r, g };
  }
  // 预训练：M 个没有标注的分子，学 φ(x) → d(x)（6 个输出一起解）。返回 d̂(x) 和预训练的 RMSE（在另外 300 个分子上）
  function ptPretrain(world, M = 1500, lam = 1e-4) {
    const xs = Array.from({ length: M }, world.mol), F = xs.map(world.feat), D = xs.map(world.desc);
    const fs = ridge(F, Array.from({ length: DD }, (_, k) => D.map((d) => d[k])), lam);
    const dhat = (x) => { const f = world.feat(x); return fs.map((h) => h(f)); };
    let se = 0; for (let i = 0; i < 300; i++) { const x = world.mol(), d = world.desc(x), e = dhat(x); for (let k = 0; k < DD; k++) se += (d[k] - e[k]) ** 2; }
    return { dhat, rmse: Math.sqrt(se / (300 * DD)) };
  }
  // 一条学习曲线：每个 N 抽 reps 组训练集，在同一个 400 个分子的测试集上算三种模型的 RMSE。noise 是性质的测量噪声
  function ptCurve({ kind = 'smooth', Ns = [10, 20, 40, 80, 160, 320, 640], M = 1500, noise = 0.1, reps = 3, seed = 11 } = {}) {
    const w = ptWorld(seed), pre = ptPretrain(w, M);
    const test = Array.from({ length: 400 }, w.mol), yt = test.map((x) => w.prop(x, kind));
    const tf = { scratch: test.map(w.feat), pretrained: test.map(pre.dhat), desc: test.map(w.desc) };
    const rmse = (f, X) => Math.sqrt(X.reduce((s, x, i) => s + (f(x) - yt[i]) ** 2, 0) / X.length);
    const lam = { scratch: 2e-2, pretrained: 1e-3, desc: 1e-3 };
    const out = { Ns, scratch: [], pretrained: [], desc: [], preRmse: pre.rmse, sd: Math.sqrt(yt.reduce((s, y) => s + y * y, 0) / yt.length - (yt.reduce((s, y) => s + y, 0) / yt.length) ** 2) };
    for (const N of Ns) {
      const acc = { scratch: 0, pretrained: 0, desc: 0 };
      for (let k = 0; k < reps; k++) {
        const xs = Array.from({ length: N }, w.mol), ys = xs.map((x) => w.prop(x, kind) + noise * w.g());
        const tr = { scratch: xs.map(w.feat), pretrained: xs.map(pre.dhat), desc: xs.map(w.desc) };
        for (const m of ['scratch', 'pretrained', 'desc']) { const [f] = ridge(tr[m], [ys], lam[m]); acc[m] += rmse(f, tf[m]) / reps; }
      }
      for (const m of ['scratch', 'pretrained', 'desc']) out[m].push(acc[m]);
    }
    return out;
  }

  // ── 10. 手性放大：Kagan 的 ML₂ 模型（2026 年诺贝尔化学奖一条）───────────────────────────
  // 一个金属抓两个手性配体，投进去的配体 ee 是 e（0–1）。三种配合物 RR、SS、RS 快速平衡，K = [RS]²/([RR][SS])，随机配对时 K = 4。
  // β = [RS]/([RR] + [SS])，由物料平衡解一个二次方程；g 是混合型 RS 相对 RR（SS）的反应速率。
  // 产物 ee = ee_max·e·(1 + β)/(1 + gβ)（诺贝尔委员会科学背景的式 2、3）；总速率（和纯配体相比）= (1 + gβ)/(1 + β)。
  function ml2Beta(e, K = 4) {
    if (K === Infinity) return e > 0 ? (1 - e) / e : Infinity;
    const a = 4 + K * e * e;
    return Math.max(0, (Math.sqrt(K * (4 + K * e * e) - 4 * K * e * e) - K * e * e) / a); // e = 1 时浮点误差会给出 −1e−17
  }
  const ml2Ee = (e, { K = 4, g = 0, eemax = 1 } = {}) => { const b = ml2Beta(e, K); return e === 0 ? 0 : b === Infinity ? 0 : (eemax * e * (1 + b)) / (1 + g * b); };
  const ml2Rate = (e, { K = 4, g = 0 } = {}) => { const b = ml2Beta(e, K); return (1 + g * b) / (1 + b); };

  // ── 11. 不对称自催化：产物就是催化剂（同一条）────────────────────────────────────────
  // 把上面的模型接成自催化：每一刻新生成的分子，ee 由这一刻的催化剂池决定（F(e) = ml2Ee），然后并进池子。池子总量 T 从 T₀ 长到 n·T₀：
  // d(T·e)/dT = F(e)，也就是 de/d ln T = F(e) − e。只和“长了多少倍”有关，和每一步的绝对速率无关。
  // K = 4、g = 0、ee_max = 1 时有闭式 e/(1 − e²) = n·e₀/(1 − e₀²)；g = 1 时 e = e₀·n^{ee_max − 1}（没有放大，只有磨损）。
  // e 很小时按 n 的幂次增长，指数 p = F′(0) − 1。
  const autoExp = ({ K = 4, g = 0, eemax = 1 } = {}) => { const b = Math.sqrt(K) / 2; return (eemax * (1 + b)) / (1 + g * b) - 1; };
  function autoRun(e0, n, o = {}, npts = 40) {
    const U = Math.log(n), sub = Math.max(4, Math.ceil((Math.abs(autoExp(o)) + 1) * U * 60 / npts)), h = U / (npts * sub), f = (e) => ml2Ee(e, o) - e;
    const us = [0], es = [e0];
    let e = e0;
    for (let i = 1; i <= npts; i++) {
      for (let k = 0; k < sub; k++) { const a = f(e), b = f(e + (h * a) / 2), c = f(e + (h * b) / 2), d = f(e + h * c); e = Math.min(1, e + (h * (a + 2 * b + 2 * c + d)) / 6); }
      us.push(i / npts); es.push(e);
    }
    return { us, es, end: e, made: (n * e - e0) / (n - 1) }; // made：这一轮新生成的那部分的平均 ee
  }
  // 连着跑几轮：上一轮的全部产物（连同催化剂）是下一轮的催化剂
  function autoRuns(e0, n, runs, o = {}) {
    const out = []; let e = e0;
    for (let k = 0; k < runs; k++) { const r = autoRun(e, n, o); out.push({ start: e, end: r.end, made: r.made, us: r.us, es: r.es }); e = r.end; }
    return out;
  }
  // 纯靠随机：N 个分子各自掷硬币决定左右手，|R − S|/N 的典型大小（标准差）是 1/√N
  const chanceEe = (N) => 1 / Math.sqrt(N);

  // ── 12. 常规超导体的 T_c 估算和同位素效应（镧钪氢化物一条）──────────────────────────────
  // Allen–Dynes 修正的 McMillan 公式：T_c = f₁·(ω_log/1.2)·exp[−1.04(1 + λ)/(λ − μ*(1 + 0.62λ))]，
  // 强耦合因子 f₁ = [1 + (λ/(2.46(1 + 3.8μ*)))^{3/2}]^{1/3}；论文表里“f₁f₂ = 1”就是不乘它。ω_log 用 K。
  function adTc(lam, wlog, mu, strong = false) {
    const d = lam - mu * (1 + 0.62 * lam);
    if (!(d > 0)) return 0;
    const f1 = strong ? Math.cbrt(1 + (lam / (2.46 * (1 + 3.8 * mu))) ** 1.5) : 1;
    return f1 * (wlog / 1.2) * Math.exp((-1.04 * (1 + lam)) / d);
  }
  // 换成氘：谐振子的频率 ∝ 1/√质量，λ 和 μ* 不变。电声耦合里来自氢振动的份额是 h 时，ω_log 乘 (M_H/M_D)^{h/2}，所以 T_c ∝ M^{−α}，α = h/2
  const M_H = 1.00783, M_D = 2.0141;
  const isoScale = (h) => (M_H / M_D) ** (h / 2);
  const isoAlpha = (TH, TD) => Math.log(TH / TD) / Math.log(M_D / M_H);
  // Wu 等人扩展数据表 1（250 GPa，μ* = 0.1）：λ、ω_log（K）、T_c（f₁f₂ = 1 / 带 f₁f₂ / Migdal–Eliashberg，K）
  const HYD_CALC = [
    { id: 'lah10', name: 'LaH₁₀', lam: 2.34, wlog: 1177.3, tc: 187, tcf: 234, me: 275 },
    { id: 'lasch10', name: 'La₀.₉₅Sc₀.₀₅H₁₀', lam: 2.83, wlog: 1199.9, tc: 210, tcf: 279, me: 323 },
  ];
  // 论文公开的压强–温度点（GPa、K，转变起点；四舍五入到 0.1 K）。
  // song：Song 等人图 2b 的源数据 [样品, 压强, 升温, 降温]；songLow：同一张图里 183–195 GPa 的三个镧钪样品 S1–S3，只到约 250 K（升温读数）；du：Du 等人表 1 [样品, 压强下限, 上限, 起点, 零电阻下限, 上限]；
  // wu：Wu 等人图 1c 的源数据 [样品, 压强, 起点]；*LaH10：同一批人测的不含钪的 LaH₁₀；pred：He 等人 2024 年算的 LaSc₂H₂₄
  const HYD_PT = {
    song: [['1', 254, 288.9, 285.4], ['1', 245, 295.5, null], ['3', 253.2, 282.8, 269], ['3', 257.5, 280.7, null], ['4', 260, 298.5, 267.1], ['4', 252, 294.5, 268], ['4', 245, 295.5, 267.1], ['4', 235, 296, 274], ['4', 224, 296, 279], ['4', 218, 296, 279], ['4', 210, 296, 276.1], ['4', 195, 295.5, 279.1], ['5', 266, 291.2, null], ['5', 262, 295.6, null], ['5', 258, 294.2, null], ['5', 250, 293.8, null], ['5', 239, 292, 273], ['4*', 256, 272.2, null], ['5*', 260, 271.2, 265], ['6', 255, 274.5, null], ['6', 249, 273.4, null], ['6', 242, 273.6, null], ['6', 234, 273.6, null], ['7', 267.6, 275, null], ['8', 264.7, 270.6, null], ['9', 248, 270.6, 266], ['10', 252, 271.6, 264.6], ['11', 259, 271.8, null], ['12', 263, 271, 267], ['13', 251, 273.2, null], ['14', 265, 271.4, null]],
    songLow: [['S1', 183, 249], ['S2', 195, 252.9], ['S3', 187, 249]],
    songLaH10: [['La-H#1', 171, 248], ['La-H#2', 221, 245.6]],
    du: [['S1', 240, 246, 265, 233, 243], ['S2', 253, 260, 260, 203, 216], ['S3', 252, 252, 262, null, null], ['S4', 240, 240, 267, null, null], ['S5', 248, 248, 265, null, null]],
    wu: [['1', 248, 273], ['1', 225, 274], ['1', 218, 273], ['2', 197, 275], ['2', 194, 273], ['2', 187, 270], ['4', 262, 276], ['5', 263, 272], ['6', 252, 272], ['7', 265, 267], ['8', 272, 268]],
    wuLaH10: [['9', 228, 243], ['9', 241, 244], ['9', 250, 242], ['9', 255, 241.7], ['9', 261, 240], ['9', 265, 239], ['10', 257, 239], ['10', 260, 238], ['10', 265, 234]],
    pred: [[167, 316], [250, 331]],
    iso: { H: 272, D: 222, P: 250 },
  };
  const ATM_PER_GPA = 1e9 / 101325;

  // ── 13. 电阻校正和 Tafel 图（被更正的结论一条）─────────────────────────────────────────
  // 测到的电势 E = A·log₁₀(i/i₀) + i·R（论文式 1）。i 用 mA、R 用 Ω、A 用 mV/dec，i·R 就是 mV。
  const tafelE = (i, A, i0, R) => A * Math.log10(i / i0) + i * R;
  // 反过来：给定电势求电流。对 x = ln i 用 Newton；从 R = 0 的解出发，函数单调又下凸，一路降到根
  function tafelI(E, A, i0, R) {
    const a = A / Math.LN10; let x = E / a + Math.log(i0);
    if (!(R > 0)) return Math.exp(x);
    for (let k = 0; k < 200; k++) { const e = Math.exp(x), d = (a * (x - Math.log(i0)) + R * e - E) / (a + R * e); x -= d; if (Math.abs(d) < 1e-13) break; }
    return Math.exp(x);
  }
  // 用电阻 Rused 去校正真实电阻是 Rtrue 的数据：剩下 i·(Rtrue − Rused)。某个电流处的表观斜率 = A + ln10·i·(Rtrue − Rused)
  const slopeAt = (i, A, dR) => A + Math.LN10 * i * dR;
  // 在 [i1, i2] 上对 log i 均匀取点、最小二乘拟合的斜率（和实验里拟合 Tafel 斜率一样）
  function fitTafel(E, i1, i2, n = 200) {
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let k = 0; k < n; k++) { const x = Math.log10(i1) + ((k + 0.5) / n) * Math.log10(i2 / i1), y = E(10 ** x); sx += x; sy += y; sxx += x * x; sxy += x * y; }
    return (n * sxy - sx * sy) / (n * sxx - sx * sx);
  }

  // ── 14. 连续还原 A → B → C，电流一会儿开一会儿关（同一条：交流电解）──────────────────────
  // 两步都被同一个波形 s(t) 开关：dA/dt = −k₁sA，dB/dt = k₁sA − k₂sB。换成 τ = ∫s dt，波形就从方程里消失：
  // B 对 A 的曲线和波形无关，B 的最高产率 = r^{r/(1 − r)}，r = k₂/k₁；波形只改变要等多久。
  const seqA = (tau) => Math.exp(-tau);
  const seqB = (tau, r) => (Math.abs(r - 1) < 1e-9 ? tau * Math.exp(-tau) : (Math.exp(-tau) - Math.exp(-r * tau)) / (r - 1));
  const seqBest = (r) => (Math.abs(r - 1) < 1e-9 ? Math.exp(-1) : r ** (r / (1 - r)));
  const seqTauBest = (r) => (Math.abs(r - 1) < 1e-9 ? 1 : Math.log(r) / (r - 1));
  // 方波（频率 f，占空比 duty）积到时刻 t 的有效时间 τ；duty = 1 就是直流
  const dutyTau = (t, f, duty) => { if (duty >= 1) return t; const P = 1 / f, k = Math.floor(t / P); return k * P * duty + Math.min(t - k * P, P * duty); };

  // ── 15. FeMoco 的七个铁：自旋朝上还是朝下（FeMoco 一条）──────────────────────────────────
  // 七个铁各有一个大自旋，看成 ±1；四个朝一边、三个朝另一边（总 S_z = 3/2）。12 对铁隔着一个硫相邻：
  // Fe1–2–3–4 两两相邻，Fe5–6–7 两两相邻，两半之间是 2–6、3–7、4–5。
  const FE_PAIRS = [[1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4], [5, 6], [5, 7], [6, 7], [2, 6], [3, 7], [4, 5]];
  // 绕 Fe1–Mo 轴转 120° 和一个镜面，生成 C3v 的六个操作
  const FE_ROT = { 1: 1, 2: 3, 3: 4, 4: 2, 6: 7, 7: 5, 5: 6 }, FE_MIR = { 1: 1, 2: 2, 3: 4, 4: 3, 6: 6, 7: 5, 5: 7 };
  const feKey = (t) => [...t].sort((a, b) => a - b).join('');
  const feAnti = (down) => FE_PAIRS.filter(([a, b]) => down.includes(a) !== down.includes(b)).length;
  // 家族的名字 BS1–BS10 沿用 Noodleman 等人的叫法（论文补充材料表 1），这里按每家编号最小的成员对应
  const FE_NAME = { 567: 'BS1', 234: 'BS2', 123: 'BS3', 257: 'BS4', 256: 'BS5', 156: 'BS6', 235: 'BS7', 236: 'BS8', 126: 'BS9', 125: 'BS10' };
  // 全部 35 种排法（朝下的三个铁），按 C3v 归成十个家族
  function feIsomers() {
    const all = [];
    for (let a = 1; a <= 5; a++) for (let b = a + 1; b <= 6; b++) for (let c = b + 1; c <= 7; c++) all.push([a, b, c]);
    const fam = new Map(), fams = [];
    for (const t of all) {
      if (fam.has(feKey(t))) continue;
      const orbit = new Set(); let cur = t;
      for (let k = 0; k < 3; k++) { cur = cur.map((q) => FE_ROT[q]); orbit.add(feKey(cur)); orbit.add(feKey(cur.map((q) => FE_MIR[q]))); }
      const members = [...orbit].sort(), f = { id: members[0], members, anti: feAnti(t), name: FE_NAME[members[0]] };
      fams.push(f); for (const m of members) fam.set(m, f);
    }
    return { all: all.map((t) => ({ key: feKey(t), down: t, anti: feAnti(t), fam: fam.get(feKey(t)) })), fams: fams.sort((p, q) => q.anti - p.anti || p.id.localeCompare(q.id)) };
  }
  const feEnergy = (down, J) => FE_PAIRS.reduce((s, [a, b], k) => s + J[k] * (down.includes(a) === down.includes(b) ? 1 : -1), 0);
  // 让 12 个耦合各自偏离 1（标准差 spread），抽 n 次，数每一家赢了几次
  function feWinners(spread, n = 400, seed = 5) {
    const r = rng(seed), iso = feIsomers(), win = new Map(iso.fams.map((f) => [f.id, 0]));
    for (let k = 0; k < n; k++) {
      const J = FE_PAIRS.map(() => 1 + spread * gauss(r));
      let best = null, lo = Infinity;
      for (const s of iso.all) { const e = feEnergy(s.down, J); if (e < lo - 1e-12) { lo = e; best = s; } }
      win.set(best.fam.id, win.get(best.fam.id) + 1);
    }
    return iso.fams.map((f) => ({ ...f, share: win.get(f.id) / n }));
  }
  // 二项式系数（取 log₁₀），给行列式计数用
  const log10Comb = (n, k) => { let s = 0; for (let i = 1; i <= k; i++) s += Math.log10((n - k + i) / i); return s; };
  const log10Dets = (norb, na, nb) => log10Comb(norb, na) + log10Comb(norb, nb);

  // ── 16. 已发表的量子资源估算（同一条；数据，不是模型）──────────────────────────────────
  // m：FeMoco 的 54 轨道模型（Reiher 2017）或 76 轨道模型（Li 2019）；lq 逻辑量子比特，tof Toffoli 门数（PRX 15, 041016 表 1，含它引用的前人估算）；
  // pq 物理量子比特、h 运行小时（各篇摘要或表）；pre 标预印本。Toffoli 门数 × 每个门的时间 = 运行时间
  const QRES = [
    { id: 'trotter', y: 2017, m: '54', lq: 111, tof: 5.0e13 },
    { id: 'sf', y: 2019, m: '54', lq: 3320, tof: 9.5e10 }, { id: 'sf', y: 2019, m: '76', lq: 3628, tof: 1.2e11 },
    { id: 'df', y: 2020, m: '54', lq: 3600, tof: 2.3e10 }, { id: 'df', y: 2020, m: '76', lq: 6404, tof: 5.3e10 },
    { id: 'thc', y: 2020.5, m: '54', lq: 2142, tof: 5.3e9, pq: 4e6 }, { id: 'thc', y: 2020.5, m: '76', lq: 2196, tof: 3.2e10 },
    { id: 'sdf', y: 2024, m: '54', lq: 1994, tof: 2.6e9 }, { id: 'sthc', y: 2025, m: '76', lq: 1512, tof: 4.3e9 },
    { id: 'sa', y: 2025.5, m: '54', lq: 1137, tof: 3.41e8, pq: 3.2e6, h: 2.7 }, { id: 'sa', y: 2025.5, m: '76', lq: 1459, tof: 9.99e8, pq: 4.5e6, h: 8.6 },
    { id: 'dense', y: 2026.4, m: '54', pq: 8.9e4, pre: true },
    { id: 'cat', y: 2026.8, m: '54', tof: 2.0e9, pq: 6808, h: 23.6, pre: true }, { id: 'cat', y: 2026.8, m: '76', tof: 6.92e9, pq: 7462, h: 3.32 * 24, pre: true },
  ];
  const gateHours = (tof, us) => (tof * us) / 3.6e9;

  // ── 17. 水的偶极：互相帮忙还是互相抵消（十个势考水一条）──────────────────────────────────
  // 论文式 2 的指标：ε_proxy = 1 + ⟨|M|²⟩/(3ε₀Vk_BT)，M 是整盒分子偶极之和。写成 R = ⟨|M|²⟩/Σ⟨|μ_i|²⟩（论文式 1，互不相干时 R = 1），就是
  // ε_proxy = 1 + nμ²R/(3ε₀k_BT)，n = ρN_A/M(H₂O)。μ 由论文统一加的电荷（氢 +0.4238e）和液体里的分子形状（夹角 105.5°，O–H 0.974 Å）算出，约 2.40 D。
  const DEBYE = 3.33564e-30, QE = 1.602176634e-19, EPS0 = 8.8541878128e-12, KB = 1.380649e-23, NAV = 6.02214076e23, M_H2O = 18.01528e-3;
  const waterMu = (r = 0.974, deg = 105.5, q = 0.4238) => (2 * q * QE * r * 1e-10 * Math.cos((deg * Math.PI) / 360)) / DEBYE; // D
  const dipoleEps = (R, rho = 0.997, T = 298.15, mu = waterMu()) => 1 + (((rho * 1e3 * NAV) / M_H2O) * (mu * DEBYE) ** 2 * R) / (3 * EPS0 * KB * T);
  // 玩具：一条链上的偶极，只有相邻两个互相影响（经典 Heisenberg 链，Fisher 1964）。相邻夹角余弦的平均 u = coth K − 1/K，隔 m 个是 u^m，
  // 所以 N 个的 R = (1 + u)/(1 − u) − 2u(1 − u^N)/(N(1 − u)²)；N 很大时只剩第一项。
  const chainR = (u, N = Infinity) => (1 + u) / (1 - u) - (N === Infinity ? 0 : (2 * u * (1 - u ** N)) / (N * (1 - u) ** 2));
  const chainU = (R) => (R - 1) / (R + 1);
  const langevin = (K) => (Math.abs(K) < 1e-3 ? K / 3 : 1 / Math.tanh(K) - 1 / K);
  function chainK(u) { let lo = 0, hi = 1; const a = Math.abs(u); while (langevin(hi) < a) hi *= 2; for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (langevin(m) < a) lo = m; else hi = m; } return Math.sign(u) * (lo + hi) / 2; }
  // 精确抽样：第一个方向均匀，以后每个和前一个的夹角余弦 c 按 e^{Kc} 抽，绕着前一个转的角度均匀。返回 N 个单位矢量
  function dipoleChain(u, N, seed = 1) {
    const r = rng(seed), K = Math.abs(chainK(u)), sg = u < 0 ? -1 : 1, out = [];
    let v = [0, 0, 1];
    for (let i = 0; i < N; i++) {
      const x = r(), c = i === 0 || K < 1e-6 ? 2 * x - 1 : sg * (1 + Math.log(x + (1 - x) * Math.exp(-2 * K)) / K), s = Math.sqrt(Math.max(0, 1 - c * c)), p = 2 * Math.PI * r();
      // e1、e2 和 v 两两垂直
      const a = Math.abs(v[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], d = a[0] * v[0] + a[1] * v[1] + a[2] * v[2], q = [a[0] - d * v[0], a[1] - d * v[1], a[2] - d * v[2]], n = Math.hypot(...q), e1 = q.map((t) => t / n);
      const e2 = [v[1] * e1[2] - v[2] * e1[1], v[2] * e1[0] - v[0] * e1[2], v[0] * e1[1] - v[1] * e1[0]];
      v = [0, 1, 2].map((k) => c * v[k] + s * (Math.cos(p) * e1[k] + Math.sin(p) * e2[k]));
      out.push(v);
    }
    return out;
  }

  // ── 18. 十个机器学习势考水的成绩（同一条；数据，不是模型）─────────────────────────────────
  // arXiv:2612.31292：rho（g/cm³，25 °C，恒压）在表 S8；q（四面体有序度）、D（Å²/ps，已做有限尺寸校正）、t2（转向时间，ps）、eps（ε_proxy）在表 S9；
  // mb（2、3、4、5、6 体的平均误差，kcal/mol 每个水团，20 个水团）、tot（总的平均误差）、mae、sum（各项绝对误差之和）在表 2；
  // R（偶极抵消的比值）在第 2.5 节，sr、sT 是算 R 那几条轨迹的密度和温度（表 S7）。ref：训练用的泛函；lr：有没有显式的长程静电（表 S3）。
  const WATER = [
    { id: 'mhspice', name: 'MACE-MH-1 (SPICE)', ref: 'd3', rho: 1.004, q: 0.654, D: 0.240, t2: 1.868, eps: 27.05, mb: [-0.26, 0.22, -0.06, 0.01, 0], tot: -0.09, mae: 0.35, sum: 1.01 },
    { id: 'mhomol', name: 'MACE-MH-1 (OMol)', ref: 'v', rho: 1.040, q: 0.660, D: 0.201, t2: 2.087, eps: 31.15, mb: [-0.77, 0.03, -0.09, 0.01, 0], tot: -0.82, mae: 0.82, sum: 1.28 },
    { id: 'splice', name: 'SPLICE-L', ref: 'd3', rho: 1.000, q: 0.637, D: 0.277, t2: 1.636, eps: 5.53, R: 0.23, sr: 1.0003, sT: 297.58, mb: [0, -0.51, 0.02, 0.02, 0], tot: -0.46, mae: 0.46, sum: 0.84 },
    { id: 'off24', name: 'MACE-OFF24-M', ref: 'd3', rho: 1.076, q: 0.619, D: 0.211, t2: 1.698, eps: 5.51, R: 0.22, sr: 1.0873, sT: 298.73, mb: [0.34, -0.34, 0.20, -0.01, 0], tot: 0.18, mae: 0.27, sum: 1.01 },
    { id: 'uma', name: 'UMA-S 1.2.1', ref: 'v', rho: 1.091, q: 0.617, D: 0.267, t2: 1.435, eps: 9.92, R: 0.42, sr: 1.0867, sT: 298.73, mb: [-0.20, -0.33, -0.05, 0.03, 0], tot: -0.55, mae: 0.55, sum: 0.65 },
    { id: 'esen', name: 'eSEN-OMol', ref: 'v', rho: 1.141, q: 0.595, D: 0.249, t2: 1.268, eps: 13.00, R: 0.54, sr: 1.1414, sT: 300.34, mb: [-0.22, -0.36, 0.02, -0.02, 0.01], tot: -0.57, mae: 0.57, sum: 0.69 },
    { id: 'polar', name: 'MACE-POLAR-1-M', ref: 'v', lr: true, rho: 1.098, q: 0.617, D: 0.229, t2: 1.536, eps: 39.42, mb: [-0.17, -0.49, 0.16, -0.06, 0], tot: -0.56, mae: 0.56, sum: 0.95 },
    { id: 'orb', name: 'OrbMol-v2', ref: 'v', lr: true, rho: 1.090, q: 0.619, D: 0.242, t2: 1.484, eps: 59.09, mb: [0.10, -1.03, 0.61, -0.22, 0.03], tot: -0.52, mae: 0.52, sum: 2.09 },
    { id: 'dpa4', name: 'DPA4 Air', ref: 'v', rho: 1.063, q: 0.638, D: 0.249, t2: 1.739, eps: 10.34, R: 0.45, sr: 1.0630, sT: 299.18, mb: [0.55, -1.63, 0.85, -0.19, 0], tot: -0.42, mae: 0.42, sum: 3.22 },
    { id: 'revpbe', name: 'revPBE-D3OPT', ref: 'r', rho: 1.009, q: 0.654, D: 0.253, t2: 1.856, eps: 53.97, mb: [-47.73, 14.95, -0.86, -0.07, 0], tot: -33.71, mae: 33.71, sum: 63.64 },
  ];
  // 参照：密度和扩散是实验（IAPWS-95 的 0.99705 g/cm³；Holz 等人的公式 1.635·(T/215.05 − 1)^2.063），其余只有 MB-pol 可比；MB-pol 自己的数和两个参考泛函的误差也在同几张表里
  const WATER_REF = { rho: 0.99705, D: 1.635 * (298.15 / 215.05 - 1) ** 2.063, q: 0.655, t2: 1.878, eps: 47.59, mbpol: { rho: 1.006, R: 2.77, eps: 47.59, sr: 0.9972, sT: 296.88, mae: 0.29, sum: 0.30 }, teacher: { v: [0.01, -0.42, -0.04, 0.02, 0, -0.45], r: [2.95, -0.20, -0.44, 0.04, 0, 2.35] } };
  // 某一门考试的名次：离参照最近的在前；水团能量按平均绝对误差
  const waterRank = (k) => [...WATER].sort((a, b) => (k === 'mae' ? a.mae - b.mae : Math.abs(a[k] - WATER_REF[k]) - Math.abs(b[k] - WATER_REF[k])));

  // ── 19. CADS36：三十二个泛函算三十六个吸附能（选泛函一条；数据，不是模型）──────────────────────────
  // 来源：Kler-Young 等人，arXiv:2612.37047v1（CC BY 4.0）。各泛函的吸附能（meV）逐格抄自图 3–6，参考值和表面分类见表 1，参考值的误差棒见补充材料表 S1、S2
  // （没有给误差棒的八个写 null）。抄录这样核对：每一格的“能量 − 参考值”等于图里括号中的偏差；由这张表重算的分类 MAE、总 MAE、标准差、MAPE、WTMAD
  // 和补充材料图 S2、S6 的数全部一致（tools/news-test.mjs 里有这项测试）。负数是放热，越负吸得越牢。
  // CADS_SYS：[表面, 吸附物, 类别（0 层状、1 多孔、2 离子、3 金属）, 参考值, 误差棒]
  const CADS_SYS = [
    ['graphene', 'H₂O', 0, -99, 6], ['graphene', 'CO₂', 0, -152, 15], ['graphene', 'H', 0, -691, 19], ['hbn', 'H₂O', 0, -95, 5], ['mos2', 'H₂O', 0, -168, null], ['wse2', 'H₂O', 0, -107, null],
    ['graphna', 'H₂', 0, -162, 6], ['kaosi', 'H₂O', 0, -184, 23], ['kaosi', 'CH₃OH', 0, -250, 18], ['kaoal', 'H₂O', 0, -648, 18], ['kaoal', 'CH₃OH', 0, -694, 18], ['cntin', 'H₂', 1, -115, 11],
    ['cntin', 'H₂O', 1, -244, 17], ['cntout', 'H₂', 1, -26, 10], ['cntout', 'H₂O', 1, -80, 19], ['chab', 'H₂O', 1, -851, null], ['chab', 'C₂H₄', 1, -540, null], ['chab', 'C₃H₈', 1, -506, null],
    ['rutile', 'CH₄', 2, -269, 2], ['rutile', 'CO₂', 2, -493, 7], ['rutile', 'H₂O', 2, -1310, 33], ['rutile', 'CH₃OH', 2, -1634, 37], ['anatase', 'H₂O', 2, -1208, 16], ['anatase', 'NH₃', 2, -1377, 18],
    ['mgo', 'CO', 2, -207, 4], ['mgo', 'CH₄', 2, -122, 2], ['mgo', 'C₂H₆', 2, -175, 4], ['mgo', 'H₂O', 2, -703, 4], ['mgo', 'N₂O', 2, -256, 3], ['mgo', 'C₆H₆', 2, -446, 9],
    ['mgo', 'NH₃', 2, -657, 9], ['nacl', 'H₂O', 2, -487, null], ['pt', 'CH₄', 3, -140, null], ['au', 'C₆H₆', 3, -640, null], ['cu', 'CO', 3, -570, 50], ['cu', 'H', 3, -2590, 50],
  ];
  // CADS：[名字, 哪一级（0 GGA 不加色散、1 GGA 加色散、2 meta-GGA、3 杂化）, 36 个吸附能，次序同 CADS_SYS]；最后三个在金属上有几格没有收敛（null），论文没有给它们排名
  const CADS = [
    ['PBE', 0, [-11, 15, -814, -38, -50, -23, -103, -93, -102, -587, -593, -19, -75, -6, -20, -733, -247, -84, -65, -212, -1055, -1217, -954, -1156, -165, -20, -17, -561, -62, 24, -500, -341, 12, -49, -710, -2450]],
    ['RPBE', 0, [39, 80, -750, 22, -4, 60, -47, 13, 9, -345, -339, 0, -18, 15, 25, -551, -39, 94, 84, -35, -766, -853, -672, -880, -30, 74, 117, -349, 69, 308, -323, -199, 110, 73, -420, -2305]],
    ['PBE-MBDNL', 1, [-103, -123, -870, -131, -119, -115, -186, -216, -278, -724, -775, -106, -265, -45, -98, -893, -566, -536, -271, -398, -1240, -1537, -1136, -1368, -256, -125, -174, -684, -189, -326, -618, -451, -166, -378, -950, -2554]],
    ['PBE-XDM', 1, [-105, -139, -849, -128, -144, -122, -168, -223, -298, -712, -766, -133, -307, -43, -92, -897, -607, -622, -316, -469, -1258, -1581, -1138, -1382, -339, -179, -265, -682, -282, -651, -701, -440, -192, -542, -879, -2470]],
    ['PBE-D4', 1, [-109, -159, -839, -139, -148, -144, -172, -238, -326, -721, -785, -123, -294, -58, -102, -923, -648, -627, -284, -443, -1256, -1565, -1142, -1391, -281, -156, -226, -697, -228, -500, -664, -435, -212, -547, -991, -2528]],
    ['PBE-D3(BJ)', 1, [-116, -148, -851, -135, -148, -153, -174, -244, -307, -737, -791, -125, -286, -51, -108, -913, -628, -606, -305, -447, -1263, -1575, -1157, -1396, -322, -197, -284, -740, -284, -613, -700, -462, -218, -525, -972, -2542]],
    ['PBE-D3(0)', 1, [-128, -150, -853, -142, -152, -148, -170, -248, -308, -737, -793, -143, -319, -57, -117, -914, -615, -615, -327, -415, -1263, -1576, -1162, -1417, -304, -226, -323, -753, -278, -623, -733, -449, -249, -554, -918, -2558]],
    ['PBE-rVV10', 1, [-129, -186, -882, -155, -172, -168, -178, -250, -338, -796, -862, -158, -369, -55, -117, -968, -672, -701, -339, -536, -1367, -1703, -1250, -1474, -345, -196, -283, -775, -318, -599, -728, -481, -249, -604, -1009, -2535]],
    ['PBE-TS', 1, [-151, -191, -861, -163, -173, -157, -196, -277, -362, -744, -815, -156, -401, -58, -132, -946, -707, -783, -381, -509, -1287, -1655, -1167, -1414, -417, -294, -454, -797, -388, -996, -806, -559, -260, -602, -954, -2541]],
    ['B86bPBE-XDM', 1, [-111, -136, -838, -118, -170, -155, -155, -221, -296, -712, -772, -115, -282, -47, -104, -892, -605, -597, -297, -440, -1235, -1562, -1139, -1371, -301, -174, -260, -673, -241, -627, -676, -419, -262, -621, -895, -2462]],
    ['RPBE-D3(0)', 1, [-126, -144, -843, -141, -145, -140, -153, -265, -326, -673, -719, -129, -302, -49, -111, -856, -607, -603, -316, -364, -1155, -1462, -1092, -1345, -236, -217, -308, -686, -256, -606, -669, -413, -241, -500, -795, -2456]],
    ['revPBE-D3(0)', 1, [-131, -152, -846, -136, -144, -149, -160, -266, -334, -675, -728, -113, -295, -43, -112, -856, -641, -610, -356, -401, -1209, -1553, -1133, -1413, -269, -240, -354, -725, -278, -738, -721, -400, -288, -589, -853, -2505]],
    ['BEEF-vdW', 1, [-107, -166, -898, -120, -144, -91, -134, -157, -241, -501, -547, -204, -407, -60, -95, -811, -526, -631, -195, -380, -1061, -1327, -948, -1189, -205, -107, -147, -553, -204, -286, -571, -358, -148, -437, -480, -2355]],
    ['PBEsol-D3(0)', 1, [-119, -135, -979, -151, -136, -164, -177, -258, -313, -886, -947, -121, -276, -50, -110, -982, -637, -566, -362, -476, -1446, -1781, -1324, -1571, -365, -242, -343, -875, -304, -667, -800, -510, -253, -510, -1204, -2785]],
    ['optB86b-vdW', 1, [-145, -225, -1044, -171, -176, -157, -170, -237, -354, -752, -837, -220, -454, -60, -119, -965, -732, -840, -356, -564, -1372, -1738, -1242, -1481, -331, -201, -295, -753, -327, -642, -728, -460, -254, -624, -912, -2668]],
    ['optMS-rVV10', 2, [-76, -89, -978, -101, -92, -81, -164, -161, -189, -714, -742, -78, -204, -40, -78, -911, -493, -378, -219, -478, -1413, -1672, -1274, -1475, -267, -113, -149, -737, -216, -285, -665, -446, -96, -304, -749, -2593]],
    ['LAK', 2, [-121, -145, -917, -147, -145, -128, -155, -227, -247, -772, -790, -79, -277, -38, -116, -979, -586, -474, -284, -561, -1489, -1772, -1366, -1544, -283, -145, -188, -795, -285, -379, -738, -521, -135, -333, -660, -2594]],
    ['r²SCAN-D4', 2, [-120, -173, -879, -143, -136, -121, -152, -215, -283, -715, -768, -109, -314, -39, -109, -933, -617, -597, -303, -526, -1424, -1737, -1298, -1516, -303, -177, -247, -794, -302, -541, -736, -456, -201, -514, -984, -2655]],
    ['r²SCAN', 2, [-65, -74, -868, -91, -80, -60, -117, -146, -168, -651, -666, -44, -181, -13, -65, -842, -408, -280, -196, -413, -1336, -1577, -1219, -1413, -242, -103, -130, -730, -212, -262, -657, -415, -80, -211, -857, -2623]],
    ['r²SCAN-D3(BJ)', 2, [-121, -165, -882, -141, -138, -128, -151, -220, -281, -721, -771, -106, -295, -38, -112, -933, -617, -596, -317, -533, -1428, -1746, -1307, -1523, -325, -200, -280, -812, -329, -605, -755, -471, -206, -514, -978, -2658]],
    ['B97M-D3(BJ)', 2, [-129, -163, -789, -142, -103, -147, -193, -239, -290, -674, -718, -109, -275, -47, -120, -898, -639, -613, -400, -608, -1518, -1878, -1416, -1661, -398, -242, -341, -848, -387, -765, -836, -531, -236, -480, -844, -2633]],
    ['MN15-L', 2, [-141, -180, -704, -109, -185, -149, -213, -276, -362, -597, -588, -170, -375, -71, -133, -826, -611, -731, -390, -591, -1389, -1718, -1361, -1520, -394, -254, -327, -740, -475, -801, -784, -474, -315, -573, -722, -2563]],
    ['HSE06-D3(0)', 3, [-111, -132, -824, -124, -102, -101, -161, -194, -238, -688, -737, -127, -285, -54, -104, -906, -572, -541, -305, -456, -1405, -1706, -1261, -1531, -258, -193, -274, -759, -259, -525, -723, -424, -192, -447, -658, -2471]],
    ['HSE06-MBDNL', 3, [-99, -125, -846, -126, -87, -96, -184, -185, -238, -705, -756, -107, -260, -45, -93, -907, -574, -526, -308, -481, -1436, -1762, -1292, -1552, -250, -147, -202, -745, -226, -399, -679, -451, -162, -379, -760, -2502]],
    ['HSE06-D4', 3, [-103, -159, -815, -132, -116, -124, -167, -203, -279, -699, -762, -122, -292, -54, -95, -932, -650, -618, -306, -519, -1445, -1767, -1286, -1561, -264, -165, -235, -747, -252, -534, -702, -432, -218, -558, -783, -2461]],
    ['B86bPBE-25-XDM', 3, [-104, -141, -851, -116, -119, -116, -156, -194, -261, -683, -739, -120, -289, -42, -94, -903, -619, -599, -345, -534, -1431, -1789, -1292, -1561, -304, -190, -281, -735, -292, -710, -734, -425, -239, -591, -724, -2437]],
    ['HSE06-D3(BJ)', 3, [-108, -159, -819, -129, -129, -149, -166, -212, -277, -708, -770, -130, -289, -49, -100, -928, -665, -656, -355, -561, -1464, -1811, -1310, -1584, -329, -227, -328, -797, -336, -750, -754, -465, -263, -661, -807, -2473]],
    ['PBE0-D3(0)', 3, [-122, -151, -863, -138, -116, -134, -166, -227, -280, -724, -780, -140, -310, -54, -111, -929, -637, -611, -370, -504, -1465, -1811, -1330, -1620, -290, -244, -345, -821, -311, -686, -786, -455, -272, -570, -771, -2541]],
    ['B3LYP-D3(0)', 3, [-130, -166, -861, -141, -146, -149, -155, -250, -303, -726, -779, -122, -320, -45, -113, -930, -667, -649, -400, -532, -1433, -1812, -1308, -1593, -271, -261, -384, -809, -330, -765, -801, -451, -319, -651, -557, -2505]],
    ['ωB97M-D3(BJ)', 3, [-116, -156, -978, -131, -104, -111, -171, -216, -282, -672, -717, -123, -285, -49, -103, -882, -617, -589, -339, -537, -1444, -1779, -1317, -1566, -248, -206, -292, -752, -322, -636, -733, -435, -222, null, null, -2821]],
    ['ωB97X-D3(BJ)', 3, [-115, -162, -1102, -131, -78, -124, -187, -221, -285, -661, -705, -125, -294, -50, -102, -894, -637, -613, -389, -600, -1513, -1891, -1387, -1668, -316, -235, -328, -809, -378, -772, -781, -495, -257, null, null, -2900]],
    ['B86bPBE-50-XDM', 3, [-96, -143, -1169, -114, -76, -90, -157, -173, -233, -668, -724, -122, -289, -38, -86, -920, -635, -603, -394, -633, -1634, -2022, -1451, -1751, -329, -210, -306, -801, -348, -771, -791, -436, null, -569, -561, -2496]],
  ].map(([id, rung, e]) => ({ id, rung, e, d: e.map((v, i) => (v == null ? null : v - CADS_SYS[i][3])) }));
  const CADS_N = [0, 1, 2, 3].map((k) => CADS_SYS.filter((s) => s[2] === k).length); // 11、7、14、4
  const cadsRefMean = (k) => { const r = CADS_SYS.filter((s) => k == null || s[2] === k).map((s) => Math.abs(s[3])); return r.reduce((a, b) => a + b, 0) / r.length; };
  // 论文式 2 的权重：每一类的权 ∝ N_k ÷ 这一类参考值的平均大小，归一到 1（结合弱的一类，同样的 meV 算得更重）
  const CADS_W = (() => { const w = CADS_N.map((n, k) => n / cadsRefMean(k)), t = w.reduce((a, b) => a + b, 0); return w.map((v) => v / t); })();
  // 每个体系在总分里占多少：'mae' 每个一样；'w' 论文的加权；'mape' 误差先除以参考值，结果是百分数。k 不为 null 时只看这一类（这时 'w' 和 'mae' 相同）
  const cadsUnit = (kind, k = null) => CADS_SYS.map((s) => (k != null && s[2] !== k ? 0 : (kind === 'mape' ? 100 / Math.abs(s[3]) : 1) * (k != null ? 1 / CADS_N[k] : kind === 'w' ? CADS_W[s[2]] / CADS_N[s[2]] : 1 / 36)));
  const cadsScore = (f, kind, k = null) => { const u = cadsUnit(kind, k); let t = 0; for (let i = 0; i < 36; i++) { if (!u[i]) continue; if (f.d[i] == null) return null; t += u[i] * Math.abs(f.d[i]); } return t; };
  const cadsRank = (kind, k = null) => CADS.map((f) => ({ id: f.id, rung: f.rung, v: cadsScore(f, kind, k) })).filter((x) => x.v != null).sort((a, b) => a.v - b.v);
  // 重抽（bootstrap，Efron 1979）：每一类里有放回地抽出同样多个体系，权重不变，重算 29 个能排名的泛函的总分。同一次重抽里所有泛函用同一批体系，所以可以两两相减。
  // 种子 14：这 4,000 次抽出来的几个主要比例，四舍五入后和一百万次的结果相同。
  // noise：再把参考值按它自己的误差棒随机挪一挪（正态；八个没有误差棒的取 25 meV，是我们定的）。返回 { ids, v }，v[j][b] 是第 j 个泛函在第 b 次重抽里的总分
  function cadsBoot(kind, { noise = false, n = 4000, seed = 14 } = {}) {
    const r = rng(seed), u = cadsUnit(kind), fs = CADS.filter((f) => !f.d.includes(null)), v = fs.map(() => new Float64Array(n)), start = CADS_N.map((_, k) => CADS_SYS.findIndex((s) => s[2] === k)), cnt = new Uint8Array(36), eps = new Float64Array(36);
    for (let b = 0; b < n; b++) {
      cnt.fill(0);
      for (let k = 0; k < 4; k++) for (let i = 0; i < CADS_N[k]; i++) cnt[start[k] + Math.floor(r() * CADS_N[k])]++;
      if (noise) for (let i = 0; i < 36; i++) eps[i] = gauss(r) * (CADS_SYS[i][4] ?? 25);
      for (let j = 0; j < fs.length; j++) { let t = 0; const d = fs[j].d; for (let i = 0; i < 36; i++) if (cnt[i]) { const x = d[i] - eps[i]; t += cnt[i] * u[i] * (x < 0 ? -x : x); } v[j][b] = t; }
    }
    return { ids: fs.map((f) => f.id), v, n };
  }
  const quantile = (sorted, q) => { const x = (sorted.length - 1) * q, i = Math.floor(x); return sorted[i] + (x - i) * ((sorted[i + 1] ?? sorted[i]) - sorted[i]); };
  // 两个泛函的差（a − b，负的是 a 更准）：a 领先的比例、平均、95% 范围
  function cadsPair(B, a, b) {
    const x = B.v[B.ids.indexOf(a)], y = B.v[B.ids.indexOf(b)], d = Float64Array.from(x, (t, i) => t - y[i]), s = Float64Array.from(d).sort();
    return { d, ahead: d.reduce((t, z) => t + (z < 0 ? 1 : 0), 0) / B.n, mean: d.reduce((t, z) => t + z, 0) / B.n, lo: quantile(s, 0.025), hi: quantile(s, 0.975) };
  }
  // 每个泛函的名次在重抽里落在哪里：95% 范围、进前五的比例；same5：五个最好的正好还是 top 这五个的比例
  function cadsRanks(B, top) {
    const m = B.ids.length, rk = B.ids.map(() => new Float64Array(B.n)), o = B.ids.map((_, j) => j); let same5 = 0;
    for (let b = 0; b < B.n; b++) { o.sort((p, q) => B.v[p][b] - B.v[q][b]); for (let i = 0; i < m; i++) rk[o[i]][b] = i + 1; if (top.every((id) => rk[B.ids.indexOf(id)][b] <= 5)) same5++; }
    return { same5: same5 / B.n, rows: Object.fromEntries(B.ids.map((id, j) => { const s = Float64Array.from(rk[j]).sort(); return [id, { lo: quantile(s, 0.025), hi: quantile(s, 0.975), five: rk[j].reduce((t, z) => t + (z <= 5 ? 1 : 0), 0) / B.n }]; })) };
  }
  // ── 一个空穴、N 个离得很远的相同分子：两种机器学习势各错多少（charge-spin-size-errors）──────────────
  // 出处：Geng、Cao，arXiv:2612.07113v2。能量单位 eV，q 是分子上的正电荷（0 到 1）。
  // 1. 全局标签（论文式 2）：该中性的 N − 1 个分子也按阳离子算，各多付一份电离能 I，误差 (N − 1)·I
  const holeEmbed = (N, I) => (N - 1) * I;
  // 2. 单个分子的能量离直线多远，D(q) = E(q) − E(0) − qI。论文给了两样中位数：按 −c·q(1 − q) 拟合的 c，和起点的坡度 D′(0) = −s。
  //    中间的形状是我们取的三次式 D = −c·q(1 − q)·[1 + (k − 1)(1 − 2q)]，k = s/c：半个电子处正好 −c/4，起点坡度正好 −kc；1 ≤ k ≤ 2 时处处不大于零
  const holeDev = (q, c, k) => -c * q * (1 - q) * (1 + (k - 1) * (1 - 2 * q));
  // 3. 电荷归一化（论文式 3，略去库仑项）：每个分子分到 1/N，误差 N·D(1/N)；N 很大时停在 D′(0) = −kc
  const holeNorm = (N, c, k) => N * holeDev(1 / N, c, k);
  // 4. 略去的库仑项有多大：每份 1/N 的点电荷，间距 d（Å），N ≤ 8 排成直线，否则排成 n×n×n 的立方格（论文的摆法）
  const holeCoulomb = (N, d = 50) => {
    const n = Math.round(Math.cbrt(N)), P = Array.from({ length: N }, (_, i) => (N <= 8 ? [i, 0, 0] : [i % n, Math.floor(i / n) % n, Math.floor(i / n / n)])); let s = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < i; j++) s += 1 / Math.hypot(P[i][0] - P[j][0], P[i][1] - P[j][1], P[i][2] - P[j][2]);
    return (14.399645 * s) / (d * N * N);
  };
  // 5. 论文印出的中位数。c、s：补充材料表 4（阳离子一支，82 个分子）；e64：64 个相同分子的误差，补充材料表 1 和表 2（47 组）
  const HOLE_NORM = [{ id: 'polar', name: 'MACE-POLAR-1', c: 2.54, s: 5.0, e64: -4.54 }, { id: 'aim', name: 'AIMNet2-NSE', c: 2.72, s: 4.9, e64: -4.44 }];
  const HOLE_EMBED = [{ name: 'MACE-OMOL-0', e64: 575 }, { name: 'OrbMol', e64: 541 }, { name: 'DPA4-Plus', e64: 539 }, { name: 'UMA', e64: 536 }];
  // 6. N 个相同分子的基本能隙 G_N（24 种受体和并苯的中位数，补充材料说明 8）；IA：电离能和电子亲和能的中位数，只印了 N = 1 和 64；ratio：逐个分子算 G₆₄/G₁ 再取的中位数（%）
  const GAP_N = [1, 2, 4, 8, 16, 32, 64];
  const GAP_COPIES = [
    { id: 'polar', name: 'MACE-POLAR-1', g: [8.55, 6.63, 5.44, 3.40, 1.97, 1.39, 1.11], I: [10.23, 6.11], A: [1.35, 4.79], ratio: 13.4 },
    { id: 'aim', name: 'AIMNet2-NSE', g: [8.37, 5.59, 3.16, 1.80, 1.18, 0.86, 0.69], I: [10.15, 5.70], A: [1.46, 5.02], ratio: 8.9 },
  ];
  // ── 19. 一条能精确解的六轨道小链：换轨道、换次序，纠缠跟着变（FeMoco 变分纪录一条，演示 1）────────────────
  // 哈伯德链：六个原子、六个电子（三个朝上、三个朝下），H = −Σ t_i (a†_iσ a_{i+1,σ} + h.c.) + U Σ n_i↑ n_i↓。
  // 三对原子，对内 t = 1，对与对之间 t = 0.5（我们选的），能量都以对内的 t 为单位。每种自旋 C(6,3) = 20 种排法，一共 400 个行列式。
  const OC = { K: 6, t: [1, 0.5, 1, 0.5, 1], DMAX: 64 };
  const ocPop = (x) => { let c = 0; for (; x; x &= x - 1) c++; return c; };
  const OC_STR = Array.from({ length: 64 }, (_, m) => m).filter((m) => ocPop(m) === 3), OC_N = OC_STR.length;
  const OC_IDX = new Map(OC_STR.map((m, i) => [m, i]));
  const ocDot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  // 实对称矩阵的 Jacobi 对角化；A 是按行排的一维数组，返回本征值 w 和本征矢 V（第 k 列配 w[k]）
  function ocEig(A, n) {
    A = Float64Array.from(A); const V = new Float64Array(n * n); for (let i = 0; i < n; i++) V[i * n + i] = 1;
    for (let sweep = 0; sweep < 60; sweep++) {
      let off = 0, all = 0; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const x = A[i * n + j] ** 2; all += x; if (i !== j) off += x; }
      if (off <= 1e-30 * all) break;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
        const g = A[p * n + q]; if (g * g <= 1e-34 * all) continue;
        const h = (A[q * n + q] - A[p * n + p]) / (2 * g), t = (h < 0 ? -1 : 1) / (Math.abs(h) + Math.sqrt(h * h + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) { const a = A[k * n + p], b = A[k * n + q]; A[k * n + p] = c * a - s * b; A[k * n + q] = s * a + c * b; }
        for (let k = 0; k < n; k++) { const a = A[p * n + k], b = A[q * n + k]; A[p * n + k] = c * a - s * b; A[q * n + k] = s * a + c * b; }
        for (let k = 0; k < n; k++) { const a = V[k * n + p], b = V[k * n + q]; V[k * n + p] = c * a - s * b; V[k * n + q] = s * a + c * b; }
      }
    }
    return { w: Array.from({ length: n }, (_, i) => A[i * n + i]), V };
  }
  // 相邻原子之间的跳跃不改变费米子的次序，所以没有负号：[行, 列, −t]。OC_DBL 是每种排法里有几个原子坐了两个电子
  const OC_HOP = OC_STR.flatMap((m, j) => OC.t.map((t, k) => [k, t]).filter(([k]) => ((m >> k) & 1) !== ((m >> (k + 1)) & 1)).map(([k, t]) => [OC_IDX.get(m ^ (3 << k)), j, -t]));
  const OC_DBL = OC_STR.flatMap((a) => OC_STR.map((b) => ocPop(a & b)));
  function ocH(U, c) {
    const n = OC_N, o = new Float64Array(n * n);
    for (let i = 0; i < n * n; i++) o[i] = U * OC_DBL[i] * c[i];
    for (let h = 0; h < OC_HOP.length; h++) { const x = OC_HOP[h], a = x[0], b = x[1], v = x[2]; for (let k = 0; k < n; k++) { o[a * n + k] += v * c[b * n + k]; o[k * n + a] += v * c[k * n + b]; } }
    return o;
  }
  // 精确基态：在 {当前的态, 残差, 上一步的方向} 里反复取最低的一个，直到 |Hψ − Eψ| < 10⁻¹⁰。c[i·20 + j] 是第 i 种朝上排法配第 j 种朝下排法的系数
  function ocSolve(U) {
    const n = OC_N * OC_N, axpy = (y, s, u) => { for (let i = 0; i < n; i++) y[i] += s * u[i]; }, unit = (v) => { const s = 1 / Math.sqrt(ocDot(v, v)); for (let i = 0; i < n; i++) v[i] *= s; return v; };
    let x = unit(Float64Array.from(OC_DBL, (d) => 1 / (1 + d * U))), hx = ocH(U, x), p = null, e = 0, res = 1, it = 0;
    for (; it < 400; it++) {
      e = ocDot(x, hx); const r = hx.slice(); axpy(r, -e, x); res = Math.sqrt(ocDot(r, r)); if (res < 1e-10) break;
      const B = [x], HB = [hx];
      for (const w of p ? [r, p] : [r]) { unit(w); for (let k = 0; k < 2; k++) for (const u of B) axpy(w, -ocDot(u, w), u); if (ocDot(w, w) < 1e-20) continue; unit(w); B.push(w); HB.push(ocH(U, w)); }
      const m = B.length, g = ocEig(B.flatMap((u) => HB.map((h) => ocDot(u, h))), m); let k = 0; for (let a = 1; a < m; a++) if (g.w[a] < g.w[k]) k = a;
      p = new Float64Array(n); for (let a = 1; a < m; a++) axpy(p, g.V[a * m + k], B[a]);
      const y = p.slice(); axpy(y, g.V[k], x); x = unit(y); hx = ocH(U, x);
    }
    return { U, c: x, e, res, it };
  }
  // 每一对原子的两个轨道一起转 deg 度：0° 是两个原子轨道，45° 是成键和反键。R[原子][轨道]，轨道 0、1 属于第一对，2、3 第二对，4、5 第三对
  function ocOrbitals(deg) {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), R = Array.from({ length: 6 }, () => Array(6).fill(0));
    for (let i = 0; i < 6; i += 2) { R[i][i] = c; R[i + 1][i] = s; R[i][i + 1] = -s; R[i + 1][i + 1] = c; }
    return R;
  }
  // 同一个态用新轨道写：三个同自旋电子的系数按 3 × 3 子行列式变换，朝上、朝下各乘一次。back 为真时变回原子轨道
  const ocMinors = (R) => { const sites = OC_STR.map((m) => [0, 1, 2, 3, 4, 5].filter((k) => (m >> k) & 1)), L = new Float64Array(OC_N * OC_N); sites.forEach((A, i) => sites.forEach((O, j) => { const [a, b, c] = A.map((q) => O.map((o) => R[q][o])); L[i * OC_N + j] = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]); })); return L; };
  function ocTurn(L, c, back) {
    const n = OC_N, t = new Float64Array(n * n), o = new Float64Array(n * n);
    for (let i = 0; i < n; i++) for (let k = 0; k < n; k++) { const v = back ? L[i * n + k] : L[k * n + i]; if (v) for (let j = 0; j < n; j++) t[i * n + j] += v * c[k * n + j]; }
    for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) { const v = back ? L[j * n + k] : L[k * n + j]; if (v) for (let i = 0; i < n; i++) o[i * n + j] += v * t[i * n + k]; }
    return o;
  }
  function ocState(sol, deg) {
    const R = ocOrbitals(deg), L = ocMinors(R), c = ocTurn(L, sol.c), occ = Array(6).fill(0);
    for (let i = 0; i < OC_N; i++) for (let j = 0; j < OC_N; j++) { const p = c[i * OC_N + j] ** 2; for (let k = 0; k < 6; k++) occ[k] += p * (((OC_STR[i] >> k) & 1) + ((OC_STR[j] >> k) & 1)); }
    return { sol, deg, R, L, c, occ, cuts: new Map() };
  }
  // 把六个轨道切成 mask 里的一组和其余的一组，做施密特分解。粒子数守恒，所以按（朝上, 朝下）的个数分块；
  // 轨道不挨着时，先把 mask 里的产生算符挪到前面，负号记在 sg 里。两边的权重一样，取轨道少的那一边来算。
  const ocSmall = (mask) => { const q = ocPop(mask), other = 63 ^ mask; return q < 3 || (q === 3 && mask & 1) ? mask : other; };
  function ocCut(st, mask) {
    mask = ocSmall(mask); if (st.cuts.has(mask)) return st.cuts.get(mask);
    const groups = new Map();
    OC_STR.forEach((m, i) => {
      const a = m & mask, b = m & ~mask, q = ocPop(a); let sg = 1; for (let y = 1; y < 6; y++) if ((a >> y) & 1 && ocPop(b & ((1 << y) - 1)) & 1) sg = -sg;
      if (!groups.has(q)) groups.set(q, { A: new Map(), B: new Map(), list: [] }); const g = groups.get(q);
      if (!g.A.has(a)) g.A.set(a, g.A.size); if (!g.B.has(b)) g.B.set(b, g.B.size); g.list.push([g.A.get(a), g.B.get(b), i, sg]);
    });
    const kept = [];
    for (const u of groups.values()) for (const d of groups.values()) {
      const m = u.A.size * d.A.size, o = u.B.size * d.B.size, ix = new Int32Array(m * o), sg = new Float64Array(m * o), G = new Float64Array(m * m);
      for (const [a, b, i, s] of u.list) for (const [e, f, j, r] of d.list) { const q = (a * d.A.size + e) * o + b * d.B.size + f; ix[q] = i * OC_N + j; sg[q] = s * r; }
      for (let a = 0; a < m; a++) for (let b = a; b < m; b++) { let s = 0; for (let k = 0; k < o; k++) s += sg[a * o + k] * st.c[ix[a * o + k]] * sg[b * o + k] * st.c[ix[b * o + k]]; G[a * m + b] = G[b * m + a] = s; }
      const g = ocEig(G, m), block = { m, o, ix, sg, V: g.V }; g.w.forEach((w, k) => kept.push({ w: Math.max(0, w), block, k }));
    }
    kept.sort((a, b) => b.w - a.w);
    const cut = { kept, S: -kept.reduce((s, x) => s + (x.w > 1e-300 ? x.w * Math.log(x.w) : 0), 0) };
    st.cuts.set(mask, cut); return cut;
  }
  // 按次序 order 排成链，第 b 刀左边是前 b 个轨道
  const ocMask = (order, b) => order.slice(0, b).reduce((m, k) => m | (1 << k), 0);
  const ocEntropies = (st, order) => [1, 2, 3, 4, 5].map((b) => ocCut(st, ocMask(order, b)).S);
  // 键维限制为 D：每一刀只留权重最大的 D 个施密特矢量，先切中间、再往两头，这样后面的投影不会让前面的秩变回去。
  // 得到的是一个真的、键维不超过 D 的矩阵乘积态；返回它的系数（新轨道里的，没有归一）
  function ocTruncate(st, order, D) {
    let v = st.c;
    for (const b of [3, 2, 1, 4, 5]) {
      const { kept } = ocCut(st, ocMask(order, b)); if (kept.length <= D) continue;
      const w = new Float64Array(v.length);
      for (const { block: { m, o, ix, sg, V }, k } of kept.slice(0, D)) for (let r = 0; r < o; r++) {
        let s = 0; for (let a = 0; a < m; a++) s += V[a * m + k] * sg[a * o + r] * v[ix[a * o + r]];
        if (s) for (let a = 0; a < m; a++) w[ix[a * o + r]] += V[a * m + k] * sg[a * o + r] * s;
      }
      v = w;
    }
    return v;
  }
  // 截断以后的能量比精确值高多少（变分原理：不会是负的）；切得太狠、什么都没剩下时是 NaN
  function ocError(st, order, D) {
    const v = ocTurn(st.L, ocTruncate(st, order, D), true), n = ocDot(v, v);
    return n > 1e-9 ? ocDot(v, ocH(st.sol.U, v)) / n - st.sol.e : NaN;
  }
  // D = 1 到 64 各算一次；误差小到 10⁻⁹ t 以下，后面的就都当作零
  const ocCurve = (st, order) => { const c = Array(OC.DMAX).fill(0); for (let D = 1; D <= OC.DMAX; D++) { const x = c[D - 1] = ocError(st, order, D); if (x < 1e-9) { c[D - 1] = Math.max(0, x); break; } } return c; };
  const ocNeed = (curve, eps) => curve.findIndex((x) => x <= eps) + 1;
  // 720 种次序全试一遍，取“最大的那一刀熵”最小的；一样大时取五刀之和最小的。每一刀的熵只和两边各是哪几个轨道有关，所以只要算 31 种切法
  const OC_ORDERS = (() => { const out = [], go = (p, rest) => { if (!rest.length) out.push({ order: p, cuts: [1, 2, 3, 4, 5].map((b) => ocSmall(ocMask(p, b))) }); rest.forEach((k, i) => go([...p, k], rest.filter((_, j) => j !== i))); }; go([], [0, 1, 2, 3, 4, 5]); return out; })();
  function ocSearch(st) {
    const S = Array(64).fill(0); for (let m = 1; m < 63; m++) if (ocSmall(m) === m) S[m] = ocCut(st, m).S;
    let best = null, max = Infinity, sum = Infinity;
    for (const o of OC_ORDERS) { let hi = 0, all = 0; for (const m of o.cuts) { const x = S[m]; all += x; if (x > hi) hi = x; } if (hi < max - 1e-9 || (hi < max + 1e-9 && all < sum - 1e-9)) { best = o.order; max = hi; sum = all; } }
    return { order: best, max, sum };
  }

  // ── 20. FeMoco 76 轨道模型已发表的能量（同一条，演示 2；数据，不是模型）─────────────────────────────────
  // 全部取自 arXiv:2612.39749 的表 C.5（E 是能量加上 22140 哈特里）：old 是 Zhai 等人 2026 的轨道（D = 5,000–16,000 是由大往小的一遍，18,000 是由小往大的一遍），
  // rc 是这篇论文的轨道；e0 是 Zhai 等人的外推值。iso 是朝下的三个铁。BS7-235 在 D = 6,500 有两个能量，这里取接着算到 9,000 的那一个（多跑两次来回以后），论文的外推用的也是它。
  const FV_KCAL = 627.5095, FV_D = [5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000, 13000, 14000, 15000, 16000, 18000];
  const FV_REC = -0.396133; // 原纪录：BS8-237，D = 18,000
  const FV = {
    235: { name: 'BS7-235', old: { D: FV_D, E: [-0.380060, -0.382754, -0.384879, -0.386616, -0.388070, -0.389322, -0.390407, -0.391360, -0.392205, -0.392959, -0.393634, -0.394216, -0.394853] }, rc: { D: [2800, 4000, 6500, 9000], E: [-0.389890, -0.393296, -0.397253, -0.399466] }, e0: -0.410973 },
    237: { name: 'BS8-237', old: { D: FV_D, E: [-0.382131, -0.384697, -0.386720, -0.388369, -0.389741, -0.390912, -0.391926, -0.392814, -0.393599, -0.394302, -0.394930, -0.395472, -0.396133] }, rc: { D: [600, 800, 1200, 1600, 2200, 2800, 4000, 6500, 9000], E: [-0.365465, -0.371148, -0.377775, -0.381881, -0.385830, -0.388683, -0.392226, -0.396280, -0.398639] }, e0: -0.410097 },
  };
  // 尺子上的各个能量。bound：有明确波函数的上界；其余是估计。agents、v1、rc 见论文 2.1 和 2.3 节，old 见表 C.5，best 和 cc 见 Zhai 等人 2026（best 的误差 ±0.0020），fit 见表 C.8
  const FV_MARKS = [
    { id: 'agents', e: -0.389890, D: 2800, iso: '235', bound: true }, { id: 'old', e: -0.394853, D: 18000, iso: '235', bound: true }, { id: 'old', e: FV_REC, D: 18000, iso: '237', bound: true },
    { id: 'v1', e: -0.397198, D: 6500, iso: '235', bound: true }, { id: 'rc', e: -0.398639, D: 9000, iso: '237', bound: true }, { id: 'rc', e: -0.399466, D: 9000, iso: '235', bound: true },
    { id: 'best', e: -0.4091, pm: 0.0020 }, { id: 'ext', e: -0.410097, iso: '237' }, { id: 'fit', e: -0.410792, iso: '235' }, { id: 'ext', e: -0.410973, iso: '235' }, { id: 'fit', e: -0.410980, iso: '237' }, { id: 'cc', e: -0.4111 },
  ];
  const FV_FLOOR = -1.05217; // 同一个模型的下界（二电子约化密度矩阵，arXiv:2610.30278 表 2），同样加了 22140
  const fvRel = (e) => 1000 * (e - FV_REC); // 比原纪录高多少，毫哈特里
  // 两篇论文用的外推式 E(D) = E∞ + A·exp[−κ (ln D)²]：给定 κ 是线性最小二乘，再对 κ 用黄金分割找残差最小
  function fvFit(D, E) {
    const at = (k) => { const x = D.map((d) => Math.exp(-k * Math.log(d) ** 2)), n = D.length, mx = x.reduce((a, b) => a + b, 0) / n, my = E.reduce((a, b) => a + b, 0) / n, A = x.reduce((s, v, i) => s + (v - mx) * (E[i] - my), 0) / x.reduce((s, v) => s + (v - mx) ** 2, 0), e0 = my - A * mx; return { e0, A, k, r: x.reduce((s, v, i) => s + (e0 + A * v - E[i]) ** 2, 0) }; };
    let lo = 0.005, hi = 0.1; const g = (Math.sqrt(5) - 1) / 2;
    for (let i = 0; i < 90; i++) { const a = hi - g * (hi - lo), b = lo + g * (hi - lo); if (at(a).r < at(b).r) hi = b; else lo = a; }
    return at((lo + hi) / 2);
  }
  const fvAt = (f, D) => f.e0 + f.A * Math.exp(-f.k * Math.log(D) ** 2);
  const fvReach = (f, mHa) => Math.exp(Math.sqrt(Math.log(f.A / (mHa / 1000)) / f.k)); // 离自己的极限只剩 mHa 时的 D
  // 论文的外推取法：新轨道用 D = 2,800 到 9,000 的四个点，旧轨道用 5,000 到 16,000 的十二个点
  const fvFits = (iso) => { const { rc, old } = FV[iso], i = rc.D.indexOf(2800); return { rc: fvFit(rc.D.slice(i), rc.E.slice(i)), old: fvFit(old.D.slice(0, 12), old.E.slice(0, 12)) }; };
  // 曲线上的能量，和到达某个能量时的 D：都按 ln D 线性内插，超出数据范围给 NaN（论文表 C.6 的算法）
  const fvOn = (c, D) => { for (let i = 1; i < c.D.length; i++) if (D >= c.D[i - 1] && D <= c.D[i]) return c.E[i - 1] + ((c.E[i] - c.E[i - 1]) * Math.log(D / c.D[i - 1])) / Math.log(c.D[i] / c.D[i - 1]); return NaN; };
  const fvWhen = (c, e) => { for (let i = 1; i < c.D.length; i++) if (e <= c.E[i - 1] && e >= c.E[i]) return c.D[i - 1] * (c.D[i] / c.D[i - 1]) ** ((e - c.E[i - 1]) / (c.E[i] - c.E[i - 1])); return NaN; };
  // ── 20. X–H 键里的一对电子，拿一个球去拟合（学出来的电子密度一条，演示 1）──────────────────────
  // 玩具：X 和 H 各出一个 1s 形状的轨道（指数 1.19，是 H₂ 最简单的分子轨道计算里能量最低的那个值），一对电子放在 ψ = N(√w·χ_X + √(1−w)·χ_H) 里，
  // 密度 2ψ² = 2N²[wχ_X² + (1−w)χ_H² + 2√(w(1−w))·χ_Xχ_H]。X 的其余电子当成不变的球，在实际值和模型里相消。长度用 Å，q = 4π sinθ/λ，μ 是 q 和键的夹角余弦。
  // 拟合照精修的做法：X 固定为中性的球，氢的形状只能沿键整个挪动，让各个方向、q 从 1 到 10.7 Å⁻¹ 的 |ΔF|² 总和最小（10.7 就是 sinθ/λ = 0.85，论文里 α-甘氨酸那组数据的上限）。没有热运动。
  // 键长 1.09 Å 是论文引用的 C–H 中子值（补充材料 S4.4 的 1.092）；snug = 1.14 是最贴合这个玩具自己的 H₂ 的球（测试里重算）。
  const XH = { a0: 0.529177, z: 1.19, d: 1.09, free: 1, snug: 1.14, q0: 1, q1: 10.7 };
  const s1F = (q, z) => 1 / (1 + ((q * XH.a0) / (2 * z)) ** 2) ** 2;
  const xhS = (d = XH.d) => { const r = (XH.z * d) / XH.a0; return Math.exp(-r) * (1 + r + (r * r) / 3); };
  // 重叠密度 χ_Xχ_H = (ζ³/π)e^{−ζdξ}：同一个 ξ = (r_X + r_H)/d 是一个椭球面，所以它是一层层均匀椭球叠起来的，每个椭球的傅里叶变换是 3V·j₁(κ)/κ，只剩对 ξ 的一维积分。相位以键的中点为原点
  const j1k = (k) => (k < 1e-2 ? 1 / 3 - (k * k) / 30 : (Math.sin(k) - k * Math.cos(k)) / k ** 3);
  const xhOvCache = new Map();
  function xhOvTable(d, n) {
    const key = `${d},${n}`;
    let t = xhOvCache.get(key);
    if (t) return t;
    const c = (XH.z * d) / XH.a0, h = 14 / c / n, hd = d / 2, hd2 = hd * hd;
    const a2 = new Float64Array(n + 1), b2 = new Float64Array(n + 1), wt = new Float64Array(n + 1);
    for (let i = 0; i <= n; i++) {
      const x = 1 + i * h, a = hd * x, bi = hd2 * (x * x - 1), w = i === 0 || i === n ? 1 : i % 2 ? 4 : 2;
      a2[i] = a * a; b2[i] = bi; wt[i] = w * Math.exp(-c * x) * a * bi;
    }
    t = { a2, b2, wt, n, scale: ((XH.z / XH.a0) ** 3 / Math.PI) * c * 4 * Math.PI * (h / 3) };
    xhOvCache.set(key, t);
    return t;
  }
  function xhOv(q, mu, d = XH.d, n = 120) {
    const { a2, b2, wt, scale } = xhOvTable(d, n), m2 = mu * mu, s2 = 1 - m2; let s = 0;
    for (let i = 1; i <= n; i++) s += wt[i] * j1k(q * Math.sqrt(a2[i] * m2 + b2[i] * s2));
    return s * scale;
  }
  const xhGrids = new Map();
  function xhGrid(d = XH.d, q0 = XH.q0, q1 = XH.q1, dq = 0.25, nm = 24) {
    const key = [d, q0, q1, dq, nm].join(); if (xhGrids.has(key)) return xhGrids.get(key);
    const nq = Math.round((q1 - q0) / dq), h = (q1 - q0) / nq, len = nq * nm, g = new Array(len);
    const qA = new Float64Array(len), mA = new Float64Array(len), kA = new Float64Array(len), vA = new Float64Array(len), fA = new Float64Array(len), OA = new Float64Array(len), cA = new Float64Array(len), sA = new Float64Array(len), c2A = new Float64Array(len), s2A = new Float64Array(len), fFree = new Float64Array(len), fSnug = new Float64Array(len), qSin = new Float64Array(len), ve = new Float64Array(len);
    let idx = 0;
    for (let i = 0; i < nq; i++) {
      const q = q0 + (i + 0.5) * h, f = s1F(q, XH.z), ff = s1F(q, XH.free), fs = s1F(q, XH.snug), v = (h / nm) * q * q, vei = v / (q * q * q * q);
      for (let j = 0; j < nm; j++) {
        const m = (j + 0.5) / nm, k = q * m, O = xhOv(q, m, d), c = Math.cos(k * d), s = Math.sin(k * d), c2 = Math.cos((k * d) / 2), s2 = Math.sin((k * d) / 2);
        g[idx] = { q, m, k, v, f, O, c, s, c2, s2 };
        qA[idx] = q; mA[idx] = m; kA[idx] = k; vA[idx] = v; fA[idx] = f; OA[idx] = O; cA[idx] = c; sA[idx] = s; c2A[idx] = c2; s2A[idx] = s2; fFree[idx] = ff; fSnug[idx] = fs; qSin[idx] = q * Math.sqrt(1 - m * m); ve[idx] = vei;
        idx++;
      }
    }
    g.S = xhS(d); g.q = qA; g.m = mA; g.k = kA; g.v = vA; g.f = fA; g.O = OA; g.c = cA; g.s = sA; g.c2 = c2A; g.s2 = s2A; g.fFree = fFree; g.fSnug = fSnug; g.qSin = qSin; g.ve = ve;
    xhGrids.set(key, g); return g;
  }
  // 这根键散射的 F(q)（两个电子，X 在原点、氢核在 d）
  function xhF(p, w, S) { const x = 2 * Math.sqrt(w * (1 - w)), n = 2 / (1 + x * S); return [n * (w * p.f + (1 - w) * p.f * p.c + x * p.O * p.c2), n * ((1 - w) * p.f * p.s + x * p.O * p.s2)]; }
  // 氢的形状，放在真正的氢核上：'free' 自由原子的球，'snug' 收缩的球，'avg' 平分电子的键（w = 0.5）里氢的那一份，'own' 这根键自己的
  function xhShape(p, w, shape, S) { if (shape === 'free' || shape === 'snug') { const f = s1F(p.q, XH[shape]); return [f * p.c, f * p.s]; } const F = xhF(p, shape === 'avg' ? 0.5 : w, S); return [F[0] - p.f, F[1]]; }
  // 拟合：返回氢朝 X 挪了多少 Å（正 = 往里）。probe = 'e' 时按 Mott–Bethe 换成核电荷减电子、再除以 q²。Gauss–Newton，从零出发
  let xhFitCap = 0, xhFitA0, xhFitA1, xhFitB0, xhFitB1;
  function xhFit(w, shape = 'free', { probe = 'x', d = XH.d, q0 = XH.q0, q1 = XH.q1, x0 = 0 } = {}) {
    if (shape === 'own') return 0;
    const g = xhGrid(d, q0, q1), n = g.length;
    if (n > xhFitCap) { xhFitCap = n; xhFitA0 = new Float64Array(n); xhFitA1 = new Float64Array(n); xhFitB0 = new Float64Array(n); xhFitB1 = new Float64Array(n); }
    const A0 = xhFitA0, A1 = xhFitA1, B0 = xhFitB0, B1 = xhFitB1;
    const gk = g.k, gv = probe === 'e' ? g.ve : g.v, gf = g.f, gO = g.O, gc = g.c, gs = g.s, gc2 = g.c2, gs2 = g.s2;
    const xw = 2 * Math.sqrt(w * (1 - w)), nw = 2 / (1 + xw * g.S), w1 = nw * w, w2 = nw * (1 - w), w3 = nw * xw;
    const isBall = shape === 'free' || shape === 'snug', sf = shape === 'free' ? g.fFree : g.fSnug, na = 2 / (1 + g.S), ha = 0.5 * na, isE = probe === 'e';
    let l = 0;
    for (let i = 0; i < n; i++) {
      const fi = gf[i], Oi = gO[i], ci = gc[i], si = gs[i], c2i = gc2[i], s2i = gs2[i];
      const a0 = w1 * fi + w2 * fi * ci + w3 * Oi * c2i - fi, a1 = w2 * fi * si + w3 * Oi * s2i;
      let b0, b1;
      if (isBall) { const f = sf[i]; b0 = f * ci; b1 = f * si; } else { b0 = ha * fi + ha * fi * ci + na * Oi * c2i - fi; b1 = ha * fi * si + na * Oi * s2i; }
      const c = isE ? ci - b0 : b0, e = isE ? si - b1 : b1;
      A0[i] = isE ? ci - a0 : a0; A1[i] = isE ? si - a1 : a1; B0[i] = c; B1[i] = e;
      const ki = gk[i]; l += gv[i] * ki * ki * (c * c + e * e);
    }
    let x = x0;
    for (let it = 0; it < 40; it++) {
      let u = 0;
      for (let i = 0; i < n; i++) { const ki = gk[i], kx = ki * x, C = Math.cos(kx), D = Math.sin(kx), c = B0[i], e = B1[i], M = c * C + e * D, N = e * C - c * D; u += gv[i] * ki * (A0[i] * N - A1[i] * M); }
      const dx = u / l; x += dx; if (Math.abs(dx) < 1e-7) break;
    }
    return x;
  }
  // Mulliken 净电荷：氢核 +1 减去分给氢的电子
  const xhCharge = (w, S = xhS()) => 1 - (2 * (1 - w + Math.sqrt(w * (1 - w)) * S)) / (1 + 2 * Math.sqrt(w * (1 - w)) * S);
  // 过键的平面上一点的电子密度（e/Å³）；z 沿键，x 垂直于键
  const xhRho = (z, x, w, d = XH.d) => { const a = XH.z / XH.a0, n = a ** 3 / Math.PI, u = Math.exp(-a * Math.hypot(x, z)), v = Math.exp(-a * Math.hypot(x, z - d)), c = 2 * Math.sqrt(w * (1 - w)); return ((2 * n) / (1 + c * xhS(d))) * (w * u * u + (1 - w) * v * v + c * u * v); };
  // 残余密度图（实验家的 F_o − F_c 图）：拿参加拟合的那些反射做傅里叶合成。xs、zs 是格点，返回 xs.length × zs.length 的数组
  // Abramowitz & Stegun 9.4.1 / 9.4.3 polynomial approximation (max error < 5e-8)
  function besselJ0(x) {
    const ax = x < 0 ? -x : x;
    if (ax <= 3) {
      const t = ax / 3, y = t * t;
      return 1 + y * (-2.2499997 + y * (1.2656208 + y * (-0.3163866 + y * (0.0444479 + y * (-0.0039444 + y * 0.0002100)))));
    }
    const t = 3 / ax;
    const f0 = 0.79788456 + t * (-0.00000077 + t * (-0.00552740 + t * (-0.00009512 + t * (0.00137237 + t * (-0.00072805 + t * 0.00014476)))));
    const th = ax - 0.78539816 + t * (-0.04166397 + t * (-0.00003954 + t * (0.00262573 + t * (-0.00054125 + t * (-0.00029333 + t * 0.00013558)))));
    return (f0 * Math.cos(th)) / Math.sqrt(ax);
  }
  const xhTables = new Map();
  let xhResCap = 0, xhResR, xhResI, xhResA0, xhResB0, xhResA1, xhResB1, xhResA2, xhResB2;
  function xhResidual(w, shape, shift, zs, xs) {
    const nx = xs.length, nz = zs.length;
    if (shape === 'own' && shift === 0) { const out = new Array(nx); for (let i = 0; i < nx; i++) out[i] = new Array(nz).fill(0); return out; }
    const g = xhGrid(), n = g.length, key = `${zs[0]},${zs.at(-1)},${nz},${xs[0]},${xs.at(-1)},${nx}`;
    let t = xhTables.get(key);
    if (!t) {
      const qSin = g.qSin, gk = g.k, J = new Array(nx), C = new Array(nz), D = new Array(nz);
      for (let xi = 0; xi < nx; xi++) { const x = xs[xi], arr = new Float64Array(n); for (let i = 0; i < n; i++) arr[i] = besselJ0(qSin[i] * x); J[xi] = arr; }
      for (let zi = 0; zi < nz; zi++) { const z = zs[zi], cArr = new Float64Array(n), dArr = new Float64Array(n); for (let i = 0; i < n; i++) { const kz = gk[i] * z; cArr[i] = Math.cos(kz); dArr[i] = Math.sin(kz); } C[zi] = cArr; D[zi] = dArr; }
      t = { J, C, D }; xhTables.set(key, t);
    }
    if (n > xhResCap) { xhResCap = n; xhResR = new Float64Array(n); xhResI = new Float64Array(n); xhResA0 = new Float64Array(n); xhResB0 = new Float64Array(n); xhResA1 = new Float64Array(n); xhResB1 = new Float64Array(n); xhResA2 = new Float64Array(n); xhResB2 = new Float64Array(n); }
    const R = xhResR, I = xhResI, a0 = xhResA0, b0 = xhResB0, a1 = xhResA1, b1 = xhResB1, a2 = xhResA2, b2 = xhResB2;
    const gk = g.k, gv = g.v, gf = g.f, gO = g.O, gc = g.c, gs = g.s, gc2 = g.c2, gs2 = g.s2;
    const xw = 2 * Math.sqrt(w * (1 - w)), nw = 2 / (1 + xw * g.S), w1 = nw * w, w2 = nw * (1 - w), w3 = nw * xw;
    const isBall = shape === 'free' || shape === 'snug', sf = shape === 'free' ? g.fFree : g.fSnug, isOwn = shape === 'own', na = 2 / (1 + g.S), ha = 0.5 * na, inv2pi2 = 1 / (2 * Math.PI * Math.PI);
    for (let i = 0; i < n; i++) {
      const fi = gf[i], Oi = gO[i], ci = gc[i], si = gs[i], c2i = gc2[i], s2i = gs2[i];
      const f0 = w1 * fi + w2 * fi * ci + w3 * Oi * c2i - fi, f1 = w2 * fi * si + w3 * Oi * s2i;
      let bb0, bb1;
      if (isBall) { const f = sf[i]; bb0 = f * ci; bb1 = f * si; } else if (isOwn) { bb0 = f0; bb1 = f1; } else { bb0 = ha * fi + ha * fi * ci + na * Oi * c2i - fi; bb1 = ha * fi * si + na * Oi * s2i; }
      const ks = gk[i] * shift, C = Math.cos(ks), D = Math.sin(ks), k = gv[i] * inv2pi2;
      R[i] = k * (f0 - (bb0 * C + bb1 * D)); I[i] = k * (f1 - (bb1 * C - bb0 * D));
    }
    const out = new Array(nx), tJ = t.J, tC = t.C, tD = t.D;
    let xi = 0;
    for (; xi + 2 < nx; xi += 3) {
      const J0 = tJ[xi], J1 = tJ[xi + 1], J2 = tJ[xi + 2];
      for (let i = 0; i < n; i++) {
        const ri = R[i], ii = I[i];
        a0[i] = ri * J0[i]; b0[i] = ii * J0[i];
        a1[i] = ri * J1[i]; b1[i] = ii * J1[i];
        a2[i] = ri * J2[i]; b2[i] = ii * J2[i];
      }
      const r0 = new Array(nz), r1 = new Array(nz), r2 = new Array(nz);
      for (let j = 0; j < nz; j++) {
        const C = tC[j], D = tD[j];
        let s0 = 0, s1 = 0, s2 = 0;
        for (let i = 0; i < n; i++) {
          const ci = C[i], di = D[i];
          s0 += a0[i] * ci + b0[i] * di;
          s1 += a1[i] * ci + b1[i] * di;
          s2 += a2[i] * ci + b2[i] * di;
        }
        r0[j] = s0; r1[j] = s1; r2[j] = s2;
      }
      out[xi] = r0; out[xi + 1] = r1; out[xi + 2] = r2;
    }
    const n4 = n & ~3;
    for (; xi < nx; xi++) {
      const J = tJ[xi];
      for (let i = 0; i < n; i++) { a0[i] = R[i] * J[i]; b0[i] = I[i] * J[i]; }
      const row = new Array(nz);
      for (let j = 0; j < nz; j++) {
        const C = tC[j], D = tD[j];
        let s0 = 0, s1 = 0, s2 = 0, s3 = 0, i = 0;
        for (; i < n4; i += 4) {
          s0 += a0[i] * C[i] + b0[i] * D[i];
          s1 += a0[i + 1] * C[i + 1] + b0[i + 1] * D[i + 1];
          s2 += a0[i + 2] * C[i + 2] + b0[i + 2] * D[i + 2];
          s3 += a0[i + 3] * C[i + 3] + b0[i + 3] * D[i + 3];
        }
        let s = (s0 + s1) + (s2 + s3);
        for (; i < n; i++) s += a0[i] * C[i] + b0[i] * D[i];
        row[j] = s;
      }
      out[xi] = row;
    }
    return out;
  }
  // 等高线（marching squares）：V[i][j] 在 (zs[j], xs[i])，图外当作 out；返回一圈圈闭合的点 [[z, x], …]
  let isoCap = 0, isoAdj0, isoAdj1, isoDeg, isoSeen, isoPz, isoPx, isoAct;
  function isoLoops(V, zs, xs, level, out = 0) {
    const nz = zs.length, nx = xs.length;
    if (!nx || !nz) return [];
    let lo = out, hi = out;
    for (let i = 0; i < nx; i++) {
      const row = V[i];
      for (let j = 0; j < nz; j++) { const v = row[j]; if (v < lo) lo = v; if (v > hi) hi = v; }
    }
    if (lo > level || hi <= level) return [];
    const nz1 = nz + 1, nz2 = nz + 2, nh = (nx + 2) * nz1, total = nh + (nx + 1) * nz2;
    if (total > isoCap) { isoCap = total; isoAdj0 = new Int32Array(total); isoAdj1 = new Int32Array(total); isoDeg = new Uint8Array(total); isoSeen = new Uint8Array(total); isoPz = new Float64Array(total); isoPx = new Float64Array(total); isoAct = new Int32Array(total); }
    const adj0 = isoAdj0, adj1 = isoAdj1, deg = isoDeg, seen = isoSeen, pzArr = isoPz, pxArr = isoPx, act = isoAct;
    let nAct = 0;
    for (let i = -1; i < nx; i++) {
      const r0 = i < 0 ? null : V[i], r1 = i + 1 >= nx ? null : V[i + 1];
      const x0 = xs[i < 0 ? 0 : i], x1 = xs[i + 1 >= nx ? nx - 1 : i + 1], dx = x1 - x0;
      const hRow0 = (i + 1) * nz1, hRow1 = (i + 2) * nz1, vRow = nh + (i + 1) * nz2;
      for (let j = -1; j < nz; j++) {
        const v00 = r0 && j >= 0 ? r0[j] : out, v01 = r0 && j + 1 < nz ? r0[j + 1] : out;
        const v11 = r1 && j + 1 < nz ? r1[j + 1] : out, v10 = r1 && j >= 0 ? r1[j] : out;
        const a = v00 > level, b = v01 > level, c = v11 > level, e = v10 > level;
        if (a === b && b === c && c === e) continue;
        const z0 = zs[j < 0 ? 0 : j], z1 = zs[j + 1 >= nz ? nz - 1 : j + 1], dz = z1 - z0;
        let e0 = -1, e1 = -1, e2 = -1, e3 = -1, cnt = 0;
        if (a !== b) {
          const id = hRow0 + j + 1, t = (level - v00) / (v01 - v00);
          pzArr[id] = z0 + t * dz; pxArr[id] = x0;
          e0 = id; cnt = 1;
        }
        if (b !== c) {
          const id = vRow + j + 2, t = (level - v01) / (v11 - v01);
          pzArr[id] = z1; pxArr[id] = x0 + t * dx;
          if (cnt === 0) e0 = id; else e1 = id;
          cnt++;
        }
        if (c !== e) {
          const id = hRow1 + j + 1, t = (level - v10) / (v11 - v10);
          pzArr[id] = z0 + t * dz; pxArr[id] = x1;
          if (cnt === 0) e0 = id; else if (cnt === 1) e1 = id; else e2 = id;
          cnt++;
        }
        if (e !== a) {
          const id = vRow + j + 1, t = (level - v00) / (v10 - v00);
          pzArr[id] = z0; pxArr[id] = x0 + t * dx;
          if (cnt === 1) e1 = id; else e3 = id;
          cnt++;
        }
        if (deg[e0] === 0) { adj0[e0] = e1; deg[e0] = 1; act[nAct++] = e0; } else { adj1[e0] = e1; deg[e0] = 2; }
        if (deg[e1] === 0) { adj0[e1] = e0; deg[e1] = 1; act[nAct++] = e1; } else { adj1[e1] = e0; deg[e1] = 2; }
        if (cnt === 4) {
          if (deg[e2] === 0) { adj0[e2] = e3; deg[e2] = 1; act[nAct++] = e2; } else { adj1[e2] = e3; deg[e2] = 2; }
          if (deg[e3] === 0) { adj0[e3] = e2; deg[e3] = 1; act[nAct++] = e3; } else { adj1[e3] = e2; deg[e3] = 2; }
        }
      }
    }
    const loops = [];
    for (let k = 0; k < nAct; k++) {
      const s = act[k];
      if (seen[s]) continue;
      const L = [];
      let p = s;
      while (p !== -1 && !seen[p]) {
        seen[p] = 1; L.push([pzArr[p], pxArr[p]]);
        const n0 = adj0[p], n1 = deg[p] > 1 ? adj1[p] : -1;
        p = !seen[n0] ? n0 : n1 !== -1 && !seen[n1] ? n1 : -1;
      }
      loops.push(L);
    }
    for (let k = 0; k < nAct; k++) { const id = act[k]; deg[id] = 0; seen[id] = 0; }
    return loops;
  }
  // 模型那一边的电子密度：X 的球加上氢的形状（放在拟合出来的位置，朝 X 挪了 shift）
  function xhModelRho(z, x, w, shape, shift) {
    const ball = (r, k) => (k / XH.a0) ** 3 / Math.PI * Math.exp((-2 * k * r) / XH.a0), X = ball(Math.hypot(x, z), XH.z);
    return X + (shape === 'free' || shape === 'snug' ? ball(Math.hypot(x, z - XH.d + shift), XH[shape]) : xhRho(z + shift, x, shape === 'avg' ? 0.5 : w) - ball(Math.hypot(x, z + shift), XH.z));
  }
  // 论文的数（mÅ）：88 个氢的 X–H 键长对中子值的均方根偏差（图 2b）：球 / MATTS 查表 / 学出来的密度
  const XH_RMS = { iam: 134, matts: 37, ml: 24 };

  // ── 21. X 射线和电子各看见什么：Mott–Bethe 公式（同一条，演示 2）──────────────────────────────
  // X 射线散射因子 f(s)，s = sinθ/λ（Å⁻¹）：C、N、O 用《国际晶体学表》C 卷表 6.1.1.4 的四个高斯加常数（Cromer 和 Mann 的拟合），H 用 1s 的精确式。
  // 电子散射因子 f^e = (2/a₀)(Z − f)/q² = (Z − f)/(8π²a₀s²)，单位 Å（论文式 2）。
  const MB_ATOM = {
    H: { Z: 1 },
    C: { Z: 6, z: 1.625, a: [2.31, 1.02, 1.5886, 0.865], b: [20.8439, 10.2075, 0.5687, 51.6512], c: 0.2156 },
    N: { Z: 7, z: 1.95, a: [12.2126, 3.1322, 2.0125, 1.1663], b: [0.0057, 9.8933, 28.9975, 0.5826], c: -11.529 },
    O: { Z: 8, z: 2.275, a: [3.0485, 2.2868, 1.5463, 0.867], b: [13.2771, 5.7011, 0.3239, 32.9089], c: 0.2508 },
  };
  const MB_K = 1 / (8 * Math.PI ** 2 * XH.a0);
  // 一个价电子的散射因子：H 是它自己；其余用 Slater 规则的 n = 2 壳层，径向密度 ∝ r⁴e^{−αr}，α = 2ζ/a₀，f = α⁵·sin(4·arctan(q/α)) / (4q(α² + q²)²)
  function mbVal(el, s) { const q = 4 * Math.PI * s; if (el === 'H') return s1F(q, 1); if (q < 1e-6) return 1; const a = (2 * MB_ATOM[el].z) / XH.a0; return (a ** 5 * Math.sin(4 * Math.atan(q / a))) / (4 * q * (a * a + q * q) ** 2); }
  // charge > 0：少了这么多价电子
  const mbX = (el, s, charge = 0) => { const t = MB_ATOM[el]; return (t.a ? t.a.reduce((v, a, i) => v + a * Math.exp(-t.b[i] * s * s), t.c) : s1F(4 * Math.PI * s, 1)) - charge * mbVal(el, s); };
  const mbE = (el, s, charge = 0) => (MB_K * (MB_ATOM[el].Z - mbX(el, s, charge))) / (s * s);
  // ── 19. 腔里的甲烷：法布里–珀罗透射谱（甲烷强耦合一条）──────────────────────────
  // 论文（arXiv:2610.24654v1）式 2：I_T/I₀ = T²e^{−αL} / [1 + R²e^{−2αL} − 2Re^{−αL}cos δ]，δ = 4πLnν/c；α 是吸收系数（cm⁻¹），n 是折射率。
  // 这里除以空腔的峰高，所以镜子的 T 约掉。腔锁在强线上，δ 只从那里算起：δ = (4πL/c)·[Δν + (n − 1)ν₀]。
  // 常数：L、R 和差分谱的 10 cm 是论文拟合的值，腔外光程 14 cm 是论文给的；三条 R(3) 谱线的位置（cm⁻¹）和强度 S（cm/分子，296 K）查自 HITRANonline
  // （¹²CH₄ 的 ν₃ 带，2026-12-28）；线形只算 295 K 的多普勒展宽（论文说压力展宽不到 4 MHz）。没有一个数是为了凑结果调的。
  const CAV = { L: 1.047, R: 0.943, out: 14, od: 10, T: 295, m: 16.0313, lines: [[3057.687423, 2.106e-19], [3057.726496, 1.26e-19], [3057.760735, 1.26e-19]] };
  const CAV_C = 2.99792458e10, CAV_NU0 = CAV.lines[0][0] * CAV_C; // 光速 cm/s；强线的频率 Hz
  // 多普勒展宽的标准差（MHz）：ν₀√(k_BT/m)/c
  const dopplerSd = (T = CAV.T) => (CAV_NU0 / 1e6) * Math.sqrt((1.380649e-23 * T) / (CAV.m * 1.66053906892e-27)) / (CAV_C / 100);
  // Dawson 函数 D(x) = e^{−x²}∫₀ˣ e^{t²}dt（Rybicki 的求和式，h = 0.3，误差约 10⁻¹²）：高斯吸收线的 Kramers–Kronig 对应
  function dawsonF(x) {
    const h = 0.3, a = 2 * Math.floor((x / h - 1) / 2) + 1; let s = 0;
    for (let n = a - 20; n <= a + 22; n += 2) s += Math.exp(-((x - n * h) ** 2)) / n;
    return s / Math.sqrt(Math.PI);
  }
  // 失谐 d（MHz）、密度 N（10¹⁵ cm⁻³）处的 [α, n − 1]。keep：还留在下能级、能吸收的比例（论文的 A）；lines：算几条线
  function cavOptics(d, N, o = {}) {
    const { keep = 1, lines = CAV.lines.length, T = CAV.T } = o, s = dopplerSd(T); let al = 0, dn = 0;
    for (const [w, S] of CAV.lines.slice(0, lines)) {
      const x = (d - ((w - CAV.lines[0][0]) * CAV_C) / 1e6) / (Math.SQRT2 * s), pk = (S * N * 1e15 * keep * CAV_C) / (s * 1e6 * Math.sqrt(2 * Math.PI));
      al += pk * Math.exp(-x * x); dn -= ((CAV_C * pk) / (4 * Math.PI * CAV_NU0)) * (2 / Math.sqrt(Math.PI)) * dawsonF(x);
    }
    return [al, dn];
  }
  // 透射（空腔的峰 = 1）。out：腔外甲烷的光程（cm，论文式 S1）；泵浦只照腔里，所以腔外按全部密度算
  function cavTrans(d, N, o = {}) {
    const { L = CAV.L, R = CAV.R, out = CAV.out } = o, [al, dn] = cavOptics(d, N, o), e = Math.exp(-al * L);
    const del = ((4 * Math.PI * L) / CAV_C) * (d * 1e6 + dn * CAV_NU0), t = ((1 - R) ** 2 * e) / ((1 - R * e) ** 2 + 4 * R * e * Math.sin(del / 2) ** 2);
    return out ? t * Math.exp(-out * cavOptics(d, N, { ...o, keep: 1 })[0]) : t;
  }
  // 透射峰的位置（MHz）：先 4 MHz 一格地找，再用三点抛物线细化。一个峰时返回一个数
  function cavPeaks(N, o = {}, span = 700) {
    const h = 4, n = Math.round(span / h), f = (d) => cavTrans(d, N, o), y = [], out = [];
    for (let i = -n; i <= n; i++) y.push(f(i * h));
    for (let k = 1; k < y.length - 1; k++) if (y[k] > y[k - 1] && y[k] >= y[k + 1]) { let c = (k - n) * h, w = h; for (let j = 0; j < 3; j++) { const a = f(c - w), b = f(c), g = f(c + w), q = a - 2 * b + g; if (q < 0) c += Math.max(-w, Math.min(w, (0.5 * w * (a - g)) / q)); w /= 4; } out.push(c); }
    return out;
  }
  const cavSplit = (N, o) => { const p = cavPeaks(N, o); return p.length > 1 ? p[p.length - 1] - p[0] : 0; };
  // 泵浦前后的差分谱（论文式 1 和式 3）：ΔOD = −log₁₀(I_on/I_off)·c(ν)，c(ν) = exp(−α·10 cm)
  const cavDOD = (d, N, keep, o = {}) => -Math.log10(cavTrans(d, N, { ...o, keep }) / cavTrans(d, N, o)) * Math.exp(-(o.od ?? CAV.od) * cavOptics(d, N)[0]);
  // ── 20. 腔里和腔外的弛豫时间（同一条；数据，不是模型）──────────────────────────
  // 从预印本图 7 读出（我们量的像素；横轴误差约 0.05，τ₁ 约 0.01 μs，τ₂ 约 0.3 μs）。每行：密度（10¹⁵ cm⁻³）、时间常数（μs）、同组各次实验的标准差。
  // hid：误差棒短到藏在圆点里，写的是上限。前后两列按密度配成六组。
  const CAV_TAU = {
    t1: { cav: [[1.35, 1.10, 0.25], [2.82, 0.90, 0.27], [5.2, 0.66, 0.04, 'hid'], [6.68, 0.68, 0.04, 'hid'], [8.63, 0.74, 0.05], [15.0, 1.64, 0.55]], free: [[1.23, 1.06, 0.22], [3.24, 0.67, 0.06], [5.04, 0.47, 0.10], [6.43, 0.43, 0.05], [8.57, 0.50, 0.13], [14.18, 0.73, 0.16]] },
    t2: { cav: [[1.35, 15.8, 4.8], [2.82, 19.6, 9.1], [5.2, 32.5, 3.9], [6.68, 29.9, 9.7], [8.63, 55.1, 2.4], [15.0, 9.4, 8.2]], free: [[1.23, 16.0, 5.2], [3.24, 26.6, 12.5], [5.04, 22.4, 10.9], [6.43, 17.9, 6.9], [8.57, 15.3, 6.0], [14.18, 21.2, 2.8]] },
  };
  // 两根误差棒碰不碰得上：差值不超过两个标准差之和
  const cavTouch = (k, i) => { const a = CAV_TAU[k].cav[i], b = CAV_TAU[k].free[i]; return Math.abs(a[1] - b[1]) <= a[2] + b[2]; };

  window.MOLASTRIA_NEWS_MODELS = { CADS_SYS, CADS, CADS_N, CADS_W, cadsRefMean, cadsUnit, cadsScore, cadsRank, cadsBoot, cadsPair, cadsRanks, holeEmbed, holeDev, holeNorm, holeCoulomb, HOLE_NORM, HOLE_EMBED, GAP_N, GAP_COPIES, OC, OC_STR, ocEig, ocH, ocSolve, ocOrbitals, ocState, ocMask, ocCut, ocEntropies, ocTruncate, ocError, ocCurve, ocNeed, ocSearch, FV, FV_REC, FV_KCAL, FV_MARKS, FV_FLOOR, fvRel, fvFit, fvAt, fvReach, fvFits, fvOn, fvWhen, XH, s1F, xhS, xhOv, xhFit, xhCharge, xhRho, xhModelRho, besselJ0, xhResidual, isoLoops, XH_RMS, MB_ATOM, MB_K, mbVal, mbX, mbE, CAV, dopplerSd, dawsonF, cavOptics, cavTrans, cavPeaks, cavSplit, cavDOD, CAV_TAU, cavTouch, waterMu, dipoleEps, chainR, chainU, chainK, langevin, dipoleChain, WATER, WATER_REF, waterRank, ml2Beta, ml2Ee, ml2Rate, autoExp, autoRun, autoRuns, chanceEe, adTc, M_H, M_D, isoScale, isoAlpha, HYD_CALC, HYD_PT, ATM_PER_GPA, tafelE, tafelI, slopeAt, fitTafel, seqA, seqB, seqBest, seqTauBest, dutyTau, FE_PAIRS, feIsomers, feEnergy, feWinners, log10Comb, log10Dets, QRES, gateHours, R_KCAL, rateRatio, ddgFromRatio, perDecade, secPerNs, nsPerDay, MLIPS, cholSolve, ridge, ptWorld, ptPretrain, ptCurve, SURF, SITES, MINIMA, wrap1, mimg, pdist, surfV, surfGrad, mlipErr, mlipV, mlipGrad, descend, relaxTrue, relaxML, rng, adsPairs, bridgeVar, periodicInterp, denoise, bridgeSample, adsScore, MUB_H, gamma, stMix, qFromDg, stYield, gaussAvg, stMixAvg, stYieldAvg, sphere, tripletSticks, broaden, spanMT, zeroField, fromLines, eig3, levelsAt, DIP, dipD, rFromD, branch };
})();
