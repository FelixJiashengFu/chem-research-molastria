// MolAstria outer shell controller for /dft/history/: embeds the vendored exc-functional-history rotating dial,
// synchronizes light/dark theme, language, and deep-link node hash via same-origin postMessage.
(function () {
  'use strict';

  var root = document.documentElement;
  var bar = document.getElementById('exch-bar');
  var frame = document.getElementById('exc-frame');
  if (!bar || !frame) return;

  var ROUTES = [
    { r: 0, start: 'notation', zh: 'I 存在与定义', en: 'I Foundations' },
    { r: 1, start: 'ac', zh: 'II 精确表示', en: 'II Exact forms' },
    { r: 2, start: 'lo', zh: 'III 约束与极限', en: 'III Bounds & limits' },
    { r: 3, start: 'tf', zh: 'IV 约束构造', en: 'IV Construction' },
    { r: 4, start: 'qc-goals', zh: 'V 量子计算', en: 'V Quantum' },
    { r: 5, start: 'ml-problem', zh: 'VI 机器学习', en: 'VI Machine learning' },
    { r: 6, start: 'routes', zh: 'VII 全景与未解', en: 'VII Big picture' },
  ];

  var ALLOWED_NODE = /^[a-z0-9-]+$/i;
  var EXC_LANGS = /^(zh|en|de|ja|ru|fr)$/;
  var activeRoute = 0;
  var activeNode = 'notation';
  var frameReady = false;
  var pendingNode = null;

  function isEn() {
    return root.lang === 'en';
  }

  function L(zh, en) {
    return isEn() ? en : zh;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function resolvedTheme() {
    var t = root.dataset.theme;
    if (t === 'dark' || t === 'light') return t;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function initialLang() {
    var m = /[?&]excLang=([a-z]{2})\b/.exec(location.search);
    if (m && EXC_LANGS.test(m[1])) return m[1];
    return isEn() ? 'en' : 'zh';
  }

  function initialNode() {
    var h = (location.hash || '').replace(/^#/, '');
    return h && ALLOWED_NODE.test(h) ? h : 'notation';
  }

  function postToFrame(payload) {
    if (!frame.contentWindow) return;
    if (!location.origin || location.origin === 'null') return;
    try {
      frame.contentWindow.postMessage(Object.assign({ type: 'exc-host' }, payload), location.origin);
    } catch (_) {}
  }

  function standaloneHref() {
    return 'app/index.html?lang=' + encodeURIComponent(isEn() ? 'en' : 'zh') + '&theme=' + encodeURIComponent(resolvedTheme()) + '#' + encodeURIComponent(activeNode);
  }

  function render() {
    document.title = L('E_xc[ρ] 数学研究史转盘 · 密度泛函理论 · MolAstria', 'E_xc[ρ] Functional History Dial · DFT · MolAstria');

    var routeBtns = ROUTES.map(function (item) {
      var on = activeRoute === item.r && activeNode !== 'ml-2026';
      return (
        '<button type="button" class="exch-route' + (on ? ' is-active' : '') + '"' +
        ' data-node="' + esc(item.start) + '" data-route="' + item.r + '"' +
        ' aria-pressed="' + (on ? 'true' : 'false') + '">' +
        esc(L(item.zh, item.en)) +
        '</button>'
      );
    }).join('') +
      '<button type="button" class="exch-route exch-route-new' + (activeNode === 'ml-2026' ? ' is-active' : '') + '"' +
      ' data-node="ml-2026" data-route="5" aria-pressed="' + (activeNode === 'ml-2026' ? 'true' : 'false') + '">' +
      esc(L('2026 前沿', '2026 Frontiers')) +
      '</button>';

    bar.innerHTML =
      '<div class="exch-head">' +
        '<a class="exch-back" href="../index.html"><i class="ico-ext ico-left" aria-hidden="true"></i> ' + esc(L('返回 DFT 专题', 'Back to DFT')) + '</a>' +
        '<h1 class="exch-title">' + esc(L('E_xc[ρ] 数学研究史转盘', 'E_xc[ρ] Functional History Dial')) + '</h1>' +
        '<span class="exch-pill">' + esc(L('1927–2026 · 7 路线 · 49 节点 · 6 语', '1927–2026 · 7 routes · 49 nodes · 6 langs')) + '</span>' +
      '</div>' +
      '<div class="exch-routes" role="group" aria-label="' + esc(L('七条研究路线快捷跳转', 'Quick jump across seven research routes')) + '">' +
        routeBtns +
      '</div>' +
      '<div class="exch-actions">' +
        '<a class="exch-link" id="exch-standalone" href="' + esc(standaloneHref()) + '" target="_blank" rel="noopener noreferrer">' +
          esc(L('全屏独立版', 'Standalone')) + ' <i class="ico-ext" aria-hidden="true"></i>' +
        '</a>' +
        '<a class="exch-link" href="https://github.com/FelixJiashengFu/exc-functional-history" target="_blank" rel="noopener noreferrer">' +
          'GitHub <i class="ico-ext" aria-hidden="true"></i>' +
        '</a>' +
      '</div>';
  }

  bar.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-node]');
    if (!btn) return;
    var node = btn.dataset.node;
    var route = Number(btn.dataset.route);
    if (!ALLOWED_NODE.test(node)) return;
    activeNode = node;
    if (Number.isInteger(route)) activeRoute = route;
    try { history.replaceState(null, '', '#' + node); } catch (_) {}
    render();
    if (!frameReady) pendingNode = node;
    postToFrame({ node: node });
  });

  frame.addEventListener('load', function () {
    frameReady = true;
    var msg = { theme: resolvedTheme() };
    if (pendingNode) { msg.node = pendingNode; pendingNode = null; }
    postToFrame(msg);
  });

  window.addEventListener('message', function (e) {
    if (e.source !== frame.contentWindow) return;
    if (location.origin && location.origin !== 'null' && e.origin !== location.origin) return;
    var d = e.data;
    if (!d || d.type !== 'exc-state') return;
    if (!frameReady) {
      frameReady = true;
      if (pendingNode && pendingNode !== d.node) {
        var n = pendingNode;
        pendingNode = null;
        postToFrame({ node: n, theme: resolvedTheme() });
        return;
      }
      pendingNode = null;
    }
    if (typeof d.node === 'string' && ALLOWED_NODE.test(d.node)) {
      activeNode = d.node;
      try { history.replaceState(null, '', '#' + d.node); } catch (_) {}
    }
    if (Number.isInteger(d.route) && d.route >= 0 && d.route < ROUTES.length) {
      activeRoute = d.route;
    }
    render();
  });

  window.addEventListener('hashchange', function () {
    var node = initialNode();
    if (node !== activeNode) {
      activeNode = node;
      postToFrame({ node: node });
      render();
    }
  });

  var lastLang = root.lang;
  var lastTheme = resolvedTheme();
  new MutationObserver(function () {
    var nextLang = root.lang;
    var nextTheme = resolvedTheme();
    var payload = {};
    var changed = false;
    if (nextTheme !== lastTheme) { lastTheme = nextTheme; payload.theme = nextTheme; changed = true; }
    if (nextLang !== lastLang) { lastLang = nextLang; payload.lang = nextLang === 'en' ? 'en' : 'zh'; changed = true; }
    if (changed) {
      render();
      postToFrame(payload);
    }
  }).observe(root, { attributes: true, attributeFilter: ['data-theme', 'lang'] });

  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var onMq = function () {
      var nextTheme = resolvedTheme();
      if (nextTheme !== lastTheme) {
        lastTheme = nextTheme;
        render();
        postToFrame({ theme: nextTheme });
      }
    };
    if (mq.addEventListener) mq.addEventListener('change', onMq);
  }

  activeNode = initialNode();
  render();
  frame.src = 'app/index.html?embed=1&lang=' + encodeURIComponent(initialLang()) + '&theme=' + encodeURIComponent(resolvedTheme()) + '#' + encodeURIComponent(activeNode);
  try { window.MolAstriaActivity && window.MolAstriaActivity('read'); } catch (_) {}
})();
