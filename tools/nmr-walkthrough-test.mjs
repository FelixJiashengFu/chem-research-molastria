// 逐步解谱讲解（public/nmr/walkthrough/）：nw-core.js 的纯逻辑和生成的文件。
// 照 nmr-walkthrough 自己的 scripts/test.mjs：每个示例校验没有警告、没有来源就拒绝；另外核对“数据必须真实”的两道关
// （ground 把用户数据里找不到的数改标成 ≈ / *，finalize 换掉模型写的来源）、提示词、取 JSON，以及页面接上了顶栏、SEO 和最近更新。
// 设 NMRW_SRC=<nmr-walkthrough 的路径> 时，再对照上游的 lib/build.mjs：校验结果和生成的网页逐字一样。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'public/nmr/walkthrough');
const require = createRequire(import.meta.url);
const W = require(join(DIR, 'nw-core.js'));
const ctx = { window: {} };
vm.runInNewContext(readFileSync(join(DIR, 'nw-guide.js'), 'utf8'), ctx);
const G = JSON.parse(JSON.stringify(ctx.window.MOLASTRIA_NMRW_GUIDE));
const TPL = readFileSync(join(DIR, 'player.html'), 'utf8');
const ex = (id) => JSON.parse(JSON.stringify(G.examples.find((e) => e.id === id).spec));

test('generated files: player.html matches the fingerprint, every upstream example in order, guide and schema, MIT licence', () => {
  assert.equal(createHash('sha256').update(TPL).digest('hex').slice(0, 16), G.upstream.playerSha, 'player.html edited by hand: run node tools/nmr-walkthrough-sync.mjs --src …');
  assert.ok(TPL.includes('/*__SPEC__*/null') && TPL.includes('__TITLE__'));
  assert.deepEqual(G.examples.map((e) => e.id), ['ethyl-crotonate', 'estragole', 'pulegone', 'vanillin', 'melatonin', 'ibuprofen']);
  // 三个多谱联用的示例（上游 dcaf255）：¹H、¹³C 加二维谱
  for (const id of ['estragole', 'pulegone', 'melatonin']) {
    const k = ex(id).spectra.map((sp) => sp.nucleus || sp.type);
    assert.ok(k.includes('1H') && k.includes('13C') && ex(id).spectra.filter((sp) => sp.kind === '2d').length >= 2, id);
  }
  assert.match(G.guide, /数据必须真实/);
  assert.match(G.schema, /sources/);
  assert.match(readFileSync(join(DIR, 'LICENSE.txt'), 'utf8'), /^MIT License/);
  assert.equal(G.upstream.license, 'MIT');
});

test('every example validates with no warnings and builds; no sources is an error, unverified downgrades it', () => {
  for (const e of G.examples) {
    const v = W.validate(e.spec);
    assert.deepEqual(v, { errors: [], warnings: [] }, e.id);
    assert.ok(e.spec.sources.length && e.spec.sources.every((s) => s.url || s.label), `${e.id} has sources`);
    const { html } = W.standalone(TPL, e.spec);
    assert.ok(html.startsWith('<!doctype html>') && html.length > 20000, e.id);
    assert.ok(!html.includes('/*__SPEC__*/null'));
    const bare = { ...e.spec, sources: undefined };
    assert.ok(W.validate(bare).errors.some((m) => m.startsWith('no sources')), `${e.id} rejected without sources`);
    assert.equal(W.validate({ ...bare, unverified: true }).errors.length, 0);
  }
  assert.throws(() => W.build(TPL, { ...ex('vanillin'), sources: [] }), /no sources/);
});

test('validate catches the usual mistakes', () => {
  const s = ex('ethyl-crotonate');
  s.steps[1].peaks = ['nope'];
  s.steps[2].reveal = { atoms: ['ghost'] };
  s.spectra[0].peaks[1].id = s.spectra[0].peaks[0].id;
  const { errors } = W.validate(s);
  assert.ok(errors.some((m) => /unknown peak "nope"/.test(m)));
  assert.ok(errors.some((m) => /unknown atom "ghost"/.test(m)));
  assert.ok(errors.some((m) => /duplicate peak id/.test(m)));
  assert.deepEqual(W.validate(null).errors, ['spec must be an object']);
});

test('validate rejects non-numeric numAt and nH and markup in nucleus', () => {
  const s = ex('ethyl-crotonate');
  s.molecule.atoms[0].numAt = ['0" data-molastria-canary="numAt', 0];
  s.molecule.atoms[1].numAt = [1];
  s.molecule.atoms[2].numAt = [1, Number.NaN];
  s.spectra[0].nucleus = '1H</text><g data-molastria-canary="nucleus-1d"></g><text>';
  s.spectra[0].peaks[0].nH = '<span data-molastria-canary="nH">3</span>';
  s.spectra[0].peaks[1].nH = '2';
  const sp2d = s.spectra.find((sp) => sp.kind === '2d');
  sp2d.x.nucleus = '1H</text><g data-molastria-canary="nucleus-2d-x"></g><text>';
  sp2d.y.nucleus = '13C</text><g data-molastria-canary="nucleus-2d-y"></g><text>';
  const { errors } = W.validate(s);
  assert.ok(errors.some((m) => /atom "C4": numAt must be \[dx, dy\] of finite numbers/.test(m)));
  assert.ok(errors.some((m) => /atom "C3": numAt must be \[dx, dy\] of finite numbers/.test(m)));
  assert.ok(errors.some((m) => /atom "C2": numAt must be \[dx, dy\] of finite numbers/.test(m)));
  assert.ok(errors.some((m) => /spectrum h1: nucleus is required/.test(m)));
  assert.ok(errors.some((m) => /peak hA: nH must be a finite number/.test(m)));
  assert.ok(errors.some((m) => /peak hB: nH must be a finite number/.test(m)));
  assert.ok(errors.some((m) => new RegExp(`spectrum ${sp2d.id}: x needs`).test(m)));
  assert.ok(errors.some((m) => new RegExp(`spectrum ${sp2d.id}: y needs`).test(m)));

  // Valid numeric numAt, numeric nH, and standard nuclei still validate cleanly
  const ok = ex('ethyl-crotonate');
  ok.molecule.atoms[0].numAt = [10, -8];
  ok.spectra[1].nucleus = '19F';
  assert.deepEqual(W.validate(ok), { errors: [], warnings: [] });
});

test('player.html escapes nucleus, axis labels, nH and guards numAt when rendering', () => {
  const s = ex('ethyl-crotonate');
  s.molecule.atoms[0].numAt = ['0" data-molastria-canary="numAt', 0];
  s.spectra[0].nucleus = '1H</text><g data-molastria-canary="nucleus-1d"></g><text>';
  // Keep one spectrum with nucleus === '1H' so tablePanel() exercises the p.nH column
  s.spectra[1].nucleus = '1H';
  s.spectra[1].peaks[0].nH = '<span data-molastria-canary="nH">3</span>';
  const sp2d = s.spectra.find((sp) => sp.kind === '2d');
  sp2d.x.nucleus = '1H</text><g data-molastria-canary="nucleus-2d-x"></g><text>';
  sp2d.y.nucleus = '13C</text><g data-molastria-canary="nucleus-2d-y"></g><text>';
  const sp1dIndex = s.steps.findIndex((st) => st.spectrum === s.spectra[0].id);
  const sp2dIndex = s.steps.findIndex((st) => st.spectrum === sp2d.id);
  assert.ok(sp1dIndex >= 0 && sp2dIndex >= 0);

  // Run player.html's script directly with the unvalidated canary spec in a minimal DOM mock
  const scriptStart = TPL.indexOf('<script>');
  const scriptEnd = TPL.indexOf('</script>', scriptStart);
  assert.ok(scriptStart >= 0 && scriptEnd > scriptStart, 'player.html contains script');
  const code = TPL.slice(scriptStart + '<script>'.length, scriptEnd)
    .replace('/*__SPEC__*/null', () => JSON.stringify(s).replace(/</g, '\\u003c'));
  const makeEl = () => {
    const el = {
      innerHTML: '', className: '', dataset: {}, hidden: false, disabled: false,
      clientWidth: 640, clientHeight: 400, scrollHeight: 100, scrollTop: 0,
      children: [], parentElement: { hidden: false }, listeners: {},
      classList: { toggle() {}, contains() { return false; } },
      setAttribute() {}, querySelector() { return null; },
      addEventListener(ev, fn) { (el.listeners[ev] = el.listeners[ev] || []).push(fn); },
    };
    return el;
  };
  const els = Object.fromEntries(['#app', '#stage', '#mol', '#legend', '#answer', '#stepcard', '#tabs', '#dots', '#prev', '#next', '#auto', '#saybox', '#title'].map((k) => [k, makeEl()]));
  els['#dots'].children = s.steps.map((_, k) => ({ className: '', _k: k }));
  const rendered = [];
  for (const id of ['#stage', '#mol', '#tabs']) {
    let val = '';
    Object.defineProperty(els[id], 'innerHTML', {
      get() { return val; },
      set(v) { val = String(v); rendered.push({ id, html: val }); },
    });
  }
  const sandbox = {
    window: {},
    document: {
      querySelector: (sel) => els[sel] || makeEl(),
      querySelectorAll: () => [],
      addEventListener() {},
    },
    matchMedia: () => ({ matches: true }),
    addEventListener() {},
    requestAnimationFrame() { return 0; },
    cancelAnimationFrame() {},
    performance: { now: () => 0 },
    localStorage: { getItem: () => null, setItem() {} },
    setTimeout, clearTimeout,
  };
  vm.runInNewContext(code, sandbox);
  // Step to 1D spectrum, 2D spectrum, final step (all atoms revealed), and open Table tab
  const clickDot = (idx) => els['#dots'].listeners.click[0]({ target: els['#dots'].children[idx] });
  clickDot(sp1dIndex);
  clickDot(sp2dIndex);
  clickDot(s.steps.length - 1);
  els['#tabs'].listeners.click[0]({ target: { closest: () => ({ dataset: { sp: '#table' } }) } });

  const allHtml = rendered.map((r) => r.html).join('\n');
  assert.doesNotMatch(allHtml, /<g\s+data-molastria-canary=/, 'no injected <g> canary in SVG');
  assert.doesNotMatch(allHtml, /<span\s+data-molastria-canary=/, 'no injected <span> canary in table');
  assert.doesNotMatch(allHtml, /data-molastria-canary="numAt"/, 'no injected numAt attribute in molecule SVG');
  const tableHtml = rendered.filter((r) => r.id === '#stage').at(-1).html;
  assert.ok(tableHtml.includes('&lt;span data-molastria-canary=&quot;nH&quot;&gt;3&lt;/span&gt;H'), 'tablePanel escapes p.nH');
});

test('validate enforces http and https schemes for sources[].url', () => {
  const badUrls = [
    "javascript:void('molastria-canary')",
    '  JaVaScRiPt:alert(1)  ',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'not a valid url',
    '/relative/path',
    123,
    true,
    {},
    Object.create(null),
  ];
  for (const url of badUrls) {
    const s = ex('ethyl-crotonate');
    s.sources = [{ label: 'Canary source', url }];
    const { errors } = W.validate(s);
    assert.ok(errors.length > 0, `expected error for url=${typeof url === 'string' ? url : typeof url}`);
    assert.throws(() => W.build(TPL, s), /Invalid walkthrough spec/);
  }

  const goodSources = [
    { label: 'HTTPS source', url: 'https://example.com/nmr?id=1' },
    { label: 'HTTP source', url: 'http://example.com/nmr' },
    { label: 'Padded uppercase scheme', url: '  HTTPS://Example.COM/path  ' },
    { url: 'https://example.com/url-only' },
    { label: 'Label only without url' },
    { label: 'Label with empty url', url: '' },
    { label: 'Label with whitespace url', url: '   ' },
  ];
  for (const src of goodSources) {
    const s = ex('ethyl-crotonate');
    s.sources = [src];
    assert.deepEqual(W.validate(s).errors, [], `expected valid source: ${JSON.stringify(src)}`);
  }

  const emptyBoth = ex('ethyl-crotonate');
  emptyBoth.sources = [{ label: '', url: '   ' }];
  assert.ok(W.validate(emptyBoth).errors.some((m) => /each source needs a label or url/.test(m)));
});

test('player.html sourcesHtml() never emits unsafe anchor hrefs for crafted specs', () => {
  const s = ex('ethyl-crotonate');
  s.sources = [
    { label: 'Canary source', url: "javascript:void('molastria-canary')" },
    { label: 'Mixed case JS', url: '  JaVaScRiPt:alert(1)  ' },
    { label: 'Data URL', url: 'data:text/html,<script>alert(1)</script>' },
    { label: 'VBScript', url: 'vbscript:msgbox(1)' },
    { url: 'javascript:void(0)' },
    { label: 'Valid HTTPS', url: 'https://example.com/nmr?a=1&b=2' },
    { label: 'Valid HTTP', url: 'http://example.com/legacy' },
    { label: 'Plain text only' },
  ];
  const openTag = '<script>';
  const closeTag = '</script>';
  const start = TPL.indexOf(openTag);
  const end = start === -1 ? -1 : TPL.indexOf(closeTag, start + openTag.length);
  assert.ok(start !== -1 && end !== -1, 'player.html has inline script');
  const script = TPL.slice(start + openTag.length, end)
    .replace('/*__SPEC__*/null', () => JSON.stringify(s).replace(/</g, '\\u003c'))
    .replace('show(0);', 'globalThis.__sourcesHtml = sourcesHtml;');
  const stubEl = () => ({
    dataset: {},
    style: {},
    classList: { toggle() {}, contains() { return false; } },
    children: [],
    addEventListener() {},
    setAttribute() {},
    querySelector() { return null; },
    parentElement: {},
  });
  const elements = new Map();
  const getEl = (sel) => {
    if (!elements.has(sel)) elements.set(sel, stubEl());
    return elements.get(sel);
  };
  const sandbox = {
    URL,
    document: {
      querySelector: getEl,
      querySelectorAll: () => [],
      addEventListener() {},
    },
    window: {},
    matchMedia: () => ({ matches: true }),
    addEventListener() {},
    cancelAnimationFrame() {},
    requestAnimationFrame() { return 0; },
    setTimeout() { return 0; },
    clearTimeout() {},
    localStorage: { getItem() { return null; }, setItem() {} },
    performance: { now: () => 0 },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(script, sandbox);
  const stageHtml = sandbox.__sourcesHtml();
  assert.equal(/<a\s[^>]*href="javascript:/i.test(stageHtml), false);
  assert.equal(/<a\s[^>]*href="data:/i.test(stageHtml), false);
  assert.equal(/<a\s[^>]*href="vbscript:/i.test(stageHtml), false);
  assert.ok(stageHtml.includes('<li>Canary source</li>'));
  assert.ok(stageHtml.includes('<li>Mixed case JS</li>'));
  assert.ok(stageHtml.includes('<li>Data URL</li>'));
  assert.ok(stageHtml.includes('<li>VBScript</li>'));
  assert.ok(stageHtml.includes('<li>javascript:void(0)</li>'));
  assert.ok(stageHtml.includes('<a href="https://example.com/nmr?a=1&amp;b=2" target="_blank" rel="noopener">Valid HTTPS</a>'));
  assert.ok(stageHtml.includes('<a href="http://example.com/legacy" target="_blank" rel="noopener">Valid HTTP</a>'));
  assert.ok(stageHtml.includes('<li>Plain text only</li>'));
});

test('the page HTML: theme goes on <html>, "<" in text cannot close the script, title escaped', () => {
  const s = ex('ethyl-crotonate');
  s.shortTitle = 'a <b> & c';
  s.steps[0].text = { zh: '</script><script>alert(1)</script>', en: 'x' };
  const { html } = W.standalone(TPL, s, { theme: 'dark' });
  assert.match(html, /^<!doctype html>\n<html lang="zh" data-theme="dark">/);
  assert.ok(!html.includes('</script><script>alert(1)'));
  assert.ok(html.includes('<title>a &lt;b&gt; &amp; c</title>'));
  assert.doesNotMatch(W.standalone(TPL, s, { theme: 'evil" onload="x' }).html, /onload/);
});

test('numbersIn reads numbers, decimal commas and ranges', () => {
  const { nums, ranges } = W.numbersIn('δ 7,26 (s); 7.20–7.35 (m, 5H)，J = 15.6 Hz; 2.1 ~ 2.4');
  assert.ok(nums.includes(7.26) && nums.includes(15.6) && nums.includes(5));
  assert.deepEqual(ranges, [[7.2, 7.35], [2.1, 2.4]]);
});

test('ground: numbers in the user data pass; made-up ones are marked ≈ / * and listed', () => {
  const s = ex('ethyl-crotonate');
  // the user's data: every 1D shift and J of the example, written as a peak list
  const lines = s.spectra.filter((sp) => sp.kind !== '2d').map((sp) => `${sp.nucleus}: ` + sp.peaks.map((p) => `${p.ppm}${p.J ? ` (J = ${p.J.join(', ')} Hz)` : ''}`).join(', '));
  const data = lines.join('\n');
  const clean = W.ground({ ...s, spectra: s.spectra.map((sp) => ({ ...sp, peaks: sp.peaks.map((p) => { const q = { ...p }; delete q.est; delete q.Jest; delete q.expected; return q; }) })) }, data);
  // 2D peaks sit on 1D shifts, so they pass too
  assert.deepEqual(clean.flagged, [], JSON.stringify(clean.flagged));
  assert.ok(clean.checked > 10);
  // now the model "remembers" a shift and a J value that the user never gave, and adds a cross peak
  const bad = JSON.parse(JSON.stringify(s));
  const h = bad.spectra.find((sp) => sp.nucleus === '1H');
  const p0 = h.peaks[0];
  delete p0.est; delete p0.Jest;
  p0.ppm = +(p0.ppm + 0.37).toFixed(2);
  p0.J = [11.3];
  const two = bad.spectra.find((sp) => sp.kind === '2d');
  two.peaks.push({ id: 'made-up', x: 9.99, y: 199.9 });
  const g = W.ground(bad, data);
  assert.ok(g.flagged.some((f) => f.kind === 'shift' && f.id === p0.id));
  assert.ok(g.flagged.some((f) => f.kind === 'J' && f.id === p0.id));
  assert.ok(g.flagged.some((f) => f.kind === 'cross' && f.id === 'made-up'));
  const q = g.spec.spectra.find((sp) => sp.nucleus === '1H').peaks[0];
  assert.equal(q.est, true); assert.equal(q.Jest, true);
  assert.equal(g.spec.spectra.find((sp) => sp.kind === '2d').peaks.at(-1).expected, true);
  assert.equal(bad.spectra[0].peaks[0].est, undefined, 'the input spec is not changed');
  // a multiplet centre inside a range the user wrote counts as found
  const r = W.ground({ spectra: [{ id: 'h', kind: '1d', nucleus: '1H', range: [8, 0], peaks: [{ id: 'm', ppm: 7.28, mult: 'm' }] }] }, '7.20–7.35 (m, 5H)');
  assert.deepEqual(r.flagged, []);
});

test('ground on each example: a user who pastes the example\'s own numbers gets nothing re-flagged', () => {
  for (const e of G.examples) {
    const s = ex(e.id);
    const lines = s.spectra.map((sp) => (sp.kind === '2d'
      ? `${sp.type}: ` + sp.peaks.filter((p) => !p.expected).map((p) => `${p.x}/${p.y}`).join(', ')
      : `${sp.nucleus}: ` + sp.peaks.filter((p) => !p.est).map((p) => `${p.ppm}${p.J && !p.Jest ? ` (J = ${p.J.join(', ')} Hz)` : ''}`).join(', ')));
    const g = W.ground(s, lines.join('\n'));
    assert.deepEqual(g.flagged, [], `${e.id}: ${JSON.stringify(g.flagged)}`);
    assert.ok(g.checked > 10, e.id);
  }
});

test('finalize: the user data is the only source, unverified is dropped, the note is honest', () => {
  const s = ex('vanillin');
  s.unverified = true;
  s.sources.push({ label: 'A paper the model remembered', url: 'https://doi.org/10.0000/fake' });
  const out = W.finalize(s, { label: 'My spectra, 2026-11-20', model: 'DeepSeek · deepseek-v4-pro', flagged: [{}, {}], checked: 31, answerGiven: false, lang: 'en' });
  assert.equal(out.sources.length, 1);
  assert.equal(out.sources[0].label, 'My spectra, 2026-11-20');
  assert.ok(!JSON.stringify(out.sources).includes('fake'));
  assert.equal(out.unverified, undefined);
  assert.match(out.sources[0].covers.zh, /31 个数，2 个在用户的数据里找不到/);
  assert.match(out.note.en, /deduced by the model/);
  assert.equal(out.lang, 'en');
  assert.equal(s.sources.length, 3, 'input untouched');
  assert.match(W.finalize(s, {}).sources[0].label, /用户提供/);
  assert.deepEqual(W.validate(out).errors, []);
});

test('prompts: rules, method, schema and one example; the user data are fenced; repair lists the errors', () => {
  const sys = W.systemPrompt(G);
  assert.match(sys, /Use ONLY the numbers the user gives you/);
  assert.match(sys, /Do not write a "sources" field/);
  assert.ok(sys.includes(G.guide) && sys.includes(G.schema));
  assert.ok(sys.includes(JSON.stringify(ex('ethyl-crotonate'))));
  assert.ok(W.estTokens(sys) < 30000, `system prompt ${W.estTokens(sys)} tokens`);
  const u = W.userPrompt({ formula: 'C6H10O2', data: '1H: 6.97 (dq)', answer: '', images: 2 });
  assert.match(u, /Molecular formula: C6H10O2/);
  assert.match(u, /deduce it from the data/);
  assert.match(u, /attached 2 image/);
  assert.match(u, /--- USER DATA[\s\S]*6\.97 \(dq\)[\s\S]*--- END OF USER DATA ---/);
  assert.match(W.userPrompt({ data: 'x', answer: 'vanillin' }), /Expected answer given by the user[^\n]*vanillin/);
  assert.match(W.repairPrompt(['step 2: unknown peak "x"'], ['w']), /unknown peak "x"[\s\S]*Also/);
});

test('extractJSON: fenced, bare, trailing commas; refuses prose', () => {
  assert.deepEqual(W.extractJSON('Here:\n```json\n{"a": 1}\n```\nthanks'), { a: 1 });
  assert.deepEqual(W.extractJSON('sure {"a": [1, 2,], } done'), { a: [1, 2] });
  assert.throws(() => W.extractJSON('no json here'), /no-json/);
  assert.throws(() => W.extractJSON('{"a": '), /bad-json/);
  assert.equal(W.slug(ex('vanillin')), 'c8h8o3-nmr-walkthrough');
  assert.equal(W.slug({ title: { zh: '中文' } }), 'nmr-walkthrough');
});

test('the page: key handling stays in the browser, sandboxed frame, nav / SEO / updates / CI wired up', () => {
  const page = readFileSync(join(DIR, 'index.html'), 'utf8');
  const js = readFileSync(join(DIR, 'nw.js'), 'utf8');
  assert.match(page, /data-section="nmr"/);
  for (const s of ['../../paper/po-core.js', 'nw-guide.js', 'nw-core.js', 'nw.js']) assert.ok(page.includes(`src="${s}"`), s);
  assert.match(js, /sandbox="allow-scripts"/);
  assert.doesNotMatch(js, /allow-same-origin/);
  assert.match(js, /credentials: 'omit'/);
  assert.match(js, /referrerPolicy: 'no-referrer'/);
  assert.doesNotMatch(js, /accountApi|api\.molastria\.com|MolAstriaSync/);
  // the key store is not in the cloud sync list
  const sync = readFileSync(join(ROOT, 'public/sync/sync-core.js'), 'utf8');
  assert.doesNotMatch(sync, /molastria-nmrw/);
  const nav = readFileSync(join(ROOT, 'public/shared-nav.js'), 'utf8');
  assert.match(nav, /nmr\/walkthrough\/index\.html/);
  assert.match(readFileSync(join(ROOT, 'tools/build-seo.ts'), 'utf8'), /"nmr\/walkthrough\/"/);
  assert.match(readFileSync(join(ROOT, 'public/updates/updates-data.js'), 'utf8'), /path: 'nmr\/walkthrough\/index\.html'/);
  assert.match(readFileSync(join(ROOT, '.github/workflows/pages.yml'), 'utf8'), /tools\/nmr-walkthrough-test\.mjs/);
  assert.match(readFileSync(join(ROOT, 'public/nmr/index.html'), 'utf8'), /walkthrough\/index\.html/);
  for (const ch of ['↗', '→', '←']) assert.ok(!js.includes(ch + '<') && !page.includes(ch), `no ${ch} arrow characters on buttons`);
});

const SRC = process.env.NMRW_SRC;
test('against the upstream nmr-walkthrough (NMRW_SRC)', { skip: !SRC || !existsSync(join(SRC || '.', 'lib/build.mjs')) }, async () => {
  const up = await import(pathToFileURL(join(SRC, 'lib/build.mjs')).href);
  for (const e of G.examples) {
    assert.equal(W.standalone(TPL, e.spec).html, up.build(e.spec, { format: 'standalone' }).html, e.id);
    const broken = { ...e.spec, sources: undefined, steps: [...e.spec.steps.slice(0, 3), { title: 'x', peaks: ['?'] }] };
    assert.deepEqual(W.validate(broken), up.validate(broken), e.id);
  }
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, [join(ROOT, 'tools/nmr-walkthrough-sync.mjs'), '--src', SRC, '--check'], { stdio: 'pipe' });
});
