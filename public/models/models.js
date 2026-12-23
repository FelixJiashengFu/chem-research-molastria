/* 量子化学模型接口：站长电脑上的 16 个机器学习势、xTB 的 4 种方法和 OpenMM，经账号服务（/uma/*，在线模型 API v3）排队计算。
   一共七个窗口。这里的 GROUPS 是前六个，按模型类别分：① 带电荷与自旋的分子模型 ② 中性分子通用模型 ③ 有机分子力场
   ④ 分子性质模型 ⑤ 半经验量子化学（xTB）⑥ 蛋白质分子动力学（OpenMM）。⑦ 合金表面吸附结构（DBCata）是自成一体的面板，
   在 dbcata.js（EXTRA），这里只切换和转交 health。
   RDKit 与 lab/chem.js 共用。页面只决定能不能提交；次数、许可和每人一个任务由账号服务和站长电脑检查。 */
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const L = window.ChemLab;
  let R = null;
  const rdkit = L.loadRDKit().then((m) => { R = m; return m; });
  const KCAL = 23.0605; // kcal/mol per eV

  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.dataset.show = 'true';
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.dataset.show = 'false'; }, 2200);
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const a = document.createElement('textarea');
      a.value = text; document.body.append(a); a.select();
      try { document.execCommand('copy'); } finally { a.remove(); }
    }
    toast('已复制');
  }
  function save(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const store = { // visitor preferences only; storage may be off
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } }
  };

  // ── 模型（文案沿用 Meta 页的在线面板）─────────────────────────────────────
  const OFF = ['H', 'C', 'N', 'O', 'F', 'P', 'S', 'Cl', 'Br', 'I'];
  const OFF_ABOUT = 'MACE-OFF23 有机分子力场（在 SPICE 数据上训练，ωB97M-D3BJ），只算由 H C N O F P S Cl Br I 组成的中性闭壳层分子；small 最快，large 最准。';
  const OFF_FINE = 'MACE-OFF23 采用学术软件许可（ASL），只限学术、非商业研究；论文里请引用 Kovács et al., J. Am. Chem. Soc. 2025（MACE-OFF）。';
  const NEUTRAL_ONLY = '实测它对不同电荷态的能量差不可靠，所以在线只算中性闭壳层分子。';
  const OMOL = '在 OMol25（ωB97M-V/def2-TZVPD，1 亿多个 DFT 计算）上训练';
  const OMOL_DFT = 'OMol25 · ωB97M-V/def2-TZVPD';
  const fair = (name, about, cite, more = {}) => ({ name, tier: 'fair', elements: null, dft: OMOL_DFT, license: 'FAIR Chemistry License', about, ...more,
    // One literal, not two adjacent slots: i18n.js cannot tell where a model name with spaces ends.
    fine: `${name} 采用 FAIR Chemistry License：只用于合法用途，不得用于武器、军事等 Meta 可接受使用政策禁止的用途；论文里请注明 ${cite}。` });
  const xtb = (name, about, cite, more = {}) => ({ name, tier: 'open', elements: null, dft: '半经验紧束缚，参数拟合到 DFT 和实验数据', license: 'LGPL-3.0（xtb 程序）', about, ...more,
    fine: `${name} 由开源程序 xtb（grimme-lab/xtb，LGPL-3.0）计算；论文里请引用 ${cite}。` });
  const UMA_CITE = 'UMA（Meta FAIR Chemistry）', ALLSCAIP = 'AllScAIP 和 OMol25 数据集（Levine et al., 2025）', ESEN = 'eSEN 和 OMol25 数据集（Levine et al., 2025）';
  const AIMNET = ['H', 'B', 'C', 'N', 'O', 'F', 'Si', 'P', 'S', 'Cl', 'As', 'Se', 'Br', 'I'];
  const MODELS = {
    // AIMNet2 (isayevlab/aimnetcentral, MIT) in its own environment on the owner's computer. It reads the charge but
    // not the multiplicity, so it takes closed-shell molecules only (closed): ions yes, radicals no.
    aimnet2: { name: 'AIMNet2', tier: 'open', closed: true, elements: AIMNET, dft: 'ωB97M-D3(BJ)/def2-TZVPP', license: 'MIT',
      about: 'Isayev 组的 AIMNet2 神经网络势（ωB97M-D3 精度），覆盖 H B C N O F Si P S Cl As Se Br I 十四种元素，能算中性和带电荷的闭壳层分子（铵离子、羧酸根、两性离子都可以），速度很快。它只读总电荷、不读自旋多重度，所以不算自由基和开壳层分子，也就没有电离能、电子亲和能、自旋态能隙和键解离能；质子亲和能两边都是闭壳层，可以算。',
      fine: 'AIMNet2 采用 MIT 许可；论文里请引用 Anstine, Zubatyuk, Isayev, Chem. Sci. 2025, 16, 10228（AIMNet2）。' },
    'openmm-amber14': { name: 'OpenMM · Amber ff14SB + 隐式水', tier: 'open', elements: null, kind: 'ff', dft: 'Amber ff14SB 蛋白质力场 + GBSA-OBC2 隐式溶剂（经典力场，不是量子化学）', license: 'MIT（OpenMM、PDBFixer）',
      about: '开源分子模拟引擎 OpenMM 在站长电脑的显卡上跑蛋白质分子动力学：按 PDB 编号从 RCSB 取结构，PDBFixer 补齐缺失的原子和链内短缺口、加氢（pH 7），去掉配体和水，用 Amber ff14SB 力场和隐式水先能量最小化，再跑一段 Langevin 动力学。',
      fine: '论文里请引用 OpenMM 8（Eastman et al., J. Phys. Chem. B 2024）、Amber ff14SB（Maier et al., J. Chem. Theory Comput. 2015）和所用的 PDB 条目。' },
    'uma-s-1p2p1': fair('UMA-S 1.2.1', `Meta FAIR Chemistry 的通用原子模型，${OMOL}，支持电荷和自旋。实测水的垂直电离能偏低（6.4 eV，实验约 12.6 eV），极小分子的 IP / EA 请和 UMA-S 1.2 或 AllScAIP 对照。`, UMA_CITE),
    'uma-s-1p2': fair('UMA-S 1.2', `UMA-S 1.2.1 的上一版，${OMOL}，支持电荷和自旋。实测苯、乙醇、水的垂直电离能都接近实验值，可以用来对照 1.2.1 的 IP / EA；比 1.2.1 慢。`, UMA_CITE),
    'uma-s-1p2p1-ft-d4rev': fair('UMA-S 1.2.1 D4rev', 'UMA-S 1.2.1 按 ωB97M-D4rev 色散校正微调的分子专用版本，能量里含 D4 色散。和 1.2.1 一样，水这类极小分子的电离能偏低。', UMA_CITE, { dft: 'OMol25 结构按 ωB97M-D4rev 重算' }),
    'allscaip-md-conserving-all-omol': fair('AllScAIP-md 能量守恒型', `Meta 的 AllScAIP 中等模型，${OMOL}，力由能量求导，支持电荷和自旋；实测苯、乙醇、水的垂直电离能都接近实验值。`, ALLSCAIP),
    'allscaip-md-direct-all-omol': fair('AllScAIP-md 直接受力型', `Meta 的 AllScAIP 中等模型，${OMOL}，直接预测力（更快，但能量和力不严格守恒），支持电荷和自旋。`, ALLSCAIP, { direct: true }),
    'uma-s-1p1': fair('UMA-S 1.1', `较早的 UMA 版本，可作对照。${NEUTRAL_ONLY}`, UMA_CITE),
    'esen-sm-conserving-all-omol': fair('eSEN-sm 能量守恒型', `Meta 的 eSEN 小模型，${OMOL}，力由能量求导。${NEUTRAL_ONLY}`, ESEN),
    'esen-sm-direct-all-omol': fair('eSEN-sm 直接受力型', `Meta 的 eSEN 小模型，${OMOL}，直接预测力（能量和力不严格守恒）。${NEUTRAL_ONLY}`, ESEN, { direct: true }),
    'esen-md-direct-all-omol': fair('eSEN-md 直接受力型', `Meta 的 eSEN 中等模型，${OMOL}，直接预测力（能量和力不严格守恒）。${NEUTRAL_ONLY}`, ESEN, { direct: true }),
    'mace-omol-0': { name: 'MACE-OMOL-0', tier: 'asl', elements: null, dft: OMOL_DFT, license: '学术软件许可（ASL）',
      about: 'MACE 在 OMol25 上训练的模型，覆盖 83 种元素（H 到 Bi）。实测它对不同电荷态的能量差不可靠（水的垂直电离能只有 0.04 eV），所以在线只算中性闭壳层分子。',
      fine: 'MACE-OMOL-0 采用学术软件许可（ASL），只限学术、非商业研究；论文里请注明 MACE-OMOL-0 和 OMol25 数据集（Levine et al., 2025）。' },
    'mace-off23-small': { name: 'MACE-OFF23 small', tier: 'asl', elements: OFF, dft: 'SPICE · ωB97M-D3(BJ)/def2-TZVPPD', license: '学术软件许可（ASL）', about: OFF_ABOUT, fine: OFF_FINE },
    'mace-off23-medium': { name: 'MACE-OFF23 medium', tier: 'asl', elements: OFF, dft: 'SPICE · ωB97M-D3(BJ)/def2-TZVPPD', license: '学术软件许可（ASL）', about: OFF_ABOUT, fine: OFF_FINE },
    'mace-off23-large': { name: 'MACE-OFF23 large', tier: 'asl', elements: OFF, dft: 'SPICE · ωB97M-D3(BJ)/def2-TZVPPD', license: '学术软件许可（ASL）', about: OFF_ABOUT, fine: OFF_FINE },
    'ani-2x': { name: 'ANI-2x', tier: 'fair', elements: ['H', 'C', 'N', 'O', 'F', 'S', 'Cl'], dft: 'ωB97X/6-31G*', license: 'MIT',
      about: 'ANI-2x 神经网络势（ωB97X/6-31G*），只算由 H C N O F S Cl 组成的中性闭壳层分子，速度很快。对所有人免费，和 UMA、OMol25 模型共用每天的次数。',
      fine: 'ANI-2x 采用 MIT 许可；论文里请引用 Devereux et al., J. Chem. Theory Comput. 2020。' },
    // xTB: grimme-lab/xtb (LGPL-3.0) on the owner's CPU. Its IP / EA are several eV off, so window ⑤ has no ipea.
    'gfn2-xtb': xtb('GFN2-xTB', 'Grimme 组的半经验紧束缚方法 GFN2-xTB（xtb 程序），几乎覆盖整张周期表，支持电荷和自旋；比机器学习势慢一些，但物理图像清楚，是结构优化、构象搜索和预筛选的常用方法。单点和优化的结果还给出 HOMO–LUMO 能隙、偶极矩和每个原子的部分电荷。', 'Bannwarth, Ehlert, Grimme, J. Chem. Theory Comput. 2019（GFN2-xTB）'),
    'gfn2-xtb-alpb-water': xtb('GFN2-xTB（ALPB 水）', 'GFN2-xTB 加上 ALPB 隐式溶剂模型（水）：模拟水溶液里的分子，离子和极性分子的结构与能量差会和气相明显不同。', 'Bannwarth et al. 2019（GFN2-xTB）和 Ehlert et al., J. Chem. Theory Comput. 2021（ALPB）'),
    'gfn1-xtb': xtb('GFN1-xTB', 'GFN2-xTB 的上一代，参数化方式不同，可以作对照；含卤键校正，对部分过渡金属和主族化合物的结构更稳。支持电荷和自旋。', 'Grimme, Bannwarth, Shushkov, J. Chem. Theory Comput. 2017（GFN1-xTB）'),
    'gfn-ff': xtb('GFN-FF', '和 GFN 系列同源的通用力场：几乎覆盖整张周期表，比 GFN2-xTB 快一到两个数量级，适合大分子和快速预优化；没有电子结构，所以只算中性闭壳层分子，也不给能隙。', 'Spicher, Grimme, Angew. Chem. Int. Ed. 2020（GFN-FF）', { dft: '通用力场，按 GFN 系列的思路参数化' }),
    'mace-mdp': { name: 'MACE-MDP', tier: 'asl', elements: OFF, dft: 'SPICE-α · ωB97M-D3BJ/def2-TZVPP', license: '学术软件许可（ASL）',
      about: '预测分子的偶极矩和完整的极化率张量（在 SPICE-α 上训练，ωB97M-D3BJ/def2-TZVPP）。它本身不算能量和力，所以先用 MACE-OFF23 medium 优化结构，再在这个结构上预测；红外与拉曼光谱用 MACE-OFF23 medium 的振动模式加上 MACE-MDP 的偶极矩和极化率导数。只算由 H C N O F P S Cl Br I 组成的中性闭壳层分子。',
      fine: 'MACE-MDP 采用学术软件许可（ASL），只限学术、非商业研究；论文里请引用 MACE-MDP（ChemRxiv，doi:10.26434/chemrxiv.15000716）；结构来自 MACE-OFF23 medium，同样适用 ASL。' }
  };
  const GEOM = ['sp', 'opt', 'freq', 'conf', 'scan', 'md', 'rxn', 'ts', 'neb'];
  const TS = window.MolAstriaTS; // ts-core.js: limits, checks and the profile of the two transition-state jobs
  const GROUPS = {
    charged: { name: '带电荷与自旋的分子模型', charged: true, models: ['uma-s-1p2p1', 'uma-s-1p2', 'uma-s-1p2p1-ft-d4rev', 'allscaip-md-conserving-all-omol', 'allscaip-md-direct-all-omol', 'aimnet2'], jobs: [...GEOM, 'ipea', 'spin', 'bde', 'pa', 'flow'],
      intro: '① 这些模型在 OMol25 的不同电荷态和自旋态上训练，实测电荷态之间的能量差可靠：可以算离子、自由基和开壳层分子，以及电离能、电子亲和能、自旋态能隙、键解离能和质子亲和能。AIMNet2 也算离子，但只算闭壳层分子（不算自由基）。' },
    neutral: { name: '中性分子通用模型', charged: false, models: ['uma-s-1p1', 'esen-sm-conserving-all-omol', 'esen-sm-direct-all-omol', 'esen-md-direct-all-omol', 'mace-omol-0'], jobs: GEOM,
      intro: '② 同样在 OMol25 上训练、覆盖 83 种元素，但实测它们给不同电荷态的能量差不可靠，所以只算中性闭壳层分子：结构、频率、构象、扫描、动力学、反应能和过渡态。带电荷或有未成对电子的分子请用窗口 ①。' },
    organic: { name: '有机分子力场', charged: false, models: ['mace-off23-small', 'mace-off23-medium', 'mace-off23-large', 'ani-2x', 'gfn-ff'], jobs: GEOM,
      intro: '③ 为有机分子训练的力场，只认识少数元素（MACE-OFF23：H C N O F P S Cl Br I；ANI-2x：H C N O F S Cl），只算中性闭壳层分子。MACE-OFF23 是和 OMol25 系列相互独立的对照。GFN-FF 是 xTB 一系的通用力场，几乎认识所有元素。' },
    props: { name: '分子性质模型', charged: false, models: ['mace-mdp'], jobs: ['polar', 'ir'],
      intro: '④ MACE-MDP 预测偶极矩和极化率，并和 MACE-OFF23 medium 的振动模式一起给出红外和拉曼光谱；只算由 H C N O F P S Cl Br I 组成的中性闭壳层分子。' },
    protein: { name: '蛋白质分子动力学', charged: false, models: ['openmm-amber14'], jobs: ['pmd'],
      intro: '⑥ 输入一个 PDB 编号，在站长的显卡上跑一段蛋白质分子动力学（OpenMM，Amber ff14SB + 隐式水），看折叠稳不稳、哪段 loop 在动：Cα RMSD、回转半径、每个残基的涨落和整条轨迹的 3D 播放。最多 300 个残基、100 ps。隐式水加几十皮秒只是快速的稳定性检查，不能代替显式水、平衡充分的生产模拟。' },
    xtb: { name: '半经验量子化学（xTB）', charged: true, models: ['gfn2-xtb', 'gfn2-xtb-alpb-water', 'gfn1-xtb'], jobs: [...GEOM, 'spin', 'bde', 'pa'],
      intro: '⑤ 开源程序 xtb 的半经验方法，不是机器学习势，而是简化的量子化学：可以算离子、自由基和开壳层分子，可以加隐式溶剂（水），单点和优化还给出 HOMO–LUMO 能隙、偶极矩和部分电荷。实测它的电离能和电子亲和能比实验高好几 eV（水约 18 eV，实验 12.6 eV），所以这里不提供 IP / EA，请用窗口 ①。跑在站长电脑的 CPU 上，和 GPU 上的模型互不排队。' }
  };

  // ── 计算与参数（范围和默认值同 API v3）──────────────────────────────────
  const T = (hi = 2000, def = 298.15) => ({ k: 'temperature', label: '温度（K）', type: 'num', lo: 10, hi, def, step: 0.01 });
  const RXN = '>>'; // kept out of the Chinese literals: i18n-extract would read it as the end of a tag
  const THERMO = { k: 'thermo', label: '加上热校正（焓与吉布斯自由能，要先算频率）', type: 'bool', def: false };
  const SIGMA = { k: 'symmetry', label: '转动对称数 σ（水是 2，苯是 12）', type: 'int', lo: 1, hi: 24, def: 1 };
  const JOBS = {
    sp: { name: '单点能与受力', cost: () => 1, about: '在给定的结构上算能量和每个原子受的力，不优化。SMILES 输入时结构由 RDKit 生成。', fields: [] },
    opt: { name: '几何优化', cost: () => 1, about: '找到能量最低的结构（局部极小点）。', fields: [{ k: 'fmax', label: '收敛判据 fmax（eV/Å）', type: 'num', lo: 0.001, hi: 0.1, def: 0.02, step: 0.001 }] },
    freq: { name: '振动频率与热化学', cost: () => 3, about: '先优化，再用有限差分求振动频率，按理想气体、刚性转子和谐振子给出零点能、焓、熵和吉布斯自由能。',
      fields: [T(), SIGMA] },
    conf: { name: '构象搜索', cost: () => 5, smiles: () => true, about: 'RDKit 生成多个构象，全部用模型优化，去掉重复的，按相对能量和 Boltzmann 权重排序。',
      fields: [{ k: 'n', label: '生成的构象数', type: 'int', lo: 2, hi: 30, def: 10 }, T(), { k: 'window_kcal', label: '保留的能量窗口（kcal/mol）', type: 'num', lo: 1, hi: 30, def: 10, step: 0.1 }] },
    scan: { name: '二面角扫描', cost: () => 5, about: '固定一个二面角，每个角度优化其余结构，得到扭转能量曲线（柔性扫描）。',
      fields: [{ k: 'atoms', label: '二面角的四个原子（按结构图上的编号）', type: 'atoms' }, { k: 'start', label: '起始角（°）', type: 'num', lo: -360, hi: 360, def: -180, step: 1 }, { k: 'end', label: '终止角（°）', type: 'num', lo: -360, hi: 360, def: 180, step: 1 }, { k: 'points', label: '扫描点数', type: 'int', lo: 3, hi: 24, def: 13 }] },
    md: { name: '分子动力学', cost: () => 5, about: '先优化，再在 Langevin 恒温器下跑一段气相分子动力学，给出势能、动能和温度随时间的变化。',
      fields: [T(1500, 300), { k: 'timestep_fs', label: '步长（fs）', type: 'num', lo: 0.1, hi: 2, def: 0.5, step: 0.1 }, { k: 'steps', label: '步数', type: 'int', lo: 100, hi: 2000, def: 1000 }, { k: 'friction', label: '摩擦系数（1/fs）', type: 'num', lo: 0.001, hi: 0.1, def: 0.01, step: 0.001 }] },
    rxn: { name: '反应能', cost: (p) => (p.thermo ? 5 : 3), smiles: () => true, about: '每个物种分别优化，反应能 ΔE = Σ 产物 − Σ 反应物；加热校正时再给出 ΔG。原子要守恒。',
      fields: [{ k: 'reaction', label: `反应 SMILES（反应物${RXN}产物，物种之间用 . 分开，两边一共最多 6 个）`, type: 'reaction', def: 'C=C.[H][H]>>CC' }, THERMO, T()] },
    ipea: { name: '电离能与电子亲和能', cost: () => 1, about: '绝热：中性、阳离子、阴离子各自优化；垂直：在中性分子的结构上直接换电荷态。IP = E(+1) − E(0)，EA = E(0) − E(−1)。',
      fields: [{ k: 'mode', label: '方式', type: 'select', def: 'adiabatic', options: [['adiabatic', '绝热'], ['vertical', '垂直'], ['both', '绝热和垂直都算']] }] },
    spin: { name: '自旋态能隙', cost: () => 2, about: '同一个分子的两个自旋多重度各自优化，比较能量；也给出在低能态结构上的垂直能隙。',
      fields: [{ k: 'spins', label: '比较的两个自旋多重度', type: 'spins' }] },
    bde: { name: '键解离能', cost: (p) => (p.thermo ? 5 : 2), smiles: () => true, about: '把一根非环单键均裂成两个自由基，各自优化：BDE = E(碎片 1) + E(碎片 2) − E(分子)。',
      fields: [{ k: 'bond', label: '断开的键（只列非环单键）', type: 'bond' }, THERMO, T()] },
    pa: { name: '质子亲和能与去质子化能', cost: (p) => (p.thermo ? 5 : 2), smiles: () => true, about: '在指定的重原子上加一个质子或去掉一个质子，比较优化后的能量。质子亲和能 = E(B) − E(BH⁺)；去质子化能 = E(A⁻) − E(AH)（不含质子本身的能量）。',
      fields: [{ k: 'site', label: '位点（重原子编号）', type: 'site' }, { k: 'mode', label: '方式', type: 'select', def: 'protonate', options: [['protonate', '加质子：质子亲和能'], ['deprotonate', '去质子：去质子化能']] }, THERMO, T()] },
    polar: { name: '偶极矩与极化率', cost: (p) => (p.average ? 5 : 1), smiles: (p) => !!p.average, about: '偶极矩和完整的极化率张量；可以对多个构象按 Boltzmann 权重平均。',
      fields: [{ k: 'average', label: '按构象的 Boltzmann 权重平均（要用 SMILES）', type: 'bool', def: false }, { k: 'n', label: '平均用的构象数', type: 'int', lo: 2, hi: 20, def: 8 }] },
    // Not a job of the server: the page runs freq, then ipea on the structure freq optimised (see runFlow).
    flow: { name: '一键流水线：优化 → 频率 → 电离能', cost: () => 4, steps: ['freq', 'ipea'],
      about: '一次提交两个计算：先优化并算振动频率和热化学（3 次），确认是能量极小点后，在优化好的结构上算绝热和垂直的电离能与电子亲和能（1 次）。最后把能量、虚频、零点能、G、IP 和 EA 汇成一张表。',
      fields: [T(), SIGMA, { k: 'stop_imag', label: '有虚频时停下，不接着算电离能（不是极小点，IP / EA 没有意义；停下就不扣那 1 次）', type: 'bool', def: true }] },
    pmd: { name: '蛋白质分子动力学', cost: (p) => (p.ps > 20 ? 10 : 5), about: '从 RCSB 下载这个 PDB 条目的第一个模型，修补、加氢后能量最小化，再在 Langevin 恒温器下以 2 fs 步长跑动力学（与氢相连的键长固定）。超过 20 ps 消耗 10 次。',
      fields: [{ k: 'pdb_id', label: 'PDB 编号（四位，如 1L2Y、1VII、1UBQ）', type: 'pdb', def: '1L2Y' }, { k: 'chains', label: '链（如 A 或 AB；空着就是全部蛋白链）', type: 'chains', def: '' },
        { k: 'ps', label: '模拟时长（ps）', type: 'int', lo: 1, hi: 100, def: 20 }, { k: 'temperature', label: '温度（K）', type: 'num', lo: 250, hi: 400, def: 300, step: 1 }] },
    // Transition states (tools/uma-server/tsjobs.py): Sella saddle point, Hessian from the same model, IRC both ways.
    ts: { name: '过渡态搜索与 IRC', cost: () => TS.COST.ts, xyz: true,
      about: '从一个过渡态的猜测结构出发，用 Sella 找一阶鞍点（内坐标），再用同一个模型的受力差分算振动频率（过渡态应该恰好有一个虚频），最后沿两个方向做内禀反应坐标（IRC），两端各自优化到极小点，给出能量曲线、两个方向的能垒和整条路径的动画。只收 XYZ 坐标，最多 50 个原子。',
      fields: [{ k: 'fmax', label: '鞍点收敛判据 fmax（eV/Å）', type: 'num', lo: TS.FMAX.lo, hi: TS.FMAX.hi, def: TS.FMAX.def, step: 0.001 }, { k: 'irc', label: '找到过渡态后做 IRC（两个方向）', type: 'bool', def: true }, { k: 'irc_steps', label: 'IRC 每个方向最多几步', type: 'int', lo: TS.IRC_STEPS.lo, hi: TS.IRC_STEPS.hi, def: TS.IRC_STEPS.def }] },
    neb: { name: 'NEB 找过渡态与 IRC', cost: () => TS.COST.neb, xyz: true,
      about: '左边的 XYZ 是反应物，下面再贴产物（同样的原子、同样的顺序）。两端先各自优化，再用 IDPP 插值出一串图像，跑 NEB 和爬坡图像 NEB（CI-NEB），把最高的图像交给 Sella 精修成过渡态，然后算频率、做 IRC。最多 50 个原子。',
      fields: [{ k: 'product_xyz', label: '产物的 XYZ（和反应物同样的原子、同样的顺序）', type: 'product', def: '' }, { k: 'images', label: 'NEB 的中间图像数', type: 'int', lo: TS.IMAGES.lo, hi: TS.IMAGES.hi, def: TS.IMAGES.def }, { k: 'fmax', label: '鞍点收敛判据 fmax（eV/Å）', type: 'num', lo: TS.FMAX.lo, hi: TS.FMAX.hi, def: TS.FMAX.def, step: 0.001 }, { k: 'irc', label: '找到过渡态后做 IRC（两个方向）', type: 'bool', def: true }, { k: 'irc_steps', label: 'IRC 每个方向最多几步', type: 'int', lo: TS.IRC_STEPS.lo, hi: TS.IRC_STEPS.hi, def: TS.IRC_STEPS.def }] },
    ir: { name: '红外与拉曼光谱', cost: () => 3, about: 'MACE-OFF23 medium 优化并求振动模式，MACE-MDP 给出偶极矩和极化率对振动的导数，得到红外强度和拉曼活性。', fields: [] }
  };

  // ── 状态 ────────────────────────────────────────────────────────────────
  // Windows with a panel of their own (dbcata.js puts its tab and panel into the page before this file runs).
  const EXTRA = window.MolAstriaDbcata ? { dbcata: window.MolAstriaDbcata } : {};
  const isWin = (w) => !!GROUPS[w] || !!EXTRA[w];
  const tabs = [...document.querySelectorAll('#m-tabs [data-win]')];
  const S = { win: 'charged', model: {}, job: {}, values: {}, compare: new Set(), mode: 'smiles' };
  let health = null, online = false, busy = false;
  let mol = null, g = null, xyz = null; // describe() and atom graph of the SMILES; the parsed XYZ
  let formKey = '';

  const umaApi = () => (window.MOLASTRIA_PAY?.accountApi || '').replace(/\/+$/, '');
  const session = () => store.get('molastria-session') || '';
  async function umaCall(path, opts = {}) {
    const token = session();
    const res = await fetch(umaApi() + path, { ...opts, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error?.message || data.error || `HTTP ${res.status}`), { status: res.status, retryAfter: res.headers.get('Retry-After') });
    return data;
  }
  const st = (id) => health?.models?.[id];
  const can = (id, job) => (JOBS[job]?.steps || [job]).every((j) => !!st(id)?.jobs?.includes(j));

  // ── 结构 ────────────────────────────────────────────────────────────────
  function electrons(counts, charge) {
    let z = 0;
    for (const [sym, n] of Object.entries(counts)) z += Math.max(0, L.SYMBOLS.indexOf(sym)) * n;
    return z - charge;
  }
  const defaultSpin = (info, charge) => (info.radicals ? info.radicals + 1 : electrons(info.counts, charge) % 2 ? 2 : 1);

  /** Atoms and bonds in SMILES order (RDKit keeps it); hydrogens added by AddHs follow the heavy atoms in that order. */
  function graphOf(smiles) {
    let m = null;
    try {
      m = R.get_mol(smiles);
      if (!m || (m.is_valid && !m.is_valid())) return null;
      const j = JSON.parse(m.get_json()), mm = j.molecules[0], da = j.defaults?.atom || {}, db = j.defaults?.bond || {};
      let hNext = mm.atoms.length;
      const atoms = mm.atoms.map((a, i) => {
        const h = a.impHs ?? da.impHs ?? 0, at = { i, sym: L.SYMBOLS[a.z ?? da.z ?? 6] || '?', h, hFirst: h ? hNext : -1, nb: [] };
        hNext += h;
        return at;
      });
      const bonds = (mm.bonds || []).map((b, k) => ({ k, a: b.atoms[0], b: b.atoms[1], bo: b.bo ?? db.bo ?? 1 }));
      for (const b of bonds) { atoms[b.a].nb.push(b.b); atoms[b.b].nb.push(b.a); }
      // A bond is in a ring when its ends stay connected without it.
      const linked = (s, t, skip) => {
        const seen = new Set([s]), todo = [s];
        while (todo.length) {
          const x = todo.pop();
          for (const y of atoms[x].nb) {
            if ((x === skip.a && y === skip.b) || (x === skip.b && y === skip.a) || seen.has(y)) continue;
            if (y === t) return true;
            seen.add(y); todo.push(y);
          }
        }
        return false;
      };
      for (const b of bonds) b.ring = linked(b.a, b.b, b);
      return { smiles, atoms, bonds };
    } catch { return null; } finally { m?.delete?.(); }
  }
  function draw(smiles, hiAtoms = [], hiBonds = []) {
    let m = null;
    try {
      m = R.get_mol(smiles);
      if (!m) return '';
      return m.get_svg_with_highlights(JSON.stringify({ width: 340, height: 220, addAtomIndices: true, atoms: hiAtoms, bonds: hiBonds, bondLineWidth: 1.4, clearBackground: false, padding: 0.1 }));
    } catch { return ''; } finally { m?.delete?.(); }
  }
  const heavy = () => (g ? g.atoms.filter((a) => a.sym !== 'H') : []);
  const atomName = (a) => `${a.sym}${a.i}`;
  /** Bonds a BDE can break: acyclic single bonds between heavy atoms, and one X–H bond per heavy atom. */
  function breakable() {
    if (!g) return [];
    const out = g.bonds.filter((b) => !b.ring && b.bo === 1 && g.atoms[b.a].sym !== 'H' && g.atoms[b.b].sym !== 'H').map((b) => ({ v: `${b.a}-${b.b}`, label: `${atomName(g.atoms[b.a])}–${atomName(g.atoms[b.b])}`, bond: b.k }));
    for (const a of g.atoms) if (a.h && a.sym !== 'H') out.push({ v: `${a.i}-${a.hFirst}`, label: `${atomName(a)}–H${a.hFirst}`, bond: -1 });
    return out;
  }
  /** A dihedral a-b-c-d around an acyclic single bond, when the molecule has one. */
  function defaultDihedral() {
    if (!g) return [0, 1, 2, 3];
    const H = (i) => g.atoms[i].sym === 'H';
    const pick = (ringOk) => {
      for (const b of g.bonds) {
        if ((!ringOk && (b.ring || b.bo !== 1)) || H(b.a) || H(b.b)) continue;
        const a = g.atoms[b.a].nb.find((x) => x !== b.b && !H(x)), d = g.atoms[b.b].nb.find((x) => x !== b.a && !H(x) && x !== a);
        if (a !== undefined && d !== undefined) return [a, b.a, b.b, d];
      }
      return null;
    };
    return pick(false) || pick(true) || [0, 1, 2, 3];
  }

  /** The XYZ text as the account service checks it: atom count 1-120, a comment line, "Symbol x y z" per atom. */
  function parseXyz(text) {
    const v = text.replace(/\r/g, '');
    if (!v.trim()) return { error: '先粘贴或上传一个 XYZ 结构。' };
    if (v.length > 12000) return { error: 'XYZ 结构最多 12000 个字符。' };
    if (/[^\x20-\x7e\t\n]/.test(v)) return { error: 'XYZ 结构只能包含普通 ASCII 字符。' };
    const lines = v.replace(/^\s*\n/, '').split('\n');
    const n = Number(lines[0].trim());
    if (!Number.isInteger(n) || n < 1 || n > 120) return { error: 'XYZ 的第一行要是原子数；在线计算最多 120 个原子。' };
    const rows = lines.slice(2, 2 + n).map((l) => l.trim().split(/\s+/));
    if (rows.length !== n || !rows.every((f) => f.length >= 4 && /^[A-Z][a-z]?$/.test(f[0]) && f.slice(1, 4).every((x) => Number.isFinite(Number(x))))) return { error: 'XYZ 的原子行要写成“元素符号 x y z”，行数要和第一行的原子数一致。' };
    const symbols = rows.map((f) => f[0]);
    const unknown = [...new Set(symbols.filter((s) => L.SYMBOLS.indexOf(s) < 1))];
    if (unknown.length) return { error: `不认识的元素符号：${unknown.join('、')}` };
    const counts = {};
    for (const s of symbols) counts[s] = (counts[s] || 0) + 1;
    const formula = ['C', 'H', ...Object.keys(counts).filter((e) => e !== 'C' && e !== 'H').sort()].filter((e) => counts[e]).map((e) => e + (counts[e] > 1 ? counts[e] : '')).join('');
    return { n, symbols, counts, formula, text: lines.slice(0, 2 + n).join('\n') + '\n' };
  }

  // ── 表单 ────────────────────────────────────────────────────────────────
  const G = () => GROUPS[S.win];
  const job = () => S.job[S.win];
  const vals = (j = job()) => (S.values[j] ||= {});
  const charge = () => (G().charged ? Math.round(Number($('m-charge').value) || 0) : 0);
  const spin = () => (G().charged ? Math.max(1, Math.round(Number($('m-spin').value) || 1)) : 1);
  const runModels = () => (S.compare.size >= 1 && $('m-compare-on').checked ? G().models.filter((id) => S.compare.has(id)) : [$('m-model').value]);

  function param(f) { // the current value of one field, or its default
    const v = vals()[f.k];
    if (f.type === 'atoms') return v || (S.mode === 'smiles' ? defaultDihedral() : [0, 1, 2, 3]);
    if (f.type === 'spins') { const s = spin(); return v || [s, s + 2 <= 4 ? s + 2 : s - 2]; } // same parity: both fit the electron count
    if (f.type === 'bond') { const list = breakable(); return list.some((b) => b.v === v) ? v : list[0]?.v || ''; }
    if (f.type === 'site') { const hv = heavy(); return hv.some((a) => a.i === v) ? v : (hv.find((a) => /^(N|O|S|P)$/.test(a.sym)) || hv[0])?.i ?? 0; }
    return v ?? f.def;
  }
  function params(j = job()) {
    const out = {};
    for (const f of JOBS[j].fields) {
      const v = param(f);
      out[f.k] = f.type === 'bond' ? String(v).split('-').map(Number) : f.type === 'reaction' || f.type === 'chains' ? String(v).trim() : f.type === 'pdb' ? String(v).trim().toUpperCase() : f.type === 'product' ? String(v).replace(/\r/g, '') : v;
    }
    return out;
  }
  function formHtml(j) {
    const opts = (list, v) => list.map(([val, label]) => `<option value="${esc(val)}"${String(val) === String(v) ? ' selected' : ''}>${esc(label)}</option>`).join('');
    const atomOpts = () => (S.mode === 'xyz' && xyz?.symbols ? xyz.symbols.map((s, i) => [i, `${s}${i}`]) : heavy().map((a) => [a.i, atomName(a)]));
    return JOBS[j].fields.map((f) => {
      const v = param(f);
      if (f.type === 'bool') return `<label class="md-checkbox md-full"><input type="checkbox" data-k="${f.k}"${v ? ' checked' : ''}> ${esc(f.label)}</label>`;
      if (f.type === 'select') return `<label>${esc(f.label)}<select data-k="${f.k}">${opts(f.options, v)}</select></label>`;
      if (f.type === 'pdb') return `<label>${esc(f.label)}<input type="text" data-k="${f.k}" value="${esc(v)}" maxlength="4" spellcheck="false" autocomplete="off" translate="no"></label>`;
      if (f.type === 'chains') return `<label>${esc(f.label)}<input type="text" data-k="${f.k}" value="${esc(v)}" maxlength="8" spellcheck="false" autocomplete="off" translate="no"></label>`;
      if (f.type === 'product') return `<label class="md-full">${esc(f.label)}<textarea data-k="${f.k}" rows="6" spellcheck="false" translate="no">${esc(v)}</textarea></label>`;
      if (f.type === 'reaction') return `<label class="md-full">${esc(f.label)}<input type="text" data-k="${f.k}" value="${esc(v)}" maxlength="400" spellcheck="false" autocomplete="off"></label>`;
      if (f.type === 'atoms') return `<div class="md-full"><span class="small muted">${esc(f.label)}</span><div class="md-atoms">${[0, 1, 2, 3].map((n) => `<select data-k="atoms" data-n="${n}" aria-label="第 ${n + 1} 个原子">${opts(atomOpts(), v[n])}</select>`).join('')}</div></div>`;
      if (f.type === 'spins') return `<div class="md-full"><span class="small muted">${esc(f.label)}</span><div class="md-pair">${[0, 1].map((n) => `<select data-k="spins" data-n="${n}" aria-label="第 ${n + 1} 个自旋多重度">${opts([1, 2, 3, 4].map((m) => [m, `${m}（${['单重态', '二重态', '三重态', '四重态'][m - 1]}）`]), v[n])}</select>`).join('')}</div></div>`;
      if (f.type === 'bond') { const list = breakable(); return `<label class="md-full">${esc(f.label)}<select data-k="bond">${list.length ? opts(list.map((b) => [b.v, b.label]), v) : '<option value="">这个分子没有可以断开的非环单键</option>'}</select></label>`; }
      if (f.type === 'site') return `<label>${esc(f.label)}<select data-k="site">${opts(heavy().map((a) => [a.i, a.h ? `${atomName(a)}（${a.h} 个氢）` : atomName(a)]), v)}</select></label>`;
      return `<label>${esc(f.label)}<input type="number" data-k="${f.k}" value="${esc(v)}" min="${f.lo}" max="${f.hi}" step="${f.type === 'int' ? 1 : f.step}"><small>${f.lo} – ${f.hi}，默认 ${f.def}</small></label>`;
    }).join('') + (JOBS[j].xyz ? '<div class="md-full"><button type="button" class="text-button" data-act="ts-sample">填入示例：HCN ⇌ HNC 异构化</button></div>' : '');
  }
  /** The worked example of the two transition-state jobs: a guess of the TS, or the two isomers. */
  function tsSample() {
    const j = job();
    $('m-xyz').value = j === 'neb' ? TS.SAMPLES.reactant : TS.SAMPLES.ts;
    if (j === 'neb') vals().product_xyz = TS.SAMPLES.product;
    const r = document.querySelector('input[name=m-mode][value=xyz]');
    if (r) r.checked = true;
    S.mode = 'xyz'; xyz = parseXyz($('m-xyz').value);
    if (G().charged) { $('m-charge').value = 0; $('m-spin').value = 1; }
    formKey = ''; sync(); xyz3d();
  }
  $('m-params').addEventListener('click', (e) => { if (e.target.closest('[data-act=ts-sample]')) tsSample(); });
  $('m-params').addEventListener('input', (e) => {
    const el = e.target.closest('[data-k]');
    if (!el) return;
    const f = JOBS[job()].fields.find((x) => x.k === el.dataset.k), v = vals();
    if (f.type === 'atoms' || f.type === 'spins') { const cur = [...param(f)]; cur[Number(el.dataset.n)] = Number(el.value); v[f.k] = cur; }
    else if (f.type === 'bool') v[f.k] = el.checked;
    else if (f.type === 'site') v[f.k] = Number(el.value);
    else if (f.type === 'num' || f.type === 'int') v[f.k] = el.value === '' ? NaN : Number(el.value);
    else v[f.k] = el.value;
    sync();
  });

  // ── 检查：哪些情况不能提交 ─────────────────────────────────────────────
  function problem() {
    if (!health) return '';
    if (!online) return '站长的 GPU 现在离线，请稍后再试。';
    const j = job(), models = runModels(), p = params(j);
    if ($('m-compare-on').checked && models.length < 2) return '多模型对比至少要选两个模型。';
    for (const id of models) {
      if (!st(id)?.ready) return `${MODELS[id].name} 现在没有在站长电脑上运行，请换一个模型。`;
      if (!can(id, j)) return `${MODELS[id].name} 现在不做“${JOBS[j].name}”。`;
    }
    let symbols = null, electronCount = null, ionCharge = 0;
    if (j === 'pmd') {
      if (!/^[1-9][A-Z0-9]{3}$/.test(p.pdb_id)) return 'PDB 编号是四位：数字 1–9 开头，后面三位字母或数字（如 1L2Y）。';
      if (p.chains && !/^[A-Za-z0-9]{1,8}$/.test(p.chains)) return '链只写链的字母，如 A 或 AB，不要空格和逗号。';
    } else if (j === 'rxn') {
      const r = p.reaction, sides = r.split('>>');
      if (sides.length !== 2 || sides.some((s) => !s.trim())) return `反应 SMILES 要写成“反应物${RXN}产物”。`;
      if (r.length > 400) return '反应 SMILES 最多 400 个字符。';
      const species = sides.map((s) => s.split('.'));
      if (species.flat().length > 6) return '反应物和产物一共最多 6 个物种（重复的物种按个数算）。';
      if (R) {
        symbols = new Set();
        for (const s of species.flat()) {
          const d = L.describe(R, s);
          if (!d) return `RDKit 无法解析反应里的物种 ${s}。`;
          d.elements.forEach((e) => symbols.add(e));
          if (!G().charged && (d.charge !== 0 || electrons(d.counts, d.charge) % 2)) return `${G().name}只算中性闭壳层分子：${s} 带电荷或有未成对电子，请换到窗口 ① 计算。`;
          const shut = models.find((id) => MODELS[id].closed);
          if (shut && electrons(d.counts, d.charge) % 2) return `${MODELS[shut].name} 只算闭壳层分子：${s} 有未成对电子。`;
        }
        symbols = [...symbols];
      }
    } else if (JOBS[j].xyz && S.mode === 'smiles') {
      return `“${JOBS[j].name}”要用 XYZ 坐标：从 SMILES 生成的是能量极小点，不是过渡态。请换成 XYZ 输入（可以先点“填入示例”）。`;
    } else if (S.mode === 'smiles') {
      if (!$('m-smiles').value.trim()) return '先输入一个 SMILES。';
      if (!R) return '正在载入 RDKit…';
      if (!mol) return 'RDKit 无法解析这个 SMILES，请先修正。';
      if (mol.heavy > 30) return 'SMILES 输入最多 30 个重原子；更大的分子请用 XYZ 输入（最多 120 个原子）。';
      symbols = mol.elements; ionCharge = mol.charge; electronCount = electrons(mol.counts, G().charged ? charge() : mol.charge);
    } else {
      if (!xyz || xyz.error) return xyz?.error || '先粘贴或上传一个 XYZ 结构。';
      if (JOBS[j].smiles?.(p)) return `“${JOBS[j].name}”要从 SMILES 生成结构，请换成 SMILES 输入。`;
      symbols = Object.keys(xyz.counts); electronCount = electrons(xyz.counts, charge());
      if (JOBS[j].xyz) { const why = j === 'neb' ? TS.checkPair(xyz.text, p.product_xyz) : TS.checkAtoms(xyz.n); if (why) return why; }
    }
    for (const id of models) {
      const out = MODELS[id].elements && symbols ? symbols.filter((x) => !MODELS[id].elements.includes(x)) : [];
      if (out.length) return `${MODELS[id].name} 不认识 ${out.join('、')}。`;
    }
    if (j !== 'rxn' && j !== 'pmd') {
      if (!G().charged && (ionCharge !== 0 || electronCount % 2)) return `${G().name}只算中性闭壳层分子：这个结构带电荷或有未成对电子，请换到窗口 ① 计算。`;
      if (G().charged && electronCount !== null && (electronCount % 2 === 1) !== (spin() % 2 === 0)) return `电荷 ${charge()} 时有 ${electronCount} 个电子，和自旋多重度 ${spin()} 不相容。`;
      const shut = models.find((id) => MODELS[id].closed);
      if (shut && G().charged && spin() !== 1) return `${MODELS[shut].name} 只算闭壳层分子：离子可以，自由基和开壳层分子不行，自旋多重度要为 1。`;
    }
    for (const f of JOBS[j].fields) {
      if ((f.type === 'num' || f.type === 'int') && !(p[f.k] >= f.lo && p[f.k] <= f.hi && (f.type !== 'int' || Number.isInteger(p[f.k])))) return `${f.label}要在 ${f.lo} 到 ${f.hi} 之间${f.type === 'int' ? '，取整数' : ''}。`;
    }
    if (j === 'scan') {
      if (S.mode === 'smiles' && heavy().length < 4) return '二面角扫描要至少 4 个重原子。';
      if (new Set(p.atoms).size !== 4) return '二面角的四个原子要各不相同。';
      if (p.end <= p.start) return '终止角要大于起始角。';
    }
    if (j === 'scan' && S.mode === 'xyz' && p.atoms.some((i) => i >= xyz.n)) return '二面角扫描要至少 4 个原子。';
    if (j === 'spin' && p.spins[0] === p.spins[1]) return '请选两个不同的自旋多重度。';
    if (j === 'spin' && electronCount !== null && p.spins.some((m) => (electronCount % 2 === 1) !== (m % 2 === 0))) return `${electronCount} 个电子只能取${electronCount % 2 ? '偶数（2、4）' : '奇数（1、3）'}的自旋多重度。`;
    if (j === 'bde' && !breakable().length) return '这个分子没有可以断开的非环单键。';
    if (j === 'pa' && p.mode === 'deprotonate' && !g?.atoms[p.site]?.h) return `${atomName(g.atoms[p.site])} 上没有氢，不能去质子。`;
    if (models.some((id) => MODELS[id].tier === 'asl') && !$('m-academic').checked) return '请先勾选学术用途确认。';
    return '';
  }

  // ── 同步界面 ────────────────────────────────────────────────────────────
  let mTablist;
  function sync() {
    tabs.forEach((b) => b.setAttribute('aria-selected', String(b.dataset.win === S.win)));
    mTablist?.sync();
    for (const [w, x] of Object.entries(EXTRA)) x.activate(w === S.win, health);
    $('m-panel').hidden = !!EXTRA[S.win];
    if (EXTRA[S.win]) { // its own form; the model cards below show its card
      $('m-cards').innerHTML = EXTRA[S.win].card();
      $('m-model').dataset.win = '';
      status();
      return;
    }
    const grp = G();
    $('m-win-about').textContent = grp.intro;
    const msel = $('m-model'), jsel = $('m-job');
    if (msel.dataset.win !== S.win) { // a new window: its own models and jobs
      msel.innerHTML = grp.models.map((id) => `<option value="${id}">${esc(MODELS[id].name)}</option>`).join('');
      msel.value = S.model[S.win] || grp.models[0];
      jsel.innerHTML = grp.jobs.map((j) => `<option value="${j}">${esc(JOBS[j].name)}</option>`).join('');
      jsel.value = S.job[S.win] || grp.jobs[0];
      msel.dataset.win = S.win;
      $('m-compare').innerHTML = grp.models.map((id) => `<label><input type="checkbox" value="${id}"${S.compare.has(id) ? ' checked' : ''}> ${esc(MODELS[id].name)}</label>`).join('');
      $('m-cards').innerHTML = grp.models.map(card).join('');
      formKey = '';
    }
    const model = msel.value, M = MODELS[model];
    S.model[S.win] = model;
    for (const o of msel.options) o.disabled = !!health?.models && !st(o.value)?.ready && o.value !== model;
    const compareOn = $('m-compare-on').checked && grp.models.length > 1;
    $('m-compare').hidden = !compareOn;
    $('m-compare-on').closest('label').hidden = grp.models.length < 2;
    const models = runModels();
    // Only the jobs every chosen model offers right now.
    for (const o of jsel.options) o.disabled = !!health?.models && !models.every((id) => can(id, o.value));
    if (jsel.selectedOptions[0]?.disabled) jsel.value = [...jsel.options].find((o) => !o.disabled)?.value || jsel.value;
    S.job[S.win] = jsel.value;
    const j = job();
    $('m-about').textContent = M.about;
    $('m-direct').hidden = !models.some((id) => MODELS[id].direct);
    $('m-job-about').textContent = JOBS[j].about;
    $('m-cs').hidden = !grp.charged || j === 'rxn';
    $('m-struct').hidden = j === 'rxn' || j === 'pmd';
    $('m-rxn-note').hidden = j !== 'rxn';
    $('m-pmd-note').hidden = j !== 'pmd';
    $('m-smiles-box').hidden = S.mode !== 'smiles';
    $('m-xyz-box').hidden = S.mode !== 'xyz';
    // Structure check line and the numbered drawing (highlights follow the chosen atoms or bond).
    const check = $('m-check');
    const smiEl = $('m-smiles'), xyzEl = $('m-xyz');
    const MW = window.MolAstriaWidgets;
    if (S.mode === 'smiles') {
      if (!R) { check.textContent = '正在载入 RDKit…'; check.dataset.bad = 'false'; }
      else if (!mol) { check.textContent = smiEl.value.trim() ? 'RDKit 无法解析这个 SMILES，请先修正。' : '先输入一个 SMILES。'; check.dataset.bad = 'true'; }
      else { check.textContent = `${mol.formula} · ${mol.heavy} 个重原子 · ${electrons(mol.counts, grp.charged ? charge() : mol.charge)} 个电子${mol.charge ? ` · 形式电荷 ${mol.charge > 0 ? '+' : ''}${mol.charge}` : ''}`; check.dataset.bad = 'false'; }
      const p = params(j);
      const hiA = j === 'scan' ? p.atoms : j === 'pa' ? [p.site] : j === 'bde' ? p.bond.filter((i) => g && i < g.atoms.length) : [];
      const hiB = j === 'bde' ? [breakable().find((b) => b.v === p.bond.join('-'))?.bond].filter((k) => k >= 0) : [];
      $('m-art').innerHTML = R && mol ? draw(smiEl.value.trim(), hiA, hiB) : '';
    } else {
      check.textContent = xyz && !xyz.error ? `XYZ · ${xyz.n} 个原子 · ${xyz.formula}` : xyz?.error || '先粘贴或上传一个 XYZ 结构。';
      check.dataset.bad = String(!!xyz?.error);
    }
    const activeIn = S.mode === 'smiles' ? smiEl : xyzEl;
    const inactiveIn = S.mode === 'smiles' ? xyzEl : smiEl;
    MW?.clearFieldErrors?.(inactiveIn);
    if (!$('m-struct').hidden && check.dataset.bad === 'true') {
      MW?.clearFieldErrors?.(activeIn);
      MW?.bindFieldError?.(activeIn, check, null, { announce: false });
    } else {
      MW?.clearFieldErrors?.(activeIn);
    }
    // The params form is rebuilt only when what it lists changes, so typing keeps focus.
    const key = `${S.win}|${j}|${S.mode}|${g?.smiles || ''}|${xyz?.n || ''}${xyz?.formula || ''}`;
    if (key !== formKey) { $('m-params').innerHTML = formHtml(j); formKey = key; }
    $('m-asl').hidden = !models.some((id) => MODELS[id].tier === 'asl');
    const cost = JOBS[j].cost(params(j)), total = cost * models.length;
    const run = $('m-run');
    run.textContent = models.length > 1 ? `依次运行 ${models.length} 个模型 · 消耗 ${total} 次` : `运行 · 消耗 ${cost} 次`;
    run.dataset.cost = String(total);
    const why = problem();
    $('m-why').textContent = busy ? '' : why;
    run.disabled = busy || !online || !!why;
    // One text node per licence, so each one translates on its own.
    const fines = [...new Set(models.map((id) => MODELS[id].fine))].map((t) => `<span>${esc(t)}</span>`).join('');
    $('m-fine').innerHTML = `<span>提交即表示同意：</span>${fines}<span>结果按原样提供，不作任何保证。</span>`;
    status();
  }
  function card(id) {
    const M = MODELS[id], tierTag = { fair: '免费', open: '免费 · 开源', asl: '免费 · 学术许可' }[M.tier];
    return `<article class="md-model"><h3>${esc(M.name)}</h3><p><span class="tag">${tierTag}</span>${M.direct ? '<span class="tag">直接受力型</span>' : ''}<code>${esc(id)}</code></p><p>${esc(M.about)}</p><p class="muted small">训练数据：${esc(M.dft)} · 许可：${esc(M.license)}</p></article>`;
  }
  function status() {
    const box = $('m-status');
    if (!health) return;
    if (health.configured === false || !umaApi()) { box.innerHTML = '<span class="chip warn">! 在线计算服务还没有开通</span>'; return; }
    if (!online) { box.innerHTML = '<span class="chip warn">! 站长的 GPU 现在离线，请稍后再来；也可以用 <a href="../meta/index.html#uma">Meta 页的脚本</a>在自己的电脑上算</span>'; return; }
    const ready = Object.entries(health.models || {}).filter(([id, m]) => m.ready && (MODELS[id] || EXTRA[id])).length;   // 只数这一页的模型（quacc 的三个在代码台）
    const id = EXTRA[S.win] ? S.win : $('m-model').value, s = st(id), name = EXTRA[S.win]?.name || MODELS[id].name;
    box.innerHTML = `<span class="chip ok">✓ 在线 · ${ready} 个模型${health.gpu ? ` · ${esc(health.gpu)}` : ''}</span>${s ? `<span class="chip" id="m-queue">${esc(name)}：${s.running ? '正在为一位访客计算' : '空闲'}，排队 ${Number(s.queue) || 0} 个</span>` : ''}`;
  }
  async function refresh() {
    if (!umaApi()) { health = { configured: false }; online = false; sync(); return; }
    try {
      health = await umaCall('/uma/health');
      online = !!health.online;
    } catch { health = { online: false }; online = false; }
    sync();
  }

  // ── 运行 ────────────────────────────────────────────────────────────────
  function body(model) {
    const j = job(), b = { model, job: j };
    if (j !== 'rxn' && j !== 'pmd') {
      if (S.mode === 'xyz') b.xyz = xyz.text; else b.smiles = $('m-smiles').value.trim();
      if (G().charged) { b.charge = charge(); b.spin = spin(); }
    }
    const p = params(j);
    if (Object.keys(p).length) b.params = p;
    if (MODELS[model].tier === 'asl') b.academic = true;
    return b;
  }
  const say = (html) => { $('m-progress').innerHTML = html; };
  async function runOne(model, prefix, b = body(model)) {
    const M = MODELS[model];
    say(`${prefix}<span>已提交 ${esc(M.name)}…</span>`);
    let r = await umaCall('/uma/jobs', { method: 'POST', body: JSON.stringify(b) });
    r = await window.MolAstriaUmaPoll.pollJob({
      initialJob: r,
      jobId: r.id,
      fetchJob: () => umaCall(`/uma/jobs/${r.id}`),
      initialIntervalMs: 1500,
      maxIntervalMs: 30000,
      timeoutMs: 20 * 60 * 1000,
      timeoutError: () => new Error('等了 20 分钟还没算完，请稍后再试'),
      onUpdate: (j) => {
        const pr = j.progress && Number(j.progress.total) ? `（进度 ${Number(j.progress.done) || 0}/${Number(j.progress.total)}${j.progress.note ? ` · ${esc(j.progress.note)}` : ''}）` : '';
        say(prefix + (j.status === 'running' ? `<span>${esc(M.name)} 正在计算…${pr}</span>` : `<span>排队中，${esc(M.name)} 前面还有 ${Math.max(0, (j.position || 1) - 1)} 个任务…</span>`));
      },
      onRateLimit: (waitMs) => {
        const s = Math.max(1, Math.ceil(waitMs / 1000));
        say(prefix + `<span>查询频率受限，${s} 秒后继续查询…</span>`);
      },
    });
    if (r.status === 'error') throw new Error(r.error || '计算失败');
    return r.result;
  }
  /** The pipeline: freq (which optimises first), then ipea on the optimised structure. Pushes one entry per step. */
  async function runFlow(model, prefix) {
    const b = body(model), p = b.params || {};
    const freqBody = { ...b, job: 'freq', params: { temperature: p.temperature, symmetry: p.symmetry } };
    const r1 = await runOne(model, `${prefix}<b>第 1 步 · 优化与频率</b> `, freqBody);
    shown.push({ model, job: 'freq', r: r1, flow: 1 });
    paint();
    if (p.stop_imag && r1.n_imag > 0) { shown.push({ model, job: 'ipea', flow: 2, stop: `优化后的结构有 ${r1.n_imag} 个虚频，不是能量极小点，所以没有接着算电离能（没有扣这 1 次）。可以换个初始结构再试，或者取消“有虚频时停下”。` }); return; }
    if (!r1.xyz) throw new Error('频率计算没有返回优化后的结构');
    const ipBody = { model, job: 'ipea', xyz: r1.xyz, charge: b.charge, spin: b.spin, params: { mode: 'both' }, ...(b.academic ? { academic: true } : {}) };
    const r2 = await runOne(model, `${prefix}<b>第 2 步 · 电离能与电子亲和能</b> `, ipBody);
    if (!r2.smiles && b.smiles) r2.smiles = b.smiles; // the pipeline sent coordinates; keep the name the person typed
    shown.push({ model, job: 'ipea', r: r2, flow: 2 });
  }
  let shown = []; // results on screen: {model, r} or {model, error}
  $('m-run').addEventListener('click', async () => {
    const models = runModels(), j = job();
    busy = true; sync();
    shown = [];
    dropMolstar();
    $('m-result').innerHTML = '';
    try {
      for (const [i, model] of models.entries()) {
        const prefix = models.length > 1 ? `<b>${i + 1}/${models.length}</b> ` : '';
        try { if (j === 'flow') await runFlow(model, prefix); else shown.push({ model, job: j, r: await runOne(model, prefix) }); }
        catch (e) { shown.push({ model, job: j, error: e.message }); if (e.status === 429 || e.status === 503) break; }
        paint();
      }
    } finally {
      busy = false; say('');
      paint();
      refresh();
    }
  });

  // ── 结果 ────────────────────────────────────────────────────────────────
  const f = (v, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : '—');
  const td = (v, d = 3, neg = false) => `<td class="n${neg && v < 0 ? ' neg' : ''}">${f(v, d)}</td>`;
  const table = (head, rows) => `<div class="md-table"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  const csvOf = (head, rows) => [head.join(','), ...rows.map((r) => r.map((x) => (/[,"\n]/.test(String(x ?? '')) ? `"${String(x).replace(/"/g, '""')}"` : x ?? '')).join(','))].join('\n') + '\n';

  /** Simple line / stick chart as inline SVG. series: [{pts: [[x, y]], dots?}], sticks: [[x, y]]. */
  function plot({ series = [], sticks = [], xlabel, ylabel, legend = [], xrev = false, w = 600, h = 250 }) {
    const all = [...series.flatMap((s) => s.pts), ...sticks];
    if (!all.length) return '';
    let [x0, x1] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0]))];
    let [y0, y1] = [Math.min(...all.map((p) => p[1]), sticks.length ? 0 : Infinity), Math.max(...all.map((p) => p[1]))];
    if (x1 === x0) { x0 -= 1; x1 += 1; }
    if (y1 === y0) { y0 -= 1; y1 += 1; }
    const pad = (y1 - y0) * 0.06; y0 -= sticks.length ? 0 : pad; y1 += pad;
    const L0 = 58, R0 = 14, T0 = 14, B0 = 40;
    const X = (x) => L0 + ((xrev ? x1 - x : x - x0) / (x1 - x0)) * (w - L0 - R0), Y = (y) => h - B0 - ((y - y0) / (y1 - y0)) * (h - T0 - B0);
    const ticks = (a, b) => {
      const raw = (b - a) / 5, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw);
      const out = [];
      for (let t = Math.ceil(a / step) * step; t <= b + step * 1e-9; t += step) out.push(+t.toFixed(10));
      return out;
    };
    const fmt = (t) => (Math.abs(t) >= 1000 || Number.isInteger(t) ? String(Math.round(t)) : String(+t.toPrecision(3)));
    let s = `<svg class="md-plot" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(ylabel)}">`;
    for (const t of ticks(y0, y1)) s += `<line class="grid" x1="${L0}" x2="${w - R0}" y1="${Y(t)}" y2="${Y(t)}"/><text x="${L0 - 6}" y="${Y(t) + 4}" text-anchor="end">${fmt(t)}</text>`;
    for (const t of ticks(x0, x1)) s += `<line class="ax" x1="${X(t)}" x2="${X(t)}" y1="${h - B0}" y2="${h - B0 + 4}"/><text x="${X(t)}" y="${h - B0 + 16}" text-anchor="middle">${fmt(t)}</text>`;
    s += `<line class="ax" x1="${L0}" x2="${w - R0}" y1="${h - B0}" y2="${h - B0}"/><line class="ax" x1="${L0}" x2="${L0}" y1="${T0}" y2="${h - B0}"/>`;
    for (const [x, y] of sticks) s += `<line class="stick" x1="${X(x)}" x2="${X(x)}" y1="${Y(0)}" y2="${Y(y)}"/>`;
    series.forEach((se, i) => {
      s += `<polyline class="s${i}" points="${se.pts.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join(' ')}"/>`;
      if (se.dots) se.pts.forEach(([x, y], k) => { s += `<circle class="dot${se.off?.[k] ? ' off' : ''}" cx="${X(x)}" cy="${Y(y)}" r="3"/>`; });
    });
    legend.forEach((t, i) => { s += `<rect class="lg${i}" x="${L0 + 10 + i * 120}" y="${T0}" width="10" height="3"/><text x="${L0 + 24 + i * 120}" y="${T0 + 5}">${esc(t)}</text>`; });
    s += `<text x="${(L0 + w - R0) / 2}" y="${h - 6}" text-anchor="middle">${esc(xlabel)}</text><text transform="translate(13 ${(T0 + h - B0) / 2}) rotate(-90)" text-anchor="middle">${esc(ylabel)}</text></svg>`;
    return s;
  }
  function spectrum(r, kind, fwhm) {
    const nu = r.frequencies_cm1 || [], amp = (kind === 'raman' ? r.raman_activity_a4_amu : r.ir_intensity_km_mol) || [];
    const pairs = nu.map((x, i) => [x, Number(amp[i]) || 0]).filter(([x]) => x > 0);
    if (!pairs.length) return '<p class="muted">没有实频振动。</p>';
    const top = Math.max(...pairs.map((p) => p[1])) || 1, g2 = (fwhm / 2) ** 2;
    const lo = Math.max(0, Math.min(...pairs.map((p) => p[0])) - 150), hi = Math.max(...pairs.map((p) => p[0])) + 150;
    const curve = Array.from({ length: 400 }, (_, i) => { const x = lo + ((hi - lo) * i) / 399; return [x, pairs.reduce((sum, [c, a]) => sum + a * g2 / ((x - c) ** 2 + g2), 0)]; });
    const ctop = Math.max(...curve.map((p) => p[1])) || 1;
    return plot({ series: [{ pts: curve.map(([x, y]) => [x, y / ctop]) }], sticks: pairs.map(([x, a]) => [x, a / top]), xlabel: '波数（cm⁻¹）', ylabel: kind === 'raman' ? '拉曼活性（相对）' : '红外强度（相对）', xrev: true });
  }
  const warnImag = (n) => (n > 0 ? `<p class="md-warn">有 ${n} 个虚频（表里是负数）：这个结构不是能量极小点，可能是过渡态或没有优化好，热化学数值不可靠。</p>` : '');

  /** What an xtb single point prints besides the energy (server.py adds it to sp and opt): gap, orbitals, dipole, charges. */
  function xtbView(x, c) {
    const items = [];
    if (Number.isFinite(x.gap_ev)) items.push(`HOMO–LUMO 能隙 <b>${f(x.gap_ev, 3)} eV</b>`);
    if (Number.isFinite(x.homo_ev)) items.push(`HOMO ${f(x.homo_ev, 3)} eV`);
    if (Number.isFinite(x.lumo_ev)) items.push(`LUMO ${f(x.lumo_ev, 3)} eV`);
    if (Number.isFinite(x.dipole_debye)) items.push(`偶极矩 <b>${f(x.dipole_debye, 2)} D</b>`);
    const q = Array.isArray(x.charges) ? x.charges : [];
    if (q.length) c(['atom', 'charge_e'], q.map((v, i) => [i, v]));
    return (items.length ? `<p>${items.join('，')}。</p>` : '')
      + (q.length ? `<details><summary>每个原子的部分电荷（e）</summary>${table(['原子', '电荷'], q.map((v, i) => `<tr><td>${i}</td>${td(v, 4)}</tr>`))}</details>` : '')
      + `<p class="muted small">xtb ${esc(x.xtb_version || '')} 在最终结构上的单点结果；能隙和轨道能量是半经验方法的数值，适合比较趋势，不等于实验的光学能隙。</p>`;
  }
  /** Protein MD (OpenMM): the run, the curves, per-residue fluctuation; the trajectory goes to the 3D viewer as PDB. */
  function proteinView(r) {
    const s = r.series || [], fl = r.rmsf || [], fx = r.fixes || {};
    const pts = (k) => s.map((p) => [p.t_ps, p[k]]).filter(([, y]) => Number.isFinite(y));
    const fixes = [];
    if (fx.built_residues) fixes.push(`补建了链内缺失的 ${fx.built_residues} 个残基`);
    if (fx.built_atoms) fixes.push(`补齐了 ${fx.built_atoms} 个缺失的重原子`);
    if (fx.replaced?.length) fixes.push(`把非标准残基换成了标准残基（${esc(fx.replaced.join('、'))}）`);
    if (fx.removed_heterogens) fixes.push(`去掉了 ${fx.removed_heterogens} 个配体、离子或水`);
    const top = [...fl].sort((a, b) => b.a - a.a).slice(0, 5);
    const html = `<p><b translate="no">${esc(r.pdb_id)}</b> · 所选的链 <span translate="no">${esc(r.chains)}</span> · ${r.residues} 个残基 · ${r.atoms} 个原子（含氢）· 在 ${esc(r.platform)} 上以 ${f(r.temperature_k, 0)} K 跑了 ${r.ps} ps${Number.isFinite(r.ns_per_day) ? `（${f(r.ns_per_day, 1)} ns/${document.documentElement.lang === 'en' ? 'day' : '天'}）` : ''}。</p>`
      + `<p>最终 Cα RMSD <b>${f(r.final_rmsd_a, 2)} Å</b>（相对能量最小化后的结构），后一半时间的平均温度 ${f(r.mean_temperature_k, 1)} K；能量最小化把势能从 ${f(r.energy_start_kj, 0)} 降到 ${f(r.energy_minimised_kj, 0)} kJ/mol。</p>`
      + (fixes.length ? `<p class="muted small">PDBFixer：${fixes.join('；')}。</p>` : '')
      + plot({ series: [{ pts: pts('rmsd_a'), dots: true }], xlabel: '时间（ps）', ylabel: 'Cα RMSD（Å）' })
      + plot({ series: [{ pts: pts('rg_a'), dots: true }], xlabel: '时间（ps）', ylabel: '回转半径 Rg（Å）' })
      + (fl.length ? plot({ series: [{ pts: fl.map((x, i) => [i + 1, x.a]) }], xlabel: '残基（按序号）', ylabel: 'Cα 涨落 RMSF（Å）' }) : '')
      + (top.length ? `<p><span>动得最多的残基：</span><span translate="no">${top.map((x) => `${esc(x.chain)}:${esc(x.res)} ${f(x.a, 2)} Å`).join(', ')}</span><span>。链的两端和 loop 常常最活跃。</span></p>` : '')
      + `<details><summary>温度与势能随时间</summary>${plot({ series: [{ pts: pts('temperature_k') }], xlabel: '时间（ps）', ylabel: '温度（K）' })}${plot({ series: [{ pts: pts('epot_kj') }], xlabel: '时间（ps）', ylabel: '势能（kJ/mol）' })}</details>`
      + `<details><summary>序列（${(r.sequence || '').length} 个残基）</summary><p class="md-seq" translate="no">${esc(r.sequence || '')}</p></details>`
      + `<p class="muted small">${esc(r.force_field || '')} · OpenMM ${esc(r.openmm_version || '')} · 步长 ${f(r.timestep_fs, 1)} fs。隐式水、几十皮秒的模拟只能粗看折叠稳不稳和哪些片段柔软，开始时 RMSD 的上升有一部分来自加热和换成溶剂模型；要定量的结论请用显式水、充分平衡、更长时间的模拟（比如在自己的电脑上用 OpenMM 跑）。</p>`;
    const csv = [csvOf(['t_ps', 'epot_kj', 'temperature_k', 'rmsd_a', 'rg_a'], s.map((p) => [p.t_ps, p.epot_kj, p.temperature_k, p.rmsd_a, p.rg_a])),
      csvOf(['chain', 'residue', 'rmsf_a'], fl.map((x) => [x.chain, x.res, x.a]))].join('\n');
    return { html, csv, xyz: '', pdb: r.trajectory_pdb || '', finalPdb: r.final_pdb || '' };
  }
  /** ts / neb: verdict, energy profile along the IRC, the NEB band, barriers, and two animations (path, imaginary mode). */
  function tsView(r) {
    const pr = TS.profile(r), b = TS.barriers(r), bd = TS.band(r), fr = r.frequencies_cm1 || [];
    const notes = TS.verdict(r).map(([k, t]) => `<p class="${k === 'ok' ? 'md-note' : 'md-warn'}">${esc(t)}</p>`).join('');
    let html = `<p>过渡态能量 <b>${f(r.ts_energy_ev, 4)} eV</b>（Sella ${r.ts_steps ?? '?'} 步，最大受力 ${f(r.ts_fmax_ev_a, 4)} eV/Å）。</p>${notes}`;
    if (pr.pts.length) {
      html += table(['', 'kcal/mol', 'eV'], [['左端 → 过渡态的能垒', b.left], ['右端 → 过渡态的能垒', b.right], ['反应能（右端 − 左端）', b.reaction]].map(([n, v]) => `<tr><td>${n}</td>${td(v, 2)}${td(v / KCAL, 3)}</tr>`))
        + plot({ series: [{ pts: pr.pts, dots: true }], xlabel: '反应坐标 s（√amu·Å，过渡态在 0）', ylabel: '相对过渡态的能量（kcal/mol）' })
        + `<p class="muted small">IRC：左端 ${r.irc?.reverse?.irc_steps ?? '?'} 步、右端 ${r.irc?.forward?.irc_steps ?? '?'} 步（每步 0.1 √amu·Å），之后两端各自优化到极小点（曲线最外面的点）。“左”“右”只是 IRC 的两个方向，哪边是反应物要看结构。</p>`;
    } else html += '<p class="muted small">没有做 IRC，只给出过渡态和频率。</p>';
    if (bd.length) html += plot({ series: [{ pts: bd, dots: true }], xlabel: 'NEB 图像（0 是反应物）', ylabel: '相对反应物的能量（kcal/mol）', h: 200 })
      + `<p class="muted small">NEB ${r.neb.neb_steps} 步${r.neb.neb_converged ? '' : '（没收敛）'}，爬坡图像 NEB ${r.neb.ci_steps} 步${r.neb.ci_converged ? '' : '（没收敛）'}；第 ${r.neb.highest_image} 个图像最高，交给 Sella 精修。</p>`;
    html += `<p class="small muted">振动频率（cm⁻¹，共 ${fr.length} 个）：</p><div class="md-freqs">${fr.map((v) => `<span class="${v < 0 ? 'neg' : ''}">${f(v, 1)}</span>`).join('')}</div>`
      + `<div class="btns md-ts-anim">${r.path_xyz ? '<button type="button" class="button small" data-act="ts-anim" data-what="path" aria-pressed="false">播放反应路径</button>' : ''}${r.imag_mode && r.imag_cm1 < 0 ? '<button type="button" class="button small" data-act="ts-anim" data-what="mode" aria-pressed="false">播放虚频振动</button>' : ''}<button type="button" class="button small" data-act="ts-xyz">下载过渡态（.xyz）</button>${r.irc ? '<button type="button" class="button small" data-act="ts-ends">下载两端的极小点（.xyz）</button>' : ''}</div>`
      + `<p class="muted small">${esc(r.method || '')}。Sella（LGPL-3.0）作为库调用；论文里请引用 Hermes et al., J. Chem. Theory Comput. 2022（Sella）和所用的模型。</p>`;
    return { html, csv: TS.csv(r), xyz: r.path_xyz || r.ts_xyz || '', modeXyz: TS.modeFrames(r.ts_xyz, r.imag_mode) };
  }
  /** One result: what it shows, plus the CSV and XYZ its buttons hand out. */
  function view(r) {
    const csv = [], c = (head, rows) => csv.push(csvOf(head, rows));
    let html = '', xyzOut = r.xyz || '';
    const e4 = f(r.energy_ev, 4); // tags stay in the templates so i18n-extract sees whole text nodes
    switch (r.job) {
      case 'sp': {
        const F = r.forces_ev_a || [];
        html = `<p>能量 <b>${e4} eV</b>，最大受力 ${f(r.fmax_ev_a, 4)} eV/Å。</p><details><summary>每个原子的受力（eV/Å）</summary>${table(['原子', 'Fx', 'Fy', 'Fz'], F.map((v, i) => `<tr><td>${i}</td>${td(v[0], 4)}${td(v[1], 4)}${td(v[2], 4)}</tr>`))}</details>`;
        c(['atom', 'fx_ev_a', 'fy_ev_a', 'fz_ev_a'], F.map((v, i) => [i, ...v]));
        break;
      }
      case 'opt':
        html = `<p>能量 <b>${e4} eV</b>，${r.steps ?? '?'} 步，最大受力 ${f(r.fmax_ev_a, 4)} eV/Å。</p>${r.converged === false ? '<p class="md-warn">优化没有在步数上限内收敛，结构可能不是极小点。</p>' : ''}`;
        c(['energy_ev', 'steps', 'converged', 'fmax_ev_a'], [[r.energy_ev, r.steps, r.converged, r.fmax_ev_a]]);
        break;
      case 'freq': {
        const t = r.thermo || {}, fr = r.frequencies_cm1 || [];
        html = `<p>优化后的能量 <b>${e4} eV</b>（优化 ${r.steps ?? '?'} 步）${r.linear ? '，线性分子' : ''}。</p>${warnImag(r.n_imag)}`
          + `<p class="small muted">振动频率（cm⁻¹，共 ${fr.length} 个）：</p><div class="md-freqs">${fr.map((v) => `<span class="${v < 0 ? 'neg' : ''}">${f(v, 1)}</span>`).join('')}</div>`
          + table([`热化学（${f(t.temperature_k, 2)} K）`, 'eV', 'kcal/mol'], [['零点能 ZPE', r.zpe_ev], ['焓校正 H_corr', t.h_corr_ev], ['吉布斯自由能校正 G_corr', t.g_corr_ev], ['焓 H', t.h_ev], ['吉布斯自由能 G', t.g_ev]].map(([n, v]) => `<tr><td>${n}</td>${td(v, 4)}${td(v * KCAL, 2)}</tr>`).concat([`<tr><td>熵 S</td><td class="n">${f(t.s_ev_k * 1e3, 4)} meV/K</td><td class="n">${f(t.s_ev_k * KCAL * 1e3, 2)} cal/(mol·K)</td></tr>`]));
        c(['mode', 'frequency_cm1'], fr.map((v, i) => [i + 1, v]));
        c(['quantity', 'value'], [['energy_ev', r.energy_ev], ['zpe_ev', r.zpe_ev], ['temperature_k', t.temperature_k], ['h_corr_ev', t.h_corr_ev], ['s_ev_k', t.s_ev_k], ['g_corr_ev', t.g_corr_ev], ['h_ev', t.h_ev], ['g_ev', t.g_ev], ['n_imag', r.n_imag]]);
        break;
      }
      case 'conf': {
        const cs = r.conformers || [];
        html = `<p>生成 ${r.n_generated ?? '?'} 个构象，去重后 ${r.n_unique ?? cs.length} 个；Boltzmann 权重按 ${f(r.temperature_k, 2)} K 计算。</p>`
          + table(['排序', '相对能量（kcal/mol）', 'Boltzmann 权重', '能量（eV）', ''], cs.map((x, i) => `<tr><td>${x.rank}</td>${td(x.rel_kcal, 2)}<td class="n">${f(x.weight * 100, 1)}%</td>${td(x.energy_ev, 4)}<td><button type="button" class="text-button" data-act="conf-xyz" data-k="${i}">下载</button></td></tr>`));
        c(['rank', 'energy_ev', 'rel_kcal', 'weight'], cs.map((x) => [x.rank, x.energy_ev, x.rel_kcal, x.weight]));
        xyzOut = cs.map((x) => x.xyz || '').join('') || xyzOut;
        break;
      }
      case 'scan': {
        const pts = r.points || [];
        html = `<p>二面角 ${esc((r.atoms || []).join('-'))}，${pts.length} 个点；最高相对能量 <b>${f(Math.max(...pts.map((x) => x.rel_kcal)), 2)} kcal/mol</b>。${pts.some((x) => x.converged === false) ? '红点是没有收敛的点。' : ''}</p>`
          + plot({ series: [{ pts: pts.map((x) => [x.angle_deg, x.rel_kcal]), dots: true, off: pts.map((x) => x.converged === false) }], xlabel: '二面角（°）', ylabel: '相对能量（kcal/mol）' });
        c(['angle_deg', 'energy_ev', 'rel_kcal', 'converged'], pts.map((x) => [x.angle_deg, x.energy_ev, x.rel_kcal, x.converged]));
        break;
      }
      case 'md': {
        const se = r.series || [], e0 = se[0]?.epot_ev ?? 0;
        html = `<p>平均温度 <b>${f(r.mean_temperature_k, 1)} K</b>，模拟时长 ${f(se.at(-1)?.t_fs, 0)} fs。</p>`
          + plot({ series: [{ pts: se.map((x) => [x.t_fs, x.epot_ev - e0]) }, { pts: se.map((x) => [x.t_fs, x.ekin_ev]) }, { pts: se.map((x) => [x.t_fs, x.epot_ev - e0 + x.ekin_ev]) }], legend: ['势能 − 初始势能', '动能', '总能量 − 初始势能'], xlabel: '时间（fs）', ylabel: '能量（eV）' })
          + plot({ series: [{ pts: se.map((x) => [x.t_fs, x.temperature_k]) }], xlabel: '时间（fs）', ylabel: '温度（K）', h: 200 });
        c(['t_fs', 'epot_ev', 'ekin_ev', 'temperature_k'], se.map((x) => [x.t_fs, x.epot_ev, x.ekin_ev, x.temperature_k]));
        break;
      }
      case 'rxn': {
        const sp = r.species || [], hasG = sp.some((x) => x.g_ev !== undefined);
        html = `<p class="smi">${esc(r.reaction)}</p><p>反应能 ΔE = <b>${f(r.delta_e_ev, 3)} eV</b>（换算为 ${f(r.delta_e_kcal, 2)} kcal/mol）。</p>${r.delta_g_ev !== undefined ? `<p>反应自由能 ΔG(${f(r.temperature_k, 2)} K) = <b>${f(r.delta_g_ev, 3)} eV</b>（换算为 ${f(r.delta_g_kcal, 2)} kcal/mol）。</p>` : ''}`
          + table(['', 'SMILES', '个数', '电荷', '自旋', 'E（eV）', ...(hasG ? ['G（eV）'] : [])], sp.map((x) => `<tr><td>${x.side === 'product' ? '产物' : '反应物'}</td><td class="smi">${esc(x.smiles)}</td><td>${x.count}</td><td>${x.charge}</td><td>${x.spin}</td>${td(x.energy_ev, 4)}${hasG ? td(x.g_ev, 4) : ''}</tr>`));
        c(['side', 'smiles', 'count', 'charge', 'spin', 'energy_ev', 'g_ev'], sp.map((x) => [x.side, x.smiles, x.count, x.charge, x.spin, x.energy_ev, x.g_ev]));
        break;
      }
      case 'ipea': {
        const rows = [];
        if (r.ip_ev !== undefined || r.ea_ev !== undefined) rows.push(['绝热', r.ip_ev, r.ea_ev]);
        if (r.ip_vertical_ev !== undefined || r.ea_vertical_ev !== undefined) rows.push(['垂直', r.ip_vertical_ev, r.ea_vertical_ev]);
        html = `<p>中性分子能量 <b>${e4} eV</b>。</p>${table(['', 'IP（eV）', 'EA（eV）'], rows.map(([n, ip, ea]) => `<tr><td>${n}</td>${td(ip)}${td(ea)}</tr>`))}<p class="muted small">IP = E(+1) − E(0)，EA = E(0) − E(−1)；绝热值每个电荷态各自优化，垂直值都用中性分子的结构。</p>`;
        c(['smiles', 'model', 'ip_ev', 'ea_ev', 'ip_vertical_ev', 'ea_vertical_ev'], [[r.smiles, r.model, r.ip_ev, r.ea_ev, r.ip_vertical_ev, r.ea_vertical_ev]]);
        break;
      }
      case 'spin': {
        const s = r.states || [], low = s.reduce((a, b) => (b.energy_ev < a.energy_ev ? b : a), s[0] || {});
        html = `<p>能隙 <b>${f(r.gap_ev, 3)} eV</b>（${f(r.gap_kcal, 2)} kcal/mol），垂直能隙 ${f(r.vertical_gap_ev, 3)} eV；能量较低的是自旋多重度 ${low.spin ?? '?'}。</p>`
          + table(['自旋多重度', '能量（eV）', '相对能量（kcal/mol）'], s.map((x) => `<tr><td>${x.spin}</td>${td(x.energy_ev, 4)}${td((x.energy_ev - low.energy_ev) * KCAL, 2)}</tr>`));
        c(['spin', 'energy_ev'], s.map((x) => [x.spin, x.energy_ev]));
        xyzOut = s.map((x) => x.xyz || '').join('') || xyzOut;
        break;
      }
      case 'bde': {
        const fr = r.fragments || [];
        html = `<p>断开的键 ${esc((r.bond || []).join('–'))}：BDE = <b>${f(r.bde_kcal, 1)} kcal/mol</b>（换算为 ${f(r.bde_ev, 3)} eV）。</p>${r.bdh298_kcal !== undefined ? `<p>298 K 键解离焓：<b>${f(r.bdh298_kcal, 1)} kcal/mol</b></p>` : ''}`
          + table(['', 'SMILES', '自旋', '能量（eV）'], [`<tr><td>分子</td><td class="smi">${esc(r.smiles)}</td><td>${r.spin ?? 1}</td>${td(r.parent_energy_ev, 4)}</tr>`, ...fr.map((x, i) => `<tr><td>碎片 ${i + 1}</td><td class="smi">${esc(x.smiles)}</td><td>${x.spin}</td>${td(x.energy_ev, 4)}</tr>`)]);
        c(['species', 'smiles', 'spin', 'energy_ev'], [['parent', r.smiles, r.spin, r.parent_energy_ev], ...fr.map((x, i) => [`fragment${i + 1}`, x.smiles, x.spin, x.energy_ev])]);
        break;
      }
      case 'pa': {
        const pa = r.mode !== 'deprotonate';
        html = `<p>原子 ${r.site}：${pa ? '质子亲和能' : '去质子化能'} <b>${f(r.value_kcal, 1)} kcal/mol</b>（换算为 ${f(r.value_ev, 3)} eV）。</p>${r.enthalpy_kcal !== undefined ? `<p>298 K 下的焓变：<b>${f(r.enthalpy_kcal, 1)} kcal/mol</b></p>` : ''}`
          + table(['', '能量（eV）'], [`<tr><td>${pa ? '碱 B' : '碱 A⁻'}</td>${td(r.energies?.base_ev, 4)}</tr>`, `<tr><td>${pa ? '共轭酸 BH⁺' : '酸 AH'}</td>${td(r.energies?.acid_ev, 4)}</tr>`]);
        c(['site', 'mode', 'base_ev', 'acid_ev', 'value_ev', 'value_kcal', 'enthalpy_kcal'], [[r.site, r.mode, r.energies?.base_ev, r.energies?.acid_ev, r.value_ev, r.value_kcal, r.enthalpy_kcal]]);
        break;
      }
      case 'polar': {
        const t = r.polarizability_tensor_a3 || [], v = r.dipole_vector || [], w = Array.isArray(r.weights) ? r.weights : [];
        const nc = Number(r.conformers) || w.length; // server.py: conformers is how many were averaged, weights their Boltzmann weights
        html = `<p>偶极矩 <b>${f(r.dipole_debye, 2)} D</b>${v.length ? `（分量 ${v.map((x) => f(x, 2)).join(' / ')} D）` : ''}，各向同性极化率 <b>${f(r.polarizability_a3, 2)} Å³</b>${nc ? `，按 ${nc} 个构象的 Boltzmann 权重平均。` : '。'}</p>`
          + (t.length ? table(['α（Å³）', 'x', 'y', 'z'], ['x', 'y', 'z'].map((a, i) => `<tr><th>${a}</th>${[0, 1, 2].map((k) => td(t[i]?.[k], 2)).join('')}</tr>`)) : '')
          + (w.length ? `<details><summary>各构象的权重</summary>${table(['构象', '权重'], w.map((x, i) => `<tr><td>${i + 1}</td><td class="n">${f(x * 100, 1)}%</td></tr>`))}</details>` : '')
          + `<p class="muted small">结构用 ${esc(MODELS[r.geometry_model]?.name || r.geometry_model || 'MACE-OFF23 medium')} 优化，偶极矩和极化率由 MACE-MDP 预测。</p>`;
        c(['smiles', 'dipole_debye', 'polarizability_a3', 'alpha_xx', 'alpha_yy', 'alpha_zz', 'alpha_xy', 'alpha_xz', 'alpha_yz'], [[r.smiles, r.dipole_debye, r.polarizability_a3, t[0]?.[0], t[1]?.[1], t[2]?.[2], t[0]?.[1], t[0]?.[2], t[1]?.[2]]]);
        break;
      }
      case 'ir': {
        const fr = r.frequencies_cm1 || [];
        const specGroup = window.MolAstriaWidgets?.radioGroupHTML
          ? window.MolAstriaWidgets.radioGroupHTML({
            name: `spec-${r.__i}`,
            legend: ['光谱类型', 'Spectrum type'],
            legendHidden: true,
            inline: true,
            className: 'md-spec-group',
            options: [
              { value: 'ir', label: ['红外', 'IR'], checked: true, attrs: { 'data-act': 'spec' } },
              { value: 'raman', label: ['拉曼', 'Raman'], attrs: { 'data-act': 'spec' } },
            ],
          })
          : `<fieldset class="mw-radiogroup mw-radiogroup-inline md-spec-group"><legend class="sr-only">光谱类型</legend><label><input type="radio" name="spec-${r.__i}" value="ir" checked data-act="spec"> 红外</label><label><input type="radio" name="spec-${r.__i}" value="raman" data-act="spec"> 拉曼</label></fieldset>`;
        html = `${warnImag(r.n_imag)}<div class="md-spec-ctl">${specGroup}<label>展宽（半峰宽）<input type="range" min="2" max="100" value="20" data-act="spec"><span class="md-fwhm">20</span> cm⁻¹</label></div><div class="md-spec">${spectrum(r, 'ir', 20)}</div>`
          + `<details><summary>振动模式（${fr.length} 个）</summary>${table(['波数（cm⁻¹）', '红外强度（km/mol）', '拉曼活性（Å⁴/amu）'], fr.map((x, i) => `<tr>${td(x, 1, true)}${td(r.ir_intensity_km_mol?.[i], 2)}${td(r.raman_activity_a4_amu?.[i], 2)}</tr>`))}</details>`
          + `<p class="muted small">振动模式来自 ${esc(MODELS[r.geometry_model]?.name || r.geometry_model || 'MACE-OFF23 medium')}；谱线按洛伦兹线型展宽，强度归一化到最高峰。</p>`;
        c(['frequency_cm1', 'ir_intensity_km_mol', 'raman_activity_a4_amu'], fr.map((x, i) => [x, r.ir_intensity_km_mol?.[i], r.raman_activity_a4_amu?.[i]]));
        break;
      }
      case 'ts': case 'neb': return tsView(r);
      case 'pmd': return proteinView(r);
      default: html = `<p>能量 <b>${e4} eV</b></p>`;
    }
    if (r.xtb && typeof r.xtb === 'object') html += xtbView(r.xtb, c);
    return { html, csv: csv.join('\n'), xyz: xyzOut };
  }
  /** What the Code Desk needs to write an input from this result: every frame, which one to start on, and each
      frame's own charge and multiplicity when they differ (spin states, the species of a reaction). */
  function codeImport(x) {
    const r = x.r, charge = Number.isInteger(r.charge) ? r.charge : 0, mult = Number.isInteger(r.spin) ? r.spin : 1;
    const low = (arr, key) => arr.reduce((k, v, i) => (Number(v?.[key]) < Number(arr[k]?.[key]) ? i : k), 0);
    let frame = 0, meta = null;
    if (r.job === 'spin') { // one frame per state, the view joins them in this order
      const s = r.states || [];
      meta = s.map((v) => ({ charge, mult: v.spin }));
      frame = low(s, 'energy_ev');
    } else if (r.job === 'rxn') { // server.py writes one frame per distinct (smiles, charge, spin), in order of appearance
      const seen = new Set();
      meta = [];
      for (const v of r.species || []) {
        const k = `${v.smiles}|${v.charge}|${v.spin}`;
        if (!seen.has(k)) { seen.add(k); meta.push({ charge: v.charge, mult: v.spin }); }
      }
    } else if (r.job === 'scan') frame = low(r.points || [], 'energy_ev');
    else if (r.job === 'md') frame = Math.max(0, (x.view.xyz.match(/^\s*\d+\s*$/gm) || []).length - 1);
    // conf: the frames come sorted, rank 1 first
    const tag = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20);
    return { xyz: x.view.xyz, frame, meta, charge, mult, name: `${tag(x.model.split('-')[0]) || 'model'}-${tag(r.job) || 'mol'}`, model: MODELS[x.model]?.name || x.model, job: JOBS[r.job]?.name || r.job };
  }
  /** The few numbers the comparison table shows for each job. */
  function summary(r) {
    const t = r.thermo || {};
    switch (r.job) {
      case 'sp': return [['能量（eV）', f(r.energy_ev, 4)], ['最大受力（eV/Å）', f(r.fmax_ev_a, 4)]];
      case 'opt': return [['能量（eV）', f(r.energy_ev, 4)], ['步数', r.steps ?? '—'], ['收敛', r.converged === false ? '否' : '是']];
      case 'freq': return [['能量（eV）', f(r.energy_ev, 4)], ['虚频数', r.n_imag ?? '—'], ['最低频率（cm⁻¹）', f(Math.min(...(r.frequencies_cm1 || [NaN])), 1)], ['零点能（eV）', f(r.zpe_ev, 4)], ['G（eV）', f(t.g_ev, 4)]];
      case 'conf': return [['不重复的构象', r.n_unique ?? '—'], ['最低能量（eV）', f(r.conformers?.[0]?.energy_ev, 4)], ['最低构象权重', f((r.conformers?.[0]?.weight ?? NaN) * 100, 1) + '%']];
      case 'scan': return [['最高相对能量（kcal/mol）', f(Math.max(...(r.points || []).map((x) => x.rel_kcal)), 2)]];
      case 'md': return [['平均温度（K）', f(r.mean_temperature_k, 1)]];
      case 'rxn': return [['ΔE（kcal/mol）', f(r.delta_e_kcal, 2)], ['ΔG（kcal/mol）', f(r.delta_g_kcal, 2)]];
      case 'ipea': return [['绝热 IP（eV）', f(r.ip_ev)], ['绝热 EA（eV）', f(r.ea_ev)], ['垂直 IP（eV）', f(r.ip_vertical_ev)], ['垂直 EA（eV）', f(r.ea_vertical_ev)]];
      case 'spin': return [['能隙（eV）', f(r.gap_ev, 3)], ['能隙（kcal/mol）', f(r.gap_kcal, 2)], ['垂直能隙（eV）', f(r.vertical_gap_ev, 3)]];
      case 'bde': return [['BDE（kcal/mol）', f(r.bde_kcal, 1)], ['BDH298（kcal/mol）', f(r.bdh298_kcal, 1)]];
      case 'pa': return [[r.mode === 'deprotonate' ? '去质子化能（kcal/mol）' : '质子亲和能（kcal/mol）', f(r.value_kcal, 1)]];
      case 'polar': return [['偶极矩（D）', f(r.dipole_debye, 2)], ['极化率（Å³）', f(r.polarizability_a3, 2)]];
      case 'ir': return [['振动模式', (r.frequencies_cm1 || []).length]];
      case 'ts': case 'neb': { const b = TS.barriers(r); return [['过渡态能量（eV）', f(r.ts_energy_ev, 4)], ['虚频（cm⁻¹）', f(r.imag_cm1, 0)], ['明显的虚频数', r.n_imag_significant ?? '—'], ['左端能垒（kcal/mol）', f(b.left, 2)], ['右端能垒（kcal/mol）', f(b.right, 2)]]; }
      case 'pmd': return [['最终 Cα RMSD（Å）', f(r.final_rmsd_a, 2)], ['平均温度（K）', f(r.mean_temperature_k, 1)]];
      default: return [['能量（eV）', f(r.energy_ev, 4)]];
    }
  }
  /** One row per model: the numbers a reader of the pipeline wants side by side. */
  function flowRows() {
    const models = [...new Set(shown.map((x) => x.model))];
    return models.map((m) => {
      const fr = shown.find((x) => x.model === m && x.job === 'freq')?.r, ip = shown.find((x) => x.model === m && x.job === 'ipea')?.r;
      const why = shown.find((x) => x.model === m && (x.error || x.stop)), err = why ? why.error || why.stop : '';
      const t = fr?.thermo || {};
      return { m, err, cells: [fr?.energy_ev, fr?.n_imag, fr?.zpe_ev, t.g_ev, ip?.ip_ev, ip?.ip_vertical_ev, ip?.ea_ev, ip?.ea_vertical_ev], T: t.temperature_k };
    });
  }
  const FLOW_HEAD = ['E（eV）', '虚频数', 'ZPE（eV）', 'G（eV）', '绝热 IP（eV）', '垂直 IP（eV）', '绝热 EA（eV）', '垂直 EA（eV）'];
  const FLOW_KEYS = ['energy_ev', 'n_imag', 'zpe_ev', 'g_ev', 'ip_adiabatic_ev', 'ip_vertical_ev', 'ea_adiabatic_ev', 'ea_vertical_ev'];
  function flowTable() {
    const rows = flowRows(), T = rows.find((r) => r.T)?.T;
    const cell = (v, k) => (k === 1 ? `<td class="n${v > 0 ? ' neg' : ''}">${v ?? '—'}</td>` : td(v, k === 0 || k === 2 || k === 3 ? 4 : 3));
    const body = rows.map((r) => `<tr><td>${esc(MODELS[r.m].name)}</td>${r.cells.map(cell).join('')}</tr>${r.err ? `<tr><td></td><td colspan="${FLOW_HEAD.length}" class="muted small">${esc(r.err)}</td></tr>` : ''}`);
    const n = shown.filter((x) => x.r).length;
    return `<div class="md-res md-cmp md-flow"><h3>流水线汇总${busy ? '（还在算）' : ''}</h3>${table(['模型', ...FLOW_HEAD], body)}`
      + `<p class="muted small">同一个结构走完两步：第 1 步优化并算频率${T ? `（热化学按 ${f(T, 2)} K）` : ''}，第 2 步在第 1 步优化好的结构上算电离能和电子亲和能。IP = E(+1) − E(0)，EA = E(0) − E(−1)；绝热值每个电荷态各自再优化，垂直值都用中性分子的结构。已完成 ${n} 步。</p>`
      + `<div class="btns"><button type="button" class="button small" data-act="flow-csv">复制汇总 CSV</button></div></div>`;
  }
  /** Mol* viewers in the results hold a WebGL context and observers on <html>: dispose them before the results are redrawn. */
  function dropMolstar() { for (const b of $('m-result').querySelectorAll('.md-ms')) b.ms?.destroy(); }
  function paint() {
    const box = $('m-result');
    dropMolstar();
    if (!shown.length) { box.innerHTML = ''; return; }
    let html = '';
    if (shown.some((x) => x.flow)) html += flowTable();
    else if (shown.length > 1) {
      const first = shown.find((x) => x.r), cols = first ? summary(first.r).map(([k]) => k) : [];
      html += `<div class="md-res md-cmp"><h3>多模型对比 · ${esc(JOBS[shown[0].job].name)}</h3>${table(['模型', ...cols], shown.map((x) => (x.r ? `<tr><td>${esc(MODELS[x.model].name)}</td>${summary(x.r).map(([, v]) => `<td class="n">${esc(v)}</td>`).join('')}</tr>` : `<tr><td>${esc(MODELS[x.model].name)}</td><td colspan="${Math.max(1, cols.length)}" class="muted">${esc(x.error)}</td></tr>`)))}<div class="btns"><button type="button" class="button small" data-act="cmp-csv">复制对比 CSV</button></div></div>`;
    }
    shown.forEach((x, i) => {
      const M = MODELS[x.model];
      if (x.stop) { html += `<div class="md-note md-flow-stop"><b>${esc(M.name)}</b> · <b>第 ${x.flow} 步没有算</b>：${esc(x.stop)}</div>`; return; }
      if (x.error) { html += `<div class="md-err"><b>${esc(M.name)}</b>：${esc(x.error)}</div>`; return; }
      x.r.__i = i;
      const v = view(x.r);
      x.view = v;
      const lab = x.r.job === 'ipea' && x.r.model === 'uma-s-1p2p1' && Number.isFinite(x.r.ip_uma_s ?? x.r.ip_ev) && x.r.ip_ev !== undefined;
      const head = `<h3>${x.flow ? `<span class="md-flow-n">第 ${x.flow} 步</span>` : ''}<span>计算完成 · ${esc(M.name)} · ${esc(JOBS[x.r.job]?.name || x.r.job)}${x.r.fake ? '（测试数据）' : ''}</span></h3>`;
      const btns = `<div class="btns">${lab ? `<button type="button" class="button primary small" data-act="lab" data-i="${i}">导入 AI 实验室 <i class="ico-ext ico-right" aria-hidden="true"></i></button>` : ''}${v.csv ? `<button type="button" class="button small" data-act="csv" data-i="${i}">复制 CSV</button>` : ''}${v.xyz ? `<button type="button" class="button small" data-act="3d" data-i="${i}" aria-expanded="false">3D 结构</button>` : ''}${v.xyz ? `<button type="button" class="button small" data-act="xyz" data-i="${i}">下载结构（.xyz${(v.xyz.match(/^\s*\d+\s*$/gm) || []).length > 1 ? '，多帧' : ''}）</button>` : ''}${v.xyz ? `<button type="button" class="button small" data-act="code" data-i="${i}">送进代码台写输入 <i class="ico-ext ico-right" aria-hidden="true"></i></button>` : ''}${v.pdb ? `<button type="button" class="button small" data-act="3d" data-i="${i}" aria-expanded="false">3D 轨迹（Cα）</button><button type="button" class="button small" data-act="pdb-traj" data-i="${i}">下载轨迹（.pdb，多帧）</button>` : ''}${v.finalPdb ? `<button type="button" class="button small" data-act="pdb-final" data-i="${i}">下载最终结构（.pdb）</button>` : ''}</div>`
        + (v.pdb && window.MolAstriaMolstar ? `<div class="btns md-ms-btns"><span class="muted small">用 Mol* 看：</span><button type="button" class="button small" data-act="ms" data-src="traj" data-i="${i}" aria-expanded="false">轨迹（按 RMSF 着色）</button>${x.r.pdb_id ? `<button type="button" class="button small" data-act="ms" data-src="start" data-i="${i}" aria-expanded="false">起始结构（RCSB ${esc(x.r.pdb_id)}）</button>` : ''}${v.finalPdb ? `<button type="button" class="button small" data-act="ms" data-src="final" data-i="${i}" aria-expanded="false">最终结构（全部重原子）</button>` : ''}</div>` : '');
      const what = M.kind === 'ff' ? '经典力场的模拟，不是量子化学计算' : M.tier === 'open' ? '半经验量子化学（xTB）的结果，不是 DFT 计算' : '机器学习势的预测，不是 DFT 计算';
      const foot = `<p class="muted small">用时 ${x.r.seconds ?? '?'} 秒 · <span>${what}</span>${x.r.direct_forces ? '<span> · 直接受力型模型：力不是能量的导数，频率由受力差分得到</span>' : ''}。</p>`;
      const body = shown.length > 1 ? `<details${i === 0 || (x.flow && new Set(shown.map((y) => y.model)).size === 1) ? ' open' : ''}><summary>完整结果</summary>${v.html}</details>` : v.html;
      html += `<div class="md-res" data-i="${i}">${head}${body}${btns}<div class="md-3d" hidden></div>${v.pdb ? '<div class="md-ms" hidden></div>' : ''}${foot}</div>`;
    });
    box.innerHTML = html;
  }
  $('m-result').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.dataset.act === 'spec') return;
    const x = shown[Number(b.closest('[data-i]')?.dataset.i ?? b.dataset.i)];
    const stem = `${(x?.r?.smiles || x?.r?.pdb_id || 'molecule').replace(/[^\w.-]+/g, '_').slice(0, 40)}_${x?.model || ''}_${x?.r?.job || ''}`;
    if (b.dataset.act === 'flow-csv') copy(csvOf(['model', ...FLOW_KEYS, 'note'], flowRows().map((r) => [r.m, ...r.cells, r.err])));
    if (b.dataset.act === 'cmp-csv') {
      const first = shown.find((y) => y.r), cols = first ? summary(first.r).map(([k]) => k) : [];
      copy(csvOf(['model', ...cols], shown.map((y) => [y.model, ...(y.r ? summary(y.r).map(([, v]) => v) : [y.error])])));
    }
    if (!x?.view) return;
    if (b.dataset.act === 'csv') copy(x.view.csv);
    if (b.dataset.act === '3d') { // the structure the job returned, every frame of it (conformers, spin states)
      const box = b.closest('.md-res').querySelector('.md-3d'), open = box.hidden;
      box.hidden = !open; b.setAttribute('aria-expanded', String(open));
      const src = x.view.pdb ? { pdb: x.view.pdb, label: `${x.r.pdb_id} 的 Cα 轨迹` } : { xyz: x.view.xyz, label: `${MODELS[x.model]?.name || ''} 算出的结构` };
      if (open && !box.dataset.ready && window.MolAstriaMol3D) window.MolAstriaMol3D.mount(box, { ...src, name: stem }).catch(() => { /* the box says why */ });
    }
    if (b.dataset.act === 'ts-anim') { tsAnimate(b, x, stem); return; }
    if (b.dataset.act === 'ts-xyz') save(`${stem}_ts.xyz`, x.r.ts_xyz || '', 'chemical/x-xyz');
    if (b.dataset.act === 'ts-ends') save(`${stem}_irc_ends.xyz`, (x.r.irc?.reverse?.xyz || '') + (x.r.irc?.forward?.xyz || ''), 'chemical/x-xyz');
    if (b.dataset.act === 'ms') { // Mol* (viewer/molstar.js): the Cα trajectory coloured by RMSF, the PDB entry it started from, or the final heavy-atom structure
      const res = b.closest('.md-res'), box = res.querySelector('.md-ms'), want = b.dataset.src;
      const again = !box.hidden && box.dataset.src === want;
      for (const o of res.querySelectorAll('[data-act=ms]')) o.setAttribute('aria-expanded', String(!again && o === b));
      box.ms?.destroy();
      box.hidden = again;
      if (again) { delete box.dataset.src; return; }
      box.dataset.src = want;
      const r = x.r, rmsf = r.rmsf || [];
      // the Mol* box is translate="no", so its aria-label has to be in the page language already
      const en = document.documentElement.lang === 'en', id = r.pdb_id || '';
      const opts = want === 'traj' ? { pdbText: x.view.pdb, rmsf, label: en ? `Cα trajectory of ${id}` : `${id} 的 Cα 轨迹`, name: `${stem}_trajectory` }
        : want === 'final' ? { pdbText: x.view.finalPdb, rmsf, color: 'chain-id', label: en ? `${id} at the end of the simulation` : `${id} 模拟结束时的结构`, name: `${stem}_final` }
          : { pdbId: r.pdb_id, label: en ? `${id} (RCSB PDB)` : `${id}（RCSB PDB）`, name: r.pdb_id };
      window.MolAstriaMolstar?.open(box, opts).catch(() => { /* the box says why */ });
    }
    if (b.dataset.act === 'pdb-traj') save(`${stem}_trajectory_ca.pdb`, x.view.pdb, 'chemical/x-pdb');
    if (b.dataset.act === 'pdb-final') save(`${stem}_final.pdb`, x.view.finalPdb, 'chemical/x-pdb');
    if (b.dataset.act === 'xyz') save(`${stem}.xyz`, x.view.xyz, 'chemical/x-xyz');
    if (b.dataset.act === 'conf-xyz') save(`${stem}_${Number(b.dataset.k) + 1}.xyz`, x.r.conformers[Number(b.dataset.k)].xyz || '', 'chemical/x-xyz');
    // results live only in memory: leaving mid-run abandons a job that is already paid for, so both hand-offs wait for the run to end
    if ((b.dataset.act === 'code' || b.dataset.act === 'lab') && busy) { toast('还在算，这一轮算完再送过去'); return; }
    if (b.dataset.act === 'code') { // the Code Desk reads molastria-code-import once, then writes PySCF / ORCA / … input from it
      try { localStorage.setItem('molastria-code-import', JSON.stringify(codeImport(x))); } catch { toast('浏览器存储不可用，请下载结构后在代码台粘贴'); return; }
      location.href = '../code/index.html#input';
    }
    if (b.dataset.act === 'lab') { // the AI Lab reads UMA-S adiabatic IP / EA columns, the same hand-off as the Meta page used
      const csv = `smiles,name,ip_uma_s,ea_uma_s\n${x.r.smiles},,${x.r.ip_uma_s ?? x.r.ip_ev},${x.r.ea_uma_s ?? x.r.ea_ev}`;
      try { localStorage.setItem('molastria-lab-import', csv); } catch { toast('浏览器存储不可用，请复制 CSV 到 AI 实验室手动导入'); return; }
      location.href = '../lab/index.html#workbench';
    }
  });
  /** Plays the IRC path or the imaginary mode in the result's 3D box, frame by frame; a second click stops it. */
  const anims = new WeakMap(), mounts = new WeakMap();
  async function tsAnimate(b, x, stem) {
    const res = b.closest('.md-res'), box = res.querySelector('.md-3d'), what = b.dataset.what;
    const cur = anims.get(box);
    if (cur) { clearInterval(cur.timer); anims.delete(box); }
    res.querySelectorAll('[data-act=ts-anim]').forEach((o) => o.setAttribute('aria-pressed', 'false'));
    if (cur?.what === what) return; // the same button again: stop
    const src = what === 'mode' ? x.view.modeXyz : x.view.xyz;
    if (!src || !window.MolAstriaMol3D) return;
    box.hidden = false;
    res.querySelector('[data-act="3d"]')?.setAttribute('aria-expanded', 'true');
    mounts.get(box)?.destroy();
    delete box.dataset.ready;
    let m;
    try { m = await window.MolAstriaMol3D.mount(box, { xyz: src, name: `${stem}_${what}`, label: what === 'mode' ? '沿虚频方向的振动' : 'IRC 反应路径' }); } catch { return; }
    mounts.set(box, m);
    if (!m?.frames || m.frames < 2) return;
    b.setAttribute('aria-pressed', 'true');
    let k = 0, dir = 1;
    const timer = setInterval(() => { // the path goes back and forth; the mode is already one period
      if (!box.isConnected) { clearInterval(timer); return; }
      if (what === 'mode') k = (k + 1) % m.frames; else { k += dir; if (k <= 0 || k >= m.frames - 1) dir = -dir; }
      m.setFrame(k);
    }, what === 'mode' ? 70 : 120);
    anims.set(box, { timer, what });
  }
  $('m-result').addEventListener('input', (e) => { // IR / Raman switch and line width
    const el = e.target.closest('[data-act=spec]');
    if (!el) return;
    const res = el.closest('.md-res'), x = shown[Number(res.dataset.i)];
    const kind = res.querySelector('input[type=radio]:checked')?.value || 'ir', w = Number(res.querySelector('input[type=range]').value);
    res.querySelector('.md-fwhm').textContent = String(w);
    res.querySelector('.md-spec').innerHTML = spectrum(x.r, kind, w);
  });

  // ── 事件 ────────────────────────────────────────────────────────────────
  function setWin(win, focus = false) {
    if (!isWin(win) || busy) return;
    S.win = win;
    store.set('molastria-models-win', win);
    if (location.hash.slice(1) !== win) history.replaceState(null, '', `#${win}`);
    sync();
    if (focus) tabs.find((b) => b.dataset.win === win)?.focus();
  }
  tabs.forEach((b) => {
    b.addEventListener('click', () => setWin(b.dataset.win));
  });
  mTablist = window.MolAstriaA11y?.bindTablist($('m-tabs'), {
    tabSelector: '[data-win]',
    onSelect: (b) => { if (b?.dataset.win) setWin(b.dataset.win); },
  });
  function onSmiles() {
    const s = $('m-smiles').value.trim();
    mol = R && s ? L.describe(R, s) : null;
    g = mol ? graphOf(s) : null;
    if (mol) { $('m-charge').value = Math.max(-2, Math.min(2, mol.charge)); $('m-spin').value = Math.min(4, defaultSpin(mol, Number($('m-charge').value))); }
    for (const j of ['scan', 'bde', 'pa']) if (S.values[j]) delete S.values[j][j === 'scan' ? 'atoms' : j === 'bde' ? 'bond' : 'site'];
    sync();
  }
  let typing = 0, shownXyz = '';
  /** A "preview in 3D" button under the XYZ box, reset whenever the structure changes. */
  function xyz3d() {
    const el = $('m-xyz-3d');
    if (!el || !window.MolAstriaMol3D) return;
    const ok = S.mode === 'xyz' && xyz && !xyz.error;
    if (!ok) { el.innerHTML = ''; shownXyz = ''; delete el.dataset.ready; return; }
    if (xyz.text === shownXyz) return;
    shownXyz = xyz.text; delete el.dataset.ready;
    window.MolAstriaMol3D.button(el, { xyz: xyz.text, name: 'input', label: '输入的结构' }, '预览 3D 结构');
  }
  $('m-smiles').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(onSmiles, 250); });
  $('m-xyz').addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { xyz = parseXyz($('m-xyz').value); sync(); xyz3d(); }, 250); });
  $('m-xyz-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 20000) { toast('文件太大：在线计算的 XYZ 最多 12000 个字符'); return; }
    $('m-xyz').value = await file.text();
    xyz = parseXyz($('m-xyz').value);
    sync();
    xyz3d();
  });
  $('m-xyz-sample').addEventListener('click', () => { $('m-xyz').value = '3\nwater\nO 0.000 0.000 0.000\nH 0.000 0.000 0.960\nH 0.930 0.000 -0.240\n'; xyz = parseXyz($('m-xyz').value); sync(); xyz3d(); });
  for (const r of document.querySelectorAll('input[name=m-mode]')) r.addEventListener('change', () => { S.mode = r.value; if (S.mode === 'xyz') xyz = parseXyz($('m-xyz').value); sync(); xyz3d(); });
  $('m-charge').addEventListener('input', () => { if (mol) $('m-spin').value = Math.min(4, defaultSpin(mol, charge())); sync(); });
  $('m-spin').addEventListener('input', sync);
  $('m-model').addEventListener('change', sync);
  $('m-job').addEventListener('change', sync);
  $('m-academic').addEventListener('change', sync);
  $('m-compare-on').addEventListener('change', () => {
    if ($('m-compare-on').checked && S.compare.size === 0) { // start with the chosen model and the next one
      const ms = G().models, k = ms.indexOf($('m-model').value);
      [ms[k], ms[(k + 1) % ms.length]].forEach((id) => S.compare.add(id));
      for (const c of $('m-compare').querySelectorAll('input')) c.checked = S.compare.has(c.value);
    }
    sync();
  });
  $('m-compare').addEventListener('change', (e) => { if (e.target.checked) S.compare.add(e.target.value); else S.compare.delete(e.target.value); sync(); });

  const start = location.hash.slice(1);
  S.win = isWin(start) ? start : GROUPS[store.get('molastria-models-win')] ? store.get('molastria-models-win') : 'charged';
  const askJob = new URLSearchParams(location.search).get('job'); // ?job=ts#xtb from the reaction-dynamics pages
  if (askJob && G()?.jobs.includes(askJob)) S.job[S.win] = askJob;
  sync();
  if (askJob && JOBS[askJob]?.xyz && G()?.jobs.includes(askJob)) tsSample();
  refresh();
  window.MolAstriaSketch?.attach($('m-smiles')); // “画结构”按钮：画完填回 SMILES（viewer/sketch.js）
  rdkit.then(onSmiles, () => { $('m-check').textContent = 'RDKit.js 载入失败（需要联网访问 cdn.jsdelivr.net），SMILES 无法校验；可以改用 XYZ 输入。'; $('m-check').dataset.bad = 'true'; });
})();
