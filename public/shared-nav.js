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
    s.onerror = () => reject(new Error('AI 模块加载失败'));
    document.head.append(s);
  });
  const section = document.body.dataset.section || 'search';
  // Pages whose content is drawn by script (body.js-render) stay hidden until every deferred script has run; see shared-nav.css.
  document.addEventListener('DOMContentLoaded', () => document.body.classList.add('cr-ready'), { once: true });
  if (document.readyState === 'complete') document.body.classList.add('cr-ready');
  // 我的学习（me/）的打卡：页面做完一件学习的事（答对一道题、复习一张卡、研习台走一步……）时调用 window.MolAstriaActivity('quiz')。
  // 记在 molastria-me 的当天（本地日期）一格里，只留最近 400 天；格式和清洗规则在 me/me-core.js，这里是同一套的最小写法。
  if (!window.MolAstriaActivity) {
    const KINDS = ['learn', 'practice', 'review', 'quiz', 'check', 'play', 'read', 'code', 'other'];
    const p2 = (n) => String(n).padStart(2, '0');
    const dk = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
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
  // ── 全站导航（2026-11-10 改版）：二十多个栏目分成五组，每组一个按钮，点开是一块大菜单（每个栏目一句说明，大的栏目带子展馆）；
  //    窄屏（iPad 竖屏、手机）只留一个“栏目”按钮，打开后五组从上到下排开。菜单顶部能搜索栏目，Ctrl / ⌘ + K 在任何页面直接打开。
  //    常用的栏目可以“固定到顶栏”：固定的入口直接显示在分组按钮后面（放不下就只留在菜单里），能在顶栏上拖动换位，存 molastria-nav-pins。
  //    文字自带中英两版（translate="no"），不经过 i18n.js。
  const en = document.documentElement.lang === 'en';
  const L = (zh, e) => (en ? e : zh);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const GROUPS = [
    { id: 'find', zh: '发现', en: 'Discover', hint: ['找资源、读新论文、看研究版图', 'Find resources, new papers and the research landscape'], items: [
      ['search', 'index.html', '统一搜索', 'Search', '一次搜遍目录、讲解手册和收藏夹', 'One search across the catalogue, handbook and saved items', 0],
      ['atlas', 'atlas/index.html#resources', '数据库', 'Databases', '按类别浏览数据库与研究资源', 'Browse databases and research resources by category', 0],
      ['openchemindex', 'open-chem-index/index.html', '化学软件图谱', 'Chemistry Software Atlas', '按学科和平台检索 OpenChemIndex 化学工具', 'Find chemistry software by discipline and platform in OpenChemIndex', 1],
      ['network', 'hub/network.html', '网状查询', 'Network', '资源、方法和概念之间的关系网', 'How resources, methods and concepts connect', 0],
      ['research', 'research-atlas/index.html', '研究图谱', 'Research Atlas', '中美大学的数理化研究网络与产业地图', 'Maths, physics and chemistry research networks of US and Chinese universities', 0],
      ['toronto', 'toronto/index.html', '多伦多大学 · AI 化学', 'U of T · AI Chemistry', '加速联盟、八个自驱实验室、Matter Lab、清洁能源实验室、A3MD 等组织，附合作企业、论文和参与方式', 'The Acceleration Consortium, eight self-driving labs, Matter Lab, Clean Energy Lab, A3MD and more, with partner companies, papers and ways in', 0],
      ['radar', 'radar/index.html', '预印本雷达', 'Preprint Radar', '28 个预印本来源的新论文', 'New papers from 28 preprint servers', 0],
      ['digest', 'digest/index.html', '每周精选', 'Weekly Picks', '每周值得读的计算化学论文和点评', 'Computational chemistry papers worth reading each week, with notes', 0],
      ['news', 'news/index.html', '化学与材料新闻', 'Chemistry News', '最新的化学和材料研究，配图解和能动手调的演示，DOI 逐条核对', 'Recent chemistry and materials research, explained with figures and hands-on demos; every DOI checked', 1],
      ['hub', 'hub/index.html', '论文与社区', 'Papers & Community', '论文快照、论坛和社区讨论', 'Paper snapshots, forums and community threads', 0],
      ['chat', 'chat/index.html', '讨论室', 'Discussion Rooms', '多人实时聊天：七个主题房间，也可以自己开一间', 'Real-time chat: seven topic rooms, or open your own', 0],
    ] },
    { id: 'learn', zh: '学习', en: 'Learn', hint: ['从讲解、视频到 AI 家教和小游戏', 'From explainers and videos to an AI tutor and games'], items: [
      ['manual', 'manual/index.html', '讲解手册', 'Handbook', '25 章中英双语的计算化学讲解', '25 bilingual chapters on computational chemistry', 0],
      ['chemistry', 'chemistry/index.html', '化学学科馆', 'Chemistry Disciplines', '无机、有机、物理、分析到材料、环境、核化学和化学工程，十四个展馆', 'Fourteen halls, from inorganic, organic, physical and analytical chemistry to materials, the environment, nuclear chemistry and chemical engineering', 0, [['无机化学', 'Inorganic', 'chemistry/inorganic/index.html'], ['有机化学', 'Organic', 'chemistry/organic/index.html'], ['物理化学', 'Physical', 'chemistry/physical/index.html'], ['分析化学', 'Analytical', 'chemistry/analytical/index.html']]],
      ['videos', 'videos/index.html', '教学视频', 'Videos', 'YouTube 和哔哩哔哩上的课程与教程', 'Courses and tutorials on YouTube and Bilibili', 0],
      ['programming', 'programming/index.html', '编程语言', 'Programming', '计算物理与化学要用的编程语言，从入门到并行', 'The programming languages of computational physics and chemistry, from basics to parallel', 0],
      ['learn', 'learn/index.html', '研习台', 'Study Desk', 'AI 家教：先摸底、画路线、一步一检', 'An AI tutor: probe, plan, then teach step by step', 0],
      ['me', 'me/index.html', '我的学习', 'My Study', '连续打卡、每周目标和各栏目的进度汇在一页', 'Your streak, weekly goal and progress across the site on one page', 0],
      ['review', 'review/index.html', '复习卡片', 'Flashcards', '间隔重复复习术语和学过的知识点', 'Spaced repetition for terms and what you learned', 0],
      ['qchem', 'qchem/index.html', '游乐场', 'Playground', '二十个小游戏（五个 3D）和浏览器里的量子化学计算器', 'Twenty games (five in 3D) and a quantum chemistry calculator in the browser', 0],
      ['shelf', 'shelf/index.html', '书架', 'Bookshelf', '核对过的教材和讲解手册摆成书架，也能放自己的书', 'Checked textbooks and the Handbook on wooden shelves, plus your own books', 0],
      ['pet', 'pet/index.html', '小宠物', 'Pets', '领养一只 3D 吉祥物：摸摸、喂食、陪它玩，升级换装', 'Adopt a 3D mascot: pat it, feed it, play, and dress it up as it levels', 0],
    ] },
    { id: 'explore', zh: '探索', en: 'Explore', hint: ['量子世界与基础科学的前沿', 'Quantum science and the frontiers of fundamental science'], items: [
      ['quantum', 'quantum/index.html', '量子嘉年华', 'Quantum Carnival', '四个展馆：量子物理、计算机、算法、生物学', 'Four pavilions: quantum physics, computers, algorithms and biology', 0, [['量子物理', 'Quantum physics', 'quantum/physics/index.html'], ['量子计算机', 'Quantum computers', 'quantum/computing/index.html'], ['量子算法', 'Quantum algorithms', 'quantum/algorithms/index.html'], ['量子生物学', 'Quantum biology', 'quantum/biology/index.html']]],
      ['fundamental', 'fundamental-science/index.html', '进一步基础科学发现', 'Fundamental Science', '尚未解决的基础问题，每条标明研究状态', 'Open fundamental questions, each with its research status', 0, [['数学基础与探索', 'Mathematical foundations', 'fundamental-science/math/index.html']]],
      ['nmr', 'nmr/index.html', '核磁共振', 'NMR', '从 1938 年的分子束到 1.2 GHz、超极化和 AI 解谱，附五个动手演示', 'From the 1938 molecular beam to 1.2 GHz, hyperpolarisation and AI analysis, with five hands-on demos', 1, [['NMRium 谱图处理', 'NMRium processing', 'nmr/nmrium/index.html'], ['逐步解谱讲解', 'Step-by-step walkthroughs', 'nmr/walkthrough/index.html']]],
      ['spectra', 'spectra/index.html', '谱图馆', 'Spectra Hall', '91 种分析方法的谱图怎么来、怎么读：红外、质谱、GC-MS、LC-MS、色谱、衍射、热分析、冷冻电镜和高分子表征，附实测谱和 78 个演示', 'How the spectra of 91 analytical methods arise and how to read them: IR, MS, GC-MS, LC-MS, chromatography, diffraction, thermal analysis, cryo-EM and polymer characterisation, with measured spectra and 78 demos', 0],
      ['macro', 'macro/index.html', '热、统计与流体', 'Heat, Statistics & Flow', '热力学、统计力学、流体力学、相变与重整化群四章，从可逆的元胞自动机讲到熵、Navier–Stokes 方程和临界现象，附十个演示', 'Thermodynamics, statistical mechanics, fluid mechanics, and phase transitions with the renormalisation group in four chapters, from reversible cellular automata to entropy, the Navier–Stokes equation and critical phenomena, with ten demos', 0],
      ['optics', 'optics/index.html', '光学', 'Optics', '波场水槽、干涉、衍射、光栅、X 射线晶体衍射、偏振、透镜和阿贝成像八章，附十二个演示', 'Eight chapters from a wave tank to interference, diffraction, gratings, X-ray crystallography, polarisation, lenses and Abbe imaging, with twelve demos', 0],
      ['quasi', 'quasiparticles/index.html', '准粒子', 'Quasiparticles', '声子、空穴、费米液体、磁振子、激子、极化子、等离激元、极化激元、库珀对和任意子十二章，附十三个演示；另有九章的声子馆', 'Twelve chapters on phonons, holes, Fermi liquids, magnons, excitons, polarons, plasmons, polaritons, Cooper pairs and anyons, with thirteen demos, plus a nine-chapter Phonon hall', 0, [['声子馆', 'Phonon hall', 'quasiparticles/phonons/index.html']]],
      ['group', 'group-theory/index.html', '群论', 'Group Theory', '从对称操作到特征标表、分子振动、晶体场、空间群、李群、角动量和能带，十二章，附十五个演示（含点群判定流程图，可以贴 XYZ 坐标判定点群）', 'Twelve chapters from symmetry operations to character tables, vibrations, ligand fields, space groups, Lie groups, angular momentum and bands, with fifteen demos including a point-group flowchart and a paste-your-XYZ point-group finder', 0],
      ['dft', 'dft/index.html', '密度泛函理论', 'Density Functional Theory', '从 Thomas–Fermi、Hohenberg–Kohn 和 Kohn–Sham 到 Jacob 阶梯、LAK、RSX-r²SCAN、σ-泛函、Skala 与 2026 前沿，十章、十二个现算演示与 E_xc 百年数学史六语转盘', 'Ten chapters from Thomas–Fermi, Hohenberg–Kohn and Kohn–Sham to Jacob’s ladder, LAK, RSX-r²SCAN, σ-functionals, Skala and 2026 frontiers, with twelve live demos and the 6-language E_xc history dial', 1, [['E_xc 数学史转盘', 'E_xc history dial', 'dft/history/index.html']]],
      ['reaction', 'reaction/index.html', '反应动力学', 'Reaction Kinetics', '反应怎样越过势垒：势能面、NEB 和 IRC、过渡态理论、RRKM、隧穿、同位素效应、微观动力学和能量跨度，八章十三个演示', 'How reactions cross barriers: potential energy surfaces, NEB and IRC, transition state theory, RRKM, tunnelling, isotope effects, microkinetics and the energetic span, in eight chapters and thirteen demos', 0],
      ['em', 'em/index.html', '电磁学与介电', 'Electromagnetism & Dielectrics', '从麦克斯韦方程到多极矩、介电常数、溶剂化模型、Debye 弛豫、磁性、辐射、色散力和 Ewald 求和，十二章，附十五个演示', 'Twelve chapters from Maxwell’s equations to multipoles, dielectric constants, solvation models, Debye relaxation, magnetism, radiation, dispersion forces and Ewald sums, with fifteen demos', 0],
      ['tensor', 'tensor/index.html', '张量网络与强关联', 'Tensor Networks', '从纠缠和面积律到矩阵乘积态、DMRG、PEPS，再到 CASSCF、铁硫簇和 FeMoco 这些强关联分子，十章，附十四个演示（含浏览器里真跑的 DMRG）', 'Ten chapters from entanglement and the area law to matrix product states, DMRG and PEPS, and on to CASSCF, iron–sulfur clusters and FeMoco, with fourteen demos including a DMRG that really runs in your browser', 0],
      ['photochem', 'photochem/index.html', '光化学与激发态', 'Photochemistry & Excited States', '从吸收、Jablonski 图、Franck–Condon 和 Kasha 规则到锥形交叉、Marcus 电子转移、TADF、光催化和生命里的光化学，十一章，附十五个演示', 'Eleven chapters from absorption, the Jablonski diagram, Franck–Condon and Kasha’s rule to conical intersections, Marcus electron transfer, TADF, photocatalysis and photochemistry in living things, with fifteen demos', 0],
      ['md', 'md/index.html', '分子动力学与自由能', 'Molecular Dynamics & Free Energy', '从牛顿方程、积分器和恒温器讲到力场、炼金术自由能、伞形采样、元动力学、Jarzynski 等式和马尔可夫态模型，十章，附十二个现算的演示', 'Ten chapters from Newton’s equations, integrators and thermostats to force fields, alchemical free energies, umbrella sampling, metadynamics, the Jarzynski equality and Markov state models, with twelve live demos', 0],
      ['catalyst', 'catalysts/index.html', '人工催化剂', 'Artificial Catalysts', '自组装的笼、MOF 和沸石、人工金属酶、从头设计的酶、有机小分子、单原子和纳米酶：怎么加速，怎么判断一个加速是真的，十章十四个演示', 'Self-assembled cages, MOFs and zeolites, artificial metalloenzymes, de novo enzymes, organocatalysts, single atoms and nanozymes: how they accelerate, and how to tell a real acceleration from a claimed one, in ten chapters with fourteen demos', 1],
      ['realms', 'physics-realms/index.html', '物理疆界图', 'Realms of Physics', '42 个物理理论和它们之间的关系图', '42 physical theories and how they connect', 0],
      ['particles', 'particles/index.html', 'GPU 粒子力场', 'GPU Particle HIVE', 'WebGPU 实时万级粒子与多体势模拟：Lennard-Jones、Morse 自组装、Tersoff 共价网络与重力凝聚', 'Real-time WebGPU particle compute simulator with Lennard-Jones, Morse self-assembly, simplified Tersoff covalent networks, and 3D mixtures', 1],
      ['vision', 'vision/index.html', '愿景：工业革命2.5', 'Vision: Industrial Revolution 2.5', '站长的文章，和 MolAstria 接下来能做什么', 'The operator’s essay, and what MolAstria can do next', 0],
    ] },
    { id: 'models', zh: '模型与 AI', en: 'Models & AI', hint: ['科学模型、在线计算和 AI 研究流程', 'Science models, online computing and AI research workflows'], items: [
      ['openmodels', 'open-models/index.html', '开放模型馆', 'Open Model Hall', 'Meta、DeepMind、微软、英伟达等 13 家机构的开放科学模型', 'Open science models from Meta, DeepMind, Microsoft, NVIDIA and 9 more', 0, [['Meta', 'Meta', 'meta/index.html'], ['Google DeepMind', 'Google DeepMind', 'open-models/deepmind/index.html'], ['微软', 'Microsoft', 'open-models/microsoft/index.html'], ['英伟达', 'NVIDIA', 'open-models/nvidia/index.html'], ['深势科技', 'DP Technology', 'open-models/dp/index.html'], ['全部 13 家', 'All 13 labs', 'open-models/index.html#om-orgs']]],
      ['industry', 'industry/index.html', 'AI 化学企业图谱', 'AI Chemistry Companies', '八十多家做 AI 化学、材料发现、模拟软件、量子化学和自驱实验室的公司', 'Eighty-plus companies in AI chemistry, materials discovery, simulation software, quantum chemistry and self-driving labs', 0],
      ['scimodels', 'scimodels/index.html', '科学大模型', 'Science LLMs', '27 个科学语言模型和价格对比', '27 science language models and a price comparison', 0],
      ['aimath', 'ai-math/index.html', '前沿 AI 数学', 'Frontier AI Maths', '大模型、扩散、流匹配和强化学习背后的数学：44 个主题，各带一个能调的演示', 'The mathematics behind large models, diffusion, flow matching and RL: 44 topics, each with a demo to adjust', 0],
      ['nequip', 'nequip/index.html', 'NequIP 等变势', 'NequIP', '会跟着分子一起转的神经网络势：对称性、球谐函数、张量积、力和数据效率，八章十个演示', 'A neural-network potential that turns with the molecule: symmetry, spherical harmonics, tensor products, forces and data efficiency in eight chapters and ten demos', 0],
      ['chemml', 'chem-ml/index.html', '化学机器学习', 'Chemistry ML', '分子怎样变成数字、高斯过程、贝叶斯优化、主动学习、生成模型、自驱实验室和评估的陷阱，十章十八个演示', 'Turning molecules into numbers, Gaussian processes, Bayesian optimisation, active learning, generative models, self-driving labs and evaluation pitfalls in ten chapters and eighteen demos', 0],
      ['world', 'world-models/index.html', '世界模型', 'World Models', '会在脑子里“想”下一步的模型：从 Dreamer、JEPA、Genie 到学出来的模拟器，以及它们和分子动力学、机器学习势、自驱实验室的联系，十一章十三个演示', 'Models that imagine the next step: from Dreamer, JEPA and Genie to learned simulators, and how they connect to molecular dynamics, ML potentials and self-driving labs, in eleven chapters and thirteen demos', 1],
      ['protein', 'protein-design/index.html', 'AI 蛋白质设计', 'AI Protein Design', 'OpenAI、DeepMind、Baker 组、EvolutionaryScale 和中国团队的成果汇总：十一章十二个演示，每项标明有没有湿实验验证', 'Results from OpenAI, DeepMind, the Baker lab, EvolutionaryScale and Chinese groups: eleven chapters, twelve demos, and a level of evidence on every result', 1],
      ['models', 'models/index.html', '模型接口', 'Model API', '在线跑 16 个机器学习势和 xTB：优化、频率、过渡态、光谱', 'Run 16 machine-learning potentials and xTB online: optimisation, frequencies, transition states, spectra', 0],
      ['lab', 'lab/index.html', 'AI 实验室', 'AI Lab', 'AI 化学家提出分子、计算来验证的闭环演示', 'An AI chemist proposes molecules and computation checks them', 0],
      ['train', 'train/index.html', '训练 Agent', 'Train an Agent', '用开放模型当老师训练自己的小模型', 'Train your own small model with open teachers', 0],
      ['agent', 'atlas/index.html#agent', 'Agent 工程', 'Agent Engineering', '计算化学 MCP 服务器和 Agent 的做法', 'An MCP server for computational chemistry and agent patterns', 0],
    ] },
    { id: 'make', zh: '工具', en: 'Tools', hint: ['写输入、投稿、接数据、装桌面版', 'Write inputs, publish, use the data, get the app'], items: [
      ['code', 'code/index.html', '开源代码台', 'Code Desk', '计算化学程序的输入生成、输出解读、热化学与软件体检，另有 quacc 流水线和晶体声子', 'Input generation, output reading, thermochemistry and health checks for chemistry codes, plus quacc pipelines and crystal phonons', 0],
      ['extract', 'extract/index.html', '文献信息抽取', 'Literature Extractor', '一组分工的 AI 智能体从反应图和 PDF 读出反应、条件、产率和底物表，规则代入 R 基团、核对打分，导出 JSON / CSV', 'A team of AI agents reads reactions, conditions, yields and scope tables from figures and PDFs; rules fill R groups, check and score; export JSON / CSV', 0],
      ['workbench', 'workbench/index.html', '计算工作台', 'Workbench', '读写九种结构格式、搭晶体和表面、写反应路径和批量作业的输入、构象归簇、R/S 标记，画分子轨道、Hirshfeld 面和 IGM / IGMH 弱相互作用，读红外拉曼紫外和优化收敛', 'Nine structure formats, crystals and surfaces, reaction-path and batch inputs, conformer clustering, R/S labels; orbitals, Hirshfeld surfaces and IGM / IGMH weak interactions; IR, Raman, UV–vis and convergence from outputs', 1],
      ['paper', 'paper/index.html', '论文工坊', 'Paper Studio', '用你自己的 API key 把想法和实验记录写成 LaTeX 论文：大纲、找真实文献并核对、画图、模拟审稿和修改；科研工坊、投稿体检、LaTeX 助手', 'Bring your own API key to turn an idea and an experimental log into a LaTeX paper: outline, real checked references, figures, simulated review and revision; research studio, submission check, LaTeX copilot', 1],
      ['journals', 'journals/index.html', '期刊发表', 'Journals', '期刊选择与投稿指导', 'Choosing a journal and submitting', 0],
      ['api', 'api/index.html', '开放数据接口', 'Open Data API', '程序可读的数据集、JS / Python 库与计算接口', 'Machine-readable datasets, JS / Python clients and the compute API', 0],
      ['download', 'download/index.html', '桌面版', 'Desktop App', 'Windows 和 macOS 应用，可在本机跑 UMA', 'Windows and macOS app that can run UMA locally', 0],
    ] },
  ];
  // A read-only copy of the sections in their default order, for pages that list them (the home page's "全部栏目").
  // Paths are written from the site root.
  window.MolAstriaNav = Object.freeze({ groups: GROUPS.map((g) => Object.freeze({ id: g.id, zh: g.zh, en: g.en, hint: g.hint,
    items: g.items.map(([id, path, zh, e, dz, de, , subs]) => Object.freeze({ id, path, zh, en: e, dz, de, subs: (subs || []).map(([sz, se, sp]) => ({ zh: sz, en: se, path: sp })) })) })) });
  // Each person's own order of the five groups and of the buttons on the right (dragged in the header, saved per browser).
  // Unknown or missing ids fall back to the default order, so a new group or button simply appears at its usual place.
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
  // Pinned modules (each person's own, saved per browser). Old saved orders (molastria-nav-order) do not carry over: the bar is new.
  const PINS = 'molastria-nav-pins';
  const readPins = () => { try { const v = JSON.parse(localStorage.getItem(PINS) || '[]'); return Array.isArray(v) ? v.filter((id) => byId.has(id)) : []; } catch { return []; } };
  let pins = readPins();
  const savePins = (ids) => { pins = ids.filter((id, i) => byId.has(id) && ids.indexOf(id) === i); try { if (pins.length) localStorage.setItem(PINS, JSON.stringify(pins)); else localStorage.removeItem(PINS); } catch { /* private mode */ } };

  // MolAstria mark: a benzene ring on an electron orbit, with a four-point star. Monochrome, inverts with the theme.
  const mark = '<svg class="cr-mark" viewBox="0 0 40 40" aria-hidden="true"><rect class="m-tile" width="40" height="40" rx="9"/><ellipse class="m-hair" cx="19" cy="21" rx="15" ry="5.6" transform="rotate(-28 19 21)"/><path class="m-line" d="M19 11.2 27.5 16.1v9.8L19 30.8l-8.5-4.9v-9.8Z"/><circle class="m-thin" cx="19" cy="21" r="4.9"/><circle class="m-dot" cx="5.7" cy="26" r="1.3"/><path class="m-star" d="M30.6 5.2c.45 2.9 1.5 3.95 4.4 4.4-2.9.45-3.95 1.5-4.4 4.4-.45-2.9-1.5-3.95-4.4-4.4 2.9-.45 3.95-1.5 4.4-4.4Z"/><circle class="m-dot" cx="35" cy="17.5" r=".7"/></svg>';
  const palette = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.9 1.2-1.8-.5-1.2.2-2.4 1.5-2.4H17a4 4 0 0 0 4-4C21 7 17 3 12 3Z"/><circle cx="7.5" cy="11" r="1.1"/><circle cx="10.5" cy="7" r="1.1"/><circle cx="15" cy="7.5" r="1.1"/></svg>';
  const moon = '<svg class="cr-theme-dark" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg>';
  const sun = '<svg class="cr-theme-light" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M4.6 4.6l1.6 1.6M17.8 17.8l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.6 19.4l1.6-1.6M17.8 6.2l1.6-1.6"/></svg>';
  const spark = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 3c.6 4.4 2.6 6.4 7 7-4.4.6-6.4 2.6-7 7-.6-4.4-2.6-6.4-7-7 4.4-.6 6.4-2.6 7-7Z"/><path d="M19 15.5c.25 1.6.9 2.25 2.5 2.5-1.6.25-2.25.9-2.5 2.5-.25-1.6-.9-2.25-2.5-2.5 1.6-.25 2.25-.9 2.5-2.5Z"/></svg>';
  const textSize = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5.5h10M8 5.5v13M13.5 11h7.5M17.25 11v7.5"/></svg>';
  const chevron = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 3.5 3 3 3-3"/></svg>';
  const lens = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>';
  const grid4 = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.6"/></svg>';
  const person = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.2-3.9 4.1-5.8 7.5-5.8s6.3 1.9 7.5 5.8"/></svg>';

  // Pro account summary cached by pay/account.js; signed-in Pro users go straight to their account page.
  const readAccount = () => { try { return localStorage.getItem('molastria-session') ? JSON.parse(localStorage.getItem('molastria-account') || 'null') : null; } catch { return null; } };

  // ── 最近更新（updates/）：UPDATES_LATEST 是 updates/updates-data.js 里最新一条的日期（tools/updates-test.mjs 核对两边一致）。
  //    每页载入时把这一页记进 molastria-updates.p（进度圈用：打开过就算看过；同一套写法在 updates-core.js 的 normPath / visit）；
  //    第一次来的人（首页进场动画是 full，或者本机没有任何 MolAstria 存档）直接记成看过最新一版，不弹也不亮小点。
  const UPDATES_LATEST = '2026-12-12', UKEY = 'molastria-updates';
  const readUp = () => { try { const v = JSON.parse(localStorage.getItem(UKEY) || 'null'); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; } };
  const firstVisit = (() => {
    if (document.documentElement.dataset.entrance === 'full') return true;
    try { return !Object.keys(localStorage).some((k) => /^(molastria|chemhub)-/.test(k) && !['molastria-entrance', 'molastria-lang-restore', 'chemhub-lang', UKEY].includes(k)); } catch { return false; }
  })();
  if (!window.__CHEM_LINK__) {
    try {
      const up = readUp() || (firstVisit ? { v: 1, seen: UPDATES_LATEST, pop: UPDATES_LATEST } : { v: 1 });
      const rel = location.pathname.startsWith(base.pathname) ? location.pathname.slice(base.pathname.length) : '';
      const here = decodeURIComponent(rel).replace(/(^|\/)index\.html$/, '$1');
      const list = Array.isArray(up.p) ? up.p.filter((x) => typeof x === 'string' && x !== here) : [];
      up.p = list.concat(here).slice(-300);
      localStorage.setItem(UKEY, JSON.stringify(up));
    } catch { /* private mode: no progress rings, no dot */ }
  }
  const upUnseen = () => { const u = readUp(); return !!u && !(typeof u.seen === 'string' && u.seen >= UPDATES_LATEST); };

  // The buttons on the right, by id; drawn in each person's saved order. The account button replaces the old "Pro" pill: it
  // reads "登录 / Sign in" until someone signs in, then shows their initial; it opens a small glass panel (see "Account" below).
  // the lock: the one-off-purchase section (vault/). No name on it, on purpose, and out of the way on purpose: a small glyph at the end
  // of the legal line under every page (not in the header or the menu). It shows open once this account owns it.
  const lockShut = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2.2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/><path d="M12 15v2.5"/></svg>';
  const lockOpen = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2.2"/><path d="M8 11V7.5a4 4 0 0 1 7.6-1.7"/><path d="M12 15v2.5"/></svg>';
  const TOOLS = {
    jump: `<button class="cr-icon-btn cr-jump" type="button" id="cr-jump" data-tool="jump" aria-label="${L('搜索栏目', 'Search sections')}" title="${L('搜索栏目（Ctrl / ⌘ + K）', 'Search sections (Ctrl / ⌘ + K)')}" aria-haspopup="dialog" aria-controls="cr-mega">${lens}</button>`,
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
    + `<div class="cr-mega" id="cr-mega" hidden translate="no" role="dialog" aria-label="${L('全部栏目', 'All sections')}"></div>`
    + `<div class="cr-tools">${toolOrder.map((k) => TOOLS[k]).join('')}</div>`
    + `<div class="cr-acct-pop" id="cr-acct-pop" hidden translate="no" role="dialog" aria-label="${L('账号', 'Account')}"></div>`;
  {
    const staticSkip = document.querySelector('a.skip, a.skip-link, a.network-skip');
    const skip = document.createElement('a');
    skip.className = 'cr-skip';
    if (staticSkip) {
      const href = staticSkip.getAttribute('href') || '#main';
      const label = staticSkip.textContent.trim() || L('跳到主要内容', 'Skip to main content');
      const id = staticSkip.id;
      const zh = staticSkip.getAttribute('data-zh');
      const enText = staticSkip.getAttribute('data-en');
      const tr = staticSkip.getAttribute('translate');
      staticSkip.remove();
      skip.setAttribute('href', href);
      skip.textContent = label;
      if (id) skip.id = id;
      if (zh != null) skip.setAttribute('data-zh', zh);
      if (enText != null) skip.setAttribute('data-en', enText);
      if (tr != null) skip.setAttribute('translate', tr);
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

  // ── Bar or compact. The bar shows the five group buttons and as many pinned links as fit; when even the groups do not fit
  //    (iPad portrait, phones, large interface scale) a single "栏目" button opens every group at once.
  const phone = matchMedia('(max-width:760px)');
  let compact = false;
  const fits = () => row.scrollWidth <= row.clientWidth + 0.5;
  let navDragging = false; // while a pinned link is lifted the row keeps its layout
  const fit = () => {
    if (navDragging) return;
    const was = compact;
    items.forEach((a) => { a.hidden = false; });
    menuBtn.hidden = true;
    grpBtns.forEach((b) => { b.hidden = false; });
    compact = phone.matches;
    nav.classList.remove('cr-hide-tagline');
    if (!compact) {
      // Give the reader's pinned sections the space used by the optional subtitle before hiding any links.
      if (items.length && !fits()) nav.classList.add('cr-hide-tagline');
      for (let i = items.length - 1; i >= 0 && !fits(); i--) items[i].hidden = true;
      compact = !fits();
    }
    if (compact) {
      grpBtns.forEach((b) => { b.hidden = true; });
      menuBtn.hidden = false;
      items.forEach((a) => { a.hidden = !phone.matches; });
    }
    nav.classList.toggle('cr-compact', compact);
    if (was !== compact && !mega.hidden) panels?.onCompactChange?.();
    markCurrent();
  };

  // ── Shared dialog controller for #cr-mega, .cr-arrange, #cr-acct-pop, #cr-disp-panel, #cr-bgpick, #cai-drawer, .cai-mascots, .up-sheet, #pb-bub, and .sh-dlg-box.
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const focusablesOf = (el) => (el ? [...el.querySelectorAll(FOCUSABLE)].filter((n) => !n.hidden && n.offsetParent !== null && !n.closest('[hidden]')) : []);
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
      // Chrome multiplies 100vh by CSS zoom, so at 150% overlays ran past the window:
      // measure in viewport coordinates and convert back into the panel's own CSS pixels.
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
    const isVisibleEl = (el) => {
      if (!el || !el.isConnected) return false;
      if (el.closest('[hidden], [aria-hidden="true"]')) return false;
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 || r.height > 0;
    };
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
    const hasActiveModal = () => stack.some((d) => isModal(d) && d.isOpen()) || hasUntrackedModal();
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
      const top = [...stack].reverse().find((d) => d.isOpen());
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
        if (!d.isOpen() || isModal(d) || !shouldDismissOutside(d)) continue;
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

  // ── Lazy interactive panels (mega-menu, search, arrange modal, header drag, account popover, display popover).
  let navCtx = null;
  const loadNavPanels = () => {
    if (panels) return Promise.resolve(panels);
    if (window.__MOLASTRIA_NAV_PANELS_INIT__) {
      panels = window.__MOLASTRIA_NAV_PANELS_INIT__(navCtx);
      return Promise.resolve(panels);
    }
    if (!panelsPromise) {
      panelsPromise = addScript('nav/nav-panels.js')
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
  // Ctrl / ⌘ + K opens or toggles the global section search menu on every page.
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented && !panels?.isMegaOpen?.()) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
      if (DialogController.hasActiveModal()) return;
      if (DialogController.hasActiveModal()) return;
      e.preventDefault();
      const prevActive = document.activeElement;
      withPanels((p) => p.onShortcutK(prevActive));
    }
  });

  fit();
  // Re-fit when the row's width changes and when web fonts finish loading.
  new ResizeObserver(fit).observe(row);
  document.addEventListener('chemhub:i18n', fit);
  document.fonts?.ready.then(fit);
  window.addEventListener('hashchange', markCurrent);
  // On phones the pinned links scroll sideways: bring the current one into view.
  const current = pinBox.querySelector('[aria-current]');
  if (current && pinBox.scrollWidth > pinBox.clientWidth) pinBox.scrollLeft = Math.max(0, current.offsetLeft - (pinBox.clientWidth - current.offsetWidth) / 2);

  // ── Brand notice (TRADEMARKS.md): one line under the page's footer, or after its content. Full-screen app pages skip it.
  {
    const legal = document.createElement('p');
    legal.className = 'cr-legal';
    legal.innerHTML = `© ${new Date().getFullYear()} MolAstria · <a href="${link('about/index.html')}">阿斯特赖亚科技（Morning Glory）旗下项目</a> · <a href="${link('vision/index.html')}">愿景：工业革命2.5</a> · <span>由 Jiasheng Fu 运营；MolAstria 名称、徽标与吉祥物归 16513778 Canada Inc. 所有，保留所有权利；网站代码以 MIT 许可开源</span> · <a href="https://github.com/FelixJiashengFu/chem-research-molastria/blob/main/TRADEMARKS.md" target="_blank" rel="noopener noreferrer">品牌说明</a> · <a href="${link('api/index.html')}">开放数据接口</a> · <a href="${link('index.html?updates=1')}" data-updates translate="no">${L('更新记录', 'What’s new')}</a> <a class="cr-lock" id="cr-lock" href="${link('vault/index.html')}" aria-label="${L('锁区', 'Locked section')}"${section === 'vault' ? ' aria-current="page"' : ''}>${(readAccount()?.owns?.includes('v1') ? lockOpen : lockShut).replace('width="17" height="17"', 'width="12" height="12"')}</a>`;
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

  // ── Thin drag/reorder triggers: load nav-panels.js on first sortable pointerdown or Alt+Shift+Arrow, replaying the gesture.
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


  // ── Account. One button in place of the old "Pro" pill: "登录 / Sign in" until someone signs in, then their initial (a gold
  //    ring for Pro, VIP and lab plans). It opens a small glass panel with everything the Pro pill and the account page lead
  //    to: signing in, the plan and this period's AI allowance, API keys, the weekly picks, Pro, the desktop app, and signing out.
  //    Everything comes from the cached summary (molastria-account); nothing is fetched to draw it.
  const acctBtn = nav.querySelector('#cr-acct'), acctPop = nav.querySelector('#cr-acct-pop');
  const planOf = (a) => {
    // the same reading as the account page: a grant without a billing cycle is a VIP card or the site admin's own access
    const gifted = !!a.grant && a.role === 'pro' && !a.cycle;
    const kind = gifted ? (a.grant.source === 'admin' ? 'admin' : 'vip') : ['pro', 'owner', 'member'].includes(a.role) && a.pro ? a.role : 'free';
    return { kind, label: { pro: 'Pro', owner: L('课题组', 'Lab'), member: L('课题组成员', 'Lab member'), free: L('免费账号', 'Free account'), vip: 'VIP', admin: L('站长', 'Admin') }[kind] };
  };
  // Cloud sync (sync/sync.js): on when molastria-sync is "on"; the last result is in molastria-sync-status.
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
  // Phones have no room for one more button in the first row: there the account button sits at the end of the second row,
  // opposite 栏目 (where the Pro link used to be), and goes back to its saved place among the buttons on wider screens.
  const homeAcct = () => {
    if (phone.matches) { if (acctBtn.parentNode !== row) row.append(acctBtn); return; }
    if (acctBtn.parentNode === toolBox) return;
    const o = ordered(TOOL_IDS, readOrder(TORDER)), after = o.slice(o.indexOf('acct') + 1);
    toolBox.insertBefore(acctBtn, after.map((id) => toolBox.querySelector(`:scope > [data-tool="${id}"]`)).find(Boolean) || null);
  };
  homeAcct();
  phone.addEventListener?.('change', () => { panels?.closeAcct?.(); homeAcct(); });
  acctBtn.addEventListener('click', () => withPanels((p) => p.toggleAcct()));
  // another tab signing in or out
  addEventListener('storage', (e) => { if (e.key === 'molastria-account' || e.key === 'molastria-session') { paintAcct(); refreshDot(); } });
  document.addEventListener('molastria:sync', () => { if (!acctPop.hidden) { panels?.fillAcct?.(); panels?.reclampOverlays(); } });
  paintAcct();

  // 主题：未手动选择时跟随系统；点击后在浅色 / 深色之间切换并记住。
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

  // 显示设置：界面缩放（整个页面）、正文字号（<main> 里的内容）、字体。每页 <head> 的小脚本先套用保存的值，避免页面跳一下。
  // 桌面版用 WebView 自己的缩放（Rust 命令 set_zoom，排版和浏览器缩放一样重新流动）；网站和 iPad 主屏幕应用用 CSS zoom。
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
  const display = () => ({ zoom: savedScale('zoom'), text: savedScale('text'), font: store.get('molastria-font') || '' });
  // CSS zoom does not change the width that media queries see, so the page keeps its wide layout in less room. Cap the combined
  // factor to what this window holds: at least 520 px of layout on tablets and desktops, 330 px on phones. The desktop app's own
  // zoom does change that width, so there only the reading size counts. Saved choices stay; the shown values are the capped ones.
  const roomFor = () => { const w = innerWidth; return w >= 760 ? w / 520 : w / 330; };
  const below = (key, v) => { const list = DISPLAY[key], i = list.findIndex((x) => Math.abs(x - v) < 1e-6); return i > 0 ? list[i - 1] : v; };
  function effective(d = display()) {
    let z = d.zoom, t = d.text;
    const room = roomFor(), factor = () => (desktopApp ? t : z * t);
    while (factor() > room + 1e-9 && t > 1) t = below('text', t);
    while (!desktopApp && factor() > room + 1e-9 && z > 1) z = below('zoom', z);
    return { zoom: z, text: t, capped: z !== d.zoom || t !== d.text };
  }
  function applyDisplay() {
    const d = display(), e = effective(d);
    const applyZoom = (zoom) => {
      root.style.zoom = zoom === 1 ? '' : String(zoom);
      root.style.setProperty('--cr-interface-zoom', String(zoom));
      displayFrames(e);
      panels?.reclampOverlays();
    };
    if (e.text === 1) root.style.removeProperty('--cr-text-zoom'); else root.style.setProperty('--cr-text-zoom', String(e.text));
    if (d.font) root.dataset.font = d.font; else delete root.dataset.font;
    applyZoom(desktopApp ? 1 : e.zoom);
    if (desktopApp) window.__TAURI_INTERNALS__.invoke('set_zoom', { value: d.zoom }).catch(() => applyZoom(e.zoom));
  }
  // Cancel inherited CSS zoom (including the reading size when the frame is inside main). Scale the frame's
  // narrower viewport with a transform, so Chromium and WebKit see the same size in its media queries.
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
  const dispBtn = nav.querySelector('#cr-disp');
  function setDisplay(key, value) {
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
  // In the desktop app and the home-screen app the browser's own zoom keys are missing: Ctrl / ⌘ with = − 0 change the scale.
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
  // Shared roving-tabindex helper for [role="tablist"] controls.
  function bindTablist(root, opts = {}) {
    if (!root) return { sync() {}, destroy() {} };
    const selector = opts.tabSelector || '[role="tab"]';
    const vertical = opts.orientation === 'vertical';
    const getTabs = () => [...root.querySelectorAll(selector)].filter((t) => !t.disabled && !t.hidden);
    const sync = () => {
      const tabs = getTabs();
      if (!tabs.length) return;
      let activeIdx = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
      if (activeIdx < 0) activeIdx = 0;
      tabs.forEach((t, i) => t.setAttribute('tabindex', i === activeIdx ? '0' : '-1'));
    };
    const onKeydown = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const prevKey = vertical ? 'ArrowUp' : 'ArrowLeft';
      const nextKey = vertical ? 'ArrowDown' : 'ArrowRight';
      if (![prevKey, nextKey, 'Home', 'End'].includes(e.key)) return;
      const cur = e.target.closest && e.target.closest(selector);
      if (!cur || !root.contains(cur)) return;
      const tabs = getTabs();
      const idx = tabs.indexOf(cur);
      if (idx < 0 || !tabs.length) return;
      e.preventDefault();
      let nextIdx = idx;
      if (e.key === nextKey) nextIdx = (idx + 1) % tabs.length;
      else if (e.key === prevKey) nextIdx = (idx - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = tabs.length - 1;
      const nextTab = tabs[nextIdx];
      tabs.forEach((t, i) => t.setAttribute('tabindex', i === nextIdx ? '0' : '-1'));
      if (typeof opts.onSelect === 'function') opts.onSelect(nextTab, nextIdx);
      else nextTab.click();
      sync();
      const freshTabs = getTabs();
      const target = nextTab.isConnected
        ? nextTab
        : (freshTabs.find((t) => t.getAttribute('aria-selected') === 'true') || freshTabs[nextIdx]);
      if (target) target.focus();
    };
    root.addEventListener('keydown', onKeydown);
    sync();
    return {
      sync,
      destroy() { root.removeEventListener('keydown', onKeydown); },
    };
  }
  window.MolAstriaA11y = Object.freeze({ bindTablist });
  window.bindTablist = bindTablist;
  // Language: remembered per browser; snapshot/restore lives in nav/nav-lang-restore.js and loads only on switch or restore.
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

  // AI 助手：首次点击时再加载 ai/ai.js，平时不增加页面体积。
  const aiButton = nav.querySelector('#cr-ai');
  let loading = null;
  // Cloud sync runs on every page once it is switched on (pro/account.html#sync-card) and someone is signed in.
  if (readAccount() && syncOn() && location.protocol !== 'file:' && !window.MolAstriaSync) {
    (window.MOLASTRIA_SYNC_CORE ? Promise.resolve() : addScript('sync/sync-core.js')).then(() => window.MolAstriaSync || addScript('sync/sync.js')).catch(() => {});
  }
  // 小宠物（pet/）：领养过的人在别的页面右下角看到它。关掉（molastria-pet-buddy = off）或这个会话收起了就不载。
  // 嵌着整个应用的页面（雷达、研究图谱、游乐场）和讨论室的右下角留给页面自己。
  if (section !== 'pet' && !['chat', 'radar', 'research', 'qchem'].includes(section) && !window.__CHEM_LINK__) {
    let want = false;
    try { want = !!localStorage.getItem('molastria-pet') && localStorage.getItem('molastria-pet-buddy') !== 'off' && sessionStorage.getItem('molastria-pet-buddy-hide') !== '1'; } catch { /* private mode */ }
    if (want) (window.MolAstriaPetCore ? Promise.resolve() : addScript('pet/pet-core.js')).then(() => addScript('pet/pet-buddy.js')).catch(() => {});
  }
  // 最近更新的面板：点了才载入（updates/ 的四个文件，约 20 KB）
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
      // 地址里不留 ?updates=1，刷新或分享时不再弹
      try { q.delete('updates'); history.replaceState(history.state, '', `${location.pathname}${q.toString() ? `?${q}` : ''}${location.hash}`); } catch { /* file:// */ }
    } else if (section === 'search' && !firstVisit && !navigator.webdriver && !window.__CHEM_LINK__ && location.protocol !== 'file:') {
      // 首页：每一版自动弹一次，等进场动画（约 1.2 秒）收完、页面闲下来再弹；别的面板开着就不打扰
      const u = readUp();
      if (u && u.pop !== UPDATES_LATEST && upUnseen()) {
        setTimeout(() => {
          if (document.hidden || document.querySelector('dialog[open], .cr-mega:not([hidden]), .cr-acct-pop:not([hidden])')) return;
          try { const v = readUp() || {}; v.pop = UPDATES_LATEST; localStorage.setItem(UKEY, JSON.stringify(v)); } catch { return; }
          openUpdates();
        }, document.documentElement.dataset.entrance ? 2600 : 1400);
      }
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
  // Re-check the subscription once per browser session, so lapsed plans and this month's quota stay current.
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

  const measure = () => { root.style.setProperty('--cr-nav-height', `${nav.offsetHeight}px`); panels?.reclampOverlays(); };
  measure();
  new ResizeObserver(measure).observe(nav);

  // Floating card, bottom-left, on the web pages only: not in the desktop app, not on the download page itself, not on
  // phones, and not when the site already runs as a home-screen app. Computers get "download the desktop app" (shared-nav.css
  // also hides that one on narrow or touch-only screens); iPads and other tablets get "添加到主屏幕", which links to
  // the download page's home-screen steps. iPadOS Safari reports itself as a Mac: its touch screen tells it apart.
  // × folds the card into a round icon, remembered per browser; the icon unfolds it again.
  const here = (window.__CHEM_LOCATION__ || location).pathname || '';
  const ua = navigator.userAgent;
  const tablet = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) || (/Android/.test(ua) && !/Mobile/.test(ua))
    || (matchMedia('(hover:none) and (pointer:coarse)').matches && Math.min(screen.width, screen.height) >= 600 && !/iPhone|iPod|Mobile/.test(ua));
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  let dlEl = null;
  if (!window.__MOLASTRIA_DESKTOP__ && !window.__TAURI_INTERNALS__ && !standalone && !/\/download\/(index\.html)?$/.test(here) && (tablet || !/Android|iPhone|iPad|iPod|Mobile/i.test(ua))) {
    const FOLD = 'molastria-dl-folded';
    const offline = location.protocol === 'file:' || !!window.__CHEM_LOCATION__; // disk copy or single-file build
    const arrow = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14"/></svg>`;
    const plus = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4.5"/><path d="M12 8.5v7M8.5 12h7"/></svg>`;
    const icon = tablet ? plus : arrow, to = tablet ? '#home-screen' : '';
    const dl = document.createElement('aside');
    dlEl = dl;
    dl.className = 'cr-dl';
    if (tablet) dl.dataset.variant = 'home';
    dl.setAttribute('aria-label', tablet ? '添加到主屏幕' : '桌面版下载');
    dl.innerHTML = `<a class="cr-dl-card" href="${offline ? `https://molastria.com/download/${to}` : link(`download/index.html${to}`)}"${offline ? ' target="_blank" rel="noopener"' : ''}><span class="cr-dl-ic">${icon(18)}</span><span class="cr-dl-tx"><b>${tablet ? '添加到主屏幕' : '下载桌面版'}</b><small>${tablet ? '全屏使用 · 离线可读' : /Mac/.test(ua) ? 'macOS · Windows' : 'Windows · macOS'}</small></span></a>`
      + `<button type="button" class="cr-dl-x" aria-label="${tablet ? '收起添加到主屏幕卡片' : '收起下载卡片'}" title="收起"><svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="m3 3 6 6M9 3 3 9"/></svg></button>`
      + `<button type="button" class="cr-dl-fab" aria-label="${tablet ? '展开添加到主屏幕卡片' : '展开桌面版下载'}" title="${tablet ? '添加到主屏幕' : '下载桌面版'}">${icon(19)}</button>`;
    const setDlClearance = (value) => root.style.setProperty('--cr-dl-clearance', value);
    let place = () => {};
    const fold = (on, focus) => {
      dl.dataset.folded = String(on);
      try { if (on) localStorage.setItem(FOLD, '1'); else localStorage.removeItem(FOLD); } catch {}
      place();
      if (focus) dl.querySelector(on ? '.cr-dl-fab' : '.cr-dl-card').focus();
    };
    try { dl.dataset.folded = String(localStorage.getItem(FOLD) === '1'); } catch { dl.dataset.folded = 'false'; }
    dl.querySelector('.cr-dl-x').addEventListener('click', () => fold(true, true));
    dl.querySelector('.cr-dl-fab').addEventListener('click', () => fold(false, true));
    document.body.append(dl);
    // Keep clear of the page: start right of a fixed or sticky left column (atlas sidebar, handbook contents), stay
    // hidden where the corner holds an embedded app or another pinned element (radar, qchem), and give scrolling
    // pages room at the end so their footer can scroll above the card.
    const space = document.createElement('div');
    space.className = 'cr-dl-space';
    space.setAttribute('aria-hidden', 'true');
    const pinned = (el) => {
      if (el.closest('.cr-bg, .cr-header')) return null;
      for (; el && el !== document.body && el !== root; el = el.parentElement) if (/fixed|sticky/.test(getComputedStyle(el).position)) return el;
      return null;
    };
    const under = (x, y) => document.elementsFromPoint(Math.max(0, Math.min(x, innerWidth - 1)), Math.max(0, Math.min(y, innerHeight - 1))).filter((el) => !dl.contains(el));
    place = () => {
      if (getComputedStyle(dl).display === 'none') {
        space.remove();
        setDlClearance('0px');
        return;
      }
      let left = 18;
      for (const x of [8, 40, 120]) for (const el of under(x, innerHeight - 40).slice(0, 3)) {
        const r = pinned(el)?.getBoundingClientRect(); // a column: near the left edge, narrow, tall
        if (r && r.left < 160 && r.width < innerWidth * 0.45 && r.height > innerHeight * 0.3) left = Math.max(left, Math.round(r.right + 18));
      }
      dl.style.setProperty('--cr-dl-left', `${left}px`);
      const b = dl.getBoundingClientRect();
      const blocked = [0.12, 0.5, 0.88].some((f) => under(b.left + b.width * f, b.top + b.height / 2).some((el) => el.tagName === 'IFRAME' || pinned(el)));
      dl.toggleAttribute('data-blocked', blocked);
      if (blocked || dl.dataset.folded === 'true' || !b.height) {
        setDlClearance('0px');
      } else {
        setDlClearance(`calc(${Math.ceil(b.height) + 34}px + env(safe-area-inset-bottom, 0px))`);
      }
      if (!blocked && getComputedStyle(document.body).display === 'block' && root.scrollHeight > innerHeight + 4) document.body.append(space); else space.remove();
    };
    let wait = 0;
    const later = () => { clearTimeout(wait); wait = setTimeout(place, 200); };
    requestAnimationFrame(place);
    addEventListener('load', () => { place(); setTimeout(place, 1200); });
    new ResizeObserver(later).observe(document.body); // pages that render their columns after load
    addEventListener('resize', later);
    addEventListener('scroll', later, { passive: true });
    document.addEventListener('chemhub:i18n', later);
  } else {
    root.style.setProperty('--cr-dl-clearance', '0px');
  }

  // Shared focus-clearance guard (WCAG 2.2 SC 2.4.11 / SC 2.4.12): ensure keyboard-focused controls are never obscured
  // by .cr-header, sticky page subheaders (such as .wb-tabs), or .cr-dl. Yields .cr-dl temporarily when a control at
  // the bottom of a short or non-scrollable page still intersects it.
  {
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let pointerActive = false;
    let pointerTimer = 0;
    const clearYield = () => { if (dlEl) dlEl.removeAttribute('data-focus-yield'); };
    document.addEventListener('pointerdown', () => {
      pointerActive = true;
      clearTimeout(pointerTimer);
      pointerTimer = setTimeout(() => { pointerActive = false; }, 500);
      clearYield();
    }, true);
    document.addEventListener('keydown', () => {
      pointerActive = false;
      clearTimeout(pointerTimer);
    }, true);
    document.addEventListener('focusout', (e) => {
      if (!e.relatedTarget || e.relatedTarget === document.body || e.relatedTarget === root) clearYield();
    }, true);

    const rectsOverlap = (a, b, pad = 0) => (
      a.width > 0 && a.height > 0 && b.width > 0 && b.height > 0
      && a.left - pad < b.right && a.right + pad > b.left
      && a.top - pad < b.bottom && a.bottom + pad > b.top
    );
    const isScrollableY = (el) => {
      const s = getComputedStyle(el);
      return /(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 1;
    };
    const topObstructionBottom = (target, targetRect) => {
      let bottom = 0;
      const checkObs = (obs) => {
        if (!obs || obs === target || obs.contains(target) || target.contains(obs)) return;
        const cs = getComputedStyle(obs);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return;
        const r = obs.getBoundingClientRect();
        if (r.height <= 0 || r.height > 180 || r.bottom <= 0) return;
        if (r.left < targetRect.right && r.right > targetRect.left) bottom = Math.max(bottom, r.bottom);
      };
      checkObs(nav);
      for (const sub of document.querySelectorAll('.wb-tabs, [data-sticky-header]')) {
        const r = sub.getBoundingClientRect();
        if (r.top <= bottom + 24) checkObs(sub);
      }
      const probeX = Math.max(4, Math.min(innerWidth - 4, targetRect.left + targetRect.width / 2));
      const probeY = Math.max(0, Math.min(innerHeight - 1, Math.round(bottom + 6)));
      for (const hit of document.elementsFromPoint(probeX, probeY)) {
        for (let p = hit; p && p !== document.body && p !== root; p = p.parentElement) {
          if (p === target || p.contains(target) || target.contains(p)) break;
          if (/fixed|sticky/.test(getComputedStyle(p).position)) {
            const r = p.getBoundingClientRect();
            if (r.top <= bottom + 24 && r.height <= 160) checkObs(p);
            break;
          }
        }
      }
      return bottom;
    };
    const activeDlRect = (target) => {
      if (!dlEl || dlEl.contains(target) || dlEl.hasAttribute('data-blocked')) return null;
      if (getComputedStyle(dlEl).display === 'none') return null;
      const r = dlEl.getBoundingClientRect();
      return r.width > 0 && r.height > 0 ? r : null;
    };

    document.addEventListener('focusin', (e) => {
      const el = e.target;
      if (!(el instanceof HTMLElement)) { clearYield(); return; }
      if (el === document.body || el === root || el.tagName === 'MAIN') { clearYield(); return; }
      if (dlEl && dlEl.contains(el)) { clearYield(); return; }
      if (el.closest('.cr-header, .cr-arrange, .cr-bgpick, .cr-disp, .cr-acct-pop, .cr-mega, .cr-update, dialog, [role="dialog"]')) {
        clearYield();
        return;
      }
      if (pointerActive) return;

      const behavior = reduceMotion.matches ? 'auto' : 'instant';
      // 1. Keep focused control visible inside its nearest vertically scrollable container (e.g. .guide-toc).
      for (let p = el.parentElement; p && p !== document.body && p !== root; p = p.parentElement) {
        if (!isScrollableY(p)) continue;
        const pr = p.getBoundingClientRect();
        const er = el.getBoundingClientRect();
        const pad = 8;
        if (er.top - pad < pr.top) p.scrollTop += (er.top - pad) - pr.top;
        else if (er.bottom + pad > pr.bottom) p.scrollTop += (er.bottom + pad) - pr.bottom;
        break;
      }

      // 2. Ensure focused control clears .cr-header and sticky page subheaders at the top of the viewport.
      const pad = 6;
      const margin = 10;
      let er = el.getBoundingClientRect();
      if (!er.width || !er.height) { clearYield(); return; }
      let topLimit = topObstructionBottom(el, er);
      if (topLimit > 0 && er.top - pad < topLimit) {
        const deltaUp = er.top - (topLimit + margin);
        if (deltaUp < 0) {
          window.scrollBy({ top: deltaUp, behavior });
          er = el.getBoundingClientRect();
          topLimit = topObstructionBottom(el, er);
        }
      }

      // 3. Ensure focused control clears .cr-dl at the bottom; yield .cr-dl if still overlapping.
      const dlr = activeDlRect(el);
      if (!dlr) { clearYield(); return; }
      if (rectsOverlap(er, dlr, pad)) {
        const deltaDown = (er.bottom + margin) - dlr.top;
        const safeTop = topLimit + margin;
        if (deltaDown > 0 && (er.top - deltaDown) >= safeTop) {
          window.scrollBy({ top: deltaDown, behavior });
          er = el.getBoundingClientRect();
        }
      }
      const dlrAfter = activeDlRect(el);
      if (dlrAfter && rectsOverlap(er, dlrAfter, pad)) {
        dlEl.setAttribute('data-focus-yield', 'true');
      } else {
        clearYield();
      }
    }, true);
  }

  // Website only: sw.js keeps visited pages readable offline and makes the site installable (home screen on iPad,
  // iPhone, Android). Not registered in the desktop app (tauri: on macOS, http://tauri.localhost on Windows), the
  // single-file build, a disk copy, or a local preview on localhost / 127.0.0.1: the browser tests (tools/e2e) mock
  // same-origin files there, which a service worker would bypass. SW = false is the page half of the kill switch
  // (docs/RUNBOOK.md, with KILL in sw.js): it removes the worker and its caches instead of registering it.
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
      // On the first visit this page loaded before the worker existed: tell it what to keep, so it also opens offline.
      const first = !sw.controller;
      sw.register(link('sw.js')).then(() => sw.ready).then((r) => {
        if (!first || !r.active) return;
        const seen = new Set([location.href, link('nav/nav-panels.js'), link('nav/nav-lang-restore.js')]);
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

  // Visit counts: Cloudflare Web Analytics (no cookies, no localStorage, nothing tied to a person; privacy policy
  // "访问统计"). Off while ANALYTICS is empty: the site token comes from the Cloudflare dashboard (Web Analytics → Add a
  // site → molastria.com); it is public by design (it sits in every page), not a secret. Only on molastria.com itself,
  // never in the desktop app, a disk copy, a local preview or the browser tests; a browser sending Global Privacy
  // Control or Do Not Track is not counted.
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

  // Desktop app only: offer the newer version published on GitHub Releases via lazy nav/nav-desktop-updater.js.
  if (window.__MOLASTRIA_DESKTOP__ && window.__TAURI_INTERNALS__) {
    addScript('nav/nav-desktop-updater.js').catch(() => {});
  }
})();
