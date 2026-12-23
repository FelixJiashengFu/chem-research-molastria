/* 模型接口页的纯逻辑（MolAstriaModelsCore）：没算完的一轮怎么记（刷新后接着查，不重新提交）、最近 12 个结果怎么留在本机、
   上次的表单、别的页面送来的结构、从一个结果接着算用哪份坐标、浏览器里的计算器放不放得下这个分子，以及一个存好的真实结果。
   不碰 DOM、不发请求，也没有给人看的句子：这里只给代号和数字，话由 models.js 说。tools/model-api-test.mjs 测。 */
(function (root) {
  'use strict';

  // localStorage：form、job、recent；sessionStorage（只属于这个标签页）：run、shown。都不进云同步
  const KEYS = { form: 'molastria-models-form', job: 'molastria-models-job', recent: 'molastria-models-recent', run: 'molastria-models-run', shown: 'molastria-models-shown', import: 'molastria-models-import' };
  const KEEP = 12;            // 最近的结果留几个
  const ROOM = 1500000;       // 这一栏最多占多少字符：localStorage 全站共用约 500 万
  const BIG = 600000;         // 一个结果超过这么大，先去掉轨迹再存
  const FRESH = 10 * 60000;   // 别的页面送来的东西十分钟内有效
  const STALE = 6 * 3600000;  // 算完的任务在站长电脑上只留一小时；排队再久，六小时也够了
  const JOB_ID = /^[a-f0-9]{16}$/;

  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  const int = (v, def) => (Number.isInteger(v) ? v : def);
  function parse(raw) { if (typeof raw !== 'string') return raw ?? null; try { return JSON.parse(raw); } catch { return null; } }

  // ── XYZ 的帧 ──────────────────────────────────────────────────────────
  /** 多帧 XYZ 拆成一帧一段（原子数、注释、原子行），读到第一处不对的地方为止。 */
  function frames(xyz) {
    const lines = String(xyz ?? '').replace(/\r\n?/g, '\n').split('\n'), out = [];
    for (let i = 0; i < lines.length;) {
      if (!lines[i].trim()) { i++; continue; }
      const n = Number(lines[i].trim());
      if (!Number.isInteger(n) || n < 1 || i + 2 + n > lines.length || !lines.slice(i + 2, i + 2 + n).every((l) => l.trim())) break;
      out.push(`${n}\n${lines[i + 1].trim()}\n${lines.slice(i + 2, i + 2 + n).map((l) => l.trim()).join('\n')}\n`);
      i += 2 + n;
    }
    return out;
  }
  const elementsOf = (frame) => [...new Set(frame.split('\n').slice(2).map((l) => l.trim().split(/\s+/)[0]).filter(Boolean))];

  // ── 别的页面送来的结构 ────────────────────────────────────────────────
  /** molastria-models-import（计算工作台、代码台、分子页写的，读一次就删）→ { xyz, charge, mult, name, smiles, job, from }；
      过期、写坏了、既没有坐标也没有 SMILES 的都是 null。多帧时用第一帧。 */
  function readImport(raw, now = Date.now()) {
    const d = obj(parse(raw));
    if (!d || !Number.isFinite(d.at) || now - d.at > FRESH || d.at - now > 60000) return null;
    const xyz = frames(str(d.xyz, 2000000))[0] || '', smiles = str(d.smiles, 400).trim();
    if (!xyz && !smiles) return null;
    return { xyz, smiles, charge: int(d.charge, 0), mult: Math.max(1, int(d.mult, 1)), name: str(d.name, 80).trim(), job: str(d.job, 12), from: str(d.from, 20) };
  }

  // ── 没算完的一轮 ──────────────────────────────────────────────────────
  /* 一轮 = { v: 1, at, k, id, steps: [{ model, job, body, flow?, stop?, smiles?, zh?, en? }], done: [结果的 key] }。
     k 是算到第几步，id 是那一步的任务编号（还没拿到编号就是空的）。多模型对比、流水线都是一串步骤。 */
  /** 读回来的记录 → 一轮，或 null（坏的、算完的、太旧的）。known(model, job) 判断这个页面还认不认识它。 */
  function readRun(raw, now = Date.now(), known = () => true) {
    const d = obj(parse(raw));
    if (!d || d.v !== 1 || !Number.isFinite(d.at) || now - d.at > STALE || !Array.isArray(d.steps) || !d.steps.length || d.steps.length > 24) return null;
    if (!Number.isInteger(d.k) || d.k < 0 || d.k >= d.steps.length || (d.id && !JOB_ID.test(d.id))) return null;
    if (!d.steps.every((s) => obj(s) && obj(s.body) && s.body.job === s.job && s.body.model === s.model && known(s.model, s.job))) return null;
    return { v: 1, at: d.at, k: d.k, id: d.id || '', steps: d.steps, done: Array.isArray(d.done) ? d.done.filter((x) => typeof x === 'string').slice(0, 24) : [] };
  }
  /** 留给别的标签页（或关掉标签页以后再来）的那一份：只有正在算的这一步，没交的步骤不带，免得两个标签页各交一遍。 */
  const alone = (run) => (run.id ? { v: 1, at: run.at, k: 0, id: run.id, steps: [run.steps[run.k]], done: [] } : null);

  // ── 最近的结果 ────────────────────────────────────────────────────────
  /** 存之前瘦身：构象的坐标本来存了两份；太大的先去掉轨迹（cut: true），再大就只留最后一帧，还放不下就不存（null）。 */
  function slim(result) {
    const r = { ...result };
    delete r.__i;
    if (r.job === 'conf' && r.conformers?.length && r.conformers.every((c) => c?.xyz)) delete r.xyz;
    const fits = () => JSON.stringify(r).length <= BIG;
    if (fits()) return r;
    r.cut = true;
    for (const k of ['trajectory_pdb', 'path_xyz', 'final_pdb']) if (r[k]) { delete r[k]; if (fits()) return r; }
    if (r.xyz) r.xyz = frames(r.xyz).at(-1) || '';
    return fits() ? r : null;
  }
  const okRecord = (x) => !!obj(x) && !!obj(x.r) && typeof x.key === 'string' && typeof x.model === 'string' && typeof x.r.job === 'string' && x.at > 0 && x.at < 8.64e15;
  function readRecent(raw, known = () => true) {
    const list = parse(raw);
    return Array.isArray(list) ? list.filter((x) => okRecord(x) && known(x.model, x.r.job)).slice(0, KEEP) : [];
  }
  /** 新的在最前面，一模一样的（缓存的结果、两个标签页各收到一次）只留新的那条。 */
  function addRecent(list, rec) {
    const r = JSON.stringify(rec.r);
    return [rec, ...list.filter((x) => x.key !== rec.key && !(x.model === rec.model && JSON.stringify(x.r) === r))].slice(0, KEEP);
  }
  /** 装得下的那几条：从新到旧加，超过 ROOM 就停（最新的一条总是留着）。 */
  function fitRecent(list, room = ROOM) {
    let used = 0;
    return list.filter((x, i) => { used += JSON.stringify(x).length; return !i || used <= room; });
  }

  // ── 上次的表单 ────────────────────────────────────────────────────────
  /** groups：models.js 的 GROUPS（每个窗口有 models 和 jobs）。认不出的窗口、模型、计算、参数都丢掉。 */
  function readForm(raw, groups) {
    const d = obj(parse(raw));
    if (!d || d.v !== 1) return null;
    const model = {}, job = {}, values = {};
    for (const w in groups) {
      if (groups[w].models.includes(d.model?.[w])) model[w] = d.model[w];
      if (groups[w].jobs.includes(d.job?.[w])) job[w] = d.job[w];
    }
    for (const j of new Set(Object.values(groups).flatMap((g) => g.jobs))) {
      const v = obj(d.values?.[j]);
      if (v) values[j] = Object.fromEntries(Object.entries(v).filter(([k, x]) => k !== '__proto__' && x !== null && (['string', 'number', 'boolean'].includes(typeof x) || (Array.isArray(x) && x.length <= 4 && x.every(Number.isInteger)))));
    }
    const of = obj(d.of), n = obj(d.named), named = n && typeof n.text === 'string' && typeof n.smiles === 'string' && n.smiles ? { text: str(n.text, 400), smiles: str(n.smiles, 400), en: str(n.en, 120), zh: str(n.zh, 60), source: str(n.source, 12) } : null;
    return { win: groups[d.win] ? d.win : '', model, job, values, compare: Array.isArray(d.compare) ? d.compare.filter((x) => typeof x === 'string').slice(0, 16) : [], compareOn: d.compareOn === true,
      mode: d.mode === 'xyz' ? 'xyz' : 'smiles', smiles: str(d.smiles, 400), named, of: of ? { smiles: str(of.smiles, 400), en: str(of.en, 120), zh: str(of.zh, 60) } : null, xyz: str(d.xyz, 12000), charge: int(d.charge, 0), spin: Math.max(1, int(d.spin, 1)) };
  }

  // ── 接着算下一步 ──────────────────────────────────────────────────────
  /** 优化、频率、构象的结果都带着优化好的坐标：接着算用它，不从头来。构象取能量最低的一个（排在第一）。
      ir：红外的模型只算中性闭壳层，而且只认识 only 里的元素。没有合适的坐标就是 null。 */
  function follow(r, only = []) {
    if (!r || !['opt', 'freq', 'conf'].includes(r.job)) return null;
    const xyz = frames(r.job === 'conf' ? r.conformers?.[0]?.xyz || r.xyz : r.xyz)[0];
    if (!xyz) return null;
    const charge = int(r.charge, 0), mult = Math.max(1, int(r.spin, 1));
    return { xyz, charge, mult, smiles: str(r.smiles, 400), ir: charge === 0 && mult === 1 && elementsOf(xyz).every((e) => only.includes(e)) };
  }

  // ── 浏览器里的计算器放不放得下 ──────────────────────────────────────────
  /* public/qchem/app/ 只认识 H 到 Ar，最多 110 个基函数（笛卡尔 d 函数，6 个一组）；数字由测试和它的基组数据核对。 */
  const LIGHT = 'H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar'.split(' ');
  const BASIS = { '6-31G*': [2, 15, 19], '6-31G': [2, 9, 13], 'STO-3G': [1, 5, 9] }, BF_MAX = 110;
  const functions = (counts, basis) => Object.entries(counts).reduce((s, [el, n]) => { const z = LIGHT.indexOf(el) + 1; return s + n * BASIS[basis][z <= 2 ? 0 : z <= 10 ? 1 : 2]; }, 0);
  /** { ok, basis, n } 或 { ok: false, why: 'element', out } / { ok: false, why: 'size', n }。先看 6-31G*，放不下就一级一级换小。 */
  function browserFit(counts) {
    const out = Object.keys(counts).filter((el) => !LIGHT.includes(el));
    if (out.length) return { ok: false, why: 'element', out };
    for (const basis of Object.keys(BASIS)) { const n = functions(counts, basis); if (n <= BF_MAX) return { ok: true, basis, n }; }
    return { ok: false, why: 'size', n: functions(counts, 'STO-3G') };
  }

  // ── 存好的真实结果 ────────────────────────────────────────────────────
  /* “看一个算完的例子”画的就是它：苯酚的 GFN2-xTB 优化。不是编的，也不是在线队列算的：是 2026-11-23 用 tblite 和 ASE 算
     化学机器学习那一栏的 284 个分子时留下的一条（tools/chemml-map/molecules.json，CC BY 4.0），测试逐个数字核对。 */
  const EXAMPLE = {
    date: '2026-11-23', model: 'gfn2-xtb', zh: '苯酚', en: 'phenol', program: 'tblite 0.8.0',
    r: { model: 'gfn2-xtb', job: 'opt', smiles: 'Oc1ccccc1', charge: 0, spin: 1, energy_ev: -542.97984993, steps: 7, converged: true, fmax_ev_a: 0.0245, seconds: 0.07,
      xtb: { gap_ev: 4.3534, homo_ev: -10.428, lumo_ev: -6.0746, dipole_debye: 1.5142, program: 'tblite 0.8.0' },
      xyz: '13\nphenol, GFN2-xTB (tblite 0.8.0) E = -19.95414144 Eh, MolAstria 2026-11-23, CC BY 4.0\nO 2.3961 -0.5491 -0.3905\nC 1.0820 -0.2638 -0.1819\nC 0.1401 -1.2510 -0.4536\nC -1.2016 -0.9936 -0.2527\nC -1.6179 0.2415 0.2180\nC -0.6807 1.2227 0.4879\nC 0.6654 0.9746 0.2899\nH 2.9329 0.2194 -0.1629\nH 0.4789 -2.2071 -0.8193\nH -1.9295 -1.7630 -0.4649\nH -2.6678 0.4384 0.3737\nH -0.9957 2.1884 0.8551\nH 1.3980 1.7426 0.5013\n' },
  };

  const api = { KEYS, KEEP, ROOM, BIG, FRESH, STALE, JOB_ID, BF_MAX, BASIS, LIGHT, EXAMPLE, frames, elementsOf, readImport, readRun, alone, slim, readRecent, addRecent, fitRecent, readForm, follow, functions, browserFit };
  root.MolAstriaModelsCore = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
