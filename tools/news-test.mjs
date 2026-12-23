// Tests for the chemistry & materials news section (/news/): the demo models against analytic results and the papers' own
// numbers, and the content's integrity (both languages, sources of every number, references, demos, links).
//   node --test tools/news-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import vm from 'node:vm';

const read = (file) => readFileSync(new URL(`../public/news/${file}`, import.meta.url), 'utf8');
const load = (file) => { const box = { window: {} }; vm.runInNewContext(read(file), box); return box.window; };
const M = load('news-models.js').MOLASTRIA_NEWS_MODELS;
const D = load('news-data.js').MOLASTRIA_NEWS;
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

// ── 自由基对 ──────────────────────────────────────────────────────────────
test('radical pair: S–T₀ mixing is a two-level Rabi problem', () => {
  close(M.stMix(0, 5, 0), 0, 1e-12, 'starts in S');
  close(M.stMix(0, 5, 1 / (4 * 5)), 1, 1e-12, 'J = 0: full transfer at a quarter period of 2Q');
  for (const [J, Q] of [[1, 1], [10, 2], [0.3, 7]]) {
    let mx = 0; for (let i = 0; i <= 4000; i++) mx = Math.max(mx, M.stMix(J, Q, i / 4000 / Math.hypot(J, Q)));
    close(mx, (Q * Q) / (J * J + Q * Q), 1e-5, `amplitude Q²/(J²+Q²) at J=${J}, Q=${Q}`);
  }
  close(M.stMix(3, 0, 0.37), 0, 1e-15, 'no mixing without Q');
  // Δg = 2×10⁻³ at 340 mT: Q = Δg μB B / 2h ≈ 4.76 MHz
  close(M.qFromDg(2e-3, 340), 4.759, 2e-3, 'Δg mixing frequency');
});

test('radical pair: the lifetime-averaged yield matches a direct time integral', () => {
  for (const [J, Q, tau] of [[1, 3, 0.5], [20, 2, 0.1], [0, 4, 2]]) {
    const n = 200000, T = 40 * tau, dt = T / n;
    let s = 0; for (let i = 0; i < n; i++) { const t = (i + 0.5) * dt; s += (Math.exp(-t / tau) / tau) * M.stMix(J, Q, t) * dt; }
    close(M.stYield(J, Q, tau), s, 2e-4, `yield J=${J} Q=${Q} τ=${tau}`);
  }
  close(M.stYield(0, 50, 100), 0.5, 1e-4, 'long-lived, strongly mixed pairs end up half in T₀');
  close(M.gaussAvg((x) => x * x, 0, 3), 9, 1e-6, 'Gaussian average reproduces the variance');
  close(M.gaussAvg((x) => x, 2, 3), 2, 1e-9, 'and the mean');
  assert.ok(M.stYieldAvg(100, 4.76, 5, 0.5) < M.stYieldAvg(1, 4.76, 5, 0.5) / 5, 'a large J suppresses the T₀ yield');
});

// ── 三重态 ────────────────────────────────────────────────────────────────
test('triplet: zero-field lines are 2E, D−E, D+E and the paper’s ODMR lines are self-consistent', () => {
  assert.deepEqual([...M.zeroField(926, 121).lines], [242, 805, 1047]);
  const f = M.fromLines([300, 770, 1070]);
  assert.deepEqual([f.D, f.E, f.check], [920, 150, 0]);
  const lv = M.levelsAt(920, 150, 0), z = M.zeroField(920, 150).levels;
  assert.deepEqual([...lv].map((v) => Math.round(v * 1e6) / 1e6), [z.Z, z.X, z.Y].map((v) => Math.round(v * 1e6) / 1e6));
  close(lv.reduce((a, b) => a + b, 0), 0, 1e-9, 'traceless at zero field');
});

test('triplet: exact levels in a field match the analytic cases', () => {
  // B ∥ z: T₀ stays at −2D/3, T± at D/3 ± √(E² + (γB)²)
  const D = 920, E = 150, B = 5, gB = M.gamma() * B, lv = M.levelsAt(D, E, B, 'z');
  close(lv[0], (-2 * D) / 3, 1e-9, 'Tz unchanged for B ∥ z');
  close(lv[2], D / 3 + Math.hypot(E, gB), 1e-9, 'upper level');
  close(lv[1], D / 3 - Math.hypot(E, gB), 1e-9, 'middle level');
  // high field: first-order Zeeman limit, E_m ≈ m γB for B ≫ D
  const hi = M.levelsAt(D, E, 3000, 'x'), g3 = M.gamma() * 3000;
  close(hi[2] - hi[0], 2 * g3, 0.02 * g3, 'splitting tends to 2γB');
  close(M.gamma(), 28.025, 1e-3, 'γ for g = 2.0023 in MHz/mT');
});

test('triplet EPR: line positions, polarisation patterns and the paper’s spectral width', () => {
  const nu = 9500, B0 = nu / M.gamma();
  const t0 = M.tripletSticks({ D: 70, E: 0, nu, pops: { mode: 't0' }, n: 400 });
  // T₀ only: −1↔0 lines emissive (−1), 0↔+1 absorptive (+1), net zero
  assert.ok(t0.every((s, i) => s.I === (i % 2 ? 1 : -1)));
  close(t0.reduce((a, s) => a + s.I, 0), 0, 1e-12, 'net polarisation zero');
  const all = M.tripletSticks({ D: 926, E: 121, nu, pops: { mode: 'isc', P: [0.68, 0.32, 0] }, n: 3000 });
  const lo = Math.min(...all.map((s) => s.B)), hi = Math.max(...all.map((s) => s.B));
  close(hi - lo, M.spanMT(926), 0.5, 'outermost lines are 2|D|/γ apart (≈ 66 mT)');
  close((hi + lo) / 2, B0, 0.5, 'centred on g = 2.0023');
  close(M.spanMT(926), 66.08, 0.05, '66 mT');
  // ISC populations: p0 = Σ P n², each orientation keeps p₋ + p₀ + p₊ = 1
  const sp = M.broaden(all, B0 - 40, B0 + 40, 800, 1.5);
  assert.equal(sp.xs.length, 800); close(Math.max(...sp.ys.map(Math.abs)), 1, 1e-12, 'normalised');
  // point dipole: 1 nm → |D| = 78 MHz, and back again
  close(M.dipD(1), 78.06, 0.01, 'D at 1 nm'); close(M.rFromD(M.dipD(1.37)), 1.37, 1e-9, 'r from D');
  close(M.branch(26e-3, 1.9), 0.9865, 1e-4, 'charge transfer vs ISC from the solution constants');
});

// ── 内容 ──────────────────────────────────────────────────────────────────
const bi = (t, where) => { assert.ok(t && typeof t.zh === 'string' && typeof t.en === 'string' && t.zh.trim() && t.en.trim(), `both languages: ${where}`); assert.ok(/[一-鿿]/.test(t.zh), `zh is Chinese: ${where}`); assert.ok(!/[一-鿿]/.test(t.en), `en has no Chinese: ${where}`); };
const refIds = new Set(D.refs.map((r) => r.id));
const nums = (id) => Object.fromEntries(D.items.find((i) => i.id === id).numbers.map((n) => [n[0].en, n[1]])); // one story's numbers by their English label

test('references: unique ids, DOIs well formed, every one checked and cited', () => {
  assert.equal(refIds.size, D.refs.length);
  const cited = new Set([...D.items.flatMap((i) => [i.paper, ...i.refs]), ...D.briefs.map((b) => b.ref).filter(Boolean)]);
  for (const r of D.refs) {
    assert.match(r.doi, /^10\.\d{4,9}\/\S+$/, r.id);
    assert.ok(r.title && r.journal && r.year > 1900 && r.authors && r.vol && r.pages && r.checked, r.id);
    assert.ok(cited.has(r.id), `cited somewhere: ${r.id}`);
  }
  assert.equal(new Set(D.refs.map((r) => r.doi.toLowerCase())).size, D.refs.length, 'no DOI twice');
});

test('items: newest first by date, both languages everywhere, every number has a source', () => {
  const ids = new Set();
  for (const it of D.items) {
    assert.match(it.id, /^[a-z0-9-]+$/); assert.ok(!ids.has(it.id), it.id); ids.add(it.id);
    assert.match(it.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(refIds.has(it.paper), `${it.id} paper`); assert.ok(it.refs.includes(it.paper), `${it.id} lists its own paper`);
    for (const r of it.refs) assert.ok(refIds.has(r), `${it.id} ref ${r}`);
    for (const f of it.fields) assert.ok(D.fields[f], `${it.id} field ${f}`);
    for (const k of ['title', 'dek', 'kicker']) bi(it[k], `${it.id}.${k}`);
    for (const [i, p] of it.plain.entries()) bi(p, `${it.id}.plain[${i}]`);
    for (const [i, s] of it.steps.entries()) { bi(s.t, `${it.id}.steps[${i}].t`); bi(s.text, `${it.id}.steps[${i}]`); }
    for (const [i, p] of [...it.why, ...it.limits].entries()) bi(p, `${it.id}.why/limits[${i}]`);
    if (it.interp) bi(it.interp, `${it.id}.interp`);
    for (const [k, v, s, n] of it.numbers) {
      bi(k, `${it.id} number`); assert.ok(D.srcLabel[s], `${it.id} source ${s}`);
      if (typeof v !== 'string') assert.ok(v.zh && v.en, `${it.id} value in both languages`);
      if (s === 'calc') assert.ok(n, `${it.id}: a computed number says how it was computed`);
      if (n) bi(n, `${it.id} number note`);
    }
    for (const [u] of it.press) assert.match(u, /^https:\/\//);
    for (const d of it.demos) assert.ok(D.demos[d], `${it.id} demo ${d}`);
    for (const k of it.related) { const s = D.site[k]; assert.ok(s, `${it.id} related ${k}`); assert.ok(existsSync(new URL(s[0].split('#')[0], new URL('../public/news/', import.meta.url))), `link target exists: ${s[0]}`); }
  }
  const dates = [...D.items].map((i) => i.date);
  assert.deepEqual(dates, [...dates].sort().reverse(), 'items are listed newest first');
  for (const [k, d] of Object.entries(D.demos)) { bi(d.title, `demo ${k}`); bi(d.intro, `demo ${k}`); bi(d.notes, `demo ${k}`); }
  bi(D.hero.lead, 'hero'); bi(D.hero.honesty, 'hero');
});

test('computed numbers on the page agree with the models', () => {
  const nums = Object.fromEntries(D.items.flatMap((i) => i.numbers.map((n) => [n[0].en, n[1]])));
  assert.equal(nums['Share that goes to charge transfer'], `${(100 * M.branch(26e-3, 1.9)).toFixed(1)}%`);
  assert.equal(nums['D and E from ODMR'], `${M.fromLines([300, 770, 1070]).D} MHz, ${M.fromLines([300, 770, 1070]).E} MHz`);
  assert.equal(nums['Full width of the EPR spectrum'], `≈ ${Math.round(M.spanMT(926))} mT`);
});

test('the page loads its scripts and the nav knows the section', () => {
  const html = read('index.html');
  for (const s of ['../spectra/sp-plot.js', 'news-data.js', 'news-models.js', 'news.js', 'news.css']) assert.ok(html.includes(s), s);
  assert.match(html, /data-section="news"/);
  const nav = readFileSync(new URL('../public/shared-nav.js', import.meta.url), 'utf8');
  assert.match(nav, /\['news', 'news\/index\.html'/);
});

test('radical pair: the hyperfine average has no aliasing revival at long times', () => {
  // J = 0: ⟨sin²(2π q t)⟩ over q ~ N(Q0, σ²) → 1/2 − cos(4πQ0 t) e^{−8π²σ²t²}/2 exactly
  for (const t of [0.3, 1, 1.7, 2]) {
    const exact = 0.5 - 0.5 * Math.cos(4 * Math.PI * 4.76 * t) * Math.exp(-8 * Math.PI ** 2 * 25 * t * t);
    close(M.stMixAvg(0, 4.76, 5, t), exact, 1e-6, `t = ${t} μs`);
  }
});

// ── DBCata：二维玩具表面、布朗桥、周期插值 ────────────────────────────────
test('DBCata toy surface: periodic, three minima with zero gradient, the ML potential is exact near them', () => {
  for (const [x, y] of [[0.13, 0.71], [0.42, 0.05], [0.9, 0.33]]) {
    close(M.surfV(x + 1, y), M.surfV(x, y), 1e-12, 'periodic in x');
    close(M.surfV(x, y - 1), M.surfV(x, y), 1e-12, 'periodic in y');
  }
  for (const [x, y] of M.MINIMA) {
    const g = M.surfGrad(x, y); close(Math.hypot(g[0], g[1]), 0, 1e-9, `zero gradient at ${x},${y}`);
    close(M.mlipV(x + 0.03, y - 0.02, 1), M.surfV(x + 0.03, y - 0.02), 1e-12, 'ML potential equals V near a minimum');
  }
  assert.ok(M.surfV(0.5, 0.5) < M.surfV(0.5, 0) && M.surfV(0.5, 0) < M.surfV(0, 0), 'hollow < bridge < top');
  assert.ok(Math.abs(M.mlipV(0.3, 0.2, 1) - M.surfV(0.3, 0.2)) > 1e-3, 'the ML potential is wrong far from the minima');
});

test('DBCata bridge: variance vanishes at both ends, peaks at s/2 halfway; nearest-image interpolation', () => {
  close(M.bridgeVar(0, 0.02), 0, 0, 'δ at m = 0'); close(M.bridgeVar(1, 0.02), 0, 1e-18, 'δ at m = 1'); close(M.bridgeVar(0.5, 0.02), 0.01, 1e-15, 'δ_max = s/2');
  const x0 = [0.05, 0.3], y = [0.95, 0.3];
  close(M.periodicInterp(x0, y, 1, false)[0], 0.95, 1e-12, 'plain interpolation ends on y');
  close(M.periodicInterp(x0, y, 1, true)[0], -0.05, 1e-12, 'nearest image ends on the image of y next to x0');
  close(M.periodicInterp(x0, y, 0.5, true)[0], 0, 1e-12, 'halfway is on the boundary, not across the cell');
  close(M.periodicInterp(x0, y, 0.5, false)[0], 0.5, 1e-12, 'plain interpolation crosses the cell');
});

test('DBCata bridge: a training guess goes back to its own answer; bridge beats the wrong-force ML potential', () => {
  const data = M.adsPairs(300, 7, 0.08);
  for (const p of data.slice(0, 12)) assert.ok(M.pdist(M.bridgeSample(data, p.y).x, p.x) < 0.03, `training guess ${p.y}`);
  for (const p of data.slice(0, 40)) close(M.pdist(M.relaxTrue(p.y).x, p.x), 0, 1e-12, 'relaxation is deterministic');
  const tin = M.adsPairs(100, 99, 0.08), tfar = M.adsPairs(100, 123, 0.16);
  const a = M.adsScore(data, tin, { eps: 0.5 }), b = M.adsScore(data, tfar, { eps: 0.5 }), z = M.adsScore(data, tin, { eps: 0 });
  assert.equal(z.mlip, 1, 'with ε = 0 the ML potential is the true one');
  assert.ok(a.bridge >= 0.85 && a.bridge > a.mlip + 0.15, `in distribution: bridge ${a.bridge} vs ML ${a.mlip}`);
  assert.ok(b.bridge >= 0.8 && b.bridge > b.mlip + 0.4, `far guesses: bridge ${b.bridge} vs ML ${b.mlip}`);
  // 演示的三个预设：力算错了而桥对；不在规则里时桥也错；数据少时桥错，多了就对
  const right = (d, y) => M.pdist(M.bridgeSample(d, y).x, M.relaxTrue(y).x) < 0.03;
  assert.ok(right(data, [0.04, 0.08]) && M.pdist(M.relaxML([0.04, 0.08], 0.5).x, M.relaxTrue([0.04, 0.08]).x) > 0.03, 'preset seen');
  assert.ok(!right(data, [0.15, 0.69]), 'preset ood');
  assert.ok(!right(M.adsPairs(20, 7, 0.08), [0.06, 0.94]) && right(data, [0.06, 0.94]), 'preset few');
});

test('DBCata: the computed numbers in the table', () => {
  const it = D.items.find((i) => i.id === 'dbcata-adsorption'), v = Object.fromEntries(it.numbers.map((n) => [n[0].en, n[1]]));
  assert.equal(v['Error reduction'], `${(100 * (1 - 0.0352 / 0.1133)).toFixed(1)}%`);
  assert.equal(Math.round((100 * 30108) / 1e6), 3);
  assert.equal(Math.round((5 * 60 * 1000) / 15911), 19);
  assert.ok(it.code && /^https:\/\/github\.com\//.test(it.code[0]) && /GPL-3\.0/.test(it.code[1] + it.code[2]), 'code link with its licence');
});

// ── 快讯与书目 ────────────────────────────────────────────────────────────
test('briefs: newest first, both languages, every fact has a source, company claims marked as press', () => {
  const ids = new Set(D.items.map((i) => i.id));
  for (const b of D.briefs) {
    assert.match(b.id, /^[a-z0-9-]+$/); assert.ok(!ids.has(b.id), b.id); ids.add(b.id);
    assert.match(b.date, /^\d{4}-\d{2}-\d{2}$/); assert.ok(D.briefKinds[b.kind], `${b.id} kind`);
    bi(b.title, `${b.id}.title`); for (const [i, p] of b.text.entries()) bi(p, `${b.id}.text[${i}]`);
    assert.ok(b.facts.length, `${b.id} facts`);
    for (const [k, v, src, n] of b.facts) { bi(k, `${b.id} fact`); assert.ok(D.srcLabel[src], `${b.id} source`); if (typeof v !== 'string') bi(v, `${b.id} fact value`); if (n) bi(n, `${b.id} fact note`); }
    if (b.kind === 'industry') assert.ok(b.facts.every((f) => f[2] === 'press') && b.links.length, `${b.id}: company numbers are press-release numbers and the release is linked`);
    if (b.kind !== 'industry') { assert.ok(refIds.has(b.ref), `${b.id} ref`); assert.ok(b.facts.some((f) => f[2] === 'paper')); }
    for (const [u] of b.links) assert.match(u, /^https:\/\//);
    for (const k of b.related) { const s = D.site[k]; assert.ok(s, `${b.id} related ${k}`); assert.ok(existsSync(new URL(s[0].split('#')[0], new URL('../public/news/', import.meta.url))), `link target exists: ${s[0]}`); }
  }
  const dates = [...D.briefs].map((b) => b.date); assert.deepEqual(dates, [...dates].sort().reverse());
  assert.match(read('index.html'), /id="nw-briefs"/);
});

// ── 钯笼：Eyring 换算 ─────────────────────────────────────────────────────
test('cage catalysis: RT ln 10, four orders of magnitude and the 0.4 kcal/mol error', () => {
  close(M.perDecade(), 1.3642, 1e-4, 'RT ln 10 at 298.15 K');
  close(M.rateRatio(M.ddgFromRatio(1e4)), 1e4, 1e-6, 'round trip');
  close(M.ddgFromRatio(1e4), 5.457, 1e-3, '10⁴ is 5.46 kcal/mol');
  close(M.rateRatio(0.4), 1.964, 1e-3, '0.4 kcal/mol is about a factor of two');
  const it = D.items.find((i) => i.id === 'pd-cage-catalysis'), v = Object.fromEntries(it.numbers.map((n) => [n[0].en, n[1]]));
  assert.equal(v['Matching spread in ΔG‡'].en, `≥ ${(4 * M.perDecade()).toFixed(1)} kcal/mol`);
  assert.match(v['0.4 kcal/mol as a rate factor'].en, new RegExp(`${Math.round(M.rateRatio(0.4))}×`));
  assert.ok(it.related.includes('catdata'), 'links to the Artificial Catalysts chapter on the same paper');
});

// ── ILMlip：吞吐量和时间 ──────────────────────────────────────────────────
test('ILMlip: wall-time arithmetic and the paper’s ratios', () => {
  const S = M.MLIPS.find((x) => x.id === 's'), mace = M.MLIPS.find((x) => x.id === 'mace'), nep = M.MLIPS.find((x) => x.id === 'nep'), dpa = M.MLIPS.find((x) => x.id === 'dpa');
  close(M.secPerNs(S.tp, 1e4, 1), 862.07, 0.01, '1 ns of 10⁴ atoms');
  assert.ok(M.secPerNs(S.tp, 1e4, 1) < 15 * 60, 'paper: less than 15 minutes');
  close(M.nsPerDay(S.tp, 1e4, 1) * M.secPerNs(S.tp, 1e4, 1), 86400, 1e-6, 'ns/day and s/ns are reciprocal');
  close(M.secPerNs(S.tp, 1e4, 2), M.secPerNs(S.tp, 1e4, 1) / 2, 1e-9, 'doubling the time step halves the time');
  close(S.tp / mace.tp, 920, 5, 'S vs MACE-OMAT-0 ≈ 920×');
  close(S.tp / nep.tp, 5.3, 0.05, 'S vs NEP89'); close(S.tp / dpa.tp, 3.1, 0.05, 'S vs DPA-4.1C');
  const it = D.items.find((i) => i.id === 'ilmlip'), v = Object.fromEntries(it.numbers.map((n) => [n[0].en, n[1]]));
  assert.equal(v['XXL behind the leader'], (0.935 - M.MLIPS.find((x) => x.id === 'xxl').f1).toFixed(3));
  assert.equal(v['1 ns of this cell (1 fs steps)'].en, `about ${(M.secPerNs(S.tp, 1e4, 1) / 60).toFixed(1)} min`);
  assert.ok(M.MLIPS.filter((x) => x.ours).every((x, i, a) => !i || x.f1 > a[i - 1].f1), 'F1 grows with size');
  assert.match(D.refs.find((r) => r.id === it.paper).journal, /preprint/i, 'labelled as a preprint');
});

// ── CheMeleon：描述符预训练的玩具 ─────────────────────────────────────────
test('pretraining toy: ridge regression is exact, pretraining wins on small data, cliffs leave a floor', () => {
  const X = [[1, 0], [0, 1], [1, 1], [2, 1], [0, 3]], y = X.map(([a, b]) => 2 + 3 * a - b);
  const [f] = M.ridge(X, [y], 0); for (const x of X) close(f(x), 2 + 3 * x[0] - x[1], 1e-9, 'ridge with λ = 0 recovers a linear law');
  const A = [[4, 1, 0], [1, 3, 1], [0, 1, 2]], xs = M.cholSolve(A, [1, 2, 3]); A.forEach((r, i) => close(r.reduce((s, v, j) => s + v * xs[j], 0), [1, 2, 3][i], 1e-12, 'Cholesky'));
  const w = M.ptWorld(11), x = w.mol(); assert.equal(w.desc(x).length, 6);
  const x2 = x.slice(); x2[0] += 1; assert.deepEqual(w.desc(x2), w.desc(x), 'descriptors are blind to x₀');
  const sm = M.ptCurve({ kind: 'smooth' }), cl = M.ptCurve({ kind: 'cliff' }), i20 = sm.Ns.indexOf(20), last = sm.Ns.length - 1;
  assert.ok(sm.preRmse < 0.15, `pretraining learns the descriptors (${sm.preRmse})`);
  assert.ok(sm.pretrained[i20] < 0.6 * sm.scratch[i20], `smooth, N = 20: pretrained ${sm.pretrained[i20]} vs scratch ${sm.scratch[i20]}`);
  assert.ok(sm.desc.every((v, i) => v <= sm.pretrained[i] + 1e-9), 'exact descriptors are the ceiling');
  assert.ok(cl.pretrained[last] > 0.7 && cl.scratch[last] < 0.6 * cl.pretrained[last], `cliff: floor ${cl.pretrained[last]} vs scratch ${cl.scratch[last]}`);
  const again = M.ptCurve({ kind: 'smooth' }); assert.deepEqual(again.pretrained, sm.pretrained, 'same seed, same curve');
});

// ── 诺贝尔奖一条：Kagan 的 ML₂ 模型和不对称自催化 ─────────────────────────
test('ML₂ model: β solves the mass balance, and the closed forms and limits hold', () => {
  // independent route: ligand total 1 (R = (1+e)/2, S = (1−e)/2), metal 1/2, bisect z = [RS] in z² = K·[RR][SS]
  const solve = (e, K) => { let lo = 0, hi = (1 - e) / 2; for (let i = 0; i < 200; i++) { const z = (lo + hi) / 2, x = ((1 + e) / 2 - z) / 2, y = ((1 - e) / 2 - z) / 2; if (z * z < K * x * y) lo = z; else hi = z; } const z = (lo + hi) / 2; return z / (0.5 - z); };
  for (const K of [0.1, 1, 4, 30, 1000]) for (const e of [0.02, 0.3, 0.5, 0.9]) close(M.ml2Beta(e, K), solve(e, K), 1e-9, `β at K = ${K}, e = ${e}`);
  for (const e of [0.05, 0.5, 0.95]) {
    close(M.ml2Beta(e, 4), (1 - e * e) / (1 + e * e), 1e-12, 'random pairing: β = (1 − e²)/(1 + e²)');
    close(M.ml2Ee(e, { K: 4, g: 0 }), (2 * e) / (1 + e * e), 1e-12, 'and ee = 2e/(1 + e²) when the mixed complex is idle');
    close(M.ml2Ee(e, { K: 17, g: 1, eemax: 0.93 }), 0.93 * e, 1e-12, 'g = 1 gives the straight line for any K');
    assert.ok(M.ml2Ee(e, { g: 0.2 }) > e && M.ml2Ee(e, { g: 4 }) < e, 'above the line for g < 1, below it for g > 1');
    close(M.ml2Ee(e, { K: 1e12, g: 0 }), 1, 1e-5, 'perfect sorting: pure product from any excess');
    close(M.ml2Rate(e, { K: 1e12, g: 0 }), e, 1e-5, 'at the price of a rate that falls with the excess');
  }
  close(M.ml2Rate(1, { K: 4, g: 0 }), 1, 1e-12, 'pure ligand sets the rate scale');
  for (const K of [0.1, 0.3, 1, 4, 30, 1000]) assert.ok(M.ml2Beta(1, K) >= 0, `no negative β for pure ligand, K = ${K}`);
});

test('asymmetric autocatalysis: closed form, an explicit rate-equation run, and pure erosion', () => {
  // K = 4, g = 0, ee_max = 1: e/(1 − e²) = n·e₀/(1 − e₀²)
  for (const [e0, n] of [[0.05, 6], [0.3, 40], [5e-7, 60]]) { const e = M.autoRun(e0, n).end; close(e / (1 - e * e) / ((n * e0) / (1 - e0 * e0)), 1, 1e-6, `closed form from ${e0}, × ${n}`); }
  // independent: integrate aldehyde A and the two alcohols R, S in time (rate k·A·(xRR + xSS + g·xRS)); only the growth of the pool matters
  const kinetics = (e0, n, { K, g, eemax }) => {
    let R = (1 + e0) / 2, S = (1 - e0) / 2, A = n - 1; const dt = 2e-3;
    for (let i = 0; i < 4e6 && A > 1e-9 * n; i++) {
      const T = R + S, e = (R - S) / T, b = M.ml2Beta(e, K), v = Math.min(A / dt, 0.4 * A * T * ((1 + g * b) / (1 + b)) / n), f = (eemax * e * (1 + b)) / (1 + g * b);
      R += (dt * v * (1 + f)) / 2; S += (dt * v * (1 - f)) / 2; A -= dt * v;
    }
    return (R - S) / (R + S);
  };
  for (const [e0, n, o] of [[0.05, 6, { K: 4, g: 0, eemax: 0.92 }], [0.02, 12, { K: 16, g: 0.2, eemax: 0.98 }]]) close(M.autoRun(e0, n, o).end, kinetics(e0, n, o), 2e-3, 'pool growth model against the rate equations');
  close(M.autoRun(0.4, 30, { K: 4, g: 1, eemax: 0.9 }).end, 0.4 * 30 ** (0.9 - 1), 1e-9, 'g = 1: no amplification, ee erodes as n^(ee_max − 1)');
  for (const o of [{ K: 4 }, { K: 16 }, { K: 4, g: 0.5, eemax: 0.95 }]) close(Math.log(M.autoRun(1e-9, 20, o).end / 1e-9) / Math.log(20), M.autoExp(o), 1e-6, 'a tiny ee grows as n^p');
  const r = M.autoRun(0.05, 6, { K: 4, eemax: 0.92 }); close((0.05 + 5 * r.made) / 6, r.end, 1e-12, 'pool = old catalyst + newly made alcohol');
  // the experiment (55 %, 87 %) lies between random pairing and K = 16, as the demo's note says
  const at = (K) => M.autoRuns(0.05, 6, 2, { K, eemax: 0.92 }).map((x) => x.made);
  assert.ok(at(4)[0] < 0.3 && at(16)[0] > 0.6); close(at(12)[0], 0.55, 0.03, 'K = 12, run 1'); close(at(12)[1], 0.87, 0.04, 'K = 12, run 2');
  assert.ok(M.autoRuns(5e-7, 60, 3, { K: 16 })[2].made > 0.995, '0.00005 % ee passes 99.5 % in three runs at K = 16');
  assert.ok(M.autoRuns(5e-7, 60, 3, { K: 4 })[2].made < 0.2, 'but not with random pairing');
  // the note of the demo: K = 16 leaves run 1 at about 0.2 %, and the measured 57 % needs K of about 60
  close(M.autoRuns(5e-7, 60, 1, { K: 16 })[0].made, 0.002, 0.0004, 'K = 16, run 1'); close(M.autoRuns(5e-7, 60, 1, { K: 60 })[0].made, 0.57, 0.02, 'K = 60, run 1');
  // chance: rms (R − S)/N of fair coin flips is 1/√N
  const rnd = M.rng(3); let s2 = 0; for (let k = 0; k < 2000; k++) { let d = 0; for (let i = 0; i < 100; i++) d += rnd() < 0.5 ? 1 : -1; s2 += (d / 100) ** 2; }
  close(Math.sqrt(s2 / 2000), M.chanceEe(100), 0.005, 'coin flips');
});

// ── 镧钪氢化物一条：Allen–Dynes、同位素、论文里的点 ──────────────────────────
test('hydrides: Allen–Dynes reproduces the paper’s table, the strong-coupling limit and the isotope law', () => {
  for (const c of M.HYD_CALC) { close(M.adTc(c.lam, c.wlog, 0.1), c.tc, 0.6, `${c.name}, column f₁f₂ = 1`); const f = M.adTc(c.lam, c.wlog, 0.1, true); assert.ok(f > c.tc && f < c.tcf && c.tcf < c.me, 'f₁ alone lies between the uncorrected and the f₁f₂ value'); }
  close(M.adTc(1e5, 1000, 0, true) / (1000 * Math.sqrt(1e5)), 0.1827, 0.006, 'λ → ∞: T_c → 0.183 ω√λ, the exact strong-coupling limit');
  assert.equal(M.adTc(0.1, 1000, 0.2), 0, 'repulsion wins: no superconductivity');
  for (const h of [0, 0.6, 1]) close(M.isoAlpha(300, 300 * M.isoScale(h)), h / 2, 1e-12, 'α = h/2');
  const { H, D: Dd } = M.HYD_PT.iso; assert.equal(M.isoAlpha(H, Dd).toFixed(2), '0.29'); assert.match(D.demos.hydridept.formula, /= 0\.29$/);
  close(272 * M.isoScale(1), 192.4, 0.1, 'full harmonic effect'); close(272 * M.isoScale(0.6), 221, 0.5, 'h = 0.6 gives the measured 222 K');
});

test('hydrides: the published points stay inside the ranges the papers state', () => {
  const P = M.HYD_PT, p = P.song.map((r) => r[1]), warm = P.song.map((r) => r[2]);
  assert.equal(Math.min(...p), 195); assert.equal(Math.round(Math.max(...p)), 268); assert.ok(Math.min(...warm) > 270, 'Song: onsets above 270 K at 195–268 GPa');
  const q = P.wu.map((r) => r[1]); assert.deepEqual([Math.min(...q), Math.max(...q)], [187, 272]); assert.ok(Math.max(...P.wu.map((r) => r[2])) > 270);
  assert.equal(Math.max(...P.du.map((r) => r[3])), 267); assert.equal(Math.max(...P.du.map((r) => r[5] || 0)), 243);
  for (const r of [...P.songLaH10, ...P.wuLaH10]) assert.ok(r[2] < 250, 'no control above 250 K');
  assert.equal(P.songLow.map((r) => r[0]).join(), 'S1,S2,S3'); for (const r of P.songLow) assert.ok(r[1] >= 183 && r[1] <= 195 && Math.abs(r[2] - 250) < 3, 'Song: the three La–Sc samples at 183–195 GPa reach only about 250 K');
  const gap = Math.max(...P.song.filter((r) => r[3]).map((r) => r[2] - r[3])), v = nums('lasch-superconductor');
  assert.equal(v['Largest gap between warming and cooling of one sample'], `${Math.round(gap)} K`);
  assert.equal(v['250 GPa in atmospheres'].en, `about ${((250 * M.ATM_PER_GPA) / 1e6).toFixed(2)} million`);
});

// ── 被更正的结论一条：电阻校正和波形 ──────────────────────────────────────
test('iR correction: the current inverts exactly, the wrong resistance fakes a lower Tafel slope', () => {
  // independent: with a = A/ln 10, i = (a/R)·W((i₀R/a)·e^{E/a}) (Lambert W, solved here by bisection)
  const W = (x) => { let lo = 0, hi = Math.max(1, Math.log(1 + x) + 1); for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (m * Math.exp(m) < x) lo = m; else hi = m; } return (lo + hi) / 2; };
  for (const [E, R] of [[180, 150], [300, 118], [500, 40]]) { const a = 88 / Math.LN10; close(M.tafelI(E, 88, 1e-4, R), (a / R) * W(((1e-4 * R) / a) * Math.exp(E / a)), 1e-10, 'Lambert W'); close(M.tafelE(M.tafelI(E, 88, 1e-4, R), 88, 1e-4, R), E, 1e-9, 'round trip'); }
  const fit = (dR) => M.fitTafel((i) => M.tafelE(i, 88, 1e-4, dR), 0.1, 0.4);
  close(fit(0), 88, 1e-9, 'right resistance: the true slope');
  // least squares of i = 10^x on [x₁, x₂]: slope = 12∫(x − x̄)10^x dx / L³, in closed form
  const x1 = -1, x2 = Math.log10(0.4), Lx = x2 - x1, ln = Math.LN10, F = (x) => 10 ** x * ((x - (x1 + x2) / 2) / ln - 1 / ln ** 2);
  close(fit(-32), 88 - (32 * 12 * (F(x2) - F(x1))) / Lx ** 3, 2e-3, 'fitted slope against the closed form');
  assert.equal(fit(-32).toFixed(1), '72.5', 'zero-field resistance on in-field data: 88 becomes 72.5 (the paper: 72)');
  close(M.slopeAt(0.3, 88, -32), 88 - ln * 0.3 * 32, 1e-12, 'local slope');
  assert.equal(nums('corrected-claims-2026')['Voltage drop saved by the field'], `${0.5 * 32} mV`);
});

test('consecutive reduction: a waveform that gates both steps alike cannot change the best yield', () => {
  for (const r of [0.05, 0.4, 2.5]) {
    // independent: integrate dA/dt = −sA, dB/dt = s(A − rB) under a square wave
    let A = 1, B = 0, best = 0, t = 0; const dt = 1e-4, f = 1.7, duty = 0.3;
    while (A > 1e-4 && t < 60) { const on = (t * f) % 1 < duty ? 1 : 0, k1 = A - r * B, a = A * (1 - (dt * on) / 2), b = B + (dt * on * k1) / 2; A -= dt * on * a; B += dt * on * (a - r * b); if (B > best) best = B; t += dt; }
    close(best, M.seqBest(r), 1e-4, `r = ${r}: best yield under a pulsed current`);
    close(M.seqB(M.seqTauBest(r), r), M.seqBest(r), 1e-12, 'r^{r/(1−r)}');
  }
  close(M.seqBest(1), Math.exp(-1), 1e-12, 'r = 1'); close(M.seqBest(1.0001), Math.exp(-1), 1e-4, 'continuous there');
  close(M.dutyTau(10, 2, 0.25), 2.5, 1e-12, 'a quarter of the time on'); close(M.dutyTau(0.6, 1, 0.5), 0.5, 1e-12, 'waiting'); assert.equal(M.dutyTau(3, 1, 1), 3);
});

// ── FeMoco 一条：自旋排法、行列式、量子资源 ───────────────────────────────
test('FeMoco: symmetry gives the paper’s 35 arrangements in 10 families, named as in its Supplementary Table 1', () => {
  const table = { BS1: '567', BS2: '234', BS3: '123 124 134', BS4: '257 356 467', BS5: '256 267 357 367 456 457', BS6: '156 157 167', BS7: '235 247 346', BS8: '236 237 245 246 345 347', BS9: '126 137 145', BS10: '125 127 135 136 146 147' };
  const iso = M.feIsomers(), v = nums('femoco-classical'); assert.equal(iso.all.length, 35); assert.equal(iso.fams.length, 10);
  for (const f of iso.fams) { assert.equal(f.members.join(' '), table[f.name], f.name); for (const m of f.members) assert.equal(iso.all.find((x) => x.key === m).anti, f.anti, 'symmetry-equivalent members have the same count'); }
  assert.equal(35 * 18 * 5 ** 3, 78750); assert.match(D.demos.fespins.formula, /78,750/);
  // of 12 sulfur-bridged pairs at most 9 can oppose (4 up, 3 down), and only BS7 reaches it
  const best = Math.max(...iso.all.map((x) => x.anti)); assert.equal(best, 9); assert.deepEqual([...new Set(iso.all.filter((x) => x.anti === best).map((x) => x.fam.name))], ['BS7']);
  for (const x of iso.all) assert.equal(M.feEnergy(x.down, Array(12).fill(1)), 12 - 2 * x.anti, 'equal couplings: energy counts neighbours');
  const w0 = M.feWinners(0), w1 = M.feWinners(1); assert.equal(w0.find((f) => f.name === 'BS7').share, 1); close(w1.reduce((s, f) => s + f.share, 0), 1, 1e-12, 'shares add up'); assert.ok(w1.find((f) => f.name === 'BS7').share < 0.7, 'unequal couplings: the rule fails often');
  // determinants: exact integers with BigInt
  const C = (n, k) => { let a = 1n; for (let i = 1; i <= k; i++) a = (a * BigInt(n - k + i)) / BigInt(i); return a; };
  const exact = C(76, 58) * C(76, 55); close(M.log10Dets(76, 58, 55), String(exact).length - 1 + Math.log10(Number(String(exact).slice(0, 15)) / 1e14), 1e-9, 'log₁₀ of the determinant count');
  assert.equal(58 + 55, 113); assert.equal((58 - 55) / 2, 1.5); assert.equal(v['Ways to place the electrons (number of determinants)'].en, `about ${(10 ** (M.log10Dets(76, 58, 55) % 1)).toFixed(1)} × 10³⁵`);
  assert.equal(v['Difference between the two extrapolated values'], `${((22140.4111 - 22140.4101) * 627.5).toFixed(1)} kcal/mol`);
  assert.equal(Math.round((2768994 * 0.04125) / 1e4), 11); assert.match(v['At cloud prices that would be'].en, /110,000/);
});

test('FeMoco: quantum resource estimates, their ratios and the gate-time conversion', () => {
  const q = (id, m) => M.QRES.find((d) => d.id === id && d.m === m), v = nums('femoco-classical');
  close(M.gateHours(q('sa', '76').tof, 31), 8.6, 0.01, '9.99 × 10⁸ Toffoli gates at 31 μs are the paper’s 8.6 hours');
  close(M.gateHours(q('sa', '54').tof, 31), 2.94, 0.01, 'and about 3 hours for the 54-orbital model (the paper: 2.7)');
  assert.equal(Math.round(q('trotter', '54').tof / q('sa', '54').tof / 1e4), 15); assert.match(v['The older 54-orbital model, fall in gates from 2017 to 2025'].en, /150,000/);
  close((105 * 60 * 1e6) / q('sa', '76').tof, 6.3, 0.05, 'to match 105 minutes');
  assert.ok(M.QRES.every((d) => (d.tof || d.pq) && ['54', '76'].includes(d.m) && d.y >= 2017 && d.y < 2027));
  assert.ok(M.QRES.filter((d) => d.pre).every((d) => ['dense', 'cat'].includes(d.id)), 'the two preprints are marked');
});

test('new stories: preprints labelled, dates and arithmetic on the page', () => {
  for (const id of ['semenok2026', 'kroell2026', 'low2026', 'koh2026']) assert.match(D.refs.find((r) => r.id === id).journal, /preprint/i, id);
  for (const b of D.briefs) if (b.kind === 'preprint') assert.match(D.refs.find((r) => r.id === b.ref).journal, /preprint/i, `${b.id} cites a preprint`);
  const n = nums('nobel-handedness');
  close(5e-7 * 2e6, 1, 1e-12, '0.00005 % of two million'); assert.match(n['What 0.00005% ee means'].en, /2 million/);
  assert.equal(n['Kagan’s model: ligand of 50% ee, mixed complex inactive'].en, `product of ${Math.round(100 * M.ml2Ee(0.5))}% ee`);
  assert.match(n['The price: rate with ligand of 10% ee'].en, new RegExp(`^${(100 * M.ml2Rate(0.1)).toFixed(1).replace('.', '\\.')}%`));
  const a = new Date('2021-10-01T00:00Z'), b = new Date('2026-10-01T00:00Z'), c = new Date('2026-10-26T00:00Z');
  assert.equal(b.getUTCFullYear() - a.getUTCFullYear(), 5); assert.equal((c - b) / 864e5, 25); assert.equal(nums('corrected-claims-2026')['From the 2021 paper to its correction'].en, '5 years 25 days');
  assert.match(D.items.find((i) => i.id === 'nobel-handedness').dek.en, /for the discovery of non-linear effects and autocatalysis in asymmetric organic synthesis/, 'the citation as nobelprize.org gives it');
  const fact = (id, k) => D.briefs.find((x) => x.id === id).facts.find((f) => f[0].en === k)[1];
  assert.equal(fact('platinum-steps', 'Effect of 0.2 eV on a desorption rate at 500 K').en, 'about 100-fold'); close(Math.exp(0.2 / (8.617333e-5 * 500)), 104, 0.5, 'exp(0.2 eV / k_BT)');
  assert.equal(fact('seaborgium-bond', 'Straight from the two ratios'), `${((8.314462 * 298 * Math.log(0.2 / 0.04)) / 1000).toFixed(1)} kJ/mol`);
  assert.ok(D.items.flatMap((i) => i.demos).every((k) => new RegExp(`(VIEWS\\.${k} = |^    ${k}: \\(\\) =>)`, 'm').test(read('news.js'))), 'every demo has a view');
  assert.ok(![...D.items, ...D.briefs].some((x) => JSON.stringify(x).includes('**')), 'no literal asterisks: the page has no bold markup');
});

// ── 十个势考水一条：偶极的指标、玩具链、成绩表 ─────────────────────────────
test('water: the dipole index gives the paper’s values, and the string of dipoles has the exact R', () => {
  // the dipole of a molecule with the paper's charges, worked out from coordinates
  const e = 4.803204, th = (105.5 * Math.PI) / 180, H1 = [0.974, 0], H2 = [0.974 * Math.cos(th), 0.974 * Math.sin(th)];
  close(M.waterMu(), 0.4238 * e * Math.hypot(H1[0] + H2[0], H1[1] + H2[1]), 1e-4, 'μ from coordinates'); close(M.waterMu(), 2.4, 1e-3, '2.40 D');
  close(M.waterMu(1, 109.47), 2.35, 2e-3, 'the rigid SPC/E molecule has 2.35 D');
  for (const [id, tol] of [['uma', 0.05], ['dpa4', 0.05], ['esen', 0.05], ['splice', 0.05], ['off24', 0.2]]) { const w = M.WATER.find((x) => x.id === id); close(M.dipoleEps(w.R, w.sr, w.sT), w.eps, tol, `${w.name} at its measured density and temperature`); }
  const mb = M.WATER_REF.mbpol; assert.equal(M.dipoleEps(mb.R, mb.sr, mb.sT).toFixed(0), '55', 'MB-pol: 55 from the uncentred R, as the note says; the paper has 47.6');
  assert.equal(nums('water-potentials')['The index if the molecules were independent'].en, `about ${M.dipoleEps(1).toFixed(1)}`); assert.equal(M.dipoleEps(0), 1, 'no fluctuation, no response');
  for (const u of [-0.6, 0, 0.45]) {
    let s = 0; for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) s += u ** Math.abs(i - j) / 24; close(M.chainR(u, 24), s, 1e-12, `R of 24 dipoles is the sum of u^|i−j|, u = ${u}`);
    close(M.chainR(u, 1e6), M.chainR(u), 1e-4, 'long strings'); close(M.chainU(M.chainR(u)), u, 1e-12, 'and back'); close(M.langevin(M.chainK(u)), u, 1e-9, 'u = coth K − 1/K');
    let r = 0, c = 0; const n = 2500; for (let k = 1; k <= n; k++) { const v = M.dipoleChain(u, 24, k), t = [0, 1, 2].map((i) => v.reduce((a, x) => a + x[i], 0)); if (k < 20) for (const x of v) close(Math.hypot(...x), 1, 1e-9, 'unit vectors'); r += (t[0] ** 2 + t[1] ** 2 + t[2] ** 2) / 24 / n; for (let i = 1; i < 24; i++) c += (v[i][0] * v[i - 1][0] + v[i][1] * v[i - 1][1] + v[i][2] * v[i - 1][2]) / 23 / n; }
    close(c, u, 0.01, `sampled neighbours, u = ${u}`); close(r, M.chainR(u, 24), 0.05 * M.chainR(u, 24) + 0.01, `sampled sum, u = ${u}`);
  }
  const ratio = M.dipoleEps(M.chainR(0.47)) / M.dipoleEps(0.22); assert.ok(ratio > 9 && ratio < 11, `“tenfold” in the text: ${ratio}`);
});

test('water: the examination table adds up, and every place named in the text follows from it', () => {
  const by = (id) => M.WATER.find((w) => w.id === id), v = nums('water-potentials'), it = D.items.find((i) => i.id === 'water-potentials');
  assert.equal(M.WATER.length, 10); assert.ok(M.WATER.every((w) => w.rho > M.WATER_REF.rho), 'all ten too dense');
  for (const w of M.WATER) {
    close(w.mb.reduce((a, b) => a + b, 0), w.tot, 0.021, `${w.name}: the body orders add up to the total`);
    assert.ok(Math.abs(w.tot) <= w.mae + 0.006 && w.mae <= w.sum + 0.006, `${w.name}: |mean| ≤ MAE ≤ sum of separate errors`);
  }
  for (const [k, t] of Object.entries(M.WATER_REF.teacher)) close(t.slice(0, 5).reduce((a, b) => a + b, 0), t[5], 0.021, `teacher ${k}`);
  // densities as the paper states them in per cent
  const pct = (w) => 100 * (w.rho / M.WATER_REF.rho - 1); for (const [id, p] of [['splice', 0.3], ['mhspice', 0.7], ['revpbe', 1.2], ['mhomol', 4.3], ['dpa4', 6.6], ['esen', 14.5]]) close(pct(by(id)), p, 0.1, id);
  for (const id of ['uma', 'orb', 'off24', 'polar']) assert.ok(pct(by(id)) > 7.8 && pct(by(id)) < 10.2, `${id}: 8–10 %`);
  assert.equal(v['The same as a percentage: UMA too dense by'], `${pct(by('uma')).toFixed(1)}%`); close(pct(by('mhomol')) - pct(by('mhspice')), 3.6, 0.05, 'the two heads of MACE-MH-1');
  assert.equal(v['Mean three-body error: ωB97M-V / eSEN / UMA / MACE-POLAR-1-M'], `${[M.WATER_REF.teacher.v[1], by('esen').mb[1], by('uma').mb[1], by('polar').mb[1]].map((x) => x.toFixed(2).replace('-', '−')).join(' / ')} kcal/mol`);
  assert.equal(v['DPA4 Air: error of the total / separate errors added without signs'], `${by('dpa4').mae} / ${by('dpa4').sum} kcal/mol`);
  const place = (id, k) => M.waterRank(k).findIndex((w) => w.id === id) + 1;
  assert.deepEqual([place('splice', 'rho'), place('splice', 'D'), place('off24', 'mae'), place('off24', 'eps')], [1, 10, 1, 10], 'first here, last there');
  assert.equal((1 - by('polar').t2 / M.WATER_REF.t2).toFixed(2), '0.18'); close(M.WATER_REF.D, 0.23, 1e-3, 'experimental diffusion at 25 °C');
  assert.equal((by('dpa4').mb[1] / M.WATER_REF.teacher.v[1]).toFixed(1), '3.9'); assert.equal((by('orb').mb[1] / M.WATER_REF.teacher.v[1]).toFixed(1), '2.5');
  assert.match(D.refs.find((r) => r.id === it.paper).journal, /preprint/i); assert.match(it.limits.map((l) => l.en).join(' '), /SPLICE-L was made by the authors/);
});

test('briefs on atomistic simulation: the arithmetic', () => {
  const fact = (id, k) => D.briefs.find((x) => x.id === id).facts.find((f) => f[0].en === k)[1], rate = (x) => M.rateRatio(x, 298.15);
  assert.equal(fact('palladium-potential', 'What that means for a rate at 25 °C').en, `a factor of about ${Math.round(rate(1))} to ${Math.round(rate(2))}`);
  assert.equal(fact('barriers-coupled-cluster', 'The same reactions: ωB97M-V'), `${(0.59 + 1.29).toFixed(2)} kcal/mol`); assert.equal(rate(0.59).toFixed(1), '2.7'); assert.ok(rate(1.88) > 20 && rate(1.88) < 25);
  assert.equal(Math.round((100 * 6058) / 6224), 97); assert.equal(((100 * 3446) / 4448).toFixed(1), '77.5');
  assert.equal(fact('stable-compounds-melted', 'Success rate: unfiltered / filtered by the three criteria'), `${Math.round(800 / 34)}% / ${Math.round(800 / 11)}%`); assert.equal(10 + 11 + 1 + 4, 34 - 8, 'the 26 failures by category');
  close(24.368199 / 99.005146, 0.25, 0.005, 'a quarter of the parameters'); close(3183 / 42, 76, 0.5, 'dozens of times faster');
  // titles of briefs name the finding instead of starting with a bare acronym or a version number
  for (const b of D.briefs) for (const t of [b.title.zh, b.title.en]) assert.ok(!/^[A-Z][A-Za-z]*[A-Z0-9]+[A-Za-z0-9]*[ ：:]/.test(t) || /^AI /.test(t), t);
});
