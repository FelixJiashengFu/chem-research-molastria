// Checks the references in public/news/news-data.js against OpenAlex or the DOI's Crossref deposit. The year, first
// author, title and volume must match. Years may differ by one (online vs print year); a title may be a
// prefix or a suffix of the record's (old records drop superscripts such as "13C–1H").
//   node tools/news-refs.mjs            (NODE_USE_SYSTEM_CA=1 behind antivirus HTTPS inspection)
//   node tools/news-refs.mjs hamachi        (only ids containing "hamachi")
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const box = { window: {} };
vm.runInNewContext(readFileSync(new URL('../public/news/news-data.js', import.meta.url), 'utf8'), box);
const only = process.argv[2] || '';
const refs = box.window.MOLASTRIA_NEWS.refs.filter((r) => r.id.includes(only));
const UA = { 'User-Agent': 'MolAstria-reference-check/1.0 (https://molastria.com)' };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Titles in the records carry markup such as <i>…</i>: drop the tags (repeatedly, so nothing tag-like is left), then keep letters and digits only.
const untag = (s) => { let prev; do { prev = s; s = s.replace(/<[^>]*>/g, ''); } while (s !== prev); return s; };
// OpenAlex keeps LaTeX such as \textit{…} in some titles: the commands go too.
const norm = (s) => untag(String(s || '').replace(/\\[a-z]+/gi, '').normalize('NFKD')).replace(/[^a-z0-9]/gi, '').toLowerCase();
const sameTitle = (ours, theirs) => { const o = norm(ours), t = norm(theirs); return t.length > 8 && (o === t || o.startsWith(t) || o.endsWith(t) || t.startsWith(o) || t.endsWith(o)); };
const get = async (url) => {
  for (let i = 0; i < 5; i++) {
    const res = await fetch(url, { headers: UA });
    if (res.status !== 429 && res.status < 500) return res;
    await wait(4000 * (i + 1));
  }
  return fetch(url, { headers: UA });
};

let bad = 0;
for (const r of refs) {
  await wait(300);
  const doi = encodeURIComponent(r.doi).replace(/%2F/g, '/');
  const crossref = r.registry === 'crossref';
  const res = await get(crossref ? `https://api.crossref.org/works/${doi}` : `https://api.openalex.org/works/doi:${doi}`);
  if (!res.ok) { console.log(`FAIL ${r.id}: DOI ${r.doi} → HTTP ${res.status}`); bad++; continue; }
  const response = await res.json(), problems = [];
  const m = crossref ? response.message : response;
  const year = crossref ? (m['published-online'] || m.published)?.['date-parts']?.[0]?.[0] : m.publication_year;
  if (!year || Math.abs(year - r.year) > 1) problems.push(`year ${r.year} vs ${year}`);
  const first = crossref ? m.author?.[0]?.family || '' : m.authorships?.[0]?.raw_author_name || m.authorships?.[0]?.author?.display_name || '';
  const ours = norm(r.authors.split(',')[0]), family = norm(first.split(',')[0].trim().split(/\s+/).pop()), familyFirst = norm(first.split(/[\s,]+/)[0]);
  if (first && !(ours.endsWith(family) || ours.endsWith(familyFirst))) problems.push(`first author ${first}`);
  const title = crossref ? m.title?.[0] : m.title;
  if (!sameTitle(r.title, title)) problems.push(`title "${title}"`);
  const vol = crossref ? m.volume : m.biblio?.volume;
  if (r.vol && vol && String(vol) !== String(r.vol)) problems.push(`volume ${r.vol} vs ${vol}`);
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${r.id}${problems.length ? ': ' + problems.join('; ') : ''}`);
  if (problems.length) bad++;
}
console.log(bad ? `\n${bad} of ${refs.length} references need attention` : `\nall ${refs.length} references match their DOI record`);
process.exit(bad ? 1 : 0);
