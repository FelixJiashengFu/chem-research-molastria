(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const en = () => document.documentElement.lang === 'en';
  const L = (zh, english) => (en() ? english : zh);
  const runtime = new DanceRuntime();
  const scene = DancePlot.viewer($('scene'), {
    insertAfter: document.querySelector('.d-stage .d-caption'),
    toolbarLabel: ['粒子视角控制', 'Particle view controls'],
  });
  const molecule = DancePlot.viewer($('molecule'), {
    toolbarLabel: ['分子视角控制', 'Molecule view controls'],
  });
  const zhNames = {
    '01': 'Morse 液体混合',
    '05': 'Tersoff 共价网络',
    '06': 'Stillinger–Weber 四面体',
    '07': 'NaCl 离子晶体',
    '08': '重力沉降',
    '09': '催化反应',
    10: '十万粒子基准',
    11: '离子薄膜',
    12: '硅的热循环',
    13: '胶体分相',
    14: '氩薄膜',
    15: '稀电解质',
    16: '浓电解质',
    17: '动态离子陷阱',
    18: 'OLED 主客体分散',
    19: 'OLED 双层界面',
    20: 'OLED 发光分子聚集',
    21: '石墨烯蜂窝晶格',
    22: '单层 MoS₂',
    23: 'CsPbBr₃ 钙钛矿',
    24: 'Cantor 合金',
    25: '多孔 COF',
    26: 'Kagome 晶格',
    27: '六方氮化硼',
    28: '金刚石',
    29: '萤石',
    30: 'NiAl 合金',
  };
  let presets = [],
    current,
    frame,
    playing = false,
    busy = false,
    series = [],
    rdf,
    params = [],
    batch,
    results = [];
  let sequence = 0;
  const fmt = (x) => (Number.isFinite(x) ? Number(x.toPrecision(5)).toString() : '—');
  const fields = ['temperature', 'pressure', 'energy', 'msd'];
  const sample = (f) => ({
    step: f.step,
    time: f.time,
    temperature: f.thermo.temperature,
    pressure: f.thermo.pressure,
    energy: f.thermo.total_energy / f.count,
    msd: f.msd,
    kinetic: f.thermo.kinetic_energy,
    potential: f.thermo.potential_energy,
  });

  function save(name, data, type = 'text/plain') {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: type + ';charset=utf-8' }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  function csv(name, rows) {
    if (!rows.length) return;
    const keys = Object.keys(rows[0]);
    save(
      name,
      [keys.join(','), ...rows.map((o) => keys.map((k) => o[k]).join(','))].join('\n') + '\n',
      'text/csv',
    );
  }
  function error(e) {
    const node = $('error');
    const msg = e ? L('操作未完成 · ', 'Could not complete · ') + (e.message || e) : '';
    node.hidden = !e;
    node.textContent = msg;
    if (msg) window.MolAstriaWidgets?.announce?.(msg, { politeness: 'assertive' });
  }
  function seedValue(value) {
    const n = Number(value);
    if (String(value).trim() === '' || !Number.isInteger(n) || n < 0 || n > 4294967295)
      throw Error(L('种子须为 0 至 4294967295 的整数', 'Seed must be an integer from 0 to 4294967295'));
    return n;
  }
  function localize() {
    document.querySelectorAll('.dance [data-en]').forEach((el) => {
      if (!el.dataset.zh) el.dataset.zh = el.textContent;
      el.textContent = L(el.dataset.zh, el.dataset.en);
    });
    document.title =
      L('Particle/Dance · 分子动力学实验室', 'Particle/Dance · Molecular dynamics') + ' · MolAstria';
    $('scene').setAttribute(
      'aria-label',
      L(
        '粒子坐标。方向键或下方按钮旋转三维视角，正负号缩放',
        'Particle coordinates. Use arrow keys or buttons below for 3D rotation, plus and minus for zoom.',
      ),
    );
    $('molecule').setAttribute(
      'aria-label',
      L(
        '阿司匹林构象。方向键或下方按钮旋转视角，正负号缩放',
        'Aspirin conformer. Use arrow keys or buttons below to rotate, plus and minus for zoom.',
      ),
    );
    scene.localize?.();
    molecule.localize?.();
    $('metric').setAttribute('aria-label', L('测量曲线', 'Measurement plot'));
    if (presets.length) options();
    if ($('parameter').options[0]) $('parameter').options[0].textContent = L('只改变种子', 'Seeds only');
    updateValuesRange();
    refresh();
    chart();
  }
  function options() {
    $('preset').replaceChildren(
      ...presets.map((p) => {
        const n = p.id.slice(0, 2);
        return new Option(L(n + ' · ' + zhNames[n], p.name), p.id);
      }),
    );
    if (current && !current.id) $('preset').add(new Option(current.name, ''));
    $('preset').value = current?.id || '';
  }
  function refresh() {
    const replay = !!frame && !current?.yaml;
    const ready = !!frame && !busy;
    const reviewing = frame && frame.index + 1 < frame.frames;
    $('live').textContent = playing
      ? L('● 运行中', '● Running')
      : busy
        ? L('正在计算…', 'Computing…')
        : replay
          ? L('轨迹分析', 'Trajectory')
          : frame
            ? L('已暂停', 'Paused')
            : L('等待加载', 'Not loaded');
    $('play').textContent = playing
      ? L('Ⅱ 暂停', 'Ⅱ Pause')
      : replay
        ? L('▶ 回放', '▶ Replay')
        : L('▶ 运行', '▶ Run');
    $('play').disabled = !frame || (replay && frame.frames < 2) || (busy && !playing);
    for (const id of ['preset', 'reset', 'apply', 'import', 'hive-load', 'seed'])
      $(id).disabled = busy || playing || !!batch || !presets.length;
    for (const id of ['parameter', 'values', 'seeds', 'steps']) $(id).disabled = !!batch;
    $('metric').disabled = replay;
    $('seed').disabled ||= replay;
    $('rdf').textContent = rdf && !replay ? L('返回曲线', 'Time series') : L('计算 g(r)', 'Compute g(r)');
    $('clock').title =
      reviewing && !replay ? L('继续运行从末帧开始', 'Simulation resumes at the last frame') : '';
    $('step').disabled = !ready || replay || playing;
    $('compare').disabled = !ready || replay || !!batch || playing;
    $('position').disabled = !ready || playing || frame.frames < 2;
    $('latest').disabled = $('position').disabled;
    $('series').disabled = !series.length;
    $('xyz').disabled = !ready || replay || playing;
    $('rdf').disabled = !ready || playing;
    $('gr').hidden = !rdf;
    $('stride').disabled = replay;
    document.querySelectorAll('[data-panel]').forEach((b) => {
      b.disabled = !['zao', 'deepmd'].includes(b.dataset.panel) && (!current?.yaml || busy);
    });
  }
  function pause() {
    playing = false;
    sequence++;
    refresh();
  }
  async function operate(fn) {
    if (busy) return;
    const fromEditor = $('editor').contains(document.activeElement);
    busy = true;
    error();
    refresh();
    try {
      await fn();
    } catch (e) {
      playing = false;
      if (current?.yaml) $('seed').value = current.seed;
      error(e);
    } finally {
      busy = false;
      refresh();
      if (fromEditor) {
        if ($('editor').hidden) $('edit').focus();
        else if (document.activeElement === document.body) $('yaml').focus();
      }
    }
  }
  function chart() {
    const select = $('metric');
    const key = select.value;
    const metricLabel = rdf
      ? L('径向分布函数 g(r)', 'Radial distribution g(r)')
      : select.selectedOptions[0]?.textContent || key;
    const values = rdf
      ? rdf.r_bins.map((r, i) => [r, rdf.total_gr[i]])
      : series.slice(-250).map((s) => [s.time, s[key]]);
    DancePlot.plot($('chart'), values, rdf ? 'g(r) · r' : L('时间 t', 'Time t'), metricLabel);
  }
  function display(f, fit = false) {
    frame = f;
    rdf = null;
    scene.show(f, fit);
    $('system').textContent =
      (f.d3 ? '3D' : '2D') +
      ' · N = ' +
      f.count.toLocaleString() +
      (f.points.length < f.count ? L(' · 显示 ', ' · showing ') + f.points.length : '');
    $('clock').textContent = L('步 ', 'Step ') + f.step + ' · t = ' + fmt(f.time);
    $('position').max = f.frames - 1;
    $('position').value = f.index;
    $('frame').textContent = f.index + 1 + ' / ' + f.frames;
    if (fit || !current?.yaml) {
      $('key').replaceChildren(
        ...f.species.map((name, i) => {
          const el = document.createElement('span');
          el.style.setProperty('--species', DancePlot.color(f, i));
          el.textContent = name;
          return el;
        }),
      );
    }
    const values = f.thermo ? sample(f) : {};
    fields.forEach((k) => ($(k).textContent = fmt(values[k])));
    chart();
  }
  function edit(open) {
    const editor = $('editor');
    const hadFocus = !open && editor.contains(document.activeElement);
    editor.hidden = !open;
    $('edit').setAttribute('aria-expanded', String(open));
    if (open) $('yaml').focus();
    else if (hadFocus) $('edit').focus();
  }
  function updateParams() {
    $('parameter').replaceChildren(
      new Option(L('只改变种子', 'Seeds only'), ''),
      ...params.map((p) => new Option(p.label, p.path)),
    );
    parameterChanged();
  }
  function updateValuesRange() {
    const p = params.find((x) => x.path === $('parameter').value);
    $('values-range').textContent = p ? L('范围 ', 'Range ') + fmt(p.min) + ' – ' + fmt(p.max) : '';
  }
  function parameterChanged() {
    const p = params.find((x) => x.path === $('parameter').value);
    $('values-wrap').hidden = !p;
    updateValuesRange();
    $('values').title = p ? p.path + ' · ' + fmt(p.min) + ' – ' + fmt(p.max) : '';
    $('values').value = p ? [...new Set([p.min, p.default, p.max])].join(',') : '';
  }
  function applyFrame(project, f) {
    current = project;
    $('yaml').value = project.yaml || '';
    params = f.params || [];
    updateParams();
    options();
    series = f.thermo ? [sample(f)] : [];
    for (const opt of $('stride').options) opt.disabled = Number(opt.value) * f.count > 200000;
    if ($('stride').selectedOptions[0].disabled) $('stride').value = 1;
    display(f, true);
    edit(false);
    if (!batch) clearResults();
  }
  async function load(project, seed = seedValue($('seed').value)) {
    pause();
    const f = await runtime.send({ op: 'load', yaml: project.yaml, seed });
    applyFrame({ ...project, seed }, f);
    $('seed').value = seed;
  }
  function advance(steps) {
    return operate(async () => {
      const f = await runtime.send({ op: 'step', steps });
      series.push(sample(f));
      if (series.length > 10000) series.shift();
      display(f);
    });
  }
  async function run() {
    if (playing) return pause();
    const id = ++sequence;
    playing = true;
    if (!current.yaml) {
      if (frame.index + 1 === frame.frames) await seek(0);
      while (playing && sequence === id && frame.index + 1 < frame.frames) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (playing && sequence === id) await seek(frame.index + 1);
      }
      if (sequence === id) pause();
      return;
    }
    if (typeof window.MolAstriaActivity === 'function') window.MolAstriaActivity('play');
    while (playing && sequence === id) {
      await advance(+$('stride').value);
      await new Promise((resolve) => setTimeout(resolve, 32));
    }
  }
  function seek(index) {
    return operate(async () => display(await runtime.send({ op: 'frame', index })));
  }
  function selected() {
    const project = presets.find((p) => p.id === $('preset').value);
    if (project)
      operate(async () => {
        try {
          await load(project);
        } finally {
          options();
        }
      });
  }

  $('play').onclick = run;
  $('step').onclick = () => advance(1);
  $('preset').onchange = selected;
  $('reset').onclick = () =>
    operate(() => load(current?.yaml ? current : presets.find((p) => p.id === '21_graphene')));
  $('seed').onchange = () => {
    if (current?.yaml) operate(() => load(current));
  };
  $('center').onclick = scene.reset;
  $('position').onchange = (e) => seek(+e.target.value);
  $('latest').onclick = () => seek(frame.frames - 1);
  $('metric').onchange = () => {
    rdf = null;
    refresh();
    chart();
  };
  $('rdf').onclick = () =>
    operate(async () => {
      rdf = rdf && current?.yaml ? null : await runtime.send({ op: 'rdf' });
      chart();
    });
  $('series').onclick = () => csv('dance-thermo.csv', series);
  $('gr').onclick = () =>
    csv(
      'dance-rdf.csv',
      rdf.r_bins.map((r, i) => ({ r, g: rdf.total_gr[i] })),
    );
  $('xyz').onclick = () => operate(async () => save('dance.xyz', (await runtime.send({ op: 'export' })).xyz));
  $('edit').onclick = () => {
    pause();
    edit($('editor').hidden);
  };
  $('discard').onclick = () => {
    $('yaml').value = current?.yaml || '';
    edit(false);
    error();
  };
  $('apply').onclick = () => operate(() => load({ name: 'YAML', yaml: $('yaml').value }));
  $('yaml-save').onclick = () => save((current?.id || 'dance') + '.yml', $('yaml').value);
  $('hive-load').onclick = () =>
    operate(async () => {
      const data = window.MOLASTRIA_PARTICLES.activeStoredYaml(localStorage);
      if (!data) throw Error(L('当前浏览器没有 HIVE 项目', 'No HIVE project in this browser'));
      $('yaml').value = data.yaml;
      await load({ name: data.filename, yaml: data.yaml });
    });
  $('import').onclick = () => {
    pause();
    $('file').click();
  };
  $('file').onchange = () => {
    const file = $('file').files[0];
    $('file').value = '';
    if (!file) return;
    operate(async () => {
      if (/\.(ext)?xyz$/i.test(file.name)) {
        if (file.size > 16 * 1024 * 1024) throw Error('XYZ > 16 MiB');
        const f = await runtime.send({ op: 'import', xyz: await file.text() });
        applyFrame({ name: file.name }, f);
      } else {
        if (file.size > 128 * 1024) throw Error('YAML > 128 KiB');
        const yaml = await file.text();
        $('yaml').value = yaml;
        edit(true);
        await load({ name: file.name, yaml });
      }
    });
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
  });
  new ResizeObserver(chart).observe($('chart'));
  new MutationObserver(localize).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['lang', 'data-theme'],
  });

  // An independent worker keeps a sweep from advancing or replacing the interactive simulation.
  function clearResults() {
    results = [];
    $('results').replaceChildren();
    $('results').closest('table').hidden = true;
    $('batch-save').disabled = true;
    $('progress').textContent = '';
  }
  $('parameter').onchange = parameterChanged;
  $('compare').onclick = async () => {
    if (batch || !current?.yaml) return;
    pause();
    error();
    clearResults();
    const worker = new DanceRuntime();
    batch = worker;
    const project = current,
      path = $('parameter').value;
    const seeds = $('seeds').value.split(/[,，]/);
    const values = path ? $('values').value.split(/[,，]/) : [null];
    const steps = +$('steps').value,
      total = seeds.length * values.length;
    const block = Math.max(1, Math.min(100, Math.floor(200000 / frame.count)));
    $('stop').hidden = false;
    refresh();
    try {
      if (total > 32 || !Number.isInteger(steps) || steps < 1 || steps > 10000)
        throw Error(L('最多 32 组，每组 1–10000 步', 'Up to 32 runs and 1–10000 steps per run'));
      for (const value of values) {
        if (path && (!value.trim() || !Number.isFinite(+value)))
          throw Error(L('请检查参数值', 'Check parameter values'));
        for (const raw of seeds) {
          const seed = seedValue(raw);
          let f = await worker.send({
            op: 'load',
            yaml: project.yaml,
            seed,
            parameter: path ? [path, +value] : null,
          });
          while (f.step < steps) {
            const text = results.length + 1 + ' / ' + total + ' · ' + f.step + ' / ' + steps;
            $('progress').textContent = text;
            window.MolAstriaWidgets?.announce?.(text, {
              politeness: 'polite',
              debounce: 1500,
              key: 'dance-batch',
            });
            f = await worker.send({ op: 'step', steps: Math.min(block, steps - f.step) });
          }
          const s = sample(f),
            row = {
              value: path ? +value : null,
              seed,
              step: s.step,
              temperature: s.temperature,
              pressure: s.pressure,
              energy: s.energy,
              msd: s.msd,
            };
          results.push(row);
          const tr = $('results').insertRow();
          Object.values(row).forEach((x, i) => {
            tr.insertCell().textContent = i < 3 ? String(x ?? '—') : fmt(x);
          });
          $('results').closest('table').hidden = false;
          $('batch-save').disabled = false;
        }
      }
      const done = total + ' / ' + total + ' · ' + (path || L('随机种子', 'Seed'));
      $('progress').textContent = done;
      window.MolAstriaWidgets?.announce?.(done, { politeness: 'polite', key: 'dance-batch' });
    } catch (e) {
      $('progress').textContent = e.message;
      window.MolAstriaWidgets?.announce?.(e.message, { politeness: 'polite', key: 'dance-batch' });
    } finally {
      const stopFocused = document.activeElement === $('stop');
      worker.stop();
      batch = null;
      $('stop').hidden = true;
      refresh();
      if (stopFocused) $('compare').focus();
    }
  };
  $('stop').onclick = () => batch?.stop(L('已停止', 'Stopped'));
  $('batch-save').onclick = () => csv('dance-batch.csv', results);

  const aspirin = window.DanceAspirin;
  const activeConformer = () => aspirin.conformers[+$('conformer').value];
  function showMolecule() {
    const c = activeConformer();
    molecule.show(DancePlot.conformer(c.molblock), true);
    $('energy-zao').textContent =
      'E = ' + fmt(c.energy) + ' · ΔE = ' + fmt(c.relative_energy) + ' ' + aspirin.energy_unit;
  }
  aspirin.conformers.forEach((_, i) => $('conformer').add(new Option(String(i + 1), String(i))));
  $('conformer').onchange = showMolecule;
  $('molecules').ontoggle = () => {
    if ($('molecules').open) showMolecule();
  };
  $('sdf').onclick = () =>
    save('aspirin.sdf', activeConformer().molblock.trimEnd() + '\n$$$$\n', 'chemical/x-mdl-sdfile');
  $('molxyz').onclick = () => save('aspirin.xyz', DancePlot.conformer(activeConformer().molblock).xyz);
  if (window.__CHEM_LOCATION__) {
    $('legacy').href = 'https://molastria.com/particles/';
    $('legacy').target = '_blank';
    $('legacy').rel = 'noopener';
    $('hive-load').hidden = true;
  }
  if (window.__MOLASTRIA_DESKTOP__ && window.__TAURI_INTERNALS__ && !/Linux/.test(navigator.platform)) {
    $('native').hidden = false;
    $('native').onclick = async (e) => {
      const panel = e.target.dataset.panel;
      if (!panel) return;
      pause();
      const msg = $('native-msg');
      msg.textContent = '';
      try {
        const opened = await window.__TAURI_INTERNALS__.invoke('open_dance', {
          panel,
          english: en(),
          yaml: ['zao', 'deepmd'].includes(panel) ? '' : current.yaml,
        });
        if (opened) msg.textContent = L('已启动原生窗口', 'Native app started');
      } catch (e) {
        msg.textContent = String(e) === 'busy' ? L('已有窗口在运行', 'Already running') : String(e);
      }
    };
  }
  localize();
  const neural = $('dance-dp');
  neural.ontoggle = () => {
    if (!neural.open) return;
    if (playing) pause();
    if (!$('dp-chair').firstChild) window.MolAstriaDP($('dp-chair'), L);
  };
  if (location.hash === '#dance-dp') neural.open = true;
  operate(async () => {
    const catalog = await runtime.send({ op: 'catalog' });
    if (catalog.version !== '0.14.0' || catalog.presets.length !== 27)
      throw Error('Particle/Dance version mismatch');
    presets = catalog.presets;
    const key = new URLSearchParams(location.search).get('preset') || '21';
    const first =
      presets.find((p) => p.id === key || p.id.slice(0, 2) === key) ||
      presets.find((p) => p.id === '21_graphene');
    options();
    await load(first);
  });
})();
