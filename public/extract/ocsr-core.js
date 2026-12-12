/* 文献信息抽取的“结构识别”一步：把图里每个结构的框裁下来交给站长电脑上的识别模型（账号服务 /uma/jobs，
   任务 ocsr），再决定每个分子用谁的答案；DECIMER 还能整页找结构（任务 docseg）。这里是纯逻辑，没有 DOM，
   tools/ocsr-test.mjs 测。两个识别模型都在站长电脑上作为库调用，这个仓库里没有它们的代码：
     MolNexTR（Chen 等，J. Cheminform. 16, 141 (2024)；github.com/CYF2000127/MolNexTR，Apache-2.0；THIRD-PARTY-molnextr.md）
     DECIMER（Rajan 等，Nat. Commun. 14, 5045 (2023)；github.com/Kohulan/DECIMER-Image_Transformer 和
       DECIMER-Image-Segmentation，MIT，模型 CC BY 4.0；tools/uma-server/THIRD-PARTY-decimer.md）
   LIMITS 和 deploy/account-worker.js 的 OCSR、tools/uma-server/ocsr_backend.py 的常量是同一组数；PAGE 和
   account-worker.js 的 DOCSEG、decimer_backend.py 的常量也是；ocsr-test 核对三处。 */
(function (root) {
  'use strict';

  const MODEL = 'molnextr', JOB = 'ocsr', PAGE_JOB = 'docseg';
  const LIMITS = { maxImages: 8, maxBytes: 150000, maxTotal: 400000, maxSide: 2000, minSide: 16 };
  const COST = 1; // 每张图用掉一次今天的在线计算次数（账号服务 UMA_COST.ocsr）
  // 整页（DECIMER Segmentation）：一张图最多 maxBytes，边长 minSide–maxSide，最多读 maxSegments 个结构，一页 4 次
  const PAGE = { maxBytes: 400000, maxSide: 4000, minSide: 64, maxSegments: 24 };
  const PAGE_COST = 4;
  const PAGE_SIDE = 2400; // 浏览器送整页时最长边；PDF 那一页已经按这个大小渲染
  // 两个识别模型。hand：有手写结构的模型；page：能整页找结构。名字两种语言一样。
  const ENGINES = {
    molnextr: { id: 'molnextr', name: 'MolNexTR', hand: false, page: false, url: 'https://github.com/CYF2000127/MolNexTR' },
    decimer: { id: 'decimer', name: 'DECIMER', hand: true, page: true, url: 'https://decimer.ai' }
  };
  const engineName = (id) => ENGINES[id]?.name || String(id || '');
  /** The engines a health answer of the account service says are ready, DECIMER first (it also reads pages). */
  function readyEngines(health) {
    if (!health?.online || !health.models) return [];
    return ['decimer', 'molnextr'].filter((id) => health.models[id]?.ready && (health.models[id].jobs || ['ocsr']).includes(JOB));
  }
  /** The engine to use: the visitor's choice when it is ready, else the first ready one, else null. */
  function pickEngine(health, wanted) {
    const ready = readyEngines(health);
    return ready.includes(wanted) ? wanted : ready[0] || null;
  }
  const pageReady = (health) => !!(health?.online && health.models?.decimer?.ready && (health.models.decimer.jobs || []).includes(PAGE_JOB));
  const CROP_SIDE = 1024; // 裁下来的图最长边；MolNexTR 自己会缩到 384 × 384
  // MolNexTR 的置信度是每个原子和键的分数的几何平均，没有在文献图上校准成“对的概率”。这两个阈值是经验值。
  const HIGH = 0.85, MID = 0.5;

  const DUMMY = /\[\d*\*(?::\d+)?\]|\*/;
  const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

  /**
   * A model's box → {x, y, w, h} as fractions of the image it saw, or null. Accepts [x0, y0, x1, y1] or {x, y, w, h};
   * numbers in 0–1 or in thousandths (0–1000, what the prompt asks for). Corners in either order.
   */
  function normBox(b) {
    let x0, y0, x1, y1;
    if (Array.isArray(b) && b.length === 4) [x0, y0, x1, y1] = b.map(num);
    else if (b && typeof b === 'object') { x0 = num(b.x); y0 = num(b.y); x1 = x0 + num(b.w); y1 = y0 + num(b.h); }
    else return null;
    const v = [x0, y0, x1, y1];
    if (!v.every(Number.isFinite) || v.some((t) => t < 0)) return null;
    const scale = Math.max(...v) > 1.5 ? 1000 : 1;
    if (Math.max(...v) > scale * 1.02) return null;
    const c = (t) => Math.min(1, Math.max(0, t / scale));
    const x = Math.min(c(x0), c(x1)), y = Math.min(c(y0), c(y1));
    const w = Math.abs(c(x1) - c(x0)), h = Math.abs(c(y1) - c(y0));
    const r6 = (t) => Math.round(t * 1e6) / 1e6;
    return w >= 0.01 && h >= 0.01 ? { x: r6(x), y: r6(y), w: r6(w), h: r6(h) } : null;
  }

  /** A little room around the drawing (models draw their boxes tight), kept inside the image. */
  function padBox(b, pad = 0.15) {
    const px = b.w * pad + 0.005, py = b.h * pad + 0.005;
    const x = Math.max(0, b.x - px), y = Math.max(0, b.y - py);
    return { x, y, w: Math.min(1, b.x + b.w + px) - x, h: Math.min(1, b.y + b.h + py) - y };
  }

  /**
   * The pixel rectangle on the full source image for a box drawn on the figure the model saw (the whole source, or the
   * crop the visitor boxed, both as fractions).
   */
  function toPixels(box, crop, W, H) {
    const c = crop || { x: 0, y: 0, w: 1, h: 1 };
    const sx = Math.round((c.x + box.x * c.w) * W), sy = Math.round((c.y + box.y * c.h) * H);
    return { sx, sy, sw: Math.max(1, Math.round(box.w * c.w * W)), sh: Math.max(1, Math.round(box.h * c.h * H)) };
  }

  /** The output size of a crop: longest side at most max, never upscaled; null when a side ends up under minSide. */
  function fitSize(w, h, max = CROP_SIDE) {
    const k = Math.min(1, max / Math.max(w, h));
    const out = { w: Math.round(w * k), h: Math.round(h * k), k };
    return out.w >= LIMITS.minSide && out.h >= LIMITS.minSide ? out : null;
  }

  const b64Bytes = (s) => Math.floor(s.length * 3 / 4) - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0);

  /** A canvas data URL → the bare base64 the service takes ({format, b64, bytes}), or null for anything but PNG / JPEG. */
  function fromDataUrl(url) {
    const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(url || ''));
    return m ? { format: m[1], b64: m[2], bytes: b64Bytes(m[2]) } : null;
  }

  // 报错带两种语言：message 是中文，en 是英文（页面整页 translate="no"，i18n.js 不会翻译它）
  const err = (zh, en, code) => Object.assign(new Error(zh), { en, code });

  /** The request body for one job; throws when the images break a limit (the service would refuse them anyway).
   *  engine: 'molnextr' (default) or 'decimer'; opts.handDrawn asks DECIMER for its hand-drawn model. */
  function body(images, engine = MODEL, opts = {}) {
    if (!ENGINES[engine]) throw err('没有这个识别模型', 'No such recognition model', 'engine');
    if (!Array.isArray(images) || !images.length) throw err('没有要识别的结构图', 'No structure images to read', 'none');
    if (images.length > LIMITS.maxImages) throw err(`一次最多识别 ${LIMITS.maxImages} 个结构`, `At most ${LIMITS.maxImages} structures in one job`, 'many');
    let total = 0;
    for (const b of images) {
      if (typeof b !== 'string' || !/^(?:iVBORw0KGgo|\/9j\/)[A-Za-z0-9+/]*={0,2}$/.test(b) || b.length % 4) throw err('结构图只能是 PNG 或 JPEG', 'Structure images must be PNG or JPEG', 'format');
      const n = b64Bytes(b);
      if (n > LIMITS.maxBytes) throw err(`一张结构图最多 ${LIMITS.maxBytes} 字节`, `A structure image may be at most ${LIMITS.maxBytes} bytes`, 'big');
      total += n;
    }
    if (total > LIMITS.maxTotal) throw err(`一次的结构图合起来最多 ${LIMITS.maxTotal} 字节`, `The structure images of one job may be at most ${LIMITS.maxTotal} bytes together`, 'total');
    const params = { images };
    if (opts.handDrawn) {
      if (!ENGINES[engine].hand) throw err(`${engineName(engine)} 没有手写结构的模型`, `${engineName(engine)} has no model for hand-drawn structures`, 'hand');
      params.hand_drawn = true;
    }
    return { model: engine, job: JOB, params };
  }

  /** The request body for a whole page (DECIMER Segmentation); throws when the page breaks a limit. */
  function pageBody(b64) {
    if (typeof b64 !== 'string' || !/^(?:iVBORw0KGgo|\/9j\/)[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4) throw err('整页只能是 PNG 或 JPEG', 'The page must be PNG or JPEG', 'format');
    if (b64Bytes(b64) > PAGE.maxBytes) throw err(`整页图片最多 ${PAGE.maxBytes} 字节`, `The page image may be at most ${PAGE.maxBytes} bytes`, 'big');
    return { model: 'decimer', job: PAGE_JOB, params: { page: b64 } };
  }
  /** The output size of a page: longest side at most PAGE_SIDE, never upscaled; null when a side is under PAGE.minSide. */
  function pageSize(w, h, max = PAGE_SIDE) {
    const k = Math.min(1, max / Math.max(w, h));
    const out = { w: Math.round(w * k), h: Math.round(h * k), k };
    return out.w >= PAGE.minSide && out.h >= PAGE.minSide ? out : null;
  }
  /**
   * DECIMER reads the label “Ar” (and other two-letter R labels it has not learnt) as astatine, [At]. Astatine does not
   * turn up in papers, so on DECIMER's answers every [At] becomes an R group, [*:0], the way the rest of the page
   * writes them; the formula, which counted At, is dropped. Other engines' items come back unchanged.
   */
  const AT = /\[(?:\d+)?At(?:H\d?)?(?:[+-]\d*)?(?::\d+)?\]/g;
  function cleanItem(item, engine = MODEL) {
    if (engine !== 'decimer' || !item || !item.ok) return item;
    const fix = (s) => (typeof s === 'string' ? s.replace(AT, '[*:0]') : s);
    const n = ((item.canonical || item.smiles || '').match(AT) || []).length;
    if (!n) return item;
    return { ...item, smiles: fix(item.smiles), canonical: fix(item.canonical), formula: '', r_groups: (Number(item.r_groups) || 0) + n, at_fixed: n };
  }
  /** On a whole page, answers under this confidence are mostly text or arrows taken for a structure: kept aside. */
  const PAGE_MIN = 0.7;
  /**
   * A docseg result → standalone molecules for the table, in reading order, each with its box on the page that was
   * sent (fractions) mapped back onto the full source when the visitor had boxed a part (crop). Items DECIMER could
   * not read stay out of the table and are counted; answers under min confidence go to low (shown on request). Returns
   * {mols, low, failed, found, read, dropped}.
   */
  function pageMolecules(result, crop, min = PAGE_MIN) {
    const c = crop || { x: 0, y: 0, w: 1, h: 1 };
    const mols = [], low = [];
    let failed = 0;
    for (const raw of result?.items || []) {
      const it = cleanItem(raw, 'decimer');
      const b = it && normBox(it.box);
      if (!it?.ok || it.valid === false || !(it.canonical || it.smiles)) { failed++; continue; }
      const box = b ? { x: c.x + b.x * c.w, y: c.y + b.y * c.h, w: b.w * c.w, h: b.h * c.h } : null;
      const m = { label: '', smiles: '', name: '', role: 'other', ...(box ? { box: [box.x, box.y, box.x + box.w, box.y + box.h].map((t) => Math.round(t * 1e5) / 1e5), page: true } : {}) };
      apply(m, { source: 'decimer', smiles: String(it.canonical || it.smiles), alt: '', disagree: false, confidence: Number.isFinite(it.confidence) ? it.confidence : null, reason: 'page' }, it, 'decimer');
      if (it.at_fixed) m.ocsr.rlabels = it.at_fixed;
      (Number.isFinite(it.confidence) && it.confidence < min ? low : mols).push(m);
    }
    return { mols, low, failed, found: Number(result?.n_found) || mols.length + low.length + failed, read: (result?.items || []).length, dropped: Number(result?.n_dropped) || 0 };
  }
  /** The Workbench opened on one molecule (it builds 3D coordinates from ?smiles= and can pass them on to the Code Desk). */
  const workbenchUrl = (smiles, base = '../workbench/') => `${base}?smiles=${encodeURIComponent(String(smiles || '').trim().slice(0, 400))}`;

  /**
   * The English line for an error of the account service's /uma/* on the site path, which sends only the Chinese
   * message (only /v1 adds English). Known messages of deploy/account-worker.js are matched; anything else falls back
   * on the HTTP status, with the Chinese text kept in brackets so nothing is lost.
   */
  function errorEn(status, zh) {
    const t = String(zh || '');
    const more = (s) => s.includes('Pro 支持者') ? '; Pro supporters get more' : s.includes('登录免费账号') ? '; sign in to a free account for more' : '';
    let m;
    if ((m = /^今天还剩 (\d+) 次，这项计算要用 (\d+) 次（每天 (\d+) 次([^）]*)）/.exec(t)))
      return `${m[1]} uses left today and this calculation needs ${m[2]} (${m[3]} a day${more(m[4])}); choose a cheaper calculation or come back tomorrow`;
    if ((m = /次数已用完（每天 (\d+) 次([^）]*)）/.exec(t))) return `Today's ${t.includes('MACE') ? 'MACE' : 'online model'} uses are used up (${m[1]} a day${more(m[2])}); come back tomorrow`;
    if (t.includes('GPU 现在离线')) return "The site owner's GPU is offline right now, try again later";
    if (t.includes('已经有一个任务在排队或计算')) return 'You already have a job queued or running; wait for it to finish before submitting the next one';
    if ((m = /^计算服务：([\s\S]*)$/.exec(t))) return `Calculation service: ${m[1]}`;
    if (t.includes('计算服务暂时不可用')) return 'The calculation service is not available right now';
    if (t.includes('请求内容过大')) return 'Request too large';
    if (t.includes('查询太频繁') || t.includes('请求太频繁')) return 'Too many requests, try again later';
    if (t.includes('没有找到这个任务')) return 'No such job (finished jobs are kept for an hour)';
    if (t.includes('账号服务出错')) return 'The account service had an error, try again later';
    if (t && !/[\u4e00-\u9fff]/.test(t)) return t; // already English (e.g. "HTTP 502")
    const base = status === 429 ? 'Too many requests or today\'s uses are used up'
      : status === 503 ? "The site owner's computer is not available right now"
      : status === 413 ? 'Request too large'
      : status === 401 || status === 403 ? 'The account service refused the request; sign in again'
      : `The account service refused the request (HTTP ${status || '?'})`;
    return t ? `${base} (${t})` : base;
  }

  /**
   * Pick the crops of one job within the size limits. crop(target, maxBytes, side) gives the bare base64 of that
   * target's crop no larger than maxBytes with its longest side at most side, or null. A crop that does not fit what
   * is left of maxTotal is tried again smaller (half the side) before it is dropped; every drop is counted, so the
   * page can say how many boxed structures were not checked. Returns {sent, images, dropped}.
   */
  function pack(list, crop) {
    const sent = [], images = [];
    let total = 0, dropped = 0;
    for (const t of list) {
      const room = Math.min(LIMITS.maxBytes, LIMITS.maxTotal - total);
      let b64 = null;
      for (const side of [CROP_SIDE, CROP_SIDE / 2, CROP_SIDE / 4]) {
        if (room < 1) break;
        b64 = crop(t, room, side);
        if (b64 && b64Bytes(b64) <= room) break;
        b64 = null;
      }
      if (!b64) { dropped++; continue; }
      total += b64Bytes(b64);
      sent.push(t); images.push(b64);
    }
    return { sent, images, dropped };
  }
  const cost = (n) => n * COST;

  const boxKey = (b) => [b.x, b.y, b.w, b.h].map((t) => Math.round(t * 200)).join(',');

  /**
   * The structures worth sending: every molecule of the result (reactants, products, standalone) whose model gave a
   * usable box. Molecules with the same box share one crop. Template structures with R groups are sent too (MolNexTR
   * reads R as *), but their answer is only a cross-check. Returns {targets: [{box, mols}], skipped}.
   */
  function targets(result, max = LIMITS.maxImages) {
    const byKey = new Map();
    const all = [...(result?.reactions || []).flatMap((r) => [...r.reactants, ...r.products]), ...(result?.molecules || [])];
    for (const m of all) {
      const b = m && normBox(m.box);
      if (!b) continue;
      const k = boxKey(b);
      if (!byKey.has(k)) byKey.set(k, { box: b, mols: [] });
      byKey.get(k).mols.push(m);
    }
    // the template's reactants share their boxes with every enumerated row; one crop each is enough
    const list = [...byKey.values()];
    return { targets: list.slice(0, max), skipped: Math.max(0, list.length - max) };
  }

  /**
   * Which answer a molecule keeps. vision: the SMILES the vision model wrote (may be ""); item: the recogniser's item
   * for its crop; same(a, b) says whether two SMILES are the same molecule (RDKit canonical forms in the page); engine:
   * which recogniser read it ('molnextr' or 'decimer'), the source of its answers.
   *   - the recogniser failed or wrote something RDKit cannot read → the vision answer, nothing else.
   *   - the vision answer has R groups ([*:n])                     → it stays (the R names matter); the recogniser only cross-checks.
   *   - both agree                                                 → "both".
   *   - the recogniser at least HIGH                               → the recogniser, the vision answer kept as the alternative.
   *   - no vision answer and the recogniser at least MID           → the recogniser.
   *   - otherwise                                                  → the vision answer, the recogniser's kept as the alternative.
   * MolNexTR scores atoms and bonds, DECIMER the tokens of its SMILES; both are geometric means and neither is
   * calibrated as a chance of being right, so the same two thresholds serve both.
   * @returns {{source:'vision'|'molnextr'|'decimer'|'both', smiles:string, alt:string, disagree:boolean, confidence:number|null, reason:string}}
   */
  function decide(vision, item, same = (a, b) => a === b, engine = MODEL) {
    const v = String(vision || '').trim();
    const keep = (reason, extra = {}) => ({ source: 'vision', smiles: v, alt: '', disagree: false, confidence: null, reason, ...extra });
    if (!item || !item.ok || item.valid === false || !(item.canonical || item.smiles)) return keep('failed', { error: String(item?.error || '') });
    const o = String(item.canonical || item.smiles);
    const conf = Number.isFinite(item.confidence) ? item.confidence : null;
    let agree = false;
    try { agree = !!v && !!same(v, o); } catch { agree = false; }
    if (agree) return { source: 'both', smiles: v, alt: '', disagree: false, confidence: conf, reason: 'agree' };
    if (v && DUMMY.test(v)) return keep('rgroups', { alt: o, disagree: !DUMMY.test(o), confidence: conf });
    if (conf != null && conf >= HIGH) return { source: engine, smiles: o, alt: v, disagree: !!v, confidence: conf, reason: 'high' };
    if (!v && conf != null && conf >= MID) return { source: engine, smiles: o, alt: '', disagree: false, confidence: conf, reason: 'fill' };
    return keep(conf == null ? 'unscored' : 'low', { alt: o, disagree: !!v, confidence: conf });
  }

  /** Write a decision onto a molecule: smiles, source and what the recogniser read (kept for the swap button and the export). */
  function apply(m, d, item, engine = MODEL) {
    m.smiles = d.smiles;
    m.source = d.source;
    m.ocsr = { engine, smiles: item?.ok ? String(item.canonical || item.smiles || '') : '', confidence: d.confidence, min: Number.isFinite(item?.min_confidence) ? item.min_confidence : null, alt: d.alt, disagree: d.disagree, reason: d.reason, ...(d.error ? { error: d.error } : {}) };
    return m;
  }

  /** The swap button: the other answer becomes the molecule's SMILES. */
  function swap(m) {
    const o = m.ocsr;
    if (!o || !o.alt) return m;
    const was = m.smiles;
    m.smiles = o.alt;
    o.alt = was;
    m.source = m.source === 'vision' ? o.engine || MODEL : 'vision';
    return m;
  }

  /** Counts for the note under the table: both, vision, disagree, failed, and one count per recogniser (molnextr, decimer). */
  function tally(mols) {
    const t = { both: 0, molnextr: 0, decimer: 0, vision: 0, disagree: 0, failed: 0 };
    for (const m of mols) {
      if (!m.ocsr) continue;
      t[m.source] = (t[m.source] || 0) + 1;
      if (m.ocsr.disagree) t.disagree++;
      if (m.ocsr.reason === 'failed') t.failed++;
    }
    return t;
  }

  const SOURCE = {
    vision: ['视觉模型', 'Vision model'],
    molnextr: ['MolNexTR', 'MolNexTR'],
    decimer: ['DECIMER', 'DECIMER'],
    both: ['两者一致', 'Both agree'],
    manual: ['手改', 'Edited'],
    pubchem: ['PubChem', 'PubChem'],
    rule: ['规则代入', 'By rule']
  };
  const sourceText = (s, en) => (SOURCE[s] ? SOURCE[s][en ? 1 : 0] : '');

  const API = { MODEL, JOB, PAGE_JOB, LIMITS, COST, PAGE, PAGE_COST, PAGE_SIDE, ENGINES, CROP_SIDE, HIGH, MID, engineName, readyEngines, pickEngine, pageReady, normBox, padBox, toPixels, fitSize, b64Bytes, fromDataUrl, body, pageBody, pageSize, pageMolecules, cleanItem, PAGE_MIN, workbenchUrl, errorEn, pack, cost, targets, decide, apply, swap, tally, SOURCE, sourceText };
  root.MolAstriaOCSR = API;
})(typeof window !== 'undefined' ? window : globalThis);
