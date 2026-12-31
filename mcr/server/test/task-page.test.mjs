import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotStore } from "../store.mjs";

test("task metadata queries filter before paging without returning or changing saved prompts/results", t => {
  const root = mkdtempSync(join(tmpdir(), "mcr-task-page-")), store = new SnapshotStore(root);
  store.load();
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  for (let n = 0; n < 125; n++) {
    const id = n.toString(36).padStart(8, "a");
    store.tasks.save({ id, issue: n < 60 ? 642 : 643, title: n === 0 ? "Literal % title" : `Task ${n}`, agent: n % 2 ? "codex" : "claude", state: n % 3 ? "succeeded" : "running",
      prompt: "IMMUTABLE-SYNTHETIC-PROMPT", output: "SYNTHETIC-OUTPUT-NOT-IN-LIST".repeat(500), diff: "SYNTHETIC-DIFF-NOT-IN-LIST", created_at: "2026-11-08T01:00:00Z", branch: `feature/wb-${id}-test`, worktree: `.cache/worktrees/wb-${id}` });
  }
  const query = text => store.tasks.page(new URLSearchParams(text));
  const changes = store.db.prepare("SELECT total_changes() AS n").get().n;
  const page = query("q=%23642&agent=codex&state=succeeded&size=5&page=2&sort=title&direction=asc");
  assert.equal(page.total, 125);
  assert.equal(page.matching, 20);
  assert.equal(page.items.length, 5);
  assert.equal(page.page, 2);
  assert(page.items.every(item => item.issue === 642 && item.agent === "codex" && item.state === "succeeded"));
  const full = JSON.stringify(query("size=50"));
  assert(Buffer.byteLength(full) < 64 * 1024);
  assert.doesNotMatch(full, /IMMUTABLE-SYNTHETIC-PROMPT|SYNTHETIC-OUTPUT|SYNTHETIC-DIFF/);
  const largest = query("size=100");
  assert.equal(largest.items.length, 100);
  assert.equal(new Set(largest.items.map(item => item.id)).size, 100);
  for (const item of largest.items) {
    for (const field of ["prompt", "output", "diff", "worktree"]) assert.equal(Object.hasOwn(item, field), false);
  }
  const serialized = JSON.stringify(largest);
  assert.doesNotMatch(serialized, /IMMUTABLE-SYNTHETIC-PROMPT|SYNTHETIC-OUTPUT|SYNTHETIC-DIFF/);
  assert(Buffer.byteLength(serialized) < 128 * 1024);
  assert.equal(query("q=%25").matching, 1);
  assert.equal(query("q=%27%20OR%201%3D1").matching, 0);
  assert.equal(query("page=999").page, 7);
  for (const params of ["size=101", "agent=admin", "sort=payload", "q=a&q=b", "page=-1"]) assert.throws(() => query(params), { code: "QUERY_PARAMETER" });
  assert.equal(store.db.prepare("SELECT total_changes() AS n").get().n, changes);
  assert.equal(store.tasks.get("aaaaaaaa").prompt, "IMMUTABLE-SYNTHETIC-PROMPT");
  assert.match(store.tasks.get("aaaaaaaa").output, /SYNTHETIC-OUTPUT/);
});

test("runner pages overlay only live line counts of already selected IDs", async () => {
  const { harness, ok } = await import("./helpers/tasks.mjs");
  const { runner, store, release } = harness({ hold: true, sampleMs: 5, lines: async () => ({ product: 42, tests: 8, docs: 3, output: "NOT-PAGE-METADATA" }) });
  const running = await runner.start(ok);
  for (let n = 0; n < 100 && runner.get(running.id).lines?.product !== 42; n++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(runner.get(running.id).lines.product, 42);
  assert.equal(store.tasks.get(running.id).lines, null, "sample is not a write of the saved result");
  const params = new URLSearchParams("state=running&agent=ollama&size=5&page=1");
  const persisted = store.tasks.page(params), page = runner.page(params);
  assert.deepEqual({ ...page, items: [] }, { ...persisted, items: [] });
  assert.deepEqual(page.items.map(item => item.id), persisted.items.map(item => item.id));
  assert.deepEqual(page.items[0].lines, { product: 42, tests: 8, docs: 3 });
  assert.equal(runner.page(new URLSearchParams("agent=claude")).items.length, 0);
  assert.doesNotMatch(JSON.stringify(page), /Change the title|NOT-PAGE-METADATA|live ghp|prompt|output|diff/);
  release(); await runner.idle();
  assert.deepEqual(runner.page(new URLSearchParams()).items[0].lines, store.tasks.page(new URLSearchParams()).items[0].lines);
  assert.equal(store.tasks.get(running.id).prompt, ok.prompt);
});
