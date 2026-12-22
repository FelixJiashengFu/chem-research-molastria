import { citationText } from './e2e/markup.mjs';

const folded = (s) => citationText(s).normalize('NFKD').toLowerCase();
export const norm = (s) => folded(s).replace(/[^a-z0-9]/g, '');

// A publisher's U+FFFD may stand for zero or one lost letter. Track possible prefix
// lengths without building a regular expression from a remote title.
export function sameTitle(ours, theirs, prefix = false) {
  const o = norm(ours), t = folded(theirs).replace(/[^a-z0-9\uFFFD]/g, '');
  if (!/[a-z0-9]/.test(t)) return false;
  if (!t.includes('\uFFFD')) return prefix ? o.startsWith(t) : o === t;
  let positions = new Set([0]);
  for (const c of t) {
    const next = new Set();
    for (const i of positions) {
      if (c === '\uFFFD') next.add(i);
      if (i < o.length && (c === '\uFFFD' || o[i] === c)) next.add(i + 1);
    }
    if (!next.size) return false;
    positions = next;
  }
  return prefix || positions.has(o.length);
}
