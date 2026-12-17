// Freshness and link-routing checks for generated SEO outputs in public/:
//   node --test tools/seo-sync-test.mjs
// Verifies that checked-in public/resources/index.html, public/sitemap.xml,
// public/hub/network.html, and all 25 public/guide/p*.html pages stay synced
// with public/merged-data.js and public/atlas/content.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
