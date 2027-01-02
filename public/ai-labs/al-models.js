/* 世界 AI 材料实验室：三个演示的数学。纯函数，没有 DOM，也没有随机数；tools/ai-labs-test.mjs 对照闭式解和直接积分。
   1 wilson     成功率的 Wilson 区间（二项分布）
   2 hull       “预测稳定”有几成真稳定：真实能量和模型误差都是正态分布时的精确率、召回率
   3 loop       自驱实验室什么时候回本：准备时间、单次时间、每周工时、加速倍数 */
(function (root) {
  const SQRT2PI = Math.sqrt(2 * Math.PI);
  const pdf = (x) => Math.exp(-x * x / 2) / SQRT2PI;

  // 标准正态的分布函数：连分式（大 |x|）和级数（小 |x|），双精度都够用
  function cdf(x) {
    if (x === Infinity) return 1; if (x === -Infinity) return 0;
    const a = Math.abs(x);
    let tail;
    if (a > 38) tail = 0;
    else if (a < 3) { let term = a, sum = a; for (let k = 1; k < 200; k++) { term *= a * a / (2 * k + 1); sum += term; if (term < 1e-17 * sum) break; } tail = 0.5 - sum * pdf(a); }
    else { let f = 0; for (let k = 60; k >= 1; k--) f = k / (a + f); tail = pdf(a) / (a + f); }
    return x > 0 ? 1 - tail : tail;
  }
  // 分位数：二分到双精度
  function quantile(p) {
    if (!(p > 0 && p < 1)) return p <= 0 ? -Infinity : Infinity;
    let lo = -40, hi = 40;
    for (let i = 0; i < 200 && hi - lo > 1e-13; i++) { const m = (lo + hi) / 2; if (cdf(m) < p) lo = m; else hi = m; }
    return (lo + hi) / 2;
  }

  // ── 1. n 次里成了 k 次：真实成功率的 Wilson 区间
  function wilson(k, n, level = 0.95) {
    if (!(n > 0)) return { p: NaN, lo: 0, hi: 1 };
    const z = quantile(0.5 + level / 2), p = k / n, d = 1 + z * z / n;
    const mid = (p + z * z / (2 * n)) / d, half = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
    return { p, lo: Math.max(0, mid - half), hi: Math.min(1, mid + half) };
  }
  // 要让区间半宽不超过 half，最少做多少次（按观测比例 p）
  function trialsFor(p, half, level = 0.95) {
    let lo = 1, hi = 1; const wide = (n) => { const w = wilson(p * n, n, level); return (w.hi - w.lo) / 2; };
    while (wide(hi) > half) { hi *= 2; if (hi > 1e9) return Infinity; }
    while (lo < hi) { const m = (lo + hi) >> 1; if (wide(m) > half) lo = m + 1; else hi = m; }
    return lo;
  }

  // 64 点 Gauss-Legendre 求积的正半轴节点与权重（利用偶对称性，启动时算一次）
  const GL_N = 64, GL_X = new Float64Array(GL_N / 2), GL_W = new Float64Array(GL_N / 2);
  for (let i = 0; i < GL_N / 2; i++) {
    let x = Math.cos(Math.PI * (i + 0.75) / (GL_N + 0.5)), dp = 0;
    for (let it = 0; it < 12; it++) {
      let p0 = 1, p1 = x;
      for (let k = 2; k <= GL_N; k++) { const p2 = ((2 * k - 1) * x * p1 - (k - 1) * p0) / k; p0 = p1; p1 = p2; }
      dp = GL_N * (x * p1 - p0) / (x * x - 1);
      const dx = p1 / dp;
      x -= dx;
      if (Math.abs(dx) <= 1e-15) break;
    }
    GL_X[i] = x;
    GL_W[i] = 2 / ((1 - x * x) * dp * dp);
  }

  // ── 2. 候选的真实凸包距离 E ~ N(μ, s²)，其中 E ≤ 0 的占 base；模型给出 E + 误差，误差 ~ N(0, σ²)，
  //      σ = MAE·√(π/2)。模型预测值 ≤ −margin 就算“预测稳定”。返回精确率、召回率和入选比例。
  function hull({ base, spread, mae, margin = 0 }) {
    const z0 = quantile(base), mu = -z0 * spread, sigma = mae * Math.sqrt(Math.PI / 2);
    const total = Math.hypot(spread, sigma), flagged = cdf((-margin - mu) / total);
    if (sigma < 1e-9) { const hit = Math.min(flagged, base); return { precision: flagged > 0 ? hit / flagged : 1, recall: hit / base, flagged, mu, sigma }; }
    // P(E ≤ 0 且预测 ≤ −margin) = ∫_{−∞}^{z0} φ(z) Φ((zStar − z)·s/σ) dz，
    // 过渡区外 Φ ≈ 1 或 0；下尾解析求 Φ，过渡窗 [lo, hi] 用 64 点 Gauss-Legendre 求积
    const zStar = (-margin - mu) / spread, halfWin = 9 * sigma / spread, zSplit = zStar - halfWin;
    const zPeak = zStar * (spread * spread) / (total * total);
    const hi = Math.min(z0, Math.max(zStar + halfWin, zPeak + 9 * sigma / total));
    const zMin = Math.min(-9, hi - 9), lo = Math.max(zMin, zSplit);
    let hit = cdf(Math.min(zSplit, z0));
    if (lo < hi) {
      const mid = (lo + hi) / 2, half = (hi - lo) / 2, scale = spread / sigma;
      let sum = 0;
      for (let i = 0; i < GL_X.length; i++) {
        const dx = half * GL_X[i], z1 = mid - dx, z2 = mid + dx;
        sum += GL_W[i] * (pdf(z1) * cdf((zStar - z1) * scale) + pdf(z2) * cdf((zStar - z2) * scale));
      }
      hit += half * sum;
    }
    hit = Math.min(hit, base);
    return { precision: flagged > 1e-300 ? Math.min(1, hit / flagged) : 1, recall: hit / base, flagged, mu, sigma };
  }

  // ── 3. 人工要做 runs 次、每次 hand 小时、每周 week 小时；机器先花 setup 周搭好，
  //      每次 robot 小时，一周 168 小时里有 uptime 在干活，同时做 par 份，而且只要做 runs/af 次。单位都是周。
  function loop({ runs, hand, week, setup, robot, uptime, par, af }) {
    const human = runs * hand / week, perRobot = robot / (168 * uptime * par * af), perHuman = hand / week;
    const machine = setup + runs * perRobot, gain = perHuman - perRobot;
    return { human, machine, perHuman, perRobot, speed: perHuman / perRobot, overall: human / machine, breakEven: gain > 0 ? setup / gain : Infinity };
  }

  // ── 4. 地图标签放在哪。items 每项 { x0, y0 圆点, w, h 标签大小, side: -1 海在左边 | 1 海在右边 }，box 是画布 { w, h, dots }，dots 是另外不能压住的圆点 [x, y]。
  // 单独一家放在圆点上方，挤在一起的几家排成一列放到海那一边；再从想放的地方往外找第一个不压住别的标签和圆点的位置。
  // 结果只和输入有关，每次都一样；写回每项的 x、y（标签中心）
  function place(items, box) {
    const h = Math.max(...items.map((a) => a.h)), groups = [];
    for (const a of items) {
      const near = groups.filter((g) => g.some((b) => Math.hypot(a.x0 - b.x0, a.y0 - b.y0) < h * 1.15));
      near.forEach((x) => groups.splice(groups.indexOf(x), 1));
      groups.push([a, ...near.flat()]);
    }
    for (const g of groups) {
      if (g.length === 1) { g[0].x = g[0].x0; g[0].y = g[0].y0 - h * 0.95; continue; }
      g.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
      const side = g[0].side, edge = side < 0 ? Math.min(...g.map((a) => a.x0)) - 24 : Math.max(...g.map((a) => a.x0)) + 24, mid = g.reduce((t, a) => t + a.y0, 0) / g.length;
      g.forEach((a, i) => { a.x = edge + side * a.w / 2; a.y = mid + (i - (g.length - 1) / 2) * (h + 4); });
    }
    const steps = [];
    for (let i = -60; i <= 60; i++) for (let j = -60; j <= 60; j++) steps.push([i * 6, j * 5, Math.hypot(i * 6, j * 5 * 1.3)]);
    steps.sort((a, b) => a[2] - b[2] || a[1] - b[1] || a[0] - b[0]);
    const points = [...items.map((a) => [a.x0, a.y0]), ...box.dots || []].map(([x, y]) => ({ x, y, w: 9, h: 9 })), done = [];
    const turn = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const meet = (p, q, r, s) => turn(p, q, r) * turn(p, q, s) < 0 && turn(r, s, p) * turn(r, s, q) < 0;
    // 细线穿过一个标签，或者和另一根细线交叉，都算一次；从同一个圆点出发的不算
    const crossings = (a, cx, cy) => {
      const p = [a.x0, a.y0], q = [cx, cy]; let n = 0;
      for (const b of done) {
        const l = b.x - b.w / 2, r = b.x + b.w / 2, t = b.y - b.h / 2, m = b.y + b.h / 2, box2 = [cx - a.w / 2, cx + a.w / 2, cy - a.h / 2, cy + a.h / 2];
        if (meet(p, q, [l, t], [r, m]) || meet(p, q, [l, m], [r, t])) n++;
        if (meet([b.x0, b.y0], [b.x, b.y], [box2[0], box2[2]], [box2[1], box2[3]]) || meet([b.x0, b.y0], [b.x, b.y], [box2[0], box2[3]], [box2[1], box2[2]])) n++;
        if (meet(p, q, [b.x0, b.y0], [b.x, b.y])) n++;
      }
      return n;
    };
    for (const a of groups.sort((p, q) => q.length - p.length).flat()) {
      const x = Math.min(box.w - a.w / 2 - 3, Math.max(a.w / 2 + 3, a.x)), y = Math.min(box.h - a.h / 2 - 3, Math.max(a.h / 2 + 3, a.y));
      const free = (cx, cy) => cx >= a.w / 2 + 2 && cx <= box.w - a.w / 2 - 2 && cy >= a.h / 2 + 2 && cy <= box.h - a.h / 2 - 2 && [...points, ...done].every((b) => Math.abs(cx - b.x) >= (a.w + b.w) / 2 + 2 || Math.abs(cy - b.y) >= (a.h + b.h) / 2 + 2);
      let best = null;
      for (const [dx, dy, far] of steps) {
        if (best && far >= best[2]) break;
        if (!free(x + dx, y + dy)) continue;
        const cost = far + 45 * crossings(a, x + dx, y + dy);
        if (!best || cost < best[2]) best = [x + dx, y + dy, cost];
      }
      [a.x, a.y] = best || [x, y];
      done.push(a);
    }
    return items;
  }

  const API = { pdf, cdf, quantile, wilson, trialsFor, hull, loop, place };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.MOLASTRIA_AILABS_MODELS = API;
})(typeof window !== 'undefined' ? window : globalThis);
