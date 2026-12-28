import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = path.resolve(import.meta.dirname, '..');
const ACCOUNT_HTML = fs.readFileSync(path.join(ROOT, 'public/pro/account.html'), 'utf8');
const ACCOUNT_PAGE_SRC = fs.readFileSync(path.join(ROOT, 'public/pro/account-page.js'), 'utf8');

const GOOGLE_HASH_KEY = 'molastria-account-google-hash';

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
    this.textContent = '';
    this.innerHTML = '';
    this.className = '';
    this.style = {};
    this.dataset = {};
    this.focused = false;
    this.scrollCalls = [];
    this._attrs = new Map(Object.entries(attrs));
    if (id) this._attrs.set('id', id);
    this._listeners = new Map();
    this._parent = null;
    this.classList = {
      toggle: () => {},
      add: () => {},
      remove: () => {},
    };
  }
  get offsetParent() {
    let cur = this;
    while (cur) {
      if (cur.hidden) return null;
      cur = cur._parent;
    }
    return {};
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
  scrollIntoView(opts) {
    this.scrollCalls.push(opts);
  }
}

function buildEnv({
  lang = 'zh-CN',
  href = 'https://molastria.com/pro/account.html',
  sessionInit = {},
  sessionFail = false,
  accountApi = {},
} = {}) {
  const sessionStorage = makeStorage(sessionInit, { fail: sessionFail });
  const localStorage = makeStorage({});
  const url = new URL(href);
  const location = {
    href: url.href,
    origin: url.origin,
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
    replacedWith: null,
    replace(next) { this.replacedWith = String(next); },
  };
  const history = {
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

  const eyebrow = add('p', 'acct-eyebrow');
  eyebrow.textContent = 'MOLASTRIA';
  add('section', 'acct-off', { hidden: true });
  const acctLogin = add('section', 'acct-login', { hidden: true });
  const acctMain = add('section', 'acct-main', { hidden: true });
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
  add('input', 'login-code', { type: 'text' });
  add('p', 'login-msg');
  add('button', 'login-back', { hidden: true });
  add('button', 'login-btn');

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
    'keys-card', 'team-card', 'team-line', 'synced',
  ]) {
    if (!els.has(id)) {
      const el = add('div', id);
      if (['sync-card', 'digest-card', 'keys-card', 'quota-card', 'team-card', 'admin-card', 'growth-card', 'misses-card', 'redeem-card', 'lapsed-card', 'manage'].includes(id)) {
        el._parent = acctMain;
      }
    }
  }
  for (const id of ['login-next', 'login-free', 'login-sub', 'card-field', 'google-box']) {
    els.get(id)._parent = acctLogin;
  }

  const docListeners = new Map();
  const winListeners = new Map();
  const document = {
    documentElement: { lang },
    activeElement: null,
    getElementById: (id) => els.get(id) || null,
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
    '已取消用 Google 登录。': 'Google sign-in was cancelled.',
    '登录': 'Sign in',
    '发送验证码': 'Send code',
  };

  const A = {
    enabled: true,
    token: () => '',
    cached: () => null,
    refresh: () => Promise.resolve(null),
    googleOn: () => Promise.resolve(true),
    googleUrl: (back) => `https://api.example/auth/google/start?back=${encodeURIComponent(back)}`,
    googleFinish: () => Promise.resolve({ email: 'free@example.edu', role: 'free', pro: false, usage: { period: 'day', asks: 0, limit: 5 } }),
    start: async () => ({ ok: true, devCode: '123456' }),
    verify: async (email) => ({ email, role: 'free', pro: false, usage: { period: 'day', asks: 0, limit: 5 } }),
    signOut: async () => {},
    digest: () => Promise.resolve({ digest: null, subscribed: false }),
    keys: () => Promise.resolve({ keys: [] }),
    ...accountApi,
  };

  const windowObj = {
    document,
    location,
    history,
    sessionStorage,
    localStorage,
    URL,
    URLSearchParams,
    MolAstriaAccount: A,
    MolAstriaSync: {
      status: () => ({ on: false, used: 0, limit: 1024 * 1024, state: 'idle', at: 0 }),
      on: () => false,
    },
    MOLASTRIA_SYNC_CORE: { KEYS: [] },
    MOLASTRIA_PAY: {},
    ChemI18n: { t: (s) => (document.documentElement.lang === 'en' ? (EN_DICT[s] || s) : s) },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      for (const fn of winListeners.get(ev.type) || []) fn(ev);
      return true;
    },
    requestAnimationFrame: (fn) => fn(),
  };

  const ctx = vm.createContext({
    ...windowObj,
    window: windowObj,
    CustomEvent: class { constructor(type, opts = {}) { this.type = type; this.detail = opts.detail; } },
    console,
    Date,
    setTimeout,
    clearTimeout,
  });

  vm.runInContext(ACCOUNT_PAGE_SRC, ctx, { filename: 'account-page.js' });

  return {
    els,
    location,
    sessionStorage,
    document,
    window: windowObj,
    el: (id) => els.get(id),
    flush: () => new Promise((r) => setTimeout(r, 10)),
  };
}

test('account.html defaults #acct-eyebrow to MOLASTRIA (no MOLASTRIA PRO flash)', () => {
  assert.match(ACCOUNT_HTML, /<p class="eyebrow" id="acct-eyebrow">MOLASTRIA<\/p>/);
});

test('direct links without ?next= show neutral MOLASTRIA eyebrow and #login-free in ZH and EN', () => {
  for (const lang of ['zh-CN', 'en']) {
    const env = buildEnv({ lang, href: 'https://molastria.com/pro/account.html' });
    assert.equal(env.el('acct-eyebrow').textContent, 'MOLASTRIA');
    assert.equal(env.el('login-free').hidden, false);
    assert.equal(env.el('login-next').hidden, true);
    if (lang === 'en') {
      assert.match(env.el('login-free').textContent, /All content is free with no Pro plan required/);
      assert.match(env.el('login-free').textContent, /cloud sync, Weekly Picks email, compute API keys, and chat posting/);
    } else {
      assert.match(env.el('login-free').textContent, /免费/);
      assert.match(env.el('login-free').textContent, /云同步/);
    }
  }
});

test('known card anchors show localized target-section notice in #login-next', () => {
  const cases = [
    ['#sync-card', '云同步', 'Cloud sync'],
    ['#digest-card', '每周精选', 'Weekly Picks'],
    ['#keys-card', 'API key', 'API keys'],
  ];
  for (const [hash, zhLabel, enLabel] of cases) {
    const zhEnv = buildEnv({ lang: 'zh-CN', href: `https://molastria.com/pro/account.html${hash}` });
    assert.equal(zhEnv.el('acct-eyebrow').textContent, 'MOLASTRIA');
    assert.equal(zhEnv.el('login-next').hidden, false);
    assert.equal(zhEnv.el('login-free').hidden, false);
    assert.ok(zhEnv.el('login-next').textContent.includes(zhLabel), `ZH #login-next should include ${zhLabel}`);

    const enEnv = buildEnv({ lang: 'en', href: `https://molastria.com/pro/account.html${hash}` });
    assert.equal(enEnv.el('acct-eyebrow').textContent, 'MOLASTRIA');
    assert.equal(enEnv.el('login-next').hidden, false);
    assert.equal(enEnv.el('login-free').hidden, false);
    assert.equal(enEnv.el('login-next').textContent, `After signing in, this page will jump to ${enLabel}.`);
  }
});

test('VIP card tab switches eyebrow to MOLASTRIA PRO and hides #login-next / #login-free; switching back restores anchor', () => {
  const env = buildEnv({ lang: 'en', href: 'https://molastria.com/pro/account.html#sync-card' });
  assert.equal(env.el('acct-eyebrow').textContent, 'MOLASTRIA');
  assert.equal(env.el('login-next').hidden, false);
  assert.equal(env.el('login-free').hidden, false);
  assert.equal(env.el('login-sub').hidden, true);

  env.el('tab-vip').click();
  assert.equal(env.el('acct-eyebrow').textContent, 'MOLASTRIA PRO');
  assert.equal(env.el('login-next').hidden, true);
  assert.equal(env.el('login-free').hidden, true);
  assert.equal(env.el('login-sub').hidden, false);
  assert.equal(env.location.hash, '#vip');

  env.el('tab-signin').click();
  assert.equal(env.el('acct-eyebrow').textContent, 'MOLASTRIA');
  assert.equal(env.el('login-next').hidden, false);
  assert.equal(env.el('login-free').hidden, false);
  assert.equal(env.el('login-sub').hidden, true);
  assert.equal(env.location.hash, '#sync-card');
});

test('signed-in eyebrow is MOLASTRIA for free accounts and MOLASTRIA PRO for Pro, VIP, and lab accounts', async () => {
  const roles = [
    [{ email: 'free@e.edu', role: 'free', pro: false }, 'MOLASTRIA'],
    [{ email: 'pro@e.edu', role: 'pro', pro: true, cycle: 'month', usage: { asks: 1, limit: 300 } }, 'MOLASTRIA PRO'],
    [{ email: 'vip@e.edu', role: 'pro', pro: true, cycle: '', grant: { source: 'card' }, usage: { asks: 0, limit: 300 } }, 'MOLASTRIA PRO'],
    [{ email: 'lab@e.edu', role: 'owner', pro: true, seats: 5, members: [], usage: { asks: 0, limit: 300 } }, 'MOLASTRIA PRO'],
    [{ email: 'mem@e.edu', role: 'member', pro: true, owner: 'lab@e.edu', usage: { asks: 0, limit: 300 } }, 'MOLASTRIA PRO'],
  ];
  for (const [acct, expected] of roles) {
    const env = buildEnv({
      lang: 'en',
      href: 'https://molastria.com/pro/account.html',
      accountApi: {
        token: () => 'tok',
        cached: () => acct,
        refresh: () => Promise.resolve(acct),
      },
    });
    await env.flush();
    assert.equal(env.el('acct-eyebrow').textContent, expected, `role=${acct.role} pro=${acct.pro}`);
  }
});

test('clicking #google-btn saves allowlisted hash and clears stale hash when none is present', () => {
  const env = buildEnv({ href: 'https://molastria.com/pro/account.html#sync-card' });
  env.el('google-btn').click();
  const saved = JSON.parse(env.sessionStorage.getItem(GOOGLE_HASH_KEY));
  assert.equal(saved.hash, '#sync-card');
  assert.equal(typeof saved.at, 'number');
  assert.match(env.location.href, /^https:\/\/api\.example\/auth\/google\/start\?back=/);

  const envUnlisted = buildEnv({
    href: 'https://molastria.com/pro/account.html#not-a-card',
    sessionInit: { [GOOGLE_HASH_KEY]: JSON.stringify({ hash: '#sync-card', at: Date.now() }) },
  });
  envUnlisted.el('google-btn').click();
  assert.equal(envUnlisted.sessionStorage.getItem(GOOGLE_HASH_KEY), null);
});

test('returning via #google=<handoff> restores #sync-card, clears storage, and scrolls to #sync-card', async () => {
  const env = buildEnv({
    lang: 'en',
    href: 'https://molastria.com/pro/account.html#google=handoff123',
    sessionInit: { [GOOGLE_HASH_KEY]: JSON.stringify({ hash: '#sync-card', at: Date.now() }) },
  });
  assert.equal(env.sessionStorage.getItem(GOOGLE_HASH_KEY), null, 'sessionStorage entry cleared on read');
  assert.equal(env.location.hash, '#sync-card', 'hash restored immediately');
  await env.flush();
  assert.equal(env.el('acct-main').hidden, false);
  assert.equal(env.el('sync-card').scrollCalls.length, 1);
  assert.deepEqual({ ...env.el('sync-card').scrollCalls[0] }, { block: 'start', behavior: 'smooth' });
});

test('returning via #google-error=denied restores #sync-card, shows error on Sign-in tab, and email OTP retry scrolls to #sync-card', async () => {
  const env = buildEnv({
    lang: 'en',
    href: 'https://molastria.com/pro/account.html#google-error=denied',
    sessionInit: { [GOOGLE_HASH_KEY]: JSON.stringify({ hash: '#sync-card', at: Date.now() }) },
  });
  assert.equal(env.sessionStorage.getItem(GOOGLE_HASH_KEY), null);
  assert.equal(env.location.hash, '#sync-card');
  assert.equal(env.el('acct-login').hidden, false);
  assert.equal(env.el('login-msg').textContent, 'Google sign-in was cancelled.');
  assert.equal(env.el('login-next').hidden, false);
  assert.equal(env.el('login-next').textContent, 'After signing in, this page will jump to Cloud sync.');

  // Retry with email OTP
  env.el('login-email').value = 'retry@example.edu';
  env.el('login-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  await env.flush();
  env.el('login-code').value = '123456';
  env.el('login-form').dispatchEvent({ type: 'submit', preventDefault() {} });
  await env.flush();

  assert.equal(env.el('acct-main').hidden, false);
  assert.equal(env.el('sync-card').scrollCalls.length, 1);
});

test('expired or non-allowlisted sessionStorage hash entries are ignored and cleared', () => {
  const expired = buildEnv({
    href: 'https://molastria.com/pro/account.html#google-error=denied',
    sessionInit: { [GOOGLE_HASH_KEY]: JSON.stringify({ hash: '#sync-card', at: Date.now() - 11 * 60 * 1000 }) },
  });
  assert.equal(expired.location.hash, '');
  assert.equal(expired.sessionStorage.getItem(GOOGLE_HASH_KEY), null);

  const evil = buildEnv({
    href: 'https://molastria.com/pro/account.html#google-error=denied',
    sessionInit: { [GOOGLE_HASH_KEY]: JSON.stringify({ hash: '#javascript:alert(1)', at: Date.now() }) },
  });
  assert.equal(evil.location.hash, '');
  assert.equal(evil.sessionStorage.getItem(GOOGLE_HASH_KEY), null);
});

test('chemhub:i18n event re-renders eyebrow, #login-next, and #login-free', () => {
  const env = buildEnv({ lang: 'zh-CN', href: 'https://molastria.com/pro/account.html#digest-card' });
  assert.match(env.el('login-next').textContent, /每周精选/);
  assert.match(env.el('login-free').textContent, /云同步/);

  env.document.documentElement.lang = 'en';
  env.document.dispatchEvent({ type: 'chemhub:i18n' });
  assert.equal(env.el('acct-eyebrow').textContent, 'MOLASTRIA');
  assert.equal(env.el('login-next').textContent, 'After signing in, this page will jump to Weekly Picks.');
  assert.match(env.el('login-free').textContent, /All content is free with no Pro plan required/);
});

test('malformed deep links leave the regular sign-in form usable', async () => {
  const env = buildEnv({ href: 'https://molastria.com/pro/account.html#%' });
  await env.flush();
  assert.equal(env.el('acct-login').hidden, false);
  assert.equal(env.el('login-next').hidden, true);
});
