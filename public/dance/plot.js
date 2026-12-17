// Orthographic projection of the actual 2D/3D coordinates. No interpolation of simulation steps.
(function () {
  'use strict';
  const fallback = ['#57ded6', '#ffad71', '#d4b3ff', '#79baff', '#f5cf71', '#c1ec98'];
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
    const en = () => document.documentElement.lang === 'en';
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
    function reset() {
      yaw = frame?.d3 ? -0.48 : 0;
      pitch = frame?.d3 ? 0.35 : 0;
      zoom = 1;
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
      function rotate([x, y, z]) {
        const t = z * cy - x * sy;
        return [x * cy + z * sy, y * cp - t * sp, y * sp + t * cp];
      }
      const corners = Array.from({ length: frame.d3 ? 8 : 4 }, (_, i) =>
        rotate([((i & 1 ? 1 : -1) * a) / 2, ((i & 2 ? 1 : -1) * b) / 2, ((i & 4 ? 1 : -1) * c) / 2]),
      );
      const scale =
        zoom *
        0.91 *
        Math.min(
          w / Math.max(0.001, ...corners.map((p) => 2 * Math.abs(p[0]))),
          h / Math.max(0.001, ...corners.map((p) => 2 * Math.abs(p[1]))),
        );
      function project([x, y, z]) {
        return [w / 2 + x * scale, h / 2 - y * scale, z];
      }
      function edge(u, v) {
        g.moveTo(u[0], u[1]);
        g.lineTo(v[0], v[1]);
      }
      if (!frame.molecule) {
        g.beginPath();
        corners.forEach((p, i) => {
          for (const bit of [1, 2, 4])
            if (i & bit && corners[i ^ bit]) edge(project(p), project(corners[i ^ bit]));
        });
        g.strokeStyle = '#83b4ac75';
        g.lineWidth = 1;
        g.stroke();
      }
      const points = frame.points.map(([[x, y, z], kind]) => [
        ...project(rotate([x - a / 2, y - b / 2, frame.d3 ? z - c / 2 : 0])),
        kind,
      ]);
      const radius = frame.molecule
        ? Math.min(w, h) * 0.042 * zoom
        : Math.max(1.2, Math.min(8, (0.23 * Math.min(w, h)) / Math.sqrt(frame.points.length))) * zoom;
      g.beginPath();
      for (const [i, j] of frame.bonds) if (points[i] && points[j]) edge(points[i], points[j]);
      g.strokeStyle = frame.molecule ? '#d2e0dd' : '#78bdc6a8';
      g.lineWidth = frame.molecule ? 3 : Math.max(0.65, radius * 0.35);
      g.stroke();
      if (frame.d3) points.sort((u, v) => u[2] - v[2]);
      const extent = Math.hypot(a, b, c) || 1;
      const colors = frame.species.map((_, i) => color(frame, i));
      for (const [x, y, z, i] of points) {
        const r = radius * (frame.d3 ? 1 + (0.65 * z) / extent : 1) * (frame.species[i] === 'H' ? 0.65 : 1);
        if (x < -r || x > w + r || y < -r || y > h + r) continue;
        g.globalAlpha = frame.d3 ? Math.min(1, 0.8 + (z / extent) * 0.48) : 1;
        g.fillStyle = colors[i] || fallback[0];
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
        if (r > 2.9) {
          g.fillStyle = '#ffffff78';
          g.beginPath();
          g.arc(x - r * 0.24, y - r * 0.28, r * 0.3, 0, Math.PI * 2);
          g.fill();
        }
      }
      g.globalAlpha = 1;
    }
    function adjust(dx, dy, k) {
      if (frame?.d3) {
        yaw += dx;
        pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitch + dy));
      }
      zoom = Math.max(0.4, Math.min(8, zoom * k));
      draw();
    }
    canvas.addEventListener('pointerdown', (e) => {
      drag = [e.clientX, e.clientY];
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      adjust((e.clientX - drag[0]) * 0.01, (e.clientY - drag[1]) * 0.01, 1);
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
    new ResizeObserver(draw).observe(canvas);
    return {
      reset,
      localize,
      show(data, fit = false) {
        frame = data;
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
