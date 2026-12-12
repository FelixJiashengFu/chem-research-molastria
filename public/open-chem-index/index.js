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
  let currentMatches = null;
  let currentTotal = totalRows;
  const shardCache = new Map();
  let searchData = null;
  let searchPromise = null;
  let searchText = null;
  let nameLower = null;
  let shortName = null;
  let platformMasks = null;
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

  const langOf = row => {
    const v = row[I_LANGUAGE];
    return typeof v === 'number' ? (searchData.languages[v] || '') : (v || '');
  };
  const licOf = row => {
    const v = row[I_LICENSE];
    return typeof v === 'number' ? (searchData.licenses[v] || '') : (v || '');
  };
  const rowSearch = (idx, row) => {
    let s = searchText[idx];
    if (s === undefined) {
      const aliases = row[I_ALIASES];
      const topics = row[I_TOPICS];
      s = row[I_NAME] || '';
      for (let i = 0; i < aliases.length; i++) s += ' ' + aliases[i];
      s += ' ' + (row[I_DESC] || '') + ' ' + (row[I_ZH] || '') + ' ' + langOf(row) + ' ' + licOf(row);
      for (let i = 0; i < topics.length; i++) s += ' ' + topics[i];
      s = s.toLowerCase();
      searchText[idx] = s;
    }
    return s;
  };

  function loadShard(idx) {
    let promise = shardCache.get(idx);
    if (!promise) {
      const path = 'shards/p-' + String(idx).padStart(3, '0') + '.json';
      promise = fetchJson(path).catch(err => { shardCache.delete(idx); throw err; });
      shardCache.set(idx, promise);
    }
    return promise;
  }

  function loadSearch() {
    if (searchData) return Promise.resolve(searchData);
    if (!searchPromise) {
      searchPromise = fetchJson('catalog-search.json').then(data => {
        if (!Array.isArray(data?.rows)) throw new Error('Invalid search dataset');
        searchData = data;
        const n = data.rows.length;
        searchText = new Array(n);
        nameLower = new Array(n);
        shortName = new Array(n);
        platformMasks = new Int32Array(n);
        for (let i = 0; i < n; i++) {
          const ps = data.rows[i][I_PLATFORMS];
          let mask = 0;
          for (let j = 0; j < ps.length; j++) mask |= 1 << ps[j];
          platformMasks[i] = mask;
        }
        return data;
      }).catch(err => {
        searchPromise = null;
        throw err;
      });
    }
    return searchPromise;
  }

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
    $('entries').replaceChildren(...slice.map(entry));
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
    if (currentMatches !== null) {
      const pages = Math.max(1, Math.ceil(currentMatches.length / size));
      page = Math.min(page, pages);
      const start = (page - 1) * size;
      renderRows(currentMatches.slice(start, start + size), currentMatches.length);
      return true;
    }
    const pages = Math.max(1, Math.ceil(totalRows / size));
    page = Math.min(page, pages);
    if (page === 1) {
      renderRows(page1.slice(0, size), totalRows);
      return true;
    }
    const start = (page - 1) * size;
    if (searchData) {
      renderRows(searchData.rows.slice(start, start + size), totalRows);
      return true;
    }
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
      currentMatches = null;
      const ok = await showPage(id);
      if (ok && id === reqId) lastAppliedKey = stateKey;
      return;
    }
    if (!searchData) {
      const loadingMsg = t('正在载入软件图谱…', 'Loading chemistry software atlas…');
      $('loading').textContent = loadingMsg;
      $('loading').hidden = false;
      $('previous').disabled = $('next').disabled = true;
      window.MolAstriaWidgets?.announce(loadingMsg, { politeness: 'polite' });
    }
    let data;
    try {
      data = await loadSearch();
    } catch {
      if (id === reqId) loadError();
      return;
    }
    if (id !== reqId) return;
    const domainIdx = domains.findIndex(item => item[0] === domain.value);
    const platformIdx = platforms.findIndex(item => item[0] === platform.value);
    const domainBit = domainIdx < 0 ? 0 : (1 << domainIdx);
    const platformBit = platformIdx < 0 ? 0 : (1 << platformIdx);
    const tokens = terms.tokens(query).map(token => {
      const match = terms.compileToken(token);
      return {
        match,
        domains: domainText.reduce((mask, s, i) => match(s) ? mask | (1 << i) : mask, 0),
        platforms: platformText.reduce((mask, s, i) => match(s) ? mask | (1 << i) : mask, 0)
      };
    });
    const tokenCount = tokens.length;
    const allRows = data.rows;
    const exact = [];
    const nameHit = [];
    const other = [];
    for (let i = 0; i < allRows.length; i++) {
      const r = allRows[i];
      if (mode === 'known' && !r[I_CATALOGUE]) continue;
      if (mode === 'new' && !(r[I_FLAGS] & 2)) continue;
      if (domainBit && !(r[I_DOMAINS] & domainBit)) continue;
      const pMask = platformMasks[i];
      if (platformBit && !(pMask & platformBit)) continue;
      if (tokenCount) {
        let text = null;
        let ok = true;
        for (let j = 0; j < tokenCount; j++) {
          const f = tokens[j];
          if ((r[I_DOMAINS] & f.domains) || (pMask & f.platforms)) continue;
          if (text === null) text = rowSearch(i, r);
          if (!f.match(text)) { ok = false; break; }
        }
        if (!ok) continue;
      }
      if (query) {
        let nl = nameLower[i];
        if (nl === undefined) {
          nl = r[I_NAME].toLowerCase();
          nameLower[i] = nl;
          const sep = Math.max(nl.lastIndexOf(':'), nl.lastIndexOf('/'));
          shortName[i] = sep < 0 ? nl : nl.slice(sep + 1);
        }
        if (shortName[i] === query || nl === query) exact.push(r);
        else if (nl.includes(query)) nameHit.push(r);
        else other.push(r);
      } else {
        other.push(r);
      }
    }
    currentMatches = query && (exact.length || nameHit.length) ? exact.concat(nameHit, other) : other;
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
    $(id).onclick = () => {
      const pages = Math.max(1, Math.ceil(currentTotal / size));
      page = Math.max(1, Math.min(pages, page + step));
      pendingAnnounce = 'page';
      showPage().then(ok => { if (ok) $('count').scrollIntoView({ block: 'center' }); });
    };
  }
  await apply(false);
})();
