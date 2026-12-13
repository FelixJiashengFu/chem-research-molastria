/* MolAstria service worker: pages you have visited stay readable offline, and the site installs as an app.
   shared-nav.js registers it on the website only: never in the desktop app, the single-file build, a disk copy or a
   local preview (localhost / 127.0.0.1).
   - Page navigations: network first. Use a kept copy on a network error, a temporary server error, or a slow
     response. If the network fails and there is no kept copy, show offline.html. At most PAGE_MAX pages are kept.
   - Same-origin static files (scripts, styles, images, fonts, data): cache first within a release (at most ASSET_MAX);
     a new deploy stamps a fresh VERSION and purges old caches.
   - Everything else goes to the network untouched: other origins (api.molastria.com and its AI / model calls, the
     UMA origin, GitHub releases, CDNs), non-GET requests, requests with a Range header and audio / video (Safari
     plays video through Range requests, which a worker must not answer), downloads, and file types not listed below.
   VERSION is stamped by tools/build-seo.ts on every deploy, so each release starts with fresh caches.
   Kill switch (docs/RUNBOOK.md): KILL = true here, and SW = false in shared-nav.js, in the same deploy. This worker
   then handles no request, deletes every molastria-* cache and unregisters itself. */
const VERSION = 'dev';
const KILL = false;
const PAGES = `molastria-pages-${VERSION}`, ASSETS = `molastria-assets-${VERSION}`;
const OFFLINE = new URL('offline.html', self.registration.scope).href;
const I18N = new URL('i18n.js', self.registration.scope).href;
const I18N_EN = new URL('i18n/en-core.js', self.registration.scope).href;
const PINNED = new Set([OFFLINE, I18N, I18N_EN]);
const NAV_WAIT = 3000, PAGE_MAX = 60, ASSET_MAX = 250;
const TRIM_EVERY = 16, REPLAY_CONCURRENCY = 5, REPLAY_MAX_BYTES = 1024 * 1024;
const DANCE_ENGINE = new URL('dance/engine.js', self.registration.scope).href;
const PAGE = /(?:\/|\.html|\/[^/.]+)$/; // a directory, an .html file or an extensionless address
const STATIC = /\.(?:js|mjs|css|json|svg|png|jpe?g|webp|gif|ico|woff2?|ttf|otf|wasm)$/i;
const MEDIA = /\.(?:mp4|m4v|webm|mov|mp3|m4a|aac|ogg|oga|wav)$/i;

// One copy per page: no query string, and "dir/" is "dir/index.html" (GitHub Pages serves the same file).
const pageKey = (href) => { const u = new URL(href); return u.origin + u.pathname.replace(/\/$/, '/index.html'); };
const keep = (res) => res && res.ok && res.type === 'basic';
const trimming = new Map(), dirty = new Map();
async function trim(name, max) {
  if (trimming.has(name)) return trimming.get(name);
  const run = (async () => {
    dirty.set(name, 0);
    if (!(await caches.has(name))) return;
    const cache = await caches.open(name);
    const keys = await cache.keys(); // oldest first: put() moves a key to the end
    const excess = Math.max(0, keys.length - max);
    if (excess) for (const k of keys.filter((k) => !PINNED.has(k.url)).slice(0, excess)) await cache.delete(k);
  })().finally(() => { trimming.delete(name); });
  trimming.set(name, run);
  return run;
}
async function save(name, key, res, max, batch = false) {
  if (!(await caches.has(name))) return false; // a newer version (or the kill switch) deleted it: do not bring it back
  const cache = await caches.open(name);
  await cache.put(key, res);
  if (!batch) {
    const count = (dirty.get(name) || 0) + 1;
    dirty.set(name, count);
    if (count >= TRIM_EVERY) await trim(name, max);
  }
  return true;
}
const quietly = (p) => p.catch(() => {});

self.addEventListener('install', (e) => {
  self.skipWaiting();
  if (!KILL) e.waitUntil(Promise.all([
    caches.open(ASSETS).then((c) => Promise.all([
      c.add(new Request(I18N, { cache: 'reload' })),
      quietly(c.add(new Request(I18N_EN, { cache: 'reload' }))),
    ])),
    caches.open(PAGES).then((c) => c.add(new Request(OFFLINE, { cache: 'reload' }))),
  ]));
});

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('molastria-') && (KILL || (k !== PAGES && k !== ASSETS))) await caches.delete(k);
  if (KILL) await self.registration.unregister();
  else await self.clients.claim();
})()));

function handled(req) {
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || req.headers.has('range')) return '';
  if (/^(?:audio|video|track)$/.test(req.destination) || MEDIA.test(url.pathname)) return '';
  if (req.mode === 'navigate') return PAGE.test(url.pathname) ? 'page' : '';
  return STATIC.test(url.pathname) ? 'asset' : '';
}

const isHtml = (res) => /\b(?:text\/html|application\/xhtml\+xml)\b/i.test(res.headers.get('content-type') || '');

async function page(e) {
  const key = pageKey(e.request.url);
  const net = fetch(e.request).then((res) => {
    if (keep(res) && isHtml(res)) e.waitUntil(quietly(save(PAGES, key, res.clone(), PAGE_MAX)));
    return res;
  });
  e.waitUntil(quietly(net));
  const kept = () => caches.match(key, { cacheName: PAGES });
  let timer;
  const slow = new Promise((resolve) => { timer = setTimeout(resolve, NAV_WAIT); });
  try {
    const first = await Promise.race([net, slow]);
    if (first && first.status < 500) return first;
    return (await kept()) || (await net); // slow or temporarily failing server
  } catch {
    return (await kept()) || (await caches.match(OFFLINE, { cacheName: PAGES })) || Response.error();
  } finally {
    clearTimeout(timer);
  }
}

async function asset(e) {
  const hit = await caches.match(e.request, { cacheName: ASSETS });
  if (hit) return hit;
  const res = await fetch(e.request);
  // A hosting fallback/error page can have status 200. It must not replace JS, styles or data.
  if (keep(res) && !isHtml(res)) e.waitUntil(quietly(save(ASSETS, e.request, res.clone(), ASSET_MAX)));
  return res;
}

if (!KILL) {
  self.addEventListener('fetch', (e) => {
    const kind = handled(e.request);
    if (kind === 'page') e.respondWith(page(e));
    else if (kind === 'asset') e.respondWith(asset(e));
  });
  // First visit: the page and its files loaded before this worker existed. shared-nav.js sends their addresses;
  // the same rules pick what is kept (same-origin pages and static files only), so that page also opens offline.
  self.addEventListener('message', (e) => {
    const raw = Array.isArray(e.data?.cache) ? e.data.cache.filter((u) => typeof u === 'string') : [];
    const seen = new Map();
    for (const href of raw) {
      let url;
      try { url = new URL(href, self.location.href); } catch { continue; }
      if (url.origin !== self.location.origin) continue;
      const asPage = PAGE.test(url.pathname);
      if (!asPage && handled(new Request(url)) !== 'asset') continue;
      const name = asPage ? PAGES : ASSETS;
      const key = asPage ? pageKey(url.href) : url.href;
      const id = `${name}\0${key}`;
      if (!seen.has(id)) seen.set(id, { url, asPage, name, key });
      if (seen.size >= 200) break;
    }
    const tasks = [...seen.values()];
    if (!tasks.length) return;
    e.waitUntil((async () => {
      let next = 0, wroteAssets = false, wrotePages = false;
      const worker = async () => {
        while (next < tasks.length) {
          const { url, asPage, name, key } = tasks[next++];
          await quietly((async () => {
            if (await caches.match(key, { cacheName: name })) return;
            const res = await fetch(url);
            if (!keep(res)) return;
            if (!asPage) {
              if (isHtml(res)) return;
              // The self-contained Particle/Dance engine is 1.1 MB decoded. Keep the normal limit elsewhere.
              const limit = url.href === DANCE_ENGINE ? 1536 * 1024 : REPLAY_MAX_BYTES;
              const cl = res.headers.get('content-length');
              if (cl !== null && cl.trim() !== '') {
                const len = Number(cl);
                if (Number.isFinite(len) && len > limit) {
                  res.body?.cancel?.().catch(() => {});
                  return;
                }
              } else {
                const buf = await res.clone().arrayBuffer();
                if (buf.byteLength > limit) return;
              }
              if (await save(ASSETS, key, res, ASSET_MAX, true)) wroteAssets = true;
            } else if (isHtml(res)) {
              if (await save(PAGES, key, res, PAGE_MAX, true)) wrotePages = true;
            }
          })());
        }
      };
      await Promise.all(Array.from({ length: Math.min(REPLAY_CONCURRENCY, tasks.length) }, worker));
      if (wroteAssets) await quietly(trim(ASSETS, ASSET_MAX));
      if (wrotePages) await quietly(trim(PAGES, PAGE_MAX));
    })());
  });
}
