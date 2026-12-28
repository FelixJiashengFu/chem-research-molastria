/* 计算工作台 · 结构的纯函数：读写九种结构格式、按共价半径连键、晶胞和晶体预设、超胞、按密勒指数切表面、
   测距离 / 键角 / 二面角、Kabsch–Horn 叠合和 RMSD、按元素的最优原子对应、IDPP 初始路径、构象系综（Boltzmann 布居、RMSD 归簇）。
   没有 DOM。浏览器里是 window.MolAstriaWB，node 里是 module.exports（tools/workbench-test.mjs 测）。
   功能清单参照 Ester Studio 2.1.2（github.com/Ahey1/Ester-Studio）；它的许可证不许销售修改版，所以这里没有用它的代码，
   全部按公开的格式说明和文献自己写（Kabsch 1976、Horn 1987、Smidstrup 2014 等，见 workbench.js 的文献表）。

   约定：一个结构 = { atoms: [{ el, x, y, z, frozen? }], cell: null | [[ax,ay,az],[bx,by,bz],[cx,cy,cz]]（Å）, energy?: number（Eh）,
   comment?: string }；多帧 = 这样的数组。原子编号对外一律从 1 开始（和各程序的输入一致）。 */
(function (root) {
  'use strict';

  const SYMBOLS = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr '
    + 'Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu '
    + 'Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr '
    + 'Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og').split(' ');
  const ZOF = Object.fromEntries(SYMBOLS.map((s, i) => [s, i + 1]));
  const BOHR = 0.529177210903; // Å per bohr (CODATA 2018)
  const HARTREE_KCAL = 627.509474, HARTREE_EV = 27.211386245988, HARTREE_KJ = 2625.4996394799;
  const KB_KCAL = 0.0019872043; // R in kcal mol⁻¹ K⁻¹

  // Cordero et al., Dalton Trans. 2008, 2832（低自旋值；C 取 sp³ 0.76）。没有的元素用 1.5。
  const COV = { H: 0.31, He: 0.28, Li: 1.28, Be: 0.96, B: 0.84, C: 0.76, N: 0.71, O: 0.66, F: 0.57, Ne: 0.58, Na: 1.66, Mg: 1.41, Al: 1.21, Si: 1.11,
    P: 1.07, S: 1.05, Cl: 1.02, Ar: 1.06, K: 2.03, Ca: 1.76, Sc: 1.70, Ti: 1.60, V: 1.53, Cr: 1.39, Mn: 1.39, Fe: 1.32, Co: 1.26, Ni: 1.24, Cu: 1.32,
    Zn: 1.22, Ga: 1.22, Ge: 1.20, As: 1.19, Se: 1.20, Br: 1.20, Kr: 1.16, Rb: 2.20, Sr: 1.95, Y: 1.90, Zr: 1.75, Nb: 1.64, Mo: 1.54, Tc: 1.47,
    Ru: 1.46, Rh: 1.42, Pd: 1.39, Ag: 1.45, Cd: 1.44, In: 1.42, Sn: 1.39, Sb: 1.39, Te: 1.38, I: 1.39, Xe: 1.40, Cs: 2.44, Ba: 2.15, La: 2.07,
    Hf: 1.75, Ta: 1.70, W: 1.62, Re: 1.51, Os: 1.44, Ir: 1.41, Pt: 1.36, Au: 1.36, Hg: 1.32, Tl: 1.45, Pb: 1.46, Bi: 1.48 };
  // 范德华半径：Bondi, J. Phys. Chem. 1964, 68, 441；H 用 Rowland & Taylor 的 1.09（CrystalExplorer 的 d_norm 也这样取）；没有的元素用 2.0。
  const VDW = { H: 1.09, He: 1.40, Li: 1.82, Be: 1.53, B: 1.92, C: 1.70, N: 1.55, O: 1.52, F: 1.47, Ne: 1.54, Na: 2.27, Mg: 1.73, Al: 1.84, Si: 2.10,
    P: 1.80, S: 1.80, Cl: 1.75, Ar: 1.88, K: 2.75, Ca: 2.31, Ni: 1.63, Cu: 1.40, Zn: 1.39, Ga: 1.87, Ge: 2.11, As: 1.85, Se: 1.90, Br: 1.85, Kr: 2.02,
    Rb: 3.03, Sr: 2.49, Pd: 1.63, Ag: 1.72, Cd: 1.58, In: 1.93, Sn: 2.17, Sb: 2.06, Te: 2.06, I: 1.98, Xe: 2.16, Cs: 3.43, Ba: 2.68, Pt: 1.72,
    Au: 1.66, Hg: 1.55, Tl: 1.96, Pb: 2.02, Bi: 2.07 };
  const cov = (el) => COV[el] ?? 1.5;
  const vdw = (el) => VDW[el] ?? 2.0;

  /** 'cl' 'CL' '17' 'C1'（标签） → 'Cl'；认不出返回 ''。 */
  function element(tok) {
    const s = String(tok ?? '').trim();
    if (/^\d+$/.test(s)) return SYMBOLS[Number(s) - 1] || '';
    const m = /^([A-Za-z])([A-Za-z]?)/.exec(s);
    if (!m) return '';
    const two = m[1].toUpperCase() + m[2].toLowerCase();
    if (m[2] && ZOF[two]) return two;
    const one = m[1].toUpperCase();
    return ZOF[one] ? one : '';
  }
  const NUM = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eEdD][-+]?\d+)?$/;
  /** 一个数。认 CIF 的误差写法 0.4697(3)、Fortran 的 1.0D-03 和 PDF 里抄来的长减号；空的、缺的、不是数的都是 NaN
      （Number('') 是 0，缺一格坐标的原子会悄悄落到原点上）。 */
  const num = (s) => { const t = String(s ?? '').trim().replace(/^[−–]/, '-').replace(/\(\d+\)$/, ''); return NUM.test(t) ? Number(t.replace(/[dD]/, 'e')) : NaN; };
  const atom = (el, x, y, z, extra) => Object.assign({ el, x, y, z }, extra || {});

  // v1 工作台项目的紧凑帧格式。坐标为 Å，能量为 Eh，ff 是可选的能量来源。
  function packProjectFrames(frames) {
    return frames.map((f) => ({
      a: f.atoms.map((a) => [a.el, a.x, a.y, a.z, a.frozen ? 1 : 0]),
      c: f.cell || null,
      ...(f.crystalWarning ? { crystalWarning: true } : {}),
      e: Number.isFinite(f.energy) ? f.energy : null,
      t: f.comment || '',
      ...(f.ff && Number.isFinite(f.energy) ? { ff: f.ff } : {}),
    }));
  }
  function unpackProjectFrames(frames) {
    if (!Array.isArray(frames) || !frames.length) throw new Error('project:empty');
    return frames.map((f) => {
      // 拒绝整份文件，避免跳过坏原子后把冻结、测量和片段误配到另一个原子。
      if (!Array.isArray(f?.a) || !f.a.length) throw new Error('project:frame');
      const atoms = f.a.map((r) => {
        if (!Array.isArray(r) || typeof r[0] !== 'string' || (r[0] !== 'X' && !Object.hasOwn(ZOF, r[0])) ||
          ![r[1], r[2], r[3]].every(Number.isFinite)) throw new Error('project:atom');
        return atom(r[0], r[1], r[2], r[3], r[4] ? { frozen: true } : null);
      });
      const cell = f.c ?? null;
      if (cell !== null) {
        if (!Array.isArray(cell) || cell.length !== 3 || !cell.every((v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite))) throw new Error('project:cell');
        const volume = det3(cell);
        if (!Number.isFinite(volume) || volume === 0) throw new Error('project:cell');
      }
      const energy = Number.isFinite(f.e) ? f.e : null;
      return { ...(f.crystalWarning ? { crystalWarning: true } : {}), atoms, cell, energy, comment: typeof f.t === 'string' ? f.t : '', ...(energy !== null && typeof f.ff === 'string' ? { ff: f.ff } : {}) };
    });
  }

  // ── 向量和晶胞 ────────────────────────────────────────────────────────
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => Math.hypot(a[0], a[1], a[2]);
  const P = (a) => [a.x, a.y, a.z];
  const det3 = (m) => dot(m[0], cross(m[1], m[2]));

  /** a, b, c（Å）和 α, β, γ（度） → 三行晶胞矩阵：a 沿 x，b 在 xy 平面里。 */
  function cellFromParams(a, b, c, al = 90, be = 90, ga = 90) {
    const r = Math.PI / 180, ca = Math.cos(al * r), cb = Math.cos(be * r), cg = Math.cos(ga * r), sg = Math.sin(ga * r);
    const cx = c * cb, cy = (c * (ca - cb * cg)) / sg;
    const cz = Math.sqrt(Math.max(0, c * c - cx * cx - cy * cy));
    const z = (v) => (Math.abs(v) < 1e-12 ? 0 : v);
    return [[a, 0, 0], [z(b * cg), z(b * sg), 0], [z(cx), z(cy), z(cz)]];
  }
  /** 晶胞矩阵 → { a, b, c, alpha, beta, gamma, volume }。 */
  function cellParams(m) {
    const [A, B, C] = m, a = norm(A), b = norm(B), c = norm(C), d = 180 / Math.PI;
    return { a, b, c, alpha: Math.acos(dot(B, C) / (b * c)) * d, beta: Math.acos(dot(A, C) / (a * c)) * d, gamma: Math.acos(dot(A, B) / (a * b)) * d, volume: Math.abs(det3(m)) };
  }
  function inv3(m) {
    const d = det3(m);
    const c0 = cross(m[1], m[2]), c1 = cross(m[2], m[0]), c2 = cross(m[0], m[1]);
    // 列是 c0/d、c1/d、c2/d：frac = cart · inv
    return [[c0[0] / d, c1[0] / d, c2[0] / d], [c0[1] / d, c1[1] / d, c2[1] / d], [c0[2] / d, c1[2] / d, c2[2] / d]];
  }
  const fracToCart = (f, m) => [f[0] * m[0][0] + f[1] * m[1][0] + f[2] * m[2][0], f[0] * m[0][1] + f[1] * m[1][1] + f[2] * m[2][1], f[0] * m[0][2] + f[1] * m[1][2] + f[2] * m[2][2]];
  const cartToFrac = (p, m, inv = inv3(m)) => [p[0] * inv[0][0] + p[1] * inv[1][0] + p[2] * inv[2][0], p[0] * inv[0][1] + p[1] * inv[1][1] + p[2] * inv[2][1], p[0] * inv[0][2] + p[1] * inv[1][2] + p[2] * inv[2][2]];
  const wrap01 = (v) => { const w = v - Math.floor(v); return w > 1 - 1e-9 ? 0 : w; };

  // ── 连键 ──────────────────────────────────────────────────────────────
  /** 按共价半径连键：d < r_i + r_j + tol（默认 0.4 Å，和 Open Babel 的做法同一个思路）。有晶胞时也连跨边界的键（最近像）。
      返回 [[i, j, d]]（从 0 开始）。用网格分桶，几千个原子也快。 */
  function bonds(atoms, cell = null, tol = 0.4) {
    const n = atoms.length, out = [];
    if (!n) return out;
    const maxR = Math.max(...atoms.map((a) => cov(a.el))) * 2 + tol;
    const inv = cell ? inv3(cell) : null;
    const key = (x, y, z) => `${x},${y},${z}`;
    const cellOf = (p) => [Math.floor(p[0] / maxR), Math.floor(p[1] / maxR), Math.floor(p[2] / maxR)];
    const grid = new Map();
    atoms.forEach((a, i) => { const c = cellOf(P(a)); const k = key(...c); (grid.get(k) || grid.set(k, []).get(k)).push(i); });
    const near = (i, j) => {
      let d = sub(P(atoms[j]), P(atoms[i]));
      if (cell) { const f = cartToFrac(d, cell, inv).map((v) => v - Math.round(v)); d = fracToCart(f, cell); }
      return norm(d);
    };
    if (!cell) {
      atoms.forEach((a, i) => {
        const [cx, cy, cz] = cellOf(P(a));
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
          for (const j of grid.get(key(cx + dx, cy + dy, cz + dz)) || []) {
            if (j <= i) continue;
            const d = near(i, j);
            if (d > 0.1 && d < cov(a.el) + cov(atoms[j].el) + tol) out.push([i, j, d]);
          }
        }
      });
      return out;
    }
    // 有晶胞：原子数通常不多，直接两两比（n ≤ 3000 时），太多就只连胞内
    if (n > 3000) return bonds(atoms, null, tol);
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const d = near(i, j);
      if (d > 0.1 && d < cov(atoms[i].el) + cov(atoms[j].el) + tol) out.push([i, j, d]);
    }
    return out;
  }
  /** 连通的片段（分子）：返回每个原子所属片段的编号，以及片段列表 [[原子]]。 */
  function fragments(atoms, bondList = bonds(atoms)) {
    const parent = atoms.map((_, i) => i);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (const [i, j] of bondList) parent[find(i)] = find(j);
    const groups = new Map();
    atoms.forEach((_, i) => { const r = find(i); (groups.get(r) || groups.set(r, []).get(r)).push(i); });
    const list = [...groups.values()].sort((a, b) => b.length - a.length || a[0] - b[0]);
    const of = new Array(atoms.length);
    list.forEach((g, k) => g.forEach((i) => { of[i] = k; }));
    return { of, list };
  }

  // ── 读格式 ────────────────────────────────────────────────────────────
  const FORMATS = ['xyz', 'pdb', 'mol', 'cif', 'poscar', 'gjf', 'orca', 'cdxml', 'cube'];

  /** 读不了就抛这个：message 是代号，line 是原文第几行（从 1 数），text 是那一行，want / got 是写着的和实际的个数。
      每个代号都有一句话（哪里不对、在哪一行、怎么办），在下面的 explain() 里；代码台的坐标框也用它。 */
  const fail = (code, more) => Object.assign(new Error(code), more);
  const clip = (s) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > 48 ? `${t.slice(0, 48)}…` : t; };
  const badLine = (code, lines, i, more) => fail(code, { line: i + 1, text: clip(lines[i]), ...more });

  /** 换行统一成 \n。PowerShell 用 > 存的输出是 UTF-16，按 UTF-8 读进来每个字母后面跟着一个空字符，去掉就能读；别的带控制字符的是二进制文件。 */
  function plainText(text) {
    let t = String(text ?? '');
    if (t.slice(0, 4000).includes('\0')) t = t.replace(/[\0\ufffd]/g, '');
    const head = t.slice(0, 4000);
    if ((head.match(/[\x01-\x08\x0e-\x1f]/g) || []).length > head.length * 0.02) throw fail('file:binary');
    return t.replace(/\r\n?/g, '\n');
  }
  /** 一看内容就能肯定的格式。文件名可能不对（存成 .txt 的 CIF、改名叫 .xyz 的 MOL），所以先看这个。 */
  // 行首的空白写成 [^\S\n]*，只看这一行：写成 \s* 会把后面的空行一起吃进去再退回来，几万个空行的文件要卡十几秒
  const certain = (t) => (/<CDXML[\s>]/.test(t) ? 'cdxml' : /^[^\S\n]*_cell_length_a\s/m.test(t) ? 'cif' : /^(?:ATOM  |HETATM)/m.test(t) ? 'pdb' : /^[ \d]{6}.*V[23]000\s*$/m.test(t) ? 'mol' : '');
  /** 猜格式：先看内容里有没有铁证，再看文件名，最后看大概的样子。 */
  function detectFormat(text, name = '') {
    const t = String(text || ''), sure = certain(t);
    if (sure) return sure;
    const ext = (/\.([a-z0-9]+)$/i.exec(name) || [])[1]?.toLowerCase() || '';
    const byExt = { xyz: 'xyz', extxyz: 'xyz', trj: 'xyz', log: '', pdb: 'pdb', ent: 'pdb', mol: 'mol', sdf: 'mol', sd: 'mol', cif: 'cif', mmcif: 'cif', vasp: 'poscar', poscar: 'poscar', contcar: 'poscar', gjf: 'gjf', com: 'gjf', inp: 'orca', cdxml: 'cdxml', cube: 'cube', cub: 'cube' };
    if (byExt[ext]) return byExt[ext];
    if (/^(POSCAR|CONTCAR)/i.test(name)) return 'poscar';
    if (/^[^\S\n]*data_/m.test(t)) return 'cif';
    if (/^CRYST1/m.test(t)) return 'pdb';
    if (/V2000|V3000/.test(t) || /\$\$\$\$/.test(t)) return 'mol';
    if (/^[^\S\n]*\*\s*xyz\s+-?\d+\s+\d+/mi.test(t)) return 'orca';
    if (/^[^\S\n]*#[a-z ]/im.test(t) && /^[^\S\n]*-?\d+\s+\d+\s*$/m.test(t)) return 'gjf';
    const lines = t.replace(/\r/g, '').split('\n');
    if (/^\s*\d+\s*$/.test(lines[0] || '')) return 'xyz';
    const scale = (lines[1] || '').trim().split(/\s+/).map(Number);
    if (lines.length >= 8 && [1, 3].includes(scale.length) && scale.every(v => Number.isFinite(v) && v !== 0)
        && lines.slice(2, 5).every((l) => (l.trim().split(/\s+/).length === 3 && l.trim().split(/\s+/).every((v) => Number.isFinite(Number(v)))))) return 'poscar';
    if (lines.length > 6 && /^\s*-?\d+\s+-?\d+\.\d+\s+-?\d+\.\d+\s+-?\d+\.\d+/.test(lines[2] || '')) return 'cube';
    return 'xyz';
  }

  /** 从注释行读能量：认 “E = -76.1 Eh”、“energy: -76.1”、“energy=-76.1”（extxyz）、ORCA 轨迹的 “E -154.12”、xtb 只写一个数。
      带 kcal/mol 的认作 kcal/mol（工作台自己从 SMILES 生成的 MMFF 构象这样写）。返回 { e, unit } 或 null。 */
  function commentEnergy(c) {
    const s = String(c || '');
    let m = /(?:^|[\s|,])(?:E|energy|Energy|ENERGY|E_tot|total_energy)\s*[:=]?\s*(-?\d+\.\d+(?:[eE][-+]?\d+)?)\s*(kcal\/mol|kj\/mol|ev|eh|hartree|au)?/i.exec(s);
    if (!m) m = /^\s*(-?\d+\.\d{4,})\s*(?:$|\s)/.exec(s);
    if (!m) return null;
    const unit = (m[2] || '').toLowerCase();
    return { e: Number(m[1]), unit: unit === 'kcal/mol' ? 'kcal' : unit === 'kj/mol' ? 'kj' : unit === 'ev' ? 'ev' : 'eh' };
  }
  /** extxyz 注释行里的 Lattice="ax ay az bx by bz cx cy cz"。 */
  function latticeOf(c) {
    const m = /Lattice\s*=\s*"([^"]+)"/i.exec(String(c || ''));
    if (!m) return null;
    const v = m[1].trim().split(/\s+/).map(Number);
    return v.length === 9 && v.every(Number.isFinite) ? [v.slice(0, 3), v.slice(3, 6), v.slice(6, 9)] : null;
  }
  /** extxyz 的 Properties=species:S:1:pos:R:3:…：元素和坐标从第几列开始。没写就是 null（元素在最前面，后面跟三个数）。 */
  function columnsOf(c) {
    const m = /Properties\s*=\s*"?([^\s"]+)/i.exec(String(c || ''));
    if (!m) return null;
    const p = m[1].toLowerCase().split(':');
    let at = 0, el = -1, pos = -1;
    for (let k = 0; k + 2 < p.length; k += 3) {
      if (el < 0 && /^(?:species|elements?|symbols?|z|numbers)$/.test(p[k])) el = at;
      if (p[k] === 'pos' || p[k] === 'positions') pos = at;
      at += Number(p[k + 2]) || 1;
    }
    return el >= 0 && pos >= 0 ? [el, pos] : null;
  }

  // “O 0,000 0,117 0,000”：三个数已经用空白或分号隔开、里面还带着逗号时，逗号是小数点（和 ../code/code-core.js 的 dotRow 一样）
  const dotRow = (line) => {
    const w = line.trim().split(/[\s;]+/), v = w.slice(1, 4);
    return v.length === 3 && v.some((x) => x.includes(',')) && v.every((x) => /^[-+]?\d+(?:[.,]\d+)?$/.test(x)) ? [w[0], ...w.slice(1).map((x) => x.replace(',', '.'))].join(' ') : line;
  };
  /** 一行坐标 → { el, v: [x, y, z] }；三个数少一个、有一个不是数，就是 null。和 ../code/code-core.js 的 coordRow 认同样的写法：
      制表符、逗号、分号隔开，小数点写成逗号，PDF 里抄来的长减号，元素带编号（C1）或者写原子序数，
      元素前面或后面有一列编号（“1 C 0.0 0.1 0.2”、“C 1 0.0 0.1 0.2”），后面多出来的列（受力、电荷）。 */
  function coordRow(line, ei = 0, pi = -1) {
    const w = (/[,;−–]/.test(line) ? dotRow(line.replace(/[−–](?=[\d.,])/g, '-')) : line).trim().split(/[\s,;]+/);
    let e = ei, p = pi < 0 ? ei + 1 : pi;
    if (pi < 0 && /^\d+$/.test(w[0]) && /^[A-Za-z]/.test(w[1] || '')) { e = 1; p = 2; }
    else if (pi < 0 && w.length > 4 && /^-?\d+$/.test(w[1]) && w.slice(2, 5).every((x) => x.includes('.'))) p = 2;
    let el = /^(?:\d{1,3}|[A-Za-z]{1,2}(?![A-Za-z]).*)$/.test(w[e] || '') ? element(w[e]) : '';
    if (ZOF[el] > 86 && /^[A-Z]{2}/.test(w[e])) el = element(w[e][0]); // 全大写的 CM、NO 多半是碳、氮的标签，不是锔、锘
    const v = [num(w[p]), num(w[p + 1]), num(w[p + 2])];
    return el && v.every(Number.isFinite) ? { el, v } : null;
  }
  const rowAtom = (r) => atom(r.el, ...r.v);

  function readXyz(t) {
    const lines = t.split('\n'), frames = [], notes = [];
    const blank = (k) => /^\s*>?\s*$/.test(lines[k]); // ORCA 的 .allxyz 用单独一行 > 隔开各帧
    const count = (k) => /^\s*\d+\s*$/.test(lines[k]);
    let i = 0, trailing;
    while (i < lines.length && blank(i)) i++;
    if (i < lines.length && !count(i)) return bareXyz(t, lines, i);
    while (i < lines.length) {
      const start = i, n = Number(lines[i]), comment = lines[i + 1] ?? '', cols = columnsOf(comment) || [], rows = [];
      let k = i + 2, extra = 0;
      for (; k < lines.length && rows.length < n; k++) {
        if (blank(k)) continue;
        const r = coordRow(lines[k], ...cols);
        if (r) rows.push(r);
        else if (count(k)) break; // 下一帧开始了，这一帧还没够数
        else if (frames.length && lines.slice(k + 1).every((s) => !s.trim())) k = lines.length; // 轨迹的最后一行只写了一半
        else throw badLine('xyz:line', lines, k);
      }
      // 漏写了注释行：原子数下面直接就是坐标，连它在内正好 n 行
      const lost = rows.length === n - 1 ? coordRow(comment, ...cols) : null;
      if (lost) rows.unshift(lost);
      if (rows.length === n) for (let j = k; j < lines.length && (blank(j) || coordRow(lines[j], ...cols)); j++) if (!blank(j)) extra++;
      if (!n || rows.length !== n || extra) {
        if (frames.length && rows.length < n && k >= lines.length) { notes.push('cut-frame'); break; } // 轨迹写到一半停了：前面完整的帧照用
        throw fail('xyz:count', { line: start + 1, want: n, got: rows.length + extra, frame: frames.length + 1 });
      }
      const ce = commentEnergy(comment); // 帧里的能量一律换成 Eh（注释里写了 kcal/mol、kJ/mol、eV 的照单位换）
      const toEh = ce ? { kcal: 1 / HARTREE_KCAL, kj: 1 / HARTREE_KJ, ev: 1 / HARTREE_EV, eh: 1 }[ce.unit] : 1;
      frames.push({ atoms: rows.map(rowAtom), cell: latticeOf(comment), energy: ce ? ce.e * toEh : null, comment: lost ? '' : comment.trim() });
      i = k;
      while (i < lines.length && blank(i)) i++;
      if (i < lines.length && !count(i)) { notes.push('trailing'); trailing = i + 1; break; } // 坐标后面还有别的文字
    }
    return { frames, energyUnit: 'eh', notes, trailing };
  }
  /** 没有“原子数 + 注释”那两行、只有坐标的文字（论文附录里抄来的多半这样），前面可以有一行“电荷 多重度”。 */
  function bareXyz(t, lines, i) {
    const cm = /^\s*([-+]?\d+)[\s,]+(\d+)\s*$/.exec(lines[i]), from = cm ? i + 1 : i, atoms = [], bad = [];
    for (let k = from; k < lines.length; k++) {
      if (!lines[k].trim() || lines[k].trim()[0] === '#') continue;
      const r = coordRow(lines[k]);
      if (r) atoms.push(rowAtom(r)); else bad.push(k);
    }
    if (atoms.length && !bad.length) return { frames: [{ atoms, cell: null, energy: null, comment: '' }], energyUnit: 'eh', ...(cm ? { charge: Number(cm[1]), mult: Number(cm[2]) } : {}) };
    const other = stranger(t, lines.slice(from).map((s) => s.trim()).filter(Boolean));
    if (other) throw fail(other.code, { line: from + 1, text: clip(lines[from]), ...other });
    // 大半是坐标，或者读不懂的那几行开头像坐标：说哪一行不对。否则这不是坐标
    if (bad.length && (atoms.length >= bad.length || bad.every((k) => /^\s*(?:\d+\s+)?[A-Za-z]{1,2}\d*[\s,;]+[-+−]?\d*[.,]?\d/.test(lines[k])))) throw badLine('xyz:line', lines, bad[0]);
    throw badLine('file:unknown', lines, bad[0] ?? i);
  }

  const SMILES_TOKENS = /^(?:\[[^\]\s]+\]|Cl|Br|[BCNOPSFI]|[bcnops]|[-=#$:~/\\.()%\d*])+$/;
  const OUTPUT_MARK = /O\s{3}R\s{3}C\s{3}A|FINAL SINGLE POINT ENERGY|Entering Gaussian System|SCF Done:|xtb version|Psi4:|Northwest Computational Chemistry|Welcome to Q-Chem|CP2K\||converged SCF energy/;
  /** 不是坐标，但认得出是什么。rows 是不空的各行。返回 { code, … } 或 null。 */
  function stranger(t, rows) {
    if (OUTPUT_MARK.test(t)) return { code: 'file:output' };
    const el = (s) => /^[A-Za-z]{1,2}\d*$/.test(s) && !!element(s);
    if (rows.length > 1 && el(rows[0]) && /^[A-Za-z]{1,2}\d*[\s,]+[A-Za-z]{0,2}\d+[\s,]+\S+$/.test(rows[1])) return { code: 'file:zmatrix' };
    // “NO reaction” 这种话不算：SMILES 后面还有字时，至少有一行要有括号、键或者环编号
    const list = smilesList(rows);
    return list && list.count === rows.length && (rows.every((s) => !/\s/.test(s)) || rows.some((s) => /[=#()[\]@/\\\d]/.test(s.split(/\s+/)[0]))) ? list : null;
  }
  /** 一行一个 SMILES，后面可以跟名字（.smi）。开头像 SMILES 的有几行就算几个，一个都没有是 null。 */
  function smilesList(rows) {
    const hits = rows.map((s) => s.split(/\s+/)).filter(([a]) => /[A-Za-z]/.test(a) && SMILES_TOKENS.test(a));
    return hits.length ? { code: 'file:smiles', smiles: hits[0][0], name: hits[0].slice(1).join(' '), count: hits.length } : null;
  }
  /** 一看就知道是什么、但这里不读的文件。 */
  const foreign = (t) => (/^@<TRIPOS>/m.test(t) ? 'file:mol2' : /^\s*(?:InChI=)?1S?\/[A-Z][A-Za-z\d.]*(?:\/|\s*$)/.test(t) ? 'file:inchi'
    : /^_atom_site\.(?:Cartn_x|group_PDB)\b/m.test(t) ? 'file:mmcif' : /\[Molden Format\]/i.test(t) ? 'file:molden' : '');

  function readPdb(t) {
    const frames = [], lines = t.split('\n');
    let cur = [], cell = null, dummies = 0;
    const flush = () => { if (cur.length) frames.push({ atoms: cur, cell, energy: null, comment: '' }); cur = []; };
    lines.forEach((line, i) => {
      if (line.startsWith('CRYST1')) {
        const v = [line.slice(6, 15), line.slice(15, 24), line.slice(24, 33), line.slice(33, 40), line.slice(40, 47), line.slice(47, 54)].map(num);
        if (v.every(Number.isFinite) && v[0] > 1.5) cell = cellFromParams(...v); // 有的程序写 1 1 1 当“没有晶胞”
      } else if (/^(ATOM  |HETATM)/.test(line)) {
        const el = element(line.slice(76, 78).trim()) || element(line.slice(12, 16).trim().replace(/^\d+/, ''));
        const xyz = [line.slice(30, 38), line.slice(38, 46), line.slice(46, 54)].map(num);
        if (!xyz.every(Number.isFinite)) throw badLine('pdb:line', lines, i);
        if (el) cur.push(atom(el, ...xyz)); else dummies++; // 水模型的虚拟位点（EP、LP）之类：不是原子
      } else if (/^(ENDMDL|END\b)/.test(line)) flush();
    });
    flush();
    return { frames, energyUnit: 'eh', notes: dummies ? ['dummies'] : [], dummies };
  }

  function readMol(t) {
    const frames = [], all = t.split('\n');
    const int = (s) => (/^\s*\d+\s*$/.test(s) ? Number(s) : NaN);
    for (let from = 0, end; from < all.length; from = end + 1) { // SDF 里每个分子以 $$$$ 结尾
      for (end = from; end < all.length && !/^\$\$\$\$\s*$/.test(all[end]); end++);
      const block = all.slice(from, end), ci = block.findIndex((l) => /V2000\s*$/.test(l)), top = from + ci + 1;
      if (ci < 0) { if (block.some((l) => /V3000/.test(l))) throw fail('mol:v3000'); continue; }
      const na = int(all[top - 1].slice(0, 3)), nb = int(all[top - 1].slice(3, 6));
      if (!Number.isFinite(na) || !Number.isFinite(nb)) throw badLine('mol:line', all, top - 1);
      if (end - top < na + nb) throw fail('mol:count', { line: top, want: na + nb, got: Math.max(0, end - top) });
      const atoms = [], bondList = [];
      for (let k = top; k < top + na; k++) {
        const l = all[k], sym = l.slice(31, 34).trim(), xyz = [l.slice(0, 10), l.slice(10, 20), l.slice(20, 30)].map(num);
        if (!xyz.every(Number.isFinite)) throw badLine('mol:line', all, k);
        const el = /^[DT]$/.test(sym) ? 'H' : Object.hasOwn(ZOF, sym) ? sym : ''; // 氘、氚是氢；R#、A、Q、* 不是元素，不能当成碳
        if (!el) throw badLine('mol:atom', all, k, { text: sym || '?' });
        atoms.push(atom(el, ...xyz));
      }
      for (let k = top + na; k < top + na + nb; k++) {
        const b = [0, 3, 6].map((c) => int(all[k].slice(c, c + 3)));
        if (!b.every(Number.isFinite) || b[0] < 1 || b[1] < 1 || b[0] > na || b[1] > na) throw badLine('mol:line', all, k);
        bondList.push([b[0] - 1, b[1] - 1, b[2]]);
      }
      let charge = 0;
      for (const l of all.slice(top + na + nb, end)) {
        if (!l.startsWith('M  CHG')) continue;
        const v = l.slice(9).trim().split(/\s+/).map(Number);
        for (let k = 1; k < v.length; k += 2) charge += v[k] || 0;
      }
      const flat = atoms.every((a) => Math.abs(a.z) < 1e-4) && !/^.{20}3D/.test(block[1] || ''); // 标着 3D 的（苯、水）本来就是平的
      const energy = /energy[^\n]*?(-?\d+\.\d+)/i.exec(block.join('\n'))?.[1];
      frames.push({ atoms, cell: null, energy: energy ? Number(energy) : null, comment: (block[0] || '').trim(), bonds: bondList, charge, flat, ...(flat ? { molblock: `${block.join('\n')}\n` } : {}) });
    }
    return { frames, energyUnit: 'eh' };
  }

  // CIF：晶胞、对称操作（x,y,z 形式）、原子（分数坐标），按操作展开到整个晶胞、去重。
  function symop(s) {
    const parts = String(s).replace(/['"\s]/g, '').toLowerCase().split(',');
    if (parts.length !== 3) return null;
    const rows = parts.map((p) => {
      const r = [0, 0, 0, 0];
      // Match each term in full. A partially parsed operation must not create a different crystal.
      const re = /([+-]?)(?:(\d*\.?\d+(?:\/\d+)?)(?:\*?([xyz]))?|([xyz]))/y;
      if (!p) return null;
      while (re.lastIndex < p.length) {
        const start = re.lastIndex, m = re.exec(p);
        if (!m || (start && !m[1])) return null;
        const sign = m[1] === '-' ? -1 : 1;
        const v = m[2] ? (m[2].includes('/') ? m[2].split('/').reduce((a, b) => a / b) : Number(m[2])) : 1;
        if (!Number.isFinite(v)) return null;
        if (m[3] || m[4]) r['xyz'.indexOf(m[3] || m[4])] += sign * v;
        else r[3] += sign * v;
      }
      return r;
    });
    return rows.every(row => row && row.slice(0, 3).every(Number.isInteger)) && Math.abs(det3(rows)) === 1 ? rows : null;
  }
  const CIF_OPS = ['_symmetry_equiv_pos_as_xyz', '_space_group_symop_operation_xyz', '_space_group_symop.operation_xyz'];
  /** 拆成表（loop_）和单个的标签。每一行记着自己在原文第几行（at，从 0 数）。引号里可以有空格，; 开头的几行是一整段文字。 */
  function cifLoops(t) {
    const lines = t.replace(/\r/g, '').split('\n'), loops = [], tags = {};
    const blocks = lines.filter(s => /^\s*data_/i.test(s)).length;
    if (blocks > 1) throw fail('cif:blocks', { count: blocks });
    const prose = (i) => { let j = i + 1; while (j < lines.length && lines[j][0] !== ';') j++; return j; }; // 这段文字到哪一行结束
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].trim();
      if (lines[i][0] === ';') { i = prose(i); continue; }
      if (/^loop_/i.test(l)) {
        const head = [];
        let j = i + 1;
        while (j < lines.length) {
          const s = lines[j].trim();
          if (s.startsWith('_')) head.push(s.split(/\s+/)[0].toLowerCase());
          else if (s && !s.startsWith('#')) break;
          j++;
        }
        if (!head.length || new Set(head).size !== head.length) throw badLine('cif:loop', lines, i);
        const rows = [];
        let buf = [], at = j;
        const push = (v, k) => { if (!buf.length) at = k; buf.push(v); if (buf.length === head.length) { rows.push(Object.assign(buf, { at })); buf = []; } };
        while (j < lines.length) {
          const s = lines[j].trim();
          if (lines[j][0] === ';') { push('', j); j = prose(j) + 1; continue; }
          if (s.startsWith('_') || /^loop_|^data_|^stop_/i.test(s)) break;
          for (const token of s.match(/'(?:[^']|'(?=\S))*'(?=\s|$)|"(?:[^"]|"(?=\S))*"(?=\s|$)|\S+/g) || []) {
            if (token.startsWith('#')) break;
            push(token.replace(/^['"]|['"]$/g, ''), j);
          }
          j++;
        }
        // 没写完的表：和结构无关的（键长表之类）不管，原子和对称操作的不能少一格
        if (buf.length && head.some((x) => x.startsWith('_atom_site_fract') || CIF_OPS.includes(x))) throw badLine('cif:cut', lines, at);
        loops.push({ head, rows });
        i = j - 1;
      } else if (l.startsWith('_')) {
        const m = /^(\S+)\s+(.+)$/.exec(l);
        if (m) {
          const key = m[1].toLowerCase();
          if (Object.hasOwn(tags, key) && /^_(cell|space_group|symmetry)/.test(key)) throw fail('cif:cell', { what: key });
          tags[key] = m[2].replace(/\s+#.*$/, '').trim().replace(/^['"]|['"]$/g, '');
        }
      }
    }
    return { loops, tags, lines };
  }
  function readCif(t) {
    const { loops, tags, lines } = cifLoops(t);
    const keys = ['_cell_length_a', '_cell_length_b', '_cell_length_c', '_cell_angle_alpha', '_cell_angle_beta', '_cell_angle_gamma'], p = keys.map((k) => num(tags[k]));
    const wrong = p.findIndex((v, i) => !(v > 0) || (i > 2 && v >= 180));
    if (wrong >= 0) throw fail('cif:cell', { what: keys[wrong] });
    const cell = cellFromParams(...p);
    if (!Number.isFinite(det3(cell)) || det3(cell) <= 0) throw fail('cif:cell', { what: '_cell_angle_*' });
    const isOp = h => CIF_OPS.includes(h);
    const opLoops = loops.filter(L => L.head.some(isOp));
    if (opLoops.length > 1) throw fail('cif:symmetry');
    const [opLoop] = opLoops;
    let ops = [];
    if (opLoop) {
      const k = opLoop.head.findIndex(isOp);
      if (opLoop.rows.length > 192) throw fail('cif:symmetry');
      ops = opLoop.rows.map((r) => symop(r[k])).filter(Boolean);
    }
    const groups = ['_space_group_it_number', '_symmetry_int_tables_number', '_space_group_name_h-m_alt',
      '_space_group_name_h-m', '_symmetry_space_group_name_h-m', '_space_group_name_hall', '_symmetry_space_group_name_hall'];
    const nonP1 = groups.some(k => tags[k] && !/^(?:1|p\s*1)$/i.test(tags[k]));
    const hasIdentity = ops.some(op => op.every((r, i) => r.every((v, j) => v === (i === j ? 1 : 0))));
    let lossy = (nonP1 && ops.length < 2) || Object.keys(tags).some(isOp) ||
      (opLoop && (!hasIdentity || ops.length !== opLoop.rows.length));
    if (!ops.length) ops = [symop('x,y,z')];
    const sites = loops.filter(L => L.head.includes('_atom_site_fract_x'));
    if (sites.length !== 1) throw fail(sites.length ? 'cif:tables' : 'cif:sites');
    const [at] = sites;
    const col = (n) => at.head.indexOf(n);
    const ix = col('_atom_site_fract_x'), iy = col('_atom_site_fract_y'), iz = col('_atom_site_fract_z');
    const it = col('_atom_site_type_symbol'), il = col('_atom_site_label');
    const occ = ['_atom_site_occupancy', '_atom_site.occupancy'].map(col).filter(i => i >= 0);
    if (iy < 0 || iz < 0 || (it < 0 && il < 0)) throw fail('cif:sites');
    const atoms = [], fractions = [];
    let partial = 0;
    for (const r of at.rows) {
      // Allow oxidation labels (Fe3+) or, in the absence of a symbol column, numbered labels (Fe1).
      const symbol = it >= 0 ? /^([A-Z][a-z]?)(?:\d*[+-]|[+-]\d*)?$/.exec(r[it]) : /^([A-Z][a-z]?)(?:[_-]?\d+)?$/.exec(r[il]);
      const el = symbol?.[1];
      const f = [ix, iy, iz].map(i => num(r[i]));
      if (!Object.hasOwn(ZOF, el) || !f.every(Number.isFinite)) throw badLine('cif:site', lines, r.at);
      if (occ.some(i => num(r[i]) !== 1)) partial++;
      const first = atoms.length;
      for (const op of ops) {
        const g = op.map((row) => wrap01(row[0] * f[0] + row[1] * f[1] + row[2] * f[2] + row[3]));
        // A special position repeats within one orbit. Two distinct input rows must never silently merge.
        const dup = fractions.findIndex(a => a.every((x, i) => Math.abs(x - g[i] - Math.round(x - g[i])) < 1e-5));
        if (dup < 0) { fractions.push(g); atoms.push(atom(el, ...fracToCart(g, cell))); }
        else if (dup < first) lossy = true;
      }
    }
    return { frames: [{ ...(partial || lossy ? { crystalWarning: true } : {}), atoms, cell, energy: null, comment: tags._chemical_formula_sum || tags['_chemical_name_common'] || '' }], energyUnit: 'eh', partial, ops: ops.length };
  }

  function readPoscar(t) {
    const lines = t.trimEnd().split('\n');
    const fields = i => (lines[i] || '').trim().split(/\s+/);
    const scale = fields(1).map(num);
    const raw = [2, 3, 4].map(i => fields(i).map(num));
    if (![1, 3].includes(scale.length) || !scale.every(x => Number.isFinite(x) && x !== 0) || (scale.length === 3 && scale.some(x => x < 0))) throw badLine('poscar:cell', lines, 1);
    const bent = raw.findIndex(v => v.length !== 3 || !v.every(Number.isFinite));
    if (bent >= 0) throw badLine('poscar:cell', lines, 2 + bent);
    // A single negative number specifies a target volume. Cartesian coordinates use the same factors as the cell.
    if (scale[0] < 0) scale[0] = Math.cbrt(-scale[0] / Math.abs(det3(raw)));
    const applyScale = v => v.map((x, i) => x * (scale[i] ?? scale[0]));
    const cell = raw.map(applyScale);
    if (!Number.isFinite(det3(cell)) || !det3(cell)) throw badLine('poscar:cell', lines, 4);
    const legacy = fields(5).every(s => /^\d+$/.test(s));
    const names = fields(legacy ? 0 : 5);
    const counts = fields(legacy ? 5 : 6);
    if (!names.every(s => Object.hasOwn(ZOF, s))) throw badLine('poscar:atoms', lines, legacy ? 0 : 5);
    if (names.length !== counts.length || !counts.every(n => /^\d+$/.test(n) && Number(n) > 0)) throw badLine('poscar:atoms', lines, legacy ? 5 : 6);
    let k = legacy ? 6 : 7;
    const selective = /^\s*s(?:elective(?:\s+dynamics)?)?\s*$/i.test(lines[k]);
    if (selective) k++;
    const mode = (lines[k++] || '').trim();
    if (!/^(?:d(?:irect)?|c(?:artesian)?|k(?:points)?)$/i.test(mode)) throw badLine('poscar:mode', lines, k - 1);
    const direct = /^d/i.test(mode);
    const count = counts.reduce((sum, n) => sum + Number(n), 0);
    if (count > lines.length - k) throw fail('poscar:count', { want: count, got: lines.length - k });
    // Keep legacy input and velocities viewable but do not submit guessed species or unsupported constraints.
    let lossy = legacy || count !== lines.length - k;
    const atoms = [];
    counts.forEach((c, s) => {
      for (let q = 0; q < Number(c); q++) {
        const f = fields(k++);
        const v = f.slice(0, 3).map(num);
        const end = selective ? 6 : 3;
        if (v.length !== 3 || !v.every(Number.isFinite) ||
            (f.length !== end && !(f.length === end + 1 && f[end] === names[s]))) throw badLine('poscar:line', lines, k - 1);
        const a = atom(names[s], ...(direct ? fracToCart(v, cell) : applyScale(v)));
        if (selective) {
          const flags = f.slice(3, 6).map(x => x.toUpperCase());
          if (!flags.every(x => x === 'T' || x === 'F')) throw badLine('poscar:line', lines, k - 1);
          if (flags.every(x => x === 'F')) a.frozen = true;
          else if (flags.includes('F')) lossy = true;
        }
        atoms.push(a);
      }
    });
    return { frames: [{ ...(lossy ? { crystalWarning: true } : {}), atoms, cell, energy: null, comment: lines[0].trim() }], energyUnit: 'eh' };
  }

  function readGjf(t) {
    if (!/^[^\S\n]*#/m.test(t)) return readXyz(t); // 没有 # 那一行：只抄了坐标
    const lines = t.replace(/\r/g, '').split('\n'), full = (k) => k < lines.length && !!lines[k].trim();
    let i = 0;
    while (i < lines.length && (lines[i].trim().startsWith('%') || !lines[i].trim())) i++;
    while (full(i)) i++; // route
    i++;
    while (full(i)) i++; // title
    i++;
    if (!full(i)) throw fail('gjf:empty'); // Geom=AllCheck：结构在 .chk 里
    const cm = lines[i].trim().split(/[\s,]+/).map(num);
    if (!Number.isInteger(cm[0]) || !Number.isInteger(cm[1]) || cm[1] < 1) throw badLine('gjf:charge', lines, i);
    const atoms = [], cellRows = [];
    for (i++; full(i); i++) {
      const f = dotRow(lines[i]).trim().split(/[\s,]+/), nums = f.slice(1).map(num);
      if (/^tv$/i.test(f[0])) { if (!nums.slice(0, 3).every(Number.isFinite) || nums.length < 3) throw badLine('gjf:line', lines, i); cellRows.push(nums.slice(0, 3)); continue; }
      if (!atoms.length && f.length === 1 && element(f[0])) throw badLine('file:zmatrix', lines, i); // 第一个原子后面没有数：内坐标都这样开头
      const el = element(f[0].replace(/\(.*$/, '').replace(/-.*$/, ''));
      const freeze = nums.length >= 4 && /^(?:0|-1)$/.test(f[1]) ? nums.shift() : 0;
      if (!el || nums.length < 3 || !nums.slice(0, 3).every(Number.isFinite)) throw badLine('gjf:line', lines, i);
      atoms.push(atom(el, nums[0], nums[1], nums[2], freeze === -1 ? { frozen: true } : null));
    }
    return { frames: [{ atoms, cell: cellRows.length === 3 ? cellRows : null, energy: null, comment: '' }], energyUnit: 'eh', charge: cm[0], mult: cm[1] };
  }

  function readOrca(t) {
    const lines = t.split('\n'), top = lines.findIndex((l) => /^\s*\*\s*[a-z]/i.test(l));
    if (top < 0) throw fail('orca:none');
    const kind = /^\s*\*\s*([a-z]+)/i.exec(lines[top])[1].toLowerCase();
    if (/file$/.test(kind)) throw badLine('orca:file', lines, top, { text: clip(lines[top].trim().split(/\s+/).pop()) }); // * xyzfile 0 1 a.xyz
    if (/^(?:int|internal|gzmt)$/.test(kind)) throw badLine('file:zmatrix', lines, top);
    const cm = /^\s*\*\s*xyz\s+([-+]?\d+)\s+(\d+)/i.exec(lines[top]);
    if (!cm) throw badLine('orca:charge', lines, top);
    const atoms = [];
    for (let k = top + 1; k < lines.length; k++) {
      const s = lines[k].trim();
      if (s[0] === '*') return { frames: [{ atoms, cell: null, energy: null, comment: '' }], energyUnit: 'eh', charge: Number(cm[1]), mult: Number(cm[2]) };
      if (!s || s[0] === '#') continue;
      const r = /^\S+:/.test(s) ? null : coordRow(s); // “C:” 是只有基函数的鬼原子，不能当成真的碳
      if (!r) throw badLine('orca:line', lines, k);
      atoms.push(rowAtom(r));
    }
    throw badLine('orca:end', lines, top);
  }

  /** ChemDraw CDXML：节点（原子，2D 坐标）和键 → V2000 mol 块（2D，交给 RDKit 补氢、出 SMILES，再生成 3D）。
      缩写基团（Fragment / Nickname，比如 OMe、Ph）不展开，返回 skipped 计数。 */
  function cdxmlToMol(t) {
    const nodes = [], ids = new Map(), bondsOut = [];
    let skipped = 0;
    const attr = (s, k) => (new RegExp(`\\b${k}="([^"]*)"`).exec(s) || [])[1];
    // 只取最外层 fragment 里的 n（嵌套在 Nickname 里的子片段跳过）
    const depthRe = /<(\/?)(fragment|n|b)\b([^>]*?)(\/?)>/gi;
    let m, inNick = 0;
    const stack = [];
    while ((m = depthRe.exec(t))) {
      const [, close, tag, attrs, self] = m;
      const tg = tag.toLowerCase();
      if (close) { if (tg === 'n') { const top = stack.pop(); if (top === 'nick') inNick--; } continue; }
      if (tg === 'n') {
        const type = attr(attrs, 'NodeType') || '';
        const nick = /Fragment|Nickname|GenericNickname|Unspecified/i.test(type);
        if (!self) { stack.push(nick ? 'nick' : 'n'); if (nick) inNick++; }
        if (inNick > (nick && !self ? 1 : 0)) continue;
        const p = (attr(attrs, 'p') || '').split(/\s+/).map(Number);
        if (p.length < 2 || !p.every(Number.isFinite)) continue;
        if (nick) skipped++;
        const z = Number(attr(attrs, 'Element') || 6);
        ids.set(attr(attrs, 'id'), nodes.length);
        nodes.push({ el: nick ? 'C' : SYMBOLS[z - 1] || 'C', x: p[0] / 14.4, y: -p[1] / 14.4, charge: Number(attr(attrs, 'Charge') || 0), nick });
      } else if (tg === 'b') {
        if (inNick) continue;
        const b = ids.get(attr(attrs, 'B')), e = ids.get(attr(attrs, 'E'));
        const order = attr(attrs, 'Order') || '1';
        if (b != null && e != null) bondsOut.push([b, e, order === '2' ? 2 : order === '3' ? 3 : order === '1.5' ? 4 : 1]);
      }
    }
    if (!nodes.length) throw fail('cdxml:empty');
    const L = ['', '  MolAstria workbench (from CDXML)', '', `${String(nodes.length).padStart(3)}${String(bondsOut.length).padStart(3)}  0  0  0  0  0  0  0  0999 V2000`];
    for (const n of nodes) L.push(`${n.x.toFixed(4).padStart(10)}${n.y.toFixed(4).padStart(10)}${'0.0000'.padStart(10)} ${n.el.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`);
    for (const [a, b, o] of bondsOut) L.push(`${String(a + 1).padStart(3)}${String(b + 1).padStart(3)}${String(o).padStart(3)}  0`);
    const ch = nodes.map((n, i) => [i + 1, n.charge]).filter(([, c]) => c);
    for (let k = 0; k < ch.length; k += 8) L.push(`M  CHG${String(Math.min(8, ch.length - k)).padStart(3)}${ch.slice(k, k + 8).map(([i, c]) => `${String(i).padStart(4)}${String(c).padStart(4)}`).join('')}`);
    L.push('M  END');
    return { molblock: L.join('\n') + '\n', atoms: nodes.length, bonds: bondsOut.length, skipped };
  }

  /** 读任何一种支持的格式。返回 { format, frames, energyUnit, charge?, mult?, notes: [代号] }；读不了就抛错（代号见 explain()）。
      CDXML 返回 { format, molblock }（要先变成 3D）。 */
  function parseAny(text, name = '') {
    const t = plainText(text);
    if (!t.trim()) throw fail('file:empty');
    const other = foreign(t), smi = /\.smi(?:les)?$/i.test(name) && smilesList(t.split('\n').map((s) => s.trim()).filter(Boolean));
    if (other) throw fail(other);
    if (smi) throw fail(smi.code, smi);
    const format = detectFormat(t, name);
    if (format === 'cube') throw fail('file:cube');
    if (format === 'cdxml') {
      const c = cdxmlToMol(t);
      if (c.skipped) throw fail('cdxml:label', { count: c.skipped }); // OMe、Ph 这类缩写不会展开，当成一个碳就是另一个分子了
      return { format, ...c, frames: [] };
    }
    const r = { xyz: readXyz, pdb: readPdb, mol: readMol, cif: readCif, poscar: readPoscar, gjf: readGjf, orca: readOrca }[format](t);
    r.format = format;
    r.notes = r.notes || [];
    if (!r.frames.length || !r.frames[0].atoms.length) throw fail(`${format}:empty`);
    // 最后一道：不管上面哪个读法漏了什么，坐标不是数的原子不出这个门
    if (!r.frames.every((f) => f.atoms.every((a) => Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z)))) throw fail('file:nan');
    if (r.charge === undefined && Number.isInteger(r.frames[0].charge)) r.charge = r.frames[0].charge; // MOL 的 M  CHG
    if (r.frames.length > 1 && r.frames.some((f) => f.atoms.length !== r.frames[0].atoms.length)) r.notes.push('ragged');
    if (r.partial) r.notes.push('partial-occupancy');
    if (r.frames[0].flat) r.notes.push('flat');
    return r;
  }

  // ── 读不了的时候说什么 ────────────────────────────────────────────────
  // 代号 → [中文, English]：哪里不对、在哪一行、怎么办。工作台和代码台共用这一份；tools/workbench-test.mjs 查每个抛出的代号都在这里。
  const lineOf = (x) => [x.line ? `第 ${x.line} 行` : '有一行', x.line ? `Line ${x.line}` : 'One line'];
  const saying = (x) => [x.text ? `“${x.text}”` : '空的', x.text ? `“${x.text}”` : 'empty'];
  const cannot = (tail) => (x) => [`${lineOf(x)[0]}读不懂：${saying(x)[0]}。${tail[0]}`, `${lineOf(x)[1]} cannot be read: ${saying(x)[1]}. ${tail[1]}`];
  const CUT = ['文件可能被截断了，请重新下载或导出。', 'The file may be cut off; download or export it again.'];
  const CELL_FIRST = ['先载入一个晶体，或者在“晶体与表面”里给它加一个盒子。', 'Load a crystal first, or give it a box under “Crystals”.'];
  const WHY = {
    'file:empty': () => ['这里面是空的，换一个文件。', 'This is empty. Choose another file.'],
    'file:binary': () => ['这是二进制文件（.chk、.gbw、图片之类），不是文字。请打开程序的输出（.log、.out）或结构文件（.xyz、.cif、.mol）。', 'This is a binary file (.chk, .gbw, an image), not text. Open the program’s output (.log, .out) or a structure file (.xyz, .cif, .mol).'],
    'file:mol2': () => ['MOL2 这里不读：在原来的软件里另存为 MOL、SDF 或 XYZ。', 'MOL2 is not read here: save it as MOL, SDF or XYZ in the program it came from.'],
    'file:mmcif': () => ['这是生物大分子的 mmCIF，这里不读：从 RCSB 下载它的 PDB 格式。', 'This is a macromolecular mmCIF, which is not read here: download the PDB format from RCSB.'],
    'file:inchi': () => ['这是 InChI，不是坐标。把它贴进写名字或 SMILES 的框，会去 PubChem 查出结构。', 'This is an InChI, not coordinates. Paste it into the box for names and SMILES to look the structure up on PubChem.'],
    'file:smiles': () => ['这是 SMILES，不是坐标。先用它生成三维结构，再读坐标。', 'This is a SMILES, not coordinates. Build a 3D structure from it first, then load the coordinates.'],
    'file:zmatrix': (x) => [`${lineOf(x)[0]}起是内坐标（Z 矩阵），这里只读直角坐标。用 Open Babel 或 GaussView 转成 XYZ。`, `From line ${x.line || 1} on this is a Z-matrix; only Cartesian coordinates are read. Convert it to XYZ with Open Babel or GaussView.`],
    'file:output': () => ['这是程序的输出，里面没有认得出的结构。打开印了坐标的那一份，或者一个 XYZ 文件。', 'This is a program output with no geometry that can be read. Open one that prints the coordinates, or an XYZ file.'],
    'file:cube': () => ['这是 cube（格点数据），不是结构文件。在计算工作台的“结构”页打开它，会画出等值面。', 'This is a cube (grid data), not a structure file. Open it on the Workbench’s Structure tab to draw the isosurface.'],
    'file:molden': () => ['这是 Molden 文件（轨道）。在计算工作台的“结构”页打开它。', 'This is a Molden file (orbitals). Open it on the Workbench’s Structure tab.'],
    'file:nan': () => ['有原子的坐标不是数，没有读入。打开文件看看是不是缺了一格。', 'Some atom has a coordinate that is not a number, so nothing was read. Check the file for a missing column.'],
    'file:unknown': (x) => [`没认出坐标。${x.line ? `${lineOf(x)[0]}是${saying(x)[0]}。` : ''}能读 XYZ、PDB、MOL / SDF、CIF、POSCAR、Gaussian 和 ORCA 的输入；自己写的话，一行一个原子：元素 x y z。`, `No coordinates recognised. ${x.line ? `${lineOf(x)[1]} reads ${saying(x)[1]}. ` : ''}XYZ, PDB, MOL / SDF, CIF, POSCAR and Gaussian or ORCA inputs can be read; by hand, write one atom per line: element x y z.`],
    'xyz:line': cannot(['每行要有元素和三个数（x y z）。', 'Each line needs an element and three numbers (x y z).']),
    'xyz:count': (x) => [`第 ${x.line} 行${x.frame > 1 ? `（第 ${x.frame} 帧）` : ''}写着 ${x.want} 个原子，后面有 ${x.got} 行坐标。${x.got < x.want ? `补上缺的原子，或者把 ${x.want} 改成 ${x.got}` : `把 ${x.want} 改成 ${x.got}，或者删掉多出来的行`}。`, `Line ${x.line}${x.frame > 1 ? ` (frame ${x.frame})` : ''} says ${x.want} atoms, but ${x.got} coordinate lines follow. ${x.got < x.want ? `Add the missing atoms, or change ${x.want} to ${x.got}` : `Change ${x.want} to ${x.got}, or delete the extra lines`}.`],
    'pdb:line': cannot(['PDB 的 x、y、z 要在第 31–54 列，请重新导出这个文件。', 'PDB needs x, y and z in columns 31–54; export the file again.']),
    'pdb:empty': () => ['这个 PDB 里没有原子（没有 ATOM 或 HETATM 行）。请重新下载或导出。', 'This PDB has no atoms (no ATOM or HETATM lines). Download or export it again.'],
    'mol:v3000': () => ['这是 V3000 的 MOL，这里只读 V2000：另存为 V2000 的 MOL、SDF 或者 XYZ。', 'This is a V3000 MOL; only V2000 is read here. Save it as a V2000 MOL or SDF, or as XYZ.'],
    'mol:line': cannot(CUT),
    'mol:atom': (x) => [`${lineOf(x)[0]}的“${x.text}”不是元素，可能是 R 基团或者查询原子。换成真正的原子再导出。`, `“${x.text}” on line ${x.line || 1} is not an element; it may be an R group or a query atom. Replace it with a real atom and export again.`],
    'mol:count': (x) => [`第 ${x.line} 行写着原子和键一共 ${x.want} 行，后面只有 ${x.got} 行。${CUT[0]}`, `Line ${x.line} announces ${x.want} atom and bond lines, but only ${x.got} follow. ${CUT[1]}`],
    'mol:empty': () => ['这个 MOL / SDF 里没有原子表（找不到写着 V2000 的那一行）。请重新导出。', 'This MOL / SDF has no atom table (no line ending in V2000). Export it again.'],
    'mol:big': () => ['MOL 最多装 999 个原子和 999 根键，改用 XYZ 或 PDB。', 'A MOL file holds at most 999 atoms and 999 bonds. Use XYZ or PDB.'],
    'cif:cell': (x) => [`晶胞参数 ${x.what || '_cell_*'} 缺了、重复了或者不对。六个都要有：_cell_length_a、b、c 和 _cell_angle_alpha、beta、gamma。`, `The cell parameter ${x.what || '_cell_*'} is missing, repeated or wrong. All six are needed: _cell_length_a, b, c and _cell_angle_alpha, beta, gamma.`],
    'cif:sites': () => [`这个 CIF 有晶胞，没有原子坐标（_atom_site_fract_x、y、z 那张表）。${CUT[0]}`, `This CIF has a cell but no atom coordinates (the _atom_site_fract_x, y, z table). ${CUT[1]}`],
    'cif:empty': () => WHY['cif:sites'](),
    'cif:site': (x) => [`${lineOf(x)[0]}的原子读不懂：${saying(x)[0]}。要有元素符号和三个分数坐标；没定出位置的原子（写成 ?）先删掉。`, `The atom on line ${x.line || 1} cannot be read: ${saying(x)[1]}. It needs an element symbol and three fractional coordinates; delete atoms whose position is given as “?”.`],
    'cif:cut': (x) => [`${lineOf(x)[0]}没有写完：${saying(x)[0]}。${CUT[0]}`, `${lineOf(x)[1]} is incomplete: ${saying(x)[1]}. ${CUT[1]}`],
    'cif:loop': (x) => [`${lineOf(x)[0]}的 loop_ 下面没有列名，或者有两列同名。用 VESTA 或 Mercury 重新导出。`, `The loop_ on line ${x.line || 1} has no column names, or two with the same name. Export it again from VESTA or Mercury.`],
    'cif:tables': () => ['这个 CIF 里有两张原子表，不知道该用哪一张。删掉一张再打开。', 'This CIF has two atom tables and it is unclear which one to use. Delete one and open it again.'],
    'cif:blocks': (x) => [`这个 CIF 里有 ${x.count || '好几'} 个结构（data_ 段），一次只能读一个。留下要用的那一段，另存后再打开。`, `This CIF holds ${x.count || 'several'} structures (data_ blocks); one can be read at a time. Keep the block you need, save it and open that.`],
    'cif:symmetry': () => ['对称操作有两张表，或者超过了 192 个。用 VESTA 导出成 P1 再打开。', 'There are two symmetry tables, or more than 192 operations. Export the crystal as P1 from VESTA and open that.'],
    'cif:nocell': () => [`CIF 要有晶胞。${CELL_FIRST[0]}`, `A CIF needs a cell. ${CELL_FIRST[1]}`],
    'poscar:cell': cannot(['POSCAR 第 2 行是缩放系数，第 3–5 行是三条晶格矢量，每行三个数。', 'In a POSCAR, line 2 is the scale and lines 3–5 are the three lattice vectors, three numbers each.']),
    'poscar:atoms': cannot(['第 6 行写元素符号，第 7 行写每种有几个，两行要对得上。', 'Line 6 lists the element symbols and line 7 how many of each; the two must match.']),
    'poscar:mode': (x) => [`${lineOf(x)[0]}应该是 Direct 或 Cartesian，现在是${saying(x)[0]}。`, `${lineOf(x)[1]} should be Direct or Cartesian, but it is ${saying(x)[1]}.`],
    'poscar:count': (x) => [`第 7 行一共写着 ${x.want} 个原子，后面只有 ${x.got} 行坐标。补上缺的行，或者改第 7 行。`, `Line 7 adds up to ${x.want} atoms, but only ${x.got} coordinate lines follow. Add the missing lines or correct line 7.`],
    'poscar:line': cannot(['每行三个数；写了 Selective dynamics 的话，后面再跟三个 T 或 F。', 'Each line needs three numbers, followed by three T or F flags if Selective dynamics is set.']),
    'poscar:nocell': () => [`POSCAR 要有晶胞。${CELL_FIRST[0]}`, `A POSCAR needs a cell. ${CELL_FIRST[1]}`],
    'gjf:charge': (x) => [`${lineOf(x)[0]}应该是电荷和多重度（比如 0 1），现在是${saying(x)[0]}。标题的前后各要空一行。`, `${lineOf(x)[1]} should be the charge and multiplicity (such as 0 1), but it is ${saying(x)[1]}. Leave one blank line before and after the title.`],
    'gjf:line': cannot(['每行要有元素和三个数（x y z）。', 'Each line needs an element and three numbers (x y z).']),
    'gjf:empty': () => ['这份 Gaussian 输入里没有坐标（用 Geom=Check 时坐标在 .chk 里）。请打开那次计算的输出（.log）。', 'This Gaussian input holds no coordinates (with Geom=Check they are in the .chk). Open the output (.log) of that job instead.'],
    'orca:none': () => ['这份 .inp 里没有 ORCA 的坐标段（* xyz 0 1 到单独一行 *）。别的程序的输入，请先转成 XYZ。', 'This .inp has no ORCA coordinate block (* xyz 0 1 down to a line with *). Convert inputs of other programs to XYZ first.'],
    'orca:file': (x) => [`坐标在另一个文件里：${x.text || ''}。打开那个文件。`, `The coordinates are in another file: ${x.text || ''}. Open that file.`],
    'orca:charge': (x) => [`${lineOf(x)[0]}的 * xyz 后面要写电荷和多重度，比如 * xyz 0 1。`, `${lineOf(x)[1]}: * xyz must be followed by the charge and multiplicity, such as * xyz 0 1.`],
    'orca:line': cannot(['每行要有元素和三个数（x y z）；鬼原子（C:）和虚原子（DA）先删掉。', 'Each line needs an element and three numbers (x y z); delete ghost atoms (C:) and dummies (DA) first.']),
    'orca:empty': () => ['ORCA 的坐标段（* xyz 0 1 到 *）里没有原子。把坐标写进去再打开。', 'The ORCA coordinate block (* xyz 0 1 down to *) has no atoms. Put the coordinates in and open it again.'],
    'orca:end': (x) => [`${lineOf(x)[0]}开始的坐标段没有结尾：最后一个原子下面要有单独一行 *。文件可能被截断了。`, `The coordinate block that starts on line ${x.line || 1} has no end: a line with * must follow the last atom. The file may be cut off.`],
    'cdxml:empty': () => ['这个 CDXML 里没有画分子。在 ChemDraw 里选中结构，再另存一次。', 'This CDXML contains no molecule. Select the structure in ChemDraw and save it again.'],
    'cdxml:label': (x) => [`图里有 ${x.count || '几'} 个缩写基团（OMe、Ph 之类），这里不会展开。在 ChemDraw 里选中它们，点 Structure → Expand Label，再另存一次。`, `The drawing has ${x.count || 'some'} abbreviated group${x.count === 1 ? '' : 's'} (such as OMe or Ph), which cannot be expanded here. Select them in ChemDraw, choose Structure → Expand Label and save again.`],
    'project:empty': () => ['项目文件里没有结构，换一个 .molastria.json。', 'The project file holds no structure. Choose another .molastria.json.'],
    'project:frame': () => ['项目文件里有一帧没有原子，文件可能损坏了，换一份备份。', 'A frame in the project file has no atoms. The file may be damaged; use a backup.'],
    'project:atom': () => ['项目文件里有原子缺元素或坐标，文件可能损坏了，换一份备份。', 'An atom in the project file lacks an element or a coordinate. The file may be damaged; use a backup.'],
    'project:cell': () => ['项目文件里的晶胞不对，文件可能损坏了，换一份备份。', 'A cell in the project file is not valid. The file may be damaged; use a backup.'],
    'preset:*': () => ['没有这个晶体预设，从列表里选一个。', 'There is no such preset crystal. Pick one from the list.'],
    'write:*': () => ['这种格式写不了，从列表里选一个。', 'That format cannot be written. Pick one from the list.'],
    'supercell:nocell': () => [`这个结构没有晶胞。${CELL_FIRST[0]}`, `This structure has no cell. ${CELL_FIRST[1]}`],
    'slab:nocell': () => ['切表面要先有晶胞：载入 CIF、POSCAR 或一个预设晶体。', 'Cutting a surface needs a cell: load a CIF, a POSCAR or a preset crystal.'],
    'slab:hkl': () => ['密勒指数 h、k、l 不能全是 0。', 'The Miller indices h, k and l cannot all be zero.'],
    'slab:basis': () => ['这个晶面指数太大，找不到面内的短格矢。换小一点的 h、k、l。', 'These Miller indices are too large to find short in-plane vectors. Use smaller h, k and l.'],
    'slab:v3': () => ['这个晶面指数太大，叠不出原子层。换小一点的 h、k、l。', 'These Miller indices are too large to stack layers. Use smaller h, k and l.'],
    'superpose:length': () => ['两个结构的原子数不一样，叠不到一起。先让两边的原子一一对应。', 'The two structures have different numbers of atoms and cannot be superposed. Give both the same atoms first.'],
    'idpp:count': () => ['两端的原子数不一样，补成同样的原子再试。', 'The two ends have different numbers of atoms. Give both the same atoms and try again.'],
    'idpp:geometry': () => ['请使用至少两个原子且坐标有限的结构。', 'Use at least two atoms with finite coordinates.'],
    'idpp:memory': () => ['两端距离表超过 128 MiB，请减小体系。', 'The endpoint distance tables exceed 128 MiB. Use a smaller structure.'],
    'idpp:options': () => ['请检查像数、迭代次数、弹簧常数和收敛阈值。', 'Check image count, iteration limit, spring constant and convergence tolerance.'],
    stopped: () => ['已停止。', 'Stopped.'],
  };
  /** 一个错误（或代号）→ [中文, English]；不是这个文件抛的就是 null。 */
  function explain(e) {
    const code = String((e && e.message) || e || ''), x = e && typeof e === 'object' ? e : {};
    const f = Object.hasOwn(WHY, code) ? WHY[code] : WHY[`${code.split(':')[0]}:*`] || (/^[a-z]+:empty$/.test(code) ? WHY['file:unknown'] : null);
    return f ? f(x) : null;
  }

  // ── 写格式 ────────────────────────────────────────────────────────────
  const f6 = (v) => v.toFixed(6).padStart(12);
  function writeXyz(frames, opts = {}) {
    return frames.map((fr, k) => {
      const parts = [];
      if (fr.cell) parts.push(`Lattice="${fr.cell.flat().map((v) => v.toFixed(6)).join(' ')}" Properties=species:S:1:pos:R:3 pbc="T T T"`);
      if (Number.isFinite(fr.energy)) parts.push(`energy=${fr.energy.toFixed(8)}`);
      const title = opts.title ? `${opts.title}${frames.length > 1 ? ` ${k + 1}/${frames.length}` : ''}` : (fr.comment || '').replace(/Lattice="[^"]*"|Properties=\S+|pbc="[^"]*"|energy=\S+/g, '').trim();
      if (title) parts.unshift(title);
      return `${fr.atoms.length}\n${parts.join(' ')}\n${fr.atoms.map((a) => `${a.el.padEnd(2)} ${f6(a.x)} ${f6(a.y)} ${f6(a.z)}`).join('\n')}\n`;
    }).join('');
  }
  function writePdb(frames, opts = {}) {
    const L = [`REMARK   1 ${String(opts.title || 'MolAstria workbench').slice(0, 60)}`];
    const fr0 = frames[0];
    if (fr0.cell) { const c = cellParams(fr0.cell); L.push(`CRYST1${c.a.toFixed(3).padStart(9)}${c.b.toFixed(3).padStart(9)}${c.c.toFixed(3).padStart(9)}${c.alpha.toFixed(2).padStart(7)}${c.beta.toFixed(2).padStart(7)}${c.gamma.toFixed(2).padStart(7)} P 1           1`); }
    frames.forEach((fr, k) => {
      if (frames.length > 1) L.push(`MODEL     ${String(k + 1).padStart(4)}`);
      const count = {};
      fr.atoms.forEach((a, i) => {
        count[a.el] = (count[a.el] || 0) + 1;
        const name = (a.el + count[a.el]).slice(0, 4);
        const nm = a.el.length === 1 ? ` ${name.padEnd(3)}` : name.padEnd(4);
        L.push(`HETATM${String((i + 1) % 100000).padStart(5)} ${nm} MOL A   1    ${a.x.toFixed(3).padStart(8)}${a.y.toFixed(3).padStart(8)}${a.z.toFixed(3).padStart(8)}  1.00  0.00          ${a.el.padStart(2)}`);
      });
      if (frames.length > 1) L.push('ENDMDL');
    });
    L.push('END');
    return L.join('\n') + '\n';
  }
  /** V2000 mol / SDF。连键按共价半径，键级一律写 1（XYZ 里没有键级；要键级请从 SMILES 生成）。 */
  function writeMol(frames, opts = {}) {
    return frames.map((fr, k) => {
      const bl = fr.bonds && fr.bonds.length ? fr.bonds.map(([i, j, o]) => [i, j, o]) : bonds(fr.atoms).map(([i, j]) => [i, j, 1]);
      if (fr.atoms.length > 999 || bl.length > 999) throw new Error('mol:big');
      const L = [String(opts.title || 'molecule').slice(0, 78), '  MolAstria workbench 3D', Number.isFinite(fr.energy) ? `energy ${fr.energy.toFixed(8)}` : '',
        `${String(fr.atoms.length).padStart(3)}${String(bl.length).padStart(3)}  0  0  0  0  0  0  0  0999 V2000`];
      for (const a of fr.atoms) L.push(`${a.x.toFixed(4).padStart(10)}${a.y.toFixed(4).padStart(10)}${a.z.toFixed(4).padStart(10)} ${a.el.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`);
      for (const [i, j, o] of bl) L.push(`${String(i + 1).padStart(3)}${String(j + 1).padStart(3)}${String(o).padStart(3)}  0`);
      L.push('M  END');
      return L.join('\n') + (frames.length > 1 || opts.sdf ? '\n$$$$\n' : '\n');
    }).join('');
  }
  function writeCif(fr, opts = {}) {
    if (!fr.cell) throw new Error('cif:nocell');
    const c = cellParams(fr.cell), inv = inv3(fr.cell), count = {};
    const L = [`data_${String(opts.title || 'molastria').replace(/[^\w]+/g, '_')}`, '_symmetry_space_group_name_H-M   \'P 1\'', '_symmetry_Int_Tables_number      1',
      `_cell_length_a    ${c.a.toFixed(6)}`, `_cell_length_b    ${c.b.toFixed(6)}`, `_cell_length_c    ${c.c.toFixed(6)}`,
      `_cell_angle_alpha ${c.alpha.toFixed(4)}`, `_cell_angle_beta  ${c.beta.toFixed(4)}`, `_cell_angle_gamma ${c.gamma.toFixed(4)}`, `_cell_volume      ${c.volume.toFixed(4)}`,
      'loop_', '_symmetry_equiv_pos_as_xyz', "  'x, y, z'", 'loop_', '_atom_site_label', '_atom_site_type_symbol', '_atom_site_fract_x', '_atom_site_fract_y', '_atom_site_fract_z', '_atom_site_occupancy'];
    for (const a of fr.atoms) {
      count[a.el] = (count[a.el] || 0) + 1;
      const f = cartToFrac(P(a), fr.cell, inv);
      L.push(`  ${(a.el + count[a.el]).padEnd(6)} ${a.el.padEnd(2)} ${f.map((v) => v.toFixed(6).padStart(10)).join(' ')}  1.0`);
    }
    return L.join('\n') + '\n';
  }
  function writePoscar(fr, opts = {}) {
    if (!fr.cell) throw new Error('poscar:nocell');
    const order = [...new Set(fr.atoms.map((a) => a.el))];
    const sorted = order.flatMap((el) => fr.atoms.filter((a) => a.el === el));
    const inv = inv3(fr.cell), sel = sorted.some((a) => a.frozen);
    const L = [String(opts.title || 'MolAstria workbench'), '1.0', ...fr.cell.map((v) => v.map((x) => x.toFixed(10).padStart(16)).join('')),
      order.map((e) => e.padStart(5)).join(''), order.map((e) => String(sorted.filter((a) => a.el === e).length).padStart(5)).join('')];
    if (sel) L.push('Selective dynamics');
    L.push('Direct');
    for (const a of sorted) L.push(cartToFrac(P(a), fr.cell, inv).map((v) => wrap01(v).toFixed(10).padStart(16)).join('') + (sel ? (a.frozen ? '   F   F   F' : '   T   T   T') : ''));
    return L.join('\n') + '\n';
  }
  /** Gaussian 输入（只有结构部分和一行 route；完整的方法设置请用开源代码台）。冻结的原子写 −1，晶胞写 Tv。 */
  function writeGjf(fr, opts = {}) {
    const name = String(opts.name || 'mol').replace(/[^\w.-]+/g, '_');
    const frozen = fr.atoms.some((a) => a.frozen);
    const L = [`%chk=${name}.chk`, `%nprocshared=${opts.cores || 8}`, `%mem=${opts.mem || '8GB'}`, opts.route || '# opt B3LYP/def2SVP', '', String(opts.title || 'MolAstria workbench'), '', `${opts.charge ?? 0} ${opts.mult ?? 1}`];
    for (const a of fr.atoms) L.push(`${a.el.padEnd(2)}${frozen ? (a.frozen ? ' -1' : '  0') : ''} ${f6(a.x)} ${f6(a.y)} ${f6(a.z)}`);
    if (fr.cell) for (const v of fr.cell) L.push(`Tv ${f6(v[0])} ${f6(v[1])} ${f6(v[2])}`);
    L.push('', '');
    return L.join('\n');
  }
  function writeOrcaXyz(fr, opts = {}) {
    return `${opts.header || '! B3LYP def2-SVP Opt'}\n\n* xyz ${opts.charge ?? 0} ${opts.mult ?? 1}\n${fr.atoms.map((a) => `${a.el.padEnd(2)} ${f6(a.x)} ${f6(a.y)} ${f6(a.z)}`).join('\n')}\n*\n`;
  }
  /** 写出：format ∈ xyz pdb mol(sdf) cif poscar gjf orca。frames 是整个列表，单帧格式只写当前这一帧（opts.frame）。 */
  function write(format, frames, opts = {}) {
    const fr = frames[Math.max(0, Math.min(frames.length - 1, opts.frame || 0))];
    switch (format) {
      case 'xyz': return writeXyz(opts.all ? frames : [fr], opts);
      case 'pdb': return writePdb(opts.all ? frames : [fr], opts);
      case 'mol': case 'sdf': return writeMol(opts.all ? frames : [fr], { ...opts, sdf: format === 'sdf' });
      case 'cif': return writeCif(fr, opts);
      case 'poscar': return writePoscar(fr, opts);
      case 'gjf': return writeGjf(fr, opts);
      case 'orca': return writeOrcaXyz(fr, opts);
      default: throw new Error(`write:${format}`);
    }
  }
  const EXT = { xyz: 'xyz', pdb: 'pdb', mol: 'mol', sdf: 'sdf', cif: 'cif', poscar: 'vasp', gjf: 'gjf', orca: 'inp' };

  // ── 晶体预设、超胞、表面 ─────────────────────────────────────────────
  const FCC = [[0, 0, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [0.5, 0.5, 0]];
  const BCC = [[0, 0, 0], [0.5, 0.5, 0.5]];
  const lattice = (centring, motif) => centring.flatMap((t) => motif.map(([el, x, y, z]) => [el, wrap01(x + t[0]), wrap01(y + t[1]), wrap01(z + t[2])]));
  // 晶格常数都是常温实验值（Å），出处写在名字后面的说明里（见 workbench.js 的预设表）。
  const PRESETS = {
    nacl: { zh: '岩盐型 NaCl', en: 'Rock-salt NaCl', p: [5.640], basis: lattice(FCC, [['Na', 0, 0, 0], ['Cl', 0.5, 0, 0]]) },
    mgo: { zh: '岩盐型 MgO', en: 'Rock-salt MgO', p: [4.212], basis: lattice(FCC, [['Mg', 0, 0, 0], ['O', 0.5, 0, 0]]) },
    cscl: { zh: 'CsCl 型', en: 'CsCl type', p: [4.123], basis: [['Cs', 0, 0, 0], ['Cl', 0.5, 0.5, 0.5]] },
    diamond: { zh: '金刚石', en: 'Diamond', p: [3.567], basis: lattice(FCC, [['C', 0, 0, 0], ['C', 0.25, 0.25, 0.25]]) },
    si: { zh: '硅（金刚石型）', en: 'Silicon (diamond type)', p: [5.431], basis: lattice(FCC, [['Si', 0, 0, 0], ['Si', 0.25, 0.25, 0.25]]) },
    gaas: { zh: '闪锌矿 GaAs', en: 'Zinc-blende GaAs', p: [5.653], basis: lattice(FCC, [['Ga', 0, 0, 0], ['As', 0.25, 0.25, 0.25]]) },
    caf2: { zh: '萤石 CaF₂', en: 'Fluorite CaF₂', p: [5.463], basis: lattice(FCC, [['Ca', 0, 0, 0], ['F', 0.25, 0.25, 0.25], ['F', 0.75, 0.75, 0.75]]) },
    cu: { zh: '铜（面心立方）', en: 'Copper (fcc)', p: [3.615], basis: lattice(FCC, [['Cu', 0, 0, 0]]) },
    au: { zh: '金（面心立方）', en: 'Gold (fcc)', p: [4.078], basis: lattice(FCC, [['Au', 0, 0, 0]]) },
    pt: { zh: '铂（面心立方）', en: 'Platinum (fcc)', p: [3.924], basis: lattice(FCC, [['Pt', 0, 0, 0]]) },
    al: { zh: '铝（面心立方）', en: 'Aluminium (fcc)', p: [4.050], basis: lattice(FCC, [['Al', 0, 0, 0]]) },
    fe: { zh: 'α-铁（体心立方）', en: 'α-Iron (bcc)', p: [2.8665], basis: lattice(BCC, [['Fe', 0, 0, 0]]) },
    batio3: { zh: '立方 BaTiO₃（钙钛矿）', en: 'Cubic BaTiO₃ (perovskite)', p: [4.00], basis: [['Ba', 0, 0, 0], ['Ti', 0.5, 0.5, 0.5], ['O', 0.5, 0.5, 0], ['O', 0.5, 0, 0.5], ['O', 0, 0.5, 0.5]] },
    srtio3: { zh: '立方 SrTiO₃（钙钛矿）', en: 'Cubic SrTiO₃ (perovskite)', p: [3.905], basis: [['Sr', 0, 0, 0], ['Ti', 0.5, 0.5, 0.5], ['O', 0.5, 0.5, 0], ['O', 0.5, 0, 0.5], ['O', 0, 0.5, 0.5]] },
    tio2: { zh: '金红石 TiO₂', en: 'Rutile TiO₂', p: [4.594, 4.594, 2.959], basis: (() => { const u = 0.305; return [['Ti', 0, 0, 0], ['Ti', 0.5, 0.5, 0.5], ['O', u, u, 0], ['O', 1 - u, 1 - u, 0], ['O', 0.5 + u, 0.5 - u, 0.5], ['O', 0.5 - u, 0.5 + u, 0.5]]; })() },
    zno: { zh: '纤锌矿 ZnO', en: 'Wurtzite ZnO', p: [3.250, 3.250, 5.207, 90, 90, 120], basis: (() => { const u = 0.382; return [['Zn', 1 / 3, 2 / 3, 0], ['Zn', 2 / 3, 1 / 3, 0.5], ['O', 1 / 3, 2 / 3, u], ['O', 2 / 3, 1 / 3, 0.5 + u]]; })() },
    graphite: { zh: '石墨（AB 堆积）', en: 'Graphite (AB stacking)', p: [2.464, 2.464, 6.711, 90, 90, 120], basis: [['C', 0, 0, 0.25], ['C', 0, 0, 0.75], ['C', 1 / 3, 2 / 3, 0.25], ['C', 2 / 3, 1 / 3, 0.75]] },
  };
  function crystal(id) {
    const p = PRESETS[id];
    if (!p) throw new Error(`preset:${id}`);
    const v = p.p.length === 1 ? [p.p[0], p.p[0], p.p[0], 90, 90, 90] : p.p.length === 3 ? [...p.p, 90, 90, 90] : p.p;
    const cell = cellFromParams(...v);
    return { atoms: p.basis.map(([el, ...f]) => atom(el, ...fracToCart(f, cell))), cell, energy: null, comment: p.en };
  }
  /** 超胞 na × nb × nc。冻结标记照抄。 */
  function supercell(fr, na = 1, nb = 1, nc = 1) {
    if (!fr.cell) throw new Error('supercell:nocell');
    const atoms = [];
    for (let i = 0; i < na; i++) for (let j = 0; j < nb; j++) for (let k = 0; k < nc; k++) {
      const t = fracToCart([i, j, k], fr.cell);
      for (const a of fr.atoms) atoms.push(atom(a.el, a.x + t[0], a.y + t[1], a.z + t[2], a.frozen ? { frozen: true } : null));
    }
    return { ...(fr.crystalWarning ? { crystalWarning: true } : {}), atoms, cell: [mul(fr.cell[0], na), mul(fr.cell[1], nb), mul(fr.cell[2], nc)], energy: null, comment: `${fr.comment || ''} ${na}x${nb}x${nc}`.trim() };
  }
  const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));
  /**
   * 按密勒指数 (h k l) 切表面：在整数格矢里找两条面内的最短格矢 v1、v2（叉积正好是 (h,k,l)/g，保证是这层面的原胞）、
   * 一条出面的 v3（(h,k,l)/g · v3 = 1），原子换到新晶胞里叠 layers 层，再把面转到 xy 平面、法线沿 z，上下加真空。
   * opts: { layers = 4, vacuum = 15（Å）, repeat: [ra, rb] 面内超胞, fixBottom: 冻结最下面几层 }。
   */
  function slab(fr, hkl, opts = {}) {
    if (!fr.cell) throw new Error('slab:nocell');
    let [h, k, l] = hkl.map((v) => Math.round(Number(v) || 0));
    const g = gcd(gcd(h, k), l);
    if (!g) throw new Error('slab:hkl');
    h /= g; k /= g; l /= g;
    const layers = Math.max(1, Math.min(30, Math.round(opts.layers || 4)));
    const vacuum = Math.max(0, Number(opts.vacuum ?? 15));
    const A = fr.cell, N = 6;
    const cart = (v) => fracToCart(v, A);
    const inPlane = [];
    for (let a = -N; a <= N; a++) for (let b = -N; b <= N; b++) for (let c = -N; c <= N; c++) {
      if ((a || b || c) && h * a + k * b + l * c === 0) inPlane.push([a, b, c]);
    }
    inPlane.sort((u, v) => norm(cart(u)) - norm(cart(v)));
    let v1 = null, v2 = null;
    const target = [h, k, l];
    outer: for (let i = 0; i < inPlane.length; i++) for (let j = i + 1; j < inPlane.length; j++) {
      const c = cross(inPlane[i], inPlane[j]);
      if ((c[0] === target[0] && c[1] === target[1] && c[2] === target[2]) || (c[0] === -target[0] && c[1] === -target[1] && c[2] === -target[2])) {
        v1 = inPlane[i]; v2 = inPlane[j];
        if (c[0] !== target[0] || c[1] !== target[1] || c[2] !== target[2]) v2 = v2.map((x) => -x);
        break outer;
      }
    }
    if (!v1) throw new Error('slab:basis');
    let v3 = null, best = Infinity;
    const nrm = cross(cart(v1), cart(v2)), nhat = mul(nrm, 1 / norm(nrm));
    for (let a = -N; a <= N; a++) for (let b = -N; b <= N; b++) for (let c = -N; c <= N; c++) {
      if (h * a + k * b + l * c !== 1) continue;
      const p = cart([a, b, c]), along = dot(p, nhat), off = norm(sub(p, mul(nhat, along)));
      if (along > 0 && off + 1e-6 * norm(p) < best) { best = off + 1e-6 * norm(p); v3 = [a, b, c]; }
    }
    if (!v3) throw new Error('slab:v3');
    const B = [cart(v1), cart(v2), cart(v3)], inv = inv3(B);
    const d = Math.abs(det3(B)) / norm(nrm); // 层间距
    // 新坐标系：e1 沿 v1，e3 沿法线，e2 = e3 × e1
    const e1 = mul(B[0], 1 / norm(B[0])), e3 = nhat, e2 = cross(e3, e1);
    const rot = (p) => [dot(p, e1), dot(p, e2), dot(p, e3)];
    const base = fr.atoms.map((a) => ({ el: a.el, frozen: a.frozen, f: cartToFrac(P(a), B, inv).map(wrap01) }));
    // 一个 v3 重复单元里可能有好几层原子面（比如面心立方的 (100)），所以多叠几份，再只留最下面 layers 层原子面
    let atoms = [];
    for (let L = 0; L < layers; L++) for (const a of base) {
      const p = rot(fracToCart([a.f[0], a.f[1], a.f[2] + L], B));
      atoms.push(atom(a.el, ...p, a.frozen ? { frozen: true } : null));
    }
    const planes = [];
    for (const z of atoms.map((a) => a.z).sort((x, y) => x - y)) if (!planes.length || z - planes[planes.length - 1] > 0.05) planes.push(z);
    if (planes.length > layers) { const top = planes[layers - 1] + 0.05; atoms = atoms.filter((a) => a.z <= top); }
    const a2 = [rot(B[0]), rot(B[1])];
    // 面内包回原胞
    const cell2 = [a2[0], a2[1], [0, 0, 1]], inv2 = inv3(cell2);
    for (const a of atoms) {
      const f = cartToFrac([a.x, a.y, 0], cell2, inv2).map(wrap01);
      const p = fracToCart([f[0], f[1], 0], cell2);
      a.x = p[0]; a.y = p[1];
    }
    const zmin = Math.min(...atoms.map((a) => a.z)), zmax = Math.max(...atoms.map((a) => a.z));
    const thick = zmax - zmin, cz = thick + vacuum;
    for (const a of atoms) a.z = a.z - zmin + vacuum / 2;
    let out = { ...(fr.crystalWarning ? { crystalWarning: true } : {}), atoms, cell: [[...a2[0].slice(0, 2), 0], [...a2[1].slice(0, 2), 0], [0, 0, cz || 10]], energy: null, comment: `(${hkl.join(' ')}) slab, ${layers} layers` };
    const [ra, rb] = opts.repeat || [1, 1];
    if (ra > 1 || rb > 1) out = supercell(out, ra, rb, 1);
    if (opts.fixBottom > 0) {
      const zs = [...new Set(out.atoms.map((a) => Math.round(a.z * 20) / 20))].sort((x, y) => x - y);
      const cut = zs[Math.min(zs.length - 1, Math.round(opts.fixBottom) - 1)];
      for (const a of out.atoms) if (a.z <= cut + 0.026) a.frozen = true;
    }
    out.comment = `(${hkl.join(' ')}) slab, ${layers} layers, d = ${d.toFixed(4)} A, vacuum ${vacuum} A`;
    out.d = d;
    out.vectors = { v1, v2, v3 };
    return out;
  }

  // ── 几何 ─────────────────────────────────────────────────────────────
  const D2R = 180 / Math.PI;
  /** 原子 i、j（从 0 开始）的距离，有晶胞时取最近像。 */
  function distance(atoms, i, j, cell = null) {
    let d = sub(P(atoms[j]), P(atoms[i]));
    if (cell) { d = fracToCart(cartToFrac(d, cell).map((v) => v - Math.round(v)), cell); }
    return norm(d);
  }
  function angle(atoms, i, j, k) {
    const a = sub(P(atoms[i]), P(atoms[j])), b = sub(P(atoms[k]), P(atoms[j]));
    return Math.acos(Math.max(-1, Math.min(1, dot(a, b) / (norm(a) * norm(b))))) * D2R;
  }
  /** 二面角 i-j-k-l（度，−180…180，IUPAC 符号约定）。 */
  function dihedral(atoms, i, j, k, l) {
    const b0 = sub(P(atoms[i]), P(atoms[j])), b1 = sub(P(atoms[k]), P(atoms[j])), b2 = sub(P(atoms[l]), P(atoms[k]));
    const n1 = norm(b1), u = mul(b1, 1 / n1);
    const v = sub(b0, mul(u, dot(b0, u))), w = sub(b2, mul(u, dot(b2, u)));
    if (!norm(v) || !norm(w)) return NaN;
    return Math.atan2(dot(cross(u, v), w), dot(v, w)) * D2R;
  }
  /** 按选中的原子数量量出一个内坐标：2 个是键长，3 个是键角，4 个是二面角。 */
  function measure(atoms, picks, cell = null) {
    const [i, j, k, l] = picks;
    let result;
    if (picks.length === 2) result = { type: 'bond', value: distance(atoms, i, j, cell), unit: 'Å' };
    if (picks.length === 3) result = { type: 'angle', value: angle(atoms, i, j, k), unit: '°' };
    if (picks.length === 4) result = { type: 'dihedral', value: dihedral(atoms, i, j, k, l), unit: '°' };
    return Number.isFinite(result?.value) ? result : null;
  }
  /** 每帧、每个已记内坐标一行。编号从 1 开始，缺原子或量值无定义时留空。 */
  function measurementCsv(frames, measures) {
    const lines = ['frame,measurement,type,atom_1,atom_2,atom_3,atom_4,value,unit'];
    for (const [i, fr] of frames.entries()) {
      for (const [j, { type, picks }] of measures.entries()) {
        const r = picks.every((k) => fr.atoms[k]) ? measure(fr.atoms, picks, fr.cell) : null;
        const ids = Array.from({ length: 4 }, (_, k) => picks[k] === undefined ? '' : picks[k] + 1);
        const value = Number.isFinite(r?.value) ? r.value : '';
        lines.push([i + 1, j + 1, type, ...ids, value, type === 'bond' ? 'angstrom' : 'degree'].join(','));
      }
    }
    return lines.join('\n') + '\n';
  }
  const centroid = (pts) => { const c = [0, 0, 0]; for (const p of pts) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; } return mul(c, 1 / pts.length); };

  /** 对称 4×4 矩阵的最大本征值和本征向量（Jacobi 旋转，平铺 Float64Array 原地计算）。 */
  function jacobi4Flat(a, v, qOut) {
    v.fill(0);
    v[0] = 1; v[5] = 1; v[10] = 1; v[15] = 1;
    for (let sweep = 0; sweep < 60; sweep++) {
      let off = 0;
      for (let p = 0; p < 4; p++) {
        const p4 = p * 4;
        for (let q = p + 1; q < 4; q++) {
          const apq = a[p4 + q];
          off += apq * apq;
        }
      }
      if (off < 1e-22) break;
      for (let p = 0; p < 4; p++) {
        const p4 = p * 4;
        for (let q = p + 1; q < 4; q++) {
          const apq = a[p4 + q];
          if (Math.abs(apq) < 1e-300) continue;
          const q4 = q * 4;
          const th = (a[q4 + q] - a[p4 + p]) / (2 * apq);
          const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
          const c = 1 / Math.sqrt(t * t + 1), s = t * c;
          for (let r = 0; r < 4; r++) {
            const r4 = r * 4;
            const x = a[r4 + p], y = a[r4 + q];
            a[r4 + p] = c * x - s * y;
            a[r4 + q] = s * x + c * y;
          }
          for (let r = 0; r < 4; r++) {
            const x = a[p4 + r], y = a[q4 + r];
            a[p4 + r] = c * x - s * y;
            a[q4 + r] = s * x + c * y;
          }
          for (let r = 0; r < 4; r++) {
            const r4 = r * 4;
            const x = v[r4 + p], y = v[r4 + q];
            v[r4 + p] = c * x - s * y;
            v[r4 + q] = s * x + c * y;
          }
        }
      }
    }
    let k = 0;
    for (let i = 1; i < 4; i++) if (a[i * 4 + i] > a[k * 4 + k]) k = i;
    qOut[0] = v[k]; qOut[1] = v[4 + k]; qOut[2] = v[8 + k]; qOut[3] = v[12 + k];
    return a[k * 4 + k];
  }
  function jacobi4(M) {
    const a = new Float64Array(16), v = new Float64Array(16), q = new Float64Array(4);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) a[r * 4 + c] = M[r][c];
    const value = jacobi4Flat(a, v, q);
    return { value, vector: [q[0], q[1], q[2], q[3]] };
  }
  function createClusterWorkspace(n = 0, maxGroup = 0) {
    const ws = {
      jA: new Float64Array(16), jV: new Float64Array(16), q: new Float64Array(4),
      rot: new Float64Array(9), cr: new Float64Array(3), cm: new Float64Array(3),
      moved: new Float64Array(0),
      curOrder: new Int32Array(0), nextOrder: new Int32Array(0),
      bestOrder: new Int32Array(0), refBestOrder: new Int32Array(0),
      startOrders: new Int32Array(0),
      cost: new Float64Array(0),
      u: new Float64Array(0), v: new Float64Array(0), minv: new Float64Array(0),
      p: new Int32Array(0), way: new Int32Array(0), used: new Uint8Array(0),
      assign: new Int32Array(0),
      capN: 0, capG: 0,
    };
    ensureClusterWorkspace(ws, n, maxGroup);
    return ws;
  }
  function ensureClusterWorkspace(ws, n, maxGroup) {
    if (n > ws.capN) {
      ws.capN = n;
      ws.moved = new Float64Array(n * 3);
      ws.curOrder = new Int32Array(n);
      ws.nextOrder = new Int32Array(n);
      ws.bestOrder = new Int32Array(n);
      ws.refBestOrder = new Int32Array(n);
      ws.startOrders = new Int32Array(n * 5);
    }
    if (maxGroup > ws.capG) {
      ws.capG = maxGroup;
      ws.cost = new Float64Array(maxGroup * maxGroup);
      ws.u = new Float64Array(maxGroup + 1);
      ws.v = new Float64Array(maxGroup + 1);
      ws.minv = new Float64Array(maxGroup + 1);
      ws.p = new Int32Array(maxGroup + 1);
      ws.way = new Int32Array(maxGroup + 1);
      ws.used = new Uint8Array(maxGroup + 1);
      ws.assign = new Int32Array(maxGroup);
    }
    return ws;
  }
  const SCRATCH_WS = createClusterWorkspace(0, 0);
  function superposeFlat(refFlat, mobFlat, n, order, ws, needRot) {
    if (!n) throw new Error('superpose:length');
    const invN = 1 / n;
    let crx = 0, cry = 0, crz = 0, cmx = 0, cmy = 0, cmz = 0;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const j3 = (order ? order[i] : i) * 3;
      crx += refFlat[i3]; cry += refFlat[i3 + 1]; crz += refFlat[i3 + 2];
      cmx += mobFlat[j3]; cmy += mobFlat[j3 + 1]; cmz += mobFlat[j3 + 2];
    }
    crx *= invN; cry *= invN; crz *= invN;
    cmx *= invN; cmy *= invN; cmz *= invN;
    let Sxx = 0, Sxy = 0, Sxz = 0, Syx = 0, Syy = 0, Syz = 0, Szx = 0, Szy = 0, Szz = 0;
    let e0 = 0;
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const j3 = (order ? order[i] : i) * 3;
      const xx = mobFlat[j3] - cmx, xy = mobFlat[j3 + 1] - cmy, xz = mobFlat[j3 + 2] - cmz;
      const yx = refFlat[i3] - crx, yy = refFlat[i3 + 1] - cry, yz = refFlat[i3 + 2] - crz;
      e0 += xx * xx + xy * xy + xz * xz + yx * yx + yy * yy + yz * yz;
      Sxx += xx * yx; Sxy += xx * yy; Sxz += xx * yz;
      Syx += xy * yx; Syy += xy * yy; Syz += xy * yz;
      Szx += xz * yx; Szy += xz * yy; Szz += xz * yz;
    }
    const N = ws.jA;
    N[0] = Sxx + Syy + Szz; N[1] = Syz - Szy; N[2] = Szx - Sxz; N[3] = Sxy - Syx;
    N[4] = Syz - Szy; N[5] = Sxx - Syy - Szz; N[6] = Sxy + Syx; N[7] = Szx + Sxz;
    N[8] = Szx - Sxz; N[9] = Sxy + Syx; N[10] = -Sxx + Syy - Szz; N[11] = Syz + Szy;
    N[12] = Sxy - Syx; N[13] = Szx + Sxz; N[14] = Syz + Szy; N[15] = -Sxx - Syy + Szz;
    const value = jacobi4Flat(N, ws.jV, ws.q);
    const rmsd = Math.sqrt(Math.max(0, (e0 - 2 * value) * invN));
    if (needRot) {
      const q0 = ws.q[0], q1 = ws.q[1], q2 = ws.q[2], q3 = ws.q[3];
      const R = ws.rot;
      R[0] = q0 * q0 + q1 * q1 - q2 * q2 - q3 * q3; R[1] = 2 * (q1 * q2 - q0 * q3); R[2] = 2 * (q1 * q3 + q0 * q2);
      R[3] = 2 * (q1 * q2 + q0 * q3); R[4] = q0 * q0 - q1 * q1 + q2 * q2 - q3 * q3; R[5] = 2 * (q2 * q3 - q0 * q1);
      R[6] = 2 * (q1 * q3 - q0 * q2); R[7] = 2 * (q2 * q3 + q0 * q1); R[8] = q0 * q0 - q1 * q1 - q2 * q2 + q3 * q3;
      ws.cr[0] = crx; ws.cr[1] = cry; ws.cr[2] = crz;
      ws.cm[0] = cmx; ws.cm[1] = cmy; ws.cm[2] = cmz;
    }
    return rmsd;
  }
  function applyTransformFlat(mobFlat, n, ws) {
    const R = ws.rot, cr = ws.cr, cm = ws.cm, out = ws.moved;
    const r0 = R[0], r1 = R[1], r2 = R[2];
    const r3 = R[3], r4 = R[4], r5 = R[5];
    const r6 = R[6], r7 = R[7], r8 = R[8];
    const crx = cr[0], cry = cr[1], crz = cr[2];
    const cmx = cm[0], cmy = cm[1], cmz = cm[2];
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const x = mobFlat[i3] - cmx, y = mobFlat[i3 + 1] - cmy, z = mobFlat[i3 + 2] - cmz;
      out[i3] = r0 * x + r1 * y + r2 * z + crx;
      out[i3 + 1] = r3 * x + r4 * y + r5 * z + cry;
      out[i3 + 2] = r6 * x + r7 * y + r8 * z + crz;
    }
  }
  /**
   * 把 mobile 叠到 ref 上（最优旋转 + 平移，Horn 1987 的四元数法，和 Kabsch 1976 等价）。
   * ref、mobile：[[x,y,z]]，等长、一一对应；weights 可选。返回 { rmsd, rot（3×3，行向量右乘）, apply(pts) }。
   */
  function superpose(ref, mobile, weights = null) {
    const n = ref.length;
    if (!n || n !== mobile.length) throw new Error('superpose:length');
    let W = 0;
    let crx = 0, cry = 0, crz = 0, cmx = 0, cmy = 0, cmz = 0;
    if (weights) {
      for (let i = 0; i < n; i++) W += weights[i];
      for (let i = 0; i < n; i++) {
        const wi = weights[i] / W;
        crx += wi * ref[i][0]; cry += wi * ref[i][1]; crz += wi * ref[i][2];
        cmx += wi * mobile[i][0]; cmy += wi * mobile[i][1]; cmz += wi * mobile[i][2];
      }
    } else {
      W = n;
      const invN = 1 / n;
      for (let i = 0; i < n; i++) {
        crx += ref[i][0]; cry += ref[i][1]; crz += ref[i][2];
        cmx += mobile[i][0]; cmy += mobile[i][1]; cmz += mobile[i][2];
      }
      crx *= invN; cry *= invN; crz *= invN;
      cmx *= invN; cmy *= invN; cmz *= invN;
    }
    let Sxx = 0, Sxy = 0, Sxz = 0, Syx = 0, Syy = 0, Syz = 0, Szx = 0, Szy = 0, Szz = 0;
    let e0 = 0;
    for (let i = 0; i < n; i++) {
      const wi = weights ? weights[i] : 1;
      const xx = mobile[i][0] - cmx, xy = mobile[i][1] - cmy, xz = mobile[i][2] - cmz;
      const yx = ref[i][0] - crx, yy = ref[i][1] - cry, yz = ref[i][2] - crz;
      e0 += wi * (xx * xx + xy * xy + xz * xz + yx * yx + yy * yy + yz * yz);
      Sxx += wi * xx * yx; Sxy += wi * xx * yy; Sxz += wi * xx * yz;
      Syx += wi * xy * yx; Syy += wi * xy * yy; Syz += wi * xy * yz;
      Szx += wi * xz * yx; Szy += wi * xz * yy; Szz += wi * xz * yz;
    }
    const N = SCRATCH_WS.jA;
    N[0] = Sxx + Syy + Szz; N[1] = Syz - Szy; N[2] = Szx - Sxz; N[3] = Sxy - Syx;
    N[4] = Syz - Szy; N[5] = Sxx - Syy - Szz; N[6] = Sxy + Syx; N[7] = Szx + Sxz;
    N[8] = Szx - Sxz; N[9] = Sxy + Syx; N[10] = -Sxx + Syy - Szz; N[11] = Syz + Szy;
    N[12] = Sxy - Syx; N[13] = Szx + Sxz; N[14] = Syz + Szy; N[15] = -Sxx - Syy + Szz;
    const value = jacobi4Flat(N, SCRATCH_WS.jV, SCRATCH_WS.q);
    const q0 = SCRATCH_WS.q[0], q1 = SCRATCH_WS.q[1], q2 = SCRATCH_WS.q[2], q3 = SCRATCH_WS.q[3];
    const rmsd = Math.sqrt(Math.max(0, (e0 - 2 * value) / W));
    const cr = [crx, cry, crz], cm = [cmx, cmy, cmz];
    // 旋转矩阵（列向量形式 R·x），这里存成行向量右乘用的转置
    const R = [[q0 * q0 + q1 * q1 - q2 * q2 - q3 * q3, 2 * (q1 * q2 - q0 * q3), 2 * (q1 * q3 + q0 * q2)],
      [2 * (q1 * q2 + q0 * q3), q0 * q0 - q1 * q1 + q2 * q2 - q3 * q3, 2 * (q2 * q3 - q0 * q1)],
      [2 * (q1 * q3 - q0 * q2), 2 * (q2 * q3 + q0 * q1), q0 * q0 - q1 * q1 - q2 * q2 + q3 * q3]];
    const apply = (pts) => pts.map((p) => { const x = sub(p, cm); return add([dot(R[0], x), dot(R[1], x), dot(R[2], x)], cr); });
    return { rmsd, rot: R, apply };
  }
  const rmsdOf = (A, B) => Math.sqrt(A.reduce((s, p, i) => s + dot(sub(p, B[i]), sub(p, B[i])), 0) / A.length);

  /** 匈牙利算法（最小代价完全匹配，平铺 Float64Array 工作区，零每行分配）。 */
  function hungarianFlat(costFlat, n, ws, assignOut) {
    const INF = 1e18;
    const u = ws.u, v = ws.v, p = ws.p, way = ws.way, minv = ws.minv, used = ws.used;
    u.fill(0, 0, n + 1); v.fill(0, 0, n + 1); p.fill(0, 0, n + 1); way.fill(0, 0, n + 1);
    for (let i = 1; i <= n; i++) {
      p[0] = i;
      let j0 = 0;
      minv.fill(INF, 0, n + 1);
      used.fill(0, 0, n + 1);
      do {
        used[j0] = 1;
        const i0 = p[j0];
        const rowOff = (i0 - 1) * n;
        const ui0 = u[i0];
        let delta = INF, j1 = 0;
        for (let j = 1; j <= n; j++) {
          if (used[j]) continue;
          const cur = costFlat[rowOff + j - 1] - ui0 - v[j];
          if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
          if (minv[j] < delta) { delta = minv[j]; j1 = j; }
        }
        for (let j = 0; j <= n; j++) {
          if (used[j]) { u[p[j]] += delta; v[j] -= delta; }
          else minv[j] -= delta;
        }
        j0 = j1;
      } while (p[j0] !== 0);
      do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
    }
    for (let j = 1; j <= n; j++) if (p[j]) assignOut[p[j] - 1] = j - 1;
  }
  /** 匈牙利算法（最小代价完全匹配），cost 是 n×n。返回 assign[i] = j。 */
  function hungarian(cost) {
    const n = cost.length;
    if (!n) return [];
    ensureClusterWorkspace(SCRATCH_WS, 0, n);
    const flat = SCRATCH_WS.cost;
    for (let i = 0; i < n; i++) {
      const row = cost[i], off = i * n;
      for (let j = 0; j < n; j++) flat[off + j] = row[j];
    }
    hungarianFlat(flat, n, SCRATCH_WS, SCRATCH_WS.assign);
    const assign = new Array(n);
    for (let i = 0; i < n; i++) assign[i] = SCRATCH_WS.assign[i];
    return assign;
  }

  /** 对称 3×3 矩阵的本征分解（Jacobi 旋转）。返回 { values（从大到小）, vectors（对应的列向量，[[x,y,z]]） }。 */
  function eigSym3(M) {
    const a = M.map((r) => r.slice()), v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
    for (let sweep = 0; sweep < 50; sweep++) {
      const off = a[0][1] ** 2 + a[0][2] ** 2 + a[1][2] ** 2;
      if (off < 1e-24 * (1 + a[0][0] ** 2 + a[1][1] ** 2 + a[2][2] ** 2)) break;
      for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let r = 0; r < 3; r++) { const x = a[r][p], y = a[r][q]; a[r][p] = c * x - s * y; a[r][q] = s * x + c * y; }
        for (let r = 0; r < 3; r++) { const x = a[p][r], y = a[q][r]; a[p][r] = c * x - s * y; a[q][r] = s * x + c * y; }
        for (let r = 0; r < 3; r++) { const x = v[r][p], y = v[r][q]; v[r][p] = c * x - s * y; v[r][q] = s * x + c * y; }
      }
    }
    const idx = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]);
    return { values: idx.map((k) => a[k][k]), vectors: idx.map((k) => [v[0][k], v[1][k], v[2][k]]) };
  }

  /** 预计算单帧构象描述符：平铺坐标、元素签名、按元素分组下标、以及（开启换位且 n≥3 时）按原子序数加权的质心和主轴。 */
  function makeFrameDesc(atoms, heavy, permute) {
    let n = 0;
    for (let i = 0; i < atoms.length; i++) if (!heavy || atoms[i].el !== 'H') n++;
    const coords = new Float64Array(n * 3);
    const els = permute ? new Array(n) : null;
    for (let i = 0, k = 0; i < atoms.length; i++) {
      const a = atoms[i];
      if (heavy && a.el === 'H') continue;
      const k3 = k * 3;
      coords[k3] = a.x; coords[k3 + 1] = a.y; coords[k3 + 2] = a.z;
      if (els) els[k] = a.el;
      k++;
    }
    if (!permute) return { n, coords };
    const elSig = els.slice().sort().join(',');
    const tmpGroups = new Map();
    for (let i = 0; i < n; i++) {
      const el = els[i];
      let arr = tmpGroups.get(el);
      if (!arr) { arr = []; tmpGroups.set(el, arr); }
      arr.push(i);
    }
    const groups = [];
    const groupMap = new Map();
    let maxGroup = 0;
    for (const [el, arr] of tmpGroups) {
      const idx = Int32Array.from(arr);
      if (idx.length > maxGroup) maxGroup = idx.length;
      groups.push({ el, idx });
      groupMap.set(el, idx);
    }
    let wc = null, E = null, detSign = 1;
    if (n >= 3) {
      let W = 0, cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < n; i++) {
        const w = ZOF[els[i]] || 1;
        W += w;
        const i3 = i * 3;
        cx += w * coords[i3]; cy += w * coords[i3 + 1]; cz += w * coords[i3 + 2];
      }
      cx /= W; cy /= W; cz /= W;
      wc = new Float64Array([cx, cy, cz]);
      const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      for (let i = 0; i < n; i++) {
        const w = ZOF[els[i]] || 1;
        const i3 = i * 3;
        const x0 = coords[i3] - cx, x1 = coords[i3 + 1] - cy, x2 = coords[i3 + 2] - cz;
        M[0][0] += w * x0 * x0; M[0][1] += w * x0 * x1; M[0][2] += w * x0 * x2;
        M[1][0] += w * x1 * x0; M[1][1] += w * x1 * x1; M[1][2] += w * x1 * x2;
        M[2][0] += w * x2 * x0; M[2][1] += w * x2 * x1; M[2][2] += w * x2 * x2;
      }
      const vecs = eigSym3(M).vectors;
      E = new Float64Array([
        vecs[0][0], vecs[0][1], vecs[0][2],
        vecs[1][0], vecs[1][1], vecs[1][2],
        vecs[2][0], vecs[2][1], vecs[2][2],
      ]);
      const d = E[0] * (E[4] * E[8] - E[5] * E[7])
        + E[1] * (E[5] * E[6] - E[3] * E[8])
        + E[2] * (E[3] * E[7] - E[4] * E[6]);
      detSign = d > 0 ? 1 : -1;
    }
    return { n, coords, els, elSig, groups, groupMap, maxGroup, wc, E, detSign };
  }
  function mapDescriptors(descA, descB, rounds, ws) {
    const n = descA.n;
    if (n !== descB.n) return { ok: false, why: 'count' };
    if (descA.elSig !== descB.elSig) return { ok: false, why: 'elements' };
    ensureClusterWorkspace(ws, n, descA.maxGroup);
    const coordsA = descA.coords, coordsB = descB.coords;
    const groupsA = descA.groups, mapB = descB.groupMap;
    const costFlat = ws.cost, assignBuf = ws.assign, movedFlat = ws.moved;
    const assignFlat = (outOrder) => {
      for (let g = 0; g < groupsA.length; g++) {
        const ia = groupsA[g].idx;
        const jb = mapB.get(groupsA[g].el);
        const m = ia.length;
        if (m === 1) { outOrder[ia[0]] = jb[0]; continue; }
        for (let r = 0; r < m; r++) {
          const i3 = ia[r] * 3;
          const ax = coordsA[i3], ay = coordsA[i3 + 1], az = coordsA[i3 + 2];
          const rowOff = r * m;
          for (let c = 0; c < m; c++) {
            const j3 = jb[c] * 3;
            const dx = ax - movedFlat[j3], dy = ay - movedFlat[j3 + 1], dz = az - movedFlat[j3 + 2];
            costFlat[rowOff + c] = dx * dx + dy * dy + dz * dz;
          }
        }
        hungarianFlat(costFlat, m, ws, assignBuf);
        for (let k = 0; k < m; k++) outOrder[ia[k]] = jb[assignBuf[k]];
      }
    };
    const startOrders = ws.startOrders;
    let nStarts = 1;
    // 起点 0：原顺序（元素逐一相同）或按元素依次配上
    let sameOrder = true;
    for (let i = 0; i < n; i++) if (descA.els[i] !== descB.els[i]) { sameOrder = false; break; }
    if (sameOrder) {
      for (let i = 0; i < n; i++) startOrders[i] = i;
    } else {
      for (let g = 0; g < groupsA.length; g++) {
        const ia = groupsA[g].idx, jb = mapB.get(groupsA[g].el);
        for (let k = 0; k < ia.length; k++) startOrders[ia[k]] = jb[k];
      }
    }
    if (n >= 3) {
      const faC = descA.wc, fbC = descB.wc, faE = descA.E, fbE = descB.E;
      const fax = faC[0], fay = faC[1], faz = faC[2];
      const fbx = fbC[0], fby = fbC[1], fbz = fbC[2];
      const sgn = descA.detSign * descB.detSign > 0 ? 1 : -1;
      const SIGNS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
      for (let si = 0; si < 4; si++) {
        const s1 = SIGNS[si][0], s2 = SIGNS[si][1], s3 = s1 * s2 * sgn;
        // 组合 3×3 变换 T = faE^T · diag(s1, s2, s3) · fbE
        const t00 = s1 * faE[0] * fbE[0] + s2 * faE[3] * fbE[3] + s3 * faE[6] * fbE[6];
        const t01 = s1 * faE[0] * fbE[1] + s2 * faE[3] * fbE[4] + s3 * faE[6] * fbE[7];
        const t02 = s1 * faE[0] * fbE[2] + s2 * faE[3] * fbE[5] + s3 * faE[6] * fbE[8];
        const t10 = s1 * faE[1] * fbE[0] + s2 * faE[4] * fbE[3] + s3 * faE[7] * fbE[6];
        const t11 = s1 * faE[1] * fbE[1] + s2 * faE[4] * fbE[4] + s3 * faE[7] * fbE[7];
        const t12 = s1 * faE[1] * fbE[2] + s2 * faE[4] * fbE[5] + s3 * faE[7] * fbE[8];
        const t20 = s1 * faE[2] * fbE[0] + s2 * faE[5] * fbE[3] + s3 * faE[8] * fbE[6];
        const t21 = s1 * faE[2] * fbE[1] + s2 * faE[5] * fbE[4] + s3 * faE[8] * fbE[7];
        const t22 = s1 * faE[2] * fbE[2] + s2 * faE[5] * fbE[5] + s3 * faE[8] * fbE[8];
        for (let i = 0; i < n; i++) {
          const i3 = i * 3;
          const x = coordsB[i3] - fbx, y = coordsB[i3 + 1] - fby, z = coordsB[i3 + 2] - fbz;
          movedFlat[i3] = t00 * x + t01 * y + t02 * z + fax;
          movedFlat[i3 + 1] = t10 * x + t11 * y + t12 * z + fay;
          movedFlat[i3 + 2] = t20 * x + t21 * y + t22 * z + faz;
        }
        const cand = ws.curOrder;
        assignFlat(cand);
        let dup = false;
        for (let prev = 0; prev < nStarts; prev++) {
          const off = prev * n;
          let eq = true;
          for (let i = 0; i < n; i++) if (startOrders[off + i] !== cand[i]) { eq = false; break; }
          if (eq) { dup = true; break; }
        }
        if (!dup) {
          startOrders.set(cand.subarray(0, n), nStarts * n);
          nStarts++;
        }
      }
    }
    let bestRmsd = Infinity;
    const bestOrder = ws.bestOrder, refBestOrder = ws.refBestOrder;
    for (let st = 0; st < nStarts; st++) {
      let cur = ws.curOrder, next = ws.nextOrder;
      const off = st * n;
      for (let i = 0; i < n; i++) cur[i] = startOrders[off + i];
      let refBest = Infinity;
      superposeFlat(coordsA, coordsB, n, cur, ws, true);
      for (let round = 0; round < rounds; round++) {
        applyTransformFlat(coordsB, n, ws);
        assignFlat(next);
        let same = true;
        for (let i = 0; i < n; i++) if (next[i] !== cur[i]) { same = false; break; }
        const needRot = !same && round + 1 < rounds;
        const r = superposeFlat(coordsA, coordsB, n, next, ws, needRot);
        if (refBest === Infinity || r < refBest - 1e-9) {
          refBest = r;
          for (let i = 0; i < n; i++) refBestOrder[i] = next[i];
        }
        if (same) break;
        const tmp = cur; cur = next; next = tmp;
      }
      if (bestRmsd === Infinity || refBest < bestRmsd - 1e-9) {
        bestRmsd = refBest;
        for (let i = 0; i < n; i++) bestOrder[i] = refBestOrder[i];
      }
    }
    return { ok: true, rmsd: bestRmsd, order: bestOrder };
  }
  /**
   * 两个结构的原子对应（反应物和产物、两个构象）：只在同种元素之间对，叠合 → 按距离的平方做最优匹配 → 再叠合，最多重复 8 轮。
   * 一个起点容易落进局部最优（两个单体整个换了位置时就是这样），所以从几个起点出发、取 RMSD 最小的：原来的顺序（或按元素依次配上），
   * 以及把两边的主轴（按原子序数加权的二阶矩）对齐的四种转法（主轴的正负号只差一个真转动）。
   * 返回 { ok, order（B 的第 order[i] 个原子对应 A 的第 i 个）, rmsd, changed（顺序是否变了）, why }。
   */
  function mapAtoms(A, B, opts = {}) {
    if (A.length !== B.length) return { ok: false, why: 'count' };
    const descA = makeFrameDesc(A, false, true), descB = makeFrameDesc(B, false, true);
    const res = mapDescriptors(descA, descB, opts.rounds || 8, SCRATCH_WS);
    if (!res.ok) return res;
    const order = new Array(descA.n);
    let changed = false;
    for (let i = 0; i < descA.n; i++) {
      const j = res.order[i];
      order[i] = j;
      if (j !== i) changed = true;
    }
    return { ok: true, order, rmsd: res.rmsd, changed };
  }

  /**
   * IDPP 初始路径（Smidstrup, Pedersen, Stokbro & Jónsson, J. Chem. Phys. 2014, 140, 214106）：
   * 每个中间像的目标原子间距是两端距离的线性插值 d_ij(k)，目标函数 S = Σ (d_ij(k) − |r_i − r_j|)² / |r_i − r_j|⁴，
   * 从线性插值出发，像和像之间用 NEB 的做法（只用垂直于路径切线的力，加沿切线的弹簧力）一起优化。
   * A、B：等长、同序的原子；返回 { frames: [[atom]]（含两端）, iterations, fmax, minDist: 每帧最近的两原子距离 }。
   */
  function idpp(A, B, opts = {}) {
    // Without a clock the solver never yields. Keep the original synchronous API in the worker.
    return solveIdpp(A, B, opts, null).next().value;
  }
  /** Local files and restrictive WebViews can block worker creation. Use the same solver in
      short slices there, retaining its buffers and cancellation points between event-loop turns. */
  async function idppInSlices(A, B, opts = {}) {
    let deadline;
    const solver = solveIdpp(A, B, opts, () => performance.now() >= deadline);
    for (;;) {
      if (opts.cancelled?.()) throw new Error('stopped');
      deadline = performance.now() + 8;
      const step = solver.next();
      if (step.done) return step.value;
      if (typeof scheduler !== 'undefined' && scheduler.yield) await scheduler.yield();
      else await new Promise((resume) => setTimeout(resume, 0));
    }
  }
  // Fixed-arity, scaled Euclidean norm for the hot pair loop. Carry the rounding
  // error of the first sum into the third term, as in the reference Math.hypot.
  function norm3(x, y, z) {
    const m = Math.max(Math.abs(x), Math.abs(y), Math.abs(z));
    if (m === 0) return 0;
    const a = x / m, b = y / m, c = z / m;
    const aa = a * a, bb = b * b;
    const sum = aa + bb, error = (sum - aa) - bb;
    return Math.sqrt(sum + (c * c - error)) * m;
  }
  function* solveIdpp(A, B, opts, pause) {
    const n = A.length;
    if (n !== B.length) throw new Error('idpp:count');
    const nim = Math.max(1, Math.min(30, Math.round(opts.images ?? 8)));
    const steps = opts.steps ?? 1500, kspring = opts.k ?? 1.0, tol = opts.fmax ?? 5e-3, maxMove = 0.05;
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const nPairs = (n * (n - 1)) / 2;
    if (nPairs * 2 * Float64Array.BYTES_PER_ELEMENT > 128 * 1024 * 1024) throw new Error('idpp:memory');
    if (n < 2 || !A.every(valid) || !B.every(valid)) throw new Error('idpp:geometry');
    function valid(a) { return a && Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z); }
    if (!Number.isFinite(nim) || !Number.isSafeInteger(steps) || steps < 1 ||
        !Number.isFinite(kspring) || !Number.isFinite(tol) || kspring < 0 || tol < 0) throw new Error('idpp:options');
    const pa = A.map(P), pb0 = B.map(P), pb = superpose(pa, pb0).apply(pb0); // 先把 B 叠到 A 上，去掉整体转动
    const dA = new Float64Array(nPairs), dB = new Float64Array(nPairs);
    for (let i = 0, q = 0; i < n; i++) {
      if (pause && !(i % 16) && pause()) yield;
      const ax = pa[i][0], ay = pa[i][1], az = pa[i][2];
      const bx = pb[i][0], by = pb[i][1], bz = pb[i][2];
      for (let j = i + 1; j < n; j++, q++) {
        dA[q] = Math.hypot(ax - pa[j][0], ay - pa[j][1], az - pa[j][2]);
        dB[q] = Math.hypot(bx - pb[j][0], by - pb[j][1], bz - pb[j][2]);
      }
    }
    const nImgTotal = nim + 2, n3 = n * 3;
    const coords = new Float64Array(nImgTotal * n3);
    for (let k = 0; k < nImgTotal; k++) {
      const t = k / (nim + 1), omt = 1 - t, off = k * n3;
      for (let i = 0; i < n; i++) {
        const i3 = off + i * 3;
        coords[i3] = pa[i][0] * omt + pb[i][0] * t;
        coords[i3 + 1] = pa[i][1] * omt + pb[i][1] * t;
        coords[i3 + 2] = pa[i][2] * omt + pb[i][2] * t;
      }
    }
    const gradBuf = new Float64Array(n3);
    const tauBuf = new Float64Array(n3);
    const forces = new Float64Array(nim * n3);
    const vel = new Float64Array(nim * n3);
    let it = 0, fmax = Infinity, linearMin = Infinity;
    for (; it < steps; it++) {
      if (onProgress && it % 25 === 0) onProgress(it, steps);
      fmax = 0;
      for (let k = 1; k <= nim; k++) {
        const t = k / (nim + 1), omt = 1 - t;
        const off = k * n3, prevOff = (k - 1) * n3, nextOff = (k + 1) * n3, fOff = (k - 1) * n3;
        gradBuf.fill(0);
        // ∂S/∂r：S_ij = (target − d)² d⁻⁴ ; dS/dd = −2(target − d) d⁻⁴ − 4(target − d)² d⁻⁵
        let q = 0;
        for (let i = 0; i < n; i++) {
          if (pause && !(i % 16) && pause()) yield;
          const i3 = i * 3;
          const xi = coords[off + i3], yi = coords[off + i3 + 1], zi = coords[off + i3 + 2];
          let gix = gradBuf[i3], giy = gradBuf[i3 + 1], giz = gradBuf[i3 + 2];
          for (let j = i + 1; j < n; j++, q++) {
            const j3 = j * 3;
            const dx = xi - coords[off + j3];
            const dy = yi - coords[off + j3 + 1];
            const dz = zi - coords[off + j3 + 2];
            // Preserve the reference norm and powers. Small rounding changes here accumulate
            // over many quick-min steps on paths with a large rotation.
            const dist = norm3(dx, dy, dz);
            if (it === 0 && dist < linearMin) linearMin = dist;
            const d = dist > 0.1 ? dist : 0.1;
            const target = dA[q] * omt + dB[q] * t;
            const diff = target - d;
            const dS = -2 * diff / d ** 4 - 4 * diff ** 2 / d ** 5;
            const scale = dS / d;
            const vx = dx * scale, vy = dy * scale, vz = dz * scale;
            gix += vx; giy += vy; giz += vz;
            gradBuf[j3] -= vx; gradBuf[j3 + 1] -= vy; gradBuf[j3 + 2] -= vz;
          }
          gradBuf[i3] = gix; gradBuf[i3 + 1] = giy; gradBuf[i3 + 2] = giz;
        }
        let tauSq = 0, dnSq = 0, dpSq = 0;
        for (let i = 0; i < n; i++) {
          const i3 = i * 3;
          const cx = coords[off + i3], cy = coords[off + i3 + 1], cz = coords[off + i3 + 2];
          const nx = coords[nextOff + i3], ny = coords[nextOff + i3 + 1], nz = coords[nextOff + i3 + 2];
          const px = coords[prevOff + i3], py = coords[prevOff + i3 + 1], pz = coords[prevOff + i3 + 2];
          const tx = nx - px, ty = ny - py, tz = nz - pz;
          tauBuf[i3] = tx; tauBuf[i3 + 1] = ty; tauBuf[i3 + 2] = tz;
          tauSq += tx * tx + ty * ty + tz * tz;
          const dnx = nx - cx, dny = ny - cy, dnz = nz - cz;
          dnSq += dnx * dnx + dny * dny + dnz * dnz;
          const dpx = cx - px, dpy = cy - py, dpz = cz - pz;
          dpSq += dpx * dpx + dpy * dpy + dpz * dpz;
        }
        const invTn = 1 / (Math.sqrt(tauSq) || 1);
        let fdot = 0;
        for (let i = 0; i < n; i++) {
          const i3 = i * 3;
          const tx = tauBuf[i3] * invTn, ty = tauBuf[i3 + 1] * invTn, tz = tauBuf[i3 + 2] * invTn;
          tauBuf[i3] = tx; tauBuf[i3 + 1] = ty; tauBuf[i3 + 2] = tz;
          fdot += gradBuf[i3] * tx + gradBuf[i3 + 1] * ty + gradBuf[i3 + 2] * tz;
        }
        fdot = -fdot;
        const fs = kspring * (Math.sqrt(dnSq) - Math.sqrt(dpSq));
        for (let i = 0; i < n; i++) {
          const i3 = i * 3;
          const fx = (-gradBuf[i3] - tauBuf[i3] * fdot) + tauBuf[i3] * fs;
          const fy = (-gradBuf[i3 + 1] - tauBuf[i3 + 1] * fdot) + tauBuf[i3 + 1] * fs;
          const fz = (-gradBuf[i3 + 2] - tauBuf[i3 + 2] * fdot) + tauBuf[i3 + 2] * fs;
          forces[fOff + i3] = fx; forces[fOff + i3 + 1] = fy; forces[fOff + i3 + 2] = fz;
          const fn = norm3(fx, fy, fz);
          if (fn > fmax) fmax = fn;
        }
      }
      if (!Number.isFinite(fmax)) throw new Error('idpp:geometry');
      if (fmax < tol) break;
      // 简单的速度投影步进（quick-min），每步位移不超过 0.05 Å
      for (let k = 1; k <= nim; k++) {
        const off = k * n3, fOff = (k - 1) * n3;
        let vf = 0, ff = 0;
        for (let i = 0; i < n; i++) {
          const i3 = i * 3;
          const fx = forces[fOff + i3], fy = forces[fOff + i3 + 1], fz = forces[fOff + i3 + 2];
          vf += vel[fOff + i3] * fx + vel[fOff + i3 + 1] * fy + vel[fOff + i3 + 2] * fz;
          ff += fx * fx + fy * fy + fz * fz;
        }
        const proj = vf > 0 ? vf / (ff || 1) : 0;
        for (let i = 0; i < n; i++) {
          const i3 = i * 3;
          const fx = forces[fOff + i3], fy = forces[fOff + i3 + 1], fz = forces[fOff + i3 + 2];
          const vx = (vf > 0 ? fx * proj : 0) + fx * 0.02;
          const vy = (vf > 0 ? fy * proj : 0) + fy * 0.02;
          const vz = (vf > 0 ? fz * proj : 0) + fz * 0.02;
          vel[fOff + i3] = vx; vel[fOff + i3 + 1] = vy; vel[fOff + i3 + 2] = vz;
          let sx = vx * 0.1, sy = vy * 0.1, sz = vz * 0.1;
          const s = norm3(sx, sy, sz);
          if (s > maxMove) {
            const sc = maxMove / s;
            sx *= sc; sy *= sc; sz *= sc;
          }
          coords[off + i3] += sx; coords[off + i3 + 1] += sy; coords[off + i3 + 2] += sz;
        }
      }
    }
    const minDist = new Array(nImgTotal);
    const frames = new Array(nImgTotal);
    for (let k = 0; k < nImgTotal; k++) {
      const off = k * n3;
      let m = Infinity;
      for (let i = 0; i < n; i++) {
        if (pause && !(i % 16) && pause()) yield;
        const i3 = off + i * 3;
        const xi = coords[i3], yi = coords[i3 + 1], zi = coords[i3 + 2];
        for (let j = i + 1; j < n; j++) {
          const j3 = off + j * 3;
          const d = Math.hypot(xi - coords[j3], yi - coords[j3 + 1], zi - coords[j3 + 2]);
          if (d < m) m = d;
        }
      }
      minDist[k] = m;
      const frame = new Array(n);
      for (let i = 0; i < n; i++) {
        const i3 = off + i * 3;
        frame[i] = atom(A[i].el, coords[i3], coords[i3 + 1], coords[i3 + 2]);
      }
      frames[k] = frame;
    }
    if (!minDist.every(Number.isFinite) || !Number.isFinite(linearMin)) throw new Error('idpp:geometry');
    return { frames, iterations: it, fmax, minDist, converged: it < steps,
      linearMin: Math.min(linearMin, minDist[0], minDist[nImgTotal - 1]) };
  }
  /** 同样的端点，纯线性插值（对照用）。 */
  function linearPath(A, B, images = 8) {
    const pa = A.map(P), pb = superpose(pa, B.map(P)).apply(B.map(P));
    const out = [];
    for (let k = 0; k <= images + 1; k++) { const t = k / (images + 1); out.push(pa.map((p, i) => atom(A[i].el, ...add(mul(p, 1 - t), mul(pb[i], t))))); }
    return out;
  }

  // ── 构象系综 ─────────────────────────────────────────────────────────
  const toKcal = (e, unit) => (unit === 'kcal' ? e : unit === 'kj' ? e / 4.184 : unit === 'ev' ? e * (HARTREE_KCAL / HARTREE_EV) : e * HARTREE_KCAL);
  /** Boltzmann 布居：能量（任意零点，单位 unit）→ 相对能量（kcal/mol）和布居（和为 1）。T 默认 298.15 K。
      注意这是电子能（或力场能）的布居，不是自由能布居。 */
  function boltzmann(energies, unit = 'eh', T = 298.15) {
    const kc = energies.map((e) => toKcal(e, unit));
    const min = Math.min(...kc.filter(Number.isFinite));
    const rel = kc.map((e) => e - min);
    const w = rel.map((e) => (Number.isFinite(e) ? Math.exp(-e / (KB_KCAL * T)) : 0));
    const Z = w.reduce((s, x) => s + x, 0) || 1;
    return { rel, pop: w.map((x) => x / Z), weight: w }; // weight：最低的那个是 1
  }
  /**
   * 构象归簇：按能量从低到高，每个构象和已有各簇的代表（簇里能量最低的）比 RMSD（叠合后），小于阈值就归进去。
   * opts: { rmsd = 0.5 Å, heavy = true（只比重原子）, permute = false（同种元素之间按最优对应比，近似处理对称等价的原子）,
   *         window = Infinity（kcal/mol，超出能量窗的丢掉）, unit, T, onProgress }。
   * 返回 { clusters: [{ rep, members, rel, pop, maxRmsd }], kept, dropped, hasEnergy }，rep / members 是输入里的下标。
   */
  function* solveClusterConformers(frames, opts, pause) {
    const thr = opts.rmsd ?? 0.5, heavy = opts.heavy !== false, permute = !!opts.permute;
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    const E = frames.map((f) => (Number.isFinite(f.energy) ? f.energy : NaN));
    const hasE = E.some(Number.isFinite);
    const bz = hasE ? boltzmann(E.map((e) => (Number.isFinite(e) ? e : Infinity)), opts.unit || 'eh', opts.T || 298.15) : { rel: E.map(() => 0) };
    const idx = frames.map((_, i) => i).filter((i) => !hasE || bz.rel[i] <= (opts.window ?? Infinity));
    const dropped = frames.length - idx.length;
    idx.sort((a, b) => (bz.rel[a] - bz.rel[b]) || a - b);
    const total = idx.length;
    const descs = new Array(total);
    let maxN = 0, maxGroup = 0;
    for (let m = 0; m < total; m++) {
      if (pause && m && pause()) yield;
      const d = makeFrameDesc(frames[idx[m]].atoms, heavy, permute);
      descs[m] = d;
      if (d.n > maxN) maxN = d.n;
      if (permute && d.maxGroup > maxGroup) maxGroup = d.maxGroup;
    }
    const ws = createClusterWorkspace(maxN, maxGroup);
    const reps = [];
    for (let m = 0; m < total; m++) {
      const i = idx[m];
      const di = descs[m];
      let home = null;
      for (let k = 0; k < reps.length; k++) {
        if (pause && pause()) yield;
        const c = reps[k];
        const dr = c.desc;
        if (dr.n !== di.n) continue;
        let r;
        if (permute) {
          const map = mapDescriptors(dr, di, 4, ws);
          r = map.ok ? map.rmsd : Infinity;
        } else {
          r = superposeFlat(dr.coords, di.coords, dr.n, null, ws, false);
        }
        if (r < thr) { home = c; c.rmsds.push(r); break; }
      }
      if (home) home.members.push(i);
      else reps.push({ rep: i, desc: di, members: [i], rmsds: [0] });
      if (onProgress) onProgress(m, total);
    }
    // 簇的布居 = 成员布居之和（按全部保留的构象归一化）
    const keptE = idx.map((i) => E[i]);
    const b2 = hasE ? boltzmann(keptE, opts.unit || 'eh', opts.T || 298.15) : null;
    const popOf = new Map(idx.map((i, k) => [i, b2 ? b2.pop[k] : 1 / idx.length]));
    const clusters = reps.map((c) => ({ rep: c.rep, members: c.members, rel: hasE ? bz.rel[c.rep] : null, pop: c.members.reduce((s, i) => s + popOf.get(i), 0), maxRmsd: Math.max(...c.rmsds) }));
    return { clusters, kept: idx.length, dropped, hasEnergy: hasE };
  }
  function clusterConformers(frames, opts = {}) {
    return solveClusterConformers(frames, opts, null).next().value;
  }
  async function clusterConformersInSlices(frames, opts = {}) {
    let deadline;
    const solver = solveClusterConformers(frames, opts, () => performance.now() >= deadline);
    for (;;) {
      if (opts.cancelled?.()) throw new Error('stopped');
      deadline = performance.now() + 8;
      const step = solver.next();
      if (step.done) return step.value;
      if (typeof scheduler !== 'undefined' && scheduler.yield) await scheduler.yield();
      else await new Promise((resume) => setTimeout(resume, 0));
    }
  }

  // ── 键级和 R/S、E/Z ─────────────────────────────────────────────────
  // 只有坐标时先推键级：每个原子按元素取最低的、不小于成键数的常见价态，差几就要几个“多出来的键级”，
  // 在相邻的原子之间分配（短的键优先，回溯求恰好满足；芳环会得到一种凯库勒式，对 CIP 没有影响）。
  // 带电的写法只认几种常见的：四配位 N⁺、硝基和 N-氧化物（N⁺–O⁻）、分配不完的端位 O / S 当作负离子、
  // 结构总电荷为正时三配位 N 可以是 N⁺（吡啶鎓、亚胺鎓）。推出的形式电荷之和要等于给定的总电荷，否则不标。
  const VALENCE = { H: [1], B: [3], C: [4], N: [3], O: [2], F: [1], Si: [4], P: [3, 5], S: [2, 4, 6], Cl: [1], Br: [1], I: [1], Se: [2, 4, 6] };
  /** 返回 { ok, orders: [[i, j, 1|2|3]], charges: [形式电荷], why }。why ∈ elements | valence | charge | search。 */
  function bondOrders(atoms, bondList = bonds(atoms), charge = 0) {
    const n = atoms.length;
    if (!n) return { ok: false, why: 'elements' };
    if (atoms.some((a) => !VALENCE[a.el])) return { ok: false, why: 'elements' };
    const adj = atoms.map(() => []);
    bondList.forEach(([i, j], k) => { adj[i].push(k); adj[j].push(k); });
    const deg = adj.map((a) => a.length);
    const other = (k, i) => (bondList[k][0] === i ? bondList[k][1] : bondList[k][0]);
    const q = new Array(n).fill(0), v = new Array(n);
    const terminalO = (i) => adj[i].map((k) => other(k, i)).filter((j) => (atoms[j].el === 'O' || atoms[j].el === 'S') && deg[j] === 1);
    for (let i = 0; i < n; i++) {
      const a = atoms[i].el;
      if (a === 'N' && deg[i] === 4) { q[i] = 1; v[i] = 4; for (const j of terminalO(i).slice(0, 1)) { q[j] = -1; v[j] = 1; } continue; }
      if (a === 'N' && deg[i] === 3 && terminalO(i).length) { q[i] = 1; v[i] = 4; const j = terminalO(i)[0]; q[j] = -1; v[j] = 1; continue; }
    }
    for (let i = 0; i < n; i++) {
      if (v[i] !== undefined) continue;
      const opts = VALENCE[atoms[i].el].filter((x) => x >= deg[i]);
      if (!opts.length) return { ok: false, why: 'valence' };
      v[i] = opts[0];
    }
    // 键长和“单键长度”（共价半径之和）的比，越小越像多重键
    const ratio = bondList.map(([i, j, d]) => (d ?? distance(atoms, i, j)) / (cov(atoms[i].el) + cov(atoms[j].el)));
    const LIMIT = 200000;
    function solve(need) {
      const res = need.slice(), ord = new Int8Array(bondList.length);
      let best = null, bestDef = Infinity, steps = 0;
      const options = (i) => adj[i].filter((k) => ord[k] < 2 && res[other(k, i)] > 0).sort((a, b) => ratio[a] - ratio[b]);
      function rec(skip) {
        if (++steps > LIMIT || bestDef === 0) return;
        let pick = -1, po = null;
        for (let i = 0; i < n; i++) {
          if (res[i] <= 0 || skip.has(i)) continue;
          const o = options(i);
          if (!o.length) continue;
          if (!po || o.length < po.length) { pick = i; po = o; if (o.length === 1) break; }
        }
        if (pick < 0) { const def = res.reduce((s, x) => s + Math.max(0, x), 0); if (def < bestDef) { bestDef = def; best = ord.slice(); } return; }
        for (const k of po) {
          const j = other(k, pick);
          ord[k]++; res[pick]--; res[j]--;
          rec(skip);
          ord[k]--; res[pick]++; res[j]++;
          if (bestDef === 0 || steps > LIMIT) return;
        }
        skip.add(pick); rec(skip); skip.delete(pick); // 这个原子留着不满足（带电或自由基），看别的能不能都满足
      }
      rec(new Set());
      return { ord: best, def: bestDef, res: best ? need.map((x, i) => x - adj[i].reduce((s, k) => s + best[k], 0)) : need, timedOut: steps > LIMIT };
    }
    const need = v.map((x, i) => x - deg[i]);
    let r = solve(need);
    // 正电荷：三配位 N 依次试作 N⁺（多要一个键级）
    if (r.def > 0 && charge > q.reduce((s, x) => s + x, 0)) {
      const cand = atoms.map((a, i) => i).filter((i) => atoms[i].el === 'N' && deg[i] === 3 && q[i] === 0 && r.res[i] === 0);
      for (const i of cand.slice(0, 40)) {
        const need2 = need.slice(); need2[i] += 1;
        const r2 = solve(need2);
        if (r2.def < r.def) { r = r2; q[i] = 1; v[i] = 4; need[i] += 1; if (r.def === 0) break; }
      }
    }
    if (!r.ord) return { ok: false, why: r.timedOut ? 'search' : 'valence' };
    // 剩下的：端位 O / S 差一个键级 → −1；别的原子差键级说明推不出来
    for (let i = 0; i < n; i++) {
      if (r.res[i] <= 0) continue;
      if ((atoms[i].el === 'O' || atoms[i].el === 'S') && deg[i] === 1 && r.res[i] === 1) { q[i] -= 1; continue; }
      return { ok: false, why: r.timedOut ? 'search' : 'valence' };
    }
    if (q.reduce((s, x) => s + x, 0) !== Math.round(charge)) return { ok: false, why: 'charge', charges: q };
    return { ok: true, orders: bondList.map(([i, j], k) => [i, j, 1 + r.ord[k]]), charges: q };
  }
  /** 写一个带键级和形式电荷的 V2000 MOL 块（给 OpenChemLib / RDKit 读）。 */
  function molBlock(atoms, bo, title = 'molastria') {
    const f = (x) => x.toFixed(4).padStart(10);
    const L = [title.slice(0, 80), '  MolAstria workbench', '', `${String(atoms.length).padStart(3)}${String(bo.orders.length).padStart(3)}  0  0  0  0  0  0  0  0999 V2000`];
    for (const a of atoms) L.push(`${f(a.x)}${f(a.y)}${f(a.z)} ${a.el.padEnd(3)} 0  0  0  0  0  0  0  0  0  0  0  0`);
    for (const [i, j, o] of bo.orders) L.push(`${String(i + 1).padStart(3)}${String(j + 1).padStart(3)}${String(o).padStart(3)}  0`);
    const ch = bo.charges.map((c, i) => [i, c]).filter(([, c]) => c);
    for (let k = 0; k < ch.length; k += 8) { const part = ch.slice(k, k + 8); L.push(`M  CHG${String(part.length).padStart(3)}${part.map(([i, c]) => `${String(i + 1).padStart(4)}${String(c).padStart(4)}`).join('')}`); }
    L.push('M  END');
    return L.join('\n') + '\n';
  }
  /**
   * R/S 和 E/Z（只看三维坐标）。OCL 是 OpenChemLib 模块（浏览器里从 jsDelivr 载入，node 里是 npm 的 openchemlib）。
   * 返回 { ok, centres: [[原子, 'R'|'S']], bonds: [[i, j, 'E'|'Z']], unsure: 个数, why }；原子编号和输入一致。
   */
  function cipLabels(OCL, atoms, charge = 0, bondList = bonds(atoms)) {
    const bo = bondOrders(atoms, bondList, charge);
    if (!bo.ok) return { ok: false, why: bo.why, centres: [], bonds: [], unsure: 0 };
    const M = OCL.Molecule;
    const mol = M.fromMolfile(molBlock(atoms, bo));
    mol.ensureHelperArrays(M.cHelperCIP);
    if (mol.getAllAtoms() !== atoms.length) return { ok: false, why: 'ocl', centres: [], bonds: [], unsure: 0 };
    const centres = [], dbl = [];
    let unsure = 0;
    for (let i = 0; i < atoms.length; i++) {
      if (!mol.isAtomStereoCenter(i)) continue;
      const p = mol.getAtomCIPParity(i);
      if (p === M.cAtomCIPParityRorM) centres.push([i, 'R']);
      else if (p === M.cAtomCIPParitySorP) centres.push([i, 'S']);
      else if (p === M.cAtomCIPParityProblem) unsure++;
    }
    for (let b = 0; b < mol.getAllBonds(); b++) {
      if (mol.getBondOrder(b) !== 2) continue;
      const p = mol.getBondCIPParity(b);
      const i = mol.getBondAtom(0, b), j = mol.getBondAtom(1, b);
      if (p === M.cBondCIPParityEorP) dbl.push([Math.min(i, j), Math.max(i, j), 'E']);
      else if (p === M.cBondCIPParityZorM) dbl.push([Math.min(i, j), Math.max(i, j), 'Z']);
      else if (p === M.cBondCIPParityProblem) unsure++;
    }
    return { ok: true, centres, bonds: dbl, unsure, charges: bo.charges };
  }

  const pure = {
    SYMBOLS, ZOF, BOHR, HARTREE_KCAL, HARTREE_EV, HARTREE_KJ, COV, VDW, cov, vdw, element, FORMATS, EXT,
    cellFromParams, cellParams, inv3, fracToCart, cartToFrac, bonds, fragments,
    detectFormat, commentEnergy, plainText, parseAny, explain, cdxmlToMol, symop, write, writeXyz, writePdb, writeMol, writeCif, writePoscar, writeGjf, packProjectFrames, unpackProjectFrames,
    PRESETS, crystal, supercell, slab, distance, angle, dihedral, measure, measurementCsv, centroid, superpose, rmsdOf, hungarian, eigSym3, mapAtoms, idpp, idppInSlices, linearPath,
    boltzmann, clusterConformers, clusterConformersInSlices, toKcal, VALENCE, bondOrders, molBlock, cipLabels,
  };
  if (typeof module === 'object' && module.exports) module.exports = pure;
  else root.MolAstriaWB = pure;
})(typeof self !== 'undefined' ? self : this);
