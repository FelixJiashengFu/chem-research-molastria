'use strict';
// 谱图馆页面：把 sp-data.js、十一个 sp-m-*.js（91 种方法）、sp-atlas.js（速查表）、sp-refs.js（文献）画出来。
// 图由 sp-figs.js（实测、计算、示意）和 sp-gens.js / sp-gens2.js（交互演示）给出“视图”，这里只负责装进页面、滚到跟前再画。
// 内容文字自带中英两版（translate="no"），index.html 里的固定文字走 i18n。写法照 nmr/nmr.js。
(() => {
  const D = window.MOLASTRIA_SPECTRA, K = window.MOLASTRIA_SPECTRA_KIT, V = window.MOLASTRIA_SPECTRA_VIEWS;
  const M = window.MOLASTRIA_SPECTRA_MODELS, TABLES = window.MOLASTRIA_SPECTRA_TABLES, MS = window.MOLASTRIA_SPECTRA_MS;
  if (!D || !K || !V) { document.body.classList.remove('js-render'); return; }
  const { en, lang, esc, tx, L, rich, chem } = K;
  const $ = (s, r = document) => r.querySelector(s);
  const C = (html, tag = 'span', cls = '') => `<${tag}${cls ? ` class="${cls}"` : ''} translate="no" lang="${lang}">${html}</${tag}>`;
  const T = (t) => rich(tx(t));
  const ext = '<i class="ico-ext" aria-hidden="true"></i>';

  // ── 同源脚本按需载入（去重、缓存 Promise，兼容 file:// 与桌面 CSP） ──────
  const scriptCache = new Map();
  function loadScript(file, ready) {
    if (ready && ready()) return Promise.resolve();
    if (scriptCache.has(file)) return scriptCache.get(file);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = file;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { scriptCache.delete(file); reject(new Error(`Failed to load ${file}`)); };
      (document.head || document.documentElement).appendChild(s);
    });
    scriptCache.set(file, p);
    return p;
  }

  const famById = Object.fromEntries(D.families.map((f) => [f.id, f]));
  const genKind = {}; for (const [k, list] of Object.entries(D.genKinds)) for (const g of list) genKind[g] = k;
  const figKey = (f) => (f.gen ? 'gen' : Object.keys(D.figKinds).find((k) => f[k] != null));
  const kindOf = (f) => f.kind || (f.gen ? genKind[f.gen] : D.figKinds[figKey(f)]) || 'sketch';
  const kindTag = (k) => `<span class="sp-kind" data-kind="${k}" translate="no" lang="${lang}">${esc(tx(D.kinds[k]))}</span>`;

  const fullById = {};
  const syncFull = () => { for (const m of window.MOLASTRIA_SPECTRA_METHODS || []) fullById[m.id] = m; };
  syncFull();
  const rawIndex = window.MOLASTRIA_SPECTRA_INDEX || (window.MOLASTRIA_SPECTRA_METHODS || []).map((m) => ({
    id: m.id, fam: m.fam, file: `sp-m-${m.fam}.js`, core: m.core, abbr: m.abbr, name: m.name, one: m.one,
    figKinds: [...new Set((m.figs || []).map(kindOf))], figCount: (m.figs || []).length, table: m.table, tells: m.tells,
  }));
  const order = D.families.flatMap((f) => rawIndex.filter((m) => m.fam === f.id));
  const byId = Object.fromEntries(order.map((m) => [m.id, m]));
  let refById = {};
  const mLink = (id) => (byId[id] ? `<a class="sp-chip" href="#m-${id}" translate="no" lang="${lang}">${esc(byId[id].abbr || tx(byId[id].name))}</a>` : '');
  const surname = (a) => a.trim().replace(/ et al\..*/, '').split(' ').pop();
  const shortRef = (r) => { const list = r.authors.replace(/,? et al\..*/, '').split(/,\s*|;\s*| and /).filter(Boolean), many = list.length > 2 || /et al/.test(r.authors); return `${surname(list[0])}${many ? ' et al.' : list.length === 2 ? ` & ${surname(list[1])}` : ''} ${r.year}`; };
  const cite = (ids) => (ids?.length ? `<p class="fs-cite">${ids.filter((id) => refById[id]).map((id) => `<a href="#ref-${id}" data-ref="${id}" translate="no">${esc(shortRef(refById[id]))}</a>`).join(' · ')}</p>` : '');
  const href = (h) => (h.startsWith('#') || /^https?:/.test(h) ? h : `../${h}`);

  // ── 图：先放一个空壳，滚到跟前再按需载入依赖并画图 ─────────────────────
  const GEN_BUNDLES = [
    ['sp-gens.js', 'isotope resolve envelope adducts polymer tof breakdown bars analyzers crossSections peptide elements decay14c depth rovib overtones rotational atrDepth twoD beer jablonski decay kinetics tauc nmr1h epr deer mossbauer'],
    ['sp-gens2.js', 'hydrogen flame icplines cv rde nyquist titration vandeemter resolution ritable gcms lcms suppression sec chiral tlc gcxgc tga dsc dma tpd pxrd fourier1d xrf moseley exafs saxs eels dls gamma chn bet itc spr'],
    ['sp-gens3.js', 'ctf eds ewave strips nmr2d karplus p31 sanger helix gel hdx tacticity zimm visc auc melt'],
    ['sp-practice.js', 'prLines pr2d'],
  ];
  const genFile = {};
  for (const [file, names] of GEN_BUNDLES) for (const n of names.split(' ')) genFile[n] = file;
  const GEN_MEAS = new Set(['breakdown', 'ritable', 'gcms', 'lcms']);
  const GEN_ATLAS = new Set(['analyzers', 'flame', 'icplines', 'xrf', 'moseley', 'eds']);

  let refsReady = false, atlasReady = false, practiceReady = false, measReady = false;
  const ensureRefs = () => loadScript('sp-refs.js', () => !!window.MOLASTRIA_SPECTRA_REFS).then(() => { if (!refsReady && window.MOLASTRIA_SPECTRA_REFS) { refsReady = true; initRefs(); } });
  const ensureAtlas = () => loadScript('sp-atlas.js', () => !!window.MOLASTRIA_SPECTRA_ATLAS).then(() => { if (!atlasReady && window.MOLASTRIA_SPECTRA_ATLAS) { atlasReady = true; initAtlas(); } });
  const ensureMeasured = () => loadScript('sp-measured.js', () => !!window.MOLASTRIA_SPECTRA_MEASURED).then(() => { if (!measReady && window.MOLASTRIA_SPECTRA_MEASURED) { measReady = true; initMeasured(); } });
  const ensurePractice = () => loadScript('sp-practice.js', () => !!window.MOLASTRIA_SPECTRA_PRACTICE).then(() => { if (!practiceReady && window.MOLASTRIA_SPECTRA_PRACTICE) { practiceReady = true; initPractice(); } });
  const ensureMethodFile = (file, id) => loadScript(file, () => { syncFull(); return !!fullById[id]; }).then(() => syncFull());

  const FIGS = [];
  function figHtml(f, title) {
    FIGS.push(f);
    const k = kindOf(f), t = title || f.title;
    return `<figure class="sp-fig" data-kind="${k}" data-fig="${FIGS.length - 1}"><header class="sp-fig-h">${kindTag(k)}${t ? C(T(t), 'b') : ''}</header><div class="sp-view"><p class="sp-wait">${L('滚到这里时开始画……', 'Drawn when scrolled into view…')}</p></div>${f.cap ? `<figcaption translate="no" lang="${lang}">${T(f.cap)}</figcaption>` : ''}</figure>`;
  }
  function figDeps(f) {
    const deps = [];
    if (f.gen) {
      if (!window.MOLASTRIA_SPECTRA_GENS?.[f.gen]) {
        const file = genFile[f.gen];
        if (file === 'sp-gens3.js') {
          deps.push(loadScript('sp-macro.js', () => !!window.MOLASTRIA_SPECTRA_MACRO).then(() => loadScript('sp-gens3.js', () => !!window.MOLASTRIA_SPECTRA_GENS?.[f.gen])));
        } else if (file) {
          deps.push(loadScript(file, () => !!window.MOLASTRIA_SPECTRA_GENS?.[f.gen]));
        }
      }
      if (f.gen === 'epr') { syncFull(); if (!fullById.epr) deps.push(ensureMethodFile('sp-m-mag.js', 'epr')); }
      if (GEN_MEAS.has(f.gen) && !window.MOLASTRIA_SPECTRA_MEASURED) deps.push(ensureMeasured());
      if (GEN_ATLAS.has(f.gen) && !window.MOLASTRIA_SPECTRA_ATLAS) deps.push(ensureAtlas());
    } else {
      const key = figKey(f);
      if ((key === 'ms' || key === 'msseries' || key === 'xy') && !window.MOLASTRIA_SPECTRA_MEASURED) deps.push(ensureMeasured());
    }
    return deps;
  }
  function mountFig(el) {
    if (el.dataset.done) return;
    el.dataset.done = '1';
    const f = FIGS[+el.dataset.fig], host = $('.sp-view', el);
    host.setAttribute('translate', 'no'); host.lang = lang;
    const drawNow = () => {
      try {
        const key = figKey(f), G = window.MOLASTRIA_SPECTRA_GENS || {}, view = f.gen ? G[f.gen](f.args || {}) : V[key](f);
        K.mount(host, view);
        if (view.pick) host.insertAdjacentHTML('beforeend', `<p class="sp-hint">${L('这张图可以点选或用键盘查看：点击峰，或聚焦谱图后用左右方向键切换峰、按回车或空格看详情。', 'This figure is interactive: click a peak, or focus the plot and use Left/Right Arrow keys with Enter or Space for peak details.')}</p>`);
      } catch (err) { host.innerHTML = `<p class="sp-wait">${L('这张图没能画出来：', 'This figure could not be drawn: ')}${esc(err.message || err)}</p>`; }
    };
    const deps = figDeps(f);
    if (!deps.length) { drawNow(); return; }
    host.innerHTML = `<p class="sp-wait">${L('正在载入谱图数据……', 'Loading figure data…')}</p>`;
    Promise.all(deps).then(drawNow, (err) => { host.innerHTML = `<p class="sp-wait">${L('这张图没能画出来：', 'This figure could not be drawn: ')}${esc(err.message || err)}</p>`; });
  }
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) { io.unobserve(e.target); mountFig(e.target); } }, { rootMargin: '500px 0px' }) : null;
  const arm = (root) => { for (const el of root.querySelectorAll('.sp-fig:not([data-done])')) { if (io) io.observe(el); else mountFig(el); } };

  // ── 首屏 ──────────────────────────────────────────────────────────────
  $('#sp-question').innerHTML = C(esc(tx(D.hero.question))) + (en ? '' : `<span class="fs-q-en" lang="en" translate="no">${esc(D.hero.question.en)}</span>`);
  $('#sp-lead').innerHTML = C(T(D.hero.lead));
  $('#sp-honest').innerHTML = C(T(D.hero.honesty));
  $('#sp-legend').innerHTML = Object.keys(D.kinds).map((k) => `<li>${kindTag(k)}${C(T(D.kindsLong[k]))}</li>`).join('');
  const provSum = $('#sp-provenance-summary');
  if (provSum) { provSum.lang = lang; provSum.textContent = L('数据来源说明与四种标注（实测 / 量化计算 / 由实测常数算出 / 示意）', 'Data provenance and the four source labels (Measured / Computed / From measured constants / Schematic)'); }
  const backCat = $('#sp-back-cat');
  if (backCat) { backCat.lang = lang; backCat.innerHTML = `<i class="ico-ext ico-up" aria-hidden="true"></i> ${esc(L('回到目录', 'Back to catalogue'))}`; }

  // ── 能量的尺子、按问题找方法 ──────────────────────────────────────────
  $('#sp-ladder-intro').innerHTML = C(T(D.ladder.intro));
  $('#sp-ladder-rest').innerHTML = C(T(D.ladder.rest));
  $('#sp-ladder-table').innerHTML = `<thead><tr>${[L('波段', 'Region'), L('能量和波长', 'Energy and wavelength'), L('推动的是什么', 'What it moves'), L('对应的方法', 'Methods')].map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody translate="no" lang="${lang}">${D.ladder.rows.map((r) => `<tr><th>${T(r.band)}</th><td>${T(r.range)}</td><td>${T(r.moves)}</td><td class="sp-chips">${r.methods.map(mLink).join('')}</td></tr>`).join('')}</tbody>`;
  $('#sp-q-grid').innerHTML = D.questions.map((q) => `<article class="sp-q"><h3>${C(T(q.q))}</h3><p class="sp-chips">${q.methods.map(mLink).join('')}</p>${C(T(q.note), 'p', 'sp-q-note')}</article>`).join('');

  // ── 方法目录 ──────────────────────────────────────────────────────────
  const coreCount = order.filter((m) => m.core).length;
  const initHash = (() => { try { return decodeURIComponent(location.hash.slice(1)); } catch { return ''; } })();
  const initTarget = initHash.startsWith('m-') ? byId[initHash.slice(2)] : null;
  let fam = initTarget && !initTarget.core ? '' : 'core', query = '', current = '';

  // 轻量中英词元规范化、英文词尾还原与化学同义词表
  // NFKC：正文写的是上标的 ¹H、¹³C，人打的是 1H、13C
  const normText = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[–—−]/g, '-').replace(/\s+/g, ' ').trim();
  const hasCJK = (s) => /[㐀-鿿]/.test(s);
  const stemEn = (w) => {
    if (w.length < 4 || hasCJK(w)) return w;
    if (w.endsWith('ical') && w.length >= 7) return w.slice(0, -4);
    if (w.endsWith('ation') && w.length >= 8) return w.slice(0, -5);
    if (w.endsWith('ity') && w.length >= 6) return w.slice(0, -3);
    if (w.endsWith('ing') && w.length >= 6) return w.slice(0, -3);
    if (w.endsWith('ic') && w.length >= 5) return w.slice(0, -2);
    if (w.endsWith('es') && w.length >= 5 && !/(?:ss|us|is)$/.test(w)) return w.slice(0, -2);
    if (w.endsWith('s') && w.length >= 5 && !/(?:ss|us|is|ms|ps|xs|ds|bs|ls|rs)$/.test(w)) return w.slice(0, -1);
    return w;
  };
  const extractTokens = (text) => {
    const out = new Set();
    for (const raw of text.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) || []) {
      out.add(raw);
      out.add(stemEn(raw));
      if (raw.includes('-')) {
        const joined = raw.replace(/-/g, '');
        out.add(joined); out.add(stemEn(joined));
        for (const p of raw.split('-')) { if (p) { out.add(p); out.add(stemEn(p)); } }
      }
    }
    return out;
  };
  const SYN_GROUPS = [
    ['chiral', 'chirality', 'enantiomer', '手性', '对映体'],
    ['ir', 'ftir', 'infrared', '红外'],
    ['nmr', 'nuclear magnetic', '核磁', '1h nmr', 'proton nmr', 'h nmr', 'hnmr', '氢谱', '1h 谱', '13c nmr', 'carbon nmr', 'c nmr', 'cnmr', '碳谱', '13c 谱'],
    ['ms', 'mass spec', 'mass spectrometry', '质谱'],
    ['uv', 'uv-vis', 'ultraviolet', '紫外'],
    ['epr', 'esr', '顺磁'],
    ['xrd', 'pxrd', 'scxrd', 'x-ray diffraction', '衍射'],
    ['xps', 'photoelectron', '光电子'],
    ['gc-ms', 'gcms', '气质'],
    ['lc-ms', 'lcms', '液质'],
  ];
  const SYN_PHRASES = SYN_GROUPS.flat().filter((s) => s.includes(' ')).sort((a, b) => b.length - a.length);
  const synByKey = new Map();
  for (const g of SYN_GROUPS) {
    const expanded = new Set();
    for (const term of g) {
      const nt = normText(term);
      expanded.add(nt);
      if (!hasCJK(nt) && !nt.includes(' ')) expanded.add(stemEn(nt));
    }
    for (const k of expanded) {
      const prev = synByKey.get(k);
      if (prev) for (const v of expanded) prev.add(v);
      else synByKey.set(k, new Set(expanded));
    }
  }
  const searchIndex = new Map(order.map((m) => {
    const tellsText = typeof m.tells === 'string' ? m.tells : (m.tells || []).map((t) => `${t.zh} ${t.en}`).join(' ');
    const text = normText(`${m.id} ${m.abbr || ''} ${m.name.zh} ${m.name.en} ${m.one.zh} ${m.one.en} ${famById[m.fam].name.zh} ${famById[m.fam].name.en} ${tellsText}`);
    return [m.id, { text, tokens: extractTokens(text) }];
  }));
  function parseQuery(raw) {
    let q = normText(raw);
    if (!q) return [];
    const clauses = [];
    for (const ph of SYN_PHRASES) {
      if (q.includes(ph)) {
        clauses.push(ph);
        q = q.split(ph).join(' ');
      }
    }
    for (const w of q.split(/[\s,，、;；]+/).filter(Boolean)) clauses.push(w);
    return clauses.map((c) => {
      const alts = new Set([c]);
      const st = stemEn(c);
      if (st !== c) alts.add(st);
      if (c.includes('-')) alts.add(c.replace(/-/g, ''));
      for (const k of [c, st]) {
        const g = synByKey.get(k);
        if (g) for (const v of g) alts.add(v);
      }
      return [...alts];
    });
  }
  function matchesMethod(m, clauses) {
    const idx = searchIndex.get(m.id);
    return clauses.every((alts) => alts.some((a) => {
      if (hasCJK(a) || a.includes(' ')) return idx.text.includes(a);
      if (idx.tokens.has(a)) return true;
      if (a.length >= 3) { for (const tok of idx.tokens) if (tok.startsWith(a)) return true; }
      return false;
    }));
  }

  // 搜索时把名字或缩写正好对上的方法排到前面（搜 NMR 先看到核磁共振本身，不是第 17 张卡片）
  const nameKeys = new Map(order.map((m) => [m.id, new Set([m.id, ...normText(m.abbr).split(/[^a-z0-9-]+/), normText(m.name.zh), normText(m.name.en)].filter(Boolean))]));
  const closeness = (m, clauses) => clauses.reduce((s, alts) => s + (nameKeys.get(m.id).has(alts[0]) ? 4 : alts.some((a) => nameKeys.get(m.id).has(a)) ? 3 : alts.some((a) => normText(`${m.name.zh} ${m.name.en}`).includes(a)) ? 1 : 0), m.core ? 0.5 : 0);

  const famBtn = (id, name, n) => `<button type="button" class="button" data-fam="${id}" aria-pressed="${fam === id}">${C(esc(name))} <span class="sp-n">${n}</span></button>`;
  $('#sp-fams').innerHTML = famBtn('core', L('常用', 'Core'), coreCount) + famBtn('', L('全部', 'All'), order.length) + D.families.map((f) => famBtn(f.id, tx(f.name), order.filter((m) => m.fam === f.id).length)).join('');
  function syncFamButtons() {
    for (const b of $('#sp-fams').querySelectorAll('button[data-fam]')) b.setAttribute('aria-pressed', String(b.dataset.fam === fam));
  }
  const preserveFocus = (container, fn, opts) => (
    window.MolAstriaWidgets?.preserveFocus
      ? window.MolAstriaWidgets.preserveFocus(container, fn, opts)
      : fn()
  );
  let peakAs = ''; // 查询是一个峰的位置时，下面的方法按红外或核磁列
  const expandFallbacks = ['#sp-grid a.sp-card', '#sp-fams button[data-fam=""]', '#sp-q'];
  function renderGrid(focusOpts) {
    syncFamButtons();
    const clauses = parseQuery(peakAs || query), searching = clauses.length > 0;
    const autoExpanded = searching && fam === 'core';
    const famFiltered = !!(fam && fam !== 'core' && famById[fam]);
    const base = autoExpanded || !fam ? order : fam === 'core' ? order.filter((m) => m.core) : order.filter((m) => m.fam === fam);
    const allMatches = searching ? order.filter((m) => matchesMethod(m, clauses)) : null;
    const list = !searching ? base : (autoExpanded || !fam) ? allMatches : allMatches.filter((m) => m.fam === fam);
    const otherCount = searching && famFiltered ? allMatches.length - list.length : 0;
    const hasNonCore = autoExpanded && list.some((m) => !m.core);
    const countEl = $('#sp-count');
    countEl.lang = lang;
    if (autoExpanded) {
      countEl.textContent = hasNonCore
        ? L(`显示 ${list.length} / ${order.length} 种方法 · 已自动扩展至全部 ${order.length} 种（含非常用）`, `${list.length} of ${order.length} methods · searched all ${order.length} (includes non-Core)`)
        : L(`显示 ${list.length} / ${order.length} 种方法 · 已搜索全部 ${order.length} 种`, `${list.length} of ${order.length} methods · searched all ${order.length}`);
    } else if (fam === 'core') {
      countEl.textContent = L(`显示 ${list.length} / ${order.length} 种方法（常用）`, `${list.length} of ${order.length} methods (Core)`);
    } else if (famFiltered) {
      const famName = tx(famById[fam].name);
      countEl.textContent = list.length > 0 && otherCount > 0
        ? L(`显示 ${list.length} / ${order.length} 种方法（${famName}） · 其他家族另有 ${otherCount} 种匹配`, `${list.length} of ${order.length} methods (${famName}) · ${otherCount} more in other families`)
        : L(`显示 ${list.length} / ${order.length} 种方法（${famName}）`, `${list.length} of ${order.length} methods (${famName})`);
    } else {
      countEl.textContent = L(`显示 ${list.length} / ${order.length} 种方法`, `${list.length} of ${order.length} methods`);
    }
    let groups = D.families.map((f) => [f, list.filter((m) => m.fam === f.id)]).filter(([, l]) => l.length);
    if (searching) {
      const near = new Map(list.map((m) => [m.id, closeness(m, clauses)]));
      groups = groups.map(([f, l]) => [f, l.map((m, i) => [m, i]).sort((a, b) => near.get(b[0].id) - near.get(a[0].id) || a[1] - b[1]).map(([m]) => m)]);
      groups = groups.map((g, i) => [g, i]).sort((a, b) => near.get(b[0][1][0].id) - near.get(a[0][1][0].id) || a[1] - b[1]).map(([g]) => g);
    }
    const crossFamEl = $('#sp-cross-fam');
    const gridEl = $('#sp-grid');
    const emptyHtml = otherCount > 0
      ? `<div class="sp-empty" translate="no" lang="${lang}"><p>${L(`${esc(tx(famById[fam].name))}中没有匹配。其他家族另有 ${otherCount} 种匹配。`, `No matches in ${esc(tx(famById[fam].name))}. ${otherCount} ${otherCount === 1 ? 'match' : 'matches'} in other families.`)}</p><div class="sp-empty-actions"><button type="button" class="button primary sp-expand-all" data-expand-all>${L(`搜索全部 ${order.length} 种方法`, `Search all ${order.length} methods`)}</button><button type="button" class="button sp-clear-filter" data-clear-filter>${L('清除筛选', 'Clear filter')}</button></div></div>`
      : `<div class="sp-empty" translate="no" lang="${lang}"><p>${L('没有符合的方法。换个词，或者清掉筛选。', 'No method matches. Try another word or clear the filter.')}</p><button type="button" class="button primary sp-clear-filter" data-clear-filter>${L('清除筛选', 'Clear filter')}</button></div>`;
    const activeEl = document.activeElement;
    const focusHost = (crossFamEl && activeEl && crossFamEl.contains?.(activeEl)) ? crossFamEl : gridEl;
    preserveFocus(focusHost, () => {
      if (crossFamEl) {
        if (groups.length && otherCount > 0) {
          crossFamEl.hidden = false;
          crossFamEl.lang = lang;
          crossFamEl.innerHTML = `<button type="button" class="button sp-expand-all" data-expand-all>${L(`显示全部 ${allMatches.length} 种`, `Show all ${allMatches.length}`)}</button>`;
        } else {
          crossFamEl.hidden = true;
          crossFamEl.innerHTML = '';
        }
      }
      gridEl.innerHTML = groups.length ? groups.map(([f, l]) => `<section class="sp-fam" data-fam="${f.id}"><header><h3>${C(esc(tx(f.name)))}</h3>${C(T(f.blurb), 'p')}</header><div class="sp-cards">${l.map((m) => {
        const kinds = m.figKinds || [...new Set((m.figs || []).map(kindOf))], figCount = m.figCount != null ? m.figCount : (m.figs || []).length, isOn = m.id === current;
        return `<a class="sp-card${isOn ? ' is-on' : ''}" href="#m-${m.id}" data-id="${m.id}"${isOn ? ' aria-current="true"' : ''}><span class="sp-abbr" translate="no">${esc(m.abbr || '')}</span><h4>${C(esc(tx(m.name)))}${m.core ? `<span class="sp-core">${L('常用', 'Core')}</span>` : ''}</h4>${C(T(m.one), 'p')}<span class="sp-card-k">${kinds.map(kindTag).join('')}<span class="sp-n">${L(`${figCount} 张图`, `${figCount} figure${figCount === 1 ? '' : 's'}`)}</span></span></a>`;
      }).join('')}</div></section>`).join('') : emptyHtml;
    }, { fallback: focusOpts?.fallback ?? expandFallbacks });
  }
  $('#sp-fams').addEventListener('click', (e) => { const b = e.target.closest('button[data-fam]'); if (!b) return; fam = b.dataset.fam; renderGrid(); });
  $('#sp-q').addEventListener('input', (e) => { query = e.target.value; peakAs = ''; renderGrid(); renderPeaks(); });
  // 搜索框里写一个峰的位置（1715、7.26 ppm）：列出速查表里范围盖住它的行。只是候选，不是归属。
  const ensurePeaks = () => loadScript('sp-peaks.js', () => !!window.MOLASTRIA_PEAKS);
  let peakRows = null;
  async function renderPeaks() {
    const box = $('#sp-peaks'), q = query;
    if (!/^\s*(?:[δνdv]\s*)?[=:]?\s*\d/i.test(q)) { box.hidden = true; box.innerHTML = ''; return; }
    try { await Promise.all([ensurePeaks(), ensureAtlas()]); } catch { return; }
    if (q !== query || !window.MOLASTRIA_PEAKS || !window.MOLASTRIA_SPECTRA_ATLAS) return;
    const P = window.MOLASTRIA_PEAKS, peak = P.parse(q);
    peakRows = peakRows || P.compile(window.MOLASTRIA_SPECTRA_ATLAS.TABLES);
    const rows = P.find(peakRows, peak);
    if (!peak) { box.hidden = true; box.innerHTML = ''; return; }
    peakAs = peak.kind === 'ir' ? 'ir' : 'nmr'; renderGrid();
    const unit = peak.kind === 'ir' ? 'cm⁻¹' : 'ppm', table = peak.kind === 'ir' ? 't-ir-groups' : 't-nmr-shifts';
    const nuc = { h: '¹H', c: '¹³C', s: L('溶剂', 'Solvent'), ir: L('红外', 'IR') };
    box.lang = lang; box.hidden = false;
    box.innerHTML = `<h3>${L(`${peak.value} ${unit} 附近可能是`, `Near ${peak.value} ${unit}, candidates`)}</h3>`
      + (rows.length ? `<ul>${rows.map((r) => `<li><span>${nuc[r[2]]}</span><b>${esc(lang === 'en' ? r[4] : r[3])}</b><em>${esc(r[5])} ${unit}</em></li>`).join('')}</ul>` : `<p>${L('速查表里没有范围盖住这个位置的基团。', 'No group in the reference table covers this position.')}</p>`)
      + `<p>${L('按典型范围列出，窄的在前。共轭、氢键、溶剂都会让峰移动，要和别的峰一起看才能归属。', 'Listed by typical range, narrowest first. Conjugation, hydrogen bonding and solvent all shift peaks, so assign it together with the rest of the spectrum.')} <a href="#${table}">${L('看整张表', 'Open the full table')}</a></p>`;
  }
  const isDesktopSplit = () => matchMedia('(min-width: 960px)').matches;
  const focusReader = (el) => { if (!el) return; try { el.focus({ preventScroll: true }); } catch { /* ignore */ } };
  const expandAllFamilies = (originEl) => {
    const host = originEl?.closest?.('#sp-cross-fam, #sp-grid') || $('#sp-grid');
    preserveFocus(host, () => {
      fam = '';
      renderGrid({ fallback: expandFallbacks });
    }, { fallback: expandFallbacks });
  };
  const crossFamHost = $('#sp-cross-fam');
  if (crossFamHost) {
    crossFamHost.addEventListener('click', (e) => {
      const expandBtn = e.target.closest('[data-expand-all]');
      if (!expandBtn) return;
      expandAllFamilies(expandBtn);
    });
  }
  $('#sp-grid').addEventListener('click', (e) => {
    const expandBtn = e.target.closest('[data-expand-all]');
    if (expandBtn) {
      expandAllFamilies(expandBtn);
      return;
    }
    const clearBtn = e.target.closest('[data-clear-filter]');
    if (clearBtn) {
      query = '';
      const qInput = $('#sp-q');
      if (qInput) qInput.value = '';
      fam = '';
      renderGrid({ fallback: ['#sp-q'] });
      if (qInput) qInput.focus();
      return;
    }
    const card = e.target.closest('a.sp-card[data-id]');
    if (!card || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (e.button != null && e.button !== 0)) return;
    e.preventDefault();
    const id = card.dataset.id;
    const nextHash = `#m-${id}`;
    const isSameHash = location.hash === nextHash;
    if (showMethod(id, true)) {
      const desktop = isDesktopSplit();
      try {
        if (!desktop && !isSameHash) history.pushState(null, '', nextHash);
        else history.replaceState(null, '', nextHash);
      } catch { /* ignore */ }
      const reader = $('#sp-reader');
      if (desktop) {
        const r = reader.getBoundingClientRect();
        if (r.top < 0 || r.top > window.innerHeight * 0.75) scrollTo(reader);
      } else {
        scrollTo(reader);
        focusReader(reader);
      }
    }
  });
  function ensureMethodVisible(target) {
    if (!target) return;
    let changed = false;
    const clauses = parseQuery(query);
    if (clauses.length > 0 && !matchesMethod(target, clauses)) {
      query = '';
      const qInput = $('#sp-q');
      if (qInput) qInput.value = '';
      changed = true;
    }
    const remainingClauses = parseQuery(query);
    const autoExpanded = remainingClauses.length > 0 && fam === 'core';
    if (!autoExpanded && ((fam === 'core' && !target.core) || (fam && fam !== 'core' && target.fam !== fam))) {
      fam = '';
      changed = true;
    }
    if (changed) renderGrid();
  }
  const onChipClick = (e) => {
    const chip = e.target.closest('a.sp-chip[href^="#m-"]');
    if (!chip || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (e.button != null && e.button !== 0)) return;
    const chipHref = chip.getAttribute('href');
    if (location.hash !== chipHref) return;
    e.preventDefault();
    const id = chipHref.slice(3), target = byId[id];
    ensureMethodVisible(target);
    if (showMethod(id, true)) {
      const reader = $('#sp-reader');
      scrollTo(reader);
      if (!isDesktopSplit()) focusReader(reader);
    }
  };
  $('#sp-ladder').addEventListener('click', onChipClick);
  $('#sp-questions').addEventListener('click', onChipClick);
  renderGrid();

  // ── 方法详解 ──────────────────────────────────────────────────────────
  const block = (title, html) => (html ? `<section class="sp-sec"><h4>${title}</h4>${html}</section>` : '');
  const paras = (list) => (list || []).map((p) => C(T(p), 'p')).join('');
  const items = (list, tag = 'ul') => (list?.length ? `<${tag} translate="no" lang="${lang}">${list.map((p) => `<li>${T(p)}</li>`).join('')}</${tag}>` : '');
  function scrollGridToActive(instant = false) {
    const grid = $('#sp-grid');
    if (!grid || grid.scrollHeight <= grid.clientHeight + 1) return;
    const card = $('.sp-card.is-on', grid);
    if (!card) return;
    const gr = grid.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    if (!gr.height || !cr.height) return;
    if (cr.top >= gr.top - 1 && cr.bottom <= gr.bottom + 1) return;
    const cardTopInContent = grid.scrollTop + (cr.top - gr.top);
    const pad = Math.max(0, (grid.clientHeight - cr.height) / 2);
    const maxScroll = Math.max(0, grid.scrollHeight - grid.clientHeight);
    const targetTop = Math.max(0, Math.min(maxScroll, cardTopInContent - pad));
    const still = instant || matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still || typeof grid.scrollTo !== 'function') grid.scrollTop = targetTop;
    else grid.scrollTo({ top: targetTop, behavior: 'smooth' });
  }
  let methodSeq = 0;
  function renderMethod(m, seq, record) {
    const meta = byId[m.id], i = order.indexOf(meta), prev = order[i - 1], next = order[i + 1], f = famById[m.fam];
    const ATLAS = window.MOLASTRIA_SPECTRA_ATLAS;
    const table = m.table && ATLAS ? ATLAS.TABLES.find((t) => t.id === m.table) : null;
    const tableChip = (t) => `<a class="sp-chip" href="#t-${t.id}">${L('速查表：', 'Table: ')}${C(esc(tx(t.title)))}</a>`;
    const needTable = !!(m.table && !table);
    const nav = `<nav class="sp-pn" aria-label="${L('前后的方法', 'Previous and next method')}">${prev ? `<a class="button" href="#m-${prev.id}"><i class="ico-ext ico-left" aria-hidden="true"></i> ${C(esc(prev.abbr || tx(prev.name)))}</a>` : '<span></span>'}<a class="button" href="#sp-methods">${L('回到目录', 'Back to the catalogue')}</a>${next ? `<a class="button" href="#m-${next.id}">${C(esc(next.abbr || tx(next.name)))} <i class="ico-ext ico-right" aria-hidden="true"></i></a>` : '<span></span>'}</nav>`;
    const hasRefs = !!window.MOLASTRIA_SPECTRA_REFS;
    $('#sp-method').innerHTML = `<header class="sp-m-h"><p class="sp-m-fam">${C(esc(tx(f.name)))}${m.core ? ` · <span class="sp-core">${L('常用', 'Core')}</span>` : ''}</p><h3 id="sp-m-title"><span class="sp-abbr" translate="no">${esc(m.abbr || '')}</span>${C(esc(tx(m.name)))}${en ? '' : `<span class="sp-m-en" lang="en" translate="no">${esc(m.name.en)}</span>`}</h3>${C(T(m.one), 'p', 'lead')}</header>
      ${(m.figs || []).length ? `<section class="sp-sec sp-figs"><h4>${L('谱图', 'Spectra')}</h4>${m.figs.map((fg) => figHtml(fg)).join('')}</section>` : ''}
      <div class="sp-cols"><div>${block(L('原理', 'How it works'), paras(m.how))}${block(L('坐标轴', 'The axes'), paras([m.axes]))}${block(L('怎样读谱', 'How to read it'), items(m.read, 'ol'))}</div>
      <div>${block(L('能回答什么', 'What it tells you'), items(m.tells))}${block(L('样品', 'Sample'), paras([m.sample]))}${block(L('关键数字', 'Key numbers'), m.nums?.length ? `<dl class="sp-nums" translate="no" lang="${lang}">${m.nums.map(([a, b]) => `<div><dt>${T(a)}</dt><dd>${T(b)}</dd></div>`).join('')}</dl>` : '')}${block(L('常见的坑', 'Pitfalls'), items(m.traps))}</div></div>
      ${table || needTable || m.see?.length ? `<section class="sp-sec sp-see"><h4>${L('接着看', 'See also')}</h4><p class="sp-chips">${table ? tableChip(table) : needTable ? '<span id="sp-m-table-slot"></span>' : ''}${(m.see || []).map(([h, t]) => `<a class="sp-chip" href="${esc(href(h))}">${C(T(t))}${h.startsWith('#') ? '' : ` ${ext}`}</a>`).join('')}</p></section>` : ''}
      ${m.refs?.length ? `<section class="sp-sec" id="sp-m-refs-slot"><h4>${L('文献', 'References')}</h4>${hasRefs ? cite(m.refs) : `<p class="sp-wait">${L('正在载入文献……', 'Loading references…')}</p>`}</section>` : ''}${nav}`;
    arm($('#sp-method'));
    if (needTable) {
      ensureAtlas().then(() => {
        if (seq !== methodSeq) return;
        const t = window.MOLASTRIA_SPECTRA_ATLAS?.TABLES.find((x) => x.id === m.table);
        const slot = document.getElementById('sp-m-table-slot');
        if (t && slot) slot.outerHTML = tableChip(t);
      }).catch(() => {});
    }
    if (m.refs?.length && !hasRefs) {
      ensureRefs().then(() => {
        if (seq !== methodSeq) return;
        const slot = document.getElementById('sp-m-refs-slot');
        if (slot) slot.innerHTML = `<h4>${L('文献', 'References')}</h4>${cite(m.refs)}`;
      }).catch(() => {});
    }
    if (record) { try { window.MolAstriaActivity && window.MolAstriaActivity('read'); } catch { /* 记不上不要紧 */ } }
  }
  function showMethod(id, record, instant = false) {
    const meta = byId[id];
    if (!meta) return false;
    current = id;
    const seq = ++methodSeq;
    for (const a of document.querySelectorAll('.sp-card')) {
      const on = a.dataset.id === id;
      a.classList.toggle('is-on', on);
      if (on) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    }
    scrollGridToActive(instant);
    syncFull();
    if (fullById[id]) {
      renderMethod(fullById[id], seq, record);
      return true;
    }
    const f = famById[meta.fam];
    $('#sp-method').innerHTML = `<header class="sp-m-h"><p class="sp-m-fam">${C(esc(tx(f.name)))}${meta.core ? ` · <span class="sp-core">${L('常用', 'Core')}</span>` : ''}</p><h3 id="sp-m-title"><span class="sp-abbr" translate="no">${esc(meta.abbr || '')}</span>${C(esc(tx(meta.name)))}${en ? '' : `<span class="sp-m-en" lang="en" translate="no">${esc(meta.name.en)}</span>`}</h3>${C(T(meta.one), 'p', 'lead')}</header><p class="sp-wait">${L('正在载入方法详解……', 'Loading method details…')}</p>`;
    ensureMethodFile(meta.file, id).then(() => {
      if (seq !== methodSeq) return;
      if (fullById[id]) renderMethod(fullById[id], seq, record);
    }, (err) => {
      if (seq === methodSeq) $('#sp-method').innerHTML = `<p class="sp-wait">${L('方法详解没能载入：', 'Could not load method details: ')}${esc(err.message || err)}</p>`;
    });
    return true;
  }

  // ── 联合解谱 ──────────────────────────────────────────────────────────
  // a step whose computed spectrum is not in sp-computed.js is left out rather than drawn as an empty frame
  const COMPUTED = window.MOLASTRIA_SPECTRA_COMPUTED || { vib: {}, uv: {} };
  const hasData = (st) => !st.fig || (!(st.fig.vib && !COMPUTED.vib[st.fig.vib]) && !(st.fig.uv && !COMPUTED.uv[st.fig.uv]));
  let caseId = D.cases[0].id;
  let caseTablist;
  function renderCase() {
    const c = D.cases.find((x) => x.id === caseId) || D.cases[0];
    $('#sp-case-tabs').innerHTML = D.cases.map((x) => `<button type="button" class="fs-tab" role="tab" id="case-${x.id}" data-case="${x.id}" aria-selected="${x.id === c.id}" tabindex="${x.id === c.id ? '0' : '-1'}" aria-controls="sp-case-panel"><b translate="no">${esc(x.formula)}</b>${C(esc(tx(x.name)))}</button>`).join('');
    $('#sp-case-panel').innerHTML = `<div class="fs-panel sp-case" role="tabpanel" aria-labelledby="case-${c.id}">${C(T(c.intro), 'p', 'lead')}<ol class="sp-steps">${c.steps.filter(hasData).map((s, i) => `<li><div class="sp-step-t"><span class="sp-step-n">${i + 1}</span>${mLink(s.method)}${C(T(s.text), 'p')}</div>${s.fig ? figHtml({ ...s.fig, kind: s.kind || s.fig.kind }) : ''}</li>`).join('')}</ol></div>`;
    arm($('#sp-case-panel'));
    caseTablist?.sync();
  }
  $('#sp-case-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-case]'); if (!b) return; caseId = b.dataset.case; renderCase(); });
  caseTablist = window.MolAstriaA11y?.bindTablist($('#sp-case-tabs'), { onSelect: (b) => { if (!b?.dataset.case) return; caseId = b.dataset.case; renderCase(); } });
  renderCase();

  // ── 练习题（sp-practice.js）：题目和数据在上，提示和解析折叠在下面 ─────────
  let prId = '', prTablist;
  const prTable = (t) => `<div class="sp-scroll"><table class="sp-table" translate="no" lang="${lang}"><thead><tr>${t.cols.map((c) => `<th>${T(c)}</th>`).join('')}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((c, i) => (i ? `<td>${T(c)}</td>` : `<th>${T(c)}</th>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
  const prStruct = (PR, k, cap) => {
    if (!PR.svg[k]) return '';
    const capId = `sp-pr-struct-${k}-cap`;
    const svgA11y = window.MolAstriaWidgets?.svgA11y;
    const svg = svgA11y
      ? svgA11y(PR.svg[k], { labelledBy: capId })
      : PR.svg[k].replace(/<svg\b/i, `<svg role="img" aria-labelledby="${esc(capId)}"`);
    return `<figure class="sp-struct">${svg}<figcaption id="${esc(capId)}" translate="no" lang="${lang}">${T(cap)}</figcaption></figure>`;
  };
  const bold = (s) => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  const prNmrium = (p) => {
    const figs = p.figs.map((f, i) => [f, i]).filter(([f]) => f.gen === 'prLines');
    if (!figs.length) return '';
    return `<p class="sp-chips sp-pr-nmrium" translate="no" lang="${lang}"><span class="muted">${L('在 NMRium 里处理（按峰位重画的谱，不是实测）：', 'Process in NMRium (redrawn from the peak positions, not measured):')}</span>${figs.map(([f, i]) => `<a class="sp-chip" data-nmrium="${esc(p.id)}-${i}" href="../nmr/nmrium/index.html#practice=${esc(p.id)}-${i}">${C(T(f.title))} ${ext}</a>`).join('')}<a class="sp-chip" href="../nmr/nmrium/index.html">${L('处理自己的数据', 'Process your own data')} ${ext}</a></p>`;
  };
  function renderPractice() {
    const PR = window.MOLASTRIA_SPECTRA_PRACTICE;
    if (!PR) return;
    const p = PR.problems.find((x) => x.id === prId) || PR.problems[0];
    prId = p.id;
    $('#sp-pr-tabs').innerHTML = PR.problems.map((x) => `<button type="button" class="fs-tab" role="tab" id="pr-${x.id}" data-pr="${x.id}" aria-selected="${x.id === p.id}" tabindex="${x.id === p.id ? '0' : '-1'}" aria-controls="sp-pr-panel"><b translate="no">${L(`第 ${x.no} 题`, `Problem ${x.no}`)}</b>${C(esc(x.formula === '?' ? tx(x.name) : `${x.formula} · ${tx(x.name)}`))}</button>`).join('');
    $('#sp-pr-panel').innerHTML = `<div class="fs-panel sp-pr" role="tabpanel" aria-labelledby="pr-${p.id}">
      <section class="sp-pr-ask"><h3>${L('题目', 'Problem')}</h3><ul translate="no" lang="${lang}">${p.ask.map((a) => `<li>${T(a)}${en ? '' : `<span class="sp-pr-orig" lang="en">${rich(a.en)}</span>`}</li>`).join('')}</ul>
        <dl class="sp-nums sp-pr-data" translate="no" lang="${lang}">${p.data.map(([a, b]) => `<div><dt>${T(a)}</dt><dd>${T(b)}</dd></div>`).join('')}</dl></section>
      ${p.figs.map((f) => figHtml(f)).join('')}
      ${prNmrium(p)}
      <details class="fs-notes sp-pr-more"><summary>${L(`提示（${p.hints.length} 条）`, `Hints (${p.hints.length})`)}</summary><ol translate="no" lang="${lang}">${p.hints.map((h) => `<li>${T(h)}</li>`).join('')}</ol></details>
      <details class="fs-notes sp-pr-more sp-pr-sol"><summary>${L('解析', 'Solution')}</summary>
        <ol class="sp-steps">${p.steps.map((s, i) => `<li><div class="sp-step-t"><span class="sp-step-n">${i + 1}</span><p translate="no" lang="${lang}">${bold(T(s))}</p></div></li>`).join('')}</ol>
        <div class="sp-pr-structs">${prStruct(PR, p.struct, p.structCap)}${p.struct2 ? prStruct(PR, p.struct2, p.struct2Cap) : ''}</div>
        <h4>${L('归属', 'Assignment')}</h4>${prTable(p.table)}${p.table2 ? prTable(p.table2) : ''}${p.tableNote ? C(T(p.tableNote), 'p', 'muted') : ''}
        <p class="sp-pr-answer"><strong>${L('答案', 'Answer')}</strong>${C(T(p.answer))}</p>
        ${C(T(p.check), 'p', 'muted')}
        ${p.see?.length ? `<p class="sp-chips">${p.see.map(([h, t]) => `<a class="sp-chip" href="${esc(href(h))}">${C(T(t))}${h.startsWith('#') ? '' : ` ${ext}`}</a>`).join('')}</p>` : ''}
      </details></div>`;
    arm($('#sp-pr-panel'));
    $('.sp-pr-sol', $('#sp-pr-panel')).addEventListener('toggle', (e) => { if (e.target.open) { try { window.MolAstriaActivity && window.MolAstriaActivity('practice'); } catch { /* 记不上不要紧 */ } } });
    prTablist?.sync();
  }
  function initPractice() {
    const PR = window.MOLASTRIA_SPECTRA_PRACTICE;
    if (!PR) return;
    if (!prId) prId = PR.problems[0].id;
    $('#sp-practice-intro').innerHTML = C(T(PR.intro));
    $('#sp-practice-source').innerHTML = C(T(PR.source));
    $('#sp-pr-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-pr]'); if (!b) return; prId = b.dataset.pr; renderPractice(); });
    prTablist = window.MolAstriaA11y?.bindTablist($('#sp-pr-tabs'), { onSelect: (b) => { if (!b?.dataset.pr) return; prId = b.dataset.pr; renderPractice(); } });
    renderPractice();
  }
  if (window.MOLASTRIA_SPECTRA_PRACTICE) { practiceReady = true; initPractice(); }

  // ── 动手实验台 ────────────────────────────────────────────────────────
  $('#sp-lab-list').innerHTML = D.labs.map((l, i) => `<article class="fs-demo sp-lab" id="lab-${l.id}" aria-labelledby="lab-${l.id}-h"><header><p class="fs-demo-n">${L(`实验台 ${i + 1}`, `Bench ${i + 1}`)}</p><h3 id="lab-${l.id}-h">${C(esc(tx(l.title)))}</h3>${C(T(l.intro), 'p', 'muted')}</header>${figHtml(l.fig)}</article>`).join('');
  arm($('#sp-lab-list'));

  // ── 速查表 ────────────────────────────────────────────────────────────
  const cell = (c) => (c == null ? '' : T(c));
  function tableRows(t) {
    const ATLAS = window.MOLASTRIA_SPECTRA_ATLAS;
    if (!t.compute) return t.rows;
    if (t.compute === 'losses') return t.rows.map(([f, note]) => [chem(f), String(Math.round(M.monoMass(f))), M.monoMass(f).toFixed(4), note]);
    if (t.compute === 'isotopes') return t.els.map((e) => [e, TABLES.isotopes[e].i.filter((x) => x[2] > 0).map(([A, m, ab]) => `${A}${e}: ${m.toFixed(5)} (${(100 * ab).toFixed(ab < 0.001 ? 4 : 2)})`).join(' · ')]);
    if (t.compute === 'adducts') return Object.entries(t.rows).map(([k, note]) => { const fn = M.ADDUCTS[k], off = fn(0), sl = fn(1) - off; return [k.replace('2+', '²⁺').replace(/\+(•?)$/, '⁺$1').replace(/-$/, '⁻'), `${sl === 1 ? 'M' : `${+sl.toFixed(2)} M`} ${off >= 0 ? '+' : '−'} ${Math.abs(off).toFixed(4)}`, note]; });
    if (t.compute === 'analyzers') return ATLAS.ANALYZERS.map((z) => [z.name, `${K.num(z.R[0], 0)} – ${K.num(z.R[1], 0)}`, z.acc, z.range, z.note]);
    if (t.compute === 'residues') return Object.entries(t.names).map(([k, n]) => [n, k, M.RESIDUE[k].toFixed(5)]);
    if (t.compute === 'xlines') return Object.entries(ATLAS.XLINES).sort((a, b) => a[1].Z - b[1].Z).map(([e, z]) => [e, String(z.Z), ...[z.ka, z.kb, z.la, z.lb].map((v) => (v ? v.toFixed(3) : '–'))]);
    if (t.compute === 'alines') return Object.entries(ATLAS.ALINES).map(([e, z]) => [`${e} · ${tx(z.name)}`, z.color || '–', [(z.flame || []).join(', '), z.bands ? `${L('谱带', 'bands')} ${z.bands.map((b) => b.join('–')).join(', ')}` : ''].filter(Boolean).join('; ') || '–', (z.icp || []).map(([nm, st]) => `${st} ${nm.toFixed(3)}`).join(', ') || '–']);
    return [];
  }
  const tableHtml = (t) => `<div class="sp-scroll"><table class="sp-table" translate="no" lang="${lang}"><thead><tr>${t.cols.map((c) => `<th>${cell(c)}</th>`).join('')}</tr></thead><tbody>${tableRows(t).map((r) => `<tr>${r.map((c, i) => (i ? `<td>${cell(c)}</td>` : `<th>${cell(c)}</th>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
  const fillTable = (d) => { const ATLAS = window.MOLASTRIA_SPECTRA_ATLAS, body = $('.sp-atlas-body', d); if (ATLAS && body && !body.firstChild) body.innerHTML = tableHtml(ATLAS.TABLES.find((t) => `t-${t.id}` === d.id)); };
  function initAtlas() {
    const ATLAS = window.MOLASTRIA_SPECTRA_ATLAS;
    if (!ATLAS) return;
    $('#sp-atlas-list').innerHTML = ATLAS.TABLES.map((t) => `<details class="sp-atlas-item" id="t-${t.id}"><summary>${C(esc(tx(t.title)), 'b')}<span class="sp-n">${C(esc(tx(famById[t.fam].name)))}${t.compute && !['analyzers', 'alines', 'xlines'].includes(t.compute) ? ` · ${L('现算', 'computed live')}` : ''}</span></summary>${C(T(t.note), 'p', 'muted')}<div class="sp-atlas-body"></div></details>`).join('');
    for (const d of document.querySelectorAll('.sp-atlas-item')) d.addEventListener('toggle', () => { if (d.open) fillTable(d); });
  }
  if (window.MOLASTRIA_SPECTRA_ATLAS) { atlasReady = true; initAtlas(); }

  // ── 数据来源 ──────────────────────────────────────────────────────────
  $('#sp-ledger-intro').innerHTML = C(T(D.ledger.intro));
  $('#sp-ledger-grid').innerHTML = D.ledger.items.map((it) => `<article class="fs-theory sp-ledger"><h3>${C(T(it.title))}</h3><p class="fs-theory-meta">${kindTag(it.kind)}</p>${C(T(it.text), 'p')}</article>`).join('');
  $('#sp-unverified').innerHTML = `<h3>${C(T(D.ledger.unverified.title))}</h3>${C(T(D.ledger.unverified.intro), 'p')}${items(D.ledger.unverified.items)}`;
  function initMeasured() {
    const MEAS = window.MOLASTRIA_SPECTRA_MEASURED;
    if (!MEAS) return;
    const src = MEAS.sources.massbank;
    const sum = $('.sp-records summary');
    if (sum) sum.textContent = L(`${Object.keys(MEAS.ms).length} 张实测质谱的记录清单（MassBank，${src.date} 的版本）`, `The ${Object.keys(MEAS.ms).length} measured mass spectra, record by record (MassBank, version of ${src.date})`);
    $('#sp-records').innerHTML = `<thead><tr>${[L('化合物', 'Compound'), L('分子式', 'Formula'), L('仪器与类型', 'Instrument and type'), L('记录', 'Record'), L('作者', 'Authors'), L('许可证', 'Licence')].map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody translate="no">${Object.entries(MEAS.ms).map(([id, r]) => `<tr><th>${esc(MS.msName(id))}</th><td>${chem(r.formula)}</td><td>${esc(r.inst || '')}${r.type ? ` · ${esc(r.type)}` : ''}${r.ce ? ` · CE ${esc(r.ce)}` : ''}</td><td><a href="${esc(src.record + r.acc)}" target="_blank" rel="noopener noreferrer">${esc(r.acc)}</a></td><td>${esc(r.authors)}</td><td>${esc(r.lic)}</td></tr>`).join('')}</tbody>`;
  }
  if (window.MOLASTRIA_SPECTRA_MEASURED) { measReady = true; initMeasured(); }
  const recDetails = $('.sp-records');
  if (recDetails) recDetails.addEventListener('toggle', () => { if (recDetails.open && !measReady) ensureMeasured(); });

  // ── 文献 ──────────────────────────────────────────────────────────────
  const areaSel = $('#sp-lib-area'), sortSel = $('#sp-lib-sort'), areaName = (a) => (famById[a] ? tx(famById[a].name) : L('量化计算方法', 'Computational methods'));
  let libRefs = [];
  function renderRefs() {
    const REFS = window.MOLASTRIA_SPECTRA_REFS;
    if (!REFS) return;
    const a = areaSel.value, desc = sortSel.value === 'year-desc';
    const list = REFS.refs.filter((r) => !a || r.area === a).sort((x, y) => (desc ? y.year - x.year : x.year - y.year) || x.id.localeCompare(y.id));
    libRefs = list;
    if (window.MolAstriaCite && !document.getElementById('sp-cite')) { const cb = window.MolAstriaCite.bar(() => libRefs.map((r) => window.MolAstriaCite.fromRef(r)), { name: 'molastria-spectra', label: en ? 'Export these references' : '导出这些文献' }); cb.id = 'sp-cite'; $('#sp-lib-count').after(cb); }
    $('#sp-lib-count').textContent = en ? `${list.length} of ${REFS.refs.length}` : `显示 ${list.length} / ${REFS.refs.length} 篇`;
    $('#sp-refs').innerHTML = list.map((r) => `<li class="fs-ref" id="ref-${r.id}"><span translate="no">${esc(r.authors)} (${r.year}). <span class="fs-ref-title">${esc(r.title)}</span>. <i>${esc(r.journal)}</i>${r.vol ? ` ${esc(r.vol)}` : ''}${r.pages ? `, ${esc(r.pages)}` : ''}.</span>
      <div class="fs-ref-meta"><span translate="no" lang="${lang}">${esc(areaName(r.area))}</span>${r.doi ? `<a href="https://doi.org/${esc(r.doi)}" target="_blank" rel="noopener noreferrer" translate="no">doi:${esc(r.doi)} ${ext}</a>` : ''}</div></li>`).join('');
  }
  function initRefs() {
    const REFS = window.MOLASTRIA_SPECTRA_REFS;
    if (!REFS) return;
    refById = Object.fromEntries(REFS.refs.map((r) => [r.id, r]));
    areaSel.insertAdjacentHTML('beforeend', [...D.families.map((f) => f.id), 'calc'].filter((a) => REFS.refs.some((r) => r.area === a)).map((a) => `<option value="${a}" translate="no" lang="${lang}">${esc(areaName(a))}</option>`).join(''));
    $('#sp-lib-intro').innerHTML = L(`共 ${REFS.refs.length} 篇：各种方法的原始论文、综述和标准教材里引用最多的工作。每篇的题目、年份、卷期按 DOI 在 OpenAlex 核对（核对日期 ${REFS.checked}）；没能核对上的列在“数据来源与核对”里。`, `${REFS.refs.length} entries: the original papers, reviews and most-cited works for each method. Title, year and volume were checked by DOI against OpenAlex (checked ${REFS.checked}); anything that could not be confirmed is listed under “Data sources and checks”.`);
    renderRefs();
  }
  areaSel.addEventListener('change', () => (refsReady ? renderRefs() : ensureRefs().then(renderRefs)));
  sortSel.addEventListener('change', () => (refsReady ? renderRefs() : ensureRefs().then(renderRefs)));
  if (window.MOLASTRIA_SPECTRA_REFS) { refsReady = true; initRefs(); }

  // ── 折叠区按视野懒加载（提前 500px 触发） ─────────────────────────────
  const lazySections = [
    ['sp-practice', () => !practiceReady, ensurePractice],
    ['sp-atlas', () => !atlasReady, ensureAtlas],
    ['sp-ledger', () => !measReady, ensureMeasured],
    ['sp-library', () => !refsReady, ensureRefs],
  ];
  if ('IntersectionObserver' in window) {
    const secIo = new IntersectionObserver((list) => {
      for (const e of list) {
        if (!e.isIntersecting) continue;
        secIo.unobserve(e.target);
        const item = lazySections.find(([id]) => id === e.target.id);
        if (item && item[1]()) item[2]().catch(() => {});
      }
    }, { rootMargin: '500px 0px' });
    for (const [id, need] of lazySections) {
      const el = document.getElementById(id);
      if (el && need()) secIo.observe(el);
    }
  }

  // ── 地址里的 #… ───────────────────────────────────────────────────────
  const scrollTo = (el, instant = false) => { if (!el) return; const still = instant || matchMedia('(prefers-reduced-motion: reduce)').matches; el.scrollIntoView({ behavior: still ? 'instant' : 'smooth', block: 'start' }); };
  function scheduleScroll(el, initial = false, after = null) {
    if (!el) return;
    if (!initial) {
      setTimeout(() => { scrollTo(el); after?.(); }, 60);
      return;
    }
    let userMoved = false;
    const markMoved = () => { userMoved = true; };
    for (const ev of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(ev, markMoved, { once: true, passive: true });
    let ranAfter = false;
    const place = () => {
      if (userMoved) return;
      scrollTo(el, true);
      if (!ranAfter) { ranAfter = true; after?.(); }
    };
    requestAnimationFrame(() => requestAnimationFrame(place));
    const ready = window.ChemI18n?.ready;
    if (ready && typeof ready.then === 'function') {
      ready.then(() => requestAnimationFrame(place));
    }
    const onLoad = () => requestAnimationFrame(() => {
      if (userMoved) return;
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.top > window.innerHeight * 0.5) place();
    });
    if (document.readyState === 'complete') setTimeout(onLoad, 60);
    else window.addEventListener('load', onLoad, { once: true });
  }
  function openFromHash(record, initial = false) {
    let h = '';
    try { h = decodeURIComponent(location.hash.slice(1)); } catch { return; } // 地址里有坏掉的 %
    if (h.startsWith('m-')) {
      const id = h.slice(2), target = byId[id];
      ensureMethodVisible(target);
      if (showMethod(id, record, initial)) scheduleScroll($('#sp-reader'), initial, () => scrollGridToActive(initial));
      return;
    }
    if (h.startsWith('t-')) {
      const openTable = () => { const d = document.getElementById(h); if (d) { d.open = true; fillTable(d); scheduleScroll(d, initial); } };
      if (atlasReady) openTable(); else ensureAtlas().then(openTable).catch(() => {});
      return;
    }
    if (h.startsWith('case-')) { if (D.cases.some((c) => `case-${c.id}` === h)) { caseId = h.slice(5); renderCase(); scheduleScroll($('#sp-cases'), initial); } return; }
    if (h.startsWith('pr-')) {
      const openPr = () => { const PR = window.MOLASTRIA_SPECTRA_PRACTICE, found = PR && PR.problems.find((p) => `pr-${p.id}` === h || `pr-${p.no}` === h); if (found) { prId = found.id; renderPractice(); scheduleScroll($('#sp-practice'), initial); } };
      if (practiceReady) openPr(); else ensurePractice().then(openPr).catch(() => {});
      return;
    }
    if (h.startsWith('ref-')) {
      const openRef = () => {
        if (!document.getElementById(h)) { areaSel.value = ''; renderRefs(); }
        const el = document.getElementById(h);
        if (el) scheduleScroll(el, initial, () => { el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2400); });
      };
      if (refsReady) openRef(); else ensureRefs().then(openRef).catch(() => {});
      return;
    }
    if (h.startsWith('lab-')) {
      const el = document.getElementById(h);
      if (el) {
        for (const fg of el.querySelectorAll('.sp-fig:not([data-done])')) { if (io) io.unobserve(fg); mountFig(fg); }
        scheduleScroll(el, initial);
      }
      return;
    }
    if (h === 'sp-ledger' && !measReady) ensureMeasured().catch(() => {});
    else if (h === 'sp-atlas' && !atlasReady) ensureAtlas().catch(() => {});
    else if (h === 'sp-practice' && !practiceReady) ensurePractice().catch(() => {});
    else if (h === 'sp-library' && !refsReady) ensureRefs().catch(() => {});
    if (h) { const el = document.getElementById(h); if (el) scheduleScroll(el, initial); }
  }
  let fromPop = false;
  window.addEventListener('popstate', () => {
    fromPop = true;
    if (!location.hash && current !== 'ir') showMethod('ir', false);
    else openFromHash(false);
    setTimeout(() => { fromPop = false; }, 0);
  });
  window.addEventListener('hashchange', () => {
    if (fromPop) { fromPop = false; return; }
    openFromHash(true);
  });
  if (!/^#m-/.test(location.hash) || !byId[location.hash.slice(3)]) showMethod('ir', false, true);
  document.body.classList.remove('js-render');
  openFromHash(false, true);
})();
