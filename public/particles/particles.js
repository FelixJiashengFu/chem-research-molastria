// Outer MolAstria UI controller for /particles/: manages preset injection into Particle HIVE localStorage,
// WebGPU status detection, language sync, guide drawer, and iframe reload.
(function () {
  'use strict';

  var api = window.MOLASTRIA_PARTICLES;
  if (!api) return;

  var root = document.documentElement;
  var bar = document.getElementById('pt-bar');
  var summary = document.getElementById('pt-summary');
  var live = document.getElementById('pt-live');
  var frame = document.getElementById('particles-frame');
  var drawer = document.getElementById('pt-drawer');
  if (!bar || !summary || !frame || !drawer) return;

  // With site storage switched off in the browser, touching localStorage throws. Keep the choices for this page only,
  // so the page still draws; the simulator reads the presets from storage, so the summary says they cannot reach it.
  var blocked = false;
  var store = (function () {
    try { localStorage.getItem('molastria-motion'); return localStorage; } catch (_) {
      var mem = new Map();
      blocked = true;
      return {
        getItem: function (k) { return mem.has(k) ? mem.get(k) : null; },
        setItem: function (k, v) { mem.set(k, String(v)); },
        removeItem: function (k) { mem.delete(k); }
      };
    }
  })();

  var appUrl = 'app/index.html';
  var gpuState = { state: 'checking', labelZh: '检测 WebGPU…', labelEn: 'Checking WebGPU…', detail: '' };
  var drawerOpen = false;
  var drawerDlg = null;
  var copiedTimer = null;
  var yamlStatus = '';

  function ensureDrawerDialog() {
    var DC = window.MolAstriaDialogController || window.MolAstriaDialog;
    if (drawerDlg || !DC || typeof DC.create !== 'function') return drawerDlg;
    drawerDlg = DC.create({
      getPanel: function () { return drawer; },
      isOpen: function () { return drawerOpen && !drawer.hidden; },
      onClose: function (focusBack) { closeDrawer(focusBack); },
      modal: true,
      controlsId: 'pt-drawer',
      trigger: function () { return document.getElementById('pt-guide'); },
      fallbackFocus: function () { return document.getElementById('pt-guide'); },
    });
    return drawerDlg;
  }

  function openDrawer() {
    if (drawerOpen) return;
    drawerOpen = true;
    render();
    var dlg = ensureDrawerDialog();
    if (dlg) {
      dlg.open(undefined, function () { return document.getElementById('pt-close') || drawer; });
    } else {
      var target = document.getElementById('pt-close') || drawer;
      if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
    }
  }

  function closeDrawer(focusBack) {
    if (!drawerOpen) return;
    drawerOpen = false;
    render();
    var dlg = ensureDrawerDialog();
    if (dlg) {
      dlg.close(focusBack);
    } else if (focusBack) {
      var guideBtn = document.getElementById('pt-guide');
      if (guideBtn) guideBtn.focus();
    }
  }

  function isMotionReduced() {
    if (root.dataset.motion === 'off') return true;
    var saved = store.getItem('molastria-motion');
    if (saved === 'off') return true;
    if (saved === 'on') return false;
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  var paused = isMotionReduced();
  var hasStarted = !paused;

  function syncFrameMotion() {
    try {
      if (frame.contentWindow) {
        frame.contentWindow.postMessage({ type: 'molastria:particles-motion', paused: paused }, location.origin);
      }
    } catch (_) {}
  }

  function setPaused(next, opts) {
    var want = !!next;
    var wasStarted = hasStarted;
    paused = want;
    if (!paused) hasStarted = true;
    render();
    syncFrameMotion();
    if (!opts || opts.announce !== false) {
      if (paused) announce(L('粒子模拟已暂停', 'Particle simulation paused'));
      else if (!wasStarted) announce(L('粒子模拟已开始', 'Particle simulation started'));
      else announce(L('粒子模拟已继续', 'Particle simulation resumed'));
    }
  }

  function announce(msg) {
    if (!live || !msg) return;
    live.textContent = '';
    requestAnimationFrame(function () { live.textContent = msg; });
  }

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

  function findPreset(id) {
    if (!id) return null;
    for (var i = 0; i < api.PRESETS.length; i++) {
      if (api.PRESETS[i].id === id) return api.PRESETS[i];
    }
    return null;
  }

  function requestedPresetId() {
    var m = /[?&]preset=([a-z0-9-]+)/i.exec(location.search);
    if (m && findPreset(m[1])) return m[1];
    var h = (location.hash || '').replace(/^#\/?/, '');
    if (h && findPreset(h)) return h;
    return null;
  }

  function currentActivePreset() {
    var activeId = api.activePresetId(store);
    return findPreset(activeId);
  }

  function reloadFrame() {
    try {
      if (frame.contentWindow && frame.src) {
        frame.contentWindow.location.replace(appUrl);
        return;
      }
    } catch (_) {
      // Fallback to assigning src below.
    }
    frame.src = appUrl;
  }

  function selectPreset(id, shouldReload) {
    var preset = findPreset(id);
    if (!preset) return;
    api.applyPresetToStorage(store, preset);
    yamlStatus = '';
    if (typeof window.MolAstriaActivity === 'function') {
      try { window.MolAstriaActivity('play'); } catch (_) {}
    }
    render();
    announce(L('已切换到预设：' + preset.nameZh, 'Switched preset to ' + preset.nameEn));
    if (shouldReload) reloadFrame();
  }

  function resetToDefault() {
    api.clearRecentPreset(store);
    yamlStatus = '';
    render();
    announce(L('已恢复内置默认模拟配置', 'Reset to built-in default simulation'));
    reloadFrame();
  }

  function initStorageAndFrame() {
    var requested = requestedPresetId();
    if (requested) {
      api.applyPresetToStorage(store, findPreset(requested));
    } else if (store.getItem(api.STORAGE_KEYS.RECENT_KEY) === null) {
      // First visit: seed the Lennard-Jones Argon fluid so Particle HIVE starts with an active interaction.
      api.applyPresetToStorage(store, api.PRESETS[0]);
    }
    render();
    frame.src = appUrl;
  }

  function preserveFocus(container, fn, opts) {
    return window.MolAstriaWidgets && typeof window.MolAstriaWidgets.preserveFocus === 'function'
      ? window.MolAstriaWidgets.preserveFocus(container, fn, opts)
      : fn();
  }

  function cssEscapeVal(val) {
    var str = String(val);
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(str);
    return str.replace(/["\\]/g, '\\$&');
  }

  function barFocusKey(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.hasAttribute('data-preset')) {
      return 'button[data-preset="' + cssEscapeVal(el.getAttribute('data-preset') || '') + '"]';
    }
    if (el.id) return '#' + cssEscapeVal(el.id);
    if (el.tagName === 'A' && el.hasAttribute('href')) {
      return 'a[href="' + cssEscapeVal(el.getAttribute('href') || '') + '"]';
    }
    return null;
  }

  function render() {
    var active = currentActivePreset();
    var presetButtons = api.PRESETS.map(function (p) {
      var on = active && active.id === p.id;
      return (
        '<button type="button" class="pt-preset' + (on ? ' is-active' : '') + '"' +
        ' data-preset="' + esc(p.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
        '<span>' + esc(L(p.nameZh, p.nameEn)) + '</span>' +
        '<small>' + esc(L(p.tagZh, p.tagEn)) + '</small>' +
        '</button>'
      );
    }).join('');

    var pauseIcon = paused
      ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5l9 5.5-9 5.5V2.5z"></path></svg>'
      : '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="2.5" width="3.5" height="11" rx="0.8"></rect><rect x="9.5" y="2.5" width="3.5" height="11" rx="0.8"></rect></svg>';
    var pauseLabel = paused
      ? (hasStarted ? L('继续', 'Resume') : L('开始模拟', 'Start simulation'))
      : L('暂停', 'Pause');

    document.title = L(
      'GPU 粒子力场 · WebGPU 万级粒子与多体势实时模拟 · MolAstria',
      'GPU Particle HIVE · Real-Time WebGPU Particle & Many-Body Force-Field Simulator · MolAstria'
    );
    preserveFocus(bar, function () {
      bar.innerHTML =
        '<div class="pt-head">' +
          '<h1 class="pt-title">' + esc(L('GPU 粒子力场', 'GPU Particle HIVE')) + '</h1>' +
          '<span class="pt-gpu-pill" data-state="' + esc(gpuState.state) + '" title="' + esc(gpuState.detail || '') + '">' +
            esc(L(gpuState.labelZh, gpuState.labelEn)) +
          '</span>' +
        '</div>' +
        '<div class="pt-presets" role="group" aria-label="' + esc(L('物理与化学模拟预设', 'Physics & chemistry simulation presets')) + '">' +
          presetButtons +
        '</div>' +
        '<div class="pt-actions">' +
          '<button type="button" class="pt-btn pt-pause" id="pt-pause" aria-pressed="' + (paused ? 'true' : 'false') + '">' +
            pauseIcon + '<span>' + esc(pauseLabel) + '</span>' +
          '</button>' +
          '<a class="pt-btn" href="../dance/index.html">Particle/Dance v0.14.0</a>' +
          '<button type="button" class="pt-btn" id="pt-reset">' + esc(L('恢复默认', 'Reset')) + '</button>' +
          '<button type="button" class="pt-btn" id="pt-guide" aria-expanded="' + (drawerOpen ? 'true' : 'false') + '" aria-controls="pt-drawer">' +
            esc(L('指南与 YAML', 'Guide & YAML')) +
          '</button>' +
          '<a class="pt-btn" href="' + appUrl + '" target="_blank" rel="noopener">' +
            esc(L('新窗口', 'Standalone')) + ' <i class="ico-ext" aria-hidden="true"></i>' +
          '</a>' +
        '</div>';
    }, { getKey: barFocusKey });

    var stored = typeof api.activeStoredYaml === 'function' ? api.activeStoredYaml(store) : null;
    var activeYaml = (stored && stored.yaml) || (active && active.yaml) || '';
    var info = typeof api.summarizeYaml === 'function' && activeYaml ? api.summarizeYaml(activeYaml) : null;
    var paramChips = '';
    if (info) {
      var items = [];
      if (info.count != null) items.push(esc(L('粒子 ', 'N=') + info.count.toLocaleString()));
      if (info.dT) items.push('dT=' + esc(info.dT));
      items.push(esc(info.dimensions));
      if (info.box) items.push(esc(L('盒 ', 'Box ') + info.box));
      if (info.potentials && info.potentials.length) items.push(esc(info.potentials.join(' + ')));
      if (items.length) {
        paramChips = '<ul class="pt-params" aria-label="' + esc(L('力场参数摘要', 'Force-field parameter summary')) + '">' +
          items.map(function (t) { return '<li>' + t + '</li>'; }).join('') +
        '</ul>';
      }
    }

    summary.setAttribute('aria-label', L('当前模拟参数摘要', 'Active simulation parameters'));
    if (active) {
      summary.innerHTML =
        '<span><strong>' + esc(L(active.nameZh, active.nameEn)) + '</strong> · ' +
        esc(L(active.summaryZh, active.summaryEn)) + '</span>' +
        paramChips;
    } else {
      summary.innerHTML =
        '<span><strong>' + esc(L('当前：内置默认或自定义 YAML 配置', 'Active: built-in default or custom YAML project')) + '</strong> · ' +
        esc(L('点击上方预设即可一键注入经典力场算例，或在“指南与 YAML”抽屉中直接编辑并应用。', 'Pick any preset above or edit and apply your own YAML in the Guide & YAML drawer.')) +
        '</span>' +
        paramChips;
    }

    if (blocked) {
      summary.insertAdjacentHTML('beforeend', '<span>' + esc(L(
        '这个浏览器关掉了网站存储，预设传不进模拟器，模拟器也可能打不开。在浏览器设置里允许本站存储，再刷新一次。',
        'Site storage is switched off in this browser, so presets cannot reach the simulator and it may not start. Allow storage for this site in the browser settings and reload.'
      )) + '</span>');
    }

    renderDrawer(active, stored);
  }

  function renderDrawer(active, stored) {
    if ('inert' in frame) frame.inert = drawerOpen;
    if (!drawerOpen) {
      drawer.hidden = true;
      return;
    }
    preserveFocus(drawer, function () {
      drawer.hidden = false;

      var shownPreset = active || api.PRESETS[0];
      var shownFilename = (stored && stored.filename) || shownPreset.filename;
      var shownYaml = (stored && stored.yaml) || shownPreset.yaml;
      drawer.setAttribute('aria-labelledby', 'pt-drawer-title');
      drawer.setAttribute('aria-label', L('Particle HIVE 使用指南与 YAML 配置', 'Particle HIVE guide and YAML configuration'));
      drawer.innerHTML =
        '<div class="pt-drawer-head">' +
          '<h2 id="pt-drawer-title">' + esc(L('Particle HIVE 使用指南与力场原理', 'Particle HIVE Guide & Force Models')) + '</h2>' +
          '<button type="button" class="pt-close" id="pt-close" aria-label="' + esc(L('关闭指南', 'Close guide')) + '">&times;</button>' +
        '</div>' +
        '<section class="pt-sec">' +
          '<h3>' + esc(L('1. 如何在内置面板里交互', '1. Interactive Controls Inside the Canvas')) + '</h3>' +
          '<ul>' +
            '<li>' + L(
              '<strong>视角操作：</strong>2D 模式下中键/右键拖拽平移、滚轮缩放；3D 预设（三维 LJ 混合流体）支持鼠标拖拽旋转视角。',
              '<strong>Camera:</strong> Pan/zoom in 2D presets with drag and scroll; orbit in 3D in the <em>3D LJ Mixture</em> preset.'
            ) + '</li>' +
            '<li>' + L(
              '<strong>Live Parameters &amp; Config file：</strong>左侧栏支持边算边改 <code>count</code>、<code>dT</code>、力场系数或直接编辑 YAML 并重新应用。',
              '<strong>Live Parameters &amp; Config file:</strong> Edit particle count, time step <code>dT</code>, force constants, or full YAML live from the left sidebar.'
            ) + '</li>' +
            '<li>' + L(
              '<strong>Visual options &amp; Simulation Stats：</strong>右侧栏可按粒子类型、速率或受力大小着色，启用 DBSCAN 簇检测与实时均方速率（MSQV）曲线。',
              '<strong>Visual options &amp; Simulation Stats:</strong> Color by type/velocity/force, enable DBSCAN cluster detection, and inspect live MSQV statistics.'
            ) + '</li>' +
          '</ul>' +
        '</section>' +
        '<section class="pt-sec">' +
          '<h3>' + esc(L('2. GPU 计算管线与势函数', '2. GPU Compute Pipeline & Potentials')) + '</h3>' +
          '<p>' + L(
            '每帧在 WebGPU 计算着色器中依次执行：网格空间哈希分桶 &rarr; GPU 双调排序（Bitonic Sort）&rarr; 局部邻域遍历求力与速度 Verlet 积分 &rarr; 粒子渲染。',
            'Each frame runs in WebGPU compute shaders: uniform spatial grid hashing &rarr; GPU bitonic sort &rarr; neighbor-list force accumulation &amp; Velocity Verlet integration &rarr; instanced rendering.'
          ) + '</p>' +
          '<ul>' +
            '<li><code>lennardJones</code>: 24&epsilon;[2(&sigma;/r)<sup>12</sup> &minus; (&sigma;/r)<sup>6</sup>]/r &nbsp;' + esc(L('（稀有气体与非极性液体）', '(noble gases & non-polar fluids)')) + '</li>' +
            '<li><code>morse</code>: &minus;2aD<sub>e</sub>e<sup>&minus;a(r&minus;r<sub>e</sub>)</sup>(1 &minus; e<sup>&minus;a(r&minus;r<sub>e</sub>)</sup>) &nbsp;' + esc(L('（短程成键与自组装）', '(short-range bonding & assembly)')) + '</li>' +
            '<li><code>tersoff_simple</code>: ' + esc(L('依赖局部配位数的简化键序多体势', 'coordination-dependent simplified bond-order many-body potential')) + '</li>' +
            '<li><code>gravity</code>: ' + esc(L('沿 y 轴施加恒定外场重力', 'constant vertical external field along y')) + '</li>' +
          '</ul>' +
        '</section>' +
        '<section class="pt-sec">' +
          '<div class="pt-yaml-head">' +
            '<h3>' + esc(L('3. 当前预设 YAML：', '3. Active Preset YAML: ') + shownFilename) + '</h3>' +
            '<div class="pt-yaml-actions">' +
              '<button type="button" class="pt-btn" id="pt-apply-yaml">' + esc(L('应用 YAML', 'Apply YAML')) + '</button>' +
              '<button type="button" class="pt-btn" id="pt-copy-yaml">' + esc(L('复制 YAML', 'Copy YAML')) + '</button>' +
              '<button type="button" class="pt-btn" id="pt-export-yaml">' + esc(L('导出 .yml', 'Export .yml')) + '</button>' +
            '</div>' +
          '</div>' +
          '<label class="pt-yaml-label" for="pt-yaml-editor">' + esc(L('使用键盘编辑力场 YAML 配置，点击“应用 YAML”即可重载模拟：', 'Edit the force-field YAML with keyboard and choose Apply YAML to reload the simulation:')) + '</label>' +
          '<textarea id="pt-yaml-editor" class="pt-yaml-editor" spellcheck="false">' + esc(shownYaml) + '</textarea>' +
          (yamlStatus ? '<p class="pt-yaml-msg" role="status" aria-live="polite">' + esc(yamlStatus) + '</p>' : '') +
        '</section>' +
        '<section class="pt-sec">' +
          '<h3>' + esc(L('延伸阅读 · MolAstria 相关模块', 'Further Reading on MolAstria')) + '</h3>' +
          '<div class="pt-links">' +
            '<a class="pt-chip-link" href="../md/index.html">' + esc(L('分子动力学与自由能十章', 'MD & Free Energy (10 Chapters)')) + '</a>' +
            '<a class="pt-chip-link" href="../workbench/index.html">' + esc(L('计算化学工作台', 'Computational Workbench')) + '</a>' +
          '</div>' +
        '</section>' +
        '<div class="pt-credit">' +
          L(
            '致谢与许可：模拟内核集成了 Danielle Voznyy 开源的 <a href="https://github.com/0ffz/particle-hive" target="_blank" rel="noopener">0ffz/particle-hive <i class="ico-ext" aria-hidden="true"></i></a>（<a href="app/LICENSE" target="_blank" rel="noopener">MIT 协议</a>），并包含 MolAstria 贡献的归约越界修复、粒子簇映射修复、网格归一化与 WebGPU 自检优化（上游 PR #11）。',
            'Attribution &amp; License: Powered by <a href="https://github.com/0ffz/particle-hive" target="_blank" rel="noopener">0ffz/particle-hive <i class="ico-ext" aria-hidden="true"></i></a> by Danielle Voznyy (<a href="app/LICENSE" target="_blank" rel="noopener">MIT License</a>), enhanced with GPU reduction bounds fixes, cluster index mapping, wall-bounds safety, and WebGPU pre-check UX (upstream PR #11).'
          ) +
        '</div>';
    }, { fallback: '#pt-guide' });
  }

  bar.addEventListener('click', function (ev) {
    if (ev.target.closest('#pt-pause')) {
      setPaused(!paused);
      return;
    }
    var presetBtn = ev.target.closest('[data-preset]');
    if (presetBtn) {
      selectPreset(presetBtn.getAttribute('data-preset'), true);
      return;
    }
    if (ev.target.closest('#pt-reset')) {
      resetToDefault();
      return;
    }
    if (ev.target.closest('#pt-guide')) {
      if (drawerOpen) closeDrawer(true);
      else openDrawer();
    }
  });

  frame.addEventListener('load', syncFrameMotion);

  window.addEventListener('message', function (ev) {
    if (ev.origin !== location.origin) return;
    if (!ev.data || ev.data.type !== 'molastria:particles-state') return;
    if (typeof ev.data.paused === 'boolean' && ev.data.paused !== paused) {
      paused = ev.data.paused;
      if (!paused) hasStarted = true;
      render();
    }
  });

  window.addEventListener('molastria:motion', function (ev) {
    var reduced = typeof (ev.detail && ev.detail.reduced) === 'boolean' ? ev.detail.reduced : isMotionReduced();
    if (reduced !== paused) setPaused(reduced);
  });

  drawer.addEventListener('click', function (ev) {
    if (ev.target.closest('#pt-close')) {
      closeDrawer(true);
      return;
    }
    var editor = document.getElementById('pt-yaml-editor');
    var active = currentActivePreset();
    var stored = typeof api.activeStoredYaml === 'function' ? api.activeStoredYaml(store) : null;
    var filename = (stored && stored.filename) || (active && active.filename) || api.PRESETS[0].filename;
    var yamlText = editor ? editor.value : ((stored && stored.yaml) || (active && active.yaml) || api.PRESETS[0].yaml);

    if (ev.target.closest('#pt-apply-yaml')) {
      try {
        api.applyCustomYamlToStorage(store, filename, yamlText);
        yamlStatus = L('已应用 YAML 并重载模拟。', 'Applied YAML and reloaded simulation.');
        render();
        announce(yamlStatus);
        reloadFrame();
      } catch (err) {
        yamlStatus = L('无法应用 YAML：', 'Cannot apply YAML: ') + String(err && err.message || err);
        render();
        announce(yamlStatus);
      }
      return;
    }
    var copyBtn = ev.target.closest('#pt-copy-yaml');
    if (copyBtn) {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(yamlText).then(function () {
          copyBtn.textContent = L('已复制', 'Copied');
          announce(L('已复制当前 YAML 配置', 'Copied active YAML configuration'));
          clearTimeout(copiedTimer);
          copiedTimer = setTimeout(function () {
            var btn = document.getElementById('pt-copy-yaml');
            if (btn) btn.textContent = L('复制 YAML', 'Copy YAML');
          }, 1500);
        }).catch(function () {});
      }
      return;
    }
    if (ev.target.closest('#pt-export-yaml')) {
      var blob = new Blob([yamlText], { type: 'text/yaml;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      announce(L('已导出 YAML 文件：' + filename, 'Exported YAML file: ' + filename));
    }
  });

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && drawerOpen && !ensureDrawerDialog()) {
      closeDrawer(true);
    }
  });

  new MutationObserver(function () { render(); }).observe(root, { attributes: true, attributeFilter: ['lang'] });

  (async function probeWebGpu() {
    if (!navigator.gpu || typeof navigator.gpu.requestAdapter !== 'function') {
      gpuState = {
        state: 'warn',
        labelZh: '浏览器未开启 WebGPU',
        labelEn: 'WebGPU Unavailable',
        detail: 'Requires Chrome, Edge, Brave, or Firefox with WebGPU enabled',
      };
      render();
      return;
    }
    try {
      var adapter = await navigator.gpu.requestAdapter();
      if (!adapter) {
        gpuState = {
          state: 'warn',
          labelZh: '无可用 GPU 适配器',
          labelEn: 'No GPU Adapter',
          detail: 'navigator.gpu.requestAdapter() returned null',
        };
      } else {
        var info = adapter.info || {};
        var name = info.description || info.architecture || info.vendor || '';
        gpuState = {
          state: 'ok',
          labelZh: 'WebGPU 就绪',
          labelEn: 'WebGPU Ready',
          detail: name,
        };
      }
    } catch (e) {
      gpuState = {
        state: 'warn',
        labelZh: 'WebGPU 受限',
        labelEn: 'WebGPU Error',
        detail: String(e && e.message || e),
      };
    }
    render();
  })();

  initStorageAndFrame();
})();
