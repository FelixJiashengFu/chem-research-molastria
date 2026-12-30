// Repo-wide structural accessibility test across all HTML pages under public/.
// Verifies WCAG 2.2 SC 2.4.1 (Bypass Blocks: skip links) and SC 1.3.1 (Info and Relationships:
// <main> landmarks and heading hierarchy) plus MolAstriaWidgets.installSkipLink().
//   node --test tools/structure-a11y-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PUB = join(ROOT, 'public');

function collectHtml(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectHtml(full, out);
    else if (entry.name.endsWith('.html') && !entry.name.startsWith('._')) out.push(full); // ._*.html: macOS metadata on external disks
  }
  return out;
}

const ALL_HTML = collectHtml(PUB).sort();

function scanVisibleStructure(html) {
  const lower = html.toLowerCase();
  const n = html.length;
  let i = 0;
  let hasMain = false;
  let hiddenTrDepth = 0;
  const headingLevels = [];

  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;

    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }

    let j = lt + 1;
    let quote = '';
    while (j < n) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= n) break;

    const tagContent = html.slice(lt + 1, j);
    i = j + 1;

    const nameMatch = tagContent.match(/^(\/?)([a-zA-Z0-9-]+)/);
    if (!nameMatch) continue;
    const isClosing = nameMatch[1] === '/';
    const tagName = nameMatch[2].toLowerCase();

    if (!isClosing && (tagName === 'script' || tagName === 'style')) {
      const closePrefix = `</${tagName}`;
      let closeIdx = lower.indexOf(closePrefix, i);
      while (closeIdx !== -1) {
        const afterName = closeIdx + closePrefix.length;
        const ch = lower[afterName];
        if (ch === '>' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '/') {
          const closeEnd = html.indexOf('>', afterName);
          i = closeEnd === -1 ? n : closeEnd + 1;
          break;
        }
        closeIdx = lower.indexOf(closePrefix, afterName);
      }
      if (closeIdx === -1) break;
      continue;
    }

    if (tagName === 'tr') {
      if (isClosing) {
        if (hiddenTrDepth > 0) hiddenTrDepth--;
      } else {
        const attrs = tagContent.slice(nameMatch[0].length);
        if (hiddenTrDepth > 0 || /(?:^|\s)hidden(?:\s*=|\s|\/|$)/i.test(attrs)) {
          hiddenTrDepth++;
        }
      }
      continue;
    }

    if (isClosing || hiddenTrDepth > 0) continue;

    if (tagName === 'main') {
      hasMain = true;
    } else if (/\brole\s*=\s*(?:"main"|'main')/i.test(tagContent.slice(nameMatch[0].length))) {
      hasMain = true;
    }

    if (tagName.length === 2 && tagName[0] === 'h' && tagName[1] >= '1' && tagName[1] <= '6') {
      headingLevels.push(Number(tagName[1]));
    }
  }

  return { hasMain, headingLevels };
}

test('scanVisibleStructure ignores comments, script/style (including spaced end tags), and hidden tr rows', () => {
  const sample = [
    '<!-- <h3>comment</h3> <main></main> -->',
    '<script>const x = "<h4>in-script</h4><main>";</script >',
    '<style>/* <h5>in-style</h5> */</style\t>',
    '<h1>Title</h1>',
    '<table><tr class="detail" hidden><td><h4>Hidden detail</h4></td></tr></table>',
    '<main id="main"><h2>Section</h2></main>',
  ].join('\n');
  const res = scanVisibleStructure(sample);
  assert.equal(res.hasMain, true);
  assert.deepEqual(res.headingLevels, [1, 2]);
  assert.equal(scanVisibleStructure('<!-- <main></main> --><div role="main"></div>').hasMain, true);
  assert.equal(scanVisibleStructure('<!-- <main></main> --><script><main></script >').hasMain, false);
});

test('all HTML pages under public/ expose a skip link or load a shared script that injects one', () => {
  assert.ok(ALL_HTML.length >= 194, `expected at least 194 HTML pages under public/, found ${ALL_HTML.length}`);
  const missing = [];
  for (const file of ALL_HTML) {
    const rel = relative(ROOT, file).split(sep).join('/');
    const html = readFileSync(file, 'utf8');
    const loadsSharedNav = /<script\b[^>]*src=["'][^"']*shared-nav\.js["']/i.test(html);
    const loadsAtlasNav = /<script\b[^>]*src=["'][^"']*assets\/nav\.js["']/i.test(html);
    const loadsWidgetsSkip =
      /<script\b[^>]*src=["'][^"']*shared-widgets\.js["'][^>]*\bdata-skip-link\b/i.test(html) ||
      (/<script\b[^>]*src=["'][^"']*shared-widgets\.js["']/i.test(html) && html.includes('installSkipLink('));
    const hasInlineSkip = /<a\b[^>]*class=["'][^"']*\b(?:cr-skip|ra-skip|skip-link|skip)\b[^"']*["'][^>]*href=["']#[^"']+["']/i.test(html);
    if (!loadsSharedNav && !loadsAtlasNav && !loadsWidgetsSkip && !hasInlineSkip) {
      missing.push(rel);
    }
  }
  assert.deepEqual(missing, [], `HTML pages missing skip link: ${missing.join(', ')}`);
});

test('all HTML pages under public/ contain a <main> landmark', () => {
  const missing = [];
  for (const file of ALL_HTML) {
    const rel = relative(ROOT, file).split(sep).join('/');
    const { hasMain } = scanVisibleStructure(readFileSync(file, 'utf8'));
    if (!hasMain) {
      missing.push(rel);
    }
  }
  assert.deepEqual(missing, [], `HTML pages missing <main> landmark: ${missing.join(', ')}`);
});

test('no HTML page under public/ skips heading levels in initial visible markup (including all 33 Research Atlas school pages)', () => {
  const skipped = [];
  let schoolPages = 0;
  for (const file of ALL_HTML) {
    const rel = relative(ROOT, file).split(sep).join('/');
    const raw = readFileSync(file, 'utf8');
    if (rel.startsWith('public/research-atlas/app/') && raw.includes('id="colorBy"')) {
      schoolPages++;
      const leftAside = /<aside[^>]*aria-label="筛选面板"[^>]*>([\s\S]*?)<\/aside>/.exec(raw);
      assert.ok(leftAside, `${rel}: missing filter <aside>`);
      assert.ok(leftAside[1].includes('<h2>'), `${rel}: expected <h2> headings in filter <aside>`);
      assert.ok(!leftAside[1].includes('<h3>'), `${rel}: unexpected <h3> heading in filter <aside>`);
    }
    const { headingLevels: levels } = scanVisibleStructure(raw);
    for (let i = 1; i < levels.length; i++) {
      if (levels[i] > levels[i - 1] + 1) {
        skipped.push(`${rel}: h${levels[i - 1]} -> h${levels[i]}`);
        break;
      }
    }
  }
  assert.ok(schoolPages >= 33, `expected at least 33 Research Atlas school pages, found ${schoolPages}`);
  assert.deepEqual(skipped, [], `HTML pages with skipped heading levels: ${skipped.join('; ')}`);
});

test('public/offline.html has inline skip link, <main id="main" tabindex="-1">, and zero external requests', () => {
  const html = readFileSync(join(PUB, 'offline.html'), 'utf8');
  assert.match(html, /<a\b[^>]*class="cr-skip"[^>]*href="#main"/);
  assert.match(html, /<main id="main" tabindex="-1">/);
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc=/i, 'offline.html must not load external scripts');
  assert.doesNotMatch(html, /<link\b[^>]*\bhref=/i, 'offline.html must not load external stylesheets or assets');
  assert.doesNotMatch(html, /<img\b[^>]*\bsrc=/i, 'offline.html must not load external images');
});

test('public/research-atlas/app/assets/nav.js injects a bilingual skip link before navigation', () => {
  const navJs = readFileSync(join(PUB, 'research-atlas', 'app', 'assets', 'nav.js'), 'utf8');
  assert.ok(navJs.includes('.ra-skip'), 'nav.js defines .ra-skip styles');
  assert.ok(navJs.includes('Skip to main content') && navJs.includes('跳到主要内容'), 'nav.js has bilingual skip label');
  assert.ok(navJs.includes('document.body.prepend(installAtlasSkip())'), 'nav.js prepends skip link to body');
  assert.ok(navJs.includes('syncSkipLabel()'), 'nav.js updates skip label on language changes');
});

test('MolAstriaWidgets.installSkipLink() injects bilingual skip link, focuses <main>, and deduplicates', () => {
  const listeners = new Map();
  const makeNode = (tag) => {
    const attrs = new Map();
    const nodeListeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id: '',
      className: '',
      textContent: '',
      dataset: {},
      children: [],
      parentNode: null,
      focused: false,
      scrolled: false,
      get isConnected() { return this.parentNode !== null; },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') this.id = String(v);
        if (k === 'class') this.className = String(v);
      },
      getAttribute(k) {
        if (k === 'id' && this.id) return this.id;
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) { return attrs.has(k) || (k === 'id' && Boolean(this.id)); },
      matches() { return false; },
      classList: {
        contains(c) { return el.className.split(/\s+/).includes(c); },
      },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      prepend(child) {
        child.parentNode = this;
        this.children.unshift(child);
      },
      insertBefore(child, ref) {
        child.parentNode = this;
        const idx = this.children.indexOf(ref);
        if (idx >= 0) this.children.splice(idx, 0, child);
        else this.children.push(child);
      },
      addEventListener(type, fn) {
        if (!nodeListeners.has(type)) nodeListeners.set(type, []);
        nodeListeners.get(type).push(fn);
      },
      dispatch(type, evt = {}) {
        for (const fn of nodeListeners.get(type) || []) fn(evt);
      },
      focus() { this.focused = true; },
      scrollIntoView() { this.scrolled = true; },
    };
    return el;
  };

  const head = makeNode('head');
  const body = makeNode('body');
  const main = makeNode('main');
  body.appendChild(main);

  const doc = {
    readyState: 'complete',
    documentElement: { lang: 'zh-CN', dataset: {} },
    head,
    body,
    currentScript: null,
    createElement: (tag) => makeNode(tag),
    getElementById(id) {
      if (id === 'mw-skip-style') return head.children.find((c) => c.id === 'mw-skip-style') || null;
      if (main.id === id) return main;
      return body.children.find((c) => c.id === id) || null;
    },
    querySelector(sel) {
      if (sel.includes('cr-skip')) return body.children.find((c) => c.className.includes('cr-skip')) || null;
      if (sel.includes('main')) return main;
      return null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };

  const sandbox = { window: {}, document: doc };
  vm.runInNewContext(readFileSync(join(PUB, 'shared-widgets.js'), 'utf8'), sandbox);

  const ctl = sandbox.window.MolAstriaWidgets.installSkipLink();
  assert.ok(ctl && ctl.el, 'returns skip link handle');
  assert.equal(body.children[0], ctl.el, 'prepended before existing body children');
  assert.equal(ctl.el.textContent, '跳到主要内容');
  assert.equal(main.id, 'main');
  assert.equal(main.getAttribute('tabindex'), '-1');
  assert.equal(ctl.el.getAttribute('href'), '#main');
  assert.ok(head.children.some((c) => c.id === 'mw-skip-style'), 'injects .cr-skip stylesheet');

  let prevented = false;
  ctl.el.dispatch('click', { preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(main.focused, true);
  assert.equal(main.scrolled, true);

  // Bilingual switch via chemhub:i18n
  doc.documentElement.lang = 'en';
  for (const fn of listeners.get('chemhub:i18n') || []) fn();
  assert.equal(ctl.el.textContent, 'Skip to main content');

  // Deduplication on second call
  const beforeCount = body.children.length;
  sandbox.window.MolAstriaWidgets.installSkipLink();
  assert.equal(body.children.length, beforeCount, 'does not insert duplicate skip link');
});

test('MolAstriaWidgets.svgA11y() injects decorative and informative SVG semantics idempotently and escapes labels', () => {
  const doc = {
    readyState: 'complete',
    documentElement: { lang: 'zh-CN', dataset: {} },
    currentScript: null,
  };
  const sandbox = { window: {}, document: doc };
  vm.runInNewContext(readFileSync(join(PUB, 'shared-widgets.js'), 'utf8'), sandbox);

  const { svgA11y } = sandbox.window.MolAstriaWidgets;
  assert.equal(typeof svgA11y, 'function', 'exports MolAstriaWidgets.svgA11y');

  // Decorative mode
  const rawSwatch = '<svg width="22" height="16" viewBox="0 0 22 16"><circle cx="11" cy="8" r="6"/></svg>';
  const dec = svgA11y(rawSwatch, { decorative: true });
  assert.match(dec, /^<svg\b[^>]*\bwidth="22"[^>]*\bheight="16"[^>]*\bviewBox="0 0 22 16"[^>]*\baria-hidden="true"[^>]*\bfocusable="false">/);
  assert.equal(svgA11y(dec, { decorative: true }), dec, 'decorative mode is idempotent');

  // Self-closing root <svg />
  const selfClosing = svgA11y('<svg viewBox="0 0 10 10"/>', { decorative: true });
  assert.equal(selfClosing, '<svg viewBox="0 0 10 10" aria-hidden="true" focusable="false"/>');

  // Informative mode with aria-label and HTML escaping
  const rawMol = "<svg version='1.1' width='360px' height='220px' viewBox='0 0 360 220'><path d='M0 0'/></svg>";
  const labeled = svgA11y(rawMol, { label: 'Ethyl acetate <"C4H8O2" & NMR>\'s diagram' });
  assert.match(labeled, /version='1\.1'/);
  assert.match(labeled, /viewBox='0 0 360 220'/);
  assert.match(labeled, /\brole="img"/);
  assert.match(labeled, /\baria-label="Ethyl acetate &lt;&quot;C4H8O2&quot; &amp; NMR&gt;&#39;s diagram"/);
  assert.equal(svgA11y(labeled, { label: 'Ethyl acetate <"C4H8O2" & NMR>\'s diagram' }), labeled, 'label mode is idempotent');

  // Bilingual array label respects documentElement.lang
  assert.match(svgA11y(rawSwatch, { label: ['乙酸乙酯', 'Ethyl acetate'] }), /\baria-label="乙酸乙酯"/);
  doc.documentElement.lang = 'en';
  assert.match(svgA11y(rawSwatch, { label: ['乙酸乙酯', 'Ethyl acetate'] }), /\baria-label="Ethyl acetate"/);

  // Informative mode with aria-labelledby
  const labelledBy = svgA11y(rawMol, { labelledBy: 'sp-pr-struct-etoac-cap' });
  assert.match(labelledBy, /\brole="img"/);
  assert.match(labelledBy, /\baria-labelledby="sp-pr-struct-etoac-cap"/);
  assert.doesNotMatch(labelledBy, /\baria-hidden=/);
  assert.equal(svgA11y(labelledBy, { labelledBy: 'sp-pr-struct-etoac-cap' }), labelledBy, 'labelledBy mode is idempotent');

  // Switching between decorative and informative clears contradictory ARIA attributes
  const switchedToInfo = svgA11y(dec, { labelledBy: 'cap-1' });
  assert.doesNotMatch(switchedToInfo, /\baria-hidden=/);
  assert.match(switchedToInfo, /\brole="img"/);
  assert.match(switchedToInfo, /\baria-labelledby="cap-1"/);
  const switchedToDec = svgA11y(switchedToInfo, { decorative: true });
  assert.doesNotMatch(switchedToDec, /\brole=/);
  assert.doesNotMatch(switchedToDec, /\baria-labelledby=/);
  assert.match(switchedToDec, /\baria-hidden="true"/);
  assert.match(switchedToDec, /\bfocusable="false"/);

  // Edge cases: null, empty, no options
  assert.equal(svgA11y(null, { decorative: true }), '');
  assert.equal(svgA11y(rawSwatch), rawSwatch);
  assert.equal(svgA11y('<span>not svg</span>', { decorative: true }), '<span>not svg</span>');
});

test('Spectra Practice, Lab Pareto legend, and Pet Garden emit accessible inline SVG markup', () => {
  // 1. Spectra Practice: prStruct links RDKit SVGs to deterministic figcaption ids via svgA11y + fallback
  const spectraJs = readFileSync(join(PUB, 'spectra', 'spectra.js'), 'utf8');
  const prStructMatch = spectraJs.match(/const prStruct = [\s\S]*?\n  \};/);
  assert.ok(prStructMatch, 'spectra.js defines prStruct');
  assert.match(prStructMatch[0], /MolAstriaWidgets\?\.svgA11y/, 'prStruct uses MolAstriaWidgets.svgA11y');
  assert.match(prStructMatch[0], /labelledBy:\s*capId/, 'prStruct passes labelledBy caption id');
  assert.match(prStructMatch[0], /role="img"\s+aria-labelledby=/, 'prStruct includes inline fallback');
  assert.match(prStructMatch[0], /<figcaption\s+id="/, 'prStruct assigns id to <figcaption>');

  const practiceSandbox = { window: { MOLASTRIA_SPECTRA_GENS: {} } };
  vm.runInNewContext(readFileSync(join(PUB, 'spectra', 'sp-practice.js'), 'utf8'), practiceSandbox);
  const PR = practiceSandbox.window.MOLASTRIA_SPECTRA_PRACTICE;
  assert.ok(PR && PR.svg, 'sp-practice.js defines MOLASTRIA_SPECTRA_PRACTICE.svg');

  const widgetSandbox = {
    window: {},
    document: { readyState: 'complete', documentElement: { lang: 'zh-CN', dataset: {} }, currentScript: null },
  };
  vm.runInNewContext(readFileSync(join(PUB, 'shared-widgets.js'), 'utf8'), widgetSandbox);
  const { svgA11y } = widgetSandbox.window.MolAstriaWidgets;

  for (const key of ['etoac', 'tbe', 'p3', 'p3hmbc']) {
    assert.ok(PR.svg[key], `sp-practice.js contains SVG for ${key}`);
    const out = svgA11y(PR.svg[key], { labelledBy: `sp-pr-struct-${key}-cap` });
    assert.match(out, /^<svg\b[^>]*\brole="img"[^>]*\baria-labelledby="sp-pr-struct-[a-z0-9]+-cap"/i, `${key} SVG gets role="img" and aria-labelledby`);
    assert.match(out, /viewBox='/, `${key} SVG preserves original viewBox`);
  }

  // 2. Lab Pareto legend: sw marks swatch SVGs decorative via svgA11y + aria-hidden fallback
  const labJs = readFileSync(join(PUB, 'lab', 'lab.js'), 'utf8');
  const swBlock = labJs.match(/const svgA11y = window\.MolAstriaWidgets\?\.svgA11y;[\s\S]*?const sw = [\s\S]*?\n    \};/);
  assert.ok(swBlock, 'lab.js defines sw using MolAstriaWidgets.svgA11y');
  assert.match(swBlock[0], /decorative:\s*true/, 'sw passes { decorative: true }');
  assert.match(swBlock[0], /aria-hidden="true"/, 'sw includes aria-hidden="true" fallback');

  // 3. Pet Garden: SNACK_SVG and ICON carry static aria-hidden="true" without requiring MolAstriaWidgets
  const petJs = readFileSync(join(PUB, 'pet', 'pet-garden.js'), 'utf8');
  assert.doesNotMatch(petJs, /MolAstriaWidgets/, 'pet-garden.js does not depend on MolAstriaWidgets at runtime');
  const snackBlock = petJs.match(/const SNACK_SVG = \{[\s\S]*?\n  \};/);
  assert.ok(snackBlock, 'pet-garden.js defines SNACK_SVG');
  for (const snack of ['benzene', 'water', 'c60']) {
    const entry = snackBlock[0].match(new RegExp(`${snack}:\\s*'(<svg[^>]+>)`));
    assert.ok(entry, `SNACK_SVG.${snack} defines an inline <svg>`);
    assert.match(entry[1], /\baria-hidden="true"/, `SNACK_SVG.${snack} has aria-hidden="true"`);
  }
  const iconBlock = petJs.match(/const ICON = \{[\s\S]*?\n  \};/);
  assert.ok(iconBlock, 'pet-garden.js defines ICON');
  for (const icon of ['pet', 'feed', 'play', 'sleep', 'wake']) {
    const entry = iconBlock[0].match(new RegExp(`${icon}:\\s*'(<svg[^>]+>)`));
    assert.ok(entry, `ICON.${icon} defines an inline <svg>`);
    assert.match(entry[1], /\baria-hidden="true"/, `ICON.${icon} has aria-hidden="true"`);
  }
});

test('no HTML or JS template under public/ (excluding vendored nmrium/) contains an empty <th> element (WCAG 1.3.1 / F91)', () => {
  const collectAssets = (dir, out = []) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      const rel = relative(ROOT, full).split(sep).join('/');
      if (rel === 'public/nmrium' || rel.startsWith('public/nmrium/')) continue;
      if (entry.isDirectory()) collectAssets(full, out);
      else if (/\.(html|js|mjs)$/.test(entry.name) && !entry.name.startsWith('._')) out.push(full);
    }
    return out;
  };
  const files = collectAssets(PUB).sort();
  assert.ok(files.length >= 200, `expected at least 200 HTML/JS files under public/, found ${files.length}`);
  const emptyThRe = /<th\b[^>]*>\s*<\/th>/gi;
  const hits = [];
  for (const file of files) {
    const rel = relative(ROOT, file).split(sep).join('/');
    const src = readFileSync(file, 'utf8');
    let m;
    while ((m = emptyThRe.exec(src))) {
      const line = src.slice(0, m.index).split('\n').length;
      hits.push(`${rel}:${line}: ${m[0]}`);
    }
  }
  assert.deepEqual(hits, [], `empty <th> elements found: ${hits.join('; ')}`);
});

function assertNoHeadingSkips(levels, label) {
  assert.ok(levels.length > 0, `${label}: expected at least one heading`);
  for (let i = 1; i < levels.length; i++) {
    assert.ok(
      levels[i] <= levels[i - 1] + 1,
      `${label}: skipped heading level h${levels[i - 1]} -> h${levels[i]} in [${levels.join(', ')}]`,
    );
  }
}

test('Research Atlas Canada inspector.js home() renders h3.minihead before h4 sections and preserves styling', () => {
  const info = { innerHTML: '', scrollTop: 0, onclick: null };
  const sandbox = {
    CA: {
      $: (sel) => (sel === '#info' ? info : null),
      esc: (s) => String(s ?? ''),
      L: (_zh, en) => en,
      num: (n) => String(n ?? 0),
      label: (s) => s?.name || '',
      external: (href, text) => (href ? `<a href="${href}">${text}</a>` : ''),
      url: (id) => `../${id}/`,
      pill: (x) => `<span>${x}</span>`,
      pills: () => '',
      norm: (s) => String(s ?? '').toLowerCase(),
      evidence: { A: 'Active', I: 'Inferred' },
      kindNames: { person: 'Researcher', topic: 'Topic', org: 'Org', paper: 'Paper', grant: 'Grant', school: 'School', pair: 'Pair', byline: 'Byline' },
      sources: { nserc: 'https://example.org/nserc' },
      tiny: (s) => `<small>${s}</small>`,
      OA: (id) => `https://openalex.org/${id}`,
      doi: (d) => (d ? `https://doi.org/${d}` : ''),
      quantum: {},
      fields: {},
    },
  };
  vm.runInNewContext(readFileSync(join(PUB, 'research-atlas', 'app', 'canada', 'inspector.js'), 'utf8'), sandbox);
  const model = {
    school: { slug: 'uoft', people: 10, signed: 8 },
    schools: { uoft: { name: 'University of Toronto' } },
    detail: {
      people: { A1: { name: 'Ada Lovelace', n: 5, grants: [], fields: [], sources: [], orgs: [], topics: [], years: [] } },
      topics: { T1: ['Quantum Chemistry', '', ''] },
      orgs: {},
      bylines: {},
      top: [['T1', 5]],
      coauthor: [],
      similar: [],
    },
    works: [['W1', '10.1000/test', 'Test Paper', '2025-01-01', 12, '', 'Journal', 'T1', 3, ['A1'], [], {}]],
    localName: (id) => (id === 'A1' ? 'Ada Lovelace' : id),
  };
  const insp = sandbox.CA.inspector(model, () => {}, { forNode: () => [], showNode: () => {} });
  insp.home();
  assert.match(info.innerHTML, /<h3 class="minihead">At a glance<\/h3>/);
  assert.doesNotMatch(info.innerHTML, /<div class="minihead">/);
  const { headingLevels } = scanVisibleStructure(`<h1>University of Toronto</h1><h2>Network</h2>${info.innerHTML}`);
  assert.deepEqual(headingLevels, [1, 2, 3, 4, 4]);
  assertNoHeadingSkips(headingLevels, 'canada/inspector.js home()');

  const canadaCss = readFileSync(join(PUB, 'research-atlas', 'app', 'canada', 'canada.css'), 'utf8');
  assert.match(canadaCss, /\.minihead,\.atlas h3\.minihead\s*\{[^}]*margin:0;[^}]*font:600 12\.5px\/1\.4 var\(--mono\)/);
});

test('Research Atlas Schools, Chemistry halls, and Vision render contiguous heading levels', () => {
  // 1. Research Atlas Schools directory
  const schoolsHtml = readFileSync(join(PUB, 'research-atlas', 'app', 'schools', 'index.html'), 'utf8');
  assert.match(schoolsHtml, /<h2><a href="\.\.\/\$\{path\}">\$\{en\?original:zh\}<\/a><\/h2>/);
  assert.doesNotMatch(schoolsHtml, /<h3><a href="\.\.\/\$\{path\}">/);
  assert.match(schoolsHtml, /\.sc h2 \{ margin: 14px 0 2px; font-size: 20px; \}/);
  assert.doesNotMatch(schoolsHtml, /\.sc(?:\.off)? h3\b/);
  const { headingLevels: schoolLevels } = scanVisibleStructure('<h1>Universities</h1><h2><a href="../uoft/">UofT</a></h2>');
  assertNoHeadingSkips(schoolLevels, 'research-atlas/app/schools/index.html');

  // 2. Chemistry halls (chem.js + chem.css) while keeping hub.js unchanged
  const chemJs = readFileSync(join(PUB, 'chemistry', 'chem.js'), 'utf8');
  const moreLine = chemJs.match(/\$\('#chm-more-body'\)\.innerHTML\s*=[\s\S]*?;\n/);
  assert.ok(moreLine, 'chem.js renders #chm-more-body');
  assert.match(moreLine[0], /<span class="chm-card-n">\$\{s\.num\}<\/span><h3>\$\{esc\(name\(s\)\)\}<\/h3>/);
  assert.doesNotMatch(moreLine[0], /<h4>/);
  const chemCss = readFileSync(join(PUB, 'chemistry', 'chem.css'), 'utf8');
  assert.match(chemCss, /\.chm-card h3,\.chm-card h4\{margin:0;font-size:16px;line-height:1\.4\}/);
  const hubJs = readFileSync(join(PUB, 'chemistry', 'hub.js'), 'utf8');
  assert.match(hubJs, /<h3>\$\{esc\(tx\(g\.title\)\)\}<\/h3>/);
  assert.match(hubJs, /<h4>\$\{esc\(name\(s\)\)\}<\/h4>/);

  // 3. Vision essay (vision.js + vision.css)
  const visionRoot = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null };
  const visionSandbox = {
    window: {},
    document: {
      documentElement: { lang: 'en' },
      title: '',
      getElementById: (id) => (id === 'vision' ? visionRoot : null),
    },
    localStorage: { getItem: () => null, setItem: () => {} },
  };
  vm.runInNewContext(readFileSync(join(PUB, 'vision', 'vision-data.js'), 'utf8'), visionSandbox);
  vm.runInNewContext(readFileSync(join(PUB, 'vision', 'vision.js'), 'utf8'), visionSandbox);
  const { headingLevels: visionLevels } = scanVisibleStructure(visionRoot.innerHTML);
  assert.equal(visionLevels[0], 1, 'vision starts with h1');
  assert.equal(visionLevels[1], 2, 'vision essay part 1 renders as h2');
  assertNoHeadingSkips(visionLevels, 'vision/index.html rendered DOM');
  const visionCss = readFileSync(join(PUB, 'vision', 'vision.css'), 'utf8');
  assert.match(visionCss, /\.vs-part h2\{/);
  assert.doesNotMatch(visionCss, /\.vs-part h3\b/);
});

test('Quantum World and Quantum Chemistry maps contain UI inside <main> and canvasControls() guards landmark insertAfter targets', () => {
  // 1. Quantum World static markup & world.js container
  const worldHtml = readFileSync(join(PUB, 'qchem', 'world', 'index.html'), 'utf8');
  const mainMatch = /<main id="main"[^>]*>([\s\S]*?)<\/main>/.exec(worldHtml);
  assert.ok(mainMatch, 'qchem/world/index.html has <main id="main">');
  assert.match(mainMatch[1], /id="hint"/, '#hint must be inside <main id="main">');
  assert.match(mainMatch[1], /id="nogl"/, '#nogl must be inside <main id="main">');
  const worldJs = readFileSync(join(PUB, 'qchem', 'world', 'world.js'), 'utf8');
  assert.match(worldJs, /container:\s*\$\(['"]#main['"]\)\s*\|\|\s*document\.body/);

  // 2. Both Quantum Chemistry maps pass container: document.getElementById("main")
  for (const mapDir of ['na-quantum-chem-map', 'cn-quantum-chem-map']) {
    const mapHtml = readFileSync(join(PUB, 'research-atlas', 'app', mapDir, 'index.html'), 'utf8');
    assert.match(mapHtml, /canvasControls\(mapCanvas,\s*\{\s*container:\s*document\.getElementById\("main"\)/);
    assert.doesNotMatch(mapHtml, /insertAfter:\s*document\.getElementById\("main"\)/);
  }

  // 3. MolAstriaWidgets.canvasControls() runtime landmark containment guardrail
  const makeNode = (tag) => {
    const attrs = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      id: '',
      className: '',
      textContent: '',
      dataset: {},
      hidden: false,
      disabled: false,
      children: [],
      childNodes: [],
      parentNode: null,
      get nextSibling() {
        if (!this.parentNode) return null;
        const idx = this.parentNode.children.indexOf(this);
        return idx >= 0 && idx + 1 < this.parentNode.children.length ? this.parentNode.children[idx + 1] : null;
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
        if (k === 'id') this.id = String(v);
        if (k === 'class') this.className = String(v);
      },
      getAttribute(k) {
        if (k === 'id' && this.id) return this.id;
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) { return attrs.has(k); },
      querySelector() { return null; },
      addEventListener() {},
      removeEventListener() {},
      replaceChildren() { this.children = []; this.childNodes = []; },
      append(...nodes) {
        for (const n of nodes) {
          if (typeof n === 'string') { this.textContent += n; continue; }
          n.parentNode = this;
          this.children.push(n);
          this.childNodes.push(n);
        }
      },
      insertBefore(child, ref) {
        child.parentNode = this;
        const idx = ref ? this.children.indexOf(ref) : -1;
        if (idx >= 0) {
          this.children.splice(idx, 0, child);
          this.childNodes.splice(idx, 0, child);
        } else {
          this.children.push(child);
          this.childNodes.push(child);
        }
      },
    };
    return el;
  };

  const body = makeNode('body');
  const main = makeNode('main');
  const canvas1 = makeNode('canvas');
  main.append(canvas1);
  const roleMain = makeNode('div');
  roleMain.setAttribute('role', 'main');
  const canvas2 = makeNode('canvas');
  roleMain.append(canvas2);
  const section = makeNode('section');
  const graphWrap = makeNode('div');
  const canvas3 = makeNode('canvas');
  graphWrap.append(canvas3);
  const afterWrap = makeNode('p');
  section.append(graphWrap, afterWrap);
  body.append(main, roleMain, section);

  const sandbox = {
    window: {},
    document: {
      readyState: 'complete',
      documentElement: { lang: 'en', dataset: {} },
      currentScript: null,
      body,
      createElement: (tag) => makeNode(tag),
      addEventListener() {},
    },
  };
  vm.runInNewContext(readFileSync(join(PUB, 'shared-widgets.js'), 'utf8'), sandbox);
  const { canvasControls } = sandbox.window.MolAstriaWidgets;

  // Landmark <main> via insertAfter appends INSIDE <main> instead of after it on <body>
  const ctlMain = canvasControls(canvas1, { insertAfter: main, onLeft() {} });
  assert.equal(ctlMain.wrap.parentNode, main, 'insertAfter: <main> appends inside <main>');
  assert.ok(!body.children.includes(ctlMain.wrap), 'control bar is not a direct child of <body>');

  // Landmark role="main" via insertAfter appends INSIDE that landmark
  const ctlRoleMain = canvasControls(canvas2, { insertAfter: roleMain, onLeft() {} });
  assert.equal(ctlRoleMain.wrap.parentNode, roleMain, 'insertAfter: [role="main"] appends inside landmark');

  // Non-landmark <div> via insertAfter preserves sibling insertion after graphWrap
  const ctlWrap = canvasControls(canvas3, { insertAfter: graphWrap, onLeft() {} });
  assert.equal(ctlWrap.wrap.parentNode, section, 'insertAfter: non-landmark <div> inserts into parent');
  assert.equal(section.children.indexOf(ctlWrap.wrap), section.children.indexOf(graphWrap) + 1, 'inserted immediately after graphWrap');
});

