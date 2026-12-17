// Exercise the exact shipped WebAssembly, including the upstream YAML parser and trajectory reader.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const script = read('public/dance/engine.js');
const ctx = {};
runInNewContext(script, ctx);
const bytes = Buffer.from(ctx.DanceWasm, 'base64');
const mod = new WebAssembly.Module(bytes);
const wasm = new WebAssembly.Instance(mod, {}).exports;
function call(request) {
  const buf = Buffer.from(JSON.stringify(request));
  const p = wasm.prepare(buf.length);
  assert.ok(p);
  new Uint8Array(wasm.memory.buffer, p, buf.length).set(buf);
  const size = wasm.run();
  const result = JSON.parse(Buffer.from(wasm.memory.buffer, wasm.output(), size).toString());
  if (result.error) throw Error(result.error);
  return result;
}
const { presets, version } = call({ op: 'catalog' });
const yaml = presets.find((p) => p.id === '21_graphene').yaml;
const load = (text = yaml, seed = 42, parameter = null) => call({ op: 'load', yaml: text, seed, parameter });
const step = (steps) => call({ op: 'step', steps });

test('v0.12.0 is pinned, standalone and reachable across builds', () => {
  assert.equal(version, '0.12.0');
  assert.match(script, /bcd6f651de75976e33e63529c19c01abe4ad2059/);
  assert.ok(script.includes(createHash('sha256').update(bytes).digest('hex')));
  assert.deepEqual(WebAssembly.Module.imports(mod), []);
  assert.equal(ctx.DanceAspirin.conformers.length, 2);
  assert.match(read('public/shared-nav.js'), /'dance', 'dance\/index.html'/);
  assert.match(read('tools/bundle-single.ts'), /file: "dance\/index.html"/);
  assert.match(read('tools/build-seo.ts'), /injectHead\("dance\/index.html"/);
  for (const os of ['macos', 'windows']) {
    const config = JSON.parse(read('desktop/src-tauri/tauri.' + os + '.conf.json'));
    assert.deepEqual(config.bundle.externalBin, ['binaries/particle-dance']);
  }
});

test('all 27 original presets integrate, measure, and round-trip as Extended XYZ', () => {
  assert.equal(new Set(presets.map((p) => p.id)).size, 27);
  for (const p of presets) {
    const start = load(p.yaml);
    const f = step(2);
    assert.equal(f.count, start.count, p.id);
    assert.equal(f.step, 2, p.id);
    assert.ok(f.time > 0 && Number.isFinite(f.thermo.total_energy) && Number.isFinite(f.msd), p.id);
    assert.equal(f.points.length, Math.min(6000, f.count));
    assert.ok(f.bonds.every(([i, j]) => f.points[i] && f.points[j]));
    const { xyz } = call({ op: 'export' });
    const first = call({ op: 'import', xyz });
    const last = call({ op: 'frame', index: first.frames - 1 });
    assert.equal(last.step, 2, p.id);
    assert.equal(last.count, f.count, p.id);
    assert.equal(last.d3, f.d3, p.id);
    assert.throws(() => step(1), /Load a simulation/);
  }
});

test('seed 42 graphene matches native v0.12.0 CPU reference and preserves measurement history', () => {
  const first = load();
  assert.equal(first.count, 392);
  assert.ok(first.bonds.length > 400);
  const ten = step(10);
  assert.ok(Math.abs(ten.thermo.temperature - 0.031917) < 1e-6);
  assert.ok(Math.abs(ten.thermo.total_energy + 2044.528564) < 0.002);
  const rdf = call({ op: 'rdf' });
  assert.equal(rdf.total_gr.length, 96);
  assert.ok(Math.max(...rdf.total_gr) > 1);
  assert.deepEqual(call({ op: 'frame', index: 0 }).thermo, first.thermo);
  assert.equal(step(1).step, 11);
  assert.deepEqual(load().points, first.points);
  assert.deepEqual(step(10).thermo, ten.thermo);
  load(yaml, 17);
  assert.notDeepEqual(step(10).thermo, ten.thermo);
});

test('YAML, parameter scan and resource bounds', () => {
  const p = load().params[0];
  load(yaml, 42, [p.path, p.min]);
  const a = step(12);
  load(yaml, 42, [p.path, p.max]);
  assert.notEqual(step(12).thermo.total_energy, a.thermo.total_energy);
  assert.throws(() => load(yaml, 42, [p.path, p.max + 1]), /range/);
  assert.throws(() => load('invalid: ['));
  assert.throws(() => load(yaml.replace('count: 392', 'count: 999999')), /100000/);
  assert.throws(() => load(' '.repeat(131073)), /128 KiB/);
  assert.throws(() => step(101));
  assert.throws(() => call({ op: 'import', xyz: 'not an XYZ file' }));
  assert.equal(step(1).step, 13, 'validation failures preserve the running simulation');
  assert.equal(wasm.prepare(21 * 1024 * 1024), 0);
});

test('the previous Particle HIVE projects can be loaded without rewriting their YAML', () => {
  const { PRESETS } = createRequire(import.meta.url)('../public/particles/particles-presets.js');
  for (const p of PRESETS) {
    const start = load(p.yaml);
    assert.equal(step(1).count, start.count, p.id);
  }
});

test('accessibility markup and widget hooks are wired in Particle/Dance', () => {
  const html = read('public/dance/index.html');
  const plotJs = read('public/dance/plot.js');
  const danceJs = read('public/dance/dance.js');

  assert.match(html, /href="\.\.\/shared-widgets\.css"/);
  assert.match(html, /src="\.\.\/shared-live\.js"/);
  assert.match(html, /src="\.\.\/shared-widgets\.js"/);

  assert.match(html, /<canvas id="scene"[^>]*role="application"/);
  assert.match(html, /<canvas id="molecule"[^>]*role="application"/);
  assert.doesNotMatch(html, /<p[^>]*id="error"[^>]*role="alert"/);
  assert.doesNotMatch(html, /<p[^>]*role="alert"[^>]*id="error"/);
  assert.doesNotMatch(html, /<p[^>]*id="progress"[^>]*role="status"/);
  assert.doesNotMatch(html, /<p[^>]*role="status"[^>]*id="progress"/);

  assert.match(html, /<input id="values"[^>]*aria-describedby="values-range"/);
  assert.match(html, /<small id="values-range"/);
  const thMatches = html.match(/<th\b[^>]*>/g) || [];
  assert.equal(thMatches.length, 7);
  for (const th of thMatches) {
    assert.match(th, /scope="col"/);
  }

  assert.match(plotJs, /MolAstriaWidgets\?\.canvasControls/);
  assert.match(plotJs, /if \(!ctl\)/);
  assert.match(danceJs, /MolAstriaWidgets\?\.announce/);
  assert.match(danceJs, /politeness:\s*'assertive'/);
  assert.match(danceJs, /key:\s*'dance-batch'/);
  assert.match(danceJs, /debounce:\s*1500/);
});
