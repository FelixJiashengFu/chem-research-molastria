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

  window.MOLASTRIA_NEWS_MODELS = { waterMu, dipoleEps, chainR, chainU, chainK, langevin, dipoleChain, WATER, WATER_REF, waterRank, ml2Beta, ml2Ee, ml2Rate, autoExp, autoRun, autoRuns, chanceEe, adTc, M_H, M_D, isoScale, isoAlpha, HYD_CALC, HYD_PT, ATM_PER_GPA, tafelE, tafelI, slopeAt, fitTafel, seqA, seqB, seqBest, seqTauBest, dutyTau, FE_PAIRS, feIsomers, feEnergy, feWinners, log10Comb, log10Dets, QRES, gateHours, R_KCAL, rateRatio, ddgFromRatio, perDecade, secPerNs, nsPerDay, MLIPS, cholSolve, ridge, ptWorld, ptPretrain, ptCurve, SURF, SITES, MINIMA, wrap1, mimg, pdist, surfV, surfGrad, mlipErr, mlipV, mlipGrad, descend, relaxTrue, relaxML, rng, adsPairs, bridgeVar, periodicInterp, denoise, bridgeSample, adsScore, MUB_H, gamma, stMix, qFromDg, stYield, gaussAvg, stMixAvg, stYieldAvg, sphere, tripletSticks, broaden, spanMT, zeroField, fromLines, eig3, levelsAt, DIP, dipD, rFromD, branch };
})();
