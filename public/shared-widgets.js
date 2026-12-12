/* MolAstria 共享无障碍控件（shared-widgets.js）：
   - fileBox：原生 <button type="button"> + 同级隐藏 <input type="file">，不写会截断可见文字的 aria-label（满足 WCAG 2.5.3 Label in Name 与 4.1.2 Name, Role, Value），支持点击、键盘、拖放与可选粘贴抽屉。
   - scrollableOutput：带 tabindex="0"、role="region" 和可访问名称的滚动输出块（<pre> 或 diff 容器），满足 WCAG 2.1.1 Keyboard 与 4.1.2 Name, Role, Value。
   - labeledField：为表单控件提供持久可见的 <label> 并通过 for/id 绑定（WCAG 3.3.2 / H44 / G131）。
   - bindFieldError：同步 aria-invalid 与 aria-describedby，保留已有提示 ID（WCAG 3.3.1 / ARIA1 / ARIA21 / G83）。
   零外部依赖；按 document.documentElement.lang === 'en' 区分中英文，不依赖 i18n.js。 */
(function () {
  'use strict';
  const isEn = () => document.documentElement.lang === 'en';
  const L = (zh, en) => (isEn() ? en : zh);
  let uid = 0;
  const nextId = (prefix) => `${prefix}-${++uid}`;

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

  function describedByTokens(el) {
    return String(el.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter(Boolean);
  }

  function setDescribedByTokens(el, tokens) {
    if (tokens.length) el.setAttribute('aria-describedby', tokens.join(' '));
    else el.removeAttribute('aria-describedby');
  }

  /**
   * 为控件包裹持久可见的 <label> 并显式建立 for/id 关联（WCAG H44 / G131）。
   * 可选 hint 会在控件下方渲染提示并追加到 aria-describedby。
   */
  function labeledField({ label, control, id, className = 'mw-field', hint, hintId } = {}) {
    if (!control) return null;
    const ctlId = id || control.id || nextId('mw-field');
    if (!control.id) control.id = ctlId;
    const kids = [h('span', { class: 'mw-field-label', text: label || '' }), control];
    if (hint) {
      const hid = hintId || `${ctlId}-hint`;
      kids.push(h('small', { class: 'mw-field-hint', id: hid, text: hint }));
      const tokens = describedByTokens(control);
      if (!tokens.includes(hid)) {
        tokens.push(hid);
        setDescribedByTokens(control, tokens);
      }
    }
    return h('label', { class: className || null, for: ctlId }, ...kids);
  }

  /**
   * 绑定或清除字段校验错误（WCAG ARIA21 / ARIA1 / G83）：
   * - invalid 为真时设置 aria-invalid="true" 并将 errorEl.id 追加到 aria-describedby（保留已有 token）；
   * - invalid 为假时移除 aria-invalid 并仅移除 errorEl.id。
   * opts 可传布尔值（表示 invalid）或对象 { invalid, message }。
   */
  function bindFieldError(control, errorEl, opts = false) {
    if (!control || !errorEl) return;
    const isObj = opts && typeof opts === 'object';
    const invalid = isObj ? Boolean(opts.invalid) : Boolean(opts);
    if (isObj && opts.message !== undefined) errorEl.textContent = opts.message || '';
    const errId = errorEl.id || (errorEl.id = nextId('mw-err'));
    const tokens = describedByTokens(control).filter((tok) => tok !== errId);
    if (invalid) {
      control.setAttribute('aria-invalid', 'true');
      tokens.push(errId);
    } else {
      control.removeAttribute('aria-invalid');
    }
    setDescribedByTokens(control, tokens);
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
      const taField = labeledField({
        label: L('粘贴文件内容', 'Paste file contents'),
        control: ta,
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
          taField,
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

  window.MolAstriaWidgets = { fileBox, scrollableOutput, labeledField, bindFieldError };
})();
