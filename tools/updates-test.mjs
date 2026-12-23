// 最近更新（public/updates/）：数据完整、中英齐全、地址和锚点都在、章数对得上源文件、shared-nav.js 的 UPDATES_LATEST 是最新一条；
// 纯逻辑（存档清洗、进度圈、新条目、自动弹出、日期分组）。
//   node --test tools/updates-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const C = require('../public/updates/updates-core.js');
const root = new URL('../public/', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const ctx = { window: {} };
vm.runInNewContext(read('updates/updates-data.js'), ctx);
const { items } = ctx.window.MOLASTRIA_UPDATES;
const ui = read('updates/updates.js');
const ICONS = new Set([...ui.slice(ui.indexOf('const ICONS'), ui.indexOf('};', ui.indexOf('const ICONS'))).matchAll(/^\s+(\w+): '/gm)].map((m) => m[1]));
const CJK = /[一-鿿]/;

test('every item is complete and bilingual', () => {
  assert.ok(items.length >= 5);
  const ids = new Set();
  for (const x of items) {
    assert.ok(/^[a-z0-9-]+$/.test(x.id) && !ids.has(x.id), `id ${x.id}`);
    ids.add(x.id);
    assert.match(x.date, /^\d{4}-\d{2}-\d{2}$/, x.id);
    assert.ok(['find', 'learn', 'explore', 'models', 'make'].includes(x.group), `${x.id} group`);
    assert.ok(ICONS.has(x.icon), `${x.id} icon ${x.icon}`);
    assert.ok((CJK.test(x.zh) || x.zh === x.en) && x.en && !CJK.test(x.en), `${x.id} title`); // a proper name (NequIP) can be the same in both
    for (const k of ['note', 'more']) {
      assert.ok(Array.isArray(x[k]) && x[k].length === 2, `${x.id} ${k}`);
      assert.ok(CJK.test(x[k][0]), `${x.id} ${k} zh`);
      assert.ok(x[k][1].length > 10 && !/[一-鿿]{2}/.test(x[k][1]), `${x.id} ${k} en`);
    }
    assert.ok(x.more[0].length > x.note[0].length, `${x.id}: more says more than note`);
  }
});

test('newest first, and shared-nav.js knows the newest date', () => {
  for (let i = 1; i < items.length; i++) assert.ok(items[i - 1].date >= items[i].date, `${items[i].id} out of order`);
  const nav = read('shared-nav.js');
  assert.equal(nav.match(/UPDATES_LATEST = '([\d-]+)'/)[1], C.latest(items));
});

test('every path exists, and anchors are on the page', () => {
  for (const x of items) {
    const [file, hash] = x.path.split('#');
    assert.ok(existsSync(new URL(file, root)), `${x.id}: ${file}`);
    if (hash && !hash.startsWith('c-')) assert.ok(read(file).includes(`id="${hash}"`), `${x.id}: #${hash}`);
  }
});

test('chapter counts and chapter ids match the module sources', () => {
  const SRC = { 'molastria-md': 'md', 'molastria-tensor': 'tensor', 'molastria-photochem': 'photochem', 'molastria-em': 'em', 'molastria-chemml': 'chemml', 'molastria-world': 'wm',
    'molastria-reaction': 'reaction', 'molastria-dft': 'dft', 'molastria-macro': 'macro', 'molastria-group': 'group', 'molastria-quasi': 'quasi', 'molastria-nequip': 'nequip', 'molastria-optics': 'optics', 'molastria-protein': 'pd', 'molastria-nwf': 'nwf', 'molastria-chiral': 'chiral', 'molastria-catalyst': 'cat' };
  for (const x of items.filter((y) => y.store)) {
    const dir = SRC[x.store];
    assert.ok(dir, `${x.id}: unknown store ${x.store}`);
    const files = readdirSync(new URL(`../tools/${dir}/ch/`, import.meta.url)).filter((f) => !f.startsWith('.'));
    const chIds = files.map((f) => readFileSync(new URL(`../tools/${dir}/ch/${f}`, import.meta.url), 'utf8').match(/id: '([^']+)'/)[1]);
    if (x.need) x.need.forEach((id) => assert.ok(chIds.includes(id), `${x.id}: chapter ${id}`));
    else assert.equal(x.chapters, chIds.length, `${x.id} chapters`);
    // the module reader really stores chapter ids under this key
    const reader = readdirSync(new URL(x.path.split('/')[0] + '/', root)).filter((f) => f.endsWith('.js') && !f.startsWith('.'))
      .map((f) => read(`${x.path.split('/')[0]}/${f}`)).find((t) => t.includes(`'${x.store}'`));
    assert.ok(reader && /m\.seen = /.test(reader), `${x.id}: reader stores ${x.store}.seen`);
  }
});

test('migrate cleans bad saves', () => {
  assert.deepEqual(C.migrate(null), { v: 1, seen: '', pop: '', ack: [], p: [], at: {} });
  assert.deepEqual(
    C.migrate({ seen: 'x', pop: 5, ack: ['a', 'a', 3], p: 'no', at: { 'dance/': '2026-12-13', bad: 'nope', num: 9, ['x'.repeat(205)]: '2026-12-13' } }),
    { v: 1, seen: '', pop: '', ack: ['a'], p: [], at: { 'dance/': '2026-12-13' } },
  );
  assert.equal(C.migrate({ p: Array.from({ length: 400 }, (_, i) => `p${i}`) }).p.length, C.KEEP);
  const bigAt = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`k${i}`, '2026-12-21']));
  assert.equal(Object.keys(C.migrate({ at: bigAt }).at).length, C.KEEP);
});

test('normPath, normTarget and visit agree with what shared-nav.js records', () => {
  assert.equal(C.normPath('index.html#hero-stage'), '');
  assert.equal(C.normPath('/open-models/sensetime/index.html?x=1'), 'open-models/sensetime/');
  assert.equal(C.normPath('spectra/index.html#sp-practice'), 'spectra/');
  assert.equal(C.normTarget('index.html#hero-stage'), '#hero-stage');
  assert.equal(C.normTarget('dance/index.html#dance-dp'), 'dance/#dance-dp');
  assert.equal(C.normTarget('/open-models/sensetime/index.html?x=1'), 'open-models/sensetime/');
  assert.equal(C.normTarget('dance/index.html#'), 'dance/');
  let s = C.visit({}, 'dft/index.html', '2026-11-18');
  s = C.visit(s, 'dft/', '2026-11-19');
  assert.deepEqual(s.p, ['dft/']);
  assert.deepEqual(s.at, { 'dft/': '2026-11-19' });
  s = C.visit(s, 'dance/index.html#dance-dp', '2026-12-21');
  assert.deepEqual(s.p, ['dft/', 'dance/']);
  assert.equal(s.at['dance/'], '2026-12-21');
  assert.equal(s.at['dance/#dance-dp'], '2026-12-21');
  const nav = read('shared-nav.js');
  assert.ok(nav.includes(".replace(/(^|\\/)index\\.html$/, '$1')"), 'shared-nav strips index.html the same way');
  assert.ok(nav.includes("addEventListener('hashchange'"), 'shared-nav tracks hashchange visits');
});

test('progress rings: chapters read, required chapters, or opened at all', () => {
  const dft = items.find((x) => x.id === 'dft'), rg = items.find((x) => x.id === 'macro-rg'), om = items.find((x) => x.id === 'om-sensetime');
  const store = { 'molastria-dft': { seen: ['why', 'hk', 'hk', 7] }, 'molastria-macro': { seen: ['thermo', 'critical'] } };
  const rs = (k) => store[k] || null;
  assert.deepEqual(C.progress(dft, {}, rs), { done: 2, total: 10, frac: 0.2, opened: true });
  assert.deepEqual(C.progress(rg, {}, rs), { done: 1, total: 1, frac: 1, opened: true });
  assert.equal(C.progress(om, {}, rs).frac, 0);
  assert.equal(C.progress(om, { p: ['open-models/sensetime/'] }, rs).frac, 1);
  assert.equal(C.progress(dft, {}, () => { throw new Error('bad json'); }).frac, 0);
  assert.equal(C.progress(dft, { p: ['dft/'] }, () => null).opened, true);
});

test('hash targets are isolated from base-page visits and require visit date >= item.date', () => {
  const rs = () => null;
  const dance = items.find((x) => x.id === 'dance');
  const deepmd = items.find((x) => x.id === 'deepmd-chair');
  const homeCurl = items.find((x) => x.id === 'home-curl');
  const quacc = items.find((x) => x.id === 'quacc');
  const phonons = items.find((x) => x.id === 'phonons');
  const thermo = items.find((x) => x.id === 'thermo-goodvibes');

  // Visiting dance/ on Dec 13 opens dance, not deepmd-chair (#dance-dp on Dec 21)
  const dec13 = C.visit({}, 'dance/index.html', '2026-12-13');
  assert.deepEqual(C.progress(dance, dec13, rs), { done: 1, total: 1, frac: 1, opened: true });
  assert.equal(C.isNew(dance, dec13, C.progress(dance, dec13, rs)), false);
  assert.deepEqual(C.progress(deepmd, dec13, rs), { done: 0, total: 1, frac: 0, opened: false });
  assert.equal(C.isNew(deepmd, dec13, C.progress(deepmd, dec13, rs)), true);

  // Visiting dance/ even on Dec 21 still does not open #dance-dp
  const dec21Base = C.visit({}, 'dance/index.html', '2026-12-21');
  assert.equal(C.progress(deepmd, dec21Base, rs).opened, false);

  // Visiting #dance-dp before release date does not open it; on release date does
  const preHash = C.visit({}, 'dance/index.html#dance-dp', '2026-12-20');
  assert.equal(C.progress(deepmd, preHash, rs).opened, false);
  const onHash = C.visit({}, 'dance/index.html#dance-dp', '2026-12-21');
  assert.deepEqual(C.progress(deepmd, onHash, rs), { done: 1, total: 1, frac: 1, opened: true });
  assert.equal(C.isNew(deepmd, onHash, C.progress(deepmd, onHash, rs)), false);

  // Homepage visit does not open #hero-stage; hash visit does
  const homeOnly = C.visit({}, 'index.html', '2026-12-21');
  assert.equal(C.progress(homeCurl, homeOnly, rs).opened, false);
  const homeHash = C.visit(homeOnly, 'index.html#hero-stage', '2026-12-21');
  assert.equal(C.progress(homeCurl, homeHash, rs).opened, true);

  // Distinct hashes on code/index.html stay isolated
  const quaccVisit = C.visit({}, 'code/index.html#p-quacc', '2026-11-23');
  assert.equal(C.progress(quacc, quaccVisit, rs).opened, true);
  assert.equal(C.progress(phonons, quaccVisit, rs).opened, false);
  assert.equal(C.progress(thermo, quaccVisit, rs).opened, false);
});

test('shared non-hash paths do not match entries released after the visit date', () => {
  const rs = () => null;
  const extract = items.find((x) => x.id === 'extract');
  const molnextr = items.find((x) => x.id === 'molnextr');
  const decimer = items.find((x) => x.id === 'decimer');
  const newsDbcata = items.find((x) => x.id === 'news-dbcata');
  const newsChemml = items.find((x) => x.id === 'news-chemml-2611');

  const extNov20 = C.visit({}, 'extract/index.html', '2026-11-20');
  assert.equal(C.progress(extract, extNov20, rs).opened, true);
  assert.equal(C.progress(molnextr, extNov20, rs).opened, false);
  assert.equal(C.progress(decimer, extNov20, rs).opened, false);

  const extNov25 = C.visit(extNov20, 'extract/index.html', '2026-11-25');
  assert.equal(C.progress(extract, extNov25, rs).opened, true);
  assert.equal(C.progress(molnextr, extNov25, rs).opened, true);
  assert.equal(C.progress(decimer, extNov25, rs).opened, false);

  const newsNov22 = C.visit({}, 'news/index.html', '2026-11-22');
  assert.equal(C.progress(newsDbcata, newsNov22, rs).opened, true);
  assert.equal(C.progress(newsChemml, newsNov22, rs).opened, false);
});

test('macro-rg store consistency: base macro/ visit does not hide New badge while chapter is unread', () => {
  const rg = items.find((x) => x.id === 'macro-rg');
  const unreadStore = (k) => (k === 'molastria-macro' ? { seen: ['thermo'] } : null);
  const readStore = (k) => (k === 'molastria-macro' ? { seen: ['thermo', 'critical'] } : null);

  const baseVisit = C.visit({}, 'macro/index.html', '2026-12-21');
  const pUnread = C.progress(rg, baseVisit, unreadStore);
  assert.deepEqual(pUnread, { done: 0, total: 1, frac: 0, opened: false });
  assert.equal(C.isNew(rg, baseVisit, pUnread), true);

  const pRead = C.progress(rg, baseVisit, readStore);
  assert.deepEqual(pRead, { done: 1, total: 1, frac: 1, opened: true });
  assert.equal(C.isNew(rg, baseVisit, pRead), false);

  const hashVisit = C.visit(baseVisit, 'macro/index.html#c-critical', '2026-12-21');
  const pHash = C.progress(rg, hashVisit, unreadStore);
  assert.equal(pHash.opened, true);
  assert.equal(C.isNew(rg, hashVisit, pHash), false);
});

test('legacy p-only saves migrate cleanly, ignore hashes, and bound non-hash entries by seen/pop', () => {
  const rs = () => null;
  const dance = items.find((x) => x.id === 'dance');
  const deepmd = items.find((x) => x.id === 'deepmd-chair');
  const extract = items.find((x) => x.id === 'extract');
  const molnextr = items.find((x) => x.id === 'molnextr');
  const decimer = items.find((x) => x.id === 'decimer');

  // Unbounded legacy save (empty seen and pop): honors non-hash p, never opens #hash entries
  const unbounded = { p: ['dance/', 'extract/'] };
  assert.equal(C.progress(dance, unbounded, rs).opened, true);
  assert.equal(C.progress(extract, unbounded, rs).opened, true);
  assert.equal(C.progress(deepmd, unbounded, rs).opened, false);

  // Legacy save bounded by seen
  const bySeen = { seen: '2026-11-25', p: ['extract/', 'dance/'] };
  assert.equal(C.progress(extract, bySeen, rs).opened, true);
  assert.equal(C.progress(molnextr, bySeen, rs).opened, true);
  assert.equal(C.progress(decimer, bySeen, rs).opened, false);
  assert.equal(C.progress(dance, bySeen, rs).opened, false);
  assert.equal(C.progress(deepmd, bySeen, rs).opened, false);

  // Legacy save bounded by pop
  const byPop = { pop: '2026-11-25', p: ['extract/'] };
  assert.equal(C.progress(extract, byPop, rs).opened, true);
  assert.equal(C.progress(decimer, byPop, rs).opened, false);
});

test('new items, mark all, the account dot and the once-per-release popup', () => {
  const rs = () => null;
  const n = items.length;
  assert.equal(C.newCount(items, {}, rs), n);
  const visitedBase = C.visit({}, 'dance/index.html', '2026-12-13');
  assert.equal(C.newCount(items, visitedBase, rs), n - 1, 'visiting dance/ marks dance without marking #dance-dp');
  const visitedHash = C.visit(visitedBase, 'dance/index.html#dance-dp', '2026-12-21');
  assert.equal(C.newCount(items, visitedHash, rs), n - 2, 'visiting dance/#dance-dp on release date marks both');
  assert.equal(C.newCount(items, C.ackAll(items, {}), rs), 0);
  const top = C.latest(items);
  assert.equal(C.hasUnseen(items, {}), true);
  assert.equal(C.hasUnseen(items, C.markOpened(items, {})), false);
  assert.equal(C.shouldAutoOpen(items, {}, false), true);
  assert.equal(C.shouldAutoOpen(items, {}, true), false, 'never on a first visit');
  assert.equal(C.shouldAutoOpen(items, { pop: top }, false), false, 'once per release');
  assert.equal(C.shouldAutoOpen(items, { seen: top }, false), false, 'not after opening it yourself');
});

test('relative days and grouping by day', () => {
  const now = new Date(2026, 10, 18, 22).getTime();
  assert.deepEqual(C.relDay('2026-11-18', now), { zh: '今天', en: 'Today' });
  assert.deepEqual(C.relDay('2026-11-17', now), { zh: '昨天', en: 'Yesterday' });
  assert.deepEqual(C.relDay('2026-11-15', now), { zh: '3 天前', en: '3 days ago' });
  assert.deepEqual(C.relDay('2026-11-01', now), { zh: '11 月 1 日', en: 'Nov 1' });
  assert.deepEqual(C.relDay('2025-12-31', now), { zh: '2025 年 12 月 31 日', en: 'Dec 31, 2025' });
  assert.deepEqual(C.relDay('2026-11-20', now), { zh: '今天', en: 'Today' }, 'a release date ahead of a viewer’s clock reads as today');
  const g = C.byDay(items);
  assert.equal(g.reduce((a, d) => a + d.items.length, 0), items.length);
  assert.ok(g.every((d, i) => i === 0 || g[i - 1].date > d.date));
});

test('only published update anchors are recorded, including later hash changes', () => {
  const nav = read('shared-nav.js');
  const begin = nav.indexOf('const updateTargets =');
  const end = nav.indexOf('\n  }', begin);
  assert.ok(begin > 0 && end > begin);
  const source = nav.slice(begin, end);
  const known = new Set(items.filter(x => x.path.includes('#')).map(x => C.normTarget(x.path)));
  const location = {pathname:'/pro/account.html', hash:'#unlisted=value'};
  let change, saved;
  const sandbox = {
    window: {addEventListener(name, fn) { if (name === 'hashchange') change = fn; }},
    location, base: {pathname:'/'}, UKEY: C.KEY, firstVisit:false, readUp:()=>saved,
    localStorage:{setItem(_k,value){saved=JSON.parse(value);}}, dk:C.dayKey, UPDATES_LATEST:C.latest(items)
  };
  vm.runInNewContext(source + '\nglobalThis.targets = [...updateTargets]', sandbox);
  assert.ok(saved && change);
  assert.deepEqual(new Set(sandbox.targets), known);
  assert.equal(JSON.stringify(saved).includes('unlisted'),false);
  location.hash = '#other';
  change();
  assert.equal(JSON.stringify(saved).includes('#other'),false);
  location.pathname = '/code/index.html';
  location.hash = '#p-output';
  change();
  assert.ok(saved.at['code/#p-output']);
  assert.equal(saved.at['code/#ensemble'], undefined);
  location.hash = '#ensemble';
  change();
  assert.ok(saved.at['code/#ensemble']);
  location.hash += '?extra=private';
  change();
  assert.equal(JSON.stringify(saved).includes('private'),false);
});
