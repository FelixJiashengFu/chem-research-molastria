import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const NAV_RESTORE_SRC = fs.readFileSync(path.join(ROOT, 'public/nav/nav-lang-restore.js'), 'utf8');
const ACCOUNT_HTML = fs.readFileSync(path.join(ROOT, 'public/pro/account.html'), 'utf8');
const ACCOUNT_PAGE_SRC = fs.readFileSync(path.join(ROOT, 'public/pro/account-page.js'), 'utf8');

const OTP_KEY = 'molastria-account-otp-restore';
const RESTORE_KEY = 'molastria-lang-restore';

function makeStorage(initial = {}, { fail = false } = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(k) {
      if (fail) throw new Error('storage disabled');
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      if (fail) throw new Error('storage disabled');
      map.set(String(k), String(v));
    },
    removeItem(k) {
      if (fail) throw new Error('storage disabled');
      map.delete(String(k));
    },
    _dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

class FakeElement {
  constructor(tagName, { id = '', type = '', attrs = {}, hidden = false, value = '' } = {}) {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.type = type || (this.tagName === 'INPUT' ? 'text' : '');
    this.hidden = hidden;
    this.disabled = false;
    this.readOnly = false;
    this.value = value;
    this.defaultValue = value;
    this.textContent = '';
    this.innerHTML = '';
    this.className = '';
    this.style = {};
    this.dataset = {};
    this.options = [];
    this.focused = false;
    this.offsetParent = hidden ? null : {};
    this._attrs = new Map(Object.entries(attrs));
    if (id) this._attrs.set('id', id);
    this._listeners = new Map();
    this.classList = {
      toggle: () => {},
      add: () => {},
      remove: () => {},
    };
  }
  get attributes() {
    return [...this._attrs.entries()].map(([name, value]) => ({ name, value }));
  }
  getAttribute(name) {
    return this._attrs.has(name) ? this._attrs.get(name) : null;
  }
  setAttribute(name, value) {
    this._attrs.set(name, String(value));
  }
  hasAttribute(name) {
    return this._attrs.has(name);
  }
  closest(sel) {
    const parts = sel.split(',').map((s) => s.trim());
    for (const p of parts) {
      if (p === '[data-no-restore]' && this.hasAttribute('data-no-restore')) return this;
    }
    return null;
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  dispatchEvent(ev) {
    ev.target = ev.target || this;
    ev.currentTarget = this;
    for (const fn of this._listeners.get(ev.type) || []) fn(ev);
    return true;
  }
  click() {
    return this.dispatchEvent({ type: 'click', preventDefault() {}, target: this });
  }
  focus() {
    this.focused = true;
  }
  scrollIntoView() {}
}

function buildAccountEnv({
  lang = 'zh',
  href = 'https://molastria.com/pro/account.html',
  sessionInit = {},
  sessionFail = false,
  localInit = {},
  accountApi = {},
  pendingRestore = false,
} = {}) {
  const sessionStorage = makeStorage(sessionInit, { fail: sessionFail });
  const localStorage = makeStorage(localInit);
  const url = new URL(href);
  const location = {
    href: url.href,
    origin: url.origin,
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
    reloaded: false,
    replacedWith: null,
    reload() { this.reloaded = true; },
    replace(next) { this.replacedWith = String(next); },
  };
  const history = {
    scrollRestoration: 'auto',
    replaceState(_s, _t, nextUrl) {
      const updated = new URL(nextUrl, location.origin);
      location.href = updated.href;
      location.pathname = updated.pathname;
      location.search = updated.search;
      location.hash = updated.hash;
    },
  };

  const els = new Map();
  const add = (tag, id, opts = {}) => {
    const el = new FakeElement(tag, { id, ...opts });
    els.set(id, el);
    return el;
  };

  add('p', 'acct-eyebrow');
  add('section', 'acct-off', { hidden: true });
  add('section', 'acct-login', { hidden: true });
  add('section', 'acct-main', { hidden: true });
  add('div', 'login-tabs');
  add('button', 'tab-signin', { attrs: { role: 'tab', 'aria-selected': 'true' } });
  add('button', 'tab-vip', { attrs: { role: 'tab', 'aria-selected': 'false' } });
  add('div', 'login-panel', { attrs: { role: 'tabpanel', 'aria-labelledby': 'tab-signin' } });
  add('h2', 'login-h');
  add('p', 'login-next', { hidden: true });
  add('p', 'login-free', { hidden: true });
  add('p', 'login-sub', { hidden: true });
  add('div', 'google-box', { hidden: true });
  add('a', 'google-btn');
  add('form', 'login-form');
  add('input', 'login-email', { type: 'email' });
  add('label', 'card-field', { hidden: true });
  add('input', 'login-card', { type: 'text' });
  add('label', 'code-field', { hidden: true });
  add('input', 'login-code', { type: 'text', attrs: { 'data-no-restore': '' } });
  add('p', 'login-msg');
  add('button', 'login-back', { hidden: true });
  add('button', 'login-btn');
  add('input', 'login-secret', { type: 'password' });

  // Signed-in elements referenced at script top-level
  for (const id of [
    'open-ai', 'signout', 'member-msg', 'member-form', 'member-email', 'member-list',
    'digest-msg', 'digest-toggle', 'digest-mail', 'digest-build', 'digest-empty', 'digest-body', 'digest-week', 'digest-overview', 'digest-list',
    'key-msg', 'key-form', 'key-name', 'key-new', 'key-value', 'key-copy', 'key-list', 'key-usage', 'key-usage-line', 'key-usage-meter', 'key-usage-bar', 'key-jobs-box', 'key-jobs',
    'redeem-msg', 'redeem-form', 'redeem-code',
    'card-msg', 'card-form', 'card-count', 'card-days', 'card-note', 'card-list',
    'growth-stats', 'growth-bars', 'growth-cap', 'growth-recent', 'growth-msg', 'growth-card',
    'misses-msg', 'misses-total', 'misses-copy', 'misses-clear', 'misses-list', 'misses-card',
    'sync-msg', 'sync-card', 'sync-list', 'sync-toggle', 'sync-now', 'sync-wipe', 'sync-line', 'sync-meter', 'sync-bar',
    'acct-email', 'plan-badge', 'plan-line', 'manage', 'manage-link', 'manage-text', 'quota-card', 'lapsed-card',
    'quota-used', 'quota-limit', 'quota-reset', 'quota-bar', 'quota-meter', 'redeem-card', 'admin-card', 'digest-card',
    'team-card', 'team-line', 'synced',
  ]) {
    if (!els.has(id)) add('div', id);
  }

  const allEls = [...els.values()];
  const queryMatch = (el, sel) => {
    if (sel === 'input, select, textarea') return ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName);
    if (sel === '[role=tab][aria-selected=true], [aria-pressed]') {
      return (el.getAttribute('role') === 'tab' && el.getAttribute('aria-selected') === 'true') || el.hasAttribute('aria-pressed');
    }
    if (sel.startsWith('#')) return el.id === sel.slice(1);
    return false;
  };
  const scope = {
    querySelectorAll(sel) {
      return allEls.filter((el) => queryMatch(el, sel));
    },
  };

  const docListeners = new Map();
  const winListeners = new Map();
  const document = {
    readyState: 'complete',
    documentElement: { lang, scrollHeight: 1200 },
    body: scope,
    activeElement: null,
    getElementById: (id) => els.get(id) || null,
    querySelector: (sel) => (sel === 'main' ? scope : null),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      for (const fn of docListeners.get(ev.type) || []) fn(ev);
      return true;
    },
  };

  const EN_DICT = {
    '登录': 'Sign in',
    '发送验证码': 'Send code',
    '验证码会在一分钟内送达，没收到请看看垃圾邮件。': 'The code arrives within a minute; check spam if you do not see it.',
    '验证码已发到你的邮箱，填进来后 VIP 卡立即生效。没收到请看看垃圾邮件。': 'We emailed you a code; once you enter it, your VIP card activates right away. Check spam if you do not see it.',
    'VIP 卡兑换成功，Pro 已开通。': 'VIP card redeemed. Pro is on.',
  };

  const calls = { start: [], verify: [], googleFinish: [] };
  const A = {
    enabled: true,
    token: () => '',
    cached: () => null,
    refresh: () => Promise.resolve(null),
    googleOn: () => Promise.resolve(false),
    googleUrl: (b) => `https://api.example/google?back=${b}`,
    googleFinish: (h) => {
      calls.googleFinish.push(h);
      return Promise.resolve({ email: 'g@example.edu', role: 'free', pro: false, usage: { period: 'day', asks: 0, limit: 5 } });
    },
    start: async (email, card) => {
      calls.start.push([email, card]);
      return { ok: true };
    },
    verify: async (email, code) => {
      calls.verify.push([email, code]);
      return { email, role: 'free', pro: false, usage: { period: 'day', asks: 0, limit: 5 } };
    },
    signOut: async () => {},
    digest: () => Promise.resolve({ digest: null, subscribed: false }),
    keys: () => Promise.resolve({ keys: [] }),
    ...accountApi,
  };

  const rafQueue = [];
  const context = {
    window: null,
    document,
    location,
    history,
    sessionStorage,
    localStorage,
    URL,
    URLSearchParams,
    Event: class Event { constructor(type, init = {}) { this.type = type; Object.assign(this, init); } },
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    CSS: { escape: (s) => s },
    scrollY: 0,
    innerHeight: 800,
    scrollTo: () => {},
    requestAnimationFrame: (fn) => { rafQueue.push(fn); },
    setTimeout: () => 0,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    MolAstriaAccount: A,
    MolAstriaWidgets: { clearFieldErrors: () => {}, bindFieldError: () => {}, announce: () => {} },
    MOLASTRIA_PAY: {},
    ChemI18n: { t: (s) => (lang === 'en' ? (EN_DICT[s] || s) : s) },
    __MOLASTRIA_LANG_RESTORE_PENDING__: pendingRestore,
    Date,
    Math,
    Number,
    String,
    JSON,
    Set,
    Map,
    Array,
    Object,
    Promise,
    Error,
    RegExp,
    decodeURIComponent,
    encodeURIComponent,
  };
  context.window = context;

  vm.createContext(context);
  vm.runInContext(NAV_RESTORE_SRC, context, { filename: 'nav-lang-restore.js' });
  vm.runInContext(ACCOUNT_PAGE_SRC, context, { filename: 'account-page.js' });

  const flushRaf = () => {
    while (rafQueue.length) rafQueue.shift()();
  };

  return { context, els, sessionStorage, localStorage, location, calls, flushRaf };
}

test('account.html marks #login-email as email and opts #login-code out of generic restore', () => {
  assert.match(ACCOUNT_HTML, /<input\b[^>]*\btype="email"[^>]*\bid="login-email"[^>]*>/);
  assert.match(ACCOUNT_HTML, /<input\b[^>]*\bid="login-code"[^>]*\bdata-no-restore\b[^>]*>/);
});

test('nav-lang-restore snapshots email inputs, skips password and data-no-restore inputs', () => {
  const env = buildAccountEnv();
  env.els.get('login-email').value = 'chemist@uoft.ca';
  env.els.get('login-code').value = '123456';
  env.els.get('login-secret').value = 'top-secret';

  const snap = env.context.MolAstriaLangRestore.snapshot();
  const fieldIds = Array.from(snap.fields, (f) => f.k[0]);
  assert.ok(fieldIds.includes('#login-email'), 'expected #login-email in snapshot');
  assert.ok(!fieldIds.includes('#login-code'), 'expected #login-code excluded via data-no-restore');
  assert.ok(!fieldIds.includes('#login-secret'), 'expected password input excluded');
});

test('pre-OTP language switch preserves #login-email and keeps #code-field hidden', () => {
  const first = buildAccountEnv({ lang: 'zh' });
  first.els.get('login-email').value = 'researcher@uoft.ca';
  first.els.get('login-code').value = '999999'; // should never be snapshotted

  first.context.MolAstriaLangRestore.switchLang(false);
  const stored = first.sessionStorage._dump();
  assert.equal(stored[OTP_KEY], undefined, 'no OTP snapshot should be written before OTP step');
  assert.ok(stored[RESTORE_KEY], 'DOM snapshot should be written');

  const second = buildAccountEnv({ lang: 'en', sessionInit: stored, pendingRestore: true });
  second.flushRaf();

  assert.equal(second.els.get('login-email').value, 'researcher@uoft.ca');
  assert.equal(second.els.get('code-field').hidden, true);
  assert.equal(second.els.get('login-code').value, '');
  assert.equal(second.els.get('login-email').readOnly, false);
});

test('mid-OTP standard email language switch preserves OTP step, digits, message, and verifies code', async () => {
  const first = buildAccountEnv({ lang: 'zh' });
  first.els.get('login-email').value = 'alice@uoft.ca';
  first.els.get('login-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  await new Promise((r) => setImmediate(r));

  assert.equal(first.calls.start.length, 1);
  assert.equal(first.els.get('code-field').hidden, false);
  first.els.get('login-code').value = '482910';

  first.context.MolAstriaLangRestore.switchLang(false);
  const stored = first.sessionStorage._dump();
  assert.ok(stored[OTP_KEY], 'pending OTP snapshot should be written on lang-switch');

  const second = buildAccountEnv({ lang: 'en', sessionInit: stored, pendingRestore: true });
  second.flushRaf();

  assert.equal(second.sessionStorage.getItem(OTP_KEY), null, 'OTP restore key must be one-shot');
  assert.equal(second.els.get('login-email').value, 'alice@uoft.ca');
  assert.equal(second.els.get('login-email').readOnly, true);
  assert.equal(second.els.get('code-field').hidden, false);
  assert.equal(second.els.get('login-code').value, '482910');
  assert.equal(second.els.get('login-code').focused, true);
  assert.equal(second.els.get('card-field').hidden, true);
  assert.equal(second.els.get('tab-signin').disabled, true);
  assert.equal(second.els.get('tab-vip').disabled, true);
  assert.equal(second.els.get('login-btn').textContent, 'Sign in');
  assert.equal(second.els.get('login-msg').textContent, 'The code arrives within a minute; check spam if you do not see it.');

  second.els.get('login-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  await new Promise((r) => setImmediate(r));
  assert.equal(second.calls.verify.length, 1);
  assert.equal(second.calls.verify[0][0], 'alice@uoft.ca');
  assert.equal(second.calls.verify[0][1], '482910');
});

test('mid-OTP VIP card language switch restores card mode, card value, OTP step, and message', async () => {
  const first = buildAccountEnv({ lang: 'zh' });
  first.els.get('tab-vip').click();
  first.els.get('login-email').value = 'vip@uoft.ca';
  first.els.get('login-card').value = 'VIP-AAAA-BBBB-CCCC';
  first.els.get('login-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  await new Promise((r) => setImmediate(r));

  assert.equal(first.calls.start.length, 1);
  assert.equal(first.calls.start[0][1], 'VIP-AAAA-BBBB-CCCC');
  first.els.get('login-code').value = '135790';

  first.context.MolAstriaLangRestore.switchLang(false);
  const stored = first.sessionStorage._dump();

  const second = buildAccountEnv({
    lang: 'en',
    href: first.location.href,
    sessionInit: stored,
    pendingRestore: true,
  });
  second.flushRaf();

  assert.equal(second.els.get('card-field').hidden, false);
  assert.equal(second.els.get('tab-vip').getAttribute('aria-selected'), 'true');
  assert.equal(second.els.get('login-card').value, 'VIP-AAAA-BBBB-CCCC');
  assert.equal(second.els.get('login-card').readOnly, true);
  assert.equal(second.els.get('login-email').value, 'vip@uoft.ca');
  assert.equal(second.els.get('login-email').readOnly, true);
  assert.equal(second.els.get('code-field').hidden, false);
  assert.equal(second.els.get('login-code').value, '135790');
  assert.equal(second.els.get('login-msg').textContent, 'We emailed you a code; once you enter it, your VIP card activates right away. Check spam if you do not see it.');
});

test('expired OTP snapshot (>10 minutes) is discarded and removed', () => {
  const expired = JSON.stringify({
    email: 'old@uoft.ca',
    card: '',
    code: '123456',
    at: Date.now() - (10 * 60 * 1000 + 1000),
  });
  const env = buildAccountEnv({ lang: 'zh', sessionInit: { [OTP_KEY]: expired } });

  assert.equal(env.sessionStorage.getItem(OTP_KEY), null);
  assert.equal(env.els.get('code-field').hidden, true);
  assert.equal(env.els.get('login-code').value, '');
  assert.equal(env.els.get('login-email').readOnly, false);
});

test('OTP restore key is unconditionally removed on active session, Google return, and disabled service', () => {
  const fresh = JSON.stringify({ email: 'a@uoft.ca', card: '', code: '111111', at: Date.now() });

  const signedIn = buildAccountEnv({
    sessionInit: { [OTP_KEY]: fresh },
    accountApi: { token: () => 'tok_123', cached: () => ({ email: 'a@uoft.ca', role: 'free', pro: false, usage: { period: 'day', asks: 0, limit: 5 } }) },
  });
  assert.equal(signedIn.sessionStorage.getItem(OTP_KEY), null);
  assert.equal(signedIn.els.get('acct-main').hidden, false);

  const googleBack = buildAccountEnv({
    href: 'https://molastria.com/pro/account.html#google=handoff123',
    sessionInit: { [OTP_KEY]: fresh },
  });
  assert.equal(googleBack.sessionStorage.getItem(OTP_KEY), null);
  assert.equal(googleBack.els.get('code-field').hidden, true);

  const off = buildAccountEnv({
    sessionInit: { [OTP_KEY]: fresh },
    accountApi: { enabled: false },
  });
  assert.equal(off.sessionStorage.getItem(OTP_KEY), null);
  assert.equal(off.els.get('acct-off').hidden, false);
});

test('#login-back clears pending state and private-browsing storage errors fall back cleanly', async () => {
  const env = buildAccountEnv({ lang: 'zh' });
  env.els.get('login-email').value = 'back@uoft.ca';
  env.els.get('login-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  await new Promise((r) => setImmediate(r));
  assert.equal(env.els.get('code-field').hidden, false);

  env.els.get('login-back').click();
  assert.equal(env.els.get('code-field').hidden, true);
  env.context.MolAstriaLangRestore.switchLang(false);
  assert.equal(env.sessionStorage.getItem(OTP_KEY), null);

  // Storage throwing on all operations should not throw on init or lang-switch
  const priv = buildAccountEnv({ lang: 'zh', sessionFail: true });
  priv.els.get('login-email').value = 'priv@uoft.ca';
  priv.els.get('login-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  await new Promise((r) => setImmediate(r));
  assert.doesNotThrow(() => priv.context.MolAstriaLangRestore.switchLang(false));
});
