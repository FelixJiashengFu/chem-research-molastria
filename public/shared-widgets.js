/* MolAstria 共享无障碍控件（shared-widgets.js）：
   - fileBox：原生 <button type="button"> + 同级隐藏 <input type="file">，不写会截断可见文字的 aria-label（满足 WCAG 2.5.3 Label in Name 与 4.1.2 Name, Role, Value），支持点击、键盘、拖放与可选粘贴抽屉。
   - scrollableOutput：带 tabindex="0"、role="region" 和可访问名称的滚动输出块（<pre> 或 diff 容器），满足 WCAG 2.1.1 Keyboard 与 4.1.2 Name, Role, Value。
   - canvasControls：为交互画布或 SVG 视图提供键盘操作（方向键、+/-、Home 等）、单点触控按钮栏与 aria-live="polite" 状态读数，满足 WCAG 2.1.1 Keyboard 与 2.5.7 Dragging Movements。
   - tapToUse：触屏上手指划过大图时页面照常滚动，点一下图才归手指管，点到外面又还给页面。
   - semanticAction：为自定义 SVG/HTML 可点元素补齐 tabindex="0"、role="button"、双语 aria-label、可选 aria-pressed 及 Enter/Space 激活，满足 WCAG 2.1.1 与 4.1.2。
   - announce / setStatus：持久化屏幕外礼貌/紧急实时区域播报（ARIA22 / ARIA19，满足 WCAG 4.1.3 Status Messages）。
   - bindFieldError / clearFieldErrors：表单字段错误绑定 aria-invalid 与 aria-describedby（ARIA21 / ARIA1，满足 WCAG 3.3.1 Error Identification）。
   - labeledField：为表单控件提供持久可见的 <label> 并通过 for/id 绑定（WCAG 3.3.2 / H44 / G131）。
   - preserveFocus / createFocusAnchor：在动态 innerHTML 重绘（含异步重试流程）中保留或按序恢复键盘焦点，防止焦点掉回 document.body（满足 WCAG 2.4.3 Focus Order 与 2.4.7 Focus Visible）。
   - motionControl：统一的减少动态效果状态解析与暂停/继续动画按钮（监听 molastria:motion、storage 与 prefers-reduced-motion，满足 WCAG 2.2 SC 2.2.2、4.1.2 与 4.1.3）。
   - svgA11y：为内联 SVG 字符串的根 <svg> 注入装饰性（aria-hidden="true" focusable="false"）或信息性（role="img" 与 aria-label / aria-labelledby）无障碍属性（满足 WCAG 2.2 SC 1.1.1、ARIA6、ARIA10，避免 F38）。
   零外部依赖；按 document.documentElement.lang === 'en' 区分中英文，不依赖 i18n.js。 */
(function () {
  'use strict';
  const isEn = () => document.documentElement.lang === 'en';
  const L = (zh, en) => (isEn() ? en : zh);
  const pickLabel = (v, fallback = '') => {
    if (Array.isArray(v)) return L(v[0], v[1]);
    return v == null ? fallback : String(v);
  };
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

  function escHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[c]));
  }

  function mergeTokenAttr(el, attrName, tokens) {
    const list = (Array.isArray(tokens) ? tokens : String(tokens || '').split(/\s+/))
      .map((s) => String(s || '').trim())
      .filter(Boolean);
    if (!list.length) return;
    const cur = String(el.getAttribute(attrName) || '')
      .split(/\s+/)
      .filter(Boolean);
    for (const tok of list) {
      if (!cur.includes(tok)) cur.push(tok);
    }
    el.setAttribute(attrName, cur.join(' '));
  }

  /**
   * 为控件包裹持久可见的 <label> 并显式建立 for/id 关联（WCAG H44 / G131）。
   * 可选 hint 会在控件下方渲染提示并追加到 aria-describedby。
   */
  function labeledField({ label, control, id, className = 'mw-field', hint, hintId } = {}) {
    if (!control) return null;
    const ctlId = control.id || id || nextId('mw-field');
    if (!control.id) control.id = ctlId;
    const kids = [h('span', { class: 'mw-field-label', text: pickLabel(label, '') }), control];
    const hintText = pickLabel(hint, '');
    if (hintText) {
      const hid = hintId || `${ctlId}-hint`;
      kids.push(h('small', { class: 'mw-field-hint', id: hid, text: hintText }));
      const tokens = describedByTokens(control);
      if (!tokens.includes(hid)) {
        tokens.push(hid);
        setDescribedByTokens(control, tokens);
      }
    }
    return h('label', { class: className || null, for: ctlId }, ...kids);
  }

  /**
   * 为已存在的表单控件（如表格单元格内或行内输入框）绑定可访问名称和说明（WCAG ARIA14 / ARIA16）。
   */
  function labelInput(control, { label, labelledBy, describedBy, id } = {}) {
    if (!control) return null;
    if (id && !control.id) control.id = id;
    if (labelledBy) {
      const ids = (Array.isArray(labelledBy) ? labelledBy : String(labelledBy).split(/\s+/))
        .map((s) => String(s || '').trim())
        .filter(Boolean);
      if (ids.length) control.setAttribute('aria-labelledby', ids.join(' '));
    } else if (label != null) {
      const text = pickLabel(label, '').trim();
      if (text) control.setAttribute('aria-label', text);
    }
    if (describedBy) mergeTokenAttr(control, 'aria-describedby', describedBy);
    return control;
  }

  /**
   * 为紧凑行内表单控件生成 <label> 包裹器（WCAG H44 / G131）。
   */
  function inlineField({
    label,
    control,
    id,
    before = '',
    after = '',
    labelHidden = false,
    className = 'mw-inline-field',
  } = {}) {
    if (!control) return null;
    const ctlId = control.id || id || nextId('mw-inline');
    if (!control.id) control.id = ctlId;
    const kids = [];
    const labelText = pickLabel(label, '');
    if (labelText) {
      kids.push(h('span', { class: labelHidden ? 'sr-only' : 'mw-inline-label', text: labelText }));
    }
    const beforeText = pickLabel(before, '');
    if (beforeText) kids.push(beforeText);
    kids.push(control);
    const afterText = pickLabel(after, '');
    if (afterText) kids.push(afterText);
    return h('label', { class: className || null, for: ctlId }, ...kids);
  }

  /**
   * 为数据表 <tbody> 内的输入框/选择框自动关联同行任务名与同列表头（WCAG ARIA16）。
   */
  function labelTableInputs(tableEl, {
    prefix = 'mw-tbl',
    rowSelector = '[data-row-label], th[scope="row"]',
  } = {}) {
    if (!tableEl || typeof tableEl.querySelectorAll !== 'function') return [];
    const headers = [...tableEl.querySelectorAll('thead th')];
    const basePrefix = tableEl.id ? `${tableEl.id}-a11y` : nextId(prefix);
    headers.forEach((th, idx) => {
      if (!th.id) th.id = `${basePrefix}-col-${idx}`;
    });
    const labeled = [];
    const rows = [...tableEl.querySelectorAll('tbody tr')];
    rows.forEach((tr, rIdx) => {
      const cells = tr.cells ? [...tr.cells] : [...tr.querySelectorAll('th, td')];
      if (!cells.length) return;
      const rowLabelEl = tr.querySelector(rowSelector) || cells[0];
      if (rowLabelEl && !rowLabelEl.id) rowLabelEl.id = `${basePrefix}-row-${rIdx}`;
      cells.forEach((cell, cIdx) => {
        const controls = [...cell.querySelectorAll('input, select, textarea')];
        if (!controls.length) return;
        const colEl = headers[cIdx];
        const ids = [];
        if (rowLabelEl?.id) ids.push(rowLabelEl.id);
        if (colEl?.id && colEl !== rowLabelEl) ids.push(colEl.id);
        for (const ctl of controls) {
          if (ctl.type === 'hidden') continue;
          if (ids.length) {
            labelInput(ctl, { labelledBy: ids });
            labeled.push(ctl);
          }
        }
      });
    });
    return labeled;
  }

  /**
   * 构建可访问单选按钮组 DOM（WCAG H71 <fieldset>/<legend> 或 ARIA17 role="radiogroup"）。
   */
  function radioGroup({
    name,
    legend,
    labelledBy,
    options = [],
    value,
    className = '',
    legendClass = '',
    legendHidden = false,
    inline = false,
    as = 'fieldset',
    attrs,
    onChange,
  } = {}) {
    const groupName = name || nextId('mw-radio');
    const classes = ['mw-radiogroup', inline ? 'mw-radiogroup-inline' : '', className].filter(Boolean).join(' ');
    const legendText = pickLabel(legend, '');
    const useFieldset = as !== 'div';
    const rootAttrs = { class: classes, ...(attrs || {}) };
    if (!useFieldset) {
      rootAttrs.role = 'radiogroup';
      if (labelledBy) rootAttrs['aria-labelledby'] = Array.isArray(labelledBy) ? labelledBy.join(' ') : String(labelledBy);
      else if (legendText) rootAttrs['aria-label'] = legendText;
    }
    const groupEl = h(useFieldset ? 'fieldset' : 'div', rootAttrs);
    if (useFieldset && legendText) {
      const lClass = ['mw-radiogroup-legend', legendHidden ? 'sr-only' : '', legendClass].filter(Boolean).join(' ');
      groupEl.append(h('legend', { class: lClass, text: legendText }));
    }
    for (const opt of options) {
      if (!opt) continue;
      const optVal = String(opt.value ?? '');
      const isChecked = value !== undefined ? String(value) === optVal : !!opt.checked;
      const inputAttrs = {
        type: 'radio',
        name: groupName,
        value: optVal,
        id: opt.id || null,
        checked: isChecked || null,
        disabled: opt.disabled ? true : null,
        ...(opt.attrs || {}),
      };
      const input = h('input', inputAttrs);
      if (typeof onChange === 'function') {
        input.addEventListener('change', (e) => {
          if (input.checked) onChange(optVal, e, input);
        });
      }
      groupEl.append(h('label', { class: ['mw-radio-opt', opt.className || ''].filter(Boolean).join(' ') }, input, ' ', pickLabel(opt.label, optVal)));
    }
    return groupEl;
  }

  /**
   * 构建可访问单选按钮组 HTML 字符串（供基于模板字符串的渲染器复用）。
   */
  function radioGroupHTML({
    name,
    legend,
    labelledBy,
    options = [],
    value,
    className = '',
    legendClass = '',
    legendHidden = false,
    inline = false,
    as = 'fieldset',
    attrs,
  } = {}) {
    const groupName = name || nextId('mw-radio');
    const classes = ['mw-radiogroup', inline ? 'mw-radiogroup-inline' : '', className].filter(Boolean).join(' ');
    const legendText = pickLabel(legend, '');
    const useFieldset = as !== 'div';
    const renderAttrs = (obj) => Object.entries(obj || {})
      .filter(([, v]) => v != null && v !== false)
      .map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${escHtml(v)}"`))
      .join('');
    const rootAttrs = { class: classes, ...(attrs || {}) };
    if (!useFieldset) {
      rootAttrs.role = 'radiogroup';
      if (labelledBy) rootAttrs['aria-labelledby'] = Array.isArray(labelledBy) ? labelledBy.join(' ') : String(labelledBy);
      else if (legendText) rootAttrs['aria-label'] = legendText;
    }
    const legendHtml = useFieldset && legendText
      ? `<legend class="${escHtml(['mw-radiogroup-legend', legendHidden ? 'sr-only' : '', legendClass].filter(Boolean).join(' '))}">${escHtml(legendText)}</legend>`
      : '';
    const optsHtml = options.filter(Boolean).map((opt) => {
      const optVal = String(opt.value ?? '');
      const isChecked = value !== undefined ? String(value) === optVal : !!opt.checked;
      const inputAttrs = {
        type: 'radio',
        name: groupName,
        value: optVal,
        id: opt.id || null,
        checked: isChecked || null,
        disabled: opt.disabled ? true : null,
        ...(opt.attrs || {}),
      };
      const optClass = ['mw-radio-opt', opt.className || ''].filter(Boolean).join(' ');
      return `<label class="${escHtml(optClass)}"><input${renderAttrs(inputAttrs)}> ${escHtml(pickLabel(opt.label, optVal))}</label>`;
    }).join('');
    const tag = useFieldset ? 'fieldset' : 'div';
    return `<${tag}${renderAttrs(rootAttrs)}>${legendHtml}${optsHtml}</${tag}>`;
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

  /**
   * 统一的动画暂停/继续控制器：解析 data-motion、localStorage['molastria-motion'] 与 prefers-reduced-motion，
   * 订阅 molastria:motion、跨标签页 storage 与媒体查询变化，并提供双语 aria-pressed 按钮与 polite 状态播报。
   */
  function motionControl(opts = {}) {
    const pauseLabel = opts.pauseLabel || ['暂停动画', 'Pause animation'];
    const playLabel = opts.playLabel || ['继续动画', 'Play animation'];
    const pausedStatus = opts.pausedStatus || ['动画已暂停', 'Animation paused'];
    const playingStatus = opts.playingStatus || ['动画已继续', 'Animation playing'];
    const onChange = typeof opts.onChange === 'function' ? opts.onChange : null;

    const motionMQ = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

    const readStoredMotion = () => {
      try {
        return localStorage.getItem('molastria-motion');
      } catch {
        return null;
      }
    };

    const resolveReduced = () => {
      const ds = document.documentElement?.dataset?.motion;
      if (ds === 'off') return true;
      if (ds === 'on') return false;
      const stored = readStoredMotion();
      if (stored === 'off') return true;
      if (stored === 'on') return false;
      return !!(motionMQ && motionMQ.matches);
    };

    let reduced = resolveReduced();
    let userOverride = null;
    let paused = typeof opts.initialPaused === 'boolean' ? opts.initialPaused : reduced;

    const btn = h('button', {
      type: 'button',
      class: ['mw-motion-btn', opts.className || ''].filter(Boolean).join(' '),
      'data-mw-motion': '1',
      'aria-pressed': String(paused),
      text: pickLabel(paused ? playLabel : pauseLabel),
    });
    if (opts.id) btn.id = opts.id;

    let ownedStatus = false;
    let statusEl = opts.statusEl || null;
    const announceFn = typeof opts.announce === 'function' ? opts.announce : null;

    const ensureStatusEl = () => {
      if (statusEl && statusEl.isConnected) return statusEl;
      if (!statusEl) {
        statusEl = h('span', {
          class: 'mw-sr-only mw-motion-status',
          role: 'status',
          'aria-live': 'polite',
          'aria-atomic': 'true',
        });
        statusEl.style.cssText = 'position:fixed;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);clip-path:inset(50%);white-space:nowrap;border:0;pointer-events:none';
        ownedStatus = true;
      }
      if (!statusEl.isConnected) {
        const host = opts.statusContainer || opts.container || btn.parentElement || document.body;
        if (host) host.append(statusEl);
      }
      return statusEl;
    };

    const announceState = (isPaused) => {
      const msg = pickLabel(isPaused ? pausedStatus : playingStatus);
      if (announceFn) {
        announceFn(msg);
        return;
      }
      const el = ensureStatusEl();
      if (el) el.textContent = msg;
    };

    const getState = () => ({
      paused,
      running: !paused,
      reduced,
      userOverride,
    });

    const syncButton = () => {
      btn.setAttribute('aria-pressed', String(paused));
      btn.textContent = pickLabel(paused ? playLabel : pauseLabel);
    };

    const notify = (source) => {
      syncButton();
      if (onChange) onChange({ ...getState(), source });
    };

    const setPaused = (next, { user = true, announce: shouldAnnounce = user } = {}) => {
      const val = !!next;
      if (user) userOverride = val;
      const changed = val !== paused;
      paused = val;
      if (changed || user) {
        notify(user ? 'user' : 'api');
        if (shouldAnnounce) announceState(paused);
      } else {
        syncButton();
      }
      return paused;
    };

    const toggle = () => setPaused(!paused, { user: true, announce: true });

    btn.addEventListener('click', () => {
      toggle();
    });

    const applyPref = (nextReduced, source) => {
      reduced = !!nextReduced;
      if (userOverride !== null) return;
      const changed = paused !== reduced;
      paused = reduced;
      syncButton();
      if (changed && onChange) onChange({ ...getState(), source });
    };

    const onMotionEvent = (e) => {
      let nextReduced;
      if (typeof e?.detail?.reduced === 'boolean') nextReduced = e.detail.reduced;
      else if (typeof e?.detail?.on === 'boolean') nextReduced = !e.detail.on;
      else nextReduced = resolveReduced();
      applyPref(nextReduced, 'event');
    };

    const onStorage = (e) => {
      if (e && e.key !== null && e.key !== 'molastria-motion') return;
      const v = e && e.key === 'molastria-motion' ? e.newValue : readStoredMotion();
      const nextReduced = v === 'off' ? true : v === 'on' ? false : !!(motionMQ && motionMQ.matches);
      applyPref(nextReduced, 'storage');
    };

    const onMQ = () => {
      const stored = readStoredMotion();
      if (stored === 'off' || stored === 'on') return;
      if (document.documentElement?.dataset?.motion === 'off') return;
      applyPref(!!(motionMQ && motionMQ.matches), 'media');
    };

    window.addEventListener('molastria:motion', onMotionEvent);
    window.addEventListener('storage', onStorage);
    motionMQ?.addEventListener?.('change', onMQ);

    if (opts.container) {
      opts.container.append(btn);
      if (!announceFn) ensureStatusEl();
    } else if (!announceFn && opts.statusEl) {
      statusEl = opts.statusEl;
    }

    return {
      button: btn,
      get statusEl() {
        return announceFn ? null : ensureStatusEl();
      },
      isPaused: () => paused,
      isReduced: () => reduced,
      getUserOverride: () => userOverride,
      getState,
      setPaused,
      toggle,
      clearOverride() {
        userOverride = null;
        applyPref(resolveReduced(), 'reset');
      },
      sync: syncButton,
      destroy() {
        window.removeEventListener('molastria:motion', onMotionEvent);
        window.removeEventListener('storage', onStorage);
        motionMQ?.removeEventListener?.('change', onMQ);
        btn.remove();
        if (ownedStatus && statusEl) statusEl.remove();
      },
    };
  }

  /**
   * 为交互画布或 SVG 视图提供键盘控制、单点按钮栏和 polite 状态读数。
   * 多次对同一个 target 调用时幂等更新回调与状态，不会重复插入工具栏或事件监听。
   */
  function canvasControls(target, opts = {}) {
    if (!target) return null;
    if (target._mwCanvasCtl) {
      target._mwCanvasCtl.update(opts);
      return target._mwCanvasCtl;
    }

    let cur = { ...opts };
    const buttonsById = new Map();

    target.dataset.mwCanvas = '1';
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '0');

    const FOCUSABLE_DESCENDANTS = '[tabindex], button, a[href], [role="button"]';
    const applyLabel = (o) => {
      if (o.label != null) target.setAttribute('aria-label', pickLabel(o.label));
      else if (!target.getAttribute('aria-label')) target.setAttribute('aria-label', L('交互画布：可用方向键和下方按钮操作', 'Interactive canvas: use arrow keys or the buttons below'));
      const existingRole = target.getAttribute('role');
      if (o.role) target.setAttribute('role', o.role);
      else if (!existingRole || existingRole === 'img') {
        const hasFocusableKids = typeof target.querySelector === 'function' && !!target.querySelector(FOCUSABLE_DESCENDANTS);
        target.setAttribute('role', hasFocusableKids ? 'group' : 'application');
      }
    };
    applyLabel(cur);

    const wrap = h('div', { class: ['mw-canvas-ctl', cur.compact ? 'mw-canvas-compact' : '', cur.className || ''].filter(Boolean).join(' ') });
    if (cur.hidden) wrap.hidden = true;

    const toolbar = h('div', {
      class: 'mw-canvas-bar',
      role: 'toolbar',
      'aria-label': pickLabel(cur.toolbarLabel, L('画布操作', 'Canvas controls')),
    });
    const statusEl = h('p', {
      class: 'mw-canvas-status',
      role: 'status',
      'aria-live': 'polite',
      'aria-atomic': 'true',
    });

    const announce = (msg) => {
      if (msg == null) return;
      statusEl.textContent = pickLabel(msg);
    };

    let motionCtl = null;
    let ownsMotion = false;
    if (cur.motion) {
      if (cur.motion.button && typeof cur.motion.toggle === 'function') {
        motionCtl = cur.motion;
        motionCtl.button.classList.add('mw-canvas-btn');
      } else {
        const mOpts = typeof cur.motion === 'object' ? cur.motion : {};
        motionCtl = motionControl({
          ...mOpts,
          className: ['mw-canvas-btn', mOpts.className || ''].filter(Boolean).join(' '),
          announce: typeof mOpts.announce === 'function' ? mOpts.announce : announce,
        });
        ownsMotion = true;
      }
    }

    const readStatus = () => typeof cur.getStatus === 'function' ? cur.getStatus() : null;
    const runAction = (fn, e) => {
      if (typeof fn !== 'function') return;
      const res = fn(e, ctl);
      if (typeof res === 'string' || Array.isArray(res)) announce(res);
      else announce(readStatus());
    };

    const buildDefaultRows = (o) => {
      const mode = o.mode || 'pan';
      const dirLabels = mode === 'rotate'
        ? { left: ['左转', 'Left'], right: ['右转', 'Right'], up: ['上仰', 'Up'], down: ['下俯', 'Down'] }
        : mode === 'probe'
          ? { left: ['向左', 'Left'], right: ['向右', 'Right'], up: ['向上', 'Up'], down: ['向下', 'Down'] }
          : mode === 'point'
            ? { left: ['左移', 'Left'], right: ['右移', 'Right'], up: ['上移', 'Up'], down: ['下移', 'Down'] }
            : mode === 'select'
              ? { left: ['向左选', 'Left'], right: ['向右选', 'Right'], up: ['向上选', 'Up'], down: ['向下选', 'Down'] }
              : { left: ['左移', 'Left'], right: ['右移', 'Right'], up: ['上移', 'Up'], down: ['下移', 'Down'] };
      const defaultActivate = mode === 'point'
        ? ['加点 / 删点', 'Add / remove']
        : mode === 'select'
          ? ['选择', 'Select']
          : ['打开', 'Open'];
      const row = [];
      if (o.onLeft) row.push({ id: 'left', label: o.leftLabel || dirLabels.left, action: (e, c) => cur.onLeft?.(e, c) });
      if (o.onRight) row.push({ id: 'right', label: o.rightLabel || dirLabels.right, action: (e, c) => cur.onRight?.(e, c) });
      if (o.onUp) row.push({ id: 'up', label: o.upLabel || dirLabels.up, action: (e, c) => cur.onUp?.(e, c) });
      if (o.onDown) row.push({ id: 'down', label: o.downLabel || dirLabels.down, action: (e, c) => cur.onDown?.(e, c) });
      if (o.onZoomIn) row.push({ id: 'zoomIn', label: o.zoomInLabel || ['放大', 'Zoom in'], action: (e, c) => cur.onZoomIn?.(e, c) });
      if (o.onZoomOut) row.push({ id: 'zoomOut', label: o.zoomOutLabel || ['缩小', 'Zoom out'], action: (e, c) => cur.onZoomOut?.(e, c) });
      if (o.onPrev) row.push({ id: 'prev', label: o.prevLabel || ['上一个', 'Prev'], action: (e, c) => cur.onPrev?.(e, c) });
      if (o.onNext) row.push({ id: 'next', label: o.nextLabel || ['下一个', 'Next'], action: (e, c) => cur.onNext?.(e, c) });
      if (o.onActivate) row.push({ id: 'activate', label: o.activateLabel || defaultActivate, action: (e, c) => cur.onActivate?.(e, c) });
      if (o.onReset) row.push({ id: 'reset', label: o.resetLabel || ['复位', 'Reset'], action: (e, c) => cur.onReset?.(e, c) });
      if (o.onClear) row.push({ id: 'clear', label: o.clearLabel || ['清除', 'Clear'], push: true, action: (e, c) => cur.onClear?.(e, c) });
      return row.length ? [row] : [];
    };

    const makeBtn = (item) => {
      if (item.el) {
        if (item.id) buttonsById.set(item.id, item.el);
        return item.el;
      }
      const btn = h('button', {
        type: 'button',
        class: ['mw-canvas-btn', item.push ? 'mw-push' : '', item.className || ''].filter(Boolean).join(' '),
        'aria-label': item.ariaLabel ? pickLabel(item.ariaLabel) : null,
        'aria-pressed': item.pressed != null ? String(!!item.pressed) : null,
        disabled: !!item.disabled,
        text: pickLabel(item.label),
      });
      btn.addEventListener('click', (e) => runAction(item.action || item.onClick, e));
      if (item.id) buttonsById.set(item.id, btn);
      return btn;
    };

    const renderButtons = (o) => {
      buttonsById.clear();
      toolbar.replaceChildren();
      const rows = Array.isArray(o.rows) ? o.rows.map((r) => (Array.isArray(r) ? [...r] : [r])) : buildDefaultRows(o);
      if (motionCtl) {
        const hasMotionSlot = rows.some((row) => row.some((item) => item && (item.id === 'motion' || item.el === motionCtl.button)));
        if (!hasMotionSlot) {
          if (rows.length) rows[rows.length - 1].push({ id: 'motion', el: motionCtl.button });
          else rows.push([{ id: 'motion', el: motionCtl.button }]);
        }
      }
      for (const rowSpec of rows) {
        const rowEl = h('div', { class: 'mw-canvas-row' });
        const items = Array.isArray(rowSpec) ? rowSpec : [rowSpec];
        for (const item of items) {
          if (!item) continue;
          if (Array.isArray(item.group)) {
            const grp = h('div', { class: 'mw-canvas-group' });
            for (const sub of item.group) if (sub) grp.append(makeBtn(sub));
            rowEl.append(grp);
          } else {
            rowEl.append(makeBtn(item));
          }
        }
        if (rowEl.childNodes.length) toolbar.append(rowEl);
      }
    };

    renderButtons(cur);
    wrap.append(toolbar, statusEl);
    if (cur.initialStatus != null) announce(cur.initialStatus);

    const isLandmark = (el) => {
      if (!el) return false;
      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'MAIN' || tag === 'ASIDE' || tag === 'NAV' || tag === 'HEADER' || tag === 'FOOTER' || tag === 'SEARCH') return true;
      const role = typeof el.getAttribute === 'function' ? String(el.getAttribute('role') || '').trim().toLowerCase() : '';
      return role === 'main' || role === 'complementary' || role === 'navigation' || role === 'banner' || role === 'contentinfo' || role === 'search' || role === 'region';
    };

    if (cur.container) {
      cur.container.append(wrap);
    } else if (cur.insertAfter && isLandmark(cur.insertAfter)) {
      cur.insertAfter.append(wrap);
    } else if (cur.insertAfter && cur.insertAfter.parentNode) {
      cur.insertAfter.parentNode.insertBefore(wrap, cur.insertAfter.nextSibling);
    } else if (target.parentNode) {
      target.parentNode.insertBefore(wrap, target.nextSibling);
    }

    const onKeyDown = (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target !== target && e.target?.closest?.('button,a,input,select,textarea,[role="button"]')) return;
      if (typeof cur.onKey === 'function') {
        const handled = cur.onKey(e, ctl);
        if (handled) {
          e.preventDefault();
          e.stopPropagation();
          if (typeof handled === 'string' || Array.isArray(handled)) announce(handled);
          else announce(readStatus());
          return;
        }
      }
      let fn = null;
      if (cur.keys && typeof cur.keys[e.key] === 'function') fn = cur.keys[e.key];
      else if (e.key === 'ArrowLeft') fn = cur.onLeft;
      else if (e.key === 'ArrowRight') fn = cur.onRight;
      else if (e.key === 'ArrowUp') fn = cur.onUp;
      else if (e.key === 'ArrowDown') fn = cur.onDown;
      else if (e.key === '+' || e.key === '=') fn = cur.onZoomIn;
      else if (e.key === '-' || e.key === '_') fn = cur.onZoomOut;
      else if (e.key === 'Home') fn = cur.onReset;
      else if (e.key === 'Escape') fn = cur.onClear;
      else if (e.key === '[') fn = cur.onPrev;
      else if (e.key === ']') fn = cur.onNext;
      else if (e.key === 'Enter' || e.key === ' ') fn = cur.onActivate;
      if (!fn) return;
      e.preventDefault();
      e.stopPropagation();
      runAction(fn, e);
    };
    target.addEventListener('keydown', onKeyDown);

    const ctl = {
      wrap,
      toolbar,
      statusEl,
      motion: motionCtl,
      announce,
      // Read the current view without sending a second live-region announcement.
      getStatus: () => pickLabel(readStatus(), statusEl.textContent),
      getButton: (id) => buttonsById.get(id) || null,
      setPressed(activeId) {
        for (const [id, btn] of buttonsById.entries()) {
          if (id === 'motion' || btn.dataset.mwMotion === '1') continue;
          if (btn.hasAttribute('aria-pressed')) btn.setAttribute('aria-pressed', String(id === activeId));
        }
      },
      setVisible(show) {
        wrap.hidden = !show;
      },
      update(nextOpts = {}) {
        cur = { ...cur, ...nextOpts };
        applyLabel(cur);
        if (nextOpts.rows) renderButtons(cur);
        if (nextOpts.hidden !== undefined) wrap.hidden = !!nextOpts.hidden;
      },
      destroy() {
        target.removeEventListener('keydown', onKeyDown);
        if (ownsMotion && motionCtl) motionCtl.destroy();
        delete target.dataset.mwCanvas;
        delete target._mwCanvasCtl;
        wrap.remove();
      },
    };
    target._mwCanvasCtl = ctl;
    return ctl;
  }

  /**
   * 手机和平板：图占了大半屏时，手指从图上划过去，页面照常往下滚；点一下图，手指才归它管（拖动、双指缩放），点到图外面又还给页面。
   * 点的那一下照样算数（选中一个节点）。鼠标和笔一直是直接拖。frame 是图外面那层框（要能定位），角上的一句提示放在里面，只有触屏看得见。
   * 图自己的拖动代码要把 pointercancel 当成“这次拖动作废”：页面开始滚动时浏览器发的就是它，不能当成点了一下。
   */
  function tapToUse(target, { frame = target.parentElement, hint } = {}) {
    if (!document.getElementById('mw-tap-css')) {
      document.head.append(h('style', { id: 'mw-tap-css', text: '.mw-tap{display:none;position:absolute;left:8px;top:8px;z-index:3;margin:0;padding:3px 11px;border:1px solid var(--line-strong);border-radius:99px;background:color-mix(in srgb,var(--surface) 88%,transparent);color:var(--ink-2);font:600 12.5px/1.5 var(--font-sans);pointer-events:none}'
        + '[data-mw-held]>.mw-tap{display:block;border-color:var(--gold)}@media (pointer:coarse){.mw-tap{display:block}}' }));
    }
    const note = h('p', { class: 'mw-tap', 'aria-hidden': 'true' });
    frame.append(note);
    let held = null, finger = false;
    const gone = new AbortController(), { signal } = gone;
    const hold = (on) => {
      if (on === held) return;
      held = on;
      target.style.touchAction = on ? 'none' : 'manipulation';
      frame.toggleAttribute('data-mw-held', on && finger);
      note.textContent = on ? L('点外面，页面又能滑动', 'Tap outside to scroll the page') : pickLabel(hint, L('点一下，拖动和缩放', 'Tap to pan and zoom'));
    };
    hold(false);
    target.addEventListener('click', () => { if (finger) hold(true); }, { signal });
    target.addEventListener('pointerover', (e) => { if (e.pointerType === 'pen') hold(true); }, { signal });
    // 有的库（3Dmol.js）在画布上听 touchstart / touchmove 并且 preventDefault，没点过的时候先拦下来，不然页面还是划不动
    for (const k of ['touchstart', 'touchmove']) target.addEventListener(k, (e) => { if (!held) e.stopPropagation(); }, { capture: true, passive: true, signal });
    document.addEventListener('pointerdown', (e) => {
      if (!frame.isConnected) { gone.abort(); return; }
      finger = e.pointerType === 'touch';
      if (held && !frame.contains(e.target)) hold(false);
    }, { capture: true, signal });
  }

  /**
   * 为自定义 SVG 或 HTML 可点击元素（如 <g>、<tr>）补齐语义和键盘激活：
   * tabindex="0"、role="button"、双语 aria-label、可选 aria-pressed，以及 Enter / Space 激活。
   */
  function semanticAction(el, { label, role = 'button', pressed, onActivate, bindClick = true } = {}) {
    if (!el) return null;
    const isSvg = el instanceof SVGElement;
    el.setAttribute('tabindex', '0');
    if (isSvg) el.setAttribute('focusable', 'true');
    if (role) el.setAttribute('role', role);
    if (label != null) el.setAttribute('aria-label', pickLabel(label));
    if (pressed != null) el.setAttribute('aria-pressed', String(!!pressed));
    el.classList.add('mw-action');
    for (let anc = el.parentElement || el.parentNode; anc; anc = anc.parentElement || anc.parentNode) {
      if (typeof anc.getAttribute === 'function' && typeof anc.setAttribute === 'function' && anc.getAttribute('role') === 'img') {
        anc.setAttribute('role', 'group');
      }
    }

    el._mwActionHandler = onActivate;
    if (!el._mwActionBound) {
      el._mwActionBound = true;
      el.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        if (typeof el._mwActionHandler === 'function') el._mwActionHandler(e, el);
        else el.click?.();
      });
      if (bindClick) {
        el.addEventListener('click', (e) => {
          if (typeof el._mwActionHandler === 'function') el._mwActionHandler(e, el);
        });
      }
    }
    return el;
  }

  const { announce, setStatus, copyWithStatus } = window.MolAstriaWidgets || {};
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
    // Callers with a pre-rendered message pass its validity flag instead of text.
    if (typeof errorText === 'boolean' || (errorText && typeof errorText === 'object')) {
      const state = typeof errorText === 'boolean' ? { invalid: errorText } : errorText;
      if (messageEl && state.message !== undefined) messageEl.textContent = state.message || '';
      if (!state.invalid) {
        detachFieldError(inputEl);
        if (inputEl && messageEl?.id) {
          setDescribedByTokens(inputEl, describedByTokens(inputEl).filter(id => id !== messageEl.id));
        }
        return;
      }
      errorText = state.message;
    }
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
      announce?.(text.trim(), { politeness: opts.politeness || 'assertive' });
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

  // ── preserveFocus / createFocusAnchor ────────────────────────────────────
  const tempFocusState = new WeakMap();
  const NATIVELY_FOCUSABLE = new Set(['A', 'AREA', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY']);
  const FOCUS_KEY_ATTRS = [
    'data-focus-key',
    'data-retry-rdkit',
    'data-expand-all',
    'data-clear-filter',
    'data-id',
    'data-fam',
    'data-tab',
    'data-step',
    'data-demo-note',
    'data-ai-settings',
    'data-load-demo',
    'name',
  ];

  function cssEscape(value) {
    const str = String(value);
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(str);
    }
    return str.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~\s])/g, '\\$1');
  }

  function safeFocus(el) {
    if (!el || typeof el.focus !== 'function') return false;
    try {
      el.focus({ preventScroll: true });
    } catch {
      try {
        el.focus();
      } catch {
        return false;
      }
    }
    return document.activeElement === el;
  }

  function isVisibleElement(el) {
    if (!el || el.isConnected === false || el.hidden) return false;
    if (typeof el.closest === 'function' && el.closest('[hidden],[inert]')) return false;
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      try {
        const style = window.getComputedStyle(el);
        if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
      } catch {
        /* ignore in detached / mock environments */
      }
    }
    return true;
  }

  function isFocusableTarget(el) {
    if (!isVisibleElement(el)) return false;
    if (el.disabled === true || el.getAttribute?.('aria-disabled') === 'true') return false;
    return typeof el.focus === 'function';
  }

  function isNativelyFocusable(el) {
    if (!el) return false;
    const tag = String(el.tagName || '').toUpperCase();
    if (tag === 'A' || tag === 'AREA') return Boolean(el.hasAttribute?.('href'));
    if (NATIVELY_FOCUSABLE.has(tag)) return true;
    const ti = el.getAttribute?.('tabindex');
    if (ti != null && Number(ti) >= 0) return true;
    return Boolean(el.isContentEditable);
  }

  function focusWithTempTabindex(el) {
    if (!el || !isVisibleElement(el)) return false;
    let state = tempFocusState.get(el);
    if (!state) {
      const hadTabindex = Boolean(el.hasAttribute?.('tabindex'));
      const onBlur = () => {
        el.removeEventListener?.('blur', onBlur);
        el.removeAttribute?.('data-mw-focus-fallback');
        if (!hadTabindex) el.removeAttribute?.('tabindex');
        tempFocusState.delete(el);
      };
      state = { hadTabindex, onBlur };
      tempFocusState.set(el, state);
      if (!hadTabindex) el.setAttribute?.('tabindex', '-1');
      el.setAttribute?.('data-mw-focus-fallback', 'true');
      el.addEventListener?.('blur', onBlur);
    }
    return safeFocus(el);
  }

  function defaultFocusKey(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.id) return `#${cssEscape(el.id)}`;
    const tag = String(el.tagName || '').toLowerCase();
    for (const attr of FOCUS_KEY_ATTRS) {
      if (el.hasAttribute?.(attr)) {
        const val = el.getAttribute(attr);
        if (val === '' || val == null) return `[${attr}]`;
        return `${tag}[${attr}="${cssEscape(val)}"]`;
      }
    }
    if (el.attributes) {
      for (const attr of el.attributes) {
        if (!attr.name.startsWith('data-') || attr.name === 'data-mw-focus-fallback') continue;
        if (attr.value === '') return `[${attr.name}]`;
        return `${tag}[${attr.name}="${cssEscape(attr.value)}"]`;
      }
    }
    return null;
  }

  function resolveFallbackCandidates(fallback, ctx) {
    const out = [];
    const pushItem = (item) => {
      if (!item) return;
      if (Array.isArray(item)) {
        for (const sub of item) pushItem(sub);
      } else if (typeof item === 'function') {
        pushItem(item(ctx));
      } else if (typeof item === 'string') {
        const el = document.querySelector?.(item);
        if (el) out.push(el);
      } else if (typeof item === 'object' && typeof item.focus === 'function') {
        out.push(item);
      }
    };
    pushItem(fallback);
    return out;
  }

  function isBodyOrNull(el) {
    return !el || el === document.body || el === document.documentElement;
  }

  /**
   * 为异步重绘容器创建焦点锚点（例如异步加载期间保持焦点在状态容器，失败重试后恢复到按钮；
   * 若用户在加载期间已将焦点移到容器外其他控件，则立即解除锚点，不抢夺焦点）。
   */
  function createFocusAnchor(containerOrGetter) {
    let pending = false;
    let savedSelector = null;
    const getContainer = () => (
      typeof containerOrGetter === 'function' ? containerOrGetter() : containerOrGetter
    );

    const onFocusIn = (e) => {
      if (!pending) return;
      const container = getContainer();
      if (!container || (e?.target && !container.contains?.(e.target))) {
        disarm();
      }
    };

    function disarm() {
      pending = false;
      savedSelector = null;
      document.removeEventListener?.('focusin', onFocusIn, true);
    }

    function arm(selector = null) {
      pending = true;
      savedSelector = selector || null;
      document.removeEventListener?.('focusin', onFocusIn, true);
      document.addEventListener?.('focusin', onFocusIn, true);
    }

    function canReclaim(container) {
      if (!pending) return false;
      const host = container || getContainer();
      const active = document.activeElement;
      if (isBodyOrNull(active)) return true;
      if (host && (active === host || host.contains?.(active))) return true;
      disarm();
      return false;
    }

    return {
      arm,
      disarm,
      canReclaim,
      isPending: () => pending,
      getSelector: () => savedSelector,
    };
  }

  /**
   * 在 container 的动态重绘（如 innerHTML 替换）前后保留或按严格顺序恢复键盘焦点：
   * 1. 容器内匹配焦点的重绘元素（调用方 selector/getKey 或属性键）；
   * 2. 调用方提供的 fallback 目标（元素、选择器、解析函数或数组）；
   * 3. 容器自身（临时 tabindex="-1"，失焦时自动清理）。
   */
  function preserveFocus(container, renderFn, options = {}) {
    if (typeof renderFn !== 'function') return undefined;
    if (!container) return renderFn();
    const opts = options || {};
    const anchor = opts.anchor || null;
    const active = document.activeElement;
    const hadFocusInContainer = Boolean(active && container.contains?.(active));
    const activeIsTempFallback = Boolean(hadFocusInContainer && active === container && tempFocusState.has(container));
    const anchorReclaim = Boolean(!hadFocusInContainer && anchor && anchor.canReclaim(container));
    const anchorActiveOnContainer = Boolean(activeIsTempFallback && anchor && anchor.isPending());

    if (!hadFocusInContainer && !anchorReclaim) {
      return renderFn();
    }

    let key = null;
    if (typeof opts.getKey === 'function') {
      key = opts.getKey(active, container) || null;
    } else if (typeof opts.selector === 'string' && opts.selector) {
      key = opts.selector;
    } else if (hadFocusInContainer && !activeIsTempFallback) {
      key = defaultFocusKey(active);
    }
    if (!key && (anchorReclaim || anchorActiveOnContainer) && anchor) {
      key = anchor.getSelector();
    }

    const result = renderFn();

    const currentActive = document.activeElement;
    // If renderFn() explicitly moved focus to a live interactive element outside body/container, respect it.
    if (
      currentActive &&
      currentActive !== active &&
      currentActive !== container &&
      !isBodyOrNull(currentActive) &&
      isFocusableTarget(currentActive)
    ) {
      anchor?.disarm();
      return result;
    }

    // If the previously focused element inside container survived and is still usable (and not a temp fallback awaiting reclaim), keep it.
    if (
      hadFocusInContainer &&
      !activeIsTempFallback &&
      currentActive === active &&
      container.contains?.(active) &&
      isFocusableTarget(active)
    ) {
      return result;
    }

    // 1. Try matching re-rendered selector inside container.
    if (key && typeof container.querySelector === 'function') {
      try {
        const match = container.querySelector(key);
        if (match && isFocusableTarget(match) && safeFocus(match)) {
          anchor?.disarm();
          return result;
        }
      } catch {
        /* ignore invalid selector */
      }
    }

    // 2. Try caller-supplied fallback targets (element, selector, resolver function, or array).
    const fallbackSpec = opts.fallback !== undefined ? opts.fallback : opts.fallbacks;
    if (fallbackSpec != null) {
      const candidates = resolveFallbackCandidates(fallbackSpec, { container, key, active });
      for (const candidate of candidates) {
        if (!isFocusableTarget(candidate)) continue;
        const ok = isNativelyFocusable(candidate)
          ? safeFocus(candidate)
          : focusWithTempTabindex(candidate);
        if (ok) {
          anchor?.disarm();
          return result;
        }
      }
    }

    // 3. Fall back to focusing container itself with temporary tabindex="-1".
    if (isVisibleElement(container)) {
      focusWithTempTabindex(container);
    }
    return result;
  }

  // ── createTooltip（WCAG 2.2 SC 1.4.13 / SCR39 可悬停、可按 Esc 关闭、持久显示）──
  let activeTooltip = null;
  let tooltipKeydownBound = false;

  function ensureTooltipKeydown() {
    if (tooltipKeydownBound || typeof document === 'undefined') return;
    tooltipKeydownBound = true;
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && activeTooltip && activeTooltip.isOpen()) {
        activeTooltip.dismiss();
      }
    });
  }

  /**
   * 创建符合 WCAG 2.2 SC 1.4.13（Hoverable / Dismissible / Persistent）与 SCR39 的浮层提示控制器。
   * - 始终设置 role="tooltip" 并允许指针移入提示框本身（pointer-events: auto）。
   * - 离开触发元素时使用 150–250 ms（默认 200 ms）宽限计时器，指针移入提示框时取消关闭。
   * - 全局仅注册一个 document keydown 监听，按 Escape 立即关闭且不移动指针或键盘焦点。
   * - 记录被 Escape 关闭的 trigger key，避免指针仍在同一标记内微动时立刻重新弹出。
   */
  function createTooltip(options = {}) {
    const opts = options || {};
    const container = opts.container || null;
    const hideDelay = Math.max(150, Math.min(250, Number(opts.hideDelay) || 200));
    const offsetRaw = opts.offset == null ? 10 : opts.offset;
    const offsetX = typeof offsetRaw === 'object' ? (Number(offsetRaw.x) || 10) : Number(offsetRaw);
    const offsetY = typeof offsetRaw === 'object' ? (Number(offsetRaw.y) || 10) : Number(offsetRaw);
    const margin = Number(opts.margin) || 8;
    const hideOnScroll = opts.hideOnScroll !== false;

    let el = opts.element || null;
    let created = false;
    if (!el) {
      el = document.createElement('div');
      if (opts.className) el.className = opts.className;
      (opts.parent || container || document.body).appendChild(el);
      created = true;
    }
    el.classList.add('mw-tooltip');
    el.setAttribute('role', 'tooltip');
    el.hidden = true;

    ensureTooltipKeydown();

    let currentKey = null;
    let dismissedKey = null;
    let pointerInTooltip = false;
    let closeTimer = null;

    const cancelClose = () => {
      if (closeTimer !== null) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
    };

    const positionAt = (x, y, anchorEl) => {
      const w = el.offsetWidth || 0;
      const h = el.offsetHeight || 0;
      const maxW = container ? container.clientWidth : window.innerWidth;
      const maxH = container ? container.clientHeight : window.innerHeight;

      let px = x;
      let py = y;
      if ((px == null || py == null) && anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
        const rect = anchorEl.getBoundingClientRect();
        if (container && typeof container.getBoundingClientRect === 'function') {
          const cr = container.getBoundingClientRect();
          px = rect.left - cr.left + rect.width / 2;
          py = rect.bottom - cr.top;
        } else {
          px = rect.left + rect.width / 2;
          py = rect.bottom;
        }
      }
      px = Number(px) || 0;
      py = Number(py) || 0;

      let left = px + offsetX;
      if (left + w > maxW - margin) {
        const flipped = px - w - offsetX;
        left = flipped >= margin ? flipped : Math.max(margin, maxW - w - margin);
      }
      left = Math.max(margin, left);

      let top = py + offsetY;
      if (top + h > maxH - margin) {
        const flipped = py - h - offsetY;
        top = flipped >= margin ? flipped : Math.max(margin, maxH - h - margin);
      }
      top = Math.max(margin, top);

      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(top)}px`;
    };

    const closeInternal = (rememberDismissed) => {
      cancelClose();
      const wasOpen = !el.hidden;
      if (rememberDismissed && currentKey != null) {
        dismissedKey = currentKey;
      } else if (!rememberDismissed) {
        dismissedKey = null;
      }
      currentKey = null;
      pointerInTooltip = false;
      el.hidden = true;
      if (activeTooltip === ctl) activeTooltip = null;
      if (wasOpen && typeof opts.onHide === 'function') opts.onHide(ctl);
    };

    const onTipPointerEnter = () => {
      pointerInTooltip = true;
      cancelClose();
    };

    const onTipPointerLeave = () => {
      pointerInTooltip = false;
      scheduleClose();
    };

    const onScroll = (e) => {
      if (el.hidden) return;
      if (e?.target && (e.target === el || el.contains?.(e.target))) return;
      closeInternal(false);
    };

    el.addEventListener('pointerenter', onTipPointerEnter);
    el.addEventListener('pointerleave', onTipPointerLeave);
    if (hideOnScroll && typeof window !== 'undefined') {
      window.addEventListener('scroll', onScroll, true);
    }

    function show(spec = {}) {
      const key = spec.key !== undefined ? spec.key : null;
      const force = Boolean(spec.force);
      if (!force && key != null && key === dismissedKey) return false;
      if (key !== dismissedKey) dismissedKey = null;
      cancelClose();

      if (activeTooltip && activeTooltip !== ctl && activeTooltip.isOpen()) {
        activeTooltip.hide();
      }

      const sameOpen = !el.hidden && key != null && key === currentKey && !force;
      if (sameOpen) {
        activeTooltip = ctl;
        return true;
      }

      if (spec.html !== undefined) el.innerHTML = spec.html;
      else if (spec.text !== undefined) el.textContent = spec.text;

      el.hidden = false;
      positionAt(spec.x, spec.y, spec.anchorEl);
      currentKey = key;
      activeTooltip = ctl;
      if (typeof opts.onShow === 'function') opts.onShow(ctl, spec);
      return true;
    }

    function scheduleClose(fromKey) {
      if (el.hidden) {
        if (fromKey === undefined || fromKey === dismissedKey) dismissedKey = null;
        return;
      }
      if (pointerInTooltip) return;
      if (closeTimer !== null) return;
      closeTimer = setTimeout(() => {
        closeTimer = null;
        if (!pointerInTooltip) closeInternal(false);
      }, hideDelay);
    }

    function hide() {
      closeInternal(false);
    }

    function dismiss() {
      closeInternal(true);
    }

    function clearDismissed() {
      dismissedKey = null;
    }

    function destroy() {
      closeInternal(false);
      el.removeEventListener('pointerenter', onTipPointerEnter);
      el.removeEventListener('pointerleave', onTipPointerLeave);
      if (hideOnScroll && typeof window !== 'undefined') {
        window.removeEventListener('scroll', onScroll, true);
      }
      if (created && el.parentNode) el.parentNode.removeChild(el);
    }

    const ctl = {
      el,
      show,
      scheduleClose,
      cancelClose,
      hide,
      dismiss,
      clearDismissed,
      isOpen: () => !el.hidden,
      isPointerInside: () => pointerInTooltip,
      getKey: () => currentKey,
      getDismissedKey: () => dismissedKey,
      destroy,
    };

    return ctl;
  }

  /**
   * 为未加载 shared-nav.js 的独立页或嵌入子应用注入双语「跳到主要内容」链接（WCAG 2.2 SC 2.4.1）。
   * 镜像 shared-nav.js 的 .cr-skip 焦点显现样式、#main/<main> 目标解析、tabindex="-1" 与编程聚焦行为。
   */
  function installSkipLink(opts = {}) {
    if (typeof document === 'undefined') return null;
    const labelSpec = opts.label || ['跳到主要内容', 'Skip to main content'];
    const targetSpec = opts.target || null;
    const beforeEl = opts.before || null;
    const fallbackHref = opts.href || '#main';
    const className = opts.className || 'cr-skip';

    const ensureStyle = () => {
      if (document.getElementById('mw-skip-style') || !document.head) return;
      const st = document.createElement('style');
      st.id = 'mw-skip-style';
      st.textContent =
        '.cr-skip{position:fixed;left:12px;top:8px;z-index:9999;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}' +
        '.cr-skip:focus,.cr-skip:focus-visible{width:auto;height:auto;margin:0;overflow:visible;clip-path:none;display:inline-flex;align-items:center;padding:7px 14px;border-radius:8px;background:var(--accent,#173f34);color:var(--accent-ink,#fff)!important;font:600 12.5px/1.3 var(--font-sans,system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif);letter-spacing:.02em;text-decoration:none!important;outline:2.5px solid var(--gold,#c89b3c);outline-offset:2px;box-shadow:0 6px 16px -2px rgba(26,60,47,.28),0 2px 6px rgba(200,155,60,.25)}';
      document.head.appendChild(st);
    };

    const isFocusable = (el) => {
      if (!el || typeof el.matches !== 'function') return false;
      return el.matches(
        'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [contenteditable]:not([contenteditable="false"])',
      );
    };

    let skip = document.querySelector('a.cr-skip, a.skip, a.skip-link, a.network-skip');
    if (skip && skip.dataset && skip.dataset.mwSkipBound === '1') {
      return {
        el: skip,
        resolveTarget: () => document.getElementById('main') || document.querySelector('main, [role="main"]'),
        updateLabel: () => { skip.textContent = pickLabel(labelSpec, 'Skip to main content'); },
      };
    }

    ensureStyle();
    if (!skip) {
      skip = document.createElement('a');
      skip.className = className;
      skip.setAttribute('href', fallbackHref);
      skip.setAttribute('translate', 'no');
      skip.textContent = pickLabel(labelSpec, 'Skip to main content');
    } else {
      if (!skip.classList || !skip.classList.contains('cr-skip')) {
        skip.className = skip.className ? `${skip.className} cr-skip` : 'cr-skip';
      }
      if (!skip.getAttribute('href')) skip.setAttribute('href', fallbackHref);
    }
    if (skip.dataset) skip.dataset.mwSkipBound = '1';

    const updateLabel = () => {
      const zh = skip.getAttribute('data-zh');
      const en = skip.getAttribute('data-en');
      if (zh != null || en != null) {
        skip.textContent = isEn() ? (en || zh || pickLabel(labelSpec, 'Skip to main content')) : (zh || en || pickLabel(labelSpec, '跳到主要内容'));
      } else {
        skip.textContent = pickLabel(labelSpec, 'Skip to main content');
      }
    };

    const resolveTarget = () => {
      let target = null;
      if (typeof targetSpec === 'function') {
        target = targetSpec();
      } else if (targetSpec && targetSpec.nodeType === 1) {
        target = targetSpec;
      } else if (typeof targetSpec === 'string') {
        target = document.querySelector(targetSpec);
      }
      if (!target) {
        const href = skip.getAttribute('href') || '';
        if (href.startsWith('#') && href.length > 1) {
          target = document.getElementById(href.slice(1));
        }
      }
      if (!target) {
        target = document.getElementById('main') || document.querySelector('main, [role="main"]');
      }
      if (target) {
        if (!target.id) target.id = 'main';
        skip.setAttribute('href', `#${target.id}`);
        if (!isFocusable(target) && !target.hasAttribute('tabindex')) {
          target.setAttribute('tabindex', '-1');
        }
      }
      return target;
    };

    skip.addEventListener('click', (e) => {
      const target = resolveTarget();
      if (!target) return;
      e.preventDefault();
      if (typeof target.focus === 'function') target.focus({ preventScroll: true });
      if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'start' });
    });

    const mountSkip = () => {
      ensureStyle();
      updateLabel();
      if (!skip.isConnected && document.body) {
        if (beforeEl && beforeEl.parentNode) {
          beforeEl.parentNode.insertBefore(skip, beforeEl);
        } else {
          document.body.prepend(skip);
        }
      }
      resolveTarget();
    };

    if (document.readyState === 'loading' || !document.body) {
      document.addEventListener('DOMContentLoaded', mountSkip, { once: true });
    } else {
      mountSkip();
    }
    document.addEventListener('chemhub:i18n', updateLabel);

    return { el: skip, resolveTarget, updateLabel };
  }

  const currentScript = typeof document !== 'undefined' ? document.currentScript : null;
  if (currentScript && currentScript.hasAttribute('data-skip-link')) {
    installSkipLink();
  }

  /**
   * 为内联 SVG 字符串的根 <svg> 注入无障碍属性（WCAG 2.2 SC 1.1.1 / ARIA6 / ARIA10 / F38）。
   * - decorative: true → 注入 aria-hidden="true" 与 focusable="false"
   * - labelledBy / label → 注入 role="img" 与 aria-labelledby 或经转义的 aria-label
   * 保留原有属性且幂等。
   */
  function svgA11y(svgString, opts = {}) {
    if (svgString == null) return '';
    const src = String(svgString);
    const o = opts || {};
    const decorative = Boolean(o.decorative);
    const labelledBy = o.labelledBy != null ? String(o.labelledBy).trim() : '';
    const label = o.label != null ? pickLabel(o.label, '').trim() : '';
    if (!decorative && !labelledBy && !label) return src;

    const stripAttr = (attrs, name) => attrs.replace(
      new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'>]+)`, 'gi'),
      ''
    );

    return src.replace(/<svg\b([^>]*?)(\s*\/?)>/i, (_, rawAttrs, rawClose) => {
      let attrs = rawAttrs;
      const close = rawClose.trim();
      if (decorative) {
        attrs = stripAttr(attrs, 'role');
        attrs = stripAttr(attrs, 'aria-label');
        attrs = stripAttr(attrs, 'aria-labelledby');
        attrs = stripAttr(attrs, 'aria-hidden');
        attrs = stripAttr(attrs, 'focusable');
        attrs = `${attrs.replace(/\s+$/, '')} aria-hidden="true" focusable="false"`;
      } else {
        attrs = stripAttr(attrs, 'aria-hidden');
        attrs = stripAttr(attrs, 'role');
        attrs = stripAttr(attrs, 'aria-label');
        attrs = stripAttr(attrs, 'aria-labelledby');
        const labelAttr = labelledBy
          ? `aria-labelledby="${escHtml(labelledBy)}"`
          : `aria-label="${escHtml(label)}"`;
        attrs = `${attrs.replace(/\s+$/, '')} role="img" ${labelAttr}`;
      }
      return `<svg${attrs}${close}>`;
    });
  }

  window.MolAstriaWidgets = {
    fileBox,
    scrollableOutput,
    labeledField,
    labelInput,
    inlineField,
    labelTableInputs,
    radioGroup,
    radioGroupHTML,
    canvasControls,
    motionControl,
    tapToUse,
    semanticAction,
    announce,
    setStatus,
    copyWithStatus,
    bindFieldError,
    clearFieldErrors,
    preserveFocus,
    createFocusAnchor,
    createTooltip,
    installSkipLink,
    svgA11y,
  };
})();
