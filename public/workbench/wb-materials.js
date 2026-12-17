/* Workbench tab. Structure and viewer are shared, online submission is always explicit. */
(function () {
  'use strict';
  const lab = window.MolAstriaMaterials;
  const tabs = window.MOLASTRIA_WB_TABS = window.MOLASTRIA_WB_TABS || [];
  const KEY = 'molastria-materials-reports-v1';
  const PENDING = 'molastria-materials-pending-v1';
  function pending() {
    try {
      const v = JSON.parse(sessionStorage.getItem(PENDING));
      if (/^[a-f0-9]{16}$/.test(v?.id) && v?.body?.job === 'crystal') return v;
    } catch { /* private window */ }
    return null;
  }
  function rememberJob(value) {
    try {
      if (value) sessionStorage.setItem(PENDING, JSON.stringify(value));
      else sessionStorage.removeItem(PENDING);
    } catch { /* polling still works while this page stays open */ }
  }
  function read() {
    try {
      const all = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(all) ? all.slice(0, 12) : [];
    } catch { return []; }
  }
  function remember(record) {
    try {
      const rows = [record, ...read().filter(v => v?.sha256 !== record.sha256)].slice(0, 12);
      localStorage.setItem(KEY, JSON.stringify(rows));
      return true;
    } catch { return false; }
  }
  async function api(path, body) {
    let token = '';
    try { token = localStorage.getItem('molastria-session') || ''; } catch { /* guest */ }
    const base = window.MOLASTRIA_PAY?.accountApi?.replace(/\/+$/, '');
    if (!base) throw Error('offline');
    const res = await fetch(base + '/uma/' + path, {
      method: body ? 'POST' : 'GET', cache: 'no-store', signal: AbortSignal.timeout(35000),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json();
    if (!res.ok) throw Object.assign(Error(data.error?.message || data.error || 'HTTP ' + res.status), { status: res.status, retryAfter: res.headers.get('Retry-After') });
    return data;
  }
  tabs.push({ id: 'materials', n: 2.5, zh: '计算材料实验室', en: 'Materials Lab', build(ctx, panel) {
    const { WB, S, current, h, L, btn, field, sel, numIn, card, status, fmt, plot, on, setFrames, show, download, safeName } = ctx;
    const row = (...kids) => h('div', { class: 'wb-row' }, ...kids);
    const note = text => h('p', { class: 'wb-small', text });
    const feedback = () => h('p', { class: 'wb-status', role: 'status' });
    const details = (title, ...kids) => h('details', { class: 'mat-details' }, h('summary', { text: title }), ...kids);
    const modes = {
      none: L('单点计算', 'Single point'), positions: L('弛豫原子', 'Relax atoms'), cell: L('弛豫原子和晶胞', 'Relax atoms and cell'),
    };
    const issues = {
      cell: L('当前结构没有晶胞。请载入一个晶体，或在“晶体与表面”里搭建。', 'No cell. Load a crystal or build one under Crystals & surfaces.'),
      invalid: L('请核对元素、晶格矢量和坐标。', 'Check the elements, lattice vectors and coordinates.'),
      charge: L('计算采用中性晶胞，不接受指定电荷或自旋。请恢复电荷 0、多重度 1。', 'Use a neutral cell. Reset charge to 0 and multiplicity to 1.'),
      size: L('在线计算最多接受 128 个原子，请缩小超胞。', 'The online limit is 128 atoms. Use a smaller supercell.'),
      params: L('请检查步数和收敛阈值。', 'Check the step limit and convergence threshold.'),
      frozen: L('暂不支持冻结原子。请先解除冻结。', 'Frozen atoms are unsupported. Unfreeze them first.'),
      lossy: L('晶体含部分占据、未展开的对称操作或部分方向约束。请提供有序 P1 晶胞或无约束的 POSCAR。', 'Unresolved site occupancies, symmetry or selective constraints. Use an ordered P1 cell or an unconstrained POSCAR.'),
      volume: L('晶格矢量最长 150 Å，每原子的平均体积至少为 2.5 Å³。', 'Lattice vectors are limited to 150 Å. Allow at least 2.5 Å³ per atom.'),
      element: L('CHGNet 仅支持原子序数 1 至 94。', 'CHGNet supports atomic numbers 1 through 94.'),
      metal: L('EMT 仅支持 Al、Cu、Ag、Au、Ni、Pd 和 Pt。', 'EMT supports Al, Cu, Ag, Au, Ni, Pd and Pt only.'),
      offline: L('模型服务离线。可以继续编辑晶体和查看已存报告。', 'Model service offline. Editing and saved reports remain available.'),
      digest: L('报告校验未通过，请检查文件是否完整。', 'Checksum mismatch. Check the report file.'),
      result: L('结果不完整或与请求不符，未保存。', 'Incomplete or mismatched result. No report was saved.'),
      timeout: L('等待超时，请稍后再试。', 'Timed out. Try again later.'),
    };
    const message = e => Object.hasOwn(issues, e.message) ? issues[e.message] : (window.ChemI18n?.t?.(e.message) || e.message);
    const preset = sel(Object.entries(WB.PRESETS).map(([k, p]) => [k, L(p.zh, p.en)]), 'si', { id: 'mat-preset' });
    const loadFrame = (fr, name) => setFrames([fr], { name, charge: 0, mult: 1, source: 'materials' });
    const summary = h('div', { class: 'mat-cell', id: 'mat-cell' });
    const importStatus = feedback();
    const file = ctx.fileBox({ accept: '.cif,.vasp,.poscar,.contcar,POSCAR,CONTCAR', title: L('打开 CIF 或 POSCAR', 'Open CIF or POSCAR'),
      hint: L('单个有序晶胞，最多 128 个原子', 'One ordered cell, up to 128 atoms'),
      onText(text, name) {
        try {
          if (!text || text.length > 32768) throw Error('invalid');
          const parsed = WB.parseAny(text, name);
          if (!['cif', 'poscar'].includes(parsed.format)) throw Error('invalid');
          const fr = parsed.frames[0];
          lab.request(WB, fr, { model: 'chgnet', relax: 'none' });
          loadFrame(fr, name || parsed.format);
          status(importStatus, L('已在本机载入，提交前请核对原子数和晶胞。', 'Loaded locally. Check the cell and atom count before submitting.'));
        } catch (e) { status(importStatus, Object.hasOwn(issues, e.message) ? message(e) : issues.invalid, 'bad'); }
      }
    });
    const loadBtn = btn(L('载入预设', 'Load preset'), () => { loadFrame(WB.crystal(preset.value), preset.value); status(importStatus, ''); }, '', { id: 'mat-load' });
    const editBtn = btn(L('编辑晶胞', 'Edit cell'), () => show('crystal'));
    panel.append(card(L('当前晶胞', 'Current cell'), summary,
      row(field(L('晶体预设', 'Preset crystal'), preset, 'grow'), loadBtn, editBtn),
      details(L('导入 CIF / POSCAR', 'Import CIF / POSCAR'), file, importStatus)));

    const model = sel(Object.entries(lab.MODELS), 'chgnet', { id: 'mat-model' });
    const relax = sel(Object.entries(modes), 'none', { id: 'mat-relax' });
    const steps = numIn(40, { min: 1, max: 100, step: 1, attrs: { id: 'mat-steps' } });
    const fmax = numIn(0.05, { min: 0.005, max: 0.5, step: 'any', attrs: { id: 'mat-fmax' } });
    const limit = row(field(L('最多步数', 'Max steps'), steps, 's'), field(L('收敛阈值 (eV/Å)', 'Force tolerance (eV/Å)'), fmax, 'm'));
    const modeHelp = note('');
    const connection = h('span', { class: 'mat-online', id: 'mat-online', role: 'status' });
    const reload = btn(L('刷新', 'Refresh'), refresh, 'small');
    const offlineNote = h('p', { class: 'wb-small', id: 'mat-offline-note', hidden: true });
    const warn = h('p', { class: 'wb-status', id: 'mat-warn', role: 'status' });
    const progress = feedback();
    const progressActions = h('div', { class: 'wb-row', id: 'mat-progress-actions', hidden: true });
    const clearProgressActions = () => { progressActions.replaceChildren(); progressActions.hidden = true; };
    const syncFieldError = (el, invalid) => {
      const bind = window.MolAstriaWidgets?.bindFieldError;
      if (!bind) return;
      if (invalid) bind(el, warn, { invalid: false, announce: false }, { announce: false });
      bind(el, warn, { invalid, announce: false }, { announce: false });
    };
    const run = btn('', () => submit(), 'primary', { id: 'mat-run' });
    const input = ctx.pre('', L('提交的 POSCAR', 'Submitted POSCAR'));
    const cost = h('span', { class: 'mat-cost' });
    let health, busy = false, checkedAt = 0;
    const canRun = () => health?.online && health.models?.[model.value]?.ready && health.models[model.value].jobs?.includes('crystal');
    const payload = () => lab.request(WB, current(), { charge: S.charge, mult: S.mult, model: model.value, relax: relax.value, steps: +steps.value, fmax: +fmax.value });
    panel.append(card(L('在线计算', 'Online calculation'),
      row(field(L('原子间势', 'Interatomic potential'), model, 'grow'), field(L('任务', 'Task'), relax, 'grow')),
      limit, modeHelp, warn,
      h('div', { class: 'mat-actions' }, run, cost, connection, reload), offlineNote, progress, progressActions,
      note(L('仅点击运行时提交晶胞和参数。模型预测用于筛选，重要结论请用 DFT 或实验核对。不同势的绝对能量不能直接比较。', 'Only Run sends the cell and settings. Check predictions against DFT or experiment. Do not compare absolute energies across potentials.')),
      details(L('查看提交的 POSCAR', 'Inspect submitted POSCAR'), input)));

    const saved = sel([], '', { id: 'mat-archive' });
    const reportStatus = feedback();
    const results = h('div', { id: 'mat-results' });
    const openReport = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    const sample = btn(L('查看硅晶胞算例', 'View silicon example'), async () => {
      try {
        const res = await fetch('si-mace-report.json');
        if (!res.ok) throw Error('offline');
        const data = await lab.verify(await res.json());
        if (!saved.querySelector('[value="example"]')) saved.append(h('option', { value:'example', text: L('硅晶胞算例', 'Silicon example') }));
        saved.value = 'example'; remove.disabled = true;
        renderReport(data);
        status(reportStatus, L('示例报告 · MACE-MP 对硅晶胞的实算记录。未提交任务。', 'Example report · A recorded MACE-MP calculation on silicon. No job submitted.'));
      } catch { status(reportStatus, L('无法打开示例，请联网重试。', 'Example unavailable. Reconnect and retry.'), 'bad'); }
    }, 'small', { id: 'mat-example' });
    const remove = btn(L('删除此份', 'Delete selected'), () => {
      if (!saved.value || !confirm(L('删除本机保存的这份报告？', 'Delete this saved report from this device?'))) return;
      try { localStorage.setItem(KEY, JSON.stringify(read().filter(v => v.sha256 !== saved.value))); rebuild(); results.replaceChildren(); status(reportStatus, ''); if (read().length) open(read()[0]); }
      catch { status(reportStatus, L('无法修改本机存储。', 'Local storage unavailable.'), 'bad'); }
    }, 'small');
    saved.onchange = () => {
      if (saved.value === 'example') { sample.click(); return; }
      remove.disabled = false;
      open(read().find(r => r.sha256 === saved.value));
    };
    openReport.onchange = async () => {
      const f = openReport.files[0]; openReport.value = '';
      if (!f) return;
      try {
        if (f.size > 500000) throw Error('digest');
        await open(JSON.parse(await f.text()), true);
      } catch { status(reportStatus, issues.digest, 'bad'); }
    };
    panel.append(card(L('计算报告', 'Calculation reports'),
      row(field(L('本机最近 12 份', 'Last 12 on this device'), saved, 'grow'), sample, remove,
        btn(L('导入报告', 'Import report'), () => openReport.click(), 'small'), openReport),
      reportStatus, results));
    function rebuild(selected) {
      const list = read().filter(v => v?.result && v.sha256);
      saved.replaceChildren(...list.map(v => h('option', { value: v.sha256, text: [v.result.formula, lab.MODELS[v.request?.model], modes[v.request?.params?.relax], new Date(v.received_utc).toLocaleString()].join(' · ') })));
      if (!list.length) saved.append(h('option', { disabled:true, value: '', text: L('计算后自动保存在此浏览器', 'Reports save here after a run') }));
      if (selected) saved.value = selected;
      saved.disabled = remove.disabled = !list.length;
    }
    async function open(record, imported = false) {
      try {
        await lab.verify(record);
        if (imported) {
          const ok = remember(record); rebuild(record.sha256);
          if (!ok) {
            renderReport(record); remove.disabled = true;
            status(reportStatus, L('报告已导入，本机存储不可用。', 'Report imported. Local storage unavailable.'), 'warn'); return;
          }
        }
        if (saved.value !== record.sha256) return;
        renderReport(record);
        status(reportStatus, L('报告校验通过。', 'Report checksum verified.'));
      } catch { results.replaceChildren(); status(reportStatus, issues.digest, 'bad'); }
    }
    function update() {
      const fr = current();
      summary.replaceChildren();
      if (fr?.cell) {
        const { a, b, c, alpha, beta, gamma } = WB.cellParams(fr.cell);
        summary.append(h('strong', { text: ctx.formula(fr.atoms) }), h('span', { text: fr.atoms.length + L(' 个原子', ' atoms') }),
          h('div', {}, [a,b,c].map(v => fmt(v, 3)).join(' × ') + ' Å', h('br'), [alpha,beta,gamma].map(v => fmt(v, 2) + '°').join(' · ')));
      } else summary.append(L('等待晶体结构', 'Waiting for a crystal'));
      limit.hidden = relax.value === 'none';
      modeHelp.textContent = relax.value === 'cell' ? L('零外压下联合优化晶格和原子，收敛还要求晶胞广义力达标。含真空层的表面请固定晶胞。', 'Relaxes atoms and lattice at zero external pressure. Cell forces must also converge. Keep the cell fixed for slabs with vacuum.')
        : relax.value === 'positions' ? L('固定晶胞，用 FIRE 优化原子坐标。', 'FIRE changes atomic positions at fixed lattice vectors.')
        : L('固定当前结构，计算总能量、每个原子的力和三维应力张量。', 'Evaluate energy, atomic forces and the stress tensor at the current geometry.');
      let problem = '';
      try { input.textContent = payload().params.structure; } catch (e) { problem = message(e); input.textContent = '—'; }
      status(warn, problem, 'warn');
      const relaxing = relax.value !== 'none';
      const stepVal = Number(steps.value), fmaxVal = Number(fmax.value);
      const badSteps = relaxing && (steps.value.trim() === '' || !Number.isInteger(stepVal) || stepVal < 1 || stepVal > 100);
      const badFmax = relaxing && (fmax.value.trim() === '' || !(fmaxVal >= 0.005 && fmaxVal <= 0.5));
      syncFieldError(steps, badSteps);
      syncFieldError(fmax, badFmax);
      const ok = canRun();
      connection.dataset.ready = String(!!ok);
      connection.textContent = !health ? L('检测中', 'Checking') : !health.online ? L('服务离线', 'Offline') : ok ? L('模型就绪', 'Ready') : L('模型未就绪', 'Unavailable');
      const offline = !!(health && !health.online);
      offlineNote.hidden = !offline;
      offlineNote.textContent = offline ? issues.offline : '';
      cost.textContent = (relax.value === 'none' ? '1' : '5') + L(' 次额度', relax.value === 'none' ? ' credit' : ' credits');
      run.disabled = !!problem || !ok || busy;
      run.textContent = busy ? L('计算中…', 'Running…') : L('运行计算', 'Run calculation');
      for (const el of [model, relax, steps, fmax]) el.disabled = busy;
    }
    window.addEventListener('online', () => { if (!panel.hidden) refresh(); });
    async function refresh() {
      if (reload.disabled) return;
      reload.disabled = true;
      try { health = await api('health'); } catch { health = { online: false }; }
      checkedAt = Date.now(); reload.disabled = false; update();
    }
    async function submit(resume = null) {
      if (busy || (!resume && !canRun())) return;
      busy = true;
      clearProgressActions();
      try {
        const body = resume?.body || payload();
        update(); status(progress, resume ? L('继续查看上次任务…', 'Reconnecting to job…') : L('提交当前晶胞…', 'Submitting cell…'));
        let job = resume || await api('jobs', body);
        if (job.id) rememberJob({ id: job.id, body });
        if (!['done', 'error'].includes(job.status)) {
          if (!/^[a-f0-9]{16}$/.test(job.id)) throw Error('result');
          job = await window.MolAstriaUmaPoll.pollJob({
            initialJob: job,
            jobId: job.id,
            fetchJob: () => api('jobs/' + job.id),
            initialIntervalMs: 3500,
            maxIntervalMs: 30000,
            timeoutMs: 1000 * 60 * 60 * 8,
            timeoutError: () => Error('timeout'),
            maxRetries: 6,
            pollImmediately: Boolean(resume),
            coordinate: true,
            onUpdate: (j) => status(progress, j.status === 'running' ? L('正在计算，结果将自动保存…', 'Computing. The report will save automatically…') : L('排队中，前方任务数 ', 'Jobs ahead · ') + Math.max(0, (j.position || 1) - 1)),
            onRetry: () => status(progress, L('连接中断，将重新查询同一任务。', 'Connection lost. Retrying the same job.')),
            onRateLimit: (waitMs) => {
              const s = Math.max(1, Math.ceil(waitMs / 1000));
              status(progress, L(`查询频率受限，${s} 秒后继续查询…`, `Rate limited. Checking again in ${s} s…`));
            },
            onNotFound: () => rememberJob(null),
          });
        }
        rememberJob(null);
        if (job.status === 'error') throw Error(job.error || 'result');
        const record = await lab.report(body, job);
        const ok = remember(record);
        rebuild(record.sha256);
        renderReport(record);
        clearProgressActions();
        status(progress, job.cached ? L('已读取缓存结果。', 'Retrieved cached result.') : L('计算完成。', 'Calculation complete.'));
        status(reportStatus, ok ? L('报告已在本机自动保存。', 'Saved on this device.') : L('存储空间不足或被禁用，请下载 JSON 报告。', 'Storage full or unavailable. Download the JSON report.'), ok ? undefined : 'warn');
        window.MolAstriaActivity?.('practice');
      } catch (e) {
        status(progress, message(e), 'bad');
        const prior = pending();
        if (prior) {
          progressActions.replaceChildren(btn(L('继续查询', 'Resume polling'), () => submit(prior), 'small'));
          progressActions.hidden = false;
        } else {
          clearProgressActions();
        }
      }
      finally { busy = false; update(); refresh(); }
    }

    function table(title, columns, rows, opts = {}) {
      return h('div', { class: 'wb-tablewrap mat-table', tabindex: '0', role: 'region', 'aria-label': title },
        h('table', { class: 'wb-table', 'aria-label': title },
          h('thead', {}, h('tr', {}, columns.map(text => h('th', { scope: 'col', text })))),
          h('tbody', {}, rows.map(r => h('tr', {}, r.map((text, i) =>
            opts.rowHeaders && i === 0 ? h('th', { scope: 'row', text }) : h('td', { text })))))));
    }
    function renderReport(record) {
      const { result: r, request: body, sha256 } = record;
      const prefix = safeName(r.formula) + '-' + r.model + '-' + sha256.slice(0, 8);
      const unit = (label, value, suffix) => h('div', {}, h('span', { text: label }), h('strong', { text: value }), ' ', h('small', { text: suffix }));
      const sub = text => h('h3', { class: 'wb-h3', text });
      const restore = (initial) => {
        try {
          const fr = WB.parseAny(initial ? body.params.structure : r.final_poscar, 'POSCAR').frames[0];
          lab.request(WB, fr, { model: r.model, relax: 'none' });
          if (initial) {
            model.value = r.model; relax.value = r.relax;
            steps.value = body.params.steps ?? 40; fmax.value = body.params.fmax ?? .05;
          }
          loadFrame(fr, prefix + (initial ? '-in' : '-out'));
          status(progress, initial ? L('已恢复输入和参数，点击运行可复算。', 'Input and settings restored. Click Run to repeat.') : L('已将输出结构载入编辑器。', 'Final structure loaded in the editor.'));
          panel.scrollIntoView({ block: 'start' });
        } catch { status(reportStatus, issues.invalid, 'bad'); }
      };
      const heading = [r.formula, lab.MODELS[r.model], modes[r.relax]].join(' · ');
      const convergence = r.relax === 'none' ? L('单点，无优化步骤', 'Single point, no optimization') :
        (r.converged ? L('已收敛', 'Converged') : L('达到步数上限，尚未收敛', 'Step limit reached without convergence')) +
        ' · ' + r.steps + ' / ' + r.provenance.params.steps + L(' 步', ' steps') + ' · ' + r.provenance.params.fmax + ' eV/Å';
      const forceCols = ['#', L('元素', 'Atom'), 'Fx', 'Fy', 'Fz', '|F|'];
      const forces = lab.forces(r);
      results.replaceChildren(sub(heading), h('p', { class: 'mat-verdict', 'data-ok': String(r.converged !== false), text: convergence }),
        h('div', { class: 'mat-values' },
          unit(L('总能量', 'Total energy'), fmt(r.energy_ev, 6), 'eV'),
          unit(L('每原子能量', 'Energy / atom'), fmt(r.energy_per_atom_ev, 6), 'eV'),
          unit(L('最大原子力', 'Max force'), fmt(r.max_force_ev_a, 5), 'eV/Å'),
          unit(L('压力', 'Pressure'), fmt(r.pressure_gpa, 4), 'GPa')),
        row(btn(L('载入输出结构', 'Load final structure'), () => restore(false), 'primary', { id: 'mat-apply' }),
          btn(L('恢复输入与参数', 'Restore input and settings'), () => restore(true), '', { id: 'mat-restore' })),
        row(btn(L('下载报告 JSON', 'Report JSON'), () => download(prefix + '.json', JSON.stringify(record, null, 2), 'application/json'), 'small', { id: 'mat-json' }),
          btn(L('原子力 CSV', 'Forces CSV'), () => download(prefix + '-forces.csv', [['index','element','Fx_eV_A','Fy_eV_A','Fz_eV_A','norm_eV_A'], ...forces].map(a => a.join(',')).join('\r\n'), 'text/csv'), 'small'),
          btn('POSCAR', () => download(prefix + '.vasp', r.final_poscar), 'small')));
      if (r.history.length > 1) {
        const hist = r.history, x = hist.map(p => p.step), y = hist.map(p => p.energy_ev - hist[0].energy_ev);
        results.append(sub(L('弛豫过程', 'Relaxation')),
          plot({ xLabel: L('优化步', 'Step'), yLabel: 'ΔE (eV)', series: [{ x, y, dots: x.length <= 40 }], h: 215,
            tip: i => '#' + x[i] + ' · ΔE ' + fmt(y[i], 6) + ' eV · |F|max ' + fmt(hist[i].max_force_ev_a, 4) + ' eV/Å' }),
          details(L('逐步记录', 'Step history'), table(L('弛豫过程', 'Relaxation'), ['#', 'E (eV)', '|F|max (eV/Å)', 'P (GPa)', 'V (Å³)'],
            hist.map(p => [p.step, fmt(p.energy_ev, 6), fmt(p.max_force_ev_a, 5), fmt(p.pressure_gpa, 4), fmt(p.volume_a3, 3)]))));
      }
      const stress = L('应力张量 (GPa)', 'Stress tensor (GPa)');
      const force = L('逐原子受力 (eV/Å)', 'Atomic forces (eV/Å)');
      results.append(sub(stress), table(stress, ['σ', 'x', 'y', 'z'], r.stress_gpa.map((v,i) => ['xyz'[i], ...v.map(x => fmt(x, 5))]), { rowHeaders: true }),
        note(L('拉伸为正，压力为应力迹的负三分之一。晶胞体积 ', 'Tensile positive. Pressure is −tr(σ)/3. Cell volume ') + fmt(r.volume_a3, 3) + ' Å³'),
        sub(force), note(L('编号对应本报告的 POSCAR，按元素分组。', 'Indices refer to the report POSCAR, grouped by element.')),
        table(force, forceCols, forces.map(v => v.map((x,i) => i < 2 ? x : fmt(x, 6)))),
        details(L('复算信息与校验值', 'Reproducibility and checksums'),
          note(record.received_utc + (record.cached ? L(' · 缓存', ' · Cached') : '') + ' · SHA-256 ' + sha256),
          ctx.pre(JSON.stringify(r.provenance, null, 2), L('模型、版本和输入', 'Model, versions and input'))));
    }
    for (const el of [model, relax, steps, fmax]) {
      el.addEventListener('input', update);
      el.addEventListener('change', update);
    }
    for (const key of ['frames', 'frame', 'edit', 'meta']) on(key, () => {
      if (!panel.hidden) update();
    });
    on('tab', id => {
      if (id !== 'materials') return;
      update();
      if (!checkedAt) {
        rebuild();
        const last = read()[0];
        if (last) open(last);
        const prior = pending();
        if (prior && !busy) submit(prior);
      }
      if (Date.now() - checkedAt > 30000) refresh();
    });
  } });
})();
