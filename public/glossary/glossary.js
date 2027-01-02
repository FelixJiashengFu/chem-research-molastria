/* 名词解释（/glossary/）：边打边搜（中文、英文、缩写、拼音都行）、按领域和首字母浏览，#t-<词> 直接打开并标亮一个词，#f-<领域> 打开一个领域。
   词在 glossary-data.js，搜索和排序在 glossary-core.js。“加入复习卡片”写进复习卡片栏目自己的存档（molastria-review，用 review-core.js 的 addMine，
   编号固定所以不会重复）；“在章节正文里标出”是 gloss.js 的开关（molastria-gloss）。文字自带中英两版，整块标 translate="no"，英文页上不出现中文。 */
(() => {
  'use strict';
  const C = window.MOLASTRIA_GLOSSARY_CORE, R = window.MOLASTRIA_REVIEW_CORE, root = document.getElementById('glossary');
  if (!C || !root) return;
  const en = document.documentElement.lang === 'en', k = en ? 1 : 0;
  const L = (zh, e) => (en ? e : zh);
  if (en) document.title = 'Glossary · Computational chemistry terms, one plain sentence each · MolAstria';

  function render(G) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (s, el = root) => el.querySelector(s);
  const get = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const put = (key, v) => { try { if (v === null) localStorage.removeItem(key); else localStorage.setItem(key, v); return true; } catch { return false; } };
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ix = C.index(G), all = [...ix.terms].sort(C.collate(en)), name = (t) => (en ? t.en : t.zh);
  const fieldName = Object.fromEntries(ix.fields.map((f) => [f.id, en ? f.en : f.zh]));
  const arrow = '<i class="ico-ext ico-right" aria-hidden="true"></i>';
  const MORE = 40; // 搜索结果一次显示几个

  // ── 复习卡片 ────────────────────────────────────────────────────────────
  const deck = () => (R ? R.migrate(get(R.STORE_KEY)) : null);
  const inDeck = () => new Set((deck()?.mine || []).filter((m) => m.id.startsWith('gloss-')).map((m) => m.id.slice(6)));
  let cards = inDeck();
  const cardHTML = (t) => (!R ? '' : cards.has(t.id) ? `<a class="gy-act is-in" href="../review/index.html">${L('已在复习卡片里', 'In your flashcards')} ${arrow}</a>` : `<button type="button" class="gy-act" data-card="${t.id}">${L('加入复习卡片', 'Add to flashcards')}</button>`);

  const sym = (s) => C.symbol(s).map(([t, w]) => (w ? `<${w}>${esc(t)}</${w}>` : esc(t))).join('');

  // ── 一个词 ──────────────────────────────────────────────────────────────
  function entry(t, H = 4) { // 标题的级别：按字母看时在字母（h3）下面，搜索结果里直接是 h3
    const ch = ix.chapters[t.c], ab = C.abbrs(t, en);
    const su = [t.s && `<span>${L('符号', 'Symbol')} <b>${sym(t.s)}</b></span>`, t.u && `<span>${L('单位', 'Unit')} <b>${sym(t.u)}</b></span>`].filter(Boolean).join('');
    return `<article class="gy-t" id="t-${t.id}" tabindex="-1" aria-labelledby="h-${t.id}">
      <header><h${H} class="gy-n" id="h-${t.id}"><a href="#t-${t.id}">${esc(name(t))}</a></h${H}>${en || t.en === t.zh ? '' : `<p class="gy-en" lang="en">${esc(t.en)}</p>`}${ab.length ? `<p class="gy-ab">${ab.map((a) => `<abbr>${esc(a)}</abbr>`).join(' ')}</p>` : ''}</header>
      <div class="gy-b"><p class="gy-d">${esc(t.d[k])}</p><p class="gy-m">${esc(t.m[k])}</p>${su ? `<p class="gy-s">${su}</p>` : ''}
        <p class="gy-r"><span>${L('相关', 'Related')}</span>${t.r.map((r) => `<a href="#t-${r}">${esc(name(ix.byId.get(r)))}</a>`).join('')}</p>
        <p class="gy-a">${ch ? `<a class="gy-c" href="../${esc(t.c)}"><span>${L('讲它的一章', 'Explained in')}</span><b>${esc(ch[k])}</b><small>${esc(ch[k + 2])}</small>${arrow}</a>` : ''}${cardHTML(t)}</p></div></article>`;
  }

  // ── 骨架 ────────────────────────────────────────────────────────────────
  root.lang = en ? 'en' : 'zh-CN';
  const LETTERS = [...(all.some((t) => C.initial(t, en) === '#') ? ['#'] : []), ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  const letter = (c) => (c === '#' ? '0–9' : c), anchor = (c) => `gy-${c === '#' ? '0' : c}`;
  root.innerHTML = `
    <header class="gy-mast">
      <p class="gy-eyebrow">MOLASTRIA · GLOSSARY</p>
      <h1>${L('名词解释', 'Glossary')}</h1>
      <p class="gy-lead">${L(`读到不认识的词，先在这里看一句话的意思，再决定要不要读讲它的那一章。共 ${all.length} 个词，每个都配一个例子、一个数字，或一处常见的误解。`, `When a word stops you, read what it means in one sentence, then decide whether to open the chapter that explains it. There are ${all.length} terms, each with an example, a number or a common misunderstanding.`)}</p>
    </header>
    <div class="gy-cols">
      <aside class="gy-side" aria-label="${L('查找和筛选', 'Find and filter')}">
        <form class="gy-find" role="search" onsubmit="return false"><label for="gy-q">${L('搜一个词', 'Search for a term')}</label>
          <div class="gy-box"><input type="search" id="gy-q" autocomplete="off" autocapitalize="off" spellcheck="false" aria-describedby="gy-tip" aria-controls="gy-list" aria-keyshortcuts="Control+/ Meta+/" placeholder="${L('例如 重组能、SCF', 'e.g. basis set, SCF')}"><button type="button" id="gy-clear" aria-label="${L('清空', 'Clear')}" hidden></button></div>
          <p id="gy-tip">${L('中文、英文、缩写、拼音都能搜；按 <kbd>Ctrl/⌘+/</kbd> 聚焦。', 'Names and abbreviations, in English or Chinese. Press <kbd>Ctrl/⌘+/</kbd> to focus.')}</p></form>
        <div class="gy-fields" role="group" aria-label="${L('按领域看', 'Browse by field')}"><p class="gy-h">${L('领域', 'Fields')}</p>
          ${[['', L('全部', 'All'), all.length], ...ix.fields.map((f) => [f.id, en ? f.en : f.zh, f.n])].map(([id, t, n]) => `<button type="button" data-f="${id}" aria-pressed="${id === ''}"><span>${esc(t)}</span><small>${n}</small></button>`).join('')}</div>
        <div class="gy-picks"><label><span>${L('领域', 'Field')}</span><select id="gy-f">${[['', L('全部', 'All'), all.length], ...ix.fields.map((f) => [f.id, en ? f.en : f.zh, f.n])].map(([id, t, n]) => `<option value="${id}">${esc(t)}${L('（', ' (')}${n}${L('）', ')')}</option>`).join('')}</select></label>
          <label><span>${L('拼音首字母', 'First letter')}</span><select id="gy-to"></select></label></div>
        <nav class="gy-az" aria-label="${L('按拼音首字母跳转', 'Jump to a letter')}"><p class="gy-h">${L('拼音首字母', 'First letter')}</p>${LETTERS.map((c) => `<a href="#${anchor(c)}" data-az="${c}">${letter(c)}</a>`).join('')}</nav>
        <label class="gy-switch"><input type="checkbox" role="switch" id="gy-on"${get(C.KEY) === 'off' ? '' : ' checked'}><span><b>${L('在章节正文里标出这些词', 'Mark these terms in the chapters')}</b><small>${L('第一次出现时画一条虚线，点一下就看到解释。', 'A dotted line at the first appearance; click it for the meaning.')}</small></span></label>
      </aside>
      <section class="gy-main" aria-label="${L('词条', 'Entries')}"><h2 class="gy-count"><span id="gy-count"></span></h2><div id="gy-none" hidden></div><div id="gy-list"></div><button type="button" class="gy-morebtn" id="gy-more" hidden></button></section>
    </div>
    <p class="sr-only" role="status" aria-live="polite" id="gy-say"></p>`;

  const list = $('#gy-list'), count = $('#gy-count'), q = $('#gy-q'), none = $('#gy-none'), more = $('#gy-more'), say = $('#gy-say');
  let field = '', shown = [], left = [], job = 0, warmed = 0, warmJob = 0;

  // ── 画列表：先画看得见的，其余空闲时补上；要跳到后面时 flush() 一次补完 ───────────
  const group = (c, l) => `<div class="gy-g" id="${anchor(c)}" role="group" aria-label="${letter(c)}" tabindex="-1"><h3 class="gy-l">${letter(c)}</h3>${l.map((t) => entry(t)).join('')}</div>`;
  const html = (x) => { const d = document.createElement('div'); d.innerHTML = x; return d.childNodes; };
  const idle = window.requestIdleCallback || ((f) => setTimeout(() => f({ timeRemaining: () => 8 }), 30));
  function warmStep(d) {
    warmJob = 0;
    if (warmed >= ix.terms.length) return;
    do warmed = C.warm(ix, warmed, 60); while (warmed < ix.terms.length && d.timeRemaining() > 8);
    if (warmed < ix.terms.length) warmJob = idle(warmStep);
  }
  function step(d) {
    job = 0;
    if (!left.length) { if (warmed < ix.terms.length && !warmJob) warmJob = idle(warmStep); return; }
    do list.append(...html(left.shift())); while (left.length && d.timeRemaining() > 12);
    if (left.length) job = idle(step);
    else if (warmed < ix.terms.length && !warmJob) warmJob = idle(warmStep);
  }
  const flush = () => { if (left.length) list.append(...html(left.splice(0).join(''))); };
  function browse() {
    shown = field ? all.filter((t) => t.f === field) : all;
    const by = new Map();
    for (const t of shown) { const c = C.initial(t, en); if (!by.has(c)) by.set(c, []); by.get(c).push(t); }
    left = [...by].map(([c, l]) => group(c, l));
    let head = 0; const first = [];
    while (left.length && head < 14) { first.push(left.shift()); head = first.join('').split('<article').length; }
    list.innerHTML = first.join('');
    if (left.length && !job) job = idle(step);
    else if (!left.length && warmed < ix.terms.length && !warmJob) warmJob = idle(warmStep);
    count.textContent = field ? L(`${fieldName[field]}：${shown.length} 个词`, `${fieldName[field]}: ${shown.length} terms`) : L(`全部 ${shown.length} 个词，按拼音排`, `All ${shown.length} terms, from A to Z`);
    for (const a of root.querySelectorAll('[data-az]')) { const has = by.has(a.dataset.az); a.toggleAttribute('data-none', !has); if (has) a.removeAttribute('aria-disabled'); else a.setAttribute('aria-disabled', 'true'); }
    $('#gy-to').innerHTML = `<option value="">${L('全部', 'Any')}</option>${LETTERS.filter((c) => by.has(c)).map((c) => `<option value="${c}">${letter(c)}${L('（', ' (')}${by.get(c).length}${L('）', ')')}</option>`).join('')}`;
    none.hidden = true; more.hidden = true;
  }
  function find(text) {
    left = [];
    const hits = C.search(ix, text, en).filter((t) => !field || t.f === field);
    shown = hits;
    list.innerHTML = hits.slice(0, MORE).map((t) => entry(t, 3)).join('');
    const inField = field ? L(`（只看${fieldName[field]}）`, ` in ${fieldName[field]}`) : '';
    count.textContent = hits.length ? L(`找到 ${hits.length} 个词${inField}`, `${hits.length} ${hits.length === 1 ? 'term' : 'terms'} found${inField}`) : L(`没有找到“${text}”${inField}`, `Nothing found for “${text}”${inField}`);
    more.hidden = hits.length <= MORE; more.textContent = L(`再显示 ${hits.length - MORE} 个`, `Show ${hits.length - MORE} more`);
    none.hidden = !!hits.length;
    if (!hits.length) {
      const near = C.suggest(ix, text), out = field ? C.search(ix, text, en).length : 0;
      none.innerHTML = `${near.length ? `<p>${L('是不是想找：', 'Did you mean: ')}${near.map((t) => `<a href="#t-${t.id}">${esc(name(t))}</a>`).join(L('、', ', '))}</p>` : ''}${out ? `<p><button type="button" data-f="">${L(`在全部领域里找（${out} 个）`, `Look in all fields (${out})`)}</button></p>` : ''}
        <p><button type="button" id="gy-site">${L('改在全站搜索章节、演示和工具', 'Search the whole site for chapters, demos and tools')}</button></p>`;
    }
    for (const a of root.querySelectorAll('[data-az]')) a.removeAttribute('data-none');
  }
  const text = () => q.value.trim();
  let telling = 0;
  function draw() {
    $('#gy-clear').hidden = !q.value; root.classList.toggle('is-search', !!text()); if (text()) find(text()); else browse();
    clearTimeout(telling); telling = setTimeout(() => { say.textContent = count.textContent; }, 500); // 停下来再念一遍有几个词，不是每打一个字念一遍
  }
  function setField(f) {
    field = f;
    for (const b of root.querySelectorAll('.gy-fields [data-f]')) b.setAttribute('aria-pressed', String(b.dataset.f === f));
    $('#gy-f').value = f;
    draw();
  }

  // ── 打开一个词 ───────────────────────────────────────────────────────────
  function goto(id, { focus = true } = {}) {
    const t = ix.byId.get(id);
    if (!t) return false;
    if (!document.getElementById(`t-${id}`)) { flush(); if (!document.getElementById(`t-${id}`)) { q.value = ''; field = ''; setField(''); flush(); } }
    const el = document.getElementById(`t-${id}`);
    for (const o of root.querySelectorAll('.is-target')) o.classList.remove('is-target');
    el.classList.add('is-target');
    // 屏幕外的词条先按估计的高度占位（content-visibility），滚一次之后位置才准，所以下一帧再对一次
    const go = () => el.scrollIntoView({ block: 'start' });
    go(); requestAnimationFrame(() => { go(); requestAnimationFrame(go); });
    if (focus) el.focus({ preventScroll: true });
    return true;
  }
  function jump(c, focus) {
    if (text()) { q.value = ''; draw(); }
    flush();
    const g = document.getElementById(anchor(c));
    if (!g) return;
    const go = () => g.scrollIntoView({ block: 'start' });
    go(); requestAnimationFrame(() => { go(); requestAnimationFrame(go); });
    if (focus) g.focus({ preventScroll: true });
  }
  function fromHash() {
    let h = location.hash.slice(1);
    try { h = decodeURIComponent(h); } catch { /* 地址写坏了：当作没有这个词 */ }
    if (h.startsWith('t-')) return goto(h.slice(2));
    if (h.startsWith('f-') && fieldName[h.slice(2)]) { q.value = ''; setField(h.slice(2)); return true; }
    return false;
  }

  let wait = 0;
  q.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(draw, 70); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && q.value) { e.preventDefault(); q.value = ''; draw(); }
    if (e.key === 'Enter') { clearTimeout(wait); draw(); const f = list.querySelector('.gy-t'); if (f && text()) { f.focus({ preventScroll: true }); f.scrollIntoView({ block: 'nearest' }); } }
  });
  $('#gy-clear').addEventListener('click', () => { q.value = ''; draw(); q.focus(); });
  $('#gy-f').addEventListener('change', (e) => setField(e.target.value));
  $('#gy-to').addEventListener('change', (e) => { if (e.target.value) jump(e.target.value, false); }); // 焦点留在下拉框上，用键盘挑字母时不会被带走
  $('#gy-on').addEventListener('change', (e) => {
    const on = e.target.checked, ok = put(C.KEY, on ? null : 'off');
    say.textContent = !ok ? L('浏览器不让保存这个设置。', 'The browser would not save this setting.') : on ? L('以后会在章节正文里标出这些词。', 'Terms will be marked in the chapters.') : L('章节正文里不再标出。', 'Terms will no longer be marked in the chapters.');
  });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button,a');
    if (!b) return;
    if (b.dataset.f !== undefined) { setField(b.dataset.f); if (!b.isConnected) q.focus(); return; }
    if (b.dataset.az) {
      e.preventDefault();
      if (!b.hasAttribute('data-none')) jump(b.dataset.az, true);
      return;
    }
    if (b.id === 'gy-more') { const n = MORE, at = shown[n]; list.append(...html(shown.slice(n).map((t) => entry(t, 3)).join(''))); more.hidden = true; document.getElementById(`t-${at.id}`)?.focus({ preventScroll: true }); return; }
    if (b.id === 'gy-site') { document.getElementById('cr-jump')?.click(); return; }
    if (b.dataset.card) {
      const t = ix.byId.get(b.dataset.card), s = deck(), { id, ...card } = C.flashcard(t, en);
      cards = new Set(s.mine.filter((m) => m.id.startsWith('gloss-')).map((m) => m.id.slice(6)));
      const added = cards.has(t.id) || !!R.addMine(s, card, { id });
      if (!added || !put(R.STORE_KEY, JSON.stringify(s))) { say.textContent = b.textContent = added ? L('浏览器不让保存', 'The browser would not save it') : L('自己的卡片已经满了', 'Your own deck is full'); return; }
      cards.add(t.id);
      const a = html(cardHTML(t))[0]; b.replaceWith(a); a.focus({ preventScroll: true });
      say.textContent = L(`“${t.zh}”已加入复习卡片`, `“${t.en}” added to your flashcards`);
      return;
    }
    const m = b.getAttribute('href')?.match(/^#t-([\w-]+)$/);
    if (m && b.hash === location.hash) { e.preventDefault(); goto(m[1]); } // 地址没变时浏览器不发 hashchange
  });
  addEventListener('hashchange', fromHash);
  addEventListener('storage', (e) => { if (e.key === C.KEY) $('#gy-on').checked = e.newValue !== 'off'; });
  // Ctrl+/ 或 ⌘+/ 跳到搜索框（经 shared-nav.js 的 MolAstriaShortcut，避开输入框、输入法和弹窗）
  window.MolAstriaShortcut?.bindSearch(() => { q.focus(); q.select(); });

  browse();
  fromHash();
  window.MOLASTRIA_GLOSSARY_READY = true;
  }

  // 按页面语言载入一份词条数据
  const fail = () => { root.innerHTML = `<p class="gy-lead">${L('词条没有载入，请刷新再试。', 'The glossary did not load. Please refresh the page.')}</p>`; };
  const start = () => { const G = window.MOLASTRIA_GLOSSARY; if (!G?.terms) { fail(); return; } try { render(G); } catch (err) { console.error('[glossary]', err); fail(); } };
  if (window.MOLASTRIA_GLOSSARY) start();
  else { const s = document.createElement('script'); s.src = `glossary-${en ? 'en' : 'zh'}.js`; s.onload = start; s.onerror = fail; document.head.append(s); }
})();
