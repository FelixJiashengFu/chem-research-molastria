// Run with node --test tools/atlas-ui-sync-test.mjs; no external checkout needed.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { installAtlasUi, QUANTUM_CHEM_MAPS } from './vendor-atlas.mjs';

const local = fileURLToPath(new URL('../public/research-atlas/app/', import.meta.url));
const read = (root, rel) => readFileSync(join(root, rel), 'utf8').replaceAll('\r\n', '\n');

test('atlas sync updates research and roster while preserving the accessible UI on repeated builds', t => {
  const stage = mkdtempSync(join(tmpdir(), 'atlas-ui-'));
  t.after(() => rmSync(stage, { recursive: true, force: true }));
  const write = (rel, body) => {
    mkdirSync(dirname(join(stage, rel)), { recursive: true });
    writeFileSync(join(stage, rel), body);
  };
  const nav = 'assets/nav.js';
  const companies = 'na-companies/index.html';
  const compare = 'compare/index.html';
  write(nav, '  const NAV = [\n    ["new", "01", "Newest", "new/"],\n  ];\n  const SCHOOLS = [\n    ["fresh-school"],\n  ];');
  for (const region of QUANTUM_CHEM_MAPS) {
    write(region + '/index.html', 'obsolete inline map');
    write(region + '/data/network.json', '{"fresh":true}');
  }
  const unlabelled = rel => read(local, rel).replace(/(<div class="tbl-wrap"[^>]*?) tabindex="0" role="region" aria-label=.*?>/g, '$1>');
  write(compare, unlabelled(compare));
  write(companies, '<!-- fresh report -->\n' + unlabelled(companies)
    .replace(/<div class="viz-tip" id="tip"[\s\S]*?(?=  \/\/ map legend filter)/, '<div class="viz-tip" id="tip" hidden></div>\n<script>\n')
    .replace(/  document\.querySelectorAll\('\.plot'\)\.forEach\(.*\n/, '')
    .replace('<main id="main" tabindex="-1">\n', '').replace('</main>\n', ''));

  for (let pass = 0; pass < 2; pass++) {
    installAtlasUi(local, stage);
    assert.match(read(stage, nav), /fresh-school/);
    assert.match(read(stage, nav), /Newest/);
    assert.match(read(stage, nav), /bindReorderButtons/);
    assert.equal(read(stage, companies), '<!-- fresh report -->\n' + read(local, companies));
    assert.equal(read(stage, compare), read(local, compare));
    for (const asset of ['assets/map-renderer.js', 'assets/charts.js', 'canada/graph.js']) {
      assert.equal(read(stage, asset), read(local, asset));
    }
    const charts = read(stage, 'assets/charts.js');
    assert.match(charts, /RA\.svg\s*=\s*svg/);
    assert.match(charts, /\.attr\("role",\s*"img"\)/);
    assert.match(charts, /aria-labelledby/);
    assert.match(charts, /aria-describedby/);
    for (const region of QUANTUM_CHEM_MAPS) {
      assert.equal(read(stage, region + '/index.html'), read(local, region + '/index.html'));
      assert.equal(read(stage, region + '/data/network.json'), '{"fresh":true}');
    }
  }
  write(compare, '<div class="tbl-wrap"></div>');
  assert.throws(() => installAtlasUi(local, stage), /table count changed/);
});
