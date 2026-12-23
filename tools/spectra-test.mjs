// 谱图馆：模型对照已知数值，内容完整（中英两版、来源标注、文献和锚点都对得上），每一张图都能画出来。
//   node --test tools/spectra-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { buildIndexCode } from './spectra/build-index.mjs';

const dir = new URL('../public/spectra/', import.meta.url);
function load(lang) {
  const win = { console };
  win.window = win; win.globalThis = win;
  win.document = { documentElement: { lang }, addEventListener() {} };
  win.addEventListener = () => {};
  const ctx = vm.createContext(win);
  const files = ['sp-tables.js', 'sp-models.js', 'sp-macro.js', 'sp-computed.js', 'sp-data.js', ...readdirSync(dir).filter((f) => /^sp-m-.*\.js$/.test(f)).sort(), 'sp-atlas.js', 'sp-refs.js', 'sp-measured.js', 'sp-plot.js', 'sp-figs.js', 'sp-gens.js', 'sp-gens2.js', 'sp-gens3.js', 'sp-practice.js'];
  for (const f of files) vm.runInContext(readFileSync(new URL(f, dir), 'utf8'), ctx, { filename: f });
  return win;
}
const W = load('zh-CN'), E = load('en');
const X = W.MOLASTRIA_SPECTRA_MACRO, D = W.MOLASTRIA_SPECTRA, METHODS = W.MOLASTRIA_SPECTRA_METHODS, M = W.MOLASTRIA_SPECTRA_MODELS, ATLAS = W.MOLASTRIA_SPECTRA_ATLAS, REFS = W.MOLASTRIA_SPECTRA_REFS, MEAS = W.MOLASTRIA_SPECTRA_MEASURED, COMP = W.MOLASTRIA_SPECTRA_COMPUTED;
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b} ± ${tol}, got ${a}`);
const isT = (t) => t && typeof t === 'object' && typeof t.zh === 'string' && typeof t.en === 'string' && t.zh.trim() && t.en.trim();
const han = /[㐀-鿿]/;

test('models: masses, isotope patterns and adducts', () => {
  near(M.monoMass('C8H10N4O2'), 194.0804, 2e-4, 'caffeine');
  near(M.monoMass('C8H10N4O2', 1), 194.0804 - 0.000549, 2e-4, 'caffeine cation');
  near(M.ADDUCTS['[M+H]+'](194.08038), 195.0877, 2e-4);
  near(M.avgMass('H2O'), 18.015, 2e-3);
  const cl = M.isotopePattern('CH3Cl', { resolution: 0.2 }), m0 = cl.find((p) => Math.round(p.mz) === 50), m2 = cl.find((p) => Math.round(p.mz) === 52);
  near(m2.rel / m0.rel, 0.32, 0.01, 'one chlorine');
  const br = M.isotopePattern('CH2Br2', { resolution: 0.2 }).filter((p) => p.rel > 5).map((p) => Math.round(p.rel));
  assert.deepEqual(br.length, 3); near(br[0], 51, 2); near(br[2], 49, 2);
  near(M.resolvingPower(M.monoMass('CO', 1), M.monoMass('N2', 1)), 2490, 30);
  const d = M.deconvolute(M.chargeState(16951.5, 18), M.chargeState(16951.5, 17));
  assert.equal(d.z, 17); near(d.M, 16951.5, 0.5);
  near(M.peptide('LVNELTEFAK').mh2, 582.319, 2e-3);
});

test('models: optical spectroscopy', () => {
  near(M.hydrogenLine(2, 3).air, 656.28, 0.02, 'H-alpha');
  near(M.hydrogenLine(1, 2).vac, 121.57, 0.01, 'Lyman-alpha');
  near(M.bandOrigin(M.DIATOMICS.H35Cl), 2885.98, 0.5);
  near(M.bondLength(M.DIATOMICS.H35Cl), 1.2746, 2e-3);
  near(M.bandOrigin(M.DIATOMICS['12C16O']), 2143.3, 0.5);
  near(M.beer(1, 2, 1, 0.001).A, 1.96, 0.005, 'stray light at A = 2');
  near(M.conv.evToNm(3.3), 375.7, 0.2);
  assert.ok(M.antiStokesRatio(1000, 532, 298) < 0.02);
});

test('models: diffraction, X-rays and nuclear', () => {
  const na = M.powderPattern(M.CRYSTALS.NaCl, { lambda: 1.540593, tmin: 8, tmax: 100 }), hk = (p) => p.hkl.join('');
  const p200 = na.find((p) => hk(p) === '200'), p111 = na.find((p) => hk(p) === '111');
  near(p200.tt, 31.70, 0.03); assert.equal(Math.round(p200.I), 100); assert.ok(p111.I > 4 && p111.I < 14, `NaCl (111) ${p111.I}`);
  const k111 = M.powderPattern(M.CRYSTALS.KCl, { lambda: 1.540593, tmin: 8, tmax: 100 }).find((p) => hk(p) === '111');
  assert.ok(!k111 || k111.I < 1, 'KCl (111) nearly vanishes');
  assert.ok(!M.powderPattern(M.CRYSTALS.Si, {}).some((p) => hk(p) === '200'), 'Si (200) is forbidden');
  near(M.bragg.d(M.bragg.twoTheta(2.82)), 2.82, 1e-9);
  near(M.scherrerWidth(50, 30, 1.5406), 0.164, 0.004);
  near(M.compton(661.66).edge, 477.3, 0.2); near(M.compton(661.66).backscatter, 184.3, 0.2);
  near(M.moseleyKa(29), 8.0, 0.01);
  near(M.dipolarMHz(3.5), 52.04 / 3.5 ** 3, 0.01);
  near(M.eprField(2.0023, 9.5), 338.97, 0.1);
  assert.equal(M.mossbauerSextet(33, 0, 0).length, 6);
  near(M.radiocarbonAge(0.5), 5568, 2, 'Libby half-life');
});

test('models: separations, thermal analysis and electrochemistry', () => {
  near(M.purnell(10000, 1.1, 3), 1.70, 0.01);
  near(M.resolution(8, 9.2, 8000), 3.12, 0.01);
  near(M.vanDeemterOpt(0, 1.43, 0.00846).u, 13.0, 0.05);
  near(M.kovats(5, [{ n: 6, t: 4 }, { n: 7, t: 6 }], true), 650, 1e-9);
  near(M.ee(95, 5), 90, 1e-9);
  const sz = M.schulzZimm(50000, 2); near(sz.Mw, 100000, 1e-6);
  const st = M.tgaSteps(['CaC2O4H2O', 'CaC2O4', 'CaCO3', 'CaO']); near(st[1], 87.67, 0.02); near(st[2], 68.50, 0.02); near(st[3], 38.38, 0.02);
  const cv = M.cyclicVoltammogram({ pts: 400 }); near(Math.max(...cv.psi), 0.4463, 0.004, 'reversible peak');
  near(M.randlesSevcik(1, 0.071, 1e-5, 1e-6, 0.1) * 1e6, 19.07, 0.05);
  near(M.titrationPH(0), 2.88, 0.01); near(M.titrationPH(12.5), 4.756, 0.01); near(M.titrationPH(25), 8.73, 0.01);
  const z = M.randlesImpedance(1e6, { Rs: 10, Rct: 100, Cdl: 2e-5 }); near(z.re, 10, 0.01);
  near(M.randlesImpedance(1e-4, { Rs: 10, Rct: 100, Cdl: 2e-5 }).re, 110, 0.01);
  near(M.sphereForm(4.4934 / 5, 5), 0, 1e-6, 'first minimum of the sphere form factor');
  near(M.dls(50).D * 1e12, 4.91, 0.02);
});

test('models: macromolecules and polymers', () => {
  // Electron wavelengths: 1.9687 pm at 300 kV, 2.5079 pm at 200 kV, 3.7014 pm at 100 kV (relativistic).
  near(X.electronWavelength(300), 1.96875, 2e-4); near(X.electronWavelength(200), 2.50793, 2e-4); near(X.electronWavelength(100), 3.70144, 2e-4);
  near(X.electronWavelength(300, false), 2.23919, 2e-4);
  // CTF: without spherical aberration and amplitude contrast the first zero is at k = 1/√(λΔf).
  const z = X.ctfZeros({ kV: 300, df: 1.5, cs: 0, ac: 0 }, 1)[0];
  near(z, 1 / Math.sqrt(0.0196875 * 15000), 2e-4);
  // EDS: 129 eV at Mn Kα by construction, √E growth beyond the noise floor.
  near(X.edsFwhm(5.895), 129, 0.01); assert.ok(X.edsFwhm(8.048) > 140 && X.edsFwhm(0.525) < 70);
  // Karplus 1959: maximum 9.22 Hz at 180°, 8.22 at 0°, −0.28 at 90°.
  near(X.karplus(180), 9.22, 1e-9); near(X.karplus(0), 8.22, 1e-9); near(X.karplus(90), -0.28, 1e-9); near(X.karplus(-60), X.karplus(60), 1e-12);
  // Bernoulli statistics: triads and pentads sum to one, 4·mm·rr = mr².
  for (const pm of [0, 0.22, 0.5, 0.9]) { const t = X.triads(pm), p = X.pentads(pm); near(t.mm + t.mr + t.rr, 1, 1e-12); near(Object.values(p).reduce((a, b) => a + b, 0), 1, 1e-12); near(4 * t.mm * t.rr, t.mr * t.mr, 1e-12); }
  // Bessel functions: J0 zero at 2.404826, J1(1) = 0.4400506, J5(5) = 0.2611405.
  near(X.besselJ(0, 2.404825558), 0, 1e-8); near(X.besselJ(1, 1), 0.44005059, 1e-7); near(X.besselJ(5, 5), 0.26114055, 1e-7);
  // Two strands offset by 3/8 of the pitch: the fourth layer line vanishes, the others do not; half a pitch removes odd layers.
  near(X.helixIntensity(4, 0.08), 0, 1e-20); assert.ok(X.helixIntensity(3, 0.08) > 0.01 || X.helixIntensity(3, 0.06) > 0.01);
  for (const R of [0.03, 0.07, 0.12]) near(X.helixIntensity(3, R, { offset: 0.5 }), 0, 1e-20);
  near(X.helixIntensity(10, 0), 4 * Math.cos(Math.PI * 10 * 0.375) ** 2, 1e-9, 'meridional reflection at 1/h');
  // Zimm plot: exact data are fitted back exactly.
  const o = { Mw: 3.5e5, Rg: 31, A2: 2.5e-4 }, pts = [];
  for (const c of [5e-4, 1e-3, 2e-3]) for (const th of [35, 60, 90, 120, 145]) pts.push({ c, theta: th, y: X.zimmY(c, th, o) });
  const f = X.zimmFit(pts); near(f.Mw / o.Mw, 1, 1e-9); near(f.Rg, o.Rg, 1e-6); near(f.A2 / o.A2, 1, 1e-9);
  // Svedberg: BSA (4.3 S, 5.9e-7 cm²/s, v̄ 0.734) is about 66 kg/mol.
  near(X.svedberg(4.3, 5.9e-7, 0.734, 0.9982, 293.15), 66.5, 0.3);
  // Sedimentation velocity: the boundary sits at the midpoint of the plateau; plateau falls by radial dilution.
  const t = 3600, rb = X.svBoundary(t), plateau = X.svProfile(7.15, t);
  near(X.svProfile(rb, t) / plateau, 0.5, 0.02); near(plateau, Math.exp(-2 * Math.log(rb / 6)), 0.01);
  // Two-state unfolding: f_u = ½ at Tm; a ligand of K_d 1 μM at 10 μM raises Tm by about RTm² ln 11 / ΔH ≈ 5 K.
  near(X.fracUnfolded(328.15, {}), 0.5, 1e-9); near(X.apparentTm({}), 328.15, 1e-6);
  const dT = X.apparentTm({ L: 10e-6, Kd: 1e-6 }) - 328.15; assert.ok(dT > 4 && dT < 6.5, `ΔTm ${dT}`);
  // HDX: uptake saturates at dfrac·(1−back)·n; the deuterium-count distribution is normalised with the right mean.
  near(X.hdxUptake(1e9, [1, 10, 100]), 0.9 * 0.75 * 3, 1e-9);
  const dd = X.deuteriumDist([0.2, 0.5, 0.9]); near(dd.reduce((a, b) => a + b, 0), 1, 1e-12); near(dd.reduce((a, b, k) => a + k * b, 0), 1.6, 1e-12);
  assert.equal(X.peptideFormula('GAST'), 'C12H22N4O7'); assert.equal(X.peptideFormula('M'), 'C5H11NO2S'); assert.equal(X.exchangeableAmides('GASPTL'), 3);
  near(M.monoMass(X.peptideFormula('VLSEGEWQLV')), M.peptide('VLSEGEWQLV').M, 1e-4, 'formula and residue masses agree');
  // Random-coil strips: the walk links each residue to the previous one; prolines have no strip.
  const st = X.strips('GASPT'); assert.equal(st.map((r) => r.res).join(''), 'AST'); assert.equal(JSON.stringify(st[0].prev), '[45.1,null]'); assert.equal(JSON.stringify(st[2].prev), JSON.stringify(X.RANDOM_COIL.P));
  // Gel calibration recovers an exact semi-log ladder.
  const lad = [200, 100, 50, 25, 10].map((m) => ({ m, rf: (2.5 - Math.log10(m)) / 1.6 })), cal = X.gelCalibration(lad); near(cal.mass(cal.rf(42)), 42, 1e-9); near(cal.b, -1.6, 1e-12);
  // Viscometry: Huggins and Kraemer intercepts meet at [η].
  const cs = [1e-3, 2e-3, 3e-3, 4e-3], hy = X.linfit(cs, cs.map((c) => (X.viscRel(c, 150, 0.35) - 1) / c)), kr = X.linfit(cs, cs.map((c) => Math.log(X.viscRel(c, 150, 0.35)) / c));
  near(hy.a, 150, 1e-9); near(kr.a, 150, 3); near(X.markHouwinkM(0.011 * 1e5 ** 0.725, 0.011, 0.725), 1e5, 1e-6);
});

test('content: 91 methods in eleven families, bilingual and complete', () => {
  assert.equal(METHODS.length, 91);
  assert.equal(new Set(METHODS.map((m) => m.id)).size, 91);
  assert.equal(D.families.length, 11);
  assert.equal(METHODS.filter((m) => m.core).length, 33);
  const fams = new Set(D.families.map((f) => f.id));
  for (const m of METHODS) {
    assert.ok(fams.has(m.fam), `${m.id}: family`);
    for (const k of ['name', 'one', 'axes', 'sample']) assert.ok(isT(m[k]), `${m.id}.${k}`);
    for (const k of ['how', 'tells', 'read', 'traps']) { assert.ok(m[k].length >= 1, `${m.id}.${k}`); for (const t of m[k]) assert.ok(isT(t), `${m.id}.${k}`); }
    assert.ok(m.nums.length >= 2, `${m.id}.nums`);
    for (const [a, b] of m.nums) assert.ok(isT(a) && isT(b), `${m.id}.nums`);
    assert.ok(m.figs.length >= 1, `${m.id} has a figure`);
    for (const f of m.figs) assert.ok(isT(f.cap), `${m.id}: figure caption`);
    assert.ok(m.refs.length >= 1, `${m.id} cites something`);
    for (const t of [m.name, m.one, m.axes, m.sample, ...m.how, ...m.tells, ...m.read, ...m.traps]) assert.ok(!han.test(t.en), `${m.id}: Chinese left in English text: ${t.en.slice(0, 60)}`);
  }
  for (const k of ['question', 'lead', 'honesty']) assert.ok(isT(D.hero[k]));
  assert.equal(D.questions.length, 20); assert.equal(D.cases.length, 4); assert.equal(D.labs.length, 9); assert.equal(ATLAS.TABLES.length, 16);
});

test('content: every link, reference and anchor resolves', () => {
  const ids = new Set(METHODS.map((m) => m.id)), refs = new Set(REFS.refs.map((r) => r.id)), tables = new Set(ATLAS.TABLES.map((t) => t.id)), labs = new Set(D.labs.map((l) => l.id)), cases = new Set(D.cases.map((c) => c.id));
  assert.equal(refs.size, REFS.refs.length, 'reference ids are unique');
  const used = new Set();
  for (const m of METHODS) {
    for (const r of m.refs) { assert.ok(refs.has(r), `${m.id}: reference ${r}`); used.add(r); }
    if (m.table) assert.ok(tables.has(m.table), `${m.id}: table ${m.table}`);
    for (const [h, t] of m.see || []) {
      assert.ok(isT(t));
      if (h.startsWith('#m-')) assert.ok(ids.has(h.slice(3)), `${m.id}: ${h}`);
      else if (h.startsWith('#lab-')) assert.ok(labs.has(h.slice(5)), `${m.id}: ${h}`);
      else if (h.startsWith('#t-')) assert.ok(tables.has(h.slice(3)), `${m.id}: ${h}`);
      else if (h.startsWith('#case-')) assert.ok(cases.has(h.slice(6)), `${m.id}: ${h}`);
      else assert.ok(/^[a-z-]+\//.test(h), `${m.id}: site link ${h}`);
    }
  }
  for (const r of REFS.refs) { assert.ok(r.authors && r.title && r.journal && r.year > 1800 && r.year < 2027, `ref ${r.id}`); assert.match(r.doi, /^10\.\d{4,9}\//, `ref ${r.id} doi`); assert.ok(used.has(r.id) || r.area === 'calc', `ref ${r.id} is cited somewhere`); }
  for (const q of D.questions) for (const id of q.methods) assert.ok(ids.has(id), `question → ${id}`);
  for (const row of D.ladder.rows) for (const id of row.methods) assert.ok(ids.has(id), `ladder → ${id}`);
  for (const c of D.cases) for (const s of c.steps) assert.ok(ids.has(s.method), `case ${c.id} → ${s.method}`);
  for (const t of ATLAS.TABLES) { assert.ok(isT(t.title) && isT(t.note) && D.families.some((f) => f.id === t.fam), `table ${t.id}`); if (!t.compute) for (const r of t.rows) assert.equal(r.length, t.cols.length, `table ${t.id}: row width`); }
});

test('measured data: open licences only, every record traceable', () => {
  const recs = Object.entries(MEAS.ms);
  assert.equal(recs.length, 52);
  for (const [id, r] of recs) {
    assert.match(r.lic, /^(CC BY|CC0)/, `${id}: licence ${r.lic}`);
    assert.ok(!/NC|ND/.test(r.lic), `${id}: no non-commercial or no-derivatives licences`);
    assert.ok(r.acc && r.authors && r.formula && r.peaks.length, `${id}: accession, authors, formula, peaks`);
    assert.ok(r.peaks.every((p) => p[0] > 0 && p[1] > 0 && p[1] <= 999), `${id}: peaks`);
  }
  for (const [id, r] of Object.entries(MEAS.xy)) { assert.match(r.lic, /^(CC BY|CC0|Public domain)/, id); assert.equal(r.x.length, r.y.length); }
  const tol = MEAS.ms['ei-toluene'], base = tol.peaks.reduce((a, b) => (b[1] > a[1] ? b : a));
  near(base[0], 91.05, 0.02, 'toluene base peak');
  assert.match(MEAS.sources.massbank.commit, /^[0-9a-f]{40}$/);
});

test('computed spectra: units, sanity against experiment, selection rules', () => {
  const v = COMP.vib;
  assert.ok(Object.keys(v).length >= 26, 'vibrational set');
  near(v.co.modes[0][1], 80, 25, 'CO infrared intensity (km/mol)');
  near(v.co.modes[0][0], 2170, 60, 'CO harmonic frequency');
  assert.ok(v.n2.modes[0][1] < 0.01 && v.n2.modes[0][2] > 5, 'N2: infrared-inactive, Raman-active');
  assert.equal(v.water.modes.length, 3); assert.equal(v.co2.modes.length, 4); assert.equal(v.methane.modes.length, 9);
  const sym = v.co2.modes.find((m) => m[0] > 1200 && m[0] < 1500);
  assert.ok(sym[1] < 0.01 && sym[2] > 5, 'CO2 symmetric stretch: Raman only (mutual exclusion)');
  for (const [id, c] of Object.entries(v)) { assert.ok(D.molecules[id], `${id} has a name`); assert.equal(c.modes.length + (c.imag?.length || 0), c.atoms === 2 ? 1 : 3 * c.atoms - (['co2', 'acetylene'].includes(id) ? 5 : 6), `${id}: mode count`); assert.ok(c.modes.every((m) => m[0] > 0 && m[1] >= 0)); }
  for (const [id, c] of Object.entries(COMP.uv)) { assert.ok(D.molecules[id], `${id} has a name`); for (const list of Object.values(c.states)) assert.ok(list.length >= 5 && list.every((s) => s[0] > 1 && s[0] < 13 && s[1] >= 0), `${id}: states`); }
});

test('figures: provenance on every one, and every one draws in both languages', () => {
  const kinds = new Set(Object.keys(D.kinds)), genKind = {};
  for (const [k, list] of Object.entries(D.genKinds)) { assert.ok(kinds.has(k)); for (const g of list) genKind[g] = k; }
  for (const [name, win] of [['zh', W], ['en', E]]) {
    const K = win.MOLASTRIA_SPECTRA_KIT, G = win.MOLASTRIA_SPECTRA_GENS, V = win.MOLASTRIA_SPECTRA_VIEWS, DD = win.MOLASTRIA_SPECTRA;
    const figs = [];
    for (const m of win.MOLASTRIA_SPECTRA_METHODS) for (const f of m.figs) figs.push([m.id, f]);
    for (const l of DD.labs) figs.push([`lab:${l.id}`, l.fig]);
    const CMP = W.MOLASTRIA_SPECTRA_COMPUTED;   // the page leaves out a case step whose computed data is missing
    for (const c of DD.cases) for (const s of c.steps) if (s.fig && !(s.fig.vib && !CMP.vib[s.fig.vib]) && !(s.fig.uv && !CMP.uv[s.fig.uv])) figs.push([`case:${c.id}`, s.fig]);
    for (const pr of win.MOLASTRIA_SPECTRA_PRACTICE.problems) for (const f of pr.figs) figs.push([`practice:${pr.id}`, f]);
    assert.ok(figs.length >= 125);
    let gens = 0;
    for (const [who, f] of figs) {
      const key = f.gen ? 'gen' : Object.keys(DD.figKinds).find((k) => f[k] != null);
      assert.ok(key, `${who}: unknown figure type`);
      const kind = f.kind || (f.gen ? genKind[f.gen] : DD.figKinds[key]);
      assert.ok(kinds.has(kind), `${who} ${f.gen || key}: provenance`);
      if (f.gen) { assert.ok(G[f.gen], `${who}: generator ${f.gen}`); gens++; }
      const view = f.gen ? G[f.gen](f.args || {}) : V[key](f), s = {};
      for (const c of view.ctl || []) s[c.k] = c.log ? 10 ** c.v : c.v;
      const r = view.draw(s, { set() {} });
      assert.ok((r.plots || []).length, `${who} ${f.gen || key}: draws something`);
      for (const p of r.plots) { const html = p.html ?? K.plot(p).svg; assert.ok(!/NaN|undefined|Infinity/.test(html), `${name} ${who} ${f.gen || key}: clean output`); if (name === 'en') assert.ok(!han.test(html.replace(/<title>.*?<\/title>/g, '')), `${who} ${f.gen || key}: Chinese left in the English figure`); }
      const out = JSON.stringify((r.out || []).map(([k, v]) => [K.tx(k), v && v.html ? '' : K.tx(v)]));
      assert.ok(!/NaN|undefined|Infinity|\[object/.test(out), `${name} ${who} ${f.gen || key}: clean read-out ${out.slice(0, 200)}`);
      if (name === 'en') assert.ok(!han.test(out), `${who} ${f.gen || key}: Chinese left in the English read-out ${out.slice(0, 200)}`);
    }
    assert.ok(gens >= 60);
    assert.equal(new Set(figs.filter(([, f]) => f.gen).map(([, f]) => f.gen)).size, Object.keys(G).length, 'no unused generators');
  }
});

// ── 练习题（sp-practice.js）：内容齐全、数字由题目读数算得出、第二题的精确拟合 ─────
// 三自旋（I = ½）哈密顿量：H = Σ ν_i I_zi + Σ J_ij I_i·I_j（Hz），在乘积基里是实对称矩阵；Jacobi 对角化
function jacobi(A) {
  const n = A.length, a = A.map((r) => r.slice()), v = A.map((_, i) => A.map((__, j) => +(i === j)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(a[p][q]) < 1e-15) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), sn = t * c;
      for (let k = 0; k < n; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - sn * akq; a[k][q] = sn * akp + c * akq; }
      for (let k = 0; k < n; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - sn * aqk; a[q][k] = sn * apk + c * aqk; }
      for (let k = 0; k < n; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = c * vkp - sn * vkq; v[k][q] = sn * vkp + c * vkq; }
    }
  }
  return { E: a.map((r, i) => r[i]), V: v };
}
function threeSpin(nu, J) { // nu: [ν1, ν2, ν3], J: {'01','02','12'} in Hz → transitions [freq, intensity]
  const N = 8, bit = (s, k) => (s >> (2 - k)) & 1, mz = (s, k) => (bit(s, k) ? -0.5 : 0.5), H = Array.from({ length: N }, () => Array(N).fill(0));
  for (let s = 0; s < N; s++) {
    for (let k = 0; k < 3; k++) H[s][s] += nu[k] * mz(s, k);
    for (const [pq, j] of Object.entries(J)) {
      const p = +pq[0], q = +pq[1];
      H[s][s] += j * mz(s, p) * mz(s, q);
      if (bit(s, p) !== bit(s, q)) { const t = s ^ (1 << (2 - p)) ^ (1 << (2 - q)); H[s][t] += j / 2; }
    }
  }
  const { E, V } = jacobi(H), Fx = Array.from({ length: N }, () => Array(N).fill(0));
  for (let s = 0; s < N; s++) for (let k = 0; k < 3; k++) Fx[s][s ^ (1 << (2 - k))] += 0.5;
  const out = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    if (E[j] <= E[i]) continue;
    let m = 0; for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) m += V[a][i] * Fx[a][b] * V[b][j];
    if (m * m > 1e-4) out.push([E[j] - E[i], m * m]);
  }
  return out.sort((x, y) => y[0] - x[0]);
}

test('practice: three NMR problems, complete in both languages, numbers follow from the readings', () => {
  const PR = W.MOLASTRIA_SPECTRA_PRACTICE, ids = new Set(METHODS.map((m) => m.id)), tables = new Set(ATLAS.TABLES.map((t) => t.id));
  assert.equal(PR.problems.length, 3);
  assert.ok(isT(PR.intro) && isT(PR.source));
  for (const p of PR.problems) {
    const texts = [p.name, ...p.ask, ...p.data.flat(), ...p.hints, ...p.steps, p.answer, p.check, p.structCap, ...p.figs.flatMap((f) => [f.title, f.cap])];
    for (const t of texts) { assert.ok(isT(t), `${p.id}: bilingual text`); assert.ok(!han.test(t.en), `${p.id}: Chinese left in English: ${t.en.slice(0, 60)}`); }
    for (const f of p.figs) assert.ok(['measured', 'computed', 'constants', 'sketch'].includes(f.kind), `${p.id}: provenance on every figure`);
    for (const r of p.table.rows) assert.equal(r.length, p.table.cols.length, `${p.id}: table row width`);
    assert.ok(PR.svg[p.struct] && /currentColor/.test(PR.svg[p.struct]) && !/#000000|#FFFFFF/i.test(PR.svg[p.struct]), `${p.id}: structure follows the theme colour`);
    for (const [h] of p.see) { if (h.startsWith('#m-')) assert.ok(ids.has(h.slice(3)), h); else if (h.startsWith('#t-')) assert.ok(tables.has(h.slice(3)), h); else assert.ok(/^[a-z-]+\//.test(h), h); }
  }
  // ① ethyl acetate: J from the outer lines, shifts from the centres at 250.13 MHz
  const [p1, p2, p3] = PR.problems, q = [1045.29, 1038.14, 1030.99, 1023.86], t = [325.60, 318.48, 311.31];
  near((q[0] - q[3]) / 3, 7.14, 0.005, 'quartet J'); near((t[0] - t[2]) / 2, 7.15, 0.005, 'triplet J');
  near((q[0] + q[3]) / 2 / 250.13, 4.136, 5e-4); near(t[1] / 250.13, 1.273, 5e-4);
  assert.deepEqual([...p1.figs[0].args.groups[0].hz], q); assert.deepEqual([...p1.figs[0].args.groups[2].hz], t);
  // ② 3,3-dimethylbut-1-ene: first-order reading, then the exact three-spin spectrum with the fitted parameters
  const g = p2.figs[1].args.groups, hc = g[0].hz, hab = g[1].hz;
  near(hc[0] - hc[2], 17.46, 0.005); near(hc[1] - hc[3], 17.46, 0.005); near(hc[0] - hc[1], 10.63, 0.005); near(hc[2] - hc[3], 10.63, 0.005);
  near(hab[0] - hab[2], 17.46, 0.005); near(hab[0] - hab[1], 1.48, 0.005); near(hab[4] - hab[6], 10.62, 0.005); near(hab[6] - hab[7], 1.50, 0.005);
  near((hc[0] + hc[3]) / 2 / 250.13, 5.853, 5e-4); near((hab[0] + hab[1] + hab[2] + hab[3]) / 4 / 250.13, 4.913, 5e-4); near((hab[4] + hab[5] + hab[6] + hab[7]) / 4 / 250.13, 4.829, 5e-4);
  const lines = threeSpin([5.8509 * 250.13, 4.9141 * 250.13, 4.8295 * 250.13], { '01': 17.45, '02': 10.66, '12': 1.47 }).map((l) => l[0]);
  for (const o of [...hc, ...hab]) assert.ok(Math.min(...lines.map((l) => Math.abs(l - o))) < 0.02, `exact fit reproduces ${o} Hz`);
  assert.ok(p2.steps.some((s) => /0\.004 Hz/.test(s.zh) && /0\.004 Hz/.test(s.en)), 'fit quality quoted');
  // first-order J against the exact fit: a different J pattern would not reproduce the lines
  const wrong = threeSpin([5.8509 * 250.13, 4.9141 * 250.13, 4.8295 * 250.13], { '01': 10.66, '02': 17.45, '12': 1.47 }).map((l) => l[0]);
  assert.ok([...hab].some((o) => Math.min(...wrong.map((l) => Math.abs(l - o))) > 1), 'swapping cis and trans breaks the fit');
  // ③ C15H22O2: 15 carbons, 22 hydrogens, five degrees of unsaturation, every HSQC peak on a table row
  const c13 = p3.figs[1].args.sticks.map((s) => s[0]), rows = p3.table.rows;
  assert.equal(c13.length, 15); assert.equal(new Set(c13).size, 15);
  assert.deepEqual(JSON.stringify(rows.map((r) => +r[1]).sort((a, b) => a - b)), JSON.stringify([...c13].sort((a, b) => a - b)), 'every carbon assigned once');
  const H = p3.figs[0].args.bars.reduce((s, b) => s + b[1], 0); assert.equal(H, 22);
  assert.equal((2 * 15 + 2 - H) / 2, 5);
  for (const [h, c] of p3.figs[2].args.sets.hsqc.peaks) assert.ok(rows.some((r) => Math.abs(+r[1] - c) < 0.01), `HSQC ${h}/${c} on a row`);
  // draw every 2D set in both languages
  for (const win of [W, E]) {
    const G = win.MOLASTRIA_SPECTRA_GENS, K = win.MOLASTRIA_SPECTRA_KIT, f = win.MOLASTRIA_SPECTRA_PRACTICE.problems[2].figs[2], view = G.pr2d(f.args);
    for (const x of Object.keys(f.args.sets)) { const r = view.draw({ x }); const svg = K.plot(r.plots[0]).svg; assert.ok(!/NaN|undefined/.test(svg), x); }
  }
});

test('mobile UI: layout order, same-hash card/chip taps, and clear-filter button', () => {
  const html = readFileSync(new URL('index.html', dir), 'utf8');
  const css = readFileSync(new URL('spectra.css', dir), 'utf8');
  const methodsPos = html.indexOf('id="sp-methods"');
  const ladderPos = html.indexOf('id="sp-ladder"');
  const questionsPos = html.indexOf('id="sp-questions"');
  assert.ok(methodsPos > 0 && ladderPos > 0 && questionsPos > 0, 'all three sections exist');
  assert.ok(methodsPos < ladderPos && ladderPos < questionsPos, '#sp-methods precedes #sp-ladder and #sp-questions');
  assert.match(css, /@media\s*\(max-width:\s*959px\)\s*\{[\s\S]*?\.sp-grid\{[^}]*max-height:\s*48vh[^}]*overflow-y:\s*auto/);

  function bootMobile(lang) {
    const els = new Map();
    const makeEl = (id = '') => {
      const listeners = new Map();
      const el = {
        id,
        value: '',
        innerHTML: '',
        textContent: '',
        lang: '',
        hidden: false,
        dataset: {},
        attrs: {},
        scrollCalls: 0,
        focusCalls: [],
        classList: {
          set: new Set(),
          add(c) { this.set.add(c); },
          remove(c) { this.set.delete(c); },
          toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); },
        },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        dispatch(type, event) {
          for (const fn of listeners.get(type) || []) fn(event);
        },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        removeAttribute(k) { delete this.attrs[k]; },
        getAttribute(k) { return this.attrs[k] ?? null; },
        insertAdjacentHTML(_pos, chunk) { this.innerHTML += chunk; },
        querySelector(sel) { return sel === '.sp-pr-sol' ? makeEl() : null; },
        querySelectorAll() { return []; },
        scrollIntoView() { this.scrollCalls++; },
        focus(opts) { this.focusCalls.push(opts || null); },
        getBoundingClientRect() { return { top: 400 }; },
      };
      if (id) els.set(id, el);
      return el;
    };
    const getEl = (id) => (els.has(id) ? els.get(id) : makeEl(id));
    const win = {
      console,
      setTimeout: (fn) => { fn(); return 0; },
      clearTimeout() {},
      matchMedia: (q) => ({ matches: /prefers-reduced-motion/.test(q) }),
      location: { hash: '' },
      history: {
        pushed: [],
        replaced: [],
        pushState(_s, _t, url) { this.pushed.push(url); win.location.hash = url; },
        replaceState(_s, _t, url) { this.replaced.push(url); win.location.hash = url; },
      },
      listeners: new Map(),
      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
      },
      dispatch(type, event) {
        for (const fn of this.listeners.get(type) || []) fn(event);
      },
    };
    win.window = win;
    win.globalThis = win;
    win.document = {
      documentElement: { lang },
      body: { classList: { remove() {} } },
      addEventListener() {},
      getElementById: (id) => getEl(id),
      querySelector: (sel) => {
        if (sel.startsWith('#')) return getEl(sel.slice(1));
        return makeEl();
      },
      querySelectorAll: () => [],
    };
    const ctx = vm.createContext(win);
    const files = [
      'sp-tables.js', 'sp-models.js', 'sp-macro.js', 'sp-computed.js', 'sp-data.js',
      ...readdirSync(dir).filter((f) => /^sp-m-.*\.js$/.test(f)).sort(),
      'sp-atlas.js', 'sp-refs.js', 'sp-measured.js', 'sp-plot.js', 'sp-figs.js',
      'sp-gens.js', 'sp-gens2.js', 'sp-gens3.js', 'sp-practice.js', 'spectra.js',
    ];
    for (const f of files) vm.runInContext(readFileSync(new URL(f, dir), 'utf8'), ctx, { filename: f });
    return { win, getEl };
  }

  for (const [lang, expectedLabel] of [['zh-CN', '清除筛选'], ['en', 'Clear filter']]) {
    const { win, getEl } = bootMobile(lang);
    const grid = getEl('sp-grid');
    const reader = getEl('sp-reader');
    const qInput = getEl('sp-q');
    const fams = getEl('sp-fams');
    const ladder = getEl('sp-ladder');
    const questions = getEl('sp-questions');

    // 1. Mobile tap on a method card pushes history, scrolls to reader, and focuses reader.
    let prevented = false;
    grid.dispatch('click', {
      button: 0,
      preventDefault() { prevented = true; },
      target: { closest: (sel) => (sel === 'a.sp-card[data-id]' ? { dataset: { id: 'raman' } } : null) },
    });
    assert.equal(prevented, true, `${lang}: primary card click calls preventDefault`);
    assert.equal(win.location.hash, '#m-raman');
    assert.deepEqual(win.history.pushed, ['#m-raman']);
    assert.equal(reader.scrollCalls, 1);
    assert.equal(reader.focusCalls[0]?.preventScroll, true);

    // 2. Re-tapping the same active card still scrolls and focuses reader without duplicating pushState.
    prevented = false;
    grid.dispatch('click', {
      button: 0,
      preventDefault() { prevented = true; },
      target: { closest: (sel) => (sel === 'a.sp-card[data-id]' ? { dataset: { id: 'raman' } } : null) },
    });
    assert.equal(prevented, true, `${lang}: same-hash card re-tap calls preventDefault`);
    assert.equal(win.history.pushed.length, 1, `${lang}: same-hash re-tap does not duplicate pushState`);
    assert.deepEqual(win.history.replaced, ['#m-raman']);
    assert.equal(reader.scrollCalls, 2, `${lang}: same-hash re-tap triggers scrollTo`);
    assert.equal(reader.focusCalls.length, 2);

    // 3. Same-hash chip clicks in #sp-ladder and #sp-questions scroll to reader.
    for (const container of [ladder, questions]) {
      const before = reader.scrollCalls;
      prevented = false;
      container.dispatch('click', {
        button: 0,
        preventDefault() { prevented = true; },
        target: { closest: (sel) => (sel === 'a.sp-chip[href^="#m-"]' ? { getAttribute: () => '#m-raman' } : null) },
      });
      assert.equal(prevented, true, `${lang}: same-hash chip click in #${container.id} prevented`);
      assert.equal(reader.scrollCalls, before + 1, `${lang}: same-hash chip click in #${container.id} scrolls to reader`);
    }

    // 4. Modifier-key click on a card is not intercepted.
    prevented = false;
    grid.dispatch('click', {
      button: 0,
      ctrlKey: true,
      preventDefault() { prevented = true; },
      target: { closest: (sel) => (sel === 'a.sp-card[data-id]' ? { dataset: { id: 'ir' } } : null) },
    });
    assert.equal(prevented, false, `${lang}: ctrl+click is not intercepted`);

    // 5. Empty search while a family filter is active shows localized clear-filter button (and no expand button for 0 global matches); clicking restores all 91 methods.
    fams.dispatch('click', {
      target: { closest: (sel) => (sel === 'button[data-fam]' ? { dataset: { fam: 'ms' } } : null) },
    });
    qInput.value = 'zzzznotamethod';
    qInput.dispatch('input', { target: qInput });
    assert.match(grid.innerHTML, /class="sp-empty"/, `${lang}: renders .sp-empty container`);
    assert.match(grid.innerHTML, /data-clear-filter/, `${lang}: renders clear-filter button`);
    assert.doesNotMatch(grid.innerHTML, /data-expand-all/, `${lang}: omits expand button when 0 global matches`);
    assert.ok(grid.innerHTML.includes(`>${expectedLabel}</button>`), `${lang}: button label is ${expectedLabel}`);

    grid.dispatch('click', {
      button: 0,
      preventDefault() {},
      target: { closest: (sel) => (sel === '[data-clear-filter]' ? {} : null) },
    });
    assert.equal(qInput.value, '', `${lang}: clears search input value`);
    assert.equal(qInput.focusCalls.length, 1, `${lang}: returns focus to #sp-q`);
    const cardCount = (grid.innerHTML.match(/<a class="sp-card\b/g) || []).length;
    assert.equal(cardCount, 91, `${lang}: clear filter restores all 91 methods`);

    // 6. Cross-family empty state: IR on Mass spectrometry shows 12 cross-family matches and query-preserving expand button.
    const countEl = getEl('sp-count');
    const crossFam = getEl('sp-cross-fam');
    fams.dispatch('click', {
      target: { closest: (sel) => (sel === 'button[data-fam]' ? { dataset: { fam: 'ms' } } : null) },
    });
    qInput.value = 'IR';
    qInput.dispatch('input', { target: qInput });
    assert.match(grid.innerHTML, /class="sp-empty"/, `${lang}: cross-family empty state renders .sp-empty`);
    assert.match(grid.innerHTML, /data-expand-all/, `${lang}: cross-family empty state renders expand button`);
    assert.match(grid.innerHTML, /data-clear-filter/, `${lang}: cross-family empty state renders clear-filter button`);
    assert.equal(crossFam.hidden, true, `${lang}: #sp-cross-fam stays hidden when active family has 0 matches`);
    assert.equal(crossFam.innerHTML, '', `${lang}: #sp-cross-fam stays empty when active family has 0 matches`);
    const expectedExpandAll = lang === 'en' ? 'Search all 91 methods' : '搜索全部 91 种方法';
    assert.ok(grid.innerHTML.includes(`>${expectedExpandAll}</button>`), `${lang}: expand button label is ${expectedExpandAll}`);
    assert.ok(grid.innerHTML.includes(lang === 'en' ? '12 matches in other families' : '其他家族另有 12 种匹配'), `${lang}: states 12 cross-family matches`);

    grid.dispatch('click', {
      button: 0,
      preventDefault() {},
      target: { closest: (sel) => (sel === '[data-expand-all]' ? {} : null) },
    });
    assert.equal(qInput.value, 'IR', `${lang}: expand-all preserves search input value`);
    assert.doesNotMatch(grid.innerHTML, /class="sp-empty"/, `${lang}: expand-all clears empty state`);
    assert.equal((grid.innerHTML.match(/<a class="sp-card\b/g) || []).length, 12, `${lang}: expand-all shows all 12 IR matches`);

    // 7. Partial cross-family matches: Raman on Vibrational spectroscopy shows 3 cards + count note + #sp-cross-fam status bar button.
    fams.dispatch('click', {
      target: { closest: (sel) => (sel === 'button[data-fam]' ? { dataset: { fam: 'vib' } } : null) },
    });
    qInput.value = 'Raman';
    qInput.dispatch('input', { target: qInput });
    assert.equal((grid.innerHTML.match(/<a class="sp-card\b/g) || []).length, 3, `${lang}: shows 3 Raman matches in vib`);
    assert.ok(countEl.textContent.includes(lang === 'en' ? '2 more in other families' : '其他家族另有 2 种匹配'), `${lang}: #sp-count appends cross-family count`);
    assert.equal(crossFam.hidden, false, `${lang}: unhides #sp-cross-fam status bar container`);
    assert.equal(crossFam.lang, lang, `${lang}: sets lang on #sp-cross-fam`);
    assert.match(crossFam.innerHTML, /data-expand-all/, `${lang}: renders [data-expand-all] inside #sp-cross-fam`);
    const expectedShowAll = lang === 'en' ? 'Show all 5' : '显示全部 5 种';
    assert.ok(crossFam.innerHTML.includes(`>${expectedShowAll}</button>`), `${lang}: partial expand button label is ${expectedShowAll}`);
    assert.doesNotMatch(grid.innerHTML, /class="sp-cross-fam"/, `${lang}: #sp-grid omits .sp-cross-fam`);

    crossFam.dispatch('click', {
      button: 0,
      preventDefault() {},
      target: { closest: (sel) => (sel === '[data-expand-all]' ? {} : null) },
    });
    assert.equal(qInput.value, 'Raman', `${lang}: partial expand-all preserves Raman query`);
    assert.equal((grid.innerHTML.match(/<a class="sp-card\b/g) || []).length, 5, `${lang}: partial expand-all shows all 5 Raman matches`);
    assert.equal(crossFam.hidden, true, `${lang}: #sp-cross-fam hides once expanded to All`);
    assert.equal(crossFam.innerHTML, '', `${lang}: #sp-cross-fam clears once expanded to All`);
    assert.doesNotMatch(grid.innerHTML, /class="sp-cross-fam"/, `${lang}: .sp-cross-fam remains absent from #sp-grid`);

    // 8. Chip and hash navigation clears incompatible query, but keeps compatible query when opening a method.
    fams.dispatch('click', {
      target: { closest: (sel) => (sel === 'button[data-fam]' ? { dataset: { fam: 'ms' } } : null) },
    });
    qInput.value = 'IR';
    qInput.dispatch('input', { target: qInput });
    win.location.hash = '#m-xps';
    win.dispatch('hashchange', {});
    assert.equal(qInput.value, '', `${lang}: hash navigation clears incompatible query`);
    assert.match(grid.innerHTML, /data-id="xps"/, `${lang}: hash navigation renders target card in grid`);

    // Same-hash chip click also clears incompatible query.
    fams.dispatch('click', {
      target: { closest: (sel) => (sel === 'button[data-fam]' ? { dataset: { fam: 'ms' } } : null) },
    });
    qInput.value = 'IR';
    qInput.dispatch('input', { target: qInput });
    ladder.dispatch('click', {
      button: 0,
      preventDefault() {},
      target: { closest: (sel) => (sel === 'a.sp-chip[href^="#m-"]' ? { getAttribute: () => '#m-xps' } : null) },
    });
    assert.equal(qInput.value, '', `${lang}: same-hash chip click clears incompatible query`);
    assert.match(grid.innerHTML, /data-id="xps"/, `${lang}: same-hash chip click renders target card in grid`);

    // Compatible query is preserved when navigating to a matching out-of-family method.
    fams.dispatch('click', {
      target: { closest: (sel) => (sel === 'button[data-fam]' ? { dataset: { fam: 'ms' } } : null) },
    });
    qInput.value = 'Raman';
    qInput.dispatch('input', { target: qInput });
    win.location.hash = '#m-raman';
    win.dispatch('hashchange', {});
    assert.equal(qInput.value, 'Raman', `${lang}: compatible query is preserved on hash navigation`);
    assert.match(grid.innerHTML, /data-id="raman"/, `${lang}: target card is visible after resetting family`);
  }
});

test('index: sp-index.js is fresh, matches all 91 sp-m-*.js methods, and html has 8 boot scripts', () => {
  const html = readFileSync(new URL('index.html', dir), 'utf8');
  const bootScripts = [...html.matchAll(/<script src="(sp-[^"]+|spectra\.js)" defer><\/script>/g)].map((m) => m[1]);
  assert.deepEqual(bootScripts, [
    'sp-tables.js', 'sp-models.js', 'sp-computed.js', 'sp-data.js',
    'sp-index.js', 'sp-plot.js', 'sp-figs.js', 'spectra.js',
  ]);

  const actual = readFileSync(new URL('sp-index.js', dir), 'utf8');
  const expected = buildIndexCode(dir);
  assert.equal(actual, expected, 'public/spectra/sp-index.js is stale — run: node tools/spectra/build-index.mjs');

  const win = { console };
  win.window = win;
  win.globalThis = win;
  vm.runInContext(actual, vm.createContext(win), { filename: 'sp-index.js' });
  const idx = win.MOLASTRIA_SPECTRA_INDEX;
  assert.equal(idx.length, 91);

  const fullById = Object.fromEntries(METHODS.map((m) => [m.id, m]));
  const genKind = {};
  for (const [k, list] of Object.entries(D.genKinds)) for (const g of list) genKind[g] = k;
  const figKey = (f) => (f.gen ? 'gen' : Object.keys(D.figKinds).find((k) => f[k] != null));
  const kindOf = (f) => f.kind || (f.gen ? genKind[f.gen] : D.figKinds[figKey(f)]) || 'sketch';

  for (const e of idx) {
    const m = fullById[e.id];
    assert.ok(m, `index method ${e.id} exists in sp-m-*.js`);
    assert.equal(e.fam, m.fam);
    assert.equal(e.file, `sp-m-${m.fam}.js`);
    assert.equal(!!e.core, !!m.core);
    assert.equal(e.abbr || '', m.abbr || '');
    assert.equal(e.name.zh, m.name.zh);
    assert.equal(e.name.en, m.name.en);
    assert.equal(e.one.zh, m.one.zh);
    assert.equal(e.one.en, m.one.en);
    assert.deepEqual([...e.figKinds].sort(), [...new Set((m.figs || []).map(kindOf))].sort());
    assert.equal(e.figCount, (m.figs || []).length);
    assert.equal(e.table || '', m.table || '');
    assert.equal(typeof e.tells, 'string');
  }
});

test('lazy loader: 8-script boot, deduplication, stale switch cancellation, search parity, and deep links', async () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  function bootLazy({ hash = '', deferScripts = false, useIO = true } = {}) {
    const els = new Map();
    const dynamicEls = new Map();
    const makeEl = (id = '', tag = 'div') => {
      const listeners = new Map();
      const el = {
        id,
        tagName: tag.toUpperCase(),
        value: '',
        innerHTML: '',
        textContent: '',
        lang: '',
        open: false,
        hidden: false,
        dataset: {},
        attrs: {},
        scrollCalls: 0,
        focusCalls: [],
        firstChild: null,
        classList: {
          set: new Set(),
          add(c) { this.set.add(c); },
          remove(c) { this.set.delete(c); },
          toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); },
        },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        dispatch(type, event) {
          for (const fn of listeners.get(type) || []) fn(event);
        },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        removeAttribute(k) { delete this.attrs[k]; },
        getAttribute(k) { return this.attrs[k] ?? null; },
        insertAdjacentHTML(_pos, chunk) { this.innerHTML += chunk; },
        querySelector(sel) {
          if (sel === '.sp-pr-sol' || sel === '.sp-view' || sel === '.sp-atlas-body') return makeEl();
          return null;
        },
        querySelectorAll(sel) {
          if (sel === '.sp-fig:not([data-done])') {
            const matches = [...this.innerHTML.matchAll(/data-fig="(\d+)"/g)];
            return matches.map((m) => {
              const figEl = makeEl('', 'figure');
              figEl.dataset.fig = m[1];
              const viewEl = makeEl('', 'div');
              figEl.querySelector = (s) => (s === '.sp-view' ? viewEl : null);
              figEl._view = viewEl;
              return figEl;
            });
          }
          return [];
        },
        scrollIntoView() { this.scrollCalls++; },
        focus(opts) { this.focusCalls.push(opts || null); },
        getBoundingClientRect() { return { top: 400 }; },
      };
      if (id) els.set(id, el);
      return el;
    };
    const getEl = (id) => (els.has(id) ? els.get(id) : makeEl(id));

    const loaded = [];
    const pending = new Map();
    const ctxRef = {};
    const execScript = (src, s) => {
      vm.runInContext(readFileSync(new URL(src, dir), 'utf8'), ctxRef.ctx, { filename: src });
      s.onload?.();
    };

    const bodyClasses = new Set(['js-render']);
    const win = {
      console,
      setTimeout,
      clearTimeout,
      requestAnimationFrame: (fn) => { fn(); return 0; },
      matchMedia: (q) => ({ matches: /prefers-reduced-motion/.test(q) }),
      location: { hash },
      history: {
        pushState(_s, _t, url) { win.location.hash = url; },
        replaceState(_s, _t, url) { win.location.hash = url; },
      },
      listeners: new Map(),
      addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
      },
      dispatch(type) {
        for (const fn of this.listeners.get(type) || []) fn({});
      },
      ...(useIO ? {
        IntersectionObserver: class {
          constructor(cb) { this.cb = cb; }
          observe() {}
          unobserve() {}
        },
      } : {}),
    };
    win.window = win;
    win.globalThis = win;
    win.document = {
      readyState: 'complete',
      documentElement: { lang: 'zh-CN' },
      body: { classList: { remove: (c) => bodyClasses.delete(c), has: (c) => bodyClasses.has(c) } },
      head: {
        appendChild(s) {
          loaded.push(s.src);
          if (deferScripts) {
            pending.set(s.src, () => execScript(s.src, s));
          } else {
            queueMicrotask(() => execScript(s.src, s));
          }
          return s;
        },
      },
      createElement(tag) { return makeEl('', tag); },
      addEventListener() {},
      getElementById(id) {
        if (dynamicEls.has(id)) return dynamicEls.get(id);
        const atlasList = els.get('sp-atlas-list');
        if (id.startsWith('t-') && atlasList && atlasList.innerHTML.includes(`id="${id}"`)) {
          const d = makeEl(id, 'details');
          const body = makeEl('', 'div');
          d.querySelector = (s) => (s === '.sp-atlas-body' ? body : null);
          d._body = body;
          dynamicEls.set(id, d);
          return d;
        }
        const refsEl = els.get('sp-refs');
        if (id.startsWith('ref-') && refsEl && refsEl.innerHTML.includes(`id="${id}"`)) {
          const li = makeEl(id, 'li');
          dynamicEls.set(id, li);
          return li;
        }
        const labList = els.get('sp-lab-list');
        if (id.startsWith('lab-') && labList && labList.innerHTML.includes(`id="${id}"`)) {
          const art = makeEl(id, 'article');
          const re = new RegExp(`id="${id}"[\\s\\S]*?</article>`);
          const m = labList.innerHTML.match(re);
          art.innerHTML = m ? m[0] : '';
          dynamicEls.set(id, art);
          return art;
        }
        return getEl(id);
      },
      querySelector(sel) {
        if (sel.startsWith('#')) return getEl(sel.slice(1));
        return makeEl();
      },
      querySelectorAll: () => [],
    };

    const ctx = vm.createContext(win);
    ctxRef.ctx = ctx;
    const bootFiles = ['sp-tables.js', 'sp-models.js', 'sp-computed.js', 'sp-data.js', 'sp-index.js', 'sp-plot.js', 'sp-figs.js', 'spectra.js'];
    for (const f of bootFiles) vm.runInContext(readFileSync(new URL(f, dir), 'utf8'), ctx, { filename: f });
    return { win, getEl, loaded, pending, bodyClasses };
  }

  // 1. Default #m-ir boot clears body.js-render, renders 33 Core cards, and only fetches vib/atlas/refs.
  {
    const { getEl, loaded, bodyClasses } = bootLazy({ hash: '#m-ir' });
    assert.equal(bodyClasses.has('js-render'), false, 'body.js-render removed after 8 boot scripts');
    const coreCards = (getEl('sp-grid').innerHTML.match(/<a class="sp-card\b/g) || []).length;
    assert.equal(coreCards, 33, 'initial grid renders 33 Core cards synchronously');
    await flush();
    await flush();
    assert.ok(loaded.includes('sp-m-vib.js'), '#m-ir loads sp-m-vib.js');
    for (const forbidden of ['sp-practice.js', 'sp-measured.js', 'sp-gens.js', 'sp-gens2.js', 'sp-gens3.js', 'sp-macro.js', 'sp-m-mag.js', 'sp-m-macro.js']) {
      assert.ok(!loaded.includes(forbidden), `#m-ir does not eagerly load ${forbidden}`);
    }
    assert.match(getEl('sp-method').innerHTML, /id="sp-m-title"[\s\S]*红外吸收光谱/, '#m-ir renders full IR method');

    // Synchronous search in #sp-q requires zero additional script loads.
    const beforeSearch = loaded.length;
    const qInput = getEl('sp-q');
    for (const [q, expectedId] of [['手性', 'cd'], ['chiral', 'cd'], ['GC-MS', 'gcms']]) {
      qInput.value = q;
      qInput.dispatch('input', { target: qInput });
      assert.match(getEl('sp-grid').innerHTML, new RegExp(`data-id="${expectedId}"`), `search "${q}" matches ${expectedId}`);
    }
    assert.equal(loaded.length, beforeSearch, '#sp-q search triggers zero network script loads');
  }

  // 2. Stale method-switch cancellation & script deduplication.
  {
    const { win, getEl, loaded, pending } = bootLazy({ hash: '#m-epr', deferScripts: true });
    // Triggering the same hash again should not duplicate the script tag for sp-m-mag.js.
    win.dispatch('hashchange');
    assert.equal(loaded.filter((s) => s === 'sp-m-mag.js').length, 1, 'deduplicates concurrent sp-m-mag.js requests');
    // Switch to #m-cryoem before sp-m-mag.js finishes.
    win.location.hash = '#m-cryoem';
    win.dispatch('hashchange');
    assert.ok(pending.has('sp-m-macro.js'), 'starts loading sp-m-macro.js for #m-cryoem');
    // Resolve sp-m-macro.js first, then stale sp-m-mag.js second.
    pending.get('sp-m-macro.js')();
    await flush();
    pending.get('sp-m-mag.js')();
    await flush();
    assert.match(getEl('sp-method').innerHTML, /冷冻电镜/, 'stale #m-epr response does not overwrite #m-cryoem');
  }

  // 3. Deep links: #t-ir-groups, #pr-1, #ref-griffiths1983, #lab-epr (G.epr -> sp-m-mag.js).
  {
    const { win, getEl, loaded } = bootLazy({ hash: '#t-ir-groups' });
    await flush();
    await flush();
    assert.ok(loaded.includes('sp-atlas.js'), '#t-ir-groups loads sp-atlas.js');
    const tbl = win.document.getElementById('t-ir-groups');
    assert.equal(tbl.open, true, '#t-ir-groups opens');
    assert.match(tbl._body.innerHTML, /<table class="sp-table"/, '#t-ir-groups populates table');

    win.location.hash = '#pr-1';
    win.dispatch('hashchange');
    await flush();
    await flush();
    assert.ok(loaded.includes('sp-practice.js'), '#pr-1 loads sp-practice.js');
    assert.match(getEl('sp-pr-panel').innerHTML, /aria-labelledby="pr-etoac"/, '#pr-1 renders Problem 1 (etoac)');

    win.location.hash = '#ref-griffiths1983';
    win.dispatch('hashchange');
    await flush();
    await flush();
    assert.ok(loaded.includes('sp-refs.js'), '#ref-griffiths1983 loads sp-refs.js');
    assert.match(getEl('sp-refs').innerHTML, /id="ref-griffiths1983"/, '#ref-griffiths1983 renders reference');

    win.location.hash = '#lab-epr';
    win.dispatch('hashchange');
    await flush();
    await flush();
    assert.ok(loaded.includes('sp-gens.js'), '#lab-epr loads sp-gens.js');
    assert.ok(loaded.includes('sp-m-mag.js'), '#lab-epr loads sp-m-mag.js for G.epr presets');
  }

  // 4. sp-gens3.js loads sp-macro.js first when mounting a cryo-EM figure.
  {
    const { loaded } = bootLazy({ hash: '#m-cryoem', useIO: false });
    await flush();
    await flush();
    await flush();
    const macroIdx = loaded.indexOf('sp-macro.js');
    const gens3Idx = loaded.indexOf('sp-gens3.js');
    assert.ok(loaded.includes('sp-m-macro.js'), '#m-cryoem loads sp-m-macro.js');
    assert.ok(macroIdx >= 0 && gens3Idx > macroIdx, 'sp-macro.js loads before sp-gens3.js');
  }
});

test('accessibility: spectra/index.html loads ../shared-widgets.js before spectra.js and spectra.js uses preserveFocus', () => {
  const html = readFileSync(new URL('index.html', dir), 'utf8');
  const widgetsIdx = html.indexOf('<script src="../shared-widgets.js" defer></script>');
  const spectraIdx = html.indexOf('<script src="spectra.js" defer></script>');
  assert.ok(widgetsIdx >= 0, 'public/spectra/index.html must load ../shared-widgets.js with defer');
  assert.ok(spectraIdx > widgetsIdx, '../shared-widgets.js must appear before spectra.js');

  const js = readFileSync(new URL('spectra.js', dir), 'utf8');
  assert.match(js, /MolAstriaWidgets\?\.preserveFocus/, 'spectra.js must delegate to MolAstriaWidgets.preserveFocus');
  assert.match(js, /#sp-grid a\.sp-card/, 'spectra.js must resolve expand-all focus to #sp-grid a.sp-card');
  assert.match(js, /#sp-fams button\[data-fam=""\]/, 'spectra.js must include All-families button fallback');
  assert.match(js, /#sp-q/, 'spectra.js must include #sp-q fallback and clear-filter focus');
});

test('peak lookup: a position gives the rows of the reference tables that cover it, and nothing else', () => {
  const P = createRequire(import.meta.url)('../public/spectra/sp-peaks.js');
  const w = {};
  new Function('window', readFileSync(new URL('sp-atlas.js', dir), 'utf8'))(w);
  const rows = P.compile(w.MOLASTRIA_SPECTRA_ATLAS.TABLES), names = (q) => P.find(rows, P.parse(q)).map((r) => r[4]);
  assert.deepEqual(names('1715'), ['C=O, ketone', 'C=O, carboxylic acid (dimer)']);
  assert.deepEqual(names('1715 cm⁻¹'), names('1715'));
  assert.equal(names('7.26')[0], 'Residual CDCl₃', 'the solvent comes first: it is the peak most often taken for a signal');
  assert.ok(names('7,26 ppm').includes('Aromatic'), 'a decimal comma works');
  assert.deepEqual(names('170 ppm'), ['C=O of acids, esters, amides']);
  for (const q of ['', '12', '5000', 'NMR', '1715 ppm', '2-propanol', '1,2-dichloroethane']) assert.equal(P.parse(q), null, q);
  assert.deepEqual(names('2024'), []);
  assert.ok(rows.every((r) => r[0] < r[1] && r[3] && r[4]), 'every range is a real interval with a name in both languages');
});
