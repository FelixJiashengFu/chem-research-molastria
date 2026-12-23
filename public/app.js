'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const en = document.documentElement.lang === 'en';
  const fullAtStart = window.CHEMRESEARCH_DATA?.items?.length ? window.CHEMRESEARCH_DATA : null;
  const boot = window.CHEMRESEARCH_BOOT?.initialItems?.length ? window.CHEMRESEARCH_BOOT : null;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const HAN = /[㐀-鿿]/;
  const LATIN_PHRASE = /(?:[A-Za-z]{2,}\s+[A-Za-z]+|[A-Za-z]+\s+[A-Za-z]{2,})/;
  const langAttr = text => {
    const s = String(text ?? '');
    if (!s) return '';
    if (en) return HAN.test(s) ? ' lang="zh-CN"' : '';
    return !HAN.test(s) && LATIN_PHRASE.test(s) ? ' lang="en"' : '';
  };
  const safeURL = value => { try { const u = new URL(value); return ['http:','https:','ftp:'].includes(u.protocol) ? u.href : '#'; } catch { return '#'; } };
  const labels = {tutorial:'深度教程',qa:'论坛帖',discipline:'学科频道',tool:'平台工具',software:'软件官网',archive:'邮件归档',resource:'资源索引',job:'学术招聘',conference:'学术会议',announcement:'公告',preprint:'预印本',paper:'期刊论文',repo:'开源仓库',database:'数据库'};
  const icons = {tutorial:en?'T':'文',qa:en?'Q':'问',preprint:'P',paper:'P',repo:'⌘',software:'⌘',database:'◈',resource:'▦'};
  if (!fullAtStart && !boot) { $('result-count').textContent='未能载入目录，请确认已完整解压，保留所有网页文件后重新打开。'; return; }
  const titleCollator=new Intl.Collator('zh-CN');
  let fullLoaded = Boolean(fullAtStart);
  let meta = fullAtStart || boot;
  let sources = new Map(meta.sources.map(s => [s.id,s]));
  let items = fullAtStart ? fullAtStart.items : boot.initialItems;
  let searchableCache=null, itemsById=null, matchCache=null;
  const getItemById=id=>(itemsById||(itemsById=new Map(items.map(x=>[x.id,x])))).get(id);
  const getSearchable = i => {
    if (!searchableCache) {
      searchableCache = new WeakMap();
      for (const x of items) searchableCache.set(x, [x.title,x.excerpt,x.category,x.url,...(x.tags||[]),...(x.sourceRecords?.length>1?x.sourceRecords.flatMap(r=>[r.title,r.excerpt,r.category,...(r.tags||[])]):[]),...(x.atlasRecords||[]).flatMap(r=>[r.name,r.description,r.detail,r.access])].join(' ').toLocaleLowerCase());
    }
    return searchableCache.get(i) || '';
  };
  let fullCatalogPromise = null, fullLoadError = false, pendingDetailId = null;
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src; el.onload = resolve; el.onerror = () => { el.remove(); reject(new Error(`无法载入 ${src}`)); };
      document.head.append(el);
    });
  }
  function hydrateFull(fullData) {
    fullLoaded = true;
    fullLoadError = false;
    meta = fullData;
    sources = new Map(fullData.sources.map(s => [s.id, s]));
    items = fullData.items;
    searchableCache = itemsById = matchCache = null;
  }
  function ensureFullCatalog() {
    if (fullLoaded) return Promise.resolve(window.CHEMRESEARCH_DATA);
    if (window.CHEMRESEARCH_DATA?.items?.length) { hydrateFull(window.CHEMRESEARCH_DATA); return Promise.resolve(window.CHEMRESEARCH_DATA); }
    if (!fullCatalogPromise) {
      fullLoadError = false;
      fullCatalogPromise = loadScript('merged-data.js').then(() => {
        if (!window.CHEMRESEARCH_DATA?.items?.length) throw new Error('未能载入完整目录');
        hydrateFull(window.CHEMRESEARCH_DATA);
        return window.CHEMRESEARCH_DATA;
      }).catch(e => {
        fullCatalogPromise = null;
        fullLoadError = true;
        throw e;
      });
    }
    return fullCatalogPromise;
  }
  const params = new URLSearchParams(location.search);
  const state = {q:(params.get('q')||'').trim(),collection:params.get('collection')||'',source:params.get('source')||'',type:params.get('type')||'',sort:'relevance',shown:24,browse:false};
  // 没有搜索也没有筛选时目录只露六行：来首页的人多半不是来翻这张表的。“显示更多”才摊开成一页 24 行。
  const TEASER=6, rows=()=>needsFull()||state.browse?state.shown:Math.min(TEASER,state.shown);
  const needsFull = () => Boolean(state.q || state.collection || state.source || state.type || state.sort !== 'relevance' || state.shown > 24);
  // Favourites live in two stores, both kept in their original format: this page's 'chemresearch-saved' (merged item ids)
  // and the database page's 'chemdb-atlas-saved' (atlas resource numbers). An item counts as saved if either store has it.
  let saved = new Set(), atlasSaved = new Set(), savedRevision = 0, persistent = true, lastFocus = null, toastTimer;
  const readList = (key, ok) => { try { const value=JSON.parse(localStorage.getItem(key)||'[]'); return new Set(Array.isArray(value)?value.filter(ok):[]); } catch { persistent=false; return new Set(); } };
  const loadSaved = () => { saved=readList('chemresearch-saved',x=>typeof x==='string'); atlasSaved=readList('chemdb-atlas-saved',Number.isInteger); savedRevision+=1; };
  loadSaved();
  const atlasNums = i => i.atlasRecords ? i.atlasRecords.map(r=>r.number) : (i.atlasNumbers||[]);
  // shortcut: an atlas number with no merged item (merged-data.js not yet rebuilt after content.js grew) is not shown here; it reappears once maintenance/ regenerates the merged data.
  const isSaved = i => saved.has(i.id) || atlasNums(i).some(n=>atlasSaved.has(n));
  function countSaved() {
    if (fullLoaded) return items.filter(isSaved).length;
    let count = saved.size;
    const coveredAtlas = new Set();
    for (const i of items) {
      const nums = atlasNums(i);
      if (saved.has(i.id)) {
        for (const n of nums) coveredAtlas.add(n);
      } else if (nums.some(n => atlasSaved.has(n))) {
        count += 1;
        for (const n of nums) coveredAtlas.add(n);
      }
    }
    for (const n of atlasSaved) if (!coveredAtlas.has(n)) count += 1;
    return count;
  }
  const format = n => n.toLocaleString('zh-CN');
  const sourceNames = i => i.sourceIds.map(id=>sources.get(id)?.name||id);
  function toast(message) { $('toast').textContent=message; $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>$('toast').classList.remove('show'),2800); }
  // 自然语言问句逐字匹配常常为 0：退回到「英文词 + 中文双字 / 三字片段」的相关度打分。
  const STOP=new Set(['怎么','如何','什么','哪些','可以','用什','有哪','一下','请问','the','and','for','how','what','with']);
  function grams(q){const out=new Set(q.match(/[a-z0-9][a-z0-9+#.\-]{1,}/g)||[]);for(const run of q.match(/[㐀-鿿]+/g)||[]){if(run.length<=2)out.add(run);for(let i=0;i+2<=run.length;i++)out.add(run.slice(i,i+2));for(let i=0;i+3<=run.length;i++)out.add(run.slice(i,i+3));}return [...out].filter(t=>!STOP.has(t));}
  let fuzzy=false;
  // 联网搜索 (websearch/web.js): the best matches from OpenAlex, Wikipedia, PubChem and GitHub, above the catalogue list.
  const webBox = $('web-results');
  const mountWeb = () => webBox && window.MolAstriaWebSearch?.mount(webBox, { catalog: () => fullLoaded ? items : [] });
  let mountedWeb = mountWeb(), webLoading, latestQuery;
  const web = webBox && {
    update(query, count, opts) {
      if (mountedWeb) return mountedWeb.update(query, count, opts);
      latestQuery = [query, count, opts];
      if (!query || webLoading) return;
      webLoading = loadScript('websearch/web-core.js').then(() => loadScript('websearch/web.js'))
        .then(() => {
          mountedWeb = mountWeb();
          mountedWeb?.update(...latestQuery);
        }).catch(() => { webLoading = null; });
    }
  };
  // The site's own chapters, demos and tools (search/site-results.js) go above both lists; loaded with the first query.
  let site, siteLoad, siteQ = '';
  const siteUpdate = (q, n) => {
    siteQ = [q, n];
    if (site) site.update(q, n);
    else if (q && $('site-results')) siteLoad ||= loadScript('search/site-results.js').then(() => { site = window.MolAstriaSiteResults.mount($('site-results')); site.update(...siteQ); }).catch(() => { siteLoad = null; });
  };
  function matches() {
    const rev=state.collection==='saved'?savedRevision:0;
    if(matchCache&&matchCache.items===items&&matchCache.q===state.q&&matchCache.collection===state.collection&&matchCache.source===state.source&&matchCache.type===state.type&&matchCache.sort===state.sort&&matchCache.rev===rev){fuzzy=matchCache.fuzzy;return matchCache.list;}
    const saveCache=list=>(matchCache={items,q:state.q,collection:state.collection,source:state.source,type:state.type,sort:state.sort,rev,fuzzy,list},list);
    const T=window.MolAstriaTerms, terms=T?T.tokens(state.q):state.q.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const found=(text,t)=>T?(T.matchesWord||T.matchesToken)(text,t):text.includes(t);
    const scope=i=>(!state.source||i.sourceIds.includes(state.source)) && (!state.type||i.type===state.type) && (!state.collection||(state.collection==='saved'?isSaved(i):i.origins.includes(state.collection)));
    fuzzy=false;
    let result=terms.length?items.filter(i=>terms.every(t=>found(getSearchable(i),t)) && scope(i)):items.filter(scope);
    if(!result.length&&terms.length){
      const gs=grams(state.q.toLocaleLowerCase()), groups=T?T.groupsIn(state.q):[], need=groups.length?2:Math.max(2,Math.ceil(gs.length*0.3));
      const ranked=items.filter(scope).map(i=>{const sText=getSearchable(i),t=i.title.toLocaleLowerCase();let hit=0,s=0;for(const g of gs){if(sText.includes(g)){hit++;s+=(t.includes(g)?4:1)*(g.length>=3?1.5:1);}}for(const g of groups){if(g.some(x=>T.has(sText,x))){hit+=2;s+=g.some(x=>T.has(t,x))?6:2;}}return {i,hit,s};}).filter(x=>x.hit>=need).sort((a,b)=>b.s-a.s);
      if(ranked.length){fuzzy=true;result=ranked.map(x=>x.i);if(state.sort==='relevance')return saveCache(result);}
    }
    if(state.sort==='date')result.sort((a,b)=>{const da=String(a.date||''),db=String(b.date||'');return da<db?1:da>db?-1:0;});
    else if(state.sort==='title')result.sort((a,b)=>titleCollator.compare(a.title,b.title));
    else if(terms.length)result=result.map(item=>{const tl=item.title.toLocaleLowerCase(),an=item.atlasRecords?.length?item.atlasRecords.map(r=>String(r.name||'').toLocaleLowerCase()):null;let s=0;for(const t of terms){if(found(tl,t))s+=5;if(an&&an.some(n=>n.includes(t)))s+=3;}if(en&&!HAN.test(item.title))s+=3;return {item,s};}).sort((a,b)=>b.s-a.s).map(x=>x.item);
    else result.sort((a,b)=>Number(b.origins.includes('atlas'))-Number(a.origins.includes('atlas')));
    return saveCache(result);
  }
  function syncURL() {
    const p=new URLSearchParams(location.search); for(const k of ['q','collection','source','type'])if(state[k])p.set(k,state[k]);else p.delete(k);
    const next=location.pathname+(p.size?'?'+p:'')+location.hash;
    if(next!==location.pathname+location.search+location.hash){try{history.replaceState(history.state,'',next);}catch{}}
    $('software-query').href='open-chem-index/index.html'+(state.q?'?q='+encodeURIComponent(state.q):'');
    $('network-query').href='hub/network.html'+(state.q?'?q='+encodeURIComponent(state.q):'');
  }
  const rowHTML = i => {
    const busy = pendingDetailId === i.id;
    const excerpt = String(i.excerpt || '').trim() || String(i.atlasRecords?.[0]?.description || '').trim();
    return `<article class="result-row"><div class="row-kind"><span class="kind-icon" aria-hidden="true" translate="no">${icons[i.type]||'<i class="ico-ext" aria-hidden="true"></i>'}</span><span class="kind-name">${esc(labels[i.type]||i.type)}</span></div><div class="row-main"><h3${langAttr(i.title)}><a href="${esc(safeURL(i.url))}" target="_blank" rel="noopener noreferrer">${esc(i.title)} <span aria-hidden="true"><i class="ico-ext" aria-hidden="true"></i></span></a></h3><p class="excerpt${excerpt?'':' excerpt-empty'}"${langAttr(excerpt)}>${esc(excerpt||'原站目录未提供摘要，请点击标题查看原文。')}</p><div class="row-meta">${sourceNames(i).map(name=>`<span class="source-tag">${esc(name)}</span>`).join('')}${i.origins.length>1?'<span class="shared-tag">两站共同收录</span>':''}${i.mirror?'<span>目录交叉引用</span>':''}${i.date?`<time>${esc(i.date)}</time>`:''}${i.category?`<span>${esc(i.category)}</span>`:''}</div></div><div class="row-actions"><button class="save" data-save="${i.id}" translate="no" aria-label="${en?(isSaved(i)?'Remove from saved':'Save'):(isSaved(i)?'取消收藏':'收藏')} ${esc(i.title)}" aria-pressed="${isSaved(i)}"><span aria-hidden="true">${isSaved(i)?'★':'☆'}</span></button><small>${esc(new URL(safeURL(i.url),'https://invalid.local').hostname)}</small><button class="detail-link" data-detail="${i.id}"${busy?' disabled aria-busy="true"':''}>${busy?'正在载入详情…':'来源与资源说明 <i class="ico-ext" aria-hidden="true"></i>'}</button></div></article>`;
  };
  let lastCatalogStateAnnouncement = '';
  let announcePageCount = false;
  function hideCatalogState() {
    const cs = $('catalog-state');
    if (cs) { cs.hidden = true; cs.removeAttribute('aria-busy'); }
    lastCatalogStateAnnouncement = '';
  }
  const introQ = $('intro-q');
  const introStatus = $('intro-status');
  // 一大段文字贴进搜索框，多半是程序的输出：不拿去搜（搜索会问站外的几家），给一行进计算诊所，它只在浏览器里读。菜单的搜索框同样处理（nav/nav-panels.js）
  for (const box of [introQ, $('search')]) box?.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text/plain') || '';
    if (text.length < 200 || text.split('\n', 4).length < 4) return;
    e.preventDefault();
    const row = box.closest('form, .searchbar'), note = document.createElement('p');
    note.className = 'paste-note'; note.setAttribute('translate', 'no');
    note.innerHTML = en ? 'You pasted several lines of text, so nothing was searched. If they come from a program, the clinic reads them in your browser only. <a href="clinic/index.html">Open the Calculation Clinic</a>' : '贴进来的是一大段文字，没有拿去搜索。如果是程序的输出，计算诊所可以看哪里出了错，只在你的浏览器里读。<a href="clinic/index.html">打开计算诊所</a>';
    document.querySelectorAll('.paste-note').forEach((x) => x.remove());
    row.after(note);
    box.addEventListener('input', () => note.remove(), { once: true });
    note.querySelector('a').addEventListener('click', () => { try { sessionStorage.setItem('molastria-clinic-paste', JSON.stringify({ at: Date.now(), text })); } catch { /* 太长存不下：到诊所再贴一次 */ } }); // 点了才存，诊所读一次就删
    note.querySelector('a').focus();
    window.MolAstriaWidgets?.announce(note.textContent);
  });
  function updateIntroStatus(mode, count = 0) {
    if (!introStatus) return;
    if (!state.q) { introStatus.hidden = true; introStatus.textContent = ''; return; }
    const nStr = en ? count.toLocaleString('en-US') : format(count);
    let label;
    if (mode === 'loading') label = en ? 'Loading full catalogue…' : '正在载入完整目录…';
    else if (mode === 'error') label = en ? 'Could not load full catalogue · View catalogue ↓' : '未能载入完整目录 · 查看目录 ↓';
    else if (mode === 'fuzzy') label = en ? `Found ${nStr} related ${count === 1 ? 'match' : 'matches'} · View catalogue ↓` : `找到 ${nStr} 条近似结果 · 查看目录 ↓`;
    else if (count === 0) label = en ? 'No matches found · View catalogue ↓' : '未找到匹配结果 · 查看目录 ↓';
    else label = en ? `Found ${nStr} ${count === 1 ? 'match' : 'matches'} · View catalogue ↓` : `找到 ${nStr} 条匹配结果 · 查看目录 ↓`;
    introStatus.textContent = label;
    introStatus.hidden = false;
    introStatus.dataset.mode = mode;
  }
  // Screen readers get this line as it ends up: search/site-results.js rewrites it when the site has something, so wait for half a second of quiet, and say a line once.
  if (introStatus && typeof MutationObserver === 'function') {
    let timer = 0, spoken = '';
    new MutationObserver(() => {
      clearTimeout(timer);
      if (introStatus.hidden) { spoken = ''; return; }
      timer = setTimeout(() => {
        const text = introStatus.hidden ? '' : introStatus.textContent.replace(/\s*↓$/, '');
        if (text && text !== spoken) window.MolAstriaWidgets?.announce(text, { politeness: introStatus.dataset.mode === 'error' ? 'assertive' : 'polite' });
        spoken = text;
      }, 500);
    }).observe(introStatus, { childList: true });
  }
  const updatePagination=(total,announce)=>{$('more').hidden=total<=rows();const txt=total?`已显示 ${format(Math.min(rows(),total))} / ${format(total)} 条`:'';$('page-count').textContent=txt;if(announce&&txt)window.MolAstriaWidgets?.announce(txt,{politeness:'polite'});};
  function render() {
    const inSaved = state.collection === 'saved';
    if (!fullLoaded) {
      updateSavedCounters();
      if (inSaved && !saved.size && !atlasSaved.size) {
        hideCatalogState();
        $('result-count').textContent = '收藏夹里有 0 条资源';
        $('results').innerHTML = '';
        $('empty').hidden = true; $('empty-saved').hidden = false; $('search-next').hidden = true;
        $('more').hidden = true; $('page-count').textContent = '';
        updateIntroStatus('ready', 0);
        syncURL();
        window.MOLASTRIA_RESULTS = { q: state.q, type: state.type, total: 0, types: {} };
        dispatchEvent(new CustomEvent('molastria:results', { detail: window.MOLASTRIA_RESULTS }));
        return;
      }
      if (needsFull()) {
        $('result-count').textContent = fullLoadError ? '未能载入完整目录。' : '正在载入完整目录…';
        $('results').innerHTML = '';
        $('empty').hidden = true; $('empty-saved').hidden = true; $('search-next').hidden = true;
        $('more').hidden = true; $('page-count').textContent = '';
        const cs = $('catalog-state');
        if (cs) {
          cs.hidden = false;
          if (fullLoadError) {
            cs.removeAttribute('aria-busy');
            if ($('catalog-state-title')) $('catalog-state-title').textContent = '未能载入完整目录';
            if ($('catalog-state-desc')) $('catalog-state-desc').textContent = '请检查网络连接或本地文件后重试。';
            if ($('catalog-state-actions')) $('catalog-state-actions').hidden = false;
            if (lastCatalogStateAnnouncement !== 'error') {
              lastCatalogStateAnnouncement = 'error';
              window.MolAstriaWidgets?.announce(en ? 'Could not load full catalogue. Check your connection and try again.' : '未能载入完整目录，请检查网络连接或本地文件后重试。', { politeness: 'assertive' });
            }
          } else {
            cs.setAttribute('aria-busy', 'true');
            if ($('catalog-state-title')) $('catalog-state-title').textContent = '正在载入完整目录…';
            if ($('catalog-state-desc')) $('catalog-state-desc').textContent = '正在载入完整目录，稍候片刻即可显示筛选结果。';
            if ($('catalog-state-actions')) $('catalog-state-actions').hidden = true;
            if (lastCatalogStateAnnouncement !== 'loading') {
              lastCatalogStateAnnouncement = 'loading';
              window.MolAstriaWidgets?.announce(en ? 'Loading full catalogue…' : '正在载入完整目录…', { politeness: 'polite' });
            }
          }
        }
        updateIntroStatus(fullLoadError ? 'error' : 'loading');
        siteUpdate(state.q);
        syncURL();
        return;
      }
      hideCatalogState();
      const total = boot.stats?.uniqueEntries ?? items.length;
      const limit = items.slice(0, rows());
      $('result-count').textContent = `找到 ${format(total)} 条资源`;
      $('results').innerHTML = limit.map(rowHTML).join('');
      $('empty').hidden = !!total; $('empty-saved').hidden = true; $('search-next').hidden = true;
      $('next-network').href = 'hub/network.html?q=';
      $('next-radar').href = 'radar/index.html?q=';
      updatePagination(total, announcePageCount); announcePageCount = false;
      updateIntroStatus('ready', total);
      web?.update('', total);
      siteUpdate('');
      syncURL();
      const by = { ...(boot.typeCounts || {}) };
      window.MOLASTRIA_RESULTS = { q: '', type: '', total, types: by };
      dispatchEvent(new CustomEvent('molastria:results', { detail: window.MOLASTRIA_RESULTS }));
      return;
    }
    hideCatalogState();
    const list=matches(), limit=list.slice(0,rows()), savedN=updateSavedCounters();
    $('result-count').textContent=fuzzy?`没有逐字匹配的结果，按相关度列出 ${format(list.length)} 条近似资源`:inSaved&&!state.q?`收藏夹里有 ${format(list.length)} 条资源`:`找到 ${format(list.length)} 条资源${state.q?' · 多个关键词同时匹配':''}`;
    $('results').innerHTML=limit.map(rowHTML).join('');
    const noSaved=inSaved&&!savedN;
    const filtered=!!(state.collection||state.source||state.type);if($('empty-tip'))$('empty-tip').textContent=filtered?'可以缩短关键词，或清除筛选。':'可以缩短关键词，或者换一个说法。';$('empty-reset').hidden=!filtered;
    $('empty').hidden=!!list.length||noSaved;$('empty-saved').hidden=!noSaved;
    $('search-next').hidden=!state.q||list.length>=5;
    $('next-network').href='hub/network.html?q='+encodeURIComponent(state.q);
    $('next-radar').href='radar/index.html?q='+encodeURIComponent(state.q);
    updatePagination(list.length,announcePageCount);announcePageCount=false;
    updateIntroStatus(fuzzy ? 'fuzzy' : 'ready', list.length);
    web?.update(state.q,fuzzy?0:list.length);
    siteUpdate(inSaved?'':state.q,fuzzy?0:list.length);
    syncURL();
    // The home hero's map (home-hero.js) shows these counts by type and follows every search.
    const by={};for(const i of list)by[i.type]=(by[i.type]||0)+1;window.MOLASTRIA_RESULTS={q:state.q,type:state.type,total:list.length,types:by};dispatchEvent(new CustomEvent('molastria:results',{detail:window.MOLASTRIA_RESULTS}));
  }
  function loadAndRender() {
    const p = ensureFullCatalog();
    render();
    return p.then(() => render()).catch(() => render());
  }
  function prefetchFull() {
    if (fullLoaded) return;
    ensureFullCatalog().then(() => { if (needsFull() || saved.size || atlasSaved.size) render(); }).catch(() => { if (needsFull()) render(); });
  }
  const updateSavedCounters=()=>{const n=countSaved();$('saved-count').textContent=`收藏 ${n}`;$('fav-count').textContent=format(n);$('fav-open').dataset.count=n;return n;};
  function syncSavedButtons() {
    const r=$('results'), btns=typeof r?.querySelectorAll==='function'?r.querySelectorAll('[data-save]'):document.querySelectorAll('#results [data-save]');
    for(const b of btns){
      const item=getItemById(b.dataset?.save??b.getAttribute?.('data-save'));if(!item)continue;
      const on=isSaved(item);
      b.setAttribute('aria-pressed',String(on));
      b.setAttribute('aria-label',`${en?(on?'Remove from saved':'Save'):(on?'取消收藏':'收藏')} ${item.title}`);
      const sp=typeof b.querySelector==='function'?b.querySelector('span'):null;
      if(sp)sp.textContent=on?'★':'☆';else b.innerHTML=`<span aria-hidden="true">${on?'★':'☆'}</span>`;
    }
  }
  // A database resource is saved in both stores, so the database page's 收藏夹 filter lists it too; removing it clears both.
  function toggleSaved(id) {
    if(persistent)loadSaved(); // the database page or another tab may have changed the stores since this page read them
    const i=getItemById(id);if(!i)return;
    const on=!isSaved(i), nums=atlasNums(i);
    if(on){saved.add(id);nums.forEach(n=>atlasSaved.add(n));}else{saved.delete(id);nums.forEach(n=>atlasSaved.delete(n));}
    savedRevision+=1;
    try{localStorage.setItem('chemresearch-saved',JSON.stringify([...saved]));if(nums.length)localStorage.setItem('chemdb-atlas-saved',JSON.stringify([...atlasSaved]));}catch{persistent=false;}
    if(state.collection==='saved')render();else{updateSavedCounters();syncSavedButtons();}
    // In the 收藏夹 view the removed row is gone: keep the keyboard on the list instead of dropping focus to the page.
    (document.querySelector(`[data-save="${id}"]`)||$('results').querySelector('[data-save]')||$('saved-browse'))?.focus();
    toast(on?(persistent?'已收藏，保存在当前浏览器':'已收藏，本次访问期间有效'):'已取消收藏');
  }
  function clearCatalogFilters() {Object.assign(state,{collection:'',source:'',type:''});for(const k of ['collection','source','type'])$(k).value='';}
  function reset() {clearTimeout(typing);Object.assign(state,{q:'',collection:'',source:'',type:'',sort:'relevance',shown:24}); for(const k of ['q','collection','source','type','sort'])$(k==='q'?'search':k).value=state[k];if($('intro-q'))$('intro-q').value='';render();}
  function setDetailBusy(id, busy, el) {
    const btn = (el?.matches?.('[data-detail]') && el.dataset?.detail === id ? el : null)
      || [...document.querySelectorAll('[data-detail]')].find(n => n.dataset?.detail === id);
    if (!btn) return;
    if (busy) {
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.textContent = '正在载入详情…';
    } else {
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      btn.innerHTML = '来源与资源说明 <i class="ico-ext" aria-hidden="true"></i>';
    }
  }
  function showDetails(id, focusEl) {
    if (!fullLoaded) {
      if (pendingDetailId && pendingDetailId !== id) setDetailBusy(pendingDetailId, false);
      pendingDetailId = id;
      const anchor = focusEl || document.activeElement;
      setDetailBusy(id, true, anchor);
      ensureFullCatalog().then(() => {
        if (pendingDetailId === id) {
          pendingDetailId = null;
          setDetailBusy(id, false, anchor);
          showDetails(id, anchor);
        }
      }).catch(() => {
        if (pendingDetailId === id) pendingDetailId = null;
        setDetailBusy(id, false, anchor);
        toast('未能载入完整目录，请重试');
        render();
      });
      return;
    }
    const i=getItemById(id);if(!i)return;
    lastFocus=focusEl||document.activeElement;
    const atlas=i.atlasRecords||[];
    const sourceRecords=i.sourceRecords?.length?i.sourceRecords:(i.origins?.includes('hub')?[i]:[]);
    const rawExcerpt=i.excerpt||atlas[0]?.description||'';
    $('detail-body').innerHTML=`<p class="eyebrow" lang="en">RESOURCE / PROVENANCE</p><h2 id="detail-title"${langAttr(i.title)}>${esc(i.title)}</h2><div class="detail-tags">${sourceNames(i).map(n=>`<span class="source-tag">${esc(n)}</span>`).join('')}</div><p${langAttr(rawExcerpt)}>${esc(rawExcerpt||'原站未提供摘要。')}</p>${i.authors?`<p>作者：<span${langAttr(i.authors)}>${esc(i.authors)}</span></p>`:''}<div class="origin-list"><strong>保留的原始出处</strong>${sourceRecords.map(r=>`<p>${esc(sources.get(r.source)?.name||r.source)} · ${esc(r.date||'无单独日期')}<br><a href="${esc(safeURL(r.url))}" target="_blank" rel="noopener noreferrer"${langAttr(r.title)}>${esc(r.title)}</a>${r.mirror?' · 目录交叉引用':''}</p>`).join('')}${atlas.map(r=>`<p>ChemDB Atlas 目录第 ${r.number} 条 · ${esc(r.category)}<br><span${langAttr(r.name)}>${esc(r.name)}</span> · ${esc(r.access)}<br><span${langAttr(r.description)}>${esc(r.description)}</span></p>`).join('')}</div>${atlas.map(r=>`<h3>数据库使用说明</h3><p${langAttr(r.detail||r.description)}>${esc(r.detail||r.description)}</p><p>接入状态：${esc(({adapter:'已有独立适配器',optimade:'已有 OPTIMADE 模块',catalog:'资源目录',stub:'待实现'})[r.integration]||r.integration)}。适配器状态不代表 MCP 工具入口已完成。</p><a class="button" href="atlas/index.html#resources/${r.number}">查看数据库详情与工程说明 <i class="ico-ext" aria-hidden="true"></i></a>`).join('')}<p>合并目录仅整理已有快照。访问条件、最新内容与使用许可请以原始网站为准。</p><a class="button primary" href="${esc(safeURL(i.url))}" target="_blank" rel="noopener noreferrer">访问原始资源 <i class="ico-ext" aria-hidden="true"></i></a>`;
    if(window.MolAstriaCite)$('detail-body').append(window.MolAstriaCite.bar([window.MolAstriaCite.fromCatalogue(i)],{name:'molastria-'+String(i.title||'ref').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40)||'molastria-ref'}));
    $('details').showModal();
  }
  function openLinkedRecord() {
    const record = /^#record-([a-f0-9]{16})$/.exec(location.hash);
    if (record) showDetails(record[1]);
  }
  window.addEventListener('hashchange', openLinkedRecord);
  $('details').addEventListener('close',()=>{
    if (location.hash.startsWith('#record-')) {
      history.replaceState(history.state,'',location.pathname+location.search+'#catalog');
      $('search').focus();
    } else if(lastFocus?.isConnected) lastFocus.focus();
  });
  $('close-details').onclick=()=>$('details').close();
  $('details').addEventListener('click',e=>{if(e.target===$('details')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close();}});
  const list0=()=>document.querySelectorAll('#results .result-row').length;
  let scrollTimer;
  const scrollCatalog=()=>{clearTimeout(scrollTimer);const cat=state.q&&document.querySelector('#catalog .searchbar')||$('catalog');cat.scrollIntoView({block:'start'});scrollTimer=setTimeout(()=>{if(Math.abs(cat.getBoundingClientRect().top)>140)cat.scrollIntoView({block:'start'});},900);};
  document.addEventListener('click',e=>{
    const detail=e.target.closest('[data-detail]');if(detail){showDetails(detail.dataset.detail,detail);return;}
    const save=e.target.closest('[data-save]');if(save){toggleSaved(save.dataset.save);return;}
    const quick=e.target.closest('[data-query]');if(quick){const fromHero=Boolean(quick.closest('.hero-try'));const q=quick.dataset.query||'';$('search').value=q;if(introQ)introQ.value=q;runSearch(q,{now:true,clearFilters:fromHero});if(fromHero)scrollCatalog();}
  });
  $('source').innerHTML+=[...sources.values()].map(s=>`<option value="${esc(s.id)}">${esc(s.name)} (${format(s.itemCount)})</option>`).join('');
  const allTypes = fullLoaded ? [...new Set(items.map(i=>i.type))] : (boot.types || [...new Set(items.map(i=>i.type))]);
  $('type').innerHTML+=allTypes.map(t=>`<option value="${esc(t)}">${esc(labels[t]||t)}</option>`).join('');
  for(const k of ['collection','source','type','sort']) {if(![...$(k).options].some(o=>o.value===state[k]))state[k]='';$(k).value=state[k];$(k).addEventListener('change',()=>{state[k]=$(k).value;state.shown=24;if(!fullLoaded&&needsFull())loadAndRender();else render();});}
  $('search').value=state.q;
  // Typing waits 140 ms after the last key before redrawing the list: on a mid-range phone a full redraw takes ~200 ms, and doing it per key made typing lag.
  let typing;
  const runSearch=(v,{now=false,clearFilters=false}={})=>{
    clearTimeout(typing);
    if(clearFilters)clearCatalogFilters();
    state.q=v.trim();
    state.shown=24;
    if(!fullLoaded&&state.q){
      loadAndRender().then(()=>{if(now&&fullLoaded)web?.update(state.q,list0(),{now:true});});
      return;
    }
    render();
    if(now)web?.update(state.q,list0(),{now:true});
  };
  const later=(v,opts)=>{clearTimeout(typing);if(v.trim())prefetchFull();else if(introStatus){introStatus.hidden=true;introStatus.textContent='';}typing=setTimeout(()=>runSearch(v,opts),140);};
  $('search').addEventListener('focus',prefetchFull);
  $('search').addEventListener('keydown',e=>{if(e.key==='Enter'){if(introQ)introQ.value=$('search').value;runSearch($('search').value,{now:true});}});
  $('search').addEventListener('input',()=>{if(introQ)introQ.value=$('search').value;later($('search').value);});
  // The search box at the top of the page feeds the same list; Enter (or the button / live result cue) jumps down to the results.
  if(introQ){introQ.value=state.q;introQ.addEventListener('focus',prefetchFull);introQ.addEventListener('input',()=>{$('search').value=introQ.value;later(introQ.value,{clearFilters:true});});$('intro-search').addEventListener('submit',e=>{e.preventDefault();$('search').value=introQ.value;runSearch(introQ.value,{now:true,clearFilters:true});introQ.blur();scrollCatalog();});}
  if(introStatus){introStatus.addEventListener('click',()=>{const q=introQ?introQ.value:$('search').value;$('search').value=q;if(introQ)introQ.value=q;runSearch(q,{now:true,clearFilters:true});introQ?.blur();scrollCatalog();});}
  $('next-ai').onclick=()=>window.ChemHub?.loadAI().then(ai=>ai.openDrawer({mode:'free',question:state.q})).catch(e=>alert(e.message));
  $('reset').onclick=reset;$('empty-reset').onclick=reset;$('saved-browse').onclick=reset;if($('catalog-retry'))$('catalog-retry').onclick=()=>loadAndRender();if($('catalog-reset'))$('catalog-reset').onclick=reset;$('more').onclick=()=>{
    if(!state.browse&&!needsFull()){state.browse=true;announcePageCount=true;render();return;}
    if(!fullLoaded){state.shown+=24;announcePageCount=true;loadAndRender();return;}
    const prev=state.shown;state.shown+=24;
    const list=matches(), next=list.slice(prev,state.shown);
    if(next.length){const html=next.map(rowHTML).join(''), r=$('results');if(typeof r.insertAdjacentHTML==='function')r.insertAdjacentHTML('beforeend',html);else r.innerHTML+=html;}
    updatePagination(list.length,true);
  };
  // The 收藏夹 button opens this page's saved-items view in place (内容范围 = 收藏夹) with every favourite listed.
  $('fav-open').onclick=()=>{Object.assign(state,{q:'',collection:'saved',source:'',type:'',shown:24});$('search').value='';if($('intro-q'))$('intro-q').value='';for(const k of ['collection','source','type'])$(k).value=state[k];if(!fullLoaded)loadAndRender();else render();document.querySelector('.filterbar').scrollIntoView({block:'start'});};
  // Favourites changed elsewhere (another tab, or the database page before Back restored this page from the cache).
  const refreshSaved=()=>{if(persistent){loadSaved();if(!fullLoaded&&(saved.size||atlasSaved.size))loadAndRender();else render();}};
  addEventListener('storage',e=>{if(!e.key||e.key==='chemresearch-saved'||e.key==='chemdb-atlas-saved')refreshSaved();});
  addEventListener('pageshow',e=>{if(e.persisted)refreshSaved();});
  document.addEventListener('keydown',e=>{if(e.key!=='/'||e.ctrlKey||e.metaKey||e.altKey||e.defaultPrevented)return;if(window.MolAstriaDialog?.hasActiveModal?.())return;const t=e.target;if(t&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.closest?.('#cr-mega, dialog, [aria-modal="true"]')))return;e.preventDefault();$('search').focus();$('catalog').scrollIntoView();});
  // 导出引用：当前筛选的结果（收藏夹视图里就是全部收藏），最多 1000 条，写成 BibTeX / RIS 或复制成文字（cite/cite.js）。
  if(window.MolAstriaCite){
    const getCiteItems=()=>matches().slice(0,1000).map(window.MolAstriaCite.fromCatalogue);
    const cb=window.MolAstriaCite.bar(()=>fullLoaded?getCiteItems():ensureFullCatalog().then(getCiteItems,()=>{toast('未能载入完整目录，请重试');render();return [];}),{name:'molastria-catalogue',label:en?'Cite these results':'引用这些结果',compact:true});
    cb.id='cite-results';
    const ex=$('export'),w=document.createElement('div');w.className='title-actions';ex.replaceWith(w);w.append(cb,ex);
  }
  const tr=text=>{const s=String(text??'');return typeof window.ChemI18n?.t==='function'?window.ChemI18n.t(s):s;};
  const doExport=()=>{
    const list=matches();
    const csv=v=>{let text=String(v??'');if(/^\s*[=+@-]/u.test(text)||/^[\t\r\n]/.test(text))text="'"+text;return '"'+text.replace(/"/g,'""')+'"';};
    const rows=[['名称','类型','来源','原文链接','摘要','分类','日期','Atlas编号'].map(tr),...list.map(i=>[i.title,tr(labels[i.type]||i.type),sourceNames(i).map(tr).join(' / '),i.url,i.excerpt,i.category?tr(i.category):i.category,i.date,(i.atlasRecords||[]).map(r=>r.number).join(' / ')])];
    const blob=new Blob(['\uFEFF'+rows.map(r=>r.map(csv).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=tr('ChemResearch-资源目录.csv');a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);toast(`已导出 ${format(list.length)} 条资源`);
  };
  $('export').onclick=()=>{
    const ready=Promise.resolve(window.ChemI18n?.ready).catch(()=>{});
    if(!fullLoaded)Promise.all([ensureFullCatalog(),ready]).then(doExport).catch(()=>{toast('未能载入完整目录，请重试');render();});
    else ready.then(doExport);
  };
  // 英文页的快捷词：Multiwfn 的资料几乎全是中文，换成英文资料多的一个
  if(en)document.querySelectorAll('[data-query="Multiwfn"]').forEach(b=>{b.dataset.query='solvation';b.textContent='Solvation';});
  $('stat-total').textContent=format(meta.stats.uniqueEntries);const snap=$('snapshot-date'),when=new Date(meta.generatedAt);if(snap&&!isNaN(when))snap.textContent=`${when.getFullYear()}.${String(when.getMonth()+1).padStart(2,'0')}.${String(when.getDate()).padStart(2,'0')}`;$('stat-atlas').textContent=format(meta.stats.atlasEntries);if($('stat-hub'))$('stat-hub').textContent=format(meta.stats.hubEntries);
  $('merge-note').textContent=`两站 ${format(meta.stats.hubEntries+meta.stats.atlasEntries)} 条目录记录，合并 ${meta.stats.duplicates} 条重复地址，保留 ${format(meta.stats.uniqueEntries)} 条资源及全部出处。`;
  render();
  const hasRecordHash = /^#record-[a-f0-9]{16}$/.test(location.hash);
  const shouldScrollInitialQuery = Boolean(state.q) && !location.hash;
  if (!fullLoaded && (needsFull() || hasRecordHash || saved.size > 0 || atlasSaved.size > 0)) {
    ensureFullCatalog().then(() => { render(); openLinkedRecord(); if (shouldScrollInitialQuery && window.scrollY === 0) scrollCatalog(); }).catch(() => { render(); });
  } else {
    openLinkedRecord();
    if (shouldScrollInitialQuery && window.scrollY === 0) scrollCatalog();
    if (!fullLoaded && 'IntersectionObserver' in window) {
      const cat = $('catalog');
      if (cat) {
        const io = new IntersectionObserver(entries => {
          if (entries.some(e => e.isIntersecting)) {
            io.disconnect();
            prefetchFull();
          }
        }, { rootMargin: '200px 0px' });
        io.observe(cat);
      }
    }
  }
})();
/* 「用 AI 回答当前问题」：把搜索框里的问题交给 AI 助手的「问目录」模式。 */
document.getElementById('ask-ai')?.addEventListener('click', () => {
  const q = document.getElementById('search').value.trim();
  window.ChemHub?.loadAI().then((ai) => ai.openDrawer({ mode: 'catalog', question: q, autoSend: !!q })).catch((e) => alert(e.message));
});
