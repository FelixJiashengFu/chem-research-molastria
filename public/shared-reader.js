/* 章节阅读页共用的部分（样式在 shared-reader.css）。各栏目的阅读器仍是各写各的，这里只在页面画好以后往上补，所以改一家不会坏另一家。
   在各栏目自己的脚本之前载入（都是 defer）。阅读器只有三处认得它：
     MOLASTRIA_READER.demos(元素们, 装一个)   演示快滚到跟前才开始算，返回的函数和原来一样能重画、能 .stop()
     MOLASTRIA_READER.book({ quiz, right, text })   题目、答对过的题、每章的内容（算阅读时间用）
     其余靠页面上现成的结构：#chm-select / #chm-panel / .chm-topic / .chm-q[data-q] / li#ref-<id>（AI 数学是 aim-），量子和数学的 .fm-panel，核磁等的 .fs-panel。
   读过的章另外合成一份 molastria-read（../start/start-core.js，排在这个文件前面载入），云同步带着它去别的设备。
   一章的开头：讲什么、大约多久。结尾：这一章的题、接下来做什么（NEXT，手写）、读完最后一章的收尾（AFTER，手写）。
   页面开头：一个“开始读 / 接着读”按钮，标签说明收成一行，常见的几条读法（ROUTES，手写）。
   另外：点文献弹出小卡片，不跳走；演示恢复初始值；手指划过滑杆和图时只翻页；演示和正文里 k_ISC、e^{−S} 这类写法排成上下标；换章后焦点跟到章标题。
   文字自带中英两版，都放在 translate="no" 的块里。每章的内容由各栏目整块重画，用 MutationObserver 跟着补。 */
(() => {
  'use strict';
  const doc = typeof document === 'undefined' ? null : document;
  const en = !!doc && doc.documentElement.lang === 'en';
  const L = (zh, e) => (en ? e : zh);

  /** 读这类文字：汉字每分钟约 220 个，英文每分钟约 130 个词，每个演示另加 2 分钟；四舍五入到 5 分钟（和 tools/build-start.mjs 同一个算法）。 */
  const minutes = (text, demos = 0) => {
    const cjk = (text.match(/[一-鿿]/g) || []).length, words = (text.match(/[A-Za-z]+/g) || []).length;
    return Math.max(5, Math.round(((en ? words / 130 : cjk / 220 + words / 130) + 2 * demos) / 5) * 5);
  };
  const span = (min) => (min < 60 ? L(`${min} 分钟`, `${min} min`) : L(`${Math.round(min / 30) / 2} 小时`, `${Math.round(min / 30) / 2} h`));

  // ── 上下标：把 k_ISC、Z^{7/3}、10^-3 拆成 [文字或小段, '' | 'sub' | 'sup'] ─────────────
  // 只认“一个符号加下标”，变量名和文件名（cutoff_radius、num_layers）不动
  const SUB_ZH = /^(?:分子内|分子间|近似|精确|直线|占据|全部|模型|真实|邻居|接触|甲苯|[苯左右空新旧快慢])/;
  const PLAIN_PRE = /^(?:ee|pK|[A-Z]{2}|[a-z][A-Z]|[A-Z][a-z]?)$/, FORMULA = /^(?:[HCNOFSPBIKVWUY]|Si|Cl|Br|Li|Na|Mg|Al|Ca|Ti|Cr|Mn|Fe|Co|Ni|Cu|Zn|Ga|Ge|As|Se|Zr|Mo|Ru|Rh|Pd|Ag|Cd|In|Sn|Sb|Te|Ba|La|Ce|Ir|Pt|Au|Hg|Pb|Bi)+$/;
  function script(s) {
    const out = [], put = (t) => { if (t) out.push([t, '']); };
    const pair = (i, a, b) => { for (let d = 0, j = i; j < s.length; j++) { if (s[j] === a) d++; else if (s[j] === b && !--d) return j; } return -1; };
    let from = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c !== '_' && c !== '^') continue;
      const rest = s.slice(i + 1), before = s.slice(from, i), whole = s.slice(0, i);
      let body = '', end = 0;
      if (rest[0] === '{' || (c === '^' && rest[0] === '(' && /\S$/.test(whole))) {
        const j = pair(i + 1, rest[0], rest[0] === '{' ? '}' : ')');
        if (j < 0) continue;
        body = s.slice(i + 2, j); end = j + 1;
      } else if (c === '^') {
        if (!/[^\s，。；：、（“]$/.test(whole)) continue;
        body = rest.match(/^[−+-]?(?:\d+(?:\.\d+)?|∞|Δ[A-Za-z]+|[A-Z]{2,4}(?![A-Za-z])|\p{L}{1,2}(?!\p{L}))/u)?.[0] || '';
      } else {
        const base = whole.match(/([\p{L}⟩)\]‖|∂∫Σ∏∇∞])[\u0300-\u036f′″†*⁰¹²³⁴-⁹⁺⁻₀-₉ᵀ]*$/u)?.[1];
        const pre = before.match(/[A-Za-z]*$/)[0], run = rest.match(/^\d+(?=[A-Z])|^[A-Za-z0-9]*/)[0]; // H_2O 只取 2，ψ_1s 取 1s
        // 紧跟在数字后面的（2fk_d）是几个符号相乘，不是变量名
        if (!base || (pre.length > 1 && !PLAIN_PRE.test(pre) && !/\d$/.test(before.slice(0, -pre.length)) && !(/^\d+$/.test(run) && FORMULA.test(pre)))) continue;
        const zh = rest.match(SUB_ZH), grid = rest.match(/^[ij](?:±1)?,[ij](?:±1)?(?![A-Za-z])|^[ij]±1/), greek = rest.match(/^[α-ωΑ-Ω]\d*|^[‡†∞*]|^±(?!\d)/);
        if (zh || grid || greek) body = (zh || grid || greek)[0];
        else if (base === '∂') body = run.slice(0, 1);
        else if (base === 's' && rest.startsWith('y/x')) body = 'y/x';
        else if ((base === 'k' && /^BT/.test(run)) || (base === 'μ' && /^B[A-Z]/.test(run))) body = 'B';
        else if (base === 'm' && /^e[cL]/.test(run)) body = 'e'; // m_ec²、m_eL²
        else if (run.length <= 10) body = rest[run.length] === '_' && run.length > 1 ? run.slice(0, -1) : run && run + rest.slice(run.length).match(/^(?:[′↑↓]+|,[A-Za-z]{1,3}(?![A-Za-z_]))?/)[0]; // Σq_iΦ_i、N_cN_v：最后一个字母是下一个符号
      }
      if (!body) continue;
      put(s.slice(from, i)); out.push([script(body), c === '_' ? 'sub' : 'sup']);
      from = end || i + 1 + body.length; i = from - 1;
    }
    put(s.slice(from));
    return out;
  }
  // 下拉选项和图的说明里放不了标签：能写成 Unicode 上下标的写，写不成的下标去掉下划线、上标留着 ^
  const UP = Object.fromEntries([...'0123456789+-−=()niklmt'].map((c, i) => [c, [...'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁼⁽⁾ⁿⁱᵏˡᵐᵗ'][i]])), DOWN = Object.fromEntries([...'0123456789+-−=()aehijklmnoprstuvx'].map((c, i) => [c, [...'₀₁₂₃₄₅₆₇₈₉₊₋₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ'][i]]));
  const flat = (segs) => segs.map(([t, tag]) => { if (!tag) return t; const q = flat(t), m = tag === 'sup' ? UP : DOWN; return [...q].every((c) => m[c]) ? [...q].map((c) => m[c]).join('') : tag === 'sub' ? q : q.length > 1 ? `^(${q})` : `^${q}`; }).join('');
  const plain = (s) => flat(script(s));

  // ── 手写的“接下来” ────────────────────────────────────────────────────────
  // GO：地点的键 → [地址（省掉 /index.html）, 中文, English]。地址要在全站索引里，tools/shared-reader-test.mjs 逐个核对；下面一行写不下就换行，按栏目排。
  const GO = {
    // 动手：开源代码台、工作台、模型接口、计算器、小游戏、诊所
    input: ['code#p-input', '写一份输入：PySCF、ORCA、Gaussian', 'Write an input for PySCF, ORCA or Gaussian'],
    output: ['code#p-output', '读一份输出，算自由能', 'Read an output and get the free energy'],
    ens: ['code#ensemble', '比较几个构象的自由能和占比', 'Compare conformers by free energy and population'],
    cheminf: ['code#p-chem', '算描述符、指纹和相似度', 'Compute descriptors, fingerprints and similarity'],
    phdisp: ['code#p-phonon', '算一个真实晶体的声子色散', 'Compute the phonon dispersion of a real crystal'],
    slab: ['workbench#crystal', '切一个晶面，搭表面模型', 'Cut a surface and build a slab'],
    relax: ['workbench#materials', '在线弛豫一个晶体', 'Relax a crystal online'],
    path: ['workbench#path', '写过渡态、NEB 和 IRC 的输入', 'Write inputs for transition states, NEB and IRC'],
    conf: ['workbench#conf', '生成构象，按能量排序', 'Generate conformers and rank them by energy'],
    wfn: ['workbench#wfn', '画分子轨道和静电势', 'Plot orbitals and the electrostatic potential'],
    weak: ['workbench#wfn', '画出弱相互作用：IGM 和 IGMH', 'See weak interactions with IGM and IGMH'],
    spec: ['workbench#spec', '把计算输出画成光谱', 'Turn an output into spectra'],
    opt: ['models#charged', '在线优化一个分子', 'Optimise a molecule online'],
    mlp: ['models#neutral', '用机器学习势算一个分子', 'Run a learned potential on a molecule'],
    ff: ['models#organic', '用有机分子力场快速算一个分子', 'Try a fast force field on an organic molecule'],
    props: ['models#props', '算偶极矩、极化率和红外', 'Compute the dipole, polarisability and IR'],
    ts: ['models#xtb', '在线找过渡态，跑 IRC', 'Find a transition state online and run the IRC'],
    prot: ['models#protein', '在线跑一段蛋白质动力学', 'Run a short protein simulation online'],
    calc: ['qchem#lab', '在浏览器里算一个小分子', 'Compute a small molecule in the browser'],
    mol: ['molecule', '输入一个分子，看结构、点群和性质', 'Enter a molecule: structure, point group, properties'],
    slits: ['qchem#play-wave', '自己画缝，看波包衍射', 'Draw your own slits and watch a wave packet diffract'],
    tunnel: ['qchem#play-tunnel', '玩一局隧穿闯关', 'Play the tunnelling game'],
    orbital: ['qchem#play-orbital', '看图猜轨道', 'Guess the orbital'],
    rs: ['qchem#play-chiral', '认一认 R 和 S', 'Tell R from S'],
    miller: ['qchem#play-miller', '转一转密勒晶面', 'Turn the Miller planes'],
    noise: ['qchem#play-enaqt', '看噪声怎样帮能量跑得更快', 'See noise speed up energy transfer'],
    clinic: ['clinic', '计算报错了，来这里查', 'Look up an error from your calculation'],
    noscf: ['clinic#c-scf-not-converged', 'SCF 不收敛怎么办', 'What to do when the SCF does not converge'],
    nogap: ['clinic#c-gap-off', '带隙和实验差很多怎么办', 'What to do when the gap is far from experiment'],
    nodisp: ['clinic#c-dispersion-missing', '怎么看出漏了色散校正', 'How to tell that dispersion is missing'],
    bsse: ['clinic#c-bsse', '结合能偏大：基组重叠误差', 'Binding too strong: basis-set superposition error'],
    nosolv: ['clinic#c-solvent-optimisation', '加了溶剂模型，优化收不了尾', 'The optimisation will not finish in solvent'],
    noimag: ['clinic#c-ts-no-imaginary', '过渡态没有虚频怎么办', 'What to do when a transition state has no imaginary mode'],
    nobar: ['clinic#c-barrier-off', '能垒和实验差很多怎么办', 'What to do when the barrier is far from experiment'],
    drift: ['clinic#c-md-energy-drift', '总能量一直在漂怎么办', 'What to do when the total energy drifts'],
    temp: ['clinic#c-md-temperature', '温度不对怎么办', 'What to do when the temperature is off'],
    blow: ['clinic#c-md-blows-up', '模拟炸了怎么办', 'What to do when the simulation blows up'],
    noph: ['clinic#c-phonon-imaginary', '声子谱里有虚频怎么办', 'What to do about imaginary phonon modes'],
    odd: ['clinic#c-mlp-out-of-domain', '机器学习势的结果不像话怎么办', 'What to do when a learned potential gives nonsense'],
    loop: ['lab', '走一遍闭环发现分子的过程', 'Walk through a closed discovery loop'],
    // 谱图馆
    ir: ['spectra#m-ir', '真实的红外谱怎么读', 'Read a real IR spectrum'], raman: ['spectra#m-raman', '拉曼谱怎么读', 'Read a Raman spectrum'],
    sers: ['spectra#m-sers', '金属颗粒怎样放大拉曼信号', 'How metal particles amplify Raman'], thz: ['spectra#m-thz', '太赫兹谱：看慢的偶极运动', 'Slow dipole motion in the terahertz'],
    uv: ['spectra#m-uvvis', '紫外–可见谱怎么读', 'Read a UV–vis spectrum'], fl: ['spectra#m-fluor', '荧光和磷光谱怎么读', 'Read fluorescence and phosphorescence'],
    life: ['spectra#m-lifetime', '荧光寿命怎么测', 'How fluorescence lifetimes are measured'], ta: ['spectra#m-ta', '瞬态吸收怎么看', 'Read transient absorption'],
    twod: ['spectra#m-twodir', '二维红外：看耦合和能量流动', 'Couplings and energy flow in 2D-IR'], cd: ['spectra#m-cd', '圆二色谱怎么读', 'Read a CD spectrum'],
    vcd: ['spectra#m-vcd', '用振动圆二色定绝对构型', 'Absolute configuration from VCD'], rot: ['spectra#m-polarimetry', '旋光怎么量', 'Measure optical rotation'],
    epr: ['spectra#m-epr', '顺磁共振谱怎么读', 'Read an EPR spectrum'], ups: ['spectra#m-upsaes', '光电子谱：直接看能级', 'See energy levels with photoelectrons'],
    xas: ['spectra#m-xas', 'X 射线吸收谱怎么读', 'Read an X-ray absorption spectrum'], aes: ['spectra#m-aes', '原子发射光谱怎么读', 'Read an atomic emission spectrum'],
    pxrd: ['spectra#m-pxrd', '读一张粉末衍射图', 'Read a powder pattern'], xtal: ['spectra#m-scxrd', '单晶衍射怎样定出结构', 'How single-crystal diffraction solves a structure'],
    cryo: ['spectra#m-cryoem', '冷冻电镜怎样看见蛋白质', 'How cryo-EM sees a protein'], ins: ['spectra#m-ins', '用中子看振动和自旋波', 'Vibrations and spin waves seen with neutrons'],
    eels: ['spectra#m-eels', '电子能量损失谱怎么读', 'Read an EELS spectrum'], dsc: ['spectra#m-dsc', '热容和相变怎么量', 'Measure heat capacity and transitions'],
    itc: ['spectra#m-itc', '结合自由能怎么测', 'Measure a binding free energy'], spr: ['spectra#m-spr', '亲和力怎么测', 'Measure an affinity'],
    bet: ['spectra#m-bet', '孔和比表面积怎么量', 'Measure pores and surface area'], irms: ['spectra#m-irms', '同位素比值怎么测', 'Measure isotope ratios'],
    chrom: ['spectra#m-chiral', '手性色谱怎样量 ee', 'Measure ee by chiral chromatography'],
    // 化学学科馆
    hf: ['chemistry/computational#c-hf', 'Hartree–Fock 和基组', 'Hartree–Fock and basis sets'], corr: ['chemistry/computational#c-correlation', '电子相关：微扰论和耦合簇', 'Electron correlation: perturbation theory and coupled cluster'],
    pes: ['chemistry/computational#c-pes', '势能面和能解的模型', 'Potential energy surfaces and solvable models'], huckel: ['chemistry/computational#c-huckel', 'Hückel 分子轨道', 'Hückel molecular orbitals'],
    symm: ['chemistry/structural#c-symmetry', '分子对称性与点群', 'Molecular symmetry and point groups'], lattice: ['chemistry/structural#c-crystals', '晶体与晶格', 'Crystals and lattices'],
    solve: ['chemistry/structural#c-diffraction', '衍射与结构解析', 'Diffraction and structure solution'], pack: ['chemistry/structural#c-packing', '堆积与晶体化学', 'Packing and crystal chemistry'],
    bands: ['chemistry/materials#c-bands', '从分子轨道到能带', 'From molecular orbitals to bands'], semi: ['chemistry/materials#c-semiconductors', '半导体', 'Semiconductors'],
    porous: ['chemistry/materials#c-porous', '多孔材料和 MOF', 'Porous materials and MOFs'], energy: ['chemistry/materials#c-energy', '能源材料', 'Energy materials'],
    lfield: ['chemistry/coordination#c-ligandfield', '晶体场和配体场', 'Crystal and ligand fields'], spin: ['chemistry/coordination#c-magnetism', '高自旋、低自旋和自旋交叉', 'High spin, low spin and spin crossover'],
    et: ['chemistry/coordination#c-mechanisms', '配合物怎样转移电子', 'How complexes transfer electrons'], homo: ['chemistry/coordination#c-catalysis', '均相催化的机理', 'Mechanisms of homogeneous catalysis'],
    ekin: ['chemistry/electrochem#c-kinetics', '电极动力学', 'Electrode kinetics'], cells: ['chemistry/electrochem#c-energy', '电池、燃料电池和电解', 'Batteries, fuel cells and electrolysis'],
    stat: ['chemistry/physical#c-statmech', '统计热力学', 'Statistical thermodynamics'], laws: ['chemistry/physical#c-thermo', '热力学三定律', 'The laws of thermodynamics'],
    gases: ['chemistry/physical#c-gases', '气体：从理想到真实', 'Gases, ideal and real'], surf: ['chemistry/physical#c-surfaces', '表面、吸附与多相催化', 'Surfaces, adsorption and heterogeneous catalysis'],
    prots: ['chemistry/biochem#c-proteins', '氨基酸和蛋白质结构', 'Amino acids and protein structure'], fold: ['chemistry/biochem#c-folding', '蛋白质折叠', 'Protein folding'],
    enzyme: ['chemistry/biochem#c-enzymes', '酶和酶动力学', 'Enzymes and enzyme kinetics'], bind: ['chemistry/biochem#c-binding', '配体结合和协同性', 'Ligand binding and cooperativity'],
    stereo: ['chemistry/organic#c-stereo', '立体化学与构象', 'Stereochemistry and conformation'], synth: ['chemistry/organic#c-synthesis', '逆合成、催化和人工智能', 'Retrosynthesis, catalysis and AI'],
    reactor: ['chemistry/chemeng#c-reactors', '理想反应器', 'Ideal reactors'], transport: ['chemistry/chemeng#c-transport', '动量、热量和质量的传递', 'Momentum, heat and mass transfer'],
    tropo: ['chemistry/environmental#c-troposphere', '大气里的自由基反应', 'Radical chemistry in the air'], warm: ['chemistry/environmental#c-greenhouse', '温室效应和辐射强迫', 'The greenhouse effect and radiative forcing'],
    // 别的栏目里的一章
    dial: ['dft/history', 'E_xc 的百年数学史', 'A century of E_xc mathematics'], dfterr: ['dft#c-errors', '自相互作用和带隙问题', 'Self-interaction and the band-gap problem'], dftsol: ['dft#c-solids', '固体：状态方程和带隙', 'Solids: equations of state and gaps'],
    dfttd: ['dft#c-tddft', '含时 DFT 和激发态', 'Time-dependent DFT and excited states'], dftuse: ['dft#c-practice', '把 DFT 算对', 'Getting DFT right'], dftwhy: ['dft#c-why', '换一条路：只用电子密度', 'Another way: only the electron density'],
    tst: ['reaction#c-tst', '过渡态理论和 Eyring 公式', 'Transition-state theory and the Eyring equation'], neb: ['reaction#c-paths', '找到过渡态：NEB 和 IRC', 'Finding the transition state: NEB and IRC'], tof: ['reaction#c-span', '能量跨度：什么决定 TOF', 'The energy span: what sets the TOF'],
    mdff: ['md#c-forcefields', '力场怎样写下势能面', 'How a force field writes down the surface'], mdint: ['md#c-integrators', '积分器和时间步', 'Integrators and time steps'],
    nqwhy: ['nequip#c-why', '为什么需要机器学习势', 'Why learned potentials'], nqsym: ['nequip#c-symmetry', '不变和等变', 'Invariance and equivariance'], nqtp: ['nequip#c-tensor', '同一套 CG 系数，用在神经网络里', 'The same CG coefficients inside a network'], nqarch: ['nequip#c-arch', 'NequIP 的结构', 'How NequIP is built'], nquse: ['nequip#c-practice', '训练和部署一个势', 'Training and deploying a potential'],
    mlrisk: ['chem-ml#c-eval', '评估的陷阱', 'The traps of evaluation'], mlnn: ['chem-ml#c-nn', '神经网络和消息传递', 'Neural networks and message passing'], mlgen: ['chem-ml#c-gen', '生成还没有人做过的分子', 'Generating molecules nobody has made'], mlsdl: ['chem-ml#c-sdl', '自驱实验室', 'Self-driving laboratories'],
    wmlab: ['world-models#c-lab', '实验室的世界模型', 'World models of the laboratory'], wmmol: ['world-models#c-molecular', '分子和材料的世界模型', 'World models of molecules and materials'],
    pdgen: ['protein-design#c-gen', '扩散模型怎样长出蛋白质', 'How diffusion models grow a protein'], pdenz: ['protein-design#c-enzyme', '从头设计的酶', 'Enzymes designed from scratch'], pdwet: ['protein-design#c-wet', '怎么读一份设计成果', 'How to read a design result'],
    organo: ['catalysts#c-organo', '有机小分子催化', 'Small organic molecules as catalysts'], denovo: ['catalysts#c-denovo', '自己写一个酶', 'Writing an enzyme from scratch'], sac: ['catalysts#c-sac', '单原子催化和标度关系', 'Single atoms and scaling relations'],
    ee: ['chirality#c-gap', '从能垒差到 ee', 'From a barrier difference to ee'],
    gtang: ['group-theory#c-angular', '角动量和 Clebsch–Gordan 系数', 'Angular momentum and Clebsch–Gordan coefficients'], gtlie: ['group-theory#c-lie', '转动群和自旋', 'The rotation group and spin'], gtcry: ['group-theory#c-crystals', '平移和空间群', 'Translations and space groups'],
    wave: ['optics#c-waves', '光是波：惠更斯原理', 'Light as a wave: Huygens’ principle'], xray: ['optics#c-xray', 'X 射线晶体衍射', 'X-ray crystal diffraction'],
    emagn: ['em#c-magnetism', '物质的磁性', 'Magnetism in matter'], emdie: ['em#c-dielectrics', '极化和介电常数', 'Polarisation and the dielectric constant'], emrad: ['em#c-radiation', '加速的电荷发光', 'Accelerated charges radiate'], emspec: ['em#c-spectrum', '介电函数和折射率', 'Dielectric functions and refraction'],
    holes: ['quasiparticles#c-holes', '空穴和有效质量', 'Holes and effective mass'], plasmon: ['quasiparticles#c-plasmons', '等离激元', 'Plasmons'], polaron: ['quasiparticles#c-polarons', '极化子', 'Polarons'], magnon: ['quasiparticles#c-magnons', '磁振子', 'Magnons'],
    strong: ['tensor#c-strong', '一个行列式什么时候不够', 'When one determinant is not enough'], cas: ['tensor#c-casscf', '活性空间和静态关联', 'Active spaces and static correlation'], dmrg: ['tensor#c-dmrg', 'DMRG：几乎精确的变分法', 'DMRG: a nearly exact variational method'], mps: ['tensor#c-mps', '矩阵乘积态', 'Matrix product states'],
    jab: ['photochem#c-jablonski', '激发态的五条出路', 'The five ways out of an excited state'], pctrans: ['photochem#c-transfer', '能量转移：Förster 和 Dexter', 'Energy transfer: Förster and Dexter'], cone: ['photochem#c-ci', '锥形交叉', 'Conical intersections'], light: ['photochem#c-light', '吸收和选择定则', 'Absorption and selection rules'],
    nqs: ['neural-wavefunctions#c-spins', '格点上的神经网络量子态', 'Neural quantum states on a lattice'],
    entropy: ['macro#c-statmech', '不知道细节时，怎样老实地算', 'How to reason without knowing the details'], phase: ['macro#c-critical', '对称性破缺和相变', 'Symmetry breaking and phase transitions'], flow: ['macro#c-fluid', '流体和 Navier–Stokes 方程', 'Fluids and the Navier–Stokes equations'], arrow: ['macro#c-thermo', '可逆的规则，不可逆的世界', 'Reversible rules, an irreversible world'],
    // 量子、数学、核磁、AI 数学
    qwave: ['quantum/physics#c-wave', '薛定谔方程与一维问题', 'The Schrödinger equation in one dimension'], qang: ['quantum/physics#c-ang', '角动量、自旋与氢原子', 'Angular momentum, spin and hydrogen'], qapprox: ['quantum/physics#c-approx', '变分法和微扰论', 'Variation and perturbation'],
    qident: ['quantum/physics#c-ident', '全同粒子与多体量子力学', 'Identical particles and many-body quantum mechanics'], qent: ['quantum/physics#c-ent', '纠缠与 Bell 不等式', 'Entanglement and Bell’s inequality'], qcond: ['quantum/physics#c-cond', '凝聚态中的量子', 'Quantum mechanics in condensed matter'], qopt: ['quantum/physics#c-optics', '量子光学与冷原子', 'Quantum optics and cold atoms'],
    qsim: ['quantum/algorithms#a-hamsim', '在量子计算机上做时间演化', 'Time evolution on a quantum computer'], qmap: ['quantum/algorithms#a-mapping', '把电子映射成量子比特', 'Mapping electrons to qubits'], qres: ['quantum/algorithms#a-chemqpe', '算一个分子要多少量子资源', 'What a molecule costs on a quantum computer'],
    qsc: ['quantum/computing#s-sc', '超导量子比特', 'Superconducting qubits'], qtopo: ['quantum/computing#s-other', '光子、自旋与拓扑量子比特', 'Photonic, spin and topological qubits'], qadv: ['quantum/computing#s-advantage', '量子优势：里程碑与争议', 'Quantum advantage: milestones and disputes'],
    btunnel: ['quantum/biology#s-tunnel', '酶里的隧穿', 'Tunnelling in enzymes'], bphoto: ['quantum/biology#s-photo', '光合作用里的能量传递', 'Energy transfer in photosynthesis'], bird: ['quantum/biology#s-compass', '鸟的磁感应和自由基对', 'Bird navigation and radical pairs'],
    mgroup: ['fundamental-science/math#m-gr', '群论与表示论', 'Groups and representations'], mvar: ['fundamental-science/math#m-var', '变分法与最优化', 'Calculus of variations and optimisation'], mprob: ['fundamental-science/math#m-pr', '概率论与随机过程', 'Probability and stochastic processes'], mlin: ['fundamental-science/math#m-la', '线性代数', 'Linear algebra'], mtn: ['fundamental-science/math#m-tn', '多线性代数和张量网络', 'Multilinear algebra and tensor networks'],
    pulse: ['nmr#s-pulse', '核磁也是傅里叶变换', 'NMR is a Fourier transform too'], mri: ['nmr#s-mri', '磁共振成像', 'Magnetic resonance imaging'],
    agrad: ['ai-math#t-08', '自然梯度与 Fisher 信息', 'Natural gradients and Fisher information'], aattn: ['ai-math#t-11', '注意力就是加权平均', 'Attention as a weighted average'], assm: ['ai-math#t-14', '用状态压缩历史', 'Compressing history into a state'], actr: ['ai-math#t-16', '对比学习与温度', 'Contrastive learning and temperature'], agen: ['ai-math#t-17', '三种生成模型怎么来的', 'Where three kinds of generative model come from'], avae: ['ai-math#t-18', 'VAE 和变分下界', 'VAEs and the variational bound'],
    addpm: ['ai-math#t-20', 'DDPM：加噪为何有闭式', 'DDPM: why noising has a closed form'], aflow: ['ai-math#t-24', 'Flow matching', 'Flow matching'], amdp: ['ai-math#t-30', 'MDP 与 Bellman 递推', 'MDPs and Bellman recursion'], apg: ['ai-math#t-31', '策略梯度', 'Policy gradients'], asearch: ['ai-math#t-34', '测试时的搜索与验证', 'Search and verification at test time'], aconf: ['ai-math#t-37', '校准与保形预测', 'Calibration and conformal prediction'], aequi: ['ai-math#t-39', '群、等变性与分子模型', 'Groups, equivariance and molecular models'], aop: ['ai-math#t-40', '神经算子与 PDE', 'Neural operators and PDEs'],
    // 新闻、模型、机构
    nfemoco: ['news#n-femoco-classical', 'FeMoco 被经典计算机先算出来了', 'Classical computers got to FeMoco first'], ncage: ['news#n-pd-cage-catalysis', '一次测 30 个钯笼', 'Thirty palladium cages measured at once'], nnobel: ['news#n-nobel-handedness', '2026 年诺贝尔化学奖', 'The 2026 Nobel Prize in Chemistry'], nhyd: ['news#n-lasch-superconductor', '270 K 附近的超导氢化物', 'A hydride that superconducts near 270 K'],
    nconvex: ['news#b-convexity-exceptions', '带隙理论的一条规则有了反例', 'A rule behind band-gap theory has exceptions'], nmof: ['news#b-litmof-repair', '修好两万七千个 MOF 结构', 'Repairing 27,000 MOF structures'], nbioemu: ['news#b-bioemu-2', '会“动”的生物分子模型 BioEmu 2', 'BioEmu 2, a biomolecule model that moves'], nrobot: ['news#b-chiral-robot', '会自己做手性色谱的机器人', 'A robot that runs its own chiral chromatography'], nskala: ['news#b-orca-7', '一个关键词就能用学出来的泛函', 'A learned functional behind one keyword'],
    phlink: ['quasiparticles/phonons', '声子馆：九章专讲声子', 'The Phonon Hall: nine chapters on phonons'],
    fold2: ['open-models/deepmind', 'AlphaFold 和 DeepMind 的开放模型', 'AlphaFold and DeepMind’s open models'], aurora: ['open-models/microsoft', 'Aurora、Orbformer 等微软的开放模型', 'Microsoft’s open models: Aurora, Orbformer and more'], ac: ['toronto#o-ac', '真实的自驱实验室：加速联盟', 'Real self-driving labs: the Acceleration Consortium'], llms: ['scimodels', '比较 27 个科学大模型', 'Compare 27 science language models'], preprints: ['radar', '看最近的预印本', 'See the latest preprints'],
  };
  // 每一章读完以后接着做什么（一到三个，先动手，再接着读）。化学学科馆的每一章已经有“站内延伸”，这里不重复
  const NEXT = {
    'dft/': { why: 'hf', hk: 'dial mvar', ks: 'noscf calc', ladder: 'input nskala', errors: 'nogap nconvex', disp: 'nodisp weak', basis: 'bsse hf', solids: 'relax phdisp holes', tddft: 'uv jab', practice: 'input clinic opt' },
    'macro/': { thermo: 'laws', statmech: 'ens stat', fluid: 'transport', critical: 'gases' },
    'optics/': { waves: 'slits', interference: 'slits ir', diffraction: 'cryo', gratings: 'aes uv', xray: 'miller pxrd solve', polarization: 'cd rot', geometric: 'emspec', fourier: 'pulse mri qopt' },
    'quasiparticles/': { what: 'qcond', phonons: 'raman phlink', holes: 'bands dftsol', fermi: 'ups strong', magnons: 'ins emagn', excitons: 'fl pctrans', polarons: 'emdie semi', plasmons: 'eels sers', polaritons: 'qopt', cooper: 'qsc nhyd', anyons: 'qtopo', measure: 'ups ins' },
    'quasiparticles/phonons/': { chain: 'phdisp', diatomic: 'ir thz', bz: 'gtcry lattice', quantum: 'qwave', heat: 'dsc entropy', measure: 'raman ins', anharm: 'noph', transport: 'energy', compute: 'phdisp noph nqwhy' },
    'group-theory/': { what: 'symm', pointgroups: 'mol symm', reps: 'mgroup', reduce: 'mgroup', orbitals: 'wfn huckel', vibrations: 'ir raman spec', ligand: 'lfield uv', crystals: 'miller slab xray', lie: 'qang nqsym', angular: 'nqtp qang', bands: 'bands holes', beyond: 'phase' },
    'md/': { basics: 'prot entropy', integrators: 'blow drift', thermostats: 'temp', forcefields: 'ff nqwhy', fep: 'itc bind', umbrella: 'tst', metad: 'neb', jarzynski: 'arrow', msm: 'fold wmmol', practice: 'prot nquse' },
    'catalysts/': { why: 'tst enzyme', cage: 'ncage', data: 'ncage mlrisk', mof: 'bet porous nmof', metal: 'pdenz homo', denovo: 'pdenz pdwet', organo: 'ee synth', sac: 'tof surf', nano: 'enzyme', read: 'mlrisk pdwet' },
    'reaction/': { pes: 'path pes', paths: 'path ts noimag', tst: 'output nobar', rrkm: 'tropo', tunnel: 'tunnel btunnel', kie: 'irms btunnel', micro: 'reactor sac', span: 'homo' },
    'em/': { maxwell: 'wave', electrostatics: 'wfn', multipoles: 'props', dielectrics: 'polaron', solvation: 'input nosolv', relaxation: 'thz', spectrum: 'uv plasmon', magnetostatics: 'mri', magnetism: 'epr spin magnon', radiation: 'xas light', quantum: 'qopt', computing: 'mdff' },
    'tensor/': { strong: 'corr dfterr', entangle: 'qent mlin', mps: 'mtn', dmrg: 'nqs', dynamics: 'qsim', higher: 'nqs', qcdmrg: 'input qmap', casscf: 'corr cone', femoco: 'nfemoco qres', frontier: 'qadv nqs' },
    'photochem/': { light: 'uv emrad', jablonski: 'fl life', franck: 'spec uv', kasha: 'fl', transfer: 'noise bphoto', ci: 'cas', marcus: 'ekin et', tadf: 'life dfttd', photocat: 'ta cells', life: 'bird bphoto', measure: 'ta twod' },
    'nequip/': { why: 'dftuse mdff', symmetry: 'aequi gtlie', irreps: 'orbital gtang', tensor: 'gtang', arch: 'mlnn', forces: 'drift mdint', results: 'mlrisk', practice: 'mlp relax odd' },
    'chem-ml/': { why: 'cheminf', repr: 'cheminf mol', gp: 'mprob', nn: 'nqarch aequi', bo: 'loop ac', active: 'loop nquse', gen: 'pdgen agen', sdl: 'ac nrobot wmlab', eval: 'aconf', frontier: 'llms preprints' },
    'world-models/': { what: 'amdp', latent: 'avae assm', dream: 'apg', planning: 'asearch synth', jepa: 'actr', video: 'aflow', physics: 'aop flow', earth: 'aurora warm', molecular: 'prot nqwhy nbioemu', lab: 'ac mlsdl', limits: 'mlrisk aconf' },
    'protein-design/': { why: 'prots', fold: 'fold2 cryo fold', rosetta: 'mdff', plm: 'aattn', inverse: 'mlnn', gen: 'addpm mlgen', binder: 'spr bind', enzyme: 'denovo enzyme', general: 'llms', wet: 'spr cd', safe: 'preprints' },
    'neural-wavefunctions/': { wall: 'dftwhy qident', vmc: 'mprob', local: 'qapprox', cusp: 'corr', nodes: 'qident hf', nets: 'aattn nqsym', opt: 'agrad', spins: 'dmrg mps', chem: 'aurora cas', limits: 'cas corr' },
    'chirality/': { hands: 'rs stereo', gap: 'tst nobar', resolve: 'chrom', nle: 'organo', auto: 'nnobel', crystal: 'pack', predict: 'conf path ens', toolbox: 'organo homo denovo', prove: 'vcd cd xtal', origin: 'nnobel' },
  };
  // 读完最后一章去哪里：第一个放在“下一章”的位置
  const AFTER = {
    'dft/': 'reaction nequip neural-wavefunctions', 'macro/': 'md quasiparticles', 'optics/': 'em spectra', 'quasiparticles/': 'quasiparticles/phonons tensor', 'quasiparticles/phonons/': 'quasiparticles nequip', 'group-theory/': 'nequip quasiparticles', 'md/': 'nequip reaction', 'catalysts/': 'chirality protein-design', 'reaction/': 'catalysts md', 'em/': 'optics quasiparticles', 'tensor/': 'neural-wavefunctions quantum/algorithms', 'photochem/': 'spectra quasiparticles',
    'nequip/': 'md open-models neural-wavefunctions', 'chem-ml/': 'nequip world-models', 'world-models/': 'chem-ml ai-math', 'protein-design/': 'catalysts md', 'neural-wavefunctions/': 'tensor dft', 'chirality/': 'catalysts reaction', 'ai-math/': 'chem-ml nequip', 'nmr/': 'nmr/walkthrough spectra', 'quantum/physics/': 'quantum/computing fundamental-science/math', 'quantum/computing/': 'quantum/algorithms', 'quantum/algorithms/': 'quantum/biology tensor', 'quantum/biology/': 'quantum/physics nmr', 'fundamental-science/math/': 'quantum/physics', 'fundamental-science/': 'fundamental-science/math quantum/physics',
  };
  // 从哪里开始：几条常见的读法，[给谁, for whom, 章的 id]。和各栏目“读什么、怎么读”里写的一致；没有列的栏目按顺序读就好
  const ROUTES = {
    'dft/': [['只想会用', 'Just want to use it', 'why ks ladder disp basis practice'], ['弄懂理论', 'Understand the theory', 'why hk ks ladder errors'], ['固体和材料', 'Solids and materials', 'ks ladder basis solids'], ['光谱和激发态', 'Spectra and excited states', 'ks ladder errors tddft']],
    'group-theory/': [['化学读者', 'For chemists', 'what pointgroups reps reduce orbitals vibrations ligand'], ['物理读者', 'For physicists', 'what reps reduce lie angular bands beyond']],
    'em/': [['溶剂效应', 'Solvent effects', 'maxwell electrostatics multipoles dielectrics solvation'], ['谱学', 'Spectroscopy', 'maxwell electrostatics relaxation spectrum radiation'], ['磁性', 'Magnetism', 'maxwell electrostatics magnetostatics magnetism'], ['分子模拟', 'Molecular simulation', 'maxwell electrostatics computing']],
    'tensor/': [['化学读者', 'For chemists', 'strong entangle mps dmrg qcdmrg casscf femoco'], ['物理读者', 'For physicists', 'strong entangle mps dmrg dynamics higher frontier']],
    'photochem/': [['材料和器件', 'Materials and devices', 'light jablonski franck kasha transfer tadf'], ['合成', 'Synthesis', 'light jablonski franck kasha marcus photocat'], ['动力学和理论', 'Dynamics and theory', 'light jablonski franck kasha ci measure']],
    'chem-ml/': [['只想会用', 'Just want to use it', 'why repr eval bo'], ['做实验的', 'Experimentalists', 'bo sdl eval']],
    'neural-wavefunctions/': [['第一次接触', 'New to the subject', 'wall vmc local cusp nodes nets opt'], ['对我的化学有没有用', 'Does it help my chemistry?', 'chem limits'], ['自旋模型和强关联', 'Spin models', 'vmc local spins']],
    'chirality/': [['天天量 ee', 'You measure ee every day', 'nle auto resolve crystal'], ['想算选择性', 'You want to predict it', 'gap predict toolbox']],
    'md/': [['会跑、会查错', 'Run it and check it', 'basics integrators thermostats forcefields practice'], ['算自由能', 'Free energies', 'basics fep umbrella metad']],
    'reaction/': [['算一个能垒', 'One barrier', 'pes paths tst'], ['催化循环', 'Catalytic cycles', 'tst micro span'], ['隧穿和同位素', 'Tunnelling and isotopes', 'tst tunnel kie']],
    'world-models/': [['只看和化学有关的', 'Only the chemistry', 'what physics molecular lab limits']],
    'protein-design/': [['先看做到了什么', 'What has been achieved', 'why binder enzyme wet']],
  };
  const escAttr = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const hasVisibleText = (s) => {
    const str = String(s ?? '');
    for (let i = 0; i < str.length;) {
      const lt = str.indexOf('<', i);
      if (lt === -1) return /\S/.test(str.slice(i));
      if (/\S/.test(str.slice(i, lt))) return true;
      const gt = str.indexOf('>', lt + 1);
      if (gt === -1) return true;
      i = gt + 1;
    }
    return false;
  };
  /** 章节正文里的对照表：给列标题补 scope="col"，空首列标题用 .sr-only 补上可读名称，首列单元格用 <th scope="row">。 */
  function table(t, cls = 'qs-table', opts = {}) {
    if (!t) return '';
    const head = Array.isArray(t.head) ? t.head : [];
    const rows = Array.isArray(t.rows) ? t.rows : [];
    const isEn = opts.en !== undefined ? !!opts.en : en;
    const rowHeader = opts.rowHeader !== undefined ? !!opts.rowHeader : (t.rowHeader !== undefined ? !!t.rowHeader : true);
    const leadLabel = t.rowHeaderLabel || opts.rowHeaderLabel || (isEn ? 'Item' : '项目');
    const ths = head.map((x, i) => {
      if (!hasVisibleText(x)) {
        const label = i === 0 ? leadLabel : (isEn ? `Column ${i + 1}` : `第 ${i + 1} 列`);
        return `<th scope="col"><span class="sr-only">${escAttr(label)}</span></th>`;
      }
      return `<th scope="col">${x}</th>`;
    }).join('');
    const body = rows.map((r) => `<tr>${r.map((x, i) => (i === 0 && rowHeader ? `<th scope="row">${x}</th>` : `<td>${x}</td>`)).join('')}</tr>`).join('');
    return `<figure class="${escAttr(cls)}"><div class="chm-wrap"><table class="chm-table"><thead><tr>${ths}</tr></thead><tbody>${body}</tbody></table></div>${t.cap ? `<figcaption>${t.cap}</figcaption>` : ''}</figure>`;
  }

  /** 阅读路线的圆按钮只显示不带前导零的章号，无障碍名称和提示也要从同一数字起头，保留完整章名（WCAG 2.2 SC 2.5.3）。 */
  function routeLabel(raw) {
    const s = String(raw ?? '').trim(), m = s.match(/^(\d+)([\s\S]*)$/);
    if (!m) return { text: s, label: s };
    const n = m[1].replace(/^0+(?=\d)/, '');
    return { text: n, label: `${n}${m[2]}` };
  }
  if (typeof module === 'object' && module.exports) { module.exports = { minutes, script, plain, table, routeLabel, GO, NEXT, AFTER, ROUTES }; return; }
  if (!doc || window.MOLASTRIA_READER) return;

  // 阅读器还没读自己的存档：先把别的设备读过的章拆回来，打开就是打过勾的。之后每打开一章（chapter）、读完一章都收一次
  const record = window.MOLASTRIA_START_CORE;
  record?.loadRead();
  addEventListener('molastria:activity', (e) => { if (e.detail?.kind === 'read') record?.saveRead(); });

  const $ = (s, r = doc) => r.querySelector(s), $$ = (s, r = doc) => [...r.querySelectorAll(s)];
  const h = (tag, cls, ...kids) => { const e = doc.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter((k) => k || k === 0)); return e; };
  const arrow = (to = 'right') => { const i = h('i', `ico-ext ico-${to}`); i.setAttribute('aria-hidden', 'true'); return i; };
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const idle = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 1500 }) : (f) => setTimeout(f, 200);
  const src = doc.currentScript?.src, base = src ? new URL('.', src) : null;
  const dir = base && location.pathname.startsWith(base.pathname) ? location.pathname.slice(base.pathname.length).replace(/[^/]*$/, '') : '';
  let book = null; // 阅读器交来的：{ quiz: 题目, right: 答对过的题号, text: { 章: 内容 } }

  // 栏目名从顶栏的清单里取（shared-nav.js 的 GROUPS），学科馆只列了几个，其余写“化学学科馆”
  const names = new Map((window.MolAstriaNav?.groups || []).flatMap((g) => g.items.flatMap((x) => [x, ...x.subs])).map((x) => [x.path.replace(/(index\.html)?(#.*)?$/, ''), L(x.zh, x.en)]));
  const section = (d) => names.get(d) || names.get(d.replace(/[^/]+\/$/, '')) || '';
  function place(key) {
    const [at, zh, e] = GO[key] || [key], [d, hash] = at.split('#');
    return { href: new URL(`${d}/index.html${hash ? `#${hash}` : ''}`, base).href, name: zh ? L(zh, e) : section(`${d}/`), sec: zh ? section(`${d}/`) : '' };
  }

  let live = null;
  /** 给读屏软件念一句。 */
  function say(text) {
    if (window.MolAstriaWidgets?.announce) { window.MolAstriaWidgets.announce(text); return; }
    if (!live) { live = h('div', 'rd-say'); live.setAttribute('role', 'status'); live.setAttribute('translate', 'no'); doc.body.append(live); }
    live.textContent = ''; requestAnimationFrame(() => { live.textContent = text; });
  }

  /** 滚到一个地方。路上的演示现算现长高，停下来以后再对准一次；读者自己动了就不管。 */
  function jump(el, focus) {
    let mine = true;
    const off = () => { mine = false; }, on = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    for (const t of on) addEventListener(t, off, { capture: true, passive: true, once: true });
    el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
    let y = NaN, same = 0, n = 0;
    const t = setInterval(() => {
      const at = Math.round(el.getBoundingClientRect().top + scrollY) * 1e5 + Math.round(scrollY);
      same = at === y ? same + 1 : 0; y = at;
      if (mine && same < 3 && ++n < 40) return;
      clearInterval(t); for (const k of on) removeEventListener(k, off, { capture: true });
      if (mine && el.isConnected) { el.scrollIntoView({ behavior: 'instant', block: 'start' }); if (focus) settle(el.matches('h2,h3,h4') ? el : $('h3,h4', el) || el); }
    }, 90);
  }
  /** 焦点放到标题上，不动滚动位置。页面刚打开、还没显示出来（js-render）时放不上去，过一会儿再试；读者先动了就不抢。 */
  function settle(el, n = 0) {
    if (!el.hasAttribute('tabindex')) el.tabIndex = -1;
    el.focus({ preventScroll: true });
    if (doc.activeElement === doc.body && n < 20) setTimeout(() => { if (doc.activeElement === doc.body && el.isConnected && el.getClientRects().length) settle(el, n + 1); }, 80);
  }

  // ── 上下标排到页面上 ───────────────────────────────────────────────────────
  const RAW = /[_^]/, HAN = /[一-鿿]/;
  const frag = (segs) => segs.map(([t, tag]) => (tag ? h(tag, '', ...frag(t)) : t));
  function typeset(root) {
    if (!RAW.test(root.textContent)) return;
    const w = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT), list = [];
    while (w.nextNode()) if (RAW.test(w.currentNode.data)) list.push(w.currentNode);
    for (const n of list) {
      const el = n.parentElement;
      if (el.closest('math,code,pre,kbd,script,style,textarea,input,a[href^="http"]:not(.rd-end a),.fs-refs,.fm-lib,.gl-card,.ms-stage,.m3-stage')) continue;
      if (en && HAN.test(n.data)) continue; // 英文页上还没翻译的整段留给 i18n.js，不能拆
      if (el.localName === 'option' || el.closest('svg')) { const t = plain(n.data); if (t !== n.data) n.data = t; continue; }
      const lead = n.previousSibling?.nodeType === 1 && RAW.test(n.data[0]) ? n.previousSibling.textContent.slice(-1) : ''; // “Y<sub>l</sub>^m”：前面那个符号在旁边的标签里
      const segs = script(lead + n.data);
      if (lead && segs[0]?.[0] === lead && !segs[0][1]) segs.shift();
      // 包成一个元素：标签和按钮是 flex，散开的几小段会被排成几行。不用 <span>，免得碰上 label>span 这类样式
      if (segs.length > 1 || segs[0]?.[1]) n.replaceWith(h('rd-f', '', ...frag(segs)));
    }
    for (const cv of $$('canvas[aria-label]', root)) { const t = cv.getAttribute('aria-label'); if (RAW.test(t)) cv.setAttribute('aria-label', plain(t)); }
  }

  // ── 演示：快滚到跟前才开始算，一次只算一个 ──────────────────────────────────
  const recs = new WeakMap(), wait = [];
  let shown = [], busy = 0;
  const pump = () => { if (busy || !wait.length) return; busy = setTimeout(() => { busy = 0; const r = recs.get(wait.shift()); if (r) start(r); pump(); }, 0); };
  const near = 'IntersectionObserver' in window ? new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { near.unobserve(e.target); wait.push(e.target); } pump(); }, { rootMargin: '600px 0px' }) : null;
  function start(r) {
    if (r.run || r.dead || !r.el.isConnected) return;
    near?.unobserve(r.el);
    const was = r.el.getBoundingClientRect();
    r.run = r.mount(r.el) || (() => {});
    // 在屏幕上方长高的，把滚动位置补回来（Safari 没有滚动锚定）
    if (was.bottom < 0 && !CSS.supports('overflow-anchor', 'auto')) scrollBy(0, r.el.getBoundingClientRect().height - was.height);
  }
  function watch(r) {
    recs.set(r.el, r);
    // 还没算就先碰到了（键盘走到、点得快）：先装好再让这一下生效
    const wake = (e) => {
      if (r.run) return;
      const c = e.target, keep = e.type === 'input' && c.dataset?.k ? now(c) : null;
      start(r);
      if (keep !== null) put(c, keep);
    };
    for (const t of ['pointerdown', 'focusin', 'input', 'click']) r.el.addEventListener(t, wake, true);
    if (near) near.observe(r.el); else start(r);
  }
  /** 阅读器用它代替 list.map(mount)：返回的函数重画一次，.stop() 停下。 */
  function demos(list, mount) {
    for (const r of shown) { r.dead = true; near?.unobserve(r.el); }
    shown = list.map((el) => ({ el, mount, raw: el.cloneNode(true), run: null, dead: false }));
    shown.forEach(watch);
    return shown.map((r) => Object.assign(() => r.run?.(), { stop: () => { r.dead = true; near?.unobserve(r.el); r.run?.stop?.(); } }));
  }
  addEventListener('beforeprint', () => shown.forEach(start)); // 打印时图都要在

  // ── 演示：恢复初始值 ─────────────────────────────────────────────────────────
  const CTL = 'input[type=range], input[type=checkbox], input[type=number], select';
  const first = (c) => (c.type === 'checkbox' ? c.defaultChecked : c.tagName === 'SELECT' ? ([...c.options].find((o) => o.defaultSelected) || c.options[0])?.value : c.defaultValue);
  const now = (c) => (c.type === 'checkbox' ? c.checked : c.value);
  const put = (c, v) => { if (c.type === 'checkbox') c.checked = v; else c.value = v; };
  const fire = (c) => { for (const t of ['input', 'change']) c.dispatchEvent(new Event(t, { bubbles: true })); };
  /** 整个演示换成刚打开时的样子（图、读数、点上去的点、跑到一半的模拟都回去）；滑杆还是原来那几个元素。 */
  function reset(el) {
    const r = recs.get(el);
    if (!r) { for (const c of $$(CTL, el)) { const v = first(c); if (v === undefined || now(c) === v || c.disabled) continue; put(c, v); fire(c); } return; }
    if (!r.run) return;
    const at = doc.activeElement, held = el.contains(at) && at.matches('.fs-reset'), open = $('details', el)?.open;
    r.run.stop?.();
    const fresh = r.raw.cloneNode(true), old = $$('.fs-controls [data-k]', el);
    // 互换而不是搬走：分几帧算的演示，旧的那一份还有一帧没画，要找得到自己的控件
    $$('.fs-controls [data-k]', fresh).forEach((c, i) => { const o = old[i], at = doc.createComment(''); if (o?.dataset.k !== c.dataset.k) return; put(o, first(o)); o.replaceWith(at); c.replaceWith(o); at.replaceWith(c); });
    if (open) $('details', fresh).open = true;
    el.replaceWith(fresh);
    r.el = fresh; r.run = null; demo(fresh); watch(r); start(r);
    if (held) $('.fs-reset', fresh)?.focus({ preventScroll: true });
  }
  function demo(el) {
    typeset(el);
    const box = $('.fs-controls', el);
    if ($('.fs-reset', el) || !box || !$(CTL, box)) return;
    // 演示自己已经有“重置 / 重来”的不再加一个
    if ($$('button', el).some((b) => /重置|复位|恢复|\breset\b|start over/i.test(b.textContent))) return;
    let row = $('.fs-btns', box);
    if (!row) { row = h('div', 'fs-btns'); const read = $('.fs-readout', box); if (read) read.before(row); else box.append(row); }
    const b = h('button', 'button fs-reset', L('恢复初始值', 'Reset'));
    b.type = 'button'; b.setAttribute('translate', 'no');
    b.addEventListener('click', (e) => { e.stopPropagation(); reset(b.closest('.fs-demo')); say(L('已恢复初始值', 'Controls reset')); });
    row.append(b);
  }

  // ── 手指划过滑杆和图：是在翻页，不是在调参数 ─────────────────────────────────
  // 滑杆：浏览器接管滚动时会发 pointercancel，把刚被碰歪的值放回去。能点、能拖的图：按下先扣着，横着拖、或者抬手还在原地（点一下放一个点、选一个原子的那些）才算数
  let bar = null, tap = null;
  const POKE = '.chm-figs canvas:is([class*="-point"],[class*="-click"])', TURN = '.chm-figs canvas:is(.gt-drag,.pc-drag)';
  doc.addEventListener('pointerdown', (e) => {
    bar = tap = null;
    if (e.pointerType !== 'touch' || !e.isTrusted) return;
    const c = e.target.closest?.('main input[type=range]'), cv = e.target.closest?.(`${POKE},${TURN}`);
    if (c) bar = { c, v: c.value };
    else if (cv) { e.stopPropagation(); tap = { cv, e, x: e.clientX, y: e.clientY }; }
  }, true);
  const poke = () => { const { cv, e } = tap; tap = null; cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: e.pointerId, pointerType: 'touch', isPrimary: e.isPrimary, clientX: e.clientX, clientY: e.clientY, button: 0, buttons: 1 })); };
  doc.addEventListener('pointermove', (e) => { if (tap && Math.abs(e.clientX - tap.x) > 8) poke(); }, true);
  doc.addEventListener('pointerup', () => { bar = null; if (tap?.cv.matches(POKE)) poke(); tap = null; }, true);
  doc.addEventListener('pointercancel', () => { tap = null; if (bar && bar.c.value !== bar.v) { const { c, v } = bar; c.value = v; fire(c); } bar = null; }, true);

  // ── 一章要读多久 ─────────────────────────────────────────────────────────────
  const SKIP = new Set(['math', 'm', 'demo', 'demos', 'kind', 'st', 'level', 'cites', 'refs', 'site', 'id', 'n', 'num', 'part', 'title', 'summary', 'src']);
  const words = (v, out = []) => {
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) { if (v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'string' && HAN.test(v[0]) && !HAN.test(v[1])) out.push(v[en ? 1 : 0]); else v.forEach((x) => words(x, out)); }
    else if (v && typeof v === 'object') { if (typeof v.zh === 'string') out.push(en ? v.en : v.zh); else for (const k in v) if (!SKIP.has(k)) words(v[k], out); }
    return out;
  };
  const known = new Map();
  function minOf(id, topic) {
    if (!known.has(id)) {
      const t = book?.text?.[id], n = topic ? topic.querySelectorAll('.fs-demo').length : $$(`#chm-demo-list a[data-open="${CSS.escape(id)}"]`).length;
      const s = t ? words(t).join(' ') : topic ? $$('.chm-prose, .chm-points, .chm-example', topic).map((e) => { const c = e.cloneNode(true); $$('math, .fs-demo', c).forEach((x) => x.remove()); return c.textContent; }).join(' ') : '';
      known.set(id, minutes(s.replace(/<math[\s\S]*?<\/math>/g, ' ').replace(/<[^>]+>/g, ' '), n));
    }
    return known.get(id);
  }

  // ── 一章的开头 ───────────────────────────────────────────────────────────────
  const link = (text, to) => { const a = h('a', '', text, ' ', arrow('down')); a.href = `#${to.id || ''}`; a.addEventListener('click', (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); jump(to, true); }); return a; };
  function opener(topic, p, id) {
    const head = $(`.${p}-topic-head`, topic), min = minOf(id, topic), at = $$('.fs-demo', topic), sum = $(`.chm-ch[data-open="${CSS.escape(id)}"] .chm-ch-s`), ask = $('.rd-quiz', topic);
    const about = h('span', 'rd-about', h('span', '', L(`约 ${min} 分钟`, `about ${min} min`)));
    if (!head) return;
    if (!sum?.textContent.trim()) { $(`.${p}-crumb`, topic)?.append(about); return; }
    if (at[0]) about.append(link(L(`${at.length} 个演示`, at.length > 1 ? `${at.length} demos` : '1 demo'), at[0]));
    if (ask) about.append(link(L(`${ask.dataset.n} 道题`, ask.dataset.n > 1 ? `${ask.dataset.n} questions` : '1 question'), ask));
    head.after(h('div', 'chm-gist', h('p', 'chm-gist-k', h('b', '', L('这一章讲什么', 'In this chapter')), about), h('p', '', ...[...sum.childNodes].map((n) => n.cloneNode(true)))));
  }

  // ── 自测：第一次选错只说“再想想”，第二次才给答案；答案给出来以后再点对不算 ─────────────
  const quizOf = (id) => (book?.quiz || []).flatMap((q, i) => (q.ch === id && $(`#chm-quiz-list .chm-q[data-q="${i}"]`) ? [i] : []));
  const solved = (box) => { if (book?.right?.has(Number(box.dataset.q)) && !$('.rd-ok', box)) $('p', box).append(' ', h('span', 'rd-ok', L('答对过', 'Solved'))); };
  /** 选项里的公式读成文字，写进单选钮的名字：读屏软件跳过 <math>，只有公式的选项原来没有名字，夹着公式的少一截。 */
  const spoken = (n) => {
    if (n.nodeType === 3) return n.data;
    if (n.nodeType !== 1 || /^annotation/.test(n.localName)) return '';
    const all = () => [...n.childNodes].map(spoken).join(''), kids = [...n.children].map((c) => spoken(c).trim());
    const wrap = (s) => (s.length > 1 ? `(${s})` : s), side = (s) => (/[+−-]/.test(s) ? `(${s})` : s);
    switch (n.localName) {
      case 'msup': case 'mover': return `${kids[0]}^${wrap(kids[1])}`;
      case 'msub': case 'munder': return `${kids[0]}_${kids[1]}`;
      case 'msubsup': case 'munderover': return `${kids[0]}_${kids[1]}^${wrap(kids[2])}`;
      case 'mfrac': return `${side(kids[0])}/${side(kids[1])}`;
      case 'msqrt': return `√(${all()})`;
      case 'sup': return `^${n.textContent}`;
      case 'sub': return `_${n.textContent}`;
      default: return all();
    }
  };
  const named = (box) => {
    for (const l of $$('label', box)) {
      const input = $('input', l);
      if (input && $('math', l)) input.setAttribute('aria-label', spoken($('span', l) || l).replace(/\s+/g, ' ').trim());
    }
  };
  let relay = false;
  function ask(i, k) {
    const box = $(`#chm-quiz-list .chm-q[data-q="${i}"]`).cloneNode(true), why = $('.chm-why', box), n = $('p b', box);
    delete box.dataset.rd; $('.rd-ok', box)?.remove();
    if (k) n.textContent = k; else n.remove();
    for (const r of $$('input', box)) { r.name = `rd-q${i}`; r.checked = r.disabled = false; r.removeAttribute('checked'); }
    for (const l of $$('label', box)) l.className = '';
    why.hidden = true; why.textContent = '';
    solved(box);
    return box;
  }
  const lock = (box) => { const held = box.contains(doc.activeElement); box.dataset.rd = 'shown'; for (const r of $$('input', box)) r.disabled = true; if (held) settle($('.chm-why', box)); }; // 选项一禁用焦点就丢了：放到解析上
  // 键盘：方向键只在选项之间走，按空格才算选，不然走过去的每一项都被当成答案
  doc.addEventListener('keydown', (e) => {
    const r = e.target, step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key], box = step && r.type === 'radio' && r.closest('.chm-q');
    if (!box || e.altKey || e.ctrlKey || e.metaKey) return;
    const all = $$('input', box);
    e.preventDefault(); all[(all.indexOf(r) + step + all.length) % all.length].focus();
  });
  doc.addEventListener('change', (e) => {
    const box = e.target.type === 'radio' && e.target.closest('.chm-q'), q = box && book?.quiz?.[Number(box.dataset.q)];
    if (!q || relay) return;
    const ok = Number(e.target.value) === q.a, why = $('.chm-why', box), copy = !!box.closest('.rd-end');
    if (!ok && box.dataset.rd !== 'again') {
      e.stopPropagation();
      box.dataset.rd = 'again';
      for (const l of $$('label', box)) l.classList.toggle('is-wrong', l.contains(e.target));
      why.hidden = false; why.replaceChildren(h('b', '', L('不对，再想想。', 'Not quite. Think again.')));
      say(why.textContent);
      return;
    }
    // 对了，或者第二次还错：交给自测那一块原来的处理（记下来、给解析），章末的这一份照着显示
    const done = () => { solved(box); if (!ok) lock(box); if (!why.contains(doc.activeElement)) say(why.textContent); };
    if (!copy) { setTimeout(done, 0); return; }
    const orig = $(`#chm-quiz-list .chm-q[data-q="${box.dataset.q}"]`), pick = $(`input[value="${e.target.value}"]`, orig);
    relay = true; pick.checked = true; pick.dispatchEvent(new Event('change', { bubbles: true })); relay = false;
    const marks = $$('label', orig);
    $$('label', box).forEach((l, j) => { l.className = marks[j].className; });
    why.hidden = false; why.replaceChildren(...[...$('.chm-why', orig).childNodes].map((n) => n.cloneNode(true)));
    $('a[data-open]', why)?.remove(); why.normalize(); if (why.lastChild?.nodeType === 3) why.lastChild.data = why.lastChild.data.replace(/\s*(?:详见|See)\s*$/, ''); // “详见这一章”：就在这一章里
    solved(orig); if (!ok) lock(orig);
    done();
  }, true);

  // ── 一章的结尾：这一章的题、接下来做什么；最后一章另有收尾 ─────────────────────────────
  const all = (p) => $$(`#${p}-select option`), read = (p) => $$(p === 'aim' ? '.aim-card.is-seen' : '.chm-ch.is-seen').map((a) => a.dataset.open);
  const inside = (p, o) => { const a = h('a', '', o.textContent); a.href = `#${p !== 'aim' ? 'c' : /^\d/.test(o.value) ? 't' : 'a'}-${encodeURIComponent(o.value)}`; a.dataset.open = o.value; return a; };
  const cards = (keys) => h('ul', 'rd-next', ...keys.map((k) => { const { href, name, sec } = place(k), a = h('a', '', h('span', '', h('b', '', name), sec ? h('small', '', sec) : ''), arrow()); a.href = href; return h('li', '', a); }));
  /** 读完最后一章去哪里：手写的表；化学学科馆用页面下方“下一个展馆”那个按钮。 */
  function onward() {
    const hall = $('#chm-more-body .chm-pager .primary');
    if (hall) return [{ href: hall.href, name: hall.textContent.trim(), sec: '' }];
    return base ? (AFTER[dir] || '').split(' ').filter(Boolean).map(place) : [];
  }
  const nextBtn = (to) => { const a = h('a', 'button primary', L('下一个栏目：', 'Next section: '), to.name, ' ', arrow()); a.href = to.href; return a; };
  let tail = null; // 最后一章的收尾，读过的章一变就重写
  function finale() {
    if (!tail?.box.isConnected) return;
    const { box, p } = tail, seen = new Set(read(p)), left = all(p).filter((o) => !seen.has(o.value)), title = $('h1')?.firstChild?.textContent.trim() || section(dir);
    const kids = [h('h4', 'rd-done-h', left.length ? L('这是最后一章', 'This is the last chapter') : L(`你读完了：${title}`, `You have finished ${title}`))];
    if (left.length) { const row = h('p', '', L(`还有 ${left.length} 章没读：`, `Still to read (${left.length}): `)); left.slice(0, 5).forEach((o, i) => row.append(i ? L('，', ', ') : '', inside(p, o))); if (left.length > 5) row.append(L(' 等', ' and more')); kids.push(row); }
    const n = book?.quiz?.length, r = book?.right?.size || 0, quiz = $('#chm-quiz');
    if (n && quiz) { const row = h('p', '', L(`自测答对过 ${r} / ${n} 题。`, `Self-test: ${r} of ${n} answered correctly. `)); if (r < n) row.append(link(L('去做剩下的', 'Do the rest'), quiz)); kids.push(row); }
    const more = [...onward(), ...(base ? [{ href: new URL('me/index.html', base).href, name: L('我的学习进度', 'my progress') }] : [])], on = h('p', '', L('接着去：', 'Go on to: '));
    more.forEach((t, k) => { const a = h('a', '', t.name); a.href = t.href; on.append(k ? L('，', ', ') : '', a); });
    if (more.length) kids.push(on);
    box.classList.toggle('is-all', !left.length);
    box.replaceChildren(...kids);
  }
  function closer(topic, p, id) {
    const pager = $(`.${p}-pager`, topic), end = h('section', 'rd-end');
    if (!pager) return;
    end.dataset.gloss = 'off'; end.setAttribute('aria-label', L('这一章读完以后', 'After this chapter'));
    const qs = p === 'chm' ? quizOf(id) : [];
    if (qs.length) { const w = h('div', 'rd-quiz', h('h4', 'fs-sub-h', L('检查一下', 'Check yourself')), h('div', 'chm-quiz', ...qs.map((i, k) => ask(i, qs.length > 1 ? k + 1 : 0)))); w.dataset.n = qs.length; end.append(w); }
    const next = base && NEXT[dir]?.[id];
    if (next) end.append(h('h4', 'fs-sub-h', L('接下来', 'Where next')), cards(next.split(' ')));
    if (all(p).at(-1)?.value === id) {
      const to = onward(), box = h('div', 'rd-done');
      end.append(box); tail = { box, p };
      if (to[0] && pager.lastElementChild?.matches('span:empty')) pager.lastElementChild.replaceWith($('#chm-more-body') ? Object.assign(h('a', 'button primary', L('下一个展馆：', 'Next hall: '), to[0].name, ' ', arrow()), { href: to[0].href }) : nextBtn(to[0]));
    }
    if (!end.children.length) return;
    const cite = topic.querySelector(':scope > .fs-cite'); // 题和链接放在“本章文献”前面
    (cite?.previousElementSibling?.matches('.fs-sub-h') ? cite.previousElementSibling : pager).before(end);
    finale();
  }

  // ── 页面开头：从哪里开始、大约多久、标签的意思 ─────────────────────────────────────────
  function front(p) {
    const hero = $('.fs-hero'), prog = $(`#${p}-progress`), opts = all(p);
    if (!hero || hero.dataset.rd || !prog || !opts.length) return;
    hero.dataset.rd = '1';
    const go = h('a', 'button primary'), note = h('span', 'rd-start-n'), jumps = $('.fs-jump', hero), q = $('.fs-question', hero);
    const row = h('p', 'rd-start', go, note);
    if (q) q.after(row); else $('.lead', hero)?.before(row);
    $('.primary', jumps)?.classList.remove('primary'); $(`a[href="#${p}-reader"]`, jumps)?.remove();
    const routes = [];
    const update = () => {
      const seen = read(p), to = $('a[data-open]', prog)?.dataset.open, left = opts.find((o) => o.value === to), o = left || opts[0]; // 接着读哪一章，和进度那一行说的一样
      const a = inside(p, o);
      go.href = a.getAttribute('href'); go.dataset.open = o.value;
      go.replaceChildren(!seen.length ? L('开始读', 'Start reading') : left ? L('接着读', 'Continue') : L('再读一遍', 'Read again'), ' ', h('b', '', o.textContent), ' ', arrow());
      note.textContent = seen.length ? L(`已读 ${seen.length} / ${opts.length}`, `${seen.length} of ${opts.length} read`) : note.dataset.all || '';
      for (const x of routes) x.classList.toggle('is-seen', seen.includes(x.dataset.open));
      finale();
    };
    // 标签的说明收成一行，点开再看全部
    const legend = $('.fs-legend', hero), scope = $('.chm-scope', hero), lead = scope && $('b', scope);
    if (legend?.children.length) fold(legend, lead && /^(?:怎么读这些标签|How to read)/.test(lead.textContent) ? scope : null);
    const map = $('#chm-chapters');
    if (map && ROUTES[dir]) {
      const ul = h('ul', 'rd-routes');
      for (const [zh, e, ids] of ROUTES[dir]) {
        const li = h('li', '', h('b', '', L(zh, e))), chain = h('span', 'rd-chain');
        for (const id of ids.split(' ')) { const o = opts.find((x) => x.value === id); if (!o) continue; const a = inside(p, o), r = routeLabel(o.textContent); a.title = r.label; a.setAttribute('aria-label', r.label); a.textContent = r.text; routes.push(a); chain.append(a); }
        li.append(chain); ul.append(li);
      }
      map.before(h('div', 'rd-route', h('p', 'rd-route-h', L('从哪里开始', 'Where to start')), ul));
    }
    update();
    new MutationObserver(update).observe(prog, { childList: true, subtree: true, characterData: true });
    // 每一章大约几分钟：正文都在手边，空下来再数
    idle(() => {
      const ms = opts.map((o) => minOf(o.value)), sum = ms.reduce((a, b) => a + b, 0);
      if (p === 'chm') opts.forEach((o, i) => { const c = $(`.chm-ch[data-open="${CSS.escape(o.value)}"]`), st = c && $(':scope > .fs-st', c); if (!c || $('.rd-min', c)) return; const m = h('span', 'rd-min', L(`约 ${ms[i]} 分钟`, `about ${ms[i]} min`)); if (st) { const w = h('span', 'rd-meta'); st.before(w); w.append(st, m); } else c.append(m); });
      note.dataset.all = p === 'aim' ? L(`一个主题约 ${[...ms].sort((a, b) => a - b)[ms.length >> 1]} 分钟`, `about ${[...ms].sort((a, b) => a - b)[ms.length >> 1]} min a topic`) : L(`${opts.length} 章，全部读完约 ${span(sum)}`, `${opts.length} chapters, about ${span(sum)} in all`);
      if (!read(p).length) note.textContent = note.dataset.all;
    });
  }
  function fold(legend, scope) {
    const chips = h('span', 'rd-chips', ...$$('.fs-st', legend).map((c) => c.cloneNode(true)));
    chips.setAttribute('aria-hidden', 'true');
    const box = h('details', 'rd-labels', h('summary', '', h('span', '', L('怎么读这些标签', 'How to read the labels')), chips));
    box.setAttribute('translate', 'no');
    legend.before(box);
    if (scope) { $('b', scope).remove(); box.append(scope); }
    box.append(legend);
  }

  // ── 换章：补上开头和结尾，两头的箭头变灰，焦点跟过去 ─────────────────────────────────────
  // 地址写着这一章（点开的、按后退回来的、从链接进来的）才动焦点；页面自己打开的第一章不动。焦点在章节条、侧栏、标签页上的也不动，免得打断连着换章
  const here = (id) => location.hash.replace(/^#[a-z]-/, '') === id;
  const stacked = matchMedia('(max-width: 980px)'); // 窄屏上侧栏叠在正文上面，点完就在屏幕外了：焦点也跟过去
  function follow(heading, id) {
    if (!heading || !here(id) || doc.activeElement?.closest?.(`.chm-bar, .aim-bar, [role=tablist]${stacked.matches ? '' : ', .fm-side'}`)) return;
    settle(heading);
  }
  function chapter(topic) {
    if (topic.dataset.rd) return;
    topic.dataset.rd = '1';
    const p = topic.matches('.aim-topic') ? 'aim' : 'chm', id = $(`#${p}-select`)?.value || '';
    if (from && !from.isConnected) shut(); // 开着文献卡片按“后退”：那条引用已经不在了
    closer(topic, p, id); opener(topic, p, id); typeset(topic); front(p); record?.saveRead();
    const list = all(p);
    for (const [b, o] of [['prev', list[0]], ['next', list.at(-1)]]) $(`#${p}-${b}`)?.setAttribute('aria-disabled', String(o?.value === id));
    follow($(`#${p}-topic-h`), id);
  }

  // 量子物理、量子算法、数学（.fm-panel），核磁、量子计算机、量子生物学、基础科学（.fs-panel）：几章都在页面上，换章是切换 hidden
  const PANEL = '.fm-panel, .fs-panel[role=tabpanel]';
  function panel(el) {
    if (el.dataset.rd) return;
    el.dataset.rd = '1';
    const fm = el.matches('.fm-panel'), sib = $$(PANEL, el.parentElement), i = sib.indexOf(el);
    const label = (x) => (fm ? $(`.fm-side-b[data-sub="${x.id.slice(2)}"]`) : doc.getElementById(x.getAttribute('aria-labelledby')));
    const go = (x, back) => {
      const name = label(x)?.cloneNode(true);
      if (!name) return '';
      $$('.fm-glyph, .fm-side-p', name).forEach((n) => n.remove());
      const a = h('a', back ? 'button' : 'button primary'), say = name.textContent.trim().replace(/^(\d+)(?=\D)(?![.])/, '$1 · ');
      if (back) a.append(arrow('left'), ' ', say); else a.append(say, ' ', arrow());
      a.href = `#${x.id}`; a.dataset[fm ? 'open' : 'tab'] = x.id.slice(2);
      return a;
    };
    const to = i === sib.length - 1 && onward()[0], nav = h('nav', 'rd-pager', sib[i - 1] ? go(sib[i - 1], true) : h('span', ''), sib[i + 1] ? go(sib[i + 1]) : to ? nextBtn(to) : h('span', ''));
    nav.setAttribute('aria-label', L('上一章和下一章', 'Previous and next chapter')); nav.setAttribute('translate', 'no');
    el.append(nav);
  }
  function turn(el) { // 刚显示出来的一章
    if (from && !from.getClientRects().length) shut();
    const id = el.id.slice(2), tab = !el.matches('.fm-panel') && doc.getElementById(el.getAttribute('aria-labelledby')), strip = tab?.parentElement;
    if (strip) strip.scrollLeft = tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2;
    follow($('h3', el), id);
  }

  // ── 文献：点一下弹出小卡片，不离开正在读的地方 ─────────────────────────────────────────
  let card = null, view = null, from = null, back = null;
  const sheet = () => matchMedia('(max-width: 720px), (max-height: 480px)').matches; // 很矮的窗口（手机横过来）里引用上下都放不下，也从底边升起
  const refs = new Map(); // 列表按章筛过以后，有的条目不在页面上，用第一次见到的那份
  function cite(a) {
    const id = a.dataset.ref, li = doc.getElementById(`ref-${id}`) || refs.get(id);
    if (!li) return false;
    if (!card?.isConnected) {
      card = h('div', 'rd-cite'); card.hidden = true; card.tabIndex = -1;
      card.setAttribute('role', 'dialog'); card.setAttribute('translate', 'no');
      view = h('i', 'rd-view'); view.setAttribute('aria-hidden', 'true');
      ($('main') || doc.body).append(view, card);
      card.addEventListener('keydown', (e) => { // 走出两头就回到那条引用
        if (e.key !== 'Tab') return;
        const f = $$('a, button', card), t = doc.activeElement;
        if (e.shiftKey ? t === card || t === f[0] : t === f.at(-1)) { e.preventDefault(); shut(true); }
      });
    }
    const body = h('div', 'rd-cite-b', ...[...li.childNodes].map((n) => n.cloneNode(true)));
    $$('[id]', body).forEach((n) => n.removeAttribute('id'));
    $$('.aim-ref-used, .rd-back', body).forEach((n) => n.remove()); // “用于 03、05”在文献表里才有用
    $$('.fs-ref-meta > span', body).filter((n) => $('a[data-open], a[data-tab]', n)).forEach((n) => n.remove());
    const x = h('button', 'rd-x'); x.type = 'button'; x.setAttribute('aria-label', L('关上', 'Close')); x.addEventListener('click', () => shut(true));
    const all = h('button', 'rd-to', L('在文献表里看', 'See it in the reference list'), ' ', arrow('down')); all.type = 'button'; all.addEventListener('click', () => toList(a));
    card.setAttribute('aria-label', L(`文献：${a.textContent}`, `Reference: ${a.textContent}`));
    card.replaceChildren(x, body, h('p', 'rd-cite-f', all));
    from?.removeAttribute('aria-expanded');
    from = a; a.setAttribute('aria-expanded', 'true');
    card.hidden = false; card.classList.toggle('is-sheet', sheet());
    where(); card.focus({ preventScroll: true });
    return true;
  }
  // 放在引用下面，放不下就放上面，左右不出窗口。全用量出来的矩形算，网站的界面缩放和正文字号都不用管（和 glossary/gloss.js 的卡片同一个办法）
  function where() {
    const s = card.style;
    s.left = s.top = s.maxHeight = '';
    if (card.classList.contains('is-sheet')) return;
    s.left = s.top = '0px';
    const v = view.getBoundingClientRect(), r = from.getClientRects()[0], c = card.getBoundingClientRect(), z = c.width / card.offsetWidth || 1, gap = 8;
    if (!r) { shut(); return; }
    const top = Math.max(v.top, $('.cr-header')?.getBoundingClientRect().bottom || 0, $('.chm-bar, .aim-bar')?.getBoundingClientRect().bottom || 0), below = v.bottom - r.bottom, above = r.top - top;
    const y = c.height + 2 * gap <= below || below >= above ? r.bottom + gap : r.top - gap - c.height, left = Math.max(v.left + gap, Math.min(r.left - 12 * z, v.right - gap - c.width));
    s.left = `${(left - c.left) / z}px`; s.top = `${(y - c.top) / z}px`;
  }
  function shut(focus) {
    if (!from) return;
    const a = from, had = card.contains(doc.activeElement);
    from = null; card.hidden = true; a.removeAttribute('aria-expanded');
    if ((focus || had) && a.isConnected) a.focus({ preventScroll: true });
  }
  /** 去文献表：走浏览器历史，按“后退”或者条目里的“回到正文”都回到这条引用。 */
  function toList(a) {
    shut();
    back = { a, url: location.href };
    history.pushState(null, '', location.href);
    pass = true; a.click(); pass = false; // 各栏目自己的 showRef：清掉筛选、滚过去、闪一下、地址写成 #ref-…
    setTimeout(() => {
      const li = doc.getElementById(`ref-${a.dataset.ref}`);
      if (!li) return;
      const b = h('button', 'button rd-back', arrow('up'), ' ', L('回到正文', 'Back to the text')); b.type = 'button'; b.setAttribute('translate', 'no');
      b.addEventListener('click', () => { if (back) history.back(); });
      $$('.rd-back').forEach((n) => n.remove()); li.append(b); settle(b);
    }, 0);
  }
  let pass = false;
  addEventListener('hashchange', (e) => {
    if (!back || location.href !== back.url || !/#ref-/.test(e.oldURL)) return;
    const { a } = back;
    back = null; $$('.rd-back').forEach((n) => n.remove());
    if (!a.isConnected) return;
    e.stopImmediatePropagation(); // 这一章还开着，阅读器不用重画
    requestAnimationFrame(() => { a.scrollIntoView({ behavior: 'instant', block: 'center' }); a.focus({ preventScroll: true }); });
  }, true);
  addEventListener('click', (e) => {
    const a = e.target.closest?.('main a[data-ref], main a[data-open], main a[data-tab]');
    if (!a || pass) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) { e.stopPropagation(); return; } // 要在新标签页里打开：交给浏览器
    if (!a.dataset.ref) { shut(); return; }
    if (from === a) { e.preventDefault(); e.stopPropagation(); shut(true); return; }
    if (cite(a)) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  doc.addEventListener('pointerdown', (e) => { if (from && !card.contains(e.target) && e.target.closest?.('a[data-ref]') !== from) shut(); }, true);
  doc.addEventListener('keydown', (e) => { if (e.key === 'Escape' && from) { e.preventDefault(); shut(true); } });
  addEventListener('resize', () => { if (from) { card.classList.toggle('is-sheet', sheet()); where(); } });

  // 点“全部演示”里的一个：阅读器先换章，再对准演示。从搜索进来的 #demo-… 就在开着的这一章里时，页面是脚本画的，浏览器自己找不到，也在这里对准（在别的章里由 shared-nav.js 点开）；存下来的 #chm-quiz 这类地址也一样
  const toDemo = (id) => { const el = doc.getElementById(id); if (el) jump(el, true); };
  doc.addEventListener('click', (e) => { const a = e.target.closest?.('a[data-open][data-demo]'); if (a) setTimeout(toDemo, 90, `demo-${a.dataset.demo}`); });
  for (const t of ['load', 'hashchange']) addEventListener(t, () => { if ((t === 'load' ? /^#(?:demo|chm)-/ : /^#demo-/).test(location.hash)) setTimeout(toDemo, 60, location.hash.slice(1)); });

  // ── 跟着页面补 ───────────────────────────────────────────────────────────────
  function scan(root) {
    if (root.nodeType !== 1) { root = root.parentElement; if (root) typeset(root); return; }
    const each = (sel, f) => { if (root.matches(sel)) f(root); else $$(sel, root).forEach(f); };
    each('li[id^="ref-"]', (li) => { if (!refs.has(li.id.slice(4))) refs.set(li.id.slice(4), li); });
    each('.chm-topic, .aim-topic', chapter);
    each('.fs-demo', demo);
    const inner = root.closest('.fs-demo');
    if (inner && inner !== root && !$('.fs-reset', inner)) demo(inner); // 演示重画了自己的按钮（核磁的自旋体系）
    each(PANEL, panel);
    each('.chm-q', (q) => { named(q); solved(q); });
    typeset(root);
  }
  const main = $('main') || doc.body;
  const mo = new MutationObserver((ms) => {
    const fresh = new Set();
    for (const m of ms) {
      if (m.type === 'attributes') { if (!m.target.hidden && m.target.matches(PANEL)) turn(m.target); continue; }
      for (const n of m.addedNodes) fresh.add(n);
    }
    for (const n of fresh) if (n.isConnected) scan(n);
    mo.takeRecords(); // 自己补的不用再看
  });
  mo.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  scan(main);
  // 其余带标签说明的页面（核磁、量子、基础科学）：阅读器画完以后收起来
  doc.addEventListener('DOMContentLoaded', () => { const l = $('.fs-hero .fs-legend'); if (l?.children.length && !l.closest('details')) fold(l); });
  if (en) doc.addEventListener('chemhub:i18n', () => typeset(main));
  window.MOLASTRIA_READER = { minutes, reset, demos, book: (b) => { book = b; $$('.chm-q').forEach((q) => { named(q); solved(q); }); }, script, plain, table };
})();
