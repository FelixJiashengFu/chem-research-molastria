/* MolAstria · 账号服务（Cloudflare Worker + D1）
   内容对所有人免费（每周精选全文、在线模型），收费的是服务的量：三档额度，像 OpenAlex 的“不用 key / 免费 key / 付费”：
   匿名访客、免费账号（任何邮箱都能收验证码登录）、Pro 支持者（Stripe 订阅、课题组席位、VIP 卡、站长）。
   付款仍在 Stripe 的托管结账页完成；这个 Worker 只回答三件事：你是谁（邮箱登录）、你付过钱没有（向 Stripe 查询）、
   还剩多少 AI 托管额度（转发到 DeepSeek / Muse 并计数）。不需要 Stripe webhook。

   接口（JSON；登录后用 Authorization: Bearer <令牌>）：
     POST /auth/checkout {session_id}   付款确认页自动登录（Stripe Checkout Session 24 小时内有效）
     POST /auth/start {email, lang, card?}  给任何邮箱发 6 位验证码（没付费也能登录，就是免费账号）；
                                        带上未使用的 VIP 卡时，验证通过后卡才算兑换
     POST /auth/verify {email, code}    用验证码换登录令牌
     GET  /auth/google                  {on}：用 Google 登录开通了没有（要 GOOGLE_CLIENT_ID 和 secret GOOGLE_CLIENT_SECRET）
     GET  /auth/google/start?back=&lang=   页面跳到这里，再跳到 Google；回来是 GET /auth/google/callback，最后回到 back（只能是允许的网站），
                                        地址 # 后面带一次性交接码 google=…，出错时是 google-error=off|denied|state|failed|unverified|busy
     POST /auth/google/finish {handoff} 用交接码换登录令牌（两分钟内、只能用一次）；账号按 Google 确认过的邮箱认，和验证码登录是同一个账号
     POST /auth/signout                 退出这台设备
     GET  /me                           订阅、额度、课题组成员，owns 是单独买断的专区（现在只有 v1）
     GET  /premium/<专区>?part=&lang=   买断专区的正文（现在只有 v1：锁区 /vault/，一次性 ¥199，Pro 不包含）。正文不在公开仓库里，
                                        存在 D1 的 premium 表（tools/premium-pack.mjs 生成 SQL）；没买的回答 402，code 是 need_purchase
     POST /premium/restore              已登录：向 Stripe 重新核对这个邮箱买过哪些专区（换设备、确认页没打开时用），每小时 6 次
     POST /team/members {email}         课题组购买者添加成员；DELETE 同一路径移除
     POST /cards/redeem {code}          已登录时兑换 VIP 卡
     GET  /keys                         自己的 API key（只有前缀，没有原文）、今天的用量和最近通过 key 提交的计算；POST {name} 生成一个，原文只在这次返回；DELETE {id} 撤销
     GET  /sync?since=<版本>            云同步：每份存档的版本、云端的空间，以及版本比 since 新的存档原文
     POST /sync {items:[{key, base, body}]}  传上改过的存档；base 是这台设备上次看到的版本，对不上的放进 conflicts 退回去合并
     DELETE /sync                       删掉云端的全部存档
     GET  /chat/ws                      讨论室的 WebSocket（deploy/chat.js，由 Durable Object ChatHub 接手）：谁都能连上看，发言要登录；
                                        浏览器的 WebSocket 带不了 Authorization，登录令牌放在子协议里：['molastria-chat', 't.<令牌>']
     GET  /chat/summary                 讨论室的在线人数、房间和最新几条消息，给首页的卡片，公开，缓存 30 秒
     POST /net/miss {q, hits}           网状查询里术语表认不出的词，访客的浏览器新记下一个时匿名报一次，不需要登录；
                                        只存词、次数和全文命中数，不存 IP、账号、来源（规则和 public/hub/net-misses.js 一样）
     POST /web/search {q}               联网网页搜索（Brave Search），只给 Pro 支持者：每人每天 WEB_DAILY_PRO 次，全站每 30 天 WEB_MONTHLY_ALL 次；
                                        需要 secret BRAVE_SEARCH_KEY，没有时回答 503（网站就不显示网页结果）
     GET  /admin/net-misses             站长：全站没找到的词，按次数排；DELETE {term} 删一个，DELETE {all: true} 全部删掉
     GET  /admin/cards                  站长：已发出的 VIP 卡；POST {count, days, note} 生成；DELETE {code} 收回
     POST /ai/chat                      与 deploy/ai-proxy-worker.js 相同的请求体，需登录：免费账号每天 FREE_DAILY_ASKS 次，Pro 每月 MONTHLY_ASKS 次
     GET  /digest/preview               每周精选的完整一期（概览、全部论文和点评），公开
     GET  /digest/latest                每周精选全文和订阅状态，需登录
     POST /digest/subscribe {lang}      订阅邮件，需登录（免费账号也可以）；DELETE 同一路径退订
     POST /digest/send-me               把最新一期发到自己的邮箱，需登录，每天 3 次
     POST /admin/digest/build           站长：重新生成本周精选
     GET、POST /digest/unsubscribe?t=   邮件里的退订链接，不需要登录
   给程序用的计算接口（/v1，用 Authorization: Bearer mola_… 的 API key，不查来源网站；报错同时带英文和中文）：
     GET  /v1                           说明和文档地址，不用 key
     GET  /v1/status                    GPU 最近一次探测是否在线、最近 7 天的在线率，不用 key
     GET  /v1/me                        这个 key 的档位和今天的次数
     GET  /v1/models                    可用的模型、每种计算花几次、GPU 在不在线
     POST /v1/jobs                      提交一个计算（和网站的 /uma/jobs 同一个队列、同一份每天次数；ASL 许可的 MACE 模型不提供）
     GET  /v1/jobs/<id>                 查询进度和结果
   定时任务见 wrangler.toml 的 [triggers]：周一生成每周精选，每 15 分钟发一小批邮件（deploy/digest.js），同一次里探测一下站长的 GPU 在不在线，
   讨论室有举报没处理时给站长发一封提醒（每 12 小时最多一封）。

   赠送的 Pro：grants 表里 source = admin 的是站长本人（永久 Pro，可以发 VIP 卡），这一行用 wrangler d1 execute
   手动写入（见 PAYMENTS.md），不经过任何接口；兑换了 VIP 卡的人直接按 cards 表里的兑换记录算有效期。

   部署步骤见 PAYMENTS.md 第 4 节；本地测试：deno run -A tools/account-test.ts */

import { forward, list, reply } from './ai-proxy-worker.js';
import { buildDigest, digestMail, LATEST_DIGEST_SQL, latestDigest, mailFor, parseDigestRow, previewOf, sendPending, unsubscribe } from './digest.js';
import { chatCron, chatRevoke, chatRoute } from './chat.js';
// The discussion rooms' Durable Object (wrangler.toml binds it as env.CHAT); Cloudflare looks for the class on this module.
export { ChatHub } from './chat.js';

const DEFAULT_ORIGINS = 'https://molastria.com,https://www.molastria.com,tauri://localhost,http://tauri.localhost,https://tauri.localhost';
const ACTIVE = ['active', 'trialing', 'past_due'];
const RECHECK = 6 * 3600;          // re-read a subscription from Stripe after this many seconds
const SESSION_DAYS = 90;
const MAX_SESSIONS = 5;            // devices signed in at once per email; the oldest is signed out
const CODE_MINUTES = 10;
// Hosted AI is counted in answers, so a request that can cost more counts for more. A normal cited answer fits in one unit.
const UNIT_CHARS = 12000, UNIT_TOKENS = 4096;  // one answer: this much input, this much output allowed
const AUX_CHARS = 2000, AUX_TOKENS = 400;      // a short call (search keywords, connection test) must fit both
const MAX_INPUT_CHARS = 48000;
// Photos in hosted AI (the AI panel and the Study Desk): at most 4 per request, each a base64 JPEG/PNG/WebP/GIF data
// URL the page has already shrunk (public/ai/ai.js readImage keeps one under ~600 000 characters). One photo counts
// like IMAGE_CHARS characters of text: DeepSeek bills an image as at most ~1 000 tokens (api-docs.deepseek.com/guides/vision).
const MAX_IMAGES = 4, MAX_IMAGE_CHARS = 900_000, IMAGE_CHARS = 3000, AI_MAX_BODY = 3_000_000;
const IMAGE_URL = /^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
/** Hosted-AI messages, checked and rebuilt: text, or (user turns only) text and image parts. → {messages, chars, images} */
function hostedMessages(messages) {
  let chars = 0, images = 0;
  const out = messages.map((m) => {
    const role = ['system', 'user', 'assistant'].includes(m?.role) ? m.role : null;
    if (!role) throw fail(400, '消息格式不对');
    if (typeof m.content === 'string') { chars += m.content.length; return { role, content: m.content }; }
    if (!Array.isArray(m.content) || role !== 'user') throw fail(400, '托管额度只支持文字内容');
    const parts = m.content.map((p) => {
      if (p?.type === 'text' && typeof p.text === 'string') { chars += p.text.length; return { type: 'text', text: p.text }; }
      const url = p?.type === 'image_url' ? String(p.image_url?.url || '') : '';
      if (!url) throw fail(400, '托管额度只支持文字和图片');
      if (url.length > MAX_IMAGE_CHARS) throw fail(413, '图片太大，换一张小一点的再试');
      if (!IMAGE_URL.test(url)) throw fail(400, '图片要是 JPEG、PNG、WebP 或 GIF');
      images++;
      return { type: 'image_url', image_url: { url } };
    });
    return { role, content: parts };
  });
  if (images > MAX_IMAGES) throw fail(413, `一次最多附 ${MAX_IMAGES} 张图`);
  return { messages: out, chars: chars + images * IMAGE_CHARS, images };
}
/** Hosted models that read images (env HOSTED_VISION_MODELS, default deepseek-flash). */
const visionModels = (env) => (list(env.HOSTED_VISION_MODELS).length ? list(env.HOSTED_VISION_MODELS) : ['deepseek-flash']);

const now = () => Math.floor(Date.now() / 1000);
const monthKey = () => new Date().toISOString().slice(0, 7);
const quota = (env) => Number(env.MONTHLY_ASKS || 300);
// Free accounts: a small daily allowance of hosted answers (0 turns it off), counted in the throttle table over 24 hours.
const freeQuota = (env) => Math.max(0, Number(env.FREE_DAILY_ASKS ?? 5) || 0);
const hostedModels = (env) => (list(env.HOSTED_MODELS).length ? list(env.HOSTED_MODELS) : ['deepseek-flash']);
/** How many answers one call to this model counts as: "deepseek-v4-pro:3,other-model:2". */
const modelWeight = (env, model) => Number(list(env.HOSTED_MODEL_WEIGHTS ?? 'deepseek-v4-pro:3').map((w) => w.split(':')).find(([m]) => m === model)?.[1]) || 1;
const normEmail = (v) => {
  const e = String(v || '').trim().toLowerCase();
  return e.length <= 254 && /^[^\s@"\\\x00-\x1f\x7f]+@[^\s@"\\\x00-\x1f\x7f]+\.[^\s@"\\\x00-\x1f\x7f]+$/.test(e) ? e : '';
};
// `en` is the same message in English and `code` a word a program can branch on: the compute API (/v1) answers with all three;
// the site shows the Chinese and translates it itself.
const fail = (status, message, en, code, headers) => Object.assign(new Error(message), { status, en, code, headers });

function json(data, headers, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** A uniform 6-digit code: draws at or above the largest multiple of 10^6 below 2^32 are thrown away, so no code is likelier. */
function sixDigits() {
  const limit = 2 ** 32 - (2 ** 32 % 1e6);
  let n;
  do n = crypto.getRandomValues(new Uint32Array(1))[0]; while (n >= limit);
  return String(n % 1e6).padStart(6, '0');
}
function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// ── rate limits ─────────────────────────────────────────────────────────
/** Prepared statement that adds `cost` uses to this window's count and returns `{ n, reset }`. */
function bumpStmt(env, key, seconds, cost = 1, t = now(), db = env.DB) {
  return db.prepare(
    'INSERT INTO throttle (key, n, reset) VALUES (?1, ?4, ?2) ON CONFLICT(key) DO UPDATE SET n = CASE WHEN reset < ?3 THEN ?4 ELSE n + ?4 END, reset = CASE WHEN reset < ?3 THEN ?2 ELSE reset END RETURNING n, reset'
  ).bind(key, t + seconds, t, cost);
}
/** Adds `cost` uses to this window's count and returns `{ n, reset }`. */
async function bumpWindow(env, key, seconds, cost = 1) {
  return await bumpStmt(env, key, seconds, cost).first();
}
/** Adds `cost` uses to this window's count and returns the new count. */
async function bump(env, key, seconds, cost = 1) {
  return (await bumpWindow(env, key, seconds, cost)).n;
}
async function allow(env, key, limit, seconds) { return (await bump(env, key, seconds)) <= limit; }
function refundStmt(env, key, cost = 1) {
  return env.DB.prepare('UPDATE throttle SET n = MAX(n - ?2, 0) WHERE key = ?1').bind(key, cost);
}
async function refund(env, key, cost = 1) { // give back the uses counted by allow() / bump() for a request that was not served
  await refundStmt(env, key, cost).run().catch(() => {});
}
/** Checks multiple rate limits in one D1 batch (with optional trailing statements).
    Refunds all bumped counters if any limit fails so a rejected key does not over-charge paired buckets. */
async function allowAll(env, limits, extraStmts = [], t = now()) {
  const res = await env.DB.batch([
    ...limits.map(({ key, seconds, cost = 1 }) => bumpStmt(env, key, seconds, cost, t)),
    ...extraStmts
  ]);
  const ok = limits.every((l, i) => res[i].results[0].n <= l.limit);
  if (!ok) {
    await env.DB.batch(limits.map(({ key, cost = 1 }) => refundStmt(env, key, cost))).catch(() => {});
  }
  return { ok, extra: res.slice(limits.length) };
}

// ── Stripe (read-only restricted key: Customers, Checkout Sessions, Subscriptions) ──
async function stripe(env, path) {
  if (!env.STRIPE_KEY) throw fail(503, '账号服务还没有配置 Stripe 密钥');
  let res;
  try { res = await fetch(`https://api.stripe.com/v1/${path}`, { headers: { Authorization: `Bearer ${env.STRIPE_KEY}` } }); }
  catch { throw fail(502, '暂时连不上付款平台，请稍后再试'); }
  const j = await res.json().catch(() => ({}));
  if (res.status === 404) return null;
  if (!res.ok) throw fail(502, `付款平台返回错误（${res.status}）：${j.error?.message || ''}`.trim());
  return j;
}

const STRIPE_CONCURRENCY = 6;
async function mapLimit(items, limit, fn) {
  if (!items.length) return [];
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

/** The best live subscription for this email across every Stripe customer that uses it. */
async function planFromStripe(env, email, known) {
  const ids = new Set(known);
  const fetchSubs = (id) => stripe(env, `subscriptions?limit=20&status=all&customer=${encodeURIComponent(id)}`);
  let allSubs;
  if (!ids.size) {
    // The list filter is case-sensitive; search also finds "Name@Example.com" typed at checkout.
    const escapedEmail = String(email).replace(/[\\"]/g, '\\$&');
    const [found, searched] = await Promise.all([
      stripe(env, `customers?limit=20&email=${encodeURIComponent(email)}`),
      stripe(env, `customers/search?limit=20&query=${encodeURIComponent(`email:"${escapedEmail}"`)}`).catch(() => null)
    ]);
    for (const c of found?.data || []) ids.add(c.id);
    for (const c of searched?.data || []) {
      const ce = normEmail(c?.email);
      if (c?.id && ce && ce === email) ids.add(c.id);
    }
    allSubs = await mapLimit([...ids], STRIPE_CONCURRENCY, fetchSubs);
  } else {
    const knownIds = [...ids];
    const [found, knownSubs] = await Promise.all([
      stripe(env, `customers?limit=20&email=${encodeURIComponent(email)}`),
      mapLimit(knownIds, STRIPE_CONCURRENCY, fetchSubs)
    ]);
    const newIds = [];
    for (const c of found?.data || []) {
      if (!ids.has(c.id)) { ids.add(c.id); newIds.push(c.id); }
    }
    const extraSubs = await mapLimit(newIds, STRIPE_CONCURRENCY, fetchSubs);
    allSubs = [...knownSubs, ...extraSubs];
  }
  let best = null;
  for (const subs of allSubs) {
    for (const s of subs?.data || []) {
      if (!ACTIVE.includes(s.status)) continue;
      const item = s.items?.data?.[0] || {};
      const seats = Number(item.quantity || s.quantity || 1);
      // Pro links sell one seat; the team plan sells five or more.
      const p = {
        plan: seats >= 2 ? 'team' : 'pro', seats,
        cycle: item.price?.recurring?.interval || item.plan?.interval || '',
        renews: Number(item.current_period_end || s.current_period_end || 0),
        status: s.cancel_at_period_end ? 'canceling' : s.status
      };
      if (!best || (p.plan === 'team') > (best.plan === 'team') || ((p.plan === 'team') === (best.plan === 'team') && p.renews > best.renews)) best = p;
    }
  }
  return { ...(best || { plan: 'free', seats: 0, cycle: '', renews: 0, status: '' }), customers: [...ids] };
}

/** Refreshes a cached subscription summary from Stripe when missing, stale, expired or `fresh` is set. */
async function ensureFreshAccount(env, email, row, { fresh = false, known = [] } = {}) {
  const t = now();
  if (fresh || !row || row.checked < t - RECHECK || (row.plan !== 'free' && row.renews && row.renews < t)) {
    try {
      const p = await planFromStripe(env, email, [...new Set([...known, ...JSON.parse(row?.customers || '[]')])]);
      row = { email, plan: p.plan, seats: p.seats, cycle: p.cycle, renews: p.renews, status: p.status, customers: JSON.stringify(p.customers), checked: t };
      await env.DB.prepare(
        'INSERT INTO accounts (email, plan, seats, cycle, renews, status, customers, checked) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT(email) DO UPDATE SET plan = ?2, seats = ?3, cycle = ?4, renews = ?5, status = ?6, customers = ?7, checked = ?8'
      ).bind(row.email, row.plan, row.seats, row.cycle, row.renews, row.status, row.customers, row.checked).run();
    } catch (e) {
      if (!row) throw e; // Stripe unreachable: keep the last known plan
    }
  }
  return row;
}

/** Cached subscription summary; asks Stripe again when stale, expired or `fresh` is set. */
async function account(env, email, opts = {}) {
  const row = await env.DB.prepare('SELECT * FROM accounts WHERE email = ?1').bind(email).first();
  return ensureFreshAccount(env, email, row, opts);
}

/** Resolves a valid gift of Pro from a grants row or redeemed VIP cards.
    Cards stack in the order they were redeemed; a permanent one makes the whole gift permanent. */
function resolveGrant(row, cards, t) {
  if (row) return row;
  if (!cards.length) return null;
  if (cards.some((c) => c.days == null)) return { source: 'card', expires: null };
  const expires = cards.reduce((end, c) => Math.max(end, c.redeemed_at) + c.days * 86400, 0);
  return expires > t ? { source: 'card', expires } : null;
}

/** A gift of Pro that is still valid: a grants row (the site admin), or the VIP cards this email redeemed.
    Cards stack in the order they were redeemed; a permanent one makes the whole gift permanent. */
async function grantOf(env, email) {
  const t = now();
  const row = await env.DB.prepare('SELECT source, expires FROM grants WHERE email = ?1 AND (expires IS NULL OR expires > ?2)').bind(email, t).first();
  if (row) return row;
  const cards = (await env.DB.prepare('SELECT days, redeemed_at FROM cards WHERE redeemed_by = ?1 AND revoked = 0 ORDER BY redeemed_at, code').bind(email).all()).results;
  return resolveGrant(null, cards, t);
}

/** The four entitlement queries for an account, bound either directly or via a token primary-key subquery. */
function accessStmts(env, emailExpr, args, t) {
  const tIdx = args.length + 1;
  return [
    env.DB.prepare(`SELECT * FROM accounts WHERE email = ${emailExpr}`).bind(...args),
    env.DB.prepare(`SELECT source, expires FROM grants WHERE email = ${emailExpr} AND (expires IS NULL OR expires > ?${tIdx})`).bind(...args, t),
    env.DB.prepare(`SELECT days, redeemed_at FROM cards WHERE redeemed_by = ${emailExpr} AND revoked = 0 ORDER BY redeemed_at, code`).bind(...args),
    env.DB.prepare(`SELECT m.owner, a.email, a.plan, a.seats, a.cycle, a.renews, a.status, a.customers, a.checked FROM members m LEFT JOIN accounts a ON a.email = m.owner WHERE m.member = ${emailExpr}`).bind(...args)
  ];
}
/** Resolves entitlement rows from `accessStmts` and refreshes stale Stripe caches when needed. */
async function resolveAccess(env, email, [accRes, grantRes, cardsRes, memRes], t) {
  const accRow = accRes.results[0] || null;
  const grant = resolveGrant(grantRes.results[0] || null, cardsRes.results, t);
  const m = memRes.results[0] || null;
  const ownerRow = m?.email ? { email: m.email, plan: m.plan, seats: m.seats, cycle: m.cycle, renews: m.renews, status: m.status, customers: m.customers, checked: m.checked } : null;
  let own, team = null, teamErr = null;
  if (m && !grant && (!accRow || accRow.plan === 'free')) {
    [own, team] = await Promise.all([
      ensureFreshAccount(env, email, accRow),
      ensureFreshAccount(env, m.owner, ownerRow).catch((e) => { teamErr = e; return null; })
    ]);
  } else {
    own = await ensureFreshAccount(env, email, accRow);
  }
  if (own.plan !== 'free') return { ...own, pro: true, role: own.plan === 'team' ? 'owner' : 'pro', grant };
  if (grant) return { ...own, plan: 'pro', seats: 1, cycle: '', renews: grant.expires || 0, status: 'active', pro: true, role: 'pro', grant };
  if (m) {
    if (teamErr) throw teamErr;
    if (!team) team = await ensureFreshAccount(env, m.owner, ownerRow);
    if (team.plan === 'team') return { ...team, email, customers: '[]', pro: true, role: 'member', owner: m.owner };
  }
  return { ...own, pro: false, role: 'free' };
}
/** What this email may use: its own subscription, a gift of Pro, or a seat in someone's team. */
async function access(env, email) {
  const t = now();
  const res = await env.DB.batch(accessStmts(env, '?1', [email], t));
  return resolveAccess(env, email, res, t);
}

// ── one-off purchases (sections sold once, outside Pro) ─────────────────
// A product is paid for through its own Stripe Payment Link (mode "payment"). Which link a Checkout Session came from
// is in session.payment_link; the ids allowed for a product are in a var (V1_LINKS, comma-separated plink_… ids).
// While that var is empty the amount decides instead (V1_AMOUNT, in the currency's smallest unit, and V1_CURRENCY),
// so the section can be sold before anyone has looked the link id up. Refunds: set purchases.revoked = 1 by hand.
const PRODUCTS = { v1: { links: 'V1_LINKS', amount: 'V1_AMOUNT', currency: 'V1_CURRENCY' } };
const PREMIUM_PART = /^[a-z0-9][a-z0-9-]{0,39}$/;
function productOf(env, s) {
  if (!s || s.mode !== 'payment' || s.status !== 'complete' || s.payment_status !== 'paid') return null;
  for (const [id, p] of Object.entries(PRODUCTS)) {
    const links = String(env[p.links] || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (links.length) { if (links.includes(String(s.payment_link || ''))) return id; continue; }
    const amount = Number(env[p.amount] || 0);
    if (amount > 0 && Number(s.amount_total) === amount && String(s.currency || '').toLowerCase() === String(env[p.currency] || 'cny').toLowerCase()) return id;
  }
  return null;
}
async function recordPurchase(env, email, product, s) {
  await env.DB.prepare('INSERT INTO purchases (email, product, session, amount, currency, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(email, product) DO NOTHING')
    .bind(email, product, String(s.id || ''), Number(s.amount_total || 0), String(s.currency || ''), Number(s.created || now())).run();
}
/** The sections this email has bought and still holds; the site admin holds all of them. */
async function owned(env, email, grant) {
  if (grant !== undefined) {
    if (grant?.source === 'admin') return Object.keys(PRODUCTS);
    return (await env.DB.prepare('SELECT product FROM purchases WHERE email = ?1 AND revoked = 0 ORDER BY product').bind(email).all()).results.map((r) => r.product).filter((id) => PRODUCTS[id]);
  }
  const [adminRes, purchRes] = await env.DB.batch([
    env.DB.prepare("SELECT 1 AS x FROM grants WHERE email = ?1 AND source = 'admin' AND (expires IS NULL OR expires > ?2)").bind(email, now()),
    env.DB.prepare('SELECT product FROM purchases WHERE email = ?1 AND revoked = 0 ORDER BY product').bind(email)
  ]);
  if (adminRes.results[0]) return Object.keys(PRODUCTS);
  return purchRes.results.map((r) => r.product).filter((id) => PRODUCTS[id]);
}
/** Asks Stripe for this email's completed one-off payments and records the ones that are a product. → number newly found */
async function restorePurchases(env, email) {
  const list = await stripe(env, `checkout/sessions?limit=100&status=complete&customer_details[email]=${encodeURIComponent(email)}`);
  const byProduct = new Map();
  for (const s of list?.data || []) {
    if (normEmail(s.customer_details?.email || s.customer_email) !== email) continue;
    const product = productOf(env, s);
    if (product && !byProduct.has(product)) byProduct.set(product, s);
  }
  if (!byProduct.size) return 0;
  const t = now();
  const stmt = env.DB.prepare('INSERT INTO purchases (email, product, session, amount, currency, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(email, product) DO NOTHING RETURNING product');
  const results = await env.DB.batch([...byProduct.entries()].map(([product, s]) =>
    stmt.bind(email, product, String(s.id || ''), Number(s.amount_total || 0), String(s.currency || ''), Number(s.created || t))
  ));
  return results.reduce((n, r) => n + (r.results?.length || 0), 0);
}
async function premium(request, env, cors, path, url) {
  if (request.method === 'POST' && path === '/premium/restore') {
    const me = await signedIn(env, request);
    if (!(await allow(env, `restore:${me}`, 6, 3600))) throw fail(429, '核对得太频繁，请一小时后再试');
    const found = await restorePurchases(env, me);
    return json({ found, account: await accessView(env, me) }, cors);
  }
  const token = bearer(request);
  if (!token) throw fail(401, '请先登录 MolAstria Pro');
  const product = path.slice('/premium/'.length);
  const hash = await sha256(token), t = now();
  if (request.method !== 'GET' || !Object.hasOwn(PRODUCTS, product)) {
    const row = await env.DB.prepare('SELECT email FROM sessions WHERE hash = ?1 AND expires > ?2').bind(hash, t).first();
    if (!row) throw fail(401, '登录已过期，请重新登录');
    throw fail(404, '没有这个接口');
  }
  const part = url.searchParams.get('part') || 'index', lang = url.searchParams.get('lang') === 'en' ? 'en' : 'zh';
  const validPart = PREMIUM_PART.test(part);
  const stmts = [
    env.DB.prepare('SELECT email FROM sessions WHERE hash = ?1 AND expires > ?2').bind(hash, t),
    env.DB.prepare(`SELECT 1 AS x FROM grants WHERE email = ${SESSION_EMAIL_SQL} AND source = 'admin' AND (expires IS NULL OR expires > ?2)`).bind(hash, t),
    env.DB.prepare(`SELECT 1 AS x FROM purchases WHERE email = ${SESSION_EMAIL_SQL} AND product = ?3 AND revoked = 0`).bind(hash, t, product)
  ];
  if (validPart) {
    stmts.push(env.DB.prepare('SELECT body FROM premium WHERE product = ?1 AND part = ?2 AND lang = ?3').bind(product, part, lang));
  }
  const res = await env.DB.batch(stmts);
  if (!res[0].results[0]) throw fail(401, '登录已过期，请重新登录');
  if (!res[1].results[0] && !res[2].results[0]) throw fail(402, '这个专区需要单独购买', 'This section is a separate one-time purchase', 'need_purchase');
  if (!validPart) throw fail(400, '参数不对');
  const row = res[3].results[0];
  if (!row) throw fail(404, '这一部分还没有上线');
  // The body is stored as JSON text and passed through untouched (parsing it would only spend CPU).
  return new Response(row.body, { headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' } });
}

/** What is left of a throttle() window: { n, reset }, or zero uses when the window has passed. */
async function windowOf(env, key) {
  const row = await env.DB.prepare('SELECT n, reset FROM throttle WHERE key = ?1 AND reset >= ?2').bind(key, now()).first();
  return row || { n: 0, reset: 0 };
}

function viewFrom(env, a, { month, usageRow = null, freeRow = null, purchasesRows = [], membersRows = [] }) {
  const isAdmin = a.grant?.source === 'admin';
  const isOwner = a.role === 'owner';
  let usage;
  if (a.pro) {
    const u = usageRow || { asks: 0 };
    usage = { period: 'month', month, asks: u.asks, limit: quota(env) };
  } else { // a free account: the last 24 hours (old pages read month/asks/limit and only show it to Pro)
    const w = freeRow || { n: 0, reset: 0 };
    usage = { period: 'day', month, asks: w.n, limit: freeQuota(env), reset: w.reset };
  }
  const out = {
    email: a.email, pro: a.pro, role: a.role, plan: a.plan, cycle: a.cycle, seats: a.seats, renews: a.renews, status: a.status,
    usage, models: hostedModels(env)
  };
  if (a.role === 'member') out.owner = a.owner;
  if (isOwner) out.members = membersRows.map((r) => r.member);
  if (a.grant) out.grant = { source: a.grant.source, expires: a.grant.expires ?? null };
  if (isAdmin) out.admin = true;
  const owns = isAdmin ? Object.keys(PRODUCTS) : purchasesRows.map((r) => r.product).filter((id) => PRODUCTS[id]);
  if (owns.length) out.owns = owns;
  return out;
}

function viewStmts(env, email, t, month) {
  return [
    env.DB.prepare('SELECT asks FROM usage WHERE email = ?1 AND month = ?2').bind(email, month),
    env.DB.prepare('SELECT n, reset FROM throttle WHERE key = ?1 AND reset >= ?2').bind(`aifree:${email}`, t),
    env.DB.prepare('SELECT product FROM purchases WHERE email = ?1 AND revoked = 0 ORDER BY product').bind(email),
    env.DB.prepare('SELECT member FROM members WHERE owner = ?1 ORDER BY added').bind(email)
  ];
}
function viewFromBatch(env, a, month, [usageRes, freeRes, purchasesRes, membersRes]) {
  return viewFrom(env, a, {
    month,
    usageRow: usageRes.results[0] || null,
    freeRow: freeRes.results[0] || null,
    purchasesRows: purchasesRes.results,
    membersRows: membersRes.results
  });
}
/** Resolves entitlement and builds the account view in one D1 batch. */
async function accessView(env, email) {
  const t = now(), month = monthKey();
  const res = await env.DB.batch([
    ...accessStmts(env, '?1', [email], t),
    ...viewStmts(env, email, t, month)
  ]);
  const a = await resolveAccess(env, email, res.slice(0, 4), t);
  return viewFromBatch(env, a, month, res.slice(4));
}

// ── VIP cards ───────────────────────────────────────────────────────────
// Codes look like VIP-7KQ2-M9XD-4HTP: 12 characters without 0/O, 1/I/L or U, about 59 bits.
const CARD_ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
// Draw an index from a power-of-two range using whole random bits.
const CARD_MASK = (1 << Math.ceil(Math.log2(CARD_ALPHABET.length))) - 1;
function newCard() {
  let s = '';
  while (s.length < 12) {
    const bytes = crypto.getRandomValues(new Uint8Array(12 - s.length));
    for (const byte of bytes) {
      const index = byte & CARD_MASK;
      if (index < CARD_ALPHABET.length) s += CARD_ALPHABET[index];
    }
  }
  return `VIP-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}
function normCard(v) {
  const s = String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^VIP/, '');
  return s.length === 12 && [...s].every((c) => CARD_ALPHABET.includes(c)) ? `VIP-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}` : '';
}
/** Throws 404 if a card row cannot be redeemed by this email. */
function checkUsableCard(card, email) {
  if (!card || card.revoked || (card.redeemed_by && card.redeemed_by !== email)) throw fail(404, 'VIP 卡无效或已经被使用');
  return card;
}
/** Marks the card as used by this email in one D1 batch (optionally guarded by a rate limit); grantOf() turns redeemed cards into Pro. */
async function redeem(env, email, code, rl = null) {
  const t = now();
  const stmts = [];
  if (rl) stmts.push(bumpStmt(env, rl.key, rl.seconds, 1, t));
  stmts.push(
    env.DB.prepare('SELECT * FROM cards WHERE code = ?1').bind(code),
    rl
      ? env.DB.prepare('UPDATE cards SET redeemed_by = ?1, redeemed_at = ?2 WHERE code = ?3 AND redeemed_by IS NULL AND revoked = 0 AND (SELECT n FROM throttle WHERE key = ?4) <= ?5 RETURNING code')
          .bind(email, t, code, rl.key, rl.limit)
      : env.DB.prepare('UPDATE cards SET redeemed_by = ?1, redeemed_at = ?2 WHERE code = ?3 AND redeemed_by IS NULL AND revoked = 0 RETURNING code')
          .bind(email, t, code)
  );
  const res = await env.DB.batch(stmts);
  if (rl && res[0].results[0].n > rl.limit) throw fail(429, rl.msg);
  const card = checkUsableCard(res[rl ? 1 : 0].results[0] || null, email);
  if (card.redeemed_by === email) return;
  if (!res[rl ? 2 : 1].results[0]) throw fail(409, '这张 VIP 卡刚刚被别人用掉了');
}
const cardListStmt = (env) => env.DB.prepare('SELECT code, days, note, created, redeemed_by, redeemed_at, revoked FROM cards ORDER BY created DESC, code LIMIT 500');
async function signedInAdmin(env, request, refusal = '只有站长可以管理 VIP 卡', extra = null) {
  const token = bearer(request);
  if (!token) throw fail(401, '请先登录 MolAstria Pro');
  const hash = await sha256(token), t = now();
  const authStmt = env.DB.prepare(
    "SELECT s.email, g.source FROM sessions s LEFT JOIN grants g ON g.email = s.email AND g.source = 'admin' AND (g.expires IS NULL OR g.expires > ?2) WHERE s.hash = ?1 AND s.expires > ?2"
  ).bind(hash, t);
  if (!extra) {
    const row = await authStmt.first();
    if (!row) throw fail(401, '登录已过期，请重新登录');
    if (row.source !== 'admin') throw fail(403, refusal);
    return row.email;
  }
  const extraStmts = typeof extra === 'function' ? extra(SESSION_EMAIL_SQL, hash, t) : extra;
  const res = await env.DB.batch([authStmt, ...extraStmts]);
  const row = res[0].results[0];
  if (!row) throw fail(401, '登录已过期，请重新登录');
  if (row.source !== 'admin') throw fail(403, refusal);
  return { email: row.email, extra: res.slice(1) };
}

// ── growth (the owner's account page) ─────────────────────────────────
const DAY = 86400;
/** Accounts that predate the signups table are registered here first, with the earliest time any table knows of. */
const BACKFILL = 'INSERT OR IGNORE INTO signups (email, created, exact) SELECT email, MIN(t), 0 FROM (' +
  'SELECT email, created AS t FROM sessions UNION ALL SELECT email, created FROM api_keys UNION ALL SELECT email, created FROM digest_subs ' +
  'UNION ALL SELECT redeemed_by, redeemed_at FROM cards WHERE redeemed_by IS NOT NULL AND redeemed_at IS NOT NULL ' +
  'UNION ALL SELECT email, ?1 FROM accounts) WHERE email IS NOT NULL AND email <> \'\' GROUP BY email';
const maskEmail = (e) => { const [u, d = ''] = String(e).split('@'); return `${u.slice(0, 1)}${'*'.repeat(Math.max(1, Math.min(4, u.length - 1)))}@${d}`; };
async function growth(env) {
  const t = now();
  const today = Math.floor(t / DAY) * DAY;
  const [, dailyRes, recentRes, summaryRes, active30Res, paidRes, vipRes, digestRes, keysRes, syncRes] = await env.DB.batch([
    env.DB.prepare(BACKFILL).bind(t),
    env.DB.prepare('SELECT (created / 86400) * 86400 AS day, COUNT(*) AS n FROM signups WHERE exact = 1 AND created >= ?1 GROUP BY day').bind(today - 29 * DAY),
    env.DB.prepare('SELECT email, created, exact FROM signups ORDER BY exact DESC, created DESC LIMIT 20'),
    env.DB.prepare(
      'SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN exact = 0 THEN 1 ELSE 0 END), 0) AS before, ' +
      'COALESCE(SUM(CASE WHEN exact = 1 AND created >= ?1 THEN 1 ELSE 0 END), 0) AS last7, ' +
      'COALESCE(SUM(CASE WHEN exact = 1 AND created >= ?2 THEN 1 ELSE 0 END), 0) AS last30 FROM signups'
    ).bind(t - 7 * DAY, t - 30 * DAY),
    env.DB.prepare('SELECT COUNT(DISTINCT email) AS n FROM sessions WHERE created >= ?1').bind(t - 30 * DAY),
    env.DB.prepare("SELECT COUNT(*) AS n FROM accounts WHERE plan <> 'free' AND status IN ('active', 'trialing', 'canceling')"),
    env.DB.prepare('SELECT COUNT(DISTINCT redeemed_by) AS n FROM cards WHERE redeemed_by IS NOT NULL AND revoked = 0'),
    env.DB.prepare('SELECT COUNT(*) AS n FROM digest_subs'),
    env.DB.prepare('SELECT COUNT(DISTINCT email) AS n FROM api_keys'),
    env.DB.prepare('SELECT COUNT(DISTINCT email) AS n FROM sync_items')
  ]);
  const byDay = new Map(dailyRes.results.map((r) => [Number(r.day), Number(r.n)]));
  const days = Array.from({ length: 30 }, (_, i) => { const d = today - (29 - i) * DAY; return { day: new Date(d * 1000).toISOString().slice(0, 10), n: byDay.get(d) || 0 }; });
  const recent = recentRes.results.map((r) => ({ who: maskEmail(r.email), created: Number(r.created), exact: !!r.exact }));
  const s = summaryRes.results[0] || {};
  const num = (res) => Number(res.results[0]?.n || 0);
  return {
    total: Number(s.total || 0),
    before: Number(s.before || 0),
    last7: Number(s.last7 || 0),
    last30: Number(s.last30 || 0),
    active30: num(active30Res),
    paid: num(paidRes),
    vip: num(vipRes),
    digest: num(digestRes),
    keys: num(keysRes),
    sync: num(syncRes),
    days, recent
  };
}

// ── sessions ────────────────────────────────────────────────────────────
async function createSession(env, email) {
  const token = randomToken();
  const t = now();
  const res = await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires < ?1').bind(t),
    // First sign-in of this email (the owner's growth card). An email that already has a session predates the signups
    // table: its time is only an upper bound (exact = 0). (Not accounts: /auth/verify writes that row just before this.)
    env.DB.prepare('INSERT OR IGNORE INTO signups (email, created, exact) SELECT ?1, COALESCE((SELECT MIN(created) FROM sessions WHERE email = ?1), ?2), ' +
      'CASE WHEN EXISTS (SELECT 1 FROM sessions WHERE email = ?1) THEN 0 ELSE 1 END').bind(email, t),
    env.DB.prepare('INSERT INTO sessions (hash, email, created, expires) VALUES (?1, ?2, ?3, ?4)').bind(await sha256(token), email, t, t + SESSION_DAYS * 86400),
    env.DB.prepare('DELETE FROM sessions WHERE email = ?1 AND hash NOT IN (SELECT hash FROM sessions WHERE email = ?1 ORDER BY created DESC, rowid DESC LIMIT ?2) RETURNING hash').bind(email, MAX_SESSIONS)
  ]);
  const evicted = (res?.[3]?.results || []).map((r) => r.hash).filter(Boolean);
  if (evicted.length) await chatRevoke(env, { sids: evicted });
  return token;
}
const bearer = (request) => /^Bearer\s+(\S+)$/.exec(request.headers.get('Authorization') || '')?.[1] || '';
const SESSION_EMAIL_SQL = '(SELECT email FROM sessions WHERE hash = ?1 AND expires > ?2)';
async function signedIn(env, request) {
  const token = bearer(request);
  if (!token) throw fail(401, '请先登录 MolAstria Pro');
  const row = await env.DB.prepare('SELECT email FROM sessions WHERE hash = ?1 AND expires > ?2').bind(await sha256(token), now()).first();
  if (!row) throw fail(401, '登录已过期，请重新登录');
  return row.email;
}
/** Session lookup, four entitlement queries, and optional route read statements in one D1 batch. */
async function authAccess(env, request, extra = null) {
  const token = bearer(request);
  if (!token) throw fail(401, '请先登录 MolAstria Pro');
  const hash = await sha256(token), t = now();
  const extraStmts = typeof extra === 'function' ? extra(SESSION_EMAIL_SQL, hash, t) : (extra || []);
  const res = await env.DB.batch([
    env.DB.prepare('SELECT email FROM sessions WHERE hash = ?1 AND expires > ?2').bind(hash, t),
    ...accessStmts(env, SESSION_EMAIL_SQL, [hash, t], t),
    ...extraStmts
  ]);
  const session = res[0].results[0];
  if (!session) throw fail(401, '登录已过期，请重新登录');
  return { email: session.email, access: await resolveAccess(env, session.email, res.slice(1, 5), t), extra: res.slice(5) };
}

// ── mail (Resend) ───────────────────────────────────────────────────────
async function sendMail(env, to, subject, text, extra = {}) {
  if (!env.RESEND_API_KEY) {
    if (env.DEV_SHOW_CODE === '1') return;
    throw fail(503, '账号服务还没有配置发信');
  }
  const html = extra.html || `<div style="font:15px/1.7 -apple-system,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;color:#1f2a24;max-width:520px">${text
    .split('\n').map((l) => (l ? `<p style="margin:0 0 10px">${l.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\b(\d{6})\b/, '<b style="font-size:26px;letter-spacing:4px">$1</b>')}</p>` : '')).join('')}</div>`;
  let res;
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: env.MAIL_FROM || 'MolAstria <login@molastria.com>', to: [to], subject, text, html, ...(extra.headers ? { headers: extra.headers } : {}) }),
      signal: AbortSignal.timeout(Number(env.MAIL_TIMEOUT_MS || 8000))
    });
  } catch { res = null; }
  if (!res?.ok) throw fail(502, '邮件发送失败，请稍后再试');
}
const codeMail = (code, en) => en
  ? [`Your MolAstria sign-in code: ${code}`, `Your MolAstria sign-in code is\n${code}\nIt expires in ${CODE_MINUTES} minutes. If you did not ask for it, ignore this email.\n\nhttps://molastria.com/`]
  : [`MolAstria 登录验证码：${code}`, `你的 MolAstria 登录验证码是\n${code}\n${CODE_MINUTES} 分钟内有效。如果不是你本人操作，忽略这封邮件即可。\n\nhttps://molastria.com/`];
const inviteMail = (owner) => [
  'MolAstria 课题组邀请 · Team invitation',
  `${owner} 把你加入了 TA 的 MolAstria 课题组，你已获得 Pro 权益。\n打开 https://molastria.com/pro/account.html ，用这个邮箱收验证码登录即可。\n\n${owner} added you to their MolAstria team plan. Sign in at https://molastria.com/pro/account.html with this email address.`
];

// ── Online models on the site owner's GPU (tools/uma-server, reached through Cloudflare Tunnel) ─────────
// This service limits jobs per visitor, decides who may use which model, keeps embargoed regions out (the FAIR
// Chemistry License requires following trade-control laws) and adds the shared secret the owner's computer checks.
// The computer may be off; health then answers { online: false } instead of an error.
//   fair: the Meta FAIR Chemistry models (UMA, eSEN, AllScAIP) and ANI-2x (MIT), free for everyone, sharing one daily
//         allowance: anonymous visitors by address, free accounts and Pro supporters by email, each a larger one.
//   open: xTB (GFN2-xTB, GFN1-xTB, GFN-FF; LGPL-3.0 program run on the owner's CPU), OpenMM protein MD (MIT, a PDB
//         entry by its ID, Amber ff14SB + implicit water) and the quacc recipes (BSD-3-Clause workflow library: a batch
//         of up to 8 molecules through GFN2-xTB or Psi4, or EMT bulk -> slab surface energies), counted exactly like fair.
//         AIMNet2 (MIT, isayevlab/aimnetcentral; wB97M-D3 quality for neutral and charged closed-shell molecules) too,
//         and phonopy with ASE's EMT (phonons of fcc metals on the CPU; phonopy and spglib BSD-3-Clause, seekpath MIT).
//         MolNexTR (Apache-2.0, CYF2000127/MolNexTR) reads drawn structures from images: SMILES + molfile + confidence.
//         DECIMER (MIT, Kohulan/DECIMER-Image_Transformer + DECIMER-Image-Segmentation; models CC BY 4.0) reads the same
//         crops (also hand-drawn ones) and finds every structure on a whole page (job docseg).
//         DBCata (GPL-3.0, run as a separate process on the owner's computer; an adsorbate on a binary-alloy surface,
//         from fixed lists only) is open too, but stays switched off until DBCATA_ENABLED is "1" (docs/DECISIONS.md).
//         The periodic calculators (CHGNet, MACE-MP-0a small and ASE EMT) accept only the crystal job. The original
//         MACE-MP-0a checkpoint is MIT, unlike the molecular MACE weights (github.com/ACEsuit/mace#pretrained-foundation-models).
//   asl: the molecular MACE models are licensed for academic non-commercial use only, so they stay outside Pro: the same
//        free allowance for everyone, and the visitor confirms academic use with each job.
const UMA_BLOCKED = new Set(['CU', 'IR', 'KP', 'SY']);
const UMA_MODELS = {
  'uma-s-1p2p1': 'fair', 'uma-s-1p2': 'fair', 'uma-s-1p2p1-ft-d4rev': 'fair', 'uma-s-1p1': 'fair',
  'allscaip-md-conserving-all-omol': 'fair', 'allscaip-md-direct-all-omol': 'fair',
  'esen-sm-conserving-all-omol': 'fair', 'esen-sm-direct-all-omol': 'fair', 'esen-md-direct-all-omol': 'fair',
  'ani-2x': 'fair',
  'mace-off23-small': 'asl', 'mace-off23-medium': 'asl', 'mace-off23-large': 'asl', 'mace-omol-0': 'asl', 'mace-mdp': 'asl',
  'gfn2-xtb': 'open', 'gfn2-xtb-alpb-water': 'open', 'gfn1-xtb': 'open', 'gfn-ff': 'open',
  'openmm-amber14': 'open',
  'quacc-gfn2': 'open', 'quacc-psi4': 'open', 'quacc-emt': 'open',
  'aimnet2': 'open',
  'phonopy-emt': 'open',
  'chgnet': 'open', 'mace-mp-small': 'open', 'crystal-emt': 'open',
  'molnextr': 'open',
  'decimer': 'open',
  'dbcata': 'open'
};
// Online model API v3 (the same contract as tools/uma-server/server.py): each job costs this many of the day's uses.
const UMA_COST = { sp: 1, opt: 1, ipea: 1, polar: 1, spin: 2, bde: 2, pa: 2, freq: 3, ir: 3, rxn: 3, conf: 5, scan: 5, md: 5, ts: 5, neb: 8, pmd: 5, qflow: 1, qslab: 3, phon: 5, ocsr: 1, docseg: 4, adsgen: 3, crystal: 1 };
// A quacc batch costs per molecule (tools/uma-server/quacc_backend.py ITEM_COST): a single point or a relaxation 1, a
// relaxation and frequencies 3; Psi4 2 per molecule (single points only). Slabs up to (2,1,1) cost 5 instead of 3.
const QUACC_ITEM_COST = { static: 1, relax: 1, relax_freq: 3 };
const QUACC_MAX_ITEMS = 8;
const QUACC_JOBS = { 'quacc-gfn2': ['qflow'], 'quacc-psi4': ['qflow'], 'quacc-emt': ['qslab'] };
const quaccCost = (model, job, params) => job === 'qslab' ? ((params.max_index ?? 1) > 1 ? 5 : 3)
  : (params.items?.length || 1) * (model === 'quacc-psi4' ? 2 : QUACC_ITEM_COST[params.recipe ?? 'relax']);
// Structure images -> SMILES (tools/uma-server/ocsr_backend.py, MolNexTR): up to maxImages PNG / JPEG crops in base64,
// each at most maxBytes once decoded and maxTotal together; one use per image. public/extract/ocsr-core.js LIMITS has
// the same numbers (tools/ocsr-test.mjs compares the three). Only this job may send a body larger than 16000 characters.
const OCSR = { maxImages: 8, maxBytes: 150000, maxTotal: 400000 };
const OCSR_BODY = Math.ceil(OCSR.maxTotal / 3) * 4 + 8192;
const b64Bytes = (v) => Math.floor(v.length * 3 / 4) - (v.endsWith('==') ? 2 : v.endsWith('=') ? 1 : 0);
const ocsrImages = (v) => {
  if (!Array.isArray(v) || v.length < 1 || v.length > OCSR.maxImages) return undefined;
  let total = 0;
  for (const x of v) {
    // bare base64 (no data: prefix) of a PNG (iVBORw0KGgo) or a JPEG (/9j/); the computer reads the header again
    if (typeof x !== 'string' || x.length % 4 || !/^(?:iVBORw0KGgo|\/9j\/)[A-Za-z0-9+/]*={0,2}$/.test(x)) return undefined;
    const n = b64Bytes(x);
    if (n > OCSR.maxBytes) return undefined;
    total += n;
  }
  return total <= OCSR.maxTotal ? v : undefined;
};
// A whole page for DECIMER (tools/uma-server/decimer_backend.py check_page): one PNG / JPEG, at most maxBytes (as large
// as one job of crops), which the computer segments and reads; 4 uses whatever it finds (at most 24 are read).
// public/extract/ocsr-core.js PAGE has the same numbers.
const DOCSEG = { maxBytes: 400000, maxSide: 4000, minSide: 64, maxSegments: 24 };
const ocsrPage = (v) => (typeof v === 'string' && v.length % 4 === 0 && /^(?:iVBORw0KGgo|\/9j\/)[A-Za-z0-9+/]*={0,2}$/.test(v) && b64Bytes(v) <= DOCSEG.maxBytes ? v : undefined);
const IMAGE_JOBS = new Set(['ocsr', 'docseg']); // the only jobs whose body may be larger than 16000 characters
// DBCata (tools/uma-server/dbcata_core.py, the same lists and the same canonical form): every site of one adsorbate on one
// alloy surface; 3 uses, 5 with the UMA polish (on by default). Only the systems it was trained on.
const DBCATA_METALS = ['Sc', 'Ti', 'V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn', 'Y', 'Zr', 'Nb', 'Mo', 'Ru', 'Rh', 'Pd', 'Ag', 'Cd',
  'Hf', 'Ta', 'W', 'Re', 'Os', 'Ir', 'Pt', 'Au', 'Al', 'Ga', 'In', 'Tl'];
const DBCATA_ADSORBATES = ['H', 'C', 'CH', 'CH2', 'CH3', 'N', 'NH', 'O', 'OH', 'H2O', 'S', 'SH'];
const DBCATA_RATIOS = [0.25, 0.5, 0.75], DBCATA_STEPS = [20, 50, 100];
const dbcataOn = (env) => env.DBCATA_ENABLED === '1';
const dbcataCost = (params) => (params.polish === false ? 3 : 5);
const DBCATA_DOMAIN = 'DBCata 只学过 3d、4d、5d 过渡金属和 Al、Ga、In、Tl 组成的 fcc 二元合金';
const DBCATA_DOMAIN_EN = 'DBCata was trained only on fcc binary alloys of the 3d, 4d and 5d transition metals and Al, Ga, In, Tl';
/** DBCata's params, checked and in the computer's canonical form (metals in alphabetical order, ratio the fraction of metal_a). */
function dbcataParams(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail(400, '参数（params）必须是一个对象', 'params must be an object');
  const metal = (k) => {
    const v = typeof raw[k] === 'string' ? raw[k].trim() : '';
    const s = v.slice(0, 1).toUpperCase() + v.slice(1).toLowerCase();
    if (!v) throw fail(400, `参数 ${k} 要写一种金属的元素符号，如 Pt`, `Parameter ${k} must be a metal symbol such as Pt`);
    if (!DBCATA_METALS.includes(s)) throw fail(400, `参数 ${k}：${s.slice(0, 3)} 不在训练范围内。${DBCATA_DOMAIN}`, `Parameter ${k}: ${s.slice(0, 3)} is outside the training domain. ${DBCATA_DOMAIN_EN}`, 'out_of_domain');
    return s;
  };
  let a = metal('metal_a'), b = metal('metal_b');
  if (a === b) throw fail(400, '两种金属要不同：DBCata 学的是二元合金（A3B、AB、AB3），不是纯金属', 'The two metals must differ: DBCata was trained on binary alloys (A3B, AB, AB3), not on pure metals', 'out_of_domain');
  let x = raw.ratio;
  if (typeof x !== 'number' || !DBCATA_RATIOS.includes(x)) throw fail(400, '参数 ratio（metal_a 的原子分数）只能是 0.25、0.5 或 0.75', 'Parameter ratio (the atomic fraction of metal_a) must be 0.25, 0.5 or 0.75', 'out_of_domain');
  const facet = String(raw.facet ?? '').trim().replace(/^\((.*)\)$/, '$1');
  if (facet !== '111') throw fail(400, '参数 facet 只能是 111：DBCata 的训练集里只有 (111) 面（A3B、AB、AB3 和纯金属），没有 fcc(110)', 'Parameter facet must be 111: DBCata\'s training set has (111) slabs only (A3B, AB, AB3 and pure metals), no fcc(110)', 'out_of_domain');
  const adsorbate = DBCATA_ADSORBATES.find((n) => typeof raw.adsorbate === 'string' && n.toLowerCase() === raw.adsorbate.trim().toLowerCase());
  if (!adsorbate) throw fail(400, `参数 adsorbate 只能是 DBCata 学过的 12 种吸附物之一：${DBCATA_ADSORBATES.join('、')}`, `Parameter adsorbate must be one of the 12 adsorbates DBCata was trained on: ${DBCATA_ADSORBATES.join(', ')}`, 'out_of_domain');
  const out = { metal_a: a, metal_b: b, ratio: x, facet, adsorbate };
  if (raw.polish !== undefined) {
    if (typeof raw.polish !== 'boolean') throw fail(400, '参数 polish 只能是 true 或 false', 'Parameter polish must be true or false');
    out.polish = raw.polish;
  }
  if (raw.steps !== undefined) {
    if (!DBCATA_STEPS.includes(raw.steps)) throw fail(400, '参数 steps（DBCata 的采样步数）只能是 20、50 或 100', "Parameter steps (DBCata's sampling steps) must be 20, 50 or 100");
    out.steps = raw.steps;
  }
  if (raw.lattice !== undefined) {
    if (raw.lattice !== 'uma' && raw.lattice !== 'vegard') throw fail(400, '参数 lattice 只能是 uma 或 vegard', 'Parameter lattice must be uma or vegard');
    out.lattice = raw.lattice;
  }
  if (a > b) [out.metal_a, out.metal_b, out.ratio] = [b, a, 1 - x]; // one canonical form, so the computer's cache finds it
  return out;
}
const UMA_GEOM = ['sp', 'opt', 'freq', 'conf', 'scan', 'md', 'rxn', 'ts', 'neb'];
// Transition states (tools/uma-server/tsjobs.py, Sella): XYZ input only, at most this many atoms; neb also takes the
// product's XYZ in params, the same atoms in the same order.
const TS_JOBS = new Set(['ts', 'neb']);
const TS_MAX_ATOMS = 50;
const UMA_CHARGED = new Set(['uma-s-1p2p1', 'uma-s-1p2', 'uma-s-1p2p1-ft-d4rev', 'allscaip-md-conserving-all-omol', 'allscaip-md-direct-all-omol',
  'gfn2-xtb', 'gfn2-xtb-alpb-water', 'gfn1-xtb', 'aimnet2']);
// Charged but closed-shell (AIMNet2 reads the charge, not the multiplicity): ions yes, radicals no, so of the charge
// jobs only the proton affinity, whose species all stay closed-shell (tools/uma-server/server.py I_JOBS).
const UMA_CLOSED = new Set(['aimnet2']);
// xTB takes ions and radicals but its IP / EA are several eV off (tools/uma-server/server.py X_JOBS), so no ipea.
const UMA_NO_IPEA = new Set(['gfn2-xtb', 'gfn2-xtb-alpb-water', 'gfn1-xtb']);
// Phonons of a crystal (tools/uma-server/phonon_backend.py: spglib, phonopy finite displacements, seekpath band path):
// the UMA checkpoints with the inorganic-materials task omat, and EMT for its seven fcc metals. The crystal comes as a
// preset or as POSCAR / CIF text in params; the computer standardises it and checks the atom and displacement limits
// (PHONON in public/code/phonon-core.js has the same numbers; tools/phonon-job-test.mjs compares the three).
const UMA_OMAT = new Set(['uma-s-1p2p1', 'uma-s-1p2', 'uma-s-1p1']);
const PHONON = { maxText: 8000, supercellMax: 4, presets: ['Cu', 'Al', 'Ag', 'Au', 'Ni', 'Pd', 'Pt', 'Si', 'C', 'NaCl', 'MgO'], emt: ['Al', 'Cu', 'Ag', 'Au', 'Ni', 'Pd', 'Pt'] };
// Keep the structure intact, including line endings. Allow room for JSON escapes of tabs, newlines and quotes.
// The isolated worker parses the sites, checks the geometry and enforces the atom cap after symmetry expansion.
const CRYSTAL_MAX_TEXT = 32768;
const CRYSTAL_BODY = 2 * CRYSTAL_MAX_TEXT + 8192;
const CRYSTAL_COSTS = { none: UMA_COST.crystal, positions: 5, cell: 5 };
const CRYSTAL_MODELS = new Set(['chgnet', 'mace-mp-small', 'crystal-emt']);
// Which jobs each kind of model does: charge-and-spin molecular models, neutral models, and MACE-MDP's properties.
const umaJobsOf = (model) => CRYSTAL_MODELS.has(model) ? ['crystal'] : (QUACC_JOBS[model] || (model === 'dbcata' ? ['adsgen'] : model === 'mace-mdp' ? ['polar', 'ir'] : model === 'openmm-amber14' ? ['pmd'] : model === 'phonopy-emt' ? ['phon'] : model === 'molnextr' ? ['ocsr'] : model === 'decimer' ? ['ocsr', 'docseg']
  : [...(UMA_CLOSED.has(model) ? [...UMA_GEOM, 'pa'] : UMA_CHARGED.has(model) ? [...UMA_GEOM, ...(UMA_NO_IPEA.has(model) ? [] : ['ipea']), 'spin', 'bde', 'pa'] : UMA_GEOM), ...(UMA_OMAT.has(model) ? ['phon'] : [])]));
const SMILES_RE = /^[A-Za-z0-9@+\-[\]()=#$%/\\.:~*]{1,200}$/;
const UMA_SMILES_ONLY = new Set(['conf', 'rxn', 'bde', 'pa']);
// params: the allowed keys per job and how each is checked; anything else is dropped, a bad value is refused.
const pnum = (lo, hi, int = false) => (v) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi && (!int || Number.isInteger(v)) ? v : undefined);
const pbool = (v) => (typeof v === 'boolean' ? v : undefined);
const pone = (...ok) => (v) => (ok.includes(v) ? v : undefined);
const pidx = pnum(0, 999, true);
const plist = (n, item) => (v) => (Array.isArray(v) && v.length === n && v.every((x) => item(x) !== undefined) && new Set(v).size === n ? v : undefined);
const preaction = (v) => {
  if (typeof v !== 'string' || v.length > 400) return undefined;
  const sides = v.split('>>').map((s) => s.split('.'));
  if (sides.length !== 2) return undefined;
  // At least one species a side and at most 6 in all, repeats counted (server.py: MAX_SPECIES).
  return sides[0].length + sides[1].length <= 6 && sides.flat().every((x) => SMILES_RE.test(x)) ? v : undefined;
};
const TEMP = pnum(10, 2000);
const UMA_PARAMS = {
  sp: {}, ir: {},
  opt: { fmax: pnum(0.001, 0.1) },
  freq: { temperature: TEMP, symmetry: pnum(1, 24, true) },
  conf: { n: pnum(2, 30, true), temperature: TEMP, window_kcal: pnum(1, 30) },
  scan: { atoms: plist(4, pidx), start: pnum(-360, 360), end: pnum(-360, 360), points: pnum(3, 24, true) },
  md: { temperature: pnum(10, 1500), timestep_fs: pnum(0.1, 2.0), steps: pnum(100, 2000, true), friction: pnum(0.001, 0.1) },
  rxn: { reaction: preaction, thermo: pbool, temperature: TEMP },
  ipea: { mode: pone('vertical', 'adiabatic', 'both') },
  spin: { spins: plist(2, pnum(1, 4, true)) },
  bde: { bond: plist(2, pidx), thermo: pbool, temperature: TEMP },
  pa: { site: pidx, mode: pone('protonate', 'deprotonate'), thermo: pbool, temperature: TEMP },
  polar: { average: pbool, n: pnum(2, 20, true) },
  // protein MD: the computer downloads the entry from RCSB by this ID (tools/uma-server/openmm_backend.py)
  pmd: { pdb_id: (v) => (typeof v === 'string' && /^[1-9][A-Za-z0-9]{3}$/.test(v) ? v.toUpperCase() : undefined),
    chains: (v) => (typeof v === 'string' && /^[A-Za-z0-9]{0,8}$/.test(v) ? v : undefined), ps: pnum(1, 100, true), temperature: pnum(250, 400) },
  // quacc: up to 8 SMILES through one recipe; the computer checks each molecule with RDKit
  qflow: { items: (v) => (Array.isArray(v) && v.length >= 1 && v.length <= QUACC_MAX_ITEMS && v.every((x) => typeof x === 'string' && SMILES_RE.test(x.trim())) ? v.map((x) => x.trim()) : undefined),
    recipe: pone('static', 'relax', 'relax_freq'), fmax: pnum(0.001, 0.1), temperature: TEMP,
    method: pone('hf', 'b3lyp-d3bj', 'pbe0', 'wb97x-d'), basis: pone('sto-3g', '6-31g*', 'def2-svp') },
  qslab: { element: pone('Al', 'Cu', 'Ag', 'Au', 'Ni', 'Pd', 'Pt'), max_index: pnum(1, 2, true) },
  // transition states: Sella saddle point, then frequencies and the IRC both ways; neb starts from reactant + product
  ts: { fmax: pnum(0.001, 0.05), irc: pbool, irc_steps: pnum(10, 200, true) },
  neb: { fmax: pnum(0.001, 0.05), irc: pbool, irc_steps: pnum(10, 200, true), images: pnum(3, 11, true),
    product_xyz: (v) => { try { return umaXyz(v); } catch { return undefined; } } },
  crystal: { format: pone('poscar', 'cif'),
    structure: (v) => (typeof v === 'string' && v.length <= CRYSTAL_MAX_TEXT && v.trim() && !/[^\x20-\x7e\t\r\n]/.test(v) ? v : undefined),
    relax: pone('none', 'positions', 'cell'), steps: pnum(1, 100, true), fmax: pnum(0.005, 0.5) },
  // phonons: a preset or the crystal's POSCAR / CIF text (plain ASCII); the computer reads and standardises it
  phon: { preset: pone(...PHONON.presets), format: pone('poscar', 'cif'),
    structure: (v) => (typeof v === 'string' && v.trim() && v.length <= PHONON.maxText && !/[^\x20-\x7e\t\r\n]/.test(v) ? v.replace(/\r/g, '') : undefined),
    supercell: (v) => (Array.isArray(v) && v.length === 3 && v.every((x) => Number.isInteger(x) && x >= 1 && x <= PHONON.supercellMax) ? v : undefined),
    displacement: pnum(0.005, 0.05), relax: pbool, mesh: pnum(4, 32, true), t_max: pnum(100, 2000, true) },
  // structure images: bare base64 PNG / JPEG crops (MolNexTR or DECIMER on the computer); hand_drawn is DECIMER's
  ocsr: { images: ocsrImages, hand_drawn: pbool },
  // one whole page for DECIMER Segmentation
  docseg: { page: ocsrPage }
};
// No default for these; spins and pa's mode have one on the computer (the two lowest multiplicities, protonate).
const UMA_REQUIRED = { scan: ['atoms'], rxn: ['reaction'], bde: ['bond'], pa: ['site'], pmd: ['pdb_id'], qflow: ['items'], qslab: ['element'], crystal: ['format', 'structure'], neb: ['product_xyz'], ocsr: ['images'], docseg: ['page'] };
function umaParams(job, raw) {
  if (raw !== undefined && raw !== null && (typeof raw !== 'object' || Array.isArray(raw))) throw fail(400, '参数（params）必须是一个对象', 'params must be an object');
  const out = {};
  for (const [k, check] of Object.entries(UMA_PARAMS[job])) {
    if (raw?.[k] === undefined) continue;
    const v = check(raw[k]);
    if (v === undefined) throw fail(400, `参数 ${k} 的值不在允许的范围内`, `The value of parameter ${k} is outside the allowed range`);
    out[k] = v;
  }
  const missing = (UMA_REQUIRED[job] || []).filter((k) => !(k in out));
  if (missing.length) throw fail(400, `这项计算需要参数 ${missing.join('、')}`, `This calculation needs the parameter ${missing.join(', ')}`);
  if (job === 'scan' && (out.end ?? 180) <= (out.start ?? -180)) throw fail(400, '扫描的终止角要大于起始角', "The scan's end angle must be greater than its start angle");
  return out;
}
/** A standard XYZ text: atom count (1-120), a comment line, then one "Symbol x y z" line per atom. */
function umaXyz(v) {
  if (typeof v !== 'string' || v.length > 12000 || /[^\x20-\x7e\t\r\n]/.test(v)) throw fail(400, 'XYZ 结构不合法：最多 12000 个字符，只能包含普通 ASCII 字符', 'Invalid XYZ structure: at most 12000 characters, plain ASCII only');
  const lines = v.replace(/\r/g, '').replace(/^\s*\n/, '').split('\n');
  const n = Number(lines[0].trim());
  if (!Number.isInteger(n) || n < 1 || n > 120) throw fail(400, 'XYZ 结构的第一行要是原子数，在线计算最多 120 个原子', 'The first line of the XYZ structure must be the atom count; online calculations take at most 120 atoms');
  const atoms = lines.slice(2, 2 + n);
  const okLine = (l) => { const f = l.trim().split(/\s+/); return f.length >= 4 && /^[A-Z][a-z]?$/.test(f[0]) && f.slice(1, 4).every((x) => x !== '' && Number.isFinite(Number(x))); };
  if (atoms.length !== n || !atoms.every(okLine)) throw fail(400, 'XYZ 结构不合法：原子行要写成“元素符号 x y z”，行数要和第一行的原子数一致', 'Invalid XYZ structure: each atom line must read "symbol x y z", and the number of lines must match the atom count on the first line');
  return lines.slice(0, 2 + n).join('\n') + '\n';
}

async function visitorId(env, who) { // the computer sees a stable hash of the visitor, never the IP or email
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${env.UMA_SERVER_SECRET}|${who}`)));
  return [...bytes.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function umaOrigin(env, path, init = {}) {
  if (!env.UMA_ORIGIN || !env.UMA_SERVER_SECRET) throw fail(503, 'UMA 计算服务还没有开通', 'The calculation service is not set up yet');
  const res = await fetch(env.UMA_ORIGIN.replace(/\/+$/, '') + path, {
    ...init,
    headers: {
      'Content-Type': 'application/json', 'X-MolAstria-Key': env.UMA_SERVER_SECRET,
      // Optional Cloudflare Access service token: requests without it are stopped at Cloudflare and never reach the computer.
      ...(env.UMA_ACCESS_ID && env.UMA_ACCESS_SECRET ? { 'CF-Access-Client-Id': env.UMA_ACCESS_ID, 'CF-Access-Client-Secret': env.UMA_ACCESS_SECRET } : {})
    },
    signal: AbortSignal.timeout(Number(env.UMA_TIMEOUT_MS || 8000))
  });
  const data = await res.json();
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid calculation service response');
  return { status: res.status, data };
}
/** `api` is set for a program calling with an API key (/v1): { email, pro }. */
async function uma(request, env, cors, path, ip, api = null, ctx = null) {
  const key = `${request.method} ${path}`;
  if (key === 'GET /uma/health') {
    try {
      const { status, data } = await umaOrigin(env, '/health');
      if (status !== 200) return json({ online: false }, { ...cors, 'Cache-Control': 'no-store' });
      // Per model: whether it is loaded, what it can do and how many visitors wait for it; only the known models.
      const models = {};
      for (const [id, v] of Object.entries(data.models && typeof data.models === 'object' ? data.models : {})) {
        if (!UMA_MODELS[id] || !v || typeof v !== 'object' || (id === 'dbcata' && !dbcataOn(env))) continue;
        models[id] = { ready: !!v.ready, jobs: (Array.isArray(v.jobs) ? v.jobs : []).filter((j) => umaJobsOf(id).includes(j)), queue: Number(v.queue) || 0, running: !!v.running, tier: UMA_MODELS[id] };
      }
      const api = ['number', 'string'].includes(typeof data.api) ? { api: data.api } : {}; // the computer's API version
      return json({ online: !!data.ready, model: data.model, gpu: data.gpu || '', queue: data.queue, running: data.running, cached: data.cached, ...api, ...(Object.keys(models).length ? { models } : {}) }, { ...cors, 'Cache-Control': 'no-store' });
    } catch (e) {
      if (e.status === 503) return json({ online: false, configured: false }, cors);
      return json({ online: false }, cors);
    }
  }
  const country = request.cf?.country || '';
  if (UMA_BLOCKED.has(country)) throw fail(451, '按照模型许可要求遵守的出口管制规定，这个地区不能使用在线计算服务', 'Under the export control rules the model licences require us to follow, the online calculation service is not available in this region');
  if (key === 'POST /uma/jobs') {
    const raw = await request.text();
    if (raw.length > OCSR_BODY) throw fail(413, '请求内容过大', 'Request too large');
    let body;
    try { body = JSON.parse(raw || '{}'); } catch { throw fail(400, '请求不是合法的 JSON', 'The request is not valid JSON'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, '请求不是合法的 JSON', 'The request is not valid JSON');
    if (!IMAGE_JOBS.has(body.job) && raw.length > (body.job === 'crystal' ? CRYSTAL_BODY : 16000)) throw fail(413, '请求内容过大', 'Request too large');
    const job = String(body.job || 'ipea');
    const model = String(body.model || 'uma-s-1p2p1');
    if (!Object.hasOwn(UMA_MODELS, model)) throw fail(400, '没有这个在线模型', 'No such online model');
    if (!Object.hasOwn(UMA_COST, job)) throw fail(400, '没有这种计算', 'No such calculation');
    if (!umaJobsOf(model).includes(job)) throw fail(400, '这个模型不做这种计算', 'This model does not do that calculation');
    const tier = UMA_MODELS[model];
    if (model === 'dbcata' && !dbcataOn(env)) throw fail(503, 'DBCata 通道还没有开放', 'The DBCata lane is not open yet', 'not_open');
    // A tick in a browser is how a visitor confirms academic use; a program cannot give that, so the API leaves these models out.
    if (tier === 'asl' && api) throw fail(403, '该 MACE 模型采用学术软件许可（ASL），仅在网站的在线模型页提供', V1_ASL, 'licence');
    if (tier === 'asl' && body.academic !== true) throw fail(400, '该 MACE 模型采用学术软件许可（ASL），请先勾选“只用于学术、非商业研究”');
    // Structure: exactly one of SMILES and XYZ; a reaction brings its species in params.reaction instead.
    const given = (v) => v !== undefined && v !== null && v !== '';
    const out = {};
    if (job === 'rxn') {
      if (given(body.smiles) || given(body.xyz)) throw fail(400, '反应计算的物种写在反应 SMILES 里，不要另给 SMILES 或 XYZ', "A reaction's species go in the reaction SMILES; do not also give SMILES or XYZ");
    } else if (job === 'pmd') {
      if (given(body.smiles) || given(body.xyz)) throw fail(400, '蛋白质动力学按 PDB 编号取结构，不要另给 SMILES 或 XYZ', 'Protein MD takes its structure by PDB ID; do not also give SMILES or XYZ');
    } else if (job === 'qflow') {
      if (given(body.smiles) || given(body.xyz)) throw fail(400, 'quacc 批量计算的分子写在参数 items 里，不要另给 SMILES 或 XYZ', 'A quacc batch takes its molecules in params.items; do not also give SMILES or XYZ');
    } else if (job === 'qslab') {
      if (given(body.smiles) || given(body.xyz)) throw fail(400, '表面能计算按金属元素建结构，不要另给 SMILES 或 XYZ', 'Surface energies build the structure from the metal; do not also give SMILES or XYZ');
    } else if (job === 'docseg') {
      if (given(body.smiles) || given(body.xyz)) throw fail(400, '整页找结构读的是一页图片（参数 page），不要另给 SMILES 或 XYZ', 'Page segmentation reads one page image in params.page; do not also give SMILES or XYZ');
      if (given(body.charge) && Number(body.charge) !== 0 || given(body.spin) && Number(body.spin) !== 1) throw fail(400, '结构识别读的是图片，不要给电荷和自旋多重度', 'Structure recognition reads images; do not give a charge or spin multiplicity');
    } else if (job === 'ocsr') {
      if (given(body.smiles) || given(body.xyz)) throw fail(400, '结构识别读的是图片（参数 images），不要另给 SMILES 或 XYZ', 'Structure recognition reads the images in params.images; do not also give SMILES or XYZ');
      if (given(body.charge) && Number(body.charge) !== 0 || given(body.spin) && Number(body.spin) !== 1) throw fail(400, '结构识别读的是图片，不要给电荷和自旋多重度', 'Structure recognition reads images; do not give a charge or spin multiplicity');
    } else if (job === 'crystal') {
      if (given(body.smiles) || given(body.xyz)) throw fail(400, '请在 params.structure 中提交 POSCAR 或 CIF，不要附上 SMILES 或 XYZ', 'Submit POSCAR or CIF in params.structure without SMILES or XYZ');
      if ((given(body.charge) && Number(body.charge) !== 0) || (given(body.spin) && Number(body.spin) !== 1)) throw fail(400, '晶体计算只接受电荷 0 和自旋多重度 1', 'Crystal calculations require charge 0 and multiplicity 1');
    } else if (job === 'phon') {
      if (given(body.smiles) || given(body.xyz)) throw fail(400, '声子计算的晶体写在参数里（preset，或 structure 的 POSCAR / CIF），不要另给 SMILES 或 XYZ', 'A phonon job takes its crystal in params (preset, or POSCAR / CIF text in structure); do not also give SMILES or XYZ');
      if (given(body.charge) && Number(body.charge) !== 0 || given(body.spin) && Number(body.spin) !== 1) throw fail(400, '声子计算的晶体是中性的，不要给电荷和自旋多重度', 'A phonon job takes a neutral crystal; do not give a charge or spin multiplicity');
    } else if (job === 'adsgen') {
      if (given(body.smiles) || given(body.xyz)) throw fail(400, 'DBCata 按两种金属、比例、晶面和吸附物自己搭结构，不接受上传的 SMILES 或 XYZ', 'DBCata builds the structure itself from the two metals, the ratio, the facet and the adsorbate; it takes no SMILES or XYZ', 'out_of_domain');
    } else if (given(body.smiles) === given(body.xyz)) {
      throw fail(400, given(body.smiles) ? 'SMILES 和 XYZ 只能给一个' : '请给出分子的 SMILES 或 XYZ 结构', given(body.smiles) ? 'Give either SMILES or XYZ, not both' : "Give the molecule's SMILES or XYZ structure");
    } else if (given(body.smiles)) {
      const smiles = String(body.smiles).trim();
      if (!SMILES_RE.test(smiles)) throw fail(400, 'SMILES 含有不支持的字符或太长', 'The SMILES contains unsupported characters or is too long');
      out.smiles = smiles;
    } else {
      if (UMA_SMILES_ONLY.has(job) || (job === 'polar' && body.params?.average === true)) throw fail(400, '这项计算要从 SMILES 生成结构，不接受 XYZ', 'This calculation builds its structures from SMILES and does not take XYZ');
      out.xyz = umaXyz(body.xyz);
    }
    if (TS_JOBS.has(job) && !out.xyz) throw fail(400, '过渡态计算要给 XYZ 坐标（过渡态的猜测结构，或反应物）：从 SMILES 生成的是能量极小点，不是过渡态', 'Transition-state jobs need XYZ coordinates (a guess of the TS, or the reactant): a structure built from SMILES is a minimum, not a TS');
    const xyzAtoms = (t) => t.split('\n').slice(2, 2 + Number(t.split('\n')[0])).map((l) => l.trim().split(/\s+/)[0]);
    if (TS_JOBS.has(job)) {
      const n = xyzAtoms(out.xyz).length;
      if (n < 2 || n > TS_MAX_ATOMS) throw fail(400, `过渡态计算要 2 到 ${TS_MAX_ATOMS} 个原子`, `Transition-state jobs take 2 to ${TS_MAX_ATOMS} atoms`);
    }
    Object.assign(out, { job, model }); // the same field order as API v2, so old requests reach the computer unchanged
    for (const [k, lo, hi] of [['charge', -2, 2], ['spin', 1, 4]]) {
      const rawValue = body[k];
      if (rawValue === undefined || rawValue === null || rawValue === '') continue;
      const v = ['number', 'string'].includes(typeof rawValue) ? Number(rawValue) : NaN;
      if (!Number.isInteger(v) || v < lo || v > hi) throw fail(400, '电荷和自旋多重度必须为整数，范围分别为 -2 到 2 和 1 到 4', 'Charge and spin multiplicity must be integers between -2 and 2 and between 1 and 4, respectively');
      out[k] = v;
    }
    if (!UMA_CHARGED.has(model) && ((out.charge ?? 0) !== 0 || (out.spin ?? 1) !== 1)) throw fail(400, '这个模型只算中性闭壳层分子：电荷要为 0，自旋多重度为 1', 'This model takes neutral closed-shell molecules only: charge 0 and multiplicity 1');
    if (UMA_CLOSED.has(model) && (out.spin ?? 1) !== 1) throw fail(400, '这个模型只算闭壳层分子（离子可以，自由基不行）：自旋多重度要为 1', 'This model takes closed-shell molecules only (ions are fine, radicals are not): multiplicity 1');
    const params = job === 'adsgen' ? dbcataParams(body.params) : umaParams(job, body.params);
    if (job === 'ocsr' && params.hand_drawn !== undefined) {
      if (model !== 'decimer') throw fail(400, '手写结构的模型只有 DECIMER 有', 'Only DECIMER has a model for hand-drawn structures');
      if (!params.hand_drawn) delete params.hand_drawn; // false is the default: one form, so the computer's cache finds it
    }
    if (job === 'neb' && xyzAtoms(params.product_xyz).join(' ') !== xyzAtoms(out.xyz).join(' ')) throw fail(400, '产物要和反应物是同样的原子、同样的顺序', 'The product must have the same atoms as the reactant, in the same order');
    if (job === 'phon') {
      if (('preset' in params) === ('structure' in params)) throw fail(400, '声子计算要给一个预设晶体（preset）或者一段 POSCAR / CIF（structure），二者选一', 'A phonon job takes either a preset crystal (preset) or POSCAR / CIF text (structure), not both and not neither');
      if (model === 'phonopy-emt' && params.preset && !PHONON.emt.includes(params.preset)) throw fail(400, `EMT 只算 ${PHONON.emt.join('、')} 七种 fcc 金属`, `EMT does only the seven fcc metals ${PHONON.emt.join(', ')}`);
    }
    if (Object.keys(params).length) out.params = params;
    // Conformer-averaged polarisability and the thermochemistry options need frequency runs: 5 uses each.
    // Protein MD longer than the default 20 ps holds the GPU longer: 10 uses.
    const cost = QUACC_JOBS[model] ? quaccCost(model, job, params) : job === 'ocsr' ? params.images.length * UMA_COST.ocsr : job === 'adsgen' ? dbcataCost(params)
      : job === 'crystal' ? CRYSTAL_COSTS[params.relax ?? 'none']
      : job === 'pmd' && (params.ps ?? 20) > 20 ? 10 : (job === 'polar' && params.average) || (['rxn', 'bde', 'pa'].includes(job) && params.thermo) ? 5 : UMA_COST[job];
    let email = api ? api.email : null, pro = api ? api.pro : false;
    if (!api && bearer(request)) {
      try { ({ email, pro } = (await authAccess(env, request)).access); }
      catch (e) { if (e.status !== 401) throw e; }
    }
    let counter, limit, used, more = '', moreEn = '';
    if (tier === 'asl') { // the same for everyone: an account or a paid plan must not buy more of an academic-only model
      [counter, limit, used] = [`asl:${ip}`, Number(env.ASL_DAILY || 40), '今天的 MACE 计算次数已用完'];
    } else if (pro) { // the three allowances: Pro supporters, free accounts, anonymous visitors
      [counter, limit, used] = [`uma:${email}`, Number(env.UMA_DAILY_PRO || 200), '今天的在线模型计算次数已用完'];
    } else if (email) {
      [counter, limit, used, more, moreEn] = [`uma:${email}`, Number(env.UMA_DAILY_ACCOUNT || 100), '今天的在线模型计算次数已用完', '，Pro 支持者每天更多', '; Pro supporters get more'];
    } else {
      [counter, limit, used, more] = [`uma:${ip}`, Number(env.UMA_DAILY || 40), '今天的在线模型计算次数已用完', '，登录免费账号每天更多'];
    }
    // Programs together get a share of the day, so scripts cannot crowd the site's own visitors off one home GPU.
    const total = api ? Math.max(0, Number(env.API_DAILY_TOTAL ?? 2000) || 0) : 0;
    const giveBack = async () => {
      if (total) await env.DB.batch([refundStmt(env, counter, cost), refundStmt(env, 'v1:all', cost)]).catch(() => {});
      else await refund(env, counter, cost);
    };
    // A job costs UMA_COST uses at once; one that does not fit in what is left is refused and costs nothing.
    let n, reset;
    if (total) {
      const t = now();
      const [userRes, allRes] = await env.DB.batch([
        bumpStmt(env, counter, 86400, cost, t),
        bumpStmt(env, 'v1:all', 86400, cost, t)
      ]);
      ({ n, reset } = userRes.results[0]);
      const allN = allRes.results[0].n;
      if (n > limit) {
        await giveBack();
        const left = Math.max(0, limit - (n - cost));
        if (!left) throw fail(429, `${used}（每天 ${limit} 次${more}），明天再来`, `Today's online model uses are used up (${limit} a day${moreEn}); come back tomorrow`, 'quota_exceeded');
        throw fail(429, `今天还剩 ${left} 次，这项计算要用 ${cost} 次（每天 ${limit} 次${more}）；换一项花费少的计算，或明天再来`, `${left} uses left today and this calculation needs ${cost} (${limit} a day${moreEn}); choose a cheaper calculation or come back tomorrow`, 'quota_exceeded');
      }
      if (allN > total) {
        await giveBack();
        throw fail(429, '今天通过 API 提交的计算已经到了总量上限，明天再来，或者到网站的在线模型页上算', 'The API as a whole has reached its total for today; come back tomorrow, or use the online models page of the site', 'api_busy');
      }
    } else {
      ({ n, reset } = await bumpWindow(env, counter, 86400, cost));
      if (n > limit) {
        await refund(env, counter, cost);
        const left = Math.max(0, limit - (n - cost));
        if (!left) throw fail(429, `${used}（每天 ${limit} 次${more}），明天再来`, `Today's online model uses are used up (${limit} a day${moreEn}); come back tomorrow`, 'quota_exceeded');
        throw fail(429, `今天还剩 ${left} 次，这项计算要用 ${cost} 次（每天 ${limit} 次${more}）；换一项花费少的计算，或明天再来`, `${left} uses left today and this calculation needs ${cost} (${limit} a day${moreEn}); choose a cheaper calculation or come back tomorrow`, 'quota_exceeded');
      }
    }
    out.who = await visitorId(env, email || ip); // one job at a time per visitor, checked on the computer
    let status, data;
    try {
      ({ status, data } = await umaOrigin(env, '/jobs', { method: 'POST', body: JSON.stringify(out) }));
    } catch {
      await giveBack();
      throw fail(503, '站长的 GPU 现在离线，请稍后再试', "The site owner's GPU is offline right now, try again later", 'offline');
    }
    if (status >= 400) { // refused on the computer (busy visitor, full queue, unknown element): not counted
      await giveBack();
      if (status === 429) throw fail(429, '你已经有一个任务在排队或计算，等它完成再提交下一个', 'You already have a job queued or running; wait for it to finish before submitting the next one', 'job_in_progress');
      throw fail(status >= 500 ? 503 : 400, data.error ? `计算服务：${data.error}` : '计算服务暂时不可用', data.error ? `Calculation service: ${data.error}` : 'The calculation service is not available right now');
    }
    if (api) { // a program cannot see the site's counter, so the answer says what the job cost and what is left
      const usage = { used: Math.min(n, limit), limit, remaining: Math.max(0, limit - n), reset };
      // For the account page: which key ran what and what it cost. Never the molecule.
      const logJob = env.DB.prepare('INSERT INTO api_jobs (id, email, key_id, model, job, cost, cached, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)')
        .bind(typeof data.id === 'string' ? data.id.slice(0, 16) : '', api.email, api.key || '', model, job, cost, data.cached ? 1 : 0, now()).run().catch((e) => console.error('api_jobs', e));
      if (ctx?.waitUntil) ctx.waitUntil(logJob);
      else await logJob;
      return json({ ...data, cost, usage }, { ...cors, ...rateHeaders(usage) }, status);
    }
    return json(data, cors, status);
  }
  const m = /^\/uma\/jobs\/([0-9a-f]{16})$/.exec(path);
  if (request.method === 'GET' && m) {
    const { n, reset } = await bumpWindow(env, api ? `v1-poll:${api.email}` : `uma-poll:${ip}`, 3600);
    if (n > 1200) {
      const retryAfter = Math.max(1, reset - now());
      throw fail(429, '查询太频繁，请稍后再试', 'Too many requests, try again later', undefined, { 'Retry-After': String(retryAfter) });
    }
    try {
      const { status, data } = await umaOrigin(env, `/jobs/${m[1]}`);
      if (status === 404) throw fail(404, '没有找到这个任务（完成后保留一小时）', 'No such job (finished jobs are kept for an hour)');
      return json(data, { ...cors, 'Cache-Control': 'no-store' }, status);
    } catch (e) {
      if (e.status) throw e;
      throw fail(503, '站长的 GPU 现在离线，请稍后再试', "The site owner's GPU is offline right now, try again later", 'offline');
    }
  }
  throw fail(404, '没有这个接口', 'No such endpoint');
}

// ── API keys and the compute API for programs (/v1) ─────────────────────
// A free account makes its own keys on the account page. A key is shown once, when it is made: the table keeps its SHA-256
// and its first characters (so the page can tell keys apart). Revoking a key deletes its row.
// /v1 is the same queue as /uma, reached with a key instead of a browser session: any origin may call it, the uses are the
// account's own daily allowance (shared with what it uses on the site), and only models whose licence allows it are offered.
const KEY_PREFIX = 'mola_', MAX_KEYS = 3;
const KEY_RE = /^mola_[A-Za-z0-9_-]{43}$/;
const V1_DOCS = 'https://molastria.com/api/#compute';
const V1_ASL = 'This MACE model uses the Academic Software License (ASL) and is available only on the online models page';
const V1_NOTE = {
  zh: '算力是站长电脑上的 RTX 2080，尽力而为，可能离线；不要用在有时限的任务上。',
  en: "The compute is the RTX 2080 in the site owner's computer: best effort, and it may be offline. Do not build anything with a deadline on it."
};
const V1_CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Expose-Headers': 'X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After',
  'Access-Control-Max-Age': '86400'
};
const V1_CODES = { 400: 'invalid_request', 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 413: 'too_large', 429: 'too_many_requests', 451: 'region', 503: 'unavailable' };
const rateHeaders = (u) => ({ 'X-RateLimit-Limit': String(u.limit), 'X-RateLimit-Remaining': String(u.remaining), 'X-RateLimit-Reset': String(u.reset) });
const v1Models = Object.keys(UMA_MODELS).filter((id) => UMA_MODELS[id] !== 'asl');
const v1Costs = Object.fromEntries(Object.entries(UMA_COST).filter(([job]) => v1Models.some((id) => umaJobsOf(id).includes(job))));

const JOBS_SHOWN = 10, JOBS_KEPT_DAYS = 30;
/** Prepared statements for an account's API keys, today's allowance, and latest key jobs. */
function keyListStmts(env, email, t) {
  return [
    env.DB.prepare(
      `SELECT substr(k.hash, 1, 16) AS id, k.prefix, k.name, k.created, k.last_used,
         (SELECT COALESCE(SUM(j.cost), 0) FROM api_jobs j WHERE j.email = k.email AND j.key_id = substr(k.hash, 1, 16) AND j.created > ?2) AS used_24h
       FROM api_keys k WHERE k.email = ?1 ORDER BY k.created, k.rowid`
    ).bind(email, t - 86400),
    env.DB.prepare('SELECT n, reset FROM throttle WHERE key = ?1 AND reset >= ?2').bind(`uma:${email}`, t),
    env.DB.prepare(
      `SELECT j.id, j.model, j.job, j.cost, j.cached, j.created, k.prefix AS key_prefix, k.name AS key_name
       FROM api_jobs j LEFT JOIN api_keys k ON k.email = j.email AND substr(k.hash, 1, 16) = j.key_id
       WHERE j.email = ?1 ORDER BY j.created DESC, j.rowid DESC LIMIT ?2`
    ).bind(email, JOBS_SHOWN)
  ];
}
function keysPayload(env, a, [keysRes, winRes, jobsRes], extra = {}) {
  const limit = Number(a.pro ? env.UMA_DAILY_PRO || 200 : env.UMA_DAILY_ACCOUNT || 100);
  const w = winRes.results[0] || { n: 0, reset: 0 };
  const jobs = jobsRes.results.map((j) => ({ ...j, cached: !!j.cached }));
  return { ...extra, keys: keysRes.results, max: MAX_KEYS, usage: { used: Math.min(w.n, limit), limit, remaining: Math.max(0, limit - w.n), reset: w.reset }, jobs };
}

// ── is the GPU there? ───────────────────────────────────────────────────
// The scheduled task asks the computer every 15 minutes and keeps per-day counts in one row (status.uptime), so the public
// answer costs one small read however often it is asked. "Best effort" is then a number anyone can check.
const UPTIME_SLOT = 900, UPTIME_KEPT_DAYS = 35, UPTIME_SHOWN_DAYS = 7;
const dayOf = (t) => new Date(t * 1000).toISOString().slice(0, 10);
async function uptimeRow(env) {
  const row = await env.DB.prepare("SELECT body FROM status WHERE name = 'uptime'").first();
  try { const v = JSON.parse(row?.body || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
async function probeUptime(env) {
  if (!env.UMA_ORIGIN || !env.UMA_SERVER_SECRET) return null; // no computer set up: nothing to record
  const t = now(), slot = t - (t % UPTIME_SLOT);
  const state = await uptimeRow(env);
  if (state.last?.slot === slot) return state; // this quarter of an hour is already counted
  let online = false, gpu = '';
  try {
    const { status, data } = await umaOrigin(env, '/health');
    online = status === 200 && !!data?.ready;
    gpu = online ? String(data.gpu || '').slice(0, 80) : '';
  } catch { /* offline */ }
  const days = state.days && typeof state.days === 'object' ? state.days : {};
  const today = dayOf(slot), [up, n] = Array.isArray(days[today]) ? days[today] : [0, 0];
  days[today] = [up + (online ? 1 : 0), n + 1];
  // The first probe of a day also forgets job records older than a month.
  if (!n) await env.DB.prepare('DELETE FROM api_jobs WHERE created < ?1').bind(t - JOBS_KEPT_DAYS * 86400).run();
  const oldest = dayOf(slot - UPTIME_KEPT_DAYS * 86400);
  for (const d of Object.keys(days)) if (d < oldest) delete days[d];
  const next = { last: { slot, online, gpu: gpu || state.last?.gpu || '' }, days };
  await env.DB.prepare("INSERT INTO status (name, body, updated) VALUES ('uptime', ?1, ?2) ON CONFLICT(name) DO UPDATE SET body = ?1, updated = ?2").bind(JSON.stringify(next), t).run();
  return next;
}
function uptimeView(state) {
  const t = now(), days = [];
  let up = 0, n = 0;
  for (let i = UPTIME_SHOWN_DAYS - 1; i >= 0; i--) {
    const date = dayOf(t - i * 86400), [u, c] = Array.isArray(state.days?.[date]) ? state.days[date] : [0, 0];
    up += u; n += c;
    days.push({ date, samples: c, ratio: c ? Math.round((u / c) * 1000) / 1000 : null });
  }
  const fresh = state.last && t - state.last.slot < 3 * UPTIME_SLOT; // a missed probe or two is not "offline"; an old answer is "unknown"
  return {
    online: fresh ? !!state.last.online : null, checked: state.last?.slot || null, gpu: state.last?.gpu || '',
    uptime: { window_days: UPTIME_SHOWN_DAYS, every_minutes: UPTIME_SLOT / 60, samples: n, ratio: n ? Math.round((up / n) * 1000) / 1000 : null, days },
    note: V1_NOTE
  };
}
const KEY_EMAIL_SQL = '(SELECT email FROM api_keys WHERE hash = ?1)';
/** The account behind this request's API key. Only keys are taken here, never the sign-in token of a browser. */
async function keyOwner(env, request, ctx = null) {
  const key = bearer(request);
  if (!key) throw fail(401, '请在请求头里带上 API key：Authorization: Bearer mola_…', 'Send your API key in the request header: Authorization: Bearer mola_…');
  const hash = KEY_RE.test(key) ? await sha256(key) : '';
  const row = hash && await env.DB.prepare('SELECT substr(hash, 1, 16) AS id, email, prefix, name, created, last_used FROM api_keys WHERE hash = ?1').bind(hash).first();
  if (!row) throw fail(401, '这个 API key 无效或已撤销，在账号页可以重新生成', 'This API key is not valid or has been revoked; make a new one on the account page');
  const t = now();
  if (!row.last_used || row.last_used < t - 3600) {
    const touch = env.DB.prepare('UPDATE api_keys SET last_used = ?2 WHERE hash = ?1').bind(hash, t).run().catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(touch);
    else await touch;
  }
  return row;
}
/** API key lookup, four entitlement queries, and optional route read statements in one D1 batch. */
async function keyAccess(env, request, ctx = null, extra = null) {
  const key = bearer(request);
  if (!key) throw fail(401, '请在请求头里带上 API key：Authorization: Bearer mola_…', 'Send your API key in the request header: Authorization: Bearer mola_…');
  const hash = KEY_RE.test(key) ? await sha256(key) : '';
  if (!hash) throw fail(401, '这个 API key 无效或已撤销，在账号页可以重新生成', 'This API key is not valid or has been revoked; make a new one on the account page');
  const t = now();
  const extraStmts = typeof extra === 'function' ? extra(KEY_EMAIL_SQL, hash, t) : (extra || []);
  const res = await env.DB.batch([
    env.DB.prepare('SELECT substr(hash, 1, 16) AS id, email, prefix, name, created, last_used FROM api_keys WHERE hash = ?1').bind(hash),
    ...accessStmts(env, KEY_EMAIL_SQL, [hash], t),
    ...extraStmts
  ]);
  const owner = res[0].results[0];
  if (!owner) throw fail(401, '这个 API key 无效或已撤销，在账号页可以重新生成', 'This API key is not valid or has been revoked; make a new one on the account page');
  if (!owner.last_used || owner.last_used < t - 3600) {
    const touch = env.DB.prepare('UPDATE api_keys SET last_used = ?2 WHERE hash = ?1').bind(hash, t).run().catch(() => {});
    if (ctx?.waitUntil) ctx.waitUntil(touch);
    else await touch;
  }
  return { owner, access: await resolveAccess(env, owner.email, res.slice(1, 5), t), extra: res.slice(5) };
}
async function v1(request, env, path, ip, ctx = null) {
  const cors = V1_CORS;
  const key = `${request.method} ${path}`;
  if (key === 'GET /v1') { // what this is and where the documentation lives; needs no key
    return json({
      service: 'molastria-compute', version: 1, docs: V1_DOCS, auth: 'Authorization: Bearer mola_…', note: V1_NOTE,
      endpoints: ['GET /v1/status', 'GET /v1/me', 'GET /v1/models', 'POST /v1/jobs', 'GET /v1/jobs/{id}']
    }, cors);
  }
  if (key === 'GET /v1/status') { // public and cheap: one row, and a browser may keep the answer for five minutes
    return new Response(JSON.stringify(uptimeView(await uptimeRow(env))), { headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
  }
  if (env.API_COMPUTE === '0') throw fail(503, '计算接口暂时关闭', 'The compute API is switched off for now');
  if (UMA_BLOCKED.has(request.cf?.country || '')) throw fail(451, '按照模型许可要求遵守的出口管制规定，这个地区不能使用在线计算服务', 'Under the export control rules the model licences require us to follow, the online calculation service is not available in this region');
  if (key === 'GET /v1/me') {
    const { owner, access: a, extra } = await keyAccess(env, request, ctx, (emailExpr, hash, t) => [
      env.DB.prepare(`SELECT n, reset FROM throttle WHERE key = 'uma:' || ${emailExpr} AND reset >= ?2`).bind(hash, t)
    ]);
    const pro = a.pro;
    const limit = Number(pro ? env.UMA_DAILY_PRO || 200 : env.UMA_DAILY_ACCOUNT || 100);
    const w = extra[0].results[0] || { n: 0, reset: 0 };
    const usage = { used: Math.min(w.n, limit), limit, remaining: Math.max(0, limit - w.n), reset: w.reset };
    return json({ tier: pro ? 'pro' : 'free', usage, key: { prefix: owner.prefix, name: owner.name, created: owner.created } }, { ...cors, ...rateHeaders(usage) });
  }
  if (key === 'POST /v1/jobs') {
    const { owner, access: a } = await keyAccess(env, request, ctx);
    return uma(request, env, cors, '/uma/jobs', ip, { email: owner.email, pro: a.pro, key: owner.id }, ctx);
  }
  const owner = await keyOwner(env, request, ctx);
  if (key === 'GET /v1/models') {
    if (!(await allow(env, `v1-poll:${owner.email}`, 1200, 3600))) throw fail(429, '查询太频繁，请稍后再试', 'Too many requests, try again later');
    let health = null;
    try {
      const { status, data } = await umaOrigin(env, '/health');
      if (status === 200 && data && typeof data === 'object') health = data;
    } catch { /* offline, or not set up: the list below still says what exists */ }
    const live = health?.models && typeof health.models === 'object' ? health.models : {};
    const models = v1Models.filter((id) => id !== 'dbcata' || dbcataOn(env)).map((id) => {
      const v = live[id] && typeof live[id] === 'object' ? live[id] : {};
      return { id, ready: !!v.ready, queue: Number(v.queue) || 0, charged: UMA_CHARGED.has(id), ...(UMA_CLOSED.has(id) ? { closed_shell: true } : {}), jobs: umaJobsOf(id).filter((j) => !Array.isArray(v.jobs) || v.jobs.includes(j)) };
    });
    const costs = dbcataOn(env) ? v1Costs : Object.fromEntries(Object.entries(v1Costs).filter(([job]) => job !== 'adsgen'));
    const more = dbcataOn(env) ? { dbcata_costs: { adsgen: 3, adsgen_polish: 5 } } : {};
    return json({ online: !!health?.ready, gpu: String(health?.gpu || ''), models, costs, cost_with_thermo: 5, crystal_costs: CRYSTAL_COSTS, quacc_costs: { per_molecule: QUACC_ITEM_COST, psi4_per_molecule: 2, qslab: 3, qslab_max_index_2: 5 }, ...more, note: V1_NOTE }, cors);
  }
  if (request.method === 'GET' && /^\/v1\/jobs\/[0-9a-f]{16}$/.test(path)) {
    return uma(request, env, cors, path.replace('/v1/', '/uma/'), ip, { email: owner.email, pro: false, key: owner.id }, ctx);
  }
  throw fail(404, '没有这个接口', 'No such endpoint');
}

// ── routes ──────────────────────────────────────────────────────────────
// ── cloud sync ──────────────────────────────────────────────────────────
// Each signed-in account keeps a few of the site's localStorage records (favourites, self-checks, the Study Desk, review cards;
// the list is public/sync/sync-core.js) as opaque text, one row per record. Versions are counted per account, so "what changed
// since version N" is one query. A device sends back the version it last saw (base); a row someone else changed in between is
// not overwritten but returned, and the device merges and tries again. The Worker never parses the records (10 ms CPU).
// Space: SYNC_FREE_KB for free accounts (0 = Pro only), SYNC_PRO_KB for Pro supporters.
const SYNC_KEY = /^[a-z0-9-]{1,48}$/, SYNC_MAX_KEYS = 32, SYNC_MAX_ITEM = 1_500_000, SYNC_MAX_BODY = 3_200_000;
const utf8 = (s) => new TextEncoder().encode(s).length;
const syncLimitOf = (env, a) => ({ pro: a.pro, limit: 1024 * Math.max(0, Number(a.pro ? env.SYNC_PRO_KB ?? 10240 : env.SYNC_FREE_KB ?? 1024) || 0) });
const syncStateFrom = (rows) => ({
  versions: Object.fromEntries(rows.map((r) => [r.key, r.v])),
  used: rows.reduce((n, r) => n + r.size, 0),
  cursor: rows.reduce((n, r) => Math.max(n, r.v), 0),
  updated: rows.reduce((n, r) => Math.max(n, r.updated), 0)
});
async function sync(request, env, cors, url) {
  if (request.method === 'GET') {
    const since = Math.max(0, Math.floor(Number(url.searchParams.get('since')) || 0));
    const { access: a, extra } = await authAccess(env, request, (emailExpr, hash, t) => [
      env.DB.prepare(
        `SELECT key, v, size, updated, CASE WHEN v > ?3 OR ?3 > COALESCE((SELECT MAX(v) FROM sync_items WHERE email = ${emailExpr}), 0) THEN body ELSE NULL END AS body FROM sync_items WHERE email = ${emailExpr}`
      ).bind(hash, t, since)
    ]);
    const { pro, limit } = syncLimitOf(env, a);
    if (!limit) throw fail(403, '云同步是 Pro 支持者的功能');
    const rows = extra[0].results;
    const state = syncStateFrom(rows);
    // a version newer than anything stored means the cloud copy was deleted (or this is another account's cursor): send all
    const items = rows.filter((r) => r.body !== null).map(({ key, v, body }) => ({ key, v, body }));
    return json({ ...state, items, limit, pro, reset: since > state.cursor }, cors);
  }
  const { email: me, access: a } = await authAccess(env, request);
  const { pro, limit } = syncLimitOf(env, a);
  if (request.method === 'DELETE') {
    const [, stateRes] = await env.DB.batch([
      env.DB.prepare('DELETE FROM sync_items WHERE email = ?1').bind(me),
      env.DB.prepare('SELECT key, v, size, updated FROM sync_items WHERE email = ?1').bind(me)
    ]);
    return json({ ok: true, ...syncStateFrom(stateRes.results), limit, pro }, cors);
  }
  if (!limit) throw fail(403, '云同步是 Pro 支持者的功能');
  if (request.method !== 'POST') throw fail(405, '不支持这种请求');
  const raw = await request.text();
  if (raw.length > SYNC_MAX_BODY) throw fail(413, '一次传的内容过大');
  let body;
  try { body = JSON.parse(raw); } catch { throw fail(400, '请求不是合法的 JSON'); }
  const items = Array.isArray(body?.items) ? body.items : [];
  if (!items.length || items.length > SYNC_MAX_KEYS) throw fail(400, '没有要同步的内容');
  const seen = new Set();
  const clean = items.map((it) => {
    const key = String(it?.key || ''), text = typeof it?.body === 'string' ? it.body : null;
    if (!SYNC_KEY.test(key) || seen.has(key) || text === null) throw fail(400, '同步的内容格式不对');
    seen.add(key);
    const size = utf8(text);
    if (size > SYNC_MAX_ITEM) throw fail(413, '有一份存档太大，没法同步');
    return { key, base: Math.max(0, Math.floor(Number(it.base) || 0)), body: text, size };
  });
  const t = now(), rlKey = `sync:${me}`, rlLimit = Number(env.SYNC_HOURLY || 360);
  // One statement per record: it is written only if the rate limit allows, the stored version is still the one the device
  // saw, and the account stays under its space and its number of records; the new version is one more than the account's newest.
  const stmt = 'INSERT INTO sync_items (email, key, v, body, size, updated) '
    + 'SELECT ?1, ?2, (SELECT COALESCE(MAX(v), 0) + 1 FROM sync_items WHERE email = ?1), ?3, ?4, ?5 '
    + 'WHERE (SELECT n FROM throttle WHERE key = ?9) <= ?10 '
    + 'AND ?6 = COALESCE((SELECT v FROM sync_items WHERE email = ?1 AND key = ?2), 0) '
    + 'AND (SELECT COALESCE(SUM(size), 0) FROM sync_items WHERE email = ?1 AND key <> ?2) + ?4 <= ?7 '
    + 'AND (SELECT COUNT(*) FROM sync_items WHERE email = ?1 AND key <> ?2) < ?8 '
    + 'ON CONFLICT (email, key) DO UPDATE SET v = excluded.v, body = excluded.body, size = excluded.size, updated = excluded.updated RETURNING key, v';
  const batchRes = await env.DB.batch([
    bumpStmt(env, rlKey, 3600, 1, t),
    ...clean.map((c) => env.DB.prepare(stmt).bind(me, c.key, c.body, c.size, t, c.base, limit, SYNC_MAX_KEYS, rlKey, rlLimit)),
    env.DB.prepare('SELECT key, v, size, updated FROM sync_items WHERE email = ?1').bind(me)
  ]);
  if (batchRes[0].results[0].n > rlLimit) throw fail(429, '同步得太频繁，请过一会儿再试');
  const done = batchRes.slice(1, 1 + clean.length);
  const state = syncStateFrom(batchRes[1 + clean.length].results);
  const saved = {};
  done.forEach((r) => { const row = r.results?.[0]; if (row) saved[row.key] = row.v; });
  const conflictItems = [], full = [];
  for (const c of clean) {
    if (c.key in saved) continue;
    if ((state.versions[c.key] || 0) !== c.base) conflictItems.push(c);
    else full.push(c.key); // the version matched, so it was the space (or the number of records)
  }
  const conflicts = [];
  if (conflictItems.length) {
    const keys = conflictItems.map((c) => c.key);
    const rows = (await env.DB.prepare(`SELECT key, v, body FROM sync_items WHERE email = ?1 AND key IN (${keys.map((_, i) => `?${i + 2}`).join(', ')})`).bind(me, ...keys).all()).results;
    const at = Object.fromEntries(rows.map((r) => [r.key, r]));
    for (const c of conflictItems) {
      const cur = at[c.key];
      conflicts.push(cur ? { key: c.key, v: cur.v, body: cur.body } : { key: c.key, v: 0, body: null });
    }
  }
  return json({ saved, conflicts, full, ...state, limit, pro }, cors);
}

// ── words the Network view did not know ─────────────────────────────────
// A visitor's browser keeps the searches the term table did not recognise (public/hub/net-misses.js); the first time it keeps
// a word it also reports it here once, unless the visitor turned that off. Only the word, how many browsers reported it and the
// last full-text hit count are kept: no IP, account, page or time of day beyond first/last. The filter is the browser's
// worthKeeping(), repeated so a hand-made request cannot store an address, an email or a long number. One limit for everybody
// (NET_MISS_HOURLY) instead of a per-IP counter, so nothing about who sent it lands in the throttle table either.
const MISS_LEN = 60, MISS_ROWS = 3000;
const missText = (q) => String(q ?? '').replace(/\s+/g, ' ').trim();
const missKey = (q) => missText(q).normalize('NFKC').toLowerCase();
function missWorth(q) {
  const s = missText(q);
  if ([...s].length < 2 || s.length > MISS_LEN) return false;
  if (/[\u0000-\u001f\u007f]/.test(s) || /[@/\\]|:\/\/|^www\./i.test(s)) return false;
  if (/\d{6,}/.test(s.replace(/[\s-]/g, ''))) return false;
  return true;
}
const missListStmts = (env) => [
  env.DB.prepare('SELECT shown AS q, n, hits, first, last FROM net_misses ORDER BY n DESC, last DESC LIMIT 300'),
  env.DB.prepare('SELECT COUNT(*) AS total FROM net_misses')
];
const missListFrom = ([wordsRes, countRes]) => ({
  words: wordsRes.results,
  total: Number(countRes.results[0]?.total || 0)
});
async function netMiss(env, body, cors) {
  const shown = missText(body.q);
  if (!missWorth(shown)) throw fail(400, '这个词不记');
  const hits = Math.max(0, Math.min(99999, Math.floor(Number(body.hits)) || 0));
  if (!(await allow(env, 'net-miss', Number(env.NET_MISS_HOURLY || 300), 3600))) throw fail(429, '提交太频繁，请稍后再试');
  const t = now();
  const row = await env.DB.prepare('INSERT INTO net_misses (term, shown, n, hits, first, last) VALUES (?1, ?2, 1, ?3, ?4, ?4) ON CONFLICT(term) DO UPDATE SET shown = ?2, n = n + 1, hits = ?3, last = ?4 RETURNING n')
    .bind(missKey(shown), shown, hits, t).first();
  // A new word may push the table over MISS_ROWS: the words reported least, longest ago, go first.
  if (row.n === 1) await env.DB.prepare('DELETE FROM net_misses WHERE term IN (SELECT term FROM net_misses ORDER BY n ASC, last ASC LIMIT MAX((SELECT COUNT(*) FROM net_misses) - ?1, 0))').bind(MISS_ROWS).run();
  return json({ ok: true }, cors);
}

// ── 联网网页搜索（Pro）────────────────────────────────────────────────
// The home page's 网上最匹配 asks free sources (OpenAlex, Wikipedia, PubChem, GitHub) from the browser; general web results
// cost money per query (Brave Search API), so they go through here: Pro only, a daily cap per person and a 30-day cap for
// the whole site so the bill has a ceiling. Only titles, addresses and plain-text snippets come back; nothing is stored.
const webText = (v, max) => {
  let t = String(v ?? '').replace(/&(?:quot|#0?39|amp|lt|gt|nbsp);/g, (m) => ({ '&quot;': '"', '&#39;': "'", '&#039;': "'", '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' })[m]);
  for (let prev = ''; prev !== t;) { prev = t; t = t.replace(/<[^<>]*>/g, ''); }
  return t.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
};
async function webSearch(request, env, cors, body) {
  const { email, access: a } = await authAccess(env, request);
  if (!a.pro) throw fail(403, '网页搜索只给 Pro 支持者');
  if (!env.BRAVE_SEARCH_KEY) throw fail(503, '网页搜索还没有开通');
  const q = String(body.q || '').replace(/\s+/g, ' ').trim();
  if (!q || q.length > 200) throw fail(400, '搜索词要在 1 到 200 个字之间');
  const daily = Number(env.WEB_DAILY_PRO || 50), monthly = Number(env.WEB_MONTHLY_ALL || 1500);
  const mine = `web:${email}`, all = 'web-all';
  const t = now();
  const [mineRes, allRes] = await env.DB.batch([
    bumpStmt(env, mine, 86400, 1, t),
    bumpStmt(env, all, 30 * 86400, 1, t)
  ]);
  const used = mineRes.results[0].n, allUsed = allRes.results[0].n;
  const refundBoth = () => env.DB.batch([refundStmt(env, mine), refundStmt(env, all)]).catch(() => {});
  if (used > daily) { await refundBoth(); throw fail(429, '今天的网页搜索次数用完了，明天再来'); }
  if (allUsed > monthly) { await refundBoth(); throw fail(503, '本月全站的网页搜索额度用完了'); }
  const lang = /[㐀-鿿]/.test(q) ? 'zh-hans' : 'en';
  let res;
  try {
    res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=8&safesearch=moderate&text_decorations=false&search_lang=${lang}`, {
      headers: { Accept: 'application/json', 'X-Subscription-Token': env.BRAVE_SEARCH_KEY },
    });
  } catch { res = null; }
  if (!res || !res.ok) {
    await refundBoth();
    if (res) await res.text().catch(() => {});
    throw fail(502, res?.status === 429 ? '网页搜索暂时太忙，请稍后再试' : '网页搜索暂时连不上');
  }
  const data = await res.json().catch(() => ({}));
  const results = (data.web?.results || []).slice(0, 8).map((r) => {
    let url = '';
    try { const u = new URL(r.url); if (u.protocol === 'https:' || u.protocol === 'http:') url = u.href; } catch { /* dropped */ }
    return { title: webText(r.title, 200), url, snippet: webText(r.description, 300), site: webText(r.profile?.name || r.meta_url?.hostname || '', 80) };
  }).filter((r) => r.title && r.url);
  return json({ results, used, limit: daily }, cors);
}

// ── 用 Google 登录 ─────────────────────────────────────────────────────
// OpenID Connect, authorization-code flow with PKCE. The site sends the browser to /auth/google/start (a plain navigation,
// so it comes before the origin check), Google sends it back to /auth/google/callback, and the worker swaps the code for an
// ID token over its own TLS connection to Google (with the client secret), so the token's signature need not be checked
// (OpenID Connect Core 3.1.3.7). Accounts are still keyed by email: a Google account whose verified email is the same as
// the one used with codes is the same account (Pro, cloud sync, API keys, purchases all carry over). The browser comes back
// to the page it left with a one-time handoff code after '#' (never sent to a server, kept out of Referer); the page trades
// it for an ordinary session token at POST /auth/google/finish. The state, PKCE verifier and nonce sit in a short-lived
// HttpOnly cookie on this domain, which ties the callback to the browser that started it (no login CSRF).
// Needs GOOGLE_CLIENT_ID (a var) and the secret GOOGLE_CLIENT_SECRET; without them the button stays hidden.
const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth', GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISS = ['https://accounts.google.com', 'accounts.google.com'];
const HANDOFF_SECONDS = 120, GOOGLE_COOKIE_SECONDS = 600;
const googleOn = (env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) => atob(String(s).replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(String(s).length / 4) * 4, '='));
const googleCookieName = (url) => (url.protocol === 'https:' ? '__Host-molastria-google' : 'molastria-google');
function googleCookie(url, value, maxAge) {
  return `${googleCookieName(url)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${url.protocol === 'https:' ? '; Secure' : ''}`;
}
function readCookie(request, name) {
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}
/** The page to come back to: only pages of the sites allowed to use this service (no open redirect), without its '#…'. */
function googleBack(env, raw) {
  let u;
  try { u = new URL(String(raw || '')); } catch { return ''; }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local))) return '';
  if (!list(env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).includes(u.origin)) return '';
  u.hash = '';
  return u.href;
}
const siteHome = (env) => `${list(env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).find((o) => o.startsWith('https://')) || 'https://molastria.com'}/pro/account.html`;
const redirect = (to, headers = {}) => new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...headers } });

async function googleStart(request, env, url) {
  const back = googleBack(env, url.searchParams.get('back'));
  if (!back) return reply(400, '回来的页面不对', {});
  if (!googleOn(env)) return redirect(`${back}#google-error=off`);
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  if (!(await allow(env, `google-start:${ip}`, 30, 3600))) return redirect(`${back}#google-error=busy`);
  const state = randomToken(), verifier = randomToken(), nonce = randomToken();
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID, redirect_uri: `${url.origin}/auth/google/callback`, response_type: 'code',
    scope: 'openid email', state, nonce, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account'
  });
  if (url.searchParams.get('lang') === 'en') q.set('hl', 'en'); else q.set('hl', 'zh-CN');
  const value = [state, verifier, nonce, b64url(new TextEncoder().encode(back))].join('.');
  return redirect(`${GOOGLE_AUTH}?${q}`, { 'Set-Cookie': googleCookie(url, value, GOOGLE_COOKIE_SECONDS) });
}

async function googleCallback(request, env, url) {
  const [state, verifier, nonce, backB64] = readCookie(request, googleCookieName(url)).split('.');
  let back = '';
  try { back = googleBack(env, new TextDecoder().decode(Uint8Array.from(fromB64url(backB64 || ''), (c) => c.charCodeAt(0)))); } catch { /* none */ }
  const clear = { 'Set-Cookie': googleCookie(url, '', 0) };
  const out = (frag) => redirect(`${back || siteHome(env)}#${frag}`, clear);
  if (!state || !back) return out('google-error=state'); // no cookie: started in another browser, or more than 10 minutes ago
  if (url.searchParams.get('error')) return out('google-error=denied'); // e.g. the person pressed Cancel at Google
  if (url.searchParams.get('state') !== state) return out('google-error=state');
  const code = url.searchParams.get('code') || '';
  if (!code || !googleOn(env)) return out('google-error=failed');
  let tok = null;
  try {
    const res = await fetch(GOOGLE_TOKEN, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: `${url.origin}/auth/google/callback`, grant_type: 'authorization_code', code_verifier: verifier })
    });
    tok = await res.json().catch(() => null);
    if (!res.ok) { console.error('google token exchange failed', res.status, tok?.error); tok = null; }
  } catch (e) { console.error('google token exchange failed', e); }
  let claims = null;
  try { claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(fromB64url(String(tok?.id_token || '').split('.')[1] || ''), (c) => c.charCodeAt(0)))); } catch { /* bad token */ }
  const t = now();
  if (!claims || !GOOGLE_ISS.includes(claims.iss) || claims.aud !== env.GOOGLE_CLIENT_ID || !(Number(claims.exp) > t) || claims.nonce !== nonce) return out('google-error=failed');
  const email = normEmail(claims.email);
  if (!email || claims.email_verified !== true) return out('google-error=unverified');
  const handoff = randomToken();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM handoffs WHERE expires < ?1').bind(t),
    env.DB.prepare('INSERT INTO handoffs (hash, email, expires) VALUES (?1, ?2, ?3)').bind(await sha256(handoff), email, t + HANDOFF_SECONDS)
  ]);
  return out(`google=${handoff}`);
}

/** Shared sign-in finalization: refreshes Stripe subscription & purchases and creates a session concurrently. */
async function finishSignIn(env, email, cors) {
  const [, , token] = await Promise.all([
    account(env, email, { fresh: true }).catch(() => {}), // a fresh look at Stripe; Stripe being down must not block signing in
    restorePurchases(env, email).catch(() => {}), // sections bought once, e.g. on another device
    createSession(env, email)
  ]);
  return json({ token, account: await accessView(env, email) }, cors);
}

/** POST /auth/google/finish {handoff}: the one-time code from the callback, traded once for a session token. */
async function googleFinish(env, body, cors) {
  const handoff = String(body.handoff || '');
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(handoff)) throw fail(400, 'Google 登录的交接码格式不对');
  const row = await env.DB.prepare('DELETE FROM handoffs WHERE hash = ?1 RETURNING email, expires').bind(await sha256(handoff)).first();
  if (!row || row.expires < now()) throw fail(400, 'Google 登录已过期，请再点一次“用 Google 登录”');
  return finishSignIn(env, row.email, cors);
}

async function route(request, env, cors) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  if (request.method === 'GET' && path === '/') return json({ ok: true, service: 'molastria-account' }, cors);
  if (request.method === 'GET' && path === '/me') {
    const month = monthKey();
    const { access: a, extra } = await authAccess(env, request, (emailExpr, hash, t) => [
      env.DB.prepare(`SELECT asks FROM usage WHERE email = ${emailExpr} AND month = ?3`).bind(hash, t, month),
      env.DB.prepare(`SELECT n, reset FROM throttle WHERE key = 'aifree:' || ${emailExpr} AND reset >= ?2`).bind(hash, t),
      env.DB.prepare(`SELECT product FROM purchases WHERE email = ${emailExpr} AND revoked = 0 ORDER BY product`).bind(hash, t),
      env.DB.prepare(`SELECT member FROM members WHERE owner = ${emailExpr} ORDER BY added`).bind(hash, t)
    ]);
    return json(viewFromBatch(env, a, month, extra), cors);
  }
  if (path === '/uma' || path.startsWith('/uma/')) return uma(request, env, cors, path, ip);
  if (path.startsWith('/premium/')) return premium(request, env, cors, path, url);
  if (path === '/sync') return sync(request, env, cors, url); // larger bodies than the rest, read there
  if (path === '/chat' || path.startsWith('/chat/')) return chatRoute(request, env, cors, path, url, ip, { fail, json, sha256, now, allow, bumpStmt, visitorId, randomToken }); // deploy/chat.js

  const raw = request.method === 'GET' ? '' : await request.text();
  // Hosted AI may carry photos, so it takes larger bodies than the rest.
  if (raw.length > (path === '/ai/chat' ? AI_MAX_BODY : Number(env.MAX_BODY || 200000))) throw fail(413, path === '/ai/chat' ? '内容太大：图片太多或太大，少附几张再试' : '请求内容过大');
  let body = {};
  if (raw) { try { body = JSON.parse(raw); } catch { throw fail(400, '请求不是合法的 JSON'); } }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, '请求内容必须是 JSON 对象');
  const key = `${request.method} ${path}`;

  if (key === 'POST /auth/checkout') {
    const id = String(body.session_id || '');
    if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id)) throw fail(400, '订单参考号格式不对');
    if (!(await allow(env, `checkout:${ip}`, 30, 3600))) throw fail(429, '请求太频繁，请稍后再试');
    const s = await stripe(env, `checkout/sessions/${id}`);
    if (!s) throw fail(404, '没有找到这笔订单');
    if (s.status !== 'complete' || !['paid', 'no_payment_required'].includes(s.payment_status)) throw fail(402, '这笔订单还没有完成付款');
    if (s.created < now() - 86400) throw fail(410, '确认页链接已过期，请用付款邮箱登录');
    const email = normEmail(s.customer_details?.email || s.customer_email);
    if (!email) throw fail(422, '订单里没有邮箱，请联系我们');
    if (s.mode !== 'subscription') {
      const product = productOf(env, s);
      if (!product) return json({ token: null, sponsor: true, email }, cors);
      // A section bought once: remember it, and sign the buyer in so the section opens right away.
      await recordPurchase(env, email, product, s);
      await account(env, email, { known: s.customer ? [s.customer] : [] }).catch(() => {});
      const token = await createSession(env, email);
      return json({ token, bought: product, account: await accessView(env, email) }, cors);
    }
    await account(env, email, { fresh: true, known: s.customer ? [s.customer] : [] });
    const token = await createSession(env, email);
    return json({ token, account: await accessView(env, email) }, cors);
  }

  if (key === 'POST /auth/start') {
    const email = normEmail(body.email);
    if (!email) throw fail(400, '邮箱格式不对');
    // A VIP card makes any email eligible; it is only marked used once the code from the email is entered.
    const card = body.card ? normCard(body.card) : null;
    const { ok, extra } = await allowAll(env, [
      { key: `start-ip:${ip}`, limit: 20, seconds: 3600 },
      { key: `start:${email}`, limit: 5, seconds: 3600 }
    ], card ? [env.DB.prepare('SELECT * FROM cards WHERE code = ?1').bind(card)] : []);
    if (!ok) throw fail(429, '验证码发送太频繁，请一小时后再试');
    if (body.card) {
      if (!card) throw fail(400, 'VIP 卡号格式不对，应该像 VIP-XXXX-XXXX-XXXX');
      checkUsableCard(extra[0].results[0] || null, email);
    }
    // Anyone may have a free account, so every valid email gets a code (and nobody learns who has paid).
    // Stripe is asked again on sign-in (/auth/verify), so someone who just paid does not wait for the 6-hour cache.
    const out = { ok: true };
    const code = sixDigits();
    await env.DB.prepare('INSERT INTO codes (email, hash, expires, tries, card) VALUES (?1, ?2, ?3, 0, ?4) ON CONFLICT(email) DO UPDATE SET hash = ?2, expires = ?3, tries = 0, card = ?4')
      .bind(email, await sha256(`${email}:${code}`), now() + CODE_MINUTES * 60, card).run();
    const [subject, text] = codeMail(code, body.lang === 'en');
    await sendMail(env, email, subject, text);
    if (env.DEV_SHOW_CODE === '1') out.devCode = code; // local testing only
    return json(out, cors);
  }

  if (key === 'POST /auth/verify') {
    const email = normEmail(body.email);
    const code = String(body.code || '').replace(/\D/g, '');
    if (!email || code.length !== 6) throw fail(400, '请填写邮箱和 6 位验证码');
    const t = now(), want = await sha256(`${email}:${code}`);
    const rlIp = `verify-ip:${ip}`, rlEmail = `verify:${email}`;
    const { ok, extra } = await allowAll(env, [
      { key: rlIp, limit: 30, seconds: 3600 },
      { key: rlEmail, limit: 15, seconds: 3600 }
    ], [
      env.DB.prepare(
        'DELETE FROM codes WHERE email = ?1 AND hash = ?2 AND expires >= ?3 AND tries < 5 '
        + 'AND (SELECT n FROM throttle WHERE key = ?4) <= 30 AND (SELECT n FROM throttle WHERE key = ?5) <= 15 RETURNING card'
      ).bind(email, want, t, rlIp, rlEmail),
      env.DB.prepare(
        'UPDATE codes SET tries = tries + 1 WHERE email = ?1 AND expires >= ?2 AND tries < 5 '
        + 'AND (SELECT n FROM throttle WHERE key = ?3) <= 30 AND (SELECT n FROM throttle WHERE key = ?4) <= 15 RETURNING hash'
      ).bind(email, t, rlIp, rlEmail),
      env.DB.prepare('SELECT 1 AS x FROM codes WHERE email = ?1 AND expires >= ?2').bind(email, t)
    ], t);
    if (!ok) throw fail(429, '尝试太频繁，请一小时后再试');
    const consumed = extra[0].results[0];
    if (!consumed) {
      if (extra[1].results[0]) throw fail(400, '验证码不对');
      if (extra[2].results[0]) throw fail(429, '尝试次数太多，请重新获取验证码');
      throw fail(400, '验证码已过期，请重新获取');
    }
    if (consumed.card) await redeem(env, email, consumed.card);
    return finishSignIn(env, email, cors);
  }

  if (key === 'GET /auth/google') return json({ on: googleOn(env) }, cors); // whether the page shows the Google button
  if (key === 'POST /auth/google/finish') return googleFinish(env, body, cors);

  if (key === 'POST /auth/signout') {
    const token = bearer(request);
    if (token) {
      const hash = await sha256(token);
      const removed = await env.DB.prepare('DELETE FROM sessions WHERE hash = ?1 RETURNING hash').bind(hash).first();
      if (removed) await chatRevoke(env, { sids: [hash] });
    }
    return json({ ok: true }, cors);
  }

  if (path === '/team/members' && (request.method === 'POST' || request.method === 'DELETE')) {
    const { email: me, access: a } = await authAccess(env, request);
    if (a.role !== 'owner') throw fail(403, '只有课题组版的购买者可以管理成员');
    const member = normEmail(body.email);
    if (!member) throw fail(400, '邮箱格式不对');
    if (member === me) throw fail(400, '你自己已经占用 1 个席位，不用再添加');
    const t = now(), month = monthKey();
    if (request.method === 'DELETE') {
      const [, ...viewRes] = await env.DB.batch([
        env.DB.prepare('DELETE FROM members WHERE member = ?1 AND owner = ?2').bind(member, me),
        ...viewStmts(env, me, t, month)
      ]);
      return json(viewFromBatch(env, a, month, viewRes), cors);
    }
    // One statement checks the limit and inserts, so two requests at once cannot both take the last seat.
    const [insRes, otherRes, ...viewRes] = await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO members (member, owner, added) SELECT ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM members WHERE owner = ?2) < ?4 AND NOT EXISTS (SELECT 1 FROM members WHERE member = ?1) RETURNING member'
      ).bind(member, me, t, a.seats - 1),
      env.DB.prepare('SELECT owner FROM members WHERE member = ?1').bind(member),
      ...viewStmts(env, me, t, month)
    ]);
    if (insRes.results[0]) {
      const [subject, text] = inviteMail(me);
      await sendMail(env, member, subject, text).catch(() => {}); // the seat counts even if the invitation bounces
    } else {
      const other = otherRes.results[0];
      if (other && other.owner !== me) throw fail(409, '这个邮箱已经在另一个课题组里');
      if (!other) throw fail(409, `席位已满：共 ${a.seats} 席，你自己占 1 席。可以在订阅管理里增加席位。`);
    }
    return json(viewFromBatch(env, a, month, viewRes), cors);
  }

  if (path === '/keys') { // API keys of the signed-in account, free or paid
    if (request.method === 'GET') {
      const { access: a, extra } = await authAccess(env, request, (emailExpr, hash, t) => [
        env.DB.prepare(
          `SELECT substr(k.hash, 1, 16) AS id, k.prefix, k.name, k.created, k.last_used,
             (SELECT COALESCE(SUM(j.cost), 0) FROM api_jobs j WHERE j.email = k.email AND j.key_id = substr(k.hash, 1, 16) AND j.created > ?3) AS used_24h
           FROM api_keys k WHERE k.email = ${emailExpr} ORDER BY k.created, k.rowid`
        ).bind(hash, t, t - 86400),
        env.DB.prepare(
          `SELECT n, reset FROM throttle WHERE key = 'uma:' || ${emailExpr} AND reset >= ?2`
        ).bind(hash, t),
        env.DB.prepare(
          `SELECT j.id, j.model, j.job, j.cost, j.cached, j.created, k.prefix AS key_prefix, k.name AS key_name
           FROM api_jobs j LEFT JOIN api_keys k ON k.email = j.email AND substr(k.hash, 1, 16) = j.key_id
           WHERE j.email = ${emailExpr} ORDER BY j.created DESC, j.rowid DESC LIMIT ?3`
        ).bind(hash, t, JOBS_SHOWN)
      ]);
      return json(keysPayload(env, a, extra), cors);
    }
    const { email: me, access: a } = await authAccess(env, request);
    if (request.method === 'POST') {
      const name = String(body.name || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
      const made = KEY_PREFIX + randomToken();
      const madeHash = await sha256(made), t = now(), rlKey = `keys:${me}`;
      // One statement checks the rate limit and key limit and inserts, so two requests at once cannot both take the last place.
      const [rlRes, insRes, ...listRes] = await env.DB.batch([
        bumpStmt(env, rlKey, 3600, 1, t),
        env.DB.prepare(
          'INSERT INTO api_keys (hash, email, prefix, name, created) SELECT ?1, ?2, ?3, ?4, ?5 '
          + 'WHERE (SELECT n FROM throttle WHERE key = ?6) <= 10 AND (SELECT COUNT(*) FROM api_keys WHERE email = ?2) < ?7 RETURNING prefix'
        ).bind(madeHash, me, made.slice(0, 10), name, t, rlKey, MAX_KEYS),
        ...keyListStmts(env, me, t)
      ]);
      if (rlRes.results[0].n > 10) throw fail(429, '生成得太频繁，请一小时后再试');
      if (!insRes.results[0]) throw fail(409, `每个账号最多 ${MAX_KEYS} 个 API key，先撤销一个不用的`);
      return json(keysPayload(env, a, listRes, { key: made }), cors);
    }
    if (request.method === 'DELETE') {
      const id = String(body.id || '');
      if (!/^[0-9a-f]{16}$/.test(id)) throw fail(404, '没有这个 API key');
      const t = now();
      const [delRes, ...listRes] = await env.DB.batch([
        env.DB.prepare('DELETE FROM api_keys WHERE email = ?1 AND substr(hash, 1, 16) = ?2 RETURNING prefix').bind(me, id),
        ...keyListStmts(env, me, t)
      ]);
      if (!delRes.results[0]) throw fail(404, '没有这个 API key');
      return json(keysPayload(env, a, listRes), cors);
    }
  }

  if (key === 'POST /cards/redeem') {
    const me = await signedIn(env, request);
    const code = normCard(body.code);
    if (!code) throw fail(400, 'VIP 卡号格式不对，应该像 VIP-XXXX-XXXX-XXXX');
    await redeem(env, me, code, { key: `redeem:${me}`, limit: 10, seconds: 3600, msg: '尝试太频繁，请一小时后再试' });
    return json(await accessView(env, me), cors);
  }

  if (path === '/admin/cards') {
    if (request.method === 'GET') {
      const { extra } = await signedInAdmin(env, request, undefined, [cardListStmt(env)]);
      return json({ cards: extra[0].results }, cors);
    }
    const me = await signedInAdmin(env, request);
    if (request.method === 'POST') {
      const count = Math.floor(Number(body.count) || 1);
      if (count < 1 || count > 50) throw fail(400, '一次可以生成 1–50 张');
      const days = body.days == null || body.days === '' ? null : Math.floor(Number(body.days));
      if (days !== null && !(days >= 1 && days <= 3650)) throw fail(400, '有效期应为 1–3650 天，或留空表示永久');
      const note = String(body.note || '').trim().slice(0, 80);
      const t = now(), created = [], seen = new Set();
      const ins = env.DB.prepare('INSERT INTO cards (code, days, note, created, created_by) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(code) DO NOTHING RETURNING code');
      let cards = [];
      while (created.length < count) {
        const need = count - created.length;
        const batchCodes = [];
        while (batchCodes.length < need) {
          const code = newCard();
          if (!seen.has(code)) { seen.add(code); batchCodes.push(code); }
        }
        const res = await env.DB.batch([...batchCodes.map((code) => ins.bind(code, days, note, t, me)), cardListStmt(env)]);
        for (let i = 0; i < batchCodes.length; i++) {
          const row = res[i].results[0];
          if (row) created.push(row.code);
        }
        cards = res[batchCodes.length].results;
      }
      return json({ created, cards }, cors);
    }
    if (request.method === 'DELETE') {
      const code = normCard(body.code);
      if (!code) throw fail(404, '没有这张 VIP 卡');
      // The redeemer loses exactly this card's days (their other cards still count).
      const [updRes, listRes] = await env.DB.batch([
        env.DB.prepare('UPDATE cards SET revoked = 1 WHERE code = ?1 RETURNING code').bind(code),
        cardListStmt(env)
      ]);
      if (!updRes.results[0]) throw fail(404, '没有这张 VIP 卡');
      return json({ cards: listRes.results }, cors);
    }
  }

  if (key === 'POST /net/miss') return netMiss(env, body, cors);
  if (key === 'POST /web/search') return webSearch(request, env, cors, body);
  if (path === '/admin/net-misses' && (request.method === 'GET' || request.method === 'DELETE')) {
    if (request.method === 'GET') {
      const { extra } = await signedInAdmin(env, request, '只有站长可以看全站没找到的词', missListStmts(env));
      return json(missListFrom(extra), cors);
    }
    await signedInAdmin(env, request, '只有站长可以看全站没找到的词');
    let delStmt;
    if (body.all === true) delStmt = env.DB.prepare('DELETE FROM net_misses');
    else if (missKey(body.term)) delStmt = env.DB.prepare('DELETE FROM net_misses WHERE term = ?1').bind(missKey(body.term));
    else throw fail(400, '要删哪个词？');
    const [, ...listRes] = await env.DB.batch([delStmt, ...missListStmts(env)]);
    return json(missListFrom(listRes), cors);
  }

  if (key === 'GET /admin/growth') {
    await signedInAdmin(env, request, '只有站长可以看增长数据');
    return json(await growth(env), cors);
  }

  if (key === 'GET /digest/preview') {
    return new Response(JSON.stringify(previewOf(await latestDigest(env)) || { items: [], total: 0 }), { headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=3600' } });
  }

  if (key === 'GET /digest/latest') {
    const token = bearer(request);
    if (!token) throw fail(401, '请先登录 MolAstria Pro');
    const hash = await sha256(token), t = now();
    const [sessRes, subRes, digestRes] = await env.DB.batch([
      env.DB.prepare('SELECT email FROM sessions WHERE hash = ?1 AND expires > ?2').bind(hash, t),
      env.DB.prepare(`SELECT token, lang FROM digest_subs WHERE email = ${SESSION_EMAIL_SQL}`).bind(hash, t),
      env.DB.prepare(LATEST_DIGEST_SQL)
    ]);
    if (!sessRes.results[0]) throw fail(401, '登录已过期，请重新登录');
    return json({ digest: parseDigestRow(digestRes.results[0] || null), subscribed: !!subRes.results[0] }, cors);
  }

  if (path.startsWith('/digest/')) {
    const me = await signedIn(env, request); // every signed-in account, free or paid
    const lang = body.lang === 'en' ? 'en' : 'zh';
    if (key === 'POST /digest/subscribe') {
      await env.DB.prepare('INSERT INTO digest_subs (email, token, lang, created) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(email) DO UPDATE SET lang = ?3').bind(me, randomToken(), lang, now()).run();
      return json({ subscribed: true }, cors);
    }
    if (key === 'DELETE /digest/subscribe') {
      await env.DB.batch([env.DB.prepare('DELETE FROM digest_subs WHERE email = ?1').bind(me), env.DB.prepare('DELETE FROM digest_sends WHERE email = ?1').bind(me)]);
      return json({ subscribed: false }, cors);
    }
    if (key === 'POST /digest/send-me') {
      const t = now();
      const [rlRes, digestRes, subRes] = await env.DB.batch([
        bumpStmt(env, `digest-me:${me}`, 86400, 1, t),
        env.DB.prepare(LATEST_DIGEST_SQL),
        env.DB.prepare('SELECT token, lang FROM digest_subs WHERE email = ?1').bind(me)
      ]);
      if (rlRes.results[0].n > 3) throw fail(429, '今天发得太多了，明天再试');
      const d = parseDigestRow(digestRes.results[0] || null);
      if (!d) throw fail(404, '第一期还没有生成');
      const s = subRes.results[0] || null;
      const m = s ? mailFor(env, d, { token: s.token, lang }) : digestMail(d, { en: lang === 'en', unsubscribeUrl: 'https://molastria.com/pro/account.html' });
      await sendMail(env, me, m.subject, m.text, { html: m.html, headers: s ? m.headers : undefined });
      return json({ ok: true }, cors);
    }
  }

  if (key === 'POST /admin/digest/build') {
    await signedInAdmin(env, request);
    const d = await buildDigest(env, { force: true });
    if (!d) throw fail(502, '这周的新论文太少，或者论文接口暂时不可用');
    return json({ digest: d }, cors);
  }

  if (key === 'POST /ai/chat') {
    const { email: me, access: a } = await authAccess(env, request);
    if (!a.pro && !freeQuota(env)) throw fail(403, '免配 key 的 AI 托管额度是 Pro 支持者的服务；也可以在 AI 设置里填自己的 key，永久免费');
    const checked = hostedMessages(Array.isArray(body.messages) ? body.messages : []);
    const { chars } = checked;
    body.messages = checked.messages;
    if (chars > MAX_INPUT_CHARS) throw fail(413, `内容太长：这次约 ${chars} 字，托管额度一次最多 ${MAX_INPUT_CHARS} 字。可以清空对话或缩短内容后重试。`);
    const tokens = Math.min(Number(body.max_tokens) || UNIT_TOKENS, Number(env.MAX_TOKENS || 12000));
    // A DeepSeek model the quota no longer offers (an older page, or a saved setting) is answered by the first one it does offer.
    const offered = hostedModels(env);
    if (!offered.includes(body.model) && /^deepseek-/.test(String(body.model)) && /^deepseek-/.test(offered[0] || '')) body.model = offered[0];
    if (checked.images && !visionModels(env).includes(body.model)) throw fail(400, `托管额度的 ${body.model} 不能看图，换成 DeepSeek V4.1 Flash-1017 再试`);
    const weight = modelWeight(env, body.model);
    // Short calls get their own, larger allowance; anything longer counts as answers, in proportion to what it can cost.
    const aux = Number(body.max_tokens) > 0 && tokens <= AUX_TOKENS && chars <= AUX_CHARS;
    const units = aux ? weight : weight * Math.max(1, Math.ceil(chars / UNIT_CHARS), Math.ceil(tokens / UNIT_TOKENS));
    if (!a.pro) return freeChat(env, cors, me, body, { units, aux });
    const limit = quota(env), month = monthKey(), t = now(), rlKey = `ai:${me}`;
    const [rlRes, uRes] = await env.DB.batch([
      bumpStmt(env, rlKey, 60, 1, t),
      env.DB.prepare(
        'INSERT INTO usage (email, month, asks, aux) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT n FROM throttle WHERE key = ?5) <= 30 '
        + 'ON CONFLICT(email, month) DO UPDATE SET asks = asks + excluded.asks, aux = aux + excluded.aux RETURNING asks, aux'
      ).bind(me, month, aux ? 0 : units, aux ? units : 0, rlKey)
    ]);
    if (rlRes.results[0].n > 30) throw fail(429, '请求太频繁，请稍后再试');
    const u = uRes.results[0];
    const refundUsage = () => env.DB.prepare(
      'INSERT INTO usage (email, month, asks, aux) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(email, month) DO UPDATE SET asks = asks + ?3, aux = aux + ?4 RETURNING asks, aux'
    ).bind(me, month, aux ? 0 : -units, aux ? -units : 0).first();
    if (aux ? u.aux > limit * 2 : u.asks > limit) {
      await refundUsage();
      const left = aux ? 0 : limit - (u.asks - units);
      if (left > 0) throw fail(429, `本月 AI 托管额度还剩 ${left} 次，这次请求要计 ${units} 次（长内容和 AI 实验室会多计）。可以缩短内容，或在 AI 设置里换成自己的 key。`);
      throw fail(429, `本月 ${limit} 次 AI 托管额度已用完，下个月 1 日恢复。也可以在 AI 设置里换成自己的 key 继续使用。`);
    }
    const res = await forward(body, env, cors, hostedModels(env));
    if (!res.ok) { await refundUsage(); return res; }
    res.headers.set('X-MolAstria-Usage', `${u.asks}/${limit}`);
    return res;
  }

  throw fail(404, '没有这个接口');
}

/** Hosted AI for a free account: FREE_DAILY_ASKS answers in 24 hours (short calls get twice as many), counted like Pro's. */
async function freeChat(env, cors, me, body, { units, aux }) {
  const limit = freeQuota(env), key = `${aux ? 'aifree-aux' : 'aifree'}:${me}`, cap = aux ? limit * 2 : limit;
  const t = now(), rlKey = `ai:${me}`;
  const stmts = [
    bumpStmt(env, rlKey, 60, 1, t),
    env.DB.prepare(
      'INSERT INTO throttle (key, n, reset) SELECT ?1, ?4, ?2 WHERE (SELECT n FROM throttle WHERE key = ?5) <= 30 '
      + 'ON CONFLICT(key) DO UPDATE SET n = CASE WHEN reset < ?3 THEN ?4 ELSE n + ?4 END, reset = CASE WHEN reset < ?3 THEN ?2 ELSE reset END RETURNING n, reset'
    ).bind(key, t + 86400, t, units, rlKey)
  ];
  if (aux) stmts.push(env.DB.prepare('SELECT n, reset FROM throttle WHERE key = ?1 AND reset >= ?2').bind(`aifree:${me}`, t));
  const [rlRes, bumpRes, askRes] = await env.DB.batch(stmts);
  if (rlRes.results[0].n > 30) throw fail(429, '请求太频繁，请稍后再试');
  const n = bumpRes.results[0].n;
  const used = aux ? (askRes.results[0]?.n || 0) : n;
  if (n > cap) {
    await refund(env, key, units);
    const left = Math.max(0, cap - (n - units));
    if (left > 0 && !aux) throw fail(429, `今天的免费 AI 次数还剩 ${left} 次，这次请求要计 ${units} 次（长内容和 AI 实验室会多计）。可以缩短内容，或在 AI 设置里换成自己的 key。`);
    throw fail(429, `免费账号每天 ${limit} 次 AI 托管额度，今天的已用完，明天再来。Pro 支持者每月 ${quota(env)} 次；在 AI 设置里换成自己的 key 也可以继续用。`);
  }
  const res = await forward(body, env, cors, hostedModels(env));
  if (!res.ok) { await refund(env, key, units); return res; }
  res.headers.set('X-MolAstria-Usage', `${used}/${limit}`);
  return res;
}

const BUILD_CRON = '0 12-20 * * 1'; // hourly on Mondays, so a failed run gets another chance; it only builds once a week

export default {
  async scheduled(event, env) {
    try {
      if (event.cron === BUILD_CRON) await buildDigest(env);
      else {
        const [uptimeRes, chatRes, digestRes] = await Promise.allSettled([
          probeUptime(env),
          chatCron(env, { allow, sendMail }),
          sendPending(env, { access, sendMail }),
        ]);
        if (uptimeRes.status === 'rejected') console.error('uptime probe failed', uptimeRes.reason);
        if (chatRes.status === 'rejected') console.error('chat maintenance failed', chatRes.reason);
        if (digestRes.status === 'rejected') console.error('scheduled task failed', event.cron, digestRes.reason);
      }
    } catch (e) { console.error('scheduled task failed', event.cron, e); }
  },

  async fetch(request, env, ctx) {
    // Linked from emails and posted to by mail apps, so it comes before the check of which sites may call this service.
    if (new URL(request.url).pathname.replace(/\/+$/, '') === '/digest/unsubscribe' && ['GET', 'POST'].includes(request.method)) return unsubscribe(request, env);
    // Signing in with Google: page navigations (to Google and back), not calls from a page, so no Origin to check.
    {
      const url = new URL(request.url);
      const p = url.pathname.replace(/\/+$/, '');
      if (request.method === 'GET' && (p === '/auth/google/start' || p === '/auth/google/callback')) {
        try { return await (p === '/auth/google/start' ? googleStart(request, env, url) : googleCallback(request, env, url)); }
        catch (e) { console.error('google sign-in failed', e); return redirect(`${siteHome(env)}#google-error=failed`); }
      }
    }
    // The compute API for programs: the key is the permission, so any origin may call it (and no cookie is involved).
    const path = new URL(request.url).pathname.replace(/\/+$/, '');
    if (path === '/v1' || path.startsWith('/v1/')) {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: V1_CORS });
      try {
        return await v1(request, env, path, request.headers.get('CF-Connecting-IP') || 'local', ctx);
      } catch (e) {
        if (!e.status) console.error(e);
        const status = e.status || 500;
        const error = e.status
          ? { code: e.code || V1_CODES[status] || 'error', message: e.en || e.message, message_zh: e.message }
          : { code: 'server_error', message: 'The service failed, try again later', message_zh: '账号服务出错了，请稍后再试' };
        return json({ error }, { ...V1_CORS, ...(e.headers || {}) }, status);
      }
    }
    const origin = request.headers.get('Origin') || '';
    const allowed = list(env.ALLOWED_ORIGINS || DEFAULT_ORIGINS);
    const originOk = !origin || allowed.includes('*') || allowed.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': originOk ? origin || '*' : 'null',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Expose-Headers': 'X-MolAstria-Usage, Retry-After',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin'
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: originOk ? 204 : 403, headers: cors });
    if (!originOk) return reply(403, '这个网站没有使用账号服务的权限', cors);
    try {
      return await route(request, env, cors);
    } catch (e) {
      if (!e.status) console.error(e);
      return reply(e.status || 500, e.status ? e.message : '账号服务出错了，请稍后再试', { ...cors, ...(e.headers || {}) });
    }
  }
};
