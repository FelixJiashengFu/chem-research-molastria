/* 分子绘制器：在任何 SMILES 输入框旁边加一个“画结构”按钮，点开一个窗口用鼠标或手指画分子，
   画完把 SMILES 填回输入框（并派发 input 事件，页面原来的校验照常运行）。
   画板用 Kekule.js（MIT，https://github.com/partridgejiang/Kekule.js），第一次打开时才从 jsDelivr 载入（约 2.6 MB，限时和备用站见 cdn-load.js）。
   页面上有 RDKit.js（window.ChemLab，实验室、Meta 页、模型接口都有）时：打开时把现有 SMILES 画进画板，
   画完用 RDKit 规范化 SMILES；没有 RDKit 时用 Kekule 自己导出的 SMILES。
   文字自带中英两版，窗口标 translate="no"：有的页面（计算工作台、文献抽取）整页不经过 i18n.js，以前英文页打开是中文窗口。
   用法：MolAstriaSketch.attach(inputElement)。 */
(function (root) {
  'use strict';

  const VERSION = '1.0.4';
  const BASE = `https://cdn.jsdelivr.net/npm/kekule@${VERSION}/dist/`;
  const L = (zh, en) => (document.documentElement.lang === 'en' ? en : zh);

  const usable = () => (root.Kekule?.Editor?.Composer ? root.Kekule : null);
  /** 样式表：每个地址只放一次，载到或者载不到都算完。 */
  function style(base) {
    const href = `${base}themes/default/kekule.css`;
    if (document.querySelector(`link[href="${href}"]`)) return null;
    const sri = root.MolAstriaCDN.sri?.(href);
    return new Promise((done) => { const l = Object.assign(document.createElement('link'), { rel: 'stylesheet', href, onload: done, onerror: done }, sri && { integrity: sri, crossOrigin: 'anonymous' }); l.dataset.kekule = '1'; document.head.append(l); });
  }
  async function load() {
    if (usable()) return usable();
    style(BASE);
    try {
      const file = 'kekule.min.js', from = await root.MolAstriaCDN.pick(BASE + file);
      if (from !== BASE + file) await style(from.slice(0, -file.length)); // jsDelivr 没有回应，程序是备用站给的：样式也从那里取
      return await root.MolAstriaCDN.script(BASE + file, { ready: usable });
    } catch { throw new Error(L('分子绘制器载入失败（需要联网访问 cdn.jsdelivr.net）', 'The structure editor could not load (it needs access to cdn.jsdelivr.net)')); }
  }
  const rdkit = () => (root.ChemLab?.loadRDKit ? root.ChemLab.loadRDKit().catch(() => null) : Promise.resolve(null));

  /** SMILES → MOL 文本（带二维坐标），要 RDKit；不行就返回空串。 */
  function molblockOf(R, smiles) {
    if (!R || !smiles) return '';
    let m = null;
    try { m = R.get_mol(smiles); return m && m.is_valid() ? m.get_molblock() : ''; } catch { return ''; } finally { m?.delete(); }
  }
  /** MOL 文本 → 规范 SMILES（RDKit）；失败返回空串。 */
  function smilesOf(R, molblock) {
    if (!R || !molblock) return '';
    let m = null;
    try { m = R.get_mol(molblock); return m && m.is_valid() ? m.get_smiles() : ''; } catch { return ''; } finally { m?.delete(); }
  }

  let dlg = null, composer = null, target = null;
  function dialog() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.className = 'sk-dialog';
    dlg.setAttribute('aria-labelledby', 'sk-title');
    dlg.setAttribute('translate', 'no');
    dlg.innerHTML = `<div class="sk-head"><h2 id="sk-title">${L('画一个分子', 'Draw a molecule')}</h2><button type="button" class="sk-x" aria-label="${L('关闭', 'Close')}">×</button></div>`
      + `<p class="sk-tip">${L('左边工具栏选原子、键和环，点画布放上去；拖动可以连键。画好后点“用这个分子”。', 'Pick atoms, bonds and rings on the left, click the canvas to place them and drag to bond. When it is done, choose “Use this molecule”.')}</p>`
      + `<div class="sk-board"><p class="sk-state" role="status"></p></div>`
      + '<p class="sk-msg" role="status"></p>'
      + `<div class="sk-actions"><button type="button" class="sk-clear">${L('清空', 'Clear')}</button><button type="button" class="sk-cancel">${L('取消', 'Cancel')}</button><button type="button" class="sk-ok">${L('用这个分子', 'Use this molecule')}</button></div>`;
    document.body.append(dlg);
    dlg.querySelector('.sk-x').addEventListener('click', () => dlg.close());
    dlg.querySelector('.sk-cancel').addEventListener('click', () => dlg.close());
    dlg.querySelector('.sk-clear').addEventListener('click', () => { try { composer?.newDoc(); } catch { /* 画板还没好 */ } });
    dlg.querySelector('.sk-ok').addEventListener('click', finish);
    return dlg;
  }
  const msg = (t, bad = false) => { const m = dlg.querySelector('.sk-msg'); m.textContent = t; m.dataset.bad = String(bad); };

  /** smiles：先画进画板的结构。输入框里写的是名字时由页面给（从一个分子开始：改眼前这一个）。 */
  async function open(input, smiles = input.value.trim()) {
    target = input;
    const d = dialog();
    msg('');
    d.showModal();
    const state = (t) => { const el = d.querySelector('.sk-state'); if (el) el.textContent = t; }; // 画板出来以后就没有这一行了
    state(L('正在载入绘制器…', 'Loading the editor…'));
    let K;
    try { K = await load(); } catch (e) { state(e.message); return; }
    const board = d.querySelector('.sk-board');
    if (!composer) {
      board.innerHTML = '';
      composer = new K.Editor.Composer(board);
      composer.setDimension('100%', '100%');
      composer.setEnableOperHistory?.(true);
    }
    const R = await rdkit();
    const mb = molblockOf(R, smiles);
    try {
      if (mb) composer.setChemObj(K.IO.loadFormatData(mb, 'mol'));
      else composer.newDoc();
    } catch { composer.newDoc(); }
    d.dataset.ready = 'true';
  }

  async function finish() {
    const K = root.Kekule;
    if (!composer || !K) return;
    let mols = [];
    try { mols = composer.exportObjs(K.Molecule) || []; } catch { mols = []; }
    if (!mols.length) { msg(L('画板上还没有分子。', 'There is no molecule on the canvas yet.'), true); return; }
    if (mols.length > 1) { msg(L('画板上有好几个分子，请只留一个（或把它们连起来）。', 'There are several molecules on the canvas. Keep one, or connect them.'), true); return; }
    let smiles = '';
    const R = await rdkit();
    try { smiles = smilesOf(R, K.IO.saveFormatData(mols[0], 'mol')); } catch { smiles = ''; }
    if (!smiles) { try { smiles = K.IO.saveFormatData(mols[0], 'smi').trim(); } catch { smiles = ''; } }
    if (!smiles) { msg(L('这个结构转不成 SMILES，检查一下有没有悬空的键。', 'This structure cannot be written as SMILES. Check for a dangling bond.'), true); return; }
    target.value = target.dataset.smiles = smiles; // data-smiles：这一串是画出来的，就是 SMILES（画的甲醇是 CO，不能当成一氧化碳去查）
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    dlg.close();
    target.focus();
  }

  /** 在 input 后面放一个“画结构”按钮。 */
  function attach(input, label = L('画结构', 'Draw')) {
    if (!input || input.dataset.sketch) return;
    input.dataset.sketch = '1';
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'sk-open'; b.textContent = label;
    b.setAttribute('aria-haspopup', 'dialog');
    b.addEventListener('click', () => open(input));
    input.insertAdjacentElement('afterend', b);
    return b;
  }

  root.MolAstriaSketch = { attach, open, load, VERSION };
})(window);
