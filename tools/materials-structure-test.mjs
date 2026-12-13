// Regression tests for the exact structure sent from Workbench to Materials Lab.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const WB = require('../public/workbench/wb-struct.js');
const lab = require('../public/workbench/materials-core.js');
const parse = (text, name = 'POSCAR') => WB.parseAny(text, name).frames[0];
const submit = fr => lab.request(WB, fr, { model: 'chgnet', relax: 'none' }).params.structure;
const unit = ['Cu', '4', '1 0 0', '0 1 0', '0 0 1'];
const pos = (...lines) => [...unit, ...lines].join('\n') + '\n';
const cif = ['data_crystal', '_cell_length_a 4', '_cell_length_b 4', '_cell_length_c 4',
  '_cell_angle_alpha 90', '_cell_angle_beta 90', '_cell_angle_gamma 90', ''].join('\n');
const cols = ['loop_', '_atom_site_type_symbol', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z', ''].join('\n');
const readCif = s => parse(s, 'test.cif');
const clean = fr => assert.doesNotThrow(() => submit(fr));
const blocked = (fr, why = /lossy/) => assert.throws(() => submit(fr), why);

test('POSCAR volume and Cartesian axis factors apply equally to positions and lattice', () => {
  for (const [scale, lengths] of [['-64', [4, 4, 4]], ['4', [4, 4, 4]], ['3 4 5', [3, 4, 5]]]) {
    for (const mode of ['Direct', 'Cartesian']) {
      const text = pos('Cu', '1', mode, '0.5 0.5 0.5 Cu').replace('\n4\n', '\n' + scale + '\n');
      const f = parse(text, '');
      assert.deepEqual(f.cell.map((row, i) => row[i]), lengths);
      const a = parse(submit(f)).atoms[0];
      assert.deepEqual([a.x, a.y, a.z], lengths.map(x => x / 2));
    }
  }
});

test('crystal element names are exact, including elements beyond radon', () => {
  assert.deepEqual(parse(pos('Fr Pa Np', '1 1 1', 'Direct', '0 0 0', '.5 0 0', '0 .5 0')).atoms.map(a => a.el), ['Fr', 'Pa', 'Np']);
  assert.equal(readCif(cif + cols + 'Fe3+ 0 0 0\n').atoms[0].el, 'Fe');
  assert.equal(readCif(cif + cols.replace('type_symbol', 'label') + 'Fe1 0 0 0\n').atoms[0].el, 'Fe');
  for (const symbol of ['Cz', 'Fake', '7']) {
    assert.throws(() => parse(pos(symbol, '1', 'Direct', '0 0 0')), /poscar/);
    assert.throws(() => readCif(cif + cols + symbol + ' 0 0 0'), /cif/);
  }
});

test('bad counts, modes, coordinates and conflicting row labels cannot change the submitted structure', () => {
  for (const fields of [
    ['Cu Fe', '1', 'Direct', '0 0 0'], ['Cu', '0.5', 'Direct', '0 0 0'],
    ['Cu', '2', 'Direct', '0 0 0'], ['Cu', '1', 'Unknown', '0 0 0'],
    ['Cu', '1', 'Direct', '.5 .5'], ['Cu', '1', 'Direct', '0 0 NaN'],
    ['Cu', '1', 'Direct', '0 0 0 Fe'], ['Cu', '1', 'Direct', '0 0 0 F F F'],
  ]) assert.throws(() => parse(pos(...fields)), /poscar/);
  blocked(parse(pos('1', 'Direct', '0 0 0'))); // VASP 4, names inferred from title
  blocked(parse(pos('Cu', '1', 'Direct', '0 0 0', '.5 .5 .5')));
});

test('frozen atoms and partial constraints survive transfer, replication, cutting and project reload', () => {
  const input = flags => parse(pos('Cu', '1', 'Selective dynamics', 'Direct', '0 0 0 ' + flags));
  for (const flags of ['', 'T F', 'x T T']) assert.throws(() => input(flags), /poscar/);
  clean(input('T T T'));
  for (const [flags, reason] of [['F F F', /frozen/], ['T F T', /lossy/]]) {
    const original = input(flags);
    for (const f of [original, WB.supercell(original, 2, 1, 1), WB.slab(original, [1, 0, 0], { layers: 2 })]) {
      blocked(f, reason);
      blocked(WB.unpackProjectFrames(WB.packProjectFrames([f]))[0], reason);
    }
  }
});

test('CIF blank lines, comments and special positions do not drop a site or add false duplicates', () => {
  const sym = "loop_\n_space_group_symop_operation_xyz\n'x,y,z'\n'-x,-y,-z'\n";
  const f = readCif(cif + sym + cols + 'Cu 0 0 0 # special position\n\n# second species\nFe .25 .25 .25\n');
  clean(f);
  assert.deepEqual(parse(submit(f)).atoms.map(a => a.el), ['Cu', 'Fe', 'Fe']);
  assert.deepEqual(WB.symop('x-y, -y, 1/2+z'), [[1, -1, 0, 0], [0, -1, 0, 0], [0, 0, 1, 0.5]]);
  for (const op of ['x,y,zjunk', 'x,y,z+1/0', 'x,x,z', 'x,y,z+']) assert.equal(WB.symop(op), null);
});

test('CIF disordered, incomplete or unresolved structures cannot submit a partial cell', () => {
  const one = 'Cu 0 0 0\n';
  for (const row of ['Fe 0 0 0', 'Cu 1 0 0']) blocked(readCif(cif + cols + one + row));
  blocked(readCif(cif + cols + '_atom_site_occupancy\nCu 0 0 0 0.999\n'));
  blocked(readCif(cif + "_symmetry_space_group_name_H-M 'F m -3 m'\n" + cols + one));
  blocked(readCif(cif + "loop_\n_space_group_symop_operation_xyz\n'x,y,z'\n'x,y,zbad'\n" + cols + one));
  for (const bad of [cif + cols + one + 'Fe .5 .5', cif + cols.replace('_atom_site_fract_y\n', '') + 'Cu 0 0',
    cif + cols + one + cif + cols + one, cif + cols + one + cols + one,
    cif.replace('_cell_angle_gamma 90', '_cell_angle_gamma 180') + cols + one]) {
    assert.throws(() => readCif(bad), /cif/);
  }
});
