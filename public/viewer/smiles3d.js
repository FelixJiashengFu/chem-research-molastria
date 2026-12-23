/* SMILES → 三维坐标：搭几个构象、补齐氢，用 MMFF94s+ 力场各自优化，按力场能量排序。
   用 OpenChemLib（BSD-3，https://github.com/cheminfo/openchemlib-js）的 ConformerGenerator（扭转角库）和 ForceFieldMMFF94，
   第一次用时从 jsDelivr 载入，版本写死（openchemlib.js 约 1.1 MB、resources.json 约 1.4 MB，未压缩）。
   限时和备用站由 cdn-load.js 管（window.MolAstriaCDN，每一页都有）。
   计算放在 Web Worker 里，页面不会卡住；“停止”直接结束 Worker。不支持 module Worker 的浏览器就在页面里算。
   embed() 是纯函数，OCL 由调用者传入（浏览器里是 jsDelivr 的模块，node 里是 npm 的 openchemlib），tools/code-test.mjs 测它。
   返回的提示只给代号（warnings），中文说明由页面写，这样界面翻译照常起作用。读不了的原因两种语言都在这里（explain），几个页面说同一句话。
   写坏了的 SMILES 不能当成读懂了：OpenChemLib 遇到没写完的括号、少了一个原子的芳环、五根键的碳都不报错，得到的是另一个分子，
   所以先用 shape() 查写法，再查价态。
   用法：MolAstriaSmiles3D.run(smiles, { onProgress }) → Promise<结果>；MolAstriaSmiles3D.stop()；toXYZ(结果) 得到多帧 XYZ；
   MolAstriaSmiles3D.read(文字, { signal }) → Promise<{ smiles, by, name, zh, … } | { error, … }>：名字、CAS 号、分子式、InChI 或 SMILES 都行，
   一看就是 SMILES 的直接返回，别的才载入 ../molecule/molecule-core.js 去查。 */
(function (root) {
  'use strict';

  const VERSION = '9.25.1';
  const BASE = `https://cdn.jsdelivr.net/npm/openchemlib@${VERSION}/dist/`;

  /** SMILES 的写法对不对（括号、环编号、键、方括号、不认识的字符），不管价态。返回 { ok: true, atoms, tokens } 或
      { ok: false, why, at（第几个字符，从 0 数）, text }。why：paren 没闭合 | extra 多出来的右括号 | empty-paren | bracket | ring 只出现一次 |
      ring-small 环里少了原子 | bond | char | aromatic。会和 embed() 一起被转成文本放进 Worker，不能用外面的东西。 */
  function shape(smi) {
    const bond = '-=#$:~/\\', open = [], rings = new Map(), joined = new Set(), tokens = [];
    let i = 0, prev = -1, last = '', lower = false, ringed = false;
    const no = (why, at = i, text = smi[at] || '') => ({ ok: false, why, at, text });
    const link = (a, b) => joined.add(a < b ? `${a}-${b}` : `${b}-${a}`);
    while (i < smi.length) {
      const ch = smi[i], rest = smi.slice(i);
      let m;
      if (ch === '[') {
        m = /^\[\d{0,3}(?:[A-Z][a-z]?|[bcnops]|se|as|te|si|\*)(?:@{1,2}(?:(?:TH|AL|SP|TB|OH)\d{1,2})?)?(?:H\d*)?(?:[+-]\d{1,2}|\++|-+)?(?::\d+)?\]/.exec(rest);
        if (!m) return no('bracket', i, /^\[[^\]]*\]?/.exec(rest)[0]);
      } else m = /^(?:Cl|Br|[BCNOPSFI*bcnops])/.exec(rest);
      if (m) {
        if (/^[a-z]/.test(m[0])) lower = true;
        tokens.push(m[0]);
        if (prev >= 0 && last !== 'dot') link(prev, tokens.length - 1);
        prev = tokens.length - 1; i += m[0].length; last = 'atom';
        continue;
      }
      m = /^(?:\d|%\d\d|%\(\d{1,5}\))/.exec(rest);
      if (m) {
        if (prev < 0 || (last !== 'atom' && last !== 'bond')) return no('char', i, m[0]);
        const id = m[0].replace(/\D/g, ''), from = rings.get(id);
        if (!from) rings.set(id, { atom: prev, at: i });
        else {
          if (from.atom === prev || joined.has(`${Math.min(from.atom, prev)}-${Math.max(from.atom, prev)}`)) return no('ring-small', i, id);
          link(from.atom, prev); rings.delete(id); ringed = true;
        }
        i += m[0].length; last = 'atom';
        continue;
      }
      if (ch === '(') { if (last !== 'atom') return no('empty-paren'); open.push({ at: i, prev }); last = 'open'; }
      else if (ch === ')') { if (!open.length) return no('extra'); if (last !== 'atom') return no(last === 'bond' ? 'bond' : 'empty-paren', last === 'bond' ? i - 1 : i); prev = open.pop().prev; }
      else if (ch === '.') { if (last !== 'atom') return no('bond'); last = 'dot'; i++; continue; }
      else if (bond.includes(ch)) { if (last === 'bond' || last === 'dot' || !tokens.length) return no('bond'); last = 'bond'; i++; continue; }
      else return no('char');
      if (ch === ')') last = 'atom';
      i++;
    }
    if (open.length) return no('paren', open[open.length - 1].at);
    if (rings.size) { const [id, r] = [...rings][0]; return no('ring', r.at, id); }
    if (last !== 'atom') return no('bond', smi.length - 1);
    if (lower && !ringed) return no('aromatic', 0);
    return { ok: true, atoms: tokens.length, tokens };
  }

  /** 纯函数：一个 SMILES → { frames:[{atoms:[{el,x,y,z}], energy}], charge, mult, … }，出错时 { error, … }。
      会和 shape() 一起被转成文本放进 Worker，所以只能用参数、shape 和自己里面定义的东西。 */
  function embed(OCL, smiles, opts, progress) {
    const o = Object.assign({ conformers: 8, seed: 1, maxHeavy: 100 }, opts || {});
    const M = OCL.Molecule;
    let smi = String(smiles || '').trim();
    if (o.molfile) { // 平面的 MOL（ChemDraw 那种，只有连接关系和楔形键）：先变成 SMILES，下面的核对一样都不少
      try { smi = M.fromMolfile(o.molfile).toIsomericSmiles(); } catch { smi = ''; }
      if (!smi) return { error: 'molfile' };
    }
    if (!smi) return { error: 'empty' };
    if (/\s/.test(smi)) return { error: 'parse', detail: 'whitespace' };
    if (smi.includes('*')) return { error: 'rgroup' }; // 连接点（R 基团）：OpenChemLib 会把 * 当成碳，悄悄变成另一个分子
    const form = shape(smi);
    if (!form.ok) return { error: 'parse', why: form.why, at: form.at, text: form.text, detail: form.why === 'ring' ? `ring closure ${form.text} at ${form.at + 1}` : `${form.why} at ${form.at + 1}` };
    const alien = form.tokens.find((k) => { const el = /^\[\d*([A-Z][a-z]?|[a-z]{1,2})/.exec(k)?.[1]; return el && !M.getAtomicNoFromLabel(el[0].toUpperCase() + el.slice(1)); });
    if (alien) return { error: 'parse', why: 'bracket', at: smi.indexOf(alien), text: alien, detail: 'unknown element' };
    let mol;
    try { mol = M.fromSmiles(smi); } catch (e) { return { error: 'parse', detail: String((e && e.message) || e).replace(/^[\s\S]*?SmilesParser:\s*/, '') }; }
    const heavy = mol.getAllAtoms();
    if (!heavy) return { error: 'empty' };
    if (heavy > o.maxHeavy) return { error: 'big', heavy, max: o.maxHeavy };
    mol.ensureHelperArrays(M.cHelperParities);
    const wrong = valence(form.tokens, mol);
    if (wrong) return wrong;
    const changed = bracketH(smi, mol);
    if (changed) return { error: 'hcount', ...changed };
    let charge = 0, unpaired = 0, hydrogens = 0, unspecified = 0, electrons = 0;
    for (let i = 0; i < heavy; i++) {
      charge += mol.getAtomCharge(i);
      const r = mol.getAtomRadical(i);
      if (r === M.cAtomRadicalStateD) unpaired += 1;
      else if (r === M.cAtomRadicalStateT) unpaired += 2;
      hydrogens += mol.getImplicitHydrogens(i);
      electrons += mol.getAtomicNo(i) + mol.getImplicitHydrogens(i);
      if (mol.getAtomParity(i) === M.cAtomParityUnknown) unspecified++;
    }
    for (let b = 0; b < mol.getBonds(); b++) if (mol.getBondParity(b) === M.cBondParityUnknown) unspecified++;
    electrons -= charge;
    const total = heavy + hydrogens;
    const fragments = mol.getFragments().length;
    // 立体构型由三维坐标重新认一遍（去掉氢再比），用来确认每个构象都是同一个立体异构体。
    // 两边都转成 SMILES 再读回来，只比 SMILES 写得出的立体信息（联芳基的轴手性写不进 SMILES，比了就永远对不上）；
    // 用 V3000 的 molfile，V2000 存不下 [I-] 这种没有氢的二配位原子，读回来会多一个氢。
    const noH = (c) => { const m = M.fromMolfile(c.toMolfileV3()); m.removeExplicitHydrogens(); return m; };
    const stereoOf = (c) => M.fromSmiles(noH(c).toIsomericSmiles()).getIDCode(); // idcode 是规范的，带立体信息
    const warnings = [];
    let source = smi, fixed = '';
    try {
      if (unspecified) { // 没写构型：先搭一个，按它定下构型，后面的构象都用这一种
        const first = new OCL.ConformerGenerator(o.seed).getOneConformerAsMolecule(M.fromSmiles(smi));
        if (!first) return { error: 'embed' };
        fixed = noH(first).toIsomericSmiles();
        source = fixed;
        warnings.push('unspecified');
      }
      const target = M.fromSmiles(M.fromSmiles(source).toIsomericSmiles()).getIDCode();
      const stereoSmiles = fixed || smi; // 写进 XYZ 注释的：原样的 SMILES，或者补上构型的那一个
      // 力场在浏览器里算得慢（大约和原子数的平方成正比），大分子少搭几个构象、少迭代几步
      // wide：计算工作台的构象页要多搭一些（小分子最多 30 个）
      const cap = o.wide ? (total <= 40 ? 30 : total <= 80 ? 12 : total <= 150 ? 4 : 1) : (total <= 40 ? 8 : total <= 80 ? 4 : total <= 150 ? 2 : 1);
      const want = Math.max(1, Math.min(o.conformers, cap));
      const maxIts = total > 100 ? 500 : 2000;
      const gen = new OCL.ConformerGenerator(o.seed);
      if (!gen.initializeConformers(M.fromSmiles(source))) return { error: 'embed' };
      const raw = [];
      let mismatched = 0;
      for (let k = 0; k < want * 3 && raw.length < want; k++) {
        const c = gen.getNextConformerAsMolecule(null);
        if (!c) break;
        if (stereoOf(c) !== target) { mismatched++; continue; }
        raw.push(c);
      }
      if (!raw.length) return { error: 'stereo' };
      if (mismatched) warnings.push('stereo-dropped');
      let ff = 'MMFF94s+';
      const frames = [];
      for (let k = 0; k < raw.length; k++) {
        if (progress) progress(k + 1, raw.length);
        const c = raw[k];
        let energy = null;
        if (ff) {
          // 力场算不出数（个别构象给 NaN，比如重氮化合物）时坐标没动，当作没优化的起点
          try { const f = new OCL.ForceFieldMMFF94(c, 'MMFF94s+'); f.minimise({ maxIts }); const e = f.getTotalEnergy(); energy = Number.isFinite(e) ? e : null; } catch { ff = ''; }
        }
        if (!ff) { frames.length = 0; frames.push({ atoms: atomsOf(c), energy: null }); break; } // 没有力场参数：只留第一个，顺序没意义
        frames.push({ atoms: atomsOf(c), energy });
      }
      const optimised = frames.filter((x) => x.energy !== null).length;
      const bare = heavy === 1 && !hydrogens; // 单个原子：没什么可优化的，不提力场
      if (!optimised) { ff = ''; if (!bare) warnings.push('no-forcefield'); } else if (optimised < frames.length) warnings.push('partly-optimised');
      // 优化过的按能量从低到高，没优化的排在最后
      frames.sort((a, b) => (a.energy === null) - (b.energy === null) || (a.energy ?? 0) - (b.energy ?? 0));
      // 能量差不到 0.01 kcal/mol、重原子之间的距离也都一样（差不到 0.1 Å）才算同一个构象（或它的镜像）
      const kept = [];
      for (const fr of frames) {
        fr.fp = fingerprint(fr.atoms);
        if (!kept.some((x) => x.energy !== null && fr.energy !== null && Math.abs(x.energy - fr.energy) < 0.01 && sameShape(x.fp, fr.fp))) kept.push(fr);
      }
      kept.forEach((x) => delete x.fp);
      if (fragments > 1) warnings.push('fragments');
      // 电子数是奇数却没有标自由基（OpenChemLib 读 [N]、[Cu+2] 这类原子时不标）：至少有一个未成对电子
      if ((electrons - unpaired) % 2) unpaired += 1;
      if (bare && electrons <= 18) { // 单个原子（或离子），18 个电子以内：按洪特规则（C、O 是三重态，N 是四重态）
        unpaired = hund(electrons);
        if (unpaired > 1) warnings.push('atom');
      } else if (bare && ![2, 10, 18, 36, 54, 86].includes(electrons)) warnings.push('atom-check'); // 过渡金属：只按奇偶，要查表
      if (unpaired && !bare) warnings.push('radical');
      return { smiles: smi, stereoSmiles, fixedSmiles: fixed, frames: kept, tried: raw.length, charge, electrons, unpaired, mult: unpaired + 1, heavy, total, fragments, unspecified, forcefield: ff, warnings };
    } catch (e) {
      return { error: 'embed', detail: String((e && e.message) || e).slice(0, 200) };
    }
    function hund(n) { // 1s 2s 2p 3s 3p 依次填，最后一个没填满的亚层里每个轨道先放一个
      for (const [cap, orb] of [[2, 1], [2, 1], [6, 3], [2, 1], [6, 3]]) {
        if (n < cap) return n <= orb ? n : 2 * orb - n;
        n -= cap;
      }
      return 0;
    }
    function fingerprint(atoms) { // 重原子两两之间的距离，排好序（和原子编号、镜像都无关）
      const h = atoms.filter((a) => a.el !== 'H'), p = h.length > 1 ? h : atoms, d = [];
      for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) d.push(Math.hypot(p[i].x - p[j].x, p[i].y - p[j].y, p[i].z - p[j].z));
      return d.sort((a, b) => a - b);
    }
    function sameShape(a, b) { return a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 0.1); }
    /** 键太多的原子（五根键的碳）和配不出交替双键的芳环（少写了一个 c，或者 [nH] 写成了 n）：OpenChemLib 照收，配不上的芳香原子变成自由基。
        只查主族元素：金属的价态它自己也说不准（高锰酸根会被当成超价）。SMILES 里有 [H] 时原子顺序会变，芳环那一条不查。 */
    function valence(toks, m) {
      const MAIN = 'H B C N O F Si P S Cl As Se Br I'.split(' '), same = toks.length === m.getAllAtoms();
      for (let i = 0; i < m.getAllAtoms(); i++) {
        const el = m.getAtomLabel(i);
        if (MAIN.includes(el) && m.getFreeValence(i) < 0) return { error: 'valence', text: el, atom: i + 1, bonds: m.getOccupiedValence(i), max: m.getMaxValence(i), charge: m.getAtomCharge(i) };
      }
      if (same) for (let i = 0; i < toks.length; i++) if (/^[a-z]/.test(toks[i]) && m.getAtomRadical(i)) return { error: 'parse', why: 'aromatic', at: 0, text: toks[i], detail: 'no alternating double bonds for the aromatic ring' };
      return null;
    }
    /** 方括号里的原子，氢数是写死的（[N] 就是没有氢）；OpenChemLib 读不通价态时会自己加氢、改电荷，
        得到的是另一个分子（O=[N]=O 变成 HNO2）。对不上就返回 { detail: '[N]', want, got }。
        SMILES 里有 [H] 这类氢原子时原子顺序会变，不查。 */
    function bracketH(text, m) {
      const toks = text.match(/\[[^\]]*\]|Br|Cl|[BCNOPSFI]|[bcnops]|\*/g) || [];
      if (toks.length !== m.getAllAtoms()) return null;
      for (let i = 0; i < toks.length; i++) {
        const tk = toks[i];
        if (tk[0] !== '[') continue;
        const b = /^\[(\d*)([A-Z][a-z]?|[a-z][a-z]?|\*)(@(?:@|TH\d|AL\d|SP\d|TB\d\d?|OH\d\d?)?)?(H\d*)?([+-]\d*|[+-]+)?(?::\d+)?\]$/.exec(tk);
        if (!b) return null;
        const el = b[2][0].toUpperCase() + b[2].slice(1);
        if (el === 'H') return null;
        if (m.getAtomLabel(i) !== el) return null; // 顺序对不上，不查
        const want = b[4] ? Number(b[4].slice(1) || 1) : 0, got = m.getAllHydrogens(i);
        if (want !== got) return { detail: tk, want, got };
      }
      return null;
    }
    function atomsOf(c) { // 平移到几何中心
      const n = c.getAllAtoms(), out = [];
      let cx = 0, cy = 0, cz = 0;
      for (let i = 0; i < n; i++) { cx += c.getAtomX(i) / n; cy += c.getAtomY(i) / n; cz += c.getAtomZ(i) / n; }
      const r6 = (v) => Math.round(v * 1e6) / 1e6 || 0;
      for (let i = 0; i < n; i++) out.push({ el: c.getAtomLabel(i), x: r6(c.getAtomX(i) - cx), y: r6(c.getAtomY(i) - cy), z: r6(c.getAtomZ(i) - cz) });
      return out;
    }
  }

  // ── 框里写的是什么：名字、CAS 号、分子式、InChI 或 SMILES ─────────────────
  /** 全角变半角（中文输入法打出来的括号）、各种横线变减号，去掉看不见的字符、两头的引号和句号。 */
  const tidy = (s) => String(s ?? '').normalize('NFKC').replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, '').replace(/[\u2010-\u2015\u2212]/g, '-').trim().replace(/^["'“‘]+|["'”’。，、；;,]+$/g, '').trim();
  /** 一看就是 SMILES：写法对，也不像缩写。只有字母又很短的（NBS、PCC、CO）既凑得成 SMILES，也可能是名字或分子式，查过名单才知道；
      只有 C、N、O 而且三个以上的（CCO）不会是。 */
  const plain = (s, form = shape(s)) => form.ok && (!/^[A-Za-z]{1,6}$/.test(s) || /^[CNO]{3,}$/.test(s));
  /** 方括号外面有没有 SMILES 用不到的字母和符号：名字里总会有几个。 */
  const wordy = (s) => /[^BCNOPSFIbcnops\d@+\-[\]()=#$%/\\.:~*]/.test(s.replace(/\[[^\]]*\]/g, '').replace(/Cl|Br/g, 'C'));
  /** CO2、N2O、P4O10：元素不重复，也不会写“1”。C1CC 不是分子式，是环没写完的 SMILES。 */
  const formulaLike = (s) => { const el = /^(?:[A-Z][a-z]?\d*)+$/.test(s) ? s.match(/[A-Z][a-z]?/g) : []; return el.length > 0 && new Set(el).size === el.length && !/[A-Za-z]1(?!\d)/.test(s); };

  const HERE = (typeof document !== 'undefined' && document.currentScript?.src) || '';
  let names = null;
  /** 查名字用的三个文件，第一次真的要查时才载入。 */
  function loadNames() {
    const FILES = [['MolAstriaExtract', '../extract/extract-core.js'], ['MolAstriaCommonNames', '../molecule/common-names.js'], ['MolAstriaMolecule', '../molecule/molecule-core.js']];
    names = names || FILES.reduce((p, [global, file]) => p.then(() => root[global] || new Promise((ok, no) => {
      const el = document.createElement('script');
      el.src = new URL(file, HERE || location.href).href;
      el.onload = ok; el.onerror = () => no(new Error('names'));
      document.head.append(el);
    })), Promise.resolve()).then(() => root.MolAstriaMolecule).catch((e) => { names = null; throw e; });
    return names;
  }
  /**
   * 框里的文字 → 一个分子。返回 { smiles, by: 'smiles' | 'name' | 'cas' | 'formula' | 'inchi' | …, typed, name, zh, source, alt }；
   * alt：这几个字母也凑得成一个 SMILES（CO 是一氧化碳，也是甲醇的 SMILES），页面给一个“按 SMILES 读”的按钮。
   * 读不了是 { error, typed, … }，原话交给 explain()，能挑的在 picks() 里。写坏了的 SMILES 在这里就挡下，不拿去当名字查。
   * opts：{ as: 'smiles'（指定按 SMILES 读：地址里带来的、画出来的、程序填进框里的都是 SMILES，CO 就是甲醇）, signal, onAsk(去问哪一家),
   *        core 和 fetch（node 里测试用） }。
   */
  async function read(text, opts = {}) {
    const typed = String(text ?? '').trim(), t = tidy(typed), form = shape(t), [first, ...rest] = t.split(/\s+/);
    if (!t) return { error: 'empty', typed };
    if (!/\p{L}/u.test(t) && !/^[\d-]+$/.test(t)) return { error: 'not-found', typed }; // 只有标点，不用问谁
    const smi = (smiles) => ({ smiles, by: 'smiles', typed, name: '', zh: '', source: 'input', alt: false });
    const broken = () => ({ error: 'parse', why: form.why, at: form.at, text: form.text, typed });
    if (rest.length && [first, ...rest].every((w) => shape(w).ok)) return { error: 'parse', detail: 'whitespace', typed };
    if (rest.length && plain(first)) return { ...smi(first), name: rest.join(' ') }; // .smi 里的一行：SMILES、空格、名字
    // 同样的一行，但 SMILES 写坏了（“C1CC broken”）：说哪里坏了，不拿整行去当名字查
    if (rest.length && /[A-Za-z]/.test(first) && /[\d=#()[\]\\/@]/.test(first) && !wordy(first) && !formulaLike(first)) { const f = shape(first); return { error: 'parse', why: f.why, at: f.at, text: f.text, typed }; }
    if (form.ok && (opts.as === 'smiles' || plain(t, form))) return smi(t);
    // 只用了 SMILES 的字符，但括号、环编号或者键没写完
    if (!form.ok && (opts.as === 'smiles' || (!rest.length && /[A-Za-z]/.test(t) && !wordy(t) && !formulaLike(t) && !/^[a-z]+$/.test(t)))) return broken();
    let core;
    try { core = opts.core || await loadNames(); } catch { return form.ok ? smi(t) : { error: 'names', typed }; }
    if (opts.signal?.aborted) return { error: 'stopped', typed };
    if (!form.ok && /[=#@\\]/.test(t) && !/^InChI=/i.test(t) && !core.find(t)) return broken(); // 名字里没有 = 和 #
    const r = await core.resolve(t, { fetch: opts.fetch, signal: opts.signal, onAsk: opts.onAsk });
    if (r.error === 'aborted') return { error: 'stopped', typed };
    if (r.error === 'smiles') return form.ok ? smi(t) : /[A-Za-z]/.test(t) ? broken() : { error: 'not-found', typed };
    if (r.error) return { ...r, typed };
    const by = r.read?.kind || 'name';
    return by === 'smiles' ? smi(r.smiles) : { ...r, by, typed, name: r.name || (by === 'element' ? typed : ''), alt: form.ok };
  }

  // 读不了的时候说什么：[中文, English]。工作台和代码台共用，tools/code-test.mjs 查每个代号都在这里
  const SHAPE = {
    paren: (r) => [`第 ${r.at + 1} 个字符“(”一直没有配上“)”，结尾可能少了一截。`, `the “(” at position ${r.at + 1} is never closed, so the end may be missing.`],
    extra: (r) => [`第 ${r.at + 1} 个字符“)”前面没有“(”。`, `the “)” at position ${r.at + 1} has no “(” before it.`],
    'empty-paren': (r) => [`第 ${r.at + 1} 个字符那里的括号前面或里面没有原子。`, `the parenthesis at position ${r.at + 1} has no atom before it or inside it.`],
    bracket: (r) => [`第 ${r.at + 1} 个字符开始的 ${r.text} 不是一个原子。方括号里写元素、氢数和电荷，比如 [NH4+]。`, `${r.text} at position ${r.at + 1} is not an atom. Brackets hold an element, its hydrogens and its charge, such as [NH4+].`],
    ring: (r) => [`环编号 ${r.text} 只出现了一次，环没有闭合（ring closure）。`, `ring closure ${r.text} appears only once, so the ring is open.`],
    'ring-small': (r) => [`环编号 ${r.text} 连的是两个挨着的原子，环里少写了原子。`, `ring closure ${r.text} joins two neighbouring atoms, so the ring lacks an atom.`],
    bond: (r) => [`第 ${r.at + 1} 个字符“${r.text}”的前后要各有一个原子。`, `“${r.text}” at position ${r.at + 1} needs an atom on each side.`],
    aromatic: () => ['小写的 c、n、o 要在芳环里，还要配得成交替的双键。可能少写了一个原子；吡咯那样的 N 写成 [nH]。', 'lower-case c, n and o must sit in an aromatic ring with alternating double bonds. An atom may be missing; a pyrrole-type N is written [nH].'],
    char: (r) => [`第 ${r.at + 1} 个字符“${r.text}”在 SMILES 里不能这样写。`, `“${r.text}” at position ${r.at + 1} is not valid SMILES there.`],
  };
  const JUST_SMILES = ['也可以直接写 SMILES，不用联网。', 'You can also type a SMILES, which needs no network.'];
  const WHY = {
    empty: () => ['先写一个分子：名字、SMILES 或 CAS 号都行。', 'Type a molecule first: a name, a SMILES or a CAS number.'],
    parse: (r) => {
      const d = r.why ? SHAPE[r.why](r) : r.detail === 'whitespace' ? ['里面有空格。几个分子之间用点（.）连起来。', 'it contains a space. Join separate molecules with a dot (.).'] : [r.detail || '', r.detail || ''];
      return [`这个 SMILES 读不出来：${d[0]}`, `This SMILES cannot be read: ${d[1]}`];
    },
    valence: (r) => [`第 ${r.atom} 个原子 ${r.text} 连了 ${r.bonds} 根键，最多 ${r.max} 根。${'NOBPS'.includes(r.text) && !r.charge ? `带电荷的话写成 [${r.text}${r.text === 'B' ? '-' : '+'}]。` : '看看是不是多写了一个基团。'}`, `Atom ${r.atom}, ${r.text}, has ${r.bonds} bonds; the most it can have is ${r.max}. ${'NOBPS'.includes(r.text) && !r.charge ? `If it is charged, write [${r.text}${r.text === 'B' ? '-' : '+'}].` : 'Check for one group too many.'}`],
    rgroup: () => ['这个 SMILES 里有连接点（*，也就是 R 基团），不是完整的分子。先把 * 换成真正的基团，比如 [H] 或 C。', 'This SMILES has an attachment point (*, an R group), so it is not a complete molecule. Replace * with a real group first, such as [H] or C.'],
    hcount: (r) => [`方括号里的 ${r.detail} 写明了 ${r.want} 个氢，OpenChemLib 读成了 ${r.got} 个，算出来会是另一个分子。自由基请换一种写法，比如二氧化氮写成 N(=O)[O]。`, `${r.detail} is written with ${r.want} hydrogens, but OpenChemLib reads ${r.got}, which would be another molecule. Write a radical differently: nitrogen dioxide as N(=O)[O], for example.`],
    big: (r) => [`这个分子有 ${r.heavy} 个重原子，在浏览器里最多搭 ${r.max} 个。请直接读入坐标，或者在自己的电脑上用 RDKit 搭。`, `This molecule has ${r.heavy} heavy atoms; the browser builds up to ${r.max}. Load coordinates instead, or build it with RDKit on your own computer.`],
    stereo: () => ['搭出的构象和写的立体构型都对不上，换一种写法再试。', 'No conformer matches the stereochemistry as written; try writing it another way.'],
    embed: () => ['搭不出三维结构：环太紧张，或者有它不会摆的金属原子。点“画结构”看看画得对不对，或者直接读入坐标。', 'No 3D structure could be built: the rings are too strained, or a metal atom has a geometry it does not know. Use “Draw” to check the structure, or load coordinates instead.'],
    load: () => ['没载入 OpenChemLib（要联网访问 cdn.jsdelivr.net），过一会儿再试。', 'OpenChemLib did not load (it needs access to cdn.jsdelivr.net). Try again in a moment.'],
    molfile: () => ['这张平面图读不成一个分子，检查一下有没有悬空的键，或者直接写名字、SMILES。', 'The drawing could not be read as a molecule. Check for dangling bonds, or type its name or SMILES.'],
    stopped: () => ['已停止。', 'Stopped.'],
    names: () => ['查名字要用的文件没有载入，刷新页面再试，或者直接写 SMILES。', 'The files for looking up names did not load. Reload the page, or type a SMILES.'],
    'cas-digit': (r) => [`这个 CAS 号的校验位不对：按前面的数字算，最后一位应该是 ${r.digit}。核对一下，或者用名字查。`, `This CAS number fails its check digit: from the digits before it, the last one should be ${r.digit}. Check it, or use the name.`],
    several: (r) => [`“${r.typed}”有好几种，选一个：`, `“${r.typed}” covers several molecules. Pick one:`],
    'not-found': (r) => [`没找到“${r.typed}”。换一种写法（中文名、英文名、CAS 号），或者直接写 SMILES。`, `“${r.typed}” was not found. Try another spelling or a CAS number, or type the SMILES.`],
    'no-structure': (r) => [`“${r.typed}”没有单一的结构，可能是蛋白质、高分子或者混合物。写其中一个分子的名字或 SMILES。`, `“${r.typed}” has no single structure; it may be a protein, a polymer or a mixture. Type the name or SMILES of one molecule in it.`],
    offline: (r) => [`连不上 ${r.where || 'PubChem'}，查不了“${r.typed}”。${JUST_SMILES[0]}`, `${r.where || 'PubChem'} could not be reached, so “${r.typed}” was not looked up. ${JUST_SMILES[1]}`],
    timeout: (r) => [`${r.where || 'PubChem'} 一直没有回应，再试一次。${JUST_SMILES[0]}`, `${r.where || 'PubChem'} did not answer in time. Try again. ${JUST_SMILES[1]}`],
    busy: (r) => [`${r.where || 'PubChem'} 现在太忙，过一会儿再试。${JUST_SMILES[0]}`, `${r.where || 'PubChem'} is busy; try again in a moment. ${JUST_SMILES[1]}`],
    server: (r) => [`${r.where || 'PubChem'} 出了问题，过一会儿再试。${JUST_SMILES[0]}`, `${r.where || 'PubChem'} returned an error; try again in a moment. ${JUST_SMILES[1]}`],
    file: () => ['这是坐标或结构文件，不是一个分子的名字。用下面读文件或贴坐标的框。', 'These are coordinates or a structure file, not the name of a molecule. Use the file or coordinate box below.'],
    reaction: () => ['这是一条反应。这里一次搭一个分子，把反应物或产物单独写进来。', 'This is a reaction. One molecule is built at a time, so enter a reactant or a product on its own.'],
  };
  /** embed()、run() 或 read() 的错误 → [中文, English]。r：{ error, … }，或者只是代号。 */
  function explain(r) {
    const x = r && typeof r === 'object' ? { ...r } : { error: String(r) };
    for (const k of ['typed', 'text', 'detail']) if (typeof x[k] === 'string' && x[k].length > 60) x[k] = `${x[k].slice(0, 60)}…`; // 误贴的一大段不整段抄回来
    return Object.hasOwn(WHY, x.error) ? WHY[x.error](x) : [`出错了：${x.error}`, `Something went wrong: ${x.error}`];
  }
  /** 出错时能直接挑的分子：同名的几种，或者名单里写法最近的（“是不是想找”）。[{ smiles, name, zh }] */
  const picks = (r) => (r.choices || r.near || []).filter((c) => c.smiles).slice(0, 8);
  const BY = { name: ['名字', 'name'], cas: [' CAS 号', 'CAS number'], formula: ['分子式', 'formula'], element: ['元素', 'element symbol'], inchi: [' InChI ', 'InChI'], inchikey: [' InChIKey ', 'InChIKey'], cid: [' CID ', 'CID'] };
  /** 读成了什么，一句话：[中文, English]。formula 由页面给（搭好的结构有几个原子它知道）。 */
  function found(r, formula = '') {
    if (!r || r.by === 'smiles') return [`按 SMILES 读：${formula}。`, `Read as SMILES: ${formula}.`];
    if (r.by === 'mol') return [`按平面图的连接关系搭出三维：${formula}，SMILES 是 ${r.smiles}。`, `Built in 3D from the bonds in the drawing: ${formula}, SMILES ${r.smiles}.`];
    const by = BY[r.by] || BY.name, from = { pubchem: 'PubChem', wikidata: 'Wikidata' }[r.source], both = r.zh && r.name ? `${r.zh}（${r.name}）` : r.zh || r.name || r.smiles;
    return [`按${by[0]}找到：${both}，${formula}${from ? `，来自 ${from}` : ''}。`, `Found by ${by[1]}: ${r.name || r.zh || r.smiles}, ${formula}${from ? `, from ${from}` : ''}.`];
  }

  /** 结果 → 多帧 XYZ（注释行写英文，和生成的输入一样不翻译）。 */
  function toXYZ(r) {
    const f = (v) => (v < 0 ? '' : ' ') + v.toFixed(6);
    return (r.frames || []).map((fr, k) => {
      const e = Number.isFinite(fr.energy) ? `MMFF94s+ E = ${fr.energy.toFixed(3)} kcal/mol` : 'not optimised (MMFF94 gave no energy)';
      const head = `conformer ${k + 1}/${r.frames.length} from SMILES ${r.stereoSmiles || r.smiles} | ${e}`;
      return `${fr.atoms.length}\n${head}\n${fr.atoms.map((a) => `${a.el.padEnd(2)} ${f(a.x)} ${f(a.y)} ${f(a.z)}`).join('\n')}\n`;
    }).join('');
  }

  // ── 浏览器：载入 OpenChemLib、Worker ─────────────────────────────────────
  /** 两个文件先由 cdn-load.js 取进浏览器缓存（限时，jsDelivr 没有回应就换备用站），返回要用的两个地址，Worker 再从缓存里用（备用站给的是核对过的那一份）。
      以前网址不回应也不报错时，页面一直停在“正在搭三维结构”。 */
  async function source() {
    const get = async (file) => { const cdn = root.MolAstriaCDN, src = cdn ? await cdn.pick(BASE + file) : BASE + file; return root.MolAstriaCDN?.safe?.(src) || src; };
    const [lib, data] = await Promise.all([get('openchemlib.js'), get('resources.json')]); // 一起取：jsDelivr 不回应时只等一个五秒
    return { lib, data };
  }
  async function loadOCL({ lib, data }) {
    const OCL = await import(lib);
    await OCL.Resources.registerFromUrl(data);
    return OCL;
  }
  function workerMain() {
    let ready = null;
    self.onmessage = async (ev) => {
      const { smiles, opts, from } = ev.data;
      try {
        if (!ready) ready = loadOCL(from);
        const OCL = await ready;
        const r = embed(OCL, smiles, opts, (k, n) => self.postMessage({ type: 'progress', k, n }));
        self.postMessage({ type: 'done', result: r });
      } catch (e) {
        ready = null;
        self.postMessage({ type: 'error', message: String((e && e.message) || e) });
      }
    };
  }

  let worker = null, workerUrl = '', pending = null, inPage = null;
  function spawn() {
    if (!workerUrl) workerUrl = URL.createObjectURL(new Blob([`const shape = ${shape.toString()};\nconst embed = ${embed.toString()};\nconst loadOCL = ${loadOCL.toString()};\n(${workerMain.toString()})();\n`], { type: 'text/javascript' }));
    return new Worker(workerUrl, { type: 'module', name: 'molastria-smiles3d' });
  }

  /** 在 Worker 里算一个 SMILES。onProgress(k, n)：正在优化第 k 个构象（共 n 个）。
      上一个还没算完就先停掉它；算完了的 Worker 留着，库不用再载入。 */
  function run(smiles, { opts, onProgress } = {}) {
    if (pending) stop();
    return new Promise((resolve, reject) => {
      const job = pending = { resolve, reject };
      const fail = (msg) => { if (pending === job) { stop(true); reject(new Error(msg)); } };
      const done = (r) => { pending = null; resolve(r); };
      source().then((from) => {
        if (pending !== job) return null; // 载入的时候按了“停止”，或者又算起了另一个
        try { worker = worker || spawn(); } catch { worker = null; }
        if (!worker) { // 没有 module Worker：退回在页面里算（会卡一下）
          inPage = inPage || loadOCL(from).catch((e) => { inPage = null; throw e; });
          return inPage.then((OCL) => { if (pending === job) done(embed(OCL, smiles, opts, onProgress)); });
        }
        worker.onmessage = (ev) => {
          const d = ev.data || {};
          if (d.type === 'progress') { if (onProgress) onProgress(d.k, d.n); return; }
          if (d.type === 'done') done(d.result);
          else fail(/import|fetch|Failed|load/i.test(d.message || '') ? 'load' : d.message || 'error');
        };
        worker.onerror = (e) => { e.preventDefault?.(); fail('load'); };
        worker.postMessage({ smiles, opts: opts || {}, from });
        return null;
      }).catch(() => fail('load'));
    });
  }
  /** 结束正在算的那一个（Worker 直接关掉，下次重新开；库要重新载入，浏览器缓存里有就很快）。还在下载时也能停。 */
  function stop(silent) {
    if (pending && !silent) { const p = pending; pending = null; p.reject(new Error('stopped')); }
    pending = null;
    if (worker) { worker.terminate(); worker = null; }
  }

  const api = { VERSION, BASE, shape, embed, toXYZ, run, stop, read, explain, picks, found };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MolAstriaSmiles3D = api;
})(typeof window !== 'undefined' ? window : globalThis);
