/* 全站搜索的纯逻辑：在生成的索引（site-index-zh.js / site-index-en.js，tools/build-site-index.mjs 写）里找章节、演示、
   新闻、方法、模型和工具。没有 DOM，没有网络（tools/site-search-test.mjs 测）。顶栏的 Ctrl / ⌘ + K 和首页搜索共用。
   - prepare(data)            把紧凑的数组摊开，拼好每条要比对的小写文字
   - search(index, 查询, 选项) 返回 [{ kind, section, sectionName, href, title, sum, hit, score }]，最相关的在前面
   - ask(index, 一整句问话, 选项) 返回同样的东西，给 AI 助手找站内的出处（../ai/ai.js）
   - suggest(index, 查询)      一条都找不到时，按拼写最接近的已知词给一个“是不是想找”
   查询怎么拆：先去掉“怎么办”“是什么”“how to”这类问句里的虚词，再认出术语表（search-terms.js）里的整条短语，剩下的按空格和
   中英文交界拆开；拉丁字母按词比（带词边界），汉字按片段比，整段对不上时看两字一组的命中比例；同义词互通，
   所以“隧穿”和 tunnelling 找到同一批结果。
   浏览器：window.MOLASTRIA_SITE_SEARCH；node：module.exports。 */
(function (root) {
  'use strict';

  // 种类的名字（中、英）和加分：同样相关时，能直接用的工具、正文和演示排在外部视频和公司前面。
  const KIND = {
    tool: ['工具', 'Tool', 9], chapter: ['章节', 'Chapter', 8], demo: ['演示', 'Demo', 6], news: ['新闻', 'News', 3], method: ['分析方法', 'Method', 6],
    theory: ['理论', 'Theory', 2], game: ['小游戏', 'Game', 2], language: ['编程语言', 'Language', 3], model: ['开放模型', 'Open model', 3], llm: ['科学大模型', 'Science LLM', 2],
    handbook: ['手册', 'Handbook', 4], journal: ['期刊', 'Journal', 1], video: ['视频', 'Video', -4], company: ['公司', 'Company', -3], lab: ['研究组', 'Lab', -3],
    section: ['栏目', 'Section', 12], term: ['术语', 'Term', 5], table: ['速查表', 'Table', 7]
  };
  // 标题是一句话、不是主题名字的：新闻、视频，和计算诊所里的一条条症状（“声子谱里有虚频”）。OWN 是本站自己讲某个主题的页面。
  const isSymptom = (it) => it.section === 'clinic' && !!it.hash;
  const isEvent = (it) => it.kind === 'news' || it.kind === 'video' || isSymptom(it);
  const OWN = new Set(['section', 'tool', 'chapter', 'demo', 'method', 'table', 'handbook', 'theory', 'game', 'language', 'term']);
  // 峰位查询（1715、7.26 ppm）的读法在 ../spectra/sp-peaks.js；没载入时这一项不出现，其他照常
  const peaksApi = () => root.MOLASTRIA_PEAKS || (typeof module === 'object' && module.exports && typeof require === 'function' ? require('../spectra/sp-peaks.js') : null);

  const CJK = /[⺀-鿿\uf900-\ufaff]/;
  const norm = (s) => String(s == null ? '' : s).toLowerCase()
    .replace(/[‐-―−]/g, '-').replace(/[’‘]/g, "'").replace(/ö/g, 'o').replace(/ø/g, 'o').replace(/ü/g, 'u').replace(/ä/g, 'a').replace(/é|è|ê/g, 'e')
    .replace(/[₀-₉]/g, (c) => String(c.charCodeAt(0) - 0x2080)).replace(/[²³¹]/g, (c) => ({ '²': '2', '³': '3', '¹': '1' }[c]))
    // 英式和美式拼法算同一个词（tunnelling / tunneling、optimise / optimize、centre / center）；两边都这样改，所以不必改得合乎语法
    .replace(/([a-z])lling\b/g, '$1ling').replace(/isation/g, 'ization').replace(/([a-z]{3})is(e|es|ed|ing|er|able|ability)\b/g, '$1iz$2').replace(/(col|behavi|vap|fav)our/g, '$1or').replace(/centre/g, 'center')
    .replace(/([㐀-鿿])-(?=[㐀-鿿])/g, '$1') // 自旋–轨道耦合、自旋轨道耦合：汉字中间的连接号写不写都行
    .replace(/\s+/g, ' ').trim();

  // 问句里的虚词。只在去掉以后还剩东西时才去掉（搜“是什么”本身就原样搜）。
  // 有的字也是词的一部分，不能拆：机器学习、深度学习的“学习”，目的的“的”，吗啡的“吗”。
  const ZH_FILLER = /(请问|怎么办|怎么样|怎么做|怎么算|怎么看|怎么读|怎么用|怎么选|怎么|如何|怎样|什么是|是什么|为什么|有哪些|哪些|哪个|什么|可以|能不能|能否|我的|我想|一个|一下|看懂|读懂|学会|(?<!机器|深度|强化|主动|迁移|监督|表示|对比|联邦|元)学习|讲解|教程|入门|(?<!目)的|了解|了|[吗呢吧](?![一-鿿]))/g;
  const EN_FILLER = new Set('a an the of for to in on at is are was be do does did how what why which who when where can could should would i my me we our you your it its with from by and or vs about into using use read see find learn tell explain understand make get need want help please tutorial tutorials guide introduction intro difference between here there only have has without anything something chapter explains'.split(' '));

  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const reCache = new Map();
  /** 拉丁词的词头匹配：“dft”不该在“redft”里命中，但“phonon”要能命中“phonons”。 */
  function headRe(term) {
    if (!reCache.has(term)) reCache.set(term, new RegExp(`(?:^|[^a-z0-9])${escRe(term)}`));
    return reCache.get(term);
  }
  /** 整个词。many：单复数算同一个词（LLM 和 LLMs）；两个字母的和本来就以 s 结尾的不算（ga / gas，MAS / mass）。 */
  function wordRe(term, many = false) {
    const key = `${many ? '+' : '='}${term}`;
    if (!reCache.has(key)) reCache.set(key, new RegExp(`(?:^|[^a-z0-9])${escRe(term)}${many && /[a-z0-9]{2}[a-rt-z]$/.test(term) ? '(?:e?s)?' : ''}(?=$|[^a-z0-9])`));
    return reCache.get(key);
  }
  const HEAD = /^(?:e?s)?\s*[:：、，,(（]/; // 词后面紧跟着冒号、顿号或括号：标题的头一段就是它（英文可以是复数）
  const has = (text, term) => (CJK.test(term) ? text.includes(term) : headRe(term).test(text));
  const hasWord = (text, term) => (CJK.test(term) ? text.includes(term) : wordRe(term, true).test(text));

  /** 摊开生成的索引。同一份只摊一次：菜单、首页和 AI 助手在同一页上会先后来要。 */
  const ready = new WeakMap();
  function prepare(data) {
    if (ready.has(data)) return ready.get(data);
    const items = data.items.map((r, i) => {
      const s = data.sections[r[1]];
      const zh = r[3], en = r[4] || r[3];
      const raw = r[6] ? r[6].split('|') : [], words = raw.map((w) => w.replace(/^=/, ''));
      // 期刊和栏目的关键词是它们的简称（J. Am. Chem. Soc.，dft、md），都算别名；期刊的要整个对上，里面的 Soc. 不算
      const journal = data.kinds[r[0]] === 'journal', short = journal || data.kinds[r[0]] === 'section';
      const it = {
        i, kind: data.kinds[r[0]], section: s[0], path: s[1], secZh: s[2], secEn: s[3], hash: r[2], zh, en, sum: r[5] || '', words,
        alias: short ? words.map(norm) : raw.filter((w) => w[0] === '=').map((w) => norm(w.slice(1))), // 别名：整个对上时当标题算
        tz: norm(zh), te: norm(en), w: journal ? '' : norm(words.join(' | ')), s: norm(r[5] || ''), sec: norm(`${s[2]} ${s[3]}`), names: new Set(), vocab: null, all: ''
      };
      it.all = [it.tz, it.te, it.w, it.s, it.sec, ...it.alias].join('|'); // 先看这个词到底在不在，绝大多数条目一眼就能跳过
      return it;
    });
    const vocab = new Map();
    for (const it of items) it.vocab = vocab;
    for (const row of (data.names || '').split('|')) {
      if (!row) continue;
      const parts = row.split(' ');
      let at = 0;
      for (let k = 1; k < parts.length; k++) { at += parseInt(parts[k], 36); if (items[at]) items[at].names.add(parts[0]); }
      vocab.set(parts[0], parts.length - 1);
    }
    const index = { items, vocab, peaks: data.peaks || [] };
    ready.set(data, index);
    return index;
  }

  /** 查询是一个峰的位置时，给一条指向速查表的结果，标题里写明候选基团。 */
  function peakHit(index, query, en) {
    const P = peaksApi(), peak = P && index.peaks.length ? P.parse(query) : null;
    if (!peak) return null;
    const rows = P.find(index.peaks, peak);
    if (!rows.length) return null;
    const ir = peak.kind === 'ir', unit = ir ? 'cm⁻¹' : 'ppm', nuc = { h: '¹H ', c: '¹³C ', s: '', ir: '' };
    const table = index.items.find((x) => x.kind === 'table' && x.hash === (ir ? 't-ir-groups' : rows[0][2] === 's' ? 't-nmr-solvents' : 't-nmr-shifts'));
    if (!table) return null;
    const list = rows.slice(0, 4).map((r) => `${nuc[r[2]]}${en ? r[4] : r[3]} ${r[5]}`).join(en ? '; ' : '；');
    return {
      kind: 'table', kindName: KIND.table[en ? 1 : 0], section: table.section, sectionName: en ? table.secEn : table.secZh, path: table.path, href: `${table.path}#${table.hash}`,
      title: en ? `${peak.value} ${unit}: candidate groups` : `${peak.value} ${unit} 附近可能是什么`, other: '', sum: list, hit: 'title', why: '', score: 130
    };
  }

  /** 术语表整理成 { phrases 能整段认出来的词，长的在前；group 词 → 它那一组 }，一份只整理一次。 */
  const glossaries = new WeakMap(), NONE = { phrases: [], group: new Map() };
  function glossary(terms) {
    if (!terms || !terms.groups) return NONE;
    if (!glossaries.has(terms)) {
      const groups = terms.groups.map((g) => g.map(norm)), group = new Map();
      for (const g of groups) for (const t of g) if (!group.has(t)) group.set(t, g);
      glossaries.set(terms, { group, phrases: [...group.keys()].filter((t) => t.length > 1 && (CJK.test(t) || /[ -]/.test(t))).sort((x, y) => y.length - x.length) });
    }
    return glossaries.get(terms);
  }
  /** 术语表里和 t 同组的词；写成复数的（phonons）按单数去查。 */
  function synonyms(terms, t) {
    const { group } = glossary(terms);
    return (group.get(t) || (/[a-z0-9]{2}[a-rt-z]s$/.test(t) && group.get(t.slice(0, -1))) || []).filter((x) => x !== t && x.length > 1);
  }

  /** 查询 → { q 规整后的原文, whole 去掉虚词后的整句, tokens: [{ t 词, alts 同义词 }], topic 是不是只有一个主题词 }。
      同义词来自 search-terms.js，可以不给。 */
  function parse(query, terms) {
    const q = norm(query).replace(/[？?！!。，,；;：:“”"「」《》()（）]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!q) return { q: '', whole: '', tokens: [], topic: false };
    const zhStrip = (s) => s.replace(ZH_FILLER, ' ').replace(/\s+/g, ' ').trim();
    const said = zhStrip(q), words = (said || q).split(' '), kept = words.filter((p) => !EN_FILLER.has(p));
    const whole = (kept.length ? kept : words).join(' ');
    // 整条短语先认出来，“零基础学密度泛函”先得到“密度泛函”，剩下的再拆。
    let rest = ` ${whole} `;
    const found = [];
    for (const p of glossary(terms).phrases) {
      if (!hasWord(rest, p)) continue; // transition states 也认得出 transition state，剩下的 s 单个字母会被丢掉
      found.push(p);
      rest = rest.split(p).join(' ');
    }
    const pieces = rest.trim().split(' ').flatMap((p) => p.split(/(?<=[⺀-鿿])(?=[a-z0-9])|(?<=[a-z0-9])(?=[⺀-鿿])/)).filter(Boolean);
    const list = [...new Set([...found, ...pieces.filter((p) => !(p.length === 1 && pieces.length + found.length > 1))])];
    // “教程”“what is this”整句都是虚词，照样搜，但它不是主题
    return { q, whole, tokens: (list.length ? list : [whole]).map((t) => ({ t, alts: synonyms(terms, t) })), topic: list.length < 2 && !!said && !!kept.length };
  }

  /** 正文里的人名、缩写中以 t 开头的（“boltz” → boltzmann）；一个词只查一遍。 */
  const heads = new WeakMap();
  function namesFrom(vocab, t) {
    if (!heads.has(vocab)) heads.set(vocab, new Map());
    const m = heads.get(vocab);
    if (!m.has(t)) m.set(t, [...vocab.keys()].filter((n) => n.startsWith(t)));
    return m.get(t);
  }

  /** 一个词在一条里能得几分，在哪儿命中的，标题里有没有这个词（whole：CUDA 的开头对上 cu 不算）。
      syn：t 是同义词，不是访客自己写的。缩写只认整个词（“自旋轨道耦合”的 SOC 别去对 American Chemical Society），
      栏目的简称也不算（“综述”的 review 不是复习卡片那个 review/）。 */
  function matchOne(it, t, syn = false) {
    let best = 0, hit = '', whole = false;
    const part = (text) => !(syn && t.length < 4 && !CJK.test(t)) && has(text, t);
    // text 是按“整个词”对上的那段文字：只对上了单数或复数的少一分，两种写法都有时原样的在前（qubit）
    const up = (score, where, text = '') => {
      const s = text && !CJK.test(t) && !wordRe(t).test(text) ? score - 1 : score;
      if (s > best) { best = s; hit = where; whole = where === 'title' && (s > 60 || CJK.test(t)); }
    };
    if (it.all.includes(t)) {
      for (const title of [it.tz, it.te]) {
        if (title === t) up(120, 'title');
        else if (title.startsWith(t) && HEAD.test(title.slice(t.length))) up(100, 'title'); // “力场：用弹簧……”：冒号前面就是这个词
        else if (title.startsWith(t) && hasWord(title, t)) up(86, 'title', title);
        else if (CJK.test(t) ? title.includes(t) && !CJK.test(title[title.indexOf(t) - 1]) : hasWord(title, t)) up(74, 'title', title);
        else if (part(title)) up(CJK.test(t) || title.startsWith(t) ? 60 : 40, 'title'); // 半个词在标题中间多半是碰巧
      }
      if (it.alias.includes(t) && !(syn && it.kind === 'section')) up(84, 'title');
      if (it.w) {
        if (hasWord(it.w, t)) up(48, 'words', it.w);
        else if (part(it.w)) up(36, 'words');
      }
      if (hasWord(it.s, t)) up(30, 'sum', it.s);
      else if (part(it.s)) up(22, 'sum');
      if (hasWord(it.sec, t)) up(16, 'section');
    }
    if (it.names.has(t)) up(40, 'text');
    if (!best && !CJK.test(t) && t.length >= 4 && namesFrom(it.vocab, t).some((n) => it.names.has(n))) up(18, 'text');
    // 一长串汉字整段对不上时，按两字一组的命中比例给一点分（“电子转移速率” → 电子、转移 …）。
    if (!best && CJK.test(t) && t.length >= 4) {
      let n = 0;
      for (let k = 0; k + 1 < t.length; k++) { const two = t.slice(k, k + 2); if (it.tz.includes(two) || it.w.includes(two) || it.s.includes(two)) n++; }
      const share = n / (t.length - 1);
      if (share >= 0.6) up(Math.round(26 * share), 'part');
    }
    return { score: best, hit, whole };
  }

  /** 查询里整段出现的别名（“IR spectrum”“SCF 不收敛”）：它盖住的那几个词都按对上标题算。 */
  function aliasIn(it, whole) {
    let best = '';
    for (const a of it.alias) if (a.length > best.length && a.length > 1 && (whole === a || has(whole, a))) best = a;
    return best;
  }

  /** tokens 里可以带 w（这个词有多要紧，默认 1），need 是至少要对上多少（按 w 加起来）。 */
  function rank(index, tokens, need, whole, topic = false) {
    const out = [], total = tokens.reduce((n, x) => n + (x.w || 1), 0);
    let own = Infinity; // 标题里就有这个主题的站内页面，最低的一条得了几分
    for (const it of index.items) {
      let sum = 0, got = 0, hit = '', top = 0, named = false, direct = false;
      const phrase = it.alias.length ? aliasIn(it, whole) : '';
      for (const { t, alts, w = 1 } of tokens) {
        let m = phrase && phrase.includes(t) ? { score: whole === phrase ? 96 : 84, hit: 'title', whole: true } : matchOne(it, t);
        direct = m.whole;
        for (const a of alts) { const x = matchOne(it, a, true); if (x.score * 0.85 > m.score) m = { score: x.score * 0.85, hit: x.hit, whole: x.whole && x.score > 60 }; }
        if (m.score > 0) { got += w; sum += m.score * w; if (m.score * w > top) { top = m.score * w; hit = m.hit; named = m.whole; } }
      }
      // 整句（去掉虚词）在标题或关键词里原样出现，比拆开后各自命中更准
      const full = tokens.length > 1 && !phrase ? matchOne(it, whole) : { score: 0, hit: '' };
      if (got < need && full.score < 36) continue;
      if (topic && direct && it.kind === 'section') sum = Math.max(sum, 86); // 栏目的名字里就有这个词（“机器学习”之于化学机器学习）：先给栏目
      const cover = got / total, apart = (sum / total) * (0.55 + 0.45 * cover);
      const plus = isSymptom(it) && !phrase ? KIND.news[2] : KIND[it.kind][2]; // 症状不是工具：查询里正好说到它（“SCF 不收敛”）才按工具加分
      out.push(full.score > apart ? { it, score: full.score + plus, hit: full.hit } : { it, score: apart + plus, hit });
      if (topic && named && OWN.has(it.kind) && !isEvent(it)) own = Math.min(own, out[out.length - 1].score);
    }
    // 只搜一个主题词（DFT）：先给本站讲它的栏目、章节和工具，标题里提到它的新闻、视频和症状排在后面，
    // 不管这个词在那句话里排得多靠前。站内没有以它为题的页面时（GROMACS），视频照旧可以排第一。
    for (const r of out) { r.raw = r.score; if (r.score >= own && isEvent(r.it)) r.score = own - 0.1; }
    out.sort((a, b) => b.score - a.score || b.raw - a.raw || a.it.i - b.it.i);
    return out;
  }

  /**
   * 搜索。o.lang 'zh' / 'en' 决定标题语言，o.terms 是 window.MolAstriaTerms，o.limit 最多几条（默认 8），o.perSection 同一栏目最多几条（默认 3），
   * o.kinds 只要某几种，o.loose 一条都没有时按一整句问话再找一遍（ask）。
   * 先要求每个词都对上；一条都没有（或者词多而结果太少）时，再接上对上一半以上的。
   */
  function search(index, query, o = {}) {
    const { q, whole, tokens, topic } = parse(query, o.terms);
    if (!tokens.length) return Object.assign([], { total: 0, query: q, top: null });
    const peak = peakHit(index, query, o.lang === 'en');
    const showPeak = peak && (!o.kinds || o.kinds.includes('table'));
    let list = rank(index, tokens, tokens.length, whole, topic);
    // 两个词的查询只要有一条全对上，就不再拿只对上一个词的来凑数
    if (tokens.length > 1 && (!list.length || (tokens.length > 2 && list.length < 3))) {
      const have = new Set(list.map((r) => r.it.i)), top = list.length ? list[0].score : 0;
      list = list.concat(rank(index, tokens, Math.ceil(tokens.length * 0.5), whole).filter((r) => !have.has(r.it.i) && r.score >= Math.max(24, top * 0.4)));
    }
    if (!list.length && !showPeak && o.loose) return ask(index, query, o);
    return present(list, tokens, q, o, peak);
  }

  /** 排好的条目 → 给界面的结果：同一栏目不占太多位置，标题按语言取。 */
  function present(list, tokens, q, o, peak = null) {
    const topRaw = peak || list[0];
    const top = topRaw ? { hit: topRaw.hit, score: Math.round(topRaw.score * 10) / 10 } : null;
    if (o.kinds) list = list.filter((r) => o.kinds.includes(r.it.kind));
    const limit = o.limit || 8, per = o.perSection || 3, used = new Map(), picked = [], rest = [];
    for (const r of list) {
      const key = `${r.it.path}|${r.it.kind === 'demo' ? 'd' : 'c'}`;
      if ((used.get(key) || 0) >= per) { rest.push(r); continue; }
      used.set(key, (used.get(key) || 0) + 1);
      picked.push(r);
      if (picked.length >= limit) break;
    }
    const all = picked.length < limit ? picked.concat(rest.slice(0, limit - picked.length)) : picked;
    const en = o.lang === 'en';
    const out = all.map((r) => ({
      kind: r.it.kind, kindName: KIND[r.it.kind][en ? 1 : 0], section: r.it.section, sectionName: en ? r.it.secEn : r.it.secZh, path: r.it.path,
      // 栏目条目的地址就写在锚点那一格（它们的“栏目”是顶栏的分组）
      href: r.it.kind === 'section' ? r.it.hash : r.it.path + (r.it.hash ? `#${r.it.hash}` : ''), title: en ? r.it.en : r.it.zh, other: en ? r.it.zh : r.it.en, sum: r.it.sum, hit: r.hit, why: reason(r, tokens), score: Math.round(r.score * 10) / 10
    }));
    const showPeak = peak && (!o.kinds || o.kinds.includes('table'));
    if (showPeak) { out.unshift(peak); if (out.length > limit) out.pop(); }
    out.total = list.length + (showPeak ? 1 : 0);
    out.top = top;
    out.query = q;
    return out;
  }

  /** 索引认得的汉字词：标题的一段一段（在标点和“的、和、与”处断开）、关键词，加上术语表。 */
  function lexicon(index, terms) {
    if (!index.lexicon) {
      index.lexicon = new Set(glossary(terms).phrases);
      for (const it of index.items) for (const x of `${it.tz} ${it.w}`.split(/[^㐀-鿿]+|[的和与及或]/)) if (x.length > 1 && x.length < 9) index.lexicon.add(x);
    }
    return index.lexicon;
  }
  /** 一串汉字里认得的词，从左往右取最长的：“虚频说明” → 虚频，“激子和极化子有” → 激子、极化子。 */
  function pieces(index, run, terms) {
    const words = lexicon(index, terms), out = [];
    for (let i = 0; i < run.length - 1; i++) {
      for (let n = Math.min(8, run.length - i); n > 1; n--) if (words.has(run.slice(i, i + n))) { out.push(run.slice(i, i + n)); i += n - 1; break; }
    }
    return out;
  }

  /**
   * 一整句问话 → 最该看的几条。选项同 search()。问话里的词有轻有重：在索引里越少见的越要紧，“分子”“软件”这种到处都有的
   * 几乎不算；不是术语的普通词（work、package、程度）再减半；连成一串对不上的汉字先拆成认得的词，installing 也找 install。
   * search() 在 o.loose 时，一条都没找到也走这里。
   */
  function ask(index, question, o = {}) {
    const { q, whole, tokens } = parse(question, o.terms), words = lexicon(index, o.terms), seen = new Map();
    const count = ({ t, alts }) => index.items.filter((it) => matchOne(it, t).score >= 30 || alts.some((a) => matchOne(it, a, true).score >= 30)).length;
    for (const x of tokens) {
      const parts = CJK.test(x.t) && !words.has(x.t) ? pieces(index, x.t, o.terms).map((t) => ({ t, alts: synonyms(o.terms, t) })) : [];
      for (const y of parts.length ? parts : [x]) {
        if (/^[这那它他她你我您谁几多少好再还]$/.test(y.t)) continue; // “那怎么算？”没有主题
        const stem = /^[a-z]{4,}(ing|ed)$/.test(y.t) ? [y.t.replace(/(ing|ed)$/, '').replace(/(.)\1$/, '$1')] : []; // plotting → plot
        const z = { t: y.t, alts: [...y.alts, ...stem] }, n = seen.has(y.t) ? 0 : count(z), term = y.alts.length || words.has(y.t) || index.vocab.has(y.t);
        if (n) seen.set(y.t, { ...z, w: Math.log(1 + index.items.length / n) * (term ? 1 : 0.5) });
      }
    }
    const known = [...seen.values()];
    if (!known.length) return Object.assign([], { total: 0, query: q, top: null });
    return present(rank(index, known, 0.3 * known.reduce((n, x) => n + x.w, 0), whole), known, q, o);
  }

  /** 标题里看不出为什么命中时，说一句是哪个小节或哪个词对上了。 */
  function reason(r, tokens) {
    if (r.hit === 'title' || r.hit === 'sum' || r.hit === 'section') return '';
    const all = tokens.flatMap((x) => [x.t, ...x.alts]);
    if (r.hit === 'words') return r.it.words.find((w) => all.some((t) => has(norm(w), t))) || '';
    if (r.hit === 'text') return [...r.it.names].find((n) => all.includes(n)) || '';
    return '';
  }

  /** 编辑距离，超过 max 就提前放弃（相邻两个字母写反算一次）。 */
  function distance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let two = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let low = i;
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (two && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], two[j - 2] + 1);
        low = Math.min(low, cur[j]);
      }
      if (low > max) return max + 1;
      two = prev; prev = cur;
    }
    return prev[b.length];
  }

  /** 拼错时给一个改法：只对拉丁词，五个字母以上，差一两个字母。返回改好的整条查询，没有就返回空字符串。 */
  function suggest(index, query, o = {}) {
    const { q, tokens } = parse(query, o.terms);
    if (!tokens.length) return '';
    if (!index.words) {
      const w = new Map(index.vocab);
      for (const it of index.items) for (const x of it.te.split(/[^a-z0-9-]+/)) if (x.length >= 4) w.set(x, (w.get(x) || 0) + 2);
      index.words = [...w];
    }
    let fixed = q, changed = false;
    for (const { t } of tokens) {
      if (CJK.test(t) || t.length < 5 || index.words.some(([w]) => w === t)) continue;
      const max = t.length >= 8 ? 2 : 1;
      let best = '', bd = max + 1, bn = 0;
      for (const [w, n] of index.words) {
        const d = distance(t, w, max);
        if (d < bd || (d === bd && d <= max && n > bn)) { best = w; bd = d; bn = n; }
      }
      if (best && bd <= max) { fixed = fixed.replace(t, () => best); changed = true; }
    }
    return changed && search(index, fixed, { ...o, loose: false, limit: 1 }).length ? fixed : '';
  }

  const API = { KIND, norm, parse, prepare, search, ask, suggest, distance };
  root.MOLASTRIA_SITE_SEARCH = API;
  if (typeof module === 'object' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
