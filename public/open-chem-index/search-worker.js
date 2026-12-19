'use strict';
if (typeof window === 'undefined') self.window = self;
importScripts('../search-terms.js', 'search-engine.js');

const terms = self.MolAstriaTerms;
const searchEngineApi = self.OpenChemSearchEngine;
let engine = null;
let latestSearchId = 0;
let lastMatches = [];

async function fetchJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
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
    engine = searchEngineApi.createSearchEngine({
      terms,
      domains: msg.domains,
      platforms: msg.platforms,
      chunkCount: msg.chunkCount,
      chunkSize: msg.chunkSize,
      knownFlagBit: msg.knownFlagBit,
      searchIndex: msg.searchIndex || null,
      fetchJson,
    });
    return;
  }
  if (msg.type === 'page') {
    self.postMessage(pageResponse(msg.id, lastMatches, msg.page, msg.size || 30));
    return;
  }
  if (msg.type === 'search') {
    latestSearchId = msg.id;
    try {
      if (!engine) throw new Error('Search worker not initialized');
      const matches = await engine.search(msg);
      if (msg.id !== latestSearchId) return;
      lastMatches = matches;
      self.postMessage(pageResponse(msg.id, lastMatches, msg.page, msg.size || 30));
    } catch (err) {
      if (msg.id !== latestSearchId) return;
      self.postMessage({ id: msg.id, error: String(err && err.message || err) });
    }
  }
};
