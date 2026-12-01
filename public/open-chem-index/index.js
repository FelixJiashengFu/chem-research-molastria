(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const en = document.documentElement.lang === 'en';
  const t = (zh, english) => en ? english : zh;
  const fmt = n => n.toLocaleString(en ? 'en-US' : 'zh-CN');
  const data = window.OpenChemIndex;
  document.title = t('化学软件图谱', 'Chemistry software atlas') + ' · OpenChemIndex · MolAstria';
  $('upstream').textContent = t('高级筛选与导出', 'Advanced filters and export');
  $('weekly').textContent = t('上游每周动态', 'Upstream weekly digest');
  if (!data?.rows?.length) {
    $('loading').textContent = t('未能载入本地快照。请刷新页面，或打开上方的 OpenChemIndex 原站。', 'The local snapshot could not be loaded. Reload or open OpenChemIndex above.');
    return;
  }
  const label = item => item[en ? 2 : 1];
  const { domains, platforms } = data;
  const terms = window.MolAstriaTerms;
  const rows = data.rows.map(values => {
    const row = Object.fromEntries(data.columns.map((key, i) => [key, values[i]]));
    const name = row.name.toLowerCase();
    return { ...row, nameLower: name, shortName: name.split(/[:/]/).pop(),
      search: [name, ...row.aliases, row.desc, row.zh, row.language, row.license, ...row.topics].join(' ').toLowerCase() };
  });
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
    `跨平台化学软件图谱 · ${fmt(rows.length)} 个项目链接，涵盖 ${platforms.length} 个平台和 ${domains.length} 个学科。`,
    `Chemistry software atlas · ${fmt(rows.length)} project links across ${platforms.length} platforms and ${domains.length} disciplines.`
  );
  $('snapshot').href += '/tree/' + data.revision;
  $('snapshot').textContent = t('数据快照 · ', 'Source snapshot · ') + data.date.slice(0, 10);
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
  let matches = [];
  for (const [key, value] of Object.entries(modes)) {
    const btn = textNode('button', value);
    btn.type = 'button';
    btn.dataset.view = key;
    btn.onclick = () => { mode = key; apply(); };
    $('views').append(btn);
  }

  function entry(row) {
    const li = document.createElement('li'), body = document.createElement('div');
    li.className = 'entry';
    const h = document.createElement('h3'), link = textNode('a', row.name);
    link.href = row.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    h.append(link);
    body.append(h);
    const desc = en ? row.desc || row.zh : row.zh || row.desc;
    if (desc) body.append(textNode('p', desc));
    const meta = [];
    if (row.language && row.language !== 'Other') meta.push(row.language);
    if (row.license && row.license !== 'Unspecified') meta.push(row.license);
    if (row.stars > 0) meta.push('★ ' + fmt(row.stars));
    if (row.flags & 1) meta.push(t('已归档', 'Archived'));
    if (meta.length) body.append(textNode('p', meta.join(' · '), 'meta'));
    const aside = document.createElement('aside');
    aside.append(textNode('strong', row.platforms.map(i => label(platforms[i])).join(' / ')));
    if (row.catalogue) {
      const back = textNode('a', t('查看 MolAstria 收录记录', 'View MolAstria record'));
      back.href = '../index.html?q=' + encodeURIComponent(row.name) + '#record-' + encodeURIComponent(row.catalogue);
      aside.append(back);
    }
    li.append(body, aside);
    return li;
  }

  function render() {
    const pages = Math.max(1, Math.ceil(matches.length / size));
    page = Math.min(page, pages);
    const start = (page - 1) * size;
    $('entries').replaceChildren(...matches.slice(start, start + size).map(entry));
    $('count').textContent = t(`${fmt(matches.length)} 个项目链接`, `${fmt(matches.length)} project ${matches.length === 1 ? 'link' : 'links'}`);
    $('empty').hidden = matches.length !== 0;
    $('pages').hidden = pages === 1;
    $('page').textContent = fmt(page) + ' / ' + fmt(pages);
    $('previous').disabled = page === 1;
    $('next').disabled = page === pages;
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
  function apply(resetPage = true) {
    if (resetPage) page = 1;
    const query = q.value.trim().toLowerCase();
    const domainIdx = domains.findIndex(item => item[0] === domain.value);
    const platformIdx = platforms.findIndex(item => item[0] === platform.value);
    const tokens = terms.tokens(query).map(token => ({
      token,
      domains: domainText.reduce((mask, s, i) => terms.matchesToken(s, token) ? mask | (1 << i) : mask, 0),
      platforms: platformText.map(s => terms.matchesToken(s, token))
    }));
    matches = rows.filter(r => (mode !== 'known' || r.catalogue) && (mode !== 'new' || (r.flags & 2))
      && (domainIdx < 0 || (r.domains & (1 << domainIdx))) && (platformIdx < 0 || r.platforms.includes(platformIdx))
      && tokens.every(f => terms.matchesToken(r.search, f.token) || (r.domains & f.domains) || r.platforms.some(i => f.platforms[i])));
    if (query) {
      // Preserve upstream quality order within each group, while putting a project's own name ahead of mentions.
      const rank = r => r.shortName === query || r.nameLower === query ? 0 : r.nameLower.includes(query) ? 1 : 2;
      matches.sort((a, b) => rank(a) - rank(b));
    }
    render();
  }
  $('filters').onsubmit = event => { event.preventDefault(); apply(); };
  q.oninput = () => apply();
  domain.onchange = platform.onchange = () => apply();
  $('reset').onclick = () => { q.value = domain.value = platform.value = ''; mode = 'all'; apply(); q.focus(); };
  for (const [id, step] of [['previous', -1], ['next', 1]]) {
    $(id).onclick = () => { page += step; render(); $('count').scrollIntoView({block: 'center'}); };
  }
  $('browser').hidden = false;
  $('loading').hidden = true;
  apply(false);
})();
