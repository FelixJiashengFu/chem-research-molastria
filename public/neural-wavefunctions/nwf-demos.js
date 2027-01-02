'use strict';
// 神经网络波函数（/neural-wavefunctions/）的十二个演示。数学都在 nwf-models.js（纯函数，tools/nwf-models-test.mjs 测）。nwf.js 用 window.MOLASTRIA_NWF_DEMOS(K, DEMOS) 把它们登记进去。
// 写法同光化学的 pc-demos.js：title，kind（exact / toy / data），intro，sel，ctl，chk，btn，act，state，autoplay，fps + tick(s)，changed(s, 键)，figs，note，draw(s, 图, 颜色) 返回读数。
// 读数的值按 HTML 放进页面，只放这里自己算出来的数字和固定的文字。
// 算得久的东西分成小份：draw 每次只做一份，再用 s.redraw() 约下一帧（warm），所以拖滑杆不会卡；随机数的种子都固定，刷新后是同一串结果。
window.MOLASTRIA_NWF_DEMOS = (K, DEMOS) => {
  const M = window.MOLASTRIA_NWF_MODELS;
  const { L, fix, fmt, plot, fit, lin, font, arrow, sup } = K;
  const PI = Math.PI, HA = 27.211386245988, KC = 1 / M.KCAL; // 1 Eh 是多少 eV、多少 kcal/mol
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lg = Math.log10, e10 = (v) => 10 ** v;
  const pc = (v, d = 1) => `${(100 * v).toFixed(d).replace('-', '−')} %`;
  const memo = (() => { const m = new Map(); return (key, make) => { if (!m.has(key)) { if (m.size > 60) m.clear(); m.set(key, make()); } return m.get(key); }; })();
  const yes = (t) => `<span class="nwf-ok">${t}</span>`, no = (t) => `<span class="nwf-no">${t}</span>`;
  // 10 的 v 次方（v 可以是小数，也可以大到几百）：整数写成 10³⁰，否则写成 1.4 × 10⁵⁰
  const ten = (v) => { const k = Math.floor(v + 1e-9), m = 10 ** (v - k); return Math.abs(m - 1) < 0.005 ? `10${sup(k)}` : m >= 9.95 ? `10${sup(k + 1)}` : `${m.toFixed(1)} × 10${sup(k)}`; };
  // 平均值和误差写在一起：−2.8903(12)
  const withErr = (v, e) => { if (!Number.isFinite(v)) return '—'; if (!(e > 0)) return fix(v, 6); const d = clamp(Math.ceil(-lg(e)) + 1, 0, 7); return `${fix(v, d)}(${Math.round(e * 10 ** d)})`; };
  // 分批热身：第一次画的时候不等用户按播放，每帧做一点，做完为止
  const warm = (s, work) => { if (s.warm > 0) { s.warm -= 1; work(); if (s.warm > 0) s.redraw?.(); } };
  // 懒加载 Web Worker 客户端：按通道只保留最新请求，丢弃过期响应；无 Worker 或加载失败时退回同步计算
  const workerClient = (() => {
    let w = null, broken = false, seq = 0, sidSeq = 0;
    const pending = new Map(), lanes = new Map();
    const failAll = () => {
      broken = true;
      if (w) { try { w.terminate(); } catch { /* ignore */ } w = null; }
      for (const [, p] of pending) p.reject(new Error('worker'));
      pending.clear();
    };
    const ensure = () => {
      if (broken || typeof Worker === 'undefined') return null;
      if (w) return w;
      try { w = new Worker('nwf-worker.js'); } catch { broken = true; return null; }
      w.onmessage = (ev) => {
        const d = ev.data || {}, p = pending.get(d.id);
        if (!p) return;
        pending.delete(d.id);
        if (d.type === 'done') p.resolve(d);
        else p.reject(new Error(d.message || 'worker'));
      };
      w.onerror = () => failAll();
      return w;
    };
    const active = () => !broken && typeof Worker !== 'undefined';
    const call = (job, payload = {}) => {
      const inst = ensure();
      if (!inst) return Promise.reject(new Error('unavailable'));
      const id = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try { inst.postMessage({ id, job, ...payload }); }
        catch (err) { pending.delete(id); failAll(); reject(err); }
      });
    };
    const send = (job, payload = {}) => {
      if (!w || broken) return;
      try { w.postMessage({ id: ++seq, job, ...payload }); } catch { /* ignore */ }
    };
    const laneOf = (key) => {
      if (!lanes.has(key)) lanes.set(key, { gen: 0, busy: false, queued: null });
      return lanes.get(key);
    };
    const pump = (lane) => {
      const req = lane.queued;
      if (!req || lane.busy) return;
      lane.queued = null;
      lane.busy = true;
      call(req.job, req.payload).then(
        (res) => {
          lane.busy = false;
          if (req.gen === lane.gen) req.onDone(res);
          pump(lane);
        },
        (err) => {
          lane.busy = false;
          if (req.gen === lane.gen) req.onError?.(err);
          if (active()) pump(lane);
          else lane.queued = null;
        },
      );
    };
    const latest = (key, job, payload, onDone, onError) => {
      const lane = laneOf(key);
      const gen = ++lane.gen;
      lane.queued = { job, payload, gen, onDone, onError };
      pump(lane);
      return gen;
    };
    const cancel = (key) => {
      const lane = lanes.get(key);
      if (!lane) return;
      lane.gen++;
      lane.queued = null;
    };
    const nextSid = () => ++sidSeq;
    return { active, call, send, latest, cancel, nextSid };
  })();
  // 颜色变量 → [r, g, b]（让画布自己去认颜色）
  const rgb = (ctx, col) => { const old = ctx.fillStyle; ctx.fillStyle = '#000'; ctx.fillStyle = col; const t = String(ctx.fillStyle); ctx.fillStyle = old; if (t[0] === '#') return [1, 3, 5].map((i) => parseInt(t.slice(i, i + 2), 16)); return (t.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number); };
  // 把 nx × ny 的数组（按行存，第 0 行在最下面）画成一块平滑的色图；paint(v) 返回 [r, g, b, 不透明度 0–1]
  function heat(ctx, x, y, w, h, f, nx, ny, paint) {
    const off = document.createElement('canvas'); off.width = nx; off.height = ny;
    const o = off.getContext('2d'), im = o.createImageData(nx, ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const p = paint(f[(ny - 1 - j) * nx + i], i, ny - 1 - j), k = 4 * (j * nx + i); im.data[k] = p[0]; im.data[k + 1] = p[1]; im.data[k + 2] = p[2]; im.data[k + 3] = 255 * p[3]; }
    o.putImageData(im, 0, 0); ctx.imageSmoothingEnabled = true; ctx.drawImage(off, x, y, w, h);
  }
  // 一段段等值线画到同一块区域里
  function strokeIso(ctx, seg, x, y, w, h, nx, ny, color, width = 2, dash = []) {
    const X = (i) => x + ((i + 0.5) / nx) * w, Y = (j) => y + h - ((j + 0.5) / ny) * h;
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.lineCap = 'round'; ctx.beginPath();
    for (const [a, b, c, d] of seg) { ctx.moveTo(X(a), Y(b)); ctx.lineTo(X(c), Y(d)); }
    ctx.stroke(); ctx.setLineDash([]); ctx.lineCap = 'butt';
  }
  // 符号图：正的金色、负的蓝色，越深 |ψ| 越大
  function signMap(ctx, x, y, side, f, n, c) {
    let m = 1e-300; for (const v of f) m = Math.max(m, Math.abs(v));
    const g = rgb(ctx, c.gold), b = rgb(ctx, c.info);
    heat(ctx, x, y, side, side, f, n, n, (v) => { const q = v > 0 ? g : b; return [q[0], q[1], q[2], 0.14 + 0.72 * (Math.abs(v) / m) ** 0.45]; });
    ctx.strokeStyle = c.line; ctx.lineWidth = 1; ctx.strokeRect(x, y, side, side);
  }
  // 过给定点的自然三次样条，只用来把算出来的少数几个点连得光滑
  function spline(xs, ys, m = 160) {
    const n = xs.length; if (n < 3) return { xs, ys };
    const d = new Float64Array(n), q = new Float64Array(n), z = new Float64Array(n);
    for (let i = 1; i < n - 1; i++) { const a = xs[i] - xs[i - 1], b = xs[i + 1] - xs[i], w = 2 * (a + b) - a * q[i - 1]; q[i] = b / w; d[i] = (6 * ((ys[i + 1] - ys[i]) / b - (ys[i] - ys[i - 1]) / a) - a * d[i - 1]) / w; }
    for (let i = n - 2; i > 0; i--) z[i] = d[i] - q[i] * z[i + 1];
    const X = lin(xs[0], xs[n - 1], m); let k = 0;
    return { xs: X, ys: X.map((x) => { while (k < n - 2 && x > xs[k + 1]) k++; const h = xs[k + 1] - xs[k], t = (x - xs[k]) / h, u = 1 - t; return u * ys[k] + t * ys[k + 1] + (h * h / 6) * ((u ** 3 - u) * z[k] + (t ** 3 - t) * z[k + 1]); }) };
  }
  function ball(ctx, x, y, r, c, txt, on = false, fill) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * PI); ctx.fillStyle = fill || (on ? c.ink : c.surface); ctx.fill(); ctx.strokeStyle = c.ink; ctx.lineWidth = on ? 2.4 : 1.6; ctx.stroke();
    if (txt) { ctx.fillStyle = on ? c.surface : c.ink; ctx.font = font(11, 700); ctx.textAlign = 'center'; ctx.fillText(txt, x, y + 4); }
  }

  // ── 1. 指数墙 ─────────────────────────────────────────────────────
  const EARTH = lg(M.earthAtoms()), TB = lg(1e12 / 8); // 地球的原子数；一块 1 TB 硬盘能存多少个 8 字节的数
  const MOL = [['H₂', 2, 2], ['H₂O', 10, 3], ['C₆H₆', 42, 12], ['C₈H₁₀N₄O₂', 102, 24]];
  const atomsOf = (N) => { const m = MOL.find((x) => x[1] === N); return m ? m[2] : Math.max(1, Math.round((3 * N) / 8)); };
  DEMOS.wall = {
    title: L('把波函数存成一张表：第几个电子的时候，表格里的数比地球上的原子还多', 'Storing the wavefunction as a table: at which electron does it need more numbers than the Earth has atoms?'), kind: 'exact',
    intro: L('最老实的办法是把波函数存在网格上：每个电子有 x、y、z 三个坐标，每个坐标取 G 个点，N 个电子就要存 G³ᴺ 个数。先看默认的水分子：十个电子，每个坐标只取十个点（粗得可笑），已经要 10³⁰ 个数。把 N 往右拖，到第 17 个电子就超过了整个地球的原子数。再看底下那条几乎躺平的绿线：一个 FermiNet 网络（第六章）的参数个数，从水分子到一百个电子只涨到 2.2 到 2.5 倍（看有几个原子）。能不能用一百万个数代替 10³⁰⁰ 个，就是这个栏目要讲的事。', 'The most literal way is to store the wavefunction on a grid: each electron has three coordinates x, y, z, each coordinate gets G points, and N electrons need G³ᴺ numbers. Start with the default, a water molecule: ten electrons and a laughably coarse ten points per coordinate already need 10³⁰ numbers. Drag N to the right: at the 17th electron the table passes the number of atoms in the whole Earth. Now look at the green line that hardly rises: the number of parameters of a FermiNet network (chapter 6), which grows only 2.2 to 2.5 times from water to a hundred electrons, depending on the number of atoms. Whether a million numbers can stand in for 10³⁰⁰ is what this section is about.'),
    ctl: [['N', L('电子数 N', 'Number of electrons N'), 1, 110, 1, 10, (v) => String(v)], ['G', L('每个坐标取几个点 G', 'Points per coordinate G'), 2, 100, 1, 10, (v) => String(v)]],
    chk: [['as', L('用上反对称性：交换同自旋电子只差一个负号，只存一次', 'Use antisymmetry: swapping same-spin electrons only flips the sign, so store it once'), false]],
    btn: [[L('氢分子（2）', 'Hydrogen (2)'), { N: 2 }], [L('水（10）', 'Water (10)'), { N: 10 }], [L('苯（42）', 'Benzene (42)'), { N: 42 }], [L('咖啡因（102）', 'Caffeine (102)'), { N: 102 }], [L('每轴只取 2 个点', 'Only 2 points per axis'), { G: 2 }]],
    figs: [[0.56, L('要存多少个数（对数坐标）：红线是网格，绿线是 FermiNet 的参数个数；横虚线是一块 1 TB 硬盘和整个地球的原子数。', 'How many numbers to store (log scale): red is the grid, green the parameter count of FermiNet; dashed lines mark a 1 TB disk and the number of atoms in the Earth.')], ['html']],
    note: L('网格：G³ᴺ。用上反对称性之后，独立的数正好是 C(G³, N↑) × C(G³, N↓)，和用 G³ 个轨道做全组态相互作用（full CI）的行列式个数是同一个式子：省下一个 N↑! N↓!，墙往右挪一点，还是指数。FermiNet 的参数按 Pfau 等 2020 年论文的表 4 逐层数出来（4 层，宽 256 和 32，16 个行列式），和 Psiformer 论文（von Glehn 等 2023 年）表 7 列出的 11 个分子一个不差；没有指定分子时按碳氢链估原子数（3N/8）。地球的原子数约 1.4 × 10⁵⁰，由地球的质量（5.97 × 10²⁴ kg）和整体元素组成算出，两样都取自 Wang、Lineweaver、Ireland 2018 年的论文。注意：参数少只说明存得下，不说明一定准，也不说明便宜；代价在第十章。', 'Grid: G³ᴺ. With antisymmetry the number of independent values is exactly C(G³, N↑) × C(G³, N↓), the same expression as the number of determinants in a full configuration interaction (full CI) with G³ orbitals: it saves a factor N↑! N↓!, moves the wall a little to the right, and is still exponential. FermiNet’s parameters are counted layer by layer from Table 4 of Pfau et al. (2020) (4 layers, widths 256 and 32, 16 determinants) and agree exactly with all 11 molecules in Table 7 of the Psiformer paper (von Glehn et al., 2023); for an unspecified molecule the number of atoms is taken from a hydrocarbon chain (3N/8). The Earth’s atoms, about 1.4 × 10⁵⁰, follow from its mass (5.97 × 10²⁴ kg) and bulk composition, both taken from Wang, Lineweaver and Ireland (2018). Few parameters only means it fits in memory; it does not mean it is accurate, or cheap. The cost is the subject of chapter 10.'),
    draw(s, [cv, tb], c) {
      const count = (N) => (s.as ? M.lgGridFermi(N, s.G) : M.lgGrid(N, s.G)), net = (N) => lg(M.ferminetParams(atomsOf(N), N)), cur = count(s.N), Ns = lin(1, 110, 110);
      const top = clamp(Math.ceil((cur * 1.25) / 20) * 20, 80, 700), narrow = cv.clientWidth < 420;
      plot(cv, { x: [0, 110], y: [0, top], xl: L('电子数 N', 'number of electrons N'), yl: L('要存多少个数', 'numbers to store'), yf: (t) => (t === 0 ? '1' : `10${sup(t)}`),
        series: [{ xs: Ns, ys: Ns.map(count), color: c.danger, width: 2.6, label: s.as ? L('网格（反对称）', 'grid (antisymmetric)') : L('网格 G³ᴺ', 'grid G³ᴺ') }, { xs: Ns, ys: Ns.map(net), color: c.accent, width: 2.6, label: L('FermiNet 参数', narrow ? 'FermiNet' : 'FermiNet parameters') }],
        hmarks: [{ y: EARTH, color: c.gold }, { y: TB, color: c.muted }], marks: [{ x: s.N, y: cur, color: c.danger }, { x: s.N, y: net(s.N), color: c.accent }],
        texts: [{ x: 109, y: EARTH, dy: -6, s: L('地球的全部原子', 'all atoms in the Earth'), color: c.gold, align: 'right' }, { x: 109, y: TB, dy: -5, s: L('一块 1 TB 硬盘', 'one 1 TB disk'), color: c.muted, align: 'right' }] });
      tb.innerHTML = K.table([L('分子', 'Molecule'), L('电子', 'Electrons'), L('网格', 'Grid'), narrow ? L('参数', 'Params') : L('FermiNet 参数', 'FermiNet parameters')], MOL.map(([f, n, a]) => [f, String(n), ten(count(n)), M.ferminetParams(a, n).toLocaleString('en-GB').replace(/,/g, ' ')]), MOL.findIndex((m) => m[1] === s.N)).replace('chm-table', 'chm-table nwf-tbl');
      let wall = 1; while (count(wall) <= EARTH && wall < 5000) wall++;
      return [[L('网格要存', 'The grid needs'), `${ten(cur)} ${L('个数', 'numbers')}`, true], [L('装满多少块 1 TB 硬盘', '1 TB disks to fill'), cur < TB ? L('一块就够', 'one is enough') : ten(cur - TB)], [L('和地球的原子数比', 'Compared with the Earth’s atoms'), cur > EARTH ? no(L(`是它的 ${ten(cur - EARTH)} 倍`, `${ten(cur - EARTH)} times as many`)) : yes(L('还没超过', 'still fewer'))], [L('撞墙的是第几个电子', 'Passes the Earth at electron number'), String(wall)], [L('FermiNet 的参数', 'FermiNet parameters'), `${M.ferminetParams(atomsOf(s.N), s.N).toLocaleString('en-GB').replace(/,/g, ' ')}`]];
    },
  };

  // ── 2. Metropolis 游走 ───────────────────────────────────────────
  const A0 = 0.8, SGRID = lin(-1.1, 0.75, 20); // 试探函数 e^{−0.8 r}；步长（以 1/α 为单位）的对数格点
  const walkExact = (k) => memo(`rc${k}`, () => M.radialChain(e10(SGRID[k]), SGRID[k] < -0.55 ? 170 : 120));
  const WALK_MAX = 24000, playing = (s) => performance.now() - (s.tk || -1e9) < 500; // 正在播放时不做热身，好让人看见走子散开
  const walkFresh = (s) => { s.seed = s.seed || 1; s.st = M.walkInit({ W: 100, alpha: A0, step: e10(s.ls), seed: s.seed, start: [3.4, 0, 0] }); s.pre = 30; s.trail = []; s.h = new Float64Array(64); s.run = []; s.b = null; s.warm = playing(s) ? 0 : 12; walkGo(s, 1); };
  const walkGo = (s, n) => { const st = s.st; for (let i = 0; i < n; i++) { const rec = s.pre <= 0; M.walkStep(st, rec); s.pre--; if (rec) for (let w = 0; w < st.W; w++) { const r = Math.sqrt(st.x[3 * w] ** 2 + st.x[3 * w + 1] ** 2 + st.x[3 * w + 2] ** 2), b = Math.floor(r * 8); if (b < 64) s.h[b]++; } s.trail.push([st.x[0], st.x[1]]); } if (s.trail.length > 60) s.trail.splice(0, s.trail.length - 60); if (st.series.length < 2) return; s.b = M.blocking(st.series); s.run.push([st.n, s.b.mean, s.b.err, s.b.naive]); if (s.run.length > 400) s.run = s.run.filter((_, i) => i % 2 === 0 || i > 380); };
  DEMOS.walk = {
    title: L('Metropolis 随机走动：步子迈多大合适，误差棒什么时候才老实', 'A Metropolis random walk: how big a step to take, and when the error bar tells the truth'), kind: 'exact',
    intro: L('一百个走子，每个都是电子的一个可能位置，从同一点出发。每一步随机挪一下：挪到概率更大的地方就接受，挪到概率小的地方按比例碰运气。谁也没有告诉它们 |ψ|² 归一化是多少，它们自己就散成了 1s 云的形状。看过默认的步长之后，按“步子太小”和“步子太大”：太小，几乎步步接受，可是半天走不远；太大，几乎次次被拒，原地踏步。两种情形里前后的样本都很像，直接用 σ/√n 当误差就是自欺欺人：图三里蓝色的窄带是这个天真的误差，金色的宽带是分块之后的老实误差。', 'A hundred walkers, each one a possible position of the electron, start from the same point. At every step each tries a random move: a move to higher probability is accepted, a move to lower probability is accepted with odds equal to the ratio. Nobody told them how |ψ|² is normalised, yet they spread out into the shape of the 1s cloud by themselves. After the default step size, press “Steps too small” and “Steps too big”: too small and almost every move is accepted but nobody gets anywhere; too big and almost every move is refused and everybody marks time. Either way successive samples look alike, and quoting σ/√n as the error is fooling yourself: in the third figure the narrow blue band is that naive error, the wide gold band the honest one from blocking.'),
    ctl: [['ls', L('步长（每个坐标的标准差）', 'Step size (standard deviation per coordinate)'), -1, 0.84, 0.01, -0.12, (v) => `${fix(e10(v), 2)} a₀`]],
    btn: [[L('步子太小', 'Steps too small'), { ls: -1 }], [L('合适', 'About right'), { ls: -0.12 }], [L('步子太大', 'Steps too big'), { ls: 0.75 }]],
    act: [[L('换一批走子', 'New walkers'), (s) => { s.seed = (s.seed || 1) + 1; walkFresh(s); }], [L('丢掉热身的部分', 'Discard the warm-up'), (s) => { s.st.series = []; s.st.n = 0; s.st.acc = 0; s.st.tot = 0; s.h.fill(0); s.run = []; s.pre = 0; s.warm = playing(s) ? 0 : 12; walkGo(s, 8); }]],
    state: () => ({ seed: 1, trail: [], warm: 0 }), autoplay: true, fps: 15,
    changed(s) { walkFresh(s); },
    tick(s) { s.tk = performance.now(); if (s.st.n >= WALK_MAX) walkFresh(s); walkGo(s, s.pre > 0 ? 2 : s.st.n < 200 ? 6 : 30); return s.st.n < WALK_MAX; },
    figs: [[0.6, L('走子的位置（投影到 xy 平面，单位 a₀）。红点是原子核，金色折线是其中一个走子最近的 60 步。', 'Positions of the walkers (projected on the xy plane, in a₀). The red dot is the nucleus; the gold line is the last 60 steps of one walker.')], [0.4, L('走子离核的距离：柱子是走出来的分布，绿线是精确的 4α³r²e^(−2αr)。', 'Distance from the nucleus: the bars are what the walkers did, the green line the exact 4α³r²e^(−2αr).')], [0.42, L('能量的累计平均，减去精确值 −0.48 Eh：中间的细线是平均值，金色的宽带是分块误差，蓝色的窄带是假装样本互相独立时的误差。', 'Running average of the energy, minus the exact −0.48 Eh: the thin line is the mean, the wide gold band the blocking error, the narrow blue band the error if you pretend the samples are independent.')], [0.4, L('自相关时间 T_c（走多少步才算得到一个新样本）随步长变化：曲线由转移矩阵精确算出，没有抽样；红点是这一次走出来的。最低点就是最省力的步长。', 'Autocorrelation time T_c (how many steps buy one new sample) against step size: the curve is computed exactly from the transition matrix, with no sampling; the red dot is measured from this run. The bottom of the curve is the most economical step.')]],
    note: L('试探函数故意选得不太准：ψ = e^(−0.8r)，氢原子的精确基态是 e^(−r)；这样局域能量 E_L = −α²/2 + (α − 1)/r 才会起伏，精确的平均是 α²/2 − α = −0.48 Eh，方差是 α²(1 − α)²。提议是各向同性的正态分布，接受率 min(1, |ψ(r′)/ψ(r)|²)。误差：相邻样本两两合并（Flyvbjerg 和 Petersen 1989 年的分块法），合并后的误差升到走平为止，用 Lee 等 2011 年的判据挑出平台；块长还占到样本总数的五十分之一以上时，读数会注明“还没走平”。平均值的方差是 T_c σ²/n，T_c 是走多少步才算一个新样本，互相独立时 T_c = 1。目标分布和提议都是球对称的，所以离核的距离自己是一条马尔可夫链，T_c 能从一个 120–170 维的线性方程组解出来。所有走子从 r = 3.4 a₀ 的同一点出发，头 30 步当作热身，不计入平均；步子很小时 30 步远远不够，平均值会带着起点的痕迹，可以按“丢掉热身的部分”。红点常常落在曲线下面：走子偶尔会贴着核卡住很多步，这种少见的长停顿没碰上几次之前，T_c 会被低估，误差棒也跟着偏小。', 'The trial function is deliberately not quite right: ψ = e^(−0.8r), whereas hydrogen’s exact ground state is e^(−r). That makes the local energy E_L = −α²/2 + (α − 1)/r fluctuate; its exact mean is α²/2 − α = −0.48 Eh and its variance α²(1 − α)². Proposals are isotropic Gaussians, accepted with probability min(1, |ψ(r′)/ψ(r)|²). Error bar: neighbouring samples are merged in pairs again and again (the blocking method of Flyvbjerg and Petersen, 1989) until the error stops rising; the plateau is picked by the criterion of Lee et al. (2011), and the readout says “no plateau yet” while the chosen block is still longer than a fiftieth of the run. The variance of the mean is T_c σ²/n, where T_c is the number of steps that buy one new sample (1 if the samples are independent). Target and proposal are both spherically symmetric, so the distance from the nucleus is a Markov chain by itself and T_c follows from a linear system of size 120–170. All walkers start from one point at r = 3.4 a₀; the first 30 steps count as warm-up and are left out of the average. With tiny steps 30 are nowhere near enough and the average still remembers the starting point; “Discard the warm-up” throws that part away. The red dot often sits below the curve: now and then a walker gets stuck next to the nucleus for many steps, and until a few of these rare long stops have been seen, T_c is underestimated and the error bar with it.'),
    draw(s, [cv, hv, ev, tv], c) {
      warm(s, () => walkGo(s, 40));
      const st = s.st, { ctx, w, h } = fit(cv), sc = Math.min(w / 13, h / 8.6), X = (x) => w / 2 + x * sc, Y = (y) => h / 2 - y * sc;
      ctx.strokeStyle = c.line; ctx.lineWidth = 1; ctx.fillStyle = c.muted; ctx.font = font(11); ctx.textAlign = 'center';
      for (const r of [1, 2, 4]) { ctx.beginPath(); ctx.arc(X(0), Y(0), r * sc, 0, 2 * PI); ctx.stroke(); ctx.fillText(`${r} a₀`, X(0.707 * r) + 12, Y(-0.707 * r) + 12); }
      ctx.strokeStyle = c.gold; ctx.lineWidth = 1.6; ctx.globalAlpha = 0.9; ctx.beginPath(); s.trail.forEach(([x, y], i) => { if (i) ctx.lineTo(X(x), Y(y)); else ctx.moveTo(X(x), Y(y)); }); ctx.stroke(); ctx.globalAlpha = 1;
      ctx.fillStyle = c.accent; ctx.globalAlpha = 0.75; for (let i = 0; i < st.W; i++) { ctx.beginPath(); ctx.arc(X(st.x[3 * i]), Y(st.x[3 * i + 1]), 2.6, 0, 2 * PI); ctx.fill(); } ctx.globalAlpha = 1;
      ball(ctx, X(st.x[0]), Y(st.x[1]), 5, c, '', false, c.gold); ctx.fillStyle = c.danger; ctx.beginPath(); ctx.arc(X(0), Y(0), 4.5, 0, 2 * PI); ctx.fill();
      let nh = 0; for (const v of s.h) nh += v; const rs = lin(0, 8, 200), hx = Array.from(s.h, (_, i) => (i + 0.5) / 8);
      plot(hv, { x: [0, 8], y: [0, 0.62], xl: L('离核的距离 r（a₀）', 'distance from the nucleus r (a₀)'), yl: L('概率密度', 'probability density'), series: [{ xs: hx, ys: Array.from(s.h, (v) => (v * 8) / Math.max(nh, 1)), bars: 1 / 8, color: c.gold, alpha: 0.55, base: 0 }, { xs: rs, ys: rs.map((r) => M.hRadial(r, A0)), color: c.accent, width: 2.4 }] });
      const R = s.run, b = s.b, Ex = M.hE(A0), last = R[R.length - 1] || [1, Ex, 0.02, 0.01], half = clamp(Math.max(6000 * last[2], 1300 * Math.abs(last[1] - Ex)), 4, 160), nmax = Math.max(400, last[0]), dE = (v) => (v - Ex) * 1000;
      plot(ev, { x: [0, nmax], y: [-half, half], xl: L('走了多少步（每步 100 个样本）', 'steps taken (100 samples each)'), yl: L('离精确值（mEh）', 'off by (mEh)'), hmarks: [{ y: 0, color: c.accent }],
        after({ ctx: g, X: U, Y: V }) { for (const [k, col, a] of [[2, c.gold, 0.32], [3, c.info, 0.75]]) { g.fillStyle = col; g.globalAlpha = a; g.beginPath(); R.forEach((r, i) => { const y = V(dE(r[1] + r[k])); if (i) g.lineTo(U(r[0]), y); else g.moveTo(U(r[0]), y); }); for (let i = R.length - 1; i >= 0; i--) g.lineTo(U(R[i][0]), V(dE(R[i][1] - R[i][k]))); g.closePath(); g.fill(); } g.globalAlpha = 1; g.strokeStyle = c.ink; g.lineWidth = 1.6; g.beginPath(); R.forEach((r, i) => { if (i) g.lineTo(U(r[0]), V(dE(r[1]))); else g.moveTo(U(r[0]), V(dE(r[1]))); }); g.stroke(); } });
      // 精确的 T_c(步长)：每帧补一个点
      s.ex ||= []; if (s.ex.length < SGRID.length) { s.ex.push(walkExact(s.ex.length)); if (s.ex.length < SGRID.length) s.redraw?.(); }
      const me = memo(`rcs${s.ls}`, () => M.radialChain(e10(s.ls) * A0, s.ls + lg(A0) < -0.55 ? 170 : 120)), ac = st.series.length > 60 ? M.autocorr(st.series.slice(-4000), 300) : { tau: NaN }, xs = s.ex.map((_, i) => e10(SGRID[i]) / A0);
      plot(tv, { logx: true, logy: true, x: [-1.05, 0.9], y: [0, 3], xt: [-1, -0.699, -0.301, 0, 0.301, 0.699], xf: (t) => String(Number(e10(t).toPrecision(1))), xl: L('步长（a₀）', 'step size (a₀)'), yl: L('几步得一个新样本', 'steps per new sample'), series: [{ xs, ys: s.ex.map((e) => 2 * e.tau), color: c.accent, width: 2.4 }], marks: [{ x: e10(s.ls), y: Number.isFinite(ac.tau) ? 2 * ac.tau : undefined, color: c.danger }] });
      const z = b ? Math.abs(b.mean - Ex) / (b.err || 1) : NaN;
      return [[L('接受率：实测 / 精确', 'Acceptance: measured / exact'), `${st.tot ? pc(st.acc / st.tot, 0) : '—'} / ${pc(me.acc, 0)}`], [L('能量（老实的误差）', 'Energy (honest error)'), b ? `${withErr(b.mean, b.err)} Eh` : '—', true], [L('天真的误差 σ/√n', 'Naive error σ/√n'), b ? `${fmt(b.naive, 2)} Eh` : '—'], [L('分块后的误差', 'Error from blocking'), b ? `${fmt(b.err, 2)} Eh${b.settled ? '' : L('（还没走平）', ' (no plateau yet)')}` : '—'], [L('差了几个误差棒', 'Off by how many error bars'), z > 3 ? no(fix(z, 1)) : fix(z, 1)], [L('T_c：实测 / 精确', 'T_c: measured / exact'), `${fmt(2 * ac.tau, 2)} / ${fmt(2 * me.tau, 3)} ${L('步', 'steps')}`], [L('相当于独立样本', 'Independent samples'), Math.floor((st.n * st.W) / (2 * me.tau)).toLocaleString('en-GB').replace(/,/g, ' ')]];
    },
  };

  // ── 3. 零方差 ─────────────────────────────────────────────────────
  const AS = lin(0.45, 1.75, 14);
  DEMOS.zero = {
    title: L('零方差：波函数猜对了，每一个样本都给出同一个能量', 'Zero variance: guess the wavefunction right and every single sample gives the same energy'), kind: 'exact',
    intro: L('氢原子的试探函数 e^(−αr) 只有一个旋钮 α。每抽一个位置，就能算出那里的“局域能量” E_L。把 α 从 0.8 拖向 1：能量降到 −½，方差同时掉到零，最下面的直方图缩成一根线，误差棒也没有了。关键在于：方差是你手里的样本自己告诉你的，不用知道正确答案。图一里金色的带是 E ± σ，里面一定有一个真实的能级（Weinstein 1934）；蓝色虚线是 Temple 1928 年给出的下界，真正的基态能量被夹在它和绿线之间。', 'The trial function e^(−αr) for hydrogen has a single knob, α. Each sampled position gives a “local energy” E_L. Drag α from 0.8 towards 1: the energy drops to −½, the variance falls to zero at the same time, the histogram at the bottom shrinks to a single line and the error bars vanish. The point is that your own samples tell you the variance; you do not need to know the right answer. In the first figure the gold band is E ± σ, which must contain a true energy level (Weinstein, 1934); the blue dashed line is Temple’s lower bound of 1928, so the true ground-state energy is caught between it and the green line.'),
    ctl: [['a', L('旋钮 α（1/a₀）', 'Knob α (1/a₀)'), 0.4, 1.8, 0.01, 0.8, (v) => v.toFixed(2)], ['ln', L('每个点抽多少个样本', 'Samples per point'), 1.5, 4.5, 0.1, 3, (v) => Math.round(e10(v)).toLocaleString('en-GB').replace(/,/g, ' ')]],
    btn: [[L('云太胖（α = 0.6）', 'Cloud too large (α = 0.6)'), { a: 0.6 }], [L('正好（α = 1）', 'Just right (α = 1)'), { a: 1 }], [L('云太瘦（α = 1.5）', 'Cloud too small (α = 1.5)'), { a: 1.5 }]],
    act: [[L('再抽一批', 'Draw another batch'), (s) => { s.seed = (s.seed || 1) + 1; }]],
    state: () => ({ seed: 1 }),
    figs: [[0.5, L('能量：绿线是精确的 α²/2 − α，带误差棒的点是蒙特卡洛；金色的带是 E ± σ，蓝色虚线是 Temple 下界。', 'Energy: the green line is the exact α²/2 − α, points with error bars are Monte Carlo; the gold band is E ± σ, the blue dashed line Temple’s lower bound.')], [0.36, L('局域能量的方差：绿线是精确的 α²(α − 1)²，点是抽样得到的。', 'Variance of the local energy: the green line is the exact α²(α − 1)², the points are sampled.')], [0.4, L('当前 α 下局域能量的分布：柱子是抽样，绿线是精确的概率密度，红线是平均值。', 'Distribution of the local energy at the current α: bars are samples, the green line the exact density, the red line the mean.')]],
    note: L('E_L = −α²/2 + (α − 1)/r。样本直接从 |ψ|² 抽（r 服从 Γ(3) 分布），互相独立，误差就是 σ/√n。Weinstein 的说法对任何波函数成立：区间 [E − σ, E + σ] 里至少有一个本征值，但没说是哪一个。Temple 的下界 E₀ ≥ E − σ²/(E₁ − E) 还要知道第一个同对称性激发态的能量 E₁（这里是 2s 的 −1/8 Eh），而且要求 E < E₁。在 α = 1 附近 E − E₀ = (α − 1)²/2，方差是 α²(α − 1)²：两个都是二阶小量，所以能量误差和方差近似成正比，这一章后面讲的方差外推就靠这一点。直方图有一条很长的尾巴：α ≠ 1 时波函数不满足核处的尖点条件（第四章），E_L 在 r → 0 时发散，方差有限，四阶矩却是无穷大，所以“方差的误差棒”自己也不可靠。', 'E_L = −α²/2 + (α − 1)/r. Samples are drawn directly from |ψ|² (r follows a Γ(3) distribution), so they are independent and the error is simply σ/√n. Weinstein’s statement holds for any wavefunction: at least one eigenvalue lies in [E − σ, E + σ], though it does not say which. Temple’s bound E₀ ≥ E − σ²/(E₁ − E) also needs the energy E₁ of the first excited state of the same symmetry (here 2s, −1/8 Eh) and requires E < E₁. Near α = 1, E − E₀ = (α − 1)²/2 and the variance is α²(α − 1)²: both are second-order small, so energy error and variance are roughly proportional, which is what the variance extrapolation described later in this chapter relies on. The histogram has a very long tail: for α ≠ 1 the function violates the cusp condition at the nucleus (chapter 4) and E_L diverges as r → 0; the variance is finite but the fourth moment is infinite, so the “error bar of the variance” is itself unreliable.'),
    draw(s, [ev, vv, hv], c) {
      const n = Math.round(e10(s.ln)), pts = memo(`hz${n}|${s.seed}`, () => AS.map((a, k) => { const r = M.hMC(a, n, 100 * s.seed + k); return [a, r.mean, r.err, r.var]; }));
      const as = lin(0.4, 1.8, 141), E = as.map(M.hE), sd = as.map((a) => Math.sqrt(M.hVar(a))), a = s.a, e0 = M.hE(a), v0 = M.hVar(a), s0 = Math.sqrt(v0);
      const bars = ({ ctx: g, X, Y }) => { g.strokeStyle = c.ink; g.fillStyle = c.ink; g.lineWidth = 1.5; for (const [x, m, er] of pts) { g.beginPath(); g.moveTo(X(x), Y(m - er)); g.lineTo(X(x), Y(m + er)); g.stroke(); g.beginPath(); g.arc(X(x), Y(m), 2.8, 0, 2 * PI); g.fill(); } };
      plot(ev, { x: [0.4, 1.8], y: [-0.85, 0.1], xl: 'α', yl: 'E (Eh)', yf: (t) => fix(t, 1).replace('−0.0', '0'), series: [{ xs: as, ys: E, color: c.accent, width: 2.4, label: L('精确的 E(α)', 'exact E(α)') }, { xs: as, ys: as.map((x) => { const t = M.temple(M.hE(x), M.hVar(x), -0.125); return t < -0.9 ? NaN : t; }), color: c.info, dash: [5, 4], label: L('Temple 下界', 'Temple bound') }], hmarks: [{ y: -0.5, color: c.muted }], marks: [{ x: a, y: e0, color: c.danger }],
        after(o) { const g = o.ctx; g.fillStyle = c.gold; g.globalAlpha = 0.22; g.beginPath(); as.forEach((x, i) => { const y = o.Y(E[i] + sd[i]); if (i) g.lineTo(o.X(x), y); else g.moveTo(o.X(x), y); }); for (let i = as.length - 1; i >= 0; i--) g.lineTo(o.X(as[i]), o.Y(E[i] - sd[i])); g.closePath(); g.fill(); g.globalAlpha = 1; bars(o); } });
      plot(vv, { x: [0.4, 1.8], y: [0, 0.5], xl: 'α', yl: 'σ² (Eh²)', series: [{ xs: as, ys: as.map(M.hVar), color: c.accent, width: 2.4 }, { xs: pts.map((p) => p[0]), ys: pts.map((p) => p[3]), dots: 3, color: c.ink }], marks: [{ x: a, y: v0, color: c.danger }] });
      const m = memo(`hh${a}|${n}|${s.seed}`, () => M.hMC(a, Math.min(n, 20000), 900 + s.seed)), lo = -1.6, hi = 0.6, nb = 66, wd = (hi - lo) / nb, H = new Float64Array(nb); for (const e of m.e) { const b = Math.floor((e - lo) / wd); if (b >= 0 && b < nb) H[b]++; }
      const one = Math.abs(a - 1) < 1e-9, hx = Array.from(H, (_, i) => lo + (i + 0.5) * wd), hy = Array.from(H, (v) => v / m.e.length / wd), es = lin(lo, hi, 500), top = one ? 1 / wd : Math.max(1.5, ...hy, ...es.map((e) => M.hELdensity(e, a))) * 1.1;
      plot(hv, { x: [lo, hi], y: [0, top], xl: L('局域能量 E_L（Eh）', 'local energy E_L (Eh)'), yt: [], series: [{ xs: hx, ys: hy, bars: wd, base: 0, color: c.gold, alpha: 0.6 }, ...(one ? [] : [{ xs: es, ys: es.map((e) => M.hELdensity(e, a)), color: c.accent, width: 2 }])], marks: [{ x: e0, color: c.danger }], texts: one ? [{ x: -0.42, y: top * 0.8, s: L('全部样本都是 −0.5', 'every sample is −0.5'), color: c.ink }] : [] });
      return [[L('能量 E（精确）', 'Energy E (exact)'), `${fix(e0, 4)} Eh`], [L('抽样得到', 'From samples'), one ? '−0.500000(0) Eh' : `${withErr(m.mean, m.err)} Eh`, true], [L('局域能量的标准差 σ', 'Standard deviation σ of E_L'), `${fix(s0, 4)} Eh`, true], [L('真实能级一定在', 'A true level lies within'), one ? '−0.5' : `[${fix(e0 - s0, 3)}, ${fix(e0 + s0, 3)}] Eh`], [L('基态能量被夹在', 'The ground state is caught between'), one ? '−0.5' : `${fix(M.temple(e0, v0, -0.125), 3)} ${L('和', 'and')} ${fix(e0, 3)} Eh`], [L('其实离答案有多远', 'Actual distance from the answer'), `${fmt((e0 + 0.5) * 1000, 3)} mEh`]];
    },
  };

  // ── 4. 尖点 ───────────────────────────────────────────────────────
  // 滑杆 α 同时管三种轨道：高斯的指数取 0.2694 α²（α = 27/16 时正好是单个高斯函数的最优值 0.767）
  const heP = (s) => ({ orb: s.orb || 'slater', alpha: s.al, zeta: 0.2694 * s.al * s.al, jas: s.jas, b: 0.5, beta: s.be, c: s.c || 0 });
  DEMOS.cusp = {
    title: L('撞到一起的时候：局域能量会不会爆，看波函数有没有一个斜率刚好的尖', 'At the moment of collision: whether the local energy blows up depends on a kink of exactly the right slope'), kind: 'exact',
    intro: L('氦原子里，电子 1 沿一条直线走：在 x = 0 穿过原子核，再撞上停在旁边的电子 2。这两处势能都冲向无穷。只有波函数在那里有一个斜率刚好的尖，动能才会朝相反的方向冲向无穷，把它抵消掉，局域能量保持有限。这就是 Kato 1957 年证明的尖点条件。依次按 ① 到 ④，看图二里的两根尖刺怎样一根一根被抹平，再看读数：达到同样的精度，要的样本从两百多万降到不到四万。', 'In a helium atom, electron 1 moves along a straight line: it passes through the nucleus at x = 0 and then hits electron 2, which is parked nearby. The potential energy runs off to infinity at both places. Only if the wavefunction has a kink of exactly the right slope there does the kinetic energy run off the other way and cancel it, leaving the local energy finite. That is the cusp condition Kato proved in 1957. Press ① to ④ in order and watch the two spikes in the second figure disappear one by one; then read off how many samples the same precision needs: it falls from over two million to under forty thousand.'),
    sel: [['orb', L('轨道的形状', 'Shape of the orbital'), [['gauss', L('一个高斯函数 e^(−ζr²)', 'one Gaussian e^(−ζr²)')], ['g3', L('三个高斯函数（STO-3G 的做法）', 'three Gaussians (the STO-3G recipe)')], ['slater', L('Slater 函数 e^(−αr)', 'Slater function e^(−αr)')]], 'slater']],
    ctl: [['al', L('轨道的松紧 α（1/a₀）', 'Tightness of the orbital α (1/a₀)'), 1, 2.6, 0.01, 1.69, (v) => v.toFixed(2)], ['be', L('Jastrow 的射程参数 β（1/a₀）', 'Jastrow range parameter β (1/a₀)'), 0.05, 1.5, 0.01, 0.2, (v) => v.toFixed(2)], ['x2', L('电子 2 停在哪里（a₀）', 'Where electron 2 is parked (a₀)'), 0.3, 1.6, 0.01, 0.8, (v) => v.toFixed(2)]],
    chk: [['jas', L('乘上 Jastrow 因子 exp[½u/(1 + βu)]，u 是两个电子的距离', 'Multiply by a Jastrow factor exp[½u/(1 + βu)], u being the distance between the electrons'), false], ['parts', L('把动能和势能分开画', 'Draw kinetic and potential energy separately'), false]],
    btn: [[L('① 一个高斯函数：两处都错', '① One Gaussian: wrong at both'), { orb: 'gauss', al: 1.69, jas: false }], [L('② Slater 函数：核那边差一点', '② Slater: nearly right at the nucleus'), { orb: 'slater', al: 1.69, jas: false }], [L('③ α = 2：核那边对了', '③ α = 2: right at the nucleus'), { orb: 'slater', al: 2, jas: false }], [L('④ 加 Jastrow：两处都对', '④ Add the Jastrow: right at both'), { orb: 'slater', al: 2, jas: true, be: 0.2 }]],
    figs: [[0.36, L('波函数沿着这条线的样子（最高点定为 1）。红点标出原子核，蓝点标出电子 2。看两处的尖：高斯函数在核处是圆顶。', 'The wavefunction along the line (highest point set to 1). The red dot marks the nucleus, the blue dot electron 2. Look for the kinks: a Gaussian is round at the nucleus.')], [0.52, L('同一条线上的局域能量（金色）。灰虚线是氦的精确能量 −2.9037 Eh。精确的波函数处处等于它。', 'The local energy along the same line (gold). The grey dashed line is helium’s exact energy, −2.9037 Eh; for the exact wavefunction the two would coincide everywhere.')]],
    note: L('ψ = φ(r₁) φ(r₂) J(u)，电子 2 固定在 (x₂, 0, 0)，电子 1 在 x 轴上移动，局域能量用解析导数算。Kato 条件（对方向取平均）：电子碰到电荷为 Z 的核时 ∂ln ψ/∂r = −Z（氦是 −2）；两个自旋相反的电子碰到一起时 ∂ln ψ/∂u = ½（自旋相同时是 ¼）。Slater 函数的斜率就是 −α，所以 α = 2 才严格满足，可是能量最低的单个指数是 27/16 = 1.6875：先满足尖点，别的参数要跟着重调。高斯函数在核处斜率为零，再多几个也还是零，只是把错误挤到离核更近的地方；常见的量子化学基组都是高斯函数，拿去做量子蒙特卡洛之前通常要先修补核附近的形状。能量和标准差 σ 由三重数值积分得到，样本数按 (σ/ε)² 算，ε = 1 kcal/mol，假定样本互相独立。', 'ψ = φ(r₁) φ(r₂) J(u) with electron 2 fixed at (x₂, 0, 0) and electron 1 on the x axis; the local energy uses analytic derivatives. Kato’s conditions (averaged over directions): when an electron meets a nucleus of charge Z, ∂ln ψ/∂r = −Z (−2 for helium); when two electrons of opposite spin meet, ∂ln ψ/∂u = ½ (¼ for equal spins). The slope of a Slater function is just −α, so only α = 2 satisfies the condition exactly, yet the single exponent with the lowest energy is 27/16 = 1.6875: satisfy the cusp first and the other parameters must be readjusted. A Gaussian has zero slope at the nucleus, and so do any number of them; adding more only squeezes the error closer to the nucleus. Common quantum chemistry basis sets are made of Gaussians, so their shape near the nuclei is usually repaired before they are used in quantum Monte Carlo. The energy and the standard deviation σ come from a threefold numerical integral; the sample count is (σ/ε)² with ε = 1 kcal/mol, assuming independent samples.'),
    draw(s, [pv, ev], c) {
      const p = heP(s), x0 = -1.3, x1 = 2.2, near = (a, r) => lin(-r, r, 61).map((d) => a + d), xs = [...lin(x0, x1, 500), ...near(0, 0.02), ...near(s.x2, 0.02)].sort((a, b) => a - b), Q = M.cuspLine(p, xs, s.x2), m = Math.max(...Q.L), y = Q.L.map((v) => Math.exp(v - m));
      const at = (x) => Math.exp(M.cuspLine(p, [x], s.x2).L[0] - m);
      plot(pv, { x: [x0, x1], y: [0, 1.12], xl: L('电子 1 的位置 x（a₀）', 'position of electron 1, x (a₀)'), yl: 'ψ', series: [{ xs, ys: y, color: c.accent, width: 2.4 }], after({ ctx: g, X, Y }) { for (const [x, col] of [[0, c.danger], [s.x2, c.info]]) { g.fillStyle = col; g.beginPath(); g.arc(X(x), Y(at(x)), 4.5, 0, 2 * PI); g.fill(); } } });
      const lo = -16, hi = 10, cl = (a) => a.map((v) => clamp(v, lo - 5, hi + 5));
      plot(ev, { x: [x0, x1], y: [lo, hi], xl: L('电子 1 的位置 x（a₀）', 'position of electron 1, x (a₀)'), yl: 'E_L (Eh)', series: [...(s.parts ? [{ xs, ys: cl(Q.T), color: c.info, dash: [5, 4], label: L('动能部分', 'kinetic') }, { xs, ys: cl(Q.V), color: c.danger, dash: [5, 4], label: L('势能部分', 'potential') }] : []), { xs, ys: cl(Q.E), color: c.gold, width: 2.8, label: L('局域能量', 'local energy') }], hmarks: [{ y: M.HE.exact, color: c.muted }],
        texts: [{ x: 0, y: hi, dy: 14, dx: -6, align: 'right', s: L('原子核', 'nucleus'), color: c.danger }, { x: s.x2, y: hi, dy: 14, ...(s.x2 > 1.1 ? { dx: -12, align: 'right' } : { dx: 12 }), s: L('电子 2', 'electron 2'), color: c.info }], after({ ctx: g, X, pad, H }) { g.strokeStyle = c.line; g.setLineDash([2, 4]); for (const x of [0, s.x2]) { g.beginPath(); g.moveTo(X(x), pad.t); g.lineTo(X(x), pad.t + H); g.stroke(); } g.setLineDash([]); } });
      const k = M.cuspSlopes(p), mo = memo(`cm${JSON.stringify(p)}`, () => M.heMoments(p)), sd = Math.sqrt(mo.var), okN = Math.abs(k.nuc + 2) < 0.005, okE = Math.abs(k.ee - 0.5) < 0.005, n = M.samplesFor(sd, M.KCAL);
      return [[L('核处的斜率 ∂ln ψ/∂r（应为 −2）', 'Slope at the nucleus ∂ln ψ/∂r (should be −2)'), okN ? yes('−2.00') : no(fix(Math.abs(k.nuc) < 0.005 ? 0 : k.nuc, 2))], [L('电子相碰处的斜率 ∂ln ψ/∂u（应为 ½）', 'Slope where the electrons meet ∂ln ψ/∂u (should be ½)'), okE ? yes('0.50') : no(fix(k.ee, 2))], [L('平均能量', 'Mean energy'), `${fix(mo.E, 4)} Eh`], [L('局域能量的标准差 σ', 'Standard deviation σ of the local energy'), `${fix(sd, 3)} Eh`, true], [L('误差压到 1 kcal/mol 要多少独立样本', 'Independent samples for an error of 1 kcal/mol'), `${L('约', 'about')} ${Number(n.toPrecision(2)).toLocaleString('en-GB').replace(/,/g, ' ')}`, true]];
    },
  };

  // ── 5. 氦的变分蒙特卡洛 ────────────────────────────────────────────
  const HE_MAX = 16000, HF = M.HE.HF, EX = M.HE.exact, corr = (E) => (HF - E) / (HF - EX);
  const heFreshSync = (s, hard) => { if (hard || !s.st) s.st = M.heInit(200, s.seed || 1); const st = s.st, p = heP(s); st.series = []; st.acc = 0; st.tot = 0; st.hist.fill(0); st.nh = 0; for (let i = 0; i < 25; i++) M.heStep(st, p, 0.55, false); s.run = []; s.b = null; s.warm = 10; heGoSync(s, 25); };
  const heGoSync = (s, n) => { const p = heP(s), st = s.st; for (let i = 0; i < n; i++) M.heStep(st, p); s.b = M.blocking(st.series); s.run.push([st.series.length, s.b.mean, s.b.err]); if (s.run.length > 400) s.run = s.run.filter((_, i) => i % 2 === 0 || i > 380); };
  const heStepAsync = (s, n) => {
    if (s._heStepBusy || !s._heSnap || !workerClient.active()) return;
    s._heStepBusy = true;
    const gen = s._heGen;
    workerClient.call('helium_step', { sessionId: s._sid, p: heP(s), n }).then(
      (res) => {
        s._heStepBusy = false;
        if (gen !== s._heGen || !s._heSnap) return;
        s._heSnap = { ...s._heSnap, seriesLen: res.seriesLen, b: res.b, run: res.run, acc: res.acc, tot: res.tot, hist: res.hist, nh: res.nh };
        s.redraw?.();
        if (s._heWarm > 0) { s._heWarm -= 1; heStepAsync(s, 25); }
      },
      () => { s._heStepBusy = false; },
    );
  };
  const heFresh = (s, hard) => {
    if (!workerClient.active()) { heFreshSync(s, hard); return; }
    s._sid ||= workerClient.nextSid();
    s._heGen = (s._heGen || 0) + 1;
    s._heStepBusy = false;
    s._heWarm = 10;
    const gen = s._heGen;
    workerClient.latest(`he:${s._sid}`, 'helium_init', { sessionId: s._sid, p: heP(s), seed: s.seed || 1, hard: !!hard },
      (res) => {
        if (gen !== s._heGen) return;
        s._heSnap = res;
        s.redraw?.();
        if (s._heWarm > 0) { s._heWarm -= 1; heStepAsync(s, 25); }
      },
      () => { if (!workerClient.active()) { heFreshSync(s, hard); s.redraw?.(); } });
  };
  const U = lin(0, 5, 101);
  DEMOS.helium = {
    title: L('给氦原子跑一次真的变分蒙特卡洛：三个数字，拿回 95 % 的相关能', 'A real variational Monte Carlo run on helium: three numbers recover 95 % of the correlation energy'), kind: 'exact',
    intro: L('两百个走子，每个走子是两个电子的六个坐标。最上面的温度计从 0 %（Hartree–Fock 极限，电子只感到彼此的平均）量到 100 %（精确的非相对论能量）。先按“两个互不理睬的电子”，比 Hartree–Fock 还差；再按“加上 Jastrow”，电子靠近时波函数压低一点，一下子拿回三分之二；再按“一个在里，一个在外”，到 95 %。然后自己拖滑杆，看能不能赢过“让电脑自己调”。神经网络波函数做的是同一件事，只是把三个旋钮换成了几十万个。', 'Two hundred walkers, each holding the six coordinates of two electrons. The thermometer at the top runs from 0 % (the Hartree–Fock limit, where electrons feel only each other’s average) to 100 % (the exact non-relativistic energy). Press “Two electrons that ignore each other” first: worse than Hartree–Fock. Then “Add the Jastrow”: the wavefunction is lowered a little when the electrons come close, and two thirds are recovered at a stroke. Then “One in, one out”: 95 %. Now drag the sliders yourself and try to beat “Let the computer tune it”. A neural-network wavefunction does the same thing, with a few hundred thousand knobs instead of three.'),
    ctl: [['al', L('α：电子云收多紧（1/a₀）', 'α: how tight the cloud is (1/a₀)'), 1.2, 2.4, 0.01, 1.84, (v) => v.toFixed(2)], ['be', L('β：电子隔多远就不再理会对方（1/a₀，越大越近）', 'β: how soon the electrons stop noticing each other (1/a₀; larger = sooner)'), 0.05, 2, 0.01, 0.35, (v) => v.toFixed(2)], ['c', L('c：一个在里、一个在外的倾向（1/a₀²）', 'c: the tendency to have one electron in and one out (1/a₀²)'), 0, 0.5, 0.005, 0, (v) => v.toFixed(3)]],
    chk: [['jas', L('Jastrow 因子 exp[½u/(1 + βu)]', 'Jastrow factor exp[½u/(1 + βu)]'), true]],
    btn: [[L('两个互不理睬的电子', 'Two electrons that ignore each other'), { al: 1.69, jas: false, c: 0 }], [L('加上 Jastrow', 'Add the Jastrow'), { al: 1.84, be: 0.35, jas: true, c: 0 }], [L('一个在里，一个在外', 'One in, one out'), { al: 1.8, be: 0.52, jas: true, c: 0.09 }]],
    act: [[L('让电脑自己调', 'Let the computer tune it'), (s) => {
      const keys = s.jas ? ['alpha', 'beta', 'c'] : ['alpha', 'c'];
      const p0 = { ...heP(s), beta: Math.min(s.be, 1.2), c: Math.max(s.c, 0.03) };
      const lo = { alpha: 1.2, beta: 0.05, c: 0 }, hi = { alpha: 2.4, beta: 2, c: 0.5 };
      if (!workerClient.active()) {
        const r = M.heOptimise(p0, keys, lo, hi);
        s.al = +r.p.alpha.toFixed(2); if (s.jas) s.be = +r.p.beta.toFixed(2); s.c = +r.p.c.toFixed(3);
        heFreshSync(s);
        return;
      }
      s._sid ||= workerClient.nextSid();
      s._heGen = (s._heGen || 0) + 1;
      s._heStepBusy = false;
      s._heWarm = 10;
      const gen = s._heGen;
      workerClient.latest(`he:${s._sid}`, 'helium_opt', { sessionId: s._sid, p: p0, keys, lo, hi, jas: s.jas, be: s.be, seed: s.seed || 1 },
        (res) => {
          if (gen !== s._heGen) return;
          s.al = res.al; if (s.jas) s.be = res.be; s.c = res.c;
          s._heSnap = res.init;
          s.redraw?.();
          if (s._heWarm > 0) { s._heWarm -= 1; heStepAsync(s, 25); }
        },
        () => {
          if (!workerClient.active()) {
            const r = M.heOptimise(p0, keys, lo, hi);
            s.al = +r.p.alpha.toFixed(2); if (s.jas) s.be = +r.p.beta.toFixed(2); s.c = +r.p.c.toFixed(3);
            heFreshSync(s);
            s.redraw?.();
          }
        });
    }], [L('换一批走子', 'New walkers'), (s) => { s.seed = (s.seed || 1) + 1; heFresh(s, true); }]],
    state: () => ({ seed: 1, _sid: workerClient.nextSid() }), autoplay: true, fps: 15,
    changed(s) { heFresh(s); },
    tick(s) {
      if (!workerClient.active() || s.st) { if (s.st.series.length >= HE_MAX) heFreshSync(s); heGoSync(s, 25); return s.st.series.length < HE_MAX; }
      if (!s._heSnap || s._heStepBusy) return true;
      if (s._heSnap.seriesLen >= HE_MAX) { heFresh(s); return true; }
      heStepAsync(s, 25);
      return s._heSnap.seriesLen < HE_MAX;
    },
    dispose(s) {
      s._heGen = (s._heGen || 0) + 1;
      s._heWarm = 0;
      s._heStepBusy = false;
      if (s._sid) { workerClient.cancel(`he:${s._sid}`); workerClient.send('helium_dispose', { sessionId: s._sid }); }
    },
    figs: [[0.17, L('相关能的温度计：0 % 是 Hartree–Fock 极限 −2.86168 Eh，100 % 是精确值 −2.903724 Eh。红针是走子现在给出的平均值，浅色是误差。', 'Correlation-energy thermometer: 0 % is the Hartree–Fock limit −2.86168 Eh, 100 % the exact −2.903724 Eh. The red needle is the walkers’ current average, the pale band its error.')], [0.44, L('能量的累计平均（细线，金色的带是分块误差）。蓝虚线：Hartree–Fock；绿虚线：精确值；灰虚线：这组参数的能量用数值积分算出来的值，走子应该收敛到它。', 'Running average of the energy (thin line, with the blocking error in gold). Blue dashes: Hartree–Fock; green dashes: exact; grey dashes: the energy of this trial function from numerical integration, to which the walkers should converge.')], [0.4, L('两个电子相距多远：柱子是走子数出来的，绿线是同一个函数的数值积分，灰虚线是关掉 Jastrow 和 c 之后的样子。靠近时少掉的那一块叫“库仑穴”。', 'How far apart the two electrons are: bars are counted from the walkers, the green line is the numerical integral of the same function, grey dashes the same with the Jastrow and c switched off. The part missing at short distance is the “Coulomb hole”.')]],
    note: L('ψ = e^(−α(r₁ + r₂)) · exp[½u/(1 + βu)] · [1 + c(r₁ − r₂)²]，u 是两个电子的距离，½ 由尖点条件定死，可以调的只有 α、β、c。哈密顿量是核固定、非相对论的氦。Hartree–Fock 极限 −2.861680 Eh，精确值 −2.903724 Eh（Pekeris 1959 年；2006、2007 年两组独立的计算直到小数点后第 40 位都一致），差 0.042044 Eh 就是相关能，约 26 kcal/mol。“让电脑自己调”最小化的是 s = r₁ + r₂、t = r₁ − r₂、u 坐标里三重数值积分得到的能量，没有抽样噪声。能量总在精确值上面（变分原理），蒙特卡洛的平均值可以因为误差暂时跑到下面。走子每次提议移动一个电子，正态分布，每个坐标的标准差 0.55 a₀。这个函数到 95 % 就停住了：三个参数能说的话就这么多，再往上要更灵活的函数。', 'ψ = e^(−α(r₁ + r₂)) · exp[½u/(1 + βu)] · [1 + c(r₁ − r₂)²], where u is the distance between the electrons; the ½ is fixed by the cusp condition, leaving only α, β and c to adjust. The Hamiltonian is non-relativistic helium with a fixed nucleus. Hartree–Fock limit −2.861680 Eh, exact −2.903724 Eh (Pekeris, 1959; two independent calculations of 2006 and 2007 agree to the 40th decimal place); the difference, 0.042044 Eh or about 26 kcal/mol, is the correlation energy. “Let the computer tune it” minimises the energy from a threefold numerical integral in s = r₁ + r₂, t = r₁ − r₂ and u, free of sampling noise. The energy always lies above the exact one (the variational principle), though a Monte Carlo average can stray below it within its error. Each proposal moves one electron by a Gaussian step of 0.55 a₀ per coordinate. This function stops at 95 %: that is all three parameters can say, and going further takes a more flexible function.'),
    draw(s, [tv, ev, hv], c) {
      const sync = !workerClient.active() || !!s.st;
      if (sync) {
        if (!s.st) heFreshSync(s);
        warm(s, () => heGoSync(s, 25));
      }
      const snap = sync ? null : s._heSnap;
      if (!sync && !snap) {
        const { ctx, w, h } = fit(tv), lo = -0.6, hi = 1.08, x0 = 10, W = w - 20, X = (v) => x0 + ((clamp(v, lo, hi) - lo) / (hi - lo)) * W, y = h * 0.42, H = Math.max(14, h * 0.24);
        ctx.fillStyle = c.line; ctx.fillRect(x0, y, W, H); ctx.fillStyle = c.info; ctx.globalAlpha = 0.35; ctx.fillRect(x0, y, X(0) - x0, H); ctx.globalAlpha = 1;
        ctx.font = font(11, 600); ctx.textAlign = 'center'; ctx.fillStyle = c.ink2; ctx.strokeStyle = c.ink2; ctx.lineWidth = 1.4;
        for (const [v, t] of [[0, '0 % · HF'], [0.5, '50 %'], [1, '100 %']]) { ctx.beginPath(); ctx.moveTo(X(v), y - 3); ctx.lineTo(X(v), y + H + 3); ctx.stroke(); ctx.fillText(t, clamp(X(v), 24, w - 26), y + H + 17); }
        plot(ev, { x: [0, 800], y: [-2.93, -2.835], xl: L('走了多少步（每步 200 个走子）', 'steps taken (200 walkers each)'), yf: (t) => fix(t, 2), series: [{ xs: [0], ys: [NaN], color: c.ink, label: L('能量的累计平均（Eh）', 'running average of the energy (Eh)') }], hmarks: [{ y: HF, color: c.info }, { y: EX, color: c.accent }], texts: [{ x: 788, y: HF, dy: -5, s: 'Hartree–Fock', color: c.info, align: 'right' }, { x: 788, y: EX, dy: 13, s: L('精确', 'exact'), color: c.accent, align: 'right' }] });
        plot(hv, { x: [0, 4.2], y: [0, 0.95], xl: L('两个电子的距离 u（a₀）', 'distance between the electrons u (a₀)'), yl: L('概率密度', 'probability density'), series: [] });
        return [[L('走子给出的能量', 'Energy from the walkers'), '—', true], [L('拿回了多少相关能', 'Correlation energy recovered'), '—', true], [L('这个函数的能量（数值积分）', 'Energy of this function (numerical integral)'), '—'], [L('离精确值', 'Above the exact energy by'), '—'], [L('局域能量的标准差 σ', 'Standard deviation σ of the local energy'), '—'], [L('接受率', 'Acceptance'), '—']];
      }
      const p = heP(s), key = JSON.stringify(p);
      const Eq = sync ? memo(`he${key}`, () => M.heEnergy(p)) : snap.eval.Eq;
      const sd = sync ? memo(`hs${key}`, () => Math.sqrt(M.heMoments(p).var)) : snap.eval.sd;
      const b = sync ? s.b : snap.b, f = corr(b.mean), fe = b.err / (HF - EX), fq = corr(Eq);
      { const { ctx, w, h } = fit(tv), lo = -0.6, hi = 1.08, x0 = 10, W = w - 20, X = (v) => x0 + ((clamp(v, lo, hi) - lo) / (hi - lo)) * W, y = h * 0.42, H = Math.max(14, h * 0.24);
        ctx.fillStyle = c.line; ctx.fillRect(x0, y, W, H); ctx.fillStyle = c.info; ctx.globalAlpha = 0.35; ctx.fillRect(x0, y, X(0) - x0, H); ctx.globalAlpha = 1;
        if (fq > 0) { ctx.fillStyle = c.accent; ctx.globalAlpha = 0.85; ctx.fillRect(X(0), y, X(fq) - X(0), H); ctx.globalAlpha = 1; }
        ctx.font = font(11, 600); ctx.textAlign = 'center'; ctx.fillStyle = c.ink2; ctx.strokeStyle = c.ink2; ctx.lineWidth = 1.4;
        for (const [v, t] of [[0, '0 % · HF'], [0.5, '50 %'], [1, '100 %']]) { ctx.beginPath(); ctx.moveTo(X(v), y - 3); ctx.lineTo(X(v), y + H + 3); ctx.stroke(); ctx.fillText(t, clamp(X(v), 24, w - 26), y + H + 17); }
        ctx.fillStyle = c.danger; ctx.globalAlpha = 0.25; ctx.fillRect(X(f - fe), y - 6, Math.max(2, X(f + fe) - X(f - fe)), H + 12); ctx.globalAlpha = 1; ctx.fillRect(X(f) - 1.2, y - 8, 2.4, H + 16);
        ctx.font = font(13, 700); ctx.textAlign = X(f) > w * 0.7 ? 'right' : X(f) < w * 0.2 ? 'left' : 'center'; ctx.fillText(`${(100 * f).toFixed(0).replace('-', '−')} %`, X(f), y - 12); }
      const R = sync ? s.run : snap.run, nmax = Math.max(800, R[R.length - 1][0]), yhi = Math.max(-2.835, Eq + 0.03), ylo = Math.min(-2.93, EX - 0.15 * (yhi - EX));
      plot(ev, { x: [0, nmax], y: [ylo, yhi], xl: L('走了多少步（每步 200 个走子）', 'steps taken (200 walkers each)'), yf: (t) => fix(t, 2), series: [{ xs: [0], ys: [NaN], color: c.ink, label: L('能量的累计平均（Eh）', 'running average of the energy (Eh)') }], hmarks: [{ y: HF, color: c.info }, { y: EX, color: c.accent }, { y: Eq, color: c.muted }], texts: [{ x: nmax * 0.985, y: HF, dy: -5, s: 'Hartree–Fock', color: c.info, align: 'right' }, { x: nmax * 0.985, y: EX, dy: 13, s: L('精确', 'exact'), color: c.accent, align: 'right' }],
        after({ ctx: g, X, Y }) { g.fillStyle = c.gold; g.globalAlpha = 0.35; g.beginPath(); R.forEach((r, i) => { const y = Y(r[1] + r[2]); if (i) g.lineTo(X(r[0]), y); else g.moveTo(X(r[0]), y); }); for (let i = R.length - 1; i >= 0; i--) g.lineTo(X(R[i][0]), Y(R[i][1] - R[i][2])); g.closePath(); g.fill(); g.globalAlpha = 1; g.strokeStyle = c.ink; g.lineWidth = 1.7; g.beginPath(); R.forEach((r, i) => { if (i) g.lineTo(X(r[0]), Y(r[1])); else g.moveTo(X(r[0]), Y(r[1])); }); g.stroke(); } });
      const P = sync ? memo(`hu${key}`, () => M.hePairDist(p, U)) : snap.eval.P;
      const p0 = { ...p, jas: false, c: 0 };
      const P0 = sync ? memo(`hu${JSON.stringify(p0)}`, () => M.hePairDist(p0, U)) : snap.eval.P0;
      const hist = sync ? s.st.hist : snap.hist, nh = sync ? s.st.nh : snap.nh, acc = sync ? s.st.acc : snap.acc, tot = sync ? s.st.tot : snap.tot;
      const hx = Array.from(hist, (_, i) => (i + 0.5) / 15), hy = Array.from(hist, (v) => (v * 15) / Math.max(1, nh));
      plot(hv, { x: [0, 4.2], y: [0, 0.95], xl: L('两个电子的距离 u（a₀）', 'distance between the electrons u (a₀)'), yl: L('概率密度', 'probability density'), series: [{ xs: hx, ys: hy, bars: 1 / 15, base: 0, color: c.gold, alpha: 0.5 }, { xs: U, ys: P0, color: c.muted, dash: [5, 4], width: 2 }, { xs: U, ys: P, color: c.accent, width: 2.4 }] });
      return [[L('走子给出的能量', 'Energy from the walkers'), `${withErr(b.mean, b.err)} Eh`, true], [L('拿回了多少相关能', 'Correlation energy recovered'), `${(100 * fq).toFixed(1).replace('-', '−')} %`, true], [L('这个函数的能量（数值积分）', 'Energy of this function (numerical integral)'), `${fix(Eq, 5)} Eh`], [L('离精确值', 'Above the exact energy by'), `${fix((Eq - EX) * 1000, 1)} mEh · ${fix((Eq - EX) * KC, 1)} kcal/mol`], [L('局域能量的标准差 σ', 'Standard deviation σ of the local energy'), `${fix(sd, 3)} Eh`], [L('接受率', 'Acceptance'), pc(acc / Math.max(1, tot), 0)]];
    },
  };

  // ── 6. 节面 ───────────────────────────────────────────────────────
  const TL = 3.1; // 图的半宽（以振子长度为单位）
  const SHAPE = { 3: L('过另外两个粒子的直线', 'the straight line through the other two'), 6: L('过另外五个粒子的圆锥曲线', 'the conic through the other five'), 10: L('过另外九个粒子的三次曲线', 'the cubic through the other nine') };
  const likely = (N) => memo(`lk${N}`, () => M.trapLikely(N, N > 6 ? 1 : 4));
  // 图上的指针：按在粒子附近才接管，否则手指照常滚动页面
  function dragging(cv, s, geo, onMove) {
    s.geo = geo; if (cv.dataset.drag) return; cv.dataset.drag = '1'; cv.classList.add('nwf-drag'); cv.style.touchAction = 'pan-y';
    const pos = (e) => { const r = cv.getBoundingClientRect(), k = r.width / (cv.clientWidth || r.width) || 1; return [(e.clientX - r.left) / k, (e.clientY - r.top) / k]; };
    const hit = ([x, y]) => { let b = -1, d = 26; s.geo.pts().forEach(([a, q], i) => { const v = Math.hypot(a - x, q - y); if (v < d) { d = v; b = i; } }); return b; };
    let cur = -1;
    cv.addEventListener('touchstart', (e) => { const t = e.touches[0]; if (t && hit(pos(t)) >= 0) e.preventDefault(); }, { passive: false });
    cv.addEventListener('pointerdown', (e) => { cur = hit(pos(e)); if (cur >= 0) { try { cv.setPointerCapture(e.pointerId); } catch { /* 旧浏览器 */ } } });
    cv.addEventListener('pointermove', (e) => { if (cur < 0) return; const [x, y] = s.geo.inv(pos(e)); onMove(cur, x, y); s.redraw(); });
    for (const t of ['pointerup', 'pointercancel']) cv.addEventListener(t, () => { cur = -1; });
  }
  const arrows = (cv, s, move, reset, status) => window.MolAstriaWidgets?.canvasControls(cv, { mode: 'move', compact: true, toolbarLabel: ['移动粒子 1', 'Move particle 1'], onLeft: () => { move(-0.12, 0); s.redraw(); }, onRight: () => { move(0.12, 0); s.redraw(); }, onUp: () => { move(0, 0.12); s.redraw(); }, onDown: () => { move(0, -0.12); s.redraw(); }, onReset: () => { reset(); s.redraw(); }, getStatus: status });
  DEMOS.nodes = {
    title: L('同自旋的费米子和节面：拖动一个，看波函数在哪里变号', 'Same-spin fermions and nodes: drag one and watch where the wavefunction changes sign'), kind: 'exact',
    intro: L('二维谐振势里几个自旋相同的费米子，互相没有作用力，只有泡利原理。底色是把粒子 1 放到那一点时 ψ 的符号：金色为正，蓝色为负，粗线是 ψ = 0 的节面。拖动任何一个粒子试试：粗线总是穿过其余所有的粒子，因为粒子 1 不能和它们待在同一点。三个粒子时它是一条直线，六个时是一条圆锥曲线。再按“播放”，让粒子 1 和 2 绕半圈互换位置：行列式的值走到自己的相反数，中途一定要穿过零。把行列式换成直积比较一下，这两条规矩就都没有了。', 'A few fermions of the same spin in a two-dimensional harmonic trap. They exert no force on each other; there is only the Pauli principle. The colour shows the sign ψ would have with particle 1 placed there: gold positive, blue negative, and the bold line is the node, ψ = 0. Drag any particle: the bold line always passes through all the others, because particle 1 cannot be where they are. With three particles it is a straight line, with six a conic section. Then press Play and let particles 1 and 2 trade places by turning half a circle: the determinant ends at minus its starting value, so it must pass through zero on the way. Switch from the determinant to a plain product and both rules are gone.'),
    sel: [['N', L('几个粒子', 'Number of particles'), [['3', L('3 个（填满两层）', '3 (two full shells)')], ['6', L('6 个（填满三层）', '6 (three full shells)')], ['10', L('10 个（填满四层）', '10 (four full shells)')]], '6'], ['kind', L('波函数', 'Wavefunction'), [['det', L('行列式（反对称）', 'determinant (antisymmetric)')], ['prod', L('直积（当成认得出的粒子）', 'plain product (distinguishable particles)')]], 'det']],
    ctl: [['t', L('粒子 1 和 2 互换到哪一步', 'Progress of the exchange of 1 and 2'), 0, 1, 0.01, 0, (v) => pc(v, 0)]],
    btn: [[L('三个：一条直线', 'Three: a straight line'), { N: '3', kind: 'det' }], [L('六个：一条圆锥曲线', 'Six: a conic'), { N: '6', kind: 'det' }], [L('换成直积', 'Plain product'), { N: '6', kind: 'prod' }]],
    act: [[L('最可能的排布', 'Most likely arrangement'), (s) => { s.R = Float64Array.from(likely(+s.N)); s.t = 0; }], [L('随便抽一个排布', 'A random sample'), (s) => { s.seed = (s.seed || 0) + 1; s.R = M.trapSample(+s.N, 300 + s.seed, 60); s.t = 0; }]],
    state: () => ({ R: null, seed: 0 }), fps: 25,
    changed(s, k) { if (k === 'N' || k === '' || !s.R) { s.R = s.N === '10' ? M.trapSample(10, 7, 120) : Float64Array.from(likely(+s.N)); if (s.N === '6') { s.R[0] += 0.35; s.R[1] += 0.25; } s.t = 0; } },
    tick(s) { if (s.t >= 1) s.t = 0; s.t = Math.min(1, s.t + 0.012); return s.t < 1; },
    figs: [[0.74, L('粒子 1（实心的那个）放到各处时 ψ 的符号，其余粒子不动。坐标以振子长度 √(ħ/mω) 为单位。', 'The sign of ψ with particle 1 (the filled disc) placed at each point while the others stay put. Coordinates in units of the oscillator length √(ħ/mω).')], [0.34, L('互换过程中 ψ 的值（出发时定为 1）。行列式走到 −1，直积走到一个没有道理的数。', 'The value of ψ during the exchange (starting value set to 1). The determinant ends at −1; the plain product ends at some arbitrary number.')]],
    note: L('ħ = m = ω = 1，轨道是二维谐振子本征函数，按 nₓ + n_y 一层层填满。没有相互作用时行列式就是精确的基态，总能量 N = 3、6、10 时是 5、14、30 ħω。节线的形状可以证明：行列式里每一行除了公共的高斯因子，就是 1、x、y、x²、xy、y²……这些单项式，行列式为零等价于存在一条相应次数的曲线同时穿过所有粒子。填满壳层时，粒子的全部位形正好被节面分成一正一负两块（Mitas 2006 年证明对任意粒子数成立）；图上只是一个切面，可能看到三块。“最可能的排布”是 |ψ|² 的极大：三个粒子排成正三角形，六个粒子一个在中间、五个围一圈。2021 年，超冷锂-6 原子的实验测到了这两种图案，叫泡利晶体（Holten 等，PRL 126, 020401）。直积里粒子 1 占 pₓ 轨道，粒子 2 占 s 轨道。', 'ħ = m = ω = 1; the orbitals are two-dimensional oscillator eigenfunctions, filled shell by shell in nₓ + n_y. Without interaction the determinant is the exact ground state, with total energy 5, 14 and 30 ħω for N = 3, 6 and 10. The shape of the node can be proved: apart from a common Gaussian, each row of the determinant holds the monomials 1, x, y, x², xy, y² and so on, and the determinant vanishes exactly when a single curve of the corresponding degree passes through all the particles. For full shells the node cuts the space of all arrangements into just two pieces, one positive and one negative (proved for any number of particles by Mitas in 2006); the picture is only a slice and may show three. The “most likely arrangement” is the maximum of |ψ|²: an equilateral triangle for three particles, one in the middle and five around it for six. In 2021 an experiment with ultracold lithium-6 atoms measured both patterns, known as Pauli crystals (Holten et al., PRL 126, 020401). In the plain product, particle 1 sits in the pₓ orbital and particle 2 in the s orbital.'),
    draw(s, [cv, pv], c) {
      const N = +s.N, Q = M.swapPath(s.R, 0, 1, s.t), { ctx, w, h } = fit(cv), side = Math.min(h - 8, w - 8), wide = w - side > 130, x0 = wide ? 4 : (w - side) / 2, y0 = (h - side) / 2, X = (x) => x0 + ((x + TL) / (2 * TL)) * side, Y = (y) => y0 + ((TL - y) / (2 * TL)) * side, n = 120;
      const f = M.trapMap(N, Q, 0, TL, n, s.kind); signMap(ctx, x0, y0, side, f, n, c);
      strokeIso(ctx, M.isoLines(f, n, n), x0, y0, side, side, n, n, c.ink, 2.2);
      if (s.t > 0 && s.t < 1) { ctx.strokeStyle = c.muted; ctx.setLineDash([3, 4]); ctx.lineWidth = 1.2; const mx = (s.R[0] + s.R[2]) / 2, my = (s.R[1] + s.R[3]) / 2, r = Math.hypot(s.R[0] - mx, s.R[1] - my); ctx.beginPath(); ctx.arc(X(mx), Y(my), (r / (2 * TL)) * side, 0, 2 * PI); ctx.stroke(); ctx.setLineDash([]); }
      for (let i = N - 1; i >= 0; i--) ball(ctx, X(Q[2 * i]), Y(Q[2 * i + 1]), 10, c, String(i + 1), i === 0);
      if (wide) { const lx = x0 + side + 16; ctx.textAlign = 'left'; [[c.gold, L('ψ 为正', 'ψ positive')], [c.info, L('ψ 为负', 'ψ negative')], [c.ink, L('节面 ψ = 0', 'node, ψ = 0')]].forEach(([col, t], i) => { ctx.fillStyle = col; ctx.globalAlpha = i < 2 ? 0.65 : 1; ctx.fillRect(lx, y0 + 12 + i * 24, 16, i < 2 ? 13 : 3); ctx.globalAlpha = 1; ctx.fillStyle = c.ink; ctx.font = font(12, 600); ctx.fillText(t, lx + 24, y0 + (i < 2 ? 23 : 18) + i * 24); }); }
      dragging(cv, s, { pts: () => { const P = M.swapPath(s.R, 0, 1, s.t); return Array.from({ length: +s.N }, (_, i) => [X(P[2 * i]), Y(P[2 * i + 1])]); }, inv: ([x, y]) => [clamp(((x - x0) / side) * 2 * TL - TL, -TL, TL), clamp(TL - ((y - y0) / side) * 2 * TL, -TL, TL)] }, (i, x, y) => { if (s.t > 0) { s.R = M.swapPath(s.R, 0, 1, s.t); s.t = 0; } s.R[2 * i] = x; s.R[2 * i + 1] = y; });
      arrows(cv, s, (dx, dy) => { s.R[0] = clamp(s.R[0] + dx, -TL, TL); s.R[1] = clamp(s.R[1] + dy, -TL, TL); }, () => { s.R = Float64Array.from(likely(+s.N)); s.t = 0; }, () => L(`粒子 1 在 (${fix(s.R[0], 2)}, ${fix(s.R[1], 2)})`, `Particle 1 at (${fix(s.R[0], 2)}, ${fix(s.R[1], 2)})`));
      const psi = s.kind === 'det' ? M.trapDet : M.trapProduct, ts = lin(0, 1, 121), raw = ts.map((t) => psi(N, M.swapPath(s.R, 0, 1, t))), big = Math.max(...raw.map(Math.abs), 1e-300);
      // 出发时粒子 1 正好压在节线上（ψ₀ ≈ 0）就没有比值可说，改用路上最大的 |ψ| 当单位
      const zero = Math.abs(raw[0]) < 1e-3 * big, a = zero ? big : raw[0], ys = raw.map((v) => v / a), m = Math.max(1.15, ...ys.map(Math.abs)) * 1.08, end = ys[120];
      plot(pv, { x: [0, 1], y: [-m, m], xl: L('互换的进度', 'progress of the exchange'), yl: 'ψ / ψ₀', series: [{ xs: ts, ys, color: c.accent, width: 2.4 }], hmarks: [{ y: 0, color: c.ink2, dash: [] }], marks: [{ x: s.t, y: psi(N, Q) / a, color: c.danger }] });
      const onto = Float64Array.from(s.R); onto[0] = onto[2]; onto[1] = onto[3];
      return [[L('互换之后 ψ 变成原来的几倍', 'After the exchange ψ is multiplied by'), s.kind === 'det' ? yes('−1') : zero ? L('出发时 ψ 正好是 0', 'ψ is zero at the start') : no(fmt(end, 3)), true], [L('粒子 1 和 2 放在同一点', 'Particles 1 and 2 at the same point'), Math.abs(psi(N, onto)) < 1e-9 * big ? yes('ψ = 0') : no(zero ? 'ψ ≠ 0' : `ψ / ψ₀ = ${fmt(psi(N, onto) / a, 3)}`)], [L('粒子 1 的节线是', 'The node for particle 1 is'), s.kind === 'det' ? SHAPE[N] : L('x = 0，和别人无关', 'x = 0, whatever the others do')], [L('总能量', 'Total energy'), `${M.trapEnergy(N)} ħω`], [L('要是都能挤进最低的轨道', 'If all could share the lowest orbital'), `${N} ħω`]];
    },
  };

  // ── 7. 回流 ───────────────────────────────────────────────────────
  const START = { 3: [0.2, 1.1, -1.1, -0.55, 1.05, -0.4], 6: [-1.27, 0.48, -0.02, -0.21, 0.08, 0.6, 0.64, 1.98, 1.2, 0.33, -1.23, -0.75] };
  const CH4 = [0, 0.45, 0.35, -0.35, 0, -0.5, -0.45, 0.4]; // 切面里固定不动的坐标：1、2 自旋向上，3、4 自旋向下
  DEMOS.backflow = {
    title: L('回流：让轨道的位置跟着别的电子挪，节线就弯了；有一件事它弯不出来', 'Backflow: shift each orbital’s argument with the other electrons and the nodal line bends; one thing it cannot do'), kind: 'toy',
    intro: L('普通行列式里，每个轨道只看自己那个电子的位置，节线的形状因此被定死：六个同自旋粒子时，它是穿过另外五个的一条圆锥曲线（虚线）。回流的办法是，填轨道之前先把每个位置按周围粒子的远近挪一下（细箭头），节线就能弯（实线）。把“回流强度”从 0 往右拖，看它怎么弯，同时看读数：互换两个粒子仍然正好变号。再看图二：两个自旋向上、两个自旋向下的电子，一个行列式乘一个行列式，永远把空间切成四块，回流怎么加都还是四块；只有再加上第二个行列式，对角的两块才连起来。', 'In an ordinary determinant each orbital looks only at its own electron, which fixes the shape of the node: for six same-spin particles it is a conic through the other five (dashed). Backflow first shifts every position according to how close the others are (thin arrows) and only then fills the orbitals, so the node can bend (solid). Drag “Backflow strength” up from 0 to watch it bend, and check the readout: exchanging two particles still flips the sign exactly. Now look at the second figure: with two electrons of each spin, a determinant times a determinant always cuts the space into four rooms, and no amount of backflow changes that. Only a second determinant joins two opposite rooms.'),
    sel: [['N', L('图一里几个同自旋粒子', 'Same-spin particles in figure 1'), [['3', L('3 个', '3')], ['6', L('6 个', '6')]], '6']],
    ctl: [['q', L('回流强度 c', 'Backflow strength c'), -0.25, 0.8, 0.01, 0.35, (v) => fix(v, 2)], ['w', L('回流的射程 w（振子长度）', 'Range of the backflow w (oscillator lengths)'), 0.3, 2, 0.01, 0.8, (v) => fix(v, 2)], ['g', L('第二个行列式的权重 g（图二）', 'Weight g of a second determinant (figure 2)'), 0, 1, 0.01, 0, (v) => fix(v, 2)]],
    btn: [[L('没有回流', 'No backflow'), { N: '6', q: 0, g: 0 }], [L('加上回流', 'With backflow'), { N: '6', q: 0.35, w: 0.8, g: 0 }], [L('三个粒子：弯不了', 'Three particles: nothing bends'), { N: '3', q: 0.5, w: 0.8 }], [L('再加第二个行列式', 'Add a second determinant'), { N: '6', q: 0.35, w: 0.8, g: 0.6 }]],
    state: () => ({ R: null }),
    changed(s, k) { if (k === 'N' || !s.R || s.R.length !== 2 * +s.N) s.R = Float64Array.from(START[+s.N]); },
    figs: [[0.7, L('粒子 1（实心的那个）放到各处时 ψ 的符号，粒子都可以拖动。虚线是没有回流时的节线，实线是现在的；细箭头从真实位置指到轨道看到的位置。', 'The sign of ψ with particle 1 (the filled disc) placed at each point; all particles can be dragged. Dashed: the node without backflow; solid: the node now. Thin arrows run from the real positions to the ones the orbitals see.')], [0.6, L('四个电子的一个切面：横轴是一个自旋向上的电子的位置，纵轴是一个自旋向下的电子的位置，其余坐标不动。两条节线的交叉处是关键。', 'A slice for four electrons: across, the position of one spin-up electron; up, the position of one spin-down electron; everything else is fixed. The crossing of the two nodal lines is the place to watch.')]],
    note: L('回流取最简单的形式：x̃ᵢ = xᵢ + Σⱼ c·exp(−rᵢⱼ²/2w²)(xᵢ − xⱼ)，行列式用 x̃ 去填二维谐振子轨道。Feynman 和 Cohen 1956 年为液氦想出这个办法。c 和 w 本来应该由能量决定（让能量最低），这里只让你看几何，所以标成玩具模型。弯不了的地方有三种。一，节线总要穿过别的粒子：两个粒子重合时准坐标也重合。二，三个粒子时节线是过另外两个的直线，准坐标沿着连线挪，共线的还是共线，所以一点不动；而在有相互作用的基态里，这条直线由对称性保证本来就是对的。三，ψ = D↑ × D↓ 至少有四块：互换两个向上的电子只让 D↑ 变号，所以正正、正负、负正、负负四种情形都有，要从“正正”走到“负负”必须先经过零。这个论证对任何回流都成立，也包括只用一个行列式、上下自旋分开写的神经网络。Be 原子和 N₂ 的 Hartree–Fock 波函数有四块，考虑关联之后只有两块（Mitas 2006 年的论文里有综述）。图二用 ψ = D↑D↓ + g D′↑D′↓，D 占 s 和 pₓ，D′ 占 s 和 p_y；g = 1 时是四个电子在这个势里旋转对称的单重态。切面里数到三块，看上去分开的那两块在切面以外其实也连着。', 'The backflow has the simplest form, x̃ᵢ = xᵢ + Σⱼ c·exp(−rᵢⱼ²/2w²)(xᵢ − xⱼ), and the determinant fills two-dimensional oscillator orbitals at x̃. Feynman and Cohen invented the idea for liquid helium in 1956. In a real calculation c and w are chosen by the energy (the lower the better); here you only see the geometry, hence the label “toy model”. There are three things it cannot do. First, the node always passes through the other particles: when two particles coincide, so do their shifted positions. Second, with three particles the node is the straight line through the other two; the shifts run along the connecting lines, so points on a line stay on a line and nothing moves, and in the interacting ground state symmetry guarantees that this line is right anyway. Third, ψ = D↑ × D↓ has at least four rooms: exchanging two spin-up electrons flips only D↑, so all four combinations of signs occur, and getting from plus-plus to minus-minus means passing through zero. This argument holds for any backflow, including a neural network that uses a single determinant with separate blocks for the two spins. The Hartree–Fock wavefunctions of Be and N₂ have four rooms, the correlated ones only two (reviewed in Mitas’s 2006 paper). The second figure uses ψ = D↑D↓ + g D′↑D′↓, with D filling s and pₓ and D′ filling s and p_y; g = 1 is the rotationally symmetric singlet of four electrons in this trap. The slice shows three rooms; the two that look separate are in fact connected outside it.'),
    draw(s, [cv, ch], c) {
      const N = +s.N, L0 = 2.7, n = 72, { ctx, w, h } = fit(cv), side = Math.min(h - 8, w - 8), wide = w - side > 130, x0 = wide ? 4 : (w - side) / 2, y0 = (h - side) / 2, X = (x) => x0 + ((x + L0) / (2 * L0)) * side, Y = (y) => y0 + ((L0 - y) / (2 * L0)) * side;
      const f = M.bfMap(N, s.R, 0, L0, n, s.q, s.w), f0 = memo(`bf0${Array.from(s.R.slice(2)).join()}`, () => M.bfMap(N, s.R, 0, L0, n, 0, 1)); // 没有回流的那张图只和别的粒子有关
      signMap(ctx, x0, y0, side, f, n, c);
      strokeIso(ctx, M.isoLines(f0, n, n), x0, y0, side, side, n, n, c.ink2, 1.6, [5, 5]); strokeIso(ctx, M.isoLines(f, n, n), x0, y0, side, side, n, n, c.ink, 2.4);
      const Q = M.bfCoords(N, s.R, s.q, s.w); for (let i = 0; i < N; i++) { const a = [X(s.R[2 * i]), Y(s.R[2 * i + 1])], b = [X(Q[2 * i]), Y(Q[2 * i + 1])]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 4) arrow(ctx, a[0], a[1], b[0], b[1], c.danger, 1.8); }
      for (let i = N - 1; i >= 0; i--) ball(ctx, X(s.R[2 * i]), Y(s.R[2 * i + 1]), 9.5, c, String(i + 1), i === 0);
      if (wide) { const lx = x0 + side + 16; ctx.textAlign = 'left'; ctx.font = font(12, 600); [[c.ink2, [5, 5], L('没有回流', 'no backflow')], [c.ink, [], L('有回流', 'with backflow')], [c.danger, [], L('准坐标的位移', 'shift of position')]].forEach(([col, d, t], i) => { ctx.strokeStyle = col; ctx.setLineDash(d); ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(lx, y0 + 18 + i * 24); ctx.lineTo(lx + 20, y0 + 18 + i * 24); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = c.ink; ctx.fillText(t, lx + 27, y0 + 22 + i * 24); }); }
      dragging(cv, s, { pts: () => Array.from({ length: +s.N }, (_, i) => [X(s.R[2 * i]), Y(s.R[2 * i + 1])]), inv: ([x, y]) => [clamp(((x - x0) / side) * 2 * L0 - L0, -L0, L0), clamp(L0 - ((y - y0) / side) * 2 * L0, -L0, L0)] }, (i, x, y) => { s.R[2 * i] = x; s.R[2 * i + 1] = y; });
      arrows(cv, s, (dx, dy) => { s.R[0] = clamp(s.R[0] + dx, -L0, L0); s.R[1] = clamp(s.R[1] + dy, -L0, L0); }, () => { s.R = Float64Array.from(START[+s.N]); }, () => L(`粒子 1 在 (${fix(s.R[0], 2)}, ${fix(s.R[1], 2)})`, `Particle 1 at (${fix(s.R[0], 2)}, ${fix(s.R[1], 2)})`));
      let flip = 0; for (let i = 0; i < n * n; i++) if (f[i] > 0 !== f0[i] > 0) flip++;
      // 四个电子的切面
      const m = 84, LC = 1.7, lab = s.g === 0 ? new Uint8Array(m * m) : null, F = M.chamberMap(CH4, LC, m, s.q, s.w, s.g, lab), P = fit(ch), sd = Math.min(P.h - 30, P.w - 60), X0 = Math.max(34, (P.w - sd) / 2), Y0 = 6; for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) { const x = -LC + (2 * LC * i) / (m - 1), y = -LC + (2 * LC * j) / (m - 1); F[j * m + i] *= Math.exp(-0.25 * (x * x + y * y)); }
      signMap(P.ctx, X0, Y0, sd, F, m, c); strokeIso(P.ctx, M.isoLines(F, m, m), X0, Y0, sd, sd, m, m, c.ink, 2.4);
      P.ctx.fillStyle = c.ink2; P.ctx.font = font(11, 600); P.ctx.textAlign = 'center'; P.ctx.fillText(L('自旋向上的电子 1 的 x', 'x of spin-up electron 1'), X0 + sd / 2, Y0 + sd + 17); P.ctx.save(); P.ctx.translate(X0 - 10, Y0 + sd / 2); P.ctx.rotate(-PI / 2); P.ctx.fillText(L('自旋向下的电子 3 的 x', 'x of spin-down electron 3'), 0, 0); P.ctx.restore();
      const r = M.regions(F, m, m, 25, lab), S = Float64Array.from(s.R); [S[0], S[1], S[2], S[3]] = [s.R[2], s.R[3], s.R[0], s.R[1]]; const ratio = M.bfDet(N, S, s.q, s.w) / M.bfDet(N, s.R, s.q, s.w);
      return [[L('互换粒子 1 和 2，ψ 乘以', 'Exchanging particles 1 and 2 multiplies ψ by'), Math.abs(ratio + 1) < 1e-6 ? yes('−1') : no(fmt(ratio, 4)), true], [L('图一里变了号的面积', 'Area of figure 1 that changed sign'), pc(flip / (n * n), 1)], [L('图二切成几块', 'Rooms in figure 2'), r.total >= 4 ? no(String(r.total)) : yes(L(`${r.total}：对角的两块连起来了`, `${r.total}: two opposite rooms are joined`)), true]];
    },
  };

  // ── 8. 两参数的变分地形 ────────────────────────────────────────────
  const BEST = () => memo('best', () => M.heBest());
  const FROM = { a: [2.3, 0.9], b: [2.2, 0.08], c: [1.5, 0.1], d: [1.3, 1.3] };
  const LA = [1.15, 2.5], LB = [0.02, 1.5], NA = 46, NB = 40;
  const WAY = [['gd', L('普通梯度', 'plain gradient'), 'info'], ['mom', L('动量', 'momentum'), 'gold'], ['sr', L('自然梯度', 'natural gradient'), 'danger']];
  const paths = (s) => memo(`ls${s.from}|${s.f}|${s.lk}`, () => { const b = BEST(), k = e10(s.lk), lim = M.lsLimits(b, k), out = {}; for (const [m] of WAY) out[m] = M.lsPath(m, ...FROM[s.from], s.f * lim[m], k, 400, b.E); return { out, lim }; });
  const lsClient = { best: null, T: null, paths: new Map() };
  const lsRequest = (s) => {
    if (!workerClient.active()) return;
    s._sid ||= workerClient.nextSid();
    const key = `${s.from}|${s.f}|${s.lk}`;
    if (lsClient.best && lsClient.T && lsClient.paths.has(key)) {
      const hit = lsClient.paths.get(key);
      s._lsSnap = { b: lsClient.best, T: lsClient.T, out: hit.out, lim: hit.lim };
      return;
    }
    workerClient.latest(`ls:${s._sid}`, 'landscape', { from: s.from, f: s.f, lk: s.lk, needMap: !lsClient.T },
      (res) => {
        lsClient.best = res.b;
        if (res.T) lsClient.T = res.T;
        if (lsClient.paths.size > 60) lsClient.paths.clear();
        lsClient.paths.set(res.key, { out: res.out, lim: res.lim });
        s._lsSnap = { b: lsClient.best, T: lsClient.T, out: res.out, lim: res.lim };
        s.redraw?.();
      },
      () => { if (!workerClient.active()) { s._lsSync = true; s.redraw?.(); } });
  };
  DEMOS.landscape = {
    title: L('同一个起点，三种下山的走法：普通梯度、动量、自然梯度', 'One starting point, three ways downhill: plain gradient, momentum and natural gradient'), kind: 'exact',
    intro: L('第四章里那个氦原子的 α 和 β，这回让电脑自己调。底图是能量的等高线，三条路从同一点出发。按“播放”看它们走：普通梯度（蓝）几步冲到谷底的那条线上，然后慢慢往前挪，要八十步才到；动量（金）来回冲过头，也要六十多步；自然梯度（红）第八步就到。再拖“β 用多大的单位”：这只是给同一个参数换个写法，波函数一点没变，可是 k 到 3，普通梯度走四百步也到不了；k 到 10，动量也到不了；红色的路纹丝不动。自然梯度量的是波函数变了多少，不是参数变了多少。', 'The α and β of the helium atom from chapter 4, this time tuned by the computer. The background shows contours of the energy; three paths leave from the same point. Press Play: the plain gradient (blue) rushes to the valley floor in a few steps, then creeps along it and needs about eighty; momentum (gold) keeps overshooting and also takes more than sixty; the natural gradient (red) is there at step eight. Now drag “Unit used for β”: that only rewrites the same parameter and leaves the wavefunction untouched, yet at k = 3 the plain gradient does not arrive in four hundred steps, and at k = 10 neither does momentum, while the red path does not move at all. The natural gradient measures how much the wavefunction changes, not how much the parameters do.'),
    sel: [['from', L('从哪里出发', 'Starting point'), [['a', 'α = 2.30, β = 0.90'], ['b', 'α = 2.20, β = 0.08'], ['c', 'α = 1.50, β = 0.10'], ['d', L('α = 1.30, β = 1.30（很远）', 'α = 1.30, β = 1.30 (far away)')]], 'a']],
    ctl: [['f', L('步长（占各自稳定上限的比例）', 'Step size (fraction of each method’s stability limit)'), 0.1, 1.1, 0.01, 0.4, (v) => pc(v, 0)], ['lk', L('β 用多大的单位（β′ = kβ）', 'Unit used for β (β′ = kβ)'), -0.5, 1, 0.01, 0, (v) => `k = ${fix(e10(v), 2)}`], ['n', L('走到第几步', 'Steps taken'), 0, 400, 1, 40, (v) => String(v)]],
    btn: [[L('k = 3', 'k = 3'), { lk: 0.48 }], [L('k = 10', 'k = 10'), { lk: 1 }], [L('步子大到来回撞', 'Steps big enough to bounce'), { f: 0.95 }], [L('起点很远', 'A distant start'), { from: 'd', f: 0.4 }], [L('恢复（k = 1）', 'Reset (k = 1)'), { f: 0.4, lk: 0, n: 40, from: 'a' }]],
    state: () => ({ _sid: workerClient.nextSid() }),
    changed(s, k) { if (k !== 'n' || !s._lsSnap) lsRequest(s); },
    dispose(s) { if (s._sid) workerClient.cancel(`ls:${s._sid}`); },
    fps: 14, tick(s) { if (s.n >= 400) s.n = 0; s.n = Math.min(400, s.n + Math.max(1, Math.round(s.n * 0.06))); return s.n < 400; },
    figs: [[0.66, L('氦原子的能量随 α、β 变化（绿色越浓越低，等高线按对数排）。圆圈是起点，星号是最低点 −2.890267 Eh。', 'Helium’s energy as a function of α and β (the greener the lower, contours spaced logarithmically). The circle is the start, the star the minimum, −2.890267 Eh.')], [0.4, L('离最低能量还差多少（对数坐标）随步数变化。蓝：普通梯度；金：动量；红：自然梯度；灰虚线是 0.1 mEh。', 'Distance from the lowest energy (log scale) against the number of steps. Blue: plain gradient; gold: momentum; red: natural gradient; the grey dashes mark 0.1 mEh.')]],
    note: L('波函数是 ψ = e^(−α(r₁ + r₂)) exp[½u/(1 + βu)]。能量、梯度和量子几何张量 S 都由 (s, u) 二重数值积分精确算出，没有抽样噪声；真实计算里它们都来自几千个样本。自然梯度在这里就是随机重构（SR）：δp = −τ S⁻¹ f，Sᵢⱼ 是对数导数 ∂ln ψ/∂pᵢ 的协方差，f 是能量梯度的一半；步长趋于零时它等于把虚时间演化投影到这族波函数上。为了公平，三种方法的步长都按各自在最低点附近的稳定上限取同一个比例：普通梯度 2/λ_max，动量（μ = 0.9）2(1 + μ)/λ_max，自然梯度按 S⁻¹H 算。换单位 β′ = kβ 时，普通梯度的更新折回原来的单位是 −η(∂E/∂β)/k²，所以路径会变；S 跟着一起变换，正好抵消。单位碰巧选得好（k 约 0.3），普通梯度十步也能到；难处在于事先不知道哪个单位好，参数成千上万时更没法一个个去试。从很远的起点出发时，自然梯度也会一步迈过头：S 只在当前这一点附近有效，所以实际计算都要限制每一步的长度。这里只有两个参数，求 S⁻¹ 不值一提；几十万个参数时算不起，才有 K-FAC、MinSR 和 SPRING。', 'The wavefunction is ψ = e^(−α(r₁ + r₂)) exp[½u/(1 + βu)]. Energy, gradient and the quantum geometric tensor S are computed exactly by a double numerical integral over (s, u), with no sampling noise; in a real calculation they all come from a few thousand samples. The natural gradient here is stochastic reconfiguration (SR): δp = −τ S⁻¹ f, where Sᵢⱼ is the covariance of the logarithmic derivatives ∂ln ψ/∂pᵢ and f half the energy gradient; for vanishing step it is imaginary-time evolution projected onto this family of functions. To be fair, each method uses the same fraction of its own stability limit near the minimum: 2/λ_max for the plain gradient, 2(1 + μ)/λ_max for momentum (μ = 0.9), and the corresponding value from S⁻¹H for the natural gradient. When the unit changes, β′ = kβ, the plain-gradient update translated back to the old unit is −η(∂E/∂β)/k², so the path changes; S transforms along and cancels it exactly. With a lucky unit (k near 0.3) the plain gradient, too, arrives in ten steps; the trouble is that nobody knows the lucky unit in advance, and with many thousands of parameters they cannot be tried one by one. From a distant start even the natural gradient takes a step too far: S is only valid near the current point, so real calculations limit the length of every step. With two parameters S⁻¹ costs nothing; with several hundred thousand it is unaffordable, which is why K-FAC, MinSR and SPRING exist.'),
    draw(s, [cv, pv], c) {
      const n = Math.round(s.n), sync = !workerClient.active() || !!s._lsSync;
      if (!sync && !s._lsSnap) {
        plot(cv, { x: LA, y: LB, xl: L('α（电子云的松紧）', 'α (tightness of the cloud)'), yl: 'β', after({ ctx: g, X, Y }) { g.strokeStyle = c.ink; g.lineWidth = 2; g.beginPath(); g.arc(X(FROM[s.from][0]), Y(FROM[s.from][1]), 6, 0, 2 * PI); g.stroke(); } });
        plot(pv, { logy: true, x: [0, Math.max(40, n)], y: [-7, 0.3], xl: L('步数', 'steps'), yl: L('离最低点（Eh）', 'above the minimum (Eh)'), series: [], hmarks: [{ y: 1e-4, color: c.muted }] });
        return [...WAY.map(([m, t]) => [L(`${t}：差距小于 0.1 mEh`, `${t[0].toUpperCase()}${t.slice(1)}: within 0.1 mEh at`), '—', m === 'sr']), [L('参数空间里最陡和最平的曲率之比', 'Steepest over flattest curvature, in parameters'), '—'], [L('同一个比值，用波函数的变化来量', 'The same ratio, measured by the wavefunction'), '—']];
      }
      const b = sync ? BEST() : s._lsSnap.b;
      const T = sync ? memo('lsmap', () => { const f = new Float64Array(NA * NB); for (let j = 0; j < NB; j++) for (let i = 0; i < NA; i++) f[j * NA + i] = lg(Math.max(1e-6, M.heGeom(LA[0] + ((LA[1] - LA[0]) * i) / (NA - 1), LB[0] + ((LB[1] - LB[0]) * j) / (NB - 1), 14, 10).E - b.E)); return f; }) : s._lsSnap.T;
      const { out, lim } = sync ? paths(s) : s._lsSnap;
      plot(cv, { x: LA, y: LB, xl: L('α（电子云的松紧）', 'α (tightness of the cloud)'), yl: 'β', after({ ctx: g, X, Y, pad, W, H }) {
        const a = rgb(g, c.accent); heat(g, pad.l, pad.t, W, H, T, NA, NB, (v) => [a[0], a[1], a[2], clamp(0.62 - 0.17 * (v + 4), 0.02, 0.72)]);
        for (const lv of [-4, -3.5, -3, -2.5, -2, -1.5, -1]) strokeIso(g, M.isoLines(T, NA, NB, lv), pad.l, pad.t, W, H, NA, NB, c.ink2, lv % 1 === 0 ? 1.1 : 0.5);
        for (const [m, , col] of WAY) { const P = out[m].P.slice(0, n + 1); g.strokeStyle = c[col]; g.fillStyle = c[col]; g.lineWidth = 2; g.beginPath(); P.forEach((p, i) => { if (i) g.lineTo(X(p[0]), Y(p[1])); else g.moveTo(X(p[0]), Y(p[1])); }); g.stroke(); P.slice(0, 60).forEach((p) => { g.beginPath(); g.arc(X(p[0]), Y(p[1]), 2.2, 0, 2 * PI); g.fill(); }); const e = P[P.length - 1]; g.beginPath(); g.arc(X(e[0]), Y(e[1]), 5, 0, 2 * PI); g.fill(); }
        g.strokeStyle = c.ink; g.lineWidth = 2; g.beginPath(); g.arc(X(FROM[s.from][0]), Y(FROM[s.from][1]), 6, 0, 2 * PI); g.stroke(); g.fillStyle = c.ink; g.strokeStyle = c.surface; g.lineWidth = 1; g.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 4 : 9, t = -PI / 2 + (i * PI) / 5; g.lineTo(X(b.a) + r * Math.cos(t), Y(b.b) + r * Math.sin(t)); } g.closePath(); g.fill(); g.stroke(); } });
      plot(pv, { logy: true, x: [0, Math.max(40, n)], y: [-7, 0.3], xl: L('步数', 'steps'), yl: L('离最低点（Eh）', 'above the minimum (Eh)'), series: WAY.map(([m, t, col]) => ({ xs: out[m].P.slice(0, n + 1).map((_, i) => i), ys: out[m].P.slice(0, n + 1).map((p) => Math.max(p[2], 1e-9)), color: c[col], width: 2.4, label: t.replace(' gradient', '') })), hmarks: [{ y: 1e-4, color: c.muted }] });
      const say = (h) => (h > 0 ? L(`第 ${h} 步`, `step ${h}`) : L('400 步还没到', 'not within 400 steps'));
      return [...WAY.map(([m, t]) => [L(`${t}：差距小于 0.1 mEh`, `${t[0].toUpperCase()}${t.slice(1)}: within 0.1 mEh at`), say(out[m].hit), m === 'sr']), [L('参数空间里最陡和最平的曲率之比', 'Steepest over flattest curvature, in parameters'), fix(lim.cond, 1)], [L('同一个比值，用波函数的变化来量', 'The same ratio, measured by the wavefunction'), fix(lim.condSR, 1)]];
    },
  };

  // ── 9. 现场训练一个小网络 ──────────────────────────────────────────
  const OPT = [['gd', L('普通梯度', 'plain gradient'), 'info', 0.05], ['adam', 'Adam', 'gold', 0.02], ['sr', L('随机重构 SR', 'stochastic reconfiguration (SR)'), 'danger', 0.08]];
  const pot = (s) => M.oscV[s.pot](s.a);
  const trFreshSync = (s) => { const H = Math.round(s.H), W = +s.W; s.V = pot(s); s.ref = memo(`g${s.pot}${s.a}`, () => M.grid1D(s.V)); s.nets = OPT.map(([opt]) => M.trainInit({ H, seed: s.seed || 1, W, opt })); s.err = OPT.map(() => []); s.n = 0; s.warm = 20; trLogSync(s); };
  const trLogSync = (s) => s.nets.forEach((t, i) => { const r = M.netExact(t.th, t.H, s.V); t.now = r; s.err[i].push([s.n, r.E - s.ref.E]); });
  const trGoSync = (s, k) => { for (let i = 0; i < k; i++) { s.nets.forEach((t, j) => M.trainStep(t, s.V, OPT[j][3] * e10(s.lr))); s.n++; } trLogSync(s); };
  const trStepAsync = (s, k) => {
    if (s._trBusy || !s._trSnap || !workerClient.active()) return;
    s._trBusy = true;
    const gen = s._trGen;
    workerClient.call('train_step', { sessionId: s._sid, k, lrScale: e10(s.lr) }).then(
      (res) => {
        s._trBusy = false;
        if (gen !== s._trGen || !s._trSnap) return;
        s._trSnap = { ...s._trSnap, n: res.n, H: res.H, ths: res.ths, norms: res.norms, srVar: res.srVar };
        s.n = res.n;
        res.errPoint.forEach((e, i) => s.err[i].push([res.n, e]));
        const ms = res.elapsedMs;
        s.k = ms > 30 ? Math.max(1, k >> 1) : ms < 12 && s.n > 60 ? Math.min(6, k + 1) : k;
        s.redraw?.();
        if (s._trWarm > 0) { s._trWarm -= 1; trStepAsync(s, 2); }
      },
      () => { s._trBusy = false; },
    );
  };
  const trFresh = (s) => {
    if (!workerClient.active()) { trFreshSync(s); return; }
    s._sid ||= workerClient.nextSid();
    s._trGen = (s._trGen || 0) + 1;
    s._trBusy = true;
    s._trWarm = 20;
    s.V = pot(s);
    s.n = 0;
    const gen = s._trGen;
    workerClient.latest(`tr:${s._sid}`, 'train_init', { sessionId: s._sid, pot: s.pot, a: s.a, H: Math.round(s.H), W: +s.W, seed: s.seed || 1 },
      (res) => {
        if (gen !== s._trGen) return;
        s._trBusy = false;
        s._trSnap = res;
        s.n = res.n;
        s.err = res.errPoint.map((e) => [[res.n, e]]);
        s.redraw?.();
        if (s._trWarm > 0) { s._trWarm -= 1; trStepAsync(s, 2); }
      },
      () => {
        s._trBusy = false;
        if (!workerClient.active()) { trFreshSync(s); s.redraw?.(); }
      });
  };
  DEMOS.train = {
    title: L('现场训练：三个一模一样的小网络，三种优化器，看谁先学会基态', 'Trained live: three identical small networks, three optimisers, one race to the ground state'), kind: 'toy',
    intro: L('一个粒子在一维势里，波函数就是一个小神经网络：ψ(x) = e^(f(x))，f 有一个隐藏层。三个网络从同样的随机参数出发，每一步都做同一件事：让走子走几步、算局域能量、按梯度改参数；没有人给它们看过正确答案。不同的只是怎样改。让它跑一会儿：红线（SR）几十步就落到千分之几，金线（Adam）要几百步，蓝线（普通梯度）停在半路。图二最值得看：学对了的网络，局域能量是一条水平线，正好等于精确的基态能量。', 'One particle in a one-dimensional potential, and the wavefunction is a small neural network: ψ(x) = e^(f(x)), where f has a single hidden layer. Three networks start from the same random parameters, and at every step all do the same thing: move the walkers a little, compute local energies, change the parameters along the gradient. Nobody shows them the right answer. They differ only in how the change is made. Let it run: the red line (SR) is within a few thousandths after some tens of steps, the gold one (Adam) needs hundreds, the blue one (plain gradient) gets stuck halfway. The second figure is the one to watch: once a network has learnt the state, its local energy is a flat line exactly at the true ground-state energy.'),
    sel: [['pot', L('势能', 'Potential'), [['well', L('双势阱（中间有一道坎）', 'double well (a barrier in the middle)')], ['quart', L('非谐振子 ½x² + λx⁴', 'anharmonic ½x² + λx⁴')], ['harm', L('谐振子 ½x²', 'harmonic ½x²')]], 'well'], ['W', L('每一步用多少个走子', 'Walkers per step'), [['0', L('不抽样，直接求和', 'no sampling, exact sums')], ['100', '100'], ['400', '400'], ['1500', '1500']], '400']],
    ctl: [['a', L('坎的高度（双势阱）或 λ（非谐振子），单位 ħ = m = 1', 'Barrier height (double well) or λ (anharmonic), in units ħ = m = 1'), 0.5, 6, 0.1, 3, (v) => v.toFixed(1)], ['H', L('隐藏层有几个神经元', 'Neurons in the hidden layer'), 2, 16, 1, 10, (v) => L(`${v}（共 ${3 * v + 1} 个参数）`, `${v} (${3 * v + 1} parameters)`)], ['lr', L('步长（默认值的几倍）', 'Step size (times the default)'), -1, 0.6, 0.05, 0, (v) => `× ${fix(e10(v), 2)}`]],
    btn: [[L('坎很高', 'A high barrier'), { pot: 'well', a: 6, H: 10, lr: 0 }], [L('非谐振子', 'Anharmonic oscillator'), { pot: 'quart', a: 1, H: 10, lr: 0 }], [L('只有三个神经元', 'Only three neurons'), { pot: 'well', a: 3, H: 3, lr: 0 }], [L('步子迈大四倍', 'Steps four times longer'), { pot: 'well', a: 6, H: 10, lr: 0.6 }], [L('恢复', 'Reset'), { pot: 'well', a: 3, H: 10, lr: 0 }]],
    act: [[L('换一组随机参数重来', 'Restart from new random parameters'), (s) => { s.seed = (s.seed || 1) + 1; trFresh(s); }]],
    state: () => ({ seed: 1, _sid: workerClient.nextSid() }), autoplay: true, fps: 12,
    changed(s, k) { if (k !== 'lr') trFresh(s); },
    tick(s) {
      if (!workerClient.active() || s.nets) { if (s.n >= 800) trFreshSync(s); const t = performance.now(), k = s.k || 2; trGoSync(s, k); const ms = performance.now() - t; s.k = ms > 30 ? Math.max(1, k >> 1) : ms < 12 && s.n > 60 ? Math.min(6, k + 1) : k; return s.n < 800; }
      if (s._trBusy || !s._trSnap) return true;
      if (s.n >= 800) { trFresh(s); return true; }
      trStepAsync(s, s.k || 2);
      return s.n < 800;
    },
    dispose(s) {
      s._trGen = (s._trGen || 0) + 1;
      s._trBusy = false;
      s._trWarm = 0;
      if (s._sid) { workerClient.cancel(`tr:${s._sid}`); workerClient.send('train_dispose', { sessionId: s._sid }); }
    },
    figs: [[0.5, L('势能（灰）、精确的基态概率 |ψ|²（绿色填充）和三个网络现在的 |ψ|²（蓝：普通梯度，金：Adam，红：SR）。', 'The potential (grey), the exact ground-state probability |ψ|² (green fill) and the current |ψ|² of the three networks (blue: plain gradient, gold: Adam, red: SR).')], [0.4, L('三个网络的局域能量 E_L(x)。绿虚线是精确的基态能量；网络越对，它的线越平。', 'Local energy E_L(x) of the three networks. The green dashed line is the exact ground-state energy; the better the network, the flatter its line.')], [0.42, L('能量误差（对数坐标）随训练步数变化。', 'Energy error (log scale) against training steps.')]],
    note: L('f(x) = Σ vₖ tanh(wₖx + bₖ) − ½κ²x²，最后一项保证波函数在远处趋于零，κ 也一起学。单位 ħ = m = 1。双势阱是 V = h(x²/2.25 − 1)²，谷底在 ±1.5。精确的基态由三点差分的格点对角化和 Richardson 外推得到。训练只用走子手里的局域能量；图三画的误差是另外在细格子上数值积分量出来的，网络自己看不到。梯度 2⟨(E_L − E)O⟩，O 是对数导数；SR 解方程 (S + ε)δ = −ηg，另外限制每步在波函数空间里的长度。默认步长：普通梯度 0.05，Adam 0.02，SR 0.08。比步数对 SR 有利：它每一步多解一个线性方程组，这里 31 个参数不算什么，几十万个参数时就是主要的开销。把步长拖大，SR 会失稳：太大的一步虚时间会把高能量的成分放大。双势阱的坎高时，走子很少翻过去，两边的比例要很久才对。只有三个神经元时，SR 的误差降到千分之几就停住：不是没训练好，是这么小的网络写不出来。这是一维玩具，没有电子之间的作用，也没有反对称。', 'f(x) = Σ vₖ tanh(wₖx + bₖ) − ½κ²x²; the last term makes the wavefunction vanish far away, and κ is learnt too. Units ħ = m = 1. The double well is V = h(x²/2.25 − 1)² with minima at ±1.5. The exact ground state comes from diagonalising a three-point difference grid with Richardson extrapolation. Training uses only the local energies seen by the walkers; the error in the third figure is measured separately by numerical integration on a fine grid and is never shown to the networks. The gradient is 2⟨(E_L − E)O⟩ with O the logarithmic derivatives; SR solves (S + ε)δ = −ηg and also limits the length of each step in the space of wavefunctions. Default step sizes: plain gradient 0.05, Adam 0.02, SR 0.08. Counting steps favours SR: each of its steps solves an extra linear system, which is nothing for 31 parameters and the main expense for several hundred thousand. Make the step too large and SR becomes unstable: too long a step in imaginary time amplifies the high-energy components. When the barrier of the double well is high, walkers rarely cross it and the balance between the two sides takes long to come right. With only three neurons the SR error stops at a few thousandths: not for lack of training, but because so small a network cannot write the function. This is a one-dimensional toy without electron repulsion or antisymmetry.'),
    draw(s, [cv, ev, tv], c) {
      const sync = !workerClient.active() || !!s.nets;
      if (sync) {
        if (!s.nets) trFreshSync(s);
        warm(s, () => trGoSync(s, 2));
      }
      const xs = lin(-3.6, 3.6, 241), Vfn = s.V || pot(s), V = xs.map(Vfn);
      if (!sync && !s._trSnap) {
        const top = 1, vs = top / Math.max(s.pot === 'well' ? s.a * 1.9 : 5, 2.4);
        plot(cv, { x: [-3.6, 3.6], y: [0, top], xl: 'x', yl: '|ψ|²', yt: [], series: [{ xs, ys: V.map((v) => v * vs), color: c.muted, width: 1.6 }] });
        plot(ev, { x: [-3.6, 3.6], y: [-2.2, 2.2], xl: 'x', yl: 'E_L(x)', series: [] });
        plot(tv, { logy: true, x: [0, 120], y: [-6, 1], xl: L('训练了多少步', 'training steps'), yl: L('E − E₀', 'E − E₀'), series: [] });
        return [[L('精确的基态能量', 'Exact ground-state energy'), '—'], ...OPT.map((o, i) => [L(`误差：${o[1]}`, `Error: ${o[1]}`), '—', i === 2]), [L('SR 网络的局域能量起伏 σ', 'Spread σ of the SR network’s local energy'), '—'], [L('训练了', 'Trained for'), L('0 步', '0 steps')]];
      }
      let pe, E0, nets, srVar;
      if (sync) {
        const R = s.ref, pr = (x) => { const t = (x - R.x[0]) / R.h, i = clamp(Math.floor(t), 0, R.x.length - 2), u = t - i, p = R.psi[i] * (1 - u) + R.psi[i + 1] * u; return p * p; };
        pe = xs.map(pr);
        E0 = R.E;
        nets = s.nets.map((t) => xs.map((x) => { const r = M.netEval(t.th, t.H, x); return [(t.now.norm * Math.exp(r[0])) ** 2, M.netEL(r, Vfn, x)]; }));
        srVar = s.nets[2].now.var;
      } else {
        const snap = s._trSnap;
        pe = Array.from(snap.pe);
        E0 = snap.E0;
        nets = snap.ths.map((th, i) => xs.map((x) => { const r = M.netEval(th, snap.H, x); return [(snap.norms[i] * Math.exp(r[0])) ** 2, M.netEL(r, Vfn, x)]; }));
        srVar = snap.srVar;
      }
      const top = Math.max(...pe) * 1.75, vs = top / Math.max(s.pot === 'well' ? s.a * 1.9 : 5, 2.4);
      plot(cv, { x: [-3.6, 3.6], y: [0, top], xl: 'x', yl: '|ψ|²', yt: [], series: [{ xs, ys: pe, color: c.accent, width: 2, fill: true }, { xs, ys: V.map((v) => v * vs), color: c.muted, width: 1.6 }, ...nets.map((q, i) => ({ xs, ys: q.map((p) => p[0]), color: c[OPT[i][2]], width: i === 2 ? 2.6 : 2, label: i === 2 ? 'SR' : OPT[i][1] }))] });
      const span = 2.2;
      plot(ev, { x: [-3.6, 3.6], y: [E0 - span, E0 + span], xl: 'x', yl: 'E_L(x)', series: nets.map((q, i) => ({ xs, ys: q.map((p, k) => (pe[k] < 1e-5 ? NaN : clamp(p[1], E0 - 3 * span, E0 + 3 * span))), color: c[OPT[i][2]], width: i === 2 ? 2.6 : 1.8 })), hmarks: [{ y: E0, color: c.accent }] });
      plot(tv, { logy: true, x: [0, Math.max(120, s.n)], y: [-6, 1], xl: L('训练了多少步', 'training steps'), yl: L('E − E₀', 'E − E₀'), series: s.err.map((e, i) => ({ xs: e.map((q) => q[0]), ys: e.map((q) => Math.max(q[1], 1e-7)), color: c[OPT[i][2]], width: 2.2 })) });
      const er = s.err.map((e) => e[e.length - 1][1]);
      return [[L('精确的基态能量', 'Exact ground-state energy'), fix(E0, 5)], ...OPT.map((o, i) => [L(`误差：${o[1]}`, `Error: ${o[1]}`), fmt(Math.max(er[i], 0), 2), i === 2]), [L('SR 网络的局域能量起伏 σ', 'Spread σ of the SR network’s local energy'), fmt(Math.sqrt(srVar), 2)], [L('训练了', 'Trained for'), L(`${s.n} 步`, `${s.n} steps`)]];
    },
  };

  // ── 10. 受限玻尔兹曼机 ─────────────────────────────────────────────
  const RLR = { sr: 0.05, adam: 0.02, gd: 0.01 };
  // 每个权重各自独立时参数多十倍，α = 2 走一步就要一百多毫秒，所以那时 α 固定为 1
  const rbFreshSync = (s) => { if (!s.sh && s.al > 1) s.al = 1; const N = +s.N; s.st = M.rbmInit({ N, alpha: Math.round(s.al), shared: s.sh, seed: s.seed || 1 }); s.e0 = M.isingExact(N, s.h); s.ed = memo(`ed${N}|${s.h}`, () => M.isingED(N, s.h).psi); s.hist = []; s.k = 0; s.warm = s.sh ? 24 : 12; rbGoSync(s, 1); };
  const rbGoSync = (s, k) => { for (let i = 0; i < k; i++) { s.now = M.rbmStep(s.st, s.h, s.opt, RLR[s.opt]); s.hist.push([s.st.n - 1, (s.now.E - s.e0) / -s.e0, s.now.V]); } };
  const rbStepAsync = (s, k) => {
    if (s._rbBusy || !s._rbSnap || !workerClient.active()) return;
    s._rbBusy = true;
    const gen = s._rbGen;
    workerClient.call('rbm_step', { sessionId: s._sid, k, h: s.h, opt: s.opt }).then(
      (res) => {
        s._rbBusy = false;
        if (gen !== s._rbGen || !s._rbSnap) return;
        s._rbSnap = { ...s._rbSnap, n: res.n, th: res.th, E: res.E, var: res.var, V: res.V, p: res.p };
        for (const pt of res.histPoints) s.hist.push(pt);
        const ms = res.elapsedMs;
        s.k = ms > 30 ? 1 : ms < 12 ? Math.min(3, (s.k || 1) + 1) : s.k;
        s.redraw?.();
        if (s._rbWarm > 0) { s._rbWarm -= 1; rbStepAsync(s, s.sh ? 3 : 1); }
      },
      () => { s._rbBusy = false; },
    );
  };
  const rbFresh = (s) => {
    if (!s.sh && s.al > 1) s.al = 1;
    if (!workerClient.active()) { rbFreshSync(s); return; }
    s._sid ||= workerClient.nextSid();
    s._rbGen = (s._rbGen || 0) + 1;
    s._rbBusy = true;
    s._rbWarm = s.sh ? 24 : 12;
    s.k = 0;
    const gen = s._rbGen;
    workerClient.latest(`rb:${s._sid}`, 'rbm_init', { sessionId: s._sid, N: +s.N, alpha: Math.round(s.al), shared: s.sh, seed: s.seed || 1, h: s.h, opt: s.opt },
      (res) => {
        if (gen !== s._rbGen) return;
        s._rbBusy = false;
        s._rbSnap = res;
        s.hist = [res.histPoint];
        s.redraw?.();
        if (s._rbWarm > 0) { s._rbWarm -= 1; rbStepAsync(s, s.sh ? 3 : 1); }
      },
      () => {
        s._rbBusy = false;
        if (!workerClient.active()) { rbFreshSync(s); s.redraw?.(); }
      });
  };
  DEMOS.rbm = {
    title: L('受限玻尔兹曼机学一条磁链：二十个数，顶替一千零二十四个', 'A restricted Boltzmann machine learns a magnetic chain: twenty numbers stand in for 1,024'), kind: 'exact',
    intro: L('十个小磁针连成一圈，相邻的喜欢朝同一个方向，横向的磁场又想把它们都放平。一共有 2¹⁰ = 1024 种排布，精确的波函数就是 1024 个数。这里换成一台受限玻尔兹曼机：下面一排是磁针，上面一排是看不见的隐藏神经元，波函数完全由连线的粗细决定，同一组权重沿着链平移共用，只有二十个数。让它跑：图二里能量误差一路掉到百万分之一上下。图三把 1024 个振幅逐个对照，点都落到对角线上，就是学会了。然后拖磁场：h = 2 时最容易，磁针各管各的；往下到 h = 1 的相变点附近，远处的磁针也互相牵连，误差要大几百倍以上。', 'Ten little magnets in a ring: neighbours like to point the same way, while a transverse field tries to lay them all flat. There are 2¹⁰ = 1,024 arrangements, so the exact wavefunction is 1,024 numbers. Here a restricted Boltzmann machine takes their place: the magnets are the lower row, unseen hidden neurons the upper row, and the wavefunction is fixed entirely by the strengths of the connections. The same weights are reused all along the chain, so there are only twenty numbers. Let it run: in the second figure the energy error drops to around one part in a million. The third figure compares all 1,024 amplitudes one by one; when the dots lie on the diagonal, it has learnt them. Then drag the field: h = 2 is the easiest, with every magnet minding its own business; further down, around the critical point h = 1, even distant magnets are correlated and the error is several hundred times larger or more.'),
    sel: [['opt', L('怎样改权重', 'How to update the weights'), [['sr', L('随机重构（自然梯度）', 'stochastic reconfiguration (natural gradient)')], ['adam', 'Adam'], ['gd', L('普通梯度', 'plain gradient')]], 'sr'], ['N', L('几个自旋', 'Number of spins'), [['8', L('8 个（256 个态）', '8 (256 states)')], ['10', L('10 个（1024 个态）', '10 (1,024 states)')]], '10']],
    ctl: [['h', L('横向磁场 h（以耦合 J 为单位）', 'Transverse field h (in units of the coupling J)'), 0.2, 2, 0.05, 1, (v) => v.toFixed(2)], ['al', L('隐藏神经元是自旋的几倍 α', 'Hidden neurons per spin α'), 1, 4, 1, 2, (v) => String(v)]],
    chk: [['sh', L('同一组权重沿链平移共用（把平移对称性写进去）', 'Reuse the same weights along the chain (build in translation symmetry)'), true]],
    btn: [[L('铁磁一侧 h = 0.5', 'Ferromagnetic side, h = 0.5'), { h: 0.5 }], [L('相变点 h = 1', 'Critical point, h = 1'), { h: 1 }], [L('顺磁一侧 h = 2', 'Paramagnetic side, h = 2'), { h: 2 }], [L('网络小一半', 'Half the network'), { al: 1 }], [L('网络大一倍', 'Twice the network'), { al: 4 }]],
    act: [[L('换一组随机权重重来', 'Restart from new random weights'), (s) => { s.seed = (s.seed || 1) + 1; rbFresh(s); }]],
    state: () => ({ seed: 1, _sid: workerClient.nextSid() }), autoplay: true, fps: 12,
    changed(s) { rbFresh(s); },
    tick(s) {
      if (!workerClient.active() || s.st) { if (s.st.n >= 400) rbFreshSync(s); const t = performance.now(); rbGoSync(s, s.k || 1); const ms = performance.now() - t; s.k = ms > 30 ? 1 : ms < 12 ? Math.min(3, (s.k || 1) + 1) : s.k; return s.st.n < 400; }
      if (s._rbBusy || !s._rbSnap) return true;
      if (s._rbSnap.n >= 400) { rbFresh(s); return true; }
      rbStepAsync(s, s.k || 1);
      return s._rbSnap.n < 400;
    },
    dispose(s) {
      s._rbGen = (s._rbGen || 0) + 1;
      s._rbBusy = false;
      s._rbWarm = 0;
      if (s._sid) { workerClient.cancel(`rb:${s._sid}`); workerClient.send('rbm_dispose', { sessionId: s._sid }); }
    },
    figs: [[0.3, L('下面的圆是自旋，上面的方块是隐藏神经元。连线金色是正的权重，蓝色是负的，越粗绝对值越大。', 'Circles below are spins, squares above hidden neurons. Gold connections are positive weights, blue negative; thicker means larger.')], [0.46, L('训练过程（对数坐标）：红线是能量的相对误差，要知道精确解才能画；金线是 V-score，只用能量和方差就能算。', 'Training (log scale): red is the relative energy error, which needs the exact solution; gold is the V-score, computed from energy and variance alone.')], [0.56, L('每个点是一种排布：横轴是精确的振幅，纵轴是网络给出的振幅。', 'Each dot is one arrangement of the magnets: across, its exact amplitude; up, the amplitude the network gives.')]],
    note: L('H = −Σσᶻᵢσᶻᵢ₊₁ − hΣσˣᵢ，周期边界。ψ(σ) = Πⱼ cosh(Σᵢ Wⱼᵢσᵢ)；共用权重时每组 N 个数平移 N 次，不带偏置，波函数自动满足平移和整体翻转对称；取消共用时每条连线各自独立，再加上偏置，参数多得多（为了跑得动，这时 α 固定为 1）。这是 Carleo 和 Troyer 2017 年的做法，权重取实数就够，因为这个哈密顿量的基态振幅全是正的；有阻挫的磁体振幅有正有负，难得多。体系小，所以每一步都把全部 2ᴺ 个态加一遍，没有抽样噪声；SR 的步子走大了、能量反而升高时，减半重试。真实计算里 N 有几十到几百，只能抽样。精确解两条路互相核对：Lanczos 对角化，和 Jordan–Wigner 变换后的自由费米子公式。V-score = N·Var(E)/(E − E∞)²，E∞ 是完全随机态的能量，这里是 0（Wu 等 2024 年，Science 386, 296）；它和真实误差大致同进同退，差一个量级上下，所以在没有精确解的体系里可以拿来估计还差多远，但它不是误差的上界。', 'H = −Σσᶻᵢσᶻᵢ₊₁ − hΣσˣᵢ with periodic boundaries. ψ(σ) = Πⱼ cosh(Σᵢ Wⱼᵢσᵢ). With shared weights each set of N numbers is shifted N times and there are no biases, so translation and global spin-flip symmetry hold automatically; without sharing every connection is independent, biases are added, and there are far more parameters (to keep it fast, α is then fixed at 1). This is the approach of Carleo and Troyer (2017). Real weights suffice because all ground-state amplitudes of this Hamiltonian are positive; frustrated magnets have amplitudes of both signs and are much harder. The system is small, so each step sums over all 2ᴺ states and there is no sampling noise; if an SR step is too long and the energy goes up, it is halved and tried again. Real calculations have tens to hundreds of spins and must sample. The exact solution is obtained in two independent ways: Lanczos diagonalisation, and the free-fermion formula after a Jordan–Wigner transformation. V-score = N·Var(E)/(E − E∞)², where E∞ is the energy of a completely random state, here 0 (Wu et al., 2024, Science 386, 296). It rises and falls with the true error to within about an order of magnitude, so it can tell roughly how far off a calculation is when no exact answer exists; it is not an upper bound on the error.'),
    draw(s, [cv, tv, av], c) {
      const sync = !workerClient.active() || !!s.st;
      if (sync) {
        if (!s.st) rbFreshSync(s);
        warm(s, () => rbGoSync(s, s.sh ? 3 : 1));
      }
      if (!sync && !s._rbSnap) {
        const N = +s.N, al = s.sh ? Math.round(s.al) : 1, Kh = al * N, P = s.sh ? al * N : al * N * N + al * N + N;
        const { ctx, w, h } = fit(cv), xv = (i) => 24 + ((w - 48) * (i + 0.5)) / N, xh = (j) => 14 + ((w - 28) * (j + 0.5)) / Kh, yv = h - 22, yh = 20;
        const q = clamp((w - 28) / Kh / 2 - 1.5, 2, 6); for (let j = 0; j < Kh; j++) { ctx.fillStyle = c.accent; ctx.fillRect(xh(j) - q, yh - q, 2 * q, 2 * q); } for (let i = 0; i < N; i++) ball(ctx, xv(i), yv, 8, c, '');
        plot(tv, { logy: true, x: [0, 80], y: [-9, 1.3], xl: L('训练步数', 'training steps'), yl: L('误差 / V-score', 'error / V-score'), series: [] });
        plot(av, { logx: true, logy: true, x: [-4, 0.05], y: [-4, 0.05], xt: ticksDec(-4), yt: ticksDec(-4), xl: L('精确的振幅', 'exact amplitude'), yl: L('网络的振幅', 'network amplitude'), series: [{ xs: [1e-4, 1], ys: [1e-4, 1], color: c.muted, dash: [5, 4], width: 1.4 }] });
        return [[L('网络的能量', 'Energy of the network'), '—'], [L('精确的能量', 'Exact energy'), fix(M.isingExact(N, s.h), 6)], [L('相对误差', 'Relative error'), '—', true], ['V-score', '—', true], [L('能量的方差', 'Energy variance'), '—'], [L('参数个数 / 振幅个数', 'Parameters / amplitudes'), `${P} / ${1 << N}`], [L('训练了', 'Trained for'), L('0 步', '0 steps')]];
      }
      const st = sync ? s.st : s._rbSnap, now = sync ? s.now : s._rbSnap, e0 = sync ? s.e0 : s._rbSnap.e0, ed = sync ? s.ed : s._rbSnap.ed;
      const N = st.N, Kh = st.alpha * N, { ctx, w, h } = fit(cv), xv = (i) => 24 + ((w - 48) * (i + 0.5)) / N, xh = (j) => 14 + ((w - 28) * (j + 0.5)) / Kh, yv = h - 22, yh = 20, W = (j, i) => (st.shared ? st.th[Math.floor(j / N) * N + ((i - (j % N) + N) % N)] : st.th[j * N + i]);
      let m = 1e-9; for (let j = 0; j < Kh; j++) for (let i = 0; i < N; i++) m = Math.max(m, Math.abs(W(j, i)));
      for (let j = 0; j < Kh; j++) for (let i = 0; i < N; i++) { const v = W(j, i), a = Math.abs(v) / m; if (a < 0.06) continue; ctx.strokeStyle = v > 0 ? c.gold : c.info; ctx.globalAlpha = 0.12 + 0.75 * a * a; ctx.lineWidth = 0.4 + 2.4 * a; ctx.beginPath(); ctx.moveTo(xh(j), yh + 5); ctx.lineTo(xv(i), yv - 8); ctx.stroke(); } ctx.globalAlpha = 1;
      const q = clamp((w - 28) / Kh / 2 - 1.5, 2, 6); for (let j = 0; j < Kh; j++) { ctx.fillStyle = c.accent; ctx.fillRect(xh(j) - q, yh - q, 2 * q, 2 * q); } for (let i = 0; i < N; i++) ball(ctx, xv(i), yv, 8, c, '');
      const Hs = s.hist, xs = Hs.map((r) => r[0]);
      plot(tv, { logy: true, x: [0, Math.max(80, xs[xs.length - 1])], y: [-9, 1.3], xl: L('训练步数', 'training steps'), yl: L('误差 / V-score', 'error / V-score'), series: [{ xs, ys: Hs.map((r) => Math.max(r[2], 1e-12)), color: c.gold, width: 2.2, label: 'V-score' }, { xs, ys: Hs.map((r) => Math.max(r[1], 1e-12)), color: c.danger, width: 2.6, label: L('能量的相对误差', 'relative energy error') }] });
      const p = now.p, X0 = [], Y0 = []; let lo = 1; for (let k = 0; k < ed.length; k++) { X0.push(ed[k]); Y0.push(Math.sqrt(p[k])); if (ed[k] < lo) lo = ed[k]; } const l0 = Math.max(-5.5, Math.floor(lg(lo) * 2) / 2 - 0.3);
      plot(av, { logx: true, logy: true, x: [l0, 0.05], y: [l0, 0.05], xt: ticksDec(l0), yt: ticksDec(l0), xl: L('精确的振幅', 'exact amplitude'), yl: L('网络的振幅', 'network amplitude'), series: [{ xs: [e10(l0), 1], ys: [e10(l0), 1], color: c.muted, dash: [5, 4], width: 1.4 }, { xs: X0, ys: Y0, dots: 2.4, color: c.accent, alpha: 0.6 }] });
      const R = Hs[Hs.length - 1];
      return [[L('网络的能量', 'Energy of the network'), fix(now.E, 6)], [L('精确的能量', 'Exact energy'), fix(e0, 6)], [L('相对误差', 'Relative error'), fmt(Math.max(R[1], 0), 2), true], ['V-score', fmt(R[2], 2), true], [L('能量的方差', 'Energy variance'), fmt(now.var, 2)], [L('参数个数 / 振幅个数', 'Parameters / amplitudes'), `${st.P} / ${1 << N}`], [L('训练了', 'Trained for'), L(`${st.n} 步`, `${st.n} steps`)]];
    },
  };
  const ticksDec = (l0) => { const t = []; for (let k = Math.ceil(l0); k <= 0; k++) t.push(k); return t; };

  // ── 11. 断键 ──────────────────────────────────────────────────────
  const RS = [0.5, 0.8, 1.1, 1.4, 1.6, 1.8, 2.1, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 8, 9, 10];
  // 算过的键长存着；最近的一个当新键长的起点。half 是算了一半的（先试探函数、下一帧再精确解），曲线就这样一点一点补全
  const H2 = { G: null, pts: new Map(), half: null };
  const h2Key = (R) => R.toFixed(2), h2Near = (R) => { let b = null, d = 1e9; for (const p of H2.pts.values()) if (Math.abs(p.R - R) < d) { d = Math.abs(p.R - R); b = p; } return b || {}; };
  const h2At = (R) => { const k = h2Key(R); H2.G ||= M.h2Grid(); if (!H2.pts.has(k)) H2.pts.set(k, M.h2Point(H2.G, R, h2Near(R))); return H2.pts.get(k); };
  const h2Fill = (R0) => { const left = RS.filter((R) => !H2.pts.has(h2Key(R))); if (!left.length) return false; if (H2.half) { H2.pts.set(h2Key(H2.half.R), M.h2Exact(H2.G, H2.half)); H2.half = null; } else { const R = left.sort((a, b) => Math.abs(a - R0) - Math.abs(b - R0))[0]; H2.half = M.h2Trial(H2.G, R, h2Near(R)); } return true; };
  const H2W = { At: null, gridMeta: null, pts: new Map(), curve: [], hasMore: true };
  const h2FillAsync = (s) => {
    if (s._h2Disposed || s._h2Filling || s._h2AtBusy || !H2W.hasMore || !workerClient.active()) return;
    s._h2Filling = true;
    const dgen = s._h2DisposeGen || 0;
    workerClient.call('dissoc_fill', { R: s.R }).then(
      (res) => {
        s._h2Filling = false;
        if (s._h2Disposed || dgen !== (s._h2DisposeGen || 0)) return;
        H2W.At = res.At;
        H2W.gridMeta = res.gridMeta;
        H2W.curve = res.curve;
        H2W.hasMore = res.hasMore;
        s.redraw?.();
        if (res.hasMore && !s._h2AtBusy) h2FillAsync(s);
      },
      () => { s._h2Filling = false; },
    );
  };
  const h2Request = (s) => {
    if (!workerClient.active()) return;
    s._sid ||= workerClient.nextSid();
    s._h2Disposed = false;
    const k = h2Key(s.R);
    if (H2W.pts.has(k)) {
      s._h2Point = H2W.pts.get(k);
      if (H2W.hasMore) h2FillAsync(s);
      return;
    }
    s._h2AtBusy = true;
    const gen = (s._h2Gen = (s._h2Gen || 0) + 1);
    workerClient.latest(`h2:${s._sid}`, 'dissoc_at', { R: s.R },
      (res) => {
        s._h2AtBusy = false;
        if (s._h2Disposed || gen !== s._h2Gen) return;
        H2W.At = res.At;
        H2W.gridMeta = res.gridMeta;
        H2W.pts.set(h2Key(res.R), res.point);
        H2W.curve = res.curve;
        H2W.hasMore = res.hasMore;
        s._h2Point = res.point;
        s.redraw?.();
        if (res.hasMore) h2FillAsync(s);
      },
      () => {
        s._h2AtBusy = false;
        if (!workerClient.active()) { s._h2Sync = true; s.redraw?.(); }
      });
  };
  DEMOS.dissoc = {
    title: L('把 H₂ 拉断：一个行列式错在哪里，让轨道“看得见对方”怎样救回来', 'Pulling H₂ apart: where one determinant goes wrong, and how orbitals that see the other electron repair it'), kind: 'toy',
    intro: L('一维的 H₂ 模型，两个电子的薛定谔方程可以在格点上直接解出来，所以谁对谁错一目了然。绿线是精确的能量曲线，蓝线是一个行列式（限制性 Hartree–Fock）：键长合适时还过得去，拉开就越错越多。图二说明原因：横轴、纵轴是两个电子的位置，精确解在拉开时只剩两块（一个原子一个电子），行列式却硬留着四块，有一半的机会两个电子挤在同一个原子上。金线仍然只用一个行列式，但是轨道会看另一个电子在哪里：你在右边，我就往左边去。五个参数，误差从几个电子伏特降到零点一。FermiNet 这类网络的核心就是这一招。', 'In this one-dimensional model of H₂ the two-electron Schrödinger equation can be solved directly on a grid, so there is no doubt about who is right. The green curve is exact; the blue one is a single determinant (restricted Hartree–Fock): tolerable near the equilibrium bond length, worse and worse as the bond stretches. The second figure shows why. Its axes are the positions of the two electrons: when the bond is stretched the exact solution has only two spots (one electron on each atom), while the determinant insists on four, giving even odds that both electrons crowd onto the same atom. The gold curve still uses a single determinant, but each orbital looks at where the other electron is: you are on the right, so I lean to the left. Five parameters, and the error falls from several electronvolts to about a tenth of one. This is the central trick of networks like FermiNet.'),
    ctl: [['R', L('两个原子核的距离 R（a₀）', 'Distance between the nuclei R (a₀)'), 0.5, 10, 0.1, 5, (v) => `${v.toFixed(1)} a₀`], ['y', L('电子 2 现在在哪里（图三，a₀）', 'Where electron 2 is now (figure 3, a₀)'), -7, 7, 0.5, 2.5, (v) => fix(v, 1)]],
    chk: [['jas', L('也画出“一个行列式 × 只看距离的 Jastrow”（紫色虚线）', 'Also draw “one determinant × a distance-only Jastrow” (violet dashes)'), false]],
    btn: [[L('平衡键长（1.6）', 'Equilibrium (1.6)'), { R: 1.6, y: 1 }], [L('拉长（3）', 'Stretched (3)'), { R: 3, y: 1.5 }], [L('快断了（5）', 'Nearly broken (5)'), { R: 5, y: 2.5 }], [L('断开（9）', 'Broken (9)'), { R: 9, y: 4.5 }]],
    state: () => ({ k: 0, _sid: workerClient.nextSid() }),
    changed(s, k) { if (k !== 'y' && k !== 'jas') h2Request(s); },
    dispose(s) {
      s._h2Disposed = true;
      s._h2DisposeGen = (s._h2DisposeGen || 0) + 1;
      s._h2Gen = (s._h2Gen || 0) + 1;
      s._h2Filling = false;
      s._h2AtBusy = false;
      if (s._sid) workerClient.cancel(`h2:${s._sid}`);
    },
    figs: [[0.52, L('能量（相对两个分开的氢原子，eV）。绿：精确；蓝：一个行列式，普通的轨道；金：一个行列式，看得见对方的轨道；打开 Jastrow 以后多一条紫色虚线。', 'Energy relative to two separate hydrogen atoms (eV). Green: exact; blue: one determinant of plain orbitals; gold: one determinant of orbitals aware of the other electron; switching on the Jastrow factor adds a dashed violet line.')], [0.35, L('两个电子位置的联合概率 |ψ(x₁, x₂)|²，横轴是电子 1，纵轴是电子 2。左上和右下：一边一个；右上和左下：两个在同一边。', 'Joint probability |ψ(x₁, x₂)|² of the two electrons: electron 1 across, electron 2 up. Upper left and lower right: one on each side; upper right and lower left: both on the same side.')], [0.4, L('电子 2 停在红点时，电子 1 会在哪里（竖虚线是两个原子核）。用滑杆挪动电子 2：蓝线一动不动，绿线和金线会跑到另一边去。', 'Where electron 1 is likely to be while electron 2 sits at the red dot (dashed lines mark the nuclei). Move electron 2 with the slider: the blue curve does not react, the green and gold ones move to the other side.')]],
    note: L('一维模型：所有库仑作用都换成 1/√(x² + 1)，包括核间排斥，和 Wagner、Stoudenmire、Burke、White 2012 年的参考计算相同；他们给出的氢原子能量 −0.66978 Eh、键能 3.07 eV、平衡键长 1.60 a₀，这里都重现。精确解：sinc 格点（间距 0.5 a₀，±12 a₀）上的两电子哈密顿量用 Lanczos 对角化，格点误差约 10⁻⁵ Eh。一个行列式：两个电子共用一个自洽轨道；波函数是 φ(x₁)φ(x₂)，所以“两个电子在同一边”的概率永远正好是 50 %。看得见对方的轨道：φ(x₁; x₂) = g(左)[1 + τ tanh κx₂] + g(右)[1 − τ tanh κx₂]，g(x) = (1 + qs)e^(−ζs)，s = √(x² + 1)，再乘一个 Jastrow e^(−A/√(u² + 1))；五个参数在每个键长上让能量最低。只加 Jastrow（τ = 0）能救回一部分，拉开时仍差约 1 eV。允许两个自旋用不同轨道的 UHF 也能在远处得到对的能量，代价是自旋不对；这里没有画。两个自旋相反的电子的基态没有节面，所以这个演示和节面无关；分子里的多电子断键还要加上节面的难处。', 'A one-dimensional model: every Coulomb interaction, including the repulsion of the nuclei, is replaced by 1/√(x² + 1), as in the reference calculations of Wagner, Stoudenmire, Burke and White (2012); their hydrogen atom energy −0.66978 Eh, binding energy 3.07 eV and bond length 1.60 a₀ are all reproduced here. Exact: the two-electron Hamiltonian on a sinc grid (spacing 0.5 a₀, ±12 a₀) is diagonalised by Lanczos; the grid error is about 10⁻⁵ Eh. One determinant: both electrons share one self-consistent orbital, the wavefunction is φ(x₁)φ(x₂), and the probability of finding both on the same side is therefore always exactly 50 %. Orbitals that see the other electron: φ(x₁; x₂) = g(left)[1 + τ tanh κx₂] + g(right)[1 − τ tanh κx₂] with g(x) = (1 + qs)e^(−ζs), s = √(x² + 1), times a Jastrow factor e^(−A/√(u² + 1)); the five parameters minimise the energy at every bond length. The Jastrow alone (τ = 0) recovers part of the error but is still about 1 eV off when the bond is stretched. UHF, which lets the two spins use different orbitals, also gets the energy right at long distance, at the price of a wrong spin state; it is not drawn here. The ground state of two electrons of opposite spin has no node, so nodes play no part in this demo; breaking bonds in real molecules adds that difficulty on top.'),
    draw(s, [cv, dv, ov], c) {
      const sync = !workerClient.active() || !!s._h2Sync;
      const labels = [L('精确', 'exact'), L('一个行列式', 'one determinant'), L('看得见对方', 'aware orbitals')];
      if (!sync) {
        const P = s._h2Point || H2W.pts.get(h2Key(s.R));
        if (!P || !H2W.gridMeta) {
          plot(cv, { x: [0.4, 10], y: [-3.6, 8], xl: L('两个原子核的距离 R（a₀）', 'distance between the nuclei R (a₀)'), yl: L('能量（eV）', 'energy (eV)'), series: [], hmarks: [{ y: 0, color: c.muted }] });
          const { ctx, w, h } = fit(dv), gap = 12, side = Math.min((w - 2 * gap - 8) / 3, h - 26), x0 = (w - 3 * side - 2 * gap) / 2;
          labels.forEach((lab, i) => { const X = x0 + i * (side + gap), Y = 20 + Math.max(0, (h - 26 - side) / 2); ctx.strokeStyle = c.line; ctx.lineWidth = 1; ctx.strokeRect(X, Y, side, side); ctx.fillStyle = c.ink; ctx.font = font(12, 600); ctx.textAlign = 'center'; ctx.fillText(lab, X + side / 2, Y - 7); });
          plot(ov, { x: [-8, 8], y: [0, 1], xl: L('电子 1 的位置 x₁（a₀）', 'position of electron 1, x₁ (a₀)'), yl: L('概率密度', 'probability density'), series: [], after({ ctx: g, X, pad, H, Y }) { g.strokeStyle = c.muted; g.setLineDash([4, 4]); for (const r of [-s.R / 2, s.R / 2]) { g.beginPath(); g.moveTo(X(r), pad.t); g.lineTo(X(r), pad.t + H); g.stroke(); } g.setLineDash([]); g.fillStyle = c.danger; g.beginPath(); g.arc(X(s.y), Y(0) - 6, 6, 0, 2 * PI); g.fill(); } });
          return [[L('精确的能量', 'Exact energy'), '—'], [L('误差：一个行列式', 'Error: one determinant'), '—', true], ...(s.jas ? [[L('误差：加上 Jastrow', 'Error: with a Jastrow'), '—']] : []), [L('误差：看得见对方的轨道', 'Error: aware orbitals'), '—', true], [L('这两个误差合 kcal/mol', 'These two errors in kcal/mol'), '—'], [L('两个电子在同一边：精确 / 行列式', 'Both on one side: exact / determinant'), '—'], [L('轨道偏开的程度', 'Lean of the aware orbitals'), '—']];
        }
        const G = H2W.gridMeta, At = H2W.At, all = H2W.curve, xs = all.map((p) => p.R), ev = (E) => (E - At) * HA, cur = (k) => spline(xs, all.map((p) => ev(p[k])));
        plot(cv, { x: [0.4, 10], y: [-3.6, 8], xl: L('两个原子核的距离 R（a₀）', 'distance between the nuclei R (a₀)'), yl: L('能量（eV）', 'energy (eV)'), series: [{ ...cur('EHF'), color: c.info, width: 2.4, label: L('普通', 'plain') }, { ...cur('E'), color: c.accent, width: 5, alpha: 0.5, label: L('精确', 'exact') }, { ...cur('Eaw'), color: c.gold, width: 2.2, label: L('看得见', 'aware') }, ...(s.jas ? [{ ...cur('Eja'), color: c.violet, width: 2.2, dash: [7, 4], label: 'Jastrow' }] : [])], hmarks: [{ y: 0, color: c.muted }], marks: [{ x: P.R, y: ev(P.EHF), color: c.danger }] });
        const { ctx, w, h } = fit(dv), gap = 12, side = Math.min((w - 2 * gap - 8) / 3, h - 26), x0 = (w - 3 * side - 2 * gap) / 2, nn = 2 * G.m + 1, lim = 8, k0 = G.m - Math.round(lim / G.h), nk = nn - 2 * k0, col = [c.accent, c.info, c.gold], D = P.D;
        D.forEach((d, i) => { const X = x0 + i * (side + gap), Y = 20 + Math.max(0, (h - 26 - side) / 2), sub = new Float64Array(nk * nk); let m = 0; for (let b = 0; b < nk; b++) for (let a = 0; a < nk; a++) { const v = d[(b + k0) * nn + a + k0]; sub[b * nk + a] = v; m = Math.max(m, v); } const q = rgb(ctx, col[i]); heat(ctx, X, Y, side, side, sub, nk, nk, (v) => [q[0], q[1], q[2], 0.95 * Math.sqrt(v / m)]);
          ctx.strokeStyle = c.line; ctx.lineWidth = 1; ctx.strokeRect(X, Y, side, side); ctx.beginPath(); ctx.moveTo(X + side / 2, Y); ctx.lineTo(X + side / 2, Y + side); ctx.moveTo(X, Y + side / 2); ctx.lineTo(X + side, Y + side / 2); ctx.stroke(); ctx.fillStyle = c.ink; ctx.font = font(12, 600); ctx.textAlign = 'center'; ctx.fillText(labels[i], X + side / 2, Y - 7); });
        const j = clamp(Math.round(s.y / G.h) + G.m, 0, nn - 1), gx = lin(-8, 8, 161), sinc = (t) => (Math.abs(t) < 1e-9 ? 1 : Math.sin(PI * t) / (PI * t)), cond = D.map((d) => { let z = 0; for (let i = 0; i < nn; i++) z += d[j * nn + i]; return gx.map((x) => { let v = 0; for (let i = 0; i < nn; i++) v += Math.sqrt(d[j * nn + i]) * sinc(x / G.h - i + G.m); return (v * v) / (z * G.h); }); }), top = Math.max(...cond.flat()) * 1.18;
        plot(ov, { x: [-8, 8], y: [0, top], xl: L('电子 1 的位置 x₁（a₀）', 'position of electron 1, x₁ (a₀)'), yl: L('概率密度', 'probability density'), series: [{ xs: gx, ys: cond[1], color: c.info, width: 2.2 }, { xs: gx, ys: cond[0], color: c.accent, width: 4.5, alpha: 0.55 }, { xs: gx, ys: cond[2], color: c.gold, width: 2 }], after({ ctx: g, X, pad, H, Y }) { g.strokeStyle = c.muted; g.setLineDash([4, 4]); for (const r of [-P.R / 2, P.R / 2]) { g.beginPath(); g.moveTo(X(r), pad.t); g.lineTo(X(r), pad.t + H); g.stroke(); } g.setLineDash([]); g.fillStyle = c.danger; g.beginPath(); g.arc(X((j - G.m) * G.h), Y(0) - 6, 6, 0, 2 * PI); g.fill(); g.font = font(11, 700); const right = s.y > 3; g.textAlign = right ? 'right' : 'left'; g.fillText(L('电子 2', 'electron 2'), X((j - G.m) * G.h) + (right ? -11 : 11), Y(0) - 9); } });
        const ion = P.ion, er = (E) => `${fix((E - P.E) * HA, 2)} eV`, kc = (E) => fix((E - P.E) * KC, 1);
        return [[L('精确的能量', 'Exact energy'), `${fix(P.E, 4)} Eh`], [L('误差：一个行列式', 'Error: one determinant'), no(er(P.EHF)), true], ...(s.jas ? [[L('误差：加上 Jastrow', 'Error: with a Jastrow'), er(P.Eja)]] : []), [L('误差：看得见对方的轨道', 'Error: aware orbitals'), yes(er(P.Eaw)), true], [L('这两个误差合 kcal/mol', 'These two errors in kcal/mol'), `${kc(P.EHF)} / ${kc(P.Eaw)}`], [L('两个电子在同一边：精确 / 行列式', 'Both on one side: exact / determinant'), `${pc(ion[0], 1)} / ${pc(ion[1], 0)}`], [L('轨道偏开的程度', 'Lean of the aware orbitals'), fix(P.awX[2] * Math.tanh(P.awX[3] * P.R / 2), 2)]];
      }
      const P = h2At(s.R), G = H2.G, At = memo('h2atom', () => 2 * M.h2Atom(G)); if (h2Fill(s.R)) s.redraw?.();
      const all = [...H2.pts.values()].sort((a, b) => a.R - b.R), xs = all.map((p) => p.R), ev = (E) => (E - At) * HA, cur = (k) => spline(xs, all.map((p) => ev(p[k])));
      plot(cv, { x: [0.4, 10], y: [-3.6, 8], xl: L('两个原子核的距离 R（a₀）', 'distance between the nuclei R (a₀)'), yl: L('能量（eV）', 'energy (eV)'), series: [{ ...cur('EHF'), color: c.info, width: 2.4, label: L('普通', 'plain') }, { ...cur('E'), color: c.accent, width: 5, alpha: 0.5, label: L('精确', 'exact') }, { ...cur('Eaw'), color: c.gold, width: 2.2, label: L('看得见', 'aware') }, ...(s.jas ? [{ ...cur('Eja'), color: c.violet, width: 2.2, dash: [7, 4], label: 'Jastrow' }] : [])], hmarks: [{ y: 0, color: c.muted }], marks: [{ x: s.R, y: ev(P.EHF), color: c.danger }] });
      const C = [[labels[0], P.ex.psi], [labels[1], M.h2FromOrbital(G, P.hf.f)], [labels[2], M.h2AwareC(G, s.R, P.aw.x)]], { ctx, w, h } = fit(dv), gap = 12, side = Math.min((w - 2 * gap - 8) / 3, h - 26), x0 = (w - 3 * side - 2 * gap) / 2, nn = 2 * G.m + 1, lim = 8, k0 = G.m - Math.round(lim / G.h), nk = nn - 2 * k0, col = [c.accent, c.info, c.gold], D = C.map(([, v]) => M.h2Density(G, v));
      D.forEach((d, i) => { const X = x0 + i * (side + gap), Y = 20 + Math.max(0, (h - 26 - side) / 2), sub = new Float64Array(nk * nk); let m = 0; for (let b = 0; b < nk; b++) for (let a = 0; a < nk; a++) { const v = d[(b + k0) * nn + a + k0]; sub[b * nk + a] = v; m = Math.max(m, v); } const q = rgb(ctx, col[i]); heat(ctx, X, Y, side, side, sub, nk, nk, (v) => [q[0], q[1], q[2], 0.95 * Math.sqrt(v / m)]);
        ctx.strokeStyle = c.line; ctx.lineWidth = 1; ctx.strokeRect(X, Y, side, side); ctx.beginPath(); ctx.moveTo(X + side / 2, Y); ctx.lineTo(X + side / 2, Y + side); ctx.moveTo(X, Y + side / 2); ctx.lineTo(X + side, Y + side / 2); ctx.stroke(); ctx.fillStyle = c.ink; ctx.font = font(12, 600); ctx.textAlign = 'center'; ctx.fillText(C[i][0], X + side / 2, Y - 7); });
      // 格点之间用 sinc 函数插值（和格点方法本身是同一套基函数），曲线就不会有折角
      const j = clamp(Math.round(s.y / G.h) + G.m, 0, nn - 1), gx = lin(-8, 8, 161), sinc = (t) => (Math.abs(t) < 1e-9 ? 1 : Math.sin(PI * t) / (PI * t)), cond = D.map((d) => { let z = 0; for (let i = 0; i < nn; i++) z += d[j * nn + i]; return gx.map((x) => { let v = 0; for (let i = 0; i < nn; i++) v += Math.sqrt(d[j * nn + i]) * sinc(x / G.h - i + G.m); return (v * v) / (z * G.h); }); }), top = Math.max(...cond.flat()) * 1.18;
      plot(ov, { x: [-8, 8], y: [0, top], xl: L('电子 1 的位置 x₁（a₀）', 'position of electron 1, x₁ (a₀)'), yl: L('概率密度', 'probability density'), series: [{ xs: gx, ys: cond[1], color: c.info, width: 2.2 }, { xs: gx, ys: cond[0], color: c.accent, width: 4.5, alpha: 0.55 }, { xs: gx, ys: cond[2], color: c.gold, width: 2 }], after({ ctx: g, X, pad, H, Y }) { g.strokeStyle = c.muted; g.setLineDash([4, 4]); for (const r of [-s.R / 2, s.R / 2]) { g.beginPath(); g.moveTo(X(r), pad.t); g.lineTo(X(r), pad.t + H); g.stroke(); } g.setLineDash([]); g.fillStyle = c.danger; g.beginPath(); g.arc(X((j - G.m) * G.h), Y(0) - 6, 6, 0, 2 * PI); g.fill(); g.font = font(11, 700); const right = s.y > 3; g.textAlign = right ? 'right' : 'left'; g.fillText(L('电子 2', 'electron 2'), X((j - G.m) * G.h) + (right ? -11 : 11), Y(0) - 9); } });
      const ion = C.map(([, v]) => M.h2Ionic(G, v)), er = (E) => `${fix((E - P.E) * HA, 2)} eV`, kc = (E) => fix((E - P.E) * KC, 1);
      return [[L('精确的能量', 'Exact energy'), `${fix(P.E, 4)} Eh`], [L('误差：一个行列式', 'Error: one determinant'), no(er(P.EHF)), true], ...(s.jas ? [[L('误差：加上 Jastrow', 'Error: with a Jastrow'), er(P.Eja)]] : []), [L('误差：看得见对方的轨道', 'Error: aware orbitals'), yes(er(P.Eaw)), true], [L('这两个误差合 kcal/mol', 'These two errors in kcal/mol'), `${kc(P.EHF)} / ${kc(P.Eaw)}`], [L('两个电子在同一边：精确 / 行列式', 'Both on one side: exact / determinant'), `${pc(ion[0], 1)} / ${pc(ion[1], 0)}`], [L('轨道偏开的程度', 'Lean of the aware orbitals'), fix(P.aw.x[2] * Math.tanh(P.aw.x[3] * s.R / 2), 2)]];
    },
  };

  // ── 12. 代价 ──────────────────────────────────────────────────────
  const SYS = { bicyclobutane: L('二环丁烷', 'bicyclobutane'), zinc: L('锌原子', 'zinc atom'), benzene: L('苯', 'benzene'), dimer: L('苯二聚体', 'benzene dimer') };
  DEMOS.cost = {
    title: L('代价怎么涨：电子数翻一倍，机时变成几倍', 'How the cost grows: double the electrons, and the computer time multiplies by how much?'), kind: 'data',
    intro: L('图一是论文里写明的训练机时，横轴是电子数：从苯（42 个电子）到苯二聚体（84 个），Psiformer 从 1768 个 A100 小时涨到 10695 个。图二以苯为 1，看电子数变多时各种方法的代价变成几倍，用的都是论文自己报告的指数。拖动电子数：CCSD(T) 那条最陡，翻一倍就是 128 倍。可是神经网络那几条说的只是“每走一步”，体系大了要走的步数也更多；勾上“把步数也算进去”，差距立刻缩小。', 'The first figure shows training times stated in papers against the number of electrons: from benzene (42 electrons) to the benzene dimer (84), Psiformer goes from 1,768 A100 hours to 10,695. The second sets benzene to 1 and shows by what factor each method’s cost grows, using only the exponents the papers themselves report. Drag the number of electrons: CCSD(T) is the steepest, 128 times for every doubling. But the neural-network lines count only one optimisation step, and larger systems also need more steps. Tick “Count the extra steps too” and the gap narrows at once.'),
    ctl: [['n', L('电子数 n', 'Number of electrons n'), 42, 500, 1, 84, (v) => String(v)]],
    chk: [['st', L('把步数也算进去（达到同样的绝对误差，步数约 ∝ n²·³）', 'Count the extra steps too (about ∝ n²·³ for the same absolute error)'), false]],
    btn: [[L('苯二聚体（84）', 'Benzene dimer (84)'), { n: 84 }], [L('180 个电子', '180 electrons'), { n: 180 }], [L('500 个电子', '500 electrons'), { n: 500 }]],
    figs: [[0.5, L('论文里写明的训练机时（A100 GPU 小时，双对数坐标）。金：Psiformer；绿：FermiNet；红：LapNet（Forward Laplacian）。虚线是过苯的三次方。', 'Training times stated in the papers (A100 GPU hours, log–log). Gold: Psiformer; green: FermiNet; red: LapNet (Forward Laplacian). The dashed line is a cubic through benzene.')], [0.5, L('代价是苯的几倍（双对数坐标，只有指数来自论文，绝对高低不能互相比）。蓝：CCSD(T)；灰虚线：神经网络，理论；金：神经网络，实测；绿：FiRE，实测。', 'Cost relative to benzene (log–log; only the exponents come from papers, and absolute heights cannot be compared). Blue: CCSD(T); grey dashes: neural networks in theory; gold: neural networks as timed; green: FiRE as timed.')], ['html']],
    note: L('机时：Psiformer 论文（von Glehn、Spencer、Pfau 2023 年，arXiv:2211.13672，表 9）的“小”网络，训练 20 万步，机时含预训练；LapNet 的 1800 小时出自 Forward Laplacian 论文（Li 等，Nature Machine Intelligence 6, 209，2024 年）的正文，同样是苯二聚体。指数：CCSD(T) 的 n⁷ 和神经网络每步 n⁴ 的理论渐近，Psiformer 和 FiRE 两篇论文都写了；“现有的神经网络实测 n^3.0，FiRE 到 500 个价电子实测 n^2.3”出自 FiRE 论文（Scherbela 等，预印本 arXiv:2504.06087；它让每个电子只看一定距离以内的邻居），步数 ∝ n^2.3 也是它从累积烯和并苯的训练曲线外推的经验规律，不是定理。把步数算进去，现有网络是 3.0 + 2.3 = 5.3，和 LAVA 预印本（Jiang 等，arXiv:2508.02570）直接量出来的“保持化学精度，全程机时 ∝ n^5.3”碰巧一样；两者的量法不同，不能当成互相证明。要小心三点。FiRE 和步数的指数是对价电子数说的（内层电子用赝势代替），这里一律当成电子数。指数不等于谁快：每种方法前面的系数不同，图二把它们都在苯这里对齐了，所以看不出绝对的机时；CCSD(T) 另外还带着基组误差和单参考的假设。最后，这里的“同样误差”指绝对能量，化学关心的能量差往往能抵消掉一部分误差。', 'Times: the “small” networks in Table 9 of the Psiformer paper (von Glehn, Spencer and Pfau, 2023, arXiv:2211.13672), 200,000 training steps, with pretraining included in the time; LapNet’s 1,800 hours are from the text of the Forward Laplacian paper (Li et al., Nature Machine Intelligence 6, 209, 2024), also for the benzene dimer. Exponents: n⁷ for CCSD(T) and the theoretical n⁴ per step for neural networks are stated in both the Psiformer and the FiRE paper; “n^3.0 measured for existing neural wavefunctions, n^2.3 for FiRE up to 500 valence electrons” is from the FiRE paper (Scherbela et al., preprint arXiv:2504.06087; there each electron looks only at neighbours within a cutoff), and so is the growth of the number of steps, ∝ n^2.3, an empirical rule extrapolated from training curves of cumulenes and acenes, not a theorem. Counting the steps, existing networks come to 3.0 + 2.3 = 5.3, which happens to equal what the LAVA preprint (Jiang et al., arXiv:2508.02570) measured directly, a total run time ∝ n^5.3 at fixed chemical accuracy; the two were measured differently and do not prove each other. Three cautions. The exponents for FiRE and for the number of steps refer to valence electrons (core electrons replaced by pseudopotentials); here they are applied to the electron count as it is. An exponent does not say who is faster: each method has its own prefactor, and because the second figure lines them all up at benzene it cannot show absolute times; CCSD(T) also carries a basis-set error and the assumption of a single reference. And “the same error” here means the absolute energy; the energy differences chemists want often cancel part of it.'),
    draw(s, [hv, rv, tb], c) {
      const H = M.COST.hours, pts = (k) => H.filter((x) => x[k]).map((x) => [x.n, x[k]]), ns = [28, 150];
      plot(hv, { logx: true, logy: true, x: [lg(25), lg(175)], y: [2.3, 4.6], xt: [30, 42, 60, 84, 120].map(lg), xf: (t) => String(Math.round(e10(t))), yt: [2.301, 2.699, 3, 3.301, 3.699, 4, 4.301], yf: (t) => String(Math.round(e10(t) / 100) * 100).replace(/(\d)(\d{3})$/, '$1 $2'), xl: L('电子数', 'electrons'), yl: L('A100 小时', 'A100 hours'), series: [{ xs: ns, ys: ns.map((n) => 1768 * (n / 42) ** 3), color: c.muted, dash: [5, 4], width: 1.6 }, { pts: pts('psiformer'), dots: 6, color: c.gold, label: 'Psiformer' }, { pts: pts('ferminet'), dots: 4.5, color: c.accent, label: 'FermiNet' }, { pts: pts('lapnet'), dots: 6, color: c.danger, label: 'LapNet' }], texts: [{ x: 42, y: 1768, dx: -10, dy: -8, s: SYS.benzene, align: 'right' }, { x: 84, y: 10695, dx: 11, dy: 14, s: SYS.dimer }] });
      const law = M.COST.laws, sty = { cc: [c.info, [], 'CCSD(T)'], th: [c.muted, [5, 4], L('理论', 'theory')], nn: [c.gold, [], L('实测', 'timed')], fire: [c.accent, [], ''] }, xs = lin(42, 500, 60), rt = (l, n) => M.costRatio(n, 42, l.p, s.st && l.id !== 'cc');
      plot(rv, { logx: true, logy: true, x: [lg(42), lg(500)], y: [0, 8], xt: [42, 84, 180, 500].map(lg), xf: (t) => String(Math.round(e10(t))), yf: (t) => (t === 0 ? '1' : `10${sup(t)}`), xl: L('电子数', 'electrons'), yl: L('苯的几倍', 'times benzene'), series: law.map((l) => ({ xs, ys: xs.map((n) => rt(l, n)), color: sty[l.id][0], dash: sty[l.id][1], width: 2.4, label: sty[l.id][2] })), marks: [{ x: s.n, color: c.danger }], texts: [{ x: 500, y: rt(law.find((l) => l.id === 'fire'), 500), dx: -5, dy: s.st ? 24 : 17, s: 'FiRE', color: c.accent, align: 'right' }], after({ ctx: g, X, Y }) { for (const l of law) { g.fillStyle = sty[l.id][0]; g.beginPath(); g.arc(X(s.n), Y(rt(l, s.n)), 4.5, 0, 2 * PI); g.fill(); } } });
      const cell = (v) => (v ? String(v).replace(/(\d)(\d{3})$/, '$1 $2') : '—');
      tb.innerHTML = K.table([L('A100 小时', 'A100 hours'), L('电子', 'Electrons'), 'FermiNet', 'Psiformer', 'LapNet'], H.map((x) => [SYS[x.sys], String(x.n), cell(x.ferminet), cell(x.psiformer), cell(x.lapnet)])).replace('chm-table', 'chm-table nwf-tbl');
      const x = (id) => { const l = law.find((q) => q.id === id), v = rt(l, s.n); return `× ${v >= 1e6 ? fmt(v, 2) : v >= 1000 ? Number(v.toPrecision(2)).toLocaleString('en-GB').replace(/,/g, ' ') : v >= 10 ? fix(v, 0) : fix(v, 1)}（n${sup(Math.floor(l.p + (s.st && id !== 'cc' ? M.COST.steps : 0)))}${(l.p + (s.st && id !== 'cc' ? M.COST.steps : 0)) % 1 ? `·${sup(Math.round(((l.p + (s.st && id !== 'cc' ? M.COST.steps : 0)) % 1) * 10))}` : ''}）`; }, y = (id) => (K.en ? x(id).replace('（', ' (').replace('）', ')') : x(id));
      const d = H[3], b = H[2];
      return [['CCSD(T)', y('cc')], [L('神经网络，理论渐近', 'Neural networks, theory'), y('th')], [L('神经网络，实测', 'Neural networks, timed'), y('nn'), true], [L('FiRE，实测', 'FiRE, timed'), y('fire'), true], [L('苯 → 苯二聚体，Psiformer 实际', 'Benzene to dimer, Psiformer actual'), `× ${fix(d.psiformer / b.psiformer, 1)}`], [L('苯 → 苯二聚体，FermiNet 实际', 'Benzene to dimer, FermiNet actual'), `× ${fix(d.ferminet / b.ferminet, 1)}`]];
    },
  };
};
