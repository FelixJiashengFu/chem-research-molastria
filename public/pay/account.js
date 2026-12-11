/* MolAstria Pro 账号（浏览器端）：付款后自动登录、邮箱验证码登录、订阅与 AI 托管额度。
   服务端是 deploy/account-worker.js，地址来自 pay/config.js 的 accountApi；留空时账号功能显示“正在开通”。
   登录令牌存在本机 localStorage 的 molastria-session；账号摘要缓存在 molastria-account，导航与 AI 助手直接读这份缓存。
   Public API: MolAstriaAccount.{enabled, token(), cached(), refresh(), start(), verify(), googleOn(), googleUrl(), googleFinish(), fromCheckout(), signOut(), addMember(), removeMember(),
     redeemCard(), premium(), restorePurchases(), digest(), digestSubscribe(), digestSendMe(), keys(), createKey(), revokeKey(), and for the site admin cards(), createCards(), revokeCard(), digestBuild(), growth(), netMisses(), dropNetMiss(), clearNetMisses()} */
(() => {
  'use strict';
  if (window.MolAstriaAccount) return;
  const TOKEN = 'molastria-session', CACHE = 'molastria-account';
  const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
  const cached = () => safe(() => JSON.parse(localStorage.getItem(CACHE) || 'null'), null);
  const token = () => safe(() => localStorage.getItem(TOKEN), '') || '';
  const api = () => String(window.MOLASTRIA_PAY?.accountApi || cached()?.api || '').replace(/\/+$/, '');
  const T = (s) => window.ChemI18n?.t(s) ?? s;

  function store(newToken, account) {
    safe(() => {
      if (newToken) localStorage.setItem(TOKEN, newToken);
      if (account) localStorage.setItem(CACHE, JSON.stringify({ ...account, api: api(), at: Date.now() }));
    });
    document.dispatchEvent(new CustomEvent('molastria:account', { detail: account || cached() }));
    return account;
  }
  function clear() {
    safe(() => { localStorage.removeItem(TOKEN); localStorage.removeItem(CACHE); });
    document.dispatchEvent(new CustomEvent('molastria:account', { detail: null }));
  }

  async function call(path, { method = 'GET', body, auth = true } = {}) {
    const base = api();
    if (!base) throw new Error(T('账号服务正在开通，请稍后再试。'));
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (auth) {
      if (!token()) throw Object.assign(new Error(T('请先登录。')), { status: 401 });
      headers.Authorization = `Bearer ${token()}`;
    }
    let res;
    try { res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined }); }
    catch { throw new Error(T('连不上账号服务，请检查网络后重试。')); }
    const j = await res.json().catch(() => ({}));
    if (res.status === 401 && auth) clear();
    if (!res.ok) throw Object.assign(new Error(T(j.error?.message || `请求失败（${res.status}）`)), { status: res.status });
    return j;
  }
  const signedIn = (r) => (r.token ? store(r.token, r.account) : r);
  const updated = (a) => store(null, a);
  let googlePromise = null, googleApi = '';

  window.MolAstriaAccount = {
    get enabled() { return !!api(); },
    token, cached,
    refresh: () => call('/me').then(updated),
    start: (email, card) => call('/auth/start', { method: 'POST', auth: false, body: { email, card: card || undefined, lang: document.documentElement.lang === 'en' ? 'en' : 'zh' } }),
    verify: (email, code) => call('/auth/verify', { method: 'POST', auth: false, body: { email, code } }).then((r) => signedIn(r)),
    fromCheckout: (sessionId) => call('/auth/checkout', { method: 'POST', auth: false, body: { session_id: sessionId } }).then((r) => signedIn(r)),
    // 用 Google 登录：googleOn() 问账号服务开通了没有（同一次页面载入内共用同一个 Promise）；googleUrl(back) 是按钮要去的地址（先到账号服务、再到 Google，最后回到 back，
    // # 后面带一次性交接码）；googleFinish(交接码) 换成登录令牌。
    googleOn: () => {
      const base = api();
      if (!base) return Promise.resolve(false);
      if (!googlePromise || googleApi !== base) {
        googleApi = base;
        googlePromise = call('/auth/google', { auth: false }).then((r) => !!r.on).catch(() => false);
      }
      return googlePromise;
    },
    googleUrl: (back) => `${api()}/auth/google/start?back=${encodeURIComponent(back)}&lang=${document.documentElement.lang === 'en' ? 'en' : 'zh'}`,
    googleFinish: (handoff) => call('/auth/google/finish', { method: 'POST', auth: false, body: { handoff } }).then((r) => signedIn(r)),
    signOut: () => (token() ? call('/auth/signout', { method: 'POST' }).catch(() => {}) : Promise.resolve()).finally(clear),
    addMember: (email) => call('/team/members', { method: 'POST', body: { email } }).then(updated),
    removeMember: (email) => call('/team/members', { method: 'DELETE', body: { email } }).then(updated),
    redeemCard: (code) => call('/cards/redeem', { method: 'POST', body: { code } }).then(updated),
    // 买断的专区（锁区）：取一块正文；没买时报错的 status 是 402。restorePurchases 让账号服务向 Stripe 重新核对这个邮箱的付款。
    premium: (product, part, lang) => call(`/premium/${encodeURIComponent(product)}?part=${encodeURIComponent(part)}&lang=${lang === 'en' ? 'en' : 'zh'}`),
    restorePurchases: () => call('/premium/restore', { method: 'POST' }).then((r) => { if (r.account) updated(r.account); return r; }),
    keys: () => call('/keys'),
    createKey: (name) => call('/keys', { method: 'POST', body: { name } }),
    revokeKey: (id) => call('/keys', { method: 'DELETE', body: { id } }),
    cards: () => call('/admin/cards'),
    createCards: (count, days, note) => call('/admin/cards', { method: 'POST', body: { count, days, note } }),
    revokeCard: (code) => call('/admin/cards', { method: 'DELETE', body: { code } }),
    digest: () => call('/digest/latest'),
    digestSubscribe: (on) => call('/digest/subscribe', { method: on ? 'POST' : 'DELETE', body: { lang: document.documentElement.lang === 'en' ? 'en' : 'zh' } }),
    digestSendMe: () => call('/digest/send-me', { method: 'POST', body: { lang: document.documentElement.lang === 'en' ? 'en' : 'zh' } }),
    digestBuild: () => call('/admin/digest/build', { method: 'POST', body: {} }),
    growth: () => call('/admin/growth'),
    netMisses: () => call('/admin/net-misses'),
    dropNetMiss: (term) => call('/admin/net-misses', { method: 'DELETE', body: { term } }),
    clearNetMisses: () => call('/admin/net-misses', { method: 'DELETE', body: { all: true } })
  };
})();
