// 站内工具的入口清单（tools/build-site-index.mjs 用）。标题写“想做的事”，不写功能名：来的人搜的是问题。
// 每条：id 顶栏的栏目代号，path 页面，section 栏目名，hash 锚点（没有就不写），title / sum 是 [中文, English]，
// words 是 [中文关键词[], 英文关键词[]]（两个字的词和单个英文词平常不算别名，确实要算就在前面写 =；反过来，长词不想算别名就写 ~）：同义说法、软件名、报错里的原文。改了某个工具的锚点，tools/site-search-test.mjs 会提醒改这里。
import { createRequire } from 'node:module';
const CLINIC = createRequire(import.meta.url)('../../public/clinic/clinic-data.js');
const T = (id, path, section) => (hash, title, sum, zh = '', en = '') => ({ id, path, section, hash, title, sum, words: [zh.split('|').filter(Boolean), en.split('|').filter(Boolean)] });

const code = T('code', 'code/index.html', ['开源代码台', 'Code Desk']);
const wb = T('workbench', 'workbench/index.html', ['计算工作台', 'Workbench']);
const api = T('models', 'models/index.html', ['模型接口', 'Model API']);
const mol = T('molecule', 'molecule/index.html', ['从一个分子开始', 'Start with a Molecule']);
const clinic = T('clinic', 'clinic/index.html', ['计算诊所', 'Calculation Clinic']);
// 诊所里几条最常见的问题，大家平时的说法
const CLINIC_SAY = {
  'scf-not-converged': [['SCF 不收敛', 'SCF 没收敛', 'SCF 不收敛怎么办', '高斯报错 l502', 'Gaussian 报错 l502', 'l502'], ['l502', 'Link 502', 'Gaussian error l502', 'convergence failure', 'SCF not converged', 'SCF not converge', 'SCF convergence failure']],
  'opt-step-limit': [['优化不收敛', '几何优化不收敛', '结构优化不收敛', 'l9999', '高斯报错 l9999'], ['l9999', 'Link 9999', 'Gaussian error l9999', 'optimization did not converge', 'optimization not converge', 'geometry optimization not converged', 'geometry optimization not converge']],
  'imaginary-small': [['小虚频', '消除虚频', '有虚频怎么办'], ['small imaginary frequency', 'remove imaginary frequency']],
  'imaginary-large': [['大虚频'], ['large imaginary frequency']],
  'ts-no-imaginary': [['过渡态没有虚频', '找不到过渡态'], ['transition state has no imaginary frequency']],
  'memory-program': [['内存不够', '内存不足'], ['not enough memory', 'out of memory']],
  'spin-contamination': [['自旋污染'], ['spin contamination']],
};
const paper = T('paper', 'paper/index.html', ['论文工坊', 'Paper Studio']);

export const TOOL_ENTRIES = [
  // ── 从一个分子开始、计算诊所 ─────────────────────────────────────────────
  mol('', ['查一个分子：结构、性质、谱带和接下来能做什么', 'Look up a molecule: structure, properties, bands and next steps'],
    ['写名字、SMILES、CAS 号或分子式，或者画出来：看到二维和三维结构、点群、该出现的红外谱带和核磁环境，再带它去算。', 'Type a name, SMILES, CAS number or formula, or draw it: 2D and 3D structure, point group, the infrared bands and NMR environments to expect, then carry it on to a calculation.'],
    '查分子|画结构|画分子|画一个分子|结构式|分子结构|三维结构|SMILES 转结构|CAS 号|分子式|官能团|核磁有几种氢|同位素峰|分子量', 'draw a molecule|draw a structure|3D structure|look up a molecule|molecular structure|SMILES to structure|CAS number|formula to compound|InChI|functional groups|how many NMR signals|isotope pattern|molecular weight'),
  clinic('', ['计算报错了：贴上那几行，看原因和改法', 'A calculation failed: paste the lines, see the cause and the fix'],
    ['认得十九个程序和队列系统的常见报错，说清先改哪里、怎样知道修好了；文字只在浏览器里读。', 'Recognises common errors from nineteen programs and queues, says what to change first and how to tell it worked; the text is read in your browser only.'],
    '=报错|=出错|ORCA 报错|Gaussian 报错|高斯报错|VASP 报错|GROMACS 报错|CP2K 报错|计算失败|排查|报错了怎么办|算不下去', 'error|failed|ORCA error|Gaussian error|VASP error|GROMACS error|CP2K error|calculation failed|troubleshoot|crash|my calculation failed'),
  ...CLINIC.ENTRIES.filter((e) => e.pick).map((e) => clinic(`c-${e.id}`, e.title, e.what, [...(CLINIC_SAY[e.id]?.[0] || []), ...e.keys[0].split(' ').map((w) => `~${w}`)].join('|'), [...(CLINIC_SAY[e.id]?.[1] || []), ...new Set(e.keys[1].split(' '))].filter((w) => w.length > 2 && !['the', 'and', 'for', 'not', 'with', 'does'].includes(w)).join('|'))),

  // ── 开源代码台 ────────────────────────────────────────────────────────
  code('p-input', ['写 ORCA、Gaussian、PySCF、xTB 的输入文件', 'Write input files for ORCA, Gaussian, PySCF and xTB'],
    ['贴 XYZ 或 SMILES，选方法和基组，同时得到九个程序的输入；电荷和多重度会自动核对。', 'Paste XYZ or SMILES, choose a method and basis set, and get inputs for nine programs at once, with charge and multiplicity checked.'],
    '输入文件|生成输入|基组|泛函|电荷|自旋多重度|单点|优化|频率|溶剂|怎么写输入', 'input file|basis set|functional|charge|multiplicity|single point|geometry optimisation|optimization|frequency|solvent|Psi4|NWChem|CP2K|CREST|ASE|QCSchema'),
  code('p-output', ['读计算输出：能量、收敛、虚频', 'Read a calculation output: energy, convergence, imaginary modes'],
    ['把 xTB、ORCA、Psi4、Gaussian、PySCF、NWChem、CP2K 或 Q-Chem 的输出贴进来，马上看到算完没有、收敛没有、有没有虚频。', 'Paste output from xTB, ORCA, Psi4, Gaussian, PySCF, NWChem, CP2K or Q-Chem to see at once whether it finished, converged and has imaginary frequencies.'],
    '输出文件|日志|SCF 不收敛|优化不收敛|没有收敛|虚频|报错|解读输出|log 文件', 'output file|log file|SCF not converged|did not converge|optimisation did not converge|optimization failed|imaginary frequency|error termination|parse output|cclib'),
  code('p-output', ['从频率输出算自由能（GoodVibes）', 'Free energy from a frequency output (GoodVibes)'],
    ['贴一份带频率的输出，得到 ZPE、H、T·S、G 和准谐修正，可以改温度、标准态和校正因子。', 'Paste an output with frequencies to get ZPE, H, T·S, G and quasi-harmonic corrections, with adjustable temperature, standard state and scale factors.'],
    '吉布斯自由能|热化学|零点能|焓|熵|准谐|标准态|校正因子', 'Gibbs free energy|thermochemistry|zero-point energy|enthalpy|entropy|quasi-harmonic|qRRHO|standard state|scale factor|GoodVibes'),
  code('ensemble', ['比较几个构象的自由能和占比', 'Compare conformers by free energy and population'],
    ['一次放进多个构象的输出，按 Boltzmann 权重算占比，看温度怎样改变它。', 'Load outputs for several conformers, weight them by Boltzmann factors and see how temperature shifts the populations.'],
    '构象占比|Boltzmann 权重|构象平均|系综', 'conformer population|Boltzmann weights|ensemble average'),
  code('p-chem', ['算分子描述符、子结构和相似度', 'Descriptors, substructure and similarity search'],
    ['RDKit 在浏览器里算分子量、logP、TPSA、Lipinski，按 SMARTS 找子结构，算 Tanimoto 相似度，按结构搜 PubChem。', 'RDKit in the browser: molecular weight, logP, TPSA, Lipinski, SMARTS matches, Tanimoto similarity and PubChem structure search.'],
    '分子量|脂水分配系数|成药性|子结构|相似度|化学信息学|分子描述符', 'molecular weight|logP|TPSA|Lipinski|drug-likeness|SMARTS|Tanimoto|fingerprint|RDKit|cheminformatics|PubChem'),
  code('p-quacc', ['批量算一组分子（quacc 流水线）', 'Run a batch of molecules (quacc pipelines)'],
    ['一批最多 8 个分子：优化、频率、表面能，用 GFN2-xTB、Psi4 或 EMT。', 'Up to eight molecules per batch: optimisation, frequencies and surface energies with GFN2-xTB, Psi4 or EMT.'],
    '批量计算|高通量|工作流|表面能', 'batch|high-throughput|workflow|surface energy|quacc'),
  code('p-phonon', ['算晶体的声子色散和热容', 'Phonon dispersion and heat capacity of a crystal'],
    ['贴 POSCAR 或 CIF，用 phonopy 得到色散、态密度和热学量。', 'Paste a POSCAR or CIF and get dispersion, density of states and thermal properties through phonopy.'],
    '声子谱|态密度|热容|晶格振动|虚频声子', 'phonon|density of states|heat capacity|phonopy|POSCAR|CIF|lattice dynamics'),
  code('p-check', ['查一个软件的版本、许可证和漏洞', 'Check a package’s version, licence and vulnerabilities'],
    ['填 PyPI 包名或 GitHub 仓库，看最新版本、许可证能不能商用、有没有已知漏洞。', 'Enter a PyPI package or GitHub repository to see its latest release, licence terms and known vulnerabilities.'],
    '许可证|能不能商用|软件版本|漏洞', 'licence|license|commercial use|vulnerability|PyPI|OSV'),
  code('p-search', ['搜开源代码', 'Search open-source code'],
    ['一个词同时去五个代码搜索引擎找。', 'Send one query to five code search engines.'], '找代码|代码搜索', 'code search|GitHub'),

  // ── 计算工作台 ────────────────────────────────────────────────────────
  wb('build', ['打开、编辑和转换分子结构文件', 'Open, edit and convert molecular structure files'],
    ['九种格式互转（XYZ、PDB、MOL、SDF、CIF、POSCAR 等），量键长键角，标 R/S 和 E/Z，从 SMILES 生成三维坐标。', 'Convert between nine formats (XYZ, PDB, MOL, SDF, CIF, POSCAR and more), measure bonds and angles, label R/S and E/Z, and build 3D coordinates from SMILES.'],
    '格式转换|三维坐标|SMILES 转 XYZ|键长|键角|手性|画分子|看分子结构|分子可视化', 'convert format|3D coordinates|SMILES to XYZ|bond length|angle|chirality|R/S|molecular viewer|xyz to pdb|sdf'),
  wb('crystal', ['切晶面、搭表面模型和超胞', 'Cut surfaces, build slabs and supercells'],
    ['从 CIF 或 POSCAR 出发切任意晶面，加真空层，扩胞。', 'Start from a CIF or POSCAR, cut any plane, add vacuum and expand the cell.'],
    '晶面|表面|slab|超胞|真空层|密勒指数', 'surface|slab|supercell|vacuum|Miller index|CIF|POSCAR'),
  wb('materials', ['在线弛豫一个晶体（CHGNet、MACE-MP）', 'Relax a crystal online (CHGNet, MACE-MP)'],
    ['载入 CIF 或 POSCAR，用通用机器学习势算单点或弛豫。', 'Load a CIF or POSCAR and compute energies or relax it with universal ML potentials.'],
    '晶体弛豫|材料计算|晶格常数|机器学习势', 'relaxation|crystal|lattice constant|CHGNet|MACE-MP|materials'),
  wb('path', ['写过渡态、IRC、NEB 和扫描的输入', 'Inputs for transition states, IRC, NEB and scans'],
    ['从反应物和产物插出路径（IDPP），自动对应原子，写 xTB、ORCA、Gaussian 的输入，再画能量曲线。', 'Interpolate a path between reactant and product (IDPP) with automatic atom mapping, write xTB, ORCA and Gaussian inputs, and plot the energy profile.'],
    '过渡态搜索|反应路径|势能面扫描|约束优化|能垒|找不到过渡态|原子对应', 'transition state|TS search|IRC|NEB|scan|constrained optimisation|barrier|atom mapping|IDPP|reaction path'),
  wb('conf', ['生成构象、归簇、按能量排序', 'Generate, cluster and rank conformers'],
    ['从 SMILES 搭出多个构象，用 MMFF94s+ 优化，去掉重复的，算 Boltzmann 占比。', 'Build conformers from SMILES, optimise with MMFF94s+, remove duplicates and compute Boltzmann populations.'],
    '构象搜索|构象异构|RMSD|聚类', 'conformer search|clustering|RMSD|MMFF94'),
  wb('wfn', ['看分子轨道、电子密度和静电势', 'View orbitals, electron density and electrostatic potential'],
    ['打开 Molden 或 cube 文件，画 HOMO / LUMO、密度、Hirshfeld 面和 IGM / IGMH 弱相互作用。', 'Open Molden or cube files to draw HOMO / LUMO, density, Hirshfeld surfaces and IGM / IGMH weak interactions.'],
    '前线轨道|HOMO|LUMO|电子密度|静电势|弱相互作用|非共价作用|氢键|Hirshfeld 面|波函数分析', 'orbital|HOMO|LUMO|electron density|ESP|electrostatic potential|non-covalent|NCI|Hirshfeld surface|IGM|wavefunction|cube|Molden'),
  wb('spec', ['从计算输出画红外、拉曼和紫外谱', 'Plot IR, Raman and UV–vis spectra from an output'],
    ['读频率和 TD-DFT 输出，展宽成谱，叠上实验谱；也看优化的收敛过程。', 'Read frequency and TD-DFT outputs, broaden them into spectra, overlay experiment, and follow the optimisation.'],
    '红外光谱|拉曼光谱|紫外可见光谱|激发态|展宽|画光谱|计算光谱', 'IR spectrum|Raman|UV–vis|TDDFT|TD-DFT|excited states|broadening|plot spectrum'),
  wb('batch', ['批量写输入和作业脚本', 'Batch inputs and job scripts'],
    ['一批结构一次写好输入，配 Slurm、PBS 或 bash 脚本，打包下载。', 'Write inputs for many structures at once with Slurm, PBS or bash scripts, zipped for download.'],
    '提交作业|超算|服务器|作业脚本|批量输入', 'Slurm|PBS|job script|cluster|HPC|batch input'),

  // ── 模型接口（在线计算）────────────────────────────────────────────────
  api('charged', ['在线优化一个分子（不用装软件）', 'Optimise a molecule online, nothing to install'],
    ['填 SMILES 或贴 XYZ，用 UMA、AIMNet2 等机器学习势做优化、频率、构象、反应能和电离能；带电荷和自由基也可以。', 'Enter SMILES or XYZ and run optimisation, frequencies, conformers, reaction energies and ionisation energies with UMA, AIMNet2 and other ML potentials, charges and radicals included.'],
    '在线计算|几何优化|能量计算|不装软件|反应能|电离能|电子亲和能|机器学习势', 'run online|geometry optimisation|optimization|energy|reaction energy|ionisation energy|electron affinity|ML potential|UMA|AIMNet2'),
  api('neutral', ['用通用机器学习势算中性分子', 'Neutral molecules with universal ML potentials'],
    ['覆盖 83 种元素的 UMA、eSEN、MACE-OMOL，九种计算。', 'UMA, eSEN and MACE-OMOL covering 83 elements, nine kinds of calculation.'], '通用势|中性分子', 'universal potential|eSEN|MACE-OMOL'),
  api('organic', ['用有机分子力场快速计算', 'Fast calculations with organic force fields'],
    ['MACE-OFF23、ANI-2x 和 GFN-FF，适合有机小分子和药物。', 'MACE-OFF23, ANI-2x and GFN-FF for organic and drug-like molecules.'], '有机力场|药物分子', 'MACE-OFF23|ANI-2x|GFN-FF|organic force field'),
  api('props', ['算偶极矩、极化率、红外和拉曼', 'Dipole, polarisability, IR and Raman'],
    ['MACE-MDP 给出偶极矩和极化率张量，也能算红外和拉曼强度。', 'MACE-MDP gives the dipole and polarisability tensor, and IR and Raman intensities.'], '偶极矩|极化率|红外强度|拉曼活性|算红外光谱|在线算红外光谱|计算红外光谱|预测红外光谱', 'dipole moment|calculate IR spectrum|compute IR spectrum|predict IR spectrum|IR spectrum from SMILES|polarisability|polarizability|IR intensity|Raman activity|MACE-MDP'),
  api('xtb', ['用 xTB 做半经验计算', 'Semi-empirical calculations with xTB'],
    ['GFN2、GFN1，带隐式水溶剂；优化、频率、自旋态、键解离能、质子亲和能。', 'GFN2 and GFN1, with implicit water: optimisation, frequencies, spin states, bond dissociation and proton affinity.'],
    '半经验|键解离能|键能|质子亲和能|自旋态|隐式溶剂', 'GFN2|GFN1|semi-empirical|bond dissociation energy|proton affinity|spin state|implicit solvent|xTB'),
  api('xtb', ['在线找过渡态并跑 IRC', 'Find a transition state online and run the IRC'],
    ['给一个过渡态初猜，或者反应物和产物，用 Sella / NEB 找鞍点，再往两边走 IRC；最多 50 个原子。', 'Give a guess, or reactant and product, and locate the saddle point with Sella or NEB, then follow the IRC both ways; up to 50 atoms.'],
    '过渡态|鞍点|能垒|虚频|内禀反应坐标', 'transition state|saddle point|barrier|IRC|NEB|Sella'),
  api('protein', ['跑一段蛋白质分子动力学', 'Run a short protein molecular dynamics simulation'],
    ['填一个 PDB 编号，OpenMM 用 Amber ff14SB 跑，得到 RMSD、RMSF 和轨迹。', 'Enter a PDB ID and OpenMM runs it with Amber ff14SB, returning RMSD, RMSF and a trajectory.'], '蛋白质模拟|PDB 编号|轨迹', 'protein MD|PDB ID|OpenMM|Amber|RMSD|RMSF|trajectory'),

  T('qchem', 'qchem/index.html', ['游乐场', 'Playground'])('lab', ['在浏览器里算一个小分子的能量和结构', 'Compute a small molecule in the browser'],
    ['不用安装、不用登录，也不靠服务器：Hartree–Fock 和 B3LYP，单点、几何优化、红外频率和轨道。给 XYZ 坐标，适合苯这么大以内的分子。', 'No install, no sign-in, no server: Hartree–Fock and B3LYP single points, geometry optimisation, IR frequencies and orbitals. It takes XYZ coordinates and suits molecules up to about the size of benzene.'],
    '算能量|分子能量|在线计算|几何优化|不用安装|不装软件|浏览器计算|量子化学计算器|算分子|单点能', 'calculate energy|energy of a molecule|calculate the energy of a molecule|geometry optimization|geometry optimisation|run online|in the browser|no install|HF|B3LYP|quantum chemistry calculator'),

  // ── 从哪里开始、有什么新的 ──────────────────────────────────────────────
  T('start', 'start/index.html', ['从这里开始', 'Start here'])('', ['不知道从哪里开始？选一条路线', 'Not sure where to start? Pick a route'],
    ['按你想做的事排好的十几条路线，每条写明先看什么、再做什么、要多久。', 'A dozen routes by what you want to do, each with what to read first, what to do next and how long it takes.'],
    '从哪里开始|从哪开始|新手|入门|初学者|零基础|怎么学|学习路线|不知道看什么|从头开始|从头学|从头开始学|从零开始|从零学|=教程|入门教程|=入门|=计算化学入门|学计算化学|学习计算化学|零基础学计算化学', 'where do I start|where to start|getting started|get started|beginner|new here|learning path|how to learn|=tutorial|=tutorials|beginner tutorial|=beginner|=beginners|=learn computational chemistry|=introduction to computational chemistry|computational chemistry for beginners'),
  T('updates', 'index.html?updates=1', ['最近更新', 'What’s new'])('', ['看看最近新增了什么', 'See what is new on the site'],
    ['新栏目和大功能，最新的在最前面。', 'New sections and features, newest first.'], '最近更新|新功能|更新记录|新增|更新', 'what is new|what’s new|whats new|changelog|recent updates|new features'),

  // ── 谱图、文献、写作 ────────────────────────────────────────────────────
  T('nmr', 'nmr/nmrium/index.html', ['NMRium 谱图处理', 'NMRium processing'])('', ['处理自己的核磁数据（FID、Bruker）', 'Process your own NMR data (FID, Bruker)'],
    ['浏览器里打开 Bruker 文件夹、JCAMP-DX 和 FID，做相位、基线、积分和找峰，数据不离开电脑。', 'Open Bruker folders, JCAMP-DX and FIDs in the browser to phase, baseline, integrate and pick peaks; the data stay on your computer.'],
    '处理核磁|相位校正|积分|找峰|核磁数据', 'NMR processing|phase correction|integration|peak picking|JCAMP|Bruker|FID'),
  T('nmr', 'nmr/walkthrough/index.html', ['逐步解谱讲解', 'Step-by-step walkthroughs'])('', ['跟着做一遍核磁解谱', 'Solve an NMR spectrum step by step'],
    ['真实谱图，一次讲一个信号，一步步定出结构。', 'Real spectra, one signal at a time, until the structure is settled.'], '解析核磁|核磁解谱|归属|峰归属|怎么看核磁', 'structure elucidation|assignment|interpret NMR|read NMR'),
  T('spectra', 'spectra/index.html', ['谱图馆', 'Spectra Hall'])('sp-practice', ['做几道解谱练习题', 'Practise solving spectra'],
    ['核磁和红外的练习题，有提示和逐步解析。', 'NMR and IR problems with hints and worked solutions.'], '解谱练习|核磁题目|红外题目', 'spectroscopy problems|exercise|NMR problem'),
  T('extract', 'extract/index.html', ['文献信息抽取', 'Literature Extractor'])('', ['从论文图片里读出反应和结构', 'Read reactions and structures out of paper figures'],
    ['贴反应图或 PDF 的一页，得到 SMILES、条件和产率的表，可导出 JSON / CSV。', 'Paste a reaction scheme or a PDF page and get a table of SMILES, conditions and yields, exportable as JSON or CSV.'],
    '图片转 SMILES|结构识别|反应条件|产率|底物表|提取数据', 'image to SMILES|OCSR|structure recognition|yield|substrate scope|DECIMER|MolNexTR|extract data'),
  paper('write', ['把实验记录写成论文初稿', 'Turn an experimental log into a paper draft'],
    ['用自己的 API key：列大纲、找真实文献并核对、画图、写全文、模拟审稿，导出 LaTeX。', 'With your own API key: outline, find and check real references, draw figures, write, simulate review and export LaTeX.'], '写论文|论文初稿|文献综述|LaTeX', 'write a paper|manuscript|literature review|LaTeX|Overleaf'),
  paper('audit', ['投稿前检查稿件和引用', 'Check a manuscript and its references before submission'],
    ['不用 API key：核对引用是不是真的、双盲有没有露名、编译日志哪里报错，还能打包给 arXiv；手边没有稿件，可以先看示例。', 'No API key needed: verify that references exist, that a double-blind manuscript hides its authors and what the compile log complains about, and pack the files for arXiv. A sample manuscript shows how it looks.'], '投稿检查|引用核对|双盲|编译报错|检查论文|查稿件|arXiv 打包|不用 key', 'submission check|reference check|double-blind|LaTeX error|BibTeX|check my manuscript|arXiv package|no API key'),
  T('journals', 'journals/index.html', ['期刊发表', 'Journals'])('', ['给论文选期刊', 'Choose a journal for a paper'],
    ['计算化学相关期刊的范围、版面费、开放获取和投稿要求，附官网出处。', 'Scope, charges, open-access terms and submission rules for journals in computational chemistry, with official sources.'], '选期刊|投稿|版面费|影响因子|开放获取', 'choose a journal|submit|article charge|APC|open access'),

  // ── 找资料、学习、数据 ────────────────────────────────────────────────────
  T('group', 'group-theory/index.html', ['群论', 'Group Theory'])('c-pointgroups', ['判断一个分子的点群', 'Find the point group of a molecule'],
    ['照流程图一步步判，或者直接贴 XYZ 坐标。', 'Follow the flowchart or paste XYZ coordinates.'], '点群判定|对称性|对称元素', 'point group|symmetry|flowchart'),
  T('openchemindex', 'open-chem-index/index.html', ['化学软件图谱', 'Chemistry Software Atlas'])('', ['找一个能做某件事的化学软件', 'Find chemistry software for a task'],
    ['三万多个开源化学项目，按学科和平台筛。', 'More than 30,000 open chemistry projects, filtered by discipline and platform.'], '找软件|开源工具|程序推荐', 'find software|open source|tools'),
  T('atlas', 'atlas/index.html', ['数据库', 'Databases'])('resources', ['找数据库：晶体、光谱、热化学、反应', 'Find a database: crystals, spectra, thermochemistry, reactions'],
    ['按类别浏览两百多个数据库和研究资源，每个写明能拿到什么。', 'Browse more than two hundred databases and research resources by category, each with what it offers.'], '数据库|晶体结构|光谱数据库|热力学数据|物性数据', 'database|crystal structure|spectral database|thermochemical data|property data'),
  T('network', 'hub/network.html', ['网状查询', 'Network'])('', ['看一个概念和哪些资源、方法有关', 'See what a concept connects to'],
    ['输入一个词，展开成资源、方法和概念的关系网。', 'Enter a term and expand it into a network of resources, methods and concepts.'], '关系图|知识图谱|相关概念', 'knowledge graph|related concepts|network'),
  T('radar', 'radar/index.html', ['预印本雷达', 'Preprint Radar'])('', ['看最近的预印本', 'See the latest preprints'],
    ['arXiv、ChemRxiv、bioRxiv 等 28 个来源的新论文，按关键词订阅。', 'New papers from arXiv, ChemRxiv, bioRxiv and 25 more sources, followed by keyword.'], '最新论文|文献追踪|订阅论文', 'latest papers|arXiv|ChemRxiv|bioRxiv|alerts'),
  T('learn', 'learn/index.html', ['研习台', 'Study Desk'])('', ['让 AI 家教带着学一个主题', 'Learn a topic with an AI tutor'],
    ['先摸底，再画路线，一步一检。', 'It probes what you know, plans a route and checks each step.'], 'AI 家教|答疑|自学', 'AI tutor|teach me|study'),
  T('review', 'review/index.html', ['复习卡片', 'Flashcards'])('', ['用卡片背术语', 'Memorise terms with flashcards'],
    ['间隔重复，可以导出到 Anki。', 'Spaced repetition, with export to Anki.'], '背单词|术语|间隔重复', 'flashcards|spaced repetition|Anki|vocabulary'),
  T('api', 'api/index.html', ['开放数据接口', 'Open Data API'])('compute', ['从 Python 或命令行提交计算', 'Submit calculations from Python or the command line'],
    ['计算接口和零依赖的 Python、JavaScript 客户端。', 'The compute API with dependency-free Python and JavaScript clients.'], '编程接口|脚本调用|自动化', 'compute API|Python client|script|automation|REST'),
  T('agent', 'atlas/index.html', ['数据库', 'Databases'])('agent', ['让 Claude、Codex 等助手直接查化学数据库', 'Let AI assistants query chemistry databases'],
    ['chemdb-agent 是一个 MCP 服务器，装好后助手能查资源、提交计算。', 'chemdb-agent is an MCP server that lets an assistant look up resources and submit calculations.'], 'MCP 服务器|智能体|接入 Claude', 'MCP server|agent|Claude|Codex|tool use'),
  T('download', 'download/index.html', ['桌面版', 'Desktop App'])('', ['装桌面版，在自己电脑上跑 UMA', 'Install the desktop app and run UMA locally'],
    ['Windows 和 macOS，离线可看，支持本机 GPU。', 'Windows and macOS, readable offline, with local GPU support.'], '离线|本机计算|安装', 'offline|local GPU|install|desktop'),
];
