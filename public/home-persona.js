/* Homepage above-the-fold four-persona entry router (#persona-router) and community starter bar (#hero-chat-bar).
   Persists the chosen persona in localStorage (molastria-persona), updates three tailored starting modules plus one
   matching discussion room and two clickable starter prompts, and notifies #ct-groups (home-contents.js) to highlight
   matching sections without hiding the full catalog. Bilingual (zh-CN / en) inside translate="no" containers. */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'molastria-persona';
  const DEFAULT_ID = 'compchem';

  const PERSONAS = Object.freeze([
    {
      id: 'learner',
      zh: '新手与学生',
      en: 'Learners',
      room: 'study',
      roomZh: '学习与课程讨论室',
      roomEn: 'Study & courses room',
      links: [
        { href: 'manual/index.html', zh: '说明讲解手册', en: 'Handbook' },
        { href: 'chemistry/index.html', zh: '化学学科馆', en: 'Chemistry Halls' },
        { href: 'learn/index.html', zh: '研习台 AI 家教', en: 'Study Desk' }
      ],
      sections: ['manual', 'chemistry', 'videos', 'learn', 'review', 'qchem', 'shelf', 'spectra', 'nmr', 'chat']
    },
    {
      id: 'compchem',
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
      sections: ['workbench', 'code', 'dft', 'reaction', 'md', 'spectra', 'group', 'tensor', 'photochem', 'atlas', 'chat']
    },
    {
      id: 'mlai',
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
      sections: ['openmodels', 'models', 'chemml', 'nequip', 'aimath', 'world', 'protein', 'scimodels', 'lab', 'chat']
    },
    {
      id: 'builder',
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

  function readSaved(storage) {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return DEFAULT_ID;
    try {
      const v = store.getItem(STORAGE_KEY);
      return PERSONAS.some((p) => p.id === v) ? v : DEFAULT_ID;
    } catch { return DEFAULT_ID; }
  }

  function writeSaved(id, storage) {
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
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

    if (chatBar) {
      if (chatTitle) chatTitle.textContent = t('讨论室 · 热门起步问题', 'Discussion · Starter prompts');
      if (pillText && !pillText.dataset.live) {
        pillText.textContent = t('进入讨论室（免登录浏览）', 'Enter rooms (read without sign-in)');
      }
      if (chatPrompts && S) {
        const list = S.startersFor(p.room, en).slice(0, 2);
        const btns = list.map((prompt) => {
          const a = mk('a', 'hcb-prompt', prompt);
          a.href = `chat/index.html#r-${p.room}`;
          a.addEventListener('click', () => { S.saveDraft(p.room, prompt); });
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
