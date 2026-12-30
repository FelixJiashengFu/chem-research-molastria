/* 计算诊所（/clinic/）的界面：贴一段输出或打开文件 → 诊断卡片；没有报错的，按“哪里不对劲”挑一条或者搜一句话。
   认报错、排先后、搜索都在 clinic-core.js，条目在 clinic-data.js。
   地址：#c-<条目> 直接打开一条；?prog=orca 先选好程序；?q=… 先搜好。
   贴进来的文字只留在内存里，不上传、不存盘；本机只记上次选的程序（molastria-clinic）。
   文字自带中英两版，整块标 translate="no"；来自输出、文件名和网址的字都先过 esc()。 */
(() => {
  'use strict';
  const C = window.MolAstriaClinic, D = window.MOLASTRIA_CLINIC_DATA, root = document.getElementById('clinic');
  if (!C || !C.diagnose || !D || !root) return;
  const en = document.documentElement.lang === 'en', k = en ? 1 : 0;
  const L = (zh, e) => (en ? e : zh);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (s, el = root) => el.querySelector(s);
  const byId = new Map(D.ENTRIES.map((e) => [e.id, e]));
  const params = new URLSearchParams(location.search);
  const KEY = 'molastria-clinic';
  let pref = {};
  try { pref = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { /* 读不到就用默认的 */ }
  const remember = (p) => { pref.prog = p; try { localStorage.setItem(KEY, JSON.stringify({ prog: p })); } catch { /* 存不了也不影响用 */ } };
  if (D.PROGRAMS[params.get('prog')]) pref.prog = params.get('prog');

  const right = '<i class="ico-ext ico-right" aria-hidden="true"></i>', out = '<i class="ico-ext" aria-hidden="true"></i>';
  const LEVEL = { 3: L('程序停下了', 'The program stopped'), 2: L('跑完了，但结果不能用', 'It finished, but the result cannot be used'), 1: L('值得看一眼', 'Worth a look') };
  const progName = (p) => (p === '*' ? L('其他程序', 'Other programs') : D.PROGRAMS[p] || '');
  const num = (n) => Number(n).toLocaleString('en-GB');
  const size = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`);
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const picks = D.ENTRIES.filter((e) => e.pick);

  const TITLE = `${L('计算诊所 · 计算出错了怎么办', 'Calculation Clinic · What to do when a calculation fails')} · MolAstria`;
  document.title = TITLE;

  // ── 骨架 ──────────────────────────────────────────────────────────────
  root.lang = en ? 'en' : 'zh-CN';
  root.innerHTML = `
    <header class="cl-mast">
      <p class="cl-eyebrow">MOLASTRIA · CALCULATION CLINIC</p>
      <h1>${L('计算出错了？把那几行贴上来', 'Calculation failed? Paste the lines here')}</h1>
      <p class="cl-lead">${L('你会看到三件事：出了什么事，先改哪里，怎样知道修好了。', 'You get three things: what happened, what to change first, and how to tell that it worked.')}</p>
    </header>
    <form class="cl-paste" id="cl-form" autocomplete="off">
      <label for="cl-text">${L('出错的那几行，或者整份输出', 'The lines where it failed, or the whole output')}</label>
      <textarea id="cl-text" rows="8" spellcheck="false" autocapitalize="off" autocorrect="off" aria-describedby="cl-private" placeholder="${L('例如', 'For example')}: The optimization did not converge but reached the maximum number of optimization cycles."></textarea>
      <p class="cl-file" id="cl-file" hidden><span></span><button type="button" class="cl-btn" id="cl-unfile">${L('不看这个文件了', 'Remove the file')}</button></p>
      <div class="cl-row">
        <button type="submit" class="cl-go">${L('诊断', 'Diagnose')}</button>
        <label class="cl-btn cl-open"><input type="file" id="cl-pick"><span>${L('打开文件', 'Open a file')}</span></label>
        <button type="button" class="cl-btn" id="cl-clear" hidden>${L('清空', 'Clear')}</button>
        <p class="cl-private" id="cl-private">${L('只在你的浏览器里读，不上传，也不保存。', 'Read in your browser only. Nothing is uploaded or stored.')}</p>
      </div>
      <p class="cl-status" id="cl-status" role="status" aria-live="polite"></p>
      <div class="cl-try" role="group" aria-label="${L('看一个例子', 'See an example')}"><span>${L('手边没有？看一个例子', 'Nothing at hand? See an example')}</span>${D.SAMPLES.map((s) => `<button type="button" data-sample="${s.id}">${esc(s.label[k])}</button>`).join('')}</div>
    </form>
    <section class="cl-result" id="cl-result" aria-labelledby="cl-result-h" hidden></section>
    <section class="cl-symptoms" id="cl-symptoms" aria-labelledby="cl-symptoms-h">
      <h2 id="cl-symptoms-h">${L('没有报错，但是不对劲？', 'No error message, but something is off?')}</h2>
      <div class="cl-search" role="search"><label for="cl-q">${L('用一句话说症状', 'Describe it in a few words')}</label>
        <input id="cl-q" type="search" enterkeyhint="search" autocomplete="off" placeholder="${L('例如：优化不收敛', 'e.g. optimisation does not converge')}"></div>
      <div id="cl-found" hidden></div>
      <div class="cl-groups" id="cl-groups">${D.GROUPS.map(([g, z, e]) => { const list = picks.filter((x) => x.g === g); return list.length ? `<section class="cl-group" aria-labelledby="g-${g}"><h3 id="g-${g}">${L(z, e)}</h3><ul>${list.map((x) => `<li><a href="#c-${x.id}">${esc(x.title[k])}</a></li>`).join('')}</ul></section>` : ''; }).join('')}</div>
      <details class="cl-all"><summary>${L(`看全部 ${D.ENTRIES.length} 条，按类别`, `All ${D.ENTRIES.length} entries by category`)}</summary>
        ${D.GROUPS.map(([g, z, e]) => `<h3>${L(z, e)}</h3><ul>${D.ENTRIES.filter((x) => x.g === g).map((x) => `<li><a href="#c-${x.id}">${esc(x.title[k])}</a> <small>${esc(x.programs.slice(0, 4).map(progName).join(L('、', ', ')))}${x.programs.length > 4 ? L(' 等', ' and more') : ''}</small></li>`).join('')}</ul>`).join('')}</details>
    </section>
    <section class="cl-foot" id="cl-foot" aria-labelledby="cl-foot-h">
      <h2 id="cl-foot-h">${L('都没用？', 'None of this helped?')}</h2>
      <p>${L('去讨论室问人。带上这几样，别人才帮得上忙：', 'Ask in the chat rooms. People can only help if you bring these:')}</p>
      <ul>
        <li>${L('程序的名字和版本，还有你想算什么', 'The program and its version, and what you are trying to compute')}</li>
        <li>${L('分子或晶体、电荷和多重度', 'The molecule or crystal, its charge and multiplicity')}</li>
        <li>${L('输入文件的关键几行', 'The key lines of your input')}</li>
        <li>${L('报错的原文，从第一条不正常的话开始', 'The error word for word, starting from the first thing that looks wrong')}</li>
        <li>${L('已经试过什么，结果怎样', 'What you have tried and what happened')}</li>
      </ul>
      <p class="cl-row"><button type="button" class="cl-btn" id="cl-ask">${L('复制提问的格式', 'Copy a question template')}</button><a class="cl-btn" href="../chat/index.html#r-software">${L('去讨论室：软件与报错', 'Chat room: software and errors')}${right}</a></p>
      <p class="cl-dim">${L('贴之前删掉用户名、主机名和文件路径。没有发表的结构也不要贴到公开的地方。', 'Remove user names, host names and file paths before you post. Do not post unpublished structures in public.')}</p>
    </section>`;

  const form = $('#cl-form'), box = $('#cl-result'), area = $('#cl-text'), pick = $('#cl-pick'), status = $('#cl-status'), fileLine = $('#cl-file'), clearBtn = $('#cl-clear');
  /** 眼前的输出：{ text, name, size, cut }；cut 是大文件只读头尾时的 { after, skip }（第 after 行以后要加上 skip）。 */
  let src = null, last = null;
  const lineNo = (n) => (src?.cut && n > src.cut.after ? n + src.cut.skip : n);

  // ── 一张卡片 ────────────────────────────────────────────────────────────
  let seq = 0;
  const pickProg = (e, h) => { const list = C.programsOf(e); return C.bestProgram(e, h, last?.program || '') || (list.includes(pref.prog) ? pref.prog : list.includes('*') && h?.program ? '*' : list[0] || ''); };
  /** 条目的文字：先转义，再把 [[条目]] 换成链接。 */
  const rich = (t) => C.mention(esc(t), k, (id, title) => `<a href="#c-${id}">“${esc(title)}”</a>`);
  const codeHTML = (text, p) => `<div class="cl-code"><pre data-label="${esc(progName(p) ? L(`${progName(p)} 的写法`, `${progName(p)} code`) : L('代码', 'Code'))}"><code>${esc(text)}</code></pre><button type="button" data-copy>${L('复制', 'Copy')}</button></div>`;
  function stepsHTML(e, p) {
    const steps = C.stepsFor(e, p);
    return steps.map((s, i) => `<li${i === 0 ? ' class="is-first"' : s.last ? ' class="is-last"' : ''}><p class="cl-when">${i === 0 ? L('先试这个', 'Try this first') : s.last ? L('都不行再用', 'Only if that fails') : L('然后', 'Then')}</p><p>${rich(s.t[k])}</p>${s.code ? codeHTML(s.code, p) : ''}</li>`).join('');
  }
  function docsHTML(e, p) {
    const link = (d) => { const [, name, href] = D.DOCS[d]; return `<li><a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(name)}${out}</a></li>`; };
    const mine = e.docs.filter((d) => !p || p === '*' || !D.DOCS[d][0] || D.DOCS[d][0] === p), rest = e.docs.filter((d) => !mine.includes(d));
    const [show, more] = mine.length ? [mine, rest] : [rest, []];
    return `<ul>${show.map(link).join('')}</ul>${more.length ? `<details><summary>${L(`其他程序的文档（${more.length}）`, `Other programs (${more.length})`)}</summary><ul>${more.map(link).join('')}</ul></details>` : ''}`;
  }
  function evidenceHTML(h) {
    const n = h.marks.length;
    return `<div class="cl-proof"><p>${L('在你的输出里', 'In your output')}${h.count > n ? L(`（一共 ${num(h.count)} 处）`, ` (${num(h.count)} places in all)`) : ''}</p>${h.marks.map((m) => `<div class="cl-mark"><span>${L(`第 ${num(lineNo(m.line))} 行`, `Line ${num(lineNo(m.line))}`)}</span><pre>${esc(m.text)}</pre></div>`).join('')}</div>`;
  }
  /** 卡片标题下面的正文。e 是条目，h 是诊断里对应的那一条（自己挑的没有），uid 让页面上几张卡片的 id 不撞。 */
  function bodyHTML(e, h, uid) {
    // 诊断里已经认出程序时，只露出那一个标签，其余的收起来
    const list = C.programsOf(e), p = pickProg(e, h), known = !!h && p === C.bestProgram(e, h, last?.program || '') && list.length > 3;
    const links = e.links.map(([href, z, x]) => `<li><a href="../${esc(href)}">${esc(L(z, x))}${right}</a></li>`).join('');
    const why = h?.because?.length ? `<p class="cl-note">${L('这一条常常是由', 'This is often caused by ')}${h.because.map((id) => `<a href="#c-${id}">“${esc(byId.get(id).title[k])}”</a>`).join(L('、', ' or '))}${L('引起的，这份输出里也有。先修那一条。', ', which is in this output too. Fix that first.')}</p>` : '';
    const note = h?.note ? `<p class="cl-note">${esc(h.note[k])}${h.see ? ` <a href="#c-${h.see}">${L('打开那一条', 'Open it')}${right}</a>` : ''}</p>` : '';
    const hint = h?.program || '', other = list.length && hint && D.PROGRAMS[hint] && !list.includes(hint) && !list.includes('*') ? `<p class="cl-dim">${L(`这一条没有 ${D.PROGRAMS[hint]} 的写法，思路是一样的。`, `There is no ${D.PROGRAMS[hint]} syntax for this one yet; the idea is the same.`)}</p>` : '';
    return `<p class="cl-what">${esc(e.what[k])}</p>${h?.recovered ? `<p class="cl-note">${L('后面又缓过来了，所以这一条不是停下的原因。', 'It recovered later on, so this is not why the job stopped.')}</p>` : ''}${why}${note}${h ? evidenceHTML(h) : ''}
      <div class="cl-cols">
        <div class="cl-fix"><h4>${L('怎样修，从上往下试', 'How to fix it, from the top down')}</h4>${other}
          ${list.length > 1 ? `<div class="cl-tabbar"><div class="cl-tabs" role="tablist" aria-label="${L('按程序看写法', 'Choose the program')}">${list.map((q) => `<button type="button" role="tab" id="${uid}-t-${q === '*' ? 'any' : q}" aria-controls="${uid}-panel" aria-selected="${q === p}" data-prog="${q}"${known && q !== p ? ' hidden' : ''}>${esc(progName(q))}</button>`).join('')}</div>${known ? `<button type="button" class="cl-others" data-others>${L(`另外 ${list.length - 1} 个程序的写法`, `${list.length - 1} other programs`)}</button>` : ''}</div>` : ''}
          <div class="cl-panel" id="${uid}-panel"${list.length > 1 ? ` role="tabpanel" aria-labelledby="${uid}-t-${p === '*' ? 'any' : p}"` : ''}><ol class="cl-steps">${stepsHTML(e, p)}</ol></div></div>
        <div class="cl-side">
          <h4>${L('可能的原因，常见的在前', 'Likely causes, commonest first')}</h4><ol class="cl-causes">${e.causes.map((c) => `<li>${rich(c[k])}</li>`).join('')}</ol>
          <h4>${L('怎样知道修好了', 'How to tell it worked')}</h4><p>${rich(e.ok[k])}</p>
          <div class="cl-avoid"><h4>${L('不要这样做', 'What not to do')}</h4><p>${rich(e.avoid[k])}</p></div>
          <h4>${L('站内讲得更细', 'Read more here')}</h4><ul class="cl-links">${links}</ul>
          <h4>${L('对照过的页面', 'Checked against')}</h4><div class="cl-docs" data-docs>${docsHTML(e, p)}</div>
          <p class="cl-dim">${L(`核对日期 ${D.CHECKED}`, `Checked on ${D.CHECKED}`)}</p>
          <button type="button" class="cl-btn" data-link="${e.id}">${L('复制这一条的链接', 'Copy a link to this entry')}</button>
        </div>
      </div>`;
  }
  /** 接上程序标签和代码框。 */
  function wire(el, e) {
    const tabs = $('[role=tablist]', el);
    if (tabs) {
      const choose = (t) => {
        const p = t.dataset.prog, panel = $('.cl-panel', el);
        tabs.querySelectorAll('[role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b === t)));
        $('ol', panel).innerHTML = stepsHTML(e, p); panel.setAttribute('aria-labelledby', t.id);
        $('[data-docs]', el).innerHTML = docsHTML(e, p);
        if (p !== '*') remember(p);
        fit(el);
      };
      tabs.addEventListener('click', (ev) => { const t = ev.target.closest('[role=tab]'); if (t) choose(t); });
      const bound = window.MolAstriaA11y?.bindTablist(tabs, { onSelect: choose });
      $('[data-others]', el)?.addEventListener('click', (ev) => { tabs.querySelectorAll('[hidden]').forEach((b) => { b.hidden = false; }); ev.currentTarget.remove(); bound?.sync(); $('[aria-selected=true]', tabs).focus(); });
    }
    fit(el);
  }
  /** 代码比框宽时才让它能用键盘滚动（能滚动的区域要有名字，也要能聚焦）。 */
  function fit(el) {
    el.querySelectorAll('.cl-code pre').forEach((x) => {
      if (x.scrollWidth > x.clientWidth + 1) { x.tabIndex = 0; x.setAttribute('role', 'group'); x.setAttribute('aria-label', x.dataset.label); }
      else for (const a of ['tabindex', 'role', 'aria-label']) x.removeAttribute(a);
    });
  }
  let fitting = 0;
  addEventListener('resize', () => { clearTimeout(fitting); fitting = setTimeout(() => fit(box), 150); });

  const cardHTML = (e, h, uid) => `<article class="cl-card" data-lv="${h ? h.level : 0}"><p class="cl-tag"><span class="cl-dot" aria-hidden="true"></span>${h ? LEVEL[h.level] : esc(D.GROUPS.find((g) => g[0] === e.g)[k + 1])}</p><h3 id="${uid}-h" tabindex="-1">${esc(e.title[k])}</h3>${bodyHTML(e, h, uid)}</article>`;

  // ── 诊断结果 ────────────────────────────────────────────────────────────
  const whoHTML = (r) => [r.program ? `${D.PROGRAMS[r.program]}${r.version ? ` ${r.version}` : ''}` : '', src?.cut ? '' : r.lines > 1 ? L(`${num(r.lines)} 行`, `${num(r.lines)} lines`) : ''].filter(Boolean).join(' · ');
  function headline(r) {
    const n = r.found.length;
    if (r.status === 'found') return n > 1 ? L(`找到 ${n} 条，先看第一条`, `${n} findings; start with the first`) : L('找到 1 条', '1 finding');
    if (r.status === 'notes') return L(`没有看到让程序停下的错误，有 ${n} 处值得看一眼`, `No fatal error, but ${n === 1 ? 'one thing is' : `${n} things are`} worth a look`);
    if (r.status === 'clean') return L('正常结束，没有认出已知的问题', 'It ended normally and nothing known was found');
    if (r.status === 'cut') return L('有开头，没有结束语：输出停在半路', 'It starts but never finishes: the output stops halfway');
    return r.program ? L(`看得出是 ${D.PROGRAMS[r.program]}，但没有认出报错`, `This looks like ${D.PROGRAMS[r.program]}, but no known error was recognised`) : L('没有认出来', 'Nothing was recognised');
  }
  /** 没有认出来时，老实说，并给三条出路。 */
  function lostHTML(r) {
    const clean = r.status === 'clean';
    return `<div class="cl-lost">${clean
      ? `<p>${L('这只说明没有撞上这里收录的错误，不等于结果一定对。数字看着不对的话，在下面按症状找。', 'That only means none of the errors listed here occurred. It does not prove the result is right. If a number looks wrong, look it up by symptom below.')}</p>`
      : `<p>${L(`这里只收了 ${D.ENTRIES.length} 条常见的问题，认不出来很正常，我们不猜。你可以：`, `Only ${D.ENTRIES.length} common problems are listed here, so this happens, and we do not guess. You can:`)}</p>`}
      <ul>${clean ? '' : `<li>${L('把第一条 ERROR 或 WARNING 前后二三十行也贴进来，不要只贴最后几行', 'Paste twenty or thirty lines around the first ERROR or WARNING too, not only the last lines')}</li>`}
        <li><a href="#cl-symptoms">${L('按症状挑一条', 'Pick a symptom')}</a></li>
        ${clean ? '' : `<li><a href="#c-generic-crash">${L('看找原因的一般办法', 'Read the general way to find a cause')}</a></li>`}
        <li><a href="../chat/index.html#r-software">${L('去讨论室问人', 'Ask in the chat rooms')}${right}</a></li></ul></div>`;
  }
  function show(html, title) {
    box.innerHTML = html; box.hidden = false;
    document.title = title ? `${title} · ${L('计算诊所', 'Calculation Clinic')} · MolAstria` : TITLE;
  }
  function renderDiagnosis() {
    window.MolAstriaWidgets?.clearFieldErrors?.(form);
    const r = last;
    if (!r || r.status === 'empty') { box.hidden = true; box.innerHTML = ''; status.innerHTML = ''; document.title = TITLE; return; }
    seq++;
    const who = whoHTML(r), cut = r.status === 'cut' ? byId.get('output-cut-off') : null, first = r.found[0], e = first ? byId.get(first.id) : cut;
    const rest = r.found.slice(1);
    show(`<div class="cl-result-head"><h2 id="cl-result-h" tabindex="-1">${L('诊断', 'Diagnosis')}</h2><p><b>${esc(headline(r))}</b>${who ? `<span>${esc(who)}</span>` : ''}</p></div>
      ${src?.cut ? `<p class="cl-dim">${L(`文件很大，只读了开头和最后一段，中间 ${num(src.cut.skip)} 行没有看。行号是原文件里的。`, `The file is large, so only its beginning and end were read; ${num(src.cut.skip)} lines in between were skipped. Line numbers are those of the original file.`)}</p>` : ''}
      ${e ? cardHTML(e, first || null, `d${seq}`) : lostHTML(r)}
      ${rest.length ? `<h3 class="cl-also">${L('这份输出里还有', 'Also in this output')}</h3>${rest.map((h, i) => { const x = byId.get(h.id); return `<details class="cl-more" data-i="${i + 1}" data-lv="${h.level}"><summary><span class="cl-dot" aria-hidden="true"></span><span><b>${esc(x.title[k])}</b><small>${LEVEL[h.level]} · ${L(`第 ${num(lineNo(h.marks[h.marks.length - 1].line))} 行`, `line ${num(lineNo(h.marks[h.marks.length - 1].line))}`)}${h.because.length ? ` · ${L('多半是上面那条引起的', 'probably a consequence of the one above')}` : ''}</small></span><i class="ico-ext ico-down" aria-hidden="true"></i></summary></details>`; }).join('')}` : ''}`, e ? e.title[k] : '');
    const card = $('.cl-card', box);
    if (card) wire(card, e);
    // 其余几条点开时才画
    box.querySelectorAll('.cl-more').forEach((d) => d.addEventListener('toggle', () => {
      if (!d.open || d.dataset.ready) return;
      const h = r.found[Number(d.dataset.i)], x = byId.get(h.id), div = document.createElement('div');
      div.className = 'cl-card'; div.innerHTML = bodyHTML(x, h, `d${seq}-${d.dataset.i}`);
      d.append(div); d.dataset.ready = '1'; wire(div, x);
    }));
    status.innerHTML = `${esc([who, e && first ? `${headline(r)}${L('：', ': ')}${e.title[k]}` : headline(r)].filter(Boolean).join(' · '))} <a href="#cl-result">${L('看诊断', 'See the diagnosis')}<i class="ico-ext ico-down" aria-hidden="true"></i></a>`;
  }
  function openEntry(id) {
    const e = byId.get(id), h = last?.found.find((x) => x.id === id) || null;
    seq++;
    show(`<div class="cl-result-head"><h2 id="cl-result-h" class="cl-quiet">${h ? L('诊断里的一条', 'From the diagnosis') : L('你挑的这一条', 'The entry you picked')}</h2>${last && last.status !== 'empty' ? `<button type="button" class="cl-btn" data-back>${L('回到诊断', 'Back to the diagnosis')}</button>` : ''}</div>${cardHTML(e, h, `e${seq}`)}`, e.title[k]);
    wire($('.cl-card', box), e);
  }
  // 刚打开时正文是藏着的（等脚本跑完，英文页还要等译文），藏着的标题拿不到焦点：等它看得见再滚过去，最多等四秒
  function reveal(el) {
    if (!el) return;
    const since = performance.now(), seen = () => getComputedStyle(el).visibility === 'visible';
    const go = (behavior) => { el.scrollIntoView({ block: 'start', behavior }); el.focus({ preventScroll: true }); };
    if (seen()) { go(calm() ? 'auto' : 'smooth'); return; }
    const look = () => { if (!el.isConnected) return; if (seen() || performance.now() - since > 4000) go('auto'); else requestAnimationFrame(look); };
    requestAnimationFrame(look);
  }

  function run(focus) {
    window.MolAstriaWidgets?.clearFieldErrors?.(form);
    // 只改查询以外的地址：正在看的条目让位给新的诊断
    if (/^#c-/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
    clearBtn.hidden = !src;
    last = src ? C.diagnose(src.text) : null;
    renderDiagnosis();
    if (!focus) return;
    if (box.hidden) {
      status.textContent = L('先贴几行，或者打开一个文件。', 'Paste a few lines first, or open a file.');
      if (window.MolAstriaWidgets?.bindFieldError) window.MolAstriaWidgets.bindFieldError(area, status, null, { focus: true, announce: false });
      else area.focus();
    } else reveal($('#cl-result-h'));
  }

  // ── 文字从哪里来 ─────────────────────────────────────────────────────────
  const BIG = 300000;               // 再长就不放进输入框了（浏览器会卡），只在内存里读
  const HEAD = 1 << 20, TAIL = 7 << 20;
  let typing = 0, job = 0;
  function setFile(name, text, bytes, cut) {
    src = { text, name, size: bytes, cut: cut || null };
    area.value = ''; area.hidden = true; $('label[for="cl-text"]').hidden = true;
    fileLine.hidden = false; $('span', fileLine).textContent = `${name} · ${size(bytes)}`;
  }
  function dropFile() { fileLine.hidden = true; area.hidden = false; $('label[for="cl-text"]').hidden = false; $('#cl-pick').value = ''; }
  async function readFile(f, field = area) {
    const mine = ++job;
    window.MolAstriaWidgets?.clearFieldErrors?.(form);
    status.textContent = L(`正在读 ${f.name}…`, `Reading ${f.name}…`);
    try {
      const probe = new Uint8Array(await f.slice(0, 4096).arrayBuffer());
      if (probe.includes(0)) {
        status.textContent = L('这不是文字文件，像 .chk、.gbw、WAVECAR 这样的读不了。请选程序写的文字输出（.out、.log、OUTCAR）。', 'This is not a text file; .chk, .gbw and WAVECAR cannot be read. Choose the text output of the program (.out, .log, OUTCAR).');
        window.MolAstriaWidgets?.bindFieldError?.(field, status, null, { announce: false });
        return;
      }
      if (f.size <= HEAD + TAIL) { const t = await f.text(); if (mine !== job) return; setFile(f.name, t, f.size); } else {
        // 只读开头 1 MB 和最后 7 MB；中间一段只数换行，这样行号还是原文件的
        const [a, b] = await Promise.all([f.slice(0, HEAD).text(), f.slice(f.size - TAIL).text()]);
        let skip = 0;
        const reader = f.slice(HEAD, f.size - TAIL).stream().getReader();
        for (let x = await reader.read(); !x.done; x = await reader.read()) { if (mine !== job) return; for (let i = 0; i < x.value.length; i++) if (x.value[i] === 10) skip++; }
        if (mine !== job) return;
        setFile(f.name, `${a}\n${b}`, f.size, { after: a.split('\n').length, skip: skip - 1 });
      }
      run(true);
    } catch {
      if (mine === job) {
        status.textContent = L('这个文件没有读出来。把出错的几行复制过来也行。', 'The file could not be read. You can also copy the failing lines here.');
        window.MolAstriaWidgets?.bindFieldError?.(field, status, null, { announce: false });
      }
    }
  }
  area.addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(() => { src = area.value.trim() ? { text: area.value, name: '', size: area.value.length, cut: null } : null; run(false); }, 300);
  });
  area.addEventListener('paste', (e) => {
    const t = e.clipboardData?.getData('text/plain') || '';
    if (t.length < BIG) return;
    e.preventDefault(); job++; setFile(L('粘贴的文字', 'Pasted text'), t, t.length); run(true);
  });
  $('#cl-form').addEventListener('submit', (e) => {
    e.preventDefault(); clearTimeout(typing);
    if (fileLine.hidden) src = area.value.trim() ? { text: area.value, name: '', size: area.value.length, cut: null } : null;
    run(true);
  });
  pick.addEventListener('change', (e) => { const f = e.target.files[0]; if (f) readFile(f, pick); });
  const reset = () => { job++; clearTimeout(typing); dropFile(); area.value = ''; src = null; window.MolAstriaWidgets?.clearFieldErrors?.(form); run(false); area.focus(); };
  $('#cl-unfile').addEventListener('click', reset);
  clearBtn.addEventListener('click', reset);
  let depth = 0;
  form.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types.includes('Files')) { depth++; form.classList.add('is-drop'); } });
  form.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) form.classList.remove('is-drop'); });
  form.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
  form.addEventListener('drop', (e) => { depth = 0; form.classList.remove('is-drop'); const f = e.dataTransfer?.files[0]; if (f) { e.preventDefault(); readFile(f, area.hidden ? pick : area); } });

  // ── 按症状搜 ─────────────────────────────────────────────────────────────
  const q = $('#cl-q'), foundBox = $('#cl-found'), groups = $('#cl-groups');
  function find() {
    const s = q.value.trim(), hits = s ? C.search(s) : [];
    groups.hidden = !!s; foundBox.hidden = !s;
    if (!s) { foundBox.innerHTML = ''; window.MolAstriaWidgets?.announce('', { key: 'clinic-found' }); return; }
    const head = hits.length ? L(`最像的 ${hits.length} 条`, `${hits.length} closest`) : L('没有找到。换个说法，或者把报错的原文贴到上面。', 'Nothing found. Try other words, or paste the error itself above.');
    window.MolAstriaWidgets?.announce(head, { debounce: 500, key: 'clinic-found' }); // 停下来再念，不是每打一个字念一遍
    foundBox.innerHTML = `<p>${head}</p>${hits.length ? `<ul>${hits.map((x) => { const e = byId.get(x.id); return `<li><a href="#c-${e.id}"><b>${esc(e.title[k])}</b><span>${esc(e.what[k])}</span></a></li>`; }).join('')}</ul>` : ''}`;
  }
  q.addEventListener('input', find);
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const a = $('a', foundBox); if (a) { e.preventDefault(); a.click(); } } });

  // ── 点击 ────────────────────────────────────────────────────────────────
  const copy = (text, button) => window.MolAstriaWidgets?.copyWithStatus(text, { button });
  root.addEventListener('click', (e) => {
    const c = e.target.closest('[data-copy]');
    if (c) { copy($('code', c.parentElement).textContent, c); return; }
    const l = e.target.closest('[data-link]');
    if (l) { const t = $('[role=tab][aria-selected=true]', l.closest('.cl-card')), p = t && t.dataset.prog !== '*' ? `?prog=${t.dataset.prog}` : ''; copy(`${location.origin}${location.pathname}${p}#c-${l.dataset.link}`, l); return; }
    const s = e.target.closest('[data-sample]');
    if (s) { job++; dropFile(); area.value = D.SAMPLES.find((x) => x.id === s.dataset.sample).text; src = { text: area.value, name: '', size: area.value.length, cut: null }; run(true); return; }
    if (e.target.closest('[data-back]')) { history.pushState(null, '', location.pathname + location.search); renderDiagnosis(); reveal($('#cl-result-h')); return; }
    if (e.target.closest('#cl-ask')) { copy(C.askText(last, en), e.target.closest('#cl-ask')); return; }
    // 点的正是现在地址里的那一条：地址没有变，hashchange 不会来，自己打开
    const a = e.target.closest('a[href^="#c-"]');
    if (a && a.getAttribute('href') === location.hash) { e.preventDefault(); fromHash(); }
  });

  /** #c-<条目>：打开那一条，滚过去，焦点放在标题上。 */
  function fromHash() {
    const m = /^#c-([\w-]+)$/.exec(location.hash);
    if (!m) return false;
    if (!byId.has(m[1])) { status.textContent = L('没有这一条，可能改名了。在下面按症状找。', 'There is no such entry; it may have been renamed. Look it up by symptom below.'); return false; }
    openEntry(m[1]);
    reveal($('.cl-card h3', box));
    return true;
  }
  addEventListener('hashchange', () => { if (/^#c-/.test(location.hash)) fromHash(); else if (!location.hash && last) renderDiagnosis(); });
  // 从首页或菜单的搜索框送来的一大段文字：读一次就删，十分钟过期
  try {
    const sent = JSON.parse(sessionStorage.getItem('molastria-clinic-paste') || 'null');
    sessionStorage.removeItem('molastria-clinic-paste');
    if (sent && typeof sent.text === 'string' && Date.now() - sent.at < 600000) {
      if (sent.text.length < BIG) { area.value = sent.text; src = { text: sent.text, name: '', size: sent.text.length, cut: null }; } else setFile(L('粘贴的文字', 'Pasted text'), sent.text, sent.text.length);
      run(true);
    }
  } catch { /* 存储被禁用 */ }
  if (params.get('q')) { q.value = params.get('q').slice(0, 200); find(); }
  fromHash();
  window.MOLASTRIA_CLINIC_READY = true;
})();
