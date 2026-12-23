/* Homepage above-the-fold four-persona entry router (#persona-router) and community starter bar (#hero-chat-bar).
   Persists the chosen persona in localStorage (molastria-persona), updates three tailored starting modules plus one
   matching discussion room and two clickable starter prompts, and notifies #ct-groups (home-contents.js) to highlight
   matching sections without hiding the full catalog. The first row is one suggestion only: the guided route that suits
   the role (start/), or, for someone who has been here before, the next step of the route they were on.
   Bilingual (zh-CN / en) inside translate="no" containers. */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'molastria-persona';
  const DEFAULT_ID = 'compchem';

  const PERSONAS = Object.freeze([
    {
      id: 'learner',
      route: { id: 'zero', zh: '从零开始：计算化学到底在算什么', en: 'From zero: what computational chemistry computes' },
      zh: '新手与学生',
      en: 'Learners',
      room: 'study',
      roomZh: '学习与课程讨论室',
      roomEn: 'Study & courses room',
      links: [
        { href: 'chemistry/computational/index.html', zh: '计算化学七章', en: 'Comp chem in 7 chapters' },
        { href: 'chemistry/index.html', zh: '十四门化学', en: '14 chemistry halls' },
        { href: 'qchem/index.html', zh: '边玩边学的小游戏', en: 'Learn by playing' }
      ],
      sections: ['start', 'chemistry', 'glossary', 'dft', 'videos', 'learn', 'review', 'qchem', 'shelf', 'spectra', 'manual', 'chat']
    },
    {
      id: 'compchem',
      route: { id: 'dft', zh: '把 DFT 算对，而不只是算出来', en: 'Do DFT right, not just do DFT' },
      zh: '计算化学研究者',
      en: 'Comp Chem',
      room: 'qc',
      roomZh: '量子化学与 DFT 讨论室',
      roomEn: 'Quantum chemistry & DFT',
      links: [
        { href: 'spectra/index.html', zh: '谱图馆', en: 'Spectra Hall' },
        { href: 'workbench/index.html', zh: '计算工作台', en: 'Workbench' },
        { href: 'code/index.html', zh: '开源代码台', en: 'Code Desk' }
      ],
      sections: ['molecule', 'workbench', 'code', 'clinic', 'dft', 'reaction', 'md', 'spectra', 'group', 'tensor', 'photochem', 'atlas', 'chat']
    },
    {
      id: 'mlai',
      route: { id: 'mlip', zh: '机器学习势：从道理到自己跑', en: 'ML potentials: from the idea to your own run' },
      zh: 'AI 与模型研究者',
      en: 'ML & AI',
      room: 'mlip',
      roomZh: '机器学习势与模型讨论室',
      roomEn: 'ML potentials & models',
      links: [
        { href: 'open-models/index.html', zh: '开放模型馆', en: 'Open Model Hall' },
        { href: 'models/index.html', zh: '模型接口', en: 'Model API' },
        { href: 'lab/index.html', zh: 'AI 实验室', en: 'AI Lab' }
      ],
      sections: ['openmodels', 'models', 'chemml', 'nequip', 'nwf', 'aimath', 'world', 'protein', 'scimodels', 'lab', 'chat']
    },
    {
      id: 'builder',
      route: { id: 'aichem', zh: '用 AI 做化学研究', en: 'Do chemistry research with AI' },
      zh: '工具与 Agent 开发者',
      en: 'Builders',
      room: 'software',
      roomZh: '软件与报错求助讨论室',
      roomEn: 'Software help room',
      links: [
        { href: 'atlas/index.html#agent', zh: 'Agent 工程', en: 'Agent Engineering' },
        { href: 'api/index.html', zh: '开放数据接口', en: 'Open Data API' },
        { href: 'open-chem-index/index.html', zh: '化学软件图谱', en: 'Software Atlas' }
      ],
      sections: ['agent', 'api', 'openchemindex', 'train', 'extract', 'paper', 'programming', 'download', 'network', 'chat']
    }
  ]);

  const byId = (id) => PERSONAS.find((p) => p.id === id) || PERSONAS.find((p) => p.id === DEFAULT_ID);
  const tabId = (id) => `pr-tab-${id}`;

  // With site data blocked, even naming localStorage throws.
  const storeOf = (storage) => { try { return storage || (typeof localStorage !== 'undefined' ? localStorage : null); } catch { return null; } };

  function readSaved(storage) {
    const store = storeOf(storage);
    if (!store) return DEFAULT_ID;
    try {
      const v = store.getItem(STORAGE_KEY);
      return PERSONAS.some((p) => p.id === v) ? v : DEFAULT_ID;
    } catch { return DEFAULT_ID; }
  }

  function writeSaved(id, storage) {
    const store = storeOf(storage);
    if (!store || !PERSONAS.some((p) => p.id === id)) return false;
    try { store.setItem(STORAGE_KEY, id); return true; } catch { return false; }
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { STORAGE_KEY, DEFAULT_ID, PERSONAS, byId, tabId, readSaved, writeSaved };
    return;
  }

  const router = document.getElementById('persona-router');
  if (!router) return;

  const en = document.documentElement.lang === 'en';
  const t = (zh, e) => (en ? e : zh);
  const S = window.MOLASTRIA_CHAT_STARTERS;
  const tabList = router.querySelector('[role="tablist"]');
  const linksBox = document.getElementById('pr-links');
  const roomLink = document.getElementById('pr-room-link');
  const titleEl = document.getElementById('pr-title');
  const chatBar = document.getElementById('hero-chat-bar');
  const chatTitle = document.getElementById('hcb-title');
  const chatPrompts = document.getElementById('hcb-prompts');
  const pillText = document.getElementById('chat-pill-text');

  let current = readSaved();

  function mk(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function arrow() {
    const el = mk('i', 'pr-arr ico-ext');
    el.setAttribute('aria-hidden', 'true');
    return el;
  }

  function emitPersona(p) {
    window.MolAstriaPersona = {
      id: p.id,
      sections: p.sections,
      PERSONAS,
      select
    };
    window.dispatchEvent(new CustomEvent('molastria:persona', { detail: { id: p.id, sections: p.sections, label: en ? p.en : p.zh } }));
  }

  // ── One suggestion: a route for this role, or the next step for someone coming back
  const routeLink = document.getElementById('pr-route');
  let next = null;
  function paintRoute() {
    if (!routeLink) return;
    const r = byId(current).route;
    routeLink.href = next ? next.href : `start/index.html#path-${r.id}`;
    routeLink.classList.toggle('is-next', !!next);
    const body = mk('span', 'pr-route-b');
    body.append(mk('small', '', next ? next.note : t('不知道从哪开始？照着这条路线走', 'Not sure where to begin? Follow this route')), mk('b', '', next ? next.title : en ? r.en : r.zh));
    routeLink.replaceChildren(body, arrow());
    routeLink.lastChild.classList.add('ico-right');
  }
  // Only a visitor who has ticked a step or read a chapter pays for these two files.
  function findNext() {
    let some = false;
    try { some = Object.keys(localStorage).some((k) => /^molastria-(start|play|chem|macro|optics|quasi|phonon|group|md|catalyst|dft|reaction|em|tensor|photochem|nequip|chemml|world|protein|nwf|chiral|aim|read)$/.test(k)); } catch { return; }
    if (!some) return;
    const add = (src) => new Promise((ok, no) => { const el = document.createElement('script'); el.src = src; el.onload = ok; el.onerror = no; document.head.append(el); });
    add('start/start-core.js').then(() => add('start/start-paths.js')).then(() => {
      const C = window.MOLASTRIA_START_CORE, D = window.MOLASTRIA_START_PATHS;
      const read = (key) => { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } };
      const state = C.migrate(read(C.KEY)), got = C.resume(D.paths, state, read), i = en ? 1 : 0;
      // 没在走某条路线的人：接着读上次读到一半的那个栏目
      if (!got || !state.on) return add('start/start-chapters.js').then(() => {
        const r = C.reading(window.MOLASTRIA_CHAPTERS, read)[0];
        if (r) next = { href: r.href, title: r.title[i], note: t(`接着读 · ${r.section[0]} · 已读 ${r.read} / ${r.total} 章`, `Keep reading · ${r.section[1]} · ${r.read} of ${r.total} chapters read`) };
        else if (got) return routeStep();
        paintRoute();
      });
      return routeStep();
      function routeStep() {
      const step = got.path.steps[got.at.next];
      next = { href: step.href, title: step.t[i], note: t(`接着上次 · ${got.path.t[0]} · 第 ${got.at.next + 1} 步，共 ${got.at.total} 步`, `Pick up where you left off · ${got.path.t[1]} · step ${got.at.next + 1} of ${got.at.total}`) };
      paintRoute();
      }
    }).catch(() => { /* the suggestion for the role stays */ });
  }
  // 首屏最后一行：这个月新增了什么（文字由 tools/build-home.mjs 写进 HTML），点了打开更新面板，不离开这一页
  const fresh = document.getElementById('hero-new');
  if (fresh) {
    if (en) { try { const [a, b] = JSON.parse(fresh.dataset.en); fresh.querySelector('b').textContent = a; fresh.querySelector('span').textContent = b; } catch { /* keeps the Chinese line */ } }
    fresh.addEventListener('click', (e) => { if (!window.MolAstriaOpenUpdates || e.metaKey || e.ctrlKey) return; e.preventDefault(); window.MolAstriaOpenUpdates({ opener: fresh }); });
  }

  if (document.readyState === 'complete') findNext(); else window.addEventListener('load', findNext, { once: true });

  function render(id, persist) {
    const p = byId(id);
    current = p.id;
    if (persist) writeSaved(p.id);

    if (titleEl) titleEl.textContent = t('按研究角色快速进入', 'Quick start by research role');
    if (roomLink) {
      roomLink.href = `chat/index.html#r-${p.room}`;
      roomLink.replaceChildren(
        mk('span', '', en ? p.roomEn : p.roomZh),
        arrow()
      );
    }

    if (tabList) {
      tabList.setAttribute('aria-label', t('研究角色选择', 'Choose your research role'));
      const tabs = [...tabList.querySelectorAll('[role="tab"]')];
      tabs.forEach((btn, idx) => {
        const item = PERSONAS[idx];
        if (!item) return;
        const active = item.id === p.id;
        btn.id = tabId(item.id);
        btn.dataset.persona = item.id;
        btn.textContent = en ? item.en : item.zh;
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
        btn.setAttribute('aria-controls', 'pr-links');
        btn.tabIndex = active ? 0 : -1;
      });
    }

    if (linksBox) {
      linksBox.setAttribute('aria-labelledby', tabId(p.id));
      const nodes = p.links.map((item) => {
        const a = mk('a', 'pr-link');
        a.href = item.href;
        a.append(mk('span', 'pr-link-t', en ? item.en : item.zh), arrow());
        return a;
      });
      linksBox.replaceChildren(...nodes);
    }

    paintRoute();

    if (chatBar) {
      if (chatTitle) chatTitle.textContent = t('讨论室 · 热门起步问题', 'Discussion · Starter prompts');
      if (pillText && !pillText.dataset.live) {
        pillText.textContent = t('进入讨论室（免登录浏览）', 'Enter rooms (read without sign-in)');
      }
      if (chatPrompts && S) {
        const list = S.startersFor(p.room, en).slice(0, 2);
        const btns = list.map((prompt) => {
          const a = mk('a', 'hcb-prompt', prompt), answer = S.answerFor?.(prompt);
          // 站里已经有答案的问题直接带去答案，别让人到空房间里再问一遍
          a.href = answer || `chat/index.html#r-${p.room}`;
          if (answer) a.append(' ', mk('small', 'hcb-ans', t('有解答', 'answered')));
          else a.addEventListener('click', () => { S.saveDraft(p.room, prompt); });
          return a;
        });
        chatPrompts.replaceChildren(...btns);
      }
    }

    emitPersona(p);
  }

  function select(id) {
    render(id, true);
  }

  if (tabList) {
    tabList.addEventListener('click', (e) => {
      const btn = e.target.closest('[role="tab"][data-persona]');
      if (!btn) return;
      select(btn.dataset.persona);
    });
    tabList.addEventListener('keydown', (e) => {
      const tabs = [...tabList.querySelectorAll('[role="tab"]')];
      const i = tabs.indexOf(document.activeElement);
      if (i < 0) return;
      let next = -1;
      if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabs.length - 1;
      if (next < 0) return;
      e.preventDefault();
      tabs[next].focus();
      select(tabs[next].dataset.persona);
    });
  }

  render(current, false);
})(typeof window !== 'undefined' ? window : globalThis);
