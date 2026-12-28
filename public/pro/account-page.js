/* 账号页：用 Google 登录、邮箱验证码登录、订阅状态、AI 托管额度、课题组成员、API key（给程序用的计算接口）、云同步（../sync/sync.js）、VIP 卡（兑换；站长还能生成和收回）。数据来自 ../pay/account.js。 */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const en = () => document.documentElement.lang === 'en';
  const T = (s) => (en() ? window.ChemI18n?.t(s) ?? s : s);
  const L = (zh, e) => (en() ? e : zh);
  const A = window.MolAstriaAccount;
  const MW = window.MolAstriaWidgets;
  const PAY = window.MOLASTRIA_PAY || {};
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const safeNext = (raw) => {
    const s = String(raw || '').trim();
    if (!s || !s.startsWith('/') || s.startsWith('//') || s.includes('\\')) return '';
    try {
      const u = new URL(s, location.origin);
      if (u.origin !== location.origin || u.pathname === location.pathname) return '';
      u.searchParams.delete('lang');
      return u.pathname + u.search + u.hash;
    } catch { return ''; }
  };
  const nextUrl = safeNext(new URLSearchParams(location.search).get('next'));
  const NEXT_LABELS = [
    ['/chat', ['讨论室', 'Discussion rooms']],
    ['/models', ['模型接口', 'Model API']],
    ['/digest', ['每周精选', 'Weekly Picks']],
    ['/api', ['开放数据接口', 'Open Data API']],
    ['/me', ['我的学习', 'My Study']],
    ['/lab', ['AI 实验室', 'AI Lab']],
    ['/learn', ['研习台', 'Study Desk']],
    ['/code', ['开源代码台', 'Code Desk']],
    ['/workbench', ['计算工作台', 'Workbench']],
    ['/paper', ['论文工坊', 'Paper Studio']],
    ['/extract', ['文献信息抽取', 'Literature Extractor']],
    ['/shelf', ['书架', 'Bookshelf']],
    ['/review', ['复习卡片', 'Flashcards']],
    ['/pet', ['小宠物', 'Pets']],
    ['/manual', ['讲解手册', 'Handbook']],
    ['/atlas', ['数据库', 'Databases']],
    ['/radar', ['预印本雷达', 'Preprint Radar']],
    ['/hub', ['论文与社区', 'Papers & Community']],
    ['/pro', ['Pro 页面', 'MolAstria Pro']],
  ];
  const nextSection = (url) => {
    if (!url) return null;
    try {
      const path = new URL(url, location.origin).pathname;
      if (path === '/' || path === '/index.html') return ['首页', 'Home'];
      for (const [prefix, pair] of NEXT_LABELS) {
        if (path === prefix || path.startsWith(`${prefix}/`)) return pair;
      }
      return ['刚才浏览的页面', 'the page you came from'];
    } catch { return null; }
  };
  const nextLabel = nextSection(nextUrl);
  const CARD_ANCHOR_LABELS = {
    'sync-card': ['云同步', 'Cloud sync'],
    'digest-card': ['每周精选', 'Weekly Picks'],
    'keys-card': ['API key', 'API keys'],
  };
  const ALLOWED_SECTION_HASHES = new Set([
    ...Object.keys(CARD_ANCHOR_LABELS),
    'quota-card',
    'team-card',
    'growth-card',
    'admin-card',
    'misses-card',
    'redeem-card',
    'lapsed-card',
    'manage',
  ]);
  const safeSectionHash = (raw) => {
    const s = String(raw || '').trim();
    if (!s) return '';
    let id = s.startsWith('#') ? s.slice(1) : s;
    try { id = decodeURIComponent(id); } catch { return ''; }
    return ALLOWED_SECTION_HASHES.has(id) ? `#${id}` : '';
  };
  const cardAnchorLabel = () => {
    const hash = safeSectionHash(location.hash);
    return hash ? (CARD_ANCHOR_LABELS[hash.slice(1)] || null) : null;
  };
  const date = (s) => new Date(s * 1000).toLocaleDateString(en() ? 'en-CA' : 'zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
  let account = null, pendingEmail = '', pendingCard = '', cardsLoaded = false, missesLoaded = false, growthLoaded = false, fresh = new Set(), digestState = null, digestAsked = false, keysAsked = false, keyRows = null, keyUse = null, savedTabHash = '';

  const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  // Pro that comes from a VIP card or the admin grant rather than a Stripe subscription
  const gifted = (a) => !!a.grant && a.role === 'pro' && !a.cycle;
  function paintLoginContext() {
    const onLogin = !$('acct-login').hidden && $('card-field').hidden;
    const onVip = !$('acct-login').hidden && !$('card-field').hidden;
    const onProMain = !$('acct-main').hidden && !!account?.pro;
    const eyebrow = $('acct-eyebrow');
    if (eyebrow) eyebrow.textContent = (onVip || onProMain) ? 'MOLASTRIA PRO' : 'MOLASTRIA';
    const nextEl = $('login-next'), freeEl = $('login-free');
    const anchorLabel = !nextLabel ? cardAnchorLabel() : null;
    if (nextEl) {
      const showNext = onLogin && !!(nextLabel || anchorLabel);
      nextEl.hidden = !showNext;
      if (onLogin && nextLabel) {
        nextEl.textContent = L(`登录完成后会返回「${nextLabel[0]}」。`, `After signing in, you’ll return to ${nextLabel[1]}.`);
      } else if (onLogin && anchorLabel) {
        nextEl.textContent = L(`登录完成后会直接跳到「${anchorLabel[0]}」。`, `After signing in, this page will jump to ${anchorLabel[1]}.`);
      }
    }
    if (freeEl) {
      freeEl.hidden = !onLogin;
      if (onLogin) {
        freeEl.textContent = L(
          '站内内容全部免费，不需要开通 Pro；免费账号包含云同步、每周精选邮件、计算 API key 和讨论室发言。',
          'All content is free with no Pro plan required. A free account includes cloud sync, Weekly Picks email, compute API keys, and chat posting.'
        );
      }
    }
  }
  const show = (which) => {
    ['acct-off', 'acct-login', 'acct-main'].forEach((id) => { $(id).hidden = id !== which; });
    paintLoginContext();
  };
  const say = (el, text, tone = '') => { el.textContent = text; el.className = `co-msg ${tone}`; };
  const failField = (inputEl, msgEl, text) => {
    say(msgEl, text, 'err');
    if (MW?.bindFieldError) MW.bindFieldError(inputEl, msgEl, text, { focus: true });
    else inputEl?.focus();
  };

  function planLine(a) {
    if (a.role === 'free') return T('免费账号');
    if (gifted(a)) {
      if (a.grant.source === 'admin') return T('站长 · 永久 Pro');
      return a.grant.expires ? T(`VIP 卡 · ${date(a.grant.expires)} 到期`) : T('VIP 卡 · 永久有效');
    }
    const head = a.role === 'member' ? T(`由 ${a.owner} 的课题组版提供`)
      : a.role === 'owner' ? T(`课题组版 · ${a.seats} 席位`)
      : T(a.cycle === 'month' ? 'Pro · 月付' : 'Pro · 年付');
    const when = a.renews ? date(a.renews) : '';
    const tail = a.status === 'past_due' ? T('续费扣款失败，请在订阅管理里更新付款方式')
      : a.status === 'canceling' ? T(`已取消续费，${when} 到期`)
      : a.status === 'trialing' ? T(`试用中，${when} 开始扣费`)
      : when ? T(`${when} 自动续费`) : '';
    return [head, tail].filter(Boolean).join(' · ');
  }

  function paint(a) {
    if (!a) return;
    account = a;
    show('acct-main');
    $('acct-email').textContent = a.email;
    const badge = $('plan-badge');
    const kind = gifted(a) ? (a.grant.source === 'admin' ? 'admin' : 'vip') : a.role;
    badge.textContent = T({ pro: 'Pro', owner: '课题组', member: '课题组成员', free: '免费', vip: 'VIP', admin: '站长' }[kind] || 'Pro');
    badge.dataset.role = kind;
    $('plan-line').textContent = planLine(a);
    $('plan-line').classList.toggle('warn', a.status === 'past_due');

    // Members manage nothing; owners and Pro buyers go to Stripe's customer portal.
    const portal = a.role !== 'member' && a.role !== 'free' && !gifted(a) && PAY.portalUrl;
    $('manage').hidden = a.role === 'member' || a.role === 'free' || gifted(a);
    $('manage-link').hidden = !portal;
    $('manage-text').hidden = !!portal;
    if (portal) { const u = new URL(PAY.portalUrl); u.searchParams.set('prefilled_email', a.email); $('manage-link').href = u.href; }

    // Pro counts AI by the month; a free account has a small allowance over 24 hours (none when the service turns it off).
    const daily = a.usage?.period === 'day';
    $('quota-card').hidden = !a.pro && !(daily && a.usage.limit > 0);
    $('lapsed-card').hidden = a.pro;
    if (!$('quota-card').hidden) {
      const { asks, limit } = a.usage;
      $('quota-used').textContent = asks;
      $('quota-limit').textContent = limit;
      $('quota-reset').textContent = daily ? T('免费账号 · 从当天第一次提问起 24 小时后重置') : T('每月 1 日重置');
      const share = limit ? Math.min(1, asks / limit) : 1;
      $('quota-bar').style.width = `${(share * 100).toFixed(1)}%`;
      const meter = $('quota-meter');
      meter.setAttribute('aria-valuemax', String(limit));
      meter.setAttribute('aria-valuenow', String(asks));
      meter.dataset.level = share >= 1 ? 'out' : share >= 0.85 ? 'low' : '';
    }

    // A card can be redeemed by a free account, or to extend a card that runs out.
    $('redeem-card').hidden = !(a.role === 'free' || (gifted(a) && a.grant.source === 'card' && a.grant.expires));
    $('admin-card').hidden = !a.admin;
    $('digest-card').hidden = false; // free for every account
    $('digest-build').hidden = !a.admin;
    if (!digestAsked) { digestAsked = true; loadDigest(); }
    if (!keysAsked) { keysAsked = true; loadKeys(); }
    if (a.admin && !cardsLoaded) { cardsLoaded = true; loadCards(); }
    $('misses-card').hidden = !a.admin;
    if (a.admin && !missesLoaded) { missesLoaded = true; loadMisses(); }
    $('growth-card').hidden = !a.admin;
    if (a.admin && !growthLoaded) { growthLoaded = true; loadGrowth(); }

    $('team-card').hidden = a.role !== 'owner';
    if (a.role === 'owner') {
      const members = a.members || [];
      const free = Math.max(0, a.seats - 1 - members.length);
      $('team-line').textContent = T(`已用 ${members.length + 1} / ${a.seats} 个席位（含你自己），每位成员每月 ${a.usage.limit} 次 AI 托管额度。成员用自己的邮箱在本页登录。`);
      $('member-list').innerHTML = members.length
        ? members.map((m) => `<li><span>${m.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</span><button type="button" class="acct-remove" data-member="${m.replace(/"/g, '&quot;')}">${T('移除')}</button></li>`).join('')
        : `<li class="acct-empty">${T('还没有添加成员。')}</li>`;
      $('member-form').hidden = free === 0;
    }
  }

  // ── sign-in ────────────────────────────────────────────────────────────
  const form = $('login-form'), msg = $('login-msg'), btn = $('login-btn');
  // Sign in with Google: shown once the account service says it is set up; not in the desktop app (the way back from Google
  // lands in a browser, not in the app) and not while a VIP card is being entered (that needs the emailed code).
  const desktop = !!(window.__MOLASTRIA_DESKTOP__ || window.__TAURI__ || window.__TAURI_INTERNALS__);
  let googleReady = false;
  const googleBox = () => {
    const off = !googleReady || desktop || !$('card-field').hidden;
    $('google-box').hidden = off;
    if ($('card-field').hidden) $('login-h').textContent = off ? L('用邮箱登录', 'Sign in with email') : L('登录', 'Sign in');
  };
  const GOOGLE_HASH_RESTORE = 'molastria-account-google-hash';
  const GOOGLE_HASH_TTL_MS = 10 * 60 * 1000;
  function savePendingGoogleHash() {
    const hash = safeSectionHash(location.hash);
    try {
      if (hash) sessionStorage.setItem(GOOGLE_HASH_RESTORE, JSON.stringify({ hash, at: Date.now() }));
      else sessionStorage.removeItem(GOOGLE_HASH_RESTORE);
    } catch {}
  }
  function takePendingGoogleHash() {
    let raw = null;
    try {
      raw = sessionStorage.getItem(GOOGLE_HASH_RESTORE);
      sessionStorage.removeItem(GOOGLE_HASH_RESTORE);
    } catch { return ''; }
    if (!raw) return '';
    let snap = null;
    try { snap = JSON.parse(raw); } catch { return ''; }
    if (!snap || typeof snap !== 'object') return '';
    const hash = safeSectionHash(snap.hash);
    const at = typeof snap.at === 'number' ? snap.at : NaN;
    const age = Date.now() - at;
    if (!hash || !Number.isFinite(at) || age < -60_000 || age > GOOGLE_HASH_TTL_MS) return '';
    return hash;
  }
  $('google-btn').addEventListener('click', (e) => {
    e.preventDefault();
    savePendingGoogleHash();
    $('google-btn').setAttribute('aria-disabled', 'true');
    location.href = A.googleUrl(location.href.split('#')[0]);
  });
  const GOOGLE_ERRORS = {
    off: '用 Google 登录还没有开通，请先用邮箱验证码登录。',
    denied: '已取消用 Google 登录。',
    state: 'Google 登录没有完成（可能超过了 10 分钟，或者换了浏览器），请再试一次。',
    unverified: '这个 Google 账号的邮箱还没有验证，请改用邮箱验证码登录。',
    busy: '登录尝试太频繁，请稍后再试。',
    failed: 'Google 登录失败，请再试一次，或者改用邮箱验证码登录。'
  };
  /** Back from Google: '#google=<handoff>' signs in, '#google-error=<code>' says why not. → a promise when it signed in. */
  function googleReturn() {
    const m = /^#google(-error)?=([A-Za-z0-9_-]+)$/.exec(location.hash);
    if (!m) return null;
    const restoredHash = takePendingGoogleHash();
    history.replaceState(null, '', location.pathname + location.search + restoredHash); // the code is used once; keep it out of history
    if (m[1]) { show('acct-login'); say(msg, T(GOOGLE_ERRORS[m[2]] || GOOGLE_ERRORS.failed), 'err'); return null; }
    show('acct-login');
    say(msg, T('正在用 Google 登录…'), '');
    return A.googleFinish(m[2]).then((a) => { say(msg, ''); if (nextUrl) { location.replace(nextUrl); return; } paint(a); }).catch((err) => { show('acct-login'); say(msg, err.message, 'err'); });
  }
  function paintLoginTabs() {
    const tabs = $('login-tabs');
    if (tabs) tabs.setAttribute('aria-label', L('账号登录方式', 'Account sign-in method'));
    const signInTab = $('tab-signin'), vipTab = $('tab-vip');
    if (signInTab) signInTab.textContent = L('登录', 'Sign in');
    if (vipTab) vipTab.textContent = L('VIP 卡', 'VIP card');
    const sub = $('login-sub');
    if (sub) sub.textContent = L('填你的邮箱和 VIP 卡号，我们会发一个 6 位验证码；验证通过后 Pro 立即生效。', 'Enter your email and VIP card number, we will send a 6-digit verification code; after verification, Pro takes effect immediately.');
  }
  function syncVipHash(on) {
    const isVip = (() => { try { return decodeURIComponent(location.hash.slice(1)) === 'vip'; } catch { return false; } })();
    if (on && !isVip) {
      const curSection = safeSectionHash(location.hash);
      if (curSection) savedTabHash = curSection;
      history.replaceState(null, '', location.pathname + location.search + '#vip');
    } else if (!on && isVip) {
      const restore = savedTabHash;
      savedTabHash = '';
      history.replaceState(null, '', location.pathname + location.search + restore);
    }
  }
  function cardMode(on, { syncHash = true, clearMsg = true } = {}) {
    MW?.clearFieldErrors(form);
    const active = !!on;
    const signInTab = $('tab-signin'), vipTab = $('tab-vip');
    $('card-field').hidden = !active;
    $('login-sub').hidden = !active;
    signInTab.setAttribute('aria-selected', String(!active));
    signInTab.tabIndex = active ? -1 : 0;
    vipTab.setAttribute('aria-selected', String(active));
    vipTab.tabIndex = active ? 0 : -1;
    $('login-panel')?.setAttribute('aria-labelledby', active ? 'tab-vip' : 'tab-signin');
    if (clearMsg) say(msg, '');
    if (active) $('login-h').textContent = L('用 VIP 卡开通 Pro', 'Activate Pro with VIP card');
    if (syncHash) syncVipHash(active);
    googleBox();
    paintLoginContext();
  }
  $('tab-signin').addEventListener('click', () => { if (!pendingEmail) cardMode(false); });
  $('tab-vip').addEventListener('click', () => { if (!pendingEmail) cardMode(true); });
  $('login-tabs').addEventListener('keydown', (e) => {
    if (pendingEmail) return;
    const tabs = [$('tab-signin'), $('tab-vip')];
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    cardMode(next === 1);
    tabs[next].focus();
  });
  const OTP_RESTORE = 'molastria-account-otp-restore';
  const OTP_TTL_MS = 10 * 60 * 1000;
  const otpSentMsg = (card) => (card
    ? T('验证码已发到你的邮箱，填进来后 VIP 卡立即生效。没收到请看看垃圾邮件。')
    : T('验证码会在一分钟内送达，没收到请看看垃圾邮件。'));
  function savePendingOtp() {
    if (!pendingEmail) return;
    try {
      sessionStorage.setItem(OTP_RESTORE, JSON.stringify({
        email: pendingEmail,
        card: pendingCard,
        code: $('login-code').value,
        at: Date.now()
      }));
    } catch {}
  }
  function takePendingOtp() {
    let raw = null;
    try {
      raw = sessionStorage.getItem(OTP_RESTORE);
      sessionStorage.removeItem(OTP_RESTORE);
    } catch { return null; }
    if (!raw) return null;
    let snap = null;
    try { snap = JSON.parse(raw); } catch { return null; }
    if (!snap || typeof snap !== 'object') return null;
    const email = typeof snap.email === 'string' ? snap.email.trim() : '';
    const card = typeof snap.card === 'string' ? snap.card.trim() : '';
    const code = typeof snap.code === 'string' ? snap.code : '';
    const at = typeof snap.at === 'number' ? snap.at : NaN;
    const age = Date.now() - at;
    if (!email || !Number.isFinite(at) || age < -60_000 || age > OTP_TTL_MS) return null;
    return { email, card, code };
  }
  document.addEventListener('molastria:lang-switch', savePendingOtp);
  function codeStep(on) {
    MW?.clearFieldErrors(form);
    $('code-field').hidden = !on;
    $('login-card').readOnly = on;
    $('login-back').hidden = !on;
    $('login-email').readOnly = on;
    $('tab-signin').disabled = on;
    $('tab-vip').disabled = on;
    btn.textContent = T(on ? '登录' : '发送验证码');
    if (!on) { pendingEmail = ''; pendingCard = ''; $('login-code').value = ''; }
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    MW?.clearFieldErrors(form);
    btn.disabled = true;
    try {
      if (!pendingEmail) {
        const email = $('login-email').value.trim();
        if (!EMAIL.test(email)) { failField($('login-email'), msg, T('邮箱格式不对。')); return; }
        const card = $('card-field').hidden ? '' : $('login-card').value.trim();
        if (!$('card-field').hidden && !card) { failField($('login-card'), msg, T('请填写 VIP 卡号。')); return; }
        const r = await A.start(email, card);
        pendingEmail = email;
        pendingCard = card;
        codeStep(true);
        say(msg, otpSentMsg(card), 'ok');
        if (r.devCode) $('login-code').value = r.devCode; // local test server only
        $('login-code').focus();
      } else {
        const code = $('login-code').value.replace(/\D/g, '');
        if (code.length !== 6) { failField($('login-code'), msg, T('请输入邮件里的 6 位验证码。')); return; }
        const viaCard = !!pendingCard;
        const a = await A.verify(pendingEmail, code);
        if (nextUrl && !viaCard) { location.replace(nextUrl); return; }
        paint(a);
        codeStep(false);
        say(msg, '');
        if (viaCard) { cardMode(false); $('login-card').value = ''; say($('redeem-msg'), T('VIP 卡兑换成功，Pro 已开通。'), 'ok'); }
      }
    } catch (err) {
      failField(pendingEmail ? $('login-code') : $('login-email'), msg, err.message);
    } finally {
      btn.disabled = false;
    }
  });
  $('login-back').addEventListener('click', () => { codeStep(false); say(msg, ''); $('login-email').focus(); });

  // ── signed in ─────────────────────────────────────────────────────────
  $('open-ai').addEventListener('click', () => window.ChemHub?.loadAI().then((ai) => ai.openDrawer({ provider: 'hosted' })).catch((e) => alert(e.message)));
  document.addEventListener('molastria:account', (e) => { if (account && e.detail) paint(e.detail); }); // e.g. quota used in the AI drawer
  $('signout').addEventListener('click', async () => {
    await A.signOut();
    account = null;
    digestState = null;
    digestAsked = false;
    keysAsked = false;
    keyRows = null;
    keyUse = null;
    $('key-usage').hidden = true;
    $('key-jobs').innerHTML = '';
    $('key-new').hidden = true;
    $('key-value').textContent = '';
    $('key-list').innerHTML = '';
    show('acct-login');
    say(msg, T('已退出登录。'), 'ok');
  });
  const mmsg = $('member-msg');
  $('member-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    MW?.clearFieldErrors($('member-form'));
    const email = $('member-email').value.trim();
    if (!EMAIL.test(email)) { failField($('member-email'), mmsg, T('邮箱格式不对。')); return; }
    try {
      paint(await A.addMember(email));
      $('member-email').value = '';
      say(mmsg, T(`已添加 ${email}，我们给 TA 发了一封邀请邮件。`), 'ok');
    } catch (err) { failField($('member-email'), mmsg, err.message); }
  });
  $('member-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-member]');
    if (!b) return;
    const email = b.dataset.member;
    if (!confirm(T(`移除 ${email}？TA 将立即失去 Pro 权益。`))) return;
    try { paint(await A.removeMember(email)); say(mmsg, T(`已移除 ${email}。`), 'ok'); } catch (err) { say(mmsg, err.message, 'err'); }
  });

  // ── weekly picks ──────────────────────────────────────────────────────
  const dmsg = $('digest-msg');
  function renderDigest() {
    const { digest: d, subscribed } = digestState;
    $('digest-toggle').textContent = T(subscribed ? '退订邮件' : '订阅邮件');
    $('digest-toggle').className = subscribed ? 'btn' : 'btn primary';
    $('digest-mail').hidden = !d;
    $('digest-empty').hidden = !!d;
    $('digest-body').hidden = !d;
    if (!d) return;
    $('digest-week').textContent = T(`${d.week} 这一期`);
    $('digest-overview').textContent = (en() ? d.overview_en : d.overview_zh) || '';
    $('digest-list').innerHTML = d.items.map((it) => {
      const why = (en() ? it.why_en : it.why_zh) || '';
      const meta = [it.source, it.date, it.authors].filter(Boolean).join(' · ');
      return `<li><a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.title)}</a><small>${esc(meta)}</small>${why ? `<p>${esc(why)}</p>` : ''}</li>`;
    }).join('');
  }
  function loadDigest() { A.digest().then((r) => { digestState = r; renderDigest(); }).catch((err) => say(dmsg, err.message, 'err')); }
  $('digest-toggle').addEventListener('click', async () => {
    try {
      const r = await A.digestSubscribe(!digestState.subscribed);
      digestState.subscribed = r.subscribed;
      renderDigest();
      say(dmsg, r.subscribed ? T(`已订阅，每周一发到 ${account.email}。如果本周这一期已经生成，15 分钟内也会寄出。`) : T('已退订邮件，这里仍然可以看。'), 'ok');
    } catch (err) { say(dmsg, err.message, 'err'); }
  });
  $('digest-mail').addEventListener('click', async () => {
    try { await A.digestSendMe(); say(dmsg, T(`已发到 ${account.email}，没看到的话看看垃圾邮件。`), 'ok'); } catch (err) { say(dmsg, err.message, 'err'); }
  });
  $('digest-build').addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    say(dmsg, T('正在生成，大约需要一分钟……'));
    try { digestState.digest = (await A.digestBuild()).digest; renderDigest(); say(dmsg, T('本期已重新生成。'), 'ok'); }
    catch (err) { say(dmsg, err.message, 'err'); }
    finally { $('digest-build').disabled = false; }
  });

  // ── API keys ──────────────────────────────────────────────────────────
  const kmsg = $('key-msg');
  // The names of the calculations, as on the online models page and in the API documentation.
  const JOB_NAME = { sp: '单点能与受力', opt: '几何优化', freq: '振动频率与热化学', conf: '构象搜索', scan: '二面角扫描', md: '分子动力学', rxn: '反应能', ipea: '电离能与电子亲和能', spin: '自旋态能隙', bde: '键解离能', pa: '质子亲和能与去质子化能' };
  const clock = (s) => new Date(s * 1000).toLocaleString(en() ? 'en-CA' : 'zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  /** `r` is what /keys answers: the keys, and (from a service that has it) today's usage and the latest jobs sent with a key. */
  function renderKeys(r) {
    const list = r.keys;
    keyRows = list;
    keyUse = r.usage ? { usage: r.usage, jobs: r.jobs || [] } : null;
    $('key-list').innerHTML = list.length ? list.map((k) => {
      const used = k.last_used ? T(`最近使用 ${date(k.last_used)}`) : T('还没用过');
      const day = k.used_24h ? ` · ${esc(T(`过去 24 小时用了 ${k.used_24h} 次`))}` : '';
      return `<li><code>${esc(k.prefix)}…</code><span class="acct-cardbtns"><button type="button" class="acct-remove" data-key="${esc(k.id)}">${T('撤销')}</button></span>` +
        `<small>${k.name ? `${esc(k.name)} · ` : ''}${esc(T(`${date(k.created)} 生成`))} · ${esc(used)}${day}</small></li>`;
    }).join('') : `<li class="acct-empty">${T('还没有 API key。')}</li>`;
    $('key-usage').hidden = !keyUse;
    if (!keyUse) return;
    const u = keyUse.usage, meter = $('key-usage-meter');
    $('key-usage-line').textContent = u.used
      ? T(`已用 ${u.used} / ${u.limit} 次，网站上算的和用 key 算的加在一起；${clock(u.reset)} 重新计数。`)
      : T(`今天还没用过，每天 ${u.limit} 次，网站上算的和用 key 算的加在一起。`);
    $('key-usage-bar').style.width = `${Math.min(100, (u.used / u.limit) * 100)}%`;
    meter.setAttribute('aria-valuemax', u.limit);
    meter.setAttribute('aria-valuenow', u.used);
    meter.dataset.level = u.remaining <= 0 ? 'out' : u.remaining <= u.limit * 0.1 ? 'low' : '';
    $('key-jobs-box').hidden = !keyUse.jobs.length;
    $('key-jobs').innerHTML = keyUse.jobs.map((j) => {
      const key = j.key_prefix ? `<code translate="no">${esc(j.key_prefix)}…</code>${j.key_name ? `<small translate="no">${esc(j.key_name)}</small>` : ''}` : esc(T('已撤销的 key'));
      return `<tr><td>${esc(clock(j.created))}</td><td class="acct-jobkey">${key}</td><td><code translate="no">${esc(j.model)}</code></td>` +
        `<td>${esc(T(JOB_NAME[j.job] || j.job))}${j.cached ? ` <small>${esc(T('读缓存'))}</small>` : ''}</td><td>${Number(j.cost) || 0}</td></tr>`;
    }).join('');
  }
  function loadKeys() { A.keys().then(renderKeys).catch((err) => say(kmsg, err.message, 'err')); }
  $('key-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    MW?.clearFieldErrors($('key-form'));
    try {
      const r = await A.createKey($('key-name').value.trim());
      $('key-name').value = '';
      $('key-value').textContent = r.key;
      $('key-new').hidden = false;
      renderKeys(r);
      say(kmsg, '');
      MW?.announce(L('新的 API key 已生成，只显示这一次，请现在复制并保存好。', 'New API key generated. It is only shown once; copy and save it now.'), { politeness: 'polite' });
    } catch (err) { failField($('key-name'), kmsg, err.message); }
  });
  $('key-copy').addEventListener('click', async () => {
    const key = $('key-value').textContent;
    try { await navigator.clipboard.writeText(key); say(kmsg, T('已复制到剪贴板。'), 'ok'); }
    catch { prompt(T('复制下面的 key：'), key); }
  });
  $('key-list').addEventListener('click', async (e) => {
    const id = e.target.closest('[data-key]')?.dataset.key;
    if (!id) return;
    const k = keyRows.find((x) => x.id === id);
    if (!confirm(T(`撤销 ${k.prefix}…？用这个 key 的程序会立刻失效。`))) return;
    try {
      renderKeys(await A.revokeKey(id));
      if ($('key-value').textContent.startsWith(k.prefix)) { $('key-new').hidden = true; $('key-value').textContent = ''; }
      say(kmsg, T(`已撤销 ${k.prefix}…`), 'ok');
    } catch (err) { say(kmsg, err.message, 'err'); }
  });

  // ── VIP cards ─────────────────────────────────────────────────────────
  const rmsg = $('redeem-msg');
  $('redeem-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    MW?.clearFieldErrors($('redeem-form'));
    const code = $('redeem-code').value.trim();
    if (!code) { failField($('redeem-code'), rmsg, T('请填写 VIP 卡号。')); return; }
    try {
      paint(await A.redeemCard(code));
      $('redeem-code').value = '';
      say(rmsg, T('VIP 卡兑换成功，Pro 已开通。'), 'ok');
    } catch (err) { failField($('redeem-code'), rmsg, err.message); }
  });

  const cmsg = $('card-msg');
  const span = (days) => {
    if (days == null) return T('永久');
    const [n, zh, unit] = days % 365 === 0 ? [days / 365, '年', 'year'] : days % 30 === 0 ? [days / 30, '个月', 'month'] : [days, '天', 'day'];
    return en() ? `${n} ${unit}${n === 1 ? '' : 's'}` : `${n} ${zh}`;
  };
  const SITE = 'https://molastria.com/pro/account.html';
  const invite = (c) => en()
    ? `Here is a MolAstria VIP card (${span(c.days)} of Pro): ${c.code}\nOpen ${SITE}?card=${c.code}&lang=en, enter your email, and Pro starts as soon as you type in the code we email you.`
    : `送你一张 MolAstria VIP 卡（Pro ${span(c.days)}）：${c.code}\n打开 ${SITE}?card=${c.code} ，填你的邮箱，收到验证码填进去就开通了。`;
  let cardRows = [];
  function renderCards(list) {
    cardRows = list;
    $('card-list').innerHTML = list.length ? list.map((c) => {
      const state = c.revoked ? T('已收回') : c.redeemed_by ? T(`已兑换 · ${c.redeemed_by} · ${date(c.redeemed_at)}`) : T('未使用');
      const used = c.revoked || c.redeemed_by;
      return `<li class="${fresh.has(c.code) ? 'new' : ''}${c.revoked ? ' off' : ''}"><code>${esc(c.code)}</code>` +
        `<span class="acct-cardbtns">${used ? '' : `<button type="button" class="acct-copy" data-copy="${esc(c.code)}">${T('复制邀请')}</button>`}` +
        `${c.revoked ? '' : `<button type="button" class="acct-remove" data-revoke="${esc(c.code)}">${T('收回')}</button>`}</span>` +
        `<small>${esc(span(c.days))} · ${esc(state)}${c.note ? ` · ${esc(c.note)}` : ''}</small></li>`;
    }).join('') : `<li class="acct-empty">${T('还没有发过 VIP 卡。')}</li>`;
  }
  function loadCards() { A.cards().then((r) => renderCards(r.cards)).catch((err) => say(cmsg, err.message, 'err')); }
  $('card-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    MW?.clearFieldErrors($('card-form'));
    const rawCount = Number($('card-count').value);
    const count = Number.isFinite(rawCount) ? Math.round(rawCount) : 0;
    if (count < 1 || count > 50) { failField($('card-count'), cmsg, T('一次可以生成 1–50 张。')); return; }
    const days = $('card-days').value ? Number($('card-days').value) : null;
    try {
      const r = await A.createCards(count, days, $('card-note').value.trim());
      fresh = new Set(r.created);
      renderCards(r.cards);
      say(cmsg, T(`已生成 ${r.created.length} 张，点“复制邀请”发给朋友。`), 'ok');
    } catch (err) { failField($('card-count'), cmsg, err.message); }
  });
  $('card-list').addEventListener('click', async (e) => {
    const copy = e.target.closest('[data-copy]')?.dataset.copy;
    if (copy) {
      const c = cardRows.find((x) => x.code === copy);
      try { await navigator.clipboard.writeText(invite(c)); say(cmsg, T(`已复制 ${copy} 的邀请文字。`), 'ok'); }
      catch { prompt(T('复制下面的邀请文字：'), invite(c)); }
      return;
    }
    const code = e.target.closest('[data-revoke]')?.dataset.revoke;
    if (!code) return;
    const c = cardRows.find((x) => x.code === code);
    if (!confirm(c?.redeemed_by ? T(`收回 ${code}？${c.redeemed_by} 会立即失去这张卡带来的 Pro 时长。`) : T(`收回 ${code}？收回后这张卡不能再兑换。`))) return;
    try { renderCards((await A.revokeCard(code)).cards); say(cmsg, T(`已收回 ${code}。`), 'ok'); } catch (err) { say(cmsg, err.message, 'err'); }
  });

  // ── growth: sign-ups and what accounts use (admin) ───────────────────
  function renderGrowth(g) {
    const stat = (label, n, hint) => `<div><dt>${label}</dt><dd>${n}${hint ? `<small>${hint}</small>` : ''}</dd></div>`;
    $('growth-stats').innerHTML = [
      stat(T('账号总数'), g.total, g.before ? T(`其中上线前 ${g.before} 个`) : ''),
      stat(T('近 7 天新注册'), g.last7), stat(T('近 30 天新注册'), g.last30),
      stat(T('近 30 天登录过'), g.active30, T('一个人多台设备算一次')),
      stat(T('付费支持者'), g.paid), stat(T('VIP 卡在用'), g.vip),
      stat(T('订阅每周精选'), g.digest), stat(T('有 API key'), g.keys), stat(T('打开云同步'), g.sync)
    ].join('');
    const top = Math.max(0, ...g.days.map((d) => d.n)), max = Math.max(1, top);
    $('growth-bars').innerHTML = g.days.map((d) => `<span style="--h:${(d.n / max) * 100}%" title="${esc(d.day)}: ${d.n}"${d.n ? '' : ' class="zero"'}></span>`).join('');
    $('growth-bars').setAttribute('aria-label', T(`最近 30 天每天的新注册，共 ${g.last30} 个，最多的一天 ${top} 个`));
    $('growth-cap').textContent = T(`最近 30 天每天的新注册（${g.days[0].day} 至 ${g.days.at(-1).day}）`);
    $('growth-recent').innerHTML = g.recent.length ? g.recent.map((r) =>
      `<li><code translate="no">${esc(r.who)}</code><small>${r.exact ? esc(date(r.created)) : T(`上线前（不晚于 ${date(r.created)}）`)}</small></li>`).join('')
      : `<li class="acct-empty">${T('还没有注册的账号。')}</li>`;
  }
  // Before the account service with /admin/growth is deployed the page already ships, so a 404 is not an error.
  function loadGrowth() { A.growth().then(renderGrowth).catch((err) => say($('growth-msg'), err.status === 404 ? T('账号服务还没更新，部署之后这里会显示注册和使用的人数。') : err.message, err.status === 404 ? '' : 'err')); }

  // ── words the Network view did not know, across the site (admin) ──────
  const missMsg = $('misses-msg');
  let missRows = [];
  function renderMisses(r) {
    missRows = r.words;
    $('misses-total').textContent = r.total ? T(`共 ${r.total} 个词`) + (r.total > r.words.length ? T(`，这里列出报得最多的 ${r.words.length} 个`) : '') : '';
    $('misses-copy').disabled = $('misses-clear').disabled = !r.words.length;
    $('misses-list').innerHTML = r.words.length ? r.words.map((w) =>
      `<li><code translate="no">${esc(w.q)}</code><span class="acct-cardbtns"><button type="button" class="acct-remove" data-miss="${esc(w.q)}">${T('删掉')}</button></span>` +
      `<small>${T(`报过 ${w.n} 次 · 全文 ${w.hits} 条 · 最近 ${date(w.last)}`)}</small></li>`).join('')
      : `<li class="acct-empty">${T('还没有访客报上来的词。')}</li>`;
  }
  // Before the account service with /admin/net-misses is deployed the page already ships, so a 404 is not an error.
  function loadMisses() { A.netMisses().then(renderMisses).catch((err) => say(missMsg, err.status === 404 ? T('账号服务还没更新，部署之后这里会列出全站没找到的词。') : err.message, err.status === 404 ? '' : 'err')); }
  $('misses-list').addEventListener('click', async (e) => {
    const q = e.target.closest('[data-miss]')?.dataset.miss;
    if (!q) return;
    try { renderMisses(await A.dropNetMiss(q)); say(missMsg, T(`已删掉 ${q}。`), 'ok'); } catch (err) { say(missMsg, err.message, 'err'); }
  });
  $('misses-copy').addEventListener('click', async () => {
    const text = missRows.map((w) => `${w.q}\t${w.n}\t${w.hits}`).join('\n');
    try { await navigator.clipboard.writeText(text); say(missMsg, T('已复制：每行是词、报过的次数、全文命中数。'), 'ok'); }
    catch { prompt(T('复制下面的列表：'), text); }
  });
  $('misses-clear').addEventListener('click', async () => {
    if (!confirm(T('删掉全部报上来的词？删掉后不能恢复。'))) return;
    try { renderMisses(await A.clearNetMisses()); say(missMsg, T('已全部删掉。'), 'ok'); } catch (err) { say(missMsg, err.message, 'err'); }
  });

  // ── cloud sync (../sync/sync.js) ──────────────────────────────────────
  const smsg = $('sync-msg');
  const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1048576).toFixed(n >= 10 * 1048576 ? 0 : 1)} MB` : `${Math.max(n ? 1 : 0, Math.round(n / 1024))} KB`);
  function renderSync() {
    const S = window.MolAstriaSync, C = window.MOLASTRIA_SYNC_CORE;
    if (!S || !C) { $('sync-card').hidden = true; return; }
    $('sync-list').innerHTML = C.KEYS.map((k) => `<li>${esc(en() ? k.en : k.zh)}</li>`).join('');
    const st = S.status(), on = st.on;
    $('sync-toggle').textContent = on ? T('关闭云同步') : T('打开云同步');
    $('sync-toggle').classList.toggle('primary', !on);
    $('sync-now').hidden = !on;
    $('sync-wipe').hidden = !(st.used > 0);
    const when = st.at ? new Date(st.at).toLocaleString(en() ? 'en-CA' : 'zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
    const line = !on ? (st.used > 0 ? T(`这台设备没有打开同步。云端还存着 ${kb(st.used)}。`) : T('这台设备没有打开同步。'))
      : st.state === 'syncing' ? T('正在同步……')
      : st.state === 'pro-only' ? T('云同步现在只对 Pro 支持者开放。')
      : st.state === 'error' ? T(`上次没同步成功：${st.error || ''}`)
      : st.state === 'full' ? T(`云端空间已满，有 ${st.full?.length || 0} 份记录没传上去（本机的不受影响）。`)
      : when ? T(`上次同步：${when}。`) : T('还没有同步过。');
    $('sync-line').textContent = line;
    const meter = $('sync-meter');
    meter.hidden = !(st.limit > 0 && (on || st.used > 0));
    if (!meter.hidden) {
      $('sync-bar').style.width = `${Math.min(100, (st.used / st.limit) * 100)}%`;
      meter.setAttribute('aria-valuemax', st.limit);
      meter.setAttribute('aria-valuenow', st.used || 0);
      meter.dataset.level = st.used >= st.limit ? 'out' : st.used > st.limit * 0.9 ? 'low' : '';
      meter.title = T(`已用 ${kb(st.used || 0)} / ${kb(st.limit)}`);
      $('sync-line').textContent = `${line} ${T(`已用 ${kb(st.used || 0)} / ${kb(st.limit)}。`)}`;
    }
  }
  document.addEventListener('molastria:sync', renderSync);
  $('sync-toggle').addEventListener('click', async () => {
    const S = window.MolAstriaSync;
    if (S.on()) { S.disable(); say(smsg, T('这台设备已关闭云同步。本机和云端的记录都还在。'), 'ok'); renderSync(); return; }
    say(smsg, T('正在同步……'));
    const r = await S.enable();
    const st = S.status();
    if (!r) { say(smsg, st.error || T('同步失败，请稍后再试。'), 'err'); if (st.state === 'pro-only') S.disable(); }
    else say(smsg, r.pulled.length ? T(`已打开。从云端取回了 ${r.pulled.length} 份记录，打开相应页面时就能看到。`) : T('已打开。以后这台设备上的学习记录和收藏会自动同步。'), 'ok');
    renderSync();
  });
  $('sync-now').addEventListener('click', async () => {
    const r = await window.MolAstriaSync.now();
    const st = window.MolAstriaSync.status();
    say(smsg, r ? T(`同步好了：取回 ${r.pulled.length} 份，传上 ${r.pushed.length} 份。`) : st.error || T('同步失败，请稍后再试。'), r ? 'ok' : 'err');
  });
  $('sync-wipe').addEventListener('click', async () => {
    if (!confirm(T('删除云端的全部同步数据？本机的记录不动，这台设备的同步会关掉。'))) return;
    try { await window.MolAstriaSync.wipe(); say(smsg, T('云端副本已删除。'), 'ok'); }
    catch (err) { say(smsg, err.message, 'err'); }
    renderSync();
  });

  // Links from the header's account panel: #keys-card, #digest-card, #admin-card, #manage open that part of the page; #vip opens
  // the VIP card field on the sign-in form. The cards are drawn after the account loads, so the jump waits for paint().
  let jumped = false;
  const jump = () => {
    let id;
    try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    if (jumped || !id) return;
    if (id === 'vip') { if (!$('acct-login').hidden && !pendingEmail) { jumped = true; cardMode(true, { syncHash: false }); $('login-card').focus(); } return; }
    const el = document.getElementById(id);
    if (el && !el.hidden && el.offsetParent) { jumped = true; requestAnimationFrame(() => el.scrollIntoView({ block: 'start', behavior: 'smooth' })); }
  };
  const painted = paint;
  paint = (a) => { painted(a); renderSync(); jump(); };
  addEventListener('hashchange', () => { jumped = false; paintLoginContext(); jump(); });

  function init() {
    const pendingOtp = takePendingOtp();
    paintLoginTabs();
    // An invitation link: ?card=VIP-…
    const card = new URLSearchParams(location.search).get('card');
    if (card) { $('login-card').value = card; $('redeem-code').value = card; cardMode(true, { syncHash: false, clearMsg: false }); }
    if (!A?.enabled) { show('acct-off'); return; }
    if (!desktop) A.googleOn().then((on) => { googleReady = on; googleBox(); });
    const back = googleReturn();
    if (back) { back.then(jump); return; }
    if (!A.token()) {
      show('acct-login');
      if (pendingOtp) {
        pendingEmail = pendingOtp.email;
        pendingCard = pendingOtp.card;
        $('login-email').value = pendingEmail;
        if (pendingCard) $('login-card').value = pendingCard;
        cardMode(!!pendingCard, { syncHash: false, clearMsg: false });
        codeStep(true);
        $('login-code').value = pendingOtp.code;
        say(msg, otpSentMsg(pendingCard), 'ok');
        $('login-code').focus();
      }
      jump();
      return;
    }
    if (A.cached()) paint(A.cached()); else show('acct-main');
    A.refresh().then((a) => { $('synced').textContent = ''; if (nextUrl) { location.replace(nextUrl); return; } paint(a); }).catch((err) => {
      if (err.status === 401) { show('acct-login'); say(msg, T('登录已过期，请重新登录。'), 'err'); }
      else if (!account) { show('acct-login'); say(msg, err.message, 'err'); }
      else {
        const offlineMsg = T('暂时连不上账号服务，这里显示的是上次同步的信息。');
        $('synced').textContent = offlineMsg;
        MW?.announce(offlineMsg, { politeness: 'polite' });
      }
    });
  }
  init();
  // Re-render dates and labels when the language switches without a reload.
  document.addEventListener('chemhub:i18n', () => { if (account) paint(account); if (cardRows.length) renderCards(cardRows); if (keyRows) renderKeys({ keys: keyRows, ...(keyUse || {}) }); if (digestState) renderDigest(); renderSync(); paintLoginTabs(); if (!$('card-field').hidden) cardMode(true, { syncHash: false, clearMsg: false }); else googleBox(); btn.textContent = T(pendingEmail ? '登录' : '发送验证码'); paintLoginContext(); });
})();
