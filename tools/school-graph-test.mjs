import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url));
const atlasApp = join(root, 'public', 'research-atlas', 'app');
const schoolGraphPath = join(atlasApp, 'assets', 'school-graph.js');
const canonicalSchoolGraphPath = join(root, 'tools', 'atlas-school-graph.js');
const graphologyPath = join(atlasApp, 'schools', 'ustc', 'vendor', 'graphology.umd.min.js');

function loadVendoredGraphology() {
  const code = readFileSync(graphologyPath, 'utf8');
  const ctx = { window: {}, self: {} };
  ctx.globalThis = ctx;
  vm.runInNewContext(code, ctx);
  return ctx.graphology || ctx.window.graphology;
}

function loadCreateSchoolGraph() {
  const code = readFileSync(schoolGraphPath, 'utf8');
  const ctx = { window: {} };
  ctx.globalThis = ctx;
  vm.runInNewContext(code, ctx);
  return ctx.createSchoolGraph;
}

const graphology = loadVendoredGraphology();
const createSchoolGraph = loadCreateSchoolGraph();

function loadGraph(relDataPath) {
  const data = JSON.parse(readFileSync(join(atlasApp, relDataPath), 'utf8'));
  const g = new graphology.Graph({ multi: false, type: 'undirected' });
  g.import({
    nodes: data.nodes,
    edges: data.edges.map((e) => ({ source: e.source, target: e.target, attributes: e.attributes })),
  });
  return g;
}

function createOriginalReducers(graph, state, visible, nodeColor) {
  return {
    nodeReducer: (n, a) => {
      const r = { ...a, color: nodeColor(a) };
      if (!visible(n, a)) { r.hidden = true; return r; }
      const focus = state.hover || state.sel;
      if (focus && n !== focus && !graph.areNeighbors(n, focus)) { r.color = '#cbd5e166'; r.label = ''; r.zIndex = 0; }
      else if (focus) { r.zIndex = 2; r.forceLabel = a.kind !== 'paper' || n === focus; }
      if (n === state.sel) { r.highlighted = true; }
      return r;
    },
    edgeReducer: (e, a) => {
      const r = { ...a };
      const [s, t] = graph.extremities(e);
      if (!state.ekind.has(a.kind) || !visible(s, graph.getNodeAttributes(s)) || !visible(t, graph.getNodeAttributes(t))) { r.hidden = true; return r; }
      const focus = state.hover || state.sel;
      if (focus && s !== focus && t !== focus) r.hidden = true;
      else if (focus) r.size = (a.size || 0.5) * 1.6;
      return r;
    },
  };
}

function assertReducersEquivalent(graph, orig, opt, label) {
  const nodes = graph.nodes();
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const base = graph.getNodeAttributes(n);
    const expected = orig.nodeReducer(n, Object.assign({}, base));
    const actual = opt.nodeReducer(n, Object.assign({}, base));
    assert.deepEqual(actual, expected, `${label}: nodeReducer mismatch on node ${n}`);
  }
  const edges = graph.edges();
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const base = graph.getEdgeAttributes(e);
    const expected = orig.edgeReducer(e, Object.assign({}, base));
    const actual = opt.edgeReducer(e, Object.assign({}, base));
    assert.deepEqual(actual, expected, `${label}: edgeReducer mismatch on edge ${e}`);
  }
}

const PAL = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#008080', '#9a6324', '#800000', '#aaffc3', '#808000', '#000075', '#fabebe', '#e6beff'];
const CAMPUS = { 'St. George': ['圣乔治', '#7c3aed'], UTM: ['密西沙加 UTM', '#0891b2'], UTSC: ['士嘉堡 UTSC', '#d97706'] };

test('assets/school-graph.js matches canonical tools/atlas-school-graph.js', () => {
  assert.equal(readFileSync(schoolGraphPath, 'utf8'), readFileSync(canonicalSchoolGraphPath, 'utf8'));
});

test('optimized reducers match original output on USTC across hover, selection, and filter toggles', () => {
  const graph = loadGraph('schools/ustc/data/main.json');
  const state = {
    hover: null,
    sel: null,
    colorBy: 'dept',
    dept: new Set(['Mathematics', 'Physics', 'Chemistry']),
    kind: new Set(['prof', 'topic', 'subfield', 'field', 'paper', 'company', 'startup']),
    ekind: new Set(['coauthor', 'collab', 'similar', 'topic', 'authored', 'paper_topic', 'hierarchy', 'cooccur', 'industry', 'founded']),
  };
  const nodeColor = (a) => {
    if (a.kind !== 'prof') return a.color;
    if (state.colorBy === 'community') return a.community >= 0 ? PAL[a.community % PAL.length] : '#999';
    return a.color;
  };
  const visible = (n, a) => {
    if (!state.kind.has(a.kind)) return false;
    if (a.kind === 'prof' && !state.dept.has(a.dept)) return false;
    return true;
  };

  const orig = createOriginalReducers(graph, state, visible, nodeColor);
  const ctrl = createSchoolGraph({ state, visible, nodeColor });
  ctrl.setGraph(graph);

  const profNode = graph.nodes().find((n) => graph.getNodeAttribute(n, 'kind') === 'prof');
  const topicNode = graph.nodes().find((n) => graph.getNodeAttribute(n, 'kind') === 'topic');
  const paperNode = graph.nodes().find((n) => graph.getNodeAttribute(n, 'kind') === 'paper');
  const otherProf = graph.nodes().find((n) => n !== profNode && graph.getNodeAttribute(n, 'kind') === 'prof' && !graph.areNeighbors(n, profNode));
  assert.ok(profNode && topicNode && paperNode && otherProf);

  // 1. Initial no-focus
  assertReducersEquivalent(graph, orig, ctrl, 'ustc initial');

  // 2. Hover professor, topic, paper
  ctrl.setHover(profNode);
  assertReducersEquivalent(graph, orig, ctrl, 'ustc hover prof');
  ctrl.setHover(topicNode);
  assertReducersEquivalent(graph, orig, ctrl, 'ustc hover topic');
  ctrl.setHover(paperNode);
  assertReducersEquivalent(graph, orig, ctrl, 'ustc hover paper');

  // 3. Selection + simultaneous hover on non-neighbor
  ctrl.setHover(null);
  ctrl.setSelection(otherProf);
  assertReducersEquivalent(graph, orig, ctrl, 'ustc select prof');
  ctrl.setHover(profNode);
  assertReducersEquivalent(graph, orig, ctrl, 'ustc select+hover non-neighbor');

  // 4. Filter toggles (dept, kind, ekind) + community colorBy
  state.dept.delete('Physics');
  state.kind.delete('paper');
  state.ekind.delete('topic');
  state.colorBy = 'community';
  ctrl.updateFilters();
  assertReducersEquivalent(graph, orig, ctrl, 'ustc filtered + community');
});

test('optimized reducers match original output on UofT including campus filter and campus colorBy', () => {
  const graph = loadGraph('uoft/data/main.json');
  const state = {
    hover: null,
    sel: null,
    colorBy: 'dept',
    dept: new Set(['Mathematics', 'Physics', 'Chemistry']),
    campus: new Set(['St. George', 'UTM', 'UTSC']),
    kind: new Set(['prof', 'topic', 'subfield', 'field', 'paper', 'company']),
    ekind: new Set(['coauthor', 'collab', 'similar', 'topic', 'authored', 'paper_topic', 'hierarchy', 'cooccur', 'industry']),
  };
  const nodeColor = (a) => {
    if (a.kind !== 'prof') return a.color;
    if (state.colorBy === 'campus') return (CAMPUS[a.campus] || ['', '#999'])[1];
    if (state.colorBy === 'community') return a.community >= 0 ? PAL[a.community % PAL.length] : '#999';
    return a.color;
  };
  const visible = (n, a) => {
    if (!state.kind.has(a.kind)) return false;
    if (a.kind === 'prof' && (!state.dept.has(a.dept) || !state.campus.has(a.campus))) return false;
    return true;
  };

  const orig = createOriginalReducers(graph, state, visible, nodeColor);
  const ctrl = createSchoolGraph({ state, visible, nodeColor });
  ctrl.setGraph(graph);

  const profNode = graph.nodes().find((n) => graph.getNodeAttribute(n, 'kind') === 'prof');
  assert.ok(profNode);

  state.colorBy = 'campus';
  state.campus.delete('UTM');
  ctrl.updateFilters();
  ctrl.setHover(profNode);
  assertReducersEquivalent(graph, orig, ctrl, 'uoft campus filter + hover');

  state.campus.delete('UTSC');
  state.ekind.delete('coauthor');
  ctrl.updateFilters();
  ctrl.setHover(null);
  ctrl.setSelection(profNode);
  assertReducersEquivalent(graph, orig, ctrl, 'uoft St. George only + selection');
});

test('hover reducer pass performs zero uncached graphology or visible() lookups', () => {
  const graph = loadGraph('schools/ustc/data/main.json');
  const state = {
    hover: null,
    sel: null,
    colorBy: 'dept',
    dept: new Set(['Mathematics', 'Physics', 'Chemistry']),
    kind: new Set(['prof', 'topic', 'subfield', 'field', 'paper', 'company', 'startup']),
    ekind: new Set(['coauthor', 'collab', 'similar', 'topic', 'authored', 'paper_topic', 'hierarchy', 'cooccur', 'industry', 'founded']),
  };
  let visibleCalls = 0;
  const visible = (n, a) => {
    visibleCalls++;
    if (!state.kind.has(a.kind)) return false;
    if (a.kind === 'prof' && !state.dept.has(a.dept)) return false;
    return true;
  };
  const nodeColor = (a) => a.color;

  const ctrl = createSchoolGraph({ state, visible, nodeColor });
  ctrl.setGraph(graph);

  const focusNode = graph.nodes().find((n) => graph.getNodeAttribute(n, 'kind') === 'prof');
  ctrl.setHover(focusNode);

  // Prepare cloned attributes before spying so we only count calls inside reducers.
  const nodeEntries = graph.nodes().map((n) => [n, Object.assign({}, graph.getNodeAttributes(n))]);
  const edgeEntries = graph.edges().map((e) => [e, Object.assign({}, graph.getEdgeAttributes(e))]);

  visibleCalls = 0;
  let areNeighborsCalls = 0;
  let extremitiesCalls = 0;
  let getNodeAttrsCalls = 0;

  const origAreNeighbors = graph.areNeighbors.bind(graph);
  const origExtremities = graph.extremities.bind(graph);
  const origGetNodeAttributes = graph.getNodeAttributes.bind(graph);
  graph.areNeighbors = (...args) => { areNeighborsCalls++; return origAreNeighbors(...args); };
  graph.extremities = (...args) => { extremitiesCalls++; return origExtremities(...args); };
  graph.getNodeAttributes = (...args) => { getNodeAttrsCalls++; return origGetNodeAttributes(...args); };

  for (let i = 0; i < nodeEntries.length; i++) {
    ctrl.nodeReducer(nodeEntries[i][0], nodeEntries[i][1]);
  }
  for (let i = 0; i < edgeEntries.length; i++) {
    ctrl.edgeReducer(edgeEntries[i][0], edgeEntries[i][1]);
  }

  assert.equal(visibleCalls, 0, 'visible() must not be called during hover reducer pass');
  assert.equal(areNeighborsCalls, 0, 'graph.areNeighbors() must not be called during hover reducer pass');
  assert.equal(extremitiesCalls, 0, 'graph.extremities() must not be called during hover reducer pass');
  assert.equal(getNodeAttrsCalls, 0, 'graph.getNodeAttributes() must not be called during hover reducer pass');
});

test('5-node pointer sweep coalesces into at most one frame via scheduleRefresh() and detach clears caches', () => {
  const g1 = new graphology.Graph({ multi: false, type: 'undirected' });
  for (let i = 0; i < 6; i++) g1.addNode(`n${i}`, { kind: 'prof', dept: 'Physics', color: '#ef4444' });
  for (let i = 0; i < 5; i++) g1.addEdge(`n${i}`, `n${i + 1}`, { kind: 'coauthor', size: 1 });

  const state = {
    hover: null,
    sel: null,
    colorBy: 'dept',
    dept: new Set(['Physics']),
    kind: new Set(['prof']),
    ekind: new Set(['coauthor']),
  };
  const ctrl = createSchoolGraph({
    state,
    visible: (n, a) => state.kind.has(a.kind) && state.dept.has(a.dept),
    nodeColor: (a) => a.color,
  });

  // Simulate Sigma.prototype.scheduleRefresh() coalescing within one animation frame.
  let syncRefreshes = 0;
  let scheduledFrames = 0;
  let executedFrames = 0;
  let pendingFrame = null;
  const mockRenderer = {
    refresh() { syncRefreshes++; },
    scheduleRefresh() {
      if (!pendingFrame) {
        scheduledFrames++;
        pendingFrame = () => { executedFrames++; pendingFrame = null; };
      }
    },
  };

  ctrl.setGraph(g1);
  ctrl.setRenderer(mockRenderer);

  // Sweep across 5 nodes: 5 enterNode + 5 leaveNode = 10 hover events in one frame.
  for (let i = 0; i < 5; i++) {
    ctrl.setHover(`n${i}`);
    ctrl.setHover(null);
  }
  assert.equal(syncRefreshes, 0, 'hover sweep must not call synchronous refresh()');
  assert.equal(scheduledFrames, 1, '10 hover events in one frame must schedule at most 1 animation frame');
  if (pendingFrame) pendingFrame();
  assert.equal(executedFrames, 1);

  // Switch network: detach() + setGraph(g2) must not leak g1 node IDs.
  ctrl.setHover('n0');
  assert.ok(ctrl.focusNeighbors.has('n1'));
  ctrl.detach();
  assert.equal(ctrl.nodeVisible.size, 0);
  assert.equal(ctrl.edgeVisible.size, 0);
  assert.equal(ctrl.focusNeighbors.size, 0);
  assert.equal(ctrl.focusEdges.size, 0);

  const g2 = new graphology.Graph({ multi: false, type: 'undirected' });
  g2.addNode('m0', { kind: 'prof', dept: 'Physics', color: '#ef4444' });
  state.hover = null;
  state.sel = null;
  ctrl.setGraph(g2);
  assert.equal(ctrl.nodeVisible.has('n0'), false);
  assert.equal(ctrl.nodeVisible.has('m0'), true);
});

test('all 33 Sigma.js school pages load assets/school-graph.js and Canvas2D regional maps are untouched', () => {
  const schoolPages = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.html')) {
        const html = readFileSync(full, 'utf8');
        if (html.includes('id="colorBy"')) {
          schoolPages.push({ full, rel: relative(atlasApp, full).split(sep).join('/'), html });
        }
      }
    }
  }
  walk(atlasApp);
  assert.equal(schoolPages.length, 33, `expected 33 school pages, found ${schoolPages.length}`);

  for (const { rel, html } of schoolPages) {
    assert.equal(html.split('aside:not(.right) h2,').length - 1, 1, rel + ' has one sidebar heading selector');
    const expectedScript = rel.startsWith('schools/')
      ? '<script src="../../assets/school-graph.js" defer></script>'
      : '<script src="../assets/school-graph.js" defer></script>';
    assert.ok(html.includes(expectedScript), `${rel} missing ${expectedScript}`);
    assert.ok(html.includes('nodeReducer: graphCtrl.nodeReducer'), `${rel} missing delegated nodeReducer`);
    assert.ok(html.includes('edgeReducer: graphCtrl.edgeReducer'), `${rel} missing delegated edgeReducer`);
    assert.ok(html.includes('graphCtrl.setHover('), `${rel} missing graphCtrl.setHover`);
    assert.ok(!html.includes('graph.areNeighbors('), `${rel} still contains graph.areNeighbors`);
    assert.ok(!html.includes('graph.extremities('), `${rel} still contains graph.extremities`);
  }

  for (const mapRel of ['na-quantum-chem-map/index.html', 'cn-quantum-chem-map/index.html']) {
    const mapHtml = readFileSync(join(atlasApp, mapRel), 'utf8');
    assert.ok(!mapHtml.includes('school-graph.js'), `${mapRel} must not load school-graph.js`);
  }
});

test('createSchoolGraph manages persistent status/alert live regions and bilingual search announcements', () => {
  const appended = [];
  const createEl = (tag) => {
    const attrs = new Map();
    return {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      style: { cssText: '' },
      isConnected: false,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
    };
  };
  const mockDoc = {
    documentElement: { lang: 'zh-CN' },
    body: {
      appendChild(el) {
        el.isConnected = true;
        appended.push(el);
        return el;
      },
    },
    createElement: createEl,
    querySelector(sel) {
      const cls = sel.startsWith('.') ? sel.slice(1) : sel;
      return appended.find((el) => el.className === cls) || null;
    },
  };

  const state = { hover: null, sel: null, colorBy: 'dept', dept: new Set(), kind: new Set(), ekind: new Set() };
  const ctrl = createSchoolGraph({ state, visible: () => true, nodeColor: () => '#000', document: mockDoc });

  const statusEl = mockDoc.querySelector('.ra-live-status');
  const alertEl = mockDoc.querySelector('.ra-live-alert');
  assert.ok(statusEl && alertEl, 'persistent status and alert live regions must be mounted');
  assert.equal(statusEl.getAttribute('role'), 'status');
  assert.equal(statusEl.getAttribute('aria-live'), 'polite');
  assert.equal(alertEl.getAttribute('role'), 'alert');
  assert.equal(alertEl.getAttribute('aria-live'), 'assertive');

  ctrl.announceSearch('q', 0);
  assert.equal(statusEl.textContent, '', 'short query (<2 chars) clears live status');

  ctrl.announceSearch('qu', 5);
  assert.equal(statusEl.textContent, '找到 5 条匹配结果');
  ctrl.announceSearch('qu', 5);
  assert.equal(statusEl.textContent, '找到 5 条匹配结果\u200b', 'repeated identical announcement mutates text node');
  ctrl.announceSearch('zzz', 0);
  assert.equal(statusEl.textContent, '未找到匹配结果');

  mockDoc.documentElement.lang = 'en';
  ctrl.announceSearch('qu', 1);
  assert.equal(statusEl.textContent, '1 matching result');
  ctrl.announceSearch('qu', 3);
  assert.equal(statusEl.textContent, '3 matching results');
  ctrl.announceSearch('zzz', 0);
  assert.equal(statusEl.textContent, 'No matching results');

  ctrl.announceAlert('教授详情加载失败，请重试。');
  assert.equal(alertEl.textContent, '教授详情加载失败，请重试。');
});

test('all 36 Research Atlas pages expose native keyboard controls, ARIA states, and live regions', () => {
  const schoolPages = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.html')) {
        const html = readFileSync(full, 'utf8');
        if (html.includes('id="colorBy"')) {
          schoolPages.push({ rel: relative(atlasApp, full).split(sep).join('/'), html });
        }
      }
    }
  }
  walk(atlasApp);
  assert.equal(schoolPages.length, 33);

  for (const { rel, html } of schoolPages) {
    assert.ok(!html.includes('querySelectorAll("li").forEach(li => li.onclick'), `${rel}: #sugg must not bind click-only li handlers`);
    assert.ok(html.includes('<li><button type="button" data-n='), `${rel}: #sugg must render native buttons`);
    assert.ok(!html.includes('<span class="link" data-p='), `${rel}: professor links must not use span.link`);
    assert.ok(html.includes('<button type="button" class="link" data-p='), `${rel}: professor links must use native button`);
    assert.ok(!html.includes('<span class="tag link" data-t='), `${rel}: topic tags must not use span.tag.link`);
    assert.ok(html.includes('<button type="button" class="tag link" data-t='), `${rel}: topic tags must use native button`);
    assert.ok(html.includes('b.setAttribute("aria-pressed", on ? "true" : "false")'), `${rel}: #nets must sync aria-pressed`);
    assert.match(html, /<button type="button" id="themeBtn"[^>]*aria-label="[^"]+"/, `${rel}: #themeBtn must have aria-label`);
    assert.ok(html.includes('id="stats" role="status" aria-live="polite"'), `${rel}: #stats must be a polite live region`);
    assert.ok(html.includes('id="loading" role="status" aria-live="polite"'), `${rel}: #loading must be a polite live region`);
    assert.ok(html.includes('graphCtrl.announceSearch('), `${rel}: #q must announce search match counts`);
    assert.ok(html.includes('graphCtrl.announceStatus(') && html.includes('graphCtrl.announceAlert('), `${rel}: showProf must announce loading and error states`);
  }

  for (const rel of ['top20/index.html', 'cn-top20/index.html']) {
    const html = readFileSync(join(atlasApp, rel), 'utf8');
    assert.ok(html.includes('<div class="nm"><a href="#${p.id}">${esc(p.n)}</a></div>'), `${rel}: ranking rows must wrap scholar name in native anchor`);
    assert.ok(html.includes('e.target.closest("a,button")'), `${rel}: row click handler must delegate cleanly around nested links`);
    assert.ok(!html.includes('d3.select(el).append("svg")') && html.includes('const s = RA.svg(el, W, H);'), `${rel}: ego() must render via RA.svg`);
  }

  const companies = readFileSync(join(atlasApp, 'na-companies/index.html'), 'utf8');
  assert.ok(!companies.includes('<span class="pill" data-cat='), 'na-companies: map legend pills must not use click-only spans');
  assert.ok(companies.includes('<button type="button" class="pill" data-cat='), 'na-companies: map legend pills must use native buttons');
  assert.ok(companies.includes("q.setAttribute('aria-pressed'"), 'na-companies: map legend buttons must sync aria-pressed');
});

test('createRenderer hides all 7 Sigma canvas layers and labels #graph as a region in WebGL and fallback modes', () => {
  const makeEl = (tag, init = {}) => {
    const attrs = new Map(Object.entries(init.attrs || {}));
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      id: init.id || '',
      className: init.className || '',
      textContent: init.textContent || '',
      hidden: false,
      style: { cssText: '' },
      isConnected: false,
      children,
      ownerDocument: null,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      appendChild(child) {
        child.isConnected = true;
        child.ownerDocument = el.ownerDocument;
        children.push(child);
        return child;
      },
      append(...nodes) {
        for (const n of nodes) el.appendChild(n);
      },
      replaceChildren(frag) {
        children.length = 0;
        if (frag && frag.children) children.push(...frag.children);
      },
      remove() {
        const idx = el._parent ? el._parent.children.indexOf(el) : -1;
        if (idx >= 0) el._parent.children.splice(idx, 1);
      },
      querySelector(sel) {
        if (sel.startsWith('#')) return children.find((c) => c.id === sel.slice(1)) || null;
        if (sel.startsWith('.')) return children.find((c) => c.className === sel.slice(1)) || null;
        return children.find((c) => c.tagName === sel.toUpperCase()) || null;
      },
      querySelectorAll(sel) {
        return children.filter((c) => c.tagName === sel.toUpperCase());
      },
    };
    return el;
  };

  const makeMockDoc = ({ lang = 'zh-CN', h1Text = '', title = '' } = {}) => {
    const bodyChildren = [];
    const h1 = h1Text ? makeEl('h1', { textContent: h1Text }) : null;
    const doc = {
      documentElement: { lang },
      title,
      body: {
        appendChild(el) {
          el.isConnected = true;
          el.ownerDocument = doc;
          bodyChildren.push(el);
          return el;
        },
      },
      createElement(tag) {
        const el = makeEl(tag);
        el.ownerDocument = doc;
        return el;
      },
      createDocumentFragment() {
        return {
          children: [],
          appendChild(child) { this.children.push(child); return child; },
        };
      },
      querySelector(sel) {
        if (sel === 'h1') return h1;
        if (sel.startsWith('.')) return bodyChildren.find((el) => el.className === sel.slice(1)) || null;
        return null;
      },
    };
    return doc;
  };

  // 1. WebGL Sigma path: 7 injected canvases are hidden and #graph is a named region.
  const doc1 = makeMockDoc({ h1Text: '麦吉尔大学（McGill）· 数学 / 物理 / 化学 研究网络' });
  const container1 = doc1.createElement('div');
  container1.id = 'graph';
  const loadingEl = doc1.createElement('div');
  loadingEl.id = 'loading';
  loadingEl.setAttribute('role', 'status');
  container1.appendChild(loadingEl);

  const code = readFileSync(schoolGraphPath, 'utf8');
  const ctx1 = {
    window: {},
    Sigma: function MockSigma(_graph, cont) {
      for (let i = 0; i < 7; i++) {
        const cv = cont.ownerDocument.createElement('canvas');
        cv._parent = cont;
        cont.appendChild(cv);
      }
      this.refresh = () => {};
    },
  };
  ctx1.globalThis = ctx1;
  vm.runInNewContext(code, ctx1);

  const state = { hover: null, sel: null, colorBy: 'dept', dept: new Set(['Chemistry']), kind: new Set(['prof']), ekind: new Set() };
  const ctrl1 = ctx1.createSchoolGraph({ state, visible: () => true, nodeColor: () => '#000', document: doc1 });
  const g = new graphology.Graph({ multi: false, type: 'undirected' });
  g.addNode('p1', { kind: 'prof', dept: 'Chemistry', label: 'Prof A', color: '#10b981' });
  ctrl1.setGraph(g);

  const renderer = ctrl1.createRenderer(container1, {}, () => {});
  assert.ok(renderer, 'returns Sigma renderer when WebGL succeeds');
  assert.equal(container1.getAttribute('role'), 'region');
  assert.equal(container1.getAttribute('aria-label'), '麦吉尔大学（McGill）· 数学 / 物理 / 化学 研究网络 交互式图谱');
  const canvases = container1.querySelectorAll('canvas');
  assert.equal(canvases.length, 7);
  for (const cv of canvases) {
    assert.equal(cv.getAttribute('aria-hidden'), 'true', 'every Sigma canvas layer must have aria-hidden="true"');
  }
  assert.equal(loadingEl.getAttribute('aria-hidden'), null, '#loading live region must remain exposed');

  // 2. WebGL fallback path: #graph keeps role="region" + title-derived label, canvases removed, list controls exposed.
  const doc2 = makeMockDoc({ lang: 'en', title: 'McGill Chemistry Network' });
  const container2 = doc2.createElement('div');
  container2.id = 'graph';
  const ctx2 = {
    window: {},
    Sigma: function FailingSigma(_graph, cont) {
      const partial = cont.ownerDocument.createElement('canvas');
      partial._parent = cont;
      cont.appendChild(partial);
      throw new Error('Failed to initialize WebGL context');
    },
  };
  ctx2.globalThis = ctx2;
  vm.runInNewContext(code, ctx2);

  const ctrl2 = ctx2.createSchoolGraph({ state, visible: () => true, nodeColor: () => '#000', document: doc2 });
  ctrl2.setGraph(g);
  const fallbackRenderer = ctrl2.createRenderer(container2, {}, () => {});
  assert.equal(fallbackRenderer, null);
  assert.equal(container2.getAttribute('role'), 'region');
  assert.equal(container2.getAttribute('aria-label'), 'McGill Chemistry Network interactive graph');
  assert.equal(container2.querySelectorAll('canvas').length, 0);
  const panel = container2.querySelector('.ra-node-list');
  assert.ok(panel, 'fallback node list section is mounted');
  assert.equal(panel.getAttribute('aria-hidden'), null);
});

test('assets/charts.js RA.svg sets role="img", aria-labelledby, aria-describedby, and fallback aria-label', () => {
  const chartsPath = join(atlasApp, 'assets', 'charts.js');
  const chartsCode = readFileSync(chartsPath, 'utf8');

  const elementsById = new Map();
  const makeNode = (tag, { id = '', className = '', textContent = '', attrs = {} } = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    const children = [];
    const node = {
      tagName: tag.toUpperCase(),
      className,
      textContent,
      children,
      parentNode: null,
      style: {},
      get id() { return attrMap.get('id') || ''; },
      set id(v) {
        const val = String(v);
        attrMap.set('id', val);
        if (val) elementsById.set(val, node);
      },
      setAttribute(k, v) {
        attrMap.set(k, String(v));
        if (k === 'id') elementsById.set(String(v), node);
      },
      getAttribute(k) { return attrMap.has(k) ? attrMap.get(k) : null; },
      appendChild(child) {
        child.parentNode = node;
        children.push(child);
        return child;
      },
      closest(sel) {
        let cur = node;
        while (cur) {
          if (cur.tagName === sel.toUpperCase()) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(sel) {
        const parts = sel.split(',').map((s) => s.trim());
        const matches = (el) => parts.some((p) => (p.startsWith('.') ? el.className === p.slice(1) : el.tagName === p.toUpperCase()));
        const walkNodes = (list) => {
          for (const c of list) {
            if (matches(c)) return c;
            const nested = walkNodes(c.children);
            if (nested) return nested;
          }
          return null;
        };
        return walkNodes(children);
      },
    };
    if (id) node.id = id;
    return node;
  };

  const makeSel = (node) => ({
    node: () => node,
    append(tag) {
      const child = makeNode(tag);
      node.appendChild(child);
      return makeSel(child);
    },
    attr(k, v) {
      if (v === undefined) return node.getAttribute(k);
      node.setAttribute(k, v);
      return this;
    },
    style(k, v) {
      node.style[k] = v;
      return this;
    },
  });

  const ctx = {
    window: {},
    document: {
      documentElement: { lang: 'zh-CN' },
      getElementById: (id) => elementsById.get(id) || null,
    },
    d3: {
      format: () => (v) => String(v),
      select: (el) => makeSel(el),
    },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    addEventListener: () => {},
    MutationObserver: class { observe() {} },
    matchMedia: () => ({ addEventListener() {} }),
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.runInNewContext(chartsCode, ctx);

  const RA = ctx.window.RA;
  assert.equal(typeof RA.svg, 'function', 'charts.js must expose RA.svg');

  // 1. Inside <figure> with <h3>, .sub, and <figcaption>
  const fig = makeNode('figure');
  const h3 = makeNode('h3', { textContent: '年度论文数' });
  const sub = makeNode('div', { className: 'sub', textContent: '量子化学语料，2000–2024' });
  const plot = makeNode('div', { id: 'c1', className: 'plot' });
  const cap = makeNode('figcaption', { textContent: '中国的论文数在 2016 年超过美国。' });
  fig.appendChild(h3);
  fig.appendChild(sub);
  fig.appendChild(plot);
  fig.appendChild(cap);

  const svg1 = RA.svg(plot, 600, 300).node();
  assert.equal(svg1.getAttribute('role'), 'img');
  assert.equal(svg1.getAttribute('aria-labelledby'), 'c1-title');
  assert.equal(h3.id, 'c1-title');
  assert.equal(svg1.getAttribute('aria-describedby'), 'c1-sub c1-cap');
  assert.equal(sub.id, 'c1-sub');
  assert.equal(cap.id, 'c1-cap');

  // Re-render reuses the same stable IDs on heading/sub/caption.
  const svg1b = RA.svg(plot, 600, 300).node();
  assert.equal(svg1b.getAttribute('aria-labelledby'), 'c1-title');
  assert.equal(svg1b.getAttribute('aria-describedby'), 'c1-sub c1-cap');

  // 2. Explicit option label and standalone fallback outside <figure>
  const standalone = makeNode('div');
  const svg2 = RA.svg(standalone, 400, 200, { ariaLabel: 'Custom chart title' }).node();
  assert.equal(svg2.getAttribute('role'), 'img');
  assert.equal(svg2.getAttribute('aria-label'), 'Custom chart title');

  const svg3 = RA.svg(standalone, 400, 200).node();
  assert.equal(svg3.getAttribute('role'), 'img');
  assert.equal(svg3.getAttribute('aria-label'), '统计图表');
});
