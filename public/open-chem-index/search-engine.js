'use strict';
(() => {
  const WORD_RE = /^[a-z0-9]{3,}$/;
  const CJK_BIGRAM_RE = /^[\u4e00-\u9fff]{2}$/;
  const CJK_MULTI_RE = /^[\u4e00-\u9fff]{3,}$/;

  function hashBucket(key, bucketCount) {
    let h = 2166136261;
    for (const ch of key) {
      h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0;
    }
    return h % bucketCount;
  }

  function decodeDelta(deltas) {
    const n = deltas.length;
    const out = new Array(n);
    let acc = 0;
    for (let i = 0; i < n; i++) {
      acc += deltas[i];
      out[i] = acc;
    }
    return out;
  }

  function unionSorted(a, b) {
    if (!a.length) return b;
    if (!b.length) return a;
    const out = [];
    let i = 0;
    let j = 0;
    const na = a.length;
    const nb = b.length;
    while (i < na && j < nb) {
      const va = a[i];
      const vb = b[j];
      if (va < vb) {
        out.push(va);
        i++;
      } else if (vb < va) {
        out.push(vb);
        j++;
      } else {
        out.push(va);
        i++;
        j++;
      }
    }
    while (i < na) out.push(a[i++]);
    while (j < nb) out.push(b[j++]);
    return out;
  }

  function intersectSorted(a, b) {
    if (!a.length || !b.length) return [];
    let small = a;
    let large = b;
    if (small.length > large.length) {
      small = b;
      large = a;
    }
    const out = [];
    const ns = small.length;
    const nl = large.length;
    if (ns * 8 < nl) {
      let lo = 0;
      for (let i = 0; i < ns; i++) {
        const target = small[i];
        let l = lo;
        let r = nl - 1;
        while (l <= r) {
          const mid = (l + r) >>> 1;
          const v = large[mid];
          if (v === target) {
            out.push(target);
            lo = mid + 1;
            break;
          }
          if (v < target) l = mid + 1;
          else r = mid - 1;
        }
        if (lo >= nl) break;
      }
      return out;
    }
    let i = 0;
    let j = 0;
    while (i < ns && j < nl) {
      const va = small[i];
      const vb = large[j];
      if (va === vb) {
        out.push(va);
        i++;
        j++;
      } else if (va < vb) {
        i++;
      } else {
        j++;
      }
    }
    return out;
  }

  function rankIndices(indices, names, query) {
    if (!query || !indices.length) return indices;
    const exact = [];
    const nameHit = [];
    const other = [];
    for (let i = 0; i < indices.length; i++) {
      const rowIdx = indices[i];
      const nl = names[rowIdx];
      const sep = Math.max(nl.lastIndexOf(':'), nl.lastIndexOf('/'));
      const sn = sep < 0 ? nl : nl.slice(sep + 1);
      if (sn === query || nl === query) exact.push(rowIdx);
      else if (nl.includes(query)) nameHit.push(rowIdx);
      else other.push(rowIdx);
    }
    return exact.length || nameHit.length ? exact.concat(nameHit, other) : other;
  }

  function createSearchEngine(config) {
    const terms = config.terms;
    const domains = config.domains || [];
    const platforms = config.platforms || [];
    const chunkCount = config.chunkCount || 0;
    const chunkSize = config.chunkSize || 3000;
    const knownFlagBit = config.knownFlagBit || (1 << 16);
    const searchIndex = config.searchIndex && config.searchIndex.version === 1 && config.searchIndex.bucketCount > 0
      ? config.searchIndex
      : null;
    const fetchJson = config.fetchJson;
    const externalLoadFacets = config.loadFacets || null;

    const domainText = domains.map((item) => item.join(' ').toLowerCase());
    const platformText = platforms.map((item) => item.join(' ').toLowerCase());
    const knownTerms = new Set();
    if (terms && Array.isArray(terms.groups)) {
      for (let i = 0; i < terms.groups.length; i++) {
        const g = terms.groups[i];
        for (let j = 0; j < g.length; j++) knownTerms.add(g[j]);
      }
    }

    let facetsData = null;
    let facetsPromise = null;
    let domainRows = null;
    let platformRows = null;
    let namesData = null;
    let namesPromise = null;
    const bucketCache = new Map();
    const bucketLoaded = new Set();
    const decodedCache = new Map();
    const chunkCache = new Map();
    const chunkLoaded = new Set();
    let allChunksData = null;
    let allChunksPromise = null;

    function buildFacetIndexes(facets) {
      const dRows = Array.from({ length: domains.length }, () => []);
      const pRows = Array.from({ length: platforms.length }, () => []);
      for (let i = 0; i < facets.length; i++) {
        const f = facets[i];
        let dMask = f[0];
        for (let d = 0; dMask; d++, dMask >>>= 1) {
          if (dMask & 1) dRows[d].push(i);
        }
        let pMask = f[1];
        for (let p = 0; pMask; p++, pMask >>>= 1) {
          if (pMask & 1) pRows[p].push(i);
        }
      }
      domainRows = dRows;
      platformRows = pRows;
    }

    function loadFacets() {
      if (facetsData) return Promise.resolve(facetsData);
      if (!facetsPromise) {
        const loader = externalLoadFacets ? externalLoadFacets() : fetchJson('catalog-facets.json');
        facetsPromise = loader.then((data) => {
          if (!Array.isArray(data)) throw new Error('Invalid facets dataset');
          facetsData = data;
          buildFacetIndexes(data);
          return data;
        }).catch((err) => {
          facetsPromise = null;
          throw err;
        });
      }
      return facetsPromise;
    }

    function loadNames() {
      if (namesData) return Promise.resolve(namesData);
      if (!namesPromise) {
        const path = searchIndex.namesPath || 'search/names.json';
        namesPromise = fetchJson(path).then((data) => {
          if (!Array.isArray(data)) throw new Error('Invalid names dataset');
          namesData = data;
          return data;
        }).catch((err) => {
          namesPromise = null;
          throw err;
        });
      }
      return namesPromise;
    }

    function loadBucket(bucketIdx) {
      let promise = bucketCache.get(bucketIdx);
      if (!promise) {
        const prefix = searchIndex.bucketPrefix || 'search/i-';
        const pad = searchIndex.bucketPad || 3;
        const path = prefix + String(bucketIdx).padStart(pad, '0') + '.json';
        promise = fetchJson(path).then((data) => {
          bucketLoaded.add(bucketIdx);
          return data;
        }).catch((err) => {
          bucketCache.delete(bucketIdx);
          throw err;
        });
        bucketCache.set(bucketIdx, promise);
      }
      return promise;
    }

    function loadChunk(chunkIdx) {
      let promise = chunkCache.get(chunkIdx);
      if (!promise) {
        const path = 'search/c-' + String(chunkIdx).padStart(2, '0') + '.json';
        promise = fetchJson(path).then((data) => {
          chunkLoaded.add(chunkIdx);
          return data;
        }).catch((err) => {
          chunkCache.delete(chunkIdx);
          throw err;
        });
        chunkCache.set(chunkIdx, promise);
      }
      return promise;
    }

    function loadAllChunks() {
      if (allChunksData) return Promise.resolve(allChunksData);
      if (!allChunksPromise) {
        const tasks = [];
        for (let i = 0; i < chunkCount; i++) tasks.push(loadChunk(i));
        allChunksPromise = Promise.all(tasks).then((loaded) => {
          allChunksData = loaded;
          return loaded;
        }).catch((err) => {
          allChunksPromise = null;
          throw err;
        });
      }
      return allChunksPromise;
    }

    function compileQueryTokens(query) {
      return terms.tokens(query).map((token) => {
        const match = terms.compileToken(token);
        return {
          token,
          match,
          domains: domainText.reduce((mask, s, i) => (match(s) ? mask | (1 << i) : mask), 0),
          platforms: platformText.reduce((mask, s, i) => (match(s) ? mask | (1 << i) : mask), 0),
        };
      });
    }

    function planTokens(compiled) {
      const bucketCount = searchIndex.bucketCount;
      const neededBuckets = new Set();
      const plans = new Array(compiled.length);
      let hasIndexed = false;

      for (let i = 0; i < compiled.length; i++) {
        const f = compiled[i];
        const tok = f.token;
        if (knownTerms.has(tok)) {
          const key = 's:' + tok;
          const b = hashBucket(key, bucketCount);
          neededBuckets.add(b);
          plans[i] = { kind: 'exact', key, bucket: b, missingIsEmpty: true, f };
          hasIndexed = true;
        } else if (WORD_RE.test(tok)) {
          const key = 'w:' + tok;
          const b = hashBucket(key, bucketCount);
          neededBuckets.add(b);
          plans[i] = { kind: 'exact', key, bucket: b, missingIsEmpty: false, f };
          hasIndexed = true;
        } else if (CJK_BIGRAM_RE.test(tok)) {
          const key = 'c:' + tok;
          const b = hashBucket(key, bucketCount);
          neededBuckets.add(b);
          plans[i] = { kind: 'exact', key, bucket: b, missingIsEmpty: true, f };
          hasIndexed = true;
        } else if (CJK_MULTI_RE.test(tok)) {
          const keys = [];
          const buckets = [];
          for (let j = 0; j < tok.length - 1; j++) {
            const key = 'c:' + tok.slice(j, j + 2);
            const b = hashBucket(key, bucketCount);
            neededBuckets.add(b);
            keys.push(key);
            buckets.push(b);
          }
          plans[i] = { kind: 'cjk-multi', keys, buckets, f };
          hasIndexed = true;
        } else {
          plans[i] = { kind: 'uncovered', f };
        }
      }
      return { plans, neededBuckets, hasIndexed };
    }

    function getDecoded(bucketMap, bucketIdx, key) {
      let arr = decodedCache.get(key);
      if (arr !== undefined) return arr;
      const bucket = bucketMap.get(bucketIdx);
      if (!bucket || !Object.prototype.hasOwnProperty.call(bucket, key)) {
        return null;
      }
      arr = decodeDelta(bucket[key]);
      decodedCache.set(key, arr);
      return arr;
    }

    function expandWithFacets(postings, domainsMask, platformsMask) {
      let out = postings;
      if (domainsMask) {
        let mask = domainsMask;
        for (let d = 0; mask; d++, mask >>>= 1) {
          if ((mask & 1) && domainRows[d].length) {
            out = unionSorted(out, domainRows[d]);
          }
        }
      }
      if (platformsMask) {
        let mask = platformsMask;
        for (let p = 0; mask; p++, mask >>>= 1) {
          if ((mask & 1) && platformRows[p].length) {
            out = unionSorted(out, platformRows[p]);
          }
        }
      }
      return out;
    }

    function scanChunks(loadedChunks, query, compiled, domainBit, platformBit, mode) {
      const tokenCount = compiled.length;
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
              const f = compiled[j];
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

    function isCachedFor(query) {
      const q = (query || '').trim().toLowerCase();
      if (!searchIndex) return Boolean(allChunksData);
      const compiled = compileQueryTokens(q);
      if (!compiled.length) return Boolean(facetsData && namesData);
      const { neededBuckets, hasIndexed } = planTokens(compiled);
      if (!hasIndexed) return Boolean(allChunksData);
      if (!facetsData || !namesData) return false;
      for (const b of neededBuckets) {
        if (!bucketLoaded.has(b)) return false;
      }
      return true;
    }

    async function search(msg) {
      const query = msg.query || '';
      const domainBit = msg.domainBit || 0;
      const platformBit = msg.platformBit || 0;
      const mode = msg.mode || 'all';
      const compiled = compileQueryTokens(query);

      if (!searchIndex) {
        const loaded = await loadAllChunks();
        return scanChunks(loaded, query, compiled, domainBit, platformBit, mode);
      }

      if (!compiled.length) {
        const [facets, names] = await Promise.all([loadFacets(), loadNames()]);
        const matched = [];
        for (let i = 0; i < facets.length; i++) {
          const f = facets[i];
          if (mode === 'known' && !(f[2] & knownFlagBit)) continue;
          if (mode === 'new' && !(f[2] & 2)) continue;
          if (domainBit && !(f[0] & domainBit)) continue;
          if (platformBit && !(f[1] & platformBit)) continue;
          matched.push(i);
        }
        return rankIndices(matched, names, query);
      }

      const { plans, neededBuckets, hasIndexed } = planTokens(compiled);
      if (!hasIndexed) {
        const loaded = await loadAllChunks();
        return scanChunks(loaded, query, compiled, domainBit, platformBit, mode);
      }

      const bucketIds = [...neededBuckets];
      const [facets, names, ...loadedBuckets] = await Promise.all([
        loadFacets(),
        loadNames(),
        ...bucketIds.map((b) => loadBucket(b)),
      ]);
      const bucketMap = new Map();
      for (let i = 0; i < bucketIds.length; i++) {
        bucketMap.set(bucketIds[i], loadedBuckets[i]);
      }

      const postingLists = [];
      const verifyTokens = [];

      for (let i = 0; i < plans.length; i++) {
        const p = plans[i];
        const f = p.f;
        if (p.kind === 'exact') {
          const decoded = getDecoded(bucketMap, p.bucket, p.key);
          if (decoded !== null) {
            postingLists.push(expandWithFacets(decoded, f.domains, f.platforms));
          } else if (p.missingIsEmpty) {
            postingLists.push(expandWithFacets([], f.domains, f.platforms));
          } else {
            verifyTokens.push(f);
          }
        } else if (p.kind === 'cjk-multi') {
          let cand = null;
          let empty = false;
          for (let j = 0; j < p.keys.length; j++) {
            const decoded = getDecoded(bucketMap, p.buckets[j], p.keys[j]);
            if (decoded === null || !decoded.length) {
              empty = true;
              break;
            }
            cand = cand === null ? decoded : intersectSorted(cand, decoded);
            if (!cand.length) {
              empty = true;
              break;
            }
          }
          if (empty) {
            postingLists.push(expandWithFacets([], f.domains, f.platforms));
          } else {
            postingLists.push(expandWithFacets(cand, f.domains, f.platforms));
            verifyTokens.push(f);
          }
        } else {
          verifyTokens.push(f);
        }
      }

      if (!postingLists.length) {
        const loaded = await loadAllChunks();
        return scanChunks(loaded, query, compiled, domainBit, platformBit, mode);
      }

      postingLists.sort((a, b) => a.length - b.length);
      let candidates = postingLists[0];
      for (let i = 1; i < postingLists.length && candidates.length; i++) {
        candidates = intersectSorted(candidates, postingLists[i]);
      }

      if (!candidates.length) return [];

      // Filter by mode, domainBit, and platformBit via catalog-facets.json.
      let filtered;
      if (mode === 'all' && !domainBit && !platformBit) {
        filtered = candidates;
      } else {
        filtered = [];
        for (let i = 0; i < candidates.length; i++) {
          const rowIdx = candidates[i];
          const f = facets[rowIdx];
          if (mode === 'known' && !(f[2] & knownFlagBit)) continue;
          if (mode === 'new' && !(f[2] & 2)) continue;
          if (domainBit && !(f[0] & domainBit)) continue;
          if (platformBit && !(f[1] & platformBit)) continue;
          filtered.push(rowIdx);
        }
      }

      if (!filtered.length) return [];

      if (verifyTokens.length) {
        const neededChunks = new Set();
        const needsTextCheck = new Array(filtered.length);
        let anyNeedsText = false;
        for (let i = 0; i < filtered.length; i++) {
          const rowIdx = filtered[i];
          const fac = facets[rowIdx];
          let check = false;
          for (let j = 0; j < verifyTokens.length; j++) {
            const vf = verifyTokens[j];
            if (!((fac[0] & vf.domains) || (fac[1] & vf.platforms))) {
              check = true;
              break;
            }
          }
          needsTextCheck[i] = check;
          if (check) {
            anyNeedsText = true;
            neededChunks.add(Math.floor(rowIdx / chunkSize));
          }
        }
        if (anyNeedsText) {
          const chunkIds = [...neededChunks];
          const loaded = await Promise.all(chunkIds.map((c) => loadChunk(c)));
          const byChunk = new Map();
          for (let i = 0; i < chunkIds.length; i++) byChunk.set(chunkIds[i], loaded[i]);
          const verified = [];
          for (let i = 0; i < filtered.length; i++) {
            const rowIdx = filtered[i];
            if (!needsTextCheck[i]) {
              verified.push(rowIdx);
              continue;
            }
            const chunk = byChunk.get(Math.floor(rowIdx / chunkSize));
            const r = chunk[rowIdx % chunkSize];
            const dMask = r[0];
            const pMask = r[1];
            const text = r[4];
            let ok = true;
            for (let j = 0; j < verifyTokens.length; j++) {
              const vf = verifyTokens[j];
              if ((dMask & vf.domains) || (pMask & vf.platforms)) continue;
              if (!vf.match(text)) { ok = false; break; }
            }
            if (ok) verified.push(rowIdx);
          }
          filtered = verified;
        }
      }

      return rankIndices(filtered, names, query);
    }

    return {
      search,
      isCachedFor,
      hasSearchIndex: () => Boolean(searchIndex),
    };
  }

  const target = typeof window !== 'undefined' ? window : self;
  target.OpenChemSearchEngine = {
    hashBucket,
    decodeDelta,
    unionSorted,
    intersectSorted,
    createSearchEngine,
  };
})();
