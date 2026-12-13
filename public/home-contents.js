/* 首页“全部栏目”（#contents）：顶栏五个分组里的每一个栏目，名字、一句说明和子页面都来自 shared-nav.js 的
   window.MolAstriaNav（GROUPS 的默认顺序）。新栏目只要在 GROUPS 里加一行，这里就自动出现，不用再改首页。
   文字两种语言都在数据里，所以列表标 translate="no"，按页面语言自己挑。 */
(() => {
  'use strict';
  const box = document.getElementById('ct-groups');
  const nav = window.MolAstriaNav;
  if (!box || !nav || !nav.groups?.length) return;
  const en = document.documentElement.lang === 'en';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const items = nav.groups.flatMap((g) => g.items);
  box.innerHTML = nav.groups.map((g, gi) => `<section class="ct-group" aria-labelledby="ct-g-${esc(g.id)}">
    <h3 id="ct-g-${esc(g.id)}"><span class="ct-num">${String(gi + 1).padStart(2, '0')}</span><span class="ct-name">${esc(en ? g.en : g.zh)}</span>${en ? '' : `<small>${esc(g.en)}</small>`}</h3>
    <p class="ct-hint">${esc(g.hint[en ? 1 : 0])}</p>
    <ol>${g.items.map((x) => `<li><a class="ct-item" href="${esc(x.path)}" data-id="${esc(x.id)}"><b>${esc(en ? x.en : x.zh)}</b><span>${esc(en ? x.de : x.dz)}</span></a>${x.subs.length
      ? `<p class="ct-subs">${x.subs.map((s) => `<a href="${esc(s.path)}">${esc(en ? s.en : s.zh)}</a>`).join('')}</p>` : ''}</li>`).join('')}</ol>
  </section>`).join('');
  const count = document.getElementById('ct-count');
  if (count) count.textContent = en ? `${items.length} sections in ${nav.groups.length} groups, the same as the header menu` : `${nav.groups.length} 个分组、${items.length} 个栏目，和顶栏菜单一致`;

  const badgeText = en ? 'Recommended' : '推荐起点';
  function applyPersona(sections) {
    const match = new Set(Array.isArray(sections) ? sections : []);
    for (const a of box.querySelectorAll('.ct-item[data-id]')) {
      const li = a.closest('li');
      const hit = match.has(a.dataset.id);
      a.classList.toggle('is-persona-match', hit);
      if (li) li.classList.toggle('is-persona-match', hit);
      let tag = a.querySelector('.ct-match-tag');
      if (hit && !tag) {
        tag = document.createElement('em');
        tag.className = 'ct-match-tag';
        tag.textContent = badgeText;
        a.querySelector('b')?.append(tag);
      } else if (!hit && tag) {
        tag.remove();
      }
    }
  }
  if (window.MolAstriaPersona?.sections) applyPersona(window.MolAstriaPersona.sections);
  window.addEventListener('molastria:persona', (e) => applyPersona(e.detail?.sections));
})();
