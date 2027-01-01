// 世界 AI 材料实验室（public/ai-labs/）：三个演示的数学对照闭式和直接求和，地图标签互不压住，
// 四十三家实验室中英齐全、每条成果有证据等级和出处、文献都被引用、站内链接和锚点都在，顶栏、SEO 和最近更新接上了。
//   node --test tools/ai-labs-test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const M = createRequire(import.meta.url)('../public/ai-labs/al-models.js');
const read = (file) => readFileSync(new URL(`../public/${file}`, import.meta.url), 'utf8');
const box = { window: {} };
for (const f of ['ai-labs/al-data.js', 'ai-labs/al-map.js', 'industry/ind-data.js', 'open-models/om-data.js']) vm.runInNewContext(read(f), box);
const D = box.window.MOLASTRIA_AILABS, G = box.window.MOLASTRIA_AILABS_MAP;
const close = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
const HAN = /[㐀-鿿]/;
const both = (v, where) => { assert.ok(v?.length >= 2 && v[0].trim() && v[1].trim(), `${where}: both languages`); assert.match(v[0], /[㐀-鿿]|^[\w\s·*()（）.,&-]+$/, `${where}: Chinese`); assert.doesNotMatch(v[1], HAN, `${where}: Chinese in the English text`); };

test('normal distribution: known values, and quantile undoes cdf', () => {
  close(M.cdf(0), 0.5, 1e-14, 'Φ(0)'); close(M.cdf(1.959963985), 0.975, 1e-9, 'Φ(1.96)'); close(M.cdf(-6), 9.8659e-10, 1e-13, 'Φ(−6)');
  for (const p of [1e-4, 0.01, 0.3, 0.5, 0.9, 0.999]) close(M.cdf(M.quantile(p)), p, 1e-9, `quantile ${p}`);
});

test('Wilson interval: solves the score equation, stays inside 0–1, matches the numbers on the page', () => {
  const z = 1.959963985;
  for (const [k, n] of [[36, 57], [8, 34], [1, 9], [50, 200]]) {
    const w = M.wilson(k, n);
    for (const p of [w.lo, w.hi]) close((k / n - p) ** 2, z * z * p * (1 - p) / n, 1e-9, `${k}/${n} score equation`);
  }
  assert.equal(M.wilson(0, 10).lo, 0); close(M.wilson(0, 10).hi, z * z / (10 + z * z), 1e-9, '0 of 10');
  close(M.wilson(36, 57).lo, 0.502, 5e-4, 'A-Lab low'); close(M.wilson(36, 57).hi, 0.745, 5e-4, 'A-Lab high');
  const n = M.trialsFor(0.63, 0.05), half = (m) => { const w = M.wilson(0.63 * m, m); return (w.hi - w.lo) / 2; };
  assert.ok(half(n) <= 0.05 && half(n - 2) > 0.0499, 'the number of trials is just enough');
});

test('“predicted stable”: closed form at 50%, a Monte Carlo check, and the right limits', () => {
  const h = M.hull({ base: 0.5, spread: 100, mae: 40, margin: 0 }), rho = 100 / Math.hypot(100, h.sigma);
  close(h.precision, 2 * (0.25 + Math.asin(rho) / (2 * Math.PI)), 1e-9, 'orthant probability');
  close(h.flagged, 0.5, 1e-12, 'half are selected');
  let seed = 7; const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const p = { base: 0.1, spread: 100, mae: 30, margin: 20 }, r = M.hull(p); let hit = 0, sel = 0, err = 0; const N = 400000;
  for (let i = 0; i < N; i++) { const e = r.mu + 100 * gauss(), d = r.sigma * gauss(); err += Math.abs(d); if (e + d <= -20) { sel++; if (e <= 0) hit++; } }
  close(hit / sel, r.precision, 0.012, 'precision by sampling'); close(sel / N, r.flagged, 0.002, 'selected by sampling'); close(err / N, 30, 0.2, 'σ gives the stated mean error');
  close(M.hull({ base: 0.02, spread: 100, mae: 0.01, margin: 0 }).precision, 1, 2e-3, 'a perfect model');
  close(M.hull({ base: 0.02, spread: 100, mae: 1e6, margin: 0 }).precision, 0.02, 1e-3, 'a useless model gives the base rate');
  let last = 1; for (const mae of [1, 5, 20, 50, 100]) { const q = M.hull({ base: 0.014, spread: 100, mae, margin: 0 }).precision; assert.ok(q < last, 'precision falls with error'); last = q; }
});

test('robot pay-back: units, break-even and the default setting', () => {
  const p = { runs: 300, hand: 3, week: 40, setup: 20, robot: 7, uptime: 0.8, par: 1, af: 6 }, r = M.loop(p);
  close(r.human, 22.5, 1e-12, '300 runs × 3 h ÷ 40 h'); close(r.machine, 20 + 50 * 7 / 134.4, 1e-12, 'robot weeks');
  const at = M.loop({ ...p, runs: r.breakEven }); close(at.human, at.machine, 1e-9, 'the lines cross at break-even');
  assert.equal(M.loop({ ...p, robot: 24, af: 1 }).breakEven, Infinity, 'a slower machine never pays off');
});

test('map: bits, land and labels that never cover each other', () => {
  const raw = Buffer.from(G.bits, 'base64'); let n = 0;
  assert.equal(raw.length, Math.ceil(G.cols * G.rows / 8));
  for (const b of raw) n += b.toString(2).replaceAll('0', '').length;
  assert.equal(n, G.land);
  const land = (lat, lon) => { const c = Math.floor(((lon - G.west + 360) % 360) / G.step), r = Math.floor((G.north - lat) / G.step), i = r * G.cols + c; return !!(raw[i >> 3] & (128 >> (i & 7))); };
  for (const [name, lat, lon, on] of [['Beijing', 39.9, 116.4, 1], ['Kansas', 38.5, -98, 1], ['Bavaria', 48.7, 11.5, 1], ['Alice Springs', -23.7, 133.9, 1], ['mid Pacific', 10, -150, 0], ['North Atlantic', 45, -35, 0], ['Caspian', 41.5, 51, 0]]) assert.equal(land(lat, lon), !!on, name);
  for (const l of D.labs) assert.ok([-1, 0, 1].some((i) => [-1, 0, 1].some((j) => land(l.at[0] + i * G.step, l.at[1] + j * G.step))), `${l.id} is on or next to land`);
  const K = Math.cos(38 * Math.PI / 180);
  for (const region of Object.keys(D.regions)) for (const W of [340, 620, 900, 1200]) {
    const labs = D.labs.filter((l) => l.region === region); if (W < 600 && labs.length > 14) continue;
    const xs = labs.map((l) => l.at[1] * K), ys = labs.map((l) => -l.at[0]), k = Math.min((W - 60) / (Math.max(...xs) - Math.min(...xs) + 8), 400 / (Math.max(...ys) - Math.min(...ys) + 4));
    const items = M.place(labs.map((l) => ({ x0: 30 + (l.at[1] * K - Math.min(...xs) + 4) * k, y0: 60 + (-l.at[0] - Math.min(...ys)) * k, w: l.abbr.length * 8 + 18, h: 26, side: 1 })), { w: W, h: 560 });
    items.forEach((a, i) => items.forEach((b, j) => { if (i < j) assert.ok(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2, `${region} ${W}px: ${labs[i].abbr} and ${labs[j].abbr} overlap`); }));
    items.forEach((a, i) => { assert.ok(a.x - a.w / 2 >= 0 && a.x + a.w / 2 <= W && a.y - a.h / 2 >= 0 && a.y + a.h / 2 <= 560, `${region} ${W}px: ${labs[i].abbr} is inside`); items.forEach((b) => assert.ok(Math.abs(a.x - b.x0) >= a.w / 2 || Math.abs(a.y - b.y0) >= a.h / 2, `${region} ${W}px: ${labs[i].abbr} covers a dot`)); });
  }
  const dots = D.labs.map((l) => [(l.at[1] + 180) * 600 / 360, (75 - l.at[0]) * 263 / 130]);
  for (const a of M.place([[550, 140], [97, 152], [258, 75]].map(([x0, y0]) => ({ x0, y0, w: 150, h: 32, side: 1 })), { w: 600, h: 263, dots })) assert.ok(dots.every(([x, y]) => Math.abs(a.x - x) >= a.w / 2 || Math.abs(a.y - y) >= a.h / 2), 'region names keep clear of every dot');
});

const refIds = new Set(D.refs.map((r) => r.id));
test('laboratories: complete, bilingual, every result has a level and a source', () => {
  assert.equal(D.labs.length, 43, 'the nav, the update item and the page description say 43');
  assert.equal(new Set(D.labs.map((l) => l.id)).size, D.labs.length);
  for (const l of D.labs) {
    assert.match(l.id, /^[a-z0-9]+$/); assert.ok(D.regions[l.region] && D.countries[l.cc] && l.abbr, l.id);
    assert.ok(l.at[0] > -60 && l.at[0] < 75 && Math.abs(l.at[1]) <= 180, `${l.id}: position`);
    assert.ok(l.ways.length && l.ways.every((w) => D.ways[w]) && l.mats.length && l.mats.every((m) => D.mats[m]), `${l.id}: ways and materials`);
    for (const k of ['name', 'place', 'who', 'line', 'does', 'gap']) both(l[k], `${l.id}.${k}`);
    assert.ok(l.out.length >= 1, `${l.id}: a result`);
    for (const [k, zh, en, src] of l.out) { assert.ok(D.evidence[k], `${l.id}: evidence ${k}`); both([zh, en], `${l.id} result`); assert.ok(refIds.has(src) || /^https:\/\/[\w.-]+\.[a-z]{2,}\//.test(src), `${l.id}: source ${src}`); if (k === 'claim') assert.ok(!refIds.has(src) || D.refs.find((r) => r.id === src).pre, `${l.id}: a claim rests on an institution’s page`); }
  }
  for (const k of ['ways', 'mats', 'regions', 'countries']) for (const id of Object.keys(D[k])) assert.ok(D.labs.some((l) => [l.ways, l.mats, [l.region, l.cc]].flat().includes(id)), `${k}.${id} is used`);
  for (const w of Object.values({ ...D.ways, ...D.evidence })) { both(w.name, 'name'); both(w.text, 'text'); }
});

test('cases, timeline, notes and references', () => {
  const used = new Set();
  for (const l of D.labs) for (const o of l.out) used.add(o[3]);
  for (const c of D.cases) { both(c.title, c.id); both(c.text, c.id); for (const r of c.refs) { assert.ok(refIds.has(r), `${c.id}: ${r}`); used.add(r); } if (c.demo) assert.ok(['wilson', 'hull', 'loop'].includes(c.demo)); }
  let year = 0; for (const [y, zh, en, r, l] of D.timeline) { assert.ok(y > year, 'years in order'); year = y; both([zh, en], y); assert.ok(refIds.has(r) && D.labs.some((x) => x.id === l), `${y}`); used.add(r); }
  D.notes.forEach((n, i) => both(n, `note ${i}`));
  const dois = new Set();
  for (const r of D.refs) { assert.ok(used.has(r.id), `${r.id} is cited`); assert.match(r.doi, /^10\.\d{4,9}\/\S+$/); assert.ok(!dois.has(r.doi.toLowerCase()), `duplicate ${r.doi}`); dois.add(r.doi.toLowerCase()); assert.ok(r.title && r.authors && r.journal && r.year >= 2010 && r.year <= 2027, r.id); assert.equal(/^10\.(48550|26434)\//.test(r.doi), !!r.pre, `${r.id}: preprint mark`); }
  // 更正过的数字和原来的数字要一起出现
  const alab = JSON.stringify(D.labs.find((l) => l.id === 'lbl')); for (const s of ['36', '57', '41', '58']) assert.ok(alab.includes(s), `A-Lab ${s}`);
});

test('site links point at pages and anchors that exist', () => {
  const page = (dir) => ['ai-labs', 'chem-ml'].includes(dir) ? null : dir;
  const anchor = {
    'chem-ml': (a) => readFileSync(new URL('../public/chem-ml/cml-zh.js', import.meta.url), 'utf8').includes(`"id":"${a.slice(2)}"`) || new RegExp(`id: ?["']${a.slice(2)}["']`).test(read('chem-ml/cml-zh.js')),
    industry: (a) => Object.values(box.window.MOLASTRIA_IND.companies).some((c) => `co-${c.id}` === a),
    'ai-labs': (a) => /^al-d-(wilson|hull|loop)$/.test(a),
    spectra: (a) => /^m-\w+$/.test(a) && readFileSync(new URL('../public/search/site-index-en.js', import.meta.url), 'utf8').includes(a),
  };
  for (const l of D.labs) for (const [zh, en, href] of l.site) {
    both([zh, en], `${l.id} link`); const [file, a] = href.split('#'), dir = file.split('/')[0];
    assert.ok(existsSync(new URL(`../public/${file}`, import.meta.url)), `${l.id}: ${file}`);
    if (!a) continue;
    if (anchor[dir]) assert.ok(anchor[dir](a), `${l.id}: ${href}`);
    else { assert.ok(page(dir)); const idx = readFileSync(new URL('../public/search/site-index-en.js', import.meta.url), 'utf8'); assert.ok(idx.includes(a), `${l.id}: ${href}`); }
  }
});

test('page, nav, SEO, search and updates are wired up; no logos', () => {
  const nav = read('shared-nav.js'), h = read('ai-labs/index.html'), seo = readFileSync(new URL('build-seo.ts', import.meta.url), 'utf8');
  assert.match(nav, /\['ailabs', 'ai-labs\/index\.html'/); assert.ok(nav.includes('43 家实验室'));
  assert.match(h, /data-section="ailabs"/); for (const s of ['../shared-nav.js', '../cite/cite.js', 'al-map.js', 'al-data.js', 'al-models.js', 'al.js', 'al.css']) assert.ok(h.includes(s), s);
  assert.ok(seo.includes('["ai-labs/", "0.7", "monthly"]') && seo.includes('injectHead("ai-labs/index.html"'));
  assert.ok(read('updates/updates-data.js').includes("path: 'ai-labs/index.html'")); assert.ok(read('nav/nav-panels.js').includes('ailabs:'));
  assert.doesNotMatch(read('ai-labs/al.js'), /<img\b/);
  const css = read('ai-labs/al.css'); assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-f]{3,8}\b/i, 'colours come from the shared variables');
});

test('map pins and mobile chips satisfy WCAG 2.5.3 Label in Name in zh and en', () => {
  const unesc = (s) => s.replace(/&(?:amp|lt|gt|quot|#39);/g, (m) => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" })[m]);
  const defaults = { 'al-w-n': '20', 'al-w-k': '14', 'al-h-base': '43', 'al-h-mae': '25', 'al-h-margin': '0', 'al-l-runs': '300', 'al-l-robot': '7', 'al-l-setup': '20', 'al-l-af': '6' };

  function mountMap({ lang, width, data = D }) {
    const els = new Map();
    const make = (id) => {
      const listeners = new Map();
      const el = {
        id, innerHTML: '', textContent: '', value: defaults[id] ?? '', hidden: false,
        clientWidth: id === 'al-map-box' ? width : 640,
        dataset: {}, parentNode: { hidden: false },
        setAttribute() {}, getAttribute() { return null; },
        addEventListener(type, fn) { listeners.set(type, fn); },
        querySelectorAll() { return []; }, querySelector() { return null; },
        classList: { add() {}, remove() {}, contains() { return false; } },
        focus() {}, scrollIntoView() {},
        trigger(type, ev) { listeners.get(type)?.(ev); },
      };
      els.set(id, el);
      return el;
    };
    const get = (id) => els.get(id) || make(id);
    const main = make('al');
    const zoomEl = make('al-zoom');
    zoomEl.querySelectorAll = () => Object.keys(data.regions).concat('').map((r) => ({ dataset: { r }, setAttribute() {} }));
    zoomEl.querySelector = () => ({ focus() {} });
    const sandbox = {
      window: { MOLASTRIA_AILABS: data, MOLASTRIA_AILABS_MAP: G, MOLASTRIA_AILABS_MODELS: M },
      document: { documentElement: { lang }, title: '', getElementById: get, querySelectorAll: () => [] },
      matchMedia: () => ({ matches: false }),
      location: { hash: '' },
      atob: (s) => Buffer.from(s, 'base64').toString('binary'),
      addEventListener() {}, setTimeout() {}, URL, Math, Map, Set, Object, Array, Number, String, RegExp,
    };
    vm.runInNewContext(read('ai-labs/al.js'), sandbox);
    return {
      mapBox: get('al-map-box'),
      zoomTo(r) { zoomEl.trigger('click', { target: { closest: () => ({ dataset: { r } }) } }); },
      main,
    };
  }

  for (const [lang, idx] of [['zh-CN', 0], ['en', 1]]) {
    // 1. World region pins (all 3 regions)
    const desktop = mountMap({ lang, width: 960 });
    const worldPins = [...desktop.mapBox.innerHTML.matchAll(/<g class="al-pin"[^>]*data-r="([^"]+)"[^>]*aria-label="([^"]+)"[^>]*>[\s\S]*?<text[^>]*>([^<]+)<\/text><\/g>/g)];
    assert.equal(worldPins.length, Object.keys(D.regions).length, `${lang}: all 3 world pins rendered`);
    for (const [, r, rawAria, rawVisible] of worldPins) {
      const aria = unesc(rawAria), visible = unesc(rawVisible);
      assert.ok(aria.startsWith(visible), `${lang} world pin ${r}: "${aria}" must start with "${visible}"`);
    }

    // 2. Regional SVG pins (all 43 labs across all 3 regions)
    const seenRegional = new Set();
    for (const r of Object.keys(D.regions)) {
      desktop.zoomTo(r);
      const pins = [...desktop.mapBox.innerHTML.matchAll(/<a class="al-pin" href="#l-([^"]+)" aria-label="([^"]+)">[\s\S]*?<text[^>]*>([^<]+)<\/text><title>([^<]+)<\/title><\/a>/g)];
      const expected = D.labs.filter((l) => l.region === r);
      assert.equal(pins.length, expected.length, `${lang} ${r}: all regional pins rendered`);
      for (const [, id, rawAria, rawVisible, rawTitle] of pins) {
        seenRegional.add(id);
        const lab = D.labs.find((l) => l.id === id);
        const aria = unesc(rawAria), visible = unesc(rawVisible), title = unesc(rawTitle);
        const full = lab.name[idx];
        assert.equal(visible, lab.abbr, `${lang} ${id}: visible text is abbr`);
        assert.equal(title, full, `${lang} ${id}: SVG <title> preserves full name`);
        assert.ok(aria.toLowerCase().startsWith(visible.toLowerCase()), `${lang} regional pin ${id}: "${aria}" must start with "${visible}"`);
        if (full.toLowerCase().startsWith(lab.abbr.toLowerCase())) {
          assert.equal(aria, full, `${lang} regional pin ${id}: no duplicate abbr prefix`);
        } else {
          assert.equal(aria, idx ? `${lab.abbr}, ${full}` : `${lab.abbr}，${full}`, `${lang} regional pin ${id}: prefixed full name`);
        }
      }
    }
    assert.equal(seenRegional.size, D.labs.length, `${lang}: verified all 43 regional pins`);

    // 3. Mobile chip links (real North America >14 labs + synthetic all-43-labs check)
    const mobileNa = mountMap({ lang, width: 360 });
    mobileNa.zoomTo('na');
    const naChips = [...mobileNa.mapBox.innerHTML.matchAll(/<a([^>]*)><span lang="en">([^<]+)<\/span><\/a>/g)];
    assert.equal(naChips.length, D.labs.filter((l) => l.region === 'na').length, `${lang}: mobile NA chips rendered`);
    for (const [, attrs, rawVisible] of naChips) {
      assert.doesNotMatch(attrs, /\blang=/, `${lang}: lang="en" moved off <a> onto nested <span>`);
      const aria = unesc(attrs.match(/aria-label="([^"]+)"/)[1]);
      const visible = unesc(rawVisible);
      assert.ok(aria.toLowerCase().startsWith(visible.toLowerCase()), `${lang} mobile chip: "${aria}" must start with "${visible}"`);
    }

    const allInNa = { ...D, labs: D.labs.map((l) => ({ ...l, region: 'na' })) };
    const mobileAll = mountMap({ lang, width: 360, data: allInNa });
    mobileAll.zoomTo('na');
    const allChips = [...mobileAll.mapBox.innerHTML.matchAll(/<a([^>]*)><span lang="en">([^<]+)<\/span><\/a>/g)];
    assert.equal(allChips.length, D.labs.length, `${lang}: all 43 labs rendered as mobile chips`);
    for (const [, attrs, rawVisible] of allChips) {
      assert.doesNotMatch(attrs, /\blang=/, `${lang}: mobile chip <a> has no lang attribute`);
      const id = attrs.match(/href="#l-([^"]+)"/)[1];
      const lab = D.labs.find((l) => l.id === id);
      const aria = unesc(attrs.match(/aria-label="([^"]+)"/)[1]);
      const visible = unesc(rawVisible);
      const full = lab.name[idx];
      assert.equal(visible, lab.abbr);
      assert.ok(aria.toLowerCase().startsWith(visible.toLowerCase()), `${lang} mobile chip ${id}: "${aria}" must start with "${visible}"`);
      if (full.toLowerCase().startsWith(lab.abbr.toLowerCase())) {
        assert.equal(aria, full, `${lang} mobile chip ${id}: no duplicate abbr prefix`);
      } else {
        assert.equal(aria, idx ? `${lab.abbr}, ${full}` : `${lab.abbr}，${full}`, `${lang} mobile chip ${id}: prefixed full name`);
      }
    }
  }
});
