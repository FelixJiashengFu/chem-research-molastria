// Freshness and link-routing checks for generated SEO outputs in public/:
//   node --test tools/seo-sync-test.mjs
// Verifies that checked-in public/resources/index.html, public/sitemap.xml,
// public/hub/network.html, and all 25 public/guide/p*.html pages stay synced
// with public/merged-data.js and public/atlas/content.js. The text pages of the chapters (public/read/) and the text at the
// top of the teaching sections exist only after tools/build-seo.ts has run (on every deploy); without them those checks are skipped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { books } from './chapter-pages.mjs';

const pub = new URL('../public/', import.meta.url);
const readPub = (rel) => readFileSync(new URL(rel, pub), 'utf8');

const win = {};
new Function('window', readPub('atlas/resources.js'))(win);
new Function('window', readPub('atlas/guides-zh.js'))(win);
new Function('window', readPub('merged-data.js'))(win);

const content = win.CHEMDB_CONTENT;
const data = win.CHEMRESEARCH_DATA;
const guides = content.guides;
const itemCount = data.items.length;
const atlasCount = content.resources.length;
const chapterCount = guides.length;

test('public/hub/network.html routes handbook footer link to ../manual/index.html', () => {
  const html = readPub('hub/network.html');
  assert.doesNotMatch(html, /href="\.\.\/guide\/index\.html"/, 'network.html should have no legacy ../guide/index.html links');
  assert.match(html, /<a href="\.\.\/manual\/index\.html">说明讲解手册<\/a>/, 'network.html footer should link 说明讲解手册 to ../manual/index.html');
});

test('public/resources/index.html stays synced with merged-data.js and atlas/content.js', () => {
  const html = readPub('resources/index.html');
  assert.doesNotMatch(html, /href="\.\.\/guide\/index\.html"/, 'resources/index.html should have no legacy ../guide/index.html links');
  assert.match(html, new RegExp(`<p class="lead">${itemCount} 条去重后的资源`), `resources/index.html lead should report ${itemCount} items`);
  assert.match(html, new RegExp(`ChemDB Atlas · ${atlasCount} 条`), `resources/index.html should report ${atlasCount} Atlas resources`);
  assert.match(html, new RegExp(`"numberOfItems":${itemCount}`), `resources/index.html JSON-LD should report ${itemCount} items`);
  assert.match(html, new RegExp(`<a href="\\.\\.\/manual\/index\\.html">${chapterCount} 章讲解<\\/a>`), `resources/index.html footer should link ${chapterCount} chapters to ../manual/index.html`);
});

test('public/sitemap.xml indexes /manual/, /manual/?lang=en, and all static chapters with higher manual priority', () => {
  const xml = readPub('sitemap.xml');
  const getPriority = (loc) => {
    const escaped = loc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = xml.match(new RegExp(`<url><loc>${escaped}<\\/loc>[\\s\\S]*?<priority>([0-9.]+)<\\/priority>`));
    return m ? Number(m[1]) : null;
  };
  const manualPr = getPriority('https://molastria.com/manual/');
  const manualEnPr = getPriority('https://molastria.com/manual/?lang=en');
  const guidePr = getPriority('https://molastria.com/guide/');
  assert.ok(manualPr !== null, 'sitemap.xml must include https://molastria.com/manual/');
  assert.ok(manualEnPr !== null, 'sitemap.xml must include https://molastria.com/manual/?lang=en');
  assert.ok(guidePr !== null, 'sitemap.xml must include https://molastria.com/guide/');
  assert.ok(manualPr > guidePr, `manual/ priority (${manualPr}) should be higher than guide/ priority (${guidePr})`);
  for (const g of guides) {
    assert.ok(xml.includes(`<loc>https://molastria.com/guide/${g.id}.html</loc>`), `sitemap.xml missing guide/${g.id}.html`);
  }
});

test('all 25 static guide chapter pages omit browser-translation notice and include bilingual English handoff', () => {
  assert.equal(chapterCount, 25, 'expected 25 handbook chapters');
  for (const g of guides) {
    const html = readPub(`guide/${g.id}.html`);
    assert.doesNotMatch(html, /browser.?s translate feature/i, `${g.id}.html should not tell readers to use browser translation`);
    assert.ok(
      html.includes(`<a class="sg-en-link" href="../manual/index.html?lang=en#${g.id}" translate="no">English edition</a>`),
      `${g.id}.html missing always-visible English edition toolbar link`,
    );
    assert.ok(
      html.includes(`<a class="sg-reader-link" href="../manual/index.html#${g.id}">`),
      `${g.id}.html missing Open in reader toolbar link`,
    );
    assert.ok(
      html.includes(`<a class="sg-handoff-btn" href="../manual/index.html?lang=en#${g.id}">Read this chapter in English`),
      `${g.id}.html missing Read this chapter in English CTA button`,
    );
  }
});

// ── after tools/build-seo.ts: the chapters have text and addresses of their own ───────────────────────────
const SITE = 'https://molastria.com/';
const built = existsSync(new URL('read/', pub)) ? {} : { skip: 'public/read/ is written by tools/build-seo.ts at deploy' };
const attr = (html, re) => (html.match(re) || [])[1]?.replace(/&amp;/g, '&');
/** What a reader without scripts sees: no script, style or head, the contents of <noscript> included. */
const visible = (html) => html.slice(html.indexOf('<body')).replace(/<(script|style|template|svg)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const inSitemap = (xml) => new Map([...xml.matchAll(/<url><loc>([^<]+)<\/loc>([\s\S]*?)<\/url>/g)].map((m) => [m[1].replace(/&amp;/g, '&'), m[2].replace(/&amp;/g, '&')]));

test('every chapter has a text page in Chinese and in English, each naming the other, and both are in the sitemap', built, () => {
  const map = inSitemap(readPub('sitemap.xml'));
  let pages = 0;
  for (const b of books()) for (const { id } of b.langs.zh.chapters) {
    const zh = `${SITE}read/${b.book}/${id}.html`, en = `${SITE}read/${b.book}/${id}.en.html`;
    for (const [url, lang, other] of [[zh, 'zh-CN', en], [en, 'en', zh]]) {
      const html = readPub(url.slice(SITE.length)), at = `${b.book}/${id} (${lang})`; pages++;
      assert.match(html, new RegExp(`^<!doctype html>\\n<html lang="${lang}">`), at);
      assert.equal(attr(html, /<link rel="canonical" href="([^"]+)">/), url, at);
      for (const [code, href] of [['zh-CN', zh], ['en', en], ['x-default', zh]]) {
        assert.equal(attr(html, new RegExp(`<link rel="alternate" hreflang="${code}" href="([^"]+)">`)), href, at);
        assert.ok(map.get(url)?.includes(`hreflang="${code}" href="${href}"`), `${at}: sitemap`);
      }
      assert.equal(attr(html, /<meta property="og:locale" content="([^"]+)">/), lang === 'en' ? 'en_US' : 'zh_CN', at);
      const ld = JSON.parse(attr(html, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/).replace(/\\u003c/g, '<'));
      assert.deepEqual([ld[0]['@type'], ld[0].url, ld[1]['@type'], ld[1].itemListElement.length], ['LearningResource', url, 'BreadcrumbList', 3], at);
      assert.equal((html.match(/<h1\b/g) || []).length, 1, at); assert.ok(visible(html).length > 600, at);
      // the language is part of the address: the Chinese page goes to the English one for a visitor who chose English; neither waits for a dictionary
      assert.doesNotMatch(html, /dataset\.i18n="pending"/, at);
      assert.ok(html.includes(`location.replace("${other.split('/').pop()}"+${lang === 'en' ? '' : 'location.search+'}location.hash)`), at);
      assert.match(html, /data-section="[a-z]/, at);
    }
  }
  assert.ok(pages >= 540, `${pages} pages`);
});

test('the teaching sections show their title and every chapter before any script runs, in both languages', built, () => {
  for (const b of books()) {
    const html = readPub(b.page), text = visible(html);
    for (const lang of ['zh', 'en']) for (const c of b.langs[lang].chapters) assert.ok(html.includes(`read/${b.book}/${c.id}${lang === 'en' ? '.en' : ''}.html"><span class="chm-ch-n">`), `${b.page}: ${c.id} (${lang})`);
    assert.ok(text.length > 900 && /JavaScript/.test(text), `${b.page}: ${text.length} characters`);
    assert.equal((html.match(/<h1\b/g) || []).length, b.hall ? 1 : 2, b.page); // the readers' heading once per language, CSS shows one
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]); assert.equal(new Set(ids).size, ids.length, `${b.page}: an id is used twice`);
  }
});

test('every address in the sitemap is used once, opens a file, and says what it is without scripts; no model pavilion is missing', built, () => {
  const xml = readPub('sitemap.xml'), locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.equal(new Set(locs).size, locs.length);
  for (const d of readdirSync(new URL('open-models/', pub), { withFileTypes: true })) if (d.isDirectory()) assert.ok(locs.includes(`${SITE}open-models/${d.name}/`), `open-models/${d.name}/`);
  for (const loc of locs) {
    const path = new URL(loc.replace(/&amp;/g, '&')).pathname.slice(1), file = path === '' || path.endsWith('/') ? `${path}index.html` : path;
    const html = readPub(file);
    assert.match(html.slice(html.indexOf('<body')), /<h1\b/, `${file} has no heading in its HTML`);
  }
});
