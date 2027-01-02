/* 世界 AI 材料实验室：按 al-data.js 画整页。底图是 al-map.js 的点阵，演示的数学在 al-models.js。
   文字自带中英两版，标 translate="no"，不走 i18n.js 的词典。地址 #l-<实验室> 打开并高亮一家，#al-d-<演示> 到一个演示。 */
(() => {
  const D = window.MOLASTRIA_AILABS, G = window.MOLASTRIA_AILABS_MAP, M = window.MOLASTRIA_AILABS_MODELS;
  const main = document.getElementById('al');
  if (!D || !main) return;
  const en = document.documentElement.lang === 'en';
  const lang = en ? 'en' : 'zh-CN';
  const T = (zh, e) => (en ? e : zh);
  const tx = (pair) => (pair ? pair[en ? 1 : 0] : '');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
  const $ = (id) => document.getElementById(id);
  const icon = (dir = '') => `<i class="ico-ext${dir ? ` ico-${dir}` : ''}" aria-hidden="true"></i>`;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (en) document.title = 'AI Materials Labs of the World · MolAstria';

  const labOf = new Map(D.labs.map((l) => [l.id, l]));
  const refOf = new Map(D.refs.map((r) => [r.id, r]));
  const evs = Object.keys(D.evidence);
  const badge = (k) => `<span class="al-ev" data-ev="${k}">${esc(tx(D.evidence[k].name))}</span>`;
  const short = (r) => `${r.authors.replace(/ et al\.$/, '').split(', ')[0].replace(/^(\p{L}{1,2}\.[-\s]*)+/u, '')}${/,| et al\./.test(r.authors) ? T(' 等', ' et al.') : ''} ${r.year}`;
  const source = (s) => (refOf.has(s)
    ? `<a class="al-src" href="https://doi.org/${esc(refOf.get(s).doi)}" target="_blank" rel="noopener">${esc(short(refOf.get(s)))} · <span lang="en">${esc(refOf.get(s).journal)}</span></a>`
    : `<a class="al-src" href="${esc(s)}" target="_blank" rel="noopener">${esc(host(s))}</a>`);
  const siteLink = ([zh, e, href]) => { const here = href.startsWith('ai-labs/index.html#'); return `<a href="${here ? esc(href.slice(18)) : `../${esc(href)}`}">${esc(T(zh, e))} ${icon(here ? 'down' : 'right')}</a>`; };

  const countries = new Set(D.labs.map((l) => l.cc));
  const made = D.labs.reduce((n, l) => n + l.out.filter((o) => o[0] === 'made').length, 0);
  const total = D.labs.reduce((n, l) => n + l.out.length, 0);
  const count = (key, k) => D.labs.filter((l) => (Array.isArray(l[key]) ? l[key].includes(k) : l[key] === k)).length;
  const countEv = (k) => D.labs.filter((l) => l.out.some((o) => o[0] === k)).length;

  function card(l) {
    const [first, ...rest] = l.out;
    const li = ([k, zh, e, s]) => `<li>${badge(k)}<p>${esc(T(zh, e))}</p>${source(s)}</li>`;
    return `<article class="al-lab" id="l-${l.id}" tabindex="-1" aria-labelledby="l-${l.id}-h">
      <p class="al-meta"><span class="al-abbr" lang="en">${esc(l.abbr)}</span><span>${esc(tx(D.countries[l.cc]).includes(tx(l.place)) ? tx(D.countries[l.cc]) : `${tx(l.place)} · ${tx(D.countries[l.cc])}`)}</span></p>
      <h3 id="l-${l.id}-h">${esc(tx(l.name))}</h3>
      <p class="al-line">${esc(tx(l.line))}</p>
      <ul class="al-out">${li(first)}</ul>
      <p class="al-tags">${l.ways.map((w) => `<span class="al-tag">${esc(tx(D.ways[w].name))}</span>`).join('')}${l.mats.map((m) => `<span class="al-tag is-mat">${esc(tx(D.mats[m]))}</span>`).join('')}</p>
      <details><summary>${rest.length ? T(`怎么做的，另外 ${rest.length} 条成果`, `How they work, and ${rest.length} more result${rest.length > 1 ? 's' : ''}`) : T('怎么做的，还差什么', 'How they work, and what is missing')}</summary>
        <p>${esc(tx(l.does))}</p>
        ${rest.length ? `<ul class="al-out">${rest.map(li).join('')}</ul>` : ''}
        <p class="al-gap"><strong>${T('留意', 'Keep in mind')}</strong> ${esc(tx(l.gap))}</p>
        <p class="al-who"><strong>${T('谁在带', 'People')}</strong> ${esc(tx(l.who))}</p>
        ${l.site.length ? `<p class="al-site"><strong>${T('站内', 'On this site')}</strong> ${l.site.map(siteLink).join('')}</p>` : ''}
      </details></article>`;
  }
  const select = (id, label, all, items) => `<label for="${id}">${label}<select id="${id}"><option value="">${all}</option>${items.map(([k, name, n]) => `<option value="${k}">${esc(name)}（${n}）</option>`).join('')}</select></label>`.replace(/（(\d+)）/g, en ? ' ($1)' : '（$1）');

  const slider = (id, label, min, max, step, value) => `<label for="${id}">${label}<span><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}"><output id="${id}-o" for="${id}"></output></span></label>`;
  const demo = (id, n, title, lead, controls, notes) => `<article class="fs-demo al-demo" id="al-d-${id}" tabindex="-1"><header><p class="fs-demo-n">${T(`演示 ${n}`, `Demo ${n}`)} · ${T('精确计算', 'Computed exactly')}</p><h3>${title}</h3><p class="muted">${lead}</p></header>
      <div class="fs-demo-body"><div class="fs-controls">${controls}<dl class="fs-readout" id="al-${id}-r" aria-live="polite"></dl></div><figure class="fs-figure"><div id="al-${id}-f"></div><figcaption id="al-${id}-c"></figcaption></figure></div>
      <details class="fs-notes"><summary>${T('怎么算的', 'How it is computed')}</summary>${notes.map((x) => `<p>${x}</p>`).join('')}</details></article>`;

  main.innerHTML = `<section class="fs-hero" aria-labelledby="al-h1">
      <p class="eyebrow" lang="en">MOLASTRIA · AI MATERIALS LABORATORIES OF THE WORLD</p>
      <h1 id="al-h1">${T('世界 AI 材料实验室', 'AI materials labs of the world')}${en ? '' : '<span class="fs-h1-en" lang="en">AI Materials Labs of the World</span>'}</h1>
      <p class="lead">${T(`谁在用 AI 找材料，做成了什么，又有哪些只是算出来的？这里把 ${countries.size} 个国家和地区的 ${D.labs.length} 家实验室放在一张地图上，每条成果标明证据等级和出处，更正和批评也一并写上。机器人不会累，但会把粉末撒出来，两件事都算数。`, `Who is using AI to find materials, what have they really made, and what exists only on a computer? This page puts ${D.labs.length} laboratories in ${countries.size} countries and regions on one map. Every result carries a source and a label for how strong the evidence is, corrections and critiques included. Robots do not get tired, but they do spill powder, and both facts count.`)}</p>
      <p class="fs-honest">${T(`${D.checked} 核对。${D.refs.length} 篇文献的题目、作者、年份和期刊逐条查过，多数论文读的是摘要。介绍由编者写，不是各机构的官方文字，MolAstria 和它们没有隶属关系。`, `Checked on ${D.checked}. Titles, authors, years and journals of all ${D.refs.length} references were verified; most papers were read as abstracts. The descriptions are the editors’ own, and MolAstria is not affiliated with any of these institutions.`)}</p>
      <p class="fs-jump"><a class="button primary" href="#al-map">${T('看地图', 'Open the map')} ${icon('down')}</a><a class="button" href="#al-labs">${T('全部实验室', 'All laboratories')}</a><a class="button" href="#al-read">${T('怎么读一条成果', 'How to read a result')}</a><a class="button" href="#al-time">${T('时间线', 'Timeline')}</a></p>
    </section>
    <section class="al-strip" aria-label="${T('关键数字', 'Key numbers')}">
      <div><strong>${D.labs.length}</strong><span>${T('家实验室', 'laboratories')}</span></div>
      <div><strong>${countries.size}</strong><span>${T('个国家和地区', 'countries and regions')}</span></div>
      <div><strong>${made} / ${total}</strong><span>${T('条成果真的做出来并测过', 'results really made and measured')}</span></div>
      <div><strong>6</strong><span>${T('倍：自驱实验室加速倍数的中位数', 'times: the median speed-up of self-driving labs')}</span></div>
    </section>
    <section class="fs-block" id="al-map" aria-labelledby="al-map-h" tabindex="-1">
      <h2 id="al-map-h">${T('在地图上', 'On the map')}</h2>
      <p class="muted">${T('选一个地区放大，点名字看那家实验室。', 'Pick a region to zoom in, then choose a name.')}</p>
      <div class="al-seg" id="al-zoom" role="group" aria-label="${T('地图范围', 'Map area')}">${[['', T('全球', 'World')], ...Object.keys(D.regions).map((k) => [k, tx(D.regions[k])])].map(([k, name]) => `<button type="button" data-r="${k}" aria-pressed="${!k}">${esc(name)} <small>${k ? count('region', k) : D.labs.length}</small></button>`).join('')}</div>
      <div class="al-map" id="al-map-box"></div>
      <p class="al-note">${T('底图：Natural Earth（公有领域），只画陆地，不画国界。位置精确到城市或校区。', 'Base map: Natural Earth (public domain), land only, no borders. Positions are to the city or campus.')}</p>
    </section>
    <section class="fs-block" id="al-ways" aria-labelledby="al-ways-h">
      <h2 id="al-ways-h">${T('七条路', 'Seven approaches')}</h2>
      <p class="muted">${T('同一家实验室常常走好几条。点一条，下面的列表只留走这条路的。', 'Many labs take several at once. Choose one to filter the list below.')}</p>
      <div class="al-ways">${Object.entries(D.ways).map(([k, w]) => `<article><h3>${esc(tx(w.name))}</h3><p>${esc(tx(w.text))}</p><button type="button" class="al-way-go" data-way="${k}">${T(`看这 ${count('ways', k)} 家`, `See these ${count('ways', k)}`)} ${icon('down')}</button></article>`).join('')}</div>
    </section>
    <section class="fs-block" id="al-labs" aria-labelledby="al-labs-h" tabindex="-1">
      <h2 id="al-labs-h">${T('实验室', 'Laboratories')}</h2>
      <form class="al-filters" id="al-filters" role="search">
        <label for="al-q">${T('搜索', 'Search')}<input id="al-q" type="search" autocomplete="off" placeholder="${T('人名、材料、城市…', 'A person, material or city…')}"></label>
        ${select('al-region', T('地区', 'Region'), T('全部地区', 'All regions'), Object.keys(D.regions).map((k) => [k, tx(D.regions[k]), count('region', k)]))}
        ${select('al-way', T('路线', 'Approach'), T('全部路线', 'All approaches'), Object.keys(D.ways).map((k) => [k, tx(D.ways[k].name), count('ways', k)]))}
        ${select('al-mat', T('材料', 'Material'), T('全部材料', 'All materials'), Object.keys(D.mats).map((k) => [k, tx(D.mats[k]), count('mats', k)]))}
        ${select('al-evi', T('证据', 'Evidence'), T('全部等级', 'All levels'), evs.map((k) => [k, tx(D.evidence[k].name), countEv(k)]))}
      </form>
      <p class="al-count"><span id="al-count" role="status"></span> <button type="button" id="al-clear" hidden>${T('清除筛选', 'Clear filters')}</button></p>
      ${Object.keys(D.regions).map((r) => `<section class="al-region" data-region="${r}" aria-labelledby="al-r-${r}"><h3 class="al-region-h" id="al-r-${r}">${esc(tx(D.regions[r]))}</h3><div class="al-grid">${D.labs.filter((l) => l.region === r).map(card).join('')}</div><p class="al-more"><button type="button" data-more="${r}"></button></p></section>`).join('')}
    </section>
    <section class="fs-block" id="al-read" aria-labelledby="al-read-h" tabindex="-1">
      <h2 id="al-read-h">${T('怎么读一条成果', 'How to read a result')}</h2>
      <p class="muted">${T('“AI 发现新材料”可以指五种很不一样的事。', '“AI discovers new material” can mean five quite different things.')}</p>
      <dl class="al-ladder">${evs.map((k) => `<div><dt>${badge(k)}</dt><dd>${esc(tx(D.evidence[k].text))} <span class="al-n">${T(`本页 ${D.labs.reduce((n, l) => n + l.out.filter((o) => o[0] === k).length, 0)} 条`, `${D.labs.reduce((n, l) => n + l.out.filter((o) => o[0] === k).length, 0)} on this page`)}</span></dd></div>`).join('')}</dl>
      <h3 class="al-sub">${T('六个该问的问题', 'Six questions worth asking')}</h3>
      <ol class="al-cases">${D.cases.map((c) => `<li><h4>${esc(tx(c.title))}</h4><p>${esc(tx(c.text))}</p><p class="al-case-src">${c.refs.map(source).join('')}${c.demo ? `<a class="al-case-demo" href="#al-d-${c.demo}">${T('自己算一下', 'Work it out')} ${icon('down')}</a>` : ''}</p></li>`).join('')}</ol>
    </section>
    <section class="fs-block" id="al-demos" aria-labelledby="al-demos-h">
      <h2 id="al-demos-h">${T('自己算一下', 'Work it out')}</h2>
      ${demo('wilson', 1, T('成功率的误差条有多宽', 'How wide is the error bar on a success rate?'), T('做了 n 次、成了 k 次，真实的成功率可能在哪里？拖动滑杆，和两个发表过的数字放在一起看。', 'After k successes in n attempts, where might the true rate lie? Move the sliders and compare with two published counts.'),
        slider('al-w-n', T('做了多少次', 'Attempts'), 1, 200, 1, 20) + slider('al-w-k', T('成了多少次', 'Successes'), 0, 200, 1, 14),
        [T('用 95% 的 Wilson 区间，它在次数少、比例接近 0 或 1 时也不会跑到 0–100% 外面去。', 'This is the 95% Wilson interval, which stays inside 0–100% even for few attempts or rates near the ends.'), T('它只管“次数不够多”带来的不确定。目标是不是挑过的、成功是谁判的，区间里都没有。', 'It covers only the uncertainty from a limited number of attempts. Whether the targets were hand-picked, and who judged success, are not in the interval.')])}
      ${demo('hull', 2, T('“预测稳定”有几成可信', 'How far to trust “predicted stable”'), T('模型给每个候选猜一个能量，低于零就算稳定。候选里真稳定的越少、模型误差越大，名单里的假阳性就越多。', 'A model guesses an energy for each candidate and calls it stable if the guess is below zero. The rarer real stability is, and the larger the error, the more false positives end up on the list.'),
        slider('al-h-base', T('候选里真正稳定的占多少', 'Share of candidates that really are stable'), 0, 100, 1, 43) + slider('al-h-mae', T('模型的平均误差', 'Mean error of the model'), 1, 100, 1, 25) + slider('al-h-margin', T('要求低于零多少才入选', 'Required margin below zero'), 0, 100, 5, 0),
        [T('假设候选的真实凸包距离是标准差 100 meV/原子的正态分布，模型误差是均值为零的正态分布，标准差取平均误差的 √(π/2) 倍，然后直接积分。', 'Candidates’ true distances from the hull are taken as normal with a 100 meV/atom spread; model error is normal with zero mean and a standard deviation of √(π/2) times the mean error; the result is a direct integral.'), T('这里的“真”指密度泛函的答案。从算出来稳定到烧得出来，中间还有动力学、无序和杂相，实际比例只会更低。', '“Really stable” here means according to density functional theory. Kinetics, disorder and impurity phases stand between that and a real sample, so the real share can only be lower.'), T('误差固定、能量分布是一座钟形的山，这是玩具假设；用来看趋势，不要拿来给某个模型打分。', 'A fixed error and a single bell-shaped distribution are toy assumptions: good for the trend, not for grading a particular model.')])}
      ${demo('loop', 3, T('机器人什么时候回本', 'When does the robot pay off?'), T('起始值照利物浦 2026 年的工艺机器人：机器做一次七小时，人只要三小时。机器慢，但不下班。', 'The starting values follow Liverpool’s 2026 process robot: seven hours per run against three by hand. The machine is slower, but it does not go home.'),
        slider('al-l-runs', T('照老办法要做多少次', 'Runs needed the usual way'), 10, 1000, 10, 300) + slider('al-l-robot', T('机器做一次要几小时', 'Hours per robot run'), 0.5, 24, 0.5, 7) + slider('al-l-setup', T('搭系统花几周', 'Weeks to set up'), 0, 104, 1, 20) + slider('al-l-af', T('算法省下几倍实验', 'Fewer experiments thanks to the algorithm'), 1, 20, 0.5, 6),
        [T('人：每次三小时，每周四十小时。机器：每周 168 小时里有八成在干活，一次做一份。两条线相交的地方就是回本点。', 'By hand: three hours a run, forty hours a week. The machine works 80% of the 168 hours in a week, one run at a time. The lines cross at the break-even point.'), T('加速倍数默认取 6，是波士顿大学综述里的中位数。把它拖到 1，就只剩“不下班”这一项优势。', 'The factor of 6 is the median from the Boston University review. Set it to 1 and the only advantage left is not going home.'), T('没有算设备钱、耗材、维修，也没有算人去盯着机器的时间。', 'Equipment, consumables, repairs and the time people spend watching the machine are left out.')])}
    </section>
    <section class="fs-block" id="al-time" aria-labelledby="al-time-h" tabindex="-1">
      <h2 id="al-time-h">${T('时间线', 'Timeline')}</h2>
      <ol class="al-time">${D.timeline.map(([y, zh, e, r, l]) => `<li><span class="al-year">${y}</span><div><p>${esc(T(zh, e))}</p><p class="al-case-src">${source(r)}<a href="#l-${l}">${esc(tx(labOf.get(l).name))} ${icon('up')}</a></p></div></li>`).join('')}</ol>
    </section>
    <section class="fs-block" id="al-refs" aria-labelledby="al-refs-h">
      <h2 id="al-refs-h">${T('文献', 'References')}</h2>
      <p class="muted" id="al-refs-n">${T(`${D.refs.length} 篇，按年份从新到旧。标“预印本”的还没有经过同行评审。`, `${D.refs.length} papers, newest first. Those marked “preprint” are not yet peer-reviewed.`)}</p>
      <details class="al-reflist"><summary>${T('展开全部文献', 'Show all references')}</summary><ol class="fs-refs">${D.refs.slice().sort((a, b) => b.year - a.year || a.authors.localeCompare(b.authors)).map((r) => `<li class="fs-ref" id="ref-${r.id}"><span class="fs-ref-title" lang="en">${esc(r.title)}</span><div class="fs-ref-meta"><span lang="en">${esc(r.authors)}</span><span lang="en"><i>${esc(r.journal)}</i>${r.vol ? ` ${esc(r.vol)}` : ''}${r.pages ? `, ${esc(r.pages)}` : ''} (${r.year})</span>${r.pre ? `<span class="al-pre">${T('预印本', 'Preprint')}</span>` : ''}<span><a href="https://doi.org/${esc(r.doi)}" target="_blank" rel="noopener">doi:${esc(r.doi)}</a></span></div></li>`).join('')}</ol></details>
    </section>
    <section class="fs-block" id="al-notes" aria-labelledby="al-notes-h">
      <h2 id="al-notes-h">${T('核对说明', 'Notes on checking')}</h2>
      <ul class="al-notes">${D.notes.map((n) => `<li>${esc(tx(n))}</li>`).join('')}</ul>
    </section>
    <footer class="fs-foot"><strong>MolAstria · ${T('世界 AI 材料实验室', 'AI materials labs of the world')}</strong>
      <p>${T('机构和公司的名字归各自所有，这里只用文字，不放标志。写错、过时或漏了谁，请在讨论室或 GitHub 告诉我们。', 'Names belong to their owners; this page uses text only, no logos. If something is wrong, out of date or missing, tell us in the discussion rooms or on GitHub.')}</p>
      <nav class="fs-foot-links" aria-label="${T('相关栏目', 'Related sections')}"><ul><li><a href="../toronto/index.html">${T('多伦多大学 · AI 化学', 'U of T · AI Chemistry')}</a></li><li><a href="../industry/index.html">${T('AI 化学企业图谱', 'AI Chemistry Companies')}</a></li><li><a href="../open-models/index.html">${T('开放模型馆', 'Open Model Hall')}</a></li><li><a href="../chem-ml/index.html">${T('化学机器学习', 'Machine Learning for Chemistry')}</a></li><li><a href="../nequip/index.html">NequIP</a></li><li><a href="../lab/index.html">${T('AI 实验室', 'AI Lab')}</a></li><li><a href="#al-h1">${T('回到顶部', 'Back to top')} ${icon('up')}</a></li></ul></nav></footer>`;
  main.setAttribute('translate', 'no');
  main.lang = lang;
  for (const el of document.querySelectorAll('[data-zh][data-en]')) { el.textContent = en ? el.dataset.en : el.dataset.zh; el.lang = lang; }
  if (window.MolAstriaCite) $('al-refs-n').after(window.MolAstriaCite.bar(() => D.refs.map((r) => window.MolAstriaCite.fromRef(r)), { name: 'molastria-ai-materials-labs', label: T('导出这些文献', 'Export these references') }));

  // ── 地图。等距圆柱投影，按 38° 纬线压扁一点；x、y 是投影后的度数
  const KX = Math.cos(38 * Math.PI / 180);
  const px = (lon) => ((lon - G.west + 360) % 360) * KX, py = (lat) => G.north - lat;
  // 每个范围要装下的经纬度 [西, 东, 南, 北]；画布的高矮定了以后，多出来的地方往四周让
  const BOX = { '': [-168, 190, -47, 75.5], ap: [66, 176, -44, 47], na: [-127, -68, 26, 53], eu: [-9, 16, 44.5, 58.5] };
  const paths = {};
  function dots(every) {
    if (paths[every]) return paths[every];
    const raw = atob(G.bits); let d = '';
    for (let r = 0; r < G.rows; r += every) for (let c = 0; c < G.cols; c += every) { const i = r * G.cols + c; if (raw.charCodeAt(i >> 3) & (128 >> (i & 7))) d += `M${((c + 0.5) * G.step * KX).toFixed(2)} ${((r + 0.5) * G.step).toFixed(2)}h0`; }
    return (paths[every] = d);
  }
  let region = '';
  function drawMap() {
    if (!G || !M) { $('al-map-box').hidden = true; return; }
    const b = BOX[region], x0 = px(b[0]), bw = (b[1] - b[0]) * KX, y0 = py(b[3]), bh = b[3] - b[2];
    const W = Math.max(280, Math.round($('al-map-box').clientWidth || 960)), small = W < 600;
    const labs = D.labs.filter((l) => !region || l.region === region), list = !!region && small && labs.length > 14; // 手机上家数太多就不在图里挤名字，列在图下面
    const H = region && !list ? Math.round(Math.min(620, Math.max(small ? 420 : 360, W * bh / bw))) : Math.round(W * bh / bw);
    const k = Math.min(W / bw, H / bh), vx = x0 - (W / k - bw) / 2, vy = y0 - (H / k - bh) / 2;
    const at = (l) => [(px(l.at[1]) - vx) * k, (py(l.at[0]) - vy) * k];
    const every = k * G.step >= 7 ? 1 : 2, gap = k * G.step * every;
    const land = `<g class="al-land" transform="scale(${k.toFixed(4)}) translate(${(-vx).toFixed(3)} ${(-vy).toFixed(3)})"><path d="${dots(every)}" stroke-width="${(Math.min(gap * 0.56, Math.max(5.5, gap * 0.34)) / k).toFixed(3)}"/></g>`;
    let body;
    if (!region) {
      const POS = { ap: [150, 21], na: [-122, 15], eu: [-25, 53] }, fs = 15, h = 32, tags = {};
      // 地区的名字也走 place：离想放的地方最近、不压住任何一家的圆点。手机上地图太小，名字会被挤到别的洲去，只画圆点，用上面的按钮放大
      if (!small) M.place(Object.keys(D.regions).map((r) => { const t = `${tx(D.regions[r])} ${count('region', r)}`, [lon, lat] = POS[r]; return (tags[r] = { t, x0: (px(lon) - vx) * k, y0: (py(lat) - vy) * k + h * 0.95, w: [...t].reduce((s, c) => s + (c > '⺀' ? fs : fs * 0.6), 0) + 26, h, side: 1 }); }), { w: W, h: H, dots: labs.map(at) });
      body = `${labs.map((l) => { const [x, y] = at(l); return `<circle class="al-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${small ? 2.6 : 4.2}"/>`; }).join('')}
        ${Object.keys(tags).map((r) => { const n = count('region', r), { t, w, x, y } = tags[r]; return `<g class="al-pin" role="button" tabindex="0" data-r="${r}" aria-label="${esc(T(`放大${tx(D.regions[r])}，${n} 家`, `Zoom to ${tx(D.regions[r])}, ${n} laboratories`))}"><rect x="${(x - w / 2).toFixed(1)}" y="${(y - h / 2).toFixed(1)}" width="${w.toFixed(1)}" height="${h}" rx="${h / 2}"/><text x="${x.toFixed(1)}" y="${(y + fs * 0.36).toFixed(1)}" font-size="${fs}">${esc(t)}</text></g>`; }).join('')}`;
    } else if (list) {
      body = labs.map((l) => { const [x, y] = at(l); return `<circle class="al-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.6"/>`; }).join('');
    } else {
      const fs = small ? 12 : 13.5, h = small ? 24 : 27;
      const west = (l) => (region === 'na' ? l.at[1] < -100 : region === 'eu' && l.at[1] < 4);
      const items = M.place(labs.map((l) => { const [x, y] = at(l); return { l, x0: x, y0: y, w: [...l.abbr].length * fs * 0.6 + (small ? 14 : 20), h, side: west(l) ? -1 : 1 }; }), { w: W, h: H });
      const lead = (a) => { const dx = a.x - a.x0, ex = Math.abs(dx) > a.w / 2 ? a.x - Math.sign(dx) * a.w / 2 : a.x; return `<line class="al-lead" x1="${a.x0.toFixed(1)}" y1="${a.y0.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${a.y.toFixed(1)}"/>`; };
      body = `${items.map(lead).join('')}${items.map((a) => `<circle class="al-dot" cx="${a.x0.toFixed(1)}" cy="${a.y0.toFixed(1)}" r="4.2"/>`).join('')}${items.map((a) => `<a class="al-pin" href="#l-${a.l.id}" aria-label="${esc(tx(a.l.name))}"><rect x="${(a.x - a.w / 2).toFixed(1)}" y="${(a.y - h / 2).toFixed(1)}" width="${a.w.toFixed(1)}" height="${h}" rx="${h / 2}"/><text x="${a.x.toFixed(1)}" y="${(a.y + fs * 0.36).toFixed(1)}" font-size="${fs}" lang="en">${esc(a.l.abbr)}</text><title>${esc(tx(a.l.name))}</title></a>`).join('')}`;
    }
    $('al-map-box').innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="group" aria-label="${esc(region ? T(`${tx(D.regions[region])}的 ${labs.length} 家实验室`, `${labs.length} laboratories in ${tx(D.regions[region])}`) : T(`全球 ${labs.length} 家实验室的位置`, `Positions of ${labs.length} laboratories worldwide`))}">${land}${body}</svg>${list ? `<p class="al-names">${labs.map((l) => `<a href="#l-${l.id}" aria-label="${esc(tx(l.name))}" lang="en">${esc(l.abbr)}</a>`).join('')}</p>` : ''}`;
  }
  function zoom(r, focus) {
    region = r;
    $('al-zoom').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.r === r)));
    drawMap();
    if (focus) $('al-zoom').querySelector(`[data-r="${r}"]`).focus({ preventScroll: true });
  }
  $('al-zoom').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) zoom(b.dataset.r); });
  $('al-map-box').addEventListener('click', (e) => { const g = e.target.closest('g.al-pin'); if (g) zoom(g.dataset.r, true); });
  $('al-map-box').addEventListener('keydown', (e) => { const g = e.target.closest('g.al-pin'); if (g && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); zoom(g.dataset.r, true); } });

  // ── 筛选
  const text = new Map(D.labs.map((l) => [l.id, [l.abbr, ...l.name, ...l.place, ...l.who, ...l.line, ...l.does, ...l.gap, ...D.countries[l.cc], ...l.out.flatMap((o) => [o[1], o[2], refOf.get(o[3])?.title, refOf.get(o[3])?.authors])].join(' ').toLowerCase()]));
  const fields = { region: $('al-region'), way: $('al-way'), mat: $('al-mat'), evi: $('al-evi') };
  // 没有筛选时每个地区先露出六家，其余的点一下再展开；有筛选或者直接打开某一家时全部显示
  const FIRST = 6, open = new Set();
  function apply() {
    const words = $('al-q').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const on = words.length || Object.values(fields).some((f) => f.value), shown = {};
    let n = 0;
    for (const l of D.labs) {
      const ok = (!fields.region.value || l.region === fields.region.value) && (!fields.way.value || l.ways.includes(fields.way.value)) && (!fields.mat.value || l.mats.includes(fields.mat.value)) && (!fields.evi.value || l.out.some((o) => o[0] === fields.evi.value)) && words.every((w) => text.get(l.id).includes(w));
      if (ok) { n++; shown[l.region] = (shown[l.region] || 0) + 1; }
      $(`l-${l.id}`).hidden = !ok || (!on && !open.has(l.region) && shown[l.region] > FIRST);
    }
    main.querySelectorAll('.al-region').forEach((s) => { s.hidden = !s.querySelector('.al-lab:not([hidden])'); });
    main.querySelectorAll('[data-more]').forEach((b) => { const r = b.dataset.more, rest = count('region', r) - FIRST; b.parentNode.hidden = on || open.has(r) || rest <= 0; b.textContent = T(`再看${tx(D.regions[r])}的另外 ${rest} 家`, `Show the other ${rest} in ${tx(D.regions[r])}`); });
    $('al-clear').hidden = !on;
    $('al-count').textContent = !on ? T(`共 ${n} 家`, `${n} laboratories`) : n ? T(`符合条件的有 ${n} 家`, `${n} match`) : T('没有符合条件的，换个词或清除筛选', 'Nothing matches. Try another word or clear the filters.');
  }
  function clear() { $('al-q').value = ''; Object.values(fields).forEach((f) => { f.value = ''; }); apply(); }
  $('al-filters').addEventListener('input', apply);
  $('al-filters').addEventListener('submit', (e) => e.preventDefault());
  main.querySelectorAll('[data-more]').forEach((b) => b.addEventListener('click', () => { const r = b.dataset.more, next = D.labs.filter((l) => l.region === r)[FIRST]; open.add(r); apply(); $(`l-${next.id}`).focus({ preventScroll: true }); }));
  $('al-clear').addEventListener('click', () => { clear(); $('al-q').focus(); });
  main.querySelectorAll('.al-way-go').forEach((b) => b.addEventListener('click', () => { clear(); fields.way.value = b.dataset.way; apply(); $('al-labs').scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' }); $('al-labs').focus({ preventScroll: true }); }));
  apply();

  // ── 演示。图是手写的 SVG，颜色只用 CSS 变量
  const pct = (x, d = 0) => `${(100 * x).toFixed(d)}%`;
  // 图按容器的实际宽度画，手机上的字就不会跟着缩小
  const wide = (id) => Math.max(280, Math.min(860, Math.round($(id).clientWidth || 640)));
  const svg = (w, h, label, inner) => `<svg class="al-plot" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}">${inner}</svg>`;
  const rows = (id, list) => { $(id).innerHTML = list.map(([k, v, big]) => `<dt>${k}</dt><dd${big ? ' class="fs-big"' : ''}>${v}</dd>`).join(''); };
  const out = (id, s) => { $(`${id}-o`).textContent = s; $(id).setAttribute('aria-valuetext', s); };
  const num = (id) => +$(id).value;

  function wilsonDemo() {
    const n = num('al-w-n'); if (num('al-w-k') > n) $('al-w-k').value = n; const k = num('al-w-k'), w = M.wilson(k, n);
    out('al-w-n', T(`${n} 次`, `${n}`)); out('al-w-k', T(`${k} 次`, `${k}`));
    const list = [[T('你的设定', 'Your setting'), k, n, w, 'me'], [T('A-Lab（更正后）', 'A-Lab (corrected)'), 36, 57, M.wilson(36, 57)], [T('佛罗里达大学验证', 'Florida check'), 8, 34, M.wilson(8, 34)]];
    const W = wide('al-wilson-f'), thin = W < 520, left = thin ? 22 : 176, gap = thin ? 66 : 60, x = (p) => left + p * (W - left - 26), H = 24 + 3 * gap;
    $('al-wilson-f').innerHTML = svg(W, H + 34, T(`三条误差线：你的 ${k}/${n} 在 ${pct(w.lo)} 到 ${pct(w.hi)} 之间，A-Lab 36/57，佛罗里达 8/34`, `Three error bars: yours, ${k}/${n}, runs from ${pct(w.lo)} to ${pct(w.hi)}; A-Lab 36/57; Florida 8/34`),
      [0, 0.25, 0.5, 0.75, 1].map((p) => `<line class="al-gridline" x1="${x(p)}" x2="${x(p)}" y1="14" y2="${H}"/><text class="al-tick" x="${x(p)}" y="${H + 20}" text-anchor="middle">${pct(p)}</text>`).join('') + list.map(([name, a, b, v, me], i) => { const y = (thin ? 62 : 44) + i * gap; return `<g class="al-bar${me ? ' is-me' : ''}">${thin ? `<text class="al-lab-t" x="8" y="${y - 18}">${esc(name)}　${a} / ${b}</text>` : `<text class="al-lab-t" x="12" y="${y - 2}">${esc(name)}</text><text class="al-tick" x="12" y="${y + 17}">${a} / ${b}</text>`}<line x1="${x(v.lo)}" x2="${x(v.hi)}" y1="${y}" y2="${y}"/><line x1="${x(v.lo)}" x2="${x(v.lo)}" y1="${y - 7}" y2="${y + 7}"/><line x1="${x(v.hi)}" x2="${x(v.hi)}" y1="${y - 7}" y2="${y + 7}"/><circle cx="${x(v.p)}" cy="${y}" r="6.5"/></g>`; }).join(''));
    const need = M.trialsFor(k / n, 0.05);
    rows('al-wilson-r', [[T('观测到的比例', 'Observed rate'), pct(k / n), 1], [T('真实值大概在', 'True rate, 95%'), `${pct(w.lo)} – ${pct(w.hi)}`], [T('想缩到 ±5%，要做', 'Attempts for ±5%'), T(`${need} 次`, `${need}`)]]);
    $('al-wilson-c').textContent = T('圆点是观测到的比例，横线是 95% 区间。57 个样品听起来不少，误差条仍有二十多个百分点宽。', 'Dots are observed rates and bars are 95% intervals. Fifty-seven samples sounds like a lot, yet the bar is still over twenty points wide.');
  }

  // 真稳定的比例用对数滑杆：0.1% 到 50%
  const baseOf = (v) => 0.001 * Math.pow(500, v / 100);
  const hullCurves = new Map(), hullCursors = new Map();
  function hullCurve(base, margin) {
    const key = `${base}|${margin}`;
    let pts = hullCurves.get(key);
    if (!pts) {
      pts = [];
      for (let m = 1; m <= 100; m += m < 10 ? 1 : 3) {
        const h = M.hull({ base, spread: 100, mae: m, margin });
        pts.push({ m, precision: h.precision, recall: h.recall });
      }
      if (hullCurves.size >= 64) hullCurves.clear();
      hullCurves.set(key, pts);
    }
    return pts;
  }
  function hullCursor(base, mae, margin) {
    const key = `${base}|${mae}|${margin}`;
    let r = hullCursors.get(key);
    if (!r) {
      r = M.hull({ base, spread: 100, mae, margin });
      if (hullCursors.size >= 128) hullCursors.clear();
      hullCursors.set(key, r);
    }
    return r;
  }
  function hullDemo() {
    const base = baseOf(num('al-h-base')), mae = num('al-h-mae'), margin = num('al-h-margin'), r = hullCursor(base, mae, margin);
    out('al-h-base', pct(base, base < 0.01 ? 2 : 1)); out('al-h-mae', `${mae} meV`); out('al-h-margin', `${margin} meV`);
    const W = wide('al-hull-f'), x0 = 54, x1 = W - 22, x = (m) => x0 + (m / 100) * (x1 - x0), y = (p) => 220 - p * 196;
    const pts = hullCurve(base, margin);
    const line = (key) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.m).toFixed(1)} ${y(p[key]).toFixed(1)}`).join('');
    $('al-hull-f').innerHTML = svg(W, 270, T(`误差 ${mae} meV 时，名单里真正稳定的占 ${pct(r.precision)}，找回了全部稳定材料的 ${pct(r.recall)}`, `At an error of ${mae} meV, ${pct(r.precision)} of the list is really stable and ${pct(r.recall)} of all stable materials are found`),
      [0, 0.25, 0.5, 0.75, 1].map((p) => `<line class="al-gridline" x1="${x0}" x2="${x1}" y1="${y(p)}" y2="${y(p)}"/><text class="al-tick" x="${x0 - 8}" y="${y(p) + 5}" text-anchor="end">${pct(p)}</text>`).join('') + [0, 25, 50, 75, 100].map((m) => `<text class="al-tick" x="${x(m)}" y="240" text-anchor="middle">${m}</text>`).join('') + `<text class="al-tick" x="${(x0 + x1) / 2}" y="262" text-anchor="middle">${T('模型平均误差（meV/原子）', 'Mean model error (meV/atom)')}</text><path class="al-curve is-b" d="${line('recall')}"/><path class="al-curve is-a" d="${line('precision')}"/><line class="al-cursor" x1="${x(mae)}" x2="${x(mae)}" y1="24" y2="220"/><circle class="al-pt is-b" cx="${x(mae)}" cy="${y(r.recall)}" r="6"/><circle class="al-pt is-a" cx="${x(mae)}" cy="${y(r.precision)}" r="7"/>`);
    const right = Math.round(100 * r.precision);
    rows('al-hull-r', [[T('名单里真稳定的', 'Really stable on the list'), pct(r.precision), 1], [T('稳定材料被找回的', 'Stable ones found'), pct(r.recall)], [T('入选比例', 'Share selected'), pct(r.flagged, r.flagged < 0.01 ? 2 : 1)], [T('挑 100 个去合成，白做', 'Of 100 syntheses, wasted'), T(`约 ${100 - right} 个`, `about ${100 - right}`)]]);
    $('al-hull-c').innerHTML = `<span class="al-key is-a"></span>${T('名单里真稳定的比例', 'share of the list that is stable')} <span class="al-key is-b"></span>${T('稳定材料被找回的比例', 'share of stable materials found')}`;
  }

  function loopDemo() {
    const p = { runs: num('al-l-runs'), hand: 3, week: 40, setup: num('al-l-setup'), robot: num('al-l-robot'), uptime: 0.8, par: 1, af: num('al-l-af') }, r = M.loop(p);
    const wk = (v) => T(`${v.toFixed(1)} 周`, `${v.toFixed(1)} weeks`);
    out('al-l-runs', T(`${p.runs} 次`, `${p.runs}`)); out('al-l-robot', T(`${p.robot} 小时`, `${p.robot} h`)); out('al-l-setup', T(`${p.setup} 周`, `${p.setup} weeks`)); out('al-l-af', `${p.af}×`);
    const top = Math.max(r.human, r.machine, 1) * 1.12, xm = Math.max(1000, p.runs), W = wide('al-loop-f'), x0 = 42, x1 = W - 26, x = (n) => x0 + (n / xm) * (x1 - x0), y = (w) => 220 - (w / (Math.max(top, M.loop({ ...p, runs: xm }).human) * 1.02)) * 196;
    const end = M.loop({ ...p, runs: xm }), ymax = Math.max(top, end.human) * 1.02, step = ymax > 80 ? 25 : 10, ticks = []; for (let v = 0; v <= ymax; v += step) ticks.push(v);
    const clip = (n) => Math.min(ymax, M.loop({ ...p, runs: n }).machine);
    let m = ''; for (let i = 0; i <= 100; i++) m += `${i ? 'L' : 'M'}${x(xm * i / 100).toFixed(1)} ${y(clip(xm * i / 100)).toFixed(1)}`;
    const be = r.breakEven;
    $('al-loop-f').innerHTML = svg(W, 270, T(`做 ${p.runs} 次：人要 ${wk(r.human)}，机器连搭建要 ${wk(r.machine)}`, `For ${p.runs} runs: ${wk(r.human)} by hand, ${wk(r.machine)} by robot including set-up`),
      ticks.map((v) => `<line class="al-gridline" x1="${x0}" x2="${x1}" y1="${y(v)}" y2="${y(v)}"/><text class="al-tick" x="${x0 - 8}" y="${y(v) + 5}" text-anchor="end">${v}</text>`).join('') + [0, 250, 500, 750, 1000].map((n) => `<text class="al-tick" x="${x(n)}" y="240" text-anchor="middle">${n}</text>`).join('') + `<text class="al-tick" x="${(x0 + x1) / 2}" y="262" text-anchor="middle">${T('照老办法要做的次数', 'Runs needed the usual way')}</text><text class="al-tick" x="8" y="15">${T('周', 'Weeks')}</text><path class="al-curve is-b" d="M${x(0)} ${y(0)}L${x(xm)} ${y(end.human)}"/><path class="al-curve is-a" d="${m}"/>${be < xm ? `<line class="al-cursor" x1="${x(be)}" x2="${x(be)}" y1="24" y2="220"/>` : ''}<circle class="al-pt is-b" cx="${x(p.runs)}" cy="${y(r.human)}" r="6"/><circle class="al-pt is-a" cx="${x(p.runs)}" cy="${y(Math.min(ymax, r.machine))}" r="7"/>`);
    rows('al-loop-r', [[T('人工', 'By hand'), wk(r.human)], [T('机器（含搭建）', 'Robot, with set-up'), wk(r.machine), 1], [T('搭好以后快', 'Once running, faster by'), `${r.speed.toFixed(1)}×`], [T('整个项目快', 'Whole project, faster by'), `${r.overall.toFixed(1)}×`], [T('回本点', 'Break-even'), Number.isFinite(be) ? T(`${Math.ceil(be)} 次`, `${Math.ceil(be)} runs`) : T('永远不回本', 'never')]]);
    $('al-loop-c').innerHTML = `<span class="al-key is-b"></span>${T('人工', 'by hand')} <span class="al-key is-a"></span>${T('机器，从搭建第一天算起', 'robot, counted from the first day of set-up')}`;
  }
  const schedule = (fn) => {
    if (typeof requestAnimationFrame !== 'function') return fn;
    let raf = 0;
    return () => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; fn(); });
    };
  };
  const demos = [['al-w-', wilsonDemo], ['al-h-', hullDemo], ['al-l-', loopDemo]];
  if (M) for (const [prefix, draw] of demos) {
    const onInput = draw === hullDemo ? schedule(draw) : draw;
    main.querySelectorAll(`input[id^="${prefix}"]`).forEach((i) => i.addEventListener('input', onInput));
    draw();
  }

  // ── 地图跟着宽度重画；#l-<实验室>：清掉筛选、打开、滚到、高亮
  drawMap();
  let last = $('al-map-box').clientWidth;
  const onResize = schedule(() => { const w = $('al-map-box').clientWidth; if (w && Math.abs(w - last) > 2) { last = w; drawMap(); if (M) demos.forEach(([, draw]) => draw()); } });
  if ('ResizeObserver' in window) new ResizeObserver(onResize).observe($('al-map-box'));
  function go() {
    const m = location.hash.match(/^#((?:l|al-d)-[\w-]+|ref-[\w-]+)$/), el = m && $(m[1]);
    if (!el) return;
    if (el.hidden) { open.add(labOf.get(m[1].slice(2))?.region); clear(); }
    const d = el.classList.contains('al-lab') ? el.querySelector('details') : el.closest('details');
    if (d) d.open = true;
    el.classList.add('is-target');
    setTimeout(() => { el.scrollIntoView({ block: 'start' }); el.focus({ preventScroll: true }); }, 60);
    setTimeout(() => el.classList.remove('is-target'), 2600);
  }
  addEventListener('hashchange', go);
  // 再点一次同一个标签时地址没有变，hashchange 不会响
  main.addEventListener('click', (e) => { const a = e.target.closest('a[href^="#l-"],a[href^="#al-d-"]'); if (a && a.getAttribute('href') === location.hash) { e.preventDefault(); go(); } });
  go();
})();
