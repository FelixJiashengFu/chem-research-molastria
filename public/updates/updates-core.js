/* 最近更新（updates/）的纯逻辑：存档、每条的进度圈、哪些算“新”、按日期分组。没有 DOM，没有网络（tools/updates-test.mjs 测）。
   存档 molastria-updates：{ v: 1, seen: 上次打开面板时最新一条的日期, pop: 首页自动弹过的那一版的日期, ack: [点过“全部标为已看”的条目 id], p: [打开过的页面], at: { 页面或锚点: 'YYYY-MM-DD' } }。
   p 与 at 由 shared-nav.js 在每页载入和 hashchange 时记录，只留最近 KEEP 个。
   浏览器：window.MOLASTRIA_UPDATES_CORE；node：module.exports。 */
(function (root) {
  const KEY = 'molastria-updates';
  const KEEP = 300;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const BAD_KEY = new Set(['__proto__', 'constructor', 'prototype']);

  // 'open-models/sensetime/index.html#x' → 'open-models/sensetime/'；首页是 ''
  const normPath = (p) => String(p || '').replace(/[?#].*$/, '').replace(/^(\.\/|\/)+/, '').replace(/(^|\/)index\.html$/, '$1');
  // 保留 #hash：'dance/index.html#dance-dp' → 'dance/#dance-dp'；'index.html#hero-stage' → '#hero-stage'
  const normTarget = (p) => {
    const raw = String(p || ''), i = raw.indexOf('#');
    const base = normPath(i < 0 ? raw : raw.slice(0, i));
    const hash = i < 0 ? '' : raw.slice(i);
    return hash.length > 1 ? base + hash : base;
  };

  const migrate = (raw) => {
    const s = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const strs = (a) => (Array.isArray(a) ? [...new Set(a.filter((x) => typeof x === 'string' && x.length < 200))] : []);
    const at = {};
    if (s.at && typeof s.at === 'object' && !Array.isArray(s.at)) {
      const entries = Object.entries(s.at).filter(([k, v]) => typeof k === 'string' && k.length < 200 && !BAD_KEY.has(k) && typeof v === 'string' && DATE.test(v));
      for (const [k, v] of entries.slice(-KEEP)) at[k] = v;
    }
    return {
      v: 1,
      seen: typeof s.seen === 'string' && DATE.test(s.seen) ? s.seen : '',
      pop: typeof s.pop === 'string' && DATE.test(s.pop) ? s.pop : '',
      ack: strs(s.ack).slice(-KEEP),
      p: strs(s.p).slice(-KEEP),
      at,
    };
  };

  const visit = (state, path, now = Date.now()) => {
    const s = migrate(state), k = normPath(path), t = normTarget(path);
    const d = typeof now === 'string' && DATE.test(now) ? now : dayKey(now);
    if (s.p[s.p.length - 1] !== k) s.p = s.p.filter((x) => x !== k).concat(k).slice(-KEEP);
    const record = (key) => {
      if (key.length >= 200 || BAD_KEY.has(key)) return;
      const prev = s.at[key];
      delete s.at[key];
      s.at[key] = prev && prev > d ? prev : d;
    };
    record(k);
    if (t !== k) record(t);
    const ks = Object.keys(s.at);
    if (ks.length > KEEP) for (const old of ks.slice(0, ks.length - KEEP)) delete s.at[old];
    return s;
  };

  const latest = (items) => items.reduce((m, x) => (x.date > m ? x.date : m), '');

  // 进度圈：有 store 的按读过的章算，没有的按匹配目标与发布日期后的访问记录算。readStore(key) 返回那个栏目的存档（或 null）。
  const progress = (item, state, readStore) => {
    const s = migrate(state);
    const base = normPath(item.path), target = normTarget(item.path);
    const itemDate = typeof item.date === 'string' && DATE.test(item.date) ? item.date : '';
    let opened = false;
    if (target !== base) {
      const visitedAt = Object.prototype.hasOwnProperty.call(s.at, target) ? s.at[target] : '';
      opened = Boolean(visitedAt && (!itemDate || visitedAt >= itemDate));
    } else if (Object.prototype.hasOwnProperty.call(s.at, base)) {
      opened = !itemDate || s.at[base] >= itemDate;
    } else {
      const bound = s.seen > s.pop ? s.seen : s.pop;
      opened = s.p.includes(base) && (!bound || !itemDate || bound >= itemDate);
    }
    if (!item.store) return { done: opened ? 1 : 0, total: 1, frac: opened ? 1 : 0, opened };
    let store = null;
    try { store = readStore ? readStore(item.store) : null; } catch { store = null; }
    const seen = new Set(store && Array.isArray(store.seen) ? store.seen.filter((x) => typeof x === 'string') : []);
    const need = Array.isArray(item.need) && item.need.length ? item.need : null;
    const total = need ? need.length : Math.max(1, item.chapters | 0);
    const done = need ? need.filter((x) => seen.has(x)).length : Math.min(total, seen.size);
    return { done, total, frac: done / total, opened: opened || done > 0 };
  };

  const isNew = (item, state, prog) => !migrate(state).ack.includes(item.id) && !prog.opened;

  const newCount = (items, state, readStore) => items.filter((x) => isNew(x, state, progress(x, state, readStore))).length;

  // 顶栏账号按钮上的小点：有比上次打开面板时更新的条目
  const hasUnseen = (items, state) => latest(items) > migrate(state).seen;

  const ackAll = (items, state) => {
    const s = migrate(state);
    s.ack = [...new Set(s.ack.concat(items.map((x) => x.id)))].slice(-KEEP);
    return s;
  };

  const markOpened = (items, state) => { const s = migrate(state); s.seen = latest(items) > s.seen ? latest(items) : s.seen; return s; };

  // 首页每一版只自动弹一次；第一次来的人不弹（他们看到的是进场动画）
  const shouldAutoOpen = (items, state, firstVisit) => {
    const s = migrate(state), top = latest(items);
    return !firstVisit && !!top && s.pop !== top && s.seen < top;
  };

  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const dayDiff = (a, b) => Math.round((Date.UTC(...b.split('-').map((x, i) => +x - (i === 1 ? 1 : 0))) - Date.UTC(...a.split('-').map((x, i) => +x - (i === 1 ? 1 : 0)))) / 864e5);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // 'YYYY-MM-DD' → { zh, en }：今天、昨天、N 天前（一周内），再早就写日期
  const relDay = (date, now) => {
    const n = dayDiff(date, dayKey(now));
    const [y, m, d] = date.split('-').map(Number);
    const sameYear = y === new Date(now).getFullYear();
    if (n <= 0) return { zh: '今天', en: 'Today' };
    if (n === 1) return { zh: '昨天', en: 'Yesterday' };
    if (n < 7) return { zh: `${n} 天前`, en: `${n} days ago` };
    return { zh: `${sameYear ? '' : `${y} 年 `}${m} 月 ${d} 日`, en: `${MON[m - 1]} ${d}${sameYear ? '' : `, ${y}`}` };
  };

  const byDay = (items) => {
    const out = [];
    for (const x of items) {
      const last = out[out.length - 1];
      if (last && last.date === x.date) last.items.push(x); else out.push({ date: x.date, items: [x] });
    }
    return out;
  };

  const API = { KEY, KEEP, normPath, normTarget, migrate, visit, latest, progress, isNew, newCount, hasUnseen, ackAll, markOpened, shouldAutoOpen, dayKey, relDay, byDay };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.MOLASTRIA_UPDATES_CORE = API;
})(typeof window !== 'undefined' ? window : globalThis);
