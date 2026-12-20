(async () => {
  'use strict';
  const $ = id => document.getElementById(id);
  const en = document.documentElement.lang === 'en';
  const t = (zh, english) => en ? english : zh;
  const fmt = n => n.toLocaleString(en ? 'en-US' : 'zh-CN');
  document.title = t('化学软件图谱', 'Chemistry software atlas') + ' · OpenChemIndex · MolAstria';
  $('upstream').textContent = t('高级筛选与导出', 'Advanced filters and export');
  $('weekly').textContent = t('上游每周动态', 'Upstream weekly digest');
  const loadError = () => {
    const msg = t('未能载入本地快照。请刷新页面，或打开上方的 OpenChemIndex 原站。', 'The local snapshot could not be loaded. Reload or open OpenChemIndex above.');
    $('loading').textContent = msg;
    $('loading').hidden = false;
    window.MolAstriaWidgets?.announce(msg, { politeness: 'assertive' });
  };
  const fetchJson = async path => {
    const res = await fetch(path);
    if (!res.ok) throw new Error(String(res.status));
    return res.json();
  };

  let meta;
  try {
    meta = await fetchJson('catalog-meta.json');
  } catch {
    loadError();
    return;
  }
  if (!meta?.page1?.length || !meta?.totalRows || !Array.isArray(meta.columns)) {
    loadError();
    return;
  }

  const col = Object.fromEntries(meta.columns.map((key, i) => [key, i]));
  const I_NAME = col.name, I_URL = col.url, I_DESC = col.desc, I_ZH = col.zh,
    I_PLATFORMS = col.platforms, I_DOMAINS = col.domains, I_TOPICS = col.topics,
    I_ALIASES = col.aliases, I_LANGUAGE = col.language, I_LICENSE = col.license,
    I_STARS = col.stars, I_FLAGS = col.flags, I_CATALOGUE = col.catalogue;
  const label = item => item[en ? 2 : 1];
  const { domains, platforms, totalRows, page1 } = meta;
  const shardSize = meta.shardSize || 300;
  const searchChunkSize = meta.searchChunkSize || 3000;
  const searchChunkCount = meta.searchChunkCount || 0;
  const knownFlagBit = meta.knownFlagBit || (1 << 16);
  const terms = window.MolAstriaTerms;
  // Domain membership is a bit mask. Match bilingual category names once per query, not once per entry.
  const domainText = domains.map(item => item.join(' ').toLowerCase());
  const platformText = platforms.map(item => item.join(' ').toLowerCase());
  const modes = {
    all: t('全部工具', 'All tools'), new: t('本周新收录', 'New this week'),
    known: t('MolAstria 已收录', 'In the MolAstria catalogue')
  };
  const size = 30;
  const url = new URL(location.href);
  const q = $('query'), domain = $('domain'), platform = $('platform');
  $('subtitle').textContent = t(
    `跨平台化学软件图谱 · ${fmt(totalRows)} 个项目链接，涵盖 ${platforms.length} 个平台和 ${domains.length} 个学科。`,
    `Chemistry software atlas · ${fmt(totalRows)} project links across ${platforms.length} platforms and ${domains.length} disciplines.`
  );
  $('snapshot').href += '/tree/' + meta.revision;
  $('snapshot').textContent = t('数据快照 · ', 'Source snapshot · ') + meta.date.slice(0, 10);
  $('query-label').textContent = t('搜索软件', 'Search software');
  q.placeholder = t('名称、用途或关键词，如 PySCF、核磁', 'Name, application or keyword, e.g. PySCF or NMR');
  $('domain-label').textContent = t('学科', 'Discipline');
  $('platform-label').textContent = t('平台', 'Platform');
  $('reset').textContent = t('清除筛选', 'Clear filters');
  $('empty').textContent = t('没有匹配的项目。试试更短的关键词，或清除筛选。', 'No matching projects. Try a shorter query or clear the filters.');
  $('previous').textContent = t('上一页', 'Previous');
  $('next').textContent = t('下一页', 'Next');
  $('pages').setAttribute('aria-label', t('分页', 'Pagination'));
  const textNode = (tag, content, cls) => {
    const el = document.createElement(tag);
    el.textContent = content;
    if (cls) el.className = cls;
    return el;
  };
  function options(select, items, all) {
    select.add(new Option(all, ''));
    for (const item of items) select.add(new Option(label(item), item[0]));
    select.value = url.searchParams.get(select.id) || '';
    if (select.selectedIndex < 0) select.selectedIndex = 0;
  }
  options(domain, domains, t('全部学科', 'All disciplines'));
  options(platform, platforms, t('全部平台', 'All platforms'));
  q.value = url.searchParams.get('q') || '';
  let mode = url.searchParams.get('view');
  if (!Object.hasOwn(modes, mode)) mode = 'all';
  let page = Number(url.searchParams.get('page'));
  if (!Number.isSafeInteger(page) || page < 1) page = 1;
  let reqId = 0;
  let currentSource = { kind: 'all' };
  let currentTotal = totalRows;
  const shardCache = new Map();
  const viewCache = new Map();
  const viewLoaded = new Set();
  let facetsData = null;
  let facetsPromise = null;
  let mainSearchEngine = null;
  let searchEnginePromise = null;
  let searchWorker = null;
  let workerFailed = false;
  let workerReady = false;
  const workerPending = new Map();
  let inputTimer = 0;
  let lastAppliedKey = null;

  function cancelDebounce() {
    if (inputTimer) {
      clearTimeout(inputTimer);
      inputTimer = 0;
    }
  }

  for (const [key, value] of Object.entries(modes)) {
    const btn = textNode('button', value);
    btn.type = 'button';
    btn.dataset.view = key;
    btn.onclick = () => { cancelDebounce(); mode = key; apply(); };
    $('views').append(btn);
  }

  const langOf = row => row[I_LANGUAGE] || '';
  const licOf = row => row[I_LICENSE] || '';
  const rowSearch = (view, idx, row) => {
    let s = view.searchText[idx];
    if (s === undefined) {
      const aliases = row[I_ALIASES];
      const topics = row[I_TOPICS];
      s = row[I_NAME] || '';
      for (let i = 0; i < aliases.length; i++) s += ' ' + aliases[i];
      s += ' ' + (row[I_DESC] || '') + ' ' + (row[I_ZH] || '') + ' ' + langOf(row) + ' ' + licOf(row);
      for (let i = 0; i < topics.length; i++) s += ' ' + topics[i];
      s = s.toLowerCase();
      view.searchText[idx] = s;
    }
    return s;
  };

  function showLoading() {
    const loadingMsg = t('正在载入软件图谱…', 'Loading chemistry software atlas…');
    $('loading').textContent = loadingMsg;
    $('loading').hidden = false;
    $('previous').disabled = $('next').disabled = true;
    window.MolAstriaWidgets?.announce(loadingMsg, { politeness: 'polite' });
  }

  function loadShard(idx) {
    let promise = shardCache.get(idx);
    if (!promise) {
      const path = 'shards/p-' + String(idx).padStart(3, '0') + '.json';
      promise = fetchJson(path).catch(err => { shardCache.delete(idx); throw err; });
      shardCache.set(idx, promise);
    }
    return promise;
  }

  async function hydrateIndices(indices, id) {
    if (!indices.length) return [];
    const needed = new Set();
    for (let i = 0; i < indices.length; i++) needed.add(Math.floor(indices[i] / shardSize));
    const entries = await Promise.all([...needed].map(sIdx => loadShard(sIdx).then(shard => [sIdx, shard])));
    if (id !== reqId) return null;
    const byShard = new Map(entries);
    const out = new Array(indices.length);
    for (let i = 0; i < indices.length; i++) {
      const rowIdx = indices[i];
      out[i] = byShard.get(Math.floor(rowIdx / shardSize))[rowIdx % shardSize];
    }
    return out;
  }

  function loadView(name) {
    let promise = viewCache.get(name);
    if (!promise) {
      promise = fetchJson('views/' + name + '.json').then(rows => {
        if (!Array.isArray(rows)) throw new Error('Invalid view dataset');
        const n = rows.length;
        const platformMasks = new Int32Array(n);
        for (let i = 0; i < n; i++) {
          const ps = rows[i][I_PLATFORMS];
          let mask = 0;
          for (let j = 0; j < ps.length; j++) mask |= 1 << ps[j];
          platformMasks[i] = mask;
        }
        viewLoaded.add(name);
        return {
          rows,
          platformMasks,
          searchText: new Array(n),
          nameLower: new Array(n),
          shortName: new Array(n),
        };
      }).catch(err => {
        viewCache.delete(name);
        throw err;
      });
      viewCache.set(name, promise);
    }
    return promise;
  }

  function loadFacets() {
    if (facetsData) return Promise.resolve(facetsData);
    if (!facetsPromise) {
      facetsPromise = fetchJson('catalog-facets.json').then(data => {
        if (!Array.isArray(data)) throw new Error('Invalid facets dataset');
        facetsData = data;
        return data;
      }).catch(err => {
        facetsPromise = null;
        throw err;
      });
    }
    return facetsPromise;
  }

  function loadSearchEngine() {
    if (window.OpenChemSearchEngine) return Promise.resolve(window.OpenChemSearchEngine);
    if (!searchEnginePromise) {
      searchEnginePromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'search-engine.js';
        script.onload = () => {
          if (window.OpenChemSearchEngine) resolve(window.OpenChemSearchEngine);
          else {
            script.remove?.();
            searchEnginePromise = null;
            reject(new Error('OpenChemSearchEngine missing'));
          }
        };
        script.onerror = () => {
          script.remove?.();
          searchEnginePromise = null;
          reject(new Error('Failed to load search-engine.js'));
        };
        (document.head || document.documentElement).append(script);
      });
    }
    return searchEnginePromise;
  }

  async function ensureMainSearchEngine() {
    if (!mainSearchEngine) {
      const api = await loadSearchEngine();
      if (!mainSearchEngine) {
        mainSearchEngine = api.createSearchEngine({
          terms,
          domains,
          platforms,
          chunkCount: searchChunkCount,
          chunkSize: searchChunkSize,
          knownFlagBit,
          searchIndex: meta.searchIndex || null,
          fetchJson,
          loadFacets,
        });
      }
    }
    return mainSearchEngine;
  }

  function compileTokens(query) {
    return terms.tokens(query).map(token => {
      const match = terms.compileToken(token);
      return {
        match,
        domains: domainText.reduce((mask, s, i) => match(s) ? mask | (1 << i) : mask, 0),
        platforms: platformText.reduce((mask, s, i) => match(s) ? mask | (1 << i) : mask, 0)
      };
    });
  }

  function filterView(view, query, domainBit, platformBit) {
    const tokens = query ? compileTokens(query) : [];
    const tokenCount = tokens.length;
    const allRows = view.rows;
    const pMasks = view.platformMasks;
    const exact = [];
    const nameHit = [];
    const other = [];
    for (let i = 0; i < allRows.length; i++) {
      const r = allRows[i];
      if (domainBit && !(r[I_DOMAINS] & domainBit)) continue;
      const pMask = pMasks[i];
      if (platformBit && !(pMask & platformBit)) continue;
      if (tokenCount) {
        let text = null;
        let ok = true;
        for (let j = 0; j < tokenCount; j++) {
          const f = tokens[j];
          if ((r[I_DOMAINS] & f.domains) || (pMask & f.platforms)) continue;
          if (text === null) text = rowSearch(view, i, r);
          if (!f.match(text)) { ok = false; break; }
        }
        if (!ok) continue;
      }
      if (query) {
        let nl = view.nameLower[i];
        if (nl === undefined) {
          nl = r[I_NAME].toLowerCase();
          view.nameLower[i] = nl;
          const sep = Math.max(nl.lastIndexOf(':'), nl.lastIndexOf('/'));
          view.shortName[i] = sep < 0 ? nl : nl.slice(sep + 1);
        }
        if (view.shortName[i] === query || nl === query) exact.push(r);
        else if (nl.includes(query)) nameHit.push(r);
        else other.push(r);
      } else {
        other.push(r);
      }
    }
    return query && (exact.length || nameHit.length) ? exact.concat(nameHit, other) : other;
  }

  function ensureWorker() {
    if (workerFailed || typeof Worker !== 'function') return null;
    if (!searchWorker) {
      try {
        searchWorker = new Worker('search-worker.js');
      } catch {
        workerFailed = true;
        return null;
      }
      searchWorker.onmessage = event => {
        const msg = event.data;
        if (!msg) return;
        const pending = workerPending.get(msg.id);
        if (!pending) return;
        workerPending.delete(msg.id);
        if (msg.error) pending.reject(new Error(msg.error));
        else {
          workerReady = true;
          pending.resolve(msg);
        }
      };
      searchWorker.onerror = () => {
        workerFailed = true;
        const w = searchWorker;
        searchWorker = null;
        if (w) { try { w.terminate(); } catch { /* ignore */ } }
        for (const [key, pending] of workerPending) {
          workerPending.delete(key);
          pending.reject(new Error('Worker failed'));
        }
      };
      searchWorker.postMessage({
        type: 'init',
        domains,
        platforms,
        chunkCount: searchChunkCount,
        chunkSize: searchChunkSize,
        knownFlagBit,
        searchIndex: meta.searchIndex || null,
      });
    }
    return searchWorker;
  }

  function postWorker(w, msg) {
    if (msg.type === 'search') {
      for (const [key, pending] of workerPending) {
        workerPending.delete(key);
        pending.resolve(null);
      }
    }
    return new Promise((resolve, reject) => {
      workerPending.set(msg.id, { resolve, reject });
      w.postMessage(msg);
    });
  }

  // Keep the comparison UI and export code off the critical search path.
  const savedKey = 'molastria-oci-comparison-v1';
  let comparison, loadingComparison;
  const picks = new Map();
  async function getComparison() {
    if (!loadingComparison) {
      loadingComparison = import('./compare.js').then(({ createComparison }) => {
        comparison = createComparison({ meta, col, t, en, picks, savedKey });
        comparison.sync();
        return comparison;
      }).catch(() => {
        loadingComparison = null;
        const status = $('compare-status');
        status.hidden = false;
        status.textContent = t('对比工具未能载入，请重试。', 'Could not load the comparison tool. Try again.');
      });
    }
    return loadingComparison;
  }
  try { if (localStorage.getItem(savedKey)) getComparison(); } catch { /* private browsing */ }

  function entry(row) {
    const li = document.createElement('li'), body = document.createElement('div');
    li.className = 'entry';
    const h = document.createElement('h3'), link = textNode('a', row[I_NAME]);
    link.href = row[I_URL];
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    h.append(link);
    body.append(h);
    const desc = en ? row[I_DESC] || row[I_ZH] : row[I_ZH] || row[I_DESC];
    if (desc) body.append(textNode('p', desc));
    const metaParts = [];
    const language = langOf(row), license = licOf(row);
    if (language && language !== 'Other') metaParts.push(language);
    if (license && license !== 'Unspecified') metaParts.push(license);
    if (row[I_STARS] > 0) metaParts.push('★ ' + fmt(row[I_STARS]));
    if (row[I_FLAGS] & 1) metaParts.push(t('已归档', 'Archived'));
    if (metaParts.length) body.append(textNode('p', metaParts.join(' · '), 'meta'));
    const aside = document.createElement('aside');
    aside.append(textNode('strong', row[I_PLATFORMS].map(i => label(platforms[i])).join(' / ')));
    if (row[I_CATALOGUE]) {
      const back = textNode('a', t('查看 MolAstria 收录记录', 'View MolAstria record'));
      back.href = '../index.html?q=' + encodeURIComponent(row[I_NAME]) + '#record-' + encodeURIComponent(row[I_CATALOGUE]);
      aside.append(back);
    }
    const pick = textNode('button', t('加入对比', 'Compare'), 'pick');
    pick.type = 'button';
    pick.setAttribute('aria-pressed', 'false');
    pick.setAttribute('aria-label', t('加入对比', 'Compare') + ' · ' + row[I_NAME]);
    pick.onclick = async () => {
      const list = await getComparison();
      if (pick.isConnected) list?.toggle(row);
    };
    picks.set(pick, row);
    aside.append(pick);
    li.append(body, aside);
    return li;
  }

  function syncFilters() {
    for (const btn of $('views').children) btn.setAttribute('aria-pressed', String(btn.dataset.view === mode));
    const state = { q: q.value.trim(), domain: domain.value, platform: platform.value,
      view: mode === 'all' ? '' : mode, page: page === 1 ? '' : String(page) };
    for (const [key, value] of Object.entries(state)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    const upstream = new URL('https://felixjiashengfu.github.io/open-chem-index/');
    if (state.q) upstream.searchParams.set('q', state.q);
    if (state.domain) upstream.searchParams.set('domain', state.domain);
    if (state.platform) upstream.searchParams.set('plat', state.platform);
    if (mode === 'new') upstream.searchParams.set('preset', 'new');
    $('upstream').href = upstream.href;
    if (location.href !== url.href) {
      try { history.replaceState(history.state, '', url); } catch { /* local file preview */ }
    }
  }

  let hasRendered = false;
  let pendingAnnounce = '';
  function renderRows(slice, total) {
    currentTotal = total;
    const pages = Math.max(1, Math.ceil(total / size));
    page = Math.min(page, pages);
    picks.clear();
    $('entries').replaceChildren(...slice.map(entry));
    comparison?.sync();
    const countText = t(`${fmt(total)} 个项目链接`, `${fmt(total)} project ${total === 1 ? 'link' : 'links'}`);
    $('count').textContent = countText;
    $('empty').hidden = total !== 0;
    $('pages').hidden = pages === 1;
    $('page').textContent = fmt(page) + ' / ' + fmt(pages);
    $('previous').disabled = page === 1;
    $('next').disabled = page === pages;
    syncFilters();
    $('browser').hidden = false;
    $('loading').hidden = true;
    const reason = pendingAnnounce;
    pendingAnnounce = '';
    if (hasRendered) {
      if (reason === 'page') {
        const pageMsg = t(`第 ${fmt(page)} / ${fmt(pages)} 页，共 ${countText}`, `Page ${fmt(page)} of ${fmt(pages)}, ${countText}`);
        window.MolAstriaWidgets?.announce(pageMsg, { politeness: 'polite' });
      } else {
        const filterMsg = total === 0
          ? ($('empty').textContent.trim() || countText)
          : (pages > 1 ? t(`${countText}，第 ${fmt(page)} / ${fmt(pages)} 页`, `${countText}, page ${fmt(page)} of ${fmt(pages)}`) : countText);
        window.MolAstriaWidgets?.announce(filterMsg, { politeness: 'polite', debounce: reason === 'input' ? 300 : 0, key: 'oci-filter' });
      }
    }
    hasRendered = true;
  }

  async function showPage(id = ++reqId) {
    if (currentSource.kind === 'rows') {
      const rows = currentSource.rows;
      const pages = Math.max(1, Math.ceil(rows.length / size));
      page = Math.min(page, pages);
      const start = (page - 1) * size;
      renderRows(rows.slice(start, start + size), rows.length);
      return true;
    }
    if (currentSource.kind === 'indices') {
      const indices = currentSource.indices;
      const pages = Math.max(1, Math.ceil(indices.length / size));
      page = Math.min(page, pages);
      const start = (page - 1) * size;
      try {
        const rows = await hydrateIndices(indices.slice(start, start + size), id);
        if (rows === null || id !== reqId) return false;
        renderRows(rows, indices.length);
        return true;
      } catch {
        if (id === reqId) loadError();
        return false;
      }
    }
    if (currentSource.kind === 'worker') {
      const w = ensureWorker();
      if (!w) {
        lastAppliedKey = null;
        await apply(false);
        return true;
      }
      try {
        const res = await postWorker(w, { type: 'page', id, page, size });
        if (!res || id !== reqId) return false;
        page = res.page;
        const rows = await hydrateIndices(res.indices, id);
        if (rows === null || id !== reqId) return false;
        renderRows(rows, res.total);
        return true;
      } catch {
        if (id === reqId) loadError();
        return false;
      }
    }
    const pages = Math.max(1, Math.ceil(totalRows / size));
    page = Math.min(page, pages);
    if (page === 1) {
      renderRows(page1.slice(0, size), totalRows);
      return true;
    }
    const start = (page - 1) * size;
    const shardIdx = Math.floor(start / shardSize);
    const offset = start % shardSize;
    try {
      const shard = await loadShard(shardIdx);
      if (id !== reqId) return false;
      let slice = shard.slice(offset, offset + size);
      if (slice.length < size && start + slice.length < totalRows) {
        const nextShard = await loadShard(shardIdx + 1);
        if (id !== reqId) return false;
        slice = slice.concat(nextShard.slice(0, size - slice.length));
      }
      renderRows(slice, totalRows);
      return true;
    } catch {
      if (id === reqId) loadError();
      return false;
    }
  }

  async function apply(resetPage = true) {
    const query = q.value.trim().toLowerCase();
    const stateKey = `${query}\0${domain.value}\0${platform.value}\0${mode}`;
    if (stateKey === lastAppliedKey) {
      if (resetPage && page !== 1) {
        page = 1;
        await showPage(++reqId);
      }
      return;
    }
    // A return to the last rendered filter must also invalidate this pending request.
    lastAppliedKey = null;
    if (resetPage) page = 1;
    const id = ++reqId;
    syncFilters();
    if (!query && !domain.value && !platform.value && mode === 'all') {
      currentSource = { kind: 'all' };
      const ok = await showPage(id);
      if (ok && id === reqId) lastAppliedKey = stateKey;
      return;
    }
    const domainIdx = domains.findIndex(item => item[0] === domain.value);
    const platformIdx = platforms.findIndex(item => item[0] === platform.value);
    const domainBit = domainIdx < 0 ? 0 : (1 << domainIdx);
    const platformBit = platformIdx < 0 ? 0 : (1 << platformIdx);

    if (mode === 'known' || mode === 'new') {
      if (!viewLoaded.has(mode)) showLoading();
      let view;
      try {
        view = await loadView(mode);
      } catch {
        if (id === reqId) loadError();
        return;
      }
      if (id !== reqId) return;
      currentSource = { kind: 'rows', rows: filterView(view, query, domainBit, platformBit) };
      const ok = await showPage(id);
      if (ok && id === reqId) lastAppliedKey = stateKey;
      return;
    }

    if (!query) {
      if (!facetsData) showLoading();
      let facets;
      try {
        facets = await loadFacets();
      } catch {
        if (id === reqId) loadError();
        return;
      }
      if (id !== reqId) return;
      const matched = [];
      for (let i = 0; i < facets.length; i++) {
        const f = facets[i];
        if (domainBit && !(f[0] & domainBit)) continue;
        if (platformBit && !(f[1] & platformBit)) continue;
        matched.push(i);
      }
      currentSource = { kind: 'indices', indices: matched };
      const ok = await showPage(id);
      if (ok && id === reqId) lastAppliedKey = stateKey;
      return;
    }

    const w = ensureWorker();
    if (w) {
      if (!workerReady) showLoading();
      try {
        const res = await postWorker(w, {
          type: 'search',
          id,
          query,
          domainBit,
          platformBit,
          mode,
          page,
          size,
        });
        if (!res || id !== reqId) return;
        page = res.page;
        currentSource = { kind: 'worker', total: res.total };
        const rows = await hydrateIndices(res.indices, id);
        if (rows === null || id !== reqId) return;
        renderRows(rows, res.total);
        if (id === reqId) lastAppliedKey = stateKey;
        return;
      } catch (err) {
        if (id !== reqId) return;
        if (!workerFailed) {
          loadError();
          return;
        }
      }
    }

    if (!mainSearchEngine || !mainSearchEngine.isCachedFor(query)) showLoading();
    let indices;
    try {
      const engine = await ensureMainSearchEngine();
      if (id !== reqId) return;
      indices = await engine.search({ query, domainBit, platformBit, mode });
    } catch {
      if (id === reqId) loadError();
      return;
    }
    if (id !== reqId) return;
    currentSource = {
      kind: 'indices',
      indices,
    };
    const ok = await showPage(id);
    if (ok && id === reqId) lastAppliedKey = stateKey;
  }

  $('filters').onsubmit = event => { event.preventDefault(); cancelDebounce(); apply(); };
  q.oninput = () => {
    cancelDebounce();
    inputTimer = setTimeout(() => {
      inputTimer = 0;
      pendingAnnounce = 'input';
      apply();
    }, 150);
  };
  domain.onchange = platform.onchange = () => { cancelDebounce(); pendingAnnounce = 'filter'; apply(); };
  $('reset').onclick = () => { cancelDebounce(); q.value = domain.value = platform.value = ''; mode = 'all'; pendingAnnounce = 'filter'; apply(); q.focus(); };
  for (const [id, step] of [['previous', -1], ['next', 1]]) {
    $(id).onclick = async () => {
      const pages = Math.max(1, Math.ceil(currentTotal / size));
      const previousPage = page, request = ++reqId;
      page = Math.max(1, Math.min(pages, page + step));
      pendingAnnounce = 'page';
      $('previous').disabled = $('next').disabled = true;
      const ok = await showPage(request);
      if (request !== reqId) return;
      if (ok) $('count').scrollIntoView({ block: 'center' });
      else {
        // Keep the last successful page usable after a temporary shard failure.
        page = previousPage;
        pendingAnnounce = '';
        $('previous').disabled = page === 1;
        $('next').disabled = page === pages;
      }
    };
  }
  await apply(false);
})();
