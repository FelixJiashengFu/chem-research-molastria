// Guards the weekly refresh: compares the rebuilt catalogue with the committed one and fails if it shrank
// noticeably, a source came back empty or vanished, or the snapshot files grew past what the pages should load,
// so a bad crawl never replaces a good snapshot. A source that failed this week keeps last week's entries
// (status "cache"); those are listed, not refused.
//   node tools/check-catalogue.mjs            (run after maintenance/refresh_data.py)
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

// shortcut: fixed size ceilings (about 1.5x the deduplicated snapshot); raise them deliberately if the pages are made to load lazily.
const MAX_BYTES = { 'public/hub/data.js': 1.6e6, 'public/merged-data.js': 2.0e6, 'public/catalog-boot.js': 30e3 };

const now = JSON.parse(fs.readFileSync('public/merged-data.json', 'utf8'));
const hub = JSON.parse(fs.readFileSync('public/hub/data.json', 'utf8'));
let before = null;
try { before = JSON.parse(execSync('git show HEAD:public/merged-data.json', { encoding: 'utf8', maxBuffer: 64 << 20 })); } catch { /* first run */ }

const problems = [];
const count = (d) => d.stats.uniqueEntries;
if (before && count(now) < count(before) * 0.85) problems.push(`entries dropped from ${count(before)} to ${count(now)}`);
const sourceCounts = new Map();
const ids = new Set();
for (const item of now.items) {
  if (ids.has(item.id)) problems.push(`duplicate catalogue id ${item.id}`);
  ids.add(item.id);
  if ('sourceRecords' in item && (!Array.isArray(item.sourceRecords) || item.sourceRecords.length < 2)) {
    problems.push(`item ${item.id} has redundant sourceRecords (length ${Array.isArray(item.sourceRecords) ? item.sourceRecords.length : typeof item.sourceRecords}); omit unless >= 2 hub records`);
  }
  for (const source of new Set(item.sourceIds)) sourceCounts.set(source, (sourceCounts.get(source) || 0) + 1);
}
for (const s of now.sources) {
  if (!s.itemCount) problems.push(`source ${s.id} has no entries`);
  if (s.itemCount !== sourceCounts.get(s.id)) problems.push(`source ${s.id} has an inconsistent count`);
  sourceCounts.delete(s.id);
}
for (const id of sourceCounts.keys()) problems.push(`catalogue refers to unknown source ${id}`);
for (const s of before?.sources || []) if (!now.sources.some((x) => x.id === s.id)) problems.push(`source ${s.id} disappeared`);
if (!now.sources.some((s) => s.id === 'chemrxiv')) problems.push('ChemRxiv entries are missing (run maintenance/refresh_data.py --chemrxiv-only)');
if (now.stats.hubEntries !== hub.items.length || now.stats.uniqueEntries !== now.items.length ||
    now.stats.sources !== now.sources.length || now.stats.duplicates !== hub.items.length + now.stats.atlasEntries - now.items.length) {
  problems.push('catalogue statistics do not match the snapshots');
}
const report = JSON.parse(fs.readFileSync('merge-report.json', 'utf8'));
if (!isDeepStrictEqual(report, now.stats)) problems.push('merge-report.json does not match the combined catalogue');
for (const [file, global, snapshot] of [
  ['public/hub/data.js', 'CHEMVIS_DATA', hub],
  ['public/merged-data.js', 'CHEMRESEARCH_DATA', now],
]) {
  const script = fs.readFileSync(file, 'utf8').trim();
  const prefix = `window.${global} = `;
  if (!script.startsWith(prefix) || !script.endsWith(';') || !isDeepStrictEqual(JSON.parse(script.slice(prefix.length, -1)), snapshot)) {
    problems.push(`${file} does not match its JSON snapshot`);
  }
}
const fmtSize = (bytes) => bytes < 1e5 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1e6).toFixed(2)} MB`;
for (const [file, max] of Object.entries(MAX_BYTES)) {
  const size = fs.statSync(file).size;
  if (size > max) problems.push(`${file} is ${fmtSize(size)}, over ${fmtSize(max)} (lower the per-source caps in maintenance/crawler.py)`);
}

const zh = new Set(hub.sources.filter((s) => s.lang === 'zh').map((s) => s.id));
const intl = hub.items.filter((i) => !zh.has(i.source)).length;
console.log(`catalogue: ${before ? count(before) : '?'} -> ${count(now)} entries; generated ${now.generatedAt}`);
console.log(`hub snapshot: ${hub.items.length} entries, ${intl} from international sources (${(100 * intl / hub.items.length).toFixed(1)}%)`);
for (const s of now.sources) console.log(`  ${s.id.padEnd(15)} ${String(s.itemCount).padStart(4)}  ${s.status || ''}`);
const cached = now.sources.filter((s) => s.status === 'cache').map((s) => s.id);
if (cached.length) console.log(`kept last week's entries (fetch failed this week): ${cached.join(', ')}`);
if (intl * 2 < hub.items.length) console.log('note: international sources are below half of the snapshot');
if (problems.length) {
  console.error('Refusing to publish this snapshot:\n  ' + problems.join('\n  '));
  process.exit(1);
}
