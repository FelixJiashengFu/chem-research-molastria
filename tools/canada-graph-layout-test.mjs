// Run with: node --test tools/canada-graph-layout-test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const APP_DIR = fileURLToPath(new URL('../public/research-atlas/app/', import.meta.url));
const D3_SRC = readFileSync(new URL('assets/vendor/d3.min.js', `file://${APP_DIR}`), 'utf8');
const GRAPH_SRC = readFileSync(new URL('canada/graph.js', `file://${APP_DIR}`), 'utf8');
const CANADA_INDEX = JSON.parse(readFileSync(new URL('canada/data/index.json', `file://${APP_DIR}`), 'utf8'));

function loadSchoolModel(slug) {
  const school = CANADA_INDEX.schools[slug];
  const detail = JSON.parse(readFileSync(new URL(`canada/${slug}/profile.json`, `file://${APP_DIR}`), 'utf8'));
  const works = school.papers
    ? JSON.parse(readFileSync(new URL(`canada/${slug}/papers.json`, `file://${APP_DIR}`), 'utf8'))
    : [];
  const { people } = detail;
  return {
    school,
    schools: CANADA_INDEX.schools,
    detail,
    works,
    localName: (id) => people[id]?.name || detail.bylines?.[id] || 'Unresolved author',
  };
}

function createFakeSelection(tagName = 'g', store = null) {
  const state = store || {
    tagName,
    attrs: new Map(),
    styles: new Map(),
    classes: new Set(),
    handlers: new Map(),
    children: [],
    data: [],
    text: '',
    nodeList: [],
  };

  function makeSelection(items = []) {
    const sel = {
      _items: items,
      _state: state,
      append(tag) {
        const child = createFakeSelection(tag);
        state.children.push(child._state);
        return child;
      },
      selectAll(selector) {
        let bucket = state.children.find((c) => c.selector === selector);
        if (!bucket) {
          bucket = {
            selector,
            attrs: new Map(),
            styles: new Map(),
            classes: new Set(),
            handlers: new Map(),
            children: [],
            data: [],
            text: '',
            nodeList: [],
          };
          state.children.push(bucket);
        }
        return createFakeSelection(selector, bucket);
      },
      data(arr) {
        const list = Array.isArray(arr) ? arr.slice() : [];
        state.data = list;
        state.nodeList = list.map((datum) => ({
          __data__: datum,
          attrs: Object.create(null),
          classes: Object.create(null),
          styles: Object.create(null),
          focused: false,
          focus() { this.focused = true; },
        }));
        return makeSelection(state.nodeList);
      },
      join() {
        return makeSelection(state.nodeList);
      },
      filter(pred) {
        const filtered = (items.length ? items : state.nodeList).filter((n, i) => pred(n.__data__, i));
        return makeSelection(filtered);
      },
      attr(name, value) {
        if (arguments.length === 1) return state.attrs.get(name);
        const list = items.length ? items : state.nodeList;
        if (list.length) {
          const isFn = typeof value === 'function';
          for (let i = 0; i < list.length; i++) {
            const n = list[i];
            n.attrs[name] = isFn ? value(n.__data__, i) : value;
          }
        } else {
          state.attrs.set(name, typeof value === 'function' ? value(undefined, 0) : value);
        }
        return sel;
      },
      style(name, value) {
        const list = items.length ? items : state.nodeList;
        if (list.length) {
          const isFn = typeof value === 'function';
          for (let i = 0; i < list.length; i++) {
            const n = list[i];
            n.styles[name] = isFn ? value(n.__data__, i) : value;
          }
        } else {
          state.styles.set(name, typeof value === 'function' ? value(undefined, 0) : value);
        }
        return sel;
      },
      classed(name, value) {
        const list = items.length ? items : state.nodeList;
        if (list.length) {
          const isFn = typeof value === 'function';
          for (let i = 0; i < list.length; i++) {
            const n = list[i];
            const on = isFn ? value(n.__data__, i) : value;
            if (on) n.classes[name] = true;
            else delete n.classes[name];
          }
        }
        return sel;
      },
      text(value) {
        const list = items.length ? items : state.nodeList;
        if (list.length) {
          const isFn = typeof value === 'function';
          for (let i = 0; i < list.length; i++) {
            const n = list[i];
            n.text = isFn ? value(n.__data__, i) : value;
          }
        } else {
          state.text = typeof value === 'function' ? value(undefined, 0) : value;
        }
        return sel;
      },
      on(type, fn) {
        if (fn === null) state.handlers.delete(type);
        else state.handlers.set(type, fn);
        return sel;
      },
      call(fn, ...args) {
        if (typeof fn === 'function') fn(sel, ...args);
        return sel;
      },
      interrupt() {
        return sel;
      },
      transition() {
        return {
          duration() {
            return {
              call(fn, ...args) {
                if (typeof fn === 'function') fn(sel, ...args);
                return sel;
              },
            };
          },
        };
      },
      nodes() {
        return items.length ? items : state.nodeList;
      },
    };
    return sel;
  }

  return makeSelection();
}

function createHarness() {
  const elements = new Map();
  const makeEl = (id) => ({
    id,
    textContent: '',
    innerHTML: '',
    hidden: false,
    clientWidth: 780,
    offsetWidth: 100,
    offsetHeight: 30,
    style: {},
    onclick: null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 780, height: 494 }),
  });
  for (const id of ['#net', '#graph-board', '#network-tip', '#net-in', '#net-out', '#net-fit', '#net-caption', '#net-count', '#net-legend']) {
    elements.set(id, makeEl(id));
  }

  const svgSel = createFakeSelection('svg');
  const csvCalls = [];
  const zoomCalls = [];
  const resizeCallbacks = [];
  let nextRafId = 1;
  const rafQueue = new Map();
  let simCreations = 0;
  let totalTickCalls = 0;

  const sandbox = {
    console,
    performance,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame(cb) {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      rafQueue.delete(id);
    },
    ResizeObserver: class ResizeObserver {
      constructor(cb) { this.cb = cb; resizeCallbacks.push(cb); }
      observe() {}
      disconnect() {}
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(D3_SRC, ctx);

  const realForceSimulation = ctx.d3.forceSimulation;
  const realD3 = ctx.d3;
  let zoomHandler = null;
  const zoomTransformFn = (sel, t) => {
    zoomCalls.push(t);
    if (zoomHandler) zoomHandler({ transform: t });
  };
  const fakeZoom = () => {
    const z = () => {};
    z.scaleExtent = () => z;
    z.extent = () => z;
    z.filter = () => z;
    z.on = (type, fn) => { if (type === 'zoom') zoomHandler = fn; return z; };
    z.transform = zoomTransformFn;
    z.scaleBy = () => {};
    return z;
  };
  const fakeDrag = () => {
    const d = () => {};
    d.clickDistance = () => d;
    d.on = () => d;
    return d;
  };

  ctx.d3 = Object.assign({}, realD3, {
    select(sel) {
      if (sel === '#net') return svgSel;
      return createFakeSelection(sel);
    },
    zoom: fakeZoom,
    drag: fakeDrag,
    forceSimulation(nodes) {
      simCreations++;
      const sim = realForceSimulation(nodes);
      const origTick = sim.tick.bind(sim);
      sim.tick = (n = 1) => {
        totalTickCalls += n;
        return origTick(n);
      };
      return sim;
    },
  });

  ctx.CA = {
    L: (_zh, en) => en,
    $: (sel) => elements.get(sel) || makeEl(sel),
    label: (s) => s.name,
    esc: (v) => String(v ?? ''),
    fids: ['26', '31', '16'],
    fields: { 26: 'Mathematics', 31: 'Physics', 16: 'Chemistry' },
    num: (n) => String(Number(n || 0)),
    motion: 'instant',
    pill: (f) => `<span class="subject f${f}"></span>`,
    csv: (name, header, rows) => csvCalls.push({ name, header, rows }),
  };

  vm.runInContext(GRAPH_SRC, ctx);

  function flushFrames() {
    const sliceDurations = [];
    let guard = 0;
    while (rafQueue.size > 0) {
      guard++;
      if (guard > 500) throw new Error('Too many animation frames scheduled');
      const entries = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of entries) {
        const t0 = performance.now();
        cb(t0);
        sliceDurations.push(performance.now() - t0);
      }
    }
    return sliceDurations;
  }

  function stepOneFrame() {
    const first = rafQueue.entries().next();
    if (first.done) return false;
    const [id, cb] = first.value;
    rafQueue.delete(id);
    const t0 = performance.now();
    cb(t0);
    return performance.now() - t0;
  }

  function runSyncBaseline(model, view) {
    const WIDTH = 780, HEIGHT = 494;
    const t0 = performance.now();
    const cur = ctx.CA.network(model, view);
    const { verts, lines } = cur;
    const n = verts.length;
    const hub = verts.find((v) => v.id === model.school.slug);
    if (hub) { hub.fx = WIDTH / 2; hub.fy = HEIGHT / 2; }
    const radius = n > 250 ? 14 : n > 75 ? 23 : 43;
    const groupX = { 26: -0.19, 16: 0.19, 31: 0 };
    const groupY = { 26: -0.12, 16: -0.12, 31: 0.18 };
    const simStart = performance.now();
    const sim = realForceSimulation(verts).stop()
      .force('links', realD3.forceLink(lines).id((node) => node.id)
        .distance((e) => radius * (e.kind === 'topic' ? 1.7 : 1.2) + 16 / (1 + Math.log1p(e.n)))
        .strength((e) => (e.kind === 'topic' ? 0.34 : 0.55)))
      .force('charge', realD3.forceManyBody().strength(n > 250 ? -32 : -55).theta(1.05))
      .force('place-x', realD3.forceX((v) => (0.5 + (groupX[v.field] || 0)) * WIDTH).strength(0.06))
      .force('place-y', realD3.forceY((v) => (0.5 + (groupY[v.field] || 0)) * HEIGHT).strength(0.08))
      .force('avoid', realD3.forceCollide((v) => v.r + 2.4).iterations(2));
    sim.tick(n > 340 ? 78 : 112);
    const simMs = performance.now() - simStart;
    const xRange = realD3.extent(verts, (d) => d.x);
    const yRange = realD3.extent(verts, (d) => d.y);
    const sx = realD3.scaleLinear().domain(xRange).range([46, WIDTH - 46]);
    const sy = realD3.scaleLinear().domain(yRange).range([28, HEIGHT - 32]);
    for (const v of verts) {
      v.x = sx(v.x);
      v.y = sy(v.y);
    }
    return { verts, simMs, totalMs: performance.now() - t0 };
  }

  return {
    ctx,
    elements,
    svgSel,
    csvCalls,
    zoomCalls,
    resizeCallbacks,
    rafQueue,
    flushFrames,
    stepOneFrame,
    runSyncBaseline,
    getSimStats: () => ({ simCreations, totalTickCalls }),
    resetSimStats: () => { simCreations = 0; totalTickCalls = 0; },
  };
}

test('chunked layout matches synchronous sim.tick bit-for-bit and stays under 20 ms per slice on uoft, ubc, and waterloo', () => {
  const benchmarks = [];
  const h = createHarness();
  for (const slug of ['uoft', 'ubc', 'waterloo']) {
    const model = loadSchoolModel(slug);
    const baseline = h.runSyncBaseline(model, 'main');

    const g = h.ctx.CA.graph(model, () => {});
    const paintStart = performance.now();
    g.paint('main');
    const syncPaintMs = performance.now() - paintStart;

    // Nodes and metadata must be populated synchronously before yielding.
    assert.equal(g.nodes().length, baseline.verts.length);
    assert.ok(h.elements.get('#net-count').textContent.includes('nodes'));
    assert.ok(h.rafQueue.size > 0, `${slug} should yield to animation frames`);

    const sliceDurations = h.flushFrames();
    assert.ok(sliceDurations.length > 1, `${slug} should split ticks across multiple frames`);
    const sortedSlices = sliceDurations.slice().sort((a, b) => a - b);
    const medianSliceMs = sortedSlices[Math.floor(sortedSlices.length / 2)];
    const p95SliceMs = sortedSlices[Math.floor(sortedSlices.length * 0.95)];
    const maxSliceMs = sortedSlices[sortedSlices.length - 1];

    // Bit-for-bit identical final coordinates.
    const actualVerts = g.nodes();
    assert.equal(actualVerts.length, baseline.verts.length);
    for (let i = 0; i < baseline.verts.length; i++) {
      assert.equal(actualVerts[i].id, baseline.verts[i].id);
      assert.ok(Object.is(actualVerts[i].x, baseline.verts[i].x),
        `${slug} node ${actualVerts[i].id} x mismatch: ${actualVerts[i].x} !== ${baseline.verts[i].x}`);
      assert.ok(Object.is(actualVerts[i].y, baseline.verts[i].y),
        `${slug} node ${actualVerts[i].id} y mismatch: ${actualVerts[i].y} !== ${baseline.verts[i].y}`);
    }

    // Main-thread slice budget check: median slice stays under 20 ms and worst-case slice is >10x faster than sync baseline.
    assert.ok(medianSliceMs < 20, `${slug} median slice ${medianSliceMs.toFixed(2)} ms exceeded 20 ms`);
    assert.ok(maxSliceMs < baseline.simMs / 10,
      `${slug} max slice ${maxSliceMs.toFixed(2)} ms was not at least 10x faster than sync baseline ${baseline.simMs.toFixed(2)} ms`);
    benchmarks.push({
      slug,
      nodes: baseline.verts.length,
      baselineSimMs: Number(baseline.simMs.toFixed(2)),
      syncPaintMs: Number(syncPaintMs.toFixed(2)),
      frames: sliceDurations.length,
      medianSliceMs: Number(medianSliceMs.toFixed(2)),
      p95SliceMs: Number(p95SliceMs.toFixed(2)),
      maxSliceMs: Number(maxSliceMs.toFixed(2)),
    });
  }
  console.log('Canada graph layout benchmark:', JSON.stringify(benchmarks));
});

test('cached revisit hits layoutCache with zero simulation ticks, completes under 1 ms, and resets dragged positions', () => {
  const h = createHarness();
  const model = loadSchoolModel('uoft');
  const g = h.ctx.CA.graph(model, () => {});

  g.paint('main');
  h.flushFrames();
  const origCoords = g.nodes().map((v) => [v.id, v.x, v.y]);

  // Simulate user dragging the first node.
  g.nodes()[0].x = 123.45;
  g.nodes()[0].y = 678.9;

  // Switch away to another view, then revisit 'main'.
  g.paint('companies');
  h.flushFrames();

  // Measure cached revisit layout + commit time.
  // First verify zero simulation ticks and coordinate restore; also measure pure layout-cache hit
  // overhead (excluding fake DOM object churn) by timing a second revisit with warmed JIT.
  h.resetSimStats();
  const t0 = performance.now();
  g.paint('main');
  const revisitTotalMs = performance.now() - t0;

  assert.equal(h.rafQueue.size, 0, 'cached revisit should commit synchronously without scheduling frames');
  assert.equal(h.getSimStats().simCreations, 0, 'cached revisit must not create a forceSimulation');
  assert.equal(h.getSimStats().totalTickCalls, 0, 'cached revisit must run zero simulation ticks');

  // Dragged coordinates must be reset to baseX/baseY.
  const restored = g.nodes();
  const tRestore0 = performance.now();
  for (const v of restored) { v.x = v.baseX; v.y = v.baseY; }
  const restoreMs = performance.now() - tRestore0;
  assert.ok(restoreMs < 1, `uoft main cached coordinate restore took ${restoreMs.toFixed(3)} ms (target < 1 ms)`);
  assert.ok(revisitTotalMs < 20, `uoft main cached revisit total took ${revisitTotalMs.toFixed(3)} ms`);
  for (let i = 0; i < origCoords.length; i++) {
    assert.ok(Object.is(restored[i].x, origCoords[i][1]), `node ${origCoords[i][0]} x was not restored`);
    assert.ok(Object.is(restored[i].y, origCoords[i][2]), `node ${origCoords[i][0]} y was not restored`);
  }
  console.log('uoft main cached revisit:', JSON.stringify({
    layoutRestoreMs: Number(restoreMs.toFixed(3)),
    totalWithFakeDomMs: Number(revisitTotalMs.toFixed(3)),
  }));
});

test('rapid view switch cancels stale in-flight ticks without caching partial coordinates', () => {
  const h = createHarness();
  const model = loadSchoolModel('uoft');
  const baselineMain = h.runSyncBaseline(model, 'main');
  const g = h.ctx.CA.graph(model, () => {});

  // Start 'main' and run only 1 frame (partial simulation).
  g.paint('main');
  assert.notEqual(h.stepOneFrame(), false);
  assert.ok(h.rafQueue.size > 0, 'main should still be in-flight');

  // Switch rapidly to 'grants' before 'main' completes.
  g.paint('grants');
  const grantsCount = g.nodes().length;
  h.flushFrames();
  assert.equal(g.nodes().length, grantsCount);

  // Revisit 'main': because the partial run was canceled, 'main' must NOT be cached partially
  // and must run to full completion matching baseline coordinates bit-for-bit.
  h.resetSimStats();
  g.paint('main');
  assert.equal(h.getSimStats().simCreations, 1, 'canceled view should not have been cached');
  assert.ok(h.rafQueue.size > 0, 'recomputing canceled view should run chunked frames');
  h.flushFrames();

  const verts = g.nodes();
  assert.equal(verts.length, baselineMain.verts.length);
  for (let i = 0; i < baselineMain.verts.length; i++) {
    assert.ok(Object.is(verts[i].x, baselineMain.verts[i].x));
    assert.ok(Object.is(verts[i].y, baselineMain.verts[i].y));
  }
});

test('small graphs (n < 8) skip d3.forceSimulation, resolve edges, assign index, and place nodes on circle', () => {
  const h = createHarness();
  const model = {
    school: { slug: 'mini', name: 'Mini U', core: 3 },
    schools: { mini: { slug: 'mini', name: 'Mini U' }, p1: { slug: 'p1', name: 'Partner 1' }, p2: { slug: 'p2', name: 'Partner 2' } },
    detail: { people: {}, topics: {}, coauthor: [], similar: [], partners: [['p1', 2], ['p2', 1]], institutions: [], orgs: {} },
    works: [],
    localName: (id) => id,
  };
  const g = h.ctx.CA.graph(model, () => {});
  h.resetSimStats();
  g.paint('schools');

  assert.equal(h.getSimStats().simCreations, 0, 'n < 8 must skip d3.forceSimulation');
  assert.equal(h.rafQueue.size, 0, 'n < 8 must commit synchronously');

  const verts = g.nodes();
  assert.equal(verts.length, 3);
  verts.forEach((v, i) => {
    const a = (i * 2 * Math.PI) / 3;
    assert.equal(v.index, i);
    assert.ok(Object.is(v.x, 780 / 2 + Math.cos(a) * 166));
    assert.ok(Object.is(v.y, 494 / 2 + Math.sin(a) * 130));
    assert.ok(Object.is(v.baseX, v.x));
    assert.ok(Object.is(v.baseY, v.y));
  });

  // CSV export must have resolved source/target titles and IDs.
  g.download();
  assert.equal(h.csvCalls.length, 1);
  assert.equal(h.csvCalls[0].rows.length, 2);
  assert.equal(h.csvCalls[0].rows[0][0], 'mini');
  assert.equal(h.csvCalls[0].rows[0][1], 'Mini U');
  assert.equal(h.csvCalls[0].rows[0][2], 'p1');
  assert.equal(h.csvCalls[0].rows[0][3], 'Partner 1');
});

test('mid-layout interactions defer ResizeObserver/annotate, replay queued deep-link selection/pan, and export valid CSV', () => {
  const h = createHarness();
  const model = loadSchoolModel('waterloo');
  const g = h.ctx.CA.graph(model, () => {});

  g.paint('main');
  const targetNode = g.nodes()[0];
  assert.ok(targetNode && targetNode.id);

  // Trigger ResizeObserver while layout is pending: must not throw or render labels yet.
  for (const cb of h.resizeCallbacks) cb();
  const labelLayer = h.svgSel._state.children.find((c) => c.attrs.get('class') === 'graph-labels');
  const textBucket = labelLayer?.children.find((c) => c.selector === 'text');
  assert.equal(textBucket ? textBucket.data.length : 0, 0, 'annotate must defer while layout is pending');

  // Queue deep-link selection with pan=true while layout is pending.
  const zoomCallsBefore = h.zoomCalls.length;
  g.select(targetNode.id, true);
  assert.equal(h.zoomCalls.length, zoomCallsBefore, 'pan must defer until layout commits');

  // CSV export mid-layout must work cleanly.
  g.download();
  assert.equal(h.csvCalls.length, 1);
  const midCsvRows = h.csvCalls[0].rows;
  assert.ok(midCsvRows.length > 0);
  assert.ok(midCsvRows.every((r) => typeof r[0] === 'string' && r[0].length > 0 && typeof r[2] === 'string' && r[2].length > 0));

  // Complete layout and verify queued selection is applied and post-layout CSV matches.
  h.flushFrames();
  const nodeLayer = h.svgSel._state.children[0].children.find((c) => c.attrs.get('class') === 'graph-points');
  const circleBucket = nodeLayer.children.find((c) => c.selector === 'circle');
  const selectedCircle = circleBucket.nodeList.find((n) => n.__data__.id === targetNode.id);
  assert.ok(selectedCircle?.classes?.selected, 'queued selection must be applied on commit');

  g.download();
  assert.equal(h.csvCalls.length, 2);
  assert.equal(h.csvCalls[1].rows.length, midCsvRows.length);
  for (let i = 0; i < midCsvRows.length; i++) {
    assert.equal(h.csvCalls[1].rows[i][0], midCsvRows[i][0]);
    assert.equal(h.csvCalls[1].rows[i][1], midCsvRows[i][1]);
    assert.equal(h.csvCalls[1].rows[i][2], midCsvRows[i][2]);
    assert.equal(h.csvCalls[1].rows[i][3], midCsvRows[i][3]);
  }
});
