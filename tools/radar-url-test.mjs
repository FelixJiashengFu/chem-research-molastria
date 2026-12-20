// Preprint Radar (public/radar/app/app.js & radar-web.js) HTTP/HTTPS URL scheme validation regression tests.
//   node --test tools/radar-url-test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const APP_SRC = fs.readFileSync(new URL('../public/radar/app/app.js', import.meta.url), 'utf8');
const WEB_SRC = fs.readFileSync(new URL('../public/radar/app/radar-web.js', import.meta.url), 'utf8');

function makeElement(id = '') {
  return {
    id,
    innerHTML: '',
    textContent: '',
    className: '',
    hidden: false,
    scrollTop: 0,
    dataset: {},
    style: {},
    children: [],
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() { return false; },
    },
    addEventListener() {},
    removeEventListener() {},
    append(...nodes) { this.children.push(...nodes); },
    remove() {},
    focus() {},
    click() {},
    insertAdjacentHTML() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
  };
}

function isHttpOrHttps(u) {
  try {
    const parsed = new URL(String(u));
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function loadRadarWeb({ fetchImpl, initialStorage = {} } = {}) {
  const store = new Map(Object.entries(initialStorage));
  const blobs = new Map();
  let blobSeq = 0;

  class MockURL extends URL {
    static createObjectURL(blob) {
      const id = `blob:https://molastria.com/test-${++blobSeq}`;
      blobs.set(id, blob);
      return id;
    }
    static revokeObjectURL(id) {
      blobs.delete(id);
    }
  }

  const documentMock = {
    body: makeElement('body'),
    createElement(tag) {
      return makeElement(tag);
    },
  };

  const windowMock = {
    location: { origin: 'https://molastria.com', href: 'https://molastria.com/radar/app/index.html' },
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
  };

  const sandbox = {
    window: windowMock,
    self: windowMock,
    document: documentMock,
    location: windowMock.location,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    fetch: fetchImpl,
    URL: MockURL,
    URLSearchParams,
    Blob,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Int32Array,
    Uint16Array,
    ArrayBuffer,
    DataView,
    Response,
    Headers,
    AbortController,
    AbortSignal,
    setTimeout: (fn, ms) => {
      const t = setTimeout(fn, ms);
      if (t && typeof t.unref === 'function') t.unref();
      return t;
    },
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    Date,
    Math,
    Map,
    Set,
    Promise,
    Error,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    RegExp,
    encodeURIComponent,
    decodeURIComponent,
    isNaN,
    console,
    structuredClone,
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(WEB_SRC, ctx, { filename: 'public/radar/app/radar-web.js' });
  assert.ok(sandbox.radarWeb, 'radar-web.js must attach globalThis.radarWeb');

  return {
    radarWeb: sandbox.radarWeb,
    blobs,
    store,
  };
}

async function loadRadarApp(initialState = {}) {
  const elements = new Map([
    ['#main', makeElement('main')],
    ['#modal', makeElement('modal')],
    ['#nav', makeElement('nav')],
    ['#side-foot', makeElement('side-foot')],
    ['#jobs', makeElement('jobs')],
    ['#selbar', makeElement('selbar')],
    ['#strip', makeElement('strip')],
    ['#feed', makeElement('feed')],
    ['#feed-more', makeElement('feed-more')],
    ['#toasts', makeElement('toasts')],
  ]);

  const baseState = {
    version: '1.0.0',
    sources: [
      { id: 'kcworks', name: 'Knowledge Commons', color: '#173f34', dark: '#6ee7b7' },
      { id: 'chemrxiv', name: 'ChemRxiv', color: '#0b5cad', dark: '#93c5fd' },
    ],
    topics: [],
    jobs: [],
    running: false,
    unread: 0,
    settings: {
      scheduleEnabled: false,
      scheduleMode: 'daily',
      dailyTime: '08:00',
      intervalValue: 6,
      intervalUnit: 'hours',
      notify: false,
    },
    links: {
      download: 'https://example.com/download',
      repo: 'https://example.com/repo',
      web: 'https://molastria.com/radar/',
    },
    lastRun: null,
    nextRunAt: null,
    ...initialState,
  };

  const documentMock = {
    hidden: true,
    documentElement: { lang: 'zh-CN', dataset: {} },
    head: makeElement('head'),
    querySelector(sel) {
      return elements.get(sel) ?? null;
    },
    querySelectorAll() {
      return [];
    },
    createElement(tag) {
      return makeElement(tag);
    },
    addEventListener() {},
    removeEventListener() {},
  };

  const windowMock = {
    addEventListener() {},
    removeEventListener() {},
    radarWeb: {
      request(path) {
        if (path === '/api/state') return Promise.resolve(structuredClone(baseState));
        if (path.startsWith('/api/feed')) return Promise.resolve({ batches: [], hasMore: false });
        return Promise.resolve({});
      },
    },
  };

  const store = new Map();
  const sandbox = {
    window: windowMock,
    document: documentMock,
    location: { hash: '#/feed', search: '' },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    navigator: { clipboard: { writeText: async () => {} } },
    confirm: () => true,
    setTimeout: () => 0,
    clearTimeout: () => {},
    Date,
    Math,
    Map,
    Set,
    Promise,
    Error,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    RegExp,
    URL,
    Blob,
    encodeURIComponent,
    decodeURIComponent,
    isNaN,
    console,
  };
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  const wrapped = `(async () => {\n${APP_SRC}\nreturn { safeHttpUrl, safeOutputUrl, card, jobCard, renderSide, renderSettings, state };\n})()`;
  const exports = await vm.runInContext(wrapped, ctx, { filename: 'public/radar/app/app.js' });
  return { ...exports, elements };
}

test('radar-web.js rejects javascript: URLs from DataCite (kcworks) and Crossref (chemrxiv) and hardens digest export', async () => {
  const recentIso = new Date(Date.now() - 2 * 86400_000).toISOString();
  const datacitePayload = {
    meta: { total: 2 },
    data: [
      {
        id: '10.17613/canary-dc-1',
        attributes: {
          doi: '10.17613/canary-dc-1',
          types: { resourceTypeGeneral: 'Preprint' },
          titles: [{ title: 'Canary DataCite Javascript Scheme' }],
          descriptions: [{ descriptionType: 'Abstract', description: 'Canary abstract datacite.' }],
          creators: [{ givenName: 'Ada', familyName: 'Lovelace' }],
          created: recentIso,
          updated: recentIso,
          url: "javascript:void('canary-datacite')",
        },
      },
      {
        id: '10.17613/canary-dc-2',
        attributes: {
          doi: '10.17613/canary-dc-2',
          types: { resourceTypeGeneral: 'Preprint' },
          titles: [{ title: 'Canary DataCite Valid HTTPS' }],
          descriptions: [{ descriptionType: 'Abstract', description: 'Canary valid https paper.' }],
          creators: [{ name: 'Grace Hopper' }],
          created: recentIso,
          updated: recentIso,
          url: 'https://works.hcommons.org/records/valid-123',
        },
      },
    ],
  };

  const crossrefPayload = {
    message: {
      'total-results': 2,
      items: [
        {
          DOI: '10.26434/chemrxiv-2026-canary1-v1',
          title: ['Canary Crossref Javascript Scheme'],
          abstract: '<p>Canary crossref abstract.</p>',
          author: [{ given: 'Marie', family: 'Curie' }],
          created: { 'date-time': recentIso },
          resource: { primary: { URL: "javascript:void('canary-crossref')" } },
          link: [
            { URL: "javascript:void('/doi/pdf/canary-crossref')" },
            { URL: "  JaVaScRiPt:void('/doi/pdf/mixed-case')" },
          ],
        },
        {
          DOI: '10.26434/chemrxiv-2026-canary2-v1',
          title: ['Canary Crossref Valid HTTPS'],
          abstract: '<p>Canary valid crossref paper.</p>',
          author: [{ given: 'Linus', family: 'Pauling' }],
          created: { 'date-time': recentIso },
          resource: { primary: { URL: 'https://chemrxiv.org/engage/chemrxiv/article-details/valid2' } },
          link: [{ URL: 'https://chemrxiv.org/doi/pdf/10.26434/chemrxiv-2026-canary2-v1' }],
        },
      ],
    },
  };

  const { radarWeb, blobs } = loadRadarWeb({
    fetchImpl: async (rawUrl) => {
      const parsed = new URL(String(rawUrl));
      if (parsed.hostname === 'api.datacite.org') {
        return new Response(JSON.stringify(datacitePayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (parsed.hostname === 'api.crossref.org') {
        return new Response(JSON.stringify(crossrefPayload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch host: ${parsed.hostname}`);
    },
  });

  const searchRes = await radarWeb.request('/api/search?q=canary&sources=kcworks,chemrxiv&days=30');
  assert.equal(searchRes.papers.length, 4, 'expected 2 DataCite + 2 Crossref papers');

  for (const p of searchRes.papers) {
    assert.ok(isHttpOrHttps(p.url), `paper ${p.uid} url must be http(s): got ${p.url}`);
    assert.ok(isHttpOrHttps(p.pdfUrl), `paper ${p.uid} pdfUrl must be http(s): got ${p.pdfUrl}`);
    assert.ok(!/javascript:/i.test(p.url), `paper ${p.uid} url must not contain javascript:`);
    assert.ok(!/javascript:/i.test(p.pdfUrl), `paper ${p.uid} pdfUrl must not contain javascript:`);
  }

  const dcBad = searchRes.papers.find((p) => p.doi === '10.17613/canary-dc-1');
  assert.equal(dcBad.url, 'https://works.hcommons.org/doi/10.17613/canary-dc-1');
  assert.equal(dcBad.pdfUrl, 'https://works.hcommons.org/doi/10.17613/canary-dc-1');

  const dcGood = searchRes.papers.find((p) => p.doi === '10.17613/canary-dc-2');
  assert.equal(dcGood.url, 'https://works.hcommons.org/records/valid-123');

  const crBad = searchRes.papers.find((p) => p.doi === '10.26434/chemrxiv-2026-canary1-v1');
  assert.equal(crBad.url, 'https://doi.org/10.26434/chemrxiv-2026-canary1-v1');
  assert.equal(crBad.pdfUrl, 'https://chemrxiv.org/doi/pdf/10.26434/chemrxiv-2026-canary1-v1');

  const crGood = searchRes.papers.find((p) => p.doi === '10.26434/chemrxiv-2026-canary2-v1');
  assert.equal(crGood.url, 'https://chemrxiv.org/engage/chemrxiv/article-details/valid2');
  assert.equal(crGood.pdfUrl, 'https://chemrxiv.org/doi/pdf/10.26434/chemrxiv-2026-canary2-v1');

  // Verify digest HTML export
  const exportRes = await radarWeb.request('/api/export', {
    method: 'POST',
    body: { uids: searchRes.papers.map((p) => p.uid), mode: 'digest', title: 'Canary Digest' },
  });
  await new Promise((r) => setTimeout(r, 20));
  const stateRes = await radarWeb.request('/api/state');
  const job = stateRes.jobs.find((j) => j.id === exportRes.id);
  assert.ok(job && job.status === 'done', 'digest export job should finish');
  assert.ok(job.output && job.output.startsWith('blob:'), 'digest export should create a blob: URL');

  const digestBlob = blobs.get(job.output);
  assert.ok(digestBlob, 'digest blob should be recorded');
  const digestHtml = await digestBlob.text();
  assert.ok(!/<a\s+[^>]*href=["']\s*javascript:/i.test(digestHtml), 'digest HTML must not emit javascript: links');
  assert.ok(digestHtml.includes('target="_blank" rel="noopener noreferrer"'), 'digest links must include target="_blank" rel="noopener noreferrer"');

  // Verify app.js card() on returned papers
  const app = await loadRadarApp();
  for (const p of searchRes.papers) {
    const html = app.card(p);
    assert.ok(!/href=["']\s*javascript:/i.test(html), `card(${p.uid}) must not emit javascript: href`);
  }
});

test('already-persisted malicious URLs in localStorage are neutralized in digest export', async () => {
  const poisonedPaper = {
    uid: 'chemrxiv:poisoned-1',
    source: 'chemrxiv',
    extId: 'poisoned-1',
    version: 1,
    title: 'Poisoned Stored Paper',
    authors: ['Mallory'],
    abstract: 'Stored in localStorage before fix.',
    published: '2026-12-01T00:00:00Z',
    updated: '2026-12-01T00:00:00Z',
    categories: [],
    doi: '10.26434/chemrxiv-poisoned-1',
    url: "  JaVaScRiPt:alert('stored-url')",
    pdfUrl: "data:text/html,<script>alert('stored-pdf')</script>",
  };

  const { radarWeb, blobs } = loadRadarWeb({
    fetchImpl: async () => { throw new Error('network should not be called'); },
    initialStorage: {
      'radar1:papers': JSON.stringify({ [poisonedPaper.uid]: poisonedPaper }),
    },
  });

  const exportRes = await radarWeb.request('/api/export', {
    method: 'POST',
    body: { uids: [poisonedPaper.uid], mode: 'digest', title: 'Stored Poison Digest' },
  });
  await new Promise((r) => setTimeout(r, 20));
  const stateRes = await radarWeb.request('/api/state');
  const job = stateRes.jobs.find((j) => j.id === exportRes.id);
  assert.equal(job.status, 'done');

  const digestHtml = await blobs.get(job.output).text();
  assert.ok(!/href=["']\s*(?:javascript|data):/i.test(digestHtml), 'persisted malicious URLs must not become href attributes in digest');
  assert.ok(!/<a\s+[^>]*href=/i.test(digestHtml), 'poisoned paper with no valid http(s) URLs must not emit anchor tags');
});

test('app.js safeHttpUrl, safeOutputUrl, card(), jobCard(), renderSide(), and renderSettings() block non-HTTP schemes while preserving valid links', async () => {
  const app = await loadRadarApp({
    links: {
      download: "javascript:alert('dl')",
      repo: 'https://github.com/FelixJiashengFu/PreprintRadar',
      web: '  JaVaScRiPt:alert(1)',
    },
  });

  // Helper unit checks
  assert.equal(app.safeHttpUrl('https://example.com/paper'), 'https://example.com/paper');
  assert.equal(app.safeHttpUrl('http://example.com/paper'), 'http://example.com/paper');
  assert.equal(app.safeHttpUrl('  HTTPS://example.com/upper  '), 'https://example.com/upper');
  assert.equal(app.safeHttpUrl("javascript:alert(1)"), '');
  assert.equal(app.safeHttpUrl("  JaVaScRiPt:alert(1)"), '');
  assert.equal(app.safeHttpUrl('data:text/html,<script>alert(1)</script>'), '');
  assert.equal(app.safeHttpUrl('vbscript:msgbox(1)'), '');
  assert.equal(app.safeHttpUrl('blob:https://molastria.com/abc'), '');
  assert.equal(app.safeHttpUrl(''), '');
  assert.equal(app.safeHttpUrl(null), '');

  // safeOutputUrl allows blob: for locally generated j.output, rejects javascript:/data:
  assert.equal(app.safeOutputUrl('blob:https://molastria.com/abc'), 'blob:https://molastria.com/abc');
  assert.equal(app.safeOutputUrl('https://example.com/out.pdf'), 'https://example.com/out.pdf');
  assert.equal(app.safeOutputUrl("javascript:alert('out')"), '');
  assert.equal(app.safeOutputUrl('data:text/html,hi'), '');

  // card() with malicious URLs
  const badCard = app.card({
    uid: 'kcworks:bad1',
    source: 'kcworks',
    updated: '2026-12-01T00:00:00Z',
    version: 1,
    categories: [],
    titleHtml: 'Poisoned Title',
    authors: ['Alice'],
    abstractHtml: '<p>Abstract</p>',
    url: "  JaVaScRiPt:void('title')",
    pdfUrl: "javascript:void('pdf')",
  });
  assert.ok(!/href=/i.test(badCard), 'card() with malicious url and pdfUrl must not emit any href');
  assert.match(badCard, /<h3 class="title" id="pt-\d+" lang="en">Poisoned Title<\/h3>/, 'card() should render plain title text when url is invalid');

  // card() with valid URLs
  const goodCard = app.card({
    uid: 'kcworks:good1',
    source: 'kcworks',
    updated: '2026-12-01T00:00:00Z',
    version: 1,
    categories: [],
    titleHtml: 'Valid Title',
    authors: ['Bob'],
    abstractHtml: '<p>Abstract</p>',
    url: 'https://example.com/paper',
    pdfUrl: 'https://example.com/paper.pdf',
  });
  assert.ok(goodCard.includes('href="https://example.com/paper"'), 'valid paper url rendered');
  assert.ok(goodCard.includes('href="https://example.com/paper.pdf"'), 'valid pdfUrl rendered');

  // jobCard() allows blob: output, blocks javascript: output and javascript: j.links
  const blobJobHtml = app.jobCard({
    id: 'j1',
    mode: 'digest',
    modeLabel: '摘要清单',
    title: 'Digest',
    status: 'done',
    total: 1,
    ready: 1,
    failed: 0,
    output: 'blob:https://molastria.com/export-1',
    openLabel: '打开打印版',
    links: [
      { source: 'ChemRxiv', title: 'Bad Link', url: "javascript:alert('link')" },
      { source: 'ChemRxiv', title: 'Good Link', url: 'https://chemrxiv.org/doi/pdf/10.26434/x' },
    ],
  });
  assert.ok(blobJobHtml.includes('href="blob:https://molastria.com/export-1"'), 'blob: j.output link preserved');
  assert.ok(!/href=["']\s*javascript:/i.test(blobJobHtml), 'javascript: j.links blocked');
  assert.ok(blobJobHtml.includes('href="https://chemrxiv.org/doi/pdf/10.26434/x"'), 'valid https j.links preserved');

  const badOutputJobHtml = app.jobCard({
    id: 'j2',
    mode: 'digest',
    modeLabel: '摘要清单',
    title: 'Bad Output',
    status: 'done',
    total: 1,
    ready: 1,
    failed: 0,
    output: "javascript:alert('output')",
    openLabel: '打开打印版',
  });
  assert.ok(!/href=["']\s*javascript:/i.test(badOutputJobHtml), 'javascript: j.output must be omitted');

  // renderSide() and renderSettings()
  app.renderSide();
  const sideHtml = app.elements.get('#side-foot').innerHTML;
  assert.ok(!/href=["']\s*javascript:/i.test(sideHtml), 'renderSide() must block javascript: download/repo links');
  assert.ok(sideHtml.includes('href="https://github.com/FelixJiashengFu/PreprintRadar"'), 'renderSide() preserves valid https repo link');

  app.renderSettings();
  const settingsHtml = app.elements.get('#main').innerHTML;
  assert.ok(!/href=["']\s*javascript:/i.test(settingsHtml), 'renderSettings() must block javascript: links');
  assert.ok(settingsHtml.includes('href="https://github.com/FelixJiashengFu/PreprintRadar"'), 'renderSettings() preserves valid https repo link');
});
