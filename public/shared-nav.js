/* Shared header for every module: navigation, light/dark switch and the AI assistant entry.
   Paths work on disk, under any hosting subdirectory, and inside the single-file build. */
(() => {
  const script = document.currentScript;
  const base = window.__CHEM_LINK__ ? new URL(window.__CHEM_LINK__('')) : new URL('.', script.src);
  const link = (path) => String(new URL(path, base));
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
      ['search', 'index.html', '统一搜索', 'Search', '一次搜遍目录、讲解手册和收藏夹', 'One search across the catalogue, handbook and saved items', 0, 'search 搜索 home 首页 收藏'],
      ['atlas', 'atlas/index.html#resources', '数据库', 'Databases', '按类别浏览数据库与研究资源', 'Browse databases and research resources by category', 0, 'database catalogue 目录'],
      ['openchemindex', 'open-chem-index/index.html', '化学软件图谱', 'Chemistry Software Atlas', '按学科和平台检索 OpenChemIndex 化学工具', 'Find chemistry software by discipline and platform in OpenChemIndex', 1, 'openchemindex software 开源软件 化学工具 GitHub GitLab CRAN NMRbox'],
      ['network', 'hub/network.html', '网状查询', 'Network', '资源、方法和概念之间的关系网', 'How resources, methods and concepts connect', 0, 'graph 关系 network'],
      ['research', 'research-atlas/index.html', '研究图谱', 'Research Atlas', '中美大学的数理化研究网络与产业地图', 'Maths, physics and chemistry research networks of US and Chinese universities', 0, 'university 大学 map'],
      ['toronto', 'toronto/index.html', '多伦多大学 · AI 化学', 'U of T · AI Chemistry', '加速联盟、八个自驱实验室、Matter Lab、清洁能源实验室、A3MD 等组织，附合作企业、论文和参与方式', 'The Acceleration Consortium, eight self-driving labs, Matter Lab, Clean Energy Lab, A3MD and more, with partner companies, papers and ways in', 0, 'toronto uoft u of t 多伦多 多大 university acceleration consortium 加速联盟 self-driving lab sdl 自驱实验室 自动化实验 matter lab aspuru-guzik clean energy lab voznyy a3md vector lilienfeld scinet trillium'],
      ['radar', 'radar/index.html', '预印本雷达', 'Preprint Radar', '28 个预印本来源的新论文', 'New papers from 28 preprint servers', 0, 'arxiv chemrxiv preprint'],
      ['digest', 'digest/index.html', '每周精选', 'Weekly Picks', '每周值得读的计算化学论文和点评', 'Computational chemistry papers worth reading each week, with notes', 0, 'weekly digest newsletter'],
      ['news', 'news/index.html', '化学与材料新闻', 'Chemistry News', '最新的化学和材料研究，配图解和能动手调的演示，DOI 逐条核对', 'Recent chemistry and materials research, explained with figures and hands-on demos; every DOI checked', 1, 'news 新闻 最新 研究进展 material 材料 mof 金属有机框架 多孔 porous qubit 量子传感 quantum sensing epr odmr 自旋 spin'],
      ['hub', 'hub/index.html', '论文与社区', 'Papers & Community', '论文快照、论坛和社区讨论', 'Paper snapshots, forums and community threads', 0, 'forum community papers'],
      ['chat', 'chat/index.html', '讨论室', 'Discussion Rooms', '多人实时聊天：七个主题房间，也可以自己开一间', 'Real-time chat: seven topic rooms, or open your own', 0, 'chat room discuss talk live 聊天 讨论 房间 实时 交流 提问'],
    ] },
    { id: 'learn', zh: '学习', en: 'Learn', hint: ['从讲解、视频到 AI 家教和小游戏', 'From explainers and videos to an AI tutor and games'], items: [
      ['manual', 'manual/index.html', '讲解手册', 'Handbook', '25 章中英双语的计算化学讲解', '25 bilingual chapters on computational chemistry', 0, 'handbook guide 手册'],
      ['chemistry', 'chemistry/index.html', '化学学科馆', 'Chemistry Disciplines', '无机、有机、物理、分析到材料、环境、核化学和化学工程，十四个展馆', 'Fourteen halls, from inorganic, organic, physical and analytical chemistry to materials, the environment, nuclear chemistry and chemical engineering', 0, 'chemistry 化学 学科 inorganic 无机 organic 有机 physical 物理化学 analytical 分析 structural 结构 computational 计算 coordination 配位 金属有机 organometallic electrochemistry 电化学 polymer 高分子 biochemistry 生物化学 materials 材料 environmental 环境 nuclear 核化学 放射化学 chemical engineering 化工 化学工程 course 课程 大学', [['无机化学', 'Inorganic', 'chemistry/inorganic/index.html'], ['有机化学', 'Organic', 'chemistry/organic/index.html'], ['物理化学', 'Physical', 'chemistry/physical/index.html'], ['分析化学', 'Analytical', 'chemistry/analytical/index.html']]],
      ['videos', 'videos/index.html', '教学视频', 'Videos', 'YouTube 和哔哩哔哩上的课程与教程', 'Courses and tutorials on YouTube and Bilibili', 0, 'video youtube bilibili course'],
      ['programming', 'programming/index.html', '编程语言', 'Programming', '计算物理与化学要用的编程语言，从入门到并行', 'The programming languages of computational physics and chemistry, from basics to parallel', 0, 'python fortran c++ julia code language 编程 语言'],
      ['learn', 'learn/index.html', '研习台', 'Study Desk', 'AI 家教：先摸底、画路线、一步一检', 'An AI tutor: probe, plan, then teach step by step', 0, 'tutor ai 家教'],
      ['me', 'me/index.html', '我的学习', 'My Study', '连续打卡、每周目标和各栏目的进度汇在一页', 'Your streak, weekly goal and progress across the site on one page', 0, 'me my progress streak dashboard 打卡 进度 我的 学习记录 目标'],
      ['review', 'review/index.html', '复习卡片', 'Flashcards', '间隔重复复习术语和学过的知识点', 'Spaced repetition for terms and what you learned', 0, 'anki flashcard fsrs'],
      ['qchem', 'qchem/index.html', '游乐场', 'Playground', '二十个小游戏（五个 3D）和浏览器里的量子化学计算器', 'Twenty games (five in 3D) and a quantum chemistry calculator in the browser', 0, 'game 游戏 calculator 3d vsepr chirality 手性 miller 密勒 bloch'],
      ['shelf', 'shelf/index.html', '书架', 'Bookshelf', '核对过的教材和讲解手册摆成书架，也能放自己的书', 'Checked textbooks and the Handbook on wooden shelves, plus your own books', 0, 'book books shelf bookshelf library textbook reading list bibtex isbn doi 书 书架 书单 教材 图书 读书 藏书'],
      ['pet', 'pet/index.html', '小宠物', 'Pets', '领养一只 3D 吉祥物：摸摸、喂食、陪它玩，升级换装', 'Adopt a 3D mascot: pat it, feed it, play, and dress it up as it levels', 0, 'pet 宠物 领养 adopt mascot 吉祥物 苞苞 budi 星环 astra tamagotchi 电子宠物'],
    ] },
    { id: 'explore', zh: '探索', en: 'Explore', hint: ['量子世界与基础科学的前沿', 'Quantum science and the frontiers of fundamental science'], items: [
      ['quantum', 'quantum/index.html', '量子嘉年华', 'Quantum Carnival', '四个展馆：量子物理、计算机、算法、生物学', 'Four pavilions: quantum physics, computers, algorithms and biology', 0, 'quantum 量子', [['量子物理', 'Quantum physics', 'quantum/physics/index.html'], ['量子计算机', 'Quantum computers', 'quantum/computing/index.html'], ['量子算法', 'Quantum algorithms', 'quantum/algorithms/index.html'], ['量子生物学', 'Quantum biology', 'quantum/biology/index.html']]],
      ['fundamental', 'fundamental-science/index.html', '进一步基础科学发现', 'Fundamental Science', '尚未解决的基础问题，每条标明研究状态', 'Open fundamental questions, each with its research status', 0, 'fundamental science physics', [['数学基础与探索', 'Mathematical foundations', 'fundamental-science/math/index.html']]],
      ['nmr', 'nmr/index.html', '核磁共振', 'NMR', '从 1938 年的分子束到 1.2 GHz、超极化和 AI 解谱，附五个动手演示', 'From the 1938 molecular beam to 1.2 GHz, hyperpolarisation and AI analysis, with five hands-on demos', 1, 'nmr 核磁 核磁共振 mri 磁共振 spectroscopy 波谱 谱学 化学位移 chemical shift cosy noesy hsqc mas dnp 超极化 固体核磁 弛豫 nmrium 处理谱图 jcamp bruker fid 相位 积分 峰 解谱 逐步 讲解 walkthrough 结构解析 structure elucidation', [['NMRium 谱图处理', 'NMRium processing', 'nmr/nmrium/index.html'], ['逐步解谱讲解', 'Step-by-step walkthroughs', 'nmr/walkthrough/index.html']]],
      ['spectra', 'spectra/index.html', '谱图馆', 'Spectra Hall', '91 种分析方法的谱图怎么来、怎么读：红外、质谱、GC-MS、LC-MS、色谱、衍射、热分析、冷冻电镜和高分子表征，附实测谱和 78 个演示', 'How the spectra of 91 analytical methods arise and how to read them: IR, MS, GC-MS, LC-MS, chromatography, diffraction, thermal analysis, cryo-EM and polymer characterisation, with measured spectra and 78 demos', 0, 'spectra spectrum 谱图 谱 光谱 波谱 分析方法 仪器分析 红外 ir ftir 拉曼 raman 紫外 uv vis 荧光 质谱 ms gcms gc-ms lcms lc-ms maldi esi 色谱 hplc gc 气相 液相 xrd 衍射 xps xrf 顺磁 epr 穆斯堡尔 热重 tga dsc 循环伏安 cv 阻抗 eis icp 原子吸收 圆二色 同位素 isotope massbank 解谱 冷冻电镜 cryo-em 电镜 sem tem eds 蛋白质核磁 hsqc cosy hmbc 测序 sanger 凝胶电泳 sds-page 氢氘交换 hdx 高分子 polymer 立构 光散射 mals 黏度 超速离心 auc 热迁移 dsf 练习 练习题 practice chmd11 解谱练习'],
      ['macro', 'macro/index.html', '热、统计与流体', 'Heat, Statistics & Flow', '热力学、统计力学、流体力学、相变与重整化群四章，从可逆的元胞自动机讲到熵、Navier–Stokes 方程和临界现象，附十个演示', 'Thermodynamics, statistical mechanics, fluid mechanics, and phase transitions with the renormalisation group in four chapters, from reversible cellular automata to entropy, the Navier–Stokes equation and critical phenomena, with ten demos', 0, 'thermodynamics statistical mechanics fluid 热力学 统计力学 流体力学 熵 entropy navier stokes lattice boltzmann 格子 kac ising q2r 元胞自动机 phase transition 相变 critical 临界 临界指数 critical exponent renormalization renormalisation 重整化 重整化群 universality 普适性 landau monte carlo 蒙特卡罗 wolff kadanoff wilson cellular automaton landauer 黑洞 black hole'],
      ['optics', 'optics/index.html', '光学', 'Optics', '波场水槽、干涉、衍射、光栅、X 射线晶体衍射、偏振、透镜和阿贝成像八章，附十二个演示', 'Eight chapters from a wave tank to interference, diffraction, gratings, X-ray crystallography, polarisation, lenses and Abbe imaging, with twelve demos', 0, 'optics 光学 光 light wave 波动 干涉 interference 衍射 diffraction 单缝 双缝 slit young 杨氏 光栅 grating 菲涅耳 fresnel 夫琅禾费 fraunhofer 艾里斑 airy 瑞利 rayleigh 布拉格 bragg x射线 xrd 偏振 polarization polarisation 布儒斯特 brewster jones 透镜 lens 像差 aberration 光纤 fiber 傅里叶光学 fourier 阿贝 abbe 相衬 phase contrast 全息 hologram 超分辨 super-resolution 惠更斯 huygens 迈克耳孙 michelson 相干 coherence 薄膜 thin film'],
      ['quasi', 'quasiparticles/index.html', '准粒子', 'Quasiparticles', '声子、空穴、费米液体、磁振子、激子、极化子、等离激元、极化激元、库珀对和任意子十二章，附十三个演示；另有九章的声子馆', 'Twelve chapters on phonons, holes, Fermi liquids, magnons, excitons, polarons, plasmons, polaritons, Cooper pairs and anyons, with thirteen demos, plus a nine-chapter Phonon hall', 0, 'quasiparticle quasiparticles 准粒子 元激发 elementary excitation 声子 phonon 晶格振动 lattice vibration 空穴 hole 有效质量 effective mass 费米液体 fermi liquid landau 重费米子 heavy fermion 磁振子 magnon 自旋波 spin wave 激子 exciton rydberg 极化子 polaron frohlich feynman 等离激元 plasmon 极化激元 polariton 库珀对 cooper pair bcs bogoliubov 超导 superconductivity 任意子 anyon majorana kitaev 分数量子霍尔 fractional quantum hall arpes 光电子能谱 debye 热容 heat capacity 热导率 thermal conductivity 中子散射 neutron scattering phonopy', [['声子馆', 'Phonon hall', 'quasiparticles/phonons/index.html']]],
      ['group', 'group-theory/index.html', '群论', 'Group Theory', '从对称操作到特征标表、分子振动、晶体场、空间群、李群、角动量和能带，十二章，附十五个演示（含点群判定流程图，可以贴 XYZ 坐标判定点群）', 'Twelve chapters from symmetry operations to character tables, vibrations, ligand fields, space groups, Lie groups, angular momentum and bands, with fifteen demos including a point-group flowchart and a paste-your-XYZ point-group finder', 0, 'group theory 群论 symmetry 对称 对称性 point group 点群 character table 特征标表 irreducible representation 不可约表示 irrep mulliken c2v d3h td oh schoenflies 熊夫利 flowchart 流程图 xyz 坐标 coordinates 判定点群 point group finder symmetrize 对称化 vibration 振动 ir raman 红外 拉曼 selection rule 选择定则 huckel 休克尔 ligand field 晶体场 配位场 jahn teller tanabe sugano space group 空间群 wallpaper 平面群 crystallographic 晶体学 lie group 李群 su(2) so(3) su(3) angular momentum 角动量 clebsch gordan wigner eckart bloch 能带 topological 拓扑 symmetry breaking 对称性破缺 goldstone higgs landau noether 诺特 equivariant 等变'],
      ['dft', 'dft/index.html', '密度泛函理论', 'Density Functional Theory', '从 Thomas–Fermi、Hohenberg–Kohn 和 Kohn–Sham 到 Jacob 阶梯、LAK、RSX-r²SCAN、σ-泛函、Skala 与 2026 前沿，十章、十二个现算演示与 E_xc 百年数学史六语转盘', 'Ten chapters from Thomas–Fermi, Hohenberg–Kohn and Kohn–Sham to Jacob’s ladder, LAK, RSX-r²SCAN, σ-functionals, Skala and 2026 frontiers, with twelve live demos and the 6-language E_xc history dial', 1, 'dft density functional theory 密度泛函 密度泛函理论 thomas fermi hohenberg kohn kohn sham 科恩 沈吕九 scf 自洽场 diis lda gga meta-gga pbe b3lyp scan r2scan lak rsx-r2scan sigma σ泛函 hybrid 杂化泛函 jacob ladder 雅各布阶梯 exchange correlation 交换关联 exc 数学史 转盘 history dial self-interaction 自相互作用 delocalization error 离域误差 band gap 带隙 derivative discontinuity dft+u hubbard dispersion 色散 d3 d4 vdw-df plane wave 平面波 pseudopotential 赝势 paw k-point k点 smearing birch murnaghan 状态方程 hse tddft casida 激发态 charge transfer 电荷转移 cam-b3lyp becke grid 格点 gmtkn55 dm21 cider skala dch-d4 rose o159 optimal transport 最优传输 lieb oxford', [['E_xc 数学史转盘', 'E_xc history dial', 'dft/history/index.html']]],
      ['reaction', 'reaction/index.html', '反应动力学', 'Reaction Kinetics', '反应怎样越过势垒：势能面、NEB 和 IRC、过渡态理论、RRKM、隧穿、同位素效应、微观动力学和能量跨度，八章十三个演示', 'How reactions cross barriers: potential energy surfaces, NEB and IRC, transition state theory, RRKM, tunnelling, isotope effects, microkinetics and the energetic span, in eight chapters and thirteen demos', 0, 'reaction kinetics 反应动力学 化学动力学 chemical kinetics transition state 过渡态 tst 过渡态理论 eyring 艾林 arrhenius 阿伦尼乌斯 活化能 activation energy barrier 势垒 potential energy surface 势能面 pes saddle point 鞍点 neb nudged elastic band 微动弹性带 irc 内禀反应坐标 rrkm unimolecular 单分子反应 lindemann falloff 下降曲线 tunneling tunnelling 隧穿 eckart wigner kie kinetic isotope effect 同位素效应 microkinetics 微观动力学 tof turnover frequency 转化频率 degree of rate control 速率控制度 volcano 火山图 sabatier energetic span 能量跨度 tdts tdi marcus hammond bep'],
      ['em', 'em/index.html', '电磁学与介电', 'Electromagnetism & Dielectrics', '从麦克斯韦方程到多极矩、介电常数、溶剂化模型、Debye 弛豫、磁性、辐射、色散力和 Ewald 求和，十二章，附十五个演示', 'Twelve chapters from Maxwell’s equations to multipoles, dielectric constants, solvation models, Debye relaxation, magnetism, radiation, dispersion forces and Ewald sums, with fifteen demos', 0, 'electromagnetism 电磁学 电磁 maxwell 麦克斯韦 electrostatics 静电 laplace 拉普拉斯 poisson 泊松 multipole 多极 dipole 偶极 偶极矩 quadrupole 四极 dielectric 介电 介电常数 permittivity 极化率 polarizability clausius mossotti onsager kirkwood solvation 溶剂化 continuum 连续介质 born pcm cosmo smd debye 弛豫 relaxation cole microwave 微波 kramers kronig drude lorentz magnetism 磁 磁性 paramagnetism 顺磁 ferromagnetism 铁磁 hysteresis 磁滞 curie brillouin helmholtz 亥姆霍兹 radiation 辐射 rayleigh mie larmor dispersion 色散 london casimir aharonov bohm ewald madelung pme 可极化 polarizable fdtd'],
      ['tensor', 'tensor/index.html', '张量网络与强关联', 'Tensor Networks', '从纠缠和面积律到矩阵乘积态、DMRG、PEPS，再到 CASSCF、铁硫簇和 FeMoco 这些强关联分子，十章，附十四个演示（含浏览器里真跑的 DMRG）', 'Ten chapters from entanglement and the area law to matrix product states, DMRG and PEPS, and on to CASSCF, iron–sulfur clusters and FeMoco, with fourteen demos including a DMRG that really runs in your browser', 0, 'tensor network 张量网络 strong correlation 强关联 entanglement 纠缠 area law 面积律 schmidt 施密特 mps matrix product state 矩阵乘积态 dmrg density matrix renormalization group 密度矩阵重整化群 tebd tdvp mpo peps mera aklt haldane hubbard mott 莫特 casscf cas active space 活性空间 multireference 多参考 static correlation 静态关联 femoco nitrogenase 固氮酶 iron sulfur 铁硫簇 cr2 fiedler mutual information 互信息 itensor tenpy block2 quantum advantage 量子优越性 sycamore'],
      ['photochem', 'photochem/index.html', '光化学与激发态', 'Photochemistry & Excited States', '从吸收、Jablonski 图、Franck–Condon 和 Kasha 规则到锥形交叉、Marcus 电子转移、TADF、光催化和生命里的光化学，十一章，附十五个演示', 'Eleven chapters from absorption, the Jablonski diagram, Franck–Condon and Kasha’s rule to conical intersections, Marcus electron transfer, TADF, photocatalysis and photochemistry in living things, with fifteen demos', 0, 'photochemistry 光化学 photophysics 光物理 excited state 激发态 jablonski fluorescence 荧光 phosphorescence 磷光 intersystem crossing 系间窜越 franck condon kasha 卡莎 energy gap law 能隙律 forster fret 能量转移 dexter exciton 激子 j aggregate conical intersection 锥形交叉 landau zener marcus 倒置区 inverted region electron transfer 电子转移 tadf 延迟荧光 oled photoredox 光氧化还原 光催化 photocatalysis stern volmer rehm weller water splitting 分解水 rhodopsin 视紫红质 radical pair 自由基对 magnetoreception 磁感 transient absorption 瞬态吸收 pump probe 泵浦探测 femtochemistry 飞秒化学 polariton 极化激元'],
      ['md', 'md/index.html', '分子动力学与自由能', 'Molecular Dynamics & Free Energy', '从牛顿方程、积分器和恒温器讲到力场、炼金术自由能、伞形采样、元动力学、Jarzynski 等式和马尔可夫态模型，十章，附十二个现算的演示', 'Ten chapters from Newton’s equations, integrators and thermostats to force fields, alchemical free energies, umbrella sampling, metadynamics, the Jarzynski equality and Markov state models, with twelve live demos', 0, 'molecular dynamics 分子动力学 md simulation 模拟 verlet integrator 积分器 symplectic 辛 shadow hamiltonian thermostat 恒温器 nose hoover langevin berendsen csvr ensemble 系综 nvt npt force field 力场 amber charmm opls lennard jones ewald pme free energy 自由能 fep 自由能微扰 thermodynamic integration 热力学积分 bar mbar alchemical 炼金术 binding 结合自由能 umbrella sampling 伞形采样 wham pmf 平均力势 metadynamics 元动力学 well-tempered 回火 opes plumed enhanced sampling 增强采样 replica exchange 复制交换 jarzynski crooks 非平衡功 steered smd markov state model 马尔可夫态模型 msm tica vampnets implied timescale 隐含时间尺度 block averaging 分块 autocorrelation 自相关 gromacs openmm lammps boltzmann generator molstar mol*'],
      ['catalyst', 'catalysts/index.html', '人工催化剂', 'Artificial Catalysts', '自组装的笼、MOF 和沸石、人工金属酶、从头设计的酶、有机小分子、单原子和纳米酶：怎么加速，怎么判断一个加速是真的，十章十四个演示', 'Self-assembled cages, MOFs and zeolites, artificial metalloenzymes, de novo enzymes, organocatalysts, single atoms and nanozymes: how they accelerate, and how to tell a real acceleration from a claimed one, in ten chapters with fourteen demos', 1, 'catalysis 催化 catalyst 催化剂 artificial 人工 supramolecular 超分子 cage 笼 capsule 胶囊 host guest 主客体 self-assembly 自组装 palladium 钯 confinement 限域 nanoreactor 纳米反应器 mof 金属有机框架 cof zeolite 沸石 metalloenzyme 金属酶 artificial metalloenzyme 人工金属酶 directed evolution 定向进化 de novo enzyme 设计酶 theozyme kemp elimination retro-aldol 逆醛缩 serine hydrolase 水解酶 organocatalysis 有机催化 proline 脯氨酸 macmillan list thiourea 硫脲 enantioselectivity 对映选择性 ee single atom 单原子 sac volcano 火山图 sabatier scaling relation 标度关系 overpotential 过电位 oer 析氧 nanozyme 纳米酶 peroxidase 过氧化物酶 turnover 转化数 ton tof michaelis menten 米氏 effective molarity 有效摩尔浓度 transition state 过渡态 eyring shap random forest 随机森林 structure activity 构效关系 nitroaldol henry 硝基羟醛'],
      ['realms', 'physics-realms/index.html', '物理疆界图', 'Realms of Physics', '42 个物理理论和它们之间的关系图', '42 physical theories and how they connect', 0, 'physics map theory'],
      ['particles', 'particles/index.html', 'GPU 粒子力场', 'GPU Particle HIVE', 'WebGPU 实时万级粒子与多体势模拟：Lennard-Jones、Morse 自组装、Tersoff 共价网络与重力凝聚', 'Real-time WebGPU particle compute simulator with Lennard-Jones, Morse self-assembly, simplified Tersoff covalent networks, and 3D mixtures', 1, 'particle hive webgpu gpu simulation 粒子 模拟 力场 lennard jones morse tersoff verlet dbscan'],
      ['vision', 'vision/index.html', '愿景：工业革命2.5', 'Vision: Industrial Revolution 2.5', '站长的文章，和 MolAstria 接下来能做什么', 'The operator’s essay, and what MolAstria can do next', 0, 'vision 愿景 essay manhattan 曼哈顿 roadmap 路线图 future'],
    ] },
    { id: 'models', zh: '模型与 AI', en: 'Models & AI', hint: ['科学模型、在线计算和 AI 研究流程', 'Science models, online computing and AI research workflows'], items: [
      ['openmodels', 'open-models/index.html', '开放模型馆', 'Open Model Hall', 'Meta、DeepMind、微软、英伟达等 13 家机构的开放科学模型', 'Open science models from Meta, DeepMind, Microsoft, NVIDIA and 9 more', 0, 'meta uma omol25 deepmind alphafold microsoft mattergen nvidia 深势 字节 书生 intern sage 上海人工智能实验室 商汤 sensetime sensenova loop open models', [['Meta', 'Meta', 'meta/index.html'], ['Google DeepMind', 'Google DeepMind', 'open-models/deepmind/index.html'], ['微软', 'Microsoft', 'open-models/microsoft/index.html'], ['英伟达', 'NVIDIA', 'open-models/nvidia/index.html'], ['深势科技', 'DP Technology', 'open-models/dp/index.html'], ['全部 13 家', 'All 13 labs', 'open-models/index.html#om-orgs']]],
      ['industry', 'industry/index.html', 'AI 化学企业图谱', 'AI Chemistry Companies', '八十多家做 AI 化学、材料发现、模拟软件、量子化学和自驱实验室的公司', 'Eighty-plus companies in AI chemistry, materials discovery, simulation software, quantum chemistry and self-driving labs', 0, 'company companies industry 企业 公司 产业 startup 初创 meta merck emd lg cura schrodinger 薛定谔 orca gaussian xanadu periodic lila cuspai orbital 晶泰 深势 battery 电池 semiconductor 半导体'],
      ['scimodels', 'scimodels/index.html', '科学大模型', 'Science LLMs', '27 个科学语言模型和价格对比', '27 science language models and a price comparison', 0, 'llm language model price 价格'],
      ['aimath', 'ai-math/index.html', '前沿 AI 数学', 'Frontier AI Maths', '大模型、扩散、流匹配和强化学习背后的数学：44 个主题，各带一个能调的演示', 'The mathematics behind large models, diffusion, flow matching and RL: 44 topics, each with a demo to adjust', 0, 'ai math 数学 transformer attention 注意力 diffusion 扩散 flow matching 流匹配 score sde 强化学习 rl ppo grpo dpo lora muon adam fisher kl vae 最优传输 sinkhorn 双下降 保形 conformal 因果 等变 神经算子'],
      ['nequip', 'nequip/index.html', 'NequIP 等变势', 'NequIP', '会跟着分子一起转的神经网络势：对称性、球谐函数、张量积、力和数据效率，八章十个演示', 'A neural-network potential that turns with the molecule: symmetry, spherical harmonics, tensor products, forces and data efficiency in eight chapters and ten demos', 0, 'nequip allegro mace e3nn 等变 equivariant 机器学习势 machine learning potential mlip 原子间势 interatomic potential 力场 force field 球谐 spherical harmonics 张量积 tensor product clebsch gordan 图神经网络 gnn 消息传递 message passing 分子动力学 md'],
      ['chemml', 'chem-ml/index.html', '化学机器学习', 'Chemistry ML', '分子怎样变成数字、高斯过程、贝叶斯优化、主动学习、生成模型、自驱实验室和评估的陷阱，十章十八个演示', 'Turning molecules into numbers, Gaussian processes, Bayesian optimisation, active learning, generative models, self-driving labs and evaluation pitfalls in ten chapters and eighteen demos', 0, 'chemistry machine learning 化学机器学习 ml 指纹 fingerprint ecfp tanimoto chemiscope 结构性质图 structure-property map smiles 高斯过程 gaussian process 贝叶斯优化 bayesian optimization 主动学习 active learning 生成模型 generative 自驱实验室 self-driving lab qsar 骨架划分 scaffold split 数据泄漏 leakage 校准 calibration'],
      ['world', 'world-models/index.html', '世界模型', 'World Models', '会在脑子里“想”下一步的模型：从 Dreamer、JEPA、Genie 到学出来的模拟器，以及它们和分子动力学、机器学习势、自驱实验室的联系，十一章十三个演示', 'Models that imagine the next step: from Dreamer, JEPA and Genie to learned simulators, and how they connect to molecular dynamics, ML potentials and self-driving labs, in eleven chapters and thirteen demos', 1, 'world model 世界模型 dreamer jepa v-jepa genie sora cosmos 视频生成 video generation 学出来的模拟器 learned simulator gns graphcast 天气 weather 想象 imagination 规划 planning mpc model-based reinforcement learning 强化学习 koopman dmd sindy 马尔可夫态模型 msm 自驱实验室 self-driving lab 代理模型 surrogate'],
      ['protein', 'protein-design/index.html', 'AI 蛋白质设计', 'AI Protein Design', 'OpenAI、DeepMind、Baker 组、EvolutionaryScale 和中国团队的成果汇总：十一章十二个演示，每项标明有没有湿实验验证', 'Results from OpenAI, DeepMind, the Baker lab, EvolutionaryScale and Chinese groups: eleven chapters, twelve demos, and a level of evidence on every result', 1, 'protein design 蛋白质设计 alphafold alphafold3 rosetta top7 proteinmpnn ligandmpnn rfdiffusion rfdiffusion2 bindcraft alphaproteo chai-2 pxdesign rfantibody esm esm3 esmfold esmgfp progen pinal evo2 boltz protenix 逆折叠 inverse folding 扩散 diffusion 结合蛋白 binder 抗体 antibody 酶设计 enzyme design 定向进化 directed evolution 协同进化 coevolution dca openai gpt-6 gpt-4b retro biosciences opencrispr 生物安全 biosecurity 合成筛查 synthesis screening'],
      ['models', 'models/index.html', '模型接口', 'Model API', '在线跑 16 个机器学习势和 xTB：优化、频率、过渡态、光谱', 'Run 16 machine-learning potentials and xTB online: optimisation, frequencies, transition states, spectra', 0, 'uma mace ani aimnet aimnet2 xtb gfn2 sella ts neb irc openmm 蛋白质 分子动力学 molstar mol* 轨迹 dbcata 合金 api compute 计算 过渡态 吸附 声子'],
      ['lab', 'lab/index.html', 'AI 实验室', 'AI Lab', 'AI 化学家提出分子、计算来验证的闭环演示', 'An AI chemist proposes molecules and computation checks them', 0, 'lab muse electrolyte'],
      ['train', 'train/index.html', '训练 Agent', 'Train an Agent', '用开放模型当老师训练自己的小模型', 'Train your own small model with open teachers', 0, 'train finetune distill'],
      ['agent', 'atlas/index.html#agent', 'Agent 工程', 'Agent Engineering', '计算化学 MCP 服务器和 Agent 的做法', 'An MCP server for computational chemistry and agent patterns', 0, 'mcp agent chemdb'],
    ] },
    { id: 'make', zh: '工具', en: 'Tools', hint: ['写输入、投稿、接数据、装桌面版', 'Write inputs, publish, use the data, get the app'], items: [
      ['code', 'code/index.html', '开源代码台', 'Code Desk', '计算化学程序的输入生成、输出解读、热化学与软件体检，另有 quacc 流水线和晶体声子', 'Input generation, output reading, thermochemistry and health checks for chemistry codes, plus quacc pipelines and crystal phonons', 0, 'pyscf orca gaussian xtb nwchem cp2k qchem smiles 3d input 输入 坐标 quacc 流水线 phonopy phonon 声子 热化学 thermochemistry goodvibes rdkit cheminformatics 化学信息学 ir 红外 cclib'],
      ['extract', 'extract/index.html', '文献信息抽取', 'Literature Extractor', '一组分工的 AI 智能体从反应图和 PDF 读出反应、条件、产率和底物表，规则代入 R 基团、核对打分，导出 JSON / CSV', 'A team of AI agents reads reactions, conditions, yields and scope tables from figures and PDFs; rules fill R groups, check and score; export JSON / CSV', 0, 'extract extraction literature paper pdf figure scheme reaction scope table ocr chemeagle agent multi-agent smiles yield 抽取 提取 文献 论文 反应图 底物表 智能体 识别 molnextr ocsr 结构识别'],
      ['workbench', 'workbench/index.html', '计算工作台', 'Workbench', '读写九种结构格式、搭晶体和表面、写反应路径和批量作业的输入、构象归簇、R/S 标记，画分子轨道、Hirshfeld 面和 IGM / IGMH 弱相互作用，读红外拉曼紫外和优化收敛', 'Nine structure formats, crystals and surfaces, reaction-path and batch inputs, conformer clustering, R/S labels; orbitals, Hirshfeld surfaces and IGM / IGMH weak interactions; IR, Raman, UV–vis and convergence from outputs', 1, 'workbench ester studio structure xyz cif poscar pdb mol sdf crystal surface slab supercell scan ts irc neb idpp conformer rmsd boltzmann molden orbital homo lumo cube esp hirshfeld fingerprint igm igmh iri nci raman uv tddft convergence slurm pbs batch job cip chirality 工作台 结构 晶体 表面 反应路径 过渡态 构象 轨道 静电势 弱相互作用 拉曼 紫外 批量 作业脚本 手性'],
      ['paper', 'paper/index.html', '论文工坊', 'Paper Studio', '用你自己的 API key 把想法和实验记录写成 LaTeX 论文：大纲、找真实文献并核对、画图、模拟审稿和修改；科研工坊、投稿体检、LaTeX 助手', 'Bring your own API key to turn an idea and an experimental log into a LaTeX paper: outline, real checked references, figures, simulated review and revision; research studio, submission check, LaTeX copilot', 1, 'paper writing latex manuscript paperorchestra paper orchestra byok api key outline literature review citation bibtex overleaf arxiv peer review referee double blind abstract copilot research studio reproduction math modeling mcm cumcm 写论文 论文写作 投稿 审稿 文献综述 引用核对 摘要 选题 复现 数学建模 美赛 国赛'],
      ['journals', 'journals/index.html', '期刊发表', 'Journals', '期刊选择与投稿指导', 'Choosing a journal and submitting', 0, 'journal submit 投稿'],
      ['api', 'api/index.html', '开放数据接口', 'Open Data API', '程序可读的数据集、JS / Python 库与计算接口', 'Machine-readable datasets, JS / Python clients and the compute API', 0, 'api json openapi python'],
      ['download', 'download/index.html', '桌面版', 'Desktop App', 'Windows 和 macOS 应用，可在本机跑 UMA', 'Windows and macOS app that can run UMA locally', 0, 'desktop download windows mac app 下载'],
    ] },
  ];
  // A read-only copy of the sections in their default order, for pages that list them (the home page's "全部栏目").
  // Paths are written from the site root.
  window.MolAstriaNav = Object.freeze({ groups: GROUPS.map((g) => Object.freeze({ id: g.id, zh: g.zh, en: g.en, hint: g.hint,
    items: g.items.map(([id, path, zh, e, dz, de, , , subs]) => Object.freeze({ id, path, zh, en: e, dz, de, subs: (subs || []).map(([sz, se, sp]) => ({ zh: sz, en: se, path: sp })) })) })) });
  // Each person's own order of the five groups and of the buttons on the right (dragged in the header, saved per browser).
  // Unknown or missing ids fall back to the default order, so a new group or button simply appears at its usual place.
  const GORDER = 'molastria-nav-groups', TORDER = 'molastria-nav-tools';
  const readOrder = (k) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };
  const ordered = (ids, saved) => [...saved.filter((id, i) => ids.includes(id) && saved.indexOf(id) === i), ...ids.filter((id) => !saved.includes(id))];
  const writeOrder = (k, ids, def) => { try { if (ids.join() === def.join()) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(ids)); } catch { /* private mode */ } };
  const GROUP_IDS = GROUPS.map((g) => g.id);
  { const o = ordered(GROUP_IDS, readOrder(GORDER)); GROUPS.sort((a, b) => o.indexOf(a.id) - o.indexOf(b.id)); }
  const ITEMS = GROUPS.flatMap((g) => g.items.map(([id, path, zh, e, dz, de, fresh, kw, subs]) => ({ id, path, zh, en: e, dz, de, fresh, kw, subs: subs || [], group: g.id })));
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
  const pinIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4h6l-1 6 3 3H7l3-3-1-6Z"/><path d="M12 16v4.5"/></svg>';
  // one small line drawing per group, shown in the menu rail and on the narrow-screen sections
  const GLYPH = {
    find: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5M8 10.5h5"/></svg>',
    learn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 6.5c3-1.5 5.8-1.5 8.5.5 2.7-2 5.5-2 8.5-.5v11c-3-1.5-5.8-1.5-8.5.5-2.7-2-5.5-2-8.5-.5Z"/><path d="M12 7v11"/></svg>',
    explore: '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="12" rx="9" ry="3.6"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(120 12 12)"/><circle cx="12" cy="12" r="1.2"/></svg>',
    models: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="7" r="2"/><circle cx="18" cy="7" r="2"/><circle cx="12" cy="17" r="2"/><path d="M8 7h8M7 8.8l4 6.4M17 8.8l-4 6.4"/></svg>',
    make: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.5 5l-3 14"/></svg>',
  };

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
  const fresh = (x) => (x.fresh ? `<span class="cr-new">${L('新', 'New')}</span>` : '');
  const pinA = (x) => `<a class="cr-pin" href="${link(x.path)}" data-id="${x.id}" draggable="false">${name(x)}</a>`;
  const cell = (x) => `<div class="cr-cell" data-id="${x.id}"><a class="cr-item" href="${link(x.path)}" data-id="${x.id}"><span class="cr-item-t">${name(x)}${fresh(x)}</span><span class="cr-item-d">${en ? x.de : x.dz}</span></a>`
    + `<button type="button" class="cr-pin-t" data-pin="${x.id}" aria-pressed="false" aria-label="${L(`固定“${x.zh}”到顶栏`, `Pin ${x.en} to the header`)}" title="${L('固定到顶栏', 'Pin to the header')}">${pinIcon}</button>`
    + (x.subs.length ? `<div class="cr-subs">${x.subs.map(([zh, e, p]) => `<a href="${link(p)}" data-sub="${x.id}">${en ? e : zh}</a>`).join('')}</div>` : '') + '</div>';
  nav.innerHTML = `<a class="cr-brand" href="${link('index.html')}">${mark}<span><span class="cr-word">Mol<i>Astria</i></span><small lang="en">Integrated Chemical Research &amp; Computing Foundry</small></span></a>`
    + `<nav class="cr-links" aria-label="${L('全站导航', 'Site navigation')}" translate="no">`
    + `<button class="cr-menu-btn" type="button" aria-expanded="false" aria-controls="cr-mega" hidden>${grid4}<span>${L('栏目', 'Sections')}</span><b class="cr-where"></b></button>`
    + `<span class="cr-grps">${GROUPS.map((g) => `<button class="cr-grp-btn" type="button" data-group="${g.id}" aria-expanded="false" aria-controls="cr-mega">${en ? g.en : g.zh}${chevron}</button>`).join('')}</span>`
    + `<span class="cr-pins">${pins.map((id) => pinA(byId.get(id))).join('')}</span></nav>`
    + `<div class="cr-mega" id="cr-mega" hidden translate="no" role="dialog" aria-label="${L('全部栏目', 'All sections')}">`
    + `<div class="cr-mega-head"><label class="cr-find">${lens}<span class="cr-sr">${L('搜索栏目', 'Search sections')}</span><input type="text" role="searchbox" inputmode="search" placeholder="${L('搜索栏目，比如“量子”“AlphaFold”“Python”', 'Search sections, e.g. “quantum”, “AlphaFold”, “Python”')}" autocomplete="off" spellcheck="false" enterkeyhint="go"></label><kbd class="cr-kbd">${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd><button type="button" class="cr-mega-x" aria-label="${L('关闭', 'Close')}">×</button></div>`
    + `<div class="cr-mega-pins" hidden><b>${L('常用', 'Pinned')}</b><span></span><button type="button" class="cr-pins-edit">${L('整理', 'Arrange')}</button></div>`
    + `<div class="cr-mega-body"><div class="cr-rail-wrap"><div class="cr-rail" role="tablist" aria-orientation="vertical" aria-label="${L('分组', 'Groups')}">${GROUPS.map((g) => `<button type="button" role="tab" id="cr-tab-${g.id}" data-rail="${g.id}" aria-selected="false" aria-controls="cr-panel-${g.id}" tabindex="-1"><i class="cr-glyph">${GLYPH[g.id]}</i><span><b>${en ? g.en : g.zh}</b><small>${L(...g.hint)}</small></span></button>`).join('')}</div></div>`
    + `<div class="cr-sections"><p class="cr-mega-status sr-only" role="status" aria-live="polite" aria-atomic="true"></p><p class="cr-none" hidden>${L('没有找到匹配的栏目，可直接搜索全站资源', 'No matching sections found — search site resources directly')}</p><div class="cr-ranked" hidden></div>${GROUPS.map((g) => `<section class="cr-sec" id="cr-panel-${g.id}" data-group="${g.id}" role="tabpanel" aria-labelledby="cr-tab-${g.id}"><h3 id="cr-sec-h-${g.id}"><i class="cr-glyph">${GLYPH[g.id]}</i>${en ? g.en : g.zh}<small>${L(...g.hint)}</small></h3><div class="cr-cells">${ITEMS.filter((x) => x.group === g.id).map(cell).join('')}</div></section>`).join('')}</div></div>`
    + `<div class="cr-mega-foot"><small>${L('点栏目旁边的图钉把它固定到顶栏；顶栏上的分组和按钮按住就能拖动换位；方向键选择，回车打开，Esc 关闭', 'Pin a section to the header with its pin; hold and drag the groups and buttons in the header to reorder them; arrows to move, Enter to open, Esc to close')}</small></div></div>`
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
  const mega = nav.querySelector('.cr-mega'), findIn = mega.querySelector('.cr-find input'), sections = mega.querySelector('.cr-sections'), rankedBox = mega.querySelector('.cr-ranked'), megaStatus = mega.querySelector('.cr-mega-status');
  const jumpBtn = nav.querySelector('#cr-jump');
  let items = [...pinBox.children]; // the pinned links in the bar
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
    nav.querySelectorAll('a[data-id]').forEach((a) => {
      const active = a.dataset.subPath ? isCurrentSub(a.dataset.subPath) : a.dataset.id === id;
      if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    grpBtns.forEach((b) => b.toggleAttribute('data-current', !!x && x.group === b.dataset.group));
    mega.querySelectorAll('[data-rail]').forEach((b) => b.toggleAttribute('data-current', !!x && x.group === b.dataset.rail));
    const g = x && GROUPS.find((y) => y.id === x.group);
    menuBtn.querySelector('.cr-where').textContent = x ? `${en ? g.en : g.zh} · ${name(x)}` : '';
    placePet();
  };

  // ── 当前位置的小宠物：菜单里“你在这一组”的标记是用户领养的宠物（没领养就是苞苞），点它打开浮窗花园（pet/pet-garden.js，
  //    点了才载入）。图片是 pet/ 里 11–21 KB 的 webp，菜单打开时才请求。宽屏标在左栏组名旁边；窄屏（全部分组一起列出）标在组标题旁边。
  const PET_KINDS = { budi: ['苞苞', 'Budi'], 'budi-plain': ['苞苞', 'Budi'], 'budi-midnight': ['苞苞', 'Budi'], 'budi-rose': ['苞苞', 'Budi'], astra: ['星环', 'Astra'] };
  const petNow = () => {
    try {
      const o = JSON.parse(localStorage.getItem('molastria-pet') || 'null');
      if (o && PET_KINDS[o.kind]) return { kind: o.kind, name: typeof o.name === 'string' && o.name.trim() ? o.name.trim().slice(0, 24) : L(...PET_KINDS[o.kind]), own: true };
    } catch { /* private mode or a broken save */ }
    return { kind: 'budi', name: L('苞苞', 'Budi'), own: false };
  };
  const petBtn = (where) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `cr-petm cr-petm-${where}`;
    b.hidden = true;
    b.setAttribute('aria-haspopup', 'dialog');
    b.innerHTML = '<img alt="" width="26" height="26" decoding="async">';
    b.addEventListener('click', (e) => { e.stopPropagation(); openGarden(); });
    return b;
  };
  const railPet = petBtn('rail'), headPet = petBtn('head');
  mega.querySelector('.cr-rail-wrap').prepend(railPet);
  function paintPet() {
    const p = petNow(), src = link(`pet/img/${p.kind}.webp`);
    const label = p.own ? L(`你在这一组 · ${p.name}陪着你，点它进花园`, `You are here · ${p.name} is with you. Open the garden`) : L('你在这一组 · 苞苞在这儿，点它进花园', 'You are here · Budi is here. Open the garden');
    [railPet, headPet].forEach((b) => {
      const img = b.firstChild;
      if (img.getAttribute('src') !== src) img.src = src;
      b.setAttribute('aria-label', label);
      b.title = label;
    });
  }
  function placePet() {
    const x = byId.get(currentId());
    const rb = x && mega.querySelector(`[data-rail="${x.group}"]`), h3 = x && mega.querySelector(`.cr-sec[data-group="${x.group}"] h3`);
    railPet.hidden = !rb;
    headPet.hidden = !h3;
    if (h3 && headPet.parentNode !== h3) h3.insertBefore(headPet, h3.querySelector('small'));
    if (!rb || mega.hidden) return;
    paintPet();
    // offsets are in the header's own CSS pixels, so CSS zoom needs no correction
    const t = rb.querySelector('b');
    railPet.style.left = `${t.offsetLeft + t.offsetWidth + 4}px`;
    railPet.style.top = `${t.offsetTop + t.offsetHeight - 33}px`; // its feet on the name's baseline
  }
  let garden = null;
  function openGarden() {
    closeMenu();
    if (!garden) {
      garden = (window.MolAstriaPetCore ? Promise.resolve() : addScript('pet/pet-core.js')).then(() => window.MolAstriaPetGarden || addScript('pet/pet-garden.js'));
      garden.catch(() => { garden = null; });
    }
    garden.then(() => window.MolAstriaPetGarden?.open(opener && document.contains(opener) ? opener : (compact ? menuBtn : grpBtns.find((b) => b.hasAttribute('data-current')) || jumpBtn)), () => { location.href = link('pet/index.html'); });
  }
  addEventListener('storage', (e) => { if (e.key === 'molastria-pet' && !mega.hidden) paintPet(); });
  const markPins = () => {
    mega.querySelectorAll('.cr-pin-t').forEach((b) => { const on = pins.includes(b.dataset.pin); b.setAttribute('aria-pressed', String(on)); b.title = on ? L('从顶栏取下', 'Unpin from the header') : L('固定到顶栏', 'Pin to the header'); });
    const box = mega.querySelector('.cr-mega-pins');
    box.hidden = !pins.length;
    box.querySelector('span').innerHTML = pins.map((id) => pinA(byId.get(id))).join('');
  };
  const renderPins = () => {
    pinBox.innerHTML = pins.map((id) => pinA(byId.get(id))).join('');
    items = [...pinBox.children];
    markPins();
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
    if (was !== compact && !mega.hidden) openMenu(compact ? null : activeGroup(), { focus: false });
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

  // ── The menu
  let active = '', opener = null, hoverTimer = 0;
  const activeGroup = () => active || byId.get(currentId())?.group || GROUPS[0].id;
  const syncPanelRoles = () => {
    const all = mega.classList.contains('cr-all');
    mega.querySelectorAll('.cr-sec').forEach((s) => {
      const g = s.dataset.group;
      if (all) {
        s.removeAttribute('role');
        s.setAttribute('aria-labelledby', `cr-sec-h-${g}`);
      } else {
        s.setAttribute('role', 'tabpanel');
        s.setAttribute('aria-labelledby', `cr-tab-${g}`);
      }
    });
  };
  const showGroup = (g) => {
    active = g;
    mega.querySelectorAll('[data-rail]').forEach((b) => {
      const on = b.dataset.rail === g;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    mega.querySelectorAll('.cr-sec').forEach((s) => s.toggleAttribute('data-active', s.dataset.group === g));
    grpBtns.forEach((b) => b.setAttribute('aria-expanded', String(!mega.hidden && !compact && b.dataset.group === g)));
  };
  function place() {
    const z = parseFloat(root.style.zoom) || 1, r = nav.getBoundingClientRect();
    // what is left of the window under the header, in the header's own CSS pixels (CSS zoom scales the rect, not the box)
    mega.style.maxHeight = `${Math.max(240, Math.floor((innerHeight - r.bottom) / z) - (phone.matches ? 0 : 16))}px`;
  }
  const isOpen = () => !mega.hidden;
  const megaDlg = DialogController.create({
    getPanel: () => mega,
    isOpen,
    onClose: (focusBack) => closeMenu(focusBack),
    contains: (t) => nav.contains(t),
  });
  function openMenu(g, opts = {}) {
    if (DialogController.hasActiveModal()) return;
    closeAcct();
    mega.hidden = false;
    mega.classList.toggle('cr-all', compact || !!findIn.value.trim());
    syncPanelRoles();
    nav.classList.add('cr-menu-open');
    showGroup(g || activeGroup());
    menuBtn.setAttribute('aria-expanded', String(compact));
    jumpBtn.setAttribute('aria-expanded', 'true');
    markPins();
    place();
    placePet();
    requestAnimationFrame(() => mega.classList.add('open'));
    const curItem = mega.querySelector('.cr-item[aria-current]');
    const closeBtn = mega.querySelector('.cr-mega-x');
    const focusTarget = opts.focus === false ? null
      : opts.search ? findIn
        : opts.focus === 'item' ? (mega.querySelector(`.cr-sec[data-group="${active}"] .cr-item`) || findIn)
          : mega.classList.contains('cr-all') ? (curItem || closeBtn)
            : (mega.querySelector(`.cr-rail [data-rail="${active}"]`) || mega.querySelector(`.cr-sec[data-group="${active}"] .cr-item`) || findIn);
    megaDlg.open(opener, focusTarget);
    if (compact && !opts.search) { curItem?.scrollIntoView({ block: 'center' }); }
  }
  function closeMenu(focusBack) {
    if (mega.hidden) return;
    mega.classList.remove('open');
    mega.hidden = true;
    nav.classList.remove('cr-menu-open');
    grpBtns.forEach((b) => b.setAttribute('aria-expanded', 'false'));
    menuBtn.setAttribute('aria-expanded', 'false');
    jumpBtn.setAttribute('aria-expanded', 'false');
    if (findIn.value) { findIn.value = ''; filter(); }
    megaDlg.close(focusBack);
  }
  grpBtns.forEach((b) => {
    b.addEventListener('click', () => {
      opener = b;
      if (isOpen() && active === b.dataset.group && !findIn.value) closeMenu(); else { findIn.value = ''; filter(); openMenu(b.dataset.group, { focus: true }); }
    });
    b.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); opener = b; openMenu(b.dataset.group, { focus: 'item' }); } });
    // with a mouse, moving across the group buttons while the menu is open switches the group (a short delay keeps diagonal moves from flickering)
    b.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse' || !isOpen() || compact || findIn.value) return;
      clearTimeout(hoverTimer);
      hoverTimer = setTimeout(() => { opener = b; megaDlg.setOpener(b); showGroup(b.dataset.group); }, 90);
    });
    b.addEventListener('pointerleave', () => clearTimeout(hoverTimer));
  });
  mega.querySelectorAll('[data-rail]').forEach((b) => {
    b.addEventListener('click', () => showGroup(b.dataset.rail));
    b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') showGroup(b.dataset.rail); });
  });
  menuBtn.addEventListener('click', () => { opener = menuBtn; if (isOpen()) closeMenu(); else openMenu(null, { search: false }); });
  jumpBtn.addEventListener('click', () => { opener = jumpBtn; if (isOpen() && document.activeElement === findIn) closeMenu(); else openMenu(compact ? null : activeGroup(), { search: true }); });
  mega.querySelector('.cr-mega-x').addEventListener('click', () => closeMenu(true));
  mega.addEventListener('click', (e) => {
    const t = e.target.closest('.cr-pin-t');
    if (t) {
      e.preventDefault();
      const id = t.dataset.pin;
      saveOrder(pins.includes(id) ? pins.filter((x) => x !== id) : [...pins, id]);
      return;
    }
    if (e.target.closest('.cr-pins-edit')) { const backTo = opener || (compact ? menuBtn : grpBtns[0]); closeMenu(); arrange.open(null, backTo); return; }
    if (e.target.closest('a[href]')) closeMenu();
  });
  // Ctrl / ⌘ + K opens or toggles the global section search menu on every page.
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented && !isOpen()) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && (e.key === 'k' || e.key === 'K')) {
      if (DialogController.hasActiveModal()) return;
      e.preventDefault();
      if (isOpen() && document.activeElement === findIn) closeMenu(true);
      else { if (!isOpen()) opener = document.activeElement; openMenu(compact ? null : activeGroup(), { search: true }); }
    }
  });
  // Search: tiered relevance scoring across id, localized title, alternate-language title, sub-pages, keywords and description.
  const norm = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim();
  const groupLabel = new Map(GROUPS.map((g) => [g.id, en ? g.en : g.zh]));
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const hasWord = (text, term) => {
    if (!text || !term) return false;
    if (!/[a-z0-9]/i.test(term)) return text.includes(term);
    return new RegExp(`(?:^|[^a-z0-9])${escRe(term)}(?=$|[^a-z0-9])`).test(text);
  };
  const SEARCH_INDEX = [];
  for (const x of ITEMS) {
    const id = norm(x.id);
    const title = norm(en ? x.en : x.zh);
    const altTitle = norm(en ? x.zh : x.en);
    const subs = x.subs.map(([sz, se]) => ({ main: norm(en ? se : sz), alt: norm(en ? sz : se) }));
    const kw = norm(x.kw);
    const kwTokens = kw ? kw.split(' ') : [];
    const desc = norm(en ? x.de : x.dz);
    const altDesc = norm(en ? x.dz : x.de);
    const hay = [id, title, altTitle, desc, altDesc, kw, ...subs.flatMap((s) => [s.main, s.alt])].join(' ');
    SEARCH_INDEX.push({ kind: 'section', x, idx: SEARCH_INDEX.length, id, title, altTitle, subs, kw, kwTokens, desc, altDesc, hay });
    for (const [sz, se, sp] of x.subs) {
      const subTitle = norm(en ? se : sz);
      const subAltTitle = norm(en ? sz : se);
      const subHay = [subTitle, subAltTitle, id, title, altTitle].join(' ');
      SEARCH_INDEX.push({
        kind: 'sub',
        x: { id: x.id, parentId: x.id, parentZh: x.zh, parentEn: x.en, path: sp, zh: sz, en: se, group: x.group },
        idx: SEARCH_INDEX.length,
        id: '',
        parentId: id,
        parentTitle: title,
        parentAltTitle: altTitle,
        title: subTitle,
        altTitle: subAltTitle,
        subs: [],
        kw: '',
        kwTokens: [],
        desc: '',
        altDesc: '',
        hay: subHay,
      });
    }
  }
  function scoreItem(rec, q, words) {
    if (!words.every((w) => rec.hay.includes(w))) return 0;
    let s = 0;
    // Whole-query tier scoring
    if ((rec.id && rec.id === q) || rec.title === q) s += 1000;
    else if (rec.altTitle === q) s += 900;
    else if (rec.title.startsWith(q)) s += hasWord(rec.title, q) ? 700 : 600;
    else if (rec.id && rec.id.startsWith(q)) s += 600;
    else if (rec.altTitle.startsWith(q)) s += hasWord(rec.altTitle, q) ? 550 : 500;
    else if (hasWord(rec.title, q)) s += 450;
    else if (rec.title.includes(q)) s += 350;
    else if (hasWord(rec.altTitle, q)) s += 320;
    else if (rec.altTitle.includes(q)) s += 250;
    else if (rec.subs.some((u) => u.main === q || u.alt === q || u.main.startsWith(q) || u.alt.startsWith(q))) s += 220;
    else if (rec.kind === 'sub' && (rec.parentId === q || rec.parentTitle === q || rec.parentAltTitle === q)) s += 200;
    else if (rec.subs.some((u) => u.main.includes(q) || u.alt.includes(q))) s += 180;
    else if (rec.kwTokens.includes(q) || hasWord(rec.kw, q)) s += 140;
    else if (rec.kind === 'sub' && (rec.parentTitle.startsWith(q) || rec.parentAltTitle.startsWith(q) || rec.parentId.startsWith(q))) s += 120;
    else if (rec.kw.includes(q)) s += 80;
    else if (rec.kind === 'sub' && (rec.parentTitle.includes(q) || rec.parentAltTitle.includes(q))) s += 80;
    else if (hasWord(rec.desc, q) || hasWord(rec.altDesc, q)) s += 50;
    else if (rec.desc.includes(q) || rec.altDesc.includes(q)) s += 25;
    // Per-word scoring for multi-word and partial matches
    for (const w of words) {
      if (rec.id && rec.id === w) s += 120;
      if (hasWord(rec.title, w)) s += 100;
      else if (rec.title.startsWith(w)) s += 80;
      else if (rec.title.includes(w)) s += 60;
      if (hasWord(rec.altTitle, w)) s += 85;
      else if (rec.altTitle.includes(w)) s += 50;
      if (rec.subs.some((u) => u.main.includes(w) || u.alt.includes(w))) s += 45;
      if (rec.kind === 'sub') {
        if (rec.parentId === w || hasWord(rec.parentTitle, w) || hasWord(rec.parentAltTitle, w)) s += 40;
        else if (rec.parentTitle.includes(w) || rec.parentAltTitle.includes(w)) s += 20;
      }
      if (rec.kwTokens.includes(w) || hasWord(rec.kw, w)) s += 30;
      else if (rec.kw.includes(w)) s += 15;
      if (rec.desc.includes(w)) s += 10;
      else if (rec.altDesc.includes(w)) s += 5;
    }
    return s;
  }
  const setHit = (target) => {
    mega.querySelectorAll('.cr-item.cr-hit').forEach((a) => a.classList.remove('cr-hit'));
    if (target) target.classList.add('cr-hit');
  };
  const rankRow = (rec, isTop, curId) => {
    const x = rec.x;
    if (rec.kind === 'sub') {
      const parentName = en ? x.parentEn : x.parentZh;
      const subDesc = en ? `Sub-page of ${parentName}` : `${parentName} · 子页面`;
      return `<div class="cr-cell cr-rank-cell cr-rank-sub" data-id="${x.parentId}" data-sub="${x.parentId}"><a class="cr-item${isTop ? ' cr-hit' : ''}" href="${link(x.path)}" data-id="${x.parentId}" data-sub="${x.parentId}" data-sub-path="${esc(x.path)}"${isCurrentSub(x.path) ? ' aria-current="page"' : ''}><span class="cr-rank-main"><span class="cr-item-t"><span class="cr-rank-name">${esc(name(x))}</span><span class="cr-parent-tag">${esc(parentName)}</span><span class="cr-grp-tag">${groupLabel.get(x.group) || ''}</span></span><span class="cr-item-d">${esc(subDesc)}</span></span><kbd class="cr-enter-hint" aria-hidden="true">Enter ↵</kbd></a></div>`;
    }
    return `<div class="cr-cell cr-rank-cell" data-id="${x.id}"><a class="cr-item${isTop ? ' cr-hit' : ''}" href="${link(x.path)}" data-id="${x.id}"${x.id === curId ? ' aria-current="page"' : ''}><span class="cr-rank-main"><span class="cr-item-t"><span class="cr-rank-name">${name(x)}</span>${fresh(x)}<span class="cr-grp-tag">${groupLabel.get(x.group) || ''}</span></span><span class="cr-item-d">${en ? x.de : x.dz}</span></span><kbd class="cr-enter-hint" aria-hidden="true">Enter ↵</kbd></a></div>`;
  };
  const handoffRow = ({ kind, href, icon, title, desc, tag, active: isHit, compact: isCompact }) => `<div class="cr-cell cr-rank-cell cr-handoff-cell${isCompact ? ' cr-handoff-compact' : ''}"><a class="cr-item cr-handoff-item${isHit ? ' cr-hit' : ''}" href="${href}" data-handoff="${kind}"><span class="cr-handoff-ic" aria-hidden="true">${icon}</span><span class="cr-rank-main"><span class="cr-item-t"><span class="cr-rank-name">${title}</span></span>${desc ? `<span class="cr-item-d">${desc}</span>` : ''}</span><span class="cr-handoff-meta">${tag ? `<span class="cr-grp-tag">${tag}</span>` : ''}<kbd class="cr-enter-hint" aria-hidden="true">Enter ↵</kbd><i class="ico-ext ico-right cr-handoff-arrow" aria-hidden="true"></i></span></a></div>`;
  const handoffRows = (rawQ, empty) => {
    const safeQ = esc(rawQ), encQ = encodeURIComponent(rawQ);
    const searchHref = link(`index.html?q=${encQ}#catalog`);
    const searchTitle = L(`在「统一搜索」中搜索「${safeQ}」`, `Search “${safeQ}” in Unified Search`);
    const searchTag = L('统一搜索', 'Search');
    if (!empty) {
      return `<div class="cr-handoff-foot">${handoffRow({
        kind: 'search',
        href: searchHref,
        icon: lens,
        title: searchTitle,
        desc: '',
        tag: searchTag,
        active: false,
        compact: true,
      })}</div>`;
    }
    const atlasHref = link(`open-chem-index/index.html?q=${encQ}`);
    return `<div class="cr-rank-list cr-handoff-list">${handoffRow({
      kind: 'search',
      href: searchHref,
      icon: lens,
      title: searchTitle,
      desc: L('检索全站 2,600+ 条数据库、软件、教程与论文资源', 'Search 2,600+ databases, software, tutorials, and papers across the site'),
      tag: searchTag,
      active: true,
      compact: false,
    })}${handoffRow({
      kind: 'openchemindex',
      href: atlasHref,
      icon: grid4,
      title: L(`在「化学软件图谱」中搜索「${safeQ}」`, `Search “${safeQ}” in Chemistry Software Atlas`),
      desc: L('按学科与平台检索 OpenChemIndex 开源化学工具', 'Search OpenChemIndex chemistry software by discipline and platform'),
      tag: '',
      active: false,
      compact: false,
    })}</div>`;
  };
  function filter() {
    const rawQ = findIn.value.trim();
    const q = norm(rawQ), words = q ? q.split(' ') : [];
    const searching = words.length > 0;
    mega.classList.toggle('cr-all', compact || searching);
    mega.classList.toggle('cr-searching', searching);
    syncPanelRoles();
    if (!searching) {
      rankedBox.hidden = true;
      rankedBox.innerHTML = '';
      mega.querySelectorAll('.cr-sec').forEach((s) => { s.hidden = false; });
      mega.querySelectorAll('.cr-sec .cr-cell').forEach((c) => { c.hidden = false; });
      mega.querySelector('.cr-none').hidden = true;
      if (megaStatus) megaStatus.textContent = '';
      setHit(null);
      return;
    }
    const hits = [];
    for (const rec of SEARCH_INDEX) {
      const score = scoreItem(rec, q, words);
      if (score > 0) hits.push({ rec, score });
    }
    hits.sort((a, b) => b.score - a.score || a.rec.idx - b.rec.idx);
    mega.querySelectorAll('.cr-sec').forEach((s) => { s.hidden = true; });
    mega.querySelectorAll('.cr-sec .cr-cell').forEach((c) => { c.hidden = true; });
    const noneEl = mega.querySelector('.cr-none');
    noneEl.hidden = hits.length > 0;
    if (!hits.length) {
      if (megaStatus) megaStatus.textContent = noneEl.textContent;
      rankedBox.innerHTML = handoffRows(rawQ, true);
      rankedBox.hidden = false;
      return;
    }
    const curId = currentId();
    const countText = en ? `${hits.length} matching ${hits.length === 1 ? 'result' : 'results'}` : `找到 ${hits.length} 个匹配结果`;
    if (megaStatus) megaStatus.textContent = countText;
    rankedBox.innerHTML = `<div class="cr-rank-count">${countText}</div><div class="cr-rank-list">${hits.map((h, i) => rankRow(h.rec, i === 0, curId)).join('')}</div>${handoffRows(rawQ, false)}`;
    rankedBox.hidden = false;
  }
  findIn.addEventListener('input', filter);
  rankedBox.addEventListener('focusin', (e) => {
    const a = e.target.closest('.cr-item');
    if (a) setHit(a);
  });
  const visibleLinks = () => (mega.classList.contains('cr-searching')
    ? [...rankedBox.querySelectorAll('.cr-item')]
    : [...mega.querySelectorAll('.cr-item, .cr-subs a, .cr-mega-pins a')].filter((a) => a.offsetParent));
  mega.addEventListener('keydown', (e) => {
    const tab = e.target.closest?.('.cr-rail [role="tab"]');
    if (tab && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End')) {
      const tabs = [...mega.querySelectorAll('.cr-rail [role="tab"]')];
      const i = tabs.indexOf(tab);
      if (i < 0 || !tabs.length) return;
      e.preventDefault();
      const next = e.key === 'Home' ? tabs[0]
        : e.key === 'End' ? tabs[tabs.length - 1]
          : tabs[(i + (e.key === 'ArrowDown' ? 1 : -1) + tabs.length) % tabs.length];
      showGroup(next.dataset.rail);
      next.focus({ preventScroll: false });
      return;
    }
    if (e.target === findIn && e.key === 'Enter') {
      if (!mega.classList.contains('cr-searching')) return;
      const hit = mega.querySelector('.cr-item.cr-hit') || visibleLinks()[0];
      if (hit) { e.preventDefault(); hit.click(); }
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const list = visibleLinks(), i = list.indexOf(document.activeElement);
    if (!list.length) return;
    e.preventDefault();
    const searching = mega.classList.contains('cr-searching');
    const firstDown = searching && list[0]?.classList.contains('cr-hit') && list.length > 1 ? 1 : 0;
    const j = e.target === findIn ? (e.key === 'ArrowDown' ? firstDown : list.length - 1) : Math.max(-1, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    const next = j < 0 ? findIn : list[j];
    next.focus({ preventScroll: false });
    if (searching) setHit(j < 0 ? list[0] : list[j]);
  });
  addEventListener('resize', () => { if (isOpen()) place(); });

  fit();
  markPins();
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

  // ── Arranging the pinned links: a glass panel (from the menu's "整理", 显示 → 常用入口, or a long press on a pinned link)
  //    where the pinned ones are dragged, or moved with the arrow keys, into each person's order, and any section can be pinned
  //    or unpinned. Saved per browser; "清空" unpins everything.
  const arrange = (() => {
    const t = L;
    const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
    let layer = null, glass = null, grid = null, pool = null, live = null, drag = null, openState = false, hideTimer = 0;
    const arrDlg = DialogController.create({
      getPanel: () => layer,
      isOpen: () => openState,
      onClose: () => close(),
      modal: true,
    });
    const order = () => [...grid.children].map((el) => el.dataset.id);
    // The other tiles glide to their new places (FLIP). Rect differences are turned into the tiles' own CSS pixels,
    // because page zoom scales getBoundingClientRect differently from transforms in Chrome and in WebKit.
    const flip = (mutate) => {
      const before = new Map([...grid.children].map((el) => [el, el.getBoundingClientRect()]));
      mutate();
      if (reduced()) return;
      for (const el of grid.children) {
        const a = before.get(el); if (!a) continue;
        const b = el.getBoundingClientRect(), k = el.offsetWidth ? b.width / el.offsetWidth || 1 : 1;
        const dx = (a.left - b.left) / k, dy = (a.top - b.top) / k;
        if (Math.abs(dx) + Math.abs(dy) < 0.5) continue;
        el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    };
    const say = (id) => {
      const ids = order(), n = ids.indexOf(id) + 1;
      live.textContent = t(`${byId.get(id).zh}：第 ${n} 位，共 ${ids.length} 个`, `${byId.get(id).en}: position ${n} of ${ids.length}`);
    };
    const tile = (id, current) => {
      const item = document.createElement('div');
      item.className = 'cr-arr-item';
      item.dataset.id = id;
      item.setAttribute('role', 'listitem');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cr-arr-tile';
      b.dataset.id = id;
      b.innerHTML = `${name(byId.get(id))}<span class="cr-arr-x" aria-hidden="true">×</span>`;
      b.setAttribute('aria-label', t(`${byId.get(id).zh}（按 Delete 取下）`, `${byId.get(id).en} (Delete to unpin)`));
      if (id === current) b.setAttribute('aria-current', 'page');
      item.append(b);
      return item;
    };
    const buildPool = () => {
      pool.innerHTML = GROUPS.map((g) => `<div class="cr-arr-group"><b>${en ? g.en : g.zh}</b>${g.items.map(([id]) => `<button type="button" class="cr-arr-chip" data-add="${id}" aria-pressed="${pins.includes(id)}">${name(byId.get(id))}</button>`).join('')}</div>`).join('');
    };
    const syncPool = () => {
      pool.querySelectorAll('.cr-arr-chip').forEach((b) => {
        b.setAttribute('aria-pressed', String(pins.includes(b.dataset.add)));
      });
    };
    const sync = () => { saveOrder(order()); syncPool(); };
    function build() {
      layer = document.createElement('div');
      layer.className = 'cr-arrange';
      layer.hidden = true;
      layer.setAttribute('translate', 'no');
      layer.innerHTML = `<div class="cr-arr-glass" role="dialog" aria-modal="true" aria-labelledby="cr-arr-h">
        <div class="cr-arr-head"><b id="cr-arr-h">${t('顶栏上的常用入口', 'Pinned in the header')}</b><small>${t('固定的栏目直接显示在顶栏上。拖动排成你习惯的顺序，也可以用方向键；点 × 或按 Delete 取下。只保存在这台设备上。', 'Pinned sections show right in the header. Drag them into your order, or use the arrow keys; × or Delete unpins. Saved on this device only.')}</small></div>
        <div class="cr-arr-body">
          <div class="cr-arr-grid" role="list" aria-label="${t('已固定', 'Pinned')}"></div>
          <p class="cr-arr-empty">${t('还没有固定任何栏目。从下面选几个常用的：', 'Nothing pinned yet. Pick a few you use often:')}</p>
          <div class="cr-arr-pool"></div>
        </div>
        <p class="cr-arr-live" aria-live="polite"></p>
        <div class="cr-arr-foot"><small>${t('顶栏上的入口、五个分组和右边的按钮都能按住直接拖动换位', 'Pinned links, the five groups and the buttons on the right can all be held and dragged right in the header')}</small><button type="button" class="cr-arr-order">${t('分组和按钮恢复默认顺序', 'Default order for groups and buttons')}</button><button type="button" class="cr-arr-reset">${t('清空', 'Clear')}</button><button type="button" class="cr-arr-done">${t('完成', 'Done')}</button></div></div>`;
      document.body.append(layer);
      glass = layer.querySelector('.cr-arr-glass');
      grid = layer.querySelector('.cr-arr-grid');
      pool = layer.querySelector('.cr-arr-pool');
      live = layer.querySelector('.cr-arr-live');
      buildPool();
      layer.addEventListener('click', (e) => {
        if (e.target === layer || e.target.closest('.cr-arr-done')) { close(); return; }
        if (e.target.closest('.cr-arr-order')) { applyGroups([]); applyTools([]); fit(); live.textContent = t('分组和按钮已恢复默认顺序', 'Groups and buttons are back in the default order'); return; }
        if (e.target.closest('.cr-arr-reset')) { grid.replaceChildren(); sync(); live.textContent = t('已全部取下', 'Everything unpinned'); return; }
        const add = e.target.closest('[data-add]');
        if (add) {
          const id = add.dataset.add, item = grid.querySelector(`.cr-arr-item[data-id="${id}"]`);
          flip(() => { if (item) item.remove(); else grid.append(tile(id, currentId())); });
          sync();
          return;
        }
        const x = e.target.closest('.cr-arr-x');
        if (x) {
          const item = x.closest('.cr-arr-item');
          const nextItem = item?.nextElementSibling || item?.previousElementSibling;
          flip(() => item?.remove());
          sync();
          (nextItem?.querySelector('.cr-arr-tile') || pool.querySelector('button'))?.focus({ preventScroll: true });
        }
      });
      layer.addEventListener('keydown', (e) => {
        const el = e.target.closest?.('.cr-arr-tile');
        const item = el?.closest('.cr-arr-item');
        if (el && item && (e.key === 'Delete' || e.key === 'Backspace')) {
          e.preventDefault();
          const nextItem = item.nextElementSibling || item.previousElementSibling;
          flip(() => item.remove());
          sync();
          (nextItem?.querySelector('.cr-arr-tile') || pool.querySelector('button'))?.focus();
          return;
        }
        const k = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1, Home: -999, End: 999 }[e.key];
        if (!el || !item || !k) return;
        e.preventDefault();
        const kids = [...grid.children], i = kids.indexOf(item), j = Math.max(0, Math.min(kids.length - 1, i + k));
        if (i === j) return;
        flip(() => grid.insertBefore(item, j > i ? kids[j].nextSibling : kids[j]));
        el.focus();
        sync();
        say(el.dataset.id);
      });
      // Dragging: the list holds the pointer; the tile under it says where the lifted one goes. After a swap that
      // tile is left alone until the pointer moves on, so tiles of different widths do not flip back and forth.
      grid.addEventListener('pointerdown', (e) => {
        const el = e.target.closest('.cr-arr-tile');
        const item = el?.closest('.cr-arr-item');
        if (!el || !item || e.button > 0 || e.target.closest('.cr-arr-x')) return;
        e.preventDefault();
        grid.setPointerCapture(e.pointerId);
        drag = { tile: el, item, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, last: null };
      });
      grid.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        if (!drag.moved) {
          if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
          drag.moved = true;
          drag.tile.classList.add('lifted');
          layer.classList.add('dragging');
        }
        const over = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.cr-arr-item');
        if (!over || over === drag.item) { if (over) drag.last = null; return; }
        if (over === drag.last) return;
        const kids = [...grid.children], i = kids.indexOf(drag.item), j = kids.indexOf(over);
        flip(() => grid.insertBefore(drag.item, j > i ? over.nextSibling : over));
        drag.last = over;
      });
      const drop = (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const { tile: el, moved } = drag;
        drag = null;
        el.classList.remove('lifted');
        layer.classList.remove('dragging');
        if (moved) { sync(); say(el.dataset.id); }
        el.focus({ preventScroll: true });
      };
      grid.addEventListener('pointerup', drop);
      grid.addEventListener('pointercancel', drop);
    }
    function placeArrange() {
      if (!layer || !glass || layer.hidden) return;
      const z = nav.offsetWidth ? nav.getBoundingClientRect().width / nav.offsetWidth || 1 : (parseFloat(document.documentElement.style.zoom) || 1);
      const padTop = parseFloat(getComputedStyle(layer).paddingTop) || (nav.offsetHeight + 18);
      const top = layer.getBoundingClientRect().top + padTop * z;
      DialogController.clampViewportHeight(glass, { top, margin: 16, minHeight: 200, scale: z, always: true });
    }
    function open(id, trigger) {
      if (!layer) build();
      clearTimeout(hideTimer);
      const cur = currentId();
      grid.replaceChildren(...pins.map((p) => tile(p, cur)));
      syncPool();
      const back = trigger || document.activeElement;
      closeMenu();
      layer.hidden = false;
      openState = true;
      placeArrange();
      requestAnimationFrame(() => layer.classList.add('open'));
      const target = grid.querySelector(`.cr-arr-tile[data-id="${id}"]`) || grid.querySelector('.cr-arr-tile') || pool.querySelector('button');
      arrDlg.open(back, target);
    }
    function close() {
      if (!layer || !openState) return;
      openState = false;
      layer.classList.remove('open');
      hideTimer = setTimeout(() => { if (!openState) layer.hidden = true; }, reduced() ? 0 : 200);
      arrDlg.close(true);
    }
    return { open, place: placeArrange };
  })();

  // ── Dragging in the header: the pinned links, the five group buttons and the buttons on the right each reorder within their
  //    own row. A mouse picks an item up as soon as it moves sideways; a finger (and a held mouse) lifts it after a short press,
  //    so the row and the page still scroll under a quick swipe. The lifted item turns into a drop of liquid glass that follows
  //    the pointer and stretches with its speed, the others slide aside, and on release it settles with a small wobble.
  //    Orders are saved per browser (molastria-nav-pins, molastria-nav-groups, molastria-nav-tools). Alt + Shift + ←/→ moves a
  //    focused group or button from the keyboard. Releasing a lifted pinned link without moving it opens the arrange panel.
  const HOLD = 420;
  const applyGroups = (ids) => {
    const o = ordered(GROUP_IDS, ids);
    GROUPS.sort((x, y) => o.indexOf(x.id) - o.indexOf(y.id));
    const by = (box, sel, key) => { const els = [...box.querySelectorAll(sel)]; o.forEach((id) => { const el = els.find((e) => e.dataset[key] === id); if (el) box.append(el); }); };
    by(grpBox, ':scope > .cr-grp-btn', 'group');
    by(mega.querySelector('.cr-rail'), ':scope > [data-rail]', 'rail');
    const secs = mega.querySelector('.cr-sections'), none = secs.querySelector('.cr-none');
    by(secs, ':scope > .cr-sec', 'group');
    secs.append(none);
    writeOrder(GORDER, o, GROUP_IDS);
  };
  const applyTools = (ids) => {
    const o = ordered(TOOL_IDS, ids);
    o.forEach((id) => { const el = toolBox.querySelector(`:scope > [data-tool="${id}"]`); if (el) toolBox.append(el); });
    writeOrder(TORDER, o, TOOL_IDS);
  };
  const SORTS = {
    pins: { box: pinBox, sel: 'a[data-id]', key: 'id', save: (ids) => saveOrder(ids) },
    groups: { box: grpBox, sel: '.cr-grp-btn', key: 'group', save: applyGroups },
    tools: { box: toolBox, sel: '[data-tool]', key: 'tool', save: applyTools },
  };
  const sortOf = (el) => (el.closest('.cr-pins') ? 'pins' : el.closest('.cr-grps') ? 'groups' : 'tools');
  const SORTABLE = '.cr-pins a[data-id], .cr-grps .cr-grp-btn, .cr-tools > [data-tool]';
  let press = null, pressed = false;
  const cancelPress = () => { if (press) clearTimeout(press.timer); press = null; };
  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rowItems = (S) => [...S.box.children].filter((el) => el.matches(S.sel) && el.offsetWidth);
  function lift(p) {
    const S = SORTS[p.kind], box = S.box, els = rowItems(S), i = els.indexOf(p.a);
    if (i < 0) return false;
    closeMenu();
    closeAcct();
    const rr = box.getBoundingClientRect(), k = box.offsetWidth ? rr.width / box.offsetWidth || 1 : 1;
    // Layout positions in the row's own CSS pixels (scroll included), taken once: transforms during the drag do not move them.
    const at = (x) => (x - rr.left) / k + box.scrollLeft;
    const slots = els.map((el) => { const r = el.getBoundingClientRect(); return { el, mid: (at(r.left) + at(r.right)) / 2 }; });
    const gap = parseFloat(getComputedStyle(box).columnGap) || 0;
    p.drag = { S, box, els, i, j: i, k, slots, start: p.x, scroll0: box.scrollLeft, shift: p.a.offsetWidth + gap, moved: false, x: p.x, raf: 0, v: 0, t: performance.now() };
    navDragging = true;
    pressed = true;
    nav.classList.add('cr-nav-sorting');
    p.a.classList.add('cr-lifted');
    try { nav.setPointerCapture(p.id); } catch { /* pointer already gone */ }
    navigator.vibrate?.(8);
    return true;
  }
  function follow(p, x) {
    const d = p.drag, now = performance.now();
    // speed in px per ms, smoothed: the glass stretches along the motion and squeezes across it, like a drop being pulled
    const v = (x - d.x) / Math.max(8, now - d.t);
    d.v = d.v * 0.6 + v * 0.4;
    d.x = x;
    d.t = now;
    const dx = (x - d.start) / d.k + (d.box.scrollLeft - d.scroll0);
    if (Math.abs(dx) > 3) d.moved = true;
    p.a.style.translate = `${dx}px 0`;
    stretch(p);
    const mid = d.slots[d.i].mid + dx;
    let j = 0;
    d.slots.forEach((s, m) => { if (m !== d.i && s.mid < mid) j++; });
    d.j = j;
    d.slots.forEach((s, m) => {
      if (m === d.i) return;
      const off = d.i < j && m > d.i && m <= j ? -d.shift : j < d.i && m >= j && m < d.i ? d.shift : 0;
      s.el.style.translate = off ? `${off}px 0` : '';
    });
  }
  function stretch(p) {
    if (reducedMotion()) return;
    const s = Math.min(0.16, Math.abs(p.drag.v) * 0.09);
    p.a.style.scale = `${(1.1 + s).toFixed(3)} ${(1.1 - s * 0.55).toFixed(3)}`;
  }
  // While lifted: the stretch relaxes when the pointer rests, and on phones a link held near either edge of the pinned row
  // scrolls it along.
  function tick(p) {
    const d = p.drag;
    if (!d) return;
    if (performance.now() - d.t > 40) { d.v *= 0.8; stretch(p); }
    const box = d.box;
    if (box.scrollWidth > box.clientWidth) {
      const r = box.getBoundingClientRect(), edge = 36 * d.k;
      const v = d.x < r.left + edge ? -7 : d.x > r.right - edge ? 7 : 0;
      if (v) { box.scrollLeft += v; const t = d.t; follow(p, d.x); d.t = t; }
    }
    d.raf = requestAnimationFrame(() => tick(p));
  }
  function settle(p, keep) {
    const d = p.drag, S = d.S;
    cancelAnimationFrame(d.raf);
    navDragging = false;
    const before = new Map(d.els.map((el) => [el.dataset[S.key], el.getBoundingClientRect()]));
    for (const el of d.els) { el.style.transition = 'none'; el.style.translate = ''; }
    p.a.style.scale = '';
    p.a.classList.remove('cr-lifted');
    nav.classList.remove('cr-nav-sorting');
    if (keep && d.j !== d.i) {
      const ids = [...d.box.children].filter((el) => el.matches(S.sel)).map((el) => el.dataset[S.key]);
      const id = p.a.dataset[S.key];
      ids.splice(ids.indexOf(id), 1);
      const order = d.els.map((el) => el.dataset[S.key]);
      order.splice(d.i, 1);
      // after the j items now left of it: before the next one in the row, or right after the row's last
      ids.splice(d.j < order.length ? ids.indexOf(order[d.j]) : ids.indexOf(order[order.length - 1]) + 1, 0, id);
      S.save(ids);
      if (S !== SORTS.pins) fit();
    }
    // Everything glides from where it was shown to its new place; the dropped one lands with a small wobble.
    for (const el of rowItems(S)) {
      void el.offsetWidth;
      el.style.transition = '';
      if (reducedMotion()) continue;
      const a = before.get(el.dataset[S.key]); if (!a) continue;
      const b = el.getBoundingClientRect(), dx = (a.left - b.left) / d.k;
      if (el === p.a) el.animate([{ translate: `${dx}px 0`, scale: '1.1' }, { translate: '0 0', scale: '.95 1.04', offset: 0.55 }, { scale: '1.02 .99', offset: 0.8 }, { translate: '0 0', scale: '1' }], { duration: 460, easing: 'cubic-bezier(.2,.8,.25,1)' });
      else if (Math.abs(dx) > 0.5) el.animate([{ translate: `${dx}px 0` }, { translate: '0 0' }], { duration: 320, easing: 'cubic-bezier(.2,.9,.25,1.1)' });
    }
  }
  nav.addEventListener('pointerdown', (e) => {
    pressed = false;
    if (press?.drag) return;
    cancelPress();
    const a = e.target.closest(SORTABLE);
    if (!a || e.button > 0) return;
    const p = { a, kind: sortOf(a), id: e.pointerId, x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse' };
    p.timer = setTimeout(() => {
      if (lift(p)) { tick(p); return; }
      press = null;
      if (p.kind === 'pins') { pressed = true; navigator.vibrate?.(8); arrange.open(a.dataset.id); }
    }, HOLD);
    press = p;
  });
  nav.addEventListener('pointermove', (e) => {
    const p = press;
    if (!p || e.pointerId !== p.id) return;
    if (p.drag) { e.preventDefault(); follow(p, e.clientX); return; }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (Math.hypot(dx, dy) < 6) return;
    // a mouse dragging sideways picks the item up at once; anything else before the hold ends is a scroll or a slip
    if (!p.touch && Math.abs(dx) > Math.abs(dy) && lift(p)) { clearTimeout(p.timer); follow(p, e.clientX); tick(p); }
    else cancelPress();
  });
  const release = (e) => {
    const p = press;
    if (!p || e.pointerId !== p.id) return;
    clearTimeout(p.timer);
    press = null;
    if (!p.drag) return;
    const moved = p.drag.moved;
    settle(p, e.type === 'pointerup');
    if (!moved && e.type === 'pointerup' && p.kind === 'pins') arrange.open(p.a.dataset.id);
  };
  nav.addEventListener('pointerup', release);
  nav.addEventListener('pointercancel', release);
  nav.addEventListener('lostpointercapture', (e) => { if (press?.drag && e.pointerId === press.id) release({ type: 'pointerup', pointerId: e.pointerId }); });
  // Links are not dragged out as URLs (that is what made a drag do nothing), and a lifted item keeps the page from scrolling.
  nav.addEventListener('dragstart', (e) => { if (e.target.closest?.(SORTABLE)) e.preventDefault(); });
  nav.addEventListener('touchmove', (e) => { if (press?.drag) e.preventDefault(); }, { passive: false });
  // the click that ends a press or a drag must not also open the page or the button
  nav.addEventListener('click', (e) => { if (pressed) { pressed = false; e.preventDefault(); e.stopPropagation(); } }, true);
  // touch screens open their own link menu on a long press
  nav.addEventListener('contextmenu', (e) => { if ((press?.touch || pressed) && e.target.closest(SORTABLE)) e.preventDefault(); });
  // keyboard: Alt + Shift + ← / → moves a focused group or right-hand button one place
  nav.addEventListener('keydown', (e) => {
    if (!e.altKey || !e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    const a = e.target.closest?.('.cr-grps .cr-grp-btn, .cr-tools > [data-tool]');
    if (!a) return;
    e.preventDefault();
    const S = SORTS[sortOf(a)], ids = [...S.box.children].filter((el) => el.matches(S.sel)).map((el) => el.dataset[S.key]);
    const id = a.dataset[S.key], i = ids.indexOf(id), j = Math.max(0, Math.min(ids.length - 1, i + (e.key === 'ArrowLeft' ? -1 : 1)));
    if (i === j) return;
    ids.splice(i, 1); ids.splice(j, 0, id);
    S.save(ids);
    fit();
    a.focus();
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
  const apRow = (href, icon, title, sub, attrs = '') => `<a class="cr-ap-row" href="${link(href)}"${attrs}><i aria-hidden="true">${icon}</i><span><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span></a>`;
  const IC = {
    key: '<svg viewBox="0 0 24 24"><circle cx="8" cy="15" r="4"/><path d="m11 12 8.5-8.5M16 7l2.5 2.5M14 9l2 2"/></svg>',
    star: '<svg viewBox="0 0 24 24"><path d="M12 3.5c.7 4.6 2.9 6.8 7.5 7.5-4.6.7-6.8 2.9-7.5 7.5-.7-4.6-2.9-6.8-7.5-7.5 4.6-.7 6.8-2.9 7.5-7.5Z"/></svg>',
    mail: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="m4.5 7 7.5 6 7.5-6"/></svg>',
    app: '<svg viewBox="0 0 24 24"><rect x="3.5" y="4.5" width="17" height="12" rx="2"/><path d="M9 20h6M12 16.5V20"/></svg>',
    user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.2-3.9 4.1-5.8 7.5-5.8s6.3 1.9 7.5 5.8"/></svg>',
    card: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="2.5"/><path d="M3 10h18M7 14.5h4"/></svg>',
    shield: '<svg viewBox="0 0 24 24"><path d="M12 3.5 19 6v5.5c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6Z"/><path d="m9 12 2.2 2.2L15.5 10"/></svg>',
    chart: '<svg viewBox="0 0 24 24"><path d="M4 19.5h16"/><rect x="5.5" y="11" width="3" height="6" rx="1"/><rect x="10.5" y="7" width="3" height="10" rx="1"/><rect x="15.5" y="4" width="3" height="13" rx="1"/></svg>',
    gift: '<svg viewBox="0 0 24 24"><path d="M12 3.5c.6 3.4 2.1 4.9 5.5 5.5-3.4.6-4.9 2.1-5.5 5.5-.6-3.4-2.1-4.9-5.5-5.5 3.4-.6 4.9-2.1 5.5-5.5Z"/><path d="M18.5 14.5c.3 1.6 1 2.3 2.5 2.5-1.5.2-2.2.9-2.5 2.5-.3-1.6-1-2.3-2.5-2.5 1.5-.2 2.2-.9 2.5-2.5ZM5.5 15.5c.2 1.2.8 1.8 2 2-1.2.2-1.8.8-2 2-.2-1.2-.8-1.8-2-2 1.2-.2 1.8-.8 2-2Z"/></svg>',
    sync: '<svg viewBox="0 0 24 24"><path d="M7.5 18.5h9a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.6 9.2 4.7 4.7 0 0 0 7.5 18.5Z"/><path d="m9.5 13.5 2.5-2.5 2.5 2.5M12 11v5"/></svg>',
  };
  // Cloud sync (sync/sync.js): on when molastria-sync is "on"; the last result is in molastria-sync-status.
  const syncOn = () => { try { return localStorage.getItem('molastria-sync') === 'on'; } catch { return false; } };
  const syncLine = () => {
    if (!syncOn()) return L('未打开：学习记录和收藏在设备之间同步', 'Off: sync study progress and saved items across devices');
    let st = {};
    try { st = JSON.parse(localStorage.getItem('molastria-sync-status') || '{}') || {}; } catch {}
    if (st.state === 'full') return L('已打开 · 云端空间已满', 'On · cloud space is full');
    if (st.state === 'pro-only') return L('Pro 支持者可用', 'For Pro supporters');
    if (st.state === 'error') return L('已打开 · 上次没同步成功', 'On · the last sync failed');
    if (!st.at) return L('已打开', 'On');
    const min = Math.round((Date.now() - st.at) / 60000);
    return min < 1 ? L('已打开 · 刚刚同步', 'On · synced just now') : min < 60 ? L(`已打开 · ${min} 分钟前同步`, `On · synced ${min} min ago`)
      : L(`已打开 · ${Math.round(min / 60)} 小时前同步`, `On · synced ${Math.round(min / 60)} h ago`);
  };
  const upRow = () => `<a class="cr-ap-row" href="${link('index.html?updates=1')}" data-updates><i aria-hidden="true">${IC.gift}</i><span><b>${L('最近更新', 'What’s new')}${upUnseen() ? `<span class="cr-up-new">${L('新', 'New')}</span>` : ''}</b><small>${L('新栏目和新功能，看看你读到哪了', 'New sections and features, and how far you’ve read')}</small></span></a>`;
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
    if (!acctPop.hidden) fillAcct();
  }
  const acctDesktop = !!(window.__MOLASTRIA_DESKTOP__ || window.__TAURI__ || window.__TAURI_INTERNALS__);
  let acctGoogleReady = false, acctGoogleChecked = false, acctGoogleCheck = null;
  const acctGuestDesc = () => (acctGoogleReady && !acctDesktop
    ? L('支持 Google 或邮箱 6 位验证码登录，不需要密码。所有内容不登录也能看。', 'Sign in with Google or a 6-digit email code, no password. Everything on the site works without an account too.')
    : L('邮箱收一个 6 位验证码就能登录，不需要密码。所有内容不登录也能看。', 'A 6-digit code by email, no password. Everything on the site works without an account too.'));
  function checkAcctGoogle(loadScripts) {
    if (acctDesktop) { acctGoogleChecked = true; return Promise.resolve(false); }
    if (acctGoogleChecked) return Promise.resolve(acctGoogleReady);
    if (!acctGoogleCheck) {
      const ready = window.MolAstriaAccount?.googleOn
        ? Promise.resolve(window.MolAstriaAccount)
        : loadScripts
          ? (window.MOLASTRIA_PAY ? Promise.resolve() : addScript('pay/config.js'))
            .then(() => window.MolAstriaAccount || addScript('pay/account.js'))
            .then(() => window.MolAstriaAccount)
          : null;
      if (!ready) return Promise.resolve(false);
      acctGoogleCheck = ready
        .then((A) => (A?.enabled && A.googleOn ? A.googleOn() : false))
        .catch(() => false)
        .then((on) => {
          const prev = acctGoogleReady;
          acctGoogleReady = !!on;
          acctGoogleChecked = true;
          if (acctGoogleReady && !prev && !acctPop.hidden && !readAccount()) {
            const sm = acctPop.querySelector('.cr-ap-head small');
            if (sm) sm.textContent = acctGuestDesc();
          }
          return acctGoogleReady;
        });
    }
    return acctGoogleCheck;
  }
  function fillAcct() {
    const a = readAccount();
    if (!a) {
      const here = /^https?:$/.test(location.protocol) && !/\/pro\/account\.html$/.test(location.pathname) ? location.pathname + location.search + location.hash : '';
      const signInHref = here ? `${link('pro/account.html')}?next=${encodeURIComponent(here)}` : link('pro/account.html');
      const desc = acctGuestDesc();
      acctPop.innerHTML = `<div class="cr-ap-head"><span class="cr-avatar cr-ghost" aria-hidden="true">${person}</span><div><b>${L('登录 MolAstria', 'Sign in to MolAstria')}</b><small>${desc}</small></div></div>`
        + `<a class="cr-ap-go" href="${signInHref}">${L('登录', 'Sign in')}</a>`
        + `<div class="cr-ap-list">${upRow()}${apRow('pro/index.html', IC.star, L('Pro 支持者', 'Pro supporter'), L('支持 MolAstria，AI 托管额度和在线模型次数更多', 'Support MolAstria and get more hosted AI and online-model runs'))}`
        + apRow('api/index.html', IC.key, L('开放数据接口与计算接口', 'Open data and compute API'), L('登录后可以生成自己的 API key', 'Sign in to create your own API keys'))
        + apRow('me/index.html', IC.chart, L('我的学习', 'My study'), L('连续打卡、每周目标和各栏目进度', 'Streak, weekly goal and progress across the site'))
        + apRow('digest/index.html', IC.mail, L('每周精选', 'Weekly Picks'), L('登录后可以订阅邮件', 'Sign in to get it by email'))
        + apRow('download/index.html', IC.app, L('桌面版', 'Desktop app'), L('Windows 和 macOS，可在本机跑 UMA', 'Windows and macOS, runs UMA locally'))
        + `</div><div class="cr-ap-foot"><a href="${link('pro/account.html#vip')}">${L('我有 VIP 卡', 'I have a VIP card')}</a><a href="${link('pro/terms.html')}">${L('条款', 'Terms')}</a><a href="${link('pro/privacy.html')}">${L('隐私', 'Privacy')}</a></div>`;
      return;
    }
    const p = planOf(a), u = a.usage;
    const meter = u && u.limit > 0 ? (() => {
      const pct = Math.max(0, Math.min(100, Math.round((u.asks / u.limit) * 100)));
      return `<div class="cr-ap-meter"><span>${L('AI 托管额度', 'Hosted AI')}<b>${u.asks} / ${u.limit}</b><small>${u.period === 'day' ? L('24 小时内', 'last 24 h') : L('本月', 'this month')}</small></span><i role="meter" aria-label="${L('已用 AI 托管额度', 'Hosted AI used')}" aria-valuemin="0" aria-valuemax="${u.limit}" aria-valuenow="${u.asks}"><em style="width:${pct}%"></em></i></div>`;
    })() : '';
    const gifted = p.kind === 'vip' || p.kind === 'admin';
    acctPop.innerHTML = `<div class="cr-ap-head"><span class="cr-avatar" data-plan="${p.kind}" aria-hidden="true">${esc((String(a.email || '?').trim()[0] || '?').toUpperCase())}</span><div><b class="cr-ap-mail">${esc(a.email)}</b><small><span class="cr-ap-plan" data-plan="${p.kind}">${esc(p.label)}</span>${a.status === 'past_due' ? ` <span class="cr-ap-warn">${L('付款未成功', 'Payment failed')}</span>` : ''}</small></div></div>`
      + meter
      + `<div class="cr-ap-list">${upRow()}${apRow('pro/account.html', IC.user, L('我的账号', 'My account'), L('套餐、额度、课题组成员', 'Plan, allowance, lab members'))}`
      + apRow('me/index.html', IC.chart, L('我的学习', 'My study'), L('连续打卡、每周目标和各栏目进度', 'Streak, weekly goal and progress across the site'))
      + apRow('pro/account.html#sync-card', IC.sync, L('云同步', 'Cloud sync'), syncLine())
      + apRow('pro/account.html#keys-card', IC.key, 'API key', L('给程序用的计算接口，今天的用量', 'For the compute API, with today’s usage'))
      + apRow('pro/account.html#digest-card', IC.mail, L('每周精选', 'Weekly Picks'), L('订阅邮件或发一份到邮箱', 'Subscribe, or send one to your inbox'))
      + (a.admin ? apRow('pro/account.html#admin-card', IC.shield, L('站长：VIP 卡', 'Admin: VIP cards'), L('发卡、收回、生成本期精选', 'Issue and revoke cards, build the digest')) : '')
      + (a.pro && !gifted && a.role !== 'member' ? apRow('pro/account.html#manage', IC.card, L('订阅与付款', 'Subscription and billing'), L('管理订阅、付款方式与发票', 'Manage the plan, card and invoices'))
        : a.pro ? '' : apRow('pro/index.html', IC.star, L('成为 Pro 支持者', 'Become a Pro supporter'), L('AI 托管额度和在线模型次数更多', 'More hosted AI and online-model runs')))
      + apRow('download/index.html', IC.app, L('桌面版', 'Desktop app'), L('Windows 和 macOS', 'Windows and macOS'))
      + `</div><div class="cr-ap-foot"><button type="button" class="cr-ap-out">${L('退出登录', 'Sign out')}</button><a href="${link('pro/index.html')}">${L('价格与条款', 'Pricing and terms')}</a></div>`;
  }
  function placeAcct() {
    // CSS zoom scales getBoundingClientRect, not the box's own CSS pixels
    const z = nav.offsetWidth ? nav.getBoundingClientRect().width / nav.offsetWidth || 1 : (parseFloat(document.documentElement.style.zoom) || 1);
    const nr = nav.getBoundingClientRect();
    if (phone.matches) {
      acctPop.style.left = '';
      acctPop.style.right = '';
    } else {
      // under the button, right edges aligned, kept inside the header
      const br = acctBtn.getBoundingClientRect();
      acctPop.style.right = `${Math.max(10, (nr.right - br.right) / z)}px`;
      acctPop.style.left = 'auto';
    }
    const gap = phone.matches ? 6 : 8;
    DialogController.clampViewportHeight(acctPop, { top: nr.bottom + gap * z, margin: 10, minHeight: 160, scale: z, always: true });
  }
  const acctDlg = DialogController.create({
    getPanel: () => acctPop,
    isOpen: () => !acctPop.hidden,
    onClose: (focusBack) => closeAcct(focusBack),
    trigger: () => acctBtn,
    controlsId: 'cr-acct-pop',
    contains: (t) => acctPop.contains(t) || acctBtn.contains(t),
    onShiftTabFirst: () => closeAcct(true),
  });
  function openAcct() {
    if (!acctPop.hidden) return;
    closeMenu();
    fillAcct();
    acctPop.hidden = false;
    placeAcct();
    acctBtn.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => acctPop.classList.add('open'));
    acctDlg.open(acctBtn, () => acctPop.querySelector('a, button'));
    if (!readAccount() && !acctGoogleChecked) checkAcctGoogle(true);
  }
  const warmAcctGoogle = () => { if (!readAccount() && window.MolAstriaAccount?.googleOn) checkAcctGoogle(false); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', warmAcctGoogle, { once: true });
  else warmAcctGoogle();
  function closeAcct(focusBack) {
    if (!acctPop || acctPop.hidden) return;
    acctPop.classList.remove('open');
    acctPop.hidden = true;
    acctBtn.setAttribute('aria-expanded', 'false');
    acctDlg.close(focusBack);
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
  phone.addEventListener?.('change', () => { closeAcct(); homeAcct(); });
  acctBtn.addEventListener('click', () => { if (acctPop.hidden) openAcct(); else closeAcct(); });
  acctPop.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const list = [...acctPop.querySelectorAll('a, button')], i = list.indexOf(document.activeElement);
    e.preventDefault();
    list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
  });
  acctPop.addEventListener('click', (e) => {
    if (e.target.closest('.cr-ap-out')) {
      e.preventDefault();
      closeAcct(true);
      // the account page has its own sign-out, which also clears what it shows
      const own = document.getElementById('signout');
      if (own && !own.closest('[hidden]')) { own.click(); return; }
      (window.MOLASTRIA_PAY ? Promise.resolve() : addScript('pay/config.js'))
        .then(() => window.MolAstriaAccount || addScript('pay/account.js'))
        .then(() => window.MolAstriaAccount.signOut())
        .catch(() => { try { localStorage.removeItem('molastria-session'); localStorage.removeItem('molastria-account'); } catch {} document.dispatchEvent(new CustomEvent('molastria:account', { detail: null })); });
      return;
    }
    if (e.target.closest('a[href]')) closeAcct();
  });
  function reclampOverlays() {
    if (isOpen()) place();
    if (!acctPop.hidden) placeAcct();
    arrange.place();
    if (typeof placeDisplay === 'function') placeDisplay();
  }
  addEventListener('resize', reclampOverlays);
  // another tab signing in or out
  addEventListener('storage', (e) => { if (e.key === 'molastria-account' || e.key === 'molastria-session') { paintAcct(); refreshDot(); } });
  document.addEventListener('molastria:sync', () => { if (!acctPop.hidden) { fillAcct(); placeAcct(); } });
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
      reclampOverlays();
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
  addEventListener('resize', () => { cancelAnimationFrame(resizing); resizing = requestAnimationFrame(() => { applyDisplay(); renderDisplay(); }); });
  const pct = (v) => `${Math.round(v * 100)}%`;
  let dispPanel = null;
  const dispBtn = nav.querySelector('#cr-disp');
  function setDisplay(key, value) {
    store.set(`molastria-${key}`, value === 1 || value === '' ? null : String(value));
    applyDisplay();
    renderDisplay();
    placeDisplay();
  }
  function step(key, dir) {
    const list = DISPLAY[key], cur = display()[key];
    let i = list.findIndex((v) => Math.abs(v - cur) < 1e-6);
    if (i < 0) i = list.indexOf(1);
    setDisplay(key, list[Math.max(0, Math.min(list.length - 1, i + dir))]);
  }
  function renderDisplay() {
    if (!dispPanel) return;
    const d = display(), e = effective(d);
    for (const key of ['zoom', 'text']) {
      const list = DISPLAY[key], i = list.findIndex((v) => Math.abs(v - d[key]) < 1e-6);
      const next = list[i + 1], wouldFit = next !== undefined && !effective({ ...d, [key]: next }).capped;
      dispPanel.querySelector(`[data-out=${key}]`).textContent = pct(e[key]);
      dispPanel.querySelector(`[data-step=${key}][data-dir="-1"]`).disabled = i === 0;
      dispPanel.querySelector(`[data-step=${key}][data-dir="1"]`).disabled = !wouldFit;
      dispPanel.querySelector(`input[data-range=${key}]`).value = String(Math.max(0, list.findIndex((v) => Math.abs(v - e[key]) < 1e-6)));
    }
    const note = dispPanel.querySelector('.cr-disp-note');
    note.hidden = !e.capped;
    note.textContent = en ? `This window is too narrow for ${pct(d.zoom)} × ${pct(d.text)}; showing the largest that fits. A wider window gets your full setting back.` : `窗口太窄，放不下 ${pct(d.zoom)} × ${pct(d.text)}，先按能放下的最大值显示；窗口变宽后自动恢复你的设置。`;
    for (const b of dispPanel.querySelectorAll('[data-font-id]')) b.setAttribute('aria-pressed', String(b.dataset.fontId === d.font));
    dispPanel.querySelector('.cr-disp-reset').disabled = d.zoom === 1 && d.text === 1 && !d.font;
  }
  const dispDlg = DialogController.create({
    getPanel: () => dispPanel,
    isOpen: () => !!dispPanel && dispPanel.dataset.open === 'true',
    onClose: (focusBack) => closeDisplay(focusBack),
    trigger: () => dispBtn,
    controlsId: 'cr-disp-panel',
    contains: (t) => (dispPanel && dispPanel.contains(t)) || dispBtn.contains(t),
  });
  function buildDisplay() {
    const t = (zh, e) => (en ? e : zh);
    const stepper = (key, label, hint) => `<div class="cr-disp-row"><div><b>${label}</b><small>${hint}</small></div>
      <div class="cr-disp-step"><button type="button" data-step="${key}" data-dir="-1" aria-label="${t('缩小', 'Smaller')} ${label}">−</button><output data-out="${key}" aria-live="polite"></output><button type="button" data-step="${key}" data-dir="1" aria-label="${t('放大', 'Larger')} ${label}">+</button></div>
      <input type="range" data-range="${key}" min="0" max="${DISPLAY[key].length - 1}" step="1" aria-label="${label}"></div>`;
    dispPanel = document.createElement('div');
    dispPanel.id = 'cr-disp-panel';
    dispPanel.className = 'cr-disp';
    dispPanel.setAttribute('role', 'dialog');
    dispPanel.setAttribute('aria-label', t('显示设置', 'Display settings'));
    dispPanel.setAttribute('translate', 'no');
    dispPanel.innerHTML = `<div class="cr-disp-head"><b>${t('显示', 'Display')}</b><button type="button" class="cr-disp-x" aria-label="${t('关闭', 'Close')}">×</button></div>
      ${stepper('zoom', t('界面缩放', 'Interface scale'), t('整个页面，包括顶栏', 'The whole page, header included'))}
      ${stepper('text', t('正文字号', 'Reading text size'), t('页面正文与内容区', 'Page content and text'))}
      <p class="cr-disp-note" role="status" hidden></p>
      <div class="cr-disp-fonts" role="group" aria-label="${t('字体', 'Typeface')}"><b>${t('字体', 'Typeface')}</b>
        ${DISPLAY.fonts.map(([id, zh, e, stack]) => `<button type="button" data-font-id="${id}" aria-pressed="false"><span style='font-family:${stack}'>${t(zh, e)}</span><i style='font-family:${stack}'>Aa 计算化学</i></button>`).join('')}</div>
      <div class="cr-disp-row cr-disp-arr-row"><div><b>${t('常用入口', 'Pinned sections')}</b><small>${t('把常用的栏目固定到顶栏，并排好顺序', 'Pin the sections you use to the header and order them')}</small></div><button type="button" class="cr-disp-arr">${t('调整', 'Arrange')}</button></div>
      <div class="cr-disp-foot">${desktopApp || homeScreenApp ? `<small>${t('快捷键：Ctrl / ⌘ 加 = − 0 调整界面缩放', 'Shortcuts: Ctrl / ⌘ with = − 0 change the interface scale')}</small>` : `<small>${t('设置保存在这台设备上，所有页面通用', 'Saved on this device for every page')}</small>`}<button type="button" class="cr-disp-reset">${t('恢复默认', 'Reset')}</button></div>`;
    document.body.append(dispPanel);
    dispPanel.addEventListener('click', (e) => {
      const s = e.target.closest('[data-step]'), f = e.target.closest('[data-font-id]');
      if (s) step(s.dataset.step, Number(s.dataset.dir));
      if (f) setDisplay('font', f.dataset.fontId);
      if (e.target.closest('.cr-disp-reset')) { for (const k of ['zoom', 'text', 'font']) store.set(`molastria-${k}`, null); applyDisplay(); renderDisplay(); }
      if (e.target.closest('.cr-disp-x')) closeDisplay(true);
      if (e.target.closest('.cr-disp-arr')) { closeDisplay(); arrange.open(null, dispBtn); }
    });
    for (const r of dispPanel.querySelectorAll('input[data-range]')) r.addEventListener('input', () => setDisplay(r.dataset.range, DISPLAY[r.dataset.range][Number(r.value)]));
    addEventListener('resize', placeDisplay);
  }
  function placeDisplay() {
    if (!dispPanel || dispPanel.dataset.open !== 'true') return;
    DialogController.placePopover(dispPanel, dispBtn);
  }
  function openDisplay() {
    if (!dispPanel) buildDisplay();
    window.ChemBackdrop?.close?.();
    dispPanel.dataset.open = 'true';
    dispBtn.setAttribute('aria-expanded', 'true');
    renderDisplay();
    placeDisplay();
    dispDlg.open(dispBtn, () => dispPanel.querySelector('[data-step]:not(:disabled)'));
  }
  function closeDisplay(refocus) {
    if (!dispPanel || dispPanel.dataset.open !== 'true') return;
    dispPanel.dataset.open = 'false';
    dispBtn.setAttribute('aria-expanded', 'false');
    dispDlg.close(refocus);
  }
  dispBtn.addEventListener('click', () => (dispPanel?.dataset.open === 'true' ? closeDisplay() : openDisplay()));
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
  window.MolAstriaDisplay = { open: openDisplay, close: closeDisplay, set: setDisplay, get: display };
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
  // Language: remembered per browser; the page reloads so every module renders once in the chosen language. What the
  // reader was looking at survives the reload: the address (embedded apps keep their view in it), the scroll position,
  // and the tabs, filters and search boxes on the page, which a reload would otherwise put back to their defaults.
  const RESTORE = 'molastria-lang-restore';
  const scope = () => document.querySelector('main') || document.body;
  const keyOf = (el) => {
    const attr = el.id ? ['id', el.id] : [...el.attributes].find((a) => a.name.startsWith('data-') && a.name !== 'data-display-frame')?.name;
    const sel = Array.isArray(attr) ? `#${CSS.escape(attr[1])}` : attr ? `${el.tagName.toLowerCase()}[${attr}="${CSS.escape(el.getAttribute(attr))}"]` : null;
    if (!sel) return null;
    return [sel, [...scope().querySelectorAll(sel)].indexOf(el)];
  };
  const find = ([sel, n]) => { try { return scope().querySelectorAll(sel)[n] || null; } catch { return null; } };
  const mine = (el) => !el.closest('.cr-header, .cr-arrange, [data-no-restore]');
  function snapshot() {
    const s = scope(), state = { url: location.href, y: scrollY, toggles: [], fields: [] };
    for (const el of s.querySelectorAll('[role=tab][aria-selected=true], [aria-pressed]')) {
      if (!mine(el)) continue;
      const k = keyOf(el);
      if (k) state.toggles.push({ k, pressed: el.getAttribute('aria-pressed') });
    }
    for (const el of s.querySelectorAll('input, select, textarea')) {
      if (!mine(el) || !el.id) continue;
      if (el.tagName === 'INPUT' && !/^(text|search|number|range|url)$/.test(el.type)) continue;
      const changed = el.tagName === 'SELECT' ? el.value !== ([...el.options].find((o) => o.defaultSelected) || el.options[0])?.value : el.value !== el.defaultValue;
      if (changed && el.value.length < 4000) state.fields.push({ k: keyOf(el), v: el.value });
    }
    return state;
  }
  function restore() {
    let state = null;
    try { state = JSON.parse(sessionStorage.getItem(RESTORE) || 'null'); sessionStorage.removeItem(RESTORE); } catch { return; }
    if (!state || state.url !== location.href) return;
    let toggles = state.toggles, fields = state.fields, tries = 0;
    const apply = () => {
      toggles = toggles.filter((t) => {
        const el = find(t.k);
        if (!el) return true;
        const on = t.pressed === null ? el.getAttribute('aria-selected') === 'true' : el.getAttribute('aria-pressed') === t.pressed;
        if (!on) el.click();
        return false;
      });
      fields = fields.filter((f) => {
        const el = find(f.k);
        if (!el) return true;
        if (el.tagName === 'SELECT' && ![...el.options].some((o) => o.value === f.v)) return true; // options still loading
        if (el.value !== f.v) { el.value = f.v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
        return false;
      });
      scrollTo({ top: state.y, behavior: 'instant' });
      if ((toggles.length || fields.length || document.documentElement.scrollHeight < state.y + innerHeight) && ++tries < 8) setTimeout(apply, 250 * tries);
    };
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    const go = () => requestAnimationFrame(apply);
    if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true });
  }
  restore();
  function switchLang(target) {
    const next = target === 'en' || target === 'zh' ? target : (en ? 'zh' : 'en');
    if (next === (en ? 'en' : 'zh')) return;
    let saved = false;
    try { localStorage.setItem('chemhub-lang', next); saved = true; } catch {}
    const embedded = window.__CHEM_LOCATION__;
    const loc = embedded ? null : new URL(location.href);
    const params = loc?.searchParams || new URLSearchParams(embedded.search);
    if (saved) params.delete('lang');
    else params.set('lang', next);
    try { const s = snapshot(); if (loc) s.url = loc.href; sessionStorage.setItem(RESTORE, JSON.stringify(s)); } catch { /* storage off: plain reload */ }
    document.dispatchEvent(new CustomEvent('molastria:lang-switch', { detail: { lang: next } }));
    if (embedded) {
      const search = params.toString();
      window.__CHEM_HISTORY__.reload(search ? `?${search}` : '');
    } else if (loc.href !== location.href) location.replace(loc);
    else location.reload();
  }
  window.MolAstriaSwitchLang = switchLang;
  nav.querySelector('#cr-lang').addEventListener('click', () => switchLang());

  // AI 助手：首次点击时再加载 ai/ai.js，平时不增加页面体积。
  const aiButton = nav.querySelector('#cr-ai');
  let loading = null;
  const addScript = (path) => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = link(path);
    s.onload = resolve;
    s.onerror = () => reject(new Error('AI 模块加载失败'));
    document.head.append(s);
  });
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
    if (fromAcct) closeAcct();
    openUpdates(fromAcct ? { opener: acctBtn, onBack: openAcct } : { opener: a });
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

  const measure = () => { root.style.setProperty('--cr-nav-height', `${nav.offsetHeight}px`); reclampOverlays(); };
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
        const seen = new Set([location.href]);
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

  // Desktop app only: offer the newer version published on GitHub Releases. The app checks the signed feed
  // once per launch (cached for the session); "稍后" hides the prompt for that version for three days.
  const ipc = window.__TAURI_INTERNALS__;
  if (window.__MOLASTRIA_DESKTOP__ && ipc) {
    const SEEN = 'molastria-update', SNOOZE = 'molastria-update-snooze';
    const read = (area, key) => { try { return JSON.parse(area.getItem(key) || 'null'); } catch { return null; } };
    const write = (area, key, v) => { try { area.setItem(key, JSON.stringify(v)); } catch {} };
    const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const offer = (u) => {
      const snooze = read(localStorage, SNOOZE);
      if (snooze && snooze.version === u.version && snooze.until > Date.now()) return;
      const box = document.createElement('div');
      box.className = 'cr-update';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-label', '软件更新');
      box.innerHTML = `<b>MolAstria 有新版本 v${esc(u.version)}</b>`
        + `<p><span>当前 v${esc(u.currentVersion)}</span> · <a href="https://github.com/FelixJiashengFu/chem-research-molastria/releases/tag/desktop-v${esc(u.version)}">更新内容</a></p>`
        + '<p>更新后应用会自动重启，设置都会保留。</p><p class="cr-update-msg" role="status"></p>'
        + '<div class="cr-update-actions"><button type="button" class="cr-update-later">稍后</button><button type="button" class="cr-update-go">立即更新</button></div>';
      document.body.append(box);
      const msg = box.querySelector('.cr-update-msg'), go = box.querySelector('.cr-update-go'), later = box.querySelector('.cr-update-later');
      later.addEventListener('click', () => { write(localStorage, SNOOZE, { version: u.version, until: Date.now() + 3 * 864e5 }); box.remove(); });
      go.addEventListener('click', () => {
        go.disabled = later.disabled = true;
        go.textContent = '正在下载…';
        msg.textContent = '';
        const timer = setInterval(() => ipc.invoke('update_progress').then(([done, total]) => {
          if (total) go.textContent = done >= total ? '正在安装…' : `正在下载 ${Math.floor((done / total) * 100)}%`;
        }).catch(() => {}), 300);
        ipc.invoke('install_update').catch((e) => {
          clearInterval(timer);
          go.disabled = later.disabled = false;
          go.textContent = '重试';
          const why = /signature/i.test(e) ? '安装包签名校验失败' : /network|connect|dns|timed? ?out|request|status/i.test(e) ? '网络连接失败' : esc(e);
          msg.innerHTML = `<span>更新没有完成：${why}</span><br><a href="https://molastria.com/download/">到下载页手动安装</a>`;
        });
      });
    };
    const known = read(sessionStorage, SEEN);
    if (known) { if (known.version) offer(known); }
    else ipc.invoke('check_update').then((u) => { write(sessionStorage, SEEN, u || {}); if (u) offer(u); }).catch(() => {});
  }
})();
