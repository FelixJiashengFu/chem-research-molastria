/* Lazy language-switch DOM snapshot and retry-restore for shared-nav.js.
   Loaded only when #cr-lang is clicked or sessionStorage carries molastria-lang-restore. */
(() => {
  'use strict';
  const RESTORE = 'molastria-lang-restore';
  const scope = () => document.querySelector('main') || document.body;
  const keyOf = (el) => {
    const attr = el.id ? ['id', el.id] : [...el.attributes].find((a) => a.name.startsWith('data-') && a.name !== 'data-display-frame')?.name;
    const sel = Array.isArray(attr) ? `#${CSS.escape(attr[1])}` : attr ? `${el.tagName.toLowerCase()}[${attr}="${CSS.escape(el.getAttribute(attr))}"]` : null;
    if (!sel) return null;
    return [sel, [...scope().querySelectorAll(sel)].indexOf(el)];
  };
  const find = ([sel, n]) => { try { return scope().querySelectorAll(sel)[n] || null; } catch { return null; } };
  const mine = (el) => !el.closest('.cr-header, .cr-arrange, [data-no-restore]');
  // 读到哪儿了：中英文不一样长，照像素回去会差出几屏。记住顶栏下面那条线压着的、带 id 的最里层元素，和线落在它的几分之几。
  const LINE = 140;
  const stuck = (el) => { for (const s = scope(); el && el !== s; el = el.parentElement) if (/fixed|sticky/.test(getComputedStyle(el).position)) return true; return false; };
  function place() {
    if (scrollY < LINE) return null;
    const under = [...scope().querySelectorAll('[id]')].filter((el) => { const r = el.getBoundingClientRect(); return r.width && r.top <= LINE && r.bottom > LINE; });
    const el = under.reverse().find((x) => mine(x) && !stuck(x)), r = el?.getBoundingClientRect();
    return el ? { k: keyOf(el), part: (LINE - r.top) / r.height } : null;
  }
  function snapshot() {
    const s = scope(), state = { url: location.href, y: scrollY, at: place(), toggles: [], fields: [] };
    for (const el of s.querySelectorAll('[role=tab][aria-selected=true], [aria-pressed]')) {
      if (!mine(el)) continue;
      const k = keyOf(el);
      if (k) state.toggles.push({ k, pressed: el.getAttribute('aria-pressed') });
    }
    for (const el of s.querySelectorAll('input, select, textarea')) {
      if (!mine(el) || !el.id) continue;
      if (el.tagName === 'INPUT' && !/^(text|search|number|range|url|email)$/.test(el.type)) continue;
      const changed = el.tagName === 'SELECT' ? el.value !== ([...el.options].find((o) => o.defaultSelected) || el.options[0])?.value : el.value !== el.defaultValue;
      if (changed && el.value.length < 4000) state.fields.push({ k: keyOf(el), v: el.value });
    }
    return state;
  }
  function restore() {
    let state = null;
    try { state = JSON.parse(sessionStorage.getItem(RESTORE) || 'null'); sessionStorage.removeItem(RESTORE); } catch { return; }
    if (!state || state.url !== location.href) return;
    let toggles = state.toggles, fields = state.fields, tries = 0;
    const apply = () => {
      toggles = toggles.filter((t) => {
        const el = find(t.k);
        if (!el) return true;
        const on = t.pressed === null ? el.getAttribute('aria-selected') === 'true' : el.getAttribute('aria-pressed') === t.pressed;
        if (!on) el.click();
        return false;
      });
      fields = fields.filter((f) => {
        const el = find(f.k);
        if (!el) return true;
        if (el.tagName === 'SELECT' && ![...el.options].some((o) => o.value === f.v)) return true; // options still loading
        if (el.value !== f.v) { el.value = f.v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
        return false;
      });
      const r = state.at && find(state.at.k)?.getBoundingClientRect();
      const top = r?.height ? scrollY + r.top + state.at.part * r.height - LINE : state.y;
      scrollTo({ top, behavior: 'instant' });
      if ((toggles.length || fields.length || document.documentElement.scrollHeight < top + innerHeight) && ++tries < 8) setTimeout(apply, 250 * tries);
    };
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    const go = () => requestAnimationFrame(apply);
    if (document.readyState === 'complete') go(); else addEventListener('load', go, { once: true });
  }
  function switchLang(en) {
    const next = en ? 'zh' : 'en';
    let saved = false;
    try { localStorage.setItem('chemhub-lang', next); saved = true; } catch {}
    const embedded = window.__CHEM_LOCATION__;
    const loc = embedded ? null : new URL(location.href);
    const params = loc?.searchParams || new URLSearchParams(embedded.search);
    if (saved) params.delete('lang');
    else params.set('lang', next);
    try { const s = snapshot(); if (loc) s.url = loc.href; sessionStorage.setItem(RESTORE, JSON.stringify(s)); } catch { /* storage off: plain reload */ }
    document.dispatchEvent(new CustomEvent('molastria:lang-switch', { detail: { lang: next } }));
    if (embedded) {
      const search = params.toString();
      window.__CHEM_HISTORY__.reload(search ? `?${search}` : '');
    } else if (loc.href !== location.href) location.replace(loc);
    else location.reload();
  }
  window.MolAstriaLangRestore = { snapshot, restore, switchLang };
  if (window.__MOLASTRIA_LANG_RESTORE_PENDING__) {
    window.__MOLASTRIA_LANG_RESTORE_PENDING__ = false;
    restore();
  }
})();
