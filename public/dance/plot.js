// Orthographic projection of the actual 2D/3D coordinates. No interpolation of simulation steps.
(function () {
  'use strict';
  const fallback = ['#57ded6', '#ffad71', '#d4b3ff', '#79baff', '#f5cf71', '#c1ec98'];
  const TAU = Math.PI * 2;
  function color(frame, index) {
    const raw = (frame.colors[index] || '').replace(/^#/, '');
    return /^[0-9a-f]{6}$/i.test(raw) ? '#' + raw : fallback[index % fallback.length];
  }

  function surface(canvas) {
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      ratio = Math.min(2, devicePixelRatio || 1);
    if (!w || !h) return null;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    const g = canvas.getContext('2d');
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, w, h);
    return { g, w, h };
  }

  function viewer(canvas, opts = {}) {
    let frame, yaw, pitch, zoom, drag;
    const en = () => typeof document !== 'undefined' && document.documentElement?.lang === 'en';
    const L = (zh, english) => (en() ? english : zh);
    const deg = (r) => Math.round((((r * 180) / Math.PI) % 360 + 360) % 360);
    const toolbarLabel = opts.toolbarLabel || ['视角控制', 'View controls'];
    const pick = (v) => (Array.isArray(v) ? L(v[0], v[1]) : String(v || ''));
    const statusText = () =>
      L(
        `方位 ${deg(yaw || 0)}°，俯仰 ${Math.round(((pitch || 0) * 180) / Math.PI)}°，缩放 ${Math.round((zoom || 1) * 100)}%`,
        `Yaw ${deg(yaw || 0)}°, pitch ${Math.round(((pitch || 0) * 180) / Math.PI)}°, zoom ${Math.round((zoom || 1) * 100)}%`,
      );
    let ctl = null;
    function syncButtons() {
      if (!ctl) return;
      const is3d = !!frame?.d3;
      for (const id of ['left', 'right', 'up', 'down']) {
        const btn = ctl.getButton(id);
        if (btn) btn.disabled = !is3d;
      }
    }
    function syncStatus() {
      if (ctl && frame) ctl.announce(statusText());
    }
    let capacity = 0;
    let px = new Float64Array(0),
      py = new Float64Array(0),
      pz = new Float64Array(0),
      kinds = new Int32Array(0),
      order = new Int32Array(0),
      speciesNext = new Int32Array(0),
      speciesHead = new Int32Array(0),
      isH = new Uint8Array(0);
    const cornersX = new Float64Array(8),
      cornersY = new Float64Array(8);
    let pendingRaf = null,
      rafToken = 0;

    function ensureCapacity(n) {
      if (n <= capacity) return;
      capacity = n;
      px = new Float64Array(n);
      py = new Float64Array(n);
      pz = new Float64Array(n);
      kinds = new Int32Array(n);
      order = new Int32Array(n);
      speciesNext = new Int32Array(n);
    }

    function cancelScheduledDraw() {
      rafToken++;
      if (pendingRaf !== null) {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(pendingRaf);
        pendingRaf = null;
      }
    }

    function scheduleDraw() {
      if (typeof requestAnimationFrame !== 'function') {
        draw();
        return;
      }
      if (pendingRaf !== null) return;
      const token = ++rafToken;
      pendingRaf = requestAnimationFrame(() => {
        if (token !== rafToken) return;
        pendingRaf = null;
        draw();
      });
    }
    function reset() {
      yaw = frame?.d3 ? -0.48 : 0;
      pitch = frame?.d3 ? 0.35 : 0;
      zoom = 1;
      cancelScheduledDraw();
      draw();
      syncButtons();
      syncStatus();
    }
    function draw() {
      if (!frame) return;
      const ctx = surface(canvas);
      if (!ctx) return;
      const { g, w, h } = ctx;
      const [a, b, c] = frame.box;
      const cy = Math.cos(yaw),
        sy = Math.sin(yaw),
        cp = Math.cos(pitch),
        sp = Math.sin(pitch);
      const d3 = !!frame.d3;
      const halfA = a / 2,
        halfB = b / 2,
        halfC = c / 2,
        halfW = w / 2,
        halfH = h / 2;
      const cornerCount = d3 ? 8 : 4;
      let maxX = 0.001,
        maxY = 0.001;
      for (let i = 0; i < cornerCount; i++) {
        const cx = (i & 1 ? 1 : -1) * halfA;
        const cy0 = (i & 2 ? 1 : -1) * halfB;
        const cz = (i & 4 ? 1 : -1) * halfC;
        const t = cz * cy - cx * sy;
        const rx = cx * cy + cz * sy;
        const ry = cy0 * cp - t * sp;
        cornersX[i] = rx;
        cornersY[i] = ry;
        const ax = 2 * Math.abs(rx);
        const ay = 2 * Math.abs(ry);
        if (ax > maxX) maxX = ax;
        if (ay > maxY) maxY = ay;
      }
      const scale = zoom * 0.91 * Math.min(w / maxX, h / maxY);
      if (!frame.molecule) {
        g.beginPath();
        for (let i = 0; i < cornerCount; i++) {
          const x1 = halfW + cornersX[i] * scale;
          const y1 = halfH - cornersY[i] * scale;
          for (let bit = 1; bit <= 4; bit <<= 1) {
            if (i & bit) {
              const j = i ^ bit;
              if (j < cornerCount) {
                g.moveTo(x1, y1);
                g.lineTo(halfW + cornersX[j] * scale, halfH - cornersY[j] * scale);
              }
            }
          }
        }
        g.strokeStyle = '#83b4ac75';
        g.lineWidth = 1;
        g.stroke();
      }
      const pts = frame.points;
      const n = pts ? pts.length : 0;
      if (!n) {
        g.globalAlpha = 1;
        return;
      }
      ensureCapacity(n);
      for (let k = 0; k < n; k++) {
        const pt = pts[k];
        const coords = pt[0];
        const rx0 = coords[0] - halfA;
        const ry0 = coords[1] - halfB;
        const rz0 = d3 ? coords[2] - halfC : 0;
        const t = rz0 * cy - rx0 * sy;
        const rx = rx0 * cy + rz0 * sy;
        const ry = ry0 * cp - t * sp;
        const rz = ry0 * sp + t * cp;
        px[k] = halfW + rx * scale;
        py[k] = halfH - ry * scale;
        pz[k] = rz;
        kinds[k] = pt[1];
        order[k] = k;
      }
      const radius = frame.molecule
        ? Math.min(w, h) * 0.042 * zoom
        : Math.max(1.2, Math.min(8, (0.23 * Math.min(w, h)) / Math.sqrt(n))) * zoom;
      const bonds = frame.bonds;
      if (bonds && bonds.length) {
        g.beginPath();
        for (let bIdx = 0; bIdx < bonds.length; bIdx++) {
          const bond = bonds[bIdx];
          const i = bond[0],
            j = bond[1];
          if (i >= 0 && i < n && j >= 0 && j < n) {
            g.moveTo(px[i], py[i]);
            g.lineTo(px[j], py[j]);
          }
        }
        g.strokeStyle = frame.molecule ? '#d2e0dd' : '#78bdc6a8';
        g.lineWidth = frame.molecule ? 3 : Math.max(0.65, radius * 0.35);
        g.stroke();
      }
      const species = frame.species || [];
      const numSpecies = species.length;
      if (isH.length < numSpecies) isH = new Uint8Array(numSpecies);
      const colors = new Array(numSpecies);
      for (let s = 0; s < numSpecies; s++) {
        colors[s] = color(frame, s);
        isH[s] = species[s] === 'H' ? 1 : 0;
      }
      if (!d3) {
        const bucketCount = numSpecies + 1;
        if (speciesHead.length < bucketCount) speciesHead = new Int32Array(bucketCount);
        speciesHead.fill(-1, 0, bucketCount);
        for (let k = n - 1; k >= 0; k--) {
          const kind = kinds[k];
          const bucket = kind >= 0 && kind < numSpecies ? kind : numSpecies;
          const r = radius * (bucket < numSpecies && isH[bucket] ? 0.65 : 1);
          const x = px[k],
            y = py[k];
          if (x < -r || x > w + r || y < -r || y > h + r) continue;
          speciesNext[k] = speciesHead[bucket];
          speciesHead[bucket] = k;
        }
        g.globalAlpha = 1;
        let hasHighlights = false;
        for (let s = 0; s < bucketCount; s++) {
          let k = speciesHead[s];
          if (k === -1) continue;
          const r = radius * (s < numSpecies && isH[s] ? 0.65 : 1);
          if (r > 2.9) hasHighlights = true;
          g.fillStyle = s < numSpecies ? colors[s] : fallback[0];
          g.beginPath();
          while (k !== -1) {
            const x = px[k],
              y = py[k];
            g.moveTo(x + r, y);
            g.arc(x, y, r, 0, TAU);
            k = speciesNext[k];
          }
          g.fill();
        }
        if (hasHighlights) {
          g.fillStyle = '#ffffff78';
          g.beginPath();
          for (let s = 0; s < bucketCount; s++) {
            let k = speciesHead[s];
            if (k === -1) continue;
            const r = radius * (s < numSpecies && isH[s] ? 0.65 : 1);
            if (r <= 2.9) continue;
            const hr = r * 0.3,
              ox = r * 0.24,
              oy = r * 0.28;
            while (k !== -1) {
              const hx = px[k] - ox,
                hy = py[k] - oy;
              g.moveTo(hx + hr, hy);
              g.arc(hx, hy, hr, 0, TAU);
              k = speciesNext[k];
            }
          }
          g.fill();
        }
        return;
      }
      const view = order.subarray(0, n);
      view.sort((u, v) => pz[u] - pz[v]);
      const extent = Math.hypot(a, b, c) || 1;
      let currentStyle = '',
        currentAlpha = -1,
        batchOpen = false,
        batchStyle = '',
        batchAlpha = -1;
      for (let idx = 0; idx < n; idx++) {
        const k = view[idx];
        const kind = kinds[k];
        const x = px[k],
          y = py[k],
          z = pz[k];
        const r = radius * (1 + (0.65 * z) / extent) * (kind >= 0 && kind < numSpecies && isH[kind] ? 0.65 : 1);
        if (x < -r || x > w + r || y < -r || y > h + r) continue;
        const alpha = Math.min(1, 0.8 + (z / extent) * 0.48);
        const style = kind >= 0 && kind < numSpecies ? colors[kind] : fallback[0];
        if (r <= 2.9) {
          if (batchOpen && style === batchStyle && alpha === batchAlpha) {
            g.moveTo(x + r, y);
            g.arc(x, y, r, 0, TAU);
          } else {
            if (batchOpen) g.fill();
            if (alpha !== currentAlpha) {
              g.globalAlpha = alpha;
              currentAlpha = alpha;
            }
            if (style !== currentStyle) {
              g.fillStyle = style;
              currentStyle = style;
            }
            g.beginPath();
            g.moveTo(x + r, y);
            g.arc(x, y, r, 0, TAU);
            batchOpen = true;
            batchStyle = style;
            batchAlpha = alpha;
          }
        } else {
          if (batchOpen) {
            g.fill();
            batchOpen = false;
          }
          if (alpha !== currentAlpha) {
            g.globalAlpha = alpha;
            currentAlpha = alpha;
          }
          if (style !== currentStyle) {
            g.fillStyle = style;
            currentStyle = style;
          }
          g.beginPath();
          g.arc(x, y, r, 0, TAU);
          g.fill();
          if (currentStyle !== '#ffffff78') {
            g.fillStyle = '#ffffff78';
            currentStyle = '#ffffff78';
          }
          g.beginPath();
          g.arc(x - r * 0.24, y - r * 0.28, r * 0.3, 0, TAU);
          g.fill();
        }
      }
      if (batchOpen) g.fill();
      if (currentAlpha !== 1) g.globalAlpha = 1;
    }
    function adjust(dx, dy, k, defer = false) {
      if (frame?.d3) {
        yaw += dx;
        pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitch + dy));
      }
      zoom = Math.max(0.4, Math.min(8, zoom * k));
      if (defer) scheduleDraw();
      else {
        cancelScheduledDraw();
        draw();
      }
    }
    canvas.addEventListener('pointerdown', (e) => {
      drag = [e.clientX, e.clientY];
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      adjust((e.clientX - drag[0]) * 0.01, (e.clientY - drag[1]) * 0.01, 1, true);
      drag = [e.clientX, e.clientY];
    });
    canvas.addEventListener('lostpointercapture', () => {
      drag = null;
    });
    ctl =
      window.MolAstriaWidgets?.canvasControls?.(canvas, {
        mode: 'rotate',
        compact: true,
        insertAfter: opts.insertAfter,
        toolbarLabel,
        onLeft: () => adjust(-0.12, 0, 1),
        onRight: () => adjust(0.12, 0, 1),
        onUp: () => adjust(0, 0.12, 1),
        onDown: () => adjust(0, -0.12, 1),
        onZoomIn: () => adjust(0, 0, 1.2),
        onZoomOut: () => adjust(0, 0, 1 / 1.2),
        onReset: () => reset(),
        getStatus: statusText,
      }) || null;
    if (!ctl) {
      canvas.addEventListener('keydown', (e) => {
        const delta = {
          ArrowLeft: [-0.12, 0, 1],
          ArrowRight: [0.12, 0, 1],
          ArrowUp: [0, 0.12, 1],
          ArrowDown: [0, -0.12, 1],
          '+': [0, 0, 1.2],
          '=': [0, 0, 1.2],
          '-': [0, 0, 1 / 1.2],
        }[e.key];
        if (delta) {
          e.preventDefault();
          adjust(...delta);
        }
      });
    }
    function localize() {
      if (!ctl) return;
      ctl.toolbar.setAttribute('aria-label', pick(toolbarLabel));
      const labels = {
        left: ['左转', 'Left'],
        right: ['右转', 'Right'],
        up: ['上仰', 'Up'],
        down: ['下俯', 'Down'],
        zoomIn: ['放大', 'Zoom in'],
        zoomOut: ['缩小', 'Zoom out'],
        reset: ['复位', 'Reset'],
      };
      for (const [id, text] of Object.entries(labels)) {
        const btn = ctl.getButton(id);
        if (btn) btn.textContent = L(text[0], text[1]);
      }
      syncStatus();
    }
    new ResizeObserver(scheduleDraw).observe(canvas);
    return {
      reset,
      localize,
      show(data, fit = false) {
        frame = data;
        cancelScheduledDraw();
        if (fit) reset();
        else {
          draw();
          syncButtons();
        }
      },
    };
  }

  function plot(canvas, values, axis, label) {
    const prefix = label ? label + ' · ' + axis : axis;
    const ctx = surface(canvas);
    if (!ctx) {
      canvas.setAttribute('aria-label', prefix);
      return;
    }
    const { w, h, g } = ctx;
    const style = getComputedStyle(canvas);
    g.font = '12px ui-monospace,monospace';
    g.fillStyle = style.getPropertyValue('--muted');
    if (!values.length) {
      g.fillText('—', 10, h / 2);
      canvas.setAttribute('aria-label', prefix + ' · —');
      return;
    }
    const ys = values.map((p) => p[1]),
      min = Math.min(...ys),
      max = Math.max(...ys);
    const x0 = values[0][0],
      x1 = values[values.length - 1][0];
    const fmt = (x) => Number(x.toPrecision(4)).toString();
    g.strokeStyle = style.getPropertyValue('--line');
    for (let i = 0; i <= 2; i++) {
      const y = 12 + ((h - 40) * i) / 2;
      g.beginPath();
      g.moveTo(76, y);
      g.lineTo(w - 6, y);
      g.stroke();
      g.fillText(fmt(max - ((max - min) * i) / 2), 0, y + 4, 73);
    }
    g.fillText(axis, 76, h - 5);
    g.textAlign = 'right';
    g.fillText(fmt(x1), w - 6, h - 5);
    g.textAlign = 'left';
    g.strokeStyle = g.fillStyle = style.getPropertyValue('--accent-text');
    g.lineWidth = 2;
    g.beginPath();
    let x, y;
    for (const [t, v] of values) {
      x = 76 + ((w - 82) * (t - x0)) / (x1 - x0 || 1);
      y = 12 + (h - 40) * (max === min ? 0.5 : (max - v) / (max - min));
      g.lineTo(x, y);
    }
    g.stroke();
    g.beginPath();
    g.arc(x, y, 3, 0, Math.PI * 2);
    g.fill();
    g.lineWidth = 1;
    canvas.setAttribute('aria-label', prefix + ' · ' + fmt(min) + ' – ' + fmt(max));
  }

  // Particle/Dance ships V2000 molblocks for its local ZAO example, in Å (not MD units).
  function conformer(block) {
    const lines = block.split(/\r?\n/);
    const [n, m] = lines[3].trim().split(/\s+/).map(Number);
    const atoms = lines.slice(4, 4 + n).map((l) => l.trim().split(/\s+/));
    const bonds = lines.slice(4 + n, 4 + n + m).map((l) => [+l.slice(0, 3) - 1, +l.slice(3, 6) - 1]);
    const species = ['C', 'O', 'H'];
    const xyz =
      [n, 'Aspirin · MMFF94s · angstrom', ...atoms.map(([x, y, z, s]) => [s, x, y, z].join(' '))].join('\n') +
      '\n';
    const points = atoms.map(([x, y, z, s]) => [[+x + 4, +y + 3, +z + 3], species.indexOf(s)]);
    return {
      xyz,
      points,
      bonds,
      species,
      box: [8, 6, 6],
      colors: ['71c4c2', 'ff7865', 'eeeae3'],
      molecule: true,
      d3: true,
    };
  }

  window.DancePlot = { viewer, plot, color, conformer };
})();
