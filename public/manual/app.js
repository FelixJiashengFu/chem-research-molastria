'use strict';
// 说明讲解手册（25 章）：中文正文在 atlas/guides-zh.js，英文版在 atlas/guides-en.js。地址是 manual/index.html#<章节 id>；
// 数据库页的旧地址 atlas/index.html#guide/<章节 id> 由 atlas/app.js 转到这里。
(() => {
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let guideIndex = 0;
  const guideLabels = ['封面与阅读地图','三分钟导读','全景与分层逻辑','01 · 综合化合物与化学信息','02 · 量子化学基准与参数','03 · 材料与晶体：计算库','03 · 材料与晶体：实验库','04 · 生物大分子结构','05 · 药物与化学空间','06–07 · 代谢与反应通路','08 · 光谱与波谱','09 · 机器学习：分子与催化','09 · 机器学习：材料与工具','10 · 软件：量化与动力学','10 · 软件：分析与工作流','11 · 社区与中文入口','12 · 量子化学程序与方法库','13 · 周期体系与凝聚态','14 · 波函数分析与动力学','15 · 量子力学与量子化学课程','16 · 量子计算与量子化学算法','17 · 科学语言模型与多模态','接入实况与边界','细读质疑与使用提醒','关键术语与附录'];
  const UI = {
    zh: {
      tocLabel: '讲解目录',
      tocToggle: '目录',
      langGroup: '讲解语言',
      print: '打印当前章节',
      prev: '上一章',
      next: '下一章',
      handoffTitle: '在 MolAstria 中继续',
      handoffAria: '相关 MolAstria 工具',
    },
    en: {
      tocLabel: 'Guide contents',
      tocToggle: 'Chapters',
      langGroup: 'Handbook language',
      print: 'Print current chapter',
      prev: 'Previous chapter',
      next: 'Next chapter',
      handoffTitle: 'Continue in MolAstria',
      handoffAria: 'Related MolAstria tools',
    },
  };
  const MODULES = {
    atlas: { href: '../atlas/', zh: '数据库图谱', en: 'Database Atlas' },
    catalog: { href: '../#catalog', zh: '资源目录', en: 'Resource Catalog' },
    spectra: { href: '../spectra/', zh: '谱图馆', en: 'Spectra Hall' },
    lab: { href: '../lab/', zh: 'AI 实验室', en: 'AI Lab' },
  };
  const CHAPTER_MODULES = {
    'p00-cover': [
      { key: 'atlas', zh: '按分层浏览全部数据库', en: 'Browse all databases by layer' },
      { key: 'catalog', zh: '统一检索 103+ 化学资源', en: 'Search 103+ curated resources' },
      { key: 'lab', zh: '体验 AI 分子提出与验证', en: 'Try AI molecule proposals & checks' },
    ],
    'p01-intro': [
      { key: 'atlas', zh: '进入数据库分层图谱', en: 'Open the layered database atlas' },
      { key: 'catalog', zh: '按类型与访问权限筛选目录', en: 'Filter the catalog by type & access' },
    ],
    'p02-panorama': [
      { key: 'atlas', zh: '对照 17 个类别的完整条目', en: 'Inspect all 17 categories in Atlas' },
      { key: 'catalog', zh: '跨类别关键词检索资源', en: 'Search across categories in Catalog' },
    ],
    'p03-cat01': [
      { key: 'atlas', zh: '查看第 01 类综合化合物库', en: 'Browse Category 01 compound portals' },
      { key: 'catalog', zh: '检索 PubChem、ChEBI 等入口', en: 'Search PubChem, ChEBI & portals' },
    ],
    'p04-cat02': [
      { key: 'atlas', zh: '查找基准集与基组参数库', en: 'Explore benchmarks & basis-set libraries' },
      { key: 'lab', zh: '在 AI 实验室检验分子性质', en: 'Check molecular properties in AI Lab' },
    ],
    'p05-cat03a': [
      { key: 'atlas', zh: '浏览计算晶体与 OPTIMADE 库', en: 'Browse computed crystal & OPTIMADE DBs' },
      { key: 'catalog', zh: '筛选开放 API 材料数据库', en: 'Filter open-API materials databases' },
    ],
    'p06-cat03b': [
      { key: 'atlas', zh: '对比实验晶体结构数据库', en: 'Compare experimental crystal databases' },
      { key: 'spectra', zh: '查看 X 射线衍射与结构谱图', en: 'Explore XRD & diffraction in Spectra Hall' },
    ],
    'p07-cat04': [
      { key: 'atlas', zh: '浏览生物大分子结构入口', en: 'Browse biomolecular structure portals' },
      { key: 'spectra', zh: '查看冷冻电镜与生物大分子谱图', en: 'See cryo-EM & biomolecular NMR spectra' },
    ],
    'p08-cat05': [
      { key: 'atlas', zh: '浏览药物活性与化学空间库', en: 'Explore drug bioactivity & chemical space' },
      { key: 'lab', zh: '在 AI 实验室筛选候选分子', en: 'Screen candidate molecules in AI Lab' },
    ],
    'p09-cat06-07': [
      { key: 'atlas', zh: '查找代谢物与反应通路数据库', en: 'Find metabolite & reaction databases' },
      { key: 'spectra', zh: '对照质谱、GC-MS 与 LC-MS 解谱', en: 'Check MS, GC-MS & LC-MS in Spectra Hall' },
    ],
    'p10-cat08': [
      { key: 'spectra', zh: '91 种分析方法的谱图与演示', en: '91 analytical methods & live demos' },
      { key: 'atlas', zh: '查看光谱与波谱数据库入口', en: 'Browse spectroscopy database entries' },
    ],
    'p11-cat09': [
      { key: 'lab', zh: '在 AI 实验室体验分子闭环验证', en: 'Run closed-loop molecule checks in AI Lab' },
      { key: 'atlas', zh: '浏览分子与催化机器学习数据集', en: 'Browse molecular & catalysis ML datasets' },
    ],
    'p11b-cat09b': [
      { key: 'atlas', zh: '查看材料 ML 数据集与工具链', en: 'Browse materials ML datasets & tools' },
      { key: 'lab', zh: '在 AI 实验室测试分子与性质', en: 'Test molecules & properties in AI Lab' },
    ],
    'p12-cat10a': [
      { key: 'lab', zh: '在 AI 实验室联动计算与验证', en: 'Combine AI proposals with computation' },
      { key: 'atlas', zh: '对比量化与分子动力学计算引擎', en: 'Compare QC & dynamics compute engines' },
    ],
    'p13-cat10b': [
      { key: 'atlas', zh: '查看分析工具与工作流平台', en: 'Browse analysis & workflow platforms' },
      { key: 'catalog', zh: '按任务检索开源工作流工具', en: 'Search workflow tools in Catalog' },
    ],
    'p14-cat11': [
      { key: 'catalog', zh: '检索社区、教程与中文入口', en: 'Search communities & learning portals' },
      { key: 'atlas', zh: '浏览第 11 类社区资源卡片', en: 'Browse Category 11 community cards' },
    ],
    'p14b-cat12': [
      { key: 'atlas', zh: '浏览量化程序与方法库条目', en: 'Browse QC programs & method libraries' },
      { key: 'lab', zh: '在 AI 实验室做分子性质核验', en: 'Verify molecular properties in AI Lab' },
    ],
    'p14c-cat13': [
      { key: 'atlas', zh: '查看周期体系与凝聚态软件库', en: 'Browse periodic & condensed-matter codes' },
      { key: 'catalog', zh: '检索固体物理与能带计算资源', en: 'Search solid-state & band-structure tools' },
    ],
    'p14d-cat14': [
      { key: 'atlas', zh: '查看波函数分析与动力学程序', en: 'Browse wavefunction & dynamics tools' },
      { key: 'spectra', zh: '对照光谱特征与激发态谱图', en: 'Compare spectral signatures in Spectra Hall' },
    ],
    'p14e-cat15': [
      { key: 'catalog', zh: '检索量子化学课程与教材资源', en: 'Search quantum courses & textbooks' },
      { key: 'atlas', zh: '浏览第 15 类教学资源列表', en: 'Browse Category 15 learning resources' },
    ],
    'p14f-cat16': [
      { key: 'atlas', zh: '查看量子计算与量子化学算法库', en: 'Browse quantum computing & algorithm tools' },
      { key: 'lab', zh: '在 AI 实验室探索分子设计流程', en: 'Explore molecular design in AI Lab' },
    ],
    'p11c-cat17': [
      { key: 'lab', zh: '在 AI 实验室体验科学大模型闭环', en: 'Try LLM-assisted design in AI Lab' },
      { key: 'catalog', zh: '检索科学语言与多模态模型入口', en: 'Search science LLM & multimodal entries' },
    ],
    'p15-integration': [
      { key: 'atlas', zh: '查看已接入适配器与 Agent 工程', en: 'Inspect live adapters & Agent Engineering' },
      { key: 'catalog', zh: '按接入状态筛选全部资源', en: 'Filter resources by integration status' },
    ],
    'p16-critique': [
      { key: 'atlas', zh: '核对各库的许可与访问边界', en: 'Verify licences & access limits in Atlas' },
      { key: 'catalog', zh: '按免费/订阅标签交叉核验', en: 'Cross-check free & subscription tags' },
    ],
    'p17-glossary': [
      { key: 'catalog', zh: '用术语关键词搜索全站资源', en: 'Search the full catalog by key terms' },
      { key: 'atlas', zh: '回到数据库图谱按层查阅', en: 'Return to the layered Database Atlas' },
      { key: 'spectra', zh: '查阅分析谱图与实验方法', en: 'Explore analytical spectra & methods' },
    ],
  };
  // The handbook ships in Chinese (guides-zh.js) and English (guides-en.js), loading only the active site language per page load.
  // Picking a language in #guide-lang switches the whole site via shared-nav.js so chrome and module handoffs stay in sync.
  const siteLang = document.documentElement.lang === 'en' ? 'en' : 'zh';
  function readBundle() {
    if (siteLang === 'en') {
      const en = window.CHEMDB_GUIDES_EN;
      if (en && Array.isArray(en.guides) && en.guides.length) {
        return { guideLang: 'en', guides: en.guides, labels: en.labels };
      }
    }
    const zh = window.CHEMDB_CONTENT && window.CHEMDB_CONTENT.guides;
    if (Array.isArray(zh) && zh.length) {
      return { guideLang: 'zh', guides: zh, labels: guideLabels };
    }
    return null;
  }
  let started = false;
  function start() {
    if (started) return;
    const bundle = readBundle();
    if (!bundle) return;
    started = true;
    const { guideLang, guides, labels } = bundle;
    const guideText = () => ({ list: guides, labels });
    const isMobileToc = () => window.matchMedia && window.matchMedia('(max-width: 600px)').matches;
    function scrollActiveTocIntoView() {
      const active = $('#guide-toc [data-guide].active');
      if (!active) return;
      if (isMobileToc() && !$('#guide-toc').classList.contains('is-open')) return;
      active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    function setMobileTocOpen(open) {
      const toc = $('#guide-toc'), toggle = $('#guide-toc-toggle');
      if (!toc || !toggle) return;
      toc.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
      if (open) scrollActiveTocIntoView();
    }
    function setGuideLang(lang) {
      if ((lang !== 'zh' && lang !== 'en') || lang === guideLang) return;
      if (typeof window.MolAstriaSwitchLang === 'function') {
        window.MolAstriaSwitchLang(lang);
        return;
      }
      const btn = $('#cr-lang');
      if (btn) btn.click();
    }
    function renderModules() {
      const el = $('#guide-modules');
      if (!el) return;
      const id = guides[guideIndex].id;
      const items = CHAPTER_MODULES[id] || CHAPTER_MODULES['p00-cover'];
      const ui = UI[guideLang] || UI.zh;
      const langAttr = guideLang === 'en' ? 'en' : 'zh-CN';
      el.lang = langAttr;
      el.setAttribute('aria-label', ui.handoffAria);
      el.innerHTML = `<div class="guide-modules-head">${escape(ui.handoffTitle)}</div><div class="guide-modules-links">${items.map(item => {
        const mod = MODULES[item.key];
        const name = mod[guideLang] || mod.zh;
        const desc = item[guideLang] || item.zh;
        return `<a class="guide-mod-link" href="${mod.href}"><span class="guide-mod-name">${escape(name)} <i class="ico-ext" aria-hidden="true"></i></span><span class="guide-mod-desc">${escape(desc)}</span></a>`;
      }).join('')}</div>`;
    }
    function renderGuide() {
      const { list, labels: activeLabels } = guideText();
      const ui = UI[guideLang] || UI.zh;
      const langAttr = guideLang === 'en' ? 'en' : 'zh-CN';
      const progressText = `${String(guideIndex+1).padStart(2,'0')} / ${guides.length} · ${activeLabels[guideIndex]}`;
      $('#guide-lang').hidden = false;
      $('#guide-lang').setAttribute('aria-label', ui.langGroup);
      $$('[data-guide-lang]').forEach(b => { b.classList.toggle('active', b.dataset.guideLang === guideLang); b.setAttribute('aria-pressed', String(b.dataset.guideLang === guideLang)); });
      $('#guide-toc').lang = $('#guide-article').lang = $('#reader-progress').lang = langAttr;
      $('#guide-toc').setAttribute('aria-label', ui.tocLabel);
      const toc = $('#guide-toc');
      const tocFocused = toc.contains(document.activeElement);
      const existing = [...toc.querySelectorAll('button[data-guide]')];
      if (existing.length === list.length) {
        existing.forEach((btn, i) => {
          const active = i === guideIndex;
          btn.classList.toggle('active', active);
          if (active) btn.setAttribute('aria-current', 'true');
          else btn.removeAttribute('aria-current');
          if (toc.dataset.lang !== guideLang) {
            btn.innerHTML = `<span>${String(i + 1).padStart(2, '0')}</span>${escape(activeLabels[i])}`;
          }
        });
      } else {
        toc.innerHTML = list.map((g, i) => `<button type="button" data-guide="${i}" class="${i === guideIndex ? 'active' : ''}" ${i === guideIndex ? 'aria-current="true"' : ''}><span>${String(i + 1).padStart(2, '0')}</span>${escape(activeLabels[i])}</button>`).join('');
      }
      toc.dataset.lang = guideLang;
      if (tocFocused && !toc.contains(document.activeElement)) {
        toc.querySelector(`button[data-guide="${guideIndex}"]`)?.focus({ preventScroll: true });
      }
      const tocToggle = $('#guide-toc-toggle');
      if (tocToggle) {
        tocToggle.lang = langAttr;
        tocToggle.innerHTML = `<span class="guide-toc-toggle-title">${escape(progressText)}</span><span class="guide-toc-toggle-meta">${escape(ui.tocToggle)} <span class="guide-toc-chevron" aria-hidden="true">▾</span></span>`;
      }
      // Source HTML is bundled locally; remove active content before displaying it.
      const doc = new DOMParser().parseFromString(list[guideIndex].html,'text/html');
      doc.querySelectorAll('script,iframe,object,embed,style,link,base,meta,form').forEach(n=>n.remove());
      doc.querySelectorAll('*').forEach(n=>[...n.attributes].forEach(a=>{if(/^on/i.test(a.name)||(/^(href|src)$/i.test(a.name)&&/^\s*(javascript|data):/i.test(a.value)))n.removeAttribute(a.name);}));
      doc.querySelectorAll('a[href]').forEach(a=>{if(/^https?:/.test(a.getAttribute('href'))){a.target='_blank';a.rel='noopener noreferrer';}});
      $('#guide-article').innerHTML = doc.body.innerHTML;
      $('#reader-progress').textContent = progressText;
      const printBtn = $('#print-guide');
      printBtn.lang = langAttr;
      printBtn.innerHTML = `${escape(ui.print)} <i class="ico-ext" aria-hidden="true"></i>`;
      const prevBtn = $('#guide-prev'), nextBtn = $('#guide-next');
      prevBtn.lang = nextBtn.lang = langAttr;
      prevBtn.innerHTML = `<i class="ico-ext ico-left" aria-hidden="true"></i> ${escape(ui.prev)}`;
      nextBtn.innerHTML = `${escape(ui.next)} <i class="ico-ext ico-right" aria-hidden="true"></i>`;
      prevBtn.disabled = guideIndex===0; nextBtn.disabled = guideIndex===guides.length-1;
      renderTry();
      renderModules();
      scrollActiveTocIntoView();
    }
    // 动手算：按章节 id 在正文后面接一段能在浏览器里运行的 Python（viewer/pyrun.js 运行，程序在 viewer/py-examples.js）。
    // 这块在 .guide-article 外面，标 translate="no" 并跟随手册语言切换。每章的框只建一次，换章时藏起来，切语言时只改说明文字，改过的代码和输出都留着。
    const TRY = {
      'p12-cat10a': {
        example: 'h2',
        zh: {
          title: '动手算：自己写一个 Hartree–Fock',
          intro: '这一章的计算引擎（ORCA、Psi4、Gaussian 等）做的第一件事都是自洽场（SCF）。下面是一段完整的 Python 程序：用 STO-3G 基组对 H₂ 做限制性 Hartree–Fock。积分按 Szabo 和 Ostlund《Modern Quantum Chemistry》第 3 章的闭式公式写（重叠、动能、核吸引、双电子积分和 Boys 函数 F₀），用对称正交化 S^(−1/2)，迭代到能量不再变化，最后扫一遍键长画出势能曲线。',
          tip: '改开头的 R 再运行，看能量怎么变；把 MOLECULE 改成 "HeH+"，能看到要迭代好几轮的 SCF。远处的曲线还会告诉你限制性 Hartree–Fock 为什么拆不开 H₂。程序只在你的浏览器里运行，不上传。',
          credit: '参考值：R = 1.4 bohr 时 Szabo 和 Ostlund 给出约 −1.1167 hartree，PySCF 用同样的 STO-3G 算得 −1.116714。写法参照 psi4numpy 的教学程序（BSD-3-Clause），代码是 MolAstria 自己写的。',
        },
        en: {
          title: 'Try it: write your own Hartree–Fock',
          intro: 'The first thing every engine in this chapter (ORCA, Psi4, Gaussian and the rest) does is a self-consistent field (SCF). Below is a complete Python program: restricted Hartree–Fock for H₂ in the STO-3G basis. The integrals follow the closed forms in chapter 3 of Szabo and Ostlund’s Modern Quantum Chemistry (overlap, kinetic, nuclear attraction, two-electron integrals and the Boys function F₀); it uses symmetric orthogonalisation S^(−1/2), iterates until the energy stops changing, and finally scans the bond length to draw the potential energy curve.',
          tip: 'Change R at the top and run again to see how the energy moves; set MOLECULE to "HeH+" to watch an SCF that needs several iterations. The far end of the curve also shows why restricted Hartree–Fock cannot pull H₂ apart. The program runs only in your browser and nothing is uploaded.',
          credit: 'Reference values: at R = 1.4 bohr Szabo and Ostlund give about −1.1167 hartree, and PySCF with the same STO-3G basis gives −1.116714. The approach follows the psi4numpy teaching programs (BSD-3-Clause); the code is MolAstria’s own.',
        },
        link: ['https://github.com/psi4/psi4numpy', 'psi4numpy'],
      },
    };
    const tryBoxes = {};
    function syncTryCopy(box, spec) {
      const copy = spec[guideLang] || spec.zh;
      box.lang = guideLang === 'en' ? 'en' : 'zh-CN';
      box.querySelector('.guide-try-title').textContent = copy.title;
      box.querySelector('.guide-try-intro').textContent = copy.intro;
      box.querySelector('.guide-try-tip').textContent = copy.tip;
      box.querySelector('.guide-try-credit').textContent = copy.credit + ' ';
    }
    function renderTry() {
      const id = guides[guideIndex].id;
      for (const [k, box] of Object.entries(tryBoxes)) box.hidden = k !== id;
      const spec = TRY[id], ex = spec && window.MOLASTRIA_PY_EXAMPLES && window.MOLASTRIA_PY_EXAMPLES[spec.example];
      if (!spec) return;
      if (tryBoxes[id]) {
        syncTryCopy(tryBoxes[id], spec);
        return;
      }
      if (!ex || !window.MolAstriaPy) return;
      const box = document.createElement('section');
      box.className = 'guide-try'; box.dataset.try = id; box.setAttribute('aria-labelledby', `try-${id}-h`);
      box.setAttribute('translate', 'no');
      box.innerHTML = `<p class="guide-try-k" translate="no">TRY IT</p><h2 id="try-${id}-h" class="guide-try-title"></h2><p class="guide-try-intro"></p><p class="guide-try-tip"></p><div class="guide-try-run"></div>`
        + `<p class="guide-try-note"><span class="guide-try-credit"></span><a href="${spec.link[0]}" target="_blank" rel="noopener noreferrer" translate="no">${escape(spec.link[1])} <i class="ico-ext" aria-hidden="true"></i></a></p>`;
      syncTryCopy(box, spec);
      $('#guide-article').after(box);
      tryBoxes[id] = box;
      window.MolAstriaPy.mount(box.querySelector('.guide-try-run'), { code: ex.code, packages: ex.packages, name: ex.name, plot: true });
    }
    function selectGuide(index) {
      const nextIndex = Math.max(0, Math.min(index, guides.length - 1));
      const changed = nextIndex !== guideIndex;
      guideIndex = nextIndex;
      if (isMobileToc()) setMobileTocOpen(false);
      renderGuide(); window.MolAstriaActivity?.('read');
      const nextHash = `#${guides[guideIndex].id}`;
      try {
        if (changed && location.hash !== nextHash) history.pushState(null, '', nextHash);
        else history.replaceState(null, '', nextHash);
      } catch { /* ignore */ }
      $('#view-guide .page-intro').scrollIntoView({behavior:'smooth',block:'start'});
    }
    document.addEventListener('click',e=>{
      const g=e.target.closest('[data-guide]');if(g){selectGuide(Number(g.dataset.guide));return;}
      const gl=e.target.closest('[data-guide-lang]');if(gl){setGuideLang(gl.dataset.guideLang);return;}
      if(e.target.closest('#guide-toc-toggle')){setMobileTocOpen(!$('#guide-toc').classList.contains('is-open'));}
    });
    $('#guide-prev').onclick=()=>selectGuide(guideIndex-1);$('#guide-next').onclick=()=>selectGuide(guideIndex+1);
    $('#print-guide').onclick=()=>window.print();
    // #<chapter id> opens that chapter; an empty hash returns to chapter 1; any other hash (the skip link's #main) leaves the open chapter alone.
    function readHash(scroll){
      let raw = '';
      try { raw = decodeURIComponent(location.hash.slice(1)); } catch { raw = location.hash.slice(1); }
      const i = raw ? guides.findIndex(g => g.id === raw) : 0;
      if (i < 0 && scroll) return;
      const nextIndex = i >= 0 ? i : 0;
      if (scroll && nextIndex === guideIndex) return;
      guideIndex = nextIndex;
      renderGuide();
      scrollActiveTocIntoView();
      if (scroll) window.scrollTo({top: 0, behavior: 'smooth'});
    }
    window.addEventListener('popstate', () => readHash(true));
    window.addEventListener('hashchange', () => readHash(true));
    readHash(false);
  }
  function boot() {
    if (readBundle()) { start(); return; }
    const s = window.__CHEM_GUIDE_SCRIPT__;
    if (s && !s.__ok && !s.__err) {
      s.addEventListener('load', () => { s.__ok = 1; start(); }, { once: true });
      s.addEventListener('error', () => { s.__err = 1; }, { once: true });
      return;
    }
    const fallback = document.createElement('script');
    fallback.src = siteLang === 'en' ? '../atlas/guides-en.js' : '../atlas/guides-zh.js';
    fallback.onload = start;
    document.head.appendChild(fallback);
  }
  boot();
})();
