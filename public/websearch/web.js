/* 联网搜索的界面：搜索框停下来约 0.7 秒后，从访客自己的浏览器去问 OpenAlex、Wikipedia、PubChem、GitHub，
   把结果按和查询的匹配程度排在一起，画在站内结果上面的“网上最匹配”一块里；资源库已收录的标出来并能打开站内详情。
   纯逻辑在 web-core.js。开关存 molastria-web-search（'off' 是关）。没有托管服务、不要 key、不计 AI 额度。
   PubChem 认得查询是哪个化合物时，放进 MolAstriaWebSearch.compound 并发一个 molastria:compound 事件，
   站内结果那一块（search/site-results.js）拿去画“打开这个分子”，不用再问一次。
   Public API: MolAstriaWebSearch.mount(box, {catalog, detail}) → {update(query, catalogCount)} */
(() => {
  'use strict';
  const W = window.MolAstriaWeb;
  if (!W) return;
  const KEY = 'molastria-web-search';
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safe = (u) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href : '#'; } catch { return '#'; } };
  const enabled = () => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };
  const setEnabled = (on) => { try { if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, 'off'); } catch { /* this visit only */ } };
  const groups = () => window.MolAstriaTerms?.groups || [];
  // Pro supporters also get general web results through the account service (deploy/account-worker.js POST /web/search).
  const account = () => { try { const a = JSON.parse(localStorage.getItem('molastria-account') || 'null'), t = localStorage.getItem('molastria-session'); const base = String(window.MOLASTRIA_PAY?.accountApi || a?.api || '').replace(/\/+$/, ''); return a?.pro && t && base ? { base, token: t } : null; } catch { return null; } };
  let webOff = false; // the account service said web search is not set up (503) or not for this account (403): stop asking this visit
  const NAMES = { web: 'Brave', openalex: 'OpenAlex', crossref: 'Crossref', wikipedia: 'Wikipedia', 'wikipedia-zh': '中文维基', pubchem: 'PubChem', github: 'GitHub' };
  const cache = new Map();
  let openalexOut = false; // OpenAlex said the free daily budget for this IP is used up: ask Crossref for papers instead

  async function get(url, signal) {
    const ctl = new AbortController();
    const stop = () => ctl.abort();
    signal.addEventListener('abort', stop, { once: true });
    const t = setTimeout(stop, 9000);
    try {
      const r = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' }, credentials: 'omit', referrerPolicy: 'no-referrer' });
      const body = await r.text(); // always read the body (an unread response keeps the request open in Chromium)
      if (!r.ok) return { status: r.status };
      try { return { status: r.status, json: JSON.parse(body) }; } catch { return { status: 0 }; }
    } catch { return { status: signal.aborted ? -1 : 0 }; }
    finally { clearTimeout(t); signal.removeEventListener('abort', stop); }
  }

  /** Runs one search; onUpdate(results, status) is called each time a source answers. */
  async function search(query, onUpdate, signal) {
    let plan = W.plan(query, groups());
    const status = {}, results = [];
    const ask = async (source, url) => {
      status[source] = 'wait';
      let r = await get(url, signal);
      if (signal.aborted) return;
      if (source === 'openalex' && r.status === 429) { // free budget used up: papers from Crossref
        openalexOut = true; delete status.openalex;
        const [, alt] = W.urls(plan, { openalexFailed: true }).find(([s]) => s === 'crossref') || [];
        if (alt) return ask('crossref', alt);
        return;
      }
      // Not a compound name, or a structure PubChem cannot read (400): say nothing.
      if (source === 'pubchem' && (r.status === 404 || (r.status === 400 && plan.structure))) { delete status.pubchem; onUpdate(results, status, plan); return; }
      status[source] = r.json ? 'ok' : r.status === 403 || r.status === 429 ? 'busy' : 'fail';
      if (r.json) {
        results.push(...W.parse(source, r.json));
        if (source === 'wikipedia-zh' && !plan.english) {
          const en = W.bridge(r.json);
          if (en) { plan = W.withEnglish(plan, en); await Promise.all(W.urls(plan, { openalexFailed: openalexOut }).map(([s, u]) => ask(s, u))); return; }
        }
      }
      onUpdate(results, status, plan);
    };
    const askWeb = async () => {
      const acct = account();
      if (!acct || webOff || plan.structure) return;
      status.web = 'wait';
      let r;
      try {
        const res = await fetch(`${acct.base}/web/search`, { method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${acct.token}` }, body: JSON.stringify({ q: plan.raw }) });
        r = { status: res.status, json: await res.json().catch(() => null) };
      } catch { r = { status: signal.aborted ? -1 : 0 }; }
      if (signal.aborted) return;
      if (r.status === 200 && r.json) { status.web = 'ok'; results.push(...W.parse('web', r.json)); }
      else if (r.status === 503 && /开通/.test(r.json?.error?.message || '') || r.status === 403 || r.status === 401) { webOff = true; delete status.web; }
      else status.web = r.status === 429 ? 'quota' : 'fail';
      onUpdate(results, status, plan);
    };
    const first = W.urls(plan, { openalexFailed: openalexOut });
    const wait = Object.fromEntries(first.map(([s]) => [s, 'wait']));
    if (account() && !webOff && !plan.structure) wait.web = 'wait';
    onUpdate(results, wait, plan);
    await Promise.all([...first.map(([s, u]) => ask(s, u)), askWeb()]);
    return { results, status, plan };
  }

  const WHO = '查询词由你的浏览器直接发给 OpenAlex、Wikipedia、PubChem 和 GitHub，不经过本站服务器，也不计 AI 额度。外部结果按和查询的匹配程度排序，没有经过本站核对。';
  const WHO_SHAPE = '你输入的是一个分子的结构或编号，所以只问了 PubChem，没有拿去搜论文。请求由你的浏览器直接发出，不经过本站服务器。';
  /** 拿什么去问的 PubChem，也就拿什么去开分子页：原样的查询；中文经维基换来的英文名、“aspirin 红外”里的 aspirin 用改写过的。 */
  const asked = (plan) => (plan.structure || plan.compound.toLowerCase() === plan.raw.toLowerCase() ? plan.raw : plan.compound);

  function mount(box, { catalog = [], detail = null } = {}) {
    let index = null, indexedCatalog = null;
    const getIndex = () => {
      const list = typeof catalog === 'function' ? catalog() : catalog;
      if (!index || list !== indexedCatalog) {
        indexedCatalog = list;
        index = W.catalogIndex(list);
      }
      return index;
    };
    box.innerHTML = `<div class="wr-head"><h3 id="wr-h"><span class="wr-dot" aria-hidden="true"></span>网上最匹配</h3><p class="wr-status" role="status" aria-live="polite"></p><label class="wr-toggle"><input type="checkbox"> 联网搜索</label></div><ol class="wr-list"></ol><div class="wr-foot"><button type="button" class="wr-more button" hidden></button><p class="wr-links"></p><p class="wr-note"><span class="wr-who">${WHO}</span><span class="wr-pro"></span></p></div>`;
    box.setAttribute('aria-labelledby', 'wr-h');
    const $ = (s) => box.querySelector(s);
    const toggle = $('.wr-toggle input');
    const proNote = () => { $('.wr-pro').innerHTML = account() ? ' 你是 Pro 支持者，还会收到整个网页的结果（Brave Search，经本站账号服务转发，每天有次数上限）。' : ' <a href="pro/index.html">Pro 支持者</a>还会收到整个网页的结果。'; };
    proNote();
    document.addEventListener('molastria:account', proNote);
    toggle.checked = enabled();
    let ctl = null, timer = 0, current = '', shown = 0, full = false, last = { list: [], status: {}, plan: null }, whoShape = false;

    // Each piece of the status line is its own element, so i18n.js can translate it as one string.
    const statusParts = (st) => {
      const parts = Object.entries(st).filter(([, v]) => v === 'busy' || v === 'fail' || v === 'quota').map(([s, v]) => v === 'quota' ? '今天的网页搜索次数用完了' : v === 'busy' ? `${NAMES[s] || s} 暂时限流` : `${NAMES[s] || s} 连不上`);
      return Object.values(st).includes('wait') ? ['正在联网搜索…', ...parts] : parts;
    };
    function draw() {
      const { list, status, plan } = last, shape = plan?.structure;
      const limit = full ? list.length : shown;
      $('.wr-list').innerHTML = list.slice(0, limit).map((r) => `<li class="wr-item"><span class="wr-kind">${esc(r.kind)}</span><div class="wr-main"><a class="wr-title" translate="no" href="${esc(safe(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title)} <i class="ico-ext" aria-hidden="true"></i></a>${r.snippet ? `<p class="wr-snippet" translate="no">${esc(r.snippet)}</p>` : ''}<p class="wr-meta"><span class="wr-src">${esc(W.SOURCES[r.source]?.name || r.source)}</span>${r.meta ? `<span>${esc(r.meta)}</span>` : ''}${r.smiles ? `<a class="wr-here" href="${esc(W.here(asked(plan)))}">打开这个分子 <i class="ico-ext ico-right" aria-hidden="true"></i></a>` : ''}${r.catalog ? `<button type="button" class="wr-in" data-detail="${esc(r.catalog.id)}">资源库已收录</button>` : ''}</p></div></li>`).join('');
      const waiting = Object.values(status).includes('wait');
      const done = !waiting;
      const parts = [...(list.length ? [list.length === 1 ? '共 1 条' : `共 ${list.length} 条`] : done ? [shape ? 'PubChem 没有收录这个分子' : '网上也没有找到匹配的资源'] : []), ...statusParts(status)];
      $('.wr-status').innerHTML = parts.map((x) => `<span>${esc(x)}</span>`).join(' · ');
      const more = $('.wr-more');
      more.hidden = full || list.length <= shown;
      more.textContent = `再看 ${list.length - shown} 条`;
      const q = plan?.english || plan?.zh || current;
      if (plan && !!shape !== whoShape) { whoShape = !!shape; $('.wr-who').textContent = shape ? WHO_SHAPE : WHO; $('.wr-pro').hidden = whoShape; }
      $('.wr-links').innerHTML = q ? `<span>在来源看更多：</span>${(shape ? ['pubchem'] : ['openalex', 'wikipedia', 'pubchem', 'github']).map((s) => `<a href="${esc(W.SOURCES[s].home(s === 'wikipedia' && !plan?.english ? plan?.zh || q : q, s === 'wikipedia' && !plan?.english))}" target="_blank" rel="noopener noreferrer">${W.SOURCES[s].name}</a>`).join(' · ')}` : '';
      share();
    }
    /** PubChem 认出来的化合物交给站内结果那一块。rank() 会丢掉名字对不上的（tylenol → Acetaminophen），所以取原始的那一行。 */
    function share() {
      const { compound = null, plan } = last, had = api.compound;
      api.compound = compound && { ...compound, query: plan.raw, asked: asked(plan) };
      if (compound && (had?.query !== plan.raw || had.url !== compound.url)) document.dispatchEvent(new CustomEvent('molastria:compound'));
    }
    async function run(q, catalogCount) {
      ctl?.abort();
      if (!q || q.length < 2 || !enabled()) { box.hidden = !q || q.length < 2; if (!box.hidden) { $('.wr-list').innerHTML = ''; $('.wr-status').innerHTML = '<span>联网搜索已关闭</span>'; $('.wr-more').hidden = true; $('.wr-links').innerHTML = ''; } return; }
      box.hidden = false;
      // Few catalogue hits: the web list opens wider, since it is then the main answer.
      shown = catalogCount >= 5 ? 3 : 6; full = false;
      if (cache.has(q)) { last = cache.get(q); draw(); return; }
      ctl = new AbortController();
      const signal = ctl.signal;
      last = { list: [], status: {}, plan: null }; draw();
      const pack = ({ results, status, plan }) => ({ list: W.rank(results, plan, { index: getIndex() }), status: { ...status }, plan, compound: results.find((r) => r.source === 'pubchem') });
      const out = await search(q, (results, status, plan) => {
        if (signal.aborted) return;
        last = pack({ results, status, plan });
        draw();
      }, signal);
      if (signal.aborted) return;
      last = pack(out);
      // Keep a finished search for the visit, unless a source failed (then try again next time).
      if (!Object.values(out.status).some((v) => v !== 'ok')) cache.set(q, last);
      draw();
    }
    $('.wr-more').addEventListener('click', () => { full = true; draw(); });
    toggle.addEventListener('change', () => { setEnabled(toggle.checked); run(current, 0); });
    if (detail) box.addEventListener('click', (e) => { const b = e.target.closest('.wr-in'); if (b) { e.stopPropagation(); detail(b.dataset.detail); } });
    return {
      /** Called after each catalogue redraw. Waits until typing pauses (700 ms), so a word is searched once, not per key. */
      update(query, catalogCount = 0, { now = false } = {}) {
        const q = String(query || '').trim();
        if (q === current && !now) return;
        current = q;
        clearTimeout(timer);
        if (now) run(q, catalogCount); else timer = setTimeout(() => run(q, catalogCount), 700);
      },
    };
  }
  const api = window.MolAstriaWebSearch = { mount, search, compound: null };
})();
