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
    let activeFocus = null;
    let activeFocusGraph = null;
    let statusLive = null;
    let alertLive = null;

    const docRef = config.document || (typeof document !== "undefined" ? document : null);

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

    // Sigma needs several WebGL contexts. A disabled GPU or a context limit
    // can leave its constructor with partially attached canvases. Keep the
    // same graph, filters and detail lookup usable on those devices.
    function createRenderer(container, options, select) {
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
      const en = doc.documentElement.lang === "en";
      const panel = doc.createElement("section");
      panel.className = "ra-node-list";
      panel.style.cssText = "position:absolute;inset:0;display:flex;flex-direction:column;gap:10px;padding:16px;background:var(--canvas);overflow:auto";
      const info = doc.createElement("div");
      info.textContent = en
        ? "WebGL unavailable. Browse the filtered nodes here or use search to open details."
        : "当前无法使用 WebGL。可在下方浏览筛选后的节点，也可通过搜索查看详情。";
      const choices = doc.createElement("select");
      choices.setAttribute("aria-label", en ? "Filtered graph nodes" : "筛选后的图谱节点");
      choices.size = 10;
      choices.style.cssText = "flex:auto;min-height:90px;font:inherit";
      const count = doc.createElement("span");
      count.setAttribute("role", "status");
      count.setAttribute("aria-live", "polite");
      const open = doc.createElement("button");
      open.type = "button";
      open.textContent = en ? "Open details" : "查看详情";
      open.style.cssText = "padding:8px;border:1px solid var(--line);background:var(--chip);color:var(--ink);border-radius:8px;cursor:pointer";
      open.onclick = () => { if (choices.value) select(choices.value); };
      choices.ondblclick = open.onclick;
      choices.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); open.click(); } };
      panel.append(info, choices, count, open);
      container.append(panel);
      const hint = container.querySelector("#hint");
      if (hint) hint.hidden = true;
      listView = {
        rebuild() {
          const previous = choices.value;
          const options = doc.createDocumentFragment();
          for (const id of nodeVisible) {
            const item = doc.createElement("option");
            item.value = id;
            item.textContent = activeGraph.getNodeAttribute(id, "label") || id;
            options.appendChild(item);
          }
          choices.replaceChildren(options);
          open.disabled = choices.disabled = !nodeVisible.size;
          count.textContent = nodeVisible.size + (en ? " nodes" : " 个节点");
          if (nodeVisible.has(previous)) choices.value = previous;
          else if (nodeVisible.size) choices.selectedIndex = 0;
        },
        focus(id) { if (nodeVisible.has(id)) choices.value = id; },
        destroy() { panel.remove(); if (hint) hint.hidden = false; },
      };
      listView.rebuild();
      return null;
    }

    function detach() {
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
      listView?.destroy();
      listView = null;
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
