/* Lazy interactive navigation panels for shared-nav.js:
   mega-menu DOM & search controller (with 58-section keyword table), FLIP arrange modal,
   header drag-and-drop physics + keyboard reorder, account popover, and display settings popover. */
(() => {
  'use strict';

  // Primary keywords represent a section's core destination; secondary keywords represent related/incidental mentions.
  const KEYWORDS = {
    start: 'start here beginner getting started learning path route where to begin 从哪里开始 从哪开始 新手 入门 初学 零基础 学习路线 路线',
    glossary: 'glossary term terms definition dictionary acronym abbreviation meaning what is 名词 术语 解释 缩写 是什么意思 词典 定义',
    molecule: 'molecule compound name smiles cas inchi formula structure draw 分子 化合物 名字 结构式 画分子 画结构 分子式 aspirin 阿司匹林 caffeine 咖啡因',
    clinic: 'clinic error troubleshooting not converged convergence scf failed crash imaginary frequency 报错 错误 不收敛 收敛 虚频 失败 诊断 怎么办 崩溃',
    nwf: 'neural network wavefunction quantum monte carlo vmc ferminet paulinet psiformer orbformer neural quantum state nqs rbm stochastic reconfiguration natural gradient jastrow cusp node 神经网络波函数 量子蒙特卡洛 变分蒙特卡洛 局域能量 尖点 节面 自然梯度',
    chiral: 'chirality chiral asymmetric catalysis enantiomer enantiomeric excess ee nobel 2026 kagan soai nonlinear effect kinetic resolution autocatalysis frank viedma homochirality 手性 不对称催化 对映体 对映体过量 诺贝尔奖 非线性效应 动力学拆分 自催化 拆分',
    search: 'search 搜索 home 首页 收藏',
    atlas: 'database catalogue 目录',
    openchemindex: 'openchemindex software 开源软件 化学工具 GitHub GitLab CRAN NMRbox',
    network: 'graph 关系 network',
    research: 'university 大学 map',
    toronto: 'toronto uoft u of t 多伦多 多大 university acceleration consortium 加速联盟 self-driving lab sdl 自驱实验室 自动化实验 matter lab aspuru-guzik clean energy lab voznyy a3md vector lilienfeld scinet trillium',
    ailabs: 'ai materials lab self-driving autonomous laboratory sdl 自驱实验室 自动化实验室 材料发现 a-lab alab gnome mattergen crest scigen chemputer coscientist mobile robot chemist 机器化学家 机器人化学家 nims argonne polybot berkeley deepmind periodic lila 加速倍数',
    radar: 'arxiv chemrxiv preprint',
    digest: 'weekly digest newsletter',
    news: { primary: 'news 新闻 最新 研究进展', secondary: 'material 材料 mof 金属有机框架 多孔 porous qubit 量子传感 quantum sensing epr odmr 自旋 spin' },
    hub: 'forum community papers',
    chat: 'chat room discuss talk live 聊天 讨论 房间 实时 交流 提问',
    manual: 'handbook guide beginner getting started intro 手册 入门',
    chemistry: { primary: 'chemistry 化学 学科 inorganic 无机 organic 有机 physical 物理化学 analytical 分析 structural 结构 computational 计算 coordination 配位 金属有机 organometallic electrochemistry 电化学 polymer 高分子 biochemistry 生物化学 environmental 环境 nuclear 核化学 放射化学 chemical engineering 化工 化学工程 course 课程 大学 beginner getting started intro 入门', secondary: 'materials 材料' },
    videos: 'video youtube bilibili course beginner getting started intro 入门',
    programming: { primary: 'python fortran c++ julia code language 编程 语言', secondary: 'beginner' },
    learn: 'tutor ai beginner getting started intro 家教 入门',
    me: 'me my progress streak dashboard 打卡 进度 我的 学习记录 目标',
    review: 'anki flashcard fsrs',
    qchem: 'game 游戏 calculator 3d vsepr chirality 手性 miller 密勒 bloch',
    shelf: 'book books shelf bookshelf library textbook reading list bibtex isbn doi 书 书架 书单 教材 图书 读书 藏书',
    pet: 'pet 宠物 领养 adopt mascot 吉祥物 苞苞 budi 星环 astra tamagotchi 电子宠物',
    quantum: 'quantum 量子',
    fundamental: 'fundamental science physics',
    nmr: 'nmr 核磁 核磁共振 mri 磁共振 spectroscopy 波谱 谱学 化学位移 chemical shift cosy noesy hsqc mas dnp 超极化 固体核磁 弛豫 nmrium 处理谱图 jcamp bruker fid 相位 积分 峰 解谱 逐步 讲解 walkthrough 结构解析 structure elucidation',
    spectra: 'spectra spectrum gallery 谱图 谱 光谱 波谱 分析方法 仪器分析 红外 ir ftir 拉曼 raman 紫外 uv vis 荧光 质谱 ms gcms gc-ms lcms lc-ms maldi esi 色谱 hplc gc 气相 液相 xrd 衍射 xps xrf 顺磁 epr 穆斯堡尔 热重 tga dsc 循环伏安 cv 阻抗 eis icp 原子吸收 圆二色 同位素 isotope massbank 解谱 冷冻电镜 cryo-em 电镜 sem tem eds 蛋白质核磁 hsqc cosy hmbc 测序 sanger 凝胶电泳 sds-page 氢氘交换 hdx 高分子 polymer 立构 光散射 mals 黏度 超速离心 auc 热迁移 dsf 练习 练习题 practice chmd11 解谱练习',
    macro: 'thermodynamics statistical mechanics fluid 热力学 统计力学 流体力学 熵 entropy navier stokes lattice boltzmann 格子 kac ising q2r 元胞自动机 phase transition 相变 critical 临界 临界指数 critical exponent renormalization renormalisation 重整化 重整化群 universality 普适性 landau monte carlo 蒙特卡罗 wolff kadanoff wilson cellular automaton landauer 黑洞 black hole',
    optics: 'optics 光学 光 light wave 波动 干涉 interference 衍射 diffraction 单缝 双缝 slit young 杨氏 光栅 grating 菲涅耳 fresnel 夫琅禾费 fraunhofer 艾里斑 airy 瑞利 rayleigh 布拉格 bragg x射线 xrd 偏振 polarization polarisation 布儒斯特 brewster jones 透镜 lens 像差 aberration 光纤 fiber 傅里叶光学 fourier 阿贝 abbe 相衬 phase contrast 全息 hologram 超分辨 super-resolution 惠更斯 huygens 迈克耳孙 michelson 相干 coherence 薄膜 thin film',
    quasi: 'quasiparticle quasiparticles 准粒子 元激发 elementary excitation 声子 phonon 晶格振动 lattice vibration 空穴 hole 有效质量 effective mass 费米液体 fermi liquid landau 重费米子 heavy fermion 磁振子 magnon 自旋波 spin wave 激子 exciton rydberg 极化子 polaron frohlich feynman 等离激元 plasmon 极化激元 polariton 库珀对 cooper pair bcs bogoliubov 超导 superconductivity 任意子 anyon majorana kitaev 分数量子霍尔 fractional quantum hall arpes 光电子能谱 debye 热容 heat capacity 热导率 thermal conductivity 中子散射 neutron scattering phonopy',
    group: 'group theory 群论 symmetry 对称 对称性 point group 点群 character table 特征标表 irreducible representation 不可约表示 irrep mulliken c2v d3h td oh schoenflies 熊夫利 flowchart 流程图 xyz 坐标 coordinates 判定点群 point group finder symmetrize 对称化 vibration 振动 ir raman 红外 拉曼 selection rule 选择定则 huckel 休克尔 ligand field 晶体场 配位场 jahn teller tanabe sugano space group 空间群 wallpaper 平面群 crystallographic 晶体学 lie group 李群 su(2) so(3) su(3) angular momentum 角动量 clebsch gordan wigner eckart bloch 能带 topological 拓扑 symmetry breaking 对称性破缺 goldstone higgs landau noether 诺特 equivariant 等变',
    dft: 'dft density functional theory 密度泛函 密度泛函理论 thomas fermi hohenberg kohn kohn sham 科恩 沈吕九 scf 自洽场 diis lda gga meta-gga pbe b3lyp scan r2scan lak rsx-r2scan sigma σ泛函 hybrid 杂化泛函 jacob ladder 雅各布阶梯 exchange correlation 交换关联 exc 数学史 转盘 history dial self-interaction 自相互作用 delocalization error 离域误差 band gap 带隙 derivative discontinuity dft+u hubbard dispersion 色散 d3 d4 vdw-df plane wave 平面波 pseudopotential 赝势 paw k-point k点 smearing birch murnaghan 状态方程 hse tddft casida 激发态 charge transfer 电荷转移 cam-b3lyp becke grid 格点 gmtkn55 dm21 cider skala dch-d4 rose o159 optimal transport 最优传输 lieb oxford',
    reaction: 'reaction kinetics 反应动力学 化学动力学 chemical kinetics transition state 过渡态 tst 过渡态理论 eyring 艾林 arrhenius 阿伦尼乌斯 活化能 activation energy barrier 势垒 potential energy surface 势能面 pes saddle point 鞍点 neb nudged elastic band 微动弹性带 irc 内禀反应坐标 rrkm unimolecular 单分子反应 lindemann falloff 下降曲线 tunneling tunnelling 隧穿 eckart wigner kie kinetic isotope effect 同位素效应 microkinetics 微观动力学 tof turnover frequency 转化频率 degree of rate control 速率控制度 volcano 火山图 sabatier energetic span 能量跨度 tdts tdi marcus hammond bep',
    em: 'electromagnetism 电磁学 电磁 maxwell 麦克斯韦 electrostatics 静电 laplace 拉普拉斯 poisson 泊松 multipole 多极 dipole 偶极 偶极矩 quadrupole 四极 dielectric 介电 介电常数 permittivity 极化率 polarizability clausius mossotti onsager kirkwood solvation 溶剂化 continuum 连续介质 born pcm cosmo smd debye 弛豫 relaxation cole microwave 微波 kramers kronig drude lorentz magnetism 磁 磁性 paramagnetism 顺磁 ferromagnetism 铁磁 hysteresis 磁滞 curie brillouin helmholtz 亥姆霍兹 radiation 辐射 rayleigh mie larmor dispersion 色散 london casimir aharonov bohm ewald madelung pme 可极化 polarizable fdtd',
    tensor: 'tensor network 张量网络 strong correlation 强关联 entanglement 纠缠 area law 面积律 schmidt 施密特 mps matrix product state 矩阵乘积态 dmrg density matrix renormalization group 密度矩阵重整化群 tebd tdvp mpo peps mera aklt haldane hubbard mott 莫特 casscf cas active space 活性空间 multireference 多参考 static correlation 静态关联 femoco nitrogenase 固氮酶 iron sulfur 铁硫簇 cr2 fiedler mutual information 互信息 itensor tenpy block2 quantum advantage 量子优越性 sycamore',
    photochem: 'photochemistry 光化学 photophysics 光物理 excited state 激发态 jablonski fluorescence 荧光 phosphorescence 磷光 intersystem crossing 系间窜越 franck condon kasha 卡莎 energy gap law 能隙律 forster fret 能量转移 dexter exciton 激子 j aggregate conical intersection 锥形交叉 landau zener marcus 倒置区 inverted region electron transfer 电子转移 tadf 延迟荧光 oled photoredox 光氧化还原 光催化 photocatalysis stern volmer rehm weller water splitting 分解水 rhodopsin 视紫红质 radical pair 自由基对 magnetoreception 磁感 transient absorption 瞬态吸收 pump probe 泵浦探测 femtochemistry 飞秒化学 polariton 极化激元',
    md: 'molecular dynamics 分子动力学 md simulation 模拟 verlet integrator 积分器 symplectic 辛 shadow hamiltonian thermostat 恒温器 nose hoover langevin berendsen csvr ensemble 系综 nvt npt force field 力场 amber charmm opls lennard jones ewald pme free energy 自由能 fep 自由能微扰 thermodynamic integration 热力学积分 bar mbar alchemical 炼金术 binding 结合自由能 umbrella sampling 伞形采样 wham pmf 平均力势 metadynamics 元动力学 well-tempered 回火 opes plumed enhanced sampling 增强采样 replica exchange 复制交换 jarzynski crooks 非平衡功 steered smd markov state model 马尔可夫态模型 msm tica vampnets implied timescale 隐含时间尺度 block averaging 分块 autocorrelation 自相关 gromacs openmm lammps boltzmann generator molstar mol*',
    catalyst: 'catalysis 催化 catalyst 催化剂 artificial 人工 supramolecular 超分子 cage 笼 capsule 胶囊 host guest 主客体 self-assembly 自组装 palladium 钯 confinement 限域 nanoreactor 纳米反应器 mof 金属有机框架 cof zeolite 沸石 metalloenzyme 金属酶 artificial metalloenzyme 人工金属酶 directed evolution 定向进化 de novo enzyme 设计酶 theozyme kemp elimination retro-aldol 逆醛缩 serine hydrolase 水解酶 organocatalysis 有机催化 proline 脯氨酸 macmillan list thiourea 硫脲 enantioselectivity 对映选择性 ee single atom 单原子 sac volcano 火山图 sabatier scaling relation 标度关系 overpotential 过电位 oer 析氧 nanozyme 纳米酶 peroxidase 过氧化物酶 turnover 转化数 ton tof michaelis menten 米氏 effective molarity 有效摩尔浓度 transition state 过渡态 eyring shap random forest 随机森林 structure activity 构效关系 nitroaldol henry 硝基羟醛',
    realms: 'physics map theory',
    dance: 'particle/dance particle-rust dance hive zao deepmd cyclohexane 环己烷 神经网络势 v0.14.0 rust wasm md 粒子 力场 分子动力学 轨迹 构象 石墨烯 graphene',
    particles: 'particle hive webgpu gpu simulation 粒子 模拟 力场 lennard jones morse tersoff verlet dbscan',
    vision: 'vision 愿景 essay manhattan 曼哈顿 roadmap 路线图 future',
    openmodels: 'meta uma omol25 deepmind alphafold microsoft mattergen nvidia 深势 mace 剑桥 cambridge 字节 腾讯 tencent 书生 intern sage 上海人工智能实验室 商汤 sensetime sensenova loop open models',
    industry: { primary: 'company companies industry 企业 公司 产业 startup 初创', secondary: 'meta merck emd lg cura schrodinger 薛定谔 orca gaussian xanadu periodic lila cuspai orbital 晶泰 深势 battery 电池 semiconductor 半导体' },
    scimodels: 'llm language model price 价格',
    aimath: 'ai math 数学 transformer attention 注意力 diffusion 扩散 flow matching 流匹配 score sde 强化学习 rl ppo grpo dpo lora muon adam fisher kl vae 最优传输 sinkhorn 双下降 保形 conformal 因果 等变 神经算子',
    nequip: 'nequip allegro mace e3nn 等变 equivariant 机器学习势 machine learning potential mlip 原子间势 interatomic potential 力场 force field 球谐 spherical harmonics 张量积 tensor product clebsch gordan 图神经网络 gnn 消息传递 message passing 分子动力学 md',
    chemml: 'chemistry machine learning 化学机器学习 ml 指纹 fingerprint ecfp tanimoto chemiscope 结构性质图 structure-property map smiles 高斯过程 gaussian process 贝叶斯优化 bayesian optimization 主动学习 active learning 生成模型 generative 自驱实验室 self-driving lab qsar 骨架划分 scaffold split 数据泄漏 leakage 校准 calibration',
    world: 'world model 世界模型 dreamer jepa v-jepa genie sora cosmos 视频生成 video generation 学出来的模拟器 learned simulator gns graphcast 天气 weather 想象 imagination 规划 planning mpc model-based reinforcement learning 强化学习 koopman dmd sindy 马尔可夫态模型 msm 自驱实验室 self-driving lab 代理模型 surrogate',
    protein: 'protein design 蛋白质设计 alphafold alphafold3 rosetta top7 proteinmpnn ligandmpnn rfdiffusion rfdiffusion2 bindcraft alphaproteo chai-2 pxdesign rfantibody esm esm3 esmfold esmgfp progen pinal evo2 boltz protenix 逆折叠 inverse folding 扩散 diffusion 结合蛋白 binder 抗体 antibody 酶设计 enzyme design 定向进化 directed evolution 协同进化 coevolution dca openai gpt-6 gpt-4b retro biosciences opencrispr 生物安全 biosecurity 合成筛查 synthesis screening',
    models: 'uma mace ani aimnet aimnet2 xtb gfn2 sella ts neb irc openmm 蛋白质 分子动力学 molstar mol* 轨迹 dbcata 合金 api compute 计算 过渡态 吸附 声子',
    lab: 'lab muse electrolyte',
    train: 'train finetune distill',
    agent: 'mcp agent chemdb',
    code: 'pyscf orca gaussian xtb nwchem cp2k qchem smiles 3d input 输入 坐标 quacc 流水线 phonopy phonon 声子 热化学 thermochemistry goodvibes rdkit cheminformatics 化学信息学 ir 红外 cclib',
    extract: 'extract extraction literature paper pdf figure scheme reaction scope table ocr chemeagle agent multi-agent smiles yield 抽取 提取 文献 论文 反应图 底物表 智能体 识别 molnextr ocsr 结构识别',
    workbench: { primary: 'workbench ester studio structure xyz cif poscar pdb mol sdf crystal surface slab supercell scan ts irc neb idpp conformer rmsd boltzmann molden orbital homo lumo cube esp hirshfeld fingerprint igm igmh iri nci raman uv tddft convergence slurm pbs batch job cip chirality 工作台 结构 晶体 表面 反应路径 过渡态 构象 轨道 静电势 弱相互作用 拉曼 紫外 批量 作业脚本 手性', secondary: 'materials chgnet mace-mp 计算材料实验室 材料' },
    paper: 'paper writing latex manuscript paperorchestra paper orchestra byok api key outline literature review citation bibtex overleaf arxiv peer review referee double blind abstract copilot research studio reproduction math modeling mcm cumcm 写论文 论文写作 投稿 审稿 文献综述 引用核对 摘要 选题 复现 数学建模 美赛 国赛',
    journals: 'journal submit 投稿',
    api: { primary: 'api json openapi', secondary: 'python' },
    download: 'desktop download windows mac app 下载',
  };

  // Per-sub-page keywords and concise bilingual descriptions for direct Ctrl+K indexing.
  const SUB_META = {
    'qchem/index.html#lab': {
      primary: 'calculator hf b3lyp hartree-fock pyscf 计算器 算能量 分子能量 几何优化 在线计算 不用安装 单点能 geometry optimization optimisation energy',
      dz: '在浏览器里用 HF 和 B3LYP 算小分子：能量、优化、红外和轨道，不用安装',
      de: 'HF and B3LYP for small molecules in the browser: energy, optimisation, IR and orbitals, nothing to install',
    },
    'workbench/index.html#materials': {
      primary: 'materials chgnet mace-mp crystal cif poscar mlip relax relaxation 晶体 弛豫 机器学习势 材料 计算材料',
      secondary: 'cell lattice structure 晶胞 晶格 结构',
      dz: '基于 CHGNet 与 MACE-MP 的晶体结构弛豫、CIF / POSCAR 载入与材料计算',
      de: 'Crystal relaxation and MLIP calculations with CHGNet and MACE-MP (CIF / POSCAR)',
    },
    'nmr/nmrium/index.html': {
      primary: 'nmrium fid jcamp bruker 相位 积分 谱图处理',
      dz: '浏览器内处理真实核磁谱图：FID、相位、积分、找峰与二维谱',
      de: 'Process real NMR spectra in the browser: FIDs, phasing, integrals, peak picking and 2D',
    },
    'nmr/walkthrough/index.html': {
      primary: 'walkthrough 解谱 逐步解谱 结构解析 structure elucidation',
      dz: '逐步放大信号与归属表的核磁解谱讲解，支持贴峰表生成',
      de: 'Step-by-step NMR structure elucidation with live signal zoom and assignment table',
    },
    'quasiparticles/phonons/index.html': {
      primary: 'phonon phonons 声子 晶格振动 dispersion 色散',
      dz: '九章声子专馆：晶格动力学、声子色散、热容与中子散射',
      de: 'Nine-chapter Phonon hall: lattice dynamics, dispersion, heat capacity and scattering',
    },
    'dft/history/index.html': {
      primary: 'exc history dial 数学史 转盘 exchange correlation',
      dz: '六语交互转盘：交换关联泛函百年数学史与代表作谱系',
      de: 'Six-language interactive dial tracing a century of exchange–correlation functionals',
    },
  };

  // Utility destinations indexed in Ctrl+K search without altering the five academic GROUPS.
  const UTILITY_ITEMS = [
    {
      id: 'updates',
      path: 'index.html?updates=1',
      zh: '最近更新',
      en: 'What’s New',
      dz: '新栏目和大功能，最新的在最前面',
      de: 'New sections and features, newest first',
      keywords: 'updates changelog release new features what is new whats new 更新 最近更新 新功能 新增 更新记录 新栏目',
    },
    {
      id: 'account',
      path: 'pro/account.html',
      zh: '我的账号',
      en: 'My Account',
      dz: '登录、云同步、API key、每周精选订阅与套餐管理',
      de: 'Sign in, cloud sync, API keys, Weekly Picks email and plan management',
      keywords: 'account login signin sign in sign-in log in auth email code vip sync api key billing 账号 账户 登录 登陆 退出 注册 会员 同步 账单 个人中心',
    },
    {
      id: 'pro',
      path: 'pro/index.html',
      zh: 'MolAstria Pro',
      en: 'MolAstria Pro',
      dz: 'Pro 支持者套餐、AI 托管额度、在线模型次数与课题组方案',
      de: 'Pro supporter plans, hosted AI allowance, online model runs and lab plans',
      keywords: 'pro pricing plan plans subscribe subscription supporter upgrade lab vip billing membership 订阅 会员 套餐 价格 付费 支持者 升级 课题组',
    },
  ];

  const pinIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4h6l-1 6 3 3H7l3-3-1-6Z"/><path d="M12 16v4.5"/></svg>';
  const GLYPH = {
    find: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5M8 10.5h5"/></svg>',
    learn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 6.5c3-1.5 5.8-1.5 8.5.5 2.7-2 5.5-2 8.5-.5v11c-3-1.5-5.8-1.5-8.5.5-2.7-2-5.5-2-8.5-.5Z"/><path d="M12 7v11"/></svg>',
    explore: '<svg viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="12" rx="9" ry="3.6"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.6" transform="rotate(120 12 12)"/><circle cx="12" cy="12" r="1.2"/></svg>',
    models: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="7" r="2"/><circle cx="18" cy="7" r="2"/><circle cx="12" cy="17" r="2"/><path d="M8 7h8M7 8.8l4 6.4M17 8.8l-4 6.4"/></svg>',
    make: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8.5 8-4 4 4 4M15.5 8l4 4-4 4M13.5 5l-3 14"/></svg>',
  };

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

  window.__MOLASTRIA_NAV_PANELS_INIT__ = function initNavPanels(ctx) {
    const {
      en, L, esc, link, GROUPS, GROUP_IDS, ITEMS, byId, name, TOOL_IDS, GORDER, TORDER,
      getPins, getCompact, setNavDragging,
      ordered, writeOrder, saveOrder, fit, currentId, isCurrentSub, readAccount, planOf, upUnseen, syncOn, addScript,
      pinA, lens, grid4, person,
      root, nav, pinBox, menuBtn, grpBox, toolBox, grpBtns, mega, jumpBtn, acctBtn, acctPop, dispBtn, phone,
      DISPLAY, desktopApp, homeScreenApp, store, display, effective, applyDisplay, setDisplay, step,
      DialogController,
    } = ctx;

    // ── Mega-menu DOM construction (lazy on first nav-panels load)
    const fresh = (x) => (x.fresh ? `<span class="cr-new">${L('新', 'New')}</span>` : '');
    const cell = (x) => `<div class="cr-cell" data-id="${x.id}"><a class="cr-item" href="${link(x.path)}" data-id="${x.id}"><span class="cr-item-t">${name(x)}${fresh(x)}</span><span class="cr-item-d">${en ? x.de : x.dz}</span></a>`
      + `<button type="button" class="cr-pin-t" data-pin="${x.id}" aria-pressed="false" aria-label="${L(`固定“${x.zh}”到顶栏`, `Pin ${x.en} to the header`)}" title="${L('固定到顶栏', 'Pin to the header')}">${pinIcon}</button>`
      + (x.subs.length ? `<div class="cr-subs">${x.subs.map(([zh, e, p]) => `<a href="${link(p)}" data-sub="${x.id}">${en ? e : zh}</a>`).join('')}</div>` : '') + '</div>';

    mega.innerHTML = `<div class="cr-mega-head"><label class="cr-find">${lens}<span class="cr-sr">${L('搜索栏目、章节、演示和工具', 'Search sections, chapters, demos and tools')}</span><input type="text" role="searchbox" inputmode="search" placeholder="${L('搜全站，比如“隧穿”“红外光谱怎么看”“SCF 不收敛”', 'Search everything, e.g. “tunnelling”, “read an IR spectrum”')}" autocomplete="off" spellcheck="false" enterkeyhint="go"></label><kbd class="cr-kbd">${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K</kbd><button type="button" class="cr-mega-x" aria-label="${L('关闭', 'Close')}">×</button></div>`
      + `<div class="cr-mega-pins" hidden><b>${L('常用', 'Pinned')}</b><span></span><button type="button" class="cr-pins-edit">${L('整理', 'Arrange')}</button></div>`
      + `<div class="cr-mega-body"><div class="cr-rail-wrap"><div class="cr-rail" role="tablist" aria-orientation="vertical" aria-label="${L('分组', 'Groups')}">${GROUPS.map((g) => `<button type="button" role="tab" id="cr-tab-${g.id}" data-rail="${g.id}" aria-selected="false" aria-controls="cr-panel-${g.id}" tabindex="-1"><i class="cr-glyph">${GLYPH[g.id]}</i><span><b>${en ? g.en : g.zh}</b><small>${L(...g.hint)}</small></span></button>`).join('')}</div></div>`
      + `<div class="cr-sections"><p class="cr-mega-status sr-only" role="status" aria-live="polite" aria-atomic="true"></p><p class="cr-none" hidden>${L('没有找到匹配的栏目，可直接搜索全站资源', 'No matching sections found — search site resources directly')}</p><div class="cr-ranked" hidden></div>${GROUPS.map((g) => `<section class="cr-sec" id="cr-panel-${g.id}" data-group="${g.id}" role="tabpanel" aria-labelledby="cr-tab-${g.id}"><h3 id="cr-sec-h-${g.id}"><i class="cr-glyph">${GLYPH[g.id]}</i>${en ? g.en : g.zh}<small>${L(...g.hint)}</small></h3><div class="cr-cells">${ITEMS.filter((x) => x.group === g.id).map(cell).join('')}</div></section>`).join('')}</div></div>`
      + `<div class="cr-mega-foot"><small>${L('点栏目旁边的图钉把它固定到顶栏；顶栏上的分组和按钮按住就能拖动换位；方向键选择，回车打开，Esc 关闭', 'Pin a section to the header with its pin; hold and drag the groups and buttons in the header to reorder them; arrows to move, Enter to open, Esc to close')}</small></div>`;

    const findIn = mega.querySelector('.cr-find input');
    const rankedBox = mega.querySelector('.cr-ranked');
    // 念给读屏软件听的那一行：停下来 0.4 秒再写进页面，不然每打一个字念一遍。别处读它时读到的是最新的
    const megaStatus = ((el) => {
      let say = '', wait = 0;
      return el && {
        get textContent() { return say; },
        set textContent(v) { say = v; clearTimeout(wait); wait = setTimeout(() => { el.textContent = say; }, 400); },
      };
    })(mega.querySelector('.cr-mega-status'));

    // ── Current-group pet marker inside the mega-menu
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
      const t = rb.querySelector('b');
      railPet.style.left = `${t.offsetLeft + t.offsetWidth + 4}px`;
      railPet.style.top = `${t.offsetTop + t.offsetHeight - 33}px`;
    }
    let garden = null;
    function openGarden() {
      closeMenu();
      if (!garden) {
        garden = (window.MolAstriaPetCore ? Promise.resolve() : addScript('pet/pet-core.js')).then(() => window.MolAstriaPetGarden || addScript('pet/pet-garden.js'));
        garden.catch(() => { garden = null; });
      }
      garden.then(() => window.MolAstriaPetGarden?.open(opener && document.contains(opener) ? opener : (getCompact() ? menuBtn : grpBtns.find((b) => b.hasAttribute('data-current')) || jumpBtn)), () => { location.href = link('pet/index.html'); });
    }
    addEventListener('storage', (e) => { if (e.key === 'molastria-pet' && !mega.hidden) paintPet(); });

    const markCurrentMega = () => {
      const id = currentId(), x = byId.get(id);
      mega.querySelectorAll('a[data-id]').forEach((a) => {
        const active = a.dataset.subPath ? isCurrentSub(a.dataset.subPath) : a.dataset.id === id;
        if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      });
      mega.querySelectorAll('[data-rail]').forEach((b) => b.toggleAttribute('data-current', !!x && x.group === b.dataset.rail));
      placePet();
    };
    const markPins = () => {
      const pins = getPins();
      mega.querySelectorAll('.cr-pin-t').forEach((b) => { const on = pins.includes(b.dataset.pin); b.setAttribute('aria-pressed', String(on)); b.title = on ? L('从顶栏取下', 'Unpin from the header') : L('固定到顶栏', 'Pin to the header'); });
      const box = mega.querySelector('.cr-mega-pins');
      box.hidden = !pins.length;
      box.querySelector('span').innerHTML = pins.map((id) => pinA(byId.get(id))).join('');
    };

    // ── Mega-menu controller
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
      grpBtns.forEach((b) => b.setAttribute('aria-expanded', String(!mega.hidden && !getCompact() && b.dataset.group === g)));
    };
    function place() {
      const z = parseFloat(root.style.zoom) || 1, r = nav.getBoundingClientRect();
      mega.style.maxHeight = `${Math.max(240, Math.floor((innerHeight - r.bottom) / z) - (phone.matches ? 0 : 16))}px`;
    }
    const isOpen = () => !mega.hidden;
    const megaDlg = DialogController.create({
      getPanel: () => mega,
      isOpen,
      onClose: (focusBack) => closeMenu(focusBack),
      modal: true,
      dismissOnOutsideClick: true,
      contains: (t) => nav.contains(t),
    });
    function openMenu(g, opts = {}) {
      if (DialogController.hasActiveModal(megaDlg)) return;
      closeAcct();
      const compact = getCompact();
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

    mega.querySelectorAll('[data-rail]').forEach((b) => {
      b.addEventListener('click', () => showGroup(b.dataset.rail));
      b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') showGroup(b.dataset.rail); });
    });
    mega.querySelector('.cr-mega-x').addEventListener('click', () => closeMenu(true));
    mega.addEventListener('click', (e) => {
      const t = e.target.closest('.cr-pin-t');
      if (t) {
        e.preventDefault();
        const id = t.dataset.pin, pins = getPins();
        saveOrder(pins.includes(id) ? pins.filter((x) => x !== id) : [...pins, id]);
        return;
      }
      if (e.target.closest('.cr-pins-edit')) { const backTo = opener || (getCompact() ? menuBtn : grpBtns[0]); closeMenu(); arrange.open(null, backTo); return; }
      if (e.target.closest('a[href]')) closeMenu();
    });

    // ── Search: tiered relevance scoring (SEARCH_INDEX built lazily on first search)
    const norm = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim();
    const groupLabel = new Map(GROUPS.map((g) => [g.id, en ? g.en : g.zh]));
    const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const isLatin = (term) => !!term && /[a-z0-9]/i.test(term);
    const wordRe = (term) => (isLatin(term) ? new RegExp(`(?:^|[^a-z0-9])${escRe(term)}(?=$|[^a-z0-9])`) : null);
    const prefixRe = (term) => (isLatin(term) ? new RegExp(`(?:^|[^a-z0-9])${escRe(term)}`) : null);
    const hasWord = (text, term, re) => {
      if (!text || !term) return false;
      return re ? re.test(text) : text.includes(term);
    };
    const hasPrefix = (text, term, pRe) => {
      if (!text || !term) return false;
      return pRe ? pRe.test(text) : text.includes(term);
    };
    const splitKw = (entry) => {
      const primary = norm(typeof entry === 'string' ? entry : (entry?.primary || ''));
      const secondary = norm(typeof entry === 'object' && entry ? (entry.secondary || '') : '');
      return {
        primary,
        primaryTokens: primary ? primary.split(' ') : [],
        secondary,
        secondaryTokens: secondary ? secondary.split(' ') : [],
      };
    };
    const defaultGroupRank = new Map(GROUP_IDS.map((id, i) => [id, i]));
    let searchIndex = null;
    const getSearchIndex = () => {
      if (!searchIndex) {
        searchIndex = [];
        // Build index in default catalog order (GROUP_IDS) so tie-breaking is invariant to user header reordering.
        const defaultItems = [...ITEMS].sort((a, b) => (defaultGroupRank.get(a.group) ?? 99) - (defaultGroupRank.get(b.group) ?? 99));
        for (const x of defaultItems) {
          const id = norm(x.id);
          const title = norm(en ? x.en : x.zh);
          const altTitle = norm(en ? x.zh : x.en);
          const subs = x.subs.map(([sz, se]) => ({ main: norm(en ? se : sz), alt: norm(en ? sz : se) }));
          const kw = splitKw(KEYWORDS[x.id]);
          const desc = norm(en ? x.de : x.dz);
          const altDesc = norm(en ? x.dz : x.de);
          const hay = [id, title, altTitle, desc, altDesc, kw.primary, kw.secondary, ...subs.flatMap((s) => [s.main, s.alt])].filter(Boolean).join(' ');
          searchIndex.push({
            kind: 'section',
            x,
            catalogIdx: searchIndex.length,
            id,
            title,
            altTitle,
            subs,
            primaryKw: kw.primary,
            primaryKwTokens: kw.primaryTokens,
            secondaryKw: kw.secondary,
            secondaryKwTokens: kw.secondaryTokens,
            desc,
            altDesc,
            hay,
          });
          for (const [sz, se, sp] of x.subs) {
            const subTitle = norm(en ? se : sz);
            const subAltTitle = norm(en ? sz : se);
            const meta = SUB_META[sp];
            const subKw = splitKw(meta);
            const subDz = meta?.dz || '';
            const subDe = meta?.de || '';
            const subDesc = norm(en ? subDe : subDz);
            const subAltDesc = norm(en ? subDz : subDe);
            const subHay = [subTitle, subAltTitle, id, title, altTitle, subKw.primary, subKw.secondary, subDesc, subAltDesc].filter(Boolean).join(' ');
            searchIndex.push({
              kind: 'sub',
              x: { id: x.id, parentId: x.id, parentZh: x.zh, parentEn: x.en, path: sp, zh: sz, en: se, dz: subDz, de: subDe, group: x.group },
              catalogIdx: searchIndex.length,
              id: '',
              parentId: id,
              parentTitle: title,
              parentAltTitle: altTitle,
              title: subTitle,
              altTitle: subAltTitle,
              subs: [],
              primaryKw: subKw.primary,
              primaryKwTokens: subKw.primaryTokens,
              secondaryKw: subKw.secondary,
              secondaryKwTokens: subKw.secondaryTokens,
              desc: subDesc,
              altDesc: subAltDesc,
              hay: subHay,
            });
          }
        }
        for (const u of UTILITY_ITEMS) {
          const id = norm(u.id);
          const title = norm(en ? u.en : u.zh);
          const altTitle = norm(en ? u.zh : u.en);
          const kw = splitKw(u.keywords);
          const desc = norm(en ? u.de : u.dz);
          const altDesc = norm(en ? u.dz : u.de);
          const hay = [id, title, altTitle, desc, altDesc, kw.primary, kw.secondary].filter(Boolean).join(' ');
          searchIndex.push({
            kind: 'utility',
            x: { id: u.id, path: u.path, zh: u.zh, en: u.en, dz: u.dz, de: u.de, fresh: 0, group: '' },
            catalogIdx: searchIndex.length,
            id,
            title,
            altTitle,
            subs: [],
            primaryKw: kw.primary,
            primaryKwTokens: kw.primaryTokens,
            secondaryKw: kw.secondary,
            secondaryKwTokens: kw.secondaryTokens,
            desc,
            altDesc,
            hay,
          });
        }
      }
      return searchIndex;
    };
    function scoreItem(rec, q, words, qRe, wordRes, qPRe, wordPRes) {
      if (!words.every((w, i) => hasPrefix(rec.hay, w, wordPRes[i]))) return { score: 0, tier: 0 };
      let tier = 0;
      // Whole-query tier scoring (higher tier = stronger match specificity)
      if ((rec.id && rec.id === q) || rec.title === q) tier = 1000;
      else if (rec.altTitle === q) tier = 900;
      else if (rec.title.startsWith(q)) tier = hasWord(rec.title, q, qRe) ? 700 : 600;
      else if (rec.id && rec.id.startsWith(q)) tier = 600;
      else if (rec.altTitle.startsWith(q)) tier = hasWord(rec.altTitle, q, qRe) ? 550 : 500;
      else if (hasWord(rec.title, q, qRe)) tier = 450;
      else if (hasPrefix(rec.title, q, qPRe)) tier = 350;
      else if (hasWord(rec.altTitle, q, qRe)) tier = 320;
      else if (hasPrefix(rec.altTitle, q, qPRe)) tier = 250;
      else if (rec.subs.some((u) => u.main === q || u.alt === q || u.main.startsWith(q) || u.alt.startsWith(q))) tier = 220;
      else if (rec.kind === 'sub' && (rec.parentId === q || rec.parentTitle === q || rec.parentAltTitle === q)) tier = 200;
      else if (rec.subs.some((u) => hasPrefix(u.main, q, qPRe) || hasPrefix(u.alt, q, qPRe))) tier = 180;
      else if (rec.primaryKwTokens.includes(q) || hasWord(rec.primaryKw, q, qRe)) tier = 160;
      else if (rec.kind === 'sub' && (rec.parentTitle.startsWith(q) || rec.parentAltTitle.startsWith(q) || rec.parentId.startsWith(q))) tier = 130;
      else if (hasPrefix(rec.primaryKw, q, qPRe)) tier = 110;
      else if (rec.secondaryKwTokens.includes(q) || hasWord(rec.secondaryKw, q, qRe)) tier = 95;
      else if (rec.kind === 'sub' && (hasPrefix(rec.parentTitle, q, qPRe) || hasPrefix(rec.parentAltTitle, q, qPRe))) tier = 80;
      else if (hasPrefix(rec.secondaryKw, q, qPRe)) tier = 65;
      else if (hasWord(rec.desc, q, qRe) || hasWord(rec.altDesc, q, qRe)) tier = 45;
      else if (hasPrefix(rec.desc, q, qPRe) || hasPrefix(rec.altDesc, q, qPRe)) tier = 20;
      let s = tier;
      // Per-word scoring for multi-word and partial matches
      for (let i = 0; i < words.length; i++) {
        const w = words[i], wRe = wordRes[i], wPRe = wordPRes[i];
        if (rec.id && rec.id === w) s += 120;
        if (hasWord(rec.title, w, wRe)) s += 100;
        else if (rec.title.startsWith(w)) s += 80;
        else if (hasPrefix(rec.title, w, wPRe)) s += 60;
        if (hasWord(rec.altTitle, w, wRe)) s += 85;
        else if (hasPrefix(rec.altTitle, w, wPRe)) s += 50;
        if (rec.subs.some((u) => hasPrefix(u.main, w, wPRe) || hasPrefix(u.alt, w, wPRe))) s += 45;
        if (rec.kind === 'sub') {
          if (rec.parentId === w || hasWord(rec.parentTitle, w, wRe) || hasWord(rec.parentAltTitle, w, wRe)) s += 40;
          else if (hasPrefix(rec.parentTitle, w, wPRe) || hasPrefix(rec.parentAltTitle, w, wPRe)) s += 20;
        }
        if (rec.primaryKwTokens.includes(w) || hasWord(rec.primaryKw, w, wRe)) s += 35;
        else if (hasPrefix(rec.primaryKw, w, wPRe)) s += 18;
        else if (rec.secondaryKwTokens.includes(w) || hasWord(rec.secondaryKw, w, wRe)) s += 15;
        else if (hasPrefix(rec.secondaryKw, w, wPRe)) s += 8;
        if (hasPrefix(rec.desc, w, wPRe)) s += 6;
        else if (hasPrefix(rec.altDesc, w, wPRe)) s += 3;
      }
      return { score: s, tier };
    }
    const setHit = (target) => {
      mega.querySelectorAll('.cr-item.cr-hit').forEach((a) => a.classList.remove('cr-hit'));
      if (target) target.classList.add('cr-hit');
    };
    const rankRow = (rec, isTop, curId) => {
      const x = rec.x;
      if (rec.kind === 'sub') {
        const parentName = en ? x.parentEn : x.parentZh;
        const subDesc = (en ? x.de : x.dz) || (en ? `Sub-page of ${parentName}` : `${parentName} · 子页面`);
        return `<div class="cr-cell cr-rank-cell cr-rank-sub" data-id="${x.parentId}" data-sub="${x.parentId}"><a class="cr-item${isTop ? ' cr-hit' : ''}" href="${link(x.path)}" data-id="${x.parentId}" data-sub="${x.parentId}" data-sub-path="${esc(x.path)}"${isCurrentSub(x.path) ? ' aria-current="page"' : ''}><span class="cr-rank-main"><span class="cr-item-t"><span class="cr-rank-name">${esc(name(x))}</span><span class="cr-parent-tag">${esc(parentName)}</span><span class="cr-grp-tag">${groupLabel.get(x.group) || ''}</span></span><span class="cr-item-d">${esc(subDesc)}</span></span><kbd class="cr-enter-hint" aria-hidden="true">Enter ↵</kbd></a></div>`;
      }
      const tag = rec.kind === 'utility' ? L('账号', 'Account') : (groupLabel.get(x.group) || '');
      const active = rec.kind === 'utility' ? isCurrentSub(x.path) : x.id === curId;
      return `<div class="cr-cell cr-rank-cell" data-id="${x.id}"><a class="cr-item${isTop ? ' cr-hit' : ''}" href="${link(x.path)}" data-id="${x.id}"${active ? ' aria-current="page"' : ''}><span class="cr-rank-main"><span class="cr-item-t"><span class="cr-rank-name">${name(x)}</span>${fresh(x)}${tag ? `<span class="cr-grp-tag">${tag}</span>` : ''}</span><span class="cr-item-d">${en ? x.de : x.dz}</span></span><kbd class="cr-enter-hint" aria-hidden="true">Enter ↵</kbd></a></div>`;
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
    // ── Inside the sections: chapters, demos, methods, stories and tools (search/site-search.js + the generated index).
    // Loaded on the first typed character; the section matches above never wait for it.
    let deep = null, deepPromise = null, deepQ = '', pages = null, deepTimer = 0;
    const DEEP_DEBOUNCE_MS = 150;
    let turn = 0, molecule = ''; // turn：第几次输入，晚到的回答只认最后一次；molecule：输入的是哪个分子（askMolecule）
    const moleculeText = () => molecule && `${L('分子', 'Molecule')}${en ? ': ' : '：'}${molecule}`;
    const loadDeep = () => {
      deepPromise ||= Promise.all([
        window.MOLASTRIA_SITE_SEARCH || addScript('search/site-search.js'),
        window.MOLASTRIA_SITE_INDEX || addScript(`search/site-index-${en ? 'en' : 'zh'}.js`),
        window.MolAstriaTerms || addScript('search-terms.js'),
        window.MOLASTRIA_PEAKS || addScript('spectra/sp-peaks.js').catch(() => {}), // 写一个峰位（1715）给候选基团；没载到就少这一条
      ]).then(() => { deep = window.MOLASTRIA_SITE_SEARCH.prepare(window.MOLASTRIA_SITE_INDEX); return deep; }).catch((e) => { deepPromise = null; throw e; });
      return deepPromise;
    };
    const deepRow = (r, isTop) => `<div class="cr-cell cr-rank-cell cr-deep-cell"><a class="cr-item${isTop ? ' cr-hit' : ''}" href="${esc(link(r.href))}" data-deep="${r.kind}"${isCurrentSub(r.href) ? ' aria-current="page"' : ''}><span class="cr-kind-tag" data-k="${r.kind}">${esc(r.kindName)}</span><span class="cr-rank-main"><span class="cr-item-t"><span class="cr-rank-name">${esc(r.title)}</span><span class="cr-parent-tag">${esc(r.sectionName)}</span></span>${r.why || r.sum ? `<span class="cr-item-d">${r.why ? `<b>${esc(r.why)}</b>${r.sum ? ' · ' : ''}` : ''}${esc(r.sum)}</span>` : ''}</span><kbd class="cr-enter-hint" aria-hidden="true">Enter ↵</kbd></a></div>`;
    function renderGuess(slot, guess) {
      slot.hidden = !guess;
      slot.innerHTML = guess ? `<p class="cr-guess">${L('是不是想找', 'Did you mean')} <button type="button" data-guess="${esc(guess)}">${esc(guess)}</button>${L('？', '?')}</p>` : '';
      if (megaStatus && guess) megaStatus.textContent = L(`没有找到，是不是想找 ${guess}？`, `Nothing found. Did you mean ${guess}?`);
    }
    /** Fill the slot under the section matches. sectionHits: how many sections matched, so the first deep row can take the Enter key when none did.
        question：什么都没找到的一整句问话（“激子和极化子有什么不同”），拆成认得的词再找。栏目不算在内：问的几样东西常常只有一个栏目名下全都有，
        留着它就等于找到了，下面却一章也列不出来。 */
    function paintDeep(rawQ, sectionHits, question = false, allowSuggest = false) {
      const slot = rankedBox.querySelector('.cr-deep');
      if (!slot || !deep) return null;
      const S = window.MOLASTRIA_SITE_SEARCH, o = { lang: en ? 'en' : 'zh', terms: window.MolAstriaTerms };
      const kinds = Object.keys(S.KIND).filter((k) => k !== 'section');
      if (question) pages ||= { ...deep, items: deep.items.filter((x) => x.kind !== 'section') };
      const list = S.search(question ? pages : deep, rawQ, { ...o, kinds, limit: 8, loose: question });
      const guess = !allowSuggest || list.length || sectionHits || molecule ? '' : S.suggest(deep, rawQ, o);
      slot.hidden = !list.length && !guess;
      if (guess) {
        renderGuess(slot, guess);
        return list;
      }
      if (list.length) {
        const takeEnter = !sectionHits && !molecule;
        if (takeEnter) { setHit(null); noneEl.hidden = true; }
        slot.innerHTML = `<div class="cr-rank-count">${L(`站内的章节、演示和工具 · ${list.total} 条`, `Chapters, demos and tools · ${list.total}`)}</div><div class="cr-rank-list">${list.map((r, i) => deepRow(r, takeEnter && i === 0)).join('')}</div>`;
      } else slot.innerHTML = '';
      if (megaStatus) {
        const secText = sectionHits ? (en ? `${sectionHits} matching ${sectionHits === 1 ? 'section' : 'sections'}` : `${sectionHits} 个栏目`) : '';
        const deepText = list.length ? (en ? `${list.total} chapters, demos and tools` : `${list.total} 条章节、演示和工具`) : '';
        megaStatus.textContent = [moleculeText(), secText, deepText].filter(Boolean).join(en ? ', ' : '，') || noneEl.textContent;
      }
      return list;
    }
    function paintSuggest(rawQ, sectionHits) {
      const slot = rankedBox.querySelector('.cr-deep');
      if (!slot || !deep || sectionHits || molecule) return;
      const S = window.MOLASTRIA_SITE_SEARCH, o = { lang: en ? 'en' : 'zh', terms: window.MolAstriaTerms };
      const guess = S.suggest(deep, rawQ, o);
      if (guess) renderGuess(slot, guess);
    }
    const askDeep = (rawQ, sectionHits, mine) => {
      deepQ = rawQ;
      if (deep) return Promise.resolve(paintDeep(rawQ, sectionHits, false, false));
      return loadDeep().then(() => {
        if (mine !== turn || deepQ !== rawQ || findIn.value.trim() !== rawQ) return null;
        return paintDeep(rawQ, sectionHits, false, false);
      }).catch(() => null); /* offline without the index: section search still works */
    };
    /** 输入的是一个分子（SMILES、InChI、CAS 号，或者名单里有的名字）：最上面一行直接打开它，回车也归它。认法和首页搜索一样
        （websearch/web-core.js 加 molecule/ 的名单），不联网；HF、LDA 这种也是方法名的不抢。
        不是分子、别处也什么都没找到的，当成一整句问话再找一遍；分子的名字不拆开找，免得从药名里拆出“氨基”。 */
    const files = {}, need = (name, path) => window[name] || (files[path] ||= addScript(path).catch((e) => { delete files[path]; throw e; }));
    async function identify(q) {
      await need('MolAstriaWeb', 'websearch/web-core.js');
      const W = window.MolAstriaWeb, shape = W.structure(q);
      if (shape && shape.kind !== 'cas') return [shape];
      await Promise.all([need('MolAstriaExtract', 'extract/extract-core.js'), need('MolAstriaCommonNames', 'molecule/common-names.js'), need('MolAstriaMolecule', 'molecule/molecule-core.js')]);
      return [shape, await W.lookup(q, window.MolAstriaMolecule)];
    }
    /** C9H8O4 的数字写成下标，O4S-2 的电荷写成上标（首页结果里的写法）。 */
    const formula = (f) => f.replace(/^(.*?)(?:([+-])(\d*))?$/, (_, body, sign, n) => esc(body).replace(/\d+/g, '<sub>$&</sub>') + (sign ? `<sup>${n}${sign === '+' ? '+' : '−'}</sup>` : ''));
    async function askMolecule(rawQ, sectionHits, mine, deepDone) {
      const [shape, found] = await identify(rawQ).catch(() => []); // 名单没载入：没有这一行，别的照常
      const pass1 = shape ? null : await deepDone.catch(() => null); // 站内有没有以这个词为题的页面，复用首轮扫描的 top
      if (mine !== turn) return;
      const best = !shape ? (pass1?.top ?? null) : null;
      const m = window.MolAstriaWeb?.molecule(rawQ, { shape, found, top: best?.hit === 'title' ? best.score : 0 });
      const some = sectionHits || !!rankedBox.querySelector('.cr-deep .cr-item');
      if (!m?.first) {
        if (!some && !shape) {
          if (found?.source !== 'list') paintDeep(rawQ, 0, true, true);
          else paintSuggest(rawQ, 0);
        }
        return;
      }
      molecule = (en ? m.name.replace(/^[a-z]{4,}(?![a-z-])/, (w) => w[0].toUpperCase() + w.slice(1)) : m.zh || m.name) || rawQ;
      rankedBox.insertAdjacentHTML('afterbegin', `<div class="cr-rank-list cr-mol"><div class="cr-cell cr-rank-cell"><a class="cr-item" href="${esc(link(window.MolAstriaWeb.here(m.q)))}" data-deep="molecule"><span class="cr-kind-tag" data-k="tool">${L('分子', 'Molecule')}</span><span class="cr-rank-main"><span class="cr-item-t"><span class="cr-rank-name">${esc(molecule)}</span>${m.formula ? `<span class="cr-parent-tag"><span>${formula(m.formula)}</span></span>` : ''}</span><span class="cr-item-d">${m.pick ? L('它指好几种分子，打开后选一个', 'This covers several molecules: open it and pick one') : L('打开这个分子：结构、三维形状、光谱，和接下来能算什么', 'Open this molecule: structure, 3D shape, spectra and what to compute next')}</span></span><kbd class="cr-enter-hint" aria-hidden="true">Enter ↵</kbd></a></div></div>`);
      if (!rankedBox.contains(document.activeElement)) setHit(rankedBox.querySelector('.cr-mol .cr-item'));
      noneEl.hidden = true;
      const guess = rankedBox.querySelector('.cr-guess');
      if (guess) guess.parentElement.hidden = true;
      if (megaStatus) megaStatus.textContent = [moleculeText(), some && megaStatus.textContent].filter(Boolean).join(en ? ', ' : '，');
    }
    const scheduleDeep = (rawQ, sectionHits, mine, immediate) => {
      const run = () => {
        deepTimer = 0;
        if (mine !== turn || findIn.value.trim() !== rawQ) return;
        const deepDone = askDeep(rawQ, sectionHits, mine);
        askMolecule(rawQ, sectionHits, mine, deepDone);
      };
      if (immediate) run();
      else deepTimer = setTimeout(run, DEEP_DEBOUNCE_MS);
    };
    const secEls = [...mega.querySelectorAll('.cr-sec')];
    const secCellEls = [...mega.querySelectorAll('.cr-sec .cr-cell')];
    const noneEl = mega.querySelector('.cr-none');
    let wasSearching = false;
    function filter(immediate = false) {
      clearTimeout(deepTimer);
      deepTimer = 0;
      const rawQ = findIn.value.trim();
      turn++;
      molecule = '';
      const q = norm(rawQ), words = q ? q.split(' ') : [];
      const searching = words.length > 0;
      mega.classList.toggle('cr-all', getCompact() || searching);
      mega.classList.toggle('cr-searching', searching);
      if (searching !== wasSearching) syncPanelRoles();
      if (!searching) {
        rankedBox.hidden = true;
        rankedBox.innerHTML = '';
        if (wasSearching) {
          secEls.forEach((s) => { s.hidden = false; });
          secCellEls.forEach((c) => { c.hidden = false; });
        }
        noneEl.hidden = true;
        if (megaStatus) megaStatus.textContent = '';
        setHit(null);
        wasSearching = false;
        return;
      }
      const qRe = wordRe(q);
      const wordRes = words.map(wordRe);
      const qPRe = prefixRe(q);
      const wordPRes = words.map(prefixRe);
      const hits = [];
      for (const rec of getSearchIndex()) {
        const { score, tier } = scoreItem(rec, q, words, qRe, wordRes, qPRe, wordPRes);
        if (score > 0) hits.push({ rec, score, tier });
      }
      hits.sort((a, b) => b.score - a.score || b.tier - a.tier || a.rec.catalogIdx - b.rec.catalogIdx);
      if (!wasSearching) {
        secEls.forEach((s) => { s.hidden = true; });
        secCellEls.forEach((c) => { c.hidden = true; });
      }
      wasSearching = true;
      noneEl.hidden = hits.length > 0;
      if (!hits.length) {
        if (megaStatus) megaStatus.textContent = noneEl.textContent;
        rankedBox.innerHTML = `<div class="cr-deep" hidden></div>${handoffRows(rawQ, true)}`;
        rankedBox.hidden = false;
        scheduleDeep(rawQ, 0, turn, immediate);
        return;
      }
      const curId = currentId();
      const countText = en ? `${hits.length} matching ${hits.length === 1 ? 'section' : 'sections'}` : `${hits.length} 个匹配的栏目`;
      if (megaStatus) megaStatus.textContent = countText;
      // A broad word matches dozens of sections: show the best few so the chapters under them stay in view.
      const FEW = phone.matches ? 2 : 4, more = hits.length - FEW;
      rankedBox.innerHTML = `<div class="cr-rank-count">${countText}</div><div class="cr-rank-list" id="cr-rank-secs">${hits.map((h, i) => rankRow(h.rec, i === 0, curId).replace('<div class="cr-cell', `<div${more > 1 && i >= FEW ? ' hidden' : ''} class="cr-cell`)).join('')}</div>`
        + (more > 1 ? `<button type="button" class="cr-more-secs" aria-expanded="false" aria-controls="cr-rank-secs">${L(`再显示 ${more} 个栏目`, `Show ${more} more sections`)}</button>` : '')
        + `<div class="cr-deep" hidden></div>${handoffRows(rawQ, false)}`;
      rankedBox.hidden = false;
      scheduleDeep(rawQ, hits.length, turn, immediate);
    }
    rankedBox.addEventListener('click', (e) => {
      const g = e.target.closest('[data-guess]');
      if (g) { findIn.value = g.dataset.guess; filter(true); findIn.focus(); return; }
      const m = e.target.closest('.cr-more-secs');
      if (m) { const first = rankedBox.querySelector('#cr-rank-secs > [hidden] .cr-item'); rankedBox.querySelectorAll('#cr-rank-secs > [hidden]').forEach((x) => { x.hidden = false; }); m.remove(); first?.focus(); }
    });
    findIn.addEventListener('input', () => filter(false));
    // 一大段文字（多半是程序的输出）不拿去搜：给一行进计算诊所，它只在浏览器里读（首页的两个搜索框同样处理，见 app.js）
    findIn.addEventListener('paste', (e) => {
      const text = e.clipboardData?.getData('text/plain') || '';
      if (text.length < 200 || text.split('\n', 4).length < 4) return;
      e.preventDefault();
      findIn.value = ''; filter();
      rankedBox.innerHTML = `<p class="cr-guess">${L('贴进来的是一大段文字，没有拿去搜索。如果是程序的输出，计算诊所可以看哪里出了错，只在你的浏览器里读。', 'You pasted several lines of text, so nothing was searched. If they come from a program, the clinic reads them in your browser only.')} <a class="cr-paste" href="${esc(link('clinic/index.html'))}">${L('打开计算诊所', 'Open the Calculation Clinic')}</a></p>`;
      rankedBox.hidden = false;
      rankedBox.querySelector('a').addEventListener('click', () => { try { sessionStorage.setItem('molastria-clinic-paste', JSON.stringify({ at: Date.now(), text })); } catch { /* 太长存不下：到诊所再贴一次 */ } }); // 点了才存，诊所读一次就删
      rankedBox.querySelector('a').focus();
      if (megaStatus) megaStatus.textContent = rankedBox.textContent;
    });
    rankedBox.addEventListener('focusin', (e) => {
      const a = e.target.closest('.cr-item');
      if (a) setHit(a);
    });
    const visibleLinks = () => (mega.classList.contains('cr-searching')
      ? [...rankedBox.querySelectorAll('.cr-item')].filter((a) => !a.closest('[hidden]'))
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

    // ── Arranging header pinned links, navigation groups, and utility tools (FLIP modal)
    const arrange = (() => {
      const t = L;
      const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches || root.dataset.motion === 'off';
      const groupById = new Map(GROUPS.map((g) => [g.id, g]));
      const TOOL_LABELS = {
        jump: { zh: '搜索栏目', en: 'Search sections' },
        acct: { zh: '账号', en: 'Account' },
        lang: { zh: '语言', en: 'Language' },
        disp: { zh: '显示设置', en: 'Display' },
        bg: { zh: '背景', en: 'Background' },
        theme: { zh: '主题', en: 'Theme' },
        ai: { zh: 'AI 助手', en: 'AI assistant' },
      };
      let layer = null, glass = null, grid = null, groupList = null, toolList = null, pool = null, live = null, pinCount = null, drag = null, openState = false, hideTimer = 0;
      const arrDlg = DialogController.create({
        getPanel: () => layer,
        isOpen: () => openState,
        onClose: () => close(),
        modal: true,
      });
      const listOrder = (list, key) => [...list.children].map((el) => el.dataset[key]);
      const order = () => listOrder(grid, 'id');
      const flip = (list, mutate) => {
        const before = new Map([...list.children].map((el) => [el, el.getBoundingClientRect()]));
        mutate();
        if (reduced()) return;
        for (const el of list.children) {
          const a = before.get(el); if (!a) continue;
          const b = el.getBoundingClientRect(), k = el.offsetWidth ? b.width / el.offsetWidth || 1 : 1;
          const dx = (a.left - b.left) / k, dy = (a.top - b.top) / k;
          if (Math.abs(dx) + Math.abs(dy) < 0.5) continue;
          el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: 280, easing: 'cubic-bezier(.2,.8,.2,1)' });
        }
      };
      const sayPos = (label, n, total) => {
        live.textContent = t(`${label.zh}：第 ${n} 位，共 ${total} 个`, `${label.en}: position ${n} of ${total}`);
      };
      const say = (id) => {
        const ids = order(), n = ids.indexOf(id) + 1;
        sayPos(byId.get(id), n, ids.length);
      };
      const makeMoveBtns = (label) => {
        const prev = document.createElement('button');
        prev.type = 'button';
        prev.className = 'cr-arr-mv';
        prev.dataset.move = '-1';
        prev.setAttribute('aria-label', t(`将${label.zh}前移一位`, `Move ${label.en} earlier`));
        prev.innerHTML = '<span aria-hidden="true">←</span>';
        const next = document.createElement('button');
        next.type = 'button';
        next.className = 'cr-arr-mv';
        next.dataset.move = '1';
        next.setAttribute('aria-label', t(`将${label.zh}后移一位`, `Move ${label.en} later`));
        next.innerHTML = '<span aria-hidden="true">→</span>';
        return [prev, next];
      };
      const tile = (id, current) => {
        const sec = byId.get(id);
        const item = document.createElement('div');
        item.className = 'cr-arr-item';
        item.dataset.id = id;
        item.setAttribute('role', 'listitem');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cr-arr-tile';
        b.dataset.id = id;
        b.textContent = name(sec);
        b.setAttribute('aria-label', t(`${sec.zh}（按 Delete 取下）`, `${sec.en} (Delete to unpin)`));
        if (id === current) b.setAttribute('aria-current', 'page');
        const [prev, next] = makeMoveBtns(sec);
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'cr-arr-x';
        x.setAttribute('aria-label', t(`取下${sec.zh}`, `Unpin ${sec.en}`));
        x.innerHTML = '<span aria-hidden="true">×</span>';
        item.append(b, prev, next, x);
        return item;
      };
      const orderTile = (key, id, label) => {
        const item = document.createElement('div');
        item.className = 'cr-arr-item';
        item.dataset[key] = id;
        item.setAttribute('role', 'listitem');
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cr-arr-tile';
        b.dataset[key] = id;
        b.textContent = t(label.zh, label.en);
        b.setAttribute('aria-label', t(`${label.zh}（用方向键调序）`, `${label.en} (Use arrow keys to reorder)`));
        const [prev, next] = makeMoveBtns(label);
        item.append(b, prev, next);
        return item;
      };
      const buildPool = () => {
        const pins = getPins();
        pool.innerHTML = GROUPS.map((g) => `<div class="cr-arr-group"><b>${en ? g.en : g.zh}</b>${g.items.map(([id]) => `<button type="button" class="cr-arr-chip" data-add="${id}" aria-pressed="${pins.includes(id)}">${name(byId.get(id))}</button>`).join('')}</div>`).join('');
      };
      const syncPool = () => {
        const pins = getPins();
        pool.querySelectorAll('.cr-arr-chip').forEach((b) => {
          b.setAttribute('aria-pressed', String(pins.includes(b.dataset.add)));
        });
      };
      const syncControls = (list = grid) => {
        const kids = [...list.children];
        kids.forEach((item, idx) => {
          const prev = item.querySelector('.cr-arr-mv[data-move="-1"]');
          const next = item.querySelector('.cr-arr-mv[data-move="1"]');
          if (prev) prev.disabled = idx === 0;
          if (next) next.disabled = idx === kids.length - 1;
        });
      };
      const syncPinCount = () => {
        if (!pinCount) return;
        const n = grid.children.length;
        pinCount.textContent = t(`${n} 项`, `${n} ${n === 1 ? 'item' : 'items'}`);
      };
      const sync = () => { saveOrder(order()); syncPool(); syncControls(grid); syncPinCount(); };
      const syncGroups = () => { applyGroups(listOrder(groupList, 'group')); fit(); syncControls(groupList); };
      const syncTools = () => { applyTools(listOrder(toolList, 'tool')); fit(); syncControls(toolList); };
      const readStored = (k) => {
        try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
      };
      const renderGroups = () => {
        const ids = ordered(GROUP_IDS, readStored(GORDER));
        groupList.replaceChildren(...ids.map((id) => orderTile('group', id, groupById.get(id))));
        syncControls(groupList);
      };
      const renderTools = () => {
        const ids = ordered(TOOL_IDS, readStored(TORDER));
        toolList.replaceChildren(...ids.map((id) => orderTile('tool', id, TOOL_LABELS[id] || { zh: id, en: id })));
        syncControls(toolList);
      };
      const listMeta = (item) => {
        const list = item?.parentElement;
        if (list === grid) return { list, key: 'id', syncFn: sync, labelOf: (id) => byId.get(id) };
        if (list === groupList) return { list, key: 'group', syncFn: syncGroups, labelOf: (id) => groupById.get(id) };
        if (list === toolList) return { list, key: 'tool', syncFn: syncTools, labelOf: (id) => TOOL_LABELS[id] || { zh: id, en: id } };
        return null;
      };
      const moveItem = (item, delta, focusTarget) => {
        const meta = listMeta(item);
        if (!meta) return false;
        const { list, key, syncFn, labelOf } = meta;
        const kids = [...list.children], i = kids.indexOf(item);
        if (i < 0) return false;
        const j = Math.max(0, Math.min(kids.length - 1, i + delta));
        if (i === j) return false;
        flip(list, () => list.insertBefore(item, j > i ? kids[j].nextSibling : kids[j]));
        syncFn();
        const ids = listOrder(list, key), id = item.dataset[key];
        sayPos(labelOf(id), ids.indexOf(id) + 1, ids.length);
        const nextFocus = focusTarget && !focusTarget.disabled
          ? focusTarget
          : item.querySelector('.cr-arr-tile') || item.querySelector('.cr-arr-mv:not(:disabled)');
        nextFocus?.focus({ preventScroll: true });
        return true;
      };
      const bindDrag = (list) => {
        list.addEventListener('pointerdown', (e) => {
          if (e.target.closest('.cr-arr-x, .cr-arr-mv')) return;
          const el = e.target.closest('.cr-arr-tile');
          const item = el?.closest('.cr-arr-item');
          if (!el || !item || item.parentElement !== list || e.button > 0) return;
          e.preventDefault();
          list.setPointerCapture(e.pointerId);
          drag = { list, tile: el, item, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, last: null };
        });
        list.addEventListener('pointermove', (e) => {
          if (!drag || drag.list !== list || e.pointerId !== drag.id) return;
          if (!drag.moved) {
            if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return;
            drag.moved = true;
            drag.tile.classList.add('lifted');
            layer.classList.add('dragging');
          }
          const over = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.cr-arr-item');
          if (!over || over.parentElement !== list || over === drag.item) { if (over === drag.item) drag.last = null; return; }
          if (over === drag.last) return;
          const kids = [...list.children], i = kids.indexOf(drag.item), j = kids.indexOf(over);
          flip(list, () => list.insertBefore(drag.item, j > i ? over.nextSibling : over));
          drag.last = over;
        });
        const drop = (e) => {
          if (!drag || drag.list !== list || e.pointerId !== drag.id) return;
          const { tile: el, item, moved } = drag;
          drag = null;
          el.classList.remove('lifted');
          layer.classList.remove('dragging');
          if (moved) {
            const meta = listMeta(item);
            if (meta) {
              meta.syncFn();
              const ids = listOrder(meta.list, meta.key), id = item.dataset[meta.key];
              sayPos(meta.labelOf(id), ids.indexOf(id) + 1, ids.length);
            }
          }
          el.focus({ preventScroll: true });
        };
        list.addEventListener('pointerup', drop);
        list.addEventListener('pointercancel', drop);
      };
      function build() {
        layer = document.createElement('div');
        layer.className = 'cr-arrange';
        layer.hidden = true;
        layer.setAttribute('translate', 'no');
        layer.innerHTML = `<div class="cr-arr-glass" role="dialog" aria-modal="true" aria-labelledby="cr-arr-h">
          <div class="cr-arr-head"><b id="cr-arr-h">${t('整理顶栏', 'Arrange header')}</b><small>${t('拖动、点 ← / → 按钮或用方向键即可调整常用入口、导航分组和工具按钮的顺序；常用入口点 × 或按 Delete 取下。只保存在这台设备上。', 'Drag items, click the ← / → buttons, or use arrow keys to reorder pinned links, navigation groups, and utility buttons. Click × or press Delete to unpin. Saved on this device only.')}</small></div>
          <div class="cr-arr-body">
            <section class="cr-arr-sec" aria-labelledby="cr-arr-sec-pins">
              <div class="cr-arr-sec-head"><b id="cr-arr-sec-pins">${t('顶栏上的常用入口', 'Pinned in the header')}</b><span class="cr-arr-count" data-count="pins"></span></div>
              <div class="cr-arr-grid" role="list" aria-label="${t('已固定', 'Pinned')}"></div>
              <p class="cr-arr-empty">${t('还没有固定任何栏目。从下面选几个常用的：', 'Nothing pinned yet. Pick a few you use often:')}</p>
            </section>
            <section class="cr-arr-sec" aria-labelledby="cr-arr-sec-groups">
              <div class="cr-arr-sec-head"><b id="cr-arr-sec-groups">${t('顶栏导航分组', 'Header navigation groups')}</b><span class="cr-arr-count">${t(`${GROUP_IDS.length} 组`, `${GROUP_IDS.length} groups`)}</span></div>
              <div class="cr-arr-list cr-arr-groups" role="list" aria-labelledby="cr-arr-sec-groups"></div>
            </section>
            <section class="cr-arr-sec" aria-labelledby="cr-arr-sec-tools">
              <div class="cr-arr-sec-head"><b id="cr-arr-sec-tools">${t('顶栏工具按钮', 'Header utility buttons')}</b><span class="cr-arr-count">${t(`${TOOL_IDS.length} 个按钮`, `${TOOL_IDS.length} buttons`)}</span></div>
              <div class="cr-arr-list cr-arr-tools" role="list" aria-labelledby="cr-arr-sec-tools"></div>
            </section>
            <section class="cr-arr-sec" aria-labelledby="cr-arr-sec-pool">
              <div class="cr-arr-sec-head"><b id="cr-arr-sec-pool">${t('添加常用入口', 'Add pinned sections')}</b></div>
              <div class="cr-arr-pool"></div>
            </section>
          </div>
          <p class="cr-arr-live" aria-live="polite"></p>
          <div class="cr-arr-foot"><small>${t('修改会立即生效并保存在这台设备上；也可以直接在顶栏按住拖动换位。', 'Changes apply immediately to your header. You can also hold and drag items directly in the header.')}</small><button type="button" class="cr-arr-order">${t('分组和按钮恢复默认顺序', 'Default order for groups and buttons')}</button><button type="button" class="cr-arr-reset">${t('清空', 'Clear')}</button><button type="button" class="cr-arr-done">${t('完成', 'Done')}</button></div></div>`;
        document.body.append(layer);
        glass = layer.querySelector('.cr-arr-glass');
        grid = layer.querySelector('.cr-arr-grid');
        groupList = layer.querySelector('.cr-arr-groups');
        toolList = layer.querySelector('.cr-arr-tools');
        pool = layer.querySelector('.cr-arr-pool');
        live = layer.querySelector('.cr-arr-live');
        pinCount = layer.querySelector('[data-count="pins"]');
        buildPool();
        layer.addEventListener('click', (e) => {
          if (e.target === layer || e.target.closest('.cr-arr-done')) { close(); return; }
          if (e.target.closest('.cr-arr-order')) {
            applyGroups([]);
            applyTools([]);
            fit();
            renderGroups();
            renderTools();
            live.textContent = t('分组和按钮已恢复默认顺序', 'Groups and buttons are back in the default order');
            return;
          }
          if (e.target.closest('.cr-arr-reset')) { grid.replaceChildren(); sync(); live.textContent = t('已全部取下', 'Everything unpinned'); return; }
          const add = e.target.closest('[data-add]');
          if (add) {
            const id = add.dataset.add, item = grid.querySelector(`.cr-arr-item[data-id="${id}"]`);
            flip(grid, () => { if (item) item.remove(); else grid.append(tile(id, currentId())); });
            sync();
            return;
          }
          const mv = e.target.closest('.cr-arr-mv');
          if (mv) {
            const item = mv.closest('.cr-arr-item');
            const delta = Number(mv.dataset.move);
            if (item && delta) moveItem(item, delta, mv);
            return;
          }
          const x = e.target.closest('.cr-arr-x');
          if (x) {
            const item = x.closest('.cr-arr-item');
            const nextItem = item?.nextElementSibling || item?.previousElementSibling;
            flip(grid, () => item?.remove());
            sync();
            (nextItem?.querySelector('.cr-arr-tile') || pool.querySelector('button'))?.focus({ preventScroll: true });
          }
        });
        layer.addEventListener('keydown', (e) => {
          const el = e.target.closest?.('.cr-arr-tile');
          const item = el?.closest('.cr-arr-item');
          if (el && item && item.parentElement === grid && (e.key === 'Delete' || e.key === 'Backspace')) {
            e.preventDefault();
            const nextItem = item.nextElementSibling || item.previousElementSibling;
            flip(grid, () => item.remove());
            sync();
            (nextItem?.querySelector('.cr-arr-tile') || pool.querySelector('button'))?.focus();
            return;
          }
          const k = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1, Home: -999, End: 999 }[e.key];
          if (!el || !item || !k) return;
          e.preventDefault();
          moveItem(item, k, el);
        });
        bindDrag(grid);
        bindDrag(groupList);
        bindDrag(toolList);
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
        grid.replaceChildren(...getPins().map((p) => tile(p, cur)));
        syncPool();
        syncControls(grid);
        syncPinCount();
        renderGroups();
        renderTools();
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

    // ── Header drag-and-drop physics & keyboard reorder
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
      const at = (x) => (x - rr.left) / k + box.scrollLeft;
      const slots = els.map((el) => { const r = el.getBoundingClientRect(); return { el, mid: (at(r.left) + at(r.right)) / 2 }; });
      const gap = parseFloat(getComputedStyle(box).columnGap) || 0;
      p.drag = { S, box, els, i, j: i, k, slots, start: p.x, scroll0: box.scrollLeft, shift: p.a.offsetWidth + gap, moved: false, x: p.x, raf: 0, v: 0, t: performance.now() };
      setNavDragging(true);
      pressed = true;
      nav.classList.add('cr-nav-sorting');
      p.a.classList.add('cr-lifted');
      try { nav.setPointerCapture(p.id); } catch { /* pointer already gone */ }
      navigator.vibrate?.(8);
      return true;
    }
    function follow(p, x) {
      const d = p.drag, now = performance.now();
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
      setNavDragging(false);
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
        ids.splice(d.j < order.length ? ids.indexOf(order[d.j]) : ids.indexOf(order[order.length - 1]) + 1, 0, id);
        S.save(ids);
        if (S !== SORTS.pins) fit();
      }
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
    function startPress(a, pointerId, clientX, clientY, pointerType, holdDelay = HOLD) {
      pressed = false;
      if (press?.drag) return null;
      cancelPress();
      const p = { a, kind: sortOf(a), id: pointerId, x: clientX, y: clientY, touch: pointerType !== 'mouse' };
      p.timer = setTimeout(() => {
        if (lift(p)) { tick(p); return; }
        press = null;
        if (p.kind === 'pins') { pressed = true; navigator.vibrate?.(8); arrange.open(a.dataset.id); }
      }, Math.max(0, holdDelay));
      press = p;
      return p;
    }
    function onPointerDown(e) {
      pressed = false;
      if (press?.drag) return;
      cancelPress();
      const a = e.target.closest(SORTABLE);
      if (!a || e.button > 0) return;
      startPress(a, e.pointerId, e.clientX, e.clientY, e.pointerType, HOLD);
    }
    function resumePendingDrag(pd) {
      if (!pd || !pd.a || !nav.contains(pd.a)) return;
      const elapsed = performance.now() - pd.startedAt;
      if (pd.ended) {
        if (!pd.cancelled && pd.movedSideways) {
          const p = { a: pd.a, kind: sortOf(pd.a), id: pd.pointerId, x: pd.startX, y: pd.startY, touch: pd.pointerType !== 'mouse' };
          if (lift(p)) {
            follow(p, pd.lastX);
            settle(p, true);
          }
          pressed = false;
        }
        return;
      }
      const p = startPress(pd.a, pd.pointerId, pd.startX, pd.startY, pd.pointerType, HOLD - elapsed);
      if (!p) return;
      if (pd.movedSideways && lift(p)) {
        clearTimeout(p.timer);
        follow(p, pd.lastX);
        tick(p);
      } else if (pd.cancelled) {
        cancelPress();
      }
    }
    nav.addEventListener('pointermove', (e) => {
      const p = press;
      if (!p || e.pointerId !== p.id) return;
      if (p.drag) { e.preventDefault(); follow(p, e.clientX); return; }
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (Math.hypot(dx, dy) < 6) return;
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
    nav.addEventListener('touchmove', (e) => { if (press?.drag) e.preventDefault(); }, { passive: false });
    nav.addEventListener('click', (e) => { if (pressed) { pressed = false; e.preventDefault(); e.stopPropagation(); } }, true);
    nav.addEventListener('contextmenu', (e) => { if ((press?.touch || pressed) && e.target.closest(SORTABLE)) e.preventDefault(); });
    function onKeyReorder(a, dir) {
      const S = SORTS[sortOf(a)], ids = [...S.box.children].filter((el) => el.matches(S.sel)).map((el) => el.dataset[S.key]);
      const id = a.dataset[S.key], i = ids.indexOf(id), j = Math.max(0, Math.min(ids.length - 1, i + dir));
      if (i === j) return;
      ids.splice(i, 1); ids.splice(j, 0, id);
      S.save(ids);
      fit();
      a.focus();
    }

    // ── Account popover
    const apRow = (href, icon, title, sub, attrs = '') => `<a class="cr-ap-row" href="${link(href)}"${attrs}><i aria-hidden="true">${icon}</i><span><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span></a>`;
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
        let here = '';
        if (/^https?:$/.test(location.protocol) && !/\/pro\/account\.html$/.test(location.pathname)) {
          const sp = new URLSearchParams(location.search);
          sp.delete('lang');
          const qs = sp.toString();
          here = location.pathname + (qs ? `?${qs}` : '') + location.hash;
        }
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
      modal: true,
      dismissOnOutsideClick: true,
      trigger: () => acctBtn,
      controlsId: 'cr-acct-pop',
      contains: (t) => acctPop.contains(t) || acctBtn.contains(t),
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
    function closeAcct(focusBack) {
      if (!acctPop || acctPop.hidden) return;
      acctPop.classList.remove('open');
      acctPop.hidden = true;
      acctBtn.setAttribute('aria-expanded', 'false');
      acctDlg.close(focusBack);
    }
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

    // ── Display settings popover
    const pct = (v) => `${Math.round(v * 100)}%`;
    let dispPanel = null;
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
      const motionBtn = dispPanel.querySelector('#cr-disp-motion');
      if (motionBtn) motionBtn.setAttribute('aria-checked', String(!!d.reduced));
      dispPanel.querySelector('.cr-disp-reset').disabled = d.zoom === 1 && d.text === 1 && !d.font && !d.motion;
    }
    const dispDlg = DialogController.create({
      getPanel: () => dispPanel,
      isOpen: () => !!dispPanel && dispPanel.dataset.open === 'true',
      onClose: (focusBack) => closeDisplay(focusBack),
      modal: true,
      dismissOnOutsideClick: true,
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
      dispPanel.setAttribute('aria-modal', 'true');
      dispPanel.setAttribute('aria-label', t('显示设置', 'Display settings'));
      dispPanel.setAttribute('translate', 'no');
      dispPanel.innerHTML = `<div class="cr-disp-head"><b>${t('显示', 'Display')}</b><button type="button" class="cr-disp-x" aria-label="${t('关闭', 'Close')}">×</button></div>
        ${stepper('zoom', t('界面缩放', 'Interface scale'), t('整个页面，包括顶栏', 'The whole page, header included'))}
        ${stepper('text', t('正文字号', 'Reading text size'), t('页面正文与内容区', 'Page content and text'))}
        <p class="cr-disp-note" role="status" hidden></p>
        <div class="cr-disp-fonts" role="group" aria-label="${t('字体', 'Typeface')}"><b>${t('字体', 'Typeface')}</b>
          ${DISPLAY.fonts.map(([id, zh, e, stack]) => `<button type="button" data-font-id="${id}" aria-pressed="false"><span style='font-family:${stack}'>${t(zh, e)}</span><i style='font-family:${stack}'>Aa 计算化学</i></button>`).join('')}</div>
        <div class="cr-disp-row cr-disp-motion-row"><label class="cr-disp-motion-label" for="cr-disp-motion"><b>${t('减少动态效果', 'Reduce motion')}</b></label><button type="button" role="switch" id="cr-disp-motion" class="cr-disp-switch" aria-checked="false" aria-describedby="cr-disp-motion-desc"><span></span></button><small id="cr-disp-motion-desc">${t('停止各栏目的装饰动画，并让粒子模拟默认暂停。', 'Stops decorative animations across all modules and starts simulations paused.')}</small></div>
        <div class="cr-disp-row cr-disp-arr-row"><div><b>${t('常用入口', 'Pinned sections')}</b><small>${t('把常用的栏目固定到顶栏，并排好顺序', 'Pin the sections you use to the header and order them')}</small></div><button type="button" class="cr-disp-arr">${t('调整', 'Arrange')}</button></div>
        <div class="cr-disp-foot">${desktopApp || homeScreenApp ? `<small>${t('快捷键：Ctrl / ⌘ 加 = − 0 调整界面缩放', 'Shortcuts: Ctrl / ⌘ with = − 0 change the interface scale')}</small>` : `<small>${t('设置保存在这台设备上，所有页面通用', 'Saved on this device for every page')}</small>`}<button type="button" class="cr-disp-reset">${t('恢复默认', 'Reset')}</button></div>`;
      document.body.append(dispPanel);
      dispPanel.addEventListener('click', (e) => {
        const s = e.target.closest('[data-step]'), f = e.target.closest('[data-font-id]');
        if (s) step(s.dataset.step, Number(s.dataset.dir));
        if (f) setDisplay('font', f.dataset.fontId);
        if (e.target.closest('#cr-disp-motion')) setDisplay('motion', display().reduced ? 'on' : 'off');
        if (e.target.closest('.cr-disp-reset')) { for (const k of ['zoom', 'text', 'font']) store.set(`molastria-${k}`, null); setDisplay('motion', ''); applyDisplay(); renderDisplay(); }
        if (e.target.closest('.cr-disp-x')) closeDisplay(true);
        if (e.target.closest('.cr-disp-arr')) { closeDisplay(); arrange.open(null, dispBtn); }
      });
      for (const r of dispPanel.querySelectorAll('input[data-range]')) r.addEventListener('input', () => setDisplay(r.dataset.range, DISPLAY[r.dataset.range][Number(r.value)]));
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

    // Initial sync of mega-menu state
    markCurrentMega();
    markPins();

    return {
      isMegaOpen: isOpen,
      reclampOverlays,
      markCurrentMega,
      markPins,
      onCompactChange: () => { if (!mega.hidden) openMenu(getCompact() ? null : activeGroup(), { focus: false }); },
      onGroupClick: (b) => {
        opener = b;
        if (isOpen() && active === b.dataset.group && !findIn.value) closeMenu();
        else { findIn.value = ''; filter(); openMenu(b.dataset.group, { focus: true }); }
      },
      onGroupArrowDown: (b) => {
        opener = b;
        openMenu(b.dataset.group, { focus: 'item' });
      },
      onGroupPointerEnter: (b, e) => {
        if (e.pointerType !== 'mouse' || !isOpen() || getCompact() || findIn.value) return;
        clearTimeout(hoverTimer);
        hoverTimer = setTimeout(() => { opener = b; megaDlg.setOpener(b); showGroup(b.dataset.group); }, 90);
      },
      onGroupPointerLeave: () => clearTimeout(hoverTimer),
      onMenuBtnClick: () => {
        opener = menuBtn;
        if (isOpen()) closeMenu(); else openMenu(null, { search: false });
      },
      onJumpClick: () => {
        opener = jumpBtn;
        if (isOpen()) closeMenu();
        else openMenu(getCompact() ? null : activeGroup(), { search: true });
      },
      onShortcutK: (prevActive) => {
        if (isOpen() && document.activeElement === findIn) closeMenu(true);
        else { if (!isOpen()) opener = prevActive; openMenu(getCompact() ? null : activeGroup(), { search: true }); }
      },
      onPointerDown,
      resumePendingDrag,
      onKeyReorder,
      fillAcct,
      openAcct,
      closeAcct,
      toggleAcct: () => { if (acctPop.hidden) openAcct(); else closeAcct(); },
      openDisplay,
      closeDisplay,
      toggleDisplay: () => (dispPanel?.dataset.open === 'true' ? closeDisplay() : openDisplay()),
      renderDisplay,
      onDisplayChange: () => { renderDisplay(); placeDisplay(); },
    };
  };
})();
