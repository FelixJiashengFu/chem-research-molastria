// Exercise the exact shipped WebAssembly, including the upstream YAML parser and trajectory reader.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const script = read('public/dance/engine.js');
const ctx = {};
runInNewContext(script, ctx);
const bytes = Buffer.from(ctx.DanceWasm, 'base64');
const mod = new WebAssembly.Module(bytes);
const wasm = new WebAssembly.Instance(mod, {}).exports;
function call(request) {
  const buf = Buffer.from(JSON.stringify(request));
  const p = wasm.prepare(buf.length);
  assert.ok(p);
  new Uint8Array(wasm.memory.buffer, p, buf.length).set(buf);
  const size = wasm.run();
  const result = JSON.parse(Buffer.from(wasm.memory.buffer, wasm.output(), size).toString());
  if (result.error) throw Error(result.error);
  return result;
}
const { presets, version } = call({ op: 'catalog' });
const yaml = presets.find((p) => p.id === '21_graphene').yaml;
const load = (text = yaml, seed = 42, parameter = null) => call({ op: 'load', yaml: text, seed, parameter });
const step = (steps) => call({ op: 'step', steps });

test('v0.14.0 is pinned, standalone and reachable across builds', () => {
  assert.equal(version, '0.14.0');
  assert.match(script, /5a933f93f6d6fba2bde19ecff0a0897f4deb9a41/);
  assert.ok(script.includes(createHash('sha256').update(bytes).digest('hex')));
  assert.deepEqual(WebAssembly.Module.imports(mod), []);
  assert.equal(ctx.DanceAspirin.conformers.length, 2);
  assert.match(read('public/shared-nav.js'), /'dance', 'dance\/index.html'/);
  assert.match(read('tools/bundle-single.ts'), /file: "dance\/index.html"/);
  assert.match(read('tools/build-seo.ts'), /injectHead\("dance\/index.html"/);
  for (const os of ['macos', 'windows']) {
    const config = JSON.parse(read('desktop/src-tauri/tauri.' + os + '.conf.json'));
    assert.deepEqual(config.bundle.externalBin, ['binaries/particle-dance']);
  }
});

test('all 27 original presets integrate, measure, and round-trip as Extended XYZ', () => {
  assert.equal(new Set(presets.map((p) => p.id)).size, 27);
  for (const p of presets) {
    const start = load(p.yaml);
    const f = step(2);
    assert.equal(f.count, start.count, p.id);
    assert.equal(f.step, 2, p.id);
    assert.ok(f.time > 0 && Number.isFinite(f.thermo.total_energy) && Number.isFinite(f.msd), p.id);
    assert.equal(f.points.length, Math.min(6000, f.count));
    assert.ok(f.bonds.every(([i, j]) => f.points[i] && f.points[j]));
    const { xyz } = call({ op: 'export' });
    const first = call({ op: 'import', xyz });
    const last = call({ op: 'frame', index: first.frames - 1 });
    assert.equal(last.step, 2, p.id);
    assert.equal(last.count, f.count, p.id);
    assert.equal(last.d3, f.d3, p.id);
    assert.throws(() => step(1), /Load a simulation/);
  }
});

test('seed 42 graphene matches native v0.14.0 CPU reference and preserves measurement history', () => {
  const first = load();
  assert.equal(first.count, 392);
  assert.ok(first.bonds.length > 400);
  const ten = step(10);
  assert.ok(Math.abs(ten.thermo.temperature - 0.031917) < 1e-6);
  assert.ok(Math.abs(ten.thermo.total_energy + 2044.528564) < 0.002);
  const rdf = call({ op: 'rdf' });
  assert.equal(rdf.total_gr.length, 96);
  assert.ok(Math.max(...rdf.total_gr) > 1);
  assert.deepEqual(call({ op: 'frame', index: 0 }).thermo, first.thermo);
  assert.equal(step(1).step, 11);
  assert.deepEqual(load().points, first.points);
  assert.deepEqual(step(10).thermo, ten.thermo);
  load(yaml, 17);
  assert.notDeepEqual(step(10).thermo, ten.thermo);
});

test('YAML, parameter scan and resource bounds', () => {
  const p = load().params[0];
  load(yaml, 42, [p.path, p.min]);
  const a = step(12);
  load(yaml, 42, [p.path, p.max]);
  assert.notEqual(step(12).thermo.total_energy, a.thermo.total_energy);
  assert.throws(() => load(yaml, 42, [p.path, p.max + 1]), /range/);
  assert.throws(() => load('invalid: ['));
  assert.throws(() => load(yaml.replace('count: 392', 'count: 999999')), /100000/);
  assert.throws(() => load(' '.repeat(131073)), /128 KiB/);
  assert.throws(() => step(101));
  assert.throws(() => call({ op: 'import', xyz: 'not an XYZ file' }));
  assert.equal(step(1).step, 13, 'validation failures preserve the running simulation');
  assert.equal(wasm.prepare(21 * 1024 * 1024), 0);
});

test('the previous Particle HIVE projects can be loaded without rewriting their YAML', () => {
  const { PRESETS } = createRequire(import.meta.url)('../public/particles/particles-presets.js');
  for (const p of PRESETS) {
    const start = load(p.yaml);
    assert.equal(step(1).count, start.count, p.id);
  }
});

test('accessibility markup and widget hooks are wired in Particle/Dance', () => {
  const html = read('public/dance/index.html');
  const plotJs = read('public/dance/plot.js');
  const danceJs = read('public/dance/dance.js');

  assert.match(html, /href="\.\.\/shared-widgets\.css"/);
  assert.match(html, /src="\.\.\/shared-live\.js"/);
  assert.match(html, /src="\.\.\/shared-widgets\.js"/);

  assert.match(html, /<canvas id="scene"[^>]*role="application"/);
  assert.match(html, /<canvas id="molecule"[^>]*role="application"/);
  assert.doesNotMatch(html, /<p[^>]*id="error"[^>]*role="alert"/);
  assert.doesNotMatch(html, /<p[^>]*role="alert"[^>]*id="error"/);
  assert.doesNotMatch(html, /<p[^>]*id="progress"[^>]*role="status"/);
  assert.doesNotMatch(html, /<p[^>]*role="status"[^>]*id="progress"/);

  assert.match(html, /<input id="values"[^>]*aria-describedby="values-range"/);
  assert.match(html, /<small id="values-range"/);
  const thMatches = html.match(/<th\b[^>]*>/g) || [];
  assert.equal(thMatches.length, 7);
  for (const th of thMatches) {
    assert.match(th, /scope="col"/);
  }

  assert.match(plotJs, /MolAstriaWidgets\?\.canvasControls/);
  assert.match(plotJs, /if \(!ctl\)/);
  assert.match(danceJs, /MolAstriaWidgets\?\.announce/);
  assert.match(danceJs, /politeness:\s*'assertive'/);
  assert.match(danceJs, /key:\s*'dance-batch'/);
  assert.match(danceJs, /debounce:\s*1500/);
});

const plotScript = read('public/dance/plot.js');

function createPlotHarness({ width = 400, height = 300, withRaf = true } = {}) {
  const ops = [];
  const stats = { draws: 0, rafScheduled: 0, rafCancelled: 0 };
  let fillStyle = '';
  let strokeStyle = '';
  let lineWidth = 1;
  let globalAlpha = 1;
  const g = {
    setTransform() {},
    clearRect() {
      stats.draws++;
      ops.push({ op: 'clearRect' });
    },
    beginPath() {
      ops.push({ op: 'beginPath' });
    },
    moveTo(x, y) {
      ops.push({ op: 'moveTo', x, y });
    },
    lineTo(x, y) {
      ops.push({ op: 'lineTo', x, y });
    },
    arc(x, y, r, s, e) {
      ops.push({ op: 'arc', x, y, r, s, e });
    },
    fill() {
      ops.push({ op: 'fill', fillStyle, globalAlpha });
    },
    stroke() {
      ops.push({ op: 'stroke', strokeStyle, lineWidth });
    },
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(v) {
      fillStyle = v;
      ops.push({ op: 'fillStyle', value: v });
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(v) {
      strokeStyle = v;
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(v) {
      lineWidth = v;
    },
    get globalAlpha() {
      return globalAlpha;
    },
    set globalAlpha(v) {
      globalAlpha = v;
      ops.push({ op: 'globalAlpha', value: v });
    },
  };
  const listeners = {};
  const canvas = {
    clientWidth: width,
    clientHeight: height,
    width: 0,
    height: 0,
    getContext() {
      return g;
    },
    addEventListener(type, fn) {
      (listeners[type] ||= []).push(fn);
    },
    setPointerCapture() {},
  };
  let resizeCb = null;
  let rafQueue = [];
  let nextRafId = 1;
  const sandbox = {
    window: {},
    devicePixelRatio: 1,
    ResizeObserver: class {
      constructor(cb) {
        resizeCb = cb;
      }
      observe() {}
    },
  };
  if (withRaf) {
    sandbox.requestAnimationFrame = (fn) => {
      stats.rafScheduled++;
      const id = nextRafId++;
      rafQueue.push({ id, fn });
      return id;
    };
    sandbox.cancelAnimationFrame = (id) => {
      const before = rafQueue.length;
      rafQueue = rafQueue.filter((item) => item.id !== id);
      if (rafQueue.length < before) stats.rafCancelled++;
    };
  }
  runInNewContext(plotScript, sandbox);
  const viewer = sandbox.window.DancePlot.viewer(canvas);
  return {
    viewer,
    canvas,
    ops,
    stats,
    listeners,
    triggerResize() {
      if (resizeCb) resizeCb();
    },
    flushRaf() {
      const queued = rafQueue;
      rafQueue = [];
      for (const item of queued) item.fn();
    },
    pendingRafCount() {
      return rafQueue.length;
    },
    resetTracking() {
      ops.length = 0;
      stats.draws = 0;
      stats.rafScheduled = 0;
      stats.rafCancelled = 0;
    },
  };
}

test('DancePlot.viewer batches 2D particles by species and emits one batched highlight path', () => {
  const h = createPlotHarness({ width: 400, height: 300 });
  const frame = {
    points: [
      [[2, 2, 0], 0],
      [[4, 2, 0], 1],
      [[6, 2, 0], 0],
      [[8, 2, 0], 1],
      [[5, 5, 0], 0],
      [[500, 500, 0], 0], // off-screen, should be culled
    ],
    bonds: [],
    species: ['C', 'O'],
    colors: ['71c4c2', 'ff7865'],
    box: [10, 10, 10],
    d3: false,
    molecule: false,
  };
  h.viewer.show(frame, true);

  const alphaWrites = h.ops.filter((o) => o.op === 'globalAlpha');
  assert.equal(alphaWrites.length, 1);
  assert.equal(alphaWrites[0].value, 1);

  const fills = h.ops.filter((o) => o.op === 'fill');
  // 2 species body fills + 1 batched highlight fill (r = 8 > 2.9)
  assert.equal(fills.length, 3);
  assert.equal(fills[0].fillStyle, '#71c4c2');
  assert.equal(fills[1].fillStyle, '#ff7865');
  assert.equal(fills[2].fillStyle, '#ffffff78');

  // Every arc in batched 2D paths must be immediately preceded by moveTo(x + r, y)
  const arcs = [];
  for (let i = 0; i < h.ops.length; i++) {
    if (h.ops[i].op === 'arc') {
      const prev = h.ops[i - 1];
      assert.equal(prev.op, 'moveTo');
      assert.ok(Math.abs(prev.x - (h.ops[i].x + h.ops[i].r)) < 1e-9);
      assert.ok(Math.abs(prev.y - h.ops[i].y) < 1e-9);
      arcs.push(h.ops[i]);
    }
  }
  // 5 visible bodies + 5 visible highlights (1 off-screen culled)
  assert.equal(arcs.length, 10);
});

test('DancePlot.viewer preserves 3D depth order, interleaved highlights, and merges small-radius runs', () => {
  // Part A: large radius (r > 2.9) with interleaved highlights in ascending rotated z order
  const hLarge = createPlotHarness({ width: 400, height: 300 });
  const largeFrame = {
    points: [
      [[5, 5, 9], 0], // front
      [[5, 5, 1], 1], // back
      [[5, 5, 5], 2], // middle
    ],
    bonds: [],
    species: ['C', 'O', 'N'],
    colors: ['71c4c2', 'ff7865', 'd4b3ff'],
    box: [10, 10, 10],
    d3: true,
    molecule: false,
  };
  hLarge.viewer.show(largeFrame, true);
  const largeFills = hLarge.ops.filter((o) => o.op === 'fill');
  assert.equal(largeFills.length, 6);
  // Back -> middle -> front, each followed immediately by its highlight
  assert.equal(largeFills[0].fillStyle, '#ff7865');
  assert.equal(largeFills[1].fillStyle, '#ffffff78');
  assert.equal(largeFills[2].fillStyle, '#d4b3ff');
  assert.equal(largeFills[3].fillStyle, '#ffffff78');
  assert.equal(largeFills[4].fillStyle, '#71c4c2');
  assert.equal(largeFills[5].fillStyle, '#ffffff78');
  assert.ok(largeFills[0].globalAlpha <= largeFills[2].globalAlpha);
  assert.ok(largeFills[2].globalAlpha <= largeFills[4].globalAlpha);

  // Part B: small radius (r <= 2.9) consecutive particles with identical style & alpha=1 merge into one path
  const hSmall = createPlotHarness({ width: 200, height: 200 });
  const pts = [];
  for (let i = 0; i < 900; i++) {
    // Near the front-top-right corner (10, 10, 10), rotated z/extent > 0.42 so alpha clamps to 1 and r <= 2.9
    pts.push([[9.8 + (i % 10) * 0.01, 9.8 + Math.floor(i / 100) * 0.01, 9.9], 0]);
  }
  hSmall.viewer.show(
    {
      points: pts,
      bonds: [],
      species: ['C'],
      colors: ['71c4c2'],
      box: [10, 10, 10],
      d3: true,
      molecule: false,
    },
    true,
  );
  const smallFills = hSmall.ops.filter((o) => o.op === 'fill');
  const smallArcs = hSmall.ops.filter((o) => o.op === 'arc');
  const smallStyleWrites = hSmall.ops.filter((o) => o.op === 'fillStyle');
  assert.equal(smallArcs.length, 900);
  assert.equal(smallFills.length, 1, 'consecutive same-style alpha=1 r<=2.9 particles should merge');
  assert.equal(smallStyleWrites.length, 1, 'redundant fillStyle writes should be skipped');
});

test('DancePlot.viewer aligns bonds with projected particle coordinates before 3D depth sorting', () => {
  const h = createPlotHarness({ width: 400, height: 300 });
  const frame = {
    points: [
      [[8, 7, 9], 0], // idx 0 (front)
      [[2, 3, 1], 1], // idx 1 (back)
      [[3, 8, 6], 2], // idx 2 (mid-front)
      [[7, 2, 3], 3], // idx 3 (mid-back)
    ],
    bonds: [
      [0, 1],
      [2, 3],
    ],
    species: ['C', 'O', 'N', 'S'],
    colors: ['71c4c2', 'ff7865', 'd4b3ff', 'f5cf71'],
    box: [10, 10, 10],
    d3: true,
    molecule: true,
  };
  h.viewer.show(frame, true);

  // Extract bond segments (drawn before particle fills)
  const bondStrokeIdx = h.ops.findIndex((o) => o.op === 'stroke');
  assert.ok(bondStrokeIdx > 0);
  const bondSegments = [];
  for (let i = 0; i < bondStrokeIdx; i++) {
    if (h.ops[i].op === 'moveTo' && h.ops[i + 1]?.op === 'lineTo') {
      bondSegments.push([
        [h.ops[i].x, h.ops[i].y],
        [h.ops[i + 1].x, h.ops[i + 1].y],
      ]);
    }
  }
  assert.equal(bondSegments.length, 2);

  // Map each particle's rendered body arc center by species color
  const colorToCenter = new Map();
  let lastArc = null;
  for (let i = bondStrokeIdx + 1; i < h.ops.length; i++) {
    if (h.ops[i].op === 'arc') lastArc = h.ops[i];
    if (h.ops[i].op === 'fill' && h.ops[i].fillStyle !== '#ffffff78') {
      colorToCenter.set(h.ops[i].fillStyle, [lastArc.x, lastArc.y]);
    }
  }
  const c0 = colorToCenter.get('#71c4c2');
  const c1 = colorToCenter.get('#ff7865');
  const c2 = colorToCenter.get('#d4b3ff');
  const c3 = colorToCenter.get('#f5cf71');
  assert.ok(Math.abs(bondSegments[0][0][0] - c0[0]) < 1e-9);
  assert.ok(Math.abs(bondSegments[0][0][1] - c0[1]) < 1e-9);
  assert.ok(Math.abs(bondSegments[0][1][0] - c1[0]) < 1e-9);
  assert.ok(Math.abs(bondSegments[0][1][1] - c1[1]) < 1e-9);
  assert.ok(Math.abs(bondSegments[1][0][0] - c2[0]) < 1e-9);
  assert.ok(Math.abs(bondSegments[1][0][1] - c2[1]) < 1e-9);
  assert.ok(Math.abs(bondSegments[1][1][0] - c3[0]) < 1e-9);
  assert.ok(Math.abs(bondSegments[1][1][1] - c3[1]) < 1e-9);
});

test('DancePlot.viewer coalesces 20 pointermove events into one rAF draw and cancels on show/reset', () => {
  const frame = {
    points: [
      [[2, 3, 4], 0],
      [[8, 7, 6], 1],
    ],
    bonds: [[0, 1]],
    species: ['C', 'O'],
    colors: ['71c4c2', 'ff7865'],
    box: [10, 10, 10],
    d3: true,
    molecule: false,
  };
  const h = createPlotHarness({ width: 400, height: 300, withRaf: true });
  h.viewer.show(frame, true);
  h.resetTracking();

  // 20 pointermove events during a drag burst
  h.listeners.pointerdown[0]({ clientX: 100, clientY: 100, pointerId: 1 });
  for (let i = 1; i <= 20; i++) {
    h.listeners.pointermove[0]({ clientX: 100 + i * 5, clientY: 100 + i * 2 });
  }
  assert.equal(h.stats.draws, 0, 'pointermove should not draw synchronously when rAF exists');
  assert.equal(h.stats.rafScheduled, 1, '20 pointermove events should schedule only 1 rAF');
  assert.equal(h.pendingRafCount(), 1);

  h.flushRaf();
  assert.equal(h.stats.draws, 1, 'flushing rAF should perform exactly 1 draw');
  const coalescedArcs = h.ops.filter((o) => o.op === 'arc').map((a) => [a.x, a.y]);

  // Verify accumulated delta matches a single drag of (+100, +40)
  const hRef = createPlotHarness({ width: 400, height: 300, withRaf: true });
  hRef.viewer.show(frame, true);
  hRef.resetTracking();
  hRef.listeners.pointerdown[0]({ clientX: 100, clientY: 100, pointerId: 1 });
  hRef.listeners.pointermove[0]({ clientX: 200, clientY: 140 });
  hRef.flushRaf();
  const refArcs = hRef.ops.filter((o) => o.op === 'arc').map((a) => [a.x, a.y]);
  assert.equal(coalescedArcs.length, refArcs.length);
  for (let i = 0; i < coalescedArcs.length; i++) {
    assert.ok(Math.abs(coalescedArcs[i][0] - refArcs[i][0]) < 1e-9);
    assert.ok(Math.abs(coalescedArcs[i][1] - refArcs[i][1]) < 1e-9);
  }

  // show() cancels pending rAF and draws immediately
  h.resetTracking();
  h.listeners.pointermove[0]({ clientX: 210, clientY: 145 });
  assert.equal(h.pendingRafCount(), 1);
  h.viewer.show(frame, false);
  assert.equal(h.stats.rafCancelled, 1);
  assert.equal(h.pendingRafCount(), 0);
  assert.equal(h.stats.draws, 1);
  h.flushRaf();
  assert.equal(h.stats.draws, 1);

  // reset() cancels pending rAF and draws immediately
  h.resetTracking();
  h.listeners.pointermove[0]({ clientX: 220, clientY: 150 });
  assert.equal(h.pendingRafCount(), 1);
  h.viewer.reset();
  assert.equal(h.stats.rafCancelled, 1);
  assert.equal(h.pendingRafCount(), 0);
  assert.equal(h.stats.draws, 1);

  // ResizeObserver coalesces multiple notifications into 1 rAF draw
  h.resetTracking();
  h.triggerResize();
  h.triggerResize();
  h.triggerResize();
  assert.equal(h.stats.draws, 0);
  assert.equal(h.stats.rafScheduled, 1);
  h.flushRaf();
  assert.equal(h.stats.draws, 1);

  // Fallback to synchronous draw when requestAnimationFrame is unavailable
  const hNoRaf = createPlotHarness({ width: 400, height: 300, withRaf: false });
  hNoRaf.viewer.show(frame, true);
  hNoRaf.resetTracking();
  hNoRaf.listeners.pointerdown[0]({ clientX: 10, clientY: 10, pointerId: 1 });
  hNoRaf.listeners.pointermove[0]({ clientX: 20, clientY: 15 });
  assert.equal(hNoRaf.stats.draws, 1);
});

test('DancePlot.viewer handles empty points, zero canvas size, and growing buffers', () => {
  // Zero canvas size
  const hZero = createPlotHarness({ width: 0, height: 300 });
  hZero.viewer.show(
    { points: [[[1, 1, 0], 0]], bonds: [], species: ['C'], colors: ['71c4c2'], box: [10, 10, 10], d3: false },
    true,
  );
  assert.equal(hZero.stats.draws, 0);

  // Empty points
  const h = createPlotHarness({ width: 400, height: 300 });
  h.viewer.show(
    { points: [], bonds: [], species: ['C'], colors: ['71c4c2'], box: [10, 10, 10], d3: false, molecule: false },
    true,
  );
  assert.equal(h.stats.draws, 1);
  assert.equal(h.ops.filter((o) => o.op === 'arc').length, 0);

  // Grow buffer from 3 -> 50 -> 5 particles
  const makePts = (n) => Array.from({ length: n }, (_, i) => [[(i % 10) + 0.5, Math.floor(i / 10) + 0.5, 0], i % 2]);
  for (const count of [3, 50, 5]) {
    h.resetTracking();
    h.viewer.show(
      {
        points: makePts(count),
        bonds: [],
        species: ['C', 'H'],
        colors: ['71c4c2', 'eeeae3'],
        box: [10, 10, 10],
        d3: false,
        molecule: false,
      },
      false,
    );
    const bodyFills = h.ops.filter((o) => o.op === 'fill' && o.fillStyle !== '#ffffff78');
    assert.equal(bodyFills.length, 2);
    // Count body arcs before the highlight fillStyle write
    const hlIdx = h.ops.findIndex((o) => o.op === 'fillStyle' && o.value === '#ffffff78');
    const bodyArcs = (hlIdx === -1 ? h.ops : h.ops.slice(0, hlIdx)).filter((o) => o.op === 'arc');
    assert.equal(bodyArcs.length, count);
  }
});

function createChartHarness({ width = 400, height = 150, withTheme = false, dpr = 1 } = {}) {
  const ops = [];
  const attrs = new Map();
  let clientWidthVal = width;
  let clientHeightVal = height;
  const counts = { clientWidth: 0, clientHeight: 0, getComputedStyle: 0, themeColors: 0 };
  let fillStyle = '';
  let strokeStyle = '';
  let lineWidth = 1;
  let font = '';
  let textAlign = 'left';

  const g = {
    setTransform() {},
    clearRect(x, y, w, h) {
      ops.push({ op: 'clearRect', x, y, w, h });
    },
    beginPath() {
      ops.push({ op: 'beginPath' });
    },
    moveTo(x, y) {
      ops.push({ op: 'moveTo', x, y });
    },
    lineTo(x, y) {
      ops.push({ op: 'lineTo', x, y });
    },
    arc(x, y, r, s, e) {
      ops.push({ op: 'arc', x, y, r, s, e });
    },
    fill() {
      ops.push({ op: 'fill', fillStyle });
    },
    stroke() {
      ops.push({ op: 'stroke', strokeStyle, lineWidth });
    },
    fillText(text, x, y, maxWidth) {
      ops.push({ op: 'fillText', text, x, y, maxWidth, fillStyle, textAlign });
    },
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(v) {
      fillStyle = v;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(v) {
      strokeStyle = v;
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(v) {
      lineWidth = v;
    },
    get font() {
      return font;
    },
    set font(v) {
      font = v;
    },
    get textAlign() {
      return textAlign;
    },
    set textAlign(v) {
      textAlign = v;
    },
  };

  const canvas = {
    get clientWidth() {
      counts.clientWidth++;
      return clientWidthVal;
    },
    get clientHeight() {
      counts.clientHeight++;
      return clientHeightVal;
    },
    width: 0,
    height: 0,
    getContext() {
      return g;
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.get(k);
    },
    addEventListener() {},
    setPointerCapture() {},
  };

  const observers = [];
  class MockResizeObserver {
    constructor(cb) {
      this.cb = cb;
      this.targets = new Set();
      observers.push(this);
    }
    observe(el) {
      this.targets.add(el);
    }
  }

  let themePalette = { muted: '#516055', line: '#d8dfd2', accent: '#2e6550' };
  const win = {};
  if (withTheme) {
    win.MolAstriaCanvasTheme = {
      colors() {
        counts.themeColors++;
        return themePalette;
      },
    };
  }

  const sandbox = {
    window: win,
    devicePixelRatio: dpr,
    ResizeObserver: MockResizeObserver,
    getComputedStyle() {
      counts.getComputedStyle++;
      return {
        getPropertyValue(name) {
          if (name === '--muted') return themePalette.muted;
          if (name === '--line') return themePalette.line;
          if (name === '--accent-text') return themePalette.accent;
          return '';
        },
      };
    },
  };

  runInNewContext(plotScript, sandbox);

  return {
    plot: sandbox.window.DancePlot.plot,
    viewer: sandbox.window.DancePlot.viewer,
    canvas,
    ops,
    counts,
    attrs,
    setSize(w, h, { notify = true, withEntries = true } = {}) {
      clientWidthVal = w;
      clientHeightVal = h;
      if (notify) {
        for (const obs of observers) {
          if (obs.targets.has(canvas)) {
            if (withEntries) obs.cb([{ target: canvas, contentRect: { width: w, height: h } }]);
            else obs.cb();
          }
        }
      }
    },
    setPalette(p) {
      themePalette = p;
    },
    resetTracking() {
      ops.length = 0;
      counts.clientWidth = 0;
      counts.clientHeight = 0;
      counts.getComputedStyle = 0;
      counts.themeColors = 0;
    },
  };
}

test('DancePlot.plot and viewer cache canvas dimensions via ResizeObserver and use MolAstriaCanvasTheme with fallback', () => {
  // 1. With MolAstriaCanvasTheme: zero getComputedStyle and zero clientWidth/clientHeight reads in steady state
  const h = createChartHarness({ width: 400, height: 150, withTheme: true, dpr: 2 });
  const sampleSeries = [
    [0, 1.0],
    [1, 2.0],
    [2, 1.5],
  ];
  h.plot(h.canvas, sampleSeries, 'Time t', 'Temperature');
  assert.equal(h.counts.clientWidth, 1);
  assert.equal(h.counts.clientHeight, 1);
  assert.equal(h.counts.getComputedStyle, 0);
  assert.equal(h.counts.themeColors, 1);
  assert.equal(h.canvas.width, 800);
  assert.equal(h.canvas.height, 300);

  h.resetTracking();
  for (let i = 0; i < 50; i++) {
    h.plot(h.canvas, sampleSeries, 'Time t', 'Temperature');
  }
  assert.equal(h.counts.clientWidth, 0, 'steady-state plot must not read clientWidth');
  assert.equal(h.counts.clientHeight, 0, 'steady-state plot must not read clientHeight');
  assert.equal(h.counts.getComputedStyle, 0, 'steady-state plot must not call getComputedStyle');

  // ResizeObserver updates cached dimensions cleanly without reading clientWidth/clientHeight
  h.setSize(520, 180, { notify: true, withEntries: true });
  h.resetTracking();
  h.plot(h.canvas, sampleSeries, 'Time t', 'Temperature');
  assert.equal(h.counts.clientWidth, 0);
  assert.equal(h.counts.clientHeight, 0);
  assert.equal(h.canvas.width, 1040);
  assert.equal(h.canvas.height, 360);

  // Hiding canvas (0x0) invalidates cache and skips drawing; showing again restores clean drawing
  h.setSize(0, 0, { notify: true, withEntries: true });
  h.resetTracking();
  h.plot(h.canvas, sampleSeries, 'Time t', 'Temperature');
  assert.equal(h.ops.length, 0);
  assert.equal(h.attrs.get('aria-label'), 'Temperature · Time t');
  h.setSize(360, 140, { notify: true, withEntries: true });
  h.resetTracking();
  h.plot(h.canvas, sampleSeries, 'Time t', 'Temperature');
  assert.equal(h.canvas.width, 720);
  assert.equal(h.canvas.height, 280);
  assert.ok(h.ops.some((o) => o.op === 'stroke'));

  // 2. Canvas starting hidden at zero size still gets observed and draws once visible
  const hHidden = createChartHarness({ width: 0, height: 0, withTheme: true });
  hHidden.plot(hHidden.canvas, sampleSeries, 'Time t', 'Temperature');
  assert.equal(hHidden.ops.length, 0);
  hHidden.setSize(300, 150, { notify: true, withEntries: true });
  hHidden.resetTracking();
  hHidden.plot(hHidden.canvas, sampleSeries, 'Time t', 'Temperature');
  assert.equal(hHidden.counts.clientWidth, 0);
  assert.equal(hHidden.canvas.width, 300);
  assert.equal(hHidden.canvas.height, 150);

  // 3. Fallback to getComputedStyle(canvas) when MolAstriaCanvasTheme is absent
  const hFallback = createChartHarness({ width: 400, height: 150, withTheme: false });
  hFallback.plot(hFallback.canvas, sampleSeries, 'Time t', 'Temperature');
  assert.equal(hFallback.counts.getComputedStyle, 1);
  const curveStroke = hFallback.ops.filter((o) => o.op === 'stroke').at(-1);
  assert.equal(curveStroke.strokeStyle, '#2e6550');

  // 4. Viewer steady-state frames do not read clientWidth/clientHeight, and no-entries resize invalidates cache
  const hViewer = createChartHarness({ width: 400, height: 300, withTheme: true });
  const v = hViewer.viewer(hViewer.canvas);
  const frame = {
    points: [[[5, 5, 0], 0]],
    bonds: [],
    species: ['C'],
    colors: ['71c4c2'],
    box: [10, 10, 10],
    d3: false,
    molecule: false,
  };
  v.show(frame, true);
  hViewer.resetTracking();
  for (let i = 0; i < 20; i++) v.show(frame, false);
  assert.equal(hViewer.counts.clientWidth, 0, 'steady-state viewer must not read clientWidth');
  assert.equal(hViewer.counts.clientHeight, 0, 'steady-state viewer must not read clientHeight');

  // Resize callback without entries (minimal stub) invalidates cache and refreshes size on next draw
  hViewer.setSize(600, 320, { notify: true, withEntries: false });
  assert.equal(hViewer.canvas.width, 600);
  assert.equal(hViewer.canvas.height, 320);
});

test('DancePlot.plot decimates 10,000-sample series to per-column min/max envelopes while preserving extrema and endpoints', () => {
  const h = createChartHarness({ width: 400, height: 150, withTheme: true });
  const n = 10000;
  const values = new Array(n);
  for (let i = 0; i < n; i++) {
    values[i] = [i * 0.01, Math.sin(i * 0.05) * 10];
  }
  // Inject sharp global max and global min in the same pixel column
  values[5000] = [50.0, 250.5];
  values[5001] = [50.01, -180.25];
  // Distinct first and last values
  values[0] = [0, 12.34];
  values[n - 1] = [(n - 1) * 0.01, -45.67];

  h.plot(h.canvas, values, 'Time t', 'Energy');

  // Exact min/max in aria-label
  assert.equal(h.attrs.get('aria-label'), 'Energy · Time t · -180.3 – 250.5');

  // Extract the curve path (between the 3rd grid stroke and the final curve stroke)
  const strokeIndices = [];
  for (let i = 0; i < h.ops.length; i++) {
    if (h.ops[i].op === 'stroke') strokeIndices.push(i);
  }
  assert.equal(strokeIndices.length, 4, '3 grid lines + 1 curve stroke');
  const curveOps = h.ops.slice(strokeIndices[2] + 1, strokeIndices[3]);
  const moveOps = curveOps.filter((o) => o.op === 'moveTo');
  const lineOps = curveOps.filter((o) => o.op === 'lineTo');
  assert.equal(moveOps.length, 1, 'decimated curve starts with moveTo(first)');

  // Check per-column count for intermediate lineTo points (excluding final endpoint)
  const plotW = 400 - 82; // 318
  const intermediateLines = lineOps.slice(0, -1);
  const perCol = new Map();
  for (const pt of intermediateLines) {
    const col = Math.floor(pt.x);
    perCol.set(col, (perCol.get(col) || 0) + 1);
  }
  for (const [col, count] of perCol) {
    assert.ok(count <= 2, `pixel column ${col} must emit at most 2 vertical extrema, got ${count}`);
  }
  assert.ok(lineOps.length <= 2 * (plotW + 1) + 1, `expected decimated path, got ${lineOps.length} lineTo ops`);

  // Verify global max (y = 12) and global min (y = 12 + 110 = 122) are both preserved in the curve
  const ys = [moveOps[0].y, ...lineOps.map((o) => o.y)];
  assert.ok(Math.abs(Math.min(...ys) - 12) < 1e-9, 'global max must be preserved');
  assert.ok(Math.abs(Math.max(...ys) - 122) < 1e-9, 'global min must be preserved');

  // Verify terminal point and dot match values[n - 1]
  const lastLine = lineOps.at(-1);
  const dot = h.ops.find((o) => o.op === 'arc');
  assert.ok(dot, 'terminal dot must be drawn');
  assert.ok(Math.abs(lastLine.x - (400 - 6)) < 1e-9);
  assert.ok(Math.abs(dot.x - lastLine.x) < 1e-9);
  assert.ok(Math.abs(dot.y - lastLine.y) < 1e-9);

  // Empty, single-point, and constant-y series preserve exact behavior
  h.resetTracking();
  h.plot(h.canvas, [], 'Time t', 'Energy');
  assert.equal(h.attrs.get('aria-label'), 'Energy · Time t · —');
  assert.ok(h.ops.some((o) => o.op === 'fillText' && o.text === '—'));

  h.resetTracking();
  h.plot(h.canvas, [[5, 3.5]], 'Time t', 'Energy');
  assert.equal(h.attrs.get('aria-label'), 'Energy · Time t · 3.5 – 3.5');
  const singleDot = h.ops.find((o) => o.op === 'arc');
  assert.ok(Math.abs(singleDot.x - 76) < 1e-9);
  assert.ok(Math.abs(singleDot.y - 67) < 1e-9);
});

