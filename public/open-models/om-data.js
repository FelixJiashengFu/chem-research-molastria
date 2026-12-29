/* 开放模型馆 · Open Model Hall：各家公司和研究机构开放给科研的化学、材料与生物分子 AI 模型、数据集和工具。
   每家一个展馆（Meta 的展馆是现有的 /meta/ 页，带识图和 UMA 脚本两个工具；其余展馆由 om.js 按这里的数据画出来）。
   收录标准见 docs/DECISIONS.md 2026-11-10：代码或模型参数公开、能下载使用的才收。
   内容中英两版；许可证照各仓库自己的许可文件和说明写（2026-11-10 用 GitHub 搜索接口逐个核对，2026-12-23 逐条重读了许可文件和模型卡），模型参数另有条款的单独写明；
   论文逐条在 arXiv 接口或 Crossref 按 DOI 核对过标题和年份（2026-12-23；tools/open-models-test.mjs 查格式）。文字按原样显示，不认 **粗体**。
   字段：
   orgs[].id         展馆的目录名（public/open-models/<id>/），Meta 用 path 指向 ../meta/
   orgs[].repo       “最近的版本”读哪个 GitHub 仓库的 releases
   items[].kind      model 原子模型与机器学习势 · gen 生成与设计 · bio 生物分子结构 · qm 电子结构与 DFT · data 数据集 · tool 工具与平台 · llm 科学大模型（能读科学数据的语言模型） · mm 通用的多模态小模型（能在自己电脑上跑）
   items[].use       open 宽松许可可商用 · copyleft 开源但有传染性条款 · nc 仅限非商业 / 需申请 · service 在线服务或商业平台
   orgs[].howto      可选：“怎么用”一节（intro、steps[{h,p,code}]、mem 显存表），代码里的注释写英文
   items[].links     [标签, 地址]；标签是中英两版的键（paper、code、docs、data、site、weights、demo、modelscope） */
window.MOLASTRIA_OM = {
  checked: '2026-12-23',
  kinds: {
    model: { zh: '原子模型', en: 'Atomistic model' },
    gen: { zh: '生成与设计', en: 'Generation & design' },
    bio: { zh: '生物分子', en: 'Biomolecules' },
    qm: { zh: '电子结构', en: 'Electronic structure' },
    data: { zh: '数据集', en: 'Dataset' },
    tool: { zh: '工具与平台', en: 'Tools & platforms' },
    llm: { zh: '科学大模型', en: 'Scientific LLM' },
    mm: { zh: '多模态小模型', en: 'Multimodal small LLM' },
  },
  uses: {
    open: { zh: '宽松许可，可商用', en: 'Permissive, commercial use OK' },
    copyleft: { zh: '开源，带传染性条款', en: 'Open source, copyleft' },
    nc: { zh: '仅限非商业或需申请', en: 'Non-commercial or on request' },
    service: { zh: '在线服务 / 商业平台', en: 'Hosted service / commercial' },
  },
  linkNames: {
    paper: { zh: '论文', en: 'Paper' }, code: { zh: '代码', en: 'Code' }, docs: { zh: '文档', en: 'Docs' }, data: { zh: '数据', en: 'Data' },
    site: { zh: '官网', en: 'Website' }, weights: { zh: '模型参数', en: 'Weights' }, demo: { zh: '在线体验', en: 'Try it' },
    modelscope: { zh: '魔搭 ModelScope', en: 'ModelScope' },
  },
  // 按任务找模型：馆里各家能做同一件事的条目放在一起比较
  tasks: [
    { zh: '分子的通用机器学习势', en: 'Universal potentials for molecules', items: ['meta:uma', 'tencent:hyff', 'orbital:orbmol', 'mace:mace-polar-1', 'mace:mace-off', 'dp:dpa4', 'rowan:egret-1'] },
    { zh: '无机材料的通用机器学习势', en: 'Universal potentials for inorganic materials', items: ['meta:uma', 'tencent:hyff', 'dp:dpa4-1', 'mace:mace-mh-1', 'mace:mace-mp', 'orbital:orb-v3', 'microsoft:mattersim'] },
    { zh: '设计新的无机晶体', en: 'Designing new inorganic crystals', items: ['microsoft:mattergen', 'deepmind:gnome'] },
    { zh: '蛋白质与复合物结构预测', en: 'Protein and complex structure prediction', items: ['deepmind:alphafold3', 'bytedance:protenix', 'chai:chai-1', 'baidu:helixfold3', 'dp:uni-fold', 'tencent:tfold'] },
    { zh: '设计抗体和全新的蛋白质', en: 'Designing antibodies and new proteins', items: ['tencent:iggm', 'nvidia:laproteina', 'bytedance:dplm'] },
    { zh: '蛋白质构象系综与动力学', en: 'Protein ensembles and dynamics', items: ['microsoft:bioemu2', 'microsoft:bioemu', 'microsoft:ai2bmd'] },
    { zh: '学出来的交换相关泛函与神经网络波函数', en: 'Learned XC functionals and neural wavefunctions', items: ['microsoft:skala', 'deepmind:dm21', 'deepmind:ferminet', 'microsoft:orbformer'] },
    { zh: '小分子表示与性质预测', en: 'Small-molecule representations and properties', items: ['dp:uni-mol', 'ibm:molformer'] },
    { zh: '反应预测与逆合成', en: 'Reaction prediction and retrosynthesis', items: ['ibm:rxn', 'ibm:granite-chem'] },
    { zh: '把模拟搬到 GPU 上', en: 'Moving simulation onto GPUs', items: ['nvidia:alchemi', 'nvidia:nvmolkit', 'nvidia:cuequivariance', 'dp:uni-dock'] },
  ],
  orgs: [
    {
      id: 'meta', path: '../meta/index.html', repo: 'facebookresearch/fairchem', country: { zh: '美国', en: 'USA' },
      name: { zh: 'Meta', en: 'Meta' }, lab: 'FAIR Chemistry',
      glyph: 'UMA · OMol25',
      blurb: {
        zh: 'FAIR Chemistry 的 UMA 通用原子模型和 OMol25、OMat24、Open Catalyst 系列数据集，加上 Muse 系列语言模型。本站接入最深的一家：有 Muse 识图、UMA 脚本生成器和在线模型。',
        en: 'FAIR Chemistry\'s UMA universal atomistic models and the OMol25, OMat24 and Open Catalyst datasets, plus the Muse language models. The most deeply integrated lab on this site: Muse image-to-structure, a UMA script generator and online models.',
      },
      tools: true,
      items: [
        { id: 'uma', kind: 'model', use: 'nc', year: '2025', name: 'UMA', desc: { zh: '一个模型覆盖分子、材料、催化、MOF 和分子晶体，用任务头切换。本站模型接口在线可用。', en: 'One model for molecules, materials, catalysis, MOFs and molecular crystals, switched by task heads. Available online in this site\'s Model API.' }, lic: { zh: 'FAIR Chemistry License，需在 Hugging Face 申请', en: 'FAIR Chemistry License, request on Hugging Face' }, links: [['paper', 'https://arxiv.org/abs/2506.23971'], ['weights', 'https://huggingface.co/facebook/UMA']], used: true },
        { id: 'omol25', kind: 'data', use: 'open', year: '2025', name: 'OMol25', desc: { zh: '超过 1 亿次 ωB97M-V/def2-TZVPD 计算，83 种元素，含溶剂、电荷与自旋。', en: 'Over 100 million ωB97M-V/def2-TZVPD calculations across 83 elements, with solvents, charges and spins.' }, lic: 'CC BY 4.0', links: [['paper', 'https://arxiv.org/abs/2505.08762']], used: true },
        { id: 'fairchem', kind: 'tool', use: 'open', year: '', name: 'fairchem', desc: { zh: 'FAIR Chemistry 的代码库：ASE 计算器、训练和多 GPU 推理。', en: 'FAIR Chemistry\'s code base: ASE calculators, training and multi-GPU inference.' }, lic: 'MIT', links: [['code', 'https://github.com/facebookresearch/fairchem']], used: true },
      ],
    },
    {
      id: 'deepmind', repo: 'google-deepmind/alphafold3', country: { zh: '英国 · 美国', en: 'UK · USA' },
      name: { zh: 'Google DeepMind', en: 'Google DeepMind' }, lab: 'Google DeepMind Science',
      glyph: 'AF3 · GNoME',
      blurb: {
        zh: 'AlphaFold 把蛋白质结构预测变成了日常工具；GNoME 预测了 220 万个新晶体；FermiNet 和 DM21 把深度学习带进了电子结构。代码大多是 Apache 2.0，AlphaFold 3 的模型参数要单独申请、只限非商业用途。',
        en: 'AlphaFold turned protein structure prediction into an everyday tool; GNoME predicted 2.2 million new crystals; FermiNet and DM21 brought deep learning into electronic structure. Most code is Apache 2.0; AlphaFold 3 weights are requested separately and limited to non-commercial use.',
      },
      lead: {
        zh: 'Google DeepMind 的科学团队做的是“大问题上的单一突破”：一个模型解决一个领域的核心难题，然后公开代码和预测结果。对化学研究者最有用的是三条线：生物分子结构（AlphaFold 2、3 和 2.6 亿多条预测结构的数据库）、材料发现（GNoME）和电子结构（FermiNet、Psiformer、DM21）。',
        en: 'Google DeepMind\'s science team aims for single breakthroughs on big problems: one model for the core problem of a field, then open code and predictions. Three lines matter most to chemists: biomolecular structure (AlphaFold 2 and 3, and a database of over 260 million predicted structures), materials discovery (GNoME) and electronic structure (FermiNet, Psiformer, DM21).',
      },
      facts: [[{ zh: '2.6 亿+', en: '260M+' }, { zh: 'AlphaFold 数据库的蛋白质结构预测', en: 'protein structure predictions in the AlphaFold DB' }], [{ zh: '220 万', en: '2.2M' }, { zh: 'GNoME 预测的新晶体，其中约 38 万个稳定', en: 'new crystals predicted by GNoME, about 380,000 of them stable' }], ['2024', { zh: 'AlphaFold 获诺贝尔化学奖', en: 'Nobel Prize in Chemistry for AlphaFold' }]],
      site: [
        { zh: 'AI 蛋白质设计：AlphaFold、AlphaProteo 和各家成果的证据等级', en: 'AI Protein Design: AlphaFold, AlphaProteo and the level of evidence behind each result', href: '../../protein-design/index.html' },
        { zh: '神经网络波函数：FermiNet 和 Psiformer 怎样写出多电子波函数，怎样优化', en: 'Neural wavefunctions: how FermiNet and Psiformer write down a many-electron wavefunction and optimise it', href: '../../neural-wavefunctions/index.html#c-nets' },
        { zh: '讲解手册里的蛋白质结构与机器学习章节', en: 'The handbook chapters on protein structure and machine learning', href: '../../manual/index.html' },
        { zh: '量子生物学展馆的结构馆（PDB 结构 3D 查看）', en: 'The structure gallery in the Quantum Biology pavilion (3D PDB viewer)', href: '../../quantum/biology/index.html' },
      ],
      items: [
        { id: 'alphafold2', kind: 'bio', use: 'open', year: '2021', name: 'AlphaFold 2', desc: { zh: '从序列预测单链蛋白质结构，CASP14 上达到实验精度。代码和模型参数都开放。', en: 'Predicts single-chain protein structures from sequence, at experimental accuracy in CASP14. Code and weights are open.' }, lic: { zh: '代码 Apache 2.0；模型参数 CC BY 4.0', en: 'Code Apache 2.0; weights CC BY 4.0' }, links: [['paper', 'https://doi.org/10.1038/s41586-021-03819-2'], ['code', 'https://github.com/google-deepmind/alphafold']] },
        { id: 'alphafold3', kind: 'bio', use: 'nc', year: '2024', name: 'AlphaFold 3', desc: { zh: '扩散模型，一起预测蛋白质、核酸、小分子配体、离子和修饰残基组成的复合物。网页版 AlphaFold Server 可直接提交。', en: 'A diffusion model that predicts complexes of proteins, nucleic acids, small-molecule ligands, ions and modified residues together. AlphaFold Server takes jobs in the browser.' }, lic: { zh: '代码 Apache 2.0；模型参数向 Google DeepMind 申请，仅限非商业', en: 'Code Apache 2.0; weights on request from Google DeepMind, non-commercial only' }, links: [['paper', 'https://doi.org/10.1038/s41586-024-07487-w'], ['code', 'https://github.com/google-deepmind/alphafold3'], ['demo', 'https://alphafoldserver.com/']] },
        { id: 'afdb', kind: 'data', use: 'open', year: '2021', name: 'AlphaFold Protein Structure Database', desc: { zh: '和 EMBL-EBI 合办，2.6 亿多条预测结构，可按 UniProt 编号直接下载。2026 年 12 月加进了 AlphaFold Kinome 的预测：人和五种模式生物的蛋白质上，丝氨酸、苏氨酸位点可能由哪些激酶磷酸化，给出候选排名和置信度。这一部分的许可和结构不同，不许商用（2026-12-28 核对）。', en: 'Run with EMBL-EBI: over 260 million predicted structures, downloadable by UniProt accession. In December 2026 it added AlphaFold Kinome predictions: which kinases are likely to phosphorylate given serine and threonine sites in proteins of humans and five model organisms, with ranked candidates and confidence scores. This part has a different licence from the structures and may not be used commercially (checked 2026-12-28).' }, lic: { zh: 'CC BY 4.0；AlphaFold Kinome 数据除外，是 CC BY-NC 4.0，仅限非商业', en: 'CC BY 4.0, except the AlphaFold Kinome data: CC BY-NC 4.0, non-commercial only' }, links: [['paper', 'https://doi.org/10.1093/nar/gkab1061'], ['data', 'https://alphafold.ebi.ac.uk/']] },
        { id: 'gnome', kind: 'gen', use: 'open', year: '2023', name: 'GNoME', desc: { zh: '图网络加主动学习筛选晶体，找到 220 万个低于当时凸包的新结构，其中约 38 万个在最终凸包上（稳定）。稳定结构公开下载。', en: 'Graph networks with active learning screened crystals and predicted 2.2 million new ones, about 380,000 of them on the convex hull. The stable structures are downloadable.' }, lic: { zh: '代码 Apache 2.0；数据条款见仓库', en: 'Code Apache 2.0; data terms in the repository' }, links: [['paper', 'https://doi.org/10.1038/s41586-023-06735-9'], ['code', 'https://github.com/google-deepmind/materials_discovery']] },
        { id: 'alphamissense', kind: 'bio', use: 'open', year: '2023', name: 'AlphaMissense', desc: { zh: '给人类蛋白质组里 7100 万个可能的错义突变打致病性分数。仓库已归档，预测结果仍可下载。', en: 'Scores the pathogenicity of 71 million possible missense variants in the human proteome. The repository is archived; the predictions remain downloadable.' }, lic: { zh: '代码 Apache 2.0；预测结果条款见仓库', en: 'Code Apache 2.0; prediction terms in the repository' }, links: [['paper', 'https://doi.org/10.1126/science.adg7492'], ['code', 'https://github.com/google-deepmind/alphamissense']] },
        { id: 'ferminet', kind: 'qm', use: 'open', year: '2020', name: 'FermiNet · Psiformer', desc: { zh: '用神经网络表示多电子波函数，再做变分蒙特卡罗，小分子上接近 CCSD(T) 或更好。Psiformer 把网络换成自注意力。', en: 'Neural networks as many-electron wavefunctions, optimised by variational Monte Carlo; near or beyond CCSD(T) for small molecules. Psiformer swaps the network for self-attention.' }, lic: 'Apache 2.0', links: [['paper', 'https://doi.org/10.1103/PhysRevResearch.2.033429'], ['paper', 'https://arxiv.org/abs/2211.13672'], ['code', 'https://github.com/google-deepmind/ferminet']] },
        { id: 'dm21', kind: 'qm', use: 'open', year: '2021', name: 'DM21', desc: { zh: '神经网络交换相关泛函，训练时加入分数电荷和分数自旋约束，减小离域误差；有 PySCF 接口。', en: 'A neural-network exchange–correlation functional trained with fractional-charge and fractional-spin constraints to reduce delocalisation error; ships a PySCF interface.' }, lic: 'Apache 2.0', links: [['paper', 'https://doi.org/10.1126/science.abj6511'], ['code', 'https://github.com/google-deepmind/deepmind-research/tree/master/density_functional_approximation_dm21']] },
      ],
    },
    {
      id: 'microsoft', repo: 'microsoft/mattergen', country: { zh: '美国 · 英国 · 中国', en: 'USA · UK · China' },
      name: { zh: '微软', en: 'Microsoft' }, lab: 'Microsoft Research AI for Science',
      glyph: 'MatterGen · Skala',
      blurb: {
        zh: '材料生成（MatterGen）、通用原子模型（MatterSim）、深度学习交换相关泛函（Skala）、神经网络波函数（Orbformer）、生物分子的系综和动力学（BioEmu2）：AI for Science 实验室几乎每一条都用 MIT 许可开源。',
        en: 'Materials generation (MatterGen), a universal atomistic model (MatterSim), a deep-learned XC functional (Skala), a neural wavefunction (Orbformer), biomolecular ensembles and dynamics (BioEmu2): nearly everything from the AI for Science lab is open under MIT.',
      },
      lead: {
        zh: '微软研究院 AI for Science 的路线是“从第一性原理数据学起，覆盖整条模拟链”：生成候选材料（MatterGen），用原子模型快速评估（MatterSim），用学出来的泛函做 DFT（Skala），再到蛋白质的动力学（AI2BMD、BioEmu、BioEmu2）。这一馆的条目都是 MIT 许可，可以商用。新工作不一定同时放出来：2026-12-10 的预印本 MatterGen2（arXiv:2612.17224，最多 100 个原子的晶体）没有写代码和参数在哪里，2026-12-23 核对时仓库里仍是 2025 年的第一版，所以没有列。',
        en: 'Microsoft Research AI for Science learns from first-principles data and covers the whole simulation chain: generate candidate materials (MatterGen), screen them with an atomistic model (MatterSim), run DFT with a learned functional (Skala), and go on to protein dynamics (AI2BMD, BioEmu, BioEmu2). Every entry in this pavilion is MIT-licensed, commercial use included. New work is not always released at once: the preprint on MatterGen2 of 10 December 2026 (arXiv:2612.17224, crystals of up to 100 atoms) names no code or weights, and on 2026-12-23 the repository still held the 2025 first version, so it is not listed.',
      },
      facts: [['MIT', { zh: '主要模型的许可证', en: 'licence of the main models' }], ['2025', { zh: 'MatterGen 发表于 Nature', en: 'MatterGen published in Nature' }], ['2.59', { zh: 'Skala 1.1 在 GMTKN55 上的误差（kcal/mol，模型卡），成本是半局域泛函的量级', en: 'Skala 1.1\'s GMTKN55 error (kcal/mol, from the model card) at semi-local cost' }]],
      site: [
        { zh: '模型接口：用 UMA、MACE 对照 MatterSim 一类模型的结果', en: 'Model API: compare UMA and MACE with MatterSim-class results', href: '../../models/index.html' },
        { zh: '神经网络波函数：Orbformer 在化学上做到了什么', en: 'Neural wavefunctions: what Orbformer has done in chemistry', href: '../../neural-wavefunctions/index.html#c-chem' },
        { zh: '科学大模型里的 NatureLM（微软的科学语言模型）', en: 'NatureLM (Microsoft\'s science language model) in Science LLMs', href: '../../scimodels/index.html#m-naturelm' },
      ],
      items: [
        { id: 'mattergen', kind: 'gen', use: 'open', year: '2025', name: 'MatterGen', desc: { zh: '扩散模型直接生成稳定的无机晶体，可以按化学组成、对称性、磁性、带隙等条件引导。', en: 'A diffusion model that generates stable inorganic crystals directly, steerable by chemistry, symmetry, magnetism, band gap and more.' }, lic: 'MIT', links: [['paper', 'https://doi.org/10.1038/s41586-025-08628-5'], ['code', 'https://github.com/microsoft/mattergen']] },
        { id: 'mattersim', kind: 'model', use: 'open', year: '2024', name: 'MatterSim', desc: { zh: '跨元素、温度和压力的原子模型（0–5000 K，最高 1000 GPa），pip 安装后作为 ASE 计算器用。', en: 'An atomistic model across elements, temperatures and pressures (0–5000 K, up to 1000 GPa); pip install and use as an ASE calculator.' }, lic: 'MIT', links: [['paper', 'https://arxiv.org/abs/2405.04967'], ['code', 'https://github.com/microsoft/mattersim']] },
        { id: 'skala', kind: 'qm', use: 'open', year: '2025', name: 'Skala · Skala 1.1', desc: { zh: '深度学习的交换相关泛函，从数据里学非局域的电子结构表示：模型卡给的 Skala 1.1 在主族化学基准 GMTKN55 上误差 2.59 kcal/mol（论文第六版给的是 2.80；第一版 Skala 1.0 是 3.89），好过主流杂化泛函，计算成本仍是半局域泛函的量级。现在的推荐版本是 Skala 1.1（权重 2026-04-13 传上 Hugging Face，代码 v2026.1 起支持），能在 PySCF、GPU4PySCF、ASE 里跑，另有带 Skala 的 GauXC 分支，CP2K、FHI-aims 和 ORCA 7.0 也接了它。', en: 'A deep-learned exchange–correlation functional that learns non-local electronic-structure features from data: the model card gives 2.59 kcal/mol for Skala 1.1 on the GMTKN55 main-group benchmark (the paper’s sixth version gives 2.80; the first Skala, 1.0, scored 3.89), better than leading hybrids, at the cost of semi-local DFT. Skala 1.1 is the recommended version (weights uploaded to Hugging Face on 2026-04-13, supported by the code from release v2026.1); it runs in PySCF, GPU4PySCF and ASE, there is a GauXC branch that carries it, and CP2K, FHI-aims and ORCA 7.0 have interfaces to it.' }, lic: 'MIT', links: [['paper', 'https://arxiv.org/abs/2506.14665'], ['code', 'https://github.com/microsoft/skala'], ['weights', 'https://huggingface.co/microsoft/skala-1.1'], ['docs', 'https://microsoft.github.io/skala/']] },
        { id: 'orbformer', kind: 'qm', use: 'open', year: '2026', name: 'Orbformer', desc: { zh: '神经网络波函数的“基础模型”：在 22000 个平衡和解离结构上预训练，再在没见过的分子上微调，用量子蒙特卡罗求解。论文说在既有基准和更难的键断裂、Diels–Alder 反应上，它是参加比较的方法里唯一稳定收敛到化学精度（1 kcal/mol）的。放出来的检查点只能微调到最重含氟的分子，更重的元素要自己从头训练。检查点是 pickle 文件，只从作者那里取。', en: 'A foundation model for neural-network wavefunctions: pre-trained on 22,000 equilibrium and dissociating structures, then fine-tuned on unseen molecules and solved by quantum Monte Carlo. The paper reports that on established benchmarks and on harder bond dissociations and Diels–Alder reactions it is the only method compared that consistently converges to chemical accuracy (1 kcal/mol). The released checkpoint can be fine-tuned only for molecules with nothing heavier than fluorine; heavier elements mean training from scratch. Checkpoints are pickle files, so take them only from the authors.' }, lic: 'MIT', links: [['paper', 'https://doi.org/10.1038/s41467-026-76604-2'], ['code', 'https://github.com/microsoft/oneqmc']] },
        { id: 'bioemu', kind: 'bio', use: 'open', year: '2025', name: 'BioEmu', desc: { zh: '生成蛋白质的平衡构象系综，单张 GPU 上每小时上千个结构，用来代替一部分长时间分子动力学。原仓库已归档，说明里指向 BioEmu2。', en: 'Generates equilibrium ensembles of protein conformations, thousands of structures per GPU-hour, replacing some long molecular dynamics. The original repository is archived and its README points to BioEmu2.' }, lic: { zh: 'MIT（仓库已归档）', en: 'MIT (repository archived)' }, links: [['paper', 'https://doi.org/10.1126/science.adv9817'], ['code', 'https://github.com/microsoft/bioemu']] },
        { id: 'bioemu2', kind: 'bio', use: 'open', year: '2026', name: 'BioEmu2', desc: { zh: 'BioEmu 的下一代（约 5 亿参数的全原子扩散模型，2026 年 10 月发布的预览版检查点）：除了平衡构象，还能预测结构、按时间推进轨迹，体系可以含核酸、配体和修饰残基；可以按残基接触条件约束，或用自己写的偏置势引导采样。模型卡自己写明：采样频率不等于玻尔兹曼概率，不要当成定量自由能。只支持 Linux 加 NVIDIA 显卡。', en: 'The next generation of BioEmu (an all-atom diffusion model of about 500M parameters; the checkpoint released in October 2026 is a preview): besides equilibrium ensembles it predicts structures and propagates trajectories in time, and its systems may contain nucleic acids, ligands and modified residues; sampling can be conditioned on residue contacts or steered with your own bias potential. The model card states plainly that sampling frequency is not a Boltzmann probability and must not be read as a quantitative free energy. Linux with an NVIDIA GPU only.' }, lic: { zh: 'MIT（代码和模型参数）', en: 'MIT (code and weights)' }, links: [['paper', 'https://arxiv.org/abs/2611.27924'], ['code', 'https://github.com/microsoft/bioemu2'], ['weights', 'https://huggingface.co/microsoft/bioemu2']] },
        { id: 'ai2bmd', kind: 'bio', use: 'open', year: '2024', name: 'AI2BMD', desc: { zh: '把蛋白质切成片段，用在 DFT 数据上训练的势做全原子分子动力学，精度接近从头算。', en: 'Fragments proteins and runs all-atom molecular dynamics with a potential trained on DFT data, at near ab initio accuracy.' }, lic: { zh: 'MIT（仓库已归档）', en: 'MIT (repository archived)' }, links: [['paper', 'https://doi.org/10.1038/s41586-024-08127-z'], ['code', 'https://github.com/microsoft/AI2BMD']] },
        { id: 'tamgen', kind: 'gen', use: 'open', year: '2024', name: 'TamGen', desc: { zh: '按靶点口袋生成候选药物分子的化学语言模型，论文里的抗结核化合物经过了实验验证。', en: 'A chemical language model that generates drug candidates for a target pocket; anti-tuberculosis compounds from the paper were tested experimentally.' }, lic: 'MIT', links: [['paper', 'https://doi.org/10.1038/s41467-024-53632-4'], ['code', 'https://github.com/microsoft/TamGen']] },
        { id: 'graphormer', kind: 'model', use: 'open', year: '2021', name: 'Graphormer', desc: { zh: '把 Transformer 用到分子图上，OGB-LSC 量子化学赛道的冠军方案，后来的很多分子 Transformer 都从它出发。', en: 'Transformers on molecular graphs; won the OGB-LSC quantum chemistry track and seeded many later molecular Transformers.' }, lic: 'MIT', links: [['paper', 'https://arxiv.org/abs/2106.05234'], ['code', 'https://github.com/microsoft/Graphormer']] },
        { id: 'aurora', kind: 'tool', use: 'open', year: '2025', name: 'Aurora', desc: { zh: '地球系统基础模型，包括空气质量（大气化学）预报。和化学的关系是大气污染物，放在这里供参考。', en: 'An Earth-system foundation model that includes air-quality (atmospheric chemistry) forecasts. Listed for its pollutant chemistry.' }, lic: { zh: 'MIT（代码和 Hugging Face 上的模型参数）', en: 'MIT (code, and the weights on Hugging Face)' }, links: [['paper', 'https://doi.org/10.1038/s41586-025-09005-y'], ['code', 'https://github.com/microsoft/aurora'], ['weights', 'https://huggingface.co/microsoft/aurora']] },
      ],
    },
    {
      id: 'nvidia', repo: 'NVIDIA/nvalchemi-toolkit', country: { zh: '美国', en: 'USA' },
      name: { zh: '英伟达', en: 'NVIDIA' }, lab: 'NVIDIA ALCHEMI · BioNeMo',
      glyph: 'ALCHEMI · cuEq',
      blurb: {
        zh: '不太做“一个明星模型”，而是把别人的模型跑得更快：ALCHEMI 批量做几何优化，cuEquivariance 加速 MACE 一类的等变网络，nvMolKit 把 RDKit 常用操作搬到 GPU，BioNeMo 管药物发现。',
        en: 'Less about one star model, more about making everyone\'s models faster: ALCHEMI batches geometry optimisation, cuEquivariance speeds up equivariant networks such as MACE, nvMolKit moves common RDKit operations to the GPU, and BioNeMo covers drug discovery.',
      },
      lead: {
        zh: '英伟达在化学上的角色是“底座”：自己的模型不多，但大部分开源原子模型在它的库上跑得更快。对研究者来说，最实用的是三样东西：ALCHEMI 工具包（几千个结构一起做弛豫）、cuEquivariance（等变张量积的 CUDA 内核，MACE 等已经接入）和 nvMolKit（GPU 上的指纹、相似度和构象生成）。药物发现那边是 BioNeMo 平台和一组 NIM 微服务。',
        en: 'In chemistry NVIDIA plays the role of the foundation: few models of its own, but most open atomistic models run faster on its libraries. Three things matter most to researchers: the ALCHEMI toolkit (relax thousands of structures at once), cuEquivariance (CUDA kernels for equivariant tensor products, already used by MACE and others) and nvMolKit (fingerprints, similarity and conformers on the GPU). For drug discovery there is the BioNeMo platform and a set of NIM microservices.',
      },
      facts: [['GPU', { zh: '把现有模型和化学信息学操作加速', en: 'acceleration for existing models and cheminformatics' }], ['Apache 2.0', { zh: 'ALCHEMI 工具包、Warp、CUDA-Q 的许可证', en: 'licence of the ALCHEMI toolkit, Warp and CUDA-Q' }], ['NIM', { zh: '按容器部署的推理微服务（商业）', en: 'containerised inference microservices (commercial)' }]],
      site: [
        { zh: '量子嘉年华 · 量子算法：CUDA-Q 一类工具在做什么', en: 'Quantum Carnival · Algorithms: what tools like CUDA-Q are for', href: '../../quantum/algorithms/index.html' },
        { zh: '开源代码台：给 GPU 程序生成输入', en: 'Code Desk: inputs for GPU-ready programs', href: '../../code/index.html' },
        { zh: 'NequIP：等变网络的张量积为什么贵，cuEquivariance 这类内核在加速什么', en: 'NequIP: why tensor products in equivariant networks are costly, and what kernels like cuEquivariance speed up', href: '../../nequip/index.html#c-tensor' },
      ],
      items: [
        { id: 'alchemi', kind: 'tool', use: 'open', year: '2025', name: 'ALCHEMI Toolkit', desc: { zh: '在 GPU 上批量运行机器学习势的几何优化和分子动力学，支持多种开源原子模型。0.3.0（2026-11-04）加了把大势蒸馏成小势、增强采样和成批跑 NEB；0.4.0（2026-12-22）让成批的 NEB 算完一条就补进下一条，也支持分布式运行。另有商业的 ALCHEMI NIM。', en: 'Batched geometry optimisation and molecular dynamics with machine-learning potentials on GPUs, supporting several open atomistic models. Release 0.3.0 (2026-11-04) added distillation of a large potential into a small one, enhanced sampling and NEB in batches; 0.4.0 (2026-12-22) lets a batch of NEB runs take in a new path as each one finishes, and adds distributed runs. A commercial ALCHEMI NIM also exists.' }, lic: 'Apache 2.0', links: [['code', 'https://github.com/NVIDIA/nvalchemi-toolkit']] },
        { id: 'cuequivariance', kind: 'tool', use: 'open', year: '2024', name: 'cuEquivariance', desc: { zh: '等变神经网络（球谐张量积）的 CUDA 加速库，MACE 等模型可以直接调用，训练和推理都更快。', en: 'CUDA acceleration for equivariant networks (spherical-harmonic tensor products); MACE and other models call it directly for faster training and inference.' }, lic: { zh: 'Apache 2.0（仓库说明：库里所有文件）', en: 'Apache 2.0 (per the README: every file in the repository)' }, links: [['code', 'https://github.com/NVIDIA/cuEquivariance']] },
        { id: 'nvmolkit', kind: 'tool', use: 'open', year: '2025', name: 'nvMolKit', desc: { zh: 'GPU 上的化学信息学：分子指纹、相似度、构象生成和力场优化，接口和 RDKit 对齐，适合百万级分子库。', en: 'Cheminformatics on the GPU: fingerprints, similarity, conformer generation and force-field optimisation with RDKit-like interfaces, for libraries of millions of molecules.' }, lic: { zh: 'Apache 2.0（仓库里的 LICENSE/License.txt）', en: 'Apache 2.0 (LICENSE/License.txt in the repository)' }, links: [['code', 'https://github.com/NVIDIA-BioNeMo/nvMolKit']] },
        { id: 'splice', kind: 'model', use: 'open', year: '2026', name: 'SPLICE', desc: { zh: '一种求快的原子间势：保留 MACE 的等变消息传递，把径向基换成可以学的样条，和消息传递合成一个 GPU 计算核。仓库里是模型、训练和分子动力学的代码，要自己训练：2026-12-23 核对时没有放出训练好的参数。链接里的论文是作者们的另一篇预印本，拿十来个机器学习势算液态水：SPLICE-L 的常温密度只偏高 0.3 %，但扩散仍然偏快。', en: 'An interatomic potential built for speed: it keeps the equivariant message passing of MACE, replaces the radial basis with learnable splines and fuses it with the message passing into one GPU kernel. The repository holds the model, training and molecular-dynamics code, and you train it yourself: no trained weights had been released when checked on 2026-12-23. The linked paper is another preprint by its authors, which runs a dozen or so machine-learned potentials on liquid water: SPLICE-L overestimates the ambient density by only 0.3 %, while its diffusion is still too fast.' }, lic: { zh: 'Apache 2.0（代码）；没有放出模型参数', en: 'Apache 2.0 (code); no weights released' }, links: [['paper', 'https://arxiv.org/abs/2612.31292'], ['code', 'https://github.com/NVIDIA-BioNeMo/mlip_splice']] },
        { id: 'genmol', kind: 'gen', use: 'service', year: '2025', name: 'GenMol', desc: { zh: '离散扩散的分子生成模型，一个模型做从头设计、片段连接、骨架修饰和先导物优化，以 NIM 提供。', en: 'A discrete-diffusion molecule generator: de novo design, fragment linking, scaffold decoration and lead optimisation in one model, offered as a NIM.' }, lic: { zh: 'NVIDIA NIM 条款', en: 'NVIDIA NIM terms' }, links: [['paper', 'https://arxiv.org/abs/2501.06158'], ['site', 'https://www.nvidia.com/en-us/industries/healthcare-life-sciences/']] },
        { id: 'laproteina', kind: 'bio', use: 'open', year: '2025', name: 'La-Proteina', desc: { zh: '部分隐变量的流匹配模型，同时生成蛋白质的序列和全原子结构。', en: 'A partially latent flow-matching model that generates protein sequence and all-atom structure together.' }, lic: { zh: '代码 Apache 2.0；模型参数用 NVIDIA 开放模型许可（写明可商用、可做衍生模型），其余材料 CC BY 4.0', en: 'Code Apache 2.0; weights under the NVIDIA Open Model License (which states that the models are commercially usable and derivative models may be made); other materials CC BY 4.0' }, links: [['paper', 'https://arxiv.org/abs/2507.09466'], ['code', 'https://github.com/NVIDIA-BioNeMo/la-proteina']] },
        { id: 'warp', kind: 'tool', use: 'open', year: '2022', name: 'Warp', desc: { zh: '用 Python 写 GPU 内核的框架，可微分，适合自己写模拟（粒子、网格、分子动力学的小实验）。', en: 'Write GPU kernels in Python, differentiably; good for home-made simulations (particles, grids, small MD experiments).' }, lic: 'Apache 2.0', links: [['code', 'https://github.com/NVIDIA/warp']] },
        { id: 'cudaq', kind: 'qm', use: 'open', year: '2023', name: 'CUDA-Q', desc: { zh: '量子–经典混合编程平台，在 GPU 上模拟量子线路，常用于 VQE 一类的量子化学算法研究。', en: 'A hybrid quantum–classical programming platform that simulates circuits on GPUs, often used for VQE-style quantum chemistry research.' }, lic: 'Apache 2.0', links: [['code', 'https://github.com/NVIDIA/cuda-quantum']] },
        { id: 'physicsnemo', kind: 'tool', use: 'open', year: '2023', name: 'PhysicsNeMo', desc: { zh: '物理 AI 框架（原 Modulus）：神经算子、物理信息网络，用于流体、传热等连续介质问题。', en: 'A physics-AI framework (formerly Modulus): neural operators and physics-informed networks for fluids, heat transfer and other continuum problems.' }, lic: 'Apache 2.0', links: [['code', 'https://github.com/NVIDIA/physicsnemo']] },
      ],
    },
    {
      id: 'dp', repo: 'deepmodeling/deepmd-kit', country: { zh: '中国', en: 'China' },
      name: { zh: '深势科技', en: 'DP Technology' }, lab: { zh: '深势科技 · DeepModeling 社区', en: 'DP Technology · DeepModeling community' },
      glyph: 'DeePMD · DPA',
      blurb: {
        zh: 'DeePMD-kit 和 DP-GEN 让“深度势能分子动力学”成为常用方法，DPA 系列是大原子模型，Uni-Mol 是三维分子表示，Uni-Dock 是 GPU 对接。和北京科学智能研究院、DeepModeling 开源社区一起维护。',
        en: 'DeePMD-kit and DP-GEN made Deep Potential molecular dynamics a standard method; the DPA series are large atomic models, Uni-Mol is a 3D molecular representation, and Uni-Dock does GPU docking. Maintained with the AI for Science Institute (Beijing) and the DeepModeling open-source community.',
      },
      lead: {
        zh: '国内 AI for Science 开源生态的中心之一。DeePMD-kit（深度势能）和 DP-GEN（并发学习自动生成训练集）是许多材料和水、电解液模拟论文的标准工具；DPA 系列走“大原子模型”路线，预训练后在下游体系上微调，2026 年出到 DPA4；Uni-Mol 系列做三维分子表示，Uni-Dock 把对接搬到 GPU 上。DeePMD-kit 一类是 LGPL，商用时只要不改库本身一般可以链接使用，改了要按 LGPL 开源。模型参数另有条款：Hugging Face 上的 DPA4 参数只许非商用。',
        en: 'One of the hubs of the open AI-for-Science ecosystem in China. DeePMD-kit (Deep Potential) and DP-GEN (concurrent learning that builds training sets automatically) are standard tools in many materials, water and electrolyte simulation papers; the DPA series follows the large-atomic-model route, pre-trained and then fine-tuned for a system, and reached DPA4 in 2026; the Uni-Mol series learns 3D molecular representations, and Uni-Dock moves docking onto GPUs. DeePMD-kit and friends are LGPL: linking an unmodified library is usually fine for commercial use, while changes to the library must be released under the LGPL. The weights have their own terms: the DPA4 ones on Hugging Face are non-commercial.',
      },
      facts: [['LGPL-3.0', { zh: 'DeePMD-kit、DP-GEN、ABACUS 的许可证', en: 'licence of DeePMD-kit, DP-GEN and ABACUS' }], ['DPA4', { zh: '2026 年 8 月的新一代，0.48 M 到 25 M 参数六档', en: 'the generation of August 2026, six sizes from 0.48M to 25M parameters' }], ['GPU', { zh: 'Uni-Dock 让超大规模虚拟筛选可行', en: 'Uni-Dock makes ultra-large virtual screening feasible' }]],
      site: [
        { zh: '开源代码台：查 DeePMD-kit 等软件的许可与漏洞', en: 'Code Desk: check licences and advisories of DeePMD-kit and others', href: '../../code/index.html' },
        { zh: '数据库目录里的机器学习势条目', en: 'Machine-learning potentials in the catalogue', href: '../../atlas/index.html#resources' },
      ],
      items: [
        { id: 'deepmd', kind: 'model', use: 'copyleft', year: '2018', name: 'DeePMD-kit', desc: { zh: '深度势能模型的训练和推理，接 LAMMPS、GROMACS、ASE 等做分子动力学，v2 起支持多种模型和多后端。', en: 'Training and inference for Deep Potential models, plugged into LAMMPS, GROMACS, ASE and others for MD; v2 adds more models and back ends.' }, lic: 'LGPL-3.0', links: [['paper', 'https://doi.org/10.1016/j.cpc.2018.03.016'], ['paper', 'https://doi.org/10.1063/5.0155600'], ['code', 'https://github.com/deepmodeling/deepmd-kit']] },
        { id: 'dpgen', kind: 'tool', use: 'copyleft', year: '2020', name: 'DP-GEN', desc: { zh: '并发学习：探索、挑出模型不确定的结构、做 DFT 标注，循环生成可靠的训练集。', en: 'Concurrent learning: explore, pick structures the models disagree on, label them with DFT, and loop until the training set is reliable.' }, lic: 'LGPL-3.0', links: [['paper', 'https://doi.org/10.1016/j.cpc.2020.107206'], ['code', 'https://github.com/deepmodeling/dpgen']] },
        { id: 'dpa2', kind: 'model', use: 'copyleft', year: '2024', name: 'DPA-2', desc: { zh: '多任务预训练的大原子模型，在不同 DFT 设置的数据上一起训练，下游微调需要的数据少。', en: 'A large atomic model pre-trained on many tasks with different DFT settings; fine-tuning needs little data.' }, lic: { zh: 'LGPL-3.0（随 DeePMD-kit 发布）', en: 'LGPL-3.0 (ships with DeePMD-kit)' }, links: [['paper', 'https://doi.org/10.1038/s41524-024-01493-2'], ['code', 'https://github.com/deepmodeling/deepmd-kit']] },
        { id: 'dpa4', kind: 'model', use: 'nc', year: '2026', name: 'DPA4 · DPA4C', desc: { zh: 'DPA 系列的新一代（DeePMD-kit 3.2.0，2026-08-19）。DPA4 走精度一路：等变的消息传递，六档，48 万到 2500 万参数。DPA4C 走速度一路：只看局部环境，可以压缩成 CUDA 算子，论文报告五档都能在一张显卡上算几百万个原子。3.2.1（2026-12-09）又加了 DPA4.5 的预设和 DPA4C 的长程静电。Hugging Face 上有分别在 OMat24 和 OMol25 上训练好的参数。', en: 'The next generation of the DPA series (DeePMD-kit 3.2.0, 2026-08-19). DPA4 is the accuracy route: equivariant message passing in six sizes from 0.48M to 25M parameters. DPA4C is the speed route: strictly local, compressible into CUDA operators, with all five sizes reported to run several million atoms on one GPU. Release 3.2.1 (2026-12-09) added DPA4.5 presets and long-range electrostatics for DPA4C. Trained weights for OMat24 and OMol25 are on Hugging Face.' }, lic: { zh: '代码 LGPL-3.0（DeePMD-kit）；Hugging Face 上的参数 CC BY-NC 4.0，不能商用', en: 'Code LGPL-3.0 (DeePMD-kit); the weights on Hugging Face are CC BY-NC 4.0, so not for commercial use' }, links: [['paper', 'https://arxiv.org/abs/2606.02419'], ['paper', 'https://arxiv.org/abs/2608.19041'], ['code', 'https://github.com/deepmodeling/deepmd-kit'], ['weights', 'https://huggingface.co/deepmodelingcommunity/DPA4-OMat24']] },
        { id: 'dpa4-1', kind: 'model', use: 'copyleft', year: '2026', name: 'DPA-4.1 (OAM)', desc: { zh: '交到 Matbench Discovery 榜单上的材料版本，在 OMat24、sAlex 和 MPtrj 上训练：Air（515 万参数）和 Max（9900 万参数），另有一份用声子数据再微调的 Max-OAM-PFT。2026-12-23 按榜单的数据算，PFT 的综合分是 0.937，和排第一的 HyFF Mat-Pro-V1.5 只差在第五位小数。榜单的模型卡写明，选架构和训练方案时用过测试集的一部分，PFT 的声子损失权重也是参考声子测试集的误差调大的。参数放在 figshare，从榜单页下载，许可比 Hugging Face 上那几份宽。', en: 'The materials versions submitted to Matbench Discovery, trained on OMat24, sAlex and MPtrj: Air (5.15M parameters) and Max (99M), plus Max-OAM-PFT, fine-tuned further on phonon data. Computed from the leaderboard\'s data on 2026-12-23, the combined score of PFT is 0.937, which differs from first-placed HyFF Mat-Pro-V1.5 only in the fifth decimal. The model card on the board states that part of the test set was used in choosing the architecture and training schedule, and that the phonon-loss weight of PFT was raised with the phonon test errors in view. The weights are on figshare, linked from the leaderboard page, under wider terms than those on Hugging Face.' }, lic: { zh: '代码 LGPL-3.0；参数 CC BY 4.0（榜单上的模型卡）', en: 'Code LGPL-3.0; weights CC BY 4.0 (per the leaderboard\'s model card)' }, links: [['paper', 'https://arxiv.org/abs/2606.02419'], ['code', 'https://github.com/deepmodeling/deepmd-kit'], ['weights', 'https://matbench-discovery.materialsproject.org/models/dpa-4.1-max-oam-pft']] },
        { id: 'dpa3', kind: 'model', use: 'copyleft', year: '2025', name: 'DPA-3', desc: { zh: '基于线图的图网络，为大原子模型的规模定律设计；OpenLAM 项目发布预训练参数。', en: 'A line-graph network designed for scaling large atomic models; pre-trained weights are published by the OpenLAM project.' }, lic: { zh: 'LGPL-3.0（DeePMD-kit）；OpenLAM 为 LGPL-2.1', en: 'LGPL-3.0 (DeePMD-kit); OpenLAM is LGPL-2.1' }, links: [['paper', 'https://doi.org/10.1038/s41524-026-02146-2'], ['code', 'https://github.com/deepmodeling/openlam']] },
        { id: 'uni-mol', kind: 'model', use: 'open', year: '2022', name: 'Uni-Mol · Uni-Mol2', desc: { zh: '三维分子表示学习，用于性质预测、构象生成和口袋–配体任务；Uni-Mol2 把预训练扩到十亿参数。', en: '3D molecular representation learning for property prediction, conformers and pocket–ligand tasks; Uni-Mol2 scales pre-training to a billion parameters.' }, lic: 'MIT', links: [['paper', 'https://doi.org/10.26434/chemrxiv-2022-jjm0j'], ['paper', 'https://arxiv.org/abs/2406.14969'], ['code', 'https://github.com/deepmodeling/Uni-Mol']] },
        { id: 'uni-dock', kind: 'tool', use: 'open', year: '2023', name: 'Uni-Dock', desc: { zh: 'GPU 加速的分子对接，比 CPU 上的 AutoDock Vina 快上千倍，用于上亿分子的虚拟筛选。', en: 'GPU-accelerated docking, over a thousand times faster than AutoDock Vina on CPUs, for virtual screens of hundreds of millions of molecules.' }, lic: 'Apache 2.0', links: [['paper', 'https://doi.org/10.1021/acs.jctc.2c01145'], ['code', 'https://github.com/dptech-corp/Uni-Dock']] },
        { id: 'uni-fold', kind: 'bio', use: 'open', year: '2022', name: 'Uni-Fold', desc: { zh: '可训练的 AlphaFold 复现（PyTorch），支持多聚体和对称复合物。', en: 'A trainable AlphaFold reimplementation in PyTorch, with multimers and symmetric complexes.' }, lic: 'Apache 2.0', links: [['code', 'https://github.com/dptech-corp/Uni-Fold']] },
        { id: 'abacus', kind: 'qm', use: 'copyleft', year: '', name: 'ABACUS', desc: { zh: '国产开源第一性原理软件，平面波和数值原子轨道两种基组，常用来给深度势能生成 DFT 数据。', en: 'An open first-principles code from China with plane-wave and numerical atomic-orbital bases, often used to label data for Deep Potentials.' }, lic: 'LGPL-3.0', links: [['code', 'https://github.com/deepmodeling/abacus-develop']] },
        { id: 'bohrium', kind: 'tool', use: 'service', year: '', name: 'Bohrium', desc: { zh: '深势科技的科研云平台：算力、Notebook 和上面这些软件的现成环境，按用量收费。', en: 'DP Technology\'s research cloud: compute, notebooks and ready-made environments for the software above, pay as you go.' }, lic: { zh: '商业服务', en: 'Commercial service' }, links: [['site', 'https://www.bohrium.com/']] },
      ],
    },
    {
      id: 'mace', repo: 'ACEsuit/mace', country: { zh: '英国', en: 'UK' },
      name: { zh: '剑桥大学 · MACE', en: 'Cambridge · MACE' }, lab: { zh: 'Csányi 课题组 · ACEsuit', en: 'Csányi group · ACEsuit' },
      glyph: 'MH-1 · POLAR-1',
      blurb: {
        zh: 'MACE 是高阶等变的图网络势，一套代码、一排预训练模型：无机晶体（MACE-MP-0、MPA-0）、有机分子（MACE-OFF）、带电荷和自旋的分子（MACE-OMOL-0）、跨领域（MH-1）和显式长程静电（POLAR-1）。代码和两个材料模型是 MIT，其余参数只许学术非商用。本站的在线模型里就有它。',
        en: 'MACE is a higher-order equivariant graph-network potential, one code with a row of pre-trained models: inorganic crystals (MACE-MP-0, MPA-0), organic molecules (MACE-OFF), molecules with charge and spin (MACE-OMOL-0), several domains at once (MH-1) and explicit long-range electrostatics (POLAR-1). The code and the two materials models are MIT; the other weights are for academic, non-commercial use only. This site runs some of them online.',
      },
      lead: {
        zh: 'MACE 把高阶（四体）的等变特征放进消息，两层消息传递就够用，所以又准又容易并行。这里放的是剑桥大学 Csányi 课题组和合作者公开的几套预训练模型，先按体系和许可挑：无机材料用 MACE-MPA-0（MIT，可以商用）；中性有机分子用 MACE-OFF23；带电荷、有未成对电子或含金属的分子用 MACE-OMOL-0，要显式长程静电或外电场用 MACE-POLAR-1；分子、表面、晶体都要算，用一个模型多个输出头的 MACE-MH-1。ASL 是剑桥一系的许可：学术非商业用途免费，商用要另谈，再分发改过的版本要沿用同样的条款。用之前先在自己的体系上验证：2026 年 12 月的一篇预印本（arXiv:2612.31292）用同一套流程拿机器学习势算液态水，正文里比较的十个都把常温密度算高了：MACE-MH-1 的 SPICE 头只高 0.7 %，MACE-OFF24-M 和 MACE-POLAR-1-M 高约 8–10 %；补充材料的表里，中号的 MACE-OFF23 高 19 %，大号的高 10 %，MACE-MP-0 反而低约 8 %。作者认为，在 OMol25 上训练的 eSEN、UMA 和 MACE-POLAR，液体的误差主要是从训练所用的泛函 ωB97M-V 继承来的：三体吸引太强。',
        en: 'MACE puts higher-order (four-body) equivariant features into its messages, so two message-passing layers are enough, which makes it both accurate and easy to parallelise. This pavilion holds the pre-trained models published by the Csányi group at the University of Cambridge and its collaborators. Choose by system and licence first: MACE-MPA-0 for inorganic materials (MIT, commercial use allowed); MACE-OFF23 for neutral organic molecules; MACE-OMOL-0 for molecules with charge, unpaired electrons or metals, and MACE-POLAR-1 when explicit long-range electrostatics or an external field matter; MACE-MH-1, one model with several output heads, when molecules, surfaces and crystals all have to be covered. The ASL is a Cambridge licence: free for academic, non-commercial use, commercial use by separate agreement, and modified versions passed on under the same terms. Validate on your own system before use: a preprint of December 2026 (arXiv:2612.31292) ran machine-learned potentials on liquid water with one protocol, and all ten compared in its main text made the ambient density too high: MACE-MH-1 with its SPICE head by only 0.7 %, MACE-OFF24-M and MACE-POLAR-1-M by about 8–10 %. In its supplementary table the medium MACE-OFF23 is 19 % too dense and the large one 10 %, while MACE-MP-0 makes the density about 8 % too low. For eSEN, UMA and MACE-POLAR, all trained on OMol25, the authors trace the liquid errors mainly to the functional behind the training data, ωB97M-V, whose three-body attraction is too strong.',
      },
      facts: [['89', { zh: 'MACE-MP-0、MPA-0 和 MH-1 覆盖的元素', en: 'elements covered by MACE-MP-0, MPA-0 and MH-1' }], ['2', { zh: '层消息传递就够用，每条消息带四体信息', en: 'message-passing layers are enough, each message carrying four-body information' }], ['MIT · ASL', { zh: '两种许可：后一种只许学术非商用', en: 'two licences; the second is academic and non-commercial only' }]],
      site: [
        { zh: '模型接口：在线跑 MACE-OFF23、MACE-OMOL-0 和 MACE-MDP', en: 'Model API: run MACE-OFF23, MACE-OMOL-0 and MACE-MDP online', href: '../../models/index.html' },
        { zh: 'NequIP：等变网络的势怎样训练、部署，MACE 在其中的位置', en: 'NequIP: training and deploying equivariant potentials, and where MACE fits in', href: '../../nequip/index.html#c-practice' },
        { zh: '生成在自己电脑上跑 MACE-OFF23 的脚本（Meta 页的脚本生成器）', en: 'Write a script that runs MACE-OFF23 on your own computer (the generator on the Meta page)', href: '../../meta/index.html#uma' },
      ],
      items: [
        { id: 'mace', kind: 'model', use: 'open', year: '2022', name: 'MACE', desc: { zh: '代码本身：训练、微调和推理，有 ASE 计算器和 JAX 版本。0.3.17（2026-10-27）加了带磁矩的模型和 MACE-POLAR 的极化率，同时要求 Python 3.11、PyTorch 2.5 以上。', en: 'The code itself: training, fine-tuning and inference, with an ASE calculator and a JAX version. Release 0.3.17 (2026-10-27) added models with magnetic moments and polarisabilities for MACE-POLAR, and now needs Python 3.11 and PyTorch 2.5 or newer.' }, lic: 'MIT', links: [['paper', 'https://arxiv.org/abs/2206.07697'], ['code', 'https://github.com/ACEsuit/mace'], ['docs', 'https://mace-docs.readthedocs.io/']], used: true },
        { id: 'mace-mp', kind: 'model', use: 'open', year: '2023', name: 'MACE-MP-0 · MACE-MPA-0', desc: { zh: '无机材料的基础势，89 种元素，PBE+U 精度，可以当起点用自己的少量数据微调。MP-0 在 MPtrj 上训练；MPA-0 再加上 sAlex 的三百五十万个晶体，高压下更稳。', en: 'Foundation potentials for inorganic materials, 89 elements at the PBE+U level, meant as a starting point to fine-tune on a little data of your own. MP-0 was trained on MPtrj; MPA-0 adds sAlex for 3.5 million more crystals and is more stable at high pressure.' }, lic: 'MIT', links: [['paper', 'https://doi.org/10.1063/5.0297006'], ['weights', 'https://github.com/ACEsuit/mace-foundations']], used: true },
        { id: 'mace-off', kind: 'model', use: 'nc', year: '2025', name: 'MACE-OFF23', desc: { zh: '中性有机分子的短程力场：H、C、N、O、F、P、S、Cl、Br、I 十种元素，在 SPICE 上训练（ωB97M-D3(BJ)/def2-TZVPPD），小、中、大三档。论文算了二面角、分子晶体、液体和溶剂化的小蛋白质。', en: 'A short-range force field for neutral organic molecules: the ten elements H, C, N, O, F, P, S, Cl, Br and I, trained on SPICE (ωB97M-D3(BJ)/def2-TZVPPD), in small, medium and large. The paper covers torsions, molecular crystals, liquids and a small solvated protein.' }, lic: { zh: 'ASL：学术非商业用途', en: 'ASL: academic, non-commercial use' }, links: [['paper', 'https://doi.org/10.1021/jacs.4c07099'], ['weights', 'https://github.com/ACEsuit/mace-off']], used: true },
        { id: 'mace-omol', kind: 'model', use: 'nc', year: '2025', name: 'MACE-OMOL-0', desc: { zh: '在 OMol25 的 1 亿个结构上训练（ωB97M-V/def2-TZVPD），83 种元素，把总电荷和自旋多重度当输入。只有超大一档，参数文件约 420 MB。', en: 'Trained on the 100 million structures of OMol25 (ωB97M-V/def2-TZVPD), 83 elements, with total charge and spin multiplicity as inputs. Extra-large only, about 420 MB of weights.' }, lic: { zh: 'ASL：学术非商业用途', en: 'ASL: academic, non-commercial use' }, links: [['weights', 'https://github.com/ACEsuit/mace-foundations/releases/tag/mace_omol_0'], ['data', 'https://arxiv.org/abs/2505.08762']], used: true },
        { id: 'mace-mh-1', kind: 'model', use: 'nc', year: '2025', name: 'MACE-MH-1', desc: { zh: '一个模型、多个输出头：先在 OMat24 的 1 亿个无机晶体上预训练，再一起用分子、表面、有机反应和 r²SCAN 材料数据微调，89 种元素。作者推荐的三个头是 omat_pbe、matpes_r2scan 和 omol；换头就换了参考的计算方法，不同头的能量不能相减。预印本。', en: 'One model with several output heads: pre-trained on 100 million inorganic crystals of OMat24, then fine-tuned together on molecules, surfaces, organic reactions and r²SCAN materials data, 89 elements. The authors single out three heads, omat_pbe, matpes_r2scan and omol; changing the head changes the reference method, so energies from different heads must not be subtracted. A preprint.' }, lic: { zh: 'ASL：学术非商业用途', en: 'ASL: academic, non-commercial use' }, links: [['paper', 'https://arxiv.org/abs/2510.25380'], ['weights', 'https://huggingface.co/mace-foundations/mace-mh-1']] },
        { id: 'mace-polar-1', kind: 'model', use: 'nc', year: '2026', name: 'MACE-POLAR-1', desc: { zh: '把长程静电和极化显式写进 MACE：学出随环境变化的电荷和自旋密度，并保证总电荷、总自旋不变，能响应外电场，直接给出偶极和电荷。在 OMol25 上训练，S、M、L 三档（2026-02-23）。论文报告非共价作用比不带静电的模型好得多。预印本。', en: 'Writes long-range electrostatics and polarisation into MACE explicitly: it learns charge and spin densities that respond to the surroundings while conserving total charge and spin, reacts to an external field, and gives dipoles and charges directly. Trained on OMol25, in S, M and L (2026-02-23). The paper reports much better non-covalent interactions than models without electrostatics. A preprint.' }, lic: { zh: 'ASL：学术非商业用途', en: 'ASL: academic, non-commercial use' }, links: [['paper', 'https://arxiv.org/abs/2602.19411'], ['weights', 'https://github.com/ACEsuit/mace-foundations/releases/tag/mace_polar_1'], ['docs', 'https://mace-docs.readthedocs.io/en/latest/guide/polar_mace.html']] },
      ],
    },
    {
      id: 'bytedance', repo: 'bytedance/Protenix', country: { zh: '中国', en: 'China' },
      name: { zh: '字节跳动', en: 'ByteDance' }, lab: 'ByteDance Seed',
      glyph: 'Protenix · ByteFF',
      blurb: {
        zh: 'Protenix 是可训练的 AlphaFold 3 开源复现（代码和 v1 参数 Apache 2.0，v2 的参数不是开源许可）；ByteFF 用机器学习给分子力学力场定参数；BAMBOO 是电解液的机器学习力场；DPLM 是蛋白质扩散语言模型。',
        en: 'Protenix is a trainable open reproduction of AlphaFold 3 (code and v1 weights Apache 2.0; the v2 weights are not under an open licence); ByteFF parametrises molecular-mechanics force fields with machine learning; BAMBOO is a machine-learning force field for electrolytes; DPLM is a diffusion language model for proteins.',
      },
      lead: {
        zh: '字节跳动 Seed 的 AI for Science 团队在生物分子和电池材料上各有一条线。最值得知道的是 Protenix：完整复现 AlphaFold 3 的训练与推理，代码和 v1 的参数是 Apache 2.0，所以在需要商用或自己再训练时，它常被拿来代替 AlphaFold 3；2026 年 4 月的 v2 更准，但参数是专有的（见下面的条目）。力场方面，ByteFF 用图网络从大量量子化学数据里给 Amber 形式的力场定参数，BAMBOO 专门做锂电池电解液。',
        en: 'ByteDance Seed\'s AI for Science team has one line in biomolecules and one in battery materials. Protenix is the one to know: a full reproduction of AlphaFold 3 training and inference with the code and the v1 weights under Apache 2.0, so it is often used instead of AlphaFold 3 when commercial use or retraining is needed; v2 of April 2026 is more accurate, but its weights are proprietary (see the entry below). For force fields, ByteFF uses a graph network trained on lots of quantum chemistry to parametrise an Amber-style force field, and BAMBOO targets lithium-battery electrolytes.',
      },
      facts: [['Apache 2.0', { zh: 'Protenix 的代码和 v1 模型参数', en: 'Protenix code and v1 weights' }], ['AF3', { zh: 'Protenix 复现的架构', en: 'the architecture Protenix reproduces' }], ['GPL-2.0', { zh: 'BAMBOO 的许可证（仓库已归档）', en: 'BAMBOO licence (repository archived)' }]],
      site: [
        { zh: 'AI 蛋白质设计 · 折叠问题和 AlphaFold，以及 Protenix、Chai-1、HelixFold3 这些开放的复现', en: 'AI Protein Design · the folding problem and AlphaFold, and open reimplementations such as Protenix, Chai-1 and HelixFold3', href: '../../protein-design/index.html#c-fold' },
        { zh: '量子生物学展馆：酶与蛋白质里的量子效应', en: 'Quantum Biology pavilion: quantum effects in enzymes and proteins', href: '../../quantum/biology/index.html' },
        { zh: 'AI 实验室：电解液分子的筛选流程', en: 'AI Lab: a screening workflow for electrolyte molecules', href: '../../lab/index.html' },
      ],
      items: [
        { id: 'protenix', kind: 'bio', use: 'open', year: '2025', name: 'Protenix', desc: { zh: 'AlphaFold 3 的完整可训练复现，预测蛋白质、核酸和配体复合物，提供训练代码、数据流程和模型参数。注意分版本：仓库的许可一节写项目（代码和模型参数）是 Apache 2.0，更新记录却从 2026-09-21 起另写明 Protenix-v2（2026-04-08 发布）的参数属权利人的专有信息，不按开源许可发布，未经书面同意不得复制或再分发。两处说法不一致，要商用或自己再训练时用 v1 的参数更稳妥。', en: 'A complete, trainable AlphaFold 3 reproduction for complexes of proteins, nucleic acids and ligands, with training code, data pipeline and weights. Mind the version: the repository\'s licence section says the project, code and model parameters alike, is Apache 2.0, while its news section has said since 2026-09-21 that the Protenix-v2 weights (released 2026-04-08) are proprietary information of the rights holder, are not released under any open-source licence, and may not be reproduced or passed on without written consent. The two statements do not agree, so for commercial use or retraining the v1 weights are the safer choice.' }, lic: { zh: '项目 Apache 2.0（代码和参数）；Protenix-v2 的参数按仓库更新记录是专有的', en: 'Project Apache 2.0 (code and weights); the Protenix-v2 weights are proprietary per the repository\'s release notes' }, links: [['paper', 'https://doi.org/10.1101/2025.01.08.631967'], ['code', 'https://github.com/bytedance/Protenix']] },
        { id: 'byteff', kind: 'model', use: 'open', year: '2024', name: 'ByteFF', desc: { zh: '图神经网络在大量 DFT 数据上训练，给类药分子预测 Amber 形式的键、角、二面角和非键参数。', en: 'A graph network trained on a large DFT set that predicts Amber-style bond, angle, torsion and non-bonded parameters for drug-like molecules.' }, lic: { zh: 'Apache 2.0（仓库已归档）', en: 'Apache 2.0 (repository archived)' }, links: [['paper', 'https://doi.org/10.1039/d4sc06640e'], ['code', 'https://github.com/bytedance/byteff']] },
        { id: 'bamboo', kind: 'model', use: 'copyleft', year: '2025', name: 'BAMBOO', desc: { zh: '电解液的机器学习力场框架，用实验密度等数据校准，预测粘度、电导率等宏观性质。', en: 'A machine-learning force-field framework for liquid electrolytes, aligned to experimental densities and used to predict viscosity, conductivity and other bulk properties.' }, lic: { zh: 'GPL-2.0（仓库已归档）', en: 'GPL-2.0 (repository archived)' }, links: [['paper', 'https://doi.org/10.1038/s42256-025-01009-7'], ['code', 'https://github.com/bytedance/bamboo']] },
        { id: 'dplm', kind: 'bio', use: 'open', year: '2024', name: 'DPLM', desc: { zh: '扩散蛋白质语言模型，既能生成序列，也能做表示学习和条件设计。', en: 'A diffusion protein language model for sequence generation, representation learning and conditional design.' }, lic: { zh: 'Apache 2.0（仓库已归档）', en: 'Apache 2.0 (repository archived)' }, links: [['paper', 'https://arxiv.org/abs/2402.18567'], ['code', 'https://github.com/bytedance/dplm']] },
      ],
    },
    {
      id: 'tencent', repo: 'Tencent-Hunyuan/Hyra-results', country: { zh: '中国', en: 'China' },
      name: { zh: '腾讯', en: 'Tencent' }, lab: { zh: '混元 Hyra 团队 · TencentAI4S · 量子实验室', en: 'Hunyuan Hyra Team · TencentAI4S · Quantum Lab' },
      glyph: 'HyFF · IgGM',
      blurb: {
        zh: '混元团队的 HyFF 是一组分子和无机材料的通用势，代码和参数都是 Apache 2.0，按 2026-12-23 的数据在 Matbench Discovery 上排第一；同一个仓库里还有蛋白质语言模型 HyPLM-Flash。IgGM 和 tFold 做抗体，TenCirChem 模拟量子化学的量子线路。',
        en: 'HyFF from the Hunyuan team is a family of universal potentials for molecules and inorganic materials, code and weights both Apache 2.0, first on Matbench Discovery by the data of 2026-12-23; the same repository holds the protein language model HyPLM-Flash. IgGM and tFold are for antibodies, and TenCirChem simulates quantum circuits for quantum chemistry.',
      },
      lead: {
        zh: '腾讯在科研上的开放工作分散在几个团队，对计算化学最有用的是 HyFF：2026 年 11–12 月放出的十一个原子间势，分子和无机材料都有，从 230 万到 12 亿参数，最快的 Flash 走一步分子动力学不到 1 毫秒。团队说它们是自己的科研智能体 Hyra 2.0 开发和训练的，这一点外人没法核对。看成绩要连着两条说明一起看：Mat-Pro-V1.5 在 Matbench Discovery 上综合分 0.937，排第一，但模型卡写明，放出哪一份参数参考了测试集的结果；速度是团队自己在一张 NVIDIA H20 上量的，技术报告是预印本。许可各不相同：HyFF、HyPLM-Flash 和 IgGM 可以商用，tFold 和 TenCirChem 不行。',
        en: 'Tencent\'s open work for research is spread over several teams, and the part most useful to computational chemists is HyFF: eleven interatomic potentials released in November and December 2026, for molecules and for inorganic materials, from 2.3 million to 1.2 billion parameters, the fastest of which, Flash, takes less than 1 millisecond per molecular-dynamics step. The team says they were developed and trained by its own research agent, Hyra 2.0, which outsiders cannot check. Read the scores together with two notes: Mat-Pro-V1.5 has a combined score of 0.937 on Matbench Discovery, first place, but its model card states that test-set results informed which weights were released; and the speeds are the team\'s own, measured on one NVIDIA H20, in a technical report that is a preprint. Licences differ: HyFF, HyPLM-Flash and IgGM allow commercial use, tFold and TenCirChem do not.',
      },
      facts: [['11', { zh: 'HyFF 的原子间势，装在一个 Python 包里', en: 'HyFF potentials in one Python package' }], ['0.937', { zh: 'Mat-Pro-V1.5 在 Matbench Discovery 的综合分（2026-12-23，第一）', en: 'combined score of Mat-Pro-V1.5 on Matbench Discovery (2026-12-23, first)' }], ['Apache 2.0', { zh: 'HyFF 的代码与参数（HyPLM-Flash 是 MIT）', en: 'HyFF, code and weights (HyPLM-Flash is MIT)' }]],
      site: [
        { zh: '模型接口：先用在线的 UMA、MACE 算一遍，再和 HyFF 比', en: 'Model API: run UMA and MACE online first, then compare with HyFF', href: '../../models/index.html' },
        { zh: 'AI 蛋白质设计：结合蛋白和抗体设计做到了哪一步', en: 'AI Protein Design: how far binder and antibody design has come', href: '../../protein-design/index.html#c-binder' },
        { zh: '量子算法：VQE 一类的线路在算什么、能不能更快', en: 'Quantum Algorithms: what circuits such as VQE compute, and whether they are faster', href: '../../quantum/algorithms/index.html' },
      ],
      items: [
        { id: 'hyff', kind: 'model', use: 'open', year: '2026', name: 'HyFF · HyFF-V1.5', desc: { zh: '分子和无机材料的通用势：能量守恒的消息传递网络，分子模型要给电荷和自旋多重度。Mol-Pro-V1.5 在 OMol25 整个验证集上，力的平均误差 4.57 meV/Å（团队自测）。能算单点、应力和分子动力学，也能微调，有 ASE、TorchSim 和 LAMMPS 接口；分子动力学要 Linux 加 NVIDIA 显卡，单点可以用 CPU。', en: 'Universal potentials for molecules and inorganic materials: energy-conserving message-passing networks, with charge and spin multiplicity as inputs for the molecular ones. On the whole OMol25 validation set Mol-Pro-V1.5 has a mean force error of 4.57 meV/Å (the team\'s own test). Single points, stress, molecular dynamics and fine-tuning, with ASE, TorchSim and LAMMPS interfaces; dynamics needs Linux with an NVIDIA GPU, single points also run on a CPU.' }, lic: { zh: 'Apache 2.0（代码和模型参数）', en: 'Apache 2.0 (code and weights)' }, links: [['paper', 'https://arxiv.org/abs/2612.07616'], ['code', 'https://github.com/Tencent-Hunyuan/Hyra-results/tree/main/AI4Science/hyff'], ['weights', 'https://github.com/Tencent-Hunyuan/Hyra-results/releases/tag/hyff-v0.2.0']] },
        { id: 'hyplm-flash', kind: 'bio', use: 'open', year: '2026', name: 'HyPLM-Flash', desc: { zh: '6.5 亿参数的蛋白质语言模型，给序列算表示，也能零样本给突变打分。团队自己的评测里，ProteinGym 零样本相关系数 0.409，和 ESM-2 650M、ESM C 600M 统计上分不出高下；长处是快，一张 H20 上每秒约 13 万个残基。', en: 'A protein language model of 650 million parameters that turns sequences into representations and scores mutations zero-shot. In the team\'s own evaluation its zero-shot correlation on ProteinGym is 0.409, statistically tied with ESM-2 650M and ESM C 600M; its strength is speed, about 130,000 residues a second on one H20.' }, lic: { zh: 'MIT（这个子目录自己的 LICENSE；仓库其余部分是 Apache 2.0）', en: 'MIT (its folder has its own LICENSE; the rest of the repository is Apache 2.0)' }, links: [['code', 'https://github.com/Tencent-Hunyuan/Hyra-results/tree/main/AI4Science/hyplm_flash'], ['weights', 'https://github.com/Tencent-Hunyuan/Hyra-results/releases/tag/hyplm-flash-weights']] },
        { id: 'iggm', kind: 'bio', use: 'open', year: '2025', name: 'IgGM', desc: { zh: '抗体和纳米抗体的生成模型：按抗原和表位同时给出序列和结构，也做亲和力成熟、人源化、逆设计和复合物预测；1.5 版（2026-12-11）可以用 pip 装。预印本里对 PD-L1、TNF、IL-33 等抗原做了体外实验。', en: 'A generative model for antibodies and nanobodies: given an antigen and epitope it returns sequence and structure together, and it also does affinity maturation, humanisation, inverse design and complex prediction; version 1.5 (2026-12-11) installs with pip. The preprint reports in vitro experiments on antigens such as PD-L1, TNF and IL-33.' }, lic: { zh: 'MIT（代码和模型参数）', en: 'MIT (code and weights)' }, links: [['paper', 'https://doi.org/10.1101/2025.09.12.675771'], ['code', 'https://github.com/TencentAI4S/IgGM'], ['weights', 'https://huggingface.co/Wolkenwandler/IgGM']] },
        { id: 'tfold', kind: 'bio', use: 'nc', year: '2024', name: 'tFold', desc: { zh: '抗体、抗体–抗原和 T 细胞受体复合物的结构预测。抗体和 T 细胞受体那一侧用蛋白质语言模型代替多序列比对，所以快，适合一次筛很多条抗体序列；抗原那一侧仍然要做比对。', en: 'Structure prediction for antibodies, antibody–antigen complexes and T-cell-receptor complexes. On the antibody and T-cell-receptor side a protein language model replaces the multiple sequence alignment, so it is fast enough to screen many antibody sequences; the antigen still needs its alignment.' }, lic: { zh: 'PolyForm Noncommercial 1.0.0：仅限非商业', en: 'PolyForm Noncommercial 1.0.0: non-commercial only' }, links: [['paper', 'https://doi.org/10.1038/s41467-025-67361-9'], ['code', 'https://github.com/TencentAI4S/tfold']] },
        { id: 'tencirchem', kind: 'qm', use: 'nc', year: '2023', name: 'TenCirChem', desc: { zh: '在普通计算机上模拟量子化学的变分量子算法：幺正耦合簇线路、带噪声的线路和量子动力学，也能把线路送上真的量子硬件。论文的例子是用 34 个量子比特的线路算 H₂O（6-31G(d)）的势能曲线。', en: 'Simulates variational quantum algorithms for chemistry on an ordinary computer: unitary coupled-cluster circuits, noisy circuits and quantum dynamics, and it can also send circuits to real quantum hardware. The paper\'s example is the potential-energy curve of H₂O in 6-31G(d) with a 34-qubit circuit.' }, lic: { zh: 'Academic Public License：学术非商用免费，商用要另取授权', en: 'Academic Public License: free for academic, non-commercial use; commercial use needs a separate licence' }, links: [['paper', 'https://doi.org/10.1021/acs.jctc.3c00319'], ['code', 'https://github.com/tencent-quantum-lab/TenCirChem']] },
      ],
    },
    {
      id: 'ibm', repo: 'GT4SD/gt4sd-core', country: { zh: '美国 · 瑞士', en: 'USA · Switzerland' },
      name: { zh: 'IBM', en: 'IBM' }, lab: 'IBM Research',
      glyph: 'GraniteChem · RXN',
      blurb: {
        zh: 'GraniteChem 是 2026 年 12 月放出的 8B 化学大模型，反应、逆合成、解谱和问答一起做；RXN 的在线服务 2026 年 10 月停了，换成能自己部署的 RXN-Sandbox；MoLFormer 是在十亿级 SMILES 上预训练的化学语言模型；GT4SD 把各家生成模型装进一个工具箱。',
        en: 'GraniteChem, released in December 2026, is an 8B chemistry model for reactions, retrosynthesis, spectra and questions; the hosted RXN service ended in October 2026 and was replaced by RXN-Sandbox, which you run yourself; MoLFormer is a chemical language model pre-trained on a billion SMILES; GT4SD packs many generative models into one toolkit.',
      },
      lead: {
        zh: 'IBM 苏黎世研究院和纽约的团队较早把语言模型用到化学上：Molecular Transformer 把反应预测当成“翻译”，RXN for Chemistry 曾是它的在线服务，2026-10-28 停止，现在要用得自己部署 RXN-Sandbox；MoLFormer 在十亿级分子上预训练，用于性质预测；最新的是 GraniteChem，一个 8B 模型同时做设计分子、反应预测、逆合成和核磁解谱；GT4SD 是和多所高校合作的生成模型工具箱（MIT 许可）。',
        en: 'IBM Research in Zurich and New York were early to apply language models to chemistry: Molecular Transformer treats reaction prediction as translation, and RXN for Chemistry served it online until 28 October 2026, after which it has to be run locally as RXN-Sandbox; MoLFormer is pre-trained on a billion molecules for property prediction; the newest is GraniteChem, one 8B model for molecular design, reaction prediction, retrosynthesis and NMR structure elucidation; GT4SD is a generative-model toolkit built with several universities (MIT licence).',
      },
      facts: [['2019', { zh: 'Molecular Transformer 发表', en: 'Molecular Transformer published' }], [{ zh: '11 亿', en: '1.1B' }, { zh: 'MoLFormer 预训练用的分子数', en: 'molecules used to pre-train MoLFormer' }], ['MIT', { zh: 'GT4SD 与 rxn4chemistry 的许可证', en: 'licence of GT4SD and rxn4chemistry' }]],
      site: [
        { zh: '讲解手册：化学信息学与反应预测', en: 'Handbook: cheminformatics and reaction prediction', href: '../../manual/index.html' },
        { zh: '科学大模型：更多化学语言模型和价格', en: 'Science LLMs: more chemical language models and prices', href: '../../scimodels/index.html' },
      ],
      items: [
        { id: 'rxn', kind: 'tool', use: 'open', year: '2019', name: 'RXN-Sandbox (RXN for Chemistry)', desc: { zh: '正向反应预测、单步逆合成和逆合成树，用 Molecular Transformer 一系的模型。原来的在线服务 RXN for Chemistry 已在 2026-10-28 终止，网页和接口都下线了（官方 Python 客户端的仓库说明）；接替它的 RXN-Sandbox 用 Docker 在自己的电脑上起一套，不用显卡也能跑，模型用 2025 年第二季度的 Pistachio 数据训练。', en: 'Forward reaction prediction, single-step retrosynthesis and retrosynthesis trees with models of the Molecular Transformer line. The hosted service, RXN for Chemistry, ended on 2026-10-28, web platform and APIs included (per the README of its official Python client); its replacement, RXN-Sandbox, runs in Docker on your own computer, without needing a GPU, with models trained on 2025 Q2 Pistachio data.' }, lic: { zh: '模型和代码 OpenMDW-1.1（可商用，再分发要附上许可和出处声明）', en: 'Models and code OpenMDW-1.1 (commercial use allowed; redistribution must carry the licence and origin notices)' }, links: [['paper', 'https://doi.org/10.1021/acscentsci.9b00576'], ['code', 'https://github.com/rxn4chemistry/rxn-sandbox'], ['docs', 'https://github.com/rxn4chemistry/rxn4chemistry']] },
        { id: 'granite-chem', kind: 'llm', use: 'open', year: '2026', name: 'GraniteChem', desc: { zh: '从 Granite-3.3-8B 后训练出来的 8B 化学模型（81.7 亿参数，2026-12-04 放上 Hugging Face）：一个模型做按蛋白质序列和性质要求设计分子、正向反应预测、逆合成、从 ¹H 和 ¹³C 谱解结构，以及化学问答。训练用了八百五十亿以上 token（先监督微调，再做带化学奖励的强化学习）。预印本里有一个实验案例：在选择性和可合成性的约束下，它为代谢功能障碍相关脂肪性肝病设计了两个化合物，其中一个在小鼠细胞（半数效应浓度 11.6 µM）和人细胞（12.7 µM）里都有剂量依赖的抗坏死性凋亡活性，作者称之为表型命中。直接测 RIPK3 时，两个化合物到 100 µM 都只有弱抑制，所以“别构调节 RIPK3”还是作者的假说。预印本，未经同行评议。', en: 'An 8B chemistry model post-trained from Granite-3.3-8B (8.17B parameters, uploaded to Hugging Face on 2026-12-04): one model for molecular design from a protein sequence and property constraints, forward reaction prediction, retrosynthesis, structure elucidation from ¹H and ¹³C NMR, and chemistry question answering. It was trained on over 85 billion tokens (supervised fine-tuning followed by reinforcement learning with shaped chemistry rewards). The preprint includes one experimental case study: under selectivity and synthesisability constraints it designed two compounds against metabolic dysfunction-associated steatotic liver disease, one of which showed dose-dependent anti-necroptotic activity in both mouse cells (EC₅₀ 11.6 µM) and human cells (12.7 µM); the authors call it a phenotypic hit. Tested on RIPK3 itself, both compounds inhibited it only weakly even at 100 µM, so allosteric modulation of RIPK3 remains the authors\' hypothesis. A preprint, not peer-reviewed.' }, lic: { zh: 'Apache 2.0（模型参数）', en: 'Apache 2.0 (weights)' }, links: [['paper', 'https://arxiv.org/abs/2612.15588'], ['weights', 'https://huggingface.co/ibm-research/granite-chem'], ['code', 'https://github.com/ai4sd/llm-chem-bench'], ['demo', 'https://huggingface.co/spaces/jannisborn/GraniteChem']] },
        { id: 'molformer', kind: 'model', use: 'open', year: '2022', name: 'MoLFormer', desc: { zh: '线性注意力的 Transformer，在 11 亿个分子的 SMILES 上自监督预训练，微调后做性质预测。', en: 'A linear-attention Transformer pre-trained self-supervised on SMILES of 1.1 billion molecules, fine-tuned for property prediction.' }, lic: 'Apache 2.0', links: [['paper', 'https://doi.org/10.1038/s42256-022-00580-7'], ['code', 'https://github.com/IBM-Labs/molformer']] },
        { id: 'gt4sd', kind: 'gen', use: 'open', year: '2023', name: 'GT4SD', desc: { zh: '科学发现的生成模型工具箱：分子、材料、蛋白质的生成模型统一接口，可以直接推理或再训练。', en: 'Generative Toolkit for Scientific Discovery: one interface to generative models for molecules, materials and proteins, for inference or retraining.' }, lic: 'MIT', links: [['paper', 'https://doi.org/10.1038/s41524-023-01028-1'], ['code', 'https://github.com/GT4SD/gt4sd-core']] },
        { id: 'fm4m', kind: 'model', use: 'open', year: '2024', name: 'FM4M', desc: { zh: '材料与分子的基础模型合集（SMILES、SELFIES、分子图等多种表示），可以组合成多视图模型。', en: 'A family of foundation models for materials and molecules over several representations (SMILES, SELFIES, graphs), combinable into multi-view models.' }, lic: { zh: 'Apache 2.0（仓库已归档）', en: 'Apache 2.0 (repository archived)' }, links: [['code', 'https://github.com/IBM-Labs/materials']] },
      ],
    },
    {
      id: 'baidu', repo: 'PaddlePaddle/PaddleHelix', country: { zh: '中国', en: 'China' },
      name: { zh: '百度', en: 'Baidu' }, lab: { zh: '百度螺旋桨 PaddleHelix', en: 'Baidu PaddleHelix' },
      glyph: 'HelixFold3',
      blurb: {
        zh: '飞桨上的生物计算平台 PaddleHelix，核心是 HelixFold 系列结构预测模型；HelixFold3 复现了 AlphaFold 3 一类的复合物预测，有在线服务；开放的代码和参数只许非商业使用。',
        en: 'PaddleHelix, the biocomputing platform on PaddlePaddle, centres on the HelixFold structure-prediction models; HelixFold3 reproduces AlphaFold 3-style complex prediction and has an online service; the open code and weights are for non-commercial use only.',
      },
      lead: {
        zh: '百度的螺旋桨 PaddleHelix 把药物研发和蛋白质结构的模型放在飞桨（PaddlePaddle）框架上。HelixFold3 预测蛋白质、核酸和小分子的复合物，技术报告里和 AlphaFold 3 做了对比；PaddleHelix 仓库里还有分子性质预测和药物–靶点相互作用的模型。许可要留意：仓库的许可证是 CC BY-NC-SA 4.0，HelixFold3 另有自己的使用条款，两者都不许商用。',
        en: 'Baidu\'s PaddleHelix puts drug-discovery and protein-structure models on the PaddlePaddle framework. HelixFold3 predicts complexes of proteins, nucleic acids and small molecules, compared with AlphaFold 3 in its technical report; the PaddleHelix repository also has molecular property and drug–target interaction models. Mind the terms: the repository\'s licence is CC BY-NC-SA 4.0 and HelixFold3 has terms of use of its own, and neither allows commercial use.',
      },
      facts: [['HelixFold3', { zh: '生物分子复合物结构预测', en: 'biomolecular complex structure prediction' }], ['PaddlePaddle', { zh: '飞桨深度学习框架', en: 'deep learning framework' }]],
      site: [
        { zh: 'AI 蛋白质设计 · 折叠问题和 AlphaFold，以及 Protenix、Chai-1、HelixFold3 这些开放的复现', en: 'AI Protein Design · the folding problem and AlphaFold, and open reimplementations such as Protenix, Chai-1 and HelixFold3', href: '../../protein-design/index.html#c-fold' },
        { zh: '量子生物学展馆的结构馆', en: 'The structure gallery in the Quantum Biology pavilion', href: '../../quantum/biology/index.html' },
      ],
      items: [
        { id: 'helixfold3', kind: 'bio', use: 'nc', year: '2024', name: 'HelixFold3 · HelixFold3.2', desc: { zh: '预测蛋白质、核酸、配体组成的复合物结构；开源推理代码，另有在线服务。HelixFold3.2 在 2025-07-23 发布，仓库说它在蛋白质相关任务和结构质量上比 HelixFold3 有明显改进。', en: 'Predicts structures of complexes of proteins, nucleic acids and ligands; open inference code plus an online service. HelixFold3.2 was released on 2025-07-23 and the repository reports clear improvements over HelixFold3 on protein-related tasks and structural quality.' }, lic: { zh: '代码和模型参数只许个人和非营利机构非商业使用（仓库里 helixfold3 的使用条款：禁止商用、禁止并入未经授权的自动化系统、要署名、衍生作品沿用同样条款）；商用要联系作者，或用官方的付费接口和服务', en: 'Code and weights are for non-commercial use by individuals and non-commercial organisations only (the HelixFold3 terms of use in the repository: no commercial use, no incorporation into unauthorised automated systems, attribution required, derivative works under the same terms); commercial use needs a licence from the authors, or the official paid API and service' }, links: [['paper', 'https://arxiv.org/abs/2408.16975'], ['code', 'https://github.com/PaddlePaddle/PaddleHelix']] },
        { id: 'paddlehelix', kind: 'tool', use: 'nc', year: '', name: 'PaddleHelix', desc: { zh: '生物计算工具集：分子表示与性质预测、药物–靶点相互作用、蛋白质结构，基于飞桨。', en: 'A biocomputing toolkit on PaddlePaddle: molecular representation and properties, drug–target interaction and protein structure.' }, lic: { zh: '仓库的 LICENSE 是 CC BY-NC-SA 4.0：署名、非商业、衍生作品沿用同样条款', en: 'The repository\'s LICENSE is CC BY-NC-SA 4.0: attribution, non-commercial, share-alike' }, links: [['code', 'https://github.com/PaddlePaddle/PaddleHelix']] },
      ],
    },
    {
      id: 'orbital', repo: 'orbital-materials/orb-models', country: { zh: '英国 · 美国', en: 'UK · USA' },
      name: { zh: 'Orbital Materials', en: 'Orbital Materials' }, lab: 'Orbital Materials',
      glyph: 'Orb-v3',
      blurb: {
        zh: '一家做材料的初创公司，开源了 Orb 系列通用机器学习势和算分子的 OrbMol（都是 Apache 2.0，可以商用），重点在速度。2026 年 12 月宣布的第四代不开放。',
        en: 'A materials start-up that open-sourced the Orb universal machine-learning potentials and OrbMol for molecules (all Apache 2.0, commercial use allowed), with the emphasis on speed. The fourth generation, announced in December 2026, is not open.',
      },
      lead: {
        zh: 'Orbital Materials 用自己的模型设计吸附剂和催化剂，同时把 Orb 原子模型开源。Orb-v3 提供不同精度和速度的几个版本（保守力或直接预测力、不同的邻居数），论文报告延迟降低十倍以上、内存降低八倍以上，pip 安装后作为 ASE 计算器用。和 UMA 相比，它的许可更宽松（Apache 2.0，模型参数也开放下载），适合需要商用的项目。精度上它已经不在最前面：2026-12-23 按 Matbench Discovery 的数据算，Orb-v3 的综合分 0.890，在 67 个在榜模型里排第 24。公司（现在叫 Orbital Industries）2026 年 12 月 3 日用博客宣布了 Orb-v4 和 OrbMol-v4，9 日和 15 日又宣布了用耦合簇和 r²SCAN 数据微调的版本，都没有论文、代码和参数，只能在它的 CurieOS 平台排队申请，成绩也只有公司自己的说法，所以这里不收；orb-models 仓库里最新的仍是 OrbMol-v2。',
        en: 'Orbital Materials designs sorbents and catalysts with its own models and open-sources the Orb atomistic models. Orb-v3 comes in several speed–accuracy variants (conservative or direct forces, different neighbour limits); the paper reports over 10× lower latency and over 8× lower memory; pip install and use as an ASE calculator. Compared with UMA its licence is more permissive (Apache 2.0, weights downloadable too), which suits commercial projects. In accuracy it is no longer at the front: computed from the Matbench Discovery data on 2026-12-23, Orb-v3 has a combined score of 0.890, 24th of the 67 models on the board. The company (now Orbital Industries) announced Orb-v4 and OrbMol-v4 in a blog post on 3 December 2026, and versions fine-tuned on coupled-cluster and r²SCAN data on 9 and 15 December, all without a paper, code or weights; access is through a waiting list for its CurieOS platform and the scores are the company\'s own, so they are not listed here. The newest model in the orb-models repository is still OrbMol-v2.',
      },
      facts: [['Apache 2.0', { zh: '代码和模型参数', en: 'code and weights' }], ['10×', { zh: 'Orb-v3 论文报告的延迟降低', en: 'latency reduction reported for Orb-v3' }], ['OrbMol-v2', { zh: '开放的最新一代（2026-05），算分子，带电荷和自旋', en: 'the newest open generation (May 2026), for molecules with charge and spin' }]],
      site: [{ zh: '模型接口：和 UMA、MACE 的结果对照', en: 'Model API: compare with UMA and MACE results', href: '../../models/index.html' }],
      items: [
        { id: 'orbmol', kind: 'model', use: 'open', year: '2026', name: 'OrbMol · OrbMol-v2', desc: { zh: 'Orb 一系里算分子的那一支，要给出总电荷和自旋多重度。第一版（2025-08）架构和 Orb-v3 相近，在 OMol25（ωB97M-V/def2-TZVPD）上训练，只有非周期的体系。OrbMol-v2（2026-05，orb-models 0.7.0）加了学出来的每原子电荷和长程库仑项，训练数据多了聚合物的 OPoly26，周期和非周期体系都能算；仓库说它在 GSCDB138 上的归一化误差比从 6.05 降到 1.62。仓库也提醒：这些每原子电荷是只凭能量和力拟合出来的，不要直接当真实电荷用。', en: 'The molecular branch of the Orb family, which needs the total charge and spin multiplicity as inputs. The first version (August 2025) is architecturally close to Orb-v3 and trained on OMol25 (ωB97M-V/def2-TZVPD), non-periodic systems only. OrbMol-v2 (May 2026, orb-models 0.7.0) adds learned per-atom charges and a long-range Coulomb term, adds the polymers of OPoly26 to the training data, and handles periodic and non-periodic systems; the repository reports the normalised error ratio on GSCDB138 falling from 6.05 to 1.62. It also cautions that the per-atom charges come only from fitting energies and forces and should not be taken as physical charges.' }, lic: 'Apache 2.0', links: [['code', 'https://github.com/orbital-materials/orb-models'], ['docs', 'https://github.com/orbital-materials/orb-models/blob/main/MODELS.md'], ['weights', 'https://huggingface.co/Orbital-Materials/orbmol-v2']] },
        { id: 'orb-v3', kind: 'model', use: 'open', year: '2025', name: 'Orb-v3', desc: { zh: '通用原子间势，有保守与直接预测力两类、多种邻居上限的版本，面向大规模模拟。', en: 'Universal interatomic potentials in conservative and direct-force variants with several neighbour limits, built for large-scale simulation.' }, lic: 'Apache 2.0', links: [['paper', 'https://arxiv.org/abs/2504.06231'], ['code', 'https://github.com/orbital-materials/orb-models']] },
        { id: 'orb-v2', kind: 'model', use: 'open', year: '2024', name: 'Orb · Orb-v2', desc: { zh: '第一代 Orb：不强制等变、靠数据增强学旋转不变性，用速度换来很大的模拟规模。', en: 'The first Orb models: no built-in equivariance, rotation invariance learned through augmentation, trading strictness for speed and scale.' }, lic: 'Apache 2.0', links: [['paper', 'https://arxiv.org/abs/2410.22570'], ['code', 'https://github.com/orbital-materials/orb-models']] },
      ],
    },
    {
      id: 'chai', repo: 'chaidiscovery/chai-lab', country: { zh: '美国', en: 'USA' },
      name: { zh: 'Chai Discovery', en: 'Chai Discovery' }, lab: 'Chai Discovery',
      glyph: 'Chai-1',
      blurb: {
        zh: '做 AI 药物发现的初创公司，Chai-1 是多模态生物分子结构预测模型，可以只给单条序列运行；网页版免费（论文说明包括商业药物研发），但 2027-02-01 关停。',
        en: 'An AI drug-discovery start-up; Chai-1 is a multimodal biomolecular structure model that can run from a single sequence; its web app is free (including, per the paper, for commercial drug discovery) but closes on 1 February 2027.',
      },
      lead: {
        zh: 'Chai-1 和 AlphaFold 3 做同一件事：预测蛋白质、小分子、核酸和修饰组成的复合物。它可以不依赖多序列比对（MSA）运行，还能接受实验约束（比如交联或口袋残基）。论文发布时，模型参数和推理代码限非商业使用；现在仓库写明代码和模型参数都是 Apache 2.0，学术和商业（含药物研发）都可以用（2026-12-23 核对）。后来的 Chai-2、Chai-3 没有放出参数，所以不在这里。',
        en: 'Chai-1 does what AlphaFold 3 does: predicts complexes of proteins, small molecules, nucleic acids and modifications. It can run without multiple sequence alignments and accepts experimental restraints (such as cross-links or pocket residues). At release the weights and inference code were for non-commercial use; the repository now states that both code and weights are Apache 2.0, for academic and commercial use including drug discovery (checked 2026-12-23). The later Chai-2 and Chai-3 have no released weights, so they are not here.',
      },
      facts: [[{ zh: '单序列', en: 'Single sequence' }, { zh: '不用 MSA 也能运行，保留大部分精度', en: 'runs without an MSA, keeping most of its accuracy' }], [{ zh: '约束', en: 'Restraints' }, { zh: '可以加入实验约束，提升两位数百分点', en: 'experimental restraints add double-digit points' }]],
      site: [
        { zh: 'AI 蛋白质设计 · 折叠问题和 AlphaFold，以及 Protenix、Chai-1、HelixFold3 这些开放的复现', en: 'AI Protein Design · the folding problem and AlphaFold, and open reimplementations such as Protenix, Chai-1 and HelixFold3', href: '../../protein-design/index.html#c-fold' },
        { zh: '量子生物学展馆的结构馆', en: 'The structure gallery in the Quantum Biology pavilion', href: '../../quantum/biology/index.html' },
      ],
      items: [
        { id: 'chai-1', kind: 'bio', use: 'open', year: '2024', name: 'Chai-1', desc: { zh: '多模态复合物结构预测，支持单序列模式和实验约束；有网页版可以直接提交，公司的通知说 2027-02-01 关停，在那之前免费，之后要自己跑代码。', en: 'Multimodal complex structure prediction with single-sequence mode and experimental restraints; a web app takes jobs directly, but the company\'s notice says it shuts down on 1 February 2027 (free until then), after which you run the code yourself.' }, lic: { zh: 'Apache 2.0（代码和模型参数）', en: 'Apache 2.0 (code and weights)' }, links: [['paper', 'https://doi.org/10.1101/2024.10.10.615955'], ['code', 'https://github.com/chaidiscovery/chai-lab'], ['demo', 'https://lab.chaidiscovery.com/']] },
      ],
    },
    {
      id: 'rowan', repo: 'rowansci/egret-public', country: { zh: '美国', en: 'USA' },
      name: { zh: 'Rowan', en: 'Rowan' }, lab: 'Rowan Scientific',
      glyph: 'Egret-1',
      blurb: {
        zh: '计算化学云平台 Rowan 开源了 Egret-1 系列神经网络势（MIT），针对生物有机分子；本站 AI 实验室的第一层筛选就是在 Rowan 云端跑 UMA。',
        en: 'The computational-chemistry cloud Rowan open-sourced the Egret-1 neural network potentials (MIT) for bioorganic molecules; the first screening tier of this site\'s AI Lab runs UMA on Rowan\'s cloud.',
      },
      lead: {
        zh: 'Rowan 是一个面向化学家的计算平台：在网页里提交构象搜索、pKa、能垒、溶解度等计算，背后混合使用 DFT、半经验方法和机器学习势。它开源的 Egret-1 系列是基于 MACE 架构的大型预训练神经网络势，面向主族、有机和生物分子化学；论文报告在二面角扫描、构象排序和几何优化上达到或超过常用量子化学方法，速度快几个数量级。',
        en: 'Rowan is a computing platform for chemists: submit conformer searches, pKa, barriers, solubility and more in the browser, run by a mix of DFT, semi-empirical methods and machine-learning potentials. Its open Egret-1 models are large pre-trained neural network potentials on the MACE architecture for main-group, organic and biomolecular chemistry; the paper reports matching or beating routine quantum-chemical methods on torsion scans, conformer ranking and geometry optimisation at orders-of-magnitude lower cost.',
      },
      facts: [['MIT', { zh: 'Egret-1 的许可证', en: 'Egret-1 licence' }], [{ zh: 'AI 实验室', en: 'AI Lab' }, { zh: '本站在用 Rowan 云端的 UMA', en: 'this site uses UMA on Rowan\'s cloud' }]],
      site: [{ zh: 'AI 实验室：第一层用 Rowan 上的 UMA 筛选', en: 'AI Lab: tier 1 screens with UMA on Rowan', href: '../../lab/index.html#method' }],
      items: [
        { id: 'egret-1', kind: 'model', use: 'open', year: '2025', name: 'Egret-1', desc: { zh: '基于 MACE 架构的预训练神经网络势，面向主族、有机和生物分子体系，有几个不同的版本。', en: 'Pre-trained neural network potentials on the MACE architecture for main-group, organic and biomolecular systems, in several variants.' }, lic: 'MIT', links: [['paper', 'https://arxiv.org/abs/2504.20955'], ['code', 'https://github.com/rowansci/egret-public']] },
        { id: 'rowan', kind: 'tool', use: 'service', year: '', name: 'Rowan', desc: { zh: '网页里的计算化学工作台，有免费额度；构象、pKa、反应能垒、光谱等工作流，也有 Python API。', en: 'A computational-chemistry workbench in the browser with a free tier: workflows for conformers, pKa, barriers, spectra and more, plus a Python API.' }, lic: { zh: '商业服务', en: 'Commercial service' }, links: [['site', 'https://rowansci.com/']], used: true },
      ],
    },
    {
      id: 'shlab', repo: 'InternLM/Sage-S2.1-Flash', country: { zh: '中国', en: 'China' },
      name: { zh: '上海人工智能实验室', en: 'Shanghai AI Laboratory' }, lab: 'InternLM · 书生',
      glyph: 'Sage S2.1 Flash',
      blurb: {
        zh: '书生（InternLM）系列的出品方。2026 年 11 月开源的书生 S2.1 Flash（Sage-S2.1-Flash）是能读分子图、晶体结构和蛋白质结构的科学多模态大模型，代码和模型参数都是 MIT 许可。',
        en: 'The lab behind the InternLM (书生) family. Sage-S2.1-Flash, open-sourced in November 2026, is a scientific multimodal model that reads molecular graphs, crystal structures and protein structures; code and weights are MIT-licensed.',
      },
      lead: {
        zh: '这一馆和别家不同：放的不是原子模型，而是会读科学数据的大语言模型。书生 S2.1 Flash（Sage-S2.1-Flash）是 320B 总参数、每个 token 激活 18B 的多模态混合专家模型，用的是 GLM-5.3-Flash 的架构，bf16 权重约 645 GB，另有 FP8 版。模型卡说它能接收十多种科学输入，例子是分子图、晶体结构、蛋白质序列和三维结构，这些输入经单独的 Sage SciPerception 编码器转进模型；它还把科学数据理解和检索、编程、工具调用连在一起，会调用专业软件做分析，再对照中间输出和可视化反馈检查结果、调整下一步。官方模型卡列出的成绩（厂商自报，没有公开评测记录）：MLE-bench Lite 90.3，排第一（DeepSeek-V4.1-Flash-1017 是 89.2）；OfficeQA Pro 72.2、Harvey LAB 25.0、SpreadsheetBench 2 37.1 也排第一；但在 SWE-bench Pro 上是 60.6，Claude Opus 5 是 76.5。网上流传的“推理成本约为别家的十分之一”“自我进化”等说法，官方模型卡里没有，这里不写（2026-11-16 按官方模型卡核对）。',
        en: 'This pavilion is different from the others: not atomistic models but large language models that read scientific data. Sage-S2.1-Flash (书生 S2.1 Flash) is a multimodal mixture-of-experts model with 320B total and 18B active parameters per token, on the GLM-5.3-Flash architecture; the bf16 weights are about 645 GB, with an FP8 version too. The model card says it takes more than ten kinds of scientific input, for example molecular graphs, crystal structures, and protein sequences and 3D structures, fed in through a separate Sage SciPerception encoder; it ties scientific-data understanding to retrieval, programming and tool use, running specialised software and checking results against intermediate outputs and visual feedback before deciding the next step. Scores on the official model card (vendor-reported, no published evaluation logs): first on MLE-bench Lite with 90.3 (DeepSeek-V4.1-Flash-1017: 89.2), and first on OfficeQA Pro 72.2, Harvey LAB 25.0 and SpreadsheetBench 2 37.1; on SWE-bench Pro it scores 60.6 against 76.5 for Claude Opus 5. Claims circulating online, such as "about a tenth of the inference cost" or "self-evolving", are not on the official model card and are left out here (checked against the official card on 2026-11-16).',
      },
      facts: [['320B', { zh: '总参数，每个 token 激活 18B', en: 'total parameters, 18B active per token' }], ['90.3', { zh: 'MLE-bench Lite，官方模型卡自报，排第一', en: 'MLE-bench Lite, self-reported on the official card, first place' }], ['MIT', { zh: '代码和模型参数', en: 'code and weights' }]],
      site: [{ zh: '科学大模型：书生 Intern-S1、S1-Pro、S2 的规模、许可和接入方式', en: 'Scientific models: size, licence and access for Intern-S1, S1-Pro and S2', href: '../../scimodels/index.html#m-intern-s2' }, { zh: '开源代码台：给计算化学程序写输入、读输出，正好是这类模型调用工具时要做的事', en: 'Code Desk: writing inputs and reading outputs for chemistry codes, the kind of tool work these models do', href: '../../code/index.html' }],
      items: [
        { id: 'sage-s2-1-flash', kind: 'llm', use: 'open', year: '2026', name: 'Sage-S2.1-Flash（书生 S2.1 Flash）', desc: { zh: '320B 总参数、激活 18B 的科学多模态混合专家模型（GLM-5.3-Flash 架构）。能读分子图、晶体结构、蛋白质序列和三维结构等十多种科学输入，会调用工具并对照中间结果检查。模型卡自报 MLE-bench Lite 90.3，排第一。', en: 'A scientific multimodal mixture-of-experts model, 320B total and 18B active (GLM-5.3-Flash architecture). Reads more than ten kinds of scientific input such as molecular graphs, crystal structures and protein sequences and 3D structures, uses tools and checks against intermediate results. Self-reported 90.3 on MLE-bench Lite, first place.' }, lic: { zh: 'MIT（代码和模型参数）', en: 'MIT (code and weights)' }, links: [['paper', 'https://arxiv.org/abs/2611.21072'], ['weights', 'https://huggingface.co/internlm/Sage-S2.1-Flash'], ['modelscope', 'https://modelscope.cn/models/Shanghai_AI_Laboratory/Sage-S2.1-Flash'], ['code', 'https://github.com/InternLM/Sage-S2.1-Flash'], ['site', 'https://internlm.github.io/Sage-S2.1-Flash/']] },
        { id: 'sage-sciperception', kind: 'tool', use: 'open', year: '2026', name: 'Sage-SciPerception（书生·元征）', desc: { zh: '书生 S2.1 Flash 读科学数据那一层，单独放出来：按“模态 + 任务 + 语言模型版本”分开的一组投影器（projector），把晶体结构、谱图、生物序列、显微图像、时间序列等编码后映射进语言模型的输入空间，再由语言模型回答。模型卡给的成绩逐项写明用哪个检查点算的（例如 JARVIS-DFT 形成能、QM9S 由谱图认结构 Acc@1 49.75 %、MassSpecGym 串联质谱检索 Acc@1 36.08 %），也写明各行的指标不一样（例如 JARVIS-DFT 那一行的 MAD/MAE 是比值，越大越好）。', en: 'The layer with which Sage S2.1 Flash reads scientific data, released on its own: a set of projectors organised by modality, task and language-model version that encode crystal structures, spectra, biological sequences, micrographs, time series and more, and map them into the language model\'s input space for it to answer from. The model card names the checkpoint behind every score (for example JARVIS-DFT formation energy, 49.75 % Acc@1 for structure identification from QM9S spectra, 36.08 % Acc@1 for tandem-mass-spectrum retrieval on MassSpecGym) and states that the metrics differ from row to row (in the JARVIS-DFT row, for instance, MAD/MAE is a ratio for which higher is better).' }, lic: { zh: 'Apache 2.0（上游数据集、基座语言模型和科学编码器各自另有许可）', en: 'Apache 2.0 (upstream datasets, base language models and scientific encoders keep their own licences)' }, links: [['weights', 'https://huggingface.co/internlm/Sage-SciPerception'], ['code', 'https://github.com/InternLM/Sage-SciPerception'], ['docs', 'https://internlm.github.io/Sage-SciPerception/']] },
        { id: 'intern-s2', kind: 'llm', use: 'open', year: '2026', name: 'Intern-S2', desc: { zh: '书生 S2 系列（35B、397B）：直接从科学文献的原始页面做视觉预训练，面向科学推理、多模态理解和长流程智能体任务；官方 API 可以直接接入智能体框架。', en: 'The Intern-S2 series (35B, 397B): visual pre-training directly on raw pages of scientific papers, for scientific reasoning, multimodal understanding and long-horizon agent tasks; the official API plugs into agent frameworks.' }, lic: 'Apache 2.0', links: [['weights', 'https://huggingface.co/collections/internlm/intern-s2'], ['code', 'https://github.com/InternLM/Intern-S1']] },
        { id: 'intern-s1', kind: 'llm', use: 'open', year: '2025', name: 'Intern-S1', desc: { zh: '科学多模态基础模型（约 241B 总参数、激活 28B），读论文里的图表和化学结构图，动态分词器原生处理分子式和蛋白序列；另有 8B 的 Intern-S1-mini 和万亿参数的 Intern-S1-Pro。', en: 'A scientific multimodal foundation model (about 241B total, 28B active) that reads figures and chemical structure drawings in papers, with a dynamic tokenizer that handles molecular formulas and protein sequences natively; also Intern-S1-mini (8B) and the trillion-parameter Intern-S1-Pro.' }, lic: 'Apache 2.0', links: [['paper', 'https://arxiv.org/abs/2508.15763'], ['weights', 'https://huggingface.co/internlm/Intern-S1'], ['code', 'https://github.com/InternLM/Intern-S1']] },
      ],
    },
    {
      id: 'sensetime', repo: 'OpenSenseNova/SenseNova-Loop', country: { zh: '中国', en: 'China' },
      name: { zh: '商汤科技', en: 'SenseTime' }, lab: 'SenseNova · 日日新',
      glyph: 'SenseNova-Loop-9B',
      blurb: {
        zh: '日日新（SenseNova）系列的出品方。2026 年 11 月 17 日开源的 SenseNova-Loop-9B 是 9B 参数、能看图的循环层语言模型，Apache 2.0 许可，4 位量化后约 4.9 GB，一张消费级显卡就能跑长上下文。',
        en: 'The company behind the SenseNova (日日新) family. SenseNova-Loop-9B, open-sourced on 17 November 2026, is a 9B looped-layer language model that also reads images; Apache 2.0, about 4.9 GB at 4-bit, so long contexts fit on one consumer GPU.',
      },
      lead: {
        zh: '这一馆放的是通用的多模态小模型，不是化学专用模型：收进来，是因为它小到能装进自己的电脑，适合给计算化学当本地助手（写输入、读输出、跑脚本），数据不出本机。SenseNova-Loop-9B 的“循环”是指同一组层算两遍：32 个解码层里，第 0–3 层算一遍，第 4–27 层用同一份权重连算两遍，第 28–31 层再算一遍，所以只存 32 层的参数，每次前向却执行 56 层，推理时相当于约 14.6B 参数的计算量；层与层之间用两路 mHC 残差连接。注意力是混合的，每四层里三层线性注意力、一层全注意力，上下文最长 512K token；输入可以是文字和图片，输出是文字。商汤模型卡列出的成绩（厂商自报，没有公开评测记录）：比 10 月 31 日的 Preview 版，NL2Repo 从 19.91 到 41.36，AutomationBench 从 14.33 到 36.67，GAIA 从 37.86 到 69.90，Terminal-Bench 2.1 从 40.45 到 59.55；和 Qwen3.8-27B 比，AutomationBench 同为 36.67，AIDABench 65.31 对 65.01，NL2Repo 41.36 对 44.60 还落后一点，宣传里的“和 27B 模型有竞争力”指的是这种互有胜负。模型卡自己列的不足：复杂指令跟随、编程和智能体任务表现不稳定，复杂网页生成还要人改。下面的用法照模型卡写（2026-12-23 按 Hugging Face 模型卡和 GitHub 核对）。',
        en: 'This pavilion holds a general multimodal small model, not a chemistry model: it is here because it is small enough for your own computer, which makes it a local assistant for computational chemistry (writing inputs, reading outputs, running scripts) without data leaving the machine. "Loop" means the same layers run twice: of 32 decoder layers, layers 0–3 run once, layers 4–27 run twice with the same weights, and layers 28–31 run once, so only 32 layers are stored but 56 are executed per forward pass, about 14.6B parameters\' worth of compute at inference; layers are joined by two-stream mHC residual connections. Attention is hybrid, three linear-attention layers and one full-attention layer in every four, with up to 512K tokens of context; input is text and images, output is text. Scores on SenseTime\'s model card (vendor-reported, no published evaluation logs): against the 31 October Preview, NL2Repo 19.91 to 41.36, AutomationBench 14.33 to 36.67, GAIA 37.86 to 69.90, Terminal-Bench 2.1 40.45 to 59.55; against Qwen3.8-27B, a tie on AutomationBench at 36.67, AIDABench 65.31 vs 65.01, and NL2Repo 41.36 vs 44.60, still a little behind, which is what "competitive with a 27B model" means here. Limitations the card lists itself: complex instruction following, uneven coding and agent performance, and complex web pages that still need human fixes. The usage below follows the model card (checked against the Hugging Face card and GitHub on 2026-12-23).',
      },
      facts: [['9B', { zh: '参数，推理时相当于约 14.6B', en: 'parameters, about 14.6B equivalent at inference' }], ['32 / 56', { zh: '存下的层 / 每次前向执行的层', en: 'stored layers / layers executed per forward pass' }], ['512K', { zh: 'token 上下文，文字和图片输入', en: 'tokens of context, text and image input' }], ['Apache 2.0', { zh: '代码和模型参数', en: 'code and weights' }]],
      site: [{ zh: '开源代码台：生成计算化学程序的输入、解读输出，可以和本地模型配合用', en: 'Code Desk: inputs and output reading for chemistry codes, a good partner for a local model', href: '../../code/index.html' }, { zh: '科学大模型：27 个模型的规模、许可和价格对比', en: 'Science LLMs: size, licence and prices for 27 models', href: '../../scimodels/index.html' }],
      items: [
        { id: 'sensenova-loop-9b', kind: 'mm', use: 'open', year: '2026', name: 'SenseNova-Loop-9B', desc: { zh: '9B 参数的循环层多模态语言模型：第 4–27 层共用权重算两遍，存 32 层、执行 56 层；混合注意力，最长 512K 上下文，读文字和图片。4 位量化权重约 4.9 GB，64K 上下文估计最少约 9 GiB 显存（4 位 KV 缓存）。下载不用登记，另有官方的 4 位 AWQ 和四档 GGUF。', en: 'A 9B looped-layer multimodal language model: layers 4–27 share weights and run twice, 32 stored, 56 executed; hybrid attention, up to 512K context, text and image input. 4-bit weights are about 4.9 GB; 64K context needs an estimated minimum of about 9 GiB of GPU memory (4-bit KV cache). No sign-up to download, and there are official 4-bit AWQ weights and four GGUF files.' }, lic: { zh: 'Apache 2.0（代码和模型参数）', en: 'Apache 2.0 (code and weights)' }, links: [['weights', 'https://huggingface.co/sensenova/SenseNova-Loop-9B'], ['modelscope', 'https://www.modelscope.cn/models/SenseNova/SenseNova-Loop-9B'], ['code', 'https://github.com/OpenSenseNova/SenseNova-Loop']] },
        { id: 'sensenova-loop-9b-preview', kind: 'mm', use: 'open', year: '2026', name: 'SenseNova-Loop-9B-Preview', desc: { zh: '10 月 31 日发布的预览版，同样两遍循环，训练上下文最长 262,144 token。下载不用登记；社区已经做了 GGUF、MLX 等量化版（不是商汤官方的）。正式版各项成绩都比它高，新项目用正式版。', en: 'The preview released on 31 October, also looping twice, trained on contexts up to 262,144 tokens. No sign-up to download; the community has made GGUF, MLX and other quantised versions (not official). The release beats it on every listed score, so new projects should use the release.' }, lic: 'Apache 2.0', links: [['weights', 'https://huggingface.co/sensenova/SenseNova-Loop-9B-Preview'], ['modelscope', 'https://modelscope.cn/models/SenseNova/SenseNova-Loop-9B-Preview'], ['code', 'https://github.com/OpenSenseNova/SenseNova-Loop']] },
      ],
      // 用法：照 Hugging Face 模型卡和两个推理引擎的合并请求（2026-12-23）。代码里的注释一律英文（<pre> 不翻译）
      howto: {
        title: { zh: '怎么用 SenseNova-Loop-9B', en: 'How to use SenseNova-Loop-9B' },
        intro: { zh: '模型卡核对过的环境是 Transformers 5.18.0、PyTorch 2.11.0、CUDA 13.0。加载要 trust_remote_code（模型结构的代码在仓库里），先读一遍再跑。vLLM 和 SGLang 的支持还在各自的合并请求里（2026-12-23 核对时都没有合并），要从源码装；模型卡说引擎版本会随模型更新，合并以后直接 pip 安装就行。', en: 'The model card was checked with Transformers 5.18.0, PyTorch 2.11.0 and CUDA 13.0. Loading needs trust_remote_code (the architecture code ships in the repository), so read it before running. vLLM and SGLang support still lives in pull requests (neither had been merged when checked on 2026-12-23) and has to be installed from source; the card says engine versions will be updated with the model, after which a plain pip install will do.' },
        steps: [
          { h: { zh: '1. 下载模型参数', en: '1. Download the weights' }, p: { zh: '直接下载就行，不用再登记账号信息（2026-12-23 核对）；在国内可以从魔搭下载。', en: 'Download straight away; agreeing to share your account details is no longer needed (checked 2026-12-23). ModelScope is the mirror for mainland China.' }, code: `# Hugging Face
pip install -U huggingface_hub
hf download sensenova/SenseNova-Loop-9B --local-dir SenseNova-Loop-9B

# or ModelScope
pip install -U modelscope
modelscope download --model SenseNova/SenseNova-Loop-9B --local_dir SenseNova-Loop-9B` },
          { h: { zh: '2. 用 Transformers 跑一问', en: '2. One question with Transformers' }, p: { zh: '一张显卡就够。enable_thinking=True 先想再答，改成 False 关掉思考；模型卡的例子用贪心解码。', en: 'One GPU is enough. enable_thinking=True thinks before answering; set it to False to turn thinking off. The card\'s example uses greedy decoding.' }, code: `pip install "transformers==5.18.0" accelerate safetensors

import torch
from transformers import AutoModelForCausalLM, AutoTokenizer

model_id = "SenseNova-Loop-9B"   # the folder from step 1
device = "cuda:0"
tok = AutoTokenizer.from_pretrained(model_id, trust_remote_code=True)
model = AutoModelForCausalLM.from_pretrained(
    model_id, trust_remote_code=True, dtype=torch.bfloat16,
    device_map={"": device}).eval()

messages = [{"role": "user", "content": "What is 13 times 7?"}]
inputs = tok.apply_chat_template(
    messages, add_generation_prompt=True, enable_thinking=True,
    return_dict=True, return_tensors="pt").to(device)
with torch.inference_mode():
    out = model.generate(**inputs, max_new_tokens=512, do_sample=False, use_cache=True)
print(tok.decode(out[0, inputs["input_ids"].shape[1]:], skip_special_tokens=True))` },
          { h: { zh: '3. 用 vLLM 开一个 OpenAI 兼容的服务（只读文字）', en: '3. An OpenAI-compatible server with vLLM (text only)' }, p: { zh: 'vLLM 的这个分支目前只支持文字输入，要读图片用下一步的 SGLang。下面第一条命令用官方的 4 位 AWQ 参数，一张显卡就够；第二条是没有量化的 BF16 参数，模型卡按四张卡写（--tensor-parallel-size 4），只有一张卡就改成 1。服务起来以后，任何 OpenAI 兼容的客户端都能连。', en: 'This branch of vLLM takes text only for now; for images use SGLang in the next step. The first command serves the official 4-bit AWQ weights on a single GPU; the second serves the unquantised BF16 weights, which the card writes for four GPUs (--tensor-parallel-size 4), so with one GPU set it to 1. Once the server is up, any OpenAI-compatible client can connect.' }, code: `git clone https://github.com/vllm-project/vllm.git
cd vllm
git fetch origin pull/64832/head
git checkout -b sensenova-loop FETCH_HEAD
python -m pip install -e .

# 4-bit weights, one GPU
vllm serve sensenova/SenseNova-Loop-9B-AWQ \\
  --served-model-name sensenova_loop \\
  --dtype bfloat16

# or the unquantised BF16 weights from step 1, four GPUs
vllm serve /path/to/SenseNova-Loop-9B \\
  --served-model-name sensenova_loop \\
  --tensor-parallel-size 4 \\
  --dtype bfloat16

# ask it something
curl http://localhost:8000/v1/chat/completions -H "Content-Type: application/json" -d '{
  "model": "sensenova_loop",
  "messages": [{"role": "user", "content": "Write an ORCA input for a B3LYP/def2-SVP optimisation of water."}]
}'` },
          { h: { zh: '4. 要读图片：用 SGLang；或者用 LightLLM', en: '4. To read images: SGLang; or LightLLM' }, p: { zh: 'SGLang 的合并请求支持文字、图片和视频，同样从源码装，图片放在 image_url 里；LightLLM 用官方 Docker 镜像，不用自己编译。', en: 'The SGLang pull request supports text, images and video; it also installs from source, and images are passed as image_url. LightLLM uses the official Docker image, no build needed.' }, code: `# SGLang
git clone https://github.com/sgl-project/sglang.git
cd sglang
git fetch origin pull/47281/head
git checkout -b sensenova-loop FETCH_HEAD
python -m pip install -e ./python
sglang serve --model-path /path/to/SenseNova-Loop-9B \\
  --served-model-name sensenova_loop --port 30000

# ask it about an image
curl http://localhost:30000/v1/chat/completions -H "Content-Type: application/json" -d '{
  "model": "sensenova_loop",
  "messages": [{"role": "user", "content": [
    {"type": "text", "text": "Describe this image in one sentence."},
    {"type": "image_url", "image_url": {"url": "https://example.com/spectrum.png"}}
  ]}]
}'

# LightLLM (four GPUs; change --tp for fewer)
docker pull ghcr.io/modeltc/lightllm:main
docker run --rm --gpus all --ipc=host -p 8000:8000 \\
  -v /path/to/SenseNova-Loop-9B:/model \\
  -e LOADWORKER=4 -e LIGHTLLM_TRITON_AUTOTUNE_LEVEL=1 \\
  ghcr.io/modeltc/lightllm:main \\
  python -m lightllm.server.api_server --model_dir /model \\
    --model_name SenseNova-Loop-9B --tp 4 --host 0.0.0.0 --port 8000` },
        ],
        mem: {
          h: { zh: '5. 显存不够时：4 位权重和低精度 KV 缓存', en: '5. Short on GPU memory: 4-bit weights and a low-precision KV cache' },
          p: { zh: '4 位量化后权重约 4.9 GB。下表是模型卡给的“估计最少显存”（4 位权重），不是某条命令的实测，也没写用哪个引擎。官方的量化版从 2026-11-18 起放在两个单独的仓库：SenseNova-Loop-9B-AWQ（4 位，另带一个加速生成用的 MTP 草稿头）和 SenseNova-Loop-9B-GGUF（BF16、Q8_0、Q5_K_M、Q4_K_M 四档，另加一个看图用的投影器）。GGUF 要用带 sensenova_loop 架构的 llama.cpp，相应的合并请求还没有合并。vLLM 里把 KV 缓存降到 8 位的通用参数是 --kv-cache-dtype fp8（vLLM 自己的参数，模型卡没写）。', en: '4-bit weights take about 4.9 GB. The table gives the card\'s "estimated minimum GPU memory" (4-bit weights), not a measurement of any particular command, and it names no engine. Since 2026-11-18 the official quantised versions have been in two repositories of their own: SenseNova-Loop-9B-AWQ (4-bit, with an MTP draft head that speeds up generation) and SenseNova-Loop-9B-GGUF (BF16, Q8_0, Q5_K_M and Q4_K_M, plus a projector for images). GGUF needs a llama.cpp build with the sensenova_loop architecture, whose pull request has not been merged yet. In vLLM the generic flag for an 8-bit KV cache is --kv-cache-dtype fp8 (a vLLM option, not from the model card).' },
          head: [{ zh: '上下文', en: 'Context' }, { zh: '8 位 KV 缓存', en: '8-bit KV cache' }, { zh: '4 位 KV 缓存', en: '4-bit KV cache' }],
          rows: [['64K', '~10 GiB', '~9 GiB'], ['128K', '~12 GiB', '~10 GiB'], ['256K', '~15 GiB', '~12 GiB']],
        },
      },
    },
  ],
};
