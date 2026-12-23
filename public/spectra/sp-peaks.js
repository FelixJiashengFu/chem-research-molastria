/* 从一个峰的位置查可能是什么：红外波数、¹H / ¹³C 化学位移。范围只用 sp-atlas.js 的三张速查表（ir-groups、nmr-shifts、nmr-solvents），
   结果只是候选，不是归属。纯函数，没有 DOM（tools/spectra-test.mjs 测）。谱图馆的搜索框和全站搜索（../search/site-search.js）共用。
   - parse('1715') / parse('1715 cm⁻¹') / parse('7.26 ppm') → { kind: 'ir' | 'nmr', value }，不像峰位就返回 null
   - compile(TABLES) → 把“1705–1725”这类文字变成数字的 [最低, 最高, 核或 'ir' / 's', 中文名, 英文名, 原文范围]
   - find(rows, peak) → 对上的行，范围窄的在前 */
(function (root) {
  'use strict';
  function parse(query) {
    const q = String(query == null ? '' : query).normalize('NFKC').toLowerCase().replace(/[−–—]/g, '-').replace(/\s+/g, ' ').trim();
    const m = /^(?:δ|delta|d|ν|v)?\s*[=:]?\s*(\d{1,4}(?:[.,]\d{1,3})?)\s*(cm\s*-?\s*\^?\s*-?1|cm|wavenumbers?|波数|ppm)?$/.exec(q);
    if (!m) return null;
    const value = Number(m[1].replace(',', '.')), unit = m[2] || '';
    if (unit === 'ppm') return value <= 230 ? { kind: 'nmr', value } : null;
    if (unit) return value >= 400 && value <= 4000 ? { kind: 'ir', value } : null;
    if (/[.,]/.test(m[1])) return value <= 230 ? { kind: 'nmr', value } : null;
    return value >= 400 && value <= 4000 ? { kind: 'ir', value } : null; // 不带单位的整数只当波数，免得把年份以外的小数目也认成化学位移
  }
  const range = (text) => { const n = (String(text).match(/\d+(?:\.\d+)?/g) || []).map(Number); return n.length ? [Math.min(...n.slice(0, 2)), Math.max(...n.slice(0, 2))] : null; };
  const name = (v) => (v && typeof v === 'object' ? [v.zh, v.en] : [String(v), String(v)]);
  function compile(TABLES) {
    const by = Object.fromEntries((Array.isArray(TABLES) ? TABLES : Object.values(TABLES)).map((t) => [t.id, t])), out = [];
    for (const r of by['ir-groups'].rows) { const g = range(r[1]); if (g) out.push([g[0] === g[1] ? g[0] - 5 : g[0], g[0] === g[1] ? g[1] + 5 : g[1], 'ir', ...name(r[0]), String(r[1])]); }
    for (const r of by['nmr-shifts'].rows) { const g = range(r[2]); if (g) out.push([g[0], g[1], r[0] === '¹H' ? 'h' : 'c', ...name(r[1]), String(r[2])]); }
    for (const r of by['nmr-solvents'].rows) {
      const [z, e] = name(r[0]);
      out.push([Number(r[1]) - 0.03, Number(r[1]) + 0.03, 's', `${z} 的残余峰`, `Residual ${e}`, String(r[1])]);
      for (const c of String(r[2]).split(',').map(Number).filter(Boolean)) out.push([c - 0.3, c + 0.3, 's', `${z} 的碳峰`, `¹³C of ${e}`, String(c)]);
      if (r[3] && r[3] !== r[1]) out.push([Number(r[3]) - 0.03, Number(r[3]) + 0.03, 's', `${z} 里的水峰`, `Water in ${e}`, String(r[3])]);
    }
    return out.map((r) => [Math.round(r[0] * 1000) / 1000, Math.round(r[1] * 1000) / 1000, ...r.slice(2)]);
  }
  function find(rows, peak) {
    if (!peak) return [];
    const width = (r) => r[1] - r[0];
    return rows.filter((r) => (peak.kind === 'ir') === (r[2] === 'ir') && peak.value >= r[0] && peak.value <= r[1])
      .sort((a, b) => (a[2] === 's' ? 0 : 1) - (b[2] === 's' ? 0 : 1) || (a[2] === 'c') - (b[2] === 'c') || width(a) - width(b));
  }
  const API = { parse, compile, find };
  root.MOLASTRIA_PEAKS = API;
  if (typeof module === 'object' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
