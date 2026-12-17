'use strict';
if (typeof window === 'undefined') self.window = self;
importScripts('../search-terms.js');

const terms = self.MolAstriaTerms;
let config = null;
let domainText = [];
let platformText = [];
let chunks = null;
let chunksPromise = null;
let latestSearchId = 0;
let lastMatches = [];

async function fetchJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

function loadChunks() {
  if (chunks) return Promise.resolve(chunks);
  if (!chunksPromise) {
    const count = config.chunkCount || 0;
    const tasks = [];
    for (let i = 0; i < count; i++) {
      tasks.push(fetchJson('search/c-' + String(i).padStart(2, '0') + '.json'));
    }
    chunksPromise = Promise.all(tasks).then((loaded) => {
      chunks = loaded;
      return loaded;
    }).catch((err) => {
      chunksPromise = null;
      throw err;
    });
  }
  return chunksPromise;
}

function runSearch(msg, loadedChunks) {
  const query = msg.query || '';
  const domainBit = msg.domainBit || 0;
  const platformBit = msg.platformBit || 0;
  const mode = msg.mode || 'all';
  const knownFlagBit = config.knownFlagBit || (1 << 16);
  const chunkSize = config.chunkSize || 3000;

  const tokens = terms.tokens(query).map((token) => {
    const match = terms.compileToken(token);
    return {
      match,
      domains: domainText.reduce((mask, s, i) => (match(s) ? mask | (1 << i) : mask), 0),
      platforms: platformText.reduce((mask, s, i) => (match(s) ? mask | (1 << i) : mask), 0),
    };
  });
  const tokenCount = tokens.length;

  const exact = [];
  const nameHit = [];
  const other = [];

  for (let c = 0; c < loadedChunks.length; c++) {
    const chunk = loadedChunks[c];
    const base = c * chunkSize;
    for (let i = 0; i < chunk.length; i++) {
      const r = chunk[i];
      const dMask = r[0];
      const pMask = r[1];
      const flags = r[2];
      if (mode === 'known' && !(flags & knownFlagBit)) continue;
      if (mode === 'new' && !(flags & 2)) continue;
      if (domainBit && !(dMask & domainBit)) continue;
      if (platformBit && !(pMask & platformBit)) continue;
      if (tokenCount) {
        const text = r[4];
        let ok = true;
        for (let j = 0; j < tokenCount; j++) {
          const f = tokens[j];
          if ((dMask & f.domains) || (pMask & f.platforms)) continue;
          if (!f.match(text)) { ok = false; break; }
        }
        if (!ok) continue;
      }
      const rowIdx = base + i;
      if (query) {
        const nl = r[3];
        const sep = Math.max(nl.lastIndexOf(':'), nl.lastIndexOf('/'));
        const sn = sep < 0 ? nl : nl.slice(sep + 1);
        if (sn === query || nl === query) exact.push(rowIdx);
        else if (nl.includes(query)) nameHit.push(rowIdx);
        else other.push(rowIdx);
      } else {
        other.push(rowIdx);
      }
    }
  }
  return query && (exact.length || nameHit.length) ? exact.concat(nameHit, other) : other;
}

function pageResponse(id, matches, requestedPage, size) {
  const total = matches.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const clampedPage = Math.max(1, Math.min(requestedPage || 1, pages));
  const start = (clampedPage - 1) * size;
  return {
    id,
    total,
    page: clampedPage,
    indices: matches.slice(start, start + size),
  };
}

self.onmessage = async (event) => {
  const msg = event.data;
  if (!msg) return;
  if (msg.type === 'init') {
    config = msg;
    domainText = msg.domains.map((item) => item.join(' ').toLowerCase());
    platformText = msg.platforms.map((item) => item.join(' ').toLowerCase());
    return;
  }
  if (msg.type === 'page') {
    self.postMessage(pageResponse(msg.id, lastMatches, msg.page, msg.size || 30));
    return;
  }
  if (msg.type === 'search') {
    latestSearchId = msg.id;
    try {
      const loaded = await loadChunks();
      if (msg.id !== latestSearchId) return;
      lastMatches = runSearch(msg, loaded);
      self.postMessage(pageResponse(msg.id, lastMatches, msg.page, msg.size || 30));
    } catch (err) {
      self.postMessage({ id: msg.id, error: String(err && err.message || err) });
    }
  }
};
