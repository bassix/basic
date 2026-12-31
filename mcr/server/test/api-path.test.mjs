import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { apiPath } from "../../frontend/scripts/lib/api-path.js";
import { fetchLogPage, fetchTasks, startTask } from "../../frontend/scripts/lib/api.js";
import { createDataStore } from "../../frontend/scripts/data-store.js";

const fetchBefore = globalThis.fetch;
const locationBefore = globalThis.location;
afterEach(() => {
  globalThis.fetch = fetchBefore;
  if (locationBefore === undefined) delete globalThis.location;
  else globalThis.location = locationBefore;
});

test("native and Docker paths stay in their own API namespace", () => {
  for (const path of ["/api/snapshot", "/api/refresh", "/api/log?page=2", "/api/tasks/a/cancel"]) {
    assert.equal(apiPath(path, "/"), path);
    assert.equal(apiPath(path, "/mcr/"), `/mcr${path}`);
    assert.equal(apiPath(path, "/mcr/scripts/"), `/mcr${path}`);
    assert.equal(apiPath(path, "/mcr-other/"), path);
  }
});

test("log and workbench clients use the proxied namespace and keep mutation headers", async () => {
  globalThis.location = { pathname: "/mcr/" };
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => ({}) };
  };
  await fetchLogPage({ page: 2, agent: "codex", issue: "495" });
  await fetchTasks();
  await startTask({ issue: 495 });
  assert.match(calls[0].url, /^\/mcr\/api\/log\?page=2&agent=codex&issue=495$/);
  assert.equal(calls[1].url, "/mcr/api/tasks");
  assert.equal(calls[2].url, "/mcr/api/tasks");
  assert.equal(calls[2].options.method, "POST");
  assert.equal(calls[2].options.headers["X-MCR-Request"], "1");
});

test("snapshot polling and refresh use the proxied API and keep last state on failure", async () => {
  globalThis.location = { pathname: "/mcr/" };
  const calls = [];
  let fail = false;
  const store = createDataStore({
    setTimer: () => null,
    clearTimer: () => {},
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (fail) throw new Error("offline");
      return { ok: true, status: 200, headers: { get: () => '"r1"' }, json: async () => ({ snapshot: { marker: "kept" }, revision: 1, freshness: {} }) };
    },
  });
  try {
    await store.start();
    assert.equal(store.state.snapshot.marker, "kept");
    fail = true;
    await store.manualRefresh();
    assert.equal(calls[0].url, "/mcr/api/snapshot");
    assert.equal(calls[1].url, "/mcr/api/refresh");
    assert.equal(calls[1].options.headers["X-MCR-Request"], "1");
    assert.equal(store.state.snapshot.marker, "kept");
    assert.equal(store.state.apiError, "offline");
  } finally {
    store.stop();
  }
});
