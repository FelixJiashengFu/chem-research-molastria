// 谱图馆：从 sp-data.js 和十一个 sp-m-*.js 生成轻量索引 public/spectra/sp-index.js（window.MOLASTRIA_SPECTRA_INDEX）。
//   node tools/spectra/build-index.mjs          生成 / 更新 public/spectra/sp-index.js
//   node tools/spectra/build-index.mjs --check  检查 public/spectra/sp-index.js 是否最新
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

const SPECTRA_DIR = new URL('../../public/spectra/', import.meta.url);
const OUT_FILE = new URL('sp-index.js', SPECTRA_DIR);

const normText = (s) => String(s || '').toLowerCase().replace(/[–—−]/g, '-').replace(/\s+/g, ' ').trim();
const hasCJK = (s) => /[㐀-鿿]/.test(s);
const stemEn = (w) => {
  if (w.length < 4 || hasCJK(w)) return w;
  if (w.endsWith('ical') && w.length >= 7) return w.slice(0, -4);
  if (w.endsWith('ation') && w.length >= 8) return w.slice(0, -5);
  if (w.endsWith('ity') && w.length >= 6) return w.slice(0, -3);
  if (w.endsWith('ing') && w.length >= 6) return w.slice(0, -3);
  if (w.endsWith('ic') && w.length >= 5) return w.slice(0, -2);
  if (w.endsWith('es') && w.length >= 5 && !/(?:ss|us|is)$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && w.length >= 5 && !/(?:ss|us|is|ms|ps|xs|ds|bs|ls|rs)$/.test(w)) return w.slice(0, -1);
  return w;
};
const extractTokens = (text) => {
  const out = new Set();
  for (const raw of text.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) || []) {
    out.add(raw);
    out.add(stemEn(raw));
    if (raw.includes('-')) {
      const joined = raw.replace(/-/g, '');
      out.add(joined);
      out.add(stemEn(joined));
      for (const p of raw.split('-')) {
        if (p) { out.add(p); out.add(stemEn(p)); }
      }
    }
  }
  return out;
};

const SYN_PHRASES = ['nuclear magnetic', 'mass spectrometry', 'x-ray diffraction', 'mass spec'];
const EN_STOP = new Set([
  'the', 'and', 'of', 'to', 'in', 'a', 'an', 'is', 'are', 'for', 'with', 'from', 'that', 'this',
  'which', 'how', 'whether', 'all', 'by', 'on', 'as', 'or', 'it', 'its', 'can', 'be', 'not', 'at',
  'have', 'has', 'what', 'each', 'their', 'into', 'more', 'than', 'also', 'only', 'very', 'some',
  'such', 'when', 'where', 'between', 'through', 'about', 'after', 'before', 'under', 'over',
  'other', 'different', 'same', 'used', 'using', 'they', 'them', 'these', 'those', 'will', 'would',
  'could', 'should', 'may', 'might', 'been', 'being', 'was', 'were', 'do', 'does', 'did', 'but',
  'if', 'so', 'up', 'out', 'no', 'yes', 'one', 'two', 'three', 'most', 'much', 'many', 'any',
  'both', 'either', 'neither', 'too', 'just', 'even', 'still', 'well', 'back', 'then', 'now',
  'here', 'there', 'why', 'who', 'whom', 'whose', 'because', 'since', 'while', 'until', 'during',
  'without', 'within', 'along', 'across', 'around', 'behind', 'below', 'above', 'near', 'off',
  'down', 'away',
]);

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ!$%&()*+,-./:<=>?@[]^_{|}~';

export function buildIndexCode(dir = SPECTRA_DIR) {
  const win = { console };
  win.window = win;
  win.globalThis = win;
  const ctx = vm.createContext(win);
  vm.runInContext(readFileSync(new URL('sp-data.js', dir), 'utf8'), ctx, { filename: 'sp-data.js' });
  const D = win.MOLASTRIA_SPECTRA;
  const famById = Object.fromEntries(D.families.map((f) => [f.id, f]));
  const famIds = D.families.map((f) => f.id);
  const kindKeys = Object.keys(D.kinds);
  const genKind = {};
  for (const [k, list] of Object.entries(D.genKinds)) for (const g of list) genKind[g] = k;
  const figKey = (f) => (f.gen ? 'gen' : Object.keys(D.figKinds).find((k) => f[k] != null));
  const kindOf = (f) => f.kind || (f.gen ? genKind[f.gen] : D.figKinds[figKey(f)]) || 'sketch';

  const methodFiles = readdirSync(dir).filter((f) => /^sp-m-.*\.js$/.test(f)).sort();
  const byFile = [];
  for (const file of methodFiles) {
    const before = (win.MOLASTRIA_SPECTRA_METHODS || []).length;
    vm.runInContext(readFileSync(new URL(file, dir), 'utf8'), ctx, { filename: file });
    const added = (win.MOLASTRIA_SPECTRA_METHODS || []).slice(before);
    for (const m of added) byFile.push({ m, file });
  }
  const ordered = D.families.flatMap((f) => byFile.filter(({ m }) => m.fam === f.id));

  const rawTells = ordered.map(({ m }) => {
    const baseText = normText(`${m.id} ${m.abbr || ''} ${m.name.zh} ${m.name.en} ${m.one.zh} ${m.one.en} ${famById[m.fam].name.zh} ${famById[m.fam].name.en}`);
    const baseToks = extractTokens(baseText);
    const tellsZhRaw = (m.tells || []).map((t) => t.zh).join(' ');
    const rawCjk = [...new Set(tellsZhRaw.match(/[㐀-鿿]+/g) || [])].filter((r) => !baseText.includes(r));
    const cjkRuns = rawCjk.filter((r, i) => !rawCjk.some((o, j) => j !== i && o.length > r.length && o.includes(r)));
    const tellsEnRaw = normText((m.tells || []).map((t) => `${t.zh} ${t.en}`).join(' '));
    const seenToks = new Set(baseToks);
    const tellsEnWords = [];
    for (const w of tellsEnRaw.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) || []) {
      if (w.length < 2 || /^\d+$/.test(w) || EN_STOP.has(w)) continue;
      const st = stemEn(w);
      if (seenToks.has(w) || seenToks.has(st)) continue;
      seenToks.add(w);
      seenToks.add(st);
      tellsEnWords.push(w);
    }
    const synPhrases = SYN_PHRASES.filter((p) => tellsEnRaw.includes(p) && !baseText.includes(p));
    return [...cjkRuns, ...synPhrases, ...tellsEnWords].filter(Boolean).join(' ');
  });

  // Escape any literal backtick before applying the lossless phrase table.
  let pool = ordered.flatMap(({ m }, i) => [m.name.zh, m.name.en, m.one.zh, m.one.en, rawTells[i]].map((s) => s.replace(/`/g, '``')));
  const dict = [];
  const N = ALPHABET.length;
  const codeFor = (i) => (i < N ? `\`${ALPHABET[i]}` : i < 2 * N ? `\`;${ALPHABET[i - N]}` : `\`#${i.toString(36)};`);
  const tokRe = /(`(?:`|;[^`]|#[0-9a-z]+;|[^`;#]))/;

  for (let round = 0; round < 320; round++) {
    const counts = new Map();
    for (const s of pool) {
      const parts = s.split(tokRe);
      for (let idx = 0; idx < parts.length; idx += 2) {
        const seg = parts[idx];
        for (const w of seg.match(/[a-zA-Z]{4,}/g) || []) counts.set(w, (counts.get(w) || 0) + 1);
        for (const p of seg.match(/ [a-z]{2,4} /g) || []) counts.set(p, (counts.get(p) || 0) + 1);
        for (const run of seg.match(/[㐀-鿿]{2,}/g) || []) {
          for (let len = 2; len <= 4 && len <= run.length; len++) {
            for (let i = 0; i <= run.length - len; i++) {
              const sub = run.slice(i, i + len);
              counts.set(sub, (counts.get(sub) || 0) + 1);
            }
          }
        }
      }
    }
    const codeLen = Buffer.byteLength(codeFor(dict.length));
    let best = null;
    let bestSave = 4;
    for (const [sub, c] of counts) {
      if (c < 3) continue;
      const b = Buffer.byteLength(sub);
      const save = (b - codeLen) * c - (b + 3);
      if (save > bestSave || (save === bestSave && best !== null && sub < best)) {
        bestSave = save;
        best = sub;
      }
    }
    if (!best) break;
    const tok = codeFor(dict.length);
    dict.push(best);
    pool = pool.map((s) => s.split(tokRe).map((part, idx) => (idx % 2 ? part : part.split(best).join(tok))).join(''));
  }

  const rows = ordered.map(({ m, file }, i) => {
    let fkMask = 0;
    for (const k of new Set((m.figs || []).map(kindOf))) fkMask |= 1 << kindKeys.indexOf(k);
    const customFile = file === `sp-m-${m.fam}.js` ? '' : file;
    return [
      m.id,
      famIds.indexOf(m.fam),
      m.core ? 1 : 0,
      m.abbr || '',
      pool[i * 5],
      pool[i * 5 + 1],
      pool[i * 5 + 2],
      pool[i * 5 + 3],
      fkMask,
      (m.figs || []).length,
      m.table || '',
      pool[i * 5 + 4],
      ...(customFile ? [customFile] : []),
    ];
  });

  // Place data in one JSON string, with no raw HTML delimiters or line separators.
  const data = JSON.stringify(JSON.stringify([famIds, kindKeys, dict, ALPHABET, rows]))
    .replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')
    .replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
  return [
    '// Generated by tools/spectra/build-index.mjs from sp-data.js and sp-m-*.js: do not edit by hand.',
    `(()=>{const [F,K,D,A,R]=JSON.parse(${data}),u=(s)=>s.replace(/\`(\`|;([^\`])|#([0-9a-z]+);|([^\`;#]))/g,(_,g,a,b,c)=>g==='\`'?'\`':D[b?parseInt(b,36):a?A.length+A.indexOf(a):A.indexOf(c)]);window.MOLASTRIA_SPECTRA_INDEX=R.map(([id,fi,core,abbr,nz,ne,oz,oe,fm,figCount,table,ts,cf])=>({id,fam:F[fi],file:cf||\`sp-m-\${F[fi]}.js\`,...(core?{core:true}:{}),...(abbr?{abbr}:{}),name:{zh:u(nz),en:u(ne)},one:{zh:u(oz),en:u(oe)},figKinds:K.filter((_,i)=>fm&(1<<i)),figCount,...(table?{table}:{}),tells:u(ts)}));})();`,
    '',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const code = buildIndexCode();
  if (process.argv.includes('--check')) {
    const existing = readFileSync(OUT_FILE, 'utf8');
    if (existing !== code) {
      console.error('public/spectra/sp-index.js is out of date. Run: node tools/spectra/build-index.mjs');
      process.exit(1);
    }
    console.log('sp-index.js is up to date.');
  } else {
    writeFileSync(OUT_FILE, code);
    console.log(`sp-index.js: ${(Buffer.byteLength(code) / 1024).toFixed(1)} KB (${Buffer.byteLength(code)} B)`);
  }
}
