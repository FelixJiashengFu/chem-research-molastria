// Tests for the network query engine (public/hub/net-engine.js) on the real catalogue snapshot.
// Run: node --test tools/net-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../public/', import.meta.url);
const window = {};
for (const f of ['search-terms.js', 'atlas/guides-zh.js', 'merged-data.js', 'hub/net-engine.js', 'hub/net-misses.js']) new Function('window', readFileSync(new URL(f, root), 'utf8'))(window);
const net = window.MolAstriaNet.build(window.CHEMRESEARCH_DATA, window.CHEMDB_CONTENT.guides, window.MolAstriaTerms);
const names = (list) => list.map((x) => (x.entity || x).name);

test('every catalogue entry and handbook chapter is a document', () => {
  assert.equal(net.docs.length, window.CHEMRESEARCH_DATA.items.length + window.CHEMDB_CONTENT.guides.length);
  assert.ok(net.entities.length > 300);
});

test('a program known only from blog titles becomes the centre, with its relations', () => {
  for (const q of ['Shermo', 'shermo', ' SHERMO ']) {
    const r = net.query(q);
    assert.equal(r.mode, 'entity');
    assert.equal(r.center.name, 'Shermo');
  }
  const r = net.query('Shermo');
  assert.ok(net.dedupe(r.primary).length >= 2);
  assert.ok(names(r.related).includes('热力学'));
  assert.ok(names(r.related).includes('配分函数'));
  assert.ok(r.extended.length > 0, 'further reading about the related concepts');
});

test('synonyms, partial names and misspellings resolve to the same node', () => {
  assert.equal(net.query('electrostatic potential').center.name, '静电势');
  assert.equal(net.query('Multiwf').center.name, 'Multiwfn');
  const typo = net.query('Gaussain');
  assert.equal(typo.center.name, 'Gaussian');
  assert.equal(typo.corrected, 'gaussian');
});

test('free text without a node falls back to ranked full-text search', () => {
  const r = net.query('锂电池 电解液');
  assert.equal(r.mode, 'text');
  assert.ok(r.primary.length >= 1);
  for (const x of r.primary) assert.match(x.doc.title + x.doc.excerpt, /电解|electrolyte/i);
  assert.ok(names(r.related).includes('电解液'));
});

test('catalogue software brings its siblings, and spellings of one thing are not relations', () => {
  assert.ok(names(net.query('ORCA').siblings).includes('Gaussian'));
  const dft = net.query('DFT');
  assert.ok(!names(dft.related).includes('密度泛函'));
});

test('a Sobereva post and its forum mirror are one result', () => {
  const r = net.dedupe(net.query('Shermo').primary);
  const both = r.find((x) => x.also.length);
  assert.ok(both, 'merged pair');
  assert.deepEqual(new Set([both.doc.source, ...both.also.map((d) => d.source)]), new Set(['sobereva', 'keinsci']));
});

test('English entries mention a program in their own text, not through a topic tag label', () => {
  const vasp = net.entities.find((e) => e.name === 'VASP');
  const english = [...vasp.docs.keys()].map((i) => net.docs[i]).filter((d) => !d.official && d.type !== 'handbook' && !/[㐀-鿿]/.test(d.title));
  assert.ok(english.length > 0, 'English entries about VASP');
  for (const d of english) assert.match(d.raw.title + ' ' + d.raw.body, /vasp/i, d.title); // not just tagged "VASP/第一性原理"
});

test('ordinary English words are not names, and the overview hubs are real programs', () => {
  const aim = net.entities.find((e) => e.name === 'AIM');
  for (const [i] of aim.docs) assert.match(net.docs[i].raw.title + ' ' + net.docs[i].raw.body, /\bAIM\b|原子|分子中的原子/, net.docs[i].title);
  const gaussian = net.entities.find((e) => e.name === 'Gaussian');
  for (const [i] of gaussian.docs) {
    const d = net.docs[i];
    const rest = (d.raw.title + ' ' + d.raw.body).replace(/gaussian[- ]?(?:process|basis|type|function|orbital|smearing|distribution|mixture|kernel|regression|noise|broadening|charge|wave|width)\w*/gi, '');
    assert.ok(/gaussian|高斯/i.test(rest) || d.tags.includes('Gaussian'), d.title);
  }
  const hubs = net.overview().related.map((r) => r.entity).filter((e) => ['software', 'database', 'name'].includes(e.kind));
  assert.ok(hubs.length >= 8);
  for (const e of hubs) assert.match(e.name, /[A-Z0-9]|[㐀-鿿]/, `${e.name} looks like an ordinary word`);
});

test('suggestions complete names and say which kind they are', () => {
  const s = net.suggest('multi');
  assert.equal(s[0].entity.name, 'Multiwfn');
  assert.ok(net.suggest('静电').some((x) => x.entity.name === '静电势'));
});

// ── 没找到的词（hub/net-misses.js）：只记术语表认不出、只能全文检索的查询 ──
const M = window.MolAstriaNetMisses;

test('没找到的词：认出来的、拼错纠正的不记，认不出的记下命中条数', () => {
  assert.equal(M.missOf(net.query('Multiwfn')), null);
  assert.equal(M.missOf(net.query('Gaussain')), null, '拼写纠错认出了 Gaussian，不算缺词');
  assert.equal(M.missOf(net.query('')), null, '空查询是全网概览');
  assert.equal(M.missOf(net.source(net.sources[0].id)), null);
  assert.deepEqual(M.missOf(net.query('qwertyzz')), { hits: 0 });
  const t = net.query('Jensen');
  assert.equal(t.mode, 'text');
  assert.equal(M.missOf(t).hits, t.primary.length);
  assert.ok(t.primary.length > 0, '全文检索能找到条目，但术语表不认识这个词');
});

test('没找到的词：讲解手册新章节的术语现在都能认出来', () => {
  for (const q of ['平面波', '准粒子', 'GW', '面跳跃', '活性空间', 'Jordan-Wigner', '自旋轨道耦合', '锥形交叉', 'VQE', 'Hartree-Fock', 'QTAIM', 'Mulliken', '量子比特', 'DMRG', 'PAW']) {
    const r = net.query(q);
    assert.equal(r.mode, 'entity', q);
    assert.equal(M.missOf(r), null, q);
  }
});

test('没找到的词：站长看板上报过的词（2026-11-11）补进术语表后都能认出来，RAG 不再命中 fragment', () => {
  const want = { CsPbI3: '钙钛矿', Cu: '铜', wiki: '百科', rag: '检索增强生成', RAG: '检索增强生成', 知识库: '知识库', votca: 'VOTCA' }; // 2026-11-12：目录收了 VOTCA（#253），它自己就是实体
  for (const [q, center] of Object.entries(want)) {
    const r = net.query(q);
    assert.equal(r.mode, 'entity', q);
    assert.equal(r.center.name, center, q);
    assert.equal(M.missOf(r), null, q);
  }
  const rag = net.query('rag').primary.map((p) => p.doc.title);
  assert.ok(rag.includes('OpenScholar'));
  assert.ok(!rag.some((t) => /fragment|average/i.test(t)), 'a known short word is matched as a word, not inside other words');
  // No entity for these words: the handbook's chapter 13 now explains them in prose, but the term table has no entry, so they stay misses and the board keeps counting.
  for (const q of ['台阶能', '铜水界面']) assert.equal(net.query(q).mode, 'text', q);
});

test('没找到的词：记录、计数、排序、上限和删除', () => {
  let s = M.parse(null);
  assert.deepEqual(s, { v: 1, off: false, share: true, items: [] });
  const miss = net.query('qwertyzz');
  s = M.record(s, '  qwertyzz ', miss, 1000);
  s = M.record(s, 'QWERTYZZ', miss, 2000);
  s = M.record(s, 'Multiwfn', net.query('Multiwfn'), 3000);
  assert.deepEqual(s.items, [{ q: 'QWERTYZZ', n: 2, hits: 0, first: 1000, last: 2000 }], '同一个词不分大小写算一次，认出来的不记');
  s = M.record(s, 'Jensen', net.query('Jensen'), 4000);
  assert.deepEqual(M.ranked(s).map((x) => x.q), ['QWERTYZZ', 'Jensen'], '查得多的在前');
  assert.deepEqual(s.items.map((x) => x.q), ['Jensen', 'QWERTYZZ'], '存的时候最近的在前');
  let big = M.parse(null);
  for (let i = 0; i < M.MAX + 5; i++) big = M.record(big, `zzq${i}x`, miss, i);
  assert.equal(big.items.length, M.MAX);
  assert.ok(!big.items.some((x) => x.q === 'zzq0x'), '超出上限时丢掉最久没查的');
  s = M.remove(s, 'qwertyzz');
  assert.deepEqual(s.items.map((x) => x.q), ['Jensen']);
  assert.deepEqual(M.clear(s).items, []);
});

test('没找到的词：网址、邮箱、长串数字、太短太长的输入不记；关掉记录会清空', () => {
  const miss = net.query('qwertyzz');
  for (const q of ['x', 'https://example.org/a', 'www.example.org', 'someone@example.org', '10.1021/acs.jctc.0c00001', '13912345678', '1391 2345 678', 'a'.repeat(M.MAXLEN + 1)]) {
    assert.deepEqual(M.record(M.parse(null), q, miss).items, [], q);
  }
  assert.deepEqual(M.record(M.parse(null), '7732-18-5', miss).items, [], 'CAS 号这样的编号也不记，它不是术语');
  assert.equal(M.record(M.parse(null), 'ωB97X-D3', miss).items.length, 1, '带数字的方法名照常记');
  let s = M.record(M.parse(null), 'qwertyzz', miss);
  s = M.setOff(s, true);
  assert.deepEqual(s, { v: 1, off: true, share: true, items: [] });
  assert.deepEqual(M.record(s, 'qwertyzz', miss).items, [], '关着时不记');
  assert.equal(M.setOff(s, false).off, false);
});

test('没找到的词：坏数据当成空的；复制文本和 GitHub Issue 地址', () => {
  for (const raw of ['{', 'null', '[]', '"x"', JSON.stringify({ items: [{ q: 3 }, null, { q: '  ' }] })]) assert.deepEqual(M.parse(raw).items, [], raw);
  const s = M.parse(JSON.stringify({ off: 'yes', items: [{ q: 'qwertyzz', n: '3', hits: -2, first: 5 }, { q: 'QWERTYZZ', n: 9 }, { q: 'Jensen', n: 1, hits: 90, last: 9 }] }));
  assert.equal(s.off, false, '只有 true 才算关掉');
  assert.equal(s.share, true, '只有 false 才算不报');
  assert.deepEqual(s.items, [{ q: 'qwertyzz', n: 3, hits: 0, first: 5, last: 5 }, { q: 'Jensen', n: 1, hits: 90, first: 0, last: 9 }], '重复的词只留第一个');
  assert.equal(M.toText(s), 'qwertyzz\t3 次\t0 条全文命中\nJensen\t1 次\t90 条全文命中');
  const { url, included, total } = M.issueUrl(s);
  assert.equal(included, 2); assert.equal(total, 2);
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, 'https://github.com/FelixJiashengFu/chem-research-molastria/issues/new');
  assert.match(u.searchParams.get('title'), /术语表/);
  assert.match(u.searchParams.get('body'), /- qwertyzz（3 次，全文命中 0 条）\n- Jensen（1 次，全文命中 90 条）/);
  let many = M.parse(null);
  for (let i = 0; i < 100; i++) many = M.record(many, `长长的没有命中的查询词第${i}个`, net.query('qwertyzz'), i);
  const cut = M.issueUrl(many, { limit: 2000 });
  assert.ok(cut.url.length <= 2000 && cut.included < cut.total && cut.included > 0, '地址太长时只放一部分');
});

test('没找到的词：每个浏览器每个词只匿名报一次，只发这个词；关掉上报或记录就不报', () => {
  const miss = net.query('Jensen');
  let s = M.parse(null);
  assert.deepEqual(M.reportOf(s, '  Jensen ', miss), { q: 'Jensen', hits: miss.primary.length }, '只有词和全文命中数');
  s = M.record(s, 'Jensen', miss);
  assert.equal(M.reportOf(s, 'JENSEN', miss), null, '列表里已经有了，不再报');
  assert.equal(M.reportOf(M.parse(null), 'Multiwfn', net.query('Multiwfn')), null, '术语表认得的不报');
  for (const q of ['x', 'someone@example.org', '13912345678', 'https://example.org']) assert.equal(M.reportOf(M.parse(null), q, net.query('qwertyzz')), null, q);
  const quiet = M.setShare(M.parse(null), false);
  assert.deepEqual(quiet, { v: 1, off: false, share: false, items: [] });
  assert.equal(M.reportOf(quiet, 'qwertyzz', net.query('qwertyzz')), null, '取消了“匿名报给站长”');
  assert.equal(M.record(quiet, 'qwertyzz', net.query('qwertyzz')).items.length, 1, '本机照样记');
  assert.equal(M.setOff(quiet, true).share, false, '关掉记录时保留上报的选择');
  assert.equal(M.reportOf(M.setOff(M.parse(null), true), 'qwertyzz', net.query('qwertyzz')), null, '记录关着时也不报');
  assert.equal(M.parse(JSON.stringify({ v: 1, share: false, items: [] })).share, false);
  assert.equal(M.parse(JSON.stringify({ v: 1, off: false, items: [] })).share, true, '旧存档默认上报');
});

test('没找到的词：浏览器和账号服务用同一套规则判断哪些词不记', () => {
  const src = readFileSync(new URL('../deploy/account-worker.js', import.meta.url), 'utf8');
  // Keep the Worker's real length limit and normalization, independent of the next database helper.
  const filter = src.match(/^const MISS_LEN\b[\s\S]*?^function missWorth\(q\) \{[\s\S]*?^\}/m);
  assert.ok(filter, 'expected the account worker search-term filter');
  const worth = new Function(`${filter[0]}\nreturn missWorth;`)();
  for (const q of ['x', 'ab', 'qwertyzz', 'ωB97X-D3', 'https://example.org/a', 'www.example.org', 'someone@example.org', '10.1021/acs', 'a\\b', '7732-18-5', '13912345678', '1391 2345 678', 'a'.repeat(60), 'a'.repeat(61), '平面', '平']) {
    assert.equal(worth(q), M.worthKeeping(q), q);
  }
});

test('indexed mention lookup matches full-scan ent.docs and ent.W on a representative bilingual slice', () => {
  const src = readFileSync(new URL('hub/net-engine.js', root), 'utf8');
  assert.ok(src.includes('for (const d of pool) {'), 'expected indexed candidate pool loop');
  const fullScanSrc = src.replace('for (const d of pool) {', 'for (const d of docs) {');
  const refWin = {};
  new Function('window', fullScanSrc)(refWin);

  const items = window.CHEMRESEARCH_DATA.items;
  const pick = new Set();
  const addMatching = (pred, limit = 12) => {
    let n = 0;
    for (const it of items) {
      if (pred(it)) { pick.add(it); if (++n >= limit) break; }
    }
  };
  const HAN = /[㐀-鿿]/;
  // Official entries for category, OTHER_SENSE (Gaussian), cased (AIM), and VASP.
  addMatching((it) => (it.source === 'resdir' || (it.origins || []).includes('atlas')) && /^(Gaussian|AIM|VASP|Multiwfn)$/i.test(it.title), 10);
  addMatching((it) => it.source === 'resdir' || (it.origins || []).includes('atlas'), 25);
  // 1-char Han (铜, 酶), mixed Latin-Han (k 点), OTHER_SENSE (Gaussian process/basis), cased (AIM/aim).
  addMatching((it) => /铜/.test((it.title || '') + (it.excerpt || '') + (it.tags || []).join(' ')), 8);
  addMatching((it) => /酶/.test((it.title || '') + (it.excerpt || '') + (it.tags || []).join(' ')), 8);
  addMatching((it) => /k\s*点/i.test((it.title || '') + (it.excerpt || '') + (it.tags || []).join(' ')), 15);
  addMatching((it) => /gaussian[- ]?(?:process|basis|function|orbital)/i.test((it.title || '') + ' ' + (it.excerpt || '')), 10);
  addMatching((it) => /\baim\b/i.test((it.title || '') + ' ' + (it.excerpt || '')), 10);
  // English autoTags entries (non-official, non-Han title, with tags).
  addMatching((it) => it.source !== 'resdir' && !(it.origins || []).includes('atlas') && !HAN.test(it.title || '') && (it.tags || []).length > 0, 25);
  // Chinese entries with topic tags.
  addMatching((it) => HAN.test(it.title || '') && (it.tags || []).length > 0, 30);

  const sliceData = { sources: window.CHEMRESEARCH_DATA.sources, items: [...pick] };
  const sliceGuides = [
    ...new Set([
      ...window.CHEMDB_CONTENT.guides.slice(0, 2),
      ...window.CHEMDB_CONTENT.guides.filter((g) => /[铜酶]|k\s*点/i.test(g.html)).slice(0, 4),
    ]),
  ];
  const indexed = window.MolAstriaNet.build(sliceData, sliceGuides, window.MolAstriaTerms);
  const reference = refWin.MolAstriaNet.build(sliceData, sliceGuides, window.MolAstriaTerms);

  // Confirm the slice exercises all required entity classes and edge cases.
  assert.ok(indexed.entities.some((e) => e.kind === 'topic' && e.docs.size > 0), 'slice includes topic entities');
  assert.ok(indexed.entities.some((e) => e.kind === 'category' && e.docs.size > 0), 'slice includes category entities');
  assert.ok(indexed.entities.some((e) => e.aliases.has('铜') && e.docs.size > 0), 'slice includes 1-char Han alias 铜');
  assert.ok(indexed.entities.some((e) => e.aliases.has('酶') && e.docs.size > 0), 'slice includes 1-char Han alias 酶');
  assert.ok(indexed.entities.some((e) => e.aliases.has('k 点') && e.docs.size > 0), 'slice includes mixed Latin-Han alias k 点');
  assert.ok(indexed.entities.some((e) => e.key === 'gaussian' && e.docs.size > 0), 'slice includes OTHER_SENSE entity Gaussian');
  assert.ok(indexed.entities.some((e) => e.cased && e.docs.size > 0), 'slice includes cased entity');
  assert.ok(indexed.docs.some((d) => d.autoTags && d.tags.length > 0), 'slice includes autoTags documents');

  assert.equal(indexed.entities.length, reference.entities.length);
  for (let i = 0; i < reference.entities.length; i++) {
    const got = indexed.entities[i];
    const exp = reference.entities[i];
    assert.equal(got.key, exp.key);
    assert.equal(got.W, exp.W, `W mismatch for ${exp.name}`);
    assert.deepEqual(
      [...got.docs.entries()].sort((a, b) => a[0] - b[0]),
      [...exp.docs.entries()].sort((a, b) => a[0] - b[0]),
      `docs mismatch for ${exp.name}`,
    );
  }
});

test('MolAstriaNet.build does not fall back to full-corpus scans for topic, category, or Han-alias entities', () => {
  const src = readFileSync(new URL('hub/net-engine.js', root), 'utf8');
  assert.ok(src.includes('function hit(d, field, ent, alias) {'), 'expected hit() predicate');
  const countedSrc = src.replace(
    'function hit(d, field, ent, alias) {',
    'function hit(d, field, ent, alias) { window.__hitCalls++;',
  );
  const win = { __hitCalls: 0 };
  new Function('window', countedSrc)(win);

  const items = [
    { id: 'cat1', title: 'ToolA', excerpt: 'Official tool', source: 'resdir', type: 'software', category: '量子化学', tags: ['分子动力学'] },
    { id: 'cat2', title: 'ToolB', excerpt: 'Another tool', source: 'resdir', type: 'software', category: '量子化学', tags: ['分子动力学'] },
    { id: 'han1', title: '铜催化剂与酶反应的 k 点采样', excerpt: '静电势分析', source: 'sobereva', type: 'tutorial', tags: [] },
  ];
  for (let i = 0; i < 200; i++) {
    items.push({ id: `en-${i}`, title: `Unrelated entry ${i}`, excerpt: 'Plain English benchmark notes without matching keywords', source: 'arxiv', type: 'preprint', tags: [] });
  }
  const terms = { groups: [['铜', 'copper'], ['酶', 'enzyme'], ['静电势', 'electrostatic potential'], ['k 点', 'k-point'], ['Burcat 热化学库', 'burcat']] };
  const built = win.MolAstriaNet.build({ sources: [], items }, [], terms);
  assert.ok(built.entities.some((e) => e.name === '铜' && e.docs.size === 1));
  assert.ok(built.entities.some((e) => e.name === '酶' && e.docs.size === 1));
  assert.ok(built.entities.some((e) => e.name === 'k 点' && e.docs.size === 1));
  assert.ok(built.entities.some((e) => e.kind === 'category' && e.name === '量子化学' && e.docs.size === 2));
  assert.ok(built.entities.some((e) => e.kind === 'topic' && e.name === '分子动力学' && e.docs.size === 2));
  // Full-corpus scanning across 203 docs for 7+ unindexed entities would exceed 1,400 hit() calls.
  assert.ok(win.__hitCalls < 100, `expected indexed candidate pools (<100 hit() calls), got ${win.__hitCalls}`);
});

test('indexed mention lookup matches full-scan ent.docs, ent.W, and docs[i].ents across the full corpus', () => {
  const src = readFileSync(new URL('hub/net-engine.js', root), 'utf8');
  assert.ok(src.includes('for (const d of pool) {'), 'expected indexed candidate pool loop');
  const fullScanSrc = src.replace('for (const d of pool) {', 'for (const d of docs) {');
  const refWin = {};
  new Function('window', fullScanSrc)(refWin);

  const reference = refWin.MolAstriaNet.build(window.CHEMRESEARCH_DATA, window.CHEMDB_CONTENT.guides, window.MolAstriaTerms);
  assert.equal(net.docs.length, reference.docs.length);
  assert.equal(net.entities.length, reference.entities.length);

  for (let i = 0; i < reference.entities.length; i++) {
    const got = net.entities[i];
    const exp = reference.entities[i];
    assert.equal(got.key, exp.key);
    assert.equal(got.W, exp.W, `full-corpus W mismatch for ${exp.name}`);
    assert.deepEqual(
      [...got.docs.entries()].sort((a, b) => a[0] - b[0]),
      [...exp.docs.entries()].sort((a, b) => a[0] - b[0]),
      `full-corpus ent.docs mismatch for ${exp.name}`,
    );
  }
  for (let i = 0; i < reference.docs.length; i++) {
    assert.deepEqual(
      [...net.docs[i].ents.entries()].sort((a, b) => a[0] - b[0]),
      [...reference.docs[i].ents.entries()].sort((a, b) => a[0] - b[0]),
      `full-corpus docs[${i}].ents mismatch for ${reference.docs[i].id}`,
    );
  }
});

test('MolAstriaNet.build deduplicates strip() calls and indexes only entity-needed tokens and Han n-grams', () => {
  const src = readFileSync(new URL('hub/net-engine.js', root), 'utf8');
  assert.ok(src.includes('const strip = (html) => {'), 'expected strip() helper');
  assert.ok(src.includes('const tokenDocs = new Map();'), 'expected tokenDocs index');
  assert.ok(src.includes('const han2Docs = new Map();'), 'expected han2Docs index');

  const instrumented = src
    .replace('const strip = (html) => {', 'const strip = (html) => { window.__stripCalls++;')
    .replace('return { dedupe, docs, entities: live,', 'window.__indexSizes = { tokens: tokenDocs.size, han1: han1Docs.size, han2: han2Docs.size }; return { dedupe, docs, entities: live,');
  const win = { __stripCalls: 0, __indexSizes: null };
  new Function('window', instrumented)(win);

  const items = [
    { id: 'e1', title: '<b>ORCA</b> tutorial', excerpt: 'Shared crawler boilerplate', source: 'resdir', type: 'software', category: '量子化学', tags: [] },
  ];
  for (let i = 0; i < 60; i++) {
    items.push({
      id: `noise-${i}`,
      title: `Unrelated alpha${i} beta${i} gamma${i} 噪声明细${i}`,
      excerpt: i < 30 ? 'Shared crawler boilerplate' : `Unique noise${i} delta${i} 冗余字符${i}`,
      source: 'arxiv',
      type: 'preprint',
      tags: [],
    });
  }
  const built = win.MolAstriaNet.build({ sources: [], items }, [], { groups: [['量子化学', 'quantum chemistry']] });
  assert.equal(built.docs.length, 61);
  // 61 titles + 1 shared boilerplate excerpt + 30 unique excerpts = 92 strip() calls (duplicate strip() would be 2x = 184+).
  assert.ok(win.__stripCalls <= 95, `expected deduplicated strip() calls (<=95), got ${win.__stripCalls}`);
  // Filtered indexing: noise tokens/Han bigrams from unrelated docs must not bloat tokenDocs or han2Docs.
  assert.ok(win.__indexSizes.tokens < 20, `expected filtered tokenDocs (<20 keys), got ${win.__indexSizes.tokens}`);
  assert.ok(win.__indexSizes.han2 < 20, `expected filtered han2Docs (<20 keys), got ${win.__indexSizes.han2}`);
});

test('HAN2_TABLE distributes Han bigrams sharing a trailing character and keeps lookup tables hole-free', () => {
  const src = readFileSync(new URL('hub/net-engine.js', root), 'utf8');
  const indexCall = 'indexDocs(docs, titleHasHanArr, tagInfo, tagDocs, catDocs, normTagDocs, tokenDocs, han1Docs, han2Docs, docHanMask, docTokTitle, docTokTags, docTokBody, hasTokens, hasHan, hasNormTag);';
  assert.ok(src.includes(indexCall), 'expected indexDocs() call');
  const instrumented = src
    .replace(
      indexCall,
      `(() => {
        let han2Direct = 0, han2Collisions = 0, han2Holes = 0, tokHoles = 0;
        for (let i = 0; i < HAN2_TABLE.length; i++) {
          if (!(i in HAN2_TABLE)) han2Holes++;
          else if (HAN2_TABLE[i] === TOK_COLLISION) han2Collisions++;
          else if (HAN2_TABLE[i] !== null) han2Direct++;
        }
        for (let i = 0; i < TOK_TABLE.length; i++) {
          if (!(i in TOK_TABLE)) tokHoles++;
        }
        window.__during = { han2Direct, han2Collisions, han2Holes, tokHoles, han2Size: han2Docs.size };
      })(); ${indexCall}`,
    )
    .replace(
      'return { dedupe, docs, entities: live,',
      `(() => {
        let han2NonNull = 0, han2Holes = 0, tokNonNull = 0, tokHoles = 0;
        for (let i = 0; i < HAN2_TABLE.length; i++) {
          if (!(i in HAN2_TABLE)) han2Holes++;
          else if (HAN2_TABLE[i] !== null) han2NonNull++;
        }
        for (let i = 0; i < TOK_TABLE.length; i++) {
          if (!(i in TOK_TABLE)) tokHoles++;
          else if (TOK_TABLE[i] !== null) tokNonNull++;
        }
        window.__after = { han2NonNull, han2Holes, tokNonNull, tokHoles };
      })(); return { dedupe, docs, entities: live,`,
    );

  const win = {};
  new Function('window', instrumented)(win);
  const bigrams = ['化学', '力学', '光学', '声学', '热学', '电学', '磁学', '数学', '药学', '医学'];
  const items = bigrams.map((bg, i) => ({
    id: `bg-${i}`,
    title: `${bg}与 ORCA 研究`,
    excerpt: `关于${bg}的计算方法`,
    source: 'sobereva',
    type: 'tutorial',
    tags: [],
  }));
  const terms = { groups: bigrams.map((bg) => [bg]) };
  const built = win.MolAstriaNet.build({ sources: [], items }, [], terms);

  assert.equal(win.__during.han2Size, bigrams.length);
  assert.equal(win.__during.han2Holes, 0, 'HAN2_TABLE must have zero holes during build');
  assert.equal(win.__during.tokHoles, 0, 'TOK_TABLE must have zero holes during build');
  // With multiplicative mixing, bigrams sharing trailing char '学' spread across distinct slots (old key & 4095 gave 0 direct slots).
  assert.ok(win.__during.han2Direct >= 8, `expected >=8 direct HAN2_TABLE slots for shared-suffix bigrams, got ${win.__during.han2Direct}`);
  assert.deepEqual(win.__after, { han2NonNull: 0, han2Holes: 0, tokNonNull: 0, tokHoles: 0 });
  for (const bg of bigrams) {
    assert.ok(built.entities.some((e) => e.name === bg && e.docs.size === 1), `expected entity match for ${bg}`);
  }
});

test('MolAstriaNet.build cleans up lookup tables and hit context when matching throws', () => {
  const src = readFileSync(new URL('hub/net-engine.js', root), 'utf8');
  const instrumented = src
    .replace(
      'for (const d of pool) {',
      'if (window.__failOnce) { window.__failOnce = false; throw new Error("injected match failure"); } for (const d of pool) {',
    )
    .replace(
      'window.MolAstriaNet = { build, distance };',
      'window.__inspectTables = () => ({ activeHitCtx, hanFlagsNonZero: HAN_FLAGS.reduce((n, v) => n + (v !== 0 ? 1 : 0), 0), han2NonNull: HAN2_TABLE.filter((v) => v !== null).length, tokNonNull: TOK_TABLE.filter((v) => v !== null).length }); window.MolAstriaNet = { build, distance };',
    );
  const win = { __failOnce: true };
  new Function('window', instrumented)(win);
  const data = {
    sources: [],
    items: [{ id: 'd1', title: 'Gaussian 量子化学教程', excerpt: 'DFT 计算', source: 'resdir', type: 'software', tags: [] }],
  };
  const terms = { groups: [['量子化学', 'quantum chemistry'], ['密度泛函', 'dft']] };

  assert.throws(() => win.MolAstriaNet.build(data, [], terms), /injected match failure/);
  assert.deepEqual(win.__inspectTables(), { activeHitCtx: null, hanFlagsNonZero: 0, han2NonNull: 0, tokNonNull: 0 });

  const rebuilt = win.MolAstriaNet.build(data, [], terms);
  assert.ok(rebuilt.entities.some((e) => e.name === '量子化学' && e.docs.size === 1));
  assert.deepEqual(win.__inspectTables(), { activeHitCtx: null, hanFlagsNonZero: 0, han2NonNull: 0, tokNonNull: 0 });
});

test('exact entity and full-text queries do not materialize Doc.prototype.tok', () => {
  const fresh = window.MolAstriaNet.build(window.CHEMRESEARCH_DATA, window.CHEMDB_CONTENT.guides, window.MolAstriaTerms);
  const countTok = () => fresh.docs.filter((d) => Object.prototype.hasOwnProperty.call(d, 'tok')).length;
  assert.equal(countTok(), 0, 'build() must not materialize Doc.prototype.tok');

  const orca = fresh.query('ORCA');
  assert.equal(orca.mode, 'entity');
  assert.equal(orca.center.name, 'ORCA');
  assert.ok(orca.primary.length > 0);
  assert.equal(countTok(), 0, 'net.query("ORCA") must not materialize Doc.prototype.tok');

  for (const q of ['DFT', '过渡态', 'electrostatic potential', '分子动力学', 'Gaussian', 'VASP', 'Multiwfn', 'rag', '锂电池 电解液', 'multiwf', 'GW', 'xy']) {
    const r = fresh.query(q);
    assert.ok(r && Array.isArray(r.primary), q);
    fresh.textSearch(q);
  }
  assert.equal(countTok(), 0, 'interactive entity and full-text queries must not materialize Doc.prototype.tok');
});

test('indexed textSearch preserves exact ranked results for short terms, prefixes, and bilingual queries', () => {
  const terms = window.MolAstriaTerms;
  const termWords = new Set(terms.groups.flat());
  const HAN = /[㐀-鿿]/;
  const TYPE_RANK = { tutorial: 3, database: 3, software: 3, handbook: 3, tool: 2, qa: 2, paper: 2, preprint: 2, repo: 2, resource: 1, discipline: 0, archive: 1, job: 0, conference: 0, announcement: 0 };
  const rankDoc = (d) => (TYPE_RANK[d.type] ?? 1) + (d.excerpt ? 0.3 : 0) + (d.date ? Math.min(0.3, Math.max(0, (Date.parse(d.date) - Date.parse('2025-01-01')) / 1e11)) : 0);
  const latinTokSet = (s) => new Set(s.match(/[a-z0-9+]+/g) || []);
  const refFieldScore = (d, t) => {
    const latin = !HAN.test(t);
    const toks = latin ? [...new Set(t.match(/[a-z0-9+]+/g) || [])] : [];
    const simple = latin && toks.length === 1 && toks[0] === t;
    const re = (latin && !simple && toks.length) ? new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`) : null;
    const inside = (f) => t.length >= 3 && (termWords.has(t) && terms.has ? terms.has(d.low[f], t) : d.low[f].includes(t));
    const inField = (f) => {
      if (!latin) return d.low[f].includes(t);
      const set = latinTokSet(d.low[f]);
      const tokHit = toks.length > 0 && toks.every((x) => set.has(x)) && (simple || re.test(d.low[f]));
      return tokHit || inside(f);
    };
    return inField('title') ? 6 : inField('tags') ? 4 : inField('body') ? (d.type === 'handbook' ? 1 : 1.5) : 0;
  };
  const refTextSearch = (q) => {
    const toks = terms.tokens(q);
    const parts = toks.map((t) => {
      const g = terms.groups.find((x) => x.includes(t));
      return { t, syn: g ? g.filter((x) => x !== t) : [] };
    });
    if (!parts.length) return [];
    const whole = net.norm(q);
    const scored = [];
    for (const d of net.docs) {
      let total = 0, matched = 0;
      for (const p of parts) {
        let s = refFieldScore(d, p.t);
        if (!s) for (const y of p.syn) { s = Math.max(s, refFieldScore(d, y) * 0.6); if (s >= 3.6) break; }
        if (s) { matched++; total += s; }
      }
      if (!matched) continue;
      if (whole.length > 1 && d.low.title.includes(whole)) total += 6;
      scored.push({ doc: d, score: total, all: matched === parts.length });
    }
    const all = scored.filter((x) => x.all);
    return (all.length ? all : scored).sort((a, b) => b.score - a.score || rankDoc(b.doc) - rankDoc(a.doc) || a.doc.i - b.doc.i);
  };

  for (const q of ['ORCA', 'DFT', '过渡态', 'electrostatic potential', '分子动力学', 'multiwf', 'rag', '锂电池 电解液', 'GW', 'k 点', '铜']) {
    const got = net.textSearch(q).map((x) => [x.doc.i, +x.score.toFixed(6), x.all]);
    const exp = refTextSearch(q).map((x) => [x.doc.i, +x.score.toFixed(6), x.all]);
    assert.deepEqual(got, exp, `indexed textSearch mismatch for ${q}`);
  }
});

test('public/hub/network.html does not synchronously load merged-data.js or guides-zh.js and defers page scripts', () => {
  const html = readFileSync(new URL('hub/network.html', root), 'utf8');
  assert.doesNotMatch(html, /<script[^>]+src="[^"]*merged-data\.js"/i, 'network.html must not eagerly load merged-data.js');
  assert.doesNotMatch(html, /<script[^>]+src="[^"]*guides-zh\.js"/i, 'network.html must not eagerly load guides-zh.js');
  const scriptTags = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/gi)];
  assert.ok(scriptTags.length >= 8, 'expected deferred script tags in network.html');
  for (const [tag, src] of scriptTags) {
    assert.match(tag, /\bdefer\b/i, `script ${src} in network.html must be deferred`);
  }
});

test('public/hub/network.js loads data scripts in parallel, preserves early queries, yields between stages, and reports load errors', async () => {
  const netJs = readFileSync(new URL('hub/network.js', root), 'utf8');
  const makeHarness = ({ search = '?q=Shermo', preloaded = false } = {}) => {
    const listeners = new Map();
    const docListeners = new Map();
    const winListeners = new Map();
    const makeEl = (id = '', extra = {}) => {
      const attrs = new Map();
      const elListeners = new Map();
      return {
        id,
        value: '',
        hidden: false,
        checked: true,
        disabled: false,
        innerHTML: '',
        textContent: '',
        href: '',
        title: '',
        clientWidth: 900,
        clientHeight: 680,
        width: 900,
        height: 680,
        style: {},
        dataset: {},
        children: [],
        classList: { add() {}, remove() {}, contains: () => false },
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        removeAttribute: (k) => attrs.delete(k),
        addEventListener: (t, fn) => {
          if (!elListeners.has(t)) elListeners.set(t, []);
          elListeners.get(t).push(fn);
        },
        dispatch: (t, ev = {}) => { for (const fn of elListeners.get(t) || []) fn(ev); },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 900, height: 680 }),
        getContext: () => ({
          setTransform() {}, clearRect() {}, save() {}, restore() {}, translate() {}, scale() {},
          setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {}, fill() {},
          strokeText() {}, fillText() {},
        }),
        setPointerCapture() {},
        scrollIntoView() {},
        ...extra,
      };
    };
    const ids = [
      'generatedAt', 'netStats', 'netQ', 'netGo', 'netSuggest', 'presetChips', 'netTrail',
      'graphTitle', 'netBack', 'relayoutBtn', 'fitBtn', 'graphWrap', 'graph', 'tooltip',
      'netFocus', 'netRelated', 'breakdown', 'typeLine', 'typeChips', 'netResults', 'netMore', 'netMsg',
      'missOn', 'missShare', 'missList', 'missActions', 'missCopy', 'missIssue', 'missClear', 'missMsg',
      'dbDirectory', 'netRetry',
    ];
    const els = new Map(ids.map((id) => [id, makeEl(id)]));
    els.get('generatedAt').textContent = '加载中…';
    els.get('netFocus').textContent = '正在加载真实数据…';
    const appendedScripts = [];
    const stored = new Map(), reports = [];
    const stageOrder = [];
    const timers = [];
    const origSetTimeout = (fn) => { const id = timers.length + 1; timers.push({ id, fn, cleared: false }); return id; };
    const origClearTimeout = (id) => { const t = timers.find((x) => x.id === id); if (t) t.cleared = true; };
    const flushStep = async () => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
      const pending = timers.splice(0, timers.length);
      for (const t of pending) if (!t.cleared) t.fn();
      for (let i = 0; i < 5; i++) await Promise.resolve();
    };
    const flushAll = async (limit = 20) => {
      for (let i = 0; i < limit; i++) {
        for (let j = 0; j < 5; j++) await Promise.resolve();
        if (!timers.length) break;
        await flushStep();
      }
    };

    const loc = { href: `http://localhost:8840/hub/network.html${search}`, search, protocol: 'http:' };
    const win = {
      MOLASTRIA_PAY: { accountApi: 'https://local.invalid' },
      MolAstriaTerms: window.MolAstriaTerms,
      MolAstriaNetMisses: window.MolAstriaNetMisses,
      MolAstriaNet: {
        build: (...args) => {
          stageOrder.push('build');
          return window.MolAstriaNet.build(...args);
        },
      },
      MolAstriaWidgets: {
        createTooltip: () => ({ show() {}, hide() {}, scheduleClose() {}, dismiss() {}, isPointerInside: () => false }),
        canvasControls() {},
      },
      matchMedia: () => ({ matches: true, addEventListener() {} }),
      addEventListener: (t, fn) => {
        if (!winListeners.has(t)) winListeners.set(t, []);
        winListeners.get(t).push(fn);
      },
      devicePixelRatio: 1,
      location: loc,
      history: {
        replaceState(_s, _t, u) { loc.href = String(u); loc.search = new URL(loc.href).search; },
        pushState(_s, _t, u) { loc.href = String(u); loc.search = new URL(loc.href).search; },
        back() {},
      },
      ...(preloaded ? { CHEMRESEARCH_DATA: window.CHEMRESEARCH_DATA, CHEMDB_CONTENT: window.CHEMDB_CONTENT } : {}),
    };
    const doc = {
      hidden: false,
      readyState: 'interactive',
      title: '',
      documentElement: { lang: 'zh-CN', dataset: {} },
      activeElement: null,
      head: { append: (el) => appendedScripts.push(el) },
      getElementById: (id) => els.get(id) || null,
      createElement: (tag) => ({ tagName: tag.toUpperCase(), src: '', onload: null, onerror: null, remove() {} }),
      querySelector: () => ({ scrollIntoView() {} }),
      addEventListener: (t, fn) => {
        if (!docListeners.has(t)) docListeners.set(t, []);
        docListeners.get(t).push(fn);
      },
    };
    let focusHtml = '';
    Object.defineProperty(els.get('netFocus'), 'innerHTML', {
      get: () => focusHtml,
      set: (v) => { focusHtml = v; stageOrder.push('render'); },
    });
    let statsHtml = '';
    Object.defineProperty(els.get('netStats'), 'innerHTML', {
      get: () => statsHtml,
      set: (v) => { statsHtml = v; stageOrder.push('renderStats'); },
    });
    let dirHtml = '';
    Object.defineProperty(els.get('dbDirectory'), 'innerHTML', {
      get: () => dirHtml,
      set: (v) => { dirHtml = v; stageOrder.push('renderDirectory'); },
    });

    const fn = new Function(
      'window', 'document', 'location', 'history', 'localStorage', 'URL', 'URLSearchParams',
      'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'performance', 'console', 'fetch',
      netJs,
    );
    fn(
      win, doc, loc, win.history,
      { getItem: (k) => stored.get(k) || null, setItem: (k, v) => stored.set(k, v), removeItem: (k) => stored.delete(k) },
      URL, URLSearchParams, origSetTimeout, origClearTimeout,
      (cb) => origSetTimeout(() => cb(16)), () => {},
      () => ({ getPropertyValue: () => '' }), { now: () => 0 }, { error() {} },
      async (url, opts) => { reports.push({ url, body: JSON.parse(opts.body) }); return { text: async () => '' }; },
    );
    return { win, doc, els, appendedScripts, stageOrder, docListeners, winListeners, stored, reports, flushStep, flushAll };
  };

  // 1. Parallel script injection after first paint, early preset click preserved, and staged yields.
  {
    const h = makeHarness({ search: '?q=Shermo' });
    // Before first paint completes: placeholders intact, presets rendered, no data scripts injected yet.
    assert.equal(h.els.get('netQ').value, 'Shermo');
    assert.match(h.els.get('presetChips').innerHTML, /data-q="ORCA"/);
    assert.equal(h.els.get('netFocus').textContent, '正在加载真实数据…');
    assert.equal(h.appendedScripts.length, 0, 'data scripts wait until after first paint');

    // User clicks preset "ORCA" while data is still loading.
    for (const cb of h.docListeners.get('click') || []) {
      cb({ target: { closest: (sel) => (sel === '[data-q]' ? { dataset: { q: 'ORCA' }, classList: { contains: () => false } } : null) } });
    }
    assert.equal(h.els.get('netQ').value, 'ORCA');

    await h.flushAll();
    assert.deepEqual(h.appendedScripts.map((s) => s.src), ['../merged-data.js', '../atlas/guides-zh.js'], 'both data scripts injected in parallel');

    // Complete both deferred scripts.
    h.win.CHEMRESEARCH_DATA = window.CHEMRESEARCH_DATA;
    h.win.CHEMDB_CONTENT = window.CHEMDB_CONTENT;
    h.appendedScripts[0].onload();
    h.appendedScripts[1].onload();

    // Yield 1: build runs; render has not run yet.
    await h.flushStep();
    assert.deepEqual(h.stageOrder, ['build']);
    assert.equal(h.win.MolAstriaNetView, undefined, 'MolAstriaNetView is not exposed before first render');

    // Yield 2: primary render runs and exposes MolAstriaNetView with the queued "ORCA" query; stats/directory wait.
    await h.flushStep();
    assert.deepEqual(h.stageOrder, ['build', 'render']);
    assert.equal(h.win.MolAstriaNetView.current().center.name, 'ORCA');

    // Remaining yields: renderStats then renderDirectory.
    await h.flushAll();
    assert.deepEqual(h.stageOrder, ['build', 'render', 'renderStats', 'renderDirectory']);
  }

  // 2. Typing into #netQ while loading executes automatically once build finishes.
  {
    const h = makeHarness({ search: '' });
    h.els.get('netQ').value = 'Multiwfn';
    h.els.get('netQ').dispatch('input');
    await h.flushAll();
    h.win.CHEMRESEARCH_DATA = window.CHEMRESEARCH_DATA;
    h.win.CHEMDB_CONTENT = window.CHEMDB_CONTENT;
    h.appendedScripts[0].onload();
    h.appendedScripts[1].onload();
    await h.flushAll();
    assert.equal(h.win.MolAstriaNetView.current().center.name, 'Multiwfn');
  }

  // 3. Error message shown in #netFocus if a deferred data script fails to load.
  {
    const h = makeHarness({ search: '?q=Shermo' });
    await h.flushAll();
    h.appendedScripts[0].onerror();
    await h.flushAll();
    assert.match(h.els.get('netFocus').textContent, /数据加载失败：无法载入 \.\.\/merged-data\.js/);
    const retry = h.els.get('netRetry');
    assert.equal(retry.hidden, false);
    retry.dispatch('click');
    await h.flushAll();
    assert.equal(h.appendedScripts.length, 3, 'retry reuses the in-flight guides request');
    h.win.CHEMRESEARCH_DATA = window.CHEMRESEARCH_DATA;
    h.win.CHEMDB_CONTENT = window.CHEMDB_CONTENT;
    h.appendedScripts[1].onload();
    h.appendedScripts[2].onload();
    await h.flushAll();
    assert.equal(retry.hidden, true);
    assert.equal(h.win.MolAstriaNetView.current().center.name, 'Shermo');
  }

  // 4. Error message shown in #netFocus if guides-zh.js loads without valid guides data.
  {
    const h = makeHarness({ search: '?q=Shermo' });
    await h.flushAll();
    h.win.CHEMRESEARCH_DATA = window.CHEMRESEARCH_DATA;
    h.win.CHEMDB_CONTENT = {};
    h.appendedScripts[0].onload();
    h.appendedScripts[1].onload();
    await h.flushAll();
    assert.match(h.els.get('netFocus').textContent, /数据加载失败：缺少讲解手册数据/);
  }
  // Input immediately after build is still unsubmitted. Do not put it in the address, title,
  // local miss list or reporting queue, even when anonymous reporting is enabled.
  {
    const h = makeHarness({ search: '?q=Shermo', preloaded: true });
    for (let i = 0; i < 12 && !h.stageOrder.length; i++) await h.flushStep();
    assert.deepEqual(h.stageOrder, ['build']);
    const input = h.els.get('netQ');
    input.value = 'draftcatalogword';
    input.dispatch('input');
    input.dispatch('keydown', { key: 'Enter', isComposing: true });
    await h.flushAll();
    assert.equal(h.win.MolAstriaNetView.current().q, 'draftcatalogword');
    assert.equal(input.value, 'draftcatalogword');
    assert.equal(h.win.location.search, '?q=Shermo');
    assert.ok(!h.doc.title.includes('draftcatalogword'));
    assert.equal(h.stored.has(h.win.MolAstriaNetMisses.KEY), false);
    assert.equal(h.reports.length, 0);
    h.els.get('netGo').dispatch('click');
    assert.equal(h.win.location.search, '?q=draftcatalogword');
    assert.equal(h.reports.length, 1);
    assert.equal(h.reports[0].body.q, 'draftcatalogword');
    h.win.location.search = '?select=tag:ORCA';
    h.winListeners.get('popstate').forEach((f) => f());
    assert.equal(h.win.MolAstriaNetView.current().center.name, 'ORCA');
    assert.equal(h.reports.length, 1);
  }
});
