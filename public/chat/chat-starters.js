/* Curated bilingual starter prompts for MolAstria official discussion rooms, shared by the homepage
   persona router, homepage chat card fallback, and /chat/ empty & offline states.
   Pure data + localStorage draft helper, no DOM dependencies.
   Browser: window.MOLASTRIA_CHAT_STARTERS; Node: module.exports. */
(function (root) {
  'use strict';

  const DRAFT_KEY = 'molastria-chat-draft';
  const ROOM_ID = /^[a-z0-9_-]{1,40}$/i;
  const isRoomId = (v) => typeof v === 'string' && ROOM_ID.test(v) && v !== '__proto__';

  const ROOMS = [
    { id: 'lobby', zh: '大厅', en: 'Lobby' },
    { id: 'qc', zh: '量子化学与 DFT', en: 'Quantum chemistry & DFT' },
    { id: 'mlip', zh: '机器学习势与模型', en: 'ML potentials & models' },
    { id: 'software', zh: '软件与报错求助', en: 'Software help' },
    { id: 'papers', zh: '论文与预印本', en: 'Papers & preprints' },
    { id: 'study', zh: '学习与课程', en: 'Study & courses' },
    { id: 'site', zh: '站务与反馈', en: 'Site feedback' }
  ];

  const ROOM_MAP = Object.create(null);
  for (const r of ROOMS) ROOM_MAP[r.id] = r;

  /** Three concrete chemistry starter prompts per official room: [中文, English]. */
  const STARTERS = Object.freeze({
    lobby: [
      ['大家最近都在算什么体系？分享一下你常用的软件组合。', 'What system are you computing lately? Share your go-to software stack.'],
      ['刚入门计算化学，从哪一套开源工具练手最顺？', 'New to computational chemistry — which open-source toolchain is best to start with?'],
      ['有没有推荐的分子可视化和出图工作流？', 'Any recommended workflows for molecular visualization and publication figures?']
    ],
    qc: [
      ['ORCA 优化不收敛怎么排查？', 'How do you troubleshoot an ORCA geometry optimization that refuses to converge?'],
      ['r²SCAN-3c 与 B3LYP-D3BJ 怎么选？', 'When should I choose r²SCAN-3c over B3LYP-D3BJ for organic reactions?'],
      ['过渡态虚频很小（-25 cm⁻¹）时怎么确认是不是正确鞍点？', 'How can I verify a transition state when the imaginary frequency is small (-25 cm⁻¹)?']
    ],
    mlip: [
      ['UMA 和 MACE-MP-0 在有机分子构象排序上差别大吗？', 'How do UMA and MACE-MP-0 compare for ranking organic conformer energies?'],
      ['用机器学习势跑吸附能前，需要做哪些 DFT 单点验证？', 'What DFT single-point checks should I run before trusting MLIP adsorption energies?'],
      ['小数据集微调等变势时，怎么避免过拟合和力爆炸？', 'How do you avoid overfitting and force explosions when fine-tuning an equivariant potential?']
    ],
    software: [
      ['ORCA 报错 SCF not converged after 125 cycles 怎么调参数？', 'ORCA failed with SCF not converged after 125 cycles — which keywords help first?'],
      ['PySCF 做溶剂化频率计算时怎么写输入脚本？', 'How do I set up a solvated frequency calculation in PySCF?'],
      ['Gaussian 的 Link 9999 优化振荡一般怎么解？', 'What is the cleanest fix for Gaussian Link 9999 optimization oscillation?']
    ],
    papers: [
      ['这周 ChemRxiv 或 arXiv 有哪篇计算化学预印本值得精读？', 'Which ChemRxiv or arXiv computational chemistry preprint is worth reading this week?'],
      ['最近关于机器学习势基准（如 UniPotBench）的评测怎么看？', 'What do you make of recent MLIP benchmarks such as UniPotBench?'],
      ['怎么快速复现一篇 DFT 论文里的反应能垒表？', 'How do you quickly reproduce a reaction barrier table from a DFT paper?']
    ],
    study: [
      ['从零学密度泛函理论，先看哪几章讲解手册和教材？', 'Learning DFT from scratch — which handbook chapters and textbooks should I read first?'],
      ['怎么直观理解基组叠加误差（BSSE）和弥散函数？', 'What is an intuitive way to understand BSSE and diffuse basis functions?'],
      ['做群论特征标表和红外拉曼选择定则有什么速记方法？', 'Any practical tips for applying character tables to IR and Raman selection rules?']
    ],
    site: [
      ['希望 MolAstria 下一步增加哪类计算化学工具或示例？', 'Which computational chemistry tool or worked example should MolAstria add next?'],
      ['在计算工作台或代码台里遇到了一个格式兼容问题，想反馈一下。', 'I ran into a file-format compatibility issue in the Workbench or Code Desk.'],
      ['某个学科馆或手册章节有翻译或公式排版建议。', 'I have a translation or equation formatting suggestion for a handbook or hall chapter.']
    ]
  });

  /** Questions the site itself already answers (Chinese prompt → address from the site root). The homepage links them there
      instead of to an empty room; in the rooms they stay ordinary starter prompts. */
  const ANSWERS = Object.freeze({
    'ORCA 优化不收敛怎么排查？': 'clinic/index.html?prog=orca#c-opt-step-limit',
    'ORCA 报错 SCF not converged after 125 cycles 怎么调参数？': 'clinic/index.html?prog=orca#c-scf-not-converged',
    'Gaussian 的 Link 9999 优化振荡一般怎么解？': 'clinic/index.html?prog=gaussian#c-opt-step-limit',
    '过渡态虚频很小（-25 cm⁻¹）时怎么确认是不是正确鞍点？': 'clinic/index.html#c-ts-wrong-mode',
    '从零学密度泛函理论，先看哪几章讲解手册和教材？': 'start/index.html#path-dft',
    '刚入门计算化学，从哪一套开源工具练手最顺？': 'start/index.html#path-zero',
    '怎么直观理解基组叠加误差（BSSE）和弥散函数？': 'clinic/index.html#c-bsse'
  });
  /** Address that answers a starter prompt (given in either language), or ''. */
  function answerFor(prompt) {
    for (const list of Object.values(STARTERS)) for (const pair of list) if (pair.includes(prompt)) return ANSWERS[pair[0]] || '';
    return '';
  }

  /** Curated prompts shown on the homepage #chat-card when /chat/summary is unavailable or has zero messages. */
  const HOME_FEATURED = Object.freeze([
    { room: 'qc', zh: STARTERS.qc[0][0], en: STARTERS.qc[0][1] },
    { room: 'mlip', zh: STARTERS.mlip[0][0], en: STARTERS.mlip[0][1] },
    { room: 'software', zh: STARTERS.software[0][0], en: STARTERS.software[0][1] }
  ]);

  function roomMeta(roomId) {
    return (isRoomId(roomId) && ROOM_MAP[roomId]) || ROOM_MAP.lobby;
  }

  function startersFor(roomId, en) {
    const list = (isRoomId(roomId) && STARTERS[roomId]) || STARTERS.lobby;
    const idx = en ? 1 : 0;
    return list.map((pair) => pair[idx]);
  }

  function readDrafts(storage) {
    const out = Object.create(null);
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return out;
    try {
      const raw = JSON.parse(store.getItem(DRAFT_KEY) || '{}');
      const lastUid = JSON.parse(store.getItem('molastria-chat') || '{}')?.uid;
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        for (const [k, v] of Object.entries(raw)) {
          if (!isRoomId(k)) continue;
          if (!lastUid && typeof v === 'string' && v.trim()) out[k] = v;
          else if (v?.owner === '' && typeof v.text === 'string' && v.text.trim()) out[k] = v.text;
        }
      }
    } catch { /* private mode or invalid JSON */ }
    return out;
  }

  function saveDraft(roomId, text, storage) {
    if (!isRoomId(roomId)) return false;
    const clean = typeof text === 'string' ? text.trim() : '';
    const store = storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    if (!store) return false;
    const all = Object.create(null);
    try {
      const raw = JSON.parse(store.getItem(DRAFT_KEY) || '{}');
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        for (const [k, v] of Object.entries(raw)) {
          if (!isRoomId(k)) continue;
          if (typeof v === 'string' && v.trim()) all[k] = v;
          else if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.text === 'string' && v.text.trim()) {
            all[k] = { text: v.text, owner: v.owner };
          }
        }
      }
    } catch { /* private mode or invalid JSON */ }
    if (clean) all[roomId] = { text: clean, owner: '' };
    else delete all[roomId];
    try {
      store.setItem(DRAFT_KEY, JSON.stringify(all));
      return true;
    } catch { return false; }
  }

  const API = { DRAFT_KEY, ROOMS, STARTERS, ANSWERS, HOME_FEATURED, isRoomId, roomMeta, startersFor, answerFor, readDrafts, saveDraft };
  if (typeof module === 'object' && module.exports) module.exports = API;
  else root.MOLASTRIA_CHAT_STARTERS = API;
})(typeof window !== 'undefined' ? window : globalThis);
