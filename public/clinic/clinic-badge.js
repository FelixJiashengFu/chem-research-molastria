/* 计算诊所的小条，给别的页面用：
     window.MolAstriaClinic.badge(container, outputText)
   读一段输出，把最要紧的一条诊断画进 container：出了什么事、在第几行、先试什么，和一个通到计算诊所的链接。
   没认出问题就什么也不画。返回 Promise，值是 diagnose() 的结果（被后来的调用顶掉时是 null）。
   可以在每次输入时放心调用：停下 250 毫秒才读，只画最后一次。
   条目和逻辑（clinic-data.js、clinic-core.js，合起来约三百 KB）和样式在第一次真的有输出时才载入。
   文字自带中英两版，标 translate="no"；输出不上传。 */
(() => {
  'use strict';
  const base = new URL('.', document.currentScript?.src || 'clinic/');
  const en = document.documentElement.lang === 'en', k = en ? 1 : 0, L = (zh, e) => (en ? e : zh);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let ready = null, turn = 0;
  const script = (file) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = new URL(file, base); s.onload = ok; s.onerror = () => { s.remove(); no(new Error(file)); }; document.head.append(s); });
  function load() {
    ready ||= (async () => {
      if (!document.querySelector('link[data-clinic-badge]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('clinic-badge.css', base); l.dataset.clinicBadge = '1'; document.head.append(l); }
      if (!window.MOLASTRIA_CLINIC_DATA) await script('clinic-data.js');
      if (!window.MolAstriaClinic.diagnose) await script('clinic-core.js');
    })().catch((e) => { ready = null; throw e; });
    return ready;
  }

  async function badge(container, text) {
    const mine = ++turn;
    if (!container) return null;
    if (!String(text ?? '').trim()) { container.replaceChildren(); return null; }
    await new Promise((ok) => setTimeout(ok, 250));
    if (mine !== turn) return null;
    try { await load(); } catch { return null; } // 没载到就不显示，页面别的部分照常用
    if (mine !== turn) return null;
    const C = window.MolAstriaClinic, D = window.MOLASTRIA_CLINIC_DATA, r = C.diagnose(text), by = (id) => D.ENTRIES.find((e) => e.id === id);
    const h = r.found[0], e = h ? by(h.id) : r.status === 'cut' ? by('output-cut-off') : null;
    if (!e) { container.replaceChildren(); return r; }
    const p = C.bestProgram(e, h, r.program) || C.programsOf(e)[0] || '';
    const step = C.stepsFor(e, p)[0], more = r.found.length - 1;
    const tag = h ? { 3: L('程序停下了', 'The program stopped'), 2: L('跑完了，但结果不能用', 'It finished, but the result cannot be used'), 1: L('值得看一眼', 'Worth a look') }[h.level] : L('输出停在半路', 'The output stops halfway');
    const href = `${new URL('index.html', base).href}${p && p !== '*' ? `?prog=${p}` : ''}#c-${e.id}`;
    container.innerHTML = `<section class="clb" translate="no" lang="${en ? 'en' : 'zh-CN'}" data-lv="${h ? h.level : 1}" aria-label="${L('计算诊所', 'Calculation Clinic')}">
      <p class="clb-tag"><span aria-hidden="true"></span>${tag}${h ? `<small>${L(`第 ${h.marks[h.marks.length - 1].line} 行`, `line ${h.marks[h.marks.length - 1].line}`)}</small>` : ''}</p>
      <p class="clb-title">${esc(e.title[k])}</p>
      ${h?.note ? `<p>${esc(h.note[k])}</p>` : ''}
      ${step ? `<p><b>${L('先试这个：', 'Try this first: ')}</b>${esc(C.mention(step.t[k], k, (id, title) => `“${title}”`))}</p>` : ''}
      <p class="clb-go"><a href="${esc(href)}">${L('看完整的改法', 'See all the fixes')}<i class="ico-ext ico-right" aria-hidden="true"></i></a>${more > 0 ? `<small>${L(`这份输出里还有 ${more} 处`, `${more} more in this output`)}</small>` : ''}</p>
    </section>`;
    return r;
  }
  window.MolAstriaClinic = Object.assign(window.MolAstriaClinic || {}, { badge });
})();
