import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGiteaAdapter, FETCH_LIMITS } from "../adapters/gitea.mjs";
import { Collector } from "../collector.mjs";
import { SnapshotStore } from "../store.mjs";
import { giteaSeries } from "../metrics/series.mjs";

const gitea = { url: "https://git.example.test", owner: "test", repo: "project", token: "synthetic-read-only-token", unavailableReason: null };
const AT = "2026-11-01T10:00:00Z";
// Exercise restart seven days after the fixture, inside its actual collection window.
beforeEach(t => t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-08T10:00:00Z") }));
const KINDS = ["issues", "pulls", "milestones", "releases", "tags", "runs"];
function provider() {
  const raw = Object.fromEntries(KINDS.map(kind => [kind, Array.from({ length: 6 }, (_, at) => {
    const n = 6 - at, base = { id: n, number: n, title: `Record ${n}`, state: "closed", created_at: AT, updated_at: AT };
    if (kind === "pulls") return { ...base, merged: true, merge_commit_sha: `merge${n}`, merged_at: AT, head: { sha: `head${n}`, ref: `feature/${n}-test` }, body: "PRIVATE-BODY-MUST-NOT-PERSIST" };
    if (kind === "releases") return { ...base, tag_name: `v1.${n}.0`, name: `Release ${n}`, published_at: AT };
    if (kind === "tags") return { ...base, name: `v1.${n}.0`, commit: { sha: `tag${n}` } };
    if (kind === "runs") return { ...base, status: "completed", conclusion: "success", updated_at: AT };
    return { ...base, closed_at: AT, labels: [], comments: 0, body: "PRIVATE-BODY-MUST-NOT-PERSIST" };
  })]));
  const calls = [], failures = new Set();
  const fetchImpl = async url => {
    const parsed = new URL(url), kind = parsed.pathname.endsWith("/actions/runs") ? "runs" : parsed.pathname.split("/").at(-1);
    calls.push(url);
    if (failures.has(kind)) return new Response("{}", { status: 503 });
    if (KINDS.includes(kind)) {
      const size = Number(parsed.searchParams.get("limit")), page = Number(parsed.searchParams.get("page") ?? 1), all = raw[kind];
      const items = all.slice((page - 1) * size, page * size);
      return Response.json(kind === "runs" ? { workflow_runs: items, total_count: all.length } : items, { headers: { "x-total-count": String(all.length) } });
    }
    if (kind === "version") return Response.json({ version: "test" });
    if (kind === "status") return Response.json({ statuses: [] });
    return Response.json([]);
  };
  return { raw, calls, failures, fetchImpl };
}
// Keep restart-retention fixtures strictly bounded to `requests` so first-page retention paths stay exercised.
const adapter = (source, page = 2, requests = 9) => createGiteaAdapter({ gitea, fetchImpl: source.fetchImpl, limits: { ...FETCH_LIMITS, page, requests, backlogRequests: 0 } });
const chart = data => giteaSeries(data, ["2026-11-01"])[0];

test("restart keeps saved list membership and old-day charts while first pages refresh", async () => {
  const source = provider(), saved = (await adapter(source, 50, 16).run()).data;
  const previous = structuredClone(saved);
  source.raw.issues[0] = { ...source.raw.issues[0], title: "Changed on server", state: "open", closed_at: null };
  const start = source.calls.length;
  const result = await adapter(source).run({ previous: saved });
  assert.equal(source.calls.length - start, 9, "no unbounded catch-up at restart");
  for (const kind of KINDS) assert.equal(result.data[kind].length, 6, kind);
  assert.equal(result.data.issues.find(item => item.number === 6).title, "Changed on server");
  assert.equal(result.data.issues.find(item => item.number === 6).state, "open");
  assert.equal(result.data.pulls.find(item => item.number === 1).reviews_current, false, "retained evidence is not a fresh head observation");
  assert.equal(chart(result.data).opened, 6);
  assert.equal(chart(result.data).merged, 6);
  assert.equal(chart(result.data).runs.success, 6, "the split boundary day keeps the saved complete count, not a smaller count or null");
  assert.equal(result.partial, true);
  assert.match(result.notes.join(" "), /retained/i);
  assert.doesNotMatch(JSON.stringify(result.data), /PRIVATE-BODY-MUST-NOT-PERSIST/);
  assert.deepEqual(saved, previous, "saved immutable evidence is not rewritten");
});

test("only a completed bounded sweep removes saved records, including after another restart", async () => {
  const source = provider();
  let previous = (await adapter(source, 50, 16).run()).data;
  source.raw.issues = source.raw.issues.filter(item => item.number !== 1);
  source.raw.runs = source.raw.runs.filter(item => item.number !== 1);
  const first = await adapter(source).run({ previous });
  assert(first.data.issues.some(item => item.number === 1));
  const resumed = adapter(source, 2, 16);
  previous = first.data;
  for (let cycle = 0; cycle < 12; cycle++) {
    const start = source.calls.length, result = await resumed.run({ previous });
    assert(source.calls.length - start <= 16);
    previous = result.data;
    if (!previous.truncated.includes("issues") && !previous.truncated.includes("runs")) break;
  }
  assert.equal(previous.truncated.includes("issues"), false);
  assert.equal(previous.truncated.includes("runs"), false);
  assert.equal(previous.issues.some(item => item.number === 1), false);
  assert.equal(previous.runs.some(item => item.id === 1), false);
  assert.equal(chart(previous).opened, 5);
  assert.equal(chart(previous).runs.success, 5);
});

test("optional endpoint failure keeps saved evidence with its named failure; another repository is never mixed", async () => {
  const source = provider(), saved = (await adapter(source, 50, 16).run()).data;
  source.failures.add("runs");
  const result = await adapter(source).run({ previous: saved });
  assert.equal(result.data.runs.length, 6);
  assert.equal(result.data.parts_failed.runs.code, "SERVER");
  assert(result.data.truncated.includes("runs"));
  assert.equal(result.partial, true);
  const foreign = await adapter(source).run({ previous: { ...saved, repository: "other/project" } });
  assert.equal(foreign.data.issues.length, 2);
  assert.equal(foreign.data.runs, null);
});

test("SQLite source checkpoint and a new Collector preserve historical chart membership through the first fetch", async t => {
  const root = mkdtempSync(join(tmpdir(), "mcr-gitea-restart-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = provider();
  const beforeStore = new SnapshotStore(root); beforeStore.load();
  const before = new Collector({ adapters: [adapter(source, 50, 16)], store: beforeStore, intervalS: 30, clock: () => new Date("2026-11-08T10:00:00Z") });
  await before.runCycle(); await before.stop(); beforeStore.close();
  const store = new SnapshotStore(root); store.load();
  const after = new Collector({ adapters: [adapter(source)], store, intervalS: 30, clock: () => new Date("2026-11-08T10:01:00Z") });
  try {
    assert.equal(after.states.get("gitea").data.runs.length, 6);
    await after.runCycle();
    assert.equal(after.states.get("gitea").data.runs.length, 6);
    assert.equal(chart(after.states.get("gitea").data).runs.success, 6);
    assert.equal(after.states.get("gitea").partial, true);
  } finally { await after.stop(); store.close(); }
});


test("the existing5000-record cap retains known identities instead of evicting them for an incomplete first page", async () => {
  const source = provider(), saved = (await adapter(source, 50, 16).run()).data;
  const example = saved.issues[0];
  saved.issues = Array.from({ length: 5000 }, (_, at) => ({ ...example, number: at + 1, title: "Known " + (at + 1) }));
  source.raw.issues.unshift({ ...source.raw.issues[0], id: 6000, number: 6000, title: "New beyond retained capacity" });
  const result = await adapter(source).run({ previous: saved });
  assert.equal(result.data.issues.length, 5000);
  assert(result.data.issues.some(item => item.number === 1));
  assert(result.data.issues.some(item => item.number === 5000));
  assert(!result.data.issues.some(item => item.number === 6000));
  assert.match(result.notes.join(" "), /retained history limit5000/);
  assert(result.data.truncated.includes("issues"));
});
