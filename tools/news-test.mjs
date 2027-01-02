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

// ── CADS36：论文的表、我们的重抽 ──────────────────────────────────────────
test('CADS36: the copied table reproduces every summary the paper prints', () => {
  // Supplementary Figs. S2 and S6: [MAE, standard deviation, MAPE, MAE without metals, normalised WTMAD-2, MAE layered, porous, ionic, metals]
  const S = {
    'PBE': [176, 128, 54, 166, 154, 100, 168, 217, 256],
    'RPBE': [313, 194, 94, 309, 277, 191, 270, 421, 350],
    'PBE-MBDNL': [58, 76, 16, 43, 49, 50, 24, 49, 176],
    'PBE-XDM': [63, 62, 20, 53, 54, 43, 48, 62, 145],
    'PBE-D4': [61, 71, 21, 49, 56, 52, 59, 41, 162],
    'PBE-D3(BJ)': [68, 70, 24, 57, 61, 55, 51, 61, 161],
    'PBE-D3(0)': [74, 62, 28, 65, 66, 56, 60, 74, 144],
    'PBE-rVV10': [90, 78, 32, 81, 86, 79, 97, 76, 160],
    'PBE-TS': [116, 112, 44, 112, 105, 76, 117, 136, 148],
    'B86bPBE-XDM': [61, 62, 20, 50, 52, 44, 40, 61, 149],
    'RPBE-D3(0)': [71, 59, 24, 62, 60, 46, 42, 84, 150],
    'revPBE-D3(0)': [76, 68, 27, 67, 63, 48, 45, 94, 142],
    'BEEF-vdW': [97, 87, 23, 92, 83, 59, 69, 130, 134],
    'PBEsol-D3(0)': [120, 116, 34, 102, 104, 101, 54, 125, 268],
    'optB86b-vdW': [105, 87, 38, 101, 107, 93, 147, 86, 138],
    'optMS-rVV10': [64, 74, 18, 55, 60, 62, 47, 54, 141],
    'LAK': [69, 70, 18, 65, 63, 57, 46, 81, 102],
    'r²SCAN-D4': [74, 71, 21, 62, 63, 49, 53, 77, 167],
    'r²SCAN': [74, 88, 24, 58, 67, 57, 76, 51, 202],
    'r²SCAN-D3(BJ)': [80, 72, 23, 69, 67, 50, 50, 94, 167],
    'B97M-D3(BJ)': [108, 86, 33, 103, 83, 42, 50, 178, 143],
    'MN15-L': [97, 74, 39, 96, 84, 52, 86, 136, 105],
    'HSE06-D3(0)': [55, 44, 18, 48, 46, 34, 32, 67, 113],
    'HSE06-MBDNL': [56, 60, 15, 46, 47, 42, 24, 60, 140],
    'HSE06-D4': [64, 51, 19, 56, 55, 38, 57, 71, 126],
    'B86bPBE-25-XDM': [70, 61, 20, 65, 56, 33, 43, 100, 114],
    'HSE06-D3(BJ)': [88, 70, 27, 84, 73, 41, 65, 127, 125],
    'PBE0-D3(0)': [89, 65, 29, 86, 75, 51, 61, 126, 113],
    'B3LYP-D3(0)': [91, 71, 31, 93, 80, 56, 69, 134, 72],
    'ωB97M-D3(BJ)': [null, null, null, 68, null, 48, 41, 98, null],
    'ωB97X-D3(BJ)': [null, null, null, 102, null, 64, 50, 158, null],
    'B86bPBE-50-XDM': [null, null, null, 115, null, 64, 47, 188, null],
  };
  // last columns of Figs. 3–6: MAPE for layered, porous, ionic, metals
  const P = {
    'PBE': [54, 65, 47, 58],
    'RPBE': [96, 104, 90, 82],
    'PBE-MBDNL': [17, 18, 10, 32],
    'PBE-XDM': [15, 23, 20, 28],
    'PBE-D4': [20, 33, 11, 36],
    'PBE-D3(BJ)': [21, 29, 20, 37],
    'PBE-D3(0)': [22, 38, 24, 38],
    'PBE-rVV10': [30, 46, 23, 41],
    'PBE-TS': [34, 55, 49, 40],
    'B86bPBE-XDM': [16, 23, 17, 38],
    'RPBE-D3(0)': [21, 28, 22, 35],
    'revPBE-D3(0)': [22, 24, 29, 42],
    'BEEF-vdW': [17, 47, 19, 16],
    'PBEsol-D3(0)': [32, 28, 34, 55],
    'optB86b-vdW': [35, 67, 25, 37],
    'optMS-rVV10': [22, 21, 12, 29],
    'LAK': [19, 24, 13, 17],
    'r²SCAN-D4': [18, 23, 18, 35],
    'r²SCAN': [27, 32, 13, 40],
    'r²SCAN-D3(BJ)': [19, 22, 24, 35],
    'B97M-D3(BJ)': [23, 28, 43, 36],
    'MN15-L': [25, 57, 41, 41],
    'HSE06-D3(0)': [13, 26, 17, 22],
    'HSE06-MBDNL': [15, 17, 11, 23],
    'HSE06-D4': [14, 29, 14, 28],
    'B86bPBE-25-XDM': [11, 20, 24, 28],
    'HSE06-D3(BJ)': [16, 30, 33, 34],
    'PBE0-D3(0)': [19, 35, 32, 36],
    'B3LYP-D3(0)': [23, 30, 36, 34],
    'ωB97M-D3(BJ)': [17, 25, 24, null],
    'ωB97X-D3(BJ)': [22, 28, 37, null],
    'B86bPBE-50-XDM': [17, 18, 38, null],
  };
  assert.equal(M.CADS.length, 32); assert.equal(M.CADS_SYS.length, 36);
  assert.deepEqual([...M.CADS_N], [11, 7, 14, 4]);
  assert.deepEqual([...M.CADS.map((f) => f.id)].sort(), Object.keys(S).sort());
  close(M.cadsRefMean(), 525, 0.5, 'mean reference adsorption energy');
  const errs = M.CADS_SYS.map((s) => s[4]).filter((e) => e != null);
  assert.equal(errs.length, 28, 'eight references without an error bar'); assert.equal(Math.min(...errs), 2); assert.equal(Math.max(...errs), 50);
  for (const f of M.CADS) {
    assert.equal(f.e.length, 36, f.id);
    const s = S[f.id], full = !f.d.includes(null), say = (v, want, what) => { if (want == null) assert.equal(v, null, `${f.id} ${what}`); else close(v, want, 0.6, `${f.id} ${what}`); };
    for (const k of [0, 1, 2, 3]) { say(M.cadsScore(f, 'mae', k), s[5 + k], `MAE of class ${k}`); say(M.cadsScore(f, 'w', k), s[5 + k], 'weighted = plain within one class'); say(M.cadsScore(f, 'mape', k), P[f.id][k], `MAPE of class ${k}`); }
    say(M.cadsScore(f, 'mae'), s[0], 'MAE'); say(M.cadsScore(f, 'mape'), s[2], 'MAPE'); say(M.cadsScore(f, 'w'), s[4], 'weighted error');
    const a = f.d.map((v) => (v == null ? null : Math.abs(v)));
    close(a.slice(0, 32).reduce((x, y) => x + y, 0) / 32, s[3], 0.6, `${f.id} MAE without metals`);
    if (full) { const m = a.reduce((x, y) => x + y, 0) / 36; close(Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / 35), s[1], 0.6, `${f.id} standard deviation`); }
  }
});

test('CADS36: places, misses and the numbers printed in the story', () => {
  const f = (id) => M.CADS.find((x) => x.id === id), mae = (id, k) => M.cadsScore(f(id), 'mae', k), r0 = (v) => Math.round(v), w = M.cadsRank('w'), place = (id) => w.findIndex((x) => x.id === id) + 1;
  const n = nums('adsorption-functional-benchmark'), it = D.items.find((i) => i.id === 'adsorption-functional-benchmark'), five = ['HSE06-D3(0)', 'HSE06-MBDNL', 'PBE-MBDNL', 'B86bPBE-XDM', 'PBE-XDM'];
  assert.equal(w.length, 29); assert.deepEqual([...w.slice(0, 5).map((x) => x.id)], five);
  assert.deepEqual([...w.slice(0, 5).map((x) => r0(x.v))], [46, 47, 49, 52, 54]);
  assert.deepEqual([place('RPBE-D3(0)'), place('optMS-rVV10'), place('BEEF-vdW'), place('RPBE')], [9, 10, 21, 29], 'places the paper states');
  assert.equal(n['The paper’s first five, plain mean error'], five.map((id) => `${id} ${r0(mae(id))}`).join(', ') + ' meV');
  assert.ok(mae('PBE-D4') < mae('PBE-XDM') && r0(mae('PBE-D4')) === 61);
  assert.equal(n['Mean error of PBE-MBDNL above that of HSE06-D3(0)'], `${(mae('PBE-MBDNL') - mae('HSE06-D3(0)')).toFixed(1)} meV`);
  close(mae('PBE-MBDNL'), 58.2, 0.05, '58.2'); close(mae('HSE06-D3(0)'), 55.2, 0.05, '55.2');
  assert.equal(n['Before and after adding the D3(0) dispersion correction: PBE / RPBE'], `${r0(mae('PBE'))} → ${r0(mae('PBE-D3(0)'))} / ${r0(mae('RPBE'))} → ${r0(mae('RPBE-D3(0)'))} meV`);
  const abs = (id) => f(id).d.map(Math.abs), within = (id) => abs(id).filter((v) => v <= 43.36).length;
  assert.equal(n['Systems within 43 meV (1 kcal/mol): PBE-MBDNL / HSE06-D3(0)'].en, `${within('PBE-MBDNL')} / ${within('HSE06-D3(0)')} (of 36)`);
  assert.equal(n['Largest single miss: PBE-MBDNL / HSE06-D3(0)'], `${Math.max(...abs('PBE-MBDNL'))} / ${Math.max(...abs('HSE06-D3(0)'))} meV`);
  const at = (id) => { const d = f(id).d, i = abs(id).indexOf(Math.max(...abs(id))); return [M.CADS_SYS[i][0], M.CADS_SYS[i][1], Math.sign(d[i])]; };
  assert.deepEqual(at('PBE-MBDNL'), ['cu', 'CO', -1]); assert.deepEqual(at('HSE06-D3(0)'), ['au', 'C₆H₆', 1]);
  const ranked = [...M.CADS].filter((x) => !x.d.includes(null)); assert.equal(ranked.map((x) => [Math.max(...x.d.map(Math.abs)), x.id]).sort((a, b) => a[0] - b[0])[0][1], 'HSE06-D3(0)', 'smallest worst miss');
  assert.deepEqual(['PBE-MBDNL', 'HSE06-D3(0)'].map((id) => abs(id).filter((v) => v > 100).length), [4, 4], 'misses above 100 meV'); assert.equal(Math.max(...abs('HSE06-MBDNL')), 261, 'worst miss of HSE06-MBDNL');
  assert.deepEqual(['r²SCAN', 'LAK'].map((id) => r0(mae(id))), [74, 69], 'meta-GGAs without a correction'); assert.equal(place('LAK'), 12);
  assert.equal(n['Smallest mean error by class: layered / porous / ionic / metals'], [0, 1, 2, 3].map((k) => r0(M.cadsRank('mae', k)[0].v)).join(' / ') + ' meV');
  assert.deepEqual([0, 1, 2, 3].map((k) => M.cadsRank('mae', k)[0].id), ['B86bPBE-25-XDM', 'PBE-MBDNL', 'PBE-D4', 'B3LYP-D3(0)']);
  assert.deepEqual([mae('HSE06-MBDNL', 1), mae('PBE-MBDNL', 2), mae('HSE06-D3(0)', 0), mae('PBE-XDM', 0)].map(r0), [24, 49, 34, 43], 'the advice by surface');
  // the ladder: best of each rung by the plain mean, the two poor hybrids and the GGAs that beat them
  const m = M.cadsRank('mae').filter((x) => ranked.some((y) => y.id === x.id)), best = (g) => m.find((x) => x.rung === g);
  assert.deepEqual([1, 2, 3].map((g) => r0(best(g).v)), [58, 64, 55]); assert.deepEqual(['PBE0-D3(0)', 'B3LYP-D3(0)'].map((id) => r0(mae(id))), [89, 91]);
  assert.equal(m.filter((x) => x.rung === 1 && x.v < mae('PBE0-D3(0)')).length, 8);
  assert.equal(M.CADS.filter((x) => /^PBE-/.test(x.id)).length, 7, 'seven corrections on PBE'); assert.deepEqual(['PBE-MBDNL', 'PBE-D4', 'PBE-XDM', 'PBE-TS'].map((id) => r0(mae(id))), [58, 61, 63, 116]);
  assert.equal(r0(mae('B97M-D3(BJ)')), 108); assert.equal(r0(M.cadsScore(f('BEEF-vdW'), 'mape', 3)), 16); assert.equal(M.cadsRank('mape', 3)[0].id, 'BEEF-vdW');
  assert.ok(f('PBE').e.some((v) => v > 0), 'without dispersion some molecules are repelled');
  // CO on copper with the other Monte Carlo reference, −650
  assert.equal(f('HSE06-D3(0)').e[34], -658); assert.equal(f('PBE-MBDNL').e[34] + 650, -300);
  // 55 meV at 25 °C
  const kT = 8.617333262e-2 * 298.15; close(kT, 25.7, 0.05, 'kT'); assert.equal(n['Change in the equilibrium constant at 25 °C for 55 meV'].en, `${Math.exp(55 / kT).toFixed(1)}-fold`); close(55 / 43.36, 1.3, 0.05, 'kcal/mol');
  assert.match(D.refs.find((r) => r.id === it.paper).journal, /preprint, not peer-reviewed/);
});

test('CADS36: the redrawing has the exact mean and spread, and gives the shares in the text', () => {
  const f = (id) => M.CADS.find((x) => x.id === id), A = 'HSE06-D3(0)', n = nums('adsorption-functional-benchmark'), pc = (v) => `${Math.round(100 * v)}%`;
  for (const kind of ['w', 'mae']) {
    const B = M.cadsBoot(kind), u = M.cadsUnit(kind), b = 'PBE-MBDNL', p = M.cadsPair(B, A, b);
    // drawing N_k of N_k with replacement: Var = Σ_k N_k · mean over the class of (u·d − its mean)²
    const x = f(A).d.map((v, i) => u[i] * (Math.abs(v) - Math.abs(f(b).d[i]))); let va = 0;
    for (const k of [0, 1, 2, 3]) { const c = x.filter((_, i) => M.CADS_SYS[i][2] === k), m = c.reduce((s, v) => s + v, 0) / c.length; va += c.reduce((s, v) => s + (v - m) ** 2, 0); }
    const mean = M.cadsScore(f(A), kind) - M.cadsScore(f(b), kind), sd = Math.sqrt(va), got = Math.sqrt(p.d.reduce((s, v) => s + (v - p.mean) ** 2, 0) / B.n);
    close(p.mean, mean, (4 * sd) / Math.sqrt(B.n), `${kind}: mean of the difference`); close(got, sd, 0.05 * sd, `${kind}: spread of the difference`);
    if (kind === 'w') {
      const top = M.cadsRank('w').slice(0, 5).map((q) => q.id), R = M.cadsRanks(B, top), last = M.cadsRank('w').slice(-10).map((q) => q.id);
      assert.equal(n['PBE-MBDNL beats HSE06-D3(0) when the systems are redrawn'], pc(1 - p.ahead)); assert.equal(pc(1 - p.ahead), '28%');
      assert.equal(n['After redrawing, the first five are the same five'], pc(R.same5)); assert.equal(pc(R.same5), '17%');
      assert.deepEqual([Math.round(p.lo), Math.round(p.hi)], [-15, 8]);
      for (const id of last) assert.ok(R.rows[id].five < 0.01, `${id} hardly ever reaches the first five`);
      assert.deepEqual([...M.cadsRank('w').slice(1).map((q) => q.id)].filter((id) => 1 - M.cadsPair(B, A, id).ahead >= 0.05).sort(), ['B86bPBE-XDM', 'HSE06-MBDNL', 'PBE-D4', 'PBE-MBDNL', 'PBE-XDM']);
      close(M.CADS_W.reduce((s, v) => s + v, 0), 1, 1e-12, 'weights add up to 1');
    }
  }
  // shaken references: the same draws, only more spread
  const calm = M.cadsPair(M.cadsBoot('w', { n: 1500 }), A, 'RPBE'), shaken = M.cadsPair(M.cadsBoot('w', { n: 1500, noise: true }), A, 'RPBE');
  assert.equal(calm.ahead, 1); assert.equal(shaken.ahead, 1); close(shaken.mean, calm.mean, 15, 'shaking hardly moves a large gap');
});

test('briefs of December 2026 (experiments): the arithmetic', () => {
  const brief = (id) => D.briefs.find((x) => x.id === id), fact = (id, k) => { const f = brief(id).facts.find((x) => x[0].en === k); assert.ok(f, `${id}: ${k}`); return f[1]; }, both = (v, re) => { assert.match(v.zh, re); assert.match(v.en, re); };
  // 对映体过量：比例和自由能差
  const er = (1 + 0.51) / (1 - 0.51); assert.equal(er.toFixed(2), '3.08'); both(fact('spin-selected-enantiomers', '51% ee as a ratio of the two hands'), /3 : 1/);
  both(fact('spin-selected-enantiomers', 'If single-molecule adsorption energies alone made that ratio'), new RegExp(`${M.ddgFromRatio(er).toFixed(1).replace('.', '\\.')} kcal/mol`)); close(M.rateRatio(0.667), er, 0.01, 'round trip');
  // 镍氧化物：气压，起点和归零之间
  assert.equal(Math.round((68.2 * M.ATM_PER_GPA) / 1e4), 67); both(fact('nickelates-116k', '68.2 GPa in atmospheres'), /67/); assert.equal(Math.round(M.ATM_PER_GPA), 9869);
  assert.ok(116.5 - 3.1 > 100, 'more than a hundred degrees between onset and zero'); assert.equal(fact('nickelates-116k', 'La₄Ni₃O₈: resistance starts to fall (68.2 GPa) / reaches zero (67.1 GPa)'), '116.5 K / 3.1 K'); assert.match(D.refs.find((r) => r.id === brief('nickelates-116k').ref).journal, /preprint/i);
  // 水合电子：倍数和剂量率
  assert.deepEqual([35 / 0.3, 173 / 0.3].map((x) => Math.round(x / 10) * 10), [120, 580]); both(fact('hydrated-electron-proton-flash', 'Against the usual 0.3 ps'), /120.*580/);
  assert.equal(1e10 / 40, 2.5e8); assert.equal(1e13 / 40, 2.5e11); both(fact('hydrated-electron-proton-flash', 'Dose rate as a multiple of the FLASH threshold'), /2\.5 × 10⁸.*2\.5 × 10¹¹/);
  close((10e-9) ** 2 / (4 * 1.43e-7) * 1e12, 170, 10, 'heat spreads over 10 nm in r²/4D ≈ 170 ps (thermal diffusivity of water 1.43 × 10⁻⁷ m²/s)');
  // 电子衍射：表 1 的厚度换算成微米，残差的范围
  assert.equal(fact('electron-diffraction-charge-density', 'Crystal thickness (from the fit)'), `${[2646.55, 2217.54, 3099.52].map((x) => (x / 1e4).toFixed(2)).join(' / ')} μm`);
  const range = (a) => `${Math.min(...a).toFixed(2)}–${Math.max(...a).toFixed(2)}%`; assert.equal(fact('electron-diffraction-charge-density', 'Residual of the fit, MR₁: new model / spherical atoms'), `${range([5.41, 5.43, 3.5])} / ${range([6.15, 6.61, 4.68])}`);
  // 铜上的 CO：晶胞换算成覆盖度
  both(fact('co-coverage-copper', 'One CO in a 3 × 3 / 2 × 2 surface cell'), new RegExp(`${(1 / 9).toFixed(2)} / ${(1 / 4).toFixed(2)}`)); assert.ok(0.25 / 0.1 > 2 && 0.1 / 0.05 === 2);
  // 萤火虫：波长换成能量
  const eV = (nm) => 1239.842 / nm, enol = eV(550) - eV(550 + 14), keto = eV(580) - eV(580 + 19); assert.equal(fact('firefly-one-water', 'The same shifts as energies'), `${enol.toFixed(2)} / ${keto.toFixed(2)} eV`);
  assert.equal(fact('firefly-one-water', 'Which would put the peaks near'), `${Math.round(1239.842 / (eV(564) + 0.26))} / ${Math.round(1239.842 / (eV(599) + 0.22))} nm`); assert.ok(eV(640) < eV(599), 'bulk water: redder than the bare ion');
  // 甲醇：水的分压；位点数（0.22 单层锌，三个一组，Cu(111) 每 cm² 1.77 × 10¹⁵ 个原子）给出预印本的 1.29 × 10¹⁴
  close((100 * 15) / 5000, 0.3, 1e-12, '15 mbar in 5 bar'); close((0.22 * 4) / (Math.sqrt(3) * 3.615e-8 ** 2) / 3 / 1e14, 1.29, 0.02, 'sites per cm²');
  // 吡啶：10 : 1 的能垒差
  assert.equal(fact('pyridine-photo-isomerisation', 'Difference in barriers needed for a 10 : 1 product ratio'), `${M.perDecade().toFixed(1)} kcal/mol`);
  // 只读到摘要的，正文要说明
  for (const id of ['spin-selected-enantiomers', 'copper-xenon-crystal', 'co-coverage-copper', 'firefly-one-water', 'zn3oh3-cu-methanol', 'pyridine-photo-isomerisation']) { const t = brief(id).text; assert.match(t.map((p) => p.zh).join(''), /只读到(了)?摘要/, id); assert.match(t.map((p) => p.en).join(' '), /read only the abstract/, id); }
});

test('briefs of December 2026 (quantum, potentials, crystals, solar cells, antibodies): the arithmetic', () => {
  const brief = (id) => D.briefs.find((x) => x.id === id), fact = (id, k) => { const f = brief(id).facts.find((x) => x[0].en === k); assert.ok(f, `${id}: ${k}`); return f[1]; }, both = (v, re) => { assert.match(v.zh, re); assert.match(v.en, re); };
  const zh = (id) => brief(id).text.map((p) => p.zh).join(''), en = (id) => brief(id).text.map((p) => p.en).join(' '), HA = 627.5095;
  const ids = ['machine-checked-femoco-circuit', 'hip-hessians', 'packing-beats-generation', 'opv-effective-voltage-plot', 'antibody-design-benchmark', 'warfarin-p450-benchmark', 'sampled-quantum-chemistry-controls', 'mattergen2'];
  for (const id of ids) { assert.match(D.refs.find((r) => r.id === brief(id).ref).journal, /preprint, not peer-reviewed/, id); assert.match(zh(id), /未经评审/, id); assert.match(en(id), /[Nn](ot|either paper is) peer-reviewed/, id); }
  // FeMoco 线路：T 门数、供应时间和比特数的比例（论文表 1、表 2）
  const T0 = 2746525654, T1 = 2498773056; assert.equal(fact('machine-checked-femoco-circuit', 'Fewer T gates than the authors’ own starting circuit'), `${(100 * (1 - T1 / T0)).toFixed(2)}%`);
  both(fact('machine-checked-femoco-circuit', 'Cheapest verified circuit'), new RegExp(T1.toLocaleString('en-US'))); assert.deepEqual([T0, T1].map((x) => (x / 1e8).toFixed(1)), ['27.5', '25.0']);
  close(1 - 6.454 / 8.708, 0.259, 5e-4, '25.9 % less supply time'); close(1 - (6.454 * 2.332) / (8.708 * 4.372), 0.605, 5e-4, '60.5 % less space-time volume'); assert.equal((HA / 1000).toFixed(2), '0.63', '1 millihartree in kcal/mol'); close(1 - 6.454 / 7.815, 0.174, 5e-4, '17.4 % less than Fu and Shang');
  // Hessian：3N × 3N
  assert.equal(3 * 350, 1050); assert.equal((1050 ** 2 / 1e6).toFixed(1), '1.1'); both(fact('hip-hessians', 'Size of the Hessian for 350 atoms'), /1,050 × 1,050/); assert.ok(10.8e6 + 0.2e6 === 11e6); close(14 / 57, 0.25, 0.01, 'single precision leaves about a quarter of the speed-up');
  // 硬球堆积：比例和分类
  assert.equal(((100 * 485) / 843).toFixed(1), '57.5'); assert.equal(((100 * 444) / 642).toFixed(1), '69.2'); assert.equal(369 + 116, 485); assert.equal(3391 + 5324, 8715); assert.equal(336 + 584, 920);
  // 抗体：分母、命中数、覆盖度，和命中均匀分布时的机会
  assert.equal(5 * 17 * 24 + 16 * 24 + 21, 2445); assert.equal(56 + 55 + 29 + 24 + 9 + 5, 178); assert.equal(((100 * 178) / 2445).toFixed(1), '7.3');
  assert.equal(fact('antibody-design-benchmark', 'Hit rate per design: BindCraft2 / Promera-2 / ESMFold2'), [[56, 405], [55, 408], [29, 408]].map(([a, b]) => `${((100 * a) / b).toFixed(1)}%`).join(' / ')); assert.equal(Math.round(405 / 56), 7, 'about one in seven');
  both(fact('antibody-design-benchmark', 'If BindCraft2’s hits were spread evenly, at least one hit in 24'), new RegExp(`${Math.round(100 * (1 - (1 - 56 / 405) ** 24))}%.*${Math.round((100 * 12) / 17)}%`));
  // 华法林：由论文的能量（哈特里）重算能垒，按式 (3) 补上活性空间以外的部分
  const bar = (rc, ts) => (ts - rc) * HA, full = { cc: bar(-3792.014422, -3791.976574), t: bar(-3792.368542, -3792.336406) }, dmrg = [38.41, 35.29, 32.9];
  const cc = [[-3785.190643, -3785.131466], [-3785.44272, -3785.388418], [-3785.697893, -3785.647526]].map((e) => bar(...e)), pt = [[-3785.201331, -3785.14074], [-3785.45988, -3785.403757], [-3785.722194, -3785.669571]].map((e) => bar(...e));
  const row = (k) => fact('warfarin-p450-benchmark', k).split(' kcal')[0].split(' / ').map(Number); close(full.t, 20.17, 0.005, 'UCCSD(T) barrier');
  assert.deepEqual(row('Barrier from the active space alone: 50 / 76 / 100 orbitals'), dmrg);
  row('The rest added from coupled cluster, without triples').forEach((v, i) => close(v, dmrg[i] + full.cc - cc[i], 0.02, `composite without triples, ${i}`)); row('The same with perturbative triples').forEach((v, i) => close(v, dmrg[i] + full.t - pt[i], 0.02, `composite with triples, ${i}`));
  assert.ok(dmrg.every((v, i) => Math.abs(v - pt[i]) < 0.4), 'inside the active space CCSD(T) and DMRG differ by less than 0.4'); assert.equal((dmrg[2] - 20.17).toFixed(1), '12.7'); assert.match(zh('warfarin-p450-benchmark'), /高出 12\.7/); close(full.cc, 23.75, 0.005, 'UCCSD barrier'); close(bar(-3791.995922, -3791.943548), 32.87, 0.01, 'CCSD barrier on B3LYP orbitals');
  assert.equal(Math.round((128 * 14) / 100) * 100, 1800); both(fact('warfarin-p450-benchmark', 'DMRG with 100 orbitals, cost per state'), /1,800/);
  // 抽样的对照：真机基线的偏移（表 2），随机比特串
  const shift = [221.8, 222.5, 221.8, 221.4].map((x) => 228.2 - x); both(fact('sampled-quantum-chemistry-controls', '[2Fe-2S], shift of the control circuit on hardware / gain being looked for'), new RegExp(`^${Math.min(...shift).toFixed(1)}–${Math.max(...shift).toFixed(1)} / ${(228.2 - 224.6).toFixed(1)} `));
  assert.equal(35 * 4 * 2, 280, '35 molecules, four basis sets, two circuit depths'); both(fact('sampled-quantum-chemistry-controls', 'Diatomic molecules: chemical accuracy reached with random bit strings'), /280.*279|279.*280/);
  // MatterGen2：表 4 的 GPU 分钟
  const g2 = [1.46, 3.25, 8.16, 12.16, 24.35].reduce((a, b) => a + b), g1 = [170.66, 460.84, 645.15, 894.55, 1243.58].reduce((a, b) => a + b); close(g2, 49.38, 0.011, 'MatterGen2'); close(g1, 3414.77, 0.02, 'MatterGen'); assert.equal(Math.round(g1 / g2), 69);
  both(fact('mattergen2', 'GPU time for 5,120 structures: MatterGen / MatterGen2'), new RegExp(`${Math.round(g1).toLocaleString('en-US')} / ${Math.round(g2)}`)); assert.equal(5 * 1024, 5120);
  // 谷歌一条只有新闻稿的数字；合并数按软件相加
  assert.equal(23 + 7 + 1 + 1 + 19 + 6 + 2 + 4, 63); assert.ok(brief('gemini-simulation-engines').facts.every((f) => f[2] === 'press'));
});

// ── 一群离得很远的分子共带一个电荷：论文的式 2、式 3，和逐份印出的能隙 ─────────────────────
test('shared hole: the two error laws have the limits and medians the paper states', () => {
  const [polar, aim] = M.HOLE_NORM;
  for (const { c, s, e64, name } of M.HOLE_NORM) {
    const k = s / c, h = 1e-6; assert.ok(k >= 1 && k <= 2, `${name}: steepness ${k}`);
    close(M.holeDev(0, c, k), 0, 1e-15, 'no deviation at q = 0'); close(M.holeDev(1, c, k), 0, 1e-15, 'nor at q = 1');
    close(M.holeDev(0.5, c, k), -c / 4, 1e-12, 'c/4 below the line at half an electron'); close(M.holeDev(h, c, k) / h, -s, 1e-4, 'initial slope −s');
    for (let q = 0.01; q < 1; q += 0.01) assert.ok(M.holeDev(q, c, k) <= 0, 'never above the line');
    // a least-squares fit of −c·q(1 − q) on the 0.1 grid of the paper gives back c
    let a = 0, b = 0; for (let i = 1; i < 10; i++) { const p = (i / 10) * (1 - i / 10); a += -M.holeDev(i / 10, c, k) * p; b += p * p; } close(a / b, c, 1e-12, 'fitted curvature');
    close(M.holeNorm(1e7, c, k), -s, 1e-5, 'many copies: the tangent'); assert.equal(M.holeNorm(1, c, k) + 0, 0, 'one molecule: no error');
    for (let N = 2; N <= 64; N++) assert.ok(M.holeNorm(N, c, k) < M.holeNorm(N - 1, c, k), 'grows with N');
    // Supplementary Note 9: the limit differs from the measured errors by medians of 3.4–4.1 eV at N = 2 and 0.16–0.18 eV at N = 64
    const gap = (N) => M.holeNorm(N, c, k) + M.holeCoulomb(N) + s; assert.ok(gap(2) > 3.4 && gap(2) < 4.1, `${name}, N = 2: ${gap(2)}`); close(gap(64), 0.17, 0.05, `${name}, N = 64`);
    close(M.holeNorm(64, c, k), e64, 0.35, `${name}: within 0.35 eV of the measured median`); assert.ok(c / 4 > 0.37 && c / 4 < 0.84, 'inside the paper’s range at q = 0.5');
  }
  assert.deepEqual([polar, aim].map((x) => M.holeNorm(64, x.c, x.s / x.c).toFixed(2)), ['-4.85', '-4.76'], 'as quoted in the notes');
  assert.match(D.demos.holeshare.notes.en, /gives −4\.85 and −4\.76 eV where the paper has −4\.54 and −4\.44/);
  close(M.holeCoulomb(64), 0.06, 0.005, 'the part of the 0.3 eV that is neglected repulsion, as quoted in the notes'); assert.match(D.demos.holeshare.notes.en, /about 0\.06 eV is the repulsion we left out/);
  close(M.holeCoulomb(2), 0.07, 0.005, 'two half charges at 50 Å: 0.07 eV in the paper'); for (let N = 2; N <= 64; N++) assert.ok(M.holeCoulomb(N) < 0.1, `neglected repulsion, N = ${N}`);
  let direct = 0; for (let i = 0; i < 8; i++) for (let j = 0; j < i; j++) direct += 14.399645 / 64 / (50 * (i - j)); close(M.holeCoulomb(8), direct, 1e-12, 'eight on a line');
  assert.equal(M.holeEmbed(1, 9), 0); close(M.holeEmbed(64, 575 / 63), 575, 1e-9, '(N − 1)·I'); for (const x of M.HOLE_EMBED) assert.ok(x.e64 >= 536 && x.e64 <= 575, x.name);
});

test('shared hole: the numbers in the story and the printed gaps', () => {
  const v = nums('charge-spin-size-errors'), it = D.items.find((i) => i.id === 'charge-spin-size-errors'), min = (x) => x.toFixed(2).replace('-', '−'), [p, a] = M.GAP_COPIES;
  assert.equal(v['575 eV shared among the molecules charged by mistake'], `${(575 / 63).toFixed(2)} eV`);
  assert.equal(v['−4.54 eV in the units chemists use'], `−${Math.round(4.54 * 23.0605)} kcal/mol`);
  assert.equal(v['64 identical molecules: MACE-OMOL-0 / OrbMol-v2 / MACE-POLAR-1 / AIMNet2-NSE'], `+${M.HOLE_EMBED[0].e64} / +24.8 / ${min(M.HOLE_NORM[0].e64)} / ${min(M.HOLE_NORM[1].e64)} eV`);
  assert.equal(v['Fundamental gap, 1 to 64 molecules: MACE-POLAR-1 / AIMNet2-NSE'], `${p.g[0]} → ${p.g[6]} / ${a.g[0]} → ${a.g[6]} eV`);
  close(4.54 / (575 / 63), 0.5, 0.01, '“nearly half an ionisation energy”'); assert.ok(0.37 / 0.07 > 5, 'at least five times the functional’s deviation'); assert.ok(63 * 0.015 < 1, 'DPA4-Plus on ethylene carbonate: 63 × 0.01 eV');
  assert.equal(M.GAP_N.length, 7);
  for (const w of [p, a]) {
    assert.equal(w.g.length, 7); for (let i = 1; i < 7; i++) assert.ok(w.g[i] < w.g[i - 1], `${w.name}: the gap falls at every step`);
    close((100 * w.g[6]) / w.g[0], w.ratio, 0.8, `${w.name}: ratio of medians against median of ratios`); assert.ok(w.I[1] < w.I[0] && w.A[1] > w.A[0]);
    close(w.I[0] - w.A[0], w.g[0], 0.35, 'I − A at N = 1'); close(w.I[1] - w.A[1], w.g[6], 0.25, 'I − A at N = 64');
  }
  assert.equal((p.I[0] - p.A[0]).toFixed(2), '8.88');
  assert.match(D.refs.find((r) => r.id === it.paper).journal, /not peer-reviewed/); assert.match(it.dek.zh, /还没有经过同行评审/); assert.match(it.limits.map((l) => l.en).join(' '), /none of the nine large models was retrained/);
  for (const l of ['zh', 'en']) { const lim = it.limits.map((x) => x[l]).join(' '), n = it.numbers.map((x) => x[3]?.[l] || '').join(' '); assert.match(lim, l === 'zh' ? /换一种加法，对平分电荷的模型也许有用/ : /another might work for models that share the charge out/); assert.match(n, /0\.31 eV/); assert.match(n, /0\.9 meV/); }
  assert.equal(D.demos.gapcopies.data, true); assert.ok(!D.demos.holeshare.data, 'the first demo is a model');
});

// ── FeMoco 变分纪录一条：六轨道小链和已发表的能量 ───────────────────────────
test('orbital chain: the ground state is the lowest eigenvalue of the full 400 × 400 Hamiltonian', () => {
  // independent route: build H from fermion operators in the 4⁶ Fock space (Jordan–Wigner, up spins first), restrict to 3 + 3 electrons, diagonalise
  const T = [1, 0.5, 1, 0.5, 1], pop = (x) => x.toString(2).replaceAll('0', '').length, basis = []; for (let s = 0; s < 4096; s++) if (pop(s & 63) === 3 && pop(s >> 6) === 3) basis.push(s);
  const at = new Map(basis.map((s, i) => [s, i])), n = basis.length; assert.equal(n, 400); assert.equal(Math.round(10 ** M.log10Dets(6, 3, 3)), 400);
  const act = (s, p, q) => { if (!((s >> q) & 1)) return null; let g = pop(s & ((1 << q) - 1)); s ^= 1 << q; if ((s >> p) & 1) return null; g += pop(s & ((1 << p) - 1)); return [s | (1 << p), g % 2 ? -1 : 1]; };
  for (const U of [0, 2, 12]) {
    const H = new Float64Array(n * n);
    basis.forEach((s, j) => { H[j * n + j] += U * pop(s & 63 & (s >> 6)); for (const sp of [0, 6]) T.forEach((t, k) => { for (const [p, q] of [[k, k + 1], [k + 1, k]]) { const r = act(s, p + sp, q + sp); if (r) H[at.get(r[0]) * n + j] -= t * r[1]; } }); });
    // the number of eigenvalues below x is the number of negative pivots of H − x (Sylvester)
    const below = (x) => { const A = H.slice(); let c = 0; for (let i = 0; i < n; i++) A[i * n + i] -= x; for (let i = 0; i < n; i++) { const d = A[i * n + i]; if (d < 0) c++; for (let r = i + 1; r < n; r++) { const f = A[r * n + i] / d; if (f) for (let k = i; k < n; k++) A[r * n + k] -= f * A[i * n + k]; } } return c; };
    const g = M.ocSolve(U); assert.ok(g.res < 1e-10, `converged, U = ${U}`);
    assert.equal(below(g.e - 1e-7), 0, `no state below ours, U = ${U}`); assert.equal(below(g.e + 1e-7), 1, `and exactly one at our energy, U = ${U}`);
  }
  // U = 0: fill the three lowest levels of the 6 × 6 hopping matrix twice
  const h = Array(36).fill(0); T.forEach((t, k) => { h[k * 6 + k + 1] = h[(k + 1) * 6 + k] = -t; }); const w = M.ocEig(h, 6).w.sort((a, b) => a - b); close(M.ocSolve(0).e, 2 * (w[0] + w[1] + w[2]), 1e-9, 'free electrons');
});

test('orbital chain: entropies in any orbitals and order agree with a full Fock-space reshape and with free electrons', () => {
  const pop = (x) => x.toString(2).replaceAll('0', '').length, orders = [[0, 1, 2, 3, 4, 5], [0, 2, 4, 1, 3, 5], [3, 0, 5, 1, 4, 2]];
  // independent route: move the state into site order (k: up, down; next site …) with explicit signs, reshape to 4^b × 4^(6−b)
  const dense = (c, order) => { const v = new Float64Array(4096); M.OC_STR.forEach((a, i) => M.OC_STR.forEach((b, j) => { const ops = [...[0, 1, 2, 3, 4, 5].filter((k) => (a >> k) & 1).map((k) => 2 * order.indexOf(k)), ...[0, 1, 2, 3, 4, 5].filter((k) => (b >> k) & 1).map((k) => 2 * order.indexOf(k) + 1)]; let g = 1; for (let x = 0; x < 6; x++) for (let y = x + 1; y < 6; y++) if (ops[x] > ops[y]) g = -g; v[ops.reduce((m, p) => m | (1 << (11 - p)), 0)] = g * c[i * 20 + j]; })); return v; };
  const spec = (v, b) => { const R = 4 ** (6 - b), Lb = 4 ** b, m = Math.min(Lb, R), G = new Float64Array(m * m); for (let x = 0; x < m; x++) for (let y = x; y < m; y++) { let s = 0; for (let k = 0; k < Math.max(Lb, R); k++) s += Lb <= R ? v[x * R + k] * v[y * R + k] : v[k * R + x] * v[k * R + y]; G[x * m + y] = G[y * m + x] = s; } return M.ocEig(G, m).w.map((x) => Math.max(0, x)); };
  for (const [U, deg] of [[2, 0], [2, 31], [8, 45]]) {
    const st = M.ocState(M.ocSolve(U), deg); close(st.occ.reduce((a, b) => a + b, 0), 6, 1e-10, 'six electrons'); close(st.c.reduce((a, x) => a + x * x, 0), 1, 1e-10, 'rotation keeps the norm');
    for (const order of orders) M.ocEntropies(st, order).forEach((S, i) => close(S, -spec(dense(st.c, order), i + 1).reduce((s, w) => s + (w > 1e-300 ? w * Math.log(w) : 0), 0), 1e-9, `U ${U}, ${deg}°, order ${order.join('')}, cut ${i + 1}`));
    for (const [order, D] of [[orders[0], 5], [orders[1], 20]]) { const v = dense(M.ocTruncate(st, order, D), order); for (let b = 1; b < 6; b++) { const w = spec(v, b), big = Math.max(...w); assert.ok(w.filter((x) => x > 1e-12 * big).length <= D, `a matrix product state with D ≤ ${D} at cut ${b}`); } }
  }
  // U = 0, any orbitals: S = −2 Σ [n ln n + (1 − n) ln(1 − n)] over the eigenvalues n of the correlation matrix of one side
  const h = Array(36).fill(0); [1, 0.5, 1, 0.5, 1].forEach((t, k) => { h[k * 6 + k + 1] = h[(k + 1) * 6 + k] = -t; }); const g = M.ocEig(h, 6), low = [0, 1, 2, 3, 4, 5].sort((a, b) => g.w[a] - g.w[b]).slice(0, 3), st = M.ocState(M.ocSolve(0), 27), R = M.ocOrbitals(27);
  for (const order of orders) M.ocEntropies(st, order).forEach((S, i) => { const m = i + 1, X = order.slice(0, m), amp = (o, l) => R.reduce((s, row, a) => s + row[o] * g.V[a * 6 + l], 0), n = M.ocEig(X.flatMap((p) => X.map((q) => low.reduce((s, l) => s + amp(p, l) * amp(q, l), 0))), m).w; close(S, -2 * n.reduce((s, x) => s + [x, 1 - x].reduce((a, y) => a + (y > 1e-14 ? y * Math.log(y) : 0), 0), 0), 1e-6, 'free-electron entropy'); });
});

test('orbital chain: truncated energies are upper bounds, and the statements in the demo hold', () => {
  const near = [0, 1, 2, 3, 4, 5], far = [0, 2, 4, 1, 3, 5], max = (st, o) => Math.max(...M.ocEntropies(st, o)), run = (U, deg, o) => { const st = M.ocState(M.ocSolve(U), deg), c = M.ocCurve(st, o); return { st, c, D: M.ocNeed(c, 0.01), S: M.ocEntropies(st, o) }; };
  for (const U of [0, 2, 12]) for (const deg of [0, 20, 45]) for (const o of [near, far]) { const { c } = run(U, deg, o); assert.ok(c.every((x) => Number.isNaN(x) || x > -1e-9), 'never below the exact energy'); close(c[63], 0, 1e-9, 'nothing discarded, nothing lost'); }
  const a = run(2, 0, far), b = run(2, 0, near), c = run(2, 45, far), d = run(2, 45, near);
  assert.deepEqual([a.D, b.D, c.D, d.D], [64, 6, 22, 7], 'D needed for 0.01 t at U = 2');
  assert.ok(d.S[2] < b.S[2] / 2 && Math.abs(d.S[1] - b.S[1]) < 1e-9 && Math.abs(d.S[3] - b.S[3]) < 1e-9, 'side by side, a rotation changes only the cuts inside pairs'); assert.ok((b.D / a.D) ** 3 < 1e-3);
  const top = (U, deg) => Math.max(...M.ocState(M.ocSolve(U), deg).c.map((x) => x * x)); assert.ok(top(0, 45) > 0.85 && top(12, 45) < 0.3 && top(12, 45) > top(12, 0), 'strong repulsion: no single arrangement dominates');
  for (const [U, deg] of [[0, 45], [2, 0], [2, 34], [8, 20]]) { const st = M.ocState(M.ocSolve(U), deg), f = M.ocSearch(st); assert.ok(f.max <= max(st, near) + 1e-9 && f.max <= max(st, far) + 1e-9, 'the search is at least as good as both presets'); }
  const st1 = M.ocState(M.ocSolve(1), 45), f1 = M.ocSearch(st1); assert.ok(f1.max < max(st1, near) - 0.01 && M.ocNeed(M.ocCurve(st1, f1.order), 0.01) > M.ocNeed(M.ocCurve(st1, near), 0.01), 'least entropy does not always mean smallest D');
  // one redraw with a new U: solve, turn, search, draw the curve and both reference curves. Processor time, best of eight: other jobs share the machine
  const redraw = (U) => { const t = process.cpuUsage(), g = M.ocSolve(U), s = M.ocState(g, 33), at0 = M.ocState(g, 0); M.ocCurve(s, M.ocSearch(s).order); for (const o of [near, far]) M.ocCurve(at0, o); const u = process.cpuUsage(t); return (u.user + u.system) / 1000; };
  const ms = Math.min(...[1, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5, 9].map(redraw)); assert.ok(ms < 100, `redraw in under 100 ms: ${ms}`);
});

test('FeMoco record: differences, extrapolations and equal-energy bond dimensions reproduce the paper', () => {
  const v = nums('femoco-variational-record'), m = (id, iso) => M.FV_MARKS.find((x) => x.id === id && (!iso || x.iso === iso)).e, KC = 1000 / M.FV_KCAL, mha = (x) => x.toFixed(3);
  assert.equal(mha(-M.fvRel(m('rc', '235'))), '3.333'); assert.equal(mha(-M.fvRel(m('rc', '237'))), '2.506'); assert.equal(mha(-M.fvRel(m('v1'))), '1.065'); assert.equal(M.fvRel(m('agents')).toFixed(1), '6.2'); assert.equal(mha(1000 * (m('rc', '237') - m('rc', '235'))), '0.827');
  assert.equal((3.333 / KC).toFixed(2), '2.09'); assert.equal(v.Difference.en, '3.333 millihartree = 2.09 kcal/mol'); assert.equal(v['The two spin arrangements at D = 9,000 differ by'].en, '0.827 millihartree');
  const gap = (e) => 1000 * (e - M.FV[237].e0); assert.equal(v['Distance to October’s extrapolated value'].en, `${gap(M.FV_REC).toFixed(1)} → ${gap(m('rc', '235')).toFixed(1)} millihartree`); assert.equal((gap(M.FV_REC) / KC).toFixed(2), '8.76'); assert.equal((gap(m('rc', '235')) / KC).toFixed(2), '6.67');
  // Table C.8: E∞ from the four RC points and from the twelve published ones
  for (const [iso, rc] of [['235', -0.410792], ['237', -0.410980]]) { const f = M.fvFits(iso); close(f.rc.e0, rc, 2e-5, `${iso}, new orbitals`); close(f.old.e0, M.FV[iso].e0, 1e-5, `${iso}, published orbitals`); for (const r of [f.rc, f.old]) close(1000 * (M.fvAt(r, M.fvReach(r, KC)) - r.e0), KC, 1e-9, 'D where 1 kcal/mol is left'); }
  const reach = (iso, k) => M.fvReach(M.fvFits(iso)[k], KC); close(reach('235', 'rc') / 1e5, 1.8, 0.05, 'D ≈ 1.8 × 10⁵'); close(reach('237', 'rc') / 1e5, 2.3, 0.06, 'D ≈ 2.3 × 10⁵'); close(reach('237', 'old') / 393000, 1, 0.01, 'D ~ 393,000 of Zhai et al.');
  // Table C.6: the published curve reaches our energy at …
  for (const [iso, D, old] of [['235', 2800, 10510], ['235', 4000, 14490], ['237', 2200, 6540], ['237', 2800, 8220], ['237', 4000, 11330]]) close(M.fvWhen(M.FV[iso].old, M.fvOn(M.FV[iso].rc, D)), old, 5.1, `${iso}, D = ${D}`);
  assert.ok(Number.isNaN(M.fvWhen(M.FV[235].old, M.fvOn(M.FV[235].rc, 9000))), 'the new record lies below the whole published curve');
  for (const c of [M.FV[235], M.FV[237]].flatMap((x) => [x.old, x.rc])) { assert.equal(c.D.length, c.E.length); assert.ok(c.E.every((e, i) => !i || (e < c.E[i - 1] && c.D[i] > c.D[i - 1])), 'larger D, lower energy'); }
  assert.equal((1.8e5 / 9000) ** 3, 8000); assert.equal(v['That is, work per pass at D = 1.8 × 10⁵ relative to D = 9,000'].en, '8,000 times'); assert.equal(((8000 * 8.11) / 8766).toFixed(1), '7.4'); assert.equal((9000 / 18000) ** 3, 1 / 8);
  assert.equal(v['Between the upper bound and the lower bound'].en, `about ${Math.round(1000 * (m('rc', '235') - M.FV_FLOOR))} millihartree`); assert.equal(Math.round(1000 * (M.FV[237].e0 - M.FV_FLOOR)), 642);
  assert.ok((1 / 3) ** 3 < 0.04 && (1 / 4.5) ** 3 > 0.01, '3.0–4.5 times in D is 1–4 % of the work'); close(M.fvRel(-0.3593) - M.fvRel(-0.3144), -44.9, 1e-6, 'D = 400, Table F.12'); assert.equal((-M.fvRel(M.FV_FLOOR) - 16.6) / 24 > 20, true, 'more than twenty chart widths');
  assert.match(D.refs.find((r) => r.id === 'li2026rc').journal, /preprint/i); assert.match(D.refs.find((r) => r.id === 'deprince2026').journal, /preprint/i);
  const it = D.items.find((i) => i.id === 'femoco-variational-record'), all = JSON.stringify([it, D.demos.orbchain, D.demos.femoscale]); assert.match(it.plain.map((p) => p.en).join(' '), /Claude models from Anthropic/); assert.ok(!/Fable|Opus|Sonnet|Haiku|gpt-|GPT|Gemini/i.test(all), 'no model version names');
});

test('FeMoco record: who did what, and what the record and the saving are measured against', () => {
  const it = D.items.find((i) => i.id === 'femoco-variational-record');
  for (const [k, who, half] of [['zh', /OpenAI 的模型.*推导.*Google 的模型/s, /1\.54 到 1\.60/], ['en', /OpenAI model.*derivation.*Google model/s, /1\.54 to 1\.60/]]) {
    assert.match(it.plain.map((p) => p[k]).join(' '), who, 'Table I.22: OpenAI and Google models contributed too'); const lim = it.limits.map((p) => p[k]).join(' '); assert.match(lim, half, 'Appendix F: the gain over orbitals optimised by established means'); assert.match(lim, /2611\.41837/, 'a larger run without a stated energy');
  }
  // Table F.12: the agents' earlier orbital-optimised set lies 11.7 mHa above the finished one at D = 400, the October set 44.9
  close(M.fvRel(-0.3476) - M.fvRel(-0.3593), 11.7, 1e-6, 'Table F.12'); assert.ok(1.6 ** -3 > 0.24 && 1.54 ** -3 < 0.28, 'against that set a pass still takes about a quarter of the work');
});

// ── 学出来的电子密度一条：球把氢拉进键里、Mott–Bethe 公式、表里的数 ───────────────
test('learned density: the toy bond integrates correctly and its fit agrees with an independent real-space one', () => {
  const { a0, z, d } = M.XH, a = z / a0, S = M.xhS();
  close(M.xhOv(1e-5, 0.4), S, 1e-4, 'overlap transform at q = 0 is the overlap integral');
  // independent: the overlap density χ_Xχ_H on a cylindrical grid, transformed directly
  const chi2 = (r1, r2) => (a ** 3 / Math.PI) * Math.exp(-a * (r1 + r2)), J0 = (x) => { let s = 0; for (let i = 0; i < 40; i++) s += Math.cos(x * Math.sin((Math.PI * (i + 0.5)) / 40)); return s / 40; };
  const direct = (q, mu) => { let s = 0; const h = 0.05; for (let u = h / 2; u < 4; u += h) { const j = J0(q * Math.sqrt(1 - mu * mu) * u) * 2 * Math.PI * u * h * h; for (let t = -4; t < 4; t += h) s += j * chi2(Math.hypot(u, t + d / 2), Math.hypot(u, t - d / 2)) * Math.cos(q * mu * t); } return s; };
  for (const [q, mu] of [[2, 0.1], [4, 0.9], [7, 0.5]]) close(M.xhOv(q, mu), direct(q, mu), 2e-3, `overlap transform at q = ${q}, μ = ${mu}`);
  // two electrons in the bond, evenly shared or not
  for (const w of [0.35, 0.6]) { let n = 0; const h = 0.04; for (let x = h / 2; x < 5; x += h) for (let t = -4; t < 5.1; t += h) n += 2 * Math.PI * x * h * h * M.xhRho(t, x, w); close(n, 2, 0.01, `two electrons, w = ${w}`); }
  close(M.xhCharge(0.5), 0, 1e-12, 'an even bond leaves hydrogen neutral'); assert.ok(M.xhCharge(0.7) > 0.2);
  // independent: brute-force scan of the squared error in real space (Parseval; all q), against the fit with a wide q range
  const h = 0.05, P = []; for (let x = h / 2; x < 3; x += h) for (let t = -2.5; t < 3.6; t += h) P.push([t, x, x]);
  const ball = (r, k) => ((k / a0) ** 3 / Math.PI) * Math.exp((-2 * k * r) / a0);
  for (const w of [0.4, 0.6]) {
    const T = P.map(([t, x]) => M.xhRho(t, x, w) - ball(Math.hypot(x, t), z)); let best = [Infinity];
    for (let e = 0; e < 0.2; e += 0.002) { let s = 0; P.forEach(([t, x, v], i) => { const r = T[i] - ball(Math.hypot(x, t - d + e), 1.14); s += v * r * r; }); if (s < best[0]) best = [s, e]; }
    close(M.xhFit(w, 'snug', { q0: 0, q1: 24 }), best[1], 0.004, `real-space scan, w = ${w}`);
  }
});

test('learned density: spheres slide into the bond for X-rays, outwards for electrons, and the right shape does not move', () => {
  const fit = (w, s, o) => 1000 * M.xhFit(w, s, o), note = D.demos.xhball.notes.en;
  let last = 0; for (let w = 0.3; w < 0.705; w += 0.05) { const x = fit(w, 'snug'); assert.ok(x > last, 'grows with polarity'); last = x; close(fit(w, 'own'), 0, 1e-6, 'own shape'); close(x, fit(w, 'free'), 0.09 * x + 2.1, 'contracting the sphere hardly helps'); }
  close(fit(0.5, 'avg'), 0, 1e-6, 'the average bond is exact for itself'); assert.ok(fit(0.35, 'avg') < 0 && fit(0.65, 'avg') > 0, 'and errs both ways');
  assert.equal(nums('learned-density-crystallography')['The toy of Demo 1: pull on the sphere when the bonding pair is shared evenly'], `${fit(0.5, 'snug').toFixed(0)} mÅ`); assert.match(note, new RegExp(`is ${fit(0.5, 'free').toFixed(0)} mÅ, much the same as the ${fit(0.5, 'snug').toFixed(0)} mÅ`));
  for (const w of [0.4, 0.5, 0.6, 0.7]) { const e = fit(w, 'snug', { probe: 'e' }), low = fit(w, 'snug', { probe: 'e', q1: 6 }); assert.ok(e < 0 && low < 0, 'electrons: outwards'); if (w > 0.45) assert.ok(low / e > 2 && low / e < 3.2, `two to three times larger with low angles only: ${low / e}`); }
  close(6 / (4 * Math.PI), 0.48, 0.003, 'q = 6 in sinθ/λ'); close(M.XH.q1 / (4 * Math.PI), 0.85, 0.002, 'upper cut'); close(M.XH.q0 / (4 * Math.PI), 0.08, 0.001, 'lower cut');
  // hydrogen molecule, both spheres moving: independent code. The best-fitting exponent is the "snug" one, and Stewart et al. (1965) lie between the two spheres
  const { a0, z } = M.XH, R = 0.7414, S = M.xhS(R), G = []; for (let q = 0.2; q < 20; q += 0.4) for (let j = 0; j < 12; j++) { const m = (j + 0.5) / 12, k = q * m; G.push([q * q, k, q, (2 / (2 + 2 * S)) * (2 * M.s1F(q, z) * Math.cos((k * R) / 2) + 2 * M.xhOv(q, m, R))]); }
  const h2 = (k) => { let b = [Infinity]; for (let e = 0; e < 0.12; e += 0.001) { let s = 0; for (const [v, kz, q, F] of G) s += v * (F - (2 * Math.cos(kz * (R / 2 - e))) / (1 + ((q * a0) / (2 * k)) ** 2) ** 2) ** 2; if (s < b[0]) b = [s, e]; } return b; };
  const ks = [1.08, 1.1, 1.12, 1.14, 1.16, 1.18, 1.2], best = ks.map((k) => [h2(k)[0], k]).sort((p, q) => p[0] - q[0])[0][1]; close(best, M.XH.snug, 0.021, 'best sphere for H₂');
  assert.equal(h2(M.XH.snug)[1].toFixed(2), '0.05'); assert.equal(h2(1)[1].toFixed(2), '0.08');
});

test('learned density: residual map and contours', () => {
  const zs = Array.from({ length: 73 }, (_, i) => -1.2 + i * 0.05), xs = Array.from({ length: 22 }, (_, i) => i * 0.05), x = M.xhFit(0.55, 'snug');
  for (const r of M.xhResidual(0.55, 'own', 0, zs, xs)) for (const v of r) close(v, 0, 1e-9, 'nothing left with the right shape');
  const V = M.xhResidual(0.55, 'snug', x, zs, xs), top = Math.max(...V[0]); close(zs[V[0].indexOf(top)], 0.45, 0.11, 'the missing electrons sit in the middle of the bond'); assert.ok(top > 0.1 && top < 0.2);
  // the three notes of the demo: which atom is left with too few or too many electrons
  const at = (w) => { const e = M.xhFit(w, 'snug'), [x0, , xh] = M.xhResidual(w, 'snug', e, [0, 0.45, M.XH.d - e], [0, 0.05])[0]; return [x0, xh]; };
  for (const w of [0.3, 0.42]) { const [p, h] = at(w); assert.ok(p < -0.05 && h > 0.03, `leaning to H, w = ${w}: ${p}, ${h}`); } for (const w of [0.5, 0.58]) { const [p, h] = at(w); assert.ok(p < -0.05 && h < -0.05, `even, w = ${w}`); } for (const w of [0.65, 0.7]) { const [p, h] = at(w); assert.ok(p > 0.05 && h < -0.3, `leaning to X, w = ${w}`); }
  for (const s of [0.5, 0.8]) close(M.mbE('H', s) / M.mbE('C', s), 0.2, 0.02, 'hydrogen is a fifth of carbon for electrons at wide angles'); assert.ok(M.mbX('H', 0.5) / M.mbX('C', 0.5) < 0.05, 'and nearly gone for X-rays');
  const n = 60, g = Array.from({ length: n }, (_, i) => -1.5 + (3 * i) / (n - 1)), C = g.map((p) => g.map((q) => Math.exp(-(p * p + q * q)))), L = M.isoLoops(C, g, g, 0.5);
  assert.equal(L.length, 1); for (const [p, q] of L[0]) close(Math.hypot(p, q), Math.sqrt(Math.LN2), 2e-3, 'a contour of a Gaussian is a circle');
  assert.equal(M.isoLoops(C, g, g, 2).length, 0); close(M.xhModelRho(0.4, 0.2, 0.5, 'avg', 0), M.xhRho(0.4, 0.2, 0.5), 1e-12, 'the model with the right shape is the bond itself');
});

test('learned density: Mott–Bethe factors match the separately tabulated electron factors, and the numbers in the text follow', () => {
  // International Tables C, Table 4.3.2.2: five Gaussians for neutral atoms, f^e in Å
  const IT = { H: [[0.0349, 0.1201, 0.197, 0.0573, 0.1195], [0.5347, 3.5867, 12.3471, 18.9525, 38.6269]], C: [[0.0893, 0.2563, 0.757, 1.0487, 0.3575], [0.2465, 1.71, 6.4094, 18.6113, 50.2523]], N: [[0.1022, 0.3219, 0.7982, 0.8197, 0.1715], [0.2451, 1.7481, 6.1925, 17.3894, 48.1431]], O: [[0.0974, 0.2921, 0.691, 0.699, 0.2039], [0.2067, 1.3815, 4.6943, 12.7105, 32.4726]] };
  for (const [el, [a, b]] of Object.entries(IT)) for (let s = 0.06; s <= 0.8; s += 0.02) { const t = a.reduce((v, x, i) => v + x * Math.exp(-b[i] * s * s), 0); assert.ok(Math.abs(M.mbE(el, s) / t - 1) < 0.01, `${el} at ${s.toFixed(2)}: ${M.mbE(el, s)} vs ${t}`); }
  close(M.MB_K, 2 / 0.529177 / (4 * Math.PI) ** 2, 1e-9, '(2/a₀)/q² with q = 4πs'); close(M.mbE('H', 1e-3), 0.529177, 1e-3, 'hydrogen at zero angle: a₀');
  // the valence shell: numerical transform of r⁴e^{−αr}
  for (const el of ['C', 'N', 'O']) for (const s of [0.1, 0.35]) { const al = (2 * M.MB_ATOM[el].z) / 0.529177, q = 4 * Math.PI * s; let u = 0, l = 0; for (let r = 0.0005; r < 8; r += 0.001) { const p = r ** 4 * Math.exp(-al * r); u += (p * Math.sin(q * r)) / (q * r); l += p; } close(M.mbVal(el, s), u / l, 1e-6, `valence shell of ${el}`); }
  const x0 = M.mbX('N', 0.1), x1 = M.mbX('N', 0.1, 0.3), pc = (p, q) => `${q > p ? '+' : '−'}${Math.abs(100 * (q / p - 1)).toFixed(0)}%`, it = D.items.find((i) => i.id === 'learned-density-crystallography'), text = it.plain[3].en;
  assert.equal(nums(it.id)['Nitrogen short of 0.3 electrons, change in signal at 0.1 Å⁻¹: X-rays / electrons'], `${pc(x0, x1)} / ${pc(M.mbE('N', 0.1), M.mbE('N', 0.1, 0.3))}`);
  assert.ok(text.includes(`${x0.toFixed(1)} of the nucleus’s 7 charges are cancelled and ${(7 - x0).toFixed(1)} is left`)); assert.ok(M.mbE('O', 0.06, -0.5) < 0, 'negative factor of a negatively charged atom at small angles');
});

test('learned density: figures from the paper’s tables, the preprint label and the conflicts of interest', () => {
  const it = D.items.find((i) => i.id === 'learned-density-crystallography'), v = nums(it.id), med = (a) => { const s = [...a].sort((p, q) => p - q), h = s.length / 2; return (s[h - 1] + s[h]) / 2; };
  // Table S4a (GPU engine), 22 structures: R1 (%) with riding spheres, then free hydrogens with spheres / learned density / MATTS
  const T4 = [[4.45, 4.31, 3.9, 3.81], [2.61, 2.59, 1.89, 1.95], [3.36, 3.29, 2.33, 2.4], [2.46, 2.44, 1.82, 1.84], [2.92, 2.9, 2.31, 2.37], [3.96, 3.91, 3.52, 3.57], [2.2, 2.2, 1.44, 1.59], [3.26, 3.18, 2.5, 2.52], [3.72, 3.73, 2.65, 2.69], [4.73, 4.62, 4.3, 4.3], [2.94, 2.86, 1.67, 1.7], [3.12, 3.07, 1.93, 1.93], [2.81, 2.73, 2.2, 2.25], [3.32, 3.28, 2.45, 2.56], [3.2, 3.12, 2.37, 2.33], [2.14, 2.14, 1.63, 1.69], [4.32, 4.3, 3.28, 3.39], [2.72, 2.68, 1.55, 1.77], [3.01, 2.98, 1.95, 1.97], [4.29, 4.25, 3.38, 3.42], [2.32, 2.33, 1.91, 1.99], [2.69, 2.66, 1.8, 1.79]];
  assert.equal(T4.length, 22); const drop = (i, j) => 100 * med(T4.map((r) => 1 - r[i] / r[j]));
  const [ml, tab] = v['22 low-temperature structures, median fall in R_{1}: learned density / look-up table'].split(' / ').map(parseFloat); close(drop(2, 0), ml, 0.15, 'learned density against riding spheres'); close(drop(3, 0), tab, 0.15, 'MATTS against the same baseline'); close(drop(3, 1), 23.3, 0.15, 'the 23.3% of the main text is against free spheres'); close(drop(2, 1), 24.7, 0.15, 'learned density against free spheres'); assert.match(it.numbers[2][3].en, /24\.7% \/ 23\.3%/);
  // Table S11, 98 proteins: R1 (%) with spheres, learned density, in the order of the table. Its printed values do not give the 75 and −1.3% of the text and of Fig. 3c
  const S11 = [7.85, 7.48, 13.39, 13.18, 7.82, 7.44, 12.71, 12.45, 13.22, 12.91, 11.68, 11.46, 8.38, 8.18, 13.22, 12.98, 16.61, 16.47, 12.15, 12.07, 7.88, 7.59, 13, 12.99, 7.94, 7.68, 12.45, 12.27, 10.42, 10.2, 12.41, 12.2, 17.01, 16.44, 11.16, 10.85, 12.17, 12.18, 13.33, 13.16, 7.4, 7.22, 11.11, 11.01, 9.02, 8.89, 12.62, 12.51, 9.57, 9.24, 10.95, 10.95, 9.94, 9.41, 8.52, 8.27, 7.08, 6.94, 14.31, 14.13, 10.03, 9.88, 10.41, 10.41, 8.12, 8.15, 12.03, 11.8, 15.21, 15.21, 13.27, 13.16, 10.88, 9.38, 14.06, 14.07, 12.17, 11.78, 10.88, 10.6, 7.46, 7.38, 7.52, 7.49, 12.07, 12.01, 8.79, 8.7, 8.54, 8.45, 14.56, 14.53, 12.57, 12.36, 13.66, 13.51, 11.42, 11.48, 13.49, 13.57, 10.27, 9.96, 10.43, 10.02, 13.01, 12.82, 7.32, 6.94, 13.29, 12.85, 14.04, 13.95, 11.96, 11.78, 11, 10.86, 11.76, 11.53, 11.49, 11.27, 12.25, 11.69, 11.43, 11.16, 13.24, 13.37, 11.63, 11.45, 14.71, 14.55, 13.29, 13.06, 16.37, 15.88, 10.75, 10.47, 12.2, 12.06, 8.61, 8.49, 11.65, 11.42, 8.71, 8.6, 14.02, 13.87, 6.41, 5.3, 11.28, 11.11, 15.63, 15.19, 11.4, 11.41, 11.4, 11.3, 9.18, 9, 11.23, 11.1, 10.64, 10.37, 10.47, 11.23, 7.67, 7.29, 10.7, 10.52, 6.81, 6.4, 12.64, 12.36, 13.97, 13.81, 9.26, 8.91, 12.08, 11.8, 14.5, 14.39, 11.29, 11.05, 11.12, 10.81, 13.63, 13.47, 12.72, 12.55, 14.95, 14.94, 12.45, 12.45, 11.55, 11.28, 10.43, 10.1], pr = Array.from({ length: S11.length / 2 }, (_, i) => S11[2 * i + 1] / S11[2 * i]);
  assert.equal(pr.length, 98); assert.match(it.numbers[4][3].en, new RegExp(`${pr.filter((r) => r < 1).length} are lower, with a median of ${(100 * med(pr.map((r) => 1 - r))).toFixed(1)}%`));
  assert.equal(T4.filter((r) => Math.abs(r[2] - r[3]) < 0.125).length, 20, '20 of 22 within about 0.1 points');
  assert.equal(v['X–H lengths, root-mean-square deviation from neutron values: spheres / look-up table / learned density'], `${M.XH_RMS.iam} / ${M.XH_RMS.matts} / ${M.XH_RMS.ml} mÅ`);
  close(1.097 - 1.002, 0.1, 0.006, 'L-alanine: about 0.1 Å'); assert.equal(3201 - 3100, 101); close(0.1 / 1.09, 0.1, 0.01, 'nearly a tenth of the bond');
  assert.match(D.refs.find((r) => r.id === it.paper).journal, /preprint, not peer-reviewed/); assert.match(it.limits[0].en, /works at Novartis/); assert.match(it.limits[0].en, /no statement of competing interests/); assert.match(it.interp.en, /No density model runs in your browser/);
  const ord = (id) => D.items.find((i) => i.id === id).demos; assert.deepEqual([...ord(it.id)], ['xhball', 'mottbethe']);
});

// ── 甲烷和光学腔强耦合一条：法布里–珀罗公式、Kramers–Kronig、论文的裂距，和从图 7 读出的点 ──────
test('cavity: the empty Fabry–Pérot matches the closed forms (peak, width, free spectral range, finesse)', () => {
  const { L, R } = M.CAV, c = 2.99792458e10, fsr = c / (2 * L) / 1e6; // MHz
  close(M.cavTrans(0, 0), 1, 1e-12, 'peak'); assert.equal(M.cavSplit(0), 0); close(M.cavPeaks(0)[0], 0, 1e-6, 'one peak at the centre');
  close(M.cavTrans(fsr, 0), 1, 1e-9, 'next peak one free spectral range away'); close(M.cavTrans(fsr / 2, 0), ((1 - R) / (1 + R)) ** 2, 1e-12, 'floor between peaks');
  const half = (fsr / Math.PI) * Math.asin((1 - R) / (2 * Math.sqrt(R))); // half width at half maximum
  close(M.cavTrans(half, 0), 0.5, 1e-9, 'half maximum'); assert.equal(Math.round(2 * half), 268); assert.match(D.demos.cavityfp.notes.en, /empty-cavity width of 268 MHz/);
  for (const d of [30, 200, 777]) close(M.cavTrans(d, 0), 1 / (1 + (4 * R / (1 - R) ** 2) * Math.sin((Math.PI * d) / fsr) ** 2), 1e-12, `Airy function at ${d} MHz`);
  close(fsr / 1000, 14.3, 0.05, 'the paper’s free spectral range in GHz'); assert.equal(Math.round((Math.PI * Math.sqrt(R)) / (1 - R)), 54); // 论文写 53 ± 2
  assert.match(nums('methane-polariton-null')['Cavity length / mirror reflectivity / finesse'], /^1\.047 cm \/ 94\.3% \/ 53$/);
});

test('cavity: the refractive index is the Kramers–Kronig partner of the absorption', () => {
  // n − 1 = (c/2π²) P∫₀^∞ α(ν′)/(ν′² − ν²) dν′, principal value taken on a grid symmetric about the pole
  const c = 2.99792458e10, nu0 = M.CAV.lines[0][0] * c, N = 8, h = 4;
  for (const d of [-900, -260, 0, 75, 1160, 2500]) {
    let s = 0; const nu = nu0 + d * 1e6;
    for (let k = 0.5; k * h < 6000; k++) for (const u of [d - k * h, d + k * h]) { const v = nu0 + u * 1e6; s += (M.cavOptics(u, N)[0] / ((v - nu) * (v + nu))) * h * 1e6; }
    const kk = (c / (2 * Math.PI ** 2)) * s, dn = M.cavOptics(d, N)[1];
    close(kk / 1e-7, dn / 1e-7, 0.002, `n − 1 at ${d} MHz, in units of 10⁻⁷`);
  }
  close(M.dawsonF(1), 0.5380795069127684, 1e-11, 'Dawson at 1'); close(M.dawsonF(0), 0, 1e-15, 'Dawson at 0'); close(M.dawsonF(-0.3), -M.dawsonF(0.3), 1e-14, 'odd');
  { let q = 0; const n = 4000; for (let i = 0; i < n; i++) { const t = (2.2 * (i + 0.5)) / n; q += Math.exp(t * t - 2.2 ** 2) * (2.2 / n); } close(M.dawsonF(2.2), q, 1e-6, 'Dawson by direct integration'); }
  close(2 * Math.sqrt(2 * Math.log(2)) * M.dopplerSd(), 281.6, 0.1, 'Doppler width in MHz (280 in the paper)');
  // the line strength survives the broadening: ∫α dν = N·S
  let a = 0; for (let d = -3000; d < 6000; d += 10) a += M.cavOptics(d, 1)[0] * 10e6 / c;
  close(a / 1e15, M.CAV.lines.reduce((x, l) => x + l[1], 0), 1e-23, 'integrated absorption');
});

test('cavity: the splitting against the paper’s 554 and 637 MHz, its threshold and the narrow-line limit', () => {
  const n = nums('methane-polariton-null');
  const w = [8, 14].map((N) => Math.round(M.cavSplit(N))); assert.equal(n['The same densities in Demo 1'], `${w.join(' / ')} MHz`);
  assert.equal(n['Peak separation at 8.0 and 14 × 10^{15} cm^{−3}'], '554 / 637 MHz');
  assert.ok(Math.abs(w[0] / 554 - 1) < 0.03 && Math.abs(w[1] / 637 - 1) < 0.03, 'both within 3 % with nothing adjusted');
  // strong coupling (splitting above the 280 MHz widths) sets in near 1.5 × 10¹⁵
  assert.ok(M.cavSplit(1.2) < 280 && M.cavSplit(1.5) > 280);
  // slower than √density here, in the model and in the paper
  close(637 / 554, 1.15, 0.005, 'paper'); close(Math.sqrt(14 / 8), 1.32, 0.005, '√density'); assert.ok(w[1] / w[0] < 1.2);
  // a line without width: peaks at ±(c/2π)√(S·N), the textbook collective splitting, ∝ √N
  for (const N of [8, 32]) { const one = { T: 0.05, lines: 1, out: 0 }; close(M.cavSplit(N, one), (2.99792458e10 / Math.PI) * Math.sqrt(2.106e-19 * N * 1e15) / 1e6, 4, `cold gas, N = ${N}`); }
  // one line and nothing outside: symmetric
  const p = M.cavPeaks(8, { lines: 1, out: 0 }); close(p[0] + p[1], 0, 1e-6, 'symmetric doublet');
});

test('cavity: removing molecules contracts the splitting and gives the paper’s difference spectrum', () => {
  const n = nums('methane-polariton-null'), gone = [2.06e13 / (1.4e15 * 0.044), 2.86e13 / (8e15 * 0.044)];
  assert.equal(n['Absorbing molecules missing 0.5 μs after the pump, at 1.4 / 8.0 × 10^{15}'], gone.map((g) => `${Math.round(100 * g)}%`).join(' / ')); close(gone[0], 0.334, 0.001, 'Fig. 6e'); close(gone[1], 0.081, 0.001, 'Fig. 6f');
  assert.ok(M.cavSplit(8, { keep: 0.92 }) < M.cavSplit(8));
  const ext = (N, keep) => { let hi = -9, lo = 9; for (let d = -800; d <= 800; d += 2) { const y = M.cavDOD(d, N, keep); if (y > hi) hi = y; if (y < lo) lo = y; } return [hi, lo]; };
  const a = ext(8, 0.92), b = ext(1.4, 0.67); // measured, read off Fig. 6: +0.037 / −0.030 and +0.031 / −0.083
  close(a[0], 0.037, 0.003, 'strong coupling, up'); close(a[1], -0.03, 0.003, 'strong coupling, down'); close(b[0], 0.031, 0.003, 'weak coupling, up'); close(b[1], -0.083, 0.005, 'weak coupling, down');
  // without the paper's extra factor exp(−α·10 cm) the dip at 8.0 × 10¹⁵ is 'nearly twice as deep' (limits)
  { let lo = 9; for (let d = -800; d <= 800; d += 2) lo = Math.min(lo, M.cavDOD(d, 8, 0.92, { od: 0 })); close(lo / a[1], 1.87, 0.05, 'dip without the 10 cm factor'); }
  for (const d of [-300, 0, 120]) { close(M.cavDOD(d, 8, 1), 0, 1e-12, 'no pump, no signal'); close(M.cavTrans(d, 8, { keep: 0.5, out: 0 }), M.cavTrans(d, 4, { out: 0 }), 1e-12, 'half the absorbers = half the density'); }
});

test('cavity: the points read off Fig. 7 say what the text says, and the other arithmetic of the story', () => {
  const n = nums('methane-polariton-null'), { t1, t2 } = M.CAV_TAU, mid = [2, 3, 4], r = (rows) => mid.map((i) => rows[i][1]), span = (v) => `${Math.min(...v).toFixed(2)}–${Math.max(...v).toFixed(2)}`;
  assert.equal(n['Fast time constant at about 5 to 9 × 10^{15}: cavity / no mirrors'].en, `${span(r(t1.cav))} / ${span(r(t1.free))} μs`);
  for (const t of [t1, t2]) { assert.equal(t.cav.length, 6); assert.equal(t.free.length, 6); t.cav.forEach((p, i) => close(p[0], t.free[i][0], 0.9, 'groups pair up by density')); }
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => M.cavTouch('t1', i)), [true, true, false, false, false, false]); assert.ok(mid.every((i) => t1.cav[i][1] > t1.free[i][1]));
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((i) => M.cavTouch('t2', i)), [true, true, true, true, false, false]); assert.ok(t2.cav[4][1] > t2.free[4][1] && t2.cav[5][1] < t2.free[5][1], 'no common direction in τ₂');
  // the single runs in Fig. S5a (density, τ₁; read by pixels) average to the cavity groups at 5.2 and 8.6: 3 and 2 experiments
  for (const [i, runs] of [[2, [[4.22, 0.67], [5.52, 0.638], [5.82, 0.684]]], [4, [[8.01, 0.777], [9.19, 0.711]]]]) { const av = (k) => runs.reduce((q, v) => q + v[k], 0) / runs.length, sd = Math.sqrt(runs.reduce((q, v) => q + (v[1] - av(1)) ** 2, 0) / (runs.length - 1)); close(av(0), t1.cav[i][0], 0.05, 'mean density'); close(av(1), t1.cav[i][1], 0.012, 'mean τ₁'); assert.ok(sd <= t1.cav[i][2] + 0.005); }
  assert.equal(n['Average time light stays in the empty cavity'], `${(1e9 / (2 * Math.PI * 278e6)).toFixed(2)} ns`);
  close(554e6 / (3057.7 * 2.99792458e10), 6e-6, 0.1e-6, 'methane, relative'); assert.equal(850 / 3400, 0.25); assert.match(n['Peak separation ÷ vibrational frequency: methane / O–H stretch of water'], /^6 × 10\^\{−6\} \/ 0\.25$/);
  for (const [N, torr] of [[1e15, 0.03], [15e15, 0.46]]) close((N * 1e6 * 1.380649e-23 * 295) / 133.322, torr, 0.005, 'pressure in Torr');
});

// ── 无障碍非颜色编码回归测试（sp-plot / orbchain / cavitytau） ───────────────
function loadNewsViews(lang) {
  const mkEl = () => ({
    innerHTML: '', textContent: '', lang: '', firstChild: { textContent: '' },
    classList: { add() {} },
    setAttribute() {}, addEventListener() {},
    querySelector: () => mkEl(), querySelectorAll: () => [],
  });
  const demoNodes = ['orbchain', 'cavitytau'].map((demo) => ({
    dataset: { demo }, querySelector: () => ({ demo }),
  }));
  const views = {};
  const box = {
    innerWidth: 1280,
    location: { hash: '' },
    addEventListener() {}, removeEventListener() {},
    document: {
      documentElement: { lang },
      title: '',
      body: { classList: { add() {} } },
      addEventListener() {},
      getElementById: () => null,
      querySelector: () => mkEl(),
      querySelectorAll: (sel) => (sel === '.nw-demo' ? demoNodes : []),
    },
    window: {},
  };
  box.window = box;
  vm.runInNewContext(readFileSync(new URL('../public/spectra/sp-plot.js', import.meta.url), 'utf8'), box);
  vm.runInNewContext(read('news-models.js'), box);
  vm.runInNewContext(read('news-data.js'), box);
  const K = box.MOLASTRIA_SPECTRA_KIT;
  K.mount = (host, view) => { views[host.demo] = view; };
  vm.runInNewContext(read('news.js'), box);
  return { K, views };
}

test('sp-plot: supports square points, open markers, and matching legend swatch classes', () => {
  const { K } = loadNewsViews('en');
  const { svg } = K.plot({
    x: [0, 10], y: [0, 10],
    pts: [
      { x: 2, y: 4, c: 1, r: 5 },
      { x: 6, y: 8, c: 2, r: 5, shape: 'square', open: true },
    ],
    legend: [
      { c: 1, dot: true, t: 'Filled circle' },
      { c: 2, dot: true, open: true, shape: 'square', t: 'Open square' },
    ],
  });
  assert.match(svg, /<circle class="sp-pt sp-c1" cx="[^"]+" cy="[^"]+" r="5"\/>/);
  assert.match(svg, /<rect class="sp-pt sp-c2 is-open" x="[^"]+" y="[^"]+" width="10\.0" height="10\.0"\/>/);
  assert.match(svg, /<i class="sp-key sp-c1 is-dot"><\/i>/);
  assert.match(svg, /<i class="sp-key sp-c2 is-dot is-open is-square"><\/i>/);
  // Shared CSS defines open-dot and square swatch rules in both news and spectra stylesheets
  for (const css of [read('news.css'), readFileSync(new URL('../public/spectra/spectra.css', import.meta.url), 'utf8')]) {
    assert.match(css, /\.sp-key\.is-dot\.is-open\{[^}]*background:var\(--paper\)/);
    assert.match(css, /\.sp-key\.is-square\{[^}]*border-radius:0/);
  }
});

test('orbchain: differentiates positive and negative orbital signs with fill state, min radius, legend, and bilingual copy', () => {
  for (const lang of ['zh-CN', 'en']) {
    const { views } = loadNewsViews(lang);
    // Rotate to 45° so bonding/antibonding orbitals contain negative coefficients
    const res = views.orbchain.draw({ ord: 'far', deg: 45, U: 2 });
    const html = res.plots[0].html;
    assert.match(html, /class="sp-pt sp-c0"/, `${lang}: positive circles stay filled`);
    assert.match(html, /class="sp-pt sp-c2 is-open"/, `${lang}: negative circles use is-open`);
    assert.doesNotMatch(html, /class="sp-pt sp-c2"/, `${lang}: no filled negative circles`);
    // Small rotation angle (1°) produces very small negative coefficients; verify radius >= 2.8
    const smallHtml = views.orbchain.draw({ ord: 'far', deg: 1, U: 2 }).plots[0].html;
    const negRadii = [...smallHtml.matchAll(/r="([0-9.]+)" class="sp-pt sp-c2 is-open"/g)].map((m) => Number(m[1]));
    assert.ok(negRadii.length > 0, `${lang}: small rotation has negative circles`);
    for (const r of negRadii) assert.ok(r >= 2.8, `${lang}: open negative circle radius clamped >= 2.8, got ${r}`);
    // Phase legend with filled green dot and open blue ring
    assert.match(html, /<ul class="sp-legend">.*sp-key sp-c0 is-dot.*sp-key sp-c2 is-dot is-open.*<\/ul>/);
    // Heading avoids color-only phrasing
    assert.doesNotMatch(html, /两种颜色是正和负|the two colours are plus and minus/);
    if (lang === 'en') assert.match(html, /filled green dots.*open blue rings/i);
    else assert.match(html, /实心绿点.*空心蓝圈/);
  }
});

test('cavitytau: differentiates cavity and control series with shapes, fill, dashed error bars, legend, and bilingual copy', () => {
  assert.match(D.demos.cavitytau.intro.zh, /实心金圆点.*空心蓝方块/);
  assert.match(D.demos.cavitytau.intro.en, /Filled gold circles.*open blue squares/);
  for (const lang of ['zh-CN', 'en']) {
    const { K, views } = loadNewsViews(lang);
    for (const q of ['t1', 't2']) {
      const p = views.cavitytau.draw({ q }).plots[0];
      const { svg } = K.plot(p);
      // Cavity points: filled gold circles; control points: open blue squares
      assert.match(svg, /<circle class="sp-pt sp-c1"[^>]+r="5"\/>/, `${lang} ${q}: cavity uses filled circles`);
      assert.match(svg, /<rect class="sp-pt sp-c2 is-open"[^>]+width="10\.0" height="10\.0"\/>/, `${lang} ${q}: control uses open squares`);
      assert.doesNotMatch(svg, /<circle class="sp-pt sp-c2/, `${lang} ${q}: control no longer uses circles`);
      // Error bars: cavity solid, control dashed
      assert.match(svg, /<path class="sp-stick sp-c1" fill="none"/, `${lang} ${q}: cavity error bars solid`);
      assert.match(svg, /<path class="sp-stick sp-c2" stroke-dasharray="4 3" fill="none"/, `${lang} ${q}: control error bars dashed`);
      // Error bars painted before point markers so open squares mask the vertical stroke
      assert.ok(svg.indexOf('class="sp-stick sp-c2"') < svg.indexOf('class="sp-pt sp-c2 is-open"'), `${lang} ${q}: markers render above error bars`);
      // Legend swatches match marker shapes and fill
      assert.match(svg, /<i class="sp-key sp-c1 is-dot"><\/i>/, `${lang} ${q}: cavity legend swatch`);
      assert.match(svg, /<i class="sp-key sp-c2 is-dot is-open is-square"><\/i>/, `${lang} ${q}: control legend swatch`);
      // Shape-aware bilingual titles
      if (lang === 'en') {
        assert.match(p.title, /filled gold circles/i);
        assert.match(p.title, /open blue squares/i);
      } else {
        assert.match(p.title, /实心金圆点/);
        assert.match(p.title, /空心蓝方块/);
      }
    }
  }
});
