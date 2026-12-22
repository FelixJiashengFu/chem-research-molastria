import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import M from '../public/atlas/manifest-core.js';

const blob = new Blob(['Synthetic file used only by this test.\n']);
const sha256 = createHash('sha256').update(await blob.text()).digest('hex');
const one = {record_id:'a:1', database:'a', theory_key:'PBE|test', energy_type:'total', has_forces:true,
  has_stress:false, level_of_theory:{method:'PBE'}, license:'CC0-1.0'};
const build = (rows, props = {}) => ({
  n_records:rows.length, file:'fixture.extxyz', format:'extxyz', units:{energy:'eV'}, records:rows, sha256, ...props
});

test('manifest parser counts labels, separates incompatible targets, and keeps exact IDs', () => {
  const second = {...one, record_id:'b:1', database:'b', energy_type:'formation_per_atom',
    energy_field:'formation_energy_per_atom', energy_unit:'eV/atom', has_forces:false, has_stress:true};
  const r = M.inspect(build([one,second]));
  assert.deepEqual([r.n,r.sources,r.forces,r.stress],[2,2,1,1]);
  assert.deepEqual(r.warnings,['mixed']);
  assert.equal(r.groups[1].unit,'eV/atom');
  assert.deepEqual(M.select(r,{group:'0'}).map(x=>x.id),['a:1']);
  assert.deepEqual(M.select(r,{query:'B:1'}).map(x=>x.id),['b:1']);
  assert.equal(M.select(r,{query:'Pbe',group:'1'}).length,1);
  assert.equal(M.select(r,{flagged:true}).length,0);
});

test('count discrepancies, duplicate IDs on either side, legacy labels and missing metadata are explicit', () => {
  const r=M.inspect(build([one,{...one, energy_type:'formation_per_atom', license:null}, {...one,record_id:'c:2',energy_unit:'Ha'}],{n_records:4,sha256:'bad'}));
  for (const flag of ['count','hash','duplicate','mixed','license','legacy','units']) assert.ok(r.warnings.includes(flag),flag);
  assert.equal(r.flagged,3);
  assert.equal(r.duplicates,1);
  assert.ok(M.select(r,{flagged:true})[0].flags.includes('duplicate'));
  assert.equal(M.inspect(build([one])).warnings.length,0);
  assert.deepEqual(M.inspect(build([one],{units:{energy:'Ha'}})).warnings,['units']);
});

test('manifest parser treats dictionaries and filenames as data, rejects malformed or unbounded input', () => {
  const r=M.inspect(build([{...one,record_id:'__proto__',theory_key:'constructor', database:'<tag>'}]));
  assert.equal(r.rows[0].source,'<tag>');
  for (const bad of [null,{},build([]),build([null]),build([{}]),build([{...one,record_id:'x'.repeat(1024)}]),
                    build(new Array(M.LIMITS.records+1)),build([one],{format:'bad'})]) {
    assert.throws(()=>M.inspect(bad),/format/);
  }
});

test('SHA-256 verifies the original bytes independent of the filename and rejects oversized files before reading', async () => {
  const r=M.inspect(build([one]));
  assert.deepEqual(await M.verify(r,blob),{actual:sha256,matches:true});
  assert.equal((await M.verify(r,new Blob(['different']))).matches,false);
  await assert.rejects(M.verify(r,{size:M.LIMITS.data+1,arrayBuffer(){throw Error('unexpected read')}}),/dataSize/);
  await assert.rejects(M.verify({...r,sha256:''},blob),/hash/);
});
