// Persistent live regions for search, status messages and forms.
(() => {
  'use strict';
  // ── 持久化屏幕外实时区域（ARIA22 polite / ARIA19 assertive）────────────────
  const SR_STYLE = 'position:fixed;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0;pointer-events:none';
  const liveRegions = { polite: null, assertive: null };
  const liveRafs = { polite: 0, assertive: 0 };
  const debounceTimers = new Map();

  function makeLiveRegion(id, role, politeness) {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div');
      el.id = id;
      el.className = 'mw-sr-only';
      el.setAttribute('role', role);
      el.setAttribute('aria-live', politeness);
      el.setAttribute('aria-atomic', 'true');
      el.style.cssText = SR_STYLE;
      document.body.appendChild(el);
    }
    return el;
  }

  function ensureLiveRegions() {
    if (typeof document === 'undefined' || !document.body) return null;
    if (!liveRegions.polite || !liveRegions.polite.isConnected) {
      liveRegions.polite = makeLiveRegion('mw-live-polite', 'status', 'polite');
    }
    if (!liveRegions.assertive || !liveRegions.assertive.isConnected) {
      liveRegions.assertive = makeLiveRegion('mw-live-assertive', 'alert', 'assertive');
    }
    return liveRegions;
  }

  if (typeof document !== 'undefined') {
    if (document.body) ensureLiveRegions();
    else document.addEventListener('DOMContentLoaded', ensureLiveRegions, { once: true });
  }

  function commitAnnouncement(channel, text) {
    const regions = ensureLiveRegions();
    if (!regions) return;
    const region = regions[channel];
    if (!region) return;
    if (liveRafs[channel]) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(liveRafs[channel]);
      else clearTimeout(liveRafs[channel]);
      liveRafs[channel] = 0;
    }
    // Clear first and set on the next animation frame so identical consecutive messages still trigger speech.
    region.textContent = '';
    if (!text) return;
    const schedule = typeof requestAnimationFrame === 'function'
      ? (fn) => requestAnimationFrame(fn)
      : (fn) => setTimeout(fn, 16);
    liveRafs[channel] = schedule(() => {
      liveRafs[channel] = 0;
      region.textContent = text;
    });
  }

  /**
   * 播报状态消息到持久化屏幕外实时区域。
   * options: 'polite' | 'assertive' | { politeness?: 'polite' | 'assertive', assertive?: boolean, debounce?: number, key?: string }
   */
  function announce(message, options = {}) {
    const opts = typeof options === 'string' ? { politeness: options } : (options || {});
    const channel = (opts.politeness === 'assertive' || opts.assertive === true) ? 'assertive' : 'polite';
    const text = message == null ? '' : String(message).trim();
    const delay = Number(opts.debounce) > 0 ? Number(opts.debounce) : 0;
    const bucket = opts.key || channel;

    if (debounceTimers.has(bucket)) {
      clearTimeout(debounceTimers.get(bucket));
      debounceTimers.delete(bucket);
    }

    if (!text) {
      commitAnnouncement(channel, '');
      return;
    }

    if (delay > 0) {
      debounceTimers.set(bucket, setTimeout(() => {
        debounceTimers.delete(bucket);
        commitAnnouncement(channel, text);
      }, delay));
      return;
    }

    commitAnnouncement(channel, text);
  }

  /**
   * 更新可见状态容器（保留 data-bad / data-warn），保持容器挂载在无障碍树中，并通过持久化实时区域播报。
   * options: 'bad' | 'warn' | '' | { kind?: 'bad' | 'warn' | '', politeness?: 'polite' | 'assertive', announce?: boolean, debounce?: number, key?: string }
   */
  function setStatus(el, message, options = {}) {
    if (!el) return;
    const opts = typeof options === 'string' ? { kind: options } : (options || {});
    const kind = opts.kind || '';
    const text = message == null ? '' : String(message);
    el.textContent = text;
    el.dataset.bad = String(kind === 'bad');
    el.dataset.warn = String(kind === 'warn');
    if (opts.announce === false) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    const politeness = opts.politeness || (kind === 'bad' ? 'assertive' : 'polite');
    announce(trimmed, { politeness, debounce: opts.debounce, key: opts.key });
  }

  const copyButtonState = new WeakMap();

  function isEnglishPage() {
    return typeof document !== 'undefined' && document.documentElement?.lang === 'en';
  }

  function getCopyTextTarget(button) {
    if (
      button &&
      button.childElementCount === 1 &&
      button.firstElementChild &&
      button.firstElementChild.tagName === 'SPAN' &&
      button.textContent === button.firstElementChild.textContent
    ) {
      return button.firstElementChild;
    }
    return button;
  }

  /**
   * 复制文本到剪贴板，更新按钮提示文字并通过持久化实时区域播报状态（成功 ARIA22 polite / 失败 ARIA19 assertive）。
   * 不移动键盘焦点，也不改变按钮 DOM 结构；快速连点时保留原始空闲文案并重置计时器。
   */
  async function copyWithStatus(text, options = {}) {
    const opts = options || {};
    const en = isEnglishPage();
    const button = opts.button || null;
    const copiedLabel = opts.copiedLabel != null ? String(opts.copiedLabel) : (en ? 'Copied' : '已复制');
    const errorLabel = opts.errorLabel != null ? String(opts.errorLabel) : (en ? 'Copy failed' : '复制失败');
    const announceSuccess = opts.announceSuccess != null
      ? String(opts.announceSuccess)
      : (en ? 'Copied to clipboard' : '已复制到剪贴板');
    const announceError = opts.announceError != null
      ? String(opts.announceError)
      : (en ? 'Copy failed. Please select and copy manually.' : '复制失败，请手动选中复制。');
    const rawDelay = opts.delay == null ? 1500 : Number(opts.delay);
    const delay = Number.isFinite(rawDelay) && rawDelay >= 0 ? rawDelay : 1500;
    const doneAttr = Boolean(opts.doneAttr);

    let state = null;
    let seq = 0;
    if (button) {
      state = copyButtonState.get(button);
      if (state) {
        if (state.timer) {
          clearTimeout(state.timer);
          state.timer = 0;
        }
        if (opts.idleLabel != null) state.idleText = String(opts.idleLabel);
      } else {
        const textTarget = getCopyTextTarget(button);
        state = {
          timer: 0,
          seq: 0,
          textTarget,
          idleText: opts.idleLabel != null ? String(opts.idleLabel) : textTarget.textContent,
        };
        copyButtonState.set(button, state);
      }
      seq = ++state.seq;
    }

    const applyButtonFeedback = (label, ok) => {
      if (!button || !state || state.seq !== seq) return;
      if (state.timer) {
        clearTimeout(state.timer);
        state.timer = 0;
      }
      state.textTarget.textContent = label;
      if (doneAttr && button.dataset) {
        if (ok) button.dataset.done = '1';
        else delete button.dataset.done;
      }
      state.timer = setTimeout(() => {
        if (state.seq !== seq) return;
        state.timer = 0;
        state.textTarget.textContent = state.idleText;
        if (doneAttr && button.dataset) delete button.dataset.done;
        copyButtonState.delete(button);
      }, delay);
    };

    const payload = text == null ? '' : String(text);
    try {
      const clip = typeof navigator !== 'undefined' ? navigator.clipboard : null;
      if (!clip || typeof clip.writeText !== 'function') {
        throw new Error('Clipboard API unavailable');
      }
      await clip.writeText(payload);
      applyButtonFeedback(copiedLabel, true);
      announce(announceSuccess, { politeness: 'polite' });
      return true;
    } catch (err) {
      if (typeof opts.onError === 'function') {
        try { opts.onError(err); } catch { /* ignore fallback errors */ }
      }
      applyButtonFeedback(errorLabel, false);
      announce(announceError, { politeness: 'assertive' });
      return false;
    }
  }

  window.MolAstriaWidgets = { ...window.MolAstriaWidgets, announce, setStatus, copyWithStatus };
})();
