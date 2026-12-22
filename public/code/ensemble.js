/* Shared by Code Desk and Computational Workbench. All user files stay in this tab. */
(() => {
  'use strict';
  const E = window.MolAstriaEnsemble;
  if (!E || window.MolAstriaEnsembleUI) return;
  const src = document.currentScript?.src;
  const workerURL = src ? new URL('ensemble-worker.js', src) : null;
  const L = (zh, en) => document.documentElement.lang === 'en' ? en : zh;
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (v, digits = 3) => Number.isFinite(v) ? v.toFixed(digits) : '—';
  const pct = (p) => p > 0 && p < 0.00005 ? '<0.01%' : fmt(100 * p, 2) + '%';
  const colors = ['--accent-text', '--gold-ink', '--info', '--violet', '--danger', '--muted'];
  const color = (i) => 'var(' + colors[i % colors.length] + ')';
  function node(tag, text, className) {
    const item = document.createElement(tag);
    if (text != null) item.textContent = text;
    if (className) item.className = className;
    return item;
  }
  const why = {
    tooMany: ['一次选择 1 至 64 份频率输出。', 'Choose 1 to 64 frequency outputs.'],
    size: ['单个文件上限 20 MiB，合计最多 48 MiB。', 'Each file can be up to 20 MiB, with 48 MiB in total.'],
    file: ['无法读取。请选择文本格式的频率输出。', 'Could not read this file. Choose a plain-text frequency output.'],
    ambiguous: ['有重复的文件名。请为每个构象使用不同名称。', 'Duplicate filename. Give each conformer a distinct name.'],
    frequencies: ['没有读到完整的振动频率。请检查计算任务和输出格式。', 'No usable vibrational frequencies. Check the job type and output format.'],
    failed: ['程序异常结束或计算未收敛。请先核对输出。', 'Abnormal termination or convergence failure. Check this job first.'],
    imaginary: ['存在虚频。请用无虚频的极小点比较构象。', 'Imaginary frequency found. Use minima with no imaginary modes.'],
    missingXYZ: ['请同时选择同名 .xyz 文件，或使用含最终结构的 xTB --ohess 输出。', 'Select a matching .xyz as well, or an xTB --ohess output with the final geometry.'],
    extraXYZ: ['只有缺少坐标的 xTB 输出需要同名的 .xyz。', 'Only an xTB output without coordinates needs a matching .xyz file.'],
    invalidXYZ: ['请选择仅含一帧有效坐标的 XYZ 文件。', 'Provide an XYZ with a single valid geometry.'],
    wrongXYZ: ['XYZ 注释中的能量与输出不一致。请检查是否配错结构。', 'The XYZ energy differs from the output. Check the pairing.'],
    duplicate: ['原子和坐标完全重复。请移除重复构象。', 'Identical atoms and coordinates. Remove the duplicate.'],
    geometry: ['需要完整的分子结构，含 2 至 1000 个原子。请核对坐标与线性。', 'A complete geometry with 2–1000 atoms is required. Check coordinates and linearity.'],
    mass: ['缺少可用的原子质量。', 'An atomic mass is unavailable.'],
    count: ['振动模式数与结构不符。非直线分子需要 3N−6 个，直线分子需要 3N−5 个。', 'Mode count mismatch. Expected 3N−6 modes, or 3N−5 for a linear molecule.'],
    composition: ['分子式不同。请只比较同一分子的构象。', 'Different molecular formula. Compare conformers of the same molecule.'],
    spin: ['请填写整数电荷和正整数多重度，并核对电子数。', 'Check integer charge, positive integer multiplicity and electron count.'],
    spinMismatch: ['电荷或自旋多重度不同。', 'Charge or spin multiplicity differs.'],
    massMismatch: ['分子质量不一致。请核对同位素和质量来源。', 'Different molecular masses. Check isotope composition and mass conventions.'],
    program: ['请用同一程序的频率输出。', 'Use frequency outputs from the same program.'],
    level: ['检测到不同的计算方法或基组。', 'Different electronic methods or basis sets detected.'],
    solvent: ['检测到不同的溶剂设置。', 'Different solvation settings detected.'],
    degeneracy: ['构象简并度 g 必须是 1 至 1,000,000 的整数。', 'Conformer degeneracy g must be an integer from 1 to 1,000,000.'],
    sigma: ['转动对称数 σ 必须是 1 至 1000 的整数。', 'Rotational symmetry number σ must be an integer from 1 to 1000.'],
    energy: ['缺少电子能。可启用单点能校正，给每个构象填写绝对能量。', 'Missing electronic energy. You can enable single points and fill in every absolute energy.'],
    sp: ['启用单点校正后，每个构象都需要绝对单点能，单位为 Eh。', 'Enter an absolute single-point energy in Eh for every conformer.'],
    tsv: ['每行应为完整文件名、制表符、单点能。文件须全部出现且各一次。', 'Use the exact filename, a tab, then the energy. Include every file exactly once.'],
    options: ['请检查温度（1–5000 K）、截止频率（0–1000 cm⁻¹）和校正因子（0.5–1.5）。', 'Check temperature (1–5000 K), cutoff (0–1000 cm⁻¹) and scale (0.5–1.5).'],
    sweep: ['起始温度须小于终止温度，范围为 1–5000 K，取 2 至 81 个等距点。', 'Start below the end temperature, both within 1–5000 K. Use 2–81 equally spaced points.'],
    timeout: ['读取超时。请先单独检查较大的文件。', 'Timed out. Try the larger files individually.'],
    record: ['请选择一份完整的 MolAstria 构象 JSON 记录，或单独选择频率输出。', 'Choose one complete MolAstria conformer JSON record, or select frequency outputs separately.'],
  };
  function download(file, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type: type + ';charset=utf-8' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'molastria-' + file });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
  const action = (id, label, cls = '') => `<button type="button" class="${cls}" data-ens="${id}">${label}</button>`;
  const input = (key, label, min, max, step = 'any') => `<label>${label}<input type="number" data-opt="${key}" min="${min}" max="${max}" step="${step}" required></label>`;
  const toggle = (key, label) => `<label class="ens-toggle"><input type="checkbox" data-opt="${key}">${label}</label>`;

  // The example has a fixed RDKit atom order C1...C4 then H. Look from C2 to C3 and put C1 at
  // twelve o'clock. The projected angles and methyl torsion come from the optimized coordinates.
  function butaneProjection(atoms, name) {
    const xyz = atoms.map((a) => [a.x, a.y, a.z]);
    const sub = (a, b) => a.map((v, i) => v - b[i]);
    const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
    const unit = (a) => a.map((v) => v / Math.hypot(...a));
    const axis = unit(sub(xyz[2], xyz[1]));
    const project = (v) => unit(sub(v, axis.map((a) => a * dot(v, axis))));
    const up = project(sub(xyz[0], xyz[1]));
    const right = axis.map((_, i) => axis[(i + 1) % 3] * up[(i + 2) % 3] - axis[(i + 2) % 3] * up[(i + 1) % 3]);
    const cos = dot(up, project(sub(xyz[3], xyz[2])));
    const angle = fmt(Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI, 1);
    let svg = '<circle cx="75" cy="64" r="22" fill="none" stroke="var(--muted)" stroke-width="1.8"/>';
    for (const c of [2, 1]) {
      const hydrogens = xyz.slice(4).filter((a) => Math.hypot(...sub(a, xyz[c])) < 1.25);
      [xyz[c === 1 ? 0 : 3], ...hydrogens].forEach((a, i) => {
        const v = project(sub(a, xyz[c]));
        const x = (r) => fmt(75 + r * dot(v, right), 2), y = (r) => fmt(64 - r * dot(v, up), 2);
        const near = c === 1 ? 0 : 22;
        svg += `<path d="M${x(near)} ${y(near)}L${x(42)} ${y(42)}" fill="none" stroke="${c === 1 ? 'var(--ink)' : 'var(--muted)'}" stroke-width="${c === 1 ? 2.3 : 1.6}"/>
          <text x="${x(54)}" y="${y(54)}" dy=".35em" fill="${i ? 'var(--muted)' : 'var(--ens-color)'}" font-weight="${i ? 400 : 700}">${i ? 'H' : 'CH₃'}</text>`;
      });
    }
    return `<figure><svg aria-hidden="true" viewBox="0 0 150 129" text-anchor="middle">${svg}</svg><figcaption>${name} · ${angle}°</figcaption></figure>`;
  }

  function mount(el) {
    if (!el || el.classList.contains('ens')) return;
    el.classList.add('ens');
    el.setAttribute('aria-labelledby', 'ens-title');
    el.setAttribute('translate', 'no');
    const q = (selector) => el.querySelector(selector);
    const act = (id) => q(`[data-ens="${id}"]`);
    const opt = (key) => q(`[data-opt="${key}"]`);
    let entries = [], result = null, example = false, options = { ...E.defaults };
    let serial = 0, worker = null, clock, pending = false, previous = null;
    function shell() {
      el.innerHTML = `
        <div class="ens-head">
          <div><h2 id="ens-title">${L('构象自由能与占比', 'Conformer free energies & populations')}</h2>
          <p>${L('比较同一分子的频率输出，查看温度如何改变构象比例。文件只在本机读取。', 'Compare frequency outputs for one molecule and explore how temperature changes its populations. Files stay on this device.')}</p></div>
          <div class="ens-actions">
            <input type="file" multiple accept=".out,.log,.txt,.dat,.xyz,.json" hidden aria-label="${L('频率输出、坐标或计算记录', 'Frequency outputs, geometries or saved record')}">
            ${action('choose', L('选择文件', 'Choose files'), 'ens-primary')}
            ${action('demo', L('试算正丁烷', 'Try n-butane'))}
            ${action('restore', L('恢复上一组', 'Restore previous set'))}
            ${action('clear', L('清空', 'Clear'))}
          </div>
        </div>
        <details class="ens-guide"><summary>${L('文件配对与计算假设', 'File pairing and assumptions')}</summary>
          ${src && location.hostname === 'molastria.com' ? `<p><a href="/code/conformers-offline.html" download="MolAstria-conformers.html">${L('下载可离线使用的计算器（单个 HTML 文件）', 'Download the offline calculator (single HTML file)')}</a></p>` : ''}
          <p>${L('同时选择 1 至 64 份 .out、.log、.txt 或 .dat，每个构象单独一个文件。也可打开一份之前导出的 JSON 记录。每份文件不超过 20 MiB，总计不超过 48 MiB。新选的一组将替换当前组。', 'Select 1–64 .out, .log, .txt or .dat files together, one per conformer. You can also open a previously exported JSON record. Limit 20 MiB each and 48 MiB total. A new selection replaces the current set.')}</p>
          <p>${L('xTB --ohess 自带优化后的结构。单独跑 --hess 时，把同一几何结构的坐标和输出取成同名，如 anti.xyz 与 anti.out，一起选。每个 XYZ 只放一帧，单位为 Å。', 'xTB --ohess includes its optimized geometry. For --hess, select the matching files together, e.g. anti.xyz and anti.out. Use one XYZ frame in Å per conformer.')}</p>
          <p>${L('只比较同一化学物种、同一电子态的独立极小点。分子式一致并不足以确定连接方式。请检查重复构象、计算是否正常结束，以及所有结构的方法、基组、溶剂和同位素是否一致。', 'Use distinct minima of the same species and electronic state. A formula alone does not establish connectivity. Check duplicates, normal termination, method, basis, solvent and isotopes across all files.')}</p>
          <p>${L('g 是本行代表的等价构象数。若等价构象已逐一列出，g 填 1。σ 是转动对称数，独立于自旋多重度。单点校正使用相同几何结构的绝对电子能。', 'g counts the equivalent conformers represented by one row. Use 1 for individually listed states. σ is the rotational symmetry number, separate from spin multiplicity. Use absolute single-point energies at the same geometries.')}</p>
          <p class="ens-equation">Gᵢ = Eᵢ + (G − E)<sub>i,freq</sub> &nbsp; · &nbsp; wᵢ = gᵢ exp[−(Gᵢ − Gₘᵢₙ) / RT] &nbsp; · &nbsp; pᵢ = wᵢ / Σw &nbsp; · &nbsp; G<sub>ens</sub> = Gₘᵢₙ − RT ln Σw</p>
          <p>${L('温度扫描会重算每个构象的热校正。1 mol/L 只改变标准态。模型未显式处理溶剂化、动力学势垒或缺失的构象。', 'The scan recalculates the thermal correction for each conformer at each temperature. The 1 mol/L option changes only the standard state. Solvation, kinetic barriers and missing conformers are outside this model.')}</p>
        </details>
        <p class="ens-status" role="status" aria-atomic="true"></p>
        <p class="ens-error" role="alert"></p>
        <div class="ens-body" hidden>
          <div class="ens-settings">
            ${input('T', L('温度 / K', 'Temperature / K'), 1, 5000)}
            <label>${L('标准态', 'Standard state')}<select data-opt="std"><option value="1atm">1 atm</option><option value="1M">1 mol/L</option></select></label>
            <label>${L('振动熵', 'Vibrational entropy')}<select data-opt="qs"><option value="grimme">Grimme qRRHO</option><option value="truhlar">Truhlar</option><option value="rrho">RRHO</option></select></label>
            ${input('cutoff', L('截止频率 / cm⁻¹', 'Cutoff / cm⁻¹'), 0, 1000)}
            ${input('scale', L('频率校正因子', 'Frequency scale'), 0.5, 1.5)}
            <label>${L('相对能量', 'Relative energies')}<select data-opt="unit"><option>kcal/mol</option><option>kJ/mol</option></select></label>
          </div>
          <div class="ens-actions ens-models">
            ${toggle('qh', L('Head-Gordon 准谐焓', 'Head-Gordon quasi-harmonic enthalpy'))}
            ${toggle('spc', L('使用单点能校正', 'Use single-point energies'))}
          </div>
          <p class="ens-example"></p>
          <div class="ens-summary"></div>
          <div class="ens-report" hidden>
            <div class="ens-visual">
              <div><h3>${L('构象占比', 'Populations')}</h3><div class="ens-bars"></div><div class="ens-newman"></div></div>
              <div class="ens-scanner"><h3>${L('占比随温度变化', 'Populations by temperature')}</h3>
                <div class="ens-chart" aria-hidden="true"></div>
                <input type="range" class="ens-slider" step="any" aria-label="${L('调节计算温度，单位 K', 'Set calculation temperature in K')}">
                <div class="ens-settings ens-bounds">${input('start', L('起点 / K', 'Start / K'), 1, 5000)}${input('end', L('终点 / K', 'End / K'), 1, 5000)}${input('steps', L('点数', 'Points'), 2, 81, 1)}</div>
              </div>
            </div>
            <details class="ens-data"><summary>${L('查看各温度的占比和系综自由能', 'View populations and ensemble energy by temperature')}</summary><div class="ens-scroll"></div></details>
          </div>
          <div class="ens-edit">
            <h3>${L('构象与计算参数', 'Conformers and inputs')}</h3>
            <p>${L('核对电荷、多重度、转动对称数 σ 和构象简并度 g。浅色标记表示程序未给出该项。', 'Check charge, spin multiplicity, rotational symmetry σ and degeneracy g. Highlighted entries were missing in the output.')}</p>
            <div class="ens-entries"></div>
            <details class="ens-paste"><summary>${L('从表格粘贴单点能', 'Paste single points from a spreadsheet')}</summary>
              <label>${L('两列，用制表符分隔。每个文件一行，不加表头。', 'Two tab-separated columns. One row per file, without a header.')}<textarea rows="3" autocomplete="off" spellcheck="false" placeholder="anti.out&#9;-158.3064365988&#10;gauche.out&#9;-158.3052091949"></textarea></label>
              ${action('apply', L('按文件名匹配', 'Match filenames'))}
              <p class="ens-paste-msg" role="alert"></p>
            </details>
          </div>
          <p class="ens-caution"></p>
          <div class="ens-results" hidden></div>
          <div class="ens-actions ens-save">
            ${action('results', L('下载结果 CSV', 'Results CSV'), 'ens-primary')}
            ${action('sweep', L('温度扫描 CSV', 'Temperature CSV'))}
            ${action('json', L('完整记录 JSON', 'Full record JSON'))}
            ${action('xyz', L('构象 XYZ', 'Geometries XYZ'))}
          </div>
          <p class="ens-note">${L('JSON 包含文件名、坐标、频率、设置和结果。用“选择文件”重新打开时会重新计算。导出后请按原始数据的保密要求保存。', 'JSON includes filenames, coordinates, frequencies, settings and results. Reopen it with Choose files to recalculate. Treat it as carefully as the source data.')}</p>
        </div>`;
    }

    function status(text = '') { q('.ens-status').textContent = text; }
    function describe(e) {
      return (e.file ? '⁨' + e.file + '⁩ · ' : '') + L(...(why[e.code] || why.file));
    }
    function invalidate() {
      result = null;
      q('.ens-error').textContent = '';
      for (const s of ['.ens-summary', '.ens-bars', '.ens-chart', '.ens-results', '.ens-data .ens-scroll']) q(s).replaceChildren();
      q('.ens-report').hidden = q('.ens-results').hidden = true;
      q('.ens-save').querySelectorAll('button').forEach((b) => { b.disabled = true; });
    }
    function error(e) {
      invalidate();
      status();
      q('.ens-error').textContent = describe(e);
      act('restore').hidden = !previous;
      // Never hide the controls needed to correct an invalid range.
      if (e.code === 'sweep') {
        q('.ens-report').hidden = false;
        q('.ens-report').classList.add('ens-range-error');
      }
    }
    function fields() {
      for (const i of el.querySelectorAll('[data-opt]')) {
        const value = options[i.dataset.opt];
        if (i.type === 'checkbox') i.checked = value;
        else i.value = Number.isNaN(value) ? '' : value;
      }
      q('.ens-body').hidden = !entries.length;
      act('clear').hidden = !entries.length && !pending && !previous;
      act('restore').hidden = !previous || pending;
      q('.ens-example').hidden = !example;
      q('.ens-example').innerHTML = example ? L(
        '正丁烷 · GFN2-xTB 优化与频率。anti 代表一个极小点，gauche 代表一对镜像极小点。打开单点校正可试用 PySCF 的 PBE0/def2-TZVP 电子能。结果为计算预测。',
        'n-Butane · GFN2-xTB optimization and frequencies. Anti represents one minimum and gauche represents two mirror minima. Enable single points for PySCF PBE0/def2-TZVP energies. These are model predictions.')
        + ` <a href="https://github.com/FelixJiashengFu/chem-research-molastria/tree/main/tools/thermo-fixtures" target="_blank" rel="noopener noreferrer">${L('原始摘录与复算方法', 'Excerpts and recipe')}</a>` : '';
      editRows();
    }
    function editRows() {
      q('.ens-newman').innerHTML = !example ? '' : `<p>${L('沿 C₂–C₃ 的纽曼投影与二面角绝对值', 'Newman view along C₂–C₃ and absolute dihedrals')}</p>
        ${butaneProjection(entries[0].info.atoms, 'anti')}${butaneProjection(entries[1].info.atoms, 'gauche')}`;
      const labels = {
        charge: L('电荷', 'Charge'), mult: L('多重度', 'Spin mult.'), sigma: L('对称数 σ', 'Symmetry σ'),
        g: L('简并度 g', 'Degeneracy g'), sp: L('单点能 / Eh', 'Single point / Eh'),
      };
      q('.ens-entries').innerHTML = entries.map((r, i) => {
        const field = (key, missing, attrs) => `<label class="${missing ? 'ens-missing' : ''}" data-cell="${key}">
          ${labels[key]}${missing ? ' *' : ''}<input type="number" data-entry="${key}" aria-label="${esc(r.name + ' ' + labels[key])}"
          value="${Number.isFinite(r[key]) ? r[key] : ''}" ${attrs} autocomplete="off" required></label>`;
        return `<div class="ens-entry" data-id="${i}">
            <div class="ens-source"><b><bdi>${esc(r.name)}</bdi></b><small>${esc([r.level || r.info.program, r.info.pointGroup, window.MolAstriaCode.formula(r.info.atoms), r.paired].filter(Boolean).join(' · '))}</small>
            <small>${L('原始电子能', 'Original E')} ${fmt(r.info.energy, 9)} Eh</small></div>
            ${field('charge', r.charge == null, 'step="1"')}${field('mult', !r.info.mult, 'min="1" max="1000" step="1"')}
            ${field('sigma', !r.info.sigma, 'min="1" max="1000" step="1"')}${field('g', false, 'min="1" max="1000000" step="1"')}
            ${field('sp', false, 'step="any"')}
            <button type="button" data-ens="remove" aria-label="${esc(L('移除 ', 'Remove ') + r.name)}">${L('移除', 'Remove')}</button>
          </div>`;
      }).join('');
      const notes = [];
      if (entries.some((r) => r.normal !== true)) notes.push(L('部分文件没有正常结束标记，请核实原始日志。', 'Some files lack a normal termination marker. Check the original logs.'));
      if (entries.some((r) => r.ieee)) notes.push(L('xTB 报告了 IEEE 浮点警告。请核对收敛与振动模式。', 'xTB reported IEEE floating-point warnings. Check convergence and vibrational modes.'));
      if (entries.some((r) => !r.level || !r.solvent)) notes.push(L('方法、基组或溶剂信息不完整，请手动核对。', 'Method, basis or solvent details are incomplete. Verify them manually.'));
      if (entries.some((r) => !r.info.sigma)) notes.push(L('缺少转动对称数时先填 1，请核对点群。', 'Missing σ values start at 1. Check the point group.'));
      if (entries.some((r) => r.info.program === 'nwchem')) notes.push(L('NWChem 关闭自动对称性时可能给出 σ = 1，请按点群核对。此处电子熵包含 R ln(多重度)。', 'NWChem may print σ = 1 with automatic symmetry disabled. Verify the point group. Electronic entropy here includes R ln(multiplicity).'));
      if (!example) notes.push(L('请确认这些文件属于同一分子，且没有以不同朝向重复列出同一个构象。', 'Confirm the same molecule throughout and remove any rotated copies of the same conformer.'));
      q('.ens-caution').textContent = notes.join(' ');
      toggleOptions();
    }
    function toggleOptions() {
      for (const cell of el.querySelectorAll('[data-cell=sp]')) {
        cell.hidden = !options.spc;
        cell.querySelector('input').disabled = !options.spc;
      }
      opt('cutoff').disabled = options.qs === 'rrho' && !options.qh;
      if (opt('cutoff').disabled && !(options.cutoff >= 0 && options.cutoff <= 1000)) opt('cutoff').value = options.cutoff = E.defaults.cutoff;
      el.classList.toggle('ens-using-sp', options.spc);
    }
    function table(headers, data, caption) {
      return `<table><caption>${caption}</caption><thead><tr>${headers.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
        <tbody>${data.map((row) => `<tr><th scope="row"><bdi>${esc(row[0])}</bdi></th>${row.slice(1).map((x, i) => `<td data-label="${esc(headers[i + 1])}">${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    }
    function sweepTable() {
      if (!result || !q('.ens-data').open) return;
      q('.ens-data .ens-scroll').innerHTML = table(['T / K', 'Gens / Eh', ...result.rows.map((r) => r.name)],
        result.sweep.map((s) => [Number(s.T.toPrecision(8)), fmt(s.G, 9), ...s.p.map(pct)]),
        L('每个温度重新计算热校正', 'Thermal corrections recalculated at every point'));
    }

    function plot() {
      if (!result) return;
      const chart = q('.ens-chart');
      const W = Math.max(200, Math.round(chart.clientWidth || 500)), H = 192;
      const { rows, sweep, options: o, T } = result;
      const x = (t) => 38 + (W - 62) * (t - o.start) / (o.end - o.start);
      const y = (p) => 12 + (1 - p) * (H - 42);
      // Keep five separate curves for large sets and aggregate the rest. The table retains all states.
      const groups = rows.map((r, i) => ({ name: r.name, p: r.p, index: i, values: sweep.map((s) => s.p[i]) }));
      if (groups.length > 6) {
        groups.sort((a, b) => Math.max(...b.values) - Math.max(...a.values));
        const rest = groups.splice(5);
        groups.push({ name: L('其余构象', 'Others') + ' (' + rest.length + ')', p: rest.reduce((s, r) => s + r.p, 0),
          values: sweep.map((_, j) => rest.reduce((s, r) => s + r.values[j], 0)) });
      }
      const dashes = ['', '7 3', '2 3', '10 3 2 3', '3 3 3 6', '12 6'];
      let svg = `<svg width="100%" height="${H}" viewBox="0 0 ${W} ${H}" focusable="false">`;
      for (const p of [0, 0.25, 0.5, 0.75, 1]) {
        svg += `<path d="M38 ${y(p)}H${W - 24}" stroke="var(--line-strong)"/><text x="32" y="${y(p) + 4}" text-anchor="end">${p * 100}%</text>`;
      }
      const ticks = W < 310 ? 2 : W < 480 ? 3 : 4;
      for (let j = 0; j <= ticks; j++) {
        const t = o.start + (o.end - o.start) * j / ticks;
        svg += `<text x="${x(t)}" y="${H - 7}" text-anchor="middle">${Number(t.toPrecision(5))}</text>`;
      }
      const inView = T >= o.start && T <= o.end;
      if (inView) svg += `<path d="M${x(T)} 8V${H - 27}" stroke="var(--control-border)" stroke-dasharray="2 3"/>`;
      groups.forEach((s, i) => {
        const pts = s.values.map((p, j) => x(sweep[j].T).toFixed(2) + ',' + y(p).toFixed(2)).join(' ');
        svg += `<polyline points="${pts}" fill="none" stroke="${color(i)}" stroke-width="2.4" stroke-dasharray="${dashes[i]}"/>`;
        if (inView) svg += `<circle cx="${x(T)}" cy="${y(s.p)}" r="4.5" fill="${color(i)}" stroke="var(--surface)" stroke-width="1.5"/>`;
      });
      chart.innerHTML = svg + '</svg>';
      const bars = groups.map((s, i) => {
        const bar = node('div', null, 'ens-bar'), heading = node('div'), label = node('b');
        bar.style.setProperty('--ens-color', color(i));
        label.innerHTML = `<svg aria-hidden="true" width="26" height="9"><path d="M0 5H26" stroke="currentColor" stroke-width="2.4" stroke-dasharray="${dashes[i]}"/></svg>`;
        label.append(node('bdi', s.name));
        heading.append(label, node('strong', pct(s.p)));
        const track = node('div', null, 'ens-track'), fill = node('span');
        fill.style.width = s.p * 100 + '%';
        track.append(fill);
        bar.append(heading, track);
        if (s.index != null) {
          const row = rows[s.index];
          bar.append(node('small', `ΔG = ${fmt(row.delta * E.units[o.unit])} ${o.unit} · g = ${row.g}`));
        }
        return bar;
      });
      if (!inView) bars.push(node('p', L('所选温度在扫描区间外。', 'Selected temperature outside the scan range.')));
      q('.ens-bars').replaceChildren(...bars);
      const slider = q('.ens-slider');
      slider.min = o.start; slider.max = o.end; slider.value = T;
      slider.setAttribute('aria-valuetext', slider.value + ' K');
    }
    function draw(r) {
      result = r;
      const { rows, options: o, formula, mixing, T } = r;
      const leader = rows.reduce((a, b) => b.p > a.p ? b : a);
      q('.ens-report').classList.remove('ens-range-error');
      q('.ens-report').hidden = q('.ens-results').hidden = false;
      q('.ens-error').textContent = '';
      status(`${formula} · ${Number(T.toFixed(4))} K · ${o.spc ? L('单点能', 'Single points') : L('原始能量', 'Original energies')} · ${leader.name}  ${pct(leader.p)}`);
      const unit = E.units[o.unit];
      const metrics = [
        [L('系综自由能', 'Ensemble G'), fmt(r.G, 8), 'Eh'],
        [L('相对最低 G', 'Relative to minimum G'), fmt(-r.lowering * unit), o.unit],
        [L('构象混合熵', 'Mixing entropy'), fmt(mixing, 2), 'J mol⁻¹ K⁻¹'],
      ];
      q('.ens-summary').replaceChildren(...metrics.map(([label, value, u]) => {
        const cell = node('div');
        cell.append(node('small', label), node('strong', value), ' ', node('span', u));
        return cell;
      }));
      plot();
      sweepTable();
      q('.ens-results').innerHTML = `<div class="ens-scroll" role="region" aria-label="${L('构象能量明细', 'Conformer energy details')}" tabindex="0">`
        + table([L('文件', 'File'), 'E / Eh', '(G−E) / Eh', 'G / Eh', 'ΔG / ' + o.unit, L('占比', 'Population')],
          rows.map((s) => [s.name, fmt(s.E, 9), fmt(s.correction, 9), fmt(s.G, 9), fmt(s.delta * unit, 4), pct(s.p)]),
          L('各构象的电子能、热校正和自由能', 'Electronic energies, corrections and free energies'))
        + '</div>';
      q('.ens-save').querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }

    function stop() {
      serial++;
      if (worker) worker.terminate();
      worker = null;
      clearTimeout(clock);
      pending = false;
      el.removeAttribute('aria-busy');
    }
    function dispatch(data, success) {
      const ticket = serial;
      function done(response) {
        if (ticket !== serial) return;
        stop();
        if (response.error) error(response.error);
        else success(response.result);
      }
      function local() {
        Promise.resolve().then(() => data.files ? E.readBlobs(data.files) : E.calculate(data.entries, data.options))
          .then((value) => done({ result: value }), (e) => done({ error: e }));
      }
      pending = true;
      el.setAttribute('aria-busy', 'true');
      act('clear').hidden = false;
      if (!workerURL || !window.Worker || location.protocol === 'file:') { local(); return; }
      try {
        worker = new Worker(workerURL);
        worker.onmessage = ({ data: response }) => done(response);
        worker.onerror = (e) => {
          if (ticket !== serial) return;
          e.preventDefault(); worker.terminate(); worker = null;
          clearTimeout(clock); local();
        };
        clock = setTimeout(() => done({ error: { code: 'timeout' } }), 30000);
        worker.postMessage(data);
      } catch { worker?.terminate(); worker = null; clearTimeout(clock); local(); }
    }
    function update(keepSweep = false) {
      stop();
      if (!entries.length) { invalidate(); status(); return; }
      toggleOptions();
      for (const i of el.querySelectorAll('input[type=number]')) i.setAttribute('aria-invalid', String(!i.validity.valid));
      if (keepSweep && result) {
        // Only the current temperature or the display unit changed. Never reuse a saved JSON result.
        try { draw({ ...E.snapshot(entries, options), sweep: result.sweep }); } catch (e) { error(e); }
        return;
      }
      if (entries.reduce((n, r) => n + r.info.freqs.length, 0) * options.steps > 40000) {
        invalidate();
        q('.ens-report').hidden = false;
        q('.ens-report').classList.add('ens-range-error');
        status(L('正在计算温度扫描…', 'Calculating temperature sweep…'));
        clock = setTimeout(() => dispatch({ entries, options }, draw), 100);
        return;
      }
      try { draw(E.calculate(entries, options)); } catch (e) { error(e); }
    }
    function replaceRows(rows, demo = false, settings = E.defaults) {
      previous = null;
      entries = rows; example = demo;
      options = { ...settings };
      q('.ens-paste textarea').value = '';
      q('.ens-paste-msg').textContent = '';
      q('.ens-paste').open = false;
      fields(); update();
    }
    function openFiles(files) {
      if (!files.length) return;
      stop();
      invalidate();
      if (entries.length) previous = { entries, example, options };
      act('restore').hidden = true;
      entries = []; example = false;
      q('.ens-body').hidden = true;
      status(L('正在本机读取…', 'Reading locally…'));
      dispatch({ files }, (loaded) => replaceRows(loaded.entries, false, loaded.options));
    }
    function demo() {
      stop();
      const eg = window.MolAstriaButane;
      try {
        const rows = E.readFiles(eg.files);
        rows[0].sp = eg.pbe0.energy_Eh.anti;
        rows[1].sp = eg.pbe0.energy_Eh.gauche;
        rows[1].g = 2;
        replaceRows(rows, true);
      } catch (e) { error(e); }
    }
    function applyPaste() {
      const paste = q('.ens-paste textarea');
      try {
        entries = E.singlePoints(paste.value, entries);
        options.spc = true; opt('spc').checked = true;
        example = false; q('.ens-example').hidden = true; q('.ens-newman').replaceChildren();
        editRows();
        q('.ens-paste-msg').textContent = '';
        paste.value = ''; q('.ens-paste').open = false;
        q('.ens-paste summary').focus();
        update();
      } catch (e) { q('.ens-paste-msg').textContent = describe(e); }
    }
    function save(act) {
      if (!result) return;
      if (act === 'results') download('conformers.csv', E.resultsCSV(result, entries), 'text/csv');
      if (act === 'sweep') download('temperatures.csv', E.sweepCSV(result), 'text/csv');
      if (act === 'json') {
        download('conformers.json', E.serialize(result, entries, example && options.spc ? window.MolAstriaButane.pbe0.method : null), 'application/json');
      }
      if (act === 'xyz') {
        const xyz = entries.map((r, i) => {
          const comment = [r.name.replace(/[\r\n]/g, ' '), 'E_Eh=' + result.rows[i].E, 'G_Eh=' + result.rows[i].G, 'T_K=' + result.T, 'p=' + result.rows[i].p].join(' ');
          return [r.info.atoms.length, comment, ...r.info.atoms.map((a) => [a.el, a.x, a.y, a.z].join(' '))].join('\n');
        }).join('\n');
        download('conformers.xyz', xyz + '\n', 'chemical/x-xyz');
      }
    }
    el.addEventListener('click', (event) => {
      const button = event.target.closest('[data-ens]');
      if (!button) return;
      const id = button.dataset.ens;
      if (id === 'choose') q('input[type=file]').click();
      else if (id === 'demo') demo();
      else if (id === 'restore' && previous) replaceRows(previous.entries, previous.example, previous.options);
      else if (id === 'apply') applyPaste();
      else if (id === 'clear') { stop(); replaceRows([]); act('choose').focus(); }
      else if (id === 'remove') {
        const i = Number(button.closest('[data-id]').dataset.id);
        entries.splice(i, 1);
        example = false; q('.ens-example').hidden = true; q('.ens-newman').replaceChildren();
        if (!entries.length) { replaceRows([]); act('choose').focus(); }
        else {
          editRows(); update();
          el.querySelectorAll('[data-ens=remove]')[Math.min(i, entries.length - 1)]?.focus();
        }
      } else save(id);
    });
    el.addEventListener('change', (event) => {
      if (event.target.type !== 'file') return;
      const files = [...event.target.files];
      event.target.value = '';
      openFiles(files);
    });
    el.addEventListener('input', (event) => {
      const i = event.target;
      if (i.dataset.opt) {
        const k = i.dataset.opt;
        options[k] = i.type === 'checkbox' ? i.checked : i.type === 'number' ? i.valueAsNumber : i.value;
      } else if (i.dataset.entry) {
        const row = entries[Number(i.closest('[data-id]').dataset.id)];
        row[i.dataset.entry] = i.valueAsNumber;
        example = false; q('.ens-example').hidden = true; q('.ens-newman').replaceChildren();
      } else if (i.classList.contains('ens-slider')) {
        options.T = Number(i.valueAsNumber.toFixed(2));
        opt('T').value = options.T;
      } else return;
      update(['T', 'unit'].includes(i.dataset.opt) || i.classList.contains('ens-slider'));
    });
    function init() {
      shell();
      q('.ens-data').addEventListener('toggle', sweepTable);
      q('.ens-data .ens-scroll').setAttribute('tabindex', '0');
      fields(); update();
    }
    init();
    if (window.ResizeObserver) {
      let width = 0;
      new ResizeObserver(([box]) => {
        if (width !== box.contentRect.width) { width = box.contentRect.width; plot(); }
      }).observe(el);
    }
    new MutationObserver(() => {
      if (el.isConnected && !pending) init();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  }
  window.MolAstriaEnsembleUI = { mount };
})();
