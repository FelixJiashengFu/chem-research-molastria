import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elements, citationText } from './e2e/markup.mjs';
import { norm, sameTitle } from './reference-text.mjs';

test('titles preserve text, entities, formulas and publisher XML without including metadata tags', () => {
  assert.equal(citationText('Water &amp; H<sub>2</sub>O'), 'Water & H2O');
  assert.equal(norm('Étude <jats:italic>ab initio</jats:italic>'), 'etudeabinitio');
  assert.equal(norm('Chem<!--note-->istry'), 'chemistry');
  assert.equal(citationText('x < y and y > z'), 'x < y and y > z');
  assert.equal(norm('A<style>p { color: red }</style>B'), 'ab');
  assert.equal(sameTitle('Müller, A', 'M�ller A'), true);
  assert.equal(sameTitle('Strasse', 'Stra�e'), false);
  assert.equal(sameTitle('Straße', 'Stra�e'), true);
  assert.equal(sameTitle('A model of water', 'A model'), false);
  assert.equal(sameTitle('A model of water', 'A model', true), true);
  assert.equal(sameTitle('anything', '���', true), false);
});

test('HTML checks read real attributes, including template content, while ignoring script strings and comments', () => {
  const html = '<main lang=en><!-- <p> --><script>const demo = "<span>";</script><template><b title="1 > 0">X</b></template></main>';
  const items = [...elements(html, true)];
  assert.deepEqual(items.map((s) => s.tagName), ['main', 'script', 'template', 'b']);
  assert.equal(items[0].attrs[0].value, 'en');
  assert.equal(items[3].attrs[0].value, '1 > 0');
});
