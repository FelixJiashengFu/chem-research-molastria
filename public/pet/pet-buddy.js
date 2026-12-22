/* 小伙伴：领养了宠物的人在网站其他页面看到它，可以拖动、缩放，布局在本机记住（静态图，轻轻上下浮动，不载 three.js）。
   shared-nav.js 只在有 molastria-pet、没关掉（molastria-pet-buddy ≠ off）、这个会话没收起时才载入本文件。
   点它冒一个气泡：它现在的样子和一句话，可以去小窝看看，也可以“今天先收起”（sessionStorage）。
   饿了、困了或寂寞时头顶有个小圆点。文字自带中英两版，translate="no"。 */
(() => {
  'use strict';
  const C = window.MolAstriaPetCore;
  if (!C || document.getElementById('pb-buddy')) return;
  const script = document.currentScript;
  const base = new URL('.', script?.src || location.href); // …/pet/
  const en = document.documentElement.lang === 'en';
  const L = (zh, e) => (en ? e : zh);
  const read = () => { try { return C.parse(localStorage.getItem(C.KEY)); } catch { return null; } };
  let saved = read();
  if (!saved) return;
  const HIDE = 'molastria-pet-buddy-hide';
  const MOOD = { sleeping: ['在睡觉', 'is asleep'], hungry: ['饿了', 'is hungry'], tired: ['困了', 'is sleepy'], sad: ['想你了', 'misses you'], happy: ['很开心', 'is happy'], ok: ['在陪着你', 'is keeping you company'] };

  const css = document.createElement('style');
  css.textContent = `
/* A fixed, non-interactive play area keeps the pet below the navigation bar.
   Its client size is in CSS units, including when the site uses root zoom. */
#pb-buddy{position:fixed;inset:calc(var(--cr-nav-height,64px) + 8px) max(12px,env(safe-area-inset-right,0px)) max(14px,env(safe-area-inset-bottom,0px)) max(12px,env(safe-area-inset-left,0px));z-index:56;font:13.5px/1.5 var(--font-sans);pointer-events:none}
#pb-buddy *{box-sizing:border-box}
/* Motion-off mode gives every element a tiny transition. Geometry must be immediate. */
#pb-buddy,#pb-buddy>*{transition-property:none!important}
#pb-buddy>*{position:absolute;pointer-events:auto}
#pb-buddy button{font:inherit;-webkit-tap-highlight-color:transparent}
#pb-buddy :focus-visible{outline:3px solid var(--gold);outline-offset:3px}
#pb-pet{width:64px;height:64px;min-width:0;min-height:0;padding:0;border:0;border-radius:12px;background:none;box-shadow:none;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
#pb-pet img{width:100%;height:100%;object-fit:contain;filter:drop-shadow(0 5px 7px rgb(0 0 0/.22));animation:pb-bob 3.4s ease-in-out infinite;display:block;pointer-events:none}
#pb-pet[data-mood=sleeping] img{animation-duration:5.5s;filter:drop-shadow(0 6px 8px rgb(0 0 0/.22)) saturate(.7)}
#pb-pet[data-alert=true]::after{content:"";position:absolute;top:4%;right:9%;width:10px;height:10px;border-radius:50%;background:var(--warn,#d98a2b);box-shadow:0 0 0 2px var(--surface,#fff)}
#pb-pet:active{cursor:grabbing}
#pb-pet:is(:hover,:active,:focus-visible) img{animation-play-state:paused}
#pb-bub{width:min(288px,100%);max-height:100%;overflow:auto;overscroll-behavior:contain;padding:14px 16px;border:1px solid var(--line-strong);border-radius:18px;background:var(--surface);color:var(--ink);box-shadow:var(--shadow),0 6px 22px rgb(0 0 0/.08);overflow-wrap:anywhere}
#pb-bub[hidden]{display:none}
.pb-head,.pb-row,.pb-scale,.pb-controls{display:flex;align-items:center;gap:8px}
.pb-head,.pb-row,.pb-scale{justify-content:space-between}
.pb-head b{font:600 16px/1.4 var(--font-serif)}
.pb-head span{display:inline-block;font-size:12px;color:var(--accent-text);background:var(--accent-soft);border-radius:12px;padding:2px 9px}
#pb-bub p{margin:6px 0 12px;color:var(--ink-2);font-family:var(--font-serif)}
.pb-scale{border-top:1px solid var(--line);padding-top:10px;flex-wrap:wrap}
.pb-scale label{font-size:13px;font-weight:600}
#pb-value{font-variant-numeric:tabular-nums;color:var(--accent-text);margin-inline-start:6px}
#pb-bub .pb-link{color:var(--muted);border:0;background:none;padding:2px;font-size:12.5px;min-height:28px;cursor:pointer;text-decoration:underline;text-underline-offset:3px}
.pb-controls{margin:5px 0 8px}
.pb-controls button,.pb-close,.pb-move button{display:grid;place-items:center;min-width:32px;min-height:32px;flex:none;cursor:pointer;color:var(--accent-text);background:var(--surface-2);border:1px solid var(--control-border,var(--line-strong));border-radius:50%;padding:0}
.pb-controls button{width:32px;height:32px}
#pb-bub .pb-controls button{font-size:20px;line-height:1}
#pb-bub .pb-close{width:28px;height:28px;min-width:28px;min-height:28px;font-size:18px;margin-inline-start:auto}
.pb-controls button:disabled,.pb-move button:disabled{opacity:.45;cursor:default}
.pb-move{border-top:1px solid var(--line);padding-top:10px;margin:8px 0 10px}
.pb-move-label{display:block;font-size:13px;font-weight:600;margin-bottom:6px}
.pb-move-body{display:flex;align-items:center;gap:10px}
.pb-dpad{display:grid;grid-template-columns:repeat(3,32px);grid-template-rows:repeat(3,32px);gap:4px;flex:none}
.pb-dpad button{width:32px;height:32px;border-radius:10px;font-size:15px;line-height:1}
#pb-up{grid-column:2;grid-row:1}
#pb-left{grid-column:1;grid-row:2}
#pb-right{grid-column:3;grid-row:2}
#pb-down{grid-column:2;grid-row:3}
.pb-corners{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;flex:1;min-width:0}
.pb-corners button{width:100%;min-height:34px;border-radius:10px;padding:4px 6px;font-size:12px;line-height:1.2;color:var(--ink)}
.pb-corners button[aria-pressed=true]{background:var(--accent-soft);color:var(--accent-text);border-color:var(--accent-text);font-weight:600}
#pb-status,#pb-desc{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0;pointer-events:none}
#pb-size{min-width:0;width:100%;height:32px;flex:1;padding:0;margin:0;accent-color:var(--accent);cursor:pointer}
.pb-row{flex-wrap:wrap;gap:4px}
.pb-row a{display:inline-flex;align-items:center;justify-content:center;min-height:34px;border-radius:18px;padding:4px 16px;font-weight:600;background:var(--accent);color:var(--accent-ink);text-decoration:none}
.pb-row a:hover{background:var(--accent-hover)}
@keyframes pb-bob{50%{transform:translateY(-4px)}}
@media print{#pb-buddy{display:none}}
:root[data-motion=off] #pb-pet img{animation:none}
@media (prefers-reduced-motion:reduce){#pb-pet img{animation:none}}
`;
  document.head.append(css);

  const box = document.createElement('div');
  box.className = 'pb';
  box.id = 'pb-buddy';
  box.setAttribute('translate', 'no');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hint = L('拖动或点开面板移动，滚轮或双指缩放。方向键移动，加减键缩放，Home 复位。', 'Drag or open the panel to move, scroll or pinch to resize. Arrow keys move, plus and minus resize, Home resets.');
  box.innerHTML = `<button type="button" class="pb-pet" id="pb-pet" aria-expanded="false" aria-controls="pb-bub" aria-describedby="pb-desc"><img alt="" width="64" height="64"></button><span class="sr-only" id="pb-desc">${esc(hint)}</span><div class="pb-bub" id="pb-bub" role="region" aria-label="${esc(L('宠物伙伴消息', 'Pet buddy message'))}" hidden></div><div class="sr-only" id="pb-status" role="status" aria-live="polite" aria-atomic="true"></div>`;
  document.body.append(box);
  const btn = box.querySelector('#pb-pet'), bub = box.querySelector('#pb-bub'), img = btn.querySelector('img'), statusEl = box.querySelector('#pb-status');
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const fallbackTarget = () => document.getElementById('main')
    || document.querySelector('main')
    || document.querySelector('.cr-nav a, .cr-nav button, header a, header button')
    || document.querySelector('a[href], button:not([disabled])');
  const focusFallback = () => {
    const fb = fallbackTarget();
    if (!fb || !document.contains(fb) || typeof fb.focus !== 'function') return;
    if (!fb.hasAttribute('tabindex') && !fb.matches(FOCUSABLE)) fb.setAttribute('tabindex', '-1');
    fb.focus({ preventScroll: true });
  };
  let bubDlg = null;
  function ensureBubDialog() {
    const DC = window.MolAstriaDialogController || window.MolAstriaDialog;
    if (bubDlg || !DC?.create) return bubDlg;
    bubDlg = DC.create({
      getPanel: () => bub,
      isOpen: () => box.isConnected && !bub.hidden,
      onClose: (focusBack) => close(focusBack),
      modal: false,
      trigger: () => btn,
      controlsId: 'pb-bub',
      contains: (target) => box.contains(target),
      dismissOnOutsideClick: true,
      dismissOnFocusOut: true,
      fallbackFocus: fallbackTarget,
    });
    return bubDlg;
  }

  let statusTimer = 0, statusRaf = 0;
  function announceStatus(msg, delay = 180) {
    const text = String(msg || '').trim();
    if (!text) return;
    const sharedAnnounce = window.MolAstriaWidgets?.announce;
    if (typeof sharedAnnounce === 'function') {
      sharedAnnounce(text, { politeness: 'polite', debounce: delay, key: 'pet-buddy' });
      return;
    }
    clearTimeout(statusTimer);
    statusTimer = 0;
    const commit = () => {
      if (!statusEl.isConnected) return;
      if (statusRaf) {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(statusRaf);
        else clearTimeout(statusRaf);
        statusRaf = 0;
      }
      statusEl.textContent = '';
      const schedule = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
      statusRaf = schedule(() => {
        statusRaf = 0;
        if (statusEl.isConnected) statusEl.textContent = text;
      });
    };
    if (delay > 0) statusTimer = setTimeout(() => { statusTimer = 0; commit(); }, delay);
    else commit();
  }

  function paint() {
    const s = C.advance(saved, Date.now()), m = C.mood(s);
    img.src = new URL(`img/${s.kind}.webp`, base).href;
    btn.dataset.mood = m;
    btn.dataset.alert = String(m === 'hungry' || m === 'tired' || m === 'sad');
    btn.setAttribute('aria-label', L(`你的宠物 ${s.name}${MOOD[m][0]}，点开看看`, `Your pet ${s.name} ${MOOD[m][1]}. Open`));
    bub.setAttribute('aria-label', L(`宠物伙伴 ${s.name}`, `Pet buddy ${s.name}`));
    return s;
  }
  img.draggable = false;
  const corners = C.BUDDY_CORNERS || [
    { id: 'tl', x: 0, y: 0, zh: '左上', en: 'Top left' },
    { id: 'tr', x: 1, y: 0, zh: '右上', en: 'Top right' },
    { id: 'bl', x: 0, y: 1, zh: '左下', en: 'Bottom left' },
    { id: 'br', x: 1, y: 1, zh: '右下', en: 'Bottom right' },
  ];
  bub.innerHTML = `
    <div class="pb-head"><b></b><span></span><button class="pb-close" type="button" aria-label="${L('关闭','Close')}">×</button></div>
    <p class="pb-line"></p>
    <div class="pb-scale"><label for="pb-size">${L('大小','Size')}<output id="pb-value" for="pb-size"></output></label>
      <button type="button" class="pb-link" id="pb-reset">${L('恢复默认位置和大小','Reset position and size')}</button></div>
    <div class="pb-controls">
      <button type="button" id="pb-minus" aria-label="${L('缩小伙伴','Shrink buddy')}">−</button>
      <input id="pb-size" type="range" min="${100 * C.BUDDY_MIN}" max="${100 * C.BUDDY_MAX}" step="1">
      <button type="button" id="pb-plus" aria-label="${L('放大伙伴','Enlarge buddy')}">+</button>
    </div>
    <div class="pb-move" role="group" aria-labelledby="pb-move-label">
      <span class="pb-move-label" id="pb-move-label">${L('位置','Position')}</span>
      <div class="pb-move-body">
        <div class="pb-dpad">
          <button type="button" id="pb-up" aria-label="${L('向上移动伙伴','Move buddy up')}"><span aria-hidden="true">↑</span></button>
          <button type="button" id="pb-left" aria-label="${L('向左移动伙伴','Move buddy left')}"><span aria-hidden="true">←</span></button>
          <button type="button" id="pb-right" aria-label="${L('向右移动伙伴','Move buddy right')}"><span aria-hidden="true">→</span></button>
          <button type="button" id="pb-down" aria-label="${L('向下移动伙伴','Move buddy down')}"><span aria-hidden="true">↓</span></button>
        </div>
        <div class="pb-corners">${corners.map((c) => `<button type="button" data-corner="${c.id}" aria-pressed="false">${esc(L(c.zh, c.en))}</button>`).join('')}</div>
      </div>
    </div>
    <div class="pb-row"><a href="${new URL('index.html', base).href}"></a><button class="pb-link" type="button" id="pb-hide">${L('今天先收起','Hide for today')}</button></div>`;
  const slider = bub.querySelector('#pb-size'), minus = bub.querySelector('#pb-minus'), plus = bub.querySelector('#pb-plus');
  const upBtn = bub.querySelector('#pb-up'), downBtn = bub.querySelector('#pb-down'), leftBtn = bub.querySelector('#pb-left'), rightBtn = bub.querySelector('#pb-right');
  const moveButtons = [upBtn, downBtn, leftBtn, rightBtn];
  const cornerButtons = [...bub.querySelectorAll('[data-corner]')];
  const readLayout = () => { try { return C.buddyLayout(localStorage.getItem(C.BUDDY_LAYOUT_KEY)); } catch { return C.buddyLayout(); } };
  let layout = readLayout();
  let pending = 0;
  function save() {
    clearTimeout(pending);
    pending = 0;
    try { localStorage.setItem(C.BUDDY_LAYOUT_KEY, JSON.stringify(layout)); } catch { /* still usable for this visit */ }
  }

  function draw() {
    const rect = C.buddyRect(layout, box.clientWidth, box.clientHeight);
    btn.style.width = btn.style.height = rect.size + 'px';
    btn.style.left = rect.x + 'px';
    btn.style.top = rect.y + 'px';
    const pct = Math.round(layout.scale * 100);
    slider.value = String(pct);
    slider.setAttribute('aria-valuetext', pct + '%');
    bub.querySelector('#pb-value').textContent = pct + '%';
    const activeEl = document.activeElement;
    minus.disabled = pct <= +slider.min;
    plus.disabled = pct >= +slider.max;
    const canMoveX = box.clientWidth > rect.size;
    const canMoveY = box.clientHeight > rect.size;
    leftBtn.disabled = !canMoveX || layout.x <= 0;
    rightBtn.disabled = !canMoveX || layout.x >= 1;
    upBtn.disabled = !canMoveY || layout.y <= 0;
    downBtn.disabled = !canMoveY || layout.y >= 1;
    const activeCorner = typeof C.matchBuddyCorner === 'function' ? C.matchBuddyCorner(layout) : '';
    for (const cb of cornerButtons) cb.setAttribute('aria-pressed', String(cb.dataset.corner === activeCorner));
    // Keep focus inside #pb-bub if the currently focused directional/size button reaches its limit.
    if (!bub.hidden && activeEl && activeEl.disabled && bub.contains(activeEl)) {
      const nextFocus = moveButtons.find((b) => !b.disabled) || cornerButtons[0] || bub.querySelector('#pb-reset');
      nextFocus?.focus?.({ preventScroll: true });
    }
  }

  // Anchor once when opened, so resizing via the slider cannot pull it away from the pointer.
  function placeBubble() {
    if (bub.hidden) return;
    const w = box.clientWidth, h = box.clientHeight;
    const { x, y, size } = C.buddyRect(layout, w, h);
    const bw = bub.offsetWidth, bh = bub.offsetHeight;
    let left = x + (size - bw) / 2, top = y - bh - 8;
    if (top < 0) {
      if (y + size + bh + 8 <= h) top = y + size + 8;
      else if (x + size + bw + 8 <= w || x >= bw + 8) {
        left = x >= bw + 8 ? x - bw - 8 : x + size + 8;
        top = y + (size - bh) / 2;
      } else if (y + size / 2 < h / 2) top = y + size + 8;
    }
    bub.style.left = Math.max(0, Math.min(left, w - bw)) + 'px';
    bub.style.top = Math.max(0, Math.min(top, h - bh)) + 'px';
  }

  function open() {
    const s = paint(), m = C.mood(s), l = C.line(s);
    bub.querySelector('b').textContent = s.name;
    bub.querySelector('.pb-head span').textContent = L(...MOOD[m]);
    bub.querySelector('.pb-line').textContent = '“' + (en ? l.en : l.zh) + '”';
    bub.querySelector('a').textContent = L(m === 'hungry' ? '去喂它' : '去看看它', m === 'hungry' ? 'Feed it' : 'Visit');
    bub.hidden = false;
    placeBubble();
    const dlg = ensureBubDialog();
    if (dlg) dlg.open(btn);
    else btn.setAttribute('aria-expanded', 'true');
  }
  const close = (restoreFocus = false) => {
    if (bub.hidden) return;
    bub.hidden = true;
    if (bubDlg) bubDlg.close(restoreFocus);
    else {
      btn.setAttribute('aria-expanded', 'false');
      if (restoreFocus && btn.isConnected) btn.focus({ preventScroll: true });
    }
  };
  function announcePosition(corner) {
    if (corner) {
      announceStatus(L(`小伙伴已移至${corner.zh}`, `Buddy moved to ${corner.en.toLowerCase()}`), 120);
      return;
    }
    const xPct = Math.round(layout.x * 100);
    const yPct = Math.round(layout.y * 100);
    announceStatus(L(`小伙伴位置：横向 ${xPct}%，纵向 ${yPct}%`, `Buddy position: ${xPct}% across, ${yPct}% down`), 180);
  }
  function nudge(dx, dy, step = 40) {
    const w = box.clientWidth, h = box.clientHeight;
    layout = typeof C.nudgeBuddy === 'function'
      ? C.nudgeBuddy(layout, w, h, dx, dy, step)
      : (() => { const r = C.buddyRect(layout, w, h); return C.moveBuddy(layout, w, h, r.x + step * dx, r.y + step * dy); })();
    draw();
    save();
    announcePosition();
  }
  function moveToCorner(cornerId) {
    const corner = corners.find((c) => c.id === cornerId);
    if (!corner) return;
    layout = typeof C.buddyCorner === 'function' ? C.buddyCorner(layout, cornerId) : C.buddyLayout({ ...layout, x: corner.x, y: corner.y });
    draw();
    save();
    announcePosition(corner);
  }
  function resize(scale, anchor) {
    const prevPct = Math.round(layout.scale * 100);
    layout = C.zoomBuddy(layout, box.clientWidth, box.clientHeight, scale, anchor);
    draw();
    clearTimeout(pending);
    pending = setTimeout(save, 150);
    const nextPct = Math.round(layout.scale * 100);
    if (nextPct !== prevPct) announceStatus(L(`小伙伴大小 ${nextPct}%`, `Buddy size ${nextPct}%`), 180);
  }
  function reset() {
    layout = C.buddyLayout();
    draw();
    save();
    announceStatus(L('小伙伴已恢复默认位置和大小', 'Buddy reset to default position and size'), 0);
    close(true);
  }
  slider.addEventListener('input', () => resize(+slider.value / 100));
  slider.addEventListener('change', save);
  minus.addEventListener('click', () => resize((+slider.value - 10) / 100));
  plus.addEventListener('click', () => resize((+slider.value + 10) / 100));
  upBtn.addEventListener('click', () => nudge(0, -1, 40));
  downBtn.addEventListener('click', () => nudge(0, 1, 40));
  leftBtn.addEventListener('click', () => nudge(-1, 0, 40));
  rightBtn.addEventListener('click', () => nudge(1, 0, 40));
  for (const cb of cornerButtons) cb.addEventListener('click', () => moveToCorner(cb.dataset.corner));
  bub.querySelector('#pb-reset').addEventListener('click', reset);
  bub.querySelector('.pb-close').addEventListener('click', () => close(true));
  bub.querySelector('#pb-hide').addEventListener('click', () => {
    try { sessionStorage.setItem(HIDE, '1'); } catch { /* ignore */ }
    focusFallback();
    remove();
  });

  // client coordinates include site zoom. Convert once per event into the fixed area's units.
  function point(e) {
    const r = box.getBoundingClientRect();
    return { x: (e.clientX - r.left) * box.clientWidth / (r.width || 1),
      y: (e.clientY - r.top) * box.clientHeight / (r.height || 1) };
  }
  const pointers = new Map();
  let grip, pinch, moved = false;
  function pair() {
    const [a, b] = pointers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
  function beginDrag(p) {
    const r = C.buddyRect(layout, box.clientWidth, box.clientHeight);
    grip = { x: p.x - r.x, y: p.y - r.y, start: p };
  }
  btn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pointers.size >= 2) return;
    const p = point(e);
    pointers.set(e.pointerId, p);
    try { btn.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    if (pointers.size === 1) {
      moved = false;
      beginDrag(p);
    } else {
      moved = true;
      close();
      pinch = { ...pair(), scale: layout.scale };
    }
  });
  btn.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const p = point(e);
    pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      const mid = pair();
      resize(pinch.scale * mid.distance / pinch.distance, mid);
      return;
    }
    if (!moved && Math.hypot(p.x - grip.start.x, p.y - grip.start.y) < 5) return;
    if (!moved) close();
    moved = true;
    layout = C.moveBuddy(layout, box.clientWidth, box.clientHeight, p.x - grip.x, p.y - grip.y);
    draw();
  });
  function release(e) {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size) beginDrag(pointers.values().next().value);
    else if (moved) save();
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(type, release);
  btn.addEventListener('click', (e) => {
    if (moved && e.detail !== 0) { e.preventDefault(); e.stopPropagation(); return; }
    if (bub.hidden) open(); else close();
  });
  // Safari sends trackpad pinch events independently of touch pointers.
  let gestureScale = null;
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    btn.addEventListener(type, (e) => {
      e.preventDefault();
      if (type === 'gestureend') { gestureScale = null; return; }
      if (pointers.size) return;
      if (type === 'gesturestart') { gestureScale = layout.scale; close(); }
      if (gestureScale !== null && Number.isFinite(e.scale)) resize(gestureScale * e.scale, point(e));
    }, { passive: false });
  }
  btn.addEventListener('wheel', (e) => {
    if (!e.deltaY) return;
    e.preventDefault();
    e.stopPropagation();
    if (gestureScale !== null || pointers.size > 1) return;
    close();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.clientHeight : 1;
    resize(layout.scale * Math.exp(-e.deltaY * unit / (e.ctrlKey ? 100 : 500)), point(e));
  }, { passive: false });
  btn.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (delta) {
      nudge(delta[0], delta[1], e.shiftKey ? 40 : 10);
    } else if (['+', '=', '-'].includes(e.key)) resize(layout.scale + (e.key === '-' ? -0.1 : 0.1));
    else if (e.key === 'Home' || e.key === '0') reset();
    else return;
    e.preventDefault();
    e.stopPropagation();
    placeBubble();
  });
  document.addEventListener('keydown', (e) => { if (!bubDlg && e.key === 'Escape' && !bub.hidden) close(true); });
  document.addEventListener('pointerdown', (e) => { if (!bubDlg && !bub.hidden && !box.contains(e.target)) close(false); });
  const observer = new ResizeObserver(() => { draw(); placeBubble(); });
  observer.observe(box);
  const timer = setInterval(paint, 60e3);
  function remove() {
    if (pending) save();
    clearTimeout(statusTimer);
    statusTimer = 0;
    if (statusRaf) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(statusRaf);
      else clearTimeout(statusRaf);
      statusRaf = 0;
    }
    close();
    observer.disconnect();
    clearInterval(timer);
    box.remove();
  }
  addEventListener('pagehide', () => { if (pending || pointers.size) save(); });
  addEventListener('pageshow', (e) => {
    if (!e.persisted || !box.isConnected) return;
    saved = read();
    if (!saved) { remove(); return; }
    try { if (localStorage.getItem(C.BUDDY_KEY) === 'off' || sessionStorage.getItem(HIDE) === '1') { remove(); return; } } catch { /* ignore */ }
    layout = readLayout();
    draw(); paint(); close();
  });
  addEventListener('storage', (e) => {
    if (!box.isConnected) return;
    if (e.key === C.KEY) { saved = read(); if (!saved) remove(); else paint(); }
    if (e.key === C.BUDDY_KEY && e.newValue === 'off') remove();
    if (e.key === C.BUDDY_LAYOUT_KEY && !pointers.size) {
      clearTimeout(pending);
      pending = 0;
      layout = C.buddyLayout(e.newValue);
      draw(); placeBubble();
    }
  });
  paint();
  draw();
})();
