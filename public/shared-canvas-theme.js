/* Shared cached theme tokens and font strings for Canvas2D science modules.
   Reads the 16 shared CSS custom properties from document.documentElement and
   fontFamily from document.body lazily on first use, then reuses them across
   animation frames and slider drags until the theme, font, style, or system
   color scheme changes. */
(() => {
  'use strict';

  const root = typeof document !== 'undefined' ? document.documentElement : null;
  let cachedColors = null;
  let cachedFont = null;
  let ver = 1;
  let lastTheme = null;
  let lastFont = null;
  let lastStyle = null;

  function snapshotAttrs() {
    if (!root || typeof root.getAttribute !== 'function') return;
    lastTheme = root.getAttribute('data-theme');
    lastFont = root.getAttribute('data-font');
    lastStyle = root.getAttribute('style');
  }

  function attrsChanged() {
    if (!root || typeof root.getAttribute !== 'function') return false;
    return (
      root.getAttribute('data-theme') !== lastTheme ||
      root.getAttribute('data-font') !== lastFont ||
      root.getAttribute('style') !== lastStyle
    );
  }

  function invalidate() {
    cachedColors = null;
    cachedFont = null;
    ver++;
    snapshotAttrs();
  }

  function checkSyncDrift() {
    if ((cachedColors !== null || cachedFont !== null) && attrsChanged()) {
      invalidate();
    }
  }

  function colors() {
    checkSyncDrift();
    if (cachedColors) return cachedColors;
    const s = getComputedStyle(root);
    const g = (n) => s.getPropertyValue(n).trim();
    snapshotAttrs();
    cachedColors = {
      ink: g('--ink'),
      ink2: g('--ink-2'),
      muted: g('--muted'),
      faint: g('--faint'),
      line: g('--line'),
      strong: g('--line-strong'),
      accent: g('--accent-text'),
      accentFill: g('--accent'),
      gold: g('--gold'),
      info: g('--info'),
      warn: g('--warn'),
      ok: g('--ok'),
      danger: g('--danger'),
      paper: g('--paper'),
      surface: g('--surface'),
      violet: g('--violet'),
    };
    return cachedColors;
  }

  function font(px, w = 500) {
    checkSyncDrift();
    if (cachedFont === null) {
      const body = document.body;
      if (body) {
        snapshotAttrs();
        cachedFont = getComputedStyle(body).fontFamily;
      } else {
        return `${w} ${px}px sans-serif`;
      }
    }
    return `${w} ${px}px ${cachedFont}`;
  }

  function version() {
    checkSyncDrift();
    return ver;
  }

  snapshotAttrs();

  if (root && typeof MutationObserver === 'function') {
    new MutationObserver(() => {
      if (cachedColors !== null || cachedFont !== null || attrsChanged()) {
        invalidate();
      }
    }).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-font', 'style'] });
  }

  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq) {
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', invalidate);
      else if (typeof mq.addListener === 'function') mq.addListener(invalidate);
    }
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('chemhub:theme', invalidate);
  }

  window.MolAstriaCanvasTheme = {
    colors,
    font,
    version,
    invalidate,
  };
})();
