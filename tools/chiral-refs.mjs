// Checks the references of the chirality section (tools/chiral/refs.json and refs-c.json): every DOI must resolve in Crossref (OpenAlex is asked
// only when Crossref has no record) and its year, first author, title and volume must match (years may differ by one: online vs print year).
// A reference without a DOI is checked against its arXiv record (title and first author), one with only a web address by asking for that page.
// A retraction or correction notice that Crossref links to the paper is reported too, so a retracted paper cannot slip in unnoticed.
//   node tools/chiral-refs.mjs            (NODE_USE_SYSTEM_CA=1 behind antivirus HTTPS inspection)
//   node tools/chiral-refs.mjs kagan      (only ids containing "kagan")
import { readRefs } from './chiral-build.mjs';

const only = process.argv[2] || '';
const refs = readRefs().filter((r) => r.id.includes(only));
const UA = { 'User-Agent': 'literature-check/1.0' };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Titles in the records carry markup such as <i>…</i> and escaped entities: drop them (repeatedly, so nothing tag-like is left), then keep letters and digits only.
const untag = (s) => { let prev; do { prev = s; s = s.replace(/<[^>]*>/g, ''); } while (s !== prev); return s; };
// Old ACS records spell Greek letters out (".alpha.") and type the letter O as a zero, so both sides are brought to that form.
const GREEK = { α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', π: 'pi' };
const norm = (s) => untag(String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').normalize('NFKD')).replace(/[αβγδπ]/g, (g) => GREEK[g]).replace(/[^a-z0-9]/gi, '').toLowerCase().replace(/0/g, 'o');
const sameTitle = (ours, theirs) => { const o = norm(ours), t = norm(theirs); return t.length > 8 && (o === t || o.startsWith(t) || o.endsWith(t) || t.startsWith(o) || t.endsWith(o) || (o.length > 20 && t.includes(o))); };
const get = async (url) => {
  let res;
  for (let i = 0; i < 6; i++) {
    try { res = await fetch(url, { headers: UA }); if (res.status !== 429 && res.status < 500) return res; } catch (e) { res = { ok: false, status: e.cause?.code || e.message }; }
    await wait(5000 * (i + 1));
  }
  return res;
};
const slug = (doi) => encodeURIComponent(doi).replace(/%2F/g, '/');
// One shape for both registries: { years, first: { family, given }, title, vol, notices }
async function record(doi) {
  const res = await get(`https://api.crossref.org/works/${slug(doi)}`);
  if (res.ok) {
    const m = (await res.json()).message, a = m.author?.[0];
    const years = ['issued', 'published-print', 'published-online', 'published'].map((k) => m[k]?.['date-parts']?.[0]?.[0]).filter(Boolean);
    return { years, first: a ? [a.family || a.name || '', a.given || ''] : [], title: [m.title?.[0], m.subtitle?.[0]].filter(Boolean).join(' '), short: m.title?.[0], vol: m.volume, notices: (m['updated-by'] || []).map((u) => `${u.type} ${u.DOI}`) };
  }
  if (res.status !== 404) return { error: `Crossref HTTP ${res.status}` };
  const oa = await get(`https://api.openalex.org/works/doi:${slug(doi)}`);
  if (!oa.ok) return { error: `not in Crossref, OpenAlex HTTP ${oa.status}` };
  const m = await oa.json(), n = m.authorships?.[0]?.raw_author_name || m.authorships?.[0]?.author?.display_name || '';
  return { years: [m.publication_year], first: [n.split(',')[0].trim().split(/\s+/).pop(), n.split(/[\s,]+/)[0]], title: m.title, short: m.title, vol: m.biblio?.volume, notices: m.is_retracted ? ['retraction (OpenAlex)'] : [] };
}

let bad = 0;
for (const r of refs) {
  await wait(450);
  const problems = [];
  if (r.doi) {
    const m = await record(r.doi);
    if (m.error) problems.push(m.error);
    else {
      const want = r.recordYear || r.year; // recordYear: the DOI points to a later reprint (see the note)
      if (!m.years.some((y) => Math.abs(y - want) <= 1)) problems.push(`year ${want} vs ${m.years.join('/')}`);
      const ours = norm(r.recordFirst || r.authors.split(',')[0].replace(/\s+et al\.?$/, '')); // recordFirst: the record's author order or spelling is wrong (see the note)
      if (m.first.length && !m.first.some((x) => x && ours.includes(norm(x)) && norm(x).length > 1)) problems.push(`first author ${m.first.filter(Boolean).join(', ')}`);
      if (!r.recordTitle && !sameTitle(r.title, m.title) && !sameTitle(r.title, m.short)) problems.push(`title "${m.title}"`); // recordTitle: the record's title is empty or garbled (see the note)
      if (r.vol && m.vol && String(m.vol) !== String(r.vol) && !String(m.vol).endsWith(`-${r.vol}`)) problems.push(`volume ${r.vol} vs ${m.vol}`);
      const hard = m.notices.filter((n) => /retract|withdraw|concern/i.test(n));
      if (hard.length && !r.retracted) problems.push(`has a notice: ${hard.join(', ')}`); // retracted: the text says so
      else if (m.notices.length) console.log(`     ${r.id}: ${m.notices.join(', ')}`);
    }
  } else if (r.arxiv) {
    await wait(3000);
    const res = await get(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(r.arxiv)}`), xml = res.ok ? await res.text() : '';
    const entry = xml.split('<entry>')[1] || '', title = (entry.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '', first = (entry.match(/<name>([^<]+)<\/name>/) || [])[1] || '';
    if (!title || !sameTitle(r.title, title) || !norm(r.authors.split(',')[0]).endsWith(norm(first.split(/\s+/).pop()))) problems.push(`arXiv says "${title.trim()}" by ${first}`);
  } else {
    const res = await get(r.url);
    if (!res.ok) problems.push(`${r.url} → HTTP ${res.status}`);
  }
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${r.id}${problems.length ? ': ' + problems.join('; ') : ''}`);
  if (problems.length) bad++;
}
console.log(bad ? `\n${bad} of ${refs.length} references need attention` : `\nall ${refs.length} references match their record`);
process.exit(bad ? 1 : 0);
