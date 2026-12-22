// HTML parsing shared by Node checks and bibliographic metadata readers.
// Install with the existing npm ci --prefix tools/e2e step. No scripting or resource loads.
import { parse, parseFragment } from 'parse5';

export function* elements(markup, fragment = false) {
  const pending = [fragment ? parseFragment(markup) : parse(markup, { scriptingEnabled: false })];
  while (pending.length) {
    const node = pending.pop();
    if (node.tagName) yield node;
    const children = node.content?.childNodes || node.childNodes || [];
    for (let i = children.length - 1; i >= 0; i--) pending.push(children[i]);
  }
}

export function citationText(value) {
  const raw = String(value ?? '');
  if (!/[<&]/.test(raw)) return raw;
  const pending = [parseFragment(raw)], chunks = [];
  while (pending.length) {
    const node = pending.pop();
    if (node.nodeName === '#text') chunks.push(node.value);
    if (['script', 'style', 'template'].includes(node.tagName)) continue;
    const children = node.childNodes || [];
    for (let i = children.length - 1; i >= 0; i--) pending.push(children[i]);
  }
  return chunks.join('');
}
