// Tests for the pure logic of the Model API page (public/models/models-core.js): the record that lets a reload pick a
// running job up again, the last results kept on the device, the saved form, structures handed over by other pages, the
// next step from a result, whether a molecule fits the calculator in the browser, and the stored real example. The numbers
// that other files hold too are checked against them: the calculator's basis sets (public/qchem/app/index.html), the
// source of the example (tools/chemml-map/molecules.json), the buttons of index.html against the lists in models.js, and
// what the page shows of its first molecule before RDKit is there (against the real RDKit in public/lab/vendor/rdkit/).
//   node --test tools/model-api-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const C = createRequire(import.meta.url)('../public/models/models-core.js');
const page = read('../public/models/models.js');
const html = read('../public/models/index.html');
const NOW = 1_800_000_000_000, MIN = 60000;
const WATER = '3\nwater\nO 0.000 0.000 0.000\nH 0.000 0.000 0.960\nH 0.930 0.000 -0.240\n';

test('frames: several frames, Windows line ends, an empty comment, and a cut file', () => {
  assert.deepEqual(C.frames(WATER), [WATER]);
  assert.equal(C.frames(WATER.replace(/\n/g, '\r\n') + '\n1\n\nHe 0 0 0').length, 2);
  assert.equal(C.frames('1\n\nHe 0 0 0')[0], '1\n\nHe 0 0 0\n');
  assert.deepEqual(C.frames('3\nwater\nO 0 0 0\nH 0 0 1'), [], 'two of three atoms');
  assert.deepEqual(C.frames('C 0 0 0'), []);
  assert.deepEqual(C.frames(undefined), []);
  assert.deepEqual(C.elementsOf(WATER), ['O', 'H']);
});

test('readImport: the hand-off from another page, fresh for ten minutes', () => {
  const item = { xyz: WATER, charge: -1, mult: 2, name: ' water ', smiles: 'O', job: 'opt', from: 'workbench', at: NOW - MIN };
  assert.deepEqual(C.readImport(JSON.stringify(item), NOW), { xyz: WATER, smiles: 'O', charge: -1, mult: 2, name: 'water', job: 'opt', from: 'workbench' });
  assert.equal(C.readImport(JSON.stringify({ ...item, at: NOW - 11 * MIN }), NOW), null, 'too old');
  assert.equal(C.readImport(JSON.stringify({ ...item, at: undefined }), NOW), null, 'no date');
  assert.equal(C.readImport(JSON.stringify({ ...item, at: NOW + 5 * MIN }), NOW), null, 'from the future');
  assert.equal(C.readImport(JSON.stringify({ ...item, xyz: WATER + WATER.replace('water', 'second') }), NOW).xyz, WATER, 'the first frame');
  const bare = C.readImport(JSON.stringify({ smiles: 'CCO', at: NOW }), NOW);
  assert.deepEqual([bare.xyz, bare.smiles, bare.charge, bare.mult], ['', 'CCO', 0, 1], 'a SMILES alone is enough');
  assert.equal(C.readImport(JSON.stringify({ xyz: 'nonsense', at: NOW }), NOW), null);
  const odd = C.readImport(JSON.stringify({ ...item, charge: '1', mult: 0, name: 7 }), NOW);
  assert.deepEqual([odd.charge, odd.mult, odd.name], [0, 1, ''], 'only integers count');
  for (const bad of [null, '', 'not json', '[]', '7', '{}']) assert.equal(C.readImport(bad, NOW), null, String(bad));
});

const step = (model, job, more = {}) => ({ model, job, body: { model, job, smiles: 'CCO' }, ...more });
const RUN = { v: 1, at: NOW - MIN, k: 1, id: '00000000000000e2', steps: [step('uma-s-1p2p1', 'opt'), step('uma-s-1p2', 'opt'), step('aimnet2', 'opt')], done: ['a1'] };

test('readRun: a reload finds the run at the step and job it stopped at', () => {
  const r = C.readRun(JSON.stringify(RUN), NOW);
  assert.deepEqual([r.k, r.id, r.steps.length, r.done], [1, '00000000000000e2', 3, ['a1']]);
  assert.equal(C.readRun(JSON.stringify({ ...RUN, id: '' }), NOW).id, '', 'submitted, but the answer never came');
  assert.equal(C.readRun(JSON.stringify(RUN), NOW + C.STALE + MIN), null, 'the computer dropped it long ago');
  assert.equal(C.readRun(JSON.stringify(RUN), NOW, (m) => m !== 'aimnet2'), null, 'a model this page no longer has');
  for (const bad of [{ ...RUN, v: 2 }, { ...RUN, k: 3 }, { ...RUN, k: -1 }, { ...RUN, id: 'https://evil' }, { ...RUN, steps: [] }, { ...RUN, steps: [{ model: 'a', job: 'opt' }] }, { ...RUN, steps: [{ ...step('a', 'opt'), body: { model: 'b', job: 'opt' } }], k: 0 }]) assert.equal(C.readRun(JSON.stringify(bad), NOW), null);
  assert.equal(C.readRun('{"v":1', NOW), null);
});

test('alone: another tab only waits for the job that was submitted, it never gets steps to submit', () => {
  const one = C.alone(RUN);
  assert.deepEqual([one.steps.length, one.steps[0].model, one.k, one.id, one.done], [1, 'uma-s-1p2', 0, RUN.id, []]);
  assert.ok(C.readRun(JSON.stringify(one), NOW), 'it reads back');
  assert.equal(C.alone({ ...RUN, id: '' }), null, 'nothing submitted, nothing to wait for');
});

const rec = (key, r, at = NOW) => ({ key, at, model: r.model || 'uma-s-1p2p1', zh: '', en: '', r: { job: 'opt', ...r } });

test('recent results: newest first, twelve at most, the same result once', () => {
  let list = [];
  for (let i = 0; i < 15; i++) list = C.addRecent(list, rec(`k${i}`, { energy_ev: -i }));
  assert.equal(list.length, C.KEEP);
  assert.equal(C.KEEP, 12);
  assert.deepEqual([list[0].key, list.at(-1).key], ['k14', 'k3']);
  const again = C.addRecent(list, rec('new', { energy_ev: -5 }));
  assert.equal(again.length, 12, 'a cached result, or a second tab that waited for the same job');
  assert.deepEqual([again[0].key, again.some((x) => x.key === 'k5')], ['new', false]);
  assert.equal(C.addRecent(list, { ...rec('m', { energy_ev: -5 }), model: 'uma-s-1p2' }).length, 12);
  assert.ok(C.addRecent(list, { ...rec('m', { energy_ev: -5 }), model: 'uma-s-1p2' }).some((x) => x.key === 'k5'), 'another model is another result');
  assert.deepEqual(C.readRecent(JSON.stringify([...list, { key: 'x' }, null, 7]), (m, j) => j === 'opt').length, 12);
  assert.deepEqual(C.readRecent(JSON.stringify([rec('a', { job: 'nope' }), rec('b', {})]), (m, j) => j === 'opt').map((x) => x.key), ['b'], 'a calculation the page no longer knows');
  for (const bad of [null, '', '{', '{}', '7']) assert.deepEqual(C.readRecent(bad), []);
  assert.deepEqual(C.readRecent(JSON.stringify([rec('a', {}, 1e20), rec('b', {}, -1), rec('c', {}, 'today')])), [], 'a date that is no date');
});

test('recent results: they stay inside their share of the storage, trajectories go first', () => {
  const big = 'x'.repeat(C.BIG);
  assert.equal(C.slim({ job: 'opt', energy_ev: 1, __i: 3 }).__i, undefined);
  const pmd = C.slim({ job: 'pmd', series: [1, 2], trajectory_pdb: big, final_pdb: 'ATOM' });
  assert.deepEqual([pmd.trajectory_pdb, pmd.final_pdb, pmd.cut, pmd.series.length], [undefined, 'ATOM', true, 2]);
  const md = C.slim({ job: 'md', xyz: WATER.repeat(Math.ceil(C.BIG / WATER.length) + 5) });
  assert.deepEqual([md.xyz, md.cut], [WATER, true], 'the last frame is kept');
  assert.equal(C.slim({ job: 'pmd', sequence: big }), null, 'nothing left to drop');
  const conf = C.slim({ job: 'conf', xyz: WATER + WATER, conformers: [{ xyz: WATER }, { xyz: WATER }] });
  assert.deepEqual([conf.xyz, conf.conformers.length, conf.cut], [undefined, 2, undefined], 'the coordinates were there twice');
  const list = Array.from({ length: 12 }, (_, i) => rec(`k${i}`, { xyz: 'y'.repeat(300000) }));
  const kept = C.fitRecent(list);
  assert.ok(kept.length >= 4 && JSON.stringify(kept).length <= C.ROOM + 400000, `${kept.length} kept`);
  assert.equal(kept[0].key, 'k0', 'the newest');
  assert.equal(C.fitRecent([rec('one', { xyz: big })], 10).length, 1, 'the newest one always');
});

const GROUPS = { charged: { models: ['uma-s-1p2p1', 'uma-s-1p2'], jobs: ['sp', 'opt', 'scan', 'ts'] }, props: { models: ['mace-mdp'], jobs: ['polar', 'ir'] } };

test('readForm: the form opens as it was left, and only with what the page still offers', () => {
  const saved = { v: 1, win: 'charged', model: { charged: 'uma-s-1p2', props: 'gone' }, job: { charged: 'scan', props: 'ir', nowhere: 'opt' }, values: { scan: { atoms: [0, 1, 2, 3], points: null, start: -90 }, ts: { irc: false }, nope: { x: 1 } },
    compare: ['uma-s-1p2', 3], compareOn: true, mode: 'xyz', smiles: '阿司匹林', named: { text: '阿司匹林', smiles: 'CC(=O)Oc1ccccc1C(=O)O', en: 'aspirin', zh: '阿司匹林', source: 'list' }, of: { smiles: 'O', en: 'water', zh: '水' }, xyz: WATER, charge: -1, spin: 2 };
  const f = C.readForm(JSON.stringify(saved), GROUPS);
  assert.deepEqual([f.win, f.model, f.job], ['charged', { charged: 'uma-s-1p2' }, { charged: 'scan', props: 'ir' }]);
  assert.deepEqual(f.values, { scan: { atoms: [0, 1, 2, 3], start: -90 }, ts: { irc: false } }, 'an emptied number field falls back to its default');
  assert.deepEqual([f.compare, f.compareOn, f.mode, f.smiles, f.named.smiles, f.of.en, f.xyz, f.charge, f.spin], [['uma-s-1p2'], true, 'xyz', '阿司匹林', 'CC(=O)Oc1ccccc1C(=O)O', 'water', WATER, -1, 2]);
  assert.equal(C.readForm(JSON.stringify({ v: 1, win: 'dbcata' }), GROUPS).win, '', 'a window with a form of its own');
  for (const bad of [null, '', '{}', '{"v":2}', '[1]']) assert.equal(C.readForm(bad, GROUPS), null);
});

test('follow: frequencies and IR start from the optimised coordinates', () => {
  const OFF = ['H', 'C', 'N', 'O'];
  const opt = { job: 'opt', xyz: WATER, charge: 0, spin: 1, smiles: 'O' };
  assert.deepEqual(C.follow(opt, OFF), { xyz: WATER, charge: 0, mult: 1, smiles: 'O', ir: true });
  assert.equal(C.follow({ ...opt, charge: 1 }, OFF).ir, false, 'the spectrum model takes neutral closed-shell molecules');
  assert.equal(C.follow({ ...opt, spin: 3 }, OFF).ir, false);
  assert.equal(C.follow(opt, ['H', 'C']).ir, false, 'an element it does not know');
  const low = WATER.replace('water', 'rank 1');
  assert.equal(C.follow({ job: 'conf', xyz: low + WATER, conformers: [{ xyz: low }, { xyz: WATER }] }, OFF).xyz, low, 'the lowest conformer');
  assert.equal(C.follow({ job: 'conf', conformers: [{ xyz: low }] }, OFF).xyz, low, 'as kept on the device, without the joined copy');
  assert.deepEqual([C.follow({ ...opt, job: 'freq' }, OFF).mult, C.follow({ ...opt, spin: undefined }, OFF).mult], [1, 1]);
  for (const r of [{ job: 'md', xyz: WATER }, { job: 'rxn', xyz: WATER }, { job: 'opt' }, null]) assert.equal(C.follow(r, OFF), null);
});

test('browserFit: the same basis sets and limit as the calculator in the browser', () => {
  assert.deepEqual(C.browserFit({ C: 2, H: 6, O: 1 }), { ok: true, basis: '6-31G*', n: 57 }, 'ethanol, 57 functions as the calculator counts them');
  assert.deepEqual(C.browserFit({ C: 7, H: 8 }), { ok: true, basis: '6-31G', n: 79 });
  assert.deepEqual(C.browserFit({ C: 9, H: 8, O: 4 }), { ok: true, basis: 'STO-3G', n: 73 });
  assert.deepEqual(C.browserFit({ C: 30, H: 62 }), { ok: false, why: 'size', n: 212 });
  assert.deepEqual(C.browserFit({ C: 6, H: 5, Br: 1 }), { ok: false, why: 'element', out: ['Br'] });
  const app = read('../public/qchem/app/index.html');
  const data = JSON.parse(app.match(/const BASIS_DATA\s*=\s*(\{.*?\});?\s*const MOLS/s)[1]);
  for (const basis of Object.keys(C.BASIS)) for (const el of C.LIGHT) {
    const n = data[basis][el].reduce((s, [l]) => s + ((l + 1) * (l + 2)) / 2, 0);
    assert.equal(C.functions({ [el]: 1 }, basis), n, `${el} in ${basis}`);
  }
  assert.deepEqual(Object.keys(data['6-31G*']).sort(), [...C.LIGHT].sort(), 'H to Ar');
  assert.match(app, new RegExp(`nbf > ${C.BF_MAX}\\)`));
  assert.match(app, /basis: '6-31G\*'/, 'what the calculator starts on');
  assert.match(page, /B3LYP\/6-31G\* 约 30 秒/);
});

test('the finished example is a real result: every number is in tools/chemml-map/molecules.json', () => {
  const { meta, molecules } = JSON.parse(read('./chemml-map/molecules.json')), x = C.EXAMPLE, m = molecules.find((r) => r.smiles === x.r.smiles);
  assert.ok(m, x.r.smiles);
  assert.equal(x.date, meta.date);
  assert.equal(x.program, `tblite ${meta.versions.tblite}`);
  assert.match(meta.method.opt, /^GFN2-xTB \(tblite\)/);
  assert.equal(x.model, 'gfn2-xtb');
  assert.ok(Math.abs(x.r.energy_ev - m.energy_eh * 27.211386245988) < 1e-7);
  assert.deepEqual([x.r.steps, x.r.converged, x.r.fmax_ev_a, x.r.seconds], [m.opt.steps, m.opt.converged, m.opt.fmax, m.seconds]);
  assert.deepEqual([x.r.xtb.gap_ev, x.r.xtb.homo_ev, x.r.xtb.lumo_ev, x.r.xtb.dipole_debye], [m.gap, m.homo, m.lumo, m.dipole]);
  const rows = x.r.xyz.trim().split('\n').slice(2).map((l) => l.split(' '));
  assert.deepEqual(rows.map((r) => r[0]), m.elements);
  assert.deepEqual(rows.map((r) => r.slice(1).map(Number)), m.xyz);
  assert.equal(x.r.fake, undefined);
  assert.match(page, /这是存好的真实结果，不是刚算的/, 'the card says so');
});

/** RDKit's drawing with one path per colour: the same points, a third of the size. This is what index.html holds. */
function compact(svg) {
  const colour = { '#000000': 'currentColor', '#FF0000': '#f00', '#33CCCC': '#3cc' }, lines = new Map(), fills = new Map();
  const put = (map, c, d) => map.set(c, (map.get(c) || '') + d.replace(/\s+/g, ' ').replace(/ ?([MLQ]) ?/g, '$1').replace(/, ?/g, ' ').replace(/\.0(?=\D|$)/g, '').trim());
  for (const [, d, rest] of svg.matchAll(/<path[^>]*? d='([^']+)'([^>]*)>/g)) {
    const stroke = /stroke:(#[0-9A-F]{6})/.exec(rest)?.[1];
    if (stroke) put(lines, colour[stroke], d); else put(fills, colour[/fill='(#[0-9A-F]{6})'/.exec(rest)[1]], d);
  }
  const paths = (map, attr) => [...map].map(([c, d]) => `<path ${attr}="${c}" d="${d}"/>`).join('');
  return `<svg width="340" height="220" viewBox="0 0 340 220" fill="none" stroke-width="1.4">${paths(lines, 'stroke')}${paths(fills, 'fill')}</svg>`;
}

test('the molecule the page opens with is complete before RDKit is there: its stored formula, counts and drawing are RDKit’s own', async () => {
  const dir = new URL('../public/lab/vendor/rdkit/', import.meta.url);
  const R = await createRequire(import.meta.url)(fileURLToPath(new URL('RDKit_minimal.js', dir)))({ wasmBinary: readFileSync(new URL('RDKit_minimal.wasm', dir)) });
  new Function(read('../public/lab/chem.js'))();
  const L = globalThis.ChemLab, [, text, smiles] = page.match(/const EXAMPLE = \{ text: '([^']+)', smiles: '([^']+)'/);
  assert.equal(text, smiles);
  assert.ok(html.includes(`id="m-smiles" value="${smiles}"`), 'what stands in the box');
  assert.deepEqual(L.SEEDS.find((m) => m.smiles === smiles).filter.info, L.describe(R, smiles));
  // the options draw() in models.js uses, without highlights
  const options = new Function('numbers', 'hiAtoms', 'hiBonds', `return ${page.match(/get_svg_with_highlights\(JSON\.stringify\((\{[^}]+\})\)\)/)[1]}`)(false, [], []);
  const m = R.get_mol(smiles), svg = compact(m.get_svg_with_highlights(JSON.stringify(options)));
  m.delete();
  assert.ok(html.includes(`id="m-art" role="img" aria-label="二维结构">${svg}</div>`), `the drawing in index.html should be: ${svg}`);
  // and nothing downloads RDKit by itself: wake() is the only place that asks for it
  assert.equal(page.match(/loadRDKit/g).length, 1);
  assert.doesNotMatch(html, /RDKit_minimal/);
});

test('index.html: every goal names a window and a calculation that models.js has, and the page keeps its promises', () => {
  const group = (w) => page.match(new RegExp(`^    ${w}: \\{ name: '[^']+', charged: (?:true|false), models: \\[([^\\]]*)\\], jobs: (.*?),?$`, 'm'));
  const goals = [...html.matchAll(/<button type="button" data-win="(\w+)" data-job="(\w+)"(?: data-model="([\w-]+)")? aria-pressed="false">/g)];
  assert.deepEqual(goals.map((g) => g[2]), ['opt', 'freq', 'ir', 'conf', 'rxn', 'ipea', 'pmd']);
  for (const [, win, job, model] of goals) {
    const g = group(win);
    assert.ok(g, win);
    assert.ok(g[2].includes(`'${job}'`) || (g[2].includes('GEOM') && /'sp', 'opt', 'freq', 'conf', 'scan', 'md', 'rxn'/.test(page) && ['opt', 'freq', 'conf', 'rxn'].includes(job)), `${win} does ${job}`);
    if (model) assert.ok(g[1].includes(`'${model}'`), `${win} has ${model}`);
  }
  // goal, then molecule, calculation and model; the windows come last, with the addresses other pages link to
  const at = ['id="m-goals"', 'id="m-smiles"', 'id="m-job"', 'id="m-model"', 'id="m-run"', 'id="m-tabs"'].map((s) => html.indexOf(s));
  assert.ok(at.every((i, k) => i > 0 && (!k || i > at[k - 1])), String(at));
  for (const w of ['charged', 'neutral', 'organic', 'props', 'xtb', 'protein']) assert.ok(html.includes(`role="tab" data-win="${w}"`), w);
  assert.match(html, /<p class="md-disclaim">[^\n]*不是 DFT 计算/);
  assert.doesNotMatch(html, /[六七]个窗口/, 'the page counts the windows it shows');
  assert.ok(html.indexOf('src="models-core.js"') > 0 && html.indexOf('src="models-core.js"') < html.indexOf('src="models.js"'));
});

test('models-core.js has no Chinese a visitor could see: i18n-extract does not read it', () => {
  const code = read('../public/models/models-core.js').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.deepEqual((code.match(/'[^'\n]*[㐀-鿿][^'\n]*'/g) || []), [`'${C.EXAMPLE.zh}'`], 'only the name of the example, which has an English one beside it');
});

test('results stay on this device: none of the keys is in the cloud sync', () => {
  const sync = read('../public/sync/sync-core.js');
  for (const k of Object.values(C.KEYS)) assert.ok(!sync.includes(k), k);
});
