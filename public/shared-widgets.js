/* MolAstria 共享无障碍控件（shared-widgets.js）：
   - fileBox：原生 <button type="button"> + 同级隐藏 <input type="file">，不写会截断可见文字的 aria-label（满足 WCAG 2.5.3 Label in Name 与 4.1.2 Name, Role, Value），支持点击、键盘、拖放与可选粘贴抽屉。
   - scrollableOutput：带 tabindex="0"、role="region" 和可访问名称的滚动输出块（<pre> 或 diff 容器），满足 WCAG 2.1.1 Keyboard 与 4.1.2 Name, Role, Value。
   - announce / setStatus：持久化屏幕外礼貌/紧急实时区域播报（ARIA22 / ARIA19，满足 WCAG 4.1.3 Status Messages）。
   - bindFieldError / clearFieldErrors：表单字段错误绑定 aria-invalid 与 aria-describedby（ARIA21 / ARIA1，满足 WCAG 3.3.1 Error Identification）。
   零外部依赖；按 document.documentElement.lang === 'en' 区分中英文，不依赖 i18n.js。 */
(function () {
  'use strict';
  const isEn = () => document.documentElement.lang === 'en';
  const L = (zh, en) => (isEn() ? en : zh);

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  /**
   * 选文件 / 拖进来 / 可选粘贴抽屉。
   * - onFiles(File[])：直接收到 File 数组。
   * - onText(text, name, errKind)：逐个读成文本；超过 maxSize 调 onText(null, name, 'big')，读取失败调 onText(null, name, 'read')。
   * 返回包裹 <div>，内含原生 <button type="button"> 和同级隐藏 <input type="file">（不把 input 嵌套进 button）。
   */
  function fileBox({
    accept = '',
    title,
    hint,
    onFiles,
    onText,
    paste = false,
    multiple = false,
    id,
    maxSize = 80e6,
    pasteHint,
    dropClass = '',
    wrapClass = 'mw-filebox',
    pasteClass = 'mw-paste',
    rowClass = 'mw-row',
    btnClass = 'mw-btn',
  } = {}) {
    const input = h('input', { type: 'file', accept, hidden: true, multiple, id });
    const btnClasses = ['mw-drop', dropClass].filter(Boolean).join(' ');
    const trigger = h(
      'button',
      { type: 'button', class: btnClasses },
      h('b', { text: title || L('选择文件，或者拖到这里', 'Choose a file, or drop it here') }),
      hint ? h('small', { text: hint }) : null
    );

    const handleFiles = async (rawFiles) => {
      const list = [...(rawFiles || [])];
      if (!list.length) return;
      const picked = multiple ? list : list.slice(0, 1);
      if (typeof onFiles === 'function') onFiles(picked);
      if (typeof onText === 'function') {
        for (const f of picked) {
          if (maxSize && f.size > maxSize) {
            onText(null, f.name, 'big');
            continue;
          }
          try {
            onText(await f.text(), f.name);
          } catch {
            onText(null, f.name, 'read');
          }
        }
      }
    };

    trigger.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
      handleFiles(input.files);
      input.value = '';
    });
    trigger.addEventListener('dragover', (e) => {
      e.preventDefault();
      trigger.dataset.over = 'true';
    });
    trigger.addEventListener('dragleave', () => {
      delete trigger.dataset.over;
    });
    trigger.addEventListener('drop', (e) => {
      e.preventDefault();
      delete trigger.dataset.over;
      handleFiles(e.dataTransfer?.files);
    });

    const wrap = h('div', { class: wrapClass || null }, trigger, input);
    if (paste && typeof onText === 'function') {
      const ta = h('textarea', {
        rows: '6',
        spellcheck: 'false',
        placeholder: pasteHint || L('把文件内容贴在这里', 'Paste the file contents here'),
      });
      const readBtn = h(
        'button',
        {
          type: 'button',
          class: btnClass,
          onclick: () => {
            if (ta.value.trim()) onText(ta.value, '');
          },
        },
        L('读入粘贴的内容', 'Read the pasted text')
      );
      wrap.append(
        h(
          'details',
          { class: pasteClass },
          h('summary', { text: L('或者粘贴文字', 'Or paste text') }),
          ta,
          h('div', { class: rowClass }, readBtn)
        )
      );
    }
    return wrap;
  }

  /**
   * 键盘可聚焦、可滚动的输出块（<pre> 或 diff 容器）。
   * 始终设置 tabindex="0"、role="region"，以及 aria-labelledby 或 aria-label。
   */
  function scrollableOutput({ tag = 'pre', text = '', className = '', label, labelledBy, attrs } = {}) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.setAttribute('tabindex', '0');
    el.setAttribute('role', 'region');
    if (labelledBy) el.setAttribute('aria-labelledby', labelledBy);
    else el.setAttribute('aria-label', label || L('生成内容', 'Generated output'));
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v != null && v !== false) el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    if (text) el.textContent = text;
    return el;
  }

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

  // ── 表单错误绑定（ARIA21 aria-invalid / ARIA1 aria-describedby）──────────
  let errIdSeq = 0;
  const fieldErrorState = new WeakMap();

  function detachFieldError(inputEl) {
    if (!inputEl) return;
    const st = fieldErrorState.get(inputEl);
    if (st) {
      inputEl.removeEventListener('input', st.onEdit);
      inputEl.removeEventListener('change', st.onEdit);
      const cur = (inputEl.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
      const kept = cur.filter((id) => !st.ids.has(id));
      if (kept.length) inputEl.setAttribute('aria-describedby', kept.join(' '));
      else inputEl.removeAttribute('aria-describedby');
      fieldErrorState.delete(inputEl);
    }
    inputEl.removeAttribute('aria-invalid');
  }

  /**
   * 标记无效字段（aria-invalid="true"）、经 aria-describedby 关联错误提示、播报错误并在用户修改时自动清除。
   */
  function bindFieldError(inputEl, messageEl, errorText, options = {}) {
    const opts = options || {};
    const text = errorText == null ? '' : String(errorText);
    if (messageEl && errorText !== undefined && errorText !== null) {
      messageEl.textContent = text;
    }
    if (inputEl) {
      inputEl.setAttribute('aria-invalid', 'true');
      let st = fieldErrorState.get(inputEl);
      if (!st) {
        const onEdit = () => detachFieldError(inputEl);
        st = { ids: new Set(), onEdit };
        fieldErrorState.set(inputEl, st);
        inputEl.addEventListener('input', onEdit);
        inputEl.addEventListener('change', onEdit);
      }
      if (messageEl) {
        if (!messageEl.id) messageEl.id = `mw-field-err-${++errIdSeq}`;
        const cur = (inputEl.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
        if (!cur.includes(messageEl.id)) cur.push(messageEl.id);
        inputEl.setAttribute('aria-describedby', cur.join(' '));
        st.ids.add(messageEl.id);
      }
      if (opts.focus) inputEl.focus();
    }
    if (opts.announce !== false && text.trim()) {
      announce(text.trim(), { politeness: opts.politeness || 'assertive' });
    }
  }

  /**
   * 清除表单（或单个控件）内所有失效的错误标记和 aria-describedby 关联。
   */
  function clearFieldErrors(formEl) {
    if (!formEl) return;
    if (formEl.getAttribute?.('aria-invalid') === 'true' || fieldErrorState.has(formEl)) {
      detachFieldError(formEl);
    }
    if (typeof formEl.querySelectorAll === 'function') {
      const invalids = formEl.querySelectorAll('[aria-invalid="true"]');
      for (const el of invalids) detachFieldError(el);
    }
  }

  window.MolAstriaWidgets = {
    fileBox,
    scrollableOutput,
    announce,
    setStatus,
    bindFieldError,
    clearFieldErrors,
  };
})();
