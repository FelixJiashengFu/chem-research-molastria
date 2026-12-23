/* 计算诊所的全部内容：七十多条报错和症状，中英两版。逻辑在 clinic-core.js，画页面的是 clinic.js，tools/clinic-test.mjs 查完整性。
   每条的字段：
     id        地址里用的名字，#c-<id>。别的页面会链过来，定了就不要改
     g         哪一组（GROUPS）；pick: 1 表示放进“挑一个症状”的短清单
     programs  和哪些程序有关（PROGRAMS 的代号）
     title     人会怎么说这件事；keys 是搜索用的别的说法，不显示
     patterns  [程序, 级别, 字面串, 正则, 选项]，写法见 clinic-core.js 的 collect()；程序写 '' 的是谁都会印的话。没有 patterns 的是“没有报错的症状”
     what      两句大白话；causes 可能的原因，常见的在前
     fixes     从最稳妥的排到最猛的：{ t: 做什么, code: 一段，或者按程序分的写法（'*' 是其余程序通用的）, only: 只管哪些程序, last: 1 表示最后才用 }
     ok 怎样算修好了；avoid 不要怎么做；then 这一条常常引出哪几条（排序时起因在前）
     links     站内讲得更细的地方（地址从站点根写起）；docs 核对过的页面（DOCS 的代号）
   generic: 1 的是“程序报错退出”这种笼统的话，有更具体的线索时不显示。
   文字里写 [[条目]] 就是指向另一条，页面上变成链接。代码里的注释一律用英文（两种语言的页面共用一份）。
   写法和说法在 CHECKED 那天对照过 docs 里的页面，对不上的没有写进来。报错的原文：开源程序对照源码；
   ORCA、Gaussian、VASP、Q-Chem 不开源，对照手册，手册没写的对照公开仓库里真实的失败输出（GoodVibes、ARC、custodian、cclib）。
   加一条：写在同组里，在 tools/clinic-test.mjs 的 SAY 里给每条规则补一段照真实格式写的摘录。 */
(function (root) {
  'use strict';

  const CHECKED = '2026-12-22';

  const PROGRAMS = {
    orca: 'ORCA', gaussian: 'Gaussian', pyscf: 'PySCF', xtb: 'xTB', crest: 'CREST', psi4: 'Psi4', nwchem: 'NWChem', qchem: 'Q-Chem',
    vasp: 'VASP', qe: 'Quantum ESPRESSO', cp2k: 'CP2K', gromacs: 'GROMACS', lammps: 'LAMMPS', openmm: 'OpenMM',
    mace: 'MACE', fairchem: 'UMA (fairchem)', slurm: 'Slurm', pbs: 'PBS', shell: 'Shell'
  };

  // 按“哪里出了问题”分组：[代号, 中文, English]
  const GROUPS = [
    ['scf', '自洽场（SCF）和电子态', 'The SCF and the electronic state'],
    ['geom', '结构优化', 'Geometry optimisation'],
    ['freq', '虚频和过渡态', 'Imaginary frequencies and transition states'],
    ['numbers', '算完了，数不对', 'It finished, but the number is wrong'],
    ['md', '分子动力学', 'Molecular dynamics'],
    ['machine', '内存、时间、磁盘和队列', 'Memory, time, disk and queues'],
    ['input', '程序不认输入', 'The program rejects the input'],
    ['mlp', '机器学习势', 'Machine-learned potentials']
  ];

  const ORCA = 'https://www.faccts.de/docs/orca/6.1/manual/contents/', LIB = 'https://sites.google.com/site/orcainputlibrary/', G16 = 'https://gaussian.com/', PSI = 'https://psicode.org/psi4manual/master/';
  const VASP = 'https://vasp.at/wiki/index.php/', CP2K = 'https://manual.cp2k.org/trunk/', GMX = 'https://manual.gromacs.org/current/', LMP = 'https://docs.lammps.org/', XTB = 'https://xtb-docs.readthedocs.io/en/latest/', GH = 'https://github.com/';
  // 核对过的页面：代号 → [程序, 页面名, 地址]。页面名照原文，不翻译
  const DOCS = {
    'orca-trouble': ['orca', 'ORCA 6.1 Manual · Troubleshooting', `${ORCA}quickstartguide/troubleshooting.html`],
    'orca-input': ['orca', 'ORCA 6.1 Manual · General Structure of the Input File', `${ORCA}essentialelements/input.html`],
    'orca-recommend': ['orca', 'ORCA 6.1 Manual · General Recommendations', `${ORCA}quickstartguide/recommendations.html`],
    'orca-scf': ['orca', 'ORCA 6.1 Manual · Self-Consistent-Field', `${ORCA}essentialelements/scf.html`],
    'orca-guess': ['orca', 'ORCA 6.1 Manual · Initial Guess', `${ORCA}essentialelements/initialguess.html`],
    'orca-stab': ['orca', 'ORCA 6.1 Manual · SCF Stability Analysis', `${ORCA}essentialelements/stabilityanalysis.html`],
    'orca-basis': ['orca', 'ORCA 6.1 Manual · Basis Sets', `${ORCA}essentialelements/basisset.html`],
    'orca-grid': ['orca', 'ORCA 6.1 Manual · Numerical Integration', `${ORCA}essentialelements/numericalintegration.html`],
    'orca-coords': ['orca', 'ORCA 6.1 Manual · Input of Coordinates', `${ORCA}essentialelements/coordinates.html`],
    'orca-parallel': ['orca', 'ORCA 6.1 Manual · Parallel and Multi-Process Runs', `${ORCA}essentialelements/parallel.html`],
    'orca-solv': ['orca', 'ORCA 6.1 Manual · Implicit Solvation', `${ORCA}essentialelements/solvationmodels.html`],
    'orca-cp': ['orca', 'ORCA 6.1 Manual · Counterpoise Corrections', `${ORCA}essentialelements/counterpoise.html`],
    'orca-opt': ['orca', 'ORCA 6.1 Manual · Geometry Optimizations', `${ORCA}structurereactivity/optimizations.html`],
    'orca-ts': ['orca', 'ORCA 6.1 Manual · Transition State Searches', `${ORCA}structurereactivity/optimizations_TS.html`],
    'orca-neb': ['orca', 'ORCA 6.1 Manual · Nudged Elastic Band', `${ORCA}structurereactivity/neb.html`],
    'orca-irc': ['orca', 'ORCA 6.1 Manual · Intrinsic Reaction Coordinate', `${ORCA}structurereactivity/irc.html`],
    'orca-freq': ['orca', 'ORCA 6.1 Manual · Vibrational Frequencies', `${ORCA}structurereactivity/frequencies.html`],
    'orca-bs': ['orca', 'ORCA 6.1 Manual · Broken-Symmetry Wavefunctions', `${ORCA}spectroscopyproperties/magnx.html`],
    'orca-delta': ['orca', 'ORCA 6.1 Manual · DeltaSCF', `${ORCA}spectroscopyproperties/deltascf.html`],
    'orca-disp': ['orca', 'ORCA 6.1 Manual · Dispersion Corrections', `${ORCA}modelchemistries/dispersioncorrections.html`],
    'orca-dft': ['orca', 'ORCA 6.1 Manual · Density Functional Theory', `${ORCA}modelchemistries/DensityFunctionalTheory.html`],
    'orca-td': ['orca', 'ORCA 6.1 Manual · Excited States via TD-DFT', `${ORCA}spectroscopyproperties/tddft.html`],
    'orca-vib': ['orca', 'ORCA 6.1 Manual · Vibrational Spectroscopy (animating modes)', `${ORCA}spectroscopyproperties/vibrations.html`],
    'orca-mdci': ['orca', 'ORCA 6.1 Manual · Coupled Cluster (MDCI)', `${ORCA}modelchemistries/mdci.html`],
    'orcalib-scf': ['orca', 'ORCA Input Library · SCF Convergence Issues', `${LIB}scf-convergence-issues`],
    'orcalib-errors': ['orca', 'ORCA Input Library · Common Errors and Problems', `${LIB}orca-common-errors-and-problems`],
    'orcalib-geom': ['orca', 'ORCA Input Library · Geometry optimizations', `${LIB}geometry-optimizations`],
    'gau-scf': ['gaussian', 'Gaussian 16 · SCF', `${G16}scf/`],
    'gau-opt': ['gaussian', 'Gaussian 16 · Opt', `${G16}opt/`],
    'gau-geom': ['gaussian', 'Gaussian 16 · Geom', `${G16}geom/`],
    'gau-guess': ['gaussian', 'Gaussian 16 · Guess', `${G16}guess/`],
    'gau-stable': ['gaussian', 'Gaussian 16 · Stable', `${G16}stable/`],
    'gau-integral': ['gaussian', 'Gaussian 16 · Integral', `${G16}integral/`],
    'gau-dft': ['gaussian', 'Gaussian 16 · DFT Methods', `${G16}dft/`],
    'gau-td': ['gaussian', 'Gaussian 16 · TD', `${G16}td/`],
    'gau-scrf': ['gaussian', 'Gaussian 16 · SCRF', `${G16}scrf/`],
    'gau-irc': ['gaussian', 'Gaussian 16 · IRC', `${G16}irc/`],
    'gau-cp': ['gaussian', 'Gaussian 16 · Counterpoise', `${G16}counterpoise/`],
    'gau-cc': ['gaussian', 'Gaussian 16 · CCD and CCSD', `${G16}cc/`],
    'gau-gen': ['gaussian', 'Gaussian 16 · Gen, GenECP', `${G16}gen/`],
    'gau-basis': ['gaussian', 'Gaussian 16 · Basis Sets', `${G16}basissets/`],
    'gau-molspec': ['gaussian', 'Gaussian 16 · Molecule Specification', `${G16}molspec/`],
    'gau-running': ['gaussian', 'Gaussian 16 · Running Gaussian', `${G16}running/`],
    'gau-link0': ['gaussian', 'Gaussian 16 · Link 0 Commands', `${G16}link0/`],
    'gau-restart': ['gaussian', 'Gaussian 16 FAQ · Restarting jobs', `${G16}faq2/`],
    'gau-freqfaq': ['gaussian', 'Gaussian 16 FAQ · Opt and Freq disagree', `${G16}faq3/`],
    'gau-iop1': ['gaussian', 'Gaussian 16 IOps · Overlay 1', `${G16}overlay1/`],
    'pyscf-scf': ['pyscf', 'PySCF · Self-consistent field', 'https://pyscf.org/user/scf.html'],
    'pyscf-gto': ['pyscf', 'PySCF · Molecular structure', 'https://pyscf.org/user/gto.html'],
    'pyscf-dft': ['pyscf', 'PySCF · Density functional theory', 'https://pyscf.org/user/dft.html'],
    'pyscf-geom': ['pyscf', 'PySCF · Geometry optimization', 'https://pyscf.org/user/geomopt.html'],
    'pyscf-thermo': ['pyscf', 'PySCF example · Thermochemistry from the Hessian', `${GH}pyscf/pyscf/blob/master/examples/hessian/10-thermochemistry.py`],
    'pyscf-hf': ['pyscf', 'PySCF source · scf/hf.py', `${GH}pyscf/pyscf/blob/master/pyscf/scf/hf.py`],
    'pyscf-mole': ['pyscf', 'PySCF source · gto/mole.py', `${GH}pyscf/pyscf/blob/master/pyscf/gto/mole.py`],
    'xtb-setup': ['xtb', 'xTB docs · Setup and Installation', `${XTB}setup.html`],
    'xtb-sp': ['xtb', 'xTB docs · Singlepoint Calculations', `${XTB}sp.html`],
    'xtb-opt': ['xtb', 'xTB docs · Geometry Optimization', `${XTB}optimization.html`],
    'xtb-hess': ['xtb', 'xTB docs · Hessian', `${XTB}hessian.html`],
    'xtb-src': ['xtb', 'xTB source · scf_module.F90', `${GH}grimme-lab/xtb/blob/main/src/scf_module.F90`],
    'xtb-gfn': ['xtb', 'xTB source · xtb/gfn2.f90 (elements covered)', `${GH}grimme-lab/xtb/blob/main/src/xtb/gfn2.f90`],
    'crest-src': ['crest', 'CREST source · setuptest.f90', `${GH}crest-lab/crest/blob/master/src/algos/setuptest.f90`],
    'crest-kw': ['crest', 'CREST docs · Keywords', 'https://crest-lab.github.io/crest-docs/page/documentation/keywords.html'],
    'psi4-scf': ['psi4', 'Psi4 manual · Hartree–Fock and convergence', `${PSI}scf.html`],
    'psi4-opt': ['psi4', 'Psi4 manual · Geometry optimization', `${PSI}optking.html`],
    'psi4-input': ['psi4', 'Psi4 manual · Psithon input and memory', `${PSI}psithoninput.html`],
    'psi4-basis': ['psi4', 'Psi4 manual · Basis sets', `${PSI}basissets.html`],
    'psi4-nbody': ['psi4', 'Psi4 manual · Basis set superposition corrections', `${PSI}nbody.html`],
    'psi4-disp': ['psi4', 'Psi4 manual · Dispersion corrections', `${PSI}dftd3.html`],
    'psi4-exc': ['psi4', 'Psi4 source · exceptions.py', `${GH}psi4/psi4/blob/master/psi4/driver/p4util/exceptions.py`],
    'nw-dft': ['nwchem', 'NWChem · DFT', 'https://nwchemgit.github.io/Density-Functional-Theory-for-Molecules.html'],
    'nw-geom': ['nwchem', 'NWChem · Geometry Optimization', 'https://nwchemgit.github.io/Geometry-Optimization.html'],
    'nw-faq': ['nwchem', 'NWChem · FAQ', 'https://nwchemgit.github.io/FAQ.html'],
    'nw-start': ['nwchem', 'NWChem · Getting started', 'https://nwchemgit.github.io/Getting-Started.html'],
    'qc-scf': ['qchem', 'Q-Chem manual · Geometric direct minimization', 'https://manual.q-chem.com/latest/sect_gdm.html'],
    'qc-molecule': ['qchem', 'Q-Chem manual · Specifying the molecule', 'https://manual.q-chem.com/latest/sect_molinput_coords.html'],
    'qc-rem': ['qchem', 'Q-Chem manual · The $rem section', 'https://manual.q-chem.com/latest/Ch3.S4.SS1.html'],
    'qc-scfopt': ['qchem', 'Q-Chem manual · Basic SCF convergence control', 'https://manual.q-chem.com/latest/Ch4.S5.SS2.html'],
    'qc-opt': ['qchem', 'Q-Chem manual · Optimize job control', 'https://manual.q-chem.com/latest/topic_ts_Job-Control-Optimize.html'],
    'qc-mem': ['qchem', 'Q-Chem manual · Memory ($rem variables)', 'https://manual.q-chem.com/latest/Ch6.S4.SS2.html'],
    'qc-ecp': ['qchem', 'Q-Chem manual · Built-in ECPs', 'https://manual.q-chem.com/latest/Ch8.S10.SS3.html'],
    'vasp-scf': ['vasp', 'VASP Wiki · Troubleshooting electronic convergence', `${VASP}Troubleshooting_electronic_convergence`],
    'vasp-nelm': ['vasp', 'VASP Wiki · NELM', `${VASP}NELM`],
    'vasp-algo': ['vasp', 'VASP Wiki · ALGO', `${VASP}ALGO`],
    'vasp-amix': ['vasp', 'VASP Wiki · AMIX', `${VASP}AMIX`],
    'vasp-nbands': ['vasp', 'VASP Wiki · NBANDS', `${VASP}NBANDS`],
    'vasp-nelect': ['vasp', 'VASP Wiki · NELECT', `${VASP}NELECT`],
    'vasp-opt': ['vasp', 'VASP Wiki · Structure optimization', `${VASP}Structure_optimization`],
    'vasp-potim': ['vasp', 'VASP Wiki · POTIM', `${VASP}POTIM`],
    'vasp-symprec': ['vasp', 'VASP Wiki · SYMPREC', `${VASP}SYMPREC`],
    'vasp-isym': ['vasp', 'VASP Wiki · ISYM', `${VASP}ISYM`],
    'vasp-ediff': ['vasp', 'VASP Wiki · EDIFF', `${VASP}EDIFF`],
    'vasp-ivdw': ['vasp', 'VASP Wiki · IVDW', `${VASP}IVDW`],
    'vasp-hybrid': ['vasp', 'VASP Wiki · List of hybrid functionals', `${VASP}List_of_hybrid_functionals`],
    'vasp-memory': ['vasp', 'VASP Wiki · Not enough memory', `${VASP}Not_enough_memory`],
    'vasp-lreal': ['vasp', 'VASP Wiki · LREAL', `${VASP}LREAL`],
    'vasp-ncore': ['vasp', 'VASP Wiki · NCORE', `${VASP}NCORE`],
    'vasp-imag': ['vasp', 'VASP Wiki · How to handle imaginary phonon modes', `${VASP}How_to_handle_imaginary_phonon_modes`],
    'vasp-schottky': ['vasp', 'VASP Wiki · Calculating the Schottky barrier', `${VASP}Calculating_the_Schottky_barrier`],
    'vasp-md': ['vasp', 'VASP Wiki · Molecular-dynamics calculations', `${VASP}Molecular-dynamics_calculations`],
    'vasp-faq': ['vasp', 'VASP Wiki · FAQ', `${VASP}FAQ`],
    'vasp-custodian': ['vasp', 'custodian source · VASP error messages', `${GH}materialsproject/custodian/blob/master/src/custodian/vasp/handlers.py`],
    'qe-trouble': ['qe', 'PWscf User’s Guide · Troubleshooting', 'https://www.quantum-espresso.org/Doc/pw_user_guide/node21.html'],
    'qe-input': ['qe', 'Quantum ESPRESSO · INPUT_PW', 'https://www.quantum-espresso.org/Doc/INPUT_PW.html'],
    'qe-pseudo': ['qe', 'Quantum ESPRESSO source · read_pseudo.f90', `${GH}QEF/q-e/blob/develop/Modules/read_pseudo.f90`],
    'cp2k-trouble': ['cp2k', 'CP2K manual · Troubleshooting', `${CP2K}getting-started/troubleshooting.html`],
    'cp2k-scf': ['cp2k', 'CP2K manual · How to make a SCF run converge', `${CP2K}methods/dft/convergence.html`],
    'cp2k-geo': ['cp2k', 'CP2K manual · Geometry and cell optimization', `${CP2K}methods/optimization/geometry_and_cell_opt.html`],
    'cp2k-md': ['cp2k', 'CP2K manual · MOTION / MD', `${CP2K}CP2K_INPUT/MOTION/MD.html`],
    'cp2k-parse': ['cp2k', 'CP2K source · input_parsing.F', `${GH}cp2k/cp2k/blob/master/src/input/input_parsing.F`],
    'cp2k-kind': ['cp2k', 'CP2K manual · KIND', `${CP2K}CP2K_INPUT/FORCE_EVAL/SUBSYS/KIND.html`],
    'cp2k-restart': ['cp2k', 'CP2K manual · EXT_RESTART', `${CP2K}CP2K_INPUT/EXT_RESTART.html`],
    'gmx-errors': ['gromacs', 'GROMACS · Common errors', `${GMX}user-guide/run-time-errors.html`],
    'gmx-terms': ['gromacs', 'GROMACS · Terminology (blowing up, thermostats)', `${GMX}user-guide/terminology.html`],
    'gmx-mdp': ['gromacs', 'GROMACS · mdp options', `${GMX}user-guide/mdp-options.html`],
    'gmx-perf': ['gromacs', 'GROMACS · Getting good performance from mdrun', `${GMX}user-guide/mdrun-performance.html`],
    'gmx-genion': ['gromacs', 'GROMACS · gmx genion', `${GMX}onlinehelp/gmx-genion.html`],
    'gmx-mdrun': ['gromacs', 'GROMACS · gmx mdrun', `${GMX}onlinehelp/gmx-mdrun.html`],
    'lmp-details': ['lammps', 'LAMMPS · Errors and warnings details', `${LMP}Errors_details.html`],
    'lmp-nh': ['lammps', 'LAMMPS · fix nvt, npt', `${LMP}fix_nh.html`],
    'lmp-limit': ['lammps', 'LAMMPS · fix nve/limit', `${LMP}fix_nve_limit.html`],
    'lmp-restart': ['lammps', 'LAMMPS · restart', `${LMP}restart.html`],
    'lmp-build': ['lammps', 'LAMMPS · Including and excluding packages', `${LMP}Build_package.html`],
    'omm-faq': ['openmm', 'OpenMM · Frequently Asked Questions', `${GH}openmm/openmm/wiki/Frequently-Asked-Questions`],
    'omm-platform': ['openmm', 'OpenMM source · Platform.cpp', `${GH}openmm/openmm/blob/master/olla/src/Platform.cpp`],
    'omm-run': ['openmm', 'OpenMM User Guide · Running simulations', 'https://docs.openmm.org/latest/userguide/application/02_running_sims.html'],
    'omm-modeller': ['openmm', 'OpenMM User Guide · Model building and editing', 'https://docs.openmm.org/latest/userguide/application/03_model_building_editing.html'],
    'omm-install': ['openmm', 'OpenMM User Guide · Installing OpenMM', 'https://docs.openmm.org/latest/userguide/application/01_getting_started.html'],
    'omm-gaff': ['openmm', 'openmmforcefields · README', `${GH}openmm/openmmforcefields#readme`],
    'mace-readme': ['mace', 'MACE · README', `${GH}ACEsuit/mace#readme`],
    'mace-setup': ['mace', 'MACE source · setup.cfg', `${GH}ACEsuit/mace/blob/main/setup.cfg`],
    'mace-table': ['mace', 'MACE source · tools/utils.py', `${GH}ACEsuit/mace/blob/main/mace/tools/utils.py`],
    'mace-calc': ['mace', 'MACE source · calculators/mace.py', `${GH}ACEsuit/mace/blob/main/mace/calculators/mace.py`],
    'mace-found': ['mace', 'MACE docs · Foundation models', 'https://mace-docs.readthedocs.io/en/latest/guide/foundation_models.html'],
    'fair-uma': ['fairchem', 'fairchem docs · UMA', `${GH}facebookresearch/fairchem/blob/main/docs/core/uma.md`],
    'fair-readme': ['fairchem', 'fairchem · README', `${GH}facebookresearch/fairchem#readme`],
    'fair-setup': ['fairchem', 'fairchem source · pyproject.toml', `${GH}facebookresearch/fairchem/blob/main/packages/fairchem-core/pyproject.toml`],
    'fair-calc': ['fairchem', 'fairchem docs · ASE calculator and inference settings', `${GH}facebookresearch/fairchem/blob/main/docs/core/common_tasks/ase_calculator.md`],
    'fair-src': ['fairchem', 'fairchem source · inference.py', `${GH}facebookresearch/fairchem/blob/main/packages/fairchem-core/src/fairchem/core/units/mlip_unit/api/inference.py`],
    'torch-cuda': ['', 'PyTorch docs · CUDA semantics', `${GH}pytorch/pytorch/blob/main/docs/source/notes/cuda.md`],
    'torch-load': ['', 'PyTorch docs · Serialization semantics', `${GH}pytorch/pytorch/blob/main/docs/source/notes/serialization.md`],
    'torch-install': ['', 'PyTorch · Install locally', 'https://pytorch.org/get-started/locally/'],
    'pip-check': ['', 'pip · pip check', 'https://pip.pypa.io/en/stable/cli/pip_check/'],
    'py-exc': ['', 'Python docs · Built-in exceptions', 'https://docs.python.org/3/library/exceptions.html'],
    'py-lexer': ['', 'CPython source · lexer.c', `${GH}python/cpython/blob/main/Parser/lexer/lexer.c`],
    'hf-gated': ['fairchem', 'huggingface_hub source · errors.py', `${GH}huggingface/huggingface_hub/blob/main/src/huggingface_hub/errors.py`],
    'hf-cli': ['fairchem', 'huggingface_hub · Command Line Interface', 'https://huggingface.co/docs/huggingface_hub/main/en/guides/cli'],
    'slurm-sbatch': ['slurm', 'Slurm · sbatch', 'https://slurm.schedmd.com/sbatch.html'],
    'slurm-states': ['slurm', 'Slurm · Job state codes', 'https://slurm.schedmd.com/job_state_codes.html'],
    'slurm-sacct': ['slurm', 'Slurm · sacct', 'https://slurm.schedmd.com/sacct.html'],
    'slurm-src': ['slurm', 'Slurm source · task_cgroup_memory.c', `${GH}SchedMD/slurm/blob/master/src/plugins/task/cgroup/task_cgroup_memory.c`],
    'slurm-src-time': ['slurm', 'Slurm source · slurmstepd/req.c', `${GH}SchedMD/slurm/blob/master/src/slurmd/slurmstepd/req.c`],
    'slurm-src-dos': ['slurm', 'Slurm source · sbatch.c', `${GH}SchedMD/slurm/blob/master/src/sbatch/sbatch.c`],
    'slurm-sinfo': ['slurm', 'Slurm · sinfo', 'https://slurm.schedmd.com/sinfo.html'],
    'pbs-src': ['pbs', 'OpenPBS source · mom_main.c', `${GH}openpbs/openpbs/blob/master/src/resmom/mom_main.c`],
    'pbs-guide': ['pbs', 'OpenPBS manual · qsub', `${GH}openpbs/openpbs/blob/master/doc/man1/qsub.1B`],
    'bash-exit': ['shell', 'Bash manual · Exit Status', 'https://www.gnu.org/software/bash/manual/html_node/Exit-Status.html'],
    'bash-search': ['shell', 'Bash manual · Command Search and Execution', 'https://www.gnu.org/software/bash/manual/html_node/Command-Search-and-Execution.html'],
    'ldso': ['shell', 'Linux man pages · ld.so', 'https://man7.org/linux/man-pages/man8/ld.so.8.html'],
    'ompi': ['shell', 'Open MPI · Scheduling processes across hosts', 'https://docs.open-mpi.org/en/main/launching-apps/scheduling.html'],
    'ompi-src': ['shell', 'PRRTE source · mapping error messages', `${GH}openpmix/prrte/blob/master/src/mca/rmaps/base/help-prte-rmaps-base.txt`]
  };

  const ENTRIES = [
    // ── 自洽场和电子态 ─────────────────────────────────────────────────────
    {
      id: 'scf-not-converged', g: 'scf', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'xtb', 'psi4', 'nwchem', 'qchem', 'vasp', 'qe', 'cp2k'],
      title: ['SCF 没有收敛', 'The SCF did not converge'],
      keys: ['自洽场不收敛 自洽迭代失败 收敛不了 电子步不收敛', 'scf not converged convergence failure self-consistent field does not converge electronic steps max cycles'],
      patterns: [
        ['orca', 3, 'SCF NOT CONVERGED AFTER', /SCF NOT CONVERGED AFTER\s+\d+\s+CYCLES/, { ok: 'SCF CONVERGED AFTER' }],
        ['orca', 3, 'This wavefunction IS NOT', /This wavefunction IS NOT (?:FULLY )?CONVERGED!/, { unless: 'iterations have NOT converged' }],
        ['orca', 3, 'unfortunately, the SCF has not converged', /ORCA_\w*SCF\): unfortunately, the SCF has not converged/],
        ['orca', 2, 'not fully converged!)', /FINAL SINGLE POINT ENERGY\s+-?\d+\.\d+\s+\((?:SCF|Wavefunction) not fully converged!\)/, { unless: 'iterations have NOT converged' }],
        ['gaussian', 3, 'Convergence criterion not met', />>>>>>>>>> Convergence criterion not met\./, { ok: ['Quadratic Convergence SCF Method', 'Normal termination of Gaussian'] }],
        ['gaussian', 3, 'Convergence failure', /^ ?Convergence failure(?: -- run terminated)?\./],
        ['gaussian', 3, 'Inaccurate quadrature in CalDSu', /Inaccurate quadrature in CalDSu/],
        ['pyscf', 2, 'SCF not converged.', /^\s*SCF not converged\.\s*$/, { ok: 'converged SCF energy =' }],
        ['xtb', 3, 'Self consistent charge iterator did not converge', /Self consistent charge iterator did not converge/],
        ['xtb', 3, 'SCF not converged, aborting', /SCF not converged, aborting/],
        ['psi4', 3, 'Could not converge SCF', /Could not converge SCF (?:DF pre)?iterations in \d+ iterations/],
        ['nwchem', 3, 'Calculation failed to converge', /^\s*Calculation failed to converge\s*$/],
        ['qchem', 3, 'SCF failed to converge', /SCF failed to converge/],
        ['vasp', 2, 'The electronic self-consistency was not achieved', /electronic self-consistency was not achieved in/, { ok: 'aborting loop because EDIFF is reached' }],
        ['qe', 3, 'convergence NOT achieved after', /convergence NOT achieved after\s+\d+ iterations/],
        ['cp2k', 3, 'SCF run NOT converged', /SCF run NOT converged/, { ok: 'SCF run converged in' }]
      ],
      then: ['opt-step-limit', 'time-limit', 'imaginary-small', 'freq-not-stationary'],
      what: ['程序反复修正电子密度，直到前后两轮几乎一样；这次轮数用完了，密度还没稳住。这时的能量不是答案，用它算的力、频率和性质也都不能用。', 'The program keeps correcting the electron density until two rounds agree. This time it ran out of rounds first, so the energy is not an answer, and forces, frequencies and properties built on it cannot be used.'],
      causes: [
        ['结构不合理：原子靠得太近、键太长，或者把 Å 和 Bohr 弄混了。', 'The structure is unreasonable: atoms too close, bonds too long, or Å and Bohr mixed up.'],
        ['电荷或多重度写错了。', 'The charge or the multiplicity is wrong.'],
        ['占据轨道和空轨道的能量挨得很近：过渡金属、自由基、拉长的键、金属。', 'Occupied and empty orbitals lie close in energy: transition metals, radicals, stretched bonds, metals.'],
        ['其实快到了，只是轮数不够。', 'It was nearly there and simply ran out of rounds.']
      ],
      fixes: [
        { t: ['先看一眼结构，再数一遍电子：键长像不像话，电荷和多重度对不对。这两样错了，后面的办法都救不回来；改对了，往往就不用动别的。', 'Look at the structure, then count the electrons. Are the bond lengths sensible, and are the charge and multiplicity right? If either is wrong nothing below will help; once it is right, nothing else may be needed.'] },
        { t: ['看最后十来轮的能量。如果一直在往下走，就从上次的轨道接着算，多给些轮数。', 'Look at the energy in the last ten rounds. If it was still going steadily down, continue from the last orbitals with more rounds.'], only: ['orca', 'gaussian', 'pyscf', 'psi4', 'xtb', 'nwchem', 'qchem', 'qe', 'cp2k'], code: {
          orca: '# copy job.gbw to first.gbw, then:\n! MORead\n%moinp "first.gbw"\n%scf MaxIter 500 end', gaussian: '%Chk=job.chk\n# B3LYP/6-31G(d) Guess=Read SCF=(MaxCycle=200)', pyscf: "mf.chkfile = 'last.chk'\nmf.init_guess = 'chkfile'\nmf.max_cycle = 200\nmf.kernel()",
          psi4: 'set maxiter 300', xtb: 'xtb mol.xyz --iterations 500', nwchem: 'dft\n  iterations 100\nend', qchem: 'MAX_SCF_CYCLES   200', qe: '&ELECTRONS\n  electron_maxstep = 300\n/', cp2k: '&SCF\n  SCF_GUESS RESTART\n  MAX_SCF 20\n  &OUTER_SCF\n    MAX_SCF 16\n  &END OUTER_SCF\n&END SCF' } },
        { t: ['VASP 官方的说法：40 步还没收敛，加大 NELM 多半没用。直接换算法。', 'The VASP wiki is clear: if 40 steps were not enough, raising NELM will probably not help. Change the algorithm instead.'], only: ['vasp'], code: { vasp: 'ALGO = All      ! when ALGO = Normal fails, and for magnetic systems' } },
        { t: ['换一个更稳的收敛办法。每一轮会慢些，但更可靠。', 'Switch to a sturdier converger. Each round is slower, but more reliable.'], only: ['orca', 'gaussian', 'pyscf', 'psi4', 'xtb', 'nwchem', 'qchem', 'qe', 'cp2k'], code: {
          orca: '! SlowConv     # more damping in the first rounds\n! TRAH         # or: the second-order converger', gaussian: '# B3LYP/6-31G(d) SCF=XQC', pyscf: 'mf = mf.newton()   # second-order SCF\nmf.kernel()', psi4: 'set damping_percentage 20\nset soscf true',
          xtb: 'xtb mol.xyz --etemp 1000   # then lower it again', nwchem: 'dft\n  convergence damp 70\n  convergence lshift 0.5\nend', qchem: 'SCF_ALGORITHM   DIIS_GDM', qe: "&ELECTRONS\n  mixing_beta = 0.3\n  mixing_mode = 'local-TF'   ! slabs and long cells\n/", cp2k: '&OT\n  MINIMIZER CG\n  PRECONDITIONER FULL_ALL\n&END OT' } },
        { t: ['先用便宜的方法（小基组、GGA 泛函）算到收敛，再把那套轨道读进来当起点。', 'Converge a cheap version first (small basis, GGA functional), then read those orbitals as the starting point.'], code: {
          orca: '# job 1:\n! BP86 def2-SVP\n# job 2:\n! B3LYP def2-TZVP MORead\n%moinp "cheap.gbw"', gaussian: '%OldChk=cheap.chk\n%Chk=big.chk\n# B3LYP/6-311+G(d,p) Guess=Read Geom=AllCheck', pyscf: "dm = scf.hf.from_chk(mol, 'cheap.chk')   # another basis is fine\nmf.kernel(dm)", psi4: 'set basis_guess 3-21G',
          vasp: '! run with a lower ENCUT first and keep its WAVECAR\nISTART = 1', cp2k: 'WFN_RESTART_FILE_NAME cheap-RESTART.wfn\n&SCF\n  SCF_GUESS RESTART\n&END SCF' } },
        { t: ['还不行，就给电子加一点展宽。收敛以后把展宽调小，用那套轨道再算一遍，看能量还变不变。', 'If all that fails, smear the electrons a little. Once converged, make the smearing smaller, recompute from those orbitals and see whether the energy still moves.'], last: 1, only: ['orca', 'gaussian', 'pyscf', 'vasp', 'qe', 'cp2k'], code: {
          orca: '%scf SmearTemp 5000 end', gaussian: '# B3LYP/6-31G(d) SCF=Fermi', pyscf: "mf = mf.smearing(sigma=0.01, method='fermi')", vasp: 'ISMEAR = 1      ! metals; use 0 for insulators\nSIGMA  = 0.1', qe: "&SYSTEM\n  occupations = 'smearing'\n  smearing = 'cold'\n  degauss = 0.01\n/", cp2k: 'ADDED_MOS 20\n&SMEAR ON\n  METHOD FERMI_DIRAC\n  ELECTRONIC_TEMPERATURE 300\n&END SMEAR' } }
      ],
      ok: ['输出里出现收敛的那句话（ORCA 是“SCF CONVERGED AFTER”，Gaussian 是“SCF Done”上面没有“Convergence criterion not met”）；换一个初猜再算，能量也一样。', 'The normal message appears (“SCF CONVERGED AFTER” in ORCA; in Gaussian, “SCF Done” without “Convergence criterion not met” above it), and a run from another starting guess gives the same energy.'],
      avoid: ['不要靠放松收敛标准，或者让程序忽略没收敛（CP2K 的 IGNORE_CONVERGENCE_FAILURE、ORCA 的 ConvForced false）来消掉这条报错。报错没了，数还是错的。', 'Do not silence the message by loosening the thresholds or by telling the program to carry on (IGNORE_CONVERGENCE_FAILURE in CP2K, ConvForced false in ORCA). The message goes; the wrong number stays.'],
      links: [['dft/index.html#c-ks', '自洽场在做什么：Kohn–Sham 方程', 'What the SCF does: the Kohn–Sham equations'], ['dft/index.html#demo-scf', '动手看：密度怎样一轮轮稳下来', 'Try it: watch a density settle round by round'], ['chemistry/computational/index.html#c-hf', 'Hartree–Fock 和基组', 'Hartree–Fock and basis sets']],
      docs: ['orca-scf', 'orca-trouble', 'orcalib-scf', 'gau-scf', 'pyscf-scf', 'psi4-scf', 'psi4-exc', 'xtb-sp', 'xtb-src', 'nw-dft', 'qc-scf', 'qc-scfopt', 'vasp-scf', 'vasp-nelm', 'vasp-algo', 'qe-trouble', 'qe-input', 'cp2k-scf']
    },
    {
      id: 'scf-oscillates', g: 'scf', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'psi4', 'nwchem', 'vasp', 'qe', 'cp2k'],
      title: ['SCF 的能量来回跳', 'The SCF energy jumps back and forth'],
      keys: ['SCF 震荡 振荡 能量上下跳 电荷晃荡', 'scf oscillates oscillating oscillation charge sloshing energy goes up and down flips'],
      patterns: [['vasp', 1, 'BRMIX: very serious problems', /BRMIX: very serious problems/]],
      then: ['scf-not-converged'],
      what: ['能量在两个或几个值之间来回跳，不往下走。通常是两条能量很近的轨道在抢同一对电子：这一轮占这条，下一轮占那条。', 'The energy hops between two or more values instead of going down. Usually two orbitals of nearly the same energy compete for the same electrons: one is filled in this round, the other in the next.'],
      causes: [
        ['能隙很小：金属、过渡金属配合物、多自由基。', 'The gap is small: metals, transition-metal complexes, polyradicals.'],
        ['拉长的键或双自由基被当成闭壳层来算。', 'A stretched bond or a diradical is treated as closed-shell.'],
        ['晶胞很长（表面、薄片），电荷从一头晃到另一头。', 'The cell is long (a slab or a sheet) and charge sloshes from one end to the other.'],
        ['新密度掺进去太多，每一轮都改过了头。', 'Too much of the new density is mixed in, so every round overshoots.']
      ],
      fixes: [
        { t: ['先想清楚这个分子该不该用开壳层。拉长的键和双自由基要用非限制计算。', 'First decide whether the molecule should be open-shell. Stretched bonds and diradicals need an unrestricted calculation.'] },
        { t: ['加阻尼：每一轮只掺进一小部分新密度。', 'Add damping: mix in only a small part of the new density each round.'], code: {
          orca: '! SlowConv        # VerySlowConv if this is not enough', gaussian: '# B3LYP/6-31G(d) SCF=CDIIS   (this turns damping on)', pyscf: 'mf.damp = 0.5\nmf.diis_start_cycle = 2', psi4: 'set damping_percentage 20', nwchem: 'dft\n  convergence damp 70\nend',
          vasp: 'AMIX = 0.1       ! default 0.4; metals may need 0.02\nBMIX = 0.0001', qe: '&ELECTRONS\n  mixing_beta = 0.2      ! default 0.7\n/', cp2k: '&MIXING\n  METHOD BROYDEN_MIXING\n  ALPHA 0.1\n&END MIXING' } },
        { t: ['把空轨道的能量往上抬（移能级），让电子不容易跳过去。', 'Raise the empty orbitals (level shifting) so that electrons cannot hop across so easily.'], only: ['orca', 'gaussian', 'pyscf', 'psi4', 'nwchem'], code: {
          orca: '%scf\n  Shift Shift 0.5 ErrOff 0 end\nend', gaussian: '# B3LYP/6-31G(d) SCF=(VShift=300)', pyscf: 'mf.level_shift = 0.3', psi4: 'set level_shift 5.0\nset level_shift_cutoff 1e-2', nwchem: 'dft\n  convergence lshift 0.5\nend' } },
        { t: ['周期体系：加几条空能带，再给一点展宽。', 'Periodic systems: add a few empty bands and a little smearing.'], only: ['vasp', 'qe', 'cp2k'], code: {
          vasp: 'NBANDS = 64      ! more than the default in OUTCAR\nISMEAR = 1       ! metals; use 0 for insulators\nSIGMA  = 0.1', qe: "&SYSTEM\n  nbnd = 40\n  occupations = 'smearing'\n  smearing = 'cold'\n  degauss = 0.01\n/", cp2k: 'ADDED_MOS 20\n&SMEAR ON\n  METHOD FERMI_DIRAC\n  ELECTRONIC_TEMPERATURE 300\n&END SMEAR' } },
        { t: ['还是跳，就换不靠混合密度的算法。', 'If it still jumps, use an algorithm that does not rely on mixing densities.'], last: 1, code: {
          orca: '! TRAH', gaussian: '# B3LYP/6-31G(d) SCF=QC', pyscf: 'mf = mf.newton()\nmf.kernel()', psi4: 'set soscf true', nwchem: 'dft\n  cgmin\nend', vasp: 'ALGO = All', qe: "&ELECTRONS\n  mixing_mode = 'local-TF'   ! slabs and long cells\n/", cp2k: '&OT\n  MINIMIZER CG\n  PRECONDITIONER FULL_ALL\n&END OT' } }
      ],
      ok: ['最后几轮的能量变化一路变小，不再一正一负地换。', 'In the last rounds the energy change keeps shrinking and no longer alternates in sign.'],
      avoid: ['别拿跳动里最低的那个能量当结果，它不是任何一个态的能量。', 'Do not report the lowest of the jumping energies. It is not the energy of any state.'],
      links: [['dft/index.html#demo-scf', '动手看：混合系数太大就会跳', 'Try it: too much mixing makes it jump'], ['tensor/index.html#demo-dimer', '拉长一根键时闭壳层为什么失败', 'Why closed-shell fails when a bond is stretched']],
      docs: ['orca-scf', 'gau-scf', 'pyscf-scf', 'psi4-scf', 'nw-dft', 'vasp-scf', 'vasp-amix', 'vasp-algo', 'qe-trouble', 'cp2k-scf', 'vasp-custodian']
    },
    {
      id: 'scf-trapped', g: 'scf', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'psi4'],
      title: ['SCF 差一点点，就是收不住', 'The SCF gets close and then sticks'],
      keys: ['SCF 卡住 停在 0.001 收敛尾巴 差一点收敛', 'scf stuck trailing convergence almost converged stalls at 1e-3 plateau trapped'],
      what: ['误差降到 0.001 左右就不再往下掉。到了这一步，问题多半不在初猜，而在收敛算法，或者数值噪声。', 'The error falls to about 0.001 and then stops falling. By now the starting guess is rarely to blame: the converger is, or numerical noise.'],
      causes: [
        ['默认的 DIIS 算法在尾巴上打转。', 'The default DIIS algorithm circles around at the end.'],
        ['积分截断或者积分格点太粗，噪声盖过了最后那点变化。', 'Integral cutoffs or the integration grid are too coarse, so noise hides the last small changes.'],
        ['弥散函数太多，基组几乎线性相关。', 'Too many diffuse functions, so the basis is nearly linearly dependent.']
      ],
      fixes: [
        { t: ['从现在的轨道接着算，换成二阶算法。它在终点附近最管用。', 'Continue from the present orbitals with a second-order method. Close to the end is where it works best.'], code: { orca: '! TRAH MORead\n%moinp "last.gbw"', gaussian: '%Chk=job.chk\n# B3LYP/6-31G(d) Guess=Read SCF=QC', pyscf: "mf.chkfile = 'last.chk'\nmf.init_guess = 'chkfile'\nmf = mf.newton()\nmf.kernel()", psi4: 'set soscf true' } },
        { t: ['把格点和积分截断收紧一档，压低噪声。', 'Tighten the grid and the integral cutoffs by one notch to push the noise down.'], only: ['orca', 'gaussian', 'pyscf'], code: { orca: '! DEFGRID3\n%scf\n  Thresh 1e-12\n  TCut   1e-13\nend', gaussian: '# B3LYP/6-31G(d) SCF=NoVarAcc Int=SuperFine   (UltraFine is the default in G16)', pyscf: 'mf.grids.level = 5' } },
        { t: ['每一轮都重新算完整的 Fock 矩阵，不累积误差。很慢，但能分清是不是噪声。', 'Rebuild the full Fock matrix every round so that errors cannot pile up. It is slow, but it tells you whether noise is the cause.'], last: 1, only: ['orca', 'gaussian'], code: { orca: '%scf DirectResetFreq 1 end', gaussian: '# B3LYP/6-31G(d) SCF=NoIncFock' } }
      ],
      ok: ['误差一路降到阈值以下，没有停在某个数上。', 'The error falls below the threshold without stopping at a plateau.'],
      avoid: ['不要把标准放松到“刚好够”。后面的力和频率会带着这点误差，小虚频常常就是这么来的。', 'Do not loosen the threshold until it just passes. Forces and frequencies inherit the error, and small imaginary frequencies often start this way.'],
      links: [['dft/index.html#demo-grid', '积分格点：数值噪声从哪里来', 'Integration grids: where numerical noise comes from']],
      docs: ['orca-scf', 'orca-grid', 'orca-recommend', 'orcalib-scf', 'gau-scf', 'gau-integral', 'pyscf-scf', 'pyscf-dft', 'psi4-scf'], then: ['scf-not-converged']
    },
    {
      id: 'wrong-state', g: 'scf', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'psi4', 'vasp', 'cp2k'],
      title: ['收敛了，但不是能量最低的电子态', 'It converged, but not to the lowest electronic state'],
      keys: ['电子态不对 波函数不稳定 稳定性分析 断对称 反铁磁 磁矩', 'wrong electronic state wrong spin state unstable wavefunction stability analysis broken symmetry antiferromagnetic saddle point magnetic moment'],
      what: ['SCF 只保证停在一个驻点，不保证那是最低的一个。同一个分子从不同的初猜出发，可能停在不同的态上，程序不会提醒你。', 'The SCF promises a stationary point, not the lowest one. The same molecule started from different guesses can stop at different states, and the program does not warn you.'],
      causes: [
        ['初猜太对称，算出来的解也跟着对称。', 'The starting guess is too symmetric, and the solution inherits it.'],
        ['双自由基、反铁磁耦合：α 和 β 电子该分在两处，初猜却把它们放在一起。', 'Diradicals and antiferromagnetic coupling: α and β electrons belong in different places, but the guess puts them together.'],
        ['过渡金属的 d 电子有好几种排法，能量差得不多。', 'The d electrons of a transition metal can be arranged in several ways with similar energies.']
      ],
      fixes: [
        { t: ['做一次稳定性分析。它会告诉你现在这个解能不能再往下降，多数程序还能顺着降下去。', 'Run a stability test. It tells you whether the present solution can go lower, and most programs can then follow it down.'], only: ['orca', 'gaussian', 'pyscf', 'psi4'], code: { orca: '%scf\n  STABPerform true\n  STABRestartUHFifUnstable true\nend', gaussian: '# UB3LYP/6-31G(d) Stable=Opt', pyscf: 'mo = mf.stability()[0]\ndm = mf.make_rdm1(mo, mf.mo_occ)\nmf = mf.run(dm)      # lower? test again\nmf.stability()', psi4: 'set reference uhf\nset stability_analysis follow' } },
        { t: ['换几个初猜各算一遍，比能量。', 'Compute it from several starting guesses and compare the energies.'], code: { orca: '%scf Guess PAtom end     # also: Hueckel, HCore', gaussian: '# UB3LYP/6-31G(d) Guess=Mix', pyscf: "mf.init_guess = 'atom'    # also: 'huckel', 'vsap'", psi4: 'set guess huckel', vasp: 'ISPIN  = 2\nMAGMOM = 4*3.0 4*-3.0 12*0.0   ! try several patterns', cp2k: '&KIND Fe1\n  ELEMENT Fe\n  MAGNETIZATION 4.0\n&END KIND' } },
        { t: ['反铁磁或双自由基：用断对称的做法，让两边的未成对电子自旋相反。', 'Antiferromagnetic pairs and diradicals: use a broken-symmetry run, in which the unpaired electrons on the two sides point in opposite directions.'], only: ['orca', 'gaussian', 'psi4'], code: { orca: '%scf BrokenSym 1,1 end   # unpaired electrons on A, on B', gaussian: '# step 1, one spin state per fragment:\n# UB3LYP/6-31G(d) Guess=(Fragment=2,Only)\n# step 2:\n# UB3LYP/6-31G(d) Guess=Read Geom=AllCheck', psi4: 'set reference uhf\nset guess_mix true' } }
      ],
      ok: ['稳定性分析没有报告不稳定，换初猜也得不到更低的能量。', 'The stability test reports no instability, and no other guess gives a lower energy.'],
      avoid: ['不要只算一个多重度就下结论。相邻的几个都算一遍，再比能量。', 'Do not settle on one multiplicity. Compute its neighbours too and compare the energies.'],
      links: [['tensor/index.html#c-strong', '一个行列式什么时候不够', 'When one determinant is not enough'], ['chemistry/computational/index.html#c-hf', 'Hartree–Fock 和基组', 'Hartree–Fock and basis sets']],
      docs: ['orca-stab', 'orca-guess', 'orca-bs', 'gau-stable', 'gau-guess', 'pyscf-scf', 'psi4-scf', 'vasp-scf', 'cp2k-scf']
    },
    {
      id: 'spin-contamination', g: 'scf', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'psi4'],
      title: ['自旋污染：⟨S²⟩ 偏离应有的值', 'Spin contamination: ⟨S²⟩ is not what it should be'],
      keys: ['自旋污染 S平方 S2 偏大 非限制', 'spin contamination s**2 s squared too large unrestricted expectation value'],
      what: ['非限制计算（UHF、UKS）里，α 和 β 电子各用一套轨道，得到的不一定是纯的自旋态。⟨S²⟩ 就是用来检查的：双重态应该是 0.75，三重态应该是 2.00。', 'In an unrestricted calculation (UHF, UKS) α and β electrons have their own orbitals, so the result need not be a pure spin state. ⟨S²⟩ is the check: 0.75 for a doublet, 2.00 for a triplet.'],
      causes: [
        ['体系真的有好几个能量接近的电子排布，一个行列式描述不了。', 'The system really has several electron arrangements of similar energy, and one determinant cannot describe it.'],
        ['SCF 停在了别的态上。', 'The SCF stopped at another state.'],
        ['你本来就在做断对称计算，那么 ⟨S²⟩ 偏大是正常的。', 'You are running a broken-symmetry calculation on purpose, in which case a large ⟨S²⟩ is expected.']
      ],
      fixes: [
        { t: ['先看差多少。我们这里差过 10% 才提醒，这是我们定的线，不是定律。DFT 里的 ⟨S²⟩ 只能当参考，ORCA 自己的输出也这么写。', 'See how large the deviation is. This page speaks up above 10%; that is our own line, not a law. In DFT ⟨S²⟩ is only a guide, as ORCA’s own output says.'] },
        { t: ['做稳定性分析，确认没有停错态。', 'Run a stability test to make sure it did not stop at the wrong state.'], code: { orca: '%scf STABPerform true end', gaussian: '# UB3LYP/6-31G(d) Stable=Opt', pyscf: 'mf.stability()', psi4: 'set stability_analysis check' } },
        { t: ['改用限制性开壳层（ROHF、ROKS），它给出的是纯自旋态。', 'Use a restricted open-shell method (ROHF, ROKS), which gives a pure spin state.'], code: { orca: '! ROKS B3LYP def2-TZVP', gaussian: '# ROB3LYP/6-31G(d)', pyscf: "mf = mol.ROKS(xc='b3lyp')\nmf.kernel()", psi4: 'set reference rohf      # HF only: Psi4 has no ROKS' } },
        { t: ['还是说不通，就要用多参考方法（CASSCF、NEVPT2）。活性空间要自己挑，先读一遍讲解再动手。', 'If nothing fits, a multireference method is needed (CASSCF, NEVPT2). You must choose the active space yourself, so read up first.'], last: 1 }
      ],
      ok: ['⟨S²⟩ 接近 S(S+1)，或者你说得清它为什么该偏。', '⟨S²⟩ is close to S(S+1), or you can explain why it should not be.'],
      avoid: ['断对称的单重态 ⟨S²⟩ 接近 1 是做法的一部分，不要当成错误去“修”。', 'A broken-symmetry singlet has ⟨S²⟩ near 1 by design. Do not “fix” it as if it were an error.'],
      links: [['tensor/index.html#c-casscf', '活性空间和 CASSCF', 'Active spaces and CASSCF'], ['tensor/index.html#demo-dimer', '拉长一根键：RHF、UHF 和精确解', 'Stretching a bond: RHF, UHF and the exact answer']],
      docs: ['orca-trouble', 'orca-delta', 'orca-stab', 'gau-stable', 'pyscf-scf', 'psi4-scf']
    },
    {
      id: 'spin-parity', g: 'scf', programs: ['orca', 'gaussian', 'pyscf', 'psi4', 'qchem', 'cp2k'],
      title: ['电荷和多重度对不上电子数', 'The charge and multiplicity do not fit the number of electrons'],
      keys: ['多重度报错 奇数电子 偶数电子 电荷多重度组合不可能', 'impossible multiplicity odd even number of electrons charge multiplicity combination invalid spin not consistent'],
      patterns: [
        ['orca', 3, '-> impossible', /multiplicity \(\d+\) is (?:odd|even) and number of electrons \(-?\d+\) is (?:odd|even)\s*->\s*impossible/],
        ['gaussian', 3, 'electrons is impossible', /combination of multiplicity\s+\d+\s+and\s+\d+\s+electrons is impossible/],
        ['pyscf', 3, 'are not consistent', /Electron number -?\d+ and spin -?\d+ are not consistent/],
        ['psi4', 3, 'Inconsistent or unspecified chg/mult', /Inconsistent or unspecified chg\/mult/],
        ['qchem', 3, 'Invalid charge/multiplicity combination', /Invalid charge\/multiplicity combination/],
        ['cp2k', 3, 'Use the LSD option for an odd number of electrons', /Use the LSD option for an odd number of electrons/],
        ['cp2k', 3, 'try to use a different multiplicity', /LSD: try to use a different multiplicity/]
      ],
      what: ['电子总数是奇数，就至少有一个电子落单，多重度只能是偶数；电子总数是偶数，多重度只能是奇数。你写的这一对不可能同时成立。', 'With an odd number of electrons at least one is unpaired, so the multiplicity must be even. With an even number it must be odd. The pair you wrote cannot both be true.'],
      causes: [
        ['离子忘了写电荷。', 'The charge of an ion was left out.'],
        ['结构里少了或多了一个氢。', 'The structure is missing a hydrogen or has one too many.'],
        ['把“未成对电子数”和“多重度”弄混了：多重度 = 未成对电子数 + 1。', 'The number of unpaired electrons was confused with the multiplicity: multiplicity = unpaired electrons + 1.']
      ],
      fixes: [
        { t: ['手算一遍：所有原子序数加起来，减去电荷，就是电子数。', 'Work it out by hand: add up the atomic numbers and subtract the charge. That is the number of electrons.'] },
        { t: ['和你画的分子对一下氢的个数。', 'Compare the number of hydrogens with the molecule you meant to draw.'] },
        { t: ['把两个数写对。注意每个程序问的不是同一个量。', 'Enter the two numbers correctly. Note that programs do not all ask for the same quantity.'], code: {
          orca: '* xyz 1 2          # charge 1, multiplicity 2', gaussian: '1 2                 (charge, multiplicity)', pyscf: 'mol.charge = 1\nmol.spin = 1       # unpaired electrons (2S), not 2S+1', psi4: 'molecule {\n  1 2              # charge, multiplicity\n  O 0.0 0.0 0.0\n}', qchem: '$molecule\n1 2\n...\n$end', cp2k: '&DFT\n  CHARGE 1\n  MULTIPLICITY 2\n  UKS\n&END DFT' } }
      ],
      ok: ['程序开始迭代，印出来的电子数和你手算的一样。', 'The program starts iterating and prints the electron count you worked out by hand.'],
      avoid: ['不要随手改个多重度让它能跑。能跑不等于是对的自旋态：可能的几个都算一下，取能量最低的。', 'Do not change the multiplicity just to make it run. Running is not the same as the right spin state: compute the likely ones and take the lowest.'],
      links: [['code/index.html#p-input', '代码台：写输入时会替你核对电荷和多重度', 'Code Desk: checks charge and multiplicity while writing an input']],
      docs: ['orca-coords', 'gau-molspec', 'pyscf-gto', 'pyscf-mole', 'psi4-input', 'qc-molecule', 'cp2k-trouble']
    },
    {
      id: 'wrong-charge', g: 'scf', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'xtb', 'vasp', 'qe', 'fairchem', 'mace'],
      title: ['跑完了，但电荷或多重度其实写错了', 'It finished, but the charge or multiplicity was wrong'],
      keys: ['电荷写错 多重度写错 单重态氧气 忘了电荷', 'wrong charge wrong multiplicity forgot charge singlet oxygen ion treated as neutral'],
      what: ['奇偶碰巧对得上的错误，没有程序会报错：把三重态写成单重态、把 −2 写成 0，都能顺利算完，只是算的不是你的分子。xTB 遇到奇数个电子，会自己加一个未成对电子接着算。', 'If the parity happens to fit, no program complains. A triplet entered as a singlet, or a charge of −2 entered as 0, runs to the end; it is just not your molecule. Given an odd number of electrons, xTB quietly adds one unpaired electron and carries on.'],
      causes: [
        ['照着别的输入文件改，忘了改电荷那一行。', 'The input was copied from another job and the charge line was not changed.'],
        ['从 SMILES 或 PDB 转结构时，质子化状态变了。', 'The protonation state changed when the structure was converted from SMILES or PDB.'],
        ['O₂、过渡金属和卡宾这类分子的基态不是单重态。', 'The ground state is not a singlet, as for O₂, many transition-metal complexes and some carbenes.']
      ],
      fixes: [
        { t: ['在输出里找程序实际用的电荷和电子数，和手算的对一下。', 'Find the charge and the number of electrons the program actually used and compare them with your own count.'], only: ['orca', 'gaussian', 'xtb', 'vasp', 'qe'], code: { orca: 'grep -E "Total Charge|Multiplicity|Number of Electrons" job.out', gaussian: 'grep -E "Multiplicity =|alpha electrons" job.log', xtb: 'grep -E "net charge|unpaired electrons" job.out', vasp: 'grep NELECT OUTCAR', qe: 'grep "number of electrons" job.out' } },
        { t: ['把电荷和自旋写明白，再算一遍。', 'State the charge and spin explicitly and run again.'], code: { orca: '* xyzfile -2 1 mol.xyz', gaussian: '-2 1', pyscf: 'mol.charge = -2\nmol.spin = 0       # number of unpaired electrons', xtb: 'xtb mol.xyz --chrg -2 --uhf 0', vasp: 'NELECT = 98        ! neutral count + 2 for a charge of -2\n! a charged cell also needs a finite-size correction', qe: '&SYSTEM\n  tot_charge = -2\n/', fairchem: 'atoms.info.update({"charge": -2, "spin": 1})   # spin = multiplicity', mace: 'atoms.info["charge"] = -2   # only charge-aware models read this\natoms.info["spin"] = 1' } },
        { t: ['拿不准基态是哪个，就把相邻的多重度都优化一遍，比能量。', 'If you are unsure of the ground state, optimise the neighbouring multiplicities as well and compare the energies.'] }
      ],
      ok: ['输出里的电子数等于原子序数之和减去电荷。', 'The electron count in the output equals the sum of the atomic numbers minus the charge.'],
      avoid: ['不要因为“算完了没报错”就放心。电荷是输入里最值得看第二眼的一行。', 'Do not relax just because it finished without an error. The charge line is the one most worth a second look.'],
      links: [['code/index.html#p-input', '代码台：核对电荷和多重度', 'Code Desk: check charge and multiplicity'], ['nequip/index.html#c-practice', '机器学习势的适用范围', 'Where machine-learned potentials apply']],
      docs: ['orca-trouble', 'gau-molspec', 'pyscf-gto', 'xtb-sp', 'xtb-src', 'vasp-nelect', 'qe-input', 'fair-uma', 'mace-calc']
    },
    {
      id: 'linear-dependence', g: 'scf', pick: 1, programs: ['orca', 'pyscf', 'cp2k'],
      title: ['基组几乎线性相关（弥散函数太多）', 'The basis set is nearly linearly dependent (too many diffuse functions)'],
      keys: ['线性相关 线性依赖 弥散函数 重叠矩阵 奇异', 'linear dependence dependency diffuse functions overlap matrix singular smallest eigenvalue aug-cc cholesky'],
      patterns: [
        ['orca', 3, 'Potentially linear dependencies in the auxiliary basis', /Potentially linear dependencies in the auxiliary basis/],
        ['orca', 3, 'Diagonalization failed with error code', /Diagonalization failed with error code/],
        ['orca', 1, 'Number of eigenvalues below threshold', /Number of eigenvalues below threshold\s+\.\.\.\s+[1-9]/],
        ['pyscf', 1, 'Singularity detected in', /Singularity detected in (?:the )?overlap matrix/],
        ['pyscf', 1, 'small eigenvectors of overlap matrix removed', /small eigenvectors of overlap matrix removed/],
        ['cp2k', 3, 'Cholesky decompose failed', /Cholesky decompose failed/]
      ],
      then: ['scf-not-converged', 'scf-trapped'],
      what: ['基组里有些函数几乎能由别的函数拼出来，程序就会去除以接近零的数。弥散函数（aug-、++、名字带 D 的 def2 基组）放在挨得近的原子上，最容易这样。', 'Some basis functions can almost be built from the others, so the program ends up dividing by numbers close to zero. Diffuse functions (aug-, ++, def2 sets ending in D) on atoms that sit close together are the usual cause.'],
      causes: [
        ['每个原子都加了弥散函数，分子又比较大。', 'Every atom has diffuse functions and the molecule is not small.'],
        ['自动生成的辅助基组（AutoAux）有多余的函数。', 'An automatically generated auxiliary basis (AutoAux) contains redundant functions.'],
        ['两个原子叠在一起，或者坐标重复了。', 'Two atoms overlap, or coordinates are duplicated.']
      ],
      fixes: [
        { t: ['先问自己：真的需要每个碳都加弥散函数吗？中性分子的结构优化多半不需要。阴离子才需要，而且可以换成弥散函数少一些的基组。', 'Ask first whether every carbon really needs diffuse functions. Geometry optimisations of neutral molecules mostly do not. Anions do, and a basis with fewer of them often suffices.'], code: { orca: '! B3LYP ma-def2-TZVP     # minimally augmented' , pyscf: "mol.basis = {'default': 'def2-tzvp', 'O': 'def2-tzvpd'}" } },
        { t: ['把“太小就删掉”的阈值提高一点。', 'Raise the threshold below which redundant functions are dropped.'], only: ['orca', 'pyscf'], code: { orca: '%scf sthresh 1e-6 end      # default 1e-7', pyscf: 'from pyscf.scf import hf\nhf.overlap_zero_eigenvalue_threshold = 1e-5   # default 1e-6' } },
        { t: ['问题出在辅助基组上：让 ORCA 自己删掉多余的函数。', 'If the auxiliary basis is to blame, let ORCA trim the redundant functions.'], only: ['orca'], code: { orca: '%basis PCDTrimAuxJ Coulomb end' } }
      ],
      ok: ['重叠矩阵的最小本征值大于阈值，SCF 平稳收敛。', 'The smallest overlap eigenvalue is above the threshold and the SCF converges smoothly.'],
      avoid: ['要互相比较的几个结构，不要各用各的阈值。删掉的函数不一样，能量就没法比。', 'Do not use different thresholds for structures you want to compare. If different functions are dropped, the energies are not comparable.'],
      links: [['dft/index.html#c-basis', '基组、赝势和 k 点', 'Basis sets, pseudopotentials and k-points']],
      docs: ['orca-basis', 'orca-trouble', 'orcalib-scf', 'pyscf-hf', 'pyscf-gto', 'cp2k-trouble']
    },
    {
      id: 'cc-not-converged', g: 'scf', programs: ['orca', 'gaussian'],
      title: ['耦合簇（CCSD）的迭代没有收敛', 'The coupled-cluster (CCSD) iterations did not converge'],
      keys: ['CCSD 不收敛 耦合簇 振幅', 'ccsd not converged coupled cluster amplitudes max cycles t1 diagnostic'],
      patterns: [['orca', 3, 'iterations have NOT converged', /The \S+ iterations have NOT converged/], ['gaussian', 3, '*MAX. CYCLES*', /\*MAX\. CYCLES\*/]],
      what: ['SCF 已经收敛，出问题的是后面耦合簇那一步：振幅一轮轮更新，到了上限还没稳住。可能是起点不好，也可能是电荷、多重度写错了，或者这个分子本来就不适合用单个行列式描述。', 'The SCF did converge; the trouble is in the coupled-cluster step after it, where the amplitudes were still changing at the limit. The starting orbitals may be poor, the charge or multiplicity may be wrong, or one determinant may simply not describe this molecule.'],
      causes: [
        ['参考态不好：自旋污染严重，或者停错了态。', 'A poor reference: strong spin contamination, or the wrong state.'],
        ['有很强的静态关联，T₁ 诊断值大于 0.02 就要小心。', 'Strong static correlation. Be careful once the T₁ diagnostic exceeds 0.02.'],
        ['只是轮数不够。', 'It simply needed more iterations.']
      ],
      fixes: [
        { t: ['看能量还在不在变小。在的话，多给些轮数。', 'Check whether the energy change is still shrinking. If so, allow more iterations.'], code: { orca: '%mdci MaxIter 100 end', gaussian: '# CCSD(T,MaxCyc=200)/cc-pVTZ' } },
        { t: ['改一改移能级的大小，和 DIIS 记住的步数。手册说这能缓解，但不保证。', 'Change the level shift and the number of steps DIIS remembers. The manual says this may help, not that it will.'], only: ['orca'], code: { orca: '%mdci\n  LShift  0.5\n  MaxDIIS 10\nend' } },
        { t: ['检查参考态：⟨S²⟩（[[spin-contamination]]）、稳定性（[[wrong-state]]）和 T₁ 诊断值。', 'Check the reference: ⟨S²⟩ ([[spin-contamination]]), stability ([[wrong-state]]) and the T₁ diagnostic.'] },
        { t: ['T₁ 偏大，就别再逼它收敛，换多参考方法。', 'If T₁ is large, stop forcing it and use a multireference method.'], last: 1 }
      ],
      ok: ['ORCA 印出 “The CCSD iterations have converged”，T₁ 小于 0.02。', 'ORCA prints “The CCSD iterations have converged”, and T₁ is below 0.02.'],
      avoid: ['不要用没收敛的 CCSD 能量做基准，它比便宜的方法更会误导人。', 'Do not use an unconverged CCSD energy as a benchmark. It misleads more than a cheap method would.'],
      links: [['chemistry/computational/index.html#c-correlation', '电子相关：微扰论和耦合簇', 'Electron correlation: perturbation and coupled cluster'], ['tensor/index.html#c-strong', '什么是强关联', 'What strong correlation is']],
      docs: ['orca-mdci', 'orca-trouble', 'gau-cc']
    },
    {
      id: 'too-few-bands', g: 'scf', programs: ['vasp', 'qe'],
      title: ['能带数不够', 'Too few bands'],
      keys: ['能带数 NBANDS 太少 空带', 'too few bands nbands nbnd highest band is occupied empty states'],
      patterns: [['vasp', 2, 'TOO FEW BANDS', /TOO FEW BANDS/], ['vasp', 2, 'Your highest band is occupied', /Your highest band is occupied at some k-points/], ['qe', 3, 'too few bands', /too few bands/]],
      then: ['scf-not-converged'],
      what: ['最高的那条能带里还有电子，说明上面本来还该有能带，程序没给。少了这些空带，总能量偏高，电子步也难收敛。', 'The highest band still holds electrons, so there should have been more bands above it. Without them the total energy is too high and the electronic steps converge badly.'],
      causes: [['有 d 或 f 电子、磁性或 meta-GGA，默认的能带数不够。', 'Open d or f shells, magnetism or a meta-GGA functional need more bands than the default.'], ['改了电子数（带电的晶胞），没有跟着加能带。', 'The number of electrons was changed (a charged cell) without adding bands.'], ['展宽太大，电子散到了很高的能带上。', 'The smearing is so wide that electrons spread to very high bands.']],
      fixes: [
        { t: ['加能带。先在输出里看现在用了几条，再往上加两三成。', 'Add bands. See how many the output says were used, then add twenty or thirty per cent.'], code: { vasp: '! grep NBANDS OUTCAR\nNBANDS = 64    ! default: about NELECT/2 + NIONS/2', qe: '&SYSTEM\n  nbnd = 40\n/' } },
        { t: ['看一眼展宽：SIGMA 或 degauss 是不是大得离谱。', 'Check the smearing: is SIGMA or degauss far too large?'] }
      ],
      ok: ['每个 k 点上，最高的几条能带占据数都是 0；再加能带，总能量不变。', 'At every k-point the top few bands have zero occupation, and adding more bands does not change the energy.'],
      avoid: ['要比较能量的几次计算，能带数要一致。', 'Keep the number of bands the same in runs whose energies you compare.'],
      links: [['dft/index.html#c-solids', '固体：状态方程和带隙', 'Solids: equations of state and band gaps']],
      docs: ['vasp-nbands', 'vasp-scf', 'qe-input', 'qe-trouble']
    },
    {
      id: 'vasp-diagonalisation', g: 'scf', programs: ['vasp'],
      title: ['VASP 的对角化失败（ZHEGV、ZPOTRF、not hermitian）', 'VASP’s diagonalisation failed (ZHEGV, ZPOTRF, not hermitian)'],
      keys: ['EDDDAV 报错 对角化失败', 'edddav eddrmm zhegv zpotrf sub-space-matrix is not hermitian in dav diagonalization failed'],
      patterns: [['vasp', 3, 'EDDDAV: Call to ZHE', /EDDDAV: Call to ZHE\w+ failed/], ['vasp', 3, 'LAPACK: Routine ZPOTRF failed', /LAPACK: Routine ZPOTRF failed/], ['vasp', 2, 'EDDRMM: call to ZHEGV failed', /EDDRMM: call to ZHEGV failed/], ['vasp', 2, 'Sub-Space-Matrix is not hermitian in DAV', /Sub-Space-Matrix is not hermitian in DAV/]],
      then: ['scf-not-converged'],
      what: ['电子步里要反复对角化一个矩阵，这次矩阵坏了，解不出来。先查结构里有没有原子挨得太近；结构没问题，再换算法。', 'Every electronic step diagonalises a matrix, and this time the matrix was broken. Check the structure for atoms that sit too close first; if it is fine, change the algorithm.'],
      causes: [['POSCAR 里有原子重叠，或者分数坐标和直角坐标弄反了。', 'Atoms overlap in POSCAR, or fractional and Cartesian coordinates were swapped.'], ['优化的步子太大，把原子推到了一起。', 'A relaxation step was too large and pushed atoms together.'], ['读了别的计算留下的 WAVECAR。', 'A WAVECAR from another calculation was read in.']],
      fixes: [
        { t: ['用看图软件打开 POSCAR 和 CONTCAR，看最近的原子距离。', 'Open POSCAR and CONTCAR in a viewer and check the shortest distances.'] },
        { t: ['删掉旧的 WAVECAR，从头开始。', 'Delete the old WAVECAR and start from scratch.'], code: { vasp: 'ISTART = 0\nICHARG = 2' } },
        { t: ['换更稳的算法，并确认能带数够用。', 'Use a sturdier algorithm and make sure there are enough bands.'], code: { vasp: 'ALGO = Normal      ! if it was Fast or VeryFast; otherwise try All' } },
        { t: ['在优化途中出的错：把步子改小，从最后一个正常的结构重来。', 'If it happened during a relaxation, take smaller steps and restart from the last sensible structure.'], code: { vasp: 'IBRION = 2\nPOTIM  = 0.1       ! default 0.5' } }
      ],
      ok: ['OSZICAR 里 dE 逐步变小，不再出现这条警告。', 'dE in OSZICAR shrinks step by step and the warning is gone.'],
      avoid: ['不要只把作业原样再交一遍，碰运气过了也说明不了结构是对的。', 'Do not just resubmit the same job. Getting through by luck does not make the structure right.'],
      links: [['dft/index.html#demo-pwcut', '平面波和截断能', 'Plane waves and the cutoff energy'], ['workbench/index.html#crystal', '计算工作台：打开和检查晶体结构', 'Workbench: open and check a crystal structure']],
      docs: ['vasp-scf', 'vasp-algo', 'vasp-potim', 'vasp-custodian']
    },
    {
      id: 'qe-diagonalisation', g: 'scf', programs: ['qe'],
      title: ['pw.x 停在 cdiaghg / rdiaghg（S matrix not positive definite）', 'pw.x stops in cdiaghg or rdiaghg (S matrix not positive definite)'],
      keys: ['cdiaghg rdiaghg 报错 cholesky', 'cdiaghg rdiaghg s matrix not positive definite problems computing cholesky eigenvectors failed to converge'],
      patterns: [['qe', 3, 'S matrix not positive definite', /S matrix not positive definite/], ['qe', 3, 'problems computing cholesky', /problems computing cholesky/], ['qe', 3, 'eigenvectors failed to converge', /eigenvectors failed to converge/]],
      what: ['程序在一个小空间里对角化时失败了。官方手册把原因排成了次序：先怀疑坐标和晶胞，再怀疑赝势，最后才是算法和数学库。', 'The program failed while diagonalising in a small subspace. The official guide lists the suspects in order: first the coordinates and the cell, then the pseudopotential, and only then the algorithm and the maths library.'],
      causes: [['原子位置或晶胞写错了，原子叠在一起。', 'Atomic positions or the cell are wrong and atoms overlap.'], ['赝势有问题（比如有鬼态）。', 'The pseudopotential is faulty, for example it has a ghost state.'], ['默认的 Davidson 算法偶尔会失败。', 'The default Davidson algorithm occasionally fails.']],
      fixes: [
        { t: ['先画出结构：单位是 angstrom、bohr 还是 crystal，写对了吗？', 'Plot the structure first. Is the unit (angstrom, bohr or crystal) the one you meant?'], code: { qe: 'ATOMIC_POSITIONS angstrom' } },
        { t: ['换一个赝势试试，确认所有元素的赝势用的是同一种泛函。', 'Try another pseudopotential, and make sure all elements use the same functional.'] },
        { t: ['换对角化的算法。慢一些，但更稳。', 'Change the diagonalisation method. It is slower but sturdier.'], code: { qe: "&ELECTRONS\n  diagonalization = 'cg'     ! or 'paro'\n/" } }
      ],
      ok: ['SCF 走完，换回默认的算法结果也一样。', 'The SCF finishes, and the default method gives the same result.'],
      avoid: ['不要一上来就怪数学库。先把结构画出来看。', 'Do not start by blaming the libraries. Look at the structure first.'],
      links: [['dft/index.html#c-basis', '基组、赝势和 k 点', 'Basis sets, pseudopotentials and k-points']],
      docs: ['qe-trouble', 'qe-input']
    },
    {
      id: 'qe-occupations', g: 'scf', programs: ['qe'],
      title: ['pw.x 说体系是金属，要写 occupations', 'pw.x says the system is metallic: specify occupations'],
      keys: ['金属 占据 展宽 费米能 奇数电子', 'metallic specify occupations charge is wrong smearing is needed cannot bracket ef fermi energy odd electrons'],
      patterns: [['qe', 3, 'charge is wrong: smearing is needed', /charge is wrong: smearing is needed/], ['qe', 1, 'the system is metallic, specify occupations', /the system is metallic, specify occupations/], ['qe', 3, 'cannot bracket Ef', /internal error, cannot bracket Ef/]],
      then: ['scf-not-converged'],
      what: ['默认的占据方式把电子两两填进最低的能带，只适合有带隙、电子数为偶数的绝缘体。你的体系电子数是奇数，或者没有带隙，就要告诉程序怎样分配电子。', 'By default the program fills the lowest bands with pairs of electrons, which only suits insulators with an even number of electrons. If yours has an odd number, or no gap, you must say how to spread the electrons.'],
      causes: [['体系是金属，或者带隙很小。', 'The system is a metal, or its gap is tiny.'], ['电子数是奇数，却没有开自旋极化。', 'The number of electrons is odd but spin polarisation is off.'], ['“cannot bracket Ef”：能带太少、展宽写得离谱，或者 k 点太少。', '“cannot bracket Ef”: too few bands, an absurd smearing value or too few k-points.']],
      fixes: [
        { t: ['加上展宽。冷展宽（cold）是官方推荐的一种。', 'Add smearing. Cold smearing is one the guide recommends.'], code: { qe: "&SYSTEM\n  occupations = 'smearing'\n  smearing = 'cold'\n  degauss = 0.01      ! Ry\n/" } },
        { t: ['电子数是奇数或者有磁性：打开自旋极化。', 'Odd electrons or magnetism: switch on spin polarisation.'], code: { qe: '&SYSTEM\n  nspin = 2\n  starting_magnetization(1) = 0.5\n/' } },
        { t: ['还说 cannot bracket Ef：多加几条能带、几个 k 点，别用 Methfessel–Paxton 展宽。', 'If it still cannot bracket Ef, add bands and k-points and avoid Methfessel–Paxton smearing.'] }
      ],
      ok: ['SCF 收敛，degauss 减半以后能量几乎不变。', 'The SCF converges, and halving degauss hardly changes the energy.'],
      avoid: ['不要为了好收敛把 degauss 开得很大，它会改变能量和磁矩。', 'Do not set a large degauss just to converge. It changes the energy and the magnetic moment.'],
      links: [['dft/index.html#demo-kpts', '金属的 k 点为什么收敛得慢', 'Why k-points converge slowly in metals']],
      docs: ['qe-trouble', 'qe-input']
    },

    // ── 结构优化 ───────────────────────────────────────────────────────────
    {
      id: 'opt-step-limit', g: 'geom', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'xtb', 'psi4', 'nwchem', 'qchem', 'vasp', 'qe', 'cp2k'],
      title: ['结构优化到了步数上限还没收敛', 'The optimisation reached its step limit without converging'],
      keys: ['优化不收敛 几何优化 步数不够 超过最大步数', 'optimization not converged optimisation does not converge number of steps exceeded maximum cycles geometry maxiter'],
      patterns: [
        ['orca', 2, 'The optimization did not converge but reached the maximum', /The optimization did not converge but reached the maximum/, { ok: 'THE OPTIMIZATION HAS CONVERGED' }],
        ['gaussian', 2, 'Number of steps exceeded', /-- Number of steps exceeded,\s+NStep=/, { ok: 'Stationary point found' }],
        ['pyscf', 2, 'Geometry optimization failed to converge in', /Geometry optimization failed to converge in \d+ iterations/],
        ['xtb', 2, 'FAILED TO CONVERGE GEOMETRY OPTIMIZATION', /FAILED TO CONVERGE GEOMETRY OPTIMIZATION/, { ok: 'GEOMETRY OPTIMIZATION CONVERGED' }],
        ['psi4', 2, 'Could not converge geometry optimization in', /Could not converge geometry optimization in \d+ iterations/],
        ['nwchem', 2, 'Failed to converge in maximum number of steps', /Failed to converge in maximum number of steps/, { ok: 'Optimization converged' }],
        ['qchem', 2, 'OPTIMIZATION DID NOT CONVERGE', /OPTIMIZATION DID NOT CONVERGE/],
        ['qchem', 2, 'MAXIMUM OPTIMIZATION CYCLES REACHED', /MAXIMUM OPTIMIZATION CYCLES REACHED/],
        ['qe', 2, 'The maximum number of steps has been reached.', /has been reached\.\s+End of BFGS/, { span: 3 }],
        ['qe', 2, 'bfgs failed after', /bfgs failed after\s+\d+ scf cycles/],
        ['cp2k', 2, 'MAXIMUM NUMBER OF OPTIMIZATION STEPS REACHED', /MAXIMUM NUMBER OF OPTIMIZATION STEPS REACHED/, { ok: 'GEOMETRY OPTIMIZATION COMPLETED' }]
      ],
      then: ['imaginary-small', 'imaginary-large', 'time-limit'],
      what: ['程序一步步挪原子，让受力变小；步数用完了，力还没小到标准以内。最后那个结构可能只差一点，也可能一直在绕圈，所以先看能量怎么走，再决定怎么办。', 'The program moves the atoms step by step to reduce the forces, and ran out of steps before they were small enough. The last structure may be nearly there or may have been going in circles, so look at how the energy moved before deciding.'],
      causes: [
        ['起点离终点太远，默认的步数不够走。', 'The starting structure is far from the end point and the default number of steps is too small.'],
        ['势能面很平：长链、转来转去的甲基、松散的分子复合物。', 'The surface is very flat: long chains, rotating methyl groups, loose molecular complexes.'],
        ['每一步的 SCF 或积分格点太粗，力里带着噪声。', 'The SCF or the integration grid is too coarse at each step, so the forces carry noise.'],
        ['优化器猜的曲率（Hessian）不对，步子迈错了方向。', 'The optimiser guessed the curvature (Hessian) badly and steps the wrong way.']
      ],
      fixes: [
        { t: ['把每一步的能量画成曲线（代码台“读输出”会画）。一直在往下降：从最后的结构接着算，多给些步数。', 'Plot the energy of every step (the Code Desk does this when it reads an output). If it was still going down, continue from the last structure with more steps.'], code: {
          orca: '! B3LYP def2-SVP Opt\n%geom MaxIter 500 end      # default max(3N, 50), N = number of atoms\n* xyzfile 0 1 last.xyz', gaussian: '%Chk=job.chk\n# B3LYP/6-31G(d) Opt=(Restart,MaxCycles=200)', pyscf: 'mol_eq = optimize(mf, maxsteps=300)', xtb: '# the last structure is in xtblast.xyz\nxtb xtblast.xyz --opt --cycles 1000', psi4: 'set geom_maxiter 200', nwchem: 'driver\n  maxiter 100\nend', qchem: 'GEOM_OPT_MAX_CYCLES   200',
          vasp: '# shell:\ncp CONTCAR POSCAR\n# INCAR:\nNSW = 200', qe: '&CONTROL\n  nstep = 200\n/\n! paste the last ATOMIC_POSITIONS into the input', cp2k: '&GEO_OPT\n  MAX_ITER 500\n&END GEO_OPT' } },
        { t: ['能量上上下下：先算一次准确的 Hessian，让优化器看清往哪边走。', 'If the energy goes up and down, compute the exact Hessian once so that the optimiser can see the shape of the surface.'], only: ['orca', 'gaussian', 'pyscf', 'psi4'], code: { orca: '%geom\n  Calc_Hess   true\n  Recalc_Hess 10     # again every 10 steps\nend', gaussian: '# B3LYP/6-31G(d) Opt=(RecalcFC=10)', pyscf: "params = {'hessian': True}\nmf.Gradients().optimizer(solver='geomeTRIC').kernel(params)", psi4: 'set full_hess_every 10' } },
        { t: ['VASP：先用共轭梯度（IBRION = 2）走近，再换 IBRION = 1 收尾；让每个离子步的力更准。', 'VASP: approach with conjugate gradients (IBRION = 2), then finish with IBRION = 1, and make the forces at every ionic step more accurate.'], only: ['vasp'], code: { vasp: 'IBRION = 1\nEDIFF  = 1E-6\nNELMIN = 6' } },
        { t: ['能量在最后几位数上抖：收紧 SCF 和格点，去掉力里的噪声。', 'If the energy trembles in the last digits, tighten the SCF and the grid to take the noise out of the forces.'], only: ['orca', 'gaussian', 'pyscf', 'qe'], code: { orca: '! TightSCF DEFGRID3', gaussian: '# B3LYP/6-31G(d) Opt Int=SuperFine   (UltraFine is the default in G16)', pyscf: 'mf.conv_tol = 1e-10\nmf.grids.level = 5', qe: '&ELECTRONS\n  conv_thr = 1.0d-9\n/' } },
        { t: ['把信任半径改小，走得更谨慎。', 'Reduce the trust radius so that the steps are more cautious.'], only: ['cp2k', 'psi4'], code: { cp2k: '&GEO_OPT\n  OPTIMIZER BFGS\n  &BFGS\n    TRUST_RADIUS 0.1     # default 0.25 angstrom\n  &END BFGS\n&END GEO_OPT', psi4: 'set dynamic_level 1   # more cautious after bad steps' } },
        { t: ['换成直角坐标来优化。步数会多，但不会被坏掉的内坐标带偏。', 'Optimise in Cartesian coordinates. It takes more steps, but broken internal coordinates can no longer mislead it.'], last: 1, only: ['orca', 'gaussian', 'psi4'], code: { orca: '! B3LYP def2-SVP COPT', gaussian: '# B3LYP/6-31G(d) Opt=Cartesian', psi4: 'set opt_coordinates cartesian' } }
      ],
      ok: ['ORCA 印出“THE OPTIMIZATION HAS CONVERGED”，Gaussian 印出“Stationary point found”；接着算频率，没有虚频。', 'ORCA prints “THE OPTIMIZATION HAS CONVERGED”, Gaussian prints “Stationary point found”, and a frequency job afterwards shows no imaginary mode.'],
      avoid: ['不要看见“ORCA TERMINATED NORMALLY”就以为优化好了：优化没收敛，ORCA 也会这样结尾。要找 HURRAY 那个框。', 'Do not take “ORCA TERMINATED NORMALLY” as proof. ORCA ends that way even when the optimisation failed. Look for the HURRAY box.'],
      links: [['code/index.html#p-output', '代码台：读输出、画每一步的能量', 'Code Desk: read an output and plot every step'], ['chemistry/computational/index.html#c-pes', '势能面', 'Potential-energy surfaces'], ['reaction/index.html#demo-pes', '动手看：从一个点走到最近的极小点', 'Try it: walk from a point to the nearest minimum']],
      docs: ['orca-opt', 'orca-trouble', 'orcalib-geom', 'gau-opt', 'gau-restart', 'pyscf-geom', 'xtb-opt', 'psi4-opt', 'nw-geom', 'qc-opt', 'vasp-opt', 'qe-trouble', 'qe-input', 'cp2k-geo']
    },
    {
      id: 'opt-wanders', g: 'geom', pick: 1, programs: ['orca', 'gaussian', 'psi4', 'vasp', 'cp2k'],
      title: ['优化时结构越走越怪，甚至散了架', 'The structure drifts away or falls apart during the optimisation'],
      keys: ['优化发散 结构散架 分子爆炸 原子飞走 绕圈 来回走', 'optimization wanders diverges molecule explodes falls apart atoms fly away structure gets worse'],
      what: ['优化器只会顺着算出来的力走。力错了，或者步子太大，它就会把好好的分子拆开；停下来看看是从哪一步开始坏的。', 'The optimiser only follows the forces it is given. If they are wrong, or the steps are too large, it pulls a good molecule apart. Find the step at which it started to go wrong.'],
      causes: [
        ['起始结构不好：原子太近，或者 Å 和 Bohr 弄混了。', 'A bad starting structure: atoms too close, or Å and Bohr mixed up.'],
        ['重原子没有分到基组或赝势。', 'A heavy atom was given no basis functions or no effective core potential.'],
        ['电荷或多重度不对，SCF 停在了别的态上。', 'The charge or multiplicity is wrong, or the SCF settled on another state.'],
        ['内坐标不适合这个结构。', 'The internal coordinates do not suit this structure.']
      ],
      fixes: [
        { t: ['把轨迹放一遍，看哪个原子先动、从第几步开始。', 'Play the trajectory and see which atom moves first and at which step.'] },
        { t: ['查每个元素到底用了什么基组和赝势。缺了就看[[basis-missing]]。', 'Check which basis set and core potential every element really received. If one is missing, see [[basis-missing]].'], only: ['orca', 'gaussian'], code: { orca: '! PrintBasis', gaussian: '# B3LYP/GenECP Opt GFInput' } },
        { t: ['先用便宜的方法（GFN2-xTB 或力场）摆正，再换回正式的方法。', 'Tidy the structure with a cheap method first (GFN2-xTB or a force field), then return to the real one.'], code: { orca: '! XTB2 Opt', '*': 'xtb mol.xyz --opt     # then start from xtbopt.xyz' } },
        { t: ['步子改小。', 'Take smaller steps.'], code: { orca: '%geom Trust -0.1 end      # fixed at 0.1 bohr, default -0.3', gaussian: '# B3LYP/6-31G(d) Opt=(MaxStep=10)   (0.10 bohr, default 30)', psi4: 'set dynamic_level 1', vasp: 'IBRION = 2\nPOTIM  = 0.1             ! default 0.5', cp2k: '&BFGS\n  TRUST_RADIUS 0.1\n&END BFGS' } }
      ],
      ok: ['能量每一步都在降，键没有断，分子还是原来那个分子。', 'The energy falls at every step, no bond breaks, and it is still the same molecule.'],
      avoid: ['不要直接从散了架的最后一个结构接着算，退回到变坏之前那一步。', 'Do not continue from the broken last structure. Go back to the step before it went wrong.'],
      links: [['workbench/index.html#build', '计算工作台：打开和编辑结构', 'Workbench: open and edit structures'], ['models/index.html#xtb', '在线用 xTB 先优化一遍', 'Pre-optimise online with xTB']],
      docs: ['orcalib-errors', 'orca-trouble', 'orca-opt', 'gau-opt', 'psi4-opt', 'vasp-potim', 'cp2k-geo'], then: ['opt-step-limit']
    },
    {
      id: 'internal-coordinates', g: 'geom', programs: ['gaussian', 'orca', 'psi4'],
      title: ['内坐标出错（键角接近 180°）', 'The internal coordinates broke down (an angle near 180°)'],
      keys: ['内坐标报错 直线分子 二面角失效 l103', 'error in internal coordinate system linear angle in bend tors formbx had a problem l103 algerror redundant internal coordinates'],
      patterns: [['gaussian', 3, 'Error in internal coordinate system', /Error in internal coordinate system/], ['gaussian', 3, 'FormBX had a problem', /FormBX had a problem/], ['gaussian', 3, 'Linear angle in', /Linear angle in (?:Bend|Tors)\./], ['gaussian', 2, 'Tors failed for dihedral', /Tors failed for dihedral/], ['psi4', 3, 'AlgError', /\bAlgError\b/]],
      what: ['优化时用键长、键角、二面角来描述结构。三个原子快要排成一条直线时，二面角就没有定义了，程序走到这里会停下。', 'The optimiser describes the structure by bond lengths, angles and dihedrals. When three atoms come close to a straight line a dihedral is no longer defined, and the program stops there.'],
      causes: [['分子里有炔、腈、累积双键，或者金属两侧接近直线的配体。', 'The molecule has an alkyne, a nitrile, cumulated double bonds or a nearly linear metal–ligand arrangement.'], ['优化途中某个键角被拉直了。', 'An angle straightened out along the way.']],
      fixes: [
        { t: ['从最后的结构重新开一个作业。程序会按新的结构重新选坐标，常常就过去了。', 'Start a new job from the last structure. The program picks new coordinates for it, which often is enough.'], code: { gaussian: '%OldChk=job.chk\n%Chk=job2.chk\n# B3LYP/6-31G(d) Opt Geom=AllCheck Guess=Read', orca: '* xyzfile 0 1 last.xyz', psi4: '# paste the last geometry into the molecule block\noptimize("b3lyp")' } },
        { t: ['还不行，就用直角坐标优化。', 'If not, optimise in Cartesian coordinates.'], code: { gaussian: '# B3LYP/6-31G(d) Opt=Cartesian', orca: '! COPT', psi4: 'set opt_coordinates cartesian' } }
      ],
      ok: ['优化接着往下走，键角附近不再报错。', 'The optimisation carries on past that angle without an error.'],
      avoid: ['不要为了躲开直线把分子硬掰弯，那会改变你要找的结构。', 'Do not bend the molecule by force to avoid the straight line. That changes the structure you are looking for.'],
      links: [['chemistry/computational/index.html#c-pes', '势能面和坐标', 'Potential-energy surfaces and coordinates']],
      docs: ['psi4-opt', 'gau-opt', 'gau-geom', 'gau-restart', 'orca-opt'], then: ['opt-step-limit']
    },
    {
      id: 'atoms-too-close', g: 'geom', programs: ['gaussian', 'orca', 'pyscf', 'vasp', 'cp2k'],
      title: ['两个原子叠在一起，或者靠得太近', 'Two atoms overlap or sit too close'],
      keys: ['原子重叠 距离太近 坐标重复 单位弄错', 'atoms too close overlapping small interatomic distances ill geometry distance matrix duplicate atoms bohr angstrom'],
      patterns: [['gaussian', 3, 'Small interatomic distances encountered', /Small interatomic distances encountered/, { more: 1 }], ['gaussian', 3, 'Problem with the distance matrix', /Problem with the distance matrix/], ['pyscf', 3, 'Ill geometry', /RuntimeError: Ill geometry/], ['pyscf', 2, 'have the same coordinates', /Atoms \[.*\] have the same coordinates/], ['vasp', 2, 'The distance between some ions is very small', /distance between some ions is very small/], ['cp2k', 3, 'Geometry check failed due to close atomic contacts', /Geometry check failed due to close atomic contacts/], ['cp2k', 3, 'EMAX_SPLINE too small', /GEOMETRY wrong or EMAX_SPLINE too small/]],
      then: ['scf-not-converged', 'vasp-diagonalisation', 'qe-diagonalisation', 'opt-wanders', 'md-blows-up'],
      what: ['输入的坐标里有两个原子几乎在同一个位置。分子里最短的键也有 0.74 Å（H₂），比这还近就一定是坐标出了错。', 'Two atoms in your coordinates sit at almost the same place. Even the shortest bond in a molecule is 0.74 Å (H₂), so anything closer means the coordinates are wrong.'],
      causes: [
        ['Å 和 Bohr 弄混了，或者分数坐标当成了直角坐标。', 'Å and Bohr were mixed up, or fractional coordinates were read as Cartesian.'],
        ['CIF 里有无序结构：同一个原子写了两个可能的位置。', 'The CIF file has disorder: two possible positions are listed for the same atom.'],
        ['复制、镜像或做超胞时，多出一份重复的原子。', 'Copying, mirroring or building a supercell left duplicate atoms.'],
        ['晶胞太小，和隔壁镜像里的原子撞上了。', 'The cell is too small and atoms run into their periodic images.']
      ],
      fixes: [
        { t: ['用看图软件打开程序实际读进去的坐标，不是你以为给它的那份。', 'Open the coordinates the program actually read, not the ones you think you gave it.'] },
        { t: ['把长度单位写明白。', 'State the unit of length.'], code: { orca: '! Bohrs            # only if the numbers are in bohr; default is angstrom', gaussian: '# HF/3-21G Units=AU    (only if the numbers are in bohr)', pyscf: "mol.unit = 'Bohr'      # default 'Angstrom'", vasp: 'Direct             ! fractional; write Cartesian for angstrom', cp2k: '&COORD\n  SCALED F         # T for fractional coordinates\n&END COORD' } },
        { t: ['无序的晶体结构，每个位置只留一套原子。', 'In a disordered crystal structure keep only one set of atoms for each site.'] }
      ],
      ok: ['看图软件里没有叠在一起的原子，最短的距离像一根正常的键。', 'No atoms overlap in the viewer, and the shortest distance looks like a normal bond.'],
      avoid: ['不要关掉几何检查硬算（CP2K 的 GEO_CHECK），后面只会以更难懂的方式出错。', 'Do not switch the geometry check off to push on (GEO_CHECK in CP2K). It will only fail later in a way that is harder to read.'],
      links: [['workbench/index.html#build', '计算工作台：量距离、删重复原子', 'Workbench: measure distances, remove duplicates'], ['workbench/index.html#crystal', '晶体和超胞', 'Crystals and supercells']],
      docs: ['cp2k-trouble', 'pyscf-mole', 'orca-coords', 'gau-molspec', 'vasp-custodian']
    },
    {
      id: 'freq-not-stationary', g: 'geom', pick: 1, programs: ['gaussian', 'xtb'],
      title: ['优化说收敛了，频率却说没到驻点', 'The optimisation converged, but the frequency job says it did not'],
      keys: ['频率不收敛 位移 NO 驻点', 'frequency job not converged stationary point displacement no converged? opt freq disagree hessian on incompletely optimized geometry'],
      patterns: [['xtb', 1, 'Hessian on incompletely optimized geometry', /Hessian on incompletely optimized geometry/]],
      what: ['优化用的是估计的 Hessian，频率算的是准确的 Hessian，两边给出的“还差多远”就可能不一样。以频率那一步为准：它说没到，就是没到。', 'The optimisation uses an estimated Hessian and the frequency job an exact one, so they can disagree about how far there is to go. Believe the frequency job: if it says you are not there, you are not.'],
      causes: [['势能面很平，力很小，位移却还不小。', 'The surface is flat: the force is tiny while the displacement is not.'], ['两步用的积分格点或方法不一样。', 'The two steps used different grids or methods.']],
      fixes: [
        { t: ['从频率那一步接着优化。准确的 Hessian 已经有了，通常几步就到。', 'Continue the optimisation from the frequency job. The exact Hessian is already there, so it usually takes only a few steps.'], code: { gaussian: '%Chk=job.chk\n# B3LYP/6-31G(d) Opt=ReadFC Freq Geom=AllCheck Guess=Read', xtb: 'xtb mol.xyz --ohess tight' } },
        { t: ['还是不一致：换更密的格点。这一组里所有的计算都要用同一个格点。', 'If they still disagree, use a finer grid, and use the same grid for every calculation in the set.'], only: ['gaussian'], code: { gaussian: '# B3LYP/6-31G(d) Opt=Tight Freq Int=SuperFine   (UltraFine is the default in G16)' } }
      ],
      ok: ['频率输出里四行都是 YES，并印出“Stationary point found”。', 'All four lines in the frequency output say YES, followed by “Stationary point found”.'],
      avoid: ['不要只数虚频的个数就放心。没到驻点时，虚频个数对了，频率和自由能也还是错的。', 'Do not be reassured by the right number of imaginary modes. Away from a stationary point the frequencies and free energies are still wrong.'],
      links: [['code/index.html#p-output', '代码台：读频率和热化学', 'Code Desk: read frequencies and thermochemistry']],
      docs: ['gau-freqfaq', 'gau-opt', 'xtb-hess'], then: ['imaginary-small']
    },
    {
      id: 'vasp-ionic-steps', g: 'geom', programs: ['vasp'],
      title: ['VASP 的离子步走不下去（ZBRENT、BRIONS）', 'VASP’s ionic steps get stuck (ZBRENT, BRIONS)'],
      keys: ['ZBRENT 报错 弛豫 离子步', 'zbrent fatal error in bracketing brions problems potim should be increased relaxation ionic'],
      patterns: [['vasp', 3, 'ZBRENT: fatal', /ZBRENT: fatal (?:error in bracketing|internal in)/], ['vasp', 2, 'BRIONS problems: POTIM should be increased', /BRIONS problems: POTIM should be increased/]],
      what: ['共轭梯度沿着一个方向找能量最低的点，这次没找到：算出来的能量和力互相对不上。多半是电子步收得不够紧，或者步长不合适。', 'Conjugate gradients look for the lowest energy along one direction and failed to find it, because the energies and forces did not agree. Usually the electronic steps are not converged tightly enough, or the step size is wrong.'],
      causes: [['EDIFF 太松，力里有噪声。', 'EDIFF is too loose, so the forces are noisy.'], ['已经离极小点很近，噪声比信号还大。', 'The structure is already close to the minimum and noise exceeds the signal.'], ['POTIM 不合适。', 'POTIM does not suit the system.']],
      fixes: [
        { t: ['从最后的结构重新开始。', 'Restart from the last structure.'], code: { vasp: '# shell:\ncp CONTCAR POSCAR' } },
        { t: ['让每一步的力更准。', 'Make the forces at each step more accurate.'], code: { vasp: 'EDIFF  = 1E-6      ! default 1E-4\nNELMIN = 6' } },
        { t: ['离极小点很近时换准牛顿法；离得远就用共轭梯度，POTIM 按 OUTCAR 里的 trialstep 调。', 'Close to the minimum, use the quasi-Newton method. Far from it, keep conjugate gradients and adjust POTIM with the trialstep printed in OUTCAR.'], code: { vasp: 'IBRION = 1\nPOTIM  = 0.5       ! BRIONS asks for more: increase it' } }
      ],
      ok: ['OSZICAR 里 E0 一步步变低，最后印出“reached required accuracy”。', 'E0 in OSZICAR falls step by step and the run ends with “reached required accuracy”.'],
      avoid: ['不要靠把 EDIFFG 放松来过关。', 'Do not pass the test by loosening EDIFFG.'],
      links: [['dft/index.html#c-solids', '固体的结构优化和状态方程', 'Relaxing solids and equations of state']],
      docs: ['vasp-opt', 'vasp-ediff', 'vasp-potim', 'vasp-custodian'], then: ['opt-step-limit']
    },
    {
      id: 'vasp-symmetry', g: 'geom', programs: ['vasp'],
      title: ['VASP 的对称性判断出错（POSMAP、SGRCON、PRICELV）', 'VASP’s symmetry analysis failed (POSMAP, SGRCON, PRICELV)'],
      keys: ['对称性报错 SYMPREC', 'posmap sgrcon invgrp pricelv symprec symmetry equivalent atom not found rotation matrix was not found'],
      patterns: [['vasp', 3, 'POSMAP', /POSMAP internal error/], ['vasp', 3, 'internal error in subroutine', /internal error in subroutine (?:SGRCON|INVGRP|PRICEL)/], ['vasp', 3, 'PRICELV: current lattice', /PRICELV: current lattice and primitive lattice are incommensurate/], ['vasp', 3, 'rotation matrix was not found', /rotation matrix was not found \(increase\s+SYMPREC\)/]],
      what: ['VASP 从 POSCAR 里认出了一种对称性，转了一圈却发现有原子对不上。坐标的小数位太少，或者结构只是“差不多对称”，都会这样。', 'VASP recognised a symmetry in POSCAR, applied it, and found that some atoms did not match. Too few decimals in the coordinates, or a structure that is only nearly symmetric, will do that.'],
      causes: [['坐标只写了三四位小数，1/3 写成了 0.333。', 'Coordinates have only three or four decimals, such as 0.333 for 1/3.'], ['晶格常数有很小的偏差，六方不够六方。', 'The lattice constants are slightly off, so a hexagonal cell is not quite hexagonal.']],
      fixes: [
        { t: ['把坐标写够位数（0.33333333），或者用标准化工具重新导出一遍。', 'Write enough digits (0.33333333), or export the cell again after standardising it.'] },
        { t: ['调判断对称的精度：先放宽一档，不行再收紧。', 'Adjust the tolerance for recognising symmetry: loosen it by one step first, then try tightening it.'], code: { vasp: 'SYMPREC = 1E-4     ! default 1E-5; then try 1E-6' } },
        { t: ['最后才关掉对称性。计算会变慢，要比较的几个结构也得用同样的设置。', 'Switch symmetry off only as a last step. It is slower, and structures you compare need the same setting.'], last: 1, code: { vasp: 'ISYM = 0' } }
      ],
      ok: ['OUTCAR 里报告的空间群和你预期的一样。', 'The space group reported in OUTCAR is the one you expect.'],
      avoid: ['不要一出错就关对称性，先查坐标。', 'Do not switch symmetry off at the first error. Check the coordinates first.'],
      links: [['workbench/index.html#crystal', '计算工作台：晶胞和对称性', 'Workbench: cells and symmetry'], ['group-theory/index.html#c-crystals', '晶体的对称性和空间群', 'Crystal symmetry and space groups']],
      docs: ['vasp-symprec', 'vasp-isym', 'vasp-custodian']
    },
    {
      id: 'solvent-optimisation', g: 'geom', pick: 1, programs: ['orca', 'gaussian', 'xtb'],
      title: ['加了隐式溶剂，优化就收不了尾', 'With implicit solvent the optimisation will not finish'],
      keys: ['溶剂模型 优化失败 CPCM SMD 空腔', 'implicit solvent optimisation fails cpcm smd cavity continuum solvation geometry does not converge'],
      what: ['隐式溶剂把分子放进一个空腔，表面上铺一层电荷。原子一动，空腔就跟着变；老的空腔做法会让能量一跳一跳，优化器就找不到底。', 'Implicit solvent places the molecule in a cavity whose surface carries charges. When atoms move the cavity changes too, and older cavity schemes make the energy jump, so the optimiser never finds the bottom.'],
      causes: [['用了会跳的旧空腔（ORCA 5 以前默认的 GEPOL 表面）。', 'An older, jumpy cavity is in use (the GEPOL surface that was the default before ORCA 5).'], ['势能面本来就很平，溶剂让它更平。', 'The surface was flat to begin with and the solvent makes it flatter.'], ['气相里和溶液里最稳定的结构不是同一个，起点选错了。', 'The most stable structures in the gas phase and in solution differ, and the wrong one was used as the start.']],
      fixes: [
        { t: ['先在气相里优化好，再从那个结构开始加溶剂。', 'Optimise in the gas phase first, then add the solvent starting from that structure.'] },
        { t: ['确认用的是平滑的空腔。', 'Make sure the smooth cavity is in use.'], only: ['orca', 'gaussian'], code: { orca: '! CPCM(water)\n%cpcm\n  surfacetype vdw_gaussian   # default since ORCA 5\nend', gaussian: '# B3LYP/6-31G(d) Opt SCRF=(SMD,Solvent=Water)   (smooth by default in G16)' } },
        { t: ['离子对和两性离子反过来：它们在气相里会交换质子，要一开始就带着溶剂优化。', 'Ion pairs and zwitterions are the opposite case: in the gas phase they swap a proton, so keep the solvent on from the start.'], code: { orca: '! CPCM(water) Opt', gaussian: '# B3LYP/6-31G(d) Opt SCRF=(SMD,Solvent=Water)', xtb: 'xtb mol.xyz --opt --alpb water' } },
        { t: ['有明确氢键的地方，放一两个真的溶剂分子进去，再套上隐式溶剂。', 'Where a specific hydrogen bond matters, add one or two real solvent molecules and keep the implicit solvent around them.'] }
      ],
      ok: ['优化收敛，溶剂里的频率也没有大的虚频。', 'The optimisation converges, and frequencies computed in the solvent show no large imaginary mode.'],
      avoid: ['气相优化的结构加上溶剂单点是常见的简化，可以用，但要写明白；别和溶剂里优化的结果混着比。', 'A solvent single point on a gas-phase structure is a common shortcut. It is fine if you say so, but do not mix it with structures optimised in solvent.'],
      links: [['em/index.html#c-solvation', '连续介质溶剂模型', 'Continuum solvation models'], ['em/index.html#demo-cosmo', '动手看：表面电荷怎样算溶剂化', 'Try it: how surface charges give solvation']],
      docs: ['orca-solv', 'orcalib-errors', 'gau-scrf', 'xtb-opt'], then: ['opt-step-limit', 'imaginary-small']
    },
    {
      id: 'crest-topology', g: 'geom', programs: ['crest', 'xtb'],
      title: ['CREST 一开始就停：连接方式变了', 'CREST stops at the start: the bonding changed'],
      keys: ['CREST 报错 拓扑改变 构象搜索', 'crest topology change initial geometry optimization failed noreftopo trial mtd did not converge conformer search'],
      patterns: [['crest', 3, 'A topology change was seen in the initial geometry optimization', /A topology change was seen in the initial geometry optimization/], ['crest', 3, 'Initial geometry optimization failed!', /Initial geometry optimization failed!/], ['crest', 3, 'Automatic MTD settings check failed', /Automatic MTD settings check failed/], ['crest', 2, 'did not converge!', /Trial MTD\s+\d+ did not converge!/, { ok: 'Trial MTD' }]],
      what: ['CREST 先用 xTB 把你给的结构优化一遍，发现有键断了或者成了新键。它怕接下来搜的是另一个分子，所以停下来问你。', 'CREST first optimises your structure with xTB and found that a bond broke or a new one formed. It stops and asks, because the search would otherwise explore a different molecule.'],
      causes: [['起始结构太粗糙，优化时原子重新连了。', 'The starting structure is rough and the atoms reconnected during the optimisation.'], ['电荷没有写，或者写错了。', 'The charge was missing or wrong.'], ['离子对在气相里交换了质子。', 'An ion pair swapped a proton in the gas phase.'], ['这个体系 xTB 本身就描述得不好。', 'xTB itself describes this system badly.']],
      fixes: [
        { t: ['看 crestopt.log.xyz（或 xtbopt.log）里哪根键变了，再检查电荷。', 'See which bond changed in crestopt.log.xyz (or xtbopt.log), then check the charge.'] },
        { t: ['先单独优化，确认结构是对的，再交给 CREST。带电的分子加上溶剂。', 'Optimise it on its own first, confirm the structure, then hand it to CREST. Use a solvent for charged molecules.'], code: { crest: 'xtb mol.xyz --opt --chrg 1 --alpb water\ncrest xtbopt.xyz --chrg 1 --alpb water', xtb: 'xtb mol.xyz --opt --chrg 1 --alpb water' } },
        { t: ['xTB 老是把它拆开，就换成固定连接方式的力场来搜。', 'If xTB keeps taking it apart, search with a force field that fixes the bonding.'], code: { crest: 'crest mol.xyz --gfnff' } },
        { t: ['确认变化是合理的，才让它跳过检查。', 'Skip the check only once you are sure the change is acceptable.'], last: 1, code: { crest: 'crest mol.xyz --noreftopo' } }
      ],
      ok: ['CREST 印出“Geometry successfully optimized”，接着开始采样；得到的构象连接方式都和原来一样。', 'CREST prints “Geometry successfully optimized” and starts sampling, and all conformers keep the original bonding.'],
      avoid: ['不要第一次报错就加 --noreftopo，你可能会得到一堆别的分子的“构象”。', 'Do not add --noreftopo at the first error, or you may collect conformers of another molecule.'],
      links: [['workbench/index.html#conf', '计算工作台：生成和归类构象', 'Workbench: generate and cluster conformers'], ['code/index.html#ensemble', '比较构象的自由能', 'Compare conformers by free energy']],
      docs: ['crest-src', 'crest-kw', 'xtb-opt']
    },

    // ── 虚频和过渡态 ───────────────────────────────────────────────────────
    {
      id: 'imaginary-small', g: 'freq', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'xtb', 'psi4', 'vasp'],
      title: ['剩下一个很小的虚频（几十 cm⁻¹）', 'One small imaginary frequency is left (tens of cm⁻¹)'],
      keys: ['小虚频 虚频去不掉 负频率 几十波数', 'small imaginary frequency negative frequency tiny imaginary mode will not go away below 100 cm-1'],
      what: ['虚频表示沿这个方向挪一挪，能量还会降。几十 cm⁻¹ 的小虚频常常不是真的：势能面太平，数值噪声就够把它变成负的。', 'An imaginary frequency means the energy still falls along that direction. One of a few tens of cm⁻¹ is often not real: the surface is so flat that numerical noise is enough to turn it negative.'],
      causes: [
        ['结构还差一点点没到极小点。', 'The structure is not quite at the minimum yet.'],
        ['积分格点或者 SCF 收得不够紧。', 'The integration grid or the SCF is not tight enough.'],
        ['甲基转动、分子之间的滑动，本来就几乎不要能量。', 'Rotating a methyl group or sliding two molecules past each other costs almost no energy.'],
        ['隐式溶剂的空腔带来的不连续。', 'The implicit-solvent cavity adds small jumps.']
      ],
      fixes: [
        { t: ['从现在的结构再优化一遍，标准收紧，格点加密，再算频率。', 'Optimise again from this structure with tighter criteria and a finer grid, then recompute the frequencies.'], code: { orca: '! TightOpt TightSCF DEFGRID3 Freq', gaussian: '%Chk=job.chk\n# B3LYP/6-31G(d) Opt=(Tight,ReadFC) Freq Int=SuperFine Geom=AllCheck Guess=Read   (UltraFine is the default in G16)', pyscf: "mf.grids.level = 5\nmf.conv_tol = 1e-10\nparams = {'convergence_gmax': 1e-4, 'convergence_grms': 5e-5}\nmol_eq = mf.Gradients().optimizer(solver='geomeTRIC').kernel(params)", xtb: 'xtb mol.xyz --ohess vtight', psi4: 'set g_convergence gau_tight\nset full_hess_every 10', vasp: 'EDIFF  = 1E-8\nEDIFFG = -0.001\nPREC   = Accurate' } },
        { t: ['还在：在看图软件里播放这个振动，沿着它把原子推开一点，两个方向各优化一次。', 'Still there? Play the vibration in a viewer, push the atoms a little along it, and optimise once in each direction.'], code: { orca: '# writes one frame per step of the vibration (mode 6)\norca_pltvib job.out 6', xtb: '# xtb writes the displaced structure for you\nxtb xtbhess.xyz --ohess vtight' } },
        { t: ['换更密的格点，虚频还是只有几个波数、能量也不再变：可以留着，但要在文章里写明，并说清低频模式怎样处理（准谐近似）。', 'If it stays at a few cm⁻¹ with an even finer grid and the energy no longer changes, you may keep it. Say so in the paper, and say how you treated low modes (quasi-harmonic).'], last: 1 }
      ],
      ok: ['频率全是正的，能量和推开之前相比没有升高。', 'All frequencies are positive and the energy is no higher than before the push.'],
      avoid: ['不要把虚频直接从列表里删掉，或者改成正数，再去算自由能。低频模式对熵的影响最大。', 'Do not simply delete the mode or flip its sign before computing a free energy. Low modes dominate the entropy.'],
      links: [['code/index.html#p-output', '代码台：低频怎样影响自由能（准谐近似）', 'Code Desk: how low modes change the free energy'], ['dft/index.html#demo-grid', '积分格点带来的噪声', 'Noise from the integration grid']],
      docs: ['orca-trouble', 'orcalib-errors', 'orca-grid', 'orca-freq', 'orca-vib', 'gau-opt', 'gau-freqfaq', 'pyscf-geom', 'xtb-hess', 'psi4-opt', 'vasp-imag']
    },
    {
      id: 'imaginary-large', g: 'freq', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'xtb', 'psi4', 'vasp'],
      title: ['想找极小点，却有一个大虚频（几百 cm⁻¹）', 'You wanted a minimum but have a large imaginary frequency (hundreds of cm⁻¹)'],
      keys: ['大虚频 不是极小点 鞍点 平面结构', 'large imaginary frequency not a minimum saddle point planar symmetric structure hundreds cm-1'],
      what: ['这不是噪声：优化停在了一个鞍点上，而不是谷底。常见的一种是起始结构太对称（比如画成平面的联苯）：离开平面的方向上受力正好是零，优化器看不见。', 'This is not noise. The optimisation stopped on a saddle point, not in a valley. A common case is a start that was too symmetric, such as a planar biphenyl: the force out of the plane is exactly zero, so the optimiser cannot see it.'],
      causes: [
        ['起始结构太对称，或者开着对称性。', 'The start was too symmetric, or symmetry was switched on.'],
        ['优化根本没有收敛。', 'The optimisation did not actually converge.'],
        ['电子态不对，势能面也就不是那一张。', 'The electronic state is wrong, so this is the wrong surface.']
      ],
      fixes: [
        { t: ['播放这个振动。它会告诉你分子想往哪里去。', 'Play the vibration. It shows where the molecule wants to go.'] },
        { t: ['沿着它推开一小段（0.1 Å 左右），关掉对称性，重新优化。', 'Push the atoms a short way along it (about 0.1 Å), switch symmetry off and optimise again.'], code: { orca: '# pick a displaced frame from the vibration, then:\n! Opt Freq\n* xyzfile 0 1 pushed.xyz', gaussian: '# B3LYP/6-31G(d) Opt Freq NoSymm', pyscf: 'mol.symmetry = False', xtb: 'xtb xtbhess.xyz --ohess', psi4: 'molecule {\n  symmetry c1\n  0 1\n  ...\n}', vasp: '! displace along the f/i eigenvector in OUTCAR, then\nISYM = 0' } },
        { t: ['一次有好几个大虚频：先推最大的那个，优化完再看剩下的。只剩一个很小的，看[[imaginary-small]]。', 'Several at once: push along the largest one first, optimise, then look at what is left. If only a small one remains, see [[imaginary-small]].'] }
      ],
      ok: ['新结构能量更低，频率全是正的。', 'The new structure is lower in energy and all frequencies are positive.'],
      avoid: ['不要用这个结构的自由能：它不是一个稳定的分子，算出来的热力学量没有意义。', 'Do not use the free energy of this structure. It is not a stable molecule, so the thermochemistry means nothing.'],
      links: [['reaction/index.html#c-pes', '极小点和鞍点', 'Minima and saddle points'], ['group-theory/index.html#c-vibrations', '对称性和振动', 'Symmetry and vibrations']],
      docs: ['orcalib-errors', 'orca-trouble', 'xtb-hess', 'gau-opt', 'pyscf-geom', 'psi4-opt', 'vasp-imag']
    },
    {
      id: 'ts-many-imaginary', g: 'freq', pick: 1, programs: ['orca', 'gaussian', 'psi4', 'xtb'],
      title: ['过渡态有两个或更多虚频', 'The transition state has two or more imaginary frequencies'],
      keys: ['过渡态 两个虚频 多个虚频 高阶鞍点', 'transition state two imaginary frequencies second-order saddle higher order saddle ts'],
      what: ['真正的过渡态只有一个虚频：只沿反应方向往下，其余方向都往上。多出来的虚频说明还有别的方向没有走到底。', 'A true transition state has exactly one imaginary frequency: downhill along the reaction, uphill in every other direction. Extra ones mean some other direction is not yet relaxed.'],
      causes: [
        ['多出来的那个很小：甲基转动或者数值噪声。', 'The extra one is small: a methyl rotation, or numerical noise.'],
        ['多出来的那个很大：初始结构离过渡态还远，或者太对称。', 'The extra one is large: the start was far from the transition state, or too symmetric.']
      ],
      fixes: [
        { t: ['一个一个播放，认出哪个是反应（正在成键、断键），哪个是多余的。', 'Play them one by one. Find the one that is the reaction (bonds forming and breaking) and the one that is not.'] },
        { t: ['沿多余的那个方向推开一点，再重新找过渡态。', 'Push the structure a little along the unwanted one and search for the transition state again.'], code: { orca: '! OptTS Freq\n%geom\n  Calc_Hess   true\n  Recalc_Hess 5\nend', gaussian: '# B3LYP/6-31G(d) Opt=(TS,CalcFC,NoEigenTest) Freq', psi4: 'set opt_type ts\nset full_hess_every 5', '*': '# push along the unwanted mode in a viewer first' } },
        { t: ['多出来的只有几十 cm⁻¹：收紧优化标准，加密格点。', 'If the extra one is only a few tens of cm⁻¹, tighten the optimisation and refine the grid.'], only: ['orca', 'gaussian'], code: { orca: '! OptTS TightOpt DEFGRID3 Freq', gaussian: '# B3LYP/6-31G(d) Opt=(TS,CalcFC,Tight,NoEigenTest) Freq Int=SuperFine   (UltraFine is the default in G16)' } }
      ],
      ok: ['只剩一个虚频，播放出来就是你要的反应；IRC 两头连着反应物和产物。', 'One imaginary frequency is left, it looks like your reaction, and the IRC connects reactant and product.'],
      avoid: ['不要拿有两个虚频的结构算能垒，它不是能量最低的那条路上的最高点。', 'Do not compute a barrier from a structure with two. It is not the highest point of the lowest path.'],
      links: [['reaction/index.html#c-paths', '找过渡态：NEB、爬坡像和 IRC', 'Finding transition states: NEB, climbing image and IRC'], ['models/index.html#xtb', '在线找过渡态并跑 IRC', 'Find a transition state online and run the IRC']],
      docs: ['orca-ts', 'orca-trouble', 'gau-opt', 'psi4-opt', 'xtb-hess']
    },
    {
      id: 'ts-no-imaginary', g: 'freq', pick: 1, programs: ['orca', 'gaussian', 'psi4'],
      title: ['过渡态搜索结束了，却一个虚频都没有', 'The transition-state search ended, but nothing is imaginary'],
      keys: ['过渡态 没有虚频 滑回反应物 找不到过渡态', 'transition state no imaginary frequency fell back to reactant product ts search failed found minimum'],
      what: ['搜索滑进了谷里，你手上是反应物、产物或者一个中间体。多半是起点离真正的过渡态太远，或者一开始的 Hessian 里没有往下弯的方向。', 'The search slid into a valley, so you have the reactant, the product or an intermediate. Usually the start was too far from the real transition state, or the initial Hessian had no downward direction.'],
      causes: [
        ['初始结构更像反应物或产物。', 'The starting structure looked more like the reactant or the product.'],
        ['用的是估计的 Hessian，看不出反应方向。', 'An estimated Hessian was used, which cannot see the reaction direction.'],
        ['能垒很低或根本没有：有些反应就是没有过渡态。', 'The barrier is tiny or absent. Some reactions simply have no transition state.']
      ],
      fixes: [
        { t: ['先沿正在变化的那根键做一次松弛扫描，拿能量最高的一点当起点。', 'Scan the bond that changes, relaxing everything else, and start from the highest point.'], code: { orca: '! B3LYP def2-SVP ScanTS\n%geom Scan\n  B 0 5 = 3.0, 1.5, 16    # atoms count from 0\nend end', gaussian: '# B3LYP/6-31G(d) Opt=ModRedundant\n...\nB 1 6 S 15 -0.10', '*': '# scan with the program of your choice, then start from the highest point' } },
        { t: ['或者给出反应物和产物，让 NEB 在中间找。', 'Or give the reactant and the product and let NEB search between them.'], only: ['orca', 'gaussian'], code: { orca: '! B3LYP def2-SVP NEB-TS Freq\n%neb\n  neb_end_xyzfile "product.xyz"\nend\n* xyzfile 0 1 reactant.xyz', gaussian: '# B3LYP/6-31G(d) Opt=QST2 Freq     (same atom order in both)' } },
        { t: ['从这个起点找过渡态时，一开始就算准确的 Hessian。', 'When you search from there, compute the exact Hessian at the first step.'], code: { orca: '! OptTS Freq\n%geom Calc_Hess true end', gaussian: '# B3LYP/6-31G(d) Opt=(TS,CalcFC,NoEigenTest) Freq', psi4: 'set opt_type ts\nset full_hess_every 0' } }
      ],
      ok: ['正好一个虚频，播放出来是正在成键、断键。', 'Exactly one imaginary frequency, and it shows the bonds forming and breaking.'],
      avoid: ['扫描曲线一路往下、没有峰，就不要硬找。先想想这个反应是不是本来就没有势垒。', 'If the scan goes downhill all the way without a peak, do not force it. Ask first whether this reaction has a barrier at all.'],
      links: [['reaction/index.html#demo-neb', '动手看：NEB 怎样爬上鞍点', 'Try it: how NEB climbs to the saddle'], ['workbench/index.html#path', '计算工作台：写扫描、NEB 和过渡态的输入', 'Workbench: inputs for scans, NEB and transition states'], ['models/index.html#xtb', '在线找过渡态', 'Find a transition state online']],
      docs: ['orca-ts', 'orca-neb', 'orca-opt', 'gau-opt', 'psi4-opt']
    },
    {
      id: 'ts-wrong-mode', g: 'freq', pick: 1, programs: ['orca', 'gaussian', 'xtb'],
      title: ['找到的过渡态不是想要的那个反应', 'The transition state belongs to a different reaction'],
      keys: ['过渡态不对 虚频方向不对 IRC 连不上 甲基转动', 'wrong transition state wrong mode irc connects wrong minima methyl rotation following wrong eigenvector'],
      what: ['虚频的个数对了，运动却不对：可能是甲基在转，或者是另一个质子在跳。过渡态搜索默认跟着最低的那个方向走，那不一定是你要的反应。', 'The count is right but the motion is not: a methyl group turns, or another proton jumps. The search follows the lowest mode by default, which need not be your reaction.'],
      causes: [['起始结构里，别的方向弯得更厉害。', 'Another direction curved more strongly at the starting structure.'], ['有更低的一条路，搜索走了那一条。', 'There is a lower path and the search took it.']],
      fixes: [
        { t: ['跑一次 IRC，从过渡态往两边走，看它连着哪两个极小点。这是唯一能下结论的检查。', 'Run an IRC: walk down both sides and see which two minima it connects. That is the only check that settles it.'], code: { orca: '! B3LYP def2-SVP Freq IRC', gaussian: '%Chk=ts.chk\n# B3LYP/6-31G(d) IRC=(RCFC,MaxPoints=30) Geom=AllCheck Guess=Read', '*': '# push along the mode in both directions and optimise' } },
        { t: ['指定要跟哪个方向：给出那根键，或者模式的编号。', 'Name the direction to follow: give the bond, or the number of the mode.'], only: ['orca'], code: { orca: '! OptTS\n%geom\n  Calc_Hess true\n  TS_Mode {B 0 5} end     # or {M 1}: the second-lowest mode\nend' } },
        { t: ['先冻住反应的那几根键优化其余部分，再放开找过渡态。', 'Freeze the reacting bonds and relax the rest, then release them and search again.'], only: ['orca', 'gaussian'], code: { orca: '%geom\n  Constraints\n    {B 0 5 C}\n  end\nend', gaussian: '# B3LYP/6-31G(d) Opt=ModRedundant\n...\nB 1 6 F' } }
      ],
      ok: ['IRC 的两头优化以后，就是你的反应物和产物。', 'Both ends of the IRC, once optimised, are your reactant and product.'],
      avoid: ['不要只凭“有一个虚频”就写进文章。', 'Do not publish a transition state on the strength of “one imaginary frequency” alone.'],
      links: [['reaction/index.html#demo-irc', '动手看：IRC 往两边下山', 'Try it: an IRC walks down both sides'], ['reaction/index.html#c-paths', '找过渡态的几种办法', 'Ways to find transition states']],
      docs: ['orca-irc', 'orca-ts', 'orcalib-geom', 'gau-irc', 'gau-opt']
    },
    {
      id: 'ts-eigenvalues', g: 'freq', programs: ['gaussian'],
      title: ['过渡态优化中途停下：负本征值个数不对', 'The transition-state search stopped: wrong number of negative eigenvalues'],
      keys: ['负本征值 过渡态优化报错 l103', 'wrong number of negative eigenvalues desired actual opt=ts l103 eigentest'],
      patterns: [['gaussian', 3, 'Wrong number of Negative eigenvalues', /Wrong number of Negative eigenvalues:?\s*Desired=\s*\d+\s+Actual=\s*\d+/i]],
      what: ['找过渡态时，Hessian 应该正好有一个负本征值。Gaussian 中途检查了一次，个数不是一，就停了下来。', 'In a transition-state search the Hessian should have exactly one negative eigenvalue. Gaussian checked along the way, did not find one, and stopped.'],
      causes: [['用的是估计的 Hessian，曲率不准。', 'The Hessian was only an estimate and its curvature is off.'], ['起始结构离过渡态还远。', 'The starting structure is still far from the transition state.']],
      fixes: [
        { t: ['第一步就算准确的 Hessian。', 'Compute the exact Hessian at the first step.'], code: { gaussian: '# B3LYP/6-31G(d) Opt=(TS,CalcFC) Freq' } },
        { t: ['起始结构已经不错，就关掉这项检查，最后靠频率来验证。', 'If the starting structure is already good, switch the test off and rely on the frequency job at the end.'], code: { gaussian: '# B3LYP/6-31G(d) Opt=(TS,CalcFC,NoEigenTest) Freq' } },
        { t: ['每走几步重算一次 Hessian。贵，但最稳。', 'Recompute the Hessian every few steps. Expensive, but the most reliable.'], last: 1, code: { gaussian: '# B3LYP/6-31G(d) Opt=(TS,RecalcFC=5,NoEigenTest) Freq' } }
      ],
      ok: ['优化收敛，频率里正好一个虚频。', 'The search converges and exactly one frequency is imaginary.'],
      avoid: ['关掉检查以后，不要省掉最后的频率计算。', 'If you switch the test off, do not skip the final frequency job.'],
      links: [['reaction/index.html#c-paths', '找过渡态的几种办法', 'Ways to find transition states']],
      docs: ['gau-opt', 'gau-iop1'], then: ['ts-no-imaginary', 'ts-many-imaginary']
    },
    {
      id: 'irc-stops', g: 'freq', programs: ['gaussian', 'orca'],
      title: ['IRC 走到一半停了', 'The IRC stops halfway'],
      keys: ['IRC 报错 中断 校正步', 'irc maximum number of corrector steps exceded delta-x convergence not met l123 intrinsic reaction coordinate fails'],
      patterns: [['gaussian', 3, 'Maximum number of corrector steps', /Maximum number of corrector steps exce/], ['gaussian', 2, 'Delta-x Convergence NOT Met', /Delta-x Convergence NOT Met/, { ok: 'Delta-x Convergence Met' }]],
      what: ['IRC 每走一步都要把路径校正回最陡的那条线，这次校正收不拢。路转弯急，或者 Hessian 已经旧了，就会这样。', 'At every point the IRC corrects its way back onto the steepest path, and this time the correction did not settle. A sharp bend in the path or an outdated Hessian will do that.'],
      causes: [['步子太大。', 'The steps are too large.'], ['Hessian 只在起点算过一次。', 'The Hessian was only computed at the start.'], ['其实已经走到平坦的谷底附近了。', 'It has in fact reached the flat bottom of a valley.']],
      fixes: [
        { t: ['看已经走出来的那一段。能量快平了，就直接把最后一点拿去优化，看它落到哪里。', 'Look at the part that finished. If the energy is nearly flat, simply optimise the last point and see where it lands.'] },
        { t: ['步子减半，并且隔几步重算 Hessian。', 'Halve the step and recompute the Hessian every few points.'], code: { gaussian: '# B3LYP/6-31G(d) IRC=(CalcFC,StepSize=5,MaxPoints=50,RecalcFC=(Predictor=3,Corrector=1))', orca: '! B3LYP def2-SVP Freq IRC\n%irc\n  MaxIter 60\n  Scale_Displ_SD 0.08    # default 0.15\nend' } },
        { t: ['换一种算法。', 'Use a different algorithm.'], last: 1, only: ['gaussian'], code: { gaussian: '# B3LYP/6-31G(d) IRC=(CalcFC,LQA)' } }
      ],
      ok: ['两边各走到能量不再下降，再各优化一次，得到反应物和产物。', 'Both sides run until the energy stops falling, and optimising each end gives the reactant and the product.'],
      avoid: ['不要只跑一边就下结论。', 'Do not draw a conclusion from one side only.'],
      links: [['reaction/index.html#demo-irc', '动手看：IRC', 'Try it: the IRC']],
      docs: ['gau-irc', 'orca-irc']
    },
    {
      id: 'phonon-imaginary', g: 'freq', pick: 1, programs: ['vasp', 'qe'],
      title: ['声子谱里有虚频', 'The phonon dispersion has imaginary modes'],
      keys: ['声子 虚频 软模 动力学不稳定', 'phonon imaginary modes soft mode negative frequencies dynamically unstable phonopy supercell'],
      what: ['声子谱里画成负数的那几段是虚频。Γ 点附近的一点点常是数值误差；布里渊区边上的一大段，多半是这个结构真的不稳定，会变成对称性更低的相。', 'The branches drawn below zero are imaginary. A sliver near Γ is often numerical error. A large stretch at the zone boundary usually means the structure really is unstable and will distort to a phase of lower symmetry.'],
      causes: [
        ['晶胞没有优化到底，还有残余的力和应力。', 'The cell was not fully relaxed and still has residual forces or stress.'],
        ['超胞太小，或者 k 点没有跟着超胞调。', 'The supercell is too small, or the k-points were not scaled with it.'],
        ['力算得不够准（EDIFF、截断能、格点）。', 'The forces are not accurate enough (EDIFF, cutoff, grid).'],
        ['真的软模：高温相在 0 K 下本来就会有虚频。', 'A genuine soft mode: a high-temperature phase is expected to show one at 0 K.']
      ],
      fixes: [
        { t: ['先把晶胞和原子位置优化得很紧，再算声子。', 'Relax the cell and the positions very tightly before computing phonons.'], code: { vasp: 'ISIF   = 3\nIBRION = 2\nEDIFF  = 1E-8\nEDIFFG = -0.001\nPREC   = Accurate', qe: "&CONTROL\n  calculation = 'vc-relax'\n  forc_conv_thr = 1.0d-5\n/\n&ELECTRONS\n  conv_thr = 1.0d-10\n/" } },
        { t: ['看虚频有多大。VASP 官方的分法：不到 0.5 meV（约 4 cm⁻¹）是声学支的噪声，超过 5–20 meV（约 40–160 cm⁻¹）是真的软模；夹在中间的，靠下一步来分。', 'See how large it is. The VASP wiki puts anything below 0.5 meV (about 4 cm⁻¹) down to acoustic noise and anything above 5–20 meV (about 40–160 cm⁻¹) down to a genuine soft mode. The next step settles what lies between.'] },
        { t: ['加大超胞，k 点密度按同样的倍数减小，看虚频还在不在。', 'Enlarge the supercell, reduce the k-mesh by the same factor, and see whether the mode survives.'] },
        { t: ['还在：沿着这个模式把原子挪开，重新优化，就能找到更稳定的结构。', 'If it does, displace the atoms along that mode and relax. That leads to the more stable structure.'], last: 1 }
      ],
      ok: ['换更大的超胞和更密的 k 点，谱线不再变化，虚频消失，或者你找到了能量更低的相。', 'The branches no longer change with a larger supercell and denser k-points, and the mode is gone or you have found a lower-energy phase.'],
      avoid: ['不要把虚频当成小的正频率去算热容和自由能。', 'Do not treat imaginary modes as small positive ones when computing heat capacities or free energies.'],
      links: [['quasiparticles/phonons/index.html#c-compute', '怎样计算声子', 'How phonons are computed'], ['quasiparticles/phonons/index.html#c-anharm', '非谐性和软模', 'Anharmonicity and soft modes'], ['code/index.html#p-phonon', '在线算晶体的声子色散', 'Compute a phonon dispersion online']],
      docs: ['vasp-imag', 'vasp-ediff', 'qe-input']
    },

    // ── 算完了，数不对 ─────────────────────────────────────────────────────
    {
      id: 'dispersion-missing', g: 'numbers', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'psi4', 'vasp', 'qe', 'cp2k', 'fairchem'],
      title: ['没有加色散校正', 'The dispersion correction is missing'],
      keys: ['色散 范德华 D3 D4 结合能太弱 层间距太大 堆积', 'dispersion correction missing van der waals d3 d4 binding too weak stacking interlayer distance too large'],
      what: ['常用的泛函看不见两块电子云之间的长程吸引。大分子、分子堆积、层状材料和表面吸附，少了这一项，结合能会小很多，甚至根本不结合。', 'Common functionals do not see the long-range attraction between two electron clouds. For large molecules, stacks, layered materials and adsorption, leaving it out makes the binding far too weak, or removes it altogether.'],
      causes: [['输入里只写了 B3LYP 或 PBE，没有写 D3、D4。', 'The input says B3LYP or PBE and nothing about D3 or D4.'], ['以为程序会自动加上。', 'You assumed the program adds it by default.'], ['机器学习势学的是不带色散的泛函（例如 UMA 的 omat 任务）。', 'The machine-learned potential was trained on a functional without it (the omat task of UMA, for example).']],
      fixes: [
        { t: ['加上色散校正，结构和能量都要重算。它几乎不花时间。', 'Add a dispersion correction and redo both the structures and the energies. It costs almost nothing.'], code: { orca: '! B3LYP D4 def2-TZVP        # or D3BJ', gaussian: '# B3LYP/6-311+G(d,p) EmpiricalDispersion=GD3BJ', pyscf: "mf = mol.KS(xc='b3lyp-d3bj')   # needs pyscf-dispersion", psi4: "energy('b3lyp-d3bj')", vasp: 'IVDW = 12          ! D3 with Becke-Johnson damping', qe: "&SYSTEM\n  vdw_corr = 'dft-d3'\n  dftd3_version = 4      ! BJ damping\n/", cp2k: '&XC\n  &VDW_POTENTIAL\n    POTENTIAL_TYPE PAIR_POTENTIAL\n    &PAIR_POTENTIAL\n      TYPE DFTD3(BJ)\n      PARAMETER_FILE_NAME dftd3.dat\n      REFERENCE_FUNCTIONAL PBE\n    &END PAIR_POTENTIAL\n  &END VDW_POTENTIAL\n&END XC', fairchem: 'from fairchem.core import DFTD3Calculator, FAIRChemCalculator\ncalc = DFTD3Calculator(FAIRChemCalculator(predictor, task_name="omat"),\n                       functional="pbe", device="cuda")   # omol already includes it' } },
        { t: ['确认没有加两遍：ωB97X-D、B97-3c、r²SCAN-3c 这些名字里已经带了。GFN2-xTB 也自带。', 'Make sure it is not added twice: names such as ωB97X-D, B97-3c and r²SCAN-3c already include it, and so does GFN2-xTB.'] }
      ],
      ok: ['输出里多出一行色散能；分子间的距离变短，结合能变大。', 'The output has a separate dispersion energy, intermolecular distances get shorter and binding gets stronger.'],
      avoid: ['比较能量时，不要一边加了、一边没加。', 'Never compare an energy that includes it with one that does not.'],
      links: [['dft/index.html#c-disp', '色散：半局域泛函看不见的吸引', 'Dispersion: the attraction semilocal functionals cannot see'], ['dft/index.html#demo-disp', '动手看：给它补上 −C₆/R⁶', 'Try it: add −C₆/R⁶'], ['em/index.html#demo-london', '色散力从哪里来', 'Where dispersion forces come from']],
      docs: ['orca-disp', 'orca-recommend', 'gau-dft', 'pyscf-dft', 'psi4-disp', 'vasp-ivdw', 'qe-input', 'cp2k-geo', 'fair-uma']
    },
    {
      id: 'bsse', g: 'numbers', pick: 1, programs: ['orca', 'gaussian', 'psi4', 'pyscf'],
      title: ['结合能偏大：基组重叠误差（BSSE）', 'Binding too strong: basis-set superposition error (BSSE)'],
      keys: ['基组重叠误差 BSSE 均衡校正 相互作用能', 'bsse basis set superposition error counterpoise correction interaction energy overestimated ghost atoms'],
      what: ['两个分子靠在一起时，每一个都能借用对方的基函数，能量就比单独算时低一点。这点便宜不是真的吸引，基组越小，占得越多。', 'When two molecules sit together, each can borrow basis functions from the other and its energy drops a little compared with being computed alone. That gain is not real attraction, and the smaller the basis the larger it is.'],
      causes: [['用了双 ζ 或更小的基组算相互作用能。', 'A double-zeta or smaller basis was used for an interaction energy.'], ['单体和二聚体用了不一样的基组。', 'The monomers and the dimer were computed with different basis sets.']],
      fixes: [
        { t: ['换大一点的基组（三 ζ 以上），看结合能变多少。变化大，就说明误差也大。', 'Use a larger basis (triple-zeta or more) and see how much the binding energy changes. A big change means a big error.'] },
        { t: ['做均衡校正：算单体时，把另一个分子的基函数留在原位，只去掉它的电子和原子核（“幽灵原子”）。', 'Apply the counterpoise correction: compute each monomer with the other’s basis functions left in place but without its electrons and nuclei (“ghost atoms”).'], code: { orca: '# monomer A in the dimer basis: a colon marks a ghost atom\n* xyz 0 1\n  O    0.000 0.000 0.000\n  O :  0.000 0.000 2.900\n*', gaussian: '# B3LYP/6-311+G(d,p) Counterpoise=2 EmpiricalDispersion=GD3BJ\n...\nO(Fragment=1)  0.00  0.00  0.00\nO(Fragment=2)  0.00  0.00  2.98', psi4: "molecule dimer {\n  0 1\n  ...\n  --\n  0 1\n  ...\n}\nenergy('b3lyp-d3bj', bsse_type='cp')", pyscf: "mol = gto.M(atom='O 0 0 0; ghost-O 0 0 2.9', basis='cc-pvtz')" } }
      ],
      ok: ['校正前后的结合能差得很小，或者换更大的基组结果不变。', 'The corrected and uncorrected binding energies nearly agree, or a larger basis no longer changes them.'],
      avoid: ['不要校正了一个体系、另一个没校正，就拿来比强弱。', 'Do not compare a corrected binding energy with an uncorrected one.'],
      links: [['dft/index.html#c-basis', '基组、赝势和 k 点', 'Basis sets, pseudopotentials and k-points'], ['chemistry/computational/index.html#c-hf', 'Hartree–Fock 和基组', 'Hartree–Fock and basis sets']],
      docs: ['orca-cp', 'gau-cp', 'psi4-nbody', 'pyscf-gto']
    },
    {
      id: 'barrier-off', g: 'numbers', pick: 1, programs: ['orca', 'gaussian', 'pyscf'],
      title: ['能垒或反应能和实验差很多', 'The barrier or reaction energy is far from experiment'],
      keys: ['能垒不准 反应能 自由能 和实验对不上', 'barrier too low too high reaction energy disagrees with experiment activation energy free energy wrong'],
      what: ['先确认比的是同一个量：实验测的是溶液里、某个温度下的自由能，输出里最显眼的那个数却是 0 K 的电子能。对齐以后还差很多，再去怀疑泛函。', 'Check first that you compare the same quantity. Experiment measures a free energy in solution at some temperature; the most prominent number in the output is the electronic energy at 0 K. Only when these match should you suspect the functional.'],
      causes: [
        ['拿电子能去和自由能比，漏了零点能、熵和溶剂。', 'An electronic energy is compared with a free energy, without zero-point energy, entropy or solvent.'],
        ['不是能量最低的构象，反应物和过渡态都要查。', 'It is not the lowest conformer. Check both the reactant and the transition state.'],
        ['溶液里的标准态没有换（1 atm 换到 1 mol/L，每个分子差 1.9 kcal/mol）。', 'The standard state was not changed for solution (1 atm to 1 mol/L is 1.9 kcal/mol per molecule).'],
        ['泛函本身的误差：GGA 泛函的能垒常常偏低。', 'The functional’s own error: GGA barriers are often too low.']
      ],
      fixes: [
        { t: ['算频率，用同一个温度和标准态的自由能去比。', 'Run frequencies and compare free energies at the same temperature and standard state.'], code: { orca: '! B3LYP D4 def2-TZVP Freq CPCM(water)', gaussian: '# B3LYP/6-311+G(d,p) Freq SCRF=(SMD,Solvent=Water) EmpiricalDispersion=GD3BJ', pyscf: "from pyscf.hessian import thermo\nhess = mf.Hessian().kernel()\nfreq = thermo.harmonic_analysis(mol, hess)\nthermo.thermo(mf, freq['freq_au'], 298.15, 101325)" } },
        { t: ['搜一遍构象，反应物和过渡态都用最低的那个。分子大的话，顺便确认加了色散（[[dispersion-missing]]）。', 'Search the conformers and use the lowest one for both the reactant and the transition state. For large molecules, check dispersion as well: [[dispersion-missing]].'] },
        { t: ['结构留着，单点能换更好的方法：杂化或双杂化泛函，三 ζ 基组；小分子可以用 DLPNO-CCSD(T) 对一下。', 'Keep the structures and improve the single-point energy: a hybrid or double hybrid with a triple-zeta basis. For small molecules, check against DLPNO-CCSD(T).'], only: ['orca', 'gaussian'], code: { orca: '! wB97X-V def2-TZVPP\n# check:\n! DLPNO-CCSD(T) cc-pVTZ cc-pVTZ/C TightSCF', gaussian: '# wB97XD/def2TZVP SP' } },
        { t: ['质子转移这类反应，隧穿会让反应快很多，要另外算。', 'In proton transfers tunnelling can speed things up a lot and must be added separately.'] }
      ],
      ok: ['换两三个靠谱的方法，能垒都在几 kcal/mol 以内，而且和实验的差距说得出原因。', 'Two or three sound methods agree within a few kcal/mol, and you can explain what is left of the gap to experiment.'],
      avoid: ['不要挨个试泛函，直到有一个和实验对上。那是碰巧，换个反应就不灵了。', 'Do not try functionals until one matches experiment. That is luck and will not carry over to the next reaction.'],
      links: [['reaction/index.html#c-tst', '过渡态理论和 Eyring 公式', 'Transition state theory and the Eyring equation'], ['dft/index.html#c-practice', '选泛函', 'Choosing a functional'], ['dft/index.html#c-errors', '离域误差为什么压低能垒', 'Why delocalisation error lowers barriers'], ['code/index.html#p-output', '代码台：从频率输出算自由能', 'Code Desk: free energy from a frequency output']],
      docs: ['orca-recommend', 'orca-trouble', 'gau-dft', 'gau-scrf', 'pyscf-thermo']
    },
    {
      id: 'gap-off', g: 'numbers', pick: 1, programs: ['vasp', 'orca', 'gaussian', 'qe'],
      title: ['带隙或 HOMO–LUMO 能隙和实验差很多', 'The band gap or HOMO–LUMO gap is far from experiment'],
      keys: ['带隙太小 能隙不准 HOMO LUMO 禁带', 'band gap too small underestimated homo lumo gap wrong optical gap fundamental gap hybrid hse06'],
      what: ['轨道能量之差不是实验测的能隙。LDA 和 GGA 算的带隙会系统地偏小，这是泛函的已知缺陷，不是你输入写错了。', 'A difference of orbital energies is not the gap an experiment measures. LDA and GGA band gaps come out too small as a rule; that is a known flaw of the functional, not a mistake in your input.'],
      causes: [
        ['用 PBE 这类 GGA 泛函读带隙。', 'The gap was read from a GGA functional such as PBE.'],
        ['比错了量：吸收光谱给的是光学带隙，光电子谱给的是基本带隙，两者差一个激子束缚能。', 'The wrong quantities are compared: absorption gives the optical gap, photoemission the fundamental one, and they differ by the exciton binding energy.'],
        ['重元素没有算自旋轨道耦合，或者 k 点没有取到带边。', 'Spin–orbit coupling is missing for heavy elements, or the k-points miss the band edges.']
      ],
      fixes: [
        { t: ['先想清楚实验测的是哪个能隙。', 'First work out which gap the experiment measured.'] },
        { t: ['固体：在 PBE 的结构上用杂化泛函再算一次，HSE06 是常用的选择；要更准就用 GW。', 'Solids: recompute with a hybrid functional on the PBE structure. HSE06 is the usual choice; use GW for more accuracy.'], only: ['vasp', 'qe'], code: { vasp: 'LHFCALC  = .TRUE.\nGGA      = PE\nHFSCREEN = 0.2        ! HSE06\nALGO     = All', qe: "&SYSTEM\n  input_dft = 'hse'\n/" } },
        { t: ['分子：要吸收的能量就算激发态（TDDFT），不要用轨道能量之差；要电离能和电子亲和能，就分别算中性、阳离子和阴离子的总能量。', 'Molecules: for absorption compute excited states (TDDFT), not an orbital difference. For ionisation energy and electron affinity, compute the total energies of the neutral, the cation and the anion.'], only: ['orca', 'gaussian'], code: { orca: '! wB97X-D3 def2-TZVP\n%tddft NRoots 5 end', gaussian: '# CAM-B3LYP/def2TZVP TD=(NStates=5)' } }
      ],
      ok: ['同一个量、同一种带隙，和实验差在十分之几个 eV 以内。', 'Comparing like with like, the difference from experiment is a few tenths of an eV.'],
      avoid: ['不要调 U 值或者杂化比例去凑实验带隙，再拿它去算别的性质。', 'Do not tune U or the exchange fraction to hit the experimental gap and then use it for other properties.'],
      links: [['dft/index.html#c-errors', '自相互作用、离域误差和带隙问题', 'Self-interaction, delocalisation error and the band-gap problem'], ['dft/index.html#demo-frac', '动手看：带隙问题从哪里来', 'Try it: where the band-gap problem comes from'], ['quasiparticles/index.html#c-excitons', '激子：光学带隙为什么更小', 'Excitons: why the optical gap is smaller']],
      docs: ['vasp-schottky', 'vasp-hybrid', 'qe-input', 'orca-recommend', 'gau-td', 'gau-dft']
    },
    {
      id: 'tddft-charge-transfer', g: 'numbers', pick: 1, programs: ['orca', 'gaussian', 'pyscf'],
      title: ['TDDFT 的激发能低得离谱（电荷转移态）', 'TDDFT excitation energies are far too low (charge-transfer states)'],
      keys: ['TDDFT 电荷转移 激发能偏低 假激发态', 'tddft charge transfer excitation too low spurious states range separated functional cam-b3lyp excited states'],
      what: ['电子从分子的一头跳到另一头时，普通泛函算出的能量会低很多，隔得越远错得越多。谱图里就多出一些实际不存在的低能激发态。', 'When an electron jumps from one end of a molecule to the other, ordinary functionals give far too low an energy, and the error grows with the distance. The spectrum then shows low-lying states that do not exist.'],
      causes: [['用了 B3LYP、PBE 这类泛函，长程的交换作用不够。', 'A functional such as B3LYP or PBE was used, with too little long-range exchange.'], ['给体和受体离得远，中间几乎没有共轭。', 'Donor and acceptor are far apart with little conjugation between them.']],
      fixes: [
        { t: ['先认出电荷转移态：看这个激发主要从哪条轨道跳到哪条，两条轨道是不是在分子的两头。', 'Identify the state first: see which orbitals the excitation connects and whether they sit at opposite ends of the molecule.'] },
        { t: ['换成范围分离泛函，再算一遍。', 'Repeat with a range-separated functional.'], code: { orca: '! CAM-B3LYP def2-TZVP       # or wB97X-D3\n%tddft NRoots 10 end', gaussian: '# CAM-B3LYP/6-311+G(d,p) TD=(NStates=10)', pyscf: "mf = mol.RKS(xc='camb3lyp').run()\ntd = mf.TDA()\ntd.nstates = 10\ntd.kernel()" } },
        { t: ['ORCA 还可以用 ΔSCF 单独算那一个态，电荷转移态用它更可靠。', 'In ORCA you can also compute that one state with ΔSCF, which handles charge transfer better.'], only: ['orca'], last: 1, code: { orca: '! UKS CAM-B3LYP def2-TZVP DeltaSCF\n%scf AlphaConf 0,1 end      # HOMO to LUMO; HOMO-1 to LUMO is 0,1,1' } }
      ],
      ok: ['换范围分离泛函以后，那几个很低的态升上去了，局域的激发变化不大。', 'With the range-separated functional the very low states move up, while local excitations hardly change.'],
      avoid: ['不要用整体平移光谱的办法来对齐实验：局域态和电荷转移态的误差不一样大。', 'Do not shift the whole spectrum to match experiment. Local and charge-transfer states do not have the same error.'],
      links: [['dft/index.html#c-tddft', '含时 DFT 和激发态', 'Time-dependent DFT and excited states'], ['photochem/index.html#c-light', '吸收和跃迁', 'Absorption and transitions']],
      docs: ['orca-delta', 'orca-td', 'gau-dft', 'gau-td', 'pyscf-dft']
    },
    {
      id: 'programs-differ', g: 'numbers', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'psi4', 'qe'],
      title: ['两个程序算同一个分子，能量不一样', 'Two programs give different energies for the same molecule'],
      keys: ['两个程序结果不一样 能量对不上 重复不出来 换电脑结果不同', 'different programs different energy cannot reproduce results disagree b3lyp vwn gaussian orca machine'],
      what: ['总能量对不上，多半不是谁算错了，而是默认设置不同：同一个名字的泛函、基组和近似，在两个程序里不一定是同一样东西。', 'When total energies disagree, usually neither program is wrong. The defaults differ: a functional, a basis set or an approximation with the same name is not always the same thing in both.'],
      causes: [
        ['B3LYP 有两种写法：ORCA 默认用 VWN5，Gaussian 用 VWN3，总能量会差不少。', 'B3LYP comes in two versions: ORCA uses VWN5 by default, Gaussian VWN3, and the total energies differ noticeably.'],
        ['d 函数用 5 个还是 6 个：ORCA 总是用 5 个，Gaussian 对 6-31G(d) 默认用 6 个。', 'Five or six d functions: ORCA always uses five, while Gaussian uses six for 6-31G(d) by default.'],
        ['有没有用 RI、RIJCOSX 近似，有没有加色散，冻结了几个内层轨道。', 'Whether RI or RIJCOSX is on, whether dispersion is added, and how many core orbitals are frozen.'],
        ['积分格点和收敛标准不同。', 'Different integration grids and convergence thresholds.']
      ],
      fixes: [
        { t: ['先用 HF 和小基组对一遍。HF 没有泛函和格点的问题，对得上就说明坐标和基组是一样的。', 'Compare Hartree–Fock with a small basis first. HF has no functional and no grid, so agreement means the coordinates and the basis are the same.'] },
        { t: ['把两边的设置一项项写明白，不要依赖默认值。', 'Then state every setting on both sides instead of relying on defaults.'], code: { orca: '! B3LYP/G NORI 6-31G(d) TightSCF DEFGRID3    # /G: the Gaussian version of B3LYP', gaussian: '# B3LYP/6-31G(d) 5D 7F Int=UltraFine        (pure d and f functions, as in ORCA)', '*': '# write down: functional variant, 5D/6D, RI, grid, dispersion, frozen core' } },
        { t: ['比相对能量，不要比总能量。反应能能对上，就够用了。', 'Compare relative energies rather than totals. If the reaction energies agree, that is enough.'] }
      ],
      ok: ['HF 能量对得上（差在 1e-6 Eh 上下）；设置统一以后，反应能也对得上。', 'HF energies agree (to about 1e-6 Eh), and with matching settings so do the reaction energies.'],
      avoid: ['不要把一个程序算的反应物和另一个程序算的产物相减。', 'Never subtract a product computed in one program from a reactant computed in another.'],
      links: [['dft/index.html#demo-grid', '交换关联能要在格点上积分', 'The exchange–correlation energy is integrated on a grid'], ['dft/index.html#c-ladder', '泛函和 Jacob 阶梯', 'Functionals and Jacob’s ladder']],
      docs: ['orca-trouble', 'orca-dft', 'gau-basis', 'gau-integral', 'qe-trouble', 'pyscf-dft']
    },

    // ── 分子动力学 ─────────────────────────────────────────────────────────
    {
      id: 'md-blows-up', g: 'md', pick: 1, programs: ['gromacs', 'lammps', 'openmm', 'cp2k', 'vasp'],
      title: ['模拟炸了（LINCS 警告、NaN、原子飞走）', 'The simulation blows up (LINCS warnings, NaN, lost atoms)'],
      keys: ['模拟崩溃 炸了 发散 原子丢失 约束失败 坐标变成 NaN', 'simulation blows up explodes crash crashes unstable lincs settle shake warning nan lost atoms non-numeric atom coords segmentation 1-4 interaction'],
      patterns: [
        ['gromacs', 3, 'LINCS warnings (', /Too many (?:LINCS|SETTLE) warnings \(\d+\)/],
        ['gromacs', 2, 'LINCS WARNING', /time \S+ \(ps\)\s+LINCS WARNING/, { more: 2 }],
        ['gromacs', 2, 'can not be settled', /[Ww]ater molecules? .*can not be settled/],
        ['gromacs', 2, 'which is larger than the table limit', /at distance \S+ which is larger than the table limit/],
        ['gromacs', 2, '1-4 interaction not within cut-off', /1-4 interaction not within cut-off/],
        ['gromacs', 3, 'hecking error', /^\s*Range [Cc]hecking error/],
        ['gromacs', 3, 'out of the domain decomposition cell', /particles communicated to PME (?:rank|node) .*out of the domain decomposition cell/],
        ['lammps', 3, 'Non-numeric', /Non-numeric (?:atom coords|pressure|box dimensions) - simulation unstable/],
        ['lammps', 3, 'Lost atoms: original', /ERROR.*Lost atoms: original \d+ current \d+/],
        ['lammps', 1, 'Lost atoms: original', /WARNING.*Lost atoms: original \d+ current \d+/],
        ['lammps', 3, 'Out of range atoms - cannot compute', /Out of range atoms - cannot compute/],
        ['openmm', 3, 'coordinate is NaN', /Particle (?:coordinate|position) is (?:NaN|nan)/],
        ['openmm', 3, 'Energy is NaN', /Energy is NaN/],
        ['openmm', 3, 'Energy is infinite', /Energy is infinite/]
      ],
      then: ['segfault', 'lammps-bond-missing', 'gromacs-pressure'],
      what: ['某个原子受的力太大，下一步就飞出去很远，又撞上别的原子，几步之内全乱了。LINCS、SHAKE 或 NaN 只是最先喊疼的地方，真正的原因在它前面。', 'Some atom felt a huge force, shot far away in the next step, hit others, and within a few steps everything fell apart. LINCS, SHAKE or NaN is only the first place that hurts; the real cause came before it.'],
      causes: [
        ['起始结构里有原子靠得太近，没有做够能量最小化。', 'Atoms in the starting structure sit too close and the energy was not minimised enough.'],
        ['时间步太长，尤其是没有约束含氢的键时。', 'The time step is too long, especially when bonds to hydrogen are not constrained.'],
        ['配体或新残基的参数不对。', 'The parameters of a ligand or a new residue are wrong.'],
        ['盒子尺寸写错了，和坐标对不上。', 'The box size is wrong and does not match the coordinates.'],
        ['还没平衡好就开了压力耦合。', 'Pressure coupling was switched on before the system was equilibrated.']
      ],
      fixes: [
        { t: ['先看它什么时候炸：头几步就炸，问题在结构或参数；跑了一阵才炸，先怀疑时间步。', 'See when it happens. In the first few steps, suspect the structure or the parameters. After running for a while, suspect the time step first.'] },
        { t: ['重新做能量最小化，看最大的力落在哪个原子上。', 'Minimise again and see which atom carries the largest force.'], code: { gromacs: '; em.mdp\nintegrator = steep\nemtol      = 1000\nemstep     = 0.01\nnsteps     = 50000', lammps: 'delete_atoms overlap 0.1 all all   # only for truly overlapping atoms\nminimize 1.0e-4 1.0e-6 1000 10000', openmm: 'simulation.minimizeEnergy()', cp2k: '&GLOBAL\n  RUN_TYPE GEO_OPT\n&END GLOBAL', vasp: 'IBRION = 2      ! relax first, then IBRION = 0' } },
        { t: ['时间步减半，并约束含氢的键。', 'Halve the time step and constrain bonds to hydrogen.'], code: { gromacs: 'dt                   = 0.001     ; ps, usually 0.002\nconstraints          = h-bonds\nconstraint-algorithm = lincs', lammps: 'timestep 0.5                       # real units: fs', openmm: 'system = ff.createSystem(top, nonbondedMethod=PME, constraints=HBonds)\nintegrator = LangevinMiddleIntegrator(300*kelvin, 1/picosecond, 0.001*picoseconds)', cp2k: '&MD\n  TIMESTEP 0.5     # fs\n&END MD', vasp: 'POTIM = 0.5      ! fs' } },
        { t: ['平衡分几步走：先定容（NVT），温度稳了再定压（NPT）。', 'Equilibrate in stages: constant volume (NVT) first, and constant pressure (NPT) only once the temperature is steady.'], code: { gromacs: 'pcoupl = no                 ; first run\npcoupl = C-rescale          ; second run', lammps: 'fix 1 all nve/limit 0.1     # caps how far atoms move, only for the start\nfix 2 all langevin 300 300 100 48279\nrun 10000\nunfix 1' } },
        { t: ['把体系拆开找凶手：只跑蛋白质加水，再单独跑配体。', 'Take the system apart to find the culprit: run the protein in water alone, then the ligand on its own.'] }
      ],
      ok: ['能量最小化以后势能是很大的负数，最大的力够小；平衡时温度、密度平稳，没有新的警告。', 'After minimisation the potential energy is large and negative and the largest force is small; during equilibration temperature and density are steady and no new warnings appear.'],
      avoid: ['不要把 GMX_MAXCONSTRWARN 设成 −1，或者用 thermo_modify lost ignore 让它闭嘴。GROMACS 手册也说：不要靠加大截断来消掉 1-4 相互作用的报错。', 'Do not silence it with GMX_MAXCONSTRWARN = −1 or thermo_modify lost ignore, and, as the GROMACS manual says, do not enlarge the cut-off to make the 1-4 interaction error go away.'],
      links: [['md/index.html#c-integrators', '积分器和时间步', 'Integrators and the time step'], ['md/index.html#demo-integ', '动手看：时间步太长会怎样', 'Try it: what a long time step does'], ['md/index.html#c-forcefields', '力场', 'Force fields']],
      docs: ['gmx-terms', 'gmx-errors', 'gmx-mdp', 'lmp-details', 'lmp-limit', 'omm-faq', 'omm-run', 'cp2k-trouble', 'vasp-md']
    },
    {
      id: 'md-energy-drift', g: 'md', pick: 1, programs: ['gromacs', 'lammps', 'openmm', 'vasp', 'cp2k'],
      title: ['总能量一直在漂', 'The total energy keeps drifting'],
      keys: ['能量漂移 总能量不守恒 NVE', 'energy drift not conserved total energy nve conserved quantity'],
      what: ['在 NVE 里总能量应该守恒，只在一个值附近小幅抖动。它一路往上或往下走，说明每一步都在漏一点，积久了结果就不能用。', 'In an NVE run the total energy should be conserved, with only small wiggles about one value. If it climbs or falls steadily, a little leaks at every step, and over a long run the results cannot be trusted.'],
      causes: [
        ['时间步太长。', 'The time step is too long.'],
        ['从头算 MD：电子步收得不够紧，力带着误差。', 'Ab initio MD: the electronic steps are not converged tightly enough, so the forces carry an error.'],
        ['近邻表更新得太慢，或者缓冲区太小。', 'The neighbour list is updated too rarely or its buffer is too small.'],
        ['机器学习势直接预测力，而不是从能量求导。', 'The machine-learned potential predicts forces directly instead of deriving them from the energy.']
      ],
      fixes: [
        { t: ['先确认看的是对的量。开了恒温器，总能量本来就不守恒，要看程序给的守恒量（GROMACS 的 Conserved En.）。', 'Make sure you look at the right quantity. With a thermostat the total energy is not conserved; look at the conserved quantity the program prints (Conserved En. in GROMACS).'] },
        { t: ['时间步减半，跑一小段 NVE。漂移明显变小，就是它了。', 'Halve the time step and run a short NVE. If the drift shrinks clearly, that was it.'], code: { gromacs: 'dt     = 0.001\ntcoupl = no\npcoupl = no', lammps: 'timestep 0.5\nfix 1 all nve', openmm: 'integrator = VerletIntegrator(0.001*picoseconds)', vasp: 'POTIM  = 0.5\nMDALGO = 2\nSMASS  = -3     ! NVE', cp2k: '&MD\n  ENSEMBLE NVE\n  TIMESTEP 0.5\n&END MD' } },
        { t: ['从头算 MD：把电子步收紧。', 'Ab initio MD: tighten the electronic steps.'], only: ['vasp', 'cp2k'], code: { vasp: 'EDIFF  = 1E-6      ! even 1E-7\nNELMIN = 6\nLREAL  = .FALSE.', cp2k: '&SCF\n  EPS_SCF 1.0E-7\n&END SCF' } },
        { t: ['经典 MD：让近邻表的缓冲大一点，更新勤一点。', 'Classical MD: give the neighbour list a larger buffer or update it more often.'], only: ['gromacs', 'lammps'], code: { gromacs: 'verlet-buffer-tolerance = 0.001    ; default 0.005', lammps: 'neighbor 2.0 bin\nneigh_modify every 1 delay 0 check yes' } }
      ],
      ok: ['守恒量在一条水平线上小幅抖动，时间步减半结果也不变。', 'The conserved quantity wiggles about a flat line, and halving the time step changes nothing.'],
      avoid: ['不要用恒温器把漂移盖住：温度看着对，动力学已经不对了。', 'Do not hide the drift behind a thermostat. The temperature looks right while the dynamics are wrong.'],
      links: [['md/index.html#c-integrators', 'Verlet 和影子能量', 'Verlet and the shadow energy'], ['nequip/index.html#demo-nve', '力为什么要从能量求导', 'Why forces should come from the energy']],
      docs: ['vasp-faq', 'vasp-md', 'cp2k-md', 'gmx-mdp', 'gmx-terms', 'lmp-details', 'omm-run']
    },
    {
      id: 'md-temperature', g: 'md', pick: 1, programs: ['gromacs', 'lammps', 'openmm'],
      title: ['温度不对，或者一部分热一部分冷', 'The temperature is off, or one part is hot and another cold'],
      keys: ['温度不稳 温度漂移 恒温器 热溶剂冷溶质', 'temperature wrong fluctuates thermostat hot solvent cold solute tc-grps tdamp coupling groups'],
      what: ['恒温器的任务是让平均温度正确，而不是让每一刻都等于 300 K。几百个原子的小体系，瞬时温度上下跳几十度很正常；平均值不对，或者各部分不一样，才是问题。', 'A thermostat keeps the average temperature right, not the temperature at every instant. In a system of a few hundred atoms swings of tens of kelvin are normal. A wrong average, or parts at different temperatures, is the real problem.'],
      causes: [
        ['耦合时间太短或太长。', 'The coupling time is too short or too long.'],
        ['每种分子各用一个恒温器，小的那组只有几个原子。', 'Each kind of molecule has its own thermostat, and one group has only a few atoms.'],
        ['整个体系用一个恒温器，热量不容易传到溶质。', 'One thermostat serves the whole system and heat hardly reaches the solute.'],
        ['还没有平衡好。', 'The system is not equilibrated yet.']
      ],
      fixes: [
        { t: ['先看平均值和涨落，不要盯着某一帧。', 'Look at the average and the fluctuations, not at a single frame.'], only: ['gromacs'], code: { gromacs: 'gmx energy -f nvt.edr -o temperature.xvg' } },
        { t: ['分成大小够用的两组：蛋白质一组，其余（水和离子）一组。', 'Use two groups of sufficient size: the protein, and everything else (water and ions).'], only: ['gromacs'], code: { gromacs: 'tcoupl  = V-rescale\ntc-grps = Protein Non-Protein\ntau-t   = 0.1     0.1\nref-t   = 300     300' } },
        { t: ['耦合时间取大约 100 个时间步。', 'Set the coupling time to about 100 time steps.'], only: ['lammps'], code: { lammps: 'timestep 1.0\nfix 1 all nvt temp 300.0 300.0 $(100.0*dt)' } },
        { t: ['从平衡到采样，用能给出正确分布的恒温器。', 'Use a thermostat that gives the correct distribution.'], code: { gromacs: 'tcoupl = V-rescale', openmm: 'integrator = LangevinMiddleIntegrator(300*kelvin, 1/picosecond, 0.002*picoseconds)', lammps: 'fix 1 all nvt temp 300.0 300.0 $(100.0*dt)' } }
      ],
      ok: ['平均温度等于设定值，溶质和溶剂分开算也一样。', 'The average equals the set value, and solute and solvent agree when computed separately.'],
      avoid: ['不要给离子单独一个恒温器，也不要给每种分子各配一个。', 'Do not give the ions, or every kind of molecule, a thermostat of their own.'],
      links: [['md/index.html#c-thermostats', '恒温器和恒压器', 'Thermostats and barostats'], ['md/index.html#demo-thermo', '动手看：平均对了，分布不一定对', 'Try it: the right average, the wrong distribution']],
      docs: ['gmx-terms', 'gmx-errors', 'gmx-mdp', 'lmp-nh', 'omm-run']
    },
    {
      id: 'gromacs-pressure', g: 'md', programs: ['gromacs'],
      title: ['盒子大小剧烈振荡（pressure scaling more than 1%）', 'The box size oscillates (pressure scaling more than 1%)'],
      keys: ['压力耦合 盒子振荡', 'pressure scaling more than 1% barostat box oscillates parrinello-rahman'],
      patterns: [['gromacs', 1, 'ressure scaling more than 1%', /[Pp]ressure scaling more than 1%/]],
      then: ['md-blows-up'],
      what: ['恒压器每一步都把盒子改得太多，盒子就像弹簧一样来回晃，晃大了整个模拟会炸。', 'The barostat changes the box too much at every step, so the box swings like a spring, and a large enough swing blows the simulation up.'],
      causes: [['还没平衡就开了恒压。', 'Pressure coupling started before the system was equilibrated.'], ['在没平衡好的体系上用了 Parrinello–Rahman。', 'Parrinello–Rahman was used on a system that is not equilibrated.'], ['tau-p 太小。', 'tau-p is too small.']],
      fixes: [
        { t: ['先跑一段 NVT，再开恒压。', 'Run some NVT first, then switch the pressure on.'], code: { gromacs: 'pcoupl = no' } },
        { t: ['平衡阶段用 C-rescale，不用 Parrinello–Rahman。', 'Equilibrate with C-rescale, not Parrinello–Rahman.'], code: { gromacs: 'pcoupl = C-rescale\ntau-p  = 5.0' } },
        { t: ['还在晃：把 tau-p 再加大。', 'Still swinging: increase tau-p.'], code: { gromacs: 'tau-p = 10.0' } }
      ],
      ok: ['密度慢慢走到一个稳定值，不再出现这条警告。', 'The density settles at a steady value and the warning disappears.'],
      avoid: ['不要忽略它继续跑很久：这条警告常常是炸之前的信号。', 'Do not ignore it and run on for long. It is often the sign before a crash.'],
      links: [['md/index.html#c-thermostats', '恒温器和恒压器', 'Thermostats and barostats']],
      docs: ['gmx-errors', 'gmx-mdp']
    },
    {
      id: 'gromacs-minimise', g: 'md', programs: ['gromacs'],
      title: ['能量最小化提前停了', 'Energy minimisation stopped early'],
      keys: ['能量最小化 Fmax 机器精度', 'energy minimization has stopped fmax not converged to requested precision machine precision force not finite'],
      patterns: [['gromacs', 3, 'Energy minimization has stopped because the force', /Energy minimization has stopped because the force/], ['gromacs', 1, 'Energy minimization has stopped, but the forces have', /Energy minimization has stopped, but the forces have/], ['gromacs', 1, 'converged to machine precision', /converged to machine precision in \d+ steps/]],
      then: ['md-blows-up'],
      what: ['有两种情况。说力不是有限的数，就是有原子叠在一起，必须先修结构。说到了机器精度，那不是报错，只是用现在的方法降不下去了。', 'There are two cases. If it says a force is not finite, atoms overlap and the structure must be fixed. If it says machine precision, that is not an error: this method simply cannot go lower.'],
      causes: [['两个原子在同一个位置。', 'Two atoms sit at the same place.'], ['单精度已经到头了。', 'Single precision has reached its limit.']],
      fixes: [
        { t: ['看最大的力和它落在哪个原子上。含水的体系，Fmax 在 10–1000 kJ/mol/nm、势能是很大的负数，一般就能接着做平衡。', 'Look at the largest force and the atom it acts on. With water present, an Fmax of 10–1000 kJ/mol/nm and a large negative potential energy are usually good enough to go on to equilibration.'] },
        { t: ['力不是有限的数：打开那个原子附近的结构，把重叠修掉，再重来。', 'If a force is not finite, look at the structure around that atom, remove the overlap and start again.'] },
        { t: ['简正模这类分析要更低的力，才需要双精度版本。', 'Only analyses such as normal modes need smaller forces and the double-precision build.'], last: 1, code: { gromacs: 'gmx_d mdrun -deffnm em' } }
      ],
      ok: ['势能是很大的负数，最大的力低于你设的 emtol，或者至少在 1000 以下。', 'The potential energy is large and negative, and the largest force is below emtol, or at least below 1000.'],
      avoid: ['不要在力是无穷大的结构上直接开始动力学。', 'Do not start dynamics from a structure with an infinite force.'],
      links: [['md/index.html#c-basics', '分子动力学从哪里开始', 'Where molecular dynamics starts']],
      docs: ['gmx-errors', 'gmx-mdp']
    },
    {
      id: 'lammps-bond-missing', g: 'md', programs: ['lammps'],
      title: ['LAMMPS：Bond atoms missing', 'LAMMPS: bond atoms missing'],
      keys: ['键原子丢失 通信距离', 'bond atoms missing on proc angle dihedral improper shake atoms missing comm_modify cutoff'],
      patterns: [['lammps', 3, 'atoms', /(?:Bond|Angle|Dihedral|Improper|Cmap|Shake) atoms [\d ]+missing on proc/, { need: 'missing on proc' }]],
      what: ['要算一根键，两个原子必须都在同一个进程看得见的范围里。这次有一个找不到了：要么两个原子真的飞开了，要么进程之间看得不够远。', 'To compute a bond, one process must be able to see both atoms. This time one was missing: either the atoms really flew apart, or the processes do not look far enough into each other’s region.'],
      causes: [['模拟不稳定，键被拉断了（多数情况）。', 'The run is unstable and the bond was torn apart (the usual case).'], ['截断很短，成键的原子却隔得远。', 'The cutoff is short while the bonded atoms are far apart.'], ['拓扑写错了，把不相干的两个原子连在一起。', 'The topology is wrong and links two unrelated atoms.']],
      fixes: [
        { t: ['看出错前几帧这两个原子的距离。越拉越长，就照[[md-blows-up]]来修：最小化、减小时间步。', 'Look at the distance between the two atoms in the last frames. If it keeps growing, follow [[md-blows-up]]: minimise and shorten the time step.'], code: { lammps: 'minimize 1.0e-4 1.0e-6 1000 10000\ntimestep 0.5' } },
        { t: ['距离正常、只是截断太短：加大进程之间的通信距离。', 'If the distance is normal and the cutoff is merely short, extend the communication distance between processes.'], code: { lammps: 'comm_modify cutoff 16.0' } },
        { t: ['检查数据文件里 Bonds 一节的原子编号。', 'Check the atom numbers in the Bonds section of the data file.'] }
      ],
      ok: ['跑过原来出错的那一步，键长在正常范围里。', 'It runs past the step where it failed, and bond lengths stay normal.'],
      avoid: ['不要用 thermo_modify lost/bond ignore 跳过它，除非你本来就打算让原子离开。', 'Do not skip it with thermo_modify lost/bond ignore, unless atoms are meant to leave.'],
      links: [['md/index.html#demo-pair', '动手看：截断半径', 'Try it: the cutoff'], ['md/index.html#c-forcefields', '力场和成键项', 'Force fields and bonded terms']],
      docs: ['lmp-details'], then: ['segfault']
    },
    {
      id: 'ff-residue', g: 'md', programs: ['gromacs', 'openmm'],
      title: ['力场不认识这个残基或配体', 'The force field does not know this residue or ligand'],
      keys: ['残基找不到 配体没有参数 模板 缺氢', 'residue not found in residue topology database no template found for residue ligand parameters missing hydrogens pdb2gmx'],
      patterns: [['gromacs', 3, 'not found in residue topology database', /Residue '?\S+'? not found in residue topology database/], ['gromacs', 3, 'was not found in rtp entry', /Atom \S+ in residue \S+ \S+ was not found in rtp entry/], ['openmm', 3, 'No template found for residue', /No template found for residue \d+ \(\S+\)/]],
      what: ['力场只带了氨基酸、核苷酸、水和离子这些常见单元的参数。PDB 里出现了它没有的分子，或者原子和名字对不上，它就不知道怎样给这些原子分配电荷和键。', 'A force field only ships parameters for common units such as amino acids, nucleotides, water and ions. When the PDB file contains something else, or the atoms and names do not match, it cannot assign charges and bonds.'],
      causes: [
        ['有配体、辅因子或非标准残基。', 'There is a ligand, a cofactor or a non-standard residue.'],
        ['晶体结构里没有氢，或者缺了一截侧链。', 'The crystal structure has no hydrogens, or part of a side chain is missing.'],
        ['名字不一样：力场叫 HIE，文件里写 HIS。', 'The names differ: the force field says HIE, the file says HIS.'],
        ['水模型那个文件没有载入。', 'The file with the water model was not loaded.']
      ],
      fixes: [
        { t: ['看报错里的残基名字：是配体，还是名字写法不同的普通残基？', 'Read the residue name in the message. Is it a ligand, or an ordinary residue under another name?'] },
        { t: ['缺氢、缺原子：先补齐。', 'Missing hydrogens or atoms: complete the structure first.'], code: { gromacs: 'gmx pdb2gmx -f protein.pdb -ignh     # ignore and rebuild hydrogens', openmm: 'modeller = Modeller(pdb.topology, pdb.positions)\nmodeller.addHydrogens(forcefield)' } },
        { t: ['缺水模型：把它一起载入。', 'Missing water model: load it as well.'], only: ['openmm'], code: { openmm: "forcefield = ForceField('amber14-all.xml', 'amber14/tip3pfb.xml')" } },
        { t: ['真的是配体：用专门的工具生成参数（比如 GAFF、OpenFF 或 CGenFF），再包含进来。电荷要对。', 'If it is a ligand, generate parameters with a dedicated tool (GAFF, OpenFF or CGenFF, for example) and include them. Check the charge.'], code: { gromacs: '; topol.top, before any [ moleculetype ]\n#include "ligand_atomtypes.itp"\n; ... after the protein\n#include "ligand.itp"', openmm: 'from openmmforcefields.generators import GAFFTemplateGenerator\ngaff = GAFFTemplateGenerator(molecules=[ligand])\nforcefield.registerTemplateGenerator(gaff.generator)' } }
      ],
      ok: ['拓扑能生成，每个残基的总电荷是整数。', 'The topology is written and the total charge of every residue is a whole number.'],
      avoid: ['不要用 pdb2gmx -missing 硬闯：手册说，给蛋白质用它几乎总是错的。', 'Do not force your way through with pdb2gmx -missing. The manual says that for a protein it is almost always the wrong thing to do.'],
      links: [['md/index.html#c-forcefields', '力场的参数从哪里来', 'Where force-field parameters come from'], ['models/index.html#protein', '在线跑一段蛋白质动力学', 'Run a short protein simulation online']],
      docs: ['gmx-errors', 'omm-faq', 'omm-modeller', 'omm-gaff']
    },
    {
      id: 'gromacs-atom-count', g: 'md', programs: ['gromacs'],
      title: ['坐标文件和拓扑的原子数对不上', 'The coordinate file and the topology have different numbers of atoms'],
      keys: ['原子数不一致 molecules 水分子数', 'number of coordinates in coordinate file does not match topology no such moleculetype molecules section sol'],
      patterns: [['gromacs', 3, 'number of coordinates in coordinate file', /number of coordinates in coordinate file/i, { more: 1 }], ['gromacs', 3, 'No such moleculetype', /No such moleculetype/], ['gromacs', 1, 'non-matching atom names', /non-matching atom names/]],
      what: ['拓扑文件最后的 [ molecules ] 写着有几个蛋白质、几个水、几个离子，加起来要和坐标文件里的原子数一模一样，顺序也要一样。', 'The [ molecules ] section at the end of the topology lists how many proteins, waters and ions there are. Together they must give exactly the atoms in the coordinate file, in the same order.'],
      causes: [['加了水或离子以后，拓扑没有更新。', 'The topology was not updated after adding water or ions.'], ['手动删过分子。', 'Molecules were deleted by hand.'], ['分子的顺序，或者名字的写法不一样。', 'The order or the spelling of the molecule names differs.']],
      fixes: [
        { t: ['数一数坐标文件里真的有几个水，和 [ molecules ] 里的数比。', 'Count the water molecules that are really in the coordinate file and compare with [ molecules ].'], code: { gromacs: 'grep -c "OW" solv.gro\ntail -5 topol.top' } },
        { t: ['让工具自己改拓扑：加水和加离子时都带上 -p。', 'Let the tools edit the topology: pass -p when adding water and ions.'], code: { gromacs: 'gmx solvate -cp box.gro -cs spc216.gro -p topol.top -o solv.gro\ngmx genion -s ions.tpr -p topol.top -neutral -o ions.gro' } },
        { t: ['No such moleculetype：名字对不上，或者那个 .itp 没有包含进来。', 'No such moleculetype: the name does not match, or its .itp file was not included.'] }
      ],
      ok: ['grompp 不再报错，也没有 non-matching atom names 的警告。', 'grompp finishes without an error and without a warning about non-matching atom names.'],
      avoid: ['不要用 -maxwarn 跳过原子名不匹配的警告：手册的说法是，这样跑几乎一定会炸。', 'Do not use -maxwarn to get past non-matching atom names. In the words of the manual, it will almost certainly blow up.'],
      links: [['md/index.html#c-basics', '一次模拟由哪些部分组成', 'What a simulation is made of']],
      docs: ['gmx-errors', 'gmx-genion']
    },
    {
      id: 'gromacs-topology-order', g: 'md', programs: ['gromacs'],
      title: ['拓扑文件里各段的顺序不对', 'The sections of the topology are in the wrong order'],
      keys: ['拓扑顺序 itp 包含 defaults atomtypes', 'invalid order for directive atomtypes defaults found a second defaults directive include itp topology order position restraints out of bounds'],
      patterns: [['gromacs', 3, 'Invalid order for directive', /Invalid order for directive \S+/], ['gromacs', 3, 'Found a second defaults directive', /Found a second defaults directive/]],
      what: ['GROMACS 从上往下读拓扑，而且只认一种顺序：先是力场，再是所有新的原子类型，然后才是一个个分子。配体的文件插错了地方，就会报这个错。', 'GROMACS reads the topology from top to bottom and accepts only one order: the force field, then all new atom types, then the molecules. An include file in the wrong place gives this error.'],
      causes: [['配体的 [ atomtypes ] 写在了某个 [ moleculetype ] 后面。', 'The ligand’s [ atomtypes ] comes after a [ moleculetype ].'], ['配体的 itp 自己又带了一个 [ defaults ]。', 'The ligand’s itp file brings its own [ defaults ].'], ['位置限制放到了别的分子下面。', 'A position-restraint block sits under the wrong molecule.']],
      fixes: [
        { t: ['按这个顺序排。', 'Use this order.'], code: { gromacs: '#include "amber99sb-ildn.ff/forcefield.itp"\n#include "ligand_atomtypes.itp"   ; [ atomtypes ] only\n\n; protein [ moleculetype ] ...\n#ifdef POSRES\n#include "posre.itp"\n#endif\n\n#include "ligand.itp"             ; ligand [ moleculetype ]\n#include "amber99sb-ildn.ff/tip3p.itp"\n#include "amber99sb-ildn.ff/ions.itp"\n\n[ system ]\n...\n[ molecules ]\n...' } },
        { t: ['两个 [ defaults ]：把配体文件里的那一个注释掉，并确认它和你的力场是同一种组合规则。', 'Two [ defaults ]: comment out the one in the ligand file, and make sure it uses the same combination rule as your force field.'] }
      ],
      ok: ['grompp 能跑完，印出来的总电荷是整数。', 'grompp finishes and reports a whole-number total charge.'],
      avoid: ['不要把两种力场混在一起用，只因为它能通过。', 'Do not mix two force fields just because it gets past grompp.'],
      links: [['md/index.html#c-forcefields', '力场', 'Force fields']],
      docs: ['gmx-errors']
    },
    {
      id: 'net-charge', g: 'md', programs: ['gromacs', 'lammps'],
      title: ['体系的总电荷不是零', 'The system has a net charge'],
      keys: ['总电荷不为零 加离子 中和', 'system has non-zero total charge not charge neutral net charge counterions neutralise genion'],
      patterns: [['gromacs', 1, 'System has non-zero total charge', /System has non-zero total charge:\s*-?\d*\.?\d+/], ['lammps', 1, 'System is not charge neutral', /System is not charge neutral, net charge = \S+/]],
      what: ['带净电荷的周期盒子，程序会悄悄补一层均匀的背景电荷。盒子不均匀时（比如有膜或蛋白质），这会带来假象，所以通常加离子把它中和。', 'For a periodic box with a net charge the program quietly adds a uniform background charge. In an uneven box, with a membrane or a protein, that causes artefacts, so one normally adds ions to neutralise it.'],
      causes: [['蛋白质或配体带电，还没加离子。', 'The protein or ligand is charged and no ions were added yet.'], ['数字不是整数：拓扑里某个残基的电荷有错。', 'The number is not whole: some residue has wrong charges in the topology.']],
      fixes: [
        { t: ['先看这个数是不是接近整数。不是，就去拓扑里找累计电荷从哪个残基开始不对。', 'See first whether the number is close to an integer. If not, find the residue in the topology where the running total stops being whole.'] },
        { t: ['接近整数：加反离子。', 'If it is, add counterions.'], code: { gromacs: 'gmx genion -s ions.tpr -p topol.top -pname NA -nname CL -neutral -o ions.gro', lammps: '# check the charges you set:\ncompute q all property/atom q\ncompute Q all reduce sum c_q\nthermo_style custom step temp c_Q' } }
      ],
      ok: ['grompp 不再提示净电荷，或者只剩 0.0001 这样的舍入误差。', 'grompp no longer mentions a net charge, or only a rounding error such as 0.0001 is left.'],
      avoid: ['不要手动改某个原子的电荷来凑零。', 'Do not adjust one atom’s charge by hand to make the total zero.'],
      links: [['em/index.html#c-computing', 'Ewald 求和和带电的盒子', 'Ewald sums and charged boxes'], ['em/index.html#demo-ewald', '动手看：Ewald 求和', 'Try it: Ewald summation']],
      docs: ['gmx-errors', 'gmx-genion', 'lmp-details']
    },
    {
      id: 'cutoff-box', g: 'md', programs: ['gromacs', 'openmm'],
      title: ['截断半径超过了半个盒子', 'The cut-off is longer than half the box'],
      keys: ['截断太长 盒子太小 最小镜像', 'cut-off longer than half the shortest box vector cutoff cannot be greater than half the periodic box size too small box minimum image'],
      patterns: [['gromacs', 3, 'is longer than half the shortest box vector', /cut-off .*is longer than half the shortest box vector/], ['openmm', 3, 'cutoff distance cannot be greater than half the periodic box size', /cutoff distance cannot be greater than half the periodic box size/]],
      what: ['盒子在各个方向上无限重复。截断超过半个盒子，一个原子就会和同一个邻居作用两次，甚至和自己的镜像作用。', 'The box repeats endlessly in every direction. With a cut-off longer than half the box, an atom would interact with the same neighbour twice, or even with its own image.'],
      causes: [['盒子太小，四周只留了一点水。', 'The box is too small, with only a thin layer of water.'], ['恒压的时候盒子缩小了。', 'The box shrank under pressure coupling.'], ['单位弄错：GROMACS 和 OpenMM 用 nm，不是 Å。', 'Wrong units: GROMACS and OpenMM use nm, not Å.']],
      fixes: [
        { t: ['把盒子做大：溶质到盒子边上至少留 1.0–1.2 nm。', 'Make the box larger: leave at least 1.0–1.2 nm from the solute to the edge.'], code: { gromacs: 'gmx editconf -f protein.gro -o box.gro -c -d 1.2 -bt dodecahedron', openmm: 'modeller.addSolvent(forcefield, padding=1.2*nanometer)' } },
        { t: ['实在放不大，才把截断调小，而且要看力场允不允许。', 'Only if the box cannot grow, shorten the cut-off, and check that your force field allows it.'], last: 1, code: { gromacs: 'rcoulomb = 0.9\nrvdw     = 0.9', openmm: 'nonbondedCutoff=0.9*nanometer' } }
      ],
      ok: ['盒子最短的一边大于截断的两倍，而且恒压以后还是。', 'The shortest box side is more than twice the cut-off, and stays so under constant pressure.'],
      avoid: ['不要随手改截断：很多力场的参数是配着特定的截断拟合的。', 'Do not change the cut-off lightly. Many force fields were fitted with a particular one.'],
      links: [['md/index.html#demo-pair', '动手看：截断半径和长程力', 'Try it: cutoffs and long-range forces']],
      docs: ['gmx-errors', 'omm-faq']
    },
    {
      id: 'lammps-style', g: 'md', programs: ['lammps'],
      title: ['LAMMPS 说不认识这个 style', 'LAMMPS does not recognise a style'],
      keys: ['unrecognized style 没有编译 安装包', 'unrecognized pair style unknown fix style package not installed kspace style reaxff mliap'],
      patterns: [['lammps', 3, 'style', /ERROR.*(?:Unrecognized|Unknown) \w+ style '?\S+/, { need: 'LAMMPS' }]],
      what: ['LAMMPS 由很多可选的包拼成，你手上这个可执行文件里没有编进这一个；也可能只是名字拼错了。', 'LAMMPS is assembled from many optional packages, and the executable you have was built without this one. Or the name is simply misspelled.'],
      causes: [['少编了一个包。', 'A package was not compiled in.'], ['名字拼错了，或者新版本改了名字。', 'The name is misspelled, or it changed in a newer version.'], ['加了包，却忘了重新编译或安装。', 'The package was enabled but LAMMPS was not rebuilt or reinstalled.']],
      fixes: [
        { t: ['看这个可执行文件里到底有哪些包和 style。', 'List the packages and styles in your executable.'], code: { lammps: 'lmp -h | less' } },
        { t: ['查手册那一页的 Restrictions，它写着要哪个包，然后打开它重新编译。', 'Look under Restrictions on the manual page of the style: it names the package. Enable it and rebuild.'], code: { lammps: 'cmake -D PKG_MOLECULE=on -D PKG_KSPACE=on -D PKG_RIGID=on ../cmake\ncmake --build . --target install' } },
        { t: ['集群上的模块：请管理员加，或者换一个带这个包的模块。', 'On a cluster module, ask the administrators to add it, or load a module that has it.'] }
      ],
      ok: ['lmp -h 的清单里有这个 style。', 'The style appears in the list printed by lmp -h.'],
      avoid: ['不要换成名字相近的另一个 style 来凑合：势函数不一样，结果就不一样。', 'Do not substitute a style with a similar name. A different potential gives a different answer.'],
      links: [['open-chem-index/index.html', '化学软件图谱：找软件和它的文档', 'Chemistry Software Atlas: find a program and its docs']],
      docs: ['lmp-details', 'lmp-build']
    },

    // ── 内存、时间、磁盘和队列 ─────────────────────────────────────────────
    {
      id: 'memory-program', g: 'machine', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'psi4', 'nwchem', 'qchem', 'vasp'],
      title: ['程序说内存不够', 'The program says it needs more memory'],
      keys: ['内存不足 内存不够 maxcore mem', 'not enough memory out of memory maxcore increase memory galloc could not allocate unable to allocate array'],
      patterns: [
        ['orca', 3, 'Please increase MaxCore', /Please increase MaxCore/, { ok: 'ORCA TERMINATED NORMALLY' }],
        ['orca', 3, 'Not enough memory available!', /Not enough memory available!/, { ok: 'ORCA TERMINATED NORMALLY' }],
        ['orca', 3, 'OUT OF MEMORY ERROR!', /OUT OF MEMORY ERROR!/],
        ['gaussian', 3, 'Out-of-memory error in routine', /Out-of-memory error in routine/, { more: 1 }],
        ['gaussian', 3, 'could not allocate memory', /galloc:\s+could not allocate memory/],
        ['nwchem', 3, 'increase memory in input line', /ptsalloc: increase memory in input line/],
        ['qchem', 3, 'Please set MEM_TOTAL larger than MEM_STATIC', /Please set MEM_TOTAL larger than MEM_STATIC/],
        ['', 3, 'Unable to allocate', /Unable to allocate \S+ \S*i?B? ?for an array with shape/]
      ],
      then: ['segfault', 'memory-killed'],
      what: ['程序按你给的上限分配内存，这一步放不下，就停了。机器上也许还有空的内存，但程序不会用超过你允许的量。', 'The program allocates memory up to the limit you set, and this step did not fit. The machine may have more to spare, but the program will not use more than you allowed.'],
      causes: [
        ['输入里没有写内存，用了很小的默认值（Gaussian 是 800 MB，Psi4 是 500 MiB）。', 'The input does not set the memory, so a small default applies (800 MB in Gaussian, 500 MiB in Psi4).'],
        ['ORCA 的 MaxCore 是“每个进程”的，不是总数。', 'In ORCA, MaxCore is per process, not the total.'],
        ['方法本身吃内存：频率、CCSD(T)、大基组。', 'The method itself is hungry: frequencies, CCSD(T), large basis sets.']
      ],
      fixes: [
        { t: ['把内存写明白，给机器留出余量。ORCA 建议 MaxCore × 进程数不超过总内存的 75%。', 'Set the memory explicitly and leave some headroom. ORCA advises keeping MaxCore × processes below 75% of the total.'], code: {
          orca: '%maxcore 3000          # MB per process\n%pal nprocs 8 end      # here: 24 GB in total, ask for 32 GB', gaussian: '%Mem=16GB\n%NProcShared=8', pyscf: 'mol.max_memory = 16000     # MB', psi4: 'memory 16 GB', nwchem: 'memory total 4000 mb', qchem: 'MEM_TOTAL   16000          ! MB', vasp: 'NCORE = 8          ! larger: less memory per core\nKPAR  = 1\nLREAL = A' } },
        { t: ['还是不够：进程数减半，每个进程就能多分一倍。', 'Still short: halve the number of processes, so that each one gets twice as much.'], only: ['orca', 'nwchem'], code: { orca: '%maxcore 6000\n%pal nprocs 4 end', nwchem: '# start fewer MPI processes and give each one more:\nmemory total 8000 mb' } },
        { t: ['换省内存的做法：RI / 密度拟合近似，或者先用小一点的基组。', 'Choose a lighter route: the RI / density-fitting approximation, or a smaller basis first.'], only: ['orca', 'pyscf'], code: { orca: '! B3LYP RIJCOSX def2-TZVP def2/J', pyscf: 'mf = mf.density_fit()' } }
      ],
      ok: ['作业跑完，不再有内存的警告；队列记下的最大内存比申请的少一截。', 'The job finishes without memory warnings, and the queue records a peak comfortably below what you requested.'],
      avoid: ['不要把 MaxCore 或 %Mem 设成机器的全部内存：程序会用超一点，系统就把它杀掉。', 'Do not give the program all the memory of the machine. It overshoots a little, and then the system kills it.'],
      links: [['workbench/index.html#batch', '计算工作台：生成带内存和时间的作业脚本', 'Workbench: job scripts with memory and time set'], ['code/index.html#p-input', '代码台：写输入时一起设内存', 'Code Desk: set the memory while writing an input']],
      docs: ['orca-trouble', 'orca-parallel', 'gau-running', 'gau-link0', 'pyscf-gto', 'psi4-input', 'nw-faq', 'qc-mem', 'vasp-memory', 'vasp-ncore']
    },
    {
      id: 'memory-killed', g: 'machine', pick: 1, programs: ['slurm', 'pbs', 'shell'],
      title: ['作业被系统杀掉了：内存超限（OOM、Killed）', 'The system killed the job for using too much memory (OOM, Killed)'],
      keys: ['内存超限 被杀 oom killed 137', 'oom kill oom_kill event killed exit code 137 out of memory exceeded job memory limit signal 9'],
      patterns: [['slurm', 3, 'oom_kill event', /Detected \d+ oom_kill event/], ['slurm', 3, 'OOM Killed', /have been OOM Killed/], ['slurm', 3, 'Exceeded job memory limit', /Exceeded job memory limit/], ['slurm', 3, 'OUT_OF_ME', /\bOUT_OF_ME(?:MORY|\+)/], ['shell', 3, 'Killed', /^(?:\S+: line \d+:\s+\d+ )?Killed(?:\s|$)/], ['shell', 3, 'Killed process', /Killed process \d+ \(/]],
      then: ['segfault', 'output-cut-off'],
      what: ['作业用的内存超过了向队列申请的量，系统直接把它停掉。程序没有机会留话，所以它自己的输出常常停在半句。', 'The job used more memory than it had requested, so the system stopped it at once. The program had no chance to say anything, which is why its own output often ends mid-sentence.'],
      causes: [
        ['申请的内存比程序里设的还少，或者刚好相等，没有余量。', 'The request is smaller than the limit set inside the program, or exactly equal with no headroom.'],
        ['ORCA 的 MaxCore 当成了总数：8 个进程就是 8 倍。', 'MaxCore in ORCA was taken for the total: with 8 processes it is 8 times as much.'],
        ['机器学习势或分析脚本一次读进了整条轨迹。', 'A machine-learned potential or an analysis script loaded a whole trajectory at once.']
      ],
      fixes: [
        { t: ['查这个作业实际用了多少。', 'See how much the job really used.'], code: { slurm: 'sacct -j 123456 --format=JobID,State,Elapsed,MaxRSS,ReqMem', shell: 'dmesg | grep -i "killed process"' } },
        { t: ['申请得比程序的上限多三成左右。--mem 是每个节点的总量。', 'Request about a third more than the limit inside the program. --mem is the total per node.'], code: { slurm: '#SBATCH --ntasks=8\n#SBATCH --mem=32G\n# ORCA: %maxcore 3000 with nprocs 8 (24 GB)\n# Gaussian: %Mem=24GB', pbs: '#PBS -l select=1:ncpus=8:mem=32gb' } },
        { t: ['申请不到更多，就把程序的上限或者进程数减小。', 'If you cannot get more, lower the limit inside the program or use fewer processes.'] }
      ],
      ok: ['sacct 里状态是 COMPLETED，MaxRSS 明显小于 ReqMem。', 'sacct shows COMPLETED, and MaxRSS is well below ReqMem.'],
      avoid: ['不要原样再交一遍。同样的输入会在同样的地方被杀。', 'Do not resubmit the same job. The same input will be killed at the same place.'],
      links: [['workbench/index.html#batch', '计算工作台：生成 Slurm 和 PBS 脚本', 'Workbench: write Slurm and PBS scripts']],
      docs: ['slurm-sbatch', 'slurm-states', 'slurm-sacct', 'slurm-src', 'orca-trouble', 'pbs-guide', 'bash-exit']
    },
    {
      id: 'time-limit', g: 'machine', pick: 1, programs: ['slurm', 'pbs', 'orca', 'gaussian', 'vasp', 'qe', 'cp2k', 'gromacs', 'lammps'],
      title: ['作业超时被停掉', 'The job ran out of time'],
      keys: ['超时 时间限制 walltime 队列 续算 接着算', 'time limit walltime exceeded cancelled due to time limit timeout job killed restart a calculation continue checkpoint'],
      patterns: [['slurm', 3, 'DUE TO TIME LIMIT', /CANCELLED AT \S+ DUE TO TIME LIMIT/], ['pbs', 3, 'PBS: job killed: walltime', /PBS: job killed: walltime \d+ exceeded limit \d+/], ['qe', 2, 'Maximum CPU time exceeded', /Maximum CPU time exceeded/]],
      then: ['output-cut-off', 'memory-killed'],
      what: ['申请的时间用完了，队列把作业停掉。计算本身没有错，多数程序都留了续算用的文件，不必从头来。', 'The requested time ran out and the queue stopped the job. Nothing is wrong with the calculation, and most programs leave files to continue from, so there is no need to start over.'],
      causes: [
        ['时间估得太少。', 'The estimate was too short.'],
        ['SCF 或优化没有收敛，一直在空转。', 'The SCF or the optimisation was not converging and kept spinning.'],
        ['并行没有生效，八个核只有一个在干活。', 'Parallel running was not in effect: eight cores were reserved and one was working.']
      ],
      fixes: [
        { t: ['先看它停下时在干什么。SCF 或优化在来回跳的话，加时间没有用，先看[[scf-oscillates]]和[[opt-step-limit]]。', 'See first what it was doing when it stopped. If the SCF or the optimisation was jumping about, more time will not help: see [[scf-oscillates]] and [[opt-step-limit]].'] },
        { t: ['从最后的文件接着算。写法看你用的程序。', 'Continue from the last files. The lines depend on your program.'], code: {
          orca: '# geometry from job.xyz, orbitals from a copy of job.gbw\n! B3LYP def2-SVP Opt MORead\n%moinp "old.gbw"\n* xyzfile 0 1 job.xyz', gaussian: '%Chk=job.chk\n# B3LYP/6-31G(d) Opt=Restart', vasp: '# shell (keep WAVECAR):\ncp CONTCAR POSCAR', qe: "&CONTROL\n  restart_mode = 'restart'\n  max_seconds = 82000     ! stop cleanly before the limit\n/", cp2k: '&EXT_RESTART\n  RESTART_FILE_NAME job-1.restart\n&END EXT_RESTART', gromacs: 'gmx mdrun -deffnm md -cpi md.cpt -maxh 23.5', lammps: 'restart 10000 a.restart b.restart   # write as you go\nread_restart a.restart               # then continue from it' } },
        { t: ['申请更多时间。大的频率计算可以拆成几个小作业。', 'Request more time. A large frequency job can be split into smaller ones.'], code: { slurm: '#SBATCH --time=2-00:00:00     # days-hours:minutes:seconds', pbs: '#PBS -l walltime=48:00:00', '*': '#SBATCH --time=2-00:00:00     # Slurm: days-hours:minutes:seconds\n#PBS -l walltime=48:00:00       # PBS' } }
      ],
      ok: ['接着算的作业从原来的地方往下走，能量和上次最后一步接得上。', 'The continued job picks up where it stopped, and its energy joins on to the last step.'],
      avoid: ['不要把停在半路的输出当成结果用，哪怕最后印着一个能量。', 'Do not use the interrupted output as a result, even if an energy is printed near the end.'],
      links: [['workbench/index.html#batch', '计算工作台：作业脚本', 'Workbench: job scripts'], ['code/index.html#p-output', '代码台：看优化走到了哪一步', 'Code Desk: see how far an optimisation got']],
      docs: ['slurm-sbatch', 'slurm-src-time', 'pbs-src', 'pbs-guide', 'orca-scf', 'gau-restart', 'gau-opt', 'vasp-opt', 'qe-input', 'cp2k-restart', 'gmx-mdrun', 'lmp-restart']
    },
    {
      id: 'disk-full', g: 'machine', programs: ['orca', 'gaussian', 'qe', 'shell'],
      title: ['磁盘满了，或者超过了配额', 'The disk is full, or your quota is used up'],
      keys: ['磁盘满 配额 临时文件 scratch', 'no space left on device disk quota exceeded erroneous write scratch full rwf'],
      patterns: [['', 3, 'No space left on device', /No space left on device/], ['', 3, 'isk quota exceeded', /[Dd]isk quota exceeded/], ['gaussian', 3, 'Erroneous write', /Erroneous write\./], ['orca', 3, 'TMatrixContainers::AddMatrix', /TMatrixContainers::AddMatrix/]],
      then: ['segfault', 'output-cut-off'],
      what: ['程序要写临时文件，写不下去了。相关方法和频率计算的临时文件可以有几十到几百 GB，常常远大于最后的结果。', 'The program could not write its temporary files. For correlated methods and frequencies these can take tens to hundreds of gigabytes, far more than the final result.'],
      causes: [['家目录配额很小，却拿它当临时目录。', 'The home directory has a small quota but is being used for scratch.'], ['以前崩掉的作业留下了大文件。', 'Earlier crashed jobs left large files behind.'], ['方法本身就要写很多。', 'The method simply writes a lot.']],
      fixes: [
        { t: ['看哪里满了，被什么占着。', 'Find out what is full and what fills it.'], code: 'df -h .\nquota -s\ndu -sh * | sort -h | tail' },
        { t: ['换到大的临时盘上算，算完只把要的文件搬回来。', 'Run on the large scratch disk and copy back only the files you need.'], code: { gaussian: 'export GAUSS_SCRDIR=/scratch/$USER/$SLURM_JOB_ID', orca: '# run the job inside the scratch directory\ncd /scratch/$USER/$SLURM_JOB_ID', qe: "&CONTROL\n  outdir = '/scratch/your_name/job1'\n/", '*': 'cd /scratch/$USER' } },
        { t: ['确认没有作业在用之后，删掉以前留下的临时文件（Gaussian 的 .rwf、ORCA 的 .tmp）。', 'Once you are sure no job is using them, delete leftover temporary files (.rwf from Gaussian, .tmp from ORCA).'] }
      ],
      ok: ['作业跑过原来写不下的那一步，df 显示还有余量。', 'The job gets past the step where it could not write, and df shows room to spare.'],
      avoid: ['清理前先看清楚：.chk、.gbw、WAVECAR 是续算要用的，不是垃圾。', 'Look before you delete. .chk, .gbw and WAVECAR files are needed to continue a job; they are not rubbish.'],
      links: [['workbench/index.html#batch', '计算工作台：作业脚本', 'Workbench: job scripts']],
      docs: ['orca-trouble', 'gau-running', 'gau-link0', 'qe-input']
    },
    {
      id: 'segfault', g: 'machine', programs: ['xtb', 'orca', 'lammps', 'shell'],
      title: ['段错误（Segmentation fault）', 'Segmentation fault'],
      keys: ['段错误 崩溃 signal 11 栈溢出', 'segmentation fault sigsegv signal 11 core dumped crash stack'],
      patterns: [['', 3, 'egmentation fault', /[Ss]egmentation fault/], ['', 3, 'SIGSEGV', /SIGSEGV/]],
      then: ['output-cut-off'],
      what: ['程序碰了不属于它的内存，系统把它停掉了。这句话本身不说明原因，要看它前面几行。', 'The program touched memory that does not belong to it, and the system stopped it. The message does not say why; look at the lines before it.'],
      causes: [
        ['内存或者栈空间不够。用 xTB 算大分子时先怀疑它。', 'Too little memory or stack space. With xTB on a large molecule, suspect this first.'],
        ['程序和它用的 MPI、数学库版本不配。', 'The program and its MPI or maths library do not match.'],
        ['MD 里原子飞走了。', 'In MD, atoms flew away.']
      ],
      fixes: [
        { t: ['往上翻二三十行，找第一条不正常的话，照那一条来查。', 'Scroll up twenty or thirty lines, find the first thing that looks wrong and follow that.'] },
        { t: ['放开栈的限制，再算一次。', 'Lift the stack limit and run again.'], code: { xtb: 'ulimit -s unlimited\nexport OMP_STACKSIZE=4G\nexport OMP_NUM_THREADS=8,1', '*': 'ulimit -s unlimited' } },
        { t: ['用一个水分子和一个核试。能过，问题在体系大小或内存；还是崩，问题在安装。', 'Try one water molecule on one core. If that works, the problem is size or memory; if it still crashes, it is the installation.'] }
      ],
      ok: ['小例子和原来的作业都能正常结束。', 'Both the small test and the original job end normally.'],
      avoid: ['不要一上来就重装程序，先跑小例子。', 'Do not reinstall the program first. Run the small test.'],
      links: [['code/index.html#p-check', '代码台：软件体检', 'Code Desk: software health check']],
      docs: ['xtb-setup', 'orca-trouble', 'bash-exit']
    },
    {
      id: 'mpi-launch', g: 'machine', programs: ['orca', 'gromacs', 'slurm'],
      title: ['并行没设对：启动方式或进程数有问题', 'Parallel set-up is wrong: the launch command or the number of processes'],
      keys: ['并行报错 mpirun 进程数太多 核数', 'mpi parallel not enough slots orca full pathname number of processes exceeds pairs domain decomposition too many ranks cores'],
      patterns: [
        ['orca', 3, 'ORCA has to be called with full pathname', /ORCA has to be called with full pathname/],
        ['orca', 3, 'I/O OPERATION FAILED', /I\/O OPERATION FAILED/, { unless: 'different ORCA version' }],
        ['orca', 3, 'Number of processes', /Number of processes (?:\(\d+\) )?in parallel calculation exceeds/],
        ['', 3, 'There are not enough slots available', /There are not enough slots available in the system/],
        ['gromacs', 3, 'There is no domain decomposition for', /There is no domain decomposition for \d+ ranks/]
      ],
      what: ['程序要开几个进程一起算，但是开不起来：要么启动的写法不对，要么要的进程数和分到的核对不上，要么体系太小，分不了那么多份。', 'The program tried to run several processes together and could not. The launch command is wrong, the number of processes does not match the cores you were given, or the system is too small to be split that many ways.'],
      causes: [
        ['在 ORCA 外面又套了一层 mpirun，或者没有写完整路径。', 'ORCA was wrapped in mpirun, or was started without its full path.'],
        ['脚本申请了 4 个任务，输入里却写 8 个进程。', 'The script requests 4 tasks but the input asks for 8 processes.'],
        ['分子太小、核太多。', 'The molecule is small and there are too many cores.']
      ],
      fixes: [
        { t: ['ORCA 用完整路径直接启动，它自己会去叫 mpirun。', 'Start ORCA directly with its full path. It calls mpirun by itself.'], only: ['orca'], code: { orca: '/opt/orca_6_1_0/orca job.inp > job.out     # no mpirun in front' } },
        { t: ['让申请的任务数和输入里的进程数一样。', 'Make the number of tasks you request equal the number of processes in the input.'], code: { orca: '#SBATCH --ntasks=8\n#SBATCH --cpus-per-task=1\n# and in the input:\n%pal nprocs 8 end', slurm: '#SBATCH --ntasks=8\n#SBATCH --cpus-per-task=1', gromacs: '#SBATCH --ntasks=1\n#SBATCH --cpus-per-task=8' } },
        { t: ['小体系少用几个核。', 'Use fewer cores for a small system.'], code: { orca: '%pal nprocs 4 end', gromacs: 'gmx mdrun -deffnm md -ntmpi 1 -ntomp 8', '*': '#SBATCH --ntasks=4' } }
      ],
      ok: ['ORCA 的输出开头写着实际用了几个并行进程；核数加倍，时间明显变短。', 'The top of the ORCA output states how many parallel processes it uses, and doubling the cores clearly shortens the run.'],
      avoid: ['不要用 --oversubscribe 硬塞更多进程，几个进程抢一个核只会更慢。', 'Do not force more processes in with --oversubscribe. Several processes fighting for one core are slower.'],
      links: [['workbench/index.html#batch', '计算工作台：作业脚本', 'Workbench: job scripts']],
      docs: ['orca-trouble', 'orca-parallel', 'gmx-errors', 'gmx-perf', 'ompi', 'ompi-src', 'slurm-sbatch']
    },
    {
      id: 'command-not-found', g: 'machine', programs: ['shell'],
      title: ['找不到程序、动态库或者 Python 包', 'The program, a library or a Python package cannot be found'],
      keys: ['命令找不到 没有模块 动态库 权限不够 环境没激活', 'command not found error while loading shared libraries no module named permission denied module load conda activate exit 127 126'],
      patterns: [['shell', 3, 'command not found', /command not found/], ['shell', 3, 'error while loading shared libraries', /error while loading shared libraries/], ['', 3, 'No module named', /(?:ModuleNotFoundError|ImportError): No module named/], ['shell', 3, 'ermission denied', /: [Pp]ermission denied\s*$/]],
      what: ['计算还没有开始。shell、系统或者 Python 在它知道的位置都找了一遍，没有找到你要的东西。', 'The calculation never started. The shell, the system or Python looked in all the places it knows and did not find what you asked for.'],
      causes: [
        ['脚本里没有 module load，或者没有激活 conda 环境。交互时能用，提交以后不能用，就是这个原因。', 'The script does not load the module or activate the conda environment. That is why it works at the prompt but not in a job.'],
        ['名字拼错了，或者程序没有执行权限。', 'The name is misspelled, or the file is not executable.'],
        ['pip 把包装到了另一个 Python 里。', 'pip installed the package into a different Python.']
      ],
      fixes: [
        { t: ['在脚本里把环境写全，不要依赖你登录时的设置。', 'Set up the whole environment inside the script instead of relying on your login settings.'], code: 'module purge\nmodule load orca        # see: module avail\nsource ~/miniforge3/bin/activate chem\nwhich orca xtb python' },
        { t: ['缺动态库：看缺的是哪一个，再载入带它的模块。', 'A missing library: see which one, then load the module that provides it.'], code: 'ldd $(which orca) | grep "not found"\nexport LD_LIBRARY_PATH=/path/to/lib:$LD_LIBRARY_PATH' },
        { t: ['Python 包：用同一个 python 来装，再用它来跑。', 'A Python package: install it with the same python that will run the script.'], code: 'python -m pip install pyscf\npython -c "import pyscf; print(pyscf.__version__)"' },
        { t: ['Permission denied：给脚本加执行权限。', 'Permission denied: make the script executable.'], code: 'chmod +x run.sh' }
      ],
      ok: ['在作业里跑 which，印出来的正是你想用的那个路径。', 'Running which inside the job prints exactly the path you meant.'],
      avoid: ['不要在集群上用 sudo，或者把系统目录的权限改掉。', 'Do not use sudo on a cluster or change the permissions of system directories.'],
      links: [['code/index.html#p-check', '代码台：查一个软件的版本和安装方法', 'Code Desk: look up a package and how to install it'], ['programming/index.html', '编程语言教学区', 'Programming languages']],
      docs: ['bash-exit', 'bash-search', 'ldso', 'py-exc']
    },
    {
      id: 'job-rejected', g: 'machine', programs: ['slurm'],
      title: ['作业交不上去', 'The job is rejected on submission'],
      keys: ['提交失败 sbatch 报错 分区 账户', 'batch job submission failed sbatch error invalid partition account requested node configuration is not available'],
      patterns: [['slurm', 3, 'Batch job submission failed', /Batch job submission failed: .+/]],
      what: ['作业还没有开始排队，调度器就退回来了。冒号后面那半句写着原因：要的资源这个分区给不了，或者账户、分区的名字不对。', 'The scheduler turned the job away before it even queued. The words after the colon give the reason: this partition cannot provide those resources, or the account or partition name is wrong.'],
      causes: [['核数、内存或时间超过了分区的上限。', 'The cores, memory or time exceed the limits of the partition.'], ['分区或账户的名字写错了。', 'The partition or account name is wrong.']],
      fixes: [
        { t: ['看有哪些分区，各自的上限是多少。', 'See which partitions exist and what their limits are.'], code: { slurm: 'sinfo -o "%P %l %c %m"      # partition, time limit, cores, memory (MB)' } },
        { t: ['先只检查、不提交，改到通过为止。', 'Check without submitting until it passes.'], code: { slurm: 'sbatch --test-only job.sh' } }
      ],
      ok: ['sbatch 印出“Submitted batch job”和一个编号。', 'sbatch prints “Submitted batch job” and a number.'],
      avoid: ['不要抄别的集群的脚本就用：分区和账户的名字每个地方都不一样。', 'Do not reuse a script from another cluster as it is. Partition and account names differ everywhere.'],
      links: [['workbench/index.html#batch', '计算工作台：作业脚本', 'Workbench: job scripts']],
      docs: ['slurm-sbatch', 'slurm-sinfo']
    },
    {
      id: 'output-cut-off', g: 'machine', pick: 1, programs: ['orca', 'gaussian', 'vasp', 'cp2k', 'slurm', 'pbs'],
      title: ['输出停在半路，没有任何报错', 'The output just stops, with no error at all'],
      keys: ['输出中断 没有报错 突然停 没有结束语', 'output stops no error message truncated cut off incomplete no normal termination job disappeared'],
      what: ['程序正常结束或者自己出错，一般都会留一句话。什么都没有留下，多半是被外面停掉的：队列、系统，或者关掉的终端。', 'A program that ends normally, or fails by itself, usually leaves a message. If there is none, something outside probably stopped it: the queue, the system, or a closed terminal.'],
      causes: [
        ['时间或内存超限，那句话写在队列自己的文件里，不在程序的输出里。', 'It exceeded its time or memory. That message is in the queue’s own file, not in the program’s output.'],
        ['磁盘满了，最后几行没有写进去。', 'The disk was full and the last lines were never written.'],
        ['在登录节点上直接跑，关掉窗口它就跟着停了。', 'It ran on a login node and died when the window was closed.'],
        ['其实还在跑，只是输出还没有刷新。', 'It is still running and the output has not been flushed yet.']
      ],
      fixes: [
        { t: ['先看它是不是还在跑，或者怎么结束的。', 'See whether it is still running, or how it ended.'], code: { slurm: 'squeue -u $USER\nsacct -j 123456 --format=JobID,State,ExitCode,Elapsed,MaxRSS', pbs: 'qstat -u $USER' } },
        { t: ['看队列的输出文件。把它的最后几行贴到上面的框里。', 'Read the queue’s own output file, and paste its last lines into the box above.'], code: { slurm: 'tail -30 slurm-123456.out', pbs: 'tail -30 job.sh.e123456' } },
        { t: ['State 是 TIMEOUT，去看[[time-limit]]；是 OUT_OF_MEMORY，去看[[memory-killed]]。', 'If State is TIMEOUT, see [[time-limit]]. If it is OUT_OF_MEMORY, see [[memory-killed]].'] }
      ],
      ok: ['重新跑以后，输出的最后是程序自己的结束语。', 'After the rerun, the output ends with the program’s own closing words.'],
      avoid: ['不要从停在半路的输出里抄能量：那一步可能还没收敛。', 'Do not copy an energy from an output that stops halfway. That step may not have converged.'],
      links: [['code/index.html#p-output', '代码台：看输出到底走到了哪一步', 'Code Desk: see how far an output got']],
      docs: ['orca-trouble', 'slurm-sacct', 'slurm-states', 'pbs-guide']
    },
    {
      id: 'too-slow', g: 'machine', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'vasp', 'gromacs'],
      title: ['算得太慢了', 'The job is far too slow'],
      keys: ['太慢 加速 并行效率 算不完', 'too slow speed up takes forever parallel efficiency scaling faster'],
      what: ['慢常常不是机器的问题，是方法选重了，或者核没有真的用上。先用一个小例子量一量，再决定改哪里。', 'Slowness is often not the machine’s fault. The method is heavier than it needs to be, or the cores are not really in use. Measure a small case first, then decide what to change.'],
      causes: [
        ['结构优化用了大基组和杂化泛函，其实小一档就够。', 'The optimisation uses a large basis and a hybrid functional where a smaller one would do.'],
        ['没有打开 RI 或密度拟合近似。', 'The RI or density-fitting approximation is off.'],
        ['核太多，进程之间等来等去；或者只有一个核在算。', 'Too many cores waiting for each other, or only one core working.'],
        ['每一步 SCF 都要几十轮才收敛。', 'Every SCF needs dozens of rounds.']
      ],
      fixes: [
        { t: ['分两步走：便宜的方法优化结构和算频率，贵的方法只算一次能量。', 'Work in two stages: a cheap method for the structure and frequencies, and the expensive one for a single energy.'], code: { orca: '# job 1:\n! r2SCAN-3c Opt Freq\n# job 2, on the optimised structure:\n! wB97X-V def2-TZVPP', gaussian: '# B3LYP/def2SVP EmpiricalDispersion=GD3BJ Opt Freq\n...\n# then: wB97XD/def2TZVP SP Geom=AllCheck Guess=Read', '*': '# optimise with a small basis, then one single point with a large one' } },
        { t: ['打开 RI（密度拟合）近似：快很多，带来的误差通常比基组本身的误差小得多。', 'Switch on the RI (density-fitting) approximation. It is much faster, and its error is usually much smaller than that of the basis set.'], only: ['orca', 'pyscf'], code: { orca: '! B3LYP RIJCOSX def2-TZVP def2/J', pyscf: 'mf = mf.density_fit()' } },
        { t: ['三十个原子以上的晶胞：投影算符改在实空间里算。', 'Cells with more than about 30 atoms: evaluate the projectors in real space.'], only: ['vasp'], code: { vasp: 'LREAL = Auto' } },
        { t: ['用 1、4、8、16 个核各跑几步，看时间。ORCA 的 RI-DFT 大约到 16 个进程就不再划算。', 'Time a few steps on 1, 4, 8 and 16 cores. RI-DFT in ORCA stops paying off at about 16 processes.'], code: { gromacs: 'gmx mdrun -deffnm md -ntmpi 1 -ntomp 8 -nsteps 5000   # compare ns/day', '*': 'grep -i "total run time" job*.out' } },
        { t: ['换一个快几个量级的办法打头阵：xTB，或者机器学习势。它们适合筛选和预优化，最后仍要用 DFT 核对。', 'Send something orders of magnitude faster ahead: xTB or a machine-learned potential. They suit screening and pre-optimisation; check the final answer with DFT.'], last: 1, code: 'xtb mol.xyz --opt' }
      ],
      ok: ['小例子上量过：核数加倍，时间接近减半；换了近似，相对能量几乎不变。', 'Measured on a small case: doubling the cores nearly halves the time, and the approximation hardly changes relative energies.'],
      avoid: ['不要靠放松收敛标准来换速度，省下的时间会在后面的虚频上赔回去。', 'Do not buy speed with looser thresholds. You will pay it back later in imaginary frequencies.'],
      links: [['models/index.html#xtb', '在线用 xTB 先算一遍', 'Run xTB online first'], ['nequip/index.html#demo-cost', '机器学习势能快多少', 'How much faster machine-learned potentials are'], ['dft/index.html#c-practice', '选泛函和基组', 'Choosing functionals and basis sets']],
      docs: ['orca-recommend', 'orca-parallel', 'gau-dft', 'gau-basis', 'pyscf-scf', 'vasp-lreal', 'gmx-perf', 'gmx-mdrun', 'xtb-opt']
    },

    // ── 程序不认输入 ───────────────────────────────────────────────────────
    {
      id: 'input-keyword', g: 'input', pick: 1, programs: ['orca', 'gaussian', 'qchem', 'qe', 'cp2k', 'nwchem'],
      title: ['有个关键词程序不认识', 'The program does not recognise a keyword'],
      keys: ['关键词写错 拼写 语法错误 不认识', 'unrecognized keyword syntax error typo unknown identifier qperr illegal rem input bad line in namelist'],
      patterns: [
        ['orca', 3, 'IN SIMPLE INPUT LINE', /UNRECOGNIZED OR DUPLICATED KEYWORD\(S\) IN SIMPLE INPUT LINE/, { more: 1 }],
        ['orca', 3, 'Unknown identifier in', /Unknown identifier in \S+.* block line/, { more: 1 }],
        ['gaussian', 3, 'QPErr ---', /QPErr --- A syntax error was detected in the input line/, { more: 2 }],
        ['qchem', 3, 'Illegal rem input in read_rem', /Illegal rem input in read_rem/],
        ['qe', 3, 'bad line in namelist', /bad line in namelist &?\w+/],
        ['cp2k', 3, 'found an unknown keyword', /found an unknown keyword/, { more: 1 }],
        ['cp2k', 3, 'unknown subsection', /unknown subsection/, { more: 1 }],
        ['cp2k', 3, 'invalid value for enumeration', /invalid value for enumeration/],
        ['nwchem', 3, 'There is an error in the input file', /There is an error in the input file/]
      ],
      what: ['计算还没开始，程序在读输入时就停了：有一个词它不认识，或者同一个词写了两遍。这是最好修的一类报错。', 'The calculation has not started. While reading the input the program met a word it does not know, or the same word twice. This is the easiest kind of error to fix.'],
      causes: [
        ['拼写错误，比如 B3LPY、FEQ。', 'A typing slip, such as B3LPY or FEQ.'],
        ['关键词是别的程序的写法：Gaussian 写 6-31G(d)，不写 def2-TZVP（它叫 def2TZVP）。', 'The keyword belongs to another program: def2-TZVP is written def2TZVP in Gaussian.'],
        ['从旧版本的输入抄来的，新版本已经改名或删掉了。', 'It was copied from an input for an older version, and has since been renamed or removed.'],
        ['ORCA 的块关键词（%scf 里的）写到了 ! 那一行。', 'A block keyword (one that belongs in %scf) was put on the ! line in ORCA.']
      ],
      fixes: [
        { t: ['看报错的下一行：ORCA 直接印出那个词，Gaussian 用一个撇号标出读到了哪里。', 'Read the line after the message. ORCA prints the word itself; Gaussian marks the place it reached with an apostrophe.'] },
        { t: ['每次只留一个关键词试，或者从能用的最简单的输入开始往上加。', 'Try the keywords one at a time, or start from the simplest input that works and add to it.'], code: { orca: '! HF def2-SVP\n* xyz 0 1\nO  0.000  0.000  0.000\nH  0.000  0.757  0.587\nH  0.000 -0.757  0.587\n*', gaussian: '# HF/3-21G\n\nwater\n\n0 1\nO  0.000  0.000  0.000\nH  0.000  0.757  0.587\nH  0.000 -0.757  0.587\n\n', qchem: '$rem\n  METHOD   HF\n  BASIS    def2-SVP\n$end', qe: "&SYSTEM\n  ibrav = 0, nat = 2, ntyp = 1,\n  ecutwfc = 40\n/", nwchem: 'geometry units angstroms\n  O  0.000  0.000  0.000\n  H  0.000  0.757  0.587\n  H  0.000 -0.757  0.587\nend\nbasis\n  * library 6-31g\nend\ntask scf energy' } },
        { t: ['让代码台按你的分子写一份输入，再照着改。', 'Let the Code Desk write an input for your molecule and compare.'] }
      ],
      ok: ['程序过了读输入这一关，开始打印基组和第一轮 SCF。', 'The program gets past reading the input and prints the basis set and the first SCF round.'],
      avoid: ['不要把报错的关键词删掉就完事：先弄清它本来要干什么，换成这个版本里的写法。', 'Do not simply delete the offending keyword. Find out what it was for and use the spelling of your version.'],
      links: [['code/index.html#p-input', '代码台：生成十种程序的输入', 'Code Desk: write inputs for ten programs']],
      docs: ['orca-trouble', 'orca-input', 'gau-dft', 'gau-basis', 'gau-running', 'nw-start', 'qc-rem', 'qe-input', 'cp2k-parse']
    },
    {
      id: 'input-structure', g: 'input', programs: ['orca', 'gaussian', 'qchem', 'cp2k'],
      title: ['输入文件的格式不完整：少了空行、end 或者坐标', 'The input file is incomplete: a blank line, an end or the coordinates are missing'],
      keys: ['少空行 缺 end 坐标格式 l101', 'missing blank line missing end coordinates format end of file in zsymb no atoms in this input structure wanted an integer l101'],
      patterns: [
        ['orca', 3, 'You must have a [COORDS]', /You must have a \[COORDS\]/],
        ['orca', 3, "'END' expected in COORDS", /'END' expected in COORDS/],
        ['orca', 3, "'END' was expected at the end of", /'END' was expected at the end of/, { more: 1 }],
        ['orca', 3, "ERROR: expect a '$'", /ERROR: expect a '\$'/, { more: 1 }],
        ['orca', 3, 'Unrecognized symbol in', /Unrecognized symbol in \S+ block line/, { more: 1 }],
        ['orca', 3, 'could not read ctyp, charge and multiplicity', /could not read ctyp, charge and multiplicity/],
        ['gaussian', 3, 'End of file in ZSymb', /End of file in ZSymb/],
        ['gaussian', 3, 'There are no atoms in this input structure', /There are no atoms in this input structure/],
        ['gaussian', 3, 'Wanted an integer as input', /Wanted an integer as input/, { more: 1 }],
        ['qchem', 3, 'Missing $end for', /Missing \$end for \$\w+ section/],
        ['cp2k', 3, 'unexpected end of file while parsing section', /unexpected end of file while parsing section/]
      ],
      what: ['每个程序都靠空行、end 或星号来认出一段到哪里结束。少了一个，后面的内容就全被读错位了。', 'Each program relies on blank lines, end or an asterisk to know where a section stops. With one missing, everything after it is read in the wrong place.'],
      causes: [
        ['Gaussian：坐标后面少了一个空行，文件最后也要有空行。', 'Gaussian: the blank line after the coordinates is missing. The file must also end with one.'],
        ['ORCA：% 开头的块没有用 end 收尾，或者坐标后面少了 *。', 'ORCA: a % block is not closed with end, or the * after the coordinates is missing.'],
        ['ORCA：%maxcore、%moinp 只有一行，后面多写了 end。', 'ORCA: %maxcore and %moinp are single lines, and an extra end follows them.'],
        ['电荷和多重度那一行漏了，坐标被当成了它。', 'The line with charge and multiplicity is missing, and a coordinate was read in its place.']
      ],
      fixes: [
        { t: ['和下面这个最小的例子一行行对。', 'Compare line by line with this smallest example.'], code: {
          orca: '! B3LYP def2-SVP\n%maxcore 3000          # one line, no end\n%scf\n  MaxIter 300\nend                    # a block needs end\n* xyz 0 1\nO  0.000  0.000  0.000\nH  0.000  0.757  0.587\nH  0.000 -0.757  0.587\n*                      # closes the coordinates', gaussian: '%Chk=water.chk\n# B3LYP/6-31G(d) Opt\n                       (blank)\nwater\n                       (blank)\n0 1\nO  0.000  0.000  0.000\nH  0.000  0.757  0.587\nH  0.000 -0.757  0.587\n                       (blank)', qchem: '$molecule\n0 1\nO  0.000  0.000  0.000\nH  0.000  0.757  0.587\nH  0.000 -0.757  0.587\n$end\n\n$rem\n  METHOD   B3LYP\n  BASIS    def2-SVP\n$end' } },
        { t: ['ORCA 读外部坐标用 *xyzfile，这时后面不要再写 *。', 'To read coordinates from a file in ORCA use *xyzfile, and do not add a closing *.'], only: ['orca'], code: { orca: '* xyzfile 0 1 water.xyz' } }
      ],
      ok: ['程序把读到的坐标原样印了出来，原子数也对。', 'The program prints the coordinates it read, with the right number of atoms.'],
      avoid: ['不要用 Word 编辑输入文件，它会加进看不见的字符。', 'Do not edit input files in Word. It adds invisible characters.'],
      links: [['code/index.html#p-input', '代码台：生成格式正确的输入', 'Code Desk: write a correctly formatted input']],
      docs: ['orca-trouble', 'orca-coords', 'orca-input', 'gau-molspec', 'gau-running', 'qc-molecule', 'qc-rem', 'cp2k-parse']
    },
    {
      id: 'basis-missing', g: 'input', pick: 1, programs: ['orca', 'gaussian', 'pyscf', 'psi4', 'qchem', 'cp2k'],
      title: ['这个元素没有基组（多半是重元素）', 'An element has no basis set (usually a heavy one)'],
      keys: ['基组没有这个元素 赝势 重元素 碘 钯 铂', 'basis set not available for element no basis functions atomic number out of range ecp pseudopotential heavy atom iodine palladium platinum'],
      patterns: [
        ['orca', 3, 'There are no main', /There are no main\s+basis functions on atom number/],
        ['gaussian', 3, 'Atomic number out of range for', /Atomic number out of range for/],
        ['gaussian', 3, 'End of file reading basis center', /End of file reading basis center/],
        ['gaussian', 3, 'EOF while reading ECP pointer card', /EOF while reading ECP pointer card/],
        ['pyscf', 3, 'BasisNotFoundError', /BasisNotFoundError/],
        ['psi4', 3, 'Unable to find a basis set for atom', /Unable to find a basis set for atom/],
        ['qchem', 3, 'Basis not supported for the above atom', /Basis not supported for the above atom/],
        ['cp2k', 3, 'The requested basis set <', /The requested basis set <.+> for element <.+> was not/],
        ['cp2k', 3, 'was not found in the potential file', /was not found in the potential file/]
      ],
      what: ['每个基组只覆盖一部分元素。6-31G(d) 到氪就没有了，碘、钯、铂要用带赝势的基组，比如 def2 或 LANL2DZ。', 'Every basis set covers only some elements. 6-31G(d) stops at krypton, so iodine, palladium and platinum need a set with an effective core potential, such as def2 or LANL2DZ.'],
      causes: [
        ['分子里有重元素，基组却是给轻元素用的。', 'The molecule has a heavy element and the basis set was made for light ones.'],
        ['Gaussian 用 Gen 或 GenECP 时，漏写了某个元素，或者最后少了空行。', 'With Gen or GenECP in Gaussian, an element was left out or the final blank line is missing.'],
        ['CP2K 的 KIND 里，基组名和文件里的不一致。', 'In CP2K, the name in KIND does not match the one in the basis file.']
      ],
      fixes: [
        { t: ['换成覆盖面广的基组。def2 系列到氡都有，重元素配着赝势用；PySCF 和 Q-Chem 要自己把赝势也写上。', 'Use a set with wide coverage. The def2 family reaches radon and pairs heavy elements with core potentials; in PySCF and Q-Chem you must name the potential as well.'], code: { orca: '! B3LYP def2-TZVP', gaussian: '# B3LYP/def2TZVP', pyscf: "mol.basis = 'def2-tzvp'\nmol.ecp = 'def2-tzvp'       # say it explicitly for heavy elements", psi4: 'set basis def2-tzvp', qchem: 'BASIS   def2-TZVP\nECP     def2-ECP     ! needed for Rb and heavier', cp2k: '&KIND Pd\n  BASIS_SET DZVP-MOLOPT-SR-GTH\n  POTENTIAL GTH-PBE\n&END KIND' } },
        { t: ['或者只给那个元素换一个。', 'Or change it for that element only.'], only: ['orca', 'gaussian', 'pyscf', 'psi4'], code: { orca: '! B3LYP 6-31G(d)\n%basis\n  NewGTO I "def2-TZVP" end\n  NewECP I "def2-ECP" end\nend', gaussian: '# B3LYP/GenECP\n...\nC H O 0\n6-31G(d)\n****\nI 0\nLANL2DZ\n****\n\nI 0\nLANL2DZ\n\n', pyscf: "mol.basis = {'default': '6-31g*', 'I': 'lanl2dz'}\nmol.ecp = {'I': 'lanl2dz'}", psi4: 'basis {\n  assign 6-31G*\n  assign I def2-TZVP\n}' } },
        { t: ['在输出里核对每个元素实际用了什么。', 'Check in the output what each element really received.'], only: ['orca', 'gaussian'], code: { orca: '! PrintBasis', gaussian: '# B3LYP/GenECP GFInput' } }
      ],
      ok: ['输出里每个元素都列出了基函数，重元素还写着赝势替掉了几个内层电子。', 'The output lists basis functions for every element and says how many core electrons a potential replaces in the heavy ones.'],
      avoid: ['不要给同一个体系的不同部分随便混基组，只为了能跑。要比较的分子，基组必须一样。', 'Do not mix basis sets at random just to make it run. Molecules you compare must use the same ones.'],
      links: [['dft/index.html#c-basis', '基组、赝势和 k 点', 'Basis sets, pseudopotentials and k-points'], ['code/index.html#p-input', '代码台：写带赝势的输入', 'Code Desk: inputs with core potentials']],
      docs: ['orca-trouble', 'orca-basis', 'gau-basis', 'gau-gen', 'pyscf-gto', 'psi4-basis', 'qc-ecp', 'cp2k-kind'], then: ['opt-wanders']
    },
    {
      id: 'aux-basis', g: 'input', programs: ['orca'],
      title: ['ORCA：缺辅助基组，或者 RI 没有写全', 'ORCA: an auxiliary basis is missing, or RI is only half specified'],
      keys: ['辅助基组 RI RIJCOSX DLPNO', 'auxiliary basis auxc missing ri is on but the hf exchange must be handled somehow def2/j rijcosx dlpno'],
      patterns: [['orca', 3, 'needs an AuxC basis', /needs an AuxC basis but none was defined/], ['orca', 3, 'basis functions on atom number', /There are no (?!main\b)\S+\s+basis functions on atom number/], ['orca', 3, 'requested but not available in SHARK', /Aux\/\w+ requested but not available in SHARK/], ['orca', 3, 'RI is on but the HF exchange must be handled somehow', /RI is on but the HF exchange must be handled somehow/]],
      what: ['RI 近似要用第二套基组（辅助基组）来展开电子密度。你用了要它的方法，却没有说用哪一套。', 'The RI approximation expands the electron density in a second, auxiliary basis set. You chose a method that needs one without saying which.'],
      causes: [['用了 RI-MP2、DLPNO-CCSD(T) 或双杂化泛函，没有写 /C 基组。', 'RI-MP2, DLPNO-CCSD(T) or a double hybrid was requested without a /C basis.'], ['杂化泛函只写了 RI，没有说交换积分怎么算。', 'A hybrid functional was combined with plain RI, without saying how to treat exchange.']],
      fixes: [
        { t: ['补上和主基组配套的辅助基组。', 'Add the auxiliary basis that belongs to your main one.'], code: { orca: '! DLPNO-CCSD(T) cc-pVTZ cc-pVTZ/C TightSCF\n! B3LYP RIJCOSX def2-TZVP def2/J\n! B2PLYP def2-TZVP def2-TZVP/C def2/J RIJCOSX' } },
        { t: ['没有现成的，就让 ORCA 自动生成。', 'If there is none, let ORCA generate it.'], code: { orca: '! B3LYP RIJCOSX ma-def2-TZVP AutoAux' } }
      ],
      ok: ['输出开头列出了 AuxJ 或 AuxC 基组的信息。', 'The top of the output lists the AuxJ or AuxC basis set.'],
      avoid: ['AutoAux 生成的基组可能线性相关。出现这类警告，就换回现成的辅助基组。', 'AutoAux can produce linearly dependent functions. If you see such a warning, go back to a published auxiliary basis.'],
      links: [['chemistry/computational/index.html#c-correlation', '电子相关', 'Electron correlation']],
      docs: ['orca-trouble', 'orca-basis', 'orca-recommend'], then: ['linear-dependence']
    },
    {
      id: 'old-orbitals', g: 'input', programs: ['orca', 'gaussian'],
      title: ['读不进上次的轨道或检查点文件', 'The old orbitals or checkpoint file cannot be read'],
      keys: ['读轨道失败 chk gbw 版本不对 续算', 'no data on chk file basis set data is not on the checkpoint file gbw corrupt different version no orbitals found moread guess read restart'],
      patterns: [['orca', 3, 'No orbitals were found in the gbw file', /No orbitals were found in the gbw file/], ['orca', 3, 'Input geometry does not match current geometry', /Input geometry does not match current geometry/], ['orca', 2, 'different ORCA version', /Your GBWFile is either corrupt or from a different ORCA version/], ['gaussian', 3, 'No data on chk file', /No data on chk file/], ['gaussian', 3, 'Basis set data is not on the checkpoint file', /Basis set data is not on the checkpoint file/]],
      what: ['你让程序从上一次的结果接着算，可是那个文件里没有它要的东西：文件是空的、属于另一个分子，或者是别的版本写的。', 'You asked the program to continue from an earlier result, but the file does not hold what it needs. It is empty, belongs to another molecule, or was written by another version.'],
      causes: [
        ['上一个作业没跑多久就停了，还没来得及存轨道。', 'The earlier job stopped before it saved any orbitals.'],
        ['ORCA：新旧两个作业同名，旧的 .gbw 一开始就被覆盖了。', 'ORCA: the old and new jobs have the same name, so the old .gbw was overwritten at the start.'],
        ['改了原子的顺序或个数，旧文件却还在目录里。', 'Atoms were reordered or removed while the old files were still in the folder.']
      ],
      fixes: [
        { t: ['看文件在不在、大小是不是 0。', 'See whether the file exists and is not empty.'], code: 'ls -l *.gbw *.chk' },
        { t: ['换个名字再读，别和新作业同名。', 'Read it under a different name from the new job.'], code: { orca: '# shell: cp job.gbw old.gbw\n! MORead\n%moinp "old.gbw"', gaussian: '%OldChk=old.chk\n%Chk=new.chk\n# B3LYP/6-31G(d) Guess=Read Geom=AllCheck' } },
        { t: ['ORCA 版本不同：加 Rescue，它会少做一些检查，所以要自己确认分子是同一个。', 'A different ORCA version: add Rescue. It skips some checks, so make sure yourself that the molecule is the same.'], only: ['orca'], code: { orca: '! Rescue MORead\n%moinp "old.gbw"' } },
        { t: ['都不行，就从头算。', 'If nothing helps, start from scratch.'], code: { orca: '! NoAutoStart', gaussian: '# B3LYP/6-31G(d)      (without Guess=Read)' } }
      ],
      ok: ['SCF 从很低的误差开始，十来轮就收敛。', 'The SCF starts with a small error and converges in about ten rounds.'],
      avoid: ['不要用别的分子的轨道来“凑”。能读进去，不等于初猜是对的。', 'Do not make do with orbitals of another molecule. Being readable does not make them a good guess.'],
      links: [['code/index.html#p-input', '代码台：写续算的输入', 'Code Desk: write the input']],
      docs: ['orca-trouble', 'orcalib-scf', 'gau-guess', 'gau-geom', 'gau-restart']
    },
    {
      id: 'file-not-found', g: 'input', programs: ['orca', 'qe', 'gromacs', 'shell'],
      title: ['找不到输入里写的那个文件', 'A file named in the input cannot be found'],
      keys: ['找不到文件 路径 赝势文件', 'cannot open file no such file or directory filenotfounderror pseudopotential not found pseudo_dir does not exist or is not accessible'],
      patterns: [['orca', 3, 'CANNOT OPEN FILE', /CANNOT OPEN FILE/, { more: 1 }], ['orca', 3, 'Cannot open GBW file', /Cannot open GBW file/], ['qe', 3, 'not found', /^\s*file \S+ not found\s*$/, { need: 'Error in routine readpp' }], ['gromacs', 3, 'does not exist or is not accessible', /File '.+' does not exist or is not accessible/], ['shell', 3, 'No such file or directory', /^(?!\s*(?:rm|mv|cp|ls|cat|tail|head|du): ).*No such file or directory/], ['shell', 1, 'No such file or directory', /^\s*(?:mv|cp|ls|cat|tail|head): .*No such file or directory/]],
      what: ['程序照着你写的名字去找文件，没有找到。它是从作业运行的那个目录开始找的，不是从输入文件所在的目录。', 'The program looked for a file under the name you gave and did not find it. It starts from the directory in which the job runs, not from where the input file lies.'],
      causes: [
        ['在临时盘上算，忘了把坐标或赝势一起拷过去。', 'The job runs on scratch and the coordinates or pseudopotentials were not copied there.'],
        ['大小写不一样：Linux 上 Water.xyz 和 water.xyz 是两个文件。', 'The case differs: on Linux, Water.xyz and water.xyz are two files.'],
        ['ORCA：*xyzfile 后面的文件名加了引号。', 'ORCA: the file name after *xyzfile was put in quotation marks.']
      ],
      fixes: [
        { t: ['在脚本里先印出当前目录和文件清单。', 'Let the script print the current directory and its files first.'], code: 'pwd\nls -l' },
        { t: ['用完整路径，或者先把文件拷过去。', 'Use the full path, or copy the files over first.'], code: { orca: '* xyzfile 0 1 water.xyz        # no quotes here\n%moinp "old.gbw"               # quotes needed here', qe: "&CONTROL\n  pseudo_dir = '/home/your_name/pseudo'\n/", gromacs: 'gmx grompp -f em.mdp -c box.gro -p topol.top -o em.tpr', '*': 'cd $PBS_O_WORKDIR         # PBS starts in your home directory' } }
      ],
      ok: ['程序印出从文件里读到的内容，比如坐标或赝势的价电子数。', 'The program prints what it read from the file, such as the coordinates or the valence electrons of the pseudopotential.'],
      avoid: ['不要在文件名里用空格和中文，有些程序读到空格就停了。', 'Avoid spaces and accented characters in file names. Some programs stop reading at a space.'],
      links: [['workbench/index.html#batch', '计算工作台：作业脚本', 'Workbench: job scripts']],
      docs: ['orca-trouble', 'qe-input', 'qe-pseudo', 'bash-exit', 'gmx-errors']
    },
    {
      id: 'bad-characters', g: 'input', programs: ['orca', 'slurm', 'shell'],
      title: ['输入里混进了看不见的坏字符', 'The input contains invisible bad characters'],
      keys: ['中文标点 全角 不可见字符 换行符 windows 引号', 'non-ascii character dos line breaks carriage return invalid character smart quotes full-width punctuation windows line endings'],
      patterns: [['orca', 3, 'non-ASCII character(s) found', /non-ASCII character\(s\) found/, { more: 1 }], ['slurm', 3, 'contains DOS line breaks', /Batch script contains DOS line breaks/], ['', 3, 'invalid character', /SyntaxError: invalid character/], ['', 3, 'invalid non-printable character', /SyntaxError: invalid non-printable character/]],
      what: ['看上去一模一样的字符，可能不是同一个：中文的逗号和引号、网页上抄来的长横线、不换行空格。在 Windows 上写的脚本，行尾还多一个看不见的回车。', 'Characters that look the same may not be the same: full-width commas and quotation marks, long dashes copied from a web page, non-breaking spaces. Scripts written on Windows also carry an invisible carriage return at every line end.'],
      causes: [['从网页、PDF、Word 或聊天软件里复制的。', 'Copied from a web page, a PDF, Word or a chat.'], ['输入法停在全角。', 'The keyboard was in full-width mode.'], ['文件在 Windows 上编辑，再传到集群。', 'The file was edited on Windows and uploaded to a cluster.']],
      fixes: [
        { t: ['把坏字符找出来。', 'Find the bad characters.'], code: "LC_ALL=C grep -n '[^ -~]' job.inp     # tabs show up too\nfile job.sh                             # says: with CRLF line terminators" },
        { t: ['把行尾换成 Linux 的写法。', 'Convert the line ends.'], code: "sed -i 's/\\r$//' job.sh      # or: dos2unix job.sh" },
        { t: ['找到的那几处删掉，用键盘重新打一遍。', 'Delete the places you found and type them again.'] }
      ],
      ok: ['第一条命令不再列出任何一行。', 'The first command no longer lists any line.'],
      avoid: ['不要用 Word 或富文本编辑器写输入，用纯文本编辑器。', 'Do not write inputs in Word or a rich-text editor. Use a plain-text one.'],
      links: [['code/index.html#p-input', '代码台：生成干净的输入', 'Code Desk: write a clean input']],
      docs: ['orca-trouble', 'slurm-src-dos', 'py-lexer']
    },

    // ── 机器学习势 ─────────────────────────────────────────────────────────
    {
      id: 'gpu-memory', g: 'mlp', pick: 1, programs: ['fairchem', 'mace'],
      title: ['显存不够（CUDA out of memory）', 'The GPU ran out of memory (CUDA out of memory)'],
      keys: ['显存不足 显存爆了 GPU 内存', 'cuda out of memory gpu memory torch oom tried to allocate vram'],
      patterns: [['', 3, 'CUDA out of memory', /CUDA out of memory\. Tried to allocate/]],
      what: ['体系的原子越多、截断半径越大，网络要记的边就越多。这次要的显存比显卡剩下的多。', 'The more atoms and the longer the cutoff, the more edges the network must keep in memory. This time it asked for more than the card had left.'],
      causes: [
        ['体系太大，或者晶胞里原子太密。', 'The system is too large, or the cell is too dense.'],
        ['显卡上还有别的程序，比如没关掉的 Jupyter。', 'Something else is using the card, such as a Jupyter kernel left open.'],
        ['模型选大了，或者用了 float64。', 'The model is larger than needed, or it runs in float64.'],
        ['一次塞进去太多结构。', 'Too many structures were put into one batch.']
      ],
      fixes: [
        { t: ['看显卡上还有谁，把不用的关掉。', 'See what else is on the card and close what you do not need.'], code: 'nvidia-smi' },
        { t: ['换小一号的模型，或者打开省显存的设置。', 'Use a smaller model or a setting that saves memory.'], code: { mace: 'calc = mace_mp(model="small", default_dtype="float32", device="cuda")', fairchem: '# single_point turns on activation checkpointing (less memory, a little slower)\npredictor = pretrained_mlip.get_predict_unit(\n    "uma-s-1p2p1", device="cuda", inference_settings="single_point")' } },
        { t: ['减小体系，或者每批少放几个结构。', 'Make the system smaller, or put fewer structures into each batch.'] },
        { t: ['显存是碎了，不是真的不够（报错里“已保留但没用上”的数很大）：让它按段扩展。', 'If memory is fragmented rather than full (the message shows a large “reserved but unallocated” figure), let the allocator grow its segments.'], last: 1, code: 'export PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True' }
      ],
      ok: ['跑几百步，nvidia-smi 里的显存占用不再往上涨。', 'After a few hundred steps, the memory shown by nvidia-smi stays level.'],
      avoid: ['为了放得下改用 float32 之后，要再查一遍优化能不能收紧、频率有没有多出虚频。', 'If you switch to float32 to make it fit, check again that optimisations converge tightly and that no extra imaginary modes appear.'],
      links: [['nequip/index.html#demo-cost', '机器学习势的开销怎样随原子数变', 'How the cost of a potential grows with the number of atoms'], ['nequip/index.html#c-practice', '训练、部署和基础模型', 'Training, deployment and foundation models'], ['models/index.html#neutral', '不用自己的显卡：在线算', 'No GPU of your own: run it online']],
      docs: ['torch-cuda', 'mace-readme', 'fair-calc']
    },
    {
      id: 'gpu-missing', g: 'mlp', programs: ['fairchem', 'mace', 'openmm'],
      title: ['程序看不到显卡', 'The program does not see the GPU'],
      keys: ['找不到显卡 CUDA 不可用 平台', 'torch not compiled with cuda enabled no cuda gpus are available no registered platform called cuda no compatible cuda device driver'],
      patterns: [['', 3, 'Torch not compiled with CUDA enabled', /Torch not compiled with CUDA enabled/], ['', 3, 'No CUDA GPUs are available', /No CUDA GPUs are available/], ['openmm', 3, 'There is no registered Platform called', /There is no registered Platform called/], ['openmm', 3, 'No compatible CUDA device is available', /No compatible CUDA device is available/]],
      what: ['你要求在 GPU 上算，但是装的是只能用 CPU 的版本，或者这个作业根本没有分到显卡。', 'You asked for the GPU, but the installed version only knows the CPU, or the job was never given a card.'],
      causes: [
        ['装了 CPU 版的 PyTorch 或 OpenMM。', 'The CPU build of PyTorch or OpenMM is installed.'],
        ['在登录节点上测试，那里没有显卡。', 'You are testing on a login node, which has no GPU.'],
        ['作业脚本没有申请显卡。', 'The job script did not request a GPU.'],
        ['显卡驱动太旧，和 CUDA 版本对不上。', 'The driver is too old for this version of CUDA.']
      ],
      fixes: [
        { t: ['在作业里看一眼：显卡在不在，PyTorch 认不认。', 'Check inside the job: is there a card, and does PyTorch see it?'], code: { openmm: 'nvidia-smi\npython -m openmm.testInstallation', '*': 'nvidia-smi\npython -c "import torch; print(torch.__version__, torch.version.cuda, torch.cuda.is_available())"' } },
        { t: ['向队列申请显卡。', 'Request a GPU from the queue.'], code: '#SBATCH --gres=gpu:1' },
        { t: ['装带 CUDA 的版本。', 'Install the build with CUDA.'], code: { openmm: 'pip install "openmm[cuda12]"', '*': '# pick your system and CUDA version on https://pytorch.org/get-started/locally/' } },
        { t: ['暂时没有显卡：小体系先在 CPU 上算，结果一样，只是慢。', 'No GPU for now: run small systems on the CPU. The result is the same, only slower.'], last: 1, code: { openmm: "platform = Platform.getPlatform('CPU')", mace: 'calc = mace_mp(model="small", device="cpu")', fairchem: 'predictor = pretrained_mlip.get_predict_unit(\n    "uma-s-1p2p1", device="cpu", inference_settings="single_point")' } }
      ],
      ok: ['torch.cuda.is_available() 印出 True；跑的时候 nvidia-smi 里能看到你的进程。', 'torch.cuda.is_available() prints True, and your process shows up in nvidia-smi while it runs.'],
      avoid: ['不要在集群的登录节点上跑长计算。', 'Do not run long calculations on a cluster’s login node.'],
      links: [['models/index.html', '在线模型：不用自己的显卡', 'Online models: no GPU of your own needed'], ['nequip/index.html#c-practice', '部署机器学习势', 'Deploying machine-learned potentials']],
      docs: ['torch-install', 'omm-platform', 'omm-install', 'omm-run', 'slurm-sbatch', 'fair-calc']
    },
    {
      id: 'mlp-element', g: 'mlp', pick: 1, programs: ['mace'],
      title: ['模型没见过这个元素', 'The model has never seen this element'],
      keys: ['不支持的元素 元素范围 模型没训练过', 'unsupported element valueerror is not in list atomic number model not trained mace-off elements'],
      patterns: [['mace', 3, 'is not in list', /ValueError: (?:np\.int\d+\()?(\d+)\)? is not in list/, { need: 'z_to_index' }], ['mace', 3, 'x not in list', /ValueError: list\.index\(x\): x not in list/, { need: 'z_to_index' }]],
      what: ['机器学习势只认识训练集里出现过的元素。这个分子里有一个它没学过，程序查不到，就停了。', 'A machine-learned potential only knows the elements in its training set. Your structure has one it never learned, so the look-up failed and the program stopped.'],
      causes: [['用了有机分子的模型（MACE-OFF23 只有 10 种元素）来算含金属的体系。', 'A model for organic molecules (MACE-OFF23 covers 10 elements) was used for a system with a metal.'], ['元素太少见，比如重的锕系元素。', 'The element is rare, such as a heavy actinide.'], ['坐标文件里元素符号读错了，比如把 CA 当成钙。', 'The element was misread from the file, for example CA taken as calcium.']],
      fixes: [
        { t: ['先看结构里到底有哪些元素，是不是读错了。', 'See which elements the structure really contains, and whether one was misread.'], code: { mace: 'print(sorted(set(atoms.get_chemical_symbols())))' } },
        { t: ['换一个覆盖它的模型。先查清楚它是用哪类体系、哪种理论水平训练的。', 'Use a model that covers it, and check what systems and which level of theory it was trained on.'], code: { mace: '# 89 elements, materials (PBE+U)\ncalc = mace_mp(model="medium-mpa-0", device="cuda")\n# 89 elements, molecules and cations: MACE-OMOL-0' } },
        { t: ['没有模型覆盖：老老实实用 DFT，或者 GFN2-xTB（到氡为止）先看个大概。', 'If no model covers it, use DFT, or GFN2-xTB (up to radon) for a first look.'], last: 1, code: 'xtb mol.xyz --opt' }
      ],
      ok: ['能算出能量，并且和 DFT 在几个结构上对过，相对能量说得过去。', 'It gives an energy, and relative energies agree reasonably with DFT on a few structures.'],
      avoid: ['不要把那个原子换成“差不多的”元素再算。', 'Do not replace the atom with a “similar” element.'],
      links: [['open-models/index.html', '开放模型馆：各个模型能算什么', 'Open Model Hall: what each model covers'], ['models/index.html', '在线模型和它们的元素范围', 'Online models and the elements they cover']],
      docs: ['mace-table', 'mace-readme', 'xtb-gfn']
    },
    {
      id: 'mlp-charge-spin', g: 'mlp', pick: 1, programs: ['fairchem', 'mace'],
      title: ['没有告诉模型电荷和自旋', 'The model was not told the charge and spin'],
      keys: ['电荷 自旋 omol info 多重度 默认', 'charge is not set in atoms.info spin multiplicity is not set omol defaulting to charge=0 spin=1 invalid value for charge'],
      patterns: [['fairchem', 1, 'but charge is not set in', /task_name='omol' detected, but charge is not set in/], ['fairchem', 1, 'but spin multiplicity is not set in', /task_name='omol' detected, but spin multiplicity is not set in/], ['fairchem', 3, 'Invalid value for charge', /Invalid value for charge: /], ['fairchem', 3, 'Invalid value for spin', /Invalid value for spin: /]],
      what: ['UMA 的分子任务（omol）要知道总电荷和自旋多重度。你没有给，它就当作中性、单重态来算：离子和自由基会悄悄算错。', 'The molecular task of UMA (omol) needs the total charge and the spin multiplicity. Without them it assumes a neutral singlet, so ions and radicals come out quietly wrong.'],
      causes: [['从 XYZ 或 CIF 读结构，文件里本来就没有电荷。', 'The structure came from an XYZ or CIF file, which carries no charge.'], ['把未成对电子数当成多重度填了进去。', 'The number of unpaired electrons was entered instead of the multiplicity.']],
      fixes: [
        { t: ['每个结构都写明电荷和多重度。spin 填的是多重度：单重态 1、双重态 2、三重态 3。', 'Set both for every structure. spin is the multiplicity: 1 for a singlet, 2 for a doublet, 3 for a triplet.'], code: { fairchem: 'atoms.info.update({"charge": -1, "spin": 1})\natoms.calc = FAIRChemCalculator(predictor, task_name="omol")', mace: '# only charge-aware models (MACE-OMOL, MACE-Polar) read these\natoms.info["charge"] = -1\natoms.info["spin"] = 1' } },
        { t: ['材料类的任务（omat、oc20、omc）没有学过不同的电荷和自旋，两个都只能是 0。带电的分子要用 omol。', 'The materials tasks (omat, oc20, omc) never saw different charges or spins and expect 0 for both. Use omol for charged molecules.'], only: ['fairchem'] },
        { t: ['拿不准的话，用一个小离子和 DFT 对一下。', 'If in doubt, compare one small ion with DFT.'] }
      ],
      ok: ['不再有这条警告；改一改电荷，能量跟着变。', 'The warning is gone, and the energy changes when you change the charge.'],
      avoid: ['不要用两种电荷态的能量差去算电离能，除非先和 DFT 核对过。', 'Do not compute ionisation energies from the difference between two charge states without checking against DFT first.'],
      links: [['models/index.html#charged', '在线算带电的分子', 'Compute charged molecules online'], ['nequip/index.html#c-practice', '机器学习势的适用范围', 'Where machine-learned potentials apply']],
      docs: ['fair-uma', 'fair-src', 'mace-calc', 'mace-readme']
    },
    {
      id: 'mlp-versions', g: 'mlp', pick: 1, programs: ['mace', 'fairchem'],
      title: ['Python 包的版本互相冲突，或者模型文件读不进来', 'Python packages clash, or the model file will not load'],
      keys: ['版本冲突 依赖 e3nn 装不上 权重读不进', 'version conflict incompatible dependency e3nn mace fairchem same environment weights only load failed torch.load pickle'],
      patterns: [['', 1, 'which is incompatible.', /requires .+, but you have .+ which is incompatible\./], ['', 3, 'Weights only load failed', /Weights only load failed/]],
      what: ['两个包要的是同一个库的不同版本，装了后一个就弄坏了前一个。MACE 固定用 e3nn 0.4.4，fairchem 要 0.5 以上，所以它们不能装在同一个环境里。', 'Two packages want different versions of the same library, and installing the second broke the first. MACE pins e3nn 0.4.4 while fairchem needs 0.5 or later, so they cannot share an environment.'],
      causes: [['把几个模型装进了同一个环境。', 'Several models were installed into one environment.'], ['PyTorch 2.6 起，torch.load 默认只读纯权重；旧的模型文件里还存着别的 Python 对象。', 'Since PyTorch 2.6 torch.load reads plain weights only by default, while older model files contain other Python objects.']],
      fixes: [
        { t: ['一个模型一个环境。', 'Give each model its own environment.'], code: { mace: 'python -m venv ~/envs/mace\nsource ~/envs/mace/bin/activate\npip install --upgrade pip mace-torch', fairchem: 'python -m venv ~/envs/uma\nsource ~/envs/uma/bin/activate\npip install --upgrade pip fairchem-core' } },
        { t: ['看现在的环境里有没有打架的包。', 'See whether anything in the current environment clashes.'], code: 'python -m pip check' },
        { t: ['Weights only load failed：先把模型包升到新版，用它自己的载入函数。', 'Weights only load failed: update the model package first and use its own loading function.'], code: { mace: 'pip install --upgrade mace-torch\n# then: MACECalculator(model_paths="my.model", device="cuda")', fairchem: 'pip install --upgrade fairchem-core' } }
      ],
      ok: ['pip check 印出“No broken requirements found.”，模型自带的例子能跑通。', 'pip check prints “No broken requirements found.” and the package’s own example runs.'],
      avoid: ['不要对来路不明的模型文件设 weights_only=False：打开它就等于运行里面的代码。', 'Do not set weights_only=False for a model file from an unknown source. Opening it means running whatever code is inside.'],
      links: [['nequip/index.html#c-practice', '部署和基础模型', 'Deployment and foundation models'], ['code/index.html#p-check', '代码台：查一个包的版本和已知漏洞', 'Code Desk: check a package’s versions and known problems']],
      docs: ['mace-setup', 'fair-setup', 'torch-load', 'pip-check']
    },
    {
      id: 'mlp-gated', g: 'mlp', programs: ['fairchem'],
      title: ['模型下载不下来：要先申请权限', 'The model cannot be downloaded: access must be granted first'],
      keys: ['下载权限 huggingface 登录 403 uma', 'gatedrepoerror cannot access gated repo 403 huggingface login token uma access request'],
      patterns: [['fairchem', 3, 'Cannot access gated repo', /Cannot access gated repo for url/], ['fairchem', 3, 'GatedRepoError', /GatedRepoError/]],
      what: ['UMA 的权重放在 Hugging Face 上，要先在网页上同意许可证，申请通过后才能下载。', 'The UMA weights live on Hugging Face. You must accept the licence on the web page and be granted access before you can download them.'],
      causes: [['还没有申请，或者申请还没通过。', 'You have not requested access, or it is still pending.'], ['这台机器上没有登录。', 'You are not logged in on this machine.'], ['集群的计算节点不能上网。', 'The compute nodes of the cluster have no internet.']],
      fixes: [
        { t: ['登录 Hugging Face，在 facebook/UMA 的页面上申请权限。', 'Sign in to Hugging Face and request access on the facebook/UMA page.'], code: '# https://huggingface.co/facebook/UMA' },
        { t: ['在终端里登录。令牌只贴到它的提示里，不要写进脚本。', 'Log in from the terminal. Paste the token only at its prompt, never into a script.'], code: 'hf auth login      # huggingface-cli login in older versions' },
        { t: ['计算节点不能上网：先在登录节点上下载一次，它会留在缓存里。', 'No internet on the compute nodes: download it once on the login node, and it stays in the cache.'] }
      ],
      ok: ['第一次运行会显示下载进度，第二次直接载入。', 'The first run shows a download bar, and the second loads at once.'],
      avoid: ['不要把令牌写进脚本，或者贴到讨论区。它等于你的密码。', 'Do not write the token into a script or paste it into a forum. It is as good as your password.'],
      links: [['meta/index.html', 'Meta 的模型怎样用', 'How to use Meta’s models'], ['models/index.html', '不下载也能用：在线模型', 'Use it without downloading: online models']],
      docs: ['fair-readme', 'hf-gated', 'hf-cli']
    },
    {
      id: 'mlp-out-of-domain', g: 'mlp', pick: 1, programs: ['fairchem', 'mace'],
      title: ['机器学习势算出来的结果不像话', 'A machine-learned potential gives results that make no sense'],
      keys: ['外推 适用范围 结果离谱 能量对不上', 'machine learning potential wrong result extrapolation out of distribution unphysical energies do not match dft wrong task omol omat'],
      what: ['模型学的是某一类体系在某一种理论水平上的能量。换了一类体系，它照样给出一个数，但不会告诉你它在瞎猜。', 'A model learns energies for one kind of system at one level of theory. Given something else it still returns a number, and does not tell you that it is guessing.'],
      causes: [
        ['任务选错了：UMA 的 omol 是给分子的，omat 是给晶体的，oc20 是给催化表面的。', 'The wrong task: in UMA, omol is for molecules, omat for crystals and oc20 for catalyst surfaces.'],
        ['拿不同任务或不同模型的总能量相减，它们的零点不一样。', 'Total energies from different tasks or models were subtracted. Their zero points differ.'],
        ['没有色散：omat、oc20 学的泛函里没有这一项。', 'Dispersion is missing: the functionals behind omat and oc20 do not include it.'],
        ['孤立原子、拉得很长的键、很高的压力，在训练集里往往很少。', 'Isolated atoms, very long bonds and very high pressures are often rare in a training set.']
      ],
      fixes: [
        { t: ['按体系选任务，一个问题从头到尾只用一个。', 'Choose the task by the kind of system, and use the same one from start to finish.'], code: { fairchem: 'FAIRChemCalculator(predictor, task_name="omol")   # molecules\nFAIRChemCalculator(predictor, task_name="omat")   # crystals\nFAIRChemCalculator(predictor, task_name="oc20")   # adsorbates on metals', mace: '# materials: mace_mp(...)      organic molecules: mace_off(...)' } },
        { t: ['从你的体系里挑五到十个结构，用训练它的那种 DFT 算一遍，比相对能量和力。', 'Take five to ten of your own structures, compute them with the kind of DFT it was trained on, and compare relative energies and forces.'] },
        { t: ['需要色散的，自己加上；已经带了的（omol）不要再加。', 'Add dispersion where it is missing, and never on top of a model that already includes it (omol).'], code: { fairchem: 'from fairchem.core import DFTD3Calculator\ncalc = DFTD3Calculator(calc, functional="pbe", device="cuda")   # for omat', mace: 'calc = mace_mp(model="medium", dispersion=True, device="cuda")' } },
        { t: ['还差得多：用自己的 DFT 数据微调，或者就用 DFT。', 'Still far off: fine-tune on your own DFT data, or use DFT.'], last: 1 }
      ],
      ok: ['在你自己的几个结构上，相对能量和 DFT 差在你能接受的范围里。', 'On your own test structures, relative energies agree with DFT within what your question can tolerate.'],
      avoid: ['不要只看模型在排行榜上的误差：那是在它熟悉的数据上测的。', 'Do not rely on the error in a leaderboard. It was measured on data the model is familiar with.'],
      links: [['nequip/index.html#c-practice', '机器学习势的适用范围', 'Where machine-learned potentials apply'], ['chem-ml/index.html#c-eval', '评估的陷阱', 'Pitfalls of evaluation'], ['md/index.html#c-practice', '误差棒、程序和机器学习势', 'Error bars, programs and machine-learned potentials']],
      docs: ['fair-uma', 'mace-readme', 'mace-found']
    },

    // ── 笼统的一句“出错了” ─────────────────────────────────────────────────
    {
      id: 'generic-crash', g: 'machine', generic: 1, programs: ['orca', 'gaussian', 'xtb', 'qchem', 'qe', 'cp2k', 'gromacs', 'lammps'],
      title: ['程序出错退出了，但这条报错这里还没有收', 'The program stopped with an error that is not in this list yet'],
      keys: ['报错退出 异常终止 不认识的报错', 'error termination aborting abnormal termination fatal error traceback unknown error'],
      patterns: [
        ['orca', 3, 'ORCA finished by error termination', /ORCA finished by error termination in/], ['orca', 3, 'aborting the run', /aborting the run/i],
        ['gaussian', 3, 'Error termination', /Error termination (?:via Lnk1e|request processed by link)/], ['xtb', 3, 'abnormal termination of', /abnormal termination of/], ['xtb', 3, 'Program stopped due to fatal error', /Program stopped due to fatal error/, { more: 2 }],
        ['qchem', 3, 'Q-Chem fatal error occurred', /Q-Chem fatal error occurred/, { more: 1 }], ['psi4', 3, 'Psi4 encountered an error', /Psi4 encountered an error/], ['qe', 3, 'Error in routine', /Error in routine/, { more: 1 }], ['cp2k', 3, '[ABORT]', /\[ABORT\]/, { more: 1 }],
        ['gromacs', 3, 'Fatal error:', /^Fatal error:/, { more: 1, need: 'gromacs' }], ['lammps', 3, 'ERROR', /^ERROR(?: on proc \d+)?: /, { need: 'LAMMPS' }], ['', 3, 'Traceback (most recent call last)', /^Traceback \(most recent call last\)/]
      ],
      what: ['看得出程序是出错停下的，但具体这一条不在这份清单里。下面是找原因的一般办法，对哪个程序都管用。', 'The program clearly stopped with an error, but this particular message is not in the list. Here is the general way to find the cause, whatever the program.'],
      causes: [['真正的原因多半写在最后这几行的前面，第一条 ERROR 或 WARNING 附近。', 'The real cause is usually written before these last lines, near the first ERROR or WARNING.']],
      fixes: [
        { t: ['从头搜 error 和 warning，看第一条，不是最后一条。', 'Search from the top for error and warning, and read the first one, not the last.'], code: 'grep -n -i -E "error|warning|fatal" job.out | head -20' },
        { t: ['把报错原文加上引号去搜，再加上程序的名字。去掉你自己的文件名和数字。', 'Search the web for the exact message in quotation marks together with the program’s name. Leave out your own file names and numbers.'] },
        { t: ['把体系缩小：换成水分子、最小的基组、一个核。能过，再一样一样加回去。', 'Shrink the problem: a water molecule, the smallest basis, one core. If that works, put things back one at a time.'] },
        { t: ['还是不明白，到讨论室问，按页面最下面的清单把东西带全。', 'Still stuck? Ask in the chat rooms, and bring the items on the list at the bottom of this page.'] }
      ],
      ok: ['小例子能跑通，并且你知道是哪一样东西加回去以后又坏了。', 'The small case runs, and you know which piece broke it when you put it back.'],
      avoid: ['不要一次改好几处再重交。好了也不知道是哪一处起的作用。', 'Do not change several things at once and resubmit. If it works you will not know why.'],
      links: [['chat/index.html#r-software', '讨论室：软件与报错', 'Chat rooms: software and errors'], ['code/index.html#p-output', '代码台：读输出', 'Code Desk: read an output']],
      docs: ['orca-trouble', 'cp2k-trouble', 'qe-trouble', 'gmx-errors', 'lmp-details']
    }
  ];

  // “试一个例子”用的四段输出：照真实输出的写法自己写的短摘录，不是某次真的计算
  const SAMPLES = [
    { id: 'orca-opt', label: ['ORCA 优化没有收敛', 'ORCA optimisation did not converge'], text: `                                 *****************
                                 * O   R   C   A *
                                 *****************
                         Program Version 6.1.0

|  1> ! B3LYP D4 def2-SVP Opt
|  2> %geom MaxIter 30 end
|  3> * xyzfile 0 1 start.xyz

         *                GEOMETRY OPTIMIZATION CYCLE  30            *

FINAL SINGLE POINT ENERGY      -233.502615750967

          ----------------------|Geometry convergence|-------------------------
          Item                value                   Tolerance       Converged
          ---------------------------------------------------------------------
          Energy change      -0.0004121866            0.0000050000      NO
          RMS gradient        0.0005054213            0.0001000000      NO
          MAX gradient        0.0017223075            0.0003000000      NO

    ----------------------------------------------------------------------------
                                   ERROR !!!
       The optimization did not converge but reached the maximum
       number of optimization cycles.
    ----------------------------------------------------------------------------

                             ****ORCA TERMINATED NORMALLY****
TOTAL RUN TIME: 0 days 0 hours 21 minutes 13 seconds 951 msec` },
    { id: 'gaussian-typo', label: ['Gaussian 拼错了关键词', 'Gaussian keyword misspelled'], text: ` Entering Gaussian System, Link 0=g16
 %Chk=water.chk
 -----------------------
 #p B3LPY/6-31G(d) Opt
 -----------------------
 QPErr --- A syntax error was detected in the input line.
 #p B3LPY/6-31G(d) Opt
        '
 Last state= "GCL"
 Error termination via Lnk1e in /opt/g16/l1.exe at Tue Dec  1 10:12:03 2026.
 Job cpu time:       0 days  0 hours  0 minutes  0.1 seconds.` },
    { id: 'gromacs-lincs', label: ['GROMACS 模拟炸了', 'GROMACS simulation blew up'], text: `                      :-) GROMACS - gmx mdrun, 2026.1 (-:

Step 212, time 0.424 (ps)  LINCS WARNING
relative constraint deviation after LINCS:
rms 0.013561, max 0.482103 (between atoms 1874 and 1876)
bonds that rotated more than 30 degrees:
 atom 1 atom 2  angle  previous, current, constraint length
   1874   1876   74.1    0.1010   0.1497      0.1010

Step 213, time 0.426 (ps)  LINCS WARNING
relative constraint deviation after LINCS:
rms 3482.110352, max 151023.578125 (between atoms 1874 and 1876)

-------------------------------------------------------
Program:     gmx mdrun, version 2026.1
Source file: src/gromacs/mdlib/constr.cpp (line 239)

Fatal error:
Too many LINCS warnings (1000)
If you know what you are doing you can adjust the lincs warning threshold in
your mdp file
or set the environment variable GMX_MAXCONSTRWARN to -1,
but normally it is better to fix the problem` },
    { id: 'slurm-oom', label: ['作业被系统杀掉了', 'The system killed the job'], text: `/var/spool/slurmd/job481516/slurm_script: line 14: 20817 Killed                  /opt/orca_6_1_0/orca job.inp > job.out
slurmstepd: error: Detected 1 oom_kill event in StepId=481516.batch. Some of the step tasks have been OOM Killed.` }
  ];

  root.MOLASTRIA_CLINIC_DATA = { CHECKED, PROGRAMS, GROUPS, DOCS, ENTRIES, SAMPLES };
  if (typeof module === 'object' && module.exports) module.exports = root.MOLASTRIA_CLINIC_DATA;
})(typeof window !== 'undefined' ? window : globalThis);
