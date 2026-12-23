import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const starters = require('../public/chat/chat-starters.js');
const personaMod = require('../public/home-persona.js');

const indexHtml = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const homeHeroCss = readFileSync(new URL('../public/home-hero.css', import.meta.url), 'utf8');
const navSource = readFileSync(new URL('../public/shared-nav.js', import.meta.url), 'utf8');
const chatJs = readFileSync(new URL('../public/chat/chat.js', import.meta.url), 'utf8');

const OFFICIAL_ROOMS = ['lobby', 'qc', 'mlip', 'software', 'papers', 'study', 'site'];

test('chat-starters: every official room has bilingual curated starter prompts', () => {
  assert.equal(starters.DRAFT_KEY, 'molastria-chat-draft');
  for (const id of OFFICIAL_ROOMS) {
    const meta = starters.roomMeta(id);
    assert.ok(meta, `roomMeta exists for ${id}`);
    assert.ok(meta.zh && meta.en, `roomMeta(${id}) has zh and en labels`);
    const zhList = starters.startersFor(id, false);
    const enList = starters.startersFor(id, true);
    assert.ok(Array.isArray(zhList) && zhList.length >= 2, `startersFor(${id}, false) has at least 2 prompts`);
    assert.equal(enList.length, zhList.length, `startersFor(${id}) has matching zh/en counts`);
    for (let i = 0; i < zhList.length; i++) {
      assert.ok(typeof zhList[i] === 'string' && zhList[i].trim().length > 4, `${id} zh prompt ${i} is non-empty`);
      assert.ok(typeof enList[i] === 'string' && enList[i].trim().length > 4, `${id} en prompt ${i} is non-empty`);
      assert.ok(!/[㐀-鿿]/.test(enList[i]), `${id} English prompt contains no Han characters: ${enList[i]}`);
    }
  }
  assert.ok(starters.HOME_FEATURED.length >= 3, 'HOME_FEATURED has at least 3 prompts');
  for (const item of starters.HOME_FEATURED) {
    assert.ok(OFFICIAL_ROOMS.includes(item.room), `HOME_FEATURED room ${item.room} is an official room`);
    assert.ok(item.zh && item.en && !/[㐀-鿿]/.test(item.en), 'HOME_FEATURED prompts are bilingual');
  }
});

test('chat-starters: startersFor falls back cleanly for custom rooms and draft helpers work with storage', () => {
  const fallback = starters.startersFor('custom-user-room', true);
  assert.ok(fallback.length >= 2, 'custom room falls back to lobby starters');
  assert.deepEqual(starters.readDrafts(null), Object.create(null), 'readDrafts returns empty map when storage is unavailable');
  assert.equal(starters.saveDraft('qc', 'test prompt', null), false, 'saveDraft returns false safely without storage');

  const bag = new Map();
  const fakeStorage = {
    getItem: (k) => (bag.has(k) ? bag.get(k) : null),
    setItem: (k, v) => { bag.set(k, String(v)); }
  };
  assert.equal(starters.saveDraft('qc', 'ORCA SCF help', fakeStorage), true);
  assert.equal(starters.readDrafts(fakeStorage).qc, 'ORCA SCF help');

  // Preserves author-scoped drafts in other rooms while writing a guest starter draft for the target room.
  fakeStorage.setItem(starters.DRAFT_KEY, JSON.stringify({
    mlip: { text: 'Alice private draft', owner: 'alice1' }
  }));
  assert.equal(starters.saveDraft('qc', 'ORCA opt help', fakeStorage), true);
  const raw = JSON.parse(fakeStorage.getItem(starters.DRAFT_KEY));
  assert.deepEqual(raw.mlip, { text: 'Alice private draft', owner: 'alice1' });
  assert.deepEqual(raw.qc, { text: 'ORCA opt help', owner: '' });
  assert.equal(starters.readDrafts(fakeStorage).mlip, undefined);
  fakeStorage.setItem('molastria-chat', JSON.stringify({ uid: 'alice1' }));
  fakeStorage.setItem(starters.DRAFT_KEY, JSON.stringify({ ...raw, study: 'old note' }));
  assert.equal(starters.readDrafts(fakeStorage).study, undefined);
  assert.equal(starters.readDrafts(fakeStorage).qc, 'ORCA opt help');
});

test('home-persona: 4 personas have bilingual copy, valid official rooms, and valid section IDs', () => {
  assert.equal(personaMod.STORAGE_KEY, 'molastria-persona');
  assert.equal(personaMod.DEFAULT_ID, 'compchem');
  assert.deepEqual(
    personaMod.PERSONAS.map((p) => p.id),
    ['learner', 'compchem', 'mlai', 'builder']
  );

  // Extract valid section IDs from public/shared-nav.js GROUPS tuples: ['id', 'href', ...]
  const navIds = new Set(Array.from(navSource.matchAll(/\[\s*'([a-z0-9-]+)'\s*,\s*'[^']+\.html/g), (m) => m[1]));
  assert.ok(navIds.size >= 50, `extracted full section catalog IDs from shared-nav.js (got ${navIds.size})`);

  const seenHrefs = new Set();
  for (const p of personaMod.PERSONAS) {
    assert.equal(personaMod.tabId(p.id), `pr-tab-${p.id}`, `${p.id} tabId follows pr-tab-<id> convention`);
    assert.ok(p.zh && p.en && !/[㐀-鿿]/.test(p.en), `${p.id} label is bilingual`);
    assert.ok(p.roomZh && p.roomEn && !/[㐀-鿿]/.test(p.roomEn), `${p.id} room label is bilingual`);
    assert.ok(p.links.length === 3, `${p.id} has 3 curated starter links`);
    for (const link of p.links) {
      assert.ok(link.zh && link.en && !/[㐀-鿿]/.test(link.en), `${p.id} link "${link.href}" is bilingual`);
      assert.ok(link.href && link.href.includes('index.html'), `${p.id} link href points to a valid section page`);
      assert.ok(!seenHrefs.has(link.href), `duplicate persona link href "${link.href}" across tabs`);
      seenHrefs.add(link.href);
    }
    assert.ok(Array.isArray(p.sections) && p.sections.length >= 5, `${p.id} has sections list`);
    for (const sid of p.sections) {
      assert.ok(navIds.has(sid), `${p.id} section id "${sid}" exists in shared-nav.js`);
    }
    assert.ok(OFFICIAL_ROOMS.includes(p.room), `${p.id} room "${p.room}" is an official room`);
    assert.ok(starters.startersFor(p.room, false).length >= 2, `${p.id} room "${p.room}" has starter prompts`);
  }
  assert.ok(seenHrefs.has('spectra/index.html'), 'PERSONAS includes spectra/index.html');
  assert.ok(seenHrefs.has('lab/index.html'), 'PERSONAS includes lab/index.html');
  assert.ok(seenHrefs.has('chemistry/computational/index.html'), 'PERSONAS includes the seven computational-chemistry chapters');
  assert.ok(personaMod.byId('compchem').links.some((l) => l.href === 'spectra/index.html'), 'compchem links to spectra/index.html');
  assert.ok(personaMod.byId('mlai').links.some((l) => l.href === 'lab/index.html'), 'mlai links to lab/index.html');
  assert.ok(personaMod.byId('mlai').sections.includes('chemml'), 'mlai still highlights chemml in sections');
  // The handbook explains databases and programs to researchers; a learner starts with chapters, halls and games, and the
  // suggestion above these links is a guided route (tools/home-test.mjs checks that it exists).
  assert.equal(personaMod.byId('learner').links[0].href, 'chemistry/computational/index.html', 'learners start with the computational chemistry hall');
  assert.equal(personaMod.byId('learner').route.id, 'zero');
});

test('home index.html: persona router is inside #hero above the fold and buried .paths section is removed', () => {
  const heroStart = indexHtml.indexOf('<section class="intro" id="hero">');
  const metricsStart = indexHtml.indexOf('<section class="metrics"');
  assert.ok(heroStart > 0 && metricsStart > heroStart, '#hero section appears before .metrics');
  const heroHtml = indexHtml.slice(heroStart, metricsStart);
  assert.ok(heroHtml.includes('id="persona-router"'), '#persona-router is rendered inside #hero');
  for (const p of personaMod.PERSONAS) {
    assert.match(
      heroHtml,
      new RegExp(`<button[^>]*id="${personaMod.tabId(p.id)}"[^>]*data-persona="${p.id}"[^>]*aria-controls="pr-links"`),
      `persona tab "${p.id}" has id and aria-controls="pr-links"`
    );
  }
  assert.ok(heroHtml.includes('<div class="pr-links" id="pr-links" role="tabpanel" aria-labelledby="pr-tab-compchem"><a class="pr-link" href="spectra/index.html">'), '#pr-links fallback has aria-labelledby="pr-tab-compchem" and starts with spectra/index.html');
  assert.ok(heroHtml.includes('id="hero-chat-bar"'), '#hero-chat-bar is rendered inside #hero');
  assert.ok(heroHtml.includes('id="chat-pill"'), '#chat-pill is rendered inside #hero');
  assert.ok(!/<section[^>]*class="paths"/.test(indexHtml), 'buried <section class="paths"> has been removed');
  assert.ok(indexHtml.includes('src="chat/chat-starters.js"'), 'index.html loads chat/chat-starters.js');
  assert.ok(indexHtml.includes('src="home-persona.js"'), 'index.html loads home-persona.js');
});

test('chat.js: persists guest drafts in localStorage and exposes starter chips in empty and disconnected states', () => {
  assert.match(chatJs, /localStorage\.getItem\(C\.DRAFT_KEY\)/, 'chat.js reads drafts from localStorage');
  assert.match(chatJs, /localStorage\.setItem\(C\.DRAFT_KEY/, 'chat.js writes drafts to localStorage');
  assert.match(chatJs, /function starterChips\(/, 'chat.js defines starterChips helper');
  assert.match(chatJs, /function applyStarter\(/, 'chat.js defines applyStarter helper');
  assert.match(chatJs, /const offlineDraft = V\.pane === 'room' && !realRoom && !S\.known;/, 'renderComposer allows preview draft composer while connecting or idle');
  assert.match(chatJs, /function preConnectHint\(\)/, 'renderComposer picks its draft hint from the connection state');
  assert.match(chatJs, /offlineDraft \? V\.conn : 'on'/, 'composeKey changes with each connection state so the hint stays current');
  assert.match(chatJs, /Connecting to the rooms… You can draft your message now and send once connected\./, 'renderComposer shows neutral connecting-draft hint');
  assert.match(chatJs, /const signInBtn = guest && api && !offlineDraft/, 'renderComposer omits signInBtn while the rooms are not connected');
});

test('home-hero.css: persona tabs wrap cleanly without single-line clipping or ellipsis truncation', () => {
  const tabsRule = homeHeroCss.match(/\.pr-tabs\s*\{([^}]*)\}/);
  assert.ok(tabsRule, 'public/home-hero.css defines .pr-tabs rule');
  assert.match(tabsRule[1], /display\s*:\s*flex\b/, '.pr-tabs uses flexbox layout');
  assert.match(tabsRule[1], /flex-wrap\s*:\s*wrap\b/, '.pr-tabs enables flex-wrap: wrap');
  assert.doesNotMatch(tabsRule[1], /grid-template-columns\s*:/, '.pr-tabs does not lock into rigid equal-width grid columns');

  const tabRules = [...homeHeroCss.matchAll(/\.pr-tab\s*\{([^}]*)\}/g)];
  assert.ok(tabRules.length > 0, 'public/home-hero.css defines .pr-tab rule');
  const tabBody = tabRules.map((m) => m[1]).join(';');
  assert.doesNotMatch(tabBody, /white-space\s*:\s*nowrap\b/, '.pr-tab does not force single-line white-space: nowrap');
  assert.doesNotMatch(tabBody, /overflow\s*:\s*hidden\b/, '.pr-tab does not clip text with overflow: hidden');
  assert.doesNotMatch(tabBody, /text-overflow\s*:\s*ellipsis\b/, '.pr-tab does not truncate text with text-overflow: ellipsis');
  assert.match(tabBody, /white-space\s*:\s*normal\b/, '.pr-tab allows wrapping with white-space: normal');
  assert.match(tabBody, /overflow\s*:\s*visible\b/, '.pr-tab keeps overflow: visible');
  assert.match(tabBody, /overflow-wrap\s*:\s*anywhere\b/, '.pr-tab allows long tokens to wrap with overflow-wrap: anywhere');
});
