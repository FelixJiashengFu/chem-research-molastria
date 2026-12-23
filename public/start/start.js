/* “从这里开始”（/start/）：先问想做什么，再给一条排好顺序的路线。路线在 start-paths.js（生成的），进度的算法在 start-core.js。
   地址 #path-<路线> 直接打开一条。点开一步就算走过，圆圈可以取消；各栏目里读过的章会自动打勾。存 molastria-start。
   文字自带中英两版，整块标 translate="no"。 */
(() => {
  'use strict';
  const C = window.MOLASTRIA_START_CORE, D = window.MOLASTRIA_START_PATHS, root = document.getElementById('start');
  if (!C || !D || !root) return;
  const en = document.documentElement.lang === 'en', k = en ? 1 : 0;
  if (en) document.title = 'Start Here · Choose a learning route by goal · MolAstria'; // 这一页的词典里没有标题
  const L = (zh, e) => (en ? e : zh);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (s, el = root) => el.querySelector(s);
  const up = (href) => `../${href}`;
  const read = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
  let state = C.migrate((() => { try { return localStorage.getItem(C.KEY); } catch { return null; } })());
  const save = () => { try { localStorage.setItem(C.KEY, JSON.stringify(state)); } catch { /* 存不了也不影响走 */ } };
  /** 记一步。先重新读存档：另一个标签页可能也打过勾，不能拿这一页打开时的那份盖掉。 */
  const note = (...a) => { const now = read(C.KEY); if (now) state = C.migrate(now); C.mark(state, ...a); save(); };
  const byId = new Map(D.paths.map((p) => [p.id, p]));
  const at = (p) => C.progress(p, state, read);
  const KIND = {
    chapter: L('读', 'Read'), method: L('读', 'Read'), handbook: L('读', 'Read'), section: L('逛', 'Browse'), news: L('读', 'Read'),
    tool: L('动手', 'Do'), demo: L('玩', 'Play'), game: L('玩', 'Play'),
  };
  const arrow = '<i class="ico-ext ico-right" aria-hidden="true"></i>';

  // ── 骨架 ──────────────────────────────────────────────────────────────
  root.lang = en ? 'en' : 'zh-CN';
  root.innerHTML = `
    <header class="sh-mast">
      <p class="sh-eyebrow">MOLASTRIA · START HERE</p>
      <h1>${L('你想先做哪一件事？', 'What do you want to do first?')}</h1>
      <p class="sh-lead">${L('站里有几百章讲解、几百个演示和一排工具，不必从头逛起。挑一件你眼下想做的事，照着顺序走就行。', 'There are hundreds of chapters, hundreds of demos and a row of tools here, and no need to browse them all. Pick what you want to do now and follow the steps in order.')}</p>
      <nav class="sh-doors" aria-label="${L('按想做的事进入', 'Enter by what you want to do')}">
        <a href="#sh-paths"><b>${L('学会一件事', 'Learn something')}</b><span>${L(`${D.paths.length} 条排好顺序的路线`, `${D.paths.length} routes, already in order`)}</span></a>
        <a href="${up('molecule/index.html')}"><b>${L('我有一个分子', 'I have a molecule')}</b><span>${L('写名字就行：看结构和性质，再决定算什么', 'Its name is enough: see it, then choose what to compute')}</span></a>
        <a href="${up('clinic/index.html')}"><b>${L('计算出错了', 'My calculation failed')}</b><span>${L('贴上报错，看原因和先改哪里', 'Paste the error: the cause, and what to change first')}</span></a>
        <a href="${up('news/index.html')}"><b>${L('看最近的进展', 'See what is new')}</b><span>${L('新论文的图解，写明还没做到的', 'New papers explained, limits included')}</span></a>
      </nav>
    </header>
    <section class="sh-resume" id="sh-resume" aria-labelledby="sh-resume-h" hidden></section>
    <section class="sh-paths" id="sh-paths" aria-labelledby="sh-paths-h" tabindex="-1">
      <div class="sh-bar"><h2 id="sh-paths-h">${L('学习路线', 'Learning routes')}</h2>
        <div class="sh-filter" role="group" aria-label="${L('按分组筛选', 'Filter by group')}">${[['', '全部', 'All'], ...D.groups].map(([id, z, e]) => `<button type="button" data-g="${id}" aria-pressed="${id === ''}">${L(z, e)}</button>`).join('')}</div></div>
      <div class="sh-list" id="sh-list"></div>
      <p class="sr-only" role="status" aria-live="polite" id="sh-status"></p>
    </section>
    <section class="sh-more" aria-labelledby="sh-more-h"><h2 id="sh-more-h">${L('没有你要的？', 'Not what you need?')}</h2>
      <ul>
        <li><button type="button" class="sh-link" id="sh-search">${L('搜一个词', 'Search for a word')}</button><span>${L('章节、演示和工具都能搜到，任何页面按 Ctrl / ⌘ + K', 'Chapters, demos and tools are all searchable; press Ctrl / ⌘ + K on any page')}</span></li>
        <li><a href="${up('learn/index.html')}">${L('让 AI 家教排一条', 'Have the AI tutor plan one')}</a><span>${L('先摸底，再按你会的和不会的画路线', 'It probes what you know and plans around it')}</span></li>
        <li><a href="${up('chat/index.html#r-study')}">${L('去讨论室问人', 'Ask people in the study room')}</a><span>${L('不用登录就能看，登录后发言', 'Read without an account, sign in to post')}</span></li>
      </ul></section>`;

  // ── 一条路线 ────────────────────────────────────────────────────────────
  const ring = (a) => { const r = 15, len = 2 * Math.PI * r; return `<svg class="sh-ring" viewBox="0 0 36 36" width="36" height="36" aria-hidden="true"><circle cx="18" cy="18" r="${r}"/>${a.done ? `<circle class="on" cx="18" cy="18" r="${r}" stroke-dasharray="${(len * a.done / a.total).toFixed(1)} ${len.toFixed(1)}" transform="rotate(-90 18 18)"/>` : ''}</svg>`; };
  const stateText = (a) => (a.finished ? L('走完了', 'Finished') : a.done ? L(`走了 ${a.done} / ${a.total} 步`, `${a.done} of ${a.total} steps done`) : L(`共 ${a.total} 步`, `${a.total} steps`));
  const stepHTML = (p, s, i, a) => {
    const done = a.steps[i], next = i === a.next && a.done > 0;
    return `<li class="sh-step${done ? ' is-done' : ''}${next ? ' is-next' : ''}">
      <button type="button" class="sh-tick" data-tick="${esc(s.href)}" data-path="${p.id}" aria-pressed="${done}" aria-label="${esc(done ? L(`取消“${s.t[0]}”的勾`, `Untick “${s.t[1]}”`) : L(`把“${s.t[0]}”标成走过了`, `Mark “${s.t[1]}” as done`))}"><span aria-hidden="true">${done ? '✓' : i + 1}</span></button>
      <a href="${esc(up(s.href))}" data-step="${esc(s.href)}" data-path="${p.id}"><span class="sh-step-h"><b>${esc(s.t[k])}</b><span class="sh-kind" data-k="${s.kind}">${KIND[s.kind] || L('读', 'Read')}</span>${next ? `<span class="sh-next">${L('下一步', 'Next')}</span>` : ''}</span>
        <span class="sh-why">${esc(s.why[k])}</span><span class="sh-meta">${s.s[k] ? `${esc(s.s[k])} · ` : ''}${L('约', 'about')} ${C.timeText(s.min, en)}</span></a></li>`;
  };
  const cardHTML = (p, open) => {
    const a = at(p);
    return `<article class="sh-path${open ? ' is-open' : ''}${a.finished ? ' is-finished' : ''}" id="path-${p.id}" data-g="${p.group}">
      <h4><button type="button" class="sh-head" data-open="${p.id}" aria-expanded="${open}" aria-controls="steps-${p.id}">
        <span class="sh-glyph" aria-hidden="true">${esc(p.glyph)}</span>
        <span class="sh-title"><b>${esc(p.t[k])}</b><small>${esc(p.who[k])}</small></span>
        <span class="sh-side"><span class="sh-time">${C.timeText(p.min, en)}</span><span class="sh-count">${stateText(a)}</span></span>${ring(a)}</button></h4>
      <div class="sh-body" id="steps-${p.id}"${open ? '' : ' hidden'}><p class="sh-get"><b>${L('走完你会', 'You will leave with')}</b>${esc(p.get[k])}</p>
        <ol class="sh-steps">${p.steps.map((s, i) => stepHTML(p, s, i, a)).join('')}</ol></div></article>`;
  };

  const list = $('#sh-list'), status = $('#sh-status');
  let group = '', openId = '';
  const paint = (id) => { const old = document.getElementById(`path-${id}`); if (!old) return; const box = document.createElement('div'); box.innerHTML = cardHTML(byId.get(id), openId === id); old.replaceWith(box.firstElementChild); };
  function draw() {
    list.innerHTML = D.groups.filter(([id]) => !group || id === group).map(([id, z, e]) => `<div class="sh-group"><h3 class="sh-group-h" id="g-${id}">${L(z, e)}</h3>${D.paths.filter((p) => p.group === id).map((p) => cardHTML(p, openId === p.id)).join('')}</div>`).join('');
    resume();
  }
  function open(id, o = {}) {
    const was = openId;
    openId = id;
    if (was && was !== id) paint(was);
    if (id) paint(id);
    if (o.push) history.replaceState(null, '', id ? `#path-${id}` : location.pathname + location.search);
    if (id && o.focus) $(`[data-open="${id}"]`)?.focus({ preventScroll: true });
    if (id && o.scroll) document.getElementById(`path-${id}`)?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  /** 回来的人：正在走的路线、下一步，一个按钮接着走。 */
  function resume() {
    const box = $('#sh-resume'), r = C.resume(D.paths, state, read);
    box.hidden = !r;
    if (!r) { box.innerHTML = ''; return; }
    const s = r.path.steps[r.at.next];
    box.innerHTML = `<div><p class="sh-eyebrow">${L('接着上次', 'PICK UP WHERE YOU LEFT OFF')}</p><h2 id="sh-resume-h">${esc(r.path.t[k])}</h2>
      <p>${stateText(r.at)}${L('，还剩约 ', ', about ')}${C.timeText(r.at.left, en)}${L('', ' to go')}</p></div>
      <a class="sh-go" href="${esc(up(s.href))}" data-step="${esc(s.href)}" data-path="${r.path.id}"><small>${L('下一步', 'Next')}</small><b>${esc(s.t[k])}</b>${arrow}</a>`;
  }

  root.addEventListener('click', (e) => {
    const f = e.target.closest('[data-g][aria-pressed]');
    if (f) { group = f.dataset.g; root.querySelectorAll('.sh-filter button').forEach((b) => b.setAttribute('aria-pressed', String(b === f))); if (openId && group && byId.get(openId).group !== group) openId = ''; draw(); status.textContent = L(`显示 ${list.querySelectorAll('.sh-path').length} 条路线`, `Showing ${list.querySelectorAll('.sh-path').length} routes`); return; }
    const h = e.target.closest('[data-open]');
    if (h) { const id = h.dataset.open; open(openId === id ? '' : id, { push: true }); $(`[data-open="${id}"]`)?.focus({ preventScroll: true }); return; }
    const t = e.target.closest('[data-tick]');
    if (t) {
      const on = t.getAttribute('aria-pressed') !== 'true', href = t.dataset.tick;
      note(href, on, t.dataset.path);
      const p = byId.get(t.dataset.path), a = at(p);
      paint(p.id); resume();
      const again = [...root.querySelectorAll('[data-tick]')].find((x) => x.dataset.tick === href && x.dataset.path === p.id);
      again?.focus({ preventScroll: true });
      // 章节在自己的栏目里已经记成读过时，这里取消不了：说清楚，不要让人以为按钮坏了
      status.textContent = !on && a.steps[p.steps.findIndex((s) => s.href === href)] ? L('这一章在它的栏目里已经记成读过，所以仍然打着勾。', 'This chapter is recorded as read in its own section, so it stays ticked.') : stateText(a);
      return;
    }
    const s = e.target.closest('a[data-step]');
    if (s) { note(s.dataset.step, true, s.dataset.path); return; }
    if (e.target.closest('#sh-search')) document.getElementById('cr-jump')?.click();
  });
  // 从章节页按“返回”回来时（往返缓存），把新读过的勾上
  addEventListener('pageshow', (e) => { if (e.persisted) { state = C.migrate(read(C.KEY)); draw(); } });

  const fromHash = () => { const m = location.hash.match(/^#path-([\w-]+)$/); if (!m || !byId.has(m[1])) return false; group = ''; open(m[1]); setTimeout(() => document.getElementById(`path-${m[1]}`)?.scrollIntoView({ block: 'start' }), 60); return true; };
  draw();
  if (!fromHash()) { const r = C.resume(D.paths, state, read); if (r) open(r.path.id); }
  addEventListener('hashchange', fromHash);
  window.MOLASTRIA_START_READY = true;
})();
