// 世界 AI 材料实验室（public/ai-labs/al-data.js）的文献逐条核对：题目、第一作者、年份、期刊、卷号要和 DOI 的登记记录一致。
// arXiv 的 DOI 在 DataCite，其余在 Crossref；同时列出登记在案的更正、撤稿和关注声明。
//   node tools/ai-labs-refs.mjs            （杀毒软件拦 HTTPS 时加 NODE_USE_SYSTEM_CA=1）
//   node tools/ai-labs-refs.mjs alab       （只查 id 里含 alab 的）
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const box = { window: {} };
vm.runInNewContext(readFileSync(new URL('../public/ai-labs/al-data.js', import.meta.url), 'utf8'), box);
const refs = box.window.MOLASTRIA_AILABS.refs.filter((r) => r.id.includes(process.argv[2] || ''));
const UA = { 'User-Agent': 'MolAstria-reference-check/1.0 (https://molastria.com)' };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const untag = (s) => { let prev; do { prev = s; s = s.replace(/<[^>]*>/g, ''); } while (s !== prev); return s; };
const norm = (s) => untag(String(s || '').replace(/&amp;/g, '&').normalize('NFKD')).replace(/[‐‑–—]/g, '-').replace(/[^a-z0-9]/gi, '').toLowerCase();
const same = (a, b) => { const o = norm(a), t = norm(b); return t.length > 3 && (o === t || o.startsWith(t) || t.startsWith(o) || o.endsWith(t) || t.endsWith(o)); };
async function get(url) {
  for (let i = 0; i < 6; i++) {
    const res = await fetch(url, { headers: UA }).catch(() => null);
    if (res && res.status !== 429 && res.status < 500) return res;
    await wait(3000 * (i + 1));
  }
  throw new Error(`no answer from ${new URL(url).hostname}`);
}
async function record(doi) {
  const id = encodeURIComponent(doi).replace(/%2F/g, '/');
  if (/^10\.48550\//i.test(doi)) {
    const res = await get(`https://api.datacite.org/dois/${id}`);
    if (!res.ok) return null;
    const a = (await res.json()).data.attributes;
    return { title: a.titles[0]?.title, first: a.creators[0]?.familyName || a.creators[0]?.name || '', years: [a.publicationYear], journal: 'arXiv', notices: [] };
  }
  const res = await get(`https://api.crossref.org/works/${id}`);
  if (!res.ok) return null;
  const m = (await res.json()).message;
  return { title: m.title?.[0], first: m.author?.[0]?.family || m.author?.[0]?.name || '', years: [m['published-online'], m['published-print'], m.published].map((d) => d?.['date-parts']?.[0]?.[0]).filter(Boolean), journal: m['container-title']?.[0] || m.institution?.[0]?.name || '', vol: m.volume, notices: (m['updated-by'] || []).map((u) => `${u.type} ${u.DOI}`) };
}

let bad = 0, next = 0;
async function worker() {
  while (next < refs.length) {
    const r = refs[next++], m = await record(r.doi), problems = [];
    if (!m) problems.push('DOI not found');
    else {
      if (!same(r.title, m.title)) problems.push(`title "${m.title}"`);
      if (!norm(r.authors.replace(/ et al\.$/, '').split(',')[0]).endsWith(norm(m.first.split(',')[0]))) problems.push(`first author ${m.first}`);
      if (!m.years.some((y) => Math.abs(y - r.year) <= 1)) problems.push(`year ${r.year} vs ${m.years}`);
      if (m.journal && !r.pre && !same(r.journal, m.journal)) problems.push(`journal ${m.journal}`);
      if (r.vol && m.vol && String(r.vol) !== String(m.vol)) problems.push(`volume ${r.vol} vs ${m.vol}`);
    }
    if (problems.length) bad++;
    console.log(`${problems.length ? 'FAIL' : 'ok  '} ${r.id}${problems.length ? `: ${problems.join('; ')}` : ''}${m?.notices.length ? `  [${m.notices.join(', ')}]` : ''}`);
    await wait(120);
  }
}
await Promise.all([worker(), worker(), worker()]);
console.log(bad ? `\n${bad} of ${refs.length} references need attention` : `\nall ${refs.length} references match their DOI record`);
process.exit(bad ? 1 : 0);
