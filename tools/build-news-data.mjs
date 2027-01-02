// Generates single-locale news data bundles (public/news/news-data-zh.js and public/news/news-data-en.js)
// from the canonical bilingual authoring source public/news/news-data.js.
//   node tools/build-news-data.mjs           write both locale bundles
//   node tools/build-news-data.mjs --check   verify both bundles are up to date (exits 1 if stale)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';

const DIR = fileURLToPath(new URL('../public/news/', import.meta.url));
const SRC = `${DIR}news-data.js`;

export function full() {
  const box = { window: {} };
  vm.runInNewContext(readFileSync(SRC, 'utf8'), box);
  if (!box.window.MOLASTRIA_NEWS) {
    throw new Error('public/news/news-data.js did not define window.MOLASTRIA_NEWS');
  }
  return box.window.MOLASTRIA_NEWS;
}

function isBilingualObject(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const keys = Object.keys(v);
  return keys.length === 2 && typeof v.zh === 'string' && typeof v.en === 'string';
}

function projectValue(v, lang) {
  if (isBilingualObject(v)) return v[lang];
  if (Array.isArray(v)) return v.map((x) => projectValue(x, lang));
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = projectValue(val, lang);
    return out;
  }
  return v;
}

function collapseTuple(tuple, lang) {
  return [tuple[0], tuple.length >= 3 ? (lang === 'en' ? tuple[2] : tuple[1]) : tuple[1]];
}

export function project(data, lang) {
  if (lang !== 'zh' && lang !== 'en') {
    throw new Error(`Unsupported locale: ${lang}`);
  }
  const site = Object.fromEntries(
    Object.entries(data.site).map(([k, tuple]) => [k, collapseTuple(tuple, lang)])
  );
  const items = data.items.map((item) => {
    const out = projectValue(item, lang);
    out.press = item.press.map((tuple) => collapseTuple(tuple, lang));
    if (item.code) out.code = collapseTuple(item.code, lang);
    return out;
  });
  const briefs = data.briefs.map((brief) => {
    const out = projectValue(brief, lang);
    out.links = brief.links.map((tuple) => collapseTuple(tuple, lang));
    return out;
  });
  return {
    hero: projectValue(data.hero, lang),
    srcLabel: projectValue(data.srcLabel, lang),
    briefKinds: projectValue(data.briefKinds, lang),
    fields: projectValue(data.fields, lang),
    refs: projectValue(data.refs, lang),
    site,
    items,
    briefs,
    demos: projectValue(data.demos, lang),
  };
}

export function text(lang, data = full()) {
  const projected = project(data, lang);
  return `'use strict';\n// Generated from public/news/news-data.js by tools/build-news-data.mjs — do not edit by hand.\nwindow.MOLASTRIA_NEWS=${JSON.stringify(projected)};\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const data = full();
  const check = process.argv.includes('--check');
  let stale = false;
  for (const lang of ['zh', 'en']) {
    const file = `${DIR}news-data-${lang}.js`;
    const out = text(lang, data);
    const same = existsSync(file) && readFileSync(file, 'utf8') === out;
    if (check) {
      if (!same) {
        stale = true;
        console.error(`stale: public/news/news-data-${lang}.js (run: node tools/build-news-data.mjs)`);
      }
      continue;
    }
    if (!same) writeFileSync(file, out);
    const rawBytes = Buffer.byteLength(out, 'utf8');
    const gzBytes = gzipSync(out, { level: 6 }).length;
    console.log(`public/news/news-data-${lang}.js: ${rawBytes} B raw, ${gzBytes} B gzip`);
  }
  if (stale) process.exit(1);
}
