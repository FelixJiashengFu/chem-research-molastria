/* “从一个分子开始”（/molecule/）的纯逻辑：认出输入的是什么（名字、SMILES、InChI、CAS 号、分子式、结构文件），把它变成一个结构，
   找官能团和对应的红外谱带，数核磁的环境，排出“接下来能做什么”。没有 DOM；要联网的地方 fetch 由调用者给，要 RDKit 的地方 R 由调用者给
   （tools/molecule-test.mjs 测）。
   别的工具也可以用：先载入 ../extract/extract-core.js、common-names.js 和本文件，然后
     MolAstriaMolecule.looksLike('CO')                       → { kind, value, sure, others }
     MolAstriaMolecule.resolve('阿司匹林', { fetch, signal }) → Promise<{ smiles, name, zh, source, … } 或 { error, … }>，不会 reject
   查名字的顺序：站内名单 → PubChem（名字、CAS 号、InChI、InChIKey）→ 名单里没有的中文名问 Wikidata。浏览器直接问，不经过账号服务。
   浏览器：window.MolAstriaMolecule；node：module.exports。 */
(function (root) {
  'use strict';
  const inNode = typeof module === 'object' && !!module.exports;
  const NAMES = () => root.MolAstriaCommonNames || (inNode ? require('./common-names.js') : null);
  const EXTRACT = () => { if (!root.MolAstriaExtract && inNode) require('../extract/extract-core.js'); return root.MolAstriaExtract || null; };

  const SYMBOLS = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe '
    + 'Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr '
    + 'Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split(' ');
  const Z = Object.fromEntries(SYMBOLS.map((s, i) => [s, i + 1]));
  const NONMETAL = new Set('H He B C N O F Ne Si P S Cl Ar Ge As Se Br Kr Te I Xe At Rn'.split(' '));
  const isMetal = (el) => !!Z[el] && !NONMETAL.has(el);
  // 过渡金属和镧系、锕系：自旋态和配位几何都不能从 SMILES 里看出来
  const isTransition = (el) => { const z = Z[el] || 0; return (z >= 21 && z <= 30) || (z >= 39 && z <= 48) || (z >= 57 && z <= 80) || (z >= 89 && z <= 112); };

  // ── 文字的整理 ────────────────────────────────────────────────────────
  const INVISIBLE = new RegExp(`[${String.fromCharCode(0x200b, 0x200c, 0x200d, 0x2060, 0xfeff, 0xad)}]`, 'g');
  const CJK = /[㐀-鿿]/;
  /** 全角变半角、下标数字变普通数字、各种横线变减号、去掉看不见的字符。结构文件不走这一步。 */
  const tidy = (s) => String(s ?? '').normalize('NFKC').replace(INVISIBLE, '').replace(/[‐‑‒–—―−]/g, '-').replace(/[’‘′`´]/g, "'").replace(/、/g, ',').trim();
  // 繁体字在化学名里常见的那些：繁、简成对写。台湾的“胺酸”就是“氨酸”，“矽”就是“硅”。
  const TRAD = new Map('氣气體体鹼碱鹽盐醯酰銨铵鉀钾鈉钠鈣钙鎂镁鋰锂鋁铝鐵铁銅铜鋅锌銀银鉑铂鈀钯釕钌銠铑銥铱鎳镍鈷钴鈦钛鋯锆鉻铬錳锰鉬钼鎢钨鉛铅錫锡銫铯矽硅磺磺氫氢滷卤鹵卤環环開开雙双單单對对間间鄰邻順顺異异類类鏈链離离發发變变電电雜杂聯联內内過过亞亚碸砜羥羟縮缩縮缩藥药維维醣糖黃黄藍蓝綠绿紅红檸柠膽胆腎肾蘿萝蔔卜黴霉寧宁鳥鸟馬马來来爾尔納纳麗丽風风熱热蘇苏絲丝纈缬穀谷賴赖組组樂乐薑姜養养蘭兰龍龙劑剂製制無无燐磷蒽蒽樟樟腦脑紫紫靛靛莖茎'.match(/../g).map((p) => [p[0], p[1]]));
  const simplify = (s) => (CJK.test(s) ? [...s].map((c) => TRAD.get(c) || c).join('').replace(/胺酸/g, '氨酸') : s);
  const GREEK = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'epsilon', κ: 'kappa', λ: 'lambda', μ: 'mu', π: 'pi', ω: 'omega' };
  /** 比对名字用的键：不管大小写、空格、中点、希腊字母的写法、繁简。 */
  const nameKey = (s) => simplify(tidy(s)).toLowerCase().replace(/[αβγδεκλμπω]/g, (c) => GREEK[c]).replace(/[\s·•‧∙・._]+/g, '').replace(/[{〔【]/g, '[').replace(/[}〕】]/g, ']');

  // ── CAS 号 ───────────────────────────────────────────────────────────
  /** 校验位该是几：从右往左第 1、2、3……位数字乘 1、2、3……加起来，取个位。 */
  function casDigit(cas) { const d = String(cas).replace(/\D/g, '').slice(0, -1); let s = 0; for (let i = 0; i < d.length; i++) s += (d.length - i) * Number(d[i]); return s % 10; }
  const casValid = (cas) => /^\d{2,7}-\d{2}-\d$/.test(cas) && casDigit(cas) === Number(String(cas).slice(-1));

  // ── 分子式 ───────────────────────────────────────────────────────────
  /** 'Ca(OH)2'、'CuSO4·5H2O'、'NH4+'、'SO4 2-' → { counts, charge }；认不出就 null。 */
  function parseFormula(text) {
    let s = tidy(text).replace(/\s+(?=\d*[+-]$)/, '^').replace(/\s+/g, ''), charge = 0;
    const q = s.match(/(?:\^(\d*)|(?<=[A-Za-z\])])(\d?)(?=[+-]$)|(?<=\d)()(?=[+-]$)|())([+-]+)$/);
    if (q) { // NH4+：末尾的 4 是下标；SO4^2- 和 Ca2+：是电荷数
      const n = q[1] || (/^[A-Z][a-z]?\d?[+-]$/.test(s) ? q[2] : ''), sign = q[5][0] === '+' ? 1 : -1;
      charge = sign * (n ? Number(n) : q[5].length);
      s = q[1] !== undefined ? s.slice(0, q.index) : n ? s.replace(/\d?[+-]+$/, '') : s.replace(/[+-]+$/, '');
    }
    const counts = {};
    for (const part of s.split(/[·•.*]/)) {
      const lead = part.match(/^(\d+)(?=[A-Z([])/), mult = lead ? Number(lead[1]) : 1, body = lead ? part.slice(lead[0].length) : part;
      let i = 0, deep = 0;
      const group = (close) => {
        const out = {};
        while (i < body.length) {
          const ch = body[i];
          if (ch === '(' || ch === '[') {
            if (++deep > 6) return null;
            i++;
            const inner = group(ch === '(' ? ')' : ']');
            if (!inner) return null;
            const m = body.slice(i).match(/^\d{1,3}/), k = m ? Number(m[0]) : 1;
            if (m) i += m[0].length;
            for (const el in inner) out[el] = (out[el] || 0) + inner[el] * k;
            continue;
          }
          if (close && ch === close) { i++; return out; }
          const m = body.slice(i).match(/^([A-Z][a-z]?)(\d{0,4})/);
          const el = m && (Z[m[1]] ? m[1] : Z[m[1][0]] ? m[1][0] : '');
          if (!el || el !== m[1]) return null;
          out[el] = (out[el] || 0) + (m[2] ? Number(m[2]) : 1);
          i += m[0].length;
        }
        return close ? null : out;
      };
      const one = body ? group('') : null;
      if (!one) return null;
      for (const el in one) counts[el] = (counts[el] || 0) + one[el] * mult;
    }
    const n = Object.values(counts).reduce((a, b) => a + b, 0);
    return n && n < 5000 && Object.values(counts).every((v) => v > 0) ? { counts, charge } : null;
  }
  /** Hill 顺序：有碳时 C、H 在前，其余按字母；没有碳时全按字母。 */
  function hill(counts, sep = '') {
    const keys = Object.keys(counts).filter((k) => counts[k]).sort(), order = counts.C ? ['C', 'H', ...keys.filter((k) => k !== 'C' && k !== 'H')].filter((k) => counts[k]) : keys;
    return order.map((k) => k + (counts[k] > 1 ? counts[k] : '')).join(sep);
  }
  const sameCounts = (a, b) => { const ks = Object.keys(a); return ks.length === Object.keys(b).length && ks.every((k) => a[k] === b[k]); };

  // ── SMILES 的样子 ─────────────────────────────────────────────────────
  const BRACKET = /^\[\d{0,3}([A-Z][a-z]?|[bcnops]|se|as|te|si|\*)(?:@{1,2}(?:(?:TH|AL|SP|TB|OH)\d{1,2})?)?(?:H\d?)?(?:\+\d{1,2}|-\d{1,2}|\++|-+)?(?::\d+)?\]/;
  /** 只看写法（括号配不配对、环编号成不成对、字符认不认识），不管价态。why：char | bracket | paren | ring | bond | aromatic。 */
  function smilesShape(text) {
    const s = String(text ?? '').trim(), rings = new Set();
    let i = 0, atoms = 0, open = 0, last = '', aromatic = false, ringed = false;
    const no = (why, at = i) => ({ ok: false, why, at, atoms });
    if (!s) return no('char');
    while (i < s.length) {
      const rest = s.slice(i), ch = s[i];
      if (ch === '[') {
        const m = BRACKET.exec(rest);
        if (!m || (m[1] !== '*' && !Z[m[1][0].toUpperCase() + m[1].slice(1)])) return no('bracket');
        atoms++; i += m[0].length; last = 'atom'; continue;
      }
      const a = /^(?:Cl|Br|[BCNOPSFI*]|[bcnops])/.exec(rest);
      if (a) { if (/^[a-z]/.test(a[0])) aromatic = true; atoms++; i += a[0].length; last = 'atom'; continue; }
      if (/^\d/.test(ch) || (ch === '%' && /^%\d\d/.test(rest))) {
        if (last !== 'atom' && last !== 'bond') return no('ring');
        if (!atoms) return no('ring');
        const id = ch === '%' ? rest.slice(1, 3) : ch;
        if (rings.has(id)) rings.delete(id); else rings.add(id);
        ringed = true; i += ch === '%' ? 3 : 1; last = 'atom'; continue;
      }
      if (ch === '(') { if (last !== 'atom') return no('paren'); open++; i++; last = 'open'; continue; }
      if (ch === ')') { if (!open || last !== 'atom') return no('paren'); open--; i++; last = 'atom'; continue; }
      if (ch === '.') { if (last !== 'atom') return no('bond'); i++; last = 'dot'; continue; }
      if ('-=#$:/\\~'.includes(ch)) { if (last === 'bond' || (!atoms && ch !== '/' && ch !== '\\') || last === 'dot') return no('bond'); i++; last = 'bond'; continue; }
      return no('char');
    }
    if (open) return no('paren');
    if (rings.size) return no('ring');
    if (last !== 'atom') return no('bond');
    if (aromatic && !ringed) return no('aromatic', 0);
    return { ok: true, atoms, plain: /^[A-Za-z]+$/.test(s) };
  }

  // ── 站内名单 ──────────────────────────────────────────────────────────
  let table = null;
  /** 名单摊开成查得动的样子（第一次用时才做）。 */
  function names() {
    if (table) return table;
    const N = NAMES(), X = EXTRACT(), entries = [], byKey = new Map(), byFormula = new Map(), byLower = new Map(), byCas = new Map(), byName = new Map(), clash = [];
    if (!N) return { entries, byKey, byFormula, byLower, byCas, byName, several: new Map(), clash };
    const used = new Set();
    const add = (e) => {
      entries.push(e); byName.set(e.en, e);
      if (e.cas) byCas.set(e.cas, e);
      const own = e.formula ? parseFormula(e.formula)?.counts : null;
      for (const a of [e.en, e.zh, ...e.alt, ...e.altZh]) {
        if (!a) continue;
        const f = own && !CJK.test(a) ? parseFormula(a) : null;
        if (f && sameCounts(f.counts, own)) { // 别名就是分子式（CO、NaCl、CH3OH）：分大小写，CO 不是 Co
          for (const k of new Set([tidy(a).replace(/\s+/g, ''), tidy(a).replace(/\s+/g, '').replace(/[+-]\d*$/, '')])) { if (!byFormula.has(k)) byFormula.set(k, e); if (!byLower.has(k.toLowerCase())) byLower.set(k.toLowerCase(), e); }
          continue;
        }
        const k = nameKey(a), had = byKey.get(k);
        if (had && had !== e) clash.push([a, had.en, e.en]); else byKey.set(k, e);
      }
    };
    for (const [group] of N.GROUPS) for (const [en, zh, cas, smi, formula, alt, altZh] of N.LIST[group]) {
      const e = { en, zh, cas, smiles: smi, formula, group, alt: alt ? alt.split('|') : [], altZh: altZh ? altZh.split('|') : [] };
      if (smi[0] === '=') { // 结构取 REAGENTS 里核对过的那一条；extract-core.js 没载入时留空，查到这里再按 CAS 号问 PubChem
        const r = X?.REAGENTS.find((row) => row.slice(2).includes(smi.slice(1)));
        if (r) used.add(r);
        e.smiles = r ? r[0] : ''; e.formula = r ? r[1] : ''; e.reagent = smi.slice(1);
        e.alt = [...e.alt, ...(r ? r.slice(2).filter((n) => nameKey(n) !== nameKey(en)) : [smi.slice(1)])];
      }
      add(e);
    }
    for (const r of X?.REAGENTS || []) if (!used.has(r)) { const nice = r.slice(2).find((n) => /[a-z]{4}/.test(n)) || r[2]; add({ en: nice, zh: '', cas: '', smiles: r[0], formula: r[1], group: 'reagent', alt: r.slice(2).filter((n) => n !== nice), altZh: [], extra: true }); }
    const several = new Map();
    for (const [en, zh, list] of N.SEVERAL) for (const n of [...en.split('|'), ...(zh ? zh.split('|') : [])]) if (list.length > 1) several.set(nameKey(n), list.map((x) => byName.get(x)));
    return (table = { entries, byKey, byFormula, byLower, byCas, byName, several, clash });
  }
  const TAIL = /(?:的)?(?:分子结构|结构式|分子式|分子|结构|化合物|smiles)$|\s+(?:molecule|structure|smiles)$/i;
  /** 名字、缩写或分子式写法 → 名单里的一条，没有就 null。 */
  function find(text) {
    const T = names(), t = tidy(text), bare = t.replace(/\s+/g, '');
    return T.byFormula.get(bare) || T.byKey.get(nameKey(t)) || (TAIL.test(t) && t.replace(TAIL, '').trim() ? find(t.replace(TAIL, '')) : null) || (!Z[bare] ? T.byLower.get(bare) || null : null);
  }
  const editDistance = (a, b, cap = 3) => {
    if (Math.abs(a.length - b.length) > cap) return cap + 1;
    let p2 = null, p = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const c = [i];
      for (let j = 1; j <= b.length; j++) { c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (p2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) c[j] = Math.min(c[j], p2[j - 2] + 1); }
      p2 = p; p = c;
    }
    return p[b.length];
  };
  /** 没找到时：名单里写法最接近的几个（拼错一两个字母、少打了一截）。 */
  function closest(text, limit = 4) {
    const k = nameKey(text), zh = CJK.test(k), out = [];
    if (k.length < 2) return out;
    for (const e of names().entries) {
      let best = Infinity;
      for (const a of zh ? [e.zh, ...e.altZh] : [e.en, ...e.alt]) {
        if (!a) continue;
        const n = nameKey(a), room = zh ? (Math.max(k.length, n.length) >= 3 ? 1 : 0) : k.length >= 9 ? 3 : k.length >= 5 ? 2 : k.length >= 4 ? 1 : 0;
        if (k.length >= (zh ? 2 : 4) && n.startsWith(k)) best = Math.min(best, 0.5 + (n.length - k.length) / 100);
        else if (n.length >= (zh ? 2 : 5) && k.includes(n)) best = Math.min(best, 1.5 + (k.length - n.length) / 100);
        else if (k.length >= (zh ? 2 : 5) && n.includes(k)) best = Math.min(best, 1.6 + (n.length - k.length) / 100);
        else { const d = editDistance(k, n, room); if (d <= room) best = Math.min(best, d); }
      }
      if (best < Infinity) out.push([best, e]);
    }
    return out.sort((a, b) => a[0] - b[0]).slice(0, limit).map(([, e]) => e);
  }

  // ── 输入的是什么 ──────────────────────────────────────────────────────
  const looksFile = (s) => /\n/.test(s) && (/^\s*\d+[ \t]*\n/.test(s) || /V[23]000/.test(s) || /^(?:ATOM  |HETATM|CRYST1)/m.test(s) || /^\s*data_/m.test(s) || /_cell_length_a/.test(s) || /^\s*\*\s*xyz\s/mi.test(s) || /(?:^\s*[A-Z][a-z]?(?:\s+-?\d+\.\d+){3}\s*$[\s\S]*?){2}/m.test(s)) || /<CDXML[\s>]/.test(s);
  /**
   * 判断输入的是什么。返回 { kind, value, sure, others: [{ kind, value }] }：
   * kind ∈ empty | file | cid | inchi | inchikey | cas | smiles | formula | element | name | reaction；cas 另带 valid 和 digit（算出来的校验位）。
   * others 是别的读法。sure 为 false 时页面要说明是按哪一种读的，并给一个改过来的按钮：
   * CO 是一氧化碳的分子式，也是甲醇的 SMILES；NBS 是 N-溴代丁二酰亚胺，也凑得成一个 SMILES。
   */
  function looksLike(text) {
    const raw = String(text ?? '').replace(/\r\n?/g, '\n');
    const say = (kind, value, others = [], more = {}) => ({ kind, value, sure: !others.length, others, ...more });
    if (!raw.trim()) return say('empty', '');
    if (looksFile(raw)) return say('file', raw);
    let t = tidy(raw.trim().split('\n')[0]).replace(/^["'“”《「]+|["'“”》」。；;，,]+$/g, '').trim();
    if (!t) return say('empty', '');
    const link = /pubchem\.ncbi\.nlm\.nih\.gov\/compound\/([^/?#\s]+)/i.exec(t);
    if (link) { let v = link[1]; try { v = decodeURIComponent(v); } catch { /* 原样用 */ } return /^\d+$/.test(v) ? say('cid', v) : looksLike(v.replace(/_/g, ' ')); }
    let m = /^(?:pubchem\s*)?cid\s*[:#]?\s*(\d{1,9})$/i.exec(t);
    if (m) return say('cid', m[1]);
    m = /^(?:inchi\s*[=:]\s*)?(1S?\/[A-Z0-9.]+(?:\/.*)?)$/i.exec(t.replace(/^InChI=InChI=/i, 'InChI='));
    if (m && /^1S?\//.test(m[1])) return say('inchi', `InChI=${m[1]}`);
    m = /^(?:inchikey\s*[=:]\s*)?([A-Z]{14}-[A-Z]{10}-[A-Z])$/i.exec(t);
    if (m) return say('inchikey', m[1].toUpperCase());
    m = /^(?:cas\s*(?:rn|no\.?|号|登记号|number)?\s*[:#]?\s*)?\[?(\d{2,7}-\d{2}-\d)\]?$/i.exec(t);
    if (m) return say('cas', m[1], [], { valid: casValid(m[1]), digit: casDigit(m[1]) });
    m = /^smiles\s*[=:]\s*(\S+)$/i.exec(t);
    if (m) return say('smiles', m[1]);
    if (/\S>\S*>\S/.test(t) && !CJK.test(t)) return say('reaction', t);
    if (CJK.test(t)) return say('name', t);
    const bare = t.replace(/\s+/g, ''), shape = /\s/.test(t) ? { ok: false } : smilesShape(t);
    const T = names(), formulaHit = T.byFormula.get(bare), nameHit = T.byKey.get(nameKey(t));
    if (formulaHit) return say('formula', bare, shape.ok && formulaHit.smiles !== t ? [{ kind: 'smiles', value: t }] : []);
    if (nameHit) return say('name', t, shape.ok ? [{ kind: 'smiles', value: t }] : []);
    // 名单里没有：写法合乎 SMILES 就当 SMILES；只有字母又很短的（PCC、COF）也可能是缩写，留一个“按名字查”
    if (shape.ok) return say('smiles', t, shape.plain && t.length <= 6 ? [{ kind: 'name', value: t }] : []);
    if (Z[bare]) return say('element', `[${bare}]`, [{ kind: 'name', value: t }]);
    m = /^([A-Z][a-z]?)(\d?)([+-])$/.exec(bare);
    if (m && Z[m[1]]) return say('element', `[${m[1]}${m[3]}${m[2] && m[2] !== '1' ? m[2] : ''}]`);
    // C1CC：环没有闭合的 SMILES。分子式里不会写“1”又马上重复同一个元素
    if (shape.why && shape.why !== 'char' && /([BCNOPSF])1\1/.test(bare)) return say('smiles', t, [{ kind: 'name', value: t }]);
    const f = parseFormula(t);
    if (f && (/\d/.test(bare) || bare.length <= 4 || /[A-Z][a-z]/.test(bare))) return say('formula', /\s\d*[+-]$/.test(t) ? t : bare, [{ kind: 'name', value: t }]);
    // 字符都对、括号或环编号没写完：是写坏了的 SMILES，告诉人哪里不对，不要拿去当名字查
    if (shape.why && shape.why !== 'char' && /[=#()[\]@/\\\d]/.test(t)) return say('smiles', t, [{ kind: 'name', value: t }]);
    if (names().byLower.has(bare) && !/\s/.test(t)) return say('formula', bare); // co2、nacl：大小写没写对，意思清楚
    return say('name', t);
  }

  // ── 联网查 ────────────────────────────────────────────────────────────
  const PUG = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound', PROPS = 'property/Title,MolecularFormula,SMILES,ConnectivitySMILES,IUPACName,InChIKey,Charge/JSON';
  const enc = encodeURIComponent;
  const URLS = {
    name: (n) => (/[/\\?#%]/.test(n) ? { url: `${PUG}/name/${PROPS}`, body: `name=${enc(n)}` } : { url: `${PUG}/name/${enc(n)}/${PROPS}` }),
    cid: (ids) => ({ url: `${PUG}/cid/${[].concat(ids).map(Number).filter((n) => n > 0).join(',')}/${PROPS}` }),
    inchikey: (k) => ({ url: `${PUG}/inchikey/${enc(k)}/${PROPS}` }),
    inchi: (v) => ({ url: `${PUG}/inchi/${PROPS}`, body: `inchi=${enc(v)}` }), // InChI 里有斜杠，只能放在 POST 的表单里
    formula: (f, max = 12) => ({ url: `${PUG}/fastformula/${enc(f)}/cids/JSON?MaxRecords=${max}` }),
    wikidataSearch: (q) => ({ url: `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${enc(q)}&language=zh&uselang=zh&type=item&limit=6&format=json&origin=*` }),
    wikidataItems: (ids) => ({ url: `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${enc(ids.join('|'))}&props=claims|labels|aliases&languages=zh|zh-hans|zh-cn|en&format=json&origin=*` }),
  };
  const fail = (code, url = '') => Object.assign(new Error(code), { code, where: /wikidata/.test(url) ? 'Wikidata' : 'PubChem' });
  const waitMs = (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(fail('aborted')); return; }
    const stop = () => { clearTimeout(t); reject(fail('aborted')); }, t = setTimeout(() => { signal?.removeEventListener?.('abort', stop); resolve(); }, ms);
    signal?.addEventListener?.('abort', stop, { once: true });
  });
  const LIMITS = { gap: 220, timeout: 12000, cache: 200, retryAfter: 1200 };
  const memory = new Map();
  let nextAt = 0;
  /** 问一次：两次之间至少隔 0.22 秒（PubChem 要求每秒不超过 5 次），12 秒没回音就算超时，忙的时候只重试一次，问过的记在内存里。
      404 返回 null；别的问题抛出带 code 的错误：offline | timeout | busy | server | aborted。 */
  async function ask({ url, body }, o = {}, again = true) {
    const f = o.fetch || (typeof fetch === 'function' ? fetch.bind(root) : null), id = `${url} ${body || ''}`, gap = o.gap ?? LIMITS.gap;
    if (o.signal?.aborted) throw fail('aborted');
    if (memory.has(id)) return memory.get(id);
    if (!f) throw fail('offline', url);
    o.onAsk?.(/wikidata/.test(url) ? 'Wikidata' : 'PubChem');
    const now = Date.now(), slot = Math.max(now, nextAt);
    nextAt = slot + gap;
    if (slot > now) await waitMs(slot - now, o.signal);
    const ctl = new AbortController(), stop = () => ctl.abort();
    let late = false;
    o.signal?.addEventListener?.('abort', stop, { once: true });
    const timer = setTimeout(() => { late = true; ctl.abort(); }, o.timeout ?? LIMITS.timeout);
    let status = 0, json = null;
    try {
      const r = await f(url, { signal: ctl.signal, ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body } : {}) });
      status = r.status;
      json = await r.json().catch(() => null);
    } catch {
      throw fail(o.signal?.aborted ? 'aborted' : late ? 'timeout' : 'offline', url);
    } finally { clearTimeout(timer); o.signal?.removeEventListener?.('abort', stop); }
    if (status === 429 || status === 503) {
      if (!again) throw fail('busy', url);
      await waitMs(o.retryAfter ?? LIMITS.retryAfter, o.signal);
      return ask({ url, body }, o, false);
    }
    const missing = status === 404 || status === 400 || /NotFound|BadRequest/i.test(json?.Fault?.Code || '');
    if (!missing && (status < 200 || status >= 300 || !json)) throw fail('server', url);
    memory.set(id, missing ? null : json);
    if (memory.size > LIMITS.cache) memory.delete(memory.keys().next().value);
    return missing ? null : json;
  }
  /** PubChem 的回答 → [{ cid, name, formula, smiles, iupac, inchikey, charge }]。字段名 2025 年改过，新旧都认。标题里的 P-Cresol 改回 p-cresol。 */
  function pubchemRows(json) {
    return (json?.PropertyTable?.Properties || []).map((p) => ({
      cid: Number(p.CID) || 0, name: String(p.Title || p.IUPACName || '').replace(/^[OMP]-[A-Z](?=[a-z])/, (x) => x.toLowerCase()), formula: String(p.MolecularFormula || '').replace(/[+-]\d*$/, ''),
      smiles: String(p.SMILES || p.IsomericSMILES || p.ConnectivitySMILES || p.CanonicalSMILES || ''), iupac: String(p.IUPACName || ''), inchikey: String(p.InChIKey || ''), charge: Number(p.Charge) || 0,
    })).filter((p) => p.cid);
  }
  const claim = (e, p) => { const v = e.claims?.[p]?.find((c) => c.mainsnak?.datavalue)?.mainsnak.datavalue.value; return typeof v === 'string' ? v : ''; };
  /** Wikidata 的条目 → 有结构的那些。P2017 带立体的 SMILES，P233 不带的，P231 CAS 号，P235 InChIKey，P662 PubChem CID。 */
  function wikidataRows(json, query) {
    const key = nameKey(query);
    return Object.values(json?.entities || {}).map((e) => {
      const labels = [...Object.values(e.labels || {}), ...Object.values(e.aliases || {}).flat()].map((l) => l.value), zh = ['zh-hans', 'zh-cn', 'zh'].map((l) => e.labels?.[l]?.value).find(Boolean) || '';
      const cas = claim(e, 'P231');
      return { smiles: claim(e, 'P2017') || claim(e, 'P233'), name: e.labels?.en?.value || '', zh: simplify(zh), cas: casValid(cas) ? cas : '', inchikey: claim(e, 'P235'), cid: Number(claim(e, 'P662')) || 0, formula: '', iupac: '', exact: labels.some((l) => nameKey(l) === key) };
    }).filter((r) => r.smiles && smilesShape(r.smiles).ok);
  }

  const blank = { smiles: '', name: '', zh: '', cas: '', formula: '', cid: 0, iupac: '', inchikey: '' };
  const fromEntry = (e) => ({ ...blank, smiles: e.smiles, name: e.en, zh: e.zh, cas: e.cas, formula: e.formula, group: e.group, source: 'list' });
  const fromPubchem = (p, more = {}) => { const known = names().entries.find((e) => !e.extra && e.en.toLowerCase() === p.name.toLowerCase()); return { ...blank, ...p, name: known ? known.en : p.name, zh: known ? known.zh : '', source: 'pubchem', ...more }; };

  /** 一种读法 → 结构。见文件头。opts：{ fetch, signal, as（指定按哪一种读，跳过判断）, onAsk（要去问哪一家了）, timeout, gap }。
      error ∈ empty | file | reaction | smiles（写法有错，带 why、at）| cas-digit（带 digit）| several（带 choices）| not-found | no-structure | offline | timeout | busy | server | aborted；
      后面这几种带 near（名单里写法最近的）和 where（哪一家没回应）。 */
  async function resolve(text, opts = {}) {
    let read = looksLike(text);
    if (opts.as && opts.as !== read.kind) {
      const other = read.others.find((o) => o.kind === opts.as);
      read = { kind: opts.as, value: other ? other.value : tidy(text), sure: false, others: [{ kind: read.kind, value: read.value }, ...read.others.filter((o) => o.kind !== opts.as)] };
    }
    const miss = (error, more = {}) => ({ error, ...more, read }), hit = (r) => ({ ...r, read });
    try {
      const v = read.value;
      if (read.kind === 'empty') return miss('empty');
      if (read.kind === 'file' || read.kind === 'reaction') return miss(read.kind);
      if (read.kind === 'smiles') { const s = smilesShape(v); return s.ok ? hit({ ...blank, smiles: v, source: 'input' }) : miss('smiles', { why: s.why, at: s.at }); }
      if (read.kind === 'element') return hit({ ...blank, smiles: v, source: 'input' });
      if (read.kind === 'cas' && !read.valid) return miss('cas-digit', { digit: read.digit });
      if (['cid', 'inchi', 'inchikey', 'cas'].includes(read.kind)) {
        const known = read.kind === 'cas' ? names().byCas.get(v) : null;
        if (known?.smiles) return hit(fromEntry(known));
        const rows = pubchemRows(await ask(read.kind === 'cas' ? URLS.name(v) : URLS[read.kind](v), opts)), p = rows.find((r) => r.smiles);
        if (!p) return miss(rows.length ? 'no-structure' : 'not-found', { near: [] });
        return hit(fromPubchem(p, { cas: read.kind === 'cas' ? v : '', also: rows.filter((r) => r !== p && r.smiles).slice(0, 5) }));
      }
      if (read.kind === 'formula') {
        const e = names().byFormula.get(v) || names().byLower.get(v);
        if (e?.smiles) return hit(fromEntry(e));
        return await byFormula(v, opts, miss);
      }
      // 名字
      const list = names().several.get(nameKey(v));
      if (list) return miss('several', { why: 'name', choices: list.filter((e) => e.smiles).map(fromEntry) });
      const e = find(v);
      if (e?.smiles) return hit(fromEntry(e));
      if (CJK.test(v)) {
        const found = await ask(URLS.wikidataSearch(v), opts), list = (found?.search || []).filter((x) => /^Q\d+$/.test(x.id)), ids = list.map((x) => x.id);
        const rows = ids.length ? wikidataRows(await ask(URLS.wikidataItems(ids), opts), v) : [], exact = rows.filter((r) => r.exact);
        const out = (r) => ({ ...blank, ...r, exact: undefined, source: 'wikidata' });
        if (exact.length === 1 || rows.length === 1) return hit(out(exact[0] || rows[0]));
        if (rows.length) return miss('several', { why: 'name', choices: (exact.length ? exact : rows).slice(0, 8).map(out) });
        // 词条有、结构没有：多半是蛋白质、高分子或混合物（胰岛素、聚乙烯）
        if (list.some((x) => nameKey(x.label || '') === nameKey(v) || nameKey(x.match?.text || '') === nameKey(v))) return miss('no-structure', { near: closest(v).map(fromEntry) });
        return miss('not-found', { near: closest(v).map(fromEntry), zh: true });
      }
      const rows = pubchemRows(await ask(URLS.name(e?.cas || v), opts)), p = rows.find((r) => r.smiles);
      if (!p) return miss(rows.length ? 'no-structure' : 'not-found', { near: closest(v).map(fromEntry) });
      return hit(fromPubchem(p, { ...(e ? { name: e.en, zh: e.zh, cas: e.cas } : {}), also: rows.filter((r) => r !== p && r.smiles).slice(0, 5) }));
    } catch (err) {
      if (!err?.code || typeof err.code !== 'string') throw err;
      return miss(err.code, { where: err.where, near: read.kind === 'name' ? closest(read.value).map(fromEntry) : [] });
    }
  }
  /** 一个分子式往往有很多异构体：名单里同式的 + PubChem 里排在前面的，给出来让人挑。 */
  async function byFormula(v, opts, miss) {
    const f = parseFormula(v);
    if (!f) return miss('not-found', { near: [] });
    const mine = names().entries.filter((e) => e.smiles && e.formula && sameCounts(parseFormula(e.formula)?.counts || {}, f.counts)).map(fromEntry);
    let more = [], offline = '';
    try {
      const ids = (await ask(URLS.formula(hill(f.counts)), opts))?.IdentifierList?.CID || [];
      if (ids.length) more = pubchemRows(await ask(URLS.cid(ids.slice(0, 12)), opts));
    } catch (e) { if (e.code === 'aborted' || !mine.length) throw e; offline = e.code; }
    const seen = new Set(mine.map((m) => m.name.toLowerCase())), whole = !!f.counts.C && Object.keys(f.counts).every((k) => !isMetal(k));
    more = more.filter((p) => p.smiles && p.name.length <= 70 && !/\[\d/.test(p.smiles) && (!f.charge || p.charge === f.charge) && (!whole || (!p.smiles.includes('.') && !/\[[^\]]*[+-]\d?\]/.test(p.smiles.replace(/\[N\+\]\(=O\)\[O-\]/g, '')))) && !seen.has(p.name.toLowerCase())).slice(0, 8 - Math.min(4, mine.length)).map((p) => fromPubchem(p));
    const choices = [...mine.slice(0, 8), ...more];
    if (choices.length === 1 && !f.counts.C) return { ...choices[0], read: miss('').read }; // 无机物的分子式只对上一个：就是它
    return choices.length ? miss('several', { why: 'formula', choices, partial: offline }) : miss('not-found', { near: [], why: 'formula' });
  }
  /** 已经有结构、没有名字时，用 InChIKey 去认：InChIKey 是散列值，送出去的不是结构本身。没收录就返回 null。 */
  async function nameByKey(inchikey, opts = {}) {
    try { const p = pubchemRows(await ask(URLS.inchikey(inchikey), opts))[0]; return p ? fromPubchem(p) : null; } catch (e) { return e?.code ? { error: e.code } : null; }
  }

  // ── 官能团和红外（要 RDKit）─────────────────────────────────────────────
  const compiled = new WeakMap();
  /** 一个 SMARTS 在分子里的全部命中：[{ atoms, bonds }]。查询编译一次就留着。 */
  function hits(R, mol, smarts) {
    if (!compiled.has(R)) compiled.set(R, new Map());
    const cache = compiled.get(R);
    if (!cache.has(smarts)) cache.set(smarts, R.get_qmol(smarts));
    const q = cache.get(smarts);
    if (!q || !q.is_valid()) throw new Error(`bad SMARTS ${smarts}`);
    let v = JSON.parse(mol.get_substruct_matches(q) || '[]');
    if (!Array.isArray(v)) v = [v];
    return v.filter((m) => m?.atoms?.length);
  }
  const withMol = (R, smiles, fn) => { const m = R.get_mol(String(smiles || '')); if (!m) return null; try { return m.is_valid() ? fn(m) : null; } finally { m.delete(); } };

  // 官能团：[代号, 中文, English, SMARTS]
  const GROUPS = [
    ['acid', '羧酸', 'carboxylic acid', '[#6X3](=[OX1])[OX2H1]'],
    ['carboxylate', '羧酸根', 'carboxylate', '[#6X3](=[OX1])[OX1-]'],
    ['anhydride', '酸酐', 'acid anhydride', '[#6X3](=[OX1])[OX2][#6X3]=[OX1]'],
    ['ester', '酯', 'ester', '[#6X3;!$([#6](=[OX1])([#8])[#8,#7])](=[OX1])[OX2H0][#6;!$([#6]=[OX1])]'],
    ['lactam4', 'β-内酰胺', 'β-lactam', '[NX3;r4][#6X3;r4]=[OX1]'],
    ['amide', '酰胺', 'amide', '[#6X3;!$([#6](=[OX1])([#7])[#7,#8,#16])](=[OX1])[#7X3]'],
    ['ketone', '酮', 'ketone', '[#6][#6X3](=[OX1])[#6]'],
    ['aldehyde', '醛', 'aldehyde', '[$([CX3H1]([#6])=[OX1]),$([CX3H2]=[OX1])]'],
    ['alcohol', '醇', 'alcohol', '[CX4][OX2H]'],
    ['phenol', '酚', 'phenol', 'c[OX2H]'],
    ['ether', '醚', 'ether', '[#6;!$([#6]=[OX1,NX2])][OX2H0][#6;!$([#6]=[OX1,NX2])]'],
    ['amine', '胺', 'amine', '[NX3;!$(N~[!#6;!#1]);!$(N[#6]=[O,N,S]);!$(N[CX2]#N)][#6]'],
    ['ammonium', '铵', 'ammonium', '[NX4+]'],
    ['nitrile', '腈', 'nitrile', '[#6][CX2]#[NX1]'],
    ['nitro', '硝基', 'nitro group', '[#6][NX3+](=[OX1])[OX1-]'],
    ['arene', '芳环', 'aromatic ring', '[a;r5,r6]'],
    ['alkene', '碳碳双键', 'C=C double bond', '[CX3]=[CX3]'],
    ['alkyne', '碳碳三键', 'C≡C triple bond', '[CX2]#[CX2]'],
    ['halide', '卤代物', 'organohalide', '[#6][F,Cl,Br,I]'],
    ['thiol', '硫醇', 'thiol', '[#6][SX2H]'],
    ['sulfide', '硫醚', 'thioether', '[#6][SX2][#6]'],
    ['sulfoxide', '亚砜', 'sulfoxide', '[#6][SX3](=[OX1])[#6]'],
    ['sulfone', '砜', 'sulfone', '[#6][SX4](=[OX1])(=[OX1])[#6]'],
    ['sulfonamide', '磺酰胺', 'sulfonamide', '[SX4](=[OX1])(=[OX1])[NX3]'],
    ['phosphine', '膦', 'phosphine', '[PX3]([#6])([#6])[#6]'],
    ['phosphate', '磷酸（酯）', 'phosphate', '[PX4](=[OX1])([OX2,OX1-])([OX2,OX1-])[OX2,OX1-]'],
    ['boronic', '硼酸（酯）', 'boronic acid or ester', '[#6][BX3]([OX2])[OX2]'],
  ];
  function groups(R, smiles) {
    return withMol(R, smiles, (mol) => {
      const out = [];
      for (const [id, zh, en, smarts] of GROUPS) { const h = hits(R, mol, smarts); if (h.length) out.push({ id, zh, en, count: id === 'arene' ? 0 : h.length, atoms: [...new Set(h.flatMap((x) => x.atoms))] }); }
      return out;
    });
  }

  // 每条：row 是谱图馆“红外特征频率”表里那一行的英文名（表改了名字，测试会报），smarts 是什么样的基团算数。
  // geo：还要双键的构型对得上；co：C=O 的那几行，共轭和小环会让位置移动，另外说一句。
  const HALO2 = '!$([CX4]([F,Cl,Br,I])[F,Cl,Br,I])';
  const IR = [
    { row: 'O–H, free alcohol or phenol', smarts: '[#6;!$([#6]=[OX1])][OX2H]' },
    { row: 'O–H, hydrogen-bonded alcohol', smarts: '[#6;!$([#6]=[OX1])][OX2H]' },
    { row: 'O–H, carboxylic acid', smarts: '[OX2H][#6X3]=[OX1]' },
    { row: 'N–H, amine', smarts: '[NX3;H1,H2;!$(N~[!#6;!#1]);!$(N[#6]=[O,N,S])][#6]' },
    { row: 'N–H, amide', smarts: '[#7X3;H1,H2][#6X3]=[OX1]' },
    { row: '≡C–H, terminal alkyne', smarts: '[CX2H1]#[CX2]' },
    { row: '=C–H, alkene and aromatic', smarts: '[$([cX3;H1]),$([CX3;H1,H2]=[CX3])]' },
    { row: 'C–H, alkyl', smarts: `[CX4;H1,H2,H3;!r3;${HALO2}]` },
    { row: 'C–H, aldehyde', smarts: '[$([CX3H1]([#6])=[OX1]),$([CX3H2]=[OX1])]' },
    { row: 'S–H, thiol', smarts: '[#6][SX2H]' },
    { row: 'C≡N, nitrile', smarts: '[#6][CX2]#[NX1]' },
    { row: 'C≡C, alkyne', smarts: '[CX2]#[CX2]' },
    { row: 'N=C=O, isocyanate', smarts: '[NX2]=[CX2]=[OX1]' },
    { row: 'N₃, azide', smarts: '[NX2]=[NX2+]=[NX1-]' },
    { row: 'CO₂ (air)', smarts: '[OX1]=[CX2]=[OX1]' },
    { row: 'C=O, acid chloride', smarts: '[#6X3](=[OX1])[Cl]', co: true },
    { row: 'C=O, anhydride', smarts: '[#6X3](=[OX1])[OX2][#6X3]=[OX1]', co: true },
    { row: 'C=O, ester', smarts: '[#6X3;!$([#6](=[OX1])([#8])[#8,#7])](=[OX1])[OX2H0][#6;!$([#6]=[OX1])]', co: true },
    { row: 'C=O, aldehyde', smarts: '[$([CX3H1]([#6])=[OX1]),$([CX3H2]=[OX1])]=[OX1]', co: true },
    { row: 'C=O, ketone', smarts: '[#6][#6X3;!$([#6](=[OX1])[$([CX3]=[CX3]),$([c])])](=[OX1])[#6]', co: true },
    { row: 'C=O, carboxylic acid (dimer)', smarts: '[#6X3](=[OX1])[OX2H1]', co: true },
    { row: 'C=O, conjugated or aryl ketone', smarts: '[#6][#6X3;$([#6](=[OX1])[$([CX3]=[CX3]),$([c])])](=[OX1])[#6]' },
    { row: 'C=O, amide (amide I)', smarts: '[#6X3;!$([#6](=[OX1])([#7])[#7,#8,#16])](=[OX1])[#7X3]', co: true },
    { row: 'COO⁻, carboxylate', smarts: '[CX3;!$([CX3](=[OX1])([OX1-])[#7,#8;!$([OX1-]);!$([OX1]=[#6])])](=[OX1])[OX1-]' },
    { row: 'C=C, alkene', smarts: '[CX3;!$([CX3]F)]=[CX3;!$([CX3]F)]' },
    { row: 'C=C, aromatic ring', smarts: 'c:c' },
    { row: 'N–H bend, amide II', smarts: '[NX3H1;!R][CX3;!$([CX3](=[OX1])([#7])[#7,#8])]=[OX1]' },
    { row: 'NO₂, nitro', smarts: '[#6][NX3+](=[OX1])[OX1-]' },
    { row: 'CH₂ and CH₃ bends', smarts: `[CX4;H2,H3;!$([CX4][Si]);${HALO2}]` },
    { row: 'S=O, sulfone', smarts: '[#6][SX4](=[OX1])(=[OX1])[#6]' },
    { row: 'S=O, sulfoxide', smarts: '[#6][SX3](=[OX1])[#6]' },
    { row: 'C–F', smarts: '[#6]F' },
    { row: 'C–O, alcohol, ether, ester', smarts: '[#6][OX2;!r3;!$([OX2H][#6]=[OX1]);!$([OX2][Si])]' },
    { row: 'Si–O–Si', smarts: '[Si][OX2][Si]' },
    { row: '=C–H out-of-plane, trans alkene', smarts: '[#6][CX3H1;!R]=[CX3H1;!R][#6]', geo: 'E' },
    { row: '=C–H out-of-plane, vinyl', smarts: '[CX3H2]=[CX3H1]' },
    { row: '=C–H out-of-plane, cis alkene', smarts: '[#6][CX3H1]=[CX3H1][#6]', geo: 'Z' },
    { row: 'Aromatic C–H out-of-plane, monosubstituted', smarts: '[cH]1[cH][cH][cH][cH][c;H0;R1]1' },
    { row: 'Aromatic C–H out-of-plane, ortho', smarts: '[cH]1[cH][cH][cH][c;H0;R1][c;H0;R1]1' },
    { row: 'Aromatic C–H out-of-plane, meta', smarts: '[cH]1[cH][cH][c;H0;R1][cH][c;H0;R1]1' },
    { row: 'Aromatic C–H out-of-plane, para', smarts: '[cH]1[cH][c;H0;R1][cH][cH][c;H0;R1]1' },
    { row: 'C–Cl', smarts: '[CX4][Cl]' },
    { row: 'C–Br', smarts: '[CX4][Br]' },
  ];
  // 表里没有的常见基团：分子里有就老实说表里没有这一行，不替它编一个范围
  const IR_MISSING = [
    ['碳酸酯、氨基甲酸酯或脲的 C=O', 'the C=O of a carbonate, carbamate or urea', '[#6X3](=[OX1])([#7,#8;!$([OX1]);!$([OX2H])])[#7,#8;!$([OX1]);!$([OX2H])]'],
    ['芳杂环上的 N–H', 'the ring N–H of a heteroaromatic', '[nH;!$(n[#6]=[OX1])]'],
    ['脒或胍的 N–H 和 C=N', 'the N–H and C=N of an amidine or guanidine', '[NX3][CX3]=[NX2]'],
    ['铵的 N–H', 'ammonium N–H', '[NX4+;!H0]'],
    ['磺酰胺、磺酸或硫酸酯的 S=O', 'the S=O of a sulfonamide, sulfonic acid or sulfate', '[SX4](=[OX1])(=[OX1])[#7,#8]'],
    ['磷的 P=O 和 P–O', 'P=O and P–O', '[#15]~[#8]'],
    ['硼的 B–O 或 B–F', 'B–O or B–F', '[#5]~[#8,#9]'],
    ['N–N 或 N=N', 'N–N or N=N', '[#7;!$([#7+])]~[#7;!$([#7+])]'],
  ];
  const CONJ = '[$([CX3]=[CX3]),$([c])]-[CX3]=[OX1]', STRAIN = '[#6;r3,r4,r5]=[OX1]';
  const spans = (text) => String(text).split(',').map((p) => { const v = p.trim().split(/[–-]/).map(Number); return v.length === 1 ? [v[0], v[0]] : [Math.min(...v), Math.max(...v)]; }).filter((v) => v.every(Number.isFinite));
  /** 这个分子该有的红外谱带。rows 是谱图馆 ir-groups 表的 rows（每行 [基团, 范围, 强度, 说明]，前两格之外都是 { zh, en }）。
      返回 { bands: [{ label, range, spans, strength, note, atoms, bonds, n, conj, strain }], missing: [[中文, English]] }，从高波数排到低波数。 */
  function bands(R, smiles, rows) {
    const by = new Map(rows.map((r) => [r[0].en, r]));
    return withMol(R, smiles, (mol) => {
      const geo = new Map((JSON.parse(mol.get_stereo_tags() || '{}').CIP_bonds || []).map(([a, b, l]) => [`${Math.min(a, b)}-${Math.max(a, b)}`, l.replace(/[()]/g, '')]));
      const conj = new Set(hits(R, mol, CONJ).flatMap((h) => h.atoms)), strain = new Set(hits(R, mol, STRAIN).map((h) => h.atoms[0])), out = [];
      const carbonyls = new Set(hits(R, mol, '[#6X3]=[OX1]').map((h) => h.atoms[0]));
      for (const g of IR) {
        let h = hits(R, mol, g.smarts);
        if (g.geo) h = h.filter(({ atoms: a }) => { const l = geo.get(`${Math.min(a[1], a[2])}-${Math.max(a[1], a[2])}`); return l ? l === g.geo : false; });
        if (g.geo === 'Z') h = [...h, ...hits(R, mol, '[#6;R][CX3H1;R]=[CX3H1;R][#6;R]').filter(({ atoms: a }) => !geo.has(`${Math.min(a[1], a[2])}-${Math.max(a[1], a[2])}`))]; // 小环里的双键只能是顺式，RDKit 不标
        if (!h.length) continue;
        const r = by.get(g.row);
        if (!r) throw new Error(`no IR row ${g.row}`);
        const c = g.co ? [...new Set(h.flatMap((x) => x.atoms))].filter((a) => carbonyls.has(a)) : [];
        out.push({ label: r[0], range: r[1], spans: spans(r[1]), strength: r[2], note: r[3] || '', atoms: [...new Set(h.flatMap((x) => x.atoms))], bonds: [...new Set(h.flatMap((x) => x.bonds || []))], n: h.length, conj: g.row !== 'C=O, amide (amide I)' && c.some((a) => conj.has(a)), strain: c.some((a) => strain.has(a)) });
      }
      out.sort((a, b) => b.spans[0][1] - a.spans[0][1] || b.spans[0][0] - a.spans[0][0]);
      return { bands: out, missing: IR_MISSING.filter(([, , s]) => hits(R, mol, s).length).map(([zh, en]) => [zh, en]) };
    });
  }

  // ── 核磁：几种化学环境（要 RDKit）───────────────────────────────────────
  /**
   * 把带全部氢的分子（RDKit 的 JSON）写成 SMILES，可以给一个原子贴同位素标签，可以整个翻成镜像。每个原子单独写，键一律用编号去连
   *（[C]%(1)%(2).[O]%(1)…）：这样邻居的先后就是编号的先后，手性的 @ 不用重排。
   * 不走 R.get_mol(JSON)：RDKit.js 读 JSON 时会把双键的顺反丢掉（C/C=C/C 读回来是 CC=CC）。
   * 返回 write({ i, iso }, mode)，mode 0 不写四面体的左右，1 照原样，-1 镜像；没写构型的中心和双键随手定一种。
   */
  function writer(J, small) {
    const M = J.molecules[0], def = J.defaults, atoms = M.atoms, bonds = M.bonds || [], n = atoms.length;
    const el = (i) => atoms[i].z ?? def.atom.z, order = (b) => b.bo ?? def.bond.bo, nb = atoms.map(() => []);
    bonds.forEach((b, k) => { nb[b.atoms[0]].push([b.atoms[1], k]); nb[b.atoms[1]].push([b.atoms[0], k]); });
    // 双键的顺反写成每根相邻单键“朝上”还是“朝下”：up(a, b) = 1 表示 b 在 a 的上面。顺式两边同侧，反式异侧，同一头的两个取代基总在两侧
    const same = [], up = new Map(), id = (a, b) => a * n + b, set = (a, b, v) => { up.set(id(a, b), v); up.set(id(b, a), -v); };
    const end = (p, q) => { const o = nb[p].filter(([k]) => k !== q).map(([k]) => k); return (el(p) === 6 && o.length === 2) || (el(p) === 7 && (o.length === 2 || (o.length === 1 && el(o[0]) !== 1))) ? o : null; };
    for (const b of bonds) {
      const [p, q] = b.atoms, a = order(b) === 2 && !small.has(`${Math.min(p, q)}-${Math.max(p, q)}`) ? end(p, q) : null, c = a && end(q, p);
      if (!c) continue;
      const wrote = b.stereo === 'cis' || b.stereo === 'trans', [x, y] = wrote ? b.stereoAtoms : [a[0], c[0]], flip = a.includes(x) ? 1 : -1, px = flip > 0 ? x : y, qy = flip > 0 ? y : x;
      same.push([p, px, q, qy, wrote && b.stereo === 'trans' ? -1 : 1]);
      for (const [t, r, list] of [[p, px, a], [q, qy, c]]) for (const o of list) if (o !== r) same.push([t, r, t, o, -1]);
    }
    for (let left = same.slice(); left.length;) {
      const k = Math.max(0, left.findIndex(([a, b, c, d]) => up.has(id(a, b)) || up.has(id(c, d)))), [a, b, c, d, sign] = left[k];
      if (!up.has(id(a, b))) { if (up.has(id(c, d))) set(a, b, sign * up.get(id(c, d))); else set(a, b, 1); }
      if (!up.has(id(c, d))) set(c, d, sign * up.get(id(a, b)));
      left.splice(k, 1);
    }
    const tetra = atoms.map((_, i) => (nb[i].length === 4 && [6, 7, 14, 15].includes(el(i))) || (nb[i].length === 3 && el(i) === 16));
    const bond = (i, k, b) => (order(b) === 2 ? '=' : order(b) === 3 ? '#' : up.has(id(i, k)) ? (up.get(id(i, k)) > 0 ? '/' : '\\') : '');
    return (label, mode) => atoms.map((a, i) => {
      const left = (a.stereo === 'cw' ? -1 : 1) * mode, q = a.chg ?? 0, iso = i === label.i ? label.iso : a.isotope || '';
      return `[${iso}${SYMBOLS[el(i) - 1]}${mode && tetra[i] ? (left > 0 ? '@' : '@@') : ''}${q ? (q > 0 ? `+${q}` : q) : ''}]${nb[i].map(([k, e]) => `${bond(i, k, bonds[e])}%(${e + 1})`).join('')}`;
    }).join('.');
  }
  /**
   * 数不等价的 ¹H 和 ¹³C。做法是给原子一个一个贴同位素标签，看两个标签换来换去是不是同一个分子（规范 SMILES 一样，或者互为镜像）：
   * plain 只看怎么连和双键的顺反，就是课本上“数一数有几种氢”的答案；strict 连四面体碳的左右也算上，手性中心旁边的 CH₂ 两个氢、
   * 异丙基的两个甲基（非对映异位）会分开。默认单键转得快、构象平均。
   * 返回 { H: { plain, strict }, C: { plain, strict }, exchange（O–H、N–H 有几种）, slow（酰胺 C–N 转得慢，可能多出一组峰） }；算不了时 null。
   */
  function environments(R, smiles, max = 60) {
    return withMol(R, smiles, (mol) => {
      if (String(smiles).includes('.')) return null;
      const d = JSON.parse(mol.get_descriptors());
      if (d.NumHeavyAtoms > max || !d.NumHeavyAtoms) return null;
      const small = new Set(hits(R, mol, '[*;r3,r4,r5,r6,r7]=[*;r3,r4,r5,r6,r7]').map((h) => `${Math.min(...h.atoms)}-${Math.max(...h.atoms)}`)); // 小环里的双键只能是顺式
      mol.add_hs_in_place(); // 氢接在后面，重原子的编号不变
      const J = JSON.parse(mol.get_json()), M = J.molecules[0], atoms = M.atoms, el = (i) => atoms[i].z ?? J.defaults.atom.z;
      if (atoms.some((a, i) => isTransition(SYMBOLS[el(i) - 1]) || (a.nRad ?? 0) > 0)) return null; // 顺磁或配合物：谱不能这样数
      const write = writer(J, small), nb = atoms.map(() => []);
      for (const b of M.bonds || []) { nb[b.atoms[0]].push(b.atoms[1]); nb[b.atoms[1]].push(b.atoms[0]); }
      const canon = (label, mode) => { const m = R.get_mol(write(label, mode)); if (!m) throw new Error('nmr'); try { return m.get_smiles(); } finally { m.delete(); } };
      // 左右定不下来的时候只给 plain：没写构型的稠环、桥环和笼（随手定的可能根本搭不出来），没写构型的手性中心多于一个
      const fused = withMol(R, smiles, (m) => hits(R, m, '[x3,x4;X4]')).some((h) => !atoms[h.atoms[0]].stereo);
      const fixed = !fused && d.NumUnspecifiedAtomStereoCenters <= 1;
      /** list：每一项是同一个原子上的一组氢（或一个碳）。strict 只会把 plain 里的一类再分开，所以只有一类里有两个以上时才算。 */
      const count = (list, iso) => {
        const plain = new Map();
        for (const [first, ...rest] of list) { const k = canon({ i: first, iso }, 0); plain.set(k, [...(plain.get(k) || []), first, ...rest]); }
        let strict = 0;
        for (const same of plain.values()) {
          if (same.length < 2 || !fixed) { strict++; continue; }
          strict += new Set(same.map((i) => { const p = canon({ i, iso }, 1), q = canon({ i, iso }, -1); return p < q ? p : q; })).size;
        }
        return { plain: plain.size, strict };
      };
      const hs = [], onHetero = [];
      atoms.forEach((_, i) => {
        const h = nb[i].filter((k) => el(k) === 1 && !atoms[k].isotope);
        if (el(i) === 1 || !h.length) return;
        // 甲基转得快，三个氢一样；O–H、N–H 的氢在交换，同一个原子上的不分；=CH₂ 的两个一顺一反，各算各的
        const take = h.length >= 3 || el(i) !== 6 ? [h.slice(0, 1)] : nb[i].length === 3 ? h.map((k) => [k]) : [h];
        hs.push(...take);
        if (el(i) !== 6) onHetero.push(...take);
      });
      try {
        const H = count(hs, 3), C = count(atoms.map((_, i) => [i]).filter(([i]) => el(i) === 6), 14);
        return { H, C, exchange: count(onHetero, 3).plain, slow: !!withMol(R, smiles, (m) => hits(R, m, '[CX3](=[OX1,SX1])[NX3;!R]([CX4])[CX4]').length + hits(R, m, '[CX3](=[OX1,SX1])[NX3H2]').length > 0) };
      } catch { return null; }
    });
  }

  // ── 电子数和自旋多重度 ──────────────────────────────────────────────────
  const electrons = (counts, charge) => Object.entries(counts).reduce((s, [el, n]) => s + (Z[el] || 0) * n, 0) - charge;
  /** 写进计算输入的自旋多重度。why：'triplet'（O₂ 的基态是三重态，SMILES 写不出来）、'radical'、'metal'（要自己核对）或 ''。 */
  function spin({ canonical = '', counts, charge = 0, radicals = 0 }) {
    const odd = electrons(counts, charge) % 2 !== 0;
    if (/^(?:O=O|S=S)$/.test(canonical)) return { mult: 3, why: 'triplet' };
    let mult = radicals ? radicals + 1 : odd ? 2 : 1;
    if (odd !== (mult % 2 === 0)) mult = odd ? 2 : 1;
    return { mult, why: Object.keys(counts).some(isTransition) ? 'metal' : mult > 1 ? 'radical' : '' };
  }

  /** 点群 → 转动对称数 σ（算转动熵和自由能要用）：只数转动，不数镜面。认不出返回 0。 */
  function symmetryNumber(pg) {
    const fixed = { C1: 1, Cs: 1, Ci: 1, 'C∞v': 1, 'D∞h': 2, T: 12, Th: 12, Td: 12, O: 24, Oh: 24, I: 60, Ih: 60 };
    if (fixed[pg]) return fixed[pg];
    const m = /^([CDS])(\d+)[hvd]?$/.exec(pg || '');
    return m ? { C: Number(m[2]), D: 2 * Number(m[2]), S: Number(m[2]) / 2 }[m[1]] : 0;
  }

  // ── 接下来能做什么 ──────────────────────────────────────────────────────
  // 在线模型的上限（models/models.js 和账号服务里写着同样的数，测试会比对）
  const ONLINE = { heavy: 30, atoms: 120, smiles: 200, charge: 2, mult: 4, lastZ: 83 };
  const EMBED_MAX = 100; // viewer/smiles3d.js 的 maxHeavy
  const MDP = ['H', 'C', 'N', 'O', 'F', 'P', 'S', 'Cl', 'Br', 'I'];
  const COST = { opt: 1, freq: 3, conf: 5, ir: 3, ipea: 1 };
  const names2 = (els, sep) => els.join(sep);
  /** 在线算不了的原因；能算就是 null。m 见 nextSteps。 */
  function onlineBlock(m) {
    const far = m.elements.filter((e) => (Z[e] || 0) > ONLINE.lastZ);
    if (m.metal && m.fragments > 1) return ['SMILES 把金属和配体写成了分开的几块，搭出来的起点不是配合物的样子。请在计算工作台打开晶体结构或自己搭的坐标。', 'The SMILES writes the metal and its ligands as separate pieces, so a structure built from it is not the complex. Open a crystal structure or your own coordinates in the Workbench instead.'];
    if (m.heavy > ONLINE.heavy) return [`在线计算从 SMILES 出发最多 ${ONLINE.heavy} 个重原子，这个分子有 ${m.heavy} 个。${m.atoms <= ONLINE.atoms ? `可以下载三维坐标，在模型接口选“XYZ 坐标”贴进去（最多 ${ONLINE.atoms} 个原子）。` : ''}`, `Online jobs that start from a SMILES take at most ${ONLINE.heavy} heavy atoms; this molecule has ${m.heavy}.${m.atoms <= ONLINE.atoms ? ` You can download the 3D coordinates and paste them there as XYZ (up to ${ONLINE.atoms} atoms).` : ''}`];
    if (m.atoms > ONLINE.atoms) return [`在线计算最多 ${ONLINE.atoms} 个原子，这个分子有 ${m.atoms} 个。`, `Online jobs take at most ${ONLINE.atoms} atoms; this molecule has ${m.atoms}.`];
    if (m.smiles.length > ONLINE.smiles) return [`SMILES 太长：在线计算最多收 ${ONLINE.smiles} 个字符。`, `The SMILES is too long: online jobs take at most ${ONLINE.smiles} characters.`];
    if (far.length) return [`在线模型只认识到铋（83 号元素）为止，不认识 ${names2(far, '、')}。`, `The online models know elements up to bismuth (83), not ${names2(far, ', ')}.`];
    if (Math.abs(m.charge) > ONLINE.charge) return [`在线计算的总电荷限于 −${ONLINE.charge} 到 +${ONLINE.charge}。`, `Online jobs take total charges from −${ONLINE.charge} to +${ONLINE.charge}.`];
    if (m.mult > ONLINE.mult) return [`在线计算的自旋多重度最多是 ${ONLINE.mult}。`, `Online jobs take spin multiplicities up to ${ONLINE.mult}.`];
    return null;
  }
  /**
   * 下一步的清单。m：{ smiles, name, elements, heavy, atoms, charge, mult, fragments, metal, rotors, rings（非芳香的环数）, donors（O–H 和 N–H 的个数）, known（false：RDKit 没载入，前面三个数没有算）, cas, cid, inchikey, counts }；
   * geo：'ready' | 'pending' | 'none'，三维坐标的情况；geoWhy：没有坐标时的原因 [中文, English]。
   * 返回 [{ id, t: [中文, English], items: [{ id, href?, action?, out?, t, d, cost?, wait?, why? }] }]：有 why 的那一条现在做不了，页面画成灰的并写出原因。
   */
  function nextSteps(m, { geo = 'none', geoWhy = null } = {}) {
    const s = enc(m.smiles), block = onlineBlock(m), parts = m.fragments > 1, single = m.atoms === 1; // 0 是没数出来（两个程序都没载入），不是只有一个原子
    const partsWhy = ['这是互不相连的几块，它们之间怎么摆没有定。先在上面选“只看最大的一块”再算。', 'These are separate pieces with no defined arrangement. Choose “Largest piece only” above first.'];
    const alone = ['只有一个原子，没有结构可以变。', 'A single atom has no structure to change.'];
    const openShell = m.mult !== 1 || m.charge !== 0, odd = m.elements.filter((e) => !MDP.includes(e));
    const job = (id, win = 'charged') => `models/index.html?smiles=${s}&job=${id}#${win}`;
    const compute = [
      { id: 'opt', href: job('opt'), cost: COST.opt, t: ['在线优化结构', 'Optimise the structure online'], d: ['用 UMA 模型把结构松弛到能量最低，得到比力场好的坐标。', 'Relax the structure to an energy minimum with the UMA model: better coordinates than a force field gives.'], why: block || (single ? alone : null) },
      { id: 'freq', href: job('freq'), cost: COST.freq, t: ['振动频率和自由能', 'Frequencies and free energy'], d: ['先优化，再算振动频率、零点能、焓和吉布斯自由能，也看有没有虚频。', 'Optimise, then get vibrational frequencies, zero-point energy, enthalpy and Gibbs free energy, and check for imaginary modes.'], why: block || (parts ? partsWhy : single ? alone : null) },
      { id: 'conf', href: job('conf'), cost: COST.conf, t: ['搜索构象', 'Search conformers'], d: ['搭出一批构象，逐个优化，按能量和 Boltzmann 权重排好。', 'Build a set of conformers, optimise each one, and rank them by energy and Boltzmann weight.'], why: block || (parts ? partsWhy : single ? alone : m.known !== false && !m.rotors && !m.rings && (m.heavy < 3 || !m.donors) ? ['没有能转的单键，也没有能翻转的环，这个分子只有一种构象。', 'With no rotatable bond and no flexible ring, this molecule has only one conformer.'] : null) },
      { id: 'ir', href: job('ir', 'props'), cost: COST.ir, t: ['算红外和拉曼光谱', 'Compute IR and Raman spectra'], d: ['上面只是范围；这里算出这个分子自己的谱，每个峰有位置和强度。', 'The bands on this page are only ranges; this computes the molecule’s own spectrum, with a position and intensity for every peak.'], why: block || (parts ? partsWhy : single ? alone : openShell ? ['光谱模型只算中性、没有未成对电子的分子。', 'The spectrum model takes only neutral molecules with no unpaired electrons.'] : odd.length ? [`光谱模型不认识 ${names2(odd, '、')}。`, `The spectrum model does not know ${names2(odd, ', ')}.`] : null) },
      { id: 'ipea', href: job('ipea'), cost: COST.ipea, t: ['电离能和电子亲和能', 'Ionisation energy and electron affinity'], d: ['拿走或加上一个电子要多少能量：氧化还原和光电子谱都用得到。', 'The energy to remove or add one electron, which redox chemistry and photoelectron spectra depend on.'], why: block || (parts ? partsWhy : Math.abs(m.charge) >= ONLINE.charge ? ['再加减一个电子就超出在线计算的电荷范围了。', 'One electron more or less would leave the charge range of the online jobs.'] : null) },
    ];
    const noGeo = geoWhy || ['没有三维坐标。', 'There are no 3D coordinates.'];
    const local = [
      { id: 'input', action: 'code', href: 'code/index.html#p-input', t: ['写 ORCA、Gaussian、PySCF 的输入文件', 'Write an ORCA, Gaussian or PySCF input'], d: ['带着上面的三维坐标、电荷和自旋多重度去开源代码台，选方法和基组。', 'Takes the 3D coordinates, charge and multiplicity to the Code Desk, where you choose the method and basis set.'], wait: geo === 'pending', why: geo === 'none' ? noGeo : null },
      { id: 'workbench', href: `workbench/index.html?smiles=${s}`, t: ['在计算工作台里打开', 'Open it in the Workbench'], d: ['量键长键角、标 R/S、换文件格式、写反应路径的输入。', 'Measure bonds and angles, label R/S, convert file formats and write reaction-path inputs.'],
        why: m.heavy > EMBED_MAX ? [`从 SMILES 搭三维结构最多 ${EMBED_MAX} 个重原子。请在工作台里直接打开坐标文件。`, `Building 3D from a SMILES stops at ${EMBED_MAX} heavy atoms. Open a coordinate file in the Workbench instead.`] : m.smiles.length > 400 ? ['SMILES 太长，放不进地址。请在工作台里打开文件。', 'The SMILES is too long for an address. Open a file in the Workbench instead.'] : null },
      { id: 'symmetry', href: 'group-theory/index.html#c-pointgroups', t: ['走一遍点群流程图', 'Walk the point-group flow chart'], d: ['一步一步问“有没有”，自己判定点群；页面下面还能贴坐标核对。', 'Answer one yes-or-no question at a time to find the point group; further down you can paste coordinates to check.'], why: single ? ['单个原子是球对称的，流程图用不上。', 'A single atom is spherical; the flow chart does not apply.'] : null },
    ];
    return [
      { id: 'compute', t: ['在线算，不用装软件', 'Compute online, nothing to install'], items: compute },
      { id: 'local', t: ['带到别的工具里', 'Take it to another tool'], items: local },
      { id: 'lookup', t: ['去数据库里查', 'Look it up in a database'], items: databases(m) },
    ];
  }
  /** 外部数据库的地址，按 InChIKey、CAS 号或分子式拼。ChEMBL 一定要写明查哪个字段：只写 InChIKey 会按连字符拆开，搜出一千多条不相干的。 */
  function databases(m) {
    const key = m.inchikey, out = [], cas = casValid(m.cas || '') ? m.cas : '';
    const add = (id, href, t, d, why = null) => out.push({ id, href, out: true, t: [t, t], d, why });
    const noKey = ['没有算出 InChIKey，不能直接定位到这个分子。', 'No InChIKey was computed, so there is no direct link.'];
    add('pubchem', m.cid ? `https://pubchem.ncbi.nlm.nih.gov/compound/${m.cid}` : key ? `https://pubchem.ncbi.nlm.nih.gov/#query=${key}` : `https://pubchem.ncbi.nlm.nih.gov/#query=${enc(m.smiles)}&input_type=smiles`, 'PubChem', ['性质、安全信息、供应商和文献。', 'Properties, safety data, suppliers and literature.']);
    add('nist', key ? `https://webbook.nist.gov/cgi/cbook.cgi?InChI=${key}&Units=SI` : `https://webbook.nist.gov/cgi/cbook.cgi?ID=${cas}&Units=SI`, 'NIST WebBook', ['实测的红外、质谱和热化学数据。', 'Measured IR and mass spectra and thermochemistry.'], key || cas ? null : noKey);
    add('chembl', `https://www.ebi.ac.uk/chembl/explore/compounds/QUERYSTRING:molecule_structures.standard_inchi_key:${key}`, 'ChEMBL', ['生物活性：和哪些蛋白作用，测过哪些数值。', 'Bioactivity: which proteins it acts on and the values measured.'], key ? null : noKey);
    add('cod', `https://www.crystallography.net/cod/result.php?formula=${enc(hill(m.counts, ' '))}`, 'Crystallography Open Database', ['同一分子式的晶体结构，下载 CIF 就能在工作台打开。', 'Crystal structures with this formula; download a CIF and open it in the Workbench.'], Object.keys(m.counts || {}).length ? null : ['没有算出分子式，不能按分子式找。', 'No formula was computed, so there is nothing to search by.']);
    if (cas && m.heavy <= 10) add('cccbdb', `https://cccbdb.nist.gov/exp2x.asp?casno=${cas.replace(/-/g, '')}`, 'NIST CCCBDB', ['小分子的实验几何、频率和生成焓，拿来检验计算。', 'Experimental geometries, frequencies and enthalpies of small molecules, to test a calculation against.']);
    if (cas) add('cas', `https://commonchemistry.cas.org/detail?cas_rn=${cas}`, 'CAS Common Chemistry', ['核对 CAS 号和名称。', 'Check the CAS number and names.']);
    if (key) out.push({ id: 'wikipedia', href: `https://en.wikipedia.org/w/index.php?search=${enc(`"${key}"`)}&ns0=1`, hrefZh: `https://zh.wikipedia.org/w/index.php?search=${enc(`"${key}"`)}&ns0=1`, out: true, t: ['维基百科', 'Wikipedia'], d: ['用途、历史和制法的概览。', 'An overview of uses, history and production.'], why: null });
    return out;
  }

  // 站里讲到它的章节：满足条件的取前几条。地址由测试核对（页面在、章节在）。
  const LEARN = [
    { when: (m) => m.metal, href: 'chemistry/coordination/index.html#c-ligandfield', t: ['晶体场和配体场', 'Crystal and ligand fields'], d: ['含金属：d 轨道怎样分裂，决定颜色、磁性和自旋态。', 'It contains a metal: how the d orbitals split sets colour, magnetism and spin state.'] },
    { when: (m) => m.mult > 1 && !m.metal, href: 'spectra/index.html#m-epr', t: ['电子顺磁共振（EPR）', 'Electron paramagnetic resonance (EPR)'], d: ['有未成对电子：EPR 就是看它的。', 'It has an unpaired electron, which is exactly what EPR sees.'] },
    { when: (m) => m.canonical === 'O=C=O', href: 'chemistry/environmental/index.html#c-greenhouse', t: ['温室效应和辐射强迫', 'The greenhouse effect and radiative forcing'], d: ['CO₂ 的弯曲振动正好吸收地面发出的红外。', 'The bending mode of CO₂ absorbs the infrared the ground emits.'] },
    { when: (m) => m.canonical === 'O=[O+][O-]', href: 'chemistry/environmental/index.html#c-ozone', t: ['臭氧层：破坏和恢复', 'The ozone layer: destruction and recovery'], d: ['臭氧在平流层里怎样生成、怎样被破坏。', 'How ozone forms and is destroyed in the stratosphere.'] },
    { when: (m) => m.isAminoAcid, href: 'chemistry/biochem/index.html#c-proteins', t: ['氨基酸和蛋白质结构', 'Amino acids and protein structure'], d: ['氨基酸怎样连成肽链，侧链各起什么作用。', 'How amino acids join into chains and what the side chains do.'] },
    { when: (m) => m.isSugar, href: 'spectra/index.html#m-carbnmr', t: ['糖的核磁', 'NMR of carbohydrates'], d: ['用偶合常数分清 α 和 β 异头物。', 'Tell α from β anomers by their coupling constants.'] },
    { when: (m) => m.isVinyl, href: 'chemistry/polymer/index.html#c-chain', t: ['自由基链式聚合', 'Free-radical chain polymerisation'], d: ['端基是 C=C：这样的分子能一个接一个连成高分子。', 'It has a terminal C=C, the group that lets monomers link into a polymer.'] },
    { when: (m) => ['acid', 'ester', 'amide', 'ketone', 'aldehyde', 'anhydride'].some((g) => m.groups.includes(g)), href: 'chemistry/organic/index.html#c-carbonyl', t: ['羰基化学', 'Carbonyl chemistry'], d: ['分子里有 C=O：亲核试剂从哪里进攻，哪一种更活泼。', 'It has a C=O: where nucleophiles attack and which carbonyls react faster.'] },
    { when: (m) => m.groups.includes('arene'), href: 'chemistry/organic/index.html#c-aromatic', t: ['芳香性与物理有机化学', 'Aromaticity and physical organic chemistry'], d: ['有芳环：为什么稳定，取代基怎样影响反应。', 'It has an aromatic ring: why it is stable and how substituents steer its reactions.'] },
    { when: (m) => m.groups.includes('phosphine') || m.groups.includes('phosphate'), href: 'spectra/index.html#m-p31', t: ['³¹P 核磁', '³¹P NMR'], d: ['含磷：³¹P 谱一个环境一个峰，又快又干净。', 'It contains phosphorus: ³¹P NMR gives one clean peak per environment.'] },
    { when: (m) => m.stereo > 0, href: 'chemistry/organic/index.html#c-stereo', t: ['立体化学与构象', 'Stereochemistry and conformation'], d: ['有手性中心：R/S 怎么定，构象怎样影响能量。', 'It has a stereocentre: how R and S are assigned and how shape affects energy.'] },
    { when: (m) => m.charge !== 0, href: 'em/index.html#c-solvation', t: ['连续介质溶剂模型', 'Continuum solvation models'], d: ['带电荷：在水里和在真空里能量差很多，要加溶剂模型。', 'It is charged: its energy in water and in vacuum differ a lot, so a solvent model matters.'] },
    { when: (m) => ['alcohol', 'phenol', 'amine', 'acid'].some((g) => m.groups.includes(g)), href: 'chemistry/organic/index.html#c-acidity', t: ['酸碱与反应机理的语言', 'Acids, bases and the language of mechanism'], d: ['能给出或接受质子：怎样比较酸性的强弱。', 'It can give or take a proton: how to compare acid strengths.'] },
    { when: (m) => m.groups.includes('halide'), href: 'chemistry/organic/index.html#c-substitution', t: ['亲核取代与消除', 'Nucleophilic substitution and elimination'], d: ['有碳卤键：Sₙ1、Sₙ2 和消除怎样竞争。', 'It has a carbon–halogen bond: how SN1, SN2 and elimination compete.'] },
    { when: (m) => m.heavy <= 4, href: 'chemistry/inorganic/index.html#c-bonding', t: ['化学键与分子形状', 'Bonding and molecular shape'], d: ['小分子的形状可以用 VSEPR 先猜出来。', 'VSEPR predicts the shape of small molecules like this one.'] },
    { when: () => true, href: 'chemistry/computational/index.html#c-dft', t: ['密度泛函理论', 'Density functional theory'], d: ['想把它算准，先弄懂最常用的方法在做什么。', 'To compute it well, first see what the most used method does.'] },
  ];
  const learn = (m, limit = 4) => LEARN.filter((l) => l.when(m)).slice(0, limit).map(({ href, t, d }) => ({ href, t, d }));
  /** learn 和 nextSteps 要的那几个判断：氨基酸、糖、能聚合的端烯。 */
  function traits(R, smiles) {
    return withMol(R, smiles, (mol) => ({
      isAminoAcid: hits(R, mol, '[NX3;H2,H1][CX4;H1,H2][CX3](=[OX1])[OX2H,OX1-]').length > 0, isSugar: hits(R, mol, '[OX2;r5,r6]1[CX4;R][CX4;R]([OX2])[CX4;R]([OX2])[CX4;R]1').length + hits(R, mol, '[OX2;r6]1[CX4][CX4]([OX2])[CX4]([OX2])[CX4]([OX2])[CX4]1').length > 0, isVinyl: hits(R, mol, '[CX3H2]=[CX3]').length > 0,
    }));
  }

  // ── 地址和存档 ──────────────────────────────────────────────────────────
  const KEY = 'molastria-molecule', KEEP = 8;
  const SMILES_OK = /^[A-Za-z0-9@+\-[\]()=#$%/\\.:~*]{1,1500}$/;
  const smilesSafe = (v) => SMILES_OK.test(v) && smilesShape(v).ok; // 地址和存档里的 SMILES：字符对，写法也要通
  /** 当前分子写进地址：用名字查到的写 ?q=，别的写 ?smiles=。语言参数留着。 */
  function address({ q = '', smiles = '' }, search = '') {
    const p = new URLSearchParams(search);
    p.delete('q'); p.delete('smiles');
    const rest = p.toString(), one = q ? `q=${enc(q)}` : smiles && smiles.length <= 1500 ? `smiles=${enc(smiles)}` : '';
    const all = [one, rest].filter(Boolean).join('&');
    return all ? `?${all}` : '';
  }
  function readAddress(search) {
    const p = new URLSearchParams(search), smiles = (p.get('smiles') || '').trim(), q = (p.get('q') || '').trim();
    return { q: q.slice(0, 1500), smiles: smilesSafe(smiles) ? smiles : '' };
  }
  const dayKey = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  /** 存档 { v: 1, recent: [{ s: SMILES, n: 英文名, z: 中文名, q: 查的时候用的字, d: 日期 }] }；坏的、别人塞的都丢掉。 */
  function migrate(raw) {
    let o = raw;
    if (typeof o === 'string') { try { o = JSON.parse(o); } catch { o = null; } }
    const list = o && typeof o === 'object' && Array.isArray(o.recent) ? o.recent : [], text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : ''), out = [];
    for (const r of list) {
      if (!r || typeof r !== 'object' || typeof r.s !== 'string' || !smilesSafe(r.s) || out.some((x) => x.s === r.s)) continue;
      out.push({ s: r.s, n: text(r.n, 120), z: text(r.z, 60), q: text(r.q, 200), d: /^\d{4}-\d{2}-\d{2}$/.test(r.d) ? r.d : '' });
      if (out.length >= KEEP) break;
    }
    return { v: 1, recent: out };
  }
  function remember(state, { smiles, name = '', zh = '', q = '' }, now) {
    if (!smilesSafe(smiles || '')) return state;
    return migrate({ recent: [{ s: smiles, n: name, z: zh, q, d: dayKey(now) }, ...state.recent.filter((r) => r.s !== smiles)] });
  }

  const API = {
    looksLike, resolve, nameByKey, find, closest, names, nameKey, simplify, tidy, casValid, casDigit, parseFormula, hill, smilesShape, pubchemRows, wikidataRows, URLS, LIMITS,
    GROUPS, groups, IR, IR_MISSING, bands, spans, writer, environments, traits, electrons, spin, symmetryNumber, isMetal, isTransition, SYMBOLS, ONLINE, COST, EMBED_MAX, nextSteps, databases, LEARN, learn, KEY, KEEP, address, readAddress, migrate, remember,
    forget: () => { memory.clear(); nextAt = 0; },
  };
  root.MolAstriaMolecule = API;
  if (inNode) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
