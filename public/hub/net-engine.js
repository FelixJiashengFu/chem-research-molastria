/* MolAstria 网状查询引擎：把合并目录的全部条目、说明讲解手册各章和中英术语表织成一张实体网。
   实体：目录里的软件与数据库、标题里反复出现的程序/方法名（如 Shermo、IGMH）、术语表里的概念、主题标签、资源分类。
   关系：同一条目里共同出现，按余弦加权（标题、标签算 3，摘要和正文算 1）；目录里的同类归属。
   查询：先把关键词解析成实体（精确、别名、同义、拼写近似），解析不到就按全文相关度排序，再用命中条目里的实体织出以查询为中心的网。
   这里没有 DOM，Node 里也能跑（tools/net-test.mjs）。
   Public API: MolAstriaNet.build(data, guides, terms) -> { docs, entities, sources, suggest(), query(), source(), overview(), relation() } */
(() => {
  'use strict';

  // Tags that describe what an entry is, not what it is about.
  const META_TAGS = new Set(['站长随笔', '论坛问答', '文献频道', '预印本', '期刊论文', '开源项目', '学术会议', '学术招聘', '软件归档', '邮件列表归档', '培训与公告', '平台工具', '资源索引', '硬件与购机']);
  // Latin words in titles that are not names of programs, methods or systems.
  const NOT_NAMES = new Set(('a an and the of for in on to by with from via vs using new part part1 part2 pics project comment odd ma link center gap surface electron density carbon cyclo beta quantum ' +
    'chemistry nature chem res mater acc angew live bond excess benchmark donor acceptor quantities information-theoretic downhill sphericity planarity alternation length order br co tv cosplay ' +
    'lovelive comiket animania comicvertex mycomic beijing windows linux centos vmware photoshop cpu gpu gb rtx nvidia epyc ai pi n-h c3 c6 version online update ver www http https com org cn ' +
    'pccp jcp jcc jctc jpca jpcb jpcc cpl cej jacs acs rsc wiley elsevier mol model phys j').split(' '));
  // Ordinary English words that are also program names: matched only with their own capitals.
  const CASED = new Set(['exciting', 'elk', 'octopus', 'amber', 'dalton', 'casino', 'rowan', 'sparrow', 'tequila', 'bagel', 'siesta', 'molden', 'block2', 'ase',
    'aim', 'crystal', 'dirac', 'respect', 'zinc', 'lobster']);
  // Program names that are also an ordinary term in English papers: these phrases are not a mention of the program.
  const OTHER_SENSE = { gaussian: /gaussian[- ]?(?:process|basis|type|function|orbital|smearing|distribution|mixture|kernel|regression|noise|broadening|charge|wave|width)\w*/g };
  // Concepts so broad that they say little about a relation (still searchable and usable as a centre).
  const BROAD = new Set(['教程', '安装', '报错', '安装与报错', '开源', '数据库', '数据集', '软件', '可视化', '综述', '预印本', '招聘', '会议', '材料', '表面', '溶剂', '纳米', '小分子', '量子化学']);
  const KIND_RANK = { software: 6, database: 6, name: 5, concept: 4, topic: 3, category: 2 };
  const TYPE_RANK = { tutorial: 3, database: 3, software: 3, handbook: 3, tool: 2, qa: 2, paper: 2, preprint: 2, repo: 2, resource: 1, discipline: 0, archive: 1, job: 0, conference: 0, announcement: 0 };

  const HAN = /[㐀-鿿]/;
  const NEED_NFKC = /[^\x00-\x7f\u4e00-\u9fff\u00b7\u2010\u3001\u3002\u300a\u300b\u300c\u300d\u3010\u3011\u2013\u2014\u2018\u2019\u201c\u201d]/;
  const REAL_NFKC = /[^\x00-\x7f\u4e00-\u9fff\u00b7\u2010\u3000-\u3002\u300a\u300b\u300c\u300d\u3010\u3011\u2013\u2014\u2018\u2019\u201c\u201d\u2026\uff01-\uff5e]/;
  const FW_RE = /[\u3000\u2026\uff01-\uff5e]/g;
  const mapFw = (ch) => {
    const c = ch.charCodeAt(0);
    if (c === 0x2026) return '...';
    if (c === 0x3000) return ' ';
    return String.fromCharCode(c - 0xfee0);
  };
  const WS_INNER = /[\t\n\r\f\v\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]| {2}/;
  const HTML_ENTITIES = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
  const HTML_ENTITY_RE = /&(?:nbsp|amp|lt|gt|quot|#39);/g;
  const NAME_RE = /[A-Za-z][A-Za-z0-9-]*[A-Za-z0-9]|[A-Za-z]{2,}/g;
  const normNfkcClean = (s) => {
    if (!REAL_NFKC.test(s)) {
      const t = s.replace(FW_RE, mapFw).toLowerCase();
      if (s.indexOf('\u3000') !== -1) return t.replace(/\s+/g, ' ').trim();
      return t;
    }
    let t = s.normalize('NFKC').toLowerCase();
    const len = t.length;
    if (len && (t.charCodeAt(0) <= 32 || t.charCodeAt(len - 1) <= 32)) t = t.trim();
    return WS_INNER.test(t) ? t.replace(/\s+/g, ' ').trim() : t;
  };
  const normNfkc = (s) => {
    let t = (!REAL_NFKC.test(s) ? s.replace(FW_RE, mapFw) : s.normalize('NFKC')).toLowerCase();
    const len = t.length;
    if (len && (t.charCodeAt(0) <= 32 || t.charCodeAt(len - 1) <= 32)) t = t.trim();
    return WS_INNER.test(t) ? t.replace(/\s+/g, ' ').trim() : t;
  };
  const norm = (s) => {
    if (s == null || s === '') return '';
    let t = typeof s === 'string' ? s : String(s);
    if (NEED_NFKC.test(t)) return normNfkc(t);
    t = t.toLowerCase();
    const len = t.length;
    if (len && (t.charCodeAt(0) <= 32 || t.charCodeAt(len - 1) <= 32)) t = t.trim();
    return WS_INNER.test(t) ? t.replace(/\s+/g, ' ').trim() : t;
  };
  function latinTokens(s) {
    const out = [];
    let start = -1;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 43) {
        if (start < 0) start = i;
      } else if (start >= 0) {
        out.push(s.slice(start, i));
        start = -1;
      }
    }
    if (start >= 0) out.push(s.slice(start));
    return out;
  }
  function addLatinTokens(s, out) {
    let start = -1;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 43) {
        if (start < 0) start = i;
      } else if (start >= 0) {
        out.add(s.slice(start, i));
        start = -1;
      }
    }
    if (start >= 0) out.add(s.slice(start));
    return out;
  }
  const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function stripTags(s) {
    const parts = [];
    let pos = 0;
    let lower = null;
    while (pos < s.length) {
      const lt = s.indexOf('<', pos);
      if (lt < 0) { parts.push(s.slice(pos)); break; }
      const c1 = s.charCodeAt(lt + 1);
      if (c1 === 115 || c1 === 83) { // 's' or 'S'
        const c2 = s.charCodeAt(lt + 2);
        if (c2 === 99 || c2 === 67 || c2 === 116 || c2 === 84) { // 'c'/'C' (script) or 't'/'T' (style)
          if (lower === null) lower = s.toLowerCase();
          const tag = lower.startsWith('script', lt + 1) ? '</script>' : lower.startsWith('style', lt + 1) ? '</style>' : '';
          if (tag) {
            const close = lower.indexOf(tag, lt + tag.length - 2);
            if (close >= 0) {
              if (lt > pos) parts.push(s.slice(pos, lt));
              parts.push(' ');
              pos = close + tag.length;
              continue;
            }
          }
        }
      }
      const gt = s.indexOf('>', lt + 1);
      if (gt < 0) { parts.push(s.slice(pos)); break; }
      if (gt === lt + 1) {
        parts.push(s.slice(pos, gt + 1));
        pos = gt + 1;
        continue;
      }
      if (lt > pos) parts.push(s.slice(pos, lt));
      parts.push(' ');
      pos = gt + 1;
    }
    return parts.join('');
  }
  const strip = (html) => {
    if (!html) return '';
    let s = typeof html === 'string' ? html : String(html);
    if (s.indexOf('<') !== -1) s = stripTags(s);
    if (s.indexOf('&') !== -1) s = s.replace(HTML_ENTITY_RE, (m) => HTML_ENTITIES[m]);
    const len = s.length;
    if (len && (s.charCodeAt(0) <= 32 || s.charCodeAt(len - 1) <= 32)) s = s.trim();
    return WS_INNER.test(s) ? s.replace(/\s+/g, ' ').trim() : s;
  };

  /** Edit distance with transpositions, stopping early once it exceeds max. */
  function distance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev2 = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i]; let best = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev2[j - 2] + 1);
        best = Math.min(best, cur[j]);
      }
      if (best > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }

  const EMPTY_SET = new Set();
  function makeObjList() {
    const a = [null];
    a.pop();
    return a;
  }
  const EMPTY_TAGS = makeObjList(); // read-only shared empty tags in PACKED_ELEMENTS; do not mutate
  class Doc {
    constructor(i, id, title, excerpt, url, source, sources, type, tags, category, date, metric, authors, official, essay, raw) {
      this.i = i;
      this.id = id;
      this.title = title;
      this.excerpt = excerpt;
      this.url = url;
      this.source = source;
      this.sources = sources;
      this.type = type;
      this.tags = tags;
      this.category = category;
      this.date = date;
      this.metric = metric;
      this.authors = authors;
      this.official = official;
      this.essay = essay;
      this.raw = raw;
      this.low = null;
      this.ents = new Map();
      this.autoTags = false;
      this.tagSet = EMPTY_SET;
    }
    get tok() {
      const t = {
        title: addLatinTokens(this.low.title, new Set()),
        tags: addLatinTokens(this.low.tags, new Set()),
        body: addLatinTokens(this.low.body, new Set()),
      };
      Object.defineProperty(this, 'tok', { value: t, writable: true, enumerable: true, configurable: true });
      return t;
    }
  }

  const imul = Math.imul;
  const min = Math.min;
  const max = Math.max;
  const sqrt = Math.sqrt;
  const log2 = Math.log2;
  const parseDate = Date.parse;
  const DATE_2025 = parseDate('2025-01-01');
  const HAN_FLAGS = new Uint8Array(65536); // bit 1: han1Need, bit 2: han2First, bit 4: han2Second (cleared after each build)
  const HAN2_TABLE = new Array(4096).fill(null); // direct-mapped Han bigram lookup (cleared after each build)
  const TOK_TABLE = new Array(8192).fill(null); // direct-mapped token lookup (cleared after each build)
  const TOK_COLLISION = {};
  const IS_LATIN = new Uint8Array(128);
  for (let c = 97; c <= 122; c++) IS_LATIN[c] = 1;
  for (let c = 48; c <= 57; c++) IS_LATIN[c] = 1;
  IS_LATIN[43] = 1; // '+'
  function hashTok(s) {
    let h = s.charCodeAt(0);
    for (let i = 1; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    return h;
  }
  function addDocTok(tokArr, di, tok) {
    const cur = tokArr[di];
    if (cur === null) tokArr[di] = tok;
    else if (typeof cur === 'string') {
      if (cur !== tok) { const st = new Set(); st.add(cur); st.add(tok); tokArr[di] = st; }
    } else cur.add(tok);
  }
  function intersectIntoPool(a, b, poolSeen, stamp, pool) {
    let i = 0, j = 0;
    const la = a.length, lb = b.length;
    while (i < la && j < lb) {
      const da = a[i], db = b[j];
      const ia = da.i, ib = db.i;
      if (ia === ib) {
        if (poolSeen[ia] !== stamp) { poolSeen[ia] = stamp; pool.push(da); }
        i++; j++;
      } else if (ia < ib) {
        i++;
      } else {
        j++;
      }
    }
  }
  let activePlusDocs = null;
  let activeAutoTagDocs = null;
  function scanField(s, d, tokArr, di, tokenDocs, han1Docs, han2Docs, doTokens, doHan) {
    const len = s.length;
    const last = len - 1;
    let start = -1;
    let h = 0;
    let cur = null;
    let foundHan = false;
    let foundPlus = false;
    for (let i = 0; i < len; i++) {
      const code = s.charCodeAt(i);
      if (code < 128) {
        if (doTokens) {
          if (IS_LATIN[code] !== 0) {
            if (code === 43) foundPlus = true;
            if (start < 0) { start = i; h = code; }
            else h = ((h << 5) - h + code) | 0;
          } else if (start >= 0) {
            const entry = TOK_TABLE[h & 8191];
            if (entry !== null) {
              let tok, list;
              if (entry !== TOK_COLLISION) {
                if (i - start === entry.len && s.charCodeAt(start) === entry.c0 && s.startsWith(entry.tok, start)) { tok = entry.tok; list = entry.list; }
              } else {
                tok = s.slice(start, i);
                list = tokenDocs.get(tok);
              }
              if (list !== undefined) {
                if (cur === null) cur = tok;
                else if (typeof cur === 'string') { if (cur !== tok) { const st = new Set(); st.add(cur); st.add(tok); cur = st; } }
                else cur.add(tok);
                if (list[list.length - 1] !== d) list.push(d);
              }
            }
            start = -1;
          }
        } else if (code === 43) {
          foundPlus = true;
        }
      } else {
        if (start >= 0) {
          const entry = TOK_TABLE[h & 8191];
          if (entry !== null) {
            let tok, list;
            if (entry !== TOK_COLLISION) {
              if (i - start === entry.len && s.charCodeAt(start) === entry.c0 && s.startsWith(entry.tok, start)) { tok = entry.tok; list = entry.list; }
            } else {
              tok = s.slice(start, i);
              list = tokenDocs.get(tok);
            }
            if (list !== undefined) {
              if (cur === null) cur = tok;
              else if (typeof cur === 'string') { if (cur !== tok) { const st = new Set(); st.add(cur); st.add(tok); cur = st; } }
              else cur.add(tok);
              if (list[list.length - 1] !== d) list.push(d);
            }
          }
          start = -1;
        }
        if (doHan) {
          if (!foundHan && code >= 0x3400 && code <= 0x9fff) foundHan = true;
          const fl = HAN_FLAGS[code];
          if ((fl & 3) !== 0) {
            if ((fl & 1) !== 0) {
              const list = han1Docs.get(code);
              if (list[list.length - 1] !== d) list.push(d);
            }
            if ((fl & 2) !== 0 && i < last) {
              const c1 = s.charCodeAt(i + 1);
              if ((HAN_FLAGS[c1] & 4) !== 0) {
                const key = (code << 16) | c1;
                const entry = HAN2_TABLE[imul(key, 2654435761) >>> 20];
                if (entry !== null) {
                  let list;
                  if (entry !== TOK_COLLISION) {
                    if (entry.key === key) list = entry.list;
                  } else {
                    list = han2Docs.get(key);
                  }
                  if (list !== undefined && list[list.length - 1] !== d) list.push(d);
                }
              }
            }
          }
        }
      }
    }
    if (start >= 0) {
      const entry = TOK_TABLE[h & 8191];
      if (entry !== null) {
        let tok, list;
        if (entry !== TOK_COLLISION) {
          if (len - start === entry.len && s.charCodeAt(start) === entry.c0 && s.startsWith(entry.tok, start)) { tok = entry.tok; list = entry.list; }
        } else {
          tok = s.slice(start);
          list = tokenDocs.get(tok);
        }
        if (list !== undefined) {
          if (cur === null) cur = tok;
          else if (typeof cur === 'string') { if (cur !== tok) { const st = new Set(); st.add(cur); st.add(tok); cur = st; } }
          else cur.add(tok);
          if (list[list.length - 1] !== d) list.push(d);
        }
      }
    }
    if (cur !== null) tokArr[di] = cur;
    if (foundPlus && activePlusDocs !== null && activePlusDocs[activePlusDocs.length - 1] !== d) activePlusDocs.push(d);
    return foundHan;
  }
  let activeHitCtx = null;
  function latinHit(field, set, alias, meta) {
    const toks = meta.toks;
    const len = toks.length;
    if (!len) return false;
    if (typeof set === 'string') {
      if (len !== 1 || set !== toks[0]) return false;
      if (meta.simple) return true;
      return meta.re.test(field);
    }
    if (len === 1) {
      if (!set.has(toks[0])) return false;
      if (meta.simple) return true;
    } else {
      for (let i = 0; i < len; i++) if (!set.has(toks[i])) return false;
    }
    return meta.re.test(field);
  }
  function hit(d, field, ent, alias) {
    if (field === 'tags' && d.autoTags) return d.tagSet.has(alias);
    const ctx = activeHitCtx;
    const meta = ctx.aliasMeta.get(alias) || ctx.getAliasMeta(alias);
    const text = field === 'title' ? d.low.title : field === 'tags' ? d.low.tags : d.low.body;
    if (meta.han) return text.includes(alias);
    const tokSet = field === 'title' ? ctx.docTokTitle[d.i] : field === 'tags' ? ctx.docTokTags[d.i] : ctx.docTokBody[d.i];
    if (tokSet === null || !latinHit(text, tokSet, alias, meta)) return false;
    const other = OTHER_SENSE[ent.key];
    if (other) {
      const rest = text.replace(other, ' ');
      if (!latinHit(rest, addLatinTokens(rest, new Set()), alias, meta)) return false;
    }
    if (!ent.cased) return true;
    let re = ctx.casedRe.get(ent.name);
    if (!re) ctx.casedRe.set(ent.name, (re = new RegExp(`(^|[^A-Za-z0-9])${reEscape(ent.name)}($|[^A-Za-z0-9])`)));
    return re.test(field === 'title' ? d.raw.title : field === 'tags' ? d.raw.tags : d.raw.body);
  }

  function buildItemDocs(items, docs, titleHasHanArr, tagInfo, normCatCache, categories, officialDocs) {
    const excerptCount = new Map();
    for (let i = 0; i < items.length; i++) {
      const ex = items[i].excerpt;
      if (ex) excerptCount.set(ex, (excerptCount.get(ex) || 0) + 1);
    }
    const strippedExcerptCache = new Map();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const official = it.source === 'resdir' || (it.origins ? it.origins.includes('atlas') : false);
      const tags = it.tags && it.tags.length ? it.tags : EMPTY_TAGS;
      const title = strip(it.title);
      let cleanExcerpt = '';
      let bodyExcerpt = '';
      if (it.excerpt) {
        const cnt = excerptCount.get(it.excerpt);
        if (cnt > 1) {
          cleanExcerpt = strippedExcerptCache.get(it.excerpt);
          if (cleanExcerpt === undefined) {
            cleanExcerpt = strip(it.excerpt);
            strippedExcerptCache.set(it.excerpt, cleanExcerpt);
          }
        } else {
          cleanExcerpt = strip(it.excerpt);
        }
        // An excerpt repeated across many entries is a crawler note, not content.
        if (cnt < 5) bodyExcerpt = cleanExcerpt;
      }
      const cat = it.category || '';
      const auth = it.authors || '';
      const sids = it.sourceIds;
      let srcs;
      if (!sids || !sids.length) srcs = [it.source];
      else if (sids.length === 1) srcs = [sids[0]];
      else if (sids.length === 2) srcs = sids[0] === sids[1] ? [sids[0]] : [sids[0], sids[1]];
      else srcs = [...new Set(sids)];
      const rawBody = `${bodyExcerpt} ${cat} ${auth}`;
      const tlen = tags.length;
      let lowTags = '';
      let rawTags = '';
      let tagSet = EMPTY_SET;
      let essay = false;
      if (tlen === 1) {
        const rawTag = tags[0];
        rawTags = rawTag;
        if (rawTag === '站长随笔') essay = true;
        let info = tagInfo.get(rawTag);
        if (info === undefined) {
          const nt = norm(rawTag);
          info = { raw: rawTag, norm: nt, count: 1, toks: latinTokens(nt), singleSet: new Set([nt]), needToks: null, needTokLists: null, tagList: null, autoDocs: null, hasHan: false, hanLists: null, hasPlus: nt.indexOf('+') !== -1 };
          tagInfo.set(rawTag, info);
        } else {
          info.count++;
        }
        lowTags = info.norm;
        tagSet = info.singleSet;
      } else if (tlen > 1) {
        tagSet = new Set();
        let hasEmpty = false;
        for (let ti = 0; ti < tlen; ti++) {
          const rawTag = tags[ti];
          if (rawTag === '站长随笔') essay = true;
          let info = tagInfo.get(rawTag);
          if (info === undefined) {
            const nt = norm(rawTag);
            info = { raw: rawTag, norm: nt, count: 1, toks: latinTokens(nt), singleSet: new Set([nt]), needToks: null, needTokLists: null, tagList: null, autoDocs: null, hasHan: false, hanLists: null, hasPlus: nt.indexOf('+') !== -1 };
            tagInfo.set(rawTag, info);
          } else {
            info.count++;
          }
          const nt = info.norm;
          if (!nt) hasEmpty = true;
          tagSet.add(nt);
          if (ti === 0) { rawTags = rawTag; lowTags = nt; }
          else { rawTags += ' | ' + rawTag; lowTags += ' | ' + nt; }
        }
        if (hasEmpty) lowTags = lowTags.replace(/\s+/g, ' ').trim();
      }
      const d = new Doc(
        i, it.id, title, cleanExcerpt, it.url || '', it.source, srcs, it.type || 'resource',
        tags, cat, it.date || '', it.metric || '', auth,
        official, essay,
        { title, tags: rawTags, body: rawBody },
      );
      const lowTitle = !title ? '' : !NEED_NFKC.test(title) ? title.toLowerCase() : normNfkcClean(title);
      let lowBody;
      if (!cat && !auth) {
        lowBody = !bodyExcerpt ? '' : !NEED_NFKC.test(bodyExcerpt) ? bodyExcerpt.toLowerCase() : normNfkcClean(bodyExcerpt);
      } else {
        let lowCat = '';
        if (cat) {
          lowCat = normCatCache.get(cat);
          if (lowCat === undefined) { lowCat = norm(cat); normCatCache.set(cat, lowCat); }
        }
        const lowAuth = auth ? norm(auth) : '';
        const joined = bodyExcerpt
          ? (lowCat ? (lowAuth ? `${bodyExcerpt} ${lowCat} ${lowAuth}` : `${bodyExcerpt} ${lowCat}`) : (lowAuth ? `${bodyExcerpt} ${lowAuth}` : bodyExcerpt))
          : (lowCat ? (lowAuth ? `${lowCat} ${lowAuth}` : lowCat) : lowAuth);
        lowBody = !joined ? '' : !NEED_NFKC.test(joined) ? joined.toLowerCase() : normNfkcClean(joined);
      }
      d.low = { title: lowTitle, tags: lowTags, body: lowBody };
      const th = HAN.test(title) ? 1 : 0;
      titleHasHanArr[i] = th;
      // English entries get their topic tags from keyword rules over their own text (maintenance/crawler.py):
      // for them only a whole tag counts as a mention, not a name inside a tag label (VASP in "VASP/第一性原理", 碳环 in "碳环与材料").
      d.autoTags = !official && !th;
      d.tagSet = tagSet;
      if (official) {
        officialDocs.push(d);
        if (cat) categories.add(cat);
      }
      docs[i] = d;
    }
  }
  function indexDocs(docs, titleHasHanArr, tagInfo, tagDocs, catDocs, normTagDocs, tokenDocs, han1Docs, han2Docs, docHanMask, docTokTitle, docTokTags, docTokBody, hasTokens, hasHan, hasNormTag) {
    for (let di = 0; di < docs.length; di++) {
      const d = docs[di];
      let mask = 0;
      const notAutoTags = !d.autoTags;
      for (let ti = 0; ti < d.tags.length; ti++) {
        const t = d.tags[ti];
        const info = tagInfo.get(t);
        if (info !== undefined) {
          const tlist = info.tagList;
          if (tlist !== null && tlist[tlist.length - 1] !== d) tlist.push(d);
          if (info.hasPlus && activePlusDocs !== null && activePlusDocs[activePlusDocs.length - 1] !== d) activePlusDocs.push(d);
          if (notAutoTags) {
            const needToks = info.needToks;
            if (needToks !== null) {
              const needLists = info.needTokLists;
              for (let j = 0; j < needToks.length; j++) {
                addDocTok(docTokTags, di, needToks[j]);
                const list = needLists[j];
                if (list[list.length - 1] !== d) list.push(d);
              }
            }
            if (hasHan && info.hasHan) {
              mask |= 2;
              const hanLists = info.hanLists;
              if (hanLists !== null) {
                for (let j = 0; j < hanLists.length; j++) {
                  const list = hanLists[j];
                  if (list[list.length - 1] !== d) list.push(d);
                }
              }
            }
          } else {
            const needToks = info.needToks;
            if (needToks !== null) {
              for (let j = 0; j < needToks.length; j++) addDocTok(docTokTags, di, needToks[j]);
            }
            let alist = info.autoDocs;
            if (alist === null) {
              alist = makeObjList();
              info.autoDocs = alist;
              if (activeAutoTagDocs !== null) activeAutoTagDocs.set(t, alist);
            }
            if (alist[alist.length - 1] !== d) alist.push(d);
          }
        }
      }
      if (d.category) {
        const clist = catDocs.get(d.category);
        if (clist !== undefined && clist[clist.length - 1] !== d) clist.push(d);
      }
      if (d.autoTags && hasNormTag) {
        for (const t of d.tagSet) {
          const nlist = normTagDocs.get(t);
          if (nlist !== undefined && nlist[nlist.length - 1] !== d) nlist.push(d);
        }
      }
      const lt = d.low.title;
      if (lt.length) {
        const titleDoHan = hasHan && (d.type === 'handbook' || titleHasHanArr[di] !== 0);
        if (hasTokens || titleDoHan) {
          if (scanField(lt, d, docTokTitle, di, tokenDocs, han1Docs, han2Docs, hasTokens, titleDoHan)) mask |= 1;
        } else if (lt.indexOf('+') !== -1 && activePlusDocs !== null && activePlusDocs[activePlusDocs.length - 1] !== d) {
          activePlusDocs.push(d);
        }
      }
      const lb = d.low.body;
      if (lb.length) {
        if (hasTokens || hasHan) {
          if (scanField(lb, d, docTokBody, di, tokenDocs, han1Docs, han2Docs, hasTokens, hasHan)) mask |= 4;
        } else if (lb.indexOf('+') !== -1 && activePlusDocs !== null && activePlusDocs[activePlusDocs.length - 1] !== d) {
          activePlusDocs.push(d);
        }
      }
      docHanMask[di] = mask;
    }
  }
  function matchEntities(entities, docs, entAliases, entMetas, tagDocs, catDocs, normTagDocs, tokenDocs, han1Docs, han2Docs, docHanMask, docTokTitle, docTokTags, docTokBody) {
    const poolSeen = new Int32Array(docs.length);
    const pool = makeObjList();
    for (let ei = 0; ei < entities.length; ei++) {
      const ent = entities[ei];
      const aliases = entAliases[ei];
      const metas = entMetas[ei];
      const tagEntity = ent.kind === 'topic' || ent.kind === 'category';
      const stamp = ei + 1;
      pool.length = 0;
      if (tagEntity) {
        const list = tagDocs.get(ent.name);
        if (list) for (let j = 0; j < list.length; j++) { const d = list[j]; if (poolSeen[d.i] !== stamp) { poolSeen[d.i] = stamp; pool.push(d); } }
      }
      if (ent.kind === 'category') {
        const list = catDocs.get(ent.name);
        if (list) for (let j = 0; j < list.length; j++) { const d = list[j]; if (poolSeen[d.i] !== stamp) { poolSeen[d.i] = stamp; pool.push(d); } }
      }
      for (let ai = 0; ai < aliases.length; ai++) {
        const a = aliases[ai];
        const meta = metas[ai];
        if (meta.han) {
          if (meta.han1) {
            const docsForHan = han1Docs.get(meta.hanKey);
            if (docsForHan && docsForHan.length) for (let j = 0; j < docsForHan.length; j++) { const d = docsForHan[j]; if (poolSeen[d.i] !== stamp) { poolSeen[d.i] = stamp; pool.push(d); } }
          } else {
            const l1 = han2Docs.get(meta.hanKey);
            if (l1 && l1.length) {
              if (meta.hanKey2) {
                const l2 = han2Docs.get(meta.hanKey2);
                if (l2 && l2.length) intersectIntoPool(l1, l2, poolSeen, stamp, pool);
              } else {
                for (let j = 0; j < l1.length; j++) { const d = l1[j]; if (poolSeen[d.i] !== stamp) { poolSeen[d.i] = stamp; pool.push(d); } }
              }
            }
          }
          const docsForTag = normTagDocs.get(a);
          if (docsForTag && docsForTag.length) for (let j = 0; j < docsForTag.length; j++) { const d = docsForTag[j]; if (poolSeen[d.i] !== stamp) { poolSeen[d.i] = stamp; pool.push(d); } }
        } else {
          const toks = meta.toks;
          if (toks.length === 1) {
            const docsForTok = tokenDocs.get(toks[0]);
            if (docsForTok && docsForTok.length) for (let j = 0; j < docsForTok.length; j++) { const d = docsForTok[j]; if (poolSeen[d.i] !== stamp) { poolSeen[d.i] = stamp; pool.push(d); } }
          } else if (toks.length === 2) {
            const l1 = tokenDocs.get(toks[0]);
            const l2 = tokenDocs.get(toks[1]);
            if (l1 && l1.length && l2 && l2.length) intersectIntoPool(l1, l2, poolSeen, stamp, pool);
          } else if (toks.length > 2) {
            let best1 = null, best2 = null;
            for (let ti = 0; ti < toks.length; ti++) {
              const list = tokenDocs.get(toks[ti]);
              if (!list || !list.length) { best1 = null; break; }
              if (!best1 || list.length < best1.length) { best2 = best1; best1 = list; }
              else if (!best2 || list.length < best2.length) { best2 = list; }
            }
            if (best1 && best2) intersectIntoPool(best1, best2, poolSeen, stamp, pool);
          }
          const docsForTag = normTagDocs.get(a);
          if (docsForTag && docsForTag.length) for (let j = 0; j < docsForTag.length; j++) { const d = docsForTag[j]; if (poolSeen[d.i] !== stamp) { poolSeen[d.i] = stamp; pool.push(d); } }
        }
      }
      const entSimpleOk = !ent.cased && !OTHER_SENSE[ent.key];
      const hadPreset = ent.docs.size > 0;
      for (const d of pool) {
        let w = 0;
        if (tagEntity && d.tags.includes(ent.name)) w = 3;
        else if (ent.kind === 'category' && d.category === ent.name) w = 2;
        if (w < 3) {
          const di = d.i;
          const mask = docHanMask[di];
          const titleHasHan = (mask & 1) !== 0;
          const titleTok = docTokTitle[di];
          const titleTokStr = typeof titleTok === 'string' ? titleTok : null;
          const lt = d.low.title;
          if (lt.length > 0) {
            for (let ai = 0; ai < aliases.length; ai++) {
              const m = metas[ai];
              if (m.han) {
                if (titleHasHan && lt.includes(aliases[ai])) { w = 3; break; }
              } else if (titleTok !== null) {
                const t0 = m.toks[0];
                if (t0 !== undefined && (titleTokStr !== null ? titleTokStr === t0 : titleTok.has(t0))) {
                  if ((entSimpleOk && m.simple) || hit(d, 'title', ent, aliases[ai])) { w = 3; break; }
                }
              }
            }
          }
          const ltg = d.low.tags;
          if (w < 2 && ltg.length > 0) {
            if (d.autoTags) {
              const ts = d.tagSet;
              for (let ai = 0; ai < aliases.length; ai++) {
                if (ts.has(aliases[ai])) { w = 2; break; }
              }
            } else {
              const tagsHasHan = (mask & 2) !== 0;
              const tagsTok = docTokTags[di];
              const tagsTokStr = typeof tagsTok === 'string' ? tagsTok : null;
              for (let ai = 0; ai < aliases.length; ai++) {
                const m = metas[ai];
                if (m.han) {
                  if (tagsHasHan && ltg.includes(aliases[ai])) { w = 2; break; }
                } else if (tagsTok !== null) {
                  const t0 = m.toks[0];
                  if (t0 !== undefined && (tagsTokStr !== null ? tagsTokStr === t0 : tagsTok.has(t0))) {
                    if ((entSimpleOk && m.simple) || hit(d, 'tags', ent, aliases[ai])) { w = 2; break; }
                  }
                }
              }
            }
          }
          const lb = d.low.body;
          if (w < 1 && lb.length > 0) {
            const bodyHasHan = (mask & 4) !== 0;
            const bodyTok = docTokBody[di];
            const bodyTokStr = typeof bodyTok === 'string' ? bodyTok : null;
            for (let ai = 0; ai < aliases.length; ai++) {
              const m = metas[ai];
              if (m.han) {
                if (bodyHasHan && lb.includes(aliases[ai])) { w = 1; break; }
              } else if (bodyTok !== null) {
                const t0 = m.toks[0];
                if (t0 !== undefined && (bodyTokStr !== null ? bodyTokStr === t0 : bodyTok.has(t0))) {
                  if ((entSimpleOk && m.simple) || hit(d, 'body', ent, aliases[ai])) { w = 1; break; }
                }
              }
            }
          }
        }
        if (w > 0) {
          if (!hadPreset) {
            ent.docs.set(d.i, w);
            d.ents.set(ent.idx, w);
            ent.W += w;
          } else {
            const prev = ent.docs.get(d.i) || 0;
            if (w > prev) {
              ent.docs.set(d.i, w);
              d.ents.set(ent.idx, w);
              ent.W += w - prev;
            }
          }
        }
      }
    }
  }

  function build(data, guides = [], terms = null) {
    const sources = [...(data.sources || []).map((s) => ({ ...s }))];
    if (guides.length) sources.push({ id: 'handbook', name: '说明讲解手册', color: '#b08a4f', role: `本站 ${guides.length} 章讲解`, url: '../manual/index.html' });
    const sourceById = new Map(sources.map((s) => [s.id, s]));

    // ---------- documents ----------
    const tagInfo = new Map();
    const normCatCache = new Map();
    const categories = new Set();
    const officialDocs = makeObjList();
    const totalDocs = data.items.length + guides.length;
    const docs = new Array(totalDocs).fill(null);
    const titleHasHanArr = new Uint8Array(totalDocs);
    buildItemDocs(data.items, docs, titleHasHanArr, tagInfo, normCatCache, categories, officialDocs);
    for (let k = 0; k < guides.length; k++) {
      const g = guides[k];
      const lead = strip((g.html.match(/<p class="lead">([\s\S]*?)<\/p>/) || g.html.match(/<div class="deck">([\s\S]*?)<\/div>/) || [])[1] || '');
      const idx = data.items.length + k;
      const bodyStr = strip(g.html);
      const fullTitle = `说明讲解手册 · ${String(k + 1).padStart(2, '0')} ${g.title}`;
      const d = new Doc(
        idx, 'guide:' + g.id, fullTitle, lead,
        '../manual/index.html#' + g.id, 'handbook', ['handbook'], 'handbook', EMPTY_TAGS, '说明讲解手册',
        '', '', '', false, false, { title: g.title, tags: '', body: bodyStr },
      );
      d.low = { title: norm(g.title), tags: '', body: !bodyStr ? '' : !NEED_NFKC.test(bodyStr) ? bodyStr.toLowerCase() : normNfkcClean(bodyStr) };
      titleHasHanArr[idx] = 1;
      docs[idx] = d;
    }

    // ---------- entities ----------
    const entities = [], byKey = new Map(), byAlias = new Map();
    function addEntity(e) {
      const key = norm(e.name);
      if (!key || key.length < 2 && !HAN.test(key)) return null;
      let ent = byKey.get(key);
      if (!ent) {
        ent = { idx: entities.length, key, name: e.name, nameEn: e.nameEn || '', kind: e.kind, aliases: new Set([key]), desc: '', url: '', category: '', item: null, docs: new Map(), W: 0, cased: false };
        entities.push(ent); byKey.set(key, ent);
      } else if ((KIND_RANK[e.kind] || 0) > (KIND_RANK[ent.kind] || 0)) { ent.kind = e.kind; ent.name = e.name; }
      for (const a of e.aliases || []) { const n = norm(a); if (n.length >= 2 || HAN.test(n)) ent.aliases.add(n); }
      if (e.desc && !ent.desc) ent.desc = e.desc;
      if (e.url && !ent.url) ent.url = e.url;
      if (e.category && !ent.category) ent.category = e.category;
      if (e.item && !ent.item) ent.item = e.item;
      if (e.nameEn && !ent.nameEn) ent.nameEn = e.nameEn;
      if (e.cased) ent.cased = true;
      return ent;
    }

    // 1. Catalogue: software and databases with their own page and description.
    for (let oi = 0; oi < officialDocs.length; oi++) {
      const d = officialDocs[oi];
      const parts = d.title.split(/\s+\/\s+/);
      const aliases = [];
      for (let pi = 0; pi < parts.length; pi++) {
        const p = parts[pi];
        aliases.push(p, p.replace(/\s+v?\d+(\.\d+)*$/i, ''), p.replace(/\s+DB$/, ''));
      }
      const ent = addEntity({ name: d.title, kind: d.type === 'database' ? 'database' : 'software', aliases, desc: d.excerpt, url: d.url, category: d.category, item: d, cased: CASED.has(d.low.title) });
      if (ent && !ent.docs.has(d.i)) { ent.docs.set(d.i, 3); d.ents.set(ent.idx, 3); ent.W += 3; }
    }
    // 2. Names that recur in titles: programs, methods, molecules (Shermo, IGMH, sobEDA, C18 ...).
    const seen = new Map();
    const found = new Set();
    for (let di = 0; di < docs.length; di++) {
      const d = docs[di];
      if (d.essay || !titleHasHanArr[di]) continue;
      found.clear();
      const t = NEED_NFKC.test(d.title) ? d.title.normalize('NFKC') : d.title;
      NAME_RE.lastIndex = 0;
      let m;
      while ((m = NAME_RE.exec(t)) !== null) {
        let w = m[0];
        if (w.charCodeAt(w.length - 1) === 45) w = w.replace(/-+$/, '');
        const k = w.toLowerCase();
        if ((k.length < 3 && !(w.length === 2 && w.charCodeAt(0) >= 65 && w.charCodeAt(0) <= 90 && w.charCodeAt(1) >= 65 && w.charCodeAt(1) <= 90)) || NOT_NAMES.has(k) || k.startsWith('comicdive') || (k.charCodeAt(0) >= 48 && k.charCodeAt(0) <= 57)) continue;
        if (found.has(k)) continue;
        found.add(k);
        let s = seen.get(k);
        if (!s) seen.set(k, (s = { n: 0, forms: new Map() }));
        s.n++;
        s.forms.set(w, (s.forms.get(w) || 0) + 1);
      }
    }
    for (const [k, s] of seen) {
      if (s.n < 2 || byKey.has(k)) continue;
      const name = [...s.forms.entries()].sort((a, b) => b[1] - a[1])[0][0];
      addEntity({ name, kind: 'name', aliases: [k], cased: CASED.has(k) });
    }
    // 3. Concepts from the shared Chinese–English term table.
    for (const g of terms?.groups || []) {
      const en = g.find((t) => !HAN.test(t)) || '';
      addEntity({ name: g[0], nameEn: en, kind: 'concept', aliases: g });
    }
    // 4. Topic tags and catalogue categories.
    for (const [t, info] of tagInfo) {
      if (META_TAGS.has(t) || info.count < 2) continue;
      addEntity({ name: t, kind: categories.has(t) ? 'category' : 'topic', aliases: t.split('/').filter((x) => x.length > 1) });
    }
    for (const c of categories) addEntity({ name: c, kind: 'category' });
    for (const e of entities) for (const a of e.aliases) { if (!byAlias.has(a)) byAlias.set(a, []); byAlias.get(a).push(e); }

    // ---------- who mentions whom ----------
    const casedRe = new Map();
    // Precompute per-alias metadata once before indexing so hot loops avoid repeated regex/token work.
    const aliasMeta = new Map();
    function getAliasMeta(alias) {
      let meta = aliasMeta.get(alias);
      if (meta) return meta;
      const han = HAN.test(alias);
      if (han) {
        const len = alias.length;
        // Anchor Han n-gram keys at non-ASCII (Han) positions so ASCII scanning never touches HAN_FLAGS.
        let p0 = -1;
        for (let i = 0; i < len; i++) {
          const c = alias.charCodeAt(i);
          if (c >= 0x3400 && c <= 0x9fff) { p0 = i; break; }
        }
        if (p0 === len - 1) {
          meta = { han: true, han1: true, hanKey: alias.charCodeAt(p0), hanKey2: 0, toks: null, simple: false, re: null };
        } else {
          const hanKey = (alias.charCodeAt(p0) << 16) | alias.charCodeAt(p0 + 1);
          let hanKey2 = 0;
          if (len - p0 >= 3 && alias.charCodeAt(len - 2) >= 128) {
            hanKey2 = (alias.charCodeAt(len - 2) << 16) | alias.charCodeAt(len - 1);
          }
          meta = { han: true, han1: false, hanKey, hanKey2, toks: null, simple: false, re: null };
        }
      } else {
        const rawToks = latinTokens(alias);
        const simple = rawToks.length === 1 && rawToks[0] === alias;
        const toks = rawToks.length > 1 ? [...new Set(rawToks)] : rawToks;
        const re = (!simple && toks.length) ? new RegExp(`(^|[^a-z0-9])${reEscape(alias)}($|[^a-z0-9])`) : null;
        meta = { han: false, han1: false, hanKey: 0, hanKey2: 0, toks, simple, re };
      }
      aliasMeta.set(alias, meta);
      return meta;
    }
    const tokenDocs = new Map();
    const tagDocs = new Map();
    const catDocs = new Map();
    const normTagDocs = new Map();
    const han1Docs = new Map();
    const han2Docs = new Map();
    const touchedHanCodes = [];
    const touchedHan2Slots = [];
    const touchedSlots = [];
    let hasHan1 = false;
    let hasHan2 = false;
    let hasTokens = false;
    const registerHan2 = (key) => {
      if (han2Docs.has(key)) return;
      const list = makeObjList();
      han2Docs.set(key, list);
      const slot = imul(key, 2654435761) >>> 20;
      if (HAN2_TABLE[slot] === null) {
        HAN2_TABLE[slot] = { key, list };
        touchedHan2Slots.push(slot);
      } else {
        HAN2_TABLE[slot] = TOK_COLLISION;
      }
    };
    const entAliases = new Array(entities.length).fill(null);
    const entMetas = new Array(entities.length).fill(null);
    const docHanMask = new Uint8Array(docs.length); // bit 0: title, bit 1: tags, bit 2: body
    const docTokTitle = new Array(docs.length).fill(null);
    const docTokTags = new Array(docs.length).fill(null);
    const docTokBody = new Array(docs.length).fill(null);
    const plusDocs = makeObjList();
    const autoTagDocs = new Map();
    let hasHan = false;
    try {
      for (let ei = 0; ei < entities.length; ei++) {
        const ent = entities[ei];
        if ((ent.kind === 'topic' || ent.kind === 'category') && !tagDocs.has(ent.name)) tagDocs.set(ent.name, makeObjList());
        if (ent.kind === 'category' && !catDocs.has(ent.name)) catDocs.set(ent.name, makeObjList());
        if (ent.cased && !casedRe.has(ent.name)) {
          casedRe.set(ent.name, new RegExp(`(^|[^A-Za-z0-9])${reEscape(ent.name)}($|[^A-Za-z0-9])`));
        }
        const list = [...ent.aliases];
        const metas = new Array(list.length).fill(null);
        entAliases[ei] = list;
        entMetas[ei] = metas;
        for (let ai = 0; ai < list.length; ai++) {
          const a = list[ai];
          const meta = getAliasMeta(a);
          metas[ai] = meta;
          if (meta.han) {
            if (meta.han1) {
              if (!han1Docs.has(meta.hanKey)) han1Docs.set(meta.hanKey, makeObjList());
              if (HAN_FLAGS[meta.hanKey] === 0) touchedHanCodes.push(meta.hanKey);
              HAN_FLAGS[meta.hanKey] |= 1;
              hasHan1 = true;
            } else {
              registerHan2(meta.hanKey);
              const c0 = meta.hanKey >>> 16;
              const c1 = meta.hanKey & 0xffff;
              if (HAN_FLAGS[c0] === 0) touchedHanCodes.push(c0);
              HAN_FLAGS[c0] |= 2;
              if (HAN_FLAGS[c1] === 0) touchedHanCodes.push(c1);
              HAN_FLAGS[c1] |= 4;
              if (meta.hanKey2) {
                registerHan2(meta.hanKey2);
                const c2 = meta.hanKey2 >>> 16;
                const c3 = meta.hanKey2 & 0xffff;
                if (HAN_FLAGS[c2] === 0) touchedHanCodes.push(c2);
                HAN_FLAGS[c2] |= 2;
                if (HAN_FLAGS[c3] === 0) touchedHanCodes.push(c3);
                HAN_FLAGS[c3] |= 4;
              }
              hasHan2 = true;
            }
            if (!normTagDocs.has(a)) normTagDocs.set(a, makeObjList());
          } else {
            const toks = meta.toks;
            for (let ti = 0; ti < toks.length; ti++) {
              const tok = toks[ti];
              if (!tokenDocs.has(tok)) {
                const tlist = makeObjList();
                tokenDocs.set(tok, tlist);
                hasTokens = true;
                const slot = hashTok(tok) & 8191;
                if (TOK_TABLE[slot] === null) {
                  TOK_TABLE[slot] = { tok, len: tok.length, c0: tok.charCodeAt(0), list: tlist };
                  touchedSlots.push(slot);
                } else {
                  TOK_TABLE[slot] = TOK_COLLISION;
                }
              }
            }
            if (!normTagDocs.has(a)) normTagDocs.set(a, makeObjList());
          }
        }
      }
      hasHan = hasHan1 || hasHan2;
      const hasNormTag = normTagDocs.size > 0;
      for (const info of tagInfo.values()) {
        info.tagList = tagDocs.get(info.raw) || null;
        const toks = info.toks;
        let filtered = null;
        let filteredLists = null;
        for (let i = 0; i < toks.length; i++) {
          const list = tokenDocs.get(toks[i]);
          if (list !== undefined) {
            if (!filtered) { filtered = [toks[i]]; filteredLists = [list]; }
            else { filtered.push(toks[i]); filteredLists.push(list); }
          }
        }
        info.needToks = filtered;
        info.needTokLists = filteredLists;
        if (hasHan) {
          const nt = info.norm;
          if (nt && HAN.test(nt)) {
            info.hasHan = true;
            const lists = [];
            const seenLists = new Set();
            const last = nt.length - 1;
            for (let i = 0; i < nt.length; i++) {
              const code = nt.charCodeAt(i);
              const fl = HAN_FLAGS[code];
              if ((fl & 1) !== 0) {
                const l = han1Docs.get(code);
                if (l && !seenLists.has(l)) { seenLists.add(l); lists.push(l); }
              }
              if ((fl & 2) !== 0 && i < last) {
                const c1 = nt.charCodeAt(i + 1);
                if ((HAN_FLAGS[c1] & 4) !== 0) {
                  const l = han2Docs.get((code << 16) | c1);
                  if (l && !seenLists.has(l)) { seenLists.add(l); lists.push(l); }
                }
              }
            }
            if (lists.length) info.hanLists = lists;
          }
        }
      }
      activePlusDocs = plusDocs;
      activeAutoTagDocs = autoTagDocs;
      indexDocs(docs, titleHasHanArr, tagInfo, tagDocs, catDocs, normTagDocs, tokenDocs, han1Docs, han2Docs, docHanMask, docTokTitle, docTokTags, docTokBody, hasTokens, hasHan, hasNormTag);
      activeHitCtx = { aliasMeta, getAliasMeta, docTokTitle, docTokTags, docTokBody, casedRe };
      matchEntities(entities, docs, entAliases, entMetas, tagDocs, catDocs, normTagDocs, tokenDocs, han1Docs, han2Docs, docHanMask, docTokTitle, docTokTags, docTokBody);
    } finally {
      activePlusDocs = null;
      activeAutoTagDocs = null;
      activeHitCtx = null;
      for (let i = 0; i < touchedHanCodes.length; i++) HAN_FLAGS[touchedHanCodes[i]] = 0;
      for (let i = 0; i < touchedHan2Slots.length; i++) HAN2_TABLE[touchedHan2Slots[i]] = null;
      for (let i = 0; i < touchedSlots.length; i++) TOK_TABLE[touchedSlots[i]] = null;
    }
    const N = docs.length;
    const live = entities.filter((e) => e.docs.size > 0);
    for (const e of entities) e.broad = BROAD.has(e.key) || e.docs.size > N * 0.12;
    // Two entities that are spellings of each other (DFT / 密度泛函) are twins, not relations.
    const twins = (a, b) => a.aliases.has(b.key) || b.aliases.has(a.key);

    // ---------- relations ----------
    function relation(a, b) {
      if (a === b || !a.W || !b.W) return 0;
      const [small, big] = a.docs.size < b.docs.size ? [a, b] : [b, a];
      let co = 0;
      for (const [i, w] of small.docs) { const v = big.docs.get(i); if (v) co += min(w, v); }
      return co / sqrt(a.W * b.W);
    }
    const relCo = new Float64Array(entities.length);
    const relSeen = new Int32Array(entities.length);
    let relStamp = 0;
    function related(center, docSet, limit, exclude = new Set()) {
      if (++relStamp >= 0x7fffffff) { relSeen.fill(0); relStamp = 1; }
      const stamp = relStamp;
      const touched = [];
      const centerIdx = center ? center.idx : -1;
      let W = 0;
      for (const [i, w] of docSet) {
        W += w;
        for (const [k, v] of docs[i].ents) {
          if (k === centerIdx) continue;
          const inc = w < v ? w : v;
          if (relSeen[k] !== stamp) { relSeen[k] = stamp; relCo[k] = inc; touched.push(k); }
          else relCo[k] += inc;
        }
      }
      const minCo = docSet.size <= 3 ? 1 : 2;
      const wBase = W > 1 ? W : 1;
      const out = [];
      for (let ti = 0; ti < touched.length; ti++) {
        const k = touched[ti];
        const c = relCo[k];
        if (c < minCo || exclude.has(k)) continue;
        const e = entities[k];
        if (center && twins(center, e)) continue;
        let score = c / sqrt(wBase * e.W);
        if (e.broad) score *= 0.35;
        if (score > 0.02) out.push({ entity: e, score, co: c });
      }
      return out.sort((a, b) => b.score - a.score).slice(0, limit);
    }

    // ---------- text search ----------
    function expand(q) {
      const toks = terms?.tokens ? terms.tokens(q) : norm(q).split(' ').filter(Boolean);
      return toks.map((t) => {
        const group = terms?.groups?.find((g) => g.includes(t));
        return { t, syn: group ? group.filter((x) => x !== t) : [] };
      });
    }
    // A word the term table knows is matched as a word: "rag" (RAG) must not hit "fragment" or "average".
    // Other Latin text of three letters or more may still be part of a word ("multiwf" finds Multiwfn).
    const termWords = new Set((terms?.groups || []).flat());
    const SHORT_ALNUM_RE = /^[a-z0-9]{1,4}$/;
    const searchTermCache = new Map();
    function getSearchTerm(t) {
      let st = searchTermCache.get(t);
      if (st !== undefined) return st;
      const meta = getAliasMeta(t);
      if (meta.han) {
        const hasIdx = meta.han1 ? han1Docs.has(meta.hanKey) : han2Docs.has(meta.hanKey);
        st = { t, meta, kind: 0, indexed: hasIdx, re: null, autoLists: null };
      } else {
        const isShortTermWord = t.length >= 3 && termWords.has(t) && !!terms?.has && SHORT_ALNUM_RE.test(t);
        if (t.length >= 3 && !isShortTermWord) {
          // For >=3-char Latin terms that allow substring matching, latinHit || includes(t) === includes(t).
          st = { t, meta, kind: 1, indexed: false, re: null, autoLists: null };
        } else if (isShortTermWord) {
          const toks = meta.toks;
          const allIndexed = toks.length > 0 && toks.every((tok) => tokenDocs.has(tok));
          st = { t, meta, kind: 2, indexed: allIndexed, re: null, autoLists: null };
        } else {
          // <3-char Latin term: exact token match only (no substring fallback).
          const toks = meta.toks;
          const allIndexed = toks.length > 0 && toks.every((tok) => tokenDocs.has(tok));
          const re = (!allIndexed && meta.simple) ? new RegExp(`(^|[^a-z0-9+])${reEscape(t)}($|[^a-z0-9+])`) : null;
          st = { t, meta, kind: 3, indexed: allIndexed, re, autoLists: null };
        }
      }
      if (st.indexed && autoTagDocs.size > 0) {
        const lists = [];
        for (const [rawTag, alist] of autoTagDocs) {
          const info = tagInfo.get(rawTag);
          if (!info) continue;
          const nt = info.norm;
          if (!nt) continue;
          if (st.kind === 0) {
            if (nt.includes(t)) lists.push(alist);
          } else {
            if (nt.includes(t)) lists.push(alist);
          }
        }
        if (lists.length) st.autoLists = lists;
      }
      searchTermCache.set(t, st);
      return st;
    }
    function matchField(d, st, fieldIdx) {
      const low = fieldIdx === 0 ? d.low.title : fieldIdx === 1 ? d.low.tags : d.low.body;
      if (!low.length) return false;
      const kind = st.kind;
      if (kind === 0) {
        if (hasHan && !(fieldIdx === 1 && d.autoTags) && (docHanMask[d.i] & (1 << fieldIdx)) === 0) return false;
        return low.includes(st.t);
      }
      if (kind === 1) return low.includes(st.t);
      const tokArr = fieldIdx === 0 ? docTokTitle : fieldIdx === 1 ? docTokTags : docTokBody;
      const tokSet = tokArr[d.i];
      if (kind === 2) {
        if (tokSet !== null && latinHit(low, tokSet, st.t, st.meta)) return true;
        return low.includes(st.t) && terms.has(low, st.t);
      }
      // kind === 3 (<3-char Latin)
      if (st.indexed) return tokSet !== null && latinHit(low, tokSet, st.t, st.meta);
      if (!st.meta.toks.length || !low.includes(st.t)) return false;
      if (st.re !== null) return st.re.test(low);
      return latinHit(low, addLatinTokens(low, new Set()), st.t, st.meta);
    }
    function fieldScoreTerm(d, st) {
      if (matchField(d, st, 0)) return 6;
      if (matchField(d, st, 1)) return 4;
      if (matchField(d, st, 2)) return d.type === 'handbook' ? 1 : 1.5;
      return 0;
    }
    function fieldScore(d, t) {
      return fieldScoreTerm(d, getSearchTerm(t));
    }
    const candSeen = new Int32Array(docs.length);
    let candStamp = 0;
    function addListToCand(list, cands, stamp) {
      for (let i = 0; i < list.length; i++) {
        const d = list[i];
        if (candSeen[d.i] !== stamp) { candSeen[d.i] = stamp; cands.push(d); }
      }
    }
    function gatherTermCandidates(st, cands, stamp) {
      const meta = st.meta;
      if (st.kind === 0) {
        if (st.indexed) {
          if (meta.han1) {
            const list = han1Docs.get(meta.hanKey);
            if (list && list.length) addListToCand(list, cands, stamp);
          } else {
            const l1 = han2Docs.get(meta.hanKey);
            if (l1 && l1.length) {
              if (meta.hanKey2) {
                const l2 = han2Docs.get(meta.hanKey2);
                if (l2) {
                  if (l2.length) intersectIntoPool(l1, l2, candSeen, stamp, cands);
                } else {
                  addListToCand(l1, cands, stamp);
                }
              } else {
                addListToCand(l1, cands, stamp);
              }
            }
          }
          if (st.autoLists !== null) for (let ai = 0; ai < st.autoLists.length; ai++) addListToCand(st.autoLists[ai], cands, stamp);
          return;
        }
        const t = st.t;
        for (let i = 0; i < docs.length; i++) {
          if (candSeen[i] === stamp) continue;
          const d = docs[i];
          if (hasHan && docHanMask[i] === 0 && !d.autoTags) continue;
          const low = d.low;
          if (low.title.includes(t) || low.tags.includes(t) || low.body.includes(t)) {
            candSeen[i] = stamp;
            cands.push(d);
          }
        }
        return;
      }
      if (st.kind === 1) {
        const t = st.t;
        for (let i = 0; i < docs.length; i++) {
          if (candSeen[i] === stamp) continue;
          const d = docs[i];
          const low = d.low;
          if (low.title.includes(t) || low.tags.includes(t) || low.body.includes(t)) {
            candSeen[i] = stamp;
            cands.push(d);
          }
        }
        return;
      }
      if (st.indexed) {
        const toks = meta.toks;
        if (toks.length === 1) {
          const list = tokenDocs.get(toks[0]);
          if (list && list.length) addListToCand(list, cands, stamp);
        } else if (toks.length === 2) {
          const l1 = tokenDocs.get(toks[0]);
          const l2 = tokenDocs.get(toks[1]);
          if (l1 && l1.length && l2 && l2.length) intersectIntoPool(l1, l2, candSeen, stamp, cands);
        } else if (toks.length > 2) {
          let best1 = null, best2 = null;
          for (let ti = 0; ti < toks.length; ti++) {
            const list = tokenDocs.get(toks[ti]);
            if (!list || !list.length) { best1 = null; break; }
            if (!best1 || list.length < best1.length) { best2 = best1; best1 = list; }
            else if (!best2 || list.length < best2.length) { best2 = list; }
          }
          if (best1 && best2) intersectIntoPool(best1, best2, candSeen, stamp, cands);
        }
        if (st.kind === 2 && plusDocs.length) addListToCand(plusDocs, cands, stamp);
        if (st.autoLists !== null) for (let ai = 0; ai < st.autoLists.length; ai++) addListToCand(st.autoLists[ai], cands, stamp);
        return;
      }
      const t = st.t;
      if (!meta.toks.length) return;
      for (let i = 0; i < docs.length; i++) {
        if (candSeen[i] === stamp) continue;
        const d = docs[i];
        const low = d.low;
        if (low.title.includes(t) || low.tags.includes(t) || low.body.includes(t)) {
          candSeen[i] = stamp;
          cands.push(d);
        }
      }
    }
    function textSearch(q) {
      const parts = expand(q);
      if (!parts.length) return [];
      const whole = norm(q);
      const compiled = parts.map((p) => ({
        t: getSearchTerm(p.t),
        syn: p.syn.map(getSearchTerm),
      }));
      if (++candStamp >= 0x7fffffff) { candSeen.fill(0); candStamp = 1; }
      const stamp = candStamp;
      const cands = [];
      for (let pi = 0; pi < compiled.length; pi++) {
        const p = compiled[pi];
        gatherTermCandidates(p.t, cands, stamp);
        for (let si = 0; si < p.syn.length; si++) gatherTermCandidates(p.syn[si], cands, stamp);
      }
      const scored = [];
      for (let ci = 0; ci < cands.length; ci++) {
        const d = cands[ci];
        let total = 0, matched = 0;
        for (let pi = 0; pi < compiled.length; pi++) {
          const p = compiled[pi];
          let s = fieldScoreTerm(d, p.t);
          if (!s) {
            for (let si = 0; si < p.syn.length; si++) {
              const ss = fieldScoreTerm(d, p.syn[si]) * 0.6;
              if (ss > s) s = ss;
              if (s >= 3.6) break;
            }
          }
          if (s) { matched++; total += s; }
        }
        if (!matched) continue;
        if (whole.length > 1 && d.low.title.includes(whole)) total += 6;
        scored.push({ doc: d, score: total, all: matched === compiled.length });
      }
      const all = scored.filter((x) => x.all);
      return (all.length ? all : scored).sort((a, b) => b.score - a.score || rankDoc(b.doc) - rankDoc(a.doc) || a.doc.i - b.doc.i);
    }
    const docRank = new Float64Array(docs.length).fill(-1);
    function rankDoc(d) {
      let r = docRank[d.i];
      if (r >= 0) return r;
      r = (TYPE_RANK[d.type] ?? 1) + (d.excerpt ? 0.3 : 0) + (d.date ? min(0.3, max(0, (parseDate(d.date) - DATE_2025) / 1e11)) : 0);
      docRank[d.i] = r;
      return r;
    }

    // ---------- resolving a query to an entity ----------
    function suggest(q, limit = 8) {
      const n = norm(q);
      if (!n) return [];
      const out = new Map();
      for (const e of live) {
        let s = 0, via = '';
        for (const a of e.aliases) {
          const v = a === n ? 100 : a.startsWith(n) ? 60 - Math.min(20, a.length - n.length) : n.length >= 2 && a.includes(n) ? 25 : 0;
          if (v > s) { s = v; via = a; }
        }
        if (s) out.set(e.idx, { entity: e, score: s + Math.log2(1 + e.docs.size) * 4 + (KIND_RANK[e.kind] || 0), via });
      }
      const list = [...out.values()].sort((a, b) => b.score - a.score).slice(0, limit);
      if (!list.length && /^[a-z0-9+-]{4,}$/.test(n)) {
        const max = n.length >= 8 ? 2 : 1;
        for (const e of live) for (const a of e.aliases) {
          if (HAN.test(a)) continue;
          const dist = distance(n, a, max);
          if (dist <= max) { list.push({ entity: e, score: 40 - dist * 10 + Math.log2(1 + e.docs.size), via: a, fuzzy: true }); break; }
        }
        list.sort((a, b) => b.score - a.score).splice(limit);
      }
      return list;
    }
    function resolve(q) {
      const n = norm(q);
      if (!n) return null;
      const exact = (byAlias.get(n) || []).filter((e) => e.docs.size);
      if (exact.length) {
        exact.sort((a, b) => (b.key === n) - (a.key === n) || (KIND_RANK[b.kind] || 0) - (KIND_RANK[a.kind] || 0) || b.docs.size - a.docs.size);
        return { entity: exact[0] };
      }
      const s = suggest(n, 3);
      if (s[0]?.fuzzy) return { entity: s[0].entity, corrected: s[0].via };
      if (s[0] && n.length >= 4 && s[0].via.startsWith(n) && n.length >= s[0].via.length * 0.6 && (!s[1] || s[0].score - s[1].score >= 8)) return { entity: s[0].entity, corrected: s[0].via };
      return null;
    }

    // ---------- the views ----------
    const growPrimary = new Int32Array(docs.length);
    const growFurtherSeen = new Int32Array(docs.length);
    const growFurtherScore = new Float64Array(docs.length);
    let growStamp = 0;
    function grow(center, docSet, primary, opts = {}) {
      const firstRing = related(center, docSet, opts.ring1 || 12);
      const shown = new Set([center?.idx, ...firstRing.map((r) => r.entity.idx)].filter((x) => x != null));
      // Second hop: the strongest neighbours of the first ring that are not already shown.
      const secondRing = [];
      const perHop = firstRing.length <= 4 ? 4 : 2;
      for (const r of firstRing.slice(0, 6)) {
        const next = related(r.entity, r.entity.docs, 10, shown).filter((x) => !x.entity.broad && x.entity.docs.size >= 2).sort((a, b) => b.co * b.score - a.co * a.score).slice(0, perHop);
        for (const x of next) { shown.add(x.entity.idx); secondRing.push({ ...x, via: r.entity }); }
      }
      // Further reading: entries about the strongest relations that do not mention the centre itself.
      if (++growStamp >= 0x7fffffff) { growPrimary.fill(0); growFurtherSeen.fill(0); growStamp = 1; }
      const stamp = growStamp;
      for (let pi = 0; pi < primary.length; pi++) growPrimary[primary[pi].doc.i] = stamp;
      const furtherIds = [];
      const topFirst = firstRing.length < 6 ? firstRing.length : 6;
      for (let ri = 0; ri < topFirst; ri++) {
        const r = firstRing[ri];
        if (r.entity.broad) continue;
        const rScore = r.score;
        for (const [i, w] of r.entity.docs) {
          if (growPrimary[i] === stamp || docs[i].essay) continue;
          if (growFurtherSeen[i] !== stamp) {
            growFurtherSeen[i] = stamp;
            growFurtherScore[i] = rScore * w;
            furtherIds.push(i);
          } else {
            growFurtherScore[i] += rScore * w;
          }
        }
      }
      const extended = new Array(furtherIds.length);
      for (let fi = 0; fi < furtherIds.length; fi++) {
        const i = furtherIds[fi];
        extended[fi] = { doc: docs[i], score: growFurtherScore[i] };
      }
      extended.sort((a, b) => b.score - a.score || rankDoc(b.doc) - rankDoc(a.doc));
      if (extended.length > 12) extended.length = 12;
      return { related: firstRing, second: secondRing, extended };
    }
    function query(q) {
      const text = String(q || '').trim();
      if (!text) return overview();
      const r = resolve(text);
      if (r) {
        const e = r.entity;
        const primary = [...e.docs.entries()].map(([i, w]) => ({ doc: docs[i], score: w * 2 + rankDoc(docs[i]) + (docs[i] === e.item ? 10 : 0) + (docs[i].tags.some((t) => norm(t) === e.key) ? 1.5 : 0) }));
        // Entries that mention the query in a form the alias table does not know still belong here.
        const seenDocs = new Set(primary.map((p) => p.doc.i));
        if (!r.corrected) {
          const parts = expand(text);
          if (parts.length === 1) {
            const whole = norm(text);
            const p0 = parts[0];
            const st0 = getSearchTerm(p0.t);
            // If a Han alias of this entity already matches the whole query, every title match is already in e.docs.
            if (!(st0.kind === 0 && e.aliases.has(p0.t) && whole === p0.t)) {
              const synSt = p0.syn.length ? p0.syn.map(getSearchTerm) : null;
              const wholeGt1 = whole.length > 1;
              const sameAsWhole = whole === p0.t;
              const supp = [];
              for (let di = 0; di < docs.length; di++) {
                if (seenDocs.has(di)) continue;
                const d = docs[di];
                const lt = d.low.title;
                if (!lt.length) continue;
                let wholeInTitle, tInTitle;
                if (sameAsWhole) {
                  const inc = lt.includes(whole);
                  if (!inc) continue;
                  wholeInTitle = wholeGt1;
                  tInTitle = st0.kind <= 1 ? true : matchField(d, st0, 0);
                } else {
                  wholeInTitle = wholeGt1 && lt.includes(whole);
                  tInTitle = matchField(d, st0, 0);
                  if (!tInTitle && !wholeInTitle) continue;
                }
                let s = tInTitle ? 6 : fieldScoreTerm(d, st0);
                if (!s && synSt !== null) {
                  for (let si = 0; si < synSt.length; si++) {
                    const ss = fieldScoreTerm(d, synSt[si]) * 0.6;
                    if (ss > s) s = ss;
                    if (s >= 3.6) break;
                  }
                }
                if (!s) continue;
                const total = s + (wholeInTitle ? 6 : 0);
                if (total >= 6) supp.push({ doc: d, score: total / 2 });
              }
              if (supp.length > 1) supp.sort((a, b) => b.score - a.score || rankDoc(b.doc) - rankDoc(a.doc) || a.doc.i - b.doc.i);
              for (let i = 0; i < supp.length; i++) primary.push(supp[i]);
            }
          } else if (parts.length > 1) {
            for (const x of textSearch(text)) if (!seenDocs.has(x.doc.i) && x.score >= 6) primary.push({ doc: x.doc, score: x.score / 2 });
          }
        }
        primary.sort((a, b) => b.score - a.score);
        const docSet = new Map(primary.map((p) => [p.doc.i, p.doc.ents.get(e.idx) || 1]));
        const siblings = e.category && (e.kind === 'software' || e.kind === 'database')
          ? live.filter((x) => x !== e && x.category === e.category && (x.kind === 'software' || x.kind === 'database')).sort((a, b) => relation(e, b) - relation(e, a) || b.docs.size - a.docs.size).slice(0, 4)
          : [];
        return { mode: 'entity', q: text, center: e, corrected: r.corrected || '', primary, siblings, category: e.category ? byKey.get(norm(e.category)) : null, ...grow(e, docSet, primary) };
      }
      const primary = textSearch(text);
      const top = primary.slice(0, 40);
      const docSet = new Map(top.map((p) => [p.doc.i, Math.min(3, Math.max(1, Math.round(p.score / 3)))]));
      return { mode: 'text', q: text, center: null, corrected: '', primary, siblings: [], category: null, suggestions: primary.length ? [] : suggest(text, 5), ...grow(null, docSet, primary) };
    }
    function source(id) {
      const s = sourceById.get(id);
      if (!s) return overview();
      const primary = docs.filter((d) => d.sources.includes(id)).map((d) => ({ doc: d, score: rankDoc(d) }));
      const docSet = new Map(primary.map((p) => [p.doc.i, 1]));
      return { mode: 'source', q: '', center: null, source: s, corrected: '', primary, siblings: [], category: null, ...grow(null, docSet, primary, { ring1: 14 }) };
    }
    function overview() {
      const pick = (kinds, n) => live.filter((e) => kinds.includes(e.kind) && !e.broad).sort((a, b) => b.docs.size - a.docs.size).slice(0, n);
      const sourceNames = new Set(sources.map((s) => norm(s.name)).concat(['x-mol', 'ccl', '计算化学公社', 'sobereva 思想家公社', 'molssi']));
      const hubs = [...pick(['software', 'database', 'name'], 14).filter((x) => !sourceNames.has(x.key)).slice(0, 10), ...pick(['concept', 'topic'], 8), ...pick(['category'], 4)];
      return { mode: 'overview', q: '', center: null, corrected: '', primary: docs.map((d) => ({ doc: d, score: rankDoc(d) })), siblings: [], category: null,
        related: hubs.map((e) => ({ entity: e, score: Math.log2(1 + e.docs.size) / 10, co: e.docs.size })), second: [], extended: [] };
    }

    function dedupe(list) {
      const byTitle = new Map(), out = [];
      for (const x of list) {
        const k = norm(x.doc.title);
        const first = byTitle.get(k);
        if (first) { first.also.push(x.doc); continue; }
        const y = { ...x, also: [] }; byTitle.set(k, y); out.push(y);
      }
      return out;
    }

    return { dedupe, docs, entities: live, sources, sourceById, N, suggest, resolve, query, source, overview, relation, twins, textSearch, norm };
  }

  window.MolAstriaNet = { build, distance };
})();
