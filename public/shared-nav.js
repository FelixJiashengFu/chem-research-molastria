/* Shared header for every module: navigation, light/dark switch and the AI assistant entry.
   Paths work on disk, under any hosting subdirectory, and inside the single-file build. */
(() => {
  const script = document.currentScript;
  const base = window.__CHEM_LINK__ ? new URL(window.__CHEM_LINK__('')) : new URL('.', script.src);
  const link = (path) => String(new URL(path, base));
  const addScript = (path) => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = link(path);
    s.onload = resolve;
    s.onerror = () => reject(new Error(en ? 'Module failed to load' : '模块加载失败'));
    document.head.append(s);
  });
  // CDN libraries: time limit and second host are in viewer/cdn-load.js, which replaces this stand-in on first use.
  const cdn = (k) => (...a) => addScript('viewer/cdn-load.js').then(() => window.MolAstriaCDN[k](...a));
  window.MolAstriaCDN ||= { script: cdn('script'), module: cdn('module'), pick: cdn('pick') };
  const section = document.body.dataset.section || 'search';
  // Hide js-render pages until deferred scripts run; see shared-nav.css.
  document.addEventListener('DOMContentLoaded', () => document.body.classList.add('cr-ready'), { once: true });
  if (document.readyState === 'complete') document.body.classList.add('cr-ready');
  const p2 = (n) => String(n).padStart(2, '0');
  const dk = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  if (!window.MolAstriaActivity) {
    const KINDS = ['learn', 'practice', 'review', 'quiz', 'check', 'play', 'read', 'code', 'other'];
    window.MolAstriaActivity = (kind) => {
      try {
        const k = KINDS.includes(kind) ? kind : 'other';
        let s = null;
        try { s = JSON.parse(localStorage.getItem('molastria-me') || 'null'); } catch { s = null; }
        if (!s || typeof s !== 'object' || Array.isArray(s)) s = { v: 1, days: {}, goal: 4 };
        if (!s.days || typeof s.days !== 'object' || Array.isArray(s.days)) s.days = {};
        const now = new Date(), today = dk(now);
        const day = s.days[today] && typeof s.days[today] === 'object' ? s.days[today] : (s.days[today] = { n: 0, k: {} });
        if (!day.k || typeof day.k !== 'object') day.k = {};
        day.n = Math.min(99999, (Number(day.n) || 0) + 1);
        day.k[k] = Math.min(9999, (Number(day.k[k]) || 0) + 1);
        const old = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 399, 12), oldest = dk(old);
        for (const d of Object.keys(s.days)) if (d < oldest) delete s.days[d];
        localStorage.setItem('molastria-me', JSON.stringify(s));
        window.dispatchEvent(new CustomEvent('molastria:activity', { detail: { kind: k, day: today } }));
      } catch { /* private mode */ }
    };
  }
  // Bilingual groups, pinned links and search. Panels load on first use.
  const en = document.documentElement.lang === 'en';
  const L = (zh, e) => (en ? e : zh);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const GROUPS = [
    { id: 'find', zh: '发现', en: 'Discover', hint: ['找资源、读新论文、看研究版图', 'Find resources, new papers and the research landscape'], items: [
      ['search', 'index.html', '统一搜索', 'Search', '一次搜遍章节、演示、工具和资源目录', 'One search across chapters, demos, tools and resources', 0],
      ['atlas', 'atlas/index.html#resources', '数据库', 'Databases', '按类别浏览数据库与研究资源', 'Browse databases and research resources by category', 0],
      ['openchemindex', 'open-chem-index/index.html', '化学软件图谱', 'Chemistry Software Atlas', '按学科和平台检索 OpenChemIndex 化学工具', 'Find chemistry software by discipline and platform in OpenChemIndex', 1],
      ['network', 'hub/network.html', '网状查询', 'Network', '资源、方法和概念之间的关系网', 'How resources, methods and concepts connect', 0],
      ['research', 'research-atlas/index.html', '研究图谱', 'Research Atlas', '中美大学的数理化研究网络与产业地图', 'Maths, physics and chemistry research networks of US and Chinese universities', 0],
      ['toronto', 'toronto/index.html', '多伦多大学 · AI 化学', 'U of T · AI Chemistry', '加速联盟、八个自驱实验室和 Matter Lab 等组织，附怎样参与', 'The Acceleration Consortium, eight self-driving labs, Matter Lab and more, with ways to take part', 0],
      ['ailabs', 'ai-labs/index.html', '世界 AI 材料实验室', 'AI Materials Labs', '43 家实验室做成了什么，哪些只算出来，附地图和证据等级', 'What 43 labs have made, what is only computed, with a map and evidence labels', 1],
      ['radar', 'radar/index.html', '预印本雷达', 'Preprint Radar', '28 个预印本来源的新论文', 'New papers from 28 preprint servers', 0],
      ['digest', 'digest/index.html', '每周精选', 'Weekly Picks', '每周值得读的计算化学论文和点评', 'Computational chemistry papers worth reading each week, with notes', 0],
      ['news', 'news/index.html', '化学与材料新闻', 'Chemistry News', '最近的重要论文，用图解和演示讲明白', 'Important recent papers, explained with figures and demos', 1],
      ['hub', 'hub/index.html', '论文与社区', 'Papers & Community', '论文快照、论坛和社区讨论', 'Paper snapshots, forums and community threads', 0],
      ['chat', 'chat/index.html', '讨论室', 'Discussion Rooms', '多人实时聊天：七个主题房间，也可以自己开一间', 'Real-time chat: seven topic rooms, or open your own', 0],
    ] },
    { id: 'learn', zh: '学习', en: 'Learn', hint: ['从讲解、视频到 AI 家教和小游戏', 'From explainers and videos to an AI tutor and games'], items: [
      ['start', 'start/index.html', '从这里开始', 'Start Here', '选一个目标，照着排好的步骤走', 'Pick a goal and follow the steps in order', 1],
      ['manual', 'manual/index.html', '讲解手册', 'Handbook', '数据库、程序和教材怎么挑、怎么用，25 章', 'Which databases, programs and books to use, and how, in 25 chapters', 0],
      ['chemistry', 'chemistry/index.html', '化学学科馆', 'Chemistry Disciplines', '从无机、有机到材料、核化学和化工，十四个展馆', 'Fourteen halls, from inorganic and organic to materials, nuclear and chemical engineering', 0, [['无机化学', 'Inorganic', 'chemistry/inorganic/index.html'], ['有机化学', 'Organic', 'chemistry/organic/index.html'], ['物理化学', 'Physical', 'chemistry/physical/index.html'], ['分析化学', 'Analytical', 'chemistry/analytical/index.html']]],
      ['glossary', 'glossary/index.html', '名词解释', 'Glossary', '看不懂的词，一句话讲明白', 'Unfamiliar terms, each in one plain sentence', 1],
      ['videos', 'videos/index.html', '教学视频', 'Videos', 'YouTube 和哔哩哔哩上的课程与教程', 'Courses and tutorials on YouTube and Bilibili', 0],
      ['programming', 'programming/index.html', '编程语言', 'Programming', '计算物理与化学要用的编程语言，从入门到并行', 'The programming languages of computational physics and chemistry, from basics to parallel', 0],
      ['learn', 'learn/index.html', '研习台', 'Study Desk', 'AI 家教：先摸底、画路线、一步一检', 'An AI tutor: probe, plan, then teach step by step', 0],
      ['me', 'me/index.html', '我的学习', 'My Study', '连续打卡、每周目标和各栏目的进度汇在一页', 'Your streak, weekly goal and progress across the site on one page', 0],
      ['review', 'review/index.html', '复习卡片', 'Flashcards', '间隔重复复习术语和学过的知识点', 'Spaced repetition for terms and what you learned', 0],
      ['qchem', 'qchem/index.html', '游乐场', 'Playground', '二十个小游戏，五个是 3D', 'Twenty games, five of them in 3D', 0, [['量子化学计算器', 'Quantum Chemistry Calculator', 'qchem/index.html#lab']]],
      ['shelf', 'shelf/index.html', '书架', 'Bookshelf', '核对过的教材和讲解手册摆成书架，也能放自己的书', 'Checked textbooks and the Handbook on wooden shelves, plus your own books', 0],
      ['pet', 'pet/index.html', '小宠物', 'Pets', '领养一只 3D 吉祥物：摸摸、喂食、陪它玩，升级换装', 'Adopt a 3D mascot: pat it, feed it, play, and dress it up as it levels', 0],
    ] },
    { id: 'explore', zh: '探索', en: 'Explore', hint: ['量子世界与基础科学的前沿', 'Quantum science and the frontiers of fundamental science'], items: [
      ['quantum', 'quantum/index.html', '量子嘉年华', 'Quantum Carnival', '四个展馆：量子物理、计算机、算法、生物学', 'Four pavilions: quantum physics, computers, algorithms and biology', 0, [['量子物理', 'Quantum physics', 'quantum/physics/index.html'], ['量子计算机', 'Quantum computers', 'quantum/computing/index.html'], ['量子算法', 'Quantum algorithms', 'quantum/algorithms/index.html'], ['量子生物学', 'Quantum biology', 'quantum/biology/index.html']]],
      ['fundamental', 'fundamental-science/index.html', '进一步基础科学发现', 'Fundamental Science', '尚未解决的基础问题，每条标明研究状态', 'Open fundamental questions, each with its research status', 0, [['数学基础与探索', 'Mathematical foundations', 'fundamental-science/math/index.html']]],
      ['nmr', 'nmr/index.html', '核磁共振', 'NMR', '核磁的原理、方法和最新技术，附五个演示', 'How NMR works, its methods and newest techniques, with five demos', 1, [['NMRium 谱图处理', 'NMRium processing', 'nmr/nmrium/index.html'], ['逐步解谱讲解', 'Step-by-step walkthroughs', 'nmr/walkthrough/index.html']]],
      ['spectra', 'spectra/index.html', '谱图馆', 'Spectra Hall', '91 种分析方法的谱图怎么来、怎么读，附实测谱和 78 个演示', 'How the spectra of 91 methods arise and how to read them, with measured spectra and 78 demos', 0],
      ['macro', 'macro/index.html', '热、统计与流体', 'Heat, Statistics & Flow', '从热力学、统计力学到流体和临界现象，四章十个演示', 'From thermodynamics and statistical mechanics to flow and critical phenomena: four chapters, ten demos', 0],
      ['optics', 'optics/index.html', '光学', 'Optics', '干涉、衍射、光栅、X 射线晶体学和成像，八章十二个演示', 'Interference, diffraction, gratings, X-ray crystallography and imaging: eight chapters, twelve demos', 0],
      ['quasi', 'quasiparticles/index.html', '准粒子', 'Quasiparticles', '声子、激子、极化子、库珀对和任意子，十二章十三个演示', 'Phonons, excitons, polarons, Cooper pairs and anyons: twelve chapters, thirteen demos', 0, [['声子馆', 'Phonon hall', 'quasiparticles/phonons/index.html']]],
      ['group', 'group-theory/index.html', '群论', 'Group Theory', '对称操作、特征标表、分子振动和空间群，十二章十五个演示，能判定点群', 'Symmetry operations, character tables, vibrations and space groups: twelve chapters, fifteen demos and a point-group finder', 0],
      ['dft', 'dft/index.html', '密度泛函理论', 'Density Functional Theory', '从 Kohn–Sham 方程到选泛函、带隙和 2026 前沿，十章十二个演示', 'From the Kohn–Sham equations to choosing a functional, band gaps and the 2026 frontier: ten chapters, twelve demos', 1, [['E_xc 数学史转盘', 'E_xc history dial', 'dft/history/index.html']]],
      ['reaction', 'reaction/index.html', '反应动力学', 'Reaction Kinetics', '势能面、过渡态、隧穿、同位素效应和催化循环，八章十三个演示', 'Energy surfaces, transition states, tunnelling, isotope effects and catalytic cycles: eight chapters, thirteen demos', 0],
      ['em', 'em/index.html', '电磁学与介电', 'Electromagnetism & Dielectrics', '麦克斯韦方程、介电、溶剂化模型、磁性和 Ewald 求和，十二章十五个演示', 'Maxwell’s equations, dielectrics, solvation models, magnetism and Ewald sums: twelve chapters, fifteen demos', 0],
      ['tensor', 'tensor/index.html', '张量网络与强关联', 'Tensor Networks', '纠缠、矩阵乘积态、DMRG 和 FeMoco，十章十四个演示', 'Entanglement, matrix product states, DMRG and FeMoco: ten chapters, fourteen demos', 0],
      ['photochem', 'photochem/index.html', '光化学与激发态', 'Photochemistry & Excited States', '激发态的来去、电子转移、TADF 和光催化，十一章十五个演示', 'Excited states, electron transfer, TADF and photocatalysis: eleven chapters, fifteen demos', 0],
      ['md', 'md/index.html', '分子动力学与自由能', 'Molecular Dynamics & Free Energy', '积分器、恒温器、力场和自由能计算，十章十二个演示', 'Integrators, thermostats, force fields and free energies: ten chapters, twelve demos', 0],
      ['catalyst', 'catalysts/index.html', '人工催化剂', 'Artificial Catalysts', '笼、MOF、设计酶和单原子：怎么加速，怎么判断是真的，十章十四个演示', 'Cages, MOFs, designed enzymes and single atoms: how they accelerate and how to check the claim, in ten chapters and fourteen demos', 1],
      ['chiral', 'chirality/index.html', '手性与不对称催化', 'Chirality & Asymmetric Catalysis', '2026 年诺贝尔化学奖的主题：ee、非线性效应、自催化，十章', 'The subject of the 2026 Nobel Prize: ee, non-linear effects, autocatalysis, ten chapters', 1],
      ['realms', 'physics-realms/index.html', '物理疆界图', 'Realms of Physics', '42 个物理理论和它们之间的关系图', '42 physical theories and how they connect', 0],
      ['dance', 'dance/index.html', 'Particle/Dance', 'Particle/Dance', '浏览器里的分子动力学实验室：27 套模型、参数扫描和轨迹', 'A molecular dynamics lab in the browser: 27 presets, parameter sweeps and trajectories', 1],
      ['particles', 'particles/index.html', 'GPU 粒子力场', 'GPU Particle HIVE', '用你的显卡实时模拟上万个粒子', 'Simulate tens of thousands of particles live on your GPU', 1],
      ['vision', 'vision/index.html', '愿景：工业革命2.5', 'Vision: Industrial Revolution 2.5', '站长的文章，和 MolAstria 接下来能做什么', 'The operator’s essay, and what MolAstria can do next', 0],
    ] },
    { id: 'models', zh: '模型与 AI', en: 'Models & AI', hint: ['科学模型、在线计算和 AI 研究流程', 'Science models, online computing and AI research workflows'], items: [
      ['openmodels', 'open-models/index.html', '开放模型馆', 'Open Model Hall', 'Meta、DeepMind、微软、英伟达等 15 家机构的开放科学模型', 'Open science models from Meta, DeepMind, Microsoft, NVIDIA and 11 more', 0, [['Meta', 'Meta', 'meta/index.html'], ['Google DeepMind', 'Google DeepMind', 'open-models/deepmind/index.html'], ['微软', 'Microsoft', 'open-models/microsoft/index.html'], ['英伟达', 'NVIDIA', 'open-models/nvidia/index.html'], ['深势科技', 'DP Technology', 'open-models/dp/index.html'], ['MACE', 'MACE', 'open-models/mace/index.html'], ['腾讯', 'Tencent', 'open-models/tencent/index.html'], ['全部 15 家', 'All 15 labs', 'open-models/index.html#om-orgs']]],
      ['industry', 'industry/index.html', 'AI 化学企业图谱', 'AI Chemistry Companies', '八十多家做 AI 化学、新材料、模拟软件和自驱实验室的公司', 'Eighty-plus companies in AI chemistry, materials, simulation software and self-driving labs', 0],
      ['scimodels', 'scimodels/index.html', '科学大模型', 'Science LLMs', '27 个科学语言模型和价格对比', '27 science language models and a price comparison', 0],
      ['aimath', 'ai-math/index.html', '前沿 AI 数学', 'Frontier AI Maths', '大模型、扩散和强化学习背后的数学，44 个主题各带一个演示', 'The mathematics behind large models, diffusion and RL: 44 topics, each with a demo', 0],
      ['nequip', 'nequip/index.html', 'NequIP 等变势', 'NequIP', '会跟着分子一起转的神经网络势，八章十个演示', 'A neural-network potential that turns with the molecule: eight chapters, ten demos', 0],
      ['nwf', 'neural-wavefunctions/index.html', '神经网络波函数', 'Neural-Network Wavefunctions', '让网络当波函数：从氢原子的随机走动到 FermiNet，十章', 'A network as the wavefunction: from a random walk in hydrogen to FermiNet, ten chapters', 1],
      ['chemml', 'chem-ml/index.html', '化学机器学习', 'Chemistry ML', '分子表示、贝叶斯优化、生成模型、自驱实验室和评估陷阱，十章十八个演示', 'Representations, Bayesian optimisation, generative models, self-driving labs and evaluation traps: ten chapters, eighteen demos', 0],
      ['world', 'world-models/index.html', '世界模型', 'World Models', '会“想”下一步的模型，以及它们和分子动力学、自驱实验室的联系，十一章十三个演示', 'Models that imagine the next step, and what they mean for molecular dynamics and self-driving labs: eleven chapters, thirteen demos', 1],
      ['protein', 'protein-design/index.html', 'AI 蛋白质设计', 'AI Protein Design', '各家的设计成果，每项标明有没有湿实验验证，十一章十二个演示', 'Design results from every major lab, each marked by its level of evidence: eleven chapters, twelve demos', 1],
      ['models', 'models/index.html', '模型接口', 'Model API', '在线跑 16 个机器学习模型和 xTB：优化、频率、过渡态、光谱', 'Run 16 machine-learning models and xTB online: optimisation, frequencies, transition states, spectra', 0],
      ['lab', 'lab/index.html', 'AI 实验室', 'AI Lab', 'AI 化学家提出分子、计算来验证的闭环演示', 'An AI chemist proposes molecules and computation checks them', 0],
      ['train', 'train/index.html', '训练 Agent', 'Train an Agent', '用开放模型当老师训练自己的小模型', 'Train your own small model with open teachers', 0],
      ['agent', 'atlas/index.html#agent', 'Agent 工程', 'Agent Engineering', '计算化学 MCP 服务器和 Agent 的做法', 'An MCP server for computational chemistry and agent patterns', 0],
    ] },
    { id: 'make', zh: '工具', en: 'Tools', hint: ['写输入、投稿、接数据、装桌面版', 'Write inputs, publish, use the data, get the app'], items: [
      ['molecule', 'molecule/index.html', '从一个分子开始', 'Start with a Molecule', '输入名字或 SMILES，看结构、性质和能做的计算', 'Enter a name or SMILES to see its structure, its properties and what to compute', 1],
      ['clinic', 'clinic/index.html', '计算诊所', 'Calculation Clinic', '贴上报错，看原因和改法', 'Paste an error to see the cause and the fix', 1],
      ['code', 'code/index.html', '开源代码台', 'Code Desk', '写计算输入、读输出、算热化学、给软件做体检', 'Write inputs, read outputs, get thermochemistry and check software', 0],
      ['extract', 'extract/index.html', '文献信息抽取', 'Literature Extractor', '从论文图片和 PDF 里读出反应、条件和产率，导出 JSON / CSV', 'Read reactions, conditions and yields out of figures and PDFs; export JSON or CSV', 0],
      ['workbench', 'workbench/index.html', '计算工作台', 'Workbench', '看、改、转换结构，切表面，写过渡态输入，画轨道和光谱', 'View, edit and convert structures, cut surfaces, set up transition states, plot orbitals and spectra', 1, [['计算材料实验室', 'Materials Lab', 'workbench/index.html#materials']]],
      ['paper', 'paper/index.html', '论文工坊', 'Paper Studio', '投稿前查稿件和引用，不用 key；填上自己的 API key 还能写初稿、模拟审稿', 'Check a manuscript and its references without a key; with your own API key, draft a paper and have it reviewed', 1],
      ['journals', 'journals/index.html', '期刊发表', 'Journals', '期刊选择与投稿指导', 'Choosing a journal and submitting', 0],
      ['api', 'api/index.html', '开放数据接口', 'Open Data API', '程序可读的数据集、JS / Python 库与计算接口', 'Machine-readable datasets, JS / Python clients and the compute API', 0],
      ['download', 'download/index.html', '桌面版', 'Desktop App', 'Windows 和 macOS 应用，可在本机跑 UMA', 'Windows and macOS app that can run UMA locally', 0],
    ] },
  ];
  window.MolAstriaNav = Object.freeze({ groups: GROUPS.map((g) => Object.freeze({ id: g.id, zh: g.zh, en: g.en, hint: g.hint,
    items: g.items.map(([id, path, zh, e, dz, de, , subs]) => Object.freeze({ id, path, zh, en: e, dz, de, subs: (subs || []).map(([sz, se, sp]) => ({ zh: sz, en: se, path: sp })) })) })) });
  const GORDER = 'molastria-nav-groups', TORDER = 'molastria-nav-tools';
  const readOrder = (k) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };
  const ordered = (ids, saved) => [...saved.filter((id, i) => ids.includes(id) && saved.indexOf(id) === i), ...ids.filter((id) => !saved.includes(id))];
  const writeOrder = (k, ids, def) => { try { if (ids.join() === def.join()) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(ids)); } catch { /* private mode */ } };
  const GROUP_IDS = GROUPS.map((g) => g.id);
  { const o = ordered(GROUP_IDS, readOrder(GORDER)); GROUPS.sort((a, b) => o.indexOf(a.id) - o.indexOf(b.id)); }
  const ITEMS = GROUPS.flatMap((g) => g.items.map(([id, path, zh, e, dz, de, fresh, subs]) => ({ id, path, zh, en: e, dz, de, fresh, subs: subs || [], group: g.id })));
  const byId = new Map(ITEMS.map((x) => [x.id, x]));
  const name = (x) => (en ? x.en : x.zh);
  // the item a page belongs to: its data-section, with a few pages that share one
  const sectionItem = { meta: 'openmodels', pro: section === 'pro' && /\/download\//.test(location.pathname) ? 'download' : '' };
  // Pinned modules (saved per browser).
  const PINS = 'molastria-nav-pins';
  const readPins = () => { try { const v = JSON.parse(localStorage.getItem(PINS) || '[]'); return Array.isArray(v) ? v.filter((id) => byId.has(id)) : []; } catch { return []; } };
  let pins = readPins();
  const savePins = (ids) => { pins = ids.filter((id, i) => byId.has(id) && ids.indexOf(id) === i); try { if (pins.length) localStorage.setItem(PINS, JSON.stringify(pins)); else localStorage.removeItem(PINS); } catch {} };

  // MolAstria mark (monochrome, theme-inverted).
  const mark = '<svg class="cr-mark" viewBox="0 0 40 40" aria-hidden="true"><rect class="m-tile" width="40" height="40" rx="9"/><ellipse class="m-hair" cx="19" cy="21" rx="15" ry="5.6" transform="rotate(-28 19 21)"/><path class="m-line" d="M19 11.2 27.5 16.1v9.8L19 30.8l-8.5-4.9v-9.8Z"/><circle class="m-thin" cx="19" cy="21" r="4.9"/><circle class="m-dot" cx="5.7" cy="26" r="1.3"/><path class="m-star" d="M30.6 5.2c.45 2.9 1.5 3.95 4.4 4.4-2.9.45-3.95 1.5-4.4 4.4-.45-2.9-1.5-3.95-4.4-4.4 2.9-.45 3.95-1.5 4.4-4.4Z"/><circle class="m-dot" cx="35" cy="17.5" r=".7"/></svg>';
  const icon24 = (size, stroke, paths, cls = '') =>
    '<svg ' + (cls ? 'class="' + cls + '" ' : '') + 'width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + stroke + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  const palette = icon24(17, 1.7, '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.9 1.2-1.8-.5-1.2.2-2.4 1.5-2.4H17a4 4 0 0 0 4-4C21 7 17 3 12 3Z"/><circle cx="7.5" cy="11" r="1.1"/><circle cx="10.5" cy="7" r="1.1"/><circle cx="15" cy="7.5" r="1.1"/>');
  const moon = icon24(17, 1.8, '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>', 'cr-theme-dark');
  const sun = icon24(17, 1.8, '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/>', 'cr-theme-light');
  const spark = icon24(16, 1.8, '<path d="M12 3c.6 4.4 2.6 6.4 7 7-4.4.6-6.4 2.6-7 7-.6-4.4-2.6-6.4-7-7 4.4-.6 6.4-2.6 7-7Z"/><path d="M19 15.5c.25 1.6.9 2.25 2.5 2.5-1.6.25-2.25.9-2.5 2.5-.25-1.6-.9-2.25-2.5-2.5 1.6-.25 2.25-.9 2.5-2.5Z"/>');
  const textSize = icon24(18, 1.8, '<path d="M3 5.5h10M8 5.5v13M13.5 11h7.5M17.25 11v7.5"/>');
  const chevron = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 3.5 3 3 3-3"/></svg>';
  const lens = icon24(16, 1.9, '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>');
  const grid4 = icon24(15, 1.9, '<rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/>');
  const person = icon24(17, 1.8, '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.2-3.9 4.1-5.8 7.5-5.8s6.3 1.9 7.5 5.8"/>');

  // Cached Pro account summary from pay/account.js.
  const readAccount = () => { try { return localStorage.getItem('molastria-session') ? JSON.parse(localStorage.getItem('molastria-account') || 'null') : null; } catch { return null; } };

  // Sync with updates/updates-core.js.
  const UPDATES_LATEST = '2026-12-30', UKEY = 'molastria-updates';
  const readUp = () => { try { const v = JSON.parse(localStorage.getItem(UKEY) || 'null'); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
  const firstVisit = (() => {
    if (document.documentElement.dataset.entrance === 'full') return true;
    try { return !Object.keys(localStorage).some((k) => /^(molastria|chemhub)-/.test(k) && !['molastria-entrance', 'molastria-lang-restore', 'chemhub-lang', UKEY].includes(k)); } catch { return false; }
  })();
  if (!window.__CHEM_LINK__) {
    // Only public changelog anchors. Never persist arbitrary fragments from account or external links.
    const updateTargets = new Set(['#hero-stage','dance/#dance-dp','models/#work','code/#ensemble','code/#p-output','code/#p-phonon','code/#p-quacc','chem-ml/#c-eval','spectra/#sp-practice','macro/#c-critical']);
    const recUp = (init) => {
      try {
        const up = readUp() || (init && firstVisit ? { v: 1, seen: UPDATES_LATEST, pop: UPDATES_LATEST } : { v: 1 });
        const rel = location.pathname.startsWith(base.pathname) ? location.pathname.slice(base.pathname.length) : '';
        const here = decodeURIComponent(rel).replace(/(^|\/)index\.html$/, '$1');
        if (here.length >= 200 || ['__proto__','constructor','prototype'].includes(here)) return;
        const target = here + location.hash;
        const d0 = dk(new Date()), day = d0 < UPDATES_LATEST ? UPDATES_LATEST : d0;
        const at = up.at && typeof up.at === 'object' && !Array.isArray(up.at) ? up.at : {};
        const setAt = (k) => { const v = typeof at[k] === 'string' && at[k] > day ? at[k] : day; delete at[k]; at[k] = v; };
        setAt(here);
        if (updateTargets.has(target)) setAt(target);
        for (const k of Object.keys(at).slice(0, -300)) delete at[k];
        up.at = at;
        const list = Array.isArray(up.p) ? up.p.filter((x) => typeof x === 'string' && x !== here) : [];
        up.p = list.concat(here).slice(-300);
        localStorage.setItem(UKEY, JSON.stringify(up));
      } catch {}
    };
    recUp(1);
    window.addEventListener('hashchange', () => recUp());
  }
  const upUnseen = () => { const u = readUp(); return !!u && !(typeof u.seen === 'string' && u.seen >= UPDATES_LATEST); };

  const lockShut = icon24(17, 1.9, '<rect x="5" y="11" width="14" height="10" rx="2.2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/><path d="M12 15v2.5"/>');
  const lockOpen = icon24(17, 1.9, '<rect x="5" y="11" width="14" height="10" rx="2.2"/><path d="M8 11V7.5a4 4 0 0 1 7.6-1.7"/><path d="M12 15v2.5"/>');
  const TOOLS = {
    jump: `<button class="cr-icon-btn cr-jump" type="button" id="cr-jump" data-tool="jump" aria-label="${L('搜索栏目', 'Search sections')}" title="${L('搜索栏目（Ctrl / ⌘ + K）', 'Search sections (Ctrl / ⌘ + K)')}" aria-haspopup="dialog" aria-expanded="false" aria-controls="cr-mega">${lens}</button>`,
    acct: `<button class="cr-acct" type="button" id="cr-acct" data-tool="acct" aria-haspopup="dialog" aria-expanded="false" aria-controls="cr-acct-pop"></button>`,
    lang: `<button class="cr-icon-btn cr-lang" type="button" id="cr-lang" data-tool="lang" translate="no" lang="${en ? 'zh-CN' : 'en'}" aria-label="${en ? '中：切换到中文' : 'EN: Switch to English'}" title="${en ? '切换到中文' : 'Switch to English'}">${en ? '中' : 'EN'}</button>`,
    disp: `<button class="cr-icon-btn" type="button" id="cr-disp" data-tool="disp" translate="no" aria-label="${en ? 'Display: scale, text size and typeface' : '显示设置：缩放、字号与字体'}" title="${en ? 'Display' : '显示设置'}" aria-haspopup="dialog" aria-expanded="false" aria-controls="cr-disp-panel">${textSize}</button>`,
    bg: `<button class="cr-icon-btn" type="button" id="cr-bg" data-tool="bg" aria-label="${L('更换背景', 'Change background')}" title="${L('更换背景', 'Change background')}" aria-haspopup="dialog" aria-expanded="false" aria-controls="cr-bgpick">${palette}</button>`,
    theme: `<button class="cr-icon-btn" type="button" id="cr-theme" data-tool="theme" aria-label="${L('深色主题', 'Dark theme')}" title="${L('切换浅色 / 深色', 'Toggle light / dark')}" aria-pressed="false">${moon}${sun}</button>`,
    ai: `<button class="cr-ai-btn" type="button" id="cr-ai" data-tool="ai" aria-haspopup="dialog" aria-expanded="false" aria-controls="cai-drawer">${spark}<span class="cr-label">${L('AI 助手', 'AI assistant')}</span><span class="cr-dot" aria-hidden="true"></span></button>`,
  };
  const TOOL_IDS = Object.keys(TOOLS);
  const toolOrder = ordered(TOOL_IDS, readOrder(TORDER));

  const nav = document.createElement('header');
  nav.className = 'cr-header';
  const pinA = (x) => `<a class="cr-pin" href="${link(x.path)}" data-id="${x.id}" draggable="false">${name(x)}</a>`;
  nav.innerHTML = `<a class="cr-brand" href="${link('index.html')}">${mark}<span><span class="cr-word">Mol<i>Astria</i></span><small lang="en">Integrated Chemical Research &amp; Computing Foundry</small></span></a>`
    + `<nav class="cr-links" aria-label="${L('全站导航', 'Site navigation')}" translate="no">`
    + `<button class="cr-menu-btn" type="button" aria-expanded="false" aria-controls="cr-mega" hidden>${grid4}<span>${L('栏目', 'Sections')}</span><b class="cr-where"></b></button>`
    + `<span class="cr-grps">${GROUPS.map((g) => `<button class="cr-grp-btn" type="button" data-group="${g.id}" aria-expanded="false" aria-controls="cr-mega">${en ? g.en : g.zh}${chevron}</button>`).join('')}</span>`
    + `<span class="cr-pins">${pins.map((id) => pinA(byId.get(id))).join('')}</span></nav>`
    + `<div class="cr-mega" id="cr-mega" hidden translate="no" role="dialog" aria-modal="true" aria-label="${L('全部栏目', 'All sections')}"></div>`
    + `<div class="cr-tools">${toolOrder.map((k) => TOOLS[k]).join('')}</div>`
    + `<div class="cr-acct-pop" id="cr-acct-pop" hidden translate="no" role="dialog" aria-modal="true" aria-label="${L('账号', 'Account')}"></div>`;
  {
    const staticSkip = document.querySelector('a.skip, a.skip-link, a.network-skip');
    const skip = document.createElement('a');
    skip.className = 'cr-skip';
    if (staticSkip) {
      const href = staticSkip.getAttribute('href') || '#main';
      const id = staticSkip.id;
      const zh = staticSkip.getAttribute('data-zh');
      const enText = staticSkip.getAttribute('data-en');
      const tr = staticSkip.getAttribute('translate');
      const enLabel = enText && enText.trim();
      const label = (en && enLabel) ? enLabel : (staticSkip.textContent.trim() || L('跳到主要内容', 'Skip to main content'));
      staticSkip.remove();
      skip.setAttribute('href', href);
      skip.textContent = label;
      if (id) skip.id = id;
      if (zh != null) skip.setAttribute('data-zh', zh);
      if (enText != null) skip.setAttribute('data-en', enText);
      if (tr != null) skip.setAttribute('translate', tr);
      else if (en && enLabel) skip.setAttribute('translate', 'no');
    } else {
      skip.setAttribute('href', '#main');
      skip.setAttribute('translate', 'no');
      skip.textContent = L('跳到主要内容', 'Skip to main content');
    }
    const isFocusable = (el) => el.matches('a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), iframe, [contenteditable]:not([contenteditable="false"])');
    const resolveSkipTarget = () => {
      const href = skip.getAttribute('href') || '';
      let target = href.startsWith('#') && href.length > 1 ? document.getElementById(href.slice(1)) : null;
      if (!target) {
        target = document.getElementById('main') || document.querySelector('main');
        if (target) {
          if (!target.id) target.id = 'main';
          skip.setAttribute('href', `#${target.id}`);
        }
      }
      if (target && !isFocusable(target) && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
      return target;
    };
    skip.addEventListener('click', (e) => {
      const target = resolveSkipTarget();
      if (!target) return;
      e.preventDefault();
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'start' });
    });
    nav.prepend(skip);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', resolveSkipTarget, { once: true });
    else resolveSkipTarget();
  }
  document.body.prepend(nav);

  const row = nav.querySelector('.cr-links'), pinBox = row.querySelector('.cr-pins'), menuBtn = row.querySelector('.cr-menu-btn');
  const grpBox = row.querySelector('.cr-grps'), toolBox = nav.querySelector('.cr-tools');
  const grpBtns = [...row.querySelectorAll('.cr-grp-btn')];
  const mega = nav.querySelector('.cr-mega');
  const jumpBtn = nav.querySelector('#cr-jump');
  let items = [...pinBox.children]; // the pinned links in the bar
  let panels = null, panelsPromise = null;
  const currentId = () => {
    const hash = (window.__CHEM_LOCATION__ || location).hash || '';
    if (section === 'atlas' && hash.startsWith('#agent')) return 'agent';
    return sectionItem[section] || section;
  };
  const normPathname = (p) => {
    try { return decodeURIComponent(p || '').replace(/\/index\.html$/, '/'); }
    catch { return String(p || '').replace(/\/index\.html$/, '/'); }
  };
  const isCurrentSub = (path) => {
    try {
      const cur = window.__CHEM_LOCATION__ || location;
      const target = new URL(link(path), cur.href);
      if (normPathname(target.pathname) !== normPathname(cur.pathname)) return false;
      return target.hash ? target.hash === (cur.hash || '') : true;
    } catch { return false; }
  };
  const markCurrent = () => {
    const id = currentId(), x = byId.get(id);
    pinBox.querySelectorAll('a[data-id]').forEach((a) => { if (a.dataset.id === id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    grpBtns.forEach((b) => b.toggleAttribute('data-current', !!x && x.group === b.dataset.group));
    const g = x && GROUPS.find((y) => y.id === x.group);
    menuBtn.querySelector('.cr-where').textContent = x ? `${en ? g.en : g.zh} · ${name(x)}` : '';
    panels?.markCurrentMega?.();
  };
  const renderPins = () => {
    pinBox.innerHTML = pins.map((id) => pinA(byId.get(id))).join('');
    items = [...pinBox.children];
    panels?.markPins?.();
    fit();
  };
  const saveOrder = (ids) => { savePins(ids); renderPins(); };

  const phone=matchMedia('(max-width:760px)'),tagEl=nav.querySelector('.cr-brand small');
  let compact=false,fitRaf=0,navDragging=false;
  const setH=(el,v)=>{if(el.hidden!==v)el.hidden=v;};
  const setC=(c,v)=>{if(nav.classList.contains(c)!==v)nav.classList.toggle(c,v);};
  const pf=(v)=>parseFloat(v)||0;
  const fit=()=>{
    if(fitRaf){cancelAnimationFrame(fitRaf);fitRaf=0;}
    if(navDragging)return;
    const was=compact,ph=phone.matches;
    let hideTag=false,vis=items.length;
    if(ph)compact=true;
    else{
      setH(menuBtn,true);grpBtns.forEach((b)=>setH(b,false));items.forEach((a)=>setH(a,false));setC('cr-hide-tagline',false);
      let av=row.clientWidth,ok=row.scrollWidth<=av+0.5;
      if(ok)compact=false;
      else if(!items.length)compact=true;
      else{
        hideTag=true;
        const g=(e)=>e.getBoundingClientRect(),rr=g(row),sc=av>0&&rr.width>0?rr.width/av:1;
        const tv=!!tagEl&&g(tagEl).height>0,gw=g(grpBox).width/sc,rg=pf(getComputedStyle(row).columnGap);
        const ps=getComputedStyle(pinBox),pg=pf(ps.columnGap);
        const pc=pf(ps.marginLeft)+pf(ps.marginRight)+pf(ps.borderLeftWidth)+pf(ps.borderRightWidth)+pf(ps.paddingLeft)+pf(ps.paddingRight);
        const ws=items.map((a)=>g(a).width/sc);
        if(tv){nav.classList.add('cr-hide-tagline');av=row.clientWidth;ok=row.scrollWidth<=av+0.5;}
        if(ok)compact=false;
        else{
          let u=gw+rg+pc;
          compact=u>av+0.5;vis=0;
          if(!compact)for(let i=0;i<ws.length;i++){const nx=u+ws[i]+(i?pg:0);if(nx<=av+0.5){u=nx;vis=i+1;}else break;}
        }
      }
    }
    setC('cr-hide-tagline',hideTag);
    if(compact){grpBtns.forEach((b)=>setH(b,true));setH(menuBtn,false);items.forEach((a)=>setH(a,!ph));}
    else items.forEach((a,i)=>setH(a,i>=vis));
    setC('cr-compact',compact);
    if(was!==compact&&!mega.hidden)panels?.onCompactChange?.();
    markCurrent();
  };
  const scheduleFit=()=>{if(!fitRaf)fitRaf=requestAnimationFrame(()=>{fitRaf=0;fit();});};

  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const focusablesOf = (el) => (el ? [...el.querySelectorAll(FOCUSABLE)].filter((n) => !n.hidden && n.offsetParent !== null && !n.closest('[hidden], [inert]')) : []);
  const isVisibleEl = (el) => {
    if (!el || !el.isConnected) return false;
    if (el.closest?.('[hidden], [aria-hidden="true"], [inert]')) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  };
  const DialogController = (() => {
    const stack = [];
    const resolveEl = (ref) => {
      if (typeof ref === 'function') return ref();
      if (typeof ref === 'string') return document.querySelector(ref);
      return ref || null;
    };
    const isModal = (d) => (typeof d.modal === 'function' ? !!d.modal() : !!d.modal);
    const shouldDismissOutside = (d) => (d.dismissOnOutsideClick !== undefined ? !!d.dismissOnOutsideClick : !isModal(d));
    const shouldDismissFocusOut = (d) => (d.dismissOnFocusOut !== undefined ? !!d.dismissOnFocusOut : !isModal(d));
    const isVisibleInDoc = (el) => !!el && document.contains(el) && el.getClientRects().length > 0;
    function clampViewportHeight(panel, opts = {}) {
      if (!panel) return;
      const margin = opts.margin ?? 8;
      const minHeight = opts.minHeight ?? 160;
      // Measure in viewport coords and convert back to panel CSS pixels (Chrome scales 100vh by zoom).
      panel.style.maxHeight = '';
      const pr = panel.getBoundingClientRect();
      const hasTransform = getComputedStyle(panel).transform !== 'none';
      const scale = opts.scale
        || (!hasTransform && panel.offsetHeight && pr.height ? pr.height / panel.offsetHeight : (parseFloat(document.documentElement.style.zoom) || 1));
      const top = opts.top ?? pr.top;
      if (opts.always || (pr.height && pr.bottom > innerHeight - margin)) {
        panel.style.maxHeight = `${Math.max(minHeight, Math.floor((innerHeight - margin - top) / scale))}px`;
      }
    }
    const hasNativeModal = () => {
      try {
        return !!document.querySelector('dialog:modal');
      } catch {
        return !!document.querySelector('dialog[open]');
      }
    };
    const isTrackedModalPanel = (el) => stack.some((d) => {
      if (!isModal(d)) return false;
      const p = d.getPanel();
      return !!p && p.contains(el);
    });
    const hasUntrackedModal = () => hasNativeModal()
      || [...document.querySelectorAll('[aria-modal="true"]')].some((el) => !isTrackedModalPanel(el) && isVisibleEl(el));
    const hasActiveModal = (exclude) => stack.some((d) => (!exclude || (d !== exclude && d.getPanel?.() !== exclude)) && isModal(d) && d.isOpen()) || hasUntrackedModal();
    function placePopover(panel, anchorEl, opts = {}) {
      if (!panel || !anchorEl) return;
      const margin = opts.margin ?? 8;
      const gap = opts.gap ?? 8;
      const mobileMax = opts.mobileMax ?? 760;
      const z = parseFloat(document.documentElement.style.zoom) || 1;
      const vw = innerWidth / z;
      const m = margin / z;
      const r = anchorEl.getBoundingClientRect();
      const isMobile = innerWidth <= mobileMax;
      if (isMobile) {
        const header = anchorEl.closest('.cr-header');
        const topEdge = header ? header.getBoundingClientRect().bottom : r.bottom;
        panel.style.top = `${Math.round(topEdge / z + 6 / z)}px`;
        panel.style.left = `${Math.round(m)}px`;
        panel.style.right = `${Math.round(m)}px`;
        panel.style.width = 'auto';
        panel.style.maxWidth = 'none';
      } else {
        panel.style.top = `${Math.round(r.bottom / z + gap / z)}px`;
        panel.style.width = '';
        panel.style.maxWidth = `${Math.max(160, Math.floor(vw - 2 * m))}px`;
        panel.style.left = '';
        panel.style.right = '';
        const pw = Math.min(panel.offsetWidth || (panel.getBoundingClientRect().width / z) || 0, vw - 2 * m);
        let left = r.right / z - pw;
        left = Math.min(left, vw - m - pw);
        left = Math.max(m, left);
        panel.style.left = `${Math.round(left)}px`;
        panel.style.right = 'auto';
      }
      clampViewportHeight(panel, { margin });
    }
    document.addEventListener('keydown', (e) => {
      let top = null;
      for (let i = stack.length - 1; i >= 0; i--) { const d = stack[i]; if (!d.isOpen()) continue; if (isModal(d)) { top = d; break; } if (!top) top = d; }
      if (!top) return;
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (!isModal(top) && hasUntrackedModal()) return;
        if (typeof top.onEscape === 'function' && top.onEscape(e) === false) return;
        e.preventDefault();
        e.stopPropagation();
        top.onClose(true);
        return;
      }
      if (e.key === 'Tab') {
        if (hasUntrackedModal()) return;
        const panel = top.getPanel();
        const modalNow = isModal(top);
        const list = focusablesOf(panel);
        if (!list.length) {
          if (modalNow && panel) {
            e.preventDefault();
            if (typeof panel.focus === 'function') panel.focus({ preventScroll: true });
          }
          return;
        }
        const i = list.indexOf(document.activeElement);
        if (modalNow) {
          if (document.activeElement === panel || i < 0 || (e.shiftKey ? i === 0 : i === list.length - 1)) {
            e.preventDefault();
            list[e.shiftKey ? list.length - 1 : 0].focus({ preventScroll: true });
          }
        } else if (e.shiftKey && top.onShiftTabFirst && (i === 0 || document.activeElement === panel)) {
          e.preventDefault();
          top.onShiftTabFirst();
        } else if (shouldDismissFocusOut(top) && panel && panel.parentNode === document.body) {
          const openerEl = top.getOpener();
          if (!e.shiftKey && i === list.length - 1) {
            if (openerEl && document.contains(openerEl)) {
              const all = focusablesOf(document.body).filter((el) => !panel.contains(el));
              const tIdx = all.indexOf(openerEl);
              const nextEl = tIdx >= 0 ? all[tIdx + 1] : null;
              if (nextEl) {
                e.preventDefault();
                top.onClose(false);
                nextEl.focus({ preventScroll: true });
              }
            }
          } else if (e.shiftKey && (i === 0 || document.activeElement === panel)) {
            if (openerEl && document.contains(openerEl)) {
              e.preventDefault();
              top.onClose(false);
              openerEl.focus({ preventScroll: true });
            }
          }
        }
      }
    });
    document.addEventListener('pointerdown', (e) => {
      for (const d of [...stack]) {
        if (!d.isOpen() || !shouldDismissOutside(d)) continue;
        const inside = d.contains ? d.contains(e.target) : (d.getPanel()?.contains(e.target) || d.getOpener()?.contains(e.target));
        if (!inside) d.onClose(false);
      }
    });
    document.addEventListener('focusout', (e) => {
      const next = e.relatedTarget;
      if (!next) return;
      for (const d of [...stack]) {
        if (!d.isOpen() || isModal(d) || !shouldDismissFocusOut(d)) continue;
        const inside = d.contains ? d.contains(next) : (d.getPanel()?.contains(next) || d.getOpener()?.contains(next));
        if (!inside) d.onClose(false);
      }
    });
    return {
      clampViewportHeight,
      placePopover,
      hasActiveModal,
      create({ getPanel, isOpen, onClose, modal = false, contains, onShiftTabFirst, trigger: triggerOpt, controlsId, dismissOnOutsideClick, dismissOnFocusOut, onEscape, fallbackFocus }) {
        let openerEl = null;
        const syncAria = (expanded) => {
          const panel = getPanel?.();
          if (panel && typeof panel.setAttribute === 'function' && (panel.tagName === 'DIALOG' || /^(?:alert)?dialog$/i.test(panel.getAttribute('role') || ''))) {
            if (isModal(dlg)) panel.setAttribute('aria-modal', String(!!expanded));
            else if (panel.hasAttribute('aria-modal')) panel.setAttribute('aria-modal', 'false');
          }
          if (triggerOpt === undefined && !controlsId) return;
          const el = resolveEl(triggerOpt) || openerEl;
          if (!el || typeof el.setAttribute !== 'function') return;
          el.setAttribute('aria-expanded', String(!!expanded));
          if (controlsId) el.setAttribute('aria-controls', controlsId);
        };
        const dlg = {
          getPanel,
          isOpen,
          onClose,
          modal,
          contains,
          onShiftTabFirst,
          onEscape,
          dismissOnOutsideClick,
          dismissOnFocusOut,
          fallbackFocus,
          setOpener(el) { if (el) openerEl = el; },
          getOpener() { return openerEl || resolveEl(triggerOpt) || null; },
          syncAria,
          open(el, initialFocus) {
            if (el !== undefined) openerEl = el;
            const idx = stack.indexOf(dlg);
            if (idx >= 0) stack.splice(idx, 1);
            stack.push(dlg);
            syncAria(true);
            const target = typeof initialFocus === 'function' ? initialFocus() : initialFocus;
            if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
          },
          close(restoreFocus, fallbackOverride) {
            const idx = stack.indexOf(dlg);
            if (idx >= 0) stack.splice(idx, 1);
            syncAria(false);
            if (!restoreFocus) return;
            const target = openerEl || resolveEl(triggerOpt);
            if (isVisibleInDoc(target) && typeof target.focus === 'function') {
              target.focus({ preventScroll: true });
              return;
            }
            const fb = resolveEl(fallbackOverride !== undefined ? fallbackOverride : fallbackFocus);
            if (fb && document.contains(fb) && typeof fb.focus === 'function') {
              if (!fb.hasAttribute('tabindex') && !fb.matches(FOCUSABLE)) fb.setAttribute('tabindex', '-1');
              fb.focus({ preventScroll: true });
            }
          },
        };
        syncAria(isOpen());
        return dlg;
      },
    };
  })();
  window.MolAstriaDialog = DialogController;
  window.MolAstriaDialogController = DialogController;
  const scEdit=(t)=>!!(t&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.closest?.('[contenteditable]:not([contenteditable="false"])')));
  const scBlock=(e)=>!e||e.defaultPrevented||e.isComposing||e.keyCode===229||(window.MolAstriaDialog?window.MolAstriaDialog.hasActiveModal():!!document.querySelector('dialog[open],[aria-modal="true"]:not([hidden])'))||scEdit(e.target)||!!e.target?.closest?.('#cr-mega,dialog,[aria-modal="true"]');
  const scMod=(e,k)=>!!e&&(e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&e.key===k&&!scBlock(e);
  window.MolAstriaShortcut=Object.freeze({isEditable:scEdit,isBlocked:scBlock,matchMod:scMod,bindSearch:(fn,el=document)=>{const h=(e)=>{if(scMod(e,'/')){e.preventDefault();fn(e);}};el.addEventListener('keydown',h);return()=>el.removeEventListener('keydown',h);}});

  // Lazy interactive panels.
  let navCtx = null;
  const loadNavPanels = () => {
    if (panels) return Promise.resolve(panels);
    if (window.__CHEM_LINK__ && window.__MOLASTRIA_NAV_PANELS_INIT__) {
      panels = window.__MOLASTRIA_NAV_PANELS_INIT__(navCtx);
      return Promise.resolve(panels);
    }
    if (!panelsPromise) {
      const styles = new Promise((resolve, reject) => {
        const sheet = document.createElement('link');
        sheet.rel = 'stylesheet';
        sheet.href = link('nav/nav-panels.css');
        sheet.onload = resolve;
        sheet.onerror = () => { sheet.remove(); reject(new Error('Navigation styles unavailable')); };
        document.head.append(sheet);
      });
      panelsPromise = Promise.all([styles, addScript('nav/nav-panels.js')])
        .then(() => {
          panels = window.__MOLASTRIA_NAV_PANELS_INIT__(navCtx);
          return panels;
        })
        .catch((e) => { panelsPromise = null; throw e; });
    }
    return panelsPromise;
  };
  const withPanels = (fn) => (panels ? fn(panels) : loadNavPanels().then(fn).catch(() => {}));

  grpBtns.forEach((b) => {
    b.addEventListener('click', () => withPanels((p) => p.onGroupClick(b)));
    b.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); withPanels((p) => p.onGroupArrowDown(b)); } });
    b.addEventListener('pointerenter', (e) => { panels?.onGroupPointerEnter?.(b, e); });
    b.addEventListener('pointerleave', () => { panels?.onGroupPointerLeave?.(); });
  });
  menuBtn.addEventListener('click', () => withPanels((p) => p.onMenuBtnClick()));
  jumpBtn.addEventListener('click', () => withPanels((p) => p.onJumpClick()));
  // Ctrl/⌘+K toggles section search.
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented && !panels?.isMegaOpen?.()) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
      if (DialogController.hasActiveModal(mega)) return;
      e.preventDefault();
      const prevActive = document.activeElement;
      withPanels((p) => p.onShortcutK(prevActive));
    }
  });

  fit();
  // Re-fit on resize / font load.
  new ResizeObserver(scheduleFit).observe(row);
  document.addEventListener('chemhub:i18n', scheduleFit);
  document.fonts?.ready.then(scheduleFit);
  window.addEventListener('hashchange', markCurrent);
  // Scroll active pin into view on phones.
  const current = pinBox.querySelector('[aria-current]');
  if (current && pinBox.scrollWidth > pinBox.clientWidth) pinBox.scrollLeft = Math.max(0, current.offsetLeft - (pinBox.clientWidth - current.offsetWidth) / 2);

  // Brand notice (TRADEMARKS.md).
  {
    const legal = document.createElement('p');
    legal.className = 'cr-legal';
    legal.setAttribute('translate', 'no');
    legal.innerHTML = `© ${new Date().getFullYear()} MolAstria · <a href="${link('about/index.html')}">${L('阿斯特赖亚科技（Morning Glory）旗下项目', 'A Morning Glory project')}</a> · <a href="${link('vision/index.html')}">${L('愿景：工业革命2.5', 'Vision: Industrial Revolution 2.5')}</a> · <span>${L('由 Jiasheng Fu 运营；MolAstria 名称、徽标与吉祥物归 16513778 Canada Inc. 所有，保留所有权利；网站代码以 MIT 许可开源', 'Operated by Jiasheng Fu; the MolAstria name, logo and mascots belong to 16513778 Canada Inc., all rights reserved; the site code is open source under the MIT License')}</span> · <a href="https://github.com/FelixJiashengFu/chem-research-molastria/blob/main/TRADEMARKS.md" target="_blank" rel="noopener noreferrer">${L('品牌说明', 'Brand notice')}</a> · <a href="${link('api/index.html')}">${L('开放数据接口', 'Open data API')}</a> · <a href="https://github.com/FelixJiashengFu/chem-research-molastria" target="_blank" rel="noopener noreferrer"><span aria-hidden="true">★</span> ${L('在 GitHub 上点星', 'Star on GitHub')}</a> · <a href="${link('index.html?updates=1')}" data-updates>${L('更新记录', 'What’s new')}</a> <a class="cr-lock" id="cr-lock" href="${link('vault/index.html')}" aria-label="${L('锁区', 'Locked section')}"${section === 'vault' ? ' aria-current="page"' : ''}>${(readAccount()?.owns?.includes('v1') ? lockOpen : lockShut).replace('width="17" height="17"', 'width="12" height="12"')}</a>`;
    const placeLegal = () => {
      if (document.body.matches('.radar-page, .nmrium-page')) return;
      const foot = [...document.querySelectorAll('footer')].filter((f) => !f.closest('.cr-header, dialog, aside, blockquote')).pop();
      if (foot) foot.append(legal);
      else {
        const wrap = document.createElement('footer');
        wrap.className = 'cr-legal-foot';
        wrap.append(legal);
        document.body.append(wrap);
      }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', placeLegal, { once: true }); else placeLegal();
  }

  // ── Lazy drag/reorder triggers; replays gesture after loading nav-panels.js.
  const SORTABLE = '.cr-pins a[data-id], .cr-grps .cr-grp-btn, .cr-tools > [data-tool]';
  let pendingDrag = null, suppressPendingClick = false;
  nav.addEventListener('pointerdown', (e) => {
    if (panels) { suppressPendingClick = false; panels.onPointerDown(e); return; }
    const a = e.target.closest(SORTABLE);
    if (!a || e.button > 0) return;
    suppressPendingClick = false;
    const pd = { a, pointerId: e.pointerId, pointerType: e.pointerType, startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, startedAt: performance.now(), movedSideways: false, ended: false, cancelled: false };
    pendingDrag = pd;
    loadNavPanels().then((p) => {
      if (pendingDrag === pd) {
        pendingDrag = null;
        if (!pd.ended) suppressPendingClick = false;
        p.resumePendingDrag(pd);
      }
    }).catch(() => { if (pendingDrag === pd) pendingDrag = null; });
  });
  nav.addEventListener('pointermove', (e) => {
    if (!pendingDrag || e.pointerId !== pendingDrag.pointerId) return;
    pendingDrag.lastX = e.clientX;
    pendingDrag.lastY = e.clientY;
    const dx = e.clientX - pendingDrag.startX, dy = e.clientY - pendingDrag.startY;
    if (Math.hypot(dx, dy) >= 6) {
      if (pendingDrag.pointerType === 'mouse' && Math.abs(dx) > Math.abs(dy)) {
        pendingDrag.movedSideways = true;
        suppressPendingClick = true;
      } else {
        pendingDrag.cancelled = true;
      }
    }
  });
  const endPendingDrag = (e) => {
    if (!pendingDrag || e.pointerId !== pendingDrag.pointerId) return;
    pendingDrag.ended = true;
    if (e.type === 'pointercancel') pendingDrag.cancelled = true;
    setTimeout(() => { suppressPendingClick = false; }, 0);
  };
  nav.addEventListener('pointerup', endPendingDrag);
  nav.addEventListener('pointercancel', endPendingDrag);
  nav.addEventListener('dragstart', (e) => { if (e.target.closest?.(SORTABLE)) e.preventDefault(); });
  nav.addEventListener('click', (e) => { if (suppressPendingClick) { suppressPendingClick = false; e.preventDefault(); e.stopPropagation(); } }, true);
  nav.addEventListener('keydown', (e) => {
    if (!e.altKey || !e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    const a = e.target.closest?.('.cr-grps .cr-grp-btn, .cr-tools > [data-tool]');
    if (!a) return;
    e.preventDefault();
    const dir = e.key === 'ArrowLeft' ? -1 : 1;
    withPanels((p) => p.onKeyReorder(a, dir));
  });


  // ── Account summary and entry point.
  const acctBtn = nav.querySelector('#cr-acct'), acctPop = nav.querySelector('#cr-acct-pop');
  const planOf = (a) => {
    const gifted = !!a.grant && a.role === 'pro' && !a.cycle;
    const kind = gifted ? (a.grant.source === 'admin' ? 'admin' : 'vip') : ['pro', 'owner', 'member'].includes(a.role) && a.pro ? a.role : 'free';
    return { kind, label: { pro: 'Pro', owner: L('课题组', 'Lab'), member: L('课题组成员', 'Lab member'), free: L('免费账号', 'Free account'), vip: 'VIP', admin: L('站长', 'Admin') }[kind] };
  };
  const syncOn = () => { try { return localStorage.getItem('molastria-sync') === 'on'; } catch { return false; } };
  function paintAcct() {
    const a = readAccount();
    const p = a && planOf(a);
    acctBtn.dataset.state = !a ? 'out' : p.kind === 'free' ? 'free' : 'pro';
    if (!a) {
      acctBtn.innerHTML = `${person}<span class="cr-acct-t">${L('登录', 'Sign in')}</span>`;
      acctBtn.setAttribute('aria-label', L('登录、Pro 与桌面版', 'Sign in, Pro and the desktop app'));
      acctBtn.title = L('登录、Pro 与桌面版', 'Sign in, Pro and the desktop app');
    } else {
      const initial = (String(a.email || '?').trim()[0] || '?').toUpperCase();
      acctBtn.innerHTML = `<span class="cr-avatar" aria-hidden="true">${esc(initial)}</span>${p.kind === 'free' ? '' : `<span class="cr-acct-tag">${esc(p.kind === 'owner' || p.kind === 'member' ? 'Pro' : p.label)}</span>`}`;
      acctBtn.setAttribute('aria-label', L(`我的账号：${a.email}（${p.label}）`, `My account: ${a.email} (${p.label})`));
      acctBtn.title = `${a.email} · ${p.label}`;
    }
    if (upUnseen()) acctBtn.insertAdjacentHTML('beforeend', `<i class="cr-up-dot" aria-hidden="true"></i>`);
    if (!acctPop.hidden) { panels?.fillAcct?.(); panels?.reclampOverlays(); }
  }
  const placeToolBack = (el, id) => {
    if (el.parentNode === toolBox) return;
    const o = ordered(TOOL_IDS, readOrder(TORDER)), after = o.slice(o.indexOf(id) + 1);
    toolBox.insertBefore(el, after.map((k) => toolBox.querySelector(`:scope > [data-tool="${k}"]`)).find(Boolean) || null);
  };
  const homeAcct = () => {
    if (phone.matches) {
      if (jumpBtn.parentNode !== row) row.append(jumpBtn);
      if (acctBtn.parentNode !== row) row.append(acctBtn);
      else if (jumpBtn.nextSibling !== acctBtn) row.insertBefore(jumpBtn, acctBtn);
      return;
    }
    placeToolBack(jumpBtn, 'jump');
    placeToolBack(acctBtn, 'acct');
  };
  homeAcct();
  phone.addEventListener?.('change', () => { panels?.closeAcct?.(); homeAcct(); });
  acctBtn.addEventListener('click', () => withPanels((p) => p.toggleAcct()));
  // another tab signing in or out
  addEventListener('storage', (e) => { if (e.key === 'molastria-account' || e.key === 'molastria-session') { paintAcct(); refreshDot(); } });
  document.addEventListener('molastria:sync', () => { if (!acctPop.hidden) { panels?.fillAcct?.(); panels?.reclampOverlays(); } });
  paintAcct();

  const root = document.documentElement;
  const themeBtn = nav.querySelector('#cr-theme');
  const darkMQ = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => root.dataset.theme ? root.dataset.theme === 'dark' : darkMQ.matches;
  const syncTheme = () => themeBtn.setAttribute('aria-pressed', String(isDark()));
  const announce = () => { syncTheme(); document.dispatchEvent(new CustomEvent('chemhub:theme', { detail: { dark: isDark() } })); };
  syncTheme();
  themeBtn.addEventListener('click', () => {
    root.dataset.theme = isDark() ? 'light' : 'dark';
    try { localStorage.setItem('chemhub-theme', root.dataset.theme); } catch {}
    announce();
  });
  darkMQ.addEventListener?.('change', () => { if (!root.dataset.theme) announce(); });
  nav.querySelector('#cr-bg').addEventListener('click', (e) => window.ChemBackdrop?.toggle(e.currentTarget));

  const DISPLAY = {
    zoom: [0.8, 0.9, 1, 1.1, 1.25, 1.4, 1.5],
    text: [0.9, 1, 1.1, 1.2, 1.3, 1.4],
    fonts: [['', '默认', 'Default', 'Inter,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif'], ['system', '系统字体', 'System', 'system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif'],
      ['serif', '宋体（衬线）', 'Serif', '"Songti SC","Noto Serif SC","Source Han Serif SC",STSong,SimSun,Georgia,serif'], ['kai', '楷体', 'Kaiti', '"Kaiti SC",STKaiti,KaiTi,"Kaiti TC",serif']],
  };
  const desktopApp = !!(window.__MOLASTRIA_DESKTOP__ && window.__TAURI_INTERNALS__);
  const homeScreenApp = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch {} } };
  const savedScale = (key) => {
    const v = Number(store.get(`molastria-${key}`));
    return DISPLAY[key].includes(v) ? v : 1;
  };
  const motionMQ = matchMedia('(prefers-reduced-motion: reduce)');
  const motionReduced = () => {
    const v = store.get('molastria-motion');
    return v === 'off' ? true : v === 'on' ? false : motionMQ.matches;
  };
  const display = () => ({ zoom: savedScale('zoom'), text: savedScale('text'), font: store.get('molastria-font') || '', motion: store.get('molastria-motion') || '', reduced: motionReduced() });
  const roomFor = () => { const w = innerWidth; return w >= 760 ? w / 520 : w / 330; };
  const below = (key, v) => { const list = DISPLAY[key], i = list.findIndex((x) => Math.abs(x - v) < 1e-6); return i > 0 ? list[i - 1] : v; };
  function effective(d = display()) {
    let z = d.zoom, t = d.text;
    const room = roomFor(), factor = () => (desktopApp ? t : z * t);
    while (factor() > room + 1e-9 && t > 1) t = below('text', t);
    while (!desktopApp && factor() > room + 1e-9 && z > 1) z = below('zoom', z);
    return { zoom: z, text: t, capped: z !== d.zoom || t !== d.text };
  }
  function syncMotionFlags(reduced, syncBackdrop) {
    if (reduced) root.dataset.motion = 'off'; else delete root.dataset.motion;
    if (syncBackdrop) {
      const on = !reduced;
      if (window.ChemBackdrop?.setMotion) window.ChemBackdrop.setMotion(on, true);
      else { root.dataset.bgMotion = on ? 'on' : 'off'; store.set('chemhub-bg-motion', on ? 'on' : 'off'); }
      if (window.ChemBackdrop?.setLogoMotion) window.ChemBackdrop.setLogoMotion(on);
      else {
        if (on) delete root.dataset.logoMotion; else root.dataset.logoMotion = 'off';
        store.set('chemhub-logo-motion', on ? 'on' : 'off');
        dispatchEvent(new CustomEvent('molastria:logo-motion', { detail: { on } }));
      }
    }
    dispatchEvent(new CustomEvent('molastria:motion', { detail: { on: !reduced, reduced } }));
  }
  function setMotionPref(reduced, opts = {}) {
    const val = reduced === null ? null : (reduced ? 'off' : 'on');
    store.set('molastria-motion', val);
    syncMotionFlags(motionReduced(), opts.syncBackdrop !== false);
    panels?.onDisplayChange?.();
  }
  function applyDisplay() {
    const d = display(), e = effective(d);
    const applyZoom = (zoom) => {
      root.style.zoom = zoom === 1 ? '' : String(zoom);
      root.style.setProperty('--cr-interface-zoom', String(zoom));
      dispatchEvent(new Event('molastria:zoom'));
      displayFrames(e);
      panels?.reclampOverlays();
    };
    if (e.text === 1) root.style.removeProperty('--cr-text-zoom'); else root.style.setProperty('--cr-text-zoom', String(e.text));
    if (d.font) root.dataset.font = d.font; else delete root.dataset.font;
    if (d.reduced) root.dataset.motion = 'off'; else delete root.dataset.motion;
    if (d.motion === 'off') { root.dataset.bgMotion = 'off'; root.dataset.logoMotion = 'off'; }
    applyZoom(desktopApp ? 1 : e.zoom);
    if (desktopApp) window.__TAURI_INTERNALS__.invoke('set_zoom', { value: d.zoom }).catch(() => applyZoom(e.zoom));
  }
  function displayFrames(e) {
    const pageZoom = parseFloat(root.style.zoom) || 1, k = pageZoom * e.text;
    for (const f of document.querySelectorAll('iframe[data-display-frame]')) {
      const main = f.closest('main'), readingZoom = main ? parseFloat(getComputedStyle(main).zoom) || 1 : 1;
      const outer = pageZoom * readingZoom, s = f.style, on = k !== 1;
      s.zoom = outer === 1 ? '' : String(1 / outer);
      s.width = s.height = on ? `${100 / k}%` : '';
      s.transform = on ? `scale(${k})` : '';
      s.transformOrigin = on ? '0 0' : '';
    }
  }
  let resizing = 0;
  addEventListener('resize', () => { cancelAnimationFrame(resizing); resizing = requestAnimationFrame(() => { applyDisplay(); panels?.renderDisplay?.(); }); });
  motionMQ.addEventListener?.('change', () => { if (!store.get('molastria-motion')) { syncMotionFlags(motionReduced(), false); panels?.renderDisplay?.(); } });
  addEventListener('storage', (e) => { if (e.key === 'molastria-motion') { syncMotionFlags(motionReduced(), false); panels?.renderDisplay?.(); } });
  const dispBtn = nav.querySelector('#cr-disp');
  function setDisplay(key, value) {
    if (key === 'motion') { setMotionPref(value === '' || value === null ? null : value === 'off' || value === true); return; }
    store.set(`molastria-${key}`, value === 1 || value === '' ? null : String(value));
    applyDisplay();
    panels?.onDisplayChange?.();
  }
  function step(key, dir) {
    const list = DISPLAY[key], cur = display()[key];
    let i = list.findIndex((v) => Math.abs(v - cur) < 1e-6);
    if (i < 0) i = list.indexOf(1);
    setDisplay(key, list[Math.max(0, Math.min(list.length - 1, i + dir))]);
  }
  dispBtn.addEventListener('click', () => withPanels((p) => p.toggleDisplay()));
  // Desktop/PWA zoom keys: Ctrl/⌘ with = − 0.
  if (desktopApp || homeScreenApp) {
    document.addEventListener('keydown', (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (e.key === '=' || e.key === '+') { e.preventDefault(); step('zoom', 1); }
      else if (e.key === '-' || e.key === '_') { e.preventDefault(); step('zoom', -1); }
      else if (e.key === '0') { e.preventDefault(); setDisplay('zoom', 1); }
    });
  }
  applyDisplay();
  window.MolAstriaDisplay = {
    open: () => withPanels((p) => p.openDisplay()),
    close: (refocus) => panels?.closeDisplay?.(refocus),
    set: setDisplay,
    get: display,
  };
  navCtx = {
    en, L, esc, link, GROUPS, GROUP_IDS, ITEMS, byId, name, TOOL_IDS, GORDER, TORDER,
    getPins: () => pins, getCompact: () => compact, setNavDragging: (v) => { navDragging = v; },
    ordered, writeOrder, saveOrder, fit, currentId, isCurrentSub, readAccount, planOf, upUnseen, syncOn, addScript,
    pinA, lens, grid4, person,
    root, nav, pinBox, menuBtn, grpBox, toolBox, grpBtns, mega, jumpBtn, acctBtn, acctPop, dispBtn, phone,
    DISPLAY, desktopApp, homeScreenApp, store, display, effective, applyDisplay, setDisplay, step,
    DialogController,
  };
  const tablists = new WeakMap(), isSel = (t) => t.getAttribute('aria-selected') === 'true';
  const setTI = (ts, ai) => ts.forEach((t, i) => t.setAttribute('tabindex', i === ai ? '0' : '-1'));
  function bindTablist(root, opts = {}) {
    if (!root) return { sync() {}, destroy() {} };
    const prev = tablists.get(root);
    if (prev) { prev.sync(); return prev; }
    const sel = opts.tabSelector || '[role="tab"]', vert = opts.orientation === 'vertical';
    const getTabs = () => [...root.querySelectorAll(sel)].filter((t) => !t.disabled && !t.hidden);
    const sync = () => { const ts = getTabs(); if (ts.length) setTI(ts, Math.max(0, ts.findIndex(isSel))); };
    const onClick = (e) => { const t = e.target.closest?.(sel); if (t && root.contains(t)) { sync(); queueMicrotask(sync); } };
    const onKey = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const p = vert ? 'ArrowUp' : 'ArrowLeft', n = vert ? 'ArrowDown' : 'ArrowRight';
      if (![p, n, 'Home', 'End'].includes(e.key)) return;
      const cur = e.target.closest?.(sel), ts = getTabs(), i = cur && root.contains(cur) ? ts.indexOf(cur) : -1;
      if (i < 0) return;
      e.preventDefault();
      const ni = e.key === n ? (i + 1) % ts.length : e.key === p ? (i - 1 + ts.length) % ts.length : e.key === 'Home' ? 0 : ts.length - 1, nt = ts[ni];
      setTI(ts, ni);
      if (typeof opts.onSelect === 'function') opts.onSelect(nt, ni); else nt.click();
      sync();
      const ft = getTabs();
      ((nt.isConnected && isSel(nt) ? nt : ft.find(isSel)) || (nt.isConnected ? nt : ft[ni]))?.focus();
    };
    root.addEventListener('keydown', onKey); root.addEventListener('click', onClick); sync();
    const api = { sync, destroy() { root.removeEventListener('keydown', onKey); root.removeEventListener('click', onClick); tablists.delete(root); } };
    tablists.set(root, api);
    return api;
  }
  const autoTabs = () => document.querySelectorAll('[role="tablist"][data-a11y-tablist]').forEach((el) => bindTablist(el));
  if (document.readyState === 'complete') autoTabs(); else document.addEventListener('DOMContentLoaded', autoTabs, { once: true });
  const dismissOverlay=(box,o={})=>{if(!box)return null;const a=document.activeElement;let dst=null;if(o.restoreFocus||(a&&box.contains?.(a))){const pick=(v)=>{if(!v||dst)return;if(Array.isArray(v)){v.forEach(pick);return;}if(typeof v==='function'){pick(v(box));return;}if(typeof v==='string'){try{document.querySelectorAll(v).forEach(pick);}catch{}return;}if(v!==document.body&&v!==document.documentElement&&!box.contains?.(v)&&isVisibleEl(v)&&!v.disabled&&v.getAttribute?.('aria-disabled')!=='true'&&typeof v.focus==='function')dst=v;};pick(o.fallback??o.fallbacks);if(dst){if(!dst.hasAttribute?.('tabindex')&&!dst.isContentEditable&&!dst.matches?.(FOCUSABLE)){dst.setAttribute('tabindex','-1');dst.addEventListener?.('blur',()=>dst.removeAttribute('tabindex'),{once:true});}try{dst.focus({preventScroll:true});}catch{try{dst.focus();}catch{}}}}if(typeof o.remove==='function')o.remove(box);else box.remove?.();return dst;};
  window.MolAstriaA11y = Object.freeze({ bindTablist, dismissOverlay });
  window.bindTablist = bindTablist;
  // Language switch/restore (nav/nav-lang-restore.js).
  const RESTORE = 'molastria-lang-restore';
  let langRestoreLoading = null;
  const loadLangRestore = () => {
    if (window.MolAstriaLangRestore) return Promise.resolve(window.MolAstriaLangRestore);
    if (!langRestoreLoading) {
      langRestoreLoading = addScript('nav/nav-lang-restore.js')
        .then(() => window.MolAstriaLangRestore)
        .catch((e) => { langRestoreLoading = null; throw e; });
    }
    return langRestoreLoading;
  };
  try {
    if (sessionStorage.getItem(RESTORE)) {
      if (window.MolAstriaLangRestore) window.MolAstriaLangRestore.restore();
      else if (window.__CHEM_LINK__) window.__MOLASTRIA_LANG_RESTORE_PENDING__ = true;
      else loadLangRestore().then((m) => m?.restore()).catch(() => {});
    }
  } catch { /* private mode */ }
  function switchLang(target) {
    if (target === (en ? 'en' : 'zh')) return;
    if (window.MolAstriaLangRestore) window.MolAstriaLangRestore.switchLang(en);
    else loadLangRestore().then((m) => m.switchLang(en)).catch(() => {
      const next = en ? 'zh' : 'en';
      try { localStorage.setItem('chemhub-lang', next); } catch {}
      location.reload();
    });
  }
  window.MolAstriaSwitchLang = switchLang;
  nav.querySelector('#cr-lang').addEventListener('click', () => switchLang());

  // First visit, no Chinese among the browser's languages: offer English (why only an offer: nav/nav-lang-offer.js).
  try {
    if (!en && !navigator.webdriver && !/(^|,)zh/i.test(navigator.languages || 'zh') && !localStorage.getItem('chemhub-lang') && !localStorage.getItem('molastria-lang-offer')) addScript('nav/nav-lang-offer.js').catch(() => {});
  } catch { /* private mode */ }
  const aiButton = nav.querySelector('#cr-ai');
  let loading = null;
  // Cloud sync when enabled and signed in.
  if (readAccount() && syncOn() && location.protocol !== 'file:' && !window.MolAstriaSync) {
    (window.MOLASTRIA_SYNC_CORE ? Promise.resolve() : addScript('sync/sync-core.js')).then(() => window.MolAstriaSync || addScript('sync/sync.js')).catch(() => {});
  }
  if (section !== 'pet' && !['chat', 'radar', 'research', 'qchem'].includes(section) && !window.__CHEM_LINK__) {
    let want = false;
    try { want = !!localStorage.getItem('molastria-pet') && localStorage.getItem('molastria-pet-buddy') !== 'off' && sessionStorage.getItem('molastria-pet-buddy-hide') !== '1'; } catch { /* private mode */ }
    if (want) (window.MolAstriaPetCore ? Promise.resolve() : addScript('pet/pet-core.js')).then(() => addScript('pet/pet-buddy.js')).catch(() => {});
  }
  let upLoading = null;
  const loadUpdates = () => {
    if (window.MolAstriaUpdates) return Promise.resolve(window.MolAstriaUpdates);
    if (!upLoading) {
      if (!document.querySelector('link[data-updates-css]')) {
        const css = document.createElement('link');
        css.rel = 'stylesheet'; css.href = link('updates/updates.css'); css.dataset.updatesCss = '';
        document.head.append(css);
      }
      upLoading = (window.MOLASTRIA_UPDATES_CORE ? Promise.resolve() : addScript('updates/updates-core.js'))
        .then(() => window.MOLASTRIA_UPDATES || addScript('updates/updates-data.js'))
        .then(() => window.MolAstriaUpdates || addScript('updates/updates.js'))
        .then(() => window.MolAstriaUpdates)
        .catch((e) => { upLoading = null; throw e; });
    }
    return upLoading;
  };
  const openUpdates = (opts) => loadUpdates().then((u) => u.open(opts)).catch(() => {});
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[data-updates]');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
    e.preventDefault();
    const fromAcct = !!a.closest('.cr-acct-pop');
    if (fromAcct) panels?.closeAcct?.();
    openUpdates(fromAcct ? { opener: acctBtn, onBack: () => withPanels((p) => p.openAcct()) } : { opener: a });
  });
  window.addEventListener('molastria:updates', () => paintAcct());
  window.MolAstriaOpenUpdates = openUpdates;
  {
    const q = new URLSearchParams(location.search);
    if (q.get('updates') === '1') {
      const go = () => openUpdates();
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go, { once: true }); else go();
      try { q.delete('updates'); history.replaceState(history.state, '', `${location.pathname}${q.toString() ? `?${q}` : ''}${location.hash}`); } catch {}
    } else if (section === 'search' && !firstVisit && !navigator.webdriver && !window.__CHEM_LINK__ && location.protocol !== 'file:') {
      const show = () => {
        if (document.hidden) return document.addEventListener('visibilitychange', show, { once: true });
        if (upUnseen() && readUp()?.pop !== UPDATES_LATEST) openUpdates({ auto: true });
      };
      setTimeout(show, document.documentElement.dataset.entrance ? 2600 : 1400);
    }
  }
  const loadAI = () => {
    if (window.ChemAI) return Promise.resolve(window.ChemAI);
    if (!loading) loading = (window.CHEMHUB_AI_CONFIG ? Promise.resolve() : addScript('ai/config.js'))
      .then(() => window.ChemAI || addScript('ai/ai.js'))
      .then(() => window.ChemAI)
      .catch((e) => { loading = null; throw e; });
    return loading;
  };
  const refreshDot = () => {
    let ready = false;
    try { const s = JSON.parse(localStorage.getItem('chemhub-ai') || 'null'); ready = !!(s && (s.provider === 'proxy' || s.keys?.[s.provider])); } catch {}
    if (!ready) ready = !!readAccount()?.pro;
    if (!ready) try { ready = !!sessionStorage.getItem('chemhub-ai-key'); } catch {}
    if (!ready && window.CHEMHUB_AI_CONFIG?.proxy) ready = true;
    aiButton.dataset.ready = String(ready);
    aiButton.title = ready ? 'AI 助手（已配置）' : 'AI 助手：先在设置里填入 DeepSeek 或 Muse 的 API key';
  };
  refreshDot();
  document.addEventListener('chemhub:ai-config', refreshDot);
  document.addEventListener('molastria:account', () => { paintAcct(); refreshDot(); });
  try {
    if (readAccount() && !sessionStorage.getItem('molastria-account-checked') && !window.__CHEM_LOCATION__) {
      sessionStorage.setItem('molastria-account-checked', '1');
      (window.MOLASTRIA_PAY ? Promise.resolve() : addScript('pay/config.js'))
        .then(() => window.MolAstriaAccount || addScript('pay/account.js'))
        .then(() => window.MolAstriaAccount.refresh())
        .catch(() => {});
    }
  } catch {}
  aiButton.addEventListener('click', () => loadAI().then((ai) => ai.openDrawer()).catch((e) => alert(e.message)));
  window.ChemHub = Object.assign(window.ChemHub || {}, { link, loadAI, isDark });

  // Auto-hide header on narrow/short viewports while scrolling down.
  const tight = matchMedia('(max-width:760px),(max-height:480px)');
  let away = false, lastY = scrollY, jump = Infinity;
  const measure = () => { root.style.setProperty('--cr-nav-height', away ? 'env(safe-area-inset-top,0px)' : `${nav.offsetHeight}px`); panels?.reclampOverlays(); };
  const setAway = (v) => { if (v !== away) { away = v; root.classList.toggle('cr-nav-away', v); measure(); } };
  measure();
  new ResizeObserver(measure).observe(nav);
  const jumps = () => { jump = performance.now() + 900; }, byHand = () => { jump = 0; };
  for (const t of ['load', 'click', 'popstate', 'hashchange']) addEventListener(t, jumps, true);
  for (const t of ['wheel', 'touchmove']) addEventListener(t, byHand, { capture: true, passive: true });
  addEventListener('keydown', (e) => { if (e.key === 'Tab') jumps(); else if (/^(Arrow|Page|Home|End| )/.test(e.key)) byHand(); }, true);
  addEventListener('scroll', () => {
    const d = scrollY - lastY, now = performance.now();
    if (scrollY < 160) setAway(false);
    if (now < jump) jump = Math.max(jump, now + 200); // a smooth jump is still running
    else if (Math.abs(d) < 8) return;
    else if (scrollY >= 160) setAway(tight.matches && d > 0 && !nav.querySelector(':focus-visible,[aria-expanded=true]'));
    lastY = scrollY;
  }, { passive: true });
  nav.addEventListener('focusin', () => setAway(false));
  tight.addEventListener?.('change', () => setAway(false));

  // Desktop download or tablet home-screen card. iPadOS can report a Mac user agent.
  const here = (window.__CHEM_LOCATION__ || location).pathname || '';
  const ua = navigator.userAgent;
  const tablet = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) || (/Android/.test(ua) && !/Mobile/.test(ua))
    || (matchMedia('(hover:none) and (pointer:coarse)').matches && Math.min(screen.width, screen.height) >= 600 && !/iPhone|iPod|Mobile/.test(ua));
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  let dlEl = null;
  if (!window.__MOLASTRIA_DESKTOP__ && !window.__TAURI_INTERNALS__ && !standalone && !/\/download\/(index\.html)?$/.test(here) && (tablet || !/Android|iPhone|iPad|iPod|Mobile/i.test(ua))) {
    const mount = () => { dlEl = window.__MOLASTRIA_DOWNLOAD_CARD__({ tablet, link, root }); };
    if (window.__MOLASTRIA_DOWNLOAD_CARD__) mount();
    else addScript('nav/nav-download.js').then(mount).catch(() => {});
  } else {
    root.style.setProperty('--cr-dl-clearance', '0px');
  }

  // WCAG 2.4.11 focus clearance.
  {
    let tabF=0,ptr=false,ptrT=0;
    const clearYield=()=>{if(dlEl?.hasAttribute('data-focus-yield'))dlEl.removeAttribute('data-focus-yield');};
    document.addEventListener('pointerdown',()=>{ptr=true;clearTimeout(ptrT);ptrT=setTimeout(()=>{ptr=false;},500);clearYield();},true);
    document.addEventListener('keydown',(e)=>{
      if(e.key==='Tab'){root.setAttribute('data-cr-tabbing','');window.scrollTo({top:scrollY,behavior:'instant'});cancelAnimationFrame(tabF);tabF=requestAnimationFrame(()=>root.removeAttribute('data-cr-tabbing'));}
      ptr=false;clearTimeout(ptrT);
    },true);
    document.addEventListener('focusout',(e)=>{if(!e.relatedTarget||e.relatedTarget===document.body||e.relatedTarget===root)clearYield();},true);
    const ov=(a,b,p=0)=>a.width>0&&a.height>0&&b.width>0&&b.height>0&&a.left-p<b.right&&a.right+p>b.left&&a.top-p<b.bottom&&a.bottom+p>b.top;
    const isScrollableY=(el)=>/(auto|scroll)/.test(getComputedStyle(el).overflowY)&&el.scrollHeight>el.clientHeight+1;
    const shR=(r,dy)=>dy?{left:r.left,right:r.right,top:r.top-dy,bottom:r.bottom-dy,width:r.width,height:r.height}:r;
    const topObs=(t,tr)=>{
      let bot=0;
      const chk=(o,rect)=>{
        if(!o||o===t||o.contains(t)||t.contains(o))return;
        const cs=getComputedStyle(o);
        if(cs.display==='none'||cs.visibility==='hidden'||cs.opacity==='0')return;
        const r=rect||o.getBoundingClientRect();
        if(r.height>0&&r.height<=180&&r.bottom>0&&r.left<tr.right&&r.right>tr.left)bot=Math.max(bot,r.bottom);
      };
      chk(nav);
      for(const s of document.querySelectorAll('.wb-tabs,[data-sticky-header]')){const r=s.getBoundingClientRect();if(r.top<=bot+24)chk(s,r);}
      if(tr.top-6<bot+184){
        const px=Math.max(4,Math.min(innerWidth-4,tr.left+tr.width/2)),py=Math.max(0,Math.min(innerHeight-1,Math.round(bot+6)));
        for(const h of document.elementsFromPoint(px,py))for(let p=h;p&&p!==document.body&&p!==root;p=p.parentElement){
          if(p===t||p.contains(t)||t.contains(p))break;
          if(/fixed|sticky/.test(getComputedStyle(p).position)){const r=p.getBoundingClientRect();if(r.top<=bot+24&&r.height<=160)chk(p,r);break;}
        }
      }
      return bot;
    };
    const dlRect=(t)=>{
      if(!dlEl||dlEl.contains(t)||dlEl.hasAttribute('data-blocked')||getComputedStyle(dlEl).display==='none')return null;
      const r=dlEl.getBoundingClientRect();
      return r.width>0&&r.height>0?r:null;
    };
    document.addEventListener('focusin',(e)=>{
      const el=e.target;
      if(!(el instanceof HTMLElement)||el===document.body||el===root||el.tagName==='MAIN'||dlEl?.contains(el)
        ||el.closest('.cr-header,.cr-arrange,.cr-bgpick,.cr-disp,.cr-acct-pop,.cr-mega,.cr-update,dialog,[role="dialog"]')){clearYield();return;}
      if(ptr)return;
      const raw=el.getBoundingClientRect();
      if(!raw.width||!raw.height){clearYield();return;}
      let sc=null,sd=0;
      for(let p=el.parentElement;p&&p!==document.body&&p!==root;p=p.parentElement){
        if(!isScrollableY(p))continue;
        sc=p;
        const pr=p.getBoundingClientRect(),w=raw.top-8<pr.top?raw.top-8-pr.top:raw.bottom+8>pr.bottom?raw.bottom+8-pr.bottom:0;
        if(w){const c=p.scrollTop;sd=Math.max(0,Math.min(Math.max(0,p.scrollHeight-p.clientHeight),c+w))-c;}
        break;
      }
      let er=shR(raw,sd),wd=0,ydl=false;
      const topLim=topObs(el,er),dlr=dlRect(el),sy=scrollY,maxY=Math.max(0,(document.scrollingElement||root).scrollHeight-innerHeight);
      if(topLim>0&&er.top-6<topLim){const du=er.top-(topLim+10);if(du<0){const cl=Math.max(-sy,du);wd+=cl;er=shR(er,cl);}}
      if(dlr){
        if(ov(er,dlr,6)){const dd=er.bottom+10-dlr.top;if(dd>0&&er.top-dd>=topLim+10){const cl=Math.min(Math.max(0,maxY-(sy+wd)),dd);wd+=cl;er=shR(er,cl);}}
        ydl=ov(er,dlr,6);
      }
      if(sc&&sd)sc.scrollTop+=sd;
      if(wd)window.scrollBy({top:wd,behavior:'instant'});
      if(ydl){if(dlEl.getAttribute('data-focus-yield')!=='true')dlEl.setAttribute('data-focus-yield','true');}else clearYield();
    },true);
  }

  // SW=false kill switch (docs/RUNBOOK.md).
  const SW = true;
  const sw = navigator.serviceWorker;
  if (sw && window.isSecureContext && /^https?:$/.test(location.protocol) && !window.__CHEM_LOCATION__ && !window.__MOLASTRIA_DESKTOP__
    && !window.__TAURI_INTERNALS__ && !window.__TAURI__ && !/(^|\.)localhost$|^127\.|^\[::1\]$/.test(location.hostname)) {
    addEventListener('load', () => {
      if (!SW) {
        sw.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
        caches.keys().then((ks) => ks.forEach((k) => { if (k.startsWith('molastria-')) caches.delete(k); })).catch(() => {});
        return;
      }
      const first = !sw.controller;
      sw.register(link('sw.js')).then(() => sw.ready).then((r) => {
        if (!first || !r.active) return;
        const seen = new Set([location.href, link('nav/nav-panels.js'), link('nav/nav-panels.css'), link('nav/nav-lang-restore.js'), link('nav/nav-download.js'), link('shared-canvas-theme.js')]);
        if (section === 'dance') seen.add(link('dance/engine.js')); // bundled WASM exceeds 1 MiB
        if (section === 'search') {
          seen.add(link('websearch/web-core.js'));
          seen.add(link('websearch/web.js'));
        }
        for (const e of performance.getEntriesByType('resource')) {
          if (typeof e.name !== 'string') continue;
          const size = e.decodedBodySize || e.encodedBodySize || 0;
          if (size > 1024 * 1024) continue;
          try {
            const u = new URL(e.name, location.href);
            if (u.origin === location.origin) seen.add(u.href);
          } catch {}
        }
        r.active.postMessage({ cache: [...seen] });
      }).catch(() => {});
    });
  }

  // #demo-<id>: the chapter readers list every demo with its chapter, so open it from that list.
  const openDemo = () => {
    const m = /^#demo-([\w-]+)$/.exec(location.hash);
    if (!m || document.getElementById(m[0].slice(1))) return;
    let n = 0;
    const t = setInterval(() => {
      const a = document.querySelector(`a[data-open][data-demo="${m[1]}"]`);
      if (a || ++n > 50) clearInterval(t);
      a?.click();
    }, 100);
  };
  addEventListener('hashchange', openDemo);
  addEventListener('load', openDemo, { once: true });

  // Public analytics token on molastria.com only. Respect GPC and Do Not Track.
  const ANALYTICS = '';
  if (ANALYTICS && /(^|\.)molastria\.com$/.test(location.hostname) && !window.__MOLASTRIA_DESKTOP__ && !window.__TAURI_INTERNALS__
    && !navigator.globalPrivacyControl && navigator.doNotTrack !== '1' && !navigator.webdriver) {
    addEventListener('load', () => {
      const b = document.createElement('script');
      b.defer = true;
      b.src = 'https://static.cloudflareinsights.com/beacon.min.js';
      b.setAttribute('data-cf-beacon', JSON.stringify({ token: ANALYTICS, spa: false }));
      document.head.appendChild(b);
    }, { once: true });
  }

  // Desktop app: offer the newer version on GitHub Releases.
  if (window.__MOLASTRIA_DESKTOP__ && window.__TAURI_INTERNALS__) {
    addScript('nav/nav-desktop-updater.js').catch(() => {});
  }
})();
