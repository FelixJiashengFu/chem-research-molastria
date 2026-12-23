/* 首页搜索的“站内”一块：输入的是一个分子时，第一条就是它（在站内打开，或者去计算工作台）；然后是站内的讲解、演示和工具。
   排在目录结果和联网结果前面。app.js 在有查询时才载入它（和生成的索引）。
   查找是 site-search.js 的纯函数，认分子是 ../websearch/web-core.js 的 structure()、lookup() 和 molecule()，名单在 ../molecule/；这里只管画，
   自己不联网：名单里没有的名字，等联网搜索（../websearch/web.js）问完 PubChem 再补上。文字自带中英两版，整块标 translate="no"。
   window.MolAstriaSiteResults.mount(容器) → { update(查询, 目录里几条) }；容器没有结果时藏起来。
   目录里一条都没有而这里有东西时，把“找到 0 条资源”和搜索框下面那句换成实话。 */
(() => {
  'use strict';
  if (window.MolAstriaSiteResults) return;
  const en = document.documentElement.lang === 'en';
  const L = (zh, e) => (en ? e : zh);
  const src = document.currentScript?.src || '';
  const base = src.replace(/search\/site-results\.js.*$/, '');
  const FIRST = 6, MORE = 24;

  const add = (path) => new Promise((resolve, reject) => {
    if (window.__CHEM_LINK__) { resolve(); return; } // 单文件版：已经打包进来
    const s = document.createElement('script');
    s.src = base + path; s.onload = resolve; s.onerror = () => { s.remove(); reject(new Error(path)); };
    document.head.append(s);
  });
  let index = null, loading = null;
  const load = () => {
    loading ||= Promise.all([window.MOLASTRIA_SITE_SEARCH || add('search/site-search.js'), window.MOLASTRIA_SITE_INDEX || add(`search/site-index-${en ? 'en' : 'zh'}.js`),
      window.MOLASTRIA_PEAKS || add('spectra/sp-peaks.js').catch(() => {})]) // 写一个峰位（1715、7.26）就列出可能的基团；取不到也照样搜章节
      .then(() => { index = window.MOLASTRIA_SITE_SEARCH.prepare(window.MOLASTRIA_SITE_INDEX); }).catch((e) => { loading = null; throw e; });
    return loading;
  };

  // ── 输入的是不是一个分子 ──────────────────────────────────────────────────
  // 名单、认输入的逻辑和试剂表，一眼能看出是 SMILES 的不用载入
  let names = null;
  const loadNames = () => {
    names ||= Promise.all([window.MolAstriaExtract || add('extract/extract-core.js'), window.MolAstriaCommonNames || add('molecule/common-names.js'), window.MolAstriaMolecule || add('molecule/molecule-core.js')])
      .catch((e) => { names = null; throw e; });
    return names;
  };
  /** 查询 → [structure() 的结果, lookup() 的结果]，molecule() 要的两样。名单里没有就算了：PubChem 由联网搜索去问，不问两遍。 */
  async function identify(q) {
    if (!window.MolAstriaWeb) await add('websearch/web-core.js');
    const W = window.MolAstriaWeb, shape = W.structure(q);
    if (shape && shape.kind !== 'cas') return [shape, null];
    await loadNames().catch(() => {});
    return [shape, window.MolAstriaMolecule ? await W.lookup(q, window.MolAstriaMolecule) : null];
  }

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const link = (cls, href, text, name) => {
    const a = el('a', cls, `${text} `), i = el('i', 'ico-ext ico-right');
    i.setAttribute('aria-hidden', 'true');
    a.href = base + href; a.append(i);
    if (name) a.setAttribute('aria-label', `${text}${L('：', ': ')}${name}`);
    return a;
  };
  /** C9H8O4 → 数字写成下标，NH4+ 的电荷写成上标。 */
  function formula(text) {
    const n = el('span', 'sr-formula'), [, body, sign, count] = /^(.*?)(?:([+-])(\d*))?$/.exec(text);
    for (const t of body.match(/\d+|\D+/g) || []) n.append(/\d/.test(t) ? el('sub', '', t) : t);
    if (sign) n.append(el('sup', '', count + (sign === '+' ? '+' : '−')));
    return n;
  }
  /** 英文名开头大写；tert-、alpha- 这样的前缀不动。 */
  const title = (m) => (en ? m.name.replace(/^[a-z]{4,}(?![a-z-])/, (w) => w[0].toUpperCase() + w.slice(1)) : m.zh || m.name);
  function molCard(m, query) {
    const name = title(m), main = el('div', 'sr-mol-main'), top = el('p', 'sr-top'), go = el('p', 'sr-mol-go');
    top.append(el('span', 'sr-kind', L('分子', 'Molecule')));
    if (m.formula) top.append(formula(m.formula));
    const h = el('h3', name ? '' : 'sr-raw', name || query); // PubChem 也不认得的结构没有名字，写它自己
    if (!en && m.zh && m.name) h.append(el('small', '', m.name));
    main.append(top, h, el('p', 'sr-sum', m.pick ? L('它指好几种分子，打开后选一个。', 'This covers several molecules: open it and pick one.')
      : m.alias ? L(`PubChem 把“${query}”列为它的别名。`, `PubChem lists “${query}” as another name for it.`)
        : L('看它的结构、三维形状和光谱，再决定拿它算什么。', 'See its structure, 3D shape and spectra, then decide what to compute.')));
    go.append(link('sr-go', window.MolAstriaWeb.here(m.q), L('打开这个分子', 'Open this molecule'), name));
    if (m.smiles && m.smiles.length <= 400) go.append(link('sr-go sr-go-2', `workbench/index.html?smiles=${encodeURIComponent(m.smiles)}`, L('在计算工作台打开', 'Open in the Workbench'), name)); // 工作台的地址最多收 400 个字符
    return [main, go];
  }

  function card(r) {
    const a = el('a', 'sr-card');
    a.href = base + r.href;
    a.dataset.kind = r.kind;
    const top = el('span', 'sr-top');
    top.append(el('span', 'sr-kind', r.kindName));
    if (r.kind !== 'section') top.append(el('span', 'sr-sec', r.sectionName));
    a.append(top, el('b', 'sr-title', r.title));
    const note = r.why || r.sum;
    if (note) a.append(el('span', 'sr-sum', note));
    return a;
  }

  function mount(box) {
    if (!box) return null;
    if (!document.querySelector('link[data-site-results]')) {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = `${base}search/site-results.css`; css.dataset.siteResults = '';
      document.head.append(css);
    }
    box.setAttribute('translate', 'no');
    box.lang = en ? 'en' : 'zh-CN';
    const molBox = el('div', 'sr-mol'), listBox = el('div', 'sr-rest'), catalog = box.closest('.catalog');
    box.replaceChildren(listBox);
    let query = '', shown = FIRST, inCatalogue = 0, known = false, shape = null, found = null, said = { mol: null, total: 0 };
    const S = () => window.MOLASTRIA_SITE_SEARCH;
    // loose：“激子和极化子有什么不同”这种一整句，拆成认得的词再找；分子的名字不拆，免得从药名里拆出“氨基”；
    // 少了一截的 SMILES（没有空格，带 = # [）也不拆，拆出来的“CC”“C”只会找到不相干的
    const opts = () => ({ lang: en ? 'en' : 'zh', terms: window.MolAstriaTerms, limit: MORE, perSection: 4, loose: !shape && found?.source !== 'list' && !/^(?=.*[=#[])[!-~]{6,}$/.test(query) });
    /** 内容没变就不重画：PubChem 的回答晚到时，键盘正停在上面的那张卡不会丢焦点。 */
    const put = (slot, of, build) => { const sign = JSON.stringify(of); if (slot.sign !== sign) { slot.sign = sign; slot.replaceChildren(...build()); } };
    function paint(focusAt) {
      const list = query && index ? S().search(index, query, opts()) : [];
      const pub = window.MolAstriaWebSearch?.compound, top = list[0]?.score || 0;
      const mol = (query && window.MolAstriaWeb?.molecule(query, { shape, found, pub: pub?.query === query ? pub : null, top: list[0]?.hit === 'title' ? top : 0, alone: !!index && !list.length && !inCatalogue })) || null;
      const guess = query && index && !list.length && !mol ? S().suggest(index, query, opts()) : '';
      // 目录里有很多条、站内只是正文里提到（比如搜 PubChem）：只占一行，别把目录结果挤下去
      const fit = shown === FIRST && inCatalogue > 3 && top < 60 ? 3 : shown;
      box.hidden = !list.length && !guess && !mol;
      catalog?.classList.toggle('has-molecule', !!mol);
      catalog?.classList.toggle('has-structure', !!shape);
      if (!mol) molBox.remove(); else {
        put(molBox, [query, mol], () => molCard(mol, query));
        if (mol.first ? box.firstChild !== molBox : box.lastChild !== molBox) box[mol.first ? 'prepend' : 'append'](molBox);
      }
      put(listBox, [query, list.length, fit, guess], () => {
        if (!list.length && !guess) return [];
        const head = el('div', 'sr-head');
        head.append(el('h3', '', L('站内的讲解、演示和工具', 'Chapters, demos and tools on this site')));
        if (list.length) head.append(el('span', 'sr-n', L(`${list.total} 条`, `${list.total} found`)));
        if (guess) {
          const p = el('p', 'sr-guess', L('没有找到。是不是想找 ', 'Nothing here. Did you mean '));
          const b = el('button', '', guess); b.type = 'button';
          b.addEventListener('click', () => { const i = document.getElementById('search'); if (!i) return; i.value = guess; i.dispatchEvent(new Event('input', { bubbles: true })); i.focus({ preventScroll: true }); });
          p.append(b, L('？', '?'));
          return [head, p];
        }
        const ul = el('ul', 'sr-list');
        for (const r of list.slice(0, fit)) { const li = el('li'); li.append(card(r)); ul.append(li); }
        if (list.length <= fit) return [head, ul];
        const b = el('button', 'sr-more', L(`再看 ${list.length - fit} 条`, `Show ${list.length - fit} more`)); b.type = 'button';
        b.addEventListener('click', () => { shown = MORE; paint(fit); });
        return [head, ul, b];
      });
      const heads = [...box.querySelectorAll('h3')]; // 整块由第一个标题命名
      for (const h of heads) h.removeAttribute('id');
      if (heads[0]) heads[0].id = 'site-results-h';
      if (focusAt) listBox.querySelectorAll('.sr-card')[focusAt]?.focus();
      said = { mol, total: list.total || 0 };
      tell();
    }
    /** 两处计数的话：搜索框下面的提示和目录上方的“找到 N 条资源”。app.js 先写它们，这里有东西时改口。 */
    function tell() {
      const { mol, total } = said, cue = document.getElementById('intro-status'), count = document.getElementById('result-count');
      if (!mol && !total) return;
      if (cue && !cue.hidden) {
        const name = mol?.first ? title(mol) : '', here = [
          mol?.first && (name && name.length <= 40 ? L(`分子：${name}`, `Molecule: ${name}`) : L('认出一个分子', 'Recognised a molecule')),
          total && L(`站内讲解和工具 ${total} 条`, `${total} on this site`),
          inCatalogue && L(`资源目录 ${inCatalogue.toLocaleString('zh-CN')} 条`, `${inCatalogue.toLocaleString('en-US')} in the catalogue`)
        ].filter(Boolean);
        if (here.length) cue.textContent = `${here.join(' · ')} · ${L('查看结果', 'See results')} ↓`;
      }
      // 下面还列着“近似资源”时，那一句说的就是它们，不改（搜结构时那些不相干，已经藏起来了）
      if (count && !inCatalogue && (shape || !document.querySelector('#results > *'))) {
        count.textContent = total ? L('资源目录里没有这个词；上面是站内的讲解、演示和工具', 'The catalogue has no entry for this; see the chapters, demos and tools above')
          : L('资源目录里没有这个词；分子在上面', 'The catalogue has no entry for this; the molecule is above');
      }
    }
    document.addEventListener('molastria:compound', () => { if (known) paint(); });
    return {
      update(q, n = 0) {
        const next = String(q || '').trim().replace(/\s+/g, ' ');
        inCatalogue = n;
        catalog?.classList.toggle('has-query', !!next);
        if (next === query) { if (next && known) tell(); return; }
        query = next; shown = FIRST; shape = found = null; known = false;
        if (!query) { paint(); return; }
        if (!index) box.hidden = true; // 头一次要等文件载入，别让上一个查询的结果留在那儿
        // 先认是不是分子再画列表，免得分子那一条后到，把列表顶下去
        identify(next).catch(() => [null, null]).then((r) => { if (next !== query) return; [shape, found] = r; known = true; paint(); });
        if (!index && !window.MolAstriaWeb?.structure(next)) load().then(() => { if (known) paint(); }).catch(() => { /* 索引载不到：分子那一条照样有 */ });
      }
    };
  }
  window.MolAstriaSiteResults = { mount };
})();
