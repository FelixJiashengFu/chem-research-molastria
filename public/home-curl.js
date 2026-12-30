/* The page curl of the book of figures on the home page: the page bends round like paper, shows its back, throws a
   shadow on the page beneath, follows a finger or the mouse, and on release either finishes the turn or falls back.
   The geometry is in home-curl-models.js (pure, tested); this file
   - copies the plate as it looks now onto a bitmap (the figure canvas, the text character by character at the
     places the browser laid it out, the rules, the arrow icons and the two round buttons), so the paper that curls is
     the page itself, not a stand-in;
   - draws that bitmap on a mesh in WebGL (one canvas laid over the plate; it takes no pointer events), with the
     light on the roll and a shadow on the page underneath;
   - runs the gestures and the animations, and asks home-hero.js (the host) to change the live page.
   No WebGL: window.MolAstriaCurl returns null and home-hero.js keeps its simple leaf.
   Host: { turn(dir, to) → undo() (to: the plate to show, by default the next one in that direction), allowed() → bool, reduce() → bool, hold(on) }. */
(() => {
  'use strict';
  const C = window.MOLASTRIA_CURL;
  if (!C) return;
  const ICONS = { // the paths of the arrow icons in shared-nav.css (viewBox 16)
    ext: ['M3.7 12.3 11.9 4.1', 'M5.6 3.7h6.7v6.7'], right: ['M2.6 8h10.4', 'M8.9 3.6 13.3 8l-4.4 4.4'],
    left: ['M13.4 8H3', 'M7.1 3.6 2.7 8l4.4 4.4'], up: ['M8 13.4V3', 'M3.6 7.1 8 2.7l4.4 4.4'], down: ['M8 2.6V13', 'M3.6 8.9 8 13.3l4.4-4.4'],
  };
  const VS = `attribute vec4 a_p;attribute vec2 a_uv;uniform vec2 u_size;varying vec2 v_uv;varying float v_nz;varying vec2 v_xy;
void main(){v_uv=a_uv;v_nz=a_p.w;v_xy=a_p.xy;gl_Position=vec4(a_p.x/u_size.x*2.0-1.0,1.0-a_p.y/u_size.y*2.0,-a_p.z/(4.0*u_size.x),1.0);}`;
  const FS = `precision mediump float;uniform sampler2D u_tex;uniform vec3 u_back;uniform float u_mode;varying vec2 v_uv;varying float v_nz;
void main(){vec4 c=texture2D(u_tex,v_uv);if(c.a<0.01)discard;vec3 rgb=c.rgb/c.a;
if(u_mode>0.5){gl_FragColor=c;return;}
if(gl_FrontFacing){float k=mix(0.58,1.0,v_nz)+0.10*exp(-pow((v_nz-0.6)/0.16,2.0));gl_FragColor=vec4(rgb*k*c.a,c.a);}
else{float b=-v_nz;vec3 p=mix(u_back,rgb,0.16);float k=mix(0.72,0.97,b)+0.06*exp(-pow((b-0.5)/0.2,2.0));gl_FragColor=vec4(p*k*c.a,c.a);}}`;
  // The shadow on the page beneath: darkest along the foot of the roll, fading over a hand's width.
  const SFS = `precision mediump float;uniform vec4 u_fold;uniform float u_r;uniform float u_dark;varying vec2 v_xy;
void main(){float d=(v_xy.x-u_fold.x)*u_fold.z+(v_xy.y-u_fold.y)*u_fold.w-u_r*0.75;if(d<0.0)discard;float w=26.0+u_r*2.6;
float a=u_dark*pow(1.0-clamp(d/w,0.0,1.0),1.7);gl_FragColor=vec4(0.0,0.0,0.0,a);}`;

  function compile(gl, vs, fs) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  }
  const rgbOf = (css) => { const m = css.match(/[\d.]+/g) || [0, 0, 0]; return [+m[0] / 255, +m[1] / 255, +m[2] / 255]; };

  window.MolAstriaCurl = function (plate, host) {
    const cv = document.createElement('canvas');
    cv.className = 'st-curl'; cv.setAttribute('aria-hidden', 'true'); cv.hidden = true;
    let gl;
    // 没有显卡加速时不硬画：软件渲染编译着色器会把首页卡住几秒，这时退回普通的翻页（浏览器测试照常画，才测得到）
    try { gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, failIfMajorPerformanceCaveat: !navigator.webdriver }); } catch { gl = null; }
    if (!gl) return null;
    let prog, shade;
    try { prog = compile(gl, VS, FS); shade = compile(gl, VS, SFS); } catch (e) { console.error(e); return null; }
    plate.append(cv);
    let lost = false;
    const chromeCache = new Map();
    const clearCache = () => { chromeCache.clear(); };
    cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; cv.hidden = true; clearCache(); });
    if (typeof ResizeObserver === 'function') new ResizeObserver(clearCache).observe(plate);
    if (typeof MutationObserver === 'function' && document.documentElement) {
      new MutationObserver(clearCache).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'lang'] });
    }
    if (typeof matchMedia === 'function') matchMedia('(prefers-color-scheme: dark)')?.addEventListener?.('change', clearCache);
    document.fonts?.ready?.then?.(clearCache);

    const COLS = 56, ROWS = 44, G0 = C.grid(COLS, ROWS), flatG = C.grid(1, 1);
    const buf = { pos: gl.createBuffer(), uv: gl.createBuffer(), idx: gl.createBuffer(), fpos: gl.createBuffer(), fuv: gl.createBuffer(), fidx: gl.createBuffer() };
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.uv); gl.bufferData(gl.ARRAY_BUFFER, G0.uv, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.idx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, G0.idx, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.fuv); gl.bufferData(gl.ARRAY_BUFFER, flatG.uv, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.fidx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, flatG.idx, gl.STATIC_DRAW);
    const verts = new Float32Array(G0.uv.length * 2), fverts = new Float32Array(16);
    const tex = { top: gl.createTexture(), under: gl.createTexture() };
    const loc = (p) => ({ p: gl.getAttribLocation(p, 'a_p'), uv: gl.getAttribLocation(p, 'a_uv'), size: gl.getUniformLocation(p, 'u_size') });
    const L1 = { ...loc(prog), tex: gl.getUniformLocation(prog, 'u_tex'), back: gl.getUniformLocation(prog, 'u_back'), mode: gl.getUniformLocation(prog, 'u_mode') };
    const L2 = { ...loc(shade), fold: gl.getUniformLocation(shade, 'u_fold'), r: gl.getUniformLocation(shade, 'u_r'), dark: gl.getUniformLocation(shade, 'u_dark') };

    // ── the page as a bitmap ──
    const NF = window.NodeFilter || { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 };
    let W = 0, H = 0, dpr = 1, back = [1, 1, 1], dark = 0.3, lastBw = 0, lastBh = 0, lastDpr = 0;
    const pool = document.createElement('canvas');
    const poolCtx = pool.getContext('2d');
    function measure() {
      W = plate.offsetWidth; H = plate.offsetHeight;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      const bw = Math.round(W * dpr), bh = Math.round(H * dpr);
      if (cv.width !== bw || cv.height !== bh) { cv.width = bw; cv.height = bh; }
      if (bw !== lastBw || bh !== lastBh || dpr !== lastDpr) {
        lastBw = bw; lastBh = bh; lastDpr = dpr;
        pool.width = bw; pool.height = bh;
        clearCache();
      }
    }
    function themeKey() {
      const root = document.documentElement;
      const t = root?.dataset?.theme || '';
      if (t) return t;
      return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
    }
    function cacheKey() {
      const id = typeof host.plateKey === 'function' ? host.plateKey() : (plate.querySelector('#st-no')?.textContent || '');
      const lang = document.documentElement?.lang || '';
      const paused = plate.querySelector('#st-pause')?.getAttribute('aria-pressed') || '';
      return `${id}|${lastBw}x${lastBh}|${dpr}|${themeKey()}|${lang}|${paused}`;
    }
    function groupLines(rects) {
      const lines = [];
      for (let k = 0; k < rects.length; k++) {
        const r = rects[k];
        if (!r || !r.width) continue;
        const prev = lines[lines.length - 1];
        if (prev && Math.abs(r.top - prev.top) < Math.max(2, r.height * 0.45)) {
          prev.left = Math.min(prev.left, r.left);
          prev.right = Math.max(prev.right, r.right);
          prev.top = Math.min(prev.top, r.top);
        } else {
          lines.push({ left: r.left, top: r.top, right: r.right, height: r.height });
        }
      }
      return lines;
    }
    function drawTextLines(x, range, n, pr, asc, ls) {
      const text = n.data, L = text.length;
      range.selectNodeContents(n);
      const lines = groupLines(range.getClientRects());
      if (!lines.length) return;
      const hasLS = 'letterSpacing' in x;
      if (hasLS) x.letterSpacing = ls ? `${ls}px` : '0px';
      const drawRun = (str, lx, ly) => {
        if (!str) return;
        if (!ls || hasLS) { x.fillText(str, lx, ly); return; }
        let cx = lx;
        for (const ch of str) { x.fillText(ch, cx, ly); cx += x.measureText(ch).width + ls; }
      };
      if (lines.length === 1) {
        drawRun(text, lines[0].left - pr.left, lines[0].top - pr.top + asc);
        return;
      }
      const snapChar = (idx, minIdx) => {
        if (idx > minIdx && idx < L) {
          const code = text.charCodeAt(idx);
          if (code >= 0xDC00 && code <= 0xDFFF) return idx - 1;
        }
        return idx;
      };
      let start = 0;
      for (let k = 0; k < lines.length - 1 && start < L; k++) {
        const cut = (lines[k].top + lines[k + 1].top) / 2;
        const fits = (end) => {
          if (end <= start) return true;
          range.setStart(n, start); range.setEnd(n, end);
          const rs = range.getClientRects();
          for (let j = 0; j < rs.length; j++) {
            if (rs[j] && rs[j].width && rs[j].top >= cut) return false;
          }
          return true;
        };
        let remW = 0;
        for (let j = k; j < lines.length; j++) remW += Math.max(0, lines[j].right - lines[j].left);
        const targetW = Math.max(0, lines[k].right - lines[k].left);
        let est = start + Math.round((L - start) * (remW > 0 ? targetW / remW : 1 / (lines.length - k)));
        est = snapChar(Math.max(start + 1, Math.min(L - 1, est)), start);
        let lo = start, hi = L;
        if (fits(est)) {
          lo = est;
          let step = 4;
          while (lo + step < hi) {
            const probe = snapChar(lo + step, lo);
            if (probe <= lo) break;
            if (fits(probe)) { lo = probe; step *= 2; } else { hi = probe; break; }
          }
        } else {
          hi = est;
          let step = 4;
          while (hi - step > lo) {
            const probe = snapChar(hi - step, lo);
            if (probe >= hi) break;
            if (!fits(probe)) { hi = probe; step *= 2; } else { lo = probe; break; }
          }
        }
        while (lo + 1 < hi) {
          let mid = (lo + hi) >> 1;
          const code = text.charCodeAt(mid);
          if (code >= 0xDC00 && code <= 0xDFFF) {
            if (mid - 1 > lo) mid--;
            else if (mid + 1 < hi) mid++;
            else break;
          }
          if (fits(mid)) lo = mid; else hi = mid;
        }
        drawRun(text.slice(start, lo).trimEnd(), lines[k].left - pr.left, lines[k].top - pr.top + asc);
        start = lo;
        while (start < L && /\s/.test(text[start])) start++;
      }
      if (start < L) {
        const last = lines[lines.length - 1];
        drawRun(text.slice(start).trimEnd(), last.left - pr.left, last.top - pr.top + asc);
      }
    }
    function captureChrome() {
      const pr = plate.getBoundingClientRect(), s = pr.width / W || 1, scale = dpr / s;
      const c = document.createElement('canvas'); c.width = lastBw; c.height = lastBh;
      const x = c.getContext('2d'); x.scale(scale, scale);
      const at = (r) => [r.left - pr.left, r.top - pr.top, r.width, r.height];
      const styles = new Map();
      const styleOf = (el) => { let st = styles.get(el); if (!st) { st = getComputedStyle(el); styles.set(el, st); } return st; };
      const page = plate.querySelector('.st-page'), ps = styleOf(page);
      const rad = parseFloat(styleOf(plate).borderTopLeftRadius) * s || 0;
      x.beginPath(); if (x.roundRect) x.roundRect(0, 0, pr.width, pr.height, rad); else x.rect(0, 0, pr.width, pr.height); x.clip();
      x.fillStyle = ps.backgroundColor; x.fillRect(0, 0, pr.width, pr.height);
      const bg = rgbOf(ps.backgroundColor), dk = (bg[0] + bg[1] + bg[2]) / 3 < 0.4 ? 0.7 : 0.42;
      let figRect = null;
      const walkBorders = (el) => {
        if (!el || el.tagName === 'BUTTON' || el.classList?.contains('st-foot-sizer')) return;
        const st = styleOf(el);
        if (st.display === 'none') return;
        if (st.visibility !== 'hidden') {
          const [l, t, w, h] = at(el.getBoundingClientRect());
          for (const [side, rect] of [['Top', (b) => [l, t, w, b]], ['Bottom', (b) => [l, t + h - b, w, b]], ['Left', (b) => [l, t, b, h]], ['Right', (b) => [l + w - b, t, b, h]]]) {
            const b = parseFloat(st[`border${side}Width`]) * s; if (!b || st[`border${side}Style`] === 'none') continue;
            x.fillStyle = st[`border${side}Color`]; x.fillRect(...rect(b));
          }
          if (el.tagName === 'CANVAS') figRect = [l * scale, t * scale, w * scale, h * scale];
        }
        for (let ch = el.firstElementChild; ch; ch = ch.nextElementSibling) walkBorders(ch);
      };
      walkBorders(page);
      for (const b of plate.querySelectorAll('.st-nav button')) { // the round buttons
        const st = styleOf(b), [l, t, w, h] = at(b.getBoundingClientRect()), bw = parseFloat(st.borderTopWidth) * s;
        x.beginPath(); x.arc(l + w / 2, t + h / 2, w / 2 - bw / 2, 0, Math.PI * 2);
        x.fillStyle = st.backgroundColor; x.fill(); if (bw) { x.lineWidth = bw; x.strokeStyle = st.borderTopColor; x.stroke(); }
      }
      // The words, line by line where the browser placed them (preserving wrapping, letter spacing and fonts).
      const range = document.createRange(), fonts = new Map();
      const textFilter = {
        acceptNode(node) {
          if (node.nodeType === 1) return node.classList?.contains('st-foot-sizer') ? NF.FILTER_REJECT : NF.FILTER_SKIP;
          return node.data && node.data.trim() ? NF.FILTER_ACCEPT : NF.FILTER_SKIP;
        },
      };
      for (const root of [page, plate.querySelector('.st-nav')]) {
        if (!root) continue;
        const walk = document.createTreeWalker(root, NF.SHOW_ELEMENT | NF.SHOW_TEXT, textFilter);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          const el = n.parentElement;
          if (!el) continue;
          const st = styleOf(el);
          if (st.visibility === 'hidden' || st.display === 'none') continue;
          const font = `${st.fontStyle} ${st.fontWeight} ${parseFloat(st.fontSize) * s}px ${st.fontFamily}`;
          x.font = font; x.fillStyle = st.color; x.textBaseline = 'alphabetic';
          if (!fonts.has(font)) { const m = x.measureText('国Hg'); fonts.set(font, m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent ?? parseFloat(st.fontSize) * s * 0.8); }
          const ls = st.letterSpacing && st.letterSpacing !== 'normal' ? parseFloat(st.letterSpacing) * s : 0;
          drawTextLines(x, range, n, pr, fonts.get(font), Number.isFinite(ls) ? ls : 0);
        }
      }
      if ('letterSpacing' in x) x.letterSpacing = '0px';
      for (const ic of plate.querySelectorAll('.st-page .ico-ext, .st-nav .ico-ext')) { // the arrows
        if (ic.closest?.('.st-foot-sizer')) continue;
        const st = styleOf(ic), [l, t, w, h] = at(ic.getBoundingClientRect());
        if (!w || st.visibility === 'hidden' || st.display === 'none') continue;
        const kind = ['right', 'left', 'up', 'down'].find((k) => ic.classList.contains('ico-' + k)) || 'ext';
        const metal = st.getPropertyValue('--metal').trim();
        x.save(); x.translate(l, t); x.scale(w / 16, h / 16);
        x.strokeStyle = /^(#|rgb|hsl|color)/.test(metal) ? metal : st.color; x.lineWidth = 2.1; x.lineCap = 'round'; x.lineJoin = 'round';
        for (const d of ICONS[kind]) x.stroke(new Path2D(d));
        x.restore();
      }
      for (const svg of plate.querySelectorAll('.st-nav svg')) { // inline SVG icons (e.g. #st-pause)
        const st = styleOf(svg), [l, t, w, h] = at(svg.getBoundingClientRect());
        if (!w || st.display === 'none' || st.visibility === 'hidden') continue;
        const vb = (svg.getAttribute('viewBox') || '0 0 16 16').split(/[\s,]+/).map(Number);
        const vw = vb[2] || 16, vh = vb[3] || 16;
        x.save(); x.translate(l, t); x.scale(w / vw, h / vh); x.fillStyle = st.color;
        for (const el of svg.querySelectorAll('rect, path')) {
          const est = styleOf(el);
          if (est.display === 'none' || est.visibility === 'hidden' || (el.parentElement && styleOf(el.parentElement).display === 'none')) continue;
          if (el.tagName === 'rect') {
            const rx = +el.getAttribute('x') || 0, ry = +el.getAttribute('y') || 0, rw = +el.getAttribute('width') || 0, rh = +el.getAttribute('height') || 0, rr = +el.getAttribute('rx') || 0;
            x.beginPath(); if (x.roundRect && rr) x.roundRect(rx, ry, rw, rh, rr); else x.rect(rx, ry, rw, rh); x.fill();
          } else {
            const d = el.getAttribute('d'); if (d) x.fill(new Path2D(d));
          }
        }
        x.restore();
      }
      return { canvas: c, figRect, back: bg, dark: dk };
    }
    function snap() {
      const key = cacheKey();
      let entry = chromeCache.get(key);
      if (!entry) {
        entry = captureChrome();
        chromeCache.set(key, entry);
      }
      back = entry.back; dark = entry.dark;
      poolCtx.setTransform(1, 0, 0, 1, 0, 0);
      poolCtx.clearRect(0, 0, pool.width, pool.height);
      poolCtx.drawImage(entry.canvas, 0, 0);
      const fig = plate.querySelector('.st-page canvas');
      if (fig && fig.width && entry.figRect) {
        try { poolCtx.drawImage(fig, ...entry.figRect); } catch { /* an empty canvas */ }
      }
      return pool;
    }
    function upload(t, c) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }

    // ── one frame: the page beneath (turning back), its shadow, the curling page ──
    let under = false;
    function bind(L, pos, uv) {
      gl.bindBuffer(gl.ARRAY_BUFFER, pos); gl.enableVertexAttribArray(L.p); gl.vertexAttribPointer(L.p, 4, gl.FLOAT, false, 0, 0);
      if (L.uv >= 0) { gl.bindBuffer(gl.ARRAY_BUFFER, uv); gl.enableVertexAttribArray(L.uv); gl.vertexAttribPointer(L.uv, 2, gl.FLOAT, false, 0, 0); }
    }
    function flat() { fverts.set([0, 0, 0, 1, W, 0, 0, 1, 0, H, 0, 1, W, H, 0, 1]); gl.bindBuffer(gl.ARRAY_BUFFER, buf.fpos); gl.bufferData(gl.ARRAY_BUFFER, fverts, gl.DYNAMIC_DRAW); }
    function draw(G, F) {
      if (lost) return;
      const f = C.fold(G, F, W);
      gl.viewport(0, 0, cv.width, cv.height);
      gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.disable(gl.CULL_FACE); gl.frontFace(gl.CW);
      flat();
      gl.disable(gl.DEPTH_TEST);
      if (under) { // turning back: the page we are leaving lies beneath
        gl.useProgram(prog); gl.uniform2f(L1.size, W, H); gl.uniform1f(L1.mode, 1);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex.under); gl.uniform1i(L1.tex, 0);
        bind(L1, buf.fpos, buf.fuv); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.fidx); gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
      }
      if (f) {
        gl.useProgram(shade); gl.uniform2f(L2.size, W, H); gl.uniform4f(L2.fold, f.lx, f.ly, f.nx, f.ny); gl.uniform1f(L2.r, f.R);
        gl.uniform1f(L2.dark, dark * Math.min(1, (1 - C.progress(G, F, W)) * 4));
        bind(L2, buf.fpos, buf.fuv); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.fidx); gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
      }
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      C.mesh(f, G0.uv, W, H, verts);
      gl.useProgram(prog); gl.uniform2f(L1.size, W, H); gl.uniform1f(L1.mode, 0); gl.uniform3f(L1.back, ...back);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex.top); gl.uniform1i(L1.tex, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf.pos); gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
      bind(L1, buf.pos, buf.uv); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf.idx); gl.drawElements(gl.TRIANGLES, G0.idx.length, gl.UNSIGNED_SHORT, 0);
    }

    // ── turns ──
    // A turn: dir 1 forward (the page we leave curls away over the spine, the new one is live beneath it), −1 back
    // (the previous page comes over from beyond the spine and lies down on the one we leave).
    let T = null; // { dir, G, F, undo, anim, ready, onReady }
    function begin(dir, to) {
      measure();
      const old = snap();
      upload(dir > 0 ? tex.top : tex.under, old);
      const undo = host.turn(dir, to);
      if (dir > 0) {
        under = false;
        cv.hidden = false; plate.classList.add('is-curling');
        T = { dir, undo, G: [W, H * 0.88], F: null, anim: 0, ready: true, onReady: null };
        return T;
      }
      under = true;
      if (chromeCache.has(cacheKey())) {
        upload(tex.top, snap());
        cv.hidden = false; plate.classList.add('is-curling');
        T = { dir, undo, G: [W, H * 0.88], F: null, anim: 0, ready: true, onReady: null };
        return T;
      }
      const t = { dir, undo, G: [W, H * 0.88], F: null, anim: 0, ready: false, onReady: null };
      T = t;
      t.anim = requestAnimationFrame(() => {
        if (T !== t) return;
        upload(tex.top, snap());
        t.ready = true;
        cv.hidden = false; plate.classList.add('is-curling');
        if (t.onReady) { const cb = t.onReady; t.onReady = null; cb(); }
        else if (t.F) draw(t.G, t.F);
      });
      return t;
    }
    function end(keep) {
      if (!T) return;
      cancelAnimationFrame(T.anim);
      const t = T; T = null;
      if (!keep) t.undo();
      cv.hidden = true; plate.classList.remove('is-curling'); host.hold(false);
    }
    // Animate the pulled point from where it is to `to`, then finish (keep the new page) or fall back.
    function glide(to, keep, ms, easing) {
      const t = T, from = t.F.slice(), G = t.G, t0 = performance.now();
      cancelAnimationFrame(t.anim);
      const step = (now) => {
        if (T !== t) return;
        const u = Math.min(1, (now - t0) / ms), e = easing(u);
        t.F = [from[0] + (to[0] - from[0]) * e, from[1] + (to[1] - from[1]) * e]; draw(G, t.F);
        if (u < 1) t.anim = requestAnimationFrame(step); else end(keep);
      };
      t.anim = requestAnimationFrame(step);
    }
    const outCubic = (u) => 1 - Math.pow(1 - u, 3);
    const inOut = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

    // A turn played on its own (arrows, keys, the timer, the belt).
    function play(dir, to) {
      if (T) end(true); // a turn under way finishes at once
      if (lost) { host.turn(dir, to); return; }
      const t = begin(dir, to), MS = 1800;
      const start = () => {
        if (T !== t) return;
        const t0 = performance.now();
        const step = (now) => {
          if (T !== t) return;
          const u = Math.min(1, (now - t0) / MS), e = inOut(u), p = C.path(dir > 0 ? e : 1 - e, W, H);
          t.G = p.G; t.F = p.F; draw(t.G, t.F);
          if (u < 1) t.anim = requestAnimationFrame(step); else end(true);
        };
        const p0 = C.path(dir > 0 ? 0 : 1, W, H); t.G = p0.G; t.F = p0.F; draw(t.G, t.F);
        t.anim = requestAnimationFrame(step);
      };
      if (t.ready) start(); else t.onReady = start;
    }

    // ── the hand ──
    let D = null; // { id, x0, y0, last: [[t, x]], dir }
    const local = (e) => { const r = plate.getBoundingClientRect(), s = r.width / plate.offsetWidth || 1; return [(e.clientX - r.left) / s, (e.clientY - r.top) / s]; };
    let swallow = false;
    plate.addEventListener('pointerdown', (e) => {
      if (D || !e.isPrimary || e.button > 0 || e.target.closest('.st-nav') || !host.allowed()) return;
      const [x, y] = local(e);
      D = { id: e.pointerId, x0: x, y0: y, dir: 0, trail: [[e.timeStamp, x]] };
      if (e.pointerType === 'mouse' && !e.target.closest('a')) e.preventDefault(); // no text selection while pulling
    });
    plate.addEventListener('pointermove', (e) => {
      if (!D || e.pointerId !== D.id) return;
      const [x, y] = local(e);
      D.trail.push([e.timeStamp, x]); while (D.trail.length > 2 && e.timeStamp - D.trail[0][0] > 90) D.trail.shift();
      if (!D.dir) {
        const dx = x - D.x0, dy = y - D.y0;
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.1) { if (Math.abs(dy) > 12) D = null; return; }
        D.dir = dx < 0 ? 1 : -1; D.x0 = x; D.y0 = y;
        try { plate.setPointerCapture(e.pointerId); } catch { /* fine */ }
        swallow = true; host.hold(true);
        if (T) end(true);
        if (host.reduce() || lost) return; // no curl: the page changes when the hand lets go
        begin(D.dir);
      }
      if (!T) return;
      const p = C.pull(D.dir, W, H, D.x0, D.y0, x, y); T.G = p.G; T.F = p.F;
      if (T.ready) draw(T.G, T.F);
    });
    function release(e, cancelled) {
      if (!D || e.pointerId !== D.id) return;
      const d = D; D = null;
      setTimeout(() => { swallow = false; }, 60);
      if (!d.dir) return;
      // a hand that has stopped before letting go has no speed left, however fast it came
      const tr = d.trail, v = tr.length > 1 && e.timeStamp - tr[tr.length - 1][0] < 80 ? (tr[tr.length - 1][1] - tr[0][1]) / Math.max(16, tr[tr.length - 1][0] - tr[0][0]) : 0;
      const vd = -v * d.dir; // speed in the direction of the turn
      if (!T) { // reduced motion (or no WebGL): the swipe just changes the page
        const moved = (tr[tr.length - 1][1] - d.x0) * -d.dir;
        if (!cancelled && (moved > 40 || vd > 0.35)) host.turn(d.dir); host.hold(false); return;
      }
      if (!T.F) { const q = C.pull(d.dir, W, H, d.x0, d.y0, d.x0, d.y0); T.G = q.G; T.F = q.F; }
      const p = d.dir > 0 ? C.progress(T.G, T.F, W) : 1 - C.progress(T.G, T.F, W);
      const go = !cancelled && C.settle(p, vd), out = d.dir > 0 ? go : !go;
      const target = out ? C.gone(T.G) : T.G.slice(), left = go ? 1 - p : p;
      const ms = 180 + 520 * Math.min(1, left);
      if (T.ready) glide(target, go, ms, outCubic);
      else T.onReady = () => glide(target, go, ms, outCubic);
    }
    plate.addEventListener('pointerup', (e) => release(e, false));
    plate.addEventListener('pointercancel', (e) => release(e, true));
    plate.addEventListener('click', (e) => { if (swallow) { e.preventDefault(); e.stopPropagation(); swallow = false; } }, true);
    plate.addEventListener('dragstart', (e) => e.preventDefault());

    return { play, busy: () => !!T, finish: () => end(true) };
  };
})();
