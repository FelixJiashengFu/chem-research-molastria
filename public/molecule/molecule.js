/* “从一个分子开始”（/molecule/）：一个框收名字、SMILES、InChI、CAS 号、分子式、结构文件或画出来的结构，认出它是什么，
   再一张一张填上：身份、三维结构和点群、快速性质、谱图该是什么样、接下来能做什么。每张卡自己能用，载不动的库只让它那一张卡退场。
   逻辑在 molecule-core.js，常见分子在 common-names.js。二维结构和描述符用 RDKit（../lab/chem.js），三维用 ../viewer/smiles3d.js
   和 ../viewer/mol3d.js，点群用 ../group-theory/gt-models.js（按需载入），红外谱带取自 ../spectra/sp-atlas.js（按需载入），
   同位素峰用 ../spectra/sp-models.js（按需载入）。
   地址 ?q=阿司匹林 或 ?smiles=…，可以分享和刷新；最近看过的几个存 molastria-molecule。
   文字自带中英两版，整块标 translate="no"。 */
(() => {
  'use strict';
  const C = window.MolAstriaMolecule, L0 = window.ChemLab, root = document.getElementById('molecule');
  if (!C || !root) return;
  const en = document.documentElement.lang === 'en', k = en ? 1 : 0;
  if (en) document.title = 'Start with a molecule · What it is and what you can do with it · MolAstria';
  const L = (zh, e) => (en ? e : zh);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (s, el = root) => el.querySelector(s);
  const $$ = (s, el = root) => [...el.querySelectorAll(s)];
  const up = (href) => `../${href}`;
  const W = () => window.MolAstriaWidgets;
  const arrow = '<i class="ico-ext ico-right" aria-hidden="true"></i>', out = '<i class="ico-ext" aria-hidden="true"></i>';
  const SRC = (document.currentScript && document.currentScript.src) || location.href;
  const num = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '—');
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const list = (items) => (en ? items.join(', ') : items.join('、'));

  // ── 存档 ──────────────────────────────────────────────────────────────
  const stored = () => { try { return localStorage.getItem(C.KEY); } catch { return null; } };
  let saved = C.migrate(stored());
  const save = () => { try { localStorage.setItem(C.KEY, JSON.stringify(saved)); } catch { /* 存不了也能用 */ } };
  /** 记下看过的一个分子。先重新读存档：另一个标签页看过的不能被这一页打开时的那份盖掉。 */
  const keep = (m) => { const now = stored(); saved = C.remember(now ? C.migrate(now) : saved, m); save(); paintRecent(); };

  // ── 按需载入别的模块 ──────────────────────────────────────────────────
  const loaded = new Map();
  function need(file, global) {
    if (window[global]) return Promise.resolve(window[global]);
    if (!loaded.has(file)) {
      loaded.set(file, new Promise((res, rej) => {
        const s = Object.assign(document.createElement('script'), { src: new URL(file, SRC).href, async: true });
        s.onload = () => (window[global] ? res(window[global]) : rej(new Error(file)));
        s.onerror = () => { loaded.delete(file); rej(new Error(file)); };
        document.head.append(s);
      }));
    }
    return loaded.get(file);
  }
  const needStyle = (file) => { const href = new URL(file, SRC).href; if (!document.querySelector(`link[href="${href}"]`)) document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href })); };
  let rdkit = null;
  const loadRDKit = () => (L0?.loadRDKit ? L0.loadRDKit().then((R) => (rdkit = R)) : Promise.reject(new Error('rdkit')));

  // ── 骨架 ──────────────────────────────────────────────────────────────
  const EXAMPLES = [
    ['aspirin', '阿司匹林', 'Aspirin'], ['caffeine', '咖啡因', 'Caffeine'], ['ethanol', '乙醇', 'Ethanol'], ['ibuprofen', '布洛芬', 'Ibuprofen'],
    ['benzoic acid', '苯甲酸', 'Benzoic acid'], ['penicillin G', '青霉素 G', 'Penicillin G'], ['glycine', '甘氨酸', 'Glycine'],
    ['acetate', '乙酸根（带电荷）', 'Acetate (charged)'], ['TEMPO', 'TEMPO（自由基）', 'TEMPO (a radical)'], ['ferrocene', '二茂铁（金属）', 'Ferrocene (a metal)'],
  ];
  root.lang = en ? 'en' : 'zh-CN';
  root.innerHTML = `
    <header class="mo-mast">
      <p class="mo-eyebrow">MOLASTRIA · START WITH A MOLECULE</p>
      <h1>${L('我手上有一个分子，在这儿能做什么？', 'I have a molecule. What can I do with it here?')}</h1>
      <p class="mo-lead">${L('写它的名字就行，中英文都认；SMILES、CAS 号、InChI、分子式也认，还可以把结构文件拖进来，或者自己画一个。认出来以后，这一页告诉你它是什么样子、该有什么谱、接下来能拿它做什么。',
    'Type its name, in English or Chinese. A SMILES, CAS number, InChI or formula works too, and you can drop in a structure file or draw one. Once it is recognised, this page shows what it looks like, what its spectra should show, and what you can do with it next.')}</p>
      <form class="mo-ask" id="mo-form" novalidate>
        <label class="sr-only" for="mo-q">${L('分子的名字、SMILES、CAS 号或分子式', 'Name, SMILES, CAS number or formula of the molecule')}</label>
        <div class="mo-field">
          <input type="text" id="mo-q" name="q" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="search"
            placeholder="${L('阿司匹林、aspirin、CC(=O)Oc1ccccc1C(=O)O、50-78-2…', 'aspirin, caffeine, CC(=O)Oc1ccccc1C(=O)O, 50-78-2…')}" aria-describedby="mo-read">
          <button type="submit" class="mo-go" id="mo-go">${L('看看它', 'Look it up')}${arrow}</button>
        </div>
        <div class="mo-ways">
          <button type="button" class="mo-way" id="mo-draw" aria-haspopup="dialog">${L('画一个', 'Draw one')}</button>
          <span class="mo-way-file" id="mo-filebox"></span>
          <button type="button" class="mo-way" id="mo-lucky">${L('随便看一个', 'Surprise me')}</button>
        </div>
        <p class="mo-read" id="mo-read" role="status" aria-live="polite"></p>
      </form>
      <div class="mo-chips" id="mo-chips"></div>
      <div class="mo-recent" id="mo-recent" hidden></div>
    </header>
    <div class="mo-drop" id="mo-drop" hidden><p>${L('松手就读这个结构文件', 'Drop the structure file to read it')}</p></div>
    <section class="mo-empty" id="mo-empty" aria-labelledby="mo-empty-h">
      <h2 id="mo-empty-h">${L('这一页会告诉你什么', 'What this page will tell you')}</h2>
      <ol class="mo-steps">
        <li><b>${L('它是什么', 'What it is')}</b><span>${L('结构图、中英文名字、分子式、两种分子量、电荷、InChIKey 和能复制的 SMILES。', 'A structure drawing, names in both languages, the formula, both molecular masses, charge, InChIKey and a SMILES you can copy.')}</span></li>
        <li><b>${L('它长什么样', 'What it looks like')}</b><span>${L('能转的三维结构、构象数、点群，还能下载坐标。', 'A 3D structure you can turn, how many conformers were found, the point group, and coordinates to download.')}</span></li>
        <li><b>${L('它的谱该是什么样', 'What its spectra should show')}</b><span>${L('按官能团该出现的红外谱带、分子离子的同位素峰、核磁有几种环境。', 'The infrared bands its groups should give, the isotope pattern of the molecular ion, and how many NMR environments to expect.')}</span></li>
        <li><b>${L('接下来能做什么', 'What to do next')}</b><span>${L('在线优化、算频率、搜构象，写 ORCA 和 Gaussian 的输入，或者去 PubChem、ChEMBL、NIST 查。', 'Optimise it online, compute frequencies, search conformers, write an ORCA or Gaussian input, or look it up in PubChem, ChEMBL and NIST.')}</span></li>
      </ol>
    </section>
    <section class="mo-state" id="mo-state" hidden aria-live="polite"></section>
    <div class="mo-cards" id="mo-cards" hidden></div>
    <section class="mo-about" id="mo-about">
      <h2>${L('这一页的数字从哪儿来', 'Where the numbers on this page come from')}</h2>
      <ul>
        <li>${L('名字先在站内三百多个常见分子的名单里找（名单的分子式和 CAS 号都用 OpenChemLib 和 PubChem 核对过），找不到才由你的浏览器直接问 PubChem；中文名问 Wikidata。不经过 MolAstria 的服务器。',
    'Names are first looked up in a built-in list of more than three hundred common molecules (its formulas and CAS numbers are checked against OpenChemLib and PubChem); only if that misses does your browser ask PubChem directly. Chinese names go to Wikidata. Nothing passes through a MolAstria server.')}</li>
        <li>${L('你贴的、画的或读进来的结构不会发出去。名单里没有它、又要认名字时，发出去的是 InChIKey——结构算出来的一串散列值；只有本来就公开收录的分子才对得上。除此以外，联网只是从 jsDelivr 取程序库。',
    'A structure you paste, draw or open is never sent anywhere. When it is not in the built-in list and a name is wanted, what goes out is its InChIKey, a hash computed from the structure, which only matches compounds that are already public. Apart from that, the page goes online only to fetch its software libraries from jsDelivr.')}</li>
        <li>${L('结构式、分子量和快速性质由 RDKit 在你的浏览器里算；三维坐标是 MMFF94s+ 力场的结果，不是量子化学优化过的结构。',
    'The drawing, masses and quick properties are computed by RDKit in your browser; the 3D coordinates come from the MMFF94s+ force field, not from a quantum chemistry optimisation.')}</li>
        <li>${L('红外谱带是本站谱图馆那张“红外特征频率”表里的范围，按找到的官能团挑出来的，是该往哪儿看的区间，不是算出来的峰位。',
    'The infrared bands are ranges from the Spectra Hall table of characteristic frequencies, selected by the groups found. They tell you where to look; they are not computed peak positions.')}</li>
      </ul>
      <p class="mo-about-more">${L('想要这个分子自己的、算出来的谱，用“接下来能做什么”里的“算红外和拉曼光谱”。', 'For a computed spectrum of the molecule itself, use “Compute IR and Raman spectra” under “What to do next”.')}</p>
    </section>`;

  const box = $('#mo-q'), form = $('#mo-form'), readOut = $('#mo-read'), cards = $('#mo-cards'), stateBox = $('#mo-state');
  $('#mo-chips').innerHTML = `<span class="mo-chips-h">${L('先试一个：', 'Try one:')}</span>` + EXAMPLES.map(([q, zh, e]) => `<button type="button" class="mo-chip" data-q="${esc(q)}">${esc(L(zh, e))}</button>`).join('');

  // ── 认输入：说明按哪一种读的，给一个改过来的按钮 ────────────────────────
  const KIND = {
    name: ['名字', 'a name'], smiles: ['SMILES', 'a SMILES'], inchi: ['InChI', 'an InChI'], inchikey: ['InChIKey', 'an InChIKey'], cas: ['CAS 号', 'a CAS number'],
    formula: ['分子式', 'a formula'], element: ['元素符号', 'an element symbol'], cid: ['PubChem CID', 'a PubChem CID'], file: ['结构文件', 'a structure file'], reaction: ['反应式', 'a reaction'], empty: ['', ''],
  };
  function showRead(read, busy) {
    if (!read || read.kind === 'empty') { readOut.innerHTML = ''; return; }
    const kind = KIND[read.kind] || KIND.name;
    const zh = (t) => t.replace(/^[A-Z]/i, ' $&').replace(/[A-Z]$/i, '$& '); // 汉字和字母之间空一格：按 SMILES 读的
    const head = busy ? L(`按${zh(kind[0])}查：`, `Reading it as ${kind[1]}:`) : L(`按${zh(kind[0])}读的。`, `Read as ${kind[1]}.`);
    const alt = (read.others || []).filter((o) => KIND[o.kind]).map((o) => `<button type="button" class="mo-swap" data-as="${o.kind}">${esc(L(`按${zh(KIND[o.kind][0])}再查一次`, `Read it as ${KIND[o.kind][1]} instead`))}</button>`).join('');
    readOut.innerHTML = `<span>${esc(head)}</span>${alt}`;
  }

  // ── 分子的状态 ────────────────────────────────────────────────────────
  // M：这一次查到的分子。seq 是第几次查（旧的异步结果回来时直接丢掉）。
  let M = null, seq = 0, busy = false;
  const stop = { geo: null };

  function say(html, kind = '') {
    stateBox.hidden = false;
    stateBox.dataset.kind = kind;
    stateBox.innerHTML = html;
  }
  const hideState = () => { stateBox.hidden = true; stateBox.innerHTML = ''; W()?.clearFieldErrors?.(form); };
  const bindErr = () => W()?.bindFieldError?.(box, stateBox, null, { announce: false });

  // 报错和它的下一步
  const WHY = {
    paren: ['括号没有配对。', 'The brackets do not match.'], ring: ['环的编号没有成对出现。', 'A ring-closure number has no partner.'],
    bracket: ['方括号里的原子写得不对。', 'An atom in square brackets is not written correctly.'], bond: ['键的符号放错了位置。', 'A bond symbol is in the wrong place.'],
    char: ['有不认识的字符。', 'There is a character that does not belong.'], aromatic: ['小写字母是芳香原子，要写在环里。', 'Lower-case letters mean aromatic atoms, which have to be in a ring.'],
  };
  function problem(r) {
    const q = box.value.trim(), e = r.error;
    const near = (r.near || []).slice(0, 4).map((x) => `<button type="button" class="mo-chip" data-q="${esc(en ? x.name : x.zh || x.name)}">${esc(en ? x.name : x.zh || x.name)}</button>`).join('');
    const tryThese = near ? `<div class="mo-chips mo-inline"><span class="mo-chips-h">${L('是不是想找：', 'Did you mean:')}</span>${near}</div>` : '';
    const pub = `<a href="https://pubchem.ncbi.nlm.nih.gov/#query=${encodeURIComponent(q)}" target="_blank" rel="noopener noreferrer">${L('到 PubChem 网站上搜这个词', 'Search PubChem for it')} ${out}</a>`;
    const fail = (html) => { say(html, 'bad'); bindErr(); };
    if (e === 'smiles') {
      const why = WHY[r.read?.kind === 'smiles' ? r.why : ''] || WHY.char;
      return fail(`<h2>${L('这个 SMILES 读不通', 'This SMILES does not parse')}</h2><p>${esc(L(...why))}${L('它可能本来是一个名字或缩写，点上面“按名字再查一次”也行。', 'It may have been meant as a name or an abbreviation; “Read it as a name instead” above will try that.')}</p>
        <p class="mo-mono">${esc(q.slice(0, Math.max(0, r.at ?? 0)))}<mark>${esc(q.slice(Math.max(0, r.at ?? 0), Math.max(0, r.at ?? 0) + 1) || ' ')}</mark>${esc(q.slice(Math.max(0, r.at ?? 0) + 1))}</p>
        <p>${L('也可以点“画一个”，画出来的结构会自动变成 SMILES。', 'You can also use “Draw one”: what you draw becomes a SMILES by itself.')}</p>`);
    }
    if (e === 'cas-digit') return fail(`<h2>${L('这个 CAS 号的校验位不对', 'This CAS number fails its check digit')}</h2><p>${L(`CAS 号最后一位是校验位，按前面的数字算出来应该是 ${r.digit}。请核对一下，或者直接用名字查。`, `The last digit of a CAS number is a check digit; from the digits before it, it should be ${r.digit}. Please check it, or search by name instead.`)}</p>`);
    if (e === 'reaction') return fail(`<h2>${L('这是一个反应，不是一个分子', 'That is a reaction, not a molecule')}</h2><p>${L('这一页一次看一个分子。把反应物或产物单独贴进来；要算整条反应的能量，用模型接口的“反应能”。', 'This page looks at one molecule at a time. Paste a reactant or a product on its own; to compute the energy of the whole reaction, use “Reaction energy” in the Model API.')}</p>
      <p><a class="mo-link" href="${up('models/index.html?job=rxn#charged')}">${L('去算反应能', 'Go to reaction energies')}${arrow}</a></p>`);
    if (e === 'no-structure') return fail(`<h2>${L('查到了这个名字，但没有单一的结构', 'Found the name, but not a single structure')}</h2><p>${L('它可能是蛋白质、高分子、混合物或者一类物质，没有一个确定的分子式。蛋白质请用模型接口的蛋白质分子动力学（按 PDB 编号）。', 'It may be a protein, a polymer, a mixture or a class of substances, with no one definite structure. For proteins, use the protein molecular dynamics in the Model API, which takes a PDB ID.')}</p>${tryThese}
      <p><a class="mo-link" href="${up('models/index.html#protein')}">${L('蛋白质分子动力学', 'Protein molecular dynamics')}${arrow}</a> <a class="mo-link" href="${esc(`https://pubchem.ncbi.nlm.nih.gov/#query=${encodeURIComponent(q)}`)}" target="_blank" rel="noopener noreferrer">${L('在 PubChem 里看', 'Look at it in PubChem')} ${out}</a></p>`);
    if (e === 'not-found') return fail(`<h2>${L('没有找到这个分子', 'No molecule found')}</h2><p>${r.why === 'formula' ? L('这个分子式查不到收录的化合物。', 'No recorded compound has this formula.') : L('站内的名单和 PubChem 里都没有这个名字。可以换一种写法（中文名、英文名、CAS 号），或者直接贴 SMILES。', 'Neither the built-in list nor PubChem has this name. Try another spelling, a Chinese or English name, a CAS number, or paste a SMILES.')}</p>${tryThese}<p>${pub}</p>`);
    if (['offline', 'timeout', 'busy', 'server'].includes(e)) {
      const who = esc(r.where || 'PubChem');
      const t = { offline: [`连不上 ${who}（网络不通，或者被拦住了）。`, `Could not reach ${who} (no connection, or something blocked it).`], timeout: [`${who} 一直没有回应。`, `${who} did not answer in time.`], busy: [`${who} 现在太忙，限了流。过一会儿再试。`, `${who} is rate-limiting right now. Try again in a moment.`], server: [`${who} 回了一个读不懂的答复。`, `${who} sent back something unexpected.`] }[e];
      return fail(`<h2>${L('暂时查不了名字', 'Cannot look up names right now')}</h2><p>${esc(L(...t))}${L('站内名单里的三百多个常见分子照样查得到，直接贴 SMILES 也行，两样都不用问外面的数据库。', 'The three hundred-odd common molecules in the built-in list still work, and so does pasting a SMILES: neither asks an outside database.')}</p>${tryThese}
        <p><button type="button" class="mo-link" id="mo-retry">${L('再试一次', 'Try again')}</button></p>`);
    }
    if (e === 'file') return fail(`<h2>${L('这看起来是一个结构文件', 'That looks like a structure file')}</h2><p>${L('把它拖到这一页上，或者用上面的“读一个结构文件”。', 'Drop it onto this page, or use “Open a structure file” above.')}</p>`);
    return fail(`<h2>${L('没看懂', 'Not understood')}</h2><p>${L('写一个名字、SMILES、CAS 号或分子式。', 'Type a name, a SMILES, a CAS number or a formula.')}</p>`);
  }
  /** 一个名字对上好几个分子：列出来让人挑。 */
  function several(r) {
    W()?.clearFieldErrors?.(form);
    const why = r.why === 'formula' ? L('这个分子式有好几种化合物', 'Several compounds share this formula') : L('这个名字指好几种分子', 'This name covers several molecules');
    const items = r.choices.map((c, i) => `<button type="button" class="mo-pick" data-pick="${i}"><b>${esc(en ? c.name : c.zh || c.name)}</b>${c.zh && en ? '' : `<small>${esc(en ? '' : c.name)}</small>`}<code>${esc(c.smiles.length > 44 ? `${c.smiles.slice(0, 44)}…` : c.smiles)}</code>${c.formula ? `<span class="mo-pick-f">${formula(c.formula)}</span>` : ''}</button>`).join('');
    say(`<h2>${esc(why)}</h2><p>${L('选一个：', 'Pick one:')}${r.partial ? L('（现在连不上 PubChem，这里只有站内名单里的。）', ' (PubChem is unreachable right now, so only the built-in list is shown.)') : ''}</p><div class="mo-picks">${items}</div>`);
    $$('.mo-pick').forEach((b) => b.addEventListener('click', () => { const c = r.choices[Number(b.dataset.pick)]; show({ ...c, read: r.read }, box.value.trim()); }));
  }

  // 分子式和离子的写法：C9H8O4 的数字写成下标
  const formula = (f) => esc(String(f || '')).replace(/(\d+)/g, '<sub>$1</sub>');
  const chargeText = (q) => (q > 0 ? `${q > 1 ? q : ''}+` : q < 0 ? `${q < -1 ? -q : ''}−` : '');

  // ── 查一个分子 ────────────────────────────────────────────────────────
  async function look(text, opts = {}) {
    W()?.clearFieldErrors?.(form);
    const q = String(text ?? '').trim();
    if (box.value !== q) box.value = q;
    const mine = ++seq;
    const read0 = C.looksLike(q);
    if (read0.kind === 'empty') { hideState(); cards.hidden = true; $('#mo-empty').hidden = false; return; }
    busy = true; $('#mo-go').disabled = true;
    showRead(opts.as ? { ...read0, kind: opts.as, others: [] } : read0, true);
    $('#mo-empty').hidden = true;
    cards.hidden = true;
    const needsNet = !['smiles', 'element', 'file'].includes(opts.as || read0.kind) && !(C.find(read0.value)?.smiles);
    say(`<p class="mo-loading">${L('正在查…', 'Looking it up…')}</p>`);
    const askedBox = () => { if (seq === mine) say(`<p class="mo-loading">${L('正在问 PubChem…', 'Asking PubChem…')}</p>`); };
    const r = await C.resolve(q, { ...opts, onAsk: (who) => { if (seq === mine && needsNet) say(`<p class="mo-loading">${esc(L(`正在问 ${who}…`, `Asking ${who}…`))}</p>`); } });
    if (seq !== mine) return;
    busy = false; $('#mo-go').disabled = false;
    showRead(r.read, false);
    if (r.error === 'several') { several(r); return; }
    if (r.error) { problem(r); return; }
    show(opts.from ? { ...r, source: opts.from } : r, q);
  }

  /** 查到了：记进地址和存档，画出卡片，再一张一张把慢的东西填上。 */
  function show(r, q) {
    W()?.clearFieldErrors?.(form);
    hideState();
    M = { ...r, q, id: ++seq };
    const asName = r.source === 'list' || r.source === 'wikidata' || (r.source === 'pubchem' && r.read?.kind === 'name');
    try { history.replaceState(null, '', C.address(asName && q ? { q } : { smiles: r.smiles }, location.search) || location.pathname); } catch { /* file:// */ }
    cards.hidden = false;
    const found = en ? M.name || M.zh : M.zh || M.name;
    readOut.insertAdjacentHTML('beforeend', `<span class="sr-only">${esc(found ? L(`结果在下面：${found}`, `The result is below: ${found}`) : L('结果在下面。', 'The result is below.'))}</span>`);
    paintCards();
    fill(M);
    cards.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
  }

  // ── 卡片的骨架（先画出来，内容陆续填）────────────────────────────────
  const CARDS = [
    ['id', '它是什么', 'What it is'],
    ['geo', '它长什么样（三维）', 'What it looks like (3D)'],
    ['props', '一眼看出的性质', 'Quick properties'],
    ['spec', '它的谱该是什么样', 'What its spectra should show'],
    ['next', '接下来能做什么', 'What to do next'],
    ['learn', '想弄懂背后的道理', 'The chemistry behind it'],
  ];
  function paintCards() {
    cards.innerHTML = CARDS.map(([id, zh, e]) => `<section class="mo-card" id="c-${id}" aria-labelledby="h-${id}" data-state="wait">
      <h2 id="h-${id}">${esc(L(zh, e))}</h2><div class="mo-body" id="b-${id}"><p class="mo-loading">${L('正在算…', 'Working…')}</p></div></section>`).join('');
  }
  const body = (id) => $(`#b-${id}`);
  const done = (id, html) => { body(id).innerHTML = html; $(`#c-${id}`).dataset.state = 'ok'; };
  const gone = (id, zh, e) => { body(id).innerHTML = `<p class="mo-note">${esc(L(zh, e))}</p>`; $(`#c-${id}`).dataset.state = 'off'; };

  /** 一张卡做不出来时只说这一张的原因，别的照常。 */
  const guard = (id, fn, zh, e) => { try { const v = fn(); if (v && typeof v.catch === 'function') v.catch(() => gone(id, zh, e)); } catch (err) { console.error('[molecule]', err); gone(id, zh, e); } };

  async function fill(m) {
    const mine = m.id;
    const alive = () => M && M.id === mine;
    // RDKit 是身份、性质、谱图三张卡的前提
    let R = rdkit;
    if (!R) {
      try { R = await loadRDKit(); } catch {
        if (!alive()) return;
        for (const id of ['id', 'props', 'spec']) gone(id, 'RDKit 没有载入（第一次用要从本站下载约 2 MB），算不了结构和性质。请检查网络后再查一次。下面的“接下来能做什么”照常能用。', 'RDKit did not load (first use downloads about 2 MB from this site), so the structure and properties cannot be computed. Check your connection and look it up again. The steps below still work.');
        geoCard(m, null);
        nextCard(m, null);
        learnCard(m, null);
        return;
      }
    }
    if (!alive()) return;
    const info = L0.describe(R, m.smiles);
    if (!info) {
      for (const id of ['id', 'props', 'spec']) gone(id, 'RDKit 读不出这个结构。', 'RDKit cannot read this structure.');
      geoCard(m, null); nextCard(m, null); learnCard(m, null);
      return;
    }
    m.info = info;
    m.d = JSON.parse(withMol(R, m.smiles, (x) => x.get_descriptors()) || 'null') || {};
    m.spin = C.spin({ canonical: info.canonical, counts: info.counts, charge: info.charge, radicals: info.radicals });
    m.inchikey = m.inchikey || info.inchikey;
    if (!m.name && !m.zh) nameIt(m, R);
    keep({ smiles: m.smiles, name: m.name, zh: m.zh, q: m.q });
    guard('id', () => idCard(m, R), '这个分子的身份信息算不出来。', 'The identity of this molecule could not be worked out.');
    guard('props', () => propsCard(m, R), '性质算不出来。', 'The properties could not be computed.');
    guard('spec', () => specCard(m, R), '谱图那一节算不出来。', 'The spectra section could not be worked out.');
    geoCard(m, R);
    nextCard(m, R);
    learnCard(m, R);
  }

  /** 只给了结构、没有名字时认一下：先在站内名单里按 InChIKey 对（同分子式的才比，很快），再问 PubChem。 */
  function nameIt(m, R) {
    const key = m.inchikey;
    if (!key) return;
    for (const e of C.names().entries) {
      if (!e.smiles || e.extra || e.formula !== m.info.formula) continue;
      const k = withMol(R, e.smiles, (x) => { try { return R.get_inchikey_for_inchi(x.get_inchi()); } catch { return ''; } });
      if (k === key) { m.name = e.en; m.zh = e.zh; m.cas = e.cas; m.source = 'list'; return; }
    }
    lateName(key); // 名单里没有：把 InChIKey（结构的散列值，不是结构本身）发给 PubChem 问名字
  }

  // ── 卡片 1：它是什么 ──────────────────────────────────────────────────
  const SOURCE = {
    list: ['站内名单', 'the built-in list'], pubchem: ['PubChem', 'PubChem'], wikidata: ['Wikidata', 'Wikidata'], input: ['你写的结构', 'the structure you typed'],
    draw: ['你画的结构', 'the structure you drew'], file: ['你的结构文件', 'your structure file'],
  };
  function copyRow(label, value, mono = true) {
    const id = `cp-${Math.random().toString(36).slice(2, 8)}`;
    return `<div class="mo-row"><span class="mo-row-k">${esc(label)}</span><span class="mo-row-v${mono ? ' mo-mono' : ''}" id="${id}">${esc(value)}</span>
      <button type="button" class="mo-copy" data-copy="${id}" aria-label="${esc(L(`复制${label}`, `Copy the ${label.toLowerCase()}`))}">${L('复制', 'Copy')}</button></div>`;
  }
  function idCard(m, R) {
    const d = m.info, mass = m.d;
    // 英文页面上不放中文名（整站的规矩）；中文页面上英文名放在后面，方便查文献
    const names = [];
    if (en) { if (m.name) names.push(`<b>${esc(m.name)}</b>`); }
    else { if (m.zh) names.push(`<b>${esc(m.zh)}</b>`); if (m.name) names.push(`<span lang="en">${esc(m.name)}</span>`); }
    const title = names.length ? names.join('<span class="mo-sep">·</span>') : `<b class="mo-mono">${esc(d.canonical)}</b>`;
    const src = SOURCE[m.source] || SOURCE.input;
    const art = svgOf(R, m.smiles, 320, 230);
    const tags = [];
    if (d.charge) tags.push(L(`带 ${Math.abs(d.charge)} 个单位${d.charge > 0 ? '正' : '负'}电荷`, `charge ${d.charge > 0 ? '+' : '−'}${Math.abs(d.charge)}`));
    if (m.spin.mult > 1) tags.push(m.spin.why === 'triplet' ? L('基态是三重态', 'triplet ground state') : L(`${d.radicals || m.spin.mult - 1} 个未成对电子`, `${d.radicals || m.spin.mult - 1} unpaired electron${(d.radicals || m.spin.mult - 1) > 1 ? 's' : ''}`));
    if (d.fragments > 1) tags.push(L(`${d.fragments} 块互不相连（盐或混合物）`, `${d.fragments} separate pieces (a salt or a mixture)`));
    if (d.elements.some(C.isMetal)) tags.push(L('含金属', 'contains a metal'));
    if (d.stereo) tags.push(L(`${d.stereo} 个手性中心`, `${d.stereo} stereocentre${d.stereo > 1 ? 's' : ''}`));
    const facts = `<dl class="mo-facts">
      <div><dt>${L('分子式', 'Formula')}</dt><dd>${formula(d.formula)}${d.charge ? `<sup>${chargeText(d.charge)}</sup>` : ''}</dd></div>
      <div><dt>${L('平均分子量', 'Average mass')}</dt><dd>${num(mass.amw, 2)} <small>g/mol</small></dd></div>
      <div><dt>${L('单同位素质量', 'Monoisotopic mass')}</dt><dd>${num(mass.exactmw, 4)} <small>Da</small></dd></div>
      <div><dt>${L('重原子数', 'Heavy atoms')}</dt><dd>${d.heavy}</dd></div>
      <div><dt>${L('总电荷', 'Charge')}</dt><dd>${d.charge || 0}</dd></div>
      <div><dt>${L('自旋多重度', 'Spin multiplicity')}</dt><dd>${m.spin.mult}${m.spin.why === 'metal' ? ` <small>${L('（金属，请自己核对）', '(a metal: please check)')}</small>` : ''}</dd></div>
    </dl>`;
    done('id', `<div class="mo-id">
      <figure class="mo-art">${art || `<p class="mo-note">${L('画不出结构式。', 'The structure could not be drawn.')}</p>`}<figcaption>${L('二维结构式（RDKit 画的）', 'The 2D structure, drawn by RDKit')}</figcaption></figure>
      <div class="mo-id-text">
        <p class="mo-name">${title}</p>
        ${tags.length ? `<p class="mo-tags">${tags.map((t) => `<span class="mo-tag">${esc(t)}</span>`).join('')}</p>` : ''}
        ${facts}
        ${copyRow('SMILES', d.canonical)}
        ${m.inchikey ? copyRow('InChIKey', m.inchikey) : ''}
        ${m.cas ? copyRow(L('CAS 号', 'CAS number'), m.cas) : ''}
        <p class="mo-src">${L(`名字和结构来自${src[0]}。`, `Name and structure from ${src[1]}.`)}${m.cid ? ` <a href="https://pubchem.ncbi.nlm.nih.gov/compound/${encodeURIComponent(m.cid)}" target="_blank" rel="noopener noreferrer">PubChem CID ${esc(m.cid)} ${out}</a>` : ''}</p>
      </div></div>`);
  }
  const withMol = (R, smiles, fn) => { const m = R.get_mol(String(smiles || '')); if (!m) return null; try { return m.is_valid() ? fn(m) : null; } finally { m.delete(); } };
  function svgOf(R, smiles, w, h, atoms = [], bonds = []) {
    const svg = withMol(R, smiles, (mol) => {
      try { return mol.get_svg_with_highlights(JSON.stringify({ width: w, height: h, bondLineWidth: 1.5, clearBackground: false, padding: 0.09, atoms, bonds, highlightColour: [0.85, 0.63, 0.25] })); } catch { return mol.get_svg(w, h); }
    });
    if (!svg) return '';
    // 宽度交给样式表（SVG 的 height 属性不收 "auto"，写了浏览器会报错）
    const clean = svg.replace(/<\?xml[^>]*\?>/, '').replace(/width='\d+px' height='\d+px'/, `style="width:100%;height:auto;max-width:${w}px"`);
    return W()?.svgA11y ? W().svgA11y(clean, { label: L('二维结构式', 'The 2D structure') }) : clean;
  }

  // 三维查看器（../viewer/mol3d.js）自己的按钮写的是中文，靠站点的词典翻译；这一页整块标了 translate="no"，词典不会进来，
  // 所以英文页面自己把它们换成英文。每一条中文都要在 mol3d.js 里真的存在（tools/molecule-test.mjs 核对，那边改了文字这里会报）。
  const VIEWER_TEXT = [
    ['正在载入 3D 查看器…', 'Loading the 3D viewer…'], ['样式', 'Style'], ['球棍', 'Ball and stick'], ['空间填充', 'Space-filling'], ['自动旋转', 'Spin'], ['复位', 'Reset view'], ['保存图片', 'Save image'],
    ['3Dmol.js 载入失败（需要联网访问 cdn.jsdelivr.net）', 'Could not load 3Dmol.js (it needs cdn.jsdelivr.net)'], ['这段 XYZ 读不出原子。', 'No atoms could be read from this XYZ.'],
    ['帧', 'Frame'], ['棍', 'Stick'], ['线', 'Line'], // 单字的放最后：先换长的，不然“棍”会把“球棍”拆开
  ];
  const VIEWER_PATTERNS = [[/^第\s*(\d+)\s*\/\s*(\d+)\s*帧$/, (m) => `Frame ${m[1]} / ${m[2]}`], [/^(.*?)\s*·\s*(\d+)\s*个原子$/, (m) => `${m[1]} · ${m[2]} atoms`]];
  /** 把查看器里的中文换成英文，并盯着它后面写出来的字（帧号、原子数）。只在英文页面调用。 */
  function viewerInEnglish(host) {
    if (!en || !host) return;
    const one = (s) => {
      const t = s.trim();
      if (!t) return s;
      for (const [re, fn] of VIEWER_PATTERNS) { const m = re.exec(t); if (m) return s.replace(t, fn(m)); }
      let v = s;
      for (const [zh, e] of VIEWER_TEXT) if (v.includes(zh)) v = v.split(zh).join(e);
      return v;
    };
    const pass = () => {
      const w = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) { const v = one(n.nodeValue); if (v !== n.nodeValue) n.nodeValue = v; }
      for (const el of host.querySelectorAll('[aria-label],[title]')) for (const a of ['aria-label', 'title']) { const v = el.getAttribute(a); if (v) { const t = one(v); if (t !== v) el.setAttribute(a, t); } }
    };
    pass();
    const mo = new MutationObserver(() => { mo.disconnect(); pass(); mo.observe(host, { subtree: true, childList: true, characterData: true }); });
    mo.observe(host, { subtree: true, childList: true, characterData: true });
    return mo;
  }

  // ── 卡片 2：三维结构 ──────────────────────────────────────────────────
  async function geoCard(m, R) {
    const mine = m.id, S3 = window.MolAstriaSmiles3D;
    const alive = () => M && M.id === mine;
    if (m.frames) { paintGeo(m, m.frames); return; }
    if (!S3) { m.geo = 'none'; m.geoWhy = ['这一页没有载入生成三维坐标的模块。', 'The module that builds 3D coordinates did not load on this page.']; gone('geo', ...m.geoWhy); return; }
    const heavy = m.info ? m.info.heavy : 0;
    if (heavy > C.EMBED_MAX) {
      m.geo = 'none'; m.geoWhy = [`重原子有 ${heavy} 个，浏览器里搭不动三维结构（上限 ${C.EMBED_MAX} 个）。`, `With ${heavy} heavy atoms this is too large to build in the browser (the limit is ${C.EMBED_MAX}).`];
      gone('geo', ...m.geoWhy);
      nextCard(m, R);
      return;
    }
    m.geo = 'pending';
    body('geo').innerHTML = `<p class="mo-loading" id="geo-wait">${L('正在搭构象并用 MMFF94 力场优化…', 'Building conformers and optimising them with the MMFF94 force field…')}</p>`;
    try {
      const r = await S3.run(m.smiles, { onProgress: (i, n) => { const el = $('#geo-wait'); if (el && alive()) el.textContent = L(`正在用 MMFF94 优化第 ${i} 个构象（共 ${n} 个）…`, `Optimising conformer ${i} of ${n} with MMFF94…`); } });
      if (!alive()) return;
      if (r.error) {
        const why = {
          big: [`重原子太多（${r.heavy} 个），浏览器里搭不动。`, `Too many heavy atoms (${r.heavy}) to build here.`],
          embed: ['搭不出三维结构：可能是环太张，或者价态有问题。', 'No 3D structure could be built: the rings may be too strained, or a valence is wrong.'],
          stereo: ['搭出来的构象和写的立体构型对不上。', 'No conformer matched the stereochemistry as written.'],
          hcount: ['方括号里写的氢数和价态对不上。', 'The hydrogen count in square brackets does not fit the valence.'],
          parse: ['这个 SMILES 生成三维结构的程序读不通。', 'The 3D builder cannot parse this SMILES.'],
          load: ['没能载入 OpenChemLib（要联网访问 cdn.jsdelivr.net）。', 'OpenChemLib did not load (it needs cdn.jsdelivr.net).'],
        }[r.error] || ['搭不出三维结构。', 'No 3D structure could be built.'];
        m.geo = 'none'; m.geoWhy = why;
        gone('geo', ...why);
        nextCard(m, R);
        return;
      }
      m.frames = r; m.geo = 'ready';
      paintGeo(m, r);
      nextCard(m, R);
    } catch (e) {
      if (!alive()) return;
      m.geo = 'none';
      m.geoWhy = String(e?.message) === 'load' ? ['没能载入 OpenChemLib（要联网访问 cdn.jsdelivr.net）。', 'OpenChemLib did not load (it needs cdn.jsdelivr.net).'] : ['搭三维结构时出错了。', 'Something went wrong while building the 3D structure.'];
      gone('geo', ...m.geoWhy);
      nextCard(m, R);
    }
  }
  function paintGeo(m, r) {
    const xyz = window.MolAstriaSmiles3D.toXYZ(r), best = r.frames[0];
    const notes = [];
    if (r.warnings.includes('unspecified')) notes.push(L(`SMILES 里有 ${r.unspecified} 处立体构型没写明，这里定成了一种。`, `${r.unspecified} stereo centre${r.unspecified > 1 ? 's were' : ' was'} left unspecified in the SMILES; one arrangement was chosen here.`));
    if (r.warnings.includes('no-forcefield')) notes.push(L('MMFF94 力场算不了这个分子，坐标没有优化，只是一个粗糙的起点。', 'The MMFF94 force field cannot treat this molecule, so the coordinates are unoptimised and only a rough starting point.'));
    if (r.warnings.includes('fragments')) notes.push(L('这是互不相连的几块，它们之间的相对位置是随手摆的。', 'These are separate pieces, and their positions relative to each other are arbitrary.'));
    if (r.warnings.includes('radical')) notes.push(L('这是自由基，MMFF94 是给闭壳层分子做的，结构只能作参考。', 'This is a radical, and MMFF94 is made for closed-shell molecules, so the geometry is only indicative.'));
    done('geo', `<p class="mo-honest">${L('这是力场（MMFF94s+）给出的结构，不是量子化学优化过的。要正式的几何，用下面的“在线优化结构”。', 'This geometry comes from a force field (MMFF94s+), not from a quantum chemistry optimisation. For a proper geometry, use “Optimise the structure online” below.')}</p>
      <div class="mo-3d" id="mo-3d"></div>
      <dl class="mo-facts mo-facts-wide">
        <div><dt>${L('找到的构象', 'Conformers found')}</dt><dd>${r.frames.length}${r.tried > r.frames.length ? ` <small>${L(`（搭了 ${r.tried} 个，去掉重复的）`, `(${r.tried} built, duplicates removed)`)}</small>` : ''}</dd></div>
        <div><dt>${L('力场能量（最低的那个）', 'Force-field energy (lowest)')}</dt><dd>${Number.isFinite(best.energy) ? `${num(best.energy, 2)} <small>kcal/mol</small>` : '—'}</dd></div>
        <div><dt>${L('原子数', 'Atoms')}</dt><dd>${r.total}</dd></div>
        <div id="mo-pg"><dt>${L('点群', 'Point group')}</dt><dd class="mo-loading-inline">${L('正在判…', 'Working…')}</dd></div>
      </dl>
      ${notes.length ? `<ul class="mo-notes">${notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
      <div class="mo-acts"><button type="button" class="mo-btn" id="mo-xyz">${L('下载 XYZ 坐标', 'Download XYZ coordinates')}</button>
        <button type="button" class="mo-btn" id="mo-mol">${L('下载 MOL 文件', 'Download MOL file')}</button></div>`);
    needStyle('../viewer/mol3d.css');
    const stage = $('#mo-3d');
    if (window.MolAstriaMol3D) {
      viewerInEnglish(stage);
      window.MolAstriaMol3D.mount(stage, { xyz, name: fileName(m), label: L(`${m.zh || m.name || '分子'}的三维结构`, `3D structure of ${m.name || m.zh || 'the molecule'}`) })
        .then(() => viewerInEnglish(stage), () => viewerInEnglish(stage));
    } else stage.innerHTML = `<p class="mo-note">${L('三维查看器没有载入。坐标照样能下载。', 'The 3D viewer did not load. The coordinates can still be downloaded.')}</p>`;
    $('#mo-xyz').addEventListener('click', () => download(`${fileName(m)}.xyz`, xyz, 'chemical/x-xyz'));
    $('#mo-mol').addEventListener('click', () => { const mb = rdkit ? withMol(rdkit, m.smiles, (x) => x.get_molblock()) : ''; if (mb) download(`${fileName(m)}.mol`, mb, 'chemical/x-mdl-molfile'); });
    pointGroup(m, r);
  }
  async function pointGroup(m, r) {
    const mine = m.id, slot = $('#mo-pg');
    if (!slot) return;
    const fail = (zh, e) => { const dd = slot.querySelector('dd'); if (dd) { dd.className = ''; dd.textContent = L(zh, e); } };
    try {
      const G = await need('../group-theory/gt-models.js', 'MOLASTRIA_GROUP_MODELS');
      if (!M || M.id !== mine || !$('#mo-pg')) return;
      const atoms = r.frames[0].atoms.map((a) => [a.el, a.x, a.y, a.z]);
      if (atoms.length > 120) { fail('原子太多，没有判。', 'Too many atoms to analyse.'); return; }
      const res = G.analyseXYZ(atoms, 0.1);
      if (!res) { fail('判不出来。', 'Could not be determined.'); return; }
      const pg = G.pretty(res.res.pg), sigma = C.symmetryNumber(res.res.pg);
      const dd = $('#mo-pg').querySelector('dd');
      dd.className = '';
      dd.innerHTML = `<b>${esc(pg)}</b>${sigma ? ` <small>${L(`σ = ${sigma}`, `σ = ${sigma}`)}</small>` : ''}
        <small class="mo-pg-note">${L('这一个构象的对称性', 'of this one conformer')} · <a href="${up('group-theory/index.html#c-pointgroups')}">${L('流程图', 'flow chart')}${arrow}</a></small>`;
    } catch { fail('判点群的模块没有载入。', 'The point-group module did not load.'); }
  }

  // ── 卡片 3：快速性质 ──────────────────────────────────────────────────
  const PROPS = [
    ['CrippenClogP', 'cLogP', '', 2, '油水分配的倾向：大于 0 偏爱油，小于 0 偏爱水。', 'How it divides between oil and water: above 0 prefers oil, below 0 prefers water.'],
    ['tpsa', 'TPSA', 'Å²', 1, '极性表面积。超过约 140 Å² 的分子很难穿过细胞膜。', 'Polar surface area. Above roughly 140 Å² a molecule rarely crosses a cell membrane.'],
    ['lipinskiHBD', '氢键供体', 'Hydrogen-bond donors', 0, '能给出氢键的 O–H 和 N–H 的个数。', 'The number of O–H and N–H groups that can donate a hydrogen bond.'],
    ['lipinskiHBA', '氢键受体', 'Hydrogen-bond acceptors', 0, '能接受氢键的 N 和 O 的个数。', 'The number of N and O atoms that can accept a hydrogen bond.'],
    ['NumRotatableBonds', '可旋转键', 'Rotatable bonds', 0, '能自由转动的单键越多，构象越多，也越难结合得紧。', 'The more single bonds that turn freely, the more conformers there are, and the harder it is to bind tightly.'],
    ['FractionCSP3', 'Fsp³', '', 2, 'sp³ 碳占全部碳的比例：越高，分子越“立体”、越不扁平。', 'The share of carbons that are sp³: the higher it is, the less flat the molecule.'],
  ];
  function propsCard(m, R) {
    const CI = window.MolAstriaChemInf, d = Number.isFinite(m.d?.amw) ? m.d : null;
    if (!d || !CI) { gone('props', '性质算不出来。', 'The properties could not be computed.'); return; }
    const rows = PROPS.map(([key, zh, e, dp, nzh, ne]) => `<tr><th scope="row">${esc(e ? L(zh, e) : zh)}${PROPS_UNIT(key)}</th><td class="n">${num(d[key], dp)}</td><td>${esc(L(nzh, ne))}</td></tr>`).join('');
    const lip = CI.lipinski(d), veb = CI.veber(d);
    const LIP = { mw: ['分子量 > 500', 'molecular mass > 500'], logp: ['cLogP > 5', 'cLogP > 5'], hbd: ['氢键供体 > 5', 'more than 5 H-bond donors'], hba: ['氢键受体 > 10', 'more than 10 H-bond acceptors'] };
    const VEB = { rotb: ['可旋转键 > 10', 'more than 10 rotatable bonds'], tpsa: ['TPSA > 140 Å²', 'TPSA > 140 Å²'] };
    const drug = m.info.heavy >= 8 && m.info.counts.C >= 4;
    const verdict = `<div class="mo-rules">
      <p><span class="mo-badge" data-ok="${lip.pass}">${esc(lip.pass ? L('符合 Lipinski 五规则', 'Passes Lipinski’s rule of five') : L(`违反 Lipinski 的 ${lip.broken.length} 条`, `Breaks ${lip.broken.length} of Lipinski’s rules`))}</span>
        ${lip.broken.length ? `<span class="mo-rule-why">${esc(list(lip.broken.map((x) => L(...LIP[x]))))}</span>` : ''}</p>
      <p><span class="mo-badge" data-ok="${veb.pass}">${esc(veb.pass ? L('符合 Veber 规则', 'Passes Veber’s rules') : L('不符合 Veber 规则', 'Breaks Veber’s rules'))}</span>
        ${veb.broken.length ? `<span class="mo-rule-why">${esc(list(veb.broken.map((x) => L(...VEB[x]))))}</span>` : ''}</p>
      <p class="mo-honest">${L('这两条是口服药的经验规则（Lipinski 1997、Veber 2002），说的是“像不像一个能口服吸收的药”，不是能不能用、有没有效、安不安全。溶剂、试剂、单体这些本来就不该按它们判断。',
    'These are rules of thumb for orally absorbed drugs (Lipinski 1997, Veber 2002). They say how drug-like a molecule looks, not whether it works, is useful or is safe. Solvents, reagents and monomers are not meant to be judged by them.')}</p></div>`;
    done('props', `<div class="mo-table"><table><caption class="sr-only">${L('常用描述符', 'Common descriptors')}</caption>
      <thead><tr><th scope="col">${L('性质', 'Property')}</th><th scope="col">${L('数值', 'Value')}</th><th scope="col">${L('这是什么意思', 'What it means')}</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${drug ? verdict : `<p class="mo-note">${L('这个分子太小或者碳太少，类药性规则对它没有意义，所以没有判。', 'This molecule is too small or has too few carbons for drug-likeness rules to mean anything, so none is given.')}</p>`}`);
  }
  const PROPS_UNIT = (key) => (key === 'tpsa' ? ' <small>Å²</small>' : '');

  // ── 卡片 4：谱图该是什么样 ────────────────────────────────────────────
  async function specCard(m, R) {
    const mine = m.id;
    const groups = C.groups(R, m.smiles) || [];
    m.groups = groups.map((g) => g.id);
    const head = groups.length
      ? `<p class="mo-found">${L('找到的官能团：', 'Groups found:')}${groups.map((g) => `<button type="button" class="mo-gchip" data-atoms="${g.atoms.join(',')}">${esc(en ? g.en : g.zh)}${g.count > 1 ? `<small>×${g.count}</small>` : ''}</button>`).join('')}</p>`
      : `<p class="mo-note">${L('没有找到表里的官能团。', 'None of the groups in the table were found.')}</p>`;
    body('spec').innerHTML = `${head}<p class="mo-loading">${L('正在取红外谱带的表…', 'Loading the infrared table…')}</p>`;
    $(`#c-spec`).dataset.state = 'ok';
    bindGroupChips(m, R);
    let irHtml = '';
    try {
      const A = await need('../spectra/sp-atlas.js', 'MOLASTRIA_SPECTRA_ATLAS');
      if (!M || M.id !== mine) return;
      const table = A.TABLES.find((t) => t.id === 'ir-groups');
      const b = C.bands(R, m.smiles, table.rows);
      irHtml = irSection(b, table);
    } catch { irHtml = `<p class="mo-note">${L('红外谱带的表没有载入。', 'The infrared table did not load.')}</p>`; }
    if (!M || M.id !== mine) return;
    const nmr = C.environments(R, m.smiles);
    body('spec').innerHTML = `${head}${irHtml}<div id="mo-ms"><p class="mo-loading">${L('正在算同位素峰…', 'Computing the isotope pattern…')}</p></div>${nmrSection(nmr)}`;
    bindGroupChips(m, R);
    try {
      await need('../spectra/sp-tables.js', 'MOLASTRIA_SPECTRA_TABLES'); // sp-models.js 要先有这张同位素表
      const S = await need('../spectra/sp-models.js', 'MOLASTRIA_SPECTRA_MODELS');
      if (!M || M.id !== mine) return;
      $('#mo-ms').innerHTML = msSection(S, m);
    } catch { $('#mo-ms').innerHTML = `<p class="mo-note">${L('同位素峰的模块没有载入。', 'The isotope-pattern module did not load.')}</p>`; }
  }
  function bindGroupChips(m, R) {
    $$('.mo-gchip').forEach((b) => b.addEventListener('click', () => {
      const atoms = b.dataset.atoms.split(',').map(Number).filter(Number.isFinite), on = b.getAttribute('aria-pressed') !== 'true';
      $$('.mo-gchip').forEach((x) => x.setAttribute('aria-pressed', String(x === b && on)));
      const fig = $('.mo-art');
      if (!fig || !rdkit) return;
      const svg = svgOf(rdkit, m.smiles, 320, 230, on ? atoms : []);
      if (svg) fig.innerHTML = `${svg}<figcaption>${on ? L('二维结构式，金色是选中的官能团', 'The 2D structure, with the selected group in gold') : L('二维结构式（RDKit 画的）', 'The 2D structure, drawn by RDKit')}</figcaption>`;
      if (on) $('#c-id')?.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' });
    }));
  }
  /** 红外：一条 4000–400 cm⁻¹ 的共用刻度，每个谱带一条横杠。 */
  function irSection(b, table) {
    if (!b || !b.bands.length) return `<section class="mo-sub"><h3>${L('红外该在哪儿看到峰', 'Where to look in the infrared')}</h3><p class="mo-note">${L('这个分子在这张表里没有对应的谱带。', 'This molecule has no band in that table.')}</p></section>`;
    const LO = 400, HI = 4000, span = Math.log10(HI / LO), at = (v) => ((Math.log10(HI / Math.min(HI, Math.max(LO, v))) / span) * 100);
    const ticks = [4000, 2000, 1000, 400]; // 四个就够：这一列只有二百多像素，刻度多了就叠在一起
    const rows = b.bands.map((x) => {
      const bars = x.spans.map(([lo, hi]) => { const l = at(hi), r = at(lo); return `<i style="left:${l.toFixed(2)}%;width:${Math.max(0.9, r - l).toFixed(2)}%"></i>`; }).join('');
      const extra = [];
      if (x.conj) extra.push(L('这里共轭，实际比表里的范围低 20–40 cm⁻¹', 'conjugated here, so 20–40 cm⁻¹ lower than the range'));
      if (x.strain) extra.push(L('在小环里，实际比表里的范围高', 'in a small ring, so higher than the range'));
      const note = [x.note ? (en ? x.note.en : x.note.zh) : '', ...extra].filter(Boolean).join(en ? '. ' : '；');
      return `<tr><th scope="row">${esc(en ? x.label.en : x.label.zh)}</th>
        <td class="mo-ir-cell"><span class="mo-ir-track">${bars}</span><span class="mo-ir-num">${esc(x.range)}</span></td>
        <td class="mo-ir-s">${esc(en ? x.strength.en : x.strength.zh)}</td><td class="mo-ir-n">${esc(note)}</td></tr>`;
    }).join('');
    const missing = b.missing.length ? `<p class="mo-note">${L(`这个分子还有${list(b.missing.map((x) => x[0]))}，那张表里没有收这几条，这里就不写了。`, `This molecule also has ${list(b.missing.map((x) => x[1]))}, which that table does not cover, so they are not listed here.`)}</p>` : '';
    return `<section class="mo-sub"><h3>${L('红外该在哪儿看到峰', 'Where to look in the infrared')}</h3>
      <p class="mo-honest">${L('这些是凝聚相的典型范围，不是算出来的峰位，也不是全部的峰：指纹区（1500 cm⁻¹ 以下）还有很多峰没法这样一条条对上。',
    'These are typical ranges for condensed phases, not computed peak positions, and not every peak: the fingerprint region below 1500 cm⁻¹ holds many more bands than can be assigned this way.')}</p>
      <div class="mo-table mo-ir"><table><caption class="sr-only">${L('按官能团该出现的红外谱带', 'Infrared bands expected from the groups found')}</caption>
        <thead><tr><th scope="col">${L('谱带', 'Band')}</th><th scope="col">${L('位置（cm⁻¹，刻度是对数的）', 'Position (cm⁻¹, log scale)')}</th><th scope="col">${L('强度', 'Intensity')}</th><th scope="col">${L('说明', 'Notes')}</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><td></td><td class="mo-ir-axis-cell"><span class="mo-ir-axis" aria-hidden="true">${ticks.map((t) => `<span style="left:${at(t).toFixed(2)}%">${t}</span>`).join('')}</span></td><td colspan="2"></td></tr></tfoot></table></div>
      ${missing}
      <p class="mo-sub-more">${L('这张表出自', 'This table is from')} <a href="${up('spectra/index.html#t-ir-groups')}">${esc(en ? table.title.en : table.title.zh)}${arrow}</a> · <a href="${up('spectra/index.html#m-ir')}">${L('红外光谱怎么读', 'How to read an infrared spectrum')}${arrow}</a></p></section>`;
  }
  /** 质谱：M⁺• 和 [M+H]⁺ 的同位素峰。 */
  function msSection(S, m) {
    const d = m.info;
    if (d.charge) return `<section class="mo-sub"><h3>${L('分子离子的同位素峰', 'The isotope pattern of the molecular ion')}</h3><p class="mo-note">${L('这个分子本身带电荷，M⁺ 和 [M+H]⁺ 的说法对它不适用。', 'This species is already charged, so M⁺ and [M+H]⁺ do not apply to it.')}</p></section>`;
    let pat;
    try { pat = S.isotopePattern(d.formula, { resolution: 0.4, min: 0.004 }); } catch { return `<p class="mo-note">${L('这个分子式里有算不了同位素分布的元素。', 'This formula contains an element whose isotope distribution is not tabulated.')}</p>`; }
    const top = pat.slice(0, 6), mono = S.monoMass(d.formula), mh = mono + 1.007276466621;
    const chart = sticks(top.map((p) => ({ x: p.mass, y: p.rel })), L('分子离子 M⁺• 的同位素峰', 'The isotope pattern of the molecular ion M⁺•'));
    const rows = top.map((p) => `<tr><th scope="row">${p === top[0] ? 'M' : `M+${Math.round(p.mass - top[0].mass)}`}</th><td class="n">${num(p.mass, 4)}</td><td class="n">${num(p.rel, 1)}</td></tr>`).join('');
    const tell = top.length > 1 && top[1].rel > 20
      ? L(`M+${Math.round(top[1].mass - top[0].mass)} 有 M 的 ${Math.round(top[1].rel)} %，这样一对峰一眼就能认出来。`, `M+${Math.round(top[1].mass - top[0].mass)} is ${Math.round(top[1].rel)} % of M, so this pair is easy to spot.`)
      : L('同位素峰里只有 M 明显，旁边的都很弱。', 'Only M is prominent; the neighbouring isotope peaks are weak.');
    return `<section class="mo-sub"><h3>${L('分子离子的同位素峰', 'The isotope pattern of the molecular ion')}</h3>
      <p>${L('电子电离（EI）看到的是 M⁺•；电喷雾（ESI）正离子模式看到的多是 [M+H]⁺。', 'Electron ionisation (EI) shows M⁺•; positive-mode electrospray (ESI) usually shows [M+H]⁺.')}</p>
      <dl class="mo-facts mo-facts-wide"><div><dt>M⁺• <small>m/z</small></dt><dd class="mo-mono">${num(mono - 0.000548579909, 4)}</dd></div>
        <div><dt>[M+H]⁺ <small>m/z</small></dt><dd class="mo-mono">${num(mh, 4)}</dd></div>
        <div><dt>${L('不饱和度（环 + 双键）', 'Degree of unsaturation')}</dt><dd>${num(S.dbe(d.formula), 1)}</dd></div></dl>
      ${chart}
      <div class="mo-table"><table><caption class="sr-only">${L('同位素峰的质量和相对强度', 'Masses and relative intensities of the isotope peaks')}</caption>
        <thead><tr><th scope="col">${L('峰', 'Peak')}</th><th scope="col">${L('质量（Da）', 'Mass (Da)')}</th><th scope="col">${L('相对强度（%）', 'Relative intensity (%)')}</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p>${esc(tell)}</p>
      <p class="mo-sub-more"><a href="${up('spectra/index.html#m-isotope')}">${L('同位素峰和精确质量怎么用', 'How isotope peaks and exact masses are used')}${arrow}</a></p></section>`;
  }
  /** 棒图：横轴是质量，纵轴是相对强度。只有几根棒，直接把数值标在棒顶。 */
  function sticks(points, label) {
    const W = 560, H = 150, pad = { l: 34, r: 14, t: 18, b: 30 };
    const xs = points.map((p) => p.x), lo = Math.min(...xs) - 1.1, hi = Math.max(...xs) + 1.1;
    const X = (v) => pad.l + ((v - lo) / (hi - lo || 1)) * (W - pad.l - pad.r), Y = (v) => H - pad.b - (v / 100) * (H - pad.t - pad.b);
    const bars = points.map((p) => `<g><line class="mo-stick" x1="${X(p.x).toFixed(1)}" x2="${X(p.x).toFixed(1)}" y1="${(H - pad.b).toFixed(1)}" y2="${Y(p.y).toFixed(1)}"/>
      <text class="mo-stick-l" x="${X(p.x).toFixed(1)}" y="${(Y(p.y) - 5).toFixed(1)}" text-anchor="middle">${p.y >= 99.5 ? '100' : num(p.y, 1)}</text>
      <text class="mo-stick-x" x="${X(p.x).toFixed(1)}" y="${(H - pad.b + 14).toFixed(1)}" text-anchor="middle">${num(p.x, 1)}</text></g>`).join('');
    const grid = [0, 50, 100].map((v) => `<line class="mo-grid" x1="${pad.l}" x2="${W - pad.r}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="mo-stick-y" x="${pad.l - 6}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end">${v}</text>`).join('');
    return `<figure class="mo-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}" preserveAspectRatio="xMidYMid meet">${grid}${bars}
      <text class="mo-stick-y" x="${pad.l - 6}" y="${(pad.t - 6).toFixed(1)}" text-anchor="end">%</text>
      <text class="mo-stick-x" x="${(W - pad.r).toFixed(1)}" y="${H - 4}" text-anchor="end">m/z</text></svg><figcaption>${esc(label)}</figcaption></figure>`;
  }
  function nmrSection(n) {
    if (!n) return `<section class="mo-sub"><h3>${L('核磁有几种环境', 'How many NMR environments')}</h3><p class="mo-note">${L('这个分子数不了：含过渡金属、有未成对电子，或者太大、分成了好几块。', 'This one cannot be counted: it has a transition metal or an unpaired electron, or it is too large or in separate pieces.')}</p></section>`;
    const two = n.H.strict !== n.H.plain || n.C.strict !== n.C.plain;
    return `<section class="mo-sub"><h3>${L('核磁有几种环境', 'How many NMR environments')}</h3>
      <dl class="mo-facts mo-facts-wide">
        <div><dt>${L('¹H 的组数', '¹H environments')}</dt><dd>${n.H.plain}${two ? ` <small>${L(`（算上非对映异位的是 ${n.H.strict}）`, `(${n.H.strict} counting diastereotopic pairs)`)}</small>` : ''}</dd></div>
        <div><dt>${L('¹³C 的组数', '¹³C environments')}</dt><dd>${n.C.plain}${n.C.strict !== n.C.plain ? ` <small>${L(`（算上非对映异位的是 ${n.C.strict}）`, `(${n.C.strict} counting diastereotopic pairs)`)}</small>` : ''}</dd></div>
        ${n.exchange ? `<div><dt>${L('会交换的氢（O–H、N–H）', 'Exchangeable H (O–H, N–H)')}</dt><dd>${n.exchange} ${L('组', n.exchange > 1 ? 'groups' : 'group')}</dd></div>` : ''}
      </dl>
      <p class="mo-honest">${L('这是按对称性数出来的组数（假设单键转得快、甲基自由旋转），不是预测的化学位移；实际谱里信号可能重叠，交换的氢可能看不见。',
    'These counts come from symmetry, assuming free rotation about single bonds and of methyl groups. They are not predicted chemical shifts: in a real spectrum signals can overlap, and exchangeable hydrogens may not show at all.')}
      ${n.slow ? L('这个分子有 N,N-二取代的酰胺，C–N 键转得慢，室温下两侧的取代基常常分成两组峰。', 'This molecule has an N,N-disubstituted amide, whose C–N bond turns slowly, so at room temperature its two substituents often give separate signals.') : ''}</p>
      <p class="mo-sub-more"><a href="${up('spectra/index.html#m-nmr')}">${L('核磁怎么读', 'How to read an NMR spectrum')}${arrow}</a> · <a href="${up('nmr/walkthrough/index.html')}">${L('跟着解一张真实的谱', 'Work through a real spectrum')}${arrow}</a></p></section>`;
  }

  // ── 卡片 5：接下来能做什么 ────────────────────────────────────────────
  function nextCard(m, R) {
    const d = m.info, g = m.frames;
    // RDKit 没载入时这些数就从三维结构那边来（OpenChemLib 读的同一个 SMILES），不要让“接下来”说出“只有一个原子”这种话
    const counts = d ? d.counts : {};
    if (!d && g?.frames?.[0]) for (const a of g.frames[0].atoms) counts[a.el] = (counts[a.el] || 0) + 1;
    const elements = Object.keys(counts);
    const facts = {
      smiles: d ? d.canonical : m.smiles, name: m.name, elements, heavy: d ? d.heavy : g ? g.heavy : 0, atoms: d ? Object.values(d.counts).reduce((a, b) => a + b, 0) : g ? g.total : 0,
      charge: d ? d.charge : g ? g.charge : 0, mult: m.spin ? m.spin.mult : g ? g.mult : 1, fragments: d ? d.fragments : g ? g.fragments : 1, metal: elements.some(C.isMetal),
      known: !!d, rotors: d ? d.rotors : 0, rings: d ? d.rings - d.aromatic : 0, donors: m.d ? m.d.lipinskiHBD : 0, cas: m.cas, cid: m.cid, inchikey: m.inchikey, counts, canonical: d ? d.canonical : m.smiles,
      stereo: d ? d.stereo : 0, groups: m.groups || [], ...(m.traits || {}),
    };
    m.facts = facts;
    const groups = C.nextSteps(facts, { geo: m.geo || 'none', geoWhy: m.geoWhy });
    const item = (x, shared) => {
      const t = esc(x.t[k]), dd = esc(x.d[k]);
      const cost = x.cost ? `<span class="mo-cost">${L(`消耗 ${x.cost} 次`, `${x.cost} credit${x.cost > 1 ? 's' : ''}`)}</span>` : '';
      // 一组里每条的原因都一样时，原因只在组的上面写一次，不在每张卡上重复
      if (x.why) return `<li class="mo-step is-off"><div><b>${t}</b>${cost}<span>${dd}</span>${shared ? '' : `<span class="mo-why">${esc(x.why[k])}</span>`}</div></li>`;
      const href = x.out && x.hrefZh && !en ? x.hrefZh : x.href;
      const attrs = x.out ? ' target="_blank" rel="noopener noreferrer"' : '';
      const tag = x.action ? 'button' : 'a';
      return `<li class="mo-step"><${tag} ${x.action ? `type="button" data-act="${esc(x.action)}"` : `href="${esc(x.out ? href : up(href))}"${attrs}`}>
        <b>${t}${x.out ? ` ${out}` : arrow}</b>${cost}<span>${dd}</span></${tag}></li>`;
    };
    const quota = `<p class="mo-honest">${L('在线计算跑在站长自己的电脑上，不用装任何软件，排队使用；每天有次数，不登录也能用一些。', 'Online jobs run on the site owner’s own computer, with nothing to install and a queue. There is a daily allowance, and some of it works without an account.')} <a href="${up('models/index.html')}">${L('模型接口', 'The Model API')}${arrow}</a></p>`;
    done('next', groups.map((g) => {
      const first = g.items[0]?.why?.[k];
      const shared = !!first && g.items.length > 1 && g.items.every((x) => x.why?.[k] === first);
      return `<section class="mo-sub"><h3>${esc(g.t[k])}</h3>${shared ? `<p class="mo-note">${esc(first)}</p>` : ''}
        <ul class="mo-steps-list">${g.items.map((x) => item(x, shared)).join('')}</ul>${g.id === 'compute' && !shared ? quota : ''}</section>`;
    }).join(''));
    $$('[data-act=code]').forEach((b) => b.addEventListener('click', () => toCode(m)));
  }
  /** 把三维结构交给开源代码台（和模型接口、计算工作台用同一个交接口）。 */
  function toCode(m) {
    const S3 = window.MolAstriaSmiles3D;
    if (!m.frames || !S3) return;
    const xyz = S3.toXYZ({ ...m.frames, frames: [m.frames.frames[0]] });
    try { localStorage.setItem('molastria-code-import', JSON.stringify({ xyz, charge: m.frames.charge, mult: m.frames.mult, name: fileName(m), from: 'molecule', at: Date.now() })); }
    catch { say(`<p>${L('浏览器存储不可用，没法把结构送过去。可以先下载 XYZ，再到代码台粘贴。', 'Browser storage is unavailable, so the structure cannot be handed over. Download the XYZ and paste it into the Code Desk instead.')}</p>`, 'bad'); return; }
    location.href = up('code/index.html#input');
  }

  // ── 卡片 6：想弄懂背后的道理 ──────────────────────────────────────────
  function learnCard(m, R) {
    if (R) { try { m.traits = C.traits(R, m.smiles) || {}; } catch { m.traits = {}; } }
    const facts = { ...(m.facts || {}), ...(m.traits || {}), groups: m.groups || [], canonical: m.info ? m.info.canonical : '', charge: m.info ? m.info.charge : 0, mult: m.spin ? m.spin.mult : 1, metal: m.info ? m.info.elements.some(C.isMetal) : false, stereo: m.info ? m.info.stereo : 0, heavy: m.info ? m.info.heavy : 0 };
    const picks = C.learn(facts);
    const query = en ? m.name || m.smiles : m.zh || m.name || m.smiles;
    done('learn', `<ul class="mo-steps-list">${picks.map((x) => `<li class="mo-step"><a href="${esc(up(x.href))}"><b>${esc(x.t[k])}${arrow}</b><span>${esc(x.d[k])}</span></a></li>`).join('')}</ul>
      <p class="mo-sub-more"><button type="button" class="mo-link" id="mo-search">${L('在站内搜这个分子的名字', 'Search this site for its name')}</button> <span class="mo-note-inline">${esc(L(`搜“${query}”，或者按 Ctrl / ⌘ + K 搜别的词`, `Searches for “${query}”; Ctrl / ⌘ + K searches for anything else`))}</span></p>`);
    $('#mo-search')?.addEventListener('click', () => { location.href = `${up('index.html')}?q=${encodeURIComponent(query)}`; });
  }

  // ── 最近看过的 ────────────────────────────────────────────────────────
  function paintRecent() {
    const el = $('#mo-recent'), items = saved.recent.slice(0, 6);
    el.hidden = !items.length;
    if (!items.length) { el.innerHTML = ''; return; }
    el.innerHTML = `<span class="mo-chips-h">${L('最近看过：', 'Recently:')}</span>` + items.map((r) => {
      const label = (en ? r.n || r.z : r.z || r.n) || r.s;
      return `<button type="button" class="mo-chip mo-chip-recent" data-smiles="${esc(r.s)}" data-q="${esc(r.q || '')}">${esc(label.length > 26 ? `${label.slice(0, 26)}…` : label)}</button>`;
    }).join('') + `<button type="button" class="mo-chip mo-chip-clear" id="mo-forget">${L('清空', 'Clear')}</button>`;
  }

  // ── 文件、画图、下载 ──────────────────────────────────────────────────
  const fileName = (m) => String(m.name || m.zh || 'molecule').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'molecule';
  function download(name, text, type) {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` })), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  /** 结构文件 → SMILES：用计算工作台的读法（按需载入），再交给 RDKit 补键级。 */
  async function readFile(text, name) {
    hideState();
    $('#mo-empty').hidden = true;
    say(`<p class="mo-loading">${L('正在读这个结构文件…', 'Reading the structure file…')}</p>`);
    try {
      const [WB, R] = await Promise.all([need('../workbench/wb-struct.js', 'MolAstriaWB'), rdkit ? Promise.resolve(rdkit) : loadRDKit()]);
      const parsed = WB.parseAny(text, name || '');
      const frame = parsed.frames?.[0];
    // 文件里的氢是一个个写明的，转成 SMILES 时收回去（不然输入框里是一长串 [H]）
      const tidySmiles = (text) => withMol(R, text, (x) => { x.remove_hs_in_place(); return x.get_smiles(); }) || '';
      let smiles = '';
      if (parsed.molblock) smiles = tidySmiles(parsed.molblock);
      else if (frame?.atoms?.length) {
        const bo = WB.bondOrders(frame.atoms, WB.bonds(frame.atoms, null), frame.charge || 0);
        if (bo.ok) smiles = tidySmiles(WB.molBlock(frame.atoms, bo, name || 'molecule'));
        if (!smiles) {
          say(`<h2>${L('读到了坐标，但推不出键', 'Coordinates read, but the bonds could not be inferred')}</h2>
            <p>${L(`文件里有 ${frame.atoms.length} 个原子。从坐标反推键级对金属配合物和不常见的价态常常不成功，所以这一页显示不了它。可以在计算工作台里直接打开这个文件：那里按坐标工作，不需要键级。`,
    `The file has ${frame.atoms.length} atoms. Inferring bond orders from coordinates often fails for metal complexes and unusual valences, so this page cannot show it. Open the file in the Workbench instead: it works from coordinates and needs no bond orders.`)}</p>
            <p><a class="mo-link" href="${up('workbench/index.html')}">${L('去计算工作台', 'Go to the Workbench')}${arrow}</a></p>`, 'bad');
          bindErr();
          return;
        }
      }
      if (!smiles) { say(`<h2>${L('这个文件里没读出分子', 'No molecule could be read from that file')}</h2><p>${L('认得 XYZ、PDB、MOL、SDF、CIF、POSCAR、Gaussian 和 ORCA 的输入，以及 ChemDraw 的 CDXML。', 'XYZ, PDB, MOL, SDF, CIF, POSCAR, Gaussian and ORCA inputs, and ChemDraw CDXML are recognised.')}</p>`, 'bad'); bindErr(); return; }
      box.value = smiles;
      showRead({ kind: 'file', others: [] }, false);
      show({ smiles, name: '', zh: '', cas: '', formula: '', cid: 0, inchikey: '', source: 'file', read: { kind: 'file', others: [] } }, ''); // 名字由 fill() 里的 nameIt 认
    } catch (e) {
      console.error('[molecule]', e);
      say(`<h2>${L('读不了这个文件', 'That file could not be read')}</h2><p>${L('读结构文件的模块没有载入，或者这个格式这里不认识。', 'The module that reads structure files did not load, or this format is not recognised here.')}</p>`, 'bad');
      bindErr();
    }
  }
  /** 画出来或读文件得到的结构：顺便用 InChIKey 去 PubChem 认一下名字（送出去的是散列值，不是结构）。 */
  async function lateName(inchikey) {
    const mine = M && M.id;
    const hit = await C.nameByKey(inchikey);
    if (!hit || hit.error || !M || M.id !== mine) return;
    M.name = hit.name; M.zh = hit.zh; M.cid = hit.cid; M.source = 'pubchem';
    keep({ smiles: M.smiles, name: M.name, zh: M.zh, q: '' });
    if (rdkit) guard('id', () => idCard(M, rdkit), '身份信息算不出来。', 'The identity could not be worked out.');
    nextCard(M, rdkit);
    learnCard(M, rdkit); // 名字有了，站内搜索那一条才能用名字去搜
  }

  // ── 事件 ──────────────────────────────────────────────────────────────
  form.addEventListener('submit', (e) => { e.preventDefault(); look(box.value); });
  root.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-q]:not([data-smiles])');
    if (chip) { look(chip.dataset.q); return; }
    const recent = e.target.closest('[data-smiles]');
    if (recent) { const r = saved.recent.find((x) => x.s === recent.dataset.smiles); if (r) { box.value = r.q || r.s; look(r.q || r.s); } return; }
    const swap = e.target.closest('[data-as]');
    if (swap) { look(box.value, { as: swap.dataset.as }); return; }
    const cp = e.target.closest('[data-copy]');
    if (cp) {
      const text = document.getElementById(cp.dataset.copy)?.textContent || '';
      W()?.copyWithStatus ? W().copyWithStatus(text, { button: cp, copiedLabel: L('已复制', 'Copied'), errorLabel: L('复制失败', 'Copy failed'), announceSuccess: L('已复制到剪贴板', 'Copied to clipboard'), announceError: L('复制失败，请手动选中复制。', 'Copy failed. Please select and copy manually.'), delay: 1500 })
        : navigator.clipboard?.writeText(text);
      return;
    }
    if (e.target.closest('#mo-retry')) { look(box.value); return; }
    if (e.target.closest('#mo-forget')) { saved = C.migrate(null); save(); paintRecent(); box.focus(); return; }
    if (e.target.closest('#mo-lucky')) {
      const pool = C.names().entries.filter((x) => x.smiles && !x.extra && x.zh);
      const pick = pool[Math.floor(Math.random() * pool.length)];
      look(en ? pick.en : pick.zh);
    }
  });
  box.addEventListener('input', () => { if (!busy) showRead(C.looksLike(box.value), false); });
  // 画结构：画完填回输入框并直接查
  const drawBtn = $('#mo-draw');
  if (window.MolAstriaSketch) {
    // 眼前这个分子先画进画板，改一处就行；它是按名字查的时候，输入框里没有 SMILES
    drawBtn.addEventListener('click', () => window.MolAstriaSketch.open(box, M && box.value.trim() === M.q ? M.smiles : undefined));
    box.addEventListener('change', () => { // 画板写进来的才当 SMILES 读，自己打的名字不算
      if (!box.value || box.value !== box.dataset.smiles) return;
      delete box.dataset.smiles;
      look(box.value, { as: 'smiles', from: 'draw' });
    });
  } else drawBtn.hidden = true;
  // 读文件：按钮、拖进来、粘贴
  const fileSlot = $('#mo-filebox');
  if (W()?.fileBox) {
    fileSlot.append(W().fileBox({
      accept: '.xyz,.mol,.sdf,.pdb,.cif,.poscar,.vasp,.gjf,.com,.inp,.cdxml,chemical/*,text/plain',
      title: L('读一个结构文件', 'Open a structure file'),
      hint: L('XYZ、MOL、SDF、PDB、CIF、POSCAR、Gaussian、ORCA、CDXML', 'XYZ, MOL, SDF, PDB, CIF, POSCAR, Gaussian, ORCA, CDXML'),
      paste: false,
      maxSize: 8e6,
      btnClass: 'mo-way',
      rowClass: 'mo-file-row',
      onText: (text, name, why) => { if (why === 'big') { say(`<p>${L('文件太大（这里最多 8 MB）。', 'That file is too large (8 MB at most here).')}</p>`, 'bad'); bindErr(); return; } if (text) readFile(text, name); },
    }));
  }
  const dropHint = $('#mo-drop');
  let dragDepth = 0;
  addEventListener('dragenter', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { dragDepth++; dropHint.hidden = false; } });
  addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; dropHint.hidden = true; } });
  addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  addEventListener('drop', async (e) => {
    const file = e.dataTransfer?.files?.[0];
    dragDepth = 0; dropHint.hidden = true;
    if (!file) return;
    e.preventDefault();
    if (file.size > 8e6) { say(`<p>${L('文件太大（这里最多 8 MB）。', 'That file is too large (8 MB at most here).')}</p>`, 'bad'); bindErr(); return; }
    readFile(await file.text(), file.name);
  });
  // 从别的页面回来（往返缓存）：存档可能变了
  addEventListener('pageshow', (ev) => { if (ev.persisted) { saved = C.migrate(stored()); paintRecent(); } });

  // ── 开场 ──────────────────────────────────────────────────────────────
  paintRecent();
  const from = C.readAddress(location.search);
  if (from.q) { box.value = from.q; look(from.q); }
  else if (from.smiles) { box.value = from.smiles; look(from.smiles, { as: 'smiles' }); }
  else showRead(null, false);
  window.MOLASTRIA_MOLECULE_READY = true;
})();
