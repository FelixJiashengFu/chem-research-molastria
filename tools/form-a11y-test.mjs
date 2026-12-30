// Cross-module WCAG 2.2 form labeling and radio group regression tests.
// Covers shared-widgets.js helpers, AI Lab renderBudget(), Models IR/Raman spectrum,
// and Preprint Radar settings (web + desktop), search, topics, and paper cards.
//   node --test tools/form-a11y-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const ROOT = new URL('../', import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, ROOT), 'utf8');

const VOID_TAGS = new Set(['INPUT', 'BR', 'HR', 'IMG', 'META', 'LINK', 'SOURCE', 'AREA', 'BASE', 'COL', 'EMBED', 'PARAM', 'TRACK', 'WBR']);

function decodeEntities(s) {
  return String(s)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

class MiniText {
  constructor(value) {
    this.nodeType = 3;
    this.nodeValue = String(value);
    this.parentNode = null;
  }
  get textContent() { return this.nodeValue; }
}

class MiniElement {
  constructor(tagName) {
    this.nodeType = 1;
    this.tagName = String(tagName).toUpperCase();
    this._attrs = new Map();
    this.childNodes = [];
    this.parentNode = null;
    this.listeners = new Map();
    this.style = {};
    this.hidden = false;
    this.dataset = new Proxy({}, {
      get: (_, prop) => {
        const key = 'data-' + String(prop).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
        return this._attrs.has(key) ? this._attrs.get(key) : undefined;
      },
      set: (_, prop, val) => {
        const key = 'data-' + String(prop).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
        this._attrs.set(key, String(val));
        return true;
      },
    });
  }
  get id() { return this._attrs.get('id') || ''; }
  set id(v) { this._attrs.set('id', String(v)); }
  get className() { return this._attrs.get('class') || ''; }
  set className(v) { this._attrs.set('class', String(v)); }
  get type() { return (this._attrs.get('type') || '').toLowerCase(); }
  get name() { return this._attrs.get('name') || ''; }
  get value() { return this._attrs.get('value') ?? ''; }
  set value(v) { this._attrs.set('value', String(v)); }
  get checked() { return this._attrs.has('checked'); }
  set checked(v) {
    if (v) this._attrs.set('checked', '');
    else this._attrs.delete('checked');
  }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get cells() { return this.tagName === 'TR' ? this.children.filter((c) => c.tagName === 'TD' || c.tagName === 'TH') : []; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) {
    this.childNodes = [];
    if (v !== '' && v != null) this.append(new MiniText(v));
  }
  get innerHTML() { return this._rawHtml ?? ''; }
  set innerHTML(html) {
    this._rawHtml = String(html ?? '');
    this.childNodes = [];
    for (const node of parseFragment(this._rawHtml)) {
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }
  setAttribute(k, v) { this._attrs.set(String(k).toLowerCase(), String(v)); }
  getAttribute(k) {
    const key = String(k).toLowerCase();
    return this._attrs.has(key) ? this._attrs.get(key) : null;
  }
  hasAttribute(k) { return this._attrs.has(String(k).toLowerCase()); }
  removeAttribute(k) { this._attrs.delete(String(k).toLowerCase()); }
  append(...nodes) {
    for (const n of nodes) {
      if (n == null || n === false) continue;
      const node = n.nodeType ? n : new MiniText(n);
      node.parentNode = this;
      this.childNodes.push(node);
    }
  }
  replaceChildren(...nodes) {
    this.childNodes = [];
    this.append(...nodes);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }
  dispatchEvent(evt) {
    const e = { target: this, preventDefault() {}, stopPropagation() {}, ...evt };
    for (let cur = this; cur; cur = cur.parentNode) {
      for (const fn of cur.listeners.get(e.type) || []) fn(e);
    }
  }
  focus() {}
  click() {}
  get classList() {
    const self = this;
    const list = () => self.className.split(/\s+/).filter(Boolean);
    return {
      contains: (c) => list().includes(c),
      add: (...cs) => {
        const s = new Set(list());
        for (const c of cs) s.add(c);
        self.className = [...s].join(' ');
      },
      remove: (...cs) => {
        const s = new Set(list());
        for (const c of cs) s.delete(c);
        self.className = [...s].join(' ');
      },
    };
  }
  matches(sel) {
    return String(sel).split(',').some((part) => matchesCompound(this, part.trim()));
  }
  closest(sel) {
    for (let cur = this; cur; cur = cur.parentNode) {
      if (cur.nodeType === 1 && cur.matches(sel)) return cur;
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const parts = String(sel).split(',').map((s) => s.trim()).filter(Boolean);
    const walk = (node) => {
      for (const ch of node.children) {
        if (parts.some((p) => matchesSelector(ch, p, this))) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}

function matchesCompound(el, compound) {
  let s = compound.trim();
  if (!s) return false;
  if (s.endsWith(':checked')) {
    if (!el.checked) return false;
    s = s.slice(0, -8);
  }
  const attrRe = /\[([^\]]+)\]/g;
  const attrs = [];
  s = s.replace(attrRe, (_, inner) => { attrs.push(inner); return ''; });
  const classes = [];
  s = s.replace(/\.([a-zA-Z0-9_-]+)/g, (_, c) => { classes.push(c); return ''; });
  let id = null;
  s = s.replace(/#([a-zA-Z0-9_-]+)/g, (_, i) => { id = i; return ''; });
  const tag = s.trim().toUpperCase();
  if (tag && tag !== '*' && el.tagName !== tag) return false;
  if (id && el.id !== id) return false;
  for (const c of classes) if (!el.classList.contains(c)) return false;
  for (const a of attrs) {
    const eq = a.indexOf('=');
    if (eq < 0) {
      if (!el.hasAttribute(a.trim())) return false;
    } else {
      const k = a.slice(0, eq).trim();
      const v = a.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
      if (el.getAttribute(k) !== v) return false;
    }
  }
  return true;
}

function matchesSelector(el, selector, root) {
  const tokens = selector.trim().split(/\s+/);
  if (!matchesCompound(el, tokens[tokens.length - 1])) return false;
  let cur = el.parentNode;
  for (let i = tokens.length - 2; i >= 0; i--) {
    let found = false;
    while (cur && cur !== root.parentNode) {
      if (cur.nodeType === 1 && matchesCompound(cur, tokens[i])) { found = true; cur = cur.parentNode; break; }
      cur = cur.parentNode;
    }
    if (!found) return false;
  }
  return true;
}

// Linear scanner HTML parser (no regexes matching raw tag names).
function parseFragment(html) {
  const root = new MiniElement('ROOT');
  const stack = [root];
  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      if (i < n) stack[stack.length - 1].append(new MiniText(decodeEntities(html.slice(i))));
      break;
    }
    if (lt > i) {
      stack[stack.length - 1].append(new MiniText(decodeEntities(html.slice(i, lt))));
    }
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    // Find tag close respecting quoted attribute values
    let j = lt + 1;
    let quote = '';
    while (j < n) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    const raw = html.slice(lt + 1, j).trim();
    i = j + 1;
    if (!raw || raw.startsWith('!')) continue;
    if (raw.startsWith('/')) {
      const closeTag = raw.slice(1).trim().toUpperCase();
      for (let k = stack.length - 1; k >= 1; k--) {
        if (stack[k].tagName === closeTag) { stack.length = k; break; }
      }
      continue;
    }
    const selfClosing = raw.endsWith('/');
    const body = selfClosing ? raw.slice(0, -1).trim() : raw;
    let p = 0;
    while (p < body.length && !/\s/.test(body[p])) p++;
    const tag = body.slice(0, p).toUpperCase();
    const el = new MiniElement(tag);
    while (p < body.length) {
      while (p < body.length && /\s/.test(body[p])) p++;
      if (p >= body.length) break;
      const start = p;
      while (p < body.length && !/[\s=]/.test(body[p])) p++;
      const name = body.slice(start, p).toLowerCase();
      while (p < body.length && /\s/.test(body[p])) p++;
      let val = '';
      if (body[p] === '=') {
        p++;
        while (p < body.length && /\s/.test(body[p])) p++;
        if (body[p] === '"' || body[p] === "'") {
          const q = body[p++];
          const vStart = p;
          while (p < body.length && body[p] !== q) p++;
          val = decodeEntities(body.slice(vStart, p));
          if (body[p] === q) p++;
        } else {
          const vStart = p;
          while (p < body.length && !/\s/.test(body[p])) p++;
          val = decodeEntities(body.slice(vStart, p));
        }
      }
      if (name) el.setAttribute(name, val);
    }
    stack[stack.length - 1].append(el);
    if (!selfClosing && !VOID_TAGS.has(tag)) stack.push(el);
  }
  return root.childNodes;
}

function getElementById(root, id) {
  if (!id) return null;
  for (const el of root.querySelectorAll('*')) {
    if (el.id === id) return el;
  }
  return null;
}

function textWithoutControls(el) {
  let out = '';
  for (const ch of el.childNodes) {
    if (ch.nodeType === 3) out += ch.nodeValue;
    else if (ch.nodeType === 1 && !['INPUT', 'SELECT', 'TEXTAREA'].includes(ch.tagName)) {
      out += textWithoutControls(ch);
    }
  }
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Computes programmatic accessible name per AccName 1.2 for form controls:
 * 1. aria-labelledby
 * 2. aria-label
 * 3. <label for="id"> or wrapping <label>
 * Note: deliberately does NOT fall back to title/placeholder so missing labels fail loudly.
 */
function computeAccessibleName(control, root) {
  const labelledBy = control.getAttribute('aria-labelledby');
  if (labelledBy) {
    const parts = labelledBy.split(/\s+/).filter(Boolean)
      .map((id) => getElementById(root, id))
      .filter(Boolean)
      .map((el) => el.textContent.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (parts.length) return parts.join(' ');
  }
  const ariaLabel = control.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();
  if (control.id) {
    for (const lbl of root.querySelectorAll('label')) {
      if (lbl.getAttribute('for') === control.id) {
        const t = textWithoutControls(lbl);
        if (t) return t;
      }
    }
  }
  const wrapLabel = control.closest('label');
  if (wrapLabel) {
    const t = textWithoutControls(wrapLabel);
    if (t) return t;
  }
  return '';
}

function getRadioGroupLabel(radio, root) {
  const fs = radio.closest('fieldset');
  if (fs) {
    const legend = fs.querySelector('legend');
    if (legend && legend.textContent.trim()) return legend.textContent.replace(/\s+/g, ' ').trim();
  }
  const rg = radio.closest('[role="radiogroup"]');
  if (rg) {
    const al = rg.getAttribute('aria-label');
    if (al && al.trim()) return al.trim();
    const alb = rg.getAttribute('aria-labelledby');
    if (alb) {
      const text = alb.split(/\s+/).map((id) => getElementById(root, id)?.textContent?.trim()).filter(Boolean).join(' ');
      if (text) return text;
    }
  }
  return '';
}

function loadSharedWidgets(lang = 'zh-CN') {
  const doc = {
    documentElement: { lang },
    createElement: (tag) => new MiniElement(tag),
    createTextNode: (t) => new MiniText(t),
    querySelector: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  const sandbox = {
    window: {},
    document: doc,
    SVGElement: class {},
    CSS: { escape: (s) => s },
    Map, Set, WeakMap, Array, Object, String, Number, Boolean, RegExp, Math,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('public/shared-widgets.js'), sandbox, { filename: 'public/shared-widgets.js' });
  return { widgets: sandbox.window.MolAstriaWidgets, document: doc };
}

test('shared-widgets.js: labeledField backward compatibility and new form/radioGroup helpers in ZH and EN', () => {
  for (const [lang, expectedLegend, expectedOpt] of [
    ['zh-CN', '光谱类型', '红外'],
    ['en', 'Spectrum type', 'IR'],
  ]) {
    const { widgets, document } = loadSharedWidgets(lang);
    const root = new MiniElement('div');

    // Backward-compatible labeledField
    const inp = document.createElement('input');
    inp.setAttribute('type', 'text');
    const fld = widgets.labeledField({ label: 'SMILES', control: inp, hint: 'Enter SMILES' });
    root.append(fld);
    assert.equal(fld.tagName, 'LABEL');
    assert.equal(fld.getAttribute('for'), inp.id);
    assert.equal(inp.getAttribute('aria-describedby'), `${inp.id}-hint`);
    assert.match(computeAccessibleName(inp, root), /SMILES/);

    // inlineField
    const inlineInp = document.createElement('input');
    inlineInp.setAttribute('type', 'number');
    const inlineWrap = widgets.inlineField({ label: ['计划轮数', 'Planned rounds'], control: inlineInp, labelHidden: true, after: ['轮', 'rounds'] });
    root.append(inlineWrap);
    assert.equal(inlineWrap.tagName, 'LABEL');
    assert.equal(inlineWrap.getAttribute('for'), inlineInp.id);
    assert.match(computeAccessibleName(inlineInp, root), lang === 'en' ? /Planned rounds/ : /计划轮数/);

    // radioGroup (fieldset + legend)
    const rg = widgets.radioGroup({
      name: 'mode',
      legend: ['光谱类型', 'Spectrum type'],
      legendHidden: true,
      inline: true,
      options: [
        { value: 'ir', label: ['红外', 'IR'], checked: true },
        { value: 'raman', label: ['拉曼', 'Raman'] },
      ],
    });
    root.append(rg);
    assert.equal(rg.tagName, 'FIELDSET');
    const radios = rg.querySelectorAll('input[type="radio"]');
    assert.equal(radios.length, 2);
    assert.equal(getRadioGroupLabel(radios[0], root), expectedLegend);
    assert.equal(computeAccessibleName(radios[0], root), expectedOpt);

    // radioGroup (ARIA17 role="radiogroup")
    const ariaRg = widgets.radioGroup({
      name: 'mode2',
      as: 'div',
      legend: ['光谱类型', 'Spectrum type'],
      options: [{ value: 'a', label: 'A' }],
    });
    root.append(ariaRg);
    assert.equal(ariaRg.getAttribute('role'), 'radiogroup');
    assert.equal(getRadioGroupLabel(ariaRg.querySelector('input[type="radio"]'), root), expectedLegend);

    // radioGroupHTML
    const htmlHolder = new MiniElement('div');
    htmlHolder.innerHTML = widgets.radioGroupHTML({
      name: 'spec-0',
      legend: ['光谱类型', 'Spectrum type'],
      legendHidden: true,
      inline: true,
      options: [
        { value: 'ir', label: ['红外', 'IR'], checked: true, attrs: { 'data-act': 'spec' } },
        { value: 'raman', label: ['拉曼', 'Raman'], attrs: { 'data-act': 'spec' } },
      ],
    });
    const htmlRadios = htmlHolder.querySelectorAll('input[type="radio"]');
    assert.equal(htmlRadios.length, 2);
    assert.equal(getRadioGroupLabel(htmlRadios[0], htmlHolder), expectedLegend);
    assert.equal(computeAccessibleName(htmlRadios[0], htmlHolder), expectedOpt);

    // inlineField + labelTableInputs
    const tbl = new MiniElement('table');
    tbl.id = 't1';
    tbl.innerHTML = '<thead><tr><th>Task</th><th>Count</th></tr></thead><tbody><tr><td><span data-row-label>Row A</span></td><td><input type="number" value="5"></td></tr></tbody>';
    widgets.labelTableInputs(tbl);
    assert.equal(computeAccessibleName(tbl.querySelector('input'), tbl), 'Row A Count');
  }
});

test('AI Lab renderBudget(): all 8 number inputs compute descriptive accessible names in ZH and EN', () => {
  const labSrc = read('public/lab/lab.js');
  // Extract renderBudget() function body from lab.js and run it with real shared-widgets.js
  const start = labSrc.indexOf('  function renderBudget() {');
  const end = labSrc.indexOf('\n  document.addEventListener(\'change\'', start);
  assert.ok(start > 0 && end > start, 'renderBudget() should be found in public/lab/lab.js');
  const renderBudgetSrc = labSrc.slice(start, end);

  const enLabDict = (() => {
    const box = { window: { __CHEM_I18N_CHUNKS__: [] } };
    vm.runInNewContext(read('public/i18n/en-lab.js'), box);
    return Object.assign({}, ...box.window.__CHEM_I18N_CHUNKS__);
  })();

  const translateNode = (node) => {
    if (node.nodeType === 3) {
      const core = node.nodeValue.replace(/\s+/g, ' ').trim();
      if (enLabDict[core]) node.nodeValue = enLabDict[core];
    } else if (node.nodeType === 1) {
      for (const ch of node.childNodes) translateNode(ch);
    }
  };

  for (const lang of ['zh-CN', 'en']) {
    const { widgets } = loadSharedWidgets(lang);
    const root = new MiniElement('div');
    const budgetTable = new MiniElement('table');
    budgetTable.id = 'budget';
    const budgetNote = new MiniElement('p');
    budgetNote.id = 'budget-note';
    root.append(budgetTable, budgetNote);

    const sandbox = {
      window: { MolAstriaWidgets: widgets },
      preserveFocus: widgets.preserveFocus,
      document: { documentElement: { lang } },
      $: (id) => (id === 'budget' ? budgetTable : id === 'budget-note' ? budgetNote : null),
      esc: (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
      bi: (zh, en) => (lang === 'en' ? en : zh),
      L: { SEEDS: new Array(9).fill({}) },
      project: {
        cfg: {
          credits: { t1: 5, t2: 10, t3: 20 },
          creditUSD: 0.04,
          plan: { rounds: 10, perRound: 10, t2Total: 40, t3Total: 25, margin: 500 },
        },
      },
    };
    vm.runInNewContext(`${renderBudgetSrc}\nrenderBudget();`, sandbox);
    if (lang === 'en') translateNode(root);

    const inputs = root.querySelectorAll('input[type="number"]');
    assert.equal(inputs.length, 8, `Expected 8 budget number inputs in ${lang}`);
    const names = new Map();
    for (const inp of inputs) {
      const key = inp.getAttribute('data-credit') ? `credit:${inp.getAttribute('data-credit')}` : `plan:${inp.getAttribute('data-plan')}`;
      const name = computeAccessibleName(inp, root);
      assert.ok(name.length > 0, `Budget input ${key} must have a non-empty accessible name in ${lang}`);
      names.set(key, name);
    }
    if (lang === 'zh-CN') {
      assert.match(names.get('credit:t1'), /Tier 1.*每个 credits/);
      assert.match(names.get('plan:t2Total'), /Tier 2.*数量/);
      assert.match(names.get('plan:margin'), /开发与调试余量.*小计/);
      assert.equal(names.get('plan:rounds'), '计划轮数');
      assert.equal(names.get('plan:perRound'), '每轮分子数');
    } else {
      assert.match(names.get('credit:t1'), /Tier 1.*per credit/);
      assert.match(names.get('plan:t2Total'), /Tier 2.*Count/);
      assert.match(names.get('plan:margin'), /Development and debugging buffer.*Subtotal/);
      assert.equal(names.get('plan:rounds'), 'Planned rounds');
      assert.equal(names.get('plan:perRound'), 'Molecules per round');
    }
  }
});

test('Models IR/Raman spectrum: radios sit in fieldset/legend and input delegation updates spectrum SVG', () => {
  const modelsSrc = read('public/models/models.js');
  const irStart = modelsSrc.indexOf("      case 'ir': {");
  const irEnd = modelsSrc.indexOf("      case 'ts':", irStart);
  assert.ok(irStart > 0 && irEnd > irStart, 'IR case should be found in public/models/models.js');
  const irBlock = modelsSrc.slice(irStart, irEnd);

  const handlerStart = modelsSrc.indexOf("  $('m-result').addEventListener('input',");
  const handlerEnd = modelsSrc.indexOf('\n  // ── 事件', handlerStart);
  assert.ok(handlerStart > 0 && handlerEnd > handlerStart, '#m-result input handler should be found');
  const handlerBlock = modelsSrc.slice(handlerStart, handlerEnd);

  for (const [lang, expectedGroup, expectedIr, expectedRaman] of [
    ['zh-CN', '光谱类型', '红外', '拉曼'],
    ['en', 'Spectrum type', 'IR', 'Raman'],
  ]) {
    const { widgets } = loadSharedWidgets(lang);
    const mResult = new MiniElement('div');
    mResult.id = 'm-result';
    const r = {
      __i: 0,
      n_imag: 0,
      frequencies_cm1: [1000, 1750],
      ir_intensity_km_mol: [10, 80],
      raman_activity_a4_amu: [50, 5],
      geometry_model: 'mace-off23-m',
    };
    const shown = [{ r }];
    const spectrumCalls = [];
    const sandbox = {
      window: { MolAstriaWidgets: widgets },
      document: { documentElement: { lang } },
      $: (id) => (id === 'm-result' ? mResult : null),
      MODELS: { 'mace-off23-m': { name: 'MACE-OFF23 medium' } },
      warnImag: () => '',
      esc: (v) => String(v ?? ''),
      table: () => '<table></table>',
      td: (v) => `<td>${v}</td>`,
      c: () => {},
      spectrum: (_r, kind, w) => {
        spectrumCalls.push({ kind, w });
        return `<svg data-kind="${kind}" data-w="${w}"></svg>`;
      },
      shown,
      r,
    };
    vm.runInNewContext(`
      let html = '';
      switch ('ir') {
        ${irBlock}
      }
      $('m-result').innerHTML = '<div class="md-res" data-i="0">' + html + '</div>';
      ${handlerBlock}
    `, sandbox);

    const radios = mResult.querySelectorAll('input[type="radio"][name="spec-0"]');
    assert.equal(radios.length, 2);
    assert.equal(getRadioGroupLabel(radios[0], mResult), expectedGroup);
    assert.equal(getRadioGroupLabel(radios[1], mResult), expectedGroup);
    assert.equal(computeAccessibleName(radios[0], mResult), expectedIr);
    assert.equal(computeAccessibleName(radios[1], mResult), expectedRaman);

    // Range input is also labeled
    const range = mResult.querySelector('input[type="range"]');
    assert.ok(computeAccessibleName(range, mResult).includes('展宽'));

    // Switching from IR to Raman triggers #m-result input delegation and updates SVG
    radios[0].checked = false;
    radios[1].checked = true;
    radios[1].dispatchEvent({ type: 'input' });
    assert.deepEqual(spectrumCalls[spectrumCalls.length - 1], { kind: 'raman', w: 20 });
    assert.match(mResult.querySelector('.md-spec').innerHTML, /data-kind="raman"/);
  }
});

test('Preprint Radar rendered forms (settings web+desktop, search, topics, paper cards) have accessible names and radio group', async () => {
  const appSrc = read('public/radar/app/app.js');

  async function loadRadarFns({ web = true } = {}) {
    const main = new MiniElement('main');
    main.id = 'main';
    const elements = new Map([
      ['#main', main],
      ['#modal', new MiniElement('div')],
      ['#nav', new MiniElement('nav')],
      ['#side-foot', new MiniElement('div')],
      ['#jobs', new MiniElement('div')],
      ['#selbar', new MiniElement('div')],
      ['#strip', new MiniElement('div')],
      ['#feed', new MiniElement('div')],
      ['#feed-more', new MiniElement('div')],
      ['#toasts', new MiniElement('div')],
    ]);

    const appState = {
      version: '1.1.0',
      compiled: true,
      dataDir: '/tmp/radar',
      sources: [{ id: 'arxiv', name: 'arXiv', group: 'sci', defaultOn: true, light: '#93492b', dark: '#d79471' }],
      topics: [],
      jobs: [],
      running: false,
      unread: 0,
      notificationPermission: 'default',
      brief: { running: false, nextAt: null, last: null },
      settings: {
        scheduleEnabled: true,
        scheduleMode: 'interval',
        intervalValue: 6,
        intervalUnit: 'hours',
        dailyTime: '08:00',
        maxPerRun: 30,
        lookbackDays: 7,
        minScore: 40,
        notify: true,
        briefEnabled: true,
        briefTime: '08:40',
        exportDir: '/tmp/export',
        autoExport: 'off',
        openBrowserForBlocked: false,
        downloadsDir: '/tmp/dl',
        autostart: false,
        uiBrowser: 'default',
      },
      links: { download: 'https://example.com/d', repo: 'https://example.com/r', web: 'https://molastria.com/radar/' },
    };

    const windowMock = {
      addEventListener() {},
      removeEventListener() {},
    };
    if (web) {
      windowMock.radarWeb = {
        request(p) {
          if (p === '/api/state') return Promise.resolve(appState);
          return Promise.resolve({ batches: [], hasMore: false });
        },
      };
    }

    const sandbox = {
      window: windowMock,
      document: {
        hidden: true,
        documentElement: { lang: 'zh-CN', dataset: {} },
        head: new MiniElement('head'),
        querySelector: (sel) => elements.get(sel) || main.querySelector(sel),
        querySelectorAll: (sel) => main.querySelectorAll(sel),
        createElement: (tag) => new MiniElement(tag),
        addEventListener() {},
        removeEventListener() {},
      },
      fetch: async (p) => ({
        ok: true,
        json: async () => (p === '/api/state' ? appState : { batches: [], hasMore: false }),
      }),
      location: { hash: '#/feed', search: '' },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      navigator: { clipboard: { writeText: async () => {} } },
      confirm: () => true,
      setTimeout: () => 0,
      clearTimeout: () => {},
      Date, Math, Map, Set, Promise, Error, Number, String, Boolean, Array, Object, JSON, RegExp, URL, Blob,
      URLSearchParams, encodeURIComponent, decodeURIComponent, isNaN, console,
    };
    sandbox.globalThis = sandbox;
    const ctx = vm.createContext(sandbox);
    const wrapped = `(async () => {\n${appSrc}\nreturn { state, main, renderSettings, renderSearch, topicCard, card };\n})()`;
    const api = await vm.runInContext(wrapped, ctx, { filename: 'public/radar/app/app.js' });
    api.state.app = appState;
    return api;
  }

  // 1. Web mode: Settings, Search, Topics, Paper cards
  const webApi = await loadRadarFns({ web: true });

  webApi.renderSettings();
  const webSettingsControls = webApi.main.querySelectorAll('input, select');
  assert.ok(webSettingsControls.length >= 10, 'Web settings should render all form controls');
  for (const ctl of webSettingsControls) {
    const name = computeAccessibleName(ctl, webApi.main);
    assert.ok(name.length > 0, `Web settings control #${ctl.id || ctl.name} must have an accessible name`);
  }
  const sModeRadios = webApi.main.querySelectorAll('input[type="radio"][name="s-mode"]');
  assert.equal(sModeRadios.length, 2);
  assert.equal(getRadioGroupLabel(sModeRadios[0], webApi.main), '推荐频率');
  assert.equal(getRadioGroupLabel(sModeRadios[1], webApi.main), '推荐频率');
  for (const id of ['s-enabled', 's-every', 's-unit', 's-daily', 's-max', 's-look', 's-min', 's-notify']) {
    const el = getElementById(webApi.main, id);
    assert.ok(el, `Expected #${id} in web settings`);
    assert.ok(computeAccessibleName(el, webApi.main).length > 0, `Expected accessible name for #${id}`);
  }

  webApi.renderSearch();
  for (const id of ['sq', 'sdays', 'sfield', 'ssort']) {
    const el = getElementById(webApi.main, id);
    assert.ok(el, `Expected #${id} in search`);
    assert.ok(computeAccessibleName(el, webApi.main).length > 0, `Expected accessible name for #${id}`);
  }

  const topicHolder = new MiniElement('div');
  topicHolder.innerHTML = webApi.topicCard({
    id: 7,
    name: 'Electrolyte Discovery',
    query: 'electrolyte',
    interpreted: 'electrolyte',
    sources: ['arxiv'],
    arxivCats: [],
    enabled: true,
  });
  const topicSwitch = topicHolder.querySelector('input[data-change="topic-enable"]');
  assert.match(computeAccessibleName(topicSwitch, topicHolder), /Electrolyte Discovery/);

  const cardHolder = new MiniElement('div');
  cardHolder.innerHTML = webApi.card({
    uid: 'arxiv:2401.12345',
    source: 'arxiv',
    updated: '2026-12-19T00:00:00Z',
    version: 1,
    categories: ['physics.chem-ph'],
    score: 88,
    url: 'https://arxiv.org/abs/2401.12345',
    pdfUrl: 'https://arxiv.org/pdf/2401.12345.pdf',
    titleHtml: 'Machine Learning Potentials for Electrolytes',
    authors: ['A. Chemist'],
    abstractHtml: '<p>Abstract.</p>',
    topicIds: [],
    matched: [],
    starred: false,
    rating: 0,
  });
  const paperCheckbox = cardHolder.querySelector('input[data-act="select"]');
  const paperName = computeAccessibleName(paperCheckbox, cardHolder);
  assert.match(paperName, /选择论文/);
  assert.match(paperName, /Machine Learning Potentials for Electrolytes/);

  // 2. Desktop mode settings
  const deskApi = await loadRadarFns({ web: false });
  deskApi.renderSettings();
  const deskControls = deskApi.main.querySelectorAll('input, select');
  assert.ok(deskControls.length >= 15, 'Desktop settings should render desktop + common controls');
  for (const ctl of deskControls) {
    const name = computeAccessibleName(ctl, deskApi.main);
    assert.ok(name.length > 0, `Desktop settings control #${ctl.id || ctl.name} must have an accessible name`);
  }
  for (const id of ['s-brief', 's-brieftime', 's-export', 's-auto', 's-openbrowser', 's-dl', 's-notify', 's-autostart', 's-browser']) {
    const el = getElementById(deskApi.main, id);
    assert.ok(el, `Expected #${id} in desktop settings`);
    assert.ok(computeAccessibleName(el, deskApi.main).length > 0, `Expected accessible name for desktop #${id}`);
  }
});

// Linear scanner to strip raw-text HTML blocks (<script>, <style>) without tag regexes.
function stripRawTag(html, tagName) {
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}`;
  const lower = html.toLowerCase();
  let out = '';
  let pos = 0;
  while (pos < html.length) {
    const start = lower.indexOf(openToken, pos);
    if (start < 0) {
      out += html.slice(pos);
      break;
    }
    const nextCh = lower[start + openToken.length];
    if (nextCh && !/[\s>/]/.test(nextCh)) {
      out += html.slice(pos, start + openToken.length);
      pos = start + openToken.length;
      continue;
    }
    out += html.slice(pos, start);
    const close = lower.indexOf(closeToken, start + openToken.length);
    if (close < 0) break;
    const gt = lower.indexOf('>', close + closeToken.length);
    pos = gt < 0 ? html.length : gt + 1;
  }
  return out;
}

function parseStaticHtml(relPath) {
  const raw = read(relPath);
  const cleaned = stripRawTag(stripRawTag(raw, 'script'), 'style');
  const root = new MiniElement('div');
  root.innerHTML = cleaned;
  return root;
}

function hasExplicitLabelFor(id, root) {
  return root.querySelectorAll('label').some((lbl) => lbl.getAttribute('for') === id && textWithoutControls(lbl).length > 0);
}

test('Chemistry (14 hall pages) and AI-Math: static <label for> and ZH/EN runtime label sync', () => {
  const subjBox = { window: {} };
  vm.runInNewContext(read('public/chemistry/chem-subjects.js'), subjBox);
  const subjects = subjBox.window.MOLASTRIA_CHEM_SUBJECTS.subjects;
  assert.equal(subjects.length, 14, 'Expected 14 Chemistry hall pages');

  for (const [id] of subjects) {
    const doc = parseStaticHtml(`public/chemistry/${id}/index.html`);
    const controls = doc.querySelectorAll('input, select, textarea');
    assert.ok(controls.length >= 1, `Expected #chm-select on public/chemistry/${id}/index.html`);
    for (const ctl of controls) {
      const name = computeAccessibleName(ctl, doc);
      assert.ok(name.length > 0, `Unlabeled control #${ctl.id} on public/chemistry/${id}/index.html`);
    }
    assert.ok(hasExplicitLabelFor('chm-select', doc), `Expected explicit <label for="chm-select"> on public/chemistry/${id}/index.html`);
    assert.equal(computeAccessibleName(getElementById(doc, 'chm-select'), doc), '选择一章');
  }

  const chemJs = read('public/chemistry/chem.js');
  assert.match(chemJs, /#chm-select-label/);
  assert.match(chemJs, /L\('选择一章',\s*'Choose a chapter'\)/);

  const aimDoc = parseStaticHtml('public/ai-math/index.html');
  const aimControls = aimDoc.querySelectorAll('input, select, textarea');
  assert.ok(aimControls.length >= 1, 'Expected #aim-select on public/ai-math/index.html');
  for (const ctl of aimControls) {
    const name = computeAccessibleName(ctl, aimDoc);
    assert.ok(name.length > 0, `Unlabeled control #${ctl.id} on public/ai-math/index.html`);
  }
  assert.ok(hasExplicitLabelFor('aim-select', aimDoc), 'Expected explicit <label for="aim-select"> on public/ai-math/index.html');
  assert.equal(computeAccessibleName(getElementById(aimDoc, 'aim-select'), aimDoc), '选择主题');

  const aimJs = read('public/ai-math/aim.js');
  assert.match(aimJs, /#aim-select-label/);
  assert.match(aimJs, /L\('选择主题',\s*'Choose a topic'\)/);
});

test('QChem (public/qchem/app/index.html): all static controls labeled, 15 target controls use <label for> + <fieldset>/<legend>, and QCHEM_I18N_EN covers EN', () => {
  const doc = parseStaticHtml('public/qchem/app/index.html');
  const controls = doc.querySelectorAll('input, select, textarea');
  assert.ok(controls.length >= 50, `Expected >= 50 static controls in QChem, found ${controls.length}`);
  for (const ctl of controls) {
    const name = computeAccessibleName(ctl, doc);
    assert.ok(name.length > 0, `Unlabeled QChem control #${ctl.id || ctl.name}`);
  }

  const targetIds = ['tdRoots', 'casN', 'casE', 'qNcas', 'pR0', 'pR1', 'pN', 'qdDr', 'qdD', 'qdS1', 'qdT1', 'qdS2', 'qdT2', 'gqN', 'gqT'];
  for (const id of targetIds) {
    const ctl = getElementById(doc, id);
    assert.ok(ctl, `Expected #${id} in public/qchem/app/index.html`);
    assert.ok(hasExplicitLabelFor(id, doc), `Expected explicit <label for="${id}"> in public/qchem/app/index.html`);
  }

  // Multi-part groups must be grouped in <fieldset> with non-empty <legend>
  const groupedIds = ['casN', 'casE', 'pR0', 'pR1', 'pN', 'qdDr', 'qdD', 'qdS1', 'qdT1', 'qdS2', 'qdT2'];
  const legends = new Set();
  for (const id of groupedIds) {
    const ctl = getElementById(doc, id);
    const fs = ctl.closest('fieldset');
    assert.ok(fs, `Expected #${id} to sit inside a <fieldset>`);
    const legend = fs.querySelector('legend');
    assert.ok(legend && legend.textContent.trim().length > 0, `Expected non-empty <legend> for #${id}`);
    legends.add(legend.textContent.replace(/\s+/g, ' ').trim());
  }

  // Verify QCHEM_I18N_EN translates every target label and legend to English
  const rawHtml = read('public/qchem/app/index.html');
  const dictStart = rawHtml.indexOf('window.QCHEM_I18N_EN = ');
  assert.ok(dictStart > 0, 'Expected window.QCHEM_I18N_EN in public/qchem/app/index.html');
  const dictEnd = rawHtml.indexOf(';\n', dictStart);
  const dictBox = { window: {} };
  vm.runInNewContext(rawHtml.slice(dictStart, dictEnd + 1), dictBox);
  const dict = dictBox.window.QCHEM_I18N_EN;

  for (const id of targetIds) {
    const zh = computeAccessibleName(getElementById(doc, id), doc);
    assert.ok(typeof dict[zh] === 'string' && dict[zh].trim().length > 0, `Missing QCHEM_I18N_EN entry for #${id} label "${zh}"`);
    assert.doesNotMatch(dict[zh], /[\u4e00-\u9fff]/, `QCHEM_I18N_EN entry for "${zh}" still contains CJK`);
  }
  for (const legendZh of legends) {
    assert.ok(typeof dict[legendZh] === 'string' && dict[legendZh].trim().length > 0, `Missing QCHEM_I18N_EN entry for legend "${legendZh}"`);
    assert.doesNotMatch(dict[legendZh], /[\u4e00-\u9fff]/, `QCHEM_I18N_EN entry for legend "${legendZh}" still contains CJK`);
  }
});

test('Code Desk (public/code/index.html): all static controls labeled, #out-text, #out-file, #ci-list use explicit <label for> with EN translations', () => {
  const doc = parseStaticHtml('public/code/index.html');
  const controls = doc.querySelectorAll('input, select, textarea');
  assert.ok(controls.length >= 45, `Expected >= 45 static controls in Code Desk, found ${controls.length}`);
  for (const ctl of controls) {
    const name = computeAccessibleName(ctl, doc);
    assert.ok(name.length > 0, `Unlabeled Code Desk control #${ctl.id || ctl.name}`);
  }

  const enCodeBox = { window: { __CHEM_I18N_CHUNKS__: [] } };
  vm.runInNewContext(read('public/i18n/en-code.js'), enCodeBox);
  const enCodeDict = Object.assign({}, ...enCodeBox.window.__CHEM_I18N_CHUNKS__);

  for (const [id, expectedZh] of [
    ['out-text', '程序输出'],
    ['out-file', '选择文件'],
    ['ci-list', '分子列表'],
  ]) {
    const ctl = getElementById(doc, id);
    assert.ok(ctl, `Expected #${id} in public/code/index.html`);
    assert.ok(hasExplicitLabelFor(id, doc), `Expected explicit <label for="${id}"> in public/code/index.html`);
    const zh = computeAccessibleName(ctl, doc);
    assert.equal(zh, expectedZh);
    assert.ok(typeof enCodeDict[zh] === 'string' && enCodeDict[zh].trim().length > 0, `Missing EN translation in en-code.js for "${zh}"`);
  }
  assert.equal(getElementById(doc, 'out-file').closest('label')?.tagName, 'LABEL', '#out-file must be wrapped in native <label>');
});

test('Preprint Radar Topic Editor modal: #tcat-extra and all modal controls have explicit <label for> in ZH and EN', async () => {
  const appSrc = read('public/radar/app/app.js');

  for (const [lang, expectedExtraLabel] of [
    ['zh-CN', '其他 arXiv 分类代码'],
    ['en', 'Other arXiv category codes'],
  ]) {
    const main = new MiniElement('main');
    main.id = 'main';
    const modal = new MiniElement('div');
    modal.id = 'modal';
    modal.hidden = true;
    const elements = new Map([
      ['#main', main],
      ['#modal', modal],
      ['#nav', new MiniElement('nav')],
      ['#side-foot', new MiniElement('div')],
      ['#jobs', new MiniElement('div')],
      ['#selbar', new MiniElement('div')],
      ['#strip', new MiniElement('div')],
      ['#feed', new MiniElement('div')],
      ['#feed-more', new MiniElement('div')],
      ['#toasts', new MiniElement('div')],
    ]);

    const appState = {
      version: '1.1.0',
      compiled: true,
      sources: [{ id: 'arxiv', name: 'arXiv', group: 'sci', defaultOn: true, light: '#93492b', dark: '#d79471' }],
      topics: [],
      jobs: [],
      running: false,
      unread: 0,
      settings: { scheduleEnabled: false, scheduleMode: 'interval', intervalValue: 6, intervalUnit: 'hours', dailyTime: '08:00' },
      links: { download: 'https://example.com/d', repo: 'https://example.com/r', web: 'https://molastria.com/radar/' },
    };

    const sandbox = {
      window: {
        addEventListener() {},
        removeEventListener() {},
        radarWeb: {
          request(p) {
            if (p === '/api/state') return Promise.resolve(appState);
            return Promise.resolve({ batches: [], hasMore: false });
          },
        },
      },
      document: {
        hidden: true,
        activeElement: null,
        documentElement: { lang, dataset: {} },
        head: new MiniElement('head'),
        querySelector: (sel) => elements.get(sel) || modal.querySelector(sel) || main.querySelector(sel),
        querySelectorAll: (sel) => [...modal.querySelectorAll(sel), ...main.querySelectorAll(sel)],
        createElement: (tag) => new MiniElement(tag),
        addEventListener() {},
        removeEventListener() {},
      },
      location: { hash: '#/topics', search: '' },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      navigator: { clipboard: { writeText: async () => {} } },
      confirm: () => true,
      setTimeout: () => 0,
      clearTimeout: () => {},
      Date, Math, Map, Set, Promise, Error, Number, String, Boolean, Array, Object, JSON, RegExp, URL, Blob,
      URLSearchParams, encodeURIComponent, decodeURIComponent, isNaN, console,
    };
    sandbox.globalThis = sandbox;
    const ctx = vm.createContext(sandbox);
    const wrapped = `(async () => {\n${appSrc}\nreturn { state, openTopicEditor };\n})()`;
    const api = await vm.runInContext(wrapped, ctx, { filename: 'public/radar/app/app.js' });
    api.state.app = appState;
    api.openTopicEditor();

    const modalControls = modal.querySelectorAll('input, select, textarea');
    assert.ok(modalControls.length >= 3, `Expected >= 3 modal controls in Topic Editor (${lang})`);
    for (const ctl of modalControls) {
      const name = computeAccessibleName(ctl, modal);
      assert.ok(name.length > 0, `Unlabeled Topic Editor control #${ctl.id} in ${lang}`);
    }
    assert.ok(hasExplicitLabelFor('tcat-extra', modal), `Expected explicit <label for="tcat-extra"> in ${lang}`);
    assert.equal(computeAccessibleName(getElementById(modal, 'tcat-extra'), modal), expectedExtraLabel);
  }
});

test('All seven tool forms load shared-widgets.js with defer before page scripts and wire bindFieldError/clearFieldErrors', () => {
  const pages = [
    { html: 'public/workbench/index.html', script: 'workbench.js' },
    { html: 'public/code/index.html', script: 'code.js' },
    { html: 'public/models/index.html', script: 'models.js' },
    { html: 'public/review/index.html', script: 'review.js' },
    { html: 'public/clinic/index.html', script: 'clinic.js' },
    { html: 'public/molecule/index.html', script: 'molecule.js' },
    { html: 'public/vault/index.html', script: 'vault.js' },
  ];
  for (const { html, script } of pages) {
    const src = read(html);
    const widgetTag = src.match(/<script\s+[^>]*src="\.\.\/shared-widgets\.js"[^>]*>/i);
    assert.ok(widgetTag, `${html} must load ../shared-widgets.js`);
    assert.match(widgetTag[0], /\bdefer\b/i, `${html} must load ../shared-widgets.js with defer`);
    const pageIdx = src.indexOf(`src="${script}"`);
    assert.ok(pageIdx > widgetTag.index, `${html} must load ../shared-widgets.js before ${script}`);
  }

  const reviewDoc = parseStaticHtml('public/review/index.html');
  const rvForm = getElementById(reviewDoc, 'rv-form');
  assert.ok(rvForm, 'Expected #rv-form in public/review/index.html');
  assert.ok(rvForm.hasAttribute('novalidate'), '#rv-form must set novalidate so empty submissions run custom bindFieldError validation');

  const codeDoc = parseStaticHtml('public/code/index.html');
  const smiIn = getElementById(codeDoc, 'in-smiles');
  assert.equal(smiIn?.getAttribute('aria-describedby'), 'in-smiles-help', '#in-smiles must preserve initial in-smiles-help aria-describedby');

  // Verify shared-widgets.js bindFieldError/clearFieldErrors preserves existing aria-describedby tokens,
  // generates an ID when missing, respects announce: false, and clears on edit.
  const announcements = [];
  const docEl = { lang: 'en', dataset: {} };
  const body = new MiniElement('body');
  const sandbox = {
    window: {
      MolAstriaWidgets: {
        announce(msg) { announcements.push(msg); },
      },
      addEventListener() {},
      removeEventListener() {},
    },
    document: {
      documentElement: docEl,
      body,
      createElement: (tag) => new MiniElement(tag),
      createTextNode: (text) => new MiniText(text),
      addEventListener() {},
      removeEventListener() {},
    },
    CSS: { escape: (s) => String(s) },
    Map, Set, WeakMap, Array, Object, String, Number, Boolean, RegExp, Error, console,
  };
  sandbox.window.window = sandbox.window;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(read('public/shared-widgets.js'), sandbox, { filename: 'public/shared-widgets.js' });
  const MW = sandbox.window.MolAstriaWidgets;

  // 1) Workbench-style status without static id
  const wbInput = new MiniElement('input');
  let wbFocused = false;
  wbInput.focus = () => { wbFocused = true; };
  const wbStatus = new MiniElement('p');
  wbStatus.setAttribute('role', 'status');
  wbStatus.textContent = 'Enter a SMILES string first.';
  MW.bindFieldError(wbInput, wbStatus, null, { focus: true, announce: false });
  assert.equal(wbInput.getAttribute('aria-invalid'), 'true');
  assert.ok(wbStatus.id.length > 0, 'bindFieldError should generate a non-empty id on p.wb-status');
  assert.equal(wbInput.getAttribute('aria-describedby'), wbStatus.id);
  assert.equal(wbFocused, true);
  assert.equal(announcements.length, 0, 'announce: false must prevent duplicate live-region announcement');
  wbInput.dispatchEvent({ type: 'input' });
  assert.equal(wbInput.getAttribute('aria-invalid'), null);
  assert.equal(wbInput.getAttribute('aria-describedby'), null);

  // 2) Code Desk #in-smiles preserving in-smiles-help
  const cdSmi = new MiniElement('input');
  cdSmi.setAttribute('aria-describedby', 'in-smiles-help');
  const cdStatus = new MiniElement('p');
  cdStatus.id = 'in-embed-status';
  MW.bindFieldError(cdSmi, cdStatus, null, { focus: true, announce: false });
  assert.equal(cdSmi.getAttribute('aria-invalid'), 'true');
  assert.equal(cdSmi.getAttribute('aria-describedby'), 'in-smiles-help in-embed-status');
  cdSmi.dispatchEvent({ type: 'input' });
  assert.equal(cdSmi.getAttribute('aria-invalid'), null);
  assert.equal(cdSmi.getAttribute('aria-describedby'), 'in-smiles-help');

  // 3) Calculation Clinic #cl-text preserving cl-private and clearing via input and clearFieldErrors(form)
  const clForm = new MiniElement('form');
  clForm.id = 'cl-form';
  const clText = new MiniElement('textarea');
  clText.id = 'cl-text';
  clText.setAttribute('aria-describedby', 'cl-private');
  let clFocused = false;
  clText.focus = () => { clFocused = true; };
  const clStatus = new MiniElement('p');
  clStatus.id = 'cl-status';
  clStatus.setAttribute('role', 'status');
  clStatus.textContent = 'Paste a few lines first, or open a file.';
  clForm.append(clText, clStatus);
  MW.bindFieldError(clText, clStatus, null, { focus: true, announce: false });
  assert.equal(clText.getAttribute('aria-invalid'), 'true');
  assert.equal(clText.getAttribute('aria-describedby'), 'cl-private cl-status');
  assert.equal(clFocused, true);
  assert.equal(announcements.length, 0);
  clText.dispatchEvent({ type: 'input' });
  assert.equal(clText.getAttribute('aria-invalid'), null);
  assert.equal(clText.getAttribute('aria-describedby'), 'cl-private');
  MW.bindFieldError(clText, clStatus, null, { announce: false });
  assert.equal(clText.getAttribute('aria-invalid'), 'true');
  MW.clearFieldErrors(clForm);
  assert.equal(clText.getAttribute('aria-invalid'), null);
  assert.equal(clText.getAttribute('aria-describedby'), 'cl-private');

  // 4) Start with a Molecule #mo-q preserving mo-read and rich HTML in #mo-state
  const moForm = new MiniElement('form');
  moForm.id = 'mo-form';
  const moQ = new MiniElement('input');
  moQ.id = 'mo-q';
  moQ.setAttribute('aria-describedby', 'mo-read');
  const moState = new MiniElement('section');
  moState.id = 'mo-state';
  const moHeading = new MiniElement('h2');
  moHeading.textContent = 'No molecule found';
  moState.append(moHeading);
  moForm.append(moQ);
  MW.bindFieldError(moQ, moState, null, { announce: false });
  assert.equal(moQ.getAttribute('aria-invalid'), 'true');
  assert.equal(moQ.getAttribute('aria-describedby'), 'mo-read mo-state');
  assert.equal(moState.children.length, 1, 'bindFieldError with null errorText must preserve rich HTML children in #mo-state');
  assert.equal(announcements.length, 0);
  moQ.dispatchEvent({ type: 'input' });
  assert.equal(moQ.getAttribute('aria-invalid'), null);
  assert.equal(moQ.getAttribute('aria-describedby'), 'mo-read');
  MW.bindFieldError(moQ, moState, null, { announce: false });
  MW.clearFieldErrors(moForm);
  assert.equal(moQ.getAttribute('aria-invalid'), null);
  assert.equal(moQ.getAttribute('aria-describedby'), 'mo-read');

  // 5) Vault sign-in #vault-email and #vault-code linking #vault-msg with focus and clearing
  const vaultForm = new MiniElement('form');
  vaultForm.id = 'vault-form';
  const vaultEmail = new MiniElement('input');
  vaultEmail.id = 'vault-email';
  let vaultEmailFocused = false;
  vaultEmail.focus = () => { vaultEmailFocused = true; };
  const vaultCode = new MiniElement('input');
  vaultCode.id = 'vault-code';
  let vaultCodeFocused = false;
  vaultCode.focus = () => { vaultCodeFocused = true; };
  const vaultMsg = new MiniElement('p');
  vaultMsg.id = 'vault-msg';
  vaultMsg.setAttribute('role', 'status');
  vaultMsg.textContent = 'That email address does not look right.';
  vaultForm.append(vaultEmail, vaultCode);
  MW.bindFieldError(vaultEmail, vaultMsg, null, { focus: true, announce: false });
  assert.equal(vaultEmail.getAttribute('aria-invalid'), 'true');
  assert.equal(vaultEmail.getAttribute('aria-describedby'), 'vault-msg');
  assert.equal(vaultEmailFocused, true);
  assert.equal(announcements.length, 0);
  vaultEmail.dispatchEvent({ type: 'input' });
  assert.equal(vaultEmail.getAttribute('aria-invalid'), null);
  assert.equal(vaultEmail.getAttribute('aria-describedby'), null);

  vaultMsg.textContent = 'Invalid verification code.';
  MW.bindFieldError(vaultCode, vaultMsg, null, { focus: true, announce: false });
  assert.equal(vaultCode.getAttribute('aria-invalid'), 'true');
  assert.equal(vaultCode.getAttribute('aria-describedby'), 'vault-msg');
  assert.equal(vaultCodeFocused, true);
  assert.equal(announcements.length, 0);
  MW.clearFieldErrors(vaultForm);
  assert.equal(vaultCode.getAttribute('aria-invalid'), null);
  assert.equal(vaultCode.getAttribute('aria-describedby'), null);
});
