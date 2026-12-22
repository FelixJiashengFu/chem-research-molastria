/* 计算工作台 · 波函数和实空间函数的纯函数：
   - 读 Molden（[Atoms] [GTO] [MO]，球谐 / 笛卡尔的 d f g，[5D] [7F] [9G] 等标记），在格点上算分子轨道和电子密度；
   - 读写 Gaussian cube；
   - 原子密度叠加（promolecule，表在 wb-promol.js）：Hirshfeld 面的权重函数和 d_norm、指纹图的 (d_i, d_e) 点、
     IGM 的 δg^inter、IRI，以及给它们着色的 sign(λ₂)ρ；
   - 用点电荷近似的静电势（没有 cube 时给静电势着色用，页面上标明是近似）；读 Mulliken / Hirshfeld / CHELPG 电荷。
   没有 DOM，可以在 Web Worker 里跑（wb-worker.js）。浏览器里是 self.MolAstriaWBWfn，node 里是 module.exports。
   Molden 读法用 PySCF 写的文件逐点核对（tools/workbench/fixtures.py → tools/workbench-test.mjs）。 */
(function (root) {
  'use strict';

  const BOHR = 0.529177210903; // Å
  const SYMBOLS = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr '
    + 'Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu '
    + 'Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn').split(' ');
  const LVAL = { s: 0, p: 1, d: 2, f: 3, g: 4 };
  const dfact = (n) => { let r = 1; for (let k = n; k > 1; k -= 2) r *= k; return r; }; // (−1)!! = 1
  const gammaHalf = (l) => { let g = Math.sqrt(Math.PI) / 2; for (let k = 1; k <= l; k++) g *= k + 0.5; return g; }; // Γ(l + 3/2)

  // 笛卡尔分量的顺序（Molden 约定）
  const CART = {
    0: [[0, 0, 0]],
    1: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    2: [[2, 0, 0], [0, 2, 0], [0, 0, 2], [1, 1, 0], [1, 0, 1], [0, 1, 1]],
    3: [[3, 0, 0], [0, 3, 0], [0, 0, 3], [1, 2, 0], [2, 1, 0], [2, 0, 1], [1, 0, 2], [0, 1, 2], [0, 2, 1], [1, 1, 1]],
    4: [[4, 0, 0], [0, 4, 0], [0, 0, 4], [3, 1, 0], [3, 0, 1], [1, 3, 0], [0, 3, 1], [1, 0, 3], [0, 1, 3], [2, 2, 0], [2, 0, 2], [0, 2, 2], [2, 1, 1], [1, 2, 1], [1, 1, 2]],
  };
  // 实球谐函数 r^l·Y_lm（∫Y² dΩ = 1），按 Molden 的顺序 m = 0, +1, −1, +2, −2, …
  const SQ = Math.sqrt, PI = Math.PI;
  const C0 = 1 / (2 * SQ(PI));
  const C1 = SQ(3 / (4 * PI));
  const C20 = 0.25 * SQ(5 / PI), C21 = 0.5 * SQ(15 / PI), C23 = 0.25 * SQ(15 / PI);
  const C30 = 0.25 * SQ(7 / PI), C31 = 0.25 * SQ(21 / (2 * PI)), C33 = 0.25 * SQ(105 / PI), C34 = 0.5 * SQ(105 / PI), C35 = 0.25 * SQ(35 / (2 * PI));
  const C40 = (3 / 16) * SQ(1 / PI), C41 = 0.75 * SQ(5 / (2 * PI)), C43 = 0.375 * SQ(5 / PI), C44 = 0.75 * SQ(5 / PI);
  const C45 = 0.75 * SQ(35 / (2 * PI)), C47 = (3 / 16) * SQ(35 / PI), C48 = 0.75 * SQ(35 / PI);
  const SPH = {
    0: [() => C0],
    1: [(x) => C1 * x, (x, y) => C1 * y, (x, y, z) => C1 * z],
    2: [
      (x, y, z) => C20 * (2 * z * z - x * x - y * y),
      (x, y, z) => C21 * x * z,
      (x, y, z) => C21 * y * z,
      (x, y) => C23 * (x * x - y * y),
      (x, y) => C21 * x * y,
    ],
    3: [
      (x, y, z) => C30 * z * (2 * z * z - 3 * x * x - 3 * y * y),
      (x, y, z) => C31 * x * (4 * z * z - x * x - y * y),
      (x, y, z) => C31 * y * (4 * z * z - x * x - y * y),
      (x, y, z) => C33 * z * (x * x - y * y),
      (x, y, z) => C34 * x * y * z,
      (x, y) => C35 * x * (x * x - 3 * y * y),
      (x, y) => C35 * y * (3 * x * x - y * y),
    ],
    4: [
      (x, y, z) => { const r2 = x * x + y * y + z * z; return C40 * (35 * z * z * z * z - 30 * z * z * r2 + 3 * r2 * r2); },
      (x, y, z) => { const r2 = x * x + y * y + z * z; return C41 * x * z * (7 * z * z - 3 * r2); },
      (x, y, z) => { const r2 = x * x + y * y + z * z; return C41 * y * z * (7 * z * z - 3 * r2); },
      (x, y, z) => { const r2 = x * x + y * y + z * z; return C43 * (x * x - y * y) * (7 * z * z - r2); },
      (x, y, z) => { const r2 = x * x + y * y + z * z; return C44 * x * y * (7 * z * z - r2); },
      (x, y, z) => C45 * x * z * (x * x - 3 * y * y),
      (x, y, z) => C45 * y * z * (3 * x * x - y * y),
      (x, y) => C47 * (x * x * (x * x - 3 * y * y) - y * y * (3 * x * x - y * y)),
      (x, y) => C48 * x * y * (x * x - y * y),
    ],
  };

  /**
   * 读 Molden。返回 { atoms: [{ el, Z, x, y, z }]（bohr）, shells: [{ atom, l, pure, exps, coefs }], nbf, mos: [{ e, occ, spin, sym, c: Float64Array }], warnings }。
   * 笛卡尔函数按“每个分量各自归一”的约定；PySCF、Multiwfn、Molden 本身都这样写（tools/workbench-test.mjs 用 PySCF 的文件核对）。
   */
  function parseMolden(text) {
    const t = String(text || '').replace(/\r/g, '');
    if (!/\[Molden Format\]/i.test(t) && !/\[GTO\]/i.test(t)) throw new Error('molden:format');
    const sections = {};
    let cur = null;
    for (const line of t.split('\n')) {
      const m = /^\s*\[([^\]]+)\]\s*(.*)$/.exec(line);
      if (m) { cur = m[1].trim().toLowerCase(); sections[cur] = sections[cur] || { arg: m[2].trim(), lines: [] }; continue; }
      if (cur) sections[cur].lines.push(line);
    }
    const flags = Object.keys(sections);
    const pureD = flags.some((f) => f === '5d' || f === '5d7f' || f === '5d10f');
    const pureF = flags.some((f) => f === '5d' || f === '5d7f' || f === '7f');
    const pureG = flags.includes('9g');
    const warnings = [];
    // 原子
    const asec = sections.atoms;
    if (!asec) throw new Error('molden:atoms');
    const angs = /angs/i.test(asec.arg);
    const atoms = [];
    for (const l of asec.lines) {
      const f = l.trim().split(/\s+/);
      if (f.length < 6) continue;
      const Z = Number(f[2]), xyz = f.slice(3, 6).map(Number);
      if (!Number.isFinite(Z) || !xyz.every(Number.isFinite)) continue;
      const s = angs ? 1 / BOHR : 1;
      atoms.push({ el: SYMBOLS[Z - 1] || f[0], Z, x: xyz[0] * s, y: xyz[1] * s, z: xyz[2] * s });
    }
    if (!atoms.length) throw new Error('molden:atoms');
    // 基组
    const gsec = sections.gto;
    if (!gsec) throw new Error('molden:gto');
    const shells = [];
    const gl = gsec.lines;
    let atomIdx = -1;
    for (let i = 0; i < gl.length; i++) {
      const f = gl[i].trim().split(/\s+/);
      if (!f[0]) continue;
      if (/^\d+$/.test(f[0]) && (f.length === 1 || /^\d+$/.test(f[1] || ''))) { atomIdx = Number(f[0]) - 1; continue; }
      const type = f[0].toLowerCase();
      if (!/^(s|p|d|f|g|sp)$/.test(type)) continue;
      const np = Number(f[1]);
      const exps = [], c1 = [], c2 = [];
      for (let k = 0; k < np; k++) {
        const v = gl[++i].trim().replace(/[dD]/g, 'e').split(/\s+/).map(Number);
        exps.push(v[0]); c1.push(v[1]); c2.push(v[2]);
      }
      if (type === 'sp') { shells.push({ atom: atomIdx, l: 0, exps, coefs: c1 }); shells.push({ atom: atomIdx, l: 1, exps, coefs: c2 }); }
      else shells.push({ atom: atomIdx, l: LVAL[type], exps, coefs: c1 });
    }
    for (const s of shells) {
      s.pure = (s.l === 2 && pureD) || (s.l === 3 && pureF) || (s.l === 4 && pureG);
      s.n = s.l < 2 ? 2 * s.l + 1 : s.pure ? 2 * s.l + 1 : CART[s.l].length;
      normalizeShell(s);
    }
    const nbf = shells.reduce((a, s) => a + s.n, 0);
    // 轨道
    const msec = sections.mo;
    const mos = [];
    if (msec) {
      let mo = null;
      for (const l of msec.lines) {
        const s = l.trim();
        if (!s) continue;
        const kv = /^(\w+)\s*=\s*(.*)$/.exec(s);
        if (kv) {
          const k = kv[1].toLowerCase();
          if (!mo || mo.filled) { mo = { e: 0, occ: 0, spin: 'alpha', sym: '', c: new Float64Array(nbf), filled: false }; mos.push(mo); }
          if (k === 'ene') mo.e = Number(kv[2].replace(/[dD]/, 'e'));
          else if (k === 'occup') mo.occ = Number(kv[2].replace(/[dD]/, 'e'));
          else if (k === 'spin') mo.spin = /beta/i.test(kv[2]) ? 'beta' : 'alpha';
          else if (k === 'sym') mo.sym = kv[2].trim();
          continue;
        }
        const f = s.split(/\s+/);
        if (mo && f.length >= 2) { const i = Number(f[0]) - 1; if (i >= 0 && i < nbf) mo.c[i] = Number(f[1].replace(/[dD]/, 'e')); mo.filled = true; }
      }
      for (const m of mos) delete m.filled;
    }
    if (!mos.length) warnings.push('no-mo');
    return { atoms, shells, nbf, mos, warnings, pure: { d: pureD, f: pureF, g: pureG } };
  }
  /** 把收缩系数乘上原始函数的归一化因子，再让整个收缩函数归一。 */
  function normalizeShell(s) {
    const l = s.l, n = s.exps.length;
    if (s.pure || l < 2) {
      // 径向部分 r^l e^{−αr²}，乘上 ∫Y²dΩ = 1 的球谐函数
      const N = s.exps.map((a) => Math.sqrt((2 * (2 * a) ** (l + 1.5)) / gammaHalf(l)));
      let S = 0;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) S += s.coefs[i] * s.coefs[j] * N[i] * N[j] * gammaHalf(l) / (2 * (s.exps[i] + s.exps[j]) ** (l + 1.5));
      s.cn = s.coefs.map((c, i) => (c * N[i]) / Math.sqrt(S));
      s.kind = 'sph';
    } else {
      // 笛卡尔：每个分量 x^a y^b z^c 各自归一。径向部分先按 x^l 归一，分量的差别在 cartNorm 里补
      const N = s.exps.map((a) => ((2 * a) / PI) ** 0.75 * (4 * a) ** (l / 2) / Math.sqrt(dfact(2 * l - 1)));
      let S = 0;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) S += s.coefs[i] * s.coefs[j] * N[i] * N[j] * (PI ** 1.5 * dfact(2 * l - 1)) / (2 ** l * (s.exps[i] + s.exps[j]) ** (l + 1.5));
      s.cn = s.coefs.map((c, i) => (c * N[i]) / Math.sqrt(S));
      s.cartNorm = CART[l].map(([a, b, c]) => Math.sqrt(dfact(2 * l - 1) / (dfact(2 * a - 1) * dfact(2 * b - 1) * dfact(2 * c - 1))));
      s.kind = 'cart';
    }
    s.cn = Float64Array.from(s.cn);
    s.exps = Float64Array.from(s.exps);
    if (s.cartNorm) s.cartNorm = Float64Array.from(s.cartNorm);
    s.amin = Math.min(...s.exps);
  }

  /** 一点上所有基函数的值（坐标 bohr）。out 是长度 nbf 的数组；可选 active = { idx: Int32Array, n: 0 } 记录未截断的下标。 */
  function basisAt(w, x, y, z, out, active = null) {
    const shells = w.shells, atoms = w.atoms;
    const actIdx = active ? active.idx : null;
    let k = 0, na = 0;
    for (let si = 0; si < shells.length; si++) {
      const s = shells[si], A = atoms[s.atom];
      const dx = x - A.x, dy = y - A.y, dz = z - A.z, r2 = dx * dx + dy * dy + dz * dz;
      if (s.amin * r2 > 46) {
        if (actIdx) k += s.n;
        else { for (let q = 0; q < s.n; q++) out[k++] = 0; }
        continue;
      }
      const cn = s.cn, exps = s.exps;
      let R = 0;
      for (let i = 0; i < cn.length; i++) R += cn[i] * Math.exp(-exps[i] * r2);
      const k0 = k;
      if (s.kind === 'sph') {
        const l = s.l;
        if (l === 0) {
          out[k++] = R * C0;
        } else if (l === 1) {
          const rc = R * C1;
          out[k++] = rc * dx; out[k++] = rc * dy; out[k++] = rc * dz;
        } else if (l === 2) {
          const x2 = dx * dx, y2 = dy * dy, z2 = dz * dz;
          out[k++] = R * C20 * (2 * z2 - x2 - y2);
          out[k++] = R * C21 * dx * dz;
          out[k++] = R * C21 * dy * dz;
          out[k++] = R * C23 * (x2 - y2);
          out[k++] = R * C21 * dx * dy;
        } else if (l === 3) {
          const x2 = dx * dx, y2 = dy * dy, z2 = dz * dz, xy2 = x2 + y2, f4 = 4 * z2 - xy2;
          out[k++] = R * C30 * dz * (2 * z2 - 3 * xy2);
          out[k++] = R * C31 * dx * f4;
          out[k++] = R * C31 * dy * f4;
          out[k++] = R * C33 * dz * (x2 - y2);
          out[k++] = R * C34 * dx * dy * dz;
          out[k++] = R * C35 * dx * (x2 - 3 * y2);
          out[k++] = R * C35 * dy * (3 * x2 - y2);
        } else {
          const x2 = dx * dx, y2 = dy * dy, z2 = dz * dz, r2s = x2 + y2 + z2;
          const f1 = 7 * z2 - 3 * r2s, f3 = 7 * z2 - r2s;
          out[k++] = R * C40 * (35 * z2 * z2 - 30 * z2 * r2s + 3 * r2s * r2s);
          out[k++] = R * C41 * dx * dz * f1;
          out[k++] = R * C41 * dy * dz * f1;
          out[k++] = R * C43 * (x2 - y2) * f3;
          out[k++] = R * C44 * dx * dy * f3;
          out[k++] = R * C45 * dx * dz * (x2 - 3 * y2);
          out[k++] = R * C45 * dy * dz * (3 * x2 - y2);
          out[k++] = R * C47 * (x2 * (x2 - 3 * y2) - y2 * (3 * x2 - y2));
          out[k++] = R * C48 * dx * dy * (x2 - y2);
        }
      } else {
        const comps = CART[s.l], cnrm = s.cartNorm;
        const x2 = dx * dx, y2 = dy * dy, z2 = dz * dz;
        for (let q = 0; q < comps.length; q++) {
          const comp = comps[q], a = comp[0], b = comp[1], c = comp[2];
          const px = a === 0 ? 1 : a === 1 ? dx : a === 2 ? x2 : a === 3 ? x2 * dx : x2 * x2;
          const py = b === 0 ? 1 : b === 1 ? dy : b === 2 ? y2 : b === 3 ? y2 * dy : y2 * y2;
          const pz = c === 0 ? 1 : c === 1 ? dz : c === 2 ? z2 : c === 3 ? z2 * dz : z2 * z2;
          out[k++] = R * cnrm[q] * px * py * pz;
        }
      }
      if (actIdx) for (let j = k0; j < k; j++) actIdx[na++] = j;
    }
    if (active) active.n = na;
    return out;
  }
  /** 一点上的轨道值。 */
  function moAt(w, mo, x, y, z, buf, active) {
    const b = buf || w._buf || (w._buf = new Float64Array(w.nbf));
    const act = active || w._active || (w._active = { idx: new Int32Array(w.nbf), n: 0 });
    basisAt(w, x, y, z, b, act);
    const idx = act.idx, na = act.n, c = mo.c;
    let v = 0;
    for (let j = 0; j < na; j++) { const i = idx[j]; v += c[i] * b[i]; }
    return v;
  }
  /** 一点上的电子密度 Σ n_i |φ_i|²（Molden 里的占据数，α 和 β 分开写的就分开加）。 */
  function densityAt(w, x, y, z, buf, occ, active) {
    const b = buf || w._buf || (w._buf = new Float64Array(w.nbf));
    const act = active || w._active || (w._active = { idx: new Int32Array(w.nbf), n: 0 });
    const oc = occ || w._occ || (w._occ = w.mos.filter((m) => m.occ > 1e-8));
    basisAt(w, x, y, z, b, act);
    const idx = act.idx, na = act.n;
    if (na === 0) return 0;
    let rho = 0;
    for (let m = 0; m < oc.length; m++) {
      const mo = oc[m], c = mo.c;
      let v = 0;
      for (let j = 0; j < na; j++) { const i = idx[j]; v += c[i] * b[i]; }
      rho += mo.occ * v * v;
    }
    return rho;
  }
  /** 前线轨道：按自旋分开排，返回 { homo, lumo }（mos 里的下标，β 的单独给）。 */
  function frontierMos(w) {
    const pick = (spin) => {
      const list = w.mos.map((m, i) => ({ m, i })).filter((o) => o.m.spin === spin).sort((a, b) => a.m.e - b.m.e);
      const occ = list.filter((o) => o.m.occ > 0.5), vir = list.filter((o) => o.m.occ <= 0.5);
      return { homo: occ.length ? occ[occ.length - 1].i : -1, lumo: vir.length ? vir[0].i : -1 };
    };
    return { alpha: pick('alpha'), beta: w.mos.some((m) => m.spin === 'beta') ? pick('beta') : null };
  }

  // ── 格点和 cube ──────────────────────────────────────────────────────
  /** 包住一组点（bohr）的格子：外扩 margin（bohr），步长 h（bohr），总点数超过 maxPts 时自动加大步长。 */
  function gridFor(pts, { margin = 4.5, h = 0.25, maxPts = 4e5 } = {}) {
    const lo = [0, 1, 2].map((d) => Math.min(...pts.map((p) => p[d])) - margin), hi = [0, 1, 2].map((d) => Math.max(...pts.map((p) => p[d])) + margin);
    let step = h, n;
    for (;;) {
      n = lo.map((v, d) => Math.max(2, Math.ceil((hi[d] - v) / step) + 1));
      if (n[0] * n[1] * n[2] <= maxPts) break;
      step *= 1.08;
    }
    return { origin: lo, h: step, n };
  }
  /** 在格子上算一个函数 f(x, y, z)（bohr），数据按 cube 的顺序（x 最慢、z 最快）。progress(k, total)。 */
  function fillGrid(g, f, progress) {
    const [nx, ny, nz] = g.n, data = new Float32Array(nx * ny * nz);
    let k = 0;
    for (let i = 0; i < nx; i++) {
      const x = g.origin[0] + i * g.h;
      for (let j = 0; j < ny; j++) {
        const y = g.origin[1] + j * g.h;
        for (let l = 0; l < nz; l++) data[k++] = f(x, y, g.origin[2] + l * g.h);
      }
      if (progress && i % 4 === 0) progress(i, nx);
    }
    return data;
  }
  /** 写 cube 文本。atoms 是 bohr 坐标的 { Z, x, y, z }。 */
  function cubeText(g, data, atoms, title = 'MolAstria workbench', title2 = '') {
    const e = (v) => { const s = v.toExponential(5).toUpperCase().replace(/E([+-])(\d)$/, 'E$10$2'); return (v < 0 ? '' : ' ') + s; };
    const L = [title, title2 || 'cube written in the browser', `${String(atoms.length).padStart(5)} ${g.origin.map((v) => v.toFixed(6).padStart(12)).join('')}`];
    for (let d = 0; d < 3; d++) { const v = [0, 0, 0]; v[d] = g.h; L.push(`${String(g.n[d]).padStart(5)} ${v.map((x) => x.toFixed(6).padStart(12)).join('')}`); }
    for (const a of atoms) L.push(`${String(a.Z).padStart(5)} ${a.Z.toFixed(6).padStart(12)}${[a.x, a.y, a.z].map((x) => x.toFixed(6).padStart(12)).join('')}`);
    const out = [L.join('\n')];
    const nz = g.n[2];
    let line = [];
    for (let k = 0; k < data.length; k++) {
      line.push(e(data[k]));
      if (line.length === 6 || (k + 1) % nz === 0) { out.push(line.join(' ')); line = []; }
    }
    return out.join('\n') + '\n';
  }
  /** 读 cube：{ title, atoms（bohr）, origin, axes（3×3，bohr）, n, data: Float32Array, mo? }。 */
  function parseCube(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    const h = lines[2].trim().split(/\s+/).map(Number);
    let nat = h[0];
    const mo = nat < 0; nat = Math.abs(nat);
    const origin = h.slice(1, 4);
    const axes = [], n = [];
    let unit = 1;
    for (let d = 0; d < 3; d++) { const f = lines[3 + d].trim().split(/\s+/).map(Number); n.push(Math.abs(f[0])); if (f[0] < 0) unit = 1 / BOHR; axes.push(f.slice(1, 4)); }
    if (unit !== 1) { for (let d = 0; d < 3; d++) axes[d] = axes[d].map((v) => v * unit); for (let d = 0; d < 3; d++) origin[d] *= unit; }
    const atoms = [];
    for (let i = 0; i < nat; i++) { const f = lines[6 + i].trim().split(/\s+/).map(Number); atoms.push({ Z: f[0], el: SYMBOLS[f[0] - 1] || 'X', x: f[2] * unit, y: f[3] * unit, z: f[4] * unit }); }
    let k = 6 + nat + (mo ? 1 : 0);
    const total = n[0] * n[1] * n[2], data = new Float32Array(total);
    let p = 0;
    for (; k < lines.length && p < total; k++) {
      const s = lines[k].trim();
      if (!s) continue;
      for (const v of s.split(/\s+/)) if (p < total) data[p++] = Number(v);
    }
    if (p < total) throw new Error('cube:short');
    return { title: lines[0].trim(), title2: lines[1].trim(), atoms, origin, axes, n, data };
  }
  /** cube 的格点积分（体积元 = 三条轴张成的平行六面体）。 */
  function cubeIntegral(c) {
    const [a, b, cc] = c.axes;
    const vol = Math.abs(a[0] * (b[1] * cc[2] - b[2] * cc[1]) - a[1] * (b[0] * cc[2] - b[2] * cc[0]) + a[2] * (b[0] * cc[1] - b[1] * cc[0]));
    let s = 0;
    for (let i = 0; i < c.data.length; i++) s += c.data[i];
    return s * vol;
  }

  // ── 原子密度叠加（promolecule）────────────────────────────────────────
  /** Z > 36 的元素借同族第四周期的原子密度（近似，页面上会提示）。 */
  const proxyZ = (Z) => (Z <= 36 ? Z : Z <= 54 ? Z - 18 : Z <= 56 ? Z - 36 : Z <= 71 ? 21 : Z <= 86 ? Z - 50 : 36);
  /** 由 wb-promol.js 的表建每个元素的样条：返回 rho(Z, r) → [ρ, ρ′, ρ″]（r 单位 bohr）。 */
  function makePromol(T) {
    const n = T.n, n2 = n - 2, r0 = T.r0, r1 = T.r1, x0 = Math.log(r0), dx = (Math.log(r1) - x0) / (n - 1);
    const invDx = 1 / dx, dx2_6 = (dx * dx) / 6, dx_6 = dx / 6;
    const byZ = new Array(37);
    const build = (el) => {
      const a = T.atoms[el];
      const y = Float64Array.from(a.ln), M = new Float64Array(n);
      // 等距节点的自然样条：M_{i−1} + 4M_i + M_{i+1} = 6(y_{i+1} − 2y_i + y_{i−1})/dx²
      const cp = new Float64Array(n), dp = new Float64Array(n);
      const scale = 6 / (dx * dx);
      for (let i = 1; i < n - 1; i++) {
        const rhs = scale * (y[i + 1] - 2 * y[i] + y[i - 1]);
        const m = 4 - (i > 1 ? cp[i - 1] : 0);
        cp[i] = 1 / m;
        dp[i] = (rhs - (i > 1 ? dp[i - 1] : 0)) / m;
      }
      for (let i = n - 2; i >= 1; i--) M[i] = dp[i] - cp[i] * M[i + 1];
      return { y, M, k: a.k, k2: a.k * a.k, v0: Math.exp(y[0]), yn1: y[n - 1] };
    };
    const getSpline = (Z) => {
      const pz = proxyZ(Z);
      return byZ[pz] || (byZ[pz] = build(SYMBOLS[pz - 1]));
    };
    function evalAt(Z, r, out) {
      const s = getSpline(Z);
      if (r <= r0) { out[0] = s.v0; out[1] = 0; out[2] = 0; return out; }
      if (r >= r1) { const v = Math.exp(s.yn1 - s.k * (r - r1)); out[0] = v; out[1] = -s.k * v; out[2] = s.k2 * v; return out; }
      const u = (Math.log(r) - x0) * invDx;
      let i = Math.floor(u);
      if (i > n2) i = n2;
      else if (i < 0) i = 0;
      const t = u - i, A = 1 - t, B = t;
      const yi = s.y[i], yi1 = s.y[i + 1], Mi = s.M[i], Mi1 = s.M[i + 1];
      const yv = A * yi + B * yi1 + ((A * A * A - A) * Mi + (B * B * B - B) * Mi1) * dx2_6;
      const y1 = (yi1 - yi) * invDx + (-(3 * A * A - 1) * Mi + (3 * B * B - 1) * Mi1) * dx_6;
      const y2 = A * Mi + B * Mi1;
      const invR = 1 / r, yr = y1 * invR, yrr = (y2 - y1) * invR * invR;
      const v = Math.exp(yv);
      out[0] = v; out[1] = v * yr; out[2] = v * (yrr + yr * yr);
      return out;
    }
    function evalValGrad(Z, r, out) {
      const s = getSpline(Z);
      if (r <= r0) { out[0] = s.v0; out[1] = 0; return out; }
      if (r >= r1) { const v = Math.exp(s.yn1 - s.k * (r - r1)); out[0] = v; out[1] = -s.k * v; return out; }
      const u = (Math.log(r) - x0) * invDx;
      let i = Math.floor(u);
      if (i > n2) i = n2;
      else if (i < 0) i = 0;
      const t = u - i, A = 1 - t, B = t;
      const yi = s.y[i], yi1 = s.y[i + 1], Mi = s.M[i], Mi1 = s.M[i + 1];
      const yv = A * yi + B * yi1 + ((A * A * A - A) * Mi + (B * B * B - B) * Mi1) * dx2_6;
      const y1 = (yi1 - yi) * invDx + (-(3 * A * A - 1) * Mi + (3 * B * B - 1) * Mi1) * dx_6;
      const v = Math.exp(yv);
      out[0] = v; out[1] = v * (y1 / r);
      return out;
    }
    function val(Z, r) {
      const s = getSpline(Z);
      if (r <= r0) return s.v0;
      if (r >= r1) return Math.exp(s.yn1 - s.k * (r - r1));
      const u = (Math.log(r) - x0) * invDx;
      let i = Math.floor(u);
      if (i > n2) i = n2;
      else if (i < 0) i = 0;
      const t = u - i, A = 1 - t, B = t;
      const yv = A * s.y[i] + B * s.y[i + 1] + ((A * A * A - A) * s.M[i] + (B * B * B - B) * s.M[i + 1]) * dx2_6;
      return Math.exp(yv);
    }
    const tmp = new Float64Array(3);
    function rho(Z, r) {
      evalAt(Z, r, tmp);
      return [tmp[0], tmp[1], tmp[2]];
    }
    rho.evalAt = evalAt;
    rho.evalValGrad = evalValGrad;
    rho.val = val;
    return rho;
  }
  /** 3×3 对称矩阵的本征值（升序），三角函数解法。 */
  function eig3(a, b, c, d, e, f) { // [[a,d,e],[d,b,f],[e,f,c]]
    const p1 = d * d + e * e + f * f;
    if (p1 < 1e-30) {
      let l0 = a, l1 = b, l2 = c, t;
      if (l0 > l1) { t = l0; l0 = l1; l1 = t; }
      if (l1 > l2) { t = l1; l1 = l2; l2 = t; }
      if (l0 > l1) { t = l0; l0 = l1; l1 = t; }
      return [l0, l1, l2];
    }
    const q = (a + b + c) / 3;
    const aq = a - q, bq = b - q, cq = c - q;
    const p = Math.sqrt((aq * aq + bq * bq + cq * cq + 2 * p1) / 6);
    const invP = 1 / p;
    const b0 = aq * invP, b1 = bq * invP, b2 = cq * invP, b3 = d * invP, b4 = e * invP, b5 = f * invP;
    const detB = b0 * (b1 * b2 - b5 * b5) - b3 * (b3 * b2 - b5 * b4) + b4 * (b3 * b5 - b1 * b4);
    const r = detB <= -2 ? -1 : detB >= 2 ? 1 : detB * 0.5, phi = Math.acos(r) / 3;
    const l1 = q + 2 * p * Math.cos(phi), l3 = q + 2 * p * Math.cos(phi + (2 * PI) / 3);
    return [l3, 3 * q - l1 - l3, l1];
  }
  /** 3×3 对称矩阵的中间本征值 λ₂（零分配）。 */
  function eig3Mid(a, b, c, d, e, f) {
    const p1 = d * d + e * e + f * f;
    if (p1 < 1e-30) {
      if (a <= b) return b <= c ? b : (a <= c ? c : a);
      return a <= c ? a : (b <= c ? c : b);
    }
    const q = (a + b + c) / 3;
    const aq = a - q, bq = b - q, cq = c - q;
    const p = Math.sqrt((aq * aq + bq * bq + cq * cq + 2 * p1) / 6);
    const invP = 1 / p;
    const b0 = aq * invP, b1 = bq * invP, b2 = cq * invP, b3 = d * invP, b4 = e * invP, b5 = f * invP;
    const detB = b0 * (b1 * b2 - b5 * b5) - b3 * (b3 * b2 - b5 * b4) + b4 * (b3 * b5 - b1 * b4);
    const r = detB <= -2 ? -1 : detB >= 2 ? 1 : detB * 0.5, phi = Math.acos(r) / 3;
    const l1 = q + 2 * p * Math.cos(phi), l3 = q + 2 * p * Math.cos(phi + (2 * PI) / 3);
    return 3 * q - l1 - l3;
  }
  /** promolAt 的可复用工作缓冲。 */
  function promolWork(nParts = 0, needHess = true, needGrad = true) {
    const parts = nParts > 0 ? Array.from({ length: nParts }, () => ({ rho: 0, g: new Float64Array(3) })) : null;
    return { rho: 0, g: new Float64Array(3), H: new Float64Array(6), parts, tmp: new Float64Array(3), needHess, needGrad };
  }
  /**
   * 一点上的原子密度叠加：返回 { rho, g（总梯度）, H（Hessian 的 6 个分量 xx yy zz xy xz yz）, parts }。
   * groups：把原子分组（比如两个片段），parts[k] = { rho, g } 是第 k 组的贡献。atoms 用 bohr、Z。cut 是截断半径（bohr）。
   * out：可选的 promolWork 缓冲（零分配复用）。
   */
  function promolAt(rhoFn, atoms, x, y, z, groups = null, cut = 10, out = null) {
    let rho = 0;
    let g, H, parts, tmp, needHess = true, needGrad = true;
    if (out) {
      g = out.g; H = out.H; parts = groups ? out.parts : null; tmp = out.tmp;
      needHess = out.needHess !== false;
      needGrad = out.needGrad !== false || needHess;
      g[0] = 0; g[1] = 0; g[2] = 0;
      if (needHess) { H[0] = 0; H[1] = 0; H[2] = 0; H[3] = 0; H[4] = 0; H[5] = 0; }
      if (parts) {
        for (let p = 0; p < parts.length; p++) {
          const pp = parts[p];
          pp.rho = 0; pp.g[0] = 0; pp.g[1] = 0; pp.g[2] = 0;
        }
      }
    } else {
      g = [0, 0, 0]; H = [0, 0, 0, 0, 0, 0];
      parts = groups ? groups.map(() => ({ rho: 0, g: [0, 0, 0] })) : null;
      tmp = null;
    }
    const cut2 = cut * cut;
    const hasEvalAt = typeof rhoFn.evalAt === 'function';
    const hasValGrad = typeof rhoFn.evalValGrad === 'function';
    const hasVal = typeof rhoFn.val === 'function';
    let g0 = 0, g1 = 0, g2 = 0, h0 = 0, h1 = 0, h2 = 0, h3 = 0, h4 = 0, h5 = 0;
    for (let i = 0; i < atoms.length; i++) {
      const A = atoms[i];
      const dx = x - A.x, dy = y - A.y, dz = z - A.z, r2 = dx * dx + dy * dy + dz * dz;
      if (r2 > cut2) continue;
      const r = Math.sqrt(r2);
      const rSafe = r > 1e-6 ? r : 1e-6;
      if (!needGrad) {
        const v = hasVal ? rhoFn.val(A.Z, rSafe) : rhoFn(A.Z, rSafe)[0];
        rho += v;
        if (parts) { const k = groups[i]; if (k >= 0) parts[k].rho += v; }
        continue;
      }
      let v, v1, v2;
      if (needHess) {
        if (hasEvalAt && tmp) { rhoFn.evalAt(A.Z, rSafe, tmp); v = tmp[0]; v1 = tmp[1]; v2 = tmp[2]; }
        else { const rr = rhoFn(A.Z, rSafe); v = rr[0]; v1 = rr[1]; v2 = rr[2]; }
      } else {
        if (hasValGrad && tmp) { rhoFn.evalValGrad(A.Z, rSafe, tmp); v = tmp[0]; v1 = tmp[1]; }
        else { const rr = rhoFn(A.Z, rSafe); v = rr[0]; v1 = rr[1]; }
      }
      const invR = 1 / rSafe, ux = dx * invR, uy = dy * invR, uz = dz * invR;
      rho += v;
      const gx = v1 * ux, gy = v1 * uy, gz = v1 * uz;
      g0 += gx; g1 += gy; g2 += gz;
      if (needHess) {
        const t = v1 * invR, vt = v2 - t; // 切向
        h0 += v2 * ux * ux + t * (1 - ux * ux);
        h1 += v2 * uy * uy + t * (1 - uy * uy);
        h2 += v2 * uz * uz + t * (1 - uz * uz);
        h3 += vt * ux * uy;
        h4 += vt * ux * uz;
        h5 += vt * uy * uz;
      }
      if (parts) {
        const k = groups[i];
        if (k >= 0) {
          const pk = parts[k];
          pk.rho += v; pk.g[0] += gx; pk.g[1] += gy; pk.g[2] += gz;
        }
      }
    }
    g[0] = g0; g[1] = g1; g[2] = g2;
    if (needHess) { H[0] = h0; H[1] = h1; H[2] = h2; H[3] = h3; H[4] = h4; H[5] = h5; }
    if (out) { out.rho = rho; return out; }
    return { rho, g, H, parts };
  }
  const len3 = (v) => Math.hypot(v[0], v[1], v[2]);

  /**
   * IGM / IRI 的格点（原子密度叠加）。atoms：bohr + Z；frag：每个原子属于片段 0 或 1（IRI 可以不分）。
   * 返回 { grid, main（δg^inter 或 IRI）, sl2r（sign(λ₂)ρ）, scatter: [[sign(λ₂)ρ, 值]] 抽样 } 。
   * δg^inter = |abs(∇ρ_A) + abs(∇ρ_B)| − |∇ρ_A + ∇ρ_B|（abs 逐分量取，Lefebvre 等 2017）；IRI = |∇ρ| / ρ^1.1（Lu & Chen 2021）。
   */
  function nciGrid(rhoFn, atoms, frag, kind, gopts = {}, progress) {
    const pts = atoms.map((a) => [a.x, a.y, a.z]);
    const g = gridFor(pts, { margin: gopts.margin ?? 3.5, h: gopts.h ?? 0.2, maxPts: gopts.maxPts ?? 6e5 });
    const [nx, ny, nz] = g.n, N = nx * ny * nz;
    const main = new Float32Array(N), sl2r = new Float32Array(N), scatter = [];
    const every = Math.max(1, Math.floor(N / 40000));
    const isIgm = kind === 'igm';
    let nParts = 0;
    if (isIgm && frag) { for (let i = 0; i < frag.length; i++) if (frag[i] + 1 > nParts) nParts = frag[i] + 1; }
    const pws = promolWork(isIgm ? Math.max(2, nParts) : 0, true, true);
    const groups = isIgm ? frag : null;
    const ox = g.origin[0], oy = g.origin[1], oz = g.origin[2], gh = g.h;
    const H = pws.H, pg = pws.g;
    let k = 0;
    for (let i = 0; i < nx; i++) {
      const x = ox + i * gh;
      for (let j = 0; j < ny; j++) {
        const y = oy + j * gh;
        for (let l = 0; l < nz; l++, k++) {
          const z = oz + l * gh;
          promolAt(rhoFn, atoms, x, y, z, groups, 10, pws);
          const l2 = eig3Mid(H[0], H[1], H[2], H[3], H[4], H[5]);
          const rho = pws.rho;
          const s = (l2 < 0 ? -1 : 1) * rho;
          sl2r[k] = s;
          let v;
          if (isIgm) {
            const A = pws.parts[0].g, B = pws.parts[1].g;
            v = Math.hypot(Math.abs(A[0]) + Math.abs(B[0]), Math.abs(A[1]) + Math.abs(B[1]), Math.abs(A[2]) + Math.abs(B[2])) - Math.hypot(pg[0], pg[1], pg[2]);
          } else v = rho > 1e-12 ? Math.hypot(pg[0], pg[1], pg[2]) / (rho ** 1.1) : 0;
          main[k] = v;
          if (k % every === 0 && rho < 0.2 && rho > 1e-5) scatter.push([s, v]);
        }
      }
      if (progress && i % 4 === 0) progress(i, nx);
    }
    return { grid: g, main, sl2r, scatter };
  }

  // ── 密度的梯度和 Hessian（IGMH、真实密度的 sign(λ₂)ρ 用）────────────
  // 基函数 φ = P(dx, dy, dz)·R(r²)，R = Σ c·e^{−αr²}；R 和 P（球谐 SPH[0..4] 与笛卡尔 CART[0..4]）的一、二阶导数均解析计算。
  function writeBasisDeriv(k, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0, p0, px, py, pz, pxx, pyy, pzz, pxy, pxz, pyz) {
    V[k] = p0 * R;
    const g3 = 3 * k;
    G[g3] = px * R + p0 * dx * r1_2;
    G[g3 + 1] = py * R + p0 * dy * r1_2;
    G[g3 + 2] = pz * R + p0 * dz * r1_2;
    const h6 = 6 * k;
    H[h6] = pxx * R + 4 * px * dx * R1 + p0 * hx0;
    H[h6 + 1] = pyy * R + 4 * py * dy * R1 + p0 * hy0;
    H[h6 + 2] = pzz * R + 4 * pz * dz * R1 + p0 * hz0;
    H[h6 + 3] = pxy * R + 2 * (px * dy + py * dx) * R1 + p0 * hxy0;
    H[h6 + 4] = pxz * R + 2 * (px * dz + pz * dx) * R1 + p0 * hxz0;
    H[h6 + 5] = pyz * R + 2 * (py * dz + pz * dy) * R1 + p0 * hyz0;
  }
  function evalSph3Deriv(k, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0) {
    const x2 = dx * dx, y2 = dy * dy, z2 = dz * dz;
    const xy = dx * dy, xz = dx * dz, yz = dy * dz;
    const xy2 = x2 + y2, xmy = x2 - y2;
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C30 * dz * (2 * z2 - 3 * xy2), -6 * C30 * xz, -6 * C30 * yz, C30 * (6 * z2 - 3 * xy2),
      -6 * C30 * dz, -6 * C30 * dz, 12 * C30 * dz, 0, -6 * C30 * dx, -6 * C30 * dy);
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C31 * dx * (4 * z2 - xy2), C31 * (4 * z2 - 3 * x2 - y2), -2 * C31 * xy, 8 * C31 * xz,
      -6 * C31 * dx, -2 * C31 * dx, 8 * C31 * dx, -2 * C31 * dy, 8 * C31 * dz, 0);
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C31 * dy * (4 * z2 - xy2), -2 * C31 * xy, C31 * (4 * z2 - x2 - 3 * y2), 8 * C31 * yz,
      -2 * C31 * dy, -6 * C31 * dy, 8 * C31 * dy, -2 * C31 * dx, 0, 8 * C31 * dz);
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C33 * dz * xmy, 2 * C33 * xz, -2 * C33 * yz, C33 * xmy,
      2 * C33 * dz, -2 * C33 * dz, 0, 0, 2 * C33 * dx, -2 * C33 * dy);
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C34 * xy * dz, C34 * yz, C34 * xz, C34 * xy,
      0, 0, 0, C34 * dz, C34 * dy, C34 * dx);
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C35 * dx * (x2 - 3 * y2), 3 * C35 * xmy, -6 * C35 * xy, 0,
      6 * C35 * dx, -6 * C35 * dx, 0, -6 * C35 * dy, 0, 0);
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C35 * dy * (3 * x2 - y2), 6 * C35 * xy, 3 * C35 * xmy, 0,
      6 * C35 * dy, -6 * C35 * dy, 0, 6 * C35 * dx, 0, 0);
    return k;
  }
  function evalSph4Deriv(k, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0) {
    const x2 = dx * dx, y2 = dy * dy, z2 = dz * dz;
    const xy = dx * dy, xz = dx * dz, yz = dy * dz, xyz = xy * dz;
    const xy2 = x2 + y2, xmy = x2 - y2, r2s = xy2 + z2;
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C40 * (35 * z2 * z2 - 30 * z2 * r2s + 3 * r2s * r2s),
      12 * C40 * dx * (xy2 - 4 * z2), 12 * C40 * dy * (xy2 - 4 * z2), 16 * C40 * dz * (2 * z2 - 3 * xy2),
      12 * C40 * (3 * x2 + y2 - 4 * z2), 12 * C40 * (x2 + 3 * y2 - 4 * z2), 48 * C40 * (2 * z2 - xy2),
      24 * C40 * xy, -96 * C40 * xz, -96 * C40 * yz);
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C41 * xz * (7 * z2 - 3 * r2s),
      C41 * dz * (4 * z2 - 9 * x2 - 3 * y2), -6 * C41 * xyz, C41 * dx * (12 * z2 - 3 * xy2),
      -18 * C41 * xz, -6 * C41 * xz, 24 * C41 * xz,
      -6 * C41 * yz, C41 * (12 * z2 - 9 * x2 - 3 * y2), -6 * C41 * xy);
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C41 * yz * (7 * z2 - 3 * r2s),
      -6 * C41 * xyz, C41 * dz * (4 * z2 - 3 * x2 - 9 * y2), C41 * dy * (12 * z2 - 3 * xy2),
      -6 * C41 * yz, -18 * C41 * yz, 24 * C41 * yz,
      -6 * C41 * xz, -6 * C41 * xy, C41 * (12 * z2 - 3 * x2 - 9 * y2));
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C43 * xmy * (7 * z2 - r2s),
      4 * C43 * dx * (3 * z2 - x2), 4 * C43 * dy * (y2 - 3 * z2), 12 * C43 * dz * xmy,
      12 * C43 * (z2 - x2), 12 * C43 * (y2 - z2), 12 * C43 * xmy,
      0, 24 * C43 * xz, -24 * C43 * yz);
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C44 * xy * (7 * z2 - r2s),
      C44 * dy * (6 * z2 - 3 * x2 - y2), C44 * dx * (6 * z2 - x2 - 3 * y2), 12 * C44 * xyz,
      -6 * C44 * xy, -6 * C44 * xy, 12 * C44 * xy,
      C44 * (6 * z2 - 3 * xy2), 12 * C44 * yz, 12 * C44 * xz);
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C45 * xz * (x2 - 3 * y2),
      3 * C45 * dz * xmy, -6 * C45 * xyz, C45 * dx * (x2 - 3 * y2),
      6 * C45 * xz, -6 * C45 * xz, 0,
      -6 * C45 * yz, 3 * C45 * xmy, -6 * C45 * xy);
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C45 * yz * (3 * x2 - y2),
      6 * C45 * xyz, 3 * C45 * dz * xmy, C45 * dy * (3 * x2 - y2),
      6 * C45 * yz, -6 * C45 * yz, 0,
      6 * C45 * xz, 6 * C45 * xy, 3 * C45 * xmy);
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C47 * (x2 * (x2 - 3 * y2) - y2 * (3 * x2 - y2)),
      4 * C47 * dx * (x2 - 3 * y2), 4 * C47 * dy * (y2 - 3 * x2), 0,
      12 * C47 * xmy, -12 * C47 * xmy, 0,
      -24 * C47 * xy, 0, 0);
    writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
      C48 * xy * xmy,
      C48 * dy * (3 * x2 - y2), C48 * dx * (x2 - 3 * y2), 0,
      6 * C48 * xy, -6 * C48 * xy, 0,
      3 * C48 * xmy, 0, 0);
    return k;
  }
  function evalCartDeriv(s, k, ws, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0) {
    const V = ws.V, G = ws.G, H = ws.H, comps = CART[s.l], cnrm = s.cartNorm, m = s.n;
    const xp = ws.xp, yp = ws.yp, zp = ws.zp;
    xp[0] = 1; xp[1] = dx; xp[2] = dx * dx; xp[3] = xp[2] * dx; xp[4] = xp[2] * xp[2];
    yp[0] = 1; yp[1] = dy; yp[2] = dy * dy; yp[3] = yp[2] * dy; yp[4] = yp[2] * yp[2];
    zp[0] = 1; zp[1] = dz; zp[2] = dz * dz; zp[3] = zp[2] * dz; zp[4] = zp[2] * zp[2];
    for (let q = 0; q < m; q++) {
      const comp = comps[q], a = comp[0], b = comp[1], c = comp[2], nrm = cnrm[q];
      const xa = xp[a], yb = yp[b], zc = zp[c];
      const p0 = nrm * xa * yb * zc;
      const px = a > 0 ? nrm * a * xp[a - 1] * yb * zc : 0;
      const py = b > 0 ? nrm * b * xa * yp[b - 1] * zc : 0;
      const pz = c > 0 ? nrm * c * xa * yb * zp[c - 1] : 0;
      const pxx = a > 1 ? nrm * a * (a - 1) * xp[a - 2] * yb * zc : 0;
      const pyy = b > 1 ? nrm * b * (b - 1) * xa * yp[b - 2] * zc : 0;
      const pzz = c > 1 ? nrm * c * (c - 1) * xa * yb * zp[c - 2] : 0;
      const pxy = a > 0 && b > 0 ? nrm * a * b * xp[a - 1] * yp[b - 1] * zc : 0;
      const pxz = a > 0 && c > 0 ? nrm * a * c * xp[a - 1] * yb * zp[c - 1] : 0;
      const pyz = b > 0 && c > 0 ? nrm * b * c * xa * yp[b - 1] * zp[c - 1] : 0;
      writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0, p0, px, py, pz, pxx, pyy, pzz, pxy, pxz, pyz);
    }
    return k;
  }
  /** 一点上的 ρ、∇ρ 和 Hessian（xx yy zz xy xz yz）。ws：derivWork(w) 的缓冲。 */
  function derivWork(w) {
    const n = w.nbf;
    return {
      V: new Float64Array(n),
      G: new Float64Array(3 * n),
      H: new Float64Array(6 * n),
      active: new Int32Array(n),
      occ: w.mos.filter((m) => m.occ > 1e-8),
      xp: new Float64Array(5),
      yp: new Float64Array(5),
      zp: new Float64Array(5),
      out: { rho: 0, g: new Float64Array(3), H: new Float64Array(6) },
    };
  }
  function rhoDerivsAt(w, x, y, z, ws = derivWork(w), out = null) {
    const V = ws.V, G = ws.G, H = ws.H, active = ws.active;
    const shells = w.shells, atoms = w.atoms;
    let k = 0, na = 0;
    for (let si = 0; si < shells.length; si++) {
      const s = shells[si], A = atoms[s.atom];
      const dx = x - A.x, dy = y - A.y, dz = z - A.z, r2 = dx * dx + dy * dy + dz * dz;
      const m = s.n;
      if (s.amin * r2 > 46) { k += m; continue; }
      const cn = s.cn, exps = s.exps;
      let R = 0, R1 = 0, R2 = 0;
      for (let i = 0; i < cn.length; i++) {
        const a = exps[i], e = cn[i] * Math.exp(-a * r2);
        R += e; R1 -= a * e; R2 += a * a * e;
      }
      const r1_2 = 2 * R1, r2_4 = 4 * R2;
      const hx0 = dx * dx * r2_4 + r1_2, hy0 = dy * dy * r2_4 + r1_2, hz0 = dz * dz * r2_4 + r1_2;
      const hxy0 = dx * dy * r2_4, hxz0 = dx * dz * r2_4, hyz0 = dy * dz * r2_4;
      const k0 = k;
      if (s.kind === 'sph') {
        const l = s.l;
        if (l === 0) {
          V[k] = C0 * R;
          const g3 = 3 * k, cr1 = C0 * r1_2;
          G[g3] = cr1 * dx; G[g3 + 1] = cr1 * dy; G[g3 + 2] = cr1 * dz;
          const h6 = 6 * k;
          H[h6] = C0 * hx0; H[h6 + 1] = C0 * hy0; H[h6 + 2] = C0 * hz0;
          H[h6 + 3] = C0 * hxy0; H[h6 + 4] = C0 * hxz0; H[h6 + 5] = C0 * hyz0;
          k++;
        } else if (l === 1) {
          const cR = C1 * R, c2R1 = 2 * C1 * R1, c4R1 = 4 * C1 * R1;
          // px
          let p0 = C1 * dx, g3 = 3 * k, h6 = 6 * k;
          V[k] = p0 * R;
          G[g3] = cR + p0 * dx * r1_2; G[g3 + 1] = p0 * dy * r1_2; G[g3 + 2] = p0 * dz * r1_2;
          H[h6] = c4R1 * dx + p0 * hx0; H[h6 + 1] = p0 * hy0; H[h6 + 2] = p0 * hz0;
          H[h6 + 3] = c2R1 * dy + p0 * hxy0; H[h6 + 4] = c2R1 * dz + p0 * hxz0; H[h6 + 5] = p0 * hyz0;
          k++;
          // py
          p0 = C1 * dy; g3 = 3 * k; h6 = 6 * k;
          V[k] = p0 * R;
          G[g3] = p0 * dx * r1_2; G[g3 + 1] = cR + p0 * dy * r1_2; G[g3 + 2] = p0 * dz * r1_2;
          H[h6] = p0 * hx0; H[h6 + 1] = c4R1 * dy + p0 * hy0; H[h6 + 2] = p0 * hz0;
          H[h6 + 3] = c2R1 * dx + p0 * hxy0; H[h6 + 4] = p0 * hxz0; H[h6 + 5] = c2R1 * dz + p0 * hyz0;
          k++;
          // pz
          p0 = C1 * dz; g3 = 3 * k; h6 = 6 * k;
          V[k] = p0 * R;
          G[g3] = p0 * dx * r1_2; G[g3 + 1] = p0 * dy * r1_2; G[g3 + 2] = cR + p0 * dz * r1_2;
          H[h6] = p0 * hx0; H[h6 + 1] = p0 * hy0; H[h6 + 2] = c4R1 * dz + p0 * hz0;
          H[h6 + 3] = p0 * hxy0; H[h6 + 4] = c2R1 * dx + p0 * hxz0; H[h6 + 5] = c2R1 * dy + p0 * hyz0;
          k++;
        } else if (l === 2) {
          const x2 = dx * dx, y2 = dy * dy, z2 = dz * dz;
          writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
            C20 * (2 * z2 - x2 - y2), -2 * C20 * dx, -2 * C20 * dy, 4 * C20 * dz, -2 * C20, -2 * C20, 4 * C20, 0, 0, 0);
          writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
            C21 * dx * dz, C21 * dz, 0, C21 * dx, 0, 0, 0, 0, C21, 0);
          writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
            C21 * dy * dz, 0, C21 * dz, C21 * dy, 0, 0, 0, 0, 0, C21);
          writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
            C23 * (x2 - y2), 2 * C23 * dx, -2 * C23 * dy, 0, 2 * C23, -2 * C23, 0, 0, 0, 0);
          writeBasisDeriv(k++, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0,
            C21 * dx * dy, C21 * dy, C21 * dx, 0, 0, 0, 0, C21, 0, 0);
        } else if (l === 3) {
          k = evalSph3Deriv(k, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0);
        } else {
          k = evalSph4Deriv(k, V, G, H, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0);
        }
      } else {
        k = evalCartDeriv(s, k, ws, R, R1, r1_2, dx, dy, dz, hx0, hy0, hz0, hxy0, hxz0, hyz0);
      }
      for (let j = k0; j < k; j++) active[na++] = j;
    }
    let rho = 0, rg0 = 0, rg1 = 0, rg2 = 0, rh0 = 0, rh1 = 0, rh2 = 0, rh3 = 0, rh4 = 0, rh5 = 0;
    if (na > 0) {
      const occ = ws.occ;
      for (let m = 0; m < occ.length; m++) {
        const mo = occ[m], c = mo.c;
        let v = 0, gx = 0, gy = 0, gz = 0, h0 = 0, h1 = 0, h2b = 0, h3 = 0, h4 = 0, h5 = 0;
        for (let j = 0; j < na; j++) {
          const i = active[j], ci = c[i];
          if (ci === 0) continue;
          v += ci * V[i];
          const g3 = 3 * i;
          gx += ci * G[g3]; gy += ci * G[g3 + 1]; gz += ci * G[g3 + 2];
          const o = 6 * i;
          h0 += ci * H[o]; h1 += ci * H[o + 1]; h2b += ci * H[o + 2]; h3 += ci * H[o + 3]; h4 += ci * H[o + 4]; h5 += ci * H[o + 5];
        }
        const nn = mo.occ, nn2 = 2 * nn;
        rho += nn * v * v;
        rg0 += nn2 * v * gx; rg1 += nn2 * v * gy; rg2 += nn2 * v * gz;
        rh0 += nn2 * (gx * gx + v * h0); rh1 += nn2 * (gy * gy + v * h1); rh2 += nn2 * (gz * gz + v * h2b);
        rh3 += nn2 * (gx * gy + v * h3); rh4 += nn2 * (gx * gz + v * h4); rh5 += nn2 * (gy * gz + v * h5);
      }
    }
    if (out) {
      out.rho = rho;
      out.g[0] = rg0; out.g[1] = rg1; out.g[2] = rg2;
      out.H[0] = rh0; out.H[1] = rh1; out.H[2] = rh2; out.H[3] = rh3; out.H[4] = rh4; out.H[5] = rh5;
      return out;
    }
    return { rho, g: [rg0, rg1, rg2], H: [rh0, rh1, rh2, rh3, rh4, rh5] };
  }
  /**
   * IGMH（Lu & Chen 2022）：IGM 的 δg^inter，但片段的密度用真实分子密度的 Hirshfeld 划分 ρ_F = W_F·ρ，
   * W_F = Σ_{A∈F} ρ_A^free / Σ_A ρ_A^free（自由原子球平均密度，wb-promol.js）。∇ρ_F = W_F ∇ρ + ρ ∇W_F，两个片段的梯度加起来正好是 ∇ρ。
   * δg^inter = |abs(∇ρ_1) + abs(∇ρ_2)| − |∇ρ|（abs 逐分量）；着色用真实密度的 sign(λ₂)ρ。w 是 parseMolden 的结果，frag[i] ∈ {0, 1}。
   */
  function igmhGrid(rhoFn, w, frag, gopts = {}, progress) {
    const atoms = w.atoms;
    const g = gridFor(atoms.map((a) => [a.x, a.y, a.z]), { margin: gopts.margin ?? 3.5, h: gopts.h ?? 0.25, maxPts: gopts.maxPts ?? 3e5 });
    const [nx, ny, nz] = g.n, N = nx * ny * nz;
    const main = new Float32Array(N), sl2r = new Float32Array(N), scatter = [];
    const every = Math.max(1, Math.floor(N / 40000));
    const ws = derivWork(w), dws = ws.out;
    let nParts = 2;
    for (let i = 0; i < frag.length; i++) if (frag[i] + 1 > nParts) nParts = frag[i] + 1;
    const pws = promolWork(nParts, false, true);
    const f1 = pws.parts[0], f2 = pws.parts[1], f1g = f1.g, f2g = f2.g;
    const dg = dws.g, dH = dws.H;
    const ox = g.origin[0], oy = g.origin[1], oz = g.origin[2], gh = g.h;
    let k = 0;
    for (let i = 0; i < nx; i++) {
      const x = ox + i * gh;
      for (let j = 0; j < ny; j++) {
        const y = oy + j * gh;
        for (let l = 0; l < nz; l++, k++) {
          const z = oz + l * gh;
          promolAt(rhoFn, atoms, x, y, z, frag, 10, pws);
          const f1r = f1.rho, f2r = f2.rho, rf = f1r + f2r;
          if (rf < 1e-14) { main[k] = 0; sl2r[k] = 0; continue; }
          rhoDerivsAt(w, x, y, z, ws, dws);
          const W1 = f1r / rf, invR2 = 1 / (rf * rf);
          const drho = dws.rho, dg0 = dg[0], dg1 = dg[1], dg2 = dg[2];
          const a0 = W1 * dg0 + drho * (f1g[0] * f2r - f1r * f2g[0]) * invR2;
          const a1 = W1 * dg1 + drho * (f1g[1] * f2r - f1r * f2g[1]) * invR2;
          const a2 = W1 * dg2 + drho * (f1g[2] * f2r - f1r * f2g[2]) * invR2;
          const b0 = dg0 - a0, b1 = dg1 - a1, b2 = dg2 - a2;
          const v = Math.hypot(Math.abs(a0) + Math.abs(b0), Math.abs(a1) + Math.abs(b1), Math.abs(a2) + Math.abs(b2)) - Math.hypot(dg0, dg1, dg2);
          const l2 = eig3Mid(dH[0], dH[1], dH[2], dH[3], dH[4], dH[5]);
          const s = (l2 < 0 ? -1 : 1) * drho;
          main[k] = v; sl2r[k] = s;
          if (k % every === 0 && drho < 0.2 && drho > 1e-5) scatter.push([s, v]);
        }
      }
      if (progress && i % 2 === 0) progress(i, nx);
    }
    return { grid: g, main, sl2r, scatter };
  }

  /**
   * Hirshfeld 面：inside 是一组原子（下标），其余是外面。权重 w = ρ_in / (ρ_in + ρ_out)，面取 w = 0.5。
   * 同时给出 d_norm = (d_i − r_i^vdW)/r_i^vdW + (d_e − r_e^vdW)/r_e^vdW（d_i、d_e 是到最近的里面 / 外面原子核的距离，Å），
   * 以及面上的点（格子棱上 w 穿过 0.5 的地方线性插值）给指纹图用：[{ di, de, ei, ee }]。
   * atoms：bohr + Z + el；vdw(el) 给范德华半径（Å）。
   */
  function hirshfeldGrid(rhoFn, atoms, inside, vdw, gopts = {}, progress) {
    const inSet = new Set(inside);
    const ins = atoms.filter((_, i) => inSet.has(i)), outs = atoms.filter((_, i) => !inSet.has(i));
    if (!ins.length || !outs.length) throw new Error('hirshfeld:fragments');
    const g = gridFor(ins.map((a) => [a.x, a.y, a.z]), { margin: gopts.margin ?? 4.5, h: gopts.h ?? 0.25, maxPts: gopts.maxPts ?? 4e5 });
    const [nx, ny, nz] = g.n, N = nx * ny * nz;
    const w = new Float32Array(N), dn = new Float32Array(N);
    // 孤立的团簇（不是晶体）：分子背向邻居的一侧 w 一直是 1，w = 0.5 的面合不上。envelope（a.u.）> 0 时取
    // min(w, ρ_里 / 2·envelope)，面就是 {w > ½} ∩ {ρ_里 > envelope} 的边界：朝邻居的部分仍是 Hirshfeld 面，朝外的部分是分子自己的等密度面。
    const env = gopts.envelope > 0 ? gopts.envelope : 0, raw = env > 0 ? new Float32Array(N) : null;
    // 只有离片段不太远的外部原子才有贡献
    const lo = g.origin, hi = g.origin.map((v, d) => v + (g.n[d] - 1) * g.h), cut = 10, cut2 = cut * cut;
    const near = outs.filter((a) => a.x > lo[0] - cut && a.x < hi[0] + cut && a.y > lo[1] - cut && a.y < hi[1] + cut && a.z > lo[2] - cut && a.z < hi[2] + cut);
    const pack = (set) => {
      const m = set.length;
      const xs = new Float64Array(m), ys = new Float64Array(m), zs = new Float64Array(m);
      const Zs = new Int32Array(m), rs = new Float64Array(m), els = new Array(m);
      for (let i = 0; i < m; i++) {
        const a = set[i];
        xs[i] = a.x; ys[i] = a.y; zs[i] = a.z; Zs[i] = a.Z; rs[i] = vdw(a.el); els[i] = a.el;
      }
      return { n: m, x: xs, y: ys, z: zs, Z: Zs, r: rs, el: els };
    };
    const inP = pack(ins), nearP = pack(near), outP = near.length ? nearP : pack(outs);
    const valFn = typeof rhoFn.val === 'function' ? rhoFn.val : (Z, r) => rhoFn(Z, r)[0];
    const ox = g.origin[0], oy = g.origin[1], oz = g.origin[2], gh = g.h;
    const inv2Env = env > 0 ? 1 / (2 * env) : 0;
    const inN = inP.n, inX = inP.x, inY = inP.y, inZ = inP.z, inZp = inP.Z, inR = inP.r;
    const neN = nearP.n, neX = nearP.x, neY = nearP.y, neZ = nearP.z, neZp = nearP.Z;
    const ouN = outP.n, ouX = outP.x, ouY = outP.y, ouZ = outP.z, ouR = outP.r;
    const sameOut = near.length > 0;
    let k = 0;
    for (let i = 0; i < nx; i++) {
      const x = ox + i * gh;
      for (let j = 0; j < ny; j++) {
        const y = oy + j * gh;
        for (let l = 0; l < nz; l++, k++) {
          const z = oz + l * gh;
          let ri = 0, bestIn = Infinity, bestInIdx = 0;
          for (let a = 0; a < inN; a++) {
            const dx = x - inX[a], dy = y - inY[a], dz = z - inZ[a], r2 = dx * dx + dy * dy + dz * dz;
            if (r2 < bestIn) { bestIn = r2; bestInIdx = a; }
            if (r2 < cut2) ri += valFn(inZp[a], Math.sqrt(r2));
          }
          let ro = 0, bestOut = Infinity, bestOutIdx = 0;
          if (sameOut) {
            for (let a = 0; a < neN; a++) {
              const dx = x - neX[a], dy = y - neY[a], dz = z - neZ[a], r2 = dx * dx + dy * dy + dz * dz;
              if (r2 < bestOut) { bestOut = r2; bestOutIdx = a; }
              if (r2 < cut2) ro += valFn(neZp[a], Math.sqrt(r2));
            }
          } else {
            for (let a = 0; a < ouN; a++) {
              const dx = x - ouX[a], dy = y - ouY[a], dz = z - ouZ[a], r2 = dx * dx + dy * dy + dz * dz;
              if (r2 < bestOut) { bestOut = r2; bestOutIdx = a; }
            }
          }
          const sum = ri + ro;
          let wk = sum > 1e-14 ? ri / sum : 0;
          if (env > 0) {
            raw[k] = wk;
            const ew = ri * inv2Env;
            if (ew < wk) wk = ew;
          }
          w[k] = wk;
          const di = Math.sqrt(bestIn) * BOHR, de = Math.sqrt(bestOut) * BOHR;
          const rIn = inR[bestInIdx], rOut = ouR[bestOutIdx];
          dn[k] = (di - rIn) / rIn + (de - rOut) / rOut;
        }
      }
      if (progress && i % 4 === 0) progress(i, nx);
    }
    // 面上的点
    const surf = [];
    const DIRS = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    const inEl = inP.el, ouEl = outP.el;
    const nyz = ny * nz;
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let l = 0; l < nz; l++) {
      const i0 = i * nyz + j * nz + l;
      const a = w[i0] - 0.5;
      for (let dir = 0; dir < 3; dir++) {
        const d = DIRS[dir], di = d[0], dj = d[1], dl = d[2];
        const I = i + di, J = j + dj, Lz = l + dl;
        if (I >= nx || J >= ny || Lz >= nz) continue;
        const i1 = I * nyz + J * nz + Lz;
        const b = w[i1] - 0.5;
        if ((a < 0) === (b < 0)) continue;
        const t = a / (a - b);
        const x = ox + (i + t * di) * gh, y = oy + (j + t * dj) * gh, z = oz + (l + t * dl) * gh;
        let bi = Infinity, biIdx = 0;
        for (let m = 0; m < inN; m++) { const dx = x - inX[m], dy = y - inY[m], dz = z - inZ[m], r2 = dx * dx + dy * dy + dz * dz; if (r2 < bi) { bi = r2; biIdx = m; } }
        let be = Infinity, beIdx = 0;
        for (let m = 0; m < ouN; m++) { const dx = x - ouX[m], dy = y - ouY[m], dz = z - ouZ[m], r2 = dx * dx + dy * dy + dz * dz; if (r2 < be) { be = r2; beIdx = m; } }
        const piD = Math.sqrt(bi) * BOHR, peD = Math.sqrt(be) * BOHR;
        // 朝外的部分（这里由等密度面决定，不是 w = ½）：没有邻居，不算接触
        const free = env > 0 && raw[i0] + t * (raw[i1] - raw[i0]) > 0.5 + 1e-3;
        surf.push(free ? { di: piD, de: peD, ei: inEl[biIdx], ee: ouEl[beIdx], free: true } : { di: piD, de: peD, ei: inEl[biIdx], ee: ouEl[beIdx] });
      }
    }
    return { grid: g, w, dnorm: dn, surface: surf };
  }
  /** 指纹图：(d_i, d_e) 的二维直方图，范围 lo…hi（Å），bin 宽 step。filter(pt) 可选（只看某一类接触）。 */
  function fingerprint(surface, { lo = 0.4, hi = 2.6, step = 0.01, filter = null } = {}) {
    const n = Math.round((hi - lo) / step);
    const H = new Uint32Array(n * n);
    let used = 0;
    for (const p of surface) {
      if (p.free || (filter && !filter(p))) continue;
      const i = Math.floor((p.di - lo) / step), j = Math.floor((p.de - lo) / step);
      if (i < 0 || j < 0 || i >= n || j >= n) continue;
      H[j * n + i]++; used++;
    }
    return { n, lo, hi, step, H, used, total: surface.length };
  }
  /** 按元素对统计接触的比例（用面上的采样点数近似面积比例；朝外、没有邻居的点 free 不算）。键名 “H···O” 表示里面是 H、外面是 O。 */
  function contactShares(surface) {
    const c = {};
    let tot = 0;
    for (const p of surface) { if (p.free) continue; const k = `${p.ei}···${p.ee}`; c[k] = (c[k] || 0) + 1; tot++; }
    tot = tot || 1;
    return Object.entries(c).map(([k, v]) => ({ pair: k, share: v / tot })).sort((a, b) => b.share - a.share);
  }

  /** 点电荷近似的静电势（a.u.）：V(r) = Σ q_A / |r − R_A|，离核太近时截到 0.3 bohr。 */
  function espPointCharges(atoms, charges, g) {
    return fillGrid(g, (x, y, z) => { let v = 0; for (let i = 0; i < atoms.length; i++) { const A = atoms[i]; v += charges[i] / Math.max(0.3, Math.hypot(x - A.x, y - A.y, z - A.z)); } return v; });
  }
  /** 读原子电荷：ORCA（MULLIKEN / LOEWDIN / HIRSHFELD / CHELPG 表）、Gaussian（Mulliken charges、ESP charges、Hirshfeld charges）。返回 { kind, q: [] } 列表。 */
  function chargesOf(text) {
    const t = String(text || '').replace(/\r/g, '');
    const out = [];
    const blocks = (re, row) => { const ms = [...t.matchAll(re)]; if (!ms.length) return null; const m = ms[ms.length - 1]; const q = []; for (const l of m[1].split('\n')) { const r = row.exec(l); if (r) q.push(Number(r[1])); else if (q.length) break; } return q.length ? q : null; };
    const orcaRow = /^\s*\d+\s+[A-Z][a-z]?\s*:\s*(-?\d+\.\d+)/;
    let q;
    if ((q = blocks(/MULLIKEN ATOMIC CHARGES\s*\n-+\s*\n([\s\S]*?)Sum of atomic charges/g, orcaRow))) out.push({ kind: 'Mulliken', q });
    if ((q = blocks(/LOEWDIN ATOMIC CHARGES\s*\n-+\s*\n([\s\S]*?)(?:\n\s*\n)/g, orcaRow))) out.push({ kind: 'Löwdin', q });
    if ((q = blocks(/CHELPG Charges\s*\n-+\s*\n([\s\S]*?)-{5,}/g, orcaRow))) out.push({ kind: 'CHELPG', q });
    const gRow = /^\s*\d+\s+[A-Z][a-z]?\s+(-?\d+\.\d+)/;
    if (!out.length) {
      if ((q = blocks(/Mulliken charges(?: and spin densities)?:\s*\n[^\n]*\n([\s\S]*?)Sum of Mulliken/g, gRow))) out.push({ kind: 'Mulliken', q });
      if ((q = blocks(/ESP charges:\s*\n[^\n]*\n([\s\S]*?)Sum of ESP/g, gRow))) out.push({ kind: 'ESP', q });
      if ((q = blocks(/Hirshfeld charges, spin densities[^\n]*\n[^\n]*\n([\s\S]*?)Tot/g, gRow))) out.push({ kind: 'Hirshfeld', q });
    }
    return out;
  }

  const pure = { BOHR, SYMBOLS, CART, SPH, parseMolden, basisAt, moAt, densityAt, frontierMos, gridFor, fillGrid, cubeText, parseCube, cubeIntegral,
    proxyZ, makePromol, eig3, eig3Mid, promolWork, promolAt, nciGrid, derivWork, rhoDerivsAt, igmhGrid, hirshfeldGrid, fingerprint, contactShares, espPointCharges, chargesOf };
  if (typeof module === 'object' && module.exports) module.exports = pure;
  else root.MolAstriaWBWfn = pure;
})(typeof self !== 'undefined' ? self : this);
