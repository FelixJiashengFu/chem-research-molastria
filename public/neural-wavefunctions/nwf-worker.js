/* 神经网络波函数（/neural-wavefunctions/）的 Web Worker：
   把 helium、landscape、train、rbm、dissoc 五个演示的重数值求解移出主线程。
   消息 { id, job, ... } → { id, type: 'done', ... } 或 { id, type: 'error', message }。 */
/* global importScripts, MOLASTRIA_NWF_MODELS */
'use strict';

let M = null;
const loadModels = () => {
  if (M) return M;
  if (!self.MOLASTRIA_NWF_MODELS) {
    try { importScripts('nwf-models.js'); } catch { throw new Error('load'); }
  }
  M = self.MOLASTRIA_NWF_MODELS;
  if (!M) throw new Error('load');
  return M;
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lg = Math.log10;
const e10 = (v) => 10 ** v;
const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

const cacheGet = (map, key, make, limit = 60) => {
  if (!map.has(key)) {
    if (map.size > limit) map.clear();
    map.set(key, make());
  }
  return map.get(key);
};

// ── 1. Helium (VMC + quadrature + Nelder-Mead) ────────────────────────────
const heSessions = new Map();
const heEvalCache = new Map();
const hePairCache = new Map();
let heU = null;

function heEval(p) {
  const m = loadModels();
  heU ||= m.lin(0, 5, 101);
  const key = JSON.stringify(p);
  return cacheGet(heEvalCache, key, () => {
    const Eq = m.heEnergy(p);
    const sd = Math.sqrt(m.heMoments(p).var);
    const P = cacheGet(hePairCache, key, () => Float64Array.from(m.hePairDist(p, heU)));
    const p0 = { ...p, jas: false, c: 0 };
    const P0 = cacheGet(hePairCache, JSON.stringify(p0), () => Float64Array.from(m.hePairDist(p0, heU)));
    return { key, Eq, sd, P, P0 };
  });
}

function heRunInit(sessionId, p, seed, hard) {
  const m = loadModels();
  let sess = heSessions.get(sessionId);
  if (hard || !sess) {
    sess = { st: m.heInit(200, seed || 1), run: [] };
    heSessions.set(sessionId, sess);
  }
  const st = sess.st;
  st.series = [];
  st.acc = 0;
  st.tot = 0;
  st.hist.fill(0);
  st.nh = 0;
  for (let i = 0; i < 25; i++) m.heStep(st, p, 0.55, false);
  for (let i = 0; i < 25; i++) m.heStep(st, p);
  const b = m.blocking(st.series);
  sess.run = [[st.series.length, b.mean, b.err]];
  const ev = heEval(p);
  return {
    sessionId,
    seriesLen: st.series.length,
    b,
    run: sess.run.slice(),
    acc: st.acc,
    tot: st.tot,
    hist: st.hist.slice(),
    nh: st.nh,
    eval: ev,
  };
}

function heRunStep(sessionId, p, n = 25) {
  const m = loadModels();
  const sess = heSessions.get(sessionId);
  if (!sess) throw new Error('helium:session');
  const st = sess.st;
  for (let i = 0; i < n; i++) m.heStep(st, p);
  const b = m.blocking(st.series);
  sess.run.push([st.series.length, b.mean, b.err]);
  if (sess.run.length > 400) sess.run = sess.run.filter((_, i) => i % 2 === 0 || i > 380);
  return {
    sessionId,
    seriesLen: st.series.length,
    b,
    run: sess.run.slice(),
    acc: st.acc,
    tot: st.tot,
    hist: st.hist.slice(),
    nh: st.nh,
  };
}

// ── 2. Landscape (heBest + 46x40 heGeom grid + 3x lsPath) ─────────────────
const FROM = { a: [2.3, 0.9], b: [2.2, 0.08], c: [1.5, 0.1], d: [1.3, 1.3] };
const LA = [1.15, 2.5];
const LB = [0.02, 1.5];
const NA = 46;
const NB = 40;
const WAYS = ['gd', 'mom', 'sr'];
const lsCache = { best: null, map: null, paths: new Map() };

function lsCompute(from, f, lk, needMap) {
  const m = loadModels();
  const b = (lsCache.best ||= m.heBest());
  if (needMap && !lsCache.map) {
    const grid = new Float64Array(NA * NB);
    for (let j = 0; j < NB; j++) {
      for (let i = 0; i < NA; i++) {
        const a = LA[0] + ((LA[1] - LA[0]) * i) / (NA - 1);
        const bb = LB[0] + ((LB[1] - LB[0]) * j) / (NB - 1);
        grid[j * NA + i] = lg(Math.max(1e-6, m.heGeom(a, bb, 14, 10).E - b.E));
      }
    }
    lsCache.map = grid;
  }
  const key = `${from}|${f}|${lk}`;
  const pathData = cacheGet(lsCache.paths, key, () => {
    const k = e10(lk);
    const lim = m.lsLimits(b, k);
    const start = Object.hasOwn(FROM, from) ? FROM[from] : FROM.a;
    const out = {};
    for (const way of WAYS) out[way] = m.lsPath(way, start[0], start[1], f * lim[way], k, 400, b.E);
    return { out, lim };
  });
  return {
    key,
    b,
    T: needMap ? lsCache.map : null,
    out: pathData.out,
    lim: pathData.lim,
  };
}

// ── 3. Train (grid1D + 3x trainInit / trainStep / netExact) ───────────────
const TRAIN_OPTS = [['gd', 0.05], ['adam', 0.02], ['sr', 0.08]];
const trainSessions = new Map();
const grid1DCache = new Map();
let trainXs = null;

function trainPot(pot, a) {
  const m = loadModels();
  if (pot === 'harm') return m.oscV.harm(a);
  if (pot === 'quart') return m.oscV.quart(a);
  if (pot === 'well') return m.oscV.well(a);
  throw new Error(`train:pot:${pot}`);
}

function trainRunInit(sessionId, { pot, a, H, W, seed }) {
  const m = loadModels();
  trainXs ||= m.lin(-3.6, 3.6, 241);
  const V = trainPot(pot, a);
  const ref = cacheGet(grid1DCache, `${pot}|${a}`, () => {
    const R = m.grid1D(V);
    const pe = Float64Array.from(trainXs, (x) => {
      const t = (x - R.x[0]) / R.h;
      const i = clamp(Math.floor(t), 0, R.x.length - 2);
      const u = t - i;
      const p = R.psi[i] * (1 - u) + R.psi[i + 1] * u;
      return p * p;
    });
    return { E: R.E, pe };
  });
  const nets = TRAIN_OPTS.map(([opt]) => m.trainInit({ H, seed: seed || 1, W, opt }));
  const errPoint = nets.map((t) => {
    const r = m.netExact(t.th, t.H, V);
    t.now = r;
    return r.E - ref.E;
  });
  const sess = { pot, a, H, W, V, ref, nets, n: 0 };
  trainSessions.set(sessionId, sess);
  return {
    sessionId,
    n: 0,
    H,
    E0: ref.E,
    pe: ref.pe,
    ths: nets.map((t) => t.th.slice()),
    norms: nets.map((t) => t.now.norm),
    srVar: nets[2].now.var,
    errPoint,
  };
}

function trainRunStep(sessionId, { k = 2, lrScale = 1 }) {
  const m = loadModels();
  const sess = trainSessions.get(sessionId);
  if (!sess) throw new Error('train:session');
  const t0 = nowMs();
  for (let i = 0; i < k; i++) {
    sess.nets.forEach((t, j) => m.trainStep(t, sess.V, TRAIN_OPTS[j][1] * lrScale));
    sess.n++;
  }
  const errPoint = sess.nets.map((t) => {
    const r = m.netExact(t.th, t.H, sess.V);
    t.now = r;
    return r.E - sess.ref.E;
  });
  const elapsedMs = nowMs() - t0;
  return {
    sessionId,
    n: sess.n,
    H: sess.H,
    ths: sess.nets.map((t) => t.th.slice()),
    norms: sess.nets.map((t) => t.now.norm),
    srVar: sess.nets[2].now.var,
    errPoint,
    elapsedMs,
  };
}

// ── 4. RBM (isingED + rbmInit / rbmStep) ──────────────────────────────────
const RLR = { sr: 0.05, adam: 0.02, gd: 0.01 };
const rbmSessions = new Map();
const isingEDCache = new Map();

function rbmRunInit(sessionId, { N, alpha, shared, seed, h, opt }) {
  const m = loadModels();
  const st = m.rbmInit({ N, alpha, shared, seed: seed || 1 });
  const e0 = m.isingExact(N, h);
  const ed = cacheGet(isingEDCache, `${N}|${h}`, () => m.isingED(N, h).psi);
  const lr = Object.hasOwn(RLR, opt) ? RLR[opt] : undefined;
  const now = m.rbmStep(st, h, opt, lr);
  const histPoint = [st.n - 1, (now.E - e0) / -e0, now.V];
  rbmSessions.set(sessionId, { st, N, h, e0, ed });
  return {
    sessionId,
    N: st.N,
    alpha: st.alpha,
    shared: st.shared,
    P: st.P,
    n: st.n,
    th: st.th.slice(),
    e0,
    ed,
    E: now.E,
    var: now.var,
    V: now.V,
    p: now.p,
    histPoint,
  };
}

function rbmRunStep(sessionId, { k = 1, h, opt }) {
  const m = loadModels();
  const sess = rbmSessions.get(sessionId);
  if (!sess) throw new Error('rbm:session');
  const st = sess.st;
  const t0 = nowMs();
  const histPoints = [];
  let now = null;
  const lr = Object.hasOwn(RLR, opt) ? RLR[opt] : undefined;
  for (let i = 0; i < k; i++) {
    now = m.rbmStep(st, h, opt, lr);
    histPoints.push([st.n - 1, (now.E - sess.e0) / -sess.e0, now.V]);
  }
  const elapsedMs = nowMs() - t0;
  return {
    sessionId,
    n: st.n,
    th: st.th.slice(),
    E: now.E,
    var: now.var,
    V: now.V,
    p: now.p,
    histPoints,
    elapsedMs,
  };
}

// ── 5. Dissoc (1D soft-Coulomb H₂: h2Grid, h2Atom, h2Point, h2Trial, h2Exact)
const RS = [0.5, 0.8, 1.1, 1.4, 1.6, 1.8, 2.1, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7, 8, 9, 10];
const H2 = { G: null, at: null, pts: new Map(), half: null };
const h2Key = (R) => R.toFixed(2);
const h2Near = (R) => {
  let b = null;
  let d = 1e9;
  for (const p of H2.pts.values()) {
    if (Math.abs(p.R - R) < d) {
      d = Math.abs(p.R - R);
      b = p;
    }
  }
  return b || {};
};

function h2EnsureGrid() {
  const m = loadModels();
  if (!H2.G) {
    H2.G = m.h2Grid();
    H2.at = 2 * m.h2Atom(H2.G);
  }
  return H2.G;
}

function h2CurveSummary() {
  return [...H2.pts.values()]
    .sort((a, b) => a.R - b.R)
    .map((p) => ({ R: p.R, E: p.E, EHF: p.EHF, Eja: p.Eja, Eaw: p.Eaw }));
}

function h2HasMore() {
  return !!H2.half || RS.some((R) => !H2.pts.has(h2Key(R)));
}

function h2PointSnapshot(G, P) {
  const m = loadModels();
  if (!P._snap) {
    const wf = [P.ex.psi, m.h2FromOrbital(G, P.hf.f), m.h2AwareC(G, P.R, P.aw.x)];
    P._snap = {
      R: P.R,
      E: P.E,
      EHF: P.EHF,
      Eja: P.Eja,
      Eaw: P.Eaw,
      awX: Array.from(P.aw.x),
      D: wf.map((v) => m.h2Density(G, v)),
      ion: wf.map((v) => m.h2Ionic(G, v)),
    };
  }
  return P._snap;
}

function dissocAt(R) {
  const m = loadModels();
  const G = h2EnsureGrid();
  const k = h2Key(R);
  if (!H2.pts.has(k)) H2.pts.set(k, m.h2Point(G, R, h2Near(R)));
  const P = H2.pts.get(k);
  return {
    R,
    At: H2.at,
    gridMeta: { m: G.m, h: G.h },
    point: h2PointSnapshot(G, P),
    curve: h2CurveSummary(),
    hasMore: h2HasMore(),
  };
}

function dissocFill(R0) {
  const m = loadModels();
  const G = h2EnsureGrid();
  const left = RS.filter((R) => !H2.pts.has(h2Key(R)));
  if (H2.half) {
    H2.pts.set(h2Key(H2.half.R), m.h2Exact(G, H2.half));
    H2.half = null;
  } else if (left.length) {
    const R = left.sort((a, b) => Math.abs(a - R0) - Math.abs(b - R0))[0];
    H2.half = m.h2Trial(G, R, h2Near(R));
  }
  return {
    At: H2.at,
    gridMeta: { m: G.m, h: G.h },
    curve: h2CurveSummary(),
    hasMore: h2HasMore(),
  };
}

// ── Dispatcher ────────────────────────────────────────────────────────────
self.onmessage = (ev) => {
  const d = ev.data || {};
  try {
    if (d.job === 'helium_init') {
      self.postMessage({ id: d.id, type: 'done', ...heRunInit(d.sessionId, d.p, d.seed, d.hard) });
      return;
    }
    if (d.job === 'helium_step') {
      self.postMessage({ id: d.id, type: 'done', ...heRunStep(d.sessionId, d.p, d.n) });
      return;
    }
    if (d.job === 'helium_opt') {
      const m = loadModels();
      const r = m.heOptimise(d.p, d.keys, d.lo, d.hi);
      const al = +r.p.alpha.toFixed(2);
      const be = d.jas ? +r.p.beta.toFixed(2) : d.be;
      const c = +r.p.c.toFixed(3);
      const pFinal = { orb: d.p.orb || 'slater', alpha: al, zeta: 0.2694 * al * al, jas: d.jas, b: 0.5, beta: be, c };
      const init = heRunInit(d.sessionId, pFinal, d.seed, false);
      self.postMessage({ id: d.id, type: 'done', al, be, c, init });
      return;
    }
    if (d.job === 'helium_dispose') {
      heSessions.delete(d.sessionId);
      self.postMessage({ id: d.id, type: 'done' });
      return;
    }
    if (d.job === 'landscape') {
      self.postMessage({ id: d.id, type: 'done', ...lsCompute(d.from, d.f, d.lk, d.needMap) });
      return;
    }
    if (d.job === 'train_init') {
      self.postMessage({ id: d.id, type: 'done', ...trainRunInit(d.sessionId, d) });
      return;
    }
    if (d.job === 'train_step') {
      self.postMessage({ id: d.id, type: 'done', ...trainRunStep(d.sessionId, d) });
      return;
    }
    if (d.job === 'train_dispose') {
      trainSessions.delete(d.sessionId);
      self.postMessage({ id: d.id, type: 'done' });
      return;
    }
    if (d.job === 'rbm_init') {
      self.postMessage({ id: d.id, type: 'done', ...rbmRunInit(d.sessionId, d) });
      return;
    }
    if (d.job === 'rbm_step') {
      self.postMessage({ id: d.id, type: 'done', ...rbmRunStep(d.sessionId, d) });
      return;
    }
    if (d.job === 'rbm_dispose') {
      rbmSessions.delete(d.sessionId);
      self.postMessage({ id: d.id, type: 'done' });
      return;
    }
    if (d.job === 'dissoc_at') {
      self.postMessage({ id: d.id, type: 'done', ...dissocAt(d.R) });
      return;
    }
    if (d.job === 'dissoc_fill') {
      self.postMessage({ id: d.id, type: 'done', ...dissocFill(d.R) });
      return;
    }
    throw new Error(`job:${d.job}`);
  } catch (e) {
    self.postMessage({ id: d.id, type: 'error', message: String((e && e.message) || e) });
  }
};
