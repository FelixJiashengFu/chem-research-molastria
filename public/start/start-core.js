/* “从这里开始”的纯逻辑：哪一步算走过了、每条路线走到哪、下一步去哪、回来的人接着读什么。没有 DOM，没有网络（tools/start-test.mjs 测）。
   存档 molastria-start：{ v: 1, on: 正在走的路线 id, done: { 地址: 'YYYY-MM-DD' } }。只记自己点开或打勾的步骤；
   各栏目自己存的“读过的章”（molastria-dft 等的 seen）、游乐场的成绩也算走过，所以从别处读过的章在这里会自动打勾。
   后半部分是“读过哪些章”的合并记录 molastria-read：各栏目的存档一家一份，云同步带不走那么多，所以合成一份；到了别的设备再拆回各栏目。
   浏览器：window.MOLASTRIA_START_CORE；node：module.exports。 */
(function (root) {
  'use strict';

  const KEY = 'molastria-start';
  const KEEP = 200;
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

  // 页面目录 → [存档的键, 栏目里的章总数从哪算由页面给]。这些栏目把读过的章存成 { seen: [章 id] }。
  const SEEN = {
    'macro/': 'molastria-macro', 'optics/': 'molastria-optics', 'quasiparticles/': 'molastria-quasi', 'quasiparticles/phonons/': 'molastria-phonon',
    'group-theory/': 'molastria-group', 'md/': 'molastria-md', 'catalysts/': 'molastria-catalyst', 'dft/': 'molastria-dft', 'reaction/': 'molastria-reaction',
    'em/': 'molastria-em', 'tensor/': 'molastria-tensor', 'photochem/': 'molastria-photochem', 'nequip/': 'molastria-nequip', 'chem-ml/': 'molastria-chemml',
    'world-models/': 'molastria-world', 'protein-design/': 'molastria-protein', 'neural-wavefunctions/': 'molastria-nwf', 'chirality/': 'molastria-chiral',
    'ai-math/': 'molastria-aim'
  };
  const CHEM = 'molastria-chem', READ_KEY = 'molastria-read'; // 十四个学科馆存在同一份 molastria-chem 里，一馆一格

  const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  function migrate(raw) {
    let o = raw;
    if (typeof o === 'string') { try { o = JSON.parse(o); } catch { o = null; } }
    const out = { v: 1, on: '', done: {} };
    if (!isObj(o)) return out;
    if (typeof o.on === 'string' && /^[a-z0-9-]{1,24}$/.test(o.on)) out.on = o.on;
    if (isObj(o.done)) for (const [k, d] of Object.entries(o.done).slice(-KEEP)) if (/^[a-z][\w./#-]{2,120}$/i.test(k) && DATE.test(d)) out.done[k] = d;
    return out;
  }

  const split = (href) => { const i = href.indexOf('#'); return { dir: (i < 0 ? href : href.slice(0, i)).replace(/index\.html$/, ''), hash: i < 0 ? '' : href.slice(i + 1) }; };

  // ── 读过的章，合成一份 ────────────────────────────────────────────────────
  // molastria-read：{ v: 1, s: { 'dft': { done: ['why', 'ks'], open: { 'ks': 1766480000000 } }, 'chemistry/organic': { … } } }
  // done 是读过的章，只增不减；open 是最近打开的那一章和时间。写的时候 open 只留最新的一项，两台设备各读各的再合并时会有两项，
  // 读的时候取最新的：所以云同步逐项合并就够了，不会出现“旧的进度盖住新的”。
  const BOOK = /^(?!__)[a-z][\w-]*(?:\/[a-z][\w-]*)?$/, CH_ID = /^(?!__)[\w-]{1,48}$/;
  /** 栏目 → 它的存档在哪：'dft' → ['molastria-dft', '']，'chemistry/organic' → ['molastria-chem', 'organic']；不认识的返回 null。 */
  function place(book) {
    if (Object.hasOwn(SEEN, `${book}/`)) return [SEEN[`${book}/`], ''];
    const hall = /^chemistry\/([a-z][\w-]*)$/.exec(book);
    return hall ? [CHEM, hall[1]] : null;
  }
  const ids = (v) => [...new Set((Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && CH_ID.test(x)))].slice(0, 200);
  const newest = (open) => Object.entries(isObj(open) ? open : {}).filter(([id, t]) => CH_ID.test(id) && Number.isFinite(t) && t > 0).sort((a, b) => b[1] - a[1])[0] || null;

  function migrateRead(raw) {
    let o = raw;
    if (typeof o === 'string') { try { o = JSON.parse(o); } catch { o = null; } }
    const out = { v: 1, s: {} };
    if (!isObj(o) || !isObj(o.s)) return out;
    for (const [book, r] of Object.entries(o.s)) {
      if (!BOOK.test(book) || !place(book) || !isObj(r)) continue;
      const done = ids(r.done), last = newest(r.open);
      if (done.length || last) out.s[book] = { done, open: last ? { [last[0]]: last[1] } : {} };
    }
    return out;
  }
  /** 一个栏目自己的存档加上合并记录里的那一格：读过的章取并集，上次打开的取较新的。没有变化时原样返回 part。 */
  function withRead(part, r) {
    if (!isObj(r)) return part;
    const p = isObj(part) ? part : {}, have = ids(p.seen), more = ids(r.done).filter((id) => !have.includes(id)), last = newest(r.open);
    const later = last && last[1] > (Number(p.at) || 0);
    if (!more.length && !later) return part;
    return { ...p, seen: [...have, ...more], ...(later ? { last: last[0], at: last[1] } : {}) };
  }
  const parse = (text) => { try { const v = JSON.parse(text ?? 'null'); return isObj(v) ? v : null; } catch { return null; } };
  const LOCAL = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* 存不了也不影响阅读 */ } },
  };
  /** 各栏目的存档 → 合并记录。打开或读完一章以后调用；本机以前读过的也一起带上。io 是 { get(键) → 原文, set(键, 原文) }，默认本机。返回记录变了没有。 */
  function saveRead(io = LOCAL) {
    const old = io.get(READ_KEY), rec = migrateRead(old);
    const fold = (book, part) => {
      if (!isObj(part) || !place(book)) return;
      const r = rec.s[book] || { done: [], open: {} }, before = newest(r.open);
      const done = ids([...r.done, ...ids(part.seen)]);
      const mine = typeof part.last === 'string' && CH_ID.test(part.last) && Number(part.at) > 0 ? [part.last, Number(part.at)] : null;
      const last = mine && (!before || mine[1] > before[1]) ? mine : before;
      if (done.length || last) rec.s[book] = { done, open: last ? { [last[0]]: last[1] } : {} };
    };
    for (const [dir, key] of Object.entries(SEEN)) fold(dir.slice(0, -1), parse(io.get(key)));
    for (const [hall, part] of Object.entries(parse(io.get(CHEM)) || {})) fold(`chemistry/${hall}`, part);
    const text = JSON.stringify(rec);
    if (text === old || !Object.keys(rec.s).length) return false;
    io.set(READ_KEY, text);
    return true;
  }
  /** 合并记录 → 各栏目的存档（别的设备上读过的章在这里也打上勾）。要在栏目的阅读器读自己的存档之前调用。返回改了几个栏目。 */
  function loadRead(io = LOCAL) {
    const stores = new Map();
    let n = 0;
    for (const [book, r] of Object.entries(migrateRead(io.get(READ_KEY)).s)) {
      const [key, hall] = place(book);
      if (!stores.has(key)) stores.set(key, { v: parse(io.get(key)) || {}, dirty: false });
      const box = stores.get(key), part = hall ? box.v[hall] : box.v, next = withRead(part, r);
      if (next === part) continue;
      if (hall) box.v[hall] = next; else box.v = next;
      box.dirty = true; n++;
    }
    for (const [key, box] of stores) if (box.dirty) io.set(key, JSON.stringify(box.v));
    return n;
  }
  /** 替没有自己阅读器的页面（/read/ 下的文字版）记一笔：打开了这一章，finished 为真时是读完了。返回是不是第一次读完。 */
  function noteChapter(book, id, finished, io = LOCAL, now = Date.now()) {
    const at = place(book);
    if (!at || !CH_ID.test(id)) return false;
    const [key, hall] = at, store = parse(io.get(key)) || {}, part = hall ? (isObj(store[hall]) ? store[hall] : {}) : store;
    const seen = ids(part.seen), first = finished && !seen.includes(id);
    const next = { ...part, seen: first ? [...seen, id] : seen, last: id, at: now };
    io.set(key, JSON.stringify(hall ? { ...store, [hall]: next } : next));
    saveRead(io);
    return first;
  }

  /** 读过的章，按栏目：[{ book: 'dft', seen: [章 id，先读的在前], at }]，最近读的栏目在前。复习卡片拿它挑要点。 */
  function readBooks(read) {
    const chem = read(CHEM), rec = read(READ_KEY), books = new Set(Object.keys(SEEN).map((dir) => dir.slice(0, -1)));
    for (const hall of Object.keys(isObj(chem) ? chem : {})) books.add(`chemistry/${hall}`);
    for (const book of Object.keys(isObj(rec) && isObj(rec.s) ? rec.s : {})) books.add(book);
    return [...books].map((book) => { const p = place(book) && part(book, read); return p && { book, seen: ids(p.seen), at: Number(p.at) || 0 }; }).filter((b) => b && b.seen.length).sort((a, b) => b.at - a.at);
  }
  /** 一个栏目读到哪了：它自己的存档，加上合并记录里别的设备读过的。 */
  function part(book, read) {
    const at = place(book);
    if (!at) return null;
    const s = read(at[0]), own = at[1] ? (isObj(s) ? s[at[1]] : null) : s, rec = read(READ_KEY);
    const got = withRead(isObj(own) ? own : null, isObj(rec) && isObj(rec.s) && Object.hasOwn(rec.s, book) ? rec.s[book] : null);
    return isObj(got) && Array.isArray(got.seen) ? got : null;
  }

  /** 这一步在它自己的栏目里算不算走过了。read(key) 返回那个键的存档（解析好的对象，没有就 null）。 */
  function seenOnSite(href, read) {
    const { dir, hash } = split(href);
    if (hash.startsWith('c-')) { const p = part(dir.replace(/\/$/, ''), read); return !!p && p.seen.includes(hash.slice(2)); }
    if (dir === 'qchem/' && hash.startsWith('play-')) { const s = read('molastria-play'); const v = isObj(s) ? s[hash.slice(5)] : null; return Array.isArray(v) ? v.length > 0 : !!v; }
    return false;
  }

  /** 一条路线的进度：每步走没走过、走了几步、下一步是第几步（全走完是 -1）、还要几分钟。 */
  function progress(path, state, read) {
    const steps = path.steps.map((s) => !!state.done[s.href] || seenOnSite(s.href, read));
    const n = steps.filter(Boolean).length;
    // 下一步：最后走过的那一步后面第一个没走的；后面都走完了就回头找漏掉的
    const lastDone = steps.lastIndexOf(true);
    let next = steps.findIndex((d, i) => !d && i > lastDone);
    if (next < 0) next = steps.indexOf(false);
    return { steps, done: n, total: steps.length, next, left: path.steps.reduce((a, s, i) => a + (steps[i] ? 0 : s.min), 0), finished: n === steps.length };
  }

  /** 记一步 / 取消一步（改 state 并返回它）。pathId 给了就把这条路线记成正在走的。 */
  function mark(state, href, on, pathId, now) {
    delete state.done[href];
    if (on) state.done[href] = dayKey(now);
    const ks = Object.keys(state.done);
    if (ks.length > KEEP) for (const k of ks.slice(0, ks.length - KEEP)) delete state.done[k];
    if (pathId && on) state.on = pathId;
    return state;
  }

  /** 该请人接着走哪条：正在走的那条没走完就是它；否则取走了一部分、比例最高的那条。没开始过任何一条返回 null。 */
  function resume(paths, state, read) {
    const list = paths.map((p) => ({ path: p, at: progress(p, state, read) }));
    const cur = list.find((x) => x.path.id === state.on && !x.at.finished && x.at.done > 0);
    if (cur) return cur;
    const some = list.filter((x) => x.at.done > 0 && !x.at.finished).sort((a, b) => b.at.done / b.at.total - a.at.done / a.at.total);
    // 只因为读过一章公共章节就说“正在走”不合适：至少两步，或者是自己点过的路线
    return some.find((x) => x.at.done >= 2 || x.path.steps.some((s) => state.done[s.href])) || null;
  }

  /** 读到一半的栏目，最近读的在前。chapters 是生成的 start-chapters.js：[页面, 存档的键, 学科馆 id 或 '', 中文名, 英文名, [[章 id, 中文标题, 英文标题]…]]。
      返回 [{ page, section, read, total, at, href 接着读的那一章, title }]；一章没读过的不算，全读完的 href 是空的。 */
  function visited(chapters, read) {
    const out = [];
    for (const [page, , , zh, en, list] of chapters || []) {
      const s = part(page.replace(/\/index\.html$/, ''), read);
      if (!s) continue;
      const done = list.filter(([id]) => s.seen.includes(id)).length;
      if (!done) continue;
      const row = { page, section: [zh, en], read: done, total: list.length, at: Number(s.at) || 0, href: '', title: ['', ''] };
      out.push(row);
      if (done === list.length) continue;
      // 上次读的那章后面第一个没读的；没记下上次在哪，就从读过的最后一章往后找；后面都读完了再回头找漏掉的
      const from = s.last ? list.findIndex(([id]) => id === s.last) : list.reduce((a, [id], i) => (s.seen.includes(id) ? i : a), -1);
      let i = list.findIndex(([id], k) => k > from && !s.seen.includes(id));
      if (i < 0) i = list.findIndex(([id]) => !s.seen.includes(id));
      row.href = `${page}#c-${list[i][0]}`; row.title = [list[i][1], list[i][2]];
    }
    return out.sort((a, b) => b.at - a.at || b.read / b.total - a.read / a.total);
  }
  /** 其中还没读完的，给“接着读”用。 */
  const reading = (chapters, read) => visited(chapters, read).filter((x) => x.href);

  /** 时间的写法：不到一小时写分钟，以上写小时，半小时一档。 */
  function timeText(min, en) {
    if (min < 60) return en ? `${min} min` : `${min} 分钟`;
    const h = Math.round(min / 30) / 2;
    return en ? `${h} h` : `${h} 小时`;
  }

  const API = { KEY, SEEN, READ_KEY, migrate, migrateRead, saveRead, loadRead, noteChapter, readBooks, seenOnSite, progress, mark, resume, visited, reading, timeText, dayKey };
  root.MOLASTRIA_START_CORE = API;
  if (typeof module === 'object' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
