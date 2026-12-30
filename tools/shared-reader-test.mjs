// 章节阅读页共用的部分（public/shared-reader.js）：上下标的排法、阅读时间、手写的“接下来”和读法、每个阅读页都按同样的顺序载入它、
// 各栏目的阅读器都接上了它、两个新栏目的阅读器和光化学那一份一样、手指划过演示的图不会停住翻页。
//   node --test tools/shared-reader-test.mjs
// 页面上的行为（卡片、焦点、章末的题、恢复初始值、滚到跟前才算）在浏览器检查里。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const PUB = fileURLToPath(new URL('../public/', import.meta.url));
const read = (f) => readFileSync(PUB + f, 'utf8');
const R = createRequire(import.meta.url)('../public/shared-reader.js');
const HAN = /[一-鿿]/;
const load = (f) => { const w = {}; new Function('window', read(f))(w); return w; };

// 十八个分章的栏目：[目录, 文件名前缀, 数据挂在哪个名字下]
const BOOKS = [
  ['macro/', 'macro', 'MACRO'], ['optics/', 'optics', 'OPTICS'], ['quasiparticles/', 'quasi', 'QUASI'], ['quasiparticles/phonons/', 'phonon', 'PHONON'], ['group-theory/', 'gt', 'GROUP'], ['md/', 'md', 'MD'],
  ['catalysts/', 'cat', 'CAT'], ['dft/', 'dft', 'DFT'], ['reaction/', 'rx', 'RXN'], ['em/', 'em', 'EM'], ['tensor/', 'tn', 'TENSOR'], ['photochem/', 'pc', 'PHOTOCHEM'], ['nequip/', 'nequip', 'NEQUIP'],
  ['chem-ml/', 'cml', 'CHEMML'], ['world-models/', 'wm', 'WM'], ['protein-design/', 'pd', 'PD'], ['neural-wavefunctions/', 'nwf', 'NWF'], ['chirality/', 'chi', 'CHI'],
];
const book = ([dir, f, name], lang) => load(`${dir}${f}-${lang}.js`)[`MOLASTRIA_${name}`];
const HALLS = readdirSync(`${PUB}chemistry`, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(`${PUB}chemistry/${d.name}/data.js`)).map((d) => `chemistry/${d.name}/`);
const OTHERS = ['ai-math/', 'quantum/physics/', 'quantum/algorithms/', 'quantum/computing/', 'quantum/biology/', 'fundamental-science/', 'fundamental-science/math/', 'nmr/'];

const html = (segs) => segs.map(([t, tag]) => (tag ? `<${tag}>${html(t)}</${tag}>` : t)).join('');
const set = (s) => html(R.script(s));

test('formula code becomes subscripts and superscripts', () => {
  for (const [from, to] of [
    ['k_ISC', 'k<sub>ISC</sub>'], ['ε_HOMO', 'ε<sub>HOMO</sub>'], ['Z^{7/3}', 'Z<sup>7/3</sup>'], ['e^{−ΔE_ST/k_BT}', 'e<sup>−ΔE<sub>ST</sub>/k<sub>B</sub>T</sup>'], ['10^-3', '10<sup>-3</sup>'], ['10^130.1', '10<sup>130.1</sup>'],
    ['e^(−α(r₁ + r₂))', 'e<sup>−α(r₁ + r₂)</sup>'], ['(−1)^l', '(−1)<sup>l</sup>'], ['½Σq_iΦ_i', '½Σq<sub>i</sub>Φ<sub>i</sub>'], ['√(N_cN_v)', '√(N<sub>c</sub>N<sub>v</sub>)'], ['q_iq_j', 'q<sub>i</sub>q<sub>j</sub>'],
    ['gμ_BJB/(k_BT)', 'gμ<sub>B</sub>JB/(k<sub>B</sub>T)'], ['e_x^LDA(n)', 'e<sub>x</sub><sup>LDA</sup>(n)'], ['k_T,tot', 'k<sub>T,tot</sub>'], ['A_x,B_y', 'A<sub>x</sub>,B<sub>y</sub>'], ['V_i,j±1', 'V<sub>i,j±1</sub>'], ['s_y/x', 's<sub>y/x</sub>'],
    ['E_精确', 'E<sub>精确</sub>'], ['k_快/k_慢（对数刻度）', 'k<sub>快</sub>/k<sub>慢</sub>（对数刻度）'], ['pK_a', 'pK<sub>a</sub>'], ['H_2O 和 SiO_2', 'H<sub>2</sub>O 和 SiO<sub>2</sub>'], ['L\u0302_z', 'L\u0302<sub>z</sub>'], ['σ²_f', 'σ²<sub>f</sub>'], ['∂_zu', '∂<sub>z</sub>u'], ['k_BA', 'k<sub>BA</sub>'], ['ν\u0303_‡', 'ν\u0303<sub>‡</sub>'], ['ψ_1s', 'ψ<sub>1s</sub>'], ['h²/8m_eL²', 'h²/8m<sub>e</sub>L²'], ['m_ec²', 'm<sub>e</sub>c²'], ['2fk_d[I]', '2fk<sub>d</sub>[I]'],
  ]) assert.equal(set(from), to, from);
});

test('names of variables, files and packages are left alone', () => {
  for (const s of ['cutoff_radius', 'num_layers', 'scikit_learn', 'torch_geometric', '__init__', 'my_file.py', 'a ^ b', 'x _ y', '没有记号的一句话。', 'OPENAI_API_KEY', 'ZETA_2']) assert.equal(set(s), s, s);
});

test('options and figure descriptions, which cannot hold tags, get plain text', () => {
  assert.equal(R.plain('x_i^2'), 'xᵢ²');
  assert.equal(R.plain('Θ_D'), 'ΘD');
  assert.equal(R.plain('e^{−S}'), 'e^(−S)');
  assert.equal(R.plain('(−1)^l'), '(−1)ˡ');
});

test('reading time: characters, demos and a step of five minutes', () => {
  assert.equal(R.minutes('字'.repeat(2200)), 10);
  assert.equal(R.minutes('字'.repeat(2200), 2), 15);
  assert.equal(R.minutes(''), 5);
});

test('no chapter, in either language, shows raw formula code once it is on the page', () => {
  const strs = (v, out = []) => { if (typeof v === 'string') out.push(v); else if (Array.isArray(v)) v.forEach((x) => strs(x, out)); else if (v && typeof v === 'object') for (const k in v) if (!['demo', 'demos', 'kind', 'st', 'id', 'level', 'cites', 'refs'].includes(k)) strs(v[k], out); return out; };
  const left = [];
  for (const b of BOOKS) for (const lang of ['zh', 'en']) {
    const D = book(b, lang);
    for (const s of strs([D.index.chapters, D.chapters, D.index.quiz])) for (const t of s.replace(/<(math|code|pre)\b[\s\S]*?<\/\1>/g, ' ').replace(/<a [^>]*href="http[\s\S]*?<\/a>/g, ' ').replace(/<[^>]+>/g, '\u0000').split('\u0000')) {
      const done = R.plain(t);
      if (/\^\{|(?<![A-Za-z_])[A-Za-zα-ωΑ-Ω]_[A-Za-z0-9{]/.test(done)) left.push(`${b[0]} ${lang}: ${done.slice(0, 90)}`);
    }
  }
  assert.deepEqual(left.slice(0, 10), []);
});

test('every hand-picked address is on the site, and every label has both languages', () => {
  const D = load('search/site-index-zh.js').MOLASTRIA_SITE_INDEX, known = new Set();
  for (const [kind, sec, hash] of D.items) known.add(D.kinds[kind] === 'section' ? hash : D.sections[sec][1] + (hash ? `#${hash}` : ''));
  for (const [, page] of D.sections) known.add(page);
  const full = (at) => at.replace(/^([^#]+)/, '$1/index.html');
  for (const [key, [at, zh, en]] of Object.entries(R.GO)) {
    assert.ok(known.has(full(at)), `${key}: ${full(at)} is not in the site index`);
    assert.ok(existsSync(PUB + full(at).split('#')[0]), `${key}: no page ${full(at)}`);
    assert.ok(zh && en && !HAN.test(en), `${key}: ${zh} / ${en}`);
    assert.ok(zh.length <= 26 && en.length <= 62, `${key}: keep the label short`);
  }
  for (const [dir, keys] of Object.entries(R.AFTER)) for (const k of keys.split(' ')) { assert.ok(existsSync(`${PUB}${k}/index.html`), `${dir} → ${k}`); assert.notEqual(`${k}/`, dir); }
});

test('each chapter of the eighteen sections has one to three next steps, and the routes name real chapters', () => {
  for (const b of BOOKS) {
    const ids = book(b, 'zh').index.chapters.map((c) => c.id), next = R.NEXT[b[0]];
    assert.ok(next, b[0]);
    assert.deepEqual(ids.filter((id) => !next[id]), [], `${b[0]} chapters without a next step`);
    assert.deepEqual(Object.keys(next).filter((id) => !ids.includes(id)), [], `${b[0]} next steps for chapters that do not exist`);
    for (const [id, keys] of Object.entries(next)) {
      const list = keys.split(' ');
      assert.ok(list.length >= 1 && list.length <= 3 && new Set(list).size === list.length, `${b[0]}${id}`);
      for (const k of list) { assert.ok(R.GO[k], `${b[0]}${id}: unknown key ${k}`); assert.notEqual(`${R.GO[k][0].split('#')[0]}/`, b[0], `${b[0]}${id}: ${k} stays in the same section`); }
    }
    assert.ok(R.AFTER[b[0]], `${b[0]} has no next section`);
    for (const [zh, en, chain] of R.ROUTES[b[0]] || []) { assert.match(zh, HAN); assert.doesNotMatch(en, HAN); assert.deepEqual(chain.split(' ').filter((id) => !ids.includes(id)), [], `${b[0]} route ${en}`); }
  }
  const used = new Set(Object.values(R.NEXT).flatMap((c) => Object.values(c)).flatMap((s) => s.split(' ')));
  assert.deepEqual(Object.keys(R.GO).filter((k) => !used.has(k)), [], 'places nobody links to');
});

test('route link labels strip leading zeros so aria-label starts with the visible chapter number', () => {
  assert.deepEqual(R.routeLabel('01 · 为什么是密度'), { text: '1', label: '1 · 为什么是密度' });
  assert.deepEqual(R.routeLabel('01 · Why the density'), { text: '1', label: '1 · Why the density' });
  assert.deepEqual(R.routeLabel('09 · TDDFT'), { text: '9', label: '9 · TDDFT' });
  assert.deepEqual(R.routeLabel('10 · 把 DFT 算对'), { text: '10', label: '10 · 把 DFT 算对' });
  assert.deepEqual(R.routeLabel('12 · Beyond point groups'), { text: '12', label: '12 · Beyond point groups' });
  assert.deepEqual(R.routeLabel('Appendix · Overview'), { text: 'Appendix · Overview', label: 'Appendix · Overview' });
  assert.deepEqual(R.routeLabel(''), { text: '', label: '' });
  assert.deepEqual(R.routeLabel(null), { text: '', label: '' });

  let checked = 0;
  for (const b of BOOKS) {
    const routes = R.ROUTES[b[0]];
    if (!routes) continue;
    for (const lang of ['zh', 'en']) {
      const byId = new Map(book(b, lang).index.chapters.map((c) => [c.id, c]));
      for (const [, , chain] of routes) {
        for (const id of chain.split(' ')) {
          const c = byId.get(id), title = R.plain(c.title);
          const r = R.routeLabel(`${c.n} · ${title}`);
          assert.equal(r.text, String(Number(c.n)), `${b[0]} ${lang} ${id}: visible text`);
          assert.ok(r.label.startsWith(`${r.text} · `), `${b[0]} ${lang} ${id}: ${r.label}`);
          assert.equal(r.label, `${r.text} · ${title}`, `${b[0]} ${lang} ${id}: preserves full title`);
          checked++;
        }
      }
    }
  }
  assert.ok(checked >= 200, `checked ${checked} route labels across 12 sections`);
});

test('every reading page loads the shared parts in the right order', () => {
  const script = (up, f) => `<script src="${up}${f}" defer></script>`;
  for (const dir of [...BOOKS.map((b) => b[0]), ...HALLS, ...OTHERS]) {
    const s = read(`${dir}index.html`), up = '../'.repeat(dir.split('/').length - 1), at = (x) => { assert.equal(s.split(x).length, 2, `${dir}: ${x}`); return s.indexOf(x); };
    const kit = at(script(up, 'shared-reader.js')), css = at(`<link rel="stylesheet" href="${up}shared-reader.css">`), own = [...s.matchAll(/<script src="([^"]+)" defer>/g)].map((m) => m.index).at(-2);
    assert.ok(at(script(up, 'shared-nav.js')) < kit && at(script(up, 'shared-canvas-theme.js')) < kit && kit < own, `${dir}: order`);
    assert.ok(at(script(up, 'glossary/gloss.js')) > own, `${dir}: the glossary comes last`);
    assert.ok(css > s.lastIndexOf('fundamental.css"', css), `${dir}: styles`);
    // 有“读过的章”的页面：合并记录要排在前面载入，别的设备读过的章才来得及拆回去；其余几页没有这种存档，不载入
    const record = script(up, 'start/start-core.js');
    if (OTHERS.includes(dir) && dir !== 'ai-math/') assert.ok(!s.includes(record), `${dir}: nothing to record`); else assert.ok(at(record) < kit, `${dir}: the reading record comes first`);
  }
  // 内容按语言各有一份的栏目：头部先预取对的那一份，不用等阅读器跑起来再去要；优先级低，不和样式抢，慢网络上第一屏才不会晚
  for (const [dir, f] of BOOKS) assert.ok(read(`${dir}index.html`).includes(`l.fetchPriority="low";l.href="${f}-"+(d.documentElement.lang==="en"?"en":"zh")+".js"`), `${dir}: preload`);
});

test('every reader hands its demos and questions over, and works without the shared file', () => {
  for (const [f, el] of [...BOOKS.map(([dir, p]) => [`${dir}${p}.js`, '.chm-demo']), ['chemistry/chem.js', '.chm-demo'], ['ai-math/aim.js', '.aim-demo']]) {
    const s = read(f), one = (x) => assert.equal(s.split(x).length, 2, `${f}: ${x}`);
    one("window.MOLASTRIA_READER?.demos || ((list, mount) => list.map(mount))");
    one(`querySelectorAll('${el}')], mountDemo);`);
    one('window.MOLASTRIA_READER?.book(');
    one("history[scroll ? 'pushState' : 'replaceState']");
    one('order.length - 1) { markSeen(current); open(order[i + 1], { scroll: true }); }');
    one('m.at = Date.now(); }); if (seen.includes(id)) progress(); else markSeen(id);'); // 先记下停在哪，“接着读”才指对
  }
});

test('the combined reading record: taken apart before a reader looks at its own store, collected after a chapter is opened or finished', () => {
  const s = read('shared-reader.js'), at = (x) => { assert.equal(s.split(x).length, 2, x); return s.indexOf(x); };
  assert.ok(at('record?.loadRead();') < at('window.MOLASTRIA_READER = {'));
  assert.match(s, /addEventListener\('molastria:activity', \(e\) => \{ if \(e\.detail\?\.kind === 'read'\) record\?\.saveRead\(\); \}\)/);
  assert.match(s.slice(at('function chapter(topic) {'), at('// 量子物理、量子算法、数学')), /record\?\.saveRead\(\)/);
  // 阅读器先记下读过的章，再报一声（saveRead 听到的时候存档已经是新的）；每个栏目用的键都在合并记录里
  const { SEEN } = createRequire(import.meta.url)('../public/start/start-core.js');
  for (const [f, key] of [...BOOKS.map(([dir, p]) => [`${dir}${p}.js`, SEEN[dir]]), ['ai-math/aim.js', SEEN['ai-math/']], ['chemistry/chem.js', 'molastria-chem']]) {
    const r = read(f), mark = r.slice(r.indexOf('const markSeen'), r.indexOf('const markSeen') + 420);
    assert.ok(key && r.includes(`'${key}'`), `${f}: ${key}`);
    assert.ok(/m\.seen = seen\.slice\(\)/.test(mark) && mark.indexOf('m.seen =') < mark.indexOf("MolAstriaActivity?.('read')"), `${f}: stores first, then says so`);
  }
});

test('the two newest readers are the same reader as photochemistry', () => {
  const norm = (dir, p, name, root, key, tag) => read(`${dir}${p}.js`).split('\n').filter((l) => !l.startsWith('//')).join('\n')
    .replaceAll(`MOLASTRIA_${name}`, 'MOLASTRIA_X').replaceAll(`'#${root}'`, "'#X'").replaceAll(`'${key}'`, "'X'").replaceAll(`[${tag}]`, '[X]').replaceAll(`\`${p}-\${`, '`X-${');
  const pc = norm('photochem/', 'pc', 'PHOTOCHEM', 'photochem', 'molastria-photochem', 'photochem');
  assert.equal(norm('neural-wavefunctions/', 'nwf', 'NWF', 'nwf', 'molastria-nwf', 'nwf'), pc);
  assert.equal(norm('chirality/', 'chi', 'CHI', 'chirality', 'molastria-chiral', 'chirality'), pc);
});

test('a finger that starts on a demo figure can still scroll the page', () => {
  for (const [dir, f] of BOOKS) assert.doesNotMatch(read(`${dir}${f}.css`), /touch-action:\s*none/, `${dir}${f}.css`);
  for (const f of ['md/md-deepmd.css', 'fundamental-science/fundamental.css', 'chemistry/chem.css', 'ai-math/aim.css']) assert.doesNotMatch(read(f), /touch-action:\s*none/, f);
});

test('the shared styles use the site’s colour variables only', () => {
  const css = read('shared-reader.css').replace(/url\("[^"]*"\)/g, '');
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b(?![^{]*\{)/i);
  assert.doesNotMatch(css, /rgb\((?!0 0 0)/);
});

test('shared table helper emits scope="col", scope="row", and .sr-only fallback for empty headers', () => {
  assert.equal(typeof R.table, 'function');
  const htmlZh = R.table({
    head: ['', '结构预测', '设计'],
    rows: [['给什么', '一条序列', '一个结构']],
    cap: '对照表',
  }, 'mdf-table', { en: false });
  assert.match(htmlZh, /^<figure class="mdf-table">/);
  assert.match(htmlZh, /<thead><tr><th scope="col"><span class="sr-only">项目<\/span><\/th><th scope="col">结构预测<\/th><th scope="col">设计<\/th><\/tr><\/thead>/);
  assert.match(htmlZh, /<tbody><tr><th scope="row">给什么<\/th><td>一条序列<\/td><td>一个结构<\/td><\/tr><\/tbody>/);
  assert.match(htmlZh, /<figcaption>对照表<\/figcaption><\/figure>$/);

  const htmlEn = R.table({
    head: ['', 'Rosetta', 'ProteinMPNN'],
    rows: [['Recovery', '32.9 %', '52.4 %']],
    rowHeaderLabel: 'Metric & <unit>',
  }, 'qs-table', { en: true });
  assert.match(htmlEn, /<th scope="col"><span class="sr-only">Metric &amp; &lt;unit&gt;<\/span><\/th>/);
  assert.match(htmlEn, /<th scope="row">Recovery<\/th>/);
  assert.doesNotMatch(htmlEn, /<figcaption>/);

  const noRowHeader = R.table({
    head: ['A', 'B'],
    rows: [['1', '2']],
    rowHeader: false,
  });
  assert.match(noRowHeader, /<tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody>/);

  const edgeHeaders = R.table({
    head: ['<span>  </span>', '< 5 eV', '<b>Method</b>'],
    rows: [['Row', '1', '2']],
  }, 'qs-table', { en: true });
  assert.match(edgeHeaders, /<th scope="col"><span class="sr-only">Item<\/span><\/th><th scope="col">< 5 eV<\/th><th scope="col"><b>Method<\/b><\/th>/);
});

test('every chapter reader delegates b.table to MOLASTRIA_READER.table with an accessible fallback', () => {
  for (const [dir, p] of BOOKS) {
    const f = `${dir}${p}.js`;
    const s = read(f);
    assert.ok(s.includes('window.MOLASTRIA_READER?.table ? window.MOLASTRIA_READER.table(b.table,'), `${f}: delegates b.table to shared helper`);
    assert.ok(s.includes('<th scope="col">') && s.includes('<th scope="row">') && s.includes('<span class="sr-only">'), `${f}: inline fallback emits accessible headers`);
  }
});

const hasVisibleText = (s) => {
  const str = String(s ?? '');
  for (let i = 0; i < str.length;) {
    const lt = str.indexOf('<', i);
    if (lt === -1) return /\S/.test(str.slice(i));
    if (/\S/.test(str.slice(i, lt))) return true;
    const gt = str.indexOf('>', lt + 1);
    if (gt === -1) return true;
    i = gt + 1;
  }
  return false;
};

test('no chapter table in any of the 18 bilingual bundles has an empty header string', () => {
  const empty = [];
  for (const b of BOOKS) for (const lang of ['zh', 'en']) {
    const D = book(b, lang);
    for (const [cid, ch] of Object.entries(D.chapters || {})) {
      for (const blk of ch.body || []) {
        if (!blk || !blk.table || !Array.isArray(blk.table.head)) continue;
        blk.table.head.forEach((cell, i) => {
          if (!hasVisibleText(cell)) empty.push(`${b[0]}${b[1]}-${lang}.js#${cid} head[${i}]`);
        });
      }
    }
  }
  assert.deepEqual(empty, [], `empty b.table.head entries: ${empty.join(', ')}`);
});

