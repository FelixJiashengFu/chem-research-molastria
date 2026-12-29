// Shared hover-optimized Sigma.js reducer and refresh controller for all 33
// university research-network pages in public/research-atlas/app/.
//
// Caches per-node and per-edge visibility when a graph loads or filters change,
// precomputes focus neighbor/edge Sets on hover/selection changes, mutates
// Sigma's already-cloned attribute objects in place, and coalesces pointer
// hover refreshes via renderer.scheduleRefresh().
(function (root) {
  "use strict";

  const EMPTY_SET = new Set();

  function createSchoolGraph(config) {
    const state = config.state;
    const visible = config.visible;
    const nodeColor = config.nodeColor;

    let activeGraph = null;
    let activeRenderer = null;
    let resizeObserver = null;
    let listView = null;
    let controlsCleanup = null;
    let focusedNode = null;
    let activeFocus = null;
    let activeFocusGraph = null;
    let statusLive = null;
    let alertLive = null;

    const docRef = config.document || (typeof document !== "undefined" ? document : null);
    const STYLE_ID = "ra-school-graph-styles";

    function isEnglish(doc) {
      const d = doc || docRef;
      return !!(d && d.documentElement && d.documentElement.lang === "en");
    }

    function prefersReducedMotion(doc) {
      const d = doc || docRef;
      if (d && d.documentElement && d.documentElement.dataset && d.documentElement.dataset.motion === "reduce") {
        return true;
      }
      const win = (d && d.defaultView) || (typeof window !== "undefined" ? window : root);
      if (win && typeof win.matchMedia === "function") {
        try {
          return !!win.matchMedia("(prefers-reduced-motion: reduce)").matches;
        } catch { /* ignore */ }
      }
      return false;
    }

    function ensureGraphStyles(doc) {
      if (!doc || !doc.head || typeof doc.getElementById !== "function" || typeof doc.createElement !== "function") return;
      if (doc.getElementById(STYLE_ID)) return;
      const style = doc.createElement("style");
      style.id = STYLE_ID;
      style.textContent = [
        "#graph:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}",
        ".ra-graph-toolbar{position:absolute;top:8px;right:8px;z-index:3;display:flex;flex-wrap:wrap;align-items:center;gap:4px;max-width:calc(100% - 16px);padding:4px 6px;border:1px solid var(--muted);border-radius:8px;background:var(--panel);box-shadow:0 2px 8px rgba(15,23,42,.12)}",
        ".ra-graph-btn{appearance:none;-webkit-appearance:none;display:inline-flex;align-items:center;justify-content:center;min-width:28px;min-height:28px;padding:2px 7px;border:1px solid var(--muted);border-radius:6px;background:var(--chip);color:var(--ink);font:500 12px/1.2 system-ui,-apple-system,sans-serif;cursor:pointer;white-space:nowrap}",
        ".ra-graph-btn:hover:not(:disabled){border-color:var(--accent)}",
        ".ra-graph-btn:focus-visible,.ra-node-list button:focus-visible,.ra-node-list select:focus-visible,.ra-node-list input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}",
        ".ra-graph-btn[aria-expanded=\"true\"]{background:var(--accent);color:var(--panel);border-color:var(--accent)}",
        ".ra-graph-btn:disabled{opacity:.55;cursor:not-allowed}",
        ".ra-node-list-overlay{position:absolute;top:48px;right:8px;z-index:4;width:min(300px,calc(100% - 16px));max-height:min(420px,calc(100% - 56px));display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid var(--muted);border-radius:10px;background:var(--panel);color:var(--ink);box-shadow:0 8px 24px rgba(15,23,42,.2);overflow:auto}",
        ".ra-node-list-overlay[hidden]{display:none!important}",
        ".ra-node-list-head{display:flex;flex:none;align-items:center;justify-content:space-between;gap:8px}",
        ".ra-node-list-title{font-size:13px;font-weight:600;color:var(--ink)}",
        ".ra-node-list-close{appearance:none;-webkit-appearance:none;display:inline-flex;align-items:center;justify-content:center;min-width:28px;min-height:28px;padding:2px 8px;border:1px solid var(--muted);border-radius:6px;background:var(--chip);color:var(--ink);font:600 14px/1 system-ui,sans-serif;cursor:pointer}",
        ".ra-node-list-close:hover{border-color:var(--accent)}",
        ".ra-node-list-filter{flex:none;width:100%;min-height:28px;padding:5px 8px;border:1px solid var(--muted);border-radius:6px;background:var(--bg);color:var(--ink);font:inherit}",
        ".ra-node-list-select{flex:1 1 0;min-height:90px;width:100%;padding:4px;border:1px solid var(--muted);border-radius:6px;background:var(--bg);color:var(--ink);font:inherit}",
        ".ra-node-list-meta{flex:none;font-size:12px;color:var(--muted)}",
        ".ra-node-list-open{flex:none;appearance:none;-webkit-appearance:none;min-height:28px;padding:6px 10px;border:1px solid var(--muted);border-radius:8px;background:var(--chip);color:var(--ink);font:inherit;cursor:pointer}",
        ".ra-node-list-open:hover:not(:disabled){border-color:var(--accent)}",
        ".ra-node-list-open:disabled{opacity:.55;cursor:not-allowed}",
        "@media (max-width:900px){.ra-graph-toolbar{top:6px;right:6px;left:6px;max-width:calc(100% - 12px);gap:3px;padding:4px}.ra-node-list-overlay{top:80px;right:6px;left:6px;width:auto;max-width:calc(100% - 12px);max-height:calc(100% - 88px)}#hint{max-width:calc(100% - 20px)}}"
      ].join("\n");
      doc.head.appendChild(style);
    }

    function wrapCameraAnimate(sigma, doc) {
      if (!sigma || typeof sigma.getCamera !== "function") return;
      const camera = sigma.getCamera();
      if (!camera || typeof camera.animate !== "function" || camera._raWrappedAnimate) return;
      const origAnimate = camera.animate.bind(camera);
      camera.animate = function (nextState, opts, callback) {
        if (prefersReducedMotion(doc)) {
          if (typeof camera.setState === "function") {
            camera.setState(nextState || {});
            if (typeof callback === "function") callback();
            return;
          }
          return origAnimate(nextState, Object.assign({}, opts, { duration: 0 }), callback);
        }
        return origAnimate(nextState, opts, callback);
      };
      camera._raWrappedAnimate = true;
    }

    function isInteractiveTarget(target, container) {
      if (!target || target === container) return false;
      if (typeof target.closest === "function" && target.closest("button, select, input, textarea, a")) {
        return true;
      }
      const tag = String(target.tagName || "").toUpperCase();
      return tag === "BUTTON" || tag === "SELECT" || tag === "INPUT" || tag === "TEXTAREA" || tag === "A";
    }

    function ensureLiveRegion(kind) {
      if (!docRef || !docRef.body) return null;
      const isAlert = kind === "alert";
      let el = isAlert ? alertLive : statusLive;
      if (el && el.isConnected) return el;
      const cls = isAlert ? "ra-live-alert" : "ra-live-status";
      el = docRef.querySelector("." + cls);
      if (!el) {
        el = docRef.createElement("div");
        el.className = cls;
        el.setAttribute("role", isAlert ? "alert" : "status");
        el.setAttribute("aria-live", isAlert ? "assertive" : "polite");
        el.setAttribute("aria-atomic", "true");
        el.style.cssText = "position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0";
        docRef.body.appendChild(el);
      }
      if (isAlert) alertLive = el;
      else statusLive = el;
      return el;
    }

    function setLiveText(el, msg) {
      if (!el) return;
      const text = String(msg ?? "");
      if (!text) {
        el.textContent = "";
        return;
      }
      el.textContent = el.textContent === text ? text + "\u200b" : text;
    }

    function announceStatus(msg) {
      setLiveText(ensureLiveRegion("status"), msg);
    }

    function announceAlert(msg) {
      setLiveText(ensureLiveRegion("alert"), msg);
    }

    function announceSearch(query, count) {
      const q = String(query ?? "").trim();
      if (q.length < 2) {
        announceStatus("");
        return;
      }
      const en = docRef && docRef.documentElement && docRef.documentElement.lang === "en";
      const msg = en
        ? (count === 0 ? "No matching results" : count === 1 ? "1 matching result" : `${count} matching results`)
        : (count === 0 ? "未找到匹配结果" : `找到 ${count} 条匹配结果`);
      announceStatus(msg);
    }

    ensureLiveRegion("status");
    ensureLiveRegion("alert");

    const nodeVisible = new Set();
    const edgeVisible = new Set();
    let focusNeighbors = EMPTY_SET;
    let focusEdges = EMPTY_SET;

    function resetFocusCache() {
      activeFocus = null;
      activeFocusGraph = activeGraph;
      focusNeighbors = EMPTY_SET;
      focusEdges = EMPTY_SET;
    }

    function syncFocus(nextFocus) {
      const focus = nextFocus !== undefined ? nextFocus : (state.hover || state.sel || null);
      if (focus === activeFocus && activeFocusGraph === activeGraph) return;
      activeFocus = focus;
      activeFocusGraph = activeGraph;
      if (focus && activeGraph && activeGraph.hasNode(focus)) {
        focusNeighbors = new Set(activeGraph.neighbors(focus));
        focusEdges = new Set(activeGraph.edges(focus));
      } else {
        focusNeighbors = EMPTY_SET;
        focusEdges = EMPTY_SET;
      }
    }

    function rebuildVisibility() {
      nodeVisible.clear();
      edgeVisible.clear();
      if (!activeGraph) return;
      activeGraph.forEachNode((n, a) => {
        if (visible(n, a)) nodeVisible.add(n);
      });
      activeGraph.forEachEdge((e, a, s, t) => {
        if (state.ekind.has(a.kind) && nodeVisible.has(s) && nodeVisible.has(t)) {
          edgeVisible.add(e);
        }
      });
    }

    function setGraph(graph) {
      activeGraph = graph || null;
      resetFocusCache();
      rebuildVisibility();
      syncFocus();
    }

    function setRenderer(renderer) {
      activeRenderer = renderer || null;
    }

    function labelGraphContainer(container) {
      if (!container || typeof container.setAttribute !== "function") return;
      const doc = container.ownerDocument || docRef;
      const en = !!(doc && doc.documentElement && doc.documentElement.lang === "en");
      if (!container.getAttribute || !container.getAttribute("role")) {
        container.setAttribute("role", "region");
      }
      const hasLabel = container.getAttribute && (container.getAttribute("aria-label") || container.getAttribute("aria-labelledby"));
      if (!hasLabel) {
        const heading = doc && typeof doc.querySelector === "function" ? doc.querySelector("h1") : null;
        const base = String((heading && heading.textContent) || (doc && doc.title) || "").replace(/\s+/g, " ").trim();
        const label = base
          ? (en ? `${base} interactive graph` : `${base} 交互式图谱`)
          : (en ? "Interactive research network graph" : "交互式研究网络图谱");
        container.setAttribute("aria-label", label);
      }
    }

    function buildNodeListPanel(container, doc, opts) {
      const en = opts.en;
      const isOverlay = opts.mode === "overlay";
      const select = opts.select;
      const onClose = opts.onClose;

      const panel = doc.createElement("section");
      panel.className = isOverlay ? "ra-node-list ra-node-list-overlay" : "ra-node-list";
      if (isOverlay) {
        panel.id = "ra-node-list-overlay";
        panel.hidden = true;
        panel.setAttribute("aria-label", en ? "Filtered graph nodes" : "筛选后的图谱节点");
      } else {
        panel.style.cssText = "position:absolute;inset:0;display:flex;flex-direction:column;gap:10px;padding:16px;background:var(--canvas);overflow:auto";
      }

      let filterInput = null;
      if (isOverlay) {
        const head = doc.createElement("div");
        head.className = "ra-node-list-head";
        const title = doc.createElement("span");
        title.className = "ra-node-list-title";
        title.textContent = en ? "Filtered graph nodes" : "筛选后的图谱节点";
        const closeBtn = doc.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "ra-node-list-close";
        closeBtn.setAttribute("aria-label", en ? "Close node list" : "关闭节点列表");
        const closeIcon = doc.createElement("span");
        closeIcon.setAttribute("aria-hidden", "true");
        closeIcon.textContent = "×";
        closeBtn.appendChild(closeIcon);
        closeBtn.onclick = () => { if (typeof onClose === "function") onClose(true); };
        head.append(title, closeBtn);

        filterInput = doc.createElement("input");
        filterInput.type = "search";
        filterInput.className = "ra-node-list-filter";
        filterInput.setAttribute("aria-label", en ? "Filter visible nodes" : "筛选可见节点");
        filterInput.setAttribute("placeholder", en ? "Filter nodes (including papers)…" : "筛选节点（含论文）…");
        filterInput.setAttribute("autocomplete", "off");
        panel.append(head, filterInput);
      } else {
        const info = doc.createElement("div");
        info.textContent = en
          ? "WebGL unavailable. Browse the filtered nodes here or use search to open details."
          : "当前无法使用 WebGL。可在下方浏览筛选后的节点，也可通过搜索查看详情。";
        panel.append(info);
      }

      const choices = doc.createElement("select");
      choices.setAttribute("aria-label", en ? "Filtered graph nodes" : "筛选后的图谱节点");
      choices.size = 10;
      if (isOverlay) {
        choices.className = "ra-node-list-select";
      } else {
        choices.style.cssText = "flex:auto;min-height:90px;font:inherit";
      }

      const count = doc.createElement("span");
      count.setAttribute("role", "status");
      count.setAttribute("aria-live", "polite");
      if (isOverlay) count.className = "ra-node-list-meta";

      const open = doc.createElement("button");
      open.type = "button";
      open.textContent = en ? "Open details" : "查看详情";
      if (isOverlay) {
        open.className = "ra-node-list-open";
      } else {
        open.style.cssText = "padding:8px;border:1px solid var(--line);background:var(--chip);color:var(--ink);border-radius:8px;cursor:pointer";
      }

      open.onclick = () => {
        if (!choices.value) return;
        focusedNode = choices.value;
        if (typeof select === "function") select(choices.value, isOverlay);
        if (isOverlay) {
          const label = (activeGraph && activeGraph.hasNode(choices.value) && activeGraph.getNodeAttribute(choices.value, "label")) || choices.value;
          announceStatus(en ? `Opened details for ${label}` : `已打开节点详情：${label}`);
        }
      };
      choices.ondblclick = open.onclick;
      choices.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); open.click(); } };

      const onPanelKeydown = e => {
        if (isOverlay && e.key === "Escape") {
          e.preventDefault();
          if (typeof e.stopPropagation === "function") e.stopPropagation();
          if (typeof onClose === "function") onClose(true);
        }
      };
      if (isOverlay && typeof panel.addEventListener === "function") {
        panel.addEventListener("keydown", onPanelKeydown);
      }

      panel.append(choices, count, open);
      container.append(panel);

      const hint = !isOverlay && typeof container.querySelector === "function" ? container.querySelector("#hint") : null;
      if (hint) hint.hidden = true;

      function rebuild() {
        const previous = choices.value;
        const q = filterInput ? String(filterInput.value || "").trim().toLowerCase() : "";
        const options = doc.createDocumentFragment();
        let shown = 0;
        let hasPrevious = false;
        for (const id of nodeVisible) {
          const label = (activeGraph && activeGraph.hasNode(id) && activeGraph.getNodeAttribute(id, "label")) || id;
          if (q && !String(label).toLowerCase().includes(q) && !String(id).toLowerCase().includes(q)) {
            continue;
          }
          const item = doc.createElement("option");
          item.value = id;
          item.textContent = label;
          options.appendChild(item);
          shown++;
          if (id === previous) hasPrevious = true;
        }
        choices.replaceChildren(options);
        open.disabled = choices.disabled = shown === 0;
        if (q) {
          count.textContent = en ? `${shown} of ${nodeVisible.size} nodes` : `${shown} / ${nodeVisible.size} 个节点`;
        } else {
          count.textContent = nodeVisible.size + (en ? " nodes" : " 个节点");
        }
        if (hasPrevious) choices.value = previous;
        else if (shown > 0) choices.selectedIndex = 0;
      }

      if (filterInput) {
        filterInput.oninput = rebuild;
      }

      const api = {
        panel,
        choices,
        filterInput,
        rebuild,
        focus(id) {
          if (!id || !nodeVisible.has(id)) return;
          choices.value = id;
        },
        open() {
          if (!isOverlay) return;
          panel.hidden = false;
          rebuild();
          if (state.sel && nodeVisible.has(state.sel)) choices.value = state.sel;
          else if (focusedNode && nodeVisible.has(focusedNode)) choices.value = focusedNode;
          if (typeof choices.focus === "function") choices.focus();
        },
        close() {
          if (!isOverlay) return;
          panel.hidden = true;
        },
        isOpen() {
          return isOverlay ? !panel.hidden : true;
        },
        destroy() {
          if (isOverlay && typeof panel.removeEventListener === "function") {
            panel.removeEventListener("keydown", onPanelKeydown);
          }
          if (typeof panel.remove === "function") panel.remove();
          if (hint) hint.hidden = false;
        },
      };
      api.rebuild();
      return api;
    }

    function mountInteractiveControls(container, doc, sigma, select) {
      if (!container || !doc || typeof doc.createElement !== "function") return null;
      const en = isEnglish(doc);
      ensureGraphStyles(doc);
      wrapCameraAnimate(sigma, doc);

      if (typeof container.setAttribute === "function") {
        container.setAttribute("tabindex", "0");
      }

      const hint = typeof container.querySelector === "function" ? container.querySelector("#hint") : null;
      const originalHintText = hint ? hint.textContent : null;
      if (hint) {
        hint.textContent = en
          ? "Wheel/buttons to zoom · Drag/Arrows to pan · [/] cycle nodes · Enter for details · Home to reset"
          : "滚轮/按钮缩放 · 拖动/方向键平移 · [/] 切换节点 · Enter 看详情 · Home 重置";
      }

      const toolbar = doc.createElement("div");
      toolbar.className = "ra-graph-toolbar";
      toolbar.setAttribute("role", "toolbar");
      toolbar.setAttribute("aria-label", en ? "Graph view and node controls" : "图谱视图与节点控制");

      let toggleBtn = null;

      function setOverlayOpen(nextOpen, restoreFocus) {
        if (!listView || typeof listView.open !== "function") return;
        if (nextOpen) {
          listView.open();
          if (toggleBtn) toggleBtn.setAttribute("aria-expanded", "true");
          announceStatus(en ? `Opened node list (${nodeVisible.size} visible nodes)` : `已打开节点列表（${nodeVisible.size} 个可见节点）`);
        } else {
          listView.close();
          if (toggleBtn) toggleBtn.setAttribute("aria-expanded", "false");
          if (restoreFocus && toggleBtn && typeof toggleBtn.focus === "function") toggleBtn.focus();
          announceStatus(en ? "Closed node list" : "已关闭节点列表");
        }
      }

      listView = buildNodeListPanel(container, doc, {
        en,
        mode: "overlay",
        select,
        onClose: (restoreFocus) => setOverlayOpen(false, restoreFocus),
      });

      function pan(dx, dy, dirZh, dirEn) {
        const cam = sigma && typeof sigma.getCamera === "function" ? sigma.getCamera() : null;
        if (!cam || typeof cam.getState !== "function") return;
        const st = cam.getState();
        const step = 0.12 * (st.ratio || 1);
        const next = { x: st.x + dx * step, y: st.y + dy * step };
        if (typeof cam.animate === "function") cam.animate(next, { duration: 180 });
        else if (typeof cam.setState === "function") cam.setState(next);
        announceStatus(en ? `Panned view ${dirEn}` : `已向${dirZh}平移视图`);
      }

      function zoom(factor, isIn) {
        const cam = sigma && typeof sigma.getCamera === "function" ? sigma.getCamera() : null;
        if (!cam || typeof cam.getState !== "function") return;
        const st = cam.getState();
        const raw = isIn ? (st.ratio || 1) / factor : (st.ratio || 1) * factor;
        const bounded = typeof cam.getBoundedRatio === "function"
          ? cam.getBoundedRatio(raw)
          : Math.max(0.03, Math.min(4, raw));
        const next = { ratio: bounded };
        if (typeof cam.animate === "function") cam.animate(next, { duration: 180 });
        else if (typeof cam.setState === "function") cam.setState(next);
        const pct = Math.round(100 / Math.max(0.01, bounded));
        announceStatus(
          en
            ? (isIn ? `Zoomed in (${pct}%)` : `Zoomed out (${pct}%)`)
            : (isIn ? `已放大视图（${pct}%）` : `已缩小视图（${pct}%）`)
        );
      }

      function resetView() {
        const cam = sigma && typeof sigma.getCamera === "function" ? sigma.getCamera() : null;
        if (!cam) return;
        const next = { x: 0.5, y: 0.5, ratio: 1, angle: 0 };
        if (typeof cam.animate === "function") cam.animate(next, { duration: 180 });
        else if (typeof cam.setState === "function") cam.setState(next);
        announceStatus(en ? "View reset (100%)" : "已重置视图（100%）");
      }

      function cycleNode(delta) {
        const ids = Array.from(nodeVisible);
        if (!ids.length) {
          announceStatus(en ? "No visible nodes under current filters" : "当前筛选下没有可见节点");
          return null;
        }
        const cur = focusedNode && nodeVisible.has(focusedNode)
          ? focusedNode
          : (state.sel && nodeVisible.has(state.sel) ? state.sel : null);
        let idx = cur ? ids.indexOf(cur) : -1;
        if (idx < 0) idx = delta >= 0 ? 0 : ids.length - 1;
        else idx = (idx + delta + ids.length) % ids.length;
        const id = ids[idx];
        focusedNode = id;
        setHover(id);
        listView?.focus(id);
        const label = (activeGraph && activeGraph.hasNode(id) && activeGraph.getNodeAttribute(id, "label")) || id;
        announceStatus(
          en
            ? `Node ${idx + 1} of ${ids.length}: ${label} (press Enter for details)`
            : `节点 ${idx + 1}/${ids.length}：${label}（按 Enter 查看详情）`
        );
        return id;
      }

      function openFocusedNode() {
        let id = focusedNode && nodeVisible.has(focusedNode)
          ? focusedNode
          : (state.sel && nodeVisible.has(state.sel) ? state.sel : null);
        if (!id && nodeVisible.size) id = nodeVisible.values().next().value;
        if (!id) {
          announceStatus(en ? "No visible nodes to open" : "当前没有可查看的节点");
          return;
        }
        focusedNode = id;
        if (typeof select === "function") select(id, true);
        else setSelection(id);
        const label = (activeGraph && activeGraph.hasNode(id) && activeGraph.getNodeAttribute(id, "label")) || id;
        announceStatus(en ? `Opened details for ${label}` : `已打开节点详情：${label}`);
      }

      function clearSelection() {
        focusedNode = null;
        setHover(null);
        setSelection(null);
        announceStatus(en ? "Cleared node selection" : "已清除节点选择");
      }

      function makeBtn(action, { glyph, text, ariaLabel, title, onClick }) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "ra-graph-btn";
        btn.setAttribute("data-action", action);
        if (ariaLabel) btn.setAttribute("aria-label", ariaLabel);
        if (title) btn.setAttribute("title", title);
        if (glyph) {
          const span = doc.createElement("span");
          span.setAttribute("aria-hidden", "true");
          span.textContent = glyph;
          btn.appendChild(span);
        } else {
          btn.textContent = text;
        }
        btn.onclick = onClick;
        toolbar.appendChild(btn);
        return btn;
      }

      makeBtn("pan-left", {
        glyph: "←",
        ariaLabel: en ? "Pan left" : "左移",
        title: en ? "Pan left (Left Arrow)" : "左移（←）",
        onClick: () => pan(-1, 0, "左", "left"),
      });
      makeBtn("pan-right", {
        glyph: "→",
        ariaLabel: en ? "Pan right" : "右移",
        title: en ? "Pan right (Right Arrow)" : "右移（→）",
        onClick: () => pan(1, 0, "右", "right"),
      });
      makeBtn("pan-up", {
        glyph: "↑",
        ariaLabel: en ? "Pan up" : "上移",
        title: en ? "Pan up (Up Arrow)" : "上移（↑）",
        onClick: () => pan(0, 1, "上", "up"),
      });
      makeBtn("pan-down", {
        glyph: "↓",
        ariaLabel: en ? "Pan down" : "下移",
        title: en ? "Pan down (Down Arrow)" : "下移（↓）",
        onClick: () => pan(0, -1, "下", "down"),
      });
      makeBtn("zoom-in", {
        glyph: "+",
        ariaLabel: en ? "Zoom in" : "放大",
        title: en ? "Zoom in (+)" : "放大（+）",
        onClick: () => zoom(1.35, true),
      });
      makeBtn("zoom-out", {
        glyph: "−",
        ariaLabel: en ? "Zoom out" : "缩小",
        title: en ? "Zoom out (-)" : "缩小（-）",
        onClick: () => zoom(1.35, false),
      });
      makeBtn("reset", {
        text: en ? "Reset" : "重置",
        ariaLabel: en ? "Reset view" : "重置视图",
        title: en ? "Reset view (Home)" : "重置视图（Home）",
        onClick: resetView,
      });
      makeBtn("prev-node", {
        glyph: "‹",
        ariaLabel: en ? "Previous node" : "上一个节点",
        title: en ? "Previous node ([)" : "上一个节点（[）",
        onClick: () => cycleNode(-1),
      });
      makeBtn("next-node", {
        glyph: "›",
        ariaLabel: en ? "Next node" : "下一个节点",
        title: en ? "Next node (])" : "下一个节点（]）",
        onClick: () => cycleNode(1),
      });
      makeBtn("open-details", {
        text: en ? "Details" : "详情",
        ariaLabel: en ? "Details of focused node" : "详情：打开当前节点",
        title: en ? "Open node details (Enter)" : "打开节点详情（Enter）",
        onClick: openFocusedNode,
      });
      toggleBtn = makeBtn("toggle-list", {
        text: en ? "Node list" : "节点列表",
        title: en ? "Toggle accessible node list" : "切换节点列表",
        onClick: () => setOverlayOpen(!listView.isOpen(), false),
      });
      toggleBtn.setAttribute("aria-expanded", "false");
      toggleBtn.setAttribute("aria-controls", "ra-node-list-overlay");

      container.appendChild(toolbar);

      const onKeydown = e => {
        if (!e || e.ctrlKey || e.metaKey || e.altKey) return;
        if (isInteractiveTarget(e.target, container)) return;
        switch (e.key) {
          case "ArrowLeft":
            e.preventDefault();
            pan(-1, 0, "左", "left");
            break;
          case "ArrowRight":
            e.preventDefault();
            pan(1, 0, "右", "right");
            break;
          case "ArrowUp":
            e.preventDefault();
            pan(0, 1, "上", "up");
            break;
          case "ArrowDown":
            e.preventDefault();
            pan(0, -1, "下", "down");
            break;
          case "+":
          case "=":
            e.preventDefault();
            zoom(1.35, true);
            break;
          case "-":
          case "_":
            e.preventDefault();
            zoom(1.35, false);
            break;
          case "Home":
            e.preventDefault();
            resetView();
            break;
          case "[":
            e.preventDefault();
            cycleNode(-1);
            break;
          case "]":
            e.preventDefault();
            cycleNode(1);
            break;
          case "Enter":
          case " ":
            e.preventDefault();
            openFocusedNode();
            break;
          case "Escape":
            e.preventDefault();
            if (listView && typeof listView.isOpen === "function" && listView.isOpen()) {
              setOverlayOpen(false, false);
            } else {
              clearSelection();
            }
            break;
          default:
            break;
        }
      };

      if (typeof container.addEventListener === "function") {
        container.addEventListener("keydown", onKeydown);
      }

      return () => {
        if (typeof container.removeEventListener === "function") {
          container.removeEventListener("keydown", onKeydown);
        }
        if (typeof toolbar.remove === "function") toolbar.remove();
        if (hint && originalHintText !== null) hint.textContent = originalHintText;
      };
    }

    // Sigma needs several WebGL contexts. A disabled GPU or a context limit
    // can leave its constructor with partially attached canvases. Keep the
    // same graph, filters and detail lookup usable on those devices.
    function createRenderer(container, options, select) {
      if (controlsCleanup) {
        controlsCleanup();
        controlsCleanup = null;
      }
      if (listView) {
        listView.destroy();
        listView = null;
      }
      focusedNode = null;

      labelGraphContainer(container);
      if (container && container.style) {
        container.style.overflow = "hidden";
        container.style.minWidth = "0";
        container.style.maxWidth = "100%";
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      try {
        if (root.Sigma) {
          const sigma = new root.Sigma(activeGraph, container, options);
          if (container && typeof container.querySelectorAll === "function") {
            container.querySelectorAll("canvas").forEach(el => el.setAttribute("aria-hidden", "true"));
          }
          const doc = (container && container.ownerDocument) || docRef;
          controlsCleanup = mountInteractiveControls(container, doc, sigma, select);
          const RO = root.ResizeObserver || (typeof ResizeObserver !== "undefined" ? ResizeObserver : null);
          if (RO && container) {
            resizeObserver = new RO(() => {
              if (activeRenderer && activeRenderer !== sigma) return;
              try {
                if (typeof sigma.resize === "function") sigma.resize();
                if (typeof sigma.scheduleRefresh === "function") sigma.scheduleRefresh();
                else if (typeof sigma.refresh === "function") sigma.refresh();
              } catch { /* ignore resize after kill */ }
            });
            resizeObserver.observe(container);
          }
          return sigma;
        }
      } catch (error) {
        if (!/blendFunc|webgl|gl context/i.test(String(error))) throw error;
      }
      container.querySelectorAll("canvas").forEach(el => el.remove());
      const doc = container.ownerDocument;
      const en = isEnglish(doc);
      ensureGraphStyles(doc);
      listView = buildNodeListPanel(container, doc, { en, mode: "fallback", select });
      return null;
    }

    function detach() {
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      if (controlsCleanup) {
        controlsCleanup();
        controlsCleanup = null;
      }
      listView?.destroy();
      listView = null;
      focusedNode = null;
      activeGraph = null;
      activeRenderer = null;
      nodeVisible.clear();
      edgeVisible.clear();
      resetFocusCache();
    }

    function refresh() {
      syncFocus();
      if (activeRenderer) activeRenderer.refresh();
    }

    function scheduleRefresh() {
      syncFocus();
      if (!activeRenderer) return;
      if (typeof activeRenderer.scheduleRefresh === "function") {
        activeRenderer.scheduleRefresh();
      } else {
        activeRenderer.refresh();
      }
    }

    function updateFilters() {
      rebuildVisibility();
      listView?.rebuild();
      refresh();
    }

    function setHover(node) {
      const next = node || null;
      if (state.hover === next) return;
      state.hover = next;
      syncFocus();
      scheduleRefresh();
    }

    function setSelection(node) {
      state.sel = node || null;
      listView?.focus(state.sel);
      syncFocus();
      refresh();
    }

    // Sigma shallow-clones node attributes with Object.assign before calling nodeReducer,
    // so mutating `a` in place avoids per-node object allocation on every hover frame.
    function nodeReducer(n, a) {
      a.color = nodeColor(a);
      if (!nodeVisible.has(n)) {
        a.hidden = true;
        return a;
      }
      const focus = state.hover || state.sel || null;
      if (focus !== activeFocus || activeFocusGraph !== activeGraph) syncFocus(focus);
      if (focus) {
        if (n !== focus && !focusNeighbors.has(n)) {
          a.color = "#cbd5e166";
          a.label = "";
          a.zIndex = 0;
        } else {
          a.zIndex = 2;
          a.forceLabel = a.kind !== "paper" || n === focus;
        }
      }
      if (n === state.sel) {
        a.highlighted = true;
      }
      return a;
    }

    // Check focusEdges.has(e) first when a focus node is active so >98% of edges
    // exit in O(1) without touching extremities() or getNodeAttributes().
    function edgeReducer(e, a) {
      const focus = state.hover || state.sel || null;
      if (focus !== activeFocus || activeFocusGraph !== activeGraph) syncFocus(focus);
      if (focus) {
        if (!focusEdges.has(e) || !edgeVisible.has(e)) {
          a.hidden = true;
          return a;
        }
        a.size = (a.size || 0.5) * 1.6;
        return a;
      }
      if (!edgeVisible.has(e)) {
        a.hidden = true;
      }
      return a;
    }

    return {
      nodeReducer,
      edgeReducer,
      setGraph,
      createRenderer,
      setRenderer,
      detach,
      refresh,
      scheduleRefresh,
      updateFilters,
      rebuildVisibility,
      syncFocus,
      setHover,
      setSelection,
      announceStatus,
      announceAlert,
      announceSearch,
      // Expose read-only cache accessors for testing and diagnostics.
      get nodeVisible() { return nodeVisible; },
      get edgeVisible() { return edgeVisible; },
      get focusNeighbors() { return focusNeighbors; },
      get focusEdges() { return focusEdges; },
    };
  }

  root.createSchoolGraph = createSchoolGraph;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { createSchoolGraph };
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
