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
    let activeFocus = null;
    let activeFocusGraph = null;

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

    function detach() {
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
      setRenderer,
      detach,
      refresh,
      scheduleRefresh,
      updateFilters,
      rebuildVisibility,
      syncFocus,
      setHover,
      setSelection,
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
