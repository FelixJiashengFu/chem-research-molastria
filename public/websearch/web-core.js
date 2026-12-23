/* 联网搜索的纯逻辑：把查询改写成英文、拼各家公开接口的地址、把返回值整理成同一种结果、打分排序、标出资源库里已有的；
   还有“输入的是不是一个分子”（structure、molecule），首页搜索的第一条（search/site-results.js）也用它。
   没有 DOM，没有网络：web.js 负责发请求和画界面，tools/websearch-test.mjs 测这里。
   来源都是浏览器能直接问、不要 key 的公开接口（CORS 放行），查询词从访客自己的浏览器发出，不经过本站服务器：
     OpenAlex（论文，按访客 IP 每天有免费额度，用完了改问 Crossref）、Wikipedia（概念）、PubChem（化合物）、GitHub（开源代码）。
   Public API: MolAstriaWeb.{plan(), urls(), parse(), bridge(), withEnglish(), rank(), catalogIndex(), inCatalog(), normURL(), SOURCES,
   structure(), lookup(), molecule(), here()} */
(function (root) {
  'use strict';
  const HAN = /[㐀-鿿]/;
  const SOURCES = {
    openalex: { name: 'OpenAlex', kind: '论文', home: (q) => `https://openalex.org/works?search=${encodeURIComponent(q)}` },
    crossref: { name: 'Crossref', kind: '论文', home: (q) => `https://search.crossref.org/search/works?q=${encodeURIComponent(q)}&from_ui=yes` },
    wikipedia: { name: 'Wikipedia', kind: '百科', home: (q, zh) => `https://${zh ? 'zh' : 'en'}.wikipedia.org/w/index.php?search=${encodeURIComponent(q)}` },
    pubchem: { name: 'PubChem', kind: '化合物', home: (q) => `https://pubchem.ncbi.nlm.nih.gov/#query=${encodeURIComponent(q)}${structure(q)?.kind === 'smiles' ? '&input_type=smiles' : ''}` },
    github: { name: 'GitHub', kind: '开源代码', home: (q) => `https://github.com/search?type=repositories&q=${encodeURIComponent(q)}` },
    // General web results (Brave Search) come through the account service, for Pro supporters only (POST /web/search).
    web: { name: 'Brave', kind: '网页', home: (q) => `https://search.brave.com/search?q=${encodeURIComponent(q)}` },
  };
  const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'or', 'for', 'in', 'on', 'to', 'with', 'how', 'what', 'which', 'is', 'are', 'do', 'does', 'use', 'using']);
  // Question words only: single characters such as 中 or 的 are left alone, since they are also parts of terms (中子, 目的).
  const QSTOP = /怎么样|怎么|如何|什么|哪些|哪个|有没有|请问|一下|[吗呢呀][？?]?$/g;
  // Source text to plain text (it is HTML-escaped again when drawn): entities decoded in one pass, so &amp;lt; stays the
  // text "&lt;", then tags removed until none are left and any stray angle bracket dropped.
  const ENT = { '&quot;': '"', '&#39;': "'", '&#039;': "'", '&amp;': '&', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ' };
  const strip = (s) => {
    let t = String(s ?? '').replace(/&(?:quot|#0?39|amp|lt|gt|nbsp);/g, (m) => ENT[m]);
    for (let prev = ''; prev !== t;) { prev = t; t = t.replace(/<[^<>]*>/g, ''); }
    return t.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  };
  const words = (s) => (String(s || '').toLowerCase().match(/[a-z0-9][a-z0-9+#.\-]*/g) || []).filter((w) => !STOP.has(w));

  // ── 输入的是不是一个分子 ──────────────────────────────────────────────────
  // structure() 只认写法本身就说明是结构的：SMILES、InChI、InChIKey、校验位对的 CAS 号，不用再载入别的文件。
  // 名字、分子式，还有 CCO、SCF、COF 这种只有字母的，要查站内名单（../molecule/）才知道，归 lookup()。
  // 宁可漏认：漏了只是照旧去搜，把“FCI”认成分子就找不到完全组态相互作用了。
  const BOXED = /^\[\d{0,3}(?:[A-Z][a-z]?|[bcnops]|se|as|\*)(?:@{1,2}(?:[A-Z]{2}\d{1,2})?)?(?:H\d?)?(?:\++\d{0,2}|-+\d{0,2})?(?::\d+)?\]$/, BARE = /^(?:Cl|Br|[BCNOPSFI*bcnops])$/;
  /** 写法合乎 SMILES，而且看得出是 SMILES：有方括号、成对的环编号、支链、双键三键，或者四个以上连着的碳。 */
  function isSmiles(s) {
    const open = new Map();
    let atoms = 0, depth = 0, last = '', aromatic = false, ring = false, clue = /C{4}/.test(s), boxed = false, branch = false, multiple = false;
    for (const t of s.match(/\[[^\]]*\]|Cl|Br|%\d\d|./g) || []) {
      const box = BOXED.test(t);
      if (box || BARE.test(t)) { atoms++; boxed ||= box; aromatic ||= /^[a-z]/.test(t); last = 'atom'; }
      else if (/\d/.test(t)) { // 环编号要成对，而且隔着一个原子以上：C11（碳 11）、N2O2 不是环
        if (last !== 'atom' && last !== 'bond') return false;
        const id = t.replace('%', ''), at = open.get(id);
        if (at === undefined) open.set(id, atoms);
        else { if (atoms - at < 2) return false; open.delete(id); ring = true; clue ||= id === '1'; } // 分子式里的数字也会成对（C2NO2），但没人写 1
        last = 'atom';
      } else if (t === '(') { if (last !== 'atom') return false; depth++; branch = true; last = 'open'; }
      else if (t === ')') { if (!depth || last !== 'atom') return false; depth--; }
      else if (t === '.') { if (last !== 'atom') return false; last = 'dot'; }
      else if ('-=#$:/\\~'.includes(t)) { if (last !== 'atom' && last !== 'open') return false; multiple ||= t === '=' || t === '#'; last = 'bond'; }
      else return false;
    }
    if (depth || open.size || last !== 'atom' || (aromatic && !ring)) return false;
    // C=O、C#N 只有两个原子：多半是在问羰基和氰基的峰。没有碳的 P=NP、POP=NBO 也不算
    return clue || (boxed && atoms > 1) || (branch && atoms > 3) || (multiple && atoms > 2 && /C(?!l)|c/.test(s));
  }
  /** 文字 → { kind: 'smiles' | 'inchi' | 'inchikey' | 'cas', value, formula? }，看不出是结构就 null。 */
  function structure(text) {
    const t = String(text ?? '').trim();
    if (t.length > 1500) return null; // 分子页的地址最多收这么长
    let m = /^InChI=1S?\/(\S+)$/.exec(t);
    if (m) return { kind: 'inchi', value: t, formula: /^(?:[A-Z][a-z]?\d*)+(?=\/|$)/.exec(m[1])?.[0] || '' };
    m = /^(?:InChIKey\s*[=:]\s*)?([A-Z]{14}-[A-Z]{10}-[A-Z])$/i.exec(t);
    if (m) return { kind: 'inchikey', value: m[1].toUpperCase() };
    m = /^(?:CAS\s*(?:RN|No\.?|号|登记号)?\s*[:：]?\s*)?(\d{2,7})-(\d\d)-(\d)$/i.exec(t);
    if (m) return [...(m[1] + m[2])].reverse().reduce((s, d, i) => s + d * (i + 1), 0) % 10 === Number(m[3]) ? { kind: 'cas', value: `${m[1]}-${m[2]}-${m[3]}` } : null;
    return isSmiles(t) ? { kind: 'smiles', value: t } : null;
  }
  const nameKey = (s) => String(s || '').toLowerCase().replace(/[\s-]+/g, '');
  const oneAtom = (formula) => /^[A-Z][a-z]?(?:[+-]\d*)?$/.test(formula || ''); // 铁、金、氩、石墨：没有分子可以打开
  /** SMILES 的总电荷：[O-] 是 −1，[Fe+2] 和 [Fe++] 是 +2。 */
  const netCharge = (smiles) => [...String(smiles || '').matchAll(/([+-]+)(\d*)(?::\d+)?\]/g)].reduce((n, [, sign, d]) => n + (sign[0] === '+' ? 1 : -1) * (Number(d) || sign.length), 0);
  /** 只在站内名单里查，不联网：M 是 ../molecule/molecule-core.js 的 MolAstriaMolecule。返回它 resolve() 的回答，只在分子式上补两笔。 */
  async function lookup(q, M) {
    const found = await M.resolve(q, { fetch: () => Promise.reject(new Error('list only')), gap: 0 }), list = M.names?.();
    // CCO 这样只有字母的 SMILES：名单里正好有这个写法才算，而且要三个字母起（CI、NN 多半是缩写）
    const same = found.read?.kind === 'smiles' && /^[A-Za-z]{3,}$/.test(q) && list?.entries.find((e) => e.smiles === q);
    const hit = same ? { source: 'list', name: same.en, zh: same.zh, smiles: q, formula: same.formula } : found;
    if (hit.source !== 'list') return hit;
    // 没有碳的按平常的写法：NaCl、NH3，不照 Hill 次序写成 ClNa、H3N
    const usual = !/C(?![a-z])/.test(hit.formula) && list && [...list.byFormula].find(([, e]) => e.en === hit.name);
    // 名单的分子式不带电荷：超氧根不能写得和氧气一样
    const n = netCharge(hit.smiles), body = usual ? usual[0].replace(/[+-]\d*$/, '') : hit.formula;
    return { ...hit, formula: body + (n ? `${n > 0 ? '+' : '-'}${Math.abs(n) > 1 ? Math.abs(n) : ''}` : '') };
  }
  /** 首页搜索的第一条：输入的是哪个分子，不是分子就 null。→ { q, name, zh, formula, smiles, pick, alias, first }
      shape：structure() 的结果。found：lookup() 的结果。
      pub：联网搜索为同一个查询已经问来的 PubChem 那一行（parse 的结果，加上 asked：拿什么去问的），没有就不给。
      top：站内搜索里标题对得上的第一条的得分，没有就是 0。alone：站内和目录里都没有这个词。q：交给分子页的字。
      pick：指好几种异构体，打开后再选。alias：只是 PubChem 说它有这么个别名，界面上要照实写。first：排在站内结果前面还是后面。 */
  function molecule(query, { shape = null, found = null, pub = null, top = 0, alone = false } = {}) {
    const q = String(query || '').trim(), listed = found?.source === 'list' && !oneAtom(found.formula) ? found : null, choices = found?.error === 'several' ? found.choices : [];
    // HF、LDA、SDS 既是分子也是方法：站内标题里就有这个词时，分子排在后面。没用大写写的，对上半个词也算（met、his、pro）
    const first = !!shape || !/^[a-z]{1,4}$/i.test(q) || top < (q === q.toUpperCase() ? 74 : 55);
    const out = (o) => ({ q, name: '', zh: '', formula: '', smiles: '', pick: false, alias: false, first, ...o });
    if (shape) return out({ name: listed?.name || pub?.title || '', zh: listed?.zh || '', formula: listed?.formula || pub?.formula || shape.formula || '', smiles: shape.kind === 'smiles' ? shape.value : listed?.smiles || pub?.smiles || '' });
    if (listed) return out({ name: listed.name, zh: listed.zh, formula: listed.formula, smiles: listed.smiles });
    // 二甲苯、C2H6O 指好几种异构体，打开再选；维生素、糖是一类东西，不是一个分子
    if (choices.length && choices.every((c) => c.formula === choices[0].formula)) return out({ name: q, formula: choices[0].formula, pick: true });
    if (!pub?.smiles) return null;
    // PubChem 给什么词都能找到同名的化合物（DFT 是二苯硫脲，focus 是一种除草剂）：主名就是这个词的才算；
    // 只是别名的（tylenol），要站里站外都没有别的可看、又不是缩写才拿出来
    const asked = String(pub.asked || q), key = nameKey(asked);
    const same = nameKey(pub.title) === key || nameKey(pub.title).startsWith(`${key},`) || nameKey(pub.iupac) === key;
    return same || (alone && q.length > 5) ? out({ q: asked, name: pub.title, formula: pub.formula, smiles: pub.smiles, alias: !same }) : null;
  }
  /** 在站内打开这个分子的地址（从首页算起）。写的是什么就带什么，由分子页去认。 */
  const here = (q) => `molecule/index.html?q=${encodeURIComponent(String(q || '').trim())}`;

  /** Turns the visitor's query into what each source can use. Chinese terms the glossary knows become their English
   *  name (电解液 → electrolyte), because OpenAlex, PubChem and GitHub are mostly English; other Chinese is dropped
   *  from the English query and kept for the Chinese Wikipedia. groups = MolAstriaTerms.groups (may be empty). */
  function plan(query, groups = []) {
    const typed = String(query || '').trim().replace(/\s+/g, ' '), shape = structure(typed);
    // A pasted structure: papers, articles and repositories do not contain this string, and what they return for it only
    // happens to share letters (DC-DC converters for CC(=O)…). Only PubChem can say what it is.
    if (shape) return { raw: typed, english: '', zh: '', tokens: [], compound: '', structure: shape };
    const raw = typed.slice(0, 200);
    let rest = raw.toLowerCase();
    const en = [], zhHit = [];
    const zhTerms = groups.flatMap((g) => g.filter((t) => HAN.test(t)).map((t) => [t, g])).sort((a, b) => b[0].length - a[0].length);
    for (const [t, g] of zhTerms) {
      if (!rest.includes(t)) continue;
      // The longest English name reads best to a search engine (density functional, not dft).
      const latin = g.filter((x) => !HAN.test(x)).sort((a, b) => b.length - a.length)[0];
      if (latin) en.push(latin);
      zhHit.push(t);
      rest = rest.split(t).join(' ');
    }
    const latinLeft = rest.replace(/[㐀-鿿]+/g, ' ').replace(/[^\p{L}\p{N}+#.\-\s]/gu, ' ').replace(/\s+/g, ' ').trim();
    const english = [...new Set([...en, latinLeft].filter(Boolean))].join(' ').trim();
    const zh = HAN.test(raw) ? raw.replace(QSTOP, ' ').replace(/[？?！!，,。]/g, ' ').replace(/\s+/g, ' ').trim() : '';
    const tokens = [...new Set([...words(english), ...zhHit, ...(zh ? zh.split(' ') : [])])].filter(Boolean);
    // PubChem looks up a compound by its exact name or formula: only worth asking for a short name the visitor typed
    // themselves (not a glossary concept such as molecular dynamics).
    const compound = latinLeft && !en.length && latinLeft.split(' ').length <= 3 ? latinLeft : '';
    return { raw, english, zh, tokens, compound };
  }

  // Wikipedia: search as a generator so one request also gives a one-sentence extract and, for the Chinese wiki, the
  // English title of each article (阿司匹林 → Aspirin), which the other sources can then search for.
  const wiki = (lang, q) => `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrlimit=3&prop=extracts${lang === 'zh' ? '|langlinks&lllang=en' : ''}&exintro=1&explaintext=1&exsentences=2&exlimit=3&redirects=1&format=json&formatversion=2&origin=*`;
  /** The Chinese wiki's best match in English, for a Chinese query the glossary could not translate. */
  function bridge(json) {
    const pages = [...(json?.query?.pages || [])].sort((a, b) => (a.index || 0) - (b.index || 0));
    const en = pages.map((x) => x.langlinks?.[0]?.title || x.langlinks?.[0]?.['*']).find(Boolean);
    return en ? strip(en) : '';
  }
  /** The plan again with an English query found through the Chinese wiki. */
  function withEnglish(p, english) {
    const tokens = [...new Set([...words(english), ...p.tokens])];
    return { ...p, english, tokens, compound: english.split(' ').length <= 3 ? english : '', bridged: true };
  }

  const PUG = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound', PROPS = 'property/Title,MolecularFormula,MolecularWeight,IUPACName,SMILES/JSON';
  // SMILES and InChI contain slashes, so they go in the query string; a CAS number is one of the names PubChem knows.
  const pubchem = ({ kind, value }) => (kind === 'smiles' || kind === 'inchi' ? `${PUG}/${kind}/${PROPS}?${kind}=${encodeURIComponent(value)}` : `${PUG}/${kind === 'inchikey' ? kind : 'name'}/${encodeURIComponent(value)}/${PROPS}`);

  /** The request each source gets for this plan (only sources with something to search). */
  function urls(p, { openalexFailed = false, per = 5 } = {}) {
    if (p.structure) return [['pubchem', pubchem(p.structure)]];
    const out = [];
    const q = p.english;
    if (q && !openalexFailed) out.push(['openalex', `https://api.openalex.org/works?search=${encodeURIComponent(q)}&per-page=${per}&select=id,doi,display_name,publication_year,cited_by_count,type,primary_location,relevance_score`]);
    if (q && openalexFailed) out.push(['crossref', `https://api.crossref.org/works?query=${encodeURIComponent(q)}&rows=${per}&select=DOI,title,container-title,issued,is-referenced-by-count,type,URL`]);
    if (q) out.push(['wikipedia', wiki('en', q)]);
    if (p.zh && !p.bridged) out.push(['wikipedia-zh', wiki('zh', p.zh)]);
    if (p.compound) out.push(['pubchem', pubchem({ kind: 'name', value: p.compound })]);
    if (q) out.push(['github', `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&per_page=4`]);
    return out;
  }

  /** One source's JSON → results {source, kind, title, url, snippet, meta, signal, pos, doi?}. Bad shapes give []. */
  function parse(source, json) {
    try {
      if (source === 'openalex') return (json.results || []).map((w, pos) => {
        const doi = w.doi ? String(w.doi).replace(/^https?:\/\/doi\.org\//i, '').toLowerCase() : '';
        const venue = w.primary_location?.source?.display_name || '';
        return { source, kind: '论文', title: strip(w.display_name), url: doi ? `https://doi.org/${doi}` : String(w.id || ''), doi,
          snippet: [venue, w.publication_year].filter(Boolean).join(' · '), meta: `被引 ${Number(w.cited_by_count) || 0} 次`, signal: Math.log10((Number(w.cited_by_count) || 0) + 1), pos };
      }).filter((r) => r.title && r.url);
      if (source === 'crossref') return (json.message?.items || []).map((w, pos) => {
        const doi = String(w.DOI || '').toLowerCase();
        const year = w.issued?.['date-parts']?.[0]?.[0];
        return { source, kind: '论文', title: strip((w.title || [])[0]), url: doi ? `https://doi.org/${doi}` : String(w.URL || ''), doi,
          snippet: [(w['container-title'] || [])[0], year].filter(Boolean).join(' · '), meta: `被引 ${Number(w['is-referenced-by-count']) || 0} 次`, signal: Math.log10((Number(w['is-referenced-by-count']) || 0) + 1), pos };
      }).filter((r) => r.title && r.url);
      if (source === 'wikipedia' || source === 'wikipedia-zh') {
        const host = source === 'wikipedia' ? 'en' : 'zh';
        return [...(json.query?.pages || [])].sort((a, b) => (a.index || 0) - (b.index || 0)).map((x, pos) => ({ source: 'wikipedia', kind: '百科', title: strip(x.title),
          url: `https://${host}.wikipedia.org/wiki/${encodeURIComponent(String(x.title).replace(/ /g, '_'))}`, snippet: strip(x.extract).slice(0, 240), meta: host === 'zh' ? '中文维基百科' : 'English Wikipedia', signal: 0.6, pos }))
          .filter((r) => r.title);
      }
      // CID 0 is PubChem's way of saying it does not know the structure. A single atom gets no smiles: nothing to open.
      if (source === 'pubchem') return (json.PropertyTable?.Properties || []).filter((c) => Number(c.CID) > 0).slice(0, 1).map((c) => ({ source, kind: '化合物', title: strip(c.Title || c.IUPACName || `CID ${c.CID}`),
        url: `https://pubchem.ncbi.nlm.nih.gov/compound/${Number(c.CID)}`, snippet: [c.MolecularFormula, c.MolecularWeight && `${c.MolecularWeight} g/mol`, c.IUPACName].filter(Boolean).join(' · '), meta: `CID ${Number(c.CID)}`, signal: 2, pos: 0,
        formula: strip(c.MolecularFormula), iupac: strip(c.IUPACName), smiles: oneAtom(c.MolecularFormula) ? '' : String(c.SMILES || c.IsomericSMILES || c.ConnectivitySMILES || c.CanonicalSMILES || '') }));
      if (source === 'web') return (json.results || []).map((r, pos) => {
        let url = '';
        try { const u = new URL(r.url); if (u.protocol === 'https:' || u.protocol === 'http:') url = u.href; } catch { /* dropped */ }
        return { source, kind: '网页', title: strip(r.title), url, snippet: strip(r.snippet), meta: strip(r.site), signal: 1, pos };
      }).filter((r) => r.title && r.url);
      if (source === 'github') return (json.items || []).map((r, pos) => ({ source, kind: '开源代码', title: strip(r.full_name), url: String(r.html_url || ''),
        snippet: strip(r.description), meta: `★ ${Number(r.stargazers_count) || 0}${r.language ? ' · ' + strip(r.language) : ''}`, signal: Math.log10((Number(r.stargazers_count) || 0) + 1) * 0.8, pos }))
        .filter((r) => /^https:\/\/github\.com\//.test(r.url));
    } catch { /* fall through */ }
    return [];
  }

  /** How well a result answers the query: share of query words in the title (most), then the snippet, the source's own
   *  order, and a little popularity (citations, stars). An exact title match (PubChem's compound, a Wikipedia article
   *  called the query) goes first. */
  function score(r, p) {
    if (p.structure) return r.source === 'pubchem' ? 10 : 0; // looked up by this very structure; no words to compare
    const title = r.title.toLowerCase(), body = `${title} ${String(r.snippet || '').toLowerCase()}`;
    const toks = p.tokens.length ? p.tokens : words(p.raw);
    if (!toks.length) return 0;
    const inTitle = toks.filter((t) => title.includes(t)).length / toks.length;
    const inBody = toks.filter((t) => body.includes(t)).length / toks.length;
    if (!inBody) return 0; // the source matched on something we cannot see (full text): not a best match
    const exact = [p.english, p.zh, p.raw].some((q) => q && title.replace(/\s*\(.*\)$/, '') === q.toLowerCase()) ? 3 : 0;
    return +(inTitle * 6 + inBody * 2 + exact + Math.min(r.signal || 0, 4) * 0.5 + (5 - Math.min(r.pos || 0, 5)) * 0.3).toFixed(3);
  }

  /** Normalised address for comparing a web result with catalogue entries: no scheme, no www., no trailing slash or fragment. */
  function normURL(u) {
    try {
      const x = new URL(u);
      if (/(^|\.)doi\.org$/.test(x.hostname)) return 'doi:' + decodeURIComponent(x.pathname.slice(1)).toLowerCase();
      return (x.hostname.replace(/^www\./, '') + x.pathname.replace(/\/+$/, '') + (x.search || '')).toLowerCase();
    } catch { return ''; }
  }
  /** Index of catalogue addresses: items are [{id, title, url}]. */
  function catalogIndex(items) {
    const m = new Map();
    for (const i of items || []) { const k = normURL(i.url); if (k && !m.has(k)) m.set(k, i); }
    return m;
  }
  const inCatalog = (r, index) => index.get(normURL(r.url)) || null;

  /** All sources' results → one list, best first, duplicates (same address or DOI) merged, capped at `limit`. */
  function rank(results, p, { limit = 8, index = null } = {}) {
    const seen = new Map();
    for (const r of results) {
      const k = r.doi ? 'doi:' + r.doi : normURL(r.url);
      if (!k) continue;
      const s = score(r, p);
      const prev = seen.get(k);
      if (!prev || s > prev.score) seen.set(k, { ...r, score: s, catalog: index ? inCatalog(r, index) : null });
    }
    // At most three from one source in the top list, so one chatty source does not crowd out the rest.
    const sorted = [...seen.values()].filter((r) => r.score > 0.9).sort((a, b) => b.score - a.score);
    const per = new Map(), out = [], spill = [];
    for (const r of sorted) { const n = per.get(r.source) || 0; if (n < 3) { out.push(r); per.set(r.source, n + 1); } else spill.push(r); }
    return [...out, ...spill].slice(0, limit);
  }

  const api = { plan, urls, parse, bridge, withEnglish, wiki, rank, score, catalogIndex, inCatalog, normURL, SOURCES, structure, lookup, molecule, here };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MolAstriaWeb = api;
})(typeof window !== 'undefined' ? window : globalThis);
