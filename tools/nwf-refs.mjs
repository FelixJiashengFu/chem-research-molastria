// Checks the references of the neural-network wavefunction section (tools/nwf/refs.json and refs-c.json): every DOI must resolve on
// OpenAlex (Crossref's data) and its year, first author, title and volume must match (years may differ by one: online vs print year).
// A reference without a DOI is checked against its arXiv record instead (title and first author). When a reference has both, the
// arXiv number is checked too, so that the link next to the DOI leads to the same paper (--no-arxiv skips this second check).
//   node tools/nwf-refs.mjs            (NODE_USE_SYSTEM_CA=1 behind antivirus HTTPS inspection)
//   node tools/nwf-refs.mjs pfau       (only ids containing "pfau")
import { existsSync, readFileSync } from 'node:fs';

const only = process.argv.slice(2).find((a) => !a.startsWith('--')) || '', both = !process.argv.includes('--no-arxiv');
const refs = ['refs.json', 'refs-c.json'].map((f) => new URL(`nwf/${f}`, import.meta.url)).filter((u) => existsSync(u)).flatMap((u) => JSON.parse(readFileSync(u, 'utf8'))).filter((r) => r.id.includes(only));
const UA = { 'User-Agent': 'literature-check/1.0' };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Titles in the records carry markup such as <i>…</i>: drop the tags (repeatedly, so nothing tag-like is left), then keep letters and digits only.
const untag = (s) => { let prev; do { prev = s; s = s.replace(/<[^>]*>/g, ''); } while (s !== prev); return s; };
// Letters that NFKD leaves alone (Đurić, Łukasz, Bjørn) are mapped by hand.
const LETTERS = { đ: 'd', Đ: 'D', ł: 'l', Ł: 'L', ø: 'o', Ø: 'O', ß: 'ss', æ: 'ae', Æ: 'AE', œ: 'oe', ð: 'd', þ: 'th', ı: 'i' };
const norm = (s) => untag(String(s || '').normalize('NFKD')).replace(/[đĐłŁøØßæÆœðþı]/g, (c) => LETTERS[c]).replace(/[^a-z0-9]/gi, '').toLowerCase();
const sameTitle = (ours, theirs) => { const o = norm(ours), t = norm(theirs); return t.length > 8 && (o === t || o.startsWith(t) || o.endsWith(t) || t.startsWith(o) || t.endsWith(o) || (o.length > 20 && t.includes(o))); }; // old records wrap the title, e.g. "IX. On the laws … In a letter addressed to …"
const get = async (url) => {
  for (let i = 0; i < 5; i++) {
    const res = await fetch(url, { headers: UA });
    if (res.status !== 429 && res.status < 500) return res;
    await wait(4000 * (i + 1));
  }
  return fetch(url, { headers: UA });
};

// All arXiv numbers are asked for in a few calls (arXiv wants three seconds between calls). Preprints change their title on the way
// to a journal, so for a reference that also has a DOI only the first author has to match.
const ax = {}, ids = refs.filter((r) => r.arxiv && (both || !r.doi)).map((r) => r.arxiv);
const text = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
for (let i = 0; i < ids.length; i += 40) {
  const res = await get(`https://export.arxiv.org/api/query?max_results=40&id_list=${ids.slice(i, i + 40).map(encodeURIComponent).join(',')}`), xml = res.ok ? await res.text() : '';
  for (const e of xml.split('<entry>').slice(1)) { const id = (e.match(/<id>https?:\/\/arxiv\.org\/abs\/([^<]+?)(?:v\d+)?<\/id>/) || [])[1]; ax[id] = { title: text((e.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '').trim(), first: text((e.match(/<name>([^<]+)<\/name>/) || [])[1] || '') }; }
  if (i + 40 < ids.length) await wait(3200);
}
const sameFirst = (r, first) => first && norm(r.authors.split(',')[0].replace(/\s+et al\.?$/, '')).endsWith(norm(first.split(/\s+/).pop()));

let bad = 0;
for (const r of refs) {
  const a = ax[r.arxiv];
  if (!r.doi) {
    if (!r.arxiv) { const res = await get(r.url); console.log(`${res.ok ? 'ok  ' : 'FAIL'} ${r.id} (${r.url})${res.ok ? '' : `: HTTP ${res.status}`}`); if (!res.ok) bad++; continue; }
    const ok = a && sameTitle(r.title, a.title) && sameFirst(r, a.first);
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${r.id} (arXiv:${r.arxiv})${ok ? '' : `: "${a?.title}" by ${a?.first}`}`);
    if (!ok) bad++;
    continue;
  }
  await wait(300);
  const res = await get(`https://api.openalex.org/works/doi:${encodeURIComponent(r.doi).replace(/%2F/g, '/')}`);
  if (!res.ok) { console.log(`FAIL ${r.id}: DOI ${r.doi} → HTTP ${res.status}`); bad++; continue; }
  const m = await res.json(), problems = [];
  if (Math.abs(m.publication_year - (r.recordYear || r.year)) > 1) problems.push(`year ${r.recordYear || r.year} vs ${m.publication_year}`); // recordYear: the DOI points to a later reprint (see the note)
  // recordFirst: the record's author order is wrong (see the note), so compare against the name it puts first
  const first = m.authorships?.[0]?.raw_author_name || m.authorships?.[0]?.author?.display_name || '';
  const ours = norm(r.recordFirst || r.authors.split(',')[0].replace(/\s+et al\.?$/, '')) , family = norm(first.split(',')[0].trim().split(/\s+/).pop()), familyFirst = norm(first.split(/[\s,]+/)[0]);
  if (first && !r.garbled && !(ours.includes(family) || ours.includes(familyFirst))) problems.push(`first author ${first}`);
  if (!r.garbled && !sameTitle(r.title, m.title)) problems.push(`title "${m.title}"`); // garbled: the record's non-ASCII letters are broken, so only year and volume can be compared
  const vol = m.biblio?.volume;
  if (r.vol && vol && String(vol) !== String(r.vol) && !String(vol).endsWith(`-${r.vol}`)) problems.push(`volume ${r.vol} vs ${vol}`);
  if (r.arxiv && both && !sameFirst(r, a?.first || '')) problems.push(`arXiv:${r.arxiv} is "${a?.title}" by ${a?.first}`);
  console.log(`${problems.length ? 'FAIL' : 'ok  '} ${r.id}${problems.length ? ': ' + problems.join('; ') : ''}`);
  if (problems.length) bad++;
}
console.log(bad ? `\n${bad} of ${refs.length} references need attention` : `\nall ${refs.length} references match their DOI record`);
process.exit(bad ? 1 : 0);
