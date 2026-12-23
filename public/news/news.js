'use strict';
// 化学与材料新闻（图解版）：把 news-data.js 画成页面——新闻列表（按领域筛选）和每一条的图解：
// 白话讲、一步步、示意图、关键数字（标出处）、为什么重要、还没做到的、演示、站内相关、文献；另有“快讯与书目”（D.briefs，#b-<条目>）。
// 演示的数学在 news-models.js；画图和控件借用谱图馆的 ../spectra/sp-plot.js（MOLASTRIA_SPECTRA_KIT）。
// 文字自带中英两版，按页面语言取用，标 translate="no"。地址：#n-<条目> 跳到一条，#b-<快讯>，#ref-<文献>。
(() => {
  const D = window.MOLASTRIA_NEWS, M = window.MOLASTRIA_NEWS_MODELS, K = window.MOLASTRIA_SPECTRA_KIT;
  if (!D || !M || !K) return;
  const { en, lang, esc, tx, L, rich, num, fix, mount, ctl } = K;
  const $ = (s) => document.querySelector(s);
  const C = (html, tag = 'span', cls = '') => `<${tag}${cls ? ` class="${cls}"` : ''} translate="no" lang="${lang}">${html}</${tag}>`;
  const ext = '<i class="ico-ext" aria-hidden="true"></i>';
  const refById = Object.fromEntries(D.refs.map((r) => [r.id, r]));
  const date = (d) => { const [y, m, dd] = d.split('-').map(Number); return en ? new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : `${y} 年 ${m} 月 ${dd} 日`; };
  const firstAuthor = (r) => r.authors.split(',')[0].trim().split(' ').pop();
  // 期刊名照原文；括号里那句“没有经过同行评审”是给读者看的，中文页写中文
  const journal = (r) => esc(L(r.journal.replace(/ \(preprint(, not peer-reviewed)?\)$/, (_, no) => (no ? '（预印本，未经同行评审）' : '（预印本）')), r.journal));
  const fieldTag = (f) => `<span class="nw-field" data-f="${f}">${esc(tx(D.fields[f]))}</span>`;

  // 页面上写死的几句：自带两版
  for (const el of document.querySelectorAll('[data-zh][data-en]')) { el.textContent = en ? el.dataset.en : el.dataset.zh; el.lang = lang; }
  if (en) { document.title = 'Chemistry & Materials News, Explained · MolAstria'; $('#nw-h1').firstChild.textContent = 'Chemistry & Materials News'; $('#nw-h1 .fs-h1-en').textContent = 'Explained, with demos you can adjust'; }
  $('#nw-legend').setAttribute('aria-label', L('数字出处的标注', 'Where each number comes from'));
  $('#nw-filter').setAttribute('aria-label', L('按领域筛选', 'Filter by field'));
  $('#nw-foot-nav')?.setAttribute('aria-label', L('相关栏目', 'Related sections'));

  // ── 首屏 ──────────────────────────────────────────────────────────────
  $('#nw-lead').innerHTML = C(esc(tx(D.hero.lead)));
  $('#nw-honest').innerHTML = C(esc(tx(D.hero.honesty)));
  $('#nw-legend').innerHTML = Object.entries(D.srcLabel).map(([k, v]) => `<li><span class="nw-src" data-s="${k}">${esc(tx(v))}</span>${C(esc(L({ paper: '论文原文里的数字', calc: '由论文给的常数算出，算法写在旁边', press: '只在新闻稿里出现' }[k], { paper: 'Stated in the paper', calc: 'Computed from the paper’s constants, method alongside', press: 'Only in a press release' }[k])))}</li>`).join('');

  // ── 列表和筛选 ────────────────────────────────────────────────────────
  const items = [...D.items].sort((a, b) => b.date.localeCompare(a.date));
  const used = [...new Set(items.flatMap((i) => i.fields))];
  const filter = $('#nw-filter');
  filter.innerHTML = [`<button type="button" class="button" data-f="" aria-pressed="true">${L('全部', 'All')} <b>${items.length}</b></button>`]
    .concat(used.map((f) => `<button type="button" class="button" data-f="${f}" aria-pressed="false">${C(esc(tx(D.fields[f])))} <b>${items.filter((i) => i.fields.includes(f)).length}</b></button>`)).join('');
  $('#nw-list').innerHTML = items.map((it) => {
    const r = refById[it.paper];
    return `<li class="nw-card" data-fields="${it.fields.join(' ')}"><a href="#n-${it.id}">
      <span class="nw-card-top"><time datetime="${it.date}">${date(it.date)}</time>${C(esc(tx(it.kicker)), 'span', 'nw-kicker')}</span>
      ${C(esc(tx(it.title)), 'h3')}${C(rich(tx(it.dek)), 'p')}
      <span class="nw-card-foot" translate="no">${journal(r)} · ${r.year}<span class="nw-more">${L('看图解', 'Read the explainer')} <i class="ico-ext ico-right" aria-hidden="true"></i></span></span></a></li>`;
  }).join('');
  filter.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-f]');
    if (!b) return;
    for (const x of filter.querySelectorAll('button')) x.setAttribute('aria-pressed', x === b);
    const f = b.dataset.f;
    for (const li of document.querySelectorAll('.nw-card')) li.hidden = !!f && !li.dataset.fields.split(' ').includes(f);
    for (const a of document.querySelectorAll('.nw-item')) a.hidden = !!f && !a.dataset.fields.split(' ').includes(f);
  });

  // ── 示意图 ────────────────────────────────────────────────────────────
  // 能级示意（不按比例）：S1 → 电荷分离（单重态自由基对）→ 三重态自由基对，只填 T₀；旁边是卟啉自己的系间窜越
  const schemeRP = () => `<figure class="nw-scheme" tabindex="0" role="region" aria-label="${esc(L('能级示意', 'Energy-level sketch'))}"><svg viewBox="0 0 720 300" role="img" aria-label="${esc(L('能级示意', 'Energy-level sketch'))}">
    <defs><marker id="nw-ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" class="nw-ahead"/></marker></defs>
    <line class="nw-lv" x1="40" x2="170" y1="60" y2="60"/><text class="nw-t" x="105" y="50" text-anchor="middle">${esc(L('卟啉激发单重态 S₁', 'Porphyrin S₁'))}</text>
    <line class="nw-lv" x1="40" x2="170" y1="270" y2="270"/><text class="nw-t" x="105" y="290" text-anchor="middle">${esc(L('基态 S₀', 'Ground state S₀'))}</text>
    <path class="nw-ar nw-c2" d="M80 268V64" marker-end="url(#nw-ah)"/><text class="nw-t nw-c2" x="74" y="175" text-anchor="end">hν</text>
    <line class="nw-lv" x1="300" x2="440" y1="130" y2="130"/><text class="nw-t" x="370" y="120" text-anchor="middle">${esc(L('单重态自由基对 ¹(D•⁺A•⁻)', 'Singlet pair ¹(D•⁺A•⁻)'))}</text>
    <path class="nw-ar nw-c0" d="M172 64L298 126" marker-end="url(#nw-ah)"/><text class="nw-t nw-c0" x="240" y="84">${esc(L('电子转移', 'electron transfer'))}</text>
    <line class="nw-lv nw-thin" x1="540" x2="680" y1="112" y2="112"/><line class="nw-lv nw-hot" x1="540" x2="680" y1="134" y2="134"/><line class="nw-lv nw-thin" x1="540" x2="680" y1="156" y2="156"/>
    <text class="nw-t" x="686" y="116">T₊</text><text class="nw-t nw-c1" x="686" y="138">T₀</text><text class="nw-t" x="686" y="160">T₋</text>
    <text class="nw-t" x="610" y="96" text-anchor="middle">${esc(L('三重态自由基对 ³(D•⁺A•⁻)', 'Triplet pair ³(D•⁺A•⁻)'))}</text>
    <path class="nw-ar nw-c1" d="M442 131H536" marker-end="url(#nw-ah)"/><text class="nw-t nw-c1" x="490" y="150" text-anchor="middle">${esc(L('S–T₀ 混合', 'S–T₀ mixing'))}</text>
    ${[0, 1, 2, 3, 4, 5].map((i) => `<circle class="nw-dot" cx="${562 + i * 18}" cy="134" r="4.5"/>`).join('')}
    <line class="nw-lv nw-dim" x1="40" x2="170" y1="190" y2="190"/><text class="nw-t nw-dim-t" x="176" y="194">${esc(L('卟啉三重态 T₁（这条路被抢先）', 'Porphyrin T₁ (this route loses the race)'))}</text>
    <path class="nw-ar nw-dim" d="M140 64V186" stroke-dasharray="4 4" marker-end="url(#nw-ah)"/><text class="nw-t nw-dim-t" x="146" y="150">ISC</text>
  </svg><figcaption>${C(esc(L('示意，不按比例。强磁场里 T₊、T₋ 被塞曼能推开，单重态只和 T₀ 混合，所以金色的布居只落在 T₀。', 'Sketch, not to scale. In a strong field the Zeeman energy pushes T₊ and T₋ away, so the singlet mixes only with T₀ and the gold population lands on T₀ alone.')))}</figcaption></figure>`;
  // ODMR 示意：三重态三个零场能级、发光、微波搬布居
  const schemeODMR = () => `<figure class="nw-scheme" tabindex="0" role="region" aria-label="${esc(L('ODMR 示意', 'ODMR sketch'))}"><svg viewBox="0 0 720 280" role="img" aria-label="${esc(L('ODMR 示意', 'ODMR sketch'))}">
    <defs><marker id="nw-ah2" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" class="nw-ahead"/></marker></defs>
    <line class="nw-lv" x1="40" x2="170" y1="40" y2="40"/><text class="nw-t" x="105" y="30" text-anchor="middle">S₁</text>
    <line class="nw-lv" x1="40" x2="170" y1="250" y2="250"/><text class="nw-t" x="105" y="272" text-anchor="middle">S₀</text>
    <path class="nw-ar nw-c2" d="M70 248V44" marker-end="url(#nw-ah2)"/><text class="nw-t nw-c2" x="64" y="150" text-anchor="end">532 nm</text>
    <line class="nw-lv" x1="300" x2="440" y1="110" y2="110"/><line class="nw-lv" x1="300" x2="440" y1="126" y2="126"/><line class="nw-lv nw-hot" x1="300" x2="440" y1="160" y2="160"/>
    <text class="nw-t" x="446" y="114">T_Y</text><text class="nw-t" x="446" y="130">T_X</text><text class="nw-t nw-c1" x="446" y="164">T_Z</text>
    <path class="nw-ar nw-dim" d="M172 44L298 106" marker-end="url(#nw-ah2)"/><text class="nw-t" x="236" y="66">ISC</text>
    <path class="nw-ar nw-c4" d="M520 110V160M520 160V110" marker-end="url(#nw-ah2)"/><text class="nw-t nw-c4" x="528" y="140">${esc(L('微波', 'microwave'))}</text>
    <path class="nw-ar nw-c3 nw-wave" d="M370 162L190 246" marker-end="url(#nw-ah2)"/><text class="nw-t nw-c3" x="300" y="226">${esc(L('近红外磷光（> 800 nm）', 'Near-IR phosphorescence (> 800 nm)'))}</text>
    <text class="nw-t" x="560" y="190">${esc(L('子能级发光快慢不同：', 'Sublevels emit at different rates:'))}</text>
    <text class="nw-t" x="560" y="208">${esc(L('微波搬动布居 → 亮度变化', 'microwaves move population →'))}</text>
    <text class="nw-t" x="560" y="226">${esc(L('= 光学读出自旋', 'the glow changes = optical readout'))}</text>
  </svg><figcaption>${C(esc(L('示意，不按比例。三个零场能级的顺序和间距由 D、E 决定，见下面的演示 1。', 'Sketch, not to scale. The order and spacing of the three zero-field levels are set by D and E; see Demo 1 below.')))}</figcaption></figure>`;
  // DBCata 的流程：规则初猜 → 20 步布朗桥 → 化学规则 + 置信度 → 正常的直接算能量，可疑的补做 DFT
  const schemeDB = () => {
    const box = (x, y, w, t1, t2, cls = '') => `<rect class="nw-box${cls}" x="${x}" y="${y}" width="${w}" height="58" rx="6"/><text class="nw-t nw-bt" x="${x + w / 2}" y="${y + 24}" text-anchor="middle">${esc(t1)}</text><text class="nw-t nw-dim-t" x="${x + w / 2}" y="${y + 43}" text-anchor="middle">${esc(t2)}</text>`;
    return `<figure class="nw-scheme" tabindex="0" role="region" aria-label="${esc(L('DBCata 的流程', 'The DBCata workflow'))}"><svg viewBox="0 0 720 230" role="img" aria-label="${esc(L('DBCata 的流程', 'The DBCata workflow'))}">
    <defs><marker id="nw-ah3" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" class="nw-ahead"/></marker></defs>
    ${box(8, 76, 130, L('规则初猜', 'Rule-based guess'), L('CatKit 枚举位点', 'CatKit sites'))}
    ${box(172, 76, 152, L('布朗桥 20 步', 'Bridge, 20 steps'), L('PaiNN 预测 x_t − x₀', 'PaiNN predicts x_t − x₀'), ' nw-box-hot')}
    ${box(358, 76, 150, L('离群检测', 'Outlier check'), L('4 条规则 + 置信度', '4 rules + confidence'))}
    ${box(560, 18, 154, L('直接算能量', 'Score directly'), L('UMA-OC20 或 DFT 单点', 'UMA-OC20 or DFT'))}
    ${box(560, 134, 154, L('补做 DFT 优化', 'Finish with DFT'), L('只对可疑的', 'only the flagged ones'))}
    <path class="nw-ar nw-c0" d="M140 105H168" marker-end="url(#nw-ah3)"/><path class="nw-ar nw-c0" d="M326 105H354" marker-end="url(#nw-ah3)"/>
    <path class="nw-ar nw-c0" d="M510 96L556 52" marker-end="url(#nw-ah3)"/><path class="nw-ar nw-c3" d="M510 114L556 158" marker-end="url(#nw-ah3)"/>
    <text class="nw-t nw-c0" x="540" y="90">${esc(L('正常', 'fine'))}</text><text class="nw-t nw-c3" x="540" y="128">${esc(L('可疑', 'flagged'))}</text>
    <text class="nw-t nw-dim-t" x="248" y="160" text-anchor="middle">${esc(L('每个结构不到 1 秒', 'under 1 s per structure'))}</text>
    <text class="nw-t nw-dim-t" x="637" y="214" text-anchor="middle">${esc(L('0.1 eV 内的比例 0.91 → 0.94', 'within 0.1 eV: 0.91 → 0.94'))}</text>
  </svg><figcaption>${C(esc(L('示意。训练只用成对的（初猜，DFT 优化后的结构），不用能量和力；能量在生成之后另外算。', 'Sketch. Training uses only pairs of (guess, DFT-relaxed structure), no energies or forces; energies are computed afterwards.')))}</figcaption></figure>`;
  };
  const schemes = { 'dbcata-adsorption': schemeDB, 'mof-radical-pairs': schemeRP, 'mof-odmr': schemeODMR };

  // ── 每一条 ────────────────────────────────────────────────────────────
  const refLine = (r) => `<li id="ref-${r.id}" class="nw-ref" translate="no"><span>${esc(r.authors)} (${r.year}). <b>${esc(r.title)}</b>. <i>${journal(r)}</i> ${esc(r.vol)}, ${esc(r.pages)}.</span>
    <a href="https://doi.org/${esc(r.doi)}" rel="noopener" target="_blank">doi:${esc(r.doi)} ${ext}</a>${r.oa ? `<span class="nw-oa">${L('开放获取', 'Open access')}</span>` : ''}<span class="nw-chk">${esc(L('核对：', 'Checked: '))}${esc(r.checked)}</span></li>`;
  let demoN = 0;
  const demoBlock = (key, itemId) => {
    const d = D.demos[key]; demoN++;
    return `<article class="fs-demo nw-demo" id="demo-${itemId}-${key}" data-demo="${key}"><header><p class="fs-demo-n">${L('演示', 'Demo')} ${demoN}</p>${C(esc(tx(d.title)), 'h4')}${C(rich(tx(d.intro)), 'p', 'muted')}</header>
      <p class="nw-formula" translate="no">${rich(d.formula)}</p><div class="nw-demo-host"></div>
      <details class="fs-notes"><summary>${L('模型说明与局限', 'Model notes and limits')}</summary>${C(rich(tx(d.notes)), 'p')}</details></article>`;
  };
  $('#nw-items').innerHTML = items.map((it) => {
    const r = refById[it.paper];
    demoN = 0;
    return `<article class="nw-item fs-block" id="n-${it.id}" data-fields="${it.fields.join(' ')}" tabindex="-1" aria-labelledby="n-${it.id}-h">
      <header class="nw-head"><p class="nw-meta"><time datetime="${it.date}">${date(it.date)}</time>${it.fields.map(fieldTag).join('')}</p>
        ${C(esc(tx(it.title)), 'h2').replace('<h2', `<h2 id="n-${it.id}-h"`)}${C(rich(tx(it.dek)), 'p', 'nw-dek')}
        <div class="nw-paper"><span class="nw-paper-l">${L('原始论文', 'Original paper')}</span><span translate="no">${esc(firstAuthor(r))} et al., <i>${journal(r)}</i> ${esc(r.vol)}, ${esc(r.pages)} (${r.year}) · <a href="https://doi.org/${esc(r.doi)}" rel="noopener" target="_blank">doi:${esc(r.doi)} ${ext}</a></span>
        ${it.press.length ? `<span class="nw-paper-l">${L('新闻报道', 'Coverage')}</span><span class="nw-paper-links">${it.press.map(([u, z, e]) => `<a href="${esc(u)}" rel="noopener" target="_blank" translate="no">${esc(en ? e : z)} ${ext}</a>`).join('')}</span>` : ''}
        ${it.code ? `<span class="nw-paper-l">${L('代码', 'Code')}</span><span><a href="${esc(it.code[0])}" rel="noopener" target="_blank" translate="no">${esc(en ? it.code[2] : it.code[1])} ${ext}</a></span>` : ''}</div></header>
      <section class="nw-sec"><h3>${L('白话讲', 'In plain words')}</h3><div class="fs-prose">${it.plain.map((p) => C(rich(tx(p)), 'p')).join('')}</div></section>
      <section class="nw-sec"><h3>${L('一步步怎么做到的', 'How it worked, step by step')}</h3>
        <ol class="nw-steps">${it.steps.map((s, i) => `<li><span class="nw-step-n">${i + 1}</span><div>${C(esc(tx(s.t)), 'h4')}${C(rich(tx(s.text)), 'p')}</div></li>`).join('')}</ol>
        ${schemes[it.id] ? schemes[it.id]() : ''}</section>
      <section class="nw-sec"><h3>${L('关键数字', 'Key numbers')}</h3><div class="nw-table-wrap" tabindex="0" role="region" aria-label="${esc(L('关键数字表', 'Key numbers table'))}"><table class="nw-nums"><thead><tr><th>${L('量', 'Quantity')}</th><th>${L('数值', 'Value')}</th><th>${L('出处', 'Source')}</th></tr></thead><tbody>
        ${it.numbers.map(([k, v, s, n]) => `<tr><th scope="row">${C(rich(tx(k)))}${n ? C(rich(tx(n)), 'small') : ''}</th><td translate="no">${rich(tx(v))}</td><td><span class="nw-src" data-s="${s}">${esc(tx(D.srcLabel[s]))}</span></td></tr>`).join('')}
      </tbody></table></div></section>
      <div class="nw-two"><section class="nw-sec"><h3>${L('为什么重要', 'Why it matters')}</h3><ul class="nw-list nw-why">${it.why.map((p) => C(rich(tx(p)), 'li')).join('')}</ul></section>
        <section class="nw-sec"><h3>${L('还没做到的', 'What it does not show yet')}</h3><ul class="nw-list nw-limits">${it.limits.map((p) => C(rich(tx(p)), 'li')).join('')}</ul></section></div>
      ${it.interp ? `<p class="fs-note">${C(rich(tx(it.interp)))}</p>` : ''}
      <section class="nw-sec fs-lab"><h3>${L('动手调', 'Try it')}</h3><p class="muted">${L('曲线随参数在浏览器里实时重算，是教学模型，不是论文里的实测数据。', 'Curves are recomputed live in your browser. They are teaching models, not the paper’s measured data.')}${it.demos.some((k) => D.demos[k].data) ? L('标题里写着“数据”的除外：那里的点直接取自论文。', ' The exception is the demo marked “data”: its points are taken straight from the papers.') : ''}</p>${it.demos.map((k) => demoBlock(k, it.id)).join('')}</section>
      <section class="nw-sec"><h3>${L('站内接着读', 'Read on at MolAstria')}</h3><ul class="nw-related">${it.related.map((k) => D.site[k]).filter(Boolean).map(([h, z, e]) => `<li><a class="button" href="${esc(h)}" translate="no">${esc(en ? e : z)} <i class="ico-ext ico-right" aria-hidden="true"></i></a></li>`).join('')}</ul></section>
      <section class="nw-sec"><h3>${L('文献', 'References')}</h3><p class="muted">${L('每个 DOI 都在 Crossref 或 OpenAlex 上核对过题目、作者和期刊。', 'Each DOI was checked against Crossref or OpenAlex for title, authors and journal.')}</p><ol class="nw-refs">${it.refs.map((id) => refById[id]).filter(Boolean).map((r) => refLine(r).replace(`id="ref-${r.id}"`, `id="ref-${it.id}-${r.id}"`)).join('')}</ol></section>
      <p class="nw-top"><a href="#nw-list-h">${L('回到新闻列表', 'Back to the list')} <i class="ico-ext ico-up" aria-hidden="true"></i></a></p>
    </article>`;
  }).join('');


  // ── 快讯与书目 ────────────────────────────────────────────────────────
  const briefs = [...(D.briefs || [])].sort((a, b) => b.date.localeCompare(a.date));
  const bHost = $('#nw-briefs');
  if (bHost && briefs.length) {
    // 快讯在十来张卡片后面，手机上要翻很久：列表开头给一个直达
    const jump = $('#nw-jump');
    if (jump) { jump.innerHTML = `<a href="#nw-briefs-h">${L(`另有 ${briefs.length} 条快讯`, `And ${briefs.length} short items`)} <i class="ico-ext ico-down" aria-hidden="true"></i></a>`; jump.hidden = false; }
    bHost.innerHTML = briefs.map((b) => {
      const r = b.ref && refById[b.ref];
      return `<article class="nw-brief" id="b-${b.id}" tabindex="-1" aria-labelledby="b-${b.id}-h">
        <p class="nw-meta"><time datetime="${b.date}">${date(b.date)}</time><span class="nw-field" data-kind="${b.kind}">${esc(tx(D.briefKinds[b.kind]))}</span></p>
        ${C(esc(tx(b.title)), 'h3').replace('<h3', `<h3 id="b-${b.id}-h"`)}
        ${b.text.map((p) => C(rich(tx(p)), 'p')).join('')}
        <div class="nw-table-wrap" tabindex="0" role="region" aria-label="${esc(L('关键事实表', 'Key facts table'))}"><table class="nw-nums nw-facts"><tbody>${b.facts.map(([k, v, src, n]) => `<tr><th scope="row">${C(rich(tx(k)))}${n ? C(rich(tx(n)), 'small') : ''}</th><td translate="no">${rich(tx(v))}</td><td><span class="nw-src" data-s="${src}">${esc(tx(D.srcLabel[src]))}</span></td></tr>`).join('')}</tbody></table></div>
        ${r ? `<ol class="nw-refs">${refLine(r).replace(`id="ref-${r.id}"`, `id="ref-b-${b.id}-${r.id}"`)}</ol>` : ''}
        ${b.links.length ? `<p class="nw-brief-links">${b.links.map(([u, z, e]) => `<a href="${esc(u)}" rel="noopener" target="_blank" translate="no">${esc(en ? e : z)} ${ext}</a>`).join(' · ')}</p>` : ''}
        <ul class="nw-related">${b.related.map((k) => D.site[k]).filter(Boolean).map(([h, z, e]) => `<li><a class="button" href="${esc(h)}" translate="no">${esc(en ? e : z)} <i class="ico-ext ico-right" aria-hidden="true"></i></a></li>`).join('')}</ul>
      </article>`;
    }).join('');
  } else if (bHost) bHost.closest('section').hidden = true;

  // ── 演示 ──────────────────────────────────────────────────────────────
  const lin = (a, b, n) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
  // 有效数字：小于 1000 的按大小留 0–2 位小数，再大写成 a × 10^{n}
  const sig = (v) => { if (!Number.isFinite(v)) return '—'; const a = Math.abs(v); if (a >= 1000) { const e = Math.floor(Math.log10(a)); return `${fix(v / 10 ** e, 2)} × 10^{${e}}`; } return a >= 100 ? fix(v, 0) : a >= 10 ? fix(v, 1) : fix(v, 2); };
  const VIEWS = {
    mdtime: () => ({
      ctl: [
        ctl.select('m', L('模型', 'Model'), M.MLIPS.map((x) => [x.id, x.name]), 's'),
        { ...ctl.log('N', L('原子数', 'Number of atoms'), 100, 1e6, 1e4, (v) => num(Math.round(v), 3)) },
        ctl.seg('dt', L('步长', 'Time step'), [['0.5', '0.5 fs'], ['1', '1 fs'], ['2', '2 fs']], '1'),
      ],
      draw(s) {
        const dt = +s.dt, Ns = lin(2, 6, 60).map((e) => 10 ** e), me = M.MLIPS.find((x) => x.id === s.m), mace = M.MLIPS.find((x) => x.id === 'mace');
        const day = M.nsPerDay(me.tp, s.N, dt), sec = M.secPerNs(me.tp, s.N, dt);
        const dur = (t) => (t < 120 ? `${sig(t)} ${L('秒', 's')}` : t < 7200 ? `${fix(t / 60, 1)} ${L('分钟', 'min')}` : t < 172800 ? `${fix(t / 3600, 1)} ${L('小时', 'h')}` : `${sig(t / 86400)} ${L('天', 'days')}`);
        const withF1 = M.MLIPS.filter((x) => x.f1);
        return {
          plots: [
            { title: L('每天能跑多少纳秒（假设吞吐量不随原子数变）', 'Nanoseconds per day (assuming throughput does not change with size)'), h: 260, x: [100, 1e6], logx: true, logy: true, xl: L('原子数', 'Number of atoms'), yl: 'ns/day',
              series: M.MLIPS.map((x, i) => ({ xs: Ns, ys: Ns.map((n) => M.nsPerDay(x.tp, n, dt)), c: x.id === s.m ? 1 : x.ours ? 0 : 5, w: x.id === s.m ? 2.8 : 1.2, dash: !x.ours, label: x.id === s.m || i === 6 || i === 4 ? x.name : undefined })),
              pts: [{ x: s.N, y: day, c: 1, r: 5 }], vlines: [{ x: 1e4, c: 5, label: L('论文量的大小', 'size measured') }] },
            { title: L('速度和 Matbench Discovery F1（右上更好；灰线是论文发表时第一名的 0.935）', 'Speed vs Matbench Discovery F1 (up and right is better; the grey line is the leader when the paper came out, 0.935)'), h: 250, x: [5e3, 3e7], logx: true, y: [0.7, 0.96], xl: L('吞吐量（原子·步 / 秒，10⁴ 个 Cu 原子）', 'Throughput (atom-steps/s, 10⁴ Cu atoms)'), yl: 'F1',
              hlines: [{ y: 0.935, c: 5, dash: true }],
              pts: withF1.map((x) => ({ x: x.tp, y: x.f1, c: x.id === s.m ? 1 : x.ours ? 0 : 3, r: x.id === s.m ? 6 : 4.5, label: x.name.replace('ILMlip-', '').replace(' (medium)', '') })) },
          ],
          out: [
            [L('跑 1 ns 要', 'Wall time for 1 ns'), dur(sec)],
            [L('一天能跑', 'Per day'), `${sig(day)} ns`],
            [L('和 MACE-OMAT-0 比', 'Against MACE-OMAT-0'), `${sig(me.tp / mace.tp)} ×`],
            ...(me.derived ? [[L('注意', 'Note'), L('XL 的吞吐量是按论文的“快 104 倍”推出来的', 'XL’s throughput is inferred from the paper’s “104 times faster”')]] : []),
          ],
          note: s.N >= 5e4 && s.m === 'mace' ? L('论文写，MACE-OMAT-0 到 5 × 10⁴ 个原子就放不进 183 GB 的显卡了，这条线在这里只是外推。', 'The paper says MACE-OMAT-0 no longer fits in the 183 GB GPU at 5 × 10⁴ atoms, so the line here is only an extrapolation.')
            : L('同一张卡上，S 一天能跑的时间是 MACE-OMAT-0 的约 920 倍。精度的代价看下图：S 的 F1 是 0.788，XXL 是 0.911。', 'On the same card, S covers about 920 times as much simulated time per day as MACE-OMAT-0. For the price in accuracy see the lower chart: S scores F1 = 0.788 and XXL 0.911.'),
        };
      },
    }),
    eyring: () => ({
      ctl: [
        ctl.range('dd', L('ΔΔG‡（kcal/mol）', 'ΔΔG‡ (kcal/mol)'), 0, 8, 0.01, 5.46, (v) => `${fix(v, 2)} kcal/mol`),
        ctl.range('T', L('温度 T（K）', 'Temperature T (K)'), 250, 400, 1, 298, (v) => `${num(v, 0)} K`),
        ctl.range('err', L('预测误差（kcal/mol）', 'Prediction error (kcal/mol)'), 0, 1.5, 0.05, 0.4, (v) => `±${fix(v, 2)}`),
      ],
      draw(s) {
        const xs = lin(0, 8, 161), r = M.rateRatio(s.dd, s.T), f = M.rateRatio(s.err, s.T);
        return {
          plots: [{ title: L('两个催化剂的速率比 vs 活化自由能差', 'Rate ratio of two catalysts vs their activation free-energy gap'), h: 270, x: [0, 8], logy: true, xl: 'ΔΔG‡ (kcal/mol)', yl: 'k₁ / k₂',
            series: [{ xs, ys: xs.map((x) => M.rateRatio(x, s.T)), c: 0, w: 2 }],
            bands: [{ x0: Math.max(0, s.dd - s.err), x1: Math.min(8, s.dd + s.err), c: 5, op: 0.18 }],
            hlines: [1e4].map((y) => ({ y, c: 3, dash: true, label: L('一万倍', '10⁴') })),
            pts: [{ x: s.dd, y: r, c: 1, r: 5 }] }],
          out: [
            [L('速率比', 'Rate ratio'), `${sig(r)} ×`],
            [L('数量级', 'Orders of magnitude'), fix(Math.log10(r), 2)],
            [L('每十倍对应', 'Per factor of ten'), `${fix(M.perDecade(s.T), 3)} kcal/mol`],
            [L('误差对应的速率因子', 'Rate factor of the error'), `×÷ ${fix(f, 2)}`],
          ],
          note: L('四个数量级只要约 5.5 kcal/mol，比一根普通氢键还弱一点。所以笼和笼之间“差一万倍”，在能量上只是几个小作用的差别，这也是为什么 0.4 kcal/mol 的误差已经算准。', 'Four orders of magnitude need only about 5.5 kcal/mol, a little less than one ordinary hydrogen bond. A ten-thousand-fold gap between cages is, in energy, the difference of a few small interactions, which is why a 0.4 kcal/mol error already counts as accurate.'),
        };
      },
    }),
    pretrain: () => {
      const cache = {};
      return {
        ctl: [
          ctl.seg('kind', L('性质', 'Property'), [['smooth', L('描述符说得清（像溶解度）', 'Explained by descriptors (like solubility)')], ['cliff', L('活性悬崖（描述符看不见）', 'Activity cliff (descriptors cannot see it)')]], 'smooth'),
          ctl.seg('noise', L('测量噪声', 'Measurement noise'), [['0.05', '0.05'], ['0.1', '0.1'], ['0.3', '0.3']], '0.1'),
        ],
        draw(s) {
          const key = `${s.kind}|${s.noise}`, c = cache[key] || (cache[key] = M.ptCurve({ kind: s.kind, noise: +s.noise }));
          const at = (m, n) => c[m][c.Ns.indexOf(n)];
          return {
            plots: [{ title: L('测试误差（RMSE）vs 有标注的训练数据', 'Test error (RMSE) vs labelled training data'), h: 280, x: [10, 640], logx: true, logy: true, xl: L('训练分子数 N', 'Training molecules N'), yl: 'RMSE',
              series: [
                { xs: c.Ns, ys: c.scratch, c: 3, w: 2.2, label: L('从头学', 'From scratch') },
                { xs: c.Ns, ys: c.pretrained, c: 1, w: 2.6, label: L('先学描述符再学性质', 'Pretrained on descriptors') },
                { xs: c.Ns, ys: c.desc, c: 5, dash: true, label: L('直接用精确描述符', 'Exact descriptors directly') },
              ],
              hlines: [{ y: c.sd, c: 5, label: L('只猜平均值', 'guess the mean') }] }],
            out: [
              [L('N = 20 时（从头 / 预训练）', 'At N = 20 (scratch / pretrained)'), `${fix(at('scratch', 20), 3)} / ${fix(at('pretrained', 20), 3)}`],
              [L('N = 640 时（从头 / 预训练）', 'At N = 640 (scratch / pretrained)'), `${fix(at('scratch', 640), 3)} / ${fix(at('pretrained', 640), 3)}`],
              [L('预训练学描述符的误差', 'Pretraining error on descriptors'), fix(c.preRmse, 3)],
            ],
            note: s.kind === 'cliff' ? L('描述符看不见 x₀，学描述符的表示也就看不见：预训练那条线停在一个底上下不去，从头学的模型数据多了反而追上来、超过去。论文在 MoleculeACE 上看到的是同一类问题。', 'The descriptors cannot see x₀, so neither can a representation trained on them: the pretrained line stalls on a floor, while the scratch model catches up and overtakes it as data grow. The paper sees the same kind of problem on MoleculeACE.')
              : L('性质由描述符决定时，预训练的表示只剩 6 个数要拟合，20 个分子就够了；从头学要在 160 个特征里自己找，数据少时差得远。', 'When the property is set by the descriptors, the pretrained representation leaves only six numbers to fit and twenty molecules suffice; learning from scratch must find its way among 160 features and falls far behind on little data.'),
          };
        },
      };
    },
    rp: () => ({
      ctl: [
        { ...ctl.seg('pre', L('预设', 'Presets'), [['weak', L('弱交换（J 小）', 'Weak exchange (small J)')], ['strong', L('强交换（J 大）', 'Strong exchange (large J)')], ['nodg', L('只有超精细', 'Hyperfine only')]], 'weak'), apply: (v) => ({ weak: { J: 1, dg: 2, B: 340, sig: 5, tau: 0.5 }, strong: { J: 100, dg: 2, B: 340, sig: 5, tau: 0.5 }, nodg: { J: 1, dg: 0, B: 340, sig: 10, tau: 0.5 } }[v]) },
        { ...ctl.log('J', L('交换作用 J（MHz）', 'Exchange J (MHz)'), 0.01, 300, 1, (v) => `${num(v, 3)} MHz`), apply: () => ({ pre: '' }) },
        { ...ctl.range('dg', L('Δg（×10⁻³）', 'Δg (×10⁻³)'), 0, 6, 0.05, 2, (v) => fix(v, 2)), apply: () => ({ pre: '' }) },
        { ...ctl.range('B', L('磁场 B₀（mT）', 'Field B₀ (mT)'), 0, 1250, 5, 340, (v) => `${num(v, 0)} mT`), apply: () => ({ pre: '' }) },
        { ...ctl.range('sig', L('超精细场的宽度 σ（MHz）', 'Hyperfine width σ (MHz)'), 0, 30, 0.5, 5, (v) => `${fix(v, 1)} MHz`), apply: () => ({ pre: '' }) },
        { ...ctl.log('tau', L('自由基对寿命 τ（μs）', 'Pair lifetime τ (μs)'), 0.01, 10, 0.5, (v) => `${num(v, 3)} μs`), apply: () => ({ pre: '' }) },
      ],
      draw(s) {
        const Q0 = M.qFromDg(s.dg * 1e-3, s.B), tMax = Math.min(2, Math.max(0.05, 3 * s.tau));
        const ts = lin(0, tMax, 400), P = ts.map((t) => M.stMixAvg(s.J, Q0, s.sig, t)), env = ts.map((t) => Math.exp(-t / s.tau));
        const Js = lin(-2, 2.5, 120).map((e) => 10 ** e), Y = Js.map((j) => M.stYieldAvg(j, Q0, s.sig, s.tau));
        const y = M.stYieldAvg(s.J, Q0, s.sig, s.tau);
        return {
          plots: [
            { title: L('从单重态出发，T₀ 的布居随时间', 'Population of T₀ over time, starting from the singlet'), h: 250, x: [0, tMax], y: [0, 1.05], xl: L('时间 t（μs）', 'Time t (μs)'), yl: 'P(T₀)',
              series: [{ xs: ts, ys: P, c: 1, fill: true, label: L('T₀ 布居（超精细平均）', 'T₀ population (hyperfine-averaged)') }, { xs: ts, ys: env, c: 5, dash: true, label: L('自由基对还活着的比例 e^{−t/τ}', 'Pairs still alive, e^{−t/τ}') }] },
            { title: L('最后落进 T₀ 的比例 vs 交换作用 J', 'Final share in T₀ vs exchange J'), h: 230, x: [0.01, 316], logx: true, y: [0, Math.max(0.05, ...Y) * 1.15], xl: L('J（MHz）', 'J (MHz)'), yl: L('T₀ 产率', 'T₀ yield'),
              series: [{ xs: Js, ys: Y, c: 0 }], pts: [{ x: s.J, y, c: 1, r: 5 }] },
          ],
          out: [
            [L('Δg 带来的混合 Q_{Δg}', 'Δg mixing Q_{Δg}'), `${num(Q0, 3)} MHz`],
            [L('平均 T₀ 产率', 'Average T₀ yield'), `${fix(100 * y, 1)}%`],
            [L('T₊、T₋ 的布居', 'T₊ and T₋ population'), L('0（强场近似：塞曼能 ≈ 9.5 GHz，远大于 J 和 Q）', '0 (high-field limit: Zeeman ≈ 9.5 GHz ≫ J, Q)')],
          ],
          note: s.J > 20 ? L('J 比 Q 大得多时，S 和 T₀ 能量差太大，混不起来：产率掉下去。', 'When J is much larger than Q the S–T₀ gap is too wide to mix, so the yield drops.') : L('J 小、Q 不小：单重态来回变成 T₀，寿命内大约一半落进 T₀。', 'Small J with sizeable Q: the singlet oscillates into T₀, and roughly half ends up there within the lifetime.'),
        };
      },
    }),
    epr: () => ({
      ctl: [
        { ...ctl.seg('pre', L('预设', 'Presets'), [['al', L('Al-PMOF 三重态（论文的 D、E、布居）', 'Al-PMOF triplet (paper’s D, E, populations)')], ['rp', L('自由基对，只填 T₀', 'Radical pair, T₀ only')]], 'al'), apply: (v) => (v === 'al' ? { mode: 'isc', D: 926, E: 121, px: 0.68, py: 0.32, pz: 0, lw: 1.5 } : { mode: 't0', D: Math.round(M.dipD(1.1)), E: 0, lw: 0.5 }) },
        { ...ctl.seg('mode', L('布居怎么来', 'Where populations come from'), [['isc', L('系间窜越（按 Px、Py、Pz）', 'ISC (by Px, Py, Pz)')], ['t0', L('只填 T₀', 'T₀ only')]], 'isc'), apply: () => ({ pre: '' }) },
        { ...ctl.range('D', L('零场分裂 D（MHz）', 'Zero-field splitting D (MHz)'), 10, 1300, 1, 926, (v) => `${num(v, 0)} MHz`), apply: (v, s) => ({ pre: '', E: Math.min(s.E, v / 3) }) },
        { ...ctl.range('E', L('E（MHz）', 'E (MHz)'), 0, 433, 1, 121, (v) => `${num(v, 0)} MHz`), apply: (v, s) => ({ pre: '', E: Math.min(v, s.D / 3) }) },
        { ...ctl.range('px', 'Px', 0, 1, 0.01, 0.68, (v) => fix(v, 2)), show: (s) => s.mode === 'isc', apply: () => ({ pre: '' }) },
        { ...ctl.range('py', 'Py', 0, 1, 0.01, 0.32, (v) => fix(v, 2)), show: (s) => s.mode === 'isc', apply: () => ({ pre: '' }) },
        { ...ctl.range('pz', 'Pz', 0, 1, 0.01, 0, (v) => fix(v, 2)), show: (s) => s.mode === 'isc', apply: () => ({ pre: '' }) },
        { ...ctl.range('lw', L('线宽（mT）', 'Line width (mT)'), 0.2, 6, 0.1, 1.5, (v) => `${fix(v, 1)} mT`) },
      ],
      draw(s) {
        const nu = 9500, g = 2.0023, B0 = nu / M.gamma(g), half = Math.max(4, (1.25 * s.D) / M.gamma(g) + 3 * s.lw);
        const st = M.tripletSticks({ D: s.D, E: s.E, nu, g, n: 1500, pops: s.mode === 't0' ? { mode: 't0' } : { mode: 'isc', P: [s.px, s.py, s.pz] } });
        const sp = M.broaden(st, B0 - half, B0 + half, 700, s.lw);
        const lowHalf = sp.ys.slice(0, 350).reduce((a, v) => a + v, 0), pat = lowHalf >= 0 ? L('低场吸收、高场发射', 'absorption at low field, emission at high field') : L('低场发射、高场吸收', 'emission at low field, absorption at high field');
        return {
          plots: [{ title: L('X 波段（9.5 GHz）粉末谱，向上是吸收 A，向下是发射 E', 'X-band (9.5 GHz) powder spectrum: up is absorption A, down is emission E'), h: 290, x: [B0 - half, B0 + half], y: [-1.12, 1.12], zero: true, xl: L('磁场 B（mT）', 'Field B (mT)'), yl: L('信号（归一）', 'Signal (normalised)'),
            series: [{ xs: sp.xs, ys: sp.ys, c: s.mode === 't0' ? 1 : 0, fill: true }], vlines: [{ x: B0, label: 'g = 2.0023', c: 5 }] }],
          out: [
            [L('谱的总宽度 2|D|/γ', 'Full width 2|D|/γ'), `${fix(M.spanMT(s.D, g), 1)} mT`],
            ...(s.mode === 't0' ? [[L('当成两个电子的点偶极，对应间距', 'As two point dipoles, this means r ≈'), `${fix(M.rFromD(s.D), 2)} nm`]] : []),
            [L('图样', 'Pattern'), s.mode === 't0' ? L('两半对称、符号相反', 'two mirror halves with opposite sign') : pat],
          ],
          note: s.mode === 't0' ? L('只填 T₀：−1↔0 的线一律发射、0↔+1 的线一律吸收，所以谱是正负对称的一对。D 小（两个自由基相隔约 1 nm），谱就窄——这就是论文里“又窄又强”的来历。', 'T₀ only: every −1↔0 line is emissive and every 0↔+1 line absorptive, so the spectrum is a mirror-symmetric pair. A small D (radicals about 1 nm apart) makes it narrow, which is why the paper’s signal is sharp.') : L('系间窜越的布居随取向变化，谱里吸收和发射交错出现；Al-PMOF 的 D 大（约 926 MHz），谱宽约 66 mT。', 'ISC populations change with orientation, so absorption and emission alternate across the spectrum; Al-PMOF’s large D (about 926 MHz) spreads it over about 66 mT.'),
        };
      },
    }),
    zf: () => ({
      ctl: [
        { ...ctl.seg('pre', L('预设', 'Presets'), [['odmr', L('ODMR 读出的值（920 / 150 MHz）', 'From ODMR (920 / 150 MHz)')], ['epr', L('EPR 拟合的值（926 / 121 MHz）', 'From EPR (926 / 121 MHz)')]], 'odmr'), apply: (v) => (v === 'epr' ? { D: 926, E: 121 } : { D: 920, E: 150 }) },
        { ...ctl.range('D', L('D（MHz）', 'D (MHz)'), 50, 1500, 1, 920, (v) => `${num(v, 0)} MHz`), apply: (v, s) => ({ pre: '', E: Math.min(s.E, v / 3) }) },
        { ...ctl.range('E', L('E（MHz）', 'E (MHz)'), 0, 500, 1, 150, (v) => `${num(v, 0)} MHz`), apply: (v, s) => ({ pre: '', E: Math.min(v, s.D / 3) }) },
        ctl.seg('axis', L('磁场方向', 'Field direction'), [['z', L('沿分子 z 轴', 'Along molecular z')], ['x', L('沿 x 轴', 'Along x')]], 'z'),
        ctl.range('B', L('磁场 B（mT）', 'Field B (mT)'), 0, 10, 0.1, 0, (v) => `${fix(v, 1)} mT`),
      ],
      draw(s) {
        const z = M.zeroField(s.D, s.E), Bs = lin(0, 10, 121), lv = Bs.map((b) => M.levelsAt(s.D, s.E, b, s.axis));
        const now = M.levelsAt(s.D, s.E, s.B, s.axis), tr = [now[1] - now[0], now[2] - now[0], now[2] - now[1]].sort((a, b) => a - b);
        const measured = [300, 770, 1070];
        const top = Math.max(1150, s.D + s.E + 120);
        return {
          plots: [
            { title: L(`在 ${fix(s.B, 1)} mT 下的三条跃迁（金色）；灰色虚线是论文 77 K 零场测到的 300、770、1070 MHz`, `The three transitions at ${fix(s.B, 1)} mT (gold); grey dashes are the paper’s 77 K zero-field lines at 300, 770, 1070 MHz`), h: 200, x: [0, top], y: [0, 1.3], noy: true, xl: L('微波频率（MHz）', 'Microwave frequency (MHz)'),
              sticks: tr.map((f, i) => ({ x: f, y: 1, c: 1, w: 3, label: `${num(f, 0)}`, tip: `${num(f, 0)} MHz` })), vlines: measured.map((x) => ({ x, c: 5 })) },
            { title: L('三个能级随磁场变化（3×3 精确对角化）', 'The three levels vs field (exact 3×3 diagonalisation)'), h: 260, x: [0, 10], xl: L('磁场 B（mT）', 'Field B (mT)'), yl: L('能量（MHz）', 'Energy (MHz)'),
              series: [0, 1, 2].map((k) => ({ xs: Bs, ys: lv.map((v) => v[k]), c: [0, 2, 4][k] })), vlines: [{ x: s.B, c: 1, label: `${fix(s.B, 1)} mT` }] },
          ],
          out: [
            ['E_X, E_Y, E_Z', `${num(z.levels.X, 0)}, ${num(z.levels.Y, 0)}, ${num(z.levels.Z, 0)} MHz`],
            [L('零场 ODMR 线（2E, D − E, D + E）', 'Zero-field ODMR (2E, D − E, D + E)'), `${z.lines.map((v) => num(v, 0)).join(', ')} MHz`],
            [L('当前磁场下的跃迁', 'Transitions at this field'), `${tr.map((v) => num(v, 0)).join(', ')} MHz`],
          ],
          note: L('三条线不是彼此独立的：最低的一条恰好等于另外两条之差（2E = (D + E) − (D − E)）。论文的 300 = 1070 − 770，正好满足——这是一个很好的自洽检查。', 'The three lines are not independent: the lowest equals the difference of the other two (2E = (D + E) − (D − E)). The paper’s 300 = 1070 − 770 satisfies this exactly, a neat self-consistency check.'),
        };
      },
    }),
  };
  // DBCata：二维玩具表面。训练数据和成功率按参数缓存（数据只随 N 变，成功率随 N、ε、K、s 变）
  const adsCache = new Map();
  const adsMemo = (key, f) => { if (!adsCache.has(key)) adsCache.set(key, f()); return adsCache.get(key); };
  const adsData = (n) => adsMemo(`d${n}`, () => M.adsPairs(n, 7, 0.08));
  const adsTests = (far) => adsMemo(`t${far}`, () => M.adsPairs(100, far ? 123 : 99, far ? 0.16 : 0.08));
  const AX = [-0.5, 1.5], AY = [-0.25, 1.25];
  // 底色画在 strip 里（在曲线下面），越低越深：先在小画布上画格子，再当一张图片拉伸（平滑、没有接缝）；细虚线是晶胞边界
  const heatImg = new Map();
  const heat = (f, key) => (sx, box) => {
    const col = getComputedStyle(document.body).getPropertyValue('--accent-text').trim() || '#2f6b4f', k = `${key}|${col}`;
    if (!heatImg.has(k)) {
      const nx = 100, ny = 75, cv = document.createElement('canvas'); cv.width = nx; cv.height = ny;
      const g = cv.getContext('2d'), v = new Float64Array(nx * ny);
      let lo = Infinity, hi = -Infinity;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const e = f(AX[0] + ((i + 0.5) / nx) * (AX[1] - AX[0]), AY[1] - ((j + 0.5) / ny) * (AY[1] - AY[0])); v[j * nx + i] = e; if (e < lo) lo = e; if (e > hi) hi = e; }
      g.fillStyle = col;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { g.globalAlpha = 0.04 + 0.5 * ((hi - v[j * nx + i]) / (hi - lo || 1)) ** 1.5; g.fillRect(i, j, 1, 1); }
      heatImg.set(k, cv.toDataURL());
    }
    const sy = (v) => box.t + box.h * (1 - (v - AY[0]) / (AY[1] - AY[0]));
    const cell = [0, 1].map((q) => `<line class="nw-cell" x1="${sx(q).toFixed(1)}" x2="${sx(q).toFixed(1)}" y1="${box.t}" y2="${box.b}"/><line class="nw-cell" x1="${box.l}" x2="${box.r}" y1="${sy(q).toFixed(1)}" y2="${sy(q).toFixed(1)}"/>`).join('');
    return `<image class="nw-heat" href="${heatImg.get(k)}" x="${box.l}" y="${box.t}" width="${box.w}" height="${box.h}" preserveAspectRatio="none"/>${cell}`;
  };
  const pathXY = (path) => ({ xs: path.map((p) => p[0]), ys: path.map((p) => p[1]) });
  VIEWS.bridge = () => ({
    ctl: [
      { ...ctl.seg('pre', L('初猜', 'Guess'), [['seen', L('规则位点附近，力算错了', 'Near a rule site, wrong forces')], ['ood', L('不在规则里（没见过）', 'Off the rule (never seen)')], ['few', L('训练数据太少', 'Too little training data')]], 'seen'),
        apply: (v) => ({ seen: { x: 0.04, y: 0.08, N: '300' }, ood: { x: 0.15, y: 0.69, N: '300' }, few: { x: 0.06, y: 0.94, N: '20' } }[v]) },
      { ...ctl.range('x', L('初猜 x', 'Guess x'), 0, 1, 0.01, 0.04, (v) => fix(v, 2)), apply: () => ({ pre: '' }) },
      { ...ctl.range('y', L('初猜 y', 'Guess y'), 0, 1, 0.01, 0.08, (v) => fix(v, 2)), apply: () => ({ pre: '' }) },
      ctl.seg('eps', L('机器学习势离开极小点后的误差 ε', 'ML-potential error away from the minima, ε'), [['0', '0'], ['0.25', '0.25'], ['0.5', '0.5'], ['1', '1']], '0.5'),
      { ...ctl.seg('N', L('训练对数 N', 'Training pairs N'), [['20', '20'], ['60', '60'], ['300', '300']], '300'), apply: () => ({ pre: '' }) },
      ctl.range('K', L('采样步数 K', 'Sampling steps K'), 1, 40, 1, 20, (v) => fix(v, 0)),
      ctl.range('s', L('桥的噪声 s', 'Bridge noise s'), 0, 0.05, 0.005, 0.02, (v) => fix(v, 3)),
      ctl.seg('map', L('底色', 'Shading'), [['true', L('真实势能面', 'True surface')], ['ml', L('机器学习势', 'ML potential')]], 'true'),
    ],
    draw(s) {
      const eps = +s.eps, N = +s.N, K = Math.round(s.K), data = adsData(N), y0 = [s.x, s.y];
      const tr = M.relaxTrue(y0), ml = M.relaxML(y0, eps), br = M.bridgeSample(data, y0, { K, s: s.s, h: 0.035 });
      const dML = M.pdist(ml.x, tr.x), dBr = M.pdist(br.x, tr.x);
      const sc = adsMemo(`s${N}|${eps}|${K}|${s.s}`, () => ({ in: M.adsScore(data, adsTests(false), { eps, K, s: s.s }), far: M.adsScore(data, adsTests(true), { eps, K, s: s.s }) }));
      const seen = data.slice(0, 160).map((p) => ({ x: p.y[0], y: p.y[1], c: 5, r: 1.8, open: true }));
      const f = s.map === 'ml' ? (a, b) => M.mlipV(a, b, eps) : M.surfV;
      const pct = (v) => `${Math.round(100 * v)}%`, verdict = (d) => (d < 0.03 ? L('对', 'right') : L('错', 'wrong')), paren = (d, n) => L(`（${verdict(d)}，${n} 步）`, ` (${verdict(d)}, ${n} ${n === 1 ? 'step' : 'steps'})`);
      return {
        plots: [{ title: L('两个晶胞宽的表面；空心小点是训练数据里的初猜', 'Two cells of the surface; small open dots are the guesses in the training data'), aria: L('二维表面上的三条路径', 'Three paths on a 2D surface'), h: 567, x: AX, y: AY, xl: 'x', yl: 'y',
          strip: heat(f, s.map === 'ml' ? `ml${eps}` : 'true'),
          series: [{ ...pathXY(tr.path), c: 5, dash: true, w: 2, label: L('真实弛豫（答案）', 'True relaxation (the answer)') }, { ...pathXY(ml.path), c: 2, w: 2.2, label: L('机器学习势下降', 'ML-potential descent') }, { ...pathXY(br.path), c: 1, w: 2.6, label: L('布朗桥采样', 'Bridge sampling') }],
          pts: [...seen, { x: y0[0], y: y0[1], c: 4, r: 5, label: L('初猜', 'guess') }, { x: tr.end[0], y: tr.end[1], c: 5, r: 5 }, { x: ml.end[0], y: ml.end[1], c: 2, r: 4.5 }, ...br.path.slice(1, -1).map(([x, y]) => ({ x, y, c: 1, r: 2.2 })), { x: br.end[0], y: br.end[1], c: 1, r: 4.5 }] }],
        out: [
          [L('机器学习势的终点离答案', 'ML-potential end point from the answer'), `${fix(dML, 3)}${paren(dML, ml.steps)}`],
          [L('布朗桥的终点离答案', 'Bridge end point from the answer'), `${fix(dBr, 3)}${paren(dBr, K)}`],
          [L('100 个按规则放的初猜：桥 / 机器学习势答对', '100 rule-placed guesses: bridge / ML potential right'), `${pct(sc.in.bridge)} / ${pct(sc.in.mlip)}`],
          [L('100 个偏得远一倍的初猜：桥 / 机器学习势', '100 guesses offset twice as far: bridge / ML potential'), `${pct(sc.far.bridge)} / ${pct(sc.far.mlip)}`],
        ],
        note: dBr >= 0.03 ? L('桥走错了：这个初猜离训练里见过的初猜都远，去噪器只能照着最像的几对去猜。论文在讨论部分写了同样的限制：初猜要用和训练时同一套规则生成。', 'The bridge went wrong: this guess is far from every guess seen in training, so the denoiser can only copy the most similar pairs. The paper states the same limit in its discussion: guesses must come from the same rule as in training.')
          : dML >= 0.03 ? L('机器学习势离开极小点后的力是错的，下降一开始就拐进了假的低谷；桥不用力，只认“这种初猜通常落到哪里”。', 'The ML potential’s forces are wrong away from the minima, so the descent turns into a false valley from the start; the bridge uses no forces, only where guesses like this usually end up.')
          : L('两条路都到了。把 ε 调大，或者把初猜挪到离井更远的地方，差别就出来了。', 'Both reach the answer. Raise ε or move the guess further from the wells and the difference shows.'),
      };
    },
  });
  VIEWS.pbc = () => ({
    ctl: [
      ctl.range('y', L('初猜里原子的位置（分数坐标）', 'Atom position in the guess (fractional)'), 0, 1, 0.01, 0.95, (v) => fix(v, 2)),
      ctl.range('x0', L('优化后的位置（分数坐标）', 'Position after relaxation (fractional)'), 0, 1, 0.01, 0.05, (v) => fix(v, 2)),
      ctl.range('m', L('桥上的位置 m（1 是初猜，0 是答案）', 'Position on the bridge m (1 = guess, 0 = answer)'), 0, 1, 0.01, 0.5, (v) => fix(v, 2)),
      ctl.range('L', L('晶胞长度 L（Å）', 'Cell length L (Å)'), 2, 12, 0.01, 2.77, (v) => `${fix(v, 2)} Å`),
    ],
    draw(s) {
      const ms = lin(0, 1, 101), x0 = [s.x0, 0], y = [s.y, 0];
      const naive = ms.map((m) => M.periodicInterp(x0, y, m, false)[0]), nearest = ms.map((m) => M.periodicInterp(x0, y, m, true)[0]);
      const at = (nn) => M.periodicInterp(x0, y, s.m, nn)[0], dN = Math.abs(s.y - s.x0), dM = Math.abs(M.mimg(s.y - s.x0));
      return {
        plots: [{ title: L('横轴是位置（虚线是晶胞边界），纵轴是桥的进度 m', 'Across: position (dashes are cell boundaries); up: bridge progress m'), aria: L('两种插值路径', 'Two interpolation paths'), h: 290, x: [-1, 2], y: [0, 1], xl: L('分数坐标', 'Fractional coordinate'), yl: 'm',
          bands: [{ x0: 0, x1: 1, c: 1, op: 0.08, label: L('晶胞', 'cell') }],
          vlines: [{ x: 0, c: 5 }, { x: 1, c: 5 }],
          series: [{ xs: naive, ys: ms, c: 3, w: 2, label: L('直接线性插值', 'Plain linear interpolation') }, { xs: nearest, ys: ms, c: 1, w: 2.6, label: L('最近原子插值（论文式 8）', 'Nearest-atom interpolation (Eq. 8)') }],
          pts: [{ x: at(false), y: s.m, c: 3, r: 5 }, { x: at(true), y: s.m, c: 1, r: 5 }, { x: s.y, y: 1, c: 2, r: 4.5, label: L('初猜', 'guess') }, { x: s.x0 + M.mimg(s.y - s.x0), y: 1, c: 2, r: 4.5, open: true }, { x: s.x0, y: 0, c: 5, r: 4.5, label: L('答案', 'answer') }] }],
        out: [
          [L('直接插值要走', 'Plain interpolation travels'), `${fix(dN, 2)} ${L('个晶胞', 'cells')} = ${fix(dN * s.L, 2)} Å`],
          [L('最近原子插值只走', 'Nearest-atom interpolation travels'), `${fix(dM, 2)} ${L('个晶胞', 'cells')} = ${fix(dM * s.L, 2)} Å`],
        ],
        note: dN > 0.5 ? L('两条路不一样：直接插值让原子穿过整个晶胞，桥中途的结构里它会撞上别的原子，网络要学的位移也大得离谱。空心点是同一个原子在隔壁晶胞里的像。', 'The paths differ: plain interpolation drags the atom across the whole cell, so halfway along the bridge it runs into other atoms, and the displacement the network must learn is absurdly large. The open dot is the same atom’s image in the neighbouring cell.')
          : L('没跨边界时两条路重合。把初猜拖到 0.9 以上、答案拖到 0.1 以下试试。', 'Without crossing a boundary the two paths coincide. Drag the guess above 0.9 and the answer below 0.1.'),
      };
    },
  });
  // ── 诺贝尔奖一条：Kagan 的 ML₂ 模型，和把它接成的自催化 ─────────────────────────────────
  const pc = (v, d = 1) => `${fix(100 * v, d)}%`;
  // 很小的百分数写成有效数字（0.00005%），大的留一位小数
  const pcs = (v) => { const p = 100 * v; return p >= 1 ? `${fix(p, p > 99.95 && p < 100 ? 2 : 1)}%` : p === 0 ? '0' : `${num(+p.toPrecision(2), 8)}%`; };
  VIEWS.nle = () => {
    const mine = () => ({ pre: '' });
    return {
      ctl: [
        { ...ctl.seg('pre', L('预设', 'Presets'), [['pos', L('混合型不干活', 'Mixed complex inactive')], ['lin', L('混合型一样快', 'Mixed complex equally fast')], ['neg', L('混合型更快', 'Mixed complex faster')]], 'pos'), apply: (v) => ({ pos: { g: 0, K: 4 }, lin: { g: 1, K: 4 }, neg: { g: 4, K: 4 } }[v]) },
        ctl.range('e', L('配体的 ee', 'ee of the ligand'), 0.01, 1, 0.01, 0.5, (v) => pc(v, 0)),
        { ...ctl.range('g', L('混合型的相对速率 g', 'Relative rate of the mixed complex, g'), 0, 5, 0.05, 0, (v) => fix(v, 2)), apply: mine },
        { ...ctl.log('K', L('K = [RS]²/([RR][SS])，随机配对是 4', 'K = [RS]²/([RR][SS]); random pairing gives 4'), 0.1, 1000, 4, (v) => num(v, v < 10 ? 2 : 0)), apply: mine },
        ctl.range('m', L('纯配体能给的最高 ee', 'Highest ee, with pure ligand'), 0.5, 1, 0.01, 1, (v) => pc(v, 0)),
      ],
      draw(s) {
        const o = { K: s.K, g: s.g, eemax: s.m }, xs = lin(0.001, 1, 200), b = M.ml2Beta(s.e, s.K), out = M.ml2Ee(s.e, o), line = s.m * s.e, r = M.ml2Rate(s.e, o);
        return {
          plots: [
            { title: L('产物的 ee 跟着配体的 ee 怎么变（虚线是“按比例”的直线）', 'Product ee against ligand ee (dashes: the proportional straight line)'), h: 290, x: [0, 100], y: [0, 105], xl: L('配体的 ee（%）', 'Ligand ee (%)'), yl: L('产物的 ee（%）', 'Product ee (%)'),
              series: [{ xs: [0, 100], ys: [0, 100 * s.m], c: 5, dash: true, label: L('直线：产物按比例', 'Straight line: product in proportion') }, { xs: xs.map((x) => 100 * x), ys: xs.map((x) => 100 * M.ml2Ee(x, o)), c: 1, w: 2.6, label: L('ML₂ 模型', 'ML₂ model') }],
              pts: [{ x: 100 * s.e, y: 100 * out, c: 1, r: 5 }], vlines: [{ x: 100 * s.e, c: 5 }] },
            { title: L('放大的代价：总速率和纯配体相比', 'The price of amplification: overall rate relative to pure ligand'), h: 210, x: [0, 100], xl: L('配体的 ee（%）', 'Ligand ee (%)'), yl: L('相对速率', 'Relative rate'), y: [0, Math.max(1.1, ...xs.map((x) => M.ml2Rate(x, o))) * 1.06],
              series: [{ xs: xs.map((x) => 100 * x), ys: xs.map((x) => M.ml2Rate(x, o)), c: 0, w: 2.2 }], pts: [{ x: 100 * s.e, y: r, c: 1, r: 5 }] },
          ],
          out: [
            [L('产物的 ee', 'Product ee'), pcs(out)],
            [L('按直线应该是', 'The straight line would give'), pcs(line)],
            ['β = [RS]/([RR] + [SS])', fix(b, 3)],
            [L('被混合型占住的金属', 'Metal tied up in the mixed complex'), pc(b / (1 + b))],
            [L('相对速率', 'Relative rate'), `${fix(r, 3)} ×`],
          ],
          note: s.e > 0.995 ? L('配体全纯时没有混合型配合物，三种情形都落在同一点。', 'With pure ligand there is no mixed complex, and all three cases meet at the same point.')
            : Math.abs(s.g - 1) < 0.03 ? L('混合型和纯的两种一样快时，三种配合物怎么分配都不要紧，产物就落在直线上。', 'When the mixed complex is as fast as the matched ones, how the metal is shared among the three does not matter and the product falls on the straight line.')
            : s.g < 1 ? L('混合型慢，等于把少数派配体成对收了起来，剩下干活的催化剂比投进去的配体更纯：产物高过直线。代价在下图：收起来的金属不出力，反应变慢。', 'A slow mixed complex locks the minority ligand away in pairs, so the catalyst left at work is purer than the ligand put in and the product rises above the line. The price is in the lower chart: the metal locked away does no work, and the reaction slows down.')
              : L('混合型快，大部分产物出自它，而它两只手都做一样多：产物低于直线。', 'A fast mixed complex makes most of the product, and it makes both hands equally, so the product falls below the line.'),
        };
      },
    };
  };
  // 委员会科学背景给的实验值：1995 年一组新生成的醇在第 1、2 轮和最后（第 5 轮）的 ee；2003 年第 3 轮的 ee 是“大于 99.5%”
  const SOAI = { s95: [[1, 0.55], [2, 0.87], [3, 0.88], [4, 0.9], [5, 0.9]], s03: [[1, 0.57], [2, 0.99], [3, 0.995]] }; // 委员会科学背景的图 7；2003 年第三轮写的是“> 99.5%”
  VIEWS.soai = () => {
    const mine = () => ({ pre: '' });
    return {
      ctl: [
        { ...ctl.seg('pre', L('起点', 'Starting point'), [['s95', L('1995 年：5%', '1995: 5%')], ['s03', L('2003 年：约 0.00005%', '2003: about 0.00005%')], ['chance', L('什么都不加：10²⁰ 个分子的随机偏差', 'Nothing added: chance among 10²⁰ molecules')]], 's95'),
          apply: (v) => ({ s95: { e0: 0.05, n: 6, runs: 5, K: 4, m: 0.92 }, s03: { e0: 5e-7, n: 60, runs: 3, K: 4, m: 1 }, chance: { e0: M.chanceEe(1e20), n: 60, runs: 6, K: 16, m: 1 } }[v]) },
        { ...ctl.log('K', L('挑剔程度 K（随机配对是 4）', 'Pairing preference K (random pairing is 4)'), 1, 100, 4, (v) => num(v, v < 10 ? 1 : 0)) },
        { ...ctl.log('n', L('每一轮池子长到几倍', 'Growth of the pool in each run'), 2, 1000, 6, (v) => `${num(v, v < 10 ? 1 : 0)} ×`), apply: mine },
        { ...ctl.range('runs', L('跑几轮', 'Number of runs'), 1, 8, 1, 5, (v) => fix(v, 0)), apply: mine },
        { ...ctl.log('e0', L('最初的 ee', 'Initial ee'), 1e-10, 0.5, 0.05, (v) => pcs(v)), apply: mine },
        ctl.range('m', L('纯催化剂能给的最高 ee', 'Highest ee, with pure catalyst'), 0.8, 1, 0.01, 0.92, (v) => pc(v, 0)),
      ],
      draw(s) {
        const o = { K: s.K, g: 0, eemax: s.m }, runs = M.autoRuns(s.e0, s.n, Math.round(s.runs), o), logy = s.e0 < 0.01, N = runs.length, p = M.autoExp(o);
        const xs = runs.flatMap((r, k) => r.us.map((u) => k + u)), ys = runs.flatMap((r) => r.es.map((e) => 100 * e)), exp = SOAI[s.pre] || [];
        const first = runs.findIndex((r) => r.made >= 0.9 * s.m);
        return {
          plots: [{ title: L('催化剂池的 ee（曲线）和每一轮新生成的醇的 ee（圆点）', 'ee of the catalyst pool (curve) and of the alcohol newly made in each run (dots)'), h: 310, x: [0, N + 0.15], ...(logy ? { logy: true, y: [Math.max(1e-9, 100 * s.e0 * 0.4), 200] } : { y: [0, 105] }), xticks: lin(0, N, N + 1), xl: L('第几轮', 'Run'), yl: 'ee (%)',
            series: [{ xs, ys, c: 0, w: 2.4, label: L('模型：催化剂池', 'Model: catalyst pool') }],
            pts: [...runs.map((r, k) => ({ x: k + 1, y: 100 * r.made, c: 1, r: 5 })), ...exp.map(([k, v]) => ({ x: k, y: 100 * v, c: 3, r: 6, open: true }))],
            legend: [{ c: 1, dot: true, t: L('模型：这一轮新生成的', 'Model: newly made in this run') }, ...(exp.length ? [{ c: 3, dot: true, t: s.pre === 's03' ? L('实验（空心圈）：57%、99%、大于 99.5%', 'Experiment (open circles): 57%, 99%, above 99.5%') : L('实验（空心圈）', 'Experiment (open circles)') }] : [])] }],
          out: [
            [L('每一轮新生成的醇的 ee', 'ee newly made in each run'), runs.map((r) => pcs(r.made)).join('，').replace(/，/g, L('，', ', '))],
            [L('ee 很小时按 nᵖ 长，p', 'While ee is small it grows as nᵖ, p'), fix(p, 2)],
            [L('接近最高值要跑', 'Runs to come close to the maximum'), first < 0 ? L(`多于 ${N} 轮`, `more than ${N}`) : L(`${first + 1} 轮`, String(first + 1))],
            [L('靠掷硬币得到这么大的偏差，大约要', 'Chance gives an excess this large among about'), `${num(1 / (s.e0 * s.e0), 0)} ${L('个分子', 'molecules')}`],
          ],
          note: s.pre === 's95' && s.K < 6 ? L(`K = ${num(s.K, 1)} 时，第一轮只到 ${pc(runs[0].made, 0)}，实验是 55%。把 K 往大里拖到 12 左右，前两轮就落到圆圈附近：真正的催化剂比“随机成对”挑剔得多。这只说明放大要有多强，不能说明催化剂长什么样。`, `With K = ${num(s.K, 1)} the first run reaches only ${pc(runs[0].made, 0)}, against 55% in the experiment. Drag K up to about 12 and the first two runs land near the circles: the real catalyst is far choosier than random pairs. That says how strong the amplification must be, not what the catalyst looks like.`)
            : s.pre === 's03' && runs[N - 1].made < 0.9 ? L(`起点这么低时，K = ${num(s.K, 1)} 跑三轮只到 ${pcs(runs[N - 1].made)}，实验是大于 99.5%。把 K 拖到 16，第三轮就够了，可是第一轮只有约 0.2%，实验已经是 57%；要连第一轮也对上，K 得到 60 左右。`, `From so low a start, three runs with K = ${num(s.K, 1)} reach only ${pcs(runs[N - 1].made)}, against more than 99.5% in the experiment. With K at 16 the third run gets there, but the first gives only about 0.2% where the experiment already had 57%; to match the first run as well, K has to be about 60.`)
              : p <= 0 ? L('放大指数不大于 0：催化剂的不完美每一轮都在磨损 ee，跑多少轮都不会变纯。', 'The exponent is not above zero: the catalyst’s imperfection wears the ee down in every run, and no number of runs makes it purer.')
                : L('ee 很小时在对数图上是一条直线，每一轮乘上同一个倍数；接近最高值才弯下来。起点低多少个数量级，就多跑几轮。', 'While the ee is small it climbs as a straight line on the log chart, multiplied by the same factor in every run, and bends over only near the maximum. A start lower by orders of magnitude just takes a few more runs.'),
        };
      },
    };
  };
  // ── 镧钪氢化物一条：T_c 的估算，和论文里的压强–温度点 ──────────────────────────────────
  VIEWS.allendynes = () => {
    const mine = () => ({ pre: '' });
    return {
      ctl: [
        { ...ctl.seg('pre', L('用论文算出的参数（250 GPa）', 'Parameters computed in the paper (250 GPa)'), M.HYD_CALC.map((c) => [c.id, c.name]), 'lasch10'), apply: (v) => { const c = M.HYD_CALC.find((x) => x.id === v); return { lam: c.lam, w: c.wlog, mu: 0.1 }; } },
        { ...ctl.range('lam', L('电声耦合强度 λ', 'Electron–phonon coupling λ'), 0.3, 4, 0.01, 2.83, (v) => fix(v, 2)), apply: mine },
        { ...ctl.range('w', L('平均声子频率（K）', 'Mean phonon frequency (K)'), 50, 2500, 0.1, 1199.9, (v) => `${num(v, 0)} K`), apply: mine },
        { ...ctl.range('mu', L('库仑赝势 μ*', 'Coulomb pseudopotential μ*'), 0.05, 0.2, 0.005, 0.1, (v) => fix(v, 3)), apply: mine },
        ctl.range('h', L('耦合里来自氢振动的份额 h', 'Share of the coupling from hydrogen vibrations, h'), 0, 1, 0.05, 1, (v) => fix(v, 2)),
      ],
      draw(s) {
        const ls = lin(0.3, 4, 150), k = M.isoScale(s.h), T = M.adTc(s.lam, s.w, s.mu, true), T0 = M.adTc(s.lam, s.w, s.mu), c = M.HYD_CALC.find((x) => x.id === s.pre);
        const top = Math.max(300, ...ls.map((l) => M.adTc(l, s.w, s.mu, true))) * 1.08;
        return {
          plots: [{ title: L('T_c 随耦合强度变（两条都带强耦合因子 f₁）', 'T_c against coupling strength (both with the strong-coupling factor f₁)'), h: 300, x: [0.3, 4], y: [0, top], xl: 'λ', yl: 'T_c (K)',
            hlines: [{ y: 273.15, c: 5 }], texts: [{ x: 0.36, y: 273.15 + top * 0.015, t: '0 °C', anchor: 'start', c: 5 }],
            series: [{ xs: ls, ys: ls.map((l) => M.adTc(l, s.w, s.mu, true)), c: 1, w: 2.6, label: L('氢', 'Hydrogen') }, { xs: ls, ys: ls.map((l) => k * M.adTc(l, s.w, s.mu, true)), c: 2, w: 2.2, dash: true, label: L('全部换成氘', 'All replaced by deuterium') }],
            pts: [{ x: s.lam, y: T, c: 1, r: 5 }, { x: s.lam, y: k * T, c: 2, r: 5 }] }],
          out: [
            [L('T_c，不带 f₁ / 带 f₁', 'T_c without f₁ / with f₁'), `${fix(T0, 0)} K / ${fix(T, 0)} K`],
            [L('换成氘之后（带 f₁）', 'After deuteration (with f₁)'), `${fix(k * T, 0)} K`],
            [L('同位素指数 α = h/2', 'Isotope exponent α = h/2'), fix(s.h / 2, 3)],
            [L('按 α 从实验的 272 K 推算氘的 T_c', 'Deuterium T_c predicted from the measured 272 K'), `${fix(272 * k, 0)} K`],
            ...(c ? [[L('论文用同一组参数：不修正 / 带 f₁f₂ / 解 Eliashberg 方程', 'Paper, same parameters: uncorrected / with f₁f₂ / Eliashberg equations'), `${c.tc} / ${c.tcf} / ${c.me} K`]] : []),
          ],
          note: s.h > 0.9 ? L('如果全靠氢的振动，换成氘应该降到 192 K 左右（乘 0.707）。Wu 等人在约 250 GPa 量到的是 272 K → 222 K，α 约 0.3。把 h 调到 0.6 就对上了。如果含氘的样品结构和成分都与含氢的相近，这就说明参与配对的不只是氢的简谐振动；可那个样品没有做成 X 射线衍射，这一点还没有确认。', 'If hydrogen vibrations did everything, deuterium should bring T_c down to about 192 K (a factor of 0.707). Wu and co-workers measured 272 K → 222 K at about 250 GPa, α about 0.3. Set h to 0.6 and the two agree. If the deuterium sample has much the same structure and composition as the hydrogen one, harmonic motion of hydrogen alone does not account for the pairing; no X-ray pattern could be taken of that sample, so this is unconfirmed.')
            : L('这条公式在 λ 大于 1.5 左右时偏低，论文因此另外直接解了 Migdal–Eliashberg 方程（读数最后一行的第三个数）。', 'The formula runs low once λ exceeds about 1.5, so the paper also solves the Migdal–Eliashberg equations directly (the third number in the last readout).'),
        };
      },
    };
  };
  VIEWS.hydridept = () => {
    const P = M.HYD_PT, gap = Math.max(...P.song.filter((r) => r[3]).map((r) => r[2] - r[3]));
    const SETS = [
      ['sw', L('Song 等：升温读数', 'Song et al.: on warming'), 3, false, [...P.song, ...P.songLow].map((r) => [r[1], r[2]])],
      ['sc', L('Song 等：降温读数', 'Song et al.: on cooling'), 3, true, P.song.filter((r) => r[3]).map((r) => [r[1], r[3]])],
      ['wu', L('Wu 等', 'Wu et al.'), 2, false, P.wu.map((r) => [r[1], r[2]])],
      ['du', L('Du 等：起点', 'Du et al.: onset'), 1, false, P.du.map((r) => [(r[1] + r[2]) / 2, r[3]])],
      ['dz', L('Du 等：电阻归零', 'Du et al.: zero resistance'), 1, true, P.du.filter((r) => r[5]).map((r) => [(r[1] + r[2]) / 2, r[5]])],
      ['la', L('不加钪的 LaH₁₀（对照）', 'LaH₁₀ without scandium (control)'), 5, false, [...P.songLaH10, ...P.wuLaH10].map((r) => [r[1], r[2]])],
      ['pr', L('2024 年的计算预言', 'The 2024 prediction'), 4, true, P.pred],
    ];
    return {
      ctl: [ctl.checks('show', L('显示哪些数据', 'Data to show'), SETS.map(([k, t]) => [k, t]), ['sw', 'wu', 'du', 'la'])],
      draw(s) {
        const on = SETS.filter((x) => s.show.includes(x[0])), exp = on.filter((x) => ['sw', 'sc', 'wu', 'du'].includes(x[0])).flatMap((x) => x[4].map((p) => p[1]));
        return {
          plots: [{ title: L('论文公开的数据：每个点是一个样品在一个压强下的转变温度', 'Data published with the papers: each point is one sample’s transition temperature at one pressure'), h: 340, x: [160, 280], y: [195, 340], xl: L('压强（GPa）', 'Pressure (GPa)'), yl: L('转变温度（K）', 'Transition temperature (K)'),
            hlines: [{ y: 273.15, c: 5 }], texts: [{ x: 162, y: 275.5, t: '0 °C', anchor: 'start', c: 5 }],
            pts: on.flatMap(([, , c, open, d]) => d.map(([x, y]) => ({ x, y, c, open, r: 4.6 }))),
            legend: on.map(([, t, c, open]) => ({ c, dot: true, t: open ? `${t}${L('（空心）', ' (open)')}` : t })) }],
          out: [
            [L('选中的超导起点（不含对照和预言）', 'Selected onsets (without controls and prediction)'), exp.length ? `${fix(Math.min(...exp), 0)}–${fix(Math.max(...exp), 0)} K` : '—'],
            [L('同一个样品升温和降温的读数最多差', 'Largest gap between warming and cooling of one sample'), `${fix(gap, 0)} K`],
            [L('250 GPa 等于', '250 GPa equals'), `${fix((250 * M.ATM_PER_GPA) / 1e6, 2)} × 10⁶ atm`],
          ],
          note: L('升温和降温的读数差这么多，是因为温度计贴不到样品上：升温时样品跟不上温度计，读数偏高；降温时反过来。真正的转变温度应该在两组点之间。Du 等人把温度计贴在垫片上，同一个样品升降温只差约 0.25 K。左边 250 K 上下的三个点是 Song 等人在 183–195 GPa 做的镧钪样品，和不加钪的差不多。', 'Warming and cooling differ this much because the thermometer cannot touch the sample: on warming the sample lags behind the thermometer and the reading comes out high, on cooling the reverse. The true transition should lie between the two sets of points. Du and co-workers fixed a sensor to the gasket, and one of their samples showed only about 0.25 K between cooling and warming. The three points near 250 K on the left are lanthanum–scandium samples that Song and co-workers made at 183–195 GPa; they are hardly better than LaH₁₀ without scandium.'),
        };
      },
    };
  };
  // ── 被更正的结论一条：电阻校正，和交流电解的波形 ───────────────────────────────────────
  VIEWS.irfix = () => {
    const WIN = { lo: [0.02, 0.1], mid: [0.1, 0.4], hi: [0.4, 1] }, I0 = 1e-4;
    return {
      ctl: [
        ctl.seg('corr', L('场中的数据用哪个电阻校正', 'Which resistance corrects the in-field data'), [['zero', L('零场的电阻（常见做法）', 'The zero-field one (common practice)')], ['field', L('场中实测的电阻', 'The one measured in the field')], ['none', L('不校正', 'None')]], 'zero'),
        ctl.range('dR', L('磁场让电阻下降（Ω）', 'Drop in resistance in the field (Ω)'), 0, 60, 1, 32, (v) => `${fix(v, 0)} Ω`),
        ctl.range('R0', L('零场时的串联电阻（Ω）', 'Series resistance at zero field (Ω)'), 60, 300, 5, 150, (v) => `${fix(v, 0)} Ω`),
        ctl.range('A', L('真实的 Tafel 斜率（mV/dec）', 'True Tafel slope (mV/dec)'), 30, 150, 1, 88, (v) => `${fix(v, 0)} mV/dec`),
        ctl.seg('win', L('在哪一段电流里拟合（mA）', 'Current range used for the fit (mA)'), Object.entries(WIN).map(([k, [a, b]]) => [k, `${a}–${b}`]), 'mid'),
      ],
      draw(s) {
        const RH = s.R0 - s.dR, used = { zero: s.R0, field: RH, none: 0 }[s.corr], [i1, i2] = WIN[s.win], is = lin(-2.2, 0.1, 160).map((x) => 10 ** x);
        const after = (i) => M.tafelE(i, s.A, I0, RH - used), before = (i) => M.tafelE(i, s.A, I0, s.corr === 'none' ? s.R0 : 0);
        const sB = M.fitTafel(before, i1, i2), sA = M.fitTafel(after, i1, i2), E = M.tafelE(i2, s.A, I0, s.R0), iH = M.tafelI(E, s.A, I0, RH), Es = lin(150, M.tafelE(1.05, s.A, I0, s.R0), 160);
        return {
          plots: [
            { title: L('校正以后的 Tafel 图：两条线本来应该重合', 'Tafel plot after correction: the two lines ought to coincide'), h: 280, x: [0.0065, 1.25], logx: true, xl: L('电流 i（mA，对数轴）', 'Current i (mA, log axis)'), yl: L('过电势（mV）', 'Overpotential (mV)'), xticks: [0.01, 0.1, 1],
              bands: [{ x0: i1, x1: i2, c: 5, op: 0.14 }],
              series: [{ xs: is, ys: is.map(before), c: 0, w: 2.4, label: L('没有磁场', 'No field') }, { xs: is, ys: is.map(after), c: 1, w: 2.4, dash: true, label: L('加磁场', 'In the field') }] },
            { title: L('原始的电流–电势曲线：加磁场以后电流确实变大了', 'Raw current–potential curves: the current does rise in the field'), h: 230, x: [Es[0], Es[Es.length - 1]], y: [0, 1.1], xl: L('过电势（mV，未校正）', 'Overpotential (mV, uncorrected)'), yl: 'i (mA)',
              series: [{ xs: Es, ys: Es.map((e) => M.tafelI(e, s.A, I0, s.R0)), c: 0, w: 2.2 }, { xs: Es, ys: Es.map((e) => M.tafelI(e, s.A, I0, RH)), c: 1, w: 2.2, dash: true }],
              vlines: [{ x: E, c: 5 }], pts: [{ x: E, y: i2, c: 0, r: 4.5 }, { x: E, y: iH, c: 1, r: 4.5 }] },
          ],
          out: [
            [L('表观 Tafel 斜率：没有磁场', 'Apparent Tafel slope: no field'), `${fix(sB, 1)} mV/dec`],
            [L('表观 Tafel 斜率：加磁场', 'Apparent Tafel slope: in the field'), `${fix(sA, 1)} mV/dec`],
            [L('反应本身的斜率（两种情况都一样）', 'Slope of the reaction itself (the same in both)'), `${fix(s.A, 0)} mV/dec`],
            [L(`固定电势下电流变大（从 ${i2} mA 起）`, `Rise in current at fixed potential (from ${i2} mA)`), `${fix(100 * (iH / i2 - 1), 1)}%`],
            [L('这个电流下少掉的压降 i·ΔR', 'Voltage drop saved at this current, i·ΔR'), `${fix(i2 * s.dR, 1)} mV`],
          ],
          note: s.dR === 0 ? L('电阻不随磁场变，两条线重合，电流也不变。', 'If the resistance does not change with the field, the lines coincide and so do the currents.')
            : s.corr === 'zero' ? L('磁场让导电层的电阻变小，数据却按原来的大电阻去扣：扣多了 i·ΔR，电流越大扣得越多，直线被压弯，斜率看着变小，像是催化剂变好了。反应动力学一点没动。', 'The field lowers the resistance of the conducting layer, but the data are corrected with the old, larger value. Too much is subtracted, by i·ΔR, and more so at higher current: the line is bent down and the slope looks smaller, as if the catalyst had improved. The kinetics have not moved at all.')
              : s.corr === 'field' ? L('用同一个磁场下量到的电阻去扣，两条线重合，“磁场效应”消失。', 'Correct with the resistance measured in the same field and the two lines coincide: the "field effect" is gone.')
                : L('完全不校正时两条线都是弯的，拟合出的斜率混进了电阻，不能当动力学参数用。', 'With no correction both lines are curved, and the fitted slopes contain resistance: they cannot be used as kinetic parameters.'),
        };
      },
    };
  };
  VIEWS.waveform = () => ({
    ctl: [
      ctl.log('r', L('第二步和第一步的速率比 r = k₂/k₁', 'Rate ratio of the second step to the first, r = k₂/k₁'), 0.01, 3, 0.2, (v) => num(v, 3)),
      ctl.range('duty', L('电流开着的时间占比', 'Share of the time the current is on'), 0.1, 1, 0.05, 0.5, (v) => pc(v, 0)),
      ctl.log('f', L('开关的频率（每单位时间几次）', 'Switching frequency (per unit of time)'), 0.2, 50, 1, (v) => num(v, 2)),
    ],
    draw(s) {
      const tb = M.seqTauBest(s.r), T = (tb * 1.9) / s.duty, ts = lin(0, T, 420), tau = ts.map((t) => M.dutyTau(t, s.f, s.duty)), best = M.seqBest(s.r), taus = lin(0, T * s.duty, 200);
      return {
        plots: [
          { title: L('中间产物 B 随时间：开开关关只是让一切变慢', 'Intermediate B against time: switching only slows everything down'), h: 240, x: [0, T], y: [0, 1.02], xl: L('真实时间 t（k₁t）', 'Real time t (k₁t)'), yl: L('B 的产率', 'Yield of B'),
            series: [{ xs: ts, ys: ts.map((t) => M.seqB(t, s.r)), c: 0, w: 2.2, label: L('一直开着（直流）', 'Always on (steady current)') }, { xs: ts, ys: tau.map((x) => M.seqB(x, s.r)), c: 1, w: 2.4, label: L('一会儿开一会儿关', 'Switched on and off') }], hlines: [{ y: best, c: 5 }] },
          { title: L('B 的产率对 A 的转化率：两条线完全重合', 'Yield of B against conversion of A: the two lines coincide exactly'), h: 230, x: [0, 100], y: [0, 1.02], xl: L('A 的转化率（%）', 'Conversion of A (%)'), yl: L('B 的产率', 'Yield of B'),
            series: [{ xs: taus.map((x) => 100 * (1 - M.seqA(x))), ys: taus.map((x) => M.seqB(x, s.r)), c: 0, w: 3.4 }, { xs: tau.map((x) => 100 * (1 - M.seqA(x))), ys: tau.map((x) => M.seqB(x, s.r)), c: 1, w: 2.2, dash: true }], pts: [{ x: 100 * (1 - M.seqA(tb)), y: best, c: 1, r: 5 }] },
        ],
        out: [
          [L('B 的最高产率（两种电流都一样）', 'Best yield of B (the same for both)'), pc(best)],
          [L('一直开着，到最高点要', 'Always on, time to the best point'), fix(tb, 2)],
          [L('开开关关，平均要', 'Switched, time on average'), fix(tb / s.duty, 2)],
        ],
        note: L('只要波形对两步反应一视同仁，它就只改变等多久，改变不了最高产率。能改变产率的是速率比 r，也就是浓度、酸碱、溶剂这些化学条件。那篇论文里起作用的是一点没被注意到的碱。', 'As long as the waveform treats both steps alike, it changes only how long you wait, never the best yield. What changes the yield is the ratio r, that is chemistry: concentration, acid and base, solvent. In the paper in question it was a little unnoticed base.'),
      };
    },
  });
  // ── FeMoco 一条：七个铁的自旋排法，和量子资源估算 ─────────────────────────────────────
  VIEWS.fespins = () => {
    const iso = M.feIsomers();
    // 平面示意：Fe1 在左，Fe2–4、Fe5–7 各一个三角，Mo 在右
    const XY = { 1: [90, 150], 2: [262, 48], 3: [300, 172], 4: [232, 262], 6: [452, 48], 7: [490, 172], 5: [422, 262], Mo: [636, 150] };
    const picture = (down) => `<svg class="nw-fesvg" viewBox="0 0 720 316" role="img" aria-label="${esc(L(`朝下的铁：${down.join('、')}`, `Irons pointing down: ${down.join(', ')}`))}">
      ${[5, 6, 7].map((k) => `<line class="nw-fe-mo" x1="${XY[k][0]}" y1="${XY[k][1]}" x2="${XY.Mo[0]}" y2="${XY.Mo[1]}"/>`).join('')}
      ${M.FE_PAIRS.map(([a, b]) => `<line class="nw-fe-b${down.includes(a) !== down.includes(b) ? ' is-anti' : ''}" x1="${XY[a][0]}" y1="${XY[a][1]}" x2="${XY[b][0]}" y2="${XY[b][1]}"/>`).join('')}
      <circle class="nw-fe-moc" cx="${XY.Mo[0]}" cy="${XY.Mo[1]}" r="24"/><text class="nw-fe-t" x="${XY.Mo[0]}" y="${XY.Mo[1] + 5}" text-anchor="middle">Mo</text>
      ${[1, 2, 3, 4, 5, 6, 7].map((k) => { const [x, y] = XY[k], d = down.includes(k), s = d ? 1 : -1; return `<g class="nw-fe${d ? ' is-down' : ''}"><circle cx="${x}" cy="${y}" r="27"/><path d="M${x + 11} ${y - 13 * s}V${y + 13 * s}M${x + 5} ${y + 6 * s}L${x + 11} ${y + 13 * s}L${x + 17} ${y + 6 * s}"/><text class="nw-fe-t" x="${x - 6}" y="${y + 5}" text-anchor="middle">${k}</text></g>`; }).join('')}
    </svg><ul class="sp-legend"><li><i class="sp-key sp-c1"></i>${esc(L('隔着硫相邻、方向相反（12 对里越多越好，如果只看这一条）', 'Neighbours across a sulfur, pointing opposite ways (the more of the 12 the better, by this rule alone)'))}</li><li><i class="sp-key sp-c5 is-dash"></i>${esc(L('相邻、方向相同', 'Neighbours pointing the same way'))}</li></ul>`;
    const bars = (rows, xl, fmt, max, sel) => { const W = 720, h = 24, l = 116, H = 10 + rows.length * h + 34, sx = (v) => l + ((W - l - 70) * v) / max;
      return `<svg class="sp-plot" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(xl)}">${rows.map((r, i) => `<text class="sp-rowl" x="${l - 8}" y="${10 + i * h + 14}" text-anchor="end">${esc(r[0])}</text><rect class="sp-bar sp-c${r[2] === sel ? 1 : 0}" x="${l}" y="${10 + i * h + 3}" width="${Math.max(1.5, sx(r[1]) - l).toFixed(1)}" height="15" rx="2"/><text class="sp-lbl" x="${(sx(r[1]) + 6).toFixed(1)}" y="${10 + i * h + 15}">${esc(fmt(r[1]))}</text>`).join('')}<text class="sp-axis" x="${(l + W - 70) / 2}" y="${H - 8}" text-anchor="middle">${esc(xl)}</text></svg>`; };
    const cache = new Map(), winners = (v) => { const k = v.toFixed(2); if (!cache.has(k)) cache.set(k, M.feWinners(v)); return cache.get(k); };
    return {
      ctl: [
        { ...ctl.seg('set', L('论文正文里的几种排法（数字是朝下的三个铁）', 'Arrangements from the paper’s main text (the digits are the three irons pointing down)'), [['235', 'BS7-235'], ['346', 'BS7-346'], ['237', 'BS8-237'], ['236', 'BS8-236'], ['146', 'BS10-146']], '235'), apply: (v) => ({ pick: v }) },
        { ...ctl.select('pick', L('或者从全部 35 种里挑', 'Or pick any of the 35'), iso.fams.flatMap((f) => f.members.map((m) => [m, `${f.name}-${m}`])), '235'), apply: (v) => ({ set: v }) },
        ctl.range('spread', L('每一对耦合偏离平均值多少（标准差）', 'How far each coupling strays from the average (standard deviation)'), 0, 1.5, 0.05, 0, (v) => fix(v, 2)),
      ],
      draw(s) {
        const it = iso.all.find((x) => x.key === s.set), w = winners(s.spread), top = [...w].sort((a, b) => b.share - a.share)[0];
        return {
          plots: [
            { html: `<p class="sp-plot-t">${esc(L('七个铁和隔着硫相邻的 12 对（平面示意，不按比例）', 'The seven irons and the 12 pairs joined through a sulfur (flat sketch, not to scale)'))}</p>${picture(it.down)}` },
            { html: `<p class="sp-plot-t">${esc(s.spread > 0 ? L('抽 400 组随机耦合，每一家当上最低能量的次数占比', 'Share of 400 random sets of couplings in which each family has the lowest energy') : L('十个家族各有几对方向相反的邻居', 'Number of opposite neighbours in each of the ten families'))}</p>${bars(w.map((f) => [f.name, s.spread > 0 ? f.share : f.anti, f.id]), s.spread > 0 ? L('占比', 'Share') : L('方向相反的邻居（共 12 对）', 'Opposite neighbours (out of 12)'), (v) => (s.spread > 0 ? pc(v, 0) : fix(v, 0)), s.spread > 0 ? 1 : 12, it.fam.id)}` },
          ],
          out: [
            [L('现在的排法', 'This arrangement'), `${it.fam.name}-${it.key}`],
            [L('方向相反的相邻对', 'Opposite neighbouring pairs'), `${it.anti} / 12`],
            [L('排法 C(7,3) / 家族', 'Arrangements C(7,3) / families'), `${iso.all.length} / ${iso.fams.length}`],
            [L('再乘电子的放法 18 × 5³', 'Times the ways to place the electrons, 18 × 5³'), (iso.all.length * 18 * 125).toLocaleString('en-US')],
          ],
          note: s.spread > 0 ? L(`耦合不再一样强时，“数邻居”选出来的赢家就不保险了：这里 ${top.name} 只在 ${pc(top.share, 0)} 的抽样里最低。这是玩具，不是论文的计算；论文里决定高低的还有电子在铁之间的离域。`, `Once the couplings differ, counting neighbours no longer picks a safe winner: here ${top.name} is lowest in only ${pc(top.share, 0)} of the draws. This is a toy, not the paper’s calculation, in which the delocalisation of electrons between irons also decides the order.`)
            : L('如果十二对耦合一样强，BS7 赢，因为它有 9 对邻居方向相反。论文用高精度方法算下来，BS8 和 BS7 在误差内打平。把耦合的离散度往右拖，看这条简单规则怎么失效。', 'If all twelve couplings were equal, BS7 would win, with nine opposite neighbours. In the paper’s accurate calculations BS8 ties with BS7 within the error. Drag the spread to the right to see this simple rule fail.'),
        };
      },
    };
  };
  const QNAME = { trotter: 'Trotter', sf: L('单分解', 'single factorisation'), df: L('双分解', 'double factorisation'), thc: 'THC', sdf: L('对称压缩 DF', 'symmetry-compressed DF'), sthc: L('对称压缩 THC', 'symmetry-compressed THC'), sa: L('谱放大', 'spectral amplification'), dense: L('更密的表面码', 'denser surface code'), cat: L('猫态比特', 'cat qubits') };
  // 作图组件给点加标注时只避开别的字，不避开别的点。这张图的点挤，所以自己放：右、左、上、下，取第一个谁都不压的位置
  const beside = (pts) => (sx, sy, box) => {
    const dots = pts.map((p) => [sx(p.x), sy(p.y)]), put = [];
    const clash = ([l, t, r, b]) => l < box.l + 3 || r > box.r - 3 || t < box.t + 3 || b > box.b - 3 || dots.some(([X, Y]) => X + 6.5 > l && X - 6.5 < r && Y + 6.5 > t && Y - 6.5 < b) || put.some((q) => q[0] < r && l < q[2] && q[1] < b && t < q[3]);
    return pts.map((p, i) => {
      const [X, Y] = dots[i], w = [...p.t].reduce((a, ch) => a + (ch.charCodeAt(0) > 0x2e7f ? 12.5 : 7), 0);
      const spots = [[X + 10, Y + 4, 'start', 0], [X - 10, Y + 4, 'end', 1], [X, Y - 11, 'middle', 0.5], [X + 8, Y - 11, 'end', 1], [X - 8, Y - 11, 'start', 0], [X, Y + 19, 'middle', 0.5], [X + 8, Y + 19, 'end', 1], [X - 8, Y + 19, 'start', 0]].map(([x, y, a, f]) => ({ x, y, a, b: [x - f * w, y - 11, x + (1 - f) * w, y + 4] }));
      const s = spots.find((c) => !clash(c.b)) || spots[3];
      put.push(s.b);
      return `<text class="sp-lbl sp-c${p.c}" x="${s.x.toFixed(1)}" y="${s.y.toFixed(1)}" text-anchor="${s.a}">${K.svgRich(p.t)}</text>`;
    }).join('');
  };
  VIEWS.qcost = () => ({
    ctl: [
      ctl.seg('q', L('看哪一个量', 'Quantity'), [['tof', L('Toffoli 门的个数', 'Toffoli gates')], ['lq', L('逻辑量子比特', 'Logical qubits')], ['pq', L('物理量子比特', 'Physical qubits')], ['h', L('要跑多久', 'Run time')]], 'tof'),
      ctl.seg('m', L('哪个模型', 'Model'), [['76', L('76 个轨道（这次算的）', '76 orbitals (the one computed here)')], ['54', L('54 个轨道（2017 年的旧模型）', '54 orbitals (the older 2017 model)')]], '76'),
      { ...ctl.log('us', L('假设每个 Toffoli 门用多少微秒', 'Assumed time per Toffoli gate (μs)'), 1, 1000, 31, (v) => `${num(v, 0)} μs`), show: (s) => s.q === 'h' },
    ],
    draw(s) {
      const val = (d) => (s.q === 'h' ? d.tof && M.gateHours(d.tof, s.us) : d[s.q]), rows = M.QRES.filter((d) => d.m === s.m && val(d)), ys = rows.map(val), first = rows[0], last = rows.reduce((a, b) => (val(b) < val(a) ? b : a));
      const three = (v) => (v >= 100 ? num(v, 0) : fix(v, v >= 10 ? 1 : 2)), dur = (h) => (h < 1 ? `${three(60 * h)} ${L('分钟', 'min')}` : h < 48 ? `${three(h)} ${L('小时', 'h')}` : h < 24 * 365 ? `${three(h / 24)} ${L('天', 'days')}` : `${three(h / 8766)} ${L('年', 'years')}`), show = (v) => (s.q === 'h' ? dur(v) : num(v, 0));
      const tag = rows.map((d) => ({ x: d.y, y: val(d), c: d.pre ? 4 : 0, t: `${QNAME[d.id]}${L('：', ': ')}${show(val(d))}` }));
      const cls = s.q === 'h' && s.m === '76', hi = Math.max(...ys, cls ? 1.75 : 0), lo = Math.min(...ys, cls ? 1.75 : Infinity); // 105 分钟是 76 轨道模型的
      return {
        plots: [{ title: { tof: L('相位估计一次要多少个 Toffoli 门', 'Toffoli gates for one phase estimation'), lq: L('要多少个逻辑量子比特', 'Logical qubits needed'), pq: L('要多少个物理量子比特（各篇的硬件假设不同）', 'Physical qubits needed (each paper assumes different hardware)'), h: cls ? L('把门数换成时间（金线：经典计算机的 105 分钟）', 'Gates turned into time (gold line: 105 minutes on a classical machine)') : L('把门数换成时间', 'Gates turned into time') }[s.q],
          h: 320, x: [2016, 2028], y: [lo / 6, hi * 12], logy: true, xl: L('年份', 'Year'), yl: { tof: L('门数', 'Gates'), lq: L('个数', 'Number'), pq: L('个数', 'Number'), h: L('小时', 'Hours') }[s.q], xticks: [2016, 2018, 2020, 2022, 2024, 2026, 2028], xfmt: (v) => String(v),
          hlines: cls ? [{ y: 1.75, c: 1, dash: false }] : [], pts: rows.map((d) => ({ x: d.y, y: val(d), c: d.pre ? 4 : 0, open: d.pre, r: 5.5 })), extra: beside(tag),
          legend: [{ c: 0, dot: true, t: L('同行评议论文里的估算', 'Estimates in peer-reviewed papers') }, ...(rows.some((d) => d.pre) ? [{ c: 4, dot: true, t: L('预印本（空心）', 'Preprints (open)') }] : [])] }],
        out: [
          [L('最早的估算', 'Earliest estimate'), `${show(val(first))}（${Math.floor(first.y)}）`.replace(/[（）]/g, (c) => L(c, c === '（' ? ' (' : ')'))],
          [L('最低的估算', 'Lowest estimate'), `${show(val(last))}（${Math.floor(last.y)}）`.replace(/[（）]/g, (c) => L(c, c === '（' ? ' (' : ')'))],
          ...(val(first) / val(last) > 1.5 ? [[L('最早的是最低的几倍', 'Earliest over lowest'), `${num(val(first) / val(last), val(first) / val(last) < 10 ? 1 : 0)} ×`]] : []),
          ...(cls ? [[L('想在 105 分钟里跑完 9.99 × 10⁸ 个门，每个门最多', 'To finish 9.99 × 10⁸ gates in 105 minutes, each may take at most'), `${fix((105 * 60 * 1e6) / 9.99e8, 1)} μs`]] : []),
        ],
        note: s.q === 'h' ? L('31 μs 是从 PRX 论文自己的数反推的：9.99 × 10⁸ 个门、8.6 小时。这里假设门一个接一个地做；真正的机器还不存在。', 'The 31 μs is worked back from the PRX paper’s own numbers: 9.99 × 10⁸ gates in 8.6 hours. The chart assumes gates run one after another; the machine itself does not exist yet.')
          : s.q === 'pq' ? L('最低的估算只有最早的六百分之一左右，但各篇假设的硬件不一样：最低的那几个数假设一种“比特翻转可以忽略”的猫态比特，目前没有机器做到这个规模。', 'The lowest estimate is about 600 times below the earliest, but the papers assume different hardware: the lowest numbers assume cat qubits whose bit flips are negligible, and no machine of that scale exists.')
            : s.q === 'lq' ? (s.m === '54' ? L('逻辑比特没有一路变少：2017 年的办法只要 111 个，代价是 5 × 10¹³ 个门。后来的办法用几千个比特换来少得多的门，最近才又回到一千出头。', 'Logical qubits have not simply fallen. The 2017 method needs only 111 but pays with 5 × 10¹³ gates; later methods spend thousands of qubits to save gates, and only recently has the number come back to just over a thousand.')
              : L('逻辑比特从三千多降到一千多。一个逻辑比特要用许多个物理比特来保护，所以下一个按钮里的数大得多。', 'Logical qubits fell from over 3,000 to under 1,500. Each is protected by many physical ones, which is why the numbers behind the next button are so much larger.'))
              : s.m === '54' ? L('从 2017 年到 2025 年，同一个小模型需要的门少了约 15 万倍，全是算法的进步：这样的机器一台都还没有造出来。', 'From 2017 to 2025 the gates needed for the same small model fell about 150,000-fold, all of it progress in algorithms: no such machine has been built.')
                : L('从 2019 年到 2025 年少了约 120 倍，全是算法的进步：这样的机器一台都还没有造出来。猫态比特那篇的门数反而多一些，它省的是物理比特。', 'Down about 120-fold from 2019 to 2025, all of it progress in algorithms: no such machine has been built. The cat-qubit paper needs more gates, not fewer; what it saves is physical qubits.'),
      };
    },
  });
  // ── 十个势考水一条：偶极是帮忙还是抵消，和六门考试的成绩 ─────────────────────────────────
  VIEWS.waterdip = () => {
    const N = 24, S = 8, PUB = [...M.WATER.filter((w) => w.R), { id: 'mbpol', name: 'MB-pol', ...M.WATER_REF.mbpol }], P = (id) => PUB.find((w) => w.id === id);
    const add = (vs) => vs.reduce((a, v) => [a[0] + v[0], a[1] + v[1], a[2] + v[2]], [0, 0, 0]), cache = new Map();
    const ends = (u) => { const k = u.toFixed(2); if (!cache.has(k)) cache.set(k, Array.from({ length: 200 }, (_, i) => add(M.dipoleChain(u, N, 1000 + i)))); return cache.get(k); };
    const arrow = (x, y, dx, dy, cls) => { const l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l, h = Math.min(8, l * 0.55), bx = x + dx - ux * h, by = y + dy - uy * h; return `<g class="nw-dp-a ${cls}"><line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}"/><path d="M${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)}L${(bx - uy * h * 0.5).toFixed(1)} ${(by + ux * h * 0.5).toFixed(1)}L${(bx + uy * h * 0.5).toFixed(1)} ${(by - ux * h * 0.5).toFixed(1)}Z"/></g>`; };
    // 左：24 个分子按顺序连成蛇形，箭头是偶极在纸面上的投影；右：同样的箭头首尾相接，小点是另外 200 次抽样的终点
    const picture = (u, seed) => {
      const vs = M.dipoleChain(u, N, seed), M3 = add(vs), at = (i) => { const r = Math.floor(i / 8), k = i % 8; return [38 + 47 * (r % 2 ? 7 - k : k), 78 + 80 * r]; }, cx = 566, cy = 164;
      let x = cx, y = cy, d = `M${cx} ${cy}`; for (const v of vs) { x += S * v[0]; y -= S * v[2]; d += `L${x.toFixed(1)} ${y.toFixed(1)}`; }
      return `<svg class="nw-dpsvg" viewBox="0 0 720 312" role="img" aria-label="${esc(L('24 个水分子的偶极，和它们加起来的总和', 'The dipoles of 24 water molecules and their sum'))}">
        <text class="nw-dp-t" x="14" y="24">${esc(L('24 个分子的偶极（金色：和总和同一边）', '24 molecular dipoles (gold: on the side of the sum)'))}</text><text class="nw-dp-t" x="418" y="24">${esc(L('首尾相接：金色粗箭头是总和', 'Joined head to tail: the thick gold arrow is the sum'))}</text>
        <path class="nw-dp-link" d="${vs.map((_, i) => `${i ? 'L' : 'M'}${at(i).join(' ')}`).join('')}"/>
        ${vs.map((v, i) => { const [ax, ay] = at(i), L2 = 19; return arrow(ax - L2 * v[0], ay + L2 * v[2], 2 * L2 * v[0], -2 * L2 * v[2], v[0] * M3[0] + v[1] * M3[1] + v[2] * M3[2] > 0 ? 'is-with' : 'is-against'); }).join('')}
        <clipPath id="nw-dp-clip"><rect x="414" y="34" width="300" height="256"/></clipPath><g clip-path="url(#nw-dp-clip)">
        ${ends(u).map((e) => `<circle class="nw-dp-end" cx="${(cx + S * e[0]).toFixed(1)}" cy="${(cy - S * e[2]).toFixed(1)}" r="1.9"/>`).join('')}
        <circle class="nw-dp-ring" cx="${cx}" cy="${cy}" r="${(S * Math.sqrt((2 * N) / 3)).toFixed(1)}"/><path class="nw-dp-path" d="${d}"/>${arrow(cx, cy, x - cx, y - cy, 'is-sum')}</g>
        <text class="nw-dp-t is-dim" x="566" y="304" text-anchor="middle">${esc(L('虚线圈：互不相干时的典型大小', 'Dashed ring: typical size if they were independent'))}</text></svg>`;
    };
    const mine = () => ({ pre: '' });
    return {
      ctl: [
        { ...ctl.seg('pre', L('按论文给的 R 摆', 'Set R as in the paper'), [['uma', 'UMA'], ['off24', 'MACE-OFF24-M'], ['esen', 'eSEN'], ['mbpol', L('MB-pol（参照）', 'MB-pol (yardstick)')], ['ind', L('互不相干', 'Independent')]], 'uma'), apply: (v) => (v === 'ind' ? { u: 0, rho: 0.997 } : { u: M.chainU(P(v).R), rho: P(v).sr }) },
        { ...ctl.range('u', L('相邻两个偶极的倾向（夹角余弦的平均）', 'How neighbours tend to point (mean cosine of the angle)'), -0.8, 0.7, 0.01, M.chainU(0.42), (v) => `${fix(v, 2)} ${v < -0.02 ? L('相反', 'opposite') : v > 0.02 ? L('同向', 'the same way') : L('无所谓', 'no preference')}`), apply: mine },
        { ...ctl.range('rho', L('密度（g/cm³）', 'Density (g/cm³)'), 0.9, 1.2, 0.001, 1.0867, (v) => fix(v, 3)), apply: mine },
        ctl.range('seed', L('换一张快照', 'Another snapshot'), 1, 20, 1, 1, (v) => `${fix(v, 0)} / 20`),
      ],
      draw(s) {
        const pub = P(s.pre), T = pub ? pub.sT : 298.15, R = M.chainR(s.u), eps = M.dipoleEps(R, s.rho, T), rs = lin(-1, 1, 80).map((e) => 10 ** e);
        return {
          plots: [
            { html: picture(s.u, Math.round(s.seed)) },
            { title: L('指标 ε_{proxy} 随 R 变（线：公式；空心点：论文里的模型）', 'The index ε_{proxy} against R (line: the formula; open dots: models in the paper)'), h: 270, x: [0.1, 10], logx: true, logy: true, y: [2, 260], xl: L('R：总偶极的平方 ÷ 互不相干时的平方（对数轴）', 'R: squared total dipole ÷ its value for independent molecules (log axis)'), yl: 'ε_{proxy}',
              vlines: [{ x: 1, c: 5, label: L('互不相干', 'independent') }], series: [{ xs: rs, ys: rs.map((r) => M.dipoleEps(r, s.rho, T)), c: 0, w: 2.2 }],
              pts: [...PUB.map((w) => ({ x: w.R, y: w.eps, c: 3, open: true, r: 5, label: { off24: 'OFF24 / SPLICE-L', uma: 'UMA / DPA4', esen: 'eSEN', mbpol: 'MB-pol' }[w.id] })), { x: R, y: eps, c: 1, r: 5.5 }] },
          ],
          out: [
            [L('抵消的程度 R', 'Degree of cancellation, R'), fix(R, 2)],
            [L('指标 ε_{proxy}（公式）', 'Index ε_{proxy} (formula)'), fix(eps, 1)],
            ...(pub ? [[L('论文给这个模型的', 'The paper’s value for this model'), fix(pub.eps, 1)]] : []),
            [L('同样的密度，分子互不相干时', 'Same density, molecules independent'), fix(M.dipoleEps(1, s.rho, T), 1)],
            [L('整盒总偶极的典型大小', 'Typical size of the total dipole'), L(`互不相干时的 ${fix(Math.sqrt(R), 2)} 倍`, `${fix(Math.sqrt(R), 2)} × that of independent molecules`)],
          ],
          note: s.pre === 'mbpol' ? L('公式给 55，论文写 47.6：论文算这个指标时先减去了整盒的平均偏向，给 R 的时候没有减。差别在 MB-pol 上最明显，它的盒子最小，只有 256 个分子。', 'The formula gives 55 where the paper has 47.6. For this index the paper first subtracts the average polarisation of the box, but not when it quotes R. The difference shows most in MB-pol, whose box is the smallest, with 256 molecules.')
            : s.u < -0.02 ? L('偶极互相抵消：加再多分子，总和也长不大，小点大多缩在圈里。每个分子的电荷一点没少，整盒水对外面的电场却反应很弱。', 'The dipoles cancel: however many molecules are added, the sum stays small and most dots huddle inside the ring. Each molecule carries all its charge, yet the water as a whole answers an outside field only feebly.')
              : s.u > 0.02 ? L('相邻的愿意同向，一点点偏好就能传下去好几个分子，总和常常远远跑出圈外。水能屏蔽电荷，靠的就是这种一起转。', 'Neighbours like to point the same way, and a slight preference is passed on through several molecules, so the sum often runs far outside the ring. It is this turning together that lets water screen charges.')
                : L('各转各的：总和像随机走路，典型大小按分子数的平方根长，正好是虚线圈。', 'Each on its own: the sum is a random walk whose typical size grows with the square root of the number of molecules, which is the dashed ring.'),
        };
      },
    };
  };
  VIEWS.waterexam = () => {
    const F = M.WATER_REF, COL = { v: 0, d3: 2, r: 4 }, TEACH = { v: L('ωB97M-V（OMol25 数据）', 'ωB97M-V (OMol25 data)'), d3: L('ωB97M-D3(BJ)（SPICE 数据）', 'ωB97M-D3(BJ) (SPICE data)'), r: L('revPBE-D3（专门为水）', 'revPBE-D3 (for water only)') };
    const EX = {
      rho: { n: L('密度', 'Density'), t: L('25 °C、1 bar 的密度（g/cm³）', 'Density at 25 °C and 1 bar (g/cm³)'), lo: 0.96, hi: 1.16, d: 3, rl: L('实验', 'experiment') },
      q: { n: L('四面体有序度', 'Tetrahedral order'), t: L('四面体有序度（1 是完美的四面体）', 'Tetrahedral order (1 is a perfect tetrahedron)'), lo: 0.58, hi: 0.68, d: 3, rl: 'MB-pol' },
      D: { n: L('扩散', 'Diffusion'), t: L('扩散系数（Å²/ps）', 'Diffusion coefficient (Å²/ps)'), lo: 0.18, hi: 0.29, d: 3, rl: L('实验', 'experiment') },
      t2: { n: L('转向快慢', 'Reorientation'), t: L('转向时间（ps，短就是转得快）', 'Reorientation time (ps; short means fast)'), lo: 1.1, hi: 2.2, d: 2, rl: 'MB-pol' },
      eps: { n: L('偶极涨落', 'Dipole fluctuations'), t: L('偶极涨落的指标 ε_proxy', 'Index of dipole fluctuations, ε_proxy'), lo: 0, hi: 65, d: 1, rl: 'MB-pol' },
      mae: { n: L('水团能量', 'Cluster energies'), t: L('水团能量的平均误差（kcal/mol；空心：各项误差不分正负之和）', 'Mean error of cluster energies (kcal/mol; open: errors of the separate terms, signs dropped)'), lo: 0, hi: 3.5, d: 2 },
    };
    // 从参照线拉到数值的“棒棒糖”：长短就是差多少
    const stems = (rows, o) => {
      const W = 720, h = 25, l = o.l || 176, r = o.col || o.r || 66, top = o.rl ? 22 : 8, H = top + rows.length * h + 42, sx = (v) => l + ((W - l - r) * (Math.max(o.lo, Math.min(o.hi, v)) - o.lo)) / (o.hi - o.lo), y1 = top + rows.length * h;
      return `<svg class="sp-plot" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(o.xl)}">${K.ticks(o.lo, o.hi, 6).map((v) => `<line class="sp-grid" x1="${sx(v).toFixed(1)}" x2="${sx(v).toFixed(1)}" y1="${top}" y2="${y1}"/><text class="sp-tick" x="${sx(v).toFixed(1)}" y="${y1 + 15}" text-anchor="middle">${esc(num(v, 3))}</text>`).join('')}
        ${o.base != null ? `<line class="sp-vl sp-c5" ${o.rl ? 'stroke-dasharray="5 4"' : ''} x1="${sx(o.base).toFixed(1)}" x2="${sx(o.base).toFixed(1)}" y1="${top}" y2="${y1}"/>` : ''}${o.rl ? `<text class="sp-lbl" x="${sx(o.base).toFixed(1)}" y="14" text-anchor="middle">${esc(o.rl)}</text>` : ''}
        ${rows.map((w, i) => { const y = top + i * h + h / 2, x0 = sx(o.base ?? o.lo), x1 = sx(w.v), off = w.v > o.hi, right = w.v >= (o.base ?? o.lo), end = w.w != null ? Math.max(x1, sx(w.w)) : x1; return `<g class="nw-st sp-c${w.c}${w.hot ? ' is-hot' : ''}"><text class="nw-st-l" x="${l - 10}" y="${y + 4}" text-anchor="end">${esc(w.label)}</text>${w.w != null && o.thin ? `<line class="nw-st-thin" x1="${x1.toFixed(1)}" x2="${sx(w.w).toFixed(1)}" y1="${y}" y2="${y}"/>` : ''}<line class="nw-st-s" x1="${x0.toFixed(1)}" x2="${x1.toFixed(1)}" y1="${y}" y2="${y}"/>${off ? '' : `<circle class="sp-pt" cx="${x1.toFixed(1)}" cy="${y}" r="${w.hot ? 6.5 : 5}"/>`}${w.w != null && w.w <= o.hi ? `<circle class="sp-pt is-open" cx="${sx(w.w).toFixed(1)}" cy="${y}" r="5"/>` : ''}<text class="nw-st-v" x="${(o.col ? W - r + 10 : right || w.w != null ? end + 11 : x1 - 11).toFixed(1)}" y="${y + 4}" text-anchor="${o.col || right || w.w != null ? 'start' : 'end'}">${off ? '› ' : ''}${esc(w.text)}</text></g>`; }).join('')}
        <text class="sp-axis" x="${((l + W - r) / 2).toFixed(1)}" y="${H - 7}" text-anchor="middle">${K.svgRich(o.xl)}</text></svg>`;
    };
    const title = (t) => `<p class="sp-plot-t">${rich(t)}</p>`, dot = (c, t, open) => `<li><i class="sp-key sp-c${c} is-dot"${open ? ' style="background:none;border:2px solid var(--c)"' : ''}></i>${rich(t)}</li>`;
    return {
      ctl: [
        ctl.seg('k', L('哪一门考试', 'Which examination'), Object.entries(EX).map(([k, e]) => [k, e.n]), 'rho'),
        ctl.select('m', L('盯住哪一个模型', 'Model to follow'), M.WATER.map((w) => [w.id, w.name]), 'splice'),
      ],
      draw(s) {
        const e = EX[s.k], rk = M.waterRank(s.k), w = M.WATER.find((x) => x.id === s.m), place = (id, k) => M.waterRank(k).findIndex((x) => x.id === id) + 1, first = rk[0], base = s.k === 'mae' ? 0 : F[s.k];
        const te = F.teacher[w.ref], v6 = [...w.mb, w.tot], big = Math.max(...v6.map(Math.abs), ...(te || []).map(Math.abs)) * 1.12, sg = (v) => (v > 0 ? '+' : '') + fix(v, 2), NM = [L('两体：每一对', '2-body: every pair'), L('三体：第三个带来的', '3-body: what a third adds'), L('四体', '4-body'), L('五体', '5-body'), L('六体', '6-body'), L('合计', 'Total')];
        const others = Object.keys(EX).filter((k) => k !== s.k), worst = others.map((k) => [k, place(first.id, k)]).sort((a, b) => b[1] - a[1])[0];
        return {
          plots: [
            { html: `${title(e.t)}${stems(rk.map((x) => ({ label: x.name, v: x[s.k], w: s.k === 'mae' ? Math.min(x.sum, 99) : null, c: x.id === s.m ? 1 : COL[x.ref], hot: x.id === s.m, text: s.k === 'mae' ? `${fix(x.mae, 2)} / ${fix(x.sum, 2)}` : fix(x[s.k] + 1e-9, e.d) })), { lo: e.lo, hi: e.hi, base, thin: true, r: s.k === 'mae' ? 112 : 66, rl: e.rl && `${e.rl} ${fix(base, e.d)}`, xl: L('离虚线（或零）越近越好，名次从上往下排', 'The nearer to the dashed line (or zero) the better; ranked from the top') })}<ul class="sp-legend">${dot(1, w.name)}${Object.entries(TEACH).map(([k, t]) => dot(COL[k], L(`学的是 ${t}`, `Taught by ${t}`))).join('')}</ul>` },
            { html: `${title(L(`${w.name} 的水团能量误差，一项一项拆开（负：吸引太强）`, `${w.name}: errors of cluster energies, term by term (negative: too attractive)`))}${stems(v6.map((v, i) => ({ label: NM[i], v, w: te ? te[i] : null, c: i === 5 ? 1 : 0, hot: i === 5, text: te ? `${sg(v)} (${sg(te[i])})` : sg(v) })), { lo: -big, hi: big, base: 0, l: 190, col: te ? 122 : 70, xl: L('误差（kcal/mol，每个水团，20 个水团的平均）', 'Error (kcal/mol per cluster, mean over 20 clusters)') })}<ul class="sp-legend">${dot(0, w.name)}${te ? dot(0, L(`它的老师，泛函 ${w.ref === 'v' ? 'ωB97M-V' : 'revPBE-D3OPT'}（括号里的数）`, `Its teacher, the functional ${w.ref === 'v' ? 'ωB97M-V' : 'revPBE-D3OPT'} (numbers in brackets)`), true) : ''}</ul>` },
          ],
          out: [
            [L('名次（十个里）', 'Place among the ten'), Object.entries(EX).map(([k, x]) => `${x.n} ${place(w.id, k)}`).join(L('，', ', '))],
            [L('显式的长程静电', 'Explicit long-range electrostatics'), w.lr ? L('有', 'yes') : L('没有', 'no')],
            [L('总误差 / 各项误差不分正负之和', 'Error of the total / sum of the separate errors, signs dropped'), `${fix(w.mae, 2)} / ${fix(w.sum, 2)} kcal/mol`],
          ],
          note: s.k === 'eps' ? L('带显式长程静电的两个（MACE-POLAR-1-M、OrbMol-v2）没有塌下去；可是不带的 revPBE-D3OPT 和两个 MACE-MH-1 也没有塌。所以不能简单说“加上长程静电就好”，论文也没有这样下结论。', 'The two with explicit long-range electrostatics (MACE-POLAR-1-M and OrbMol-v2) have not collapsed, but neither have revPBE-D3OPT and the two MACE-MH-1 heads, which have none. So "just add long-range electrostatics" is too simple, and the paper does not conclude that either.')
            : s.k === 'mae' ? L('实心点是总能量的误差，空心点是把各项误差不分正负加起来。两点离得远，就是错误在互相抵消：DPA4 Air 和 OrbMol-v2 最明显。', 'The filled dot is the error of the total, the open one adds up the errors of the separate terms without their signs. A wide gap means that errors cancel, most clearly in DPA4 Air and OrbMol-v2.')
              : L(`这一门离参照最近的是 ${first.name}；换成“${EX[worst[0]].n}”，它排第 ${worst[1]}。名次是我们按论文的表排的，几个百分点之内的先后没有意义。`, `Nearest to the reference here is ${first.name}; in "${EX[worst[0]].n}" it is number ${worst[1]} of 10. The ranking is ours, from the paper’s tables, and places separated by a per cent or two mean nothing.`),
        };
      },
    };
  };
  // 演示进入视野才挂上（省掉首屏的计算）
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); start(e.target); } }, { rootMargin: '300px' }) : null;
  function start(art) { if (art._on) return; art._on = true; mount(art.querySelector('.nw-demo-host'), VIEWS[art.dataset.demo]()); }
  for (const a of document.querySelectorAll('.nw-demo')) io ? io.observe(a) : start(a);
  window.MOLASTRIA_NEWS_START = () => { for (const a of document.querySelectorAll('.nw-demo')) start(a); };

  // 地址里的 #n-… / #ref-…
  // 跳过去的路上，经过的演示这时才画出来，会把目标往下推（以前五条新闻的链接都停在别的新闻上）。
  // 所以直接到位，再盯两秒半：它一动就重新对齐；访客自己滚动、点按或按键就马上停手。
  const settle = (el) => {
    const EV = ['wheel', 'touchstart', 'pointerdown', 'keydown'], end = performance.now() + 2500;
    let on = true, last = null;
    const stop = () => { on = false; for (const t of EV) removeEventListener(t, stop, true); };
    for (const t of EV) addEventListener(t, stop, { capture: true, passive: true });
    const tick = () => {
      if (!on) return;
      if (last === null || Math.abs(el.getBoundingClientRect().top - last) > 1) { el.scrollIntoView({ block: 'start', behavior: 'instant' }); last = el.getBoundingClientRect().top; }
      if (performance.now() < end) setTimeout(tick, 100); else stop();
    };
    tick();
  };
  const jump = () => {
    const h = decodeURIComponent(location.hash.slice(1));
    if (!h) return;
    const el = document.getElementById(h);
    if (el) setTimeout(() => settle(el), 60);
  };
  addEventListener('hashchange', jump);
  jump();
  document.body.classList.add('is-ready');
})();
