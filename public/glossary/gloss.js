/* 正文里的名词解释：章节里每个认得的词第一次出现时画一条细虚线，鼠标停上去、键盘走到或点一下，弹出一张小卡片讲它是什么。
   用法：在有章节的页面加一行 <script src="../glossary/gloss.js" defer></script>，别的都不用改；数据、认词的规则和样式等章节滚到屏幕上才载入。
   正文容器列在 SPOTS 里；新栏目的正文在别的容器里时，给它加 data-gloss（值写这一章的锚点，可以空着），data-gloss="off" 是不要标。
   不改正文：只把词包进一个行内的 <span>，字一个不动，不占位置，复制、页内查找和页面自己的点击都照旧；标题、链接、按钮、代码、公式、演示一概不碰。
   干活都在空闲时间，一小段一小段地做。各栏目换章时整块重画，用 MutationObserver 跟着重标。
   键盘：一章只多一个 Tab 停留点，← → 在词之间走，Enter 进卡片，Esc 关上（几十个词要是每个都占一个停留点，用键盘的人就过不去了）。
   读屏软件：每个词是按钮，用 aria-describedby 带着一句话解释。卡片里可以关掉标注（molastria-gloss = off），名词解释页能再打开。
   文字自带中英两版，卡片标 translate="no"。 */
(() => {
  'use strict';
  const script = document.currentScript;
  // 单文件版把脚本内联了，没有自己的地址，也载不到数据：不做
  if (window.MOLASTRIA_GLOSS || window.__CHEM_LINK__ || !script?.src) return;
  const base = new URL('../', script.src);
  const en = document.documentElement.lang === 'en', k = en ? 1 : 0;
  const L = (zh, e) => (en ? e : zh);
  const KEY = 'molastria-gloss', SLICE = 5; // 一小段最多做几毫秒
  const isOff = () => { try { return localStorage.getItem(KEY) === 'off'; } catch { return false; } };

  // 正文容器和“现在开着哪一章”怎么知道（锚点，不带 #；用来在卡片里省掉指向本章的链接）
  const own = (el) => el.id;
  const SPOTS = [
    ['#chm-panel', () => { const v = document.getElementById('chm-select')?.value; return v ? `c-${v}` : ''; }],   // 同一套阅读器的栏目和化学学科馆
    ['.fs-panel[id^="s-"]', own],                                                                                  // 核磁共振、量子计算机、量子生物学、基础科学
    ['.fm-panel', own],                                                                                            // 量子物理、量子算法、数学基础
    ['#aim-panel', () => { const v = document.getElementById('aim-select')?.value; return v ? (/^\d/.test(v) ? `t-${v}` : `a-${v}`) : ''; }],
    ['#sp-method', () => { const v = document.querySelector('.sp-card[aria-current="true"]')?.dataset.id; return v ? `m-${v}` : ''; }],
    ['#guide-article', () => location.hash.slice(1)],
    ['.nw-item', own], ['.nw-brief', own],
    ['[data-gloss]', (el) => el.dataset.gloss || el.id],
  ];
  const SELECT = SPOTS.map((s) => s[0]).join(',');
  // 整块跳过的元素：标签和类名（演示、文献、标签、测验、资料清单、会自己重画的图）
  const SKIP_TAG = new Set('h1,h2,h3,h4,h5,h6,a,button,code,pre,kbd,samp,input,select,option,textarea,label,summary,legend,svg,canvas,math,script,style,noscript,iframe,video,audio,object,nav,output,sub,sup,th,template,dialog,math-field,rt'.split(','));
  const SKIP_CLASS = /(?:^|\s)(?:fs-demo|chm-demo|fs-cite|chm-cites|fs-refs?|nw-refs?|nw-paper|nw-src|fs-st|fs-formula|fs-readout|chm-crumb|chm-gist|chm-pager|aim-crumb|aim-src|aim-pager|fm-res|fm-chips|fm-tags|fm-code|qp-papers|fq|sp-figs?|sp-chips|sp-pn|sp-m-fam|katex|kicker|lbl|chap|sr|sr-only|gl-m)(?:\s|$)/;
  const SKIP_ROLE = /^(?:button|link|tab|tablist|option|heading|img|status|toolbar|switch|menuitem|textbox)$/;
  const skip = (el) => SKIP_TAG.has(el.localName) || (typeof el.className === 'string' && el.className && SKIP_CLASS.test(el.className)) || (el.hasAttributes() && (SKIP_ROLE.test(el.getAttribute('role') || '') || el.hasAttribute('aria-live') || el.hasAttribute('contenteditable') || el.dataset.gloss === 'off' || (el.lang && (el.lang.slice(0, 2) === 'en') !== en)));

  const stats = { chapters: 0, marks: 0, ms: 0, longest: 0, slices: 0 }; // 给测试看的：一共花了多少毫秒、最长的一段
  const idle = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 2000 }) : (f) => setTimeout(() => { const t = performance.now(); f({ timeRemaining: () => SLICE - (performance.now() - t) }); }, 40);
  /** 把一个生成器放在空闲时间里做完；alive() 变假就扔下不做。 */
  function run(gen, alive, then) {
    const step = (d) => {
      if (!alive()) return;
      const t = performance.now();
      let r;
      do r = gen.next(); while (!r.done && performance.now() - t < SLICE && d.timeRemaining() > 1);
      const ms = performance.now() - t;
      stats.ms += ms; stats.slices++; if (ms > stats.longest) stats.longest = ms;
      if (r.done) then(r.value); else idle(step);
    };
    idle(step);
  }

  // ── 载入 ────────────────────────────────────────────────────────────────
  const at = (f) => new URL(`glossary/${f}`, base).href;
  let loading = null, C = null, ix = null, m = null, page = '';
  const add = (el) => new Promise((ok, no) => { el.onload = ok; el.onerror = () => no(new Error(el.src || el.href)); document.head.append(el); });
  const js = (f) => add(Object.assign(document.createElement('script'), { src: at(f), async: true }));
  const load = () => (loading ||= Promise.all([
    window.MOLASTRIA_GLOSSARY_CORE || js('glossary-core.js'), window.MOLASTRIA_GLOSS_DATA || js(`gloss-${en ? 'en' : 'zh'}.js`),
    add(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: at('gloss.css') })),
  ]).then(() => new Promise((ok) => {
    run((function* () {
      C = window.MOLASTRIA_GLOSSARY_CORE; ix = C.index(window.MOLASTRIA_GLOSS_DATA); yield;
      page = C.pageOf(base.pathname, location.pathname);
      m = C.matcher(ix, en, C.dirOf(page));
    })(), () => true, ok);
  })).catch((err) => { loading = null; console.warn('[gloss]', err.message); throw err; })); // 没载到就下次滚到时再试，正文照常能读

  // ── 标一章 ──────────────────────────────────────────────────────────────
  const INLINE = /^(?:b|i|em|strong|span|small|u|mark|abbr|sub|sup)$/, HAN = /[㐀-鿿]/;
  /** 紧挨着这段文字的字符（可能在旁边的标签里）：“T<sub>1</sub>”里的 T 后面其实是 1。 */
  function edge(n, dir) {
    for (let e = n, i = 0; i < 4 && e; i++) {
      const s = dir < 0 ? e.previousSibling : e.nextSibling;
      if (s) { const t = s.nodeType === 3 ? s.data : INLINE.test(s.localName || '') ? s.textContent : ''; return dir < 0 ? t.slice(-1) : t.slice(0, 1); }
      e = e.parentElement;
      if (!e || !INLINE.test(e.localName)) return '';
    }
    return '';
  }
  const muted = new Map();
  /** 正文整块是实时播报区时（谱图馆的 #sp-method），包词之前先静音片刻，免得读屏软件把刚包过的词再念一遍。 */
  function mute(el) {
    const live = el.closest('[aria-live]');
    if (!live) return;
    const old = muted.get(live), v = old ? old.v : live.getAttribute('aria-live');
    if (old) clearTimeout(old.t);
    live.setAttribute('aria-live', 'off');
    muted.set(live, { v, t: setTimeout(() => { live.setAttribute('aria-live', v); muted.delete(live); }, 400) });
  }
  function* work(el) {
    // 1. 收集能标的文字（不碰排版，只看标签和类名）
    const texts = [], w = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.nodeType === 3 ? (n.data.length > 1 || HAN.test(n.data) ? 1 : 3) : skip(n) ? 2 : 3) });
    let i = 0;
    while (w.nextNode()) { texts.push(w.currentNode); if (++i % 60 === 0) yield; }
    // 2. 认词。英文页上还没翻译的中文整段留给 i18n.js，不能拆
    const hits = [], here = spot(el);
    for (const n of texts) {
      const s = n.data;
      if (!(en && HAN.test(s))) for (const h of C.scan(m, s, edge(n, -1), edge(n, 1))) if (!C.otherSense(ix.byId.get(h.id), here)) hits.push({ n, start: h.start, end: h.end, id: h.id, was: s.slice(h.start, h.end) });
      if (++i % 12 === 0) yield;
    }
    // 3. 每个词留第一次出现的那处，一屏里太密就往后让。这里只量位置、不改页面，浏览器不用重新排版；收起来的解答量不到，就算在它前面那个词的高度
    const p = C.picker({ cap: C.capFor(el.clientWidth), span: innerHeight }), r = document.createRange(), list = [];
    let y = 0;
    for (const h of hits) {
      if (p.has(h.id) || !h.n.isConnected || h.n.data.length < h.end) continue;
      r.setStart(h.n, h.start); r.setEnd(h.n, h.end);
      const q = r.getBoundingClientRect(); if (q.height) y = q.top + scrollY;
      if (p.take(h.id, y)) list.push(h);
      if (++i % 12 === 0) yield;
    }
    yield;
    // 4. 包起来。同一段文字从后往前切，前面的位置才不会变
    if (list.length) mute(el);
    const marks = [];
    for (let j = list.length - 1; j >= 0; j--) {
      const { n, start, end, id, was } = list[j];
      if (!n.isConnected || n.data.slice(start, end) !== was) continue; // 页面自己改过这段字，就不碰了
      if (end < n.data.length) n.splitText(end);
      const t = start ? n.splitText(start) : n, s = document.createElement('span');
      s.className = 'gl-m'; s.dataset.gl = id; s.tabIndex = -1;
      s.setAttribute('role', 'button'); s.setAttribute('aria-haspopup', 'dialog'); s.setAttribute('aria-expanded', 'false'); s.setAttribute('aria-describedby', describe(id));
      t.before(s); s.append(t);
      marks.unshift(s);
      if (j % 4 === 0) { mo.takeRecords(); yield; }
    }
    stop(marks);
    mo.takeRecords(); // 自己包的 <span> 不算页面变了
    return marks;
  }
  const folded = (q) => !!q.closest('details:not([open])'); // 收起来的解答里的词：量得到大小，但放不上焦点
  /** 一章里恰好一个词能用 Tab 走到，而且是看得见的。 */
  function stop(marks) {
    if (marks.some((q) => q.tabIndex === 0 && !folded(q))) return;
    for (const q of marks) q.tabIndex = -1;
    const f = marks.find((q) => !folded(q)); if (f) f.tabIndex = 0;
  }
  let defs = null;
  /** 给读屏软件用的一句话解释（看不见，复制和查找都碰不到），返回它的 id。 */
  function describe(id) {
    if (!defs?.isConnected) { defs = document.createElement('div'); defs.hidden = true; defs.style.display = 'none'; defs.setAttribute('translate', 'no'); home().append(defs); }
    const key = `gl-d-${id}`;
    if (!document.getElementById(key)) { const s = document.createElement('span'); s.id = key; s.textContent = ix.byId.get(id).d[k]; defs.append(s); }
    return key;
  }

  const seen = new WeakMap(), visible = new Set(); // 容器 → { first: 标的时候的 head, marks }
  /** 凭它看出容器有没有重画过：第一个不是我们包的子元素；只有文字的段落就看文字本身。 */
  const head = (el) => { for (let e = el.firstElementChild; e; e = e.nextElementSibling) if (!e.classList.contains('gl-m')) return e; return el.textContent; };
  const fresh = (el) => { const s = seen.get(el); return !!s && s.first === head(el) && (typeof s.first !== 'string' || s.marks.every((q) => q.isConnected)); };
  function process(el) {
    if (isOff() || fresh(el) || !el.textContent.trim()) return;
    const s = { first: head(el), marks: [] };
    seen.set(el, s);
    const alive = () => seen.get(el) === s && el.isConnected && s.first === head(el) && !isOff();
    load().then(() => {
      const go = () => {
        if (!alive()) return;
        const sel = getSelection(); // 正在选字就等一等，免得打断
        if (sel && !sel.isCollapsed && el.contains(sel.anchorNode)) { setTimeout(go, 1500); return; }
        run(work(el), alive, (marks) => { s.marks = marks; stats.chapters++; stats.marks += marks.length; listen(); });
      };
      go();
    }).catch(() => { if (seen.get(el) === s) seen.delete(el); });
  }
  const io = new IntersectionObserver((es) => { for (const e of es) { if (e.isIntersecting) { visible.add(e.target); process(e.target); } else visible.delete(e.target); } }, { rootMargin: '120px 0px' });
  const watched = new WeakSet();
  function sweep() {
    timer = 0;
    if (cur && !cur.isConnected) close();
    for (const el of document.querySelectorAll(SELECT)) {
      if (el.dataset.gloss === 'off') continue;
      if (!watched.has(el)) { watched.add(el); io.observe(el); }
    }
    for (const el of visible) if (!el.isConnected) visible.delete(el); else process(el);
  }
  let timer = 0;
  const mo = new MutationObserver((rs) => {
    if (timer) return;
    for (const r of rs) if (!r.target.closest?.('.fs-demo,.gl-card,.sp-fig')) { timer = setTimeout(sweep, 60); return; } // 演示一直在改自己的读数，不用理
  });
  const home = () => document.querySelector('main') || document.body;
  const unmark = () => {
    close();
    for (const el of document.querySelectorAll(SELECT)) if (seen.get(el)?.marks.length) mute(el);
    for (const s of document.querySelectorAll('.gl-m')) { const p = s.parentNode; s.replaceWith(...s.childNodes); p.normalize(); }
    for (const el of document.querySelectorAll(SELECT)) seen.delete(el);
    mo.takeRecords();
  };

  // ── 卡片 ────────────────────────────────────────────────────────────────
  const h = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter((x) => x || x === 0)); return e; };
  const icon = (cls = '') => { const i = h('i', `ico-ext${cls}`); i.setAttribute('aria-hidden', 'true'); return i; };
  const sym = (s) => h('b', '', ...C.symbol(s).map(([t, w]) => (w ? h(w, '', t) : t)));
  let card = null, view = null, cur = null, pinned = false, hush = 0;
  function build() {
    card = h('div', 'gl-card');
    card.id = 'gl-card'; card.hidden = true; card.tabIndex = -1; card.lang = en ? 'en' : 'zh-CN';
    card.setAttribute('translate', 'no'); card.setAttribute('role', 'dialog'); card.setAttribute('aria-labelledby', 'gl-name'); card.setAttribute('aria-describedby', 'gl-def');
    // 一个看不见、铺满窗口的框：用它量窗口有多大，单位和卡片自己的一样，网站的界面缩放、正文字号和不同浏览器的算法都不用管
    view = h('i', 'gl-view'); view.setAttribute('aria-hidden', 'true');
    home().append(view, card);
    card.addEventListener('click', (e) => { if (e.target.closest('a')) setTimeout(close, 0); }); // 链接指向本页的另一章时，卡片不要留在原地
    card.addEventListener('pointerenter', () => clearTimeout(hush));
    card.addEventListener('pointerleave', (e) => { if (!pinned && e.pointerType !== 'touch') later(); });
  }
  const spot = (el) => { const box = el.closest(SELECT); for (const [s, f] of SPOTS) if (box?.matches(s)) return `${page}#${f(box)}`; return page; };
  function fill(id, from) {
    const t = ix.byId.get(id), ch = ix.chapters[t.c], alt = [en || t.en === t.zh ? '' : t.en, C.abbrs(t, en).join(en ? ', ' : '、')].filter(Boolean).join(' · ');
    const x = h('button', 'gl-x'); x.type = 'button'; x.setAttribute('aria-label', L('关上', 'Close')); x.addEventListener('click', () => close(true));
    const name = h('p', 'gl-name', en ? t.en : t.zh); name.id = 'gl-name';
    const other = alt ? h('p', 'gl-alt', alt) : ''; if (other) other.lang = 'en';
    const def = h('p', 'gl-def', t.d[k]); def.id = 'gl-def';
    const links = h('p', 'gl-links');
    if (ch && t.c !== spot(from)) {
      const a = h('a', 'gl-read', h('small', '', L('详细讲它的一章', 'The chapter that explains it')), h('b', '', ch[k]), h('span', '', ch[k + 2]), icon(' ico-right'));
      a.href = new URL(t.c, base).href; links.append(a);
    }
    const g = h('a', 'gl-more', L('在名词解释里看', 'See it in the glossary'), ' ', icon(' ico-right')); g.href = new URL(`glossary/index.html#t-${t.id}`, base).href;
    const off = h('button', 'gl-off', L('不再标出名词', 'Stop marking terms')); off.type = 'button'; off.addEventListener('click', turnOff);
    const hint = h('p', 'gl-hint', L('Enter 进到卡片里，← → 换一个词，Esc 关上', 'Enter: go into the card. Left and right arrows: other terms. Esc: close.'));
    card.replaceChildren(...[x, name, other, def, h('p', 'gl-ex', t.m[k]), t.s || t.u ? h('p', 'gl-sym', t.s ? h('span', '', L('符号 ', 'Symbol '), sym(t.s)) : '', t.u ? h('span', '', L('单位 ', 'Unit '), sym(t.u)) : '') : '', links.childNodes.length ? links : '', h('p', 'gl-foot', g, off), hint].filter(Boolean));
  }
  /** 放在词的下面，下面放不下就放上面；左右不出窗口。全部用量出来的矩形算，和缩放无关。 */
  function place(x) {
    const s = card.style;
    s.left = s.top = '0px'; s.maxWidth = s.maxHeight = '';
    const v = view.getBoundingClientRect(), z = (card.getBoundingClientRect().width / card.offsetWidth) || 1, gap = 8;
    s.maxWidth = `${Math.floor((v.width - 2 * gap) / z)}px`;
    const rs = [...cur.getClientRects()], r = rs.find((q) => x !== undefined && x >= q.left - 1 && x <= q.right + 1) || rs[0];
    if (!r) return false;
    const head = document.querySelector('.cr-header')?.getBoundingClientRect(), top = Math.max(v.top, head && head.top <= v.top + 1 ? Math.min(head.bottom, v.top + v.height / 3) : v.top) + gap, bottom = v.bottom - gap;
    let c = card.getBoundingClientRect();
    const below = bottom - r.bottom - gap, above = r.top - gap - top, down = c.height <= below || below >= above;
    const room = Math.max(120, down ? below : above);
    if (c.height > room) { s.maxHeight = `${Math.floor(room / z)}px`; c = card.getBoundingClientRect(); }
    const left = Math.max(v.left + gap, Math.min(r.left - 14 * z, v.right - gap - c.width));
    const y = down ? Math.min(r.bottom + gap * 0.75, bottom - c.height) : Math.max(top, r.top - gap * 0.75 - c.height);
    s.left = `${(left - c.left) / z}px`; s.top = `${(y - c.top) / z}px`;
    return true;
  }
  function open(el, { pin = false, x, inside = false, keys = false } = {}) {
    clearTimeout(hush);
    if (!card?.isConnected) build();
    if (cur && cur !== el) cur.setAttribute('aria-expanded', 'false');
    if (cur !== el || card.hidden) fill(el.dataset.gl, el);
    cur = el; pinned = pin || (pinned && !card.hidden);
    card.classList.toggle('is-keys', keys); card.hidden = false;
    if (!place(x)) { close(); return; }
    el.setAttribute('aria-expanded', 'true');
    if (inside) card.focus({ preventScroll: true });
  }
  function close(back = false) {
    clearTimeout(hush); clearTimeout(soon);
    if (!cur) return;
    const el = cur, had = card.contains(document.activeElement);
    cur = null; pinned = false; card.hidden = true;
    el.setAttribute('aria-expanded', 'false');
    if ((back || had) && el.isConnected && had) { quiet = true; el.focus({ preventScroll: true }); quiet = false; }
  }
  const later = () => { clearTimeout(hush); hush = setTimeout(() => close(), 240); };
  function turnOff() {
    const near = cur?.closest('p,li,td,dd,figcaption,div');
    try { localStorage.setItem(KEY, 'off'); } catch { /* 存不了也先在这一页关掉 */ }
    const box = card.getBoundingClientRect(), v = view.getBoundingClientRect(), z = (box.width / card.offsetWidth) || 1, l = card.style.left, t = card.style.top;
    unmark();
    const undo = h('button', 'gl-undo', L('撤销', 'Undo')); undo.type = 'button';
    const bye = h('button', 'gl-off', L('知道了', 'Got it')); bye.type = 'button';
    const note = h('p', 'gl-def', L('正文里不再标出名词。想再打开，去名词解释页。', 'Terms are no longer marked. You can turn this back on from the glossary page.')); note.id = 'gl-def'; note.setAttribute('role', 'status');
    const name = h('p', 'gl-name', L('已关掉', 'Switched off')); name.id = 'gl-name';
    card.replaceChildren(name, note, h('p', 'gl-foot', undo, bye));
    card.style.left = l; card.style.top = t; card.style.maxWidth = `${Math.floor((v.width - 16) / z)}px`; card.hidden = false;
    const gone = () => { card.hidden = true; if (near?.isConnected) { near.tabIndex = -1; near.focus({ preventScroll: true }); near.removeAttribute('tabindex'); } };
    undo.addEventListener('click', () => { try { localStorage.removeItem(KEY); } catch { /* 同上 */ } gone(); sweep(); });
    bye.addEventListener('click', gone);
    card.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !cur) gone(); }, { once: true });
    addEventListener('pointerdown', (e) => { if (!cur && !card.contains(e.target)) card.hidden = true; }, { once: true, capture: true });
    undo.focus({ preventScroll: true });
  }

  // ── 鼠标、触屏、键盘 ─────────────────────────────────────────────────────
  let on = false, soon = 0, quiet = false;
  const mark = (e) => e.target.closest?.('.gl-m');
  function listen() {
    if (on) return;
    on = true;
    document.addEventListener('pointerover', (e) => {
      if (e.pointerType === 'touch') return;
      const el = mark(e);
      if (!el) return;
      clearTimeout(hush); clearTimeout(soon);
      if (cur === el || pinned) return;
      const x = e.clientX;
      soon = setTimeout(() => { if (el.matches(':hover')) open(el, { x }); }, cur ? 60 : 150); // 鼠标路过不弹
    });
    document.addEventListener('pointerout', (e) => { if (e.pointerType === 'touch' || !mark(e)) return; clearTimeout(soon); if (cur && !pinned && !card.contains(e.relatedTarget)) later(); });
    document.addEventListener('click', (e) => {
      const el = mark(e);
      if (!el) return;
      const sel = getSelection();
      if (sel && !sel.isCollapsed && sel.containsNode(el, true)) return; // 是在选字，不是在点
      if (cur === el && pinned) close(); else open(el, { pin: true, x: e.detail ? e.clientX : undefined, inside: !e.detail });
    });
    document.addEventListener('pointerdown', (e) => { if (cur && !card.contains(e.target) && !mark(e)) close(); }, true);
    document.addEventListener('focusin', (e) => {
      const el = mark(e);
      if (el) {
        const list = seen.get(el.closest(SELECT))?.marks || [];
        for (const q of list) if (q.tabIndex === 0 && q !== el) q.tabIndex = -1;
        el.tabIndex = 0;
        if (!quiet && el.matches(':focus-visible')) open(el, { keys: true });
      } else if (cur && !card.contains(e.target)) close();
    });
    document.addEventListener('focusout', (e) => { if (mark(e) && cur && !pinned && !e.relatedTarget) close(); });
    document.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'Escape' && cur) { e.preventDefault(); close(true); return; }
      const el = mark(e);
      if (el) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(el, { pin: true, inside: true }); return; }
        const step = { ArrowRight: 1, ArrowLeft: -1, Home: -1e9, End: 1e9 }[e.key];
        if (!step || e.shiftKey) return;
        const list = (seen.get(el.closest(SELECT))?.marks || []).filter((q) => !folded(q) && q.getClientRects().length);
        const to = list[Math.max(0, Math.min(list.length - 1, list.indexOf(el) + step))];
        e.preventDefault();
        if (to && to !== el) { pinned = false; to.focus(); }
      } else if (e.key === 'Tab' && cur && card.contains(e.target)) { // 卡片排在正文末尾，走出两头就回到那个词
        const f = [...card.querySelectorAll('a,button')], a = document.activeElement;
        if (e.shiftKey ? a === f[0] || a === card : a === f[f.length - 1]) { e.preventDefault(); close(true); }
      }
    });
    document.addEventListener('toggle', (e) => { const s = e.target.closest && seen.get(e.target.closest(SELECT)); if (s) stop(s.marks); if (cur && folded(cur)) close(); }, true);
    addEventListener('resize', () => { if (cur) place(); });
    addEventListener('molastria:zoom', () => { if (cur) requestAnimationFrame(() => cur && place()); });
    // 复制成带格式的文字时，不把虚线带出去
    document.addEventListener('copy', () => { document.documentElement.classList.add('gl-copy'); setTimeout(() => document.documentElement.classList.remove('gl-copy'), 0); });
  }

  // ── 开始 ────────────────────────────────────────────────────────────────
  addEventListener('storage', (e) => { if (e.key !== KEY) return; if (isOff()) unmark(); else sweep(); }); // 在别的标签页里开关
  addEventListener('pageshow', (e) => { if (e.persisted) { if (isOff()) unmark(); else sweep(); } });
  mo.observe(home(), { childList: true, subtree: true });
  sweep();
  window.MOLASTRIA_GLOSS = {
    /** 正文容器换了内容而没有增删元素时，手动重标。 */
    refresh() { unmark(); sweep(); },
    on() { try { localStorage.removeItem(KEY); } catch { /* 存不了就只在这一页生效 */ } sweep(); },
    off() { try { localStorage.setItem(KEY, 'off'); } catch { /* 同上 */ } unmark(); },
    stats,
  };
})();
