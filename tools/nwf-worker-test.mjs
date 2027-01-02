// 神经网络波函数 Web Worker 的契约与数值一致性测试：
// 1. nwf-worker.js 的五个求解器（helium、landscape、train、rbm、dissoc）与直接调 nwf-models.js 结果逐位一致；
// 2. nwf-demos.js 在有 Worker 时：首帧未返回前安全渲染、快速拖滑杆只保留最新请求并丢弃过期响应、
//    tick 不重入、dispose 取消未完成回调并释放 worker 会话、Worker 报错时退回同步计算。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/neural-wavefunctions');
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');

function loadModels() {
  const win = {};
  new Function('window', read('nwf-models.js'))(win);
  return win.MOLASTRIA_NWF_MODELS;
}

const M = loadModels();
const near = (a, b, tol = 1e-12, msg = '') => {
  assert.ok(
    Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol,
    `${msg}: got ${a}, expected ${b} (diff ${Math.abs(a - b)}, tol ${tol})`,
  );
};

// 在独立 vm 上下文中实例化 nwf-worker.js，同步提供 importScripts 以便直连或队列化派发消息
function createWorkerHarness() {
  const outbox = [];
  const ctx = {
    console,
    Math,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    JSON,
    Error,
    Float64Array,
    Int32Array,
    Uint8ClampedArray,
    performance,
    importScripts(file) {
      const code = read(file);
      vm.runInContext(code, sandbox, { filename: file });
    },
    postMessage(msg) {
      outbox.push(structuredClone(msg));
    },
  };
  ctx.self = ctx;
  ctx.window = ctx;
  const sandbox = vm.createContext(ctx);
  vm.runInContext(read('nwf-worker.js'), sandbox, { filename: 'nwf-worker.js' });
  const rpc = (payload) => {
    const id = payload.id ?? Math.floor(Math.random() * 1e9);
    outbox.length = 0;
    sandbox.onmessage({ data: { ...payload, id } });
    assert.equal(outbox.length, 1, `expected 1 reply for ${payload.job}`);
    const reply = outbox[0];
    assert.equal(reply.id, id);
    return reply;
  };
  return { rpc, sandbox };
}

function makeStage() {
  const bad = [];
  const ctx = new Proxy(
    {},
    {
      get: (o, k) =>
        k in o
          ? o[k]
          : k === 'measureText'
            ? () => ({ width: 30 })
            : k === 'createImageData'
              ? (w, h) => ({ data: new Uint8ClampedArray(4 * w * h) })
              : (...a) => {
                  for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) bad.push(`${String(k)}(${a})`);
                },
      set: (o, k, v) => {
        o[k] = v;
        return true;
      },
    },
  );
  const canvas = () => ({
    clientWidth: 640,
    dataset: { ratio: '0.5' },
    style: {},
    classList: { add() {} },
    addEventListener() {},
    getContext: () => ctx,
    innerHTML: '',
  });
  const fix = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d).replace('-', '−') : '—');
  const fmt = (v, d = 3) => (Number.isFinite(v) ? String(Number(v.toPrecision(d))) : '—');
  const K = {
    en: false,
    L: (zh) => zh,
    tx: (t) => t,
    esc: String,
    fmt,
    fix,
    pct: fmt,
    sup: (s) => String(s),
    lin: M.lin,
    ticks: () => [],
    font: () => '12px x',
    css: () => ({}),
    reduced: () => true,
    cells() {},
    arrow: (_, ...a) => {
      for (const v of a.slice(0, 4)) if (!Number.isFinite(v)) bad.push('arrow');
    },
    fit: () => ({ ctx, w: 640, h: 320 }),
    box: String,
    flow: String,
    table: (h, r) => `<table class="chm-table">${JSON.stringify([h, r])}</table>`,
    plot: (_cv, o) => {
      for (const v of [...o.x, ...o.y]) if (!Number.isFinite(v)) bad.push('range');
      assert.ok(o.x[1] > o.x[0] && o.y[1] > o.y[0], 'axis range');
      for (const s of o.series || []) {
        const xs = s.pts ? s.pts.map((p) => p[0]) : s.xs;
        const ys = s.pts ? s.pts.map((p) => p[1]) : s.ys;
        assert.equal(xs.length, ys.length);
        for (const v of xs) if (!Number.isFinite(v)) bad.push('x');
        for (const v of ys) if (v === undefined || v === null) bad.push('y');
      }
      if (o.after) {
        o.after({
          ctx,
          X: (v) => v,
          Y: (v) => (Number.isFinite(v) ? v : 0),
          w: 640,
          h: 320,
          c: {},
          pad: { l: 50, r: 12, t: 26, b: 36 },
          W: 578,
          H: 258,
        });
      }
    },
  };
  const colors = new Proxy({}, { get: () => '#123456' });
  return { K, bad, canvas, colors };
}

function initDemoState(d) {
  const s = { ...(d.state ? d.state() : {}) };
  for (const [k, , , , , v] of d.ctl || []) s[k] = v;
  for (const [k, , , v] of d.sel || []) s[k] = v;
  for (const [k, , v] of d.chk || []) s[k] = v;
  return s;
}

function loadDemosWithWorker(WorkerCtor) {
  const stage = makeStage();
  const win = { MOLASTRIA_NWF_MODELS: M };
  const doc = { createElement: () => stage.canvas() };
  const DEMOS = {};
  new Function('window', 'document', 'Worker', read('nwf-demos.js'))(win, doc, WorkerCtor);
  win.MOLASTRIA_NWF_DEMOS(stage.K, DEMOS);
  return { DEMOS, ...stage };
}

const flushMicrotasks = async (n = 8) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};

// ── 1. Worker 数值一致性测试 ───────────────────────────────────────────────

test('worker 数值一致性：helium（init、step、opt、dispose）与直接调用一致', () => {
  const { rpc } = createWorkerHarness();
  const p = { orb: 'slater', alpha: 1.85, zeta: 0.2694 * 1.85 * 1.85, jas: true, b: 0.5, beta: 0.35, c: 0 };
  const rInit = rpc({ job: 'helium_init', sessionId: 1, p, seed: 1, hard: true });
  assert.equal(rInit.type, 'done');

  const st = M.heInit(200, 1);
  for (let i = 0; i < 25; i++) M.heStep(st, p, 0.55, false);
  for (let i = 0; i < 25; i++) M.heStep(st, p);
  const b0 = M.blocking(st.series);
  near(rInit.b.mean, b0.mean, 1e-12, 'helium init mean');
  near(rInit.b.err, b0.err, 1e-12, 'helium init err');
  near(rInit.eval.Eq, M.heEnergy(p), 1e-12, 'helium Eq');
  near(rInit.eval.sd, Math.sqrt(M.heMoments(p).var), 1e-12, 'helium sd');
  assert.equal(rInit.seriesLen, 25);

  const rStep = rpc({ job: 'helium_step', sessionId: 1, p, n: 25 });
  assert.equal(rStep.type, 'done');
  for (let i = 0; i < 25; i++) M.heStep(st, p);
  const b1 = M.blocking(st.series);
  near(rStep.b.mean, b1.mean, 1e-12, 'helium step mean');
  near(rStep.b.err, b1.err, 1e-12, 'helium step err');
  assert.equal(rStep.seriesLen, 50);

  const rOpt = rpc({ job: 'helium_opt', sessionId: 1, p, keys: ['alpha', 'beta', 'c'], lo: [1.3, 0.05, -0.3], hi: [2.2, 2.5, 0.4], jas: true, be: 0.35, seed: 1 });
  assert.equal(rOpt.type, 'done');
  const directOpt = M.heOptimise(p, ['alpha', 'beta', 'c'], [1.3, 0.05, -0.3], [2.2, 2.5, 0.4]);
  assert.equal(rOpt.al, +directOpt.p.alpha.toFixed(2));
  assert.equal(rOpt.be, +directOpt.p.beta.toFixed(2));
  assert.equal(rOpt.c, +directOpt.p.c.toFixed(3));
  assert.ok(rOpt.init.eval.Eq < M.HE.HF, 'optimised helium beats HF');

  const rDisp = rpc({ job: 'helium_dispose', sessionId: 1 });
  assert.equal(rDisp.type, 'done');
  const rAfter = rpc({ job: 'helium_step', sessionId: 1, p, n: 1 });
  assert.equal(rAfter.type, 'error');
});

test('worker 数值一致性：landscape（heBest、地形网格、三条路径）与直接调用一致', () => {
  const { rpc } = createWorkerHarness();
  const r = rpc({ job: 'landscape', from: 'a', f: 0.7, lk: -3, needMap: true });
  assert.equal(r.type, 'done');
  const b = M.heBest();
  near(r.b.E, b.E, 1e-12, 'heBest E');
  assert.equal(r.T.length, 46 * 40);
  const k = 1e-3;
  const lim = M.lsLimits(b, k);
  near(r.lim.gd, lim.gd, 1e-12);
  near(r.lim.mom, lim.mom, 1e-12);
  near(r.lim.sr, lim.sr, 1e-12);
  for (const way of ['gd', 'mom', 'sr']) {
    const direct = M.lsPath(way, 2.3, 0.9, 0.7 * lim[way], k, 400, b.E);
    assert.equal(r.out[way].hit, direct.hit, `lsPath ${way} hit`);
    assert.equal(r.out[way].P.length, direct.P.length, `lsPath ${way} length`);
    near(r.out[way].P.at(-1)[2], direct.P.at(-1)[2], 1e-12, `lsPath ${way} final err`);
  }
});

test('worker 数值一致性：train（grid1D、三路优化器）与直接调用一致', () => {
  const { rpc } = createWorkerHarness();
  const r0 = rpc({ job: 'train_init', sessionId: 7, pot: 'well', a: 3, H: 10, W: 400, seed: 1 });
  assert.equal(r0.type, 'done');
  const V = M.oscV.well(3);
  const ref = M.grid1D(V);
  near(r0.E0, ref.E, 1e-12, 'train E0');
  const opts = [['gd', 0.05], ['adam', 0.02], ['sr', 0.08]];
  const nets = opts.map(([opt]) => M.trainInit({ H: 10, seed: 1, W: 400, opt }));
  nets.forEach((t, j) => near(r0.errPoint[j], M.netExact(t.th, t.H, V).E - ref.E, 1e-12, `train init err ${j}`));

  const r1 = rpc({ job: 'train_step', sessionId: 7, k: 3, lrScale: 1 });
  assert.equal(r1.type, 'done');
  assert.equal(r1.n, 3);
  for (let i = 0; i < 3; i++) nets.forEach((t, j) => M.trainStep(t, V, opts[j][1]));
  nets.forEach((t, j) => near(r1.errPoint[j], M.netExact(t.th, t.H, V).E - ref.E, 1e-12, `train step err ${j}`));

  assert.equal(rpc({ job: 'train_dispose', sessionId: 7 }).type, 'done');
  assert.equal(rpc({ job: 'train_step', sessionId: 7, k: 1, lrScale: 1 }).type, 'error');

  for (const badPot of ['toString', 'constructor', '__proto__', 'unknown']) {
    const err = rpc({ job: 'train_init', sessionId: 8, pot: badPot, a: 1, H: 10, W: 400, seed: 1 });
    assert.equal(err.type, 'error');
    assert.equal(err.message, `train:pot:${badPot}`);
  }
});

test('worker 数值一致性：rbm（isingED、rbmInit/Step）与直接调用一致', () => {
  const { rpc } = createWorkerHarness();
  const r0 = rpc({ job: 'rbm_init', sessionId: 9, N: 8, alpha: 2, shared: true, seed: 1, h: 1, opt: 'sr' });
  assert.equal(r0.type, 'done');
  const st = M.rbmInit({ N: 8, alpha: 2, shared: true, seed: 1 });
  const now0 = M.rbmStep(st, 1, 'sr', 0.05);
  near(r0.E, now0.E, 1e-12, 'rbm init E');
  near(r0.V, now0.V, 1e-12, 'rbm init V');
  near(r0.e0, M.isingExact(8, 1), 1e-12, 'rbm e0');

  const r1 = rpc({ job: 'rbm_step', sessionId: 9, k: 2, h: 1, opt: 'sr' });
  assert.equal(r1.type, 'done');
  let now1;
  for (let i = 0; i < 2; i++) now1 = M.rbmStep(st, 1, 'sr', 0.05);
  near(r1.E, now1.E, 1e-12, 'rbm step E');
  assert.equal(r1.n, st.n);

  assert.equal(rpc({ job: 'rbm_dispose', sessionId: 9 }).type, 'done');
  assert.equal(rpc({ job: 'rbm_step', sessionId: 9, k: 1, h: 1, opt: 'sr' }).type, 'error');
});

test('worker 数值一致性：dissoc（h2Grid、h2Point、h2Density、h2Ionic、dissoc_fill）与直接调用一致', () => {
  const { rpc } = createWorkerHarness();
  const rAt = rpc({ job: 'dissoc_at', R: 1.6 });
  assert.equal(rAt.type, 'done');
  const G = M.h2Grid();
  const direct = M.h2Point(G, 1.6, {});
  near(rAt.At, 2 * M.h2Atom(G), 1e-12, 'h2 At');
  near(rAt.point.E, direct.E, 1e-12, 'h2 E');
  near(rAt.point.EHF, direct.EHF, 1e-12, 'h2 EHF');
  near(rAt.point.Eja, direct.Eja, 1e-12, 'h2 Eja');
  near(rAt.point.Eaw, direct.Eaw, 1e-12, 'h2 Eaw');
  near(rAt.point.ion[0], M.h2Ionic(G, direct.ex.psi), 1e-12, 'h2 ion exact');
  assert.equal(rAt.hasMore, true);

  const f1 = rpc({ job: 'dissoc_fill', R: 1.6 });
  const f2 = rpc({ job: 'dissoc_fill', R: 1.6 });
  assert.equal(f1.type, 'done');
  assert.equal(f2.type, 'done');
  assert.equal(f2.curve.length, 2, 'two half-steps add one new R point');
});

// ── 2. nwf-demos.js 与可控 Mock Worker 集成测试 ────────────────────────────

function createMockWorkerClass() {
  const harness = createWorkerHarness();
  const queue = [];
  const sent = [];
  const instances = [];

  class MockWorker {
    constructor(url) {
      this.url = url;
      this.onmessage = null;
      this.onerror = null;
      this.terminated = false;
      instances.push(this);
    }
    postMessage(msg) {
      sent.push(structuredClone(msg));
      queue.push({ worker: this, msg: structuredClone(msg) });
    }
    terminate() {
      this.terminated = true;
    }
  }

  const stepOne = async () => {
    const item = queue.shift();
    if (!item) return false;
    const reply = harness.rpc(item.msg);
    reply.id = item.msg.id;
    if (!item.worker.terminated && item.worker.onmessage) {
      item.worker.onmessage({ data: reply });
    }
    await flushMicrotasks();
    return true;
  };

  const drain = async (max = 30) => {
    let n = 0;
    while (queue.length && n < max) {
      await stepOne();
      n++;
    }
    return n;
  };

  return { MockWorker, queue, sent, instances, stepOne, drain };
}

test('Worker 模式：五个演示首帧在 Worker 返回前安全渲染，无 NaN/undefined', async () => {
  const { MockWorker, drain } = createMockWorkerClass();
  const { DEMOS, bad, canvas, colors } = loadDemosWithWorker(MockWorker);

  for (const id of ['helium', 'landscape', 'train', 'rbm', 'dissoc']) {
    const d = DEMOS[id];
    const s = initDemoState(d);
    let redraws = 0;
    s.redraw = () => {
      redraws++;
    };
    const figs = d.figs.map(canvas);
    d.changed?.(s, '');
    // 首帧在任何 Worker 回复之前渲染
    const rowsBefore = d.draw(s, figs, colors);
    assert.ok(rowsBefore.length >= 3, `${id} initial rows`);
    for (const [k, v] of rowsBefore) {
      assert.ok(k, `${id} initial key`);
      assert.doesNotMatch(String(v), /NaN|undefined|Infinity|null/, `${id} before worker: ${k} = ${v}`);
    }
    assert.deepEqual(bad.splice(0), [], `${id} initial canvas calls`);

    // 放行 Worker 回复后再画一次
    await drain(5);
    assert.ok(redraws >= 1, `${id} should schedule redraw after worker reply`);
    const rowsAfter = d.draw(s, figs, colors);
    for (const [k, v] of rowsAfter) {
      assert.doesNotMatch(String(v), /NaN|undefined|Infinity|null/, `${id} after worker: ${k} = ${v}`);
    }
    assert.deepEqual(bad.splice(0), [], `${id} post-worker canvas calls`);
    d.dispose?.(s);
  }
});

test('Worker 模式：快速拖滑杆只保留最新请求，过期响应被丢弃', async () => {
  const { MockWorker, sent, drain } = createMockWorkerClass();
  const { DEMOS, canvas, colors } = loadDemosWithWorker(MockWorker);

  // dissoc 默认 R=5，快速连拖 R：5 -> 3.0 -> 5.0 -> 8.0
  const d = DEMOS.dissoc;
  const s = initDemoState(d);
  s.redraw = () => {};
  const figs = d.figs.map(canvas);
  d.changed(s, '');
  s.R = 3.0;
  d.changed(s, 'R');
  s.R = 5.0;
  d.changed(s, 'R');
  s.R = 8.0;
  d.changed(s, 'R');

  await drain(20);
  // 中间的 3.0 和 5.0 被 latest-only 队列合并掉，不会发往 Worker
  const dissocAtRs = sent.filter((m) => m.job === 'dissoc_at').map((m) => m.R);
  assert.deepEqual(dissocAtRs, [5, 8], `expected coalesced R=[5, 8], got ${JSON.stringify(dissocAtRs)}`);
  assert.equal(s._h2Point.R, 8.0, 'current snapshot matches final slider value');
  const rows = d.draw(s, figs, colors);
  assert.ok(rows.length >= 4);
  d.dispose(s);
});

test('Worker 模式：tick 在任务进行中不重入，dispose 取消未完成回调并释放会话', async () => {
  const { MockWorker, sent, stepOne, drain } = createMockWorkerClass();
  const { DEMOS } = loadDemosWithWorker(MockWorker);

  // train：先完成 init，再连调 3 次 tick
  const d = DEMOS.train;
  const s = initDemoState(d);
  let redraws = 0;
  s.redraw = () => {
    redraws++;
  };
  d.changed(s, '');
  s._trWarm = 0; // 关闭自动热身以便单独测 tick 重入
  await stepOne();
  assert.equal(s.n, 0);

  sent.length = 0;
  assert.equal(d.tick(s), true);
  assert.equal(d.tick(s), true);
  assert.equal(d.tick(s), true);
  const stepMsgs = sent.filter((m) => m.job === 'train_step');
  assert.equal(stepMsgs.length, 1, 'overlapping ticks must not dispatch duplicate train_step');

  // 在 train_step 尚未返回前 dispose：应发送 train_dispose 且后续回复不再触发 redraw
  redraws = 0;
  d.dispose(s);
  assert.ok(sent.some((m) => m.job === 'train_dispose'), 'dispose sends train_dispose');
  await stepOne(); // 消费在途的 train_step 回复
  assert.equal(redraws, 0, 'late reply after dispose must not trigger redraw');
  assert.equal(s.n, 0, 'late reply after dispose must not mutate state');
});

test('Worker 失败降级：构造抛错或运行期 onerror 时无缝退回同步计算', async () => {
  // 1) 构造抛错
  class ThrowingWorker {
    constructor() {
      throw new Error('blocked');
    }
  }
  {
    const { DEMOS, canvas, colors } = loadDemosWithWorker(ThrowingWorker);
    const d = DEMOS.landscape;
    const s = initDemoState(d);
    s.redraw = () => {};
    d.changed(s, '');
    const rows = d.draw(s, d.figs.map(canvas), colors);
    assert.ok(rows.length >= 4);
    for (const [, v] of rows) assert.doesNotMatch(String(v), /NaN|undefined/);
  }

  // 2) 运行期 onerror
  let inst = null;
  class FailingWorker {
    constructor() {
      this.onmessage = null;
      this.onerror = null;
      inst = this;
    }
    postMessage() {
      queueMicrotask(() => this.onerror?.(new Error('crash')));
    }
    terminate() {}
  }
  {
    const { DEMOS, canvas, colors } = loadDemosWithWorker(FailingWorker);
    const d = DEMOS.rbm;
    const s = initDemoState(d);
    let redraws = 0;
    s.redraw = () => {
      redraws++;
    };
    d.changed(s, '');
    await flushMicrotasks(10);
    assert.ok(inst !== null);
    assert.ok(s.now && Number.isFinite(s.now.E), 'rbm fell back synchronously after worker error');
    assert.ok(redraws >= 1);
    const rows = d.draw(s, d.figs.map(canvas), colors);
    for (const [, v] of rows) assert.doesNotMatch(String(v), /NaN|undefined/);
  }
});
