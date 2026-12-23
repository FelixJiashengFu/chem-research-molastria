/* 计算诊所的纯逻辑：从一段输出里认出是哪个程序、撞上了哪几条已知的报错、谁是起因谁是后果；按症状搜条目。没有 DOM，没有网络（tools/clinic-test.mjs 测）。
   条目在 clinic-data.js。每条匹配规则是 [程序, 级别, 字面串, 正则, 选项]：先用 indexOf 找字面串，找到了才在那一行上跑正则，
   所以几 MB 的输出也是一遍扫完，正则碰不到长文本，不会回溯失控。
   级别：3 程序因此停下，2 跑完了但结果不能用，1 值得看一眼。选项见 collect()。
   diagnose(text) → { status, program, version, host, ended, lines, scf, found: [{ id, level, program, count, line, marks, note, see, recovered, because }] }
     note 是针对这一份输出的一句话 [中文, English]，see 是该接着看的另一条；because 是这份输出里可能引出它的那几条。
     status：empty 空的；found 有 2 级以上的；notes 只有 1 级的；clean 正常结束、没发现问题；cut 有开头没有结尾；unknown 什么都没认出来。
   浏览器：window.MolAstriaClinic（clinic-badge.js 往同一个对象上加 badge）；node：module.exports。 */
(function (root) {
  'use strict';

  const data = () => root.MOLASTRIA_CLINIC_DATA || (typeof require === 'function' ? require('./clinic-data.js') : null);
  const KEEP = 3;        // 每条最多摘几处原文：第一处和最后两处
  const WIDTH = 220;     // 摘出来的一行最多多长

  // ── 认程序 ──────────────────────────────────────────────────────────────
  // [字面串, 分数]。横幅和结束语 5 分，只有这个程序才写的行 2–3 分。xTB 会被 CREST、ORCA、CP2K 调用，所以它的分低。
  const MARKS = {
    orca: [['O   R   C   A', 5], ['ORCA TERMINATED NORMALLY', 5], ['ORCA finished by error termination', 5], ['ORCA finished with error return', 5], ['[file orca_', 5], ['(ORCA_', 4], ['FINAL SINGLE POINT ENERGY', 3], ['IN SIMPLE INPUT LINE', 4], ['SCF NOT CONVERGED AFTER', 3], ['ORCA-CIS', 3], ['TRAH MAcro', 3], ['MaxCore', 1]],
    gaussian: [['Entering Gaussian System', 5], ['Gaussian, Inc.', 5], ['Normal termination of Gaussian', 5], ['Error termination via Lnk1e', 5], ['Error termination request processed by link', 5], ['SCF Done:  E(', 4], ['Leave Link', 3], ['QPErr ---', 4], ['Berny optimization', 3], ['ZSymb', 3], ['galloc:', 3], ['Initial command:', 2], ['Predicted change in Energy', 2]],
    psi4: [['Psi4: An Open-Source', 5], ['Psi4 exiting successfully', 5], ['Psi4 encountered an error', 5], ['PsiException', 5], ['psi4.driver', 5], ['Could not converge SCF iterations in', 4], ['@DF-R', 2], ['@DF-U', 2]],
    pyscf: [['converged SCF energy =', 4], ['SCF not converged.', 3], ['pyscf/', 4], ['PySCF', 3], ['pyscf.', 2], ['mol.spin', 2]],
    xtb: [['normal termination of xtb', 4], ['abnormal termination of xtb', 4], ['xtb version', 4], ['TOTAL ENERGY', 1], ['A N C O P T', 3], ['Self consistent charge iterator', 3], ['Program stopped due to fatal error', 3], ['GFN2-xTB', 1]],
    crest: [['C R E S T', 5], ['CREST terminated', 5], ['Trial MTD', 4], ['--noreftopo', 4], ['crestopt.log', 3]],
    vasp: [['running on', 1], ['vasp.', 2], ['VASP', 2], ['POSCAR', 2], ['INCAR', 2], ['OSZICAR', 3], ['entering main loop', 4], ['DAV:', 3], ['RMM:', 3], ['ZBRENT', 4], ['EDDDAV', 4], ['BRMIX', 4], ['BRIONS', 4], ['Sub-Space-Matrix', 4], ['(NELM)', 4], ['General timing and accounting informations', 5], ['POTCAR', 2]],
    qe: [['Program PWSCF', 5], ['Quantum ESPRESSO', 5], ['estimated scf accuracy', 4], ['Error in routine', 4], ['JOB DONE.', 3], ['bfgs steps', 3], ['BFGS Geometry Optimization', 2], ['convergence NOT achieved after', 4], ['number of scf cycles', 2]],
    cp2k: [['CP2K|', 5], ['PROGRAM STARTED AT', 3], ['PROGRAM ENDED AT', 3], ['*** SCF run', 4], ['SCF run NOT converged', 4], ['[ABORT]', 4], ['ENERGY| Total FORCE_EVAL', 5], ['GLOBAL| ', 3], ['qs_scf.F', 4]],
    nwchem: [['Northwest Computational Chemistry Package', 5], ['NWChem Input Module', 5], ['NWChem', 3], ['Total DFT energy', 3], ['current input line', 3], ['ARMCI', 2]],
    qchem: [['Welcome to Q-Chem', 5], ['Q-Chem, Inc.', 5], ['Q-Chem fatal error', 5], ['Q-Chem error occurred', 5], ['Thank you very much for using Q-Chem', 5], ['gen_scfman', 3]],
    gromacs: [['GROMACS', 4], ['gmx mdrun', 4], ['gmx grompp', 4], ['LINCS WARNING', 4], ['LINCS warnings', 4], ['grompp', 3], ['mdrun', 2], ['GMX_MAXCONSTRWARN', 4], ['src/gromacs/', 5], ['residue topology database', 4], ['.mdp', 2]],
    lammps: [['LAMMPS (', 5], ['LAMMPS', 3], ['Per MPI rank memory allocation', 4], ['Loop time of', 4], ['Total wall time:', 3], ['Lost atoms:', 4], ['Last command:', 3], ['Last input line:', 3], ['neigh_modify', 2], ['src/thermo.cpp', 3]],
    openmm: [['OpenMMException', 5], ['openmm', 3], ['OpenMM', 3], ['No template found for residue', 4], ['Particle coordinate is NaN', 4], ['simtk', 2]],
    mace: [['mace.calculators', 5], ['/mace/', 5], ['mace-torch', 3], ['MACECalculator', 5], ['mace_mp', 4], ['mace_off', 4], ['atomic_numbers_to_indices', 4]],
    fairchem: [['FAIRChemCalculator', 5], ['/fairchem/', 5], ['fairchem-core', 3], ["task_name='omol'", 5], ['facebook/UMA', 5], ['uma-s-1', 4], ['uma-m-1', 4]]
  };
  const HOSTS = { slurm: ['slurmstepd', 'srun: error', 'sbatch: error', 'SLURM_JOB', 'DUE TO TIME LIMIT', 'oom_kill', 'oom-kill'], pbs: ['PBS: job killed', 'PBS_JOBID'] };

  /** 看开头和结尾各一段就够认出程序了：横幅在开头，报错在结尾。返回按分数排好的 [程序, 分数]。 */
  function scores(t) {
    const s = t.length > 700000 ? `${t.slice(0, 250000)}\n${t.slice(-450000)}` : t;
    const out = [];
    for (const [p, marks] of Object.entries(MARKS)) {
      let n = 0;
      for (const [m, w] of marks) if (s.includes(m)) n += w;
      if (n > 1) out.push([p, n]);
    }
    return out.sort((a, b) => b[1] - a[1]);
  }

  const VERSION = {
    orca: /Program Version\s+(\d[\w.]*)/, gaussian: /\bGaussian\s+(\d{2}),?\s+Revision\s+([A-Z]\.\d+)|Version=\S*?G(\d\d)Rev([A-Z]\.\d+)/, xtb: /xtb version\s+(\d[\w.]*)/i, vasp: /\bvasp\.(\d[\w.]*)/, qe: /Program PWSCF v\.?\s*(\d[\w.]*)/,
    cp2k: /CP2K version\s+(\d[\w.]*)/, nwchem: /\(NWChem\)\s+(\d[\w.]*)/, qchem: /Q-Chem\s+(\d[\w.]*)/, gromacs: /GROMACS(?: version)?:?\s+(?:gmx \w+, )?(?:VERSION )?(20\d\d(?:\.\d+)?)/, lammps: /LAMMPS \((\d+ \w+ \d{4})/, psi4: /Psi4\s+(\d\.\d[\w.]*)\s+release/, pyscf: /PySCF version\s+(\d[\w.]*)/, crest: /Version\s+(\d\.\d[\w.]*),/
  };
  function versionOf(t, p) {
    const m = VERSION[p] && VERSION[p].exec(t.slice(0, 60000));
    return m ? m.slice(1).filter(Boolean).join(' ') : '';
  }

  // 每个程序的结束语：[开头的横幅, 正常结束, 不正常也算有结尾]。用来分清“正常结束”和“停在半路”。
  const ENDS = {
    orca: ['O   R   C   A', ['ORCA TERMINATED NORMALLY'], ['error termination', 'aborting the run', 'INPUT ERROR', '-> impossible', "expected in COORDS", 'Aborting the run']],
    gaussian: ['Entering Gaussian System', ['Normal termination of Gaussian'], ['Error termination', 'galloc:']],
    xtb: ['xtb version', ['normal termination of xtb', '* finished run on'], ['abnormal termination', '[ERROR]']],
    psi4: ['Psi4: An Open-Source', ['Psi4 exiting successfully'], ['Psi4 encountered an error']],
    nwchem: ['Northwest Computational Chemistry Package', ['Total times  cpu:'], ['There is an error in the input file', 'current input line', 'MPI_ABORT', 'Received an Error']],
    cp2k: ['PROGRAM STARTED AT', ['PROGRAM ENDED AT'], ['[ABORT]']],
    qchem: ['Welcome to Q-Chem', ['Thank you very much for using Q-Chem'], ['Q-Chem fatal error', 'Q-Chem error occurred']],
    qe: ['Program PWSCF', ['JOB DONE.'], ['Error in routine', 'stopping ...']],
    lammps: ['LAMMPS (', ['Total wall time:'], ['ERROR']],
    gromacs: ['GROMACS:', ['Finished mdrun on'], ['Fatal error', 'Error in user input', 'Software inconsistency error']]
  };
  /** true 正常结束；false 有开头却没有任何结尾（停在半路）；null 说不准（只贴了一段，或者这个程序不写结束语）。 */
  function endedOf(t, p) {
    const e = ENDS[p];
    if (!e) return null;
    const has = (list) => Math.max(...list.map((s) => t.lastIndexOf(s)));
    const ok = has(e[1]), bad = has(e[2]);
    if (ok >= 0) return bad > ok ? null : true;
    return bad < 0 && t.includes(e[0]) ? false : null;
  }

  // ── 行 ─────────────────────────────────────────────────────────────────
  function lineMap(t) {
    const at = [0];
    for (let i = t.indexOf('\n'); i >= 0; i = t.indexOf('\n', i + 1)) at.push(i + 1);
    return at;
  }
  function lineOf(at, i) { let lo = 0, hi = at.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (at[mid] <= i) lo = mid; else hi = mid - 1; } return lo; }
  const clip = (s) => { const x = s.replace(/\s+$/, ''); return x.length > WIDTH ? `${x.slice(0, WIDTH)}…` : x; };
  /** 并行的每个进程会把同一句话各印一遍：挨得近、只差数字的，摘一处就够；隔得远的留着（第一处告诉人从哪里开始坏的）。最多 KEEP 处。 */
  function distinct(marks) {
    const plain = (m) => m.text.replace(/\d+/g, '#'), out = [];
    for (const m of marks) { const p = out[out.length - 1]; if (!p || m.line - p.line > 200 || plain(p) !== plain(m)) out.push(m); }
    return out.length > KEEP ? [out[0], ...out.slice(1 - KEEP)] : out;
  }
  /** 摘出来的几行去掉共同的缩进；行与行之间的错位留着（Gaussian 靠它标出读不下去的位置）。 */
  const dedent = (lines) => { const n = Math.min(...lines.map((x) => x.search(/\S|$/))); return lines.map((x) => x.slice(n)).join('\n'); };
  // 程序会把输入文件原样印在输出里：ORCA 每行前面有“|  4> ”，Q-Chem 印在 User input: 下面两条横线之间。注释里抄的报错原文不能当成真的报错。
  const ECHO = /^\|\s*\d+>/;
  function echoed(t) {
    const out = [];
    for (let i = t.indexOf('User input:\n---'); i >= 0; i = t.indexOf('User input:\n---', i + 12)) {
      const top = t.indexOf('\n', i + 12), end = top < 0 ? -1 : t.indexOf('\n------', top);
      if (end < 0) break;
      out.push([i, end]); i = end;
    }
    return out;
  }

  /** 找一条规则在哪些行出现。选项：
        span n   正则要连着看后面 n 行（报错折成了两行）
        more n   摘原文时多带后面 n 个非空行（ORCA 把写错的关键词印在下一行）
        ok s     后面又出现了 s（比如“SCF CONVERGED AFTER”；可以是几个里的任何一个）：说明已经缓过来了，降成 1 级
        unless s 全文里有 s 就不算（那一条另有条目）
        need s   全文里要有 s 才算 */
  function collect(t, rule, at, echo) {
    const [p, lv, lit, re, o = {}] = rule;
    let i = t.indexOf(lit);
    if (i < 0) return null;
    if (o.unless && t.includes(o.unless)) return null;
    if (o.need && !t.includes(o.need)) return null;
    // 一行只看一次，看完直接跳到下一行：同一行里重复几万遍也不会变慢
    let count = 0;
    const head = [], tail = [];
    while (i >= 0) {
      const inEcho = echo.find(([a, b]) => i >= a && i < b);
      if (inEcho) { i = t.indexOf(lit, inEcho[1]); continue; }
      const ln = lineOf(at, i), next = at[ln + 1];
      const end = at[Math.min(at.length, ln + 1 + (o.span || 0))] ?? t.length + 1;
      const seg = t.slice(at[ln], Math.min(end - 1, at[ln] + 2000));
      const m = ECHO.test(seg) ? null : re.exec(seg);
      if (m) {
        const hit = [ln, i, m];
        count++;
        if (head.length < KEEP) head.push(hit);
        tail.push(hit);
        if (tail.length > KEEP - 1) tail.shift();
      }
      i = next === undefined ? -1 : t.indexOf(lit, next);
    }
    if (!count) return null;
    const last = tail[tail.length - 1], recovered = [].concat(o.ok || []).some((x) => t.lastIndexOf(x) > last[1]);
    const line = (k) => clip(t.slice(at[k], (at[k + 1] ?? t.length + 1) - 1));
    const mark = ([ln]) => {
      const text = [line(ln)];
      for (let k = ln + 1, left = o.more || 0; left > 0 && k < at.length && k < ln + 8; k++) { const s = line(k); if (s.trim() && !/^[\s!*%#-]+$/.test(s)) { text.push(s); left--; } }
      return { line: ln + 1, text: dedent(text) };
    };
    const show = count <= KEEP ? head : [head[0], ...tail];
    return { p, lv: recovered ? 1 : lv, recovered, count, at: last[1], first: head[0][1], line: last[0] + 1, marks: distinct(show.map(mark)), m: last[2] };
  }

  // ── 从数字里看出来的（没有报错的那些）───────────────────────────────────
  const all = (re, s) => [...s.matchAll(re)];
  const nums = (s) => (s.match(/-?\d+\.\d+(?:[eEdD][+-]?\d+)?/g) || []).map((x) => Number(x.replace(/[dD]/, 'e')));
  /** 最后一次频率计算里的虚频（cm⁻¹，负数）。平动转动投影后的零头不算：每个程序的门槛见 noise。 */
  const FREQ = {
    orca: { from: ['VIBRATIONAL FREQUENCIES', '***imaginary mode***'], row: /^\s*\d+:\s+(-?\d+\.\d+) cm\*\*-1/gm, noise: 0.01 },
    gaussian: { from: ['Harmonic frequencies (cm**-1)', ' Frequencies --'], row: /^ *Frequencies --+ +(.+)$/gm, noise: 0.01 },
    psi4: { from: ['Harmonic Vibrational Analysis', 'Freq [cm^-1]'], row: /^ *Freq \[cm\^-1\] +(.+)$/gm, noise: 0.01, i: true },
    qchem: { from: ['VIBRATIONAL ANALYSIS', ' Frequency:'], row: /^ *Frequency: +(.+)$/gm, noise: 0.01 },
    nwchem: { from: ['(Projected Frequencies expressed in cm-1)', 'P.Frequency'], row: /^ *P\.Frequency +(.+)$/gm, noise: 5 },
    xtb: { from: ['projected vibrational frequencies'], row: /^ *eigval : +(.+)$/gm, noise: 20 },
    cp2k: { from: ['VIB|Frequency (cm^-1)'], row: /VIB\|Frequency \(cm\^-1\) +(.+)$/gm, noise: 5 },
    vasp: { from: ['Eigenvectors and eigenvalues of the dynamical matrix'], row: /^ *\d+ f\/i= .*?(\d+\.\d+) cm-1/gm, noise: 5, neg: true }
  };
  function imaginary(t, p) {
    const f = FREQ[p];
    if (!f) return null;
    const starts = f.from.map((s) => t.lastIndexOf(s)).filter((i) => i >= 0);
    if (!starts.length) return null;
    // 有标题就从最后一个标题往后读；没有标题（只贴了几行频率）就从第一行频率读
    const head = t.lastIndexOf(f.from[0]), from = t.lastIndexOf('\n', head >= 0 ? head : t.indexOf(f.from[f.from.length - 1])) + 1;
    const seg = t.slice(from, from + 400000), bad = [];
    let seen = 0;
    for (const m of all(f.row, seg)) {
      const vals = f.i ? (m[1].match(/\d+\.\d+i?/g) || []).map((x) => (x.endsWith('i') ? -Number(x.slice(0, -1)) : Number(x))) : nums(m[1]);
      seen += vals.length;
      for (const v of vals) { const x = f.neg ? -v : v; if (x < -f.noise) bad.push({ v: x, at: from + m.index }); }
    }
    return seen || bad.length ? bad : null;
  }
  // 这份作业是不是在找过渡态：看输入那几行
  const TS_JOB = {
    orca: /^(?:\|\s*\d+>\s*)?!.*\b(?:OptTS|ScanTS|NEB-TS)\b/im, gaussian: /^ ?#.*\bopt\w*\s*=\s*\(?[^)\n]*\b(?:ts|qst2|qst3|saddle)/im, psi4: /\bopt_type\s+ts\b/i,
    qchem: /\bjob_?type\s+ts\b/i, nwchem: /\btask\s+\w+\s+saddle\b/i, cp2k: /\bTYPE\s+TRANSITION_STATE\b/i
  };
  /** 自旋污染：[⟨S²⟩, 应有的值]，只看最后一次。 */
  function spin(t, p) {
    if (p === 'orca') {
      const i = t.lastIndexOf('Expectation value of <S**2>');
      const m = i < 0 ? null : /<S\*\*2>\s*:\s*(-?\d+\.\d+)[\s\S]{0,120}?Ideal value[^:\n]*:\s*(-?\d+\.\d+)/.exec(t.slice(i, i + 400));
      return m && [Number(m[1]), Number(m[2]), i];
    }
    if (p === 'gaussian') {
      const i = t.lastIndexOf('S**2 before annihilation');
      const m = i < 0 ? null : /annihilation\s+(-?\d+\.\d+)/.exec(t.slice(i, i + 80)), g = all(/Multiplicity =\s*(\d+)/g, t.slice(0, 200000)).pop();
      if (!m || !g) return null;
      const s = (Number(g[1]) - 1) / 2;
      return [Number(m[1]), s * (s + 1), i];
    }
    if (p === 'psi4') {
      const i = t.lastIndexOf('@S^2 Expected:');
      const m = i < 0 ? null : /Expected:\s*(\S+)\s*\n\s*@S\^2 Observed:\s*(\S+)/.exec(t.slice(i, i + 200));
      return m && [Number(m[2]), Number(m[1]), i];
    }
    return null;
  }

  /** ORCA 每次都印重叠矩阵的最小本征值。小于默认阈值 1e-7 又没有删掉函数，能量可能离谱得很（真实例子：−2000 万 Eh）。 */
  function overlap(t) {
    const i = t.lastIndexOf('Smallest eigenvalue  ');
    const m = i < 0 ? null : /^Smallest eigenvalue +\.\.\. +(\d\.\d+e-\d+)/.exec(t.slice(i, i + 80));
    return m && Number(m[1]) < 1e-7 ? { v: Number(m[1]), at: i } : null;
  }

  // ── SCF 走势：最后十来轮的能量是在来回跳、在爬，还是眼看就要到了 ───────────
  // 每个程序的迭代表里哪一列是总能量；unit 把阈值换成那个程序的单位（VASP 用 eV，QE 用 Ry）。
  const ITER = {
    orca: { re: /^ *(\d+) +(-\d+\.\d{6,}) +-?\d+\.\d+(?:e[+-]\d+)? +\d/gm, unit: 1 },
    gaussian: { re: /^ E= *()(-?\d+\.\d+) +Delta-E=/gm, unit: 1 },
    pyscf: { re: /^cycle= *(\d+) E= *(-?\d+\.\d+) +delta_E=/gm, unit: 1 },
    psi4: { re: /^ *@\S+ iter +(\d+): +(-?\d+\.\d+) /gm, unit: 1 },
    xtb: { re: /^ *(\d+) +(-\d+\.\d{7}) +-?0\.\d+E[+-]\d+ +0\.\d+E[+-]\d+ /gm, unit: 1 },
    vasp: { re: /^(?:DAV|RMM|CGA|SDA|DMP): +(\d+) +(-?\d*\.\d+E[+-]\d+) /gm, unit: 27.2 },
    qe: { re: /^!? *()total energy +=( *-?\d+\.\d+) Ry/gm, unit: 2 },
    cp2k: { re: /^ +(\d+) +\S.*? +\d+\.\d+ +(-\d+\.\d+) +-?\d+\.\d+E[+-]\d+ *$/gm, unit: 1 },
    nwchem: { re: /^ d= *\d+,ls=\S+ +(\d+) +(-\d+\.\d+) /gm, unit: 1 },
    qchem: { re: /^ +(\d+) +(-\d+\.\d{6,}) +\d+\.\d+e[+-]\d+/gm, unit: 1 }
  };
  /** 返回 { shape, cycles, swing, unit }：oscillate 来回跳，near 眼看就收敛了，slow 一直往下、还没到，few 轮数太少看不出来。swing 是最后几轮能量跳动的幅度。 */
  function scfShape(t, p) {
    const it = ITER[p];
    if (!it) return null;
    const rows = all(it.re, t.slice(-1500000));
    if (!rows.length) return null;
    // 只看最后一次 SCF：轮数重新从小数开始的地方切开
    let from = 0;
    for (let i = 1; i < rows.length; i++) if (rows[i][1] !== '' && Number(rows[i][1]) <= Number(rows[i - 1][1])) from = i;
    const e = rows.slice(from).map((m) => Number(m[2])).filter(Number.isFinite);
    if (e.length < 7) return { shape: 'few', cycles: e.length, swing: null, unit: '' };
    const tail = e.slice(-11), d = tail.slice(1).map((x, i) => (x - tail[i]) / it.unit);
    const abs = d.map(Math.abs).sort((a, b) => a - b), mid = abs[abs.length >> 1];
    const big = d.filter((x) => Math.abs(x) > 1e-6);
    let flips = 0;
    for (let i = 1; i < big.length; i++) if (big[i] * big[i - 1] < 0) flips++;
    const swing = Math.max(...tail) - Math.min(...tail);
    const lastBig = Math.max(...d.slice(-3).map(Math.abs));
    let shape = 'slow';
    if (lastBig < 5e-5) shape = 'near';
    else if (flips >= 4 && mid > 2e-5) shape = 'oscillate';
    return { shape, cycles: e.length, swing, unit: { 1: 'Eh', 2: 'Ry' }[it.unit] || 'eV' };
  }

  /** 走势说成一句话，和该接着看的那一条：[中文, English, 条目]。said 是程序自己说的轮数（ORCA 印五行却说四轮），有就用它的。 */
  const SAID = /SCF NOT CONVERGED AFTER\s+(\d+)\s+CYCLES|convergence NOT achieved after\s+(\d+) iterations|Could not converge SCF (?:DF pre)?iterations in (\d+) iterations/;
  function scfNote(x, said) {
    if (!x) return null;
    if (x.shape === 'few' && said) return [`程序走了 ${said} 轮就停了。如果上限就设得这么小，先把它加大。`, `The program stopped after ${said} round${said === '1' ? '' : 's'}. If that is the limit in your input, raise it first.`, ''];
    const by = x.swing === null ? '' : x.swing >= 0.01 ? x.swing.toFixed(2) : x.swing.toExponential(0);
    if (x.shape === 'few') return [`这段输出里只看得到 ${x.cycles} 轮 SCF。如果上限就是这么小，先把它加大。`, `Only ${x.cycles} SCF round${x.cycles === 1 ? ' is' : 's are'} visible here. If that is the limit in your input, raise it first.`, ''];
    if (x.shape === 'oscillate') return [`最后几轮的能量在来回跳（幅度约 ${by} ${x.unit}），多给轮数没有用。照“SCF 的能量来回跳”那一条做。`, `The energy jumps back and forth in the last rounds (by about ${by} ${x.unit}), so more rounds will not help. Follow “The SCF energy jumps back and forth”.`, 'scf-oscillates'];
    if (x.shape === 'near') return ['最后几轮的能量几乎不动了，只差一点。从现在的轨道接着算，或者换二阶算法收尾。', 'The energy hardly changes in the last rounds, so it is close. Continue from the present orbitals, or finish with a second-order method.', 'scf-trapped'];
    return ['最后几轮的能量还在变，也没有来回跳。先从现在的轨道接着算，多给些轮数；再不行，换更稳的收敛办法。', 'The energy is still moving in the last rounds, without jumping back and forth. First continue from the present orbitals with more rounds; if that is not enough, switch to a sturdier converger.', ''];
  }

  // ── 拼错的关键词 ─────────────────────────────────────────────────────────
  const WORDS = ('B3LYP PBE PBE0 BP86 BLYP TPSS TPSSH M06-2X M062X M06L M06 WB97X-D3 WB97X-D4 WB97XD WB97X-V WB97M-V CAM-B3LYP R2SCAN R2SCAN-3C B97-3C PBEH-3C HF-3C HF MP2 RI-MP2 DLPNO-CCSD(T) CCSD CCSD(T) B2PLYP '
    + 'DEF2-SVP DEF2-SV(P) DEF2-TZVP DEF2-TZVPP DEF2-TZVPD DEF2-QZVP DEF2-QZVPP DEF2/J DEF2/JK DEF2-TZVP/C CC-PVDZ CC-PVTZ CC-PVQZ AUG-CC-PVDZ AUG-CC-PVTZ 6-31G 6-31G* 6-31G(D) 6-31G(D,P) 6-31+G(D) 6-311G(D,P) 6-311+G(D,P) 6-311++G(D,P) LANL2DZ SDD GEN GENECP '
    + 'OPT COPT OPTTS SCANTS TIGHTOPT VERYTIGHTOPT LOOSEOPT FREQ ANFREQ NUMFREQ IRC NEB-TS NEB-CI SP ENGRAD TIGHTSCF VERYTIGHTSCF STRONGSCF NORMALSCF LOOSESCF SLOWCONV VERYSLOWCONV KDIIS SOSCF TRAH NOTRAH '
    + 'D3 D3BJ D3ZERO D4 RIJCOSX RIJK RIJONX RI NORI AUTOAUX DEFGRID1 DEFGRID2 DEFGRID3 CPCM SMD CPCM(WATER) CPCM(TOLUENE) UKS RKS ROKS UHF RHF ROHF MOREAD PAL2 PAL4 PAL8 PAL16 PAL32 PAL64 NMR TDDFT TD SCRF SCF GUESS GEOM INT POP NOSYMM EMPIRICALDISPERSION COUNTERPOISE STABLE XTB2 XTB1 GFN2-XTB').split(' ');
  /** Damerau–Levenshtein 距离，超过 max 就不往下算。相邻两个字母写反（B3LPY）算一步。 */
  function distance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let p2 = [], p1 = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      let best = i;
      for (let j = 1; j <= b.length; j++) {
        const c = a[i - 1] === b[j - 1] ? 0 : 1;
        row[j] = Math.min(p1[j] + 1, row[j - 1] + 1, p1[j - 1] + c);
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], p2[j - 2] + 1);
        best = Math.min(best, row[j]);
      }
      if (best > max) return max + 1;
      p2 = p1; p1 = row;
    }
    return p1[b.length];
  }
  /** “B3LPY” → “B3LYP”。已经是认识的词、或者差得太远就返回空串。 */
  function meant(word) {
    const w = String(word || '').toUpperCase();
    if (w.length < 3 || WORDS.includes(w)) return '';
    const max = w.length < 5 ? 1 : 2;
    let best = '', d = max + 1;
    for (const x of WORDS) { if (x.length < 3) continue; const n = distance(w, x, d - 1); if (n < d) { d = n; best = x; } }
    return best;
  }

  // ── 针对这一份输出的一句话（数字、写错的词都从原文里取）────────────────────
  const NOTES = {
    'input-keyword'(t, h) {
      if (h.p === 'gaussian') {
        // Gaussian 在下一行用一个撇号标出读不下去的位置
        const i = t.lastIndexOf('QPErr ---'), l = i < 0 ? [] : t.slice(i, i + 600).split('\n');
        const words = (l[1] || '').replace(/^\s*#[npt]?/i, ' ').split(/[\s/=(),]+/).filter(Boolean);
        return typo(words);
      }
      if (h.p !== 'orca') return null;
      const i = t.lastIndexOf('IN SIMPLE INPUT LINE'), seg = i < 0 ? '' : t.slice(i + 20, i + 600).split('\n').slice(1, 3).find((s) => s.trim() && !s.includes('!!!')) || '';
      return typo(seg.trim().split(/\s+/).filter(Boolean));
    },
    'spin-parity'(t, h) {
      const m = h.m && /(\d+)\D+?(\d+)/.exec((h.m[0] || '').replace(/multiplicity/i, ''));
      if (!m || !['orca', 'gaussian'].includes(h.p)) return null;
      const mult = Number(m[1]), n = Number(m[2]), odd = n % 2 === 1;
      return [`这个分子按你写的电荷有 ${n} 个电子，是${odd ? '奇' : '偶'}数，所以多重度只能是${odd ? '偶数：2、4、6' : '奇数：1、3、5'}……你写的是 ${mult}。`, `With the charge you gave, this molecule has ${n} electrons, an ${odd ? 'odd' : 'even'} number, so the multiplicity must be ${odd ? 'even: 2, 4, 6' : 'odd: 1, 3, 5'} and so on. You wrote ${mult}.`];
    },
    'memory-program'(t, h) {
      if (h.p === 'orca') { const m = all(/Memory needed \(estimated\)\s*:\s*(\d+(?:\.\d+)?) MB/g, t).pop() || all(/by at least \(\s*(\d+(?:\.\d+)?) MB/g, t).pop(); if (m) return [`程序自己估的数：每个进程至少要 ${Math.ceil(m[1])} MB。`, `The program’s own estimate: at least ${Math.ceil(m[1])} MB for each process.`]; }
      if (h.p === 'gaussian') { const m = /Use %mem=(\d+)MW/i.exec(t); if (m) return [`程序自己给的数：这一步至少要 %Mem=${m[1]}MW（约 ${Math.ceil(m[1] * 8 * 1.048576)} MB）。`, `The program’s own number: this step needs at least %Mem=${m[1]}MW (about ${Math.ceil(m[1] * 8 * 1.048576)} MB).`]; }
      return null;
    },
    'basis-missing': noBasis,
    'aux-basis': noBasis,
    'time-limit'(t, h) {
      const m = /walltime (\d+) exceeded limit (\d+)/.exec(t);
      return h.p === 'pbs' && m ? [`队列给了 ${(m[2] / 3600).toFixed(1)} 小时，已经用完。`, `The queue allowed ${(m[2] / 3600).toFixed(1)} hours and they are used up.`] : null;
    },
    'mlp-element'(t, h) {
      const z = h.m && Number(h.m[1]);
      return z > 0 && z < 119 ? [`模型没见过的是原子序数 ${z} 的元素。`, `The element the model has never seen has atomic number ${z}.`] : null;
    }
  };
  function noBasis(t, h) {
    const m = h.p === 'orca' ? all(/There are no (\S+)\s+basis functions on atom number\s+(\d+) \((\w+)\)/g, t).pop() : null;
    return m ? [`缺${m[1] === 'main' ? '基函数' : ` ${m[1]} 基函数`}的是第 ${Number(m[2]) + 1} 个原子 ${m[3]}（ORCA 从 0 数，它印的是 ${m[2]}）。`, `The atom without ${m[1] === 'main' ? '' : `${m[1]} `}basis functions is ${m[3]}, atom ${Number(m[2]) + 1} (ORCA counts from 0 and prints ${m[2]}).`] : null;
  }
  function typo(words) {
    const bad = [];
    for (const w of words.slice(0, 40)) { const g = meant(w); if (g) bad.push([w, g]); if (bad.length === 3) break; }
    if (!bad.length) return null;
    return [`看着像拼错了：${bad.map(([a, b]) => `${a} 是不是 ${b}`).join('；')}？`, `This looks like a typing slip: ${bad.map(([a, b]) => `${a} for ${b}`).join('; ')}?`];
  }

  // ── 诊断 ────────────────────────────────────────────────────────────────
  const ESC = String.fromCharCode(27);
  function clean(input) {
    let t = String(input ?? '');
    if (t.includes('\r')) t = t.replace(/\r\n?/g, '\n');
    if (t.includes(ESC)) t = t.replace(new RegExp(`${ESC}\\[[0-9;]*m`, 'g'), ''); // 终端的颜色代码
    return t;
  }

  function diagnose(input) {
    const D = data(), t = clean(input);
    const blank = { status: 'empty', program: '', version: '', host: '', ended: null, lines: 0, found: [], scf: null };
    if (!t.trim()) return blank;
    const ranked = scores(t), at = lineMap(t);
    let program = ranked.length ? ranked[0][0] : '';
    const host = Object.keys(HOSTS).find((h) => HOSTS[h].some((s) => t.includes(s))) || '';
    const hits = new Map();
    const add = (id, h) => {
      const old = hits.get(id);
      if (!old) { hits.set(id, { id, ...h }); return; }
      const lead = h.lv > old.lv || (h.lv === old.lv && h.at > old.at) ? h : old, other = lead === h ? old : h;
      const marks = [...old.marks, ...h.marks].sort((a, b) => a.line - b.line).filter((m, i, l) => !i || m.line !== l[i - 1].line);
      hits.set(id, { id, ...lead, count: old.count + h.count, first: Math.min(old.first, h.first), recovered: lead.recovered && other.recovered, marks: distinct(marks) });
    };
    const echo = echoed(t);
    for (const e of D.ENTRIES) for (const rule of e.patterns || []) { const h = collect(t, rule, at, echo); if (h) add(e.id, h); }

    // 从数字里看出来的：只在认得出程序时看
    const sign = (id, lv, i, text, note) => { const ln = lineOf(at, i); add(id, { p: program, lv, recovered: false, count: 1, at: i, first: i, line: ln + 1, marks: [{ line: ln + 1, text: dedent([clip(text)]) }], m: null, note }); };
    const lineText = (i) => { const ln = lineOf(at, i); return t.slice(at[ln], (at[ln + 1] ?? t.length + 1) - 1); };
    const imag = imaginary(t, program);
    if (imag) {
      const ts = !!TS_JOB[program] && TS_JOB[program].test(t.slice(0, 400000)), worst = Math.min(0, ...imag.map((x) => x.v)), list = imag.slice(0, 4).map((x) => x.v.toFixed(0)).join('、'), listE = imag.slice(0, 4).map((x) => x.v.toFixed(0)).join(', ');
      const note = imag.length ? [`这份输出里有 ${imag.length} 个虚频：${list} cm⁻¹。`, `This output has ${imag.length} imaginary frequenc${imag.length === 1 ? 'y' : 'ies'}: ${listE} cm⁻¹.`] : null;
      const done = endedOf(t, program) === true ? 2 : 1; // 没跑完的作业，最后一组频率可能还是起始结构的
      if (ts && imag.length > 1) sign('ts-many-imaginary', done, imag[0].at, lineText(imag[0].at), note);
      else if (ts && !imag.length) { const i = t.lastIndexOf(FREQ[program].from[0]); if (i >= 0) sign('ts-no-imaginary', done, i, lineText(i), ['这是一次过渡态搜索，但频率里一个虚频都没有。', 'This was a transition-state search, yet no frequency is imaginary.']); }
      else if (!ts && imag.length) sign(worst < -100 ? 'imaginary-large' : 'imaginary-small', 1, imag[0].at, lineText(imag[0].at), note);
    }
    const s = spin(t, program);
    if (s && Math.abs(s[0] - s[1]) > Math.max(0.1, 0.1 * s[1])) sign('spin-contamination', 1, s[2], lineText(s[2]), [`⟨S²⟩ 算出来是 ${s[0].toFixed(3)}，纯的自旋态应该是 ${s[1].toFixed(3)}。`, `⟨S²⟩ came out as ${s[0].toFixed(3)}; a pure spin state would give ${s[1].toFixed(3)}.`]);

    const o = program === 'orca' ? overlap(t) : null;
    if (o && !hits.has('linear-dependence')) sign('linear-dependence', 1, o.at, lineText(o.at), [`重叠矩阵最小的本征值是 ${o.v.toExponential(1)}，比 ORCA 的默认阈值 1e-7 还小。能量看着离谱的话，多半就是它。`, `The smallest overlap eigenvalue is ${o.v.toExponential(1)}, below ORCA’s default threshold of 1e-7. If the energy looks absurd, this is probably why.`]);

    const by = new Map(D.ENTRIES.map((e) => [e.id, e]));
    let found = [...hits.values()];
    // “程序报错退出”这种笼统的话，只有在没有更具体的线索时才留下
    if (found.some((h) => !by.get(h.id).generic && h.lv >= 2)) found = found.filter((h) => !by.get(h.id).generic);
    found.sort((a, b) => b.lv - a.lv || !!by.get(a.id).generic - !!by.get(b.id).generic || b.at - a.at);
    // 起因排到后果前面：条目的 then 里写着它常引出什么
    for (let pass = 0; pass < found.length; pass++) {
      let moved = false;
      for (let i = 0; i < found.length && !moved; i++) for (let j = i + 1; j < found.length; j++) {
        if (found[j].lv >= 2 && (by.get(found[j].id).then || []).includes(found[i].id) && !(by.get(found[i].id).then || []).includes(found[j].id)) { found.splice(i, 0, ...found.splice(j, 1)); moved = true; break; }
      }
      if (!moved) break;
    }
    // 每条的 because：这份输出里哪几条常会引出它（页面上写成“先修那一条”）。互为因果的两条，只认排在前面的
    found.forEach((h, i) => { h.because = found.filter((c, j) => c !== h && !c.recovered && (by.get(c.id).then || []).includes(h.id) && (j < i || c.lv < 2)).map((c) => c.id); });
    // 最要紧的那条是哪个程序写的，就按哪个程序算（ORCA 的输出里也会有 Slurm 的话）
    if (found.length && !program && D.PROGRAMS[found[0].p]) program = found[0].p;
    const scf = hits.has('scf-not-converged') ? scfShape(t, hits.get('scf-not-converged').p) : null;
    const ended = endedOf(t, program), worst = found.length ? found[0].lv : 0;
    const status = worst >= 2 ? 'found' : worst === 1 ? 'notes' : ended === true ? 'clean' : ended === false ? 'cut' : 'unknown';
    return {
      status, program, version: program ? versionOf(t, program) : '', host, ended, lines: at.length, scf,
      found: found.map((h) => {
        const note = h.note || (h.id === 'scf-not-converged' && !h.recovered ? scfNote(scf, scf && scf.shape === 'few' && (SAID.exec(t.slice(-1500000)) || []).slice(1).find(Boolean)) : NOTES[h.id] ? NOTES[h.id](t, h) : null);
        return { id: h.id, level: h.lv, program: D.PROGRAMS[h.p] ? h.p : '', count: h.count, line: h.line, marks: h.marks, recovered: !!h.recovered, because: h.because, note: note ? note.slice(0, 2) : null, see: (note && note[2]) || '' };
      })
    };
  }

  // ── 按症状搜 ─────────────────────────────────────────────────────────────
  const CJK = /[㐀-鿿]/;
  const STOP = new Set(('怎么 怎样 如何 什么 为什 么办 排查 解决 一直 总是 我的 的时 时候 是不 不是 the a an my is are was of to in on at it i do does how what why when with and or for this that be get gets getting keep keeps not can cannot could using use').split(' '));
  const fold = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[‐-―]/g, '-');
  // 美式和英式拼写算同一个词（optimization = optimisation）；词尾去掉再找（converge、converged、converging 都是 converg）
  const text = (v) => fold(Array.isArray(v) ? v.join(' ') : v).replace(/\[\[[\w-]+\]\]/g, ' ').replace(/iz(?=[aei])/g, 'is');
  // 三个字母以内的词（md、ts、no、d3）要整个对上，不然到处都是
  const holds = (f, x) => (/^[a-z0-9]{1,3}$/.test(x) ? f.words.includes(` ${x} `) : f.s.includes(x));
  const stem = (w) => (/^[a-z]{6,}$/.test(w) ? w.replace(/(?:ations?|ing|ed|es|e|s)$/, '') : w);
  function terms(q) {
    const s = text(q), out = [];
    for (const w of s.match(/[a-z0-9][a-z0-9+*()\-/.']*/g) || []) { const x = w.replace(/[.'()\-/]+$/, ''); if (x && !STOP.has(x)) out.push([stem(x), 1]); }
    for (const run of s.match(/[㐀-鿿]+/g) || []) {
      if (run.length === 1) out.push([run, 0.4]);
      for (let i = 0; i + 1 < run.length; i++) { const g = run.slice(i, i + 2); if (!STOP.has(g)) out.push([g, 1]); }
    }
    return out;
  }
  let index = null;
  function indexOf(D) {
    if (index && index.D === D) return index.rows;
    const rows = D.ENTRIES.map((e) => {
      const progs = (e.programs || []).map((p) => `${p} ${D.PROGRAMS[p] || ''}`).join(' ');
      const field = ([s, v]) => ({ s, v, words: ` ${s.replace(/[^a-z0-9]+/g, ' ')} ` });
      return { e, w: [[text(e.title), 7], [text(e.keys), 6], [text(e.what), 2.5], [text((e.causes || []).flat()), 1.2], [text((e.patterns || []).map((r) => r[2])), 3], [text(progs), 1.5], [text((e.fixes || []).flatMap((f) => f.t)), 0.8]].map(field) };
    });
    index = { D, rows };
    return rows;
  }
  /** 一句话找条目，中英文都行：“ORCA 优化不收敛怎么排查”“imaginary frequency”。返回 [{ id, score }]，最像的在前。 */
  function search(query, limit = 8) {
    const D = data(), ts = terms(query);
    if (!ts.length) return [];
    const q = text(query).trim();
    const named = Object.entries(D.PROGRAMS).filter(([id, name]) => q.includes(id) || q.includes(text(name))).map(([id]) => id);
    // 词越常见分越低：“收敛”到处都有，“虚频”只在几条里
    const rows = indexOf(D), n = rows.length;
    const weight = ts.map(([w, k]) => { const df = rows.filter((r) => r.w.some((f) => f.v >= 2.5 && holds(f, w))).length; return k * Math.log(1 + n / (1 + df)); });
    const out = [];
    for (const { e, w } of rows) {
      let score = 0, got = 0, strong = 0;
      ts.forEach(([x], i) => {
        // 最重要的那一处算足，别处也有的再加一点
        let best = 0, sum = 0;
        for (const f of w) if (holds(f, x)) { sum += f.v; if (f.v > best) best = f.v; }
        if (best) { score += (best + 0.15 * (sum - best)) * weight[i]; got++; if (best >= 6) strong++; }
      });
      if (!score) continue;
      score *= 0.35 + 0.65 * (got / ts.length);
      if (strong === ts.length) score *= 1.25;
      if (named.length) score *= named.some((p) => (e.programs || []).includes(p)) ? 1.15 : 0.55;
      if (q.length > 2 && (w[0].s.includes(q) || w[1].s.includes(q))) score *= 1.5; // 标题或别的说法里原样有这句话
      out.push({ id: e.id, score });
    }
    out.sort((a, b) => b.score - a.score);
    const top = out.length ? out[0].score : 0;
    return out.filter((x) => x.score > top * 0.22).slice(0, limit);
  }

  // ── 条目怎么摆 ───────────────────────────────────────────────────────────
  /** 这一条的改法按程序分不分得开：返回有自己写法的程序（按 PROGRAMS 的顺序），有通用写法的最后加一个 '*'（页面上写“其他程序”）。不分程序就是空的。 */
  function programsOf(e) {
    const set = new Set();
    for (const f of e.fixes) { for (const p of f.only || []) set.add(p); if (f.code && typeof f.code === 'object') for (const p of Object.keys(f.code)) set.add(p); }
    const list = Object.keys(data().PROGRAMS).filter((p) => set.has(p));
    return list.length && set.has('*') ? [...list, '*'] : list;
  }
  /** 选定一个程序后要做的几步：去掉只管别的程序的步骤，取这个程序的写法。 */
  function stepsFor(e, p) {
    return e.fixes.filter((f) => !f.only || f.only.includes(p)).map((f) => ({ t: f.t, code: !f.code ? '' : typeof f.code === 'string' ? f.code : f.code[p] ?? f.code['*'] ?? '', last: !!f.last }));
  }

  /** 条目的文字里 [[条目]] 指着另一条。fn(id, 标题) 决定写成什么：页面上是链接，小条里是引号里的标题。 */
  function mention(text, k, fn) {
    return String(text).replace(/\[\[([\w-]+)\]\]/g, (all, id) => { const e = data().ENTRIES.find((x) => x.id === id); return e ? fn(id, e.title[k]) : ''; });
  }
  /** 一条诊断该先看哪个程序的写法。队列说的话（超时、内存）要配上被停掉的那个程序：ORCA 的作业超时，就给 ORCA 的续算写法。 */
  function bestProgram(e, hit, program) {
    const list = programsOf(e), host = !!hit && ['slurm', 'pbs', 'shell', ''].includes(hit.program);
    return (host ? [program, hit.program] : [hit && hit.program, program]).find((p) => p && list.includes(p)) || '';
  }

  /** 去讨论室提问时该带上的东西，按诊断结果先填好。 */
  function askText(r, en) {
    const D = data(), L = (z, e) => (en ? e : z), by = new Map(D.ENTRIES.map((e) => [e.id, e]));
    const prog = r && r.program ? `${D.PROGRAMS[r.program]}${r.version ? ` ${r.version}` : ''}` : '';
    const marks = r ? r.found.slice(0, 2).flatMap((h) => h.marks.slice(-1).map((m) => m.text)) : [];
    return [
      `${L('程序和版本', 'Program and version')}: ${prog}`,
      `${L('我想算什么', 'What I am trying to compute')}: `,
      `${L('分子（或晶体）、电荷、多重度', 'Molecule (or crystal), charge, multiplicity')}: `,
      `${L('输入里的关键几行', 'The key lines of my input')}: `,
      `${L('报错的原文', 'The error, word for word')}: ${marks.length ? `\n${marks.join('\n')}` : ''}`,
      `${L('已经试过什么，结果怎样', 'What I have tried and what happened')}: ${r && r.found.length ? L(`看过计算诊所的“${by.get(r.found[0].id).title[0]}”`, `read “${by.get(r.found[0].id).title[1]}” in the Calculation Clinic`) : ''}`
    ].join('\n');
  }

  const API = { diagnose, search, programsOf, stepsFor, bestProgram, mention, askText, scfShape, scfNote, imaginary, meant, distance, scores, terms, CJK };
  root.MolAstriaClinic = Object.assign(root.MolAstriaClinic || {}, API);
  if (typeof module === 'object' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
