// 首页：由数据算出来的数字和“这个月新增”是最新的；“站里有什么”在目录前面；角色下面那条建议指向真有的路线；没搜索时目录只露六行。
//   node --test tools/home-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { apply, facts } from './build-home.mjs';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const read = (f) => readFileSync(root + f, 'utf8');
const html = read('index.html');
const { PERSONAS } = createRequire(import.meta.url)('../public/home-persona.js');

test('the counts and the newest update on the homepage are up to date (node tools/build-home.mjs)', () => {
  assert.ok(html === apply(html), 'public/index.html is stale');
  const f = facts();
  assert.ok(f.chapters > 400 && f.demos > 250, JSON.stringify(f));
  assert.match(f.news.zh[0], /^\d+ 月新增 \d+ 项$/);
  assert.doesNotMatch(f.news.en.join(''), /[一-鿿]/);
});

test('what the site holds comes before the long list of outside resources', () => {
  const at = (id) => html.indexOf(`id="${id}"`);
  assert.ok(at('hero') < at('contents') && at('contents') < at('catalog'));
  for (const m of html.matchAll(/<section class="metrics"[\s\S]*?<\/section>/g)) assert.equal((m[0].match(/<a href=/g) || []).length, 4, 'four numbers, all links');
});

test('the suggestion under each role is a real route with the same title', () => {
  const w = {}; new Function('window', read('start/start-paths.js'))(w);
  const paths = new Map(w.MOLASTRIA_START_PATHS.paths.map((p) => [p.id, p]));
  for (const p of PERSONAS) {
    const r = paths.get(p.route.id);
    assert.ok(r, `${p.id}: no route ${p.route.id}`);
    assert.deepEqual([p.route.zh, p.route.en], r.t, `${p.id}: the title of ${p.route.id} changed in tools/start/paths.mjs`);
    for (const l of p.links) assert.ok(existsSync(root + l.href.split('#')[0]), l.href);
  }
  assert.ok(html.includes(`start/index.html#path-${PERSONAS.find((p) => p.id === 'compchem').route.id}`), 'the static markup shows the route of the default role');
});

test('whoever has read a chapter anywhere is offered the next one: every record of read chapters is looked for', () => {
  const C = createRequire(import.meta.url)('../public/start/start-core.js'), names = new RegExp(/\/(\^molastria-\(start\|[^/]+)\/\.test\(k\)/.exec(read('home-persona.js'))[1]);
  for (const key of [C.KEY, C.READ_KEY, 'molastria-chem', ...Object.values(C.SEEN)]) assert.match(key, names, `${key} is missing in findNext() of public/home-persona.js`);
});

test('the list of resources stays short until someone searches or filters', () => {
  assert.match(read('app.js'), /TEASER=6, rows=\(\)=>needsFull\(\)\|\|state\.browse\?state\.shown:/);
});
