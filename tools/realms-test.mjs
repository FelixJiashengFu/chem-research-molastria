// Tests for 物理疆界图 (Realms of Physics): the content's integrity. Every link joins two existing nodes, every theory
// says where it works and where it breaks, every solved problem has a theory that explains it, and both languages are filled.
// Also the double-pendulum demo (pr-models.js): energy conservation at the page's RK4 step, the small-angle normal modes,
// the m2 → 0 limit and the exponential separation of two nearby starts.
//   node --test tools/realms-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const box = { window: {} };
vm.runInNewContext(readFileSync(new URL('../public/physics-realms/pr-data.js', import.meta.url), 'utf8'), box);
const D = box.window.MOLASTRIA_REALMS;
const nodes = [...D.theories, ...D.problems];
const ids = new Map(nodes.map((n) => [n.id, n]));
const both = (t, where) => { assert.ok(t && t.zh?.trim() && t.en?.trim(), `${where}: both languages`); assert.ok(!/[一-鿿]/.test(t.en), `${where}: no Chinese in the English text`); };

test('ids are unique and every node belongs to a known branch with a known status', () => {
  assert.equal(ids.size, nodes.length, 'unique ids');
  const branches = new Set(D.branches.map((b) => b.id));
  for (const t of D.theories) { assert.ok(branches.has(t.b), `${t.id}: branch`); assert.ok(D.status[t.st], `${t.id}: status`); }
  for (const p of D.problems) { assert.ok(branches.has(p.b), `${p.id}: branch`); assert.ok(D.pstatus[p.st], `${p.id}: status`); assert.ok(p.id.startsWith('p-'), `${p.id}: problem ids start with p-`); }
});

test('every theory states its domain and its frontier in both languages', () => {
  for (const t of D.theories) for (const k of ['name', 'gist', 'works', 'breaks']) both(t[k], `${t.id}.${k}`);
  for (const p of D.problems) for (const k of ['name', 'desc']) both(p[k], `${p.id}.${k}`);
  for (const b of D.branches) both(b.name, `branch ${b.id}`);
  for (const c of D.cube) { both(c.name, 'cube'); both(c.note, 'cube'); }
});

test('links join existing nodes, theory–theory links only between theories, and no duplicates', () => {
  const kinds = new Set(['explains', 'partial', 'fails', 'candidate', 'limit', 'builds', 'replaces']), seen = new Set();
  for (const l of D.links) {
    assert.ok(ids.has(l.a) && ids.has(l.b), `${l.a} → ${l.b}: both ends exist`);
    assert.ok(kinds.has(l.type), `${l.a} → ${l.b}: type ${l.type}`);
    const key = `${l.a}|${l.b}`; assert.ok(!seen.has(key), `${key}: duplicate`); seen.add(key);
    const tt = ['limit', 'builds', 'replaces'].includes(l.type);
    assert.equal(l.a.startsWith('p-'), false, `${key}: links start at a theory`);
    assert.equal(l.b.startsWith('p-'), !tt, `${key}: ${l.type} ends at a ${tt ? 'theory' : 'problem'}`);
    if (l.note) both(l.note, `${key} note`);
    if (l.type === 'limit') assert.ok(l.note, `${key}: a limit names its condition`);
  }
});

test('every node is connected; solved problems are explained, open ones are not', () => {
  const deg = new Map();
  for (const l of D.links) { deg.set(l.a, (deg.get(l.a) || 0) + 1); deg.set(l.b, (deg.get(l.b) || 0) + 1); }
  for (const n of nodes) assert.ok(deg.get(n.id), `${n.id}: connected`);
  for (const p of D.problems) {
    const explained = D.links.some((l) => l.b === p.id && l.type === 'explains');
    if (p.st === 'solved') assert.ok(explained, `${p.id}: a solved problem has an explaining theory`);
    if (p.st === 'open') assert.ok(D.links.some((l) => l.b === p.id && ['fails', 'partial', 'candidate'].includes(l.type)), `${p.id}: an open problem shows where theories stop`);
  }
  // Candidate theories never "explain" anything outright: they are not confirmed.
  for (const l of D.links) if (l.type === 'explains') assert.ok(!['candidate'].includes(ids.get(l.a).st), `${l.a} → ${l.b}: a candidate theory cannot explain`);
});

test('the limit graph has no cycles, so "reduces to" always points to a smaller theory', () => {
  const out = new Map();
  for (const l of D.links) if (l.type === 'limit') (out.get(l.a) || out.set(l.a, []).get(l.a)).push(l.b);
  const state = new Map();
  const visit = (v) => { assert.notEqual(state.get(v), 1, `cycle through ${v}`); if (state.get(v) === 2) return; state.set(v, 1); for (const w of out.get(v) || []) visit(w); state.set(v, 2); };
  for (const v of out.keys()) visit(v);
});

test('the ħ-c-G cube has its eight corners, each pointing at a node when it names one', () => {
  assert.equal(D.cube.length, 8);
  assert.equal(new Set(D.cube.map((c) => c.k.join(''))).size, 8, 'eight distinct corners');
  for (const c of D.cube) if (c.node) assert.ok(ids.has(c.node), `cube → ${c.node}`);
});

// ── 双摆演示（pr-models.js）：积分器诚实，小角度极限和 m₂ → 0 的极限都对 ─────────────────
const mbox = { window: {} };
vm.runInNewContext(readFileSync(new URL('../public/physics-realms/pr-models.js', import.meta.url), 'utf8'), mbox);
const PM = mbox.window.MOLASTRIA_REALMS_MODELS;
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
const deg = Math.PI / 180, H = 1 / 600; // the page integrates with RK4 at h = 1/600 s, ten steps per 60 Hz frame
// Times at which θ1 changes sign, linearly interpolated, until `count` crossings are seen.
const crossings = (y, p, count, check = () => {}) => {
  let t = 0, prev = y[0]; const out = [];
  while (out.length < count) { y = PM.rk4(y, H, p); t += H; if (prev > 0 !== y[0] > 0) out.push(t - H * y[0] / (y[0] - prev)); prev = y[0]; check(y); }
  return out;
};

test('double pendulum: RK4 at the page step conserves energy to 1e-6 of (m1+m2)gl1 + m2gl2 over 300 s of chaos', () => {
  const p = PM.DEFAULTS, scale = PM.energyScale(p);
  for (const [a, b] of [[120, -30], [150, 150], [179, 0], [90, 90]]) {
    let y = [a * deg, b * deg, 0, 0], worst = 0;
    const E0 = PM.energy(y, p);
    for (let i = 0; i < 300 / H; i++) { y = PM.rk4(y, H, p); worst = Math.max(worst, Math.abs(PM.energy(y, p) - E0)); }
    assert.ok(worst / scale < 1e-6, `start (${a}°, ${b}°): drift ${worst / scale}`);
  }
  // The error is at least fourth order: on a regular orbit, halving h cuts the drift over 10 s by more than 2⁴ = 16
  // (RK4's energy error on an oscillation shrinks like h⁵ per unit time, so the ratio is near 2⁵ = 32).
  const drift = (h) => { let y = [40 * deg, 20 * deg, 0, 0], w = 0; const E0 = PM.energy(y, p); for (let i = 0; i < Math.round(10 / h); i++) { y = PM.rk4(y, h, p); w = Math.max(w, Math.abs(PM.energy(y, p) - E0)); } return w; };
  const r = drift(1 / 100) / drift(1 / 200);
  assert.ok(r > 16 && r < 40, `at least fourth-order convergence: ratio ${r}`);
});

test('double pendulum: small-angle normal modes for equal masses and lengths are ω² = (g/l)(2 ∓ √2)', () => {
  const p = { m1: 1, m2: 1, l1: 1, l2: 1, g: 9.81 }, [slow, fast] = PM.normalModes(p);
  close(slow.omega2, p.g * (2 - Math.SQRT2), 1e-12, 'slow ω²');
  close(fast.omega2, p.g * (2 + Math.SQRT2), 1e-12, 'fast ω²');
  close(slow.shape, Math.SQRT2, 1e-12, 'slow mode in phase, θ2 = √2 θ1');
  close(fast.shape, -Math.SQRT2, 1e-12, 'fast mode out of phase, θ2 = −√2 θ1');
  const q = { m1: 2, m2: 0.5, l1: 0.7, l2: 1.3, g: 3 }, [qa, qb] = PM.normalModes(q);
  close(qa.omega2 * qb.omega2, (q.m1 + q.m2) * q.g * q.g / (q.m1 * q.l1 * q.l2), 1e-9, 'product of the ω² is det K / det M');
  // The integrator agrees: started in either mode at 0.1°, the motion stays in that mode and θ1 changes sign at the mode frequency.
  for (const [name, m] of [['slow', slow], ['fast', fast]]) {
    const e = 0.1 * deg, period = 2 * Math.PI / Math.sqrt(m.omega2);
    const c = crossings([e, m.shape * e, 0, 0], p, 6, (y) => assert.ok(Math.abs(y[1] - m.shape * y[0]) < 1e-3 * e, `${name}: stays in the mode`));
    close((c[5] - c[1]) / 2, period, 2e-5 * period, `${name}: period 2π/ω`);
  }
});

test('double pendulum: the equations reduce to the simple pendulum θ̈ = −(g/l) sin θ when m2 → 0', () => {
  for (const th of [0.3, 1.2, 2.8, -2]) for (const [t2, w1, w2] of [[0, 0, 0], [1, 0.5, -2], [-2.5, -1, 3]]) {
    const a1 = PM.deriv([th, t2, w1, w2], { m1: 1, m2: 1e-12, l1: 0.8, l2: 1, g: 9.81 })[2];
    close(a1, -(9.81 / 0.8) * Math.sin(th), 1e-9, `θ = ${th}, θ2 = ${t2}`);
  }
  // …and the upper bob then swings with the exact large-amplitude period T = 2π / (√(g/l) · AGM(1, cos(θ0/2))).
  const th0 = 2, p = { m1: 1, m2: 1e-12, l1: 1, l2: 1, g: 9.81 };
  let a = 1, b = Math.cos(th0 / 2);
  for (let i = 0; i < 30; i++) [a, b] = [(a + b) / 2, Math.sqrt(a * b)];
  const exact = 2 * Math.PI / (Math.sqrt(p.g / p.l1) * a), c = crossings([th0, 0, 0, 0], p, 3);
  close(c[2] - c[0], exact, 1e-6 * exact, 'period of the simple pendulum from θ0 = 2 rad (about 2.4 times the small-angle period)');
});

test('double pendulum: two starts 1e-6 rad apart separate exponentially, then saturate', () => {
  const p = PM.DEFAULTS;
  let a = [120 * deg, -30 * deg, 0, 0], b = [120 * deg + 1e-6, -30 * deg, 0, 0];
  close(PM.separation(a, b), 1e-6, 1e-15, 'initial separation');
  close(PM.separation([Math.PI - 0.01, 0, 0, 0], [-Math.PI + 0.01, 0, 0, 0]), 0.02, 1e-12, 'angles wrap around ±π');
  let hit = null, big = 0;
  for (let i = 0; i < 60 / H; i++) { a = PM.rk4(a, H, p); b = PM.rk4(b, H, p); const d = PM.separation(a, b); if (hit === null && d > 0.1) hit = i * H; big = Math.max(big, d); }
  assert.ok(hit !== null && hit > 3 && hit < 30, `grows by 10⁵ within a few tens of seconds: ${hit}`);
  assert.ok(big > 1 && big <= Math.PI * Math.SQRT2 + 1e-9, `saturates at order one radian: ${big}`);
  assert.deepEqual([...PM.positions([0, 0], { l1: 1, l2: 2 })], [0, -1, 0, -3], 'hanging straight down');
});

test('accessibility: #pr-graph uses role="group" and canvasControls upgrades role="img" to group or application', () => {
  const html = readFileSync(new URL('../public/physics-realms/index.html', import.meta.url), 'utf8');
  const graphTag = html.match(/<svg\b[^>]*\bid=["']pr-graph["'][^>]*>/i)?.[0];
  assert.ok(graphTag, '#pr-graph SVG tag exists in public/physics-realms/index.html');
  assert.match(graphTag, /\brole=["']group["']/, '#pr-graph declares role="group"');
  assert.doesNotMatch(graphTag, /\brole=["']img["']/, '#pr-graph does not declare role="img"');

  const prJs = readFileSync(new URL('../public/physics-realms/pr.js', import.meta.url), 'utf8');
  const ctlCall = prJs.match(/canvasControls\s*\(\s*svg\s*,\s*\{[\s\S]*?\}\s*\)/)?.[0];
  assert.ok(ctlCall, 'pr.js initializes canvasControls on svg');
  assert.match(ctlCall, /\brole\s*:\s*['"]group['"]/, 'pr.js passes role: "group" to canvasControls');

  const makeEl = (tag, { attrs = {}, hasFocusable = false } = {}) => {
    const map = new Map(Object.entries(attrs));
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      dataset: {},
      className: '',
      classList: { add() {}, remove() {} },
      textContent: '',
      hidden: false,
      childNodes: [],
      parentNode: null,
      nextSibling: null,
      setAttribute(k, v) { map.set(k, String(v)); },
      getAttribute(k) { return map.has(k) ? map.get(k) : null; },
      hasAttribute(k) { return map.has(k); },
      removeAttribute(k) { map.delete(k); },
      addEventListener() {},
      removeEventListener() {},
      append(...nodes) { this.childNodes.push(...nodes); },
      replaceChildren(...nodes) { this.childNodes = [...nodes]; },
      insertBefore(node) { this.childNodes.push(node); return node; },
      remove() {},
      querySelector(sel) {
        if (!hasFocusable) return null;
        return sel.includes('[tabindex]') && sel.includes('[role="button"]') ? { tagName: 'G' } : null;
      },
    };
    return el;
  };
  const wbox = {
    window: {},
    document: {
      documentElement: { lang: 'en' },
      createElement: (tag) => makeEl(tag),
      createTextNode: (text) => ({ nodeType: 3, textContent: text }),
    },
    SVGElement: class {},
  };
  vm.runInNewContext(readFileSync(new URL('../public/shared-widgets.js', import.meta.url), 'utf8'), wbox);
  const { canvasControls, semanticAction } = wbox.window.MolAstriaWidgets;

  // Interactive SVG with role="img" and focusable children is upgraded to role="group" when role is omitted.
  const interactiveSvg = makeEl('svg', { attrs: { role: 'img' }, hasFocusable: true });
  canvasControls(interactiveSvg, { onLeft: () => {} });
  assert.equal(interactiveSvg.getAttribute('role'), 'group', 'upgrades role="img" to role="group" for focusable descendants');

  // Interactive canvas with role="img" and no focusable children is upgraded to role="application".
  const interactiveCanvas = makeEl('canvas', { attrs: { role: 'img' }, hasFocusable: false });
  canvasControls(interactiveCanvas, { onLeft: () => {} });
  assert.equal(interactiveCanvas.getAttribute('role'), 'application', 'upgrades interactive role="img" canvas without focusable descendants to role="application"');

  // Explicit role option is always applied.
  const explicitSvg = makeEl('svg', { attrs: { role: 'img' }, hasFocusable: false });
  canvasControls(explicitSvg, { role: 'group', onLeft: () => {} });
  assert.equal(explicitSvg.getAttribute('role'), 'group', 'applies explicit role: "group" even before children are added');

  // Role-less interactive targets receive a default role ("application" or "group") when role is omitted.
  const bareCanvas = makeEl('canvas', { hasFocusable: false });
  canvasControls(bareCanvas, { onLeft: () => {} });
  assert.equal(bareCanvas.getAttribute('role'), 'application', 'assigns default role="application" to role-less canvas without focusable descendants');

  const bareSvgWithKids = makeEl('svg', { hasFocusable: true });
  canvasControls(bareSvgWithKids, { onLeft: () => {} });
  assert.equal(bareSvgWithKids.getAttribute('role'), 'group', 'assigns default role="group" to role-less SVG with focusable descendants');

  const regionTarget = makeEl('div', { attrs: { role: 'region' }, hasFocusable: false });
  canvasControls(regionTarget, { onLeft: () => {} });
  assert.equal(regionTarget.getAttribute('role'), 'region', 'preserves existing non-img roles when opts.role is omitted');

  // semanticAction upgrades ancestor role="img" to role="group" while leaving unrelated elements unchanged.
  const wrapperDiv = makeEl('div', { attrs: { role: 'region' } });
  const flowSvg = makeEl('svg', { attrs: { role: 'img' } });
  flowSvg.parentNode = wrapperDiv;
  const nodeGroup = makeEl('g');
  nodeGroup.parentNode = flowSvg;
  const siblingCanvas = makeEl('canvas', { attrs: { role: 'img' } });
  siblingCanvas.parentNode = wrapperDiv;
  semanticAction(nodeGroup, { label: ['步骤', 'Step'], onActivate: () => {} });
  assert.equal(nodeGroup.getAttribute('role'), 'button', 'semanticAction assigns role="button" to the target node');
  assert.equal(flowSvg.getAttribute('role'), 'group', 'semanticAction upgrades ancestor <svg role="img"> to role="group"');
  assert.equal(wrapperDiv.getAttribute('role'), 'region', 'semanticAction preserves non-img ancestor roles');
  assert.equal(siblingCanvas.getAttribute('role'), 'img', 'semanticAction leaves non-ancestor role="img" elements unchanged');

  // semanticAction safely handles detached elements without closest() or parentElement.
  const detachedNode = makeEl('g');
  semanticAction(detachedNode, { label: ['孤立节点', 'Detached node'] });
  assert.equal(detachedNode.getAttribute('role'), 'button', 'semanticAction handles detached elements without throwing');
});

test('accessibility: graph nodes and ħ-c-G cube vertices meet 24x24px hit target size and node spacing', () => {
  const prJs = readFileSync(new URL('../public/physics-realms/pr.js', import.meta.url), 'utf8');
  const prCss = readFileSync(new URL('../public/physics-realms/pr.css', import.meta.url), 'utf8');

  // CSS rules: .pr-hit is transparent with pointer-events:all; visual circle rules exclude .pr-hit.
  assert.match(prCss, /\.pr-hit\{[^}]*fill:transparent[^}]*stroke:none[^}]*pointer-events:all/, 'pr.css defines transparent .pr-hit hit area');
  assert.match(prCss, /\.pr-node circle:not\(\.pr-hit\)/, 'pr.css scopes .pr-node visual circles to :not(.pr-hit)');
  assert.match(prCss, /\.pr-node\.on circle:not\(\.pr-hit\)/, 'pr.css scopes .pr-node.on highlight to :not(.pr-hit)');
  assert.match(prCss, /\.pr-cube-v circle:not\(\.pr-hit\)/, 'pr.css scopes .pr-cube-v visual circles to :not(.pr-hit)');
  assert.match(prCss, /\.pr-cube-v:focus-visible circle:not\(\.pr-hit\)/, 'pr.css scopes .pr-cube-v:focus-visible ring to :not(.pr-hit)');

  const runRealms = (svgWidth, svgHeight) => {
    const byId = new Map();
    const makeStub = (id = '') => {
      const attrs = new Map();
      const classes = new Set();
      let html = '';
      let firstChild = null;
      const children = [];
      const el = {
        id,
        dataset: {},
        value: '',
        checked: false,
        clientWidth: id === 'pr-graph' ? svgWidth : 0,
        clientHeight: id === 'pr-graph' ? svgHeight : 0,
        style: { setProperty() {} },
        classList: {
          add(c) { classes.add(c); },
          remove(c) { classes.delete(c); },
          toggle(c, force) { if (force === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); } else if (force) classes.add(c); else classes.delete(c); },
          contains(c) { return classes.has(c); },
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        addEventListener() {},
        appendChild(c) { children.push(c); return c; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        scrollIntoView() {},
        get children() { return children; },
        get firstElementChild() { return firstChild; },
        get innerHTML() { return html; },
        set innerHTML(v) {
          html = String(v);
          const hitMatch = html.match(/^<circle\b[^>]*class="pr-hit"[^>]*r="([\d.]+)"[^>]*>/);
          if (hitMatch) {
            const hitAttrs = new Map([['class', 'pr-hit'], ['r', hitMatch[1]]]);
            firstChild = {
              setAttribute(k, val) { hitAttrs.set(k, String(val)); },
              getAttribute(k) { return hitAttrs.has(k) ? hitAttrs.get(k) : null; },
            };
          }
        },
      };
      if (id) byId.set(id, el);
      return el;
    };

    const doc = {
      documentElement: { lang: 'en' },
      title: '',
      hidden: false,
      activeElement: null,
      head: { appendChild() {} },
      querySelector(sel) {
        const m = sel.match(/^#([\w-]+)$/);
        if (m) return byId.get(m[1]) || makeStub(m[1]);
        return makeStub();
      },
      querySelectorAll() { return []; },
      createElementNS(_ns, tag) { return makeStub(`${tag}-${Math.random().toString(36).slice(2, 7)}`); },
      addEventListener() {},
    };
    const sandbox = {
      window: { MOLASTRIA_REALMS: D, addEventListener() {} },
      document: doc,
      localStorage: { getItem: () => null, setItem() {} },
      history: { replaceState() {} },
      location: { hash: '', pathname: '/physics-realms/', search: '' },
      performance: { now: () => 0 },
      requestAnimationFrame: () => 0,
      cancelAnimationFrame() {},
      setTimeout: () => 0,
      clearTimeout() {},
      MutationObserver: class { observe() {} },
    };
    sandbox.window.document = doc;
    vm.runInNewContext(prJs, sandbox);

    const gN = byId.get('pr-nodes');
    const cubeSvg = byId.get('pr-cube-svg');
    return { cam: sandbox.window.__realms.cam, nodeEls: gN.children, cubeHtml: cubeSvg.innerHTML };
  };

  // Desktop (856x680 graph box) and tablet (688x560 graph box) must achieve >= 24x24 CSS px hit targets and >= 24px center spacing.
  for (const [label, w, h] of [['desktop', 856, 680], ['tablet', 688, 560]]) {
    const { cam, nodeEls } = runRealms(w, h);
    assert.equal(nodeEls.length, nodes.length, `${label}: renders all ${nodes.length} graph nodes`);
    const pts = [];
    for (const g of nodeEls) {
      assert.match(g.innerHTML, /^<circle class="pr-hit" r="[\d.]+"><\/circle><circle r="[\d.]+"><\/circle>/, `${label} ${g.dataset.id}: prepends .pr-hit before visual circle`);
      const hitR = Number(g.firstElementChild.getAttribute('r'));
      assert.ok(hitR * 2 * cam.k >= 24, `${label} ${g.dataset.id}: hit diameter ${(hitR * 2 * cam.k).toFixed(2)}px < 24px (r=${hitR}, k=${cam.k.toFixed(4)})`);
      const m = g.getAttribute('transform')?.match(/translate\(([-\d.]+)\s+([-\d.]+)\)/);
      assert.ok(m, `${label} ${g.dataset.id}: has translate transform`);
      pts.push([Number(m[1]), Number(m[2]), g.dataset.id]);
    }
    let minSvgDist = Infinity;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
        if (d < minSvgDist) minSvgDist = d;
      }
    }
    assert.ok(minSvgDist >= 39.8, `${label}: settled minimum SVG node separation ${minSvgDist.toFixed(2)} < 40`);
    assert.ok(minSvgDist * cam.k >= 24, `${label}: settled minimum CSS node separation ${(minSvgDist * cam.k).toFixed(2)}px < 24px (k=${cam.k.toFixed(4)})`);
  }

  // Narrow mobile (343x460 graph box): hit radius is clamped at extreme zoom-out to prevent swallowing distant neighbors.
  const mobile = runRealms(343, 460);
  const mobileHitRs = mobile.nodeEls.map((g) => Number(g.firstElementChild.getAttribute('r')));
  assert.ok(Math.max(...mobileHitRs) <= 22, `mobile: hit radius clamped to <= 22 SVG units (got ${Math.max(...mobileHitRs)})`);

  // ħ-c-G cube vertices: all 8 emit .pr-hit r="22" before visual r="8", >= 24px even at 320px viewport (288px SVG width) with zero overlap.
  const { cubeHtml } = runRealms(856, 680);
  const cubeVertices = [...cubeHtml.matchAll(/<g class="pr-cube-v"[^>]*><circle class="pr-hit" cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"\/><circle cx="[\d.]+" cy="[\d.]+" r="8"\/>/g)];
  assert.equal(cubeVertices.length, 8, 'all 8 cube vertices prepend .pr-hit before visual r="8" circle');
  for (const [, , , rStr] of cubeVertices) {
    const r = Number(rStr);
    assert.equal(r, 22, 'cube vertex .pr-hit radius is 22 SVG units');
    assert.ok(2 * r * (288 / 520) >= 24, `cube vertex diameter at 320px viewport (${(2 * r * 288 / 520).toFixed(2)}px) >= 24px`);
  }
  let minCubeDist = Infinity;
  for (let i = 0; i < cubeVertices.length; i++) {
    for (let j = i + 1; j < cubeVertices.length; j++) {
      const d = Math.hypot(Number(cubeVertices[i][1]) - Number(cubeVertices[j][1]), Number(cubeVertices[i][2]) - Number(cubeVertices[j][2]));
      if (d < minCubeDist) minCubeDist = d;
    }
  }
  assert.ok(minCubeDist > 44, `cube vertex minimum spacing (${minCubeDist.toFixed(1)} SVG units) > 44 (zero overlap)`);
});

test('accessibility: Physics Realms gates force layout, camera transitions, and jump scrolling on reduced motion', () => {
  const prJs = readFileSync(new URL('../public/physics-realms/pr.js', import.meta.url), 'utf8');

  const mountRealms = ({ motionAttr = undefined, mediaMatches = false, matchMediaMode = 'normal' } = {}) => {
    const byId = new Map();
    const docListeners = new Map();
    const winListeners = new Map();
    const mqListeners = [];
    const scrollCalls = [];
    const rafQueue = new Map();
    const cancelledRafs = [];
    let rafCount = 0;
    let nextRafId = 1;
    let mqMatches = mediaMatches;

    const addListener = (map, type, fn) => {
      if (!map.has(type)) map.set(type, []);
      map.get(type).push(fn);
    };
    const emit = (map, type, ev) => {
      for (const fn of map.get(type) || []) fn(ev);
    };

    const makeStub = (id = '') => {
      const attrs = new Map();
      const classes = new Set();
      const listeners = new Map();
      let html = '';
      let firstChild = null;
      const children = [];
      const el = {
        id,
        dataset: {},
        value: '',
        checked: false,
        clientWidth: id === 'pr-graph' ? 856 : 0,
        clientHeight: id === 'pr-graph' ? 680 : 0,
        style: { setProperty() {} },
        classList: {
          add(c) { classes.add(c); },
          remove(c) { classes.delete(c); },
          toggle(c, force) { if (force === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); } else if (force) classes.add(c); else classes.delete(c); },
          contains(c) { return classes.has(c); },
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
        addEventListener(type, fn) { addListener(listeners, type, fn); },
        dispatch(type, ev) { emit(listeners, type, ev); },
        setPointerCapture() {},
        getBoundingClientRect() { return { left: 0, top: 0, width: 856, height: 680 }; },
        appendChild(c) { children.push(c); return c; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        scrollIntoView(opts) { scrollCalls.push({ id, opts }); },
        get children() { return children; },
        get firstElementChild() { return firstChild; },
        get innerHTML() { return html; },
        set innerHTML(v) {
          html = String(v);
          const hitMatch = html.match(/^<circle\b[^>]*class="pr-hit"[^>]*r="([\d.]+)"[^>]*>/);
          if (hitMatch) {
            const hitAttrs = new Map([['class', 'pr-hit'], ['r', hitMatch[1]]]);
            firstChild = {
              setAttribute(k, val) { hitAttrs.set(k, String(val)); },
              getAttribute(k) { return hitAttrs.has(k) ? hitAttrs.get(k) : null; },
            };
          }
        },
      };
      if (id) byId.set(id, el);
      return el;
    };

    const dataset = {};
    if (motionAttr !== undefined) dataset.motion = motionAttr;
    const doc = {
      documentElement: { lang: 'en', dataset },
      title: '',
      hidden: false,
      activeElement: null,
      head: { appendChild() {} },
      querySelector(sel) {
        const m = sel.match(/^#([\w-]+)$/);
        if (m) return byId.get(m[1]) || makeStub(m[1]);
        return makeStub();
      },
      querySelectorAll() { return []; },
      createElementNS(_ns, tag) { return makeStub(`${tag}-${Math.random().toString(36).slice(2, 7)}`); },
      addEventListener(type, fn) { addListener(docListeners, type, fn); },
    };

    const mq = {
      get matches() { return mqMatches; },
      addEventListener(type, fn) { if (type === 'change') mqListeners.push(fn); },
    };

    const win = {
      MOLASTRIA_REALMS: D,
      document: doc,
      addEventListener(type, fn) { addListener(winListeners, type, fn); },
    };
    if (matchMediaMode === 'normal') {
      win.matchMedia = (query) => (query === '(prefers-reduced-motion: reduce)' ? mq : { matches: false });
    } else if (matchMediaMode === 'throws') {
      win.matchMedia = () => { throw new Error('matchMedia unavailable'); };
    }

    const sandbox = {
      window: win,
      document: doc,
      localStorage: { getItem: () => null, setItem() {} },
      history: { replaceState() {} },
      location: { hash: '', pathname: '/physics-realms/', search: '' },
      performance: { now: () => 100 },
      requestAnimationFrame(cb) {
        rafCount += 1;
        const id = nextRafId++;
        rafQueue.set(id, cb);
        return id;
      },
      cancelAnimationFrame(id) {
        if (rafQueue.has(id)) {
          rafQueue.delete(id);
          cancelledRafs.push(id);
        }
      },
      setTimeout: () => 0,
      clearTimeout() {},
      MutationObserver: class { observe() {} },
    };

    vm.runInNewContext(prJs, sandbox);

    const clickDoc = (matchMap, extras = {}) => {
      emit(docListeners, 'click', {
        preventDefault() {},
        altKey: false,
        ...extras,
        target: { closest: (sel) => matchMap[sel] || null },
      });
    };

    return {
      byId,
      dataset,
      realms: win.__realms,
      scrollCalls,
      rafQueue,
      cancelledRafs,
      getRafCount: () => rafCount,
      resetRafCount: () => { rafCount = 0; },
      clickBranchChip: (branchId) => clickDoc({ '.pr-bchip': { dataset: { b: branchId } } }),
      clickJumpLink: (nodeId, inPanel = false) => clickDoc({
        '[data-go]': { dataset: { go: nodeId }, closest: (sel) => (sel === '#pr-panel' && inPanel ? {} : null) },
      }),
      clickFit: () => byId.get('pr-zoom').dispatch('click', {
        target: { closest: (sel) => (sel === '[data-z]' ? { dataset: { z: 'fit' } } : null) },
      }),
      dispatchMotionEvent: (detail) => emit(winListeners, 'molastria:motion', { detail }),
      setMediaMatches: (val) => {
        mqMatches = val;
        for (const fn of mqListeners) fn({ matches: val });
      },
      getNodeEl: (id) => byId.get('pr-nodes').children.find((g) => g.dataset.id === id),
    };
  };

  // 1. dataset.motion === 'off': reheat(), fit(), and centerOn() schedule zero rAF frames and snap immediately.
  {
    const env = mountRealms({ motionAttr: 'off' });
    env.resetRafCount();

    const camBefore = { ...env.realms.cam };
    env.clickBranchChip('classical'); // triggers reheat(0.4)
    assert.equal(env.getRafCount(), 0, 'dataset.motion=off: reheat() schedules 0 rAF frames');
    assert.equal(env.rafQueue.size, 0, 'dataset.motion=off: no pending rAF after reheat()');

    env.realms.select('gr'); // triggers centerOn()
    assert.equal(env.getRafCount(), 0, 'dataset.motion=off: centerOn() schedules 0 rAF frames');
    assert.ok(env.realms.cam.k >= 1.15, 'dataset.motion=off: centerOn() snaps cam.k immediately');
    assert.notEqual(env.realms.cam.x, camBefore.x, 'dataset.motion=off: centerOn() snaps cam.x immediately');

    env.clickFit(); // triggers fit()
    assert.equal(env.getRafCount(), 0, 'dataset.motion=off: fit() schedules 0 rAF frames');
    assert.equal(env.rafQueue.size, 0, 'dataset.motion=off: no pending rAF after fit()');
  }

  // 2. prefers-reduced-motion: reduce via matchMedia: 0 rAF frames + scrollIntoView uses behavior: 'auto'.
  {
    const env = mountRealms({ mediaMatches: true });
    env.resetRafCount();

    env.clickBranchChip('quantum');
    env.clickJumpLink('gr', false);
    env.clickFit();
    assert.equal(env.getRafCount(), 0, 'prefers-reduced-motion: reduce schedules 0 rAF frames across reheat/centerOn/fit');
    assert.equal(env.scrollCalls.length, 1, 'jump link calls scrollIntoView on wrap');
    assert.equal(env.scrollCalls[0].opts.behavior, 'auto', 'reduced motion uses behavior: auto for jump scrolling');
  }

  // 3. Normal motion schedules rAF frames and uses smooth scrolling; molastria:motion cancels active frames & snaps.
  {
    const env = mountRealms({ mediaMatches: false });
    env.resetRafCount();

    env.clickJumpLink('gr', false);
    assert.equal(env.scrollCalls[0].opts.behavior, 'smooth', 'normal motion preserves behavior: smooth');
    assert.ok(env.rafQueue.size >= 1, 'normal motion schedules camera animation rAF');

    env.clickBranchChip('frontier'); // also starts layout rAF
    assert.equal(env.rafQueue.size, 2, 'normal motion has both camera anim and layout raf active');

    const grEl = env.getNodeEl('gr');
    const [grX, grY] = grEl.getAttribute('transform').match(/translate\(([-\d.]+)\s+([-\d.]+)\)/).slice(1).map(Number);

    env.dataset.motion = 'off';
    env.dispatchMotionEvent({ reduced: true, on: false });
    assert.equal(env.rafQueue.size, 0, 'molastria:motion cancels all active rAF frames');
    assert.equal(env.cancelledRafs.length, 2, 'both active layout and camera rAF handles were cancelled');
    assert.ok(env.realms.cam.k >= 1.15, 'camera snapped to pending centerOn goal on molastria:motion');
    assert.ok(Math.abs(env.realms.cam.x - (-grX * env.realms.cam.k)) < 200, 'camera moved toward target node on snap');
    assert.ok(Number.isFinite(grY));
  }

  // 4. matchMedia change event cancels active frames and settles/snaps immediately.
  {
    const env = mountRealms({ mediaMatches: false });
    env.clickBranchChip('em');
    env.clickFit();
    assert.equal(env.rafQueue.size, 2, 'layout and fit rAFs active before media change');

    env.setMediaMatches(true);
    assert.equal(env.rafQueue.size, 0, 'matchMedia change to reduce cancels all active rAF frames');
    assert.equal(env.cancelledRafs.length, 2, 'matchMedia change cancelled both layout and camera rAFs');
  }

  // 5. Missing or throwing window.matchMedia is handled safely without throwing.
  for (const mode of ['missing', 'throws']) {
    const env = mountRealms({ matchMediaMode: mode, motionAttr: 'off' });
    env.resetRafCount();
    env.clickBranchChip('classical');
    env.clickFit();
    assert.equal(env.getRafCount(), 0, `matchMedia=${mode}: dataset.motion=off still gates animations safely`);
  }

  // 6. Dragging a node under reduced motion preserves fixed coordinates and schedules 0 rAF frames.
  {
    const env = mountRealms({ motionAttr: 'off' });
    env.resetRafCount();
    const svg = env.byId.get('pr-graph');
    const grEl = env.getNodeEl('gr');
    svg.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 400, clientY: 300, target: { closest: () => grEl } });
    svg.dispatch('pointermove', { pointerId: 1, clientX: 450, clientY: 320, target: { closest: () => grEl } });
    svg.dispatch('pointerup', { type: 'pointerup', pointerId: 1, clientX: 450, clientY: 320, target: { closest: () => grEl } });

    assert.equal(env.getRafCount(), 0, 'node drag under reduced motion schedules 0 rAF frames');
    const m = grEl.getAttribute('transform').match(/translate\(([-\d.]+)\s+([-\d.]+)\)/);
    const cam = env.realms.cam;
    const expectedX = (450 - 856 / 2 - cam.x) / cam.k;
    const expectedY = (320 - 680 / 2 - cam.y) / cam.k;
    assert.ok(Math.abs(Number(m[1]) - expectedX) < 0.2, 'dragged fixed node x coordinate preserved after synchronous settle');
    assert.ok(Math.abs(Number(m[2]) - expectedY) < 0.2, 'dragged fixed node y coordinate preserved after synchronous settle');
  }
});

