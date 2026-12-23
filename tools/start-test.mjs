// “从这里开始”：路线文件是最新的、每一步都打得开、中英齐全；进度的算法（自己点过的、各栏目读过的、接着上次）。
//   node --test tools/start-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build, minutes } from './build-start.mjs';
import { GROUPS, PATHS } from './start/paths.mjs';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const read = (f) => readFileSync(root + f, 'utf8');
const C = createRequire(import.meta.url)('../public/start/start-core.js');
const w = {}; new Function('window', read('start/start-paths.js'))(w);
const D = w.MOLASTRIA_START_PATHS;
const none = () => null;

test('the generated routes are up to date (node tools/build-start.mjs)', () => {
  for (const [name, text] of Object.entries(build())) assert.ok(read(`start/${name}`).replace(/\r\n/g, '\n') === text, `public/start/${name} is stale`);
});

test('every route is complete, bilingual and a sensible length', () => {
  assert.equal(D.paths.length, PATHS.length);
  assert.equal(new Set(D.paths.map((p) => p.id)).size, D.paths.length);
  for (const g of GROUPS) assert.ok(D.paths.some((p) => p.group === g[0]), `no route in ${g[0]}`);
  for (const p of D.paths) {
    for (const f of ['t', 'who', 'get']) { assert.match(p[f][0], /[一-鿿]/, `${p.id}.${f}`); assert.doesNotMatch(p[f][1], /[一-鿿]/, `${p.id}.${f}`); }
    assert.ok(p.steps.length >= 5 && p.steps.length <= 8, `${p.id} has ${p.steps.length} steps`);
    assert.equal(new Set(p.steps.map((s) => s.href)).size, p.steps.length, `${p.id} repeats a step`);
    assert.equal(p.min, p.steps.reduce((a, s) => a + s.min, 0));
    // 只读不动手的路线记不住：每条至少有一步是工具、游戏或练习
    assert.ok(p.steps.some((s) => ['tool', 'game', 'demo'].includes(s.kind)) || ['protein', 'quantum'].includes(p.id), `${p.id} has nothing hands-on`);
    for (const s of p.steps) {
      assert.match(s.why[0], /[一-鿿]/); assert.doesNotMatch(`${s.why[1]} ${s.t[1]} ${s.s[1]}`, /[一-鿿]/, `${p.id}: ${s.href}`);
      assert.ok(existsSync(root + s.href.split('#')[0]), s.href);
      assert.ok(s.min >= 5 && s.min <= 60, `${s.href}: ${s.min} min`);
    }
  }
});

test('reading time follows the length of the text', () => {
  assert.equal(minutes('chapter', '字'.repeat(2200)), 10);
  assert.equal(minutes('chapter', '字'.repeat(2200), 2), 15);
  assert.equal(minutes('chapter', ''), 5);
  assert.equal(minutes('tool', '字'.repeat(9999)), 10);
});

const path = { id: 'p', steps: [{ href: 'dft/index.html#c-why', min: 10 }, { href: 'chemistry/organic/index.html#c-stereo', min: 10 }, { href: 'qchem/index.html#play-box', min: 5 }, { href: 'code/index.html#p-output', min: 10 }] };

test('a step counts once it is ticked here or read in its own section', () => {
  const store = { 'molastria-dft': { seen: ['why'] }, 'molastria-chem': { organic: { seen: ['stereo'] } }, 'molastria-play': { box: [3] } };
  const from = (k) => store[k] ?? null;
  const s = C.migrate(null);
  assert.deepEqual(C.progress(path, s, none).steps, [false, false, false, false]);
  const a = C.progress(path, s, from);
  assert.deepEqual(a.steps, [true, true, true, false]);
  assert.deepEqual([a.done, a.next, a.left, a.finished], [3, 3, 10, false]);
  C.mark(s, 'code/index.html#p-output', true, 'p', Date.UTC(2026, 11, 22, 12));
  assert.equal(C.progress(path, s, from).finished, true);
  assert.equal(C.progress(path, s, from).next, -1);
  C.mark(s, 'code/index.html#p-output', false, 'p');
  assert.equal(C.progress(path, s, from).done, 3);
});

test('the next step is the one after the last finished step, then any that were skipped', () => {
  const s = C.migrate(null);
  C.mark(s, path.steps[1].href, true, 'p');
  assert.equal(C.progress(path, s, none).next, 2);
  C.mark(s, path.steps[3].href, true, 'p');
  assert.equal(C.progress(path, s, none).next, 0);
});

test('a returning visitor is sent back to the route they were on, not to one they merely touched', () => {
  const other = { id: 'q', steps: [{ href: 'dft/index.html#c-why', min: 10 }, { href: 'md/index.html#c-basics', min: 10 }, { href: 'md/index.html#c-fep', min: 10 }] };
  const s = C.migrate(null);
  assert.equal(C.resume([path, other], s, none), null);
  const readWhy = (k) => (k === 'molastria-dft' ? { seen: ['why'] } : null);
  assert.equal(C.resume([path, other], s, readWhy), null, 'one shared chapter read elsewhere is not a route in progress');
  C.mark(s, 'md/index.html#c-basics', true, 'q');
  assert.equal(C.resume([path, other], s, readWhy).path.id, 'q');
  for (const x of other.steps) C.mark(s, x.href, true, 'q');
  assert.equal(C.resume([path, other], s, none).path.id, 'p', 'a finished route gives way to one still open');
});

test('damaged saves never break the page, and the list of ticks stays bounded', () => {
  for (const bad of [null, 'x', '[]', '{"done":5}', '{"done":{"a b":"2026-01-01","dft/#c-ks":"soon"},"on":"<img>"}', { done: { __proto__: null } }]) {
    const s = C.migrate(bad);
    assert.deepEqual([s.v, s.on, Object.keys(s.done).length], [1, '', 0], JSON.stringify(bad));
  }
  const s = C.migrate(null);
  for (let i = 0; i < 260; i++) C.mark(s, `x/index.html#c-${i}`, true, 'p');
  assert.equal(Object.keys(s.done).length, 200);
  assert.deepEqual(C.migrate(JSON.stringify(s)), s);
});

test('every section listed for automatic ticks really stores its chapters under that key', () => {
  for (const [dir, key] of Object.entries(C.SEEN)) {
    const html = read(`${dir}index.html`);
    const js = [...html.matchAll(/<script[^>]*\bsrc="([^":]+\.js)"/g)].map((m) => m[1]).filter((f) => !f.includes('/')).map((f) => read(dir + f)).join('\n');
    assert.ok(js.includes(`'${key}'`) && js.includes('seen'), `${dir} does not write ${key}.seen`);
  }
});

test('the reading time shown on a chapter page uses the same rule', () => {
  const src = read('shared-reader.js');
  assert.match(src, /cjk \/ 220 \+ words \/ 130\) \+ 2 \* demos/);
});

test('times read naturally', () => {
  assert.equal(C.timeText(45, false), '45 分钟'); assert.equal(C.timeText(45, true), '45 min');
  assert.equal(C.timeText(75, false), '1.5 小时'); assert.equal(C.timeText(60, true), '1 h');
});

test('the chapter list covers every section that remembers what was read, and picks the right chapter to go on with', () => {
  const v = {}; new Function('window', read('start/start-chapters.js'))(v);
  const list = v.MOLASTRIA_CHAPTERS, keys = new Set(list.map((b) => b[1]));
  for (const [dir, key] of Object.entries(C.SEEN)) if (dir !== 'ai-math/') assert.ok(keys.has(key), `${dir} is missing`);
  assert.equal(list.filter((b) => b[2]).length, 14, 'fourteen chemistry halls');
  for (const [page, , , zh, en, chapters] of list) {
    assert.ok(existsSync(root + page), page);
    assert.match(zh + chapters.map((c) => c[1]).join(''), /[一-鿿]/); assert.doesNotMatch(en + chapters.map((c) => c[2]).join(''), /[一-鿿]/, page);
    assert.ok(chapters.length >= 4, page);
  }
  const store = {
    'molastria-dft': { seen: ['ks'], last: 'ks', at: 200 },
    'molastria-photochem': { seen: ['marcus'], at: 100 },
    'molastria-chem': { physical: { seen: ['equilibrium'], last: 'equilibrium', at: 300 } },
    'molastria-optics': { seen: [] },
  };
  const got = C.reading(list, (k) => store[k] || null);
  assert.deepEqual(got.map((g) => g.href.split('#')[0]), ['chemistry/physical/index.html', 'dft/index.html', 'photochem/index.html'], 'most recent first, untouched sections left out');
  assert.equal(got[1].href, 'dft/index.html#c-ladder', 'after Kohn–Sham comes the ladder of functionals');
  assert.deepEqual([got[1].read, got[1].total], [1, 10]);
  const all = list.find((b) => b[1] === 'molastria-dft')[5].map((c) => c[0]);
  assert.equal(C.reading(list, (k) => (k === 'molastria-dft' ? { seen: all } : null)).length, 0, 'a finished section is not suggested');
  assert.match(C.reading(list, (k) => (k === 'molastria-dft' ? { seen: all.slice(1), last: all.at(-1) } : null))[0].href, new RegExp(`#c-${all[0]}$`), 'then back to the one that was skipped');
  assert.equal(C.reading(list, () => 'broken').length, 0);
});

// ── 读过的章合成一份（molastria-read），给云同步带走 ─────────────────────────
/** 假的 localStorage：值存原文，和浏览器一样。 */
function box(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return { writes: [], get: (k) => m.get(k) ?? null, set(k, v) { this.writes.push(k); m.set(k, v); }, read: (k) => JSON.parse(m.get(k) ?? 'null'), keys: () => [...m.keys()] };
}

test('the combined record gathers every section’s store, one entry each, and is only rewritten when something changed', () => {
  const d = box({
    'molastria-dft': { seen: ['why', 'ks'], quiz: [1], last: 'ks', at: 200 },
    'molastria-optics': { seen: ['waves'] }, // 旧存档：没有 last 和 at
    'molastria-chem': { organic: { seen: ['stereo'], last: 'stereo', at: 300 }, physical: 'broken' },
    'molastria-md': 'not json', 'molastria-aim': { seen: ['05'] },
  });
  assert.equal(C.saveRead(d), true);
  assert.deepEqual(d.read(C.READ_KEY), { v: 1, s: {
    optics: { done: ['waves'], open: {} }, dft: { done: ['why', 'ks'], open: { ks: 200 } }, 'ai-math': { done: ['05'], open: {} }, 'chemistry/organic': { done: ['stereo'], open: { stereo: 300 } } } });
  assert.equal(C.saveRead(d), false, 'nothing new, nothing written');
  assert.equal(d.writes.length, 1);
  d.set('molastria-dft', JSON.stringify({ seen: ['why', 'ks', 'ladder'], last: 'ladder', at: 400 }));
  C.saveRead(d);
  assert.deepEqual(d.read(C.READ_KEY).s.dft, { done: ['why', 'ks', 'ladder'], open: { ladder: 400 } }, 'only the chapter opened last is kept');
  // 栏目自己的存档少了一章（另一个标签页拿旧数据写回去）：合并记录不跟着丢
  d.set('molastria-dft', JSON.stringify({ seen: ['why'], last: 'why', at: 350 }));
  C.saveRead(d);
  assert.deepEqual(d.read(C.READ_KEY).s.dft, { done: ['why', 'ks', 'ladder'], open: { ladder: 400 } });
  assert.equal(C.saveRead(box()), false, 'a visitor who has read nothing gets no record');
});

test('on another device the record goes back into the sections’ own stores without touching anything else in them', () => {
  const rec = { v: 1, s: { dft: { done: ['why', 'ks'], open: { ks: 200 } }, 'chemistry/organic': { done: ['stereo'], open: { stereo: 300 } }, md: { done: ['basics'], open: {} } } };
  const d = box({ [C.READ_KEY]: rec, 'molastria-dft': { seen: ['hk'], quiz: [2, 3], last: 'hk', at: 500 }, 'molastria-chem': { physical: { seen: ['gases'], last: 'gases', at: 10 } } });
  assert.equal(C.loadRead(d), 3);
  assert.deepEqual(d.read('molastria-dft'), { seen: ['hk', 'why', 'ks'], quiz: [2, 3], last: 'hk', at: 500 }, 'the chapter opened later on this device stays the place to go on');
  assert.deepEqual(d.read('molastria-chem'), { physical: { seen: ['gases'], last: 'gases', at: 10 }, organic: { seen: ['stereo'], last: 'stereo', at: 300 } });
  assert.deepEqual(d.read('molastria-md'), { seen: ['basics'] });
  const n = d.writes.length;
  assert.equal(C.loadRead(d), 0);
  assert.equal(d.writes.length, n, 'a second call writes nothing');
  assert.equal(C.loadRead(box({ 'molastria-dft': { seen: ['ks'] } })), 0, 'no record yet: the stores are left alone');
});

test('reading carried over from another device counts everywhere: routes, My Learning and “go on with”', () => {
  const v = {}; new Function('window', read('start/start-chapters.js'))(v);
  const rec = { v: 1, s: { dft: { done: ['why', 'hk', 'ks'], open: { ks: 900 } }, 'chemistry/organic': { done: ['stereo'], open: { stereo: 100 } } } };
  const from = (k) => ({ [C.READ_KEY]: rec, 'molastria-dft': { seen: ['ladder'], last: 'ladder', at: 50 } })[k] ?? null;
  assert.equal(C.seenOnSite('dft/index.html#c-ks', from), true); assert.equal(C.seenOnSite('dft/index.html#c-ladder', from), true); assert.equal(C.seenOnSite('dft/index.html#c-tddft', from), false);
  assert.equal(C.seenOnSite('chemistry/organic/index.html#c-stereo', from), true); assert.equal(C.seenOnSite('md/index.html#c-fep', from), false);
  const got = C.reading(v.MOLASTRIA_CHAPTERS, from);
  assert.deepEqual(got.map((g) => [g.page, g.read]), [['dft/index.html', 4], ['chemistry/organic/index.html', 1]]);
  assert.match(got[0].href, /#c-errors$/, 'after Kohn–Sham (opened last) the first chapter not read on either device');
});

test('the text pages have no reader of their own: opening and finishing a chapter there lands in the same stores', () => {
  const d = box({ 'molastria-dft': { seen: ['why'], quiz: [4], last: 'why', at: 1 } });
  assert.equal(C.noteChapter('dft', 'ks', false, d, 50), false);
  assert.deepEqual(d.read('molastria-dft'), { seen: ['why'], quiz: [4], last: 'ks', at: 50 }, 'opened is not read');
  assert.equal(C.noteChapter('dft', 'ks', true, d, 60), true);
  assert.equal(C.noteChapter('dft', 'ks', true, d, 70), false, 'counted once');
  assert.deepEqual(d.read('molastria-dft'), { seen: ['why', 'ks'], quiz: [4], last: 'ks', at: 70 });
  assert.equal(C.noteChapter('chemistry/organic', 'stereo', true, d, 80), true);
  assert.deepEqual(d.read('molastria-chem'), { organic: { seen: ['stereo'], last: 'stereo', at: 80 } });
  assert.deepEqual(d.read(C.READ_KEY).s, { dft: { done: ['why', 'ks'], open: { ks: 70 } }, 'chemistry/organic': { done: ['stereo'], open: { stereo: 80 } } });
  assert.equal(C.noteChapter('atlas', 'x', true, d), false); assert.equal(C.noteChapter('dft', '<img>', true, d), false);
});

test('damaged or strange records are cleaned, and the record of someone who read everything stays small', () => {
  for (const bad of [null, 'x', '[]', '{"s":[]}', { s: { atlas: { done: ['a'] }, 'dft/../x': { done: ['a'] }, __proto__: { done: ['a'] }, dft: { done: 'ks' }, md: { done: [], open: { fep: 'soon' } } } }]) assert.deepEqual(C.migrateRead(bad), { v: 1, s: {} }, JSON.stringify(bad));
  assert.deepEqual(C.migrateRead({ s: { dft: { done: ['ks', 'ks', '<b>', 7, '__proto__'], open: { ks: 5, why: 9, '<i>': 99 } } } }), { v: 1, s: { dft: { done: ['ks'], open: { why: 9 } } } });
  const d = box({ [C.READ_KEY]: '{"s":{"dft":{"done":["__proto__","ks"]}}}' });
  C.loadRead(d);
  assert.deepEqual(d.read('molastria-dft'), { seen: ['ks'] }); assert.equal({}.seen, undefined);
  const v = {}; new Function('window', read('start/start-chapters.js'))(v);
  const all = box();
  for (const [page, , , , , list] of v.MOLASTRIA_CHAPTERS) for (const [id] of list) C.noteChapter(page.replace('/index.html', ''), id, true, all, 1766480000000);
  assert.equal(C.reading(v.MOLASTRIA_CHAPTERS, all.read).length, 0, 'everything is read');
  assert.ok(all.get(C.READ_KEY).length < 8000, `${all.get(C.READ_KEY).length} characters`);
});
