/* Shared optimized Canvas2D renderer for Research Atlas collaboration maps (needs d3 v7).
   Caches CSS theme tokens, coalesces redraws per animation frame, culls off-screen geometry,
   batches edge/node draw passes, and indexes visible nodes in a d3.quadtree for fast hit-testing. */
(function () {
  const TAU = Math.PI * 2;
  const cssVal = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const reducedMotion = () => {
    try {
      if (document.documentElement.dataset.motion === "off") return true;
      return !!window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      return false;
    }
  };

  function create(opts) {
    const {
      canvas,
      tip,
      base,
      net,
      inst,
      areas,
      proj,
      fitCoords,
      formatTooltip,
      onSelect,
    } = opts;

    const ctx = canvas.getContext("2d");
    const nodes = net.nodes;
    const N = nodes.length;
    const areaKeys = areas.map(a => a[0]);
    const areaCount = areaKeys.length;
    const areaToIdx = Object.fromEntries(areaKeys.map((k, i) => [k, i]));

    // Node index & precomputed geometry
    const idToIdx = Object.create(null);
    const areaIdx = new Uint8Array(N);
    const baseRad = new Float64Array(N);
    let maxBaseRad = 1.6;
    for (let i = 0; i < N; i++) {
      const n = nodes[i];
      idToIdx[n.id] = i;
      areaIdx[i] = areaToIdx[n.a] ?? 0;
      const br = 1.6 + Math.sqrt(n.np) / 4;
      baseRad[i] = br;
      if (br > maxBaseRad) maxBaseRad = br;
    }

    // Adjacency list in integer indices, sorted by ascending weight k for batched focus rendering
    const adjIdx = Array.from({ length: N }, () => []);
    const byWeight = new Map();
    for (let i = 0; i < net.edges.length; i++) {
      const e = net.edges[i];
      const ai = idToIdx[e[0]], bi = idToIdx[e[1]], k = e[2];
      if (ai === undefined || bi === undefined) continue;
      adjIdx[ai].push([bi, k]);
      adjIdx[bi].push([ai, k]);
      let list = byWeight.get(k);
      if (!list) { list = []; byWeight.set(k, list); }
      list.push(ai, bi);
    }
    for (let i = 0; i < N; i++) {
      if (adjIdx[i].length > 1) adjIdx[i].sort((a, b) => a[1] - b[1]);
    }

    // Pre-grouped edge batches by distinct weight k (ascending)
    const edgeGroups = Array.from(byWeight.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([k, pairs]) => {
        const len = pairs.length >>> 1;
        const a = new Int32Array(len);
        const b = new Int32Array(len);
        for (let j = 0; j < len; j++) {
          a[j] = pairs[j * 2];
          b[j] = pairs[j * 2 + 1];
        }
        return {
          k,
          al: Math.min(0.55, 0.05 + 0.045 * k),
          lw: 0.3 + Math.min(2, Math.sqrt(k) * 0.3),
          hitLw: 1 + Math.min(4, Math.sqrt(k)),
          stroke: "",
          a,
          b,
          len,
        };
      });

    // Reusable per-frame typed buffers (zero per-frame allocations)
    const px = new Float64Array(N);
    const py = new Float64Array(N);
    const pr = new Float64Array(N);
    const visMask = new Uint8Array(N);
    const nbMask = new Uint8Array(N);
    const activeBuckets = Array.from({ length: areaCount }, () => new Int32Array(N));
    const dimBuckets = Array.from({ length: areaCount }, () => new Int32Array(N));
    const activeLens = new Int32Array(areaCount);
    const dimLens = new Int32Array(areaCount);

    // Basemap & labels
    let W = 0, H = 0, dpr = 1;
    let pathRuns = [];
    let labels = [];

    // View & filter state
    let T = d3.zoomIdentity;
    let sel = null;
    let hover = null;
    let kbdNode = null;
    let areaSet = new Set(areaKeys);
    let country = "all";
    let minw = 1;
    let showEdges = true;

    // Dirty flags for lazy recomputation
    let posDirty = true;
    let hitIndexDirty = true;
    let quadtree = null;
    let currentMaxHitR = 0;
    let rafId = 0;
    let nbFocusIdx = -1;

    // Cached theme tokens (refreshed only on init and theme/font changes)
    const theme = {
      ocean: "",
      land: "",
      landAlt: "",
      border: "",
      lake: "",
      ink: "",
      edge: "",
      edgeDim: "",
      edgeHit: "",
      halo: "",
      mono: "",
      body: "",
      fontInst: "",
      fontNode: "",
      fontFocus: "",
      areaColors: new Array(areaCount),
    };

    function refreshTheme() {
      theme.ocean = cssVal("--ocean");
      theme.land = cssVal("--land");
      theme.landAlt = cssVal("--land-alt");
      theme.border = cssVal("--border");
      theme.lake = cssVal("--lake");
      theme.ink = cssVal("--ink");
      theme.edge = cssVal("--edge");
      theme.edgeDim = `rgba(${theme.edge},0.03)`;
      theme.edgeHit = `rgba(${theme.edge},0.85)`;
      theme.halo = cssVal("--halo");
      theme.mono = cssVal("--mono");
      theme.body = cssVal("--body");
      theme.fontInst = `500 11px ${theme.body}`;
      theme.fontNode = `400 11px ${theme.body}`;
      theme.fontFocus = `700 11px ${theme.body}`;
      for (let i = 0; i < areaCount; i++) {
        theme.areaColors[i] = cssVal("--a-" + areaKeys[i]);
      }
      for (let i = 0; i < edgeGroups.length; i++) {
        const g = edgeGroups[i];
        g.stroke = `rgba(${theme.edge},${g.al})`;
      }
    }

    function fit() {
      const L = W > 760 ? 370 : 12;
      const B = W > 760 ? 20 : H * 0.3;
      proj.fitExtent([[L, 20], [W - 20, H - B]], { type: "MultiPoint", coordinates: fitCoords });
    }

    function project() {
      const gp = d3.geoPath(proj);
      pathRuns = [];
      for (let i = 0; i < base.features.length; i++) {
        const f = base.features[i];
        const d = gp(f);
        if (!d) continue;
        const k = f.properties.k;
        const kind = k === "lake" ? 2 : k === "other" ? 1 : 0;
        const prev = pathRuns[pathRuns.length - 1];
        if (prev && prev.kind === kind) {
          prev.p.addPath(new Path2D(d));
        } else {
          pathRuns.push({ kind, p: new Path2D(d) });
        }
      }
      for (let i = 0; i < net.inst.length; i++) {
        const ins = net.inst[i];
        const pt = proj([ins.lng, ins.lat]);
        ins.x = pt[0];
        ins.y = pt[1];
      }
      const groups = d3.group(nodes, n => n.i);
      for (const [iid, arr] of groups) {
        arr.sort((a, b) => b.np - a.np);
        const ins = inst[iid];
        for (let j = 0; j < arr.length; j++) {
          const n = arr[j];
          const r = Math.sqrt(j);
          const t = j * 2.39996;
          n.ox = r * Math.cos(t);
          n.oy = r * Math.sin(t);
          n.bx = ins.x;
          n.by = ins.y;
        }
      }
      labels = base.features
        .filter(f => f.properties.k === "admin1")
        .map(f => ({ a: f.properties.a, c: gp.centroid(f), area: gp.area(f) }));
      posDirty = true;
      hitIndexDirty = true;
    }

    function ensurePositions() {
      if (!posDirty) return;
      const k = T.k;
      const tx = T.x;
      const ty = T.y;
      const clampedK = k < 1 ? 1 : (k > 60 ? 60 : k);
      const spread = 0.9 * Math.pow(clampedK, 0.85);
      const radScale = 0.75 + 0.22 * Math.log2(k < 1 ? 1 : k);
      const allCountries = country === "all";

      for (let i = 0; i < N; i++) {
        const n = nodes[i];
        if (areaSet.has(n.a) && (allCountries || inst[n.i].cc === country)) {
          visMask[i] = 1;
          px[i] = n.bx * k + tx + n.ox * spread;
          py[i] = n.by * k + ty + n.oy * spread;
          pr[i] = baseRad[i] * radScale;
        } else {
          visMask[i] = 0;
        }
      }
      currentMaxHitR = maxBaseRad * radScale + 4;
      posDirty = false;
    }

    function ensureHitIndex() {
      ensurePositions();
      if (!hitIndexDirty && quadtree) return;
      const pad = Math.max(24, currentMaxHitR + 4);
      const visibleIndices = [];
      for (let i = 0; i < N; i++) {
        if (!visMask[i]) continue;
        const x = px[i], y = py[i];
        if (x < -pad || y < -pad || x > W + pad || y > H + pad) continue;
        visibleIndices.push(i);
      }
      quadtree = d3.quadtree()
        .x(i => px[i])
        .y(i => py[i])
        .addAll(visibleIndices);
      hitIndexDirty = false;
    }

    function pick(x, y) {
      if (!W) return null;
      ensureHitIndex();
      if (!quadtree) return null;

      let best = null;
      let bd = 1e9;
      let sr = currentMaxHitR;

      quadtree.visit((quad, x0, y0, x1, y1) => {
        if (x0 > x + sr || x1 < x - sr || y0 > y + sr || y1 < y - sr) return true;
        if (!quad.length) {
          let q = quad;
          do {
            const idx = q.data;
            const dx = px[idx] - x;
            const dy = py[idx] - y;
            const d = dx * dx + dy * dy;
            const r = pr[idx] + 4;
            if (d < r * r && d < bd) {
              bd = d;
              best = nodes[idx];
              const nextSr = Math.sqrt(bd);
              if (nextSr < sr) sr = nextSr;
            }
          } while ((q = q.next));
        }
        return false;
      });
      return best;
    }

    function updateNbMask(focusIdx) {
      if (nbFocusIdx === focusIdx) return;
      if (nbFocusIdx >= 0) {
        nbMask[nbFocusIdx] = 0;
        const oldAdj = adjIdx[nbFocusIdx];
        for (let i = 0; i < oldAdj.length; i++) nbMask[oldAdj[i][0]] = 0;
      }
      nbFocusIdx = focusIdx;
      if (focusIdx >= 0) {
        nbMask[focusIdx] = 1;
        const curAdj = adjIdx[focusIdx];
        for (let i = 0; i < curAdj.length; i++) nbMask[curAdj[i][0]] = 1;
      }
    }

    function draw() {
      if (!W) return;
      ensurePositions();

      const k = T.k;
      const focus = kbdNode || sel || hover;
      const focusIdx = focus ? idToIdx[focus.id] : -1;
      const hasFocus = focusIdx >= 0;
      updateNbMask(focusIdx);

      // Ocean background
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = theme.ocean;
      ctx.fillRect(0, 0, W, H);

      // Basemap polygons (pre-merged contiguous Path2D runs)
      ctx.save();
      ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * T.x, dpr * T.y);
      ctx.lineWidth = 0.6 / k;
      ctx.strokeStyle = theme.border;
      for (let i = 0; i < pathRuns.length; i++) {
        const r = pathRuns[i];
        ctx.fillStyle = r.kind === 2 ? theme.lake : r.kind === 1 ? theme.landAlt : theme.land;
        ctx.fill(r.p);
        if (r.kind !== 2) ctx.stroke(r.p);
      }
      ctx.restore();

      // State / province abbreviations
      ctx.font = `500 ${Math.min(13, 8 + k)}px ${theme.mono}`;
      ctx.fillStyle = theme.border;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const k2 = k * k;
      for (let i = 0; i < labels.length; i++) {
        const l = labels[i];
        if (l.area * k2 > 900 && l.a) {
          const lx = T.applyX(l.c[0]);
          const ly = T.applyY(l.c[1]);
          if (lx > -40 && lx < W + 40 && ly > -20 && ly < H + 20) {
            ctx.fillText(l.a, lx, ly);
          }
        }
      }

      // Edges (viewport-culled & batched by stroke style)
      ctx.lineCap = "round";
      const edgePad = 10;
      if (showEdges) {
        for (let gi = 0; gi < edgeGroups.length; gi++) {
          const g = edgeGroups[gi];
          if (g.k < minw) continue;
          const ga = g.a;
          const gb = g.b;
          const len = g.len;
          let started = false;
          for (let j = 0; j < len; j++) {
            const ai = ga[j];
            const bi = gb[j];
            if (!visMask[ai] || !visMask[bi]) continue;
            if (hasFocus && (ai === focusIdx || bi === focusIdx)) continue;
            const x1 = px[ai], y1 = py[ai], x2 = px[bi], y2 = py[bi];
            const dx = x2 - x1, dy = y2 - y1;
            const cx = (x1 + x2) * 0.5 - dy * 0.15;
            const cy = (y1 + y2) * 0.5 + dx * 0.15;
            const maxX = x1 > x2 ? (x1 > cx ? x1 : cx) : (x2 > cx ? x2 : cx);
            if (maxX < -edgePad) continue;
            const minX = x1 < x2 ? (x1 < cx ? x1 : cx) : (x2 < cx ? x2 : cx);
            if (minX > W + edgePad) continue;
            const maxY = y1 > y2 ? (y1 > cy ? y1 : cy) : (y2 > cy ? y2 : cy);
            if (maxY < -edgePad) continue;
            const minY = y1 < y2 ? (y1 < cy ? y1 : cy) : (y2 < cy ? y2 : cy);
            if (minY > H + edgePad) continue;

            if (!started) {
              ctx.beginPath();
              started = true;
            }
            ctx.moveTo(x1, y1);
            ctx.quadraticCurveTo(cx, cy, x2, y2);
          }
          if (started) {
            ctx.strokeStyle = hasFocus ? theme.edgeDim : g.stroke;
            ctx.lineWidth = g.lw;
            ctx.stroke();
          }
        }
      }

      // Focused node's incident edges (pre-sorted by weight k, batched by k)
      if (hasFocus && visMask[focusIdx]) {
        const inc = adjIdx[focusIdx];
        const fx = px[focusIdx], fy = py[focusIdx];
        ctx.strokeStyle = theme.edgeHit;
        let curK = -1;
        let started = false;
        for (let j = 0; j < inc.length; j++) {
          const nbIdx = inc[j][0];
          const ek = inc[j][1];
          if (ek < minw || !visMask[nbIdx]) continue;
          const x2 = px[nbIdx], y2 = py[nbIdx];
          const dx = x2 - fx, dy = y2 - fy;
          const cx = (fx + x2) * 0.5 - dy * 0.15;
          const cy = (fy + y2) * 0.5 + dx * 0.15;
          const maxX = fx > x2 ? (fx > cx ? fx : cx) : (x2 > cx ? x2 : cx);
          if (maxX < -edgePad) continue;
          const minX = fx < x2 ? (fx < cx ? fx : cx) : (x2 < cx ? x2 : cx);
          if (minX > W + edgePad) continue;
          const maxY = fy > y2 ? (fy > cy ? fy : cy) : (y2 > cy ? y2 : cy);
          if (maxY < -edgePad) continue;
          const minY = fy < y2 ? (fy < cy ? fy : cy) : (y2 < cy ? y2 : cy);
          if (minY > H + edgePad) continue;

          if (ek !== curK) {
            if (started) {
              ctx.lineWidth = 1 + Math.min(4, Math.sqrt(curK));
              ctx.stroke();
            }
            curK = ek;
            ctx.beginPath();
            started = true;
          }
          ctx.moveTo(fx, fy);
          ctx.quadraticCurveTo(cx, cy, x2, y2);
        }
        if (started) {
          ctx.lineWidth = 1 + Math.min(4, Math.sqrt(curK));
          ctx.stroke();
        }
      }

      // Nodes (viewport-culled & batched by opacity and area color)
      const nodePad = Math.max(20, currentMaxHitR);
      activeLens.fill(0);
      dimLens.fill(0);
      let focusVisible = false;

      for (let i = 0; i < N; i++) {
        if (!visMask[i]) continue;
        const x = px[i], y = py[i];
        if (x < -nodePad || y < -nodePad || x > W + nodePad || y > H + nodePad) continue;
        if (i === focusIdx) {
          focusVisible = true;
          continue;
        }
        const ai = areaIdx[i];
        if (hasFocus && !nbMask[i]) {
          dimBuckets[ai][dimLens[ai]++] = i;
        } else {
          activeBuckets[ai][activeLens[ai]++] = i;
        }
      }

      ctx.lineWidth = 0.7;
      ctx.strokeStyle = theme.halo;

      if (hasFocus) {
        ctx.globalAlpha = 0.18;
        for (let a = 0; a < areaCount; a++) {
          const len = dimLens[a];
          if (!len) continue;
          const bucket = dimBuckets[a];
          ctx.beginPath();
          for (let j = 0; j < len; j++) {
            const idx = bucket[j];
            const x = px[idx], y = py[idx], r = pr[idx];
            ctx.moveTo(x + r, y);
            ctx.arc(x, y, r, 0, TAU);
          }
          ctx.fillStyle = theme.areaColors[a];
          ctx.fill();
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      for (let a = 0; a < areaCount; a++) {
        const len = activeLens[a];
        if (!len) continue;
        const bucket = activeBuckets[a];
        ctx.beginPath();
        for (let j = 0; j < len; j++) {
          const idx = bucket[j];
          const x = px[idx], y = py[idx], r = pr[idx];
          ctx.moveTo(x + r, y);
          ctx.arc(x, y, r, 0, TAU);
        }
        ctx.fillStyle = theme.areaColors[a];
        ctx.fill();
        ctx.stroke();
      }

      if (focusVisible) {
        const x = px[focusIdx], y = py[focusIdx], r = pr[focusIdx];
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.fillStyle = theme.areaColors[areaIdx[focusIdx]];
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = theme.ink;
        ctx.stroke();
      }

      // Labels
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 3;
      ctx.strokeStyle = theme.halo;
      ctx.fillStyle = theme.ink;

      if (k >= 2.2 && k < 14) {
        ctx.font = theme.fontInst;
        const minInstK = k > 6 ? 2 : k > 3.5 ? 5 : 9;
        const kPow = 0.9 * Math.pow(k, 0.85);
        const allCountries = country === "all";
        for (let i = 0; i < net.inst.length; i++) {
          const ins = net.inst[i];
          if (ins.k < minInstK || (!allCountries && ins.cc !== country)) continue;
          const x = T.applyX(ins.x);
          const y = T.applyY(ins.y);
          if (x > 0 && x < W && y > 0 && y < H) {
            const lx = x + 6 + Math.sqrt(ins.k) * kPow;
            ctx.strokeText(ins.n, lx, y);
            ctx.fillText(ins.n, lx, y);
          }
        }
      }

      if (k >= 14) {
        ctx.font = theme.fontNode;
        for (let i = 0; i < N; i++) {
          if (!visMask[i]) continue;
          if (hasFocus && !nbMask[i]) continue;
          const x = px[i], y = py[i];
          if (x > 0 && x < W && y > 0 && y < H) {
            const lx = x + pr[i] + 3;
            ctx.strokeText(nodes[i].n, lx, y);
            ctx.fillText(nodes[i].n, lx, y);
          }
        }
      }

      if (hasFocus && k < 14) {
        ctx.font = theme.fontNode;
        const inc = adjIdx[focusIdx];
        for (let j = 0; j < inc.length; j++) {
          const idx = inc[j][0];
          if (!visMask[idx]) continue;
          const x = px[idx], y = py[idx];
          if (x > -200 && x < W + 200 && y > -40 && y < H + 40) {
            const lx = x + pr[idx] + 3;
            ctx.strokeText(nodes[idx].n, lx, y);
            ctx.fillText(nodes[idx].n, lx, y);
          }
        }
        if (visMask[focusIdx]) {
          ctx.font = theme.fontFocus;
          const lx = px[focusIdx] + pr[focusIdx] + 3;
          const ly = py[focusIdx];
          ctx.strokeText(focus.n, lx, ly);
          ctx.fillText(focus.n, lx, ly);
        }
      }
    }

    function scheduleDraw() {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        draw();
      });
    }

    function drawNow() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      draw();
    }

    function resize() {
      dpr = window.devicePixelRatio || 1;
      W = innerWidth;
      H = innerHeight;
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      fit();
      project();
      drawNow();
    }

    // Zoom & pointer interactions
    const zoom = d3.zoom()
      .scaleExtent([0.6, 400])
      .on("zoom", e => {
        T = e.transform;
        posDirty = true;
        hitIndexDirty = true;
        tip.hidden = true;
        scheduleDraw();
      })
      .on("start", () => canvas.classList.add("drag"))
      .on("end", () => canvas.classList.remove("drag"));

    const cs = d3.select(canvas).call(zoom).on("dblclick.zoom", null);

    let lastTipNode = null;
    function showTipForNode(n, x, y) {
      if (!n) {
        tip.hidden = true;
        lastTipNode = null;
        return;
      }
      if (n !== lastTipNode || tip.hidden) {
        tip.innerHTML = formatTooltip(n);
        lastTipNode = n;
      }
      tip.hidden = false;
      tip.style.left = Math.max(12, Math.min(x + 14, W - 270)) + "px";
      tip.style.top = Math.max(12, Math.min(y + 14, H - 90)) + "px";
    }

    canvas.addEventListener("mousemove", e => {
      const n = pick(e.clientX, e.clientY);
      if (kbdNode) kbdNode = null;
      if (n !== hover) {
        hover = n;
        if (!sel) scheduleDraw();
      }
      showTipForNode(n, e.clientX, e.clientY);
    });

    canvas.addEventListener("mouseleave", () => {
      if (hover !== null) {
        hover = null;
        if (!sel && !kbdNode) scheduleDraw();
      }
      if (!kbdNode) {
        tip.hidden = true;
        lastTipNode = null;
      }
    });

    canvas.addEventListener("click", e => {
      kbdNode = null;
      const n = pick(e.clientX, e.clientY);
      onSelect(n);
    });

    function runZoom(duration, applyFn) {
      const dur = reducedMotion() ? 0 : duration;
      if (!dur || dur <= 0) {
        cs.interrupt().call(applyFn);
      } else {
        cs.transition().duration(dur).call(applyFn);
      }
    }

    function flyTo(x, y, k) {
      const shift = W > 760 ? 0 : -H * 0.15;
      const target = d3.zoomIdentity.translate(W / 2, H / 2 + shift).scale(k).translate(-x, -y);
      runZoom(600, s => zoom.transform(s, target));
    }

    function panBy(dx, dy, duration) {
      const k = T.k || 1;
      runZoom(duration ?? 180, s => zoom.translateBy(s, dx / k, dy / k));
    }

    function zoomBy(factor, duration) {
      runZoom(duration ?? 250, s => zoom.scaleBy(s, factor));
    }

    function resetZoom(duration) {
      kbdNode = null;
      tip.hidden = true;
      lastTipNode = null;
      runZoom(duration ?? 400, s => zoom.transform(s, d3.zoomIdentity));
    }

    function getVisibleNodes() {
      ensurePositions();
      const inView = [];
      const allVis = [];
      for (let i = 0; i < N; i++) {
        if (!visMask[i]) continue;
        allVis.push(i);
        const x = px[i], y = py[i];
        if (x >= 0 && x <= W && y >= 0 && y <= H) inView.push(i);
      }
      const pool = inView.length ? inView : allVis;
      pool.sort((a, b) => (px[a] - px[b]) || (py[a] - py[b]) || (nodes[a].id < nodes[b].id ? -1 : 1));
      return pool.map(i => nodes[i]);
    }

    function cycleNode(delta) {
      const list = getVisibleNodes();
      if (!list.length) {
        kbdNode = null;
        tip.hidden = true;
        lastTipNode = null;
        scheduleDraw();
        return null;
      }
      const cur = kbdNode || sel || hover;
      const curIdx = cur ? list.indexOf(cur) : -1;
      const step = delta < 0 ? -1 : 1;
      const nextIdx = curIdx < 0
        ? (step < 0 ? list.length - 1 : 0)
        : (curIdx + step + list.length) % list.length;
      const n = list[nextIdx];
      kbdNode = n;
      const idx = idToIdx[n.id];
      showTipForNode(n, px[idx], py[idx]);
      scheduleDraw();
      return { node: n, index: nextIdx, total: list.length };
    }

    function getFocusedNode() {
      return kbdNode || sel || hover || null;
    }

    function clearFocus() {
      kbdNode = null;
      hover = null;
      tip.hidden = true;
      lastTipNode = null;
      scheduleDraw();
    }

    function resetTransform() {
      T = d3.zoomIdentity;
      posDirty = true;
      hitIndexDirty = true;
    }

    function setSelection(n) {
      sel = n || null;
      scheduleDraw();
    }

    function setFilters(next) {
      let geoChanged = false;
      if (next.area !== undefined) { areaSet = next.area; geoChanged = true; }
      if (next.country !== undefined) { country = next.country; geoChanged = true; }
      if (next.minw !== undefined) minw = next.minw;
      if (next.showEdges !== undefined) showEdges = next.showEdges;
      if (geoChanged) {
        posDirty = true;
        hitIndexDirty = true;
      }
      scheduleDraw();
    }

    function onThemeChange() {
      refreshTheme();
      scheduleDraw();
    }

    refreshTheme();
    addEventListener("resize", resize);
    const darkMedia = matchMedia("(prefers-color-scheme: dark)");
    darkMedia.addEventListener("change", onThemeChange);
    const themeObs = new MutationObserver(onThemeChange);
    themeObs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-ra-font", "style"],
    });

    return {
      resize,
      draw: scheduleDraw,
      drawNow,
      pick,
      flyTo,
      panBy,
      zoomBy,
      resetZoom,
      resetTransform,
      getVisibleNodes,
      cycleNode,
      getFocusedNode,
      clearFocus,
      setSelection,
      setFilters,
      refreshTheme: onThemeChange,
      getTransform: () => T,
      getSize: () => ({ width: W, height: H, dpr }),
      destroy() {
        if (rafId) cancelAnimationFrame(rafId);
        removeEventListener("resize", resize);
        darkMedia.removeEventListener("change", onThemeChange);
        themeObs.disconnect();
      },
    };
  }

  window.RA_MAP = { create };
})();
