import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import WB from '../public/workbench/wb-struct.js';
import lab from '../public/workbench/materials-core.js';

const sample = () => JSON.parse(readFileSync(new URL('../public/workbench/si-mace-report.json', import.meta.url)));
const job = { model: 'mace-mp-small', relax: 'cell', fmax: 0.05, steps: 40 };

test('workbench cell and immutable job match the real Si calculation', async () => {
  const fr = WB.crystal('si');
  const req = lab.request(WB, fr, job);
  fr.atoms[0].x += 0.2;
  const record = await lab.verify(sample());
  assert.deepEqual(record.request, req);
  assert.notEqual(lab.request(WB, fr, job).params.structure, req.params.structure);
  const r = record.result;
  assert.ok(r.converged && r.steps >= 1 && r.history[0].energy_ev > r.energy_ev);
  assert.equal(r.n_atoms, 8);
  assert.ok(Math.abs(r.energy_per_atom_ev * 8 - r.energy_ev) < 1e-7);
  assert.ok(Math.abs(r.stress_gpa.reduce((s,v,i) => s + v[i], 0) + 3 * r.pressure_gpa) < 1e-8);
  assert.equal(lab.forces(r).length, 8);
  assert.equal(lab.forces(r)[0].at(-1), Math.hypot(...r.forces_ev_a[0]));
  const output = WB.parseAny(r.final_poscar, 'POSCAR').frames[0];
  assert.ok(Math.abs(WB.cellParams(output.cell).volume - r.volume_a3) < 1e-7);
  const replay = WB.parseAny(req.params.structure, 'POSCAR').frames[0];
  assert.deepEqual(lab.request(WB, replay, job), req);
});
test('reports reject altered records, mismatched results, corrupt matrices and test predictions', async () => {
  const r = sample();
  const copy = await lab.report(r.request, { result: r.result, cached: true });
  assert.ok((await lab.verify(copy)).cached);
  copy.result.energy_ev = 0;
  await assert.rejects(lab.verify(copy), /digest/);
  for (const change of [{ model: 'chgnet' }, { relax: 'none' }, { job: 'opt' }, { fake: true },
    { stress_gpa: [[1,2,3]] }, { forces_ev_a: [] }, { positions_a: [] }, { pressure_gpa: NaN }]) {
    await assert.rejects(lab.report(r.request, { result: { ...sample().result, ...change } }), /result/);
  }
  const s = sample();
  for (const override of [{ structure: s.request.params.structure + ' ' }, { steps: 5 }, { fmax: 0.02 }]) {
    await assert.rejects(lab.report({ ...s.request, params: { ...s.request.params, ...override } }, s), /result/);
  }
  s.result.provenance.input_sha256 = '0'.repeat(64);
  await assert.rejects(lab.report(s.request, s), /result/);
});
test('accept only the requested neutral ordered periodic calculation with explicit model limits', () => {
  const fr = WB.crystal('si');
  for (const override of [{ model:'constructor' }, { relax:'unknown' }, { steps:101 }, { fmax:0.001 }, { charge:1 }, { mult:2 }, { model:'crystal-emt' }])
    assert.throws(() => lab.request(WB, fr, { ...job, ...override }));
  for (const bad of [{ ...fr, cell:null }, { ...fr, crystalWarning:true }, WB.supercell(fr,3,3,3)])
    assert.throws(() => lab.request(WB, bad, job));
  assert.throws(() => lab.request(WB, { ...fr, cell: [[0,0,0],[0,1,0],[0,0,1]] }, job), /volume/);
  assert.throws(() => lab.request(WB, { ...fr, atoms:[{ el:'Og', x:0,y:0,z:0 }] }, { ...job, model:'chgnet' }), /element/);
  fr.atoms[0].frozen = true;
  assert.throws(() => lab.request(WB, fr, job), /frozen/);
  for (const model of Object.keys(lab.MODELS)) {
    const req = lab.request(WB, WB.crystal('cu'), { model, relax:'none' });
    assert.equal(req.job, 'crystal');
    assert.deepEqual(Object.keys(req.params).sort(), ['format','relax','structure']);
  }
});
