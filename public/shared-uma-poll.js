/* Shared visibility-gated adaptive poller with Retry-After and multi-tab coordination. */
(function (root) {
  'use strict';

  const DEFAULT_STEPS = [5000, 10000, 15000, 30000];
  const DEFAULT_MAX_RETRY_AFTER_MS = 5 * 60 * 1000;
  const DEFAULT_429_FALLBACK_MS = 30 * 1000;

  /** Parse an HTTP Retry-After header (delta-seconds or HTTP-date) into milliseconds, or null. */
  function parseRetryAfter(value, nowMs = Date.now()) {
    if (value == null) return null;
    const raw = String(value).trim();
    if (!raw) return null;
    if (/^\d+(?:\.\d+)?$/.test(raw)) {
      const secs = Number(raw);
      return Number.isFinite(secs) ? Math.max(1000, Math.ceil(secs * 1000)) : null;
    }
    const parsed = Date.parse(raw);
    if (!Number.isFinite(parsed)) return null;
    return Math.max(1000, parsed - nowMs);
  }

  /** Progressive adaptive backoff bounded by [initialMs, maxMs]. */
  function computeBackoffMs(elapsedMs, initialMs = 1500, maxMs = 30000) {
    const base = Math.max(200, Number(initialMs) || 1500);
    const cap = Math.max(base, Number(maxMs) || 30000);
    const t = Math.max(0, Number(elapsedMs) || 0);
    let delay = base;
    if (t >= 300000) delay = Math.max(base, DEFAULT_STEPS[3]);
    else if (t >= 120000) delay = Math.max(base, DEFAULT_STEPS[2]);
    else if (t >= 45000) delay = Math.max(base, DEFAULT_STEPS[1]);
    else if (t >= 15000) delay = Math.max(base, DEFAULT_STEPS[0]);
    return Math.min(cap, delay);
  }

  function abortError(signal) {
    if (signal && signal.reason !== undefined) return signal.reason;
    const err = new Error('Aborted');
    err.name = 'AbortError';
    return err;
  }

  function extractRetryAfter(err, nowMs) {
    if (!err) return null;
    if (Number.isFinite(err.retryAfterMs) && err.retryAfterMs > 0) return err.retryAfterMs;
    const header = err.retryAfter != null
      ? err.retryAfter
      : (typeof err.headers?.get === 'function' ? err.headers.get('Retry-After') : err.headers?.['Retry-After']);
    return parseRetryAfter(header, nowMs);
  }

  function safeStorageGet(storage, key) {
    if (!storage) return null;
    try { return storage.getItem(key); } catch { return null; }
  }

  function safeStorageSet(storage, key, value) {
    if (!storage) return false;
    try { storage.setItem(key, value); return true; } catch { return false; }
  }

  function safeStorageRemove(storage, key) {
    if (!storage) return;
    try { storage.removeItem(key); } catch { /* ignore */ }
  }

  function parseJson(raw) {
    if (!raw || typeof raw !== 'string') return null;
    try { return JSON.parse(raw); } catch { return null; }
  }

  /**
   * Poll a /uma/jobs/<id> job until terminal state, timeout, error, or abort.
   *
   * Options:
   * - initialJob: initial job object returned by POST /uma/jobs (or resume stub { id })
   * - jobId: 16-char job id (defaults to initialJob?.id)
   * - fetchJob: async () => job
   * - isTerminal: (job) => boolean (default: status === 'done' || status === 'error')
   * - initialIntervalMs: starting interval in ms (default 1500)
   * - maxIntervalMs: maximum adaptive backoff interval in ms (default 30000)
   * - timeoutMs: total timeout in ms (default 20 * 60 * 1000)
   * - timeoutError: () => Error
   * - maxRetries: transient non-429/non-404 consecutive retries (default 0)
   * - maxRetryAfterMs: cap for HTTP 429 Retry-After waits (default 300000)
   * - maxRateLimitRetries: cap for consecutive HTTP 429 waits (default 60)
   * - pollImmediately: if true, perform first poll immediately without initial sleep
   * - coordinate: enable same-origin tab deduplication via BroadcastChannel + localStorage
   * - signal: optional AbortSignal
   * - onUpdate: (job) => void
   * - onRetry: (err, retries, waitMs) => void
   * - onRateLimit: (waitMs, err) => void
   * - onNotFound: (err) => void
   * - env: optional dependency overrides for deterministic unit testing
   */
  async function pollJob(opts) {
    const {
      initialJob = null,
      jobId = initialJob?.id || '',
      fetchJob,
      isTerminal = (j) => j?.status === 'done' || j?.status === 'error',
      initialIntervalMs = 1500,
      maxIntervalMs = 30000,
      timeoutMs = 20 * 60 * 1000,
      timeoutError = () => new Error('Timed out'),
      maxRetries = 0,
      maxRetryAfterMs = DEFAULT_MAX_RETRY_AFTER_MS,
      maxRateLimitRetries = 60,
      pollImmediately = false,
      coordinate = false,
      signal = null,
      onUpdate = null,
      onRetry = null,
      onRateLimit = null,
      onNotFound = null,
      env = null,
    } = opts || {};

    if (typeof fetchJob !== 'function') throw new TypeError('fetchJob must be a function');

    const now = env?.now || (() => Date.now());
    const setTimer = env?.setTimeout || ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = env?.clearTimeout || ((id) => clearTimeout(id));
    const doc = env && 'doc' in env ? env.doc : (typeof document !== 'undefined' ? document : null);
    const win = env && 'win' in env ? env.win : (typeof window !== 'undefined' ? window : null);
    const storage = env && 'storage' in env ? env.storage : (() => {
      try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
    })();
    const BC = env && 'BroadcastChannel' in env
      ? env.BroadcastChannel
      : (typeof BroadcastChannel === 'function' ? BroadcastChannel : null);

    const isVisible = () => !doc || doc.visibilityState !== 'hidden';
    const checkAborted = () => { if (signal?.aborted) throw abortError(signal); };

    checkAborted();
    let job = initialJob;
    if (job && isTerminal(job)) return job;

    const startedAt = now();
    const deadline = startedAt + Math.max(0, Number(timeoutMs) || 0);
    let phaseStart = startedAt;
    let prevStatus = job?.status || null;
    let resetOnRunningDone = false;
    let retries = 0;
    let rateLimitHits = 0;
    let retryUntil = 0;

    // ── Multi-tab coordination state ──
    const coordEnabled = Boolean(coordinate && jobId);
    const tabId = env?.tabId || (`t-${now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
    const leaseKey = `molastria-uma-poll-lease:${jobId}`;
    const stateKey = `molastria-uma-poll-state:${jobId}`;
    const leaseMs = Math.max(45000, Math.max(Number(maxIntervalMs) || 30000, Number(initialIntervalMs) || 1500) + 15000);
    let channel = null;
    let isLeader = !coordEnabled;
    let externalDone = null;   // { kind: 'done', job } | { kind: 'error', err }
    let wakePending = null;    // () => void to wake current wait

    const wake = () => {
      if (wakePending) wakePending();
    };

    const readLease = () => parseJson(safeStorageGet(storage, leaseKey));
    const writeLease = (extraMs = 0) => {
      const exp = now() + Math.max(leaseMs, extraMs + 15000);
      safeStorageSet(storage, leaseKey, JSON.stringify({ owner: tabId, exp, ts: now() }));
    };
    const releaseLease = () => {
      if (!coordEnabled) return;
      const cur = readLease();
      if (cur && cur.owner === tabId) safeStorageRemove(storage, leaseKey);
      if (isLeader) {
        isLeader = false;
        broadcast({ type: 'release', owner: tabId });
      }
    };
    const tryAcquireLease = () => {
      if (!coordEnabled) { isLeader = true; return true; }
      if (!isVisible()) { releaseLease(); return false; }
      const cur = readLease();
      if (cur && cur.owner && cur.owner !== tabId && cur.exp > now()) {
        isLeader = false;
        return false;
      }
      writeLease();
      isLeader = true;
      return true;
    };

    const broadcast = (msg) => {
      if (!coordEnabled) return;
      const payload = { ...msg, owner: tabId, ts: now() };
      if (channel) {
        try { channel.postMessage(payload); return; } catch { /* fall through to localStorage */ }
      }
      if (storage && msg.type !== 'release') {
        safeStorageSet(storage, stateKey, JSON.stringify(payload));
      }
    };

    const handleCoordMessage = (msg) => {
      if (!msg || msg.owner === tabId) return;
      if (msg.type === 'update' && msg.job) {
        job = msg.job;
        if (prevStatus === 'queued' && job.status === 'running' && !resetOnRunningDone) {
          phaseStart = now();
          resetOnRunningDone = true;
        }
        prevStatus = job.status || prevStatus;
        if (onUpdate) onUpdate(job);
      } else if (msg.type === 'done' && msg.job) {
        externalDone = { kind: 'done', job: msg.job };
        wake();
      } else if (msg.type === 'not_found') {
        const err = Object.assign(new Error(msg.message || 'HTTP 404'), { status: 404 });
        externalDone = { kind: 'not_found', err };
        wake();
      } else if (msg.type === 'error') {
        const err = Object.assign(new Error(msg.message || 'Polling failed'), msg.status ? { status: msg.status } : {});
        externalDone = { kind: 'error', err };
        wake();
      } else if (msg.type === 'rate_limit' && Number.isFinite(msg.waitMs)) {
        retryUntil = Math.max(retryUntil, now() + msg.waitMs);
        if (onRateLimit) onRateLimit(msg.waitMs, Object.assign(new Error('HTTP 429'), { status: 429 }));
      } else if (msg.type === 'release') {
        wake();
      }
    };

    const onVisibilityChange = () => {
      if (!isVisible()) {
        if (coordEnabled && isLeader) releaseLease();
        wake();
        return;
      }
      wake();
    };

    const onAbort = () => { wake(); };

    const onStorage = (e) => {
      if (!coordEnabled || !e) return;
      if (e.key === stateKey && e.newValue) {
        handleCoordMessage(parseJson(e.newValue));
      } else if (e.key === leaseKey && !e.newValue) {
        wake();
      }
    };

    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    if (coordEnabled) {
      if (BC) {
        try {
          channel = new BC(`molastria-uma-poll:${jobId}`);
          channel.onmessage = (ev) => handleCoordMessage(ev?.data);
        } catch { channel = null; }
      }
      if (win && typeof win.addEventListener === 'function') {
        win.addEventListener('storage', onStorage);
      }
    }

    // Wait for `delayMs` while visible; pauses while hidden, wakes immediately on visibility return (if past retryUntil), abort, or external completion.
    const waitInterruptible = (delayMs, { requireVisible = true, respectRetryUntil = false } = {}) => new Promise((resolve, reject) => {
      let timerId = null;
      const cleanup = () => {
        if (timerId != null) { clearTimer(timerId); timerId = null; }
        if (wakePending === onWake) wakePending = null;
      };
      const done = (result) => { cleanup(); resolve(result); };
      const failWait = (err) => { cleanup(); reject(err); };

      const targetTime = now() + Math.max(0, delayMs);

      const schedule = () => {
        if (timerId != null) { clearTimer(timerId); timerId = null; }
        if (signal?.aborted) { failWait(abortError(signal)); return; }
        if (externalDone) { done('external'); return; }
        if (now() >= deadline) { done('timeout'); return; }
        if (requireVisible && !isVisible()) {
          // Stay parked with zero timers until visibilitychange, abort, or externalDone
          return;
        }
        const effectiveTarget = respectRetryUntil ? Math.max(targetTime, retryUntil) : targetTime;
        const remaining = Math.min(effectiveTarget, deadline) - now();
        if (remaining <= 0) { done('timer'); return; }
        timerId = setTimer(() => {
          timerId = null;
          if (signal?.aborted) { failWait(abortError(signal)); return; }
          if (externalDone) { done('external'); return; }
          if (requireVisible && !isVisible()) return;
          done('timer');
        }, remaining);
      };

      const onWake = () => {
        if (signal?.aborted) { failWait(abortError(signal)); return; }
        if (externalDone) { done('external'); return; }
        if (requireVisible && !isVisible()) {
          if (timerId != null) { clearTimer(timerId); timerId = null; }
          return;
        }
        // Tab just became visible or leader released: if we were paused on visibility and past retryUntil, wake immediately!
        if (!respectRetryUntil || now() >= retryUntil) {
          done('wake');
          return;
        }
        schedule();
      };

      wakePending = onWake;
      schedule();
    });

    try {
      // Initial status notification and lease claim before first wait
      if (job && job.status && onUpdate) onUpdate(job);
      if (coordEnabled && isVisible()) tryAcquireLease();

      let needInitialWait = !pollImmediately && Boolean(job && job.status);

      while (!job || !isTerminal(job)) {
        checkAborted();
        if (externalDone) {
          if (externalDone.kind === 'done') return externalDone.job;
          if (externalDone.kind === 'not_found') { if (onNotFound) onNotFound(externalDone.err); throw externalDone.err; }
          throw externalDone.err;
        }
        if (now() >= deadline) throw timeoutError();

        // 1. Gate on document visibility: zero polls while hidden
        if (!isVisible()) {
          if (coordEnabled && isLeader) releaseLease();
          await waitInterruptible(deadline - now(), { requireVisible: true, respectRetryUntil: true });
          needInitialWait = false;
          continue;
        }

        // 2. Respect active Retry-After window before polling
        if (retryUntil > now()) {
          const remaining429 = Math.min(retryUntil - now(), deadline - now());
          if (coordEnabled && isLeader) writeLease(remaining429);
          await waitInterruptible(remaining429, { requireVisible: true, respectRetryUntil: true });
          continue;
        }

        // 3. Same-origin tab coordination: only leader polls
        if (coordEnabled && !tryAcquireLease()) {
          const lease = readLease();
          const checkIn = lease && lease.exp > now()
            ? Math.min(5000, Math.max(250, lease.exp - now()))
            : 250;
          await waitInterruptible(checkIn, { requireVisible: true, respectRetryUntil: false });
          continue;
        }

        // 4. Wait for adaptive backoff interval (or skip on immediate resume / wake from hidden)
        if (needInitialWait) {
          const delay = retries > 0
            ? Math.min(maxIntervalMs, initialIntervalMs * (2 ** retries))
            : computeBackoffMs(now() - phaseStart, initialIntervalMs, maxIntervalMs);
          if (coordEnabled && isLeader) writeLease(delay);
          const reason = await waitInterruptible(delay, { requireVisible: true, respectRetryUntil: true });
          if (reason === 'external') continue;
          if (reason === 'timeout' || now() >= deadline) throw timeoutError();
          // Re-verify visibility and leadership after waking
          if (!isVisible()) continue;
          if (coordEnabled && !tryAcquireLease()) continue;
        }
        needInitialWait = true;

        checkAborted();
        if (!isVisible()) continue;
        if (now() >= deadline) throw timeoutError();

        if (coordEnabled && isLeader) writeLease();

        // 5. Execute the poll request
        try {
          const next = await fetchJob();
          retries = 0;
          rateLimitHits = 0;
          job = next;

          if (prevStatus === 'queued' && job?.status === 'running' && !resetOnRunningDone) {
            phaseStart = now();
            resetOnRunningDone = true;
          }
          prevStatus = job?.status || prevStatus;

          if (isTerminal(job)) {
            broadcast({ type: 'done', job });
            return job;
          }
          if (onUpdate) onUpdate(job);
          broadcast({ type: 'update', job });
        } catch (e) {
          if (signal?.aborted || e?.name === 'AbortError') throw e;
          if (e?.status === 404) {
            if (onNotFound) onNotFound(e);
            broadcast({ type: 'not_found', message: e.message, status: 404 });
            throw e;
          }
          if (e?.status === 429) {
            rateLimitHits++;
            if (rateLimitHits > maxRateLimitRetries) {
              broadcast({ type: 'error', message: e.message, status: 429 });
              throw e;
            }
            const parsed = extractRetryAfter(e, now());
            const capped = Math.min(maxRetryAfterMs, parsed != null ? parsed : DEFAULT_429_FALLBACK_MS);
            const remainingBudget = deadline - now();
            if (remainingBudget <= 0) throw timeoutError();
            const waitMs = Math.min(capped, remainingBudget);
            retryUntil = now() + waitMs;
            if (onRateLimit) onRateLimit(waitMs, e);
            broadcast({ type: 'rate_limit', waitMs });
            needInitialWait = false;
            continue;
          }
          if (++retries > maxRetries) {
            broadcast({ type: 'error', message: e?.message || 'Polling failed', status: e?.status });
            throw e;
          }
          const retryDelay = Math.min(maxIntervalMs, initialIntervalMs * (2 ** retries));
          if (onRetry) onRetry(e, retries, retryDelay);
        }
      }

      return job;
    } finally {
      wakePending = null;
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('storage', onStorage);
      }
      if (coordEnabled) {
        releaseLease();
        if (channel) {
          try { channel.onmessage = null; channel.close(); } catch { /* ignore */ }
          channel = null;
        }
      }
    }
  }

  const api = { pollJob, parseRetryAfter, computeBackoffMs };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MolAstriaUmaPoll = api;
})(typeof self !== 'undefined' ? self : this);
