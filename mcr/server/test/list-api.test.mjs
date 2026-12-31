import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer, request } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotStore } from "../store.mjs";
import { ListReadModel } from "../list-read-model.mjs";
import { createHandler, guarded } from "../http.mjs";

test("current-list HTTP contract keeps Host, method, validation, field and page boundaries", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "mcr-list-api-"));
  const store = new SnapshotStore(join(root, "data"));
  store.load();
  const readModel = new ListReadModel(store);
  let handler;
  const server = createServer((req, res) => handler(req, res));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  let currentSnapshot = null;
  const collector = { store, readModel, view: () => ({ snapshot: currentSnapshot, freshness: { cycle: 1 } }) };
  handler = guarded(createHandler({ collector, frontendDir: root, port }));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    readModel.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  const get = (path, { method = "GET", host = `127.0.0.1:${port}` } = {}) => new Promise((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port, path, method, headers: { Host: host }, agent: false }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });
  const empty = await get("/api/lists/issues");
  assert.equal(empty.status, 200);
  assert.equal(JSON.parse(empty.body).available, false);
  for (const kind of ["sprints", "releases", "milestones", "runs"]) {
    const result = await get(`/api/lists/${kind}?size=50`);
    assert.equal(result.status, 200);
    assert.equal(JSON.parse(result.body).available, false);
    assert.equal((await get(`/api/lists/${kind}?size=101`)).status, 400);
  }
  const snapshot = { revision: 1, published_at: "2026-11-07T07:00:00Z",
    sources: [{ id: "gitea", status: "fresh" }, { id: "ailog", status: "fresh" }],
    objects: { log_events: [], log_events_total: 0, gitea: {
      issues: Array.from({ length: 75 }, (_, index) => ({ number: index + 1, title: `Task ${index + 1}`,
        state: index < 25 ? "closed" : "open", created_at: "2026-11-07T07:00:00Z", updated_at: "2026-11-07T07:00:00Z", body: "CANARY-PRIVATE-NOT-PUBLISHED" })),
      pulls: [], releases: [], runs: [],
    } } };
  await readModel.offer(snapshot);
  currentSnapshot = snapshot;
  const response = await get("/api/lists/issues?state=open&sort=number&direction=asc&page=2");
  assert.equal(response.status, 200);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.equal(response.headers["access-control-allow-origin"], undefined);
  const value = JSON.parse(response.body);
  assert.equal(value.total, 75);
  assert.equal(value.matching, 50);
  assert.equal(value.items.length, 20);
  assert.equal(value.items[0].number, 46);
  assert.equal(response.body.includes("CANARY-PRIVATE-NOT-PUBLISHED"), false);
  assert.equal(Buffer.byteLength(response.body) < 64 * 1024, true);
  assert.equal(JSON.parse((await get("/api/lists/issues?size=50")).body).items.length, 50);
  for (const query of ["size=101", "q=CANARY-REJECTED&sort=invalid", "page=1&page=2", "actor=codex"]) {
    const rejected = await get(`/api/lists/issues?${query}`);
    assert.equal(rejected.status, 400);
    assert.deepEqual(JSON.parse(rejected.body), { error: "Invalid query parameters" });
  }
  assert.equal((await get("/api/lists/issues", { host: `evil.example:${port}` })).status, 421);
  const post = await get("/api/lists/issues", { method: "POST" });
  assert.equal(post.status, 405);
  assert.equal(post.headers.allow, "GET");
  assert.equal((await get("/api/lists/accounts")).status, 404);
  assert.equal(JSON.parse((await get("/api/lists/pulls")).body).quality.complete, true);
  assert.equal(JSON.parse((await get("/api/lists/signals?category=issue&size=50")).body).items.length, 50);
  const summary = await get("/api/summary");
  assert.equal(summary.status, 200);
  assert.equal(JSON.parse(summary.body).revision, 1);
  assert.equal(JSON.parse(summary.body).summary.work.known_open_pulls, 0);
  assert.equal(summary.body.includes("CANARY-PRIVATE-NOT-PUBLISHED"), false);
  assert.equal(summary.body.includes("Task 75"), false);
  assert.equal((await get("/api/summary?unexpected=1")).status, 400);
});
