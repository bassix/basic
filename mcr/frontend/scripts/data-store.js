import { apiPath } from "./lib/api-path.js";

// Shared UI data store (R-51-11, R-51-12): polls /api/snapshot every 10 s while the page is visible,
// immediately on returning to the tab and on route change, never from hidden tabs; conditional via ETag, with backoff on
// API errors. All views subscribe to the same state. Dependencies are injected so tests run without a browser.
// Every request has a timeout (pre-review for round 5 of PR #14): a hanging response blocks neither the shared
// fetch nor route changes and tab returns; it is aborted and shown as an API error with backoff.

const POLL_MS = 10000;
const MAX_BACKOFF_MS = 60000;
const MIN_GAP_MS = 2000;
// Snapshot: local service, answer from the cache; 8 s leave the 11 s for UI and rendering (plan 50) untouched.
const SNAPSHOT_TIMEOUT_MS = 8000;
// Refresh: the service waits at most 20 s for the cycle (R-51-03); 5 s reserve for the response.
const REFRESH_TIMEOUT_MS = 25000;

const ENDPOINTS = new Set(["/api/snapshot", "/api/summary"]);

export function createDataStore({
  endpoint = "/api/snapshot",
  fetchImpl = globalThis.fetch?.bind(globalThis),
  doc = globalThis.document,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  now = () => Date.now(),
  pollMs = POLL_MS,
  snapshotTimeoutMs = SNAPSHOT_TIMEOUT_MS,
  refreshTimeoutMs = REFRESH_TIMEOUT_MS,
  createController = () => new AbortController(),
} = {}) {
  if (!ENDPOINTS.has(endpoint)) throw new TypeError("Unsupported data-store endpoint");
  const listeners = new Set();
  const state = { snapshot: null, summary: null, freshness: null, revision: null, apiError: null, lastFetchAt: null, lastOkAt: null, fetches: 0 };
  let etag = null;
  let timer = null;
  let inFlight = null;
  let failures = 0;
  let active = true;

  const visible = () => !doc || doc.visibilityState !== "hidden";

  // withTimeout aborts the request including reading the body after ms; even a fetch that ignores the signal
  // does not hold the store.
  function withTimeout(work, ms) {
    const controller = createController();
    let timer = null;
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimer(() => {
        controller.abort();
        reject(new Error(`API did not respond within ${Math.round(ms / 1000)} s`));
      }, ms);
    });
    return Promise.race([work(controller.signal), timeout]).finally(() => clearTimer(timer));
  }

  function notify() {
    for (const listener of listeners) listener(state);
  }

  function schedule() {
    clearTimer(timer);
    timer = null;
    if (!active || !visible()) return;
    const delay = failures === 0 ? pollMs : Math.min(pollMs * 2 ** failures, MAX_BACKOFF_MS);
    timer = setTimer(() => load("poll"), delay);
  }

  // load fetches the snapshot; a running fetch is shared. Hidden tabs do not poll.
  async function load(reason = "poll") {
    if (!active) return state;
    if (!visible() && reason !== "manual") return state;
    if (inFlight) return inFlight;
    inFlight = (async () => {
      state.fetches += 1;
      state.lastFetchAt = now();
      try {
        const result = await withTimeout(async (signal) => {
          const response = await fetchImpl(apiPath(endpoint), { headers: etag ? { "If-None-Match": etag } : {}, cache: "no-store", signal });
          if (response.status === 304) return null;
          if (!response.ok) throw new Error(`API responded with ${response.status}`);
          return { body: await response.json(), etag: response.headers.get("ETag") };
        }, snapshotTimeoutMs);
        if (result) {
          etag = result.etag;
          state.snapshot = result.body.snapshot ?? null;
          state.summary = result.body.summary ?? null;
          state.freshness = result.body.freshness ?? null;
          state.revision = result.body.revision;
        }
        state.apiError = null;
        state.lastOkAt = now();
        failures = 0;
      } catch (error) {
        failures += 1;
        state.apiError = error.message || "API unreachable";
      } finally {
        inFlight = null;
        notify();
        schedule();
      }
      return state;
    })();
    return inFlight;
  }

  // onRoute and visibility changes fetch the current state immediately, but not more often than every 2 s.
  function refreshSoon(reason) {
    if (!active) return Promise.resolve(state);
    if (state.lastFetchAt !== null && now() - state.lastFetchAt < MIN_GAP_MS) {
      // No new fetch so soon after the last one, but the cadence continues (review #14).
      if (timer === null && !inFlight) schedule();
      return Promise.resolve(state);
    }
    return load(reason);
  }

  async function manualRefresh() {
    try {
      await withTimeout((signal) => fetchImpl(apiPath("/api/refresh"), { method: "POST", headers: { "X-MCR-Request": "1" }, signal }), refreshTimeoutMs);
    } catch {
      // The following fetch shows the error.
    }
    return load("manual");
  }

  function onVisibility() {
    if (!active) return;
    if (visible()) refreshSoon("visible");
    else {
      clearTimer(timer);
      timer = null;
    }
  }

  return {
    state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start() {
      active = true;
      doc?.addEventListener?.("visibilitychange", onVisibility);
      return load("start");
    },
    stop() {
      active = false;
      clearTimer(timer);
      doc?.removeEventListener?.("visibilitychange", onVisibility);
    },
    onRoute: () => refreshSoon("route"),
    manualRefresh,
    onVisibility,
  };
}
