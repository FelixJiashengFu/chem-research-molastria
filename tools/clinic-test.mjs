// 计算诊所：条目完整、中英齐全、链接和出处都在；每条匹配规则都认得出一段照真实格式写的报错；起因排在后果前面；
// 仓库里真实的输出不误报、真的失败过的认得出；几 MB 的输出和故意刁难的长行都不会变慢；一句话找得到条目；页面不把文字发出去。
//   node --test tools/clinic-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../public/', import.meta.url)), tools = fileURLToPath(new URL('./', import.meta.url));
const read = (f) => readFileSync(root + f, 'utf8');
const require = createRequire(import.meta.url);
const D = require('../public/clinic/clinic-data.js'), C = require('../public/clinic/clinic-core.js');
const by = new Map(D.ENTRIES.map((e) => [e.id, e]));
const HAN = /[㐀-鿿　-〿！-｠]/;
const ids = (t) => C.diagnose(t).found.map((h) => h.id);
/** 一条里所有给人看的双语文字：[中文, English]。 */
const pairs = (e) => [e.title, e.what, e.ok, e.avoid, ...e.causes, ...e.fixes.map((f) => f.t), ...e.links.map((l) => l.slice(1))];
const codes = (e) => e.fixes.flatMap((f) => (!f.code ? [] : typeof f.code === 'string' ? [f.code] : Object.values(f.code)));

// ── 内容 ──────────────────────────────────────────────────────────────────
test('every entry is complete and bilingual', () => {
  assert.ok(D.ENTRIES.length >= 45, `only ${D.ENTRIES.length} entries`);
  assert.equal(by.size, D.ENTRIES.length, 'duplicate id');
  const groups = D.GROUPS.map((g) => g[0]);
  for (const [, zh, en] of D.GROUPS) { assert.match(zh, HAN); assert.doesNotMatch(en, HAN); }
  for (const e of D.ENTRIES) {
    assert.match(e.id, /^[a-z]+(-[a-z]+)*$/);
    assert.ok(groups.includes(e.g), `${e.id}: group ${e.g}`);
    assert.ok(e.programs.length && e.programs.every((p) => D.PROGRAMS[p]), `${e.id}: programs`);
    assert.ok(e.causes.length >= 1 && e.fixes.length >= 2 && e.links.length >= 1 && e.docs.length >= 1, `${e.id} is thin`);
    assert.ok(!e.fixes[0].last, `${e.id}: the first step is marked as a last resort`);
    for (const p of pairs(e)) {
      assert.equal(p.length, 2, `${e.id}: ${p}`);
      assert.ok(p[0].trim() && p[1].trim(), e.id);
      assert.match(p[0], HAN, `${e.id}: ${p[0]}`);
      assert.doesNotMatch(p[1], HAN, `${e.id}: ${p[1]}`);
    }
    // 两句大白话：英文不超过四句，中文不超过一百六十个字
    assert.ok(e.what[1].split(/[.!?](?:\s|$)/).filter(Boolean).length <= 4, `${e.id}: “what” is long`);
    assert.ok(e.what[0].length <= 160, `${e.id}: “what” is ${e.what[0].length} characters`);
    assert.ok(e.patterns?.length || e.pick, `${e.id} can neither be recognised nor picked`);
    for (const id of e.then || []) assert.ok(by.has(id), `${e.id} then ${id}`);
    for (const c of codes(e)) { assert.ok(c.trim(), e.id); assert.doesNotMatch(c, HAN, `${e.id}: code blocks are English`); }
    for (const f of e.fixes) {
      for (const p of [...(f.only || []), ...(f.code && typeof f.code === 'object' ? Object.keys(f.code) : [])]) assert.ok(p === '*' || D.PROGRAMS[p], `${e.id}: ${p}`);
      if (f.only && f.code && typeof f.code === 'object') for (const p of f.only) assert.ok(f.code[p], `${e.id}: a step only for ${p} has no lines for it`);
    }
  }
  for (const g of groups) assert.ok(D.ENTRIES.some((e) => e.g === g && e.pick), `nothing to pick in ${g}`);
  for (const s of D.SAMPLES) { assert.match(s.label[0], HAN); assert.doesNotMatch(s.label[1] + s.text, HAN); assert.equal(C.diagnose(s.text).status, 'found', s.id); }
});

test('plain wording: British spelling in English, no arrow characters, no emoji', () => {
  const US = /\b(?:optimiz\w+|optimization\w*|behavior|color|center|neighbor\w*|minimiz\w+|recogniz\w+|analyz\w+|initializ\w+|localiz\w+|delocaliz\w+|polariz\w+|ioniz\w+|normaliz\w+|neutraliz\w+|summariz\w+|license|catalog|gray|modeling|labeled|traveled|fulfill|artifact\w*)\b/i;
  for (const e of D.ENTRIES) for (const p of pairs(e)) {
    // 引号里和大写的是程序的原文，不管
    const own = p[1].replace(/“[^”]*”/g, '').replace(/\b[A-Z][A-Z .]+\b/g, '');
    assert.doesNotMatch(own, US, `${e.id}: ${p[1]}`);
  }
  for (const f of ['clinic-data.js', 'clinic-core.js', 'clinic.js', 'clinic.css', 'clinic-badge.js', 'clinic-badge.css', 'index.html']) {
    const t = read(`clinic/${f}`);
    const shown = f.endsWith('.js') ? t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '') : t.split(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//).join('');
    assert.doesNotMatch(shown, /[↗↘↙↖←↑↓]/, `${f}: use the icon`);
    if (f !== 'clinic-core.js') assert.doesNotMatch(shown, /→/, `${f}: use the icon`);
    assert.doesNotMatch(t, /\p{Extended_Pictographic}/u, `${f}: emoji`);
    if (f.endsWith('.css')) assert.doesNotMatch(shown, /#[0-9a-f]{3,8}\b(?![^{]*\{)/i, `${f}: colours come from shared-nav.css`);
  }
});

test('links inside the site exist, down to the anchor', () => {
  const w = {}; new Function('window', read('search/site-index-zh.js'))(w);
  const S = w.MOLASTRIA_SITE_INDEX, known = new Set(S.items.map(([, s, h]) => S.sections[s][1] + (h ? `#${h}` : '')));
  const chat = readFileSync(`${tools}../deploy/chat.js`, 'utf8');
  const all = new Set(D.ENTRIES.flatMap((e) => e.links.map((l) => l[0])));
  for (const href of all) {
    assert.ok(existsSync(root + href.split('#')[0]), href);
    if (/^chat\/index\.html#r-/.test(href)) { assert.ok(chat.includes(`['${href.split('#r-')[1]}',`), href); continue; }
    if (href.includes('#')) assert.ok(known.has(href), `${href} is not in the site index`);
  }
  // 条目之间互相提到的 [[条目]]
  for (const e of D.ENTRIES) for (const p of pairs(e)) for (const m of (p[0] + p[1]).matchAll(/\[\[([^\]]*)\]\]/g)) { assert.ok(by.has(m[1]), `${e.id} mentions ${m[1]}`); assert.notEqual(m[1], e.id); }
});

test('every claim names the official page it was checked against', () => {
  assert.match(D.CHECKED, /^20\d\d-\d\d-\d\d$/);
  const used = new Set();
  for (const e of D.ENTRIES) {
    assert.equal(new Set(e.docs).size, e.docs.length, `${e.id}: a page is listed twice`);
    for (const d of e.docs) { assert.ok(D.DOCS[d], `${e.id}: ${d}`); used.add(d); }
    // 有自己写法的程序，至少有一页它自己的文档（通用的命令行除外）
    const have = new Set(e.docs.map((d) => D.DOCS[d][0]));
    for (const p of C.programsOf(e)) if (!['*', 'shell'].includes(p)) assert.ok(have.has(p) || have.has(''), `${e.id}: lines for ${p} but no page of its documentation`);
  }
  for (const [d, [p, name, href]] of Object.entries(D.DOCS)) {
    assert.ok(used.has(d), `${d} is not used`);
    assert.ok(p === '' || D.PROGRAMS[p], d);
    assert.doesNotMatch(name, HAN); assert.match(href, /^https:\/\/[^\s"<>]+$/, d);
  }
});

// ── 认报错 ────────────────────────────────────────────────────────────────
// [条目, 程序, 一段照真实格式写的摘录]。程序写成 '' 的是谁都会印的话。每条规则至少有一段（下面核对）。
const SAY = [
  ['scf-not-converged', 'orca', '               *           SCF NOT CONVERGED AFTER 125 CYCLES            *'],
  ['scf-not-converged', 'orca', 'This wavefunction IS NOT CONVERGED!'],
  ['scf-not-converged', 'orca', 'This wavefunction IS NOT FULLY CONVERGED!'],
  ['scf-not-converged', 'orca', '[file orca_leanscf/leanscf.cpp, line 2230]: Error (ORCA_LEANSCF): unfortunately, the SCF has not converged'],
  ['scf-not-converged', 'orca', 'FINAL SINGLE POINT ENERGY     -1262.410312554821 (SCF not fully converged!)'],
  ['scf-not-converged', 'gaussian', ' >>>>>>>>>> Convergence criterion not met.\n SCF Done:  E(RB3LYP) =  -152.904221     A.U. after  129 cycles'],
  ['scf-not-converged', 'gaussian', ' Convergence failure -- run terminated.'],
  ['scf-not-converged', 'gaussian', ' Inaccurate quadrature in CalDSu.'],
  ['scf-not-converged', 'pyscf', 'SCF not converged.\nSCF energy = -108.94217'],
  ['scf-not-converged', 'xtb', '[ERROR] Program stopped due to fatal error\n-2- xtb_calculator_singlepoint: Electronic structure method terminated\n-1- scf: Self consistent charge iterator did not converge'],
  ['scf-not-converged', 'xtb', ' SCF not converged, aborting...'],
  ['scf-not-converged', 'psi4', 'PsiException: Could not converge SCF iterations in 100 iterations.'],
  ['scf-not-converged', 'nwchem', '       Calculation failed to converge\n       ------------------------------'],
  ['scf-not-converged', 'qchem', ' gen_scfman_exception:  SCF failed to converge'],
  ['scf-not-converged', 'vasp', '|     The electronic self-consistency was not achieved in the given           |'],
  ['scf-not-converged', 'qe', '     convergence NOT achieved after 100 iterations: stopping'],
  ['scf-not-converged', 'cp2k', '  *** SCF run NOT converged ***'],
  ['scf-oscillates', 'vasp', ' BRMIX: very serious problems\n the old and the new charge density differ'],
  ['spin-parity', 'orca', 'Error : multiplicity (2) is even and number of electrons (10) is even -> impossible'],
  ['spin-parity', 'gaussian', ' The combination of multiplicity 1 and    11 electrons is impossible.'],
  ['spin-parity', 'pyscf', 'RuntimeError: Electron number 9 and spin 0 are not consistent\nNote mol.spin = 2S = Nalpha - Nbeta, not 2S+1'],
  ['spin-parity', 'psi4', 'qcelemental.exceptions.ValidationError: Inconsistent or unspecified chg/mult: sys chg: None'],
  ['spin-parity', 'qchem', ' Invalid charge/multiplicity combination in MoleculeInput::getNElectrons!'],
  ['spin-parity', 'cp2k', ' *  \\___/     Use the LSD option for an odd number of electrons                 *'],
  ['spin-parity', 'cp2k', ' *  \\___/     LSD: try to use a different multiplicity                         *'],
  ['linear-dependence', 'orca', 'WARNING! Potentially linear dependencies in the auxiliary basis'],
  ['linear-dependence', 'orca', 'Diagonalization failed with error code: -5 !'],
  ['linear-dependence', 'orca', 'Number of eigenvalues below threshold      ... 3'],
  ['linear-dependence', 'pyscf', 'WARN: Singularity detected in overlap matrix (condition number = 5.1e+11). SCF may be inaccurate and hard to converge.'],
  ['linear-dependence', 'pyscf', '4 small eigenvectors of overlap matrix removed'],
  ['linear-dependence', 'cp2k', ' *  \\___/     Cholesky decompose failed: the matrix is not positive definite   *'],
  ['cc-not-converged', 'orca', '               --- The CCSD iterations have NOT converged ---\nThis wavefunction IS NOT FULLY CONVERGED!'],
  ['cc-not-converged', 'gaussian', ' *MAX. CYCLES*'],
  ['too-few-bands', 'vasp', ' TOO FEW BANDS!! max=  18  used=  16'],
  ['too-few-bands', 'vasp', '|      Your highest band is occupied at some k-points! Unless you are         |'],
  ['too-few-bands', 'qe', '     Error in routine electrons (1):\n     too few bands'],
  ['vasp-diagonalisation', 'vasp', ' Error EDDDAV: Call to ZHEGV failed. Returncode =   7 1  16'],
  ['vasp-diagonalisation', 'vasp', ' LAPACK: Routine ZPOTRF failed!   16'],
  ['vasp-diagonalisation', 'vasp', ' WARNING in EDDRMM: call to ZHEGV failed, returncode =   8  4   21'],
  ['vasp-diagonalisation', 'vasp', ' WARNING: Sub-Space-Matrix is not hermitian in DAV    2  -2.51E-02'],
  ['qe-diagonalisation', 'qe', '     Error in routine  cdiaghg (12):\n      S matrix not positive definite'],
  ['qe-diagonalisation', 'qe', '     Error in routine cdiaghg (142):\n     problems computing cholesky'],
  ['qe-diagonalisation', 'qe', '     Error in routine rdiaghg (7):\n     eigenvectors failed to converge'],
  ['qe-occupations', 'qe', '     Error in routine electrons (1):\n     charge is wrong: smearing is needed'],
  ['qe-occupations', 'qe', '     the system is metallic, specify occupations'],
  ['qe-occupations', 'qe', '     Error in routine efermig (1):\n     internal error, cannot bracket Ef'],
  ['opt-step-limit', 'orca', '       The optimization did not converge but reached the maximum \n       number of optimization cycles.'],
  ['opt-step-limit', 'gaussian', ' Optimization stopped.\n    -- Number of steps exceeded,  NStep= 100\n    -- Flag reset to prevent archiving.'],
  ['opt-step-limit', 'pyscf', 'Geometry optimization failed to converge in 100 iterations'],
  ['opt-step-limit', 'xtb', '   *** FAILED TO CONVERGE GEOMETRY OPTIMIZATION IN 200 ITERATIONS ***'],
  ['opt-step-limit', 'psi4', 'psi4.driver.p4util.exceptions.OptimizationConvergenceError: Could not converge geometry optimization in 50 iterations.'],
  ['opt-step-limit', 'nwchem', '      Failed to converge in maximum number of steps or available time'],
  ['opt-step-limit', 'qchem', ' **  OPTIMIZATION DID NOT CONVERGE  **'],
  ['opt-step-limit', 'qchem', '  **  MAXIMUM OPTIMIZATION CYCLES REACHED  **'],
  ['opt-step-limit', 'qe', '     The maximum number of steps has been reached.\n\n     End of BFGS Geometry Optimization'],
  ['opt-step-limit', 'qe', '     bfgs failed after 14 scf cycles and  12 bfgs steps, convergence not achieved'],
  ['opt-step-limit', 'cp2k', ' ***     MAXIMUM NUMBER OF OPTIMIZATION STEPS REACHED     ***'],
  ['internal-coordinates', 'gaussian', ' Error in internal coordinate system.'],
  ['internal-coordinates', 'gaussian', ' FormBX had a problem.'],
  ['internal-coordinates', 'gaussian', ' Linear angle in Bend.'],
  ['internal-coordinates', 'gaussian', ' Tors failed for dihedral     5 -     1 -     2 -     3'],
  ['internal-coordinates', 'psi4', 'optking.exceptions.AlgError: linear bend detected, restarting'],
  ['atoms-too-close', 'gaussian', ' Small interatomic distances encountered:\n      3     1 2.10D-01'],
  ['atoms-too-close', 'gaussian', ' Problem with the distance matrix.'],
  ['atoms-too-close', 'pyscf', 'RuntimeError: Ill geometry'],
  ['atoms-too-close', 'pyscf', 'Atoms [2 5] have the same coordinates'],
  ['atoms-too-close', 'vasp', '|      The distance between some ions is very small                           |'],
  ['atoms-too-close', 'cp2k', ' *  \\___/     Geometry check failed due to close atomic contacts               *'],
  ['atoms-too-close', 'cp2k', ' *  \\___/     GEOMETRY wrong or EMAX_SPLINE too small!                         *'],
  ['freq-not-stationary', 'xtb', '#  - Hessian on incompletely optimized geometry!'],
  ['vasp-ionic-steps', 'vasp', ' ZBRENT: fatal error in bracketing\n     please rerun with smaller EDIFF, or copy CONTCAR'],
  ['vasp-ionic-steps', 'vasp', ' ZBRENT: fatal internal in brackting'],
  ['vasp-ionic-steps', 'vasp', '|      BRIONS problems: POTIM should be increased                             |'],
  ['vasp-symmetry', 'vasp', ' POSMAP internal error: symmetry equivalent atom not found,    3'],
  ['vasp-symmetry', 'vasp', ' VERY BAD NEWS! internal error in subroutine SGRCON:'],
  ['vasp-symmetry', 'vasp', ' VERY BAD NEWS! internal error in subroutine PRICEL (probably precision problem, try to change SYMPREC in INCAR ?):'],
  ['vasp-symmetry', 'vasp', ' PRICELV: current lattice and primitive lattice are incommensurate'],
  ['vasp-symmetry', 'vasp', ' ERROR: rotation matrix was not found (increase SYMPREC)       5'],
  ['crest-topology', 'crest', ' A topology change was seen in the initial geometry optimization.\n This could be an artifact of the chosen theory level (e.g. xTB).'],
  ['crest-topology', 'crest', ' Initial geometry optimization failed!'],
  ['crest-topology', 'crest', ' Automatic MTD settings check failed!'],
  ['crest-topology', 'crest', ' Trial MTD  1 did not converge!'],
  ['ts-eigenvalues', 'gaussian', ' Wrong number of Negative eigenvalues: Desired=  1 Actual=  2\n Error termination via Lnk1e in /g16/l103.exe at Tue Dec  1 10:12:03 2026.'],
  ['irc-stops', 'gaussian', ' Maximum number of corrector steps exceded.'],
  ['irc-stops', 'gaussian', ' Delta-x Convergence NOT Met'],
  ['md-blows-up', 'gromacs', 'Fatal error:\nToo many LINCS warnings (1000)\nIf you know what you are doing you can adjust the lincs warning threshold in\nyour mdp file\nor set the environment variable GMX_MAXCONSTRWARN to -1,'],
  ['md-blows-up', 'gromacs', 'Step 212, time 0.424 (ps)  LINCS WARNING\nrelative constraint deviation after LINCS:'],
  ['md-blows-up', 'gromacs', 'step 12: One or more water molecules can not be settled.\nCheck for bad contacts and/or reduce the timestep if appropriate.'],
  ['md-blows-up', 'gromacs', 't = 0.004 ps: Water molecule starting at atom 4371 can not be settled.'],
  ['md-blows-up', 'gromacs', 'WARNING: Listed nonbonded interaction between particles 1 and 9\nat distance 3.301 which is larger than the table limit 2.200 nm.'],
  ['md-blows-up', 'gromacs', '1-4 interaction not within cut-off'],
  ['md-blows-up', 'gromacs', 'Range checking error:\nVariable ind has value -2147483648. It should have been within [ 0 .. 8000 ]'],
  ['md-blows-up', 'gromacs', '7 particles communicated to PME rank 3 are more than 2/3 times the cut-off out of the domain decomposition cell of their charge group in dimension x.'],
  ['md-blows-up', 'lammps', 'ERROR on proc 0: Non-numeric atom coords - simulation unstable (../domain.cpp:548)'],
  ['md-blows-up', 'lammps', 'ERROR: Lost atoms: original 32000 current 31998 (../thermo.cpp:488)'],
  ['md-blows-up', 'lammps', 'WARNING: Lost atoms: original 21000 current 20997 (../thermo.cpp:494)'],
  ['md-blows-up', 'lammps', 'ERROR on proc 3: Out of range atoms - cannot compute PPPM (../pppm.cpp:1896)'],
  ['md-blows-up', 'openmm', 'openmm.OpenMMException: Particle coordinate is NaN.  For more information, see https://github.com/openmm/openmm/wiki/Frequently-Asked-Questions#nan'],
  ['md-blows-up', 'openmm', 'ValueError: Energy is NaN.  For more information, see the FAQ'],
  ['md-blows-up', 'openmm', 'ValueError: Energy is infinite.  For more information, see the FAQ'],
  ['gromacs-pressure', 'gromacs', 'Step 1200  Warning: pressure scaling more than 1%, mu: 0.98 0.98 0.98'],
  ['gromacs-minimise', 'gromacs', 'Energy minimization has stopped because the force on at least one atom is not\nfinite. This usually means atoms are overlapping.'],
  ['gromacs-minimise', 'gromacs', 'Energy minimization has stopped, but the forces have not converged to the\nrequested precision Fmax < 100'],
  ['gromacs-minimise', 'gromacs', 'Steepest Descents converged to machine precision in 1182 steps,\nbut did not reach the requested Fmax < 10.'],
  ['lammps-bond-missing', 'lammps', 'ERROR on proc 1: Bond atoms 4242 4243 missing on proc 1 at step 5021 (../ntopo_bond_all.cpp:59)'],
  ['ff-residue', 'gromacs', "Fatal error:\nResidue 'LIG' not found in residue topology database"],
  ['ff-residue', 'gromacs', 'Fatal error:\nAtom HB3 in residue GLU 34 was not found in rtp entry GLU with 15 atoms\nwhile sorting atoms.'],
  ['ff-residue', 'openmm', 'ValueError: No template found for residue 12 (UNL).  This might mean your input topology is missing some atoms or bonds'],
  ['gromacs-atom-count', 'gromacs', 'number of coordinates in coordinate file (solv.gro, 33892)\n             does not match topology (topol.top, 33880)'],
  ['gromacs-atom-count', 'gromacs', 'No such moleculetype SOL'],
  ['gromacs-atom-count', 'gromacs', '(more than 20 non-matching atom names)'],
  ['gromacs-topology-order', 'gromacs', 'Syntax error - File ligand.itp, line 7\nInvalid order for directive atomtypes'],
  ['gromacs-topology-order', 'gromacs', 'Found a second defaults directive.'],
  ['net-charge', 'gromacs', 'NOTE 2 [file topol.top, line 18409]:\n  System has non-zero total charge: 8.000000'],
  ['net-charge', 'lammps', 'WARNING: System is not charge neutral, net charge = 0.2 (../kspace.cpp:327)'],
  ['cutoff-box', 'gromacs', '  ERROR: The cut-off length is longer than half the shortest box vector or'],
  ['cutoff-box', 'openmm', 'openmm.OpenMMException: NonbondedForce: The cutoff distance cannot be greater than half the periodic box size.'],
  ['lammps-style', 'lammps', "LAMMPS (29 Aug 2024)\nERROR: Unrecognized pair style 'reaxff' is part of the REAXFF package which is not enabled in this LAMMPS binary. (../force.cpp:275)"],
  ['memory-program', 'orca', '                    Please increase MaxCore - by at least (  923.8 MB)'],
  ['memory-program', 'orca', '  ===> Error: Not enough memory available!'],
  ['memory-program', 'orca', '[file orca_tools/qcmem.cpp, line 949, Process 7]:  OUT OF MEMORY ERROR!'],
  ['memory-program', 'gaussian', ' Out-of-memory error in routine RdGeom-1 (IEnd=      1200001 MxCore=            37)\n Use %mem=2MW to provide the minimum amount of memory required to complete this step.'],
  ['memory-program', 'gaussian', ' galloc:  could not allocate memory.'],
  ['memory-program', 'nwchem', '0: Received an Error in Communication: (-1) 0: ptsalloc: increase memory in input line:'],
  ['memory-program', 'qchem', ' Please set MEM_TOTAL larger than MEM_STATIC!'],
  ['memory-program', '', 'numpy._core._exceptions._ArrayMemoryError: Unable to allocate 47.7 GiB for an array with shape (6400000000,) and data type float64'],
  ['memory-killed', 'slurm', 'slurmstepd: error: Detected 1 oom_kill event in StepId=481516.batch.'],
  ['memory-killed', 'slurm', 'Some of the step tasks have been OOM Killed.'],
  ['memory-killed', 'slurm', 'slurmstepd: error: Exceeded job memory limit'],
  ['memory-killed', 'slurm', '481516.batch      batch  OUT_OF_ME+   00:12:31   31.9G'],
  ['memory-killed', 'shell', 'run.sh: line 14: 20817 Killed                  orca job.inp > job.out'],
  ['memory-killed', 'shell', '[91234.1] Out of memory: Killed process 20817 (orca_scf_mpi) total-vm:9000000kB'],
  ['time-limit', 'slurm', 'slurmstepd: error: *** JOB 481516 ON node07 CANCELLED AT 2026-12-20T03:21:11 DUE TO TIME LIMIT ***'],
  ['time-limit', 'pbs', '=>> PBS: job killed: walltime 86437 exceeded limit 86400'],
  ['time-limit', 'qe', '     Maximum CPU time exceeded'],
  ['disk-full', '', 'cp: error writing job.rwf: No space left on device'],
  ['disk-full', '', 'OSError: [Errno 122] Disk quota exceeded'],
  ['disk-full', 'gaussian', ' Erroneous write. Write -1 instead of 4194304.'],
  ['disk-full', 'orca', 'Error TMatrixContainers::AddMatrix - Failed to set FilePointer'],
  ['segfault', '', 'forrtl: severe (174): SIGSEGV, segmentation fault occurred'],
  ['segfault', '', 'Segmentation fault (core dumped)'],
  ['mpi-launch', 'orca', '!!!     ORCA has to be called with full pathname                 !!!'],
  ['mpi-launch', 'orca', '!!!                          I/O OPERATION FAILED                !!!'],
  ['mpi-launch', 'orca', '[file orca_mdci/mdci_def.cpp, line 3426, Process 0]: Error (ORCA_MDCI): Number of processes in parallel calculation exceeds number of pairs'],
  ['mpi-launch', '', 'There are not enough slots available in the system to satisfy the 16\nslots that were requested by the application:'],
  ['mpi-launch', 'gromacs', 'Fatal error:\nThere is no domain decomposition for 24 ranks that is compatible with the given box and a minimum cell size of 0.83 nm'],
  ['command-not-found', 'shell', 'job.sh: line 9: orca: command not found'],
  ['command-not-found', 'shell', 'orca_scf_mpi: error while loading shared libraries: libmpi.so.40: cannot open shared object file'],
  ['command-not-found', '', "ModuleNotFoundError: No module named 'pyscf'"],
  ['command-not-found', 'shell', 'bash: ./run.sh: Permission denied'],
  ['job-rejected', 'slurm', 'sbatch: error: Batch job submission failed: Requested node configuration is not available'],
  ['input-keyword', 'orca', '            UNRECOGNIZED OR DUPLICATED KEYWORD(S) IN SIMPLE INPUT LINE\n                       B3LPY'],
  ['input-keyword', 'orca', '         Unknown identifier in SCF block line 6  :\n         Last token : MaxIterations'],
  ['input-keyword', 'gaussian', ' QPErr --- A syntax error was detected in the input line.\n #p B3LPY/6-31G(d) Opt'],
  ['input-keyword', 'qchem', ' Illegal rem input in read_rem'],
  ['input-keyword', 'qe', '     Error in routine  read_namelists (1):\n      bad line in namelist &system: " ecutwfcc = 40" (error could be in the previous line)'],
  ['input-keyword', 'cp2k', ' *  \\___/          found an unknown keyword MAX_SFC in section SCF             *'],
  ['input-keyword', 'cp2k', ' *  \\___/          unknown subsection MGRDI of section DFT                     *'],
  ['input-keyword', 'cp2k', ' *  \\___/          invalid value for enumeration:PBEE                          *'],
  ['input-keyword', 'nwchem', ' There is an error in the input file'],
  ['input-structure', 'orca', 'You must have a [COORDS] ... [END] block in your input'],
  ['input-structure', 'orca', "[file orca_main/maininp2.cpp, line 614]: Error: 'END' expected in COORDS/XYZ"],
  ['input-structure', 'orca', "         'END' was expected at the end of the SCF block line 9  :\n         Last token : 300"],
  ['input-structure', 'orca', "ERROR: expect a '$', '!', '%', '*' or '[' in the input\n       Line 4 of job.inp (END)"],
  ['input-structure', 'orca', '         Unrecognized symbol in SCF block line 7  :\n         Last token : %'],
  ['input-structure', 'orca', 'ERROR: found a coordinate definition line (* ctyp charge mult)\n   but could not read ctyp, charge and multiplicity'],
  ['input-structure', 'gaussian', ' End of file in ZSymb.'],
  ['input-structure', 'gaussian', ' There are no atoms in this input structure !'],
  ['input-structure', 'gaussian', ' Wanted an integer as input.\n Found a string as input.'],
  ['input-structure', 'qchem', ' Missing $end for $molecule section '],
  ['input-structure', 'cp2k', ' *  \\___/          unexpected end of file while parsing section DFT            *'],
  ['basis-missing', 'orca', '               ** There are no main   basis functions on atom number   0 (Pb) **'],
  ['basis-missing', 'gaussian', ' Atomic number out of range for 6-31G(d) basis set.'],
  ['basis-missing', 'gaussian', ' End of file reading basis center.'],
  ['basis-missing', 'gaussian', ' EOF while reading ECP pointer card.'],
  ['basis-missing', 'pyscf', 'pyscf.lib.exceptions.BasisNotFoundError: Unknown basis format or basis name for Pb'],
  ['basis-missing', 'psi4', 'psi4.driver.qcdb.exceptions.BasisSetNotFound: Unable to find a basis set for atom 1 for key BASIS among: ORBITAL'],
  ['basis-missing', 'qchem', ' Basis not supported for the above atom.'],
  ['basis-missing', 'cp2k', ' *  \\___/  The requested basis set <DZVP-GTH> for element <Pb> was not         *'],
  ['basis-missing', 'cp2k', ' *    |    was not found in the potential file                                *'],
  ['aux-basis', 'orca', 'ERROR: RI-MP2 needs an AuxC basis but none was defined!'],
  ['aux-basis', 'orca', '               ** There are no CABS   basis functions on atom number   2 (Br) **'],
  ['aux-basis', 'orca', 'Error (TMOIntegrals): Aux/C requested but not available in SHARK'],
  ['aux-basis', 'orca', 'Error: RI is on but the HF exchange must be handled somehow'],
  ['old-orbitals', 'orca', 'No orbitals were found in the gbw file'],
  ['old-orbitals', 'orca', 'Error: Input geometry does not match current geometry'],
  ['old-orbitals', 'orca', 'Your GBWFile is either corrupt or from a different ORCA version!'],
  ['old-orbitals', 'gaussian', ' No data on chk file.'],
  ['old-orbitals', 'gaussian', ' Basis set data is not on the checkpoint file.'],
  ['file-not-found', 'orca', '!!!                           CANNOT OPEN FILE                   !!!\n!!!               Filename: geom.xyz                                   !!!'],
  ['file-not-found', 'orca', 'Cannot open GBW file: MOs.gbw'],
  ['file-not-found', 'qe', '     Error in routine readpp (2):\n     file ./O.pbe-n-kjpaw_psl.UPF not found'],
  ['file-not-found', 'gromacs', "File 'topol.top' does not exist or is not accessible."],
  ['file-not-found', 'shell', "FileNotFoundError: [Errno 2] No such file or directory: 'mol.xyz'"],
  ['file-not-found', 'shell', "cp: cannot stat 'water.xyz': No such file or directory"],
  ['bad-characters', 'orca', 'ERROR: non-ASCII character(s) found in words on line 3:\ndef2–TZVP'],
  ['bad-characters', 'slurm', 'sbatch: error: Batch script contains DOS line breaks (\\r\\n)'],
  ['bad-characters', '', "SyntaxError: invalid character '，' (U+FF0C)"],
  ['bad-characters', '', 'SyntaxError: invalid non-printable character U+00A0'],
  ['gpu-memory', '', 'torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 1.17 GiB. GPU 0 has a total capacity of 23.69 GiB of which 512.00 MiB is free.'],
  ['gpu-missing', '', 'AssertionError: Torch not compiled with CUDA enabled'],
  ['gpu-missing', '', 'RuntimeError: No CUDA GPUs are available'],
  ['gpu-missing', 'openmm', 'openmm.OpenMMException: There is no registered Platform called "CUDA"'],
  ['gpu-missing', 'openmm', 'openmm.OpenMMException: No compatible CUDA device is available'],
  ['mlp-element', 'mace', '  File "/envs/mace/lib/python3.12/site-packages/mace/tools/utils.py", line 108, in z_to_index\n    return self.zs.index(atomic_number)\nValueError: 93 is not in list'],
  ['mlp-element', 'mace', '  File "/envs/mace/lib/python3.15/site-packages/mace/tools/utils.py", line 108, in z_to_index\n    return self.zs.index(atomic_number)\nValueError: list.index(x): x not in list'],
  ['mlp-charge-spin', 'fairchem', "WARNING:root:task_name='omol' detected, but charge is not set in atoms.info. Defaulting to charge=0."],
  ['mlp-charge-spin', 'fairchem', "WARNING:root:task_name='omol' detected, but spin multiplicity is not set in atoms.info. Defaulting to spin=1."],
  ['mlp-charge-spin', 'fairchem', 'ValueError: Invalid value for charge: 250. Charge must be within the range -100 to 100.'],
  ['mlp-charge-spin', 'fairchem', 'ValueError: Invalid value for spin: -1. Spin must be within the range 0 to 100.'],
  ['mlp-versions', '', 'mace-torch 0.3.14 requires e3nn==0.4.4, but you have e3nn 0.5.6 which is incompatible.'],
  ['mlp-versions', '', '_pickle.UnpicklingError: Weights only load failed. This file can still be loaded'],
  ['mlp-gated', 'fairchem', 'Cannot access gated repo for url https://huggingface.co/facebook/UMA/resolve/main/checkpoints/uma-s-1p2p1.pt.'],
  ['mlp-gated', 'fairchem', 'huggingface_hub.errors.GatedRepoError: 401 Client Error.'],
  ['generic-crash', 'orca', 'ORCA finished by error termination in MDCI'],
  ['generic-crash', 'orca', '  .... aborting the run'],
  ['generic-crash', 'gaussian', ' Error termination request processed by link 9999.'],
  ['generic-crash', 'xtb', 'abnormal termination of xtb'],
  ['generic-crash', 'xtb', '[ERROR] Program stopped due to fatal error\n-1- xtb_readin: something new'],
  ['generic-crash', 'qchem', ' Q-Chem fatal error occurred in module libmdc/new.C, line 1:'],
  ['generic-crash', 'psi4', '*** Psi4 encountered an error. Buy a developer more coffee!'],
  ['generic-crash', 'qe', '     Error in routine  something_new (1):\n      not in this list'],
  ['generic-crash', 'cp2k', ' * [ABORT]                                                                     *'],
  ['generic-crash', 'gromacs', 'Source file: src/gromacs/fileio/new.cpp (line 1)\n\nFatal error:\nSomething that is not listed here'],
  ['generic-crash', 'lammps', 'LAMMPS (29 Aug 2024)\nERROR: Something that is not listed here (../new.cpp:1)'],
  ['generic-crash', '', 'Traceback (most recent call last):\n  File "run.py", line 3, in <module>'],
];

test('every rule recognises a realistic excerpt, and nothing else jumps in front of it', () => {
  const fired = new Set();
  for (const [id, prog, text] of SAY) {
    // 前后垫几行普通的话：行号要对，正则不能靠一段的开头结尾
    const r = C.diagnose(`some harmless line\nanother one\n${text}\nand one more\n`);
    const h = r.found.find((x) => x.id === id);
    assert.ok(h, `${id} (${prog}) was not recognised in: ${text}`);
    assert.equal(r.found[0].id, id, `${r.found[0].id} came before ${id} in: ${text}`);
    if (prog) assert.equal(h.program, prog, `${id}: program`);
    const at = h.marks.at(-1).line, line = `some harmless line\nanother one\n${text}`.split('\n')[at - 1];
    assert.ok(line && line.trim().startsWith(h.marks.at(-1).text.split('\n')[0].trim().slice(0, 40)), `${id}: line ${at}`);
    for (const e of D.ENTRIES) (e.patterns || []).forEach((rule, i) => { if (text.includes(rule[2]) && rule[3].test(text.split('\n').find((l) => l.includes(rule[2])) + (rule[4]?.span ? text.slice(text.indexOf(rule[2]) + rule[2].length) : ''))) fired.add(`${e.id}/${i}`); });
  }
  const silent = D.ENTRIES.flatMap((e) => (e.patterns || []).map((r, i) => [`${e.id}/${i}`, r[2]])).filter(([key]) => !fired.has(key));
  assert.deepEqual(silent, [], 'these rules have no excerpt in this test');
});

test('rules are built the fast way: a literal to look for first, no global flags', () => {
  for (const e of D.ENTRIES) for (const [p, level, lit, re, o = {}] of e.patterns || []) {
    assert.ok(p === '' || D.PROGRAMS[p], `${e.id}: ${p}`);
    assert.ok([1, 2, 3].includes(level) && lit.length >= 5 && !lit.includes('\n') && re instanceof RegExp && !re.global && !re.sticky, `${e.id}: ${lit}`);
    for (const x of Object.keys(o)) assert.ok(['ok', 'unless', 'need', 'span', 'more'].includes(x), `${e.id}: option ${x}`);
  }
});

const ORCA = '                                 * O   R   C   A *\n                         Program Version 6.1.0\n';
test('the root cause comes before its consequences, the last fatal error before older ones', () => {
  // SCF 不收敛 → 作业空转到超时
  const slow = C.diagnose(`${ORCA}SCF NOT CONVERGED AFTER 500 CYCLES\nslurmstepd: error: *** JOB 7 ON n1 CANCELLED AT 2026-12-20T03:21:11 DUE TO TIME LIMIT ***\n`);
  assert.deepEqual(slow.found.map((h) => h.id), ['scf-not-converged', 'time-limit']);
  assert.deepEqual(slow.found[1].because, ['scf-not-converged']);
  assert.equal(slow.program, 'orca'); assert.equal(slow.version, '6.1.0'); assert.equal(slow.host, 'slurm');
  // 内存不够 → mpirun 报段错误
  assert.deepEqual(ids('[file orca_tools/qcmem.cpp, line 949]:  OUT OF MEMORY ERROR!\nmpirun noticed that process rank 0 exited on signal 11 (Segmentation fault).\nORCA finished by error termination in SCF\n'), ['memory-program', 'segfault']);
  // 原子重叠（只是警告）→ SCF 不收敛（致命）：先报致命的，再指回起因
  const vasp = C.diagnose('|      The distance between some ions is very small    |\n Error EDDDAV: Call to ZHEGV failed. Returncode =   7\n');
  assert.deepEqual(vasp.found.map((h) => h.id), ['atoms-too-close', 'vasp-diagonalisation']);
  // 两个互不相干的致命错误：后面的在前
  assert.deepEqual(ids("ModuleNotFoundError: No module named 'x'\nsome lines\nCUDA out of memory. Tried to allocate 2 GiB\n"), ['gpu-memory', 'command-not-found']);
  // 笼统的“出错退出”只在没有更具体的线索时出现
  assert.deepEqual(ids(' End of file in ZSymb.\n Error termination via Lnk1e in /g16/l101.exe at now.\n'), ['input-structure']);
  assert.deepEqual(ids(' Error termination via Lnk1e in /g16/l101.exe at now.\n'), ['generic-crash']);
});

test('trouble that sorted itself out is not blamed', () => {
  const xqc = C.diagnose(' >>>>>>>>>> Convergence criterion not met.\n SCF Done:  E(RB3LYP) =  -75.7  A.U. after 33 cycles\n Quadratic Convergence SCF Method.\n SCF Done:  E(RB3LYP) =  -75.8  a.u. after 9 cycles\n Normal termination of Gaussian 16 at now.\n');
  assert.equal(xqc.status, 'notes'); assert.equal(xqc.found[0].recovered, true); assert.equal(xqc.found[0].level, 1);
  const cp2k = C.diagnose('  *** SCF run NOT converged ***\n  *** SCF run converged in    12 steps ***\n');
  assert.equal(cp2k.found[0].recovered, true);
  // 输入里抄的报错原文（ORCA 每行前面有行号，Q-Chem 印在 User input: 下面）不算
  assert.equal(C.diagnose(`${ORCA}|  4> # ORCA error: "SCF NOT CONVERGED AFTER 125 CYCLES"\n                             ****ORCA TERMINATED NORMALLY****\n`).status, 'clean');
  assert.equal(C.diagnose('Welcome to Q-Chem\nUser input:\n--------------------\n$comment\nSCF failed to converge\n$end\n--------------------\n        *  Thank you very much for using Q-Chem.  Have a nice day.  *\n').status, 'clean');
  // 脚本里无害的一句
  assert.equal(C.diagnose("rm: cannot remove 'WAVECAR': No such file or directory\n").status, 'unknown');
});

test('quotes from the output: one per place, not one per process', () => {
  // ORCA 的每个进程各印一遍
  const many = C.diagnose(`${ORCA}${Array.from({ length: 16 }, (_, i) => `[file orca_leanscf/x.cpp, line 306, Process ${i}]: Error (ORCA_LEANSCF): unfortunately, the SCF has not converged`).join('\n')}\n`).found[0];
  assert.equal(many.count, 16); assert.equal(many.marks.length, 1); assert.equal(many.marks[0].line, 3);
  // 隔得远的：第一处和最后一处都留着
  const far = C.diagnose(`Step 1, time 0.002 (ps)  LINCS WARNING\n${'x\n'.repeat(500)}Step 9, time 0.018 (ps)  LINCS WARNING\n`).found[0];
  assert.deepEqual(far.marks.map((m) => m.line), [1, 502]);
  // 共同的缩进去掉，行与行的错位留着
  assert.equal(C.diagnose(" QPErr --- A syntax error was detected in the input line.\n #p B3LPY/6-31G(d)\n        '\n").found[0].marks[0].text, "QPErr --- A syntax error was detected in the input line.\n#p B3LPY/6-31G(d)\n       '");
});

test('one line made for this output: numbers and names taken from it', () => {
  const note = (t, id) => C.diagnose(t).found.find((h) => h.id === id).note;
  assert.match(note('multiplicity (2) is even and number of electrons (10) is even -> impossible', 'spin-parity')[1], /10 electrons, an even number, so the multiplicity must be odd.*You wrote 2/);
  assert.match(note(' The combination of multiplicity 1 and    11 electrons is impossible.', 'spin-parity')[0], /11 个电子，是奇数.*你写的是 1/);
  assert.match(note(' QPErr --- A syntax error was detected in the input line.\n #p B3LPY/6-31G(d) Opt FEQ\n', 'input-keyword')[1], /B3LPY for B3LYP; FEQ for FREQ/);
  assert.match(note('   UNRECOGNIZED OR DUPLICATED KEYWORD(S) IN SIMPLE INPUT LINE\n        TIGHTSFC\n', 'input-keyword')[1], /TIGHTSFC for TIGHTSCF/);
  assert.match(note('Please increase MaxCore - by at least (  923.8 MB)', 'memory-program')[1], /at least 924 MB/);
  assert.match(note(' Out-of-memory error in routine X\n Use %mem=23MW to provide the minimum', 'memory-program')[1], /%Mem=23MW \(about 193 MB\)/);
  assert.match(note('** There are no main   basis functions on atom number   2 (Pb) **', 'basis-missing')[1], /Pb, atom 3/);
  assert.match(note('** There are no CABS   basis functions on atom number   2 (Br) **', 'aux-basis')[1], /CABS basis functions is Br, atom 3/);
  assert.match(note('=>> PBS: job killed: walltime 86437 exceeded limit 86400', 'time-limit')[1], /24\.0 hours/);
  assert.match(note('in z_to_index\nValueError: np.int64(93) is not in list', 'mlp-element')[1], /atomic number 93/);
  assert.equal(note('in z_to_index\nValueError: list.index(x): x not in list', 'mlp-element'), null);
  assert.equal(C.meant('B3LYP'), ''); assert.equal(C.meant('DEF2-TZVPP'), ''); assert.equal(C.meant('QWERTYUIOP'), ''); assert.equal(C.meant('OPTT'), 'OPT');
});

test('how the SCF was moving when it gave up', () => {
  const run = (n, f) => { const r = C.diagnose(`${ORCA}${Array.from({ length: n }, (_, i) => `  ${String(i + 1).padStart(3)}    ${f(i).toFixed(12)}     -1.0e-03  0.0121  0.0532`).join('\n')}\nSCF NOT CONVERGED AFTER ${n} CYCLES\n`); return [r.scf.shape, r.found[0].see]; };
  assert.deepEqual(run(30, (i) => -76.4 + (i % 2 ? 0.03 : -0.03)), ['oscillate', 'scf-oscillates']);
  assert.deepEqual(run(30, (i) => -76.4 - 0.1 * Math.exp(-i)), ['near', 'scf-trapped']);
  assert.deepEqual(run(30, (i) => -76.4 - 0.01 * i), ['slow', '']);
  assert.deepEqual(run(4, (i) => -76.4 - 0.01 * i), ['few', '']);
  // 程序自己说了几轮，就用它的数；没说，就说看得到几轮
  assert.match(C.diagnose(`${ORCA}${Array.from({ length: 5 }, (_, i) => `    ${i + 1}    -2094.${i}30995089120     -1.60e+00  6.98e-03  7.66e-02`).join('\n')}\nSCF NOT CONVERGED AFTER   4 CYCLES\n`).found[0].note[1], /stopped after 4 rounds/);
  assert.match(C.diagnose(`${ORCA}    1    -2094.930995089120     -1.60e+00  6.98e-03  7.66e-02\nThis wavefunction IS NOT CONVERGED!\n`).found[0].note[1], /Only 1 SCF round is visible/);
  const vasp = C.diagnose(`${Array.from({ length: 60 }, (_, i) => `DAV: ${String(i + 1).padStart(3)}    ${(i % 2 ? '-0.116590109001E+03' : '-0.112590109001E+03')}    0.40000E+01   -0.10040E-03 24920   0.376E-01`).join('\n')}\n|     The electronic self-consistency was not achieved in the given           |\n`);
  assert.equal(vasp.scf.shape, 'oscillate'); assert.equal(vasp.scf.unit, 'eV'); assert.match(vasp.found[0].note[1], /about 4\.00 eV/);
});

test('signs without a message: imaginary modes, spin contamination, a nearly dependent basis', () => {
  const g = (route, ...f) => ` Entering Gaussian System, Link 0=g16\n # ${route}\n Harmonic frequencies (cm**-1), IR intensities (KM/Mole)\n Frequencies --  ${f.map((x) => x.toFixed(4)).join('  ')}\n Normal termination of Gaussian 16 at now.\n`;
  const one = (t) => { const r = C.diagnose(t); return r.found.map((h) => `${h.id}:${h.level}`).join(' '); };
  assert.equal(one(g('B3LYP/6-31G(d) Opt Freq', 12, 98, 340)), '');
  assert.equal(one(g('B3LYP/6-31G(d) Opt Freq', -31.2, 98, 340)), 'imaginary-small:1');
  assert.equal(one(g('B3LYP/6-31G(d) Opt Freq', -412, 98, 340)), 'imaginary-large:1');
  assert.equal(one(g('B3LYP/6-31G(d) Opt=(TS,CalcFC,NoEigenTest) Freq', -412, 98, 340)), '');
  assert.equal(one(g('B3LYP/6-31G(d) Opt=(TS,CalcFC,NoEigenTest) Freq', -412, -55, 340)), 'ts-many-imaginary:2');
  assert.equal(one(g('B3LYP/6-31G(d) Opt=QST2 Freq', 12, 98, 340)), 'ts-no-imaginary:2');
  const orca = (key, ...f) => `${ORCA}|  1> ! B3LYP def2-SVP ${key} Freq\nVIBRATIONAL FREQUENCIES\n-----------------------\n${[0, 0, 0, 0, 0, 0, ...f].map((x, i) => `${String(i).padStart(4)}:  ${x.toFixed(2).padStart(10)} cm**-1${x < 0 ? ' ***imaginary mode***' : ''}`).join('\n')}\n                             ****ORCA TERMINATED NORMALLY****\n`;
  assert.equal(one(orca('Opt', 45, 98)), ''); assert.equal(one(orca('Opt', -45.3, 98)), 'imaginary-small:1');
  assert.equal(one(orca('OptTS', -1200, 98)), ''); assert.equal(one(orca('OptTS', 45, 98)), 'ts-no-imaginary:2');
  // 只贴了那一行也认得
  assert.equal(one('ORCA_ANFREQ\nFINAL SINGLE POINT ENERGY  -1.0\n   6:     -45.33 cm**-1 ***imaginary mode***\n'), 'imaginary-small:1');
  assert.equal(one(`${ORCA}Expectation value of <S**2>     :     1.043215\nIdeal value S*(S+1) for S=0.5   :     0.750000\n                             ****ORCA TERMINATED NORMALLY****\n`), 'spin-contamination:1');
  assert.equal(one(`${ORCA}Expectation value of <S**2>     :     0.753215\nIdeal value S*(S+1) for S=0.5   :     0.750000\n                             ****ORCA TERMINATED NORMALLY****\n`), '');
  assert.equal(one(`${ORCA}Smallest eigenvalue                        ... 4.032e-08\nNumber of eigenvalues below threshold      ... 0\n                             ****ORCA TERMINATED NORMALLY****\n`), 'linear-dependence:1');
  assert.equal(one(`${ORCA}Smallest eigenvalue                        ... 2.216e-05\nNumber of eigenvalues below threshold      ... 0\n                             ****ORCA TERMINATED NORMALLY****\n`), '');
});

test('it says so honestly when nothing is recognised', () => {
  assert.equal(C.diagnose('').status, 'empty'); assert.equal(C.diagnose(null).status, 'empty'); assert.equal(C.diagnose(' \n\t ').status, 'empty');
  const r = C.diagnose('my job did something strange today\nplease help\n');
  assert.deepEqual([r.status, r.program, r.found], ['unknown', '', []]);
  assert.equal(C.diagnose(`${ORCA}nothing wrong here\n                             ****ORCA TERMINATED NORMALLY****\n`).status, 'clean');
  assert.equal(C.diagnose(`${ORCA}and then it just stops\n`).status, 'cut');
  assert.equal(C.diagnose(' SCF Done:  E(RB3LYP) =  -76.4  A.U. after 9 cycles\n').status, 'unknown', 'a fragment without a beginning is not “cut off”');
  // 聊天、文章里提到这些词不算报错
  assert.deepEqual(ids('My advisor says the SCF did not converge and I should increase the memory. Is LINCS a constraint algorithm?'), []);
  // Windows 换行、终端颜色代码
  const esc = String.fromCharCode(27);
  assert.equal(C.diagnose(`line one\r\n${esc}[31mERROR${esc}[0m\r\nSCF NOT CONVERGED AFTER 125 CYCLES\r\n`).found[0].line, 3);
});

// ── 仓库里真实的输出 ──────────────────────────────────────────────────────
// 真的失败过的：文件 → 该认出的条目。虚频是真的，但只该提一句（1 级）。其余的都不许报出 2 级以上的问题。
const FAILED = { 'cp2k-input-abort.out': 'input-keyword', 'cp2k-opt-fail.out': 'opt-step-limit', 'cp2k-scf-fail.out': 'scf-not-converged', 'nwchem-input-error.out': 'input-keyword', 'nwchem-opt-fail.out': 'opt-step-limit', 'nwchem-scf-fail.out': 'scf-not-converged', 'nwchem-water-two-opt.out': 'opt-step-limit' };
const NOTED = { 'qchem-dvb-raman.out': 'imaginary-large', 'gaussian-hcn-triplet.out': 'imaginary-large' };
const PROGRAM = { cp2k: 'cp2k', nwchem: 'nwchem', nwchem7: 'nwchem', nwchem73: 'nwchem', qchem: 'qchem', qchem6: 'qchem', xtb: 'xtb', psi4: 'psi4', orca5: 'orca', gaussian: 'gaussian', gaussian16: 'gaussian' };
test('real outputs: the failed ones are recognised, the good ones raise no false alarm', () => {
  let n = 0;
  for (const dir of ['code-fixtures', 'thermo-fixtures']) for (const f of readdirSync(tools + dir)) {
    if (f.startsWith('._') || !/\.(?:out|log)$/.test(f)) continue;
    const r = C.diagnose(readFileSync(`${tools}${dir}/${f}`, 'latin1')), bad = r.found.filter((h) => h.level >= 2).map((h) => h.id);
    n++;
    assert.deepEqual(bad, FAILED[f] ? [FAILED[f]] : [], f);
    assert.deepEqual(r.found.filter((h) => h.level < 2).map((h) => h.id), NOTED[f] ? [NOTED[f]] : [], f);
    const want = PROGRAM[f.replace(/^ir-/, '').split('-')[0]];
    if (want) assert.equal(r.program, want, f);
  }
  assert.ok(n >= 45, `only ${n} outputs`);
});

test('several megabytes in about a second, and no line can make it hang', () => {
  const time = (name, t, most) => { const a = performance.now(); const r = C.diagnose(t); const ms = performance.now() - a; assert.ok(ms < most, `${name}: ${ms.toFixed(0)} ms for ${(t.length / 1e6).toFixed(1)} MB`); return r; };
  const real = readFileSync(`${tools}code-fixtures/nwchem7-dvb-gopt.out`, 'latin1');
  C.diagnose(real);
  time('a long real output', real.repeat(Math.ceil(5e6 / real.length)), 4000);
  const lincs = time('LINCS warnings', 'Step 1, time 0.002 (ps)  LINCS WARNING\nrelative constraint deviation after LINCS:\nrms 1.0, max 2.0\n'.repeat(45000), 4000);
  assert.equal(lincs.found[0].count, 45000); assert.equal(lincs.found[0].line, 44999 * 3 + 1, 'the last warning, not an early one'); assert.ok(lincs.found[0].marks.length <= 3);
  // 每条规则的字面串在同一行里重复到 2 MB：正则只跑一次，也不会回溯失控
  for (const e of D.ENTRIES) for (const rule of e.patterns || []) time(`${e.id}: ${rule[2]}`, `${rule[2]} `.repeat(Math.ceil(2e5 / rule[2].length)), 1000);
  for (const [name, t] of [['letters', 'a'.repeat(5e6)], ['blanks', ' '.repeat(5e6)], ['digits', '1 '.repeat(2.5e6)], ['minus signs', '-'.repeat(5e6)], ['requires', 'requires , but you have '.repeat(2e5)], ['brackets', `Atoms ${'[ '.repeat(2e6)} have the same coordinates`], ['short lines', 'x\n'.repeat(2.5e6)]]) time(name, t, 5000);
});

// ── 搜索和摆放 ────────────────────────────────────────────────────────────
test('one sentence finds the entry, in either language', () => {
  const first = { 'ORCA 优化不收敛怎么排查？': 'opt-step-limit', '优化不收敛': 'opt-step-limit', 'optimisation does not converge': 'opt-step-limit', 'SCF 不收敛': 'scf-not-converged', 'SCF not converging': 'scf-not-converged', 'SCF 震荡': 'scf-oscillates', 'scf energy oscillates': 'scf-oscillates',
    '小虚频去不掉': 'imaginary-small', 'small imaginary frequency': 'imaginary-small', '过渡态有两个虚频': 'ts-many-imaginary', 'transition state has no imaginary frequency': 'ts-no-imaginary', '自旋污染': 'spin-contamination', 'spin contamination': 'spin-contamination', 'BSSE': 'bsse', '基组重叠误差': 'bsse', 'counterpoise': 'bsse',
    '带隙太小': 'gap-off', 'band gap too small': 'gap-off', '电荷转移激发态': 'tddft-charge-transfer', '色散校正': 'dispersion-missing', 'D3 dispersion': 'dispersion-missing', '模拟炸了': 'md-blows-up', 'simulation blows up': 'md-blows-up', '能量漂移': 'md-energy-drift', 'energy drift': 'md-energy-drift', '声子虚频': 'phonon-imaginary', 'phonon imaginary modes': 'phonon-imaginary',
    '显存不够': 'gpu-memory', 'CUDA out of memory': 'gpu-memory', '内存不够': 'memory-program', '作业超时': 'time-limit', 'time limit': 'time-limit', '算得太慢': 'too-slow', 'too slow': 'too-slow', '两个程序结果不一样': 'programs-differ', 'segmentation fault': 'segfault', '线性相关': 'linear-dependence', 'linear dependence diffuse': 'linear-dependence', '多重度写错': 'wrong-charge', 'command not found': 'command-not-found' };
  for (const [q, id] of Object.entries(first)) { const got = C.search(q).map((x) => x.id); assert.equal(got[0], id, `“${q}” gave ${got.slice(0, 4).join(', ')}`); }
  for (const q of ['', '   ', '？', 'zzzzqqqq', '怎么办']) assert.deepEqual(C.search(q), [], `“${q}”`);
  // 每一条都能用自己的标题找到
  for (const e of D.ENTRIES) for (const k of [0, 1]) assert.ok(C.search(e.title[k]).slice(0, 3).some((x) => x.id === e.id), `${e.id} is not found by its own title “${e.title[k]}”`);
});

test('steps for one program, and the program whose lines come first', () => {
  const e = by.get('opt-step-limit'), list = C.programsOf(e);
  assert.ok(list.includes('orca') && list.includes('vasp') && !list.includes('*'));
  for (const p of list) assert.ok(C.stepsFor(e, p).some((s) => s.code), p);
  assert.ok(C.stepsFor(e, 'vasp').every((s) => !/COPT|Calc_Hess/.test(s.code)));
  assert.equal(C.programsOf(by.get('ts-many-imaginary')).at(-1), '*');
  // 队列停掉的 ORCA 作业：给 ORCA 的续算写法；没有 ORCA 写法的，还是队列的
  const t = by.get('time-limit');
  assert.equal(C.bestProgram(t, { program: 'slurm' }, 'orca'), 'orca'); assert.equal(C.bestProgram(t, { program: 'slurm' }, ''), 'slurm');
  assert.equal(C.bestProgram(by.get('memory-killed'), { program: 'slurm' }, 'orca'), 'slurm'); assert.equal(C.bestProgram(e, { program: 'qe' }, 'xtb'), 'qe'); assert.equal(C.bestProgram(e, null, ''), '');
  // 每个有标签的程序，每一条至少有一步带着它的写法或只给它的话
  for (const x of D.ENTRIES) for (const p of C.programsOf(x)) { const s = C.stepsFor(x, p); assert.ok(s.length >= 1 && (p === '*' || s.some((y) => y.code)), `${x.id}: nothing for ${p}`); }
  assert.equal(C.mention('see [[time-limit]] now', 1, (id, title) => `<${id}|${title}>`), `see <time-limit|${t.title[1]}> now`);
  assert.equal(C.mention('see [[nothing-here]]', 1, () => 'x'), 'see ');
});

test('the question template is filled in from the diagnosis', () => {
  const r = C.diagnose(`${ORCA}SCF NOT CONVERGED AFTER 125 CYCLES\n`);
  const en = C.askText(r, true), zh = C.askText(r, false);
  assert.match(en, /Program and version: ORCA 6\.1\.0/); assert.match(en, /SCF NOT CONVERGED AFTER 125 CYCLES/); assert.doesNotMatch(en, HAN);
  assert.match(zh, /程序和版本: ORCA 6\.1\.0/); assert.match(zh, /电荷、多重度/);
  assert.match(C.askText(null, true), /Program and version: \n/);
});

// ── 页面 ──────────────────────────────────────────────────────────────────
test('the page is wired up like the others and keeps the text to itself', () => {
  const html = read('clinic/index.html'), boot = (s) => /<script>try\{var d=[\s\S]*?<\/script>/.exec(s)?.[0];
  assert.ok(boot(html) && boot(html) === boot(read('start/index.html')), 'the theme / zoom / language line must be the shared one (its hash is in the desktop CSP)');
  for (const m of html.matchAll(/(?:src|href)="([^"#]+)"/g)) if (!/^https?:/.test(m[1])) assert.ok(existsSync(`${root}clinic/${m[1]}`), m[1]);
  assert.match(html, /<body data-section="clinic" class="js-render">/); assert.match(html, /<div id="clinic" translate="no">/);
  assert.equal((html.match(/<script(?![^>]*\ssrc=)/g) || []).length, 1, 'only the shared line is inline');
  const js = ['clinic.js', 'clinic-core.js', 'clinic-data.js', 'clinic-badge.js'].map((f) => read(`clinic/${f}`)).join('\n');
  assert.doesNotMatch(js, /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|indexedDB/, 'the pasted text must not leave the page');
  // 首页和菜单的搜索框把一大段文字交过来：诊所只读一次，马上删，自己不往里写
  assert.deepEqual([...js.matchAll(/sessionStorage\.(\w+)\('([\w-]+)'/g)].map((m) => `${m[1]} ${m[2]}`), ['getItem molastria-clinic-paste', 'removeItem molastria-clinic-paste'], 'the pasted text must not be stored');
  assert.deepEqual([...new Set([...js.matchAll(/molastria-[a-z-]+/g)].map((m) => m[0]))], ['molastria-clinic', 'molastria-clinic-paste']);
  for (const m of read('clinic/clinic.js').matchAll(/target="_blank"[^>]*/g)) assert.match(m[0], /rel="noopener noreferrer"/);
  assert.match(read('clinic/clinic-badge.js'), /clinic-data\.js[\s\S]*clinic-core\.js/);
});
