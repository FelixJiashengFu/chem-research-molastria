// Unit tests for shared canvasControls adoption and reusable single-pointer reorder controls.
// Usage: node --test tools/canvas-reorder-a11y-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const read = (rel) => readFileSync(new URL(rel, new URL('../', import.meta.url)), 'utf8');

test('Research Atlas map-renderer.js exposes panBy, node-cycling helpers, and data-motion="off" check', () => {
  const src = read('public/research-atlas/app/assets/map-renderer.js');
  assert.match(src, /dataset\.motion === "off"/, 'map-renderer.js checks documentElement.dataset.motion === "off"');
  assert.match(src, /prefers-reduced-motion: reduce/, 'map-renderer.js checks prefers-reduced-motion: reduce');
  assert.match(src, /function panBy\(/, 'map-renderer.js defines panBy');
  assert.match(src, /zoom\.translateBy/, 'map-renderer.js uses d3 zoom.translateBy');
  assert.match(src, /function cycleNode\(/, 'map-renderer.js defines cycleNode');
  assert.match(src, /function getVisibleNodes\(/, 'map-renderer.js defines getVisibleNodes');
  assert.match(src, /function getFocusedNode\(/, 'map-renderer.js defines getFocusedNode');
  assert.match(src, /function clearFocus\(/, 'map-renderer.js defines clearFocus');
});

test('Both Research Atlas quantum chemistry maps load shared-widgets and attach canvasControls with role="application"', () => {
  for (const rel of [
    'public/research-atlas/app/cn-quantum-chem-map/index.html',
    'public/research-atlas/app/na-quantum-chem-map/index.html',
  ]) {
    const html = read(rel);
    assert.match(html, /href="\.\.\/\.\.\/\.\.\/shared-widgets\.css"/, `${rel} loads shared-widgets.css via relative path`);
    assert.match(html, /src="\.\.\/\.\.\/\.\.\/shared-widgets\.js"/, `${rel} loads shared-widgets.js via relative path`);
    assert.match(html, /MolAstriaWidgets\?\.canvasControls\(mapCanvas,/, `${rel} attaches canvasControls to mapCanvas`);
    assert.match(html, /role:\s*"application"/, `${rel} sets role="application" via canvasControls`);
    assert.match(html, /mw-canvas-float/, `${rel} uses mw-canvas-float styling`);
    assert.match(html, /onLeft:/, `${rel} wires onLeft pan handler`);
    assert.match(html, /onRight:/, `${rel} wires onRight pan handler`);
    assert.match(html, /onUp:/, `${rel} wires onUp pan handler`);
    assert.match(html, /onDown:/, `${rel} wires onDown pan handler`);
    assert.match(html, /onPrev:/, `${rel} wires onPrev node-cycling handler`);
    assert.match(html, /onNext:/, `${rel} wires onNext node-cycling handler`);
    assert.match(html, /onActivate:/, `${rel} wires onActivate handler`);
    assert.match(html, /onClear:/, `${rel} wires onClear handler`);
  }
});

test('Study Desk loads shared-widgets and learn-graph.js wires canvasControls with role="group" and data-motion="off"', () => {
  const html = read('public/learn/index.html');
  assert.match(html, /href="\.\.\/shared-widgets\.css"/, 'learn/index.html loads shared-widgets.css');
  assert.match(html, /src="\.\.\/shared-widgets\.js"/, 'learn/index.html loads shared-widgets.js');

  const js = read('public/learn/learn-graph.js');
  assert.match(js, /dataset\.motion === 'off'/, 'learn-graph.js checks documentElement.dataset.motion === "off"');
  assert.match(js, /if \(raf \|\| dead \|\| reducedMotion\(\)\) return;/, 'learn-graph.js gates force-simulation run() on reducedMotion()');
  assert.match(js, /MolAstriaWidgets\.canvasControls\(svg,/, 'learn-graph.js wires MolAstriaWidgets.canvasControls to svg');
  assert.match(js, /role:\s*'group'/, 'learn-graph.js preserves role="group" on .lg-kg-svg');
  assert.match(js, /onLeft:/, 'learn-graph.js wires onLeft pan handler');
  assert.match(js, /onReset:/, 'learn-graph.js wires onReset fit handler');
});

test('Research Atlas nav.js extracts reusable single-pointer reorder helpers for bar and menu modes', () => {
  const nav = read('public/research-atlas/app/assets/nav.js');
  assert.match(nav, /function mvButtons\(/, 'nav.js extracts mvButtons helper');
  assert.match(nav, /function bindReorderButtons\(/, 'nav.js extracts bindReorderButtons helper');
  assert.match(nav, /bindReorderButtons\(pop,\s*"\.ra-sch li",\s*"schools"/, 'nav.js uses bindReorderButtons for schools');
  assert.match(nav, /bindReorderButtons\(box,\s*"\.ra-nav-item",\s*"nav"/, 'nav.js uses bindReorderButtons for nav links');
  assert.match(nav, /ra-reorder-btn/, 'nav.js adds compact reorder toggle button for bar mode');
  assert.match(nav, /ra-reordering/, 'nav.js toggles .ra-reordering class in bar mode');
  assert.match(nav, /aria-live",\s*"polite"/, 'nav.js announces reorder changes via polite live region');
});

test('Quantum World declares explicit ARIA roles on #gl and #bChart canvases while preserving bilingual labels', () => {
  const html = read('public/qchem/world/index.html');
  assert.match(html, /<canvas[^>]*id="gl"[^>]*role="application"[^>]*aria-label="[^"]+"[^>]*data-en-aria="[^"]+"/, '#gl must declare role="application" with bilingual aria-label');
  assert.match(html, /<canvas[^>]*id="bChart"[^>]*role="img"[^>]*aria-label="[^"]+"[^>]*data-en-aria="[^"]+"/, '#bChart must declare role="img" with bilingual aria-label');
});
