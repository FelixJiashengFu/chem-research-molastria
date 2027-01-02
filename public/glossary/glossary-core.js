/* 名词解释的纯逻辑：把 glossary-data.js 整理成索引、在正文里认词、挑哪些要标、搜索和排序。没有 DOM，没有网络（tools/glossary-test.mjs 测）。
   认词的规则：同一个位置最长的写法优先，认出来就整段跳过，所以“约化密度矩阵”里不会再标出“密度矩阵”；skip 里的长词也这样整段跳过。
   拉丁字母的写法要在词的边界上，连字符和空格等同，英文认复数和 -ize 拼法；缩写和 = 开头的写法大小写要完全一样。
   中文前面是“非、亚、超”这类改变意思的字时不认（“亚稳态”不是“稳态”）。
   浏览器：window.MOLASTRIA_GLOSSARY_CORE；node：module.exports。 */
(function (root) {
  'use strict';

  const KEY = 'molastria-gloss'; // 'off' = 不在正文里标出名词；没有这个键就是标
  const CJK = /[㐀-鿿]/;
  const isCJK = (c) => c >= 0x3400 && c <= 0x9fff;
  /** 词里的字符：拉丁字母和数字、带声调的拉丁字母、希腊字母、上下标数字。汉字不算，中英文混排时两边不留空格也能认。 */
  const isWord = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 0xc0 && c <= 0x24f && c !== 0xd7 && c !== 0xf7)
    || (c >= 0x370 && c <= 0x3ff) || c === 0xb2 || c === 0xb3 || c === 0xb9 || (c >= 0x2070 && c <= 0x209c);

  const DASH = /[‐‑‒–—−-]/g, SPACE = /[\s\u2000-\u200a\u202f]/g;
  /** 对齐用的写法：横线和各种空格都当一个空格，弯引号变直。长度不变，位置能和原文一一对应。 */
  const plain = (s) => s.replace(DASH, ' ').replace(SPACE, ' ').replace(/[‘’]/g, "'");
  const lower = (s) => { const t = s.toLowerCase(); return t.length === s.length ? t : Array.from({ length: s.length }, (_, i) => { const c = s[i].toLowerCase(); return c.length === 1 ? c : s[i]; }).join(''); };

  // ── 数据 → 索引 ────────────────────────────────────────────────────────
  function index(raw) {
    const terms = [], byId = new Map();
    for (const [f] of raw.fields) for (const t of raw.terms[f] || []) {
      const abs = [].concat(t.ab || []);
      const o = { ...t, f, ab: abs.map((a) => a.replace(/^~/, '').replace(/@.*$/, '')), abRaw: abs };
      terms.push(o); byId.set(o.id, o);
    }
    const fields = raw.fields.map(([id, zh, en]) => ({ id, zh, en, n: (raw.terms[id] || []).length }));
    return { fields, terms, byId, chapters: raw.chapters || {}, skip: raw.skip || { zh: [], en: [] } };
  }

  // ── 写法 ──────────────────────────────────────────────────────────────
  /** '=kcat@chem-ml,ai-math' → { text, exact, only: [...], not: [...] } */
  function parseForm(s) {
    const exact = s.startsWith('='), at = s.lastIndexOf('@');
    const text = s.slice(exact ? 1 : 0, at < 0 ? undefined : at), scope = at < 0 ? '' : s.slice(at + 1);
    const list = scope.replace(/^!/, '').split(',').filter(Boolean);
    return { text, exact, only: scope && scope[0] !== '!' ? list : null, not: scope[0] === '!' ? list : null };
  }
  const inScope = (f, page) => { const hit = (l) => l.some((p) => page === p || page.startsWith(`${p}/`)); return (!f.only || hit(f.only)) && (!f.not || !hit(f.not)); };

  /** 英文词组的其他拼法：最后一个词的复数，以及 -ise / -isation 的 z 拼法。 */
  function variants(s) {
    const out = new Set([s]);
    for (const x of [...out]) if (/is(e|ed|es|ing|er|ation|ations|ability|able)\b/.test(x)) out.add(x.replace(/([a-z]{2})is(e|ed|es|ing|er|ation|ations|ability|able)\b/g, '$1iz$2'));
    for (const x of [...out]) {
      const w = x.match(/[a-z]{3,}$/)?.[0];
      if (!w) continue;
      if (/sis$/.test(w)) out.add(x.replace(/is$/, 'es'));
      else if (/[^aeiou]y$/.test(w)) out.add(x.replace(/y$/, 'ies'));
      else if (/(s|x|z|ch|sh)$/.test(w)) out.add(`${x}es`);
      else out.add(`${x}s`);
    }
    return [...out];
  }

  /** 一个词在某种语言的页面上认哪些写法。名字里有括号说明的不自动当写法，要在 fz / fe 里写。 */
  function formsOf(t, en) {
    const own = (en ? t.fe : t.fz) || [], name = en ? t.en : t.zh;
    const forms = own.map(parseForm);
    if (!/[（(]/.test(name) && !forms.some((f) => f.text === name)) forms.unshift(parseForm(name));
    for (const a of t.abRaw || [].concat(t.ab || [])) if (a[0] !== '~') forms.push({ ...parseForm(a), exact: true, abbr: true });
    return forms;
  }

  /**
   * 认词器：page 是页面目录（'dft'、'chemistry/organic'），用来处理只在某些栏目认的写法。
   * 按写法的头两个字符分组，组里长的在前。
   */
  function matcher(ix, en, page = '') {
    const map = new Map(), seen = new Set();
    const put = (text, id, o = {}) => {
      const key2 = `${o.exact ? '=' : ''}${text}`;
      if (text.length < 1 || seen.has(key2)) return;
      seen.add(key2);
      const k = lower(text).slice(0, 2), p = { s: text, id, exact: !!o.exact, abbr: !!o.abbr || (!!o.exact && /^[A-Z][A-Za-z0-9-]*[A-Z0-9]$/.test(text)), w0: isWord(text.charCodeAt(0)), w1: isWord(text.charCodeAt(text.length - 1)), cjk: isCJK(text.charCodeAt(0)) };
      if (map.has(k)) map.get(k).push(p); else map.set(k, [p]);
    };
    for (const s of (en ? ix.skip.en : ix.skip.zh) || []) for (const v of en ? variants(lower(plain(s))) : [lower(plain(s))]) put(v, '');
    for (const t of ix.terms) for (const f of formsOf(t, en)) {
      if (!inScope(f, page)) continue;
      const s = plain(f.text);
      if (f.exact) { put(s, t.id, f); continue; }
      const low = lower(s);
      if (CJK.test(low)) { put(low, t.id); if (low.includes(' ')) put(low.replace(/ (?=[㐀-鿿])|(?<=[㐀-鿿]) /g, ''), t.id); } // “J 耦合”也认“J耦合”
      else for (const v of variants(low)) put(v, t.id);
    }
    for (const l of map.values()) l.sort((a, b) => b.s.length - a.s.length || (b.exact - a.exact));
    const one = map; // 单个汉字的写法（“焓”“熵”）键只有一个字符
    return { map: one, en };
  }

  // 连字符前面是这些前缀时，整个词的意思变了：non-covalent、anti-aromatic、quasi-…
  const PREFIX = /(?:^|[^a-z])(?:non|anti|pseudo|quasi|semi|sub|super|pre|post|multi|un|re|de|inter|intra|counter|over|under|co|micro|macro|meso|hyper|hetero|homo|iso|bi|di|tri|near|sp|self)$/i;
  const NEG = new Set('非亚超反准伪抗'.split(''));

  /** 在一段文字里认词：[{ start, end, id }]，按先后，互不重叠。before / after 是紧挨着这段文字的字符（跨标签时用），没有就空串。 */
  function scan(m, text, before = '', after = '') {
    const out = [], raw = plain(text), low = lower(raw), n = text.length, map = m.map;
    let i = 0, prev = before ? before.charCodeAt(before.length - 1) : 0;
    while (i < n) {
      const c = low.charCodeAt(i), word = isWord(c), cjk = isCJK(c);
      if (!word && !cjk) { prev = c; i++; continue; }
      if (word && isWord(prev)) { // 词的中间：直接跳到词尾
        while (i < n && isWord(low.charCodeAt(i))) i++;
        prev = low.charCodeAt(i - 1); continue;
      }
      let hit = null;
      const try1 = (list) => {
        if (!list) return;
        for (const p of list) {
          const L = p.s.length;
          if (hit && L <= hit.len) continue;
          if (!(p.exact ? raw : low).startsWith(p.s, i)) continue;
          let e = i + L;
          if (p.w1) {
            let x = e < n ? low.charCodeAt(e) : after ? after.charCodeAt(0) : 0;
            if (p.abbr && x === 115 && raw[e] === 's' && !isWord(e + 1 < n ? low.charCodeAt(e + 1) : after ? after.charCodeAt(0) : 0)) { e++; x = 0; } // MOFs、GNNs
            if (isWord(x) || x === 42) continue; // T₂* 不是 T₂
          }
          hit = { p, end: e, len: L };
        }
      };
      try1(map.get(low.substr(i, 2)));
      if (cjk) try1(map.get(low[i]));
      if (hit) {
        const { p, end } = hit;
        const bad = p.id && (p.cjk ? NEG.has(i ? text[i - 1] : before.slice(-1)) : i > 0 && /[‐‑‒–—-]/.test(text[i - 1]) && PREFIX.test(text.slice(Math.max(0, i - 9), i - 1)));
        if (p.id && !bad) out.push({ start: i, end, id: p.id });
        prev = low.charCodeAt(end - 1); i = end; continue;
      }
      prev = c; i++;
    }
    return out;
  }

  /**
   * 边走边挑要标的词：每个词只标一次，标它第一次出现的地方；任何 span 高（一屏）的范围里最多 cap 个，
   * 太密时这个词先不标，留到后面再出现时标。y 是它在页面上的高度，两栏的页面上不一定越来越大。
   */
  function picker({ cap = 14, span = 900 } = {}) {
    const used = new Set(), ys = []; // ys 一直从小到大
    return {
      has: (id) => used.has(id),
      take(id, y) {
        if (used.has(id)) return false;
        let i = 0; while (i < ys.length && ys[i] <= y) i++;
        for (let a = i; a >= 0; a--) { // 含 y 的窗口从 y 自己或它前面的某一个开始
          const top = a === i ? y : ys[a];
          if (y - top >= span) break;
          let n = i - a + 1;
          for (let b = i; b < ys.length && ys[b] - top < span; b++) n++;
          if (n > cap) return false;
        }
        ys.splice(i, 0, y); used.add(id);
        return true;
      },
    };
  }
  /** 一屏最多标几个：正文栏够宽（约 640 px 起）是 14 个，手机的栏窄、一屏字少，按宽度减到八个左右。 */
  const capFor = (width) => Math.max(6, Math.min(14, Math.round(14 * width / 640)));
  const pick = (hits, o) => { const p = picker(o); return hits.filter((h) => p.take(h.id, h.pos)); };

  // ── 地址 ──────────────────────────────────────────────────────────────
  /** 'https://…/dft/index.html' 相对网站根目录的页面地址：'dft/index.html'。 */
  const pageOf = (rootPath, path) => { let p = decodeURI(path); const r = decodeURI(rootPath); if (p.startsWith(r)) p = p.slice(r.length); p = p.replace(/^\/+/, ''); return /\.html?$/.test(p) ? p : `${p.replace(/\/*$/, '')}${p ? '/' : ''}index.html`; };
  const dirOf = (page) => page.replace(/\/?[^/]*$/, '');

  // ── 搜索与排序 ─────────────────────────────────────────────────────────
  const GREEK = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', λ: 'lambda', μ: 'mu', π: 'pi', σ: 'sigma', φ: 'phi', ψ: 'psi', ω: 'omega' };
  const NON_ASCII = /[^\x00-\x7f]/;
  const NO_NFD = /^[\x00-\x7f\u00a0-\u00bf\u03b1-\u03c9\u2002-\u209f\u3000-\u303f\u3400-\u9fff\uff00-\uffef−×·≈≤≥∞⟨⟩]*$/;
  const ascii = (s) => {
    if (!s) return '';
    if (!NON_ASCII.test(s)) return s.toLowerCase();
    let out = lower(s);
    if (!NO_NFD.test(out)) out = out.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return out.replace(/[α-ω]/g, (c) => GREEK[c] || c).replace(/[₀-₉]/g, (c) => String(c.charCodeAt(0) - 0x2080)).replace(/ø/g, 'o');
  };
  const sortKey = (t, en) => {
    const k = en ? '_ke' : '_kz';
    if (t[k] !== undefined) return t[k];
    return (t[k] = en ? ascii(t.en).replace(/^[^a-z0-9]+/, '') : ascii(t.py || ''));
  };
  /** 浏览用的首字母；数字开头的归到 '#'。 */
  const initial = (t, en) => { const c = (sortKey(t, en)[0] || '').toUpperCase(); return /[A-Z]/.test(c) ? c : '#'; };
  const collate = (en) => (a, b) => { const x = sortKey(a, en), y = sortKey(b, en); return x < y ? -1 : x > y ? 1 : 0; };

  const norm = (s) => ascii(plain(s));
  const squashNorm = (a) => a.replace(/([a-z]{2})iz(?=e|ing|ation|ability|able)/g, '$1is').replace(/[\s'"“”‘’（）()]+/g, ''); // -ize 和 -ise 当成一样
  const squash = (s) => squashNorm(norm(s));
  function keys(t) {
    if (t.k) return t.k;
    const feText = (t.fe || []).map((s) => parseForm(s).text);
    const names = [t.zh, t.en, ...t.ab], other = [...(t.fz || []).map((s) => parseForm(s).text), ...feText];
    const syl = t.py ? ascii(t.py).split(/[\s-]+/).filter(Boolean) : []; // ascii 把 ü 变成 u，“lv”“lu”都能打出“率”
    const body = norm([...t.d, ...t.m].join(' '));
    t.k = {
      names: names.map(squash),
      other: other.map(squash),
      py: syl.join(''),
      ini: syl.map((s) => s[0]).join(''),
      words: norm(`${t.en} ${feText.join(' ')}`).split(/[^a-z0-9]+/).filter(Boolean),
      text: squashNorm(body),
      tw: [...new Set(body.split(/[^a-z0-9]+/).filter((w) => w.length > 2))],
    };
    return t.k;
  }
  /** 预先算出一段词的搜索键，返回下一段的起点；给空闲回调分批跑，不卡首次搜索。 */
  function warm(ix, from = 0, limit = 60) {
    const end = Math.min(ix.terms.length, from + limit);
    for (let i = from; i < end; i++) keys(ix.terms[i]);
    return end;
  }
  function compileQuery(q) {
    const a = norm(q), s = squashNorm(a), latin = !CJK.test(s);
    const words = latin ? a.split(/[^a-z0-9]+/).filter(Boolean) : [];
    const p = latin ? s.replace(/v/g, 'u') : '';
    return { s, latin, words, p, isAlpha2: latin && /^[a-z]{2,}$/.test(s) };
  }
  /**
   * 一个词对一段查询的分数，0 是不匹配。中文、英文、缩写、拼音和拼音首字母都行。
   * 拉丁字母的查询从词头认起（“mpo”不该找出 component、important），四个字母以上才认词的中间。
   */
  function score(t, q) {
    const cq = typeof q === 'string' ? compileQuery(q) : q;
    const { s, latin, words, p, isAlpha2 } = cq;
    if (!s) return 0;
    const k = keys(t);
    const best = (list, exact, start, part) => { let v = 0; for (const x of list) v = Math.max(v, x === s ? exact : x.startsWith(s) ? start - Math.min(9, (x.length - s.length) / 4) : s.length > (latin ? 3 : 1) && x.includes(s) ? part - Math.min(9, x.indexOf(s) / 4) : 0); return v; };
    let v = Math.max(best(k.names, 100, 90, 70), best(k.other, 96, 78, 60));
    if (latin) {
      if (s.length > 1 && words.length === 1 && k.words.some((x) => x.startsWith(s))) v = Math.max(v, 62);
      if (words.length > 1 && words.every((w) => k.words.some((x) => x.startsWith(w)))) v = Math.max(v, 64); // “state matrix”这样次序不同的也能找到
      if (isAlpha2 && CJK.test(t.zh)) v = Math.max(v, k.ini === s ? 84 : k.py === p ? 88 : k.py.startsWith(p) ? 66 : s.length > 2 && k.ini.startsWith(s) ? 58 : 0);
      if (!v && s.length > 2 && (words.length > 1 ? k.text.includes(s) : k.tw.some((x) => x.startsWith(s)))) v = 20;
    } else if (!v && s.length > 1 && k.text.includes(s)) v = 20;
    return v;
  }
  function search(ix, q, en) {
    const cq = compileQuery(q);
    if (!cq.s) return [];
    const by = collate(en);
    return ix.terms.map((t) => ({ t, v: score(t, cq) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v || a.t.lv - b.t.lv || by(a.t, b.t)).map((x) => x.t);
  }

  /** 打错一两个字母（四个字母以上）或者写错一个汉字（三个字以上，“过度态”）时最像的几个词。 */
  function suggest(ix, q, max = 3) {
    const s = squash(q);
    if (!/^[a-z0-9]{4,40}$/.test(s) && !(CJK.test(s) && s.length > 2 && s.length < 30)) return [];
    const lim = s.length < 8 || CJK.test(s) ? 1 : 2, out = [];
    for (const t of ix.terms) { const k = keys(t); let d = 9; for (const x of [...k.names, ...k.other, k.py]) if (Math.abs(x.length - s.length) <= lim) d = Math.min(d, distance(x, s, lim)); if (d <= lim) out.push([d, t]); }
    return out.sort((a, b) => a[0] - b[0]).slice(0, max).map((x) => x[1]);
  }
  /** 改几个字母能变成另一个词（相邻两个字母对调算一步），超过 lim 就不细算。 */
  function distance(a, b, lim) {
    let p2 = [], p = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const c = [i]; let min = i;
      for (let j = 1; j <= b.length; j++) {
        let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
        c.push(v); if (v < min) min = v;
      }
      if (min > lim) return lim + 1;
      p2 = p; p = c;
    }
    return p[b.length];
  }

  /** 这个字面在 here 这一章（'spectra/index.html#m-xps'）里是不是别的意思。 */
  const otherSense = (t, here) => !!t.x && t.x.includes(here);

  // ── 显示 ──────────────────────────────────────────────────────────────
  /** 'k_{cat}/K_m' → [['k', ''], ['cat', 'sub'], ['/K', ''], ['m', 'sub']]：符号里的下标和上标。 */
  function symbol(s) {
    const out = []; let last = 0;
    for (const m of s.matchAll(/([_^])(?:\{([^}]*)\}|(.))/gu)) { if (m.index > last) out.push([s.slice(last, m.index), '']); out.push([m[2] ?? m[3], m[1] === '_' ? 'sub' : 'sup']); last = m.index + m[0].length; }
    if (last < s.length) out.push([s.slice(last), '']);
    return out;
  }

  /** 值得在名字后面另外写出来的缩写：名字里已经带着的（“PBE 泛函”的 PBE）、和前面只差大小写的不再重复。 */
  const abbrs = (t, en) => { const names = en ? [t.en] : [t.zh, t.en]; return t.ab.filter((a, i) => !names.some((n) => n.includes(a)) && t.ab.findIndex((x) => x.toLowerCase() === a.toLowerCase()) === i); };

  // ── 复习卡片 ───────────────────────────────────────────────────────────
  /** 一个词变成复习卡片（review/review-core.js 的 addMine 要的样子）：正面是词，背面是两句解释。编号固定，不会重复加。 */
  function flashcard(t, en) {
    const ab = abbrs(t, en).join(en ? ' / ' : '、');
    return { id: `gloss-${t.id}`, front: en ? t.en + (ab ? ` (${ab})` : '') : t.zh + (ab ? `（${ab}）` : ''), back: en ? `${t.d[1]}\n${t.m[1]}` : `${t.d[0]}\n${t.m[0]}\n${t.en}`, tags: [en ? 'glossary' : '名词解释'] };
  }

  const API = { KEY, index, parseForm, inScope, variants, formsOf, matcher, scan, picker, capFor, pick, pageOf, dirOf, otherSense, sortKey, initial, collate, warm, score, search, suggest, symbol, abbrs, flashcard, plain, isCJK };
  root.MOLASTRIA_GLOSSARY_CORE = API;
  if (typeof module === 'object' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
