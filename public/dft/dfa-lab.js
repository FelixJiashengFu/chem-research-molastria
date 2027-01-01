'use strict';
// Chapter 10. All controls and state belong to this single reader mount.
// Built-in labels and checked-in numbers only. Escape source text before insertion.
window.MOLASTRIA_DFA_LAB = (host, { L, esc }) => {
  const data = window.MOLASTRIA_DFA_DATA;
  const M = window.MOLASTRIA_DFA_MODEL(data);
  const ids = ['ID', 'OOD'];
  const rules = [L('固定排序', 'Fixed ranking'), L('仅用金属', 'Metal only'), L('金属 + 能隙', 'Metal + gap'),
    L('作者神经网络', 'Authors’ NN'), L('逐例最优', 'Oracle')];
  const terms = [L('同一份名单', 'Global list'), L('按元素分组', 'By element'), L('预先算 B3LYP', 'B3LYP pilot'),
    L('原始输出', 'Saved results'), L('事后下限', 'Hindsight')];
  const fields = { mae: 'MAE', median: L('中位数', 'Median'), p90: 'P90' };
  const metricNames = { mae: L('平均绝对误差', 'Mean absolute error'), median: L('绝对误差中位数', 'Median absolute error'),
    p90: L('绝对误差第 90 百分位', '90th percentile of absolute error') };
  const unit = 'kcal/mol';
  const source = 'https://github.com/hjkgrp/dfa_recommender/tree/' + data.rev + '/dfa_recommender';
  const name = (i) => M.names[i].name;
  const num = (x, n = 2) => Number.isFinite(x) ? x.toFixed(n).replace(/^-/, '−') : '—';
  const sign = (n) => (n > 0 ? '+' : '') + num(n);
  const percent = (i) => M.names[i].hf == null ? 'RS' : M.names[i].hf + '%';
  const tag = (r) => r.ox ? r.m + (r.ox === 2 ? '(II)' : '(III)') : r.m + ' · ' + esc(r.tag);
  const rowId = (r) => (r.ox ? 'VSS' : 'CSD') + ' #' + String(r.id).padStart(3, '0');
  const values = (a) => a.map((x) => [x, x]);
  const ext = (url, title) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${title} <i class="ico-ext" aria-hidden="true"></i></a>`;
  const action = (key, title, extra = '') => `<button type="button" class="button ${extra}" data-do="${key}">${title}</button>`;
  const meta = (text) => `<p class="dfa-meta">${text}</p>`;
  const lab = (text) => `<span class="dfa-label">${text}</span>`;
  const reset = () => ({
    tab: 'rules', pool: 48, metal: 'all', complete: false, metric: 'mae', rule: 2, baseline: 1, band: 0,
    sort: 0, f: data.dfas.indexOf('m06-l_hfx_30'), page: 0,
    domain: 0, id: 227, pick: 5, revealed: false, yaw: .68, pitch: .55,
  });
  let s = reset();
  function select(key, label, opts, show = true) {
    const items = opts.map(([v, t]) => `<option value="${v}"${s[key] === v ? ' selected' : ''}>${t}</option>`);
    return `<label class="dfa-sel">${show ? lab(label) : ''}<select data-field="${key}" aria-label="${label}">${items.join('')}</select></label>`;
  }
  function group(key, label, options, show = true) {
    return `<div class="dfa-group" role="group" aria-label="${label}">${show ? lab(label) : ''}
      ${options.map(([v, t]) => `<button type="button" data-set="${key}" data-value="${v}" aria-pressed="${v === s[key]}">${t}</button>`).join('')}</div>`;
  }
  const legend = (sets) => `<div class="dfa-legend">${sets.map((a, i) => `<span><i class="dfa-dot dfa-${i}"></i>
    <b>${ids[i]}</b> · ${i ? 'CSD-76' : 'VSS-452'} · n = ${a.length}</span>`).join('')}</div>`;
  const tabs = [['rules', L('规则比较', 'Rules')], ['dfas', L('候选泛函', 'DFAs')], ['case', L('单例挑战', 'Try a case')]];
  function filters() {
    const pool = group('pool', L('候选池', 'Pool'), [[48, L('全部 48', 'All 48')], [23, L('基础 23', 'Base 23')]]);
    const metal = group('metal', L('金属', 'Metal'), [['all', L('全部', 'All')], ...values(['Cr', 'Mn', 'Fe', 'Co'])]);
    return `<div class="dfa-nav">${group('tab', L('实验视图', 'Lab view'), tabs, false)}${action('reset', L('重置', 'Reset'))}</div>
      <div class="dfa-toolbar">${pool}${metal}
        <label class="dfa-check"><input type="checkbox" data-field="complete" ${s.complete ? 'checked' : ''}>${L('只看池内结果齐全的样本', 'Complete cases only')}</label>
      </div>`;
  }
  function bars(summary) {
    const dataRows = rules.map((_, j) => summary.map((a) => a[j]?.[s.metric]));
    const max = Math.max(...dataRows.flat().filter(Number.isFinite));
    const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 15, 20].find((x) => 4 * x >= max);
    const ticks = [0, 1, 2, 3, 4];
    return `<div class="dfa-bars">${dataRows.map((pair, j) => {
      if (!summary[0][j]) return '';
      const label = rules[j] + ' · ' + pair.map((n, d) => ids[d] + ' ' + num(n)).join(' · ');
      return `<button type="button" data-set="rule" data-value="${j}" aria-label="${label}" aria-pressed="${j === s.rule}">
        <span>${rules[j]}<small>${terms[j]}</small></span>
        <span class="dfa-track">${pair.map((v, d) => `<span class="dfa-bar dfa-${d}" style="width:${100 * v / (step * 4)}%"><b>${num(v)}</b></span>`).join('')}</span></button>`;
    }).join('')}
      <div class="dfa-axis" aria-hidden="true">${ticks.map((t) => `<span>${step * t}</span>`).join('')}</div>
    </div>`;
  }
  function histogram(stats) {
    const bins = ['0–2', '2–4', '4–6', '6–8', '8–10', '≥10'];
    const counts = stats.map((g) => bins.map((_, b) => g.v.filter((x) => Math.min(5, Math.floor(x / 2)) === b).length));
    const shares = counts.map((a, d) => a.map((n) => n / stats[d].n));
    const peak = Math.ceil(Math.max(...shares.flat()) * 10) / 10;
    const title = L('绝对误差分布', 'Absolute errors');
    const hint = (b) => shares.map((a, i) => ids[i] + ' ' + counts[i][b] + '/' + stats[i].n +
      ' (' + num(a[b] * 100, 1) + '%)').join(' · ');
    const readout = hint(s.band).split(' · ').map((x) => `<span>${x}</span>`).join(' · ');
    return `<figure class="dfa-hist"><figcaption>${title} · ${unit} <small>${L('点选区间', 'Select a bin')}</small></figcaption>
      <div class="dfa-freq" role="group" aria-label="${title}"><span>${num(peak * 100, 0)}%</span>${bins.map((t, b) =>
        `<button type="button" data-band="${b}" data-counts="${hint(b)}" aria-label="${t} · ${hint(b)}" aria-pressed="${s.band === b}">${shares.map((a, i) =>
          `<i class="dfa-${i}" style="height:${100 * a[b] / peak}%"></i>`).join('')}<small>${t}</small></button>`).join('')}</div>
        <output class="dfa-counts">${readout}</output></figure>`;
  }
  function detailsForRule(stats) {
    const descriptions = [
      L('按训练集平均误差排序，所有配合物都先选 DSD-BLYP-D3BJ。', 'Rank by training MAE. DSD-BLYP-D3BJ comes first for every complex.'),
      L('同种金属共用一个排序。无需预先计算能隙。', 'One ranking for each metal. No preliminary gap calculation.'),
      L('先用 B3LYP 算高、低自旋两态，再按金属和 10 kcal/mol 宽的能隙区间分组。', 'Run two B3LYP spin states first. Group by metal and 10 kcal/mol bins of the signed gap.'),
      L('作者用两态密度差预测各泛函的误差。这里只统计公开 notebook 保存的结果，未重训网络。', 'The authors predicted errors from differences in spin-state densities. These are saved notebook results, without retraining.'),
      L('看到参考值后，每一例都取误差最小的可用泛函。实际预测时无法知道这个答案。', 'The smallest available error in each case, chosen after seeing the reference. Unavailable at prediction time.'),
    ];
    const v = stats.map((a) => a[s.rule]);
    return `<section class="dfa-inspect"><h5>${rules[s.rule]}</h5><p>${descriptions[s.rule]}</p>
      <div class="dfa-pair">${v.map((a, i) => `<div><b><i class="dfa-dot dfa-${i}"></i> ${ids[i]} · ${fields[s.metric]}</b>
        <strong>${num(a[s.metric])}</strong><small>${L('误差小于 3', 'Error below 3')} · ${a.below}/${a.n}</small></div>`).join('')}</div>
      ${histogram(v)}
      ${s.rule < 3 ? `<div class="dfa-extremes">${lab(L('查看最大误差', 'Inspect largest error'))}
        ${v.map((a, d) => action('worst' + d, ids[d] + ' ' + num(Math.max(...a.v)))).join('')}</div>` : ''}
      ${s.rule < 3 ? meta(L('首选缺失、按排名顺延', 'Missing first choice, used next available') + ' · ' + v.map((a, d) => ids[d] + ' ' + a.fallback + '/' + a.n).join(' · ')) : ''}
      ${s.rule === 2 ? meta(L('训练集未见该组，改用全局排序', 'Unseen bin, used global ranking') + ' · ' + v.map((a, d) => ids[d] + ' ' + a.unseen).join(' · ')) : ''}
    </section>`;
  }
  function paired(summary) {
    if (s.rule > 2) return '';
    const j = s.rule;
    if (s.baseline === j) s.baseline = j === 1 ? 0 : 1;
    const across = s.baseline === -1;
    const opts = [0, 1, 2].filter((i) => i !== j).map((i) => [i, rules[i]]);
    opts.push([-1, L('同一规则换候选池', 'Same rule, different pool')]);
    const pairs = across ? M.poolEffect(s, j) : summary.map((a) => M.paired(a[j], a[s.baseline]));
    const contrast = across ? rules[j] + ' · 48 − 23' : rules[j] + ' − ' + rules[s.baseline];
    const heading = L('同一批样本上的 MAE 差值', 'Paired MAE difference');
    return `<section class="dfa-insight"><div class="dfa-line"><h5>${heading} · ${contrast} <small>(${unit})</small></h5>
      ${select('baseline', L('对照', 'Compare with'), opts)}</div>
      <div class="dfa-changes">${pairs.map((p, d) => `<div><b>${ids[d]} &nbsp; ${sign(p.delta)}</b><span>n = ${p.n}</span>
        <span>${p.lo == null ? L('少于 20 例，不展示区间', 'Under 20 cases, interval omitted') : '95% CI [' + num(p.lo) + ', ' + num(p.hi) + ']'}</span>
        <span>${L(`误差更小 ${p.wins} · 持平 ${p.ties} · 更大 ${p.n - p.wins - p.ties}`, `Lower ${p.wins} · tied ${p.ties} · higher ${p.n - p.wins - p.ties}`)}</span></div>`).join('')}</div>
      ${meta((across ? L('负值表示加入 25 项自定义泛函后误差更小。', 'Negative values favour including the 25 custom DFAs. ') : L('负值表示前一规则的平均误差较小。', 'Negative values favour the first rule. ')) +
        (across && s.complete ? L('这里两边都只取 48 项结果齐全的样本。', 'Both sides use cases complete for all 48 DFAs. ') : '') +
        L('区间跨过 0 时，现有样本不能确定差异方向。', 'An interval spanning zero leaves the direction uncertain.'))}</section>`;
  }
  function comparison(sets) {
    const summary = M.compare(s);
    if (!summary[0][s.rule]) s.rule = 2;
    const jump = s.pool === 48 ? L('去掉 25 项自定义泛函', 'Remove 25 custom DFAs') : L('恢复全部 48 项', 'Restore all 48 DFAs');
    return `<div class="dfa-split">
      <section><div class="dfa-line"><h5>${metricNames[s.metric]} <small>(${unit})</small></h5>
        ${select('metric', L('误差指标', 'Error metric'), Object.entries(fields), false)}</div>
        ${legend(sets)}${bars(summary)}
        ${meta(L('越小越好。点选任一行查看误差分布。', 'Lower is better. Select a row for the error distribution.'))}
        ${summary[0][3] ? '' : meta(L('网络只提供 48 项池、全部测试样本的整体分布。', 'Saved NN results cover only the full 48-DFA pool and unfiltered test sets.'))}
      </section>${detailsForRule(summary)}</div>
      ${paired(summary)}
      <div class="dfa-prompt"><span>${L('只按金属选，在 OOD 上一定比固定排序准吗？试着改变候选池。', 'Does selecting by metal always beat the fixed ranking on OOD? Change the pool.')}</span>${action('swap', jump)}</div>`;
  }

  // A single-DFA comparison never silently substitutes a different method.
  const pageSize = 7;
  const dfaOptions = () => M.names.slice(0, s.pool).map((f) => [f.i, f.name]);
  function orderedDfas(all) {
    return all.slice().sort((a, b) => s.sort === 2 ? a.name.localeCompare(b.name, 'en')
      : (a.stats[s.sort].mae ?? Infinity) - (b.stats[s.sort].mae ?? Infinity));
  }
  const plotStart = 34, plotStep = 52;
  function familyPlot(all, parent) {
    const family = all.filter((f) => f.family === parent);
    if (family.length < 2) return '';
    const top = Math.ceil(Math.max(...family.flatMap((f) => f.stats.map((a) => a.mae || 0))) / 4) * 4 || 4;
    const x = (f) => plotStart + f.hf * plotStep / 10, y = (v) => 132 - 120 * v / top;
    const labels = [0, 1, 2, 3, 4].map((k) => {
      const v = k * top / 4;
      return `<path d="M30 ${y(v)}H302" stroke="var(--line)"/><text x="23" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
    });
    const lines = ids.map((id, d) => {
      let connect = false;
      const points = [], path = [];
      family.forEach((f) => {
        const value = f.stats[d].mae;
        if (value == null) { connect = false; return; }
        path.push((connect ? 'L' : 'M') + x(f) + ' ' + y(value)); connect = true;
        points.push(`<circle cx="${x(f)}" cy="${y(value)}" r="${s.f === f.i ? 5.5 : 3.8}" stroke="var(--surface)" stroke-width="1.2">
          <title>${id} · ${f.name} · ${num(value)}</title></circle>`);
      });
      return `<g fill="var(--dfa-${d})"><path d="${path.join(' ')}" fill="none" stroke="var(--dfa-${d})" stroke-width="2" ${d ? 'stroke-dasharray="5 3"' : ''}/>${points.join('')}</g>`;
    });
    const title = L('精确交换比例与 MAE', 'Exact exchange and MAE');
    return `<figure class="dfa-curve"><figcaption>${name(parent)} · ${title} <small>(${unit})</small></figcaption>
      <svg viewBox="0 0 320 158" role="img" aria-label="${title} · ${family.map((f) => percent(f.i) + ' ID ' + num(f.stats[0].mae) + ' OOD ' + num(f.stats[1].mae)).join(', ')}">
        ${labels.join('')}<path d="M${x(all[s.f])} 8V133" stroke="var(--muted)" stroke-dasharray="2 4"/>
        ${lines.join('')}${family.map((f) => `<text x="${x(f)}" y="151" text-anchor="middle">${percent(f.i)}</text>`).join('')}
      </svg></figure>
      ${group('f', L('精确交换比例', 'Exact exchange fraction'), family.map((f) => [f.i, percent(f.i)]), false)}`;
  }
  function candidates(sets) {
    const all = M.individual(s), sorted = orderedDfas(all), f = all[s.f], size = Math.ceil(s.pool / pageSize);
    const page = sorted.slice(s.page * pageSize, (s.page + 1) * pageSize);
    const max = Math.max(...all.flatMap((a) => a.stats.map((v) => v.mae || 0)));
    const which = f.i >= 23 ? L('自定义杂化', 'Custom hybrid') : f.i >= 18 ? L('双杂化', 'Double hybrid')
      : f.hf == null ? L('范围分离杂化', 'Range-separated hybrid') : f.hf > 0 ? L('杂化', 'Hybrid') : L('半局域', 'Semilocal');
    const prompt = f.family === 5
      ? L('M06-L 的精确交换比例为 0%。M06-L:30% 是自定义杂化泛函，不能用标准 M06-L 代替。', 'M06-L has 0% exact exchange. The custom M06-L:30% hybrid cannot be replaced with standard M06-L.')
      : L('点选一个泛函，再到单例中检验它。平均误差小的泛函也会在某些结构上失手。', 'Try a DFA on a single case. Even a low average error can hide large individual errors.');
    return `<div class="dfa-split">
      <section>
        <div class="dfa-line"><h5>${L('单一泛函', 'Individual DFAs')} <small>MAE · ${unit}</small></h5>
          ${select('sort', L('排序', 'Sort'), [[0, L('按 ID 排序', 'Sort by ID')], [1, L('按 OOD 排序', 'Sort by OOD')], [2, L('按名称', 'By name')]], false)}</div>
        ${legend(sets)}
        <div class="dfa-list"><div><span>${L('泛函', 'DFA')}</span><span>ID</span><span>OOD</span><span>HF</span></div>
        ${page.map((a) => `<button type="button" data-set="f" data-value="${a.i}" aria-pressed="${s.f === a.i}"><b>${a.name}</b>
          ${a.stats.map((v, i) => `<span class="dfa-mini dfa-${i}" style="--w:${(v.mae || 0) * 100 / max}%">${num(v.mae)}${v.n < sets[i].length ? '*' : ''}</span>`).join('')}
          <span>${percent(a.i)}</span></button>`).join('')}</div>
        <div class="dfa-line dfa-pages">${action('prev', L('上一页', 'Previous'))}<span>${s.page + 1} / ${size}</span>${action('next', L('下一页', 'Next'))}</div>
        ${meta(L('* 只取有结果的样本，不顺延。HF 为精确交换比例，RS 表示范围分离。', '* Missing values excluded without fallback. HF denotes exact exchange and RS denotes range separation.'))}
      </section>
      <section class="dfa-inspect">
        ${select('f', L('定位泛函', 'Find DFA'), dfaOptions())}
        ${meta(which + ' · ' + (f.hf == null ? 'RS' : percent(s.f) + ' HF'))}
        <div class="dfa-pair">${f.stats.map((v, d) => `<div><b><i class="dfa-dot dfa-${d}"></i> ${ids[d]} · MAE</b><strong>${num(v.mae)}</strong>
          <small>${L('有效', 'Valid')} ${v.n}/${sets[d].length}</small></div>`).join('')}</div>
        ${familyPlot(all, f.family)}<p>${prompt}</p>
        ${action('try', L('用它做单例挑战', 'Try this DFA'), 'primary')}
      </section></div>
      <div class="dfa-prompt"><span>${L('哪一档精确交换在 ID 上误差最小？在 OOD 上呢？', 'Which fraction minimises ID error? What about OOD?')}</span>
        ${action('exchange', L('比较 M06-L 的六档比例', 'Compare six M06-L variants'))}</div>`;
  }

  // One real, optimised VSS structure. Never display this geometry on another sample.
  function molecule() {
    const { cos, sin, hypot, atan2 } = Math;
    const pts = data.xyz.map(([a, b, c], i) => {
      const x = a * cos(s.yaw) + c * sin(s.yaw), p = -a * sin(s.yaw) + c * cos(s.yaw);
      const y = b * cos(s.pitch) - p * sin(s.pitch), z = b * sin(s.pitch) + p * cos(s.pitch);
      const scale = 22 * (1 + z / 44);
      return { x: 111 + (x * .99 + y * .14) * scale, y: 105 + (y * .99 - x * .14) * scale, z,
        r: (i === 0 ? 18 : i % 2 ? 9 : 12) * (1 + z / 40), t: i === 0 ? 'Fe' : i % 2 ? 'C' : 'S' };
    });
    const paint = { Fe: ['#fee2c2', '#c4603c', '#6f251b'], C: ['#c7d4d1', '#4d615c', '#122724'], S: ['#fff6ce', '#ebbb51', '#985d14'] };
    const defs = Object.entries(paint).map(([el, cl]) => `<radialGradient id="dfa-${el}" cx=".32" cy=".23" r=".8">
      ${cl.map((color, i) => `<stop offset="${i * .5}" stop-color="${color}"/>`).join('')}</radialGradient>`);
    const layers = [];
    pts.forEach((p, i) => {
      layers.push({ z: p.z, html: `<circle cx="${p.x}" cy="${p.y}" r="${p.r}" fill="url(#dfa-${p.t})" stroke="var(--surface)" stroke-width=".5"/>` });
      if (i === 0) return;
      const q = pts[i % 2 ? 0 : i - 1], dx = p.x - q.x, dy = p.y - q.y, len = hypot(dx, dy);
      const from = Math.min(len * .4, q.r * .81), to = len - Math.min(len * .4, p.r * .8);
      layers.push({ z: (q.z + p.z) / 2, html: `<rect x="${from}" y="-3" width="${to - from}" height="6" rx="2"
        fill="url(#dfa-bond)" transform="translate(${q.x} ${q.y}) rotate(${atan2(dy, dx) * 180 / Math.PI})"/>` });
    });
    return `<defs>${defs.join('')}<linearGradient id="dfa-bond" x2="0" y2="1"><stop stop-color="#415c56"/>
      <stop offset=".4" stop-color="#c8d5cd"/><stop offset="1" stop-color="#5c6f66"/></linearGradient></defs>
      <circle cx="111" cy="105" r="92" fill="none" stroke="var(--line-strong)" stroke-dasharray="2 5"/>
      ${layers.sort((a, b) => a.z - b.z).map((a) => a.html).join('')}`;
  }
  function rotate(svg) {
    let start = null;
    svg.addEventListener('pointerdown', (e) => {
      start = [e.clientX, e.clientY, s.yaw, s.pitch];
      svg.setPointerCapture(e.pointerId);
    });
    svg.addEventListener('pointermove', (e) => {
      if (!start) return;
      s.yaw = start[2] + (e.clientX - start[0]) / 65;
      s.pitch = start[3] - (e.clientY - start[1]) / 65;
      svg.innerHTML = molecule();
    });
    svg.addEventListener('lostpointercapture', () => { start = null; });
    svg.addEventListener('keydown', (e) => {
      const i = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(e.key);
      if (i < 0) return;
      e.preventDefault();
      if (i < 2) s.yaw += i ? .16 : -.16;
      else s.pitch += i === 2 ? .16 : -.16;
      svg.innerHTML = molecule();
    });
  }

  function singleCase(sets) {
    const rows = sets[s.domain], r = rows.find((a) => a.id === s.id);
    const best = M.ordered(r, s.pool), picks = [0, 1, 2].map((j) => M.choose(r, j, s.pool));
    const isFe = !s.domain && r.id === 227, level = M.bin(r) * 10;
    const caseMenu = rows.map((row) => [row.id, rowId(row) + ' · ' + tag(row)]);
    const menu = dfaOptions().map(([f, t]) => [f, t + (r.gaps[f] == null ? L('（缺失）', ' (missing)') : '')]);
    if (s.pick < 0) menu.unshift([-1, L('请选择', 'Choose a DFA')]);
    function method(j, i, detail) {
      return `<button type="button" data-set="pick" data-method="${j}" data-value="${i}" aria-pressed="${i === s.pick}">
        <span>${rules[j]}<small>${detail}</small></span><b>${name(i)}</b><span>${s.revealed ? num(M.error(r, i)) : '···'}</span></button>`;
    }
    return `<div class="dfa-cases">
      ${group('domain', L('测试集', 'Test set'), ids.map((id, d) => [d, id + ' · ' + sets[d].length]), false)}
      ${select('id', L('测试样本', 'Test case'), caseMenu, false)}
      ${action('another', L('下一例', 'Next case'))}</div>
      <div class="dfa-split">
      <section>
        <div class="dfa-case-info">
          <div><h5>${isFe ? '[Fe(CS)₆]²⁺' : tag(r)}</h5>
          ${meta((s.domain ? 'CSD-76' : 'VSS-452') + ' · ' + L('CSV 行号 ', 'CSV row ') + r.id)}
          ${!isFe && !s.domain ? meta(L('配体代号 ', 'Ligand codes ') + esc(r.tag)) : ''}
          <p>B3LYP ΔE<sub>H−L</sub> <strong>${sign(r.gaps[10])}</strong> ${unit}</p>
          ${meta(isFe ? L('拖动或按方向键旋转优化构型。', 'Drag or use the arrow keys to rotate.') : L('两种自旋态的几何构型相同。', 'Both spin states use the same geometry.'))}</div>
          ${isFe ? `<svg class="dfa-molecule" role="img" tabindex="0" viewBox="0 0 222 210"
            aria-label="${L('六个 CS 配体围绕 Fe，方向键旋转', 'Six CS ligands around Fe. Arrow keys rotate.')}">${molecule()}</svg>` : ''}
        </div>
        <div class="dfa-case-rows">
          <div><span>${L('规则', 'Rule')}</span><span>${L('所选泛函', 'Selected DFA')}</span><span>${L('绝对误差', 'Abs. error')}</span></div>
          ${picks.map((q, j) => method(j, q.i, q.skipped ? L('首选缺失 ', 'Missing first choice ') + name(q.first) + L('，顺延 ', ', skipped ') + q.skipped
            : q.unseen ? L('未见组，用全局排序', 'Unseen, using global list') : L('训练组 n = ', 'Group n = ') + q.train.n)).join('')}
          ${s.revealed ? method(4, best[0], L('事后对照', 'Hindsight')) : ''}
        </div>
        ${picks[2].unseen || picks[2].train.n < 5 ? `<p class="dfa-caution">${picks[2].unseen
          ? L('训练集中没有这个能隙组，第三条规则退回全局排序。', 'No training cases in this gap bin. The third rule falls back to the global list.')
          : L('这个能隙组的训练样本不足 5 例，不能据此判断新分子。', 'Fewer than five training cases in this gap bin. Use caution about transfer to new complexes.')}</p>` : ''}
        ${meta(L('点选上面一行，或在「你的选择」中自行挑选。', 'Select a row or pick your own DFA under “Your choice”.'))}
        <details data-preserve="ranking"><summary>${L('为什么选它？查看训练排名', 'Why this choice? Training ranks')}</summary>
          ${picks.map((q, j) => `<p><b>${rules[j]}</b> · ${j === 2 ? `[${level}, ${level + 10}) kcal/mol · ` : ''}
            ${q.unseen ? L('未见组，使用全局排序', 'Unseen group, using global ranking') : 'n = ' + q.train.n}<br>
            ${q.order.slice(0, 3).map((i) => `${name(i)} (${num(q.train.score[i])}, n=${q.train.support[i]})`).join(' · ')}</p>`).join('')}
          ${meta(L('括号内为训练得分（kcal/mol）和该泛函的有效训练样本数。分数越低越优，样本少时更依赖全局均值。', 'Parentheses show the training score (kcal/mol) and support for each DFA. Lower is better. Small groups rely more on the global mean.'))}
        </details>
      </section>
      <section class="dfa-inspect">
        <h5>${L('你的选择', 'Your choice')}</h5>
        <p>${s.revealed ? L('切换泛函，观察哪种自旋态的能量较低。', 'Change the DFA and check which spin state lies lower.')
          : L('你能让绝对误差小于 3 kcal/mol 吗？', 'Can you get the absolute error below 3 kcal/mol?')}</p>
        ${select('pick', L('手选泛函', 'Pick a DFA'), menu, false)}
        ${meta((s.pick < 0 ? '' : 'HF · ' + percent(s.pick) + '　') + best.length + '/' + s.pool + L(' 项有结果', ' available'))}
        ${s.pick === -1 ? '' : action('reveal', s.revealed ? L('隐藏答案', 'Hide answer') : L('揭晓答案', 'Reveal answer'), 'primary')}
        ${s.revealed ? answer(r, best, isFe) : `<div class="dfa-hint">ΔE = E<sub>HS</sub> − E<sub>LS</sub>
          <p>${L('先看正负号。负值表示高自旋态能量较低。再看与参考值的距离。', 'Start with the sign. A negative gap favours high spin. Then compare the gap with the reference.')}</p></div>`}
      </section></div>
      <div class="dfa-prompt"><span>${L('想看精确交换改变自旋态排序的例子？试试标准 M06-L 和自定义的 30% 版本。', 'Can exact exchange reverse the spin ordering? Try M06-L and its 30% hybrid.')}</span>
        ${action('fe', L('铁配合物示例', 'Fe example'))}</div>`;
  }
  function answer(r, best, isFe) {
    const i = s.pick, gap = r.gaps[i], err = M.error(r, i);
    const line = (title, value) => `<div><span>${title}</span><b>${value}</b></div>`;
    const spin = (v) => v < 0 ? L('高自旋态能量更低', 'favours high spin')
      : v > 0 ? L('低自旋态能量更低', 'favours low spin') : L('两态等能', 'gives equal energies');
    const rank = best.indexOf(i) + 1;
    return `<div class="dfa-answer">
      ${line('DLPNO-CCSD(T)', sign(r.ref))}${line(name(i), gap == null ? '—' : sign(gap))}
      ${err == null ? `<p>${L('该项无公开结果，无法评分。请另选一个泛函。', 'No published result. This choice is unscored. Try another DFA.')}</p>` :
        `${line(L('绝对误差', 'Absolute error'), `<strong>${num(err)}</strong>`)}
          ${meta(L('单位 ', 'Units ') + unit + ' · ' + L('排名 ', 'Rank ') + rank + ' / ' + best.length)}
          <p>${err < 3 ? L('达到目标。', 'Target met. ') : L('未达到目标。', 'Target missed. ')}
          ${Math.sign(gap) === Math.sign(r.ref)
            ? L(`所选泛函和参考计算都显示${spin(gap)}。`, `The DFA ${spin(gap)}, in agreement with the reference.`)
            : L(`所选泛函预测${spin(gap)}，参考计算显示${spin(r.ref)}。`, `The DFA ${spin(gap)}. The reference ${spin(r.ref)}.`)}</p>`}
      ${isFe && s.pool === 48 ? `<p>${L('本例的绝对误差', 'Absolute errors for this case')} · M06-L ${num(M.error(r, 5))} / M06-L:30% ${num(M.error(r, data.dfas.indexOf('m06-l_hfx_30')))} ${unit}</p>` : ''}
      <details data-preserve="errors"><summary>${L('逐项查看绝对误差', 'All absolute errors')} (${best.length})</summary>
        <ol>${best.map((f) => `<li>${name(f)} <b>${num(M.error(r, f))}</b></li>`).join('')}</ol></details>
      </div>`;
  }

  function notes() {
    return `<details class="dfa-notes" data-preserve="methods"><summary>${L('数据、误差与复现方法', 'Data, errors and reproducibility')}</summary>
      <p>${L('只比较单核近八面体 Cr、Mn、Fe、Co（+2 或 +3）配合物的垂直自旋分裂。单点基组 def2-TZVP，DLPNO-CCSD(T) 采用 T0 近似。参考值来自计算，仍有方法误差。此结果不适用于其他性质或 MOF 吸附。', 'Only vertical spin gaps of near-octahedral, mononuclear Cr, Mn, Fe and Co complexes (+2 or +3) are studied. Single points use def2-TZVP. The DLPNO-CCSD(T) reference uses T0 and has its own method error. These results do not transfer to other properties or MOF adsorption.')}</p>
      <p>${L('VSS-452 的 300 例训练数据用随机种子 452 划为 240 例拟合与 60 例验证，确定参数后用 300 例重新拟合。ID 为保留的 152 例。OOD 为晶体结构来源的 CSD-76，其中 Fe 有 40 例，Cr 仅 4 例。行号从 0 开始。', 'With seed 452, 300 VSS-452 training rows were split into 240 fitting and 60 validation cases. Rankings were refit on all 300 with the selected parameters. ID contains 152 held-out rows. OOD contains 76 CSD-derived cases including 40 Fe and just 4 Cr. Row indices start at zero.')}</p>
      <p>${L('前三种规则为独立教学对照。以所选泛函的 |ΔE − ΔE参考| 计算 MAE、中位数和第 90 百分位 P90。全局得分 μ 是每个泛函有效训练误差的均值。分组得分为（组内误差和 + 5μ）/（有效数 + 5），能隙按带符号的 B3LYP 结果向下分箱。未见组用全局排名。', 'The first three rules are independent teaching baselines. MAE, median and P90 (90th percentile) summarise |ΔE − ΔEref| for the chosen DFAs. For each DFA the global score μ is the mean available training error. Group score = (sum of group errors + 5μ)/(valid count + 5). Signed B3LYP gaps are binned by rounding down. Unseen bins use the global ranking.')}</p>
      <p>${L('48 项含 23 项基础候选以及五种泛函各五档自定义杂化。缩小候选池的比较为事后分析。完整池 ID/OOD 各缺 98/9 项。若规则首选缺失，依序尝试下一项，这在实际计算中可能要重算。勾选“只看池内结果齐全的样本”会在当前池内取交集，换池时样本数也可能变化。单一泛函只统计有结果的样本。', 'The 48 DFAs include 23 base candidates and five exchange variants each for five families. Reducing the pool is an exploratory analysis. The full pool lacks 98 ID and 9 OOD results. Missing first choices use the next available method, potentially requiring retries in practice. Complete cases intersect valid rows in the current pool, so switching pools may change the sample. Individual DFAs omit missing rows.')}</p>
      <p>${L('直方图按组内占比显示，区间左闭右开。差值区间为按配合物成对重抽 5,000 次的 95% 百分位区间（种子 452），固定模型，未涵盖训练、配体相关性与参考值的不确定性。作者网络只用 notebook 的已排序误差分布，无法逐例配对。', 'Histogram bins show within-set shares, lower edge inclusive. The 95% percentile intervals resample paired complexes 5,000 times (seed 452) with fixed rules. They exclude fitting uncertainty, ligand dependence and reference uncertainty. The sorted NN errors in the notebooks cannot be paired by row.')}</p>
      <p>Duan, Nandy, Meyer, Arunachalam &amp; Kulik (2023) · ${ext('https://doi.org/10.1038/s43588-022-00384-0', L('论文', 'Paper'))} ·
        ${ext('https://doi.org/10.5281/zenodo.7350957', L('数据归档', 'Archive'))} · ${ext('https://creativecommons.org/licenses/by/4.0/', 'CC BY 4.0')} ·
        ${ext(source, 'GitHub ' + data.rev.slice(0, 7))} · ${ext('https://github.com/FelixJiashengFu/chem-research-molastria/blob/main/tools/dft/dfa_data.py', L('生成脚本', 'Build script'))}</p>
      ${meta(L('取自公开测试能隙、误差分布及 VSS #227 的优化坐标。本站另拟规则、重算统计并绘图。', 'Adapted from public test gaps, saved errors and VSS #227 coordinates. Teaching rules, statistics and graphics by MolAstria.'))}
    </details>`;
  }

  function download() {
    const href = URL.createObjectURL(new Blob([M.csv(s)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = href; a.download = `MolAstria-DFA-${s.pool}-${s.metal}-${s.complete ? 'complete' : 'all'}.csv`;
    host.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 30000);
  }

  // One delegated listener per event type. Restore focus, disclosure state and the
  // position of the activated control without disturbing the rest of the chapter.
  host.innerHTML = '<div class="dfa-lab" data-no-restore></div><div role="status" class="dfa-status"></div>';
  const labRoot = host.firstElementChild, status = host.lastElementChild;
  const by = (sel) => labRoot.querySelector(sel);
  // The same slot in a sorted list can refer to a different DFA after a reload.
  // Hand off logical options once, in this tab, only when the reader changes language.
  const switchKey = 'molastria-dft-dfa-switch';
  const opened = () => [...labRoot.querySelectorAll('details[open][data-preserve]')].map((el) => el.dataset.preserve);
  labRoot.addEventListener('dfa:lang-switch', ({ detail }) => {
    try {
      sessionStorage.setItem(switchKey, JSON.stringify({
        lang: detail.lang, hash: location.hash, rev: data.rev, at: Date.now(), state: s, open: opened(),
      }));
    } catch { /* Blocked storage: the other language still opens with defaults. */ }
  });
  function restoreSwitch() {
    try {
      const raw = sessionStorage.getItem(switchKey);
      if (!raw) return [];
      sessionStorage.removeItem(switchKey);
      const { lang, hash, rev, at, state: t, open } = JSON.parse(raw);
      if (lang !== L('zh', 'en') || hash !== location.hash || rev !== data.rev ||
          !Number.isFinite(at) || Date.now() < at || Date.now() - at > 120000 || !t) return [];
      const allowed = {
        tab: tabs.map(([id]) => id), pool: [23, 48], metal: ['all', 'Cr', 'Mn', 'Fe', 'Co'],
        metric: Object.keys(fields), rule: [0, 1, 2, 3, 4], baseline: [-1, 0, 1, 2], sort: [0, 1, 2],
        domain: [0, 1], complete: [true, false], revealed: [true, false],
      };
      const index = (i, n) => Number.isInteger(i) && i >= 0 && i < n;
      if (Object.entries(allowed).some(([k, list]) => !list.includes(t[k])) ||
          !index(t.band, 6) || !index(t.f, t.pool) || (t.pick !== -1 && !index(t.pick, t.pool)) ||
          !index(t.page, Math.ceil(M.names.length / pageSize)) || !Number.isFinite(t.yaw) || !Number.isFinite(t.pitch) ||
          !M.sets(t)[t.domain].some((r) => r.id === t.id)) return [];
      for (const k of Object.keys(s)) s[k] = t[k];
      s.page = Math.min(s.page, Math.ceil(s.pool / pageSize) - 1);
      if (s.pick === -1) s.revealed = false;
      return Array.isArray(open) ? ['methods', 'ranking', 'errors'].filter((k) => open.includes(k)) : [];
    } catch { return []; }
  }
  function render(notice = '', open = opened()) {
    const groups = M.sets(s);
    const selected = groups[s.domain];
    if (!selected.some((r) => r.id === s.id)) { s.id = selected[0].id; s.revealed = false; }
    const panels = { rules: comparison, dfas: candidates, case: singleCase };
    const title = tabs.find(([id]) => id === s.tab)[1];
    const feedback = notice || (s.complete ? L('当前只统计所选池中每一项都有结果的样本。', 'All DFAs in this pool have a result for each included case.') : '');
    labRoot.innerHTML = filters() + (feedback ? meta(feedback) : '') +
      `<div class="dfa-panel" aria-label="${title}" role="region">${panels[s.tab](groups)}</div>
       <div class="dfa-bottom">${notes()}${action('csv', L('导出三种规则的逐例结果 · CSV', 'Export rule results · CSV'))}</div>`;
    for (const key of open) {
      const el = by(`[data-preserve="${key}"]`);
      if (el) el.open = true;
    }
    const svg = by('.dfa-molecule');
    if (svg) rotate(svg);
    const main = s.tab === 'rules' ? by('.dfa-bars [aria-pressed=true]').getAttribute('aria-label') :
      s.tab === 'dfas' ? name(s.f) + ' ' + by('.dfa-pair').innerText : rowId(selected.find((r) => r.id === s.id)) + ' ' + (by('.dfa-answer')?.innerText || '');
    status.textContent = [feedback, title, main].filter(Boolean).join(' · ');
  }
  function change(target) {
    const { set, value, do: command, field } = target.dataset;
    let key = set || field;
    const previousTop = target.getBoundingClientRect().top;
    const scope = target.closest('.dfa-inspect') ? '.dfa-inspect ' : '';
    const focus = command ? `[data-do="${command}"]` : field ? `[data-field="${field}"]`
      : set === 'pick' ? `[data-method="${target.dataset.method}"]` : `${scope}[data-set="${set}"][data-value="${value}"]`;
    const jump = ['try', 'fe', 'exchange', 'swap', 'reset', 'worst0', 'worst1'].includes(command);
    let notice = '';
    if (command === 'csv') { download(); return; }
    if (command === 'reset') s = reset();
    if (command === 'worst0' || command === 'worst1') {
      const domain = Number(command.slice(-1)), stats = M.compare(s)[domain][s.rule];
      const i = stats.v.indexOf(Math.max(...stats.v));
      Object.assign(s, { tab: 'case', domain, id: stats.rows[i].id, pick: stats.picks[i].i, revealed: true });
    }
    if (command === 'swap') { key = 'pool'; s.pool = s.pool === 48 ? 23 : 48; }
    if (command === 'try') { s.tab = 'case'; s.pick = s.f; s.revealed = false; }
    if (command === 'exchange') { s.pool = 48; s.f = 5; key = 'f'; }
    if (command === 'fe') { Object.assign(s, { metal: 'Fe', pool: 48, domain: 0, id: 227, pick: 5, revealed: false }); }
    if (command === 'reveal') s.revealed = !s.revealed;
    if (command === 'next' || command === 'prev') {
      const pages = Math.ceil(s.pool / pageSize);
      s.page = (s.page + (command === 'next' ? 1 : -1) + pages) % pages;
    }
    if (command === 'another') {
      const list = M.sets(s)[s.domain];
      s.id = list[(list.findIndex((r) => r.id === s.id) + 1) % list.length].id;
      s.revealed = false;
    }
    if (!command) {
      const v = field ? target.value : value;
      const next = key === 'complete' ? target.checked : ['tab', 'metal', 'metric'].includes(key) ? v : Number(v);
      if (s[key] === next) return;
      s[key] = next;
    }
    if (['id', 'domain', 'metal', 'pool', 'complete', 'tab'].includes(key)) s.revealed = false;
    if (key === 'domain') s.id = M.sets(s)[s.domain][0].id;
    if (key === 'pool') {
      if (s.f >= s.pool) {
        s.f = M.names[s.f].family;
        if (s.tab === 'dfas') notice = L('自定义版本已移出候选池，现显示同系列基础泛函。', 'Custom variant removed. Showing its base DFA.');
      }
      if (s.pick >= s.pool) s.pick = -1;
    }
    if (s.tab === 'case' && s.pick < 0) notice = L('之前的泛函已移出候选池，请重新选择。', 'Your previous DFA left the pool. Select a new one.');
    if (s.tab === 'dfas' && ['tab', 'f', 'pool', 'sort', 'metal', 'complete'].includes(key)) {
      s.page = Math.floor(orderedDfas(M.individual(s)).findIndex((f) => f.i === s.f) / pageSize);
    }
    render(notice);
    const here = by(jump ? '.dfa-nav [aria-pressed=true]' : focus) || by('.dfa-nav [aria-pressed=true]');
    here.focus({ preventScroll: true });
    if (jump) {
      labRoot.scrollIntoView({ block: 'start' });
    } else if (here.matches('[data-do="next"],[data-do="prev"],[data-do="reveal"],.dfa-inspect [data-set="f"],[data-field="f"]')) {
      const delta = here.getBoundingClientRect().top - previousTop;
      if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' });
    }
  }
  labRoot.addEventListener('click', (e) => {
    const bin = e.target.closest('button[data-band]');
    if (bin && labRoot.contains(bin)) {
      s.band = Number(bin.dataset.band);
      for (const b of bin.parentElement.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === bin));
      const parts = bin.dataset.counts.split(' · ');
      by('.dfa-counts').querySelectorAll('span').forEach((el, i) => { el.textContent = parts[i]; });
      return;
    }
    // The exchange plot doubles as a pointer target. Keyboard users have the same
    // six choices as individual buttons immediately after the plot.
    const plot = e.target.closest('.dfa-curve svg');
    if (plot) {
      const matrix = plot.getScreenCTM();
      if (!matrix) return;
      const x = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse()).x;
      const k = Math.max(0, Math.min(5, Math.round((x - plotStart) / plotStep)));
      labRoot.querySelectorAll('.dfa-inspect [data-set="f"]')[k]?.click();
      return;
    }
    const button = e.target.closest('button[data-do],button[data-set]');
    if (button && labRoot.contains(button)) change(button);
  });
  labRoot.addEventListener('change', (e) => {
    if (e.target.hasAttribute('data-field')) change(e.target);
  });
  render('', restoreSwitch());
};
// One listener for the asset's lifetime. Only forward to the currently mounted lab.
document.addEventListener('molastria:lang-switch', ({ detail }) => {
  document.querySelector('#demo-dfa .dfa-lab')?.dispatchEvent(new CustomEvent('dfa:lang-switch', { detail }));
});
