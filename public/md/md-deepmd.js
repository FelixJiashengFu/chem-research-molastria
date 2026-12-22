'use strict';
// An offline CPU simulation, not a downloaded trajectory. Atom order is fixed throughout.
(() => {
  const modelURL = document.currentScript?.src ? new URL('md-deepmd-model.js', document.currentScript.src).href : 'md-deepmd-model.js';
  const pairs = Array.from({length: 18}, (_, i) => i < 6 ? [i, (i + 1) % 6] : [Math.floor((i - 6) / 2), i]);
  const units = {t: 108, potential: 109, kinetic: 110, total: 111, temperature: 112, cc: 113, q3: 114};
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  async function engine() {
    if (!window.MD_CHAIR_MODEL) {
      await new Promise((resolve, reject) => {
        const el = document.createElement('script');
        el.src = modelURL;
        el.onload = resolve;
        el.onerror = reject;
        document.head.append(el);
      });
    }
    const bytes = Uint8Array.from(atob(window.MD_CHAIR_MODEL.wasm), (c) => c.charCodeAt(0));
    const {instance} = await WebAssembly.instantiate(bytes, {});
    return instance.exports;
  }

  function canvasSpace(canvas) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const ratio = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return {ctx, w, h};
  }

  // Orthographic projection, with bonds subdivided for depth ordering.
  function molecule(canvas, f, view) {
    const {ctx: c, w, h} = canvasSpace(canvas);
    if (!w || !h) return;
    const sx = Math.sin(view.yaw), cx = Math.cos(view.yaw);
    const sy = Math.sin(view.tilt), cy = Math.cos(view.tilt);
    const scale = Math.min(w / 6.4, h / 5.6) * view.zoom;
    const project = ([a, b, z]) => {
      const v = b * cx - a * sx;
      return [(a * cx + b * sx) * scale, -(v * sy + z * cy) * scale, z * sy - v * cy];
    };
    const xyz = Array.from({length: 18}, (_, i) => f.slice(i * 3, i * 3 + 3));
    const center = [0, 1, 2].map((j) => xyz.slice(0, 6).reduce((s, v) => s + v[j] / 6, 0));
    const p = xyz.map((r) => project(r.map((v, j) => v - center[j])));
    const objects = [];
    c.save();
    c.translate(w / 2, h / 2);
    for (const [i, j] of pairs) {
      if (!view.hydrogen && j >= 6) continue;
      const [x, y, z] = p[i], dx = p[j][0] - x, dy = p[j][1] - y, dz = p[j][2] - z;
      const radius = scale * (j < 6 ? .119 : .086);
      const k = radius / (Math.hypot(dx, dy) || 1);
      const gradient = c.createLinearGradient(x - dy * k, y + dx * k, x + dy * k, y - dx * k);
      gradient.addColorStop(0, '#325678');
      gradient.addColorStop(.65, j < 6 ? '#82baf0' : '#d1e4f6');
      gradient.addColorStop(1, j < 6 ? '#416b9e' : '#6e93b9');
      for (let t = 0; t < 1; t += .0625) {
        objects.push([z + (t + .03125) * dz, () => {
          c.strokeStyle = gradient;
          c.lineWidth = 2 * radius;
          c.lineCap = 'round';
          c.beginPath();
          c.moveTo(x + t * dx, y + t * dy);
          c.lineTo(x + (t + .063) * dx, y + (t + .063) * dy);
          c.stroke();
        }]);
      }
    }
    p.forEach(([x, y, z], i) => {
      if (i >= 6 && !view.hydrogen) return;
      const carbon = i < 6, size = carbon ? .417 : .263, r = scale * size;
      objects.push([z + size * .86, () => {
        const g = c.createRadialGradient(x - .31 * r, y - .47 * r, .01 * r, x, y, r * 1.055);
        const colors = carbon ? ['#e2f5ff', '#72bbff', '#3883d5', '#173970', '#618cc2']
          : ['#fff', '#fff', '#e3edf7', '#879eb9', '#dfeefe'];
        [0, .15, .51, .92, 1].forEach((v, j) => g.addColorStop(v, colors[j]));
        c.fillStyle = g;
        c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      }]);
    });
    objects.sort((a, b) => a[0] - b[0]).forEach((v) => v[1]());
    if (view.forces) p.forEach(([x, y], i) => {
      if (i >= 6 && !view.hydrogen) return;
      const [dx, dy] = project(f.slice(54 + i * 3, 57 + i * 3));
      const len = Math.hypot(dx, dy) * .25;
      if (len < 3) return;
      c.save(); c.translate(x, y); c.rotate(Math.atan2(dy, dx));
      c.fillStyle = '#ffcc76'; c.strokeStyle = '#633510';
      c.beginPath(); c.moveTo(0, -1.6); c.lineTo(len - 7, -1.6); c.lineTo(len - 7, -5);
      c.lineTo(len, 0); c.lineTo(len - 7, 5); c.lineTo(len - 7, 1.6); c.lineTo(0, 1.6);
      c.closePath(); c.fill(); c.stroke(); c.restore();
    });
    c.restore();
    c.fillStyle = '#c4daec'; c.font = '12px system-ui';
    c.fillRect(18, h - 22, scale, 1); c.fillRect(18, h - 25, 1, 7); c.fillRect(18 + scale, h - 25, 1, 7);
    c.fillText('1 Å', 18 + scale * .5 - 9, h - 30);
  }

  function chart(canvas, frames, cursor) {
    const {ctx: c, w, h} = canvasSpace(canvas);
    if (!w || !h) return;
    const ticks = Math.max(1, Math.ceil((frames.length - 1) / 100));
    const x = (i) => 39 + (w - 56) * i / (ticks * 100);
    let lo = 1.48, hi = 1.60;
    for (const f of frames) {
      if (f[units.cc] < lo) lo = Math.floor(f[units.cc] * 100) / 100;
      if (f[units.cc] > hi) hi = Math.ceil(f[units.cc] * 100) / 100;
    }
    const y = (v) => h - 25 - (h - 37) * (v - lo) / (hi - lo);
    c.fillStyle = '#aec8dd';
    c.font = '11px system-ui';
    c.textAlign = 'left';
    for (const level of [lo, (hi + lo) / 2, hi]) {
      c.fillText(level.toFixed(2), 0, y(level) + 4);
      c.fillStyle = '#2a4059'; c.fillRect(39, y(level), w - 56, 1); c.fillStyle = '#aec8dd';
    }
    c.fillText('0', 37, h - 5);
    c.textAlign = 'center'; c.fillText(ticks * 25, x(ticks * 50), h - 5);
    c.textAlign = 'right'; c.fillText(ticks * 50 + ' fs', w - 8, h - 5);
    c.lineWidth = 1.7; c.strokeStyle = '#81caff'; c.beginPath();
    frames.forEach((f, i) => c.lineTo(x(i), y(f[units.cc])));
    c.stroke();
    c.fillStyle = '#ffbf66'; c.fillRect(x(cursor), 6, 1, h - 27);
    c.beginPath(); c.arc(x(cursor), y(frames[cursor][units.cc]), 4, 0, Math.PI * 2); c.fill();
  }

  function download(frames, kind) {
    const csv = kind === 'csv';
    const rows = csv ? ['time_fs,potential_eV,kinetic_eV,total_eV,internal_K,mean_cc_A,abs_q3_A'] : [];
    for (const f of frames) {
      if (csv) rows.push(Array.from(f.slice(108)).join(','));
      else {
        rows.push('18', 'Properties=species:S:1:pos:R:3:forces:R:3 time_fs=' + f[108] + ' energy=' + f[109] + ' pbc="F F F"');
        for (let i = 0; i < 18; i++) rows.push([i < 6 ? 'C' : 'H', ...f.slice(3*i, 3*i+3), ...f.slice(54+3*i,57+3*i)].join(' '));
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.join('\n') + '\n'], {type: csv ? 'text/csv' : 'text/plain'}));
    a.download = 'cyclohexane-' + frames.length + '.' + kind;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  window.MolAstriaDP = (root, L) => {
    const get = (name) => root.querySelector('[data-dp="' + name + '"]');
    const button = (name, zh, en) => '<button type="button" data-dp="' + name + '">' + L(zh, en) + '</button>';
    const stat = (name, title, unit) => '<div><dt>' + title + '</dt><dd><span data-dp="' + name + '">—</span> <small>' + unit + '</small></dd></div>';
    root.innerHTML = '<div class="dp-main">' +
      '<div class="dp-stage">' +
      '<div class="dp-scene"><canvas data-dp="view" tabindex="0" role="application" aria-label="' + L('环己烷三维模型，拖动、按方向键或用下方按钮旋转，按加减键或按钮缩放','3D cyclohexane. Drag, use arrow keys, or use the buttons below to rotate; plus/minus or buttons to zoom.') + '"></canvas>' +
      '<div class="dp-key"><span>C₆H₁₂</span><span>● ' + L('碳','C') + '</span><span>● ' + L('氢','H') + '</span></div>' +
      '<div class="dp-viewbuttons">' + button('side','侧视','Side') + '</div>' +
      '<span class="dp-clock"><b data-dp="time">0.0</b> fs</span></div>' +
      '<div class="dp-viewbar" data-dp="viewbar"></div></div>' +
      '<div class="dp-ctrl"><div class="dp-label"><strong>DeepPot-SE</strong><span>NVE · 0.5 fs</span></div>' +
      '<label class="dp-slider">' + L('初始温度','Initial temperature') + '<b data-dp="temp-label">300 K</b>' +
      '<input type="range" min="50" max="450" step="10" value="300" data-dp="temp"></label>' +
      '<div class="dp-row"><label><input type="checkbox" checked data-dp="hydrogen"> ' + L('显示氢','Hydrogens') + '</label>' +
      '<label><input type="checkbox" data-dp="forces"> ' + L('受力箭头','Forces') + '</label></div>' +
      '<dl>' + stat('cc',L('平均 C–C 键长','Mean C–C'),'Å') + stat('tk',L('瞬时动能温度','Kinetic temperature'),'K') +
      stat('de', L('总能量变化','Total energy change'),'meV') + stat('q3',L('环起伏 |q₃|','Puckering |q₃|'),'Å') + '</dl>' +
      '<div class="dp-run">' + button('go','运行','Run') + button('step','单步','Step') + button('reset','重置','Reset') + '</div>' +
      '<p class="dp-status" data-dp="status" role="status"></p></div></div>' +
      '<div class="dp-record"><div class="dp-row"><strong>' + L('平均 C–C 键长','Mean C–C length') + ' (Å)</strong>' +
      '<div class="dp-export">' + button('xyz','导出 XYZ','Save XYZ') + button('csv','导出 CSV','Save CSV') + '</div></div>' +
      '<canvas data-dp="trace" role="img" aria-label="' + L('平均碳碳键长随模拟时间的变化','Mean C–C distance over simulation time') + '"></canvas>' +
      '<input type="range" min="0" max="0" step="1" value="0" data-dp="seek" aria-label="' + L('定位模拟步','Seek step') + '"></div>' +
      '<details><summary>' + L('计算方法与适用范围','Method and scope') + '</summary><p>' +
      L('每步在此设备上计算势能及其负梯度，用速度 Verlet 法推进。改变初温会按比例调整同一组初始速度并清空轨迹。温度按 48 个内自由度计算，NVE 运行中会波动。视角与缩放不改变坐标。箭头方向为力在屏幕平面内的投影。','Each step evaluates the energy and its negative gradient on this device, then uses velocity Verlet. Changing temperature rescales a fixed set of velocities and clears the run. The kinetic temperature uses 48 internal degrees of freedom and fluctuates in NVE. Camera motion does not change coordinates. Arrows show force projections.') +
      '</p><p>' + L('仅拟合孤立、中性环己烷椅式附近的 PySCF PBE/def2-SVP 能量和力。几何越界时自动停止，最长 2 ps。不能用来判断翻转速率、断键或构象比例。','Fitted to PySCF PBE/def2-SVP energies and forces near an isolated neutral cyclohexane chair. Geometry checks stop out-of-range runs. Maximum 2 ps. Do not infer flip rates, reactions or conformer populations.') +
      '</p><p>SHA-256 <code data-dp="hash"></code></p></details>';
    let api, loading = false, running = false, stopped = false, handle = 0, last = 0, cursor = 0;
    let viewRaf = null, viewRafToken = 0;
    const frames = [], canvas = get('view');
    const view = {yaw:-.25,tilt:.54,zoom:1,hydrogen:true,forces:false};
    const status = (s) => { get('status').textContent = s; };
    function cancelViewDraw() {
      viewRafToken++;
      if (viewRaf !== null) {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(viewRaf);
        viewRaf = null;
      }
    }
    function paintView() {
      cancelViewDraw();
      if (!frames.length) return;
      molecule(canvas, frames[cursor], view);
    }
    function scheduleViewDraw() {
      if (typeof requestAnimationFrame !== 'function') {
        paintView();
        return;
      }
      if (viewRaf !== null) return;
      const token = ++viewRafToken;
      viewRaf = requestAnimationFrame(() => {
        if (token !== viewRafToken) return;
        viewRaf = null;
        if (!frames.length) return;
        molecule(canvas, frames[cursor], view);
      });
    }
    function read() {
      const f = Float64Array.from({length:115}, (_, i) => api.read_value(i));
      if (!f.every(Number.isFinite)) throw Error('Invalid frame');
      frames.push(f); cursor = frames.length - 1;
    }
    function paint() {
      cancelViewDraw();
      if (!frames.length) return;
      const f = frames[cursor];
      molecule(canvas, f, view);
      chart(get('trace'), frames, cursor);
      get('time').textContent = f[units.t].toFixed(1);
      get('cc').textContent = f[units.cc].toFixed(4);
      get('tk').textContent = f[units.temperature].toFixed(1);
      get('de').textContent = ((f[units.total] - frames[0][units.total])*1000).toFixed(3);
      get('q3').textContent = f[units.q3].toFixed(3);
      get('seek').max = frames.length - 1; get('seek').value = cursor;
      get('seek').disabled = frames.length < 2;
      const done = (stopped || cursor === 4000) && cursor === frames.length - 1;
      get('go').disabled = done; get('step').disabled = done;
    }
    function pause() {
      cancelViewDraw();
      running = false; if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle);
      get('go').textContent = L('运行','Run');
    }
    function reset() {
      cancelViewDraw();
      pause();
      if (!api) return;
      const k = +get('temp').value;
      get('temp-label').textContent = k + ' K';
      if (!api.reset(k)) throw Error('Invalid initial state');
      frames.length = 0; stopped = false;
      read(); paint();
      status(L('拖动、按方向键或用下方按钮旋转与缩放。','Drag, use arrow keys, or use the buttons below to rotate and zoom.'));
    }
    function advance() {
      if (cursor < frames.length - 1) cursor++;
      else if (api.advance()) read();
      else { stopped = true; pause(); status(L('已到局部模型的几何边界。','Stopped at the geometry limit.')); }
      if (cursor === 4000) { pause(); status(L('轨迹完成，共 2 ps。','Run complete at 2 ps.')); }
      paint();
    }
    function tick(t) {
      if (!running) return;
      if (t - last >= 16) { last = t; advance(); }
      if (running) handle = requestAnimationFrame(tick);
    }
    function bind() {
      get('go').onclick = () => {
        if (running) return pause();
        running = true; get('go').textContent = L('暂停','Pause'); last = 0;
        handle = requestAnimationFrame(tick);
      };
      get('step').onclick = () => { pause(); advance(); };
      get('reset').onclick = reset;
      get('temp').oninput = reset;
      get('hydrogen').onchange = (ev) => { view.hydrogen = ev.target.checked; paintView(); };
      get('forces').onchange = (ev) => { view.forces = ev.target.checked; paintView(); };
      const deg = (r) => Math.round((((r * 180) / Math.PI) % 360 + 360) % 360);
      const viewStatus = () => L(
        `方位 ${deg(view.yaw)}°，俯仰 ${Math.round((view.tilt * 180) / Math.PI)}°，缩放 ${Math.round(view.zoom * 100)}%`,
        `Yaw ${deg(view.yaw)}°, tilt ${Math.round((view.tilt * 180) / Math.PI)}°, zoom ${Math.round(view.zoom * 100)}%`
      );
      const resetView = () => { Object.assign(view,{yaw:-.25,tilt:.54,zoom:1}); paintView(); };
      const viewCtl = window.MolAstriaWidgets?.canvasControls?.(canvas, {
        mode: 'rotate',
        compact: true,
        container: get('viewbar'),
        toolbarLabel: ['视角控制', 'View controls'],
        onLeft: () => { view.yaw -= .1; paintView(); },
        onRight: () => { view.yaw += .1; paintView(); },
        onUp: () => { view.tilt = clamp(view.tilt - .1, -1.57, 1.57); paintView(); },
        onDown: () => { view.tilt = clamp(view.tilt + .1, -1.57, 1.57); paintView(); },
        onZoomIn: () => { view.zoom = clamp(view.zoom * 1.1, .5, 2.5); paintView(); },
        onZoomOut: () => { view.zoom = clamp(view.zoom * .9, .5, 2.5); paintView(); },
        onReset: resetView,
        getStatus: viewStatus,
      }) || null;
      get('side').onclick = () => { Object.assign(view,{yaw:.11,tilt:.16,zoom:1}); paintView(); viewCtl?.announce(viewStatus()); };
      get('seek').oninput = (ev) => { pause(); cursor = +ev.target.value; paint(); };
      for (const kind of ['csv','xyz']) get(kind).onclick = () => { pause(); download(frames.slice(0,cursor+1),kind); };
      let ptr;
      canvas.onpointerdown = (e) => { canvas.setPointerCapture(e.pointerId); ptr = e; };
      canvas.onlostpointercapture = () => {ptr = null;};
      canvas.onpointermove = (e) => {
        if (!ptr || e.pointerId !== ptr.pointerId) return;
        view.yaw += (e.clientX - ptr.clientX) * .009;
        view.tilt = clamp(view.tilt + (e.clientY - ptr.clientY)*.009, -1.57,1.57); ptr = e;
        scheduleViewDraw();
      };
      canvas.onwheel = (e) => { e.preventDefault(); view.zoom = clamp(view.zoom * Math.exp(-e.deltaY*.001),.5,2.5); scheduleViewDraw(); };
      if (!viewCtl) {
        canvas.onkeydown = (e) => {
          if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','+','-','=','Home'].includes(e.key)) return;
          e.preventDefault();
          if (e.key === 'ArrowLeft') view.yaw -= .1;
          else if (e.key === 'ArrowRight') view.yaw += .1;
          else if (e.key === 'ArrowUp') view.tilt = clamp(view.tilt-.1,-1.57,1.57);
          else if (e.key === 'ArrowDown') view.tilt = clamp(view.tilt+.1,-1.57,1.57);
          else if (e.key === 'Home') { resetView(); return; }
          else view.zoom = clamp(view.zoom * (e.key === '-' ? .9 : 1.1),.5,2.5);
          paintView();
        };
      }
      new ResizeObserver(paint).observe(root);
      document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
    }
    const disable = (flag) => root.querySelectorAll('button,input').forEach((v) => { v.disabled = flag; });
    disable(true);
    async function load() {
      if (loading || api) return;
      loading = true;
      status(L('正在载入本地模型…','Loading the local model…'));
      try {
        api = await engine();
        get('hash').textContent = window.MD_CHAIR_MODEL.sha;
        bind(); disable(false); reset();
        root.dataset.ready = 'true';
      } catch {
        disable(true); status(L('模型载入失败，请使用支持 WebAssembly 的浏览器并刷新。','Could not load the model. Reload in a WebAssembly-enabled browser.'));
      }
    }
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => { if (entry.isIntersecting) load(); else pause(); },{rootMargin:'120px'}).observe(root);
    } else load();
  };
})();
