import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function createMiniDom() {
  const docListeners = new Map();
  const winListeners = new Map();

  function addListener(map, type, fn, opts) {
    if (!map.has(type)) map.set(type, []);
    map.get(type).push({ fn, once: !!(opts && opts.once) });
  }
  function removeListener(map, type, fn) {
    const arr = map.get(type);
    if (!arr) return;
    const i = arr.findIndex((l) => l.fn === fn);
    if (i >= 0) arr.splice(i, 1);
  }
  function dispatch(map, type, ev) {
    const arr = [...(map.get(type) || [])];
    for (const entry of arr) {
      if (entry.once) removeListener(map, type, entry.fn);
      entry.fn(ev);
    }
  }

  class MiniEl {
    constructor(tagName = 'div', { id = '', className = '', attrs = {}, visible = true, disabled = false, focusable = null } = {}) {
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.className = className;
      this._attrs = new Map(Object.entries(attrs));
      this._listeners = new Map();
      this._children = [];
      this.parentNode = null;
      this.isConnected = false;
      this.hidden = false;
      this.disabled = disabled;
      this.isContentEditable = false;
      this._visible = visible;
      this._focusable = focusable;
      this.focusCalls = [];
      this.throwOnPreventScroll = false;
      this.textContent = '';
      this._innerHTML = '';
    }
    set innerHTML(val) {
      this._innerHTML = String(val);
    }
    get innerHTML() {
      return this._innerHTML;
    }
    getAttribute(k) {
      return this._attrs.has(k) ? this._attrs.get(k) : null;
    }
    setAttribute(k, v) {
      this._attrs.set(k, String(v));
    }
    hasAttribute(k) {
      return this._attrs.has(k);
    }
    removeAttribute(k) {
      this._attrs.delete(k);
    }
    toggleAttribute(k, force) {
      if (force) this._attrs.set(k, '');
      else this._attrs.delete(k);
    }
    addEventListener(type, fn, opts) {
      addListener(this._listeners, type, fn, opts);
    }
    removeEventListener(type, fn) {
      removeListener(this._listeners, type, fn);
    }
    dispatchEvent(type, ev = {}) {
      dispatch(this._listeners, type, ev);
    }
    append(...nodes) {
      for (const n of nodes) {
        n.parentNode = this;
        n._setConnected(this.isConnected);
        this._children.push(n);
      }
    }
    after(node) {
      if (!this.parentNode) return;
      node.parentNode = this.parentNode;
      node._setConnected(this.parentNode.isConnected);
      const i = this.parentNode._children.indexOf(this);
      this.parentNode._children.splice(i + 1, 0, node);
    }
    remove() {
      if (this.parentNode) {
        const i = this.parentNode._children.indexOf(this);
        if (i >= 0) this.parentNode._children.splice(i, 1);
        this.parentNode = null;
      }
      const hadActive = doc.activeElement && this.contains(doc.activeElement);
      this._setConnected(false);
      if (hadActive) doc.activeElement = doc.body;
    }
    _setConnected(v) {
      this.isConnected = v;
      for (const c of this._children) c._setConnected(v);
    }
    contains(node) {
      if (!node) return false;
      if (node === this) return true;
      return this._children.some((c) => c.contains(node));
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur._matchesSingle(sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    _matchesSingle(sel) {
      return sel.split(',').some((part) => {
        const s = part.trim();
        if (!s) return false;
        if (s === '[hidden]') return this.hidden || this.hasAttribute('hidden');
        if (s === '[aria-hidden="true"]') return this.getAttribute('aria-hidden') === 'true';
        if (s === '[inert]') return this.hasAttribute('inert');
        if (s.startsWith('#')) return this.id === s.slice(1);
        if (s.startsWith('.')) return this.className.split(/\s+/).includes(s.slice(1));
        if (s === 'button:not([disabled])') return this.tagName === 'BUTTON' && !this.disabled;
        if (s === 'a[href]') return this.tagName === 'A' && this.hasAttribute('href');
        if (s === 'input:not([disabled])') return this.tagName === 'INPUT' && !this.disabled;
        if (s === 'select:not([disabled])') return this.tagName === 'SELECT' && !this.disabled;
        if (s === 'textarea:not([disabled])') return this.tagName === 'TEXTAREA' && !this.disabled;
        if (s === '[tabindex]:not([tabindex="-1"])') return this.hasAttribute('tabindex') && this.getAttribute('tabindex') !== '-1';
        return this.tagName.toLowerCase() === s.toLowerCase();
      });
    }
    matches(sel) {
      if (this._focusable !== null && sel.includes('button:not([disabled])')) return this._focusable;
      return this._matchesSingle(sel);
    }
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    }
    querySelectorAll(sel) {
      const out = [];
      const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
      const matchEl = (el, s) => {
        if (s.includes(' ')) {
          const [anc, desc] = s.split(/\s+/, 2);
          return matchEl(el, desc) && !!el.parentNode?.closest(anc);
        }
        return el._matchesSingle(s);
      };
      const walk = (node) => {
        for (const c of node._children) {
          if (parts.some((p) => matchEl(c, p))) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    getBoundingClientRect() {
      return this._visible ? { left: 10, top: 10, right: 110, bottom: 50, width: 100, height: 40 } : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
    }
    getClientRects() {
      return this._visible && this.isConnected ? [this.getBoundingClientRect()] : [];
    }
    focus(opts) {
      if (opts && this.throwOnPreventScroll) throw new TypeError('preventScroll unsupported');
      this.focusCalls.push(opts ?? null);
      const prev = doc.activeElement;
      if (prev && prev !== this) prev.dispatchEvent('blur', { target: prev, relatedTarget: this });
      doc.activeElement = this;
      dispatch(docListeners, 'focusin', { target: this, relatedTarget: prev });
    }
    blur() {
      if (doc.activeElement === this) {
        this.dispatchEvent('blur', { target: this, relatedTarget: null });
        doc.activeElement = doc.body;
      }
    }
    click() {
      this.dispatchEvent('click', { target: this });
    }
  }

  const root = new MiniEl('html');
  root.isConnected = true;
  root.dataset = {};
  root.style = {};
  const head = new MiniEl('head');
  const body = new MiniEl('body');
  root.append(head, body);

  const doc = {
    documentElement: root,
    head,
    body,
    activeElement: body,
    readyState: 'complete',
    createElement(tag) { return new MiniEl(tag); },
    contains(el) { return root.contains(el); },
    querySelector(sel) { return root.querySelector(sel); },
    querySelectorAll(sel) { return root.querySelectorAll(sel); },
    addEventListener(type, fn, opts) { addListener(docListeners, type, fn, opts); },
    removeEventListener(type, fn) { removeListener(docListeners, type, fn); },
    _dispatch(type, ev) { dispatch(docListeners, type, ev); },
    _listenerCount(type) { return (docListeners.get(type) || []).length; },
  };

  const makeStorage = () => {
    const store = new Map();
    return {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); },
    };
  };

  const win = {
    document: doc,
    innerHeight: 900,
    innerWidth: 1280,
    localStorage: makeStorage(),
    sessionStorage: makeStorage(),
    getComputedStyle: (el) => ({ display: el._visible ? 'block' : 'none', visibility: el._visible ? 'visible' : 'hidden', transform: 'none' }),
    addEventListener(type, fn, opts) { addListener(winListeners, type, fn, opts); },
    removeEventListener(type, fn) { removeListener(winListeners, type, fn); },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    JSON,
    Object,
    Array,
    WeakMap,
    String,
    RegExp,
    Promise,
    Error,
  };
  win.window = win;

  return { win, doc, MiniEl };
}

function loadSharedNavHelpers(env) {
  const src = read('public/shared-nav.js');
  const dlgStart = src.indexOf('const FOCUSABLE =');
  const dlgEnd = src.indexOf('window.MolAstriaDialogController = DialogController;', dlgStart);
  assert.ok(dlgStart > 0 && dlgEnd > dlgStart, 'DialogController block found in public/shared-nav.js');

  const a11yStart = src.indexOf('const dismissOverlay=');
  const a11yEnd = src.indexOf('window.bindTablist = bindTablist;', a11yStart);
  assert.ok(a11yStart > 0 && a11yEnd > a11yStart, 'dismissOverlay block found in public/shared-nav.js');

  const snippet = [
    src.slice(dlgStart, dlgEnd + 'window.MolAstriaDialogController = DialogController;'.length),
    'function bindTablist() {}',
    src.slice(a11yStart, a11yEnd),
  ].join('\n');

  vm.runInNewContext(snippet, env.win);
  return {
    Dialog: env.win.MolAstriaDialog,
    A11y: env.win.MolAstriaA11y,
  };
}

test('window.MolAstriaA11y.dismissOverlay restores focus with temp tabindex cleanup and preventScroll guard', () => {
  const env = createMiniDom();
  const { A11y } = loadSharedNavHelpers(env);
  assert.ok(A11y && Object.isFrozen(A11y), 'MolAstriaA11y is frozen');
  assert.equal(typeof A11y.dismissOverlay, 'function');

  const main = new env.MiniEl('main', { id: 'main' });
  const hiddenBtn = new env.MiniEl('button', { id: 'hidden-btn', visible: false });
  const disabledBtn = new env.MiniEl('button', { id: 'disabled-btn', disabled: true });
  const overlay = new env.MiniEl('div', { className: 'test-overlay' });
  const closeBtn = new env.MiniEl('button', { className: 'close-btn' });
  overlay.append(closeBtn);
  env.doc.body.append(main, hiddenBtn, disabledBtn, overlay);

  // Focus inside overlay; hidden and disabled candidates should be skipped in favor of #main
  closeBtn.focus();
  const target = A11y.dismissOverlay(overlay, { fallback: [hiddenBtn, disabledBtn, '#main'] });
  assert.equal(target, main);
  assert.equal(overlay.isConnected, false);
  assert.equal(env.doc.activeElement, main);
  assert.equal(main.getAttribute('tabindex'), '-1');
  assert.equal(main.focusCalls[0]?.preventScroll, true);

  // Temporary tabindex="-1" is removed on blur
  main.blur();
  assert.equal(main.hasAttribute('tabindex'), false);

  // Pre-existing tabindex is preserved on blur; preventScroll TypeError falls back to focus()
  const panel = new env.MiniEl('section', { id: 'panel', attrs: { tabindex: '-1' } });
  panel.throwOnPreventScroll = true;
  const overlay2 = new env.MiniEl('div');
  const closeBtn2 = new env.MiniEl('button');
  overlay2.append(closeBtn2);
  env.doc.body.append(panel, overlay2);
  closeBtn2.focus();
  const target2 = A11y.dismissOverlay(overlay2, { fallback: '#panel' });
  assert.equal(target2, panel);
  assert.equal(env.doc.activeElement, panel);
  panel.blur();
  assert.equal(panel.getAttribute('tabindex'), '-1');

  // When focus is outside overlay and restoreFocus is falsy, do not move focus
  const otherBtn = new env.MiniEl('button', { id: 'other' });
  const overlay3 = new env.MiniEl('div');
  env.doc.body.append(otherBtn, overlay3);
  otherBtn.focus();
  const target3 = A11y.dismissOverlay(overlay3, { fallback: '#main' });
  assert.equal(target3, null);
  assert.equal(overlay3.isConnected, false);
  assert.equal(env.doc.activeElement, otherBtn);
});

test('nav-lang-offer.js dismisses via dismissOverlay, restores focus, and removes focusin listener', () => {
  const env = createMiniDom();
  loadSharedNavHelpers(env);

  const header = new env.MiniEl('header', { className: 'cr-header' });
  const langBtn = new env.MiniEl('button', { id: 'cr-lang' });
  header.append(langBtn);
  const main = new env.MiniEl('main', { id: 'main' });
  env.doc.body.append(header, main);

  // Wire createElement('div') so .cr-offer gets real child buttons when innerHTML is assigned
  const origCreate = env.doc.createElement.bind(env.doc);
  env.doc.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag === 'div') {
      const origDesc = Object.getOwnPropertyDescriptor(env.MiniEl.prototype, 'innerHTML');
      Object.defineProperty(el, 'innerHTML', {
        get() { return origDesc.get.call(this); },
        set(v) {
          origDesc.set.call(this, v);
          if (String(v).includes('cr-offer-x')) {
            el.append(
              new env.MiniEl('button', { className: 'cr-offer-go' }),
              new env.MiniEl('button', { className: 'cr-offer-x' }),
            );
          }
        },
      });
    }
    return el;
  };

  assert.equal(env.doc._listenerCount('focusin'), 0);
  vm.runInNewContext(read('public/nav/nav-lang-offer.js'), env.win);
  assert.equal(env.doc._listenerCount('focusin'), 1);

  const bar = env.doc.querySelector('.cr-offer');
  assert.ok(bar && bar.isConnected, '.cr-offer is mounted');
  const closeBtn = bar.querySelector('.cr-offer-x');
  closeBtn.focus();
  closeBtn.click();

  assert.equal(bar.isConnected, false, '.cr-offer is removed');
  assert.equal(env.win.localStorage.getItem('molastria-lang-offer'), '1');
  assert.equal(env.doc._listenerCount('focusin'), 0, 'zero dangling focusin listeners remain');
  assert.equal(env.doc.activeElement, main, 'focus moves to #main instead of document.body');
  assert.equal(main.getAttribute('tabindex'), '-1');
  main.blur();
  assert.equal(main.hasAttribute('tabindex'), false);
});

test('nav-desktop-updater.js supports Escape when idle, blocks Escape when downloading, restores prior focus, and yields to modals', () => {
  const env = createMiniDom();
  const { Dialog } = loadSharedNavHelpers(env);

  const header = new env.MiniEl('header', { className: 'cr-header' });
  const navBtn = new env.MiniEl('button', { id: 'cr-lang' });
  header.append(navBtn);
  const main = new env.MiniEl('main', { id: 'main' });
  const priorBtn = new env.MiniEl('button', { id: 'prior-btn' });
  main.append(priorBtn);
  env.doc.body.append(header, main);

  const origCreate = env.doc.createElement.bind(env.doc);
  env.doc.createElement = (tag) => {
    const el = origCreate(tag);
    if (tag === 'div') {
      const origDesc = Object.getOwnPropertyDescriptor(env.MiniEl.prototype, 'innerHTML');
      Object.defineProperty(el, 'innerHTML', {
        get() { return origDesc.get.call(this); },
        set(v) {
          origDesc.set.call(this, v);
          if (String(v).includes('cr-update-later')) {
            el.append(
              new env.MiniEl('p', { className: 'cr-update-msg' }),
              new env.MiniEl('button', { className: 'cr-update-later' }),
              new env.MiniEl('button', { className: 'cr-update-go' }),
            );
          }
        },
      });
    }
    return el;
  };

  env.win.__MOLASTRIA_DESKTOP__ = true;
  env.win.__TAURI_INTERNALS__ = {
    invoke: (cmd) => {
      if (cmd === 'install_update') return new Promise(() => {});
      return Promise.resolve([0, 100]);
    },
  };
  env.win.sessionStorage.setItem('molastria-update', JSON.stringify({ version: '2.1.0', currentVersion: '2.0.0' }));

  // User is focused on priorBtn before update banner appears
  priorBtn.focus();
  vm.runInNewContext(read('public/nav/nav-desktop-updater.js'), env.win);

  const box = env.doc.querySelector('.cr-update');
  assert.ok(box && box.isConnected, '.cr-update is mounted');
  assert.equal(env.doc.activeElement, priorBtn, 'does not auto-steal focus on open');

  const later = box.querySelector('.cr-update-later');
  const go = box.querySelector('.cr-update-go');

  // 1. When a modal is open above .cr-update, Escape closes the modal first
  let modalOpen = true;
  let modalClosed = false;
  const modalPanel = new env.MiniEl('div', { id: 'cr-mega' });
  env.doc.body.append(modalPanel);
  const modalDlg = Dialog.create({
    getPanel: () => modalPanel,
    isOpen: () => modalOpen,
    onClose: () => { modalOpen = false; modalClosed = true; modalDlg.close(false); },
    modal: true,
  });
  modalDlg.open();

  const makeEsc = () => ({ key: 'Escape', defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {} });
  env.doc._dispatch('keydown', makeEsc());
  assert.equal(modalClosed, true, 'top modal closes first on Escape');
  assert.equal(box.isConnected, true, '.cr-update stays open when modal closes');

  // 2. While downloading (later.disabled === true), Escape keeps .cr-update open
  later.disabled = true;
  env.doc._dispatch('keydown', makeEsc());
  assert.equal(box.isConnected, true, 'Escape does not dismiss while downloading');
  assert.equal(env.win.localStorage.getItem('molastria-update-snooze'), null);

  // 3. When idle, Escape snoozes, removes .cr-update, cleans up focusin, and restores focus to priorBtn
  later.disabled = false;
  later.focus();
  env.doc._dispatch('keydown', makeEsc());
  assert.equal(box.isConnected, false, '.cr-update removed on Escape');
  assert.equal(env.doc._listenerCount('focusin'), 0, 'zero dangling focusin listeners');
  assert.equal(env.doc.activeElement, priorBtn, 'focus restored to prior focused control');
  const snooze = JSON.parse(env.win.localStorage.getItem('molastria-update-snooze'));
  assert.equal(snooze.version, '2.1.0');
  assert.ok(snooze.until > Date.now());

  // 4. Activating .cr-update-later when priorBtn is hidden falls back to #main
  env.win.localStorage.removeItem('molastria-update-snooze');
  priorBtn._visible = false;
  vm.runInNewContext(read('public/nav/nav-desktop-updater.js'), env.win);
  const box2 = env.doc.querySelector('.cr-update');
  const later2 = box2.querySelector('.cr-update-later');
  later2.focus();
  later2.click();
  assert.equal(box2.isConnected, false);
  assert.equal(env.doc.activeElement, main, 'falls back to #main when prior control is unavailable');
  assert.equal(main.getAttribute('tabindex'), '-1');
  main.blur();
  assert.equal(main.hasAttribute('tabindex'), false);
});
