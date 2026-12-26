// 3D 查看器（workbench.js、viewer/mol3d.js、viewer/molstar.js）接入 MolAstriaWidgets.canvasControls 的回归测试。
//   node --test tools/viewer-canvas-controls-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

test('all pages mounting mol3d.js or molstar.js include shared-widgets.css and shared-widgets.js', () => {
  const pages = [
    'public/workbench/index.html',
    'public/models/index.html',
    'public/md/index.html',
    'public/code/index.html',
    'public/quantum/biology/index.html',
    'public/molecule/index.html',
  ];
  for (const page of pages) {
    const html = read(page);
    assert.match(html, /shared-widgets\.css/, `${page} should load shared-widgets.css`);
    assert.match(html, /shared-widgets\.js/, `${page} should load shared-widgets.js`);
    const widgetsIdx = html.indexOf('shared-widgets.js');
    const viewerIdx = Math.min(
      ...[html.indexOf('viewer/mol3d.js'), html.indexOf('viewer/molstar.js')].filter((i) => i >= 0),
    );
    assert.ok(widgetsIdx < viewerIdx, `${page} should load shared-widgets.js before viewer scripts`);
  }
});

test('mol3d.js wires canvasControls to .m3-stage with rotate/pan/zoom/reset and cleans up in destroy()', () => {
  const src = read('public/viewer/mol3d.js');
  assert.match(src, /MolAstriaWidgets\?\.canvasControls\?\.\(stage,/);
  assert.match(src, /compact:\s*true/);
  assert.match(src, /viewer\.rotate\(/);
  assert.match(src, /viewer\.translateScene\(/);
  assert.match(src, /viewer\.zoom\(/);
  assert.match(src, /viewer\.zoomTo\(\)/);
  assert.match(src, /e\?\.shiftKey\s*\?\s*panView\(/);
  assert.match(src, /viewer\.setView\(\[\.\.\.viewer\.getView\(\)\.slice\(0, 4\), 0, 0, 0, 1\]\)/);
  assert.match(src, /destroy\(\)\s*\{\s*ctl\.destroy\(\);/);
});

test('molstar.js wires canvasControls to .ms-stage, respects prefers-reduced-motion, updates help text, and cleans up in destroy()', () => {
  const src = read('public/viewer/molstar.js');
  assert.match(src, /stageBox\s*=\s*el\.querySelector\('\.ms-stage'\)/);
  assert.match(src, /MolAstriaWidgets\?\.canvasControls\?\.\(stageBox,/);
  assert.match(src, /compact:\s*true/);
  assert.match(src, /plugin\.canvas3d\?\.camera/);
  assert.match(src, /cam\.setState\(nextSnap,\s*stepDur\(\)\)/);
  assert.match(src, /reduced\(\)\s*\?\s*0\s*:/);
  assert.match(src, /plugin\.managers\.camera\.reset/);
  assert.match(src, /e\?\.shiftKey\s*\?\s*panCam\(/);
  assert.match(src, /Shift\+Arrow \(pan\)/);
  assert.match(src, /dead\s*=\s*true;\s*ctl\?\.destroy\(\);/);
});

test('workbench.js wires canvasControls to .wb-stage with 3Dmol camera controls and updated help copy', () => {
  const src = read('public/workbench/workbench.js');
  assert.match(src, /MolAstriaMol3D\?\.cameraControls\?\.\(stage, \(\) => current\(\) && v/);
  assert.match(src, /MolAstriaMol3D\.resetCamera\(v, true\)/);
  assert.match(src, /fit: \(\) => ctl\?\.reset\(\)/);
  assert.match(src, /view\.mountControls\(\);/);
  assert.match(src, /stage\.dataset\.mwCanvas\s*\?\s*'application'\s*:\s*'img'/);
  assert.match(src, /Shift\+Arrow \(pan\)/);
});
