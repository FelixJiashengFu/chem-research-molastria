// Download card for eligible desktop and tablet browsers. The single-file edition preloads this factory.
window.__MOLASTRIA_DOWNLOAD_CARD__ = function ({ tablet, link, root }) {
  const FOLD = 'molastria-dl-folded', QUIET = 'molastria-dl-quiet';
  const offline = location.protocol === 'file:' || !!window.__CHEM_LOCATION__; // disk copy or single-file build
  const arrow = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14"/></svg>`;
  const plus = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M12 8.5v7M8.5 12h7"/></svg>`;
  const icon = tablet ? plus : arrow, to = tablet ? '#home-screen' : '';
  const dl = document.createElement('aside');
  dl.className = 'cr-dl';
  if (tablet) dl.dataset.variant = 'home';
  dl.setAttribute('aria-label', tablet ? '添加到主屏幕' : '桌面版下载');
  dl.innerHTML = `<a class="cr-dl-card" href="${offline ? `https://molastria.com/download/${to}` : link(`download/index.html${to}`)}"${offline ? ' target="_blank" rel="noopener"' : ''}><span class="cr-dl-ic">${icon(18)}</span><span class="cr-dl-tx"><b>${tablet ? '添加到主屏幕' : '下载桌面版'}</b><small>${tablet ? '全屏使用 · 离线可读' : /Mac/.test(navigator.userAgent) ? 'macOS · Windows' : 'Windows · macOS'}</small></span></a>`
    + `<button type="button" class="cr-dl-x" aria-label="${tablet ? '收起添加到主屏幕卡片' : '收起下载卡片'}" title="收起"><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="m3 3 6 6M9 3 3 9"/></svg></button>`
    + `<button type="button" class="cr-dl-fab" aria-label="${tablet ? '展开添加到主屏幕卡片' : '展开桌面版下载'}" title="${tablet ? '添加到主屏幕' : '下载桌面版'}">${icon(19)}</button>`;
  const setDlClearance = (value) => root.style.setProperty('--cr-dl-clearance', value);
  let place = () => {};
  const fold = (on, focus) => {
    dl.dataset.folded = String(on);
    try { if (on) localStorage.setItem(FOLD, '1'); else localStorage.removeItem(FOLD); } catch {}
    place();
    if (focus) dl.querySelector(on ? '.cr-dl-fab' : '.cr-dl-card').focus();
  };
  try { dl.dataset.folded = String(localStorage.getItem(FOLD) === '1' || sessionStorage.getItem(QUIET) === '1'); } catch { dl.dataset.folded = 'false'; }
  // 开始用页面了（往下翻过大半屏，或者在正文里打字、改选项）就自己收成角落的圆钮，这个会话里后面的页面也从圆钮开始：
  // 整张卡会压住工具页的按钮和表格。只记在 sessionStorage，不算用户自己收起；点圆钮展开以后，这一页不再自己收。
  let stay = false;
  const quiet = () => {
    if (stay || dl.dataset.folded === 'true' || dl.contains(document.activeElement)) return;
    dl.dataset.folded = 'true';
    try { sessionStorage.setItem(QUIET, '1'); } catch {}
    place();
  };
  addEventListener('scroll', () => { if (scrollY > innerHeight * 0.6) quiet(); }, { passive: true });
  document.addEventListener('input', (e) => { if (e.target.closest?.('main')) quiet(); });
  dl.querySelector('.cr-dl-x').addEventListener('click', () => { stay = true; fold(true, true); });
  dl.querySelector('.cr-dl-fab').addEventListener('click', () => { stay = true; fold(false, true); });
  document.body.append(dl);
  // Keep clear of the page: start right of a fixed or sticky left column (atlas sidebar, handbook contents), stay
  // hidden where the corner holds an embedded app or another pinned element (radar, qchem), and give scrolling
  // pages room at the end so their footer can scroll above the card.
  // 收成圆钮以后，正文左边的空白放不下它（1280 px 宽的窗口只留 40 px）就缩小一号，放进那条空白里，不压每行的头几个字。
  const fab = dl.querySelector('.cr-dl-fab');
  /** 正文左边空着多宽，从左栏的右边 start 算起。边距有的页面写在 main 上，有的写在里面一层，所以直接量标题和段落。 */
  const margin = (start) => {
    let x = Infinity;
    for (const el of document.querySelectorAll('main :is(h1,h2,h3,p)')) {
      const r = el.getBoundingClientRect(); // 2 px 以下的是只给读屏软件的标题
      if (r.width > 2 && r.left >= start && r.left < x) x = r.left;
    }
    return x - start;
  };
  const space = document.createElement('div');
  space.className = 'cr-dl-space';
  space.setAttribute('aria-hidden', 'true');
  const pinned = (el) => {
    if (el.closest('.cr-bg, .cr-header')) return null;
    for (; el && el !== document.body && el !== root; el = el.parentElement) if (/fixed|sticky/.test(getComputedStyle(el).position)) return el;
    return null;
  };
  const under = (x, y) => document.elementsFromPoint(Math.max(0, Math.min(x, innerWidth - 1)), Math.max(0, Math.min(y, innerHeight - 1))).filter((el) => !dl.contains(el));
  place = () => {
    if (getComputedStyle(dl).display === 'none') {
      space.remove();
      setDlClearance('0px');
      return;
    }
    const zoom = parseFloat(root.style.zoom) || 1;
    let start = 0;
    for (const x of [8, 40, 120]) for (const el of under(x, innerHeight - 40).slice(0, 3)) {
      const r = pinned(el)?.getBoundingClientRect(); // a column: near the left edge, narrow, tall
      if (r && r.left < 160 && r.width < innerWidth * 0.45 && r.height > innerHeight * 0.3) start = Math.max(start, r.right);
    }
    // 18 px 的边、44 px 的圆钮，再隔开一点。小的一号是 32 px，空白连它也放不下（窄窗口里 28 px）时最小到 24 px
    const free = dl.dataset.folded === 'true' ? margin(start) / zoom : Infinity, small = free < 66, size = Math.max(24, Math.min(32, free - 4));
    for (const [el, px] of [[fab, size], [fab.firstChild, size / 2]]) el.style.width = el.style.height = small ? `${px}px` : '';
    dl.style.setProperty('--cr-dl-left', `${Math.round(start / zoom + (small ? Math.max(0, Math.min(4, (free - size) / 2)) : 18))}px`);
    const b = dl.getBoundingClientRect();
    const blocked = b.right > innerWidth || [0.12, 0.5, 0.88].some((f) => under(b.left + b.width * f, b.top + b.height / 2).some((el) => el.tagName === 'IFRAME' || pinned(el)));
    dl.toggleAttribute('data-blocked', blocked);
    if (blocked || dl.dataset.folded === 'true' || !b.height) {
      setDlClearance('0px');
    } else {
      setDlClearance(`calc(${Math.ceil(b.height / zoom) + 34}px + env(safe-area-inset-bottom, 0px))`);
    }
    if (!blocked && getComputedStyle(document.body).display === 'block' && root.scrollHeight > innerHeight + 4) document.body.append(space); else space.remove();
  };
  let wait = 0;
  const later = () => { clearTimeout(wait); wait = setTimeout(place, 200); };
  requestAnimationFrame(place);
  addEventListener('load', () => { place(); setTimeout(place, 1200); });
  new ResizeObserver(later).observe(document.body); // pages that render their columns after load
  addEventListener('resize', later);
  addEventListener('molastria:zoom', later);
  // Clear stale scroll padding immediately when the layout switches to phone mode.
  matchMedia(tablet ? '(max-width:599px)' : '(max-width:760px)').addEventListener?.('change', place);
  addEventListener('scroll', later, { passive: true });
  document.addEventListener('chemhub:i18n', later);
  return dl;
};
