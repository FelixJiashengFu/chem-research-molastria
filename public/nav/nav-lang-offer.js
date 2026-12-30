/* 第一次来、浏览器的语言里没有中文的人：角上一张小卡片，一个按钮换成英文，一个 × 留在中文。
   不自动切换：网址还是中文页的地址，搜索引擎的爬虫多半用英文环境，自动切换会让中文页被当成英文收录
   （英文版另有 ?lang=en 的地址，见 docs/DECISIONS.md 2026-11-11）。选过语言或关掉过提示的人不再看到它（molastria-lang-offer）。
   卡片浮在页面上，不占位置，页面不会因为它往下跳；首页等进入动画放完再出来。由 shared-nav.js 判断条件后按需载入。 */
(() => {
  'use strict';
  const header = document.querySelector('.cr-header'), root = document.documentElement;
  if (!header || document.querySelector('.cr-offer')) return;
  const css = document.createElement('style');
  css.textContent = '.cr-offer{position:fixed;right:18px;bottom:calc(18px + env(safe-area-inset-bottom,0px));z-index:58;display:flex;align-items:center;gap:4px;box-sizing:border-box;max-width:calc(var(--cr-layout-width,100vw) - 24px);padding:7px;border:1px solid var(--line-strong);border-radius:99px;background:var(--surface);box-shadow:var(--shadow);animation:cr-dl-in .35s ease-out both}'
    + '.cr-offer button{border:0;border-radius:99px;font:600 15px/1.3 var(--font-sans);cursor:pointer}'
    + '.cr-offer-go{min-height:44px;padding:8px 20px;background:var(--accent);color:var(--accent-ink)}.cr-offer-go:hover{background:var(--accent-hover)}'
    + '.cr-offer-x{flex:none;display:grid;place-items:center;width:44px;height:44px;padding:0;background:none;color:var(--ink-2)}.cr-offer-x:hover{background:var(--surface-2);color:var(--ink)}'
    + '.cr-offer button:focus-visible{outline:3px solid var(--focus-ring);outline-offset:2px}'
    + '.cr-offer[data-yield]{visibility:hidden}'
    + '@media (max-width:600px){.cr-offer{right:auto;left:50%;translate:-50% 0;bottom:calc(12px + env(safe-area-inset-bottom,0px));width:max-content}}'
    + '@media (prefers-reduced-motion:reduce){.cr-offer{animation:none}}@media print{.cr-offer{display:none}}';
  const bar = document.createElement('div');
  bar.className = 'cr-offer';
  bar.lang = 'en';
  bar.setAttribute('translate', 'no');
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Language');
  bar.innerHTML = '<button type="button" class="cr-offer-go">Read this site in English</button>'
    + '<button type="button" class="cr-offer-x" aria-label="Close and stay in Chinese"><svg width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="m3 3 6 6M9 3 3 9"/></svg></button>';
  // 键盘走到卡片底下的控件时先让开，别把焦点盖住
  const onFocusIn = (e) => {
    const a = bar.getBoundingClientRect(), b = e.target.getBoundingClientRect?.();
    bar.toggleAttribute('data-yield', !!b && !bar.contains(e.target) && !e.target.contains(bar) && b.left < a.right && b.right > a.left && b.top < a.bottom && b.bottom > a.top);
  };
  document.addEventListener('focusin', onFocusIn);
  const done = () => { try { localStorage.setItem('molastria-lang-offer', '1'); } catch { /* private mode */ } };
  bar.querySelector('.cr-offer-go').addEventListener('click', () => { done(); window.MolAstriaSwitchLang?.(); });
  bar.querySelector('.cr-offer-x').addEventListener('click', () => {
    done();
    document.removeEventListener('focusin', onFocusIn);
    const dismiss = window.MolAstriaA11y?.dismissOverlay;
    if (dismiss) dismiss(bar, { fallback: ['#main', 'main', '#cr-lang'] });
    else bar.remove();
  });
  let shown = false;
  const show = () => {
    if (shown) return;
    shown = true;
    document.head.append(css);
    header.after(bar); // 紧跟在顶栏后面：键盘和读屏软件一进页面就能碰到
  };
  if (root.dataset.entrance && root.dataset.entranceState !== 'done') {
    addEventListener('molastria:entrance-done', show, { once: true });
    setTimeout(show, 6000); // 进入动画的脚本没跑起来
  } else show();
})();
