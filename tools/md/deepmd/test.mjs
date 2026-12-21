// node --test tools/md/deepmd/test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createHash } from 'node:crypto';

const raw = readFileSync(new URL('../../../public/md/md-deepmd-model.js', import.meta.url), 'utf8');
const model = JSON.parse(raw.slice(raw.indexOf('window.MD_CHAIR_MODEL=')+'window.MD_CHAIR_MODEL='.length).trim().slice(0,-1));
const bin = readFileSync(new URL('./cyclohexane.bin',import.meta.url));
const wasm = new WebAssembly.Module(Buffer.from(model.wasm,'base64'));
const get = () => new WebAssembly.Instance(wasm,{}).exports;

test('integrity and one-point parity with the exported PyTorch model',()=>{
  assert.equal(model.sha,createHash('sha256').update(bin).digest('hex'));
  const m = get();
  assert.equal(m.reset(300),1);
  assert.ok(Math.abs(m.read_value(109)+6403.993039016743)<1e-6);
  assert.ok(Math.abs(m.read_value(54)+0.73669339)<1e-6);
  assert.ok(Math.abs(m.read_value(112)-300)<1e-7);
  assert.ok(Number.isNaN(m.read_value(115)));
});

test('one body rotation and a central finite difference',()=>{
  const m = get();
  m.reset(300);
  const start = m.read_value(109), force = m.read_value(54);
  const x = Array.from({length:18},(_,i)=>[0,1,2].map(k=>m.read_value(3*i+k)));
  const energy = a => {
    a.forEach((p,i)=>m.probe_atom(i,...p));
    assert.equal(m.single_point(),1);
    return m.read_value(109);
  };
  assert.ok(Math.abs(energy(x.map(([u,v,w])=>[w+2,u,v-3]))-start)<1e-7);
  const h=1e-5;
  x[0][0]+=h;
  const hi=energy(x);
  x[0][0]-=2*h;
  assert.ok(Math.abs((energy(x)-hi)/(2*h)-force)<1e-5);
  m.probe_atom(6,...x[0]);
  assert.equal(m.single_point(),0);
});

test('NVE, bounds and restart',()=>{
  const m=get();
  assert.equal(m.reset(500),0);
  assert.equal(m.advance(),0);
  m.reset(300);
  const energy=m.read_value(111);
  for(let j=0;j<100;j++) {
    assert.equal(m.advance(),1);
    assert.ok(Math.abs(m.read_value(111)-energy)<.01);
  }
  assert.equal(m.read_value(108),50);
  assert.equal(m.reset(150),1);
  assert.equal(m.read_value(108),0);
});
