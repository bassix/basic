import { apiPath } from "./api-path.js";

const KINDS = new Set(["issues", "pulls", "signals", "sprints", "releases", "milestones", "runs", "tasks", "usage", "retros", "lessons", "decisions", "effort"]);
const COMMON_KEYS = ["q", "page", "size", "sort", "direction"];
const LIST_KEYS = [...COMMON_KEYS, "state", "milestone", "label", "agent"];
const SIGNAL_KEYS = [...COMMON_KEYS, "category", "actor", "source"];
const MAX_RESPONSE_BYTES = 128 * 1024;
const TIMEOUT = Symbol("timeout");
const CANCELLED = Symbol("cancelled");

function initialQuery(kind) {
  const query = { q: "", page: 1, size: 20, sort: "updated", direction: "desc" };
  if (kind === "signals") Object.assign(query, { category: "all", actor: "all", source: "all" });
  else query.state = [];
  return query;
}

function copyQuery(query) {
  return { ...query, ...(query.state ? { state: [...query.state] } : {}) };
}

function queryPath(kind, query) {
  const params = new URLSearchParams();
  for (const key of COMMON_KEYS) params.set(key, String(query[key]));
  if (kind === "signals") {
    for (const key of ["category", "actor", "source"]) params.set(key, String(query[key]));
  } else {
    for (const state of query.state) params.append("state", state);
    if (kind === "issues") for (const key of ["milestone", "label"]) if (query[key]) params.set(key, String(query[key]));
    if (kind === "tasks" && query.agent) params.set("agent", query.agent);
  }
  return apiPath(kind === "tasks" ? "/api/tasks" : `/api/lists/${kind}`) + `?${params}`;
}

async function readResponse(response) {
  if (!response.ok) throw new Error("http");
  let text;
  const reader = response.body?.getReader?.();
  if (reader) {
    const chunks = [];
    let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error("invalid");
      }
      chunks.push(value);
    }
    const body = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
    text = new TextDecoder("utf-8", { fatal: true }).decode(body);
  } else {
    text = await response.text();
    if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) throw new Error("invalid");
  }
  const result = JSON.parse(text);
  if (!result || typeof result !== "object" || Array.isArray(result)
    || !Array.isArray(result.items) || result.items.length > 100
    || result.items.some((item) => !item || typeof item !== "object" || Array.isArray(item) || typeof item.id !== "string" || typeof item.title !== "string")
    || !Number.isSafeInteger(result.page) || result.page < 1
    || !Number.isSafeInteger(result.size) || result.size < 1 || result.size > 100
    || result.items.length > result.size
    || !Number.isSafeInteger(result.matching) || result.matching < 0
    || !Number.isSafeInteger(result.total) || result.total < 0 || result.matching > result.total
    || !Number.isSafeInteger(result.pages) || result.pages < 0
    || result.page > Math.max(1, result.pages)
    || !result.query || typeof result.query !== "object" || Array.isArray(result.query)
    || typeof result.available !== "boolean"
    || !result.quality || typeof result.quality !== "object" || Array.isArray(result.quality)
    || typeof result.quality.complete !== "boolean"
    || (result.quality.causes !== undefined && (!Array.isArray(result.quality.causes) || result.quality.causes.some((cause) => typeof cause !== "string")))) throw new Error("invalid");
  if (JSON.stringify(result).length > MAX_RESPONSE_BYTES) throw new Error("invalid");
  return result;
}

export function createQueryListController({
  kind,
  fetchImpl = fetch,
  notify = () => {},
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  createController = () => new AbortController(),
  timeoutMs = 8000,
  debounceMs = 250,
} = {}) {
  if (!KINDS.has(kind)) throw new TypeError("Unsupported list kind");
  const state = { query: initialQuery(kind), result: null, pending: null, error: null, busy: false, active: false };
  let sequence = 0;
  let currentRequest = null;
  let debounceTimer = null;
  let resolveDebounce = null;
  let resultQuery = null;
  let requestedRevision = null;

  const changed = () => notify(state);
  const sameQuery = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const clearDebounce = () => {
    if (debounceTimer !== null) clearTimer(debounceTimer);
    debounceTimer = null;
    if (resolveDebounce) resolveDebounce(null);
    resolveDebounce = null;
  };
  const cancelRequest = () => {
    sequence += 1;
    const request = currentRequest;
    currentRequest = null;
    request?.cancel();
  };

  async function load({ immediate = false } = {}) {
    if (!state.active) return null;
    cancelRequest();
    const requestId = ++sequence;
    const controller = createController();
    let timeoutHandle = null;
    let rejectCancel;
    let rejectTimeout;
    const cancelled = new Promise((_, reject) => { rejectCancel = reject; });
    const timedOut = new Promise((_, reject) => {
      rejectTimeout = reject;
      timeoutHandle = setTimer(() => {
        controller.abort();
        rejectTimeout(TIMEOUT);
      }, timeoutMs);
    });
    currentRequest = {
      cancel() {
        if (timeoutHandle !== null) clearTimer(timeoutHandle);
        timeoutHandle = null;
        controller.abort();
        rejectCancel(CANCELLED);
      },
    };
    const requestQuery = copyQuery(state.query);
    state.busy = true;
    state.error = null;
    changed();

    const operation = (async () => {
      const response = await fetchImpl(queryPath(kind, requestQuery), { cache: "no-store", signal: controller.signal });
      return readResponse(response);
    })();

    try {
      const result = await Promise.race([operation, timedOut, cancelled]);
      if (requestId !== sequence || !state.active) return null;
      state.error = null;
      if (immediate || !state.result || !state.result.available || !sameQuery(resultQuery, requestQuery)) {
        state.result = result;
        state.pending = null;
        state.query.page = result.page;
        resultQuery = copyQuery(state.query);
      } else {
        state.pending = JSON.stringify(result) === JSON.stringify(state.result) ? null : result;
      }
      return result;
    } catch (error) {
      if (requestId !== sequence || !state.active || error === CANCELLED) return null;
      state.error = error === TIMEOUT ? "List request timed out" : error?.message === "invalid" ? "List response invalid" : "List request failed";
      return null;
    } finally {
      if (timeoutHandle !== null) clearTimer(timeoutHandle);
      if (requestId === sequence) {
        currentRequest = null;
        state.busy = false;
        const revision = requestedRevision;
        requestedRevision = null;
        changed();
        const latest = state.pending ?? state.result;
        if (revision != null && !state.error && latest?.revision !== revision) void refresh();
      }
    }
  }

  function setQuery(patch = {}, { debounce = false } = {}) {
    const allowed = kind === "signals" ? SIGNAL_KEYS : LIST_KEYS;
    const updates = Object.keys(patch).filter((key) => allowed.includes(key) && patch[key] !== undefined);
    if (!updates.length) return Promise.resolve(null);
    const next = copyQuery(state.query);
    for (const key of updates) {
      if (key === "state") {
        const values = Array.isArray(patch.state) ? patch.state : patch.state == null ? [] : [patch.state];
        next.state = [...new Set(values.map(String))];
      } else next[key] = patch[key];
    }
    if (!updates.includes("page")) next.page = 1;
    if (sameQuery(next, state.query)) return Promise.resolve(null);

    clearDebounce();
    cancelRequest();
    state.query = next;
    state.pending = null;
    state.error = null;
    state.busy = false;
    changed();
    if (!state.active) return Promise.resolve(null);
    if (!debounce) return load({ immediate: true });

    state.busy = true;
    changed();
    return new Promise((resolve) => {
      resolveDebounce = resolve;
      debounceTimer = setTimer(() => {
        debounceTimer = null;
        resolveDebounce = null;
        load({ immediate: true }).then(resolve);
      }, debounceMs);
    });
  }

  function activate({ reuse = false } = {}) {
    if (state.active) return Promise.resolve(null);
    state.active = true;
    changed();
    const hasCurrentQuery = state.result && sameQuery(resultQuery, state.query);
    if (reuse && hasCurrentQuery) return Promise.resolve(state.result);
    return hasCurrentQuery ? refresh() : load({ immediate: true });
  }

  function deactivate() {
    state.active = false;
    requestedRevision = null;
    clearDebounce();
    cancelRequest();
    state.pending = null;
    state.busy = false;
    changed();
  }

  function refresh(revision = null) {
    if (!state.active) return Promise.resolve(null);
    if (revision != null && state.busy) {
      requestedRevision = revision;
      return Promise.resolve(null);
    }
    clearDebounce();
    return load({ immediate: !state.result || !sameQuery(resultQuery, state.query) });
  }

  function applyPending() {
    if (!state.pending) return false;
    state.result = state.pending;
    state.pending = null;
    state.query.page = state.result.page;
    resultQuery = copyQuery(state.query);
    state.error = null;
    changed();
    return true;
  }

  return { state, activate, deactivate, setQuery, refresh, applyPending };
}
