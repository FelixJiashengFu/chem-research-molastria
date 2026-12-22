// node --test tools/thermo-test.mjs tools/ensemble-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import C from '../public/code/code-core.js';
import TH from '../public/code/thermo-core.js';
import E from '../public/code/ensemble-core.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const file = (name) => ({ name, text: read('thermo-fixtures/' + name) });
const fixtures = ['anti', 'gauche'].map((n) => file('xtb-' + n + '-ohess.out'));
const pbe0 = JSON.parse(file('butane-pbe0.json').text);
const ref = JSON.parse(file('goodvibes-ref.json').text);
const pair = () => {
  const items = E.readFiles(fixtures);
  items[1].g = 2;
  return items;
};
const close = (a, b, eps = 1e-10) => assert.ok(Math.abs(a - b) < eps, a + ' vs ' + b);
const rejects = (fn, code) => assert.throws(fn, (e) => e.code === code, code);

test('example includes exact xTB excerpts with diagnostic flags and energies for their own geometries', () => {
  const window = {};
  runInNewContext(read('../public/code/ensemble-example.js'), { window });
  const eg = JSON.parse(JSON.stringify(window.MolAstriaButane));
  assert.deepEqual(eg.pbe0, pbe0);
  assert.deepEqual(eg.files.map((s) => s.text), fixtures.map((s) => s.text));
  assert.deepEqual(eg.files.map((s) => s.name), ['anti.out', 'gauche.out']);
  for (const r of E.readFiles(eg.files)) {
    assert.equal(r.info.freqs.length, 36);
    assert.equal(r.info.atoms.length, 14);
    assert.equal(r.charge, 0);
    assert.equal(r.mult, 1);
    assert.equal(r.sigma, 2);
    assert.equal(r.ieee, true);
    assert.deepEqual(r.info.from, ['sigma', 'mass', 'rot']);
    assert.equal(r.info.mass, 58.1223511);
    assert.equal(r.level, 'GFN2-xTB');
  }
});

test('xTB concatenated outputs keep the final job together, including last frequency print, spin and failure', () => {
  const [a, b] = fixtures.map((x) => x.text);
  const last = b.replace('eigval :', 'eigval : 99.90 ').replaceAll('unpaired electrons                  0', 'unpaired electrons                  2');
  const text = (a + last).replace(/\n/g, '\r\n');
  const parsed = C.parseOutput(text), info = TH.fromOutput(text, parsed);
  assert.equal(info.mult, 3);
  assert.equal(info.pointGroup, 'c2');
  assert.equal(info.freqs.length, 36);
  assert.equal(info.freqs.includes(99.90), false);
  assert.equal(parsed.geoms.length, 1);
  assert.equal(parsed.energy, ref.files[fixtures[1].name]['rrho-grimme'].scf_energy);
  const hess = a + file('xtb-gauche-hess.out').text;
  const isolated = TH.fromOutput(hess, C.parseOutput(hess));
  assert.equal(isolated.mass, null);
  assert.equal(isolated.atoms.length, 0);
  assert.equal(isolated.rotTemps, null);
  assert.equal(C.parseOutput(a + 'abnormal termination of xtb').normal, false);
  assert.equal(C.parseOutput('[ERROR]\nabnormal termination of xtb\n' + a).normal, true);
  assert.equal(C.parseOutput(b.replace('normal termination of xtb', 'abnormal termination of xtb')).normal, false);
});

test('xTB stand-alone --hess pairs by stem independent of file order, with XYZ checks', () => {
  const a = file('xtb-anti-hess.out'), b = file('xtb-gauche-hess.out');
  const x = file('xtb-anti-hess.xyz'), y = file('xtb-gauche-hess.xyz');
  const result = E.calculate(E.readFiles([a, y, b, x]));
  for (const r of result.rows) close(r.G, ref.files[r.name]['rrho-grimme'].qh_gibbs_free_energy);
  rejects(() => E.readFiles([a]), 'missingXYZ');
  rejects(() => E.readFiles([a, y]), 'extraXYZ');
  rejects(() => E.readFiles([a, { ...x, text: y.text }]), 'wrongXYZ');
  rejects(() => E.readFiles([a, { ...x, text: x.text + y.text }]), 'invalidXYZ');
  rejects(() => E.readFiles([a, { ...x, text: '9\nbroken\nC 0 0' }]), 'invalidXYZ');
  rejects(() => E.readFiles([a, { name: 'XTB-ANTI-HESS.log', text: a.text }, x]), 'ambiguous');
  rejects(() => E.readFiles([{ ...a, text: a.text + '[ERROR]' }, x]), 'failed');
  rejects(() => E.readFiles([file('gaussian-hcn-triplet.out')]), 'imaginary');
  rejects(() => E.readFiles([{ ...a, text: 'no vibration' }]), 'frequencies');
});

test('analytical degeneracy, energy-origin invariance and numerical stability at extreme energy gaps', () => {
  const T = 310, RT = TH.R * T / TH.J_TO_AU;
  const b = E.boltzmann([{ G: -1000, g: 1 }, { G: -1000, g: 3 }], T);
  close(b.rows[0].p, 0.25); close(b.rows[1].p, 0.75);
  close(b.G, -1000 - RT * Math.log(4)); close(b.mixing, TH.R * Math.log(4));
  const shifted = (e) => E.boltzmann([{ G: e, g: 1 }, { G: e + 0.0007, g: 1 }], T);
  close(shifted(-1000).rows[0].p, shifted(0).rows[0].p);
  const low = E.boltzmann([{ G: -5000, g: 1 }, { G: 250, g: 5 }], 1);
  assert.deepEqual(low.rows.map((r) => r.p), [1, 0]);
  close(low.G, -5000); close(low.mixing, 0);
  rejects(() => E.boltzmann([{ G: -100, g: 1.5 }], 298), 'degeneracy');
  rejects(() => E.boltzmann([{ G: Infinity, g: 1 }], T), 'energy');
  rejects(() => E.boltzmann([{ G: 1e308, g: 1 }], T), 'energy');
});

test('matches GoodVibes 4.4.0 get_boltz and independently evaluated <G>−TSmix for 6 temperatures and 3 energy models', () => {
  assert.equal(ref.ensemble.length, 18);
  for (const want of ref.ensemble) {
    const entries = pair();
    for (const [i, n] of ['anti', 'gauche'].entries()) entries[i].sp = want.model === 'pbe0'
      ? pbe0.energy_Eh[n] : C.parseOutput(file('xtb-' + n + '-ohess_sp.out').text).energy;
    const r = E.calculate(entries, { spc: want.model !== 'gfn2', T: want.T });
    close(r.rows[0].p, want.anti);
    close(r.rows[1].p, 1 - want.anti);
    close(r.mixing, want.mixing, 1e-8);
    close(r.G, want.G);
  }
});

test('uniform standard-state shifts preserve fractions; σ and conformer degeneracy act in opposite directions', () => {
  const entries = pair();
  const gas = E.calculate(entries, { start: 50, end: 450, steps: 9 }), one = E.calculate(entries, { std: '1M' });
  close(one.G - gas.G, TH.concCorrection(298.15));
  close(gas.rows[0].p, one.rows[0].p);
  entries[1].g *= 2; entries[1].sigma *= 2;
  close(E.calculate(entries).rows[1].p, gas.rows[1].p);
  assert.deepEqual(gas.sweep.map((s) => s.T), [50, 100, 150, 200, 250, 300, 350, 400, 450]);
  for (const s of gas.sweep) close(s.p[0] + s.p[1], 1);
  assert.ok(gas.sweep[0].p[0] > gas.sweep.at(-1).p[0]);
  const rrho = E.calculate(pair(), { qs: 'rrho' });
  close(rrho.rows[0].G, rrho.rows[0].rrhoG);
  close(E.calculate(pair(), { cutoff: 0 }).G, rrho.G);
  const oneSp = E.calculate([{ ...pair()[0], sp: 0 }], { spc: true });
  close(oneSp.G, gas.rows[0].correction);
  assert.equal(oneSp.rows[0].p, 1);
});

test('bad options, transitions, incomplete or inconsistent sets stop the entire calculation', () => {
  const entries = pair();
  for (const bad of [{ T: 0 }, { T: NaN }, { scale: 0 }, { cutoff: null }, { qs: 'other' }, { unit: '__proto__' }, { spc: 'true' }])
    rejects(() => E.calculate(entries, bad), 'options');
  for (const bad of [{ steps: 100000 }, { start: 501 }, { start: -2 }, { end: Infinity }]) rejects(() => E.calculate(entries, bad), 'sweep');
  const invalid = (code, fn) => { const r = pair(); fn(r[1], r[0]); rejects(() => E.calculate(r), code); };
  invalid('duplicate', (b, a) => { b.info.atoms = a.info.atoms; });
  invalid('composition', (b) => { b.info.atoms[0].el = 'Si'; });
  invalid('spinMismatch', (b) => { b.charge = 2; });
  invalid('spinMismatch', (b) => { b.mult = 3; });
  invalid('spin', (b) => { b.charge = null; });
  invalid('spin', (b) => { b.mult = 2; });
  invalid('level', (b) => { b.level = 'GFN1-xTB'; });
  invalid('solvent', (b) => { b.solvent = 'alpb water'; });
  invalid('massMismatch', (b) => { b.info.mass += 1; });
  invalid('imaginary', (b) => { b.info.freqs[0] = -100; });
  invalid('count', (b) => { b.info.freqs.pop(); });
  invalid('frequencies', (b) => { b.info.freqs[0] = NaN; });
  invalid('geometry', (b) => { b.info.atoms[1].y = Infinity; });
  invalid('degeneracy', (b) => { b.g = 0; });
  invalid('sigma', (b) => { b.sigma = 1.5; });
  invalid('energy', (b) => { b.info.energy = null; });
  entries[0].sp = -120;
  rejects(() => E.calculate(entries, { spc: true }), 'sp');
  close(E.calculate(entries).rows[0].E, entries[0].info.energy);
});

test('single-point paste is atomic and keyed by name, including D exponents and a real zero', () => {
  const entries = pair();
  const a = entries[0].name, b = entries[1].name;
  const updated = E.singlePoints(b + '\t-1.23D+02\r\n' + a + '\t0\n', entries);
  assert.deepEqual(updated.map((r) => r.sp), [0, -123]);
  assert.deepEqual(entries.map((r) => r.sp), [null, null]);
  for (const bad of [a + '\t-1', a + '\t-1\n' + a + '\t-2', a + '\t1e999\n' + b + '\t4',
    a + '\t0x10\n' + b + '\t4', 'other\t2', a + '\t3\t4', a + '\t\n' + b + '\t1']) rejects(() => E.singlePoints(bad, entries), 'tsv');
});

test('CSV protects text fields, preserves negative numeric energy and exports the full temperature sweep', () => {
  const rows = pair();
  rows[0].name = '  =x,"a".out'; rows[1].name = '\t+name.out';
  const result = E.calculate(rows, { steps: 4 });
  const csv = E.resultsCSV(result, rows);
  assert.match(csv, /"'\s+=x,""a""\.out"/);
  assert.match(csv, /"'\t\+name.out"/);
  assert.match(csv, /,-13\.66512775853,/);
  assert.equal(csv.trim().split('\r\n').length, 3);
  assert.equal(E.sweepCSV(result).trim().split('\r\n').length, 5);
});

test('saved records reopen as validated inputs only and recalculate even if the stored answers changed', async () => {
  const entries = pair();
  entries[0].sp = pbe0.energy_Eh.anti;
  entries[1].sp = pbe0.energy_Eh.gauche;
  const expected = E.calculate(entries, { T: 373.15, steps: 10, spc: true, qh: true, std: '1M' });
  const json = E.serialize(expected, entries);
  const stale = JSON.parse(json);
  stale.result.G = 42;
  stale.result.rows = [];
  stale.result.sweep = [[0]];
  const loaded = await E.readBlobs([{ name: 'butane.JSON', text: async () => JSON.stringify(stale), size: json.length }]);
  assert.deepEqual(E.calculate(loaded.entries, loaded.options), expected);
  for (const change of [
    (d) => { d.schema = 'foreign'; }, (d) => { d.units.energy = 'eV'; }, (d) => { d.units.temperature = 'F'; },
    (d) => { d.entries[0].info.atoms[0].el = 'bad'; }, (d) => { d.entries[1].info.freqs[0] = null; },
    (d) => { d.entries[1].info.rotTemps = [0, 1, 2]; }, (d) => { d.entries[0].info.masses = []; },
    (d) => { d.result.options.spc = 'false'; }, (d) => { d.entries[0].normal = false; },
  ]) {
    const data = JSON.parse(json); change(data); rejects(() => E.restore(JSON.stringify(data)), 'record');
  }
  await assert.rejects(E.readBlobs([{ name: 'big.out', size: E.limit.file + 1 }]), { code: 'size' });
  await assert.rejects(E.readBlobs([{ name: 'one.json', text: async () => json }, { name: 'also.out', text: async () => '' }]), { code: 'record' });
});

test('real NWChem RHF, UHF and DFT jobs recover integer charge, spin and printed rotor temperatures', () => {
  for (const [name, mult, rot, freqs, energy] of [
    ['rhf-water', 1, [33.514976, 20.937954, 12.887002], [2170.09, 4139.82, 4390.87], -74.965901191765],
    ['b3lyp-water', 1, [29.351985, 20.273493, 11.991164], [2017.13, 3612.39, 3836.85], -75.322775012849],
    ['uhf-o2', 3, [2.047036], [2087.80], -147.634171405837],
    ['uhf-oh', 2, [24.885163], [4064.96], -74.364885688024],
  ]) {
    const r = E.readOutput(name, read('code-fixtures/nwchem73-' + name + '.out'));
    assert.equal(r.mult, mult);
    assert.equal(r.charge, 0);
    assert.equal(r.info.energy, energy);
    assert.deepEqual(r.info.freqs, freqs);
    assert.deepEqual(r.info.rotTemps, rot);
    const s = E.calculate([r]);
    const singlet = TH.compute(TH.molOf(r.info, { mult: 1 }));
    close((s.G - singlet.qhG) * TH.J_TO_AU, -298.15 * TH.R * Math.log(mult), 1e-6);
  }
});
