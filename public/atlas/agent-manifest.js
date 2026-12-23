// Files are read only after selection. Keep user-provided strings out of the translation pipeline.
(() => {
  'use strict';
  const root = document.getElementById('am-check');
  const M = window.MolAstriaManifest;
  if (!root || !M) return;
  const L = (zh, en) => document.documentElement.lang.startsWith('en') ? en : zh;
  const $ = id => document.getElementById('am-' + id);
  const make = (tag, label, cls) => {
    const el = document.createElement(tag);
    if (label != null) el.textContent = label;
    if (cls) el.className = cls;
    return el;
  };
  const button = (id, text, cls) => {
    const el = make('button', text, cls);
    el.type = 'button';
    el.id = 'am-' + id;
    return el;
  };
  const picker = (id, label, accept) => {
    const wrap = make('label', label, 'am-picker');
    const input = make('input');
    input.type = 'file';
    input.id = 'am-' + id;
    input.accept = accept;
    wrap.htmlFor = input.id;
    wrap.append(input);
    return wrap;
  };
  const message = {
    format: L('请打开由 chemdb-agent 导出的 .manifest.json 文件。最多支持 50,000 条记录。', 'Choose a chemdb-agent .manifest.json file with up to 50,000 records.'),
    size: L('请选择小于或等于 32 MiB 的非空清单。', 'Choose a nonempty manifest up to 32 MiB.'),
    dataSize: L('浏览器支持 128 MiB 以内的非空数据文件。更大的文件请在本地计算 SHA-256。', 'Choose a nonempty data file up to 128 MiB. For larger files, compute SHA-256 locally.'),
    unsupported: L('当前环境不支持本地校验，请在 HTTPS 页面打开。', 'Local verification is unavailable here. Open the HTTPS page.'),
    read: L('读取失败，请重新选择文件。', 'Could not read the file. Select it again.'),
    count: L('清单声明的记录数和实际条数不一致。', 'The declared record count differs from the records found.'),
    hash: L('缺少有效的 SHA-256，无法比对数据文件。', 'The manifest has no valid SHA-256 digest for comparison.'),
    mixed: L('含多个理论级别或标签，训练前请分组。', 'Separate different theory levels or targets before training.'),
    legacy: L('旧版记录含非总能量标签，请核对原始单位并用新版重新导出。', 'Legacy non-total energy labels need a unit review. Re-export with the new agent.'),
    license: L('部分记录未列明许可，分享前请核对。', 'Check unspecified source licenses before sharing.'),
    method: L('部分记录缺少计算方法。', 'Some calculation methods are unknown.'),
    units: L('能量类型、字段与单位不一致。', 'Energy type, field and unit disagree.'),
    unknown: L('部分记录没有可识别的能量类型。', 'Some records have an unrecognized energy type.'),
    duplicate: L('有重复的记录编号，请检查训练集和测试集是否重叠。', 'Repeated record IDs found. Check for overlap between training and test sets.'),
  };

  const demo = () => {
    const records = Array.from({length:8}, (_, i) => {
      const mp = i >= 5;
      return {
        record_id: 'example:' + (i === 7 ? '07' : '0' + (i + 1)), database: mp ? 'Sample B' : 'Sample A',
        level_of_theory: {method: mp ? 'R2SCAN' : 'PBE'},
        theory_key: mp ? 'R2SCAN|-|-|-|-|unknown|vasp|-|formation_per_atom|MP compatibility' : 'PBE|-|-|-|-|unknown|vasp|-|total|-',
        energy_type: mp ? 'formation_per_atom' : 'total', energy_field: mp ? 'formation_energy_per_atom' : 'energy',
        energy_unit: mp ? 'eV/atom' : 'eV', has_forces: !mp, has_stress:i < 3, license:'CC0-1.0',
      };
    });
    return { format:'extxyz', file:'example.extxyz', records, n_records:records.length };
  };

  const actions = make('div', null, 'am-actions');
  actions.append(
    picker('manifest', L('打开清单', 'Open manifest'), '.json,application/json'),
    button('example', L('试用示例', 'Try example')),
    button('clear', L('清除', 'Clear')),
  );
  const status = make('p', '', 'am-status');
  status.id = 'am-status';
  status.setAttribute('role','status');
  status.setAttribute('aria-live','polite');
  const result = make('div', null, 'am-result');
  result.id = 'am-result';
  root.append(actions, status, result);
  let report = null, generation = 0, request = 0, page = 0, selected = [];
  const pageSize = 12;

  function reset() {
    generation++;
    request++;
    report = null;
    selected = [];
    result.replaceChildren();
    result.hidden = true;
    status.textContent = '';
    status.classList.remove('am-error');
    $('clear').disabled = true;
  }
  function failure(error) {
    status.classList.add('am-error');
    status.textContent = Object.hasOwn(message,error.message) ? message[error.message] : message.read;
  }
  const columns = [
    L('记录 / 来源', 'Record / source'),
    L('方法 / 能量字段', 'Method / energy field'),
    L('许可', 'License'),
  ];
  function renderPage() {
    const start = page * pageSize;
    const rows = selected.slice(start, start + pageSize);
    $('prev').hidden = $('next').hidden = selected.length <= pageSize;
    $('prev').disabled = page === 0;
    $('next').disabled = start + rows.length >= selected.length;
    $('count').textContent = rows.length ? (start + 1) + '–' + (start + rows.length) + ' / ' + selected.length : L('无匹配记录', 'No matching records');
    const fragment = document.createDocumentFragment();
    for (const row of rows) {
      const tr = make('tr');
      tr.setAttribute('role', 'row');
      const title = make('th');
      title.scope = 'row';
      title.setAttribute('role', 'rowheader');
      title.dataset.label = columns[0];
      title.append(make('bdi', row.id), make('span', row.source));
      const energy = make('td');
      energy.setAttribute('role', 'cell');
      energy.dataset.label = columns[1];
      energy.append(make('bdi', row.method || '—'), make('span', row.field + (row.unit ? ' · ' + row.unit : '')));
      if (row.flags.length) energy.append(make('small', row.flags.map(f => message[f]).join(' '), 'am-flag'));
      const license = make('td');
      license.setAttribute('role', 'cell');
      license.dataset.label = columns[2];
      license.append(make('bdi', row.license || '—'));
      tr.append(title, energy, license);
      fragment.append(tr);
    }
    $('records-body').replaceChildren(fragment);
  }
  function filter() {
    selected = M.select(report, {group:$('group').value, query:$('find').value, flagged:$('flagged').checked});
    page = 0;
    renderPage();
  }
  function render(parsed, isDemo = false) {
    report = parsed;
    const r = report;
    const summary = make('div',null,'am-summary');
    const info = make('div');
    info.append(make('strong', isDemo ? L('模拟清单 · 仅供演示', 'Synthetic manifest · Example only') : r.file),
      make('span', r.format + (r.version ? ' · chemdb-agent ' + r.version : '')));
    summary.append(info);
    for (const [n, label] of [[r.n,L('记录','Records')],[r.sources,L('来源','Sources')],
      [r.groups.length,L('分组','Groups')],[r.flagged,L('需核对','Flagged')]]) {
      const stat = make('div');
      stat.append(make('strong', n), make('span', label));
      summary.append(stat);
    }
    const coverage = make('div', null, 'am-coverage');
    for (const [n,title] of [[r.forces,L('含力','With forces')],[r.stress,L('含应力','With stress')]]) {
      const label = make('label',title);
      const meter = make('meter');
      meter.max = r.n;
      meter.value = n;
      label.append(meter,make('span',n + ' / ' + r.n));
      coverage.append(label);
    }
    result.append(summary,coverage);
    const warnings = r.warnings.filter(k => !isDemo || k !== 'hash');
    if (warnings.length) {
      const list = make('ul', null, 'am-notes');
      for (const k of warnings) list.append(make('li',message[k]));
      result.append(list);
    }
    if (!isDemo && r.sha256) {
      const verify = make('div',null,'am-verify');
      const check = make('span');
      check.id = 'am-match';
      check.setAttribute('role','status');
      check.textContent = L('选取原始数据，比对 SHA-256。最多 128 MiB。', 'Check the original data against SHA-256. Up to 128 MiB.');
      verify.append(picker('data', L('核对数据文件','Verify data file'), '.extxyz,.xyz,.db'),check);
      const details = make('details');
      details.append(make('summary', L('清单中的 SHA-256', 'Expected SHA-256')), make('code', r.sha256));
      verify.append(details);
      result.append(verify);
      $('data').onchange = async e => {
        const f = e.target.files[0];
        if (!f) return;
        e.target.value = '';
        const req = ++request;
        check.className = '';
        check.textContent = L('正在比对…', 'Checking…');
        try {
          const {matches,actual} = await M.verify(r, f);
          if (req !== request) return;
          check.className = matches ? 'am-ok' : 'am-error';
          check.textContent = f.name + ' · ' + (matches ?
            L('与清单一致。仅说明文件内容匹配。','Matches this manifest. This checks file contents only.') :
            L('与清单不符，请检查是否选错了文件。实际 SHA-256 ', 'Mismatch. Check which file you selected. Actual SHA-256 ') + actual);
        } catch (err) {
          if (req !== request) return;
          check.className = 'am-error';
          check.textContent = Object.hasOwn(message,err.message) ? message[err.message] : message.read;
        }
      };
    }

    const controls = make('div',null,'am-controls');
    const groupLabel = make('label',L('理论级别与目标','Theory and target'));
    const group = make('select');
    group.id = 'am-group';
    group.append(new Option(L('全部分组', 'All groups'),''));
    for (const g of r.groups.slice(0,500)) {
      group.append(new Option((g.index + 1) + ' · ' + (g.method || '—') + ' · ' + g.field + ' (' + g.n + ')',String(g.index)));
    }
    groupLabel.append(group);
    const searchLabel = make('label',L('检索清单','Search records'));
    const find = make('input');
    find.type = 'search';
    find.id = 'am-find';
    find.placeholder = L('编号、来源、方法或许可','ID, source, method or license');
    searchLabel.append(find);
    const flags = make('label',L('只看需核对的记录', 'Flagged records only'));
    const box = make('input');
    box.type = 'checkbox';
    box.id = 'am-flagged';
    flags.prepend(box);
    controls.append(groupLabel,searchLabel,flags);
    const key = make('code');
    key.id = 'am-theory';
    key.hidden = true;
    const table = make('table', null, 'am-records');
    table.id = 'am-records';
    table.setAttribute('role', 'table');
    const caption = make('caption', L('数据记录', 'Data records'), 'sr-only');
    const thead = make('thead');
    thead.setAttribute('role', 'rowgroup');
    const headRow = make('tr');
    headRow.setAttribute('role', 'row');
    for (const title of columns) {
      const th = make('th', title);
      th.scope = 'col';
      th.setAttribute('role', 'columnheader');
      headRow.append(th);
    }
    thead.append(headRow);
    const tbody = make('tbody');
    tbody.id = 'am-records-body';
    tbody.setAttribute('role', 'rowgroup');
    table.append(caption, thead, tbody);
    const nav = make('div',null,'am-pages');
    const count = make('span');
    count.setAttribute('role','status');
    count.id = 'am-count';
    nav.append(button('prev',L('上一页','Previous')),count,button('next',L('下一页','Next')));
    result.append(controls, key, table, nav);
    if (r.groups.length > 500) controls.after(make('p',L('下拉框显示前 500 组，搜索涵盖全部记录。','The menu lists the first 500 groups. Search covers all records.')));
    group.onchange = () => {
      key.hidden = !group.value;
      key.textContent = group.value ? r.groups[Number(group.value)].key : '';
      filter();
    };
    box.onchange = find.oninput = filter;
    function turn(delta) {
      page += delta;
      renderPage();
      $('records').scrollIntoView({block:'start'});
      $('records').focus({preventScroll:true});
    }
    table.tabIndex = -1;
    $('prev').onclick = () => turn(-1);
    $('next').onclick = () => turn(1);
    filter();
    result.hidden = false;
    $('clear').disabled = false;
    status.textContent = warnings.length ? L('请查看下方核对提示。','Review the notes below.') : L('已读取清单。','Manifest loaded.');
  }

  $('manifest').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    e.target.value = '';
    reset();
    $('clear').disabled = false;
    const run = generation;
    status.textContent = L('正在读取…','Reading…');
    try {
      if (!f.size || f.size > M.LIMITS.manifest) throw new Error('size');
      const text = await f.text();
      if (generation !== run) return;
      let raw;
      try { raw = JSON.parse(text); } catch { throw new Error('format'); }
      render(M.inspect(raw));
    } catch (err) { if (generation === run) failure(err); }
  };
  $('example').onclick = () => { reset(); render(M.inspect(demo()),true); };
  $('clear').onclick = () => { reset(); status.textContent = L('已清除当前清单。', 'Manifest cleared.'); $('manifest').focus(); };
  reset();
})();
